// extension-src/shared/chromeEnv.ts
function getChromeApi() {
  const globalObj = globalThis;
  return globalObj.chrome ?? null;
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
function resolveToggleActionForUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (host === "cronometer.com" || host.endsWith(".cronometer.com")) {
    return "toggle_sidebar";
  }
  if (host === "waitrose.com" || host.endsWith(".waitrose.com")) {
    return "toggle_waitrose_panel";
  }
  if (host === "ocado.com" || host.endsWith(".ocado.com")) {
    return "toggle_ocado_panel";
  }
  return null;
}
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// extension-src/shared/version.ts
var APP_VERSION = "1.370";
var APP_AUTHOR = "David Ma";
var APP_COPYRIGHT_YEAR = "2026";
var APP_LICENSE_SPDX = "GPL-3.0-or-later";
var APP_LICENSE_SUMMARY = `${APP_LICENSE_SPDX} \xB7 \xA9 ${APP_COPYRIGHT_YEAR} ${APP_AUTHOR}`;
var TARGET_DIRECTORY = "cronometer-helper";
var DEPLOY_SCRIPT_VERSION = "1.002";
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

// extension-src/popup/index.ts
var PopupController = class {
  constructor(messageBus, storage) {
    this.shortcodes = {};
    this.editingKey = null;
    this.pendingDeleteKey = null;
    this.unsubscribeStorage = null;
    this.codeListEl = null;
    this.saveBtn = null;
    this.cancelEditBtn = null;
    this.formHeaderEl = null;
    this.toggleTabSidebarBtn = null;
    this.statusEl = null;
    this.versionEl = null;
    this.codeIn = null;
    this.foodNameIn = null;
    this.quantityIn = null;
    this.unitIn = null;
    this.messageBus = messageBus;
    this.storage = storage;
  }
  init() {
    this.codeListEl = document.getElementById("code-list");
    this.saveBtn = document.getElementById("save-sc-btn");
    this.cancelEditBtn = document.getElementById("cancel-edit-btn");
    this.formHeaderEl = document.getElementById("form-header");
    this.toggleTabSidebarBtn = document.getElementById("toggle-tab-sidebar-btn");
    this.statusEl = document.getElementById("popup-status");
    this.versionEl = document.getElementById("popup-version");
    this.codeIn = document.getElementById("code");
    this.foodNameIn = document.getElementById("foodName");
    this.quantityIn = document.getElementById("quantity");
    this.unitIn = document.getElementById("unit");
    if (this.versionEl) {
      this.versionEl.textContent = `v${APP_VERSION}`;
    }
    this.toggleTabSidebarBtn?.addEventListener("click", () => {
      void this.toggleActiveTabSidebar();
    });
    this.cancelEditBtn?.addEventListener("click", () => this.resetForm());
    this.saveBtn?.addEventListener("click", () => {
      void this.handleSave();
    });
    this.unsubscribeStorage = this.storage.onChange((changes) => {
      if (changes.shortcodes?.newValue && typeof changes.shortcodes.newValue === "object") {
        this.shortcodes = changes.shortcodes.newValue;
        this.renderList();
      }
    });
    window.addEventListener("pagehide", () => this.dispose(), { once: true });
    void this.loadAndRender();
  }
  setStatus(message, isError = false) {
    if (!this.statusEl) return;
    if (!message) {
      this.statusEl.className = "status-banner";
      this.statusEl.textContent = "";
      return;
    }
    this.statusEl.className = `status-banner ${isError ? "error" : "info"}`;
    this.statusEl.textContent = message;
  }
  async toggleActiveTabSidebar() {
    try {
      const tab = await this.messageBus.queryActiveTab();
      const action = resolveToggleActionForUrl(tab?.url);
      if (action && typeof tab?.id === "number") {
        await this.messageBus.sendTabMessage(tab.id, { action });
        return;
      }
      this.messageBus.openTab("https://cronometer.com");
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : "Unable to toggle sidebar.", true);
    }
  }
  async loadAndRender() {
    try {
      const data = await this.storage.get([
        "shortcodes"
      ]);
      this.shortcodes = data.shortcodes ?? {};
      this.renderList();
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : "Failed to load shortcodes.", true);
    }
  }
  renderList() {
    if (!this.codeListEl) return;
    Array.from(this.codeListEl.querySelectorAll(".shortcode-item")).forEach((el) => el.remove());
    const keys = Object.keys(this.shortcodes).sort();
    if (keys.length === 0) {
      const emptyEl = document.createElement("div");
      emptyEl.className = "shortcode-item shortcode-empty";
      emptyEl.textContent = "No codes saved yet.";
      this.codeListEl.appendChild(emptyEl);
      return;
    }
    for (const key of keys) {
      const data = this.shortcodes[key];
      const qty = data.defaultQuantity ?? data.baseQuantity ?? 1;
      const isConfirming = this.pendingDeleteKey === key;
      const row = document.createElement("div");
      row.className = "shortcode-item";
      row.innerHTML = `
        <div class="shortcode-info">
          <span class="shortcode-meta">${escapeHtml(key)}</span> &rarr;
          <span class="shortcode-qty">${escapeHtml(qty)} ${escapeHtml(data.unit)}</span>
          <div class="shortcode-name">${escapeHtml(data.foodName)}</div>
        </div>
        <div class="shortcode-actions">
          <button type="button" class="edit-btn" title="Edit" aria-label="Edit shortcode ${escapeHtml(key)}">\u270F\uFE0F</button>
          <button type="button" class="delete-btn ${isConfirming ? "confirming" : ""}" title="${isConfirming ? "Click again to delete" : "Delete"}" aria-label="${isConfirming ? `Confirm delete shortcode ${escapeHtml(key)}` : `Delete shortcode ${escapeHtml(key)}`}">${isConfirming ? "Del?" : "&times;"}</button>
        </div>
      `;
      row.querySelector(".edit-btn")?.addEventListener("click", () => {
        this.pendingDeleteKey = null;
        this.startEdit(key);
      });
      row.querySelector(".delete-btn")?.addEventListener("click", () => {
        void this.handleDeleteClick(key);
      });
      this.codeListEl.appendChild(row);
    }
  }
  async handleDeleteClick(key) {
    if (this.pendingDeleteKey !== key) {
      this.pendingDeleteKey = key;
      this.renderList();
      return;
    }
    this.pendingDeleteKey = null;
    const updated = { ...this.shortcodes };
    delete updated[key];
    try {
      await this.storage.set({ shortcodes: updated });
      this.shortcodes = updated;
      if (this.editingKey === key) this.resetForm();
      this.renderList();
      this.setStatus(`Deleted shortcode "${key}".`);
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : "Failed to delete shortcode.", true);
    }
  }
  startEdit(key) {
    const data = this.shortcodes[key];
    if (!data) return;
    this.editingKey = key;
    if (this.codeIn) this.codeIn.value = key;
    if (this.foodNameIn) this.foodNameIn.value = data.foodName;
    if (this.quantityIn) this.quantityIn.value = String(data.defaultQuantity ?? data.baseQuantity ?? 1);
    if (this.unitIn) this.unitIn.value = data.unit;
    if (this.formHeaderEl) this.formHeaderEl.textContent = "Edit Shortcode";
    if (this.saveBtn) this.saveBtn.textContent = "Save Changes";
    if (this.cancelEditBtn) this.cancelEditBtn.style.display = "block";
    this.codeIn?.focus();
  }
  resetForm() {
    this.editingKey = null;
    if (this.codeIn) this.codeIn.value = "";
    if (this.foodNameIn) this.foodNameIn.value = "";
    if (this.quantityIn) this.quantityIn.value = "1";
    if (this.unitIn) this.unitIn.value = "g";
    if (this.formHeaderEl) this.formHeaderEl.textContent = "Register New Shortcode";
    if (this.saveBtn) this.saveBtn.textContent = "Save Shortcode";
    if (this.cancelEditBtn) this.cancelEditBtn.style.display = "none";
  }
  async handleSave() {
    const rawKey = (this.codeIn?.value ?? "").trim().toLowerCase();
    const foodName = (this.foodNameIn?.value ?? "").trim();
    const rawQtyStr = (this.quantityIn?.value ?? "").trim();
    const qty = rawQtyStr === "" ? 1 : Number(rawQtyStr);
    const unit = (this.unitIn?.value ?? "").trim() || "g";
    if (!rawKey || !foodName) {
      this.setStatus("Please provide both a shortcode and a Cronometer food search name.", true);
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      this.setStatus("Default quantity must be a positive number.", true);
      this.quantityIn?.focus();
      return;
    }
    const updated = { ...this.shortcodes };
    if (this.editingKey && this.editingKey !== rawKey) {
      delete updated[this.editingKey];
    }
    updated[rawKey] = { foodName, defaultQuantity: qty, unit };
    try {
      await this.storage.set({ shortcodes: updated });
      this.shortcodes = updated;
      this.resetForm();
      this.renderList();
      this.setStatus(`Saved shortcode "${rawKey}".`);
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : "Failed to save shortcode.", true);
    }
  }
  dispose() {
    this.unsubscribeStorage?.();
    this.unsubscribeStorage = null;
    this.messageBus.dispose();
    this.storage.dispose();
  }
};
function createPopupController() {
  const chromeApi = getChromeApi();
  return new PopupController(
    new ChromeMessageBus(chromeApi),
    new ChromeStorageRepository(chromeApi)
  );
}
document.addEventListener("DOMContentLoaded", () => {
  createPopupController().init();
});
