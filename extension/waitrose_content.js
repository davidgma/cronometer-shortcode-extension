(() => {
  // extension-src/shared/chromeEnv.ts
  function getChromeApi() {
    const globalObj = globalThis;
    return globalObj.chrome ?? null;
  }
  function getShowDirectoryPicker() {
    const win = globalThis;
    return typeof win.showDirectoryPicker === "function" ? win.showDirectoryPicker.bind(win) : null;
  }

  // extension-src/shared/concurrency.ts
  async function runWithConcurrency(items, concurrency, worker, onProgress) {
    const total = items.length;
    if (total === 0) return [];
    const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, total));
    const results = new Array(total);
    let nextIndex = 0;
    let completed = 0;
    async function runWorker() {
      while (nextIndex < total) {
        const current = nextIndex++;
        let outcome;
        try {
          const value = await worker(items[current], current);
          outcome = { index: current, status: "fulfilled", value };
        } catch (reason) {
          outcome = { index: current, status: "rejected", reason };
        }
        results[current] = outcome;
        completed++;
        if (onProgress) {
          onProgress(completed, total, outcome);
        }
      }
    }
    const workers = [];
    for (let i = 0; i < limit; i++) {
      workers.push(runWorker());
    }
    await Promise.all(workers);
    return results;
  }

  // extension-src/shared/exclusions.ts
  var DEFAULT_EXCLUSIONS = [
    "*toilet roll*",
    "*toilet block*",
    "*sanitary*",
    "*kitchen roll*"
  ];
  function mergeUniqueExclusions(...lists) {
    const seen = /* @__PURE__ */ new Set();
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
  function isTermExcluded(productName, terms) {
    if (!productName || !terms || terms.length === 0) return false;
    const lowerName = productName.toLowerCase().trim();
    return terms.some((rawTerm) => {
      if (!rawTerm || !rawTerm.trim()) return false;
      const term = rawTerm.trim().toLowerCase();
      if (!term.includes("*")) {
        return lowerName.includes(term);
      }
      const escapedParts = term.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const pattern = `^${escapedParts.join(".*")}$`;
      try {
        return new RegExp(pattern, "i").test(lowerName);
      } catch {
        return lowerName.includes(term.replace(/\*/g, ""));
      }
    });
  }

  // extension-src/shared/errors.ts
  var ValidationError = class extends Error {
    constructor(message, field) {
      super(message);
      this.name = "ValidationError";
      this.field = field;
    }
  };
  var StorageError = class extends Error {
    constructor(message, operation = "storage", causeError) {
      super(message);
      this.name = "StorageError";
      this.operation = operation;
      this.causeError = causeError;
    }
  };
  var NetworkError = class extends Error {
    constructor(message, url, status) {
      super(message);
      this.name = "NetworkError";
      this.url = url;
      this.status = status;
    }
  };
  var ExtensionContextInvalidatedError = class extends Error {
    constructor(message = "Chrome extension context was invalidated. Reload the page to reconnect.") {
      super(message);
      this.name = "ExtensionContextInvalidatedError";
    }
  };
  function isContextInvalidatedMessage(message) {
    return /extension context invalidated|receiving end does not exist/i.test(message);
  }

  // extension-src/shared/validation.ts
  function normalizeOriginUrl(rawUrl, origin) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return "";
    try {
      const resolved = trimmed.startsWith("//") ? new URL(`https:${trimmed}`) : new URL(trimmed, origin);
      if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
        return "";
      }
      return resolved.toString();
    } catch {
      return "";
    }
  }
  function sanitizeFileName(rawName, fallback = "file.dat") {
    const base = String(rawName || "").split(/[\\/]/).pop()?.trim() ?? "";
    const cleaned = base.replace(/[\/\\?%*:|"<>]/g, "_").replace(/^\.+/, "");
    return cleaned || fallback;
  }
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function validateStringArray(raw, label, options = {}) {
    if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string")) {
      throw new ValidationError(`${label} must be a JSON array of strings.`, label);
    }
    if (options.preserveWhitespace) {
      return raw.filter((item) => item.length > 0);
    }
    return raw.map((item) => item.trim()).filter(Boolean);
  }

  // extension-src/infrastructure/folderHandleStore.ts
  var DB_NAME = "CronometerCompanionDB";
  var DB_VERSION = 1;
  var HANDLES_STORE = "handles";
  var SETTINGS_STORE = "settings";
  var LEGACY_SUMMARY_DB = "CronometerSummaryFolderDB";
  var LEGACY_SUMMARY_HANDLE_KEY = "summary_dir";
  var LEGACY_SUMMARY_PATH_KEY = "summary_path";
  var IndexedDbFolderStore = class {
    constructor() {
      this.dbPromise = null;
      this.dbInstance = null;
      this.legacyDbPromise = null;
      this.legacyDbInstance = null;
      this.disposed = false;
    }
    openDb() {
      if (this.disposed) {
        return Promise.reject(new StorageError("Folder handle store has been disposed.", "openDb"));
      }
      if (this.dbInstance) return Promise.resolve(this.dbInstance);
      if (this.dbPromise) return this.dbPromise;
      this.dbPromise = new Promise((resolve, reject) => {
        try {
          const request = indexedDB.open(DB_NAME, DB_VERSION);
          request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(HANDLES_STORE)) {
              db.createObjectStore(HANDLES_STORE);
            }
            if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
              db.createObjectStore(SETTINGS_STORE);
            }
          };
          request.onsuccess = (event) => {
            const db = event.target.result;
            if (this.disposed) {
              db.close();
              this.dbPromise = null;
              reject(new StorageError("Folder handle store has been disposed.", "openDb"));
              return;
            }
            db.onversionchange = () => {
              db.close();
              if (this.dbInstance === db) {
                this.dbInstance = null;
                this.dbPromise = null;
              }
            };
            this.dbInstance = db;
            resolve(db);
          };
          request.onerror = (event) => {
            this.dbPromise = null;
            reject(
              new StorageError(
                "Failed to open IndexedDB handle store.",
                "openDb",
                event.target.error
              )
            );
          };
        } catch (err) {
          this.dbPromise = null;
          reject(new StorageError("Failed to open IndexedDB handle store.", "openDb", err));
        }
      });
      return this.dbPromise;
    }
    /** Opens the original v1.3.0 CronometerSummaryFolderDB so existing saved folders stay intact. */
    openLegacySummaryDb() {
      if (this.disposed) {
        return Promise.reject(
          new StorageError("Folder handle store has been disposed.", "openLegacySummaryDb")
        );
      }
      if (this.legacyDbInstance) return Promise.resolve(this.legacyDbInstance);
      if (this.legacyDbPromise) return this.legacyDbPromise;
      this.legacyDbPromise = new Promise((resolve, reject) => {
        try {
          const request = indexedDB.open(LEGACY_SUMMARY_DB, 1);
          request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(HANDLES_STORE)) {
              db.createObjectStore(HANDLES_STORE);
            }
          };
          request.onsuccess = (event) => {
            const db = event.target.result;
            if (this.disposed) {
              db.close();
              this.legacyDbPromise = null;
              reject(
                new StorageError("Folder handle store has been disposed.", "openLegacySummaryDb")
              );
              return;
            }
            db.onversionchange = () => {
              db.close();
              if (this.legacyDbInstance === db) {
                this.legacyDbInstance = null;
                this.legacyDbPromise = null;
              }
            };
            this.legacyDbInstance = db;
            resolve(db);
          };
          request.onerror = (event) => {
            this.legacyDbPromise = null;
            reject(event.target.error);
          };
        } catch (err) {
          this.legacyDbPromise = null;
          reject(err);
        }
      });
      return this.legacyDbPromise;
    }
    async getHandle(key) {
      try {
        const db = await this.openDb();
        return await new Promise((resolve) => {
          const tx = db.transaction(HANDLES_STORE, "readonly");
          const req = tx.objectStore(HANDLES_STORE).get(key);
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => resolve(null);
        });
      } catch (err) {
        console.warn(`[FolderStore] Could not read handle "${key}":`, err);
        return null;
      }
    }
    async saveHandle(key, handle) {
      const db = await this.openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(HANDLES_STORE, "readwrite");
        const req = tx.objectStore(HANDLES_STORE).put(handle, key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(new StorageError(`Failed to persist folder handle "${key}".`, "saveHandle", req.error));
      });
    }
    async getLegacySummaryFolder() {
      try {
        const db = await this.openLegacySummaryDb();
        const [handle, path] = await Promise.all([
          new Promise((resolve) => {
            const tx = db.transaction(HANDLES_STORE, "readonly");
            const req = tx.objectStore(HANDLES_STORE).get(LEGACY_SUMMARY_HANDLE_KEY);
            req.onsuccess = () => resolve(req.result ?? null);
            req.onerror = () => resolve(null);
          }),
          new Promise((resolve) => {
            const tx = db.transaction(HANDLES_STORE, "readonly");
            const req = tx.objectStore(HANDLES_STORE).get(LEGACY_SUMMARY_PATH_KEY);
            req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : "");
            req.onerror = () => resolve("");
          })
        ]);
        return { handle, path };
      } catch {
        return { handle: null, path: "" };
      }
    }
    async saveLegacySummaryFolder(handle, customPath) {
      try {
        const db = await this.openLegacySummaryDb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(HANDLES_STORE, "readwrite");
          const store = tx.objectStore(HANDLES_STORE);
          if (handle) store.put(handle, LEGACY_SUMMARY_HANDLE_KEY);
          if (customPath) store.put(customPath, LEGACY_SUMMARY_PATH_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (err) {
        console.warn("[FolderStore] Could not mirror summary folder to legacy DB:", err);
      }
    }
    async pickAndSaveFolder(key, mode = "readwrite") {
      const showDirectoryPicker = getShowDirectoryPicker();
      if (!showDirectoryPicker) {
        throw new StorageError(
          "File System Access API is not supported by this browser context.",
          "pickFolder"
        );
      }
      const handle = await showDirectoryPicker({ mode });
      await this.saveHandle(key, handle);
      return handle;
    }
    /**
     * Reuses a previously authorized directory handle when permission is already
     * granted, prompting only if permission has expired or no folder is saved.
     */
    async ensureWritableHandle(key, cachedHandle) {
      let handle = cachedHandle ?? await this.getHandle(key);
      if (handle) {
        try {
          let permission = await handle.queryPermission({ mode: "readwrite" });
          if (permission === "prompt") {
            permission = await handle.requestPermission({ mode: "readwrite" });
          }
          if (permission === "granted") {
            return handle;
          }
        } catch (err) {
          console.warn(`[FolderStore] Permission check failed for "${key}":`, err);
        }
      }
      handle = await this.pickAndSaveFolder(key, "readwrite");
      return handle;
    }
    async writeFile(handle, fileName, content) {
      const safeName = sanitizeFileName(fileName, "output.txt");
      const fileHandle = await handle.getFileHandle(safeName, { create: true });
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(content);
      } finally {
        await writable.close();
      }
    }
    dispose() {
      this.disposed = true;
      this.dbInstance?.close();
      this.dbInstance = null;
      this.dbPromise = null;
      this.legacyDbInstance?.close();
      this.legacyDbInstance = null;
      this.legacyDbPromise = null;
    }
  };

  // extension-src/infrastructure/imageFetcher.ts
  function dataUrlToBlob(dataUrl) {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx < 0) {
      throw new ValidationError("Invalid data URL returned from background image fetch.");
    }
    const header = dataUrl.slice(0, commaIdx);
    const payload = dataUrl.slice(commaIdx + 1);
    const mime = header.match(/:(.*?);/)?.[1] || "image/jpeg";
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  var ExtensionImageFetcher = class {
    constructor(defaultOrigin, messageBus) {
      this.defaultOrigin = defaultOrigin;
      this.messageBus = messageBus;
    }
    async downloadImageBlob(rawUrl) {
      const fullUrl = normalizeOriginUrl(rawUrl, this.defaultOrigin);
      if (!fullUrl) {
        throw new ValidationError("Empty or invalid image URL.", "imageUrl");
      }
      try {
        const response2 = await fetch(fullUrl, { mode: "cors" });
        if (response2.ok) {
          return await response2.blob();
        }
      } catch {
      }
      const response = await this.messageBus.sendRuntimeMessage({
        action: "fetch_image_blob",
        url: fullUrl
      });
      if (!response || !response.success || !response.dataUrl) {
        throw new NetworkError(
          response?.error || "Background image fetch failed.",
          fullUrl
        );
      }
      return dataUrlToBlob(response.dataUrl);
    }
  };

  // extension-src/shared/version.ts
  var APP_VERSION = "1.377";
  var APP_AUTHOR = "David Ma";
  var APP_COPYRIGHT_YEAR = "2026";
  var APP_LICENSE_SPDX = "GPL-3.0-or-later";
  var APP_LICENSE_SUMMARY = `${APP_LICENSE_SPDX} \xB7 \xA9 ${APP_COPYRIGHT_YEAR} ${APP_AUTHOR}`;
  var TARGET_DIRECTORY = "cronometer-helper";
  var DEPLOY_SCRIPT_VERSION = "1.003";
  function toManifestVersion(displayVersion) {
    const match = String(displayVersion).trim().match(/^(\d+)\.(\d)(\d)(\d)$/);
    if (!match) {
      throw new ValidationError(
        `Version "${displayVersion}" must follow major.XYZ format (e.g. "1.301").`
      );
    }
    const [, major, d1, d2, d3] = match;
    return `${Number(major)}.${Number(d1)}.${Number(d2)}.${Number(d3)}`;
  }
  function getDeployScriptFileName(targetDirectory = TARGET_DIRECTORY, scriptVersion = DEPLOY_SCRIPT_VERSION) {
    toManifestVersion(scriptVersion);
    return `deploy-${targetDirectory}_v${scriptVersion}.sh`;
  }
  var MANIFEST_VERSION = toManifestVersion(APP_VERSION);
  var DEPLOY_SCRIPT_FILE_NAME = getDeployScriptFileName();

  // extension-src/infrastructure/h2BridgeClient.ts
  var GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES = [
    "application/vnd.google-apps.spreadsheet",
    "application/vnd.google-apps.document",
    "application/vnd.google-apps.presentation",
    "application/vnd.google-apps.drawing"
  ];
  var GOOGLE_DRIVE_CONVERTIBLE_MIME_SET = new Set(GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES);
  function isCloudDriveProvider(value) {
    return value === "pcloud" || value === "gdrive" || value === "dropbox";
  }

  // extension-src/infrastructure/messageBus.ts
  function isExtensionMessage(raw) {
    if (!raw || typeof raw !== "object") return false;
    const obj = raw;
    const action = obj.action;
    if (action === "toggle_sidebar" || action === "toggle_waitrose_panel" || action === "toggle_ocado_panel" || action === "h2_bridge_disconnect" || action === "fetch_lucide_tags") {
      return true;
    }
    if (action === "fetch_lucide_svg") {
      return typeof obj.name === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(obj.name);
    }
    if (action === "fetch_image_blob") {
      return typeof obj.url === "string";
    }
    if (action === "h2_bridge_status") {
      return obj.forceReconnect === void 0 || typeof obj.forceReconnect === "boolean";
    }
    if (action === "h2_bridge_list_folder") {
      return isCloudDriveProvider(obj.provider) && typeof obj.basePath === "string" && (obj.baseFolderId === void 0 || typeof obj.baseFolderId === "string");
    }
    if (action === "h2_bridge_create_folder" || action === "h2_bridge_stat_file") {
      return isCloudDriveProvider(obj.provider) && typeof obj.relativePath === "string";
    }
    if (action === "h2_bridge_read_file") {
      return isCloudDriveProvider(obj.provider) && typeof obj.relativePath === "string" && (obj.fileId === void 0 || typeof obj.fileId === "string");
    }
    if (action === "h2_bridge_save_file") {
      return isCloudDriveProvider(obj.provider) && typeof obj.relativePath === "string" && typeof obj.content === "string" && (obj.expectedRevision === void 0 || typeof obj.expectedRevision === "string") && (obj.mimeType === void 0 || typeof obj.mimeType === "string") && (obj.fileId === void 0 || typeof obj.fileId === "string");
    }
    if (action === "h2_bridge_save_binary_file") {
      return isCloudDriveProvider(obj.provider) && typeof obj.relativePath === "string" && typeof obj.contentBase64 === "string" && typeof obj.mimeType === "string" && (obj.targetMimeType === void 0 || typeof obj.targetMimeType === "string") && (obj.parentFolderId === void 0 || typeof obj.parentFolderId === "string") && (obj.expectedRevision === void 0 || typeof obj.expectedRevision === "string") && (obj.fileId === void 0 || typeof obj.fileId === "string");
    }
    if (action === "open_tab_url") {
      return typeof obj.url === "string" && obj.url.trim().length > 0;
    }
    return false;
  }
  var ChromeMessageBus = class {
    constructor(chromeApi = getChromeApi()) {
      this.registeredListeners = [];
      this.chromeApi = chromeApi;
    }
    sendRuntimeMessage(message) {
      if (!isExtensionMessage(message)) {
        return Promise.reject(new ValidationError("Invalid extension message payload.", "message"));
      }
      const runtime = this.chromeApi?.runtime;
      if (!runtime) {
        return Promise.reject(new ExtensionContextInvalidatedError());
      }
      return new Promise((resolve, reject) => {
        try {
          runtime.sendMessage(message, (response) => {
            const errMsg = runtime.lastError?.message;
            if (errMsg) {
              if (isContextInvalidatedMessage(errMsg)) {
                reject(new ExtensionContextInvalidatedError(errMsg));
              } else {
                reject(new Error(errMsg));
              }
              return;
            }
            resolve(response);
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          reject(
            isContextInvalidatedMessage(msg) ? new ExtensionContextInvalidatedError(msg) : err
          );
        }
      });
    }
    sendTabMessage(tabId, message) {
      if (!Number.isInteger(tabId) || tabId < 0) {
        return Promise.reject(new ValidationError("tabId must be a non-negative integer.", "tabId"));
      }
      const tabs = this.chromeApi?.tabs;
      const runtime = this.chromeApi?.runtime;
      if (!tabs) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        tabs.sendMessage(tabId, message, (response) => {
          if (runtime?.lastError) {
            console.warn("[MessageBus] Tab message failed:", runtime.lastError.message);
            resolve(null);
            return;
          }
          resolve(response ?? null);
        });
      });
    }
    queryActiveTab() {
      const tabs = this.chromeApi?.tabs;
      if (!tabs) return Promise.resolve(null);
      return new Promise((resolve) => {
        tabs.query({ active: true, currentWindow: true }, (results) => {
          resolve(results && results.length > 0 ? results[0] : null);
        });
      });
    }
    openTab(url) {
      const tabs = this.chromeApi?.tabs;
      if (!tabs) return;
      tabs.create({ url });
    }
    onMessage(handler) {
      const runtime = this.chromeApi?.runtime;
      if (!runtime?.onMessage) {
        return () => void 0;
      }
      const listener = (rawMessage, sender, sendResponse) => {
        const senderId = sender && typeof sender === "object" && "id" in sender ? sender.id : void 0;
        if (typeof runtime.id === "string" && runtime.id.length > 0 && typeof senderId === "string" && senderId !== runtime.id) {
          return void 0;
        }
        if (!isExtensionMessage(rawMessage)) return void 0;
        const outcome = handler(rawMessage, sender);
        if (outcome === void 0) return void 0;
        if (outcome instanceof Promise) {
          outcome.then((res) => sendResponse(res)).catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            sendResponse({ success: false, error: msg });
          });
          return true;
        }
        sendResponse(outcome);
        return false;
      };
      runtime.onMessage.addListener(listener);
      this.registeredListeners.push(listener);
      return () => {
        runtime.onMessage.removeListener(listener);
        const idx = this.registeredListeners.indexOf(listener);
        if (idx >= 0) this.registeredListeners.splice(idx, 1);
      };
    }
    dispose() {
      const runtime = this.chromeApi?.runtime;
      if (runtime?.onMessage) {
        for (const listener of this.registeredListeners) {
          runtime.onMessage.removeListener(listener);
        }
      }
      this.registeredListeners.length = 0;
    }
  };

  // extension-src/infrastructure/storageRepository.ts
  var ChromeStorageRepository = class {
    constructor(chromeApi = getChromeApi()) {
      this.listeners = [];
      this.chromeApi = chromeApi;
    }
    get(keys) {
      const storage = this.chromeApi?.storage?.local;
      const runtime = this.chromeApi?.runtime;
      if (!storage) {
        return Promise.resolve({});
      }
      return new Promise((resolve, reject) => {
        try {
          storage.get(keys, (result) => {
            const errMsg = runtime?.lastError?.message;
            if (errMsg) {
              reject(
                isContextInvalidatedMessage(errMsg) ? new ExtensionContextInvalidatedError(errMsg) : new StorageError(errMsg, "get")
              );
              return;
            }
            resolve(result ?? {});
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          reject(
            isContextInvalidatedMessage(msg) ? new ExtensionContextInvalidatedError(msg) : new StorageError(msg, "get", err)
          );
        }
      });
    }
    set(values) {
      const storage = this.chromeApi?.storage?.local;
      const runtime = this.chromeApi?.runtime;
      if (!storage) {
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        try {
          storage.set(values, () => {
            const errMsg = runtime?.lastError?.message;
            if (errMsg) {
              reject(
                isContextInvalidatedMessage(errMsg) ? new ExtensionContextInvalidatedError(errMsg) : new StorageError(errMsg, "set")
              );
              return;
            }
            resolve();
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          reject(
            isContextInvalidatedMessage(msg) ? new ExtensionContextInvalidatedError(msg) : new StorageError(msg, "set", err)
          );
        }
      });
    }
    remove(keys) {
      const storage = this.chromeApi?.storage?.local;
      const runtime = this.chromeApi?.runtime;
      if (!storage) {
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        try {
          storage.remove(keys, () => {
            const errMsg = runtime?.lastError?.message;
            if (errMsg) {
              reject(
                isContextInvalidatedMessage(errMsg) ? new ExtensionContextInvalidatedError(errMsg) : new StorageError(errMsg, "remove")
              );
              return;
            }
            resolve();
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          reject(
            isContextInvalidatedMessage(msg) ? new ExtensionContextInvalidatedError(msg) : new StorageError(msg, "remove", err)
          );
        }
      });
    }
    /**
     * Loads the unified 'exclusions' list, migrating any legacy per-site keys
     * ('wtr_exclusions', 'ocd_exclusions') once and removing them afterward.
     */
    async loadOrMigrateExclusions(fallbackDefaults = DEFAULT_EXCLUSIONS) {
      const raw = await this.get(["exclusions", "wtr_exclusions", "ocd_exclusions", "exclusions_migrated_v1"]);
      const hasAnyStoredList = Array.isArray(raw.exclusions) || Array.isArray(raw.wtr_exclusions) || Array.isArray(raw.ocd_exclusions);
      if (!raw.exclusions_migrated_v1 && hasAnyStoredList) {
        const merged = mergeUniqueExclusions(
          raw.exclusions,
          raw.wtr_exclusions,
          raw.ocd_exclusions
        );
        await this.set({ exclusions: merged, exclusions_migrated_v1: true });
        if (raw.wtr_exclusions !== void 0 || raw.ocd_exclusions !== void 0) {
          await this.remove(["wtr_exclusions", "ocd_exclusions"]);
        }
        return merged;
      }
      if (Array.isArray(raw.exclusions)) {
        return mergeUniqueExclusions(raw.exclusions);
      }
      const seeded = mergeUniqueExclusions(fallbackDefaults);
      await this.set({ exclusions: seeded, exclusions_migrated_v1: true });
      return seeded;
    }
    async saveExclusions(exclusions) {
      const cleaned = mergeUniqueExclusions(exclusions);
      await this.set({ exclusions: cleaned, exclusions_migrated_v1: true });
      return cleaned;
    }
    onChange(listener) {
      const onChanged = this.chromeApi?.storage?.onChanged;
      if (!onChanged) return () => void 0;
      const wrapped = (changes, areaName) => {
        if (areaName === "local") {
          listener(changes);
        }
      };
      onChanged.addListener(wrapped);
      this.listeners.push(wrapped);
      return () => {
        onChanged.removeListener(wrapped);
        const idx = this.listeners.indexOf(wrapped);
        if (idx >= 0) this.listeners.splice(idx, 1);
      };
    }
    dispose() {
      const onChanged = this.chromeApi?.storage?.onChanged;
      if (onChanged) {
        for (const listener of this.listeners) {
          onChanged.removeListener(listener);
        }
      }
      this.listeners.length = 0;
    }
  };

  // extension-src/shared/ooxmlWorkbook.ts
  var SHARED_TEXT_ENCODER = new TextEncoder();
  var CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
      }
      table[i] = c >>> 0;
    }
    return table;
  })();
  function computeCrc32(bytes) {
    let crc = 4294967295;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
    }
    return (crc ^ 4294967295) >>> 0;
  }
  function createStoreZip(entries) {
    const now = /* @__PURE__ */ new Date();
    const dosTime = (now.getHours() & 31) << 11 | (now.getMinutes() & 63) << 5 | now.getSeconds() >> 1 & 31;
    const dosDate = (Math.max(now.getFullYear(), 1980) - 1980 & 127) << 9 | (now.getMonth() + 1 & 15) << 5 | now.getDate() & 31;
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const entry of entries) {
      const nameBytes = SHARED_TEXT_ENCODER.encode(entry.name);
      const fileData = entry.data;
      const crc = computeCrc32(fileData);
      const size = fileData.length;
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 67324752, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 2048, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);
      localParts.push(localHeader, fileData);
      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 33639248, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 2048, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);
      centralParts.push(centralHeader);
      offset += localHeader.length + fileData.length;
    }
    const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 101010256, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);
    const totalLength = offset + centralSize + eocd.length;
    const output = new Uint8Array(totalLength);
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
  function escapeXml(value) {
    return String(value ?? "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }
  function guardSpreadsheetFormulaText(raw) {
    return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  }
  function toExcelColName(indexZeroBased) {
    let n = indexZeroBased + 1;
    let out = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }
  function sanitizeSheetTabName(raw, fallback = "Sheet") {
    const cleaned = String(raw || "").replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim();
    return (cleaned || fallback).slice(0, 31);
  }
  function buildWorksheetXml(spec) {
    const colsXml = spec.colWidths.map(
      (width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
    ).join("");
    const rowsXml = spec.rows.map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = cells.map((cell, cIdx) => {
        const ref = `${toExcelColName(cIdx)}${rowNum}`;
        if (cell.kind === "number") {
          return `<c r="${ref}" s="${cell.styleIndex}"><v>${cell.value}</v></c>`;
        }
        if (cell.kind === "formula") {
          const cachedXml = cell.cachedValue !== void 0 ? `<v>${escapeXml(cell.cachedValue)}</v>` : "";
          return `<c r="${ref}" s="${cell.styleIndex}"><f>${escapeXml(String(cell.value))}</f>${cachedXml}</c>`;
        }
        const safeText = escapeXml(guardSpreadsheetFormulaText(String(cell.value)));
        return `<c r="${ref}" t="inlineStr" s="${cell.styleIndex}"><is><t xml:space="preserve">${safeText}</t></is></c>`;
      }).join("");
      return `<row r="${rowNum}">${cellsXml}</row>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${colsXml}</cols><sheetData>${rowsXml}</sheetData></worksheet>`;
  }
  function buildXlsxWorkbook(sheets, stylesXml) {
    const contentTypeOverrides = sheets.map(
      (_s, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    ).join("");
    const contentTypesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + contentTypeOverrides + "</Types>";
    const rootRelsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    const workbookSheetsXml = sheets.map(
      (s, idx) => `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    ).join("");
    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheetsXml}</sheets></workbook>`;
    const sheetRelsXml = sheets.map(
      (_s, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    ).join("");
    const stylesRelId = `rId${sheets.length + 1}`;
    const workbookRelsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheetRelsXml + `<Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    const entries = [
      { name: "[Content_Types].xml", data: SHARED_TEXT_ENCODER.encode(contentTypesXml) },
      { name: "_rels/.rels", data: SHARED_TEXT_ENCODER.encode(rootRelsXml) },
      { name: "xl/workbook.xml", data: SHARED_TEXT_ENCODER.encode(workbookXml) },
      { name: "xl/_rels/workbook.xml.rels", data: SHARED_TEXT_ENCODER.encode(workbookRelsXml) },
      { name: "xl/styles.xml", data: SHARED_TEXT_ENCODER.encode(stylesXml) },
      ...sheets.map((s, idx) => ({
        name: `xl/worksheets/sheet${idx + 1}.xml`,
        data: SHARED_TEXT_ENCODER.encode(buildWorksheetXml(s))
      }))
    ];
    return createStoreZip(entries);
  }

  // extension-src/grocery/priceParser.ts
  function parseRawPriceValue(rawPrice) {
    const str = String(rawPrice ?? "").trim();
    if (!str) return 0;
    const currencyMatch = str.match(/[£$€]\s*(\d+(?:\.\d+)?)/);
    if (currencyMatch) {
      return parseFloat(currencyMatch[1]) || 0;
    }
    const penceMatch = str.match(/(\d+(?:\.\d+)?)\s*p\b/i);
    if (penceMatch) {
      return (parseFloat(penceMatch[1]) || 0) / 100;
    }
    return parseFloat(str.replace(/[^0-9.]/g, "")) || 0;
  }
  function recalculateTotalCost(items) {
    let currencySymbol = "\xA3";
    let sum = 0;
    for (const item of items) {
      const rawPrice = item.totalPrice || item.price || "";
      const symMatch = rawPrice.match(/^[^\d\s]/);
      if (symMatch) currencySymbol = symMatch[0];
      sum += parseRawPriceValue(rawPrice);
    }
    return `${currencySymbol}${sum.toFixed(2)}`;
  }

  // extension-src/grocery/xlsxBuilder.ts
  var GROCERY_STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;\xA3&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF334155"/></top><bottom style="double"><color rgb="FF334155"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/></cellXfs></styleSheet>';
  function buildBreakdownSheetSpec(sheetName, items, totalLabel) {
    const rows = [
      [
        { kind: "text", value: "Item Name", styleIndex: 1 },
        { kind: "text", value: "Cost", styleIndex: 1 },
        { kind: "text", value: "Scraped Price Text", styleIndex: 1 },
        { kind: "text", value: "Category", styleIndex: 1 }
      ]
    ];
    let sum = 0;
    for (const item of items) {
      const rawPrice = item.totalPrice || item.price || "";
      const costNum = parseRawPriceValue(rawPrice);
      sum += costNum;
      rows.push([
        { kind: "text", value: item.name, styleIndex: 0 },
        { kind: "number", value: costNum.toFixed(2), styleIndex: 2 },
        { kind: "text", value: rawPrice, styleIndex: 0 },
        { kind: "text", value: item.category, styleIndex: 0 }
      ]);
    }
    const totalCostCell = items.length > 0 ? {
      kind: "formula",
      value: `SUM(B2:B${items.length + 1})`,
      cachedValue: sum.toFixed(2),
      styleIndex: 3
    } : { kind: "number", value: "0.00", styleIndex: 3 };
    rows.push([
      { kind: "text", value: totalLabel, styleIndex: 4 },
      totalCostCell,
      { kind: "text", value: "", styleIndex: 4 },
      { kind: "text", value: "", styleIndex: 4 }
    ]);
    return {
      name: sanitizeSheetTabName(sheetName, "Calculation"),
      colWidths: [52, 14, 22, 30],
      rows
    };
  }
  function buildOrderCalculationXlsx(orderData) {
    const includedItems = [];
    if (orderData.totalOriginalCount > 0) {
      for (const group of orderData.categoryGroups) {
        for (const item of group.items) {
          includedItems.push({
            name: item.name,
            price: item.price,
            totalPrice: item.totalPrice,
            category: group.categoryName
          });
        }
      }
    }
    const excludedItems = (orderData.excludedItems || []).map((item) => ({
      name: item.name,
      price: item.price,
      totalPrice: item.totalPrice,
      category: item.category
    }));
    return buildXlsxWorkbook(
      [
        buildBreakdownSheetSpec("Calculation", includedItems, "Total"),
        buildBreakdownSheetSpec("Excluded Items", excludedItems, "Excluded Total")
      ],
      GROCERY_STYLES_XML
    );
  }

  // extension-src/grocery/grocerySidebar.ts
  var IMAGE_DOWNLOAD_CONCURRENCY = 5;
  var GrocerySidebarController = class {
    constructor(config, scraper, storage, folderStore, imageFetcher, messageBus) {
      this.shadowHost = null;
      this.shadowRoot = null;
      this.sidebarEl = null;
      this.directoryHandle = null;
      this.isOpen = false;
      this.currentTab = "write";
      this.isWritingFiles = false;
      this.isPinned = false;
      this.position = "right";
      this.width = 380;
      this.sharedExclusions = [...DEFAULT_EXCLUSIONS];
      this.editingExclusionIndex = null;
      this.pendingDeleteExclusionIndex = null;
      this.isResizing = false;
      this.resizeStartX = 0;
      this.resizeStartWidth = 380;
      this.pollTimerId = null;
      this.domObserver = null;
      this.unsubscribeStorage = null;
      this.unsubscribeMessages = null;
      this.handleMouseMove = (event) => {
        if (!this.isResizing || !this.sidebarEl) return;
        const delta = this.position === "left" ? event.clientX - this.resizeStartX : this.resizeStartX - event.clientX;
        const nextWidth = Math.max(280, Math.min(800, this.resizeStartWidth + delta));
        this.sidebarEl.style.width = `${nextWidth}px`;
        if (this.isPinned) {
          document.body.style.marginLeft = this.position === "left" ? `${nextWidth}px` : "0px";
          document.body.style.marginRight = this.position === "right" ? `${nextWidth}px` : "0px";
        }
      };
      this.handleMouseUp = () => {
        if (!this.isResizing || !this.sidebarEl) return;
        this.isResizing = false;
        document.body.style.cursor = "";
        const finalWidth = parseInt(getComputedStyle(this.sidebarEl).width, 10) || 380;
        this.width = finalWidth;
        void this.storage.set({ [`${this.config.storagePrefix}_width`]: finalWidth }).finally(() => this.updatePinnedUI());
      };
      this.config = config;
      this.scraper = scraper;
      this.storage = storage;
      this.folderStore = folderStore;
      this.imageFetcher = imageFetcher;
      this.messageBus = messageBus;
    }
    start() {
      this.unsubscribeMessages = this.messageBus.onMessage((msg) => {
        if (msg.action === this.config.toggleAction) {
          this.ensureShadowHost();
          this.togglePanel();
          return { status: "toggled" };
        }
        return void 0;
      });
      const p = this.config.storagePrefix;
      this.unsubscribeStorage = this.storage.onChange((changes) => {
        if (changes[`${p}_pinned`] !== void 0) {
          this.isPinned = Boolean(changes[`${p}_pinned`].newValue);
          this.updatePinnedUI();
        }
        if (changes[`${p}_position`] !== void 0) {
          this.position = changes[`${p}_position`].newValue === "left" ? "left" : "right";
          this.updatePinnedUI();
        }
        if (changes[`${p}_width`] !== void 0) {
          this.width = Number(changes[`${p}_width`].newValue) || 380;
          this.updatePinnedUI();
        }
        if (changes.exclusions !== void 0) {
          this.sharedExclusions = Array.isArray(changes.exclusions.newValue) ? mergeUniqueExclusions(changes.exclusions.newValue) : [];
          this.editingExclusionIndex = null;
          this.pendingDeleteExclusionIndex = null;
          this.renderExclusionsList();
          if (this.isOpen) this.updateOrderDetails();
        }
      });
      document.addEventListener("mousemove", this.handleMouseMove);
      document.addEventListener("mouseup", this.handleMouseUp);
      void this.hydrateSettings();
      this.pollTimerId = window.setInterval(() => {
        this.ensureShadowHost();
        if (this.isOpen) this.updateOrderDetails();
      }, 500);
      this.domObserver = new MutationObserver(() => this.ensureShadowHost());
      this.waitForBodyAndObserve();
    }
    waitForBodyAndObserve() {
      if (document.body) {
        this.ensureShadowHost();
        this.domObserver?.observe(document.body, { childList: true, subtree: false });
      } else {
        window.setTimeout(() => this.waitForBodyAndObserve(), 50);
      }
    }
    async hydrateSettings() {
      try {
        const p = this.config.storagePrefix;
        const stored = await this.storage.get([
          `${p}_pinned`,
          `${p}_position`,
          `${p}_width`
        ]);
        this.isPinned = Boolean(stored[`${p}_pinned`]);
        this.position = stored[`${p}_position`] === "left" ? "left" : "right";
        this.width = Number(stored[`${p}_width`]) || 380;
        this.sharedExclusions = await this.storage.loadOrMigrateExclusions(DEFAULT_EXCLUSIONS);
        this.updatePinnedUI();
        this.renderExclusionsList();
        if (this.isOpen) this.updateOrderDetails();
      } catch (err) {
        console.warn(`[${this.config.siteName} Saver] Settings hydration error:`, err);
      }
    }
    ensureShadowHost() {
      if (!document.body) return;
      const existing = document.getElementById(this.config.hostElementId);
      if (existing && document.body.contains(existing) && this.shadowRoot) {
        this.shadowHost = existing;
        return;
      }
      if (existing?.parentNode) existing.parentNode.removeChild(existing);
      const host = document.createElement("div");
      host.id = this.config.hostElementId;
      Object.assign(host.style, {
        position: "fixed",
        bottom: "90px",
        right: "24px",
        width: "60px",
        height: "60px",
        zIndex: "2147483647",
        pointerEvents: "auto"
      });
      document.body.appendChild(host);
      this.shadowHost = host;
      this.shadowRoot = host.attachShadow({ mode: "open" });
      this.buildShadowUI();
    }
    buildShadowUI() {
      if (!this.shadowRoot) return;
      const id = this.config.idPrefix;
      const theme = this.config.theme;
      const toggleBg = theme.toggleBgHex ?? theme.accentHex;
      const toggleHover = theme.toggleHoverHex ?? theme.accentHoverHex;
      const accentFg = theme.accentForegroundHex ?? "#ffffff";
      const style = document.createElement("style");
      style.textContent = `
      :host { display: block !important; width: 60px !important; height: 60px !important; }
      #${id}-toggle-btn {
        width: 60px; height: 60px; border-radius: 50%;
        background-color: ${toggleBg}; color: #ffffff; border: 3px solid #ffffff;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.45); font-size: 26px;
        font-family: system-ui, -apple-system, sans-serif; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        transition: transform 0.2s ease, background-color 0.2s; outline: none;
      }
      #${id}-toggle-btn:hover { transform: scale(1.1); background-color: ${toggleHover}; }
      #${id}-sidebar {
        position: fixed; top: 0; right: 0; width: 380px; height: 100vh;
        background-color: #0f172a; color: #f8fafc;
        box-shadow: -8px 0 32px rgba(0,0,0,0.55); z-index: 2147483646;
        display: flex; flex-direction: column;
        font-family: system-ui, -apple-system, sans-serif;
        transform: translateX(100%); transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .icon-btn {
        background: none; border: none; display: flex; align-items: center;
        justify-content: center; padding: 4px; cursor: pointer;
        transition: background-color 0.2s; border-radius: 4px;
      }
      .icon-btn:hover { background-color: #1e293b; }
      .nav-tab {
        flex: 1; padding: 8px 12px; border: none; border-radius: 6px;
        font-size: 11px; font-weight: 700; cursor: pointer;
        display: flex; align-items: center; justify-content: center; gap: 6px;
        transition: background-color 0.2s, color 0.2s;
      }
    `;
      this.shadowRoot.appendChild(style);
      const toggleBtn = document.createElement("button");
      toggleBtn.id = `${id}-toggle-btn`;
      toggleBtn.type = "button";
      toggleBtn.textContent = this.config.launcherIcon;
      toggleBtn.title = `${this.config.siteName} Order Local Writer`;
      toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.togglePanel();
      });
      this.shadowRoot.appendChild(toggleBtn);
      const sidebar = document.createElement("div");
      sidebar.id = `${id}-sidebar`;
      sidebar.innerHTML = `
      <div style="background-color:#020617; border-bottom:1px solid #1e293b;">
        <div style="padding:12px 16px; display:flex; align-items:center; justify-content:space-between;">
          <h3 style="margin:0; font-size:14px; font-weight:700; color:${theme.accentTextHex}; display:flex; align-items:center; gap:8px;">
            <span>${this.config.launcherIcon}</span> ${escapeHtml(this.config.panelTitle)}
          </h3>
          <div style="display:flex; align-items:center; gap:8px;">
            <button id="${id}-position" type="button" class="icon-btn" title="Toggle Sidebar Position">
              <svg id="${id}-position-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px; height:14px; color:#94a3b8;">
                <path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>
              </svg>
            </button>
            <button id="${id}-pin" type="button" class="icon-btn" title="Pin Sidebar (Reduce Page Width)">
              <svg id="${id}-pin-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px; height:14px; color:#94a3b8;">
                <line x1="12" y1="17" x2="12" y2="22"></line>
                <path d="M5 17h14v-1.76a2 2 0 0 0-.44-1.24l-2.33-2.9A2 2 0 0 1 15.79 9.9V5a1 1 0 0 0-1-1H9.21a1 1 0 0 0-1 1v4.9a2 2 0 0 1-.44 1.21l-2.33 2.9a2 2 0 0 0-.44 1.24V17Z"></path>
              </svg>
            </button>
            <button id="${id}-close" type="button" style="background:none; border:none; color:#94a3b8; font-size:22px; cursor:pointer; padding:2px; line-height:1;" title="Close Panel">&times;</button>
          </div>
        </div>
        <div style="display:flex; background-color:#0f172a; border-top:1px solid #1e293b; padding:6px 12px; gap:8px;">
          <button id="${id}-nav-write" type="button" class="nav-tab" style="background-color:${theme.accentHex}; color:${accentFg};">
            <span>\u{1F4BE}</span> Write File
          </button>
          <button id="${id}-nav-exclude" type="button" class="nav-tab" style="background-color:#1e293b; color:#94a3b8;">
            <span>\u{1F6AB}</span> Exclusions (<span id="${id}-exclusions-count">0</span>)
          </button>
        </div>
      </div>

      <div style="flex:1; overflow-y:auto; position:relative;">
        <div id="${id}-view-write" style="display:flex; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:${theme.accentTextHex}; margin-bottom:6px;">${escapeHtml(this.config.orderDetectedHeading)}</div>
            <div id="${id}-order-details" style="font-size:11px; font-family:monospace; color:#cbd5e1; line-height:1.6;">
              <div>${escapeHtml(this.config.dateFieldLabel)}: <strong id="${id}-order-title"></strong></div>
              <div>File: <span id="${id}-order-file" style="color:${theme.accentTextHex};"></span></div>
              <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px;">
                <span>Recalculated total: <strong id="${id}-order-total" style="color:${theme.accentTextHex};"></strong></span>
                <button id="${id}-output-calc" type="button" style="background-color:#2563eb; color:#ffffff; border:1px solid #3b82f6; padding:2px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer; font-family:system-ui,-apple-system,sans-serif;" title="Download a .xlsx breakdown of the items and costs used in this calculation">
                  Output calculation
                </button>
              </div>
              <div>Items: <span id="${id}-order-items"></span></div>
            </div>
            <div style="margin-top:8px; padding:6px 8px; background-color:${theme.badgeBgRgba}; border:1px solid ${theme.badgeBorderRgba}; border-radius:4px; font-size:10px; color:${theme.badgeTextHex};">
              \u{1F512} Delivery address omitted for privacy.
            </div>
          </div>

          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1; margin-bottom:6px;">Target Local Folder</div>
            <button id="${id}-select-folder" type="button" style="width:100%; background-color:#334155; color:#ffffff; border:1px solid #475569; padding:8px 12px; border-radius:6px; font-size:12px; font-weight:600; cursor:pointer;">
              Choose Local Folder
            </button>
            <div id="${id}-folder-name" style="margin-top:8px; font-size:10px; font-family:monospace; color:#94a3b8; word-break:break-all;">
              No folder selected yet.
            </div>
          </div>

          <button id="${id}-write-files" type="button" style="width:100%; background-color:${theme.accentHex}; color:${accentFg}; border:none; padding:12px; border-radius:6px; font-size:13px; font-weight:700; cursor:pointer;">
            \u{1F4BE} Write HTML &amp; Food Pictures
          </button>

          <div id="${id}-status-log" style="font-size:11px; font-family:monospace; color:${theme.accentTextHex}; min-height:20px; line-height:1.5;"></div>
        </div>

        <div id="${id}-view-exclusions" style="display:none; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#60a5fa; margin-bottom:4px;">Shared Product Exclusion Rules</div>
            <div style="font-size:11px; color:#cbd5e1; line-height:1.4;">
              Items matching any rule below will be omitted from the outputted HTML and food pictures. The total cost is automatically recalculated as the sum of displayed items.
              <br/><span style="color:#93c5fd;">Shared across Waitrose, Ocado, and Cronometer Config. Wildcards e.g. <code>*toilet block*</code> supported.</span>
            </div>
          </div>

          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1;">Import / Export Exclusions (.json)</div>
            <div style="display:flex; gap:8px;">
              <button id="${id}-export-json-btn" type="button" style="flex:1; background-color:#16a34a; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">Export JSON</button>
              <button id="${id}-import-json-btn" type="button" style="flex:1; background-color:#2563eb; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">Import JSON</button>
              <input id="${id}-import-file-input" type="file" accept=".json,application/json" style="display:none;" />
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; font-size:11px; color:#cbd5e1; padding-top:2px;">
              <span style="color:#94a3b8;">Import mode:</span>
              <div style="display:flex; align-items:center; gap:12px;">
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="${id}-import-mode" value="replace" checked style="accent-color:#2563eb; cursor:pointer;" />
                  <span>Replace</span>
                </label>
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="${id}-import-mode" value="merge" style="accent-color:#16a34a; cursor:pointer;" />
                  <span>Merge</span>
                </label>
              </div>
            </div>
            <div id="${id}-exclusions-status" style="display:none; font-size:10px; font-family:monospace; line-height:1.4;"></div>
          </div>

          <div style="display:flex; gap:8px;">
            <input id="${id}-add-term-input" type="text" placeholder="e.g. *toilet block*" style="flex:1; background-color:#1e293b; border:1px solid #334155; color:#f8fafc; padding:8px 10px; border-radius:6px; font-size:12px; outline:none;" />
            <button id="${id}-add-term-btn" type="button" style="background-color:#16a34a; color:#ffffff; border:none; padding:8px 14px; border-radius:6px; font-size:12px; font-weight:700; cursor:pointer;">Add</button>
          </div>

          <div id="${id}-exclusions-list" style="display:flex; flex-direction:column; gap:8px;"></div>
        </div>
      </div>

      <div id="${id}-resizer" style="position:absolute; top:0; bottom:0; left:-4px; width:8px; cursor:col-resize; z-index:999999; background:transparent;"></div>
    `;
      this.shadowRoot.appendChild(sidebar);
      this.sidebarEl = sidebar;
      this.bindUIEvents();
      void this.restoreSavedFolderName();
      this.renderExclusionsList();
      this.updateOrderDetails();
      this.updatePinnedUI();
    }
    bindUIEvents() {
      if (!this.shadowRoot) return;
      const id = this.config.idPrefix;
      this.shadowRoot.querySelector(`#${id}-nav-write`)?.addEventListener("click", () => this.switchTab("write"));
      this.shadowRoot.querySelector(`#${id}-nav-exclude`)?.addEventListener("click", () => this.switchTab("exclusions"));
      this.shadowRoot.querySelector(`#${id}-close`)?.addEventListener("click", () => this.togglePanel(false));
      this.shadowRoot.querySelector(`#${id}-pin`)?.addEventListener("click", () => {
        this.isPinned = !this.isPinned;
        void this.storage.set({ [`${this.config.storagePrefix}_pinned`]: this.isPinned }).finally(() => this.updatePinnedUI());
      });
      this.shadowRoot.querySelector(`#${id}-position`)?.addEventListener("click", () => {
        this.position = this.position === "right" ? "left" : "right";
        void this.storage.set({ [`${this.config.storagePrefix}_position`]: this.position }).finally(() => this.updatePinnedUI());
      });
      this.shadowRoot.querySelector(`#${id}-resizer`)?.addEventListener("mousedown", (event) => {
        if (!this.sidebarEl) return;
        this.isResizing = true;
        this.resizeStartX = event.clientX;
        this.resizeStartWidth = parseInt(getComputedStyle(this.sidebarEl).width, 10) || 380;
        document.body.style.cursor = "col-resize";
        if (this.isPinned) document.body.style.transition = "none";
      });
      this.shadowRoot.querySelector(`#${id}-output-calc`)?.addEventListener("click", () => {
        this.handleExportXlsx();
      });
      this.shadowRoot.querySelector(`#${id}-select-folder`)?.addEventListener("click", () => {
        void this.handleSelectFolder();
      });
      this.shadowRoot.querySelector(`#${id}-write-files`)?.addEventListener("click", () => {
        void this.handleWriteFiles();
      });
      const addInput = this.shadowRoot.querySelector(`#${id}-add-term-input`);
      const submitNewTerm = async () => {
        const val = addInput?.value.trim() || "";
        if (!val) return;
        this.sharedExclusions = await this.storage.saveExclusions([...this.sharedExclusions, val]);
        if (addInput) addInput.value = "";
        this.renderExclusionsList();
        this.updateOrderDetails();
        this.setExclusionsStatus(`Added "${val}" to shared exclusions.`);
      };
      this.shadowRoot.querySelector(`#${id}-add-term-btn`)?.addEventListener("click", () => {
        void submitNewTerm();
      });
      addInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") void submitNewTerm();
      });
      this.shadowRoot.querySelector(`#${id}-export-json-btn`)?.addEventListener("click", () => {
        this.handleExportExclusionsJson();
      });
      const importFileInput = this.shadowRoot.querySelector(`#${id}-import-file-input`);
      this.shadowRoot.querySelector(`#${id}-import-json-btn`)?.addEventListener("click", () => {
        importFileInput?.click();
      });
      importFileInput?.addEventListener("change", (e) => {
        const target = e.target;
        const file = target.files?.[0];
        if (file) void this.handleImportExclusionsJson(file, target);
      });
    }
    async restoreSavedFolderName() {
      const stored = await this.folderStore.getHandle(this.config.folderHandleKey);
      if (stored) {
        this.directoryHandle = stored;
        const el = this.shadowRoot?.querySelector(`#${this.config.idPrefix}-folder-name`);
        if (el) el.textContent = `Folder: ${stored.name}`;
      }
    }
    setStatusLog(html) {
      const el = this.shadowRoot?.querySelector(`#${this.config.idPrefix}-status-log`);
      if (el) el.innerHTML = html;
    }
    setExclusionsStatus(message, isError = false) {
      const el = this.shadowRoot?.querySelector(`#${this.config.idPrefix}-exclusions-status`);
      if (!el) return;
      el.style.display = message ? "block" : "none";
      el.style.color = isError ? "#f87171" : "#4ade80";
      el.textContent = message;
    }
    triggerBrowserDownload(blob, fileName) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1e3);
    }
    handleExportXlsx() {
      try {
        const orderData = this.scraper.parseOrder(this.sharedExclusions);
        if (orderData.totalOriginalCount === 0) {
          this.setStatusLog(`<span style="color:#f87171;">${escapeHtml(this.config.emptyOrderHint)}</span>`);
          return;
        }
        const bytes = buildOrderCalculationXlsx(orderData);
        const fileName = `${orderData.dateStr} ${this.config.xlsxSlug} calculation.xlsx`;
        this.triggerBrowserDownload(
          new Blob([bytes.buffer], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          }),
          fileName
        );
        this.setStatusLog(`<span style="color:#4ade80;">\u2713 Downloaded ${escapeHtml(fileName)}!</span>`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.setStatusLog(`<span style="color:#f87171;">Calculation export error: ${escapeHtml(msg)}</span>`);
      }
    }
    handleExportExclusionsJson() {
      try {
        const blob = new Blob([JSON.stringify(this.sharedExclusions, null, 2)], {
          type: "application/json;charset=utf-8"
        });
        this.triggerBrowserDownload(blob, "exclusions.json");
        this.setExclusionsStatus(`Exported ${this.sharedExclusions.length} rules to exclusions.json.`);
      } catch (err) {
        this.setExclusionsStatus(`Export failed: ${err instanceof Error ? err.message : String(err)}`, true);
      }
    }
    async handleImportExclusionsJson(file, inputEl) {
      try {
        const parsed = JSON.parse(await file.text());
        const cleanedImported = mergeUniqueExclusions(validateStringArray(parsed, "exclusions"));
        const modeEl = this.shadowRoot?.querySelector(
          `input[name='${this.config.idPrefix}-import-mode']:checked`
        );
        const mode = modeEl?.value === "merge" ? "merge" : "replace";
        if (mode === "merge") {
          const beforeCount = this.sharedExclusions.length;
          this.sharedExclusions = await this.storage.saveExclusions([
            ...this.sharedExclusions,
            ...cleanedImported
          ]);
          const added = this.sharedExclusions.length - beforeCount;
          this.setExclusionsStatus(`Merged ${added} new rule(s) (${this.sharedExclusions.length} total).`);
        } else {
          this.sharedExclusions = await this.storage.saveExclusions(cleanedImported);
          this.setExclusionsStatus(
            `Replaced exclusions with ${this.sharedExclusions.length} rule(s) from ${file.name}.`
          );
        }
        this.renderExclusionsList();
        this.updateOrderDetails();
      } catch (err) {
        this.setExclusionsStatus(`Import error: ${err instanceof Error ? err.message : String(err)}`, true);
      } finally {
        inputEl.value = "";
      }
    }
    async handleSelectFolder() {
      try {
        this.directoryHandle = await this.folderStore.pickAndSaveFolder(
          this.config.folderHandleKey,
          "readwrite"
        );
        const el = this.shadowRoot?.querySelector(`#${this.config.idPrefix}-folder-name`);
        if (el) el.textContent = `Folder: ${this.directoryHandle.name}`;
        this.setStatusLog(`<span style="color:#4ade80;">Selected folder: ${escapeHtml(this.directoryHandle.name)}</span>`);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        const msg = err instanceof Error ? err.message : "Failed to choose folder.";
        this.setStatusLog(`<span style="color:#f87171;">${escapeHtml(msg)}</span>`);
      }
    }
    async handleWriteFiles() {
      if (this.isWritingFiles) return;
      const writeBtn = this.shadowRoot?.querySelector(`#${this.config.idPrefix}-write-files`);
      this.isWritingFiles = true;
      if (writeBtn) {
        writeBtn.disabled = true;
        writeBtn.style.opacity = "0.6";
        writeBtn.style.cursor = "wait";
      }
      try {
        const orderData = this.scraper.parseOrder(this.sharedExclusions);
        if (orderData.totalOriginalCount === 0) {
          this.setStatusLog(`<span style="color:#f87171;">${escapeHtml(this.config.emptyOrderHint)}</span>`);
          return;
        }
        this.directoryHandle = await this.folderStore.ensureWritableHandle(
          this.config.folderHandleKey,
          this.directoryHandle
        );
        const folderNameEl = this.shadowRoot?.querySelector(`#${this.config.idPrefix}-folder-name`);
        if (folderNameEl) folderNameEl.textContent = `Folder: ${this.directoryHandle.name}`;
        this.setStatusLog("Writing HTML receipt...");
        const htmlContent = this.scraper.generateReceiptHtml(orderData);
        await this.folderStore.writeFile(this.directoryHandle, orderData.htmlFileName, htmlContent);
        const imageItems = orderData.categoryGroups.flatMap((group) => group.items).filter((item) => Boolean(item.imageUrl && item.imageFileName));
        let savedCount = 0;
        let failedCount = 0;
        const targetHandle = this.directoryHandle;
        await runWithConcurrency(
          imageItems,
          IMAGE_DOWNLOAD_CONCURRENCY,
          async (item) => {
            const blob = await this.imageFetcher.downloadImageBlob(item.imageUrl);
            await this.folderStore.writeFile(targetHandle, item.imageFileName, blob);
            return item.imageFileName;
          },
          (completed, total, outcome) => {
            if (outcome.status === "fulfilled") {
              savedCount++;
            } else {
              failedCount++;
              console.warn(`[${this.config.siteName} Saver] Image download failed:`, outcome.reason);
            }
            this.setStatusLog(`Saving images (${completed}/${total})...`);
          }
        );
        if (failedCount > 0 && savedCount === 0) {
          this.setStatusLog(
            `<span style="color:#f87171;">Saved ${escapeHtml(orderData.htmlFileName)}, but pictures failed to download.</span>`
          );
        } else if (failedCount > 0) {
          this.setStatusLog(
            `<span style="color:#f87171;">Saved ${escapeHtml(orderData.htmlFileName)} &amp; ${savedCount} pictures (${failedCount} failed).</span>`
          );
        } else {
          this.setStatusLog(
            `<span style="color:#4ade80;">\u2713 Saved ${escapeHtml(orderData.htmlFileName)} &amp; ${savedCount} food pictures!</span>`
          );
        }
      } catch (err) {
        if (!(err instanceof Error && err.name === "AbortError")) {
          const msg = err instanceof Error ? err.message : String(err);
          this.setStatusLog(`<span style="color:#f87171;">Error: ${escapeHtml(msg)}</span>`);
        }
      } finally {
        this.isWritingFiles = false;
        if (writeBtn) {
          writeBtn.disabled = false;
          writeBtn.style.opacity = "1";
          writeBtn.style.cursor = "pointer";
        }
      }
    }
    renderExclusionsList() {
      if (!this.shadowRoot) return;
      const id = this.config.idPrefix;
      const listEl = this.shadowRoot.querySelector(`#${id}-exclusions-list`);
      const countEl = this.shadowRoot.querySelector(`#${id}-exclusions-count`);
      if (countEl) countEl.textContent = String(this.sharedExclusions.length);
      if (!listEl) return;
      if (this.sharedExclusions.length === 0) {
        listEl.innerHTML = `<div style="font-size:11px; color:#94a3b8; font-style:italic; padding:8px 0; text-align:center;">No exclusion rules added yet.</div>`;
        return;
      }
      listEl.innerHTML = this.sharedExclusions.map((term, idx) => {
        if (this.editingExclusionIndex === idx) {
          return `
            <div style="background-color:#1e293b; border:1px solid #3b82f6; border-radius:6px; padding:8px 10px; display:flex; align-items:center; gap:6px;">
              <input data-edit-input="${idx}" type="text" value="${escapeHtml(term)}" style="flex:1; background:#0f172a; border:1px solid #475569; color:#f8fafc; padding:4px 8px; border-radius:4px; font-size:12px; font-family:monospace; outline:none;" />
              <button data-edit-save="${idx}" type="button" style="background:#16a34a; border:none; color:#ffffff; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:700; cursor:pointer;">Save</button>
              <button data-edit-cancel="${idx}" type="button" style="background:#334155; border:none; color:#cbd5e1; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer;">Cancel</button>
            </div>`;
        }
        const isConfirmingDelete = this.pendingDeleteExclusionIndex === idx;
        return `
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:6px; padding:8px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px;">
            <span style="font-size:12px; font-family:monospace; color:${this.config.theme.accentTextHex}; font-weight:600; word-break:break-all; flex:1;">
              ${escapeHtml(term)}
            </span>
            <div style="display:flex; align-items:center; gap:4px; flex-shrink:0;">
              <button data-edit-start="${idx}" type="button" title="Amend rule" style="background:#334155; border:1px solid #475569; color:#cbd5e1; padding:3px 7px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer; display:flex; align-items:center; gap:3px;">\u270F\uFE0F Amend</button>
              <button data-delete-term="${idx}" type="button" title="${isConfirmingDelete ? "Click again to confirm deletion" : "Delete rule"}" style="${isConfirmingDelete ? "background:#dc2626; border:1px solid #ef4444; color:#ffffff; padding:3px 7px; border-radius:4px; font-size:10px; font-weight:700; cursor:pointer;" : "background:none; border:none; color:#ef4444; padding:3px 5px; border-radius:4px; font-size:13px; cursor:pointer; line-height:1;"}">${isConfirmingDelete ? "Del?" : "\u{1F5D1}\uFE0F"}</button>
            </div>
          </div>`;
      }).join("");
      listEl.querySelectorAll("[data-edit-start]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.pendingDeleteExclusionIndex = null;
          this.editingExclusionIndex = Number(btn.dataset.editStart);
          this.renderExclusionsList();
          const editInput = listEl.querySelector(
            `[data-edit-input="${this.editingExclusionIndex}"]`
          );
          editInput?.focus();
          editInput?.select();
        });
      });
      listEl.querySelectorAll("[data-edit-cancel]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.editingExclusionIndex = null;
          this.renderExclusionsList();
        });
      });
      const saveEditedExclusion = (idx) => {
        const input = listEl.querySelector(`[data-edit-input="${idx}"]`);
        const nextVal = input?.value.trim() || "";
        if (nextVal) {
          const updated = [...this.sharedExclusions];
          updated[idx] = nextVal;
          this.editingExclusionIndex = null;
          void this.storage.saveExclusions(updated).then((saved) => {
            this.sharedExclusions = saved;
            this.renderExclusionsList();
            if (this.isOpen) this.updateOrderDetails();
          });
        }
      };
      listEl.querySelectorAll("[data-edit-save]").forEach((btn) => {
        btn.addEventListener("click", () => {
          saveEditedExclusion(Number(btn.dataset.editSave));
        });
      });
      listEl.querySelectorAll("[data-edit-input]").forEach((input) => {
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            saveEditedExclusion(Number(input.dataset.editInput));
          } else if (e.key === "Escape") {
            this.editingExclusionIndex = null;
            this.renderExclusionsList();
          }
        });
      });
      listEl.querySelectorAll("[data-delete-term]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.deleteTerm);
          if (this.pendingDeleteExclusionIndex !== idx) {
            this.pendingDeleteExclusionIndex = idx;
            this.renderExclusionsList();
            return;
          }
          const updated = this.sharedExclusions.filter((_t, i) => i !== idx);
          this.editingExclusionIndex = null;
          this.pendingDeleteExclusionIndex = null;
          void this.storage.saveExclusions(updated).then((saved) => {
            this.sharedExclusions = saved;
            this.renderExclusionsList();
            if (this.isOpen) this.updateOrderDetails();
          });
        });
      });
    }
    switchTab(tab) {
      this.currentTab = tab;
      if (!this.shadowRoot) return;
      const id = this.config.idPrefix;
      const accentFg = this.config.theme.accentForegroundHex ?? "#ffffff";
      const navWrite = this.shadowRoot.querySelector(`#${id}-nav-write`);
      const navExclude = this.shadowRoot.querySelector(`#${id}-nav-exclude`);
      const viewWrite = this.shadowRoot.querySelector(`#${id}-view-write`);
      const viewExclude = this.shadowRoot.querySelector(`#${id}-view-exclusions`);
      const isWrite = tab === "write";
      if (navWrite) {
        navWrite.style.backgroundColor = isWrite ? this.config.theme.accentHex : "#1e293b";
        navWrite.style.color = isWrite ? accentFg : "#94a3b8";
      }
      if (navExclude) {
        navExclude.style.backgroundColor = isWrite ? "#1e293b" : this.config.theme.accentHex;
        navExclude.style.color = isWrite ? "#94a3b8" : accentFg;
      }
      if (viewWrite) viewWrite.style.display = isWrite ? "flex" : "none";
      if (viewExclude) viewExclude.style.display = isWrite ? "none" : "flex";
    }
    updateOrderDetails() {
      if (!this.shadowRoot) return;
      const id = this.config.idPrefix;
      const titleEl = this.shadowRoot.querySelector(`#${id}-order-title`);
      const fileEl = this.shadowRoot.querySelector(`#${id}-order-file`);
      const totalEl = this.shadowRoot.querySelector(`#${id}-order-total`);
      const itemsEl = this.shadowRoot.querySelector(`#${id}-order-items`);
      if (!titleEl || !fileEl || !totalEl || !itemsEl) return;
      const orderData = this.scraper.parseOrder(this.sharedExclusions);
      const totalItems = orderData.categoryGroups.reduce((acc, g) => acc + g.items.length, 0);
      const excludedTag = orderData.totalExcludedCount > 0 ? ` <span style="color:#60a5fa;">(${orderData.totalExcludedCount} excluded)</span>` : "";
      if (titleEl.textContent !== orderData.rawDateText) titleEl.textContent = orderData.rawDateText;
      if (fileEl.textContent !== orderData.htmlFileName) fileEl.textContent = orderData.htmlFileName;
      if (totalEl.textContent !== orderData.totalCost) totalEl.textContent = orderData.totalCost;
      const itemsSummary = this.config.showCategoryCount ? `${totalItems} displayed${excludedTag} across ${orderData.categoryGroups.length} categories` : `${totalItems} displayed${excludedTag}`;
      if (itemsEl.innerHTML !== itemsSummary) itemsEl.innerHTML = itemsSummary;
    }
    updatePinnedUI() {
      if (!this.sidebarEl) return;
      const id = this.config.idPrefix;
      this.sidebarEl.style.width = `${this.width}px`;
      const resizer = this.shadowRoot?.querySelector(`#${id}-resizer`);
      if (this.position === "left") {
        this.sidebarEl.style.left = "0";
        this.sidebarEl.style.right = "auto";
        this.sidebarEl.style.borderRight = "1px solid #334155";
        this.sidebarEl.style.borderLeft = "none";
        if (resizer) {
          resizer.style.left = "auto";
          resizer.style.right = "-4px";
        }
      } else {
        this.sidebarEl.style.right = "0";
        this.sidebarEl.style.left = "auto";
        this.sidebarEl.style.borderLeft = "1px solid #334155";
        this.sidebarEl.style.borderRight = "none";
        if (resizer) {
          resizer.style.right = "auto";
          resizer.style.left = "-4px";
        }
      }
      this.sidebarEl.style.transform = this.isOpen ? "translateX(0)" : this.position === "left" ? "translateX(-150%)" : "translateX(150%)";
      const pinSvg = this.shadowRoot?.querySelector(`#${id}-pin-svg`);
      if (pinSvg) {
        pinSvg.style.color = this.isPinned ? this.config.theme.accentTextHex : "#94a3b8";
        pinSvg.style.transform = this.isPinned ? "rotate(45deg)" : "none";
        pinSvg.setAttribute("fill", this.isPinned ? this.config.theme.badgeBgRgba : "none");
      }
      const posSvg = this.shadowRoot?.querySelector(`#${id}-position-svg`);
      if (posSvg) {
        posSvg.innerHTML = this.position === "left" ? '<path d="M5 12h14"/><path d="m13 18 6-6-6-6"/>' : '<path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>';
      }
      let layoutStyle = document.getElementById(this.config.layoutStyleId);
      if (!layoutStyle) {
        layoutStyle = document.createElement("style");
        layoutStyle.id = this.config.layoutStyleId;
        document.head.appendChild(layoutStyle);
      }
      if (this.isOpen && this.isPinned) {
        const marginProp = this.position === "left" ? "margin-left" : "margin-right";
        layoutStyle.textContent = `html { width: calc(100% - ${this.width}px) !important; ${marginProp}: ${this.width}px !important; transition: width 0.3s, margin 0.3s; }body { width: 100% !important; min-width: 0 !important; }body > div { max-width: 100% !important; }`;
      } else {
        layoutStyle.textContent = "html { width: 100% !important; margin-left: 0px !important; margin-right: 0px !important; transition: width 0.3s, margin 0.3s; }";
      }
    }
    togglePanel(force) {
      this.isOpen = typeof force === "boolean" ? force : !this.isOpen;
      if (this.sidebarEl) {
        this.updatePinnedUI();
        if (this.isOpen) this.updateOrderDetails();
      }
    }
    dispose() {
      if (this.pollTimerId !== null) {
        window.clearInterval(this.pollTimerId);
        this.pollTimerId = null;
      }
      this.domObserver?.disconnect();
      this.domObserver = null;
      this.unsubscribeStorage?.();
      this.unsubscribeStorage = null;
      this.unsubscribeMessages?.();
      this.unsubscribeMessages = null;
      document.removeEventListener("mousemove", this.handleMouseMove);
      document.removeEventListener("mouseup", this.handleMouseUp);
      this.shadowHost?.remove();
      this.shadowHost = null;
      this.shadowRoot = null;
      this.sidebarEl = null;
      document.getElementById(this.config.layoutStyleId)?.remove();
      this.messageBus.dispose();
      this.storage.dispose();
      this.folderStore.dispose();
    }
  };
  function mountGrocerySidebar(config, scraper) {
    const win = window;
    if (win[config.windowGuardKey]) {
      return null;
    }
    win[config.windowGuardKey] = true;
    const chromeApi = getChromeApi();
    const messageBus = new ChromeMessageBus(chromeApi);
    const storage = new ChromeStorageRepository(chromeApi);
    const folderStore = new IndexedDbFolderStore();
    const imageFetcher = new ExtensionImageFetcher(config.origin, messageBus);
    const controller = new GrocerySidebarController(
      config,
      scraper,
      storage,
      folderStore,
      imageFetcher,
      messageBus
    );
    controller.start();
    const handlePageHide = (event) => {
      if (event.persisted) return;
      window.removeEventListener("pagehide", handlePageHide);
      controller.dispose();
    };
    window.addEventListener("pagehide", handlePageHide);
    return controller;
  }

  // extension-src/grocery/dateParser.ts
  var MONTH_INDEX_MAP = {
    january: 0,
    jan: 0,
    february: 1,
    feb: 1,
    march: 2,
    mar: 2,
    april: 3,
    apr: 3,
    may: 4,
    june: 5,
    jun: 5,
    july: 6,
    jul: 6,
    august: 7,
    aug: 7,
    september: 8,
    sep: 8,
    sept: 8,
    october: 9,
    oct: 9,
    november: 10,
    nov: 10,
    december: 11,
    dec: 11
  };
  var SHORT_MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec"
  ];
  var DATE_DETECTOR_REGEX = /\b(today|tomorrow|yesterday)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,}|\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b/i;
  function toProperCase(str) {
    if (!str) return "";
    return str.replace(/\b([A-Z])([A-Z]+)\b/g, (_m, first, rest) => first + rest.toLowerCase()).replace(/(\d+)(AM|PM)/gi, (_m, digits, ap) => `${digits}${ap.toLowerCase()}`);
  }
  function formatDateDisplay(dateObj = /* @__PURE__ */ new Date()) {
    return `${dateObj.getDate()} ${SHORT_MONTHS[dateObj.getMonth()]} ${dateObj.getFullYear()}`;
  }
  function formatDateYYYYMMDD(dateObj = /* @__PURE__ */ new Date()) {
    const year = String(dateObj.getFullYear());
    const month = String(dateObj.getMonth() + 1).padStart(2, "0");
    const day = String(dateObj.getDate()).padStart(2, "0");
    return `${year}${month}${day}`;
  }
  function normalizeDateText(text) {
    if (!text) return "";
    return text.replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, "$1").replace(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g, (match, dd, mm, yyyy) => {
      const mIdx = parseInt(mm, 10) - 1;
      return mIdx >= 0 && mIdx <= 11 ? `${parseInt(dd, 10)} ${SHORT_MONTHS[mIdx]} ${yyyy}` : match;
    }).replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (match, yyyy, mm, dd) => {
      const mIdx = parseInt(mm, 10) - 1;
      return mIdx >= 0 && mIdx <= 11 ? `${parseInt(dd, 10)} ${SHORT_MONTHS[mIdx]} ${yyyy}` : match;
    });
  }
  function resolveRelativeDateTerms(text, referenceDate = /* @__PURE__ */ new Date()) {
    if (!text) return "";
    const normalized = normalizeDateText(text);
    if (!/\b(today|tomorrow|yesterday)\b/i.test(normalized)) {
      return normalized;
    }
    const hasExplicitDate = /\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(
      normalized
    );
    if (hasExplicitDate) {
      return normalized.replace(/\b(today|tomorrow|yesterday)\b[\s,:-]*/gi, "").trim();
    }
    return normalized.replace(/\b(today|tomorrow|yesterday)\b[\s,:]*/gi, (_match, keyword) => {
      const target = new Date(referenceDate.getTime());
      const lower = keyword.toLowerCase();
      if (lower === "tomorrow") target.setDate(target.getDate() + 1);
      else if (lower === "yesterday") target.setDate(target.getDate() - 1);
      return `${formatDateDisplay(target)} `;
    }).replace(/\s{2,}/g, " ").trim();
  }
  function inferYearForMonthAndDay(day, monthIndex, referenceDate = /* @__PURE__ */ new Date()) {
    const curYear = referenceDate.getFullYear();
    const candidates = [curYear, curYear - 1, curYear + 1];
    let bestYear = curYear;
    let smallestDiff = Number.POSITIVE_INFINITY;
    for (const year of candidates) {
      const diff = Math.abs(referenceDate.getTime() - new Date(year, monthIndex, day).getTime());
      if (diff < smallestDiff) {
        smallestDiff = diff;
        bestYear = year;
      }
    }
    return bestYear;
  }
  function formatDeliveryTitleWithYear(rawSource, referenceDate = /* @__PURE__ */ new Date()) {
    const source = rawSource || formatDateDisplay(referenceDate);
    let clean = source.replace(/^order reserved for/i, "").replace(/^delivery reserved for/i, "").replace(/^order for/i, "").replace(/^delivery for/i, "").trim();
    clean = toProperCase(resolveRelativeDateTerms(clean, referenceDate));
    const match = clean.match(/^(?:([A-Za-z]+),?\s+)?(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?(.*)/);
    if (match) {
      const dayOfWeek = match[1] ? toProperCase(match[1]) : "";
      const dayNum = match[2];
      const monthName = toProperCase(match[3]);
      let year = match[4];
      const timeSlot = match[5] ? toProperCase(match[5].trim()) : "";
      if (!year) {
        const monthIndex = MONTH_INDEX_MAP[monthName.toLowerCase()] ?? referenceDate.getMonth();
        year = String(inferYearForMonthAndDay(parseInt(dayNum, 10), monthIndex, referenceDate));
      }
      const datePart = [dayOfWeek, dayNum, monthName, year].filter(Boolean).join(" ");
      return `Delivery for ${timeSlot ? `${datePart} ${timeSlot}` : datePart}`;
    }
    if (!clean.toLowerCase().startsWith("delivery for")) {
      clean = `Delivery for ${clean}`;
    }
    return toProperCase(clean);
  }
  function extractDateStr(rawDateText, referenceDate = /* @__PURE__ */ new Date()) {
    if (!rawDateText) return formatDateYYYYMMDD(referenceDate);
    const resolved = resolveRelativeDateTerms(rawDateText, referenceDate);
    const match = resolved.match(/(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/i);
    if (match) {
      const monthIndex = MONTH_INDEX_MAP[match[2].toLowerCase()];
      if (monthIndex !== void 0) {
        const day = parseInt(match[1], 10);
        const dayStr = String(day).padStart(2, "0");
        const monthStr = String(monthIndex + 1).padStart(2, "0");
        const year = match[3] || String(inferYearForMonthAndDay(day, monthIndex, referenceDate));
        return `${year}${monthStr}${dayStr}`;
      }
    }
    return formatDateYYYYMMDD(referenceDate);
  }

  // extension-src/grocery/receiptHtml.ts
  function generateWaitroseReceiptHtml(order) {
    const categoriesHtml = order.categoryGroups.map((group) => {
      const itemsHtml = group.items.map((item) => {
        const itemHref = item.productUrl ? escapeHtml(item.productUrl) : "#";
        const targetAttr = item.productUrl ? 'target="_blank" rel="noopener noreferrer"' : "";
        return `
        <a href="${itemHref}" ${targetAttr} class="product-item">
          <div class="product-img-box">
            <img src="${escapeHtml(item.imageFileName)}" alt="${escapeHtml(item.name)}" loading="lazy" />
          </div>
          <div class="product-details">
            <div class="product-title">${escapeHtml(item.name)}</div>
            <div class="product-size">${escapeHtml(item.size)}</div>
          </div>
          <div class="product-qty">Qty: ${escapeHtml(item.quantity)}</div>
          <div class="product-price">${escapeHtml(item.price)}</div>
        </a>`;
      }).join("\n");
      return `
        <section class="category-section">
          <h2 class="category-header">${escapeHtml(group.categoryName)}</h2>
          <div class="product-list">
            ${itemsHtml}
          </div>
        </section>`;
    }).join("\n");
    return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(order.rawDateText)} | Waitrose &amp; Partners</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: "Gill Sans", "Gill Sans MT", Arial, sans-serif; background: #ffffff; color: #333333; line-height: 1.5; padding: 40px 20px; }
    .container { max-width: 800px; margin: 0 auto; background: #ffffff; }
    header.order-header { text-align: center; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 1px solid #e0e0e0; }
    .order-title { font-size: 22px; font-weight: 500; color: #111111; margin-bottom: 8px; }
    .status-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; color: #168a43; }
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
      <h1 class="order-title">${escapeHtml(order.rawDateText)}</h1>
      <div class="status-badge"><span>\u2713 ${escapeHtml(order.status)}</span></div>
    </header>
    ${categoriesHtml}
    <div class="cost-totals">
      <div class="totals-table">
        <div class="totals-row grand-total">
          <span>Total:</span>
          <span>${escapeHtml(order.totalCost)}</span>
        </div>
      </div>
    </div>
    <footer>
      <p>Copyright &copy; 2026 Waitrose &amp; Partners. Saved via Cronometer Shortcode Extension.</p>
    </footer>
  </div>
</body>
</html>`;
  }

  // extension-src/grocery/waitroseScraper.ts
  var WAITROSE_ORIGIN = "https://www.waitrose.com";
  var WaitroseOrderScraper = class {
    extractItemsFromPods(pods) {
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
        const pdpAnchor = pod.querySelector(
          "a[data-testid='link-pdp'], [data-testid='link-pdp'], a[href*='/ecom/products/'], a[href*='/products/']"
        );
        let rawProductUrl = pdpAnchor?.getAttribute("href") || "";
        if (!rawProductUrl && nameEl && nameEl.tagName === "A") {
          rawProductUrl = nameEl.getAttribute("href") || "";
        }
        if (!rawProductUrl) {
          rawProductUrl = pod.querySelector("a[href]")?.getAttribute("href") || "";
        }
        const productUrl = normalizeOriginUrl(rawProductUrl, WAITROSE_ORIGIN);
        let name = nameEl?.textContent?.trim() || "";
        if (!name && imgEl?.alt) name = imgEl.alt.trim();
        if (!name) name = `Product ${idx + 1}`;
        const size = sizeEl?.textContent?.trim() || "";
        const quantity = qtyEl?.textContent?.trim().replace(/^Qty:\s*/i, "") || "1";
        const price = costEl?.textContent?.trim() || "\xA30.00";
        let rawImgUrl = imgEl?.currentSrc || imgEl?.src || imgEl?.getAttribute("src") || imgEl?.getAttribute("data-src") || "";
        if (!rawImgUrl && imgEl?.srcset) {
          rawImgUrl = imgEl.srcset.split(",")[0].trim().split(" ")[0];
        }
        const imageUrl = normalizeOriginUrl(rawImgUrl, WAITROSE_ORIGIN);
        let derivedName = "";
        if (imageUrl) {
          try {
            const parts = new URL(imageUrl).pathname.split("/").filter(Boolean);
            derivedName = parts.length > 0 ? parts[parts.length - 1].split("?")[0] : "";
          } catch {
            const parts = imageUrl.split("/");
            derivedName = (parts[parts.length - 1] || "").split("?")[0];
          }
        }
        if (!derivedName || !derivedName.includes(".")) {
          const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 30);
          derivedName = `${slug || `food_item_${idx + 1}`}.jpg`;
        }
        items.push({
          name,
          size,
          quantity,
          price,
          imageUrl,
          imageFileName: sanitizeFileName(derivedName, `food_item_${idx + 1}.jpg`),
          productUrl
        });
      });
      return items;
    }
    parseOrder(exclusions) {
      const headingEl = document.querySelector(".title___m0p9r h1") || document.querySelector("h1.screenHeading___ZrRxs") || document.querySelector("main h1, h1");
      const rawHeadingText = headingEl?.textContent?.trim() || "";
      const delTimeEl = document.querySelector("[data-testid='order-details-date-time']") || document.querySelector("[data-testid='slot-date-and-time']") || document.querySelector("[data-testid*='date-time']") || document.querySelector("[data-testid*='slot']");
      let deliveryDateTimeRaw = delTimeEl?.textContent?.trim() || "";
      if (!DATE_DETECTOR_REGEX.test(deliveryDateTimeRaw) && !DATE_DETECTOR_REGEX.test(rawHeadingText)) {
        const candidates = document.querySelectorAll(
          "[data-testid*='delivery'], [data-testid*='date'], time, main h2, main p, dl dd"
        );
        for (const el of Array.from(candidates)) {
          const txt = el.textContent?.trim() || "";
          if (txt && txt.length < 120 && DATE_DETECTOR_REGEX.test(txt)) {
            deliveryDateTimeRaw = txt;
            break;
          }
        }
      }
      const hasDateInSlot = DATE_DETECTOR_REGEX.test(deliveryDateTimeRaw);
      const hasDateInHeading = DATE_DETECTOR_REGEX.test(rawHeadingText);
      if (deliveryDateTimeRaw && !hasDateInSlot && hasDateInHeading) {
        const cleanHeadingDate = rawHeadingText.replace(/^order reserved for/i, "").replace(/^delivery reserved for/i, "").replace(/^order for/i, "").replace(/^delivery for/i, "").trim();
        deliveryDateTimeRaw = `${cleanHeadingDate} ${deliveryDateTimeRaw}`.trim();
      }
      const sourceDate = deliveryDateTimeRaw || rawHeadingText || formatDateDisplay(/* @__PURE__ */ new Date());
      const formattedDeliveryTitle = formatDeliveryTitleWithYear(sourceDate);
      const dateStr = extractDateStr(formattedDeliveryTitle);
      const htmlFileName = `${dateStr} groceries w.html`;
      const orderNumEl = document.querySelector(
        "[data-testid*='order-card-id'], dl div dd, .orderDetails___lZoCx dd"
      );
      const orderNumber = orderNumEl?.textContent?.match(/\d{8,12}/)?.[0] || "";
      const statusEl = document.querySelector(
        ".orderStatusLabel___MigM2, [data-testid='pending-order-status']"
      );
      const status = toProperCase(statusEl?.textContent?.trim() || "Completed");
      const groupedSections = Array.from(
        document.querySelectorAll(
          "[data-test='grouped-section'], section[data-testid*='group'], .groupedSection___2Z4mQ"
        )
      );
      const rawCategoryGroups = [];
      if (groupedSections.length > 0) {
        for (const sec of groupedSections) {
          const titleEl = sec.querySelector("[data-testid='product-group-title'], h2, h3");
          const categoryName = titleEl?.textContent?.trim() || "Groceries";
          const pods = Array.from(
            sec.querySelectorAll(
              "[data-testid='ordered-product-pod'], .orderedProductPod___oTrRh, [data-testid*='product-pod']"
            )
          );
          const items = this.extractItemsFromPods(pods);
          if (items.length > 0) {
            rawCategoryGroups.push({ categoryName, items });
          }
        }
      }
      if (rawCategoryGroups.length === 0) {
        let directPods = Array.from(
          document.querySelectorAll(
            "[data-testid='ordered-product-pod'], .orderedProductPod___oTrRh, [data-testid*='product-pod']"
          )
        );
        if (directPods.length === 0) {
          const pdpLinks = Array.from(document.querySelectorAll("a[data-testid='link-pdp']"));
          directPods = pdpLinks.map((link) => link.closest("li, div[class*='pod'], div[class*='item'], div[class*='row']") || link.parentElement).filter((el) => Boolean(el));
        }
        if (directPods.length > 0) {
          const items = this.extractItemsFromPods(directPods);
          if (items.length > 0) {
            rawCategoryGroups.push({ categoryName: "Ordered Groceries", items });
          }
        }
      }
      let totalOriginalCount = 0;
      let totalExcludedCount = 0;
      const categoryGroups = [];
      const excludedItems = [];
      for (const group of rawCategoryGroups) {
        totalOriginalCount += group.items.length;
        const validItems = [];
        for (const item of group.items) {
          if (isTermExcluded(item.name, exclusions)) {
            totalExcludedCount++;
            excludedItems.push({ category: group.categoryName, ...item });
          } else {
            validItems.push(item);
          }
        }
        if (validItems.length > 0) {
          categoryGroups.push({ categoryName: group.categoryName, items: validItems });
        }
      }
      const allRemainingItems = categoryGroups.flatMap((g) => g.items);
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
    generateReceiptHtml(order) {
      return generateWaitroseReceiptHtml(order);
    }
  };

  // extension-src/grocery/waitroseEntry.ts
  var WAITROSE_CONFIG = {
    idPrefix: "wtr",
    siteName: "Waitrose",
    origin: "https://www.waitrose.com",
    windowGuardKey: "hasWaitroseOrderSaverInjected",
    hostElementId: "wtr-order-saver-host",
    layoutStyleId: "wtr-order-layout-style",
    folderHandleKey: "waitrose_folder_handle",
    storagePrefix: "wtr",
    toggleAction: "toggle_waitrose_panel",
    launcherIcon: "\u{1F6D2}",
    panelTitle: "Waitrose Order Writer",
    orderDetectedHeading: "Current Order Detected",
    dateFieldLabel: "Title",
    showCategoryCount: true,
    emptyOrderHint: "No Waitrose order items detected on this page yet. Open a Waitrose order details page and try again.",
    xlsxSlug: "waitrose",
    theme: {
      toggleBgHex: "#5a802b",
      toggleHoverHex: "#4a6d21",
      accentHex: "#84cc16",
      accentHoverHex: "#65a30d",
      accentTextHex: "#84cc16",
      accentForegroundHex: "#0f172a",
      badgeBgRgba: "rgba(22, 101, 52, 0.2)",
      badgeBorderRgba: "rgba(34, 197, 94, 0.3)",
      badgeTextHex: "#4ade80"
    }
  };
  mountGrocerySidebar(WAITROSE_CONFIG, new WaitroseOrderScraper());
})();
