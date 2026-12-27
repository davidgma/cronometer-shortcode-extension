// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Clockie H2 Cloud Bridge v1.8/v1.7 client for Chrome MV3 extension-to-extension
 * messaging, including multi-version negotiation, session + negotiatedVersion persistence
 * across service-worker idle restarts, automatic single-flight reconnect on SESSION_EXPIRED,
 * in-memory binary upload with optional Google Drive conversion (targetMimeType),
 * and pure path/URL/availability helpers.
 * Docs:
 * - Chrome External Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/messaging#external
 * - Chrome Storage Session: https://developer.chrome.com/docs/extensions/reference/api/storage#property-session
 */

import { ChromeApiLike, getChromeApi } from '../shared/chromeEnv.ts';
import { H2BridgeError, ValidationError } from '../shared/errors.ts';
import { APP_NAME } from '../shared/version.ts';

export const CLOCKIE_H2_EXTENSION_ID = 'kcbcgpniicljdpdopknnncgcnbkbcmnd';
export const H2_PROTOCOL = 'H2_CLOUD_BRIDGE';
export const H2_PROTOCOL_VERSION = '1.8';
export const H2_SUPPORTED_VERSIONS: readonly string[] = ['1.8', '1.7'];
export const H2_CLIENT_NAME = APP_NAME;
export const DEFAULT_CLOUD_PREFS_PATH = 'CronometerHelper/preferences.json';
export const GOOGLE_SHEET_MIME_TYPE = 'application/vnd.google-apps.spreadsheet';
export const GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES: readonly string[] = [
  'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.drawing',
];
export const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const GOOGLE_DRIVE_CONVERTIBLE_MIME_SET = new Set<string>(GOOGLE_DRIVE_CONVERTIBLE_MIME_TYPES);

const GOOGLE_SHEETS_ALLOWED_HOSTS = new Set([
  'docs.google.com',
  'sheets.google.com',
  'sheets.new',
  'drive.google.com',
]);

const H2_SESSION_STORAGE_KEY = 'h2_bridge_session_id';
const H2_NEGOTIATED_VERSION_STORAGE_KEY = 'h2_bridge_negotiated_version';

export const CLOUD_DRIVE_PROVIDERS = ['pcloud', 'gdrive', 'dropbox'] as const;
export type CloudDriveProvider = (typeof CLOUD_DRIVE_PROVIDERS)[number];

export const CLOUD_DRIVE_LABELS: Record<CloudDriveProvider, string> = {
  pcloud: 'pCloud',
  gdrive: 'Google Drive',
  dropbox: 'Dropbox',
};

export interface H2DriveInfo {
  connected: boolean;
  visible?: boolean;
}

export interface H2DrivesMap {
  pcloud?: H2DriveInfo;
  gdrive?: H2DriveInfo;
  dropbox?: H2DriveInfo;
  local?: H2DriveInfo;
}

export type H2AccessMode = 'readwrite' | 'readonly';
export type H2CapabilitiesMap = Record<string, boolean | number>;

export interface H2BridgeStatusSnapshot {
  connected: boolean;
  checking?: boolean;
  reasonCode: string | null;
  error: string | null;
  extensionOrigin: string | null;
  negotiatedVersion: string | null;
  supportedVersions?: string[];
  accessMode: H2AccessMode | null;
  drives: H2DrivesMap;
  connectedCloudDrives: CloudDriveProvider[];
  capabilities: H2CapabilitiesMap;
}

export interface H2FileStatResult {
  exists: boolean;
  revision: string | null;
  modifiedMs?: number;
  sizeBytes?: number;
  fileId?: string;
}

export interface H2FolderEntry {
  itemType: 'folder';
  name: string;
  relativePath: string;
  parentRelativePath: string;
  folderId?: string;
  parentFolderId?: string;
  childrenLoaded?: boolean;
  modifiedMs?: number;
}

export interface H2FileEntry {
  itemType: 'file';
  name: string;
  relativePath: string;
  parentRelativePath: string;
  fileId?: string;
  parentFolderId?: string;
  mimeType?: string;
  contentType?: string;
  encoding?: string;
  revision?: string | null;
  sizeBytes?: number;
  modifiedMs?: number;
}

export interface H2ListFolderResult {
  provider: CloudDriveProvider;
  basePath: string;
  baseFolderId?: string;
  rootName?: string;
  folders: H2FolderEntry[];
  files: H2FileEntry[];
}

export interface H2CreateFolderResult {
  created: boolean;
  provider: CloudDriveProvider;
  folderId?: string;
  folderName: string;
  relativePath: string;
  parentRelativePath: string;
}

