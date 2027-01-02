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

// extension-src/shared/validation.ts
var ALLOWED_IMAGE_HOST_SUFFIXES = [
  "waitrose.com",
  "wtrecom.com",
  "scene7.com",
  "ocado.com",
  "filedn.com",
  "cronometer.com"
];
function validateSafeUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new ValidationError("URL must be a non-empty string.", "url");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError(`Invalid URL format: "${rawUrl}"`, "url");
  }
  if (parsed.protocol !== "https:") {
    throw new ValidationError(`Only HTTPS URLs are permitted (got "${parsed.protocol}").`, "url");
  }
  if (options.allowlistHosts) {
    const hostname = parsed.hostname.toLowerCase();
    const isAllowed = ALLOWED_IMAGE_HOST_SUFFIXES.some(
      (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
    );
    if (!isAllowed) {
      throw new ValidationError(`Host "${hostname}" is not in the allowed image domain list.`, "url");
    }
  }
  return parsed.toString();
}
var ALLOWED_RASTER_IMAGE_MIMES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon"
]);
function sanitizeImageContentType(rawHeader) {
  if (typeof rawHeader !== "string") return null;
  const mediaType = rawHeader.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!ALLOWED_RASTER_IMAGE_MIMES.has(mediaType)) return null;
  return mediaType === "image/jpg" ? "image/jpeg" : mediaType;
}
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

