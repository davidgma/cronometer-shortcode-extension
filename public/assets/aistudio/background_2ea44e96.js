/**
 * ============================================================================
 * Cronometer Shortcode Companion — Manifest V3 Background Service Worker
 * ============================================================================
 *
 * Purpose:
 *   Runs in the background of Chrome to:
 *     1. Route toolbar icon clicks to the appropriate content script
 *        (Cronometer, Waitrose, or Ocado), or open Cronometer if elsewhere.
 *     2. Proxy cross-origin product image fetches for Waitrose and Ocado
 *        content scripts (which bypasses webpage CORS restrictions).
 *     3. Seed default JSON config files (shortcodes, mappings, drinks, endings,
 *        and exclusions) into chrome.storage.local on install/update.
 *
 * Official Documentation for Technologies Used in This File:
 *   - Chrome Extension Service Workers (Manifest V3):
 *     https://developer.chrome.com/docs/extensions/develop/concepts/service-workers
 *   - Chrome Action API (chrome.action.onClicked):
 *     https://developer.chrome.com/docs/extensions/reference/api/action
 *   - Chrome Tabs & Runtime Messaging APIs:
 *     https://developer.chrome.com/docs/extensions/reference/api/tabs
 *     https://developer.chrome.com/docs/extensions/reference/api/runtime
 *   - Chrome Storage API (chrome.storage.local):
 *     https://developer.chrome.com/docs/extensions/reference/api/storage
 *   - Fetch API & FileReader/ArrayBuffer (MDN):
 *     https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
 * ============================================================================
 */

// 1. Extension Toolbar Icon Click Handler
// Sends a toggle message to the active tab's injected content script.
chrome.action.onClicked.addListener((tab) => {
  if (tab && tab.url) {
    if (tab.url.includes("cronometer.com")) {
      chrome.tabs.sendMessage(tab.id, { action: "toggle_sidebar" });
    } else if (tab.url.includes("waitrose.com")) {
      chrome.tabs.sendMessage(tab.id, { action: "toggle_waitrose_panel" }, () => {
        if (chrome.runtime.lastError) {
          console.log("Waitrose message:", chrome.runtime.lastError.message);
        }
      });
    } else if (tab.url.includes("ocado.com")) {
      chrome.tabs.sendMessage(tab.id, { action: "toggle_ocado_panel" }, () => {
        if (chrome.runtime.lastError) {
          console.log("Ocado message:", chrome.runtime.lastError.message);
        }
      });
    } else {
      chrome.tabs.create({ url: "https://cronometer.com" });
    }
  } else {
    chrome.tabs.create({ url: "https://cronometer.com" });
  }
});

// 2. Cross-Origin Image Fetching Service for Waitrose & Ocado Product Images
// Content scripts run under the host website's origin and face CORS blocks when
// downloading CDN images directly; the service worker bypasses CORS via manifest
// host_permissions and returns a Base64 Data URL.
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "fetch_image_blob" && request.url) {
    fetch(request.url)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("HTTP " + response.status + " " + response.statusText);
        }
        const contentType = response.headers.get("content-type") || "image/jpeg";
        const buffer = await response.arrayBuffer();

        // Convert ArrayBuffer to base64 in 32KB chunks to avoid call-stack limits
        let binary = "";
        const bytes = new Uint8Array(buffer);
        const len = bytes.byteLength;
        const CHUNK_SIZE = 0x8000;
        for (let i = 0; i < len; i += CHUNK_SIZE) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + CHUNK_SIZE, len)));
        }
        const base64 = btoa(binary);
        const dataUrl = `data:${contentType};base64,${base64}`;

        sendResponse({ success: true, dataUrl, contentType });
      })
      .catch((err) => {
        console.error("Background fetch_image_blob failed for " + request.url + ":", err);
        sendResponse({ success: false, error: err.message });
      });
    return true; // Returning true keeps the async message channel open for sendResponse()
  }
});