export interface H2ReadFileResult {
  content: string;
  revision: string | null;
  modifiedMs?: number;
  sizeBytes?: number;
  fileId?: string;
}

export interface H2SaveFileResult {
  revision: string | null;
  modifiedMs?: number;
  sizeBytes?: number;
  fileId?: string;
  filename?: string;
  mimeType?: string;
  webViewLink?: string;
}

export interface H2SaveBinaryFileOptions {
  mimeType: string;
  targetMimeType?: string;
  parentFolderId?: string;
  expectedRevision?: string;
  fileId?: string;
}

export interface H2BridgeClientPort {
  getStatus(forceReconnect?: boolean): Promise<H2BridgeStatusSnapshot>;
  listFolder(
    provider: CloudDriveProvider,
    basePath?: string,
    baseFolderId?: string
  ): Promise<H2ListFolderResult>;
  createFolder(
    provider: CloudDriveProvider,
    relativePath: string
  ): Promise<H2CreateFolderResult>;
  statFile(provider: CloudDriveProvider, relativePath: string): Promise<H2FileStatResult>;
  readTextFile(
    provider: CloudDriveProvider,
    relativePath: string,
    fileId?: string
  ): Promise<H2ReadFileResult>;
  saveTextFile(
    provider: CloudDriveProvider,
    relativePath: string,
    content: string,
    options?: { expectedRevision?: string; mimeType?: string; fileId?: string }
  ): Promise<H2SaveFileResult>;
  saveBinaryFile(
    provider: CloudDriveProvider,
    relativePath: string,
    contentBase64: string,
    options: H2SaveBinaryFileOptions
  ): Promise<H2SaveFileResult>;
  disconnect(): Promise<void>;
  dispose(): void;
}

interface H2ConnectResponse {
  success?: boolean;
  sessionId?: string;
  reasonCode?: string | null;
  negotiatedVersion?: string;
  supportedVersions?: unknown[];
  accessMode?: H2AccessMode;
  drives?: H2DrivesMap;
  capabilities?: unknown;
  error?: string;
}

interface H2GenericResponse {
  success?: boolean;
  reasonCode?: string | null;
  supportedVersions?: unknown[];
  error?: string;
  created?: boolean;
  exists?: boolean;
  content?: string;
  revision?: string;
  currentRevision?: string;
  modifiedMs?: number;
  sizeBytes?: number;
  fileId?: string;
  filename?: string;
  mimeType?: string;
  webViewLink?: string;
  folderId?: string;
  folderName?: string;
  relativePath?: string;
  parentRelativePath?: string;
  basePath?: string;
  baseFolderId?: string;
  rootName?: string;
  folders?: unknown[];
  files?: unknown[];
  maxPayloadBytes?: number;
}

export function isCloudDriveProvider(value: unknown): value is CloudDriveProvider {
  return value === 'pcloud' || value === 'gdrive' || value === 'dropbox';
}

export function formatCloudDriveLabel(provider: CloudDriveProvider): string {
  return CLOUD_DRIVE_LABELS[provider];
}

/** Encodes a Uint8Array into base64 in 32 KB chunks without overflowing call-stack limits. */
export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    let chunk = '';
    for (let j = 0; j < slice.length; j += 1) {
      chunk += String.fromCharCode(slice[j]);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

/** Validates a Google Drive folder ID (alphanumeric, dashes, underscores, or "root"). */
export function isValidGoogleDriveFolderId(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === 'root') return true;
  return /^[A-Za-z0-9_-]{4,128}$/.test(trimmed);
}

/** Checks whether a targetMimeType is in the Clockie H2 v1.8 convertible Google Workspace allowlist. */
export function isAllowedGoogleDriveTargetMimeType(value: unknown): boolean {
  return typeof value === 'string' && GOOGLE_DRIVE_CONVERTIBLE_MIME_SET.has(value.trim());
}

/** Validates that a URL is an HTTPS Google Sheets / Drive URL safe to open in a browser tab. */
export function validateGoogleSheetsUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    throw new ValidationError('Google Sheets URL must not be empty.', 'url');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError(`Invalid URL "${trimmed}".`, 'url');
  }
  if (parsed.protocol !== 'https:') {
    throw new ValidationError('Google Sheets URL must use HTTPS.', 'url');
  }
  const host = parsed.hostname.toLowerCase();
  if (!GOOGLE_SHEETS_ALLOWED_HOSTS.has(host)) {
    throw new ValidationError(`Host "${host}" is not an allowlisted Google Sheets host.`, 'url');
  }
  return parsed.toString();
}