// extension-src/shared/version.ts
var APP_NAME = "Cronometer Shortcode Extension";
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
var CLOCKIE_H2_EXTENSION_ID = "kcbcgpniicljdpdopknnncgcnbkbcmnd";
var H2_PROTOCOL = "H2_CLOUD_BRIDGE";
var H2_PROTOCOL_VERSION = "1.8";
var H2_SUPPORTED_VERSIONS = ["1.8", "1.7"];
var H2_CLIENT_NAME = APP_NAME;
var GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES = [
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.presentation",
  "application/vnd.google-apps.drawing"
];
var GOOGLE_DRIVE_CONVERTIBLE_MIME_SET = new Set(GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES);
var GOOGLE_SHEETS_ALLOWED_HOSTS = /* @__PURE__ */ new Set([
  "docs.google.com",
  "sheets.google.com",
  "sheets.new",
  "drive.google.com"
]);
var H2_SESSION_STORAGE_KEY = "h2_bridge_session_id";
var H2_NEGOTIATED_VERSION_STORAGE_KEY = "h2_bridge_negotiated_version";
var CLOUD_DRIVE_PROVIDERS = ["pcloud", "gdrive", "dropbox"];
function isCloudDriveProvider(value) {
  return value === "pcloud" || value === "gdrive" || value === "dropbox";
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
function isAllowedGoogleDriveTargetMimeType(value) {
  return typeof value === "string" && GOOGLE_DRIVE_CONVERTIBLE_MIME_SET.has(value.trim());
}
function validateGoogleSheetsUrl(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    throw new ValidationError("Google Sheets URL must not be empty.", "url");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError(`Invalid URL "${trimmed}".`, "url");
  }
  if (parsed.protocol !== "https:") {
    throw new ValidationError("Google Sheets URL must use HTTPS.", "url");
  }
  const host = parsed.hostname.toLowerCase();
  if (!GOOGLE_SHEETS_ALLOWED_HOSTS.has(host)) {
    throw new ValidationError(`Host "${host}" is not an allowlisted Google Sheets host.`, "url");
  }
  return parsed.toString();
}
function getConnectedCloudDrives(drives) {
  if (!drives || typeof drives !== "object") return [];
  return CLOUD_DRIVE_PROVIDERS.filter((provider) => Boolean(drives[provider]?.connected));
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
function parseH2ListFolderResponse(provider, requestedBasePath, res) {
  const basePath = typeof res.basePath === "string" ? res.basePath.replace(/^\/+|\/+$/g, "") : requestedBasePath;
  const folders = [];
  const files = [];
  if (Array.isArray(res.folders)) {
    for (const raw of res.folders) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw;
      const name = typeof obj.name === "string" ? obj.name : "";
      const relativePath = typeof obj.relativePath === "string" ? obj.relativePath.replace(/^\/+|\/+$/g, "") : basePath ? `${basePath}/${name}` : name;
      if (!name || !relativePath) continue;
      folders.push({
        itemType: "folder",
        name,
        relativePath,
        parentRelativePath: typeof obj.parentRelativePath === "string" ? obj.parentRelativePath : basePath,
        folderId: typeof obj.folderId === "string" ? obj.folderId : void 0,
        parentFolderId: typeof obj.parentFolderId === "string" ? obj.parentFolderId : void 0,
        childrenLoaded: typeof obj.childrenLoaded === "boolean" ? obj.childrenLoaded : false,
        modifiedMs: typeof obj.modifiedMs === "number" ? obj.modifiedMs : void 0
      });
    }
  }
  if (Array.isArray(res.files)) {
    for (const raw of res.files) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw;
      const name = typeof obj.name === "string" ? obj.name : typeof obj.filename === "string" ? obj.filename : "";
      const relativePath = typeof obj.relativePath === "string" ? obj.relativePath.replace(/^\/+|\/+$/g, "") : basePath ? `${basePath}/${name}` : name;
      if (!name || !relativePath) continue;
      files.push({
        itemType: "file",
        name,
        relativePath,
        parentRelativePath: typeof obj.parentRelativePath === "string" ? obj.parentRelativePath : basePath,
        fileId: typeof obj.fileId === "string" ? obj.fileId : void 0,
        parentFolderId: typeof obj.parentFolderId === "string" ? obj.parentFolderId : void 0,
        mimeType: typeof obj.mimeType === "string" ? obj.mimeType : void 0,
        contentType: typeof obj.contentType === "string" ? obj.contentType : void 0,
        encoding: typeof obj.encoding === "string" ? obj.encoding : void 0,
        revision: typeof obj.revision === "string" ? obj.revision : null,
        sizeBytes: typeof obj.sizeBytes === "number" ? obj.sizeBytes : void 0,
        modifiedMs: typeof obj.modifiedMs === "number" ? obj.modifiedMs : void 0
      });
    }
  }
  folders.sort((a, b) => a.name.localeCompare(b.name, void 0, { sensitivity: "base" }));
  files.sort((a, b) => a.name.localeCompare(b.name, void 0, { sensitivity: "base" }));
  return {
    provider,
    basePath,
    baseFolderId: typeof res.baseFolderId === "string" ? res.baseFolderId : void 0,
    rootName: typeof res.rootName === "string" ? res.rootName : void 0,
    folders,
    files
  };
}
function normalizeH2Capabilities(raw) {
  const out = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && item.trim()) {
        out[item.trim()] = true;
      }
    }
    return out;
  }
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) {
        out[key] = value;
      }
    }
  }
  return out;
}
function normalizeSupportedVersions(raw) {
  if (!Array.isArray(raw)) return void 0;
  const cleaned = raw.filter((v) => typeof v === "string" && v.trim().length > 0).map((v) => v.trim());
  return cleaned.length > 0 ? cleaned : void 0;
}
function buildH2RequestEnvelope(type, requestId, payload = {}, sessionId, protocolVersion = H2_PROTOCOL_VERSION) {
  const envelope = {
    protocol: H2_PROTOCOL,
    protocolVersion,
    requestId,
    type,
    ...payload
  };
  if (sessionId) {
    envelope.sessionId = sessionId;
  }
  return envelope;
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
var H2ExtensionBridgeClient = class {
  constructor(chromeApi = getChromeApi(), targetExtensionId = CLOCKIE_H2_EXTENSION_ID, clientName = H2_CLIENT_NAME) {
    this.connectInFlight = null;
    this.lastSessionId = null;
    this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
    this.lastStatus = null;
    this.requestCounter = 0;
    this.chromeApi = chromeApi;
    this.targetExtensionId = targetExtensionId;
    this.clientName = clientName;
  }
  getExtensionOrigin() {
    const id = this.chromeApi?.runtime?.id;
    return id ? `chrome-extension://${id}` : null;
  }
  async getStatus(forceReconnect = false) {
    if (!forceReconnect && this.lastStatus?.connected && this.lastSessionId) {
      return this.lastStatus;
    }
    return this.connect(forceReconnect);
  }
  async listFolder(provider, basePath = "", baseFolderId) {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, "provider");
    }
    const safeBasePath = normalizeCloudFolderPath(basePath);
    const payload = {
      provider,
      driveRoot: true,
      basePath: safeBasePath,
      maxDepth: 1
    };
    if (baseFolderId) {
      payload.baseFolderId = baseFolderId;
    }
    const res = await this.sendSessionRequest("H2_LIST_FOLDER_REQ", payload);
    return parseH2ListFolderResponse(provider, safeBasePath, res);
  }
  async createFolder(provider, relativePath) {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, "provider");
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    const res = await this.sendSessionRequest("H2_CREATE_FOLDER_REQ", {
      provider,
      driveRoot: true,
      relativePath: safePath
    });
    const fallbackName = safePath.split("/").pop() ?? safePath;
    return {
      created: res.created !== false,
      provider,
      folderId: typeof res.folderId === "string" ? res.folderId : void 0,
      folderName: typeof res.folderName === "string" ? res.folderName : fallbackName,
      relativePath: typeof res.relativePath === "string" ? res.relativePath : safePath,
      parentRelativePath: typeof res.parentRelativePath === "string" ? res.parentRelativePath : extractParentFolderPath(safePath)
    };
  }
  async statFile(provider, relativePath) {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, "provider");
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    const res = await this.sendSessionRequest("H2_STAT_FILE_REQ", {
      provider,
      driveRoot: true,
      relativePath: safePath
    });
    return {
      exists: Boolean(res.exists),
      revision: typeof res.revision === "string" ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === "number" ? res.modifiedMs : void 0,
      sizeBytes: typeof res.sizeBytes === "number" ? res.sizeBytes : void 0,
      fileId: typeof res.fileId === "string" ? res.fileId : void 0
    };
  }
  async readTextFile(provider, relativePath, fileId) {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, "provider");
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    const payload = {
      provider,
      driveRoot: true,
      relativePath: safePath,
      encoding: "utf-8"
    };
    if (fileId) {
      payload.fileId = fileId;
    }
    const res = await this.sendSessionRequest("H2_READ_FILE_REQ", payload);
    if (typeof res.content !== "string") {
      throw new H2BridgeError("Clockie H2 returned an empty or non-text file response.", {
        reasonCode: res.reasonCode
      });
    }
    return {
      content: res.content,
      revision: typeof res.revision === "string" ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === "number" ? res.modifiedMs : void 0,
      sizeBytes: typeof res.sizeBytes === "number" ? res.sizeBytes : void 0,
      fileId: typeof res.fileId === "string" ? res.fileId : void 0
    };
  }
  async saveTextFile(provider, relativePath, content, options = {}) {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, "provider");
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    await this.ensureParentFoldersExist(provider, safePath);
    const payload = {
      provider,
      driveRoot: true,
      relativePath: safePath,
      mimeType: options.mimeType ?? "application/json",
      contentType: "text",
      encoding: "utf-8",
      content
    };
    if (options.expectedRevision) {
      payload.expectedRevision = options.expectedRevision;
    }
    if (options.fileId) {
      payload.fileId = options.fileId;
    }
    const res = await this.sendSessionRequest("H2_SAVE_FILE_REQ", payload);
    const safeWebViewLink = typeof res.webViewLink === "string" && res.webViewLink.trim() ? (() => {
      try {
        return validateGoogleSheetsUrl(res.webViewLink);
      } catch {
        return void 0;
      }
    })() : void 0;
    return {
      revision: typeof res.revision === "string" ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === "number" ? res.modifiedMs : void 0,
      sizeBytes: typeof res.sizeBytes === "number" ? res.sizeBytes : void 0,
      fileId: typeof res.fileId === "string" ? res.fileId : void 0,
      filename: typeof res.filename === "string" ? res.filename : void 0,
      mimeType: typeof res.mimeType === "string" ? res.mimeType : void 0,
      webViewLink: safeWebViewLink
    };
  }
  async saveBinaryFile(provider, relativePath, contentBase64, options) {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, "provider");
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    if (typeof contentBase64 !== "string" || contentBase64.length === 0) {
      throw new ValidationError("Binary file base64 content must not be empty.", "contentBase64");
    }
    const cleanMime = String(options?.mimeType ?? "").trim();
    if (!cleanMime) {
      throw new ValidationError("mimeType must not be empty for binary uploads.", "mimeType");
    }
    const rawTargetMime = typeof options.targetMimeType === "string" && options.targetMimeType.trim() ? options.targetMimeType.trim() : void 0;
    if (rawTargetMime) {
      if (provider !== "gdrive") {
        throw new ValidationError(
          `targetMimeType conversion is only supported for Google Drive (received "${provider}").`,
          "targetMimeType"
        );
      }
      if (!isAllowedGoogleDriveTargetMimeType(rawTargetMime)) {
        throw new ValidationError(
          `Unsupported Google Drive conversion targetMimeType "${rawTargetMime}".`,
          "targetMimeType"
        );
      }
    }
    const rawParentId = typeof options.parentFolderId === "string" && options.parentFolderId.trim() ? options.parentFolderId.trim() : void 0;
    if (rawParentId && !isValidGoogleDriveFolderId(rawParentId)) {
      throw new ValidationError(`Invalid Google Drive folder ID "${rawParentId}".`, "parentFolderId");
    }
    const parentFolderId = rawParentId && rawParentId !== "root" ? rawParentId : void 0;
    if (parentFolderId) {
      if (provider !== "gdrive") {
        throw new ValidationError(
          `parentFolderId targeting is only supported for Google Drive (received "${provider}").`,
          "parentFolderId"
        );
      }
      if (safePath.includes("/")) {
        throw new ValidationError(
          "relativePath must be a leaf filename without folder slashes when parentFolderId is specified.",
          "relativePath"
        );
      }
    } else {
      await this.ensureParentFoldersExist(provider, safePath);
    }
    const payload = {
      provider,
      driveRoot: true,
      relativePath: safePath,
      mimeType: cleanMime,
      contentType: "binary",
      encoding: "base64",
      content: contentBase64
    };
    if (rawTargetMime) {
      payload.targetMimeType = rawTargetMime;
    }
    if (parentFolderId) {
      payload.parentFolderId = parentFolderId;
    }
    if (options.expectedRevision) {
      payload.expectedRevision = options.expectedRevision;
    }
    if (options.fileId) {
      payload.fileId = options.fileId;
    }
    const res = await this.sendSessionRequest("H2_SAVE_FILE_REQ", payload);
    const safeWebViewLink = typeof res.webViewLink === "string" && res.webViewLink.trim() ? (() => {
      try {
        return validateGoogleSheetsUrl(res.webViewLink);
      } catch {
        return void 0;
      }
    })() : void 0;
    return {
      revision: typeof res.revision === "string" ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === "number" ? res.modifiedMs : void 0,
      sizeBytes: typeof res.sizeBytes === "number" ? res.sizeBytes : void 0,
      fileId: typeof res.fileId === "string" ? res.fileId : void 0,
      filename: typeof res.filename === "string" ? res.filename : void 0,
      mimeType: typeof res.mimeType === "string" ? res.mimeType : void 0,
      webViewLink: safeWebViewLink
    };
  }
  async disconnect() {
    const persisted = await this.readPersistedSession();
    const sessionId = persisted.sessionId;
    const protocolVersion = persisted.negotiatedVersion ?? this.lastNegotiatedVersion;
    this.lastSessionId = null;
    this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
    this.lastStatus = null;
    await this.clearPersistedSession();
    if (!sessionId) return;
    try {
      const envelope = buildH2RequestEnvelope(
        "H2_DISCONNECT_REQ",
        this.nextRequestId(),
        {},
        sessionId,
        protocolVersion
      );
      await this.sendExternalRaw(envelope);
    } catch {
    }
  }
  dispose() {
    this.connectInFlight = null;
    this.lastSessionId = null;
    this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
    this.lastStatus = null;
  }
  async ensureParentFoldersExist(provider, normalizedFilePath) {
    const parent = extractParentFolderPath(normalizedFilePath);
    if (!parent) return;
    const segments = parent.split("/");
    let currentPath = "";
    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      try {
        await this.sendSessionRequest("H2_CREATE_FOLDER_REQ", {
          provider,
          driveRoot: true,
          relativePath: currentPath
        });
      } catch (err) {
        if (err instanceof H2BridgeError) {
          if (err.reasonCode === "ORIGIN_NOT_AUTHORIZED" || err.reasonCode === "ORIGIN_DISABLED" || err.reasonCode === "READONLY_ACCESS" || err.reasonCode === "BRIDGE_DISABLED" || err.reasonCode === "UNSUPPORTED_VERSION") {
            throw err;
          }
        }
      }
    }
  }
  async connect(forceReconnect = false) {
    if (this.connectInFlight && !forceReconnect) {
      return this.connectInFlight;
    }
    const origin = this.getExtensionOrigin();
    const task = (async () => {
      const persisted = forceReconnect ? { sessionId: null, negotiatedVersion: null } : await this.readPersistedSession();
      const previousSessionId = persisted.sessionId;
      const payload = {
        clientName: this.clientName,
        supportedVersions: [...H2_SUPPORTED_VERSIONS]
      };
      if (previousSessionId) {
        payload.previousSessionId = previousSessionId;
      }
      const envelope = buildH2RequestEnvelope(
        "H2_CONNECT_REQ",
        this.nextRequestId(),
        payload,
        void 0,
        H2_PROTOCOL_VERSION
      );
      try {
        const res = await this.sendExternalRaw(envelope);
        const supportedVersions = normalizeSupportedVersions(res?.supportedVersions);
        if (!res || !res.success || !res.sessionId) {
          this.lastSessionId = null;
          this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
          await this.clearPersistedSession();
          const snapshot2 = createDisconnectedH2Status(
            origin,
            res?.reasonCode ?? "CONNECT_FAILED",
            res?.error ?? "Clockie H2 Bridge rejected the connection request.",
            supportedVersions
          );
          this.lastStatus = snapshot2;
          return snapshot2;
        }
        const negotiatedVersion = typeof res.negotiatedVersion === "string" && res.negotiatedVersion.trim() ? res.negotiatedVersion.trim() : H2_PROTOCOL_VERSION;
        const drives = res.drives ?? {};
        const connectedCloudDrives = getConnectedCloudDrives(drives);
        const snapshot = {
          connected: true,
          checking: false,
          reasonCode: null,
          error: null,
          extensionOrigin: origin,
          negotiatedVersion,
          supportedVersions,
          accessMode: res.accessMode ?? "readwrite",
          drives,
          connectedCloudDrives,
          capabilities: normalizeH2Capabilities(res.capabilities)
        };
        this.lastSessionId = res.sessionId;
        this.lastNegotiatedVersion = negotiatedVersion;
        this.lastStatus = snapshot;
        await this.persistSession(res.sessionId, negotiatedVersion);
        return snapshot;
      } catch (err) {
        this.lastSessionId = null;
        this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
        await this.clearPersistedSession();
        const message = err instanceof Error ? err.message : String(err);
        const snapshot = createDisconnectedH2Status(
          origin,
          "UNREACHABLE",
          `Clockie H2 extension not detected (${message}).`
        );
        this.lastStatus = snapshot;
        return snapshot;
      }
    })();
    this.connectInFlight = task;
    try {
      return await task;
    } finally {
      if (this.connectInFlight === task) {
        this.connectInFlight = null;
      }
    }
  }
  async ensureSession() {
    if (this.lastSessionId) {
      return { sessionId: this.lastSessionId, protocolVersion: this.lastNegotiatedVersion };
    }
    const persisted = await this.readPersistedSession();
    if (persisted.sessionId) {
      this.lastSessionId = persisted.sessionId;
      this.lastNegotiatedVersion = persisted.negotiatedVersion ?? H2_PROTOCOL_VERSION;
      return { sessionId: this.lastSessionId, protocolVersion: this.lastNegotiatedVersion };
    }
    const status = await this.connect(false);
    if (!status.connected || !this.lastSessionId) {
      throw new H2BridgeError(status.error ?? "Clockie H2 Bridge is not connected.", {
        reasonCode: status.reasonCode,
        supportedVersions: status.supportedVersions
      });
    }
    return { sessionId: this.lastSessionId, protocolVersion: this.lastNegotiatedVersion };
  }
  async sendSessionRequest(type, payload, retried = false) {
    const { sessionId, protocolVersion } = await this.ensureSession();
    const envelope = buildH2RequestEnvelope(
      type,
      this.nextRequestId(),
      payload,
      sessionId,
      protocolVersion
    );
    const res = await this.sendExternalRaw(envelope);
    if (res && res.success) {
      return res;
    }
    if (res?.reasonCode === "SESSION_EXPIRED" && !retried) {
      this.lastSessionId = null;
      this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
      await this.clearPersistedSession();
      const reconnected = await this.connect(true);
      if (reconnected.connected && this.lastSessionId) {
        return this.sendSessionRequest(type, payload, true);
      }
    }
    throw new H2BridgeError(
      res?.error ?? `Clockie H2 request ${type} failed.`,
      {
        reasonCode: res?.reasonCode ?? "REQUEST_FAILED",
        supportedVersions: normalizeSupportedVersions(res?.supportedVersions),
        currentRevision: res?.currentRevision ?? null,
        exists: res?.exists,
        modifiedMs: res?.modifiedMs,
        sizeBytes: res?.sizeBytes,
        maxPayloadBytes: res?.maxPayloadBytes
      }
    );
  }
  sendExternalRaw(envelope) {
    const runtime = this.chromeApi?.runtime;
    if (!runtime?.sendMessage) {
      return Promise.reject(
        new H2BridgeError("Chrome runtime messaging is unavailable.", { reasonCode: "UNAVAILABLE" })
      );
    }
    return new Promise((resolve, reject) => {
      try {
        runtime.sendMessage(
          this.targetExtensionId,
          envelope,
          (response) => {
            const errMsg = runtime.lastError?.message;
            if (errMsg) {
              reject(new H2BridgeError(errMsg, { reasonCode: "UNREACHABLE" }));
              return;
            }
            resolve(response);
          }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reject(new H2BridgeError(msg, { reasonCode: "UNREACHABLE" }));
      }
    });
  }
  nextRequestId() {
    this.requestCounter += 1;
    const rand = Math.random().toString(36).slice(2, 8);
    return `csc_${Date.now()}_${this.requestCounter}_${rand}`;
  }
  readPersistedSession() {
    const sessionArea = this.chromeApi?.storage?.session;
    if (!sessionArea) {
      return Promise.resolve({
        sessionId: this.lastSessionId,
        negotiatedVersion: this.lastSessionId ? this.lastNegotiatedVersion : null
      });
    }
    return new Promise((resolve) => {
      try {
        sessionArea.get([H2_SESSION_STORAGE_KEY, H2_NEGOTIATED_VERSION_STORAGE_KEY], (items) => {
          const rawSession = items?.[H2_SESSION_STORAGE_KEY];
          const rawVersion = items?.[H2_NEGOTIATED_VERSION_STORAGE_KEY];
          resolve({
            sessionId: typeof rawSession === "string" && rawSession.length > 0 ? rawSession : null,
            negotiatedVersion: typeof rawVersion === "string" && rawVersion.trim().length > 0 ? rawVersion.trim() : null
          });
        });
      } catch {
        resolve({ sessionId: null, negotiatedVersion: null });
      }
    });
  }
  persistSession(sessionId, negotiatedVersion) {
    const sessionArea = this.chromeApi?.storage?.session;
    if (!sessionArea) return Promise.resolve();
    return new Promise((resolve) => {
      try {
        sessionArea.set(
          {
            [H2_SESSION_STORAGE_KEY]: sessionId,
            [H2_NEGOTIATED_VERSION_STORAGE_KEY]: negotiatedVersion
          },
          () => resolve()
        );
      } catch {
        resolve();
      }
    });
  }
  clearPersistedSession() {
    const sessionArea = this.chromeApi?.storage?.session;
    if (!sessionArea) return Promise.resolve();
    return new Promise((resolve) => {
      try {
        sessionArea.remove(
          [H2_SESSION_STORAGE_KEY, H2_NEGOTIATED_VERSION_STORAGE_KEY],
          () => resolve()
        );
      } catch {
        resolve();
      }
    });
  }
};