// Helper to merge multiple arrays of wildcard exclusion strings without duplicates.
// Preserves original casing/order of first appearance while comparing trimmed lowercase values.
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

// 3. Initial Data Seeding & One-Time Shared Exclusions Migration on Install/Update
chrome.runtime.onInstalled.addListener((details) => {
  chrome.storage.local.get(
    [
      "shortcodes",
      "mappings",
      "drinks",
      "endings",
      "exclusions",
      "wtr_exclusions",
      "ocd_exclusions",
      "exclusions_migrated_v1",
      "extension_version"
    ],
    (result) => {
      const isNewVersion = result.extension_version !== "1.3.0";

      if (!result.shortcodes || isNewVersion) {
        fetch(chrome.runtime.getURL("shortcodes.json"))
          .then((res) => res.json())
          .then((defaultShortcodes) => {
            const merged = Object.assign({}, result.shortcodes || {}, defaultShortcodes);
            chrome.storage.local.set({ shortcodes: merged, extension_version: "1.3.0" }, () => {
              console.log("Default shortcodes initialized/updated (v1.3.0)");
            });
          })
          .catch((err) => {
            console.error("Error loading default shortcode mapping file:", err);
          });
      }
      if (!result.mappings || isNewVersion) {
        fetch(chrome.runtime.getURL("mappings.json"))
          .then((res) => res.json())
          .then((defaultMappings) => {
            const merged = Object.assign({}, result.mappings || {}, defaultMappings);
            chrome.storage.local.set({ mappings: merged }, () => {
              console.log("Default mappings initialized/updated");
            });
          })
          .catch((err) => {
            console.error("Error loading default mappings mapping file:", err);
          });
      }
      if (!result.drinks || isNewVersion) {
        fetch(chrome.runtime.getURL("drinks.json"))
          .then((res) => res.json())
          .then((defaultDrinks) => {
            chrome.storage.local.set({ drinks: defaultDrinks });
          })
          .catch((err) => console.error("Error loading drinks:", err));
      }
      if (!result.endings || isNewVersion) {
        fetch(chrome.runtime.getURL("endings.json"))
          .then((res) => res.json())
          .then((defaultEndings) => {
            chrome.storage.local.set({ endings: defaultEndings });
          })
          .catch((err) => console.error("Error loading endings:", err));
      }

      // Single-source exclusions:
      // Run a one-time migration combining any prior Cronometer ('exclusions'),
      // Waitrose ('wtr_exclusions'), and Ocado ('ocd_exclusions') lists into 'exclusions',
      // then remove legacy keys so all three sidebars read/write one shared list.
      const needsMigration = !result.exclusions_migrated_v1;
      const missingExclusions = !Array.isArray(result.exclusions);

      if (needsMigration || missingExclusions) {
        fetch(chrome.runtime.getURL("exclusions.json"))
          .then((res) => res.json())
          .then((defaultExclusions) => {
            const hasAnyStoredList =
              Array.isArray(result.exclusions) ||
              Array.isArray(result.wtr_exclusions) ||
              Array.isArray(result.ocd_exclusions);

            const unifiedExclusions = hasAnyStoredList
              ? mergeUniqueExclusions(
                  result.exclusions,
                  result.wtr_exclusions,
                  result.ocd_exclusions
                )
              : mergeUniqueExclusions(defaultExclusions);

            chrome.storage.local.set(
              {
                exclusions: unifiedExclusions,
                exclusions_migrated_v1: true
              },
              () => {
                if (result.wtr_exclusions !== undefined || result.ocd_exclusions !== undefined) {
                  chrome.storage.local.remove(["wtr_exclusions", "ocd_exclusions"]);
                }
                console.log("Unified exclusions initialized/migrated:", unifiedExclusions.length, "rules");
              }
            );
          })
          .catch((err) => console.error("Error loading exclusions:", err));
      }
    }
  );
});