/** Builds a Google Sheets creation URL targeted to a specific Drive folder when a valid folderId is provided. */
export function buildGoogleSheetsCreateUrl(folderId?: string | null): string {
  const trimmed = typeof folderId === 'string' ? folderId.trim() : '';
  if (trimmed && trimmed !== 'root' && isValidGoogleDriveFolderId(trimmed)) {
    return `https://docs.google.com/spreadsheets/create?usp=drive_web&folder=${encodeURIComponent(trimmed)}`;
  }
  return 'https://sheets.new';
}

/** Extracts connected remote cloud drives (excluding local folders) from an H2 drives snapshot. */
export function getConnectedCloudDrives(drives: H2DrivesMap | undefined | null): CloudDriveProvider[] {
  if (!drives || typeof drives !== 'object') return [];
  return CLOUD_DRIVE_PROVIDERS.filter((provider) => Boolean(drives[provider]?.connected));
}

/**
 * Resolves whether "Use cloud drive" can be enabled and what its effective value should be.
 * When H2 is connected with >= 1 cloud drive, defaults to Yes unless the user explicitly saved No.
 */
export function resolveCloudDriveEnabledState(
  availableCloudDrives: CloudDriveProvider[],
  storedExplicitPreference: boolean | null | undefined
): { canUseCloudDrive: boolean; effectiveUseCloudDrive: boolean } {
  if (availableCloudDrives.length === 0) {
    return { canUseCloudDrive: false, effectiveUseCloudDrive: false };
  }
  if (storedExplicitPreference === null || storedExplicitPreference === undefined) {
    return { canUseCloudDrive: true, effectiveUseCloudDrive: true };
  }
  return { canUseCloudDrive: true, effectiveUseCloudDrive: Boolean(storedExplicitPreference) };
}

/**
 * Validates and normalizes a cloud relative path against H2 Bridge rules:
 * rejects traversal segments (`..`) and root-level folders containing "crypto".
 */
export function normalizeCloudRelativePath(rawPath: string): string {
  const normalized = String(rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');

  if (!normalized) {
    throw new ValidationError('Cloud file path must not be empty.', 'relativePath');
  }

  const segments = normalized.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new ValidationError(
        `Invalid cloud path "${rawPath}": path traversal and empty segments are not allowed.`,
        'relativePath'
      );
    }
  }

  // Clockie H2 always blocks root-level folders whose name contains "crypto"
  if (segments.length > 1 && segments[0].toLowerCase().includes('crypto')) {
    throw new ValidationError(
      'Root-level cloud folders containing "crypto" are blocked by Clockie H2 Bridge.',
      'relativePath'
    );
  }

  return segments.join('/');
}

/** Extracts parent directory path for a normalized relative file path (or "" at drive root). */
export function extractParentFolderPath(normalizedRelativePath: string): string {
  const idx = normalizedRelativePath.lastIndexOf('/');
  return idx > 0 ? normalizedRelativePath.slice(0, idx) : '';
}

/**
 * Normalizes a folder path for H2_LIST_FOLDER_REQ (allowing "" for drive root)
 * while enforcing traversal and root "crypto" folder guards.
 */
export function normalizeCloudFolderPath(rawPath: string): string {
  const trimmed = String(rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!trimmed) return '';
  return normalizeCloudRelativePath(trimmed);
}

/** Joins a cloud folder path (possibly "" for root) with a single file or subfolder name. */
export function joinCloudPath(folderPath: string, itemName: string): string {
  const cleanName = String(itemName ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!cleanName || cleanName.includes('/')) {
    throw new ValidationError('Item name must be a single valid name without slashes.', 'itemName');
  }
  const cleanFolder = normalizeCloudFolderPath(folderPath);
  return normalizeCloudRelativePath(cleanFolder ? `${cleanFolder}/${cleanName}` : cleanName);
}

/** Splits a cloud file path into its folderPath ("" for root) and fileName. */
export function splitCloudFilePath(
  fullPath: string,
  fallbackFileName = 'preferences.json'
): { folderPath: string; fileName: string } {
  const trimmed = String(fullPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!trimmed) {
    return { folderPath: '', fileName: fallbackFileName };
  }
  const idx = trimmed.lastIndexOf('/');
  if (idx < 0) {
    return { folderPath: '', fileName: trimmed };
  }
  return {
    folderPath: trimmed.slice(0, idx),
    fileName: trimmed.slice(idx + 1) || fallbackFileName,
  };
}

/** Ensures an export filename is a single valid filename ending with ".json". */
export function ensureJsonFileName(rawName: string): string {
  const clean = String(rawName ?? '').trim();
  if (!clean) {
    throw new ValidationError('File name must not be empty.', 'fileName');
  }
  if (clean.includes('/') || clean.includes('\\')) {
    throw new ValidationError('File name must not contain folder separators.', 'fileName');
  }
  return clean.toLowerCase().endsWith('.json') ? clean : `${clean}.json`;
}

