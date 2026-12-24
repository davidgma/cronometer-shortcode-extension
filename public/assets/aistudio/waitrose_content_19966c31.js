/**
 * ============================================================================
 * Waitrose Order Local Writer — Chrome Extension Content Script
 * ============================================================================
 *
 * Purpose:
 *   Runs automatically on waitrose.com pages, injects an isolated Shadow DOM
 *   sidebar UI, parses the grocery order details from the DOM, filters out
 *   user-defined excluded items (with wildcard support), recalculates the
 *   order total, resolves relative day labels like "Today" into concrete
 *   calendar dates (e.g. "12 Jan 2026"), and saves a standalone HTML receipt
 *   plus product images directly to a local folder.
 *
 * Official Documentation for Technologies Used in This File:
 *   - Chrome Extensions Content Scripts:
 *     https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
 *   - Chrome Storage API (chrome.storage.local):
 *     https://developer.chrome.com/docs/extensions/reference/api/storage
 *   - Chrome Runtime Messaging (chrome.runtime.sendMessage / onMessage):
 *     https://developer.chrome.com/docs/extensions/reference/api/runtime
 *   - Shadow DOM (Element.attachShadow):
 *     https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM
 *   - File System Access API (window.showDirectoryPicker):
 *     https://developer.mozilla.org/en-US/docs/Web/API/File_System_API
 *   - IndexedDB API (Persisting FileSystemDirectoryHandle across sessions):
 *     https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
 *   - MutationObserver API (Watching for SPA DOM updates):
 *     https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
 *   - JavaScript Date & Regular Expressions (MDN):
 *     https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date
 *     https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_expressions
 *   - Binary Typed Arrays, DataView, TextEncoder & Blob (ZIP / .xlsx export):
 *     https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/DataView
 *     https://developer.mozilla.org/en-US/docs/Web/API/TextEncoder
 *     https://developer.mozilla.org/en-US/docs/Web/API/Blob
 *   - OOXML SpreadsheetML (.xlsx Format Reference):
 *     https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document
 * ============================================================================
 */

