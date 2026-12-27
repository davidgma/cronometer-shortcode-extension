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
  function getShowSaveFilePicker() {
    const win = globalThis;
    return typeof win.showSaveFilePicker === "function" ? win.showSaveFilePicker.bind(win) : null;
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
  var H2BridgeError = class extends Error {
    constructor(message, details = {}) {
      super(message);
      this.name = "H2BridgeError";
      this.reasonCode = details.reasonCode ?? null;
      this.supportedVersions = details.supportedVersions;
      this.currentRevision = details.currentRevision;
      this.exists = details.exists;
      this.modifiedMs = details.modifiedMs;
      this.sizeBytes = details.sizeBytes;
      this.maxPayloadBytes = details.maxPayloadBytes;
    }
  };
  function isContextInvalidatedMessage(message) {
    return /extension context invalidated|receiving end does not exist/i.test(message);
  }

  // extension-src/shared/validation.ts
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
  function validateStringMap(raw, label) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new ValidationError(`${label} must be a JSON object.`, label);
    }
    const result = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v !== "string") {
        throw new ValidationError(`${label}["${k}"] must be a string.`, label);
      }
      result[k] = v;
    }
    return result;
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
    openDb() {
      return new Promise((resolve, reject) => {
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
        request.onsuccess = (event) => resolve(event.target.result);
        request.onerror = (event) => reject(
          new StorageError(
            "Failed to open IndexedDB handle store.",
            "openDb",
            event.target.error
          )
        );
      });
    }
    /** Opens the original v1.3.0 CronometerSummaryFolderDB so existing saved folders stay intact. */
    openLegacySummaryDb() {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(LEGACY_SUMMARY_DB, 1);
        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(HANDLES_STORE)) {
            db.createObjectStore(HANDLES_STORE);
          }
        };
        request.onsuccess = (event) => resolve(event.target.result);
        request.onerror = (event) => reject(event.target.error);
      });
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
  };

  // extension-src/infrastructure/foodNutrientCache.ts
  var DB_NAME2 = "CronometerFoodNutrientCacheDB";
  var DB_VERSION2 = 1;
  var STORE_NAME = "foods";
  function normalizeCachedProfile(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw;
    const foodId = typeof obj.foodId === "number" ? Math.trunc(obj.foodId) : NaN;
    if (!Number.isInteger(foodId) || foodId <= 0) return null;
    const name = typeof obj.name === "string" ? obj.name : "";
    const cachedAt = typeof obj.cachedAt === "number" && Number.isFinite(obj.cachedAt) ? obj.cachedAt : Date.now();
    const rawNutrients = obj.nutrients;
    if (!rawNutrients || typeof rawNutrients !== "object" || Array.isArray(rawNutrients)) {
      return null;
    }
    const nutrients = {};
    for (const [k, v] of Object.entries(rawNutrients)) {
      const id = Number(k);
      if (Number.isInteger(id) && typeof v === "number" && Number.isFinite(v)) {
        nutrients[id] = v;
      }
    }
    return { foodId, name, nutrients, cachedAt };
  }
  var IndexedDbFoodNutrientCache = class {
    constructor() {
      this.memoryCache = /* @__PURE__ */ new Map();
      this.dbPromise = null;
      this.dbInstance = null;
      this.disposed = false;
    }
    async openDb() {
      if (this.disposed) return null;
      if (typeof indexedDB === "undefined") return null;
      if (this.dbInstance) return this.dbInstance;
      if (this.dbPromise) return this.dbPromise;
      this.dbPromise = new Promise((resolve) => {
        try {
          const request = indexedDB.open(DB_NAME2, DB_VERSION2);
          request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: "foodId" });
            }
          };
          request.onsuccess = (event) => {
            const db = event.target.result;
            if (this.disposed) {
              db.close();
              resolve(null);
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
            console.warn(
              "[FoodNutrientCache] Could not open IndexedDB; using in-memory cache:",
              event.target.error
            );
            this.dbPromise = null;
            resolve(null);
          };
        } catch (err) {
          console.warn("[FoodNutrientCache] IndexedDB unavailable; using in-memory cache:", err);
          this.dbPromise = null;
          resolve(null);
        }
      });
      return this.dbPromise;
    }
    async getMany(foodIds) {
      const result = /* @__PURE__ */ new Map();
      const missingFromMemory = [];
      for (const rawId of foodIds) {
        const foodId = Math.trunc(rawId);
        if (!Number.isInteger(foodId) || foodId <= 0 || result.has(foodId)) continue;
        const inMem = this.memoryCache.get(foodId);
        if (inMem) {
          result.set(foodId, inMem);
        } else {
          missingFromMemory.push(foodId);
        }
      }
      if (missingFromMemory.length === 0) {
        return result;
      }
      const db = await this.openDb();
      if (!db) {
        return result;
      }
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          for (const foodId of missingFromMemory) {
            const req = store.get(foodId);
            req.onsuccess = () => {
              const normalized = normalizeCachedProfile(req.result);
              if (normalized) {
                this.memoryCache.set(normalized.foodId, normalized);
                result.set(normalized.foodId, normalized);
              }
            };
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
      return result;
    }
    async putMany(profiles) {
      if (this.disposed || profiles.length === 0) return;
      const valid = [];
      for (const raw of profiles) {
        const normalized = normalizeCachedProfile(raw);
        if (normalized) {
          this.memoryCache.set(normalized.foodId, normalized);
          valid.push(normalized);
        }
      }
      if (valid.length === 0) return;
      const db = await this.openDb();
      if (!db) return;
      await new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          for (const profile of valid) {
            store.put(profile);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(new StorageError("Failed to write food nutrient profiles.", "putMany", tx.error));
          tx.onabort = () => reject(new StorageError("Food nutrient cache write aborted.", "putMany", tx.error));
        } catch (err) {
          reject(new StorageError("Failed to persist food nutrient cache.", "putMany", err));
        }
      }).catch((err) => {
        console.warn("[FoodNutrientCache] Persist warning:", err);
      });
    }
    async count() {
      const db = await this.openDb();
      if (!db) {
        return this.memoryCache.size;
      }
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const req = tx.objectStore(STORE_NAME).count();
          req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : this.memoryCache.size);
          req.onerror = () => resolve(this.memoryCache.size);
        } catch {
          resolve(this.memoryCache.size);
        }
      });
    }
    async clear() {
      const existingCount = await this.count();
      this.memoryCache.clear();
      const db = await this.openDb();
      if (!db) {
        return existingCount;
      }
      await new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const req = tx.objectStore(STORE_NAME).clear();
          req.onsuccess = () => resolve();
          req.onerror = () => reject(new StorageError("Failed to clear food nutrient cache.", "clear", req.error));
        } catch (err) {
          reject(new StorageError("Failed to clear food nutrient cache.", "clear", err));
        }
      });
      return existingCount;
    }
    dispose() {
      this.disposed = true;
      this.memoryCache.clear();
      if (this.dbInstance) {
        this.dbInstance.close();
        this.dbInstance = null;
      }
      this.dbPromise = null;
    }
  };

  // extension-src/shared/version.ts
  var APP_NAME = "Cronometer Shortcode Extension";
  var APP_VERSION = "1.343";
  var APP_AUTHOR = "David Ma";
  var APP_COPYRIGHT_YEAR = "2026";
  var APP_LICENSE_SPDX = "GPL-3.0-or-later";
  var APP_LICENSE_SUMMARY = `${APP_LICENSE_SPDX} \xB7 \xA9 ${APP_COPYRIGHT_YEAR} ${APP_AUTHOR}`;
  var CONFIG_EXPORT_BASE_NAME = "cronometer-shortcodes-config";
  var TARGET_DIRECTORY = "cronometer-helper";
  var DEPLOY_SCRIPT_VERSION = "1.001";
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
  function formatConfigExportFileName(date = /* @__PURE__ */ new Date()) {
    const pad22 = (n) => String(n).padStart(2, "0");
    const yyyy = String(date.getFullYear());
    const mm = pad22(date.getMonth() + 1);
    const dd = pad22(date.getDate());
    const hh = pad22(date.getHours());
    const min = pad22(date.getMinutes());
    return `${CONFIG_EXPORT_BASE_NAME} ${yyyy}${mm}${dd} ${hh}${min}.json`;
  }
  function getDeployScriptFileName(targetDirectory = TARGET_DIRECTORY, scriptVersion = DEPLOY_SCRIPT_VERSION) {
    toManifestVersion(scriptVersion);
    return `deploy-${targetDirectory}_v${scriptVersion}.sh`;
  }
  var MANIFEST_VERSION = toManifestVersion(APP_VERSION);
  var DEPLOY_SCRIPT_FILE_NAME = getDeployScriptFileName();

  // extension-src/infrastructure/h2BridgeClient.ts
  var DEFAULT_CLOUD_PREFS_PATH = "CronometerHelper/preferences.json";
  var GOOGLE_SHEET_MIME_TYPE = "application/vnd.google-apps.spreadsheet";
  var GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES = [
    "application/vnd.google-apps.spreadsheet",
    "application/vnd.google-apps.document",
    "application/vnd.google-apps.presentation",
    "application/vnd.google-apps.drawing"
  ];
  var XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  var GOOGLE_DRIVE_CONVERTIBLE_MIME_SET = new Set(GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES);
  var CLOUD_DRIVE_LABELS = {
    pcloud: "pCloud",
    gdrive: "Google Drive",
    dropbox: "Dropbox"
  };
  function isCloudDriveProvider(value) {
    return value === "pcloud" || value === "gdrive" || value === "dropbox";
  }
  function formatCloudDriveLabel(provider) {
    return CLOUD_DRIVE_LABELS[provider];
  }
  function uint8ToBase64(bytes) {
    const chunkSize = 32768;
    const parts = [];
    for (let i = 0; i < bytes.byteLength; i += chunkSize) {
      const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
      let chunk = "";
      for (let j = 0; j < slice.length; j += 1) {
        chunk += String.fromCharCode(slice[j]);
      }
      parts.push(chunk);
    }
    return btoa(parts.join(""));
  }
  function isValidGoogleDriveFolderId(value) {
    if (typeof value !== "string") return false;
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (trimmed === "root") return true;
    return /^[A-Za-z0-9_-]{4,128}$/.test(trimmed);
  }
  function buildGoogleSheetsCreateUrl(folderId) {
    const trimmed = typeof folderId === "string" ? folderId.trim() : "";
    if (trimmed && trimmed !== "root" && isValidGoogleDriveFolderId(trimmed)) {
      return `https://docs.google.com/spreadsheets/create?usp=drive_web&folder=${encodeURIComponent(trimmed)}`;
    }
    return "https://sheets.new";
  }
  function resolveCloudDriveEnabledState(availableCloudDrives, storedExplicitPreference) {
    if (availableCloudDrives.length === 0) {
      return { canUseCloudDrive: false, effectiveUseCloudDrive: false };
    }
    if (storedExplicitPreference === null || storedExplicitPreference === void 0) {
      return { canUseCloudDrive: true, effectiveUseCloudDrive: true };
    }
    return { canUseCloudDrive: true, effectiveUseCloudDrive: Boolean(storedExplicitPreference) };
  }
  function normalizeCloudRelativePath(rawPath) {
    const normalized = String(rawPath ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    if (!normalized) {
      throw new ValidationError("Cloud file path must not be empty.", "relativePath");
    }
    const segments = normalized.split("/");
    for (const segment of segments) {
      if (!segment || segment === "." || segment === "..") {
        throw new ValidationError(
          `Invalid cloud path "${rawPath}": path traversal and empty segments are not allowed.`,
          "relativePath"
        );
      }
    }
    if (segments.length > 1 && segments[0].toLowerCase().includes("crypto")) {
      throw new ValidationError(
        'Root-level cloud folders containing "crypto" are blocked by Clockie H2 Bridge.',
        "relativePath"
      );
    }
    return segments.join("/");
  }
  function extractParentFolderPath(normalizedRelativePath) {
    const idx = normalizedRelativePath.lastIndexOf("/");
    return idx > 0 ? normalizedRelativePath.slice(0, idx) : "";
  }
  function normalizeCloudFolderPath(rawPath) {
    const trimmed = String(rawPath ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    if (!trimmed) return "";
    return normalizeCloudRelativePath(trimmed);
  }
  function joinCloudPath(folderPath, itemName) {
    const cleanName = String(itemName ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    if (!cleanName || cleanName.includes("/")) {
      throw new ValidationError("Item name must be a single valid name without slashes.", "itemName");
    }
    const cleanFolder = normalizeCloudFolderPath(folderPath);
    return normalizeCloudRelativePath(cleanFolder ? `${cleanFolder}/${cleanName}` : cleanName);
  }
  function splitCloudFilePath(fullPath, fallbackFileName = "preferences.json") {
    const trimmed = String(fullPath ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    if (!trimmed) {
      return { folderPath: "", fileName: fallbackFileName };
    }
    const idx = trimmed.lastIndexOf("/");
    if (idx < 0) {
      return { folderPath: "", fileName: trimmed };
    }
    return {
      folderPath: trimmed.slice(0, idx),
      fileName: trimmed.slice(idx + 1) || fallbackFileName
    };
  }
  function ensureJsonFileName(rawName) {
    const clean = String(rawName ?? "").trim();
    if (!clean) {
      throw new ValidationError("File name must not be empty.", "fileName");
    }
    if (clean.includes("/") || clean.includes("\\")) {
      throw new ValidationError("File name must not contain folder separators.", "fileName");
    }
    return clean.toLowerCase().endsWith(".json") ? clean : `${clean}.json`;
  }
  function createDisconnectedH2Status(extensionOrigin = null, reasonCode = "UNREACHABLE", error = null, supportedVersions) {
    return {
      connected: false,
      checking: false,
      reasonCode,
      error,
      extensionOrigin,
      negotiatedVersion: null,
      supportedVersions,
      accessMode: null,
      drives: {},
      connectedCloudDrives: [],
      capabilities: {}
    };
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
              reject(new StorageError(errMsg, "remove"));
              return;
            }
            resolve();
          });
        } catch (err) {
          reject(new StorageError(err instanceof Error ? err.message : String(err), "remove", err));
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

  // extension-src/cronometer/calendarPanel.ts
  var MONTH_NAMES = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December"
  ];
  var SHORT_WEEKDAYS_SUN_FIRST = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var WEEKDAY_HEADERS_2 = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  var WEEKDAY_HEADERS_1 = ["M", "T", "W", "T", "F", "S", "S"];
  var MS_PER_UTC_DAY = 864e5;
  var CALENDAR_STYLE_ID = "cronometer-sc-calendar-style";
  function fromLocalJsDate(d = /* @__PURE__ */ new Date()) {
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate()
    };
  }
  function toIsoDateKey(d) {
    const yyyy = String(d.year).padStart(4, "0");
    const mm = String(d.month).padStart(2, "0");
    const dd = String(d.day).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  function parseIsoDateKey(iso) {
    const match = String(iso ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = Number.parseInt(match[1], 10);
    const month = Number.parseInt(match[2], 10);
    const day = Number.parseInt(match[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
      return null;
    }
    return { year, month, day };
  }
  function toUtcDayNumber(d) {
    return Math.floor(Date.UTC(d.year, d.month - 1, d.day) / MS_PER_UTC_DAY);
  }
  function diffDaysUtc(a, b) {
    return toUtcDayNumber(b) - toUtcDayNumber(a);
  }
  function compareCalendarDates(a, b) {
    return toUtcDayNumber(a) - toUtcDayNumber(b);
  }
  function isSameCalendarDate(a, b) {
    if (!a || !b) return false;
    return a.year === b.year && a.month === b.month && a.day === b.day;
  }
  function normalizeDateRange(a, b) {
    const diff = diffDaysUtc(a, b);
    if (diff >= 0) {
      return { start: a, end: b, dayDiff: diff };
    }
    return { start: b, end: a, dayDiff: Math.abs(diff) };
  }
  function addMonths(year, month, deltaMonths) {
    const zeroBasedTotal = year * 12 + (month - 1) + deltaMonths;
    const nextYear = Math.floor(zeroBasedTotal / 12);
    const nextMonthZero = (zeroBasedTotal % 12 + 12) % 12;
    return { year: nextYear, month: nextMonthZero + 1 };
  }
  function resolvePinnedFutureMonth(centerYear, centerMonth, config) {
    if (config.mode === "fixed") {
      const safeMonth = Math.max(1, Math.min(12, Math.trunc(config.fixedMonth || 1)));
      const safeYear = Math.max(2020, Math.min(2099, Math.trunc(config.fixedYear || 2030)));
      return {
        year: safeYear,
        month: safeMonth,
        badgeLabel: "Pinned month"
      };
    }
    const offset = Math.max(1, Math.min(20, Math.trunc(config.yearOffset || 1)));
    return {
      year: centerYear + offset,
      month: centerMonth,
      badgeLabel: `+${offset} ${offset === 1 ? "year" : "years"} ahead`
    };
  }
  function buildMonthGrid(year, month) {
    const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
    const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
    const gridStartUtc = Date.UTC(year, month - 1, 1 - startOffset);
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const dt = new Date(gridStartUtc + i * MS_PER_UTC_DAY);
      const cellDate = {
        year: dt.getUTCFullYear(),
        month: dt.getUTCMonth() + 1,
        day: dt.getUTCDate()
      };
      cells.push({
        date: cellDate,
        isoKey: toIsoDateKey(cellDate),
        inCurrentMonth: cellDate.year === year && cellDate.month === month
      });
    }
    return cells;
  }
  function formatShortDisplayDate(d) {
    const dowIdx = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
    const dow = SHORT_WEEKDAYS_SUN_FIRST[dowIdx];
    const dd = String(d.day).padStart(2, "0");
    const mm = String(d.month).padStart(2, "0");
    return `${dow} ${dd}/${mm}/${d.year}`;
  }
  function formatLiveClockLabel(now = /* @__PURE__ */ new Date()) {
    const datePart = formatShortDisplayDate(fromLocalJsDate(now));
    const hh = String(now.getHours()).padStart(2, "0");
    const mi = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    return `Today: ${datePart} \xB7 ${hh}:${mi}:${ss}`;
  }
  function formatMonthHeading(year, month) {
    return `${MONTH_NAMES[month - 1] ?? "January"} ${year}`;
  }
  function formatThreeMonthRangeTitle(centerYear, centerMonth) {
    const prev = addMonths(centerYear, centerMonth, -1);
    const next = addMonths(centerYear, centerMonth, 1);
    if (prev.year === next.year) {
      return `${MONTH_NAMES[prev.month - 1]} \u2013 ${MONTH_NAMES[next.month - 1]} ${next.year}`;
    }
    return `${MONTH_NAMES[prev.month - 1]} ${prev.year} \u2013 ${MONTH_NAMES[next.month - 1]} ${next.year}`;
  }
  function buildCalendarPanelCss() {
    return `
    .sc-cal-root {
      container-type: inline-size;
      container-name: sc-calendar;
      width: 100%;
      min-width: 0;
      box-sizing: border-box;
      overflow-x: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      user-select: text;
      --cal-bg: #ffffff;
      --cal-text: #000000;
      --cal-muted: #475569;
      --cal-overflow: #94a3b8;
      --cal-border: #e2e8f0;
      --cal-border-strong: #cbd5e1;
      --cal-panel-bg: #f8fafc;
      --cal-card-bg: #ffffff;
      --cal-center-border: #93c5fd;
      --cal-center-bg: #fcfdff;
      --cal-pinned-border: #86efac;
      --cal-pinned-bg: #fcfffd;
      --cal-day-hover: #f1f5f9;
      --cal-today-bg: #dcfce7;
      --cal-today-ring: #16a34a;
      --cal-today-btn-bg: #f0fdf4;
      --cal-today-btn-hover: #dcfce7;
      --cal-nav-hover: #e2e8f0;
      --cal-sel-bg: #bfdbfe;
      --cal-sel-border: #2563eb;
      --cal-range-bg: #dbeafe;
      --cal-diff-text: #1d4ed8;
      background-color: var(--cal-bg);
      color: var(--cal-text);
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-cal-root[data-theme="dark"] {
      --cal-bg: #0f172a;
      --cal-text: #f8fafc;
      --cal-muted: #94a3b8;
      --cal-overflow: #64748b;
      --cal-border: #334155;
      --cal-border-strong: #475569;
      --cal-panel-bg: #1e293b;
      --cal-card-bg: #1e293b;
      --cal-center-border: #3b82f6;
      --cal-center-bg: #172554;
      --cal-pinned-border: #22c55e;
      --cal-pinned-bg: #052e16;
      --cal-day-hover: #334155;
      --cal-today-bg: #14532d;
      --cal-today-ring: #22c55e;
      --cal-today-btn-bg: #14532d;
      --cal-today-btn-hover: #166534;
      --cal-nav-hover: #334155;
      --cal-sel-bg: #1d4ed8;
      --cal-sel-border: #60a5fa;
      --cal-range-bg: #1e3a8a;
      --cal-diff-text: #60a5fa;
    }

    .sc-cal-inner {
      width: 100%;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-cal-clock {
      font-size: 11.5px;
      font-weight: 500;
      color: var(--cal-muted);
      font-variant-numeric: tabular-nums;
      padding: 6px 8px;
      border: 1px solid var(--cal-border);
      border-radius: 6px;
      background: var(--cal-panel-bg);
      line-height: 1.35;
      word-break: break-word;
    }

    .sc-cal-nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--cal-border);
      min-width: 0;
    }

    .sc-cal-range-title {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--cal-text);
      line-height: 1.3;
      min-width: 0;
    }

    .sc-cal-nav-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      max-width: 100%;
    }

    .sc-cal-nav-btn {
      border: 1px solid var(--cal-border-strong);
      border-radius: 6px;
      background: var(--cal-panel-bg);
      color: var(--cal-text);
      font-size: 12px;
      font-weight: 500;
      padding: 3px 8px;
      line-height: 1.3;
      cursor: pointer;
      transition: background-color 0.15s ease;
    }

    .sc-cal-nav-btn:hover {
      background: var(--cal-nav-hover);
    }

    .sc-cal-nav-btn-today {
      border-color: var(--cal-today-ring);
      background: var(--cal-today-btn-bg);
      color: var(--cal-text);
      font-weight: 600;
    }

    .sc-cal-nav-btn-today:hover {
      background: var(--cal-today-btn-hover);
    }

    .sc-cal-info {
      border: 1px solid var(--cal-border);
      border-radius: 8px;
      background: var(--cal-panel-bg);
      padding: 8px 10px;
      font-size: 12px;
      line-height: 1.45;
      color: var(--cal-text);
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-variant-numeric: tabular-nums;
      min-width: 0;
      word-break: break-word;
    }

    .sc-cal-info-muted {
      color: var(--cal-muted);
      font-size: 11.5px;
    }

    .sc-cal-info-diff {
      color: var(--cal-diff-text);
      font-weight: 600;
    }

    .sc-cal-months {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
    }

    .sc-cal-pinned-divider {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 2px;
      font-size: 11px;
      font-weight: 600;
      color: var(--cal-muted);
    }

    .sc-cal-pinned-divider::before,
    .sc-cal-pinned-divider::after {
      content: '';
      flex: 1;
      height: 1px;
      background: var(--cal-border);
    }

    .sc-cal-card {
      border: 1px solid var(--cal-border);
      border-radius: 8px;
      background: var(--cal-card-bg);
      padding: 6px;
      min-width: 0;
      box-sizing: border-box;
    }

    .sc-cal-card-center {
      border-color: var(--cal-center-border);
      background: var(--cal-center-bg);
    }

    .sc-cal-card-pinned {
      border-color: var(--cal-pinned-border);
      background: var(--cal-pinned-bg);
    }

    .sc-cal-month-heading {
      text-align: center;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--cal-text);
      margin: 0 0 5px 0;
      line-height: 1.3;
    }

    .sc-cal-grid {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 1px;
      min-width: 0;
    }

    .sc-cal-weekday {
      text-align: center;
      font-size: 11px;
      font-weight: 600;
      color: var(--cal-muted);
      padding: 2px 0 4px 0;
      min-width: 0;
      overflow: hidden;
    }

    .sc-cal-wd-short {
      display: none;
    }

    .sc-cal-wd-long {
      display: inline;
    }

    .sc-cal-day {
      min-width: 0;
      width: 100%;
      height: clamp(24px, 9cqi, 30px);
      padding: 0;
      border: 1px solid transparent;
      border-radius: 4px;
      background: transparent;
      color: var(--cal-text);
      font-family: inherit;
      font-size: clamp(11px, 3.6cqi, 12.5px);
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-sizing: border-box;
      transition: background-color 0.12s ease;
    }

    .sc-cal-day:hover {
      background: var(--cal-day-hover);
    }

    .sc-cal-day-overflow {
      color: var(--cal-overflow);
      font-weight: 400;
    }

    .sc-cal-day-today {
      background: var(--cal-today-bg);
      box-shadow: inset 0 0 0 1.5px var(--cal-today-ring);
      color: var(--cal-text);
      font-weight: 700;
    }

    .sc-cal-day-today:hover {
      background: var(--cal-today-bg);
    }

    .sc-cal-day-range {
      background: var(--cal-range-bg);
      color: var(--cal-text);
      font-weight: 500;
    }

    .sc-cal-day-range:hover {
      background: var(--cal-range-bg);
    }

    .sc-cal-day-selected {
      background: var(--cal-sel-bg);
      border-color: var(--cal-sel-border);
      color: var(--cal-text);
      font-weight: 700;
    }

    .sc-cal-day-selected:hover {
      background: var(--cal-sel-bg);
    }

    .sc-cal-day-today.sc-cal-day-range {
      background: var(--cal-range-bg);
      box-shadow: inset 0 0 0 1.5px var(--cal-today-ring);
      font-weight: 700;
    }

    .sc-cal-day-today.sc-cal-day-selected {
      background: var(--cal-sel-bg);
      border-color: var(--cal-sel-border);
      box-shadow: inset 0 0 0 1.5px var(--cal-today-ring);
      font-weight: 700;
    }

    @container sc-calendar (max-width: 239px) {
      .sc-cal-root {
        padding: 4px;
        gap: 6px;
      }
      .sc-cal-card {
        padding: 4px;
      }
      .sc-cal-month-heading {
        font-size: 11.5px;
        margin-bottom: 3px;
      }
      .sc-cal-wd-long {
        display: none;
      }
      .sc-cal-wd-short {
        display: inline;
      }
      .sc-cal-weekday {
        font-size: 10px;
      }
      .sc-cal-day {
        height: 23px;
        font-size: 10.5px;
      }
      .sc-cal-nav-btn {
        padding: 2px 6px;
        font-size: 11px;
      }
      .sc-cal-range-title {
        font-size: 11.5px;
      }
      .sc-cal-clock,
      .sc-cal-info {
        font-size: 11px;
        padding: 6px;
      }
    }

    @container sc-calendar (min-width: 421px) {
      .sc-cal-inner {
        max-width: 400px;
        margin: 0 auto;
      }
      .sc-cal-day {
        height: 32px;
        font-size: 12.5px;
      }
    }
  `;
  }
  var CronometerCalendarPanel = class {
    constructor() {
      this.hostEl = null;
      this.rootEl = null;
      this.styleEl = null;
      this.callbacks = null;
      this.theme = "light";
      this.pinnedConfig = {
        mode: "relativeYear",
        yearOffset: 1,
        fixedMonth: 1,
        fixedYear: 2030
      };
      this.today = fromLocalJsDate();
      this.centerYear = this.today.year;
      this.centerMonth = this.today.month;
      this.selectedPrimary = null;
      this.rangeStart = null;
      this.rangeEnd = null;
      this.rangeDiff = null;
      this.clockIntervalId = null;
    }
    mount(hostEl, callbacks) {
      this.hostEl = hostEl;
      this.callbacks = callbacks;
      this.ensureStyles();
      if (!this.rootEl) {
        const root = document.createElement("div");
        root.id = "cronometer-sc-calendar-root";
        root.className = "sc-cal-root";
        root.dataset.theme = this.theme;
        this.hostEl.innerHTML = "";
        this.hostEl.appendChild(root);
        this.rootEl = root;
      }
      this.startLiveClock();
      this.renderCalendarDom();
    }
    render(state) {
      this.theme = state.theme;
      this.pinnedConfig = { ...state.pinnedConfig };
      if (this.rootEl) {
        this.rootEl.dataset.theme = this.theme;
        this.renderCalendarDom();
      }
    }
    setSelectedDate(date) {
      if (isSameCalendarDate(this.selectedPrimary, date) && this.rangeStart === null && this.rangeEnd === null) {
        return;
      }
      this.selectedPrimary = date ? { ...date } : null;
      this.rangeStart = null;
      this.rangeEnd = null;
      this.rangeDiff = null;
      if (this.rootEl) {
        this.renderCalendarDom();
      }
    }
    getSelection() {
      return {
        primary: this.selectedPrimary ? { ...this.selectedPrimary } : null,
        start: this.rangeStart ? { ...this.rangeStart } : null,
        end: this.rangeEnd ? { ...this.rangeEnd } : null,
        dayDiff: this.rangeDiff
      };
    }
    dispose() {
      if (this.clockIntervalId !== null) {
        window.clearInterval(this.clockIntervalId);
        this.clockIntervalId = null;
      }
      this.rootEl?.remove();
      this.styleEl?.remove();
      this.rootEl = null;
      this.styleEl = null;
      this.hostEl = null;
      this.callbacks = null;
    }
    ensureStyles() {
      if (this.styleEl && document.head.contains(this.styleEl)) return;
      const existing = document.getElementById(CALENDAR_STYLE_ID);
      if (existing) {
        this.styleEl = existing;
        return;
      }
      const style = document.createElement("style");
      style.id = CALENDAR_STYLE_ID;
      style.textContent = buildCalendarPanelCss();
      document.head.appendChild(style);
      this.styleEl = style;
    }
    startLiveClock() {
      if (this.clockIntervalId !== null) return;
      this.clockIntervalId = window.setInterval(() => {
        const now = /* @__PURE__ */ new Date();
        const currentToday = fromLocalJsDate(now);
        if (!isSameCalendarDate(currentToday, this.today)) {
          this.today = currentToday;
          this.renderCalendarDom();
          return;
        }
        const clockEl = this.rootEl?.querySelector("[data-cal-clock]");
        if (clockEl) {
          clockEl.textContent = formatLiveClockLabel(now);
        }
      }, 1e3);
    }
    buildMonthCardHtml(year, month, variant) {
      const cells = buildMonthGrid(year, month);
      const cardClass = variant === "center" ? "sc-cal-card sc-cal-card-center" : variant === "pinned" ? "sc-cal-card sc-cal-card-pinned" : "sc-cal-card";
      const weekdaysHtml = WEEKDAY_HEADERS_2.map(
        (wd, idx) => `<div class="sc-cal-weekday" aria-hidden="true"><span class="sc-cal-wd-long">${wd}</span><span class="sc-cal-wd-short">${WEEKDAY_HEADERS_1[idx]}</span></div>`
      ).join("");
      const daysHtml = cells.map((cell) => {
        const classes = ["sc-cal-day"];
        if (!cell.inCurrentMonth) {
          classes.push("sc-cal-day-overflow");
        } else {
          if (isSameCalendarDate(cell.date, this.today)) {
            classes.push("sc-cal-day-today");
          }
          if (this.rangeStart && this.rangeEnd) {
            const cmpStart = compareCalendarDates(cell.date, this.rangeStart);
            const cmpEnd = compareCalendarDates(cell.date, this.rangeEnd);
            if (cmpStart === 0 || cmpEnd === 0) {
              classes.push("sc-cal-day-selected");
            } else if (cmpStart > 0 && cmpEnd < 0) {
              classes.push("sc-cal-day-range");
            }
          } else if (isSameCalendarDate(cell.date, this.selectedPrimary)) {
            classes.push("sc-cal-day-selected");
          }
        }
        const ariaLabel = formatShortDisplayDate(cell.date);
        const isSelected = classes.includes("sc-cal-day-selected");
        return `<button type="button" class="${classes.join(" ")}" data-cal-date="${cell.isoKey}" aria-label="${escapeHtml(ariaLabel)}" aria-pressed="${isSelected ? "true" : "false"}">${cell.date.day}</button>`;
      }).join("");
      return `
      <section class="${cardClass}" aria-label="${escapeHtml(formatMonthHeading(year, month))}">
        <div class="sc-cal-month-heading" role="heading" aria-level="4">${escapeHtml(formatMonthHeading(year, month))}</div>
        <div class="sc-cal-grid">${weekdaysHtml}</div>
        <div class="sc-cal-grid">${daysHtml}</div>
      </section>
    `;
    }
    buildInfoPanelHtml() {
      if (this.rangeStart && this.rangeEnd && this.rangeDiff !== null) {
        const dayWord = this.rangeDiff === 1 ? "day" : "days";
        return `
        <div class="sc-cal-info">
          <div><strong>${escapeHtml(formatShortDisplayDate(this.rangeStart))} \u2013 ${escapeHtml(formatShortDisplayDate(this.rangeEnd))}</strong></div>
          <div class="sc-cal-info-diff">Difference between dates: ${this.rangeDiff} ${dayWord}</div>
        </div>
      `;
      }
      if (this.selectedPrimary) {
        return `
        <div class="sc-cal-info">
          <div><strong>Selected date:</strong> ${escapeHtml(formatShortDisplayDate(this.selectedPrimary))}</div>
          <div class="sc-cal-info-muted">Hold Shift and click another date to select a range.</div>
        </div>
      `;
      }
      return `
      <div class="sc-cal-info">
        <div class="sc-cal-info-muted">Click a date to select it, or Shift-click a second date to measure a range.</div>
      </div>
    `;
    }
    renderCalendarDom() {
      if (!this.rootEl) return;
      const prevMonth = addMonths(this.centerYear, this.centerMonth, -1);
      const nextMonth = addMonths(this.centerYear, this.centerMonth, 1);
      const pinnedMonth = resolvePinnedFutureMonth(
        this.centerYear,
        this.centerMonth,
        this.pinnedConfig
      );
      this.rootEl.dataset.theme = this.theme;
      this.rootEl.innerHTML = `
      <div class="sc-cal-inner">
        <div class="sc-cal-clock" data-cal-clock>${escapeHtml(formatLiveClockLabel(/* @__PURE__ */ new Date()))}</div>

        <div class="sc-cal-nav">
          <div class="sc-cal-range-title">${escapeHtml(formatThreeMonthRangeTitle(this.centerYear, this.centerMonth))}</div>
          <div class="sc-cal-nav-controls">
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="prev-year" title="Previous year (\u221212 months)" aria-label="Previous year">&laquo;</button>
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="prev-month" title="Previous month (\u22121 month)" aria-label="Previous month">&lsaquo;</button>
            <button type="button" class="sc-cal-nav-btn sc-cal-nav-btn-today" data-cal-nav="today" title="Jump to current month">Today</button>
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="next-month" title="Next month (+1 month)" aria-label="Next month">&rsaquo;</button>
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="next-year" title="Next year (+12 months)" aria-label="Next year">&raquo;</button>
          </div>
        </div>

        ${this.buildInfoPanelHtml()}

        <div class="sc-cal-months">
          ${this.buildMonthCardHtml(prevMonth.year, prevMonth.month, "normal")}
          ${this.buildMonthCardHtml(this.centerYear, this.centerMonth, "center")}
          ${this.buildMonthCardHtml(nextMonth.year, nextMonth.month, "normal")}

          <div class="sc-cal-pinned-divider"><span>${escapeHtml(pinnedMonth.badgeLabel)}</span></div>
          ${this.buildMonthCardHtml(pinnedMonth.year, pinnedMonth.month, "pinned")}
        </div>
      </div>
    `;
      this.bindRenderedEvents();
    }
    bindRenderedEvents() {
      if (!this.rootEl) return;
      for (const btn of Array.from(this.rootEl.querySelectorAll("[data-cal-nav]"))) {
        btn.addEventListener("click", () => {
          const nav = btn.dataset.calNav;
          if (nav === "prev-year") {
            const next = addMonths(this.centerYear, this.centerMonth, -12);
            this.centerYear = next.year;
            this.centerMonth = next.month;
          } else if (nav === "prev-month") {
            const next = addMonths(this.centerYear, this.centerMonth, -1);
            this.centerYear = next.year;
            this.centerMonth = next.month;
          } else if (nav === "next-month") {
            const next = addMonths(this.centerYear, this.centerMonth, 1);
            this.centerYear = next.year;
            this.centerMonth = next.month;
          } else if (nav === "next-year") {
            const next = addMonths(this.centerYear, this.centerMonth, 12);
            this.centerYear = next.year;
            this.centerMonth = next.month;
          } else if (nav === "today") {
            this.today = fromLocalJsDate();
            this.centerYear = this.today.year;
            this.centerMonth = this.today.month;
          }
          this.renderCalendarDom();
        });
      }
      for (const dayBtn of Array.from(
        this.rootEl.querySelectorAll("[data-cal-date]")
      )) {
        dayBtn.addEventListener("click", (ev) => {
          const parsed = parseIsoDateKey(dayBtn.dataset.calDate ?? "");
          if (!parsed) return;
          if (ev.shiftKey && this.selectedPrimary) {
            const range = normalizeDateRange(this.selectedPrimary, parsed);
            this.rangeStart = range.start;
            this.rangeEnd = range.end;
            this.rangeDiff = range.dayDiff;
            this.renderCalendarDom();
            this.callbacks?.onSelectRange?.(range.start, range.end, range.dayDiff);
            return;
          }
          this.selectedPrimary = parsed;
          this.rangeStart = null;
          this.rangeEnd = null;
          this.rangeDiff = null;
          this.renderCalendarDom();
          this.callbacks?.onSelectDate(parsed);
        });
      }
    }
  };

  // extension-src/cronometer/cloudFileModal.ts
  var LIGHT_MODAL = {
    surface: "#ffffff",
    headerBg: "#f8fafc",
    subtleBg: "#f1f5f9",
    hoverBg: "#f8fafc",
    selectedBg: "#dbeafe",
    border: "#cbd5e1",
    textPrimary: "#0f172a",
    textMuted: "#475569",
    accentGreen: "#16a34a",
    accentBlue: "#2563eb",
    accentRed: "#dc2626"
  };
  var DARK_MODAL = {
    surface: "#0f172a",
    headerBg: "#0b1120",
    subtleBg: "#1e293b",
    hoverBg: "#1e293b",
    selectedBg: "#1d4ed8",
    border: "#334155",
    textPrimary: "#f8fafc",
    textMuted: "#94a3b8",
    accentGreen: "#4caf50",
    accentBlue: "#3b82f6",
    accentRed: "#ef4444"
  };
  function formatFileSize(bytes) {
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  function formatModifiedDate(ms) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString();
  }
  var CloudFileModal = class {
    constructor() {
      this.overlayEl = null;
      this.resolver = null;
      this.options = null;
      this.provider = "pcloud";
      this.currentPath = "";
      this.currentFolderId = void 0;
      this.folders = [];
      this.files = [];
      this.loading = false;
      this.errorText = null;
      this.infoText = null;
      this.jsonOnly = true;
      this.fileNameInput = "";
      this.selectedFile = null;
      this.showNewFolderRow = false;
      this.newFolderName = "";
      this.creatingFolder = false;
      this.pendingOverwrite = null;
      this.loadToken = 0;
      this.keydownHandler = null;
    }
    open(options) {
      this.closeWithResult(null);
      this.options = options;
      this.provider = options.connectedDrives.includes(options.initialProvider) ? options.initialProvider : options.connectedDrives[0];
      this.currentPath = options.initialFolderPath || "";
      this.currentFolderId = options.initialFolderId || void 0;
      this.folders = [];
      this.files = [];
      this.loading = true;
      this.errorText = null;
      this.infoText = null;
      this.jsonOnly = true;
      this.fileNameInput = options.initialFileName || formatConfigExportFileName();
      this.selectedFile = null;
      this.showNewFolderRow = false;
      this.newFolderName = "";
      this.creatingFolder = false;
      this.pendingOverwrite = null;
      return new Promise((resolve) => {
        this.resolver = resolve;
        this.mountOverlay();
        this.render();
        void this.loadDirectory(this.currentPath, this.currentFolderId, true);
      });
    }
    dispose() {
      this.closeWithResult(null);
    }
    closeWithResult(result) {
      if (this.keydownHandler) {
        document.removeEventListener("keydown", this.keydownHandler);
        this.keydownHandler = null;
      }
      this.overlayEl?.remove();
      this.overlayEl = null;
      this.options = null;
      const resolve = this.resolver;
      this.resolver = null;
      resolve?.(result);
    }
    mountOverlay() {
      const overlay = document.createElement("div");
      overlay.id = "cronometer-h2-file-modal-overlay";
      Object.assign(overlay.style, {
        position: "fixed",
        inset: "0",
        backgroundColor: "rgba(15, 23, 42, 0.56)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        zIndex: "1000002",
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
        boxSizing: "border-box"
      });
      overlay.addEventListener("click", (ev) => {
        if (ev.target === overlay) {
          this.closeWithResult(null);
        }
      });
      this.keydownHandler = (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          this.closeWithResult(null);
        }
      };
      document.addEventListener("keydown", this.keydownHandler);
      document.body.appendChild(overlay);
      this.overlayEl = overlay;
    }
    async loadDirectory(path, folderId, fallbackToRootOnError = false) {
      if (!this.options) return;
      const token = ++this.loadToken;
      this.loading = true;
      this.errorText = null;
      this.pendingOverwrite = null;
      this.selectedFile = null;
      this.render();
      try {
        const listing = await this.options.listFolder(this.provider, path, folderId);
        if (token !== this.loadToken || !this.options) return;
        this.currentPath = listing.basePath;
        this.currentFolderId = listing.baseFolderId;
        this.folders = listing.folders;
        this.files = listing.files;
        this.loading = false;
        if (this.options.mode === "open" && this.fileNameInput) {
          const targetLower = this.fileNameInput.toLowerCase();
          const match = this.files.find((f) => f.name.toLowerCase() === targetLower);
          if (match) this.selectedFile = match;
        }
        this.render();
      } catch (err) {
        if (token !== this.loadToken || !this.options) return;
        if (fallbackToRootOnError && path !== "") {
          this.infoText = `Saved folder "${path}" was not found on ${formatCloudDriveLabel(this.provider)}; opened drive root instead.`;
          this.currentPath = "";
          this.currentFolderId = void 0;
          await this.loadDirectory("", void 0, false);
          return;
        }
        this.loading = false;
        this.folders = [];
        this.files = [];
        this.errorText = err instanceof Error ? err.message : "Failed to list cloud folder.";
        this.render();
      }
    }
    getVisibleFiles() {
      if (!this.jsonOnly) return this.files;
      return this.files.filter((f) => f.name.toLowerCase().endsWith(".json"));
    }
    handleSubmitSave(confirmedOverwrite = false) {
      if (!this.options || this.loading) return;
      this.errorText = null;
      let normalizedName;
      let targetPath;
      try {
        normalizedName = ensureJsonFileName(this.fileNameInput);
        targetPath = joinCloudPath(this.currentPath, normalizedName);
      } catch (err) {
        this.errorText = err instanceof Error ? err.message : "Invalid file name.";
        this.render();
        return;
      }
      const existing = this.files.find((f) => f.name.toLowerCase() === normalizedName.toLowerCase());
      if (existing && !confirmedOverwrite) {
        this.pendingOverwrite = {
          provider: this.provider,
          relativePath: targetPath,
          fileId: existing.fileId,
          existingRevision: existing.revision ?? null
        };
        this.render();
        return;
      }
      this.closeWithResult({
        provider: this.provider,
        relativePath: targetPath,
        fileId: existing?.fileId,
        existingRevision: existing?.revision ?? null
      });
    }
    handleSubmitOpen(file = this.selectedFile) {
      if (!this.options || this.loading || !file) return;
      this.closeWithResult({
        provider: this.provider,
        relativePath: file.relativePath,
        fileId: file.fileId,
        existingRevision: file.revision ?? null
      });
    }
    handleSubmitPickFolder() {
      if (!this.options || this.loading) return;
      this.closeWithResult({
        provider: this.provider,
        relativePath: this.currentPath,
        folderId: this.currentFolderId
      });
    }
    async handleCreateFolder() {
      if (!this.options || this.creatingFolder) return;
      const rawName = this.newFolderName.trim();
      if (!rawName) {
        this.errorText = "Enter a folder name to create.";
        this.render();
        return;
      }
      let folderPath;
      try {
        folderPath = joinCloudPath(this.currentPath, rawName);
      } catch (err) {
        this.errorText = err instanceof Error ? err.message : "Invalid folder name.";
        this.render();
        return;
      }
      this.creatingFolder = true;
      this.errorText = null;
      this.render();
      try {
        const created = await this.options.createFolder(this.provider, folderPath);
        this.creatingFolder = false;
        this.showNewFolderRow = false;
        this.newFolderName = "";
        this.infoText = `Created folder "${created.folderName}".`;
        await this.loadDirectory(created.relativePath, created.folderId, false);
      } catch (err) {
        this.creatingFolder = false;
        this.errorText = err instanceof Error ? err.message : "Failed to create cloud folder.";
        this.render();
      }
    }
    render() {
      if (!this.overlayEl || !this.options) return;
      const opts = this.options;
      const palette = opts.theme === "light" ? LIGHT_MODAL : DARK_MODAL;
      const isSave = opts.mode === "save";
      const isPickFolder = opts.mode === "pick-folder";
      const canCreateFolder = isSave || isPickFolder;
      const title = opts.title || (isPickFolder ? `Choose ${formatCloudDriveLabel(this.provider)} Folder` : isSave ? "Export Preferences JSON to Cloud Drive" : "Import Preferences JSON from Cloud Drive");
      const driveButtonsHtml = opts.connectedDrives.map((drv) => {
        const active = drv === this.provider;
        return `
          <button type="button" data-h2-drive="${drv}" style="
            padding: 5px 11px;
            border-radius: 6px;
            border: 1px solid ${active ? palette.accentBlue : palette.border};
            background: ${active ? palette.accentBlue : palette.surface};
            color: ${active ? "#ffffff" : palette.textPrimary};
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
          ">${escapeHtml(formatCloudDriveLabel(drv))}</button>
        `;
      }).join("");
      const pathSegments = this.currentPath ? this.currentPath.split("/").filter(Boolean) : [];
      const breadcrumbsHtml = [
        `<button type="button" data-h2-crumb="" style="background: transparent; border: none; padding: 2px 4px; color: ${pathSegments.length === 0 ? palette.textPrimary : palette.accentBlue}; font-size: 12px; font-weight: 600; cursor: pointer;">Root</button>`,
        ...pathSegments.map((seg, idx) => {
          const crumbPath = pathSegments.slice(0, idx + 1).join("/");
          const isLast = idx === pathSegments.length - 1;
          return `
          <span style="color: ${palette.textMuted}; font-size: 12px;">/</span>
          <button type="button" data-h2-crumb="${escapeHtml(crumbPath)}" style="background: transparent; border: none; padding: 2px 4px; color: ${isLast ? palette.textPrimary : palette.accentBlue}; font-size: 12px; font-weight: ${isLast ? "600" : "500"}; cursor: pointer;">${escapeHtml(seg)}</button>
        `;
        })
      ].join("");
      const visibleFiles = isPickFolder ? [] : this.getVisibleFiles();
      const listBodyHtml = this.loading ? `<div style="padding: 28px 16px; text-align: center; color: ${palette.textMuted}; font-size: 12px;">Loading ${escapeHtml(formatCloudDriveLabel(this.provider))} folder...</div>` : this.folders.length === 0 && visibleFiles.length === 0 ? `<div style="padding: 28px 16px; text-align: center; color: ${palette.textMuted}; font-size: 12px;">${isPickFolder ? 'No subfolders here \u2014 click "Select this folder" to use this location.' : this.files.length > 0 && this.jsonOnly ? 'No .json files in this folder. Uncheck "Show .json files only" to see all files.' : "This folder is empty."}</div>` : [
        ...this.folders.map(
          (folder, idx) => `
                <button type="button" data-h2-folder-idx="${idx}" style="
                  width: 100%;
                  display: flex;
                  align-items: center;
                  justify-content: space-between;
                  gap: 10px;
                  padding: 8px 12px;
                  background: transparent;
                  border: none;
                  border-bottom: 1px solid ${palette.border};
                  color: ${palette.textPrimary};
                  font-size: 12px;
                  text-align: left;
                  cursor: pointer;
                ">
                  <span style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${palette.accentBlue}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>
                    <span style="font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(folder.name)}</span>
                  </span>
                  <span style="font-size: 11px; color: ${palette.textMuted}; flex-shrink: 0;">Folder</span>
                </button>
              `
        ),
        ...visibleFiles.map((file, idx) => {
          const isSelected = this.selectedFile?.relativePath === file.relativePath;
          const metaParts = [formatFileSize(file.sizeBytes), formatModifiedDate(file.modifiedMs)].filter(Boolean);
          return `
                <button type="button" data-h2-file-idx="${idx}" style="
                  width: 100%;
                  display: flex;
                  align-items: center;
                  justify-content: space-between;
                  gap: 10px;
                  padding: 8px 12px;
                  background: ${isSelected ? palette.selectedBg : "transparent"};
                  border: none;
                  border-bottom: 1px solid ${palette.border};
                  color: ${isSelected && opts.theme === "dark" ? "#ffffff" : palette.textPrimary};
                  font-size: 12px;
                  text-align: left;
                  cursor: pointer;
                ">
                  <span style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${palette.accentGreen}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                    <span style="font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(file.name)}</span>
                  </span>
                  <span style="font-size: 11px; color: ${isSelected && opts.theme === "dark" ? "#e2e8f0" : palette.textMuted}; flex-shrink: 0;">${escapeHtml(metaParts.join(" \xB7 "))}</span>
                </button>
              `;
        })
      ].join("");
      const newFolderRowHtml = canCreateFolder && this.showNewFolderRow ? `
          <div style="padding: 8px 14px; background: ${palette.subtleBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <input id="h2-modal-new-folder-input" type="text" value="${escapeHtml(this.newFolderName)}" placeholder="New folder name" style="flex: 1 1 180px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 8px; font-size: 12px;" />
            <button type="button" id="h2-modal-new-folder-create" ${this.creatingFolder ? "disabled" : ""} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 5px; padding: 5px 11px; font-size: 12px; font-weight: 600; cursor: pointer;">${this.creatingFolder ? "Creating..." : "Create"}</button>
            <button type="button" id="h2-modal-new-folder-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 12px; cursor: pointer;">Cancel</button>
          </div>
        ` : "";
      const overwriteBannerHtml = this.pendingOverwrite ? `
        <div style="padding: 10px 14px; background: rgba(220, 38, 38, 0.09); border-top: 1px solid rgba(220, 38, 38, 0.35); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <span style="font-size: 12px; color: ${palette.accentRed}; font-weight: 500;">
            "${escapeHtml(this.pendingOverwrite.relativePath.split("/").pop() || "")}" already exists in this folder. Overwrite it?
          </span>
          <div style="display: flex; gap: 8px;">
            <button type="button" id="h2-modal-overwrite-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 10px; font-size: 12px; cursor: pointer;">Cancel</button>
            <button type="button" id="h2-modal-overwrite-confirm" style="background: ${palette.accentRed}; color: #ffffff; border: none; border-radius: 5px; padding: 4px 12px; font-size: 12px; font-weight: 600; cursor: pointer;">Overwrite</button>
          </div>
        </div>
      ` : "";
      const folderDisplayLabel = this.currentPath ? `${formatCloudDriveLabel(this.provider)} / ${this.currentPath}` : `${formatCloudDriveLabel(this.provider)} root`;
      const footerHtml = isPickFolder ? `
        <div style="padding: 12px 14px; background: ${palette.headerBg}; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="font-size: 12px; color: ${palette.textMuted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 220px;">
            Folder: <strong style="color: ${palette.textPrimary};">${escapeHtml(folderDisplayLabel)}</strong>${this.currentFolderId ? ` <span style="font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px;">(${escapeHtml(this.currentFolderId)})</span>` : ""}
          </div>
          <div style="display: flex; gap: 8px; flex-shrink: 0;">
            <button type="button" id="h2-modal-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>
            <button type="button" id="h2-modal-confirm" ${this.loading ? "disabled" : ""} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${this.loading ? "not-allowed" : "pointer"}; opacity: ${this.loading ? "0.6" : "1"};">Select this folder</button>
          </div>
        </div>
      ` : isSave ? `
          <div style="padding: 12px 14px; background: ${palette.headerBg}; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <label style="display: flex; align-items: center; gap: 8px; flex: 1 1 240px; min-width: 180px; font-size: 12px; font-weight: 600; color: ${palette.textMuted};">
              File name
              <input id="h2-modal-filename" type="text" value="${escapeHtml(this.fileNameInput)}" placeholder="${escapeHtml(formatConfigExportFileName())}" style="flex: 1; min-width: 120px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 8px; font-size: 12px; font-family: 'JetBrains Mono', ui-monospace, monospace;" />
            </label>
            <div style="display: flex; gap: 8px; flex-shrink: 0;">
              <button type="button" id="h2-modal-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>
              <button type="button" id="h2-modal-confirm" ${this.loading ? "disabled" : ""} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${this.loading ? "not-allowed" : "pointer"}; opacity: ${this.loading ? "0.6" : "1"};">Export JSON</button>
            </div>
          </div>
        ` : `
          <div style="padding: 12px 14px; background: ${palette.headerBg}; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
            <div style="font-size: 12px; color: ${palette.textMuted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 200px;">
              ${this.selectedFile ? `Selected: <strong style="color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace;">${escapeHtml(this.selectedFile.name)}</strong>` : "Select a .json file above to import."}
            </div>
            <div style="display: flex; gap: 8px; flex-shrink: 0;">
              <button type="button" id="h2-modal-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>
              <button type="button" id="h2-modal-confirm" ${!this.selectedFile || this.loading ? "disabled" : ""} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${!this.selectedFile || this.loading ? "not-allowed" : "pointer"}; opacity: ${!this.selectedFile || this.loading ? "0.55" : "1"};">Import JSON</button>
            </div>
          </div>
        `;
      this.overlayEl.innerHTML = `
      <div role="dialog" aria-modal="true" style="
        width: 100%;
        max-width: 640px;
        max-height: 82vh;
        background: ${palette.surface};
        color: ${palette.textPrimary};
        border: 1px solid ${palette.border};
        border-radius: 10px;
        box-shadow: 0 20px 50px rgba(15, 23, 42, 0.35);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      ">
        <div style="padding: 12px 14px; background: ${palette.headerBg}; border-bottom: 1px solid ${palette.border}; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(title)}</div>
          <button type="button" id="h2-modal-close-x" aria-label="Close" style="background: transparent; border: none; color: ${palette.textMuted}; font-size: 18px; line-height: 1; padding: 2px 6px; cursor: pointer;">&times;</button>
        </div>

        <div style="padding: 8px 14px; background: ${palette.headerBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
            ${driveButtonsHtml}
          </div>
          ${isPickFolder ? `<span style="font-size: 11px; color: ${palette.textMuted};">Open a folder to navigate, then click Select this folder</span>` : `<label style="display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: ${palette.textMuted}; cursor: pointer;">
                  <input type="checkbox" id="h2-modal-json-only" ${this.jsonOnly ? "checked" : ""} style="margin: 0; accent-color: ${palette.accentBlue};" />
                  Show .json files only
                </label>`}
        </div>

        <div style="padding: 7px 14px; background: ${palette.subtleBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 3px; min-width: 0; flex: 1;">
            <button type="button" id="h2-modal-up" ${!this.currentPath || this.loading ? "disabled" : ""} style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 600; margin-right: 6px; cursor: ${!this.currentPath || this.loading ? "not-allowed" : "pointer"}; opacity: ${!this.currentPath || this.loading ? "0.5" : "1"};">Up</button>
            ${breadcrumbsHtml}
          </div>
          <div style="display: flex; gap: 6px; flex-shrink: 0;">
            ${canCreateFolder ? `<button type="button" id="h2-modal-new-folder-btn" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 9px; font-size: 11px; font-weight: 500; cursor: pointer;">New Folder</button>` : ""}
            <button type="button" id="h2-modal-refresh" ${this.loading ? "disabled" : ""} style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 9px; font-size: 11px; font-weight: 500; cursor: ${this.loading ? "not-allowed" : "pointer"};">Refresh</button>
          </div>
        </div>

        ${newFolderRowHtml}

        ${this.infoText ? `<div style="padding: 7px 14px; font-size: 11.5px; color: ${palette.accentBlue}; background: rgba(37, 99, 235, 0.08); border-bottom: 1px solid ${palette.border};">${escapeHtml(this.infoText)}</div>` : ""}

        ${this.errorText ? `<div style="padding: 7px 14px; font-size: 11.5px; color: ${palette.accentRed}; background: rgba(220, 38, 38, 0.08); border-bottom: 1px solid rgba(220, 38, 38, 0.3);">${escapeHtml(this.errorText)}</div>` : ""}

        <div style="flex: 1; min-height: 220px; max-height: 360px; overflow-y: auto; background: ${palette.surface};">
          ${listBodyHtml}
        </div>

        ${overwriteBannerHtml}
        ${footerHtml}
      </div>
    `;
      this.bindEvents(visibleFiles);
    }
    bindEvents(visibleFiles) {
      const root = this.overlayEl;
      if (!root || !this.options) return;
      root.querySelector("#h2-modal-close-x")?.addEventListener("click", () => {
        this.closeWithResult(null);
      });
      root.querySelector("#h2-modal-cancel")?.addEventListener("click", () => {
        this.closeWithResult(null);
      });
      for (const btn of Array.from(root.querySelectorAll("[data-h2-drive]"))) {
        btn.addEventListener("click", () => {
          const drv = btn.dataset.h2Drive;
          if (!drv || drv === this.provider) return;
          this.provider = drv;
          this.currentPath = "";
          this.currentFolderId = void 0;
          this.infoText = null;
          void this.loadDirectory("", void 0, false);
        });
      }
      root.querySelector("#h2-modal-json-only")?.addEventListener("change", (ev) => {
        this.jsonOnly = ev.target.checked;
        this.render();
      });
      root.querySelector("#h2-modal-up")?.addEventListener("click", () => {
        if (!this.currentPath) return;
        const parent = extractParentFolderPath(this.currentPath);
        this.infoText = null;
        void this.loadDirectory(parent, void 0, false);
      });
      for (const btn of Array.from(root.querySelectorAll("[data-h2-crumb]"))) {
        btn.addEventListener("click", () => {
          const target = btn.dataset.h2Crumb ?? "";
          if (target === this.currentPath) return;
          this.infoText = null;
          void this.loadDirectory(target, void 0, false);
        });
      }
      root.querySelector("#h2-modal-refresh")?.addEventListener("click", () => {
        this.infoText = null;
        void this.loadDirectory(this.currentPath, this.currentFolderId, false);
      });
      root.querySelector("#h2-modal-new-folder-btn")?.addEventListener("click", () => {
        this.showNewFolderRow = !this.showNewFolderRow;
        this.newFolderName = "";
        this.errorText = null;
        this.render();
        root.querySelector("#h2-modal-new-folder-input")?.focus();
      });
      const newFolderInput = root.querySelector("#h2-modal-new-folder-input");
      newFolderInput?.addEventListener("input", () => {
        this.newFolderName = newFolderInput.value;
      });
      newFolderInput?.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          void this.handleCreateFolder();
        }
      });
      root.querySelector("#h2-modal-new-folder-create")?.addEventListener("click", () => {
        void this.handleCreateFolder();
      });
      root.querySelector("#h2-modal-new-folder-cancel")?.addEventListener("click", () => {
        this.showNewFolderRow = false;
        this.newFolderName = "";
        this.render();
      });
      for (const btn of Array.from(root.querySelectorAll("[data-h2-folder-idx]"))) {
        btn.addEventListener("click", () => {
          const idx = Number.parseInt(btn.dataset.h2FolderIdx ?? "", 10);
          const folder = this.folders[idx];
          if (!folder) return;
          this.infoText = null;
          void this.loadDirectory(folder.relativePath, folder.folderId, false);
        });
      }
      for (const btn of Array.from(root.querySelectorAll("[data-h2-file-idx]"))) {
        const idx = Number.parseInt(btn.dataset.h2FileIdx ?? "", 10);
        const file = visibleFiles[idx];
        if (!file) continue;
        btn.addEventListener("click", () => {
          this.selectedFile = file;
          this.pendingOverwrite = null;
          if (this.options?.mode === "save") {
            this.fileNameInput = file.name;
          }
          this.render();
        });
        btn.addEventListener("dblclick", () => {
          if (this.options?.mode === "open") {
            this.handleSubmitOpen(file);
          }
        });
      }
      const fileNameEl = root.querySelector("#h2-modal-filename");
      fileNameEl?.addEventListener("input", () => {
        this.fileNameInput = fileNameEl.value;
        this.pendingOverwrite = null;
      });
      fileNameEl?.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          this.handleSubmitSave(false);
        }
      });
      root.querySelector("#h2-modal-overwrite-cancel")?.addEventListener("click", () => {
        this.pendingOverwrite = null;
        this.render();
      });
      root.querySelector("#h2-modal-overwrite-confirm")?.addEventListener("click", () => {
        this.handleSubmitSave(true);
      });
      root.querySelector("#h2-modal-confirm")?.addEventListener("click", () => {
        if (this.options?.mode === "pick-folder") {
          this.handleSubmitPickFolder();
        } else if (this.options?.mode === "save") {
          this.handleSubmitSave(false);
        } else {
          this.handleSubmitOpen();
        }
      });
    }
  };

  // extension-src/cronometer/directRpcProtocol.ts
  var CRONOMETER_MODULE_BASE = "https://cronometer.com/cronometer/";
  var CRONOMETER_RPC_SERVICE = "com.cronometer.shared.rpc.CronometerService";
  var DEFAULT_GWT_STRONG_NAME = "C52D2FBC7F9F1326C3AAC17D1EC705B5";
  var DEFAULT_ADD_ENTRY_CHANGE_TYPE = "com.cronometer.shared.entries.changes.AddEntryChange/3949104564";
  var DEFAULT_SERVING_TYPE = "com.cronometer.shared.entries.models.Serving/2895043750";
  var DEFAULT_DAY_TYPE = "com.cronometer.shared.entries.models.Day/782579793";
  var DEFAULT_TIME_TYPE = "com.cronometer.shared.entries.models.Time/1552252503";
  var UNIT_ALIASES = {
    g: ["g", "gram", "grams"],
    gram: ["g", "gram", "grams"],
    grams: ["g", "gram", "grams"],
    oz: ["oz", "ounce", "ounces"],
    ounce: ["oz", "ounce", "ounces"],
    ounces: ["oz", "ounce", "ounces"],
    ml: ["ml", "milliliter", "milliliters", "millilitre", "millilitres"],
    tsp: ["tsp", "teaspoon", "teaspoons"],
    tbsp: ["tbsp", "tablespoon", "tablespoons"],
    cup: ["cup", "cups"],
    serving: ["serving", "servings"]
  };
  function packGroupOrder(group, order) {
    const safeGroup = Math.max(0, Math.min(65535, Math.trunc(group)));
    const safeOrder = Math.max(0, Math.min(65535, Math.trunc(order)));
    return (safeGroup << 16 | safeOrder) >>> 0;
  }
  function unpackGroupOrder(packed) {
    const normalized = Math.trunc(packed) >>> 0;
    return {
      group: normalized >>> 16 & 65535,
      order: normalized & 65535
    };
  }
  function parseGwtRpcContextFromBody(body) {
    if (typeof body !== "string" || !body.startsWith("7|0|")) return {};
    const parts = body.split("|");
    const strCount = Number.parseInt(parts[2] ?? "", 10);
    if (!Number.isInteger(strCount) || strCount < 4 || parts.length < 3 + strCount + 5) {
      return {};
    }
    const table = parts.slice(3, 3 + strCount);
    if (table[2] !== CRONOMETER_RPC_SERVICE) {
      return {};
    }
    const result = {};
    if (table[0] && /^https:\/\/cronometer\.com\/cronometer\/$/i.test(table[0])) {
      result.moduleBase = table[0];
    }
    if (table[1] && /^[0-9A-Fa-f]{32}$/.test(table[1])) {
      result.gwtStrongName = table[1];
    }
    for (const entry of table) {
      if (entry.startsWith("com.cronometer.shared.entries.changes.AddEntryChange/")) {
        result.addEntryChangeType = entry;
      } else if (entry.startsWith("com.cronometer.shared.entries.models.Serving/")) {
        result.servingType = entry;
      } else if (entry.startsWith("com.cronometer.shared.entries.models.Day/")) {
        result.dayType = entry;
      } else if (entry.startsWith("com.cronometer.shared.entries.models.Time/")) {
        result.timeType = entry;
      }
    }
    const data = parts.slice(3 + strCount);
    const paramCount = Number.parseInt(data[4] ?? "", 10);
    if (Number.isInteger(paramCount) && paramCount >= 1 && data.length >= 5 + paramCount * 2) {
      const typeIndices = data.slice(5, 5 + paramCount).map((n) => Number.parseInt(n, 10));
      const argStart = 5 + paramCount;
      const firstType = table[typeIndices[0] - 1] ?? "";
      if (firstType.startsWith("java.lang.String/")) {
        const tokenIdx = Number.parseInt(data[argStart] ?? "", 10);
        const candidateToken = table[tokenIdx - 1] ?? "";
        if (/^[0-9a-f]{24,64}$/i.test(candidateToken)) {
          result.authToken = candidateToken;
        }
      }
      if (paramCount >= 2 && table[typeIndices[1] - 1] === "I") {
        const candidateUserId = Number.parseInt(data[argStart + 1] ?? "", 10);
        if (Number.isInteger(candidateUserId) && candidateUserId > 0) {
          result.userId = candidateUserId;
        }
      }
      if (table[3] === "updateDiary" && result.servingType && result.dayType) {
        const servingIdx = table.indexOf(result.servingType) + 1;
        const dayIdx = table.indexOf(result.dayType) + 1;
        const searchStart = argStart + 2;
        for (let i = searchStart; i + 8 < data.length; i++) {
          if (Number.parseInt(data[i], 10) === servingIdx && Number.parseInt(data[i + 1], 10) === dayIdx) {
            const packed = Number.parseInt(data[i + 8] ?? "", 10);
            if (Number.isInteger(packed) && packed >= 0) {
              const unpacked = unpackGroupOrder(packed);
              result.lastGroup = unpacked.group;
              result.lastOrder = unpacked.order;
            }
            break;
          }
        }
      }
    }
    return result;
  }
  function selectBestFoodSearchResult(results, query) {
    if (!Array.isArray(results) || results.length === 0) return null;
    const nonRetired = results.filter((item) => !item.retired);
    const pool = nonRetired.length > 0 ? nonRetired : [...results];
    const wanted = query.trim().toLowerCase();
    if (!wanted) return pool[0] ?? null;
    const exact = pool.find(
      (item) => item.name.trim().toLowerCase() === wanted || (item.displayString ?? "").trim().toLowerCase() === wanted
    );
    if (exact) return exact;
    const startsWith = pool.find((item) => item.name.trim().toLowerCase().startsWith(wanted));
    if (startsWith) return startsWith;
    return pool[0] ?? null;
  }
  function selectBestMeasureId(measures, desiredUnit, defaultMeasureId) {
    const visible = measures.filter((m) => !m.hidden);
    const pool = visible.length > 0 ? visible : [...measures];
    const wanted = desiredUnit.trim().toLowerCase();
    if (!wanted) {
      return defaultMeasureId ?? pool[0]?.id ?? null;
    }
    const aliasCandidates = UNIT_ALIASES[wanted] ?? [wanted];
    for (const candidate of aliasCandidates) {
      const exact = pool.find((m) => m.name.trim().toLowerCase() === candidate);
      if (exact) return exact.id;
    }
    for (const candidate of aliasCandidates) {
      const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const boundaryRegex = new RegExp(`(^|[\\s,(])${escaped}([\\s,)]|$)`, "i");
      const boundaryMatch = pool.find((m) => boundaryRegex.test(m.name));
      if (boundaryMatch) return boundaryMatch.id;
    }
    const substringMatch = pool.find((m) => m.name.toLowerCase().includes(wanted));
    if (substringMatch) return substringMatch.id;
    return defaultMeasureId ?? pool[0]?.id ?? null;
  }
  function buildUpdateDiaryPayload(params) {
    if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
      throw new ValidationError("Invalid or missing Cronometer session authToken.", "authToken");
    }
    if (!Number.isInteger(params.userId) || params.userId <= 0) {
      throw new ValidationError("Invalid Cronometer userId.", "userId");
    }
    if (!Number.isInteger(params.foodId) || params.foodId <= 0) {
      throw new ValidationError("Invalid Cronometer foodId.", "foodId");
    }
    if (!Number.isInteger(params.measureId) || params.measureId <= 0) {
      throw new ValidationError("Invalid Cronometer measureId.", "measureId");
    }
    if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
      throw new ValidationError("Quantity must be a positive finite number.", "quantity");
    }
    if (!Number.isInteger(params.day) || params.day < 1 || params.day > 31 || !Number.isInteger(params.month) || params.month < 1 || params.month > 12 || !Number.isInteger(params.year) || params.year < 2e3) {
      throw new ValidationError("Invalid Cronometer diary date.", "date");
    }
    const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
    const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
    const addEntryChangeType = params.addEntryChangeType || DEFAULT_ADD_ENTRY_CHANGE_TYPE;
    const servingType = params.servingType || DEFAULT_SERVING_TYPE;
    const dayType = params.dayType || DEFAULT_DAY_TYPE;
    const timeType = params.timeType || DEFAULT_TIME_TYPE;
    const packedGroupOrder = packGroupOrder(params.group, params.order);
    const safeHour = Math.max(0, Math.min(23, Math.trunc(params.hour)));
    const safeMinute = Math.max(0, Math.min(59, Math.trunc(params.minute)));
    const safeSecond = Math.max(0, Math.min(59, Math.trunc(params.second)));
    const stringTable = [
      moduleBase,
      gwtStrongName,
      CRONOMETER_RPC_SERVICE,
      "updateDiary",
      "java.lang.String/2004016611",
      "I",
      "java.util.List",
      params.authToken,
      "java.util.Collections$SingletonList/1586180994",
      addEntryChangeType,
      servingType,
      dayType,
      timeType
    ];
    const dataTail = [
      1,
      2,
      3,
      4,
      3,
      5,
      6,
      7,
      8,
      params.userId,
      9,
      10,
      1,
      1,
      11,
      12,
      params.day,
      params.month,
      params.year,
      1,
      1,
      0,
      packedGroupOrder,
      13,
      safeHour,
      safeMinute,
      safeSecond,
      0,
      params.quantity,
      params.foodId,
      "A",
      params.measureId,
      0
    ];
    return `7|0|${stringTable.length}|${stringTable.join("|")}|${dataTail.join("|")}|`;
  }
  function buildGetDayInfoPayload(params) {
    if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
      throw new ValidationError("Invalid or missing Cronometer session authToken.", "authToken");
    }
    if (!Number.isInteger(params.userId) || params.userId <= 0) {
      throw new ValidationError("Invalid Cronometer userId.", "userId");
    }
    if (!Number.isInteger(params.day) || params.day < 1 || params.day > 31 || !Number.isInteger(params.month) || params.month < 1 || params.month > 12 || !Number.isInteger(params.year) || params.year < 2e3 || params.year > 2199) {
      throw new ValidationError("Invalid Cronometer diary date.", "date");
    }
    const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
    const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
    const dayType = params.dayType || DEFAULT_DAY_TYPE;
    const stringTable = [
      moduleBase,
      gwtStrongName,
      CRONOMETER_RPC_SERVICE,
      "getDayInfo",
      "java.lang.String/2004016611",
      dayType,
      "I",
      params.authToken
    ];
    const dataTail = [
      1,
      2,
      3,
      4,
      3,
      5,
      6,
      7,
      8,
      6,
      params.day,
      params.month,
      params.year,
      params.userId
    ];
    return `7|0|${stringTable.length}|${stringTable.join("|")}|${dataTail.join("|")}|`;
  }
  function parseYyyyMmDdParts(dateStr, fallbackDate = /* @__PURE__ */ new Date()) {
    const match = String(dateStr || "").match(/^(\d{4})(\d{2})(\d{2})$/);
    if (match) {
      const year = Number.parseInt(match[1], 10);
      const month = Number.parseInt(match[2], 10);
      const day = Number.parseInt(match[3], 10);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return { day, month, year };
      }
    }
    return {
      day: fallbackDate.getDate(),
      month: fallbackDate.getMonth() + 1,
      year: fallbackDate.getFullYear()
    };
  }

  // extension-src/cronometer/apiProfiles.ts
  var WATCH_TARGET_LABELS = {
    foodSearch: "Food Search",
    foodData: "Food Data",
    addServing: "Add Serving",
    dayData: "Day / Diary Data",
    all: "All Cronometer Calls"
  };
  var WATCH_TARGET_HINTS = {
    foodSearch: "Open Add Food and type a search term in Cronometer",
    foodData: "Click a food you have not opened yet this session (or refresh first)",
    addServing: "Add any food serving to your diary in Cronometer",
    dayData: "Switch to another date in Cronometer to load a day",
    all: "Perform actions in Cronometer \u2014 capturing all API & RPC calls"
  };
  var MAX_RECENT_CAPTURES = 25;
  var MAX_PREVIEW_LEN = 2500;
  var SENSITIVE_HEADER_KEYS = /* @__PURE__ */ new Set(["authorization", "cookie", "set-cookie", "x-api-key"]);
  function createDefaultApiProfiles() {
    return {
      version: 1,
      foodSearch: {
        urlTemplate: "https://cronometer.com/api/v3/user/{userId}/food-search/string",
        method: "GET",
        queryParam: "query",
        staticParams: {
          maxResults: "50",
          sources: "All",
          categoryId: "0",
          selectedTab: "ALL",
          type: "All"
        },
        responseKeys: ["id", "name", "displayString", "measureId", "source"],
        updatedAt: null
      },
      foodData: {
        urlTemplate: "https://cronometer.com/api/v3/food/{foodId}",
        method: "GET",
        responseKeys: ["id", "name", "defaultMeasureId", "measures", "nutrients"],
        updatedAt: null
      },
      addServing: {
        rpcUrl: "https://cronometer.com/cronometer/app",
        moduleBase: CRONOMETER_MODULE_BASE,
        gwtStrongName: DEFAULT_GWT_STRONG_NAME,
        rpcMethod: "updateDiary",
        addEntryChangeType: DEFAULT_ADD_ENTRY_CHANGE_TYPE,
        servingType: DEFAULT_SERVING_TYPE,
        dayType: DEFAULT_DAY_TYPE,
        timeType: DEFAULT_TIME_TYPE,
        updatedAt: null
      },
      dayData: {
        rpcUrl: "https://cronometer.com/cronometer/app",
        moduleBase: CRONOMETER_MODULE_BASE,
        gwtStrongName: DEFAULT_GWT_STRONG_NAME,
        rpcMethod: "getDayInfo",
        updatedAt: null
      },
      recentCaptures: []
    };
  }
  function mergeStoredApiProfiles(raw) {
    const defaults = createDefaultApiProfiles();
    if (!raw || typeof raw !== "object") return defaults;
    const obj = raw;
    return {
      version: 1,
      foodSearch: obj.foodSearch && typeof obj.foodSearch === "object" ? {
        ...defaults.foodSearch,
        ...obj.foodSearch,
        staticParams: obj.foodSearch.staticParams && typeof obj.foodSearch.staticParams === "object" ? { ...obj.foodSearch.staticParams } : defaults.foodSearch.staticParams,
        responseKeys: Array.isArray(obj.foodSearch.responseKeys) ? obj.foodSearch.responseKeys.filter((k) => typeof k === "string") : defaults.foodSearch.responseKeys
      } : defaults.foodSearch,
      foodData: obj.foodData && typeof obj.foodData === "object" ? {
        ...defaults.foodData,
        ...obj.foodData,
        responseKeys: Array.isArray(obj.foodData.responseKeys) ? obj.foodData.responseKeys.filter((k) => typeof k === "string") : defaults.foodData.responseKeys
      } : defaults.foodData,
      addServing: obj.addServing && typeof obj.addServing === "object" ? { ...defaults.addServing, ...obj.addServing } : defaults.addServing,
      dayData: obj.dayData && typeof obj.dayData === "object" ? { ...defaults.dayData, ...obj.dayData } : defaults.dayData,
      recentCaptures: Array.isArray(obj.recentCaptures) ? obj.recentCaptures.filter((item) => Boolean(item && typeof item === "object" && typeof item.url === "string")).slice(0, MAX_RECENT_CAPTURES) : []
    };
  }
  function extractGwtRpcMethodName(body) {
    if (typeof body !== "string" || !body.startsWith("7|0|")) return void 0;
    const parts = body.split("|");
    const method = parts[6]?.trim();
    return method && /^[A-Za-z_][A-Za-z0-9_]*$/.test(method) ? method : void 0;
  }
  function redactGwtRpcBody(body, explicitToken) {
    if (typeof body !== "string" || !body) return "";
    let result = body;
    const parsed = parseGwtRpcContextFromBody(body);
    const tokensToMask = [explicitToken, parsed.authToken].filter(
      (token) => typeof token === "string" && token.length >= 16
    );
    for (const token of tokensToMask) {
      result = result.split(token).join("<REDACTED_AUTH_TOKEN>");
    }
    if (result.startsWith("7|0|") && !result.includes("<REDACTED_AUTH_TOKEN>")) {
      const parts = result.split("|");
      const strCount = Number.parseInt(parts[2] ?? "", 10);
      if (Number.isInteger(strCount) && strCount > 4) {
        const end = Math.min(parts.length, 3 + strCount);
        for (let i = 5; i < end; i++) {
          if (/^[0-9a-f]{32}$/.test(parts[i])) {
            parts[i] = "<REDACTED_AUTH_TOKEN>";
          }
        }
        result = parts.join("|");
      }
    }
    return result;
  }
  function redactTrace(trace) {
    const safeHeaders = {};
    for (const [k, v] of Object.entries(trace.requestHeaders || {})) {
      if (!SENSITIVE_HEADER_KEYS.has(k.toLowerCase())) {
        safeHeaders[k] = v;
      }
    }
    const rawBody = trace.requestBody;
    const safeBody = typeof rawBody === "string" ? (rawBody.startsWith("7|0|") ? redactGwtRpcBody(rawBody) : rawBody).slice(0, MAX_PREVIEW_LEN) : void 0;
    return {
      ...trace,
      requestHeaders: safeHeaders,
      requestBody: safeBody,
      responsePreview: typeof trace.responsePreview === "string" ? trace.responsePreview.slice(0, MAX_PREVIEW_LEN) : void 0
    };
  }
  function isCronometerApiUrl(url) {
    try {
      const parsed = new URL(url, "https://cronometer.com");
      if (!/(^|\.)cronometer\.com$/i.test(parsed.hostname)) return false;
      return parsed.pathname.startsWith("/api/") || parsed.pathname.includes("/cronometer/app");
    } catch {
      return false;
    }
  }
  function classifyCronometerTrace(trace) {
    let pathname = "";
    try {
      const parsed = new URL(trace.url, "https://cronometer.com");
      if (!/(^|\.)cronometer\.com$/i.test(parsed.hostname)) return null;
      pathname = parsed.pathname;
    } catch {
      return null;
    }
    if (/\/api\/v\d+\/(?:user\/\d+\/)?food-search/i.test(pathname)) {
      return "foodSearch";
    }
    if (/\/api\/v\d+\/food\/\d+\/?$/i.test(pathname)) {
      return "foodData";
    }
    if (pathname.includes("/cronometer/app") && typeof trace.requestBody === "string") {
      const rpcMethod = extractGwtRpcMethodName(trace.requestBody);
      if (rpcMethod === "updateDiary" || trace.requestBody.includes("AddEntryChange/")) {
        return "addServing";
      }
      if (rpcMethod && /^(get|load|fetch|read).*(day|diary|serving|summary|entries)/i.test(rpcMethod)) {
        return "dayData";
      }
    }
    if (/\/api\/v\d+\/(?:user\/\d+\/)?(?:diary|day)/i.test(pathname)) {
      return "dayData";
    }
    return null;
  }
  function inspectJsonKeys(preview) {
    if (!preview) return [];
    try {
      const parsed = JSON.parse(preview);
      const sample = Array.isArray(parsed) ? parsed[0] : parsed;
      if (sample && typeof sample === "object" && !Array.isArray(sample)) {
        return Object.keys(sample).slice(0, 20);
      }
    } catch {
      const keys = /* @__PURE__ */ new Set();
      const matches = preview.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g);
      for (const m of matches) {
        keys.add(m[1]);
        if (keys.size >= 16) break;
      }
      return Array.from(keys);
    }
    return [];
  }
  function readHeaderCaseInsensitive(headers, name) {
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return void 0;
  }
  function applyTraceToApiProfiles(current, rawTrace, watchTarget) {
    if (!isCronometerApiUrl(rawTrace.url)) {
      return { updated: false, matchedKind: null, nextProfiles: current, summary: "" };
    }
    const rpcMethod = rawTrace.rpcMethod ?? (rawTrace.requestBody ? extractGwtRpcMethodName(rawTrace.requestBody) : void 0);
    const classified = classifyCronometerTrace(rawTrace);
    if (watchTarget !== "all" && classified !== watchTarget) {
      return { updated: false, matchedKind: null, nextProfiles: current, summary: "" };
    }
    const safeTrace = redactTrace({
      ...rawTrace,
      rpcMethod,
      matchedTarget: classified ?? void 0
    });
    const next = {
      ...current,
      foodSearch: { ...current.foodSearch, staticParams: { ...current.foodSearch.staticParams } },
      foodData: { ...current.foodData },
      addServing: { ...current.addServing },
      dayData: { ...current.dayData },
      recentCaptures: [safeTrace, ...current.recentCaptures].slice(0, MAX_RECENT_CAPTURES)
    };
    const nowIso = safeTrace.timestamp || (/* @__PURE__ */ new Date()).toISOString();
    let summary = `Captured ${safeTrace.method} ${safeTrace.rpcMethod ? `RPC ${safeTrace.rpcMethod}` : safeTrace.url}`;
    if (classified === "foodSearch") {
      const parsedUrl = new URL(rawTrace.url, "https://cronometer.com");
      const urlTemplate = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/user\/\d+\//i, "/user/{userId}/")}`;
      const staticParams = {};
      let queryParam = current.foodSearch.queryParam || "query";
      for (const [key, value] of parsedUrl.searchParams.entries()) {
        if (/^(query|q|search|term)$/i.test(key)) {
          queryParam = key;
        } else {
          staticParams[key] = value;
        }
      }
      const keys = inspectJsonKeys(rawTrace.responsePreview);
      next.foodSearch = {
        urlTemplate,
        method: rawTrace.method.toUpperCase() || "GET",
        queryParam,
        staticParams,
        responseKeys: keys.length > 0 ? keys : current.foodSearch.responseKeys,
        updatedAt: nowIso,
        sampleUrl: rawTrace.url,
        sampleResponsePreview: safeTrace.responsePreview
      };
      summary = `Updated Food Search profile (${urlTemplate})`;
    } else if (classified === "foodData") {
      const parsedUrl = new URL(rawTrace.url, "https://cronometer.com");
      const urlTemplate = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/food\/\d+\/?$/i, "/food/{foodId}")}`;
      const keys = inspectJsonKeys(rawTrace.responsePreview);
      next.foodData = {
        urlTemplate,
        method: rawTrace.method.toUpperCase() || "GET",
        responseKeys: keys.length > 0 ? keys : current.foodData.responseKeys,
        updatedAt: nowIso,
        sampleUrl: rawTrace.url,
        sampleResponsePreview: safeTrace.responsePreview
      };
      summary = `Updated Food Data profile (${urlTemplate})`;
    } else if (classified === "addServing" && rawTrace.requestBody) {
      const parsedCtx = parseGwtRpcContextFromBody(rawTrace.requestBody);
      const perm = readHeaderCaseInsensitive(rawTrace.requestHeaders, "x-gwt-permutation");
      const modBase = readHeaderCaseInsensitive(rawTrace.requestHeaders, "x-gwt-module-base") || parsedCtx.moduleBase;
      next.addServing = {
        rpcUrl: rawTrace.url.split("?")[0],
        moduleBase: modBase || current.addServing.moduleBase,
        gwtStrongName: parsedCtx.gwtStrongName || current.addServing.gwtStrongName,
        gwtPermutation: perm || current.addServing.gwtPermutation,
        rpcMethod: rpcMethod || current.addServing.rpcMethod,
        addEntryChangeType: parsedCtx.addEntryChangeType || current.addServing.addEntryChangeType,
        servingType: parsedCtx.servingType || current.addServing.servingType,
        dayType: parsedCtx.dayType || current.addServing.dayType,
        timeType: parsedCtx.timeType || current.addServing.timeType,
        updatedAt: nowIso,
        sampleBodyRedacted: safeTrace.requestBody,
        sampleResponsePreview: safeTrace.responsePreview
      };
      summary = `Updated Add Serving RPC profile (${next.addServing.rpcMethod})`;
    } else if (classified === "dayData") {
      const parsedCtx = rawTrace.requestBody ? parseGwtRpcContextFromBody(rawTrace.requestBody) : {};
      const perm = readHeaderCaseInsensitive(rawTrace.requestHeaders, "x-gwt-permutation");
      const modBase = readHeaderCaseInsensitive(rawTrace.requestHeaders, "x-gwt-module-base") || parsedCtx.moduleBase;
      next.dayData = {
        rpcUrl: rawTrace.url.split("?")[0],
        moduleBase: modBase || current.dayData.moduleBase,
        gwtStrongName: parsedCtx.gwtStrongName || current.dayData.gwtStrongName,
        gwtPermutation: perm || current.dayData.gwtPermutation,
        rpcMethod: rpcMethod || current.dayData.rpcMethod,
        updatedAt: nowIso,
        sampleBodyRedacted: safeTrace.requestBody,
        sampleResponsePreview: safeTrace.responsePreview
      };
      summary = `Updated Day / Diary Data profile (${next.dayData.rpcMethod})`;
    }
    return {
      updated: true,
      matchedKind: classified,
      nextProfiles: next,
      summary
    };
  }
  function buildFoodSearchUrl(profile, userId, query) {
    const base = profile.urlTemplate.replace("{userId}", encodeURIComponent(String(userId)));
    const url = new URL(base);
    url.searchParams.set(profile.queryParam || "query", query);
    for (const [k, v] of Object.entries(profile.staticParams || {})) {
      url.searchParams.set(k, v);
    }
    return url.toString();
  }
  function buildFoodDataUrl(profile, foodId) {
    return profile.urlTemplate.replace("{foodId}", encodeURIComponent(String(foodId)));
  }

  // extension-src/cronometer/configTransfer.ts
  function validateShortcodesMap(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new ValidationError("shortcodes.json must be a JSON object.", "shortcodes");
    }
    const result = {};
    for (const [key, entry] of Object.entries(raw)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new ValidationError(`Shortcode "${key}" must be an object.`, key);
      }
      const obj = entry;
      if (typeof obj.foodName !== "string" || !obj.foodName.trim()) {
        throw new ValidationError(`Shortcode "${key}" is missing a valid foodName.`, key);
      }
      const baseQty = Number(obj.baseQuantity ?? obj.defaultQuantity ?? 1);
      const defaultQty = Number(obj.defaultQuantity ?? obj.baseQuantity ?? 1);
      const normalized = {
        foodName: obj.foodName.trim(),
        baseQuantity: Number.isFinite(baseQty) && baseQty > 0 ? baseQty : 1,
        unit: typeof obj.unit === "string" && obj.unit.trim() ? obj.unit.trim() : "g",
        defaultQuantity: Number.isFinite(defaultQty) && defaultQty > 0 ? defaultQty : 1
      };
      result[key.toLowerCase()] = normalized;
    }
    return result;
  }

  // extension-src/cronometer/svgIcons.ts
  var CUSTOM_RECIPE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="#0d7a5f" style="vertical-align: middle; display: inline-block;"><path d="M11 9H9V2H7v7H5V2H3v7c0 2.12 1.66 3.84 3.75 3.97V22h2.5v-8.03C11.34 13.84 13 12.12 13 10V2h-2v7zm5-3v8h2.5v8H21V2c-2.76 0-5 2.24-5 4z"/></svg>';
  var EXERCISE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="#00acc1" style="vertical-align: middle; display: inline-block;"><path d="M13.49 5.48c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm-3.6 13.9 1-4.4 2.1 2v6h2v-7.5l-2.1-2 .6-3c1.3 1.5 3.3 2.5 5.5 2.5v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1l-5.2 2.2v4.7h2v-3.4l1.8-.7-1.6 8.1-4.9-1-.4 2 6.1 1.2z"/></svg>';
  var DETAIL_EXPORT_BASE_STYLE = `
<style>
  main#cronometerApp, #cronometerApp, main {
    max-width: 900px !important;
    margin-left: auto !important;
    margin-right: auto !important;
    width: 100% !important;
  }
  .icon-custom-recipe, .icon-recipe, [class*='icon-custom-recipe'], [class*='icon-recipe'] {
    display: inline-block !important;
    width: 16px !important;
    height: 16px !important;
    min-width: 16px !important;
    min-height: 16px !important;
    vertical-align: middle !important;
    background-repeat: no-repeat !important;
    background-position: center !important;
    background-size: contain !important;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%230d7a5f'%3E%3Cpath d='M11 9H9V2H7v7H5V2H3v7c0 2.12 1.66 3.84 3.75 3.97V22h2.5v-8.03C11.34 13.84 13 12.12 13 10V2h-2v7zm5-3v8h2.5v8H21V2c-2.76 0-5 2.24-5 4z'/%3E%3C/svg%3E") !important;
  }
  .icon-custom-recipe:before, .icon-recipe:before, [class*='icon-custom-recipe']:before, [class*='icon-recipe']:before {
    content: '' !important;
  }
  .icon-exercise, [class*='icon-exercise'], [class*='icon-add-exercise'] {
    display: inline-block !important;
    width: 16px !important;
    height: 16px !important;
    min-width: 16px !important;
    min-height: 16px !important;
    vertical-align: middle !important;
    background-repeat: no-repeat !important;
    background-position: center !important;
    background-size: contain !important;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2300acc1'%3E%3Cpath d='M13.49 5.48c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm-3.6 13.9 1-4.4 2.1 2v6h2v-7.5l-2.1-2 .6-3c1.3 1.5 3.3 2.5 5.5 2.5v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1l-5.2 2.2v4.7h2v-3.4l1.8-.7-1.6 8.1-4.9-1-.4 2 6.1 1.2z'/%3E%3C/svg%3E") !important;
  }
  .icon-exercise:before, [class*='icon-exercise']:before {
    content: '' !important;
  }
</style>
`;

  // extension-src/cronometer/diaryExporter.ts
  var MONTH_MAP = {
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
  function formatYyyymmdd(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}${mm}${dd}`;
  }
  function parseCronometerDateText(rawDateText, now = /* @__PURE__ */ new Date()) {
    const trimmed = String(rawDateText || "").trim();
    if (!trimmed) return formatYyyymmdd(now);
    const lower = trimmed.toLowerCase();
    if (lower.includes("today")) {
      return formatYyyymmdd(now);
    }
    if (lower.includes("yesterday")) {
      const yesterday = new Date(now);
      yesterday.setDate(yesterday.getDate() - 1);
      return formatYyyymmdd(yesterday);
    }
    const match = trimmed.match(/([A-Za-z]+)\s+(\d{1,2})|(\d{1,2})\s+([A-Za-z]+)/);
    if (match) {
      const monthStr = (match[1] ?? match[4] ?? "").toLowerCase();
      const dayNum = Number.parseInt(match[2] ?? match[3] ?? "0", 10);
      if (MONTH_MAP[monthStr] !== void 0 && dayNum >= 1 && dayNum <= 31) {
        const yearMatch = trimmed.match(/\b(20\d\d)\b/);
        const year = yearMatch ? Number.parseInt(yearMatch[1], 10) : now.getFullYear();
        const mm = String(MONTH_MAP[monthStr] + 1).padStart(2, "0");
        const dd = String(dayNum).padStart(2, "0");
        return `${year}${mm}${dd}`;
      }
    }
    return formatYyyymmdd(now);
  }
  function getCronometerPageDateStr(doc = document, now = /* @__PURE__ */ new Date()) {
    const dateEl = doc.querySelector(
      ".diary-date-btn, [data-test='diary-date'], .date-btn, .diary-date"
    );
    let rawDateText = dateEl?.textContent?.trim() ?? "";
    if (!rawDateText) {
      const candidates = Array.from(doc.querySelectorAll("div, button, span, a"));
      const fallbackEl = candidates.find((el) => {
        const txt = el.textContent?.trim() ?? "";
        return typeof el.className === "string" && el.className.includes("date") && txt.length < 20;
      });
      if (fallbackEl?.textContent) {
        rawDateText = fallbackEl.textContent.trim();
      }
    }
    return parseCronometerDateText(rawDateText, now);
  }
  function normalizeFoodName(rawName, mappings, endings) {
    let cleaned = String(rawName || "unknown").trim();
    for (const ending of endings) {
      if (ending && cleaned.toLowerCase().endsWith(ending.toLowerCase())) {
        cleaned = cleaned.slice(0, cleaned.length - ending.length);
      }
    }
    if (mappings[cleaned]) {
      return mappings[cleaned];
    }
    const lowerCleaned = cleaned.toLowerCase();
    const matchedKey = Object.keys(mappings).find((k) => k.toLowerCase() === lowerCleaned);
    return matchedKey ? mappings[matchedKey] : cleaned;
  }
  function scrapeDiaryRows(selector, mappings, endings, doc = document) {
    const tableRows = doc.querySelectorAll(selector);
    const rows = [];
    let currentMeal = "unknown";
    for (const row of Array.from(tableRows)) {
      const mealTitleEl = row.querySelector(".diary-group-title");
      if (mealTitleEl?.textContent) {
        currentMeal = mealTitleEl.textContent.trim();
        continue;
      }
      const tds = row.querySelectorAll("td, div.cell");
      if (!tds || tds.length < 5) continue;
      const timeEl = row.querySelector(".diary-time") || tds[0];
      const time = timeEl?.textContent?.trim() || "unknown";
      const html = row.innerHTML.toLowerCase();
      let type = "food";
      if (html.includes("icon-add-biometric") || html.includes("biometric")) {
        type = "biometric";
      } else if (html.includes("icon-exercise") || html.includes("exercise") || html.includes("-kcal")) {
        type = "exercise";
      } else if (html.includes("icon-notes") || html.includes("note")) {
        type = "note";
      }
      const nameDiv = row.querySelector(".diary-description, .food-name") || tds[2];
      const rawName = nameDiv?.textContent?.trim() || "unknown";
      const name = normalizeFoodName(rawName, mappings, endings);
      const amtDiv = row.querySelector(".amount, .diary-amount") || tds[3];
      let value = Number.parseFloat(amtDiv?.textContent || "") || 0;
      if (value === 0 && amtDiv) {
        const input = amtDiv.querySelector("input");
        if (input?.value) {
          value = Number.parseFloat(input.value) || 0;
        }
      }
      const unitDiv = row.querySelector(".unit, .diary-unit") || tds[4];
      const unit = unitDiv?.textContent?.trim() || "unknown";
      const calDiv = row.querySelector(".energy, .diary-energy, .calories") || tds[5];
      const calories = Number.parseFloat(calDiv?.textContent || "") || 0;
      rows.push({ meal: currentMeal, time, type, name, value, unit, calories });
    }
    return rows;
  }
  function scrapeMacroTargets(doc = document) {
    const getPercent = (className) => {
      const titleDiv = doc.querySelector(`div.${className}.totals-title`);
      const percentDiv = titleDiv?.parentElement?.querySelector("div.totals-percent");
      return percentDiv?.textContent?.trim() || "0%";
    };
    let saturatedFat = "0g";
    const nutrientNames = Array.from(doc.querySelectorAll("div.nutrient-name"));
    const satFatDiv = nutrientNames.find((div) => div.textContent?.includes("Saturated"));
    const parentTd = satFatDiv?.closest("td");
    const valueTd = parentTd?.parentElement?.querySelector("td.targets-table-number");
    if (valueTd?.textContent) {
      saturatedFat = `${valueTd.textContent.trim()}g`;
    }
    return {
      fatPercent: getPercent("fat"),
      carbsPercent: getPercent("carbs"),
      proteinPercent: getPercent("protein"),
      saturatedFat
    };
  }
  var KJ_PER_KCAL = 4.184;
  var MIN_SCRAPED_ENERGY_TARGET_KCAL = 100;
  var MAX_SCRAPED_ENERGY_TARGET_KCAL = 25e3;
  function normalizeParsedEnergyTargetKcal(rawNumber, rawUnit) {
    const numeric = Number.parseFloat(String(rawNumber || "").replace(/,/g, ""));
    if (!Number.isFinite(numeric) || numeric <= 0) return null;
    const kcal = rawUnit.toLowerCase() === "kj" ? numeric / KJ_PER_KCAL : numeric;
    const rounded = Math.round(kcal);
    if (rounded < MIN_SCRAPED_ENERGY_TARGET_KCAL || rounded > MAX_SCRAPED_ENERGY_TARGET_KCAL) {
      return null;
    }
    return rounded;
  }
  function parseEnergyTargetBarText(rawText) {
    const cleaned = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!cleaned) return null;
    const match = cleaned.match(/\d[\d.,]*(?:\s*\([^)]*\))?\s*\/\s*(\d[\d.,]*)\s*(kcal|kj)\b/i);
    if (!match) return null;
    return normalizeParsedEnergyTargetKcal(match[1], match[2]);
  }
  function parseEnergyTargetValueText(rawText) {
    const cleaned = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!cleaned) return null;
    const match = cleaned.match(/(\d[\d.,]*)\s*(kcal|kj)\b/i);
    if (!match) return null;
    return normalizeParsedEnergyTargetKcal(match[1], match[2]);
  }
  function scrapeDiaryCalorieTarget(doc = document) {
    const barEls = Array.from(doc.querySelectorAll('[class*="target-bar"]'));
    for (const el of barEls) {
      const parsed = parseEnergyTargetBarText(el.textContent ?? "");
      if (parsed !== null) return parsed;
    }
    const labelEls = Array.from(doc.querySelectorAll(".gwt-Label"));
    for (const el of labelEls) {
      const txt = (el.textContent ?? "").trim();
      if (!txt || txt.length > 80 || !txt.includes("/")) continue;
      const parsed = parseEnergyTargetBarText(txt);
      if (parsed !== null) return parsed;
    }
    return null;
  }
  function scrapeProfileCalorieTarget(doc = document) {
    const candidates = Array.from(doc.querySelectorAll(".gwt-Label, div"));
    for (const el of candidates) {
      if (el.children.length > 0) continue;
      const label = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!/^(?:custom\s+)?energy\s+target$/i.test(label)) continue;
      const siblingText = el.nextElementSibling?.textContent ?? "";
      const fromSibling = parseEnergyTargetValueText(siblingText);
      if (fromSibling !== null) return fromSibling;
      const parentText = el.parentElement?.textContent ?? "";
      const fromParent = parseEnergyTargetValueText(parentText);
      if (fromParent !== null) return fromParent;
    }
    return null;
  }
  function scrapeCronometerCalorieTarget(doc = document) {
    return scrapeDiaryCalorieTarget(doc) ?? scrapeProfileCalorieTarget(doc);
  }
  function buildDiarySummary(rows, drinks, macros) {
    const foodMap = /* @__PURE__ */ new Map();
    const normalizedDrinks = new Set(drinks.map((d) => d.trim().toLowerCase()));
    let weightEaten = 0;
    let caloriesEaten = 0;
    let totalExercise = 0;
    for (const row of rows) {
      if (row.type === "food") {
        const isNegativeAdj = row.name.toLowerCase().startsWith("negative adj");
        caloriesEaten += isNegativeAdj ? -row.calories : row.calories;
        const skipWeight = normalizedDrinks.has(row.name.trim().toLowerCase());
        if (!skipWeight && (row.unit === "g" || row.unit === "ml" || row.unit === "L")) {
          const multiplier = row.unit === "L" ? 1e3 : 1;
          const delta = row.value * multiplier;
          weightEaten += isNegativeAdj ? -delta : delta;
        }
        const key = `${row.name}|${row.time}|${row.unit}`;
        const existing = foodMap.get(key);
        if (!existing) {
          foodMap.set(key, { ...row });
        } else {
          existing.value += row.value;
          existing.calories += row.calories;
        }
      } else if (row.type === "exercise") {
        totalExercise += row.calories * -1;
      }
    }
    const finalFoods = Array.from(foodMap.values()).sort((a, b) => {
      if (a.time < b.time) return -1;
      if (a.time > b.time) return 1;
      const lowerA = a.name.toLowerCase();
      const lowerB = b.name.toLowerCase();
      if (lowerA < lowerB) return -1;
      if (lowerA > lowerB) return 1;
      return 0;
    });
    const lines = finalFoods.map(
      (f) => `${f.name} (${f.value}${f.unit} ${f.time} )`
    );
    const kcalPerG = weightEaten > 0 ? (caloriesEaten / weightEaten).toFixed(1) : "0.0";
    const netCalories = caloriesEaten - totalExercise;
    lines.push(`Weight eaten: ${Math.round(weightEaten)} g`);
    lines.push(`Calories eaten: ${Math.round(caloriesEaten)} kCal`);
    lines.push(`kcal/g: ${kcalPerG}`);
    lines.push(`Total exercise: ${Math.round(totalExercise)} kCal`);
    lines.push(`Net calories: ${Math.round(netCalories)} kCal`);
    lines.push(
      `Fat ${macros.fatPercent}, Carbs ${macros.carbsPercent}, Protein ${macros.proteinPercent}`
    );
    lines.push(`Saturated fat: ${macros.saturatedFat}`);
    return {
      text: lines.join("\n"),
      weightEaten,
      caloriesEaten,
      totalExercise,
      netCalories,
      groupedFoodCount: finalFoods.length
    };
  }
  var CronometerDetailExporter = class {
    constructor(folderStore) {
      this.folderStore = folderStore;
    }
    async writeSummaryFiles(params) {
      const { summaryText, dateStr, handle, detailFormat, hooks } = params;
      const summaryFileName = `${dateStr} summary.txt`;
      await this.folderStore.writeFile(handle, summaryFileName, summaryText);
      if (detailFormat === "pdf") {
        await new Promise((resolve) => window.setTimeout(resolve, 300));
        window.print();
        return { summaryFileName };
      }
      const detailFileName = `${dateStr} detail.html`;
      const html = await this.captureSanitizedDetailHtml(hooks);
      await this.folderStore.writeFile(handle, detailFileName, html);
      return { summaryFileName, detailFileName };
    }
    async captureSanitizedDetailHtml(hooks) {
      hooks.hideOverlayForCapture();
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      try {
        const clone = document.documentElement.cloneNode(true);
        clone.querySelectorAll("script, iframe").forEach((el) => el.remove());
        const removeSelectors = [
          ".calendar-sidebar",
          "[class*='calendar-sidebar']",
          "#navigation",
          "nav#sidebar",
          "#sidebar",
          "#cronometer-sc-sidebar",
          "#cronometer-sc-toggle",
          "[id^='cronometer-sc-']",
          "[class*='cronometer-sc-']"
        ];
        clone.querySelectorAll(removeSelectors.join(", ")).forEach((el) => el.remove());
        clone.querySelectorAll("body > div, div").forEach((div) => {
          const htmlDiv = div;
          if (htmlDiv.style && (htmlDiv.style.position === "fixed" || htmlDiv.style.zIndex === "1000000")) {
            htmlDiv.remove();
          }
        });
        clone.querySelectorAll(".energy-summary, [class*='energy-summary']").forEach((el) => {
          const parent = el.parentElement;
          const parentTag = parent?.tagName.toLowerCase();
          if (parent && parent !== clone && parentTag !== "body" && parentTag !== "html") {
            parent.remove();
          } else {
            el.remove();
          }
        });
        const iconClassesToRemove = [
          "icon-check-circle",
          "icon-chevron-left",
          "icon-calendar",
          "icon-chevron-right",
          "icon-chevron-down",
          "icon-question-circle"
        ];
        for (const cls of iconClassesToRemove) {
          clone.querySelectorAll(`[class*='${cls}']`).forEach((el) => el.remove());
        }
        clone.querySelectorAll(
          ".icon-custom-recipe, [class*='icon-custom-recipe'], .icon-recipe, [class*='icon-recipe']"
        ).forEach((el) => {
          const htmlEl = el;
          htmlEl.innerHTML = CUSTOM_RECIPE_SVG;
          htmlEl.style.display = "inline-block";
          htmlEl.style.width = "16px";
          htmlEl.style.height = "16px";
          htmlEl.style.verticalAlign = "middle";
        });
        clone.querySelectorAll(
          ".icon-exercise, [class*='icon-exercise'], [class*='icon-add-exercise']"
        ).forEach((el) => {
          const htmlEl = el;
          htmlEl.innerHTML = EXERCISE_SVG;
          htmlEl.style.display = "inline-block";
          htmlEl.style.width = "16px";
          htmlEl.style.height = "16px";
          htmlEl.style.verticalAlign = "middle";
        });
        const mainApp = clone.querySelector("main#cronometerApp, #cronometerApp, main");
        if (mainApp) {
          mainApp.style.maxWidth = "900px";
          mainApp.style.marginLeft = "auto";
          mainApp.style.marginRight = "auto";
          mainApp.style.width = "100%";
        }
        const cloneBody = clone.querySelector("body");
        if (cloneBody) {
          cloneBody.style.marginLeft = "0px";
          cloneBody.style.marginRight = "0px";
          cloneBody.style.width = "100%";
        }
        const stylesChunks = [DETAIL_EXPORT_BASE_STYLE];
        for (const sheet of Array.from(document.styleSheets)) {
          try {
            if (sheet.cssRules) {
              const rules = Array.from(sheet.cssRules).map((r) => r.cssText).join("\n");
              stylesChunks.push(`<style>${rules}</style>`);
            }
          } catch {
            if (sheet.href) {
              stylesChunks.push(`<link rel="stylesheet" href="${sheet.href}">`);
            }
          }
        }
        let head = clone.querySelector("head");
        if (!head) {
          head = document.createElement("head");
          clone.insertBefore(head, clone.firstChild);
        }
        const existingMeta = head.querySelector("meta[charset]");
        if (existingMeta) existingMeta.remove();
        head.insertAdjacentHTML("afterbegin", '<meta charset="utf-8">\n');
        head.insertAdjacentHTML("beforeend", stylesChunks.join("\n"));
        return `<!DOCTYPE html>
${clone.outerHTML}`;
      } finally {
        hooks.restoreOverlayAfterCapture();
      }
    }
  };

  // extension-src/cronometer/listRenderers.ts
  function extractLastTokenPrefix(inputVal) {
    if (!inputVal || inputVal.endsWith(" ")) return "";
    const tokens = inputVal.split(/\s+/);
    const lastToken = tokens[tokens.length - 1];
    if (!lastToken) return "";
    const codeMatch = lastToken.match(/[a-z]+/i);
    const invalidChars = lastToken.replace(/[a-z0-9.]/gi, "");
    return codeMatch && !invalidChars ? codeMatch[0].toLowerCase() : "";
  }
  function renderGlossaryList(params) {
    const { container, headingEl, shortcodes, inputVal, onRunCode } = params;
    container.innerHTML = "";
    const lookupPrefix = extractLastTokenPrefix(inputVal);
    const allCodes = Object.keys(shortcodes).sort();
    const codes = lookupPrefix ? allCodes.filter((code) => code.startsWith(lookupPrefix)) : allCodes;
    if (headingEl) {
      headingEl.textContent = lookupPrefix ? `Matching Shortcodes (${codes.length})` : `My Registered Shortcodes (${allCodes.length})`;
    }
    if (codes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "sc-glossary-empty";
      empty.style.cssText = "font-size: 11px; font-style: italic; text-align: center; padding: 12px;" + (lookupPrefix ? " color: #94a3b8;" : " color: #64748b;");
      empty.textContent = lookupPrefix ? `No registered shortcodes match typing search "${lookupPrefix}".` : "No shortcuts saved yet.";
      container.appendChild(empty);
      return;
    }
    for (const code of codes) {
      const data = shortcodes[code];
      const qty = data.defaultQuantity ?? data.baseQuantity ?? 1;
      const itemEl = document.createElement("div");
      itemEl.className = "sc-glossary-card";
      Object.assign(itemEl.style, {
        backgroundColor: "#334155",
        padding: "8px 10px",
        borderRadius: "6px",
        display: "flex",
        flexDirection: "column",
        gap: "3px",
        fontSize: "12px",
        borderLeft: "3px solid #4caf50",
        minWidth: "0"
      });
      itemEl.innerHTML = `
      <div class="sc-glossary-header" style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; min-width: 0;">
        <strong class="sc-glossary-code" style="font-family: 'JetBrains Mono', monospace; font-size: 13px; color: #4caf50;">${escapeHtml(code)}</strong>
        <span class="sc-glossary-qty" style="color: #cbd5e1; font-size: 10px;">${escapeHtml(qty)} ${escapeHtml(data.unit)}</span>
      </div>
      <div class="sc-glossary-name" style="color: #f1f5f9; text-overflow: ellipsis; overflow: hidden; white-space: nowrap; font-size: 11px; min-width: 0;" title="${escapeHtml(data.foodName)}">
        ${escapeHtml(data.foodName)}
      </div>
      <div class="sc-glossary-footer" style="display: flex; gap: 8px; justify-content: space-between; margin-top: 2px; border-top: 1px solid #475569; padding-top: 3px;">
        <button type="button" class="cronometer-sc-inject-btn" style="background: none; border: none; color: #4caf50; padding: 0; cursor: pointer; font-size: 10px; text-align: left; font-weight: 600;">\u26A1 Autolog</button>
      </div>
    `;
      itemEl.querySelector(".cronometer-sc-inject-btn")?.addEventListener("click", () => {
        onRunCode(code);
      });
      container.appendChild(itemEl);
    }
  }
  function createCompactRowActions(isConfirmingDelete, onEdit, onRequestDelete, onConfirmDelete) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "display: flex; gap: 4px; align-items: center; flex-shrink: 0;";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.title = "Edit";
    editBtn.textContent = "\u270F\uFE0F";
    editBtn.style.cssText = "background: none; border: none; color: #38bdf8; cursor: pointer; font-size: 12px; padding: 4px; line-height: 1;";
    editBtn.addEventListener("click", onEdit);
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    if (isConfirmingDelete) {
      delBtn.title = "Click again to confirm delete";
      delBtn.textContent = "Del?";
      delBtn.style.cssText = "background: #dc2626; border: none; color: #ffffff; cursor: pointer; font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 3px; line-height: 1.3;";
      delBtn.addEventListener("click", onConfirmDelete);
    } else {
      delBtn.title = "Delete";
      delBtn.innerHTML = "&times;";
      delBtn.style.cssText = "background: none; border: none; color: #ef4444; cursor: pointer; font-size: 15px; padding: 4px; line-height: 1;";
      delBtn.addEventListener("click", onRequestDelete);
    }
    wrap.appendChild(editBtn);
    wrap.appendChild(delBtn);
    return wrap;
  }
  function renderManageShortcodesList(params) {
    const {
      container,
      shortcodes,
      codeFilter,
      nameFilter,
      editingKey,
      pendingDeleteKey,
      onEdit,
      onRequestDelete,
      onConfirmDelete
    } = params;
    container.innerHTML = "";
    const cFilter = codeFilter.trim().toLowerCase();
    const nFilter = nameFilter.trim().toLowerCase();
    let codes = Object.keys(shortcodes).sort();
    if (cFilter) {
      codes = codes.filter((k) => k.toLowerCase().includes(cFilter));
    }
    if (nFilter) {
      codes = codes.filter((k) => shortcodes[k].foodName.toLowerCase().includes(nFilter));
    }
    if (codes.length === 0) {
      container.innerHTML = '<div class="sc-list-empty" style="color: #64748b; font-size: 11px; font-style: italic; text-align: center; padding: 12px;">No shortcuts saved yet.</div>';
      return;
    }
    for (const code of codes) {
      const data = shortcodes[code];
      const qty = data.defaultQuantity ?? data.baseQuantity ?? 1;
      const div = document.createElement("div");
      div.className = "sc-list-card";
      Object.assign(div.style, {
        backgroundColor: "rgba(15, 23, 42, 0.25)",
        border: editingKey === code ? "1px solid #3b82f6" : "1px solid #334155",
        padding: "6px 8px",
        borderRadius: "4px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: "8px",
        minWidth: "0"
      });
      const info = document.createElement("div");
      info.style.cssText = "min-width: 0; flex: 1;";
      info.innerHTML = `
      <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-bottom: 2px;">
        <strong class="sc-glossary-code" style="font-family: 'JetBrains Mono', monospace; font-size: 12px; color: #4caf50;">${escapeHtml(code)}</strong>
        <span class="sc-list-sub" style="color: #94a3b8; font-size: 10px;">(${escapeHtml(qty)} ${escapeHtml(data.unit)})</span>
      </div>
      <div class="sc-list-title" style="font-size: 11px; color: #cbd5e1; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;" title="${escapeHtml(data.foodName)}">${escapeHtml(data.foodName)}</div>
    `;
      div.appendChild(info);
      div.appendChild(
        createCompactRowActions(
          pendingDeleteKey === code,
          () => onEdit(code),
          () => onRequestDelete(code),
          () => onConfirmDelete(code)
        )
      );
      container.appendChild(div);
    }
  }
  function renderMappingsList(params) {
    const {
      container,
      mappings,
      sourceFilter,
      editingKey,
      pendingDeleteKey,
      onEdit,
      onRequestDelete,
      onConfirmDelete
    } = params;
    container.innerHTML = "";
    const filterVal = sourceFilter.trim().toLowerCase();
    let sourceKeys = Object.keys(mappings).sort();
    if (filterVal) {
      sourceKeys = sourceKeys.filter((k) => k.toLowerCase().includes(filterVal));
    }
    if (sourceKeys.length === 0) {
      container.innerHTML = '<div class="sc-list-empty" style="color: #64748b; font-size: 11px; font-style: italic; text-align: center; padding: 12px;">No mappings saved yet.</div>';
      return;
    }
    for (const sourceKey of sourceKeys) {
      const targetName = mappings[sourceKey];
      const div = document.createElement("div");
      div.className = "sc-list-card";
      Object.assign(div.style, {
        backgroundColor: "rgba(15, 23, 42, 0.25)",
        border: editingKey === sourceKey ? "1px solid #3b82f6" : "1px solid #334155",
        padding: "6px 8px",
        borderRadius: "4px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: "8px",
        minWidth: "0"
      });
      const info = document.createElement("div");
      info.style.cssText = "min-width: 0; flex: 1;";
      info.innerHTML = `
      <div class="sc-list-title" style="font-size: 11px; color: #cbd5e1; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;" title="${escapeHtml(sourceKey)}">${escapeHtml(sourceKey)}</div>
      <div class="sc-list-sub" style="color: #94a3b8; font-size: 10px; margin-top: 2px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">&rarr; ${escapeHtml(targetName)}</div>
    `;
      div.appendChild(info);
      div.appendChild(
        createCompactRowActions(
          pendingDeleteKey === sourceKey,
          () => onEdit(sourceKey),
          () => onRequestDelete(sourceKey),
          () => onConfirmDelete(sourceKey)
        )
      );
      container.appendChild(div);
    }
  }
  function renderSimpleStringList(params) {
    const {
      container,
      items,
      filterVal,
      emptyText,
      monospacePill = false,
      editingValue,
      pendingDeleteValue,
      onEdit,
      onRequestDelete,
      onConfirmDelete
    } = params;
    container.innerHTML = "";
    const lowerFilter = filterVal.toLowerCase();
    const filtered = lowerFilter ? items.filter((item) => item.toLowerCase().includes(lowerFilter)) : [...items];
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "sc-list-empty";
      empty.style.cssText = "color: #64748b; font-size: 11px; font-style: italic; text-align: center; padding: 12px;";
      empty.textContent = emptyText;
      container.appendChild(empty);
      return;
    }
    for (const val of filtered) {
      const div = document.createElement("div");
      div.className = "sc-list-card";
      Object.assign(div.style, {
        backgroundColor: "rgba(15, 23, 42, 0.25)",
        border: editingValue === val ? "1px solid #3b82f6" : "1px solid #334155",
        padding: "6px 8px",
        borderRadius: "4px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: "8px",
        minWidth: "0"
      });
      const wrap = document.createElement("div");
      wrap.style.cssText = "min-width: 0; flex: 1;";
      const label = document.createElement("div");
      label.className = monospacePill ? "sc-list-pill" : "sc-list-title";
      label.style.cssText = monospacePill ? "font-size: 11px; color: #cbd5e1; font-family: 'JetBrains Mono', monospace; background: #0f172a; padding: 2px 4px; border-radius: 3px; white-space: pre; overflow: hidden; text-overflow: ellipsis;" : "font-size: 11px; color: #cbd5e1; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;";
      label.textContent = val;
      wrap.appendChild(label);
      div.appendChild(wrap);
      div.appendChild(
        createCompactRowActions(
          pendingDeleteValue === val,
          () => onEdit(val),
          () => onRequestDelete(val),
          () => onConfirmDelete(val)
        )
      );
      container.appendChild(div);
    }
  }

  // extension-src/cronometer/iconEngine.ts
  var LUCIDE_COLOR_PRESETS = [
    { label: "Green", light: "#16a34a", dark: "#4ade80" },
    { label: "Forest Green", light: "#15803d", dark: "#4ade80" },
    { label: "Blue", light: "#2563eb", dark: "#60a5fa" },
    { label: "Navy Blue", light: "#1d4ed8", dark: "#93c5fd" },
    { label: "Red", light: "#dc2626", dark: "#f87171" },
    { label: "Crimson", light: "#b91c1c", dark: "#fca5a5" },
    { label: "Amber", light: "#a16207", dark: "#facc15" },
    { label: "Teal", light: "#0f766e", dark: "#2dd4bf" },
    { label: "Orange", light: "#c2410c", dark: "#fb923c" },
    { label: "Slate", light: "#475569", dark: "#cbd5e1" }
  ];
  var BUILTIN_LUCIDE_INNER_SVGS = {
    apple: '<path d="M12 6.528V3a1 1 0 0 1 1-1" /><path d="M18.237 21A15 15 0 0 0 22 11a6 6 0 0 0-10-4.472A6 6 0 0 0 2 11a15.1 15.1 0 0 0 3.763 10 3 3 0 0 0 3.648.648 5.5 5.5 0 0 1 5.178 0A3 3 0 0 0 18.237 21" />',
    "person-walking": '<path d="m17 21-1.774-4.119a2 2 0 0 0-.694-.85l-2.275-1.584a2 2 0 0 1-.74-2.317L13 8" /><path d="m6 21 2.429-1.62a2 2 0 0 0 .788-1.031l.442-1.325" /><path d="m7 12 1.16-2.32a2 2 0 0 1 1.046-.962l1.436-.575A2 2 0 0 1 11.385 8h2.174a2 2 0 0 1 1.897 1.367l.282.847a2 2 0 0 0 1.003 1.156L18 12" /><circle cx="14" cy="4" r="1" fill="currentColor" />',
    "square-pen": '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />'
  };
  var DEFAULT_ENTRY_TYPE_ICONS = {
    food: {
      kind: "lucide",
      value: "apple",
      lightColor: "#16a34a",
      darkColor: "#4ade80"
    },
    exercise: {
      kind: "lucide",
      value: "person-walking",
      lightColor: "#15803d",
      darkColor: "#4ade80"
    },
    note: {
      kind: "lucide",
      value: "square-pen",
      lightColor: "#a16207",
      darkColor: "#facc15"
    }
  };
  var LUCIDE_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  var SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
  var SAFE_SVG_TAGS = /* @__PURE__ */ new Set([
    "path",
    "circle",
    "rect",
    "line",
    "polyline",
    "polygon",
    "ellipse"
  ]);
  var SAFE_SVG_ATTRS = /* @__PURE__ */ new Set([
    "d",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "width",
    "height",
    "points",
    "fill"
  ]);
  function normalizeHex(value, fallback) {
    if (typeof value !== "string") return fallback;
    const trimmed = value.trim();
    if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
    const short = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
    if (short) {
      const [, r, g, b] = short;
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return fallback;
  }
  function isValidLucideIconName(name) {
    return typeof name === "string" && name.length > 0 && name.length <= 80 && LUCIDE_NAME_RE.test(name);
  }
  function sanitizeIconUrl(raw) {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2e5) return null;
    if (trimmed.toLowerCase().startsWith("data:")) {
      return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : null;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }
  function sanitizeLucideInnerSvg(rawSvg) {
    if (typeof rawSvg !== "string") return null;
    const stripped = rawSvg.replace(/<!--[\s\S]*?-->/g, "").trim();
    const innerMatch = stripped.match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/i);
    const body = (innerMatch ? innerMatch[1] : stripped).trim();
    if (!body || /<script|on[a-z]+\s*=|javascript:|href\s*=/i.test(body)) {
      return null;
    }
    const tagRegex = /<([a-z]+)\b([^>]*?)\s*\/?>/gi;
    const sanitizedParts = [];
    let match;
    while ((match = tagRegex.exec(body)) !== null) {
      const tag = match[1].toLowerCase();
      if (!SAFE_SVG_TAGS.has(tag)) return null;
      const rawAttrs = match[2];
      const attrRegex = /([a-z][a-z0-9-]*)\s*=\s*"([^"]*)"/gi;
      const cleanAttrs = [];
      let attrMatch;
      while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
        const attrName = attrMatch[1].toLowerCase();
        const attrVal = attrMatch[2].trim();
        if (!SAFE_SVG_ATTRS.has(attrName)) continue;
        if (attrName === "fill") {
          if (attrVal !== "none" && attrVal !== "currentColor") continue;
        } else if (!/^[0-9a-zA-Z.,\s+\-]+$/.test(attrVal)) {
          return null;
        }
        cleanAttrs.push(`${attrName}="${attrVal}"`);
      }
      if (cleanAttrs.length === 0) return null;
      sanitizedParts.push(`<${tag} ${cleanAttrs.join(" ")} />`);
    }
    if (sanitizedParts.length === 0) return null;
    return sanitizedParts.join("");
  }
  function validateIconRegexPattern(pattern) {
    const trimmed = String(pattern ?? "").trim();
    if (!trimmed) {
      return { valid: false, error: "Regular expression pattern is required." };
    }
    if (trimmed.length > 500) {
      return { valid: false, error: "Regular expression pattern must be 500 characters or fewer." };
    }
    try {
      new RegExp(trimmed, "i");
      return { valid: true, error: null };
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : "Invalid regular expression."
      };
    }
  }
  function escapeRegexLiteral(text) {
    return String(text ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function testIconRegexMatch(pattern, sampleName) {
    const check = validateIconRegexPattern(pattern);
    if (!check.valid) return false;
    try {
      return new RegExp(pattern.trim(), "i").test(sampleName);
    } catch {
      return false;
    }
  }
  function createDefaultDayViewIcons() {
    return {
      defaults: {
        food: { ...DEFAULT_ENTRY_TYPE_ICONS.food },
        exercise: { ...DEFAULT_ENTRY_TYPE_ICONS.exercise },
        note: { ...DEFAULT_ENTRY_TYPE_ICONS.note }
      },
      rules: []
    };
  }
  function cloneDayViewIcons(icons) {
    return {
      defaults: {
        food: { ...icons.defaults.food },
        exercise: { ...icons.defaults.exercise },
        note: { ...icons.defaults.note }
      },
      rules: icons.rules.map((rule) => ({
        ...rule,
        icon: { ...rule.icon }
      }))
    };
  }
  function normalizeIconSpec(raw, fallback) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ...fallback };
    }
    const obj = raw;
    const kind = obj.kind === "lucide" || obj.kind === "emoji" || obj.kind === "url" ? obj.kind : fallback.kind;
    if (kind === "lucide") {
      const rawName = typeof obj.value === "string" ? obj.value.trim().toLowerCase() : "";
      const value = isValidLucideIconName(rawName) ? rawName : fallback.kind === "lucide" ? fallback.value : "apple";
      const fallbackLight = fallback.lightColor ?? "#16a34a";
      const fallbackDark = fallback.darkColor ?? "#4ade80";
      return {
        kind: "lucide",
        value,
        lightColor: normalizeHex(obj.lightColor, fallbackLight),
        darkColor: normalizeHex(obj.darkColor, fallbackDark)
      };
    }
    if (kind === "emoji") {
      const rawEmoji = typeof obj.value === "string" ? obj.value.trim() : "";
      if (!rawEmoji || rawEmoji.length > 32) {
        return { ...fallback };
      }
      return { kind: "emoji", value: rawEmoji };
    }
    const safeUrl = sanitizeIconUrl(obj.value);
    if (!safeUrl) {
      return { ...fallback };
    }
    return { kind: "url", value: safeUrl };
  }
  function normalizeRuleTarget(raw) {
    return raw === "food" || raw === "exercise" || raw === "note" || raw === "any" ? raw : "any";
  }
  function normalizeDayViewIcons(raw, fallback = createDefaultDayViewIcons()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return cloneDayViewIcons(fallback);
    }
    const obj = raw;
    const rawDefaults = obj.defaults && typeof obj.defaults === "object" && !Array.isArray(obj.defaults) ? obj.defaults : null;
    const defaults = {
      food: normalizeIconSpec(rawDefaults?.food, fallback.defaults.food),
      exercise: normalizeIconSpec(rawDefaults?.exercise, fallback.defaults.exercise),
      note: normalizeIconSpec(rawDefaults?.note, fallback.defaults.note)
    };
    let rules = fallback.rules.map((r) => ({ ...r, icon: { ...r.icon } }));
    if (Array.isArray(obj.rules)) {
      const seenIds = /* @__PURE__ */ new Set();
      rules = [];
      for (let i = 0; i < obj.rules.length; i++) {
        const entry = obj.rules[i];
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const rObj = entry;
        const name = typeof rObj.name === "string" ? rObj.name.trim() : "";
        const pattern = typeof rObj.pattern === "string" ? rObj.pattern.trim() : "";
        if (!name || !validateIconRegexPattern(pattern).valid) continue;
        const target = normalizeRuleTarget(rObj.target);
        const fallbackIcon = target === "any" ? defaults.food : defaults[target];
        const icon = normalizeIconSpec(rObj.icon, fallbackIcon);
        let id = typeof rObj.id === "string" && rObj.id.trim() ? rObj.id.trim() : `icon-rule-${i + 1}`;
        while (seenIds.has(id)) {
          id = `${id}-${i + 1}`;
        }
        seenIds.add(id);
        rules.push({
          id,
          name: name.slice(0, 120),
          target,
          pattern,
          icon
        });
      }
    }
    return { defaults, rules };
  }
  function areIconSpecsEqual(a, b) {
    return a.kind === b.kind && a.value === b.value && (a.lightColor ?? "") === (b.lightColor ?? "") && (a.darkColor ?? "") === (b.darkColor ?? "");
  }
  function areDayViewIconsEqual(a, b) {
    if (!areIconSpecsEqual(a.defaults.food, b.defaults.food) || !areIconSpecsEqual(a.defaults.exercise, b.defaults.exercise) || !areIconSpecsEqual(a.defaults.note, b.defaults.note) || a.rules.length !== b.rules.length) {
      return false;
    }
    for (let i = 0; i < a.rules.length; i++) {
      const ra = a.rules[i];
      const rb = b.rules[i];
      if (ra.id !== rb.id || ra.name !== rb.name || ra.target !== rb.target || ra.pattern !== rb.pattern || !areIconSpecsEqual(ra.icon, rb.icon)) {
        return false;
      }
    }
    return true;
  }
  function createIconRuleId() {
    const rand = Math.random().toString(36).slice(2, 8);
    return `rule-${Date.now().toString(36)}-${rand}`;
  }
  function resolveEntryIcon(entry, config) {
    for (const rule of config.rules) {
      if (rule.target !== "any" && rule.target !== entry.kind) {
        continue;
      }
      try {
        if (new RegExp(rule.pattern, "i").test(entry.name)) {
          return rule.icon;
        }
      } catch {
      }
    }
    return config.defaults[entry.kind];
  }
  function getLucideSpecColor(spec, theme) {
    if (theme === "dark") {
      return normalizeHex(spec.darkColor, normalizeHex(spec.lightColor, "#4ade80"));
    }
    return normalizeHex(spec.lightColor, "#16a34a");
  }
  function renderIconSpecHtml(spec, options) {
    const size = options.size ?? 16;
    const extraClass = options.className ? ` ${escapeHtml(options.className)}` : "";
    if (spec.kind === "emoji") {
      return `<span class="sc-entry-icon sc-entry-icon-emoji${extraClass}" style="width: ${size}px; height: ${size}px; font-size: ${Math.max(12, size - 1)}px; line-height: 1;" aria-hidden="true">${escapeHtml(spec.value)}</span>`;
    }
    if (spec.kind === "url") {
      const safeUrl = sanitizeIconUrl(spec.value);
      if (safeUrl) {
        const fallbackHtml = options.fallbackSpec && options.fallbackSpec.kind !== "url" ? renderIconSpecHtml(options.fallbackSpec, {
          ...options,
          fallbackSpec: void 0
        }) : "";
        const encodedFallback = fallbackHtml ? escapeHtml(fallbackHtml) : "";
        return `<span class="sc-entry-icon sc-entry-icon-url-wrap${extraClass}" style="width: ${size}px; height: ${size}px;" data-sc-icon-fallback-html="${encodedFallback}" aria-hidden="true"><img class="sc-entry-icon-img" src="${escapeHtml(safeUrl)}" width="${size}" height="${size}" alt="" referrerpolicy="no-referrer" loading="lazy" /></span>`;
      }
    }
    const lucideName = spec.kind === "lucide" ? spec.value : "apple";
    const color = getLucideSpecColor(spec, options.theme);
    const resolvedInner = options.resolveLucideSvg(lucideName) ?? BUILTIN_LUCIDE_INNER_SVGS[lucideName] ?? BUILTIN_LUCIDE_INNER_SVGS.apple;
    return `<span class="sc-entry-icon sc-entry-icon-lucide${extraClass}" style="width: ${size}px; height: ${size}px; color: ${escapeHtml(color)};" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${resolvedInner}</svg></span>`;
  }

  // extension-src/cronometer/nutrientCatalog.ts
  var NUTRIENT_GROUPS = [
    { id: "carbohydrates", label: "Carbohydrates" },
    { id: "lipids", label: "Lipids" },
    { id: "vitamins", label: "Vitamins" },
    { id: "protein", label: "Protein" },
    { id: "minerals", label: "Minerals" }
  ];
  var NUTRIENT_CATALOG = [
    // Carbohydrates (16)
    { key: "carbs", name: "Carbs", group: "carbohydrates", indent: 0, defaultUnit: "g", apiId: 205, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "net_carbs", name: "Net Carbs", group: "carbohydrates", indent: 1, defaultUnit: "g", apiId: -1205, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "fiber", name: "Fiber", group: "carbohydrates", indent: 1, defaultUnit: "g", apiId: 291, defaultEnabled: true, defaultRda: 30, defaultMax: 150 },
    { key: "insoluble_fiber", name: "Insoluble Fiber", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 297, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "soluble_fiber", name: "Soluble Fiber", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 295, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "starch", name: "Starch", group: "carbohydrates", indent: 1, defaultUnit: "g", apiId: 209, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "sugars", name: "Sugars", group: "carbohydrates", indent: 1, defaultUnit: "g", apiId: 269, defaultEnabled: false, defaultRda: 40, defaultMax: 180 },
    { key: "allulose", name: "Allulose", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 10010, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "fructose", name: "Fructose", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 212, defaultEnabled: false, defaultRda: 10, defaultMax: 15 },
    { key: "galactose", name: "Galactose", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 287, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "glucose", name: "Glucose", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 211, defaultEnabled: false, defaultRda: 30, defaultMax: 50 },
    { key: "lactose", name: "Lactose", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 213, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "maltose", name: "Maltose", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 214, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "sucrose", name: "Sucrose", group: "carbohydrates", indent: 2, defaultUnit: "g", apiId: 210, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "added_sugars", name: "Added Sugars", group: "carbohydrates", indent: 1, defaultUnit: "g", apiId: 10007, defaultEnabled: false, defaultRda: null, defaultMax: 50 },
    { key: "sugar_alcohol", name: "Sugar Alcohol", group: "carbohydrates", indent: 1, defaultUnit: "g", apiId: 10009, defaultEnabled: false, defaultRda: null, defaultMax: null },
    // Lipids (14)
    { key: "fat", name: "Fat", group: "lipids", indent: 0, defaultUnit: "g", apiId: 204, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "monounsaturated", name: "Monounsaturated", group: "lipids", indent: 1, defaultUnit: "g", apiId: 645, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "polyunsaturated", name: "Polyunsaturated", group: "lipids", indent: 1, defaultUnit: "g", apiId: 646, defaultEnabled: false, defaultRda: 18, defaultMax: 180 },
    { key: "omega_3", name: "Omega-3", group: "lipids", indent: 2, defaultUnit: "g", apiId: 10001, defaultEnabled: true, defaultRda: 0.3, defaultMax: 20 },
    { key: "ala", name: "ALA", group: "lipids", indent: 3, defaultUnit: "g", apiId: 851, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "dha", name: "DHA", group: "lipids", indent: 3, defaultUnit: "g", apiId: 621, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "epa", name: "EPA", group: "lipids", indent: 3, defaultUnit: "g", apiId: 629, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "omega_6", name: "Omega-6", group: "lipids", indent: 2, defaultUnit: "g", apiId: 10002, defaultEnabled: true, defaultRda: 8, defaultMax: 40 },
    { key: "aa", name: "AA", group: "lipids", indent: 3, defaultUnit: "g", apiId: 855, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "la", name: "LA", group: "lipids", indent: 3, defaultUnit: "g", apiId: 675, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "saturated", name: "Saturated", group: "lipids", indent: 1, defaultUnit: "g", apiId: 606, defaultEnabled: true, defaultRda: 20, defaultMax: 20 },
    { key: "trans_fats", name: "Trans-Fats", group: "lipids", indent: 1, defaultUnit: "g", apiId: 605, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "cholesterol", name: "Cholesterol", group: "lipids", indent: 0, defaultUnit: "mg", apiId: 601, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "phytosterol", name: "Phytosterol", group: "lipids", indent: 0, defaultUnit: "mg", apiId: 636, defaultEnabled: false, defaultRda: null, defaultMax: null },
    // Vitamins (23)
    { key: "b1", name: "B1 (Thiamine)", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 404, defaultEnabled: true, defaultRda: 0.9, defaultMax: 6 },
    { key: "b2", name: "B2 (Riboflavin)", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 405, defaultEnabled: true, defaultRda: 1.3, defaultMax: 5.1 },
    { key: "b3", name: "B3 (Niacin)", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 406, defaultEnabled: true, defaultRda: 16, defaultMax: 3e3 },
    { key: "b5", name: "B5 (Pantothenic Acid)", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 410, defaultEnabled: true, defaultRda: 5, defaultMax: 30 },
    { key: "b6", name: "B6 (Pyridoxine)", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 415, defaultEnabled: true, defaultRda: 1.4, defaultMax: 100 },
    { key: "b12", name: "B12 (Cobalamin)", group: "vitamins", indent: 0, defaultUnit: "\xB5g", apiId: 418, defaultEnabled: true, defaultRda: 1.5, defaultMax: 1e3 },
    { key: "biotin", name: "Biotin", group: "vitamins", indent: 0, defaultUnit: "\xB5g", apiId: 10012, defaultEnabled: false, defaultRda: 30, defaultMax: 900 },
    { key: "choline", name: "Choline", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 421, defaultEnabled: true, defaultRda: 400, defaultMax: 3500 },
    { key: "folate", name: "Folate", group: "vitamins", indent: 0, defaultUnit: "\xB5g", apiId: 417, defaultEnabled: true, defaultRda: 200, defaultMax: 1500 },
    {
      key: "vitamin_a",
      name: "Vitamin A",
      group: "vitamins",
      indent: 0,
      defaultUnit: "\xB5g",
      allowedUnits: ["\xB5g", "IU"],
      apiId: 320,
      unitApiIds: { "\xB5g": 320, IU: 318 },
      defaultEnabled: true,
      defaultRda: 700,
      defaultMax: 9e4
    },
    { key: "alpha_carotene", name: "Alpha-carotene", group: "vitamins", indent: 1, defaultUnit: "\xB5g", apiId: 322, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "beta_carotene", name: "Beta-carotene", group: "vitamins", indent: 1, defaultUnit: "\xB5g", apiId: 321, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "beta_cryptoxanthin", name: "Beta-cryptoxanthin", group: "vitamins", indent: 1, defaultUnit: "\xB5g", apiId: 334, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "lutein_zeaxanthin", name: "Lutein+Zeaxanthin", group: "vitamins", indent: 1, defaultUnit: "\xB5g", apiId: 338, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "lycopene", name: "Lycopene", group: "vitamins", indent: 1, defaultUnit: "\xB5g", apiId: 337, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "retinol", name: "Retinol", group: "vitamins", indent: 1, defaultUnit: "\xB5g", apiId: 319, defaultEnabled: true, defaultRda: 100, defaultMax: 3e3 },
    { key: "vitamin_c", name: "Vitamin C", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 401, defaultEnabled: true, defaultRda: 40, defaultMax: 2e3 },
    {
      key: "vitamin_d",
      name: "Vitamin D",
      group: "vitamins",
      indent: 0,
      defaultUnit: "IU",
      allowedUnits: ["IU", "\xB5g"],
      apiId: 324,
      unitApiIds: { IU: 324, "\xB5g": 328 },
      defaultEnabled: false,
      defaultRda: 1e3,
      defaultMax: 8e3
    },
    { key: "vitamin_e", name: "Vitamin E", group: "vitamins", indent: 0, defaultUnit: "mg", apiId: 323, defaultEnabled: true, defaultRda: 4, defaultMax: 1e3 },
    { key: "beta_tocopherol", name: "Beta Tocopherol", group: "vitamins", indent: 1, defaultUnit: "mg", apiId: 341, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "delta_tocopherol", name: "Delta Tocopherol", group: "vitamins", indent: 1, defaultUnit: "mg", apiId: 343, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "gamma_tocopherol", name: "Gamma Tocopherol", group: "vitamins", indent: 1, defaultUnit: "mg", apiId: 342, defaultEnabled: false, defaultRda: null, defaultMax: null },
    { key: "vitamin_k", name: "Vitamin K", group: "vitamins", indent: 0, defaultUnit: "\xB5g", apiId: 430, defaultEnabled: true, defaultRda: 60, defaultMax: 2e3 },
    // Protein (20)
    { key: "protein", name: "Protein", group: "protein", indent: 0, defaultUnit: "g", apiId: 203, defaultEnabled: true, defaultRda: 54, defaultMax: 150 },
    { key: "alanine", name: "Alanine", group: "protein", indent: 1, defaultUnit: "g", apiId: 513, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "arginine", name: "Arginine", group: "protein", indent: 1, defaultUnit: "g", apiId: 511, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "aspartic_acid", name: "Aspartic acid", group: "protein", indent: 1, defaultUnit: "g", apiId: 514, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "cystine", name: "Cystine", group: "protein", indent: 1, defaultUnit: "g", apiId: 507, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "glutamic_acid", name: "Glutamic acid", group: "protein", indent: 1, defaultUnit: "g", apiId: 515, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "glycine", name: "Glycine", group: "protein", indent: 1, defaultUnit: "g", apiId: 516, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "histidine", name: "Histidine", group: "protein", indent: 1, defaultUnit: "g", apiId: 512, defaultEnabled: true, defaultRda: 0.8, defaultMax: null },
    { key: "hydroxyproline", name: "Hydroxyproline", group: "protein", indent: 1, defaultUnit: "g", apiId: 521, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "isoleucine", name: "Isoleucine", group: "protein", indent: 1, defaultUnit: "g", apiId: 503, defaultEnabled: true, defaultRda: 1.1, defaultMax: null },
    { key: "leucine", name: "Leucine", group: "protein", indent: 1, defaultUnit: "g", apiId: 504, defaultEnabled: true, defaultRda: 2.5, defaultMax: null },
    { key: "lysine", name: "Lysine", group: "protein", indent: 1, defaultUnit: "g", apiId: 505, defaultEnabled: true, defaultRda: 2.3, defaultMax: null },
    { key: "methionine", name: "Methionine", group: "protein", indent: 1, defaultUnit: "g", apiId: 506, defaultEnabled: true, defaultRda: 0.7, defaultMax: null },
    { key: "phenylalanine", name: "Phenylalanine", group: "protein", indent: 1, defaultUnit: "g", apiId: 508, defaultEnabled: true, defaultRda: 2.4, defaultMax: null },
    { key: "proline", name: "Proline", group: "protein", indent: 1, defaultUnit: "g", apiId: 517, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "serine", name: "Serine", group: "protein", indent: 1, defaultUnit: "g", apiId: 518, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "threonine", name: "Threonine", group: "protein", indent: 1, defaultUnit: "g", apiId: 502, defaultEnabled: true, defaultRda: 1.2, defaultMax: null },
    { key: "tryptophan", name: "Tryptophan", group: "protein", indent: 1, defaultUnit: "g", apiId: 501, defaultEnabled: true, defaultRda: 0.3, defaultMax: null },
    { key: "tyrosine", name: "Tyrosine", group: "protein", indent: 1, defaultUnit: "g", apiId: 509, defaultEnabled: true, defaultRda: null, defaultMax: null },
    { key: "valine", name: "Valine", group: "protein", indent: 1, defaultUnit: "g", apiId: 510, defaultEnabled: true, defaultRda: 1.4, defaultMax: null },
    // Minerals (14)
    { key: "calcium", name: "Calcium", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 301, defaultEnabled: true, defaultRda: 500, defaultMax: 2500 },
    { key: "chromium", name: "Chromium", group: "minerals", indent: 0, defaultUnit: "\xB5g", apiId: 314, defaultEnabled: false, defaultRda: 25, defaultMax: 1e4 },
    { key: "copper", name: "Copper", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 312, defaultEnabled: true, defaultRda: 1.2, defaultMax: 10 },
    { key: "fluoride", name: "Fluoride", group: "minerals", indent: 0, defaultUnit: "\xB5g", apiId: 313, defaultEnabled: false, defaultRda: 4e3, defaultMax: 1e4 },
    { key: "iodine", name: "Iodine", group: "minerals", indent: 0, defaultUnit: "\xB5g", apiId: 316, defaultEnabled: false, defaultRda: 140, defaultMax: null },
    { key: "iron", name: "Iron", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 303, defaultEnabled: true, defaultRda: 8.7, defaultMax: 45 },
    { key: "magnesium", name: "Magnesium", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 304, defaultEnabled: true, defaultRda: 300, defaultMax: 1200 },
    { key: "manganese", name: "Manganese", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 315, defaultEnabled: true, defaultRda: 2.3, defaultMax: 200 },
    { key: "molybdenum", name: "Molybdenum", group: "minerals", indent: 0, defaultUnit: "\xB5g", apiId: 311, defaultEnabled: false, defaultRda: 45, defaultMax: 2e3 },
    { key: "phosphorus", name: "Phosphorus", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 305, defaultEnabled: true, defaultRda: 550, defaultMax: 4e3 },
    { key: "potassium", name: "Potassium", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 306, defaultEnabled: true, defaultRda: 800, defaultMax: 10500 },
    { key: "selenium", name: "Selenium", group: "minerals", indent: 0, defaultUnit: "\xB5g", apiId: 317, defaultEnabled: true, defaultRda: 75, defaultMax: 400 },
    { key: "sodium", name: "Sodium", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 307, defaultEnabled: false, defaultRda: 1500, defaultMax: 2300 },
    { key: "zinc", name: "Zinc", group: "minerals", indent: 0, defaultUnit: "mg", apiId: 309, defaultEnabled: true, defaultRda: 9.5, defaultMax: 40 }
  ];
  var CATALOG_BY_KEY = new Map(
    NUTRIENT_CATALOG.map((entry) => [entry.key, entry])
  );
  var CATALOG_BY_NORMALIZED_NAME = new Map(
    NUTRIENT_CATALOG.map((entry) => [normalizeNutrientName(entry.name), entry])
  );
  function normalizeNutrientName(name) {
    return name.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function normalizeNutrientUnit(raw, entry) {
    if (typeof raw !== "string") return entry.defaultUnit;
    const trimmed = raw.trim();
    if (!trimmed) return entry.defaultUnit;
    let canonical = trimmed;
    if (/^(ug|mcg|µg|μg)$/i.test(trimmed)) {
      canonical = "\xB5g";
    } else if (/^iu$/i.test(trimmed)) {
      canonical = "IU";
    } else if (/^(mg|g|kcal)$/i.test(trimmed)) {
      canonical = trimmed.toLowerCase();
    }
    if (entry.allowedUnits && entry.allowedUnits.length > 0) {
      return entry.allowedUnits.includes(canonical) ? canonical : entry.defaultUnit;
    }
    return entry.defaultUnit;
  }
  function resolveNutrientApiId(entry, unit) {
    if (entry.unitApiIds && Object.prototype.hasOwnProperty.call(entry.unitApiIds, unit)) {
      return entry.unitApiIds[unit];
    }
    return entry.apiId;
  }
  function getNutrientsByGroup(group) {
    return NUTRIENT_CATALOG.filter((entry) => entry.group === group);
  }
  function getNutrientCatalogEntry(key) {
    return CATALOG_BY_KEY.get(key);
  }
  var VALID_NUTRIENT_GROUP_IDS = new Set(NUTRIENT_GROUPS.map((g) => g.id));
  var GROUP_META_BY_ID = new Map(
    NUTRIENT_GROUPS.map((g) => [g.id, g])
  );
  function createDefaultNutrientGroupOrder() {
    return NUTRIENT_GROUPS.map((g) => g.id);
  }
  function normalizeNutrientGroupOrder(raw, fallback = createDefaultNutrientGroupOrder()) {
    const seen = /* @__PURE__ */ new Set();
    const ordered = [];
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === "string" && VALID_NUTRIENT_GROUP_IDS.has(item) && !seen.has(item)) {
          const id = item;
          seen.add(id);
          ordered.push(id);
        }
      }
    }
    for (const id of fallback) {
      if (VALID_NUTRIENT_GROUP_IDS.has(id) && !seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
    for (const group of NUTRIENT_GROUPS) {
      if (!seen.has(group.id)) {
        seen.add(group.id);
        ordered.push(group.id);
      }
    }
    return ordered;
  }
  function areNutrientGroupOrdersEqual(a, b) {
    if (a.length !== b.length) return false;
    return a.every((id, idx) => id === b[idx]);
  }
  function isNutrientGroupOrderDefault(order) {
    return areNutrientGroupOrdersEqual(order, createDefaultNutrientGroupOrder());
  }
  function getOrderedNutrientGroups(order) {
    const normalized = normalizeNutrientGroupOrder(order);
    return normalized.map((id) => GROUP_META_BY_ID.get(id));
  }
  function moveNutrientGroupInOrder(order, groupId, delta) {
    const next = normalizeNutrientGroupOrder(order);
    const idx = next.indexOf(groupId);
    if (idx < 0) return next;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= next.length) return next;
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    return next;
  }
  function parseOptionalNutrientLimit(value) {
    if (value === null || value === void 0) return null;
    if (typeof value === "string") {
      const trimmed = value.replace(/\u00a0/g, "").replace(/,/g, "").trim();
      if (!trimmed || trimmed === "-" || trimmed === "\u2014") return null;
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed < 0) return null;
      return Math.round(parsed * 1e4) / 1e4;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value) || value < 0) return null;
      return Math.round(value * 1e4) / 1e4;
    }
    return null;
  }
  function createDefaultDayViewNutrients() {
    const result = {};
    for (const entry of NUTRIENT_CATALOG) {
      result[entry.key] = {
        enabled: entry.defaultEnabled,
        rda: entry.defaultRda,
        max: entry.defaultMax,
        unit: entry.defaultUnit
      };
    }
    return result;
  }
  function cloneDayViewNutrients(prefs) {
    const result = {};
    for (const entry of NUTRIENT_CATALOG) {
      const src = prefs[entry.key];
      result[entry.key] = src ? {
        enabled: Boolean(src.enabled),
        rda: src.rda,
        max: src.max,
        unit: src.unit
      } : {
        enabled: entry.defaultEnabled,
        rda: entry.defaultRda,
        max: entry.defaultMax,
        unit: entry.defaultUnit
      };
    }
    return result;
  }
  function normalizeDayViewNutrients(raw, fallback = createDefaultDayViewNutrients()) {
    const safeFallback = cloneDayViewNutrients(fallback);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return safeFallback;
    }
    const obj = raw;
    const result = {};
    for (const entry of NUTRIENT_CATALOG) {
      const fb = safeFallback[entry.key];
      const item = obj[entry.key];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        result[entry.key] = { ...fb };
        continue;
      }
      const rec = item;
      const hasRda = Object.prototype.hasOwnProperty.call(rec, "rda");
      const hasMax = Object.prototype.hasOwnProperty.call(rec, "max");
      result[entry.key] = {
        enabled: typeof rec.enabled === "boolean" ? rec.enabled : fb.enabled,
        rda: hasRda ? parseOptionalNutrientLimit(rec.rda) : fb.rda,
        max: hasMax ? parseOptionalNutrientLimit(rec.max) : fb.max,
        unit: rec.unit !== void 0 ? normalizeNutrientUnit(rec.unit, entry) : normalizeNutrientUnit(fb.unit, entry)
      };
    }
    return result;
  }
  function areDayViewNutrientsEqual(a, b) {
    for (const entry of NUTRIENT_CATALOG) {
      const left = a[entry.key];
      const right = b[entry.key];
      if (!left || !right) return false;
      if (left.enabled !== right.enabled || left.rda !== right.rda || left.max !== right.max || left.unit !== right.unit) {
        return false;
      }
    }
    return true;
  }
  function areDayViewNutrientsDefault(prefs) {
    return areDayViewNutrientsEqual(prefs, createDefaultDayViewNutrients());
  }
  function countEnabledNutrients(prefs, group) {
    let count = 0;
    for (const entry of NUTRIENT_CATALOG) {
      if (group && entry.group !== group) continue;
      if (prefs[entry.key]?.enabled) count += 1;
    }
    return count;
  }
  function applyParsedTargetRows(rows, base) {
    const next = cloneDayViewNutrients(base);
    const groupsSet = /* @__PURE__ */ new Set();
    let matchedCount = 0;
    for (const row of rows) {
      const entry = CATALOG_BY_NORMALIZED_NAME.get(normalizeNutrientName(row.name));
      if (!entry) continue;
      next[entry.key] = {
        enabled: row.visible,
        rda: row.rda,
        max: row.max,
        unit: normalizeNutrientUnit(row.unit, entry)
      };
      groupsSet.add(entry.group);
      matchedCount += 1;
    }
    return {
      found: matchedCount > 0,
      preferences: next,
      matchedCount,
      enabledCount: countEnabledNutrients(next),
      groupsFound: NUTRIENT_GROUPS.map((g) => g.id).filter((id) => groupsSet.has(id))
    };
  }
  function scrapeCronometerNutrientTargets(doc, base = createDefaultDayViewNutrients()) {
    const tables = Array.from(
      doc.querySelectorAll(".nutrient-tab-panel table.nutrition-editor-table")
    );
    if (tables.length === 0) {
      return {
        found: false,
        preferences: cloneDayViewNutrients(base),
        matchedCount: 0,
        enabledCount: countEnabledNutrients(base),
        groupsFound: []
      };
    }
    const parsedRows = [];
    for (const table of tables) {
      const rows = Array.from(table.querySelectorAll("tbody tr"));
      for (const tr of rows) {
        if (tr.classList.contains("table-header")) continue;
        const cells = Array.from(tr.children).filter(
          (el) => el.tagName === "TD"
        );
        if (cells.length < 6) continue;
        const name = (cells[0].textContent ?? "").replace(/\u00a0/g, " ").trim();
        if (!name) continue;
        const rda = parseOptionalNutrientLimit(cells[1].textContent ?? "");
        const max = parseOptionalNutrientLimit(cells[2].textContent ?? "");
        const unit = (cells[3].textContent ?? "").replace(/\u00a0/g, " ").trim();
        const visibleCheckbox = cells[5].querySelector('input[type="checkbox"]');
        const visible = visibleCheckbox ? visibleCheckbox.checked : false;
        parsedRows.push({ name, rda, max, unit, visible });
      }
    }
    return applyParsedTargetRows(parsedRows, base);
  }
  function formatNutrientLimitInput(value) {
    if (value === null || !Number.isFinite(value)) return "";
    return String(value);
  }

  // extension-src/cronometer/nutrientEngine.ts
  var OMEGA_3_COMPONENT_IDS = [851, 627, 629, 631, 621, 852];
  var OMEGA_6_COMPONENT_IDS = [675, 685, 853, 689, 855];
  var VITAMIN_D_IU_PER_UG = 40;
  function isInt(val) {
    return typeof val === "number" && Number.isInteger(val);
  }
  function isValidDayParts(day, month, year) {
    return isInt(day) && day >= 1 && day <= 31 && isInt(month) && month >= 1 && month <= 12 && isInt(year) && year >= 2e3 && year <= 2199;
  }
  function pad2(n) {
    return String(n).padStart(2, "0");
  }
  function parseGetDayInfoResponse(rawResponse) {
    if (typeof rawResponse !== "string" || !rawResponse.trim()) {
      return { date: null, servings: [] };
    }
    let jsonSlice = rawResponse.trim();
    if (jsonSlice.startsWith("//OK")) {
      jsonSlice = jsonSlice.slice(4).trim();
    }
    if (!jsonSlice.startsWith("[")) {
      return { date: null, servings: [] };
    }
    let arr;
    try {
      arr = JSON.parse(jsonSlice);
    } catch {
      return { date: null, servings: [] };
    }
    if (!Array.isArray(arr) || arr.length < 4) {
      return { date: null, servings: [] };
    }
    const stringTable = arr[arr.length - 3];
    if (!Array.isArray(stringTable) || !stringTable.every((s) => typeof s === "string")) {
      return { date: null, servings: [] };
    }
    const findTypeIndex = (prefix) => {
      const idx2 = stringTable.findIndex((entry) => entry.startsWith(prefix));
      return idx2 >= 0 ? idx2 + 1 : -1;
    };
    const dayInfoTypeIdx = findTypeIndex("com.cronometer.shared.entries.models.DayInfo/");
    const dayTypeIdx = findTypeIndex("com.cronometer.shared.entries.models.Day/");
    const servingTypeIdx = findTypeIndex("com.cronometer.shared.entries.models.Serving/");
    const timeTypeIdx = findTypeIndex("com.cronometer.shared.entries.models.Time/");
    const shortTypeIdx = findTypeIndex("java.lang.Short/");
    let dayInfoDate = null;
    const payloadEnd = arr.length - 4;
    if (dayInfoTypeIdx > 0 && dayTypeIdx > 0) {
      const searchMin = Math.max(0, payloadEnd - 12);
      for (let i = payloadEnd; i >= searchMin; i--) {
        if (arr[i] === dayTypeIdx && i >= 3) {
          const d = arr[i - 1];
          const m = arr[i - 2];
          const y = arr[i - 3];
          if (isValidDayParts(d, m, y)) {
            dayInfoDate = { year: y, month: m, day: d };
            break;
          }
        }
      }
    }
    if (servingTypeIdx < 0) {
      return { date: dayInfoDate, servings: [] };
    }
    const tryReadServingAt = (startIdx) => {
      let p = startIdx;
      if (arr[p] !== servingTypeIdx) return null;
      p -= 1;
      if (p < 8) return null;
      const dayTok = arr[p];
      if (dayTypeIdx > 0 && dayTok === dayTypeIdx) {
        if (p < 4) return null;
        const d = arr[p - 1];
        const m = arr[p - 2];
        const y = arr[p - 3];
        if (!isValidDayParts(d, m, y)) return null;
        if (dayInfoDate && (dayInfoDate.day !== d || dayInfoDate.month !== m || dayInfoDate.year !== y)) {
          return null;
        }
        p -= 4;
      } else if (isInt(dayTok) && dayTok <= 0) {
        p -= 1;
      } else {
        return null;
      }
      if (p < 8) return null;
      const flag1 = arr[p];
      const flag2 = arr[p - 1];
      if (!isInt(flag1) || flag1 < 0 || flag1 > 10 || !isInt(flag2) || flag2 < 0 || flag2 > 10) {
        return null;
      }
      p -= 2;
      if (p < 6) return null;
      const shortTok = arr[p];
      if (shortTypeIdx > 0 && shortTok === shortTypeIdx) {
        if (p < 2 || !isInt(arr[p - 1])) return null;
        p -= 2;
      } else if (isInt(shortTok) && shortTok <= 0) {
        p -= 1;
      } else {
        return null;
      }
      if (p < 5 || !isInt(arr[p]) || arr[p] < 0) return null;
      const packedOrder = arr[p];
      p -= 1;
      let time = "";
      if (p < 5) return null;
      const timeTok = arr[p];
      if (timeTypeIdx > 0 && timeTok === timeTypeIdx) {
        if (p < 4) return null;
        const hour = arr[p - 1];
        const minute = arr[p - 2];
        const second = arr[p - 3];
        if (!isInt(hour) || hour < 0 || hour > 23 || !isInt(minute) || minute < 0 || minute > 59 || !isInt(second) || second < 0 || second > 59) {
          return null;
        }
        time = `${pad2(hour)}:${pad2(minute)}`;
        p -= 4;
      } else if (isInt(timeTok) && timeTok <= 0) {
        p -= 1;
      } else {
        return null;
      }
      if (p < 5) return null;
      const userId = arr[p];
      const quantity = arr[p - 1];
      const foodId = arr[p - 2];
      const servingId = arr[p - 3];
      const measureId = arr[p - 4];
      const translationId = arr[p - 5];
      if (!isInt(userId) || userId < 0) return null;
      if (typeof quantity !== "number" || !Number.isFinite(quantity)) return null;
      if (!isInt(foodId) || foodId <= 0) return null;
      if (typeof servingId !== "string" || !/^[A-Za-z0-9_$+-]+$/.test(servingId)) return null;
      if (!isInt(measureId) || measureId < 0) return null;
      if (!isInt(translationId) || translationId < 0) return null;
      const { group, order } = unpackGroupOrder(packedOrder);
      return {
        serving: {
          servingId,
          foodId,
          measureId,
          quantity,
          group,
          order,
          time
        },
        nextIdx: p - 6
      };
    };
    const servings = [];
    let idx = payloadEnd;
    while (idx >= 8) {
      if (arr[idx] === servingTypeIdx) {
        const parsed = tryReadServingAt(idx);
        if (parsed) {
          servings.push(parsed.serving);
          idx = parsed.nextIdx;
          continue;
        }
      }
      idx -= 1;
    }
    return { date: dayInfoDate, servings };
  }
  function extractFoodNutrientProfile(rawFoodJson, nowMs = Date.now()) {
    if (!rawFoodJson || typeof rawFoodJson !== "object" || Array.isArray(rawFoodJson)) {
      return null;
    }
    const obj = rawFoodJson;
    const foodId = typeof obj.id === "number" ? Math.trunc(obj.id) : NaN;
    if (!Number.isInteger(foodId) || foodId <= 0) return null;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    const nutrients = {};
    if (Array.isArray(obj.nutrients)) {
      for (const item of obj.nutrients) {
        if (!item || typeof item !== "object") continue;
        const rec = item;
        const id = typeof rec.id === "number" ? Math.trunc(rec.id) : NaN;
        const amount = typeof rec.amount === "number" ? rec.amount : Number(rec.amount);
        if (Number.isInteger(id) && Number.isFinite(amount)) {
          nutrients[id] = amount;
        }
      }
    }
    return {
      foodId,
      name,
      nutrients,
      cachedAt: nowMs
    };
  }
  function hasNutrientId(nutrients, id) {
    return Object.prototype.hasOwnProperty.call(nutrients, id) && Number.isFinite(nutrients[id]);
  }
  function resolveFoodNutrientPer100(entry, unit, nutrients) {
    if (entry.key === "net_carbs") {
      if (hasNutrientId(nutrients, -1205)) return nutrients[-1205];
      const carbs = nutrients[205] ?? 0;
      const fiber = nutrients[291] ?? 0;
      const sugarAlcohol = nutrients[10009] ?? 0;
      const allulose = nutrients[10010] ?? 0;
      return Math.max(0, carbs - fiber - sugarAlcohol - allulose);
    }
    if (entry.key === "omega_3") {
      if (hasNutrientId(nutrients, 10001)) return nutrients[10001];
      let sum = 0;
      for (const id of OMEGA_3_COMPONENT_IDS) {
        sum += nutrients[id] ?? 0;
      }
      return sum;
    }
    if (entry.key === "omega_6") {
      if (hasNutrientId(nutrients, 10002)) return nutrients[10002];
      let sum = 0;
      for (const id of OMEGA_6_COMPONENT_IDS) {
        sum += nutrients[id] ?? 0;
      }
      return sum;
    }
    if (entry.key === "vitamin_d") {
      if (unit === "\xB5g") {
        if (hasNutrientId(nutrients, 328)) return nutrients[328];
        if (hasNutrientId(nutrients, 324)) return nutrients[324] / VITAMIN_D_IU_PER_UG;
        return 0;
      }
      if (hasNutrientId(nutrients, 324)) return nutrients[324];
      if (hasNutrientId(nutrients, 328)) return nutrients[328] * VITAMIN_D_IU_PER_UG;
      return 0;
    }
    const apiId = resolveNutrientApiId(entry, unit);
    return hasNutrientId(nutrients, apiId) ? nutrients[apiId] : 0;
  }
  function evaluateNutrientBarStatus(amount, rda, max) {
    const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0;
    const hasRda = rda !== null && Number.isFinite(rda) && rda > 0;
    const percentRda = hasRda ? safeAmount / rda * 100 : null;
    if (max !== null && Number.isFinite(max) && safeAmount > max) {
      return {
        percentRda,
        barPercent: 100,
        status: "overMax"
      };
    }
    if (percentRda !== null) {
      return {
        percentRda,
        barPercent: Math.max(0, Math.min(100, percentRda)),
        status: percentRda >= 100 ? "met" : "under"
      };
    }
    return {
      percentRda: null,
      barPercent: 0,
      status: "noTarget"
    };
  }
  function computeDayNutrientSummary(servings, profilesById, nutrientPrefs, groupOrder) {
    const uniqueIds = /* @__PURE__ */ new Set();
    const missingSet = /* @__PURE__ */ new Set();
    for (const serving of servings) {
      uniqueIds.add(serving.foodId);
      if (!profilesById.has(serving.foodId)) {
        missingSet.add(serving.foodId);
      }
    }
    const orderedGroups = getOrderedNutrientGroups(groupOrder);
    const groups = [];
    for (const groupMeta of orderedGroups) {
      const entries = getNutrientsByGroup(groupMeta.id);
      const rows = [];
      for (const entry of entries) {
        const pref = nutrientPrefs[entry.key];
        if (!pref?.enabled) continue;
        let total = 0;
        for (const serving of servings) {
          const profile = profilesById.get(serving.foodId);
          if (!profile) continue;
          const per100 = resolveFoodNutrientPer100(entry, pref.unit, profile.nutrients);
          if (per100 !== 0 && Number.isFinite(serving.quantity)) {
            total += per100 * (serving.quantity / 100);
          }
        }
        const safeTotal = Math.max(0, total);
        const { percentRda, barPercent, status } = evaluateNutrientBarStatus(
          safeTotal,
          pref.rda,
          pref.max
        );
        rows.push({
          key: entry.key,
          name: entry.name,
          group: entry.group,
          indent: entry.indent,
          amount: safeTotal,
          unit: pref.unit,
          rda: pref.rda,
          max: pref.max,
          percentRda,
          barPercent,
          status
        });
      }
      if (rows.length > 0) {
        groups.push({
          id: groupMeta.id,
          label: groupMeta.label,
          rows
        });
      }
    }
    return {
      groups,
      servingCount: servings.length,
      uniqueFoodCount: uniqueIds.size,
      missingFoodIds: Array.from(missingSet)
    };
  }
  function buildFoodBuckets(servings, profilesById, mode) {
    const missingSet = /* @__PURE__ */ new Set();
    const buckets = [];
    if (mode === "grouped") {
      const byFoodId = /* @__PURE__ */ new Map();
      for (const serving of servings) {
        const profile = profilesById.get(serving.foodId);
        if (!profile) {
          missingSet.add(serving.foodId);
          continue;
        }
        const grams = Number.isFinite(serving.quantity) ? Math.max(0, serving.quantity) : 0;
        let bucket = byFoodId.get(serving.foodId);
        if (!bucket) {
          bucket = {
            id: `food:${serving.foodId}`,
            foodId: serving.foodId,
            foodName: profile.name || `Food #${serving.foodId}`,
            servingCount: 0,
            times: [],
            grams: 0,
            profile
          };
          byFoodId.set(serving.foodId, bucket);
          buckets.push(bucket);
        }
        bucket.servingCount += 1;
        bucket.grams += grams;
        if (serving.time && !bucket.times.includes(serving.time)) {
          bucket.times.push(serving.time);
        }
      }
      for (const bucket of buckets) {
        bucket.times.sort();
      }
    } else {
      servings.forEach((serving, idx) => {
        const profile = profilesById.get(serving.foodId);
        if (!profile) {
          missingSet.add(serving.foodId);
          return;
        }
        const grams = Number.isFinite(serving.quantity) ? Math.max(0, serving.quantity) : 0;
        buckets.push({
          id: serving.servingId ? `srv:${serving.servingId}:${idx}` : `srv:${serving.foodId}:${idx}`,
          foodId: serving.foodId,
          foodName: profile.name || `Food #${serving.foodId}`,
          servingCount: 1,
          times: serving.time ? [serving.time] : [],
          grams,
          profile
        });
      });
    }
    return { buckets, missingFoodIds: Array.from(missingSet) };
  }
  function computeNutrientBreakdown(params) {
    const entry = getNutrientCatalogEntry(params.nutrientKey);
    if (!entry) return null;
    const mode = params.mode ?? "grouped";
    const pref = params.nutrientPrefs[entry.key] ?? {
      enabled: entry.defaultEnabled,
      rda: entry.defaultRda,
      max: entry.defaultMax,
      unit: entry.defaultUnit
    };
    const { buckets, missingFoodIds } = buildFoodBuckets(params.servings, params.profilesById, mode);
    let totalAmount = 0;
    let totalGrams = 0;
    const rawRows = [];
    for (const bucket of buckets) {
      const per100 = resolveFoodNutrientPer100(entry, pref.unit, bucket.profile.nutrients);
      const amount = Math.max(0, per100 * (bucket.grams / 100));
      totalAmount += amount;
      totalGrams += bucket.grams;
      if (params.includeZeroContributors || amount > 1e-9) {
        rawRows.push({ bucket, amount });
      }
    }
    const safeTotal = Math.max(0, totalAmount);
    const { percentRda, barPercent, status } = evaluateNutrientBarStatus(
      safeTotal,
      pref.rda,
      pref.max
    );
    const rows = rawRows.map(({ bucket, amount }) => ({
      id: bucket.id,
      foodId: bucket.foodId,
      foodName: bucket.foodName,
      servingCount: bucket.servingCount,
      times: bucket.times,
      grams: bucket.grams,
      amount,
      percentOfTotal: safeTotal > 1e-9 ? amount / safeTotal * 100 : null,
      percentOfRda: pref.rda !== null && pref.rda > 0 ? amount / pref.rda * 100 : null
    })).sort((a, b) => {
      if (b.amount !== a.amount) return b.amount - a.amount;
      if (b.grams !== a.grams) return b.grams - a.grams;
      return a.foodName.localeCompare(b.foodName, void 0, { sensitivity: "base" });
    });
    return {
      nutrient: {
        key: entry.key,
        name: entry.name,
        group: entry.group,
        indent: entry.indent,
        amount: safeTotal,
        unit: pref.unit,
        rda: pref.rda,
        max: pref.max,
        percentRda,
        barPercent,
        status
      },
      mode,
      rows,
      totalGrams,
      totalAmount: safeTotal,
      missingFoodIds
    };
  }
  function computeNutrientGroupMatrix(params) {
    const mode = params.mode ?? "grouped";
    const orderedGroups = getOrderedNutrientGroups(params.groupOrder);
    const targetGroups = params.scope === "all" ? orderedGroups : orderedGroups.filter((g) => g.id === params.scope);
    const label = params.scope === "all" ? "All Nutrients" : targetGroups[0]?.label ?? params.scope;
    const activeEntries = [];
    for (const group of targetGroups) {
      for (const entry of getNutrientsByGroup(group.id)) {
        if (params.nutrientPrefs[entry.key]?.enabled) {
          activeEntries.push(entry);
        }
      }
    }
    const { buckets, missingFoodIds } = buildFoodBuckets(params.servings, params.profilesById, mode);
    const totalsByKey = new Map(activeEntries.map((e) => [e.key, 0]));
    let totalGrams = 0;
    const rows = buckets.map((bucket) => {
      const isIncluded = !params.includedRowIds || params.includedRowIds.has(bucket.id);
      if (isIncluded) {
        totalGrams += bucket.grams;
      }
      const values = {};
      for (const entry of activeEntries) {
        const pref = params.nutrientPrefs[entry.key];
        const unit = pref?.unit ?? entry.defaultUnit;
        const per100 = resolveFoodNutrientPer100(entry, unit, bucket.profile.nutrients);
        const amount = Math.max(0, per100 * (bucket.grams / 100));
        values[entry.key] = amount;
        if (isIncluded) {
          totalsByKey.set(entry.key, (totalsByKey.get(entry.key) ?? 0) + amount);
        }
      }
      return {
        id: bucket.id,
        foodId: bucket.foodId,
        foodName: bucket.foodName,
        servingCount: bucket.servingCount,
        times: bucket.times,
        grams: bucket.grams,
        values
      };
    });
    const nutrients = activeEntries.map((entry) => {
      const pref = params.nutrientPrefs[entry.key] ?? {
        enabled: entry.defaultEnabled,
        rda: entry.defaultRda,
        max: entry.defaultMax,
        unit: entry.defaultUnit
      };
      const safeTotal = Math.max(0, totalsByKey.get(entry.key) ?? 0);
      const { percentRda, barPercent, status } = evaluateNutrientBarStatus(
        safeTotal,
        pref.rda,
        pref.max
      );
      return {
        key: entry.key,
        name: entry.name,
        group: entry.group,
        indent: entry.indent,
        amount: safeTotal,
        unit: pref.unit,
        rda: pref.rda,
        max: pref.max,
        percentRda,
        barPercent,
        status
      };
    });
    return {
      scope: params.scope,
      label,
      mode,
      nutrients,
      rows,
      totalGrams,
      missingFoodIds
    };
  }
  function formatNutrientQuantity(amount) {
    if (!Number.isFinite(amount) || Math.abs(amount) < 5e-3) return "0";
    if (amount < 1) {
      const rounded2 = Math.round(amount * 100) / 100;
      return new Intl.NumberFormat("en-GB", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2
      }).format(rounded2);
    }
    const rounded = Math.round(amount * 10) / 10;
    return new Intl.NumberFormat("en-GB", {
      minimumFractionDigits: 0,
      maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1
    }).format(rounded);
  }
  function formatNutrientPercent(percentRda) {
    if (percentRda === null || !Number.isFinite(percentRda)) return "\u2014";
    return `${Math.round(percentRda)}%`;
  }

  // extension-src/cronometer/preferencesSchema.ts
  var UNIFIED_PREFERENCES_SCHEMA_VERSION = 1;
  var DAY_VIEW_COLUMN_KEYS = [
    "time",
    "name",
    "weight",
    "weightType",
    "calories",
    "calorieType"
  ];
  var DAY_VIEW_COLUMN_BOUNDS = {
    time: { min: 56, max: 200, defaultWidth: 82, label: "Time" },
    name: { min: 160, max: 900, defaultWidth: 380, label: "Food Name" },
    weight: { min: 64, max: 220, defaultWidth: 92, label: "Amount" },
    weightType: { min: 72, max: 260, defaultWidth: 112, label: "Amount Unit" },
    calories: { min: 68, max: 220, defaultWidth: 92, label: "Calories" },
    calorieType: { min: 72, max: 240, defaultWidth: 112, label: "Calories Unit" }
  };
  var DEFAULT_DAY_VIEW_COLORS = {
    light: {
      groupHeaderBg: "#dbeafe",
      noteRowBg: "#fef9c3",
      exerciseRowBg: "#dcfce7"
    },
    dark: {
      groupHeaderBg: "#172554",
      noteRowBg: "#2e2611",
      exerciseRowBg: "#052e16"
    }
  };
  var MIN_DAILY_CALORIE_TARGET_KCAL = 100;
  var MAX_DAILY_CALORIE_TARGET_KCAL = 25e3;
  function clampInt(value, min, max, fallback) {
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, Math.trunc(num)));
  }
  function normalizeOptionalCalorieTarget(value, fallback = null) {
    if (value === void 0) return fallback;
    if (value === null) return null;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) return null;
      const parsed = Number.parseFloat(trimmed.replace(/,/g, ""));
      if (!Number.isFinite(parsed) || parsed < MIN_DAILY_CALORIE_TARGET_KCAL || parsed > MAX_DAILY_CALORIE_TARGET_KCAL) {
        return fallback;
      }
      return Math.round(parsed);
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value) || value < MIN_DAILY_CALORIE_TARGET_KCAL || value > MAX_DAILY_CALORIE_TARGET_KCAL) {
        return fallback;
      }
      return Math.round(value);
    }
    return fallback;
  }
  function normalizeHexColor(value, fallback) {
    if (typeof value !== "string") return fallback;
    const trimmed = value.trim();
    if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    const shortMatch = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
    if (shortMatch) {
      const [, r, g, b] = shortMatch;
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return fallback;
  }
  function createDefaultDayViewColors() {
    return {
      light: { ...DEFAULT_DAY_VIEW_COLORS.light },
      dark: { ...DEFAULT_DAY_VIEW_COLORS.dark }
    };
  }
  function createDefaultDayViewColumnWidths() {
    return {
      time: DAY_VIEW_COLUMN_BOUNDS.time.defaultWidth,
      name: DAY_VIEW_COLUMN_BOUNDS.name.defaultWidth,
      weight: DAY_VIEW_COLUMN_BOUNDS.weight.defaultWidth,
      weightType: DAY_VIEW_COLUMN_BOUNDS.weightType.defaultWidth,
      calories: DAY_VIEW_COLUMN_BOUNDS.calories.defaultWidth,
      calorieType: DAY_VIEW_COLUMN_BOUNDS.calorieType.defaultWidth
    };
  }
  function normalizeThemeColors(raw, fallback) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ...fallback };
    }
    const obj = raw;
    return {
      groupHeaderBg: normalizeHexColor(obj.groupHeaderBg, fallback.groupHeaderBg),
      noteRowBg: normalizeHexColor(obj.noteRowBg, fallback.noteRowBg),
      exerciseRowBg: normalizeHexColor(obj.exerciseRowBg, fallback.exerciseRowBg)
    };
  }
  function normalizeDayViewColors(raw, fallback = createDefaultDayViewColors()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        light: { ...fallback.light },
        dark: { ...fallback.dark }
      };
    }
    const obj = raw;
    return {
      light: normalizeThemeColors(obj.light, fallback.light),
      dark: normalizeThemeColors(obj.dark, fallback.dark)
    };
  }
  function clampDayViewColumnWidth(key, value, fallback = DAY_VIEW_COLUMN_BOUNDS[key].defaultWidth) {
    const bounds = DAY_VIEW_COLUMN_BOUNDS[key];
    return clampInt(value, bounds.min, bounds.max, fallback);
  }
  function normalizeDayViewColumnWidths(raw, fallback = createDefaultDayViewColumnWidths()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ...fallback };
    }
    const obj = raw;
    return {
      time: clampDayViewColumnWidth("time", obj.time, fallback.time),
      name: clampDayViewColumnWidth("name", obj.name, fallback.name),
      weight: clampDayViewColumnWidth("weight", obj.weight, fallback.weight),
      weightType: clampDayViewColumnWidth("weightType", obj.weightType, fallback.weightType),
      calories: clampDayViewColumnWidth("calories", obj.calories, fallback.calories),
      calorieType: clampDayViewColumnWidth("calorieType", obj.calorieType, fallback.calorieType)
    };
  }
  function areDayViewColumnWidthsDefault(widths) {
    return DAY_VIEW_COLUMN_KEYS.every(
      (key) => widths[key] === DAY_VIEW_COLUMN_BOUNDS[key].defaultWidth
    );
  }
  function areDayViewColorsDefault(colors) {
    return colors.light.groupHeaderBg === DEFAULT_DAY_VIEW_COLORS.light.groupHeaderBg && colors.light.noteRowBg === DEFAULT_DAY_VIEW_COLORS.light.noteRowBg && colors.light.exerciseRowBg === DEFAULT_DAY_VIEW_COLORS.light.exerciseRowBg && colors.dark.groupHeaderBg === DEFAULT_DAY_VIEW_COLORS.dark.groupHeaderBg && colors.dark.noteRowBg === DEFAULT_DAY_VIEW_COLORS.dark.noteRowBg && colors.dark.exerciseRowBg === DEFAULT_DAY_VIEW_COLORS.dark.exerciseRowBg;
  }
  function cloneUserPreferences(prefs) {
    return {
      ...prefs,
      dayViewColors: {
        light: { ...prefs.dayViewColors.light },
        dark: { ...prefs.dayViewColors.dark }
      },
      dayViewColumnWidths: { ...prefs.dayViewColumnWidths },
      dayViewIcons: cloneDayViewIcons(prefs.dayViewIcons),
      dayViewNutrients: cloneDayViewNutrients(prefs.dayViewNutrients),
      dayViewNutrientGroupOrder: normalizeNutrientGroupOrder(prefs.dayViewNutrientGroupOrder)
    };
  }
  function createDefaultPreferences() {
    return {
      directMode: false,
      directAutoRefresh: true,
      onlyShowErrorMessages: false,
      theme: "light",
      useCloudDrive: false,
      cloudDriveProvider: "",
      cloudPrefsPath: DEFAULT_CLOUD_PREFS_PATH,
      hideCookiePreferencesButton: true,
      hideSupportButton: true,
      calendarPinnedMode: "relativeYear",
      calendarPinnedYearOffset: 1,
      calendarPinnedFixedMonth: 1,
      calendarPinnedFixedYear: 2030,
      dayViewColors: createDefaultDayViewColors(),
      dayViewColumnWidths: createDefaultDayViewColumnWidths(),
      dayViewIcons: createDefaultDayViewIcons(),
      dayViewNutrients: createDefaultDayViewNutrients(),
      dayViewNutrientGroupOrder: createDefaultNutrientGroupOrder(),
      googleSheetsExportFolderPath: "",
      googleSheetsExportFolderId: "",
      dailyCalorieTargetOverride: null
    };
  }
  function normalizePreferences(raw, fallback = createDefaultPreferences()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return cloneUserPreferences(fallback);
    }
    const obj = raw;
    const rawPath = typeof obj.cloudPrefsPath === "string" ? obj.cloudPrefsPath.trim() : "";
    return {
      directMode: typeof obj.directMode === "boolean" ? obj.directMode : fallback.directMode,
      directAutoRefresh: typeof obj.directAutoRefresh === "boolean" ? obj.directAutoRefresh : fallback.directAutoRefresh,
      onlyShowErrorMessages: typeof obj.onlyShowErrorMessages === "boolean" ? obj.onlyShowErrorMessages : fallback.onlyShowErrorMessages,
      theme: obj.theme === "dark" ? "dark" : obj.theme === "light" ? "light" : fallback.theme,
      useCloudDrive: typeof obj.useCloudDrive === "boolean" ? obj.useCloudDrive : fallback.useCloudDrive,
      cloudDriveProvider: isCloudDriveProvider(obj.cloudDriveProvider) ? obj.cloudDriveProvider : obj.cloudDriveProvider === "" ? "" : fallback.cloudDriveProvider,
      cloudPrefsPath: rawPath || fallback.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH,
      hideCookiePreferencesButton: typeof obj.hideCookiePreferencesButton === "boolean" ? obj.hideCookiePreferencesButton : fallback.hideCookiePreferencesButton,
      hideSupportButton: typeof obj.hideSupportButton === "boolean" ? obj.hideSupportButton : fallback.hideSupportButton,
      calendarPinnedMode: obj.calendarPinnedMode === "fixed" ? "fixed" : obj.calendarPinnedMode === "relativeYear" ? "relativeYear" : fallback.calendarPinnedMode,
      calendarPinnedYearOffset: clampInt(
        obj.calendarPinnedYearOffset,
        1,
        20,
        fallback.calendarPinnedYearOffset
      ),
      calendarPinnedFixedMonth: clampInt(
        obj.calendarPinnedFixedMonth,
        1,
        12,
        fallback.calendarPinnedFixedMonth
      ),
      calendarPinnedFixedYear: clampInt(
        obj.calendarPinnedFixedYear,
        2020,
        2099,
        fallback.calendarPinnedFixedYear
      ),
      dayViewColors: normalizeDayViewColors(obj.dayViewColors, fallback.dayViewColors),
      dayViewColumnWidths: normalizeDayViewColumnWidths(
        obj.dayViewColumnWidths,
        fallback.dayViewColumnWidths
      ),
      dayViewIcons: normalizeDayViewIcons(obj.dayViewIcons, fallback.dayViewIcons),
      dayViewNutrients: normalizeDayViewNutrients(obj.dayViewNutrients, fallback.dayViewNutrients),
      dayViewNutrientGroupOrder: normalizeNutrientGroupOrder(
        obj.dayViewNutrientGroupOrder,
        fallback.dayViewNutrientGroupOrder
      ),
      googleSheetsExportFolderPath: (() => {
        if (typeof obj.googleSheetsExportFolderPath !== "string") {
          return fallback.googleSheetsExportFolderPath;
        }
        try {
          return normalizeCloudFolderPath(obj.googleSheetsExportFolderPath);
        } catch {
          return fallback.googleSheetsExportFolderPath;
        }
      })(),
      googleSheetsExportFolderId: (() => {
        if (typeof obj.googleSheetsExportFolderId !== "string") {
          return fallback.googleSheetsExportFolderId;
        }
        const trimmed = obj.googleSheetsExportFolderId.trim();
        if (!trimmed) return "";
        return isValidGoogleDriveFolderId(trimmed) ? trimmed : fallback.googleSheetsExportFolderId;
      })(),
      dailyCalorieTargetOverride: normalizeOptionalCalorieTarget(
        obj.dailyCalorieTargetOverride,
        fallback.dailyCalorieTargetOverride
      )
    };
  }
  function shouldDisplayToast(tone, onlyShowErrorMessages) {
    if (!onlyShowErrorMessages) return true;
    return tone === "error" || tone === "warning";
  }
  function buildUnifiedPreferencesExport(snapshot, exportedAt = (/* @__PURE__ */ new Date()).toISOString()) {
    return {
      schemaVersion: UNIFIED_PREFERENCES_SCHEMA_VERSION,
      exportedAt,
      preferences: normalizePreferences(snapshot.preferences),
      apiProfiles: mergeStoredApiProfiles(snapshot.apiProfiles),
      shortcodes: snapshot.shortcodes,
      mappings: snapshot.mappings,
      drinks: [...snapshot.drinks],
      endings: [...snapshot.endings],
      exclusions: [...snapshot.exclusions]
    };
  }
  function parseUnifiedPreferencesImport(rawText, current) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      throw new ValidationError(
        `Invalid JSON file: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ValidationError("Preferences JSON must be a top-level JSON object.");
    }
    const obj = parsed;
    const importedSections = [];
    let preferences = cloneUserPreferences(current.preferences);
    let apiProfiles = current.apiProfiles;
    let shortcodes = current.shortcodes;
    let mappings = current.mappings;
    let drinks = current.drinks;
    let endings = current.endings;
    let exclusions = current.exclusions;
    if (obj.preferences !== void 0) {
      if (!obj.preferences || typeof obj.preferences !== "object" || Array.isArray(obj.preferences)) {
        throw new ValidationError('"preferences" must be a JSON object.', "preferences");
      }
      preferences = normalizePreferences(obj.preferences, current.preferences);
      importedSections.push("preferences");
    }
    if (obj.apiProfiles !== void 0) {
      if (!obj.apiProfiles || typeof obj.apiProfiles !== "object" || Array.isArray(obj.apiProfiles)) {
        throw new ValidationError('"apiProfiles" must be a JSON object.', "apiProfiles");
      }
      apiProfiles = mergeStoredApiProfiles(obj.apiProfiles);
      importedSections.push("apiProfiles");
    }
    if (obj.shortcodes !== void 0) {
      shortcodes = validateShortcodesMap(obj.shortcodes);
      importedSections.push("shortcodes");
    }
    if (obj.mappings !== void 0) {
      mappings = validateStringMap(obj.mappings, "mappings");
      importedSections.push("mappings");
    }
    if (obj.drinks !== void 0) {
      drinks = validateStringArray(obj.drinks, "drinks");
      importedSections.push("drinks");
    }
    if (obj.endings !== void 0) {
      endings = validateStringArray(obj.endings, "endings", { preserveWhitespace: true });
      importedSections.push("endings");
    }
    if (obj.exclusions !== void 0) {
      exclusions = mergeUniqueExclusions(validateStringArray(obj.exclusions, "exclusions"));
      importedSections.push("exclusions");
    }
    if (importedSections.length === 0) {
      throw new ValidationError(
        "JSON file did not contain any recognized preferences, apiProfiles, or config sections."
      );
    }
    return {
      snapshot: {
        preferences,
        apiProfiles,
        shortcodes,
        mappings,
        drinks,
        endings,
        exclusions
      },
      importedSections
    };
  }

  // extension-src/cronometer/shortcodeEngine.ts
  function parseShortcodeCommands(text, shortcodes) {
    const tokens = String(text || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    const commands = [];
    const errors = [];
    for (const token of tokens) {
      const codeMatch = token.match(/[a-z]+/i);
      const numMatch = token.match(/[0-9.]+/);
      const invalidChars = token.replace(/[a-z0-9.]/gi, "");
      if (!codeMatch || invalidChars) {
        errors.push(`Invalid command: '${token}'`);
        continue;
      }
      const code = codeMatch[0].toLowerCase();
      const sc = shortcodes[code];
      if (!sc) {
        errors.push(`Shortcode '${code}' not found.`);
        continue;
      }
      const parsedQty = numMatch ? Number.parseFloat(numMatch[0]) : Number.NaN;
      const quantity = Number.isFinite(parsedQty) ? parsedQty : sc.defaultQuantity ?? sc.baseQuantity ?? 1;
      commands.push({ code, quantity, data: sc });
    }
    return { commands, errors };
  }
  var CronometerAutomator = class {
    constructor() {
      this.pendingTimers = /* @__PURE__ */ new Set();
      this.activeClickCleanup = null;
      this.disposed = false;
    }
    /**
     * Dispatches a synthetic MouseEvent click rather than invoking native `.click()`,
     * preventing Chrome CSP errors when GWT anchors use `javascript:` hrefs.
     */
    safeClick(el) {
      if (!el) return;
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        view: window,
        buttons: 1
      });
      el.dispatchEvent(event);
    }
    async logFoodItem(foodData, quantity, callbacks) {
      if (this.disposed) return;
      const searchQuery = foodData.foodName;
      const selectUnit = foodData.unit;
      callbacks.onActiveChange(true);
      try {
        callbacks.onStep("Seeking 'Add Food' button...");
        const addFoodButton = this.findAddFoodButton();
        if (!addFoodButton) {
          throw new Error(
            "Could not find the 'Add Food' button on this page. Make sure you are logged in and in the Diary tab."
          );
        }
        this.safeClick(addFoodButton);
        await this.sleep(1500);
        callbacks.onStep("Seeking food search input...");
        const searchInput = this.findSearchInput();
        if (!searchInput) {
          throw new Error(
            "Food search input field not found. Please check that the dialog opened successfully."
          );
        }
        callbacks.onStep(`Entering search query: '${searchQuery}'`);
        await this.typeIntoGwtSearch(searchInput, searchQuery);
        await this.sleep(2200);
        callbacks.onStep("Picking first search result...");
        const firstResult = this.findFirstSearchResult();
        if (firstResult) {
          this.activateResultRow(firstResult);
          await this.sleep(1500);
        } else {
          callbacks.onStep(
            "Suggest list missing. Click the desired search result manually to continue."
          );
          callbacks.onNotify(
            "Auto-click result failed. Tap the correct result and let the extension fill quantity.",
            "warning"
          );
          await this.waitForUserOrTimeout(5e3);
        }
        callbacks.onStep(`Filling unit (${selectUnit}) and quantity (${quantity})...`);
        await this.fillUnitAndQuantity(selectUnit, quantity);
        await this.sleep(650);
        callbacks.onStep("Clicking Add/Save...");
        const saveBtn = this.findSaveButton();
        if (saveBtn) {
          this.safeClick(saveBtn);
          callbacks.onStep("Food logged successfully.");
          callbacks.onNotify(`Logged: ${quantity}x ${searchQuery}`, "success");
        } else {
          callbacks.onStep("Complete by clicking 'Add' manually.");
          callbacks.onNotify("Ready. Click Cronometer's green 'Add' button to finish.", "info");
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[CronometerAutomator] Error:", err);
        callbacks.onStep(`Automation error: ${msg}`);
        try {
          await navigator.clipboard.writeText(searchQuery);
          callbacks.onNotify(
            `Copied '${searchQuery}' to clipboard. Paste and enter ${quantity} ${selectUnit}.`,
            "warning"
          );
        } catch {
          callbacks.onNotify(
            `Backup: enter ${quantity} x ${searchQuery} (${selectUnit}) in Cronometer.`,
            "warning"
          );
        }
      }
      await this.sleep(2500);
      if (!this.disposed) {
        callbacks.onActiveChange(false);
        callbacks.onCompleteFocus();
      }
    }
    dispose() {
      this.disposed = true;
      for (const timerId of this.pendingTimers) {
        window.clearTimeout(timerId);
      }
      this.pendingTimers.clear();
      if (this.activeClickCleanup) {
        this.activeClickCleanup();
        this.activeClickCleanup = null;
      }
    }
    findAddFoodButton() {
      const selectors = [
        "button.gwt-Button.button-panel-btn",
        ".gwt-Button.button-panel-btn",
        "button.button-panel-btn",
        ".button-panel-btn",
        ".gwt-Button",
        ".add-food-btn",
        "button[title*='Add Food']",
        "div[role='button']"
      ];
      const textButtons = Array.from(document.querySelectorAll("button, div, span, a"));
      const exactMatch = textButtons.find((el) => {
        const txt = (el.textContent || "").trim();
        return txt === "Add Food";
      });
      if (exactMatch) return exactMatch;
      for (const selector of selectors) {
        const found = document.querySelector(selector);
        if (found) return found;
      }
      return textButtons.find((el) => (el.textContent || "").trim().includes("Add Food")) ?? null;
    }
    findSearchInput() {
      const direct = document.querySelector(
        ".gwt-TextBox.search-field, input.gwt-TextBox.search-field, .search-field, input[placeholder*='Search'], input.gwt-TextBox, input.search-box"
      );
      if (direct) return direct;
      if (document.activeElement && document.activeElement.tagName === "INPUT") {
        return document.activeElement;
      }
      return document.querySelector(
        ".gwt-DialogBox input[type='text'], input.gwt-SuggestBox"
      );
    }
    async typeIntoGwtSearch(input, query) {
      input.focus();
      input.value = "";
      for (let i = 0; i < query.length; i++) {
        if (this.disposed) return;
        const ch = query[i];
        input.value += ch;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keypress", { key: ch, bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
        await this.sleep(50);
      }
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
    }
    findFirstSearchResult() {
      return document.querySelector("table.crono-table.crono-table-hover tr[tabindex='0']") || document.querySelector(".crono-table-hover tr[tabindex='0']") || document.querySelector(".crono-table tr[tabindex='0']") || document.querySelector(
        ".gwt-SuggestBoxPopup .item, .search-result-row, table.suggest-popup-table tr"
      ) || document.querySelector(
        ".gwt-CellList div, .suggest-popup-item, .suggest-item"
      );
    }
    activateResultRow(row) {
      try {
        row.focus();
      } catch {
      }
      const deepClick = (target) => {
        for (const type of ["pointerdown", "pointerup"]) {
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              view: window,
              buttons: 1,
              pointerId: 1,
              isPrimary: true
            })
          );
        }
        for (const type of ["mousedown", "mouseup"]) {
          target.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              cancelable: true,
              view: window,
              buttons: 1
            })
          );
        }
        this.safeClick(target);
      };
      deepClick(row);
      const firstTd = row.querySelector("td");
      if (firstTd) {
        deepClick(firstTd);
      }
    }
    async fillUnitAndQuantity(selectUnit, quantity) {
      const amountDiv = document.querySelector(".amount") || document.querySelector("div.amount");
      if (!amountDiv) return;
      const qtyInput = amountDiv.querySelector("input");
      let sibling = amountDiv.nextElementSibling;
      while (sibling && sibling.tagName.toLowerCase() !== "div") {
        sibling = sibling.nextElementSibling;
      }
      const unitBtn = sibling?.querySelector("button") ?? null;
      if (unitBtn && selectUnit) {
        this.safeClick(unitBtn);
        await this.sleep(400);
        let menuSib = unitBtn.nextElementSibling;
        while (menuSib && menuSib.tagName.toLowerCase() !== "div") {
          menuSib = menuSib.nextElementSibling;
        }
        if (menuSib) {
          const anchors = Array.from(menuSib.querySelectorAll("a"));
          const wanted = selectUnit.toLowerCase();
          const match = anchors.find((a) => (a.textContent || "").trim().toLowerCase() === wanted) ?? anchors.find((a) => (a.textContent || "").trim().toLowerCase().includes(wanted));
          if (match) {
            this.safeClick(match);
          }
        }
      }
      await this.sleep(500);
      if (qtyInput) {
        qtyInput.focus();
        qtyInput.value = String(quantity);
        qtyInput.dispatchEvent(new Event("input", { bubbles: true }));
        qtyInput.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    findSaveButton() {
      const direct = document.querySelector(".add-to-diary-btn-container button") || document.querySelector(".add-to-diary-btn-container > button") || document.querySelector("button.save-btn");
      if (direct) return direct;
      const buttons = Array.from(document.querySelectorAll(".gwt-DialogBox button, button"));
      return buttons.find((btn) => {
        const txt = (btn.textContent || "").trim().toLowerCase();
        return txt === "add" || txt === "save" || txt.includes("add food");
      }) ?? null;
    }
    sleep(ms) {
      return new Promise((resolve) => {
        const id = window.setTimeout(() => {
          this.pendingTimers.delete(id);
          resolve();
        }, ms);
        this.pendingTimers.add(id);
      });
    }
    waitForUserOrTimeout(ms) {
      return new Promise((resolve) => {
        const cleanup = () => {
          window.clearTimeout(timerId);
          this.pendingTimers.delete(timerId);
          document.removeEventListener("click", onClick);
          this.activeClickCleanup = null;
        };
        const onClick = () => {
          cleanup();
          resolve();
        };
        const timerId = window.setTimeout(() => {
          cleanup();
          resolve();
        }, ms);
        this.pendingTimers.add(timerId);
        this.activeClickCleanup = cleanup;
        document.addEventListener("click", onClick);
      });
    }
  };

  // extension-src/cronometer/sidebarTemplate.ts
  function buildCronometerSidebarHtml() {
    return `
      <!-- Sidebar Title Header (Classic View) -->
      <div id="cronometer-sc-classic-header" style="padding: 12px 14px; border-bottom: 1px solid #334155; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; background-color: #0f172a; flex-shrink: 0;">
        <h3 style="margin: 0; font-size: 14px; font-weight: 600; color: #4caf50; display: flex; align-items: center; gap: 6px; min-width: 0;">
          <span>\u2328\uFE0F</span><span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">Shortcode Input Sidebar</span>
        </h3>
        <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
          <button id="cronometer-sc-position" type="button" style="background: none; border: none; display: flex; align-items: center; justify-content: center; padding: 4px; cursor: pointer; transition: background-color 0.2s; border-radius: 4px;" title="Toggle Sidebar Position">
            <svg id="cronometer-sc-position-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;">
              <line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline>
            </svg>
          </button>
          <button id="cronometer-sc-pin" type="button" style="background: none; border: none; display: flex; align-items: center; justify-content: center; padding: 4px; cursor: pointer; transition: background-color 0.2s; border-radius: 4px;" title="Pin Sidebar">
            <svg id="cronometer-sc-pin-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;">
              <line x1="12" y1="17" x2="12" y2="22"></line>
              <path d="M5 17h14v-1.76a2 2 0 0 0-.44-1.24l-2.33-2.9A2 2 0 0 1 15.79 9.9V5a1 1 0 0 0-1-1H9.21a1 1 0 0 0-1 1v4.9a2 2 0 0 1-.44 1.21l-2.33 2.9a2 2 0 0 0-.44 1.24V17Z"></path>
            </svg>
          </button>
          <button id="cronometer-sc-close" type="button" style="background: none; border: none; color: #94a3b8; font-size: 20px; cursor: pointer; padding: 4px; line-height: 1; display: flex; align-items: center; justify-content: center;" title="Close Panel">&times;</button>
        </div>
      </div>

      <!-- Compact Side Panel Title Header (Workbench View) -->
      <div id="cronometer-sc-workbench-panel-header" style="display: none; min-height: 36px; box-sizing: border-box; padding: 4px 12px; border-bottom: 1px solid #334155; justify-content: space-between; align-items: center; gap: 6px; background-color: #0f172a; flex-shrink: 0;">
        <span id="cronometer-sc-workbench-panel-title" style="font-size: 12px; font-weight: 600; color: #cbd5e1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;">Log Food</span>
        <button id="cronometer-sc-workbench-collapse" type="button" title="Collapse side panel" style="background: none; border: none; color: #94a3b8; font-size: 14px; cursor: pointer; padding: 2px 6px; border-radius: 4px; line-height: 1; flex-shrink: 0;">&laquo;</button>
      </div>

      <!-- Primary & Secondary Icon Navigation -->
      <div style="display: flex; flex-direction: column; background-color: #0f172a; border-bottom: 1px solid #334155; flex-shrink: 0;">
        <div id="cronometer-sc-primary-nav-row" style="display: flex; flex-wrap: wrap; width: 100%;">
          <button id="cronometer-sc-tabbtn-log" type="button" title="Log Food" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid #4caf50; color: #4caf50; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
          </button>
          <button id="cronometer-sc-tabbtn-manage" type="button" title="Manage" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>
          </button>
          <button id="cronometer-sc-tabbtn-spreadsheet" type="button" title="Spreadsheet output" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;"><rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><line x1="3" x2="21" y1="9" y2="9" /><line x1="3" x2="21" y1="15" y2="15" /><line x1="9" x2="9" y1="9" y2="21" /><line x1="15" x2="15" y1="9" y2="21" /></svg>
          </button>
          <button id="cronometer-sc-tabbtn-calendar" type="button" title="Calendar" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
          </button>
        </div>
        <div id="cronometer-sc-secondary-nav" style="display: none; flex-wrap: wrap; width: 100%; background-color: rgba(15,23,42,0.5); border-top: 1px solid #1e293b;">
          <button id="cronometer-sc-tabbtn-mappings" type="button" title="Mappings" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>
          </button>
          <button id="cronometer-sc-tabbtn-drinks" type="button" title="Drinks Excluded" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;"><path d="M17 8h1a4 4 0 1 1 0 8h-1"></path><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path><line x1="6" x2="6" y1="2" y2="4"></line><line x1="10" x2="10" y1="2" y2="4"></line><line x1="14" x2="14" y1="2" y2="4"></line></svg>
          </button>
          <button id="cronometer-sc-tabbtn-endings" type="button" title="Trim Endings" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;"><circle cx="6" cy="6" r="3"></circle><path d="M8.12 8.12 12 12"></path><path d="M20 4 8.12 15.88"></path><circle cx="6" cy="18" r="3"></circle><path d="M14.8 14.8 20 20"></path></svg>
          </button>
          <button id="cronometer-sc-tabbtn-water" type="button" title="Water Adjustment Calculation" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path></svg>
          </button>
          <button id="cronometer-sc-tabbtn-summary" type="button" title="Generate summary" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
          </button>
        </div>
      </div>

      <!-- TAB 1: Log Food Pane -->
      <div id="cronometer-sc-tab-log" style="display: flex; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; background-color: #1e293b;">
        <div style="padding: 12px; border-bottom: 1px solid #334155; background-color: rgba(15,23,42,0.15);">
          <label for="cronometer-sc-input" style="display: block; font-size: 10px; color: #94a3b8; margin-bottom: 6px; font-weight: 600;">Shortcode command</label>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; min-width: 0;">
            <input type="text" id="cronometer-sc-input" placeholder="e.g. 2e 1.5b pb" autocomplete="off" style="flex: 1 1 120px; min-width: 0; width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 6px; border: 1px solid #475569; background-color: #0f172a; color: white; font-family: 'JetBrains Mono', monospace; font-size: 13px; outline: none;" />
            <button id="cronometer-sc-log-btn" type="button" style="flex: 0 1 auto; min-height: 34px; background-color: #4caf50; color: white; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 12px;">Log</button>
          </div>
          <p style="margin: 6px 0 0 0; font-size: 10px; color: #64748b; font-style: italic; line-height: 1.35;">
            Syntax: [qty][code] or [code][qty] separated by spaces. E.g. 2.5e or e2.5 (2.5 Eggs), pb (1 Peanut Butter).
          </p>
        </div>

        <div style="padding: 12px; flex: 1; min-width: 0; overflow-y: auto;">
          <!-- Automation active banner -->
          <div id="cronometer-sc-active-automation" style="display: none; background-color: #0c4a6e; border: 1px solid #0369a1; padding: 10px; border-radius: 6px; margin-bottom: 12px;">
            <h4 id="cronometer-sc-active-title" style="margin: 0 0 4px 0; font-size: 11px; font-weight: 600; color: #38bdf8;">\u2699\uFE0F Auto Input Active</h4>
            <div id="cronometer-sc-step" style="font-size: 10px; color: #bae6fd; font-family: 'JetBrains Mono', monospace; word-break: break-word;">Ready</div>
          </div>

          <div id="cronometer-sc-list-heading" style="margin-bottom: 8px; font-size: 10px; color: #94a3b8; font-weight: 600; letter-spacing: 0.03em;">My Registered Shortcodes (0)</div>
          <div id="cronometer-sc-list" style="display: flex; flex-direction: column; gap: 6px; min-width: 0;"></div>
        </div>
      </div>

      <!-- TAB 2: Manage GUI Form Pane -->
      <div id="cronometer-sc-tab-manage" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-form-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add New Shortcode</h4>
            <span id="cronometer-sc-form-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-form-code" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Shortcode</label>
            <input type="text" id="cronometer-sc-form-code" placeholder="e.g. e" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 12px; font-family: 'JetBrains Mono', monospace; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none;" />
            <div id="cronometer-sc-form-code-error" style="display: none; color: #ef4444; font-size: 9px; margin-top: 2px;">Shortcode must be alphabetic.</div>
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-form-name" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Food Name Query</label>
            <input type="text" id="cronometer-sc-form-name" placeholder="e.g. Eggs, Whole" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none;" />
          </div>

          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;">
            <div style="flex: 1 1 84px; min-width: 0;">
              <label for="cronometer-sc-form-qty" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Default Quantity</label>
              <input type="number" id="cronometer-sc-form-qty" value="1" step="any" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none; font-family: 'JetBrains Mono', monospace;" />
            </div>
            <div style="flex: 1 1 84px; min-width: 0;">
              <label for="cronometer-sc-form-unit" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Unit</label>
              <input type="text" id="cronometer-sc-form-unit" placeholder="g" value="g" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none; font-family: 'JetBrains Mono', monospace;" />
            </div>
          </div>

          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px;">
            <button id="cronometer-sc-form-cancel" type="button" style="display: none; background: none; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 500; cursor: pointer; padding: 6px 10px; border-radius: 4px; flex: 1 1 70px;">Cancel</button>
            <button id="cronometer-sc-form-save" type="button" style="background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px; flex: 2 1 110px;">Create Shortcode</button>
          </div>
        </div>

        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Edit or Delete entries</div>
        <div id="cronometer-sc-manage-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- SECONDARY TAB: Mappings Pane -->
      <div id="cronometer-sc-tab-mappings" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-mapping-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add New Mapping</h4>
            <span id="cronometer-sc-mapping-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-mapping-source" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Cronometer Food Name (Source)</label>
            <input type="text" id="cronometer-sc-mapping-source" placeholder="e.g. Mung Beans, Mature Seeds" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none;" />
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-mapping-target" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Preferred Food Name (Target)</label>
            <input type="text" id="cronometer-sc-mapping-target" placeholder="e.g. Mung Beans" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none;" />
          </div>

          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px;">
            <button id="cronometer-sc-mapping-cancel" type="button" style="display: none; background: none; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 500; cursor: pointer; padding: 6px 10px; border-radius: 4px; flex: 1 1 70px;">Cancel</button>
            <button id="cronometer-sc-mapping-save" type="button" style="background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px; flex: 2 1 110px;">Create Mapping</button>
          </div>
        </div>

        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Edit or Delete existing mappings</div>
        <div id="cronometer-sc-mapping-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- SECONDARY TAB: Drinks Excluded Pane -->
      <div id="cronometer-sc-tab-drinks" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-drink-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add New Drink Filter</h4>
            <span id="cronometer-sc-drink-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>
          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-drink-name" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Drink / Liquid Name</label>
            <input type="text" id="cronometer-sc-drink-name" placeholder="e.g. Coffee" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none;" />
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px;">
            <button id="cronometer-sc-drink-save" type="button" style="flex: 2 1 100px; background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Add Drink</button>
            <button id="cronometer-sc-drink-cancel" type="button" style="display: none; flex: 1 1 70px; background-color: transparent; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Cancel</button>
          </div>
        </div>
        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Drinks Excluded From Weight</div>
        <div id="cronometer-sc-drink-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- SECONDARY TAB: Trim Endings Pane -->
      <div id="cronometer-sc-tab-endings" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-ending-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add Endings To Trim</h4>
            <span id="cronometer-sc-ending-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>
          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-ending-name" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Ending String</label>
            <input type="text" id="cronometer-sc-ending-name" placeholder="e.g. , raw" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; outline: none;" />
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px;">
            <button id="cronometer-sc-ending-save" type="button" style="flex: 2 1 100px; background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Add Ending</button>
            <button id="cronometer-sc-ending-cancel" type="button" style="display: none; flex: 1 1 70px; background-color: transparent; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Cancel</button>
          </div>
        </div>
        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Endings Trimmed From Names</div>
        <div id="cronometer-sc-ending-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- SECONDARY TAB: Water Adjustment Pane -->
      <div id="cronometer-sc-tab-water" style="display: none; flex-direction: column; flex: 1; min-width: 0; padding: 12px; background-color: #1e293b; overflow-y: auto;">
        <h4 style="margin: 0 0 10px 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Water Adjustment Calculation</h4>
        <button id="cronometer-sc-btn-generate-water" type="button" style="background-color: #4caf50; color: white; border: none; padding: 10px 12px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px; margin-bottom: 12px;">Generate Summary</button>

        <div id="cronometer-sc-water-result-container" style="display: none; flex-direction: column; flex: 1; background-color: #0f172a; border: 1px solid #334155; border-radius: 6px; padding: 10px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 8px;">
            <span style="font-size: 9px; color: #94a3b8; font-weight: 600;">Summary Output</span>
            <button id="cronometer-sc-btn-copy-water" type="button" style="background-color: #1e293b; color: #4caf50; border: 1px solid #334155; padding: 4px 8px; border-radius: 4px; font-size: 9px; font-weight: 600; cursor: pointer;">Copy</button>
          </div>
          <textarea id="cronometer-sc-water-textarea" readonly style="width: 100%; flex: 1; min-height: 100px; box-sizing: border-box; background: transparent; color: #cbd5e1; border: none; font-family: 'JetBrains Mono', monospace; font-size: 10px; resize: none; outline: none; line-height: 1.4; margin-bottom: 10px;"></textarea>

          <label for="cronometer-sc-water-input" style="font-size: 10px; color: #94a3b8; font-weight: 600; margin-bottom: 4px;">Actual finished weight (g):</label>
          <input type="number" id="cronometer-sc-water-input" step="any" placeholder="e.g. 500" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 6px 8px; border-radius: 4px; border: 1px solid #475569; background-color: #1e293b; color: white; font-family: 'JetBrains Mono', monospace; font-size: 11px; outline: none; margin-bottom: 8px;" />

          <div style="display: flex; flex-wrap: wrap; justify-content: flex-start; align-items: center; gap: 10px;">
            <div id="cronometer-sc-water-diff" style="font-size: 11px; color: #4caf50; font-weight: bold;"></div>
            <button id="cronometer-sc-btn-log-water" type="button" style="display: none; background-color: #3b82f6; color: white; border: none; padding: 6px 12px; border-radius: 4px; font-weight: 600; cursor: pointer; font-size: 10px;">Log</button>
          </div>
        </div>
      </div>

      <!-- SECONDARY TAB: Generate Summary Pane -->
      <div id="cronometer-sc-tab-summary" style="display: none; flex-direction: column; flex: 1; min-width: 0; padding: 12px; background-color: #1e293b; overflow-y: auto;">
        <h4 style="margin: 0 0 10px 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Generate Summary</h4>
        <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px;">
          <button id="cronometer-sc-btn-generate-summary" type="button" style="flex: 1 1 78px; min-width: 72px; background-color: #4caf50; color: white; border: none; padding: 8px 6px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px;">Generate</button>
          <button id="cronometer-sc-btn-folder-summary" type="button" style="flex: 1 1 78px; min-width: 72px; background-color: #334155; color: white; border: 1px solid #475569; padding: 8px 6px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px;">Folder</button>
          <button id="cronometer-sc-btn-write-summary" type="button" style="flex: 1 1 78px; min-width: 72px; background-color: #3b82f6; color: white; border: none; padding: 8px 6px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px;">Write</button>
        </div>
        <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 10px; background: rgba(15,23,42,0.5); padding: 6px 8px; border-radius: 4px; border: 1px solid #334155;">
          <span style="font-size: 10px; color: #94a3b8; font-weight: 600;">Detail Format:</span>
          <div style="display: flex; gap: 4px; background: #0f172a; padding: 2px; border-radius: 4px; border: 1px solid #334155;">
            <button id="cronometer-sc-fmt-html" type="button" style="padding: 3px 10px; border: none; border-radius: 3px; font-size: 10px; font-weight: 600; cursor: pointer; transition: all 0.2s;">HTML</button>
            <button id="cronometer-sc-fmt-pdf" type="button" style="padding: 3px 10px; border: none; border-radius: 3px; font-size: 10px; font-weight: 600; cursor: pointer; transition: all 0.2s;">PDF</button>
          </div>
        </div>
        <div id="cronometer-sc-summary-folder-info" title="Click to edit or set folder path string" style="font-size: 10px; color: #94a3b8; font-family: 'JetBrains Mono', monospace; word-break: break-all; margin-bottom: 8px; background: rgba(15,23,42,0.5); padding: 6px 8px; border-radius: 4px; border: 1px solid #334155; cursor: pointer;">
          Folder: <span id="cronometer-sc-summary-folder-name" style="color: #38bdf8;">No folder selected</span>
        </div>

        <!-- Inline folder path editor (replaces native window.prompt) -->
        <div id="cronometer-sc-summary-path-editor" style="display: none; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 10px;">
          <input id="cronometer-sc-summary-path-input" type="text" placeholder="Specify folder path string (optional)" style="flex: 1 1 110px; min-width: 0; background: #0f172a; border: 1px solid #475569; color: #f8fafc; padding: 5px 8px; border-radius: 4px; font-size: 10px; font-family: 'JetBrains Mono', monospace; outline: none;" />
          <button id="cronometer-sc-summary-path-save" type="button" style="flex: 0 1 auto; background: #4caf50; border: none; color: #ffffff; padding: 5px 8px; border-radius: 4px; font-size: 10px; font-weight: 600; cursor: pointer;">Save</button>
          <button id="cronometer-sc-summary-path-cancel" type="button" style="flex: 0 1 auto; background: #334155; border: none; color: #cbd5e1; padding: 5px 8px; border-radius: 4px; font-size: 10px; cursor: pointer;">Cancel</button>
        </div>

        <div id="cronometer-sc-summary-result-container" style="display: none; flex-direction: column; flex: 1; background-color: #0f172a; border: 1px solid #334155; border-radius: 6px; padding: 10px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 8px;">
            <span style="font-size: 9px; color: #94a3b8; font-weight: 600;">Summary Output</span>
            <button id="cronometer-sc-btn-copy-summary" type="button" style="background-color: #1e293b; color: #4caf50; border: 1px solid #334155; padding: 4px 8px; border-radius: 4px; font-size: 9px; font-weight: 600; cursor: pointer;">Copy</button>
          </div>
          <textarea id="cronometer-sc-summary-textarea" readonly style="width: 100%; flex: 1; min-height: 150px; box-sizing: border-box; background: transparent; color: #cbd5e1; border: none; font-family: 'JetBrains Mono', monospace; font-size: 10px; resize: none; outline: none; line-height: 1.4;"></textarea>
        </div>
      </div>

      <!-- PRIMARY TAB: Calendar Pane -->
      <div id="cronometer-sc-tab-calendar" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; overflow-x: hidden;"></div>

      <!-- Footer (Classic View) -->
      <div id="cronometer-sc-classic-footer" style="padding: 10px 12px; border-top: 1px solid #334155; background-color: #0f172a; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; font-size: 10px; color: #94a3b8; flex-shrink: 0;">
        <span>Configure shortcuts in real-time</span>
        <span style="color: #4caf50; font-weight: bold;">Live sidebar</span>
      </div>
      <div id="cronometer-sc-resizer" style="position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; cursor: col-resize; z-index: 999999; background: transparent;"></div>
  `;
  }

  // extension-src/cronometer/workbenchShell.ts
  var MENU_BAR_HEIGHT = 32;
  var ACTIVITY_BAR_WIDTH = 48;
  var TAB_BAR_HEIGHT = 36;
  var STATUS_BAR_HEIGHT = 24;
  var DEFAULT_WORKBENCH_SIDE_WIDTH = 340;
  var PRIMARY_TAB_LABELS = {
    log: "Log Food",
    manage: "Manage",
    spreadsheet: "Spreadsheet output",
    calendar: "Calendar"
  };
  var MAIN_TAB_META = {
    cronometer: { icon: "\u{1F34E}", label: "Cronometer" },
    preferences: { icon: "\u2699\uFE0F", label: "Preferences" }
  };
  function toDayMainTabId(date) {
    return `day:${toIsoDateKey(date)}`;
  }
  function parseDayMainTabId(tabId) {
    if (!tabId || !tabId.startsWith("day:")) return null;
    return parseIsoDateKey(tabId.slice(4));
  }
  var VALID_SHEET_SCOPES = /* @__PURE__ */ new Set([
    "all",
    ...NUTRIENT_GROUPS.map((g) => g.id)
  ]);
  function toNutrientSheetMainTabId(date, scope) {
    return `sheet:${toIsoDateKey(date)}:${scope}`;
  }
  function parseNutrientSheetMainTabId(tabId) {
    if (!tabId || !tabId.startsWith("sheet:")) return null;
    const parts = tabId.slice(6).split(":");
    if (parts.length !== 2) return null;
    const [isoDate, rawScope] = parts;
    const date = parseIsoDateKey(isoDate);
    if (!date || !VALID_SHEET_SCOPES.has(rawScope)) return null;
    return {
      date,
      isoDate,
      scope: rawScope
    };
  }
  function getMainTabMeta(tabId) {
    if (tabId === "cronometer" || tabId === "preferences") {
      return MAIN_TAB_META[tabId];
    }
    const parsedDay = parseDayMainTabId(tabId);
    if (parsedDay) {
      return { icon: "\u{1F4C5}", label: formatShortDisplayDate(parsedDay) };
    }
    const parsedSheet = parseNutrientSheetMainTabId(tabId);
    if (parsedSheet) {
      const scopeLabel = parsedSheet.scope === "all" ? "All Nutrients" : NUTRIENT_GROUPS.find((g) => g.id === parsedSheet.scope)?.label ?? parsedSheet.scope;
      return {
        icon: "\u{1F4CA}",
        label: `${scopeLabel} \xB7 ${formatShortDisplayDate(parsedSheet.date)}`
      };
    }
    return { icon: "\u{1F4C5}", label: tabId.replace(/^(day|sheet):/, "") };
  }
  var ACTIVITY_ICONS = {
    log: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>',
    manage: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>',
    spreadsheet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><line x1="3" x2="21" y1="9" y2="9" /><line x1="3" x2="21" y1="15" y2="15" /><line x1="9" x2="9" y1="9" y2="21" /><line x1="15" x2="15" y1="9" y2="21" /></svg>',
    calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>'
  };
  var LIGHT_CHROME = {
    barBg: "#f8fafc",
    barBorder: "#cbd5e1",
    barText: "#0f172a",
    barTextMuted: "#475569",
    barHover: "#e2e8f0",
    dropdownBg: "#ffffff",
    dropdownBorder: "#cbd5e1",
    dropdownShadow: "0 10px 25px rgba(15, 23, 42, 0.14)",
    tabBarBg: "#f1f5f9",
    tabActiveBg: "#ffffff",
    tabActiveText: "#0f172a",
    tabInactiveBg: "#e2e8f0",
    canvasBg: "#f8fafc",
    accentGreen: "#16a34a",
    accentGreenTint: "rgba(22, 163, 74, 0.1)",
    accentBlue: "#2563eb",
    accentRed: "#dc2626"
  };
  var DARK_CHROME = {
    barBg: "#0b1120",
    barBorder: "#1e293b",
    barText: "#e2e8f0",
    barTextMuted: "#94a3b8",
    barHover: "#1e293b",
    dropdownBg: "#0f172a",
    dropdownBorder: "#334155",
    dropdownShadow: "0 10px 25px rgba(0, 0, 0, 0.45)",
    tabBarBg: "#0f172a",
    tabActiveBg: "#1e293b",
    tabActiveText: "#f8fafc",
    tabInactiveBg: "#0f172a",
    canvasBg: "#0f172a",
    accentGreen: "#4caf50",
    accentGreenTint: "rgba(76, 175, 80, 0.1)",
    accentBlue: "#3b82f6",
    accentRed: "#ef4444"
  };
  function openMainTabState(openMainTabs, tabId) {
    const nextTabs = openMainTabs.includes(tabId) ? [...openMainTabs] : [...openMainTabs, tabId];
    return { openMainTabs: nextTabs, activeMainTab: tabId };
  }
  function closeMainTabState(openMainTabs, activeMainTab, tabIdToClose) {
    const idx = openMainTabs.indexOf(tabIdToClose);
    if (idx === -1) {
      return { openMainTabs: [...openMainTabs], activeMainTab };
    }
    const nextTabs = openMainTabs.filter((t) => t !== tabIdToClose);
    if (nextTabs.length === 0) {
      return { openMainTabs: [], activeMainTab: null };
    }
    if (activeMainTab !== tabIdToClose) {
      return { openMainTabs: nextTabs, activeMainTab };
    }
    const fallbackIndex = Math.min(idx, nextTabs.length - 1);
    return { openMainTabs: nextTabs, activeMainTab: nextTabs[fallbackIndex] };
  }
  function clampWorkbenchSideWidth(width) {
    const numeric = Number.isFinite(width) ? Math.round(width) : DEFAULT_WORKBENCH_SIDE_WIDTH;
    return Math.max(180, Math.min(720, numeric));
  }
  function getWorkbenchLeftOffset(sideOpen, sideWidth) {
    return ACTIVITY_BAR_WIDTH + (sideOpen ? clampWorkbenchSideWidth(sideWidth) : 0);
  }
  function isToggleViewShortcut(ev) {
    return (ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "k";
  }
  function buildSidebarThemeCss(theme) {
    if (theme !== "light") return "";
    return `
    #cronometer-sc-sidebar[data-theme="light"] {
      background-color: #ffffff !important;
      color: #0f172a !important;
      border-color: #cbd5e1 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-classic-header,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-workbench-panel-header,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-classic-footer,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-secondary-nav {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
      color: #334155 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-workbench-panel-title {
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-primary-nav-row {
      background-color: #f8fafc !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] > div[style*="background-color: #0f172a"],
    #cronometer-sc-sidebar[data-theme="light"] > div[style*="background-color: rgb(15, 23, 42)"] {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] [id^="cronometer-sc-tab-"] {
      background-color: #ffffff !important;
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] div[style*="background-color: #0f172a"],
    #cronometer-sc-sidebar[data-theme="light"] div[style*="background-color: rgb(15, 23, 42)"],
    #cronometer-sc-sidebar[data-theme="light"] div[style*="background-color: rgba(15,23,42"],
    #cronometer-sc-sidebar[data-theme="light"] div[style*="background: rgba(15,23,42"],
    #cronometer-sc-sidebar[data-theme="light"] div[style*="background: #0f172a"] {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] input[type="text"],
    #cronometer-sc-sidebar[data-theme="light"] input[type="number"],
    #cronometer-sc-sidebar[data-theme="light"] textarea {
      background-color: #ffffff !important;
      color: #0f172a !important;
      border-color: #cbd5e1 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-water-textarea,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-summary-textarea {
      background-color: transparent !important;
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] label,
    #cronometer-sc-sidebar[data-theme="light"] h4,
    #cronometer-sc-sidebar[data-theme="light"] p,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-list-heading,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-summary-folder-info {
      color: #334155 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-summary-folder-name {
      color: #2563eb !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] code {
      background-color: #e2e8f0 !important;
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-active-automation {
      background-color: #eff6ff !important;
      border-color: #93c5fd !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-active-title {
      color: #1d4ed8 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-step {
      color: #1e40af !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-glossary-card {
      background-color: #f8fafc !important;
      border: 1px solid #cbd5e1 !important;
      border-left: 3px solid #16a34a !important;
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-glossary-code {
      color: #15803d !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-glossary-qty {
      color: #334155 !important;
      font-weight: 500 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-glossary-name {
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-glossary-footer {
      border-top-color: #cbd5e1 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .cronometer-sc-inject-btn {
      color: #15803d !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-list-card {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-list-title {
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-list-sub {
      color: #334155 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-list-pill {
      background-color: #e2e8f0 !important;
      color: #0f172a !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] .sc-glossary-empty,
    #cronometer-sc-sidebar[data-theme="light"] .sc-list-empty {
      color: #475569 !important;
    }
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-btn-folder-summary,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-btn-copy-water,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-btn-copy-summary,
    #cronometer-sc-sidebar[data-theme="light"] #cronometer-sc-summary-path-cancel {
      background-color: #f1f5f9 !important;
      color: #0f172a !important;
      border-color: #cbd5e1 !important;
    }
  `;
  }
  function buildPageOverlayHideCss(hideCookiePreferencesButton, hideSupportButton) {
    const rules = [];
    if (hideCookiePreferencesButton) {
      rules.push(`
      #CookiebotWidget,
      .CookiebotWidget,
      button.CookiebotWidget-logo,
      button[aria-label="Open cookie settings widget"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `);
    }
    if (hideSupportButton) {
      rules.push(`
      iframe#launcher,
      iframe[id="launcher"],
      iframe[data-product="web_widget"],
      iframe[title*="Opens a widget" i],
      iframe[title*="Button to launch messaging" i],
      [class*="WidgetLauncherContainer"],
      div:has(> div > button[data-testid="launcher"][aria-label="Support"]),
      button[data-testid="launcher"][aria-label="Support"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `);
    }
    return rules.join("");
  }
  function buildCronometerFixedChromeCss(insets) {
    const right = Math.max(0, Math.round(insets.right));
    const top = Math.max(0, Math.round(insets.top));
    const bottom = Math.max(0, Math.round(insets.bottom));
    const vert = top + bottom;
    return `
    .wrapper {
      overflow-x: clip !important;
      overflow-y: visible !important;
    }
    #sidebar {
      position: relative !important;
      overflow: visible !important;
      flex-shrink: 0 !important;
    }
    #sidebar > .sidebar-content {
      position: sticky !important;
      top: ${top}px !important;
      height: calc(100vh - ${vert}px) !important;
      max-height: calc(100vh - ${vert}px) !important;
      min-height: 0 !important;
      overflow: hidden !important;
      box-sizing: border-box !important;
    }
    #sidebar > .sidebar-content > div {
      display: flex !important;
      flex-direction: column !important;
      align-items: stretch !important;
      width: 100% !important;
      height: 100% !important;
      min-height: 0 !important;
      box-sizing: border-box !important;
    }
    #sidebar .logo-container {
      position: relative !important;
      top: auto !important;
      left: auto !important;
      right: auto !important;
      bottom: auto !important;
      flex: 0 0 auto !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 8px !important;
      width: 100% !important;
      min-height: 56px !important;
      margin: 0 !important;
      padding: 8px 12px !important;
      box-sizing: border-box !important;
      z-index: 2 !important;
    }
    #sidebar .logo-container > div {
      margin-right: auto !important;
      min-width: 0 !important;
    }
    #sidebar .logo-container button.sidebar-toggle {
      position: relative !important;
      top: auto !important;
      left: auto !important;
      right: auto !important;
      bottom: auto !important;
      margin: 0 !important;
      flex: 0 0 auto !important;
    }
    #sidebar .sidebar-link-container {
      position: relative !important;
      top: auto !important;
      left: auto !important;
      right: auto !important;
      bottom: auto !important;
      flex: 1 1 auto !important;
      min-height: 0 !important;
      height: auto !important;
      max-height: 100% !important;
      width: 100% !important;
      margin-top: 0 !important;
      padding-top: 4px !important;
      overflow-y: auto !important;
      overflow-x: hidden !important;
      box-sizing: border-box !important;
    }
    .sticky-xxl-top {
      top: ${top + 16}px !important;
    }
    .coach-chat-shell {
      bottom: ${bottom}px !important;
      right: ${right}px !important;
    }
  `;
  }
  function buildCronometerModalViewportCss(insets) {
    const left = Math.max(0, Math.round(insets.left));
    const right = Math.max(0, Math.round(insets.right));
    const top = Math.max(0, Math.round(insets.top));
    const bottom = Math.max(0, Math.round(insets.bottom));
    const horiz = left + right;
    const vert = top + bottom;
    return `
    body > .gwt-PopupPanelGlass,
    .gwt-PopupPanelGlass,
    .modal-backdrop,
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    [role="dialog"].modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      left: ${left}px !important;
      right: ${right}px !important;
      top: ${top}px !important;
      bottom: ${bottom}px !important;
      width: calc(100vw - ${horiz}px) !important;
      height: calc(100vh - ${vert}px) !important;
      max-width: calc(100vw - ${horiz}px) !important;
      max-height: calc(100vh - ${vert}px) !important;
      box-sizing: border-box !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    [role="dialog"].modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      overflow-y: auto !important;
      overflow-x: hidden !important;
      padding-bottom: 16px !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-dialog {
      max-width: calc(100vw - ${horiz + 24}px) !important;
      box-sizing: border-box !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-content {
      max-height: calc(100vh - ${vert + 24}px) !important;
      display: flex !important;
      flex-direction: column !important;
      overflow: hidden !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-body {
      overflow-y: auto !important;
      min-height: 0 !important;
    }
    .gwt-DialogBox:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    body > [role="dialog"]:not(.modal):not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    body > [aria-modal="true"]:not(.modal):not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      position: fixed !important;
      left: calc(${left}px + (100vw - ${horiz}px) / 2) !important;
      top: calc(${top}px + (100vh - ${vert}px) / 2) !important;
      right: auto !important;
      bottom: auto !important;
      transform: translate(-50%, -50%) !important;
      margin: 0 !important;
      max-width: calc(100vw - ${horiz + 20}px) !important;
      max-height: calc(100vh - ${vert + 16}px) !important;
      overflow-y: auto !important;
      overflow-x: auto !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      display: flex !important;
      flex-direction: column !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) > .popupContent {
      display: flex !important;
      flex-direction: column !important;
      flex: 1 1 auto !important;
      min-height: 0 !important;
      max-height: calc(100vh - ${vert + 16}px) !important;
      overflow-y: auto !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) > .popupContent > .container {
      display: flex !important;
      flex-direction: column !important;
      flex: 1 1 auto !important;
      min-height: 0 !important;
      max-height: 100% !important;
      overflow-y: auto !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .titlebar-container,
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .static-panel {
      flex: 0 0 auto !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .dynamic-add-exercise-container {
      display: flex !important;
      flex-direction: column !important;
      flex: 1 1 auto !important;
      min-height: 0 !important;
      max-height: calc(100vh - ${vert + 84}px) !important;
      overflow-y: auto !important;
      padding-bottom: 8px !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .top-level-scroll-container {
      flex: 1 1 auto !important;
      min-height: 120px !important;
      max-height: clamp(160px, calc(100vh - ${vert + 260}px), 520px) !important;
      overflow: auto !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .top-level-scroll-container .gwt-TabPanelBottom [style*="overflow: auto"] {
      max-height: clamp(120px, calc(100vh - ${vert + 340}px), 420px) !important;
    }
    .gwt-DialogBox:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .dialogContent,
    .gwt-DialogBox:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .dialogMiddleCenterInner {
      max-width: calc(100vw - ${horiz + 36}px) !important;
      box-sizing: border-box !important;
    }
  `;
  }
  function buildWorkbenchLayoutCss(state) {
    const themeCss = buildSidebarThemeCss(state.theme);
    const overlayCss = buildPageOverlayHideCss(
      state.hideCookiePreferencesButton,
      state.hideSupportButton
    );
    if (state.viewMode === "workbench") {
      const leftOffset = getWorkbenchLeftOffset(state.workbenchSideOpen, state.workbenchSideWidth);
      const topOffset = MENU_BAR_HEIGHT + TAB_BAR_HEIGHT;
      const bottomOffset = STATUS_BAR_HEIGHT;
      const hidePageScroll = state.activeMainTab !== "cronometer";
      const insets2 = {
        left: leftOffset,
        right: 0,
        top: topOffset,
        bottom: bottomOffset
      };
      const modalCss2 = buildCronometerModalViewportCss(insets2);
      const fixedChromeCss2 = buildCronometerFixedChromeCss(insets2);
      return `html { width: calc(100% - ${leftOffset}px) !important; margin-left: ${leftOffset}px !important; margin-right: 0px !important; margin-top: ${topOffset}px !important; padding-bottom: ${bottomOffset}px !important; min-height: calc(100vh - ${topOffset + bottomOffset}px) !important; box-sizing: border-box !important; ` + (hidePageScroll ? `overflow: hidden !important; ` : "") + `}body { width: 100% !important; min-width: 0 !important; }body > div { max-width: 100% !important; }` + fixedChromeCss2 + modalCss2 + themeCss + overlayCss;
    }
    const classicBottom = state.watchTarget ? STATUS_BAR_HEIGHT : 0;
    if (state.classicOpen && state.classicPinned) {
      const marginProp = state.classicPosition === "left" ? "margin-left" : "margin-right";
      const clearProp = state.classicPosition === "left" ? "margin-right" : "margin-left";
      const insets2 = {
        left: state.classicPosition === "left" ? state.classicWidth : 0,
        right: state.classicPosition === "right" ? state.classicWidth : 0,
        top: MENU_BAR_HEIGHT,
        bottom: classicBottom
      };
      const modalCss2 = buildCronometerModalViewportCss(insets2);
      const fixedChromeCss2 = buildCronometerFixedChromeCss(insets2);
      return `html { width: calc(100% - ${state.classicWidth}px) !important; ${marginProp}: ${state.classicWidth}px !important; ${clearProp}: 0px !important; margin-top: ${MENU_BAR_HEIGHT}px !important; padding-bottom: ${classicBottom}px !important; transition: width 0.3s, margin 0.3s; }body { width: 100% !important; min-width: 0 !important; }body > div { max-width: 100% !important; }` + fixedChromeCss2 + modalCss2 + themeCss + overlayCss;
    }
    const insets = {
      left: 0,
      right: 0,
      top: MENU_BAR_HEIGHT,
      bottom: classicBottom
    };
    const modalCss = buildCronometerModalViewportCss(insets);
    const fixedChromeCss = buildCronometerFixedChromeCss(insets);
    return `html { width: 100% !important; margin-left: 0px !important; margin-right: 0px !important; margin-top: ${MENU_BAR_HEIGHT}px !important; padding-bottom: ${classicBottom}px !important; transition: width 0.3s, margin 0.3s; }` + fixedChromeCss + modalCss + themeCss + overlayCss;
  }
  var CronometerWorkbenchShell = class {
    constructor() {
      this.callbacks = null;
      this.menuBarEl = null;
      this.editMenuBtn = null;
      this.editDropdownEl = null;
      this.selectTriggerEl = null;
      this.selectSubmenuEl = null;
      this.defineIconItemEl = null;
      this.tabsSubmenuEl = null;
      this.closeActiveTabItemEl = null;
      this.closeAllTabsItemEl = null;
      this.viewMenuBtn = null;
      this.viewDropdownEl = null;
      this.cronometerPageCheckEl = null;
      this.toolsMenuBtn = null;
      this.toolsDropdownEl = null;
      this.helpMenuBtn = null;
      this.helpDropdownEl = null;
      this.aboutModalEl = null;
      this.watchSubmenuEl = null;
      this.watchParentCheckEl = null;
      this.themeHintEl = null;
      this.stopWatchItemEl = null;
      this.activityBarEl = null;
      this.tabBarEl = null;
      this.emptyCanvasEl = null;
      this.statusBarEl = null;
      this.openMenu = null;
      this.isWatchSubmenuOpen = false;
      this.isTabsSubmenuOpen = false;
      this.isSelectSubmenuOpen = false;
      this.isSelectMenuEnabled = false;
      this.currentPalette = LIGHT_CHROME;
      this.cleanups = [];
    }
    mount(callbacks) {
      if (this.menuBarEl) return;
      this.callbacks = callbacks;
      this.createMenuBar();
      this.createActivityBar();
      this.createMainTabBar();
      this.createEmptyCanvas();
      this.createStatusBar();
      const onKeyDown = (ev) => {
        if (isToggleViewShortcut(ev)) {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeMenus();
          this.callbacks?.onToggleView();
          return;
        }
        if (ev.key === "Escape") {
          if (this.aboutModalEl) {
            ev.preventDefault();
            ev.stopPropagation();
            this.closeAboutModal();
            return;
          }
          if (this.openMenu) {
            this.closeMenus();
          }
        }
      };
      const onDocumentClick = (ev) => {
        if (!this.openMenu) return;
        const target = ev.target;
        if (target && this.menuBarEl?.contains(target)) return;
        this.closeMenus();
      };
      window.addEventListener("keydown", onKeyDown, true);
      document.addEventListener("mousedown", onDocumentClick);
      this.cleanups.push(() => {
        window.removeEventListener("keydown", onKeyDown, true);
        document.removeEventListener("mousedown", onDocumentClick);
      });
    }
    render(state) {
      const isWorkbench = state.viewMode === "workbench";
      const palette = state.theme === "light" ? LIGHT_CHROME : DARK_CHROME;
      this.currentPalette = palette;
      this.applyChromeTheme(palette, state);
      if (this.activityBarEl) {
        this.activityBarEl.style.display = isWorkbench ? "flex" : "none";
        const tabs = ["log", "manage", "spreadsheet", "calendar"];
        for (const tab of tabs) {
          const btn = this.activityBarEl.querySelector(
            `[data-wb-activity="${tab}"]`
          );
          if (!btn) continue;
          const active = isWorkbench && state.workbenchSideOpen && state.activeTab === tab;
          btn.style.color = active ? palette.accentGreen : palette.barTextMuted;
          btn.style.borderLeft = active ? `2px solid ${palette.accentGreen}` : "2px solid transparent";
          btn.style.backgroundColor = active ? palette.accentGreenTint : "transparent";
          btn.setAttribute("aria-pressed", active ? "true" : "false");
        }
      }
      const leftOffset = getWorkbenchLeftOffset(state.workbenchSideOpen, state.workbenchSideWidth);
      if (this.tabBarEl) {
        this.tabBarEl.style.display = isWorkbench ? "flex" : "none";
        if (isWorkbench) {
          this.tabBarEl.style.left = `${leftOffset}px`;
          this.renderMainTabs(state, palette);
        }
      }
      if (this.emptyCanvasEl) {
        const showEmpty = isWorkbench && state.openMainTabs.length === 0;
        this.emptyCanvasEl.style.display = showEmpty ? "flex" : "none";
        if (showEmpty) {
          this.emptyCanvasEl.style.left = `${leftOffset}px`;
          this.emptyCanvasEl.style.backgroundColor = palette.canvasBg;
          this.emptyCanvasEl.style.color = palette.barTextMuted;
          const titleEl = this.emptyCanvasEl.querySelector("[data-wb-empty-title]");
          if (titleEl) titleEl.style.color = palette.barText;
          const secondaryBtn = this.emptyCanvasEl.querySelector(
            "#cronometer-wb-empty-open-prefs"
          );
          if (secondaryBtn) {
            secondaryBtn.style.backgroundColor = palette.barBg;
            secondaryBtn.style.color = palette.barText;
            secondaryBtn.style.border = `1px solid ${palette.barBorder}`;
          }
        }
      }
      if (this.statusBarEl) {
        const showStatusBar = isWorkbench || state.watchTarget !== null;
        this.statusBarEl.style.display = showStatusBar ? "flex" : "none";
        this.renderStatusBarContent(state, palette);
      }
      const isDayTabActive = isWorkbench && parseDayMainTabId(state.activeMainTab) !== null;
      this.isSelectMenuEnabled = isDayTabActive;
      if (!isDayTabActive && this.isSelectSubmenuOpen) {
        this.setSelectSubmenuOpen(false);
      }
      if (this.selectTriggerEl) {
        this.selectTriggerEl.disabled = !isDayTabActive;
        this.selectTriggerEl.style.opacity = isDayTabActive ? "1" : "0.45";
        this.selectTriggerEl.style.cursor = isDayTabActive ? "pointer" : "default";
      }
      if (this.selectSubmenuEl) {
        for (const item of Array.from(
          this.selectSubmenuEl.querySelectorAll('[role="menuitem"]')
        )) {
          item.disabled = !isDayTabActive;
          item.style.opacity = isDayTabActive ? "1" : "0.45";
          item.style.cursor = isDayTabActive ? "pointer" : "default";
        }
      }
      if (this.defineIconItemEl) {
        const canDefineIcon = isDayTabActive && (state.daySelectedRowCount ?? 0) === 1;
        this.defineIconItemEl.disabled = !canDefineIcon;
        this.defineIconItemEl.style.opacity = canDefineIcon ? "1" : "0.45";
        this.defineIconItemEl.style.cursor = canDefineIcon ? "pointer" : "default";
      }
      if (this.closeActiveTabItemEl) {
        const disabled = !isWorkbench || state.activeMainTab === null;
        this.closeActiveTabItemEl.disabled = disabled;
        this.closeActiveTabItemEl.style.opacity = disabled ? "0.45" : "1";
        this.closeActiveTabItemEl.style.cursor = disabled ? "default" : "pointer";
      }
      if (this.closeAllTabsItemEl) {
        const disabled = !isWorkbench || state.openMainTabs.length === 0;
        this.closeAllTabsItemEl.disabled = disabled;
        this.closeAllTabsItemEl.style.opacity = disabled ? "0.45" : "1";
        this.closeAllTabsItemEl.style.cursor = disabled ? "default" : "pointer";
      }
      if (this.cronometerPageCheckEl) {
        const isCronometerVisible = !isWorkbench || state.openMainTabs.includes("cronometer") && state.activeMainTab === "cronometer";
        this.cronometerPageCheckEl.style.visibility = isCronometerVisible ? "visible" : "hidden";
        this.cronometerPageCheckEl.style.color = palette.accentGreen;
      }
      if (this.viewDropdownEl) {
        const tabs = ["log", "manage", "spreadsheet", "calendar"];
        for (const tab of tabs) {
          const check = this.viewDropdownEl.querySelector(
            `[data-wb-menu-check="${tab}"]`
          );
          if (check) {
            const isCurrent = isWorkbench && state.workbenchSideOpen && state.activeTab === tab || !isWorkbench && state.classicOpen && state.activeTab === tab;
            check.style.visibility = isCurrent ? "visible" : "hidden";
            check.style.color = palette.accentGreen;
          }
        }
      }
      if (this.themeHintEl) {
        this.themeHintEl.textContent = state.theme === "light" ? "Light" : "Dark";
      }
      if (this.watchParentCheckEl) {
        this.watchParentCheckEl.style.visibility = state.watchTarget ? "visible" : "hidden";
        this.watchParentCheckEl.style.color = palette.accentBlue;
      }
      if (this.watchSubmenuEl) {
        const targets = ["foodSearch", "foodData", "addServing", "dayData", "all"];
        for (const target of targets) {
          const check = this.watchSubmenuEl.querySelector(
            `[data-wb-watch-check="${target}"]`
          );
          if (check) {
            check.style.visibility = state.watchTarget === target ? "visible" : "hidden";
            check.style.color = palette.accentBlue;
          }
        }
      }
      if (this.stopWatchItemEl) {
        this.stopWatchItemEl.style.display = state.watchTarget ? "flex" : "none";
      }
    }
    dispose() {
      for (const fn of this.cleanups) fn();
      this.cleanups.length = 0;
      this.closeAboutModal();
      this.menuBarEl?.remove();
      this.activityBarEl?.remove();
      this.tabBarEl?.remove();
      this.emptyCanvasEl?.remove();
      this.statusBarEl?.remove();
      this.menuBarEl = null;
      this.editMenuBtn = null;
      this.editDropdownEl = null;
      this.selectTriggerEl = null;
      this.selectSubmenuEl = null;
      this.defineIconItemEl = null;
      this.tabsSubmenuEl = null;
      this.closeActiveTabItemEl = null;
      this.closeAllTabsItemEl = null;
      this.viewMenuBtn = null;
      this.viewDropdownEl = null;
      this.cronometerPageCheckEl = null;
      this.toolsMenuBtn = null;
      this.toolsDropdownEl = null;
      this.helpMenuBtn = null;
      this.helpDropdownEl = null;
      this.watchSubmenuEl = null;
      this.watchParentCheckEl = null;
      this.themeHintEl = null;
      this.stopWatchItemEl = null;
      this.activityBarEl = null;
      this.tabBarEl = null;
      this.emptyCanvasEl = null;
      this.statusBarEl = null;
      this.callbacks = null;
    }
    renderMainTabs(state, palette) {
      if (!this.tabBarEl) return;
      this.tabBarEl.innerHTML = "";
      for (const tabId of state.openMainTabs) {
        const meta = getMainTabMeta(tabId);
        const isActive = state.activeMainTab === tabId;
        const tabEl = document.createElement("div");
        tabEl.id = `cronometer-wb-tab-${tabId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
        tabEl.dataset.wbTabId = tabId;
        tabEl.setAttribute("role", "tab");
        tabEl.setAttribute("aria-selected", isActive ? "true" : "false");
        Object.assign(tabEl.style, {
          display: "inline-flex",
          alignItems: "center",
          gap: "8px",
          padding: "0 8px 0 14px",
          backgroundColor: isActive ? palette.tabActiveBg : palette.tabInactiveBg,
          color: isActive ? palette.tabActiveText : palette.barTextMuted,
          borderTop: isActive ? `2px solid ${palette.accentGreen}` : "2px solid transparent",
          borderRight: `1px solid ${palette.barBorder}`,
          fontSize: "12px",
          fontWeight: isActive ? "600" : "500",
          cursor: "pointer",
          flexShrink: "0"
        });
        const labelWrap = document.createElement("span");
        Object.assign(labelWrap.style, {
          display: "inline-flex",
          alignItems: "center",
          gap: "6px"
        });
        const iconSpan = document.createElement("span");
        iconSpan.textContent = meta.icon;
        iconSpan.style.fontSize = "13px";
        const titleSpan = document.createElement("span");
        titleSpan.textContent = meta.label;
        labelWrap.appendChild(iconSpan);
        labelWrap.appendChild(titleSpan);
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.dataset.wbCloseTab = tabId;
        closeBtn.title = `Close ${meta.label}`;
        closeBtn.setAttribute("aria-label", `Close ${meta.label}`);
        closeBtn.textContent = "\xD7";
        Object.assign(closeBtn.style, {
          width: "20px",
          height: "20px",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          background: "transparent",
          border: "none",
          borderRadius: "4px",
          color: palette.barTextMuted,
          fontSize: "15px",
          lineHeight: "1",
          cursor: "pointer",
          padding: "0"
        });
        closeBtn.addEventListener("mouseenter", () => {
          closeBtn.style.backgroundColor = palette.barHover;
          closeBtn.style.color = palette.barText;
        });
        closeBtn.addEventListener("mouseleave", () => {
          closeBtn.style.backgroundColor = "transparent";
          closeBtn.style.color = palette.barTextMuted;
        });
        closeBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this.callbacks?.onCloseMainTab(tabId);
        });
        tabEl.addEventListener("click", () => {
          this.callbacks?.onSelectMainTab(tabId);
        });
        tabEl.appendChild(labelWrap);
        tabEl.appendChild(closeBtn);
        this.tabBarEl.appendChild(tabEl);
      }
    }
    applyChromeTheme(palette, state) {
      if (this.menuBarEl) {
        this.menuBarEl.style.backgroundColor = palette.barBg;
        this.menuBarEl.style.borderBottom = `1px solid ${palette.barBorder}`;
        this.menuBarEl.style.color = palette.barText;
      }
      const menuButtons = [
        [this.editMenuBtn, "edit"],
        [this.viewMenuBtn, "view"],
        [this.toolsMenuBtn, "tools"],
        [this.helpMenuBtn, "help"]
      ];
      for (const [btn, id] of menuButtons) {
        if (!btn) continue;
        btn.style.color = palette.barText;
        btn.style.backgroundColor = this.openMenu === id ? palette.barHover : "transparent";
      }
      for (const dropdown of [
        this.editDropdownEl,
        this.selectSubmenuEl,
        this.tabsSubmenuEl,
        this.viewDropdownEl,
        this.toolsDropdownEl,
        this.watchSubmenuEl,
        this.helpDropdownEl
      ]) {
        if (!dropdown) continue;
        dropdown.style.backgroundColor = palette.dropdownBg;
        dropdown.style.border = `1px solid ${palette.dropdownBorder}`;
        dropdown.style.boxShadow = palette.dropdownShadow;
        for (const div of Array.from(dropdown.querySelectorAll("[data-wb-divider]"))) {
          div.style.backgroundColor = palette.dropdownBorder;
        }
        for (const item of Array.from(
          dropdown.querySelectorAll('[role="menuitem"]')
        )) {
          item.style.color = item.dataset.wbDanger === "true" ? palette.accentRed : palette.barText;
        }
        for (const hint of Array.from(dropdown.querySelectorAll("[data-wb-hint]"))) {
          hint.style.color = palette.barTextMuted;
        }
      }
      if (this.aboutModalEl) {
        this.applyAboutModalTheme(palette);
      }
      if (this.activityBarEl) {
        this.activityBarEl.style.backgroundColor = palette.barBg;
        this.activityBarEl.style.borderRight = `1px solid ${palette.barBorder}`;
      }
      if (this.tabBarEl) {
        this.tabBarEl.style.backgroundColor = palette.tabBarBg;
        this.tabBarEl.style.borderBottom = `1px solid ${palette.barBorder}`;
      }
      if (this.statusBarEl) {
        this.statusBarEl.style.backgroundColor = state.watchTarget ? palette.accentBlue : palette.barBg;
        this.statusBarEl.style.borderTop = `1px solid ${state.watchTarget ? palette.accentBlue : palette.barBorder}`;
        this.statusBarEl.style.color = state.watchTarget ? "#ffffff" : palette.barTextMuted;
      }
    }
    renderStatusBarContent(state, palette) {
      if (!this.statusBarEl) return;
      if (!state.watchTarget) {
        this.statusBarEl.innerHTML = "";
        return;
      }
      const label = WATCH_TARGET_LABELS[state.watchTarget];
      const hint = WATCH_TARGET_HINTS[state.watchTarget];
      const countSuffix = state.watchTarget === "all" ? ` (${state.watchCaptureCount} captured)` : "";
      this.statusBarEl.innerHTML = "";
      const left = document.createElement("div");
      Object.assign(left.style, {
        display: "flex",
        alignItems: "center",
        gap: "8px",
        minWidth: "0",
        flex: "1",
        overflow: "hidden"
      });
      const dot = document.createElement("span");
      dot.textContent = "\u25CF";
      dot.style.color = "#86efac";
      dot.style.fontSize = "10px";
      const text = document.createElement("span");
      text.textContent = `Watching ${label}${countSuffix} \u2014 ${hint}`;
      Object.assign(text.style, {
        color: "#ffffff",
        fontWeight: "500",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap"
      });
      left.appendChild(dot);
      left.appendChild(text);
      const actions = document.createElement("div");
      Object.assign(actions.style, {
        display: "flex",
        alignItems: "center",
        gap: "6px",
        flexShrink: "0"
      });
      const inspectBtn = document.createElement("button");
      inspectBtn.type = "button";
      inspectBtn.textContent = "Profiles";
      Object.assign(inspectBtn.style, {
        background: "rgba(255, 255, 255, 0.16)",
        color: "#ffffff",
        border: "1px solid rgba(255, 255, 255, 0.35)",
        borderRadius: "3px",
        padding: "1px 7px",
        fontSize: "10px",
        fontWeight: "600",
        cursor: "pointer",
        lineHeight: "1.3"
      });
      inspectBtn.addEventListener("click", () => this.callbacks?.onOpenApiProfiles());
      const stopBtn = document.createElement("button");
      stopBtn.type = "button";
      stopBtn.textContent = "Stop";
      Object.assign(stopBtn.style, {
        background: palette.accentRed,
        color: "#ffffff",
        border: "none",
        borderRadius: "3px",
        padding: "2px 8px",
        fontSize: "10px",
        fontWeight: "600",
        cursor: "pointer",
        lineHeight: "1.3"
      });
      stopBtn.addEventListener("click", () => this.callbacks?.onStopWatch());
      actions.appendChild(inspectBtn);
      actions.appendChild(stopBtn);
      this.statusBarEl.appendChild(left);
      this.statusBarEl.appendChild(actions);
    }
    createMenuBar() {
      const bar = document.createElement("div");
      bar.id = "cronometer-wb-menubar";
      Object.assign(bar.style, {
        position: "fixed",
        top: "0",
        left: "0",
        right: "0",
        height: `${MENU_BAR_HEIGHT}px`,
        backgroundColor: this.currentPalette.barBg,
        borderBottom: `1px solid ${this.currentPalette.barBorder}`,
        color: this.currentPalette.barText,
        display: "flex",
        alignItems: "center",
        gap: "2px",
        padding: "0 8px",
        boxSizing: "border-box",
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
        fontSize: "12px",
        zIndex: "1000002"
      });
      const editGroup = this.createTopMenu(
        "edit",
        "Edit",
        "cronometer-wb-menu-edit",
        "cronometer-wb-edit-dropdown"
      );
      editGroup.dropdown.appendChild(
        this.createMenuItem({
          id: "cronometer-wb-menu-preferences",
          label: "Preferences",
          onClick: () => {
            this.closeMenus();
            this.callbacks?.onOpenPreferences();
          }
        })
      );
      editGroup.dropdown.appendChild(this.createDivider());
      const selectWrapper = document.createElement("div");
      selectWrapper.style.position = "relative";
      const selectTrigger = this.createMenuItem({
        id: "cronometer-wb-menu-select-trigger",
        label: "Select",
        hint: "\u25B8",
        onClick: () => {
          if (!this.isSelectMenuEnabled) return;
          this.setTabsSubmenuOpen(false);
          this.setSelectSubmenuOpen(!this.isSelectSubmenuOpen);
        }
      });
      selectTrigger.setAttribute("aria-haspopup", "menu");
      selectTrigger.setAttribute("aria-expanded", "false");
      const selectSubmenu = this.createSubmenuContainer("cronometer-wb-select-submenu", "185px");
      const selectItems = [
        { id: "cronometer-wb-menu-select-all", label: "All", hint: "Ctrl+A", cmd: "all" },
        { id: "cronometer-wb-menu-select-none", label: "None", hint: "Esc", cmd: "none" },
        { id: "cronometer-wb-menu-select-invert", label: "Invert", cmd: "invert" },
        { id: "cronometer-wb-menu-select-pattern", label: "By Pattern\u2026", cmd: "byPattern" }
      ];
      for (const def of selectItems) {
        const item = this.createMenuItem({
          id: def.id,
          label: def.label,
          hint: def.hint,
          onClick: () => {
            if (item.disabled || !this.isSelectMenuEnabled) return;
            this.closeMenus();
            this.callbacks?.onSelectCommand?.(def.cmd);
          }
        });
        selectSubmenu.appendChild(item);
      }
      selectWrapper.addEventListener("mouseenter", () => {
        if (!this.isSelectMenuEnabled) return;
        this.setTabsSubmenuOpen(false);
        this.setSelectSubmenuOpen(true);
      });
      selectWrapper.addEventListener("mouseleave", () => this.setSelectSubmenuOpen(false));
      selectWrapper.appendChild(selectTrigger);
      selectWrapper.appendChild(selectSubmenu);
      editGroup.dropdown.appendChild(selectWrapper);
      const defineIconItem = this.createMenuItem({
        id: "cronometer-wb-menu-define-icon",
        label: "Define Icon",
        onClick: () => {
          if (defineIconItem.disabled) return;
          this.closeMenus();
          this.callbacks?.onDefineIconForSelectedRow?.();
        }
      });
      editGroup.dropdown.appendChild(defineIconItem);
      editGroup.dropdown.appendChild(this.createDivider());
      const tabsWrapper = document.createElement("div");
      tabsWrapper.style.position = "relative";
      const tabsTrigger = this.createMenuItem({
        id: "cronometer-wb-menu-tabs-trigger",
        label: "Tabs",
        hint: "\u25B8",
        onClick: () => {
          this.setSelectSubmenuOpen(false);
          this.setTabsSubmenuOpen(!this.isTabsSubmenuOpen);
        }
      });
      tabsTrigger.setAttribute("aria-haspopup", "menu");
      tabsTrigger.setAttribute("aria-expanded", "false");
      const tabsSubmenu = this.createSubmenuContainer("cronometer-wb-tabs-submenu", "175px");
      const closeActiveItem = this.createMenuItem({
        id: "cronometer-wb-menu-tabs-close",
        label: "Close",
        onClick: () => {
          if (closeActiveItem.disabled) return;
          this.closeMenus();
          this.callbacks?.onCloseActiveMainTab();
        }
      });
      const closeAllItem = this.createMenuItem({
        id: "cronometer-wb-menu-tabs-close-all",
        label: "Close All",
        onClick: () => {
          if (closeAllItem.disabled) return;
          this.closeMenus();
          this.callbacks?.onCloseAllMainTabs();
        }
      });
      tabsSubmenu.appendChild(closeActiveItem);
      tabsSubmenu.appendChild(closeAllItem);
      tabsWrapper.addEventListener("mouseenter", () => {
        this.setSelectSubmenuOpen(false);
        this.setTabsSubmenuOpen(true);
      });
      tabsWrapper.addEventListener("mouseleave", () => this.setTabsSubmenuOpen(false));
      tabsWrapper.appendChild(tabsTrigger);
      tabsWrapper.appendChild(tabsSubmenu);
      editGroup.dropdown.appendChild(tabsWrapper);
      const viewGroup = this.createTopMenu(
        "view",
        "View",
        "cronometer-wb-menu-view",
        "cronometer-wb-view-dropdown"
      );
      viewGroup.dropdown.appendChild(
        this.createMenuItem({
          id: "cronometer-wb-menu-toggle-view",
          label: "Toggle view",
          hint: "Ctrl+Shift+K",
          onClick: () => {
            this.closeMenus();
            this.callbacks?.onToggleView();
          }
        })
      );
      const themeItem = this.createMenuItem({
        id: "cronometer-wb-menu-toggle-theme",
        label: "Toggle Light/Dark mode",
        hint: "Light",
        onClick: () => {
          this.closeMenus();
          this.callbacks?.onToggleTheme();
        }
      });
      this.themeHintEl = themeItem.querySelector("[data-wb-hint]");
      viewGroup.dropdown.appendChild(themeItem);
      viewGroup.dropdown.appendChild(this.createDivider());
      const cronometerPageItem = this.createMenuItem({
        id: "cronometer-wb-menu-cronometer-page",
        label: "Cronometer Page",
        checkAttr: ["data-wb-cronometer-check", "true"],
        onClick: () => {
          this.closeMenus();
          this.callbacks?.onOpenCronometerPage();
        }
      });
      this.cronometerPageCheckEl = cronometerPageItem.querySelector(
        "[data-wb-cronometer-check]"
      );
      viewGroup.dropdown.appendChild(cronometerPageItem);
      viewGroup.dropdown.appendChild(this.createDivider());
      const tabs = ["log", "manage", "spreadsheet", "calendar"];
      for (const tab of tabs) {
        viewGroup.dropdown.appendChild(
          this.createMenuItem({
            label: PRIMARY_TAB_LABELS[tab],
            checkAttr: ["data-wb-menu-check", tab],
            onClick: () => {
              this.closeMenus();
              this.callbacks?.onSelectMenuTab(tab);
            }
          })
        );
      }
      const toolsGroup = this.createTopMenu(
        "tools",
        "Tools",
        "cronometer-wb-menu-tools",
        "cronometer-wb-tools-dropdown"
      );
      const watchGroupWrapper = document.createElement("div");
      watchGroupWrapper.style.position = "relative";
      const watchTrigger = this.createMenuItem({
        id: "cronometer-wb-menu-watch-trigger",
        label: "Watch for...",
        hint: "\u25B8",
        checkAttr: ["data-wb-watch-parent", "true"],
        onClick: () => {
          this.setWatchSubmenuOpen(!this.isWatchSubmenuOpen);
        }
      });
      watchTrigger.setAttribute("aria-haspopup", "menu");
      watchTrigger.setAttribute("aria-expanded", "false");
      this.watchParentCheckEl = watchTrigger.querySelector("[data-wb-watch-parent]");
      if (this.watchParentCheckEl) {
        this.watchParentCheckEl.textContent = "\u25CF";
        this.watchParentCheckEl.style.fontSize = "9px";
      }
      const watchSubmenu = this.createSubmenuContainer("cronometer-wb-watch-submenu", "220px");
      const watchTargets = ["foodSearch", "foodData", "addServing", "dayData", "all"];
      for (const target of watchTargets) {
        watchSubmenu.appendChild(
          this.createMenuItem({
            label: WATCH_TARGET_LABELS[target],
            checkAttr: ["data-wb-watch-check", target],
            onClick: () => {
              this.closeMenus();
              this.callbacks?.onStartWatch(target);
            }
          })
        );
      }
      watchGroupWrapper.addEventListener("mouseenter", () => this.setWatchSubmenuOpen(true));
      watchGroupWrapper.addEventListener("mouseleave", () => this.setWatchSubmenuOpen(false));
      watchGroupWrapper.appendChild(watchTrigger);
      watchGroupWrapper.appendChild(watchSubmenu);
      toolsGroup.dropdown.appendChild(watchGroupWrapper);
      const stopItem = this.createMenuItem({
        id: "cronometer-wb-menu-stop-watch",
        label: "Stop Watching",
        danger: true,
        onClick: () => {
          this.closeMenus();
          this.callbacks?.onStopWatch();
        }
      });
      stopItem.style.display = "none";
      this.stopWatchItemEl = stopItem;
      toolsGroup.dropdown.appendChild(stopItem);
      toolsGroup.dropdown.appendChild(this.createDivider());
      toolsGroup.dropdown.appendChild(
        this.createMenuItem({
          id: "cronometer-wb-menu-api-profiles",
          label: "API Profiles & Captures...",
          onClick: () => {
            this.closeMenus();
            this.callbacks?.onOpenApiProfiles();
          }
        })
      );
      const helpGroup = this.createTopMenu(
        "help",
        "Help",
        "cronometer-wb-menu-help",
        "cronometer-wb-help-dropdown"
      );
      helpGroup.dropdown.appendChild(
        this.createMenuItem({
          id: "cronometer-wb-menu-about",
          label: "About",
          onClick: () => {
            this.closeMenus();
            this.openAboutModal();
          }
        })
      );
      bar.appendChild(editGroup.wrapper);
      bar.appendChild(viewGroup.wrapper);
      bar.appendChild(toolsGroup.wrapper);
      bar.appendChild(helpGroup.wrapper);
      document.body.appendChild(bar);
      this.menuBarEl = bar;
      this.editMenuBtn = editGroup.button;
      this.editDropdownEl = editGroup.dropdown;
      this.selectTriggerEl = selectTrigger;
      this.selectSubmenuEl = selectSubmenu;
      this.defineIconItemEl = defineIconItem;
      this.tabsSubmenuEl = tabsSubmenu;
      this.closeActiveTabItemEl = closeActiveItem;
      this.closeAllTabsItemEl = closeAllItem;
      this.viewMenuBtn = viewGroup.button;
      this.viewDropdownEl = viewGroup.dropdown;
      this.toolsMenuBtn = toolsGroup.button;
      this.toolsDropdownEl = toolsGroup.dropdown;
      this.helpMenuBtn = helpGroup.button;
      this.helpDropdownEl = helpGroup.dropdown;
      this.watchSubmenuEl = watchSubmenu;
    }
    createSubmenuContainer(id, minWidth) {
      const submenu = document.createElement("div");
      submenu.id = id;
      submenu.setAttribute("role", "menu");
      Object.assign(submenu.style, {
        display: "none",
        position: "absolute",
        top: "-4px",
        left: "100%",
        minWidth,
        backgroundColor: this.currentPalette.dropdownBg,
        border: `1px solid ${this.currentPalette.dropdownBorder}`,
        borderRadius: "6px",
        boxShadow: this.currentPalette.dropdownShadow,
        padding: "4px",
        zIndex: "1000004"
      });
      return submenu;
    }
    createTopMenu(menuId, label, buttonId, dropdownId) {
      const wrapper = document.createElement("div");
      wrapper.style.position = "relative";
      const button = document.createElement("button");
      button.id = buttonId;
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      Object.assign(button.style, {
        background: "transparent",
        border: "none",
        color: this.currentPalette.barText,
        fontSize: "12px",
        fontWeight: "500",
        padding: "4px 10px",
        borderRadius: "4px",
        cursor: "pointer",
        lineHeight: "1.2"
      });
      button.addEventListener("mouseenter", () => {
        if (this.openMenu && this.openMenu !== menuId) {
          this.setOpenMenu(menuId);
        } else if (this.openMenu !== menuId) {
          button.style.backgroundColor = this.currentPalette.barHover;
        }
      });
      button.addEventListener("mouseleave", () => {
        if (this.openMenu !== menuId) {
          button.style.backgroundColor = "transparent";
        }
      });
      button.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.setOpenMenu(this.openMenu === menuId ? null : menuId);
      });
      const dropdown = document.createElement("div");
      dropdown.id = dropdownId;
      dropdown.setAttribute("role", "menu");
      Object.assign(dropdown.style, {
        display: "none",
        position: "absolute",
        top: "calc(100% + 2px)",
        left: "0",
        minWidth: "245px",
        backgroundColor: this.currentPalette.dropdownBg,
        border: `1px solid ${this.currentPalette.dropdownBorder}`,
        borderRadius: "6px",
        boxShadow: this.currentPalette.dropdownShadow,
        padding: "4px",
        zIndex: "1000003"
      });
      wrapper.appendChild(button);
      wrapper.appendChild(dropdown);
      return { wrapper, button, dropdown };
    }
    createDivider() {
      const divider = document.createElement("div");
      divider.dataset.wbDivider = "true";
      Object.assign(divider.style, {
        height: "1px",
        backgroundColor: this.currentPalette.dropdownBorder,
        margin: "4px 6px"
      });
      return divider;
    }
    createMenuItem(opts) {
      const item = document.createElement("button");
      item.type = "button";
      item.setAttribute("role", "menuitem");
      if (opts.id) item.id = opts.id;
      if (opts.danger) item.dataset.wbDanger = "true";
      Object.assign(item.style, {
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
        padding: "6px 10px",
        backgroundColor: "transparent",
        border: "none",
        borderRadius: "4px",
        color: opts.danger ? this.currentPalette.accentRed : this.currentPalette.barText,
        fontSize: "12px",
        cursor: "pointer",
        textAlign: "left"
      });
      const left = document.createElement("span");
      Object.assign(left.style, {
        display: "inline-flex",
        alignItems: "center",
        gap: "8px"
      });
      const check = document.createElement("span");
      if (opts.checkAttr) {
        check.setAttribute(opts.checkAttr[0], opts.checkAttr[1]);
        check.textContent = "\u2713";
      }
      Object.assign(check.style, {
        width: "12px",
        display: "inline-block",
        color: this.currentPalette.accentGreen,
        fontWeight: "700",
        visibility: "hidden"
      });
      const labelSpan = document.createElement("span");
      labelSpan.textContent = opts.label;
      left.appendChild(check);
      left.appendChild(labelSpan);
      item.appendChild(left);
      if (opts.hint) {
        const hintSpan = document.createElement("span");
        hintSpan.dataset.wbHint = "true";
        hintSpan.textContent = opts.hint;
        Object.assign(hintSpan.style, {
          fontSize: "11px",
          color: this.currentPalette.barTextMuted,
          fontFamily: "'JetBrains Mono', ui-monospace, monospace"
        });
        item.appendChild(hintSpan);
      }
      item.addEventListener("mouseenter", () => {
        if (!item.disabled) {
          item.style.backgroundColor = this.currentPalette.barHover;
        }
      });
      item.addEventListener("mouseleave", () => {
        item.style.backgroundColor = "transparent";
      });
      item.addEventListener("click", (ev) => {
        ev.stopPropagation();
        opts.onClick();
      });
      return item;
    }
    setSelectSubmenuOpen(open) {
      const nextOpen = open && this.isSelectMenuEnabled;
      this.isSelectSubmenuOpen = nextOpen;
      if (this.selectSubmenuEl) {
        this.selectSubmenuEl.style.display = nextOpen ? "block" : "none";
      }
      if (this.selectTriggerEl) {
        this.selectTriggerEl.setAttribute("aria-expanded", nextOpen ? "true" : "false");
      }
    }
    setTabsSubmenuOpen(open) {
      this.isTabsSubmenuOpen = open;
      if (this.tabsSubmenuEl) {
        this.tabsSubmenuEl.style.display = open ? "block" : "none";
      }
      const trigger = this.editDropdownEl?.querySelector(
        "#cronometer-wb-menu-tabs-trigger"
      );
      if (trigger) {
        trigger.setAttribute("aria-expanded", open ? "true" : "false");
      }
    }
    setWatchSubmenuOpen(open) {
      this.isWatchSubmenuOpen = open;
      if (this.watchSubmenuEl) {
        this.watchSubmenuEl.style.display = open ? "block" : "none";
      }
      const trigger = this.toolsDropdownEl?.querySelector(
        "#cronometer-wb-menu-watch-trigger"
      );
      if (trigger) {
        trigger.setAttribute("aria-expanded", open ? "true" : "false");
      }
    }
    setOpenMenu(next) {
      this.openMenu = next;
      if (next !== "edit") {
        this.setSelectSubmenuOpen(false);
        this.setTabsSubmenuOpen(false);
      }
      if (next !== "tools") this.setWatchSubmenuOpen(false);
      const toggle = (id, btn, dropdown) => {
        const isOpen = this.openMenu === id;
        if (dropdown) dropdown.style.display = isOpen ? "block" : "none";
        if (btn) {
          btn.style.backgroundColor = isOpen ? this.currentPalette.barHover : "transparent";
          btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
        }
      };
      toggle("edit", this.editMenuBtn, this.editDropdownEl);
      toggle("view", this.viewMenuBtn, this.viewDropdownEl);
      toggle("tools", this.toolsMenuBtn, this.toolsDropdownEl);
      toggle("help", this.helpMenuBtn, this.helpDropdownEl);
    }
    closeMenus() {
      this.setOpenMenu(null);
    }
    openAboutModal() {
      if (this.aboutModalEl) {
        this.applyAboutModalTheme(this.currentPalette);
        return;
      }
      const overlay = document.createElement("div");
      overlay.id = "cronometer-wb-about-modal";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-labelledby", "cronometer-wb-about-title");
      Object.assign(overlay.style, {
        position: "fixed",
        inset: "0",
        zIndex: "1000012",
        backgroundColor: "rgba(15, 23, 42, 0.56)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
        boxSizing: "border-box",
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
      });
      const card = document.createElement("div");
      card.dataset.wbAboutCard = "true";
      Object.assign(card.style, {
        width: "min(420px, 94vw)",
        borderRadius: "10px",
        padding: "20px 22px",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        gap: "12px"
      });
      const header = document.createElement("div");
      Object.assign(header.style, {
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: "12px"
      });
      const titleWrap = document.createElement("div");
      const title = document.createElement("h2");
      title.id = "cronometer-wb-about-title";
      title.dataset.wbAboutTitle = "true";
      title.textContent = APP_NAME;
      Object.assign(title.style, {
        margin: "0",
        fontSize: "16px",
        fontWeight: "700",
        lineHeight: "1.3"
      });
      const versionLine = document.createElement("div");
      versionLine.dataset.wbAboutVersion = "true";
      versionLine.textContent = `Version ${APP_VERSION} (Manifest ${MANIFEST_VERSION})`;
      Object.assign(versionLine.style, {
        marginTop: "4px",
        fontSize: "13px",
        fontWeight: "600",
        fontFamily: "'JetBrains Mono', ui-monospace, monospace"
      });
      titleWrap.appendChild(title);
      titleWrap.appendChild(versionLine);
      const closeIconBtn = document.createElement("button");
      closeIconBtn.type = "button";
      closeIconBtn.dataset.wbAboutClose = "true";
      closeIconBtn.setAttribute("aria-label", "Close About dialog");
      closeIconBtn.textContent = "\xD7";
      Object.assign(closeIconBtn.style, {
        width: "28px",
        height: "28px",
        borderRadius: "6px",
        fontSize: "17px",
        lineHeight: "1",
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: "0"
      });
      closeIconBtn.addEventListener("click", () => this.closeAboutModal());
      header.appendChild(titleWrap);
      header.appendChild(closeIconBtn);
      const divider = document.createElement("div");
      divider.dataset.wbAboutDivider = "true";
      divider.style.height = "1px";
      const meta = document.createElement("div");
      meta.dataset.wbAboutMeta = "true";
      meta.textContent = APP_LICENSE_SUMMARY;
      Object.assign(meta.style, {
        fontSize: "12px",
        lineHeight: "1.5"
      });
      const footer = document.createElement("div");
      Object.assign(footer.style, {
        display: "flex",
        justifyContent: "flex-end",
        marginTop: "4px"
      });
      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.textContent = "Close";
      Object.assign(okBtn.style, {
        backgroundColor: "#2563eb",
        color: "#ffffff",
        border: "none",
        borderRadius: "6px",
        padding: "6px 14px",
        fontSize: "12px",
        fontWeight: "600",
        cursor: "pointer"
      });
      okBtn.addEventListener("click", () => this.closeAboutModal());
      footer.appendChild(okBtn);
      card.appendChild(header);
      card.appendChild(divider);
      card.appendChild(meta);
      card.appendChild(footer);
      overlay.appendChild(card);
      overlay.addEventListener("mousedown", (ev) => {
        if (ev.target === overlay) {
          this.closeAboutModal();
        }
      });
      document.body.appendChild(overlay);
      this.aboutModalEl = overlay;
      this.applyAboutModalTheme(this.currentPalette);
      okBtn.focus();
    }
    applyAboutModalTheme(palette) {
      if (!this.aboutModalEl) return;
      const card = this.aboutModalEl.querySelector("[data-wb-about-card]");
      if (card) {
        card.style.backgroundColor = palette.dropdownBg;
        card.style.color = palette.barText;
        card.style.border = `1px solid ${palette.dropdownBorder}`;
        card.style.boxShadow = palette.dropdownShadow;
      }
      const title = this.aboutModalEl.querySelector("[data-wb-about-title]");
      if (title) title.style.color = palette.barText;
      const version = this.aboutModalEl.querySelector("[data-wb-about-version]");
      if (version) version.style.color = palette.accentBlue;
      const divider = this.aboutModalEl.querySelector("[data-wb-about-divider]");
      if (divider) divider.style.backgroundColor = palette.dropdownBorder;
      const meta = this.aboutModalEl.querySelector("[data-wb-about-meta]");
      if (meta) meta.style.color = palette.barTextMuted;
      const closeBtn = this.aboutModalEl.querySelector("[data-wb-about-close]");
      if (closeBtn) {
        closeBtn.style.backgroundColor = palette.barBg;
        closeBtn.style.color = palette.barText;
        closeBtn.style.border = `1px solid ${palette.dropdownBorder}`;
      }
    }
    closeAboutModal() {
      if (!this.aboutModalEl) return;
      this.aboutModalEl.remove();
      this.aboutModalEl = null;
    }
    createActivityBar() {
      const bar = document.createElement("div");
      bar.id = "cronometer-wb-activitybar";
      Object.assign(bar.style, {
        position: "fixed",
        top: `${MENU_BAR_HEIGHT}px`,
        bottom: `${STATUS_BAR_HEIGHT}px`,
        left: "0",
        width: `${ACTIVITY_BAR_WIDTH}px`,
        backgroundColor: this.currentPalette.barBg,
        borderRight: `1px solid ${this.currentPalette.barBorder}`,
        display: "none",
        flexDirection: "column",
        alignItems: "center",
        paddingTop: "6px",
        gap: "4px",
        boxSizing: "border-box",
        zIndex: "1000000"
      });
      const tabs = ["log", "manage", "spreadsheet", "calendar"];
      for (const tab of tabs) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.wbActivity = tab;
        btn.title = PRIMARY_TAB_LABELS[tab];
        btn.setAttribute("aria-label", PRIMARY_TAB_LABELS[tab]);
        btn.innerHTML = ACTIVITY_ICONS[tab];
        Object.assign(btn.style, {
          width: "100%",
          height: "44px",
          background: "transparent",
          border: "none",
          borderLeft: "2px solid transparent",
          color: this.currentPalette.barTextMuted,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          padding: "0",
          transition: "color 0.15s, background-color 0.15s"
        });
        btn.addEventListener("mouseenter", () => {
          if (btn.getAttribute("aria-pressed") !== "true") {
            btn.style.color = this.currentPalette.barText;
          }
        });
        btn.addEventListener("mouseleave", () => {
          if (btn.getAttribute("aria-pressed") !== "true") {
            btn.style.color = this.currentPalette.barTextMuted;
          }
        });
        btn.addEventListener("click", () => {
          this.callbacks?.onClickActivityTab(tab);
        });
        bar.appendChild(btn);
      }
      document.body.appendChild(bar);
      this.activityBarEl = bar;
    }
    createMainTabBar() {
      const bar = document.createElement("div");
      bar.id = "cronometer-wb-tabbar";
      bar.setAttribute("role", "tablist");
      Object.assign(bar.style, {
        position: "fixed",
        top: `${MENU_BAR_HEIGHT}px`,
        left: `${ACTIVITY_BAR_WIDTH + DEFAULT_WORKBENCH_SIDE_WIDTH}px`,
        right: "0",
        height: `${TAB_BAR_HEIGHT}px`,
        backgroundColor: this.currentPalette.tabBarBg,
        borderBottom: `1px solid ${this.currentPalette.barBorder}`,
        display: "none",
        alignItems: "stretch",
        overflowX: "auto",
        boxSizing: "border-box",
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
        zIndex: "999999"
      });
      document.body.appendChild(bar);
      this.tabBarEl = bar;
    }
    createEmptyCanvas() {
      const canvas = document.createElement("div");
      canvas.id = "cronometer-wb-empty-canvas";
      Object.assign(canvas.style, {
        position: "fixed",
        top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
        left: `${ACTIVITY_BAR_WIDTH + DEFAULT_WORKBENCH_SIDE_WIDTH}px`,
        right: "0",
        bottom: `${STATUS_BAR_HEIGHT}px`,
        backgroundColor: this.currentPalette.canvasBg,
        color: this.currentPalette.barTextMuted,
        display: "none",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "12px",
        padding: "24px",
        boxSizing: "border-box",
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
        zIndex: "999997"
      });
      canvas.innerHTML = `
      <div data-wb-empty-title style="font-size: 15px; font-weight: 600; color: ${this.currentPalette.barText};">No tabs open</div>
      <div style="font-size: 12px; text-align: center; max-width: 340px; line-height: 1.5;">
        Use <strong>View &rarr; Cronometer Page</strong> or <strong>Edit &rarr; Preferences</strong> to open a tab in the main panel.
      </div>
      <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px;">
        <button id="cronometer-wb-empty-open-cronometer" type="button" style="background: #16a34a; color: #ffffff; border: none; border-radius: 6px; padding: 7px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Open Cronometer Page</button>
        <button id="cronometer-wb-empty-open-prefs" type="button" style="background: ${this.currentPalette.barBg}; color: ${this.currentPalette.barText}; border: 1px solid ${this.currentPalette.barBorder}; border-radius: 6px; padding: 7px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Open Preferences</button>
      </div>
    `;
      canvas.querySelector("#cronometer-wb-empty-open-cronometer")?.addEventListener("click", () => this.callbacks?.onOpenCronometerPage());
      canvas.querySelector("#cronometer-wb-empty-open-prefs")?.addEventListener("click", () => this.callbacks?.onOpenPreferences());
      document.body.appendChild(canvas);
      this.emptyCanvasEl = canvas;
    }
    createStatusBar() {
      const bar = document.createElement("div");
      bar.id = "cronometer-wb-statusbar";
      Object.assign(bar.style, {
        position: "fixed",
        bottom: "0",
        left: "0",
        right: "0",
        height: `${STATUS_BAR_HEIGHT}px`,
        backgroundColor: this.currentPalette.barBg,
        borderTop: `1px solid ${this.currentPalette.barBorder}`,
        color: this.currentPalette.barTextMuted,
        display: "none",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px",
        padding: "0 12px",
        boxSizing: "border-box",
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
        fontSize: "11px",
        zIndex: "1000001"
      });
      document.body.appendChild(bar);
      this.statusBarEl = bar;
    }
  };

  // extension-src/cronometer/cronometerSidebar.ts
  var SUMMARY_FOLDER_KEY = "cronometer_summary_folder";
  var SNIFFER_SOURCE = "cronometer-sc-sniffer";
  var EXT_SOURCE = "cronometer-sc-ext";
  var FULL_DIARY_SELECTOR = "div.diary-row, tr.diary-row, .crono-table tbody tr";
  var SELECTED_DIARY_SELECTOR = "div.diary-row.select, tr.diary-row.select, .crono-table tbody tr.select";
  function sanitizeSummaryPath(pathStr) {
    if (!pathStr) return "";
    const trimmed = pathStr.trim();
    if (/^([a-zA-Z]:[/\\])?[Dd]ownloads[/\\]?$/.test(trimmed)) {
      return "";
    }
    return trimmed.replace(/^[a-zA-Z]:[/\\][Dd]ownloads[/\\]/, "");
  }
  var CronometerSidebarController = class {
    constructor(deps) {
      this.shortcodes = {};
      this.mappings = {};
      this.drinks = [];
      this.endings = [];
      this.exclusions = [];
      this.isOpen = false;
      this.isPinned = false;
      this.position = "right";
      this.width = 350;
      this.viewMode = "classic";
      this.theme = "light";
      this.workbenchSideOpen = true;
      this.workbenchSideWidth = DEFAULT_WORKBENCH_SIDE_WIDTH;
      this.detailFormat = "html";
      this.directMode = false;
      this.directAutoRefresh = true;
      this.onlyShowErrorMessages = false;
      this.hideCookiePreferencesButton = true;
      this.hideSupportButton = true;
      this.calendarPinnedMode = "relativeYear";
      this.calendarPinnedYearOffset = 1;
      this.calendarPinnedFixedMonth = 1;
      this.calendarPinnedFixedYear = 2030;
      this.dayViewColors = createDefaultDayViewColors();
      this.dayViewColumnWidths = createDefaultDayViewColumnWidths();
      this.dayViewIcons = createDefaultDayViewIcons();
      this.dayViewNutrients = createDefaultDayViewNutrients();
      this.dayViewNutrientGroupOrder = createDefaultNutrientGroupOrder();
      this.googleSheetsExportFolderPath = "";
      this.googleSheetsExportFolderId = "";
      this.dailyCalorieTargetOverride = null;
      this.detectedCalorieTargetKcal = null;
      this.daySelectedRowCount = 0;
      this.useCloudDriveExplicit = null;
      this.cloudDriveProvider = "";
      this.cloudPrefsPath = DEFAULT_CLOUD_PREFS_PATH;
      this.cloudExportProvider = "";
      this.cloudExportPath = "";
      this.cloudImportProvider = "";
      this.cloudImportPath = "";
      this.h2Status = createDisconnectedH2Status(
        null,
        "UNREACHABLE",
        "Checking Clockie H2 Bridge..."
      );
      this.cloudSyncBusy = false;
      this.lastCloudSyncNote = null;
      this.apiProfiles = createDefaultApiProfiles();
      this.watchTarget = null;
      this.watchCaptureCount = 0;
      this.activePrimaryTab = "log";
      this.activeSecondaryTab = "summary";
      this.openMainTabs = ["cronometer"];
      this.activeMainTab = "cronometer";
      this.activePreferencesSubTab = "general";
      this.daySnapshots = /* @__PURE__ */ new Map();
      this.dayNutrientsMap = /* @__PURE__ */ new Map();
      this.dayNutrientProfiles = /* @__PURE__ */ new Map();
      this.dayNutrientsSeq = /* @__PURE__ */ new Map();
      this.sheetScopedSelections = /* @__PURE__ */ new Map();
      this.nutrientCacheCount = 0;
      this.dayLoadingIso = null;
      this.daySyncSeq = 0;
      this.editingShortcodeKey = null;
      this.pendingDeleteShortcode = null;
      this.editingMappingKey = null;
      this.pendingDeleteMapping = null;
      this.editingDrinkVal = null;
      this.pendingDeleteDrink = null;
      this.editingEndingVal = null;
      this.pendingDeleteEnding = null;
      this.summaryFolderHandle = null;
      this.summaryFolderName = "";
      this.summaryFolderPath = "";
      this.lastCalculatedWaterWeight = 0;
      this.currentWaterDiff = 0;
      this.toggleBtn = null;
      this.sidebarEl = null;
      this.layoutStyleEl = null;
      this.fontLinkEl = null;
      this.cleanups = [];
      this.timers = /* @__PURE__ */ new Set();
      this.deps = deps;
    }
    async start() {
      this.loadFonts();
      this.createToggleButton();
      this.deps.preferencesView.mount({
        onSelectSubTab: (subTab) => {
          this.activePreferencesSubTab = subTab;
          this.renderPreferencesView();
        },
        onSavePreferences: (nextPrefs) => this.saveUserPreferences(nextPrefs),
        onCloseTab: () => this.closeMainTab("preferences"),
        onExportJson: (draftPrefs) => this.exportPreferencesJson(draftPrefs),
        onImportFromCloud: (draftPrefs) => this.importPreferencesFromCloud(draftPrefs),
        onImportUnifiedJson: (rawText) => this.importUnifiedPreferencesJson(rawText),
        onRefreshH2Status: () => this.refreshH2BridgeStatus(true),
        onApplyConfigSection: (section, rawJson) => this.applyConfigSectionJson(section, rawJson),
        onCopyText: (text, label) => {
          void this.writeClipboardText(text);
          this.showToast(`Copied ${label} to clipboard.`, "success", 2200);
        },
        onStartWatch: (target) => this.startApiWatch(target, true),
        onResetApiProfiles: () => this.resetApiProfiles(),
        onClearApiCaptures: () => this.clearApiCaptures(),
        onClearNutrientCache: async () => {
          const cleared = await this.deps.foodNutrientCache.clear();
          this.nutrientCacheCount = 0;
          this.dayNutrientsMap.clear();
          this.dayNutrientProfiles.clear();
          this.renderPreferencesView();
          const activeDay = parseDayMainTabId(this.activeMainTab);
          const activeSheet = parseNutrientSheetMainTabId(this.activeMainTab);
          if (activeDay) {
            void this.loadDayNutrients(activeDay);
          } else if (activeSheet) {
            void this.loadDayNutrients(activeSheet.date);
          }
          return cleared;
        },
        onDetectedCalorieTarget: (kcal) => {
          this.captureDetectedCalorieTarget(kcal);
        },
        onChooseGoogleSheetsFolder: (draftPrefs) => this.chooseGoogleSheetsExportFolder(draftPrefs)
      });
      this.deps.dayView.mount({
        onRefresh: (date) => {
          void this.syncAndLoadDayTab(date, { forceFetchDayInfo: true });
        },
        onOpenCronometerPage: () => this.openCronometerPageTab(),
        onCloseTab: (isoDate) => this.closeMainTab(`day:${isoDate}`),
        onColumnWidthsChange: (widths) => {
          this.dayViewColumnWidths = normalizeDayViewColumnWidths(widths);
          void this.deps.storage.set({ sc_day_view_column_widths: this.dayViewColumnWidths });
          this.renderDayView();
          this.renderPreferencesView();
        },
        onOpenNutrientPreferences: () => this.openPreferencesTab("nutrients"),
        onOpenNutrientBreakdown: (isoDate, groupId, nutrientKey, selectionContext) => {
          this.openNutrientBreakdownModal(isoDate, groupId, nutrientKey, selectionContext);
        },
        onDefineIcon: (entryName) => {
          this.openDefineIconForEntry(entryName);
        },
        onSelectionChange: (selectedCount) => {
          if (this.daySelectedRowCount !== selectedCount) {
            this.daySelectedRowCount = selectedCount;
            this.deps.workbenchShell.render(this.getLayoutState());
          }
        }
      });
      this.deps.nutrientSpreadsheetView.mount({
        onOpenDayView: (date) => {
          void this.openDayTab(date);
        },
        onCloseTab: (tabId) => this.closeMainTab(tabId),
        onCreateGoogleSheet: (req) => this.createGoogleSheetFromWorkbook(req)
      });
      this.deps.workbenchShell.mount({
        onToggleView: () => this.toggleViewMode(),
        onToggleTheme: () => this.toggleTheme(),
        onSelectMenuTab: (tabId) => this.handleMenuSelectTab(tabId),
        onClickActivityTab: (tabId) => this.handleActivityBarClick(tabId),
        onOpenPreferences: () => this.openPreferencesTab("general"),
        onOpenCronometerPage: () => this.openCronometerPageTab(),
        onSelectMainTab: (tabId) => this.selectMainTab(tabId),
        onCloseMainTab: (tabId) => this.closeMainTab(tabId),
        onCloseActiveMainTab: () => this.closeActiveMainTab(),
        onCloseAllMainTabs: () => this.closeAllMainTabs(),
        onSelectCommand: (cmd) => this.deps.dayView.runSelectCommand?.(cmd),
        onDefineIconForSelectedRow: () => {
          const entryName = this.deps.dayView.getSingleSelectedEntryName?.();
          if (entryName) {
            this.openDefineIconForEntry(entryName);
          }
        },
        onStartWatch: (target) => this.startApiWatch(target),
        onStopWatch: () => this.stopApiWatch(true),
        onOpenApiProfiles: () => this.openPreferencesTab("apiProfiles")
      });
      const onSnifferTrace = (event) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const data = event.data;
        if (data?.source === SNIFFER_SOURCE && data.type === "network-trace" && data.trace) {
          this.handleObservedNetworkTrace(data.trace);
        }
      };
      window.addEventListener("message", onSnifferTrace);
      this.cleanups.push(() => window.removeEventListener("message", onSnifferTrace));
      const refreshActiveDayViewFromDom = () => {
        if (this.viewMode !== "workbench") return null;
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return null;
        const pageDate = this.deps.daySync.getCurrentPageDate();
        if (pageDate && !isSameCalendarDate(pageDate, activeDay)) return null;
        const targetIso = toIsoDateKey(activeDay);
        const fresh = this.deps.daySync.readCurrentPageDay(activeDay);
        const existing = this.daySnapshots.get(targetIso);
        if (this.dayLoadingIso === targetIso && fresh.foods.length === 0 && fresh.notes.length === 0 && existing && existing.foods.length > 0) {
          return null;
        }
        const foodsChanged = Boolean(
          existing && (existing.foodCount !== fresh.foodCount || existing.totalCalories !== fresh.totalCalories || existing.totalWeightGrams !== fresh.totalWeightGrams)
        );
        this.daySnapshots.set(targetIso, fresh);
        this.captureDetectedCalorieTarget(fresh.calorieTargetKcal);
        if (this.dayLoadingIso === targetIso && (fresh.foods.length > 0 || fresh.notes.length > 0)) {
          this.dayLoadingIso = null;
        }
        this.renderDayView();
        return { activeDay, foodsChanged };
      };
      this.cleanups.push(
        this.deps.daySync.onDayInfoLoaded((loadedDate) => {
          const activeDay = parseDayMainTabId(this.activeMainTab);
          if (!activeDay) return;
          if (loadedDate && !isSameCalendarDate(loadedDate, activeDay)) return;
          const targetIso = toIsoDateKey(activeDay);
          this.schedule(() => {
            const stillActive = parseDayMainTabId(this.activeMainTab);
            if (!stillActive || toIsoDateKey(stillActive) !== targetIso) return;
            refreshActiveDayViewFromDom();
            if (this.dayLoadingIso === targetIso) {
              this.dayLoadingIso = null;
              this.renderDayView();
            }
            void this.loadDayNutrients(stillActive);
          }, 240);
        })
      );
      this.cleanups.push(
        this.deps.daySync.observeDiaryChanges(() => {
          this.captureDetectedCalorieTarget(scrapeCronometerCalorieTarget(document));
          const outcome = refreshActiveDayViewFromDom();
          if (outcome?.foodsChanged && this.dayLoadingIso === null) {
            void this.loadDayNutrients(outcome.activeDay, { forceFetchDayInfo: true });
          }
        })
      );
      this.cleanups.push(
        this.deps.iconCatalog.onChange(() => {
          this.renderDayView();
        })
      );
      this.updatePinnedUI();
      await this.hydrateFromStorage();
      this.cleanups.push(
        this.deps.storage.onChange((changes) => {
          if (changes.shortcodes) this.shortcodes = changes.shortcodes.newValue || {};
          if (changes.mappings) this.mappings = changes.mappings.newValue || {};
          if (changes.drinks) this.drinks = changes.drinks.newValue || [];
          if (changes.endings) this.endings = changes.endings.newValue || [];
          if (changes.exclusions) this.exclusions = changes.exclusions.newValue || [];
          if (changes.sc_pinned !== void 0) this.isPinned = Boolean(changes.sc_pinned.newValue);
          if (changes.sc_position !== void 0) {
            this.position = changes.sc_position.newValue === "left" ? "left" : "right";
          }
          if (changes.sc_width !== void 0) {
            this.width = Number(changes.sc_width.newValue) || 350;
          }
          if (changes.sc_view_mode !== void 0) {
            this.viewMode = changes.sc_view_mode.newValue === "workbench" ? "workbench" : "classic";
            if (this.viewMode === "workbench") {
              this.ensureSidebarBuilt();
            }
          }
          if (changes.sc_theme !== void 0) {
            this.theme = changes.sc_theme.newValue === "dark" ? "dark" : "light";
          }
          if (changes.sc_workbench_side_open !== void 0) {
            this.workbenchSideOpen = Boolean(changes.sc_workbench_side_open.newValue);
          }
          if (changes.sc_workbench_side_width !== void 0) {
            this.workbenchSideWidth = clampWorkbenchSideWidth(
              Number(changes.sc_workbench_side_width.newValue)
            );
          }
          if (changes.sc_active_tab !== void 0) {
            const nextTab = changes.sc_active_tab.newValue;
            if (nextTab === "log" || nextTab === "manage" || nextTab === "spreadsheet" || nextTab === "calendar") {
              this.activePrimaryTab = nextTab;
              if (this.sidebarEl) this.switchPrimaryTab(nextTab, false);
            }
          }
          if (changes.detail_format !== void 0) {
            this.detailFormat = changes.detail_format.newValue === "pdf" ? "pdf" : "html";
            this.updateDetailFormatUI();
          }
          if (changes.sc_direct_mode !== void 0) {
            this.directMode = Boolean(changes.sc_direct_mode.newValue);
          }
          if (changes.sc_direct_autorefresh !== void 0) {
            this.directAutoRefresh = Boolean(changes.sc_direct_autorefresh.newValue);
          }
          if (changes.sc_only_show_errors !== void 0) {
            this.onlyShowErrorMessages = Boolean(changes.sc_only_show_errors.newValue);
          }
          if (changes.sc_hide_cookie_button !== void 0) {
            this.hideCookiePreferencesButton = Boolean(changes.sc_hide_cookie_button.newValue);
          }
          if (changes.sc_hide_support_button !== void 0) {
            this.hideSupportButton = Boolean(changes.sc_hide_support_button.newValue);
          }
          if (changes.sc_cal_pinned_mode !== void 0) {
            this.calendarPinnedMode = changes.sc_cal_pinned_mode.newValue === "fixed" ? "fixed" : "relativeYear";
          }
          if (changes.sc_cal_pinned_year_offset !== void 0) {
            const val = Number(changes.sc_cal_pinned_year_offset.newValue);
            this.calendarPinnedYearOffset = Number.isFinite(val) ? Math.max(1, Math.min(20, Math.trunc(val))) : 1;
          }
          if (changes.sc_cal_pinned_fixed_month !== void 0) {
            const val = Number(changes.sc_cal_pinned_fixed_month.newValue);
            this.calendarPinnedFixedMonth = Number.isFinite(val) ? Math.max(1, Math.min(12, Math.trunc(val))) : 1;
          }
          if (changes.sc_cal_pinned_fixed_year !== void 0) {
            const val = Number(changes.sc_cal_pinned_fixed_year.newValue);
            this.calendarPinnedFixedYear = Number.isFinite(val) ? Math.max(2020, Math.min(2099, Math.trunc(val))) : 2030;
          }
          if (changes.sc_day_view_colors !== void 0) {
            this.dayViewColors = normalizeDayViewColors(changes.sc_day_view_colors.newValue);
          }
          if (changes.sc_day_view_column_widths !== void 0) {
            this.dayViewColumnWidths = normalizeDayViewColumnWidths(
              changes.sc_day_view_column_widths.newValue
            );
          }
          if (changes.sc_day_view_icons !== void 0) {
            this.dayViewIcons = normalizeDayViewIcons(changes.sc_day_view_icons.newValue);
            this.preloadConfiguredLucideIcons();
          }
          if (changes.sc_day_view_nutrients !== void 0) {
            this.dayViewNutrients = normalizeDayViewNutrients(
              changes.sc_day_view_nutrients.newValue
            );
            this.invalidateAndRecomputeNutrients();
          }
          if (changes.sc_day_view_nutrient_group_order !== void 0) {
            this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
              changes.sc_day_view_nutrient_group_order.newValue
            );
            this.invalidateAndRecomputeNutrients();
          }
          if (changes.sc_google_sheets_folder_path !== void 0) {
            this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
              String(changes.sc_google_sheets_folder_path.newValue ?? "")
            );
          }
          if (changes.sc_google_sheets_folder_id !== void 0) {
            const rawId = String(changes.sc_google_sheets_folder_id.newValue ?? "").trim();
            this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(rawId) ? rawId : "";
          }
          if (changes.sc_daily_calorie_target_override !== void 0) {
            this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
              changes.sc_daily_calorie_target_override.newValue,
              null
            );
          }
          if (changes.sc_detected_calorie_target_kcal !== void 0) {
            this.detectedCalorieTargetKcal = normalizeOptionalCalorieTarget(
              changes.sc_detected_calorie_target_kcal.newValue,
              null
            );
          }
          if (changes.sc_use_cloud_drive !== void 0) {
            this.useCloudDriveExplicit = typeof changes.sc_use_cloud_drive.newValue === "boolean" ? changes.sc_use_cloud_drive.newValue : null;
          }
          if (changes.sc_cloud_drive_provider !== void 0) {
            const val = changes.sc_cloud_drive_provider.newValue;
            this.cloudDriveProvider = isCloudDriveProvider(val) ? val : "";
          }
          if (changes.sc_cloud_prefs_path !== void 0) {
            const rawPath = String(changes.sc_cloud_prefs_path.newValue ?? "").trim();
            this.cloudPrefsPath = rawPath || DEFAULT_CLOUD_PREFS_PATH;
          }
          if (changes.sc_cloud_export_provider !== void 0) {
            const val = changes.sc_cloud_export_provider.newValue;
            this.cloudExportProvider = isCloudDriveProvider(val) ? val : "";
          }
          if (changes.sc_cloud_export_path !== void 0) {
            this.cloudExportPath = String(changes.sc_cloud_export_path.newValue ?? "").trim();
          }
          if (changes.sc_cloud_import_provider !== void 0) {
            const val = changes.sc_cloud_import_provider.newValue;
            this.cloudImportProvider = isCloudDriveProvider(val) ? val : "";
          }
          if (changes.sc_cloud_import_path !== void 0) {
            this.cloudImportPath = String(changes.sc_cloud_import_path.newValue ?? "").trim();
          }
          if (changes.sc_api_profiles !== void 0) {
            this.apiProfiles = mergeStoredApiProfiles(changes.sc_api_profiles.newValue);
            this.deps.directClient.setApiProfiles(this.apiProfiles);
          }
          this.updatePinnedUI();
          this.renderAllViews();
        })
      );
      this.cleanups.push(
        this.deps.messageBus.onMessage((msg) => {
          if (msg.action === "toggle_sidebar") {
            if (this.viewMode === "workbench") {
              this.setWorkbenchSideOpen(!this.workbenchSideOpen);
            } else {
              this.toggleSidebar();
            }
            return { status: "toggled" };
          }
          return void 0;
        })
      );
    }
    dispose() {
      this.postWatchModeToSniffer(false);
      for (const fn of this.cleanups) fn();
      this.cleanups.length = 0;
      for (const timerId of this.timers) window.clearTimeout(timerId);
      this.timers.clear();
      this.deps.automator.dispose();
      this.deps.directClient.dispose();
      this.deps.workbenchShell.dispose();
      this.deps.preferencesView.dispose();
      this.deps.cloudFileModal.dispose();
      this.deps.calendarPanel.dispose();
      this.deps.dayView.dispose();
      this.deps.nutrientBreakdownModal.dispose();
      this.deps.nutrientSpreadsheetView.dispose();
      this.deps.daySync.dispose();
      this.deps.foodNutrientCache.dispose();
      this.deps.iconCatalog.dispose();
      this.deps.storage.dispose();
      this.deps.messageBus.dispose();
      this.toggleBtn?.remove();
      this.sidebarEl?.remove();
      this.layoutStyleEl?.remove();
      this.fontLinkEl?.remove();
    }
    schedule(fn, ms) {
      const id = window.setTimeout(() => {
        this.timers.delete(id);
        fn();
      }, ms);
      this.timers.add(id);
    }
    loadFonts() {
      if (this.fontLinkEl) return;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400&display=swap";
      document.head.appendChild(link);
      this.fontLinkEl = link;
    }
    async hydrateFromStorage() {
      const data = await this.deps.storage.get([
        "shortcodes",
        "mappings",
        "drinks",
        "endings",
        "sc_pinned",
        "sc_position",
        "sc_width",
        "sc_view_mode",
        "sc_theme",
        "sc_workbench_side_open",
        "sc_workbench_side_width",
        "sc_active_tab",
        "sc_direct_mode",
        "sc_direct_autorefresh",
        "sc_only_show_errors",
        "sc_hide_cookie_button",
        "sc_hide_support_button",
        "sc_cal_pinned_mode",
        "sc_cal_pinned_year_offset",
        "sc_cal_pinned_fixed_month",
        "sc_cal_pinned_fixed_year",
        "sc_day_view_colors",
        "sc_day_view_column_widths",
        "sc_day_view_icons",
        "sc_day_view_nutrients",
        "sc_day_view_nutrient_group_order",
        "sc_google_sheets_folder_path",
        "sc_google_sheets_folder_id",
        "sc_daily_calorie_target_override",
        "sc_detected_calorie_target_kcal",
        "sc_use_cloud_drive",
        "sc_cloud_drive_provider",
        "sc_cloud_prefs_path",
        "sc_cloud_export_provider",
        "sc_cloud_export_path",
        "sc_cloud_import_provider",
        "sc_cloud_import_path",
        "sc_api_profiles",
        "detail_format",
        "summary_folder_name",
        "summary_folder_path"
      ]);
      this.shortcodes = data.shortcodes || {};
      this.mappings = data.mappings || {};
      this.drinks = Array.isArray(data.drinks) ? data.drinks : [];
      this.endings = Array.isArray(data.endings) ? data.endings : [];
      this.exclusions = await this.deps.storage.loadOrMigrateExclusions();
      this.isPinned = Boolean(data.sc_pinned);
      this.position = data.sc_position === "left" ? "left" : "right";
      this.width = Number(data.sc_width) || 350;
      this.viewMode = data.sc_view_mode === "workbench" ? "workbench" : "classic";
      this.theme = data.sc_theme === "dark" ? "dark" : "light";
      this.workbenchSideOpen = data.sc_workbench_side_open !== void 0 ? Boolean(data.sc_workbench_side_open) : true;
      this.workbenchSideWidth = clampWorkbenchSideWidth(
        data.sc_workbench_side_width !== void 0 ? Number(data.sc_workbench_side_width) : DEFAULT_WORKBENCH_SIDE_WIDTH
      );
      if (data.sc_active_tab === "log" || data.sc_active_tab === "manage" || data.sc_active_tab === "spreadsheet" || data.sc_active_tab === "calendar") {
        this.activePrimaryTab = data.sc_active_tab;
      } else {
        this.activePrimaryTab = "log";
      }
      this.directMode = Boolean(data.sc_direct_mode);
      this.directAutoRefresh = data.sc_direct_autorefresh !== void 0 ? Boolean(data.sc_direct_autorefresh) : true;
      this.onlyShowErrorMessages = Boolean(data.sc_only_show_errors);
      this.hideCookiePreferencesButton = data.sc_hide_cookie_button !== void 0 ? Boolean(data.sc_hide_cookie_button) : true;
      this.hideSupportButton = data.sc_hide_support_button !== void 0 ? Boolean(data.sc_hide_support_button) : true;
      this.calendarPinnedMode = data.sc_cal_pinned_mode === "fixed" ? "fixed" : "relativeYear";
      this.calendarPinnedYearOffset = data.sc_cal_pinned_year_offset !== void 0 && Number.isFinite(Number(data.sc_cal_pinned_year_offset)) ? Math.max(1, Math.min(20, Math.trunc(Number(data.sc_cal_pinned_year_offset)))) : 1;
      this.calendarPinnedFixedMonth = data.sc_cal_pinned_fixed_month !== void 0 && Number.isFinite(Number(data.sc_cal_pinned_fixed_month)) ? Math.max(1, Math.min(12, Math.trunc(Number(data.sc_cal_pinned_fixed_month)))) : 1;
      this.calendarPinnedFixedYear = data.sc_cal_pinned_fixed_year !== void 0 && Number.isFinite(Number(data.sc_cal_pinned_fixed_year)) ? Math.max(2020, Math.min(2099, Math.trunc(Number(data.sc_cal_pinned_fixed_year)))) : 2030;
      this.dayViewColors = normalizeDayViewColors(data.sc_day_view_colors);
      this.dayViewColumnWidths = normalizeDayViewColumnWidths(data.sc_day_view_column_widths);
      this.dayViewIcons = normalizeDayViewIcons(data.sc_day_view_icons);
      this.dayViewNutrients = normalizeDayViewNutrients(data.sc_day_view_nutrients);
      this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
        data.sc_day_view_nutrient_group_order
      );
      this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
        typeof data.sc_google_sheets_folder_path === "string" ? data.sc_google_sheets_folder_path : ""
      );
      const storedFolderId = typeof data.sc_google_sheets_folder_id === "string" ? data.sc_google_sheets_folder_id.trim() : "";
      this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(storedFolderId) ? storedFolderId : "";
      this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
        data.sc_daily_calorie_target_override,
        null
      );
      this.detectedCalorieTargetKcal = normalizeOptionalCalorieTarget(
        data.sc_detected_calorie_target_kcal,
        null
      );
      this.captureDetectedCalorieTarget(scrapeCronometerCalorieTarget(document), false);
      this.preloadConfiguredLucideIcons();
      this.useCloudDriveExplicit = typeof data.sc_use_cloud_drive === "boolean" ? data.sc_use_cloud_drive : null;
      this.cloudDriveProvider = isCloudDriveProvider(data.sc_cloud_drive_provider) ? data.sc_cloud_drive_provider : "";
      this.cloudPrefsPath = typeof data.sc_cloud_prefs_path === "string" && data.sc_cloud_prefs_path.trim() ? data.sc_cloud_prefs_path.trim() : DEFAULT_CLOUD_PREFS_PATH;
      this.cloudExportProvider = isCloudDriveProvider(data.sc_cloud_export_provider) ? data.sc_cloud_export_provider : this.cloudDriveProvider;
      this.cloudExportPath = typeof data.sc_cloud_export_path === "string" && data.sc_cloud_export_path.trim() ? data.sc_cloud_export_path.trim() : "";
      this.cloudImportProvider = isCloudDriveProvider(data.sc_cloud_import_provider) ? data.sc_cloud_import_provider : "";
      this.cloudImportPath = typeof data.sc_cloud_import_path === "string" && data.sc_cloud_import_path.trim() ? data.sc_cloud_import_path.trim() : "";
      this.apiProfiles = mergeStoredApiProfiles(data.sc_api_profiles);
      this.deps.directClient.setApiProfiles(this.apiProfiles);
      this.detailFormat = data.detail_format === "pdf" ? "pdf" : "html";
      if (data.summary_folder_name) this.summaryFolderName = data.summary_folder_name;
      if (data.summary_folder_path) this.summaryFolderPath = sanitizeSummaryPath(data.summary_folder_path);
      const [legacyRecord, modernHandle] = await Promise.all([
        this.deps.folderStore.getLegacySummaryFolder(),
        this.deps.folderStore.getHandle(SUMMARY_FOLDER_KEY)
      ]);
      const resolvedHandle = modernHandle ?? legacyRecord.handle;
      if (resolvedHandle) {
        this.summaryFolderHandle = resolvedHandle;
        this.summaryFolderName = resolvedHandle.name || this.summaryFolderName;
        if (!modernHandle) {
          void this.deps.folderStore.saveHandle(SUMMARY_FOLDER_KEY, resolvedHandle);
        }
      }
      if (legacyRecord.path && !this.summaryFolderPath) {
        this.summaryFolderPath = sanitizeSummaryPath(legacyRecord.path);
      }
      if (this.viewMode === "workbench") {
        this.ensureSidebarBuilt();
        this.switchPrimaryTab(this.activePrimaryTab, false);
      }
      this.updatePinnedUI();
      this.updateDetailFormatUI();
      this.updateSummaryFolderUI();
      this.renderAllViews();
      void this.refreshH2BridgeStatus(false);
      void this.refreshNutrientCacheCount();
    }
    createToggleButton() {
      const btn = document.createElement("button");
      btn.id = "cronometer-sc-toggle";
      btn.type = "button";
      btn.title = "Toggle Cronometer Shortcodes";
      btn.textContent = "\u2328\uFE0F";
      Object.assign(btn.style, {
        position: "fixed",
        bottom: "20px",
        right: "20px",
        width: "48px",
        height: "48px",
        borderRadius: "50%",
        backgroundColor: "#4caf50",
        color: "white",
        border: "none",
        boxShadow: "0 4px 10px rgba(0,0,0,0.25)",
        fontSize: "22px",
        cursor: "pointer",
        zIndex: "999999",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transition: "transform 0.2s ease"
      });
      btn.addEventListener("mouseenter", () => {
        btn.style.transform = "scale(1.08)";
      });
      btn.addEventListener("mouseleave", () => {
        btn.style.transform = "scale(1)";
      });
      btn.addEventListener("click", () => this.toggleSidebar());
      document.body.appendChild(btn);
      this.toggleBtn = btn;
    }
    ensureSidebarBuilt() {
      if (this.sidebarEl) return;
      const sidebar = document.createElement("div");
      sidebar.id = "cronometer-sc-sidebar";
      sidebar.dataset.isOpen = "false";
      Object.assign(sidebar.style, {
        position: "fixed",
        top: "0",
        width: `${this.width}px`,
        height: "100%",
        backgroundColor: "#1e293b",
        color: "#f8fafc",
        boxShadow: "-4px 0 20px rgba(0,0,0,0.3)",
        zIndex: "999998",
        transition: "transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)",
        display: "flex",
        flexDirection: "column",
        fontFamily: "'Inter', sans-serif",
        transform: this.position === "left" ? "translateX(-150%)" : "translateX(150%)"
      });
      sidebar.innerHTML = buildCronometerSidebarHtml();
      document.body.appendChild(sidebar);
      this.sidebarEl = sidebar;
      const calendarHost = sidebar.querySelector("#cronometer-sc-tab-calendar");
      if (calendarHost) {
        this.deps.calendarPanel.mount(calendarHost, {
          onSelectDate: (date) => {
            void this.openDayTab(date);
          }
        });
      }
      this.bindSidebarEvents(sidebar);
      this.updatePinnedUI();
      this.updateDetailFormatUI();
      this.updateSummaryFolderUI();
      this.renderAllViews();
    }
    bindSidebarEvents(el) {
      const on = (selector, event, handler) => {
        el.querySelector(selector)?.addEventListener(event, handler);
      };
      on("#cronometer-sc-close", "click", () => this.toggleSidebar());
      on("#cronometer-sc-workbench-collapse", "click", () => this.setWorkbenchSideOpen(false));
      on("#cronometer-sc-pin", "click", () => {
        this.isPinned = !this.isPinned;
        void this.deps.storage.set({ sc_pinned: this.isPinned });
        this.updatePinnedUI();
      });
      on("#cronometer-sc-position", "click", () => {
        this.position = this.position === "right" ? "left" : "right";
        void this.deps.storage.set({ sc_position: this.position });
        this.updatePinnedUI();
      });
      this.bindResizeHandle(el);
      const primaryTabs = ["log", "manage", "spreadsheet", "calendar"];
      for (const tab of primaryTabs) {
        on(`#cronometer-sc-tabbtn-${tab}`, "click", () => this.switchPrimaryTab(tab));
      }
      const secTabs = ["mappings", "drinks", "endings", "water", "summary"];
      for (const tab of secTabs) {
        on(`#cronometer-sc-tabbtn-${tab}`, "click", () => this.switchSecondaryTab(tab));
      }
      on("#cronometer-sc-log-btn", "click", () => void this.executeCommandInput());
      on("#cronometer-sc-input", "input", () => this.renderGlossary());
      on("#cronometer-sc-input", "keydown", (ev) => {
        if (ev.key === "Enter") {
          void this.executeCommandInput();
        }
      });
      on("#cronometer-sc-form-save", "click", () => void this.submitShortcodeForm());
      on("#cronometer-sc-form-cancel", "click", () => this.resetShortcodeForm());
      on("#cronometer-sc-form-code", "input", () => this.updateShortcodeLookahead());
      on("#cronometer-sc-form-name", "input", () => this.renderManageList());
      on("#cronometer-sc-mapping-save", "click", () => void this.submitMappingForm());
      on("#cronometer-sc-mapping-cancel", "click", () => this.resetMappingForm());
      on("#cronometer-sc-mapping-source", "input", () => this.updateMappingLookahead());
      on("#cronometer-sc-drink-save", "click", () => void this.submitDrinkForm());
      on("#cronometer-sc-drink-cancel", "click", () => this.resetDrinkForm());
      on("#cronometer-sc-drink-name", "input", () => this.updateDrinkLookahead());
      on("#cronometer-sc-ending-save", "click", () => void this.submitEndingForm());
      on("#cronometer-sc-ending-cancel", "click", () => this.resetEndingForm());
      on("#cronometer-sc-ending-name", "input", () => this.updateEndingLookahead());
      on("#cronometer-sc-btn-generate-water", "click", () => void this.runWaterSummary());
      on("#cronometer-sc-btn-copy-water", "click", () => {
        const textarea = this.sidebarEl?.querySelector(
          "#cronometer-sc-water-textarea"
        );
        if (textarea) {
          void this.writeClipboardText(textarea.value, textarea);
          this.showToast("Water summary copied to clipboard!", "success", 1e3, "160px");
        }
      });
      on("#cronometer-sc-water-input", "input", () => this.updateWaterDifferenceUI());
      on("#cronometer-sc-water-input", "keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          const logBtn = this.sidebarEl?.querySelector(
            "#cronometer-sc-btn-log-water"
          );
          if (logBtn && logBtn.style.display !== "none") {
            logBtn.click();
          }
        }
      });
      on("#cronometer-sc-btn-log-water", "click", () => void this.logWaterAdjustment());
      on("#cronometer-sc-btn-generate-summary", "click", () => void this.runDiarySummary(false));
      on("#cronometer-sc-btn-folder-summary", "click", () => void this.pickSummaryFolder());
      on("#cronometer-sc-btn-write-summary", "click", () => void this.runDiarySummary(true));
      on("#cronometer-sc-fmt-html", "click", () => this.setDetailFormat("html"));
      on("#cronometer-sc-fmt-pdf", "click", () => this.setDetailFormat("pdf"));
      on("#cronometer-sc-btn-copy-summary", "click", () => {
        const textarea = this.sidebarEl?.querySelector(
          "#cronometer-sc-summary-textarea"
        );
        if (textarea) {
          void this.writeClipboardText(textarea.value, textarea);
          this.showToast("Summary copied to clipboard!", "success");
        }
      });
      on("#cronometer-sc-summary-folder-info", "click", () => this.toggleFolderLabelEditor(true));
      on("#cronometer-sc-summary-path-cancel", "click", () => this.toggleFolderLabelEditor(false));
      on("#cronometer-sc-summary-path-save", "click", () => void this.saveCustomFolderLabel());
      on("#cronometer-sc-summary-path-input", "keydown", (ev) => {
        const key = ev.key;
        if (key === "Enter") {
          ev.preventDefault();
          void this.saveCustomFolderLabel();
        } else if (key === "Escape") {
          this.toggleFolderLabelEditor(false);
        }
      });
    }
    bindResizeHandle(sidebar) {
      const resizer = sidebar.querySelector("#cronometer-sc-resizer");
      if (!resizer) return;
      let isResizing = false;
      let resizeStartX = 0;
      let resizeStartWidth = 350;
      const onMove = (ev) => {
        if (!isResizing) return;
        if (this.viewMode === "workbench") {
          const delta2 = ev.clientX - resizeStartX;
          this.workbenchSideWidth = clampWorkbenchSideWidth(resizeStartWidth + delta2);
          this.updatePinnedUI();
          return;
        }
        const delta = this.position === "left" ? ev.clientX - resizeStartX : resizeStartX - ev.clientX;
        const newWidth = Math.max(200, Math.min(800, resizeStartWidth + delta));
        this.width = newWidth;
        sidebar.style.width = `${newWidth}px`;
        if (this.isPinned) {
          document.body.style.marginLeft = this.position === "left" ? `${newWidth}px` : "0px";
          document.body.style.marginRight = this.position === "right" ? `${newWidth}px` : "0px";
        }
      };
      const onUp = () => {
        if (!isResizing) return;
        isResizing = false;
        document.body.style.cursor = "";
        if (this.viewMode === "workbench") {
          const finalWidth2 = clampWorkbenchSideWidth(
            parseInt(getComputedStyle(sidebar).width, 10) || DEFAULT_WORKBENCH_SIDE_WIDTH
          );
          this.workbenchSideWidth = finalWidth2;
          void this.deps.storage.set({ sc_workbench_side_width: finalWidth2 }).finally(() => this.updatePinnedUI());
          return;
        }
        const finalWidth = parseInt(getComputedStyle(sidebar).width, 10) || 350;
        this.width = finalWidth;
        void this.deps.storage.set({ sc_width: finalWidth }).finally(() => this.updatePinnedUI());
      };
      resizer.addEventListener("mousedown", (ev) => {
        isResizing = true;
        resizeStartX = ev.clientX;
        resizeStartWidth = parseInt(getComputedStyle(sidebar).width, 10) || (this.viewMode === "workbench" ? this.workbenchSideWidth : this.width);
        document.body.style.cursor = "col-resize";
        if (this.isPinned && this.viewMode === "classic") {
          document.body.style.transition = "none";
        }
      });
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
      this.cleanups.push(() => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
      });
    }
    toggleViewMode() {
      this.viewMode = this.viewMode === "workbench" ? "classic" : "workbench";
      void this.deps.storage.set({ sc_view_mode: this.viewMode });
      if (this.viewMode === "workbench") {
        this.ensureSidebarBuilt();
        this.switchPrimaryTab(this.activePrimaryTab, false);
      }
      this.updatePinnedUI();
    }
    toggleTheme() {
      this.theme = this.theme === "light" ? "dark" : "light";
      void this.deps.storage.set({ sc_theme: this.theme });
      this.deps.preferencesView.resetDraft(this.getCurrentUserPreferences());
      this.updatePinnedUI();
    }
    getLocalExtensionOrigin() {
      const id = getChromeApi()?.runtime?.id;
      return id ? `chrome-extension://${id}` : null;
    }
    getEffectiveCloudDriveState() {
      const available = this.h2Status.connected ? this.h2Status.connectedCloudDrives : [];
      return resolveCloudDriveEnabledState(available, this.useCloudDriveExplicit);
    }
    resolveSelectedCloudProvider(preferred) {
      const available = this.h2Status.connected ? this.h2Status.connectedCloudDrives : [];
      if (available.length === 0) return "";
      if (preferred && available.includes(preferred)) return preferred;
      if (this.cloudDriveProvider && available.includes(this.cloudDriveProvider)) {
        return this.cloudDriveProvider;
      }
      return available[0];
    }
    getCurrentUserPreferences() {
      const { effectiveUseCloudDrive } = this.getEffectiveCloudDriveState();
      return {
        directMode: this.directMode,
        directAutoRefresh: this.directAutoRefresh,
        onlyShowErrorMessages: this.onlyShowErrorMessages,
        theme: this.theme,
        useCloudDrive: effectiveUseCloudDrive,
        cloudDriveProvider: this.resolveSelectedCloudProvider(),
        cloudPrefsPath: this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH,
        hideCookiePreferencesButton: this.hideCookiePreferencesButton,
        hideSupportButton: this.hideSupportButton,
        calendarPinnedMode: this.calendarPinnedMode,
        calendarPinnedYearOffset: this.calendarPinnedYearOffset,
        calendarPinnedFixedMonth: this.calendarPinnedFixedMonth,
        calendarPinnedFixedYear: this.calendarPinnedFixedYear,
        dayViewColors: normalizeDayViewColors(this.dayViewColors),
        dayViewColumnWidths: normalizeDayViewColumnWidths(this.dayViewColumnWidths),
        dayViewIcons: normalizeDayViewIcons(this.dayViewIcons),
        dayViewNutrients: normalizeDayViewNutrients(this.dayViewNutrients),
        dayViewNutrientGroupOrder: normalizeNutrientGroupOrder(this.dayViewNutrientGroupOrder),
        googleSheetsExportFolderPath: this.googleSheetsExportFolderPath,
        googleSheetsExportFolderId: this.googleSheetsExportFolderId,
        dailyCalorieTargetOverride: this.dailyCalorieTargetOverride
      };
    }
    captureDetectedCalorieTarget(rawKcal, rerender = true) {
      const normalized = normalizeOptionalCalorieTarget(rawKcal, null);
      if (normalized === null || normalized === this.detectedCalorieTargetKcal) return;
      this.detectedCalorieTargetKcal = normalized;
      void this.deps.storage.set({ sc_detected_calorie_target_kcal: normalized });
      if (rerender) {
        this.renderDayView();
        this.renderPreferencesView();
      }
    }
    resolveEffectiveCalorieTarget(snapshot) {
      if (this.dailyCalorieTargetOverride !== null) {
        return { targetKcal: this.dailyCalorieTargetOverride, isOverride: true };
      }
      const liveTarget = normalizeOptionalCalorieTarget(snapshot?.calorieTargetKcal, null);
      if (liveTarget !== null) {
        return { targetKcal: liveTarget, isOverride: false };
      }
      return { targetKcal: this.detectedCalorieTargetKcal, isOverride: false };
    }
    /** Lazily loads bundled Lucide SVGs (and any CDN-only SVGs) referenced by active Day View icon settings. */
    preloadConfiguredLucideIcons() {
      const names = /* @__PURE__ */ new Set();
      const specs = [
        this.dayViewIcons.defaults.food,
        this.dayViewIcons.defaults.exercise,
        this.dayViewIcons.defaults.note,
        ...this.dayViewIcons.rules.map((r) => r.icon)
      ];
      for (const spec of specs) {
        if (spec.kind === "lucide" && !BUILTIN_LUCIDE_INNER_SVGS[spec.value]) {
          names.add(spec.value);
        }
      }
      if (names.size === 0) return;
      void this.deps.iconCatalog.ensureLucideLoaded().then(() => {
        for (const iconName of names) {
          if (!this.deps.iconCatalog.getLucideInnerSvg(iconName)) {
            void this.deps.iconCatalog.ensureLucideSvg(iconName);
          }
        }
      });
    }
    ensureWorkbenchView() {
      if (this.viewMode !== "workbench") {
        this.viewMode = "workbench";
        void this.deps.storage.set({ sc_view_mode: "workbench" });
        this.ensureSidebarBuilt();
        this.switchPrimaryTab(this.activePrimaryTab, false);
      }
    }
    openPreferencesTab(subTab = "general") {
      this.ensureWorkbenchView();
      this.activePreferencesSubTab = subTab;
      const next = openMainTabState(this.openMainTabs, "preferences");
      this.openMainTabs = next.openMainTabs;
      this.activeMainTab = next.activeMainTab;
      this.deps.preferencesView.resetDraft(this.getCurrentUserPreferences());
      this.updatePinnedUI();
      void this.refreshH2BridgeStatus(false);
    }
    openDefineIconForEntry(entryName) {
      const trimmed = entryName.trim();
      if (!trimmed) return;
      this.openPreferencesTab("icons");
      this.deps.preferencesView.openIconRuleForEntry?.(trimmed, this.getCurrentUserPreferences());
    }
    openCronometerPageTab() {
      this.ensureWorkbenchView();
      const next = openMainTabState(this.openMainTabs, "cronometer");
      this.openMainTabs = next.openMainTabs;
      this.activeMainTab = next.activeMainTab;
      this.updatePinnedUI();
    }
    openDayTab(date) {
      this.ensureWorkbenchView();
      const tabId = toDayMainTabId(date);
      const next = openMainTabState(this.openMainTabs, tabId);
      this.openMainTabs = next.openMainTabs;
      this.activeMainTab = next.activeMainTab;
      this.deps.calendarPanel.setSelectedDate(date);
      this.updatePinnedUI();
      return this.syncAndLoadDayTab(date);
    }
    async syncAndLoadDayTab(date, options = {}) {
      const iso = toIsoDateKey(date);
      const seq = ++this.daySyncSeq;
      this.dayLoadingIso = iso;
      this.renderDayView();
      try {
        const snapshot = await this.deps.daySync.syncAndReadDay(date);
        if (seq !== this.daySyncSeq) return;
        this.daySnapshots.set(iso, snapshot);
        this.captureDetectedCalorieTarget(snapshot.calorieTargetKcal, false);
      } catch (err) {
        if (seq !== this.daySyncSeq) return;
        const message = err instanceof Error ? err.message : String(err);
        this.showToast(`Could not sync Cronometer date: ${message}`, "error", 4e3);
      } finally {
        if (seq === this.daySyncSeq) {
          this.dayLoadingIso = null;
          this.renderDayView();
          void this.loadDayNutrients(date, { forceFetchDayInfo: options.forceFetchDayInfo });
        }
      }
    }
    async refreshNutrientCacheCount() {
      try {
        this.nutrientCacheCount = await this.deps.foodNutrientCache.count();
        this.renderPreferencesView();
      } catch {
      }
    }
    invalidateAndRecomputeNutrients() {
      this.dayNutrientsMap.clear();
      const activeDay = parseDayMainTabId(this.activeMainTab);
      const activeSheet = parseNutrientSheetMainTabId(this.activeMainTab);
      if (activeDay) {
        void this.loadDayNutrients(activeDay);
      } else if (activeSheet) {
        void this.loadDayNutrients(activeSheet.date);
      }
      this.renderNutrientSpreadsheetView();
    }
    openNutrientBreakdownModal(isoDate, groupId, nutrientKey, selectionContext) {
      const date = parseIsoDateKey(isoDate);
      if (!date) return;
      const servings = selectionContext ? selectionContext.servings : this.deps.daySync.getCapturedServings(isoDate) ?? [];
      const profiles = this.dayNutrientProfiles.get(isoDate) ?? /* @__PURE__ */ new Map();
      this.deps.nutrientBreakdownModal.open({
        date,
        groupId,
        initialNutrientKey: nutrientKey,
        servings,
        profilesById: profiles,
        nutrientPrefs: this.dayViewNutrients,
        groupOrder: this.dayViewNutrientGroupOrder,
        selectionLabel: selectionContext?.label,
        theme: this.theme,
        onOpenSpreadsheet: ({ date: targetDate, scope, focusNutrientKey, mode }) => {
          this.openNutrientSpreadsheetTab(
            targetDate,
            scope,
            focusNutrientKey,
            mode,
            selectionContext
          );
        },
        onCreateGoogleSheet: (req) => this.createGoogleSheetFromWorkbook(req)
      });
    }
    openNutrientSpreadsheetTab(date, scope, focusNutrientKey, mode = "grouped", selectionContext) {
      this.ensureWorkbenchView();
      const tabId = toNutrientSheetMainTabId(date, scope);
      if (selectionContext) {
        this.sheetScopedSelections.set(tabId, selectionContext);
      } else {
        this.sheetScopedSelections.delete(tabId);
      }
      this.deps.nutrientSpreadsheetView.configureTab(tabId, {
        scope,
        mode,
        sortKey: focusNutrientKey,
        sortDir: "desc"
      });
      const next = openMainTabState(this.openMainTabs, tabId);
      this.openMainTabs = next.openMainTabs;
      this.activeMainTab = next.activeMainTab;
      this.updatePinnedUI();
      const iso = toIsoDateKey(date);
      if (!this.dayNutrientProfiles.has(iso)) {
        void this.loadDayNutrients(date);
      }
    }
    /**
     * Resolves the day's servings (from captured GWT-RPC `getDayInfo` or on-demand RPC),
     * loads food nutrient profiles cache-first from IndexedDB (fetching only uncached IDs
     * in bounded parallel batches), and updates the Day View nutrient cards.
     */
    async loadDayNutrients(date, options = {}) {
      const iso = toIsoDateKey(date);
      const seq = (this.dayNutrientsSeq.get(iso) ?? 0) + 1;
      this.dayNutrientsSeq.set(iso, seq);
      const existing = this.dayNutrientsMap.get(iso);
      let servings = options.forceFetchDayInfo ? null : this.deps.daySync.getCapturedServings(iso);
      if (servings === null) {
        this.dayNutrientsMap.set(iso, {
          loading: true,
          computation: existing?.computation ?? null
        });
        this.renderDayView();
        const fetched = await this.deps.directClient.fetchDayInfoServings(date);
        if (this.dayNutrientsSeq.get(iso) !== seq) return;
        if (fetched !== null) {
          this.deps.daySync.setCapturedServings(iso, fetched);
          servings = fetched;
        } else {
          servings = this.deps.daySync.getCapturedServings(iso);
        }
      }
      if (servings === null) {
        const snapshot = this.daySnapshots.get(iso);
        if (snapshot && snapshot.foodCount === 0) {
          servings = [];
        } else {
          this.dayNutrientsMap.set(iso, {
            loading: false,
            computation: existing?.computation ?? null,
            servingsUnavailable: true
          });
          this.renderDayView();
          return;
        }
      }
      const uniqueFoodIds = Array.from(
        new Set(servings.map((s) => s.foodId).filter((id) => Number.isInteger(id) && id > 0))
      );
      try {
        const profiles = await this.deps.foodNutrientCache.getMany(uniqueFoodIds);
        if (this.dayNutrientsSeq.get(iso) !== seq) return;
        const missingIds = uniqueFoodIds.filter((id) => !profiles.has(id));
        if (missingIds.length > 0) {
          this.dayNutrientsMap.set(iso, {
            loading: true,
            fetchingCount: missingIds.length,
            computation: existing?.computation ?? null
          });
          this.renderDayView();
          const newlyFetched = [];
          const concurrency = Math.min(6, missingIds.length);
          let cursor = 0;
          const worker = async () => {
            while (cursor < missingIds.length) {
              const idx = cursor++;
              const foodId = missingIds[idx];
              const profile = await this.deps.directClient.fetchFoodNutrientProfile(foodId);
              if (profile) {
                profiles.set(profile.foodId, profile);
                newlyFetched.push(profile);
              }
            }
          };
          await Promise.all(Array.from({ length: concurrency }, () => worker()));
          if (this.dayNutrientsSeq.get(iso) !== seq) return;
          if (newlyFetched.length > 0) {
            await this.deps.foodNutrientCache.putMany(newlyFetched);
            void this.refreshNutrientCacheCount();
          }
        }
        if (this.dayNutrientsSeq.get(iso) !== seq) return;
        this.dayNutrientProfiles.set(iso, profiles);
        const computation = computeDayNutrientSummary(
          servings,
          profiles,
          this.dayViewNutrients,
          this.dayViewNutrientGroupOrder
        );
        this.dayNutrientsMap.set(iso, {
          loading: false,
          computation
        });
        this.renderDayView();
        this.renderNutrientSpreadsheetView();
      } catch (err) {
        if (this.dayNutrientsSeq.get(iso) !== seq) return;
        const message = err instanceof Error ? err.message : String(err);
        this.dayNutrientsMap.set(iso, {
          loading: false,
          computation: existing?.computation ?? null,
          error: `Could not calculate nutrients: ${message}`
        });
        this.renderDayView();
        this.renderNutrientSpreadsheetView();
      }
    }
    selectMainTab(tabId) {
      if (!this.openMainTabs.includes(tabId)) return;
      this.activeMainTab = tabId;
      const dayDate = parseDayMainTabId(tabId);
      const sheetInfo = parseNutrientSheetMainTabId(tabId);
      if (dayDate) {
        this.deps.calendarPanel.setSelectedDate(dayDate);
      }
      this.updatePinnedUI();
      if (dayDate) {
        void this.syncAndLoadDayTab(dayDate);
      } else if (sheetInfo && !this.dayNutrientProfiles.has(sheetInfo.isoDate)) {
        void this.loadDayNutrients(sheetInfo.date);
      }
    }
    closeMainTab(tabId) {
      if (tabId === "preferences") {
        this.deps.preferencesView.clearScrollPositions?.();
      } else {
        const closedDay = parseDayMainTabId(tabId);
        if (closedDay) {
          this.deps.dayView.clearTabState?.(toIsoDateKey(closedDay));
        } else if (parseNutrientSheetMainTabId(tabId)) {
          this.sheetScopedSelections.delete(tabId);
          this.deps.nutrientSpreadsheetView.clearTabState(tabId);
        }
      }
      const next = closeMainTabState(this.openMainTabs, this.activeMainTab, tabId);
      this.openMainTabs = next.openMainTabs;
      this.activeMainTab = next.activeMainTab;
      const nextDayDate = parseDayMainTabId(this.activeMainTab);
      const nextSheet = parseNutrientSheetMainTabId(this.activeMainTab);
      if (nextDayDate) {
        this.deps.calendarPanel.setSelectedDate(nextDayDate);
      }
      this.updatePinnedUI();
      if (nextDayDate) {
        void this.syncAndLoadDayTab(nextDayDate);
      } else if (nextSheet && !this.dayNutrientProfiles.has(nextSheet.isoDate)) {
        void this.loadDayNutrients(nextSheet.date);
      }
    }
    closeActiveMainTab() {
      if (!this.activeMainTab) return;
      this.closeMainTab(this.activeMainTab);
    }
    closeAllMainTabs() {
      this.deps.dayView.clearAllTabStates?.();
      this.sheetScopedSelections.clear();
      this.deps.nutrientSpreadsheetView.clearAllTabStates();
      this.deps.preferencesView.clearScrollPositions?.();
      this.openMainTabs = [];
      this.activeMainTab = null;
      this.daySyncSeq += 1;
      this.dayLoadingIso = null;
      this.updatePinnedUI();
    }
    renderDayView() {
      const activeDayDate = this.viewMode === "workbench" ? parseDayMainTabId(this.activeMainTab) : null;
      const visible = Boolean(activeDayDate);
      const iso = activeDayDate ? toIsoDateKey(activeDayDate) : null;
      const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, this.workbenchSideWidth);
      const snapshot = iso ? this.daySnapshots.get(iso) ?? null : null;
      const effectiveTarget = this.resolveEffectiveCalorieTarget(snapshot);
      this.deps.dayView.render({
        visible,
        leftOffset,
        theme: this.theme,
        date: activeDayDate,
        snapshot,
        nutrientsState: iso ? this.dayNutrientsMap.get(iso) ?? null : null,
        servings: iso ? this.deps.daySync.getCapturedServings(iso) ?? [] : [],
        profilesById: iso ? this.dayNutrientProfiles.get(iso) ?? /* @__PURE__ */ new Map() : /* @__PURE__ */ new Map(),
        nutrientPrefs: this.dayViewNutrients,
        groupOrder: this.dayViewNutrientGroupOrder,
        loading: Boolean(iso && this.dayLoadingIso === iso),
        colors: this.dayViewColors,
        columnWidths: this.dayViewColumnWidths,
        icons: this.dayViewIcons,
        drinks: this.drinks,
        mappings: this.mappings,
        endings: this.endings,
        calorieTargetKcal: effectiveTarget.targetKcal,
        calorieTargetIsOverride: effectiveTarget.isOverride,
        resolveLucideSvg: (name) => this.deps.iconCatalog.getLucideInnerSvg(name)
      });
    }
    renderNutrientSpreadsheetView() {
      const activeSheet = this.viewMode === "workbench" ? parseNutrientSheetMainTabId(this.activeMainTab) : null;
      const visible = Boolean(activeSheet);
      const iso = activeSheet?.isoDate ?? null;
      const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, this.workbenchSideWidth);
      const nutrientsState = iso ? this.dayNutrientsMap.get(iso) : void 0;
      const tabId = visible ? this.activeMainTab : null;
      const scopedSelection = tabId ? this.sheetScopedSelections.get(tabId) : void 0;
      this.deps.nutrientSpreadsheetView.render({
        visible,
        tabId,
        leftOffset,
        theme: this.theme,
        date: activeSheet?.date ?? null,
        initialScope: activeSheet?.scope ?? "all",
        servings: scopedSelection ? scopedSelection.servings : iso ? this.deps.daySync.getCapturedServings(iso) ?? [] : [],
        profilesById: iso ? this.dayNutrientProfiles.get(iso) ?? /* @__PURE__ */ new Map() : /* @__PURE__ */ new Map(),
        nutrientPrefs: this.dayViewNutrients,
        groupOrder: this.dayViewNutrientGroupOrder,
        selectionLabel: scopedSelection?.label,
        loading: Boolean(nutrientsState?.loading)
      });
    }
    renderPreferencesView() {
      const visible = this.viewMode === "workbench" && this.openMainTabs.includes("preferences") && this.activeMainTab === "preferences";
      const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, this.workbenchSideWidth);
      this.deps.preferencesView.render({
        visible,
        leftOffset,
        theme: this.theme,
        activeSubTab: this.activePreferencesSubTab,
        savedPreferences: this.getCurrentUserPreferences(),
        h2Status: this.h2Status,
        cloudSyncBusy: this.cloudSyncBusy,
        lastCloudSyncNote: this.lastCloudSyncNote,
        lastCloudTargetLabel: this.getLastCloudTargetLabel(),
        apiProfiles: this.apiProfiles,
        watchTarget: this.watchTarget,
        shortcodes: this.shortcodes,
        mappings: this.mappings,
        drinks: this.drinks,
        endings: this.endings,
        exclusions: this.exclusions,
        nutrientCacheCount: this.nutrientCacheCount,
        detectedCalorieTargetKcal: this.detectedCalorieTargetKcal
      });
    }
    getLastCloudTargetLabel() {
      const parts = [];
      if (this.cloudExportProvider && this.cloudExportPath) {
        parts.push(`Last export: ${formatCloudDriveLabel(this.cloudExportProvider)} / ${this.cloudExportPath}`);
      }
      if (this.cloudImportProvider && this.cloudImportPath) {
        parts.push(`Last import: ${formatCloudDriveLabel(this.cloudImportProvider)} / ${this.cloudImportPath}`);
      }
      if (parts.length > 0) return parts.join("  \u2022  ");
      if (this.h2Status.connected && this.h2Status.connectedCloudDrives.length > 0) {
        const defaultDrive = this.resolveSelectedCloudProvider();
        if (defaultDrive) {
          return `Default cloud location: ${formatCloudDriveLabel(defaultDrive)} / ${this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH}`;
        }
      }
      return null;
    }
    async refreshH2BridgeStatus(forceReconnect = false) {
      const localOrigin = this.getLocalExtensionOrigin();
      this.h2Status = { ...this.h2Status, checking: true, extensionOrigin: localOrigin };
      this.renderPreferencesView();
      try {
        const response = await this.deps.messageBus.sendRuntimeMessage({
          action: "h2_bridge_status",
          forceReconnect
        });
        if (response?.success && response.status) {
          this.h2Status = {
            ...response.status,
            checking: false,
            extensionOrigin: response.status.extensionOrigin ?? localOrigin
          };
        } else {
          this.h2Status = createDisconnectedH2Status(
            localOrigin,
            "UNREACHABLE",
            response?.error ?? "Clockie H2 Bridge did not respond."
          );
        }
      } catch (err) {
        this.h2Status = createDisconnectedH2Status(
          localOrigin,
          "UNREACHABLE",
          err instanceof Error ? err.message : String(err)
        );
      }
      if (this.h2Status.connected && this.h2Status.connectedCloudDrives.length > 0) {
        const selected = this.resolveSelectedCloudProvider();
        if (selected && selected !== this.cloudDriveProvider) {
          this.cloudDriveProvider = selected;
          void this.deps.storage.set({ sc_cloud_drive_provider: selected });
        }
      }
      this.renderPreferencesView();
    }
    async saveUserPreferences(nextPrefs) {
      const { canUseCloudDrive } = this.getEffectiveCloudDriveState();
      const cleanPath = (nextPrefs.cloudPrefsPath || this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH).trim();
      const safePath = canUseCloudDrive && nextPrefs.useCloudDrive ? normalizeCloudRelativePath(cleanPath || DEFAULT_CLOUD_PREFS_PATH) : cleanPath || DEFAULT_CLOUD_PREFS_PATH;
      this.directMode = nextPrefs.directMode;
      this.directAutoRefresh = nextPrefs.directAutoRefresh;
      this.onlyShowErrorMessages = nextPrefs.onlyShowErrorMessages;
      this.hideCookiePreferencesButton = nextPrefs.hideCookiePreferencesButton;
      this.hideSupportButton = nextPrefs.hideSupportButton;
      this.calendarPinnedMode = nextPrefs.calendarPinnedMode;
      this.calendarPinnedYearOffset = nextPrefs.calendarPinnedYearOffset;
      this.calendarPinnedFixedMonth = nextPrefs.calendarPinnedFixedMonth;
      this.calendarPinnedFixedYear = nextPrefs.calendarPinnedFixedYear;
      this.dayViewColors = normalizeDayViewColors(nextPrefs.dayViewColors);
      this.dayViewColumnWidths = normalizeDayViewColumnWidths(nextPrefs.dayViewColumnWidths);
      this.dayViewIcons = normalizeDayViewIcons(nextPrefs.dayViewIcons);
      this.dayViewNutrients = normalizeDayViewNutrients(nextPrefs.dayViewNutrients);
      this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
        nextPrefs.dayViewNutrientGroupOrder
      );
      this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
        nextPrefs.googleSheetsExportFolderPath
      );
      const trimmedFolderId = String(nextPrefs.googleSheetsExportFolderId ?? "").trim();
      this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(trimmedFolderId) ? trimmedFolderId : "";
      this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
        nextPrefs.dailyCalorieTargetOverride,
        null
      );
      this.preloadConfiguredLucideIcons();
      this.theme = nextPrefs.theme;
      this.cloudPrefsPath = safePath;
      const toStore = {
        sc_direct_mode: this.directMode,
        sc_direct_autorefresh: this.directAutoRefresh,
        sc_only_show_errors: this.onlyShowErrorMessages,
        sc_hide_cookie_button: this.hideCookiePreferencesButton,
        sc_hide_support_button: this.hideSupportButton,
        sc_cal_pinned_mode: this.calendarPinnedMode,
        sc_cal_pinned_year_offset: this.calendarPinnedYearOffset,
        sc_cal_pinned_fixed_month: this.calendarPinnedFixedMonth,
        sc_cal_pinned_fixed_year: this.calendarPinnedFixedYear,
        sc_day_view_colors: this.dayViewColors,
        sc_day_view_column_widths: this.dayViewColumnWidths,
        sc_day_view_icons: this.dayViewIcons,
        sc_day_view_nutrients: this.dayViewNutrients,
        sc_day_view_nutrient_group_order: this.dayViewNutrientGroupOrder,
        sc_google_sheets_folder_path: this.googleSheetsExportFolderPath,
        sc_google_sheets_folder_id: this.googleSheetsExportFolderId,
        sc_daily_calorie_target_override: this.dailyCalorieTargetOverride,
        sc_theme: this.theme,
        sc_cloud_prefs_path: this.cloudPrefsPath
      };
      if (canUseCloudDrive) {
        this.useCloudDriveExplicit = nextPrefs.useCloudDrive;
        toStore.sc_use_cloud_drive = nextPrefs.useCloudDrive;
        const resolvedProvider = this.resolveSelectedCloudProvider(nextPrefs.cloudDriveProvider);
        this.cloudDriveProvider = resolvedProvider;
        toStore.sc_cloud_drive_provider = resolvedProvider;
      }
      await this.deps.storage.set(toStore);
      this.invalidateAndRecomputeNutrients();
      this.updatePinnedUI();
      return "Preferences saved.";
    }
    async chooseGoogleSheetsExportFolder(draftPrefs) {
      if (!this.h2Status.connected) {
        await this.refreshH2BridgeStatus(false);
      }
      if (!this.h2Status.connected || !this.h2Status.connectedCloudDrives.includes("gdrive")) {
        throw new H2BridgeError(
          "Google Drive is not currently connected in Clockie H2 Bridge. Connect Google Drive in Clockie H2 and click Refresh Status."
        );
      }
      const selection = await this.deps.cloudFileModal.open({
        mode: "pick-folder",
        title: "Choose Google Sheets Export Folder (Google Drive)",
        theme: draftPrefs.theme,
        connectedDrives: ["gdrive"],
        initialProvider: "gdrive",
        initialFolderPath: draftPrefs.googleSheetsExportFolderPath,
        initialFolderId: draftPrefs.googleSheetsExportFolderId || void 0,
        initialFileName: "",
        listFolder: (p, base, folderId2) => this.listCloudFolder(p, base, folderId2),
        createFolder: (p, relPath) => this.createCloudFolder(p, relPath)
      });
      if (!selection) return null;
      const folderPath = normalizeCloudFolderPath(selection.relativePath);
      const rawId = String(selection.folderId ?? "").trim();
      const folderId = isValidGoogleDriveFolderId(rawId) ? rawId : "";
      return { folderPath, folderId };
    }
    async createGoogleSheetFromWorkbook(req) {
      if (!this.h2Status.connected || this.h2Status.capabilities.googleDriveConvert !== true) {
        await this.refreshH2BridgeStatus(false);
      }
      const canDirectConvert = this.h2Status.connected && this.h2Status.connectedCloudDrives.includes("gdrive") && this.h2Status.capabilities.googleDriveConvert === true && this.h2Status.accessMode !== "readonly";
      if (canDirectConvert) {
        const explicitParentFolderId = this.googleSheetsExportFolderId && this.googleSheetsExportFolderId !== "root" ? this.googleSheetsExportFolderId : void 0;
        const relativePath = explicitParentFolderId ? req.title : this.googleSheetsExportFolderPath ? joinCloudPath(this.googleSheetsExportFolderPath, req.title) : req.title;
        const res = await this.deps.messageBus.sendRuntimeMessage({
          action: "h2_bridge_save_binary_file",
          provider: "gdrive",
          relativePath,
          contentBase64: uint8ToBase64(req.xlsxBytes),
          mimeType: XLSX_MIME_TYPE,
          targetMimeType: GOOGLE_SHEET_MIME_TYPE,
          parentFolderId: explicitParentFolderId
        });
        if (!res?.success) {
          throw new H2BridgeError(
            res?.error ?? "Clockie H2 Bridge could not create the Google Sheet in Drive.",
            { reasonCode: res?.reasonCode }
          );
        }
        const sheetUrl = res.result?.webViewLink || (res.result?.fileId ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(res.result.fileId)}/edit` : "");
        if (sheetUrl) {
          await this.deps.messageBus.sendRuntimeMessage({
            action: "open_tab_url",
            url: sheetUrl
          });
        }
        const targetLabel = this.googleSheetsExportFolderPath ? `Google Drive / ${this.googleSheetsExportFolderPath}` : "Google Drive";
        this.showToast(`Created Google Sheet in ${targetLabel}.`, "success", 3200);
        return {
          mode: "created",
          url: sheetUrl,
          message: `Created populated Google Sheet \u201C${req.title}\u201D in ${targetLabel}.`
        };
      }
      let copied = true;
      try {
        await navigator.clipboard.writeText(req.tsv);
      } catch {
        copied = false;
      }
      const fallbackUrl = buildGoogleSheetsCreateUrl(this.googleSheetsExportFolderId);
      const openRes = await this.deps.messageBus.sendRuntimeMessage({
        action: "open_tab_url",
        url: fallbackUrl
      });
      if (!openRes?.success && !copied) {
        throw new H2BridgeError(
          openRes?.error ?? "Could not open Google Sheets or copy TSV to clipboard."
        );
      }
      const folderNote = this.googleSheetsExportFolderPath ? ` in ${this.googleSheetsExportFolderPath}` : this.googleSheetsExportFolderId ? " in your chosen Drive folder" : "";
      const message = copied ? `Copied TSV and opened a new Google Sheet${folderNote} \u2014 press Ctrl+V to paste.` : `Opened a new Google Sheet${folderNote} (clipboard was blocked \u2014 use Download .xlsx if needed).`;
      return {
        mode: "fallback",
        url: fallbackUrl,
        message
      };
    }
    async listCloudFolder(provider, basePath, baseFolderId) {
      const res = await this.deps.messageBus.sendRuntimeMessage({
        action: "h2_bridge_list_folder",
        provider,
        basePath,
        baseFolderId
      });
      if (!res?.success || !res.result) {
        throw new H2BridgeError(res?.error ?? "Could not list cloud folder contents.", {
          reasonCode: res?.reasonCode
        });
      }
      return res.result;
    }
    async createCloudFolder(provider, relativePath) {
      const res = await this.deps.messageBus.sendRuntimeMessage({
        action: "h2_bridge_create_folder",
        provider,
        relativePath
      });
      if (!res?.success || !res.result) {
        throw new H2BridgeError(res?.error ?? "Could not create cloud folder.", {
          reasonCode: res?.reasonCode
        });
      }
      return res.result;
    }
    async exportPreferencesJson(draftPrefs) {
      const useCloud = this.h2Status.connected && this.h2Status.connectedCloudDrives.length > 0 && draftPrefs.useCloudDrive;
      if (!useCloud) {
        return this.exportUnifiedPreferencesLocal(draftPrefs);
      }
      if (this.h2Status.accessMode === "readonly") {
        throw new H2BridgeError("Clockie H2 Bridge is currently in read-only mode.", {
          reasonCode: "READONLY_ACCESS"
        });
      }
      const initialProvider = this.resolveSelectedCloudProvider(
        this.cloudExportProvider || draftPrefs.cloudDriveProvider
      );
      if (!initialProvider) {
        throw new H2BridgeError("No connected Clockie H2 cloud drive is available.");
      }
      const rememberedPath = this.cloudExportPath || this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH;
      const { folderPath } = splitCloudFilePath(rememberedPath);
      const freshFileName = formatConfigExportFileName();
      const selection = await this.deps.cloudFileModal.open({
        mode: "save",
        theme: draftPrefs.theme,
        connectedDrives: this.h2Status.connectedCloudDrives,
        initialProvider,
        initialFolderPath: folderPath,
        initialFileName: freshFileName,
        listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
        createFolder: (p, relPath) => this.createCloudFolder(p, relPath)
      });
      if (!selection) return null;
      const safePath = normalizeCloudRelativePath(selection.relativePath);
      const bundle = buildUnifiedPreferencesExport({
        preferences: {
          ...draftPrefs,
          cloudDriveProvider: selection.provider,
          cloudPrefsPath: safePath
        },
        apiProfiles: this.apiProfiles,
        shortcodes: this.shortcodes,
        mappings: this.mappings,
        drinks: this.drinks,
        endings: this.endings,
        exclusions: this.exclusions
      });
      this.cloudSyncBusy = true;
      this.renderPreferencesView();
      try {
        const res = await this.deps.messageBus.sendRuntimeMessage({
          action: "h2_bridge_save_file",
          provider: selection.provider,
          relativePath: safePath,
          fileId: selection.fileId,
          content: JSON.stringify(bundle, null, 2),
          expectedRevision: selection.existingRevision ?? void 0,
          mimeType: "application/json"
        });
        if (!res?.success) {
          if (res?.reasonCode === "CONFLICT") {
            throw new H2BridgeError(
              "That cloud file changed while the dialog was open (revision conflict). Please click Export JSON again to confirm overwriting the latest version.",
              { reasonCode: "CONFLICT", currentRevision: res.currentRevision }
            );
          }
          throw new H2BridgeError(res?.error ?? "Failed to export preferences to cloud drive.", {
            reasonCode: res?.reasonCode
          });
        }
        this.cloudExportProvider = selection.provider;
        this.cloudExportPath = safePath;
        this.cloudDriveProvider = selection.provider;
        this.cloudPrefsPath = safePath;
        await this.deps.storage.set({
          sc_cloud_export_provider: selection.provider,
          sc_cloud_export_path: safePath,
          sc_cloud_drive_provider: selection.provider,
          sc_cloud_prefs_path: safePath
        });
        const timeLabel = (/* @__PURE__ */ new Date()).toLocaleTimeString();
        const driveLabel = formatCloudDriveLabel(selection.provider);
        this.lastCloudSyncNote = `Exported to ${driveLabel} (${safePath}) at ${timeLabel}.`;
        this.showToast(`Preferences exported to ${driveLabel}.`, "success", 2600);
        return `Exported to ${driveLabel} (${safePath}).`;
      } finally {
        this.cloudSyncBusy = false;
        this.renderPreferencesView();
      }
    }
    async exportUnifiedPreferencesLocal(draftPrefs) {
      const bundle = buildUnifiedPreferencesExport({
        preferences: draftPrefs,
        apiProfiles: this.apiProfiles,
        shortcodes: this.shortcodes,
        mappings: this.mappings,
        drinks: this.drinks,
        endings: this.endings,
        exclusions: this.exclusions
      });
      const jsonText = JSON.stringify(bundle, null, 2);
      const suggestedName = formatConfigExportFileName();
      const showSaveFilePicker = getShowSaveFilePicker();
      if (showSaveFilePicker) {
        try {
          const handle = await showSaveFilePicker({
            suggestedName,
            types: [
              {
                description: "JSON Files",
                accept: { "application/json": [".json"] }
              }
            ]
          });
          const writable = await handle.createWritable();
          await writable.write(jsonText);
          await writable.close();
          const savedName = handle.name || suggestedName;
          this.showToast(`Exported ${savedName}.`, "success", 2400);
          return `Exported ${savedName}.`;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return null;
          }
        }
      }
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = suggestedName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1e3);
      }
      this.showToast(`Exported ${suggestedName}.`, "success", 2400);
      return `Exported ${suggestedName}.`;
    }
    async importPreferencesFromCloud(draftPrefs) {
      if (!this.h2Status.connected || this.h2Status.connectedCloudDrives.length === 0) {
        throw new H2BridgeError("No connected Clockie H2 cloud drive is available.");
      }
      const initialProvider = this.resolveSelectedCloudProvider(
        this.cloudImportProvider || this.cloudExportProvider || draftPrefs.cloudDriveProvider
      );
      if (!initialProvider) {
        throw new H2BridgeError("No connected Clockie H2 cloud drive is available.");
      }
      const rememberedPath = this.cloudImportPath || this.cloudExportPath || this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH;
      const { folderPath, fileName } = splitCloudFilePath(rememberedPath);
      const selection = await this.deps.cloudFileModal.open({
        mode: "open",
        theme: draftPrefs.theme,
        connectedDrives: this.h2Status.connectedCloudDrives,
        initialProvider,
        initialFolderPath: folderPath,
        initialFileName: fileName,
        listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
        createFolder: (p, relPath) => this.createCloudFolder(p, relPath)
      });
      if (!selection) return null;
      const safePath = normalizeCloudRelativePath(selection.relativePath);
      this.cloudSyncBusy = true;
      this.renderPreferencesView();
      try {
        const res = await this.deps.messageBus.sendRuntimeMessage({
          action: "h2_bridge_read_file",
          provider: selection.provider,
          relativePath: safePath,
          fileId: selection.fileId
        });
        if (!res?.success || !res.result) {
          throw new H2BridgeError(res?.error ?? `Could not read ${safePath} from cloud drive.`, {
            reasonCode: res?.reasonCode
          });
        }
        const summary = await this.importUnifiedPreferencesJson(res.result.content, {
          preserveCloudTarget: { provider: selection.provider, path: safePath }
        });
        this.cloudImportProvider = selection.provider;
        this.cloudImportPath = safePath;
        await this.deps.storage.set({
          sc_cloud_import_provider: selection.provider,
          sc_cloud_import_path: safePath
        });
        const timeLabel = (/* @__PURE__ */ new Date()).toLocaleTimeString();
        const driveLabel = formatCloudDriveLabel(selection.provider);
        this.lastCloudSyncNote = `Imported from ${driveLabel} (${safePath}) at ${timeLabel}.`;
        this.showToast(`Imported preferences from ${driveLabel}.`, "success", 2600);
        return `Imported from ${driveLabel} (${safePath}). ${summary}`;
      } finally {
        this.cloudSyncBusy = false;
        this.renderPreferencesView();
      }
    }
    async importUnifiedPreferencesJson(rawText, options = {}) {
      if (typeof rawText !== "string" || !rawText.trim()) {
        throw new ValidationError("Imported JSON content is empty.");
      }
      const { snapshot, importedSections } = parseUnifiedPreferencesImport(rawText, {
        preferences: this.getCurrentUserPreferences(),
        apiProfiles: this.apiProfiles,
        shortcodes: this.shortcodes,
        mappings: this.mappings,
        drinks: this.drinks,
        endings: this.endings,
        exclusions: this.exclusions
      });
      this.directMode = snapshot.preferences.directMode;
      this.directAutoRefresh = snapshot.preferences.directAutoRefresh;
      this.onlyShowErrorMessages = snapshot.preferences.onlyShowErrorMessages;
      this.hideCookiePreferencesButton = snapshot.preferences.hideCookiePreferencesButton;
      this.hideSupportButton = snapshot.preferences.hideSupportButton;
      this.calendarPinnedMode = snapshot.preferences.calendarPinnedMode;
      this.calendarPinnedYearOffset = snapshot.preferences.calendarPinnedYearOffset;
      this.calendarPinnedFixedMonth = snapshot.preferences.calendarPinnedFixedMonth;
      this.calendarPinnedFixedYear = snapshot.preferences.calendarPinnedFixedYear;
      this.dayViewColors = normalizeDayViewColors(snapshot.preferences.dayViewColors);
      this.dayViewColumnWidths = normalizeDayViewColumnWidths(snapshot.preferences.dayViewColumnWidths);
      this.dayViewIcons = normalizeDayViewIcons(snapshot.preferences.dayViewIcons);
      this.dayViewNutrients = normalizeDayViewNutrients(snapshot.preferences.dayViewNutrients);
      this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
        snapshot.preferences.dayViewNutrientGroupOrder
      );
      this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
        snapshot.preferences.googleSheetsExportFolderPath
      );
      const importedFolderId = String(snapshot.preferences.googleSheetsExportFolderId ?? "").trim();
      this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(importedFolderId) ? importedFolderId : "";
      this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
        snapshot.preferences.dailyCalorieTargetOverride,
        null
      );
      this.preloadConfiguredLucideIcons();
      this.theme = snapshot.preferences.theme;
      this.useCloudDriveExplicit = snapshot.preferences.useCloudDrive;
      this.cloudDriveProvider = options.preserveCloudTarget?.provider ?? snapshot.preferences.cloudDriveProvider;
      this.cloudPrefsPath = options.preserveCloudTarget?.path ?? (snapshot.preferences.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH);
      this.apiProfiles = snapshot.apiProfiles;
      this.deps.directClient.setApiProfiles(this.apiProfiles);
      this.shortcodes = snapshot.shortcodes;
      this.mappings = snapshot.mappings;
      this.drinks = snapshot.drinks;
      this.endings = snapshot.endings;
      this.exclusions = snapshot.exclusions;
      await this.deps.storage.set({
        sc_direct_mode: this.directMode,
        sc_direct_autorefresh: this.directAutoRefresh,
        sc_only_show_errors: this.onlyShowErrorMessages,
        sc_hide_cookie_button: this.hideCookiePreferencesButton,
        sc_hide_support_button: this.hideSupportButton,
        sc_cal_pinned_mode: this.calendarPinnedMode,
        sc_cal_pinned_year_offset: this.calendarPinnedYearOffset,
        sc_cal_pinned_fixed_month: this.calendarPinnedFixedMonth,
        sc_cal_pinned_fixed_year: this.calendarPinnedFixedYear,
        sc_day_view_colors: this.dayViewColors,
        sc_day_view_column_widths: this.dayViewColumnWidths,
        sc_day_view_icons: this.dayViewIcons,
        sc_day_view_nutrients: this.dayViewNutrients,
        sc_day_view_nutrient_group_order: this.dayViewNutrientGroupOrder,
        sc_google_sheets_folder_path: this.googleSheetsExportFolderPath,
        sc_google_sheets_folder_id: this.googleSheetsExportFolderId,
        sc_daily_calorie_target_override: this.dailyCalorieTargetOverride,
        sc_theme: this.theme,
        sc_use_cloud_drive: this.useCloudDriveExplicit,
        sc_cloud_drive_provider: this.cloudDriveProvider,
        sc_cloud_prefs_path: this.cloudPrefsPath,
        sc_api_profiles: this.apiProfiles,
        shortcodes: this.shortcodes,
        mappings: this.mappings,
        drinks: this.drinks,
        endings: this.endings,
        exclusions: this.exclusions,
        exclusions_migrated_v1: true
      });
      this.deps.preferencesView.resetDraft(this.getCurrentUserPreferences());
      this.invalidateAndRecomputeNutrients();
      this.updatePinnedUI();
      this.renderAllViews();
      return `Imported: ${importedSections.join(", ")}.`;
    }
    async applyConfigSectionJson(section, rawJson) {
      const parsed = JSON.parse(rawJson);
      if (section === "shortcodes") {
        this.shortcodes = validateShortcodesMap(parsed);
        await this.deps.storage.set({ shortcodes: this.shortcodes });
      } else if (section === "mappings") {
        this.mappings = validateStringMap(parsed, "mappings.json");
        await this.deps.storage.set({ mappings: this.mappings });
      } else if (section === "drinks") {
        this.drinks = validateStringArray(parsed, "drinks.json");
        await this.deps.storage.set({ drinks: this.drinks });
      } else if (section === "endings") {
        this.endings = validateStringArray(parsed, "endings.json", { preserveWhitespace: true });
        await this.deps.storage.set({ endings: this.endings });
      } else if (section === "exclusions") {
        this.exclusions = mergeUniqueExclusions(validateStringArray(parsed, "exclusions.json"));
        await this.deps.storage.saveExclusions(this.exclusions);
      }
      this.showToast(`Sync success! Synced ${section}.json.`, "success");
      this.renderAllViews();
      this.renderPreferencesView();
    }
    postWatchModeToSniffer(active) {
      try {
        window.postMessage(
          { source: EXT_SOURCE, type: "set-watch-mode", active },
          window.location.origin
        );
      } catch {
      }
    }
    startApiWatch(target, focusCronometer = false) {
      this.watchTarget = target;
      this.watchCaptureCount = 0;
      this.postWatchModeToSniffer(true);
      if (focusCronometer && this.viewMode === "workbench") {
        const next = openMainTabState(this.openMainTabs, "cronometer");
        this.openMainTabs = next.openMainTabs;
        this.activeMainTab = next.activeMainTab;
      }
      this.updatePinnedUI();
      this.showToast(
        `Watching for ${WATCH_TARGET_LABELS[target]}: ${WATCH_TARGET_HINTS[target]}`,
        "info",
        5e3
      );
    }
    stopApiWatch(notify = false) {
      const previous = this.watchTarget;
      this.watchTarget = null;
      this.postWatchModeToSniffer(false);
      this.updatePinnedUI();
      if (notify && previous) {
        this.showToast(`Stopped watching ${WATCH_TARGET_LABELS[previous]}.`, "info", 2500);
      }
    }
    handleObservedNetworkTrace(trace) {
      if (!this.watchTarget) return;
      const result = applyTraceToApiProfiles(this.apiProfiles, trace, this.watchTarget);
      if (!result.updated) return;
      this.apiProfiles = result.nextProfiles;
      this.watchCaptureCount += 1;
      this.deps.directClient.setApiProfiles(this.apiProfiles);
      void this.deps.storage.set({ sc_api_profiles: this.apiProfiles });
      if (this.watchTarget !== "all") {
        this.watchTarget = null;
        this.postWatchModeToSniffer(false);
        this.showToast(result.summary, "success", 4500);
      }
      this.updatePinnedUI();
    }
    async resetApiProfiles() {
      this.apiProfiles = createDefaultApiProfiles();
      this.deps.directClient.setApiProfiles(this.apiProfiles);
      await this.deps.storage.set({ sc_api_profiles: this.apiProfiles });
      this.updatePinnedUI();
      this.showToast("API profiles reset to built-in defaults.", "info", 3e3);
    }
    async clearApiCaptures() {
      this.apiProfiles = { ...this.apiProfiles, recentCaptures: [] };
      this.deps.directClient.setApiProfiles(this.apiProfiles);
      await this.deps.storage.set({ sc_api_profiles: this.apiProfiles });
      this.updatePinnedUI();
      this.showToast("Cleared captured network traces.", "info", 2500);
    }
    setWorkbenchSideOpen(open) {
      this.workbenchSideOpen = open;
      void this.deps.storage.set({ sc_workbench_side_open: open });
      this.updatePinnedUI();
    }
    handleMenuSelectTab(tabId) {
      this.ensureSidebarBuilt();
      if (this.viewMode === "workbench") {
        this.workbenchSideOpen = true;
        void this.deps.storage.set({ sc_workbench_side_open: true });
        this.switchPrimaryTab(tabId);
        this.updatePinnedUI();
        return;
      }
      if (!this.isOpen) {
        this.isOpen = true;
        if (this.sidebarEl) this.sidebarEl.dataset.isOpen = "true";
        if (this.toggleBtn) this.toggleBtn.textContent = "\u274C";
      }
      this.switchPrimaryTab(tabId);
      this.updatePinnedUI();
    }
    handleActivityBarClick(tabId) {
      this.ensureSidebarBuilt();
      if (this.workbenchSideOpen && this.activePrimaryTab === tabId) {
        this.setWorkbenchSideOpen(false);
        return;
      }
      this.workbenchSideOpen = true;
      void this.deps.storage.set({ sc_workbench_side_open: true });
      this.switchPrimaryTab(tabId);
      this.updatePinnedUI();
    }
    getLayoutState() {
      return {
        viewMode: this.viewMode,
        theme: this.theme,
        classicOpen: this.isOpen,
        classicPinned: this.isPinned,
        classicPosition: this.position,
        classicWidth: this.width,
        workbenchSideOpen: this.workbenchSideOpen,
        workbenchSideWidth: this.workbenchSideWidth,
        activeTab: this.activePrimaryTab,
        openMainTabs: [...this.openMainTabs],
        activeMainTab: this.activeMainTab,
        watchTarget: this.watchTarget,
        watchCaptureCount: this.watchCaptureCount,
        hideCookiePreferencesButton: this.hideCookiePreferencesButton,
        hideSupportButton: this.hideSupportButton,
        daySelectedRowCount: this.daySelectedRowCount
      };
    }
    toggleSidebar() {
      this.ensureSidebarBuilt();
      this.isOpen = !this.isOpen;
      if (this.sidebarEl) {
        this.sidebarEl.dataset.isOpen = this.isOpen ? "true" : "false";
      }
      if (this.toggleBtn) {
        this.toggleBtn.textContent = this.isOpen ? "\u274C" : "\u2328\uFE0F";
      }
      this.updatePinnedUI();
      if (this.isOpen) {
        this.schedule(() => {
          this.sidebarEl?.querySelector("#cronometer-sc-input")?.focus();
        }, 150);
        void this.hydrateFromStorage();
      }
    }
    updatePinnedUI() {
      const layoutState = this.getLayoutState();
      const isWorkbench = layoutState.viewMode === "workbench";
      if (this.toggleBtn) {
        this.toggleBtn.style.display = isWorkbench ? "none" : "flex";
      }
      if (!this.layoutStyleEl) {
        this.layoutStyleEl = document.createElement("style");
        this.layoutStyleEl.id = "cronometer-sc-layout-style";
        document.head.appendChild(this.layoutStyleEl);
      }
      this.layoutStyleEl.textContent = buildWorkbenchLayoutCss(layoutState);
      this.deps.workbenchShell.render(layoutState);
      this.renderPreferencesView();
      this.renderDayView();
      this.renderNutrientSpreadsheetView();
      this.renderCalendarPanel();
      if (!this.sidebarEl) return;
      this.sidebarEl.dataset.theme = this.theme;
      const borderColor = this.theme === "light" ? "#cbd5e1" : "#334155";
      const resizer = this.sidebarEl.querySelector("#cronometer-sc-resizer");
      const classicHeader = this.sidebarEl.querySelector("#cronometer-sc-classic-header");
      const primaryNavRow = this.sidebarEl.querySelector("#cronometer-sc-primary-nav-row");
      const classicFooter = this.sidebarEl.querySelector("#cronometer-sc-classic-footer");
      const wbPanelHeader = this.sidebarEl.querySelector(
        "#cronometer-sc-workbench-panel-header"
      );
      const wbPanelTitle = this.sidebarEl.querySelector(
        "#cronometer-sc-workbench-panel-title"
      );
      if (isWorkbench) {
        if (classicHeader) classicHeader.style.display = "none";
        if (primaryNavRow) primaryNavRow.style.display = "none";
        if (classicFooter) classicFooter.style.display = "none";
        if (wbPanelHeader) wbPanelHeader.style.display = "flex";
        if (wbPanelTitle) wbPanelTitle.textContent = PRIMARY_TAB_LABELS[this.activePrimaryTab];
        this.sidebarEl.style.display = this.workbenchSideOpen ? "flex" : "none";
        this.sidebarEl.style.top = `${MENU_BAR_HEIGHT}px`;
        this.sidebarEl.style.height = `calc(100vh - ${MENU_BAR_HEIGHT + STATUS_BAR_HEIGHT}px)`;
        this.sidebarEl.style.left = `${ACTIVITY_BAR_WIDTH}px`;
        this.sidebarEl.style.right = "auto";
        this.sidebarEl.style.width = `${this.workbenchSideWidth}px`;
        this.sidebarEl.style.transform = "translateX(0)";
        this.sidebarEl.style.boxShadow = "none";
        this.sidebarEl.style.borderLeft = "none";
        this.sidebarEl.style.borderRight = `1px solid ${borderColor}`;
        if (resizer) {
          resizer.style.left = "auto";
          resizer.style.right = "-4px";
        }
        return;
      }
      if (classicHeader) classicHeader.style.display = "flex";
      if (primaryNavRow) primaryNavRow.style.display = "flex";
      if (classicFooter) classicFooter.style.display = "flex";
      if (wbPanelHeader) wbPanelHeader.style.display = "none";
      this.sidebarEl.style.display = "flex";
      this.sidebarEl.style.top = `${MENU_BAR_HEIGHT}px`;
      this.sidebarEl.style.height = `calc(100vh - ${MENU_BAR_HEIGHT}px)`;
      this.sidebarEl.style.width = `${this.width}px`;
      this.sidebarEl.style.boxShadow = this.theme === "light" ? "-4px 0 18px rgba(15,23,42,0.12)" : "-4px 0 20px rgba(0,0,0,0.3)";
      if (this.position === "left") {
        this.sidebarEl.style.left = "0";
        this.sidebarEl.style.right = "auto";
        this.sidebarEl.style.borderRight = `1px solid ${borderColor}`;
        this.sidebarEl.style.borderLeft = "none";
        if (resizer) {
          resizer.style.left = "auto";
          resizer.style.right = "-4px";
        }
      } else {
        this.sidebarEl.style.right = "0";
        this.sidebarEl.style.left = "auto";
        this.sidebarEl.style.borderLeft = `1px solid ${borderColor}`;
        this.sidebarEl.style.borderRight = "none";
        if (resizer) {
          resizer.style.right = "auto";
          resizer.style.left = "-4px";
        }
      }
      this.sidebarEl.style.transform = this.isOpen ? "translateX(0)" : this.position === "left" ? "translateX(-150%)" : "translateX(150%)";
      const pinSvg = this.sidebarEl.querySelector("#cronometer-sc-pin-svg");
      if (pinSvg) {
        if (this.isPinned) {
          pinSvg.style.color = "#4caf50";
          pinSvg.style.transform = "rotate(45deg)";
          pinSvg.setAttribute("fill", "rgba(76, 175, 80, 0.2)");
        } else {
          pinSvg.style.color = "#94a3b8";
          pinSvg.style.transform = "none";
          pinSvg.setAttribute("fill", "none");
        }
      }
      const posSvg = this.sidebarEl.querySelector("#cronometer-sc-position-svg");
      if (posSvg) {
        posSvg.innerHTML = this.position === "left" ? '<path d="M5 12h14"/><path d="m13 18 6-6-6-6"/>' : '<path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>';
      }
    }
    renderCalendarPanel() {
      this.deps.calendarPanel.render({
        theme: this.theme,
        pinnedConfig: {
          mode: this.calendarPinnedMode,
          yearOffset: this.calendarPinnedYearOffset,
          fixedMonth: this.calendarPinnedFixedMonth,
          fixedYear: this.calendarPinnedFixedYear
        }
      });
    }
    switchPrimaryTab(tabId, persist = true) {
      this.activePrimaryTab = tabId;
      if (persist) {
        void this.deps.storage.set({ sc_active_tab: tabId });
      }
      if (tabId === "spreadsheet") {
        const secNav2 = this.sidebarEl?.querySelector("#cronometer-sc-secondary-nav");
        if (secNav2) secNav2.style.display = "flex";
        this.switchSecondaryTab(this.activeSecondaryTab);
        this.updatePinnedUI();
        return;
      }
      if (!this.sidebarEl) return;
      const secNav = this.sidebarEl.querySelector("#cronometer-sc-secondary-nav");
      if (secNav) secNav.style.display = "none";
      const paneIds = ["log", "manage", "calendar", "mappings", "drinks", "endings", "summary", "water"];
      for (const id of paneIds) {
        const pane = this.sidebarEl.querySelector(`#cronometer-sc-tab-${id}`);
        if (pane) pane.style.display = id === tabId ? "flex" : "none";
      }
      if (tabId === "log") {
        this.schedule(
          () => this.sidebarEl?.querySelector("#cronometer-sc-input")?.focus(),
          10
        );
      } else if (tabId === "manage") {
        this.schedule(
          () => this.sidebarEl?.querySelector("#cronometer-sc-form-code")?.focus(),
          10
        );
      }
      const mainTabs = ["log", "manage", "spreadsheet", "calendar"];
      for (const t of mainTabs) {
        const btn = this.sidebarEl.querySelector(`#cronometer-sc-tabbtn-${t}`);
        if (!btn) continue;
        if (t === tabId) {
          btn.style.color = "#4caf50";
          btn.style.borderBottom = "2px solid #4caf50";
          btn.style.fontWeight = "600";
        } else {
          btn.style.color = "#94a3b8";
          btn.style.borderBottom = "2px solid transparent";
          btn.style.fontWeight = "500";
        }
      }
      this.updatePinnedUI();
    }
    switchSecondaryTab(tabId) {
      this.activeSecondaryTab = tabId;
      this.activePrimaryTab = "spreadsheet";
      if (!this.sidebarEl) return;
      const secNav = this.sidebarEl.querySelector("#cronometer-sc-secondary-nav");
      if (secNav) secNav.style.display = "flex";
      const paneIds = ["log", "manage", "calendar", "mappings", "drinks", "endings", "summary", "water"];
      for (const id of paneIds) {
        const pane = this.sidebarEl.querySelector(`#cronometer-sc-tab-${id}`);
        if (pane) pane.style.display = id === tabId ? "flex" : "none";
      }
      if (tabId === "mappings") {
        this.schedule(
          () => this.sidebarEl?.querySelector("#cronometer-sc-mapping-source")?.focus(),
          10
        );
      } else if (tabId === "drinks") {
        this.schedule(
          () => this.sidebarEl?.querySelector("#cronometer-sc-drink-name")?.focus(),
          10
        );
      } else if (tabId === "endings") {
        this.schedule(
          () => this.sidebarEl?.querySelector("#cronometer-sc-ending-name")?.focus(),
          10
        );
      }
      const mainTabs = ["log", "manage", "spreadsheet", "calendar"];
      for (const t of mainTabs) {
        const btn = this.sidebarEl.querySelector(`#cronometer-sc-tabbtn-${t}`);
        if (!btn) continue;
        if (t === "spreadsheet") {
          btn.style.color = "#4caf50";
          btn.style.borderBottom = "2px solid #4caf50";
          btn.style.fontWeight = "600";
        } else {
          btn.style.color = "#94a3b8";
          btn.style.borderBottom = "2px solid transparent";
          btn.style.fontWeight = "500";
        }
      }
      const secTabs = ["mappings", "drinks", "endings", "water", "summary"];
      for (const t of secTabs) {
        const btn = this.sidebarEl.querySelector(`#cronometer-sc-tabbtn-${t}`);
        if (!btn) continue;
        if (t === tabId) {
          btn.style.color = "#22d3ee";
          btn.style.borderBottom = "2px solid #22d3ee";
        } else {
          btn.style.color = "#64748b";
          btn.style.borderBottom = "2px solid transparent";
        }
      }
    }
    renderAllViews() {
      this.renderPreferencesView();
      if (!this.sidebarEl) return;
      this.renderGlossary();
      this.renderManageList();
      this.renderMappings();
      this.renderDrinks();
      this.renderEndings();
    }
    renderGlossary() {
      const container = this.sidebarEl?.querySelector("#cronometer-sc-list");
      const headingEl = this.sidebarEl?.querySelector("#cronometer-sc-list-heading") ?? null;
      const input = this.sidebarEl?.querySelector("#cronometer-sc-input");
      if (!container) return;
      renderGlossaryList({
        container,
        headingEl,
        shortcodes: this.shortcodes,
        inputVal: input?.value ?? "",
        onRunCode: (code) => {
          void this.runSingleCode(code);
        }
      });
    }
    renderManageList() {
      const container = this.sidebarEl?.querySelector("#cronometer-sc-manage-list");
      if (!container) return;
      const codeFilter = this.sidebarEl?.querySelector("#cronometer-sc-form-code")?.value ?? "";
      const nameFilter = this.sidebarEl?.querySelector("#cronometer-sc-form-name")?.value ?? "";
      renderManageShortcodesList({
        container,
        shortcodes: this.shortcodes,
        codeFilter,
        nameFilter,
        editingKey: this.editingShortcodeKey,
        pendingDeleteKey: this.pendingDeleteShortcode,
        onEdit: (key) => {
          this.pendingDeleteShortcode = null;
          this.startEditShortcode(key);
        },
        onRequestDelete: (key) => {
          this.pendingDeleteShortcode = key;
          this.renderManageList();
        },
        onConfirmDelete: (key) => {
          delete this.shortcodes[key];
          this.pendingDeleteShortcode = null;
          if (this.editingShortcodeKey === key) this.resetShortcodeForm();
          void this.deps.storage.set({ shortcodes: this.shortcodes });
          this.renderAllViews();
        }
      });
    }
    renderMappings() {
      const container = this.sidebarEl?.querySelector("#cronometer-sc-mapping-list");
      if (!container) return;
      const sourceFilter = this.sidebarEl?.querySelector("#cronometer-sc-mapping-source")?.value ?? "";
      renderMappingsList({
        container,
        mappings: this.mappings,
        sourceFilter,
        editingKey: this.editingMappingKey,
        pendingDeleteKey: this.pendingDeleteMapping,
        onEdit: (key) => {
          this.pendingDeleteMapping = null;
          this.startEditMapping(key);
        },
        onRequestDelete: (key) => {
          this.pendingDeleteMapping = key;
          this.renderMappings();
        },
        onConfirmDelete: (key) => {
          delete this.mappings[key];
          this.pendingDeleteMapping = null;
          if (this.editingMappingKey === key) this.resetMappingForm();
          void this.deps.storage.set({ mappings: this.mappings });
          this.renderAllViews();
        }
      });
    }
    renderDrinks() {
      const container = this.sidebarEl?.querySelector("#cronometer-sc-drink-list");
      if (!container) return;
      const filterVal = this.sidebarEl?.querySelector("#cronometer-sc-drink-name")?.value.trim() ?? "";
      renderSimpleStringList({
        container,
        items: this.drinks,
        filterVal,
        emptyText: "No drinks matched.",
        editingValue: this.editingDrinkVal,
        pendingDeleteValue: this.pendingDeleteDrink,
        onEdit: (val) => {
          this.pendingDeleteDrink = null;
          this.startEditDrink(val);
        },
        onRequestDelete: (val) => {
          this.pendingDeleteDrink = val;
          this.renderDrinks();
        },
        onConfirmDelete: (val) => {
          this.drinks = this.drinks.filter((d) => d !== val);
          this.pendingDeleteDrink = null;
          if (this.editingDrinkVal === val) this.resetDrinkForm();
          void this.deps.storage.set({ drinks: this.drinks });
          this.renderAllViews();
        }
      });
    }
    renderEndings() {
      const container = this.sidebarEl?.querySelector("#cronometer-sc-ending-list");
      if (!container) return;
      const filterVal = this.sidebarEl?.querySelector("#cronometer-sc-ending-name")?.value ?? "";
      renderSimpleStringList({
        container,
        items: this.endings,
        filterVal,
        emptyText: "No endings matched.",
        monospacePill: true,
        editingValue: this.editingEndingVal,
        pendingDeleteValue: this.pendingDeleteEnding,
        onEdit: (val) => {
          this.pendingDeleteEnding = null;
          this.startEditEnding(val);
        },
        onRequestDelete: (val) => {
          this.pendingDeleteEnding = val;
          this.renderEndings();
        },
        onConfirmDelete: (val) => {
          this.endings = this.endings.filter((e) => e !== val);
          this.pendingDeleteEnding = null;
          if (this.editingEndingVal === val) this.resetEndingForm();
          void this.deps.storage.set({ endings: this.endings });
          this.renderAllViews();
        }
      });
    }
    async maybeSoftRefreshAfterDirect() {
      if (!this.directAutoRefresh) return;
      await this.deps.directClient.triggerDateBounceRefresh();
    }
    async executeCommandInput() {
      const input = this.sidebarEl?.querySelector("#cronometer-sc-input");
      if (!input || !input.value.trim()) return;
      const { commands, errors } = parseShortcodeCommands(input.value, this.shortcodes);
      for (const err of errors) {
        this.showToast(err, "error");
      }
      if (commands.length === 0) return;
      input.value = "";
      this.renderGlossary();
      this.showToast(`Processing ${commands.length} commands...`, "info");
      let anyDirectLogged = false;
      for (let i = 0; i < commands.length; i++) {
        const cmd = commands[i];
        const usedDirect = await this.runAutomation(cmd.data, cmd.quantity, i);
        if (usedDirect) anyDirectLogged = true;
      }
      if (anyDirectLogged) {
        await this.maybeSoftRefreshAfterDirect();
      }
    }
    async runSingleCode(code) {
      const sc = this.shortcodes[code];
      if (!sc) return;
      const qty = sc.defaultQuantity ?? sc.baseQuantity ?? 1;
      this.showToast(`Logging ${code}...`, "info");
      const usedDirect = await this.runAutomation(sc, qty, 0);
      if (usedDirect) {
        await this.maybeSoftRefreshAfterDirect();
      }
    }
    async runAutomation(foodData, quantity, orderOffset = 0) {
      const banner = this.sidebarEl?.querySelector("#cronometer-sc-active-automation");
      const titleEl = this.sidebarEl?.querySelector("#cronometer-sc-active-title");
      const stepEl = this.sidebarEl?.querySelector("#cronometer-sc-step");
      if (this.directMode) {
        if (titleEl) titleEl.textContent = "\u26A1 Direct API Active";
        if (banner) banner.style.display = "block";
        try {
          const result = await this.deps.directClient.logFoodItem(
            foodData,
            quantity,
            {
              onStep: (text) => {
                if (stepEl) stepEl.textContent = text;
              }
            },
            orderOffset
          );
          this.showToast(`Logged (Direct): ${result.quantity} ${foodData.unit} ${result.foodName}`, "success");
          if (banner) banner.style.display = "none";
          this.sidebarEl?.querySelector("#cronometer-sc-input")?.focus();
          return true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("[CronometerSidebar] Direct API failed, falling back to UI automation:", err);
          this.showToast(`Direct failed (${msg}). Falling back to UI input...`, "warning");
        }
      }
      if (titleEl) titleEl.textContent = "\u2699\uFE0F Auto Input Active";
      await this.deps.automator.logFoodItem(foodData, quantity, {
        onActiveChange: (active) => {
          if (banner) banner.style.display = active ? "block" : "none";
        },
        onStep: (text) => {
          if (stepEl) stepEl.textContent = text;
        },
        onNotify: (msg, tone) => this.showToast(msg, tone),
        onCompleteFocus: () => {
          this.sidebarEl?.querySelector("#cronometer-sc-input")?.focus();
        }
      });
      return false;
    }
    // --- Manage Shortcodes Form & Lookahead ---
    setShortcodeEditChrome(isEditing) {
      if (!this.sidebarEl) return;
      const header = this.sidebarEl.querySelector("#cronometer-sc-form-header");
      const badge = this.sidebarEl.querySelector("#cronometer-sc-form-badge");
      const saveBtn = this.sidebarEl.querySelector("#cronometer-sc-form-save");
      const cancelBtn = this.sidebarEl.querySelector("#cronometer-sc-form-cancel");
      if (header) header.textContent = isEditing ? "Edit Shortcode" : "Add New Shortcode";
      if (badge) badge.style.display = isEditing ? "inline-block" : "none";
      if (saveBtn) saveBtn.textContent = isEditing ? "Save Changes" : "Create Shortcode";
      if (cancelBtn) cancelBtn.style.display = isEditing ? "block" : "none";
    }
    startEditShortcode(key) {
      const data = this.shortcodes[key];
      if (!data || !this.sidebarEl) return;
      this.editingShortcodeKey = key;
      const codeIn = this.sidebarEl.querySelector("#cronometer-sc-form-code");
      const nameIn = this.sidebarEl.querySelector("#cronometer-sc-form-name");
      const qtyIn = this.sidebarEl.querySelector("#cronometer-sc-form-qty");
      const unitIn = this.sidebarEl.querySelector("#cronometer-sc-form-unit");
      const errEl = this.sidebarEl.querySelector("#cronometer-sc-form-code-error");
      if (codeIn) codeIn.value = key;
      if (nameIn) nameIn.value = data.foodName;
      if (qtyIn) qtyIn.value = String(data.defaultQuantity ?? data.baseQuantity ?? 1);
      if (unitIn) unitIn.value = data.unit;
      if (errEl) errEl.style.display = "none";
      this.setShortcodeEditChrome(true);
      codeIn?.focus();
      this.renderManageList();
    }
    resetShortcodeForm() {
      this.editingShortcodeKey = null;
      if (!this.sidebarEl) return;
      const codeIn = this.sidebarEl.querySelector("#cronometer-sc-form-code");
      const nameIn = this.sidebarEl.querySelector("#cronometer-sc-form-name");
      const qtyIn = this.sidebarEl.querySelector("#cronometer-sc-form-qty");
      const unitIn = this.sidebarEl.querySelector("#cronometer-sc-form-unit");
      const errEl = this.sidebarEl.querySelector("#cronometer-sc-form-code-error");
      if (codeIn) codeIn.value = "";
      if (nameIn) nameIn.value = "";
      if (qtyIn) qtyIn.value = "1";
      if (unitIn) unitIn.value = "g";
      if (errEl) errEl.style.display = "none";
      this.setShortcodeEditChrome(false);
      this.renderManageList();
    }
    updateShortcodeLookahead() {
      if (!this.sidebarEl) return;
      const codeInput = this.sidebarEl.querySelector("#cronometer-sc-form-code");
      const errorEl = this.sidebarEl.querySelector("#cronometer-sc-form-code-error");
      if (!codeInput) return;
      const val = codeInput.value.trim().toLowerCase();
      if (errorEl) {
        errorEl.style.display = val && !/^[a-z]+$/.test(val) ? "block" : "none";
      }
      if (!val) {
        if (this.editingShortcodeKey) {
          this.resetShortcodeForm();
        } else {
          this.renderManageList();
        }
        return;
      }
      const matched = this.shortcodes[val];
      if (matched) {
        if (this.editingShortcodeKey !== val) {
          this.editingShortcodeKey = val;
          const nameIn = this.sidebarEl.querySelector("#cronometer-sc-form-name");
          const qtyIn = this.sidebarEl.querySelector("#cronometer-sc-form-qty");
          const unitIn = this.sidebarEl.querySelector("#cronometer-sc-form-unit");
          if (nameIn) nameIn.value = matched.foodName;
          if (qtyIn) qtyIn.value = String(matched.defaultQuantity ?? matched.baseQuantity ?? 1);
          if (unitIn) unitIn.value = matched.unit;
          this.setShortcodeEditChrome(true);
        }
      } else if (this.editingShortcodeKey) {
        this.editingShortcodeKey = null;
        this.setShortcodeEditChrome(false);
      }
      this.renderManageList();
    }
    async submitShortcodeForm() {
      if (!this.sidebarEl) return;
      const rawKey = this.sidebarEl.querySelector("#cronometer-sc-form-code")?.value.trim().toLowerCase() ?? "";
      const foodName = this.sidebarEl.querySelector("#cronometer-sc-form-name")?.value.trim() ?? "";
      const qtyRaw = this.sidebarEl.querySelector("#cronometer-sc-form-qty")?.value ?? "1";
      const unit = this.sidebarEl.querySelector("#cronometer-sc-form-unit")?.value.trim() || "g";
      if (!rawKey || !foodName) {
        this.showToast("Please provide both a code trigger and a food name query.", "error");
        return;
      }
      if (!/^[a-z]+$/.test(rawKey)) {
        const errorEl = this.sidebarEl.querySelector("#cronometer-sc-form-code-error");
        if (errorEl) errorEl.style.display = "block";
        return;
      }
      const parsedQty = Number.parseFloat(qtyRaw);
      const defaultQuantity = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
      if (this.editingShortcodeKey && this.editingShortcodeKey !== rawKey) {
        delete this.shortcodes[this.editingShortcodeKey];
      }
      this.shortcodes[rawKey] = {
        foodName,
        baseQuantity: defaultQuantity,
        defaultQuantity,
        unit
      };
      await this.deps.storage.set({ shortcodes: this.shortcodes });
      this.resetShortcodeForm();
      this.showToast("Shortcut saved!", "success");
      this.renderAllViews();
    }
    // --- Mappings Form & Lookahead ---
    setMappingEditChrome(isEditing) {
      if (!this.sidebarEl) return;
      const header = this.sidebarEl.querySelector("#cronometer-sc-mapping-header");
      const badge = this.sidebarEl.querySelector("#cronometer-sc-mapping-badge");
      const saveBtn = this.sidebarEl.querySelector("#cronometer-sc-mapping-save");
      const cancelBtn = this.sidebarEl.querySelector("#cronometer-sc-mapping-cancel");
      if (header) header.textContent = isEditing ? "Edit Mapping" : "Add New Mapping";
      if (badge) badge.style.display = isEditing ? "inline-block" : "none";
      if (saveBtn) saveBtn.textContent = isEditing ? "Save Changes" : "Create Mapping";
      if (cancelBtn) cancelBtn.style.display = isEditing ? "block" : "none";
    }
    startEditMapping(key) {
      if (!this.sidebarEl) return;
      this.editingMappingKey = key;
      const srcIn = this.sidebarEl.querySelector("#cronometer-sc-mapping-source");
      const dstIn = this.sidebarEl.querySelector("#cronometer-sc-mapping-target");
      if (srcIn) srcIn.value = key;
      if (dstIn) dstIn.value = this.mappings[key] || "";
      this.setMappingEditChrome(true);
      srcIn?.focus();
      this.renderMappings();
    }
    resetMappingForm() {
      this.editingMappingKey = null;
      if (!this.sidebarEl) return;
      const srcIn = this.sidebarEl.querySelector("#cronometer-sc-mapping-source");
      const dstIn = this.sidebarEl.querySelector("#cronometer-sc-mapping-target");
      if (srcIn) srcIn.value = "";
      if (dstIn) dstIn.value = "";
      this.setMappingEditChrome(false);
      this.renderMappings();
    }
    updateMappingLookahead() {
      if (!this.sidebarEl) return;
      const sourceInput = this.sidebarEl.querySelector(
        "#cronometer-sc-mapping-source"
      );
      if (!sourceInput) return;
      const val = sourceInput.value.trim().toLowerCase();
      if (!val) {
        if (this.editingMappingKey) {
          this.resetMappingForm();
        } else {
          this.renderMappings();
        }
        return;
      }
      const matchedKey = Object.keys(this.mappings).find((k) => k.toLowerCase() === val);
      if (matchedKey) {
        if (!this.editingMappingKey || this.editingMappingKey.toLowerCase() !== val) {
          this.editingMappingKey = matchedKey;
          const dstIn = this.sidebarEl.querySelector(
            "#cronometer-sc-mapping-target"
          );
          if (dstIn) dstIn.value = this.mappings[matchedKey];
          this.setMappingEditChrome(true);
        }
      } else if (this.editingMappingKey) {
        this.editingMappingKey = null;
        this.setMappingEditChrome(false);
      }
      this.renderMappings();
    }
    async submitMappingForm() {
      if (!this.sidebarEl) return;
      const rawSource = this.sidebarEl.querySelector("#cronometer-sc-mapping-source")?.value.trim() ?? "";
      const targetName = this.sidebarEl.querySelector("#cronometer-sc-mapping-target")?.value.trim() ?? "";
      if (!rawSource || !targetName) {
        this.showToast("Please provide both a source and a target mapping name.", "error");
        return;
      }
      if (this.editingMappingKey && this.editingMappingKey.toLowerCase() !== rawSource.toLowerCase()) {
        delete this.mappings[this.editingMappingKey];
      }
      this.mappings[rawSource] = targetName;
      await this.deps.storage.set({ mappings: this.mappings });
      this.resetMappingForm();
      this.showToast("Mapping saved!", "success");
      this.renderAllViews();
    }
    // --- Drinks Form & Lookahead ---
    setDrinkEditChrome(isEditing) {
      if (!this.sidebarEl) return;
      const header = this.sidebarEl.querySelector("#cronometer-sc-drink-header");
      const badge = this.sidebarEl.querySelector("#cronometer-sc-drink-badge");
      const saveBtn = this.sidebarEl.querySelector("#cronometer-sc-drink-save");
      const cancelBtn = this.sidebarEl.querySelector("#cronometer-sc-drink-cancel");
      if (header) header.textContent = isEditing ? "Edit Excluded Drink" : "Add New Drink Filter";
      if (badge) badge.style.display = isEditing ? "inline-block" : "none";
      if (saveBtn) saveBtn.textContent = isEditing ? "Save Changes" : "Add Drink";
      if (cancelBtn) cancelBtn.style.display = isEditing ? "block" : "none";
    }
    startEditDrink(val) {
      if (!this.sidebarEl) return;
      this.editingDrinkVal = val;
      const inp = this.sidebarEl.querySelector("#cronometer-sc-drink-name");
      if (inp) inp.value = val;
      this.setDrinkEditChrome(true);
      this.renderDrinks();
    }
    resetDrinkForm() {
      this.editingDrinkVal = null;
      if (!this.sidebarEl) return;
      const inp = this.sidebarEl.querySelector("#cronometer-sc-drink-name");
      if (inp) inp.value = "";
      this.setDrinkEditChrome(false);
      this.renderDrinks();
    }
    updateDrinkLookahead() {
      if (!this.sidebarEl) return;
      const inp = this.sidebarEl.querySelector("#cronometer-sc-drink-name");
      if (!inp) return;
      const val = inp.value.trim().toLowerCase();
      if (!val) {
        if (this.editingDrinkVal) {
          this.resetDrinkForm();
        } else {
          this.renderDrinks();
        }
        return;
      }
      const matched = this.drinks.find((d) => d.toLowerCase() === val);
      if (matched) {
        if (!this.editingDrinkVal || this.editingDrinkVal.toLowerCase() !== val) {
          this.editingDrinkVal = matched;
          this.setDrinkEditChrome(true);
        }
      } else if (this.editingDrinkVal) {
        this.editingDrinkVal = null;
        this.setDrinkEditChrome(false);
      }
      this.renderDrinks();
    }
    async submitDrinkForm() {
      const drinkName = this.sidebarEl?.querySelector("#cronometer-sc-drink-name")?.value.trim() ?? "";
      if (!drinkName) {
        this.showToast("Please provide a drink name to exclude.", "error");
        return;
      }
      if (this.editingDrinkVal && this.editingDrinkVal !== drinkName) {
        this.drinks = this.drinks.filter((d) => d !== this.editingDrinkVal);
      } else if (!this.editingDrinkVal && this.drinks.includes(drinkName)) {
        this.showToast(`The drink '${drinkName}' is already excluded.`, "warning");
        return;
      }
      if (!this.drinks.includes(drinkName)) this.drinks.push(drinkName);
      await this.deps.storage.set({ drinks: this.drinks });
      this.resetDrinkForm();
      this.showToast("Drink excluded!", "success");
      this.renderAllViews();
    }
    // --- Trim Endings Form & Lookahead (deliberately preserves leading/trailing spaces) ---
    setEndingEditChrome(isEditing) {
      if (!this.sidebarEl) return;
      const header = this.sidebarEl.querySelector("#cronometer-sc-ending-header");
      const badge = this.sidebarEl.querySelector("#cronometer-sc-ending-badge");
      const saveBtn = this.sidebarEl.querySelector("#cronometer-sc-ending-save");
      const cancelBtn = this.sidebarEl.querySelector("#cronometer-sc-ending-cancel");
      if (header) header.textContent = isEditing ? "Edit Trim Ending" : "Add Endings To Trim";
      if (badge) badge.style.display = isEditing ? "inline-block" : "none";
      if (saveBtn) saveBtn.textContent = isEditing ? "Save Changes" : "Add Ending";
      if (cancelBtn) cancelBtn.style.display = isEditing ? "block" : "none";
    }
    startEditEnding(val) {
      if (!this.sidebarEl) return;
      this.editingEndingVal = val;
      const inp = this.sidebarEl.querySelector("#cronometer-sc-ending-name");
      if (inp) inp.value = val;
      this.setEndingEditChrome(true);
      this.renderEndings();
    }
    resetEndingForm() {
      this.editingEndingVal = null;
      if (!this.sidebarEl) return;
      const inp = this.sidebarEl.querySelector("#cronometer-sc-ending-name");
      if (inp) inp.value = "";
      this.setEndingEditChrome(false);
      this.renderEndings();
    }
    updateEndingLookahead() {
      if (!this.sidebarEl) return;
      const inp = this.sidebarEl.querySelector("#cronometer-sc-ending-name");
      if (!inp) return;
      const val = inp.value.toLowerCase();
      if (!val) {
        if (this.editingEndingVal) {
          this.resetEndingForm();
        } else {
          this.renderEndings();
        }
        return;
      }
      const matched = this.endings.find((e) => e.toLowerCase() === val);
      if (matched) {
        if (!this.editingEndingVal || this.editingEndingVal.toLowerCase() !== val) {
          this.editingEndingVal = matched;
          this.setEndingEditChrome(true);
        }
      } else if (this.editingEndingVal) {
        this.editingEndingVal = null;
        this.setEndingEditChrome(false);
      }
      this.renderEndings();
    }
    async submitEndingForm() {
      const endingName = this.sidebarEl?.querySelector("#cronometer-sc-ending-name")?.value ?? "";
      if (!endingName) {
        this.showToast("Please provide an ending string to trim.", "error");
        return;
      }
      if (this.editingEndingVal && this.editingEndingVal !== endingName) {
        this.endings = this.endings.filter((e) => e !== this.editingEndingVal);
      } else if (!this.editingEndingVal && this.endings.includes(endingName)) {
        this.showToast(`The ending '${endingName}' is already registered.`, "warning");
        return;
      }
      if (!this.endings.includes(endingName)) this.endings.push(endingName);
      await this.deps.storage.set({ endings: this.endings });
      this.resetEndingForm();
      this.showToast("Ending registered!", "success");
      this.renderAllViews();
    }
    // --- Summary Folder, Format & Diary Export ---
    async persistSummaryFolder(handle, customPath) {
      if (handle) {
        this.summaryFolderHandle = handle;
        this.summaryFolderName = handle.name;
      }
      if (customPath !== void 0) {
        this.summaryFolderPath = sanitizeSummaryPath(customPath);
      } else if (!this.summaryFolderPath && handle) {
        this.summaryFolderPath = handle.name;
      } else {
        this.summaryFolderPath = sanitizeSummaryPath(this.summaryFolderPath);
      }
      await Promise.all([
        handle ? this.deps.folderStore.saveHandle(SUMMARY_FOLDER_KEY, handle) : Promise.resolve(),
        this.deps.folderStore.saveLegacySummaryFolder(handle, this.summaryFolderPath),
        this.deps.storage.set({
          summary_folder_name: this.summaryFolderName,
          summary_folder_path: this.summaryFolderPath
        })
      ]);
      this.updateSummaryFolderUI();
    }
    async pickSummaryFolder() {
      try {
        const handle = await this.deps.folderStore.pickAndSaveFolder(SUMMARY_FOLDER_KEY, "readwrite");
        await this.persistSummaryFolder(handle);
        this.showToast(`Folder selected: ${handle.name}`, "success");
        return handle;
      } catch (err) {
        if (err?.name !== "AbortError") {
          this.showToast(err instanceof Error ? err.message : "Failed to select folder.", "error");
        }
        return null;
      }
    }
    toggleFolderLabelEditor(show) {
      const editor = this.sidebarEl?.querySelector("#cronometer-sc-summary-path-editor");
      const input = this.sidebarEl?.querySelector(
        "#cronometer-sc-summary-path-input"
      );
      if (!editor || !input) return;
      editor.style.display = show ? "flex" : "none";
      if (show) {
        input.value = this.summaryFolderPath || this.summaryFolderName || "";
        input.focus();
        input.select();
      }
    }
    async saveCustomFolderLabel() {
      const input = this.sidebarEl?.querySelector(
        "#cronometer-sc-summary-path-input"
      );
      const trimmed = input?.value.trim() ?? "";
      if (trimmed) {
        await this.persistSummaryFolder(this.summaryFolderHandle, trimmed);
        this.showToast("Folder path updated!", "success");
      }
      this.toggleFolderLabelEditor(false);
    }
    updateSummaryFolderUI() {
      const nameEl = this.sidebarEl?.querySelector("#cronometer-sc-summary-folder-name");
      if (!nameEl) return;
      const displayStr = sanitizeSummaryPath(this.summaryFolderPath) || sanitizeSummaryPath(this.summaryFolderName);
      if (displayStr) {
        nameEl.textContent = displayStr;
        nameEl.style.color = "#38bdf8";
      } else {
        nameEl.textContent = "No folder selected";
        nameEl.style.color = "#94a3b8";
      }
    }
    setDetailFormat(format) {
      this.detailFormat = format;
      void this.deps.storage.set({ detail_format: format });
      this.updateDetailFormatUI();
    }
    updateDetailFormatUI() {
      const htmlBtn = this.sidebarEl?.querySelector("#cronometer-sc-fmt-html");
      const pdfBtn = this.sidebarEl?.querySelector("#cronometer-sc-fmt-pdf");
      if (!htmlBtn || !pdfBtn) return;
      if (this.detailFormat === "pdf") {
        pdfBtn.style.backgroundColor = "#3b82f6";
        pdfBtn.style.color = "#ffffff";
        htmlBtn.style.backgroundColor = "transparent";
        htmlBtn.style.color = "#94a3b8";
      } else {
        htmlBtn.style.backgroundColor = "#3b82f6";
        htmlBtn.style.color = "#ffffff";
        pdfBtn.style.backgroundColor = "transparent";
        pdfBtn.style.color = "#94a3b8";
      }
    }
    async runDiarySummary(writeToFile) {
      const rows = scrapeDiaryRows(FULL_DIARY_SELECTOR, this.mappings, this.endings);
      if (rows.length === 0) {
        this.showToast(
          "No diary entries found. Please ensure you are on the Cronometer diary page.",
          "warning"
        );
        return;
      }
      const summary = buildDiarySummary(rows, this.drinks, scrapeMacroTargets());
      const container = this.sidebarEl?.querySelector(
        "#cronometer-sc-summary-result-container"
      );
      const textarea = this.sidebarEl?.querySelector(
        "#cronometer-sc-summary-textarea"
      );
      if (container && textarea) {
        container.style.display = "flex";
        textarea.value = summary.text;
      }
      await this.writeClipboardText(summary.text, textarea ?? void 0);
      this.showToast("Summary generated and copied to clipboard!", "success", 1e3);
      if (!writeToFile) return;
      try {
        const handle = await this.deps.folderStore.ensureWritableHandle(
          SUMMARY_FOLDER_KEY,
          this.summaryFolderHandle
        );
        await this.persistSummaryFolder(handle);
        const dateStr = getCronometerPageDateStr();
        const written = await this.deps.detailExporter.writeSummaryFiles({
          summaryText: summary.text,
          dateStr,
          handle,
          detailFormat: this.detailFormat,
          hooks: {
            hideOverlayForCapture: () => {
              if (this.sidebarEl) this.sidebarEl.style.display = "none";
              if (this.toggleBtn) this.toggleBtn.style.display = "none";
              if (this.layoutStyleEl) {
                this.layoutStyleEl.textContent = "html { width: 100% !important; margin-left: 0px !important; margin-right: 0px !important; }";
              }
            },
            restoreOverlayAfterCapture: () => {
              if (this.sidebarEl) this.sidebarEl.style.display = "flex";
              if (this.toggleBtn) this.toggleBtn.style.display = "flex";
              this.updatePinnedUI();
            }
          }
        });
        const msg = written.detailFileName ? `\u2713 Written ${written.summaryFileName} & ${written.detailFileName}!` : `\u2713 Written ${written.summaryFileName}! Opening print dialog...`;
        this.showToast(msg, "success", 2500);
      } catch (err) {
        if (err?.name !== "AbortError") {
          this.showToast(
            `Write error: ${err instanceof Error ? err.message : String(err)}`,
            "error"
          );
        }
      }
    }
    // --- Water Adjustment Workflow ---
    async runWaterSummary() {
      const rows = scrapeDiaryRows(SELECTED_DIARY_SELECTOR, this.mappings, this.endings);
      if (rows.length === 0) {
        this.showToast(
          "No selected diary entries found. Please select rows on the Cronometer diary page.",
          "warning"
        );
        return;
      }
      const summary = buildDiarySummary(rows, this.drinks, scrapeMacroTargets());
      this.lastCalculatedWaterWeight = summary.weightEaten;
      this.updateWaterDifferenceUI();
      const container = this.sidebarEl?.querySelector(
        "#cronometer-sc-water-result-container"
      );
      const textarea = this.sidebarEl?.querySelector(
        "#cronometer-sc-water-textarea"
      );
      if (container && textarea) {
        container.style.display = "flex";
        textarea.value = summary.text;
        await this.writeClipboardText(summary.text, textarea);
        this.showToast("Summary generated and copied to clipboard!", "success", 1e3, "160px");
        this.schedule(() => {
          this.sidebarEl?.querySelector("#cronometer-sc-water-input")?.focus();
        }, 50);
      }
    }
    updateWaterDifferenceUI() {
      const input = this.sidebarEl?.querySelector("#cronometer-sc-water-input");
      const diffEl = this.sidebarEl?.querySelector("#cronometer-sc-water-diff");
      const logBtn = this.sidebarEl?.querySelector("#cronometer-sc-btn-log-water");
      if (!input || !diffEl) return;
      const inputVal = Number.parseFloat(input.value);
      if (!Number.isFinite(inputVal)) {
        diffEl.textContent = "";
        if (logBtn) logBtn.style.display = "none";
        return;
      }
      this.currentWaterDiff = inputVal - this.lastCalculatedWaterWeight;
      const sign = this.currentWaterDiff > 0 ? "+" : "";
      diffEl.textContent = `Difference: ${sign}${this.currentWaterDiff.toFixed(1)} g`;
      if (logBtn) {
        logBtn.style.display = this.currentWaterDiff !== 0 ? "block" : "none";
      }
    }
    async logWaterAdjustment() {
      const isPositive = this.currentWaterDiff > 0;
      const foodName = isPositive ? "positive adjustment" : "negative adjustment";
      const amount = Math.round(Math.abs(this.currentWaterDiff));
      if (amount === 0) {
        this.showToast("Difference rounds to 0g; nothing to log.", "warning");
        return;
      }
      const logBtn = this.sidebarEl?.querySelector("#cronometer-sc-btn-log-water");
      const originalText = logBtn?.textContent || "Log";
      if (logBtn) logBtn.textContent = "Logging...";
      try {
        const usedDirect = await this.runAutomation({ foodName, unit: "g" }, amount);
        if (usedDirect) {
          await this.maybeSoftRefreshAfterDirect();
        }
        this.showToast(`Logged ${foodName}!`, "success");
      } catch {
        this.showToast("Failed to log", "error");
      } finally {
        if (logBtn) logBtn.textContent = originalText;
      }
    }
    async writeClipboardText(text, fallbackTextarea) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        if (fallbackTextarea) {
          fallbackTextarea.select();
          document.execCommand("copy");
        }
      }
    }
    showToast(message, tone = "info", duration = 4e3, bottomOffset = "80px") {
      if (!shouldDisplayToast(tone, this.onlyShowErrorMessages)) return;
      const toast = document.createElement("div");
      let bg = "#0284c7";
      if (tone === "success") bg = "#16a34a";
      if (tone === "warning" || tone === "error") bg = "#dc2626";
      Object.assign(toast.style, {
        position: "fixed",
        bottom: bottomOffset,
        right: "20px",
        padding: "12px 18px",
        backgroundColor: bg,
        color: "#ffffff",
        borderRadius: "6px",
        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
        zIndex: "1000012",
        fontSize: "13px",
        fontFamily: "'Inter', sans-serif",
        fontWeight: "500",
        transition: "opacity 0.2s ease, transform 0.2s ease"
      });
      toast.textContent = message;
      document.body.appendChild(toast);
      this.schedule(() => {
        toast.style.opacity = "0";
        toast.style.transform = "translateY(10px)";
        this.schedule(() => {
          toast.remove();
        }, 200);
      }, duration);
    }
  };

  // extension-src/cronometer/directApiClient.ts
  var SNIFFER_SOURCE2 = "cronometer-sc-sniffer";
  var EXT_SOURCE2 = "cronometer-sc-ext";
  function resolveTargetGroupAndOrder(rows, context = {}) {
    let detectedGroup = null;
    const countsByGroup = /* @__PURE__ */ new Map();
    let currentGroupIndex = -1;
    for (const row of rows) {
      if (row.isGroupHeader) {
        currentGroupIndex += 1;
        if (row.isSelected) {
          detectedGroup = currentGroupIndex;
        }
      } else {
        if (currentGroupIndex < 0) {
          currentGroupIndex = 0;
        }
        countsByGroup.set(currentGroupIndex, (countsByGroup.get(currentGroupIndex) ?? 0) + 1);
        if (row.isSelected) {
          detectedGroup = currentGroupIndex;
        }
      }
    }
    const group = detectedGroup ?? context.lastGroup ?? 0;
    const domCount = countsByGroup.get(group) ?? 0;
    const priorCount = context.lastGroup === group ? context.lastOrder ?? 0 : 0;
    const order = Math.max(domCount, priorCount) + 1;
    return { group, order };
  }
  function findCronometerDateNavButtons(doc = document) {
    const explicitPrev = doc.querySelector(
      '.diary-date-nav button.diary-date-previous, button.diary-date-previous, .diary-date-previous, button[title*="Previous" i], button[aria-label*="Previous" i], .diary-date-prev, .date-prev, .prev-day'
    );
    const explicitNext = doc.querySelector(
      '.diary-date-nav button.diary-date-next, button.diary-date-next, .diary-date-next, button[title*="Next" i], button[aria-label*="Next" i], .diary-date-next, .date-next, .next-day'
    );
    if (explicitPrev && explicitNext) {
      return { prevBtn: explicitPrev, nextBtn: explicitNext };
    }
    const dateEl = doc.querySelector(
      ".diary-date-btn, [data-test='diary-date'], .date-btn, .diary-date"
    );
    if (!dateEl) return null;
    let container = dateEl.parentElement;
    for (let depth = 0; depth < 3 && container; depth++) {
      const clickables = Array.from(
        container.querySelectorAll('button, a, [role="button"], .gwt-Button')
      ).filter(
        (el) => el !== dateEl && !dateEl.contains(el) && !el.contains(dateEl) && !el.closest(".diary-date-btn-container")
      );
      if (clickables.length >= 2) {
        let prevBtn = null;
        let nextBtn = null;
        for (const el of clickables) {
          const rel = dateEl.compareDocumentPosition(el);
          if (rel & Node.DOCUMENT_POSITION_PRECEDING) {
            prevBtn = el;
          } else if (rel & Node.DOCUMENT_POSITION_FOLLOWING && !nextBtn) {
            nextBtn = el;
          }
        }
        if (prevBtn && nextBtn) {
          return { prevBtn, nextBtn };
        }
      }
      container = container.parentElement;
    }
    return null;
  }
  var CronometerDirectApiClient = class {
    constructor() {
      this.context = {};
      this.profiles = createDefaultApiProfiles();
      this.searchCache = /* @__PURE__ */ new Map();
      this.foodDetailsCache = /* @__PURE__ */ new Map();
      this.disposed = false;
      this.handleWindowMessage = (event) => {
        if (this.disposed) return;
        if (event.source !== window || event.origin !== window.location.origin) return;
        const payload = event.data;
        if (payload?.source === SNIFFER_SOURCE2 && payload.type === "rpc-context" && payload.context && typeof payload.context === "object") {
          this.context = { ...this.context, ...payload.context };
        }
      };
      window.addEventListener("message", this.handleWindowMessage);
      this.requestContextFromSniffer();
    }
    requestContextFromSniffer() {
      try {
        window.postMessage(
          { source: EXT_SOURCE2, type: "request-rpc-context" },
          window.location.origin
        );
      } catch {
      }
    }
    getContext() {
      return { ...this.context };
    }
    setApiProfiles(profiles) {
      this.profiles = profiles;
      this.searchCache.clear();
      this.foodDetailsCache.clear();
    }
    getApiProfiles() {
      return this.profiles;
    }
    hasSessionContext() {
      const permutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
      return Boolean(this.context.userId && this.context.authToken && permutation);
    }
    async logFoodItem(foodData, quantity, callbacks, orderOffset = 0) {
      if (this.disposed) {
        throw new ValidationError("Direct API client has been disposed.");
      }
      if (!this.hasSessionContext()) {
        this.requestContextFromSniffer();
        await new Promise((resolve) => window.setTimeout(resolve, 60));
      }
      const { userId, authToken } = this.context;
      const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
      if (!userId || !authToken || !gwtPermutation) {
        throw new ValidationError(
          "Direct API session context not captured yet. Reload the Cronometer page once or log one item normally."
        );
      }
      const query = foodData.foodName.trim();
      if (!query) {
        throw new ValidationError("Food name query cannot be empty.", "foodName");
      }
      callbacks.onStep(`Direct search: '${query}'...`);
      const hit = await this.findFoodHit(userId, query);
      if (!hit) {
        throw new ValidationError(`No Cronometer food or recipe matched '${query}'.`, "foodName");
      }
      callbacks.onStep(`Resolving unit '${foodData.unit}' for ${hit.name}...`);
      const measureId = await this.resolveMeasureId(hit, foodData.unit);
      if (!measureId) {
        throw new ValidationError(`Could not resolve unit '${foodData.unit}' for '${hit.name}'.`, "unit");
      }
      const { day, month, year } = parseYyyyMmDdParts(getCronometerPageDateStr());
      const now = /* @__PURE__ */ new Date();
      const { group, order } = this.detectTargetGroupAndOrder();
      void orderOffset;
      const addProfile = this.profiles.addServing;
      const rpcUrl = addProfile.rpcUrl || "https://cronometer.com/cronometer/app";
      const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;
      const rpcBody = buildUpdateDiaryPayload({
        authToken,
        userId,
        foodId: hit.id,
        measureId,
        quantity,
        day,
        month,
        year,
        hour: now.getHours(),
        minute: now.getMinutes(),
        second: 0,
        group,
        order,
        moduleBase,
        gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
        addEntryChangeType: this.context.addEntryChangeType || addProfile.addEntryChangeType,
        servingType: this.context.servingType || addProfile.servingType,
        dayType: this.context.dayType || addProfile.dayType,
        timeType: this.context.timeType || addProfile.timeType
      });
      callbacks.onStep(`Sending Direct updateDiary (${quantity} ${foodData.unit})...`);
      const response = await fetch(rpcUrl, {
        method: "POST",
        mode: "cors",
        credentials: "include",
        headers: {
          accept: "*/*",
          "content-type": "text/x-gwt-rpc; charset=UTF-8",
          "x-gwt-module-base": moduleBase,
          "x-gwt-permutation": gwtPermutation
        },
        body: rpcBody
      });
      const responseText = await response.text();
      if (!response.ok || !responseText.startsWith("//OK")) {
        const preview = responseText.slice(0, 140).replace(/\s+/g, " ");
        throw new NetworkError(
          `Cronometer updateDiary failed (${response.status}): ${preview || "Unexpected RPC response"}`,
          rpcUrl,
          response.status
        );
      }
      this.context = {
        ...this.context,
        lastGroup: group,
        lastOrder: order
      };
      callbacks.onStep(`Logged ${quantity} ${foodData.unit} ${hit.name} via Direct API.`);
      return {
        foodName: hit.name,
        foodId: hit.id,
        measureId,
        quantity,
        group,
        order
      };
    }
    /**
     * Fetches `/api/v3/food/{foodId}` and extracts a compact per-100 nutrient profile
     * for persistent IndexedDB caching. Returns null on non-OK responses so a single
     * missing/retired food never breaks the rest of the day's nutrient summary.
     */
    async fetchFoodNutrientProfile(foodId) {
      if (this.disposed || !Number.isInteger(foodId) || foodId <= 0) return null;
      const url = buildFoodDataUrl(this.profiles.foodData, foodId);
      try {
        const response = await fetch(url, {
          method: this.profiles.foodData.method || "GET",
          mode: "cors",
          credentials: "include",
          headers: { accept: "application/json, */*" }
        });
        if (!response.ok) return null;
        const parsed = await response.json();
        return extractFoodNutrientProfile(parsed);
      } catch {
        return null;
      }
    }
    /**
     * Fetches Cronometer's GWT-RPC `getDayInfo` directly for `date` using the passively
     * captured session token and permutation, returning parsed `DayServingRef[]` or null.
     */
    async fetchDayInfoServings(date) {
      if (this.disposed) return null;
      if (!this.hasSessionContext()) {
        this.requestContextFromSniffer();
        await new Promise((resolve) => window.setTimeout(resolve, 60));
      }
      const { userId, authToken } = this.context;
      const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
      if (!userId || !authToken || !gwtPermutation) {
        return null;
      }
      const addProfile = this.profiles.addServing;
      const rpcUrl = addProfile.rpcUrl || "https://cronometer.com/cronometer/app";
      const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;
      try {
        const rpcBody = buildGetDayInfoPayload({
          authToken,
          userId,
          day: date.day,
          month: date.month,
          year: date.year,
          moduleBase,
          gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
          dayType: this.context.dayType || addProfile.dayType
        });
        const response = await fetch(rpcUrl, {
          method: "POST",
          mode: "cors",
          credentials: "include",
          headers: {
            accept: "*/*",
            "content-type": "text/x-gwt-rpc; charset=UTF-8",
            "x-gwt-module-base": moduleBase,
            "x-gwt-permutation": gwtPermutation
          },
          body: rpcBody
        });
        if (!response.ok) return null;
        const responseText = await response.text();
        if (!responseText.startsWith("//OK")) return null;
        const parsed = parseGetDayInfoResponse(responseText);
        return parsed.servings;
      } catch {
        return null;
      }
    }
    async findFoodHit(userId, query) {
      const cacheKey = `${userId}:${query.toLowerCase()}`;
      const cached = this.searchCache.get(cacheKey);
      if (cached) return cached;
      const searchUrl = buildFoodSearchUrl(this.profiles.foodSearch, userId, query);
      const response = await fetch(searchUrl, {
        method: this.profiles.foodSearch.method || "GET",
        mode: "cors",
        credentials: "include",
        headers: { accept: "application/json, */*" }
      });
      if (!response.ok) {
        throw new NetworkError(
          `Food search failed with HTTP ${response.status}.`,
          searchUrl,
          response.status
        );
      }
      const parsed = await response.json();
      if (!Array.isArray(parsed)) {
        throw new ValidationError("Unexpected food search response format.");
      }
      const hits = parsed.filter(
        (item) => Boolean(item && typeof item === "object") && typeof item.id === "number" && typeof item.name === "string"
      );
      const best = selectBestFoodSearchResult(hits, query);
      if (best) {
        this.searchCache.set(cacheKey, best);
      }
      return best;
    }
    async resolveMeasureId(hit, desiredUnit) {
      const details = await this.fetchFoodDetails(hit.id);
      if (details && details.measures.length > 0) {
        return selectBestMeasureId(
          details.measures,
          desiredUnit,
          details.defaultMeasureId ?? hit.measureId
        );
      }
      return hit.measureId && hit.measureId > 0 ? hit.measureId : null;
    }
    async fetchFoodDetails(foodId) {
      const cached = this.foodDetailsCache.get(foodId);
      if (cached) return cached;
      const url = buildFoodDataUrl(this.profiles.foodData, foodId);
      const response = await fetch(url, {
        method: this.profiles.foodData.method || "GET",
        mode: "cors",
        credentials: "include",
        headers: { accept: "application/json, */*" }
      });
      if (!response.ok) {
        return null;
      }
      const parsed = await response.json();
      const measures = Array.isArray(parsed.measures) ? parsed.measures.filter(
        (m) => Boolean(m && typeof m === "object") && typeof m.id === "number" && typeof m.name === "string"
      ) : [];
      const details = {
        defaultMeasureId: typeof parsed.defaultMeasureId === "number" ? parsed.defaultMeasureId : void 0,
        measures
      };
      this.foodDetailsCache.set(foodId, details);
      return details;
    }
    /**
     * Detects the currently selected diary group from Cronometer's DOM when available,
     * using 0-based meal group indexing, and returns the next item order within that group.
     */
    detectTargetGroupAndOrder() {
      const snapshots = [];
      try {
        const rows = Array.from(
          document.querySelectorAll("div.diary-row, tr.diary-row, .crono-table tbody tr")
        );
        for (const row of rows) {
          const isGroupHeader = row.classList.contains("diary-group-header") || row.classList.contains("diary-group-row") || Boolean(row.querySelector(".diary-group-title, .group-header-name"));
          const isSelected = row.classList.contains("select") || row.classList.contains("selected");
          snapshots.push({ isGroupHeader, isSelected });
        }
      } catch {
      }
      return resolveTargetGroupAndOrder(snapshots, this.context);
    }
    /**
     * Triggers a single Previous Day -> Next Day navigation bounce so Cronometer's
     * GWT client reloads the active diary and recalculates all nutrients without a full page reload.
     */
    async triggerDateBounceRefresh(delayMs = 180) {
      if (this.disposed) return false;
      const nav = findCronometerDateNavButtons(document);
      if (!nav) return false;
      const readDateLabel = () => document.querySelector(".diary-date-btn")?.textContent?.trim() ?? "";
      try {
        const initialLabel = readDateLabel();
        nav.prevBtn.click();
        const deadline = Date.now() + Math.max(delayMs, 550);
        while (Date.now() < deadline) {
          if (this.disposed) return false;
          await new Promise((resolve) => window.setTimeout(resolve, 30));
          const currentLabel = readDateLabel();
          if (initialLabel && currentLabel && currentLabel !== initialLabel) {
            await new Promise((resolve) => window.setTimeout(resolve, 60));
            break;
          }
        }
        if (this.disposed) return false;
        const navAfter = findCronometerDateNavButtons(document);
        (navAfter?.nextBtn ?? nav.nextBtn).click();
        return true;
      } catch {
        return false;
      }
    }
    dispose() {
      this.disposed = true;
      window.removeEventListener("message", this.handleWindowMessage);
      this.searchCache.clear();
      this.foodDetailsCache.clear();
    }
  };

  // extension-src/cronometer/daySyncController.ts
  var SNIFFER_SOURCE3 = "cronometer-sc-sniffer";
  var EXT_SOURCE3 = "cronometer-sc-ext";
  var FULL_DIARY_ROW_SELECTOR = "div.diary-row, tr.diary-row, .crono-table tbody tr";
  var DATE_HEADER_SELECTOR = ".diary-date-btn, [data-test='diary-date'], .date-btn, .diary-date";
  var MONTH_NAME_TO_NUMBER = {
    january: 1,
    jan: 1,
    february: 2,
    feb: 2,
    march: 3,
    mar: 3,
    april: 4,
    apr: 4,
    may: 5,
    june: 6,
    jun: 6,
    july: 7,
    jul: 7,
    august: 8,
    aug: 8,
    september: 9,
    sep: 9,
    sept: 9,
    october: 10,
    oct: 10,
    november: 11,
    nov: 11,
    december: 12,
    dec: 12
  };
  function parseCronometerDateToCalendarDate(rawDateText, now = /* @__PURE__ */ new Date()) {
    const trimmed = String(rawDateText || "").trim();
    if (!trimmed) return null;
    const isoDirect = parseIsoDateKey(trimmed);
    if (isoDirect) return isoDirect;
    const lower = trimmed.toLowerCase();
    if (lower === "today" || lower.includes("today")) {
      return fromLocalJsDate(now);
    }
    if (lower === "yesterday" || lower.includes("yesterday")) {
      const d = new Date(now);
      d.setDate(d.getDate() - 1);
      return fromLocalJsDate(d);
    }
    if (lower === "tomorrow" || lower.includes("tomorrow")) {
      const d = new Date(now);
      d.setDate(d.getDate() + 1);
      return fromLocalJsDate(d);
    }
    const match = trimmed.match(/([A-Za-z]+)\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?|(\d{1,2})\s+([A-Za-z]+)\.?(?:,?\s*(\d{4}))?/);
    if (match) {
      const monthToken = (match[1] ?? match[5] ?? "").toLowerCase();
      const dayNum = Number.parseInt(match[2] ?? match[4] ?? "0", 10);
      const explicitYear = match[3] ?? match[6];
      const fallbackYearMatch = trimmed.match(/\b(20\d{2})\b/);
      const yearNum = explicitYear ? Number.parseInt(explicitYear, 10) : fallbackYearMatch ? Number.parseInt(fallbackYearMatch[1], 10) : now.getFullYear();
      const monthNum = MONTH_NAME_TO_NUMBER[monthToken];
      if (monthNum && dayNum >= 1 && dayNum <= 31 && yearNum >= 2e3 && yearNum <= 2199) {
        return { year: yearNum, month: monthNum, day: dayNum };
      }
    }
    return null;
  }
  function parseGwtDatePickerMonthLabel(rawMonthText) {
    const trimmed = String(rawMonthText || "").trim();
    if (!trimmed) return null;
    const isoYm = trimmed.match(/^(\d{4})[-/](\d{1,2})$/);
    if (isoYm) {
      const year2 = Number.parseInt(isoYm[1], 10);
      const month = Number.parseInt(isoYm[2], 10);
      if (month >= 1 && month <= 12) return { year: year2, month };
    }
    const yearMatch = trimmed.match(/\b(20\d{2}|19\d{2})\b/);
    if (!yearMatch) return null;
    const year = Number.parseInt(yearMatch[1], 10);
    const tokens = trimmed.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      const month = MONTH_NAME_TO_NUMBER[token];
      if (month) return { year, month };
    }
    return null;
  }
  function computeMonthNavSteps(current, target) {
    const currentTotal = current.year * 12 + (current.month - 1);
    const targetTotal = target.year * 12 + (target.month - 1);
    const delta = targetTotal - currentTotal;
    let yearClicks = Math.trunc(delta / 12);
    let monthClicks = delta - yearClicks * 12;
    if (monthClicks > 6) {
      yearClicks += 1;
      monthClicks -= 12;
    } else if (monthClicks < -6) {
      yearClicks -= 1;
      monthClicks += 12;
    }
    return { yearClicks, monthClicks };
  }
  function extractEnergyAndUnit(rawEnergyText, fallbackUnit = "kcal") {
    const trimmed = String(rawEnergyText || "").trim();
    const numMatch = trimmed.match(/-?\d+(?:,\d{3})*(?:\.\d+)?/);
    const numeric = numMatch ? Number.parseFloat(numMatch[0].replace(/,/g, "")) : 0;
    const calories = Number.isFinite(numeric) ? numeric : 0;
    const unitMatch = trimmed.match(/\b(kcal|kj|cal|calories)\b/i);
    if (unitMatch) {
      const rawUnit = unitMatch[1].toLowerCase();
      if (rawUnit === "kj") return { calories, calorieType: "kJ" };
      if (rawUnit === "kcal" || rawUnit === "calories") return { calories, calorieType: "kcal" };
      return { calories, calorieType: unitMatch[1] };
    }
    return { calories, calorieType: fallbackUnit || "kcal" };
  }
  function parseGetDayInfoDateFromRpcBody(body) {
    if (typeof body !== "string" || !body.startsWith("7|0|")) return null;
    const parts = body.split("|");
    const strCount = Number.parseInt(parts[2] ?? "", 10);
    if (!Number.isInteger(strCount) || strCount < 4) return null;
    const table = parts.slice(3, 3 + strCount);
    if (table[3] !== "getDayInfo") return null;
    const dayTypeIdx = table.findIndex(
      (entry) => entry.startsWith("com.cronometer.shared.entries.models.Day/")
    );
    if (dayTypeIdx === -1) return null;
    const dayToken = String(dayTypeIdx + 1);
    const data = parts.slice(3 + strCount);
    const paramCount = Number.parseInt(data[4] ?? "", 10);
    const argStart = Number.isInteger(paramCount) && paramCount >= 1 ? 5 + paramCount : 7;
    for (let i = argStart; i + 3 < data.length; i++) {
      if (data[i] !== dayToken) continue;
      const day = Number.parseInt(data[i + 1] ?? "", 10);
      const month = Number.parseInt(data[i + 2] ?? "", 10);
      const year = Number.parseInt(data[i + 3] ?? "", 10);
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 2e3 && year <= 2199) {
        return { year, month, day };
      }
    }
    return null;
  }
  function shouldFinishDomPollEarly(params) {
    if (!params.dateMatchesTarget) return false;
    if (params.currentFoodRowCount > 0 && params.currentFoodSignature !== params.beforeFoodSignature) {
      return true;
    }
    if (params.rpcInFlight) {
      return false;
    }
    const emptyWait = params.cachedEmptyWaitMs ?? 1500;
    return params.msSinceDateMatched >= emptyWait;
  }
  function isExtensionUiElementId(id) {
    return id.startsWith("cronometer-sc-") || id.startsWith("cronometer-wb-");
  }
  function isNodeInsideExtensionUi(node) {
    let current = node;
    while (current) {
      if (current.nodeType === 1) {
        const el = current;
        if (el.id && isExtensionUiElementId(el.id)) {
          return true;
        }
      }
      current = current.parentNode;
    }
    return false;
  }
  function findStableDiaryObserverRoot(doc = document) {
    return doc.querySelector("main#cronometerApp, #cronometerApp, #app, main") ?? doc.body ?? doc.documentElement;
  }
  var GWT_DATE_PICKER_TRAP_SELECTOR = ".gwt-DatePicker, .gwt-PopupPanel, .datePickerDay, .datePickerMonthSelector, .calendar-date-td, .diary-date-btn, .date-btn";
  function isGwtDatePickerFocusTrap(el) {
    if (!el) return false;
    if (typeof el.closest === "function" && el.closest(GWT_DATE_PICKER_TRAP_SELECTOR)) {
      return true;
    }
    const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
    if (tag === "INPUT" && typeof el.getAttribute === "function") {
      if (el.getAttribute("aria-hidden") === "true" || el.getAttribute("tabindex") === "-1") {
        return true;
      }
    }
    return false;
  }
  function normalizeDiaryTime(raw) {
    const cleaned = String(raw || "").trim();
    if (!cleaned || cleaned === "--" || cleaned === "\u2014" || cleaned.toLowerCase() === "unknown") {
      return "";
    }
    return cleaned;
  }
  function detectDefaultEnergyUnit(doc) {
    const headerCells = Array.from(
      doc.querySelectorAll(
        ".crono-table thead th, .diary-header, .diary-energy-header, th.energy"
      )
    );
    for (const cell of headerCells) {
      const txt = (cell.textContent ?? "").trim();
      if (/\bkj\b/i.test(txt)) return "kJ";
      if (/\bkcal\b/i.test(txt)) return "kcal";
    }
    return "kcal";
  }
  function classifyDiaryRow(rowHtml, rowClassName = "") {
    const html = String(rowHtml || "").toLowerCase();
    const cls = String(rowClassName || "").toLowerCase();
    if (html.includes("icon-add-biometric") || html.includes("icon-biometric") || html.includes("biometric")) {
      return "biometric";
    }
    if (html.includes("icon-notes") || html.includes("diary-note") || /\bnote\b/.test(cls)) {
      return "note";
    }
    if (html.includes("icon-exercise") || /\bexercise\b/.test(cls) || html.includes('class="exercise') || html.includes("class='exercise") || html.includes("-kcal")) {
      return "exercise";
    }
    return "food";
  }
  function normalizeCalorieUnitLabel(rawUnit) {
    const trimmed = String(rawUnit || "").trim().toLowerCase();
    if (trimmed === "kj") return "kJ";
    if (trimmed === "kcal" || trimmed === "calories") return "kcal";
    if (trimmed === "cal") return "cal";
    return "";
  }
  function scrapeCronometerDaySnapshot(targetDate, doc = document, syncWarning) {
    const tableRows = doc.querySelectorAll(FULL_DIARY_ROW_SELECTOR);
    const defaultCalorieUnit = detectDefaultEnergyUnit(doc);
    const foods = [];
    const notes = [];
    const seenNotes = /* @__PURE__ */ new Set();
    let currentMeal = "";
    let foodCount = 0;
    let exerciseCount = 0;
    let noteCount = 0;
    let totalWeightGrams = 0;
    let hasGramEquivalentWeight = false;
    let totalCalories = 0;
    let exerciseCalories = 0;
    for (const row of Array.from(tableRows)) {
      const mealTitleEl = row.querySelector(".diary-group-title, .group-header-name");
      if (mealTitleEl?.textContent) {
        currentMeal = mealTitleEl.textContent.trim();
        continue;
      }
      const tds = row.querySelectorAll("td, div.cell");
      if (!tds || tds.length < 5) continue;
      const kind = classifyDiaryRow(row.innerHTML, row.className);
      if (kind === "biometric") {
        continue;
      }
      const nameEl = row.querySelector(".diary-description, .food-name") || tds[2];
      const originalName = (nameEl?.textContent ?? "").trim();
      if (!originalName) continue;
      const timeEl = row.querySelector(".diary-time") || tds[0];
      const time = normalizeDiaryTime(timeEl?.textContent ?? "");
      if (kind === "note") {
        if (!seenNotes.has(originalName)) {
          seenNotes.add(originalName);
          notes.push(originalName);
        }
        noteCount += 1;
        foods.push({
          kind: "note",
          meal: currentMeal,
          time,
          name: originalName,
          weight: null,
          weightType: "",
          calories: null,
          calorieType: ""
        });
        continue;
      }
      const amtEl = row.querySelector(".amount, .diary-amount") || tds[3];
      let weight = Number.parseFloat((amtEl?.textContent ?? "").replace(/,/g, "")) || 0;
      if (weight === 0 && amtEl) {
        const input = amtEl.querySelector("input");
        if (input?.value) {
          weight = Number.parseFloat(input.value.replace(/,/g, "")) || 0;
        }
      }
      const unitEl = row.querySelector(".unit, .diary-unit") || tds[4];
      const weightType = (unitEl?.textContent ?? "").trim();
      const calEl = row.querySelector(".energy, .diary-energy, .calories") || tds[5];
      const calText = (calEl?.textContent ?? "").trim();
      const calUnitCell = row.querySelector(".energy-unit, .diary-energy-unit") || tds[6];
      const explicitUnit = normalizeCalorieUnitLabel(calUnitCell?.textContent ?? "");
      const fallbackUnit = explicitUnit || defaultCalorieUnit;
      const extracted = extractEnergyAndUnit(calText, fallbackUnit);
      if (kind === "exercise") {
        const burnedCalories = extracted.calories === 0 ? 0 : -Math.abs(extracted.calories);
        exerciseCount += 1;
        exerciseCalories += burnedCalories;
        foods.push({
          kind: "exercise",
          meal: currentMeal,
          time,
          name: originalName,
          weight: weight > 0 ? weight : null,
          weightType,
          calories: burnedCalories,
          calorieType: extracted.calorieType
        });
        continue;
      }
      const calories = extracted.calories;
      const isNegativeAdj = originalName.toLowerCase().startsWith("negative adj");
      foodCount += 1;
      totalCalories += isNegativeAdj ? -calories : calories;
      const lowerUnit = weightType.toLowerCase();
      if (lowerUnit === "g" || lowerUnit === "ml" || lowerUnit === "l") {
        const multiplier = lowerUnit === "l" ? 1e3 : 1;
        const delta = weight * multiplier;
        totalWeightGrams += isNegativeAdj ? -delta : delta;
        hasGramEquivalentWeight = true;
      }
      foods.push({
        kind: "food",
        meal: currentMeal,
        time,
        name: originalName,
        weight,
        weightType,
        calories,
        calorieType: extracted.calorieType
      });
    }
    const firstUnitEntry = foods.find((entry) => Boolean(entry.calorieType));
    const macros = scrapeMacroTargets(doc);
    const calorieTargetKcal = scrapeDiaryCalorieTarget(doc);
    return {
      isoDate: toIsoDateKey(targetDate),
      date: { ...targetDate },
      foods,
      notes,
      foodCount,
      exerciseCount,
      noteCount,
      totalWeightGrams,
      hasGramEquivalentWeight,
      totalCalories,
      exerciseCalories,
      netCalories: totalCalories + exerciseCalories,
      calorieType: firstUnitEntry?.calorieType || defaultCalorieUnit,
      calorieTargetKcal,
      macros,
      syncedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
      syncWarning
    };
  }
  function findDayCellInDatePicker(pickerRoot, day) {
    const targetText = String(day);
    const candidates = Array.from(
      pickerRoot.querySelectorAll(".calendar-date-td .datePickerDay, .datePickerDay")
    );
    for (const el of candidates) {
      if (el.classList.contains("datePickerDayIsFiller") || el.classList.contains("datePickerDayIsDisabled")) {
        continue;
      }
      if ((el.textContent ?? "").trim() === targetText) {
        return el;
      }
    }
    return null;
  }
  function triggerGwtClick(el) {
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new MouseEvent("mouseover", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
  }
  function delay(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }
  function isElementRendered(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }
  var CronometerDaySyncController = class {
    constructor() {
      this.disposed = false;
      this.lastDayInfoLoadedAt = 0;
      this.lastDayInfoDate = null;
      this.inFlightDayInfoStartedAt = 0;
      this.inFlightDayInfoDate = null;
      this.dayInfoWaiters = [];
      this.dayInfoListeners = /* @__PURE__ */ new Set();
      this.diaryChangeListeners = /* @__PURE__ */ new Set();
      this.servingsByIsoDate = /* @__PURE__ */ new Map();
      this.diaryObserver = null;
      this.diaryDebounceTimer = null;
      this.lastObservedDiaryState = "";
      this.handleWindowMessage = (event) => {
        if (this.disposed) return;
        if (event.source !== window || event.origin !== window.location.origin) return;
        const data = event.data;
        if (data?.source !== SNIFFER_SOURCE3) return;
        if (data.type === "day-info-started") {
          this.inFlightDayInfoStartedAt = Date.now();
          this.inFlightDayInfoDate = data.requestBody ? parseGetDayInfoDateFromRpcBody(data.requestBody) : null;
          return;
        }
        if (data.type === "day-info-loaded") {
          const requestDate = data.requestBody ? parseGetDayInfoDateFromRpcBody(data.requestBody) : null;
          let resolvedDate = requestDate;
          if (typeof data.responseText === "string" && data.responseText.length > 0) {
            const parsed = parseGetDayInfoResponse(data.responseText);
            if (parsed.date) {
              resolvedDate = parsed.date;
            }
            if (resolvedDate) {
              this.servingsByIsoDate.set(toIsoDateKey(resolvedDate), parsed.servings);
            }
          }
          if (data.replayed) {
            for (const listener of Array.from(this.dayInfoListeners)) {
              try {
                listener(resolvedDate);
              } catch {
              }
            }
            return;
          }
          this.lastDayInfoLoadedAt = Date.now();
          this.lastDayInfoDate = resolvedDate;
          if (!this.inFlightDayInfoDate || !this.lastDayInfoDate || isSameCalendarDate(this.inFlightDayInfoDate, this.lastDayInfoDate)) {
            this.inFlightDayInfoStartedAt = 0;
            this.inFlightDayInfoDate = null;
          }
          const waiters = this.dayInfoWaiters.splice(0, this.dayInfoWaiters.length);
          for (const resolve of waiters) {
            resolve(this.lastDayInfoDate);
          }
          for (const listener of Array.from(this.dayInfoListeners)) {
            try {
              listener(this.lastDayInfoDate);
            } catch {
            }
          }
        }
      };
      window.addEventListener("message", this.handleWindowMessage);
      this.requestDayInfoCacheReplay();
    }
    requestDayInfoCacheReplay() {
      try {
        window.postMessage(
          { source: EXT_SOURCE3, type: "request-day-info-cache" },
          window.location.origin
        );
      } catch {
      }
    }
    getCapturedServings(isoDate) {
      const found = this.servingsByIsoDate.get(isoDate);
      return found ? [...found] : null;
    }
    setCapturedServings(isoDate, servings) {
      this.servingsByIsoDate.set(isoDate, [...servings]);
    }
    onDayInfoLoaded(listener) {
      this.dayInfoListeners.add(listener);
      return () => {
        this.dayInfoListeners.delete(listener);
      };
    }
    observeDiaryChanges(listener) {
      this.diaryChangeListeners.add(listener);
      this.ensureDiaryObserverActive();
      return () => {
        this.diaryChangeListeners.delete(listener);
        if (this.diaryChangeListeners.size === 0) {
          this.stopDiaryObserver();
        }
      };
    }
    getCurrentPageDate() {
      const dateEl = document.querySelector(DATE_HEADER_SELECTOR);
      const raw = dateEl?.textContent?.trim() ?? "";
      if (raw) {
        const parsed = parseCronometerDateToCalendarDate(raw);
        if (parsed) return parsed;
      }
      const fallback = Array.from(document.querySelectorAll("div, button, span, a")).find(
        (el) => typeof el.className === "string" && el.className.includes("date") && (el.textContent?.trim().length ?? 0) > 0 && (el.textContent?.trim().length ?? 0) < 28
      );
      if (fallback?.textContent) {
        return parseCronometerDateToCalendarDate(fallback.textContent.trim());
      }
      return null;
    }
    readCurrentPageDay(fallbackDate) {
      const activeDate = fallbackDate ?? this.getCurrentPageDate() ?? fromLocalJsDate();
      return scrapeCronometerDaySnapshot(activeDate, document);
    }
    async syncAndReadDay(targetDate) {
      if (this.disposed) {
        return scrapeCronometerDaySnapshot(targetDate, document, "Sync controller disposed.");
      }
      const currentDate = this.getCurrentPageDate();
      if (currentDate && isSameCalendarDate(currentDate, targetDate)) {
        return scrapeCronometerDaySnapshot(targetDate, document);
      }
      const beforeSignature = this.captureDiaryDomSignature();
      const syncStartedAt = Date.now();
      let clickedNavigation = false;
      let usedDatePicker = false;
      let openedPopup = false;
      try {
        if (currentDate) {
          const dayDelta = diffDaysUtc(currentDate, targetDate);
          if (dayDelta === 1 || dayDelta === -1) {
            const nav = findCronometerDateNavButtons(document);
            if (nav) {
              triggerGwtClick(dayDelta === 1 ? nav.nextBtn : nav.prevBtn);
              clickedNavigation = true;
            }
          }
        }
        if (!clickedNavigation) {
          usedDatePicker = true;
          let picker = this.findVisibleDatePicker();
          if (!picker) {
            const trigger = document.querySelector(DATE_HEADER_SELECTOR);
            if (trigger) {
              triggerGwtClick(trigger);
              openedPopup = true;
              picker = await this.waitForDatePicker(450);
            }
          }
          if (!picker) {
            return scrapeCronometerDaySnapshot(
              targetDate,
              document,
              "Could not find Cronometer\u2019s Diary date picker on this page. Switch to the Cronometer Diary view and click Refresh."
            );
          }
          const navigated = await this.navigateDatePickerToDate(picker, targetDate);
          if (!navigated) {
            return scrapeCronometerDaySnapshot(
              targetDate,
              document,
              "Could not select the requested date in Cronometer\u2019s calendar widget. Switch to the Cronometer Page tab to check the date."
            );
          }
          clickedNavigation = true;
          this.releaseGwtDatePickerFocusAndPopup(openedPopup);
        }
        if (clickedNavigation) {
          await this.waitForDiaryLoad(targetDate, beforeSignature, syncStartedAt);
        }
      } finally {
        if (usedDatePicker || openedPopup) {
          this.releaseGwtDatePickerFocusAndPopup(openedPopup);
        }
      }
      const afterDate = this.getCurrentPageDate();
      const warning = afterDate && !isSameCalendarDate(afterDate, targetDate) ? `Cronometer currently displays ${toIsoDateKey(afterDate)} instead of ${toIsoDateKey(targetDate)}. Click Refresh to retry.` : void 0;
      return scrapeCronometerDaySnapshot(targetDate, document, warning);
    }
    /**
     * Dismisses any still-open GWT DatePicker PopupPanel and blurs GWT focus traps
     * so Chrome tab/reload shortcuts (Ctrl+1..9, Ctrl+Shift+R) are never swallowed.
     */
    releaseGwtDatePickerFocusAndPopup(openedPopup) {
      try {
        const findOpenDatePopup = () => {
          const popups = Array.from(document.querySelectorAll(".gwt-PopupPanel"));
          for (const popup of popups) {
            if (isElementRendered(popup) && popup.querySelector(".gwt-DatePicker, .datePickerDay, .datePickerMonthSelector")) {
              return popup;
            }
          }
          return null;
        };
        let openPopup = findOpenDatePopup();
        if (openPopup || openedPopup) {
          const bodyOpts = { bubbles: true, cancelable: true, view: window };
          document.body?.dispatchEvent(new MouseEvent("mousedown", bodyOpts));
          document.body?.dispatchEvent(new MouseEvent("mouseup", bodyOpts));
          openPopup = findOpenDatePopup();
          if (openPopup) {
            const escOpts = {
              key: "Escape",
              code: "Escape",
              keyCode: 27,
              bubbles: true,
              cancelable: true
            };
            openPopup.dispatchEvent(new KeyboardEvent("keydown", escOpts));
            document.dispatchEvent(new KeyboardEvent("keydown", escOpts));
          }
          if (openedPopup && findOpenDatePopup()) {
            const trigger = document.querySelector(DATE_HEADER_SELECTOR);
            if (trigger) triggerGwtClick(trigger);
          }
        }
        const active = document.activeElement;
        if (active && active !== document.body && (isGwtDatePickerFocusTrap(active) || !isNodeInsideExtensionUi(active))) {
          active.blur();
        }
        const dayViewEl = document.getElementById("cronometer-wb-day-view");
        if (dayViewEl && isElementRendered(dayViewEl) && (!document.activeElement || !isNodeInsideExtensionUi(document.activeElement))) {
          if (!dayViewEl.hasAttribute("tabindex")) {
            dayViewEl.tabIndex = -1;
          }
          dayViewEl.focus({ preventScroll: true });
        }
      } catch {
      }
    }
    dispose() {
      this.disposed = true;
      window.removeEventListener("message", this.handleWindowMessage);
      this.stopDiaryObserver();
      this.diaryChangeListeners.clear();
      this.dayInfoListeners.clear();
      this.servingsByIsoDate.clear();
      for (const resolve of this.dayInfoWaiters.splice(0, this.dayInfoWaiters.length)) {
        resolve(null);
      }
    }
    captureDiaryStateKey() {
      const pageDate = this.getCurrentPageDate();
      const dateKey = pageDate ? toIsoDateKey(pageDate) : "";
      const m = scrapeMacroTargets(document);
      const targetKcal = scrapeCronometerCalorieTarget(document);
      return `${dateKey}#${this.captureDiaryDomSignature()}#${m.fatPercent}|${m.carbsPercent}|${m.proteinPercent}|${m.saturatedFat}#${targetKcal ?? ""}`;
    }
    ensureDiaryObserverActive() {
      if (this.disposed || this.diaryObserver || typeof MutationObserver === "undefined") return;
      const root = findStableDiaryObserverRoot(document);
      if (!root) return;
      this.lastObservedDiaryState = this.captureDiaryStateKey();
      this.diaryObserver = new MutationObserver((mutations) => {
        if (this.disposed || this.diaryChangeListeners.size === 0) return;
        let hasExternalMutation = false;
        for (const mutation of mutations) {
          if (!isNodeInsideExtensionUi(mutation.target)) {
            hasExternalMutation = true;
            break;
          }
        }
        if (!hasExternalMutation) return;
        if (this.diaryDebounceTimer !== null) {
          window.clearTimeout(this.diaryDebounceTimer);
        }
        this.diaryDebounceTimer = window.setTimeout(() => {
          this.diaryDebounceTimer = null;
          if (this.disposed || this.diaryChangeListeners.size === 0) return;
          const nextState = this.captureDiaryStateKey();
          if (nextState === this.lastObservedDiaryState) return;
          this.lastObservedDiaryState = nextState;
          for (const listener of Array.from(this.diaryChangeListeners)) {
            try {
              listener();
            } catch {
            }
          }
        }, 140);
      });
      this.diaryObserver.observe(root, { childList: true, subtree: true, characterData: true });
    }
    stopDiaryObserver() {
      if (this.diaryDebounceTimer !== null) {
        window.clearTimeout(this.diaryDebounceTimer);
        this.diaryDebounceTimer = null;
      }
      this.diaryObserver?.disconnect();
      this.diaryObserver = null;
    }
    findVisibleDatePicker() {
      const pickers = Array.from(
        document.querySelectorAll(".gwt-DatePicker, table.gwt-DatePicker")
      );
      for (const picker of pickers) {
        if (isElementRendered(picker) && picker.querySelector(".datePickerDay")) {
          return picker;
        }
      }
      const selectorEl = document.querySelector(".datePickerMonthSelector");
      if (selectorEl) {
        const parentTable = selectorEl.closest("table, .calendar-sidebar, .gwt-PopupPanel, div") ?? selectorEl.parentElement;
        if (parentTable && parentTable.querySelector(".datePickerDay")) {
          return parentTable;
        }
      }
      return null;
    }
    async waitForDatePicker(timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && !this.disposed) {
        const picker = this.findVisibleDatePicker();
        if (picker) return picker;
        await delay(30);
      }
      return this.findVisibleDatePicker();
    }
    readPickerMonth(picker) {
      const monthEl = picker.querySelector(".datePickerMonth") ?? document.querySelector(".datePickerMonth");
      if (!monthEl?.textContent) return null;
      return parseGwtDatePickerMonthLabel(monthEl.textContent);
    }
    async navigateDatePickerToDate(picker, targetDate) {
      const targetYm = { year: targetDate.year, month: targetDate.month };
      for (let pass = 0; pass < 3; pass++) {
        if (this.disposed) return false;
        const displayed = this.readPickerMonth(picker);
        if (!displayed) break;
        if (displayed.year === targetYm.year && displayed.month === targetYm.month) {
          break;
        }
        const { yearClicks, monthClicks } = computeMonthNavSteps(displayed, targetYm);
        const maxYearSteps = Math.min(Math.abs(yearClicks), 15);
        const yearSelector = yearClicks > 0 ? ".datePickerNextYearButton" : ".datePickerPreviousYearButton";
        for (let i = 0; i < maxYearSteps; i++) {
          const btn = picker.querySelector(yearSelector) ?? document.querySelector(yearSelector);
          if (!btn) break;
          triggerGwtClick(btn);
          await delay(35);
        }
        const maxMonthSteps = Math.min(Math.abs(monthClicks), 12);
        const monthSelector = monthClicks > 0 ? ".datePickerNextButton" : ".datePickerPreviousButton";
        for (let i = 0; i < maxMonthSteps; i++) {
          const btn = picker.querySelector(monthSelector) ?? document.querySelector(monthSelector);
          if (!btn) break;
          triggerGwtClick(btn);
          await delay(35);
        }
        await delay(45);
      }
      const dayCell = findDayCellInDatePicker(picker, targetDate.day);
      if (!dayCell) return false;
      triggerGwtClick(dayCell);
      return true;
    }
    /**
     * Captures a signature of ONLY the current diary food/note rows (excluding the
     * header date label) so synchronous date-label changes never look like loaded foods.
     */
    captureDiaryDomSignature() {
      const rows = Array.from(document.querySelectorAll(FULL_DIARY_ROW_SELECTOR));
      const itemTexts = [];
      for (const row of rows) {
        if (row.querySelector(".diary-group-title, .group-header-name")) continue;
        const tds = row.querySelectorAll("td, div.cell");
        if (tds.length < 5) continue;
        const txt = (row.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
        if (txt) itemTexts.push(txt);
      }
      return `${itemTexts.length}|${itemTexts[0] ?? ""}|${itemTexts[itemTexts.length - 1] ?? ""}`;
    }
    countDiaryEntryRows() {
      const rows = Array.from(document.querySelectorAll(FULL_DIARY_ROW_SELECTOR));
      let count = 0;
      for (const row of rows) {
        if (row.querySelector(".diary-group-title, .group-header-name")) continue;
        if (row.querySelectorAll("td, div.cell").length >= 5) count += 1;
      }
      return count;
    }
    /**
     * Waits for GWT to finish flushing diary row mutations after `getDayInfo`
     * resolves, ending once the diary DOM is quiet for `quietMs` (capped at `maxWaitMs`).
     */
    waitForGwtDiarySettle(beforeFoodSignature, quietMs = 180, maxWaitMs = 950) {
      if (this.disposed) return Promise.resolve();
      return new Promise((resolve) => {
        const targetRoot = findStableDiaryObserverRoot(document);
        let settled = false;
        let quietTimer = null;
        let maxTimer = null;
        let observer = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (quietTimer !== null) window.clearTimeout(quietTimer);
          if (maxTimer !== null) window.clearTimeout(maxTimer);
          observer?.disconnect();
          resolve();
        };
        const scheduleQuiet = (ms) => {
          if (quietTimer !== null) window.clearTimeout(quietTimer);
          quietTimer = window.setTimeout(finish, ms);
        };
        observer = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            if (!isNodeInsideExtensionUi(mutation.target)) {
              scheduleQuiet(quietMs);
              break;
            }
          }
        });
        observer.observe(targetRoot, { childList: true, subtree: true, characterData: true });
        maxTimer = window.setTimeout(finish, maxWaitMs);
        const currentSig = this.captureDiaryDomSignature();
        const initialWait = this.countDiaryEntryRows() > 0 && currentSig !== beforeFoodSignature ? quietMs : 360;
        scheduleQuiet(initialWait);
      });
    }
    isDayInfoRpcInFlightFor(targetDate, startedAt) {
      if (this.inFlightDayInfoStartedAt < startedAt) return false;
      if (this.lastDayInfoLoadedAt >= this.inFlightDayInfoStartedAt) {
        if (!this.lastDayInfoDate || isSameCalendarDate(this.lastDayInfoDate, targetDate)) {
          return false;
        }
      }
      return !this.inFlightDayInfoDate || isSameCalendarDate(this.inFlightDayInfoDate, targetDate);
    }
    async waitForDiaryLoad(targetDate, beforeFoodSignature, startedAt) {
      const rpcPromise = new Promise((resolve) => {
        if (this.lastDayInfoLoadedAt >= startedAt) {
          if (!this.lastDayInfoDate || isSameCalendarDate(this.lastDayInfoDate, targetDate)) {
            resolve("rpc");
            return;
          }
        }
        const timeout = window.setTimeout(() => resolve("timeout"), 4500);
        const handler = (loadedDate) => {
          if (loadedDate && !isSameCalendarDate(loadedDate, targetDate)) {
            this.dayInfoWaiters.push(handler);
            return;
          }
          window.clearTimeout(timeout);
          resolve("rpc");
        };
        this.dayInfoWaiters.push(handler);
      });
      const domPollPromise = (async () => {
        const deadline = Date.now() + 4200;
        let dateMatchedAt = null;
        while (Date.now() < deadline && !this.disposed) {
          const pageDate = this.getCurrentPageDate();
          const dateMatchesTarget = Boolean(pageDate && isSameCalendarDate(pageDate, targetDate));
          if (dateMatchesTarget && dateMatchedAt === null) {
            dateMatchedAt = Date.now();
          }
          const currentFoodRowCount = this.countDiaryEntryRows();
          const currentFoodSignature = this.captureDiaryDomSignature();
          if (shouldFinishDomPollEarly({
            dateMatchesTarget,
            msSinceDateMatched: dateMatchedAt === null ? 0 : Date.now() - dateMatchedAt,
            currentFoodRowCount,
            currentFoodSignature,
            beforeFoodSignature,
            rpcInFlight: this.isDayInfoRpcInFlightFor(targetDate, startedAt),
            cachedEmptyWaitMs: 1500
          })) {
            return "dom-cached";
          }
          await delay(60);
        }
        return "dom-timeout";
      })();
      const winner = await Promise.race([rpcPromise, domPollPromise]);
      if (!this.disposed) {
        if (winner === "rpc") {
          await this.waitForGwtDiarySettle(beforeFoodSignature, 180, 950);
        } else if (winner === "dom-cached") {
          await this.waitForGwtDiarySettle(beforeFoodSignature, 140, 450);
        }
      }
    }
  };

  // extension-src/cronometer/daySelection.ts
  var MACRO_ENTRIES = {
    fat: NUTRIENT_CATALOG.find((e) => e.key === "fat"),
    saturated: NUTRIENT_CATALOG.find((e) => e.key === "saturated"),
    netCarbs: NUTRIENT_CATALOG.find((e) => e.key === "net_carbs"),
    protein: NUTRIENT_CATALOG.find((e) => e.key === "protein")
  };
  function createEmptyRowSelection() {
    return {
      selectedIds: /* @__PURE__ */ new Set(),
      anchorId: null,
      cursorId: null
    };
  }
  function cloneRowSelection(state) {
    return {
      selectedIds: new Set(state.selectedIds),
      anchorId: state.anchorId,
      cursorId: state.cursorId
    };
  }
  function pruneRowSelection(state, validRowIds) {
    const nextIds = /* @__PURE__ */ new Set();
    for (const id of state.selectedIds) {
      if (validRowIds.has(id)) nextIds.add(id);
    }
    return {
      selectedIds: nextIds,
      anchorId: state.anchorId && validRowIds.has(state.anchorId) ? state.anchorId : null,
      cursorId: state.cursorId && validRowIds.has(state.cursorId) ? state.cursorId : null
    };
  }
  function applyRowClickSelection(state, visibleRowIds, rowId, modifiers = {}) {
    if (!rowId) return cloneRowSelection(state);
    if (modifiers.ctrlOrMetaKey) {
      const nextIds = new Set(state.selectedIds);
      if (nextIds.has(rowId)) {
        nextIds.delete(rowId);
      } else {
        nextIds.add(rowId);
      }
      return {
        selectedIds: nextIds,
        anchorId: rowId,
        cursorId: rowId
      };
    }
    if (modifiers.shiftKey) {
      const nextIds = new Set(state.selectedIds);
      const targetIdx = visibleRowIds.indexOf(rowId);
      const anchorIdx = state.anchorId ? visibleRowIds.indexOf(state.anchorId) : -1;
      if (anchorIdx !== -1 && targetIdx !== -1) {
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        for (let i = start; i <= end; i += 1) {
          nextIds.add(visibleRowIds[i]);
        }
        return {
          selectedIds: nextIds,
          anchorId: state.anchorId,
          cursorId: rowId
        };
      }
      nextIds.add(rowId);
      return {
        selectedIds: nextIds,
        anchorId: state.anchorId && anchorIdx !== -1 ? state.anchorId : rowId,
        cursorId: rowId
      };
    }
    if (state.selectedIds.has(rowId)) {
      return {
        selectedIds: /* @__PURE__ */ new Set(),
        anchorId: null,
        cursorId: rowId
      };
    }
    return {
      selectedIds: /* @__PURE__ */ new Set([rowId]),
      anchorId: rowId,
      cursorId: rowId
    };
  }
  function applyGroupHeadingClickSelection(state, visibleGroupRowIds, modifiers = {}) {
    if (visibleGroupRowIds.length === 0) {
      return cloneRowSelection(state);
    }
    if (modifiers.shiftKey) {
      const nextIds = new Set(state.selectedIds);
      for (const id of visibleGroupRowIds) {
        nextIds.add(id);
      }
      return {
        selectedIds: nextIds,
        anchorId: state.anchorId ?? visibleGroupRowIds[0],
        cursorId: visibleGroupRowIds[visibleGroupRowIds.length - 1]
      };
    }
    const allGroupSelected = visibleGroupRowIds.every((id) => state.selectedIds.has(id));
    if (allGroupSelected) {
      return {
        selectedIds: /* @__PURE__ */ new Set(),
        anchorId: null,
        cursorId: visibleGroupRowIds[0]
      };
    }
    return {
      selectedIds: new Set(visibleGroupRowIds),
      anchorId: visibleGroupRowIds[0],
      cursorId: visibleGroupRowIds[visibleGroupRowIds.length - 1]
    };
  }
  function applyArrowKeySelection(state, visibleRowIds, direction, modifiers = {}) {
    if (visibleRowIds.length === 0) {
      return cloneRowSelection(state);
    }
    const curIdx = state.cursorId ? visibleRowIds.indexOf(state.cursorId) : -1;
    let nextIdx;
    if (curIdx === -1) {
      nextIdx = direction === "down" ? 0 : visibleRowIds.length - 1;
    } else {
      nextIdx = Math.max(
        0,
        Math.min(visibleRowIds.length - 1, curIdx + (direction === "down" ? 1 : -1))
      );
    }
    const nextId = visibleRowIds[nextIdx];
    if (modifiers.shiftKey) {
      const nextIds = new Set(state.selectedIds);
      if (curIdx !== -1) {
        nextIds.add(visibleRowIds[curIdx]);
      }
      nextIds.add(nextId);
      return {
        selectedIds: nextIds,
        anchorId: state.anchorId ?? (curIdx !== -1 ? visibleRowIds[curIdx] : nextId),
        cursorId: nextId
      };
    }
    return {
      selectedIds: /* @__PURE__ */ new Set([nextId]),
      anchorId: nextId,
      cursorId: nextId
    };
  }
  function selectAllRows(visibleRowIds) {
    if (visibleRowIds.length === 0) return createEmptyRowSelection();
    return {
      selectedIds: new Set(visibleRowIds),
      anchorId: visibleRowIds[0],
      cursorId: visibleRowIds[visibleRowIds.length - 1]
    };
  }
  function invertRowSelection(state, visibleRowIds) {
    const nextIds = /* @__PURE__ */ new Set();
    for (const id of visibleRowIds) {
      if (!state.selectedIds.has(id)) {
        nextIds.add(id);
      }
    }
    const firstSelected = visibleRowIds.find((id) => nextIds.has(id)) ?? null;
    return {
      selectedIds: nextIds,
      anchorId: firstSelected,
      cursorId: state.cursorId && visibleRowIds.includes(state.cursorId) ? state.cursorId : firstSelected
    };
  }
  function matchesSelectionPattern(candidateText, rawPattern) {
    const trimmed = String(rawPattern ?? "").trim();
    if (!trimmed) return false;
    const text = String(candidateText ?? "");
    if (!trimmed.includes("*") && !trimmed.includes("?")) {
      return text.toLowerCase().includes(trimmed.toLowerCase());
    }
    const escaped = trimmed.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${escaped}$`, "i").test(text);
  }
  function itemMatchesSelectionPattern(item, rawPattern) {
    return matchesSelectionPattern(item.name, rawPattern) || matchesSelectionPattern(item.meal, rawPattern) || matchesSelectionPattern(item.time, rawPattern);
  }
  function selectRowsByPattern(state, visibleEntries, rawPattern, options = {}) {
    const matchedIds = visibleEntries.filter((entry) => itemMatchesSelectionPattern(entry.item, rawPattern)).map((entry) => entry.id);
    const nextIds = options.additive ? new Set(state.selectedIds) : /* @__PURE__ */ new Set();
    for (const id of matchedIds) {
      nextIds.add(id);
    }
    return {
      nextState: {
        selectedIds: nextIds,
        anchorId: matchedIds[0] ?? (options.additive ? state.anchorId : null),
        cursorId: matchedIds[matchedIds.length - 1] ?? (options.additive ? state.cursorId : null)
      },
      matchedCount: matchedIds.length
    };
  }
  function normalizeMatchText(raw) {
    return String(raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  }
  function normalizeMatchTime(raw) {
    const trimmed = String(raw ?? "").trim().toLowerCase();
    const match = trimmed.match(/^0?(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/);
    if (!match) return trimmed;
    let hh = Number.parseInt(match[1], 10);
    const mm = match[2];
    const meridiem = match[3];
    if (meridiem === "pm" && hh < 12) hh += 12;
    if (meridiem === "am" && hh === 12) hh = 0;
    return `${hh}:${mm}`;
  }
  function matchSelectedFoodRowsToServings(allItems, selectedIndices, servings, profilesById) {
    if (selectedIndices.size === 0 || servings.length === 0) return [];
    const foodEntries = [];
    for (let i = 0; i < allItems.length; i += 1) {
      const item = allItems[i];
      if ((item.kind ?? "food") !== "food") continue;
      foodEntries.push({
        idx: i,
        item,
        normName: normalizeMatchText(item.name),
        normTime: normalizeMatchTime(item.time)
      });
    }
    if (foodEntries.length === 0) return [];
    const orderedServings = [...servings].sort((a, b) => a.group - b.group || a.order - b.order);
    const usedServingIndices = /* @__PURE__ */ new Set();
    const matchedByFoodRowIdx = /* @__PURE__ */ new Map();
    const getServingNormName = (s) => normalizeMatchText(profilesById.get(s.foodId)?.name ?? "");
    for (const entry of foodEntries) {
      let bestIdx = -1;
      let bestWeightDiff = Number.POSITIVE_INFINITY;
      for (let si = 0; si < orderedServings.length; si += 1) {
        if (usedServingIndices.has(si)) continue;
        const s = orderedServings[si];
        const sName = getServingNormName(s);
        if (!sName || sName !== entry.normName) continue;
        if (entry.normTime && normalizeMatchTime(s.time) !== entry.normTime) continue;
        const weightDiff = entry.item.weight !== null && entry.item.weightType.trim().toLowerCase() === "g" ? Math.abs(s.quantity - entry.item.weight) : 0;
        if (weightDiff < bestWeightDiff) {
          bestWeightDiff = weightDiff;
          bestIdx = si;
        }
      }
      if (bestIdx !== -1) {
        usedServingIndices.add(bestIdx);
        matchedByFoodRowIdx.set(entry.idx, orderedServings[bestIdx]);
      }
    }
    for (const entry of foodEntries) {
      if (matchedByFoodRowIdx.has(entry.idx)) continue;
      let bestIdx = -1;
      let bestWeightDiff = Number.POSITIVE_INFINITY;
      for (let si = 0; si < orderedServings.length; si += 1) {
        if (usedServingIndices.has(si)) continue;
        const s = orderedServings[si];
        const sName = getServingNormName(s);
        if (!sName || sName !== entry.normName) continue;
        const weightDiff = entry.item.weight !== null && entry.item.weightType.trim().toLowerCase() === "g" ? Math.abs(s.quantity - entry.item.weight) : 0;
        if (weightDiff < bestWeightDiff) {
          bestWeightDiff = weightDiff;
          bestIdx = si;
        }
      }
      if (bestIdx !== -1) {
        usedServingIndices.add(bestIdx);
        matchedByFoodRowIdx.set(entry.idx, orderedServings[bestIdx]);
      }
    }
    const remainingEntries = foodEntries.filter((e) => !matchedByFoodRowIdx.has(e.idx));
    const remainingServings = orderedServings.filter((_, si) => !usedServingIndices.has(si));
    if (remainingEntries.length > 0 && remainingEntries.length === remainingServings.length) {
      for (let i = 0; i < remainingEntries.length; i += 1) {
        matchedByFoodRowIdx.set(remainingEntries[i].idx, remainingServings[i]);
      }
    }
    const result = [];
    for (const entry of foodEntries) {
      if (!selectedIndices.has(entry.idx)) continue;
      const matched = matchedByFoodRowIdx.get(entry.idx);
      if (matched) result.push(matched);
    }
    return result;
  }
  function computeMacrosFromServings(servings, profilesById) {
    if (servings.length === 0) {
      return {
        fatPercent: "0%",
        carbsPercent: "0%",
        proteinPercent: "0%",
        saturatedFat: "0g"
      };
    }
    let matchedAnyProfile = false;
    let fatG = 0;
    let satFatG = 0;
    let carbsG = 0;
    let proteinG = 0;
    for (const serving of servings) {
      const profile = profilesById.get(serving.foodId);
      if (!profile) continue;
      matchedAnyProfile = true;
      const scale = serving.quantity / 100;
      fatG += resolveFoodNutrientPer100(MACRO_ENTRIES.fat, "g", profile.nutrients) * scale;
      satFatG += resolveFoodNutrientPer100(MACRO_ENTRIES.saturated, "g", profile.nutrients) * scale;
      carbsG += resolveFoodNutrientPer100(MACRO_ENTRIES.netCarbs, "g", profile.nutrients) * scale;
      proteinG += resolveFoodNutrientPer100(MACRO_ENTRIES.protein, "g", profile.nutrients) * scale;
    }
    if (!matchedAnyProfile) {
      return null;
    }
    const fatKcal = Math.max(0, fatG) * 9;
    const carbsKcal = Math.max(0, carbsG) * 4;
    const proteinKcal = Math.max(0, proteinG) * 4;
    const totalKcal = fatKcal + carbsKcal + proteinKcal;
    let fatPct = 0;
    let carbsPct = 0;
    let proteinPct = 0;
    if (totalKcal > 1e-6) {
      fatPct = Math.round(fatKcal / totalKcal * 100);
      carbsPct = Math.round(carbsKcal / totalKcal * 100);
      proteinPct = Math.max(0, 100 - fatPct - carbsPct);
    }
    const roundedSat = Math.round(satFatG * 10) / 10;
    const satStr = `${Number.isInteger(roundedSat) ? roundedSat.toFixed(0) : roundedSat.toFixed(1)}g`;
    return {
      fatPercent: `${fatPct}%`,
      carbsPercent: `${carbsPct}%`,
      proteinPercent: `${proteinPct}%`,
      saturatedFat: satStr
    };
  }

  // extension-src/cronometer/dayViewNutrients.ts
  var NUTRIENT_MASONRY_MIN_TWO_COL_WIDTH = 640;
  var NUTRIENT_MASONRY_MIN_THREE_COL_WIDTH = 960;
  var NUTRIENT_MASONRY_MAX_COLUMNS = 3;
  var NUTRIENT_CARD_HEADER_ROW_WEIGHT = 2.4;
  function computeNutrientMasonryColumnCount(availableWidthPx, cardCount) {
    const safeCount = Math.max(0, Math.floor(cardCount));
    if (safeCount <= 1) return 1;
    if (!Number.isFinite(availableWidthPx) || availableWidthPx <= 0) {
      return Math.min(NUTRIENT_MASONRY_MAX_COLUMNS, safeCount);
    }
    if (availableWidthPx >= NUTRIENT_MASONRY_MIN_THREE_COL_WIDTH) {
      return Math.min(NUTRIENT_MASONRY_MAX_COLUMNS, safeCount);
    }
    if (availableWidthPx >= NUTRIENT_MASONRY_MIN_TWO_COL_WIDTH) {
      return Math.min(2, safeCount);
    }
    return 1;
  }
  function packNutrientCardsIntoColumns(groups, columnCount) {
    if (groups.length === 0) return [];
    const cols = Math.max(1, Math.min(Math.floor(columnCount) || 1, groups.length));
    const columns = Array.from({ length: cols }, () => []);
    const heights = Array.from({ length: cols }, () => 0);
    for (const group of groups) {
      let bestIdx = 0;
      for (let i = 1; i < cols; i += 1) {
        if (heights[i] < heights[bestIdx]) {
          bestIdx = i;
        }
      }
      columns[bestIdx].push(group);
      heights[bestIdx] += NUTRIENT_CARD_HEADER_ROW_WEIGHT + group.rows.length;
    }
    return columns.filter((col) => col.length > 0);
  }
  function buildDayViewNutrientsCss() {
    return `
    #cronometer-wb-day-view {
      --dv-bar-track: #e2e8f0;
      --dv-bar-under: #94a3b8;
      --dv-bar-met: #16a34a;
      --dv-bar-over: #dc2626;
      --dv-bar-empty-border: #cbd5e1;
    }

    #cronometer-wb-day-view[data-theme="dark"] {
      --dv-bar-track: #1e293b;
      --dv-bar-under: #64748b;
      --dv-bar-met: #22c55e;
      --dv-bar-over: #ef4444;
      --dv-bar-empty-border: #334155;
    }

    .sc-dv-nutrients-wrap {
      display: flex;
      flex-direction: row;
      align-items: flex-start;
      gap: 14px;
      padding: 12px;
      overflow-x: auto;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-nutrient-col {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 14px;
      flex: 0 0 auto;
      width: fit-content;
      max-width: 100%;
      min-width: 0;
    }

    .sc-dv-nutrient-card {
      width: 100%;
      max-width: 100%;
      overflow-x: auto;
      border: 1px solid var(--dv-border-strong);
      border-radius: 7px;
      background-color: var(--dv-surface);
      box-sizing: border-box;
    }

    .sc-dv-nutrient-card-head {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border);
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .sc-dv-nutrient-card-head-right {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    .sc-dv-nutrient-card-count {
      font-size: 11px;
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-nutrient-breakdown-btn {
      background-color: var(--dv-surface);
      color: var(--dv-blue);
      border: 1px solid var(--dv-blue-border);
      border-radius: 5px;
      padding: 2px 7px;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1.3;
      cursor: pointer;
      transition: background-color 0.12s ease, border-color 0.12s ease;
    }

    .sc-dv-nutrient-breakdown-btn:hover {
      background-color: var(--dv-blue-tint);
      border-color: var(--dv-blue);
    }

    .sc-dv-nutrient-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11.5px;
      line-height: 1.35;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-nutrient-table tbody tr {
      border-bottom: 1px solid var(--dv-border);
      cursor: pointer;
      transition: background-color 0.1s ease;
    }

    .sc-dv-nutrient-table tbody tr:last-child {
      border-bottom: none;
    }

    .sc-dv-nutrient-table tbody tr:hover {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-nutrient-table tbody tr:hover .sc-dv-nut-name {
      color: var(--dv-blue);
    }

    .sc-dv-nut-name {
      white-space: nowrap;
      width: 100%;
      padding: 4px 10px 4px 10px;
      color: var(--dv-text);
    }

    .sc-dv-nut-name.is-root {
      font-weight: 600;
      color: var(--dv-text-strong);
    }

    .sc-dv-nut-qty {
      white-space: nowrap;
      text-align: right;
      padding: 4px 8px;
      color: var(--dv-text-strong);
      font-weight: 500;
    }

    .sc-dv-nut-unit {
      color: var(--dv-muted);
      font-weight: 400;
    }

    .sc-dv-nut-bar-cell {
      padding: 4px 6px;
      vertical-align: middle;
    }

    .sc-dv-nut-bar-track {
      width: 66px;
      height: 9px;
      border-radius: 999px;
      background-color: var(--dv-bar-track);
      overflow: hidden;
      box-sizing: border-box;
    }

    .sc-dv-nut-bar-track.is-no-target {
      background-color: transparent;
      border: 1px dashed var(--dv-bar-empty-border);
    }

    .sc-dv-nut-bar-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.16s ease;
    }

    .sc-dv-nut-bar-fill.is-under {
      background-color: var(--dv-bar-under);
    }

    .sc-dv-nut-bar-fill.is-met {
      background-color: var(--dv-bar-met);
    }

    .sc-dv-nut-bar-fill.is-over {
      background-color: var(--dv-bar-over);
    }

    .sc-dv-nut-pct {
      white-space: nowrap;
      text-align: right;
      padding: 4px 10px 4px 6px;
      font-weight: 600;
      min-width: 36px;
    }

    .sc-dv-nut-pct.is-under {
      color: var(--dv-muted);
    }

    .sc-dv-nut-pct.is-met {
      color: var(--dv-green);
    }

    .sc-dv-nut-pct.is-over {
      color: var(--dv-red);
    }

    .sc-dv-nut-pct.is-no-target {
      color: var(--dv-muted);
      font-weight: 500;
    }
  `;
  }
  function buildRowTooltip(row) {
    const parts = [`${row.name}: ${formatNutrientQuantity(row.amount)} ${row.unit}`];
    if (row.rda !== null) {
      parts.push(`RDA ${formatNutrientQuantity(row.rda)} ${row.unit}`);
    }
    if (row.max !== null) {
      parts.push(`Max ${formatNutrientQuantity(row.max)} ${row.unit}`);
    }
    if (row.percentRda !== null) {
      parts.push(`${Math.round(row.percentRda)}% of RDA`);
    }
    parts.push("Click for food breakdown");
    return parts.join(" \xB7 ");
  }
  function mapStatusClass(status) {
    if (status === "met") return "is-met";
    if (status === "overMax") return "is-over";
    if (status === "noTarget") return "is-no-target";
    return "is-under";
  }
  function buildNutrientRowHtml(row) {
    const statusCls = mapStatusClass(row.status);
    const indentPx = 10 + row.indent * 12;
    const nameCls = row.indent === 0 ? "sc-dv-nut-name is-root" : "sc-dv-nut-name";
    const clampedBar = Math.max(0, Math.min(100, Math.round(row.barPercent)));
    const tooltip = buildRowTooltip(row);
    const trackCls = row.status === "noTarget" ? "sc-dv-nut-bar-track is-no-target" : "sc-dv-nut-bar-track";
    const fillHtml = row.status === "noTarget" ? "" : `<div class="sc-dv-nut-bar-fill ${statusCls}" style="width: ${clampedBar}%;"></div>`;
    return `
    <tr title="${escapeHtml(tooltip)}" data-dv-nutrient-row="${escapeHtml(row.key)}" data-dv-nutrient-row-group="${escapeHtml(row.group)}">
      <td class="${nameCls}" style="padding-left: ${indentPx}px;">${escapeHtml(row.name)}</td>
      <td class="sc-dv-nut-qty">${escapeHtml(formatNutrientQuantity(row.amount))} <span class="sc-dv-nut-unit">${escapeHtml(row.unit)}</span></td>
      <td class="sc-dv-nut-bar-cell">
        <div class="${trackCls}" aria-hidden="true">${fillHtml}</div>
      </td>
      <td class="sc-dv-nut-pct ${statusCls}">${escapeHtml(formatNutrientPercent(row.percentRda))}</td>
    </tr>
  `;
  }
  function buildGroupCardHtml(card) {
    const rowsHtml = card.rows.map((row) => buildNutrientRowHtml(row)).join("");
    return `
    <div class="sc-dv-nutrient-card" data-dv-nutrient-group="${escapeHtml(card.id)}">
      <div class="sc-dv-nutrient-card-head">
        <span>${escapeHtml(card.label)}</span>
        <span class="sc-dv-nutrient-card-head-right">
          <span class="sc-dv-nutrient-card-count">${card.rows.length}</span>
          <button
            type="button"
            class="sc-dv-nutrient-breakdown-btn"
            data-dv-nutrient-breakdown-group="${escapeHtml(card.id)}"
            title="Show food breakdown and spreadsheet options for ${escapeHtml(card.label)}"
          >Breakdown</button>
        </span>
      </div>
      <table class="sc-dv-nutrient-table">
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  `;
  }
  function buildDayViewNutrientsSectionHtml(state, hasFoods, columnCount = NUTRIENT_MASONRY_MAX_COLUMNS, selectionLabel = null) {
    if (!hasFoods && !state?.loading && !state?.computation?.servingCount && !selectionLabel) {
      return "";
    }
    let hintText = "";
    if (state?.loading) {
      hintText = state.fetchingCount && state.fetchingCount > 0 ? `Fetching ${state.fetchingCount} ${state.fetchingCount === 1 ? "food" : "foods"}\u2026` : "Calculating nutrients\u2026";
    } else if (state?.computation) {
      const missing = state.computation.missingFoodIds.length;
      if (missing > 0) {
        hintText = `${missing} ${missing === 1 ? "food" : "foods"} unavailable from Cronometer food API`;
      }
    }
    let bodyHtml = "";
    if (state?.error) {
      bodyHtml = `<div class="sc-dv-empty">${escapeHtml(state.error)}</div>`;
    } else if (state?.loading && !state.computation) {
      bodyHtml = `<div class="sc-dv-empty">${escapeHtml(hintText || "Calculating nutrients\u2026")}</div>`;
    } else if (state?.servingsUnavailable) {
      bodyHtml = '<div class="sc-dv-empty">Nutrient details are not loaded for this day yet. Click Refresh to fetch serving data from Cronometer.</div>';
    } else if (!state?.computation) {
      bodyHtml = '<div class="sc-dv-empty">Calculating nutrients from diary servings\u2026</div>';
    } else if (state.computation.groups.length === 0) {
      bodyHtml = '<div class="sc-dv-empty">No nutrients are enabled. Open Preferences \u2192 Nutrients to choose which nutrients to display.</div>';
    } else {
      const columns = packNutrientCardsIntoColumns(state.computation.groups, columnCount);
      const colsHtml = columns.map(
        (col, idx) => `<div class="sc-dv-nutrient-col" data-dv-nutrient-col="${idx}">${col.map((group) => buildGroupCardHtml(group)).join("")}</div>`
      ).join("");
      bodyHtml = `<div class="sc-dv-nutrients-wrap" data-dv-nutrient-cols="${columns.length}">${colsHtml}</div>`;
    }
    const selectionBadgeHtml = selectionLabel ? `<span class="sc-dv-selection-badge">${escapeHtml(selectionLabel)}</span>` : "";
    return `
    <section class="sc-dv-section" aria-label="Nutrients">
      <div class="sc-dv-toolbar">
        <div class="sc-dv-section-heading">
          <span>Nutrients</span>
          ${selectionBadgeHtml}
          ${hintText ? `<span class="sc-dv-count-hint">${escapeHtml(hintText)}</span>` : ""}
        </div>
        <div class="sc-dv-toolbar-controls">
          <button
            type="button"
            class="sc-dv-btn sc-dv-btn-sm"
            data-dv-action="open-nutrient-prefs"
            title="Configure displayed nutrients, RDAs, and maximums"
          >Configure</button>
        </div>
      </div>
      ${bodyHtml}
    </section>
  `;
  }

  // extension-src/cronometer/dayView.ts
  var DAY_VIEW_STYLE_ID = "cronometer-sc-dayview-style";
  var FULL_WEEKDAYS_SUN_FIRST = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday"
  ];
  var DEFAULT_MACROS = {
    fatPercent: "0%",
    carbsPercent: "0%",
    proteinPercent: "0%",
    saturatedFat: "0g"
  };
  function computeTotalTableWidth(widths) {
    return DAY_VIEW_COLUMN_KEYS.reduce((sum, key) => sum + widths[key], 0);
  }
  function formatFullDisplayDate(d) {
    const dowIdx = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
    const dow = FULL_WEEKDAYS_SUN_FIRST[dowIdx];
    const monthName = MONTH_NAMES[d.month - 1] ?? "January";
    return `${dow}, ${d.day} ${monthName} ${d.year}`;
  }
  function formatCompactMetric(value) {
    if (!Number.isFinite(value)) return "0";
    const rounded = Math.round(value * 10) / 10;
    return new Intl.NumberFormat("en-GB", {
      maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
      minimumFractionDigits: 0
    }).format(rounded);
  }
  function getEntryKind(item) {
    return item.kind ?? "food";
  }
  function computeDayViewSummary(params) {
    const { items, drinks, mappings, endings } = params;
    const macros = {
      fatPercent: params.macros?.fatPercent || DEFAULT_MACROS.fatPercent,
      carbsPercent: params.macros?.carbsPercent || DEFAULT_MACROS.carbsPercent,
      proteinPercent: params.macros?.proteinPercent || DEFAULT_MACROS.proteinPercent,
      saturatedFat: params.macros?.saturatedFat || DEFAULT_MACROS.saturatedFat
    };
    const normalizedDrinks = new Set(drinks.map((d) => d.trim().toLowerCase()));
    let foodCount = 0;
    let exerciseCount = 0;
    let noteCount = 0;
    let excludedDrinkCount = 0;
    let hasGramEquivalentWeight = false;
    const diaryRows = [];
    for (const item of items) {
      const kind = getEntryKind(item);
      if (kind === "note") {
        noteCount += 1;
        continue;
      }
      if (kind === "exercise") {
        exerciseCount += 1;
        diaryRows.push({
          meal: item.meal,
          time: item.time,
          type: "exercise",
          name: item.name,
          value: item.weight ?? 0,
          unit: item.weightType,
          calories: item.calories ?? 0
        });
        continue;
      }
      foodCount += 1;
      const normalizedName = normalizeFoodName(item.name, mappings, endings);
      const rawUnit = item.weightType.trim();
      const unitLower = rawUnit.toLowerCase();
      const summaryUnit = unitLower === "l" ? "L" : unitLower === "g" ? "g" : unitLower === "ml" ? "ml" : rawUnit;
      const isDrink = normalizedDrinks.has(normalizedName.trim().toLowerCase());
      const isWeightUnit = summaryUnit === "g" || summaryUnit === "ml" || summaryUnit === "L";
      if (isDrink && isWeightUnit) {
        excludedDrinkCount += 1;
      } else if (!isDrink && isWeightUnit && item.weight !== null) {
        hasGramEquivalentWeight = true;
      }
      diaryRows.push({
        meal: item.meal,
        time: item.time,
        type: "food",
        name: normalizedName,
        value: item.weight ?? 0,
        unit: summaryUnit,
        calories: item.calories ?? 0
      });
    }
    const summary = buildDiarySummary(diaryRows, drinks, macros);
    const kcalPerG = summary.weightEaten > 0 ? (summary.caloriesEaten / summary.weightEaten).toFixed(1) : "0.0";
    const firstUnit = items.find((entry) => Boolean(entry.calorieType))?.calorieType;
    const calorieTargetKcal = typeof params.calorieTargetKcal === "number" && Number.isFinite(params.calorieTargetKcal) && params.calorieTargetKcal > 0 ? Math.round(params.calorieTargetKcal) : null;
    const calorieTargetPercent = calorieTargetKcal !== null ? Math.round(summary.netCalories / calorieTargetKcal * 100) : null;
    return {
      foodCount,
      exerciseCount,
      noteCount,
      excludedDrinkCount,
      weightEaten: summary.weightEaten,
      hasGramEquivalentWeight,
      caloriesEaten: summary.caloriesEaten,
      kcalPerG,
      totalExercise: summary.totalExercise,
      netCalories: summary.netCalories,
      calorieTargetKcal,
      calorieTargetPercent,
      macros,
      calorieType: params.calorieType || firstUnit || "kcal"
    };
  }
  function filterDayFoodItems(items, query) {
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) return [...items];
    return items.filter(
      (item) => item.name.toLowerCase().includes(needle) || item.meal.toLowerCase().includes(needle) || item.weightType.toLowerCase().includes(needle) || item.time.toLowerCase().includes(needle) || getEntryKind(item).includes(needle)
    );
  }
  function buildDayViewCss() {
    return `
    #cronometer-wb-day-view {
      --dv-surface: #ffffff;
      --dv-panel: #f8fafc;
      --dv-row-hover: #f1f5f9;
      --dv-row-selected-bg: #dbeafe;
      --dv-row-selected-hover-bg: #bfdbfe;
      --dv-group-bg: #dbeafe;
      --dv-note-bg: #fef9c3;
      --dv-exercise-bg: #dcfce7;
      --dv-note-badge-border: #ca8a04;
      --dv-note-badge-text: #854d0e;
      --dv-border: #e2e8f0;
      --dv-border-strong: #cbd5e1;
      --dv-text: #0f172a;
      --dv-text-strong: #000000;
      --dv-muted: #475569;
      --dv-blue: #2563eb;
      --dv-blue-tint: #eff6ff;
      --dv-blue-border: #bfdbfe;
      --dv-green: #16a34a;
      --dv-green-tint: #f0fdf4;
      --dv-green-border: #86efac;
      --dv-red: #dc2626;
      --dv-red-tint: #fef2f2;
      --dv-red-border: #fecaca;
      background-color: var(--dv-surface);
      color: var(--dv-text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
      user-select: text;
    }

    #cronometer-wb-day-view:focus {
      outline: none;
    }

    #cronometer-wb-day-view[data-theme="dark"] {
      --dv-surface: #0f172a;
      --dv-panel: #0b1120;
      --dv-row-hover: #1e293b;
      --dv-row-selected-bg: #1e3a5f;
      --dv-row-selected-hover-bg: #1d4ed8;
      --dv-group-bg: #172554;
      --dv-note-bg: #2e2611;
      --dv-exercise-bg: #052e16;
      --dv-note-badge-border: #a16207;
      --dv-note-badge-text: #fde047;
      --dv-border: #1e293b;
      --dv-border-strong: #334155;
      --dv-text: #e2e8f0;
      --dv-text-strong: #f8fafc;
      --dv-muted: #94a3b8;
      --dv-blue: #60a5fa;
      --dv-blue-tint: #172554;
      --dv-blue-border: #1d4ed8;
      --dv-green: #4ade80;
      --dv-green-tint: #052e16;
      --dv-green-border: #166534;
      --dv-red: #f87171;
      --dv-red-tint: #450a0a;
      --dv-red-border: #991b1b;
    }

    .sc-dv-header {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border-strong);
      padding: 12px 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }

    .sc-dv-title-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-title {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
      color: var(--dv-text-strong);
      line-height: 1.3;
    }

    .sc-dv-today-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--dv-green-tint);
      border: 1px solid var(--dv-green-border);
      color: var(--dv-green);
    }

    .sc-dv-note-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11.5px;
      font-weight: 500;
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
    }

    .sc-dv-subtitle {
      margin-top: 3px;
      font-size: 12px;
      color: var(--dv-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-btn {
      background-color: var(--dv-surface);
      color: var(--dv-text);
      border: 1px solid var(--dv-border-strong);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.25;
      transition: background-color 0.14s ease, border-color 0.14s ease;
    }

    .sc-dv-btn:hover:not(:disabled) {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .sc-dv-btn-sm {
      padding: 4px 9px;
      font-size: 11.5px;
    }

    .sc-dv-btn-primary {
      background-color: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
    }

    .sc-dv-btn-primary:hover:not(:disabled) {
      background-color: #1d4ed8;
      border-color: #1d4ed8;
    }

    .sc-dv-body {
      flex: 1;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 16px 20px 28px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      min-height: 0;
    }

    .sc-dv-section {
      flex-shrink: 0;
      width: 100%;
      min-width: 0;
      overflow: hidden;
      box-sizing: border-box;
      border: 1px solid var(--dv-border-strong);
      border-radius: 8px;
      background-color: var(--dv-surface);
    }

    .sc-dv-toolbar {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border);
      border-radius: 7px 7px 0 0;
      padding: 8px 12px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-toolbar-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-section-heading {
      font-size: 13px;
      font-weight: 600;
      color: var(--dv-text-strong);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-count-hint {
      font-size: 11.5px;
      font-weight: 500;
      color: var(--dv-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-filter-input {
      background-color: var(--dv-surface);
      color: var(--dv-text-strong);
      border: 1px solid var(--dv-border-strong);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      width: 210px;
      max-width: 100%;
      box-sizing: border-box;
      outline: none;
    }

    .sc-dv-filter-input:focus {
      border-color: var(--dv-blue);
    }

    .sc-dv-banner {
      padding: 9px 12px;
      border-radius: 6px;
      font-size: 12px;
      line-height: 1.45;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-banner-info {
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
    }

    .sc-dv-banner-warn {
      background-color: var(--dv-red-tint);
      border: 1px solid var(--dv-red-border);
      color: var(--dv-red);
    }

    .sc-dv-table-wrap {
      width: 100%;
      overflow-x: auto;
      overflow-y: visible;
    }

    .sc-dv-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 12.5px;
      line-height: 1.4;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-col-filler {
      width: auto;
    }

    .sc-dv-filler-cell {
      padding: 0 !important;
    }

    .sc-dv-table thead th {
      position: relative;
      background-color: var(--dv-panel);
      color: var(--dv-muted);
      font-weight: 600;
      font-size: 11.5px;
      text-align: left;
      padding: 7px 14px 7px 12px;
      border-bottom: 1px solid var(--dv-border-strong);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      box-sizing: border-box;
    }

    .sc-dv-table thead th.sc-dv-num {
      text-align: right;
    }

    .sc-dv-col-resizer {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 7px;
      cursor: col-resize;
      z-index: 3;
    }

    .sc-dv-col-resizer::after {
      content: '';
      position: absolute;
      top: 5px;
      bottom: 5px;
      right: 1px;
      width: 1px;
      background-color: var(--dv-border-strong);
      opacity: 0.65;
      transition: background-color 0.12s ease, opacity 0.12s ease, width 0.12s ease;
    }

    .sc-dv-col-resizer:hover::after,
    .sc-dv-col-resizer.is-resizing::after {
      background-color: var(--dv-blue);
      opacity: 1;
      width: 2px;
    }

    .sc-dv-sort-btn {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sc-dv-sort-btn:hover {
      color: var(--dv-blue);
    }

    .sc-dv-table tbody tr.sc-dv-food-row {
      border-bottom: 1px solid var(--dv-border);
      cursor: pointer;
      transition: background-color 0.1s ease;
    }

    .sc-dv-table tbody tr.sc-dv-food-row:hover {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-table tbody tr.sc-dv-note-row {
      background-color: var(--dv-note-bg);
    }

    .sc-dv-table tbody tr.sc-dv-note-row:hover {
      filter: brightness(0.97);
    }

    .sc-dv-table tbody tr.sc-dv-exercise-row {
      background-color: var(--dv-exercise-bg);
    }

    .sc-dv-table tbody tr.sc-dv-exercise-row:hover {
      filter: brightness(0.97);
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-selected {
      background-color: var(--dv-row-selected-bg);
      filter: none;
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-selected:hover {
      background-color: var(--dv-row-selected-hover-bg);
      filter: none;
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-selected td:first-child {
      box-shadow: inset 3px 0 0 var(--dv-blue);
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-cursor {
      outline: 1px dashed var(--dv-blue);
      outline-offset: -1px;
    }

    .sc-dv-table tbody td {
      padding: 6px 12px;
      color: var(--dv-text);
      vertical-align: middle;
      box-sizing: border-box;
    }

    .sc-dv-col-time {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--dv-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11.5px;
    }

    .sc-dv-col-name {
      color: var(--dv-text-strong);
      font-weight: 500;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .sc-dv-name-wrap {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      max-width: 100%;
    }

    .sc-dv-name-text-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      min-width: 0;
    }

    .sc-entry-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sc-entry-icon-img {
      display: block;
      object-fit: contain;
      border-radius: 3px;
    }

    .sc-dv-kind-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1.35;
      flex-shrink: 0;
    }

    .sc-dv-kind-note {
      background-color: var(--dv-surface);
      border: 1px solid var(--dv-note-badge-border);
      color: var(--dv-note-badge-text);
    }

    .sc-dv-kind-exercise {
      background-color: var(--dv-surface);
      border: 1px solid var(--dv-green-border);
      color: var(--dv-green);
    }

    .sc-dv-col-num {
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 500;
    }

    .sc-dv-cal-exercise {
      color: var(--dv-green);
      font-weight: 600;
    }

    .sc-dv-col-unit {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--dv-muted);
    }

    .sc-dv-group-row {
      cursor: pointer;
    }

    .sc-dv-group-row td {
      background-color: var(--dv-group-bg);
      border-top: 1px solid var(--dv-border-strong);
      border-bottom: 1px solid var(--dv-border);
      padding: 5px 12px;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--dv-text-strong);
      transition: filter 0.1s ease;
    }

    .sc-dv-group-row:hover td {
      filter: brightness(0.96);
    }

    .sc-dv-group-row.is-group-selected td:first-child {
      box-shadow: inset 3px 0 0 var(--dv-blue);
    }

    .sc-dv-group-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-group-meta {
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-selection-bar {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .sc-dv-selection-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
      white-space: nowrap;
    }

    #cronometer-dv-pattern-modal {
      --dvp-surface: #ffffff;
      --dvp-panel: #f8fafc;
      --dvp-border: #cbd5e1;
      --dvp-text: #0f172a;
      --dvp-muted: #475569;
      --dvp-blue: #2563eb;
      --dvp-blue-hover: #1d4ed8;
      position: fixed;
      inset: 0;
      z-index: 1000011;
      background-color: rgba(15, 23, 42, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
    }

    #cronometer-dv-pattern-modal[data-theme="dark"] {
      --dvp-surface: #0f172a;
      --dvp-panel: #0b1120;
      --dvp-border: #334155;
      --dvp-text: #f1f5f9;
      --dvp-muted: #94a3b8;
      --dvp-blue: #3b82f6;
      --dvp-blue-hover: #2563eb;
      background-color: rgba(2, 6, 23, 0.74);
    }

    .sc-dvp-dialog {
      width: min(440px, 94vw);
      background-color: var(--dvp-surface);
      color: var(--dvp-text);
      border: 1px solid var(--dvp-border);
      border-radius: 10px;
      box-shadow: 0 20px 44px rgba(0, 0, 0, 0.34);
      padding: 18px 20px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .sc-dvp-title {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--dvp-text);
    }

    .sc-dvp-hint {
      font-size: 11.5px;
      color: var(--dvp-muted);
      line-height: 1.45;
    }

    .sc-dvp-input {
      width: 100%;
      box-sizing: border-box;
      background-color: var(--dvp-panel);
      color: var(--dvp-text);
      border: 1px solid var(--dvp-border);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 13px;
      outline: none;
    }

    .sc-dvp-input:focus {
      border-color: var(--dvp-blue);
    }

    .sc-dvp-check {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 12px;
      color: var(--dvp-text);
      cursor: pointer;
    }

    .sc-dvp-preview {
      font-size: 12px;
      font-weight: 500;
      color: var(--dvp-blue);
    }

    .sc-dvp-footer {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 4px;
    }

    .sc-dvp-btn {
      background-color: var(--dvp-panel);
      color: var(--dvp-text);
      border: 1px solid var(--dvp-border);
      border-radius: 6px;
      padding: 6px 13px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }

    .sc-dvp-btn-primary {
      background-color: var(--dvp-blue);
      border-color: var(--dvp-blue);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-dvp-btn-primary:hover {
      background-color: var(--dvp-blue-hover);
    }

    .sc-dv-table tfoot td {
      background-color: var(--dv-panel);
      border-top: 1px solid var(--dv-border-strong);
      padding: 8px 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
      white-space: nowrap;
    }

    .sc-dv-table tfoot tr.sc-dv-foot-sub td {
      border-top: 1px solid var(--dv-border);
      padding: 6px 12px;
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-table tfoot tr:last-child td:first-child {
      border-bottom-left-radius: 7px;
    }

    .sc-dv-table tfoot tr:last-child td:last-child {
      border-bottom-right-radius: 7px;
    }

    .sc-dv-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--dv-muted);
      font-size: 12.5px;
      line-height: 1.5;
    }

    .sc-dv-summary-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
      padding: 12px;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-summary-card {
      background-color: var(--dv-panel);
      border: 1px solid var(--dv-border);
      border-radius: 6px;
      padding: 9px 11px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }

    .sc-dv-summary-card-accent {
      background-color: var(--dv-blue-tint);
      border-color: var(--dv-blue-border);
    }

    .sc-dv-summary-label {
      font-size: 11px;
      font-weight: 500;
      color: var(--dv-muted);
      line-height: 1.3;
    }

    .sc-dv-summary-value {
      font-size: 15px;
      font-weight: 600;
      color: var(--dv-text-strong);
      line-height: 1.3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sc-dv-summary-value-blue {
      color: var(--dv-blue);
    }

    .sc-dv-summary-value-green {
      color: var(--dv-green);
    }

    .sc-dv-summary-value-red {
      color: var(--dv-red);
    }

    .sc-dv-summary-sub {
      font-size: 10.5px;
      color: var(--dv-muted);
      line-height: 1.3;
    }

    #cronometer-wb-dv-context-menu {
      position: fixed;
      z-index: 1000013;
      min-width: 196px;
      max-width: 280px;
      padding: 5px;
      border-radius: 7px;
      background-color: #ffffff;
      border: 1px solid #cbd5e1;
      color: #0f172a;
      box-shadow: 0 10px 26px rgba(15, 23, 42, 0.22);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-sizing: border-box;
    }

    #cronometer-wb-dv-context-menu[data-theme="dark"] {
      background-color: #1e293b;
      border-color: #334155;
      color: #f1f5f9;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-header {
      padding: 4px 8px 6px;
      margin-bottom: 4px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11px;
      font-weight: 600;
      color: #64748b;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    #cronometer-wb-dv-context-menu[data-theme="dark"] .sc-dv-ctx-header {
      border-bottom-color: #334155;
      color: #94a3b8;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      padding: 6px 8px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: inherit;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 500;
      text-align: left;
      cursor: pointer;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-item:hover,
    #cronometer-wb-dv-context-menu .sc-dv-ctx-item:focus-visible {
      background-color: #2563eb;
      color: #ffffff;
      outline: none;
    }

    .sc-dv-macro-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 10px;
      margin-top: 2px;
      font-size: 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
    }

    .sc-dv-macro-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }

    .sc-dv-macro-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .sc-dv-macro-dot-fat {
      background-color: var(--dv-red);
    }

    .sc-dv-macro-dot-carbs {
      background-color: var(--dv-blue);
    }

    .sc-dv-macro-dot-protein {
      background-color: var(--dv-green);
    }
    ${buildDayViewNutrientsCss()}
  `;
  }
  var CronometerDayView = class {
    constructor() {
      this.callbacks = null;
      this.containerEl = null;
      this.styleEl = null;
      this.resizeObserver = null;
      this.keydownHandler = null;
      this.patternModalEl = null;
      this.contextMenuEl = null;
      this.contextMenuCleanup = null;
      this.lastState = null;
      this.activeIsoDate = null;
      this.filterQuery = "";
      this.sortKey = null;
      this.sortDir = "asc";
      this.lastPatternQuery = "";
      this.activeResizeCleanup = null;
      this.scrollPositions = /* @__PURE__ */ new Map();
      this.selectionByIso = /* @__PURE__ */ new Map();
      this.lastNutrientColumnCount = 3;
      this.lastReportedSelectionCount = -1;
    }
    mount(callbacks) {
      this.callbacks = callbacks;
      this.ensureStyles();
      if (this.containerEl) return;
      const container = document.createElement("div");
      container.id = "cronometer-wb-day-view";
      container.tabIndex = -1;
      Object.assign(container.style, {
        position: "fixed",
        top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
        left: "0px",
        right: "0px",
        bottom: `${STATUS_BAR_HEIGHT}px`,
        display: "none",
        flexDirection: "column",
        boxSizing: "border-box",
        zIndex: "999998",
        overflow: "hidden"
      });
      document.body.appendChild(container);
      this.containerEl = container;
      if (typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(() => {
          this.handleContainerResize();
        });
        this.resizeObserver.observe(container);
      }
      this.keydownHandler = (ev) => {
        this.handleWindowKeyDown(ev);
      };
      window.addEventListener("keydown", this.keydownHandler);
    }
    render(state) {
      this.captureCurrentScroll();
      this.lastState = state;
      if (!this.containerEl) return;
      this.ensureStyles();
      this.containerEl.dataset.theme = state.theme;
      const themeColors = state.colors[state.theme];
      this.containerEl.style.setProperty("--dv-group-bg", themeColors.groupHeaderBg);
      this.containerEl.style.setProperty("--dv-note-bg", themeColors.noteRowBg);
      this.containerEl.style.setProperty("--dv-exercise-bg", themeColors.exerciseRowBg);
      this.containerEl.style.left = `${state.leftOffset}px`;
      this.containerEl.style.display = state.visible && state.date ? "flex" : "none";
      if (!state.visible || !state.date) {
        this.clearActiveResize();
        this.closePatternModal();
        this.closeContextMenu();
        this.notifySelectionChange(0);
        return;
      }
      const nextIso = toIsoDateKey(state.date);
      if (this.activeIsoDate !== nextIso) {
        this.activeIsoDate = nextIso;
        this.filterQuery = "";
        this.sortKey = null;
        this.sortDir = "asc";
        this.closePatternModal();
        this.closeContextMenu();
      }
      if (this.patternModalEl) {
        this.patternModalEl.dataset.theme = state.theme;
      }
      if (this.contextMenuEl) {
        this.contextMenuEl.dataset.theme = state.theme;
      }
      this.renderDom(state);
    }
    getSingleSelectedEntryName() {
      const state = this.lastState;
      if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
      const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
      if (selection.selectedIds.size !== 1) return null;
      const [onlyId] = Array.from(selection.selectedIds);
      const idx = Number.parseInt(onlyId, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) return null;
      return state.snapshot.foods[idx].name || null;
    }
    runSelectCommand(cmd) {
      const state = this.lastState;
      if (!state?.visible || !state.date || !state.snapshot || !this.activeIsoDate) return;
      const isoDate = this.activeIsoDate;
      const visibleItems = this.getVisibleIndexedItems(state.snapshot);
      const visibleIds = visibleItems.map((entry) => entry.id);
      const current = this.getSelectionState(isoDate, state.snapshot);
      if (cmd === "all") {
        this.selectionByIso.set(isoDate, selectAllRows(visibleIds));
        this.rerenderSelectionDependentSections();
      } else if (cmd === "none") {
        this.selectionByIso.set(isoDate, createEmptyRowSelection());
        this.rerenderSelectionDependentSections();
      } else if (cmd === "invert") {
        this.selectionByIso.set(isoDate, invertRowSelection(current, visibleIds));
        this.rerenderSelectionDependentSections();
      } else if (cmd === "byPattern") {
        this.openPatternModal();
      }
    }
    clearTabState(isoDate) {
      this.scrollPositions.delete(isoDate);
      this.selectionByIso.delete(isoDate);
      if (this.activeIsoDate === isoDate) {
        this.activeIsoDate = null;
        this.closePatternModal();
        this.closeContextMenu();
        this.notifySelectionChange(0);
      }
    }
    clearAllTabStates() {
      this.scrollPositions.clear();
      this.selectionByIso.clear();
      this.activeIsoDate = null;
      this.closePatternModal();
      this.closeContextMenu();
      this.notifySelectionChange(0);
    }
    dispose() {
      this.clearActiveResize();
      this.closePatternModal();
      this.closeContextMenu();
      if (this.keydownHandler) {
        window.removeEventListener("keydown", this.keydownHandler);
        this.keydownHandler = null;
      }
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
      this.scrollPositions.clear();
      this.selectionByIso.clear();
      this.containerEl?.remove();
      this.styleEl?.remove();
      this.containerEl = null;
      this.styleEl = null;
      this.callbacks = null;
      this.lastState = null;
      this.activeIsoDate = null;
      this.lastReportedSelectionCount = -1;
    }
    notifySelectionChange(count) {
      if (this.lastReportedSelectionCount === count) return;
      this.lastReportedSelectionCount = count;
      this.callbacks?.onSelectionChange?.(count);
    }
    clearActiveResize() {
      if (this.activeResizeCleanup) {
        this.activeResizeCleanup();
        this.activeResizeCleanup = null;
      }
    }
    ensureStyles() {
      if (this.styleEl && document.head.contains(this.styleEl)) return;
      const existing = document.getElementById(DAY_VIEW_STYLE_ID);
      if (existing) {
        this.styleEl = existing;
        return;
      }
      const style = document.createElement("style");
      style.id = DAY_VIEW_STYLE_ID;
      style.textContent = buildDayViewCss();
      document.head.appendChild(style);
      this.styleEl = style;
    }
    getSelectionState(isoDate, snapshot) {
      const existing = this.selectionByIso.get(isoDate) ?? createEmptyRowSelection();
      if (!snapshot) return createEmptyRowSelection();
      const validIds = new Set(snapshot.foods.map((_, idx) => String(idx)));
      const pruned = pruneRowSelection(existing, validIds);
      this.selectionByIso.set(isoDate, pruned);
      return pruned;
    }
    getVisibleIndexedItems(snapshot) {
      const needle = String(this.filterQuery || "").trim().toLowerCase();
      const indexed = [];
      for (let idx = 0; idx < snapshot.foods.length; idx += 1) {
        const item = snapshot.foods[idx];
        if (needle && !item.name.toLowerCase().includes(needle) && !item.meal.toLowerCase().includes(needle) && !item.weightType.toLowerCase().includes(needle) && !item.time.toLowerCase().includes(needle) && !getEntryKind(item).includes(needle)) {
          continue;
        }
        indexed.push({ id: String(idx), originalIndex: idx, item });
      }
      if (!this.sortKey) return indexed;
      const sortKey = this.sortKey;
      const factor = this.sortDir === "asc" ? 1 : -1;
      return [...indexed].sort((aWrap, bWrap) => {
        const a = aWrap.item;
        const b = bWrap.item;
        let cmp = 0;
        if (sortKey === "time") {
          if (!a.time && !b.time) {
            cmp = 0;
          } else if (!a.time) {
            return 1;
          } else if (!b.time) {
            return -1;
          } else {
            cmp = a.time.localeCompare(b.time);
          }
        } else if (sortKey === "name") {
          cmp = a.name.localeCompare(b.name, void 0, { sensitivity: "base" });
        } else if (sortKey === "weight") {
          if (a.weight === null && b.weight === null) {
            cmp = 0;
          } else if (a.weight === null) {
            return 1;
          } else if (b.weight === null) {
            return -1;
          } else {
            cmp = a.weight - b.weight;
          }
        } else if (sortKey === "calories") {
          if (a.calories === null && b.calories === null) {
            cmp = 0;
          } else if (a.calories === null) {
            return 1;
          } else if (b.calories === null) {
            return -1;
          } else {
            cmp = a.calories - b.calories;
          }
        }
        if (cmp === 0) {
          return a.name.localeCompare(b.name, void 0, { sensitivity: "base" });
        }
        return cmp * factor;
      });
    }
    resolveSelectionScope(state) {
      const snapshot = state.snapshot;
      const isoDate = state.date ? toIsoDateKey(state.date) : this.activeIsoDate;
      if (!snapshot || !isoDate) {
        return {
          active: false,
          selectedCount: 0,
          selectedFoodCount: 0,
          selectedItems: [],
          matchedServings: [],
          selectionLabel: null,
          macros: snapshot?.macros ?? DEFAULT_MACROS,
          nutrientsState: state.nutrientsState
        };
      }
      const selection = this.getSelectionState(isoDate, snapshot);
      if (selection.selectedIds.size === 0) {
        return {
          active: false,
          selectedCount: 0,
          selectedFoodCount: 0,
          selectedItems: [],
          matchedServings: [],
          selectionLabel: null,
          macros: snapshot.macros ?? DEFAULT_MACROS,
          nutrientsState: state.nutrientsState
        };
      }
      const selectedIndices = /* @__PURE__ */ new Set();
      const selectedItems = [];
      let selectedFoodCount = 0;
      for (let idx = 0; idx < snapshot.foods.length; idx += 1) {
        if (selection.selectedIds.has(String(idx))) {
          selectedIndices.add(idx);
          const item = snapshot.foods[idx];
          selectedItems.push(item);
          if (getEntryKind(item) === "food") {
            selectedFoodCount += 1;
          }
        }
      }
      const allFoods = selectedFoodCount === selectedItems.length;
      const unitNoun = allFoods ? selectedItems.length === 1 ? "food" : "foods" : selectedItems.length === 1 ? "item" : "items";
      const selectionLabel = `Selection \xB7 ${selectedItems.length} ${unitNoun}`;
      const servings = state.servings ?? [];
      const profilesById = state.profilesById ?? /* @__PURE__ */ new Map();
      const matchedServings = matchSelectedFoodRowsToServings(
        snapshot.foods,
        selectedIndices,
        servings,
        profilesById
      );
      const macros = selectedFoodCount === 0 ? DEFAULT_MACROS : matchedServings.length > 0 && profilesById.size > 0 ? computeMacrosFromServings(matchedServings, profilesById) ?? DEFAULT_MACROS : DEFAULT_MACROS;
      let nutrientsState = state.nutrientsState;
      if (state.nutrientPrefs && (state.nutrientsState?.computation || servings.length > 0 || selectedFoodCount === 0)) {
        const scopedComputation = computeDayNutrientSummary(
          matchedServings,
          profilesById,
          state.nutrientPrefs,
          state.groupOrder
        );
        nutrientsState = {
          loading: Boolean(state.nutrientsState?.loading),
          fetchingCount: state.nutrientsState?.fetchingCount,
          computation: scopedComputation,
          error: state.nutrientsState?.error,
          servingsUnavailable: selectedFoodCount > 0 ? state.nutrientsState?.servingsUnavailable : false
        };
      }
      return {
        active: true,
        selectedCount: selectedItems.length,
        selectedFoodCount,
        selectedItems,
        matchedServings,
        selectionLabel,
        macros,
        nutrientsState
      };
    }
    buildSelectionToolbarHtml(state) {
      const snapshot = state.snapshot;
      if (!snapshot || !this.activeIsoDate) return "";
      const selection = this.getSelectionState(this.activeIsoDate, snapshot);
      const count = selection.selectedIds.size;
      if (count === 0) return "";
      return `
      <span class="sc-dv-selection-bar">
        <span class="sc-dv-selection-badge">${count} of ${snapshot.foods.length} selected</span>
        <button
          type="button"
          class="sc-dv-btn sc-dv-btn-sm"
          data-dv-action="clear-selection"
          title="Clear row selection (Esc)"
        >Clear</button>
      </span>
    `;
    }
    renderDom(state) {
      if (!this.containerEl || !state.date) return;
      const date = state.date;
      const isoDate = toIsoDateKey(date);
      const snapshot = state.snapshot;
      const isToday = isSameCalendarDate(date, fromLocalJsDate());
      const scope = this.resolveSelectionScope(state);
      const totalEntryCount = snapshot?.foods.length ?? 0;
      const subtitleText = state.loading ? snapshot ? `Syncing ${formatShortDisplayDate(date)} with Cronometer\u2026 (showing cached ${totalEntryCount} ${totalEntryCount === 1 ? "entry" : "entries"})` : `Syncing ${formatShortDisplayDate(date)} with Cronometer\u2026` : snapshot ? this.formatSnapshotSummary(state, snapshot) : `Ready to load ${formatShortDisplayDate(date)}.`;
      const loadingBannerHtml = state.loading ? `<div class="sc-dv-banner sc-dv-banner-info"><span>Syncing underlying Cronometer Diary to ${escapeHtml(formatShortDisplayDate(date))}\u2026</span></div>` : "";
      const warningBannerHtml = snapshot?.syncWarning ? `<div class="sc-dv-banner sc-dv-banner-warn"><span>${escapeHtml(snapshot.syncWarning)}</span><button type="button" class="sc-dv-btn" data-dv-action="open-cronometer">Open Cronometer Page</button></div>` : "";
      const isDefaultWidths = areDayViewColumnWidthsDefault(state.columnWidths);
      const nutrientGroupsCount = scope.nutrientsState?.computation?.groups.length ?? 0;
      const nutrientColumnCount = computeNutrientMasonryColumnCount(
        this.getAvailableNutrientsWidth(state),
        nutrientGroupsCount
      );
      this.lastNutrientColumnCount = nutrientColumnCount;
      this.clearActiveResize();
      this.containerEl.innerHTML = `
      <header class="sc-dv-header">
        <div>
          <div class="sc-dv-title-row">
            <h2 class="sc-dv-title">${escapeHtml(formatFullDisplayDate(date))}</h2>
            ${isToday ? '<span class="sc-dv-today-badge">Today</span>' : ""}
          </div>
          <div class="sc-dv-subtitle">${escapeHtml(subtitleText)}</div>
        </div>
        <div class="sc-dv-actions">
          <button type="button" class="sc-dv-btn" data-dv-action="refresh" ${state.loading ? "disabled" : ""}>Refresh</button>
          <button type="button" class="sc-dv-btn sc-dv-btn-primary" data-dv-action="open-cronometer">Cronometer Page</button>
          <button type="button" class="sc-dv-btn" data-dv-action="close" title="Close ${escapeHtml(formatShortDisplayDate(date))}">Close</button>
        </div>
      </header>

      <div class="sc-dv-body" data-dv-body>
        ${loadingBannerHtml}
        ${warningBannerHtml}

        <section class="sc-dv-section" aria-label="Diary">
          <div class="sc-dv-toolbar">
            <div class="sc-dv-section-heading">
              <span>Diary</span>
              <span class="sc-dv-count-hint" data-dv-count-hint>${escapeHtml(this.formatCountHint(snapshot))}</span>
              <span data-dv-selection-toolbar>${this.buildSelectionToolbarHtml(state)}</span>
            </div>
            <div class="sc-dv-toolbar-controls">
              <button
                type="button"
                class="sc-dv-btn sc-dv-btn-sm"
                data-dv-action="reset-widths"
                title="Reset all column widths to defaults"
                ${isDefaultWidths ? "disabled" : ""}
              >Reset widths</button>
              <input
                type="text"
                class="sc-dv-filter-input"
                data-dv-filter
                placeholder="Filter diary\u2026"
                aria-label="Filter diary"
                value="${escapeHtml(this.filterQuery)}"
              />
            </div>
          </div>
          <div class="sc-dv-table-wrap" data-dv-table-wrap>
            ${this.buildFoodsTableHtml(state, scope)}
          </div>
        </section>

        <div data-dv-summary-wrap>
          ${this.buildSummarySectionHtml(state, scope)}
        </div>

        <div data-dv-nutrients-wrap>
          ${buildDayViewNutrientsSectionHtml(
        scope.nutrientsState,
        Boolean(snapshot && snapshot.foodCount > 0),
        nutrientColumnCount,
        scope.selectionLabel
      )}
        </div>
      </div>
    `;
      this.bindHeaderEvents(date, isoDate);
      this.bindSelectionToolbarEvents();
      this.bindNutrientEvents(isoDate);
      this.bindTableEvents();
      this.bindScrollTracking(isoDate);
      this.restoreScroll(isoDate);
      this.notifySelectionChange(scope.selectedCount);
    }
    formatCountHint(snapshot) {
      if (!snapshot) return "0 items";
      const total = snapshot.foods.length;
      const shown = filterDayFoodItems(snapshot.foods, this.filterQuery).length;
      if (this.filterQuery.trim().length > 0) {
        return `${shown} of ${total}`;
      }
      const parts = [];
      if (snapshot.foodCount > 0 || snapshot.exerciseCount === 0 && snapshot.noteCount === 0) {
        parts.push(`${snapshot.foodCount} ${snapshot.foodCount === 1 ? "food" : "foods"}`);
      }
      if (snapshot.exerciseCount > 0) {
        parts.push(`${snapshot.exerciseCount} exercise`);
      }
      if (snapshot.noteCount > 0) {
        parts.push(`${snapshot.noteCount} ${snapshot.noteCount === 1 ? "note" : "notes"}`);
      }
      return parts.join(" \xB7 ");
    }
    formatSnapshotSummary(state, snapshot) {
      const summary = computeDayViewSummary({
        items: snapshot.foods,
        drinks: state.drinks,
        mappings: state.mappings,
        endings: state.endings,
        macros: snapshot.macros,
        calorieType: snapshot.calorieType
      });
      const parts = [];
      if (snapshot.foodCount > 0 || snapshot.exerciseCount === 0 && snapshot.noteCount === 0) {
        parts.push(`${snapshot.foodCount} ${snapshot.foodCount === 1 ? "food" : "foods"}`);
      }
      if (snapshot.exerciseCount > 0) {
        parts.push(`${snapshot.exerciseCount} exercise`);
      }
      if (snapshot.noteCount > 0) {
        parts.push(`${snapshot.noteCount} ${snapshot.noteCount === 1 ? "note" : "notes"}`);
      }
      if (summary.hasGramEquivalentWeight) {
        parts.push(`${formatCompactMetric(Math.round(summary.weightEaten))} g`);
      }
      if (summary.exerciseCount > 0) {
        parts.push(`${formatCompactMetric(Math.round(summary.caloriesEaten))} ${summary.calorieType} food`);
        parts.push(`${formatCompactMetric(Math.round(summary.totalExercise))} ${summary.calorieType} exercise`);
        parts.push(`${formatCompactMetric(Math.round(summary.netCalories))} ${summary.calorieType} net`);
      } else if (summary.foodCount > 0) {
        parts.push(`${formatCompactMetric(Math.round(summary.caloriesEaten))} ${summary.calorieType}`);
      }
      return parts.join(" \xB7 ");
    }
    buildColResizerHandle(colKey) {
      return `<span class="sc-dv-col-resizer" data-dv-col-resize="${colKey}" title="Drag to resize column \xB7 Double-click to reset width" aria-hidden="true"></span>`;
    }
    buildSortHeader(key, label, isNumeric = false) {
      const arrow = this.sortKey === key ? this.sortDir === "asc" ? " \u25B2" : " \u25BC" : "";
      const thClass = isNumeric ? ' class="sc-dv-num"' : "";
      return `<th${thClass}><button type="button" class="sc-dv-sort-btn" data-dv-sort="${key}">${escapeHtml(label)}${arrow}</button>${this.buildColResizerHandle(key)}</th>`;
    }
    buildPlainHeader(colKey, label) {
      return `<th><span>${escapeHtml(label)}</span>${this.buildColResizerHandle(colKey)}</th>`;
    }
    buildFoodsTableHtml(state, scope = this.resolveSelectionScope(state)) {
      const snapshot = state.snapshot;
      if (!snapshot) {
        return state.loading ? '<div class="sc-dv-empty">Loading diary from Cronometer\u2026</div>' : '<div class="sc-dv-empty">No diary data loaded yet. Click Refresh to read from Cronometer.</div>';
      }
      if (snapshot.foods.length === 0) {
        const label = state.date ? formatShortDisplayDate(state.date) : snapshot.isoDate;
        return `<div class="sc-dv-empty">No diary entries logged for ${escapeHtml(label)}.</div>`;
      }
      const indexedRows = this.getVisibleIndexedItems(snapshot);
      if (indexedRows.length === 0) {
        return `<div class="sc-dv-empty">No diary entries match \u201C${escapeHtml(this.filterQuery)}\u201D.</div>`;
      }
      const isoDate = state.date ? toIsoDateKey(state.date) : this.activeIsoDate;
      const selection = isoDate ? this.getSelectionState(isoDate, snapshot) : createEmptyRowSelection();
      const showGroupDividers = this.sortKey === null && indexedRows.some((entry) => Boolean(entry.item.meal));
      const bodyChunks = [];
      if (showGroupDividers) {
        const groupTotals = /* @__PURE__ */ new Map();
        for (const entry of indexedRows) {
          const { item, id } = entry;
          const key = item.meal || "Uncategorized";
          const kind = getEntryKind(item);
          const prev = groupTotals.get(key) ?? {
            count: 0,
            foodCount: 0,
            exerciseCount: 0,
            foodCalories: 0,
            exerciseCalories: 0,
            unit: item.calorieType || snapshot.calorieType,
            rowIds: []
          };
          prev.count += 1;
          prev.rowIds.push(id);
          if (item.calorieType && !prev.unit) prev.unit = item.calorieType;
          if (kind === "food" && item.calories !== null) {
            prev.foodCount += 1;
            prev.foodCalories += item.name.toLowerCase().startsWith("negative adj") ? -item.calories : item.calories;
          } else if (kind === "exercise" && item.calories !== null) {
            prev.exerciseCount += 1;
            prev.exerciseCalories += item.calories;
          }
          groupTotals.set(key, prev);
        }
        let lastMeal = null;
        for (const entry of indexedRows) {
          const mealKey = entry.item.meal || "Uncategorized";
          if (mealKey !== lastMeal) {
            lastMeal = mealKey;
            const meta = groupTotals.get(mealKey);
            const groupRowIds = meta?.rowIds ?? [];
            const allGroupSelected = groupRowIds.length > 0 && groupRowIds.every((rowId) => selection.selectedIds.has(rowId));
            const metaParts = [];
            if (meta) {
              metaParts.push(`${meta.count} ${meta.count === 1 ? "item" : "items"}`);
              if (meta.foodCount > 0) {
                metaParts.push(`${formatCompactMetric(meta.foodCalories)} ${meta.unit}`);
              }
              if (meta.exerciseCount > 0) {
                metaParts.push(`${formatCompactMetric(meta.exerciseCalories)} ${meta.unit} exercise`);
              }
            }
            bodyChunks.push(`
            <tr
              class="sc-dv-group-row${allGroupSelected ? " is-group-selected" : ""}"
              data-dv-group-row="${escapeHtml(mealKey)}"
              data-dv-group-ids="${escapeHtml(groupRowIds.join(","))}"
              title="Click to select/unselect group \xB7 Shift+click to add group to selection"
            >
              <td colspan="6">
                <div class="sc-dv-group-inner">
                  <span>${escapeHtml(mealKey)}</span>
                  <span class="sc-dv-group-meta">${escapeHtml(metaParts.join(" \xB7 "))}</span>
                </div>
              </td>
              <td class="sc-dv-filler-cell"></td>
            </tr>
          `);
          }
          bodyChunks.push(this.buildFoodRowHtml(entry, state, selection));
        }
      } else {
        for (const entry of indexedRows) {
          bodyChunks.push(this.buildFoodRowHtml(entry, state, selection));
        }
      }
      const footerItems = scope.active ? scope.selectedItems : indexedRows.map((entry) => entry.item);
      const visibleSummary = computeDayViewSummary({
        items: footerItems,
        drinks: state.drinks,
        mappings: state.mappings,
        endings: state.endings,
        macros: scope.active ? scope.macros : snapshot.macros,
        calorieType: snapshot.calorieType
      });
      const isFiltered = this.filterQuery.trim().length > 0;
      const foodRowLabel = scope.active ? visibleSummary.exerciseCount > 0 ? `Selected food total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? "food" : "foods"})` : `Selected (${scope.selectedCount} ${scope.selectedCount === 1 ? "item" : "items"})` : visibleSummary.exerciseCount > 0 ? `Food total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? "food" : "foods"})` : isFiltered ? `Showing ${indexedRows.length} of ${snapshot.foods.length}` : `Total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? "food" : "foods"})`;
      const exerciseFooterHtml = visibleSummary.exerciseCount > 0 ? `
          <tr class="sc-dv-foot-sub">
            <td colspan="2">${scope.active ? "Selected exercise" : "Exercise"} (${visibleSummary.exerciseCount} ${visibleSummary.exerciseCount === 1 ? "entry" : "entries"})</td>
            <td class="sc-dv-col-num">\u2014</td>
            <td class="sc-dv-col-unit"></td>
            <td class="sc-dv-col-num sc-dv-cal-exercise">${escapeHtml(formatCompactMetric(visibleSummary.totalExercise === 0 ? 0 : -visibleSummary.totalExercise))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
          <tr>
            <td colspan="2">${scope.active ? "Selected net calories" : "Net calories"}</td>
            <td class="sc-dv-col-num"></td>
            <td class="sc-dv-col-unit"></td>
            <td class="sc-dv-col-num">${escapeHtml(formatCompactMetric(visibleSummary.netCalories))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
        ` : "";
      const colgroupHtml = DAY_VIEW_COLUMN_KEYS.map(
        (key) => `<col data-dv-col="${key}" style="width: ${state.columnWidths[key]}px;" />`
      ).join("");
      const totalColsWidth = computeTotalTableWidth(state.columnWidths);
      return `
      <table class="sc-dv-table" data-dv-table style="min-width: ${totalColsWidth}px;">
        <colgroup>
          ${colgroupHtml}
          <col class="sc-dv-col-filler" />
        </colgroup>
        <thead>
          <tr>
            ${this.buildSortHeader("time", DAY_VIEW_COLUMN_BOUNDS.time.label)}
            ${this.buildSortHeader("name", DAY_VIEW_COLUMN_BOUNDS.name.label)}
            ${this.buildSortHeader("weight", DAY_VIEW_COLUMN_BOUNDS.weight.label, true)}
            ${this.buildPlainHeader("weightType", DAY_VIEW_COLUMN_BOUNDS.weightType.label)}
            ${this.buildSortHeader("calories", DAY_VIEW_COLUMN_BOUNDS.calories.label, true)}
            ${this.buildPlainHeader("calorieType", DAY_VIEW_COLUMN_BOUNDS.calorieType.label)}
            <th class="sc-dv-filler-cell" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          ${bodyChunks.join("")}
        </tbody>
        <tfoot>
          <tr${visibleSummary.exerciseCount > 0 ? ' class="sc-dv-foot-sub"' : ""}>
            <td colspan="2">${escapeHtml(foodRowLabel)}</td>
            <td class="sc-dv-col-num">${visibleSummary.hasGramEquivalentWeight ? escapeHtml(formatCompactMetric(visibleSummary.weightEaten)) : "\u2014"}</td>
            <td class="sc-dv-col-unit">${visibleSummary.hasGramEquivalentWeight ? "g" : ""}</td>
            <td class="sc-dv-col-num">${escapeHtml(formatCompactMetric(visibleSummary.caloriesEaten))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
          ${exerciseFooterHtml}
        </tfoot>
      </table>
    `;
    }
    buildSummarySectionHtml(state, scope = this.resolveSelectionScope(state)) {
      const snapshot = state.snapshot;
      if (!snapshot || snapshot.foods.length === 0) {
        return "";
      }
      const isFiltered = !scope.active && this.filterQuery.trim().length > 0;
      const summaryItems = scope.active ? scope.selectedItems : filterDayFoodItems(snapshot.foods, this.filterQuery);
      const summary = computeDayViewSummary({
        items: summaryItems,
        drinks: state.drinks,
        mappings: state.mappings,
        endings: state.endings,
        macros: scope.active ? scope.macros : snapshot.macros,
        calorieType: snapshot.calorieType,
        calorieTargetKcal: state.calorieTargetKcal ?? snapshot.calorieTargetKcal ?? null
      });
      const drinkNote = summary.excludedDrinkCount > 0 ? `Excludes ${summary.excludedDrinkCount} ${summary.excludedDrinkCount === 1 ? "drink" : "drinks"}` : "Drinks excluded per settings";
      const fullDaySubHtml = isFiltered ? '<div class="sc-dv-summary-sub">Full day</div>' : "";
      const selectionBadgeHtml = scope.selectionLabel ? `<span class="sc-dv-selection-badge">${escapeHtml(scope.selectionLabel)}</span>` : "";
      const summaryHintHtml = isFiltered ? '<span class="sc-dv-count-hint">Filtered entries \xB7 macros &amp; saturated fat reflect full day</span>' : "";
      const targetPercentText = summary.calorieTargetPercent !== null ? `${summary.calorieTargetPercent}%` : "\u2014";
      const targetPercentClass = summary.calorieTargetPercent === null ? "" : summary.calorieTargetPercent > 100 ? " sc-dv-summary-value-red" : summary.calorieTargetPercent >= 85 ? " sc-dv-summary-value-green" : " sc-dv-summary-value-blue";
      const targetSubText = summary.calorieTargetKcal !== null ? `of ${formatCompactMetric(summary.calorieTargetKcal)} kcal${state.calorieTargetIsOverride ? " (override)" : ""}` : "No target detected";
      return `
      <section class="sc-dv-section" aria-label="Day Summary">
        <div class="sc-dv-toolbar">
          <div class="sc-dv-section-heading">
            <span>Summary</span>
            ${selectionBadgeHtml}
            ${summaryHintHtml}
          </div>
        </div>
        <div class="sc-dv-summary-grid">
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Weight eaten</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.weightEaten)))} g</div>
            <div class="sc-dv-summary-sub">${escapeHtml(drinkNote)}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Calories eaten</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.caloriesEaten)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">${summary.foodCount} ${summary.foodCount === 1 ? "food" : "foods"}</div>
          </div>
          <div class="sc-dv-summary-card sc-dv-summary-card-accent">
            <div class="sc-dv-summary-label">kcal/g</div>
            <div class="sc-dv-summary-value sc-dv-summary-value-blue">${escapeHtml(summary.kcalPerG)}</div>
            <div class="sc-dv-summary-sub">Energy density</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Total exercise</div>
            <div class="sc-dv-summary-value${summary.totalExercise > 0 ? " sc-dv-summary-value-green" : ""}">${escapeHtml(formatCompactMetric(Math.round(summary.totalExercise)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">${summary.exerciseCount} ${summary.exerciseCount === 1 ? "entry" : "entries"}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Net calories</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.netCalories)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">Eaten minus exercise</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Calorie target</div>
            <div class="sc-dv-summary-value${targetPercentClass}">${escapeHtml(targetPercentText)}</div>
            <div class="sc-dv-summary-sub">${escapeHtml(targetSubText)}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Saturated fat</div>
            <div class="sc-dv-summary-value">${escapeHtml(summary.macros.saturatedFat)}</div>
            ${fullDaySubHtml}
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Macronutrient ratios</div>
            <div class="sc-dv-macro-row">
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-fat"></span>Fat ${escapeHtml(summary.macros.fatPercent)}</span>
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-carbs"></span>Carbs ${escapeHtml(summary.macros.carbsPercent)}</span>
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-protein"></span>Protein ${escapeHtml(summary.macros.proteinPercent)}</span>
            </div>
            ${fullDaySubHtml}
          </div>
        </div>
      </section>
    `;
    }
    buildFoodRowHtml(entry, state, selection) {
      const { id, item } = entry;
      const isSelected = selection.selectedIds.has(id);
      const isCursor = selection.cursorId === id && selection.selectedIds.size > 0;
      const stateClasses = `${isSelected ? " is-selected" : ""}${isCursor ? " is-cursor" : ""}`;
      const rowAttrs = `data-dv-row-id="${escapeHtml(id)}" aria-selected="${isSelected ? "true" : "false"}"`;
      const kind = getEntryKind(item);
      const resolvedIcon = resolveEntryIcon({ kind, name: item.name }, state.icons);
      const fallbackIcon = state.icons.defaults[kind];
      const iconHtml = renderIconSpecHtml(resolvedIcon, {
        theme: state.theme,
        size: 16,
        resolveLucideSvg: state.resolveLucideSvg,
        fallbackSpec: fallbackIcon
      });
      if (kind === "note") {
        return `
        <tr class="sc-dv-food-row sc-dv-note-row${stateClasses}" ${rowAttrs}>
          <td class="sc-dv-col-time">${escapeHtml(item.time || "\u2014")}</td>
          <td class="sc-dv-col-name">
            <span class="sc-dv-name-wrap">
              ${iconHtml}
              <span class="sc-dv-name-text-group">
                <span class="sc-dv-kind-badge sc-dv-kind-note">Note</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
            </span>
          </td>
          <td class="sc-dv-col-num"></td>
          <td class="sc-dv-col-unit"></td>
          <td class="sc-dv-col-num"></td>
          <td class="sc-dv-col-unit"></td>
          <td class="sc-dv-filler-cell"></td>
        </tr>
      `;
      }
      if (kind === "exercise") {
        return `
        <tr class="sc-dv-food-row sc-dv-exercise-row${stateClasses}" ${rowAttrs}>
          <td class="sc-dv-col-time">${escapeHtml(item.time || "\u2014")}</td>
          <td class="sc-dv-col-name">
            <span class="sc-dv-name-wrap">
              ${iconHtml}
              <span class="sc-dv-name-text-group">
                <span class="sc-dv-kind-badge sc-dv-kind-exercise">Exercise</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
            </span>
          </td>
          <td class="sc-dv-col-num">${item.weight !== null ? escapeHtml(formatCompactMetric(item.weight)) : "\u2014"}</td>
          <td class="sc-dv-col-unit">${escapeHtml(item.weightType || "")}</td>
          <td class="sc-dv-col-num sc-dv-cal-exercise">${item.calories !== null ? escapeHtml(formatCompactMetric(item.calories)) : "\u2014"}</td>
          <td class="sc-dv-col-unit">${escapeHtml(item.calorieType || "kcal")}</td>
          <td class="sc-dv-filler-cell"></td>
        </tr>
      `;
      }
      return `
      <tr class="sc-dv-food-row${stateClasses}" ${rowAttrs}>
        <td class="sc-dv-col-time">${escapeHtml(item.time || "\u2014")}</td>
        <td class="sc-dv-col-name">
          <span class="sc-dv-name-wrap">
            ${iconHtml}
            <span>${escapeHtml(item.name)}</span>
          </span>
        </td>
        <td class="sc-dv-col-num">${item.weight !== null ? escapeHtml(formatCompactMetric(item.weight)) : "\u2014"}</td>
        <td class="sc-dv-col-unit">${escapeHtml(item.weightType || "\u2014")}</td>
        <td class="sc-dv-col-num">${item.calories !== null ? escapeHtml(formatCompactMetric(item.calories)) : "\u2014"}</td>
        <td class="sc-dv-col-unit">${escapeHtml(item.calorieType || "kcal")}</td>
        <td class="sc-dv-filler-cell"></td>
      </tr>
    `;
    }
    bindHeaderEvents(date, isoDate) {
      if (!this.containerEl) return;
      for (const btn of Array.from(
        this.containerEl.querySelectorAll("[data-dv-action]")
      )) {
        btn.addEventListener("click", () => {
          const action = btn.dataset.dvAction;
          if (action === "refresh") {
            this.callbacks?.onRefresh(date);
          } else if (action === "open-cronometer") {
            this.callbacks?.onOpenCronometerPage();
          } else if (action === "close") {
            this.callbacks?.onCloseTab(isoDate);
          } else if (action === "reset-widths") {
            this.callbacks?.onColumnWidthsChange(createDefaultDayViewColumnWidths());
          }
        });
      }
      const filterInput = this.containerEl.querySelector("[data-dv-filter]");
      if (filterInput) {
        filterInput.addEventListener("input", () => {
          this.filterQuery = filterInput.value;
          this.rerenderTableOnly();
        });
      }
    }
    bindSelectionToolbarEvents() {
      if (!this.containerEl) return;
      const clearBtn = this.containerEl.querySelector(
        '[data-dv-action="clear-selection"]'
      );
      if (clearBtn && !clearBtn.dataset.dvBound) {
        clearBtn.dataset.dvBound = "1";
        clearBtn.addEventListener("click", () => {
          this.runSelectCommand("none");
        });
      }
    }
    bindNutrientEvents(isoDate) {
      if (!this.containerEl) return;
      const nutrientsWrap = this.containerEl.querySelector("[data-dv-nutrients-wrap]");
      if (!nutrientsWrap) return;
      const configBtn = nutrientsWrap.querySelector(
        '[data-dv-action="open-nutrient-prefs"]'
      );
      if (configBtn && !configBtn.dataset.dvBound) {
        configBtn.dataset.dvBound = "1";
        configBtn.addEventListener("click", () => {
          this.callbacks?.onOpenNutrientPreferences?.();
        });
      }
      const getSelectionContext = () => {
        if (!this.lastState) return void 0;
        const scope = this.resolveSelectionScope(this.lastState);
        if (!scope.active || !scope.selectionLabel) return void 0;
        return {
          servings: scope.matchedServings,
          label: scope.selectionLabel
        };
      };
      for (const btn of Array.from(
        nutrientsWrap.querySelectorAll("[data-dv-nutrient-breakdown-group]")
      )) {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const groupId = btn.dataset.dvNutrientBreakdownGroup;
          if (!groupId) return;
          this.callbacks?.onOpenNutrientBreakdown?.(
            isoDate,
            groupId,
            void 0,
            getSelectionContext()
          );
        });
      }
      for (const rowEl of Array.from(
        nutrientsWrap.querySelectorAll("tr[data-dv-nutrient-row]")
      )) {
        rowEl.addEventListener("click", () => {
          const nutrientKey = rowEl.dataset.dvNutrientRow;
          const groupId = rowEl.dataset.dvNutrientRowGroup;
          if (!groupId || !nutrientKey) return;
          this.callbacks?.onOpenNutrientBreakdown?.(
            isoDate,
            groupId,
            nutrientKey,
            getSelectionContext()
          );
        });
      }
    }
    bindTableEvents() {
      if (!this.containerEl) return;
      for (const btn of Array.from(
        this.containerEl.querySelectorAll("[data-dv-sort]")
      )) {
        btn.addEventListener("click", () => {
          const key = btn.dataset.dvSort;
          if (!key) return;
          if (this.sortKey !== key) {
            this.sortKey = key;
            this.sortDir = "asc";
          } else if (this.sortDir === "asc") {
            this.sortDir = "desc";
          } else {
            this.sortKey = null;
            this.sortDir = "asc";
          }
          this.rerenderTableOnly();
        });
      }
      for (const rowEl of Array.from(
        this.containerEl.querySelectorAll("tr[data-dv-row-id]")
      )) {
        rowEl.addEventListener("mousedown", (ev) => {
          if (ev.shiftKey) {
            ev.preventDefault();
          }
        });
        rowEl.addEventListener("click", (ev) => {
          if (ev.button !== 0) return;
          const selObj = typeof window !== "undefined" ? window.getSelection() : null;
          if (!ev.shiftKey && !ev.ctrlKey && !ev.metaKey && selObj && selObj.toString().length > 0) {
            return;
          }
          const rowId = rowEl.dataset.dvRowId;
          if (!rowId || !this.lastState?.snapshot || !this.activeIsoDate) return;
          const visibleIds = this.getVisibleIndexedItems(this.lastState.snapshot).map((e) => e.id);
          const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
          const next = applyRowClickSelection(current, visibleIds, rowId, {
            shiftKey: ev.shiftKey,
            ctrlOrMetaKey: ev.ctrlKey || ev.metaKey
          });
          this.selectionByIso.set(this.activeIsoDate, next);
          this.rerenderSelectionDependentSections();
        });
        rowEl.addEventListener("contextmenu", (ev) => {
          const highlighted = typeof window !== "undefined" ? window.getSelection()?.toString().trim() : "";
          if (highlighted) return;
          const rowId = rowEl.dataset.dvRowId;
          if (!rowId || !this.lastState?.snapshot) return;
          const idx = Number.parseInt(rowId, 10);
          if (!Number.isInteger(idx) || idx < 0 || idx >= this.lastState.snapshot.foods.length) return;
          const entry = this.lastState.snapshot.foods[idx];
          if (!entry?.name) return;
          ev.preventDefault();
          ev.stopPropagation();
          this.openContextMenu(ev.clientX, ev.clientY, entry.name);
        });
      }
      for (const groupEl of Array.from(
        this.containerEl.querySelectorAll("tr[data-dv-group-row]")
      )) {
        groupEl.addEventListener("mousedown", (ev) => {
          if (ev.shiftKey) {
            ev.preventDefault();
          }
        });
        groupEl.addEventListener("click", (ev) => {
          if (ev.button !== 0 || !this.lastState?.snapshot || !this.activeIsoDate) return;
          const rawIds = groupEl.dataset.dvGroupIds || "";
          const groupRowIds = rawIds ? rawIds.split(",").filter(Boolean) : [];
          if (groupRowIds.length === 0) return;
          const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
          const next = applyGroupHeadingClickSelection(current, groupRowIds, {
            shiftKey: ev.shiftKey
          });
          this.selectionByIso.set(this.activeIsoDate, next);
          this.rerenderSelectionDependentSections();
        });
      }
      for (const img of Array.from(
        this.containerEl.querySelectorAll("img.sc-entry-icon-img")
      )) {
        img.addEventListener("error", () => {
          const wrap = img.closest("[data-sc-icon-fallback-html]");
          const fallbackHtml = wrap?.dataset.scIconFallbackHtml;
          if (wrap && fallbackHtml) {
            wrap.innerHTML = fallbackHtml;
          }
        });
      }
      for (const handle of Array.from(
        this.containerEl.querySelectorAll("[data-dv-col-resize]")
      )) {
        const colKey = handle.dataset.dvColResize;
        if (!colKey || !DAY_VIEW_COLUMN_BOUNDS[colKey]) continue;
        handle.addEventListener("dblclick", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!this.lastState) return;
          const nextWidths = {
            ...this.lastState.columnWidths,
            [colKey]: DAY_VIEW_COLUMN_BOUNDS[colKey].defaultWidth
          };
          this.callbacks?.onColumnWidthsChange(nextWidths);
        });
        handle.addEventListener("mousedown", (ev) => {
          if (ev.button !== 0 || !this.lastState || !this.containerEl) return;
          ev.preventDefault();
          ev.stopPropagation();
          this.clearActiveResize();
          const colEl = this.containerEl.querySelector(
            `col[data-dv-col="${colKey}"]`
          );
          const tableEl = this.containerEl.querySelector("[data-dv-table]");
          const startX = ev.clientX;
          const startWidth = this.lastState.columnWidths[colKey];
          const workingWidths = { ...this.lastState.columnWidths };
          handle.classList.add("is-resizing");
          document.body.style.cursor = "col-resize";
          const onMove = (moveEv) => {
            const nextWidth = clampDayViewColumnWidth(
              colKey,
              startWidth + (moveEv.clientX - startX),
              startWidth
            );
            workingWidths[colKey] = nextWidth;
            if (colEl) {
              colEl.style.width = `${nextWidth}px`;
            }
            if (tableEl) {
              tableEl.style.minWidth = `${computeTotalTableWidth(workingWidths)}px`;
            }
          };
          const cleanup = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            handle.classList.remove("is-resizing");
            document.body.style.cursor = "";
          };
          const onUp = () => {
            cleanup();
            if (this.activeResizeCleanup === cleanup) {
              this.activeResizeCleanup = null;
            }
            if (workingWidths[colKey] !== startWidth) {
              this.callbacks?.onColumnWidthsChange(workingWidths);
            }
          };
          this.activeResizeCleanup = cleanup;
          document.addEventListener("mousemove", onMove);
          document.addEventListener("mouseup", onUp);
        });
      }
    }
    handleWindowKeyDown(ev) {
      if (this.contextMenuEl) {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeContextMenu();
        }
        return;
      }
      if (this.patternModalEl) {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          this.closePatternModal();
        }
        return;
      }
      if (!this.lastState?.visible || !this.lastState.date || !this.lastState.snapshot || !this.activeIsoDate) {
        return;
      }
      if (document.getElementById("cronometer-wb-about-modal") || document.getElementById("cronometer-sc-nutrient-breakdown-modal")) {
        return;
      }
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT" || activeEl.isContentEditable)) {
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === "a") {
        ev.preventDefault();
        this.runSelectCommand("all");
        return;
      }
      if (ev.key === "Escape") {
        const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
        if (current.selectedIds.size > 0) {
          ev.preventDefault();
          this.runSelectCommand("none");
        }
        return;
      }
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        const visibleIds = this.getVisibleIndexedItems(this.lastState.snapshot).map((e) => e.id);
        if (visibleIds.length === 0) return;
        ev.preventDefault();
        const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
        const next = applyArrowKeySelection(
          current,
          visibleIds,
          ev.key === "ArrowDown" ? "down" : "up",
          { shiftKey: ev.shiftKey }
        );
        this.selectionByIso.set(this.activeIsoDate, next);
        this.rerenderSelectionDependentSections();
        if (next.cursorId && this.containerEl) {
          const cursorRow = this.containerEl.querySelector(
            `tr[data-dv-row-id="${CSS.escape(next.cursorId)}"]`
          );
          cursorRow?.scrollIntoView({ block: "nearest" });
        }
      }
    }
    openPatternModal() {
      const state = this.lastState;
      if (!state?.visible || !state.snapshot || !this.activeIsoDate) return;
      this.closePatternModal();
      const isoDate = this.activeIsoDate;
      const snapshot = state.snapshot;
      const visibleItems = this.getVisibleIndexedItems(snapshot);
      const overlay = document.createElement("div");
      overlay.id = "cronometer-dv-pattern-modal";
      overlay.dataset.theme = state.theme;
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-labelledby", "cronometer-dv-pattern-title");
      overlay.innerHTML = `
      <div class="sc-dvp-dialog">
        <h3 id="cronometer-dv-pattern-title" class="sc-dvp-title">Select rows by pattern</h3>
        <div class="sc-dvp-hint">
          Case-insensitive match against food name, meal group, or time. Use <code>*</code> (any characters) or <code>?</code> (single character), or enter plain text to match anywhere.
        </div>
        <input
          type="text"
          class="sc-dvp-input"
          data-dvp-input
          placeholder="e.g. *oat*, breakfast, or protein"
          value="${escapeHtml(this.lastPatternQuery)}"
        />
        <label class="sc-dvp-check">
          <input type="checkbox" data-dvp-additive />
          <span>Add to current selection</span>
        </label>
        <div class="sc-dvp-preview" data-dvp-preview></div>
        <div class="sc-dvp-footer">
          <button type="button" class="sc-dvp-btn" data-dvp-action="cancel">Cancel</button>
          <button type="button" class="sc-dvp-btn sc-dvp-btn-primary" data-dvp-action="apply">Select</button>
        </div>
      </div>
    `;
      const inputEl = overlay.querySelector("[data-dvp-input]");
      const additiveEl = overlay.querySelector("[data-dvp-additive]");
      const previewEl = overlay.querySelector("[data-dvp-preview]");
      const updatePreview = () => {
        const pattern = inputEl?.value ?? "";
        if (!previewEl) return;
        if (!pattern.trim()) {
          previewEl.textContent = `Enter a pattern to match from ${visibleItems.length} visible ${visibleItems.length === 1 ? "item" : "items"}.`;
          return;
        }
        const matchCount = visibleItems.filter(
          (entry) => itemMatchesSelectionPattern(entry.item, pattern)
        ).length;
        previewEl.textContent = `Matches ${matchCount} of ${visibleItems.length} visible ${visibleItems.length === 1 ? "item" : "items"}`;
      };
      const applyPattern = () => {
        const pattern = inputEl?.value ?? "";
        this.lastPatternQuery = pattern;
        const additive = Boolean(additiveEl?.checked);
        const current = this.getSelectionState(isoDate, snapshot);
        const { nextState } = selectRowsByPattern(current, visibleItems, pattern, { additive });
        this.selectionByIso.set(isoDate, nextState);
        this.closePatternModal();
        this.rerenderSelectionDependentSections();
      };
      inputEl?.addEventListener("input", updatePreview);
      inputEl?.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          applyPattern();
        }
      });
      overlay.querySelector('[data-dvp-action="cancel"]')?.addEventListener("click", () => this.closePatternModal());
      overlay.querySelector('[data-dvp-action="apply"]')?.addEventListener("click", applyPattern);
      overlay.addEventListener("mousedown", (ev) => {
        if (ev.target === overlay) {
          this.closePatternModal();
        }
      });
      document.body.appendChild(overlay);
      this.patternModalEl = overlay;
      updatePreview();
      inputEl?.focus();
      inputEl?.select();
    }
    closePatternModal() {
      if (!this.patternModalEl) return;
      this.patternModalEl.remove();
      this.patternModalEl = null;
    }
    openContextMenu(clientX, clientY, entryName) {
      this.closeContextMenu();
      const theme = this.lastState?.theme ?? "light";
      const menu = document.createElement("div");
      menu.id = "cronometer-wb-dv-context-menu";
      menu.dataset.theme = theme;
      menu.setAttribute("role", "menu");
      menu.style.left = `${clientX}px`;
      menu.style.top = `${clientY}px`;
      menu.innerHTML = `
      <div class="sc-dv-ctx-header" title="${escapeHtml(entryName)}">${escapeHtml(entryName)}</div>
      <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="define-icon">
        <span>Define Icon</span>
      </button>
    `;
      const defineBtn = menu.querySelector('[data-dv-ctx-action="define-icon"]');
      defineBtn?.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeContextMenu();
        this.callbacks?.onDefineIcon?.(entryName);
      });
      document.body.appendChild(menu);
      this.contextMenuEl = menu;
      const rect = menu.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      menu.style.left = `${Math.max(8, Math.min(clientX, maxLeft))}px`;
      menu.style.top = `${Math.max(8, Math.min(clientY, maxTop))}px`;
      const onOutsideMouseDown = (ev) => {
        if (this.contextMenuEl && !this.contextMenuEl.contains(ev.target)) {
          this.closeContextMenu();
        }
      };
      const onScrollOrResize = () => {
        this.closeContextMenu();
      };
      document.addEventListener("mousedown", onOutsideMouseDown, true);
      document.addEventListener("scroll", onScrollOrResize, true);
      window.addEventListener("resize", onScrollOrResize);
      this.contextMenuCleanup = () => {
        document.removeEventListener("mousedown", onOutsideMouseDown, true);
        document.removeEventListener("scroll", onScrollOrResize, true);
        window.removeEventListener("resize", onScrollOrResize);
      };
    }
    closeContextMenu() {
      if (this.contextMenuCleanup) {
        this.contextMenuCleanup();
        this.contextMenuCleanup = null;
      }
      if (this.contextMenuEl) {
        this.contextMenuEl.remove();
        this.contextMenuEl = null;
      }
    }
    rerenderSelectionDependentSections() {
      if (!this.containerEl || !this.lastState) return;
      this.captureCurrentScroll();
      this.clearActiveResize();
      this.closeContextMenu();
      const state = this.lastState;
      const scope = this.resolveSelectionScope(state);
      const selectionToolbar = this.containerEl.querySelector(
        "[data-dv-selection-toolbar]"
      );
      if (selectionToolbar) {
        selectionToolbar.innerHTML = this.buildSelectionToolbarHtml(state);
        this.bindSelectionToolbarEvents();
      }
      const tableWrap = this.containerEl.querySelector("[data-dv-table-wrap]");
      if (tableWrap) {
        tableWrap.innerHTML = this.buildFoodsTableHtml(state, scope);
        this.bindTableEvents();
        if (this.activeIsoDate) {
          const saved = this.scrollPositions.get(this.activeIsoDate);
          if (saved) {
            tableWrap.scrollLeft = saved.tableScrollLeft;
          }
        }
      }
      const countHint = this.containerEl.querySelector("[data-dv-count-hint]");
      if (countHint) {
        countHint.textContent = this.formatCountHint(state.snapshot);
      }
      const summaryWrap = this.containerEl.querySelector("[data-dv-summary-wrap]");
      if (summaryWrap) {
        summaryWrap.innerHTML = this.buildSummarySectionHtml(state, scope);
      }
      const nutrientsWrap = this.containerEl.querySelector("[data-dv-nutrients-wrap]");
      if (nutrientsWrap && this.activeIsoDate) {
        const groupsCount = scope.nutrientsState?.computation?.groups.length ?? 0;
        const cols = computeNutrientMasonryColumnCount(
          this.getAvailableNutrientsWidth(state),
          groupsCount
        );
        this.lastNutrientColumnCount = cols;
        nutrientsWrap.innerHTML = buildDayViewNutrientsSectionHtml(
          scope.nutrientsState,
          Boolean(state.snapshot && state.snapshot.foodCount > 0),
          cols,
          scope.selectionLabel
        );
        this.bindNutrientEvents(this.activeIsoDate);
      }
      if (this.activeIsoDate) {
        this.restoreScroll(this.activeIsoDate);
      }
      this.notifySelectionChange(scope.selectedCount);
    }
    rerenderTableOnly() {
      this.rerenderSelectionDependentSections();
    }
    getAvailableNutrientsWidth(state) {
      const measured = this.containerEl?.clientWidth ?? 0;
      const viewportFallback = typeof window !== "undefined" ? Math.max(0, window.innerWidth - state.leftOffset) : 0;
      const containerWidth = measured > 0 ? measured : viewportFallback;
      return Math.max(0, containerWidth - 58);
    }
    handleContainerResize() {
      if (!this.containerEl || this.containerEl.style.display === "none" || !this.lastState?.visible) {
        return;
      }
      const scope = this.resolveSelectionScope(this.lastState);
      const groupsCount = scope.nutrientsState?.computation?.groups.length ?? 0;
      if (groupsCount <= 1) return;
      const nextCols = computeNutrientMasonryColumnCount(
        this.getAvailableNutrientsWidth(this.lastState),
        groupsCount
      );
      if (nextCols === this.lastNutrientColumnCount) return;
      this.lastNutrientColumnCount = nextCols;
      const nutrientsWrap = this.containerEl.querySelector("[data-dv-nutrients-wrap]");
      if (!nutrientsWrap) return;
      this.captureCurrentScroll();
      nutrientsWrap.innerHTML = buildDayViewNutrientsSectionHtml(
        scope.nutrientsState,
        Boolean(this.lastState.snapshot && this.lastState.snapshot.foodCount > 0),
        nextCols,
        scope.selectionLabel
      );
      if (this.activeIsoDate) {
        this.bindNutrientEvents(this.activeIsoDate);
        this.restoreScroll(this.activeIsoDate);
      }
    }
    captureCurrentScroll() {
      if (!this.containerEl || this.containerEl.style.display === "none" || !this.activeIsoDate) {
        return;
      }
      const bodyEl = this.containerEl.querySelector("[data-dv-body]");
      if (!bodyEl) return;
      const tableWrap = this.containerEl.querySelector("[data-dv-table-wrap]");
      this.scrollPositions.set(this.activeIsoDate, {
        bodyScrollTop: bodyEl.scrollTop,
        tableScrollLeft: tableWrap?.scrollLeft ?? 0
      });
    }
    bindScrollTracking(isoDate) {
      if (!this.containerEl) return;
      const bodyEl = this.containerEl.querySelector("[data-dv-body]");
      const tableWrap = this.containerEl.querySelector("[data-dv-table-wrap]");
      const save = () => {
        if (this.activeIsoDate !== isoDate) return;
        this.scrollPositions.set(isoDate, {
          bodyScrollTop: bodyEl?.scrollTop ?? 0,
          tableScrollLeft: tableWrap?.scrollLeft ?? 0
        });
      };
      bodyEl?.addEventListener("scroll", save, { passive: true });
      tableWrap?.addEventListener("scroll", save, { passive: true });
    }
    restoreScroll(isoDate) {
      if (!this.containerEl) return;
      const saved = this.scrollPositions.get(isoDate);
      if (!saved) return;
      const bodyEl = this.containerEl.querySelector("[data-dv-body]");
      const tableWrap = this.containerEl.querySelector("[data-dv-table-wrap]");
      const apply = () => {
        if (this.activeIsoDate !== isoDate) return;
        if (bodyEl) {
          bodyEl.scrollTop = saved.bodyScrollTop;
        }
        if (tableWrap) {
          tableWrap.scrollLeft = saved.tableScrollLeft;
        }
      };
      apply();
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function" && saved.bodyScrollTop > 0 && bodyEl && bodyEl.scrollTop !== saved.bodyScrollTop) {
        window.requestAnimationFrame(() => apply());
      }
    }
  };

  // extension-src/cronometer/iconCatalogService.ts
  var LUCIDE_CDN_CACHE_KEY = "sc_lucide_cdn_cache";
  function filterLucideEntries(entries, query, limit = 120) {
    const tokens = String(query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      return {
        items: entries.slice(0, limit),
        totalMatches: entries.length
      };
    }
    const exact = [];
    const prefix = [];
    const nameHit = [];
    const tagHit = [];
    const joined = tokens.join("-");
    for (const entry of entries) {
      let matchesAll = true;
      for (const token of tokens) {
        if (!entry.searchText.includes(token)) {
          matchesAll = false;
          break;
        }
      }
      if (!matchesAll) continue;
      if (entry.name === joined || entry.name === tokens[0]) {
        exact.push(entry);
      } else if (entry.name.startsWith(joined) || entry.name.startsWith(tokens[0])) {
        prefix.push(entry);
      } else if (tokens.every((t) => entry.name.includes(t))) {
        nameHit.push(entry);
      } else {
        tagHit.push(entry);
      }
    }
    const combined = [...exact, ...prefix, ...nameHit, ...tagHit];
    return {
      items: combined.slice(0, limit),
      totalMatches: combined.length
    };
  }
  function filterEmojiEntries(entries, query, limit = 160) {
    const tokens = String(query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      return {
        items: entries.slice(0, limit),
        totalMatches: entries.length
      };
    }
    const labelHit = [];
    const tagHit = [];
    for (const entry of entries) {
      let matchesAll = true;
      for (const token of tokens) {
        if (!entry.searchText.includes(token)) {
          matchesAll = false;
          break;
        }
      }
      if (!matchesAll) continue;
      if (tokens.every((t) => entry.label.includes(t))) {
        labelHit.push(entry);
      } else {
        tagHit.push(entry);
      }
    }
    const combined = [...labelHit, ...tagHit];
    return {
      items: combined.slice(0, limit),
      totalMatches: combined.length
    };
  }
  var IconCatalogService = class {
    constructor(storage, messageBus) {
      this.lucideLoaded = false;
      this.lucideLoadPromise = null;
      this.lucideError = null;
      this.emojiLoaded = false;
      this.emojiLoadPromise = null;
      this.emojiError = null;
      this.refreshingCdn = false;
      this.bundledVersion = "1.96.0";
      this.bundledLucideEntries = [];
      this.mergedLucideEntries = [];
      this.bundledSvgMap = /* @__PURE__ */ new Map();
      this.cdnSvgMap = /* @__PURE__ */ new Map();
      this.pendingSvgFetches = /* @__PURE__ */ new Map();
      this.cdnTagsMap = {};
      this.cdnRefreshedAt = null;
      this.extraCdnCount = 0;
      this.emojiEntries = [];
      this.listeners = /* @__PURE__ */ new Set();
      this.storage = storage;
      this.messageBus = messageBus;
    }
    onChange(listener) {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    }
    getStatus() {
      return {
        lucideLoaded: this.lucideLoaded,
        emojiLoaded: this.emojiLoaded,
        lucideError: this.lucideError,
        emojiError: this.emojiError,
        bundledVersion: this.bundledVersion,
        totalLucideCount: this.mergedLucideEntries.length,
        totalEmojiCount: this.emojiEntries.length,
        cdnRefreshedAt: this.cdnRefreshedAt,
        extraCdnCount: this.extraCdnCount,
        refreshingCdn: this.refreshingCdn
      };
    }
    getLucideInnerSvg(name) {
      return this.bundledSvgMap.get(name) ?? this.cdnSvgMap.get(name) ?? BUILTIN_LUCIDE_INNER_SVGS[name] ?? null;
    }
    async ensureLucideLoaded() {
      if (this.lucideLoaded) return;
      if (this.lucideLoadPromise) return this.lucideLoadPromise;
      this.lucideError = null;
      this.lucideLoadPromise = (async () => {
        try {
          const [bundledFile, stored] = await Promise.all([
            this.fetchBundledAsset("data/lucide-catalog.json"),
            this.storage.get([
              LUCIDE_CDN_CACHE_KEY
            ])
          ]);
          if (!bundledFile || !Array.isArray(bundledFile.icons) || bundledFile.icons.length === 0) {
            throw new Error("Bundled data/lucide-catalog.json is missing or empty.");
          }
          if (bundledFile.version) {
            this.bundledVersion = String(bundledFile.version);
          }
          const bundledList = [];
          this.bundledSvgMap.clear();
          for (const row of bundledFile.icons) {
            if (!Array.isArray(row) || row.length < 3) continue;
            const [name, tags, innerSvg] = row;
            if (!isValidLucideIconName(name) || typeof innerSvg !== "string") continue;
            const tagsStr = typeof tags === "string" ? tags : "";
            this.bundledSvgMap.set(name, innerSvg);
            bundledList.push({
              name,
              tags: tagsStr,
              searchText: `${name} ${tagsStr}`.toLowerCase(),
              fromCdnOnly: false
            });
          }
          this.bundledLucideEntries = bundledList;
          const cache = stored[LUCIDE_CDN_CACHE_KEY];
          if (cache && typeof cache === "object") {
            this.cdnRefreshedAt = typeof cache.fetchedAt === "string" ? cache.fetchedAt : null;
            if (cache.tags && typeof cache.tags === "object") {
              this.cdnTagsMap = cache.tags;
            }
            if (cache.svgs && typeof cache.svgs === "object") {
              for (const [k, v] of Object.entries(cache.svgs)) {
                const safe = sanitizeLucideInnerSvg(v);
                if (isValidLucideIconName(k) && safe) {
                  this.cdnSvgMap.set(k, safe);
                }
              }
            }
          }
          this.rebuildMergedLucideList();
          this.lucideLoaded = true;
          this.lucideError = null;
          this.emitChange();
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.lucideError = `Could not load bundled Lucide catalog (${message}).`;
          console.warn("[IconCatalog] Failed to load bundled Lucide catalog:", err);
          this.emitChange();
        } finally {
          this.lucideLoadPromise = null;
        }
      })();
      return this.lucideLoadPromise;
    }
    async ensureEmojiLoaded() {
      if (this.emojiLoaded) return;
      if (this.emojiLoadPromise) return this.emojiLoadPromise;
      this.emojiError = null;
      this.emojiLoadPromise = (async () => {
        try {
          const bundledFile = await this.fetchBundledAsset(
            "data/emoji-catalog.json"
          );
          if (!bundledFile || !Array.isArray(bundledFile.emojis) || bundledFile.emojis.length === 0) {
            throw new Error("Bundled data/emoji-catalog.json is missing or empty.");
          }
          const list = [];
          for (const row of bundledFile.emojis) {
            if (!Array.isArray(row) || row.length < 2) continue;
            const [unicode, label, tags] = row;
            if (typeof unicode !== "string" || typeof label !== "string") continue;
            const cleanLabel = label.toLowerCase();
            const cleanTags = typeof tags === "string" ? tags.toLowerCase() : "";
            list.push({
              unicode,
              label: cleanLabel,
              tags: cleanTags,
              searchText: `${unicode} ${cleanLabel} ${cleanTags}`
            });
          }
          this.emojiEntries = list;
          this.emojiLoaded = true;
          this.emojiError = null;
          this.emitChange();
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.emojiError = `Could not load bundled emoji catalog (${message}).`;
          console.warn("[IconCatalog] Failed to load bundled emoji catalog:", err);
          this.emitChange();
        } finally {
          this.emojiLoadPromise = null;
        }
      })();
      return this.emojiLoadPromise;
    }
    async ensureLucideSvg(name) {
      if (!isValidLucideIconName(name)) return null;
      const immediate = this.getLucideInnerSvg(name);
      if (immediate) return immediate;
      if (!this.lucideLoaded) {
        await this.ensureLucideLoaded();
        const afterLoad = this.getLucideInnerSvg(name);
        if (afterLoad) return afterLoad;
      }
      const inflight = this.pendingSvgFetches.get(name);
      if (inflight) return inflight;
      const req = (async () => {
        try {
          const res = await this.messageBus.sendRuntimeMessage({
            action: "fetch_lucide_svg",
            name
          });
          const safeInner = res?.success ? sanitizeLucideInnerSvg(res.innerSvg) : null;
          if (!safeInner) return null;
          this.cdnSvgMap.set(name, safeInner);
          await this.persistCdnCache();
          this.emitChange();
          return safeInner;
        } catch (err) {
          console.warn(`[IconCatalog] Failed to fetch Lucide SVG "${name}" from CDN:`, err);
          return null;
        } finally {
          this.pendingSvgFetches.delete(name);
        }
      })();
      this.pendingSvgFetches.set(name, req);
      return req;
    }
    async refreshLucideFromCdn() {
      await this.ensureLucideLoaded();
      this.refreshingCdn = true;
      this.emitChange();
      try {
        const res = await this.messageBus.sendRuntimeMessage({
          action: "fetch_lucide_tags"
        });
        if (!res?.success || !res.tags) {
          throw new Error(res?.error || "Could not fetch latest Lucide tags from jsDelivr.");
        }
        this.cdnTagsMap = res.tags;
        this.cdnRefreshedAt = res.fetchedAt || (/* @__PURE__ */ new Date()).toISOString();
        this.rebuildMergedLucideList();
        await this.persistCdnCache();
        return {
          totalCount: this.mergedLucideEntries.length,
          addedCount: this.extraCdnCount,
          fetchedAt: this.cdnRefreshedAt
        };
      } finally {
        this.refreshingCdn = false;
        this.emitChange();
      }
    }
    searchLucide(query, limit = 120) {
      return filterLucideEntries(this.mergedLucideEntries, query, limit);
    }
    searchEmoji(query, limit = 160) {
      return filterEmojiEntries(this.emojiEntries, query, limit);
    }
    dispose() {
      this.listeners.clear();
      this.pendingSvgFetches.clear();
    }
    rebuildMergedLucideList() {
      const byName = /* @__PURE__ */ new Map();
      for (const entry of this.bundledLucideEntries) {
        const cdnTags = this.cdnTagsMap[entry.name];
        if (Array.isArray(cdnTags) && cdnTags.length > 0) {
          const mergedTags = cdnTags.join(" ");
          byName.set(entry.name, {
            name: entry.name,
            tags: mergedTags,
            searchText: `${entry.name} ${mergedTags}`.toLowerCase(),
            fromCdnOnly: false
          });
        } else {
          byName.set(entry.name, entry);
        }
      }
      let extra = 0;
      for (const [name, tags] of Object.entries(this.cdnTagsMap)) {
        if (!isValidLucideIconName(name) || byName.has(name)) continue;
        const tagsStr = Array.isArray(tags) ? tags.join(" ") : "";
        byName.set(name, {
          name,
          tags: tagsStr,
          searchText: `${name} ${tagsStr}`.toLowerCase(),
          fromCdnOnly: true
        });
        extra += 1;
      }
      this.extraCdnCount = extra;
      this.mergedLucideEntries = Array.from(byName.values()).sort(
        (a, b) => a.name.localeCompare(b.name)
      );
    }
    async persistCdnCache() {
      const svgsObj = {};
      for (const [k, v] of this.cdnSvgMap.entries()) {
        svgsObj[k] = v;
      }
      const payload = {
        fetchedAt: this.cdnRefreshedAt ?? void 0,
        tags: this.cdnTagsMap,
        svgs: svgsObj
      };
      await this.storage.set({ [LUCIDE_CDN_CACHE_KEY]: payload });
    }
    async fetchBundledAsset(assetPath) {
      const url = getChromeApi()?.runtime?.getURL(assetPath);
      if (!url) return null;
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} loading ${assetPath}`);
      }
      return await response.json();
    }
    emitChange() {
      for (const listener of this.listeners) {
        listener();
      }
    }
  };

  // extension-src/grocery/xlsxBuilder.ts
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
    const encoder = new TextEncoder();
    const now = /* @__PURE__ */ new Date();
    const dosTime = (now.getHours() & 31) << 11 | (now.getMinutes() & 63) << 5 | now.getSeconds() >> 1 & 31;
    const dosDate = (Math.max(now.getFullYear(), 1980) - 1980 & 127) << 9 | (now.getMonth() + 1 & 15) << 5 | now.getDate() & 31;
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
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
      localParts.push(localHeader, fileData);
      centralParts.push(centralHeader);
      offset += localHeader.length + fileData.length;
    }
    const centralDirSize = centralParts.reduce((acc, part) => acc + part.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 101010256, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralDirSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);
    const output = new Uint8Array(offset + centralDirSize + eocd.length);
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

  // extension-src/cronometer/nutrientSpreadsheetExporter.ts
  function escapeXml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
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
  function sanitizeSheetTabName(raw) {
    const cleaned = raw.replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim();
    return (cleaned || "Nutrients").slice(0, 31);
  }
  function sanitizeTsvCell(raw) {
    return raw.replace(/[\t\r\n]+/g, " ").trim();
  }
  function roundNum(value, decimals = 4) {
    if (!Number.isFinite(value)) return 0;
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor) / factor;
  }
  function formatNutrientExportFileName(dateIso, scopeLabel, ext = "xlsx") {
    const slug = scopeLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const cleanDate = dateIso.replace(/[^0-9-]/g, "") || "day";
    return sanitizeFileName(`cronometer-nutrients-${slug || "all"}-${cleanDate}.${ext}`);
  }
  function formatGoogleSheetTitle(scopeLabel, dateIso, now = /* @__PURE__ */ new Date()) {
    const cleanScope = String(scopeLabel || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
    const cleanDate = String(dateIso || "").replace(/[^0-9-]/g, "") || "day";
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    return `Cronometer ${cleanScope || "Nutrients"} ${cleanDate} ${hh}${mm}`.slice(0, 120);
  }
  function buildNutrientBreakdownTsv(breakdown, dateLabel) {
    const n = breakdown.nutrient;
    const secondColHeader = breakdown.mode === "grouped" ? "Servings" : "Time";
    const lines = [
      [
        sanitizeTsvCell(`${n.name} (${n.unit}) \u2014 ${dateLabel}`),
        "",
        "",
        "",
        "",
        ""
      ].join("	"),
      [
        "Food",
        secondColHeader,
        "Weight (g)",
        `${n.name} (${n.unit})`,
        "% of Total",
        "% of RDA"
      ].join("	")
    ];
    for (const row of breakdown.rows) {
      const secondCol = breakdown.mode === "grouped" ? String(row.servingCount) : row.times[0] || "";
      lines.push(
        [
          sanitizeTsvCell(row.foodName),
          sanitizeTsvCell(secondCol),
          String(roundNum(row.grams, 2)),
          String(roundNum(row.amount, 4)),
          row.percentOfTotal !== null ? `${roundNum(row.percentOfTotal, 1)}%` : "",
          row.percentOfRda !== null ? `${roundNum(row.percentOfRda, 1)}%` : ""
        ].join("	")
      );
    }
    lines.push(
      [
        "Total",
        String(breakdown.rows.length),
        String(roundNum(breakdown.totalGrams, 2)),
        String(roundNum(breakdown.totalAmount, 4)),
        breakdown.totalAmount > 0 ? "100%" : "",
        n.percentRda !== null ? `${roundNum(n.percentRda, 1)}%` : ""
      ].join("	")
    );
    if (n.rda !== null || n.max !== null) {
      lines.push(
        [
          "Target (RDA / Max)",
          "",
          "",
          n.rda !== null ? String(roundNum(n.rda, 4)) : "",
          n.max !== null ? `Max ${roundNum(n.max, 4)} ${n.unit}` : "",
          ""
        ].join("	")
      );
    }
    return lines.join("\n");
  }
  function buildNutrientGroupMatrixTsv(matrix, dateLabel, valueMode = "amount", includedRowIds) {
    const secondColHeader = matrix.mode === "grouped" ? "Servings" : "Time";
    const modeSuffix = valueMode === "percentTotal" ? " (% Total)" : valueMode === "percentRda" ? " (% RDA)" : "";
    const headerRow = [
      "Food",
      secondColHeader,
      "Weight (g)",
      ...matrix.nutrients.map(
        (n) => sanitizeTsvCell(valueMode === "amount" ? `${n.name} (${n.unit})` : `${n.name}${modeSuffix}`)
      )
    ];
    const lines = [
      sanitizeTsvCell(`${matrix.label}${modeSuffix} \u2014 ${dateLabel}`),
      headerRow.join("	")
    ];
    const visibleRows = includedRowIds ? matrix.rows.filter((r) => includedRowIds.has(r.id)) : matrix.rows;
    for (const row of visibleRows) {
      const secondCol = matrix.mode === "grouped" ? String(row.servingCount) : row.times[0] || "";
      const cells = matrix.nutrients.map((n) => {
        const amount = row.values[n.key] ?? 0;
        if (valueMode === "percentTotal") {
          return n.amount > 1e-9 ? `${roundNum(amount / n.amount * 100, 1)}%` : "";
        }
        if (valueMode === "percentRda") {
          return n.rda !== null && n.rda > 0 ? `${roundNum(amount / n.rda * 100, 1)}%` : "";
        }
        return String(roundNum(amount, 4));
      });
      lines.push(
        [sanitizeTsvCell(row.foodName), sanitizeTsvCell(secondCol), String(roundNum(row.grams, 2)), ...cells].join(
          "	"
        )
      );
    }
    lines.push(
      [
        "Total",
        String(visibleRows.length),
        String(roundNum(matrix.totalGrams, 2)),
        ...matrix.nutrients.map((n) => {
          if (valueMode === "percentTotal") return n.amount > 1e-9 ? "100%" : "";
          if (valueMode === "percentRda") {
            return n.percentRda !== null ? `${roundNum(n.percentRda, 1)}%` : "";
          }
          return String(roundNum(n.amount, 4));
        })
      ].join("	")
    );
    lines.push(
      [
        "RDA",
        "",
        "",
        ...matrix.nutrients.map((n) => n.rda !== null ? String(roundNum(n.rda, 4)) : "")
      ].join("	")
    );
    lines.push(
      [
        "% of RDA",
        "",
        "",
        ...matrix.nutrients.map((n) => n.percentRda !== null ? `${roundNum(n.percentRda, 1)}%` : "")
      ].join("	")
    );
    return lines.join("\n");
  }
  function buildWorksheetXml(sheet) {
    const colsXml = sheet.colWidths.map(
      (width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
    ).join("");
    const rowsXml = sheet.rows.map((cells, rowIdx) => {
      const r = rowIdx + 1;
      const cellsXml = cells.map((cell, colIdx) => {
        const ref = `${toExcelColName(colIdx)}${r}`;
        if (cell.kind === "number") {
          return `<c r="${ref}" s="${cell.styleIndex}"><v>${cell.value}</v></c>`;
        }
        if (cell.kind === "formula") {
          return `<c r="${ref}" s="${cell.styleIndex}"><f>${escapeXml(String(cell.value))}</f></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="${cell.styleIndex}"><is><t xml:space="preserve">${escapeXml(
          String(cell.value)
        )}</t></is></c>`;
      }).join("");
      return `<row r="${r}">${cellsXml}</row>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${colsXml}</cols><sheetData>${rowsXml}</sheetData></worksheet>`;
  }
  function buildStylesXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.##"/><numFmt numFmtId="165" formatCode="0.0%"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/><xf numFmtId="165" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/></cellXfs></styleSheet>';
  }
  function buildSingleBreakdownSheet(breakdown, dateLabel) {
    const n = breakdown.nutrient;
    const secondColHeader = breakdown.mode === "grouped" ? "Servings" : "Time";
    const rows = [
      [{ kind: "text", value: `${n.name} (${n.unit}) \u2014 ${dateLabel}`, styleIndex: 1 }],
      [
        { kind: "text", value: "Food", styleIndex: 2 },
        { kind: "text", value: secondColHeader, styleIndex: 2 },
        { kind: "text", value: "Weight (g)", styleIndex: 2 },
        { kind: "text", value: `${n.name} (${n.unit})`, styleIndex: 2 },
        { kind: "text", value: "% of Total", styleIndex: 2 },
        { kind: "text", value: "% of RDA", styleIndex: 2 }
      ]
    ];
    const firstDataRow = 3;
    const lastDataRow = firstDataRow + breakdown.rows.length - 1;
    const totalRowNum = lastDataRow + 1;
    const rdaRowNum = totalRowNum + 1;
    for (let i = 0; i < breakdown.rows.length; i += 1) {
      const item = breakdown.rows[i];
      const r = firstDataRow + i;
      const secondCell = breakdown.mode === "grouped" ? { kind: "number", value: item.servingCount, styleIndex: 3 } : { kind: "text", value: item.times[0] || "", styleIndex: 0 };
      rows.push([
        { kind: "text", value: item.foodName, styleIndex: 0 },
        secondCell,
        { kind: "number", value: roundNum(item.grams, 2), styleIndex: 3 },
        { kind: "number", value: roundNum(item.amount, 4), styleIndex: 3 },
        {
          kind: "formula",
          value: `IF(D${totalRowNum}>0,D${r}/D${totalRowNum},0)`,
          styleIndex: 4
        },
        n.rda !== null && n.rda > 0 ? { kind: "formula", value: `IF(D${rdaRowNum}>0,D${r}/D${rdaRowNum},0)`, styleIndex: 4 } : { kind: "text", value: "", styleIndex: 0 }
      ]);
    }
    const hasData = breakdown.rows.length > 0;
    rows.push([
      { kind: "text", value: "Total", styleIndex: 5 },
      { kind: "number", value: breakdown.rows.length, styleIndex: 6 },
      hasData ? { kind: "formula", value: `SUM(C${firstDataRow}:C${lastDataRow})`, styleIndex: 6 } : { kind: "number", value: 0, styleIndex: 6 },
      hasData ? { kind: "formula", value: `SUM(D${firstDataRow}:D${lastDataRow})`, styleIndex: 6 } : { kind: "number", value: 0, styleIndex: 6 },
      hasData ? { kind: "formula", value: `IF(D${totalRowNum}>0,1,0)`, styleIndex: 7 } : { kind: "number", value: 0, styleIndex: 7 },
      n.rda !== null && n.rda > 0 ? { kind: "formula", value: `IF(D${rdaRowNum}>0,D${totalRowNum}/D${rdaRowNum},0)`, styleIndex: 7 } : { kind: "text", value: "", styleIndex: 5 }
    ]);
    rows.push([
      { kind: "text", value: "Daily Target (RDA)", styleIndex: 0 },
      { kind: "text", value: "", styleIndex: 0 },
      { kind: "text", value: "", styleIndex: 0 },
      n.rda !== null ? { kind: "number", value: roundNum(n.rda, 4), styleIndex: 3 } : { kind: "text", value: "", styleIndex: 0 },
      {
        kind: "text",
        value: n.max !== null ? `Max: ${roundNum(n.max, 4)} ${n.unit}` : "",
        styleIndex: 0
      },
      { kind: "text", value: "", styleIndex: 0 }
    ]);
    return {
      name: sanitizeSheetTabName(n.name),
      colWidths: [42, 12, 13, 18, 13, 13],
      rows
    };
  }
  function buildMatrixSheet(matrix, dateLabel, includedRowIds) {
    const secondColHeader = matrix.mode === "grouped" ? "Servings" : "Time";
    const visibleRows = includedRowIds ? matrix.rows.filter((r) => includedRowIds.has(r.id)) : matrix.rows;
    const headerCells = [
      { kind: "text", value: "Food", styleIndex: 2 },
      { kind: "text", value: secondColHeader, styleIndex: 2 },
      { kind: "text", value: "Weight (g)", styleIndex: 2 },
      ...matrix.nutrients.map((n) => ({
        kind: "text",
        value: `${n.name} (${n.unit})`,
        styleIndex: 2
      }))
    ];
    const rows = [
      [{ kind: "text", value: `${matrix.label} \u2014 ${dateLabel}`, styleIndex: 1 }],
      headerCells
    ];
    const firstDataRow = 3;
    const lastDataRow = firstDataRow + visibleRows.length - 1;
    const totalRowNum = lastDataRow + 1;
    const rdaRowNum = totalRowNum + 1;
    for (const item of visibleRows) {
      const secondCell = matrix.mode === "grouped" ? { kind: "number", value: item.servingCount, styleIndex: 3 } : { kind: "text", value: item.times[0] || "", styleIndex: 0 };
      rows.push([
        { kind: "text", value: item.foodName, styleIndex: 0 },
        secondCell,
        { kind: "number", value: roundNum(item.grams, 2), styleIndex: 3 },
        ...matrix.nutrients.map((n) => ({
          kind: "number",
          value: roundNum(item.values[n.key] ?? 0, 4),
          styleIndex: 3
        }))
      ]);
    }
    const hasData = visibleRows.length > 0;
    rows.push([
      { kind: "text", value: "Total", styleIndex: 5 },
      { kind: "number", value: visibleRows.length, styleIndex: 6 },
      hasData ? { kind: "formula", value: `SUM(C${firstDataRow}:C${lastDataRow})`, styleIndex: 6 } : { kind: "number", value: 0, styleIndex: 6 },
      ...matrix.nutrients.map((_n, idx) => {
        const col = toExcelColName(idx + 3);
        return hasData ? { kind: "formula", value: `SUM(${col}${firstDataRow}:${col}${lastDataRow})`, styleIndex: 6 } : { kind: "number", value: 0, styleIndex: 6 };
      })
    ]);
    rows.push([
      { kind: "text", value: "Daily Target (RDA)", styleIndex: 0 },
      { kind: "text", value: "", styleIndex: 0 },
      { kind: "text", value: "", styleIndex: 0 },
      ...matrix.nutrients.map(
        (n) => n.rda !== null ? { kind: "number", value: roundNum(n.rda, 4), styleIndex: 3 } : { kind: "text", value: "", styleIndex: 0 }
      )
    ]);
    rows.push([
      { kind: "text", value: "% of RDA", styleIndex: 5 },
      { kind: "text", value: "", styleIndex: 5 },
      { kind: "text", value: "", styleIndex: 5 },
      ...matrix.nutrients.map((n, idx) => {
        if (n.rda === null || n.rda <= 0) {
          return { kind: "text", value: "", styleIndex: 5 };
        }
        const col = toExcelColName(idx + 3);
        return {
          kind: "formula",
          value: `IF(${col}${rdaRowNum}>0,${col}${totalRowNum}/${col}${rdaRowNum},0)`,
          styleIndex: 7
        };
      })
    ]);
    rows.push([
      { kind: "text", value: "Maximum", styleIndex: 0 },
      { kind: "text", value: "", styleIndex: 0 },
      { kind: "text", value: "", styleIndex: 0 },
      ...matrix.nutrients.map(
        (n) => n.max !== null ? { kind: "number", value: roundNum(n.max, 4), styleIndex: 3 } : { kind: "text", value: "", styleIndex: 0 }
      )
    ]);
    return {
      name: sanitizeSheetTabName(matrix.label),
      colWidths: [40, 11, 13, ...matrix.nutrients.map(() => 15)],
      rows
    };
  }
  function buildNutrientWorkbookXlsx(params) {
    const sheets = [];
    if (params.activeBreakdown) {
      sheets.push(buildSingleBreakdownSheet(params.activeBreakdown, params.dateLabel));
    }
    const matrixSheet = buildMatrixSheet(params.matrix, params.dateLabel, params.includedRowIds);
    if (sheets.some((s) => s.name.toLowerCase() === matrixSheet.name.toLowerCase())) {
      matrixSheet.name = sanitizeSheetTabName(`${matrixSheet.name} Matrix`);
    }
    sheets.push(matrixSheet);
    const encoder = new TextEncoder();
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
      { name: "[Content_Types].xml", data: encoder.encode(contentTypesXml) },
      { name: "_rels/.rels", data: encoder.encode(rootRelsXml) },
      { name: "xl/workbook.xml", data: encoder.encode(workbookXml) },
      { name: "xl/_rels/workbook.xml.rels", data: encoder.encode(workbookRelsXml) },
      { name: "xl/styles.xml", data: encoder.encode(buildStylesXml()) },
      ...sheets.map((s, idx) => ({
        name: `xl/worksheets/sheet${idx + 1}.xml`,
        data: encoder.encode(buildWorksheetXml(s))
      }))
    ];
    return createStoreZip(entries);
  }
  function downloadXlsxBytes(bytes, fileName) {
    const safeBytes = new Uint8Array(bytes.byteLength);
    safeBytes.set(bytes);
    const blob = new Blob([safeBytes.buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = sanitizeFileName(fileName);
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1e3);
  }

  // extension-src/cronometer/nutrientBreakdownModal.ts
  var MODAL_ID = "cronometer-sc-nutrient-breakdown-modal";
  var MODAL_STYLE_ID = "cronometer-sc-nutrient-breakdown-style";
  function buildModalCss() {
    return `
    #${MODAL_ID} {
      --nbm-surface: #ffffff;
      --nbm-panel: #f8fafc;
      --nbm-hover: #f1f5f9;
      --nbm-border: #e2e8f0;
      --nbm-border-strong: #cbd5e1;
      --nbm-text: #0f172a;
      --nbm-text-strong: #000000;
      --nbm-muted: #475569;
      --nbm-blue: #2563eb;
      --nbm-blue-hover: #1d4ed8;
      --nbm-blue-tint: #eff6ff;
      --nbm-blue-border: #bfdbfe;
      --nbm-green: #16a34a;
      --nbm-green-tint: #f0fdf4;
      --nbm-green-border: #86efac;
      --nbm-red: #dc2626;
      --nbm-red-tint: #fef2f2;
      --nbm-red-border: #fecaca;
      --nbm-bar-track: #e2e8f0;
      position: fixed;
      inset: 0;
      z-index: 1000010;
      background-color: rgba(15, 23, 42, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
      user-select: text;
    }

    #${MODAL_ID}[data-theme="dark"] {
      --nbm-surface: #0f172a;
      --nbm-panel: #0b1120;
      --nbm-hover: #1e293b;
      --nbm-border: #1e293b;
      --nbm-border-strong: #334155;
      --nbm-text: #e2e8f0;
      --nbm-text-strong: #f8fafc;
      --nbm-muted: #94a3b8;
      --nbm-blue: #60a5fa;
      --nbm-blue-hover: #3b82f6;
      --nbm-blue-tint: #172554;
      --nbm-blue-border: #1d4ed8;
      --nbm-green: #4ade80;
      --nbm-green-tint: #052e16;
      --nbm-green-border: #166534;
      --nbm-red: #f87171;
      --nbm-red-tint: #450a0a;
      --nbm-red-border: #991b1b;
      --nbm-bar-track: #1e293b;
      background-color: rgba(2, 6, 23, 0.74);
    }

    .sc-nbm-dialog {
      width: min(880px, 96vw);
      max-height: min(86vh, 780px);
      background-color: var(--nbm-surface);
      color: var(--nbm-text);
      border: 1px solid var(--nbm-border-strong);
      border-radius: 10px;
      box-shadow: 0 22px 48px rgba(0, 0, 0, 0.32);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .sc-nbm-header {
      background-color: var(--nbm-panel);
      border-bottom: 1px solid var(--nbm-border-strong);
      padding: 12px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }

    .sc-nbm-title {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--nbm-text-strong);
      line-height: 1.3;
    }

    .sc-nbm-subtitle {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--nbm-muted);
    }

    .sc-nbm-close {
      width: 28px;
      height: 28px;
      border-radius: 6px;
      border: 1px solid var(--nbm-border-strong);
      background-color: var(--nbm-surface);
      color: var(--nbm-text);
      font-size: 17px;
      line-height: 1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sc-nbm-close:hover {
      background-color: var(--nbm-hover);
    }

    .sc-nbm-controls {
      padding: 10px 16px;
      background-color: var(--nbm-panel);
      border-bottom: 1px solid var(--nbm-border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-nbm-control-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-nbm-select {
      background-color: var(--nbm-surface);
      color: var(--nbm-text-strong);
      border: 1px solid var(--nbm-border-strong);
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 12.5px;
      font-weight: 500;
      min-width: 190px;
      outline: none;
    }

    .sc-nbm-select:focus {
      border-color: var(--nbm-blue);
    }

    .sc-nbm-segmented {
      display: inline-flex;
      border: 1px solid var(--nbm-border-strong);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--nbm-surface);
    }

    .sc-nbm-seg-btn {
      border: none;
      background: transparent;
      color: var(--nbm-muted);
      padding: 5px 10px;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      border-right: 1px solid var(--nbm-border);
    }

    .sc-nbm-seg-btn:last-child {
      border-right: none;
    }

    .sc-nbm-seg-btn.is-active {
      background-color: var(--nbm-blue-tint);
      color: var(--nbm-blue);
      font-weight: 600;
    }

    .sc-nbm-check-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11.5px;
      color: var(--nbm-muted);
      cursor: pointer;
    }

    .sc-nbm-summary-bar {
      padding: 10px 16px;
      border-bottom: 1px solid var(--nbm-border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 18px;
      background-color: var(--nbm-surface);
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }

    .sc-nbm-stat {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .sc-nbm-stat-label {
      font-size: 10.5px;
      color: var(--nbm-muted);
    }

    .sc-nbm-stat-value {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--nbm-text-strong);
    }

    .sc-nbm-stat-value.is-met {
      color: var(--nbm-green);
    }

    .sc-nbm-stat-value.is-over {
      color: var(--nbm-red);
    }

    .sc-nbm-table-wrap {
      flex: 1;
      min-height: 140px;
      overflow: auto;
      background-color: var(--nbm-surface);
    }

    .sc-nbm-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      line-height: 1.4;
      font-variant-numeric: tabular-nums;
    }

    .sc-nbm-table thead th {
      position: sticky;
      top: 0;
      z-index: 2;
      background-color: var(--nbm-panel);
      color: var(--nbm-muted);
      font-size: 11px;
      font-weight: 600;
      text-align: left;
      padding: 7px 10px;
      border-bottom: 1px solid var(--nbm-border-strong);
      white-space: nowrap;
    }

    .sc-nbm-table thead th.is-num,
    .sc-nbm-table td.is-num {
      text-align: right;
      white-space: nowrap;
    }

    .sc-nbm-table tbody tr {
      border-bottom: 1px solid var(--nbm-border);
    }

    .sc-nbm-table tbody tr:hover {
      background-color: var(--nbm-hover);
    }

    .sc-nbm-table td {
      padding: 6px 10px;
      color: var(--nbm-text);
      vertical-align: middle;
    }

    .sc-nbm-rank {
      color: var(--nbm-muted);
      width: 30px;
      text-align: right;
    }

    .sc-nbm-food-name {
      font-weight: 500;
      color: var(--nbm-text-strong);
      max-width: 320px;
      overflow-wrap: anywhere;
    }

    .sc-nbm-bar-wrap {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      justify-content: flex-end;
    }

    .sc-nbm-bar-track {
      width: 58px;
      height: 7px;
      border-radius: 999px;
      background-color: var(--nbm-bar-track);
      overflow: hidden;
      flex-shrink: 0;
    }

    .sc-nbm-bar-fill {
      height: 100%;
      border-radius: 999px;
      background-color: var(--nbm-blue);
    }

    .sc-nbm-table tfoot td {
      position: sticky;
      bottom: 0;
      z-index: 2;
      background-color: var(--nbm-panel);
      border-top: 1px solid var(--nbm-border-strong);
      padding: 7px 10px;
      font-weight: 600;
      color: var(--nbm-text-strong);
      white-space: nowrap;
    }

    .sc-nbm-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--nbm-muted);
      font-size: 12.5px;
    }

    .sc-nbm-footer {
      background-color: var(--nbm-panel);
      border-top: 1px solid var(--nbm-border-strong);
      padding: 10px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-nbm-footer-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-nbm-btn {
      background-color: var(--nbm-surface);
      color: var(--nbm-text);
      border: 1px solid var(--nbm-border-strong);
      border-radius: 6px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.25;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .sc-nbm-btn:hover {
      background-color: var(--nbm-hover);
    }

    .sc-nbm-btn-primary {
      background-color: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
    }

    .sc-nbm-btn-primary:hover {
      background-color: #1d4ed8;
      border-color: #1d4ed8;
    }

    .sc-nbm-btn-green {
      background-color: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
    }

    .sc-nbm-btn-green:hover {
      background-color: #15803d;
      border-color: #15803d;
    }

    .sc-nbm-status {
      font-size: 11.5px;
      color: var(--nbm-green);
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-nbm-status-link {
      color: var(--nbm-blue);
      font-weight: 600;
      text-decoration: underline;
    }
  `;
  }
  function formatSharePercent(value) {
    if (value === null || !Number.isFinite(value)) return "\u2014";
    if (value > 0 && value < 0.1) return "<0.1%";
    const rounded = Math.round(value * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
  }
  function formatGrams(grams) {
    if (!Number.isFinite(grams)) return "0";
    const rounded = Math.round(grams * 10) / 10;
    return new Intl.NumberFormat("en-GB", {
      minimumFractionDigits: 0,
      maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1
    }).format(rounded);
  }
  var NutrientBreakdownModal = class {
    constructor() {
      this.overlayEl = null;
      this.styleEl = null;
      this.context = null;
      this.activeNutrientKey = "";
      this.mode = "grouped";
      this.includeZero = false;
      this.statusHtml = "";
      this.creatingGoogleSheet = false;
      this.keydownHandler = null;
    }
    open(context) {
      this.close();
      this.ensureStyles();
      this.context = context;
      this.mode = "grouped";
      this.includeZero = false;
      this.statusHtml = "";
      this.creatingGoogleSheet = false;
      const groupNutrients = this.getEnabledGroupNutrients(context);
      const hasInitial = context.initialNutrientKey && groupNutrients.some((entry) => entry.key === context.initialNutrientKey);
      this.activeNutrientKey = hasInitial ? context.initialNutrientKey : groupNutrients[0]?.key ?? getNutrientsByGroup(context.groupId)[0]?.key ?? "";
      const overlay = document.createElement("div");
      overlay.id = MODAL_ID;
      overlay.dataset.theme = context.theme;
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.addEventListener("mousedown", (ev) => {
        if (ev.target === overlay) {
          this.close();
        }
      });
      document.body.appendChild(overlay);
      this.overlayEl = overlay;
      this.keydownHandler = (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          this.close();
        }
      };
      window.addEventListener("keydown", this.keydownHandler, true);
      this.render();
    }
    close() {
      if (this.keydownHandler) {
        window.removeEventListener("keydown", this.keydownHandler, true);
        this.keydownHandler = null;
      }
      this.overlayEl?.remove();
      this.overlayEl = null;
      this.context = null;
      this.statusHtml = "";
      this.creatingGoogleSheet = false;
    }
    dispose() {
      this.close();
      this.styleEl?.remove();
      this.styleEl = null;
    }
    ensureStyles() {
      if (this.styleEl && document.head.contains(this.styleEl)) return;
      const existing = document.getElementById(MODAL_STYLE_ID);
      if (existing) {
        this.styleEl = existing;
        return;
      }
      const style = document.createElement("style");
      style.id = MODAL_STYLE_ID;
      style.textContent = buildModalCss();
      document.head.appendChild(style);
      this.styleEl = style;
    }
    getEnabledGroupNutrients(ctx) {
      const entries = getNutrientsByGroup(ctx.groupId);
      const enabled = entries.filter((e) => ctx.nutrientPrefs[e.key]?.enabled);
      return enabled.length > 0 ? enabled : entries;
    }
    render() {
      if (!this.overlayEl || !this.context) return;
      const ctx = this.context;
      const groupLabel = NUTRIENT_GROUPS.find((g) => g.id === ctx.groupId)?.label ?? ctx.groupId;
      const dateLabel = formatShortDisplayDate(ctx.date);
      const groupNutrients = this.getEnabledGroupNutrients(ctx);
      const breakdown = computeNutrientBreakdown({
        nutrientKey: this.activeNutrientKey,
        servings: ctx.servings,
        profilesById: ctx.profilesById,
        nutrientPrefs: ctx.nutrientPrefs,
        mode: this.mode,
        includeZeroContributors: this.includeZero
      });
      const optionsHtml = groupNutrients.map(
        (entry) => `<option value="${escapeHtml(entry.key)}"${entry.key === this.activeNutrientKey ? " selected" : ""}>${escapeHtml(entry.name)}</option>`
      ).join("");
      const n = breakdown?.nutrient ?? null;
      const statusCls = n?.status === "met" ? " is-met" : n?.status === "overMax" ? " is-over" : "";
      const secondColLabel = this.mode === "grouped" ? "Servings" : "Time";
      let tableHtml = '<div class="sc-nbm-empty">Select a nutrient to inspect food contributions.</div>';
      if (breakdown) {
        if (breakdown.rows.length === 0) {
          tableHtml = `<div class="sc-nbm-empty">No foods contributed ${escapeHtml(breakdown.nutrient.name)} on ${escapeHtml(dateLabel)}.</div>`;
        } else {
          const rowsHtml = breakdown.rows.map((row, idx) => {
            const secondVal = this.mode === "grouped" ? `${row.servingCount}` : row.times[0] || "\u2014";
            const barWidth = Math.max(
              0,
              Math.min(100, Math.round(row.percentOfTotal ?? 0))
            );
            return `
              <tr>
                <td class="sc-nbm-rank">${idx + 1}</td>
                <td class="sc-nbm-food-name">${escapeHtml(row.foodName)}</td>
                <td class="is-num">${escapeHtml(secondVal)}</td>
                <td class="is-num">${escapeHtml(formatGrams(row.grams))} g</td>
                <td class="is-num"><strong>${escapeHtml(formatNutrientQuantity(row.amount))}</strong> ${escapeHtml(breakdown.nutrient.unit)}</td>
                <td class="is-num">
                  <span class="sc-nbm-bar-wrap">
                    <span class="sc-nbm-bar-track" aria-hidden="true"><span class="sc-nbm-bar-fill" style="width: ${barWidth}%;"></span></span>
                    <span>${escapeHtml(formatSharePercent(row.percentOfTotal))}</span>
                  </span>
                </td>
                <td class="is-num">${escapeHtml(formatSharePercent(row.percentOfRda))}</td>
              </tr>
            `;
          }).join("");
          tableHtml = `
          <table class="sc-nbm-table">
            <thead>
              <tr>
                <th class="is-num">#</th>
                <th>Food</th>
                <th class="is-num">${escapeHtml(secondColLabel)}</th>
                <th class="is-num">Weight</th>
                <th class="is-num">${escapeHtml(breakdown.nutrient.name)}</th>
                <th class="is-num">% of Total</th>
                <th class="is-num">% of RDA</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td class="is-num"></td>
                <td>Total (${breakdown.rows.length} ${this.mode === "grouped" ? breakdown.rows.length === 1 ? "food" : "foods" : breakdown.rows.length === 1 ? "serving" : "servings"})</td>
                <td class="is-num"></td>
                <td class="is-num">${escapeHtml(formatGrams(breakdown.totalGrams))} g</td>
                <td class="is-num">${escapeHtml(formatNutrientQuantity(breakdown.totalAmount))} ${escapeHtml(breakdown.nutrient.unit)}</td>
                <td class="is-num">${breakdown.totalAmount > 1e-9 ? "100%" : "\u2014"}</td>
                <td class="is-num">${escapeHtml(formatNutrientPercent(breakdown.nutrient.percentRda))}</td>
              </tr>
            </tfoot>
          </table>
        `;
        }
      }
      const totalLabel = ctx.selectionLabel ? "Selection total" : "Day total";
      const summaryBarHtml = n ? `
        <div class="sc-nbm-summary-bar">
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">${escapeHtml(totalLabel)}</span>
            <span class="sc-nbm-stat-value">${escapeHtml(formatNutrientQuantity(n.amount))} ${escapeHtml(n.unit)}</span>
          </div>
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">Daily target (RDA)</span>
            <span class="sc-nbm-stat-value">${n.rda !== null ? `${escapeHtml(formatNutrientQuantity(n.rda))} ${escapeHtml(n.unit)}` : "\u2014"}</span>
          </div>
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">% of RDA</span>
            <span class="sc-nbm-stat-value${statusCls}">${escapeHtml(formatNutrientPercent(n.percentRda))}</span>
          </div>
          ${n.max !== null ? `
            <div class="sc-nbm-stat">
              <span class="sc-nbm-stat-label">Maximum</span>
              <span class="sc-nbm-stat-value">${escapeHtml(formatNutrientQuantity(n.max))} ${escapeHtml(n.unit)}</span>
            </div>
          ` : ""}
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">Contributing items</span>
            <span class="sc-nbm-stat-value">${breakdown?.rows.length ?? 0}</span>
          </div>
        </div>
      ` : "";
      const subtitleText = ctx.selectionLabel ? `Showing selected entries (${ctx.selectionLabel}) \u2014 calculated from first principles using per-100g Cronometer food profiles and logged serving weights.` : "Calculated from first principles using per-100g Cronometer food profiles and logged serving weights.";
      this.overlayEl.innerHTML = `
      <div class="sc-nbm-dialog">
        <div class="sc-nbm-header">
          <div>
            <h3 class="sc-nbm-title">${escapeHtml(groupLabel)} breakdown \u2014 ${escapeHtml(dateLabel)}</h3>
            <div class="sc-nbm-subtitle">${escapeHtml(subtitleText)}</div>
          </div>
          <button type="button" class="sc-nbm-close" data-nbm-action="close" aria-label="Close breakdown">\xD7</button>
        </div>

        <div class="sc-nbm-controls">
          <div class="sc-nbm-control-group">
            <select class="sc-nbm-select" data-nbm-nutrient-select aria-label="Choose nutrient">
              ${optionsHtml}
            </select>
            <div class="sc-nbm-segmented" role="group" aria-label="Grouping mode">
              <button type="button" class="sc-nbm-seg-btn${this.mode === "grouped" ? " is-active" : ""}" data-nbm-mode="grouped">Grouped by food</button>
              <button type="button" class="sc-nbm-seg-btn${this.mode === "servings" ? " is-active" : ""}" data-nbm-mode="servings">Individual servings</button>
            </div>
          </div>
          <label class="sc-nbm-check-label">
            <input type="checkbox" data-nbm-include-zero ${this.includeZero ? "checked" : ""} />
            <span>Include 0 contributors</span>
          </label>
        </div>

        ${summaryBarHtml}

        <div class="sc-nbm-table-wrap">
          ${tableHtml}
        </div>

        <div class="sc-nbm-footer">
          <div class="sc-nbm-status" data-nbm-status>${this.statusHtml}</div>
          <div class="sc-nbm-footer-actions">
            <button type="button" class="sc-nbm-btn sc-nbm-btn-primary" data-nbm-action="open-sheet">Open Spreadsheet Tab</button>
            <button type="button" class="sc-nbm-btn sc-nbm-btn-green" data-nbm-action="create-gsheet"${this.creatingGoogleSheet ? " disabled" : ""}>${this.creatingGoogleSheet ? "Creating\u2026" : "Create in Google Sheets"}</button>
            <button type="button" class="sc-nbm-btn" data-nbm-action="download-xlsx">Download .xlsx</button>
            <button type="button" class="sc-nbm-btn" data-nbm-action="close">Close</button>
          </div>
        </div>
      </div>
    `;
      this.bindEvents();
    }
    bindEvents() {
      if (!this.overlayEl || !this.context) return;
      const ctx = this.context;
      const selectEl = this.overlayEl.querySelector("[data-nbm-nutrient-select]");
      selectEl?.addEventListener("change", () => {
        this.activeNutrientKey = selectEl.value;
        this.statusHtml = "";
        this.render();
      });
      for (const btn of Array.from(
        this.overlayEl.querySelectorAll("[data-nbm-mode]")
      )) {
        btn.addEventListener("click", () => {
          const nextMode = btn.dataset.nbmMode === "servings" ? "servings" : "grouped";
          if (nextMode !== this.mode) {
            this.mode = nextMode;
            this.statusHtml = "";
            this.render();
          }
        });
      }
      const zeroCheckbox = this.overlayEl.querySelector("[data-nbm-include-zero]");
      zeroCheckbox?.addEventListener("change", () => {
        this.includeZero = zeroCheckbox.checked;
        this.render();
      });
      for (const btn of Array.from(
        this.overlayEl.querySelectorAll("[data-nbm-action]")
      )) {
        btn.addEventListener("click", () => {
          const action = btn.dataset.nbmAction;
          if (action === "close") {
            this.close();
            return;
          }
          if (action === "open-sheet") {
            const openFn = ctx.onOpenSpreadsheet;
            const date = ctx.date;
            const groupId = ctx.groupId;
            const focusKey = this.activeNutrientKey;
            const mode = this.mode;
            this.close();
            openFn({
              date,
              scope: groupId,
              focusNutrientKey: focusKey,
              mode
            });
            return;
          }
          if (action === "download-xlsx") {
            this.handleDownloadXlsx(ctx);
            return;
          }
          if (action === "create-gsheet") {
            void this.handleCreateGoogleSheet(ctx);
          }
        });
      }
    }
    handleDownloadXlsx(ctx) {
      const dateLabel = formatShortDisplayDate(ctx.date);
      const isoDate = toIsoDateKey(ctx.date);
      const breakdown = computeNutrientBreakdown({
        nutrientKey: this.activeNutrientKey,
        servings: ctx.servings,
        profilesById: ctx.profilesById,
        nutrientPrefs: ctx.nutrientPrefs,
        mode: this.mode,
        includeZeroContributors: this.includeZero
      });
      const matrix = computeNutrientGroupMatrix({
        scope: ctx.groupId,
        servings: ctx.servings,
        profilesById: ctx.profilesById,
        nutrientPrefs: ctx.nutrientPrefs,
        groupOrder: ctx.groupOrder,
        mode: this.mode
      });
      const bytes = buildNutrientWorkbookXlsx({
        dateLabel,
        matrix,
        activeBreakdown: breakdown
      });
      const scopeName = breakdown?.nutrient.name || matrix.label;
      const fileName = formatNutrientExportFileName(isoDate, scopeName, "xlsx");
      downloadXlsxBytes(bytes, fileName);
      this.setStatusHtml(`Downloaded ${escapeHtml(fileName)}`);
    }
    async handleCreateGoogleSheet(ctx) {
      if (this.creatingGoogleSheet) return;
      const dateLabel = formatShortDisplayDate(ctx.date);
      const isoDate = toIsoDateKey(ctx.date);
      const breakdown = computeNutrientBreakdown({
        nutrientKey: this.activeNutrientKey,
        servings: ctx.servings,
        profilesById: ctx.profilesById,
        nutrientPrefs: ctx.nutrientPrefs,
        mode: this.mode,
        includeZeroContributors: this.includeZero
      });
      if (!breakdown) return;
      const matrix = computeNutrientGroupMatrix({
        scope: ctx.groupId,
        servings: ctx.servings,
        profilesById: ctx.profilesById,
        nutrientPrefs: ctx.nutrientPrefs,
        groupOrder: ctx.groupOrder,
        mode: this.mode
      });
      const xlsxBytes = buildNutrientWorkbookXlsx({
        dateLabel,
        matrix,
        activeBreakdown: breakdown
      });
      const tsv = buildNutrientBreakdownTsv(breakdown, dateLabel);
      const title = formatGoogleSheetTitle(breakdown.nutrient.name || matrix.label, isoDate);
      if (!ctx.onCreateGoogleSheet) {
        try {
          await navigator.clipboard.writeText(tsv);
          this.setStatusHtml(
            'Copied TSV to clipboard \u2014 paste with Ctrl+V into <a class="sc-nbm-status-link" href="https://sheets.new" target="_blank" rel="noopener noreferrer">sheets.new \u2197</a>'
          );
        } catch {
          this.setStatusHtml("Clipboard access blocked. Use Download .xlsx instead.");
        }
        return;
      }
      this.creatingGoogleSheet = true;
      this.statusHtml = "Creating Google Sheet\u2026";
      this.render();
      try {
        const result = await ctx.onCreateGoogleSheet({ title, xlsxBytes, tsv });
        if (!this.overlayEl || this.context !== ctx) return;
        const linkHtml = result.url ? ` <a class="sc-nbm-status-link" href="${escapeHtml(result.url)}" target="_blank" rel="noopener noreferrer">Open Google Sheet \u2197</a>` : "";
        this.statusHtml = `${escapeHtml(result.message)}${linkHtml}`;
      } catch (err) {
        if (!this.overlayEl || this.context !== ctx) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.statusHtml = `Could not create Google Sheet: ${escapeHtml(msg)}`;
      } finally {
        if (this.overlayEl && this.context === ctx) {
          this.creatingGoogleSheet = false;
          this.render();
        }
      }
    }
    setStatusHtml(html) {
      this.statusHtml = html;
      const statusEl = this.overlayEl?.querySelector("[data-nbm-status]");
      if (statusEl) {
        statusEl.innerHTML = html;
      }
    }
  };

  // extension-src/cronometer/nutrientSpreadsheetView.ts
  var SHEET_VIEW_ID = "cronometer-wb-nutrient-sheet";
  var SHEET_STYLE_ID = "cronometer-sc-nutrient-sheet-style";
  function filterNutrientMatrixRows(rows, query) {
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) return [...rows];
    return rows.filter(
      (row) => row.foodName.toLowerCase().includes(needle) || row.times.some((t) => t.toLowerCase().includes(needle))
    );
  }
  function sortNutrientMatrixRows(rows, sortKey, sortDir) {
    const factor = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "food") {
        cmp = a.foodName.localeCompare(b.foodName, void 0, { sensitivity: "base" });
      } else if (sortKey === "grams") {
        cmp = a.grams - b.grams;
      } else {
        cmp = (a.values[sortKey] ?? 0) - (b.values[sortKey] ?? 0);
      }
      if (cmp === 0) {
        return a.foodName.localeCompare(b.foodName, void 0, { sensitivity: "base" });
      }
      return cmp * factor;
    });
  }
  function buildSpreadsheetCss() {
    return `
    #${SHEET_VIEW_ID} {
      --ns-surface: #ffffff;
      --ns-panel: #f8fafc;
      --ns-hover: #f1f5f9;
      --ns-border: #e2e8f0;
      --ns-border-strong: #cbd5e1;
      --ns-text: #0f172a;
      --ns-text-strong: #000000;
      --ns-muted: #475569;
      --ns-blue: #2563eb;
      --ns-blue-tint: #eff6ff;
      --ns-blue-border: #bfdbfe;
      --ns-green: #16a34a;
      --ns-green-tint: #f0fdf4;
      --ns-red: #dc2626;
      --ns-red-tint: #fef2f2;
      --ns-sort-col: rgba(37, 99, 235, 0.06);
      background-color: var(--ns-surface);
      color: var(--ns-text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
      user-select: text;
    }

    #${SHEET_VIEW_ID}[data-theme="dark"] {
      --ns-surface: #0f172a;
      --ns-panel: #0b1120;
      --ns-hover: #1e293b;
      --ns-border: #1e293b;
      --ns-border-strong: #334155;
      --ns-text: #e2e8f0;
      --ns-text-strong: #f8fafc;
      --ns-muted: #94a3b8;
      --ns-blue: #60a5fa;
      --ns-blue-tint: #172554;
      --ns-blue-border: #1d4ed8;
      --ns-green: #4ade80;
      --ns-green-tint: #052e16;
      --ns-red: #f87171;
      --ns-red-tint: #450a0a;
      --ns-sort-col: rgba(96, 165, 250, 0.09);
    }

    .sc-ns-header {
      background-color: var(--ns-panel);
      border-bottom: 1px solid var(--ns-border-strong);
      padding: 11px 18px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-ns-title {
      margin: 0;
      font-size: 15.5px;
      font-weight: 600;
      color: var(--ns-text-strong);
      line-height: 1.3;
    }

    .sc-ns-subtitle {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--ns-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-ns-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-ns-btn {
      background-color: var(--ns-surface);
      color: var(--ns-text);
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.25;
      transition: background-color 0.12s ease;
    }

    .sc-ns-btn:hover {
      background-color: var(--ns-hover);
    }

    .sc-ns-btn-primary {
      background-color: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
    }

    .sc-ns-btn-primary:hover {
      background-color: #1d4ed8;
      border-color: #1d4ed8;
    }

    .sc-ns-btn-green {
      background-color: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
    }

    .sc-ns-btn-green:hover {
      background-color: #15803d;
      border-color: #15803d;
    }

    .sc-ns-toolbar {
      background-color: var(--ns-panel);
      border-bottom: 1px solid var(--ns-border);
      padding: 8px 18px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px 12px;
      flex-shrink: 0;
    }

    .sc-ns-toolbar-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-ns-select {
      background-color: var(--ns-surface);
      color: var(--ns-text-strong);
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      padding: 4px 9px;
      font-size: 12px;
      font-weight: 500;
      outline: none;
    }

    .sc-ns-select:focus {
      border-color: var(--ns-blue);
    }

    .sc-ns-segmented {
      display: inline-flex;
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--ns-surface);
    }

    .sc-ns-seg-btn {
      border: none;
      background: transparent;
      color: var(--ns-muted);
      padding: 4px 9px;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      border-right: 1px solid var(--ns-border);
    }

    .sc-ns-seg-btn:last-child {
      border-right: none;
    }

    .sc-ns-seg-btn.is-active {
      background-color: var(--ns-blue-tint);
      color: var(--ns-blue);
      font-weight: 600;
    }

    .sc-ns-filter {
      background-color: var(--ns-surface);
      color: var(--ns-text-strong);
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      padding: 4px 9px;
      font-size: 12px;
      width: 190px;
      max-width: 100%;
      box-sizing: border-box;
      outline: none;
    }

    .sc-ns-filter:focus {
      border-color: var(--ns-blue);
    }

    .sc-ns-status-bar {
      padding: 6px 18px;
      background-color: var(--ns-blue-tint);
      border-bottom: 1px solid var(--ns-blue-border);
      color: var(--ns-blue);
      font-size: 11.5px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-ns-status-link {
      color: var(--ns-blue);
      font-weight: 600;
      text-decoration: underline;
    }

    .sc-ns-grid-wrap {
      flex: 1;
      min-height: 0;
      overflow: auto;
      position: relative;
      background-color: var(--ns-surface);
    }

    .sc-ns-table {
      border-collapse: separate;
      border-spacing: 0;
      width: max-content;
      min-width: 100%;
      font-size: 12px;
      line-height: 1.35;
      font-variant-numeric: tabular-nums;
    }

    .sc-ns-table th,
    .sc-ns-table td {
      padding: 6px 10px;
      border-right: 1px solid var(--ns-border);
      border-bottom: 1px solid var(--ns-border);
      box-sizing: border-box;
      white-space: nowrap;
      vertical-align: middle;
    }

    .sc-ns-table thead th {
      position: sticky;
      top: 0;
      z-index: 4;
      background-color: var(--ns-panel);
      color: var(--ns-muted);
      font-size: 11px;
      font-weight: 600;
      text-align: right;
      border-bottom: 1px solid var(--ns-border-strong);
    }

    .sc-ns-table thead th.is-left {
      text-align: left;
    }

    .sc-ns-table th.is-sticky-check,
    .sc-ns-table td.is-sticky-check {
      position: sticky;
      left: 0;
      width: 34px;
      min-width: 34px;
      max-width: 34px;
      text-align: center;
      padding: 6px 6px;
      background-color: var(--ns-surface);
      z-index: 3;
    }

    .sc-ns-table th.is-sticky-food,
    .sc-ns-table td.is-sticky-food {
      position: sticky;
      left: 34px;
      min-width: 220px;
      max-width: 310px;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: left;
      background-color: var(--ns-surface);
      border-right: 2px solid var(--ns-border-strong);
      z-index: 3;
    }

    .sc-ns-table thead th.is-sticky-check,
    .sc-ns-table thead th.is-sticky-food {
      background-color: var(--ns-panel);
      z-index: 6;
    }

    .sc-ns-table tfoot td {
      background-color: var(--ns-panel);
      font-weight: 600;
      color: var(--ns-text-strong);
      text-align: right;
    }

    .sc-ns-table tfoot td.is-sticky-check,
    .sc-ns-table tfoot td.is-sticky-food {
      background-color: var(--ns-panel);
      z-index: 5;
    }

    .sc-ns-table tfoot tr.sc-ns-foot-sub td {
      font-weight: 500;
      color: var(--ns-muted);
    }

    .sc-ns-table tfoot tr:first-child td {
      border-top: 2px solid var(--ns-border-strong);
    }

    .sc-ns-sort-btn {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;
      display: inline-flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 1px;
    }

    .sc-ns-sort-btn.is-left {
      align-items: flex-start;
    }

    .sc-ns-sort-btn:hover {
      color: var(--ns-blue);
    }

    .sc-ns-col-unit {
      font-size: 10px;
      font-weight: 400;
      color: var(--ns-muted);
    }

    .sc-ns-table tbody tr:hover td {
      background-color: var(--ns-hover);
    }

    .sc-ns-table tbody tr.is-excluded td {
      opacity: 0.42;
      text-decoration: line-through;
    }

    .sc-ns-table tbody tr.is-excluded td.is-sticky-check {
      text-decoration: none;
      opacity: 1;
    }

    .sc-ns-num {
      text-align: right;
    }

    .sc-ns-zero {
      color: var(--ns-muted);
      opacity: 0.55;
    }

    .sc-ns-sort-highlight {
      background-color: var(--ns-sort-col);
    }

    .sc-ns-pct-met {
      color: var(--ns-green) !important;
      background-color: var(--ns-green-tint) !important;
    }

    .sc-ns-pct-over {
      color: var(--ns-red) !important;
      background-color: var(--ns-red-tint) !important;
    }

    .sc-ns-empty {
      padding: 36px 20px;
      text-align: center;
      color: var(--ns-muted);
      font-size: 13px;
    }
  `;
  }
  function formatCellValue(amount, nutrient, valueMode) {
    if (amount <= 1e-9) {
      return { text: "\u2014", isZero: true };
    }
    if (valueMode === "percentTotal") {
      if (nutrient.amount <= 1e-9) return { text: "\u2014", isZero: true };
      const pct = amount / nutrient.amount * 100;
      if (pct < 0.1) return { text: "<0.1%", isZero: false };
      const rounded = Math.round(pct * 10) / 10;
      return {
        text: `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`,
        isZero: false
      };
    }
    if (valueMode === "percentRda") {
      if (nutrient.rda === null || nutrient.rda <= 0) return { text: "\u2014", isZero: true };
      const pct = amount / nutrient.rda * 100;
      if (pct < 0.1) return { text: "<0.1%", isZero: false };
      const rounded = Math.round(pct * 10) / 10;
      return {
        text: `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`,
        isZero: false
      };
    }
    return { text: formatNutrientQuantity(amount), isZero: false };
  }
  function formatGrams2(grams) {
    if (!Number.isFinite(grams)) return "0";
    const rounded = Math.round(grams * 10) / 10;
    return new Intl.NumberFormat("en-GB", {
      minimumFractionDigits: 0,
      maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1
    }).format(rounded);
  }
  var CronometerNutrientSpreadsheetView = class {
    constructor() {
      this.callbacks = null;
      this.containerEl = null;
      this.styleEl = null;
      this.lastState = null;
      this.activeTabId = null;
      this.tabStates = /* @__PURE__ */ new Map();
    }
    mount(callbacks) {
      this.callbacks = callbacks;
      this.ensureStyles();
      if (this.containerEl) return;
      const container = document.createElement("div");
      container.id = SHEET_VIEW_ID;
      container.tabIndex = -1;
      Object.assign(container.style, {
        position: "fixed",
        top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
        left: "0px",
        right: "0px",
        bottom: `${STATUS_BAR_HEIGHT}px`,
        display: "none",
        flexDirection: "column",
        boxSizing: "border-box",
        zIndex: "999998",
        overflow: "hidden"
      });
      document.body.appendChild(container);
      this.containerEl = container;
    }
    configureTab(tabId, config) {
      const existing = this.tabStates.get(tabId);
      if (existing) {
        if (config.scope) existing.scope = config.scope;
        if (config.mode) existing.mode = config.mode;
        if (config.sortKey) {
          existing.sortKey = config.sortKey;
          existing.sortDir = config.sortDir ?? "desc";
        }
        return;
      }
      this.tabStates.set(tabId, {
        scope: config.scope ?? "all",
        mode: config.mode ?? "grouped",
        valueMode: "amount",
        sortKey: config.sortKey ?? "grams",
        sortDir: config.sortDir ?? "desc",
        filterQuery: "",
        excludedRowIds: /* @__PURE__ */ new Set(),
        scrollTop: 0,
        scrollLeft: 0,
        statusHtml: "",
        creatingGoogleSheet: false
      });
    }
    render(state) {
      this.captureCurrentScroll();
      this.lastState = state;
      if (!this.containerEl) return;
      this.ensureStyles();
      this.containerEl.dataset.theme = state.theme;
      this.containerEl.style.left = `${state.leftOffset}px`;
      this.containerEl.style.display = state.visible && state.tabId && state.date ? "flex" : "none";
      if (!state.visible || !state.tabId || !state.date) {
        return;
      }
      this.activeTabId = state.tabId;
      const mem = this.ensureTabMemory(state.tabId, state.initialScope);
      this.renderDom(state, mem);
    }
    clearTabState(tabId) {
      this.tabStates.delete(tabId);
      if (this.activeTabId === tabId) {
        this.activeTabId = null;
      }
    }
    clearAllTabStates() {
      this.tabStates.clear();
      this.activeTabId = null;
    }
    dispose() {
      this.tabStates.clear();
      this.containerEl?.remove();
      this.styleEl?.remove();
      this.containerEl = null;
      this.styleEl = null;
      this.callbacks = null;
      this.lastState = null;
      this.activeTabId = null;
    }
    ensureStyles() {
      if (this.styleEl && document.head.contains(this.styleEl)) return;
      const existing = document.getElementById(SHEET_STYLE_ID);
      if (existing) {
        this.styleEl = existing;
        return;
      }
      const style = document.createElement("style");
      style.id = SHEET_STYLE_ID;
      style.textContent = buildSpreadsheetCss();
      document.head.appendChild(style);
      this.styleEl = style;
    }
    ensureTabMemory(tabId, initialScope) {
      let mem = this.tabStates.get(tabId);
      if (!mem) {
        mem = {
          scope: initialScope,
          mode: "grouped",
          valueMode: "amount",
          sortKey: "grams",
          sortDir: "desc",
          filterQuery: "",
          excludedRowIds: /* @__PURE__ */ new Set(),
          scrollTop: 0,
          scrollLeft: 0,
          statusHtml: "",
          creatingGoogleSheet: false
        };
        this.tabStates.set(tabId, mem);
      }
      return mem;
    }
    computeMatrix(state, mem) {
      const base = computeNutrientGroupMatrix({
        scope: mem.scope,
        servings: state.servings,
        profilesById: state.profilesById,
        nutrientPrefs: state.nutrientPrefs,
        groupOrder: state.groupOrder,
        mode: mem.mode
      });
      if (mem.excludedRowIds.size === 0) {
        return { matrix: base, includedIds: null };
      }
      const includedIds = new Set(
        base.rows.filter((r) => !mem.excludedRowIds.has(r.id)).map((r) => r.id)
      );
      const matrix = computeNutrientGroupMatrix({
        scope: mem.scope,
        servings: state.servings,
        profilesById: state.profilesById,
        nutrientPrefs: state.nutrientPrefs,
        groupOrder: state.groupOrder,
        mode: mem.mode,
        includedRowIds: includedIds
      });
      return { matrix, includedIds };
    }
    renderDom(state, mem) {
      if (!this.containerEl || !state.date || !state.tabId) return;
      const date = state.date;
      const dateLabel = formatShortDisplayDate(date);
      const { matrix, includedIds } = this.computeMatrix(state, mem);
      const totalCount = matrix.rows.length;
      const includedCount = includedIds ? includedIds.size : totalCount;
      const hasExcluded = includedCount < totalCount;
      const orderedGroups = getOrderedNutrientGroups(state.groupOrder);
      const scopeOptionsHtml = [
        ...orderedGroups.map(
          (g) => `<option value="${escapeHtml(g.id)}"${mem.scope === g.id ? " selected" : ""}>${escapeHtml(g.label)}</option>`
        ),
        `<option value="all"${mem.scope === "all" ? " selected" : ""}>All Nutrients</option>`
      ].join("");
      const subtitleParts = [
        ...state.selectionLabel ? [state.selectionLabel] : [],
        `${totalCount} ${mem.mode === "grouped" ? totalCount === 1 ? "food" : "foods" : totalCount === 1 ? "serving" : "servings"}`,
        `${matrix.nutrients.length} ${matrix.nutrients.length === 1 ? "nutrient" : "nutrients"}`
      ];
      if (hasExcluded) {
        subtitleParts.push(`What-if active: ${includedCount} of ${totalCount} included`);
      }
      if (matrix.missingFoodIds.length > 0) {
        subtitleParts.push(`${matrix.missingFoodIds.length} unavailable`);
      }
      const statusBarHtml = mem.statusHtml ? `<div class="sc-ns-status-bar"><span>${mem.statusHtml}</span><button type="button" class="sc-ns-btn" data-ns-action="clear-status">Dismiss</button></div>` : "";
      this.containerEl.innerHTML = `
      <header class="sc-ns-header">
        <div>
          <h2 class="sc-ns-title">${escapeHtml(matrix.label)} Spreadsheet \u2014 ${escapeHtml(dateLabel)}</h2>
          <div class="sc-ns-subtitle">${escapeHtml(subtitleParts.join(" \xB7 "))}</div>
        </div>
        <div class="sc-ns-actions">
          <button type="button" class="sc-ns-btn sc-ns-btn-green" data-ns-action="create-gsheet"${mem.creatingGoogleSheet ? " disabled" : ""}>${mem.creatingGoogleSheet ? "Creating\u2026" : "Create in Google Sheets"}</button>
          <button type="button" class="sc-ns-btn" data-ns-action="download-xlsx">Download .xlsx</button>
          <button type="button" class="sc-ns-btn sc-ns-btn-primary" data-ns-action="open-day">Day View</button>
          <button type="button" class="sc-ns-btn" data-ns-action="close">Close</button>
        </div>
      </header>

      <div class="sc-ns-toolbar">
        <div class="sc-ns-toolbar-group">
          <select class="sc-ns-select" data-ns-scope aria-label="Nutrient group">
            ${scopeOptionsHtml}
          </select>

          <div class="sc-ns-segmented" role="group" aria-label="Grouping mode">
            <button type="button" class="sc-ns-seg-btn${mem.mode === "grouped" ? " is-active" : ""}" data-ns-mode="grouped">Grouped</button>
            <button type="button" class="sc-ns-seg-btn${mem.mode === "servings" ? " is-active" : ""}" data-ns-mode="servings">Servings</button>
          </div>

          <div class="sc-ns-segmented" role="group" aria-label="Display values">
            <button type="button" class="sc-ns-seg-btn${mem.valueMode === "amount" ? " is-active" : ""}" data-ns-value-mode="amount">Amount</button>
            <button type="button" class="sc-ns-seg-btn${mem.valueMode === "percentTotal" ? " is-active" : ""}" data-ns-value-mode="percentTotal">% Total</button>
            <button type="button" class="sc-ns-seg-btn${mem.valueMode === "percentRda" ? " is-active" : ""}" data-ns-value-mode="percentRda">% RDA</button>
          </div>
        </div>

        <div class="sc-ns-toolbar-group">
          ${hasExcluded ? '<button type="button" class="sc-ns-btn" data-ns-action="select-all">Select all foods</button>' : ""}
          <input
            type="text"
            class="sc-ns-filter"
            data-ns-filter
            placeholder="Filter foods\u2026"
            aria-label="Filter foods"
            value="${escapeHtml(mem.filterQuery)}"
          />
        </div>
      </div>

      ${statusBarHtml}

      <div class="sc-ns-grid-wrap" data-ns-grid-wrap>
        ${this.buildGridHtml(state, matrix, mem)}
      </div>
    `;
      this.bindEvents(state, mem);
      this.restoreScroll(mem);
    }
    buildGridHtml(state, matrix, mem) {
      if (state.loading && matrix.rows.length === 0) {
        return '<div class="sc-ns-empty">Loading nutrient data for this day\u2026</div>';
      }
      if (matrix.nutrients.length === 0) {
        return '<div class="sc-ns-empty">No nutrients are enabled for this group. Enable nutrients in Preferences \u2192 Nutrients.</div>';
      }
      if (matrix.rows.length === 0) {
        return '<div class="sc-ns-empty">No foods with nutrient data logged for this day.</div>';
      }
      const filteredRows = filterNutrientMatrixRows(matrix.rows, mem.filterQuery);
      if (filteredRows.length === 0) {
        return `<div class="sc-ns-empty">No foods match \u201C${escapeHtml(mem.filterQuery)}\u201D.</div>`;
      }
      const sortedRows = sortNutrientMatrixRows(filteredRows, mem.sortKey, mem.sortDir);
      const secondColLabel = mem.mode === "grouped" ? "Servings" : "Time";
      const allChecked = mem.excludedRowIds.size === 0;
      const arrowFor = (key) => mem.sortKey === key ? mem.sortDir === "desc" ? " \u25BC" : " \u25B2" : "";
      const nutrientHeadersHtml = matrix.nutrients.map((n) => {
        const isSorted = mem.sortKey === n.key;
        const unitLabel = mem.valueMode === "amount" ? n.unit : mem.valueMode === "percentTotal" ? "% total" : "% RDA";
        return `
          <th class="${isSorted ? "sc-ns-sort-highlight" : ""}">
            <button type="button" class="sc-ns-sort-btn" data-ns-sort="${escapeHtml(n.key)}" title="Sort by ${escapeHtml(n.name)}">
              <span>${escapeHtml(n.name)}${arrowFor(n.key)}</span>
              <span class="sc-ns-col-unit">${escapeHtml(unitLabel)}</span>
            </button>
          </th>
        `;
      }).join("");
      const bodyRowsHtml = sortedRows.map((row) => {
        const isExcluded = mem.excludedRowIds.has(row.id);
        const secondVal = mem.mode === "grouped" ? String(row.servingCount) : row.times[0] || "\u2014";
        const cellsHtml = matrix.nutrients.map((n) => {
          const { text, isZero } = formatCellValue(
            row.values[n.key] ?? 0,
            n,
            mem.valueMode
          );
          const classes = ["sc-ns-num"];
          if (isZero) classes.push("sc-ns-zero");
          if (mem.sortKey === n.key) classes.push("sc-ns-sort-highlight");
          return `<td class="${classes.join(" ")}">${escapeHtml(text)}</td>`;
        }).join("");
        return `
          <tr class="${isExcluded ? "is-excluded" : ""}">
            <td class="is-sticky-check">
              <input
                type="checkbox"
                data-ns-row-toggle="${escapeHtml(row.id)}"
                aria-label="Include ${escapeHtml(row.foodName)} in totals"
                ${isExcluded ? "" : "checked"}
              />
            </td>
            <td class="is-sticky-food" title="${escapeHtml(row.foodName)}">${escapeHtml(row.foodName)}</td>
            <td class="sc-ns-num">${escapeHtml(secondVal)}</td>
            <td class="sc-ns-num${mem.sortKey === "grams" ? " sc-ns-sort-highlight" : ""}">${escapeHtml(formatGrams2(row.grams))} g</td>
            ${cellsHtml}
          </tr>
        `;
      }).join("");
      const totalCellsHtml = matrix.nutrients.map((n) => {
        const display = mem.valueMode === "percentTotal" ? n.amount > 1e-9 ? "100%" : "\u2014" : mem.valueMode === "percentRda" ? formatNutrientPercent(n.percentRda) : `${formatNutrientQuantity(n.amount)} ${n.unit}`;
        return `<td>${escapeHtml(display)}</td>`;
      }).join("");
      const rdaCellsHtml = matrix.nutrients.map(
        (n) => `<td>${n.rda !== null ? `${escapeHtml(formatNutrientQuantity(n.rda))} ${escapeHtml(n.unit)}` : "\u2014"}</td>`
      ).join("");
      const pctRdaCellsHtml = matrix.nutrients.map((n) => {
        const cls = n.status === "overMax" ? ' class="sc-ns-pct-over"' : n.status === "met" ? ' class="sc-ns-pct-met"' : "";
        return `<td${cls}>${escapeHtml(formatNutrientPercent(n.percentRda))}</td>`;
      }).join("");
      const hasAnyMax = matrix.nutrients.some((n) => n.max !== null);
      const maxRowHtml = hasAnyMax ? `
        <tr class="sc-ns-foot-sub">
          <td class="is-sticky-check"></td>
          <td class="is-sticky-food">Maximum</td>
          <td></td>
          <td></td>
          ${matrix.nutrients.map(
        (n) => `<td>${n.max !== null ? `${escapeHtml(formatNutrientQuantity(n.max))} ${escapeHtml(n.unit)}` : "\u2014"}</td>`
      ).join("")}
        </tr>
      ` : "";
      const includedCount = matrix.rows.length - mem.excludedRowIds.size;
      return `
      <table class="sc-ns-table">
        <thead>
          <tr>
            <th class="is-sticky-check">
              <input type="checkbox" data-ns-toggle-all aria-label="Toggle all foods" ${allChecked ? "checked" : ""} />
            </th>
            <th class="is-sticky-food is-left">
              <button type="button" class="sc-ns-sort-btn is-left" data-ns-sort="food">
                <span>Food${arrowFor("food")}</span>
                <span class="sc-ns-col-unit">Uncheck for what-if</span>
              </button>
            </th>
            <th>${escapeHtml(secondColLabel)}</th>
            <th class="${mem.sortKey === "grams" ? "sc-ns-sort-highlight" : ""}">
              <button type="button" class="sc-ns-sort-btn" data-ns-sort="grams">
                <span>Weight${arrowFor("grams")}</span>
                <span class="sc-ns-col-unit">g</span>
              </button>
            </th>
            ${nutrientHeadersHtml}
          </tr>
        </thead>
        <tbody>
          ${bodyRowsHtml}
        </tbody>
        <tfoot>
          <tr>
            <td class="is-sticky-check"></td>
            <td class="is-sticky-food">Total (${includedCount} included)</td>
            <td></td>
            <td>${escapeHtml(formatGrams2(matrix.totalGrams))} g</td>
            ${totalCellsHtml}
          </tr>
          <tr class="sc-ns-foot-sub">
            <td class="is-sticky-check"></td>
            <td class="is-sticky-food">Daily Target (RDA)</td>
            <td></td>
            <td></td>
            ${rdaCellsHtml}
          </tr>
          <tr>
            <td class="is-sticky-check"></td>
            <td class="is-sticky-food">% of RDA</td>
            <td></td>
            <td></td>
            ${pctRdaCellsHtml}
          </tr>
          ${maxRowHtml}
        </tfoot>
      </table>
    `;
    }
    bindEvents(state, mem) {
      if (!this.containerEl || !state.date || !state.tabId) return;
      const date = state.date;
      const tabId = state.tabId;
      const scopeSelect = this.containerEl.querySelector("[data-ns-scope]");
      scopeSelect?.addEventListener("change", () => {
        mem.scope = scopeSelect.value;
        mem.statusHtml = "";
        this.renderDom(state, mem);
      });
      for (const btn of Array.from(
        this.containerEl.querySelectorAll("[data-ns-mode]")
      )) {
        btn.addEventListener("click", () => {
          const nextMode = btn.dataset.nsMode === "servings" ? "servings" : "grouped";
          if (nextMode !== mem.mode) {
            mem.mode = nextMode;
            mem.excludedRowIds.clear();
            mem.statusHtml = "";
            this.renderDom(state, mem);
          }
        });
      }
      for (const btn of Array.from(
        this.containerEl.querySelectorAll("[data-ns-value-mode]")
      )) {
        btn.addEventListener("click", () => {
          const next = btn.dataset.nsValueMode;
          if (next && next !== mem.valueMode) {
            mem.valueMode = next;
            this.renderDom(state, mem);
          }
        });
      }
      const filterInput = this.containerEl.querySelector("[data-ns-filter]");
      filterInput?.addEventListener("input", () => {
        this.captureCurrentScroll();
        mem.filterQuery = filterInput.value;
        const gridWrap2 = this.containerEl?.querySelector("[data-ns-grid-wrap]");
        if (gridWrap2) {
          const { matrix } = this.computeMatrix(state, mem);
          gridWrap2.innerHTML = this.buildGridHtml(state, matrix, mem);
          this.bindGridEvents(state, mem);
          this.restoreScroll(mem);
        }
      });
      for (const btn of Array.from(
        this.containerEl.querySelectorAll("[data-ns-action]")
      )) {
        btn.addEventListener("click", () => {
          const action = btn.dataset.nsAction;
          if (action === "open-day") {
            this.callbacks?.onOpenDayView(date);
          } else if (action === "close") {
            this.callbacks?.onCloseTab(tabId);
          } else if (action === "select-all") {
            mem.excludedRowIds.clear();
            this.renderDom(state, mem);
          } else if (action === "clear-status") {
            mem.statusHtml = "";
            this.renderDom(state, mem);
          } else if (action === "download-xlsx") {
            this.handleDownloadXlsx(state, mem);
          } else if (action === "create-gsheet") {
            void this.handleCreateGoogleSheet(state, mem);
          }
        });
      }
      this.bindGridEvents(state, mem);
      const gridWrap = this.containerEl.querySelector("[data-ns-grid-wrap]");
      gridWrap?.addEventListener(
        "scroll",
        () => {
          if (this.activeTabId === tabId) {
            mem.scrollTop = gridWrap.scrollTop;
            mem.scrollLeft = gridWrap.scrollLeft;
          }
        },
        { passive: true }
      );
    }
    bindGridEvents(state, mem) {
      if (!this.containerEl) return;
      for (const btn of Array.from(
        this.containerEl.querySelectorAll("[data-ns-sort]")
      )) {
        btn.addEventListener("click", () => {
          const key = btn.dataset.nsSort;
          if (!key) return;
          this.captureCurrentScroll();
          if (mem.sortKey === key) {
            mem.sortDir = mem.sortDir === "desc" ? "asc" : "desc";
          } else {
            mem.sortKey = key;
            mem.sortDir = key === "food" ? "asc" : "desc";
          }
          this.renderDom(state, mem);
        });
      }
      const toggleAll = this.containerEl.querySelector("[data-ns-toggle-all]");
      toggleAll?.addEventListener("change", () => {
        this.captureCurrentScroll();
        if (toggleAll.checked) {
          mem.excludedRowIds.clear();
        } else {
          const { matrix } = this.computeMatrix(state, mem);
          for (const row of matrix.rows) {
            mem.excludedRowIds.add(row.id);
          }
        }
        this.renderDom(state, mem);
      });
      for (const box of Array.from(
        this.containerEl.querySelectorAll("[data-ns-row-toggle]")
      )) {
        box.addEventListener("change", () => {
          const rowId = box.dataset.nsRowToggle;
          if (!rowId) return;
          this.captureCurrentScroll();
          if (box.checked) {
            mem.excludedRowIds.delete(rowId);
          } else {
            mem.excludedRowIds.add(rowId);
          }
          this.renderDom(state, mem);
        });
      }
    }
    handleDownloadXlsx(state, mem) {
      if (!state.date) return;
      const dateLabel = formatShortDisplayDate(state.date);
      const isoDate = toIsoDateKey(state.date);
      const { matrix, includedIds } = this.computeMatrix(state, mem);
      const bytes = buildNutrientWorkbookXlsx({
        dateLabel,
        matrix,
        includedRowIds: includedIds
      });
      const fileName = formatNutrientExportFileName(isoDate, matrix.label, "xlsx");
      downloadXlsxBytes(bytes, fileName);
      mem.statusHtml = `Downloaded ${escapeHtml(fileName)} with live Excel formulas (=SUM and % of RDA).`;
      this.renderDom(state, mem);
    }
    async handleCreateGoogleSheet(state, mem) {
      if (!state.date || mem.creatingGoogleSheet) return;
      const dateLabel = formatShortDisplayDate(state.date);
      const isoDate = toIsoDateKey(state.date);
      const { matrix, includedIds } = this.computeMatrix(state, mem);
      const xlsxBytes = buildNutrientWorkbookXlsx({
        dateLabel,
        matrix,
        includedRowIds: includedIds
      });
      const tsv = buildNutrientGroupMatrixTsv(matrix, dateLabel, mem.valueMode, includedIds);
      const title = formatGoogleSheetTitle(matrix.label, isoDate);
      if (!this.callbacks?.onCreateGoogleSheet) {
        try {
          await navigator.clipboard.writeText(tsv);
          mem.statusHtml = 'Copied spreadsheet TSV to clipboard \u2014 paste with Ctrl+V into <a class="sc-ns-status-link" href="https://sheets.new" target="_blank" rel="noopener noreferrer">sheets.new \u2197</a>';
        } catch {
          mem.statusHtml = "Clipboard access blocked. Use Download .xlsx instead.";
        }
        this.renderDom(state, mem);
        return;
      }
      mem.creatingGoogleSheet = true;
      mem.statusHtml = "Creating Google Sheet\u2026";
      this.renderDom(state, mem);
      try {
        const result = await this.callbacks.onCreateGoogleSheet({ title, xlsxBytes, tsv });
        const linkHtml = result.url ? ` <a class="sc-ns-status-link" href="${escapeHtml(result.url)}" target="_blank" rel="noopener noreferrer">Open Google Sheet \u2197</a>` : "";
        mem.statusHtml = `${escapeHtml(result.message)}${linkHtml}`;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        mem.statusHtml = `Could not create Google Sheet: ${escapeHtml(msg)}`;
      } finally {
        mem.creatingGoogleSheet = false;
        if (this.activeTabId === state.tabId && this.lastState) {
          this.renderDom(this.lastState, mem);
        }
      }
    }
    captureCurrentScroll() {
      if (!this.containerEl || this.containerEl.style.display === "none" || !this.activeTabId) {
        return;
      }
      const mem = this.tabStates.get(this.activeTabId);
      const gridWrap = this.containerEl.querySelector("[data-ns-grid-wrap]");
      if (mem && gridWrap) {
        mem.scrollTop = gridWrap.scrollTop;
        mem.scrollLeft = gridWrap.scrollLeft;
      }
    }
    restoreScroll(mem) {
      const gridWrap = this.containerEl?.querySelector("[data-ns-grid-wrap]");
      if (!gridWrap) return;
      const apply = () => {
        gridWrap.scrollTop = mem.scrollTop;
        gridWrap.scrollLeft = mem.scrollLeft;
      };
      apply();
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function" && (mem.scrollTop > 0 || mem.scrollLeft > 0)) {
        window.requestAnimationFrame(() => apply());
      }
    }
  };

  // extension-src/cronometer/preferencesIconsTab.ts
  var ENTRY_TYPE_META = [
    { kind: "food", label: "Food", description: "Default icon for food rows without a specific rule" },
    {
      kind: "exercise",
      label: "Exercise",
      description: "Default icon for exercise rows without a specific rule"
    },
    { kind: "note", label: "Note", description: "Default icon for note rows without a specific rule" }
  ];
  var TARGET_LABELS = {
    any: "Any",
    food: "Food",
    exercise: "Exercise",
    note: "Note"
  };
  var PreferencesIconsTab = class {
    constructor(catalog) {
      this.selection = { mode: "default", entryKind: "food" };
      this.editorDraft = null;
      this.activePickerKind = "lucide";
      this.lucideSearchQuery = "";
      this.lucideVisibleLimit = 120;
      this.emojiSearchQuery = "";
      this.emojiVisibleLimit = 160;
      this.testSampleText = "";
      this.formError = null;
      this.catalog = catalog;
    }
    syncFromIcons(icons) {
      if (this.selection.mode === "rule") {
        const targetRuleId = this.selection.ruleId;
        const stillExists = icons.rules.some((r) => r.id === targetRuleId);
        if (!stillExists) {
          this.selection = { mode: "default", entryKind: "food" };
          this.editorDraft = null;
        }
      }
      if (!this.editorDraft) {
        this.loadDraftForSelection(icons);
      }
    }
    /**
     * Opens an existing icon rule matching `entryName` (case-insensitive by setting name),
     * or pre-fills a new rule draft with `name`, escaped regex `pattern`, and `target: 'any'`.
     */
    openOrCreateRuleForEntry(entryName, icons) {
      const cleanName = String(entryName ?? "").trim().slice(0, 120);
      const needle = cleanName.toLowerCase();
      const existing = icons.rules.find((r) => r.name.trim().toLowerCase() === needle);
      this.formError = null;
      this.testSampleText = cleanName;
      if (existing) {
        this.selection = { mode: "rule", ruleId: existing.id };
        this.loadDraftForSelection(icons);
        return {
          mode: "existing",
          ruleName: existing.name,
          pattern: existing.pattern,
          target: existing.target
        };
      }
      const escapedPattern = escapeRegexLiteral(cleanName);
      this.selection = { mode: "newRule" };
      this.editorDraft = {
        name: cleanName,
        target: "any",
        pattern: escapedPattern,
        icon: { ...icons.defaults.food }
      };
      this.activePickerKind = icons.defaults.food.kind;
      return {
        mode: "new",
        ruleName: cleanName,
        pattern: escapedPattern,
        target: "any"
      };
    }
    buildHtml(ctx) {
      this.syncFromIcons(ctx.icons);
      const draft = this.editorDraft ?? this.createFallbackDraft(ctx.icons);
      const { palette, theme, icons } = ctx;
      const resolveSvg = (name) => this.catalog.getLucideInnerSvg(name);
      const defaultsListHtml = ENTRY_TYPE_META.map((item) => {
        const spec = icons.defaults[item.kind];
        const active = this.selection.mode === "default" && this.selection.entryKind === item.kind;
        const iconHtml = renderIconSpecHtml(spec, {
          theme,
          size: 16,
          resolveLucideSvg: resolveSvg
        });
        const detailLabel = spec.kind === "lucide" ? spec.value : spec.kind === "emoji" ? "Emoji" : "Image URL";
        return `
        <button type="button" data-icon-select-default="${item.kind}" style="
          width: 100%;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 7px 10px;
          border-radius: 6px;
          border: 1px solid ${active ? palette.accentBlue : "transparent"};
          background: ${active ? theme === "dark" ? "rgba(59,130,246,0.18)" : "#eff6ff" : "transparent"};
          color: ${palette.textPrimary};
          cursor: pointer;
          text-align: left;
          box-sizing: border-box;
        ">
          <span style="display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;">${iconHtml}</span>
          <span style="flex: 1; min-width: 0;">
            <span style="display: block; font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(item.label)}</span>
            <span style="display: block; font-size: 11px; color: ${palette.textMuted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(detailLabel)}</span>
          </span>
        </button>
      `;
      }).join("");
      const rulesListHtml = icons.rules.length === 0 ? `<div style="padding: 12px 10px; font-size: 11.5px; color: ${palette.textMuted}; line-height: 1.45; border: 1px dashed ${palette.border}; border-radius: 6px;">No specific rules yet. Click <strong>+ Add rule</strong> to match foods, exercises, or notes by regular expression.</div>` : icons.rules.map((rule, index) => {
        const active = this.selection.mode === "rule" && this.selection.ruleId === rule.id;
        const fallbackSpec = rule.target === "any" ? icons.defaults.food : icons.defaults[rule.target];
        const iconHtml = renderIconSpecHtml(rule.icon, {
          theme,
          size: 16,
          resolveLucideSvg: resolveSvg,
          fallbackSpec
        });
        return `
                <div style="
                  display: flex;
                  align-items: center;
                  gap: 4px;
                  padding: 4px 6px;
                  border-radius: 6px;
                  border: 1px solid ${active ? palette.accentBlue : "transparent"};
                  background: ${active ? theme === "dark" ? "rgba(59,130,246,0.18)" : "#eff6ff" : "transparent"};
                ">
                  <button type="button" data-icon-select-rule="${escapeHtml(rule.id)}" style="
                    flex: 1;
                    min-width: 0;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    padding: 3px 4px;
                    border: none;
                    background: transparent;
                    color: ${palette.textPrimary};
                    cursor: pointer;
                    text-align: left;
                  ">
                    <span style="display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;">${iconHtml}</span>
                    <span style="flex: 1; min-width: 0;">
                      <span style="display: block; font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(rule.name)}</span>
                      <span style="display: block; font-size: 10.5px; color: ${palette.textMuted}; font-family: 'JetBrains Mono', ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(TARGET_LABELS[rule.target])} \xB7 /${escapeHtml(rule.pattern)}/i</span>
                    </span>
                  </button>
                  <div style="display: inline-flex; flex-direction: column; gap: 2px; flex-shrink: 0;">
                    <button type="button" data-icon-move-rule="${escapeHtml(rule.id)}" data-icon-move-dir="-1" title="Move rule up (higher priority)" ${index === 0 ? "disabled" : ""} style="background: ${palette.surface}; color: ${palette.textMuted}; border: 1px solid ${palette.border}; border-radius: 3px; width: 20px; height: 15px; font-size: 9px; line-height: 1; padding: 0; cursor: ${index === 0 ? "not-allowed" : "pointer"}; opacity: ${index === 0 ? "0.4" : "1"};">\u25B2</button>
                    <button type="button" data-icon-move-rule="${escapeHtml(rule.id)}" data-icon-move-dir="1" title="Move rule down (lower priority)" ${index === icons.rules.length - 1 ? "disabled" : ""} style="background: ${palette.surface}; color: ${palette.textMuted}; border: 1px solid ${palette.border}; border-radius: 3px; width: 20px; height: 15px; font-size: 9px; line-height: 1; padding: 0; cursor: ${index === icons.rules.length - 1 ? "not-allowed" : "pointer"}; opacity: ${index === icons.rules.length - 1 ? "0.4" : "1"};">\u25BC</button>
                  </div>
                </div>
              `;
      }).join("");
      const rightPaneHtml = this.buildEditorPaneHtml(draft, ctx);
      return `
      <div style="max-width: 1040px; width: 100%; flex: 1; min-height: 0; display: flex; flex-wrap: wrap; gap: 16px; align-items: stretch;">
        <aside style="
          width: 274px;
          flex: 0 0 274px;
          background: ${palette.cardBg};
          border: 1px solid ${palette.border};
          border-radius: 8px;
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          box-sizing: border-box;
          max-height: calc(100vh - 190px);
          overflow-y: auto;
        ">
          <div>
            <div style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted}; margin-bottom: 6px;">Entry-type defaults</div>
            <div style="display: flex; flex-direction: column; gap: 4px;">
              ${defaultsListHtml}
            </div>
          </div>

          <div style="border-top: 1px solid ${palette.border}; padding-top: 12px; display: flex; flex-direction: column; gap: 8px; flex: 1;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
              <span style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted};">Specific rules (${icons.rules.length})</span>
              <button type="button" id="sc-icons-add-rule" style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 4px 9px; font-size: 11px; font-weight: 600; cursor: pointer;">+ Add rule</button>
            </div>
            <div style="font-size: 11px; color: ${palette.textMuted}; line-height: 1.4;">Matched top to bottom (first match wins).</div>
            <div style="display: flex; flex-direction: column; gap: 4px;">
              ${rulesListHtml}
            </div>
          </div>
        </aside>

        <section style="
          flex: 1 1 380px;
          min-width: 0;
          background: ${palette.cardBg};
          border: 1px solid ${palette.border};
          border-radius: 8px;
          padding: 14px 16px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          box-sizing: border-box;
        ">
          ${rightPaneHtml}
        </section>
      </div>
    `;
    }
    buildEditorPaneHtml(draft, ctx) {
      const { palette, theme, colors } = ctx;
      const isDefaultMode = this.selection.mode === "default";
      const isExistingRule = this.selection.mode === "rule";
      const resolveSvg = (name) => this.catalog.getLucideInnerSvg(name);
      const headingTitle = isDefaultMode ? `${ENTRY_TYPE_META.find((m) => m.kind === this.selection.entryKind)?.label ?? "Food"} default icon` : isExistingRule ? "Edit icon rule" : "New icon rule";
      const headingDesc = isDefaultMode ? ENTRY_TYPE_META.find((m) => m.kind === this.selection.entryKind)?.description ?? "" : "Assign a custom icon whenever a food, exercise, or note name matches this regular expression (case-insensitive).";
      const previewRowKind = isDefaultMode ? this.selection.entryKind : draft.target === "any" ? "food" : draft.target;
      const lightRowBg = previewRowKind === "note" ? colors.light.noteRowBg : previewRowKind === "exercise" ? colors.light.exerciseRowBg : "#ffffff";
      const darkRowBg = previewRowKind === "note" ? colors.dark.noteRowBg : previewRowKind === "exercise" ? colors.dark.exerciseRowBg : "#0f172a";
      const lightPreviewIcon = renderIconSpecHtml(draft.icon, {
        theme: "light",
        size: 16,
        resolveLucideSvg: resolveSvg
      });
      const darkPreviewIcon = renderIconSpecHtml(draft.icon, {
        theme: "dark",
        size: 16,
        resolveLucideSvg: resolveSvg
      });
      const previewLabel = isDefaultMode ? previewRowKind === "exercise" ? "General Walking, Light" : previewRowKind === "note" ? "Wednesday" : "Organic Honeycrisp Apple" : draft.name.trim() || "Sample entry name";
      const inputStyle = `
      width: 100%;
      box-sizing: border-box;
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 6px;
      padding: 6px 9px;
      font-size: 12.5px;
      font-family: inherit;
      outline: none;
    `;
      const regexCheck = !isDefaultMode ? validateIconRegexPattern(draft.pattern) : null;
      const regexHintHtml = !isDefaultMode ? !draft.pattern.trim() ? `<span id="sc-icons-regex-status" style="font-size: 11px; color: ${palette.textMuted};">Enter a JavaScript regular expression, e.g. <code>coffee|espresso|latte</code></span>` : regexCheck?.valid ? `<span id="sc-icons-regex-status" style="font-size: 11px; color: ${palette.accentGreen}; font-weight: 500;">Valid regular expression (case-insensitive)</span>` : `<span id="sc-icons-regex-status" style="font-size: 11px; color: ${palette.accentRed}; font-weight: 500;">${escapeHtml(regexCheck?.error || "Invalid regular expression")}</span>` : "";
      const testMatchResult = !isDefaultMode && this.testSampleText.trim() && regexCheck?.valid ? testIconRegexMatch(draft.pattern, this.testSampleText) : null;
      const ruleFieldsHtml = !isDefaultMode ? `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px;">
          <div>
            <label for="sc-icons-rule-name" style="display: block; font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Setting name</label>
            <input type="text" id="sc-icons-rule-name" value="${escapeHtml(draft.name)}" placeholder="e.g. Coffee, Banana, Running" maxlength="120" style="${inputStyle}" />
          </div>
          <div>
            <div style="font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Applies to</div>
            <div role="radiogroup" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px;">
              {TARGET_BUTTONS}
            </div>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: minmax(220px, 1.4fr) minmax(170px, 1fr); gap: 10px; align-items: start;">
          <div>
            <label for="sc-icons-rule-pattern" style="display: block; font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Regular expression (JS)</label>
            <input type="text" id="sc-icons-rule-pattern" value="${escapeHtml(draft.pattern)}" placeholder="e.g. \\b(coffee|espresso|latte)\\b" spellcheck="false" style="${inputStyle} font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px;" />
            <div style="margin-top: 4px;">${regexHintHtml}</div>
          </div>
          <div>
            <label for="sc-icons-rule-test" style="display: block; font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Test name (optional)</label>
            <input type="text" id="sc-icons-rule-test" value="${escapeHtml(this.testSampleText)}" placeholder="Type a food/note/exercise\u2026" style="${inputStyle}" />
            <div id="sc-icons-test-status" style="margin-top: 4px; font-size: 11px; font-weight: 600; color: ${testMatchResult === true ? palette.accentGreen : testMatchResult === false ? palette.textMuted : palette.textMuted};">${testMatchResult === true ? "Matches this rule" : testMatchResult === false ? "Does not match" : "Live regex check"}</div>
          </div>
        </div>
      `.replace(
        "{TARGET_BUTTONS}",
        ["any", "food", "exercise", "note"].map((t) => {
          const active = draft.target === t;
          return `
                <button type="button" role="radio" aria-checked="${active ? "true" : "false"}" data-icon-rule-target="${t}" style="
                  padding: 4px 9px;
                  border: none;
                  border-radius: 4px;
                  font-size: 11.5px;
                  font-weight: 600;
                  cursor: pointer;
                  background: ${active ? palette.accentBlue : "transparent"};
                  color: ${active ? "#ffffff" : palette.textMuted};
                ">${TARGET_LABELS[t]}</button>
              `;
        }).join("")
      ) : "";
      const kindTabsHtml = [
        { id: "lucide", label: "Lucide icon" },
        { id: "emoji", label: "Emoji" },
        { id: "url", label: "Image URL" }
      ].map((tab) => {
        const active = this.activePickerKind === tab.id;
        return `
          <button type="button" data-icon-picker-kind="${tab.id}" style="
            padding: 5px 12px;
            border: none;
            border-radius: 5px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            background: ${active ? palette.accentGreen : "transparent"};
            color: ${active ? "#ffffff" : palette.textMuted};
          ">${tab.label}</button>
        `;
      }).join("");
      let pickerAreaHtml = "";
      if (this.activePickerKind === "lucide") {
        pickerAreaHtml = this.buildLucidePickerHtml(draft.icon, theme, palette);
      } else if (this.activePickerKind === "emoji") {
        pickerAreaHtml = this.buildEmojiPickerHtml(draft.icon, palette);
      } else {
        pickerAreaHtml = this.buildUrlPickerHtml(draft.icon, palette);
      }
      const errorHtml = this.formError ? `<div style="font-size: 12px; color: ${palette.accentRed}; background: rgba(220, 38, 38, 0.08); border: 1px solid rgba(220, 38, 38, 0.3); padding: 7px 10px; border-radius: 6px;">${escapeHtml(this.formError)}</div>` : "";
      return `
      <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid ${palette.border};">
        <div style="flex: 1 1 240px; min-width: 0;">
          <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(headingTitle)}</div>
          <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 2px; line-height: 1.4;">${escapeHtml(headingDesc)}</div>
        </div>
        ${isDefaultMode ? `<button type="button" id="sc-icons-reset-default" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 10px; font-size: 11.5px; font-weight: 500; cursor: pointer;">Reset default</button>` : ""}
      </div>

      ${errorHtml}
      ${ruleFieldsHtml}

      <div style="display: flex; flex-wrap: wrap; gap: 10px; align-items: center;">
        <div style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted};">Preview:</div>
        <div data-sc-icon-preview="light" style="display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px; border-radius: 6px; border: 1px solid #cbd5e1; background: ${escapeHtml(lightRowBg)}; color: #0f172a; font-size: 12px; font-weight: 500;">
          <span data-sc-icon-preview-glyph="light" style="display: inline-flex; align-items: center;">${lightPreviewIcon}</span>
          <span>${escapeHtml(previewLabel)}</span>
          <span style="font-size: 10px; color: #64748b;">(Light)</span>
        </div>
        <div data-sc-icon-preview="dark" style="display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px; border-radius: 6px; border: 1px solid #334155; background: ${escapeHtml(darkRowBg)}; color: #f8fafc; font-size: 12px; font-weight: 500;">
          <span data-sc-icon-preview-glyph="dark" style="display: inline-flex; align-items: center;">${darkPreviewIcon}</span>
          <span>${escapeHtml(previewLabel)}</span>
          <span style="font-size: 10px; color: #94a3b8;">(Dark)</span>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 10px; padding-top: 4px; border-top: 1px solid ${palette.border};">
        <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px;">
            ${kindTabsHtml}
          </div>
          <span style="font-size: 11.5px; color: ${palette.textMuted};">Selected: <strong style="color: ${palette.textPrimary};">${escapeHtml(draft.icon.kind === "lucide" ? draft.icon.value : draft.icon.kind === "emoji" ? draft.icon.value : "Image URL")}</strong></span>
        </div>

        ${pickerAreaHtml}
      </div>

      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding-top: 10px; border-top: 1px solid ${palette.border};">
        <div>
          ${isExistingRule ? `<button type="button" id="sc-icons-delete-rule" style="background: transparent; color: ${palette.accentRed}; border: 1px solid ${palette.accentRed}; border-radius: 6px; padding: 6px 13px; font-size: 12px; font-weight: 600; cursor: pointer;">Delete</button>` : this.selection.mode === "newRule" ? `<button type="button" id="sc-icons-cancel-rule" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>` : ""}
        </div>
        <button type="button" id="sc-icons-save-btn" style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 16px; font-size: 12px; font-weight: 600; cursor: pointer;">Save</button>
      </div>
    `;
    }
    buildLucidePickerHtml(icon, theme, palette) {
      const status = this.catalog.getStatus();
      const lightColor = icon.kind === "lucide" ? icon.lightColor || "#16a34a" : "#16a34a";
      const darkColor = icon.kind === "lucide" ? icon.darkColor || "#4ade80" : "#4ade80";
      const swatchesHtml = LUCIDE_COLOR_PRESETS.map((preset) => {
        const selected = lightColor.toLowerCase() === preset.light.toLowerCase() && darkColor.toLowerCase() === preset.dark.toLowerCase();
        return `
        <button
          type="button"
          data-lucide-color-preset="${preset.light}:${preset.dark}"
          title="${escapeHtml(preset.label)} (Light ${preset.light} / Dark ${preset.dark})"
          style="
            width: 22px;
            height: 22px;
            border-radius: 5px;
            border: 2px solid ${selected ? palette.textPrimary : palette.border};
            background: ${theme === "dark" ? preset.dark : preset.light};
            cursor: pointer;
            padding: 0;
          "
        ></button>
      `;
      }).join("");
      const catalogInfoText = status.lucideLoaded ? `${status.totalLucideCount.toLocaleString("en-GB")} icons \xB7 v${status.bundledVersion}${status.extraCdnCount > 0 ? ` (+${status.extraCdnCount} from CDN)` : ""}` : status.lucideError ? "Lucide catalog unavailable" : "Loading Lucide catalog\u2026";
      return `
      <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 8px 10px; background: ${palette.surface}; border: 1px solid ${palette.border}; border-radius: 6px;">
        <div style="display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap;">
          <span style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted}; margin-right: 2px;">Colour:</span>
          ${swatchesHtml}
        </div>
        <div style="display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: ${palette.textMuted};">
            Light
            <input type="color" id="sc-lucide-color-light" value="${escapeHtml(lightColor)}" style="width: 26px; height: 24px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 4px; background: ${palette.surface}; cursor: pointer;" />
            <input type="text" id="sc-lucide-hex-light" value="${escapeHtml(lightColor)}" maxlength="7" spellcheck="false" style="width: 68px; padding: 3px 6px; font-size: 11px; font-family: 'JetBrains Mono', ui-monospace, monospace; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 4px;" />
          </label>
          <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: ${palette.textMuted};">
            Dark
            <input type="color" id="sc-lucide-color-dark" value="${escapeHtml(darkColor)}" style="width: 26px; height: 24px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 4px; background: ${palette.surface}; cursor: pointer;" />
            <input type="text" id="sc-lucide-hex-dark" value="${escapeHtml(darkColor)}" maxlength="7" spellcheck="false" style="width: 68px; padding: 3px 6px; font-size: 11px; font-family: 'JetBrains Mono', ui-monospace, monospace; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 4px;" />
          </label>
        </div>
      </div>

      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
        <input
          type="text"
          id="sc-lucide-search-input"
          value="${escapeHtml(this.lucideSearchQuery)}"
          placeholder="Filter Lucide icons (e.g. vegan, coffee, walk) \u2014 click a tile or press Enter\u2026"
          style="flex: 1 1 240px; min-width: 180px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 10px; font-size: 12px; outline: none;"
        />
        <div style="display: inline-flex; align-items: center; gap: 8px;">
          <span style="font-size: 11px; color: ${status.lucideError ? palette.accentRed : palette.textMuted};">${escapeHtml(catalogInfoText)}</span>
          <button type="button" id="sc-lucide-refresh-cdn" ${status.refreshingCdn ? "disabled" : ""} style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 9px; font-size: 11px; font-weight: 500; cursor: ${status.refreshingCdn ? "not-allowed" : "pointer"}; opacity: ${status.refreshingCdn ? "0.6" : "1"};">${status.refreshingCdn ? "Refreshing\u2026" : "Refresh Lucide catalog"}</button>
        </div>
      </div>

      <div id="sc-lucide-grid-wrap" style="max-height: 270px; overflow-y: auto; border: 1px solid ${palette.border}; border-radius: 6px; background: ${palette.surface}; padding: 8px;">
        ${this.buildLucideGridInnerHtml(icon, theme, palette)}
      </div>
    `;
    }
    buildLucideGridInnerHtml(icon, theme, palette) {
      const status = this.catalog.getStatus();
      if (!status.lucideLoaded) {
        if (status.lucideError) {
          return `
          <div style="padding: 18px 14px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px;">
            <div style="font-size: 12px; color: ${palette.accentRed};">${escapeHtml(status.lucideError)}</div>
            <button type="button" id="sc-lucide-retry-load" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; font-weight: 500; cursor: pointer;">Retry loading</button>
          </div>
        `;
        }
        return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">Loading Lucide icon library\u2026</div>`;
      }
      const { items, totalMatches } = this.catalog.searchLucide(
        this.lucideSearchQuery,
        this.lucideVisibleLimit
      );
      if (items.length === 0) {
        return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">No Lucide icons match \u201C${escapeHtml(this.lucideSearchQuery)}\u201D.</div>`;
      }
      const selectedName = icon.kind === "lucide" ? icon.value : "";
      const strokeColor = getLucideSpecColor(
        icon.kind === "lucide" ? icon : { kind: "lucide", value: "apple", lightColor: "#16a34a", darkColor: "#4ade80" },
        theme
      );
      const cardsHtml = items.map((entry) => {
        const isSelected = selectedName === entry.name;
        const innerSvg = this.catalog.getLucideInnerSvg(entry.name);
        const glyphHtml = innerSvg ? `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${escapeHtml(strokeColor)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${innerSvg}</svg>` : `<span style="font-size: 10px; color: ${palette.accentBlue};">CDN</span>`;
        return `
          <button
            type="button"
            data-pick-lucide="${escapeHtml(entry.name)}"
            title="${escapeHtml(entry.name)}${entry.tags ? ` \u2014 ${escapeHtml(entry.tags.slice(0, 120))}` : ""}"
            style="
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 4px;
              padding: 7px 4px;
              border-radius: 6px;
              border: 1px solid ${isSelected ? palette.accentBlue : palette.border};
              background: ${isSelected ? theme === "dark" ? "rgba(59,130,246,0.22)" : "#eff6ff" : "transparent"};
              color: ${palette.textPrimary};
              cursor: pointer;
              min-width: 0;
            "
          >
            ${glyphHtml}
            <span style="font-size: 10px; color: ${palette.textMuted}; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(entry.name)}</span>
          </button>
        `;
      }).join("");
      const showMoreHtml = totalMatches > items.length ? `<div style="margin-top: 8px; text-align: center;"><button type="button" id="sc-lucide-show-more" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; cursor: pointer;">Show more (${items.length} of ${totalMatches})</button></div>` : "";
      return `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 6px;">
        ${cardsHtml}
      </div>
      ${showMoreHtml}
    `;
    }
    buildEmojiPickerHtml(icon, palette) {
      const status = this.catalog.getStatus();
      const countText = status.emojiLoaded ? `${status.totalEmojiCount.toLocaleString("en-GB")} Unicode emojis` : status.emojiError ? "Emoji catalog unavailable" : "Loading Unicode emoji catalog\u2026";
      return `
      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
        <input
          type="text"
          id="sc-emoji-search-input"
          value="${escapeHtml(this.emojiSearchQuery)}"
          placeholder="Filter emojis (e.g. tea, coffee, walk, salad) \u2014 click a tile or press Enter\u2026"
          style="flex: 1 1 240px; min-width: 180px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 10px; font-size: 12px; outline: none;"
        />
        <span style="font-size: 11px; color: ${status.emojiError ? palette.accentRed : palette.textMuted};">${escapeHtml(countText)}</span>
      </div>

      <div id="sc-emoji-grid-wrap" style="max-height: 290px; overflow-y: auto; border: 1px solid ${palette.border}; border-radius: 6px; background: ${palette.surface}; padding: 8px;">
        ${this.buildEmojiGridInnerHtml(icon, palette)}
      </div>
    `;
    }
    buildEmojiGridInnerHtml(icon, palette) {
      const status = this.catalog.getStatus();
      if (!status.emojiLoaded) {
        if (status.emojiError) {
          return `
          <div style="padding: 18px 14px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px;">
            <div style="font-size: 12px; color: ${palette.accentRed};">${escapeHtml(status.emojiError)}</div>
            <button type="button" id="sc-emoji-retry-load" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; font-weight: 500; cursor: pointer;">Retry loading</button>
          </div>
        `;
        }
        return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">Loading Unicode emoji catalog\u2026</div>`;
      }
      const { items, totalMatches } = this.catalog.searchEmoji(
        this.emojiSearchQuery,
        this.emojiVisibleLimit
      );
      if (items.length === 0) {
        return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">No emojis match \u201C${escapeHtml(this.emojiSearchQuery)}\u201D.</div>`;
      }
      const selectedEmoji = icon.kind === "emoji" ? icon.value : "";
      const cardsHtml = items.map((entry) => {
        const isSelected = selectedEmoji === entry.unicode;
        return `
          <button
            type="button"
            data-pick-emoji="${escapeHtml(entry.unicode)}"
            title="${escapeHtml(entry.label)}${entry.tags ? ` \u2014 ${escapeHtml(entry.tags.slice(0, 120))}` : ""}"
            style="
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 3px;
              padding: 6px 4px;
              border-radius: 6px;
              border: 1px solid ${isSelected ? palette.accentBlue : palette.border};
              background: ${isSelected ? "rgba(37,99,235,0.14)" : "transparent"};
              cursor: pointer;
              min-width: 0;
            "
          >
            <span style="font-size: 20px; line-height: 1.15;">${escapeHtml(entry.unicode)}</span>
            <span style="font-size: 9.5px; color: ${palette.textMuted}; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(entry.label)}</span>
          </button>
        `;
      }).join("");
      const showMoreHtml = totalMatches > items.length ? `<div style="margin-top: 8px; text-align: center;"><button type="button" id="sc-emoji-show-more" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; cursor: pointer;">Show more (${items.length} of ${totalMatches})</button></div>` : "";
      return `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 6px;">
        ${cardsHtml}
      </div>
      ${showMoreHtml}
    `;
    }
    buildUrlPickerHtml(icon, palette) {
      const rawVal = icon.kind === "url" ? icon.value : "";
      const validUrl = rawVal ? sanitizeIconUrl(rawVal) : null;
      const statusText = !rawVal ? "Enter an https:// image URL or base64 data:image/* URI (PNG, JPEG, WebP, GIF)." : validUrl ? 'Valid image URL (loaded with referrerpolicy="no-referrer").' : "URL must start with https:// or a safe raster data:image/* base64 URI.";
      return `
      <div style="display: flex; flex-direction: column; gap: 8px; padding: 10px; background: ${palette.surface}; border: 1px solid ${palette.border}; border-radius: 6px;">
        <label for="sc-icon-url-input" style="font-size: 12px; font-weight: 600; color: ${palette.textPrimary};">Icon image URL</label>
        <input
          type="url"
          id="sc-icon-url-input"
          value="${escapeHtml(rawVal)}"
          placeholder="https://example.com/icon.png"
          spellcheck="false"
          style="width: 100%; box-sizing: border-box; background: ${palette.cardBg}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 10px; font-size: 12px; font-family: 'JetBrains Mono', ui-monospace, monospace; outline: none;"
        />
        <div id="sc-icon-url-status" style="font-size: 11.5px; color: ${!rawVal ? palette.textMuted : validUrl ? palette.accentGreen : palette.accentRed};">${escapeHtml(statusText)}</div>
      </div>
    `;
    }
    bindEvents(root, ctx, callbacks) {
      const status = this.catalog.getStatus();
      if (this.activePickerKind === "lucide" && !status.lucideLoaded && !status.lucideError) {
        void this.catalog.ensureLucideLoaded();
      } else if (this.activePickerKind === "emoji" && !status.emojiLoaded && !status.emojiError) {
        void this.catalog.ensureEmojiLoaded();
      }
      for (const btn of Array.from(root.querySelectorAll("[data-icon-select-default]"))) {
        btn.addEventListener("click", () => {
          const entryKind = btn.dataset.iconSelectDefault;
          if (!entryKind) return;
          this.selection = { mode: "default", entryKind };
          this.formError = null;
          this.loadDraftForSelection(ctx.icons);
          callbacks.onRequestRerender();
        });
      }
      for (const btn of Array.from(root.querySelectorAll("[data-icon-select-rule]"))) {
        btn.addEventListener("click", () => {
          const ruleId = btn.dataset.iconSelectRule;
          if (!ruleId) return;
          this.selection = { mode: "rule", ruleId };
          this.formError = null;
          this.loadDraftForSelection(ctx.icons);
          callbacks.onRequestRerender();
        });
      }
      for (const btn of Array.from(root.querySelectorAll("[data-icon-move-rule]"))) {
        btn.addEventListener("click", () => {
          if (btn.disabled) return;
          const ruleId = btn.dataset.iconMoveRule;
          const dir = Number.parseInt(btn.dataset.iconMoveDir ?? "0", 10);
          if (!ruleId || dir !== -1 && dir !== 1) return;
          const nextIcons = cloneDayViewIcons(ctx.icons);
          const idx = nextIcons.rules.findIndex((r) => r.id === ruleId);
          const targetIdx = idx + dir;
          if (idx < 0 || targetIdx < 0 || targetIdx >= nextIcons.rules.length) return;
          const [moved] = nextIcons.rules.splice(idx, 1);
          nextIcons.rules.splice(targetIdx, 0, moved);
          callbacks.onCommitIcons(nextIcons, `Updated priority order for "${moved.name}".`);
        });
      }
      root.querySelector("#sc-icons-add-rule")?.addEventListener("click", () => {
        this.selection = { mode: "newRule" };
        this.formError = null;
        this.testSampleText = "";
        this.editorDraft = {
          name: "",
          target: "food",
          pattern: "",
          icon: { ...DEFAULT_ENTRY_TYPE_ICONS.food }
        };
        this.activePickerKind = "lucide";
        callbacks.onRequestRerender();
      });
      root.querySelector("#sc-icons-reset-default")?.addEventListener("click", () => {
        if (this.selection.mode !== "default") return;
        const entryKind = this.selection.entryKind;
        const nextIcons = cloneDayViewIcons(ctx.icons);
        nextIcons.defaults[entryKind] = { ...DEFAULT_ENTRY_TYPE_ICONS[entryKind] };
        this.editorDraft = {
          name: "",
          target: entryKind,
          pattern: "",
          icon: { ...DEFAULT_ENTRY_TYPE_ICONS[entryKind] }
        };
        this.activePickerKind = "lucide";
        this.formError = null;
        callbacks.onCommitIcons(nextIcons, `Reset ${entryKind} default icon.`);
      });
      root.querySelector("#sc-icons-rule-name")?.addEventListener("input", (ev) => {
        if (!this.editorDraft) return;
        this.editorDraft.name = ev.target.value;
      });
      root.querySelector("#sc-icons-rule-pattern")?.addEventListener("input", (ev) => {
        if (!this.editorDraft) return;
        this.editorDraft.pattern = ev.target.value;
        this.updateRegexLiveIndicators(root, ctx.palette);
      });
      root.querySelector("#sc-icons-rule-test")?.addEventListener("input", (ev) => {
        this.testSampleText = ev.target.value;
        this.updateRegexLiveIndicators(root, ctx.palette);
      });
      for (const btn of Array.from(root.querySelectorAll("[data-icon-rule-target]"))) {
        btn.addEventListener("click", () => {
          if (!this.editorDraft) return;
          const target = btn.dataset.iconRuleTarget;
          if (!target) return;
          this.editorDraft.target = target;
          callbacks.onRequestRerender();
        });
      }
      for (const btn of Array.from(root.querySelectorAll("[data-icon-picker-kind]"))) {
        btn.addEventListener("click", () => {
          const nextKind = btn.dataset.iconPickerKind;
          if (!nextKind || !this.editorDraft) return;
          this.activePickerKind = nextKind;
          this.formError = null;
          if (nextKind === "lucide" && !this.catalog.getStatus().lucideLoaded) {
            void this.catalog.ensureLucideLoaded();
          } else if (nextKind === "emoji" && !this.catalog.getStatus().emojiLoaded) {
            void this.catalog.ensureEmojiLoaded();
          }
          callbacks.onRequestRerender();
        });
      }
      for (const swatch of Array.from(root.querySelectorAll("[data-lucide-color-preset]"))) {
        swatch.addEventListener("click", () => {
          if (!this.editorDraft) return;
          const [light, dark] = (swatch.dataset.lucideColorPreset || "").split(":");
          if (!light || !dark) return;
          const curName = this.editorDraft.icon.kind === "lucide" ? this.editorDraft.icon.value : "apple";
          this.editorDraft.icon = {
            kind: "lucide",
            value: curName,
            lightColor: light,
            darkColor: dark
          };
          callbacks.onRequestRerender();
        });
      }
      this.bindLucideColorPair(root, "light", ctx, callbacks);
      this.bindLucideColorPair(root, "dark", ctx, callbacks);
      const lucideSearchInput = root.querySelector("#sc-lucide-search-input");
      lucideSearchInput?.addEventListener("input", (ev) => {
        this.lucideSearchQuery = ev.target.value;
        this.lucideVisibleLimit = 120;
        const gridWrap = root.querySelector("#sc-lucide-grid-wrap");
        if (gridWrap && this.editorDraft) {
          gridWrap.innerHTML = this.buildLucideGridInnerHtml(this.editorDraft.icon, ctx.theme, ctx.palette);
          this.bindLucideGridClicks(gridWrap, ctx, callbacks);
        }
      });
      lucideSearchInput?.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        if (!this.catalog.getStatus().lucideLoaded) return;
        const { items } = this.catalog.searchLucide(this.lucideSearchQuery, 1);
        if (items.length > 0) {
          this.selectLucideIcon(items[0].name, callbacks);
        }
      });
      const lucideGridWrap = root.querySelector("#sc-lucide-grid-wrap");
      if (lucideGridWrap) {
        this.bindLucideGridClicks(lucideGridWrap, ctx, callbacks);
      }
      root.querySelector("#sc-lucide-refresh-cdn")?.addEventListener("click", () => {
        void this.catalog.refreshLucideFromCdn().then((res) => {
          callbacks.onStatusBanner(
            `Lucide catalog refreshed (${res.totalCount.toLocaleString("en-GB")} icons${res.addedCount > 0 ? `, +${res.addedCount} newer from CDN` : ""}).`,
            "success"
          );
        }).catch((err) => {
          callbacks.onStatusBanner(
            err instanceof Error ? err.message : "Failed to refresh Lucide catalog.",
            "error"
          );
        });
      });
      const emojiSearchInput = root.querySelector("#sc-emoji-search-input");
      emojiSearchInput?.addEventListener("input", (ev) => {
        this.emojiSearchQuery = ev.target.value;
        this.emojiVisibleLimit = 160;
        const gridWrap = root.querySelector("#sc-emoji-grid-wrap");
        if (gridWrap && this.editorDraft) {
          gridWrap.innerHTML = this.buildEmojiGridInnerHtml(this.editorDraft.icon, ctx.palette);
          this.bindEmojiGridClicks(gridWrap, ctx, callbacks);
        }
      });
      emojiSearchInput?.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        if (!this.catalog.getStatus().emojiLoaded) return;
        const { items } = this.catalog.searchEmoji(this.emojiSearchQuery, 1);
        if (items.length > 0) {
          this.selectEmojiIcon(items[0].unicode, callbacks);
        }
      });
      const emojiGridWrap = root.querySelector("#sc-emoji-grid-wrap");
      if (emojiGridWrap) {
        this.bindEmojiGridClicks(emojiGridWrap, ctx, callbacks);
      }
      root.querySelector("#sc-icon-url-input")?.addEventListener("input", (ev) => {
        if (!this.editorDraft) return;
        const rawUrl = ev.target.value.trim();
        this.editorDraft.icon = { kind: "url", value: rawUrl };
        const statusEl = root.querySelector("#sc-icon-url-status");
        const valid = rawUrl ? sanitizeIconUrl(rawUrl) : null;
        if (statusEl) {
          if (!rawUrl) {
            statusEl.textContent = "Enter an https:// image URL or base64 data:image/* URI (PNG, JPEG, WebP, GIF).";
            statusEl.style.color = ctx.palette.textMuted;
          } else if (valid) {
            statusEl.textContent = 'Valid image URL (loaded with referrerpolicy="no-referrer").';
            statusEl.style.color = ctx.palette.accentGreen;
          } else {
            statusEl.textContent = "URL must start with https:// or a safe raster data:image/* base64 URI.";
            statusEl.style.color = ctx.palette.accentRed;
          }
        }
        this.updatePreviewGlyphsInPlace(root);
      });
      root.querySelector("#sc-icons-cancel-rule")?.addEventListener("click", () => {
        this.selection = { mode: "default", entryKind: "food" };
        this.formError = null;
        this.loadDraftForSelection(ctx.icons);
        callbacks.onRequestRerender();
      });
      root.querySelector("#sc-icons-delete-rule")?.addEventListener("click", () => {
        if (this.selection.mode !== "rule") return;
        const ruleId = this.selection.ruleId;
        const nextIcons = cloneDayViewIcons(ctx.icons);
        const removed = nextIcons.rules.find((r) => r.id === ruleId);
        nextIcons.rules = nextIcons.rules.filter((r) => r.id !== ruleId);
        this.selection = { mode: "default", entryKind: "food" };
        this.formError = null;
        this.loadDraftForSelection(nextIcons);
        callbacks.onCommitIcons(
          nextIcons,
          removed ? `Deleted icon rule "${removed.name}".` : "Deleted icon rule."
        );
      });
      root.querySelector("#sc-icons-save-btn")?.addEventListener("click", () => {
        this.handleSave(ctx, callbacks);
      });
    }
    bindLucideColorPair(root, mode, ctx, callbacks) {
      const pickerEl = root.querySelector(`#sc-lucide-color-${mode}`);
      const hexEl = root.querySelector(`#sc-lucide-hex-${mode}`);
      pickerEl?.addEventListener("input", () => {
        if (!this.editorDraft) return;
        const curName = this.editorDraft.icon.kind === "lucide" ? this.editorDraft.icon.value : "apple";
        const curLight = this.editorDraft.icon.lightColor || "#16a34a";
        const curDark = this.editorDraft.icon.darkColor || "#4ade80";
        const nextHex = normalizeHexColor(pickerEl.value, mode === "dark" ? curDark : curLight);
        this.editorDraft.icon = {
          kind: "lucide",
          value: curName,
          lightColor: mode === "light" ? nextHex : curLight,
          darkColor: mode === "dark" ? nextHex : curDark
        };
        if (hexEl) hexEl.value = nextHex;
        this.updatePreviewGlyphsInPlace(root);
      });
      pickerEl?.addEventListener("change", () => {
        callbacks.onRequestRerender();
      });
      hexEl?.addEventListener("change", () => {
        if (!this.editorDraft) return;
        const curName = this.editorDraft.icon.kind === "lucide" ? this.editorDraft.icon.value : "apple";
        const curLight = this.editorDraft.icon.lightColor || "#16a34a";
        const curDark = this.editorDraft.icon.darkColor || "#4ade80";
        const nextHex = normalizeHexColor(hexEl.value, mode === "dark" ? curDark : curLight);
        this.editorDraft.icon = {
          kind: "lucide",
          value: curName,
          lightColor: mode === "light" ? nextHex : curLight,
          darkColor: mode === "dark" ? nextHex : curDark
        };
        callbacks.onRequestRerender();
      });
    }
    selectLucideIcon(name, callbacks) {
      if (!isValidLucideIconName(name) || !this.editorDraft) return;
      const curLight = this.editorDraft.icon.lightColor || "#16a34a";
      const curDark = this.editorDraft.icon.darkColor || "#4ade80";
      this.editorDraft.icon = {
        kind: "lucide",
        value: name,
        lightColor: curLight,
        darkColor: curDark
      };
      this.formError = null;
      if (!this.catalog.getLucideInnerSvg(name)) {
        void this.catalog.ensureLucideSvg(name);
      }
      callbacks.onRequestRerender();
    }
    selectEmojiIcon(unicode, callbacks) {
      if (!unicode || !this.editorDraft) return;
      this.editorDraft.icon = { kind: "emoji", value: unicode };
      this.formError = null;
      callbacks.onRequestRerender();
    }
    bindLucideGridClicks(gridWrap, ctx, callbacks) {
      gridWrap.querySelector("#sc-lucide-retry-load")?.addEventListener("click", () => {
        void this.catalog.ensureLucideLoaded();
        callbacks.onRequestRerender();
      });
      for (const btn of Array.from(gridWrap.querySelectorAll("[data-pick-lucide]"))) {
        btn.addEventListener("click", () => {
          const name = btn.dataset.pickLucide;
          if (name) {
            this.selectLucideIcon(name, callbacks);
          }
        });
      }
      gridWrap.querySelector("#sc-lucide-show-more")?.addEventListener("click", () => {
        this.lucideVisibleLimit += 120;
        if (this.editorDraft) {
          gridWrap.innerHTML = this.buildLucideGridInnerHtml(this.editorDraft.icon, ctx.theme, ctx.palette);
          this.bindLucideGridClicks(gridWrap, ctx, callbacks);
        }
      });
    }
    bindEmojiGridClicks(gridWrap, ctx, callbacks) {
      gridWrap.querySelector("#sc-emoji-retry-load")?.addEventListener("click", () => {
        void this.catalog.ensureEmojiLoaded();
        callbacks.onRequestRerender();
      });
      for (const btn of Array.from(gridWrap.querySelectorAll("[data-pick-emoji]"))) {
        btn.addEventListener("click", () => {
          const unicode = btn.dataset.pickEmoji;
          if (unicode) {
            this.selectEmojiIcon(unicode, callbacks);
          }
        });
      }
      gridWrap.querySelector("#sc-emoji-show-more")?.addEventListener("click", () => {
        this.emojiVisibleLimit += 160;
        if (this.editorDraft) {
          gridWrap.innerHTML = this.buildEmojiGridInnerHtml(this.editorDraft.icon, ctx.palette);
          this.bindEmojiGridClicks(gridWrap, ctx, callbacks);
        }
      });
    }
    updateRegexLiveIndicators(root, palette) {
      if (!this.editorDraft) return;
      const statusEl = root.querySelector("#sc-icons-regex-status");
      const testEl = root.querySelector("#sc-icons-test-status");
      const pattern = this.editorDraft.pattern;
      const check = validateIconRegexPattern(pattern);
      if (statusEl) {
        if (!pattern.trim()) {
          statusEl.textContent = "Enter a JavaScript regular expression, e.g. coffee|espresso|latte";
          statusEl.style.color = palette.textMuted;
        } else if (check.valid) {
          statusEl.textContent = "Valid regular expression (case-insensitive)";
          statusEl.style.color = palette.accentGreen;
        } else {
          statusEl.textContent = check.error || "Invalid regular expression";
          statusEl.style.color = palette.accentRed;
        }
      }
      if (testEl) {
        if (!this.testSampleText.trim() || !check.valid) {
          testEl.textContent = "Live regex check";
          testEl.style.color = palette.textMuted;
        } else if (testIconRegexMatch(pattern, this.testSampleText)) {
          testEl.textContent = "Matches this rule";
          testEl.style.color = palette.accentGreen;
        } else {
          testEl.textContent = "Does not match";
          testEl.style.color = palette.textMuted;
        }
      }
    }
    updatePreviewGlyphsInPlace(root) {
      if (!this.editorDraft) return;
      const resolveSvg = (name) => this.catalog.getLucideInnerSvg(name);
      for (const mode of ["light", "dark"]) {
        const slot = root.querySelector(`[data-sc-icon-preview-glyph="${mode}"]`);
        if (slot) {
          slot.innerHTML = renderIconSpecHtml(this.editorDraft.icon, {
            theme: mode,
            size: 16,
            resolveLucideSvg: resolveSvg
          });
        }
      }
    }
    handleSave(ctx, callbacks) {
      if (!this.editorDraft) return;
      const validatedIcon = this.validateDraftIcon(this.editorDraft.icon);
      if (!validatedIcon) {
        callbacks.onRequestRerender();
        return;
      }
      const nextIcons = cloneDayViewIcons(ctx.icons);
      if (this.selection.mode === "default") {
        const entryKind = this.selection.entryKind;
        nextIcons.defaults[entryKind] = validatedIcon;
        this.formError = null;
        callbacks.onCommitIcons(nextIcons, `Saved ${entryKind} default icon.`);
        return;
      }
      const cleanName = this.editorDraft.name.trim();
      if (!cleanName) {
        this.formError = "Please enter a name for this icon setting.";
        callbacks.onRequestRerender();
        return;
      }
      const cleanPattern = this.editorDraft.pattern.trim();
      const regexCheck = validateIconRegexPattern(cleanPattern);
      if (!regexCheck.valid) {
        this.formError = regexCheck.error || "Please enter a valid JavaScript regular expression.";
        callbacks.onRequestRerender();
        return;
      }
      if (this.selection.mode === "newRule") {
        const newRule = {
          id: createIconRuleId(),
          name: cleanName.slice(0, 120),
          target: this.editorDraft.target,
          pattern: cleanPattern,
          icon: validatedIcon
        };
        nextIcons.rules.push(newRule);
        this.selection = { mode: "rule", ruleId: newRule.id };
        this.editorDraft = {
          name: newRule.name,
          target: newRule.target,
          pattern: newRule.pattern,
          icon: { ...newRule.icon }
        };
        this.formError = null;
        callbacks.onCommitIcons(nextIcons, `Added icon rule "${newRule.name}".`);
        return;
      }
      const ruleId = this.selection.ruleId;
      const idx = nextIcons.rules.findIndex((r) => r.id === ruleId);
      if (idx < 0) {
        this.formError = "This rule no longer exists.";
        callbacks.onRequestRerender();
        return;
      }
      nextIcons.rules[idx] = {
        id: ruleId,
        name: cleanName.slice(0, 120),
        target: this.editorDraft.target,
        pattern: cleanPattern,
        icon: validatedIcon
      };
      this.formError = null;
      callbacks.onCommitIcons(nextIcons, `Saved icon rule "${cleanName}".`);
    }
    validateDraftIcon(icon) {
      if (icon.kind === "lucide") {
        if (!isValidLucideIconName(icon.value)) {
          this.formError = "Please select a valid Lucide icon.";
          return null;
        }
        return {
          kind: "lucide",
          value: icon.value,
          lightColor: normalizeHexColor(icon.lightColor, "#16a34a"),
          darkColor: normalizeHexColor(icon.darkColor, "#4ade80")
        };
      }
      if (icon.kind === "emoji") {
        const val = icon.value.trim();
        if (!val) {
          this.formError = "Please select an emoji.";
          return null;
        }
        return { kind: "emoji", value: val };
      }
      const safeUrl = sanitizeIconUrl(icon.value);
      if (!safeUrl) {
        this.formError = "Image URL must start with https:// or be a valid raster base64 data:image/* URI.";
        return null;
      }
      return { kind: "url", value: safeUrl };
    }
    loadDraftForSelection(icons) {
      if (this.selection.mode === "default") {
        const spec = icons.defaults[this.selection.entryKind];
        this.editorDraft = {
          name: "",
          target: this.selection.entryKind,
          pattern: "",
          icon: { ...spec }
        };
        this.activePickerKind = spec.kind;
        return;
      }
      if (this.selection.mode === "rule") {
        const targetRuleId = this.selection.ruleId;
        const found = icons.rules.find((r) => r.id === targetRuleId);
        if (found) {
          this.editorDraft = {
            name: found.name,
            target: found.target,
            pattern: found.pattern,
            icon: { ...found.icon }
          };
          this.activePickerKind = found.icon.kind;
          return;
        }
      }
      this.editorDraft = this.createFallbackDraft(icons);
      this.activePickerKind = this.editorDraft.icon.kind;
    }
    createFallbackDraft(icons) {
      return {
        name: "",
        target: "food",
        pattern: "",
        icon: { ...icons.defaults.food }
      };
    }
  };

  // extension-src/cronometer/preferencesNutrientsTab.ts
  var PreferencesNutrientsTab = class {
    constructor() {
      this.selectedGroup = "all";
      this.searchQuery = "";
      this.showVisibleOnly = false;
      this.cacheClearing = false;
    }
    buildHtml(ctx) {
      const { nutrients, groupOrder, palette, theme } = ctx;
      const orderedGroups = getOrderedNutrientGroups(groupOrder);
      const totalCount = NUTRIENT_CATALOG.length;
      const totalEnabled = countEnabledNutrients(nutrients);
      const isDefault = areDayViewNutrientsDefault(nutrients);
      const isOrderDefault = isNutrientGroupOrderDefault(groupOrder);
      const cardOrderChipsHtml = orderedGroups.map((group, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === orderedGroups.length - 1;
        return `
          <div style="
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 8px;
            border: 1px solid ${palette.border};
            border-radius: 6px;
            background: ${palette.surface};
            font-size: 12px;
            color: ${palette.textPrimary};
          ">
            <span style="font-size: 11px; font-weight: 600; color: ${palette.textMuted};">${idx + 1}.</span>
            <span style="font-weight: 500;">${escapeHtml(group.label)}</span>
            <span style="display: inline-flex; gap: 2px; margin-left: 2px;">
              <button
                type="button"
                data-nutrient-order-move="${group.id}"
                data-nutrient-order-delta="-1"
                title="Move ${escapeHtml(group.label)} earlier"
                ${isFirst ? "disabled" : ""}
                style="
                  padding: 1px 5px;
                  border: 1px solid ${palette.border};
                  border-radius: 4px;
                  background: ${palette.btnSecondaryBg};
                  color: ${palette.btnSecondaryText};
                  font-size: 11px;
                  line-height: 1.2;
                  cursor: ${isFirst ? "not-allowed" : "pointer"};
                  opacity: ${isFirst ? "0.4" : "1"};
                "
              >\u2190</button>
              <button
                type="button"
                data-nutrient-order-move="${group.id}"
                data-nutrient-order-delta="1"
                title="Move ${escapeHtml(group.label)} later"
                ${isLast ? "disabled" : ""}
                style="
                  padding: 1px 5px;
                  border: 1px solid ${palette.border};
                  border-radius: 4px;
                  background: ${palette.btnSecondaryBg};
                  color: ${palette.btnSecondaryText};
                  font-size: 11px;
                  line-height: 1.2;
                  cursor: ${isLast ? "not-allowed" : "pointer"};
                  opacity: ${isLast ? "0.4" : "1"};
                "
              >\u2192</button>
            </span>
          </div>
        `;
      }).join("");
      const groupFilterButtonsHtml = [
        { id: "all", label: `All (${totalEnabled}/${totalCount})` },
        ...orderedGroups.map((group) => {
          const items = getNutrientsByGroup(group.id);
          const enabled = countEnabledNutrients(nutrients, group.id);
          return {
            id: group.id,
            label: `${group.label} (${enabled}/${items.length})`
          };
        })
      ].map((tab) => {
        const active = this.selectedGroup === tab.id;
        return `
          <button
            type="button"
            data-nutrient-group-filter="${tab.id}"
            style="
              padding: 5px 10px;
              border: 1px solid ${active ? palette.accentBlue : palette.border};
              border-radius: 6px;
              background: ${active ? palette.accentBlue : palette.btnSecondaryBg};
              color: ${active ? "#ffffff" : palette.btnSecondaryText};
              font-size: 11.5px;
              font-weight: ${active ? "600" : "500"};
              cursor: pointer;
              white-space: nowrap;
            "
          >${escapeHtml(tab.label)}</button>
        `;
      }).join("");
      const groupsToRender = this.selectedGroup === "all" ? orderedGroups : orderedGroups.filter((g) => g.id === this.selectedGroup);
      const normalizedQuery = this.searchQuery.trim().toLowerCase();
      const cardsHtml = groupsToRender.map(
        (group) => this.buildGroupCardHtml(group.id, group.label, nutrients, normalizedQuery, theme, palette)
      ).filter(Boolean).join("");
      const cacheBtnLabel = this.cacheClearing ? "Clearing cache\u2026" : ctx.nutrientCacheCount > 0 ? `Clear nutrient cache (${ctx.nutrientCacheCount})` : "Clear nutrient cache";
      const gdriveConnected = ctx.h2Status.connected && ctx.h2Status.connectedCloudDrives.includes("gdrive");
      const directConvertReady = gdriveConnected && ctx.h2Status.capabilities.googleDriveConvert === true && ctx.h2Status.accessMode !== "readonly";
      const hasCustomFolder = Boolean(
        ctx.googleSheetsExportFolderPath || ctx.googleSheetsExportFolderId
      );
      const folderSummaryText = ctx.googleSheetsExportFolderPath ? `Google Drive / ${ctx.googleSheetsExportFolderPath}` : ctx.googleSheetsExportFolderId ? `Google Drive folder (${ctx.googleSheetsExportFolderId})` : "Google Drive root (default)";
      const sheetsStatusText = directConvertReady ? `Direct in-memory .xlsx \u2192 Google Sheet conversion ready (Clockie H2 v${ctx.h2Status.negotiatedVersion || "1.8"})` : gdriveConnected && ctx.h2Status.accessMode === "readonly" ? "Clockie H2 is in read-only mode \u2014 Create in Google Sheets will open this folder and copy TSV to paste." : gdriveConnected ? `Clockie H2 v${ctx.h2Status.negotiatedVersion || "1.7"} connected \u2014 Create in Google Sheets opens this folder and copies TSV to paste. Upgrade H2 to v1.8 for one-click populated sheets.` : "Connect Google Drive in Clockie H2 to choose a target folder (otherwise exports open sheets.new with TSV copied).";
      const sheetsStatusColor = directConvertReady ? palette.accentGreen : gdriveConnected ? palette.accentBlue : palette.textMuted;
      const detectedTargetText = ctx.detectedCalorieTargetKcal !== null ? `Auto-detected from Cronometer: ${ctx.detectedCalorieTargetKcal.toLocaleString()} kcal` : "Not detected yet \u2014 open Cronometer Diary or More \u2192 Targets + Profile to detect automatically.";
      const hasCalorieOverride = ctx.dailyCalorieTargetOverride !== null;
      const calorieOverrideInputValue = ctx.dailyCalorieTargetOverride !== null ? String(ctx.dailyCalorieTargetOverride) : "";
      return `
      <div style="max-width: 1040px; width: 100%; display: flex; flex-direction: column; gap: 14px;">
        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
          <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px;">
            <div style="flex: 1 1 300px; min-width: 0;">
              <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Day View Nutrient Targets</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
                Choose which nutrients appear in the Day View nutrient cards, along with each nutrient's Daily Target (RDA), Maximum limit, and card order. Included in Preferences JSON export and import.
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0;">
              <button
                type="button"
                id="sc-nutrients-import-cronometer"
                title="Reads Visible, Daily Target, Maximum, Units, and Energy Target from Cronometer"
                style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer;"
              >Import from Cronometer</button>
              <button
                type="button"
                id="sc-nutrients-reset-defaults"
                ${isDefault ? "disabled" : ""}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 11px; font-size: 12px; font-weight: 500; cursor: ${isDefault ? "not-allowed" : "pointer"}; opacity: ${isDefault ? "0.55" : "1"};"
              >Reset defaults</button>
              <button
                type="button"
                id="sc-nutrients-clear-cache"
                ${this.cacheClearing ? "disabled" : ""}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 11px; font-size: 12px; font-weight: 500; cursor: ${this.cacheClearing ? "not-allowed" : "pointer"}; opacity: ${this.cacheClearing ? "0.6" : "1"};"
              >${escapeHtml(cacheBtnLabel)}</button>
            </div>
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-direction: column; gap: 7px;">
            <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
              <div style="font-size: 12px; font-weight: 600; color: ${palette.textPrimary};">
                Card display order
                <span style="font-weight: 400; color: ${palette.textMuted}; margin-left: 6px;">Controls the order of the 5 nutrient cards in Day View</span>
              </div>
              <button
                type="button"
                id="sc-nutrients-reset-order"
                ${isOrderDefault ? "disabled" : ""}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 500; cursor: ${isOrderDefault ? "not-allowed" : "pointer"}; opacity: ${isOrderDefault ? "0.55" : "1"};"
              >Reset order</button>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
              ${cardOrderChipsHtml}
            </div>
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
              ${groupFilterButtonsHtml}
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px;">
              <input
                type="text"
                id="sc-nutrients-search"
                value="${escapeHtml(this.searchQuery)}"
                placeholder="Filter nutrients\u2026"
                style="width: 185px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 9px; font-size: 12px; outline: none;"
              />
              <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: ${palette.textPrimary}; cursor: pointer; white-space: nowrap;">
                <input type="checkbox" id="sc-nutrients-visible-only" ${this.showVisibleOnly ? "checked" : ""} style="cursor: pointer;" />
                <span>Visible only</span>
              </label>
            </div>
          </div>
        </div>

        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
            <div style="flex: 1 1 280px; min-width: 0;">
              <div style="font-size: 13.5px; font-weight: 600; color: ${palette.textPrimary};">Daily Calorie Target</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
                Used as the denominator for the Day View summary percentage (Net calories \xF7 Daily target). Leave override blank to use the live target detected from Cronometer.
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0;">
              <label for="sc-nutrients-calorie-target-override" style="font-size: 12px; color: ${palette.textMuted};">Override (kcal):</label>
              <input
                type="number"
                id="sc-nutrients-calorie-target-override"
                min="${MIN_DAILY_CALORIE_TARGET_KCAL}"
                max="${MAX_DAILY_CALORIE_TARGET_KCAL}"
                step="1"
                placeholder="Auto"
                value="${escapeHtml(calorieOverrideInputValue)}"
                style="width: 104px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 8px; font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; outline: none;"
              />
              <button
                type="button"
                id="sc-nutrients-calorie-target-clear"
                ${hasCalorieOverride ? "" : "disabled"}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 500; cursor: ${hasCalorieOverride ? "pointer" : "not-allowed"}; opacity: ${hasCalorieOverride ? "1" : "0.55"};"
              >Clear</button>
            </div>
          </div>
          <div style="font-size: 12px; color: ${ctx.detectedCalorieTargetKcal !== null ? palette.accentGreen : palette.textMuted};">
            ${escapeHtml(detectedTargetText)}
          </div>
        </div>

        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px;">
            <div style="flex: 1 1 300px; min-width: 0;">
              <div style="font-size: 13.5px; font-weight: 600; color: ${palette.textPrimary};">Google Sheets Export Folder</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
                Choose the Google Drive folder used when clicking <strong>Create in Google Sheets</strong> from a nutrient breakdown modal or spreadsheet tab.
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0;">
              <button
                type="button"
                id="sc-nutrients-choose-gsheets-folder"
                ${gdriveConnected ? "" : "disabled"}
                title="${gdriveConnected ? "Browse Google Drive folders via Clockie H2 Bridge" : "Connect Google Drive in Clockie H2 first"}"
                style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: ${gdriveConnected ? "pointer" : "not-allowed"}; opacity: ${gdriveConnected ? "1" : "0.55"};"
              >Choose folder</button>
              <button
                type="button"
                id="sc-nutrients-clear-gsheets-folder"
                ${hasCustomFolder ? "" : "disabled"}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 11px; font-size: 12px; font-weight: 500; cursor: ${hasCustomFolder ? "pointer" : "not-allowed"}; opacity: ${hasCustomFolder ? "1" : "0.55"};"
              >Clear</button>
            </div>
          </div>
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; color: ${palette.textPrimary};">
            <span style="color: ${palette.textMuted};">Target folder:</span>
            <strong style="font-weight: 600;">${escapeHtml(folderSummaryText)}</strong>
            ${ctx.googleSheetsExportFolderId ? `<code style="background: ${palette.codeBg}; border: 1px solid ${palette.border}; border-radius: 4px; padding: 1px 6px; font-size: 11px; color: ${palette.textMuted};">ID: ${escapeHtml(ctx.googleSheetsExportFolderId)}</code>` : ""}
          </div>
          <div style="font-size: 11.5px; color: ${sheetsStatusColor}; line-height: 1.4;">
            ${escapeHtml(sheetsStatusText)}
          </div>
        </div>

        <div id="sc-nutrients-groups-wrap" style="display: flex; flex-direction: column; gap: 14px;">
          ${cardsHtml || `<div style="padding: 18px; text-align: center; font-size: 12px; color: ${palette.textMuted}; background: ${palette.cardBg}; border: 1px dashed ${palette.border}; border-radius: 8px;">No nutrients match the current filter.</div>`}
        </div>
      </div>
    `;
    }
    buildGroupCardHtml(groupId, groupLabel, nutrients, normalizedQuery, theme, palette) {
      const allItems = getNutrientsByGroup(groupId);
      const enabledCount = countEnabledNutrients(nutrients, groupId);
      const filteredItems = allItems.filter((entry) => {
        const pref = nutrients[entry.key];
        if (this.showVisibleOnly && !pref?.enabled) return false;
        if (normalizedQuery && !entry.name.toLowerCase().includes(normalizedQuery)) return false;
        return true;
      });
      if (filteredItems.length === 0) return "";
      const inputStyle = `
      width: 96px;
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 5px;
      padding: 4px 7px;
      font-size: 12px;
      font-family: inherit;
      font-variant-numeric: tabular-nums;
      text-align: right;
      outline: none;
      box-sizing: border-box;
    `;
      const rowsHtml = filteredItems.map((entry) => this.buildNutrientRowHtml(entry, nutrients, inputStyle, theme, palette)).join("");
      return `
      <section style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; overflow: hidden;">
        <div style="padding: 10px 14px; background: ${palette.headerBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: flex; align-items: baseline; gap: 8px;">
            <span style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(groupLabel)}</span>
            <span style="font-size: 11.5px; color: ${palette.textMuted};">${enabledCount} of ${allItems.length} visible</span>
          </div>
          <div style="display: inline-flex; align-items: center; gap: 6px;">
            <button type="button" data-nutrient-group-toggle="${groupId}" data-nutrient-group-val="true" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 500; cursor: pointer;">Show all</button>
            <button type="button" data-nutrient-group-toggle="${groupId}" data-nutrient-group-val="false" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 500; cursor: pointer;">Hide all</button>
          </div>
        </div>
        <div style="overflow-x: auto;">
          <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
            <thead>
              <tr style="border-bottom: 1px solid ${palette.border}; color: ${palette.textMuted}; font-size: 11px; font-weight: 600;">
                <th style="text-align: center; padding: 7px 10px; width: 64px;">Visible</th>
                <th style="text-align: left; padding: 7px 10px;">Nutrient</th>
                <th style="text-align: right; padding: 7px 10px; width: 116px;">RDA (Target)</th>
                <th style="text-align: right; padding: 7px 10px; width: 116px;">Maximum</th>
                <th style="text-align: left; padding: 7px 12px; width: 84px;">Unit</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </section>
    `;
    }
    buildNutrientRowHtml(entry, nutrients, inputStyle, theme, palette) {
      const pref = nutrients[entry.key] ?? {
        enabled: entry.defaultEnabled,
        rda: entry.defaultRda,
        max: entry.defaultMax,
        unit: entry.defaultUnit
      };
      const indentPx = entry.indent * 16;
      const rowMutedOpacity = pref.enabled ? "1" : "0.62";
      const hasInvalidRange = pref.rda !== null && pref.max !== null && pref.max < pref.rda;
      const maxBorderColor = hasInvalidRange ? palette.accentRed : palette.border;
      const rowBg = entry.indent === 0 ? theme === "dark" ? "rgba(15, 23, 42, 0.35)" : "rgba(241, 245, 249, 0.6)" : "transparent";
      const unitCellHtml = entry.allowedUnits && entry.allowedUnits.length > 1 ? `
          <select
            data-nutrient-unit="${escapeHtml(entry.key)}"
            aria-label="${escapeHtml(entry.name)} unit"
            style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 6px; font-size: 11.5px; cursor: pointer;"
          >
            ${entry.allowedUnits.map(
        (unitOpt) => `<option value="${escapeHtml(unitOpt)}" ${pref.unit === unitOpt ? "selected" : ""}>${escapeHtml(unitOpt)}</option>`
      ).join("")}
          </select>
        ` : `<span style="color: ${palette.textMuted}; font-size: 12px;">${escapeHtml(pref.unit)}</span>`;
      return `
      <tr style="border-bottom: 1px solid ${palette.border}; background: ${rowBg}; opacity: ${rowMutedOpacity};">
        <td style="text-align: center; padding: 6px 10px;">
          <input
            type="checkbox"
            aria-label="Show ${escapeHtml(entry.name)}"
            data-nutrient-enabled="${escapeHtml(entry.key)}"
            ${pref.enabled ? "checked" : ""}
            style="cursor: pointer;"
          />
        </td>
        <td style="padding: 6px 10px; padding-left: ${10 + indentPx}px; color: ${palette.textPrimary}; font-weight: ${entry.indent === 0 ? "600" : "400"};">
          ${escapeHtml(entry.name)}
        </td>
        <td style="text-align: right; padding: 5px 10px;">
          <input
            type="number"
            min="0"
            step="any"
            placeholder="\u2014"
            aria-label="${escapeHtml(entry.name)} RDA"
            data-nutrient-rda="${escapeHtml(entry.key)}"
            value="${escapeHtml(formatNutrientLimitInput(pref.rda))}"
            style="${inputStyle}"
          />
        </td>
        <td style="text-align: right; padding: 5px 10px;">
          <input
            type="number"
            min="0"
            step="any"
            placeholder="\u2014"
            title="${hasInvalidRange ? "Maximum is lower than RDA" : ""}"
            aria-label="${escapeHtml(entry.name)} maximum"
            data-nutrient-max="${escapeHtml(entry.key)}"
            value="${escapeHtml(formatNutrientLimitInput(pref.max))}"
            style="${inputStyle} border-color: ${maxBorderColor};"
          />
        </td>
        <td style="padding: 6px 12px;">
          ${unitCellHtml}
        </td>
      </tr>
    `;
    }
    bindEvents(root, ctx, callbacks) {
      let working = cloneDayViewNutrients(ctx.nutrients);
      const orderedGroups = getOrderedNutrientGroups(ctx.groupOrder);
      for (const btn of Array.from(
        root.querySelectorAll("[data-nutrient-order-move]")
      )) {
        btn.addEventListener("click", () => {
          const groupId = btn.dataset.nutrientOrderMove;
          const delta = btn.dataset.nutrientOrderDelta === "-1" ? -1 : 1;
          if (!groupId) return;
          const nextOrder = moveNutrientGroupInOrder(ctx.groupOrder, groupId, delta);
          callbacks.onUpdateGroupOrder(nextOrder);
        });
      }
      root.querySelector("#sc-nutrients-reset-order")?.addEventListener("click", () => {
        callbacks.onUpdateGroupOrder(createDefaultNutrientGroupOrder());
        callbacks.onStatusBanner("Nutrient card order reset to default. Click Save to apply.", "info");
      });
      root.querySelector("#sc-nutrients-choose-gsheets-folder")?.addEventListener("click", () => {
        if (!callbacks.onChooseGoogleSheetsFolder) return;
        void callbacks.onChooseGoogleSheetsFolder().then((picked) => {
          if (!picked) return;
          const label = picked.folderPath ? `Google Drive / ${picked.folderPath}` : "Google Drive root";
          callbacks.onStatusBanner(
            `Selected ${label} for Google Sheets exports. Click Save to apply.`,
            "success"
          );
        }).catch((err) => {
          callbacks.onStatusBanner(
            err instanceof Error ? err.message : "Could not choose Google Drive folder.",
            "error"
          );
        });
      });
      root.querySelector("#sc-nutrients-clear-gsheets-folder")?.addEventListener("click", () => {
        callbacks.onClearGoogleSheetsFolder();
        callbacks.onStatusBanner(
          "Cleared Google Sheets export folder (reverted to Drive root). Click Save to apply.",
          "info"
        );
      });
      for (const btn of Array.from(
        root.querySelectorAll("[data-nutrient-group-filter]")
      )) {
        btn.addEventListener("click", () => {
          const nextGroup = btn.dataset.nutrientGroupFilter;
          if (!nextGroup) return;
          this.selectedGroup = nextGroup;
          callbacks.onRequestRerender();
        });
      }
      const searchInput = root.querySelector("#sc-nutrients-search");
      searchInput?.addEventListener("input", () => {
        this.searchQuery = searchInput.value;
        const groupsWrap2 = root.querySelector("#sc-nutrients-groups-wrap");
        if (!groupsWrap2) return;
        const groupsToRender = this.selectedGroup === "all" ? orderedGroups : orderedGroups.filter((g) => g.id === this.selectedGroup);
        const normalizedQuery = this.searchQuery.trim().toLowerCase();
        const cardsHtml = groupsToRender.map(
          (group) => this.buildGroupCardHtml(
            group.id,
            group.label,
            working,
            normalizedQuery,
            ctx.theme,
            ctx.palette
          )
        ).filter(Boolean).join("");
        groupsWrap2.innerHTML = cardsHtml || `<div style="padding: 18px; text-align: center; font-size: 12px; color: ${ctx.palette.textMuted}; background: ${ctx.palette.cardBg}; border: 1px dashed ${ctx.palette.border}; border-radius: 8px;">No nutrients match the current filter.</div>`;
        this.bindTableRowEvents(groupsWrap2, () => working, (next, rerender) => {
          working = next;
          callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(next), rerender);
        });
      });
      root.querySelector("#sc-nutrients-visible-only")?.addEventListener("change", (ev) => {
        this.showVisibleOnly = ev.target.checked;
        callbacks.onRequestRerender();
      });
      const calorieOverrideInput = root.querySelector(
        "#sc-nutrients-calorie-target-override"
      );
      calorieOverrideInput?.addEventListener("input", () => {
        const raw = calorieOverrideInput.value.trim();
        if (!raw) {
          callbacks.onUpdateCalorieTargetOverride(null, false);
          return;
        }
        const parsed = normalizeOptionalCalorieTarget(raw, null);
        if (parsed !== null) {
          callbacks.onUpdateCalorieTargetOverride(parsed, false);
        }
      });
      calorieOverrideInput?.addEventListener("change", () => {
        const raw = calorieOverrideInput.value.trim();
        if (!raw) {
          callbacks.onUpdateCalorieTargetOverride(null, true);
          return;
        }
        const parsed = normalizeOptionalCalorieTarget(raw, null);
        if (parsed === null) {
          callbacks.onStatusBanner(
            `Daily calorie target override must be between ${MIN_DAILY_CALORIE_TARGET_KCAL} and ${MAX_DAILY_CALORIE_TARGET_KCAL.toLocaleString()} kcal.`,
            "error"
          );
          callbacks.onRequestRerender();
          return;
        }
        callbacks.onUpdateCalorieTargetOverride(parsed, true);
      });
      root.querySelector("#sc-nutrients-calorie-target-clear")?.addEventListener("click", () => {
        callbacks.onUpdateCalorieTargetOverride(null, true);
        callbacks.onStatusBanner(
          "Cleared daily calorie target override (using Cronometer target). Click Save to apply.",
          "info"
        );
      });
      root.querySelector("#sc-nutrients-import-cronometer")?.addEventListener("click", () => {
        const result = scrapeCronometerNutrientTargets(document, working);
        const detectedTarget = scrapeCronometerCalorieTarget(document);
        if (detectedTarget !== null) {
          callbacks.onDetectedCalorieTarget?.(detectedTarget);
        }
        if (!result.found && detectedTarget === null) {
          callbacks.onStatusBanner(
            "Open Cronometer -> More -> Targets + Profile -> Nutrient Targets (or Diary), then click Import from Cronometer again.",
            "info"
          );
          return;
        }
        if (!result.found && detectedTarget !== null) {
          callbacks.onStatusBanner(
            `Detected daily calorie target (${detectedTarget.toLocaleString()} kcal) from Cronometer.`,
            "success"
          );
          return;
        }
        working = cloneDayViewNutrients(result.preferences);
        callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(working), false);
        const targetSuffix = detectedTarget !== null ? ` and detected daily calorie target (${detectedTarget.toLocaleString()} kcal)` : "";
        callbacks.onStatusBanner(
          `Imported ${result.matchedCount} nutrient targets (${result.enabledCount} visible)${targetSuffix} from Cronometer. Click Save to apply.`,
          "success"
        );
      });
      root.querySelector("#sc-nutrients-reset-defaults")?.addEventListener("click", () => {
        working = createDefaultDayViewNutrients();
        callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(working), false);
        callbacks.onStatusBanner("Nutrient targets reset to built-in defaults. Click Save to apply.", "info");
      });
      root.querySelector("#sc-nutrients-clear-cache")?.addEventListener("click", () => {
        if (this.cacheClearing) return;
        this.cacheClearing = true;
        callbacks.onRequestRerender();
        void callbacks.onClearNutrientCache().then((clearedCount) => {
          this.cacheClearing = false;
          callbacks.onStatusBanner(
            clearedCount > 0 ? `Cleared ${clearedCount} cached food nutrient ${clearedCount === 1 ? "entry" : "entries"}.` : "Food nutrient cache is already empty.",
            "info"
          );
        }).catch((err) => {
          this.cacheClearing = false;
          callbacks.onStatusBanner(
            err instanceof Error ? err.message : "Failed to clear food nutrient cache.",
            "error"
          );
        });
      });
      const groupsWrap = root.querySelector("#sc-nutrients-groups-wrap");
      if (groupsWrap) {
        this.bindTableRowEvents(groupsWrap, () => working, (next, rerender) => {
          working = next;
          callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(next), rerender);
        });
      }
    }
    bindTableRowEvents(scope, getWorking, commit) {
      for (const btn of Array.from(
        scope.querySelectorAll("[data-nutrient-group-toggle]")
      )) {
        btn.addEventListener("click", () => {
          const groupId = btn.dataset.nutrientGroupToggle;
          const enabled = btn.dataset.nutrientGroupVal === "true";
          if (!groupId) return;
          const next = cloneDayViewNutrients(getWorking());
          for (const entry of getNutrientsByGroup(groupId)) {
            if (next[entry.key]) {
              next[entry.key] = { ...next[entry.key], enabled };
            }
          }
          commit(next, true);
        });
      }
      for (const checkbox of Array.from(
        scope.querySelectorAll("[data-nutrient-enabled]")
      )) {
        checkbox.addEventListener("change", () => {
          const key = checkbox.dataset.nutrientEnabled;
          if (!key) return;
          const next = cloneDayViewNutrients(getWorking());
          if (!next[key]) return;
          next[key] = { ...next[key], enabled: checkbox.checked };
          commit(next, true);
        });
      }
      for (const input of Array.from(
        scope.querySelectorAll("[data-nutrient-rda]")
      )) {
        const key = input.dataset.nutrientRda;
        if (!key) continue;
        input.addEventListener("input", () => {
          const next = cloneDayViewNutrients(getWorking());
          if (!next[key]) return;
          next[key] = { ...next[key], rda: parseOptionalNutrientLimit(input.value) };
          commit(next, false);
        });
        input.addEventListener("change", () => {
          const next = cloneDayViewNutrients(getWorking());
          if (!next[key]) return;
          next[key] = { ...next[key], rda: parseOptionalNutrientLimit(input.value) };
          commit(next, true);
        });
      }
      for (const input of Array.from(
        scope.querySelectorAll("[data-nutrient-max]")
      )) {
        const key = input.dataset.nutrientMax;
        if (!key) continue;
        input.addEventListener("input", () => {
          const next = cloneDayViewNutrients(getWorking());
          if (!next[key]) return;
          next[key] = { ...next[key], max: parseOptionalNutrientLimit(input.value) };
          commit(next, false);
        });
        input.addEventListener("change", () => {
          const next = cloneDayViewNutrients(getWorking());
          if (!next[key]) return;
          next[key] = { ...next[key], max: parseOptionalNutrientLimit(input.value) };
          commit(next, true);
        });
      }
      for (const select of Array.from(
        scope.querySelectorAll("[data-nutrient-unit]")
      )) {
        select.addEventListener("change", () => {
          const key = select.dataset.nutrientUnit;
          if (!key) return;
          const next = cloneDayViewNutrients(getWorking());
          if (!next[key]) return;
          next[key] = { ...next[key], unit: select.value };
          commit(next, true);
        });
      }
    }
  };

  // extension-src/cronometer/preferencesView.ts
  var PREFS_CONTENT_MAX_WIDTH = "820px";
  var LIGHT_PREFS = {
    surface: "#ffffff",
    headerBg: "#f8fafc",
    cardBg: "#f8fafc",
    codeBg: "#f1f5f9",
    border: "#cbd5e1",
    textPrimary: "#0f172a",
    textMuted: "#475569",
    accentGreen: "#16a34a",
    accentBlue: "#2563eb",
    accentRed: "#dc2626",
    btnSecondaryBg: "#ffffff",
    btnSecondaryText: "#0f172a",
    toggleBg: "#e2e8f0",
    toggleBorder: "#cbd5e1",
    codeText: "#166534"
  };
  var DARK_PREFS = {
    surface: "#0f172a",
    headerBg: "#0b1120",
    cardBg: "#1e293b",
    codeBg: "#0b1120",
    border: "#334155",
    textPrimary: "#f8fafc",
    textMuted: "#94a3b8",
    accentGreen: "#4caf50",
    accentBlue: "#3b82f6",
    accentRed: "#ef4444",
    btnSecondaryBg: "#1e293b",
    btnSecondaryText: "#f8fafc",
    toggleBg: "#0b1120",
    toggleBorder: "#334155",
    codeText: "#4caf50"
  };
  var SUB_TABS = [
    { id: "general", label: "General" },
    { id: "icons", label: "Icons" },
    { id: "nutrients", label: "Nutrients" },
    { id: "apiProfiles", label: "API Profiles" },
    { id: "shortcodes", label: "Shortcodes" },
    { id: "mappings", label: "Mappings" },
    { id: "drinks", label: "Drinks" },
    { id: "endings", label: "Endings" },
    { id: "exclusions", label: "Exclusions" }
  ];
  var CONFIG_META = {
    shortcodes: { file: "shortcodes.json", label: "Shortcodes" },
    mappings: { file: "mappings.json", label: "Mappings" },
    drinks: { file: "drinks.json", label: "Drinks Excluded" },
    endings: { file: "endings.json", label: "Trim Endings" },
    exclusions: { file: "exclusions.json", label: "Grocery Exclusions" }
  };
  function formatTimestamp(iso) {
    if (!iso) return "Built-in default";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return `Updated ${date.toLocaleString()}`;
  }
  function arePreferencesEqual(a, b) {
    return a.directMode === b.directMode && a.directAutoRefresh === b.directAutoRefresh && a.onlyShowErrorMessages === b.onlyShowErrorMessages && a.theme === b.theme && a.useCloudDrive === b.useCloudDrive && a.cloudDriveProvider === b.cloudDriveProvider && a.cloudPrefsPath === b.cloudPrefsPath && a.hideCookiePreferencesButton === b.hideCookiePreferencesButton && a.hideSupportButton === b.hideSupportButton && a.calendarPinnedMode === b.calendarPinnedMode && a.calendarPinnedYearOffset === b.calendarPinnedYearOffset && a.calendarPinnedFixedMonth === b.calendarPinnedFixedMonth && a.calendarPinnedFixedYear === b.calendarPinnedFixedYear && a.dayViewColors.light.groupHeaderBg === b.dayViewColors.light.groupHeaderBg && a.dayViewColors.light.noteRowBg === b.dayViewColors.light.noteRowBg && a.dayViewColors.light.exerciseRowBg === b.dayViewColors.light.exerciseRowBg && a.dayViewColors.dark.groupHeaderBg === b.dayViewColors.dark.groupHeaderBg && a.dayViewColors.dark.noteRowBg === b.dayViewColors.dark.noteRowBg && a.dayViewColors.dark.exerciseRowBg === b.dayViewColors.dark.exerciseRowBg && DAY_VIEW_COLUMN_KEYS.every((key) => a.dayViewColumnWidths[key] === b.dayViewColumnWidths[key]) && areDayViewIconsEqual(a.dayViewIcons, b.dayViewIcons) && areDayViewNutrientsEqual(a.dayViewNutrients, b.dayViewNutrients) && areNutrientGroupOrdersEqual(a.dayViewNutrientGroupOrder, b.dayViewNutrientGroupOrder) && a.googleSheetsExportFolderPath === b.googleSheetsExportFolderPath && a.googleSheetsExportFolderId === b.googleSheetsExportFolderId && a.dailyCalorieTargetOverride === b.dailyCalorieTargetOverride;
  }
  var CronometerPreferencesView = class {
    constructor(iconCatalog) {
      this.nutrientsTab = new PreferencesNutrientsTab();
      this.callbacks = null;
      this.containerEl = null;
      this.fileInputEl = null;
      this.currentState = null;
      this.draftPrefs = null;
      this.statusBanner = null;
      this.configErrorText = null;
      this.statusTimerId = null;
      this.scrollPositions = /* @__PURE__ */ new Map();
      this.renderedSubTab = null;
      this.iconsTab = new PreferencesIconsTab(iconCatalog);
      this.unsubscribeCatalog = iconCatalog.onChange(() => {
        if (this.currentState?.visible && this.currentState.activeSubTab === "icons") {
          this.renderContent();
        }
      });
    }
    mount(callbacks) {
      this.callbacks = callbacks;
    }
    resetDraft(prefs) {
      this.draftPrefs = cloneUserPreferences(prefs);
      this.configErrorText = null;
      if (this.currentState?.visible) {
        this.renderContent();
      }
    }
    openIconRuleForEntry(entryName, savedPrefs) {
      this.draftPrefs = cloneUserPreferences(savedPrefs);
      this.configErrorText = null;
      const outcome = this.iconsTab.openOrCreateRuleForEntry(
        entryName,
        this.draftPrefs.dayViewIcons
      );
      const banner = outcome.mode === "existing" ? `Editing existing icon rule "${outcome.ruleName}".` : `New icon rule pre-filled for "${outcome.ruleName}". Choose an icon and click Save.`;
      this.setStatusBanner(banner, "info");
    }
    clearScrollPositions() {
      this.scrollPositions.clear();
    }
    render(state) {
      this.captureCurrentScroll();
      const wasVisible = this.currentState?.visible ?? false;
      const prevSaved = this.currentState?.savedPreferences;
      this.currentState = state;
      if (!this.draftPrefs || !wasVisible && state.visible || prevSaved && !arePreferencesEqual(prevSaved, state.savedPreferences)) {
        this.draftPrefs = cloneUserPreferences(state.savedPreferences);
      }
      if (!state.visible) {
        this.renderedSubTab = null;
        if (this.containerEl) {
          this.containerEl.style.display = "none";
        }
        return;
      }
      this.ensureContainer();
      if (!this.containerEl) return;
      this.containerEl.style.display = "flex";
      this.containerEl.style.left = `${state.leftOffset}px`;
      this.renderContent(false);
    }
    dispose() {
      this.unsubscribeCatalog();
      if (this.statusTimerId !== null) {
        window.clearTimeout(this.statusTimerId);
        this.statusTimerId = null;
      }
      this.scrollPositions.clear();
      this.renderedSubTab = null;
      this.containerEl?.remove();
      this.fileInputEl?.remove();
      this.containerEl = null;
      this.fileInputEl = null;
      this.callbacks = null;
      this.currentState = null;
      this.draftPrefs = null;
    }
    ensureContainer() {
      if (this.containerEl) return;
      const el = document.createElement("div");
      el.id = "cronometer-wb-preferences-panel";
      Object.assign(el.style, {
        position: "fixed",
        top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
        left: "0px",
        right: "0",
        bottom: `${STATUS_BAR_HEIGHT}px`,
        display: "none",
        flexDirection: "column",
        boxSizing: "border-box",
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
        zIndex: "999997",
        overflow: "hidden"
      });
      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = ".json,application/json";
      fileInput.style.display = "none";
      fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        fileInput.value = "";
        if (!file) return;
        void file.text().then(async (rawText) => {
          try {
            const summary = await this.callbacks?.onImportUnifiedJson(rawText);
            this.setStatusBanner(summary || "Imported preferences JSON.", "success");
          } catch (err) {
            this.setStatusBanner(
              err instanceof Error ? err.message : "Failed to import JSON file.",
              "error"
            );
          }
        });
      });
      document.body.appendChild(fileInput);
      document.body.appendChild(el);
      this.fileInputEl = fileInput;
      this.containerEl = el;
    }
    setStatusBanner(text, tone) {
      this.statusBanner = { text, tone };
      if (this.statusTimerId !== null) {
        window.clearTimeout(this.statusTimerId);
      }
      this.statusTimerId = window.setTimeout(() => {
        this.statusTimerId = null;
        this.statusBanner = null;
        if (this.currentState?.visible) {
          this.renderContent();
        }
      }, 4e3);
      if (this.currentState?.visible) {
        this.renderContent();
      }
    }
    renderContent(captureBeforeRender = true) {
      const state = this.currentState;
      const draft = this.draftPrefs;
      if (!this.containerEl || !state || !draft) return;
      if (captureBeforeRender) {
        this.captureCurrentScroll();
      }
      const effectiveTheme = draft.theme;
      const palette = effectiveTheme === "light" ? LIGHT_PREFS : DARK_PREFS;
      const isDirty = !arePreferencesEqual(draft, state.savedPreferences);
      this.containerEl.style.backgroundColor = palette.surface;
      this.containerEl.style.color = palette.textPrimary;
      const statusBadgeHtml = this.statusBanner ? `<span style="font-size: 11px; font-weight: 600; color: ${this.statusBanner.tone === "error" ? palette.accentRed : this.statusBanner.tone === "success" ? palette.accentGreen : palette.accentBlue};">${escapeHtml(this.statusBanner.text)}</span>` : isDirty ? `<span style="font-size: 11px; font-weight: 600; color: ${palette.accentBlue};">Unsaved changes</span>` : "";
      const subTabsHtml = SUB_TABS.map((tab) => {
        const active = state.activeSubTab === tab.id;
        const countBadge = this.getSubTabCountLabel(tab.id, state);
        return `
        <button type="button" data-prefs-subtab="${tab.id}" style="
          padding: 8px 12px;
          background: transparent;
          border: none;
          border-bottom: 2px solid ${active ? palette.accentGreen : "transparent"};
          color: ${active ? palette.textPrimary : palette.textMuted};
          font-size: 12px;
          font-weight: ${active ? "600" : "500"};
          cursor: pointer;
          white-space: nowrap;
        ">${escapeHtml(tab.label)}${countBadge}</button>
      `;
      }).join("");
      let bodyHtml = "";
      if (state.activeSubTab === "general") {
        bodyHtml = this.buildGeneralBodyHtml(draft, state, palette);
      } else if (state.activeSubTab === "icons") {
        bodyHtml = this.iconsTab.buildHtml({
          theme: effectiveTheme,
          colors: draft.dayViewColors,
          icons: draft.dayViewIcons,
          palette
        });
      } else if (state.activeSubTab === "nutrients") {
        bodyHtml = this.nutrientsTab.buildHtml({
          theme: effectiveTheme,
          nutrients: draft.dayViewNutrients,
          groupOrder: draft.dayViewNutrientGroupOrder,
          dailyCalorieTargetOverride: draft.dailyCalorieTargetOverride,
          detectedCalorieTargetKcal: state.detectedCalorieTargetKcal ?? null,
          googleSheetsExportFolderPath: draft.googleSheetsExportFolderPath,
          googleSheetsExportFolderId: draft.googleSheetsExportFolderId,
          h2Status: state.h2Status,
          palette,
          nutrientCacheCount: state.nutrientCacheCount ?? 0
        });
      } else if (state.activeSubTab === "apiProfiles") {
        bodyHtml = this.buildApiProfilesBodyHtml(state, palette);
      } else {
        bodyHtml = this.buildConfigSectionBodyHtml(state.activeSubTab, state, palette);
      }
      const headerMaxWidth = state.activeSubTab === "icons" || state.activeSubTab === "nutrients" ? "1040px" : PREFS_CONTENT_MAX_WIDTH;
      this.containerEl.innerHTML = `
      <div style="
        padding: 12px 18px;
        background: ${palette.headerBg};
        border-bottom: 1px solid ${palette.border};
        flex-shrink: 0;
      ">
        <div style="
          max-width: ${headerMaxWidth};
          width: 100%;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        ">
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px;">
            <h2 style="margin: 0; font-size: 16px; font-weight: 600; color: ${palette.textPrimary};">Preferences</h2>
            ${statusBadgeHtml}
          </div>
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <button type="button" id="cronometer-prefs-save" style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Save</button>
            <button type="button" id="cronometer-prefs-close" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Close</button>
          </div>
        </div>
      </div>

      <div style="
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 2px;
        padding: 0 14px;
        background: ${palette.headerBg};
        border-bottom: 1px solid ${palette.border};
        flex-shrink: 0;
      ">${subTabsHtml}</div>

      <div data-prefs-scroll-body style="flex: 1; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; min-height: 0;">
        ${bodyHtml}
      </div>

      <div style="
        padding: 7px 18px;
        background: ${palette.headerBg};
        border-top: 1px solid ${palette.border};
        font-size: 11px;
        color: ${palette.textMuted};
        flex-shrink: 0;
      ">v${escapeHtml(APP_VERSION)} \xB7 ${escapeHtml(APP_LICENSE_SUMMARY)}</div>
    `;
      this.renderedSubTab = state.activeSubTab;
      this.bindRenderedEvents(state);
      this.bindScrollTracking(state.activeSubTab);
      this.restoreScroll(state.activeSubTab);
    }
    captureCurrentScroll() {
      if (!this.containerEl || this.containerEl.style.display === "none" || !this.renderedSubTab) {
        return;
      }
      const bodyEl = this.containerEl.querySelector("[data-prefs-scroll-body]");
      if (!bodyEl) return;
      this.scrollPositions.set(this.renderedSubTab, bodyEl.scrollTop);
    }
    bindScrollTracking(subTab) {
      if (!this.containerEl) return;
      const bodyEl = this.containerEl.querySelector("[data-prefs-scroll-body]");
      if (!bodyEl) return;
      bodyEl.addEventListener(
        "scroll",
        () => {
          if (this.currentState?.activeSubTab === subTab) {
            this.scrollPositions.set(subTab, bodyEl.scrollTop);
          }
        },
        { passive: true }
      );
    }
    restoreScroll(subTab) {
      if (!this.containerEl) return;
      const savedTop = this.scrollPositions.get(subTab);
      if (savedTop === void 0) return;
      const bodyEl = this.containerEl.querySelector("[data-prefs-scroll-body]");
      if (!bodyEl) return;
      bodyEl.scrollTop = savedTop;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function" && savedTop > 0 && bodyEl.scrollTop !== savedTop) {
        window.requestAnimationFrame(() => {
          if (this.currentState?.activeSubTab === subTab) {
            bodyEl.scrollTop = savedTop;
          }
        });
      }
    }
    getSubTabCountLabel(id, state) {
      if (id === "icons") {
        const ruleCount = state.savedPreferences.dayViewIcons.rules.length;
        return ruleCount > 0 ? ` (${ruleCount})` : "";
      }
      if (id === "nutrients") {
        const enabledCount = countEnabledNutrients(
          this.draftPrefs?.dayViewNutrients ?? state.savedPreferences.dayViewNutrients
        );
        return ` (${enabledCount})`;
      }
      if (id === "shortcodes") return ` (${Object.keys(state.shortcodes).length})`;
      if (id === "mappings") return ` (${Object.keys(state.mappings).length})`;
      if (id === "drinks") return ` (${state.drinks.length})`;
      if (id === "endings") return ` (${state.endings.length})`;
      if (id === "exclusions") return ` (${state.exclusions.length})`;
      return "";
    }
    buildYesNoToggle(field, value, palette, disabled = false) {
      const yesActive = value && !disabled;
      const noActive = !value || disabled;
      const cursor = disabled ? "not-allowed" : "pointer";
      return `
      <div role="radiogroup" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px; flex-shrink: 0; opacity: ${disabled ? "0.55" : "1"};">
        <button type="button" role="radio" aria-checked="${yesActive ? "true" : "false"}" data-pref-toggle="${field}" data-pref-val="true" ${disabled ? "disabled" : ""} style="
          padding: 4px 12px;
          border: none;
          border-radius: 4px;
          font-size: 12px;
          font-weight: 600;
          cursor: ${cursor};
          background: ${yesActive ? palette.accentGreen : "transparent"};
          color: ${yesActive ? "#ffffff" : palette.textMuted};
        ">Yes</button>
        <button type="button" role="radio" aria-checked="${noActive ? "true" : "false"}" data-pref-toggle="${field}" data-pref-val="false" ${disabled ? "disabled" : ""} style="
          padding: 4px 12px;
          border: none;
          border-radius: 4px;
          font-size: 12px;
          font-weight: 600;
          cursor: ${cursor};
          background: ${noActive ? palette.accentBlue : "transparent"};
          color: ${noActive ? "#ffffff" : palette.textMuted};
        ">No</button>
      </div>
    `;
    }
    buildImportExportCardHtml(draft, state, palette) {
      const h2 = state.h2Status;
      const connectedDrives = h2.connectedCloudDrives;
      const canUseCloudDrive = h2.connected && connectedDrives.length > 0;
      const effectiveUseCloud = canUseCloudDrive && draft.useCloudDrive;
      const isReadOnly = effectiveUseCloud && h2.accessMode === "readonly";
      let statusColor = palette.accentRed;
      let statusLabel = "Disconnected";
      let bridgeNote = h2.error || "Clockie H2 Bridge is not connected. Export and Import will use your local file dialog.";
      if (h2.checking) {
        statusColor = palette.accentBlue;
        statusLabel = "Checking Clockie H2...";
        bridgeNote = "Checking Clockie H2 Bridge connection and connected cloud drives.";
      } else if (h2.connected && connectedDrives.length > 0) {
        statusColor = palette.accentGreen;
        const driveListText = connectedDrives.map((p) => formatCloudDriveLabel(p)).join(", ");
        statusLabel = `Connected (${driveListText})`;
        bridgeNote = effectiveUseCloud ? isReadOnly ? "Clockie H2 Bridge is connected in read-only mode. Import JSON can browse cloud drives; Export JSON is disabled until write access is granted." : "Export JSON and Import JSON will open a cloud file picker via Clockie H2 Bridge and remember your last chosen location." : "Cloud drive is off. Export JSON and Import JSON will use your computer's local Save/Open file dialog.";
      } else if (h2.connected && connectedDrives.length === 0) {
        statusColor = palette.accentBlue;
        statusLabel = "Connected (no cloud drives)";
        bridgeNote = "Clockie H2 Bridge is connected, but no cloud drives (pCloud, Google Drive, Dropbox) are currently connected. Local file dialogs will be used.";
      } else if (h2.reasonCode === "ORIGIN_NOT_AUTHORIZED") {
        statusColor = palette.accentRed;
        statusLabel = "Origin not authorised";
        bridgeNote = "Authorise this extension in Clockie H2 to enable cloud drive Export/Import, or use local file dialogs below.";
      } else if (h2.reasonCode === "BRIDGE_DISABLED" || h2.reasonCode === "ORIGIN_DISABLED") {
        statusColor = palette.accentRed;
        statusLabel = "Bridge disabled";
        bridgeNote = h2.error || "Clockie H2 Bridge is currently disabled in Clockie H2 Preferences. Local file dialogs will be used.";
      } else if (h2.reasonCode === "UNSUPPORTED_VERSION") {
        statusColor = palette.accentRed;
        statusLabel = "Version mismatch";
        const supportedNote = h2.supportedVersions && h2.supportedVersions.length > 0 ? ` Clockie H2 supports bridge version(s): ${h2.supportedVersions.join(", ")}.` : "";
        bridgeNote = `Clockie H2 Bridge rejected this extension's protocol version.${supportedNote} Update Clockie H2 or this extension to restore cloud drive Export/Import.`;
      }
      const authHelperHtml = !h2.checking && h2.reasonCode === "ORIGIN_NOT_AUTHORIZED" && h2.extensionOrigin ? `
          <div style="margin-top: 10px; padding: 10px 12px; background: ${palette.codeBg}; border: 1px solid ${palette.accentBlue}; border-radius: 6px; display: flex; flex-direction: column; gap: 6px;">
            <div style="font-size: 12px; color: ${palette.textPrimary}; font-weight: 500;">
              Add this origin in <strong>Clockie H2 &rarr; Preferences &rarr; General &rarr; Authorised Bridge Origins</strong>, then click <strong>Refresh</strong>:
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
              <code style="flex: 1 1 220px; padding: 5px 8px; background: ${palette.surface}; border: 1px solid ${palette.border}; border-radius: 4px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; word-break: break-all;">${escapeHtml(h2.extensionOrigin)}</code>
              <button type="button" id="cronometer-prefs-h2-copy-origin" style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer;">Copy Origin</button>
            </div>
          </div>
        ` : "";
      const defaultCloudHint = state.lastCloudTargetLabel || `${formatCloudDriveLabel(connectedDrives[0] ?? "pcloud")} \u2014 ${DEFAULT_CLOUD_PREFS_PATH}`;
      const footerNote = state.lastCloudSyncNote ? state.lastCloudSyncNote : effectiveUseCloud ? `Default cloud file: ${defaultCloudHint}` : "Uses your computer's local Save/Open file dialog.";
      return `
      <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
        <div>
          <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Preferences Import and Export</div>
          <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
            Back up or restore all preferences, nutrient targets, learned API profiles, shortcodes, mappings, drinks, endings, and exclusions in a single <code style="background: ${palette.codeBg}; padding: 1px 4px; border-radius: 3px; font-family: 'JetBrains Mono', ui-monospace, monospace;">.json</code> file.
          </div>
        </div>

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
              <span style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Use cloud drive</span>
              <span style="font-size: 11px; font-weight: 600; color: ${statusColor};">${escapeHtml(statusLabel)}</span>
              <button type="button" id="cronometer-prefs-h2-refresh" ${h2.checking ? "disabled" : ""} style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 4px; padding: 2px 8px; font-size: 11px; font-weight: 500; cursor: ${h2.checking ? "not-allowed" : "pointer"}; opacity: ${h2.checking ? "0.6" : "1"};">Refresh</button>
            </div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">${escapeHtml(bridgeNote)}</div>
          </div>
          ${this.buildYesNoToggle("useCloudDrive", effectiveUseCloud, palette, !canUseCloudDrive)}
        </div>

        ${authHelperHtml}

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
          <div style="font-size: 11.5px; color: ${palette.textMuted}; flex: 1 1 240px; min-width: 0; word-break: break-word;">
            ${escapeHtml(footerNote)}
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px; flex-shrink: 0;">
            <button type="button" id="cronometer-prefs-import" ${state.cloudSyncBusy ? "disabled" : ""} style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 13px; font-size: 12px; font-weight: 500; cursor: ${state.cloudSyncBusy ? "not-allowed" : "pointer"}; opacity: ${state.cloudSyncBusy ? "0.6" : "1"};">${state.cloudSyncBusy ? "Working..." : "Import JSON"}</button>
            <button type="button" id="cronometer-prefs-export" ${state.cloudSyncBusy || isReadOnly ? "disabled" : ""} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${state.cloudSyncBusy || isReadOnly ? "not-allowed" : "pointer"}; opacity: ${state.cloudSyncBusy || isReadOnly ? "0.55" : "1"};">${state.cloudSyncBusy ? "Working..." : "Export JSON"}</button>
          </div>
        </div>
      </div>
    `;
    }
    buildGeneralBodyHtml(draft, state, palette) {
      const rowStyle = `
      background: ${palette.cardBg};
      border: 1px solid ${palette.border};
      border-radius: 8px;
      padding: 14px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    `;
      const themeLight = draft.theme === "light";
      return `
      <div style="max-width: ${PREFS_CONTENT_MAX_WIDTH}; width: 100%; display: flex; flex-direction: column; gap: 12px;">
        ${this.buildImportExportCardHtml(draft, state, palette)}

        <div style="${rowStyle}">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Use direct food input method</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Send foods directly to Cronometer's API instead of simulating UI clicks.</div>
          </div>
          ${this.buildYesNoToggle("directMode", draft.directMode, palette)}
        </div>

        <div style="${rowStyle} opacity: ${draft.directMode ? "1" : "0.72"};">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Automatically refresh the Cronometer page after food input</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Bounce Previous/Next Day once after Direct logging finishes to refresh foods and nutrient totals.${draft.directMode ? "" : " (Applies when direct food input is set to Yes.)"}</div>
          </div>
          ${this.buildYesNoToggle("directAutoRefresh", draft.directAutoRefresh, palette)}
        </div>

        <div style="${rowStyle}">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Only show error messages</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">When set to Yes, suppress green success and informational toast notifications and only show errors.</div>
          </div>
          ${this.buildYesNoToggle("onlyShowErrorMessages", draft.onlyShowErrorMessages, palette)}
        </div>

        <div style="${rowStyle}">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Theme</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Choose Light or Dark appearance for the Workbench, sidebar, and Preferences.</div>
          </div>
          <div role="radiogroup" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px; flex-shrink: 0;">
            <button type="button" role="radio" aria-checked="${themeLight ? "true" : "false"}" data-pref-theme="light" style="
              padding: 4px 12px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${themeLight ? palette.accentGreen : "transparent"};
              color: ${themeLight ? "#ffffff" : palette.textMuted};
            ">Light</button>
            <button type="button" role="radio" aria-checked="${!themeLight ? "true" : "false"}" data-pref-theme="dark" style="
              padding: 4px 12px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${!themeLight ? palette.accentBlue : "transparent"};
              color: ${!themeLight ? "#ffffff" : palette.textMuted};
            ">Dark</button>
          </div>
        </div>

        ${this.buildDayViewAppearanceCardHtml(draft, palette)}

        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
          <div>
            <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Page Overlays</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Hide floating Cronometer widgets that overlap the sidebar in Workbench and Classic views.</div>
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="flex: 1 1 280px; min-width: 0;">
              <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Hide cookie preferences button</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Hide Cronometer's floating Cookiebot cookie settings button.</div>
            </div>
            ${this.buildYesNoToggle("hideCookiePreferencesButton", draft.hideCookiePreferencesButton, palette)}
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="flex: 1 1 280px; min-width: 0;">
              <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Hide support button</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Hide Cronometer's floating Zendesk Support launcher button.</div>
            </div>
            ${this.buildYesNoToggle("hideSupportButton", draft.hideSupportButton, palette)}
          </div>
        </div>

        ${this.buildCalendarPrefsCardHtml(draft, palette)}
      </div>
    `;
    }
    buildDayViewAppearanceCardHtml(draft, palette) {
      const colorsDefault = areDayViewColorsDefault(draft.dayViewColors);
      const widthsDefault = areDayViewColumnWidthsDefault(draft.dayViewColumnWidths);
      const colorRows = [
        { field: "groupHeaderBg", label: "Group headers", sampleText: "Breakfast \xB7 4 items \xB7 410 kcal" },
        { field: "noteRowBg", label: "Note rows", sampleText: "Note \xB7 Wednesday" },
        { field: "exerciseRowBg", label: "Exercise rows", sampleText: "Exercise \xB7 General Walking, Light (-61.8 kcal)" }
      ];
      const inputHexStyle = `
      width: 76px;
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 5px;
      padding: 4px 7px;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 11.5px;
      outline: none;
    `;
      const rowsHtml = colorRows.map((row) => {
        const lightHex = draft.dayViewColors.light[row.field];
        const darkHex = draft.dayViewColors.dark[row.field];
        const activeHex = draft.theme === "dark" ? darkHex : lightHex;
        const previewTextColor = draft.theme === "dark" ? "#f8fafc" : "#0f172a";
        return `
          <div style="
            display: grid;
            grid-template-columns: minmax(120px, 1fr) auto auto;
            align-items: center;
            gap: 10px 14px;
            padding: 8px 0;
            border-top: 1px solid ${palette.border};
          ">
            <div style="min-width: 0;">
              <div style="font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(row.label)}</div>
              <div data-dv-color-preview="${row.field}" style="
                margin-top: 4px;
                padding: 3px 8px;
                border-radius: 4px;
                border: 1px solid ${palette.border};
                background: ${escapeHtml(activeHex)};
                color: ${previewTextColor};
                font-size: 11px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
              ">${escapeHtml(row.sampleText)}</div>
            </div>

            <div style="display: inline-flex; align-items: center; gap: 6px;">
              <input
                type="color"
                aria-label="${escapeHtml(row.label)} light mode colour"
                data-dv-color-picker="light:${row.field}"
                value="${escapeHtml(lightHex)}"
                style="width: 28px; height: 26px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 5px; background: ${palette.surface}; cursor: pointer;"
              />
              <input
                type="text"
                aria-label="${escapeHtml(row.label)} light mode hex"
                data-dv-color-hex="light:${row.field}"
                value="${escapeHtml(lightHex)}"
                maxlength="7"
                spellcheck="false"
                style="${inputHexStyle}"
              />
            </div>

            <div style="display: inline-flex; align-items: center; gap: 6px;">
              <input
                type="color"
                aria-label="${escapeHtml(row.label)} dark mode colour"
                data-dv-color-picker="dark:${row.field}"
                value="${escapeHtml(darkHex)}"
                style="width: 28px; height: 26px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 5px; background: ${palette.surface}; cursor: pointer;"
              />
              <input
                type="text"
                aria-label="${escapeHtml(row.label)} dark mode hex"
                data-dv-color-hex="dark:${row.field}"
                value="${escapeHtml(darkHex)}"
                maxlength="7"
                spellcheck="false"
                style="${inputHexStyle}"
              />
            </div>
          </div>
        `;
      }).join("");
      const widthsSummary = DAY_VIEW_COLUMN_KEYS.map(
        (key) => `${DAY_VIEW_COLUMN_BOUNDS[key].label} ${draft.dayViewColumnWidths[key]}px`
      ).join(" \xB7 ");
      return `
      <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;">
        <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px;">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Day View Appearance</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
              Customise Light and Dark row background colours for Day tabs, or reset resized column widths. Included in Preferences JSON export and import.
            </div>
          </div>
          <button
            type="button"
            id="cronometer-prefs-dv-colors-reset"
            ${colorsDefault ? "disabled" : ""}
            style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 11px; font-size: 11.5px; font-weight: 500; cursor: ${colorsDefault ? "not-allowed" : "pointer"}; opacity: ${colorsDefault ? "0.55" : "1"}; flex-shrink: 0;"
          >Reset colours</button>
        </div>

        <div style="display: grid; grid-template-columns: minmax(120px, 1fr) 110px 110px; gap: 14px; font-size: 11px; font-weight: 600; color: ${palette.textMuted}; padding-top: 4px;">
          <span>Row type</span>
          <span>Light mode</span>
          <span>Dark mode</span>
        </div>

        <div style="display: flex; flex-direction: column;">
          ${rowsHtml}
        </div>

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary};">Column widths</div>
            <div style="font-size: 11.5px; color: ${palette.textMuted}; margin-top: 2px; line-height: 1.45; font-variant-numeric: tabular-nums;">
              Drag column dividers in any Day tab to resize (double-click a divider to reset one column). Current: ${escapeHtml(widthsSummary)}.
            </div>
          </div>
          <button
            type="button"
            id="cronometer-prefs-dv-widths-reset"
            ${widthsDefault ? "disabled" : ""}
            style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 11px; font-size: 11.5px; font-weight: 500; cursor: ${widthsDefault ? "not-allowed" : "pointer"}; opacity: ${widthsDefault ? "0.55" : "1"}; flex-shrink: 0;"
          >Reset column widths</button>
        </div>
      </div>
    `;
    }
    buildCalendarPrefsCardHtml(draft, palette) {
      const isRelative = draft.calendarPinnedMode !== "fixed";
      const monthOptionsHtml = MONTH_NAMES.map(
        (name, idx) => `<option value="${idx + 1}" ${draft.calendarPinnedFixedMonth === idx + 1 ? "selected" : ""}>${escapeHtml(name)}</option>`
      ).join("");
      const inputStyle = `
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 6px;
      padding: 5px 8px;
      font-size: 12px;
      font-family: inherit;
      outline: none;
    `;
      const detailRowHtml = isRelative ? `
        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 260px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Years ahead of current month</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Default is 1 year ahead so your weekly template days are one year-jump away in Cronometer.</div>
          </div>
          <input type="number" id="cronometer-prefs-cal-year-offset" min="1" max="20" value="${draft.calendarPinnedYearOffset}" style="${inputStyle} width: 76px; font-variant-numeric: tabular-nums;" />
        </div>
      ` : `
        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 240px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Fixed pinned month &amp; year</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Always keep this exact future month pinned as the 4th card in the Calendar panel.</div>
          </div>
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <select id="cronometer-prefs-cal-fixed-month" style="${inputStyle}">${monthOptionsHtml}</select>
            <input type="number" id="cronometer-prefs-cal-fixed-year" min="2020" max="2099" value="${draft.calendarPinnedFixedYear}" style="${inputStyle} width: 84px; font-variant-numeric: tabular-nums;" />
          </div>
        </div>
      `;
      return `
      <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
        <div>
          <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Calendar</div>
          <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Configure the 4th future month card displayed below the rolling 3-month calendar stack.</div>
        </div>

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 260px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Future month mode</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Choose whether the 4th card stays relative to the centre month or fixed to a specific month.</div>
          </div>
          <div role="radiogroup" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px; flex-shrink: 0;">
            <button type="button" role="radio" aria-checked="${isRelative ? "true" : "false"}" data-pref-cal-mode="relativeYear" style="
              padding: 4px 10px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${isRelative ? palette.accentGreen : "transparent"};
              color: ${isRelative ? "#ffffff" : palette.textMuted};
            ">Relative (+yr)</button>
            <button type="button" role="radio" aria-checked="${!isRelative ? "true" : "false"}" data-pref-cal-mode="fixed" style="
              padding: 4px 10px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${!isRelative ? palette.accentBlue : "transparent"};
              color: ${!isRelative ? "#ffffff" : palette.textMuted};
            ">Fixed month</button>
          </div>
        </div>

        ${detailRowHtml}
      </div>
    `;
    }
    buildApiProfilesBodyHtml(state, palette) {
      const profiles = state.apiProfiles;
      const profileCards = [
        {
          key: "foodSearch",
          title: WATCH_TARGET_LABELS.foodSearch,
          updatedAt: profiles.foodSearch.updatedAt,
          lines: [
            { label: "Endpoint", value: `${profiles.foodSearch.method} ${profiles.foodSearch.urlTemplate}` },
            {
              label: "Query param",
              value: `${profiles.foodSearch.queryParam} (${Object.keys(profiles.foodSearch.staticParams).join(", ") || "none"})`
            },
            { label: "Response keys", value: profiles.foodSearch.responseKeys.slice(0, 8).join(", ") || "\u2014" }
          ]
        },
        {
          key: "foodData",
          title: WATCH_TARGET_LABELS.foodData,
          updatedAt: profiles.foodData.updatedAt,
          lines: [
            { label: "Endpoint", value: `${profiles.foodData.method} ${profiles.foodData.urlTemplate}` },
            { label: "Response keys", value: profiles.foodData.responseKeys.slice(0, 8).join(", ") || "\u2014" }
          ]
        },
        {
          key: "addServing",
          title: `${WATCH_TARGET_LABELS.addServing} (GWT-RPC)`,
          updatedAt: profiles.addServing.updatedAt,
          lines: [
            { label: "RPC method", value: `${profiles.addServing.rpcMethod} -> ${profiles.addServing.rpcUrl}` },
            {
              label: "Strong name / Perm",
              value: `${profiles.addServing.gwtStrongName} / ${profiles.addServing.gwtPermutation || "captured at runtime"}`
            },
            { label: "Serving type", value: profiles.addServing.servingType }
          ]
        },
        {
          key: "dayData",
          title: `${WATCH_TARGET_LABELS.dayData} (GWT-RPC)`,
          updatedAt: profiles.dayData.updatedAt,
          lines: [
            { label: "RPC method", value: `${profiles.dayData.rpcMethod} -> ${profiles.dayData.rpcUrl}` },
            {
              label: "Strong name / Perm",
              value: `${profiles.dayData.gwtStrongName} / ${profiles.dayData.gwtPermutation || "captured at runtime"}`
            }
          ]
        }
      ];
      const profilesHtml = profileCards.map((card) => {
        const isWatchingThis = state.watchTarget === card.key;
        const rowsHtml = card.lines.map(
          (line) => `
              <div style="display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; line-height: 1.45; margin-top: 4px;">
                <span style="min-width: 118px; color: ${palette.textMuted}; font-weight: 500;">${escapeHtml(line.label)}:</span>
                <span style="color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; word-break: break-all;">${escapeHtml(line.value)}</span>
              </div>
            `
        ).join("");
        return `
          <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 12px 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <div>
                <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(card.title)}</div>
                <div style="font-size: 11px; color: ${card.updatedAt ? palette.accentGreen : palette.textMuted}; margin-top: 2px;">${escapeHtml(formatTimestamp(card.updatedAt))}</div>
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button type="button" data-api-watch="${card.key}" style="background: ${isWatchingThis ? palette.accentGreen : palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer;">${isWatchingThis ? "Watching..." : "Watch"}</button>
                <button type="button" data-api-copy-profile="${card.key}" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 500; cursor: pointer;">Copy JSON</button>
              </div>
            </div>
            <div style="margin-top: 6px;">${rowsHtml}</div>
          </div>
        `;
      }).join("");
      const capturesHtml = profiles.recentCaptures.length === 0 ? `<div style="padding: 14px; font-size: 12px; color: ${palette.textMuted}; background: ${palette.cardBg}; border: 1px dashed ${palette.border}; border-radius: 8px;">No Cronometer calls captured yet. Click <strong>Watch</strong> on any profile above or use <strong>Tools &rarr; Watch for...</strong> while interacting with Cronometer.</div>` : profiles.recentCaptures.map((trace, idx) => {
        const statusOk = !trace.status || trace.status >= 200 && trace.status < 300;
        const statusColor = statusOk ? palette.accentGreen : palette.accentRed;
        const titleText = trace.rpcMethod ? `${trace.method} RPC:${trace.rpcMethod}` : `${trace.method} ${trace.url.replace(/^https:\/\/cronometer\.com/i, "")}`;
        const badgeHtml = trace.matchedTarget ? `<span style="font-size: 10px; color: ${palette.accentBlue}; border: 1px solid ${palette.accentBlue}; padding: 1px 6px; border-radius: 4px; font-weight: 600;">${escapeHtml(WATCH_TARGET_LABELS[trace.matchedTarget])}</span>` : "";
        return `
                <details style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 8px 12px;">
                  <summary style="cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; list-style: none;">
                    <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
                      <span style="font-size: 11px; font-weight: 700; color: ${statusColor}; font-family: 'JetBrains Mono', ui-monospace, monospace;">${trace.status ?? "\u2014"}</span>
                      <span style="font-size: 11px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(titleText)}</span>
                      ${badgeHtml}
                    </div>
                    <button type="button" data-api-copy-trace="${idx}" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 4px; padding: 3px 8px; font-size: 10px; font-weight: 600; cursor: pointer; flex-shrink: 0;">Copy Capture</button>
                  </summary>
                  <div style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px; font-size: 11px;">
                    <div style="color: ${palette.textMuted};">Captured ${escapeHtml(formatTimestamp(trace.timestamp))} via ${escapeHtml(trace.transport)}</div>
                    ${trace.requestBody ? `<div><div style="font-weight: 600; color: ${palette.textMuted}; margin-bottom: 2px;">Request body (auth token redacted):</div><pre style="margin: 0; padding: 8px; background: ${palette.codeBg}; border: 1px solid ${palette.border}; border-radius: 6px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; white-space: pre-wrap; word-break: break-all; max-height: 120px; overflow: auto;">${escapeHtml(trace.requestBody)}</pre></div>` : ""}
                    ${trace.responsePreview ? `<div><div style="font-weight: 600; color: ${palette.textMuted}; margin-bottom: 2px;">Response preview:</div><pre style="margin: 0; padding: 8px; background: ${palette.codeBg}; border: 1px solid ${palette.border}; border-radius: 6px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; white-space: pre-wrap; word-break: break-all; max-height: 140px; overflow: auto;">${escapeHtml(trace.responsePreview)}</pre></div>` : ""}
                  </div>
                </details>
              `;
      }).join("");
      return `
      <div style="max-width: ${PREFS_CONTENT_MAX_WIDTH}; width: 100%; display: flex; flex-direction: column; gap: 18px;">
        <div>
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px;">
            <div>
              <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Learned API Profiles</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 2px;">Endpoints and GWT-RPC signatures used by Direct mode (auth tokens are redacted before copy or export).</div>
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 6px;">
              <button type="button" data-api-watch="all" style="background: ${state.watchTarget === "all" ? palette.accentGreen : palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 6px 12px; font-size: 11px; font-weight: 600; cursor: pointer;">${state.watchTarget === "all" ? "Watching All Calls..." : "Watch All Cronometer Calls"}</button>
              <button type="button" id="cronometer-prefs-api-reset" style="background: transparent; color: ${palette.accentRed}; border: 1px solid ${palette.accentRed}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer;">Reset to Defaults</button>
            </div>
          </div>
          <div style="display: flex; flex-direction: column; gap: 10px;">${profilesHtml}</div>
        </div>

        <div>
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
            <span style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Recent Captured Traces (${profiles.recentCaptures.length})</span>
            <div style="display: flex; flex-wrap: wrap; gap: 6px;">
              <button type="button" id="cronometer-prefs-api-copy-all" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 500; cursor: pointer;">Copy All Profiles JSON</button>
              <button type="button" id="cronometer-prefs-api-clear" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 500; cursor: pointer;">Clear Traces</button>
            </div>
          </div>
          <div style="display: flex; flex-direction: column; gap: 8px;">${capturesHtml}</div>
        </div>
      </div>
    `;
    }
    buildConfigSectionBodyHtml(section, state, palette) {
      const meta = CONFIG_META[section];
      const dataMap = {
        shortcodes: { payload: state.shortcodes, count: Object.keys(state.shortcodes).length },
        mappings: { payload: state.mappings, count: Object.keys(state.mappings).length },
        drinks: { payload: state.drinks, count: state.drinks.length },
        endings: { payload: state.endings, count: state.endings.length },
        exclusions: { payload: state.exclusions, count: state.exclusions.length }
      };
      const item = dataMap[section];
      const jsonText = JSON.stringify(item.payload, null, 2);
      return `
      <div style="max-width: ${PREFS_CONTENT_MAX_WIDTH}; width: 100%; flex: 1; display: flex; flex-direction: column; gap: 10px; min-height: 0;">
        <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px;">
          <div>
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(meta.label)} (${item.count})</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 2px;">Edit raw JSON for <code style="background: ${palette.codeBg}; padding: 1px 5px; border-radius: 4px; font-family: 'JetBrains Mono', ui-monospace, monospace;">${escapeHtml(meta.file)}</code> below and click Apply JSON to update, or use Preferences Import and Export on the General tab to transfer everything in one file.</div>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px;">
            <button type="button" id="cronometer-prefs-config-copy" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Copy Text</button>
            <button type="button" id="cronometer-prefs-config-apply" style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Apply JSON</button>
          </div>
        </div>

        ${this.configErrorText ? `<div style="font-size: 12px; color: ${palette.accentRed}; background: rgba(220, 38, 38, 0.08); border: 1px solid rgba(220, 38, 38, 0.3); padding: 8px 12px; border-radius: 6px; word-break: break-word;">${escapeHtml(this.configErrorText)}</div>` : ""}

        <textarea id="cronometer-prefs-config-textarea" spellcheck="false" style="
          width: 100%;
          flex: 1;
          min-height: 300px;
          box-sizing: border-box;
          background: ${palette.codeBg};
          color: ${palette.codeText};
          border: 1px solid ${palette.border};
          border-radius: 8px;
          padding: 12px;
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 12px;
          line-height: 1.5;
          resize: vertical;
          outline: none;
        ">${escapeHtml(jsonText)}</textarea>
      </div>
    `;
    }
    bindRenderedEvents(state) {
      const root = this.containerEl;
      if (!root) return;
      root.querySelector("#cronometer-prefs-export")?.addEventListener("click", () => {
        if (!this.draftPrefs) return;
        void this.callbacks?.onExportJson(cloneUserPreferences(this.draftPrefs)).then((msg) => {
          if (msg) this.setStatusBanner(msg, "success");
        }).catch((err) => {
          this.setStatusBanner(
            err instanceof Error ? err.message : "Failed to export preferences JSON.",
            "error"
          );
        });
      });
      root.querySelector("#cronometer-prefs-import")?.addEventListener("click", () => {
        if (!this.draftPrefs) return;
        const useCloud = state.h2Status.connected && state.h2Status.connectedCloudDrives.length > 0 && this.draftPrefs.useCloudDrive;
        if (!useCloud) {
          this.fileInputEl?.click();
          return;
        }
        void this.callbacks?.onImportFromCloud(cloneUserPreferences(this.draftPrefs)).then((msg) => {
          if (msg) this.setStatusBanner(msg, "success");
        }).catch((err) => {
          this.setStatusBanner(
            err instanceof Error ? err.message : "Failed to import preferences from cloud drive.",
            "error"
          );
        });
      });
      root.querySelector("#cronometer-prefs-save")?.addEventListener("click", () => {
        if (!this.draftPrefs) return;
        const toSave = cloneUserPreferences(this.draftPrefs);
        void this.callbacks?.onSavePreferences(toSave).then((msg) => {
          this.setStatusBanner(msg || "Preferences saved.", "success");
        }).catch((err) => {
          this.setStatusBanner(
            err instanceof Error ? err.message : "Failed to save preferences.",
            "error"
          );
        });
      });
      root.querySelector("#cronometer-prefs-close")?.addEventListener("click", () => {
        this.callbacks?.onCloseTab();
      });
      for (const btn of Array.from(root.querySelectorAll("[data-prefs-subtab]"))) {
        btn.addEventListener("click", () => {
          const subTab = btn.dataset.prefsSubtab;
          if (!subTab) return;
          this.configErrorText = null;
          this.callbacks?.onSelectSubTab(subTab);
        });
      }
      for (const btn of Array.from(root.querySelectorAll("[data-pref-toggle]"))) {
        btn.addEventListener("click", () => {
          if (btn.disabled || !this.draftPrefs) return;
          const field = btn.dataset.prefToggle;
          const val = btn.dataset.prefVal === "true";
          if (!field) return;
          this.draftPrefs = { ...this.draftPrefs, [field]: val };
          if (field === "useCloudDrive" && val && !this.draftPrefs.cloudDriveProvider && state.h2Status.connectedCloudDrives.length > 0) {
            this.draftPrefs = {
              ...this.draftPrefs,
              cloudDriveProvider: state.h2Status.connectedCloudDrives[0]
            };
          }
          this.renderContent();
        });
      }
      root.querySelector("#cronometer-prefs-h2-refresh")?.addEventListener("click", () => {
        void this.callbacks?.onRefreshH2Status();
      });
      root.querySelector("#cronometer-prefs-h2-copy-origin")?.addEventListener("click", () => {
        const origin = state.h2Status.extensionOrigin;
        if (!origin) return;
        this.callbacks?.onCopyText(origin, "extension bridge origin");
        this.setStatusBanner("Copied extension origin for Clockie H2.", "success");
      });
      for (const btn of Array.from(root.querySelectorAll("[data-pref-theme]"))) {
        btn.addEventListener("click", () => {
          if (!this.draftPrefs) return;
          const nextTheme = btn.dataset.prefTheme === "dark" ? "dark" : "light";
          this.draftPrefs = { ...this.draftPrefs, theme: nextTheme };
          this.renderContent();
        });
      }
      for (const picker of Array.from(
        root.querySelectorAll("[data-dv-color-picker]")
      )) {
        const token = picker.dataset.dvColorPicker ?? "";
        const [mode, field] = token.split(":");
        if (mode !== "light" && mode !== "dark" || !field) continue;
        picker.addEventListener("input", () => {
          if (!this.draftPrefs) return;
          const nextHex = normalizeHexColor(picker.value, this.draftPrefs.dayViewColors[mode][field]);
          this.draftPrefs = {
            ...this.draftPrefs,
            dayViewColors: {
              ...this.draftPrefs.dayViewColors,
              [mode]: {
                ...this.draftPrefs.dayViewColors[mode],
                [field]: nextHex
              }
            }
          };
          const hexInput = root.querySelector(
            `[data-dv-color-hex="${mode}:${field}"]`
          );
          if (hexInput) hexInput.value = nextHex;
          if (this.draftPrefs.theme === mode) {
            const previewEl = root.querySelector(`[data-dv-color-preview="${field}"]`);
            if (previewEl) previewEl.style.background = nextHex;
          }
        });
        picker.addEventListener("change", () => {
          this.renderContent();
        });
      }
      for (const hexInput of Array.from(
        root.querySelectorAll("[data-dv-color-hex]")
      )) {
        const token = hexInput.dataset.dvColorHex ?? "";
        const [mode, field] = token.split(":");
        if (mode !== "light" && mode !== "dark" || !field) continue;
        hexInput.addEventListener("change", () => {
          if (!this.draftPrefs) return;
          const currentHex = this.draftPrefs.dayViewColors[mode][field];
          const nextHex = normalizeHexColor(hexInput.value, currentHex);
          this.draftPrefs = {
            ...this.draftPrefs,
            dayViewColors: {
              ...this.draftPrefs.dayViewColors,
              [mode]: {
                ...this.draftPrefs.dayViewColors[mode],
                [field]: nextHex
              }
            }
          };
          this.renderContent();
        });
      }
      root.querySelector("#cronometer-prefs-dv-colors-reset")?.addEventListener("click", () => {
        if (!this.draftPrefs) return;
        this.draftPrefs = {
          ...this.draftPrefs,
          dayViewColors: createDefaultDayViewColors()
        };
        this.renderContent();
      });
      root.querySelector("#cronometer-prefs-dv-widths-reset")?.addEventListener("click", () => {
        if (!this.draftPrefs) return;
        this.draftPrefs = {
          ...this.draftPrefs,
          dayViewColumnWidths: createDefaultDayViewColumnWidths()
        };
        this.renderContent();
      });
      for (const btn of Array.from(root.querySelectorAll("[data-pref-cal-mode]"))) {
        btn.addEventListener("click", () => {
          if (!this.draftPrefs) return;
          const mode = btn.dataset.prefCalMode === "fixed" ? "fixed" : "relativeYear";
          this.draftPrefs = { ...this.draftPrefs, calendarPinnedMode: mode };
          this.renderContent();
        });
      }
      root.querySelector("#cronometer-prefs-cal-year-offset")?.addEventListener("change", (ev) => {
        if (!this.draftPrefs) return;
        const val = Number.parseInt(ev.target.value, 10);
        const clamped = Number.isFinite(val) ? Math.max(1, Math.min(20, val)) : 1;
        this.draftPrefs = { ...this.draftPrefs, calendarPinnedYearOffset: clamped };
        this.renderContent();
      });
      root.querySelector("#cronometer-prefs-cal-fixed-month")?.addEventListener("change", (ev) => {
        if (!this.draftPrefs) return;
        const val = Number.parseInt(ev.target.value, 10);
        const clamped = Number.isFinite(val) ? Math.max(1, Math.min(12, val)) : 1;
        this.draftPrefs = { ...this.draftPrefs, calendarPinnedFixedMonth: clamped };
        this.renderContent();
      });
      root.querySelector("#cronometer-prefs-cal-fixed-year")?.addEventListener("change", (ev) => {
        if (!this.draftPrefs) return;
        const val = Number.parseInt(ev.target.value, 10);
        const clamped = Number.isFinite(val) ? Math.max(2020, Math.min(2099, val)) : 2030;
        this.draftPrefs = { ...this.draftPrefs, calendarPinnedFixedYear: clamped };
        this.renderContent();
      });
      root.querySelector("#cronometer-prefs-api-reset")?.addEventListener("click", () => {
        void this.callbacks?.onResetApiProfiles().then(() => {
          this.setStatusBanner("API profiles reset to built-in defaults.", "info");
        });
      });
      root.querySelector("#cronometer-prefs-api-clear")?.addEventListener("click", () => {
        void this.callbacks?.onClearApiCaptures().then(() => {
          this.setStatusBanner("Cleared captured network traces.", "info");
        });
      });
      root.querySelector("#cronometer-prefs-api-copy-all")?.addEventListener("click", () => {
        this.callbacks?.onCopyText(JSON.stringify(state.apiProfiles, null, 2), "API profiles JSON");
        this.setStatusBanner("Copied all API profiles JSON.", "success");
      });
      for (const btn of Array.from(root.querySelectorAll("[data-api-watch]"))) {
        btn.addEventListener("click", () => {
          const target = btn.dataset.apiWatch;
          if (target) this.callbacks?.onStartWatch(target);
        });
      }
      for (const btn of Array.from(
        root.querySelectorAll("[data-api-copy-profile]")
      )) {
        btn.addEventListener("click", () => {
          const key = btn.dataset.apiCopyProfile;
          if (!key) return;
          const payload = state.apiProfiles[key];
          this.callbacks?.onCopyText(
            JSON.stringify(payload, null, 2),
            `${WATCH_TARGET_LABELS[key]} profile`
          );
          this.setStatusBanner(`Copied ${WATCH_TARGET_LABELS[key]} JSON.`, "success");
        });
      }
      for (const btn of Array.from(
        root.querySelectorAll("[data-api-copy-trace]")
      )) {
        btn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const idx = Number.parseInt(btn.dataset.apiCopyTrace ?? "", 10);
          const trace = state.apiProfiles.recentCaptures[idx];
          if (trace) {
            this.callbacks?.onCopyText(JSON.stringify(trace, null, 2), "captured network trace");
            this.setStatusBanner("Copied captured network trace.", "success");
          }
        });
      }
      if (state.activeSubTab === "icons" && this.draftPrefs) {
        const effectiveTheme = this.draftPrefs.theme;
        const palette = effectiveTheme === "light" ? LIGHT_PREFS : DARK_PREFS;
        this.iconsTab.bindEvents(
          root,
          {
            theme: effectiveTheme,
            colors: this.draftPrefs.dayViewColors,
            icons: this.draftPrefs.dayViewIcons,
            palette
          },
          {
            onCommitIcons: (nextIcons, message) => {
              if (!this.draftPrefs) return;
              this.draftPrefs = {
                ...this.draftPrefs,
                dayViewIcons: nextIcons
              };
              const toSave = cloneUserPreferences(this.draftPrefs);
              void this.callbacks?.onSavePreferences(toSave).then(() => {
                this.setStatusBanner(message, "success");
              }).catch((err) => {
                this.setStatusBanner(
                  err instanceof Error ? err.message : "Failed to save icon settings.",
                  "error"
                );
              });
            },
            onStatusBanner: (text, tone) => this.setStatusBanner(text, tone),
            onRequestRerender: () => this.renderContent()
          }
        );
      }
      if (state.activeSubTab === "nutrients" && this.draftPrefs) {
        const effectiveTheme = this.draftPrefs.theme;
        const palette = effectiveTheme === "light" ? LIGHT_PREFS : DARK_PREFS;
        this.nutrientsTab.bindEvents(
          root,
          {
            theme: effectiveTheme,
            nutrients: this.draftPrefs.dayViewNutrients,
            groupOrder: this.draftPrefs.dayViewNutrientGroupOrder,
            dailyCalorieTargetOverride: this.draftPrefs.dailyCalorieTargetOverride,
            detectedCalorieTargetKcal: state.detectedCalorieTargetKcal ?? null,
            googleSheetsExportFolderPath: this.draftPrefs.googleSheetsExportFolderPath,
            googleSheetsExportFolderId: this.draftPrefs.googleSheetsExportFolderId,
            h2Status: state.h2Status,
            palette,
            nutrientCacheCount: state.nutrientCacheCount ?? 0
          },
          {
            onUpdateNutrientsDraft: (nextNutrients, rerender) => {
              if (!this.draftPrefs) return;
              this.draftPrefs = {
                ...this.draftPrefs,
                dayViewNutrients: nextNutrients
              };
              if (rerender) {
                this.renderContent();
              }
            },
            onUpdateGroupOrder: (nextOrder) => {
              if (!this.draftPrefs) return;
              this.draftPrefs = {
                ...this.draftPrefs,
                dayViewNutrientGroupOrder: nextOrder
              };
              this.renderContent();
            },
            onUpdateCalorieTargetOverride: (nextTarget, rerender) => {
              if (!this.draftPrefs) return;
              this.draftPrefs = {
                ...this.draftPrefs,
                dailyCalorieTargetOverride: nextTarget
              };
              if (rerender) {
                this.renderContent();
              }
            },
            onDetectedCalorieTarget: (kcal) => {
              this.callbacks?.onDetectedCalorieTarget?.(kcal);
            },
            onChooseGoogleSheetsFolder: async () => {
              if (!this.draftPrefs || !this.callbacks?.onChooseGoogleSheetsFolder) return null;
              const picked = await this.callbacks.onChooseGoogleSheetsFolder(
                cloneUserPreferences(this.draftPrefs)
              );
              if (!picked || !this.draftPrefs) return null;
              this.draftPrefs = {
                ...this.draftPrefs,
                googleSheetsExportFolderPath: picked.folderPath,
                googleSheetsExportFolderId: picked.folderId
              };
              this.renderContent();
              return picked;
            },
            onClearGoogleSheetsFolder: () => {
              if (!this.draftPrefs) return;
              this.draftPrefs = {
                ...this.draftPrefs,
                googleSheetsExportFolderPath: "",
                googleSheetsExportFolderId: ""
              };
              this.renderContent();
            },
            onClearNutrientCache: async () => {
              if (!this.callbacks?.onClearNutrientCache) return 0;
              return this.callbacks.onClearNutrientCache();
            },
            onStatusBanner: (text, tone) => this.setStatusBanner(text, tone),
            onRequestRerender: () => this.renderContent()
          }
        );
      }
      if (state.activeSubTab === "shortcodes" || state.activeSubTab === "mappings" || state.activeSubTab === "drinks" || state.activeSubTab === "endings" || state.activeSubTab === "exclusions") {
        const section = state.activeSubTab;
        root.querySelector("#cronometer-prefs-config-copy")?.addEventListener("click", () => {
          const ta = root.querySelector("#cronometer-prefs-config-textarea");
          if (!ta) return;
          this.callbacks?.onCopyText(ta.value, `${CONFIG_META[section].file}`);
          this.setStatusBanner(`Copied ${CONFIG_META[section].file}.`, "success");
        });
        root.querySelector("#cronometer-prefs-config-apply")?.addEventListener("click", () => {
          const ta = root.querySelector("#cronometer-prefs-config-textarea");
          if (!ta) return;
          void this.callbacks?.onApplyConfigSection(section, ta.value).then(() => {
            this.configErrorText = null;
            this.setStatusBanner(`Updated ${CONFIG_META[section].file}.`, "success");
          }).catch((err) => {
            this.configErrorText = `Parse Error: ${err instanceof Error ? err.message : String(err)}`;
            this.renderContent();
          });
        });
      }
    }
  };

  // extension-src/cronometer/entry.ts
  if (!window.hasCronometerShortcodeCompanion) {
    window.hasCronometerShortcodeCompanion = true;
    const storage = new ChromeStorageRepository();
    const messageBus = new ChromeMessageBus();
    const folderStore = new IndexedDbFolderStore();
    const foodNutrientCache = new IndexedDbFoodNutrientCache();
    const iconCatalog = new IconCatalogService(storage, messageBus);
    const automator = new CronometerAutomator();
    const directClient = new CronometerDirectApiClient();
    const workbenchShell = new CronometerWorkbenchShell();
    const preferencesView = new CronometerPreferencesView(iconCatalog);
    const cloudFileModal = new CloudFileModal();
    const calendarPanel = new CronometerCalendarPanel();
    const dayView = new CronometerDayView();
    const nutrientBreakdownModal = new NutrientBreakdownModal();
    const nutrientSpreadsheetView = new CronometerNutrientSpreadsheetView();
    const daySync = new CronometerDaySyncController();
    const detailExporter = new CronometerDetailExporter(folderStore);
    const controller = new CronometerSidebarController({
      storage,
      messageBus,
      folderStore,
      foodNutrientCache,
      iconCatalog,
      automator,
      directClient,
      workbenchShell,
      preferencesView,
      cloudFileModal,
      calendarPanel,
      dayView,
      nutrientBreakdownModal,
      nutrientSpreadsheetView,
      daySync,
      detailExporter
    });
    const mount = () => {
      void controller.start();
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mount, { once: true });
    } else {
      mount();
    }
  }
})();