/** Normalizes raw H2_LIST_FOLDER_RES folder/file arrays into strongly-typed sorted lists. */
export function parseH2ListFolderResponse(
  provider: CloudDriveProvider,
  requestedBasePath: string,
  res: {
    basePath?: unknown;
    baseFolderId?: unknown;
    rootName?: unknown;
    folders?: unknown[];
    files?: unknown[];
  }
): H2ListFolderResult {
  const basePath =
    typeof res.basePath === 'string' ? res.basePath.replace(/^\/+|\/+$/g, '') : requestedBasePath;
  const folders: H2FolderEntry[] = [];
  const files: H2FileEntry[] = [];

  if (Array.isArray(res.folders)) {
    for (const raw of res.folders) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const name = typeof obj.name === 'string' ? obj.name : '';
      const relativePath =
        typeof obj.relativePath === 'string'
          ? obj.relativePath.replace(/^\/+|\/+$/g, '')
          : basePath
            ? `${basePath}/${name}`
            : name;
      if (!name || !relativePath) continue;
      folders.push({
        itemType: 'folder',
        name,
        relativePath,
        parentRelativePath:
          typeof obj.parentRelativePath === 'string' ? obj.parentRelativePath : basePath,
        folderId: typeof obj.folderId === 'string' ? obj.folderId : undefined,
        parentFolderId: typeof obj.parentFolderId === 'string' ? obj.parentFolderId : undefined,
        childrenLoaded: typeof obj.childrenLoaded === 'boolean' ? obj.childrenLoaded : false,
        modifiedMs: typeof obj.modifiedMs === 'number' ? obj.modifiedMs : undefined,
      });
    }
  }

  if (Array.isArray(res.files)) {
    for (const raw of res.files) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const name =
        typeof obj.name === 'string'
          ? obj.name
          : typeof obj.filename === 'string'
            ? obj.filename
            : '';
      const relativePath =
        typeof obj.relativePath === 'string'
          ? obj.relativePath.replace(/^\/+|\/+$/g, '')
          : basePath
            ? `${basePath}/${name}`
            : name;
      if (!name || !relativePath) continue;
      files.push({
        itemType: 'file',
        name,
        relativePath,
        parentRelativePath:
          typeof obj.parentRelativePath === 'string' ? obj.parentRelativePath : basePath,
        fileId: typeof obj.fileId === 'string' ? obj.fileId : undefined,
        parentFolderId: typeof obj.parentFolderId === 'string' ? obj.parentFolderId : undefined,
        mimeType: typeof obj.mimeType === 'string' ? obj.mimeType : undefined,
        contentType: typeof obj.contentType === 'string' ? obj.contentType : undefined,
        encoding: typeof obj.encoding === 'string' ? obj.encoding : undefined,
        revision: typeof obj.revision === 'string' ? obj.revision : null,
        sizeBytes: typeof obj.sizeBytes === 'number' ? obj.sizeBytes : undefined,
        modifiedMs: typeof obj.modifiedMs === 'number' ? obj.modifiedMs : undefined,
      });
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return {
    provider,
    basePath,
    baseFolderId: typeof res.baseFolderId === 'string' ? res.baseFolderId : undefined,
    rootName: typeof res.rootName === 'string' ? res.rootName : undefined,
    folders,
    files,
  };
}

/** Normalizes v1.7 H2_CONNECT_RES.capabilities object (or legacy string array) into a flag map. */
export function normalizeH2Capabilities(raw: unknown): H2CapabilitiesMap {
  const out: H2CapabilitiesMap = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) {
        out[item.trim()] = true;
      }
    }
    return out;
  }
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
        out[key] = value;
      }
    }
  }
  return out;
}

function normalizeSupportedVersions(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
  return cleaned.length > 0 ? cleaned : undefined;
}

/** Builds a strict H2_CLOUD_BRIDGE v1.7+ request envelope using the session's negotiated version. */
export function buildH2RequestEnvelope(
  type: string,
  requestId: string,
  payload: Record<string, unknown> = {},
  sessionId?: string,
  protocolVersion: string = H2_PROTOCOL_VERSION
): Record<string, unknown> {
  const envelope: Record<string, unknown> = {
    protocol: H2_PROTOCOL,
    protocolVersion,
    requestId,
    type,
    ...payload,
  };
  if (sessionId) {
    envelope.sessionId = sessionId;
  }
  return envelope;
}