// Immediately Invoked Function Expression (IIFE) keeps our variables private so
// they do not collide with Waitrose's own page JavaScript variables.
(function() {
  // Guard flag ensures the script is never injected twice on single-page navigation.
  if (window.hasWaitroseOrderSaverInjected) return;
  window.hasWaitroseOrderSaverInjected = true;

  // --- UI & State References ---
  let shadowHost = null;      // Container <div> appended to Waitrose's <body>
  let shadowRoot = null;      // Encapsulated Shadow DOM root attached to shadowHost
  let toggleBtn = null;       // Floating green cart button
  let sidebarEl = null;       // Slide-out drawer inside Shadow DOM
  let directoryHandle = null; // FileSystemDirectoryHandle returned by showDirectoryPicker()
  let isOpen = false;         // Whether the sidebar drawer is currently visible
  let currentTab = "write";   // Active tab inside the sidebar: 'write' | 'exclusions'
  let isWritingFiles = false; // Re-entrancy lock so double-clicks cannot trigger two writes
  let isResizing = false;     // Shared resize drag state for global mouse listeners
  let resizeStartX = 0;
  let resizeStartWidth = 380;
  let hasResizeListeners = false;

  // Shared wildcard exclusion patterns (case-insensitive, supports '*' wildcards)
  // synced across Waitrose, Ocado, and Cronometer via the single 'exclusions' key.
  let sharedExclusions = ["*toilet roll*", "*toilet block*", "*sanitary*", "*kitchen roll*"];

  // Sidebar layout preferences persisted in chrome.storage.local
  let isPinned = false;
  let wtrPosition = "right";
  let wtrWidth = 380;

  // ==========================================================================
  // 1. IndexedDB Persistence for File System Directory Handles
  // ==========================================================================
  // Note: FileSystemDirectoryHandle objects cannot be JSON-stringified into
  // localStorage or chrome.storage.local, because they are structured-cloneable
  // browser objects. IndexedDB supports storing them directly so the user
  // doesn't have to re-pick their output folder on every visit.

  function openFolderDB() {
    return new Promise((resolve, reject) => {
      // Opens (or creates) version 1 of our extension's local IndexedDB database
      const request = indexedDB.open("CronometerCompanionDB", 1);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("handles")) {
          db.createObjectStore("handles");
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings");
        }
      };
      request.onsuccess = (e) => resolve(e.target.result);
      request.onerror = (e) => reject(e.target.error);
    });
  }

  async function getStoredDirectoryHandle(key) {
    try {
      const db = await openFolderDB();
      return new Promise((resolve) => {
        const tx = db.transaction("handles", "readonly");
        const store = tx.objectStore("handles");
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch (err) {
      console.warn("[Waitrose Saver] Error reading stored folder handle:", err);
      return null;
    }
  }

  async function saveDirectoryHandle(key, handle) {
    try {
      const db = await openFolderDB();
      return new Promise((resolve) => {
        const tx = db.transaction("handles", "readwrite");
        const store = tx.objectStore("handles");
        const req = store.put(handle, key);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      });
    } catch (err) {
      console.warn("[Waitrose Saver] Error saving folder handle:", err);
    }
  }

  // ==========================================================================
  // 2. Chrome Extension Storage Sync (Layout Settings & Single-Source Exclusions)
  // ==========================================================================

  /**
   * Merges multiple wildcard rule arrays without duplicates (comparing trimmed
   * lowercase strings while keeping original casing and first-seen order).
   */
  function mergeUniqueExclusions(...lists) {
    const seen = new Set();
    const merged = [];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        if (typeof raw !== "string") continue;
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(trimmed);
        }
      }
    }
    return merged;
  }

  function loadWaitroseSettings() {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(
        [
          "wtr_pinned",
          "wtr_position",
          "wtr_width",
          "exclusions",
          "wtr_exclusions",
          "ocd_exclusions",
          "exclusions_migrated_v1"
        ],
        (result) => {
          isPinned = result.wtr_pinned || false;
          wtrPosition = result.wtr_position || "right";
          wtrWidth = result.wtr_width || 380;

          const hasAnyStoredList =
            Array.isArray(result.exclusions) ||
            Array.isArray(result.wtr_exclusions) ||
            Array.isArray(result.ocd_exclusions);

          if (!result.exclusions_migrated_v1 && hasAnyStoredList) {
            // One-time migration: merge legacy Waitrose, Ocado & Cronometer rules into 'exclusions'
            sharedExclusions = mergeUniqueExclusions(
              result.exclusions,
              result.wtr_exclusions,
              result.ocd_exclusions
            );
            chrome.storage.local.set(
              { exclusions: sharedExclusions, exclusions_migrated_v1: true },
              () => {
                chrome.storage.local.remove(["wtr_exclusions", "ocd_exclusions"]);
              }
            );
          } else if (Array.isArray(result.exclusions)) {
            sharedExclusions = result.exclusions;
          } else {
            chrome.storage.local.set({
              exclusions: sharedExclusions,
              exclusions_migrated_v1: true
            });
          }

          updatePinnedUI();
          renderExclusionsList();
          if (isOpen) updateOrderDetails();
        }
      );
    }
  }

  function saveSharedExclusions() {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({
        exclusions: sharedExclusions,
        exclusions_migrated_v1: true
      });
    }
  }

  // Listen for storage updates made from other tabs (Waitrose, Ocado, or Cronometer Config)
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local") {
        if (changes.wtr_pinned !== undefined) {
          isPinned = changes.wtr_pinned.newValue || false;
          updatePinnedUI();
        }
        if (changes.wtr_position !== undefined) {
          wtrPosition = changes.wtr_position.newValue || "right";
          updatePinnedUI();
        }
        if (changes.wtr_width !== undefined) {
          wtrWidth = changes.wtr_width.newValue || 380;
          updatePinnedUI();
        }
        if (changes.exclusions !== undefined) {
          sharedExclusions = Array.isArray(changes.exclusions.newValue)
            ? changes.exclusions.newValue
            : [];
          renderExclusionsList();
          if (isOpen) updateOrderDetails();
        }
      }
    });
  }

  // ==========================================================================
  // 3. Product Exclusion Matching & Cost Recalculation
  // ==========================================================================

  /**
   * Checks whether a product name matches any wildcard exclusion pattern.
   * For example, "*toilet block*" matches "Harpic Active Fresh Toilet Block".
   */
  function isTermExcluded(productName, terms) {
    if (!productName || !terms || terms.length === 0) return false;
    const lowerName = productName.toLowerCase().trim();
    return terms.some(rawTerm => {
      if (!rawTerm || !rawTerm.trim()) return false;
      const term = rawTerm.trim().toLowerCase();
      // If no wildcard '*' is present, do a fast substring check
      if (!term.includes("*")) {
        return lowerName.includes(term);
      }
      // Escape special RegExp characters in each non-wildcard segment, then join with ".*"
      const parts = term.split("*");
      const escapedParts = parts.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const regexPattern = "^" + escapedParts.join(".*") + "$";
      try {
        const rx = new RegExp(regexPattern, "i");
        return rx.test(lowerName);
      } catch (err) {
        return lowerName.includes(term.replace(/\*/g, ""));
      }
    });
  }

  /**
   * Parses a scraped price string into a numeric pound value.
   * Converts values expressed in pence (e.g. "57p", "57 p", "57p each") to
   * pounds by dividing by 100 so "57p" becomes 0.57 rather than 57.
   * Shared between recalculateTotalCost and the .xlsx reconciliation export so the
   * spreadsheet reproduces the exact figures calculated by the sidebar.
   */
  function parseRawPriceValue(rawPrice) {
    const str = String(rawPrice || "").trim();
    if (!str) return 0;

    // If a currency symbol is explicitly present (e.g. "£3.50", "£0.57"),
    // parse the decimal pound figure immediately following the symbol.
    const currencyMatch = str.match(/[£$€]\s*(\d+(?:\.\d+)?)/);
    if (currencyMatch) {
      return parseFloat(currencyMatch[1]) || 0;
    }

    // If no currency symbol is present and the figure is written in pence
    // (e.g. "57p", "57 p"), divide by 100 to convert pence into pounds.
    const penceMatch = str.match(/(\d+(?:\.\d+)?)\s*p\b/i);
    if (penceMatch) {
      return (parseFloat(penceMatch[1]) || 0) / 100;
    }

    // Fallback for plain numeric strings without currency symbol or unit
    return parseFloat(str.replace(/[^0-9.]/g, "")) || 0;
  }

  /**
   * Sums up the prices of all remaining (non-excluded) items so the receipt
   * total at the bottom of the exported HTML matches the visible items.
   */
  function recalculateTotalCost(items) {
    let currencySymbol = "£";
    let sum = 0;
    items.forEach(item => {
      const rawPrice = item.price || item.totalPrice || "";
      const symMatch = rawPrice.match(/^[^\d\s]/);
      if (symMatch) currencySymbol = symMatch[0];
      const val = parseRawPriceValue(rawPrice);
      sum += val;
    });
    return `${currencySymbol}${sum.toFixed(2)}`;
  }

  // ==========================================================================
  // 4. Date Parsing, Relative Date Resolution ("Today" -> "12 Jan 2026") & Formatting
  // ==========================================================================

  // Maps both full and 3-letter/4-letter month names to 2-digit month strings ("01"-"12")
  const MONTH_MAP = {
    january: '01', jan: '01', february: '02', feb: '02', march: '03', mar: '03',
    april: '04', apr: '04', may: '05', june: '06', jun: '06', july: '07', jul: '07',
    august: '08', aug: '08', september: '09', sep: '09', sept: '09', october: '10', oct: '10',
    november: '11', nov: '11', december: '12', dec: '12'
  };

  // Maps month names to JavaScript zero-based Date month index (0 = Jan, 11 = Dec)
  const MONTH_INDEX_MAP = {
    january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2,
    april: 3, apr: 3, may: 4, june: 5, jun: 5, july: 6, jul: 6,
    august: 7, aug: 7, september: 8, sep: 8, sept: 8, october: 9, oct: 9,
    november: 10, nov: 10, december: 11, dec: 11
  };

  // Short month labels used when formatting resolved relative dates (e.g., "12 Jan 2026")
  const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /**
   * Converts block-capital words (e.g., "TODAY" or "FRIDAY 30 OCTOBER") into
   * readable Proper Case, while keeping time suffixes ("am"/"pm") lowercase.
   */
  function toProperCase(str) {
    if (!str) return "";
    let clean = str;
    clean = clean.replace(/\b([A-Z])([A-Z]+)\b/g, (match, p1, p2) => p1 + p2.toLowerCase());
    clean = clean.replace(/(\d+)(AM|PM)/gi, (m, d, ap) => `${d}${ap.toLowerCase()}`);
    return clean;
  }

  /**
   * Formats a JavaScript Date object into "12 Jan 2026" display text.
   */
  function formatDateDisplay(dateObj) {
    const d = dateObj || new Date();
    return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  /**
   * Formats a JavaScript Date object into a sortable "YYYYMMDD" filename prefix.
   */
  function formatDateYYYYMMDD(dateObj) {
    const d = dateObj || new Date();
    const year = String(d.getFullYear());
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}${month}${day}`;
  }

  /**
   * Strips ordinal suffixes from day numbers (e.g., "13th November" -> "13 November")
   * and normalises numeric UK/ISO dates into "DD Mon YYYY" so downstream matchers
   * never fail and never fall back to an incorrect date.
   */
  function normalizeDateText(text) {
    if (!text) return "";
    let clean = text;
    // Strip ordinals attached to day numbers: "1st" -> "1", "2nd" -> "2", "13th" -> "13"
    clean = clean.replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, "$1");
    // Convert numeric UK dates (DD/MM/YYYY or DD-MM-YYYY) into "13 Nov 2026"
    clean = clean.replace(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g, (_m, dd, mm, yyyy) => {
      const mIdx = parseInt(mm, 10) - 1;
      if (mIdx >= 0 && mIdx <= 11) {
        return `${parseInt(dd, 10)} ${SHORT_MONTHS[mIdx]} ${yyyy}`;
      }
      return _m;
    });
    // Convert ISO dates (YYYY-MM-DD) into "13 Nov 2026"
    clean = clean.replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (_m, yyyy, mm, dd) => {
      const mIdx = parseInt(mm, 10) - 1;
      if (mIdx >= 0 && mIdx <= 11) {
        return `${parseInt(dd, 10)} ${SHORT_MONTHS[mIdx]} ${yyyy}`;
      }
      return _m;
    });
    return clean;
  }

  /**
   * Replaces relative day words ("Today", "Tomorrow", "Yesterday") with the
   * actual calendar date (e.g., "12 Jan 2026") so archived HTML files always
   * display an exact date rather than a stale relative label.
   */
  function resolveRelativeDateTerms(text) {
    if (!text) return "";
    const normalized = normalizeDateText(text);
    if (!/\b(today|tomorrow|yesterday)\b/i.test(normalized)) {
      return normalized;
    }

    // Check if an explicit "DD Month" date already exists in the same string
    // (e.g., "Today, 12 Jan, 10:00 - 11:00") so we do not duplicate the date.
    const hasExplicitDate = /\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(normalized);

    if (hasExplicitDate) {
      return normalized.replace(/\b(today|tomorrow|yesterday)\b[\s,:-]*/gi, "").trim();
    }

    return normalized.replace(/\b(today|tomorrow|yesterday)\b[\s,:]*/gi, (_match, keyword) => {
      const targetDate = new Date();
      const lower = keyword.toLowerCase();
      if (lower === "tomorrow") {
        targetDate.setDate(targetDate.getDate() + 1);
      } else if (lower === "yesterday") {
        targetDate.setDate(targetDate.getDate() - 1);
      }
      return `${formatDateDisplay(targetDate)} `;
    }).replace(/\s{2,}/g, " ").trim();
  }

  /**
   * When Waitrose omits the year (e.g. "Friday 30 October"), picks whichever year
   * (last year, current year, or next year) produces the date closest to today.
   */
  function inferYearForMonthAndDay(day, monthIndex) {
    const now = new Date();
    const curYear = now.getFullYear();
    const candidateCur = new Date(curYear, monthIndex, day);
    const candidatePrev = new Date(curYear - 1, monthIndex, day);
    const candidateNext = new Date(curYear + 1, monthIndex, day);
    const diffCur = Math.abs(now.getTime() - candidateCur.getTime());
    const diffPrev = Math.abs(now.getTime() - candidatePrev.getTime());
    const diffNext = Math.abs(now.getTime() - candidateNext.getTime());
    if (diffCur <= diffPrev && diffCur <= diffNext) return curYear;
    if (diffPrev < diffCur && diffPrev < diffNext) return curYear - 1;
    return curYear + 1;
  }

  /**
   * Produces a standardised header title like:
   *   "Delivery for 12 Jan 2026 10:00am - 11:00am"
   * or
   *   "Delivery for Friday 30 October 2026 10:00am - 11:00am"
   */
  function formatWaitroseDeliveryTitle(delTimeText, rawHeadingText) {
    // Never fall back to a hardcoded historical date like "Friday 2 October";
    // if no slot/heading text exists yet, fall back to today's actual calendar date.
    const source = delTimeText || rawHeadingText || formatDateDisplay(new Date());
    let clean = source
      .replace(/^order reserved for/i, "")
      .replace(/^delivery reserved for/i, "")
      .replace(/^order for/i, "")
      .replace(/^delivery for/i, "")
      .trim();

    // Resolve "Today" / "Tomorrow" / "Yesterday" & normalise ordinals/numeric dates
    clean = resolveRelativeDateTerms(clean);
    clean = toProperCase(clean);

    // Match optional weekday + day number + month name + optional year + remaining time slot
    const match = clean.match(/^(?:([A-Za-z]+),?\s+)?(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?(.*)/);
    if (match) {
      const dayOfWeek = match[1] ? toProperCase(match[1]) : "";
      const dayNum = match[2];
      const monthName = toProperCase(match[3]);
      let year = match[4];
      let timeSlot = match[5] ? match[5].trim() : "";

      if (timeSlot) {
        timeSlot = toProperCase(timeSlot);
      }

      if (!year) {
        const monthKey = monthName.toLowerCase();
        const monthIndex = MONTH_INDEX_MAP[monthKey] !== undefined ? MONTH_INDEX_MAP[monthKey] : new Date().getMonth();
        year = inferYearForMonthAndDay(parseInt(dayNum, 10), monthIndex);
      }

      const datePart = [dayOfWeek, dayNum, monthName, year].filter(Boolean).join(" ");
      const fullText = timeSlot ? `${datePart} ${timeSlot}` : datePart;
      return `Delivery for ${fullText}`;
    }

    if (!clean.toLowerCase().startsWith("delivery for")) {
      clean = "Delivery for " + clean;
    }
    return toProperCase(clean);
  }

  /**
   * Extracts a sortable YYYYMMDD string for the output filename (e.g., "20260112").
   * Never returns a hardcoded historical sample date; falls back to today's date
   * if the DOM string doesn't contain a parseable date.
   */
  function extractDateStr(rawDateText) {
    if (!rawDateText) return formatDateYYYYMMDD(new Date());
    const resolved = resolveRelativeDateTerms(rawDateText);
    const m = resolved.match(/(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/i);
    if (m) {
      const monthKey = m[2].toLowerCase();
      if (MONTH_MAP[monthKey] && MONTH_INDEX_MAP[monthKey] !== undefined) {
        const day = m[1].padStart(2, '0');
        const month = MONTH_MAP[monthKey];
        const monthIndex = MONTH_INDEX_MAP[monthKey];
        const year = m[3] ? m[3] : String(inferYearForMonthAndDay(parseInt(m[1], 10), monthIndex));
        return year + month + day;
      }
    }
    return formatDateYYYYMMDD(new Date());
  }

  // ==========================================================================
  // 5. Cross-Origin Image Downloader (Direct Fetch + Background Worker Fallback)
  // ==========================================================================

  async function downloadImageBlob(url) {
    if (!url) throw new Error("Empty image URL");

    let fullUrl = url;
    if (fullUrl.startsWith("//")) {
      fullUrl = "https:" + fullUrl;
    } else if (fullUrl.startsWith("/")) {
      fullUrl = "https://www.waitrose.com" + fullUrl;
    }

    // Attempt direct fetch first (succeeds when CDN returns CORS headers)
    try {
      const res = await fetch(fullUrl, { mode: "cors" });
      if (res.ok) {
        return await res.blob();
      }
    } catch (directErr) {
      console.log("[Waitrose Saver] Direct fetch failed for " + fullUrl + ", delegating to background worker...", directErr.message);
    }

    // Fallback: Ask background.js (Service Worker) to fetch the image; Service Workers
    // bypass page CORS restrictions using host_permissions declared in manifest.json.
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { action: "fetch_image_blob", url: fullUrl },
        (response) => {
          if (chrome.runtime.lastError) {
            return reject(new Error(chrome.runtime.lastError.message));
          }
          if (!response || !response.success || !response.dataUrl) {
            return reject(new Error(response?.error || "Background fetch failed"));
          }
          try {
            // Convert returned Base64 data URL back into a binary Blob for saving to disk
            const parts = response.dataUrl.split(",");
            const mime = parts[0].match(/:(.*?);/)?.[1] || "image/jpeg";
            const bstr = atob(parts[1]);
            let n = bstr.length;
            const u8arr = new Uint8Array(n);
            while (n--) {
              u8arr[n] = bstr.charCodeAt(n);
            }
            resolve(new Blob([u8arr], { type: mime }));
          } catch (convErr) {
            reject(convErr);
          }
        }
      );
    });
  }

  // ==========================================================================
  // 6. DOM Parsing: Extracting Product Cards & Order Details from Waitrose.com
  // ==========================================================================

  function extractItemsFromPods(pods) {
    const items = [];
    pods.forEach((pod, idx) => {
      const nameEl = pod.querySelector(
        "[data-testid='description'], a[data-testid='link-pdp'], [data-testid='link-pdp'], .productNameAndSize___sMlZP dd a, [data-testid*='name'], h3, h4"
      );

      const sizeEl = pod.querySelector(
        "[data-testid='product-size'], .sizeMessage___iVxLN, [data-testid*='size']"
      );

      const qtyEl = pod.querySelector(
        "[data-testid='qty'], .quantityValue___wBm_u, [data-testid*='quantity']"
      );

      const costEl = pod.querySelector(
        "[data-testid='cost'], .cost___jTTue dd, [data-testid*='price'], [data-testid*='total']"
      );

      const imgEl = pod.querySelector(
        "a[data-testid='link-pdp'] img, [data-testid='link-pdp'] img, .productImage___Q67Hy img, [data-testid*='image'] img, picture img, img"
      );

      // Extract Product Detail Page (PDP) link so clicking the exported card opens Waitrose.com
      const pdpAnchor = pod.querySelector("a[data-testid='link-pdp'], [data-testid='link-pdp'], a[href*='/ecom/products/'], a[href*='/products/']");
      let productUrl = "";
      if (pdpAnchor) {
        productUrl = pdpAnchor.getAttribute("href") || "";
      }
      if (!productUrl && nameEl && nameEl.tagName === "A") {
        productUrl = nameEl.getAttribute("href") || "";
      }
      if (!productUrl) {
        const anyAnchor = pod.querySelector("a[href]");
        if (anyAnchor) productUrl = anyAnchor.getAttribute("href") || "";
      }

      // Normalise relative Waitrose paths to full https://www.waitrose.com URLs
      if (productUrl) {
        if (productUrl.startsWith("//")) {
          productUrl = "https:" + productUrl;
        } else if (productUrl.startsWith("/")) {
          productUrl = "https://www.waitrose.com" + productUrl;
        } else if (!productUrl.startsWith("http")) {
          productUrl = "https://www.waitrose.com/" + productUrl;
        }
      }

      let name = nameEl ? nameEl.textContent.trim() : "";
      if (!name && imgEl && imgEl.alt) {
        name = imgEl.alt.trim();
      }
      if (!name) name = "Product " + (idx + 1);

      const size = sizeEl ? sizeEl.textContent.trim() : "";
      const quantity = qtyEl ? qtyEl.textContent.trim().replace(/^Qty:\s*/i, "") : "1";
      const price = costEl ? costEl.textContent.trim() : "£0.00";

      let imageUrl = "";
      if (imgEl) {
        imageUrl = imgEl.currentSrc || imgEl.src || imgEl.getAttribute("src") || imgEl.getAttribute("data-src") || "";
        if (!imageUrl && imgEl.srcset) {
          imageUrl = imgEl.srcset.split(",")[0].trim().split(" ")[0];
        }
      }

      if (imageUrl && imageUrl.startsWith("//")) {
        imageUrl = "https:" + imageUrl;
      } else if (imageUrl && imageUrl.startsWith("/")) {
        imageUrl = "https://www.waitrose.com" + imageUrl;
      }

      // Derive a clean local filename for each product picture
      let imageFileName = "";
      if (imageUrl) {
        try {
          const urlObj = new URL(imageUrl);
          const cleanPath = urlObj.pathname;
          const parts = cleanPath.split("/").filter(Boolean);
          if (parts.length > 0) {
            imageFileName = parts[parts.length - 1].split("?")[0];
          }
        } catch (e) {
          const urlParts = imageUrl.split('/');
          imageFileName = urlParts[urlParts.length - 1].split('?')[0];
        }
      }

      if (!imageFileName || !imageFileName.includes(".")) {
        const cleanName = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 30);
        imageFileName = (cleanName || "food_item_" + (idx + 1)) + ".jpg";
      }

      // Replace characters disallowed in filenames on Windows/macOS/Linux
      imageFileName = imageFileName.replace(/[\/\\?%*:|"<>]/g, "_");

      items.push({ name, size, quantity, price, imageUrl, imageFileName, productUrl });
    });
    return items;
  }

  function parseCurrentPageOrderData() {
    // Query selectors in strict priority order so an unrelated <h1> earlier in
    // the navbar/header cannot shadow the actual order heading.
    const headingEl =
      document.querySelector(".title___m0p9r h1") ||
      document.querySelector("h1.screenHeading___ZrRxs") ||
      document.querySelector("main h1, h1");
    const rawHeadingText = headingEl ? headingEl.textContent.trim() : "";

    let delTimeEl =
      document.querySelector("[data-testid='order-details-date-time']") ||
      document.querySelector("[data-testid='slot-date-and-time']") ||
      document.querySelector("[data-testid*='date-time']") ||
      document.querySelector("[data-testid*='slot']");

    let deliveryDateTimeRaw = delTimeEl ? delTimeEl.textContent.trim() : "";

    // Date detector covers relative words ("Today"), month names (with optional ordinals), and DD/MM/YYYY / YYYY-MM-DD
    const dateDetector = /\b(today|tomorrow|yesterday)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,}|\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b/i;

    // If primary slot selectors didn't capture a date, scan broader page slot/date containers
    if (!dateDetector.test(deliveryDateTimeRaw) && !dateDetector.test(rawHeadingText)) {
      const candidateEls = document.querySelectorAll("[data-testid*='delivery'], [data-testid*='date'], time, main h2, main p, dl dd");
      for (const el of candidateEls) {
        const txt = el.textContent ? el.textContent.trim() : "";
        if (txt && txt.length < 120 && dateDetector.test(txt)) {
          deliveryDateTimeRaw = txt;
          break;
        }
      }
    }

    const hasDateInSlot = dateDetector.test(deliveryDateTimeRaw);
    const hasDateInHeading = dateDetector.test(rawHeadingText);

    if (deliveryDateTimeRaw && !hasDateInSlot && hasDateInHeading) {
      const cleanHeadingDate = rawHeadingText
        .replace(/^order reserved for/i, "")
        .replace(/^delivery reserved for/i, "")
        .replace(/^order for/i, "")
        .replace(/^delivery for/i, "")
        .trim();
      deliveryDateTimeRaw = `${cleanHeadingDate} ${deliveryDateTimeRaw}`.trim();
    }

    const formattedDeliveryTitle = formatWaitroseDeliveryTitle(deliveryDateTimeRaw, rawHeadingText);
    const dateStr = extractDateStr(formattedDeliveryTitle);
    const htmlFileName = dateStr + " groceries w.html";

    let orderNumber = "";
    const orderNumEl = document.querySelector("[data-testid*='order-card-id'], dl div dd, .orderDetails___lZoCx dd");
    if (orderNumEl) {
      const numMatch = orderNumEl.textContent.match(/\d{8,12}/);
      if (numMatch) orderNumber = numMatch[0];
    }

    const statusEl = document.querySelector(".orderStatusLabel___MigM2, [data-testid='pending-order-status']");
    const status = toProperCase(statusEl ? statusEl.textContent.trim() : "Completed");

    const groupedSections = Array.from(document.querySelectorAll("[data-test='grouped-section'], section[data-testid*='group'], .groupedSection___2Z4mQ"));
    const rawCategoryGroups = [];

    if (groupedSections.length > 0) {
      groupedSections.forEach(sec => {
        const titleEl = sec.querySelector("[data-testid='product-group-title'], h2, h3");
        const categoryName = titleEl ? titleEl.textContent.trim() : "Groceries";

        const pods = Array.from(sec.querySelectorAll(
          "[data-testid='ordered-product-pod'], .orderedProductPod___oTrRh, [data-testid*='product-pod']"
        ));
        const items = extractItemsFromPods(pods);

        if (items.length > 0) {
          rawCategoryGroups.push({ categoryName, items });
        }
      });
    }

    if (rawCategoryGroups.length === 0) {
      let directPods = Array.from(document.querySelectorAll(
        "[data-testid='ordered-product-pod'], .orderedProductPod___oTrRh, [data-testid*='product-pod']"
      ));

      if (directPods.length === 0) {
        const pdpLinks = Array.from(document.querySelectorAll("a[data-testid='link-pdp']"));
        directPods = pdpLinks.map(link => link.closest("li, div[class*='pod'], div[class*='item'], div[class*='row']") || link.parentElement).filter(Boolean);
      }

      if (directPods.length > 0) {
        const items = extractItemsFromPods(directPods);
        if (items.length > 0) {
          rawCategoryGroups.push({ categoryName: "Ordered Groceries", items });
        }
      }
    }

    // Apply shared exclusion rules and count omitted items
    let totalOriginalCount = 0;
    let totalExcludedCount = 0;
    const categoryGroups = [];
    const excludedItems = [];

    rawCategoryGroups.forEach(group => {
      totalOriginalCount += group.items.length;
      const validItems = [];
      group.items.forEach(item => {
        const excluded = isTermExcluded(item.name, sharedExclusions);
        if (excluded) {
          totalExcludedCount++;
          excludedItems.push({ category: group.categoryName, ...item });
        } else {
          validItems.push(item);
        }
      });

      if (validItems.length > 0) {
        categoryGroups.push({
          categoryName: group.categoryName,
          items: validItems
        });
      }
    });

    const allRemainingItems = categoryGroups.flatMap(g => g.items);
    const totalCost = recalculateTotalCost(allRemainingItems);

    return {
      rawDateText: formattedDeliveryTitle,
      dateStr,
      htmlFileName,
      orderNumber,
      status,
      deliveryDateTime: formattedDeliveryTitle,
      totalCost,
      totalOriginalCount,
      totalExcludedCount,
      categoryGroups,
      excludedItems
    };
  }

  // ==========================================================================
  // 6b. Dependency-Free OOXML (.xlsx) Reconciliation Spreadsheet Builder
  // ==========================================================================
  // An .xlsx workbook is a standard ZIP archive containing XML documents
  // conforming to ECMA-376 SpreadsheetML. Building an uncompressed (STORE method 0)
  // ZIP directly with Uint8Array + DataView avoids third-party libraries or
  // eval/WASM issues inside Chrome extension content scripts.

  const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function computeCrc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /**
   * Packages an array of `{ name: string, data: Uint8Array }` files into a
   * valid STORE-mode (uncompressed) ZIP archive.
   */
  function createStoreZip(entries) {
    const encoder = new TextEncoder();
    const now = new Date();
    // Convert JS Date to MS-DOS time/date bitfields for ZIP headers
    const dosTime =
      ((now.getHours() & 0x1f) << 11) |
      ((now.getMinutes() & 0x3f) << 5) |
      ((now.getSeconds() >> 1) & 0x1f);
    const dosDate =
      (((Math.max(now.getFullYear(), 1980) - 1980) & 0x7f) << 9) |
      (((now.getMonth() + 1) & 0x0f) << 5) |
      (now.getDate() & 0x1f);

    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const fileData = entry.data;
      const crc = computeCrc32(fileData);
      const size = fileData.length;

      // Local File Header (30 bytes + filename length)
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);  // Signature PK\x03\x04
      lv.setUint16(4, 20, true);          // Version needed to extract (2.0)
      lv.setUint16(6, 0x0800, true);      // Bit 11 = UTF-8 filenames
      lv.setUint16(8, 0, true);           // Compression method 0 = STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);          // Extra field length
      localHeader.set(nameBytes, 30);

      // Central Directory Header (46 bytes + filename length)
      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);  // Signature PK\x01\x02
      cv.setUint16(4, 20, true);          // Version made by
      cv.setUint16(6, 20, true);          // Version needed
      cv.setUint16(8, 0x0800, true);      // Bit 11 = UTF-8 filenames
      cv.setUint16(10, 0, true);          // STORE method
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);          // Extra field length
      cv.setUint16(32, 0, true);          // Comment length
      cv.setUint16(34, 0, true);          // Disk number start
      cv.setUint16(36, 0, true);          // Internal file attrs
      cv.setUint32(38, 0, true);          // External file attrs
      cv.setUint32(42, offset, true);     // Relative offset of local header
      centralHeader.set(nameBytes, 46);

      localParts.push(localHeader, fileData);
      centralParts.push(centralHeader);
      offset += localHeader.length + fileData.length;
    }

    const centralDirSize = centralParts.reduce((acc, part) => acc + part.length, 0);

    // End of Central Directory Record (22 bytes)
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);    // Signature PK\x05\x06
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralDirSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralDirSize + eocd.length;
    const output = new Uint8Array(totalLen);
    let cursor = 0;
    for (const part of localParts) {
      output.set(part, cursor);
      cursor += part.length;
    }
    for (const part of centralParts) {
      output.set(part, cursor);
      cursor += part.length;
    }
    output.set(eocd, cursor);
    return output;
  }

  /**
   * Strips invalid XML 1.0 control characters and escapes special XML entities.
   */
  function xmlEscape(value) {
    return String(value === undefined || value === null ? "" : value)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  /**
   * Builds a worksheet XML document listing item name, parsed cost, scraped
   * cost text, and category, followed by a bold Total row using =SUM(...).
   */
  function buildBreakdownWorksheetXml(items, totalLabel) {
    const headerCells = [
      `<c r="A1" t="inlineStr" s="1"><is><t>Item Name</t></is></c>`,
      `<c r="B1" t="inlineStr" s="1"><is><t>Cost</t></is></c>`,
      `<c r="C1" t="inlineStr" s="1"><is><t>Scraped Price Text</t></is></c>`,
      `<c r="D1" t="inlineStr" s="1"><is><t>Category</t></is></c>`
    ].join("");
    const rowsXml = [`<row r="1">${headerCells}</row>`];

    let sum = 0;
    items.forEach((item, index) => {
      const rowNum = index + 2;
      const rawPrice = item.price || item.totalPrice || "";
      const costNum = parseRawPriceValue(rawPrice);
      sum += costNum;

      const cells = [
        `<c r="A${rowNum}" t="inlineStr" s="0"><is><t xml:space="preserve">${xmlEscape(item.name || "")}</t></is></c>`,
        `<c r="B${rowNum}" s="2"><v>${costNum.toFixed(2)}</v></c>`,
        `<c r="C${rowNum}" t="inlineStr" s="0"><is><t xml:space="preserve">${xmlEscape(rawPrice)}</t></is></c>`,
        `<c r="D${rowNum}" t="inlineStr" s="0"><is><t xml:space="preserve">${xmlEscape(item.category || "")}</t></is></c>`
      ].join("");
      rowsXml.push(`<row r="${rowNum}">${cells}</row>`);
    });

    const totalRowNum = items.length + 2;
    const totalFormulaCell =
      items.length > 0
        ? `<c r="B${totalRowNum}" s="3"><f>SUM(B2:B${items.length + 1})</f><v>${sum.toFixed(2)}</v></c>`
        : `<c r="B${totalRowNum}" s="3"><v>0.00</v></c>`;

    const totalRowCells = [
      `<c r="A${totalRowNum}" t="inlineStr" s="4"><is><t>${xmlEscape(totalLabel)}</t></is></c>`,
      totalFormulaCell,
      `<c r="C${totalRowNum}" t="inlineStr" s="4"><is><t></t></is></c>`,
      `<c r="D${totalRowNum}" t="inlineStr" s="4"><is><t></t></is></c>`
    ].join("");
    rowsXml.push(`<row r="${totalRowNum}">${totalRowCells}</row>`);

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<cols>` +
      `<col min="1" max="1" width="52" customWidth="1"/>` +
      `<col min="2" max="2" width="14" customWidth="1"/>` +
      `<col min="3" max="3" width="22" customWidth="1"/>` +
      `<col min="4" max="4" width="30" customWidth="1"/>` +
      `</cols>` +
      `<sheetData>${rowsXml.join("")}</sheetData>` +
      `</worksheet>`
    );
  }

  /**
   * Builds a two-sheet .xlsx workbook:
   *   Sheet 1 ("Calculation")     — every non-excluded item & total included in Recalculated Total
   *   Sheet 2 ("Excluded Items")  — items filtered out by the shared exclusions list
   */
  function buildWaitroseCalculationXlsx(orderData) {
    const encoder = new TextEncoder();

    const includedItems = [];
    orderData.categoryGroups.forEach(group => {
      group.items.forEach(item => {
        includedItems.push({ category: group.categoryName, ...item });
      });
    });

    const excludedItems = orderData.excludedItems || [];

    const contentTypesXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `</Types>`;

    const rootRelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`;

    const workbookRelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`;

    const workbookXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>` +
      `<sheet name="Calculation" sheetId="1" r:id="rId1"/>` +
      `<sheet name="Excluded Items" sheetId="2" r:id="rId2"/>` +
      `</sheets>` +
      `</workbook>`;

    // Styles:
    //   xf 0 = default text
    //   xf 1 = bold header on light slate background
    //   xf 2 = GBP currency (£#,##0.00)
    //   xf 3 = bold GBP currency with top border (Total cell)
    //   xf 4 = bold text with top border (Total label row)
    const stylesXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<numFmts count="1">` +
      `<numFmt numFmtId="164" formatCode="&quot;£&quot;#,##0.00"/>` +
      `</numFmts>` +
      `<fonts count="2">` +
      `<font><sz val="11"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
      `</fonts>` +
      `<fills count="3">` +
      `<fill><patternFill patternType="none"/></fill>` +
      `<fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>` +
      `</fills>` +
      `<borders count="2">` +
      `<border><left/><right/><top/><bottom/><diagonal/></border>` +
      `<border><left/><right/><top style="thin"><color rgb="FF334155"/></top><bottom style="double"><color rgb="FF334155"/></bottom><diagonal/></border>` +
      `</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="5">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
      `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>` +
      `<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>` +
      `</cellXfs>` +
      `</styleSheet>`;

    const sheet1Xml = buildBreakdownWorksheetXml(includedItems, "Total");
    const sheet2Xml = buildBreakdownWorksheetXml(excludedItems, "Excluded Total");

    return createStoreZip([
      { name: "[Content_Types].xml", data: encoder.encode(contentTypesXml) },
      { name: "_rels/.rels", data: encoder.encode(rootRelsXml) },
      { name: "xl/_rels/workbook.xml.rels", data: encoder.encode(workbookRelsXml) },
      { name: "xl/workbook.xml", data: encoder.encode(workbookXml) },
      { name: "xl/styles.xml", data: encoder.encode(stylesXml) },
      { name: "xl/worksheets/sheet1.xml", data: encoder.encode(sheet1Xml) },
      { name: "xl/worksheets/sheet2.xml", data: encoder.encode(sheet2Xml) }
    ]);
  }

  // ==========================================================================
  // 7. Standalone HTML Receipt Generator
  // ==========================================================================

  function generateHtmlContent(order) {
    const categoriesHTML = order.categoryGroups.map(group => {
      const itemsHTML = group.items.map(item => {
        const itemHref = item.productUrl || '#';
        const targetAttr = item.productUrl ? 'target="_blank" rel="noopener noreferrer"' : '';
        return `
        <a href="${itemHref}" ${targetAttr} class="product-item">
          <div class="product-img-box">
            <img src="${item.imageFileName}" alt="${item.name}" loading="lazy" />
          </div>
          <div class="product-details">
            <div class="product-title">${item.name}</div>
            <div class="product-size">${item.size}</div>
          </div>
          <div class="product-qty">Qty: ${item.quantity}</div>
          <div class="product-price">${item.price}</div>
        </a>
      `;
      }).join('\n');

      return `
        <section class="category-section">
          <h2 class="category-header">${group.categoryName}</h2>
          <div class="product-list">
            ${itemsHTML}
          </div>
        </section>
      `;
    }).join('\n');

    return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${order.rawDateText} | Waitrose &amp; Partners</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: "Gill Sans", "Gill Sans MT", Arial, sans-serif; background: #ffffff; color: #333333; line-height: 1.5; padding: 40px 20px; }
    .container { max-width: 800px; margin: 0 auto; background: #ffffff; }
    header.order-header { text-align: center; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 1px solid #e0e0e0; }
    .order-title { font-size: 22px; font-weight: 500; color: #111111; margin-bottom: 8px; text-transform: none; }
    .status-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; color: #168a43; text-transform: none; }
    .category-section { margin-bottom: 35px; }
    .category-header { font-size: 18px; font-weight: 400; color: #111111; padding-bottom: 10px; margin-bottom: 15px; border-bottom: 2px solid #5a802b; }
    .product-list { display: flex; flex-direction: column; gap: 12px; }
    .product-item { display: flex; align-items: center; padding: 12px 16px; border: 1px solid #eeeeee; border-radius: 6px; background: #ffffff; gap: 16px; text-decoration: none; color: inherit; transition: border-color 0.2s, box-shadow 0.2s; }
    .product-item:hover { border-color: #5a802b; box-shadow: 0 2px 8px rgba(90, 128, 43, 0.15); }
    .product-img-box { width: 75px; height: 75px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: #fafafa; border-radius: 4px; overflow: hidden; }
    .product-img-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
    .product-details { flex: 1; min-width: 0; }
    .product-title { font-size: 14px; font-weight: 500; color: #111111; margin-bottom: 4px; }
    .product-size { font-size: 12px; color: #666666; }
    .product-qty { font-size: 13px; font-weight: 600; color: #444444; min-width: 60px; text-align: center; }
    .product-price { font-size: 15px; font-weight: 600; color: #111111; min-width: 70px; text-align: right; }
    .cost-totals { margin-top: 30px; padding-top: 20px; border-top: 2px solid #111111; display: flex; justify-content: flex-end; }
    .totals-table { width: 260px; font-size: 14px; }
    .totals-row.grand-total { font-size: 18px; font-weight: 700; border-top: 1px solid #dddddd; margin-top: 6px; padding-top: 10px; color: #111111; display: flex; justify-content: space-between; }
    footer { margin-top: 50px; text-align: center; font-size: 11px; color: #888888; border-top: 1px solid #eeeeee; padding-top: 20px; }
  </style>
</head>
<body>
  <div class="container">
    <header class="order-header">
      <h1 class="order-title">${order.rawDateText}</h1>
      <div class="status-badge">
        <span>✓ ${order.status}</span>
      </div>
    </header>

    ${categoriesHTML}

    <div class="cost-totals">
      <div class="totals-table">
        <div class="totals-row grand-total">
          <span>Total:</span>
          <span>${order.totalCost}</span>
        </div>
      </div>
    </div>
    <footer>
      <p>Copyright &copy; 2026 Waitrose &amp; Partners. Saved via Cronometer Shortcode Companion.</p>
    </footer>
  </div>
</body>
</html>`;
  }

  // ==========================================================================
  // 8. Shadow DOM Sidebar UI, Pinning, Resizing & Event Wiring
  // ==========================================================================

  function updatePinnedUI() {
    if (!sidebarEl) return;

    sidebarEl.style.width = wtrWidth + "px";

    const resizer = shadowRoot ? shadowRoot.querySelector("#wtr-resizer") : null;
    if (wtrPosition === "left") {
      sidebarEl.style.left = "0";
      sidebarEl.style.right = "auto";
      sidebarEl.style.borderRight = "1px solid #334155";
      sidebarEl.style.borderLeft = "none";
      if (resizer) {
        resizer.style.left = "auto";
        resizer.style.right = "-4px";
      }
    } else {
      sidebarEl.style.right = "0";
      sidebarEl.style.left = "auto";
      sidebarEl.style.borderLeft = "1px solid #334155";
      sidebarEl.style.borderRight = "none";
      if (resizer) {
        resizer.style.right = "auto";
        resizer.style.left = "-4px";
      }
    }

    if (!isOpen) {
      sidebarEl.style.transform = wtrPosition === "left" ? "translateX(-150%)" : "translateX(150%)";
    } else {
      sidebarEl.style.transform = "translateX(0)";
    }

    const pinSvg = shadowRoot ? shadowRoot.querySelector("#wtr-pin-svg") : null;
    if (pinSvg) {
      if (isPinned) {
        pinSvg.style.color = "#84cc16";
        pinSvg.style.transform = "rotate(45deg)";
        pinSvg.setAttribute("fill", "rgba(132, 204, 22, 0.2)");
      } else {
        pinSvg.style.color = "#94a3b8";
        pinSvg.style.transform = "none";
        pinSvg.setAttribute("fill", "none");
      }
    }

    const posSvg = shadowRoot ? shadowRoot.querySelector("#wtr-position-svg") : null;
    if (posSvg) {
      if (wtrPosition === "left") {
        posSvg.innerHTML = '<path d="M5 12h14"/><path d="m13 18 6-6-6-6"/>';
      } else {
        posSvg.innerHTML = '<path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>';
      }
    }

    // When pinned, inject a <style> tag into Waitrose's <head> that narrows <html>
    // so the sidebar pushes the webpage aside rather than overlapping it.
    let layoutStyle = document.getElementById("wtr-order-layout-style");
    if (!layoutStyle) {
      layoutStyle = document.createElement("style");
      layoutStyle.id = "wtr-order-layout-style";
      document.head.appendChild(layoutStyle);
    }

    if (isOpen && isPinned) {
      let marginProp = wtrPosition === "left" ? "margin-left" : "margin-right";
      layoutStyle.textContent =
        "html { " +
        "  width: calc(100% - " + wtrWidth + "px) !important;" +
        "  " + marginProp + ": " + wtrWidth + "px !important;" +
        "  transition: width 0.3s, margin 0.3s;" +
        "}" +
        "body {" +
        "  width: 100% !important;" +
        "  min-width: 0 !important;" +
        "}" +
        "body > div {" +
        "  max-width: 100% !important;" +
        "}";
    } else {
      layoutStyle.textContent =
        "html {" +
        "  width: 100% !important;" +
        "  margin-left: 0px !important;" +
        "  margin-right: 0px !important;" +
        "  transition: width 0.3s, margin 0.3s;" +
        "}";
    }
  }

  function ensureShadowDOMHost() {
    if (!document.body) return;

    shadowHost = document.getElementById("wtr-order-saver-host");
    const isAttached = shadowHost && document.body.contains(shadowHost);

    if (!isAttached) {
      if (shadowHost && shadowHost.parentNode) {
        shadowHost.parentNode.removeChild(shadowHost);
      }

      shadowHost = document.createElement("div");
      shadowHost.id = "wtr-order-saver-host";
      Object.assign(shadowHost.style, {
        position: "fixed",
        bottom: "90px",
        right: "24px",
        width: "60px",
        height: "60px",
        zIndex: "2147483647",
        pointerEvents: "auto"
      });

      document.body.appendChild(shadowHost);
      // attachShadow({ mode: "open" }) isolates our UI CSS from Waitrose's stylesheets
      shadowRoot = shadowHost.attachShadow({ mode: "open" });
      buildShadowUI();
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function setExclusionsStatus(message, isError = false) {
    if (!shadowRoot) return;
    const statusEl = shadowRoot.querySelector("#wtr-exclusions-status");
    if (!statusEl) return;
    statusEl.style.display = message ? "block" : "none";
    statusEl.style.color = isError ? "#f87171" : "#4ade80";
    statusEl.textContent = message || "";
  }

  function renderExclusionsList() {
    if (!shadowRoot) return;

    const listEl = shadowRoot.querySelector("#wtr-exclusions-list");
    const countEl = shadowRoot.querySelector("#wtr-exclusions-count");
    if (countEl) countEl.innerText = String(sharedExclusions.length);

    if (!listEl) return;

    if (sharedExclusions.length === 0) {
      listEl.innerHTML = `
        <div style="font-size:11px; color:#94a3b8; font-style:italic; padding:8px 0; text-align:center;">
          No exclusion rules added yet.
        </div>
      `;
      return;
    }

    listEl.innerHTML = sharedExclusions.map((term, idx) => `
      <div style="background-color:#1e293b; border:1px solid #334155; border-radius:6px; padding:8px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px;">
        <span style="font-size:12px; font-family:monospace; color:#84cc16; font-weight:600; word-break:break-all;">
          ${escapeHtml(term)}
        </span>
        <div style="display:flex; align-items:center; gap:6px; shrink:0;">
          <button data-wtr-edit="${idx}" style="background:#334155; border:none; color:#cbd5e1; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer;" title="Amend term">
            ✏️ Amend
          </button>
          <button data-wtr-delete="${idx}" style="background:rgba(239,68,68,0.2); border:1px solid rgba(239,68,68,0.4); color:#f87171; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer;" title="Delete term">
            🗑️
          </button>
        </div>
      </div>
    `).join("");

    listEl.querySelectorAll("[data-wtr-edit]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const idx = parseInt(e.currentTarget.getAttribute("data-wtr-edit"), 10);
        const currentVal = sharedExclusions[idx];
        const newVal = prompt("Amend exclusion term (supports wildcards *):", currentVal);
        if (newVal !== null && newVal.trim() !== "") {
          sharedExclusions[idx] = newVal.trim();
          sharedExclusions = mergeUniqueExclusions(sharedExclusions);
          saveSharedExclusions();
          renderExclusionsList();
          if (isOpen) updateOrderDetails();
        }
      });
    });

    listEl.querySelectorAll("[data-wtr-delete]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const idx = parseInt(e.currentTarget.getAttribute("data-wtr-delete"), 10);
        sharedExclusions.splice(idx, 1);
        saveSharedExclusions();
        renderExclusionsList();
        if (isOpen) updateOrderDetails();
      });
    });
  }

  function switchTab(tabName) {
    currentTab = tabName;
    if (!shadowRoot) return;

    const navWrite = shadowRoot.querySelector("#wtr-nav-write");
    const navExclude = shadowRoot.querySelector("#wtr-nav-exclude");
    const viewWrite = shadowRoot.querySelector("#wtr-view-write");
    const viewExclude = shadowRoot.querySelector("#wtr-view-exclusions");

    if (tabName === "write") {
      if (navWrite) {
        navWrite.style.backgroundColor = "#84cc16";
        navWrite.style.color = "#0f172a";
      }
      if (navExclude) {
        navExclude.style.backgroundColor = "#1e293b";
        navExclude.style.color = "#94a3b8";
      }
      if (viewWrite) viewWrite.style.display = "flex";
      if (viewExclude) viewExclude.style.display = "none";
    } else {
      if (navWrite) {
        navWrite.style.backgroundColor = "#1e293b";
        navWrite.style.color = "#94a3b8";
      }
      if (navExclude) {
        navExclude.style.backgroundColor = "#84cc16";
        navExclude.style.color = "#0f172a";
      }
      if (viewWrite) viewWrite.style.display = "none";
      if (viewExclude) viewExclude.style.display = "flex";
    }
  }

  function buildShadowUI() {
    if (!shadowRoot) return;
    
    const style = document.createElement("style");
    style.textContent = `
      :host {
        display: block !important;
        width: 60px !important;
        height: 60px !important;
      }
      #wtr-toggle-btn {
        width: 60px;
        height: 60px;
        border-radius: 50%;
        background-color: #5a802b;
        color: #ffffff;
        border: 3px solid #ffffff;
        box-shadow: 0 8px 24px rgba(0,0,0,0.5);
        font-size: 28px;
        font-family: system-ui, -apple-system, sans-serif;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: transform 0.2s ease, background-color 0.2s, box-shadow 0.2s;
        outline: none;
      }
      #wtr-toggle-btn:hover {
        transform: scale(1.12);
        background-color: #4a6d21;
      }
      #wtr-sidebar {
        position: fixed;
        top: 0;
        right: 0;
        width: 380px;
        height: 100vh;
        background-color: #0f172a;
        color: #f8fafc;
        box-shadow: -8px 0 32px rgba(0,0,0,0.5);
        z-index: 2147483646;
        display: flex;
        flex-direction: column;
        font-family: system-ui, -apple-system, sans-serif;
        transform: translateX(100%);
        transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .wtr-icon-btn {
        background: none;
        border: none;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 4px;
        cursor: pointer;
        transition: background-color 0.2s;
        border-radius: 4px;
      }
      .wtr-icon-btn:hover {
        background-color: #1e293b;
      }
      .wtr-nav-tab {
        flex: 1;
        padding: 8px 12px;
        border: none;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        transition: background-color 0.2s, color 0.2s;
      }
    `;
    shadowRoot.appendChild(style);

    toggleBtn = document.createElement("button");
    toggleBtn.id = "wtr-toggle-btn";
    toggleBtn.innerHTML = "🛒";
    toggleBtn.title = "Waitrose Order Local Writer";
    toggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePanel();
    });
    shadowRoot.appendChild(toggleBtn);

    sidebarEl = document.createElement("div");
    sidebarEl.id = "wtr-sidebar";
    sidebarEl.innerHTML = `
      <div style="background-color: #020617; border-bottom: 1px solid #1e293b;">
        <div style="padding: 12px 16px; display: flex; align-items: center; justify-content: space-between;">
          <h3 style="margin:0; font-size:14px; font-weight:700; color:#84cc16; display:flex; align-items:center; gap:8px;">
            <span>🛒</span> Waitrose Order Writer
          </h3>
          <div style="display: flex; align-items: center; gap: 8px;">
            <button id="wtr-position" class="wtr-icon-btn" title="Toggle Sidebar Position">
              <svg id="wtr-position-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;">
                <path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>
              </svg>
            </button>
            <button id="wtr-pin" class="wtr-icon-btn" title="Pin Sidebar (Reduce Page Width)">
              <svg id="wtr-pin-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;">
                <line x1="12" y1="17" x2="12" y2="22"></line>
                <path d="M5 17h14v-1.76a2 2 0 0 0-.44-1.24l-2.33-2.9A2 2 0 0 1 15.79 9.9V5a1 1 0 0 0-1-1H9.21a1 1 0 0 0-1 1v4.9a2 2 0 0 1-.44 1.21l-2.33 2.9a2 2 0 0 0-.44 1.24V17Z"></path>
              </svg>
            </button>
            <button id="wtr-close" style="background:none; border:none; color:#94a3b8; font-size:22px; cursor:pointer; padding:2px; line-height:1;" title="Close Panel">&times;</button>
          </div>
        </div>

        <!-- Top Navigation Bar Tabs -->
        <div style="display: flex; background-color: #0f172a; border-top: 1px solid #1e293b; padding: 6px 12px; gap: 8px;">
          <button id="wtr-nav-write" class="wtr-nav-tab" style="background-color:#84cc16; color:#0f172a;">
            <span>💾</span> Write File
          </button>
          <button id="wtr-nav-exclude" class="wtr-nav-tab" style="background-color:#1e293b; color:#94a3b8;">
            <span>🚫</span> Exclusions (<span id="wtr-exclusions-count">0</span>)
          </button>
        </div>
      </div>

      <div style="flex:1; overflow-y:auto; position:relative;">
        <!-- TAB 1: WRITE FILE -->
        <div id="wtr-view-write" style="display:flex; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#84cc16; margin-bottom:6px;">Current Order Detected</div>
            <div id="wtr-order-details" style="font-size:11px; font-family:monospace; color:#cbd5e1; line-height:1.6;">
              <div>Title: <strong id="wtr-order-title"></strong></div>
              <div>File: <span id="wtr-order-file" style="color:#84cc16;"></span></div>
              <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px;">
                <span>Recalculated total: <strong id="wtr-order-total" style="color:#84cc16;"></strong></span>
                <button id="wtr-output-calc" type="button" style="background-color:#2563eb; color:#ffffff; border:1px solid #3b82f6; padding:2px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer; font-family:system-ui,-apple-system,sans-serif;" title="Download a .xlsx breakdown of the items and costs used in this calculation">
                  Output calculation
                </button>
              </div>
              <div>Items: <span id="wtr-order-items"></span></div>
            </div>
            <div style="margin-top:8px; padding:6px 8px; background-color:rgba(22,101,52,0.2); border:1px solid rgba(34,197,94,0.3); border-radius:4px; font-size:10px; color:#4ade80;">
              🔒 Delivery address omitted for privacy.
            </div>
          </div>

          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1; margin-bottom:6px;">Target Local Folder</div>
            <button id="wtr-select-folder" style="width:100%; background-color:#334155; color:white; border:1px solid #475569; padding:8px 12px; border-radius:6px; font-size:12px; font-weight:600; cursor:pointer;">
              Choose Local Folder
            </button>
            <div id="wtr-folder-name" style="margin-top:8px; font-size:10px; font-family:monospace; color:#94a3b8; word-break:break-all;">
              No folder selected yet.
            </div>
          </div>

          <button id="wtr-write-files" style="width:100%; background-color:#84cc16; color:#0f172a; border:none; padding:12px; border-radius:6px; font-size:13px; font-weight:800; cursor:pointer;">
            💾 Write HTML & Food Pictures
          </button>

          <div id="wtr-status-log" style="font-size:11px; font-family:monospace; color:#84cc16; min-height:20px; line-height:1.5;"></div>
        </div>

        <!-- TAB 2: EXCLUSIONS LIST (SHARED ACROSS WAITROSE, OCADO & CRONOMETER) -->
        <div id="wtr-view-exclusions" style="display:none; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#60a5fa; margin-bottom:4px;">Shared Product Exclusion Rules</div>
            <div style="font-size:11px; color:#94a3b8; line-height:1.4;">
              Items matching any rule below will be omitted from the outputted HTML and food pictures. The total cost is automatically recalculated as the sum of displayed items.
              <br/><span style="color:#93c5fd;">Shared across Waitrose, Ocado, and Cronometer Config. Wildcards e.g. <code>*toilet block*</code> supported.</span>
            </div>
          </div>

          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1;">Import / Export Exclusions (.json)</div>
            <div style="display:flex; gap:8px;">
              <button id="wtr-export-json-btn" style="flex:1; background-color:#16a34a; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">
                Export JSON
              </button>
              <button id="wtr-import-json-btn" style="flex:1; background-color:#2563eb; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">
                Import JSON
              </button>
              <input id="wtr-import-file-input" type="file" accept=".json,application/json" style="display:none;" />
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; font-size:11px; color:#cbd5e1; padding-top:2px;">
              <span style="color:#94a3b8;">Import mode:</span>
              <div style="display:flex; align-items:center; gap:12px;">
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="wtr-import-mode" value="replace" checked style="accent-color:#2563eb; cursor:pointer;" />
                  <span>Replace</span>
                </label>
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="wtr-import-mode" value="merge" style="accent-color:#16a34a; cursor:pointer;" />
                  <span>Merge</span>
                </label>
              </div>
            </div>
            <div id="wtr-exclusions-status" style="display:none; font-size:10px; font-family:monospace; line-height:1.4;"></div>
          </div>

          <div style="display:flex; gap:8px;">
            <input id="wtr-add-term-input" type="text" placeholder="e.g. *toilet block*" style="flex:1; background-color:#1e293b; border:1px solid #334155; color:#f8fafc; padding:8px 10px; border-radius:6px; font-size:12px; outline:none;" />
            <button id="wtr-add-term-btn" style="background-color:#84cc16; color:#0f172a; border:none; padding:8px 14px; border-radius:6px; font-size:12px; font-weight:700; cursor:pointer;">
              Add
            </button>
          </div>

          <div id="wtr-exclusions-list" style="display:flex; flex-direction:column; gap:8px;"></div>
        </div>
      </div>

      <div id="wtr-resizer" style="position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; cursor: col-resize; z-index: 999999; background: transparent;"></div>
    `;
    shadowRoot.appendChild(sidebarEl);

    // Restore previously selected directory handle from IndexedDB
    getStoredDirectoryHandle("waitrose_folder_handle").then((storedHandle) => {
      if (storedHandle) {
        directoryHandle = storedHandle;
        const folderNameEl = shadowRoot.querySelector("#wtr-folder-name");
        if (folderNameEl) {
          folderNameEl.innerText = "Folder: " + storedHandle.name;
        }
      }
    });

    shadowRoot.querySelector("#wtr-nav-write").addEventListener("click", () => switchTab("write"));
    shadowRoot.querySelector("#wtr-nav-exclude").addEventListener("click", () => switchTab("exclusions"));

    // Download .xlsx breakdown of items, costs, and recalculated total using browser download
    const outputCalcBtn = shadowRoot.querySelector("#wtr-output-calc");
    if (outputCalcBtn) {
      outputCalcBtn.addEventListener("click", () => {
        const logEl = shadowRoot.querySelector("#wtr-status-log");
        try {
          const orderData = parseCurrentPageOrderData();
          if (orderData.totalOriginalCount === 0) {
            if (logEl) {
              logEl.innerHTML = `<span style="color:#f87171;">No Waitrose order items detected on this page yet. Open a Waitrose order details page and try again.</span>`;
            }
            return;
          }

          const xlsxBytes = buildWaitroseCalculationXlsx(orderData);
          const xlsxFileName = `${orderData.dateStr} waitrose calculation.xlsx`;
          const blob = new Blob([xlsxBytes], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = xlsxFileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 1000);

          if (logEl) {
            logEl.innerHTML = `<span style="color:#4ade80;">✓ Downloaded ${escapeHtml(xlsxFileName)}!</span>`;
          }
        } catch (err) {
          console.error("[Waitrose Saver] Failed to generate calculation spreadsheet:", err);
          if (logEl) {
            logEl.innerHTML = `<span style="color:#f87171;">Calculation export error: ${escapeHtml(err.message)}</span>`;
          }
        }
      });
    }

    const addInput = shadowRoot.querySelector("#wtr-add-term-input");
    const addBtn = shadowRoot.querySelector("#wtr-add-term-btn");

    const submitNewTerm = () => {
      if (!addInput) return;
      const val = addInput.value.trim();
      if (val) {
        sharedExclusions = mergeUniqueExclusions(sharedExclusions, [val]);
        addInput.value = "";
        saveSharedExclusions();
        renderExclusionsList();
        updateOrderDetails();
        setExclusionsStatus(`Added "${val}" to shared exclusions.`);
      }
    };

    if (addBtn) addBtn.addEventListener("click", submitNewTerm);
    if (addInput) {
      addInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") submitNewTerm();
      });
    }

    // Export shared exclusions as exclusions.json via standard browser download
    const exportJsonBtn = shadowRoot.querySelector("#wtr-export-json-btn");
    if (exportJsonBtn) {
      exportJsonBtn.addEventListener("click", () => {
        try {
          const jsonText = JSON.stringify(sharedExclusions, null, 2);
          const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "exclusions.json";
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setExclusionsStatus(`Exported ${sharedExclusions.length} rules to exclusions.json.`);
        } catch (err) {
          setExclusionsStatus("Export failed: " + err.message, true);
        }
      });
    }

    // Import shared exclusions from a .json file with Replace (default) or Merge mode
    const importJsonBtn = shadowRoot.querySelector("#wtr-import-json-btn");
    const importFileInput = shadowRoot.querySelector("#wtr-import-file-input");
    if (importJsonBtn && importFileInput) {
      importJsonBtn.addEventListener("click", () => {
        importFileInput.click();
      });

      importFileInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          if (!Array.isArray(parsed) || !parsed.every(item => typeof item === "string")) {
            throw new Error("File must contain a JSON array of exclusion strings.");
          }

          const cleanedImported = mergeUniqueExclusions(parsed);
          const modeEl = shadowRoot.querySelector("input[name='wtr-import-mode']:checked");
          const importMode = modeEl ? modeEl.value : "replace";

          if (importMode === "merge") {
            const beforeCount = sharedExclusions.length;
            sharedExclusions = mergeUniqueExclusions(sharedExclusions, cleanedImported);
            const addedCount = sharedExclusions.length - beforeCount;
            setExclusionsStatus(`Merged ${addedCount} new rule(s) (${sharedExclusions.length} total).`);
          } else {
            sharedExclusions = cleanedImported;
            setExclusionsStatus(`Replaced exclusions with ${sharedExclusions.length} rule(s) from ${file.name}.`);
          }

          saveSharedExclusions();
          renderExclusionsList();
          updateOrderDetails();
        } catch (err) {
          setExclusionsStatus("Import error: " + err.message, true);
        } finally {
          importFileInput.value = "";
        }
      });
    }

    // Sidebar edge resize drag handling (attach global document listeners at most once)
    const resizer = shadowRoot.querySelector("#wtr-resizer");

    if (resizer) {
      resizer.addEventListener("mousedown", (e) => {
        isResizing = true;
        resizeStartX = e.clientX;
        resizeStartWidth = parseInt(getComputedStyle(sidebarEl).width, 10);
        document.body.style.cursor = "col-resize";
        if (isPinned) {
          document.body.style.transition = "none";
        }
      });
    }

    if (!hasResizeListeners) {
      hasResizeListeners = true;
      document.addEventListener("mousemove", (e) => {
        if (!isResizing || !sidebarEl) return;
        let delta = wtrPosition === "left" ? e.clientX - resizeStartX : resizeStartX - e.clientX;
        let newWidth = resizeStartWidth + delta;
        if (newWidth < 280) newWidth = 280;
        if (newWidth > 800) newWidth = 800;
        sidebarEl.style.width = newWidth + "px";

        if (isPinned) {
          if (wtrPosition === "left") {
            document.body.style.marginLeft = newWidth + "px";
            document.body.style.marginRight = "0px";
          } else {
            document.body.style.marginRight = newWidth + "px";
            document.body.style.marginLeft = "0px";
          }
        }
      });

      document.addEventListener("mouseup", () => {
        if (isResizing && sidebarEl) {
          isResizing = false;
          document.body.style.cursor = "";
          let finalWidth = parseInt(getComputedStyle(sidebarEl).width, 10);
          wtrWidth = finalWidth;
          if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({ wtr_width: finalWidth }, () => {
              updatePinnedUI();
            });
          } else {
            updatePinnedUI();
          }
        }
      });
    }

    shadowRoot.querySelector("#wtr-pin").addEventListener("click", () => {
      isPinned = !isPinned;
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ wtr_pinned: isPinned }, () => {
          updatePinnedUI();
        });
      } else {
        updatePinnedUI();
      }
    });

    shadowRoot.querySelector("#wtr-position").addEventListener("click", () => {
      wtrPosition = wtrPosition === "right" ? "left" : "right";
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ wtr_position: wtrPosition }, () => {
          updatePinnedUI();
        });
      } else {
        updatePinnedUI();
      }
    });

    shadowRoot.querySelector("#wtr-close").addEventListener("click", () => togglePanel(false));

    // Folder Picker button handler
    shadowRoot.querySelector("#wtr-select-folder").addEventListener("click", async () => {
      try {
        if (typeof window.showDirectoryPicker !== "function") {
          alert("File System Access API is not supported by your browser in this context.");
          return;
        }
        directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
        await saveDirectoryHandle("waitrose_folder_handle", directoryHandle);
        shadowRoot.querySelector("#wtr-folder-name").innerText = "Folder: " + directoryHandle.name;
      } catch (err) {
        if (err.name !== "AbortError") {
          alert(err.message || "Failed to choose folder.");
        }
      }
    });

    // Write HTML & Pictures handler (reuses existing permission if already granted,
    // and locks the button while in-flight to prevent accidental double writes).
    const writeBtn = shadowRoot.querySelector("#wtr-write-files");
    writeBtn.addEventListener("click", async () => {
      if (isWritingFiles) return;
      isWritingFiles = true;
      writeBtn.disabled = true;
      writeBtn.style.opacity = "0.6";
      writeBtn.style.cursor = "wait";

      try {
        const orderData = parseCurrentPageOrderData();
        const logEl = shadowRoot.querySelector("#wtr-status-log");

        if (orderData.totalOriginalCount === 0) {
          logEl.innerHTML = `<span style="color:#f87171;">No Waitrose order items detected on this page yet. Open a Waitrose order details page and try again.</span>`;
          return;
        }

        if (!directoryHandle) {
          directoryHandle = await getStoredDirectoryHandle("waitrose_folder_handle");
        }

        let hasPermission = false;
        if (directoryHandle) {
          try {
            let perm = await directoryHandle.queryPermission({ mode: "readwrite" });
            if (perm === "granted") {
              hasPermission = true;
            } else if (perm === "prompt") {
              perm = await directoryHandle.requestPermission({ mode: "readwrite" });
              if (perm === "granted") {
                hasPermission = true;
              }
            }
          } catch (permErr) {
            console.warn("[Waitrose Saver] Permission query failed:", permErr);
          }
        }

        if (!directoryHandle || !hasPermission) {
          try {
            if (typeof window.showDirectoryPicker !== "function") {
              alert("File System Access API is not supported by your browser in this context.");
              return;
            }
            directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
            await saveDirectoryHandle("waitrose_folder_handle", directoryHandle);
            const folderNameEl = shadowRoot.querySelector("#wtr-folder-name");
            if (folderNameEl) folderNameEl.innerText = "Folder: " + directoryHandle.name;
            hasPermission = true;
          } catch (err) {
            if (err.name !== "AbortError") {
              alert(err.message || "Failed to choose folder.");
            }
            return;
          }
        }

        const htmlContent = generateHtmlContent(orderData);
        logEl.innerText = "Writing files...";

        const htmlHandle = await directoryHandle.getFileHandle(orderData.htmlFileName, { create: true });
        const htmlWritable = await htmlHandle.createWritable();
        await htmlWritable.write(htmlContent);
        await htmlWritable.close();

        let imgCount = 0;
        let failCount = 0;
        const totalImages = orderData.categoryGroups.reduce(
          (acc, g) => acc + g.items.filter(i => Boolean(i.imageUrl)).length,
          0
        );

        for (const group of orderData.categoryGroups) {
          for (const item of group.items) {
            if (item.imageUrl && item.imageFileName) {
              logEl.innerText = `Saving (${imgCount + 1}/${totalImages}): ${item.imageFileName}...`;
              try {
                const blob = await downloadImageBlob(item.imageUrl);
                const imgHandle = await directoryHandle.getFileHandle(item.imageFileName, { create: true });
                const imgWritable = await imgHandle.createWritable();
                await imgWritable.write(blob);
                await imgWritable.close();
                imgCount++;
              } catch (e) {
                console.warn("[Waitrose Saver] Could not download image: " + item.imageUrl, e);
                failCount++;
              }
            }
          }
        }

        if (failCount > 0 && imgCount === 0) {
          logEl.innerHTML = `<span style="color:#f87171;">Saved ${orderData.htmlFileName}, but pictures failed to download. Check background console for errors.</span>`;
        } else if (failCount > 0) {
          logEl.innerHTML = `<span style="color:#fbbf24;">Saved ${orderData.htmlFileName} & ${imgCount} food pictures (${failCount} failed).</span>`;
        } else {
          logEl.innerHTML = `<span style="color:#4ade80;">✓ Saved ${orderData.htmlFileName} & ${imgCount} food pictures!</span>`;
        }
      } catch (err) {
        console.error("Write error:", err);
        const logEl = shadowRoot ? shadowRoot.querySelector("#wtr-status-log") : null;
        if (logEl) logEl.innerText = "Error: " + err.message;
      } finally {
        isWritingFiles = false;
        writeBtn.disabled = false;
        writeBtn.style.opacity = "1";
        writeBtn.style.cursor = "pointer";
      }
    });

    renderExclusionsList();
    updateOrderDetails();
    updatePinnedUI();
  }

  function updateOrderDetails() {
    const orderData = parseCurrentPageOrderData();
    if (!shadowRoot) return;
    const titleEl = shadowRoot.querySelector("#wtr-order-title");
    const fileEl = shadowRoot.querySelector("#wtr-order-file");
    const totalEl = shadowRoot.querySelector("#wtr-order-total");
    const itemsEl = shadowRoot.querySelector("#wtr-order-items");

    if (titleEl && fileEl && totalEl && itemsEl) {
      let totalItems = 0;
      orderData.categoryGroups.forEach(g => totalItems += g.items.length);
      const excludedTag = orderData.totalExcludedCount > 0 ? ` <span style="color:#38bdf8;">(${orderData.totalExcludedCount} excluded)</span>` : "";
      if (titleEl.textContent !== orderData.rawDateText) titleEl.textContent = orderData.rawDateText;
      if (fileEl.textContent !== orderData.htmlFileName) fileEl.textContent = orderData.htmlFileName;
      if (totalEl.textContent !== orderData.totalCost) totalEl.textContent = orderData.totalCost;
      const nextItemsHtml = `${totalItems} displayed${excludedTag} across ${orderData.categoryGroups.length} categories`;
      if (itemsEl.innerHTML !== nextItemsHtml) itemsEl.innerHTML = nextItemsHtml;
    }
  }

  function togglePanel(force) {
    isOpen = typeof force === "boolean" ? force : !isOpen;
    if (sidebarEl) {
      updatePinnedUI();
      if (isOpen) updateOrderDetails();
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.action === "toggle_waitrose_panel") {
      ensureShadowDOMHost();
      togglePanel();
      sendResponse({ status: "toggled" });
    }
  });

  loadWaitroseSettings();

  // Periodically verify our Shadow DOM host wasn't removed by React client-side routing
  setInterval(() => {
    ensureShadowDOMHost();
    if (isOpen) updateOrderDetails();
  }, 500);

  const observer = new MutationObserver(() => {
    ensureShadowDOMHost();
  });

  function startObserver() {
    if (document.body) {
      ensureShadowDOMHost();
      observer.observe(document.body, { childList: true, subtree: false });
    } else {
      setTimeout(startObserver, 50);
    }
  }

  startObserver();
})();
