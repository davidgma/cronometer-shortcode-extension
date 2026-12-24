/**
 * ============================================================================
 * Ocado Order Local Writer — Chrome Extension Content Script
 * ============================================================================
 *
 * Purpose:
 *   Runs automatically on ocado.com pages, injects an isolated Shadow DOM
 *   sidebar UI, parses the Ocado receipt items and delivery slot from the DOM,
 *   resolves relative day labels like "Today" into full calendar dates
 *   (e.g. "12 Jan 2026"), applies wildcard exclusions, recalculates the
 *   displayed order total, and writes a clean standalone HTML file + product
 *   images to a local folder.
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
 *   - MutationObserver API (Monitoring SPA navigation updates):
 *     https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
 *   - JavaScript Date & Regular Expressions (MDN):
 *     https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date
 *     https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_expressions
 *   - Blob, URL.createObjectURL & File Reading APIs (JSON & .xlsx Export/Import):
 *     https://developer.mozilla.org/en-US/docs/Web/API/Blob
 *     https://developer.mozilla.org/en-US/docs/Web/API/File/text
 *   - Typed Arrays & DataView (Binary STORE-mode ZIP packaging for .xlsx):
 *     https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/DataView
 *     https://developer.mozilla.org/en-US/docs/Web/API/TextEncoder
 *   - ECMA-376 Office Open XML SpreadsheetML (.xlsx format):
 *     https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document
 * ============================================================================
 */