export function createDisconnectedH2Status(
  extensionOrigin: string | null = null,
  reasonCode: string | null = 'UNREACHABLE',
  error: string | null = null,
  supportedVersions?: string[]
): H2BridgeStatusSnapshot {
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
    capabilities: {},
  };
}

export class H2ExtensionBridgeClient implements H2BridgeClientPort {
  private readonly chromeApi: ChromeApiLike | null;
  private readonly targetExtensionId: string;
  private readonly clientName: string;
  private connectInFlight: Promise<H2BridgeStatusSnapshot> | null = null;
  private lastSessionId: string | null = null;
  private lastNegotiatedVersion: string = H2_PROTOCOL_VERSION;
  private lastStatus: H2BridgeStatusSnapshot | null = null;
  private requestCounter = 0;

  constructor(
    chromeApi: ChromeApiLike | null = getChromeApi(),
    targetExtensionId: string = CLOCKIE_H2_EXTENSION_ID,
    clientName: string = H2_CLIENT_NAME
  ) {
    this.chromeApi = chromeApi;
    this.targetExtensionId = targetExtensionId;
    this.clientName = clientName;
  }

  public getExtensionOrigin(): string | null {
    const id = this.chromeApi?.runtime?.id;
    return id ? `chrome-extension://${id}` : null;
  }

  public async getStatus(forceReconnect = false): Promise<H2BridgeStatusSnapshot> {
    if (!forceReconnect && this.lastStatus?.connected && this.lastSessionId) {
      return this.lastStatus;
    }
    return this.connect(forceReconnect);
  }