// extension-src/cronometer/iconEngine.ts
var LUCIDE_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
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
function isValidLucideIconName(name) {
  return typeof name === "string" && name.length > 0 && name.length <= 80 && LUCIDE_NAME_RE.test(name);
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

// extension-src/background/index.ts
var FETCH_TIMEOUT_MS = 15e3;
var MAX_PROXIED_IMAGE_BYTES = 15 * 1024 * 1024;
async function fetchWithTimeout(url, init = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new NetworkError(`Request timed out after ${Math.round(timeoutMs / 1e3)}s.`, url);
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
}
function mergeDefaultsPreservingUser(defaults, stored) {
  return { ...defaults, ...stored ?? {} };
}
var BackgroundServiceWorker = class {
  constructor(chromeApi, messageBus, storage, h2Bridge) {
    this.unsubscribeMessages = null;
    this.onActionClickedListener = null;
    this.onInstalledListener = null;
    this.chromeApi = chromeApi;
    this.messageBus = messageBus;
    this.storage = storage;
    this.h2Bridge = h2Bridge;
  }
  start() {
    this.onActionClickedListener = (tab) => {
      void this.handleToolbarClick(tab);
    };
    this.chromeApi?.action?.onClicked.addListener(this.onActionClickedListener);
    this.unsubscribeMessages = this.messageBus.onMessage((message) => {
      if (message.action === "fetch_image_blob") {
        return this.handleFetchImage(message.url);
      }
      if (message.action === "h2_bridge_status") {
        return this.handleH2Status(Boolean(message.forceReconnect));
      }
      if (message.action === "h2_bridge_list_folder") {
        return this.handleH2ListFolder(message.provider, message.basePath, message.baseFolderId);
      }
      if (message.action === "h2_bridge_create_folder") {
        return this.handleH2CreateFolder(message.provider, message.relativePath);
      }
      if (message.action === "h2_bridge_stat_file") {
        return this.handleH2StatFile(message.provider, message.relativePath);
      }
      if (message.action === "h2_bridge_read_file") {
        return this.handleH2ReadFile(message.provider, message.relativePath, message.fileId);
      }
      if (message.action === "h2_bridge_save_file") {
        return this.handleH2SaveFile(
          message.provider,
          message.relativePath,
          message.content,
          message.expectedRevision,
          message.mimeType,
          message.fileId
        );
      }
      if (message.action === "h2_bridge_save_binary_file") {
        return this.handleH2SaveBinaryFile(
          message.provider,
          message.relativePath,
          message.contentBase64,
          {
            mimeType: message.mimeType,
            targetMimeType: message.targetMimeType,
            parentFolderId: message.parentFolderId,
            expectedRevision: message.expectedRevision,
            fileId: message.fileId
          }
        );
      }
      if (message.action === "h2_bridge_disconnect") {
        return this.h2Bridge.disconnect().then(() => ({ success: true }));
      }
      if (message.action === "open_tab_url") {
        return this.handleOpenTabUrl(message.url);
      }
      if (message.action === "fetch_lucide_tags") {
        return this.handleFetchLucideTags();
      }
      if (message.action === "fetch_lucide_svg") {
        return this.handleFetchLucideSvg(message.name);
      }
      return void 0;
    });
    this.onInstalledListener = () => {
      void this.seedDefaultDataOnInstall();
    };
    this.chromeApi?.runtime?.onInstalled.addListener(this.onInstalledListener);
  }
  async handleToolbarClick(tab) {
    const action = resolveToggleActionForUrl(tab?.url);
    if (action && typeof tab.id === "number") {
      await this.messageBus.sendTabMessage(tab.id, { action });
      return;
    }
    this.messageBus.openTab("https://cronometer.com");
  }
  async handleFetchImage(rawUrl) {
    try {
      const safeUrl = validateSafeUrl(rawUrl, { allowlistHosts: true });
      const response = await fetchWithTimeout(safeUrl);
      if (!response.ok) {
        throw new NetworkError(
          `HTTP ${response.status} ${response.statusText}`,
          safeUrl,
          response.status
        );
      }
      if (response.url) {
        validateSafeUrl(response.url, { allowlistHosts: true });
      }
      const contentType = sanitizeImageContentType(response.headers.get("content-type"));
      if (!contentType) {
        throw new NetworkError(
          `Unsupported image content-type "${response.headers.get("content-type") || "unknown"}".`,
          safeUrl
        );
      }
      const declaredLength = Number(response.headers.get("content-length"));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_PROXIED_IMAGE_BYTES) {
        throw new NetworkError("Image exceeds the 15 MB proxy size limit.", safeUrl);
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_PROXIED_IMAGE_BYTES) {
        throw new NetworkError("Image exceeds the 15 MB proxy size limit.", safeUrl);
      }
      const base64 = uint8ToBase64(new Uint8Array(buffer));
      return {
        success: true,
        dataUrl: `data:${contentType};base64,${base64}`,
        contentType
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[Background] fetch_image_blob failed:", message);
      return { success: false, error: message };
    }
  }
  async handleFetchLucideTags() {
    const url = "https://cdn.jsdelivr.net/npm/lucide-static@latest/tags.json";
    try {
      const response = await fetchWithTimeout(url, { cache: "no-store" });
      if (!response.ok) {
        throw new NetworkError(
          `HTTP ${response.status} ${response.statusText}`,
          url,
          response.status
        );
      }
      const raw = await response.json();
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("Unexpected tags.json format from jsDelivr.");
      }
      const sanitized = {};
      for (const [name, tags] of Object.entries(raw)) {
        if (!isValidLucideIconName(name)) continue;
        sanitized[name] = Array.isArray(tags) ? tags.filter((t) => typeof t === "string") : [];
      }
      return {
        success: true,
        tags: sanitized,
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[Background] fetch_lucide_tags failed:", message);
      return { success: false, error: message };
    }
  }
  async handleFetchLucideSvg(name) {
    if (!isValidLucideIconName(name)) {
      return { success: false, error: "Invalid Lucide icon name." };
    }
    const url = `https://cdn.jsdelivr.net/npm/lucide-static@latest/icons/${name}.svg`;
    try {
      const response = await fetchWithTimeout(url);
      if (!response.ok) {
        throw new NetworkError(
          `HTTP ${response.status} ${response.statusText}`,
          url,
          response.status
        );
      }
      const rawSvg = await response.text();
      const innerSvg = sanitizeLucideInnerSvg(rawSvg);
      if (!innerSvg) {
        throw new Error(`Icon "${name}" did not contain valid Lucide SVG geometry.`);
      }
      return {
        success: true,
        name,
        innerSvg
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[Background] fetch_lucide_svg failed:", message);
      return { success: false, error: message };
    }
  }
  async handleH2Status(forceReconnect) {
    try {
      const status = await this.h2Bridge.getStatus(forceReconnect);
      return { success: true, status };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async handleH2ListFolder(provider, basePath, baseFolderId) {
    try {
      const result = await this.h2Bridge.listFolder(provider, basePath, baseFolderId);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async handleH2CreateFolder(provider, relativePath) {
    try {
      const result = await this.h2Bridge.createFolder(provider, relativePath);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async handleH2StatFile(provider, relativePath) {
    try {
      const result = await this.h2Bridge.statFile(provider, relativePath);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async handleH2ReadFile(provider, relativePath, fileId) {
    try {
      const result = await this.h2Bridge.readTextFile(provider, relativePath, fileId);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async handleH2SaveFile(provider, relativePath, content, expectedRevision, mimeType, fileId) {
    try {
      const result = await this.h2Bridge.saveTextFile(provider, relativePath, content, {
        expectedRevision,
        mimeType,
        fileId
      });
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        currentRevision: err instanceof H2BridgeError ? err.currentRevision : null,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async handleH2SaveBinaryFile(provider, relativePath, contentBase64, options) {
    try {
      const result = await this.h2Bridge.saveBinaryFile(
        provider,
        relativePath,
        contentBase64,
        options
      );
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        currentRevision: err instanceof H2BridgeError ? err.currentRevision : null,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  handleOpenTabUrl(rawUrl) {
    try {
      const safeUrl = validateGoogleSheetsUrl(rawUrl);
      this.messageBus.openTab(safeUrl);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async fetchBundledJson(fileName) {
    const url = this.chromeApi?.runtime?.getURL(fileName);
    if (!url) {
      throw new NetworkError(`Cannot resolve extension asset URL for ${fileName}.`);
    }
    const res = await fetch(url);
    if (!res.ok) {
      throw new NetworkError(`Failed to load ${fileName} (HTTP ${res.status}).`, url, res.status);
    }
    return await res.json();
  }
  async seedDefaultDataOnInstall() {
    try {
      const stored = await this.storage.get([
        "shortcodes",
        "mappings",
        "drinks",
        "endings",
        "exclusions",
        "wtr_exclusions",
        "ocd_exclusions",
        "exclusions_migrated_v1",
        "extension_version"
      ]);
      const isNewVersion = stored.extension_version !== APP_VERSION;
      const tasks = [];
      if (!stored.shortcodes || isNewVersion) {
        tasks.push(
          this.fetchBundledJson("shortcodes.json").then(
            (defaults) => this.storage.set({
              shortcodes: mergeDefaultsPreservingUser(defaults, stored.shortcodes),
              extension_version: APP_VERSION
            })
          )
        );
      }
      if (!stored.mappings || isNewVersion) {
        tasks.push(
          this.fetchBundledJson("mappings.json").then(
            (defaults) => this.storage.set({
              mappings: mergeDefaultsPreservingUser(defaults, stored.mappings)
            })
          )
        );
      }
      if (!Array.isArray(stored.drinks)) {
        tasks.push(
          this.fetchBundledJson("drinks.json").then(
            (defaults) => this.storage.set({ drinks: defaults })
          )
        );
      }
      if (!Array.isArray(stored.endings)) {
        tasks.push(
          this.fetchBundledJson("endings.json").then(
            (defaults) => this.storage.set({ endings: defaults })
          )
        );
      }
      if (!stored.exclusions_migrated_v1 || !Array.isArray(stored.exclusions)) {
        tasks.push(
          this.fetchBundledJson("exclusions.json").then(async (defaults) => {
            const hasAnyStoredList = Array.isArray(stored.exclusions) || Array.isArray(stored.wtr_exclusions) || Array.isArray(stored.ocd_exclusions);
            const unified = hasAnyStoredList ? mergeUniqueExclusions(
              stored.exclusions,
              stored.wtr_exclusions,
              stored.ocd_exclusions
            ) : mergeUniqueExclusions(defaults);
            await this.storage.set({
              exclusions: unified,
              exclusions_migrated_v1: true
            });
            if (stored.wtr_exclusions !== void 0 || stored.ocd_exclusions !== void 0) {
              await this.storage.remove(["wtr_exclusions", "ocd_exclusions"]);
            }
          })
        );
      }
      const settled = await Promise.allSettled(tasks);
      settled.forEach((result) => {
        if (result.status === "rejected") {
          console.error("[Background] Config seed task failed:", result.reason);
        }
      });
    } catch (err) {
      console.error("[Background] Error seeding initial config:", err);
    }
  }
  dispose() {
    if (this.onActionClickedListener) {
      this.chromeApi?.action?.onClicked.removeListener?.(this.onActionClickedListener);
      this.onActionClickedListener = null;
    }
    if (this.onInstalledListener) {
      this.chromeApi?.runtime?.onInstalled.removeListener?.(this.onInstalledListener);
      this.onInstalledListener = null;
    }
    this.unsubscribeMessages?.();
    this.unsubscribeMessages = null;
    this.h2Bridge.dispose();
    this.messageBus.dispose();
    this.storage.dispose();
  }
};
function createBackgroundServices() {
  const chromeApi = getChromeApi();
  const messageBus = new ChromeMessageBus(chromeApi);
  const storage = new ChromeStorageRepository(chromeApi);
  const h2Bridge = new H2ExtensionBridgeClient(chromeApi);
  return new BackgroundServiceWorker(chromeApi, messageBus, storage, h2Bridge);
}
if (getChromeApi()?.runtime) {
  createBackgroundServices().start();
}
export {
  BackgroundServiceWorker,
  mergeDefaultsPreservingUser
};