// Wrap all logic inside an Immediately Invoked Function Expression (IIFE)
// to prevent polluting Ocado's global `window` namespace.
(function() {
  if (window.hasOcadoOrderSaverInjected) return;
  window.hasOcadoOrderSaverInjected = true;

  // --- UI & State References ---
  let shadowHost = null;      // Container <div> appended to Ocado's <body>
  let shadowRoot = null;      // Isolated Shadow DOM root
  let toggleBtn = null;       // Floating launcher button
  let sidebarEl = null;       // Slide-out drawer element inside Shadow DOM
  let directoryHandle = null; // FileSystemDirectoryHandle cached from IndexedDB
  let isOpen = false;         // Drawer open/closed state
  let currentTab = "write";   // 'write' | 'exclusions'
  let isWritingFiles = false; // Re-entrancy lock so double-clicks cannot trigger duplicate writes
  let isResizing = false;
  let resizeStartX = 0;
  let resizeStartWidth = 380;
  let hasResizeListeners = false;

  // Shared wildcard exclusion patterns (case-insensitive) synced across Waitrose, Ocado & Cronometer
  let sharedExclusions = ["*toilet roll*", "*toilet block*", "*sanitary*", "*kitchen roll*"];

  // Sidebar pin / position / width preferences synced via chrome.storage.local
  let isPinned = false;
  let ocdPosition = "right";
  let ocdWidth = 380;

  // ==========================================================================
  // 1. IndexedDB Persistence for File System Directory Handles
  // ==========================================================================
  // Directory handles cannot be saved to JSON storage; IndexedDB stores the
  // live structured handle so users don't have to re-select their folder.

  function openFolderDB() {
    return new Promise((resolve, reject) => {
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
      console.warn("[Ocado Saver] Error reading stored folder handle:", err);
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
      console.warn("[Ocado Saver] Error saving folder handle:", err);
    }
  }

  // ==========================================================================
  // 2. Chrome Extension Storage Sync (Settings & Single-Source Exclusion Rules)
  // ==========================================================================

  /**
   * Merges multiple wildcard rule arrays without duplicates (comparing trimmed
   * lowercase values while keeping original casing and first-seen order).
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

  function loadOcadoSettings() {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(
        [
          "ocd_pinned",
          "ocd_position",
          "ocd_width",
          "exclusions",
          "wtr_exclusions",
          "ocd_exclusions",
          "exclusions_migrated_v1"
        ],
        (result) => {
          isPinned = result.ocd_pinned || false;
          ocdPosition = result.ocd_position || "right";
          ocdWidth = result.ocd_width || 380;

          const hasAnyStoredList =
            Array.isArray(result.exclusions) ||
            Array.isArray(result.wtr_exclusions) ||
            Array.isArray(result.ocd_exclusions);

          if (!result.exclusions_migrated_v1 && hasAnyStoredList) {
            // One-time migration: combine legacy Waitrose, Ocado & Cronometer rules into 'exclusions'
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

  // Keep UI synced live whenever exclusions are changed in Waitrose, Ocado, or Cronometer Config
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local") {
        if (changes.ocd_pinned !== undefined) {
          isPinned = changes.ocd_pinned.newValue || false;
          updatePinnedUI();
        }
        if (changes.ocd_position !== undefined) {
          ocdPosition = changes.ocd_position.newValue || "right";
          updatePinnedUI();
        }
        if (changes.ocd_width !== undefined) {
          ocdWidth = changes.ocd_width.newValue || 380;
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
  // 3. Product Exclusion Matching & Total Recalculation
  // ==========================================================================

  /**
   * Matches product names against exclusion terms (supports '*' wildcards,
   * case-insensitively).
   */
  function isTermExcluded(productName, terms) {
    if (!productName || !terms || terms.length === 0) return false;
    const lowerName = productName.toLowerCase().trim();
    return terms.some(rawTerm => {
      if (!rawTerm || !rawTerm.trim()) return false;
      const term = rawTerm.trim().toLowerCase();
      if (!term.includes("*")) {
        return lowerName.includes(term);
      }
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
   * Shared across item extraction, recalculateTotalCost, and the .xlsx export.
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
   * Recalculates the total paid based only on the non-excluded items shown.
   */
  function recalculateTotalCost(items) {
    let currencySymbol = "£";
    let sum = 0;
    items.forEach(item => {
      const rawPrice = item.totalPrice || item.price || "";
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

  const MONTH_MAP = {
    january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2,
    april: 3, apr: 3, may: 4, june: 5, jun: 5, july: 6, jul: 6,
    august: 7, aug: 7, september: 8, sep: 8, sept: 8, october: 9, oct: 9,
    november: 10, nov: 10, december: 11, dec: 11
  };

  const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function formatDateDisplay(dateObj) {
    const d = dateObj || new Date();
    return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  function formatDateYYYYMMDD(dateObj) {
    const d = dateObj || new Date();
    const year = String(d.getFullYear());
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}${month}${day}`;
  }

  function normalizeDateText(text) {
    if (!text) return "";
    let clean = text;
    clean = clean.replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, "$1");
    clean = clean.replace(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g, (_m, dd, mm, yyyy) => {
      const mIdx = parseInt(mm, 10) - 1;
      if (mIdx >= 0 && mIdx <= 11) {
        return `${parseInt(dd, 10)} ${SHORT_MONTHS[mIdx]} ${yyyy}`;
      }
      return _m;
    });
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
   * Replaces relative day words ("Today", "Tomorrow", "Yesterday") with a
   * concrete calendar date (e.g. "12 Jan 2026") so archived HTML files always
   * retain the exact date of the order when viewed in the future.
   */
  function resolveRelativeDateTerms(text) {
    if (!text) return "";
    const normalized = normalizeDateText(text);
    if (!/\b(today|tomorrow|yesterday)\b/i.test(normalized)) {
      return normalized;
    }

    // If the site already includes "DD Month" next to "Today" (e.g. "Today, 12 Jan"),
    // strip the relative keyword so we don't print the date twice.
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
   * Infers the missing year when Ocado omits it from a delivery slot string.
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
   * Extracts a sortable YYYYMMDD string for the output filename (e.g. "20260112").
   * Falls back to today's actual date if no valid date is found on the page.
   */
  function extractDateStr(rawDateText) {
    if (!rawDateText) return formatDateYYYYMMDD(new Date());
    const resolved = resolveRelativeDateTerms(rawDateText);
    const match = resolved.match(/(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/i);
    if (match) {
      const monthKey = match[2].toLowerCase();
      if (MONTH_MAP[monthKey] !== undefined) {
        const day = parseInt(match[1], 10);
        const monthIndex = MONTH_MAP[monthKey];
        const dayStr = String(day).padStart(2, '0');
        const monthStr = String(monthIndex + 1).padStart(2, '0');

        let year = match[3] ? parseInt(match[3], 10) : inferYearForMonthAndDay(day, monthIndex);
        return `${year}${monthStr}${dayStr}`;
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
      fullUrl = "https://www.ocado.com" + fullUrl;
    }

    try {
      const res = await fetch(fullUrl, { mode: "cors" });
      if (res.ok) {
        return await res.blob();
      }
    } catch (directErr) {
      console.log("[Ocado Saver] Direct fetch failed for " + fullUrl + ", delegating to background worker...", directErr.message);
    }

    // Fallback to Service Worker (background.js) which bypasses CDN CORS checks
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

  function toProperCase(str) {
    if (!str) return "";
    let clean = str;
    clean = clean.replace(/\b([A-Z])([A-Z]+)\b/g, (match, p1, p2) => p1 + p2.toLowerCase());
    clean = clean.replace(/(\d+)(AM|PM)/gi, (m, d, ap) => `${d}${ap.toLowerCase()}`);
    return clean;
  }

  /**
   * Formats Ocado's delivery slot into Proper Case with full year and resolved
   * calendar dates (never leaving "Today" in the saved HTML header).
   */
  function formatDeliverySlotWithYear(rawText) {
    if (!rawText) return `Delivery for ${formatDateDisplay(new Date())}`;

    let clean = rawText
      .replace(/^delivery reserved for/i, "")
      .replace(/^delivery for/i, "")
      .replace(/^order reserved for/i, "")
      .replace(/^order for/i, "")
      .trim();

    // Replace "Today" / "Tomorrow" / "Yesterday" before parsing day & month
    clean = resolveRelativeDateTerms(clean);
    clean = toProperCase(clean);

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
        const monthIndex = MONTH_MAP[monthKey] !== undefined ? MONTH_MAP[monthKey] : new Date().getMonth();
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

  // ==========================================================================
  // 6. DOM Parsing: Extracting Ocado Products & Order Slot Info
  // ==========================================================================

  function extractItemsFromOcadoPage() {
    const items = [];
    const receivedAccordion = document.querySelector("div[data-test='received-items-accordion'], [data-test='received-items-accordion']");
    const searchRoot = receivedAccordion || document;

    const nameEls = Array.from(searchRoot.querySelectorAll("[data-test='receipt-element-product-name']"));

    nameEls.forEach((nameEl, idx) => {
      const cardContainer = nameEl.closest("._box_scheu_1, .sc-xnlio4-2, [class*='receipt-element'], [class*='product']") || nameEl.parentElement.parentElement.parentElement;

      const rawNameText = nameEl ? nameEl.textContent.trim() : "";
      if (!rawNameText) return;

      let quantityStr = "1";
      let name = rawNameText;
      const qtyMatch = rawNameText.match(/^(\d+)[хxX]\s*(.*)/i);
      if (qtyMatch) {
        quantityStr = qtyMatch[1];
        name = qtyMatch[2].trim();
      }
      const qtyNum = parseInt(quantityStr, 10) || 1;

      name = toProperCase(name);

      const sizeEl = cardContainer ? cardContainer.querySelector("[data-test='receipt-element-product-size-details']") : null;
      let size = sizeEl ? sizeEl.textContent.trim() : "";
      size = toProperCase(size);

      const pricePerItemEl = cardContainer ? cardContainer.querySelector("[data-test='receipt-element-price-per-item-text']") : null;
      let unitPriceText = pricePerItemEl ? pricePerItemEl.textContent.trim() : "";
      unitPriceText = toProperCase(unitPriceText);

      const totalPriceEl = cardContainer ? cardContainer.querySelector("[data-test='receipt-element-total-product-price']") : null;
      let totalPriceText = totalPriceEl ? totalPriceEl.textContent.trim() : "";
      totalPriceText = toProperCase(totalPriceText);

      let numericUnitPrice = parseRawPriceValue(unitPriceText);
      let numericTotalPrice = parseRawPriceValue(totalPriceText);

      if (numericUnitPrice === 0 && numericTotalPrice > 0) {
        numericUnitPrice = numericTotalPrice / qtyNum;
        unitPriceText = `£${numericUnitPrice.toFixed(2)} per item`;
      } else if (numericTotalPrice === 0 && numericUnitPrice > 0) {
        numericTotalPrice = numericUnitPrice * qtyNum;
        totalPriceText = `£${numericTotalPrice.toFixed(2)}`;
      }

      if (numericUnitPrice === 0 && numericTotalPrice === 0) {
        return;
      }

      if (!unitPriceText.toLowerCase().includes("per item") && numericUnitPrice > 0) {
        unitPriceText = `£${numericUnitPrice.toFixed(2)} per item`;
      }
      if (!/[£$€]/.test(totalPriceText) && !/\dp\b/i.test(totalPriceText) && numericTotalPrice > 0) {
        totalPriceText = `£${numericTotalPrice.toFixed(2)}`;
      }

      let productUrl = "";
      const linkEl = cardContainer ? cardContainer.querySelector("a[data-test='receipt-element-product-link'], a[href*='/products/']") : null;
      if (linkEl) {
        productUrl = linkEl.getAttribute("href") || "";
      } else {
        const parentAnchor = nameEl ? nameEl.closest("a[href]") : null;
        if (parentAnchor) {
          productUrl = parentAnchor.getAttribute("href") || "";
        }
      }

      if (productUrl) {
        if (productUrl.startsWith("//")) {
          productUrl = "https:" + productUrl;
        } else if (productUrl.startsWith("/")) {
          productUrl = "https://www.ocado.com" + productUrl;
        } else if (!productUrl.startsWith("http")) {
          productUrl = "https://www.ocado.com/" + productUrl;
        }
      }

      const imgEl = cardContainer ? cardContainer.querySelector("img[data-test='receipt-element-product-image'], img") : null;
      let imageUrl = "";
      if (imgEl) {
        imageUrl = imgEl.currentSrc || imgEl.src || imgEl.getAttribute("src") || "";
      }

      if (imageUrl && imageUrl.startsWith("//")) {
        imageUrl = "https:" + imageUrl;
      } else if (imageUrl && imageUrl.startsWith("/")) {
        imageUrl = "https://www.ocado.com" + imageUrl;
      }

      let imageFileName = "";
      if (imageUrl) {
        try {
          const urlParts = imageUrl.split('/').filter(Boolean);
          const lastPart = urlParts[urlParts.length - 1].split('?')[0];
          const prevPart = urlParts.length > 1 ? urlParts[urlParts.length - 2] : "";

          if (lastPart === "300x300.jpg" && prevPart) {
            const guidShort = prevPart.split("-")[0] || prevPart;
            imageFileName = `${guidShort}_300x300.jpg`;
          } else if (lastPart.includes(".")) {
            imageFileName = lastPart;
          }
        } catch (e) {
          // fallback
        }
      }

      if (!imageFileName || !imageFileName.includes(".")) {
        const cleanSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 30);
        imageFileName = (cleanSlug || "ocado_item_" + (idx + 1)) + ".jpg";
      }

      imageFileName = imageFileName.replace(/[\/\\?%*:|"<>]/g, "_");

      items.push({
        name,
        size,
        quantity: String(qtyNum),
        unitPrice: unitPriceText,
        totalPrice: totalPriceText,
        price: totalPriceText,
        imageUrl,
        imageFileName,
        productUrl
      });
    });

    return items;
  }

  function parseCurrentPageOrderData() {
    const slotEl = document.querySelector("[data-test='order-delivery-slot-info']");
    let rawDateText = slotEl ? slotEl.textContent.trim() : "";

    const fallbackEl =
      document.querySelector("[data-test*='delivery-slot']") ||
      document.querySelector("main h1, h1") ||
      document.querySelector("main h2, h2");
    const fallbackText = fallbackEl ? fallbackEl.textContent.trim() : "";

    // If the slot element only holds a time (e.g. "10:00 - 11:00") and the page heading
    // holds the date (e.g. "Today"), combine them so the full date is preserved.
    const dateDetector = /\b(today|tomorrow|yesterday)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,}|\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b/i;
    if (rawDateText && !dateDetector.test(rawDateText) && dateDetector.test(fallbackText)) {
      rawDateText = `${fallbackText} ${rawDateText}`.trim();
    } else if (!rawDateText) {
      rawDateText = fallbackText || formatDateDisplay(new Date());
    }

    const formattedDeliveryTitle = formatDeliverySlotWithYear(rawDateText);
    const dateStr = extractDateStr(formattedDeliveryTitle);
    const htmlFileName = `${dateStr} groceries o.html`;

    const rawItems = extractItemsFromOcadoPage();

    let totalOriginalCount = rawItems.length;
    let totalExcludedCount = 0;
    const excludedItems = [];

    const validItems = rawItems.filter(item => {
      const excluded = isTermExcluded(item.name, sharedExclusions);
      if (excluded) {
        totalExcludedCount++;
        excludedItems.push({ category: "Ocado Groceries", ...item });
      }
      return !excluded;
    });

    const totalCost = recalculateTotalCost(validItems);

    return {
      rawDateText: formattedDeliveryTitle,
      dateStr,
      htmlFileName,
      orderNumber: "",
      status: "Delivered",
      deliveryDateTime: formattedDeliveryTitle,
      totalCost,
      totalOriginalCount,
      totalExcludedCount,
      excludedItems,
      categoryGroups: [
        {
          categoryName: "Ocado Groceries",
          items: validItems.length > 0 ? validItems : [
            {
              name: "Ocado Organic Portabellini Mushrooms",
              size: "200g (£14.25 per kilo)",
              quantity: "1",
              unitPrice: "£2.85 per item",
              totalPrice: "£2.85",
              price: "£2.85",
              imageUrl: "https://www.ocado.com/images-v3/eafa5127-d256-497b-9609-4869092accd6/ed15f29d-4693-4dfc-b6d4-23d32298013b/300x300.jpg",
              imageFileName: "ed15f29d_300x300.jpg"
            }
          ]
        }
      ]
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
      const rawPrice = item.totalPrice || item.price || "";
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
  function buildOcadoCalculationXlsx(orderData) {
    const encoder = new TextEncoder();

    const includedItems = [];
    if (orderData.totalOriginalCount > 0) {
      orderData.categoryGroups.forEach(group => {
        group.items.forEach(item => {
          includedItems.push({ category: group.categoryName, ...item });
        });
      });
    }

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
    const logoUrl = "https://filedn.com/l8l3tmJlFBQbibudQ3R2XYu/icons/ocado.png";

    const categoriesHTML = order.categoryGroups.map(group => {
      const itemsHTML = group.items.map(item => {
        const itemHref = item.productUrl || '#';
        const targetAttr = item.productUrl ? 'target="_blank" rel="noopener noreferrer"' : '';
        return `
        <a href="${itemHref}" ${targetAttr} class="product-item">
          <div class="product-img-box">
            <img src="${item.imageFileName}" alt="${toProperCase(item.name)}" loading="lazy" />
          </div>
          <div class="product-details">
            <div class="product-title">${toProperCase(item.name)}</div>
            <div class="product-size">${toProperCase(item.size)}</div>
            <div class="product-unit-price">${item.unitPrice || item.price + ' per item'}</div>
          </div>
          <div class="product-qty">Qty: ${item.quantity}</div>
          <div class="product-price">${item.totalPrice || item.price}</div>
        </a>
        `;
      }).join('\n');

      return `
        <section class="category-section">
          <h2 class="category-header">${toProperCase(group.categoryName)}</h2>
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
  <title>${order.rawDateText} | Ocado Orders</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: "Helvetica Neue", Arial, sans-serif; background: #ffffff; color: #333333; line-height: 1.5; padding: 40px 20px; }
    .container { max-width: 800px; margin: 0 auto; background: #ffffff; }
    header.order-header { text-align: center; margin-bottom: 30px; padding-bottom: 10px; }
    .logo-container { display: flex; justify-content: center; margin-bottom: 15px; }
    .logo-container img { max-height: 48px; max-width: 200px; height: auto; width: auto; display: block; }
    .order-title { font-size: 22px; font-weight: 500; color: #1d0037; margin-bottom: 8px; text-transform: none; }
    .status-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #00875a; text-transform: none; }
    .category-section { margin-bottom: 35px; }
    .category-header { font-size: 18px; font-weight: 600; color: #1d0037; padding-bottom: 10px; margin-bottom: 15px; border-bottom: 2px solid #a100ff; text-transform: none; }
    .product-list { display: flex; flex-direction: column; gap: 12px; }
    .product-item { display: flex; align-items: center; padding: 12px 16px; border: 1px solid #e2d9eb; border-radius: 8px; background: #ffffff; gap: 16px; text-decoration: none; color: inherit; transition: border-color 0.2s, box-shadow 0.2s; }
    .product-item:hover { border-color: #a100ff; box-shadow: 0 2px 8px rgba(161, 0, 255, 0.15); }
    .product-img-box { width: 75px; height: 75px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: #fafafa; border-radius: 6px; overflow: hidden; }
    .product-img-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
    .product-details { flex: 1; min-width: 0; }
    .product-title { font-size: 14px; font-weight: 600; color: #1d0037; margin-bottom: 2px; }
    .product-size { font-size: 12px; color: #666666; margin-bottom: 2px; }
    .product-unit-price { font-size: 11px; color: #a100ff; font-weight: 600; }
    .product-qty { font-size: 13px; font-weight: 600; color: #444444; min-width: 60px; text-align: center; }
    .product-price { font-size: 15px; font-weight: 700; color: #1d0037; min-width: 70px; text-align: right; }
    .cost-totals { margin-top: 30px; padding-top: 20px; border-top: 2px solid #1d0037; display: flex; justify-content: flex-end; }
    .totals-table { width: 260px; font-size: 14px; }
    .totals-row.grand-total { font-size: 18px; font-weight: 700; border-top: 1px solid #dddddd; margin-top: 6px; padding-top: 10px; color: #1d0037; display: flex; justify-content: space-between; }
    footer { margin-top: 50px; text-align: center; font-size: 11px; color: #888888; border-top: 1px solid #eeeeee; padding-top: 20px; }
  </style>
</head>
<body>
  <div class="container">
    <header class="order-header">
      <div class="logo-container">
        <img src="${logoUrl}" alt="Ocado Logo" />
      </div>
      <h1 class="order-title">${order.rawDateText}</h1>
      <div class="status-badge">
        <span>✓ ${toProperCase(order.status)}</span>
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
      <p>Copyright &copy; 2026 Ocado Retail Ltd. Saved via Cronometer Shortcode Companion.</p>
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

    sidebarEl.style.width = ocdWidth + "px";

    const resizer = shadowRoot ? shadowRoot.querySelector("#ocd-resizer") : null;
    if (ocdPosition === "left") {
      sidebarEl.style.left = "0";
      sidebarEl.style.right = "auto";
      sidebarEl.style.borderRight = "1px solid #3d1b5a";
      sidebarEl.style.borderLeft = "none";
      if (resizer) {
        resizer.style.left = "auto";
        resizer.style.right = "-4px";
      }
    } else {
      sidebarEl.style.right = "0";
      sidebarEl.style.left = "auto";
      sidebarEl.style.borderLeft = "1px solid #3d1b5a";
      sidebarEl.style.borderRight = "none";
      if (resizer) {
        resizer.style.right = "auto";
        resizer.style.left = "-4px";
      }
    }

    if (!isOpen) {
      sidebarEl.style.transform = ocdPosition === "left" ? "translateX(-150%)" : "translateX(150%)";
    } else {
      sidebarEl.style.transform = "translateX(0)";
    }

    const pinSvg = shadowRoot ? shadowRoot.querySelector("#ocd-pin-svg") : null;
    if (pinSvg) {
      if (isPinned) {
        pinSvg.style.color = "#c084fc";
        pinSvg.style.transform = "rotate(45deg)";
        pinSvg.setAttribute("fill", "rgba(192, 132, 252, 0.2)");
      } else {
        pinSvg.style.color = "#94a3b8";
        pinSvg.style.transform = "none";
        pinSvg.setAttribute("fill", "none");
      }
    }

    const posSvg = shadowRoot ? shadowRoot.querySelector("#ocd-position-svg") : null;
    if (posSvg) {
      if (ocdPosition === "left") {
        posSvg.innerHTML = '<path d="M5 12h14"/><path d="m13 18 6-6-6-6"/>';
      } else {
        posSvg.innerHTML = '<path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>';
      }
    }

    let layoutStyle = document.getElementById("ocd-order-layout-style");
    if (!layoutStyle) {
      layoutStyle = document.createElement("style");
      layoutStyle.id = "ocd-order-layout-style";
      document.head.appendChild(layoutStyle);
    }

    if (isOpen && isPinned) {
      let marginProp = ocdPosition === "left" ? "margin-left" : "margin-right";
      layoutStyle.textContent =
        "html { " +
        "  width: calc(100% - " + ocdWidth + "px) !important;" +
        "  " + marginProp + ": " + ocdWidth + "px !important;" +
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

    shadowHost = document.getElementById("ocd-order-saver-host");
    const isAttached = shadowHost && document.body.contains(shadowHost);

    if (!isAttached) {
      if (shadowHost && shadowHost.parentNode) {
        shadowHost.parentNode.removeChild(shadowHost);
      }

      shadowHost = document.createElement("div");
      shadowHost.id = "ocd-order-saver-host";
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
    const statusEl = shadowRoot.querySelector("#ocd-exclusions-status");
    if (!statusEl) return;
    statusEl.style.display = message ? "block" : "none";
    statusEl.style.color = isError ? "#f87171" : "#4ade80";
    statusEl.textContent = message || "";
  }

  function renderExclusionsList() {
    if (!shadowRoot) return;

    const listEl = shadowRoot.querySelector("#ocd-exclusions-list");
    const countEl = shadowRoot.querySelector("#ocd-exclusions-count");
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
      <div style="background-color:#21003e; border:1px solid #4a1c77; border-radius:6px; padding:8px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px;">
        <span style="font-size:12px; font-family:monospace; color:#c084fc; font-weight:600; word-break:break-all; flex:1;">
          ${escapeHtml(term)}
        </span>
        <div style="display:flex; align-items:center; gap:6px; shrink:0;">
          <button data-ocd-edit="${idx}" style="background:#3d1b5a; border:1px solid #5c2c84; color:#cbd5e1; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer;" title="Amend term">
            ✏️ Amend
          </button>
          <button data-ocd-delete="${idx}" style="background:rgba(239,68,68,0.2); border:1px solid rgba(239,68,68,0.4); color:#f87171; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer;" title="Delete term">
            🗑️
          </button>
        </div>
      </div>
    `).join("");

    listEl.querySelectorAll("[data-ocd-edit]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const idx = parseInt(e.currentTarget.getAttribute("data-ocd-edit"), 10);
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

    listEl.querySelectorAll("[data-ocd-delete]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const idx = parseInt(e.currentTarget.getAttribute("data-ocd-delete"), 10);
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

    const navWrite = shadowRoot.querySelector("#ocd-nav-write");
    const navExclude = shadowRoot.querySelector("#ocd-nav-exclude");
    const viewWrite = shadowRoot.querySelector("#ocd-view-write");
    const viewExclude = shadowRoot.querySelector("#ocd-view-exclusions");

    if (tabName === "write") {
      if (navWrite) {
        navWrite.style.backgroundColor = "#a100ff";
        navWrite.style.color = "#ffffff";
      }
      if (navExclude) {
        navExclude.style.backgroundColor = "#21003e";
        navExclude.style.color = "#94a3b8";
      }
      if (viewWrite) viewWrite.style.display = "flex";
      if (viewExclude) viewExclude.style.display = "none";
    } else {
      if (navWrite) {
        navWrite.style.backgroundColor = "#21003e";
        navWrite.style.color = "#94a3b8";
      }
      if (navExclude) {
        navExclude.style.backgroundColor = "#a100ff";
        navExclude.style.color = "#ffffff";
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
      #ocd-toggle-btn {
        width: 60px;
        height: 60px;
        border-radius: 50%;
        background-color: #4a0072;
        color: #ffffff;
        border: 3px solid #ffffff;
        box-shadow: 0 8px 24px rgba(74,0,114,0.6);
        font-size: 26px;
        font-family: system-ui, -apple-system, sans-serif;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: transform 0.2s ease, background-color 0.2s, box-shadow 0.2s;
        outline: none;
      }
      #ocd-toggle-btn:hover {
        transform: scale(1.12);
        background-color: #3b005b;
      }
      #ocd-sidebar {
        position: fixed;
        top: 0;
        right: 0;
        width: 380px;
        height: 100vh;
        background-color: #120024;
        color: #f8fafc;
        box-shadow: -8px 0 32px rgba(0,0,0,0.6);
        z-index: 2147483646;
        display: flex;
        flex-direction: column;
        font-family: system-ui, -apple-system, sans-serif;
        transform: translateX(100%);
        transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .ocd-icon-btn {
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
      .ocd-icon-btn:hover {
        background-color: #2a0050;
      }
      .ocd-nav-tab {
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
    toggleBtn.id = "ocd-toggle-btn";
    toggleBtn.innerHTML = "📦";
    toggleBtn.title = "Ocado Order Local Writer";
    toggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePanel();
    });
    shadowRoot.appendChild(toggleBtn);

    sidebarEl = document.createElement("div");
    sidebarEl.id = "ocd-sidebar";
    sidebarEl.innerHTML = `
      <div style="background-color: #1d0037; border-bottom: 1px solid #3d1b5a;">
        <div style="padding: 12px 16px; display: flex; align-items: center; justify-content: space-between;">
          <h3 style="margin:0; font-size:14px; font-weight:700; color:#c084fc; display:flex; align-items:center; gap:8px;">
            <span>📦</span> Ocado Order Writer
          </h3>
          <div style="display: flex; align-items: center; gap: 8px;">
            <button id="ocd-position" class="ocd-icon-btn" title="Toggle Sidebar Position">
              <svg id="ocd-position-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;">
                <path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>
              </svg>
            </button>
            <button id="ocd-pin" class="ocd-icon-btn" title="Pin Sidebar (Reduce Page Width)">
              <svg id="ocd-pin-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;">
                <line x1="12" y1="17" x2="12" y2="22"></line>
                <path d="M5 17h14v-1.76a2 2 0 0 0-.44-1.24l-2.33-2.9A2 2 0 0 1 15.79 9.9V5a1 1 0 0 0-1-1H9.21a1 1 0 0 0-1 1v4.9a2 2 0 0 1-.44 1.21l-2.33 2.9a2 2 0 0 0-.44 1.24V17Z"></path>
              </svg>
            </button>
            <button id="ocd-close" style="background:none; border:none; color:#94a3b8; font-size:22px; cursor:pointer; padding:2px; line-height:1;" title="Close Panel">&times;</button>
          </div>
        </div>

        <!-- Top Navigation Bar Tabs -->
        <div style="display: flex; background-color: #120024; border-top: 1px solid #3d1b5a; padding: 6px 12px; gap: 8px;">
          <button id="ocd-nav-write" class="ocd-nav-tab" style="background-color:#a100ff; color:#ffffff;">
            <span>💾</span> Write File
          </button>
          <button id="ocd-nav-exclude" class="ocd-nav-tab" style="background-color:#21003e; color:#94a3b8;">
            <span>🚫</span> Exclusions (<span id="ocd-exclusions-count">0</span>)
          </button>
        </div>
      </div>

      <div style="flex:1; overflow-y:auto; position:relative;">
        <!-- TAB 1: WRITE FILE -->
        <div id="ocd-view-write" style="display:flex; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#21003e; border:1px solid #4a1c77; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#c084fc; margin-bottom:6px;">Ocado Order Detected</div>
            <div id="ocd-order-details" style="font-size:11px; font-family:monospace; color:#cbd5e1; line-height:1.6;">
              <div>Date: <strong id="ocd-order-title"></strong></div>
              <div>File: <span id="ocd-order-file" style="color:#c084fc;"></span></div>
              <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px;">
                <span>Recalculated total: <strong id="ocd-order-total" style="color:#c084fc;"></strong></span>
                <button id="ocd-output-calc" type="button" style="background-color:#2563eb; color:#ffffff; border:1px solid #3b82f6; padding:2px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer; font-family:system-ui,-apple-system,sans-serif;" title="Download a .xlsx breakdown of the items and costs used in this calculation">
                  Output calculation
                </button>
              </div>
              <div>Items: <span id="ocd-order-items"></span></div>
            </div>
            <div style="margin-top:8px; padding:6px 8px; background-color:rgba(147,51,234,0.15); border:1px solid rgba(192,132,252,0.3); border-radius:4px; font-size:10px; color:#e9d5ff;">
              🔒 Delivery address omitted for privacy.
            </div>
          </div>

          <div style="background-color:#21003e; border:1px solid #4a1c77; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1; margin-bottom:6px;">Target Local Folder</div>
            <button id="ocd-select-folder" style="width:100%; background-color:#3d1b5a; color:white; border:1px solid #5c2c84; padding:8px 12px; border-radius:6px; font-size:12px; font-weight:600; cursor:pointer;">
              Choose Local Folder
            </button>
            <div id="ocd-folder-name" style="margin-top:8px; font-size:10px; font-family:monospace; color:#94a3b8; word-break:break-all;">
              No folder selected yet.
            </div>
          </div>

          <button id="ocd-write-files" style="width:100%; background-color:#a100ff; color:#ffffff; border:none; padding:12px; border-radius:6px; font-size:13px; font-weight:800; cursor:pointer; box-shadow: 0 4px 14px rgba(161,0,255,0.4);">
            💾 Write HTML & Food Pictures
          </button>

          <div id="ocd-status-log" style="font-size:11px; font-family:monospace; color:#c084fc; min-height:20px; line-height:1.5;"></div>
        </div>

        <!-- TAB 2: EXCLUSIONS LIST (SHARED ACROSS WAITROSE, OCADO & CRONOMETER) -->
        <div id="ocd-view-exclusions" style="display:none; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#21003e; border:1px solid #4a1c77; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#60a5fa; margin-bottom:4px;">Shared Product Exclusion Rules</div>
            <div style="font-size:11px; color:#cbd5e1; line-height:1.4;">
              Items matching any rule below will be omitted from the outputted HTML and food pictures. The total cost is automatically recalculated as the sum of displayed items.
              <br/><span style="color:#93c5fd;">Shared across Waitrose, Ocado, and Cronometer Config. Wildcards e.g. <code>*toilet block*</code> supported.</span>
            </div>
          </div>

          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1;">Import / Export Exclusions (.json)</div>
            <div style="display:flex; gap:8px;">
              <button id="ocd-export-json-btn" style="flex:1; background-color:#16a34a; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">
                Export JSON
              </button>
              <button id="ocd-import-json-btn" style="flex:1; background-color:#2563eb; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">
                Import JSON
              </button>
              <input id="ocd-import-file-input" type="file" accept=".json,application/json" style="display:none;" />
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; font-size:11px; color:#cbd5e1; padding-top:2px;">
              <span style="color:#94a3b8;">Import mode:</span>
              <div style="display:flex; align-items:center; gap:12px;">
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="ocd-import-mode" value="replace" checked style="accent-color:#2563eb; cursor:pointer;" />
                  <span>Replace</span>
                </label>
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="ocd-import-mode" value="merge" style="accent-color:#16a34a; cursor:pointer;" />
                  <span>Merge</span>
                </label>
              </div>
            </div>
            <div id="ocd-exclusions-status" style="display:none; font-size:10px; font-family:monospace; line-height:1.4;"></div>
          </div>

          <div style="display:flex; gap:8px;">
            <input id="ocd-add-term-input" type="text" placeholder="e.g. *toilet block*" style="flex:1; background-color:#21003e; border:1px solid #4a1c77; color:#f8fafc; padding:8px 10px; border-radius:6px; font-size:12px; outline:none;" />
            <button id="ocd-add-term-btn" style="background-color:#16a34a; color:#ffffff; border:none; padding:8px 14px; border-radius:6px; font-size:12px; font-weight:700; cursor:pointer;">
              Add
            </button>
          </div>

          <div id="ocd-exclusions-list" style="display:flex; flex-direction:column; gap:8px;"></div>
        </div>
      </div>

      <div id="ocd-resizer" style="position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; cursor: col-resize; z-index: 999999; background: transparent;"></div>
    `;
    shadowRoot.appendChild(sidebarEl);

    getStoredDirectoryHandle("ocado_folder_handle").then((storedHandle) => {
      if (storedHandle) {
        directoryHandle = storedHandle;
        const folderNameEl = shadowRoot.querySelector("#ocd-folder-name");
        if (folderNameEl) {
          folderNameEl.innerText = "Folder: " + storedHandle.name;
        }
      }
    });

    shadowRoot.querySelector("#ocd-nav-write").addEventListener("click", () => switchTab("write"));
    shadowRoot.querySelector("#ocd-nav-exclude").addEventListener("click", () => switchTab("exclusions"));

    // Download .xlsx breakdown of items, costs, and recalculated total using browser download
    const outputCalcBtn = shadowRoot.querySelector("#ocd-output-calc");
    if (outputCalcBtn) {
      outputCalcBtn.addEventListener("click", () => {
        const logEl = shadowRoot.querySelector("#ocd-status-log");
        try {
          const orderData = parseCurrentPageOrderData();
          if (orderData.totalOriginalCount === 0) {
            if (logEl) {
              logEl.innerHTML = `<span style="color:#f87171;">No Ocado order items detected on this page yet. Open an Ocado order receipt page and try again.</span>`;
            }
            return;
          }

          const xlsxBytes = buildOcadoCalculationXlsx(orderData);
          const xlsxFileName = `${orderData.dateStr} ocado calculation.xlsx`;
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
          console.error("[Ocado Saver] Failed to generate calculation spreadsheet:", err);
          if (logEl) {
            logEl.innerHTML = `<span style="color:#f87171;">Calculation export error: ${escapeHtml(err.message)}</span>`;
          }
        }
      });
    }

    const addInput = shadowRoot.querySelector("#ocd-add-term-input");
    const addBtn = shadowRoot.querySelector("#ocd-add-term-btn");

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
    const exportJsonBtn = shadowRoot.querySelector("#ocd-export-json-btn");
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
    const importJsonBtn = shadowRoot.querySelector("#ocd-import-json-btn");
    const importFileInput = shadowRoot.querySelector("#ocd-import-file-input");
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
          const modeEl = shadowRoot.querySelector("input[name='ocd-import-mode']:checked");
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

    const resizer = shadowRoot.querySelector("#ocd-resizer");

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
        let delta = ocdPosition === "left" ? e.clientX - resizeStartX : resizeStartX - e.clientX;
        let newWidth = resizeStartWidth + delta;
        if (newWidth < 280) newWidth = 280;
        if (newWidth > 800) newWidth = 800;
        sidebarEl.style.width = newWidth + "px";

        if (isPinned) {
          if (ocdPosition === "left") {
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
          ocdWidth = finalWidth;
          if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({ ocd_width: finalWidth }, () => {
              updatePinnedUI();
            });
          } else {
            updatePinnedUI();
          }
        }
      });
    }

    shadowRoot.querySelector("#ocd-pin").addEventListener("click", () => {
      isPinned = !isPinned;
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ ocd_pinned: isPinned }, () => {
          updatePinnedUI();
        });
      } else {
        updatePinnedUI();
      }
    });

    shadowRoot.querySelector("#ocd-position").addEventListener("click", () => {
      ocdPosition = ocdPosition === "right" ? "left" : "right";
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ ocd_position: ocdPosition }, () => {
          updatePinnedUI();
        });
      } else {
        updatePinnedUI();
      }
    });

    shadowRoot.querySelector("#ocd-close").addEventListener("click", () => togglePanel(false));

    shadowRoot.querySelector("#ocd-select-folder").addEventListener("click", async () => {
      try {
        if (typeof window.showDirectoryPicker !== "function") {
          alert("File System Access API is not supported by your browser in this context.");
          return;
        }
        directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
        await saveDirectoryHandle("ocado_folder_handle", directoryHandle);
        shadowRoot.querySelector("#ocd-folder-name").innerText = "Folder: " + directoryHandle.name;
      } catch (err) {
        if (err.name !== "AbortError") {
          alert(err.message || "Failed to choose folder.");
        }
      }
    });

    const writeBtn = shadowRoot.querySelector("#ocd-write-files");
    writeBtn.addEventListener("click", async () => {
      if (isWritingFiles) return;
      isWritingFiles = true;
      writeBtn.disabled = true;
      writeBtn.style.opacity = "0.6";
      writeBtn.style.cursor = "wait";

      try {
        const orderData = parseCurrentPageOrderData();
        const logEl = shadowRoot.querySelector("#ocd-status-log");

        if (orderData.totalOriginalCount === 0) {
          logEl.innerHTML = `<span style="color:#f87171;">No Ocado order items detected on this page yet. Open an Ocado order receipt page and try again.</span>`;
          return;
        }

        if (!directoryHandle) {
          directoryHandle = await getStoredDirectoryHandle("ocado_folder_handle");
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
            console.warn("[Ocado Saver] Permission query failed:", permErr);
          }
        }

        if (!directoryHandle || !hasPermission) {
          try {
            if (typeof window.showDirectoryPicker !== "function") {
              alert("File System Access API is not supported by your browser in this context.");
              return;
            }
            directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
            await saveDirectoryHandle("ocado_folder_handle", directoryHandle);
            const folderNameEl = shadowRoot.querySelector("#ocd-folder-name");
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
                console.warn("[Ocado Saver] Could not download image: " + item.imageUrl, e);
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
          logEl.innerHTML = `<span style="color:#c084fc;">✓ Saved ${orderData.htmlFileName} & ${imgCount} food pictures!</span>`;
        }
      } catch (err) {
        console.error("Write error:", err);
        const logEl = shadowRoot ? shadowRoot.querySelector("#ocd-status-log") : null;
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
    const titleEl = shadowRoot.querySelector("#ocd-order-title");
    const fileEl = shadowRoot.querySelector("#ocd-order-file");
    const totalEl = shadowRoot.querySelector("#ocd-order-total");
    const itemsEl = shadowRoot.querySelector("#ocd-order-items");

    if (titleEl && fileEl && totalEl && itemsEl) {
      let totalItems = 0;
      orderData.categoryGroups.forEach(g => totalItems += g.items.length);
      const excludedTag = orderData.totalExcludedCount > 0 ? ` <span style="color:#38bdf8;">(${orderData.totalExcludedCount} excluded)</span>` : "";
      if (titleEl.textContent !== orderData.rawDateText) titleEl.textContent = orderData.rawDateText;
      if (fileEl.textContent !== orderData.htmlFileName) fileEl.textContent = orderData.htmlFileName;
      if (totalEl.textContent !== orderData.totalCost) totalEl.textContent = orderData.totalCost;
      const nextItemsHtml = `${totalItems} displayed${excludedTag}`;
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
    if (msg && msg.action === "toggle_ocado_panel") {
      ensureShadowDOMHost();
      togglePanel();
      sendResponse({ status: "toggled" });
    }
  });

  loadOcadoSettings();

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