  public async listFolder(
    provider: CloudDriveProvider,
    basePath = '',
    baseFolderId?: string
  ): Promise<H2ListFolderResult> {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, 'provider');
    }
    const safeBasePath = normalizeCloudFolderPath(basePath);
    const payload: Record<string, unknown> = {
      provider,
      driveRoot: true,
      basePath: safeBasePath,
      maxDepth: 1,
    };
    if (baseFolderId) {
      payload.baseFolderId = baseFolderId;
    }
    const res = await this.sendSessionRequest('H2_LIST_FOLDER_REQ', payload);
    return parseH2ListFolderResponse(provider, safeBasePath, res);
  }

  public async createFolder(
    provider: CloudDriveProvider,
    relativePath: string
  ): Promise<H2CreateFolderResult> {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, 'provider');
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    const res = await this.sendSessionRequest('H2_CREATE_FOLDER_REQ', {
      provider,
      driveRoot: true,
      relativePath: safePath,
    });
    const fallbackName = safePath.split('/').pop() ?? safePath;
    return {
      created: res.created !== false,
      provider,
      folderId: typeof res.folderId === 'string' ? res.folderId : undefined,
      folderName: typeof res.folderName === 'string' ? res.folderName : fallbackName,
      relativePath: typeof res.relativePath === 'string' ? res.relativePath : safePath,
      parentRelativePath:
        typeof res.parentRelativePath === 'string'
          ? res.parentRelativePath
          : extractParentFolderPath(safePath),
    };
  }

  public async statFile(
    provider: CloudDriveProvider,
    relativePath: string
  ): Promise<H2FileStatResult> {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, 'provider');
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    const res = await this.sendSessionRequest('H2_STAT_FILE_REQ', {
      provider,
      driveRoot: true,
      relativePath: safePath,
    });
    return {
      exists: Boolean(res.exists),
      revision: typeof res.revision === 'string' ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === 'number' ? res.modifiedMs : undefined,
      sizeBytes: typeof res.sizeBytes === 'number' ? res.sizeBytes : undefined,
      fileId: typeof res.fileId === 'string' ? res.fileId : undefined,
    };
  }

  public async readTextFile(
    provider: CloudDriveProvider,
    relativePath: string,
    fileId?: string
  ): Promise<H2ReadFileResult> {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, 'provider');
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    const payload: Record<string, unknown> = {
      provider,
      driveRoot: true,
      relativePath: safePath,
      encoding: 'utf-8',
    };
    if (fileId) {
      payload.fileId = fileId;
    }
    const res = await this.sendSessionRequest('H2_READ_FILE_REQ', payload);
    if (typeof res.content !== 'string') {
      throw new H2BridgeError('Clockie H2 returned an empty or non-text file response.', {
        reasonCode: res.reasonCode,
      });
    }
    return {
      content: res.content,
      revision: typeof res.revision === 'string' ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === 'number' ? res.modifiedMs : undefined,
      sizeBytes: typeof res.sizeBytes === 'number' ? res.sizeBytes : undefined,
      fileId: typeof res.fileId === 'string' ? res.fileId : undefined,
    };
  }

  public async saveTextFile(
    provider: CloudDriveProvider,
    relativePath: string,
    content: string,
    options: { expectedRevision?: string; mimeType?: string; fileId?: string } = {}
  ): Promise<H2SaveFileResult> {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, 'provider');
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    await this.ensureParentFoldersExist(provider, safePath);

    const payload: Record<string, unknown> = {
      provider,
      driveRoot: true,
      relativePath: safePath,
      mimeType: options.mimeType ?? 'application/json',
      contentType: 'text',
      encoding: 'utf-8',
      content,
    };
    if (options.expectedRevision) {
      payload.expectedRevision = options.expectedRevision;
    }
    if (options.fileId) {
      payload.fileId = options.fileId;
    }

    const res = await this.sendSessionRequest('H2_SAVE_FILE_REQ', payload);
    const safeWebViewLink =
      typeof res.webViewLink === 'string' && res.webViewLink.trim()
        ? (() => {
            try {
              return validateGoogleSheetsUrl(res.webViewLink);
            } catch {
              return undefined;
            }
          })()
        : undefined;
    return {
      revision: typeof res.revision === 'string' ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === 'number' ? res.modifiedMs : undefined,
      sizeBytes: typeof res.sizeBytes === 'number' ? res.sizeBytes : undefined,
      fileId: typeof res.fileId === 'string' ? res.fileId : undefined,
      filename: typeof res.filename === 'string' ? res.filename : undefined,
      mimeType: typeof res.mimeType === 'string' ? res.mimeType : undefined,
      webViewLink: safeWebViewLink,
    };
  }

  public async saveBinaryFile(
    provider: CloudDriveProvider,
    relativePath: string,
    contentBase64: string,
    options: H2SaveBinaryFileOptions
  ): Promise<H2SaveFileResult> {
    if (!isCloudDriveProvider(provider)) {
      throw new ValidationError(`Unsupported cloud provider "${String(provider)}".`, 'provider');
    }
    const safePath = normalizeCloudRelativePath(relativePath);
    if (typeof contentBase64 !== 'string' || contentBase64.length === 0) {
      throw new ValidationError('Binary file base64 content must not be empty.', 'contentBase64');
    }
    const cleanMime = String(options?.mimeType ?? '').trim();
    if (!cleanMime) {
      throw new ValidationError('mimeType must not be empty for binary uploads.', 'mimeType');
    }

    const rawTargetMime =
      typeof options.targetMimeType === 'string' && options.targetMimeType.trim()
        ? options.targetMimeType.trim()
        : undefined;
    if (rawTargetMime) {
      if (provider !== 'gdrive') {
        throw new ValidationError(
          `targetMimeType conversion is only supported for Google Drive (received "${provider}").`,
          'targetMimeType'
        );
      }
      if (!isAllowedGoogleDriveTargetMimeType(rawTargetMime)) {
        throw new ValidationError(
          `Unsupported Google Drive conversion targetMimeType "${rawTargetMime}".`,
          'targetMimeType'
        );
      }
    }

    const rawParentId =
      typeof options.parentFolderId === 'string' && options.parentFolderId.trim()
        ? options.parentFolderId.trim()
        : undefined;
    if (rawParentId && !isValidGoogleDriveFolderId(rawParentId)) {
      throw new ValidationError(`Invalid Google Drive folder ID "${rawParentId}".`, 'parentFolderId');
    }
    // Per Clockie H2 v1.8 spec: omit parentFolderId for My Drive root, and require leaf-only
    // relativePath (no folder slashes) whenever an explicit parentFolderId is supplied.
    const parentFolderId = rawParentId && rawParentId !== 'root' ? rawParentId : undefined;
    if (parentFolderId) {
      if (provider !== 'gdrive') {
        throw new ValidationError(
          `parentFolderId targeting is only supported for Google Drive (received "${provider}").`,
          'parentFolderId'
        );
      }
      if (safePath.includes('/')) {
        throw new ValidationError(
          'relativePath must be a leaf filename without folder slashes when parentFolderId is specified.',
          'relativePath'
        );
      }
    } else {
      await this.ensureParentFoldersExist(provider, safePath);
    }

    const payload: Record<string, unknown> = {
      provider,
      driveRoot: true,
      relativePath: safePath,
      mimeType: cleanMime,
      contentType: 'binary',
      encoding: 'base64',
      content: contentBase64,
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

    const res = await this.sendSessionRequest('H2_SAVE_FILE_REQ', payload);
    const safeWebViewLink =
      typeof res.webViewLink === 'string' && res.webViewLink.trim()
        ? (() => {
            try {
              return validateGoogleSheetsUrl(res.webViewLink);
            } catch {
              return undefined;
            }
          })()
        : undefined;
    return {
      revision: typeof res.revision === 'string' ? res.revision : null,
      modifiedMs: typeof res.modifiedMs === 'number' ? res.modifiedMs : undefined,
      sizeBytes: typeof res.sizeBytes === 'number' ? res.sizeBytes : undefined,
      fileId: typeof res.fileId === 'string' ? res.fileId : undefined,
      filename: typeof res.filename === 'string' ? res.filename : undefined,
      mimeType: typeof res.mimeType === 'string' ? res.mimeType : undefined,
      webViewLink: safeWebViewLink,
    };
  }

  public async disconnect(): Promise<void> {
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
        'H2_DISCONNECT_REQ',
        this.nextRequestId(),
        {},
        sessionId,
        protocolVersion
      );
      await this.sendExternalRaw<H2GenericResponse>(envelope);
    } catch {
      // Disconnecting best-effort when H2 is already closed
    }
  }

  public dispose(): void {
    this.connectInFlight = null;
    this.lastSessionId = null;
    this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
    this.lastStatus = null;
  }

  private async ensureParentFoldersExist(
    provider: CloudDriveProvider,
    normalizedFilePath: string
  ): Promise<void> {
    const parent = extractParentFolderPath(normalizedFilePath);
    if (!parent) return;

    const segments = parent.split('/');
    let currentPath = '';
    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      try {
        await this.sendSessionRequest('H2_CREATE_FOLDER_REQ', {
          provider,
          driveRoot: true,
          relativePath: currentPath,
        });
      } catch (err) {
        // Folder may already exist; ignore non-fatal errors and let H2_SAVE_FILE_REQ report real write errors
        if (err instanceof H2BridgeError) {
          if (
            err.reasonCode === 'ORIGIN_NOT_AUTHORIZED' ||
            err.reasonCode === 'ORIGIN_DISABLED' ||
            err.reasonCode === 'READONLY_ACCESS' ||
            err.reasonCode === 'BRIDGE_DISABLED' ||
            err.reasonCode === 'UNSUPPORTED_VERSION'
          ) {
            throw err;
          }
        }
      }
    }
  }

  private async connect(forceReconnect = false): Promise<H2BridgeStatusSnapshot> {
    if (this.connectInFlight && !forceReconnect) {
      return this.connectInFlight;
    }

    const origin = this.getExtensionOrigin();
    const task = (async (): Promise<H2BridgeStatusSnapshot> => {
      const persisted = forceReconnect ? { sessionId: null, negotiatedVersion: null } : await this.readPersistedSession();
      const previousSessionId = persisted.sessionId;
      const payload: Record<string, unknown> = {
        clientName: this.clientName,
        supportedVersions: [...H2_SUPPORTED_VERSIONS],
      };
      if (previousSessionId) {
        payload.previousSessionId = previousSessionId;
      }

      const envelope = buildH2RequestEnvelope(
        'H2_CONNECT_REQ',
        this.nextRequestId(),
        payload,
        undefined,
        H2_PROTOCOL_VERSION
      );

      try {
        const res = await this.sendExternalRaw<H2ConnectResponse>(envelope);
        const supportedVersions = normalizeSupportedVersions(res?.supportedVersions);
        if (!res || !res.success || !res.sessionId) {
          this.lastSessionId = null;
          this.lastNegotiatedVersion = H2_PROTOCOL_VERSION;
          await this.clearPersistedSession();
          const snapshot = createDisconnectedH2Status(
            origin,
            res?.reasonCode ?? 'CONNECT_FAILED',
            res?.error ?? 'Clockie H2 Bridge rejected the connection request.',
            supportedVersions
          );
          this.lastStatus = snapshot;
          return snapshot;
        }

        const negotiatedVersion =
          typeof res.negotiatedVersion === 'string' && res.negotiatedVersion.trim()
            ? res.negotiatedVersion.trim()
            : H2_PROTOCOL_VERSION;
        const drives = res.drives ?? {};
        const connectedCloudDrives = getConnectedCloudDrives(drives);
        const snapshot: H2BridgeStatusSnapshot = {
          connected: true,
          checking: false,
          reasonCode: null,
          error: null,
          extensionOrigin: origin,
          negotiatedVersion,
          supportedVersions,
          accessMode: res.accessMode ?? 'readwrite',
          drives,
          connectedCloudDrives,
          capabilities: normalizeH2Capabilities(res.capabilities),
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
          'UNREACHABLE',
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

  private async ensureSession(): Promise<{ sessionId: string; protocolVersion: string }> {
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
      throw new H2BridgeError(status.error ?? 'Clockie H2 Bridge is not connected.', {
        reasonCode: status.reasonCode,
        supportedVersions: status.supportedVersions,
      });
    }
    return { sessionId: this.lastSessionId, protocolVersion: this.lastNegotiatedVersion };
  }

  private async sendSessionRequest(
    type: string,
    payload: Record<string, unknown>,
    retried = false
  ): Promise<H2GenericResponse> {
    const { sessionId, protocolVersion } = await this.ensureSession();
    const envelope = buildH2RequestEnvelope(
      type,
      this.nextRequestId(),
      payload,
      sessionId,
      protocolVersion
    );
    const res = await this.sendExternalRaw<H2GenericResponse>(envelope);

    if (res && res.success) {
      return res;
    }

    // Single automatic reconnect on SESSION_EXPIRED per H2 Bridge v1.7 guidelines
    if (res?.reasonCode === 'SESSION_EXPIRED' && !retried) {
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
        reasonCode: res?.reasonCode ?? 'REQUEST_FAILED',
        supportedVersions: normalizeSupportedVersions(res?.supportedVersions),
        currentRevision: res?.currentRevision ?? null,
        exists: res?.exists,
        modifiedMs: res?.modifiedMs,
        sizeBytes: res?.sizeBytes,
        maxPayloadBytes: res?.maxPayloadBytes,
      }
    );
  }

  private sendExternalRaw<Res>(envelope: Record<string, unknown>): Promise<Res> {
    const runtime = this.chromeApi?.runtime;
    if (!runtime?.sendMessage) {
      return Promise.reject(
        new H2BridgeError('Chrome runtime messaging is unavailable.', { reasonCode: 'UNAVAILABLE' })
      );
    }

    return new Promise<Res>((resolve, reject) => {
      try {
        runtime.sendMessage<Record<string, unknown>, Res>(
          this.targetExtensionId,
          envelope,
          (response) => {
            const errMsg = runtime.lastError?.message;
            if (errMsg) {
              reject(new H2BridgeError(errMsg, { reasonCode: 'UNREACHABLE' }));
              return;
            }
            resolve(response);
          }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reject(new H2BridgeError(msg, { reasonCode: 'UNREACHABLE' }));
      }
    });
  }

  private nextRequestId(): string {
    this.requestCounter += 1;
    const rand = Math.random().toString(36).slice(2, 8);
    return `csc_${Date.now()}_${this.requestCounter}_${rand}`;
  }

  private readPersistedSession(): Promise<{
    sessionId: string | null;
    negotiatedVersion: string | null;
  }> {
    const sessionArea = this.chromeApi?.storage?.session;
    if (!sessionArea) {
      return Promise.resolve({
        sessionId: this.lastSessionId,
        negotiatedVersion: this.lastSessionId ? this.lastNegotiatedVersion : null,
      });
    }

    return new Promise((resolve) => {
      try {
        sessionArea.get([H2_SESSION_STORAGE_KEY, H2_NEGOTIATED_VERSION_STORAGE_KEY], (items) => {
          const rawSession = items?.[H2_SESSION_STORAGE_KEY];
          const rawVersion = items?.[H2_NEGOTIATED_VERSION_STORAGE_KEY];
          resolve({
            sessionId: typeof rawSession === 'string' && rawSession.length > 0 ? rawSession : null,
            negotiatedVersion:
              typeof rawVersion === 'string' && rawVersion.trim().length > 0
                ? rawVersion.trim()
                : null,
          });
        });
      } catch {
        resolve({ sessionId: null, negotiatedVersion: null });
      }
    });
  }

  private persistSession(sessionId: string, negotiatedVersion: string): Promise<void> {
    const sessionArea = this.chromeApi?.storage?.session;
    if (!sessionArea) return Promise.resolve();

    return new Promise<void>((resolve) => {
      try {
        sessionArea.set(
          {
            [H2_SESSION_STORAGE_KEY]: sessionId,
            [H2_NEGOTIATED_VERSION_STORAGE_KEY]: negotiatedVersion,
          },
          () => resolve()
        );
      } catch {
        resolve();
      }
    });
  }

  private clearPersistedSession(): Promise<void> {
    const sessionArea = this.chromeApi?.storage?.session;
    if (!sessionArea) return Promise.resolve();

    return new Promise<void>((resolve) => {
      try {
        sessionArea.remove([H2_SESSION_STORAGE_KEY, H2_NEGOTIATED_VERSION_STORAGE_KEY], () =>
          resolve()
        );
      } catch {
        resolve();
      }
    });
  }
}
