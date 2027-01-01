// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * ============================================================================
 * Cronometer Shortcode Extension — Chrome MV3 Extension Entry Point
 * ============================================================================
 *
 * Main Use Cases:
 *   1. Cronometer Diary Companion: Expand user-defined food shortcodes into
 *      Cronometer.com entries, apply description/drink/ending rules, and export
 *      daily nutrition summaries and sanitized HTML/PDF detail reports.
 *   2. Waitrose & Ocado Local Order Archiver: Scrape grocery receipts, resolve
 *      relative dates ("Today" -> full date), filter shared wildcard exclusions,
 *      recalculate pound/pence totals, export .xlsx breakdowns, and write
 *      standalone HTML + product images to a persisted local folder.
 *   3. Cross-Origin Image Proxy & Config Seeding: Route toolbar clicks, proxy
 *      CDN image fetches for content scripts, and seed/migrate default JSON data.
 *
 * Official Documentation for Core Extension Technologies:
 *   - Chrome Extensions Manifest V3 & Service Workers:
 *     https://developer.chrome.com/docs/extensions/develop/concepts/service-workers
 *   - Chrome Storage, Tabs, Runtime & Action APIs:
 *     https://developer.chrome.com/docs/extensions/reference/api/storage
 *     https://developer.chrome.com/docs/extensions/reference/api/tabs
 *     https://developer.chrome.com/docs/extensions/reference/api/runtime
 *   - Shadow DOM & MutationObserver:
 *     https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM
 *     https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
 *   - File System Access API & IndexedDB:
 *     https://developer.mozilla.org/en-US/docs/Web/API/File_System_API
 *     https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
 *   - ECMA-376 SpreadsheetML (.xlsx) & DataView:
 *     https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document
 *     https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/DataView
 * ============================================================================
 */

import { ChromeApiLike, ChromeTab, getChromeApi } from '../shared/chromeEnv.ts';
import { H2BridgeError, NetworkError } from '../shared/errors.ts';
import { mergeUniqueExclusions } from '../shared/exclusions.ts';
import {
  resolveToggleActionForUrl,
  sanitizeImageContentType,
  validateSafeUrl,
} from '../shared/validation.ts';
import { APP_VERSION } from '../shared/version.ts';
import {
  CloudDriveProvider,
  H2BridgeClientPort,
  H2ExtensionBridgeClient,
  H2SaveBinaryFileOptions,
  uint8ToBase64,
  validateGoogleSheetsUrl,
} from '../infrastructure/h2BridgeClient.ts';
import {
  isValidLucideIconName,
  sanitizeLucideInnerSvg,
} from '../cronometer/iconEngine.ts';
import {
  ChromeMessageBus,
  FetchImageResponse,
  FetchLucideSvgResponse,
  FetchLucideTagsResponse,
  H2BridgeCreateFolderResponse,
  H2BridgeListFolderResponse,
  H2BridgeReadResponse,
  H2BridgeSaveResponse,
  H2BridgeStatResponse,
  H2BridgeStatusResponse,
  MessageBusPort,
  OpenTabUrlResponse,
} from '../infrastructure/messageBus.ts';
import {
  ChromeStorageRepository,
  StorageRepositoryPort,
} from '../infrastructure/storageRepository.ts';

const FETCH_TIMEOUT_MS = 15_000;
const MAX_PROXIED_IMAGE_BYTES = 15 * 1024 * 1024;

/** Wraps `fetch()` with an AbortController timeout so background worker requests never hang indefinitely. */
async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new NetworkError(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`, url);
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Merges bundled default dictionary entries underneath stored user entries so
 * user edits to existing keys always win while brand-new built-in keys are added.
 */
export function mergeDefaultsPreservingUser<T>(
  defaults: Readonly<Record<string, T>>,
  stored: Readonly<Record<string, T>> | undefined
): Record<string, T> {
  return { ...defaults, ...(stored ?? {}) };
}

/**
 * Stateless MV3 background controller. Never keeps authoritative state on
 * instance fields because Chrome terminates idle service workers at any time.
 */
export class BackgroundServiceWorker {
  private readonly chromeApi: ChromeApiLike | null;
  private readonly messageBus: MessageBusPort;
  private readonly storage: StorageRepositoryPort;
  private readonly h2Bridge: H2BridgeClientPort;
  private unsubscribeMessages: (() => void) | null = null;
  private onActionClickedListener: ((tab: ChromeTab) => void) | null = null;
  private onInstalledListener:
    | ((details: { reason: string; previousVersion?: string }) => void)
    | null = null;

  constructor(
    chromeApi: ChromeApiLike | null,
    messageBus: MessageBusPort,
    storage: StorageRepositoryPort,
    h2Bridge: H2BridgeClientPort
  ) {
    this.chromeApi = chromeApi;
    this.messageBus = messageBus;
    this.storage = storage;
    this.h2Bridge = h2Bridge;
  }

  public start(): void {
    // 1. Toolbar icon click routing
    this.onActionClickedListener = (tab: ChromeTab) => {
      void this.handleToolbarClick(tab);
    };
    this.chromeApi?.action?.onClicked.addListener(this.onActionClickedListener);

    // 2. Cross-origin image fetch proxy + Clockie H2 Cloud Bridge v1.7 relay
    this.unsubscribeMessages = this.messageBus.onMessage((message) => {
      if (message.action === 'fetch_image_blob') {
        return this.handleFetchImage(message.url);
      }
      if (message.action === 'h2_bridge_status') {
        return this.handleH2Status(Boolean(message.forceReconnect));
      }
      if (message.action === 'h2_bridge_list_folder') {
        return this.handleH2ListFolder(message.provider, message.basePath, message.baseFolderId);
      }
      if (message.action === 'h2_bridge_create_folder') {
        return this.handleH2CreateFolder(message.provider, message.relativePath);
      }
      if (message.action === 'h2_bridge_stat_file') {
        return this.handleH2StatFile(message.provider, message.relativePath);
      }
      if (message.action === 'h2_bridge_read_file') {
        return this.handleH2ReadFile(message.provider, message.relativePath, message.fileId);
      }
      if (message.action === 'h2_bridge_save_file') {
        return this.handleH2SaveFile(
          message.provider,
          message.relativePath,
          message.content,
          message.expectedRevision,
          message.mimeType,
          message.fileId
        );
      }
      if (message.action === 'h2_bridge_save_binary_file') {
        return this.handleH2SaveBinaryFile(
          message.provider,
          message.relativePath,
          message.contentBase64,
          {
            mimeType: message.mimeType,
            targetMimeType: message.targetMimeType,
            parentFolderId: message.parentFolderId,
            expectedRevision: message.expectedRevision,
            fileId: message.fileId,
          }
        );
      }
      if (message.action === 'h2_bridge_disconnect') {
        return this.h2Bridge.disconnect().then(() => ({ success: true }));
      }
      if (message.action === 'open_tab_url') {
        return this.handleOpenTabUrl(message.url);
      }
      if (message.action === 'fetch_lucide_tags') {
        return this.handleFetchLucideTags();
      }
      if (message.action === 'fetch_lucide_svg') {
        return this.handleFetchLucideSvg(message.name);
      }
      return undefined;
    });

    // 3. Initial config seeding & one-time exclusions unification on install/update
    this.onInstalledListener = () => {
      void this.seedDefaultDataOnInstall();
    };
    this.chromeApi?.runtime?.onInstalled.addListener(this.onInstalledListener);
  }

  private async handleToolbarClick(tab: ChromeTab): Promise<void> {
    const action = resolveToggleActionForUrl(tab?.url);
    if (action && typeof tab.id === 'number') {
      await this.messageBus.sendTabMessage(tab.id, { action });
      return;
    }
    this.messageBus.openTab('https://cronometer.com');
  }

  private async handleFetchImage(rawUrl: string): Promise<FetchImageResponse> {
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
      // Re-validate final URL after any HTTP redirects against the same host allowlist
      if (response.url) {
        validateSafeUrl(response.url, { allowlistHosts: true });
      }
      const contentType = sanitizeImageContentType(response.headers.get('content-type'));
      if (!contentType) {
        throw new NetworkError(
          `Unsupported image content-type "${response.headers.get('content-type') || 'unknown'}".`,
          safeUrl
        );
      }
      const declaredLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_PROXIED_IMAGE_BYTES) {
        throw new NetworkError('Image exceeds the 15 MB proxy size limit.', safeUrl);
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_PROXIED_IMAGE_BYTES) {
        throw new NetworkError('Image exceeds the 15 MB proxy size limit.', safeUrl);
      }
      const base64 = uint8ToBase64(new Uint8Array(buffer));
      return {
        success: true,
        dataUrl: `data:${contentType};base64,${base64}`,
        contentType,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[Background] fetch_image_blob failed:', message);
      return { success: false, error: message };
    }
  }

  private async handleFetchLucideTags(): Promise<FetchLucideTagsResponse> {
    const url = 'https://cdn.jsdelivr.net/npm/lucide-static@latest/tags.json';
    try {
      const response = await fetchWithTimeout(url, { cache: 'no-store' });
      if (!response.ok) {
        throw new NetworkError(
          `HTTP ${response.status} ${response.statusText}`,
          url,
          response.status
        );
      }
      const raw: unknown = await response.json();
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Unexpected tags.json format from jsDelivr.');
      }
      const sanitized: Record<string, string[]> = {};
      for (const [name, tags] of Object.entries(raw as Record<string, unknown>)) {
        if (!isValidLucideIconName(name)) continue;
        sanitized[name] = Array.isArray(tags)
          ? tags.filter((t): t is string => typeof t === 'string')
          : [];
      }
      return {
        success: true,
        tags: sanitized,
        fetchedAt: new Date().toISOString(),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[Background] fetch_lucide_tags failed:', message);
      return { success: false, error: message };
    }
  }

  private async handleFetchLucideSvg(name: string): Promise<FetchLucideSvgResponse> {
    if (!isValidLucideIconName(name)) {
      return { success: false, error: 'Invalid Lucide icon name.' };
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
        innerSvg,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[Background] fetch_lucide_svg failed:', message);
      return { success: false, error: message };
    }
  }

  private async handleH2Status(forceReconnect: boolean): Promise<H2BridgeStatusResponse> {
    try {
      const status = await this.h2Bridge.getStatus(forceReconnect);
      return { success: true, status };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async handleH2ListFolder(
    provider: CloudDriveProvider,
    basePath: string,
    baseFolderId?: string
  ): Promise<H2BridgeListFolderResponse> {
    try {
      const result = await this.h2Bridge.listFolder(provider, basePath, baseFolderId);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async handleH2CreateFolder(
    provider: CloudDriveProvider,
    relativePath: string
  ): Promise<H2BridgeCreateFolderResponse> {
    try {
      const result = await this.h2Bridge.createFolder(provider, relativePath);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async handleH2StatFile(
    provider: CloudDriveProvider,
    relativePath: string
  ): Promise<H2BridgeStatResponse> {
    try {
      const result = await this.h2Bridge.statFile(provider, relativePath);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async handleH2ReadFile(
    provider: CloudDriveProvider,
    relativePath: string,
    fileId?: string
  ): Promise<H2BridgeReadResponse> {
    try {
      const result = await this.h2Bridge.readTextFile(provider, relativePath, fileId);
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async handleH2SaveFile(
    provider: CloudDriveProvider,
    relativePath: string,
    content: string,
    expectedRevision?: string,
    mimeType?: string,
    fileId?: string
  ): Promise<H2BridgeSaveResponse> {
    try {
      const result = await this.h2Bridge.saveTextFile(provider, relativePath, content, {
        expectedRevision,
        mimeType,
        fileId,
      });
      return { success: true, result };
    } catch (err) {
      return {
        success: false,
        reasonCode: err instanceof H2BridgeError ? err.reasonCode : null,
        currentRevision: err instanceof H2BridgeError ? err.currentRevision : null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async handleH2SaveBinaryFile(
    provider: CloudDriveProvider,
    relativePath: string,
    contentBase64: string,
    options: H2SaveBinaryFileOptions
  ): Promise<H2BridgeSaveResponse> {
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
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private handleOpenTabUrl(rawUrl: string): OpenTabUrlResponse {
    try {
      const safeUrl = validateGoogleSheetsUrl(rawUrl);
      this.messageBus.openTab(safeUrl);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async fetchBundledJson<T>(fileName: string): Promise<T> {
    const url = this.chromeApi?.runtime?.getURL(fileName);
    if (!url) {
      throw new NetworkError(`Cannot resolve extension asset URL for ${fileName}.`);
    }
    const res = await fetch(url);
    if (!res.ok) {
      throw new NetworkError(`Failed to load ${fileName} (HTTP ${res.status}).`, url, res.status);
    }
    return (await res.json()) as T;
  }

  private async seedDefaultDataOnInstall(): Promise<void> {
    try {
      const stored = await this.storage.get<{
        shortcodes?: Record<string, unknown>;
        mappings?: Record<string, string>;
        drinks?: string[];
        endings?: string[];
        exclusions?: string[];
        wtr_exclusions?: string[];
        ocd_exclusions?: string[];
        exclusions_migrated_v1?: boolean;
        extension_version?: string;
      }>([
        'shortcodes',
        'mappings',
        'drinks',
        'endings',
        'exclusions',
        'wtr_exclusions',
        'ocd_exclusions',
        'exclusions_migrated_v1',
        'extension_version',
      ]);

      const isNewVersion = stored.extension_version !== APP_VERSION;
      const tasks: Promise<void>[] = [];

      if (!stored.shortcodes || isNewVersion) {
        tasks.push(
          this.fetchBundledJson<Record<string, unknown>>('shortcodes.json').then((defaults) =>
            this.storage.set({
              shortcodes: mergeDefaultsPreservingUser(defaults, stored.shortcodes),
              extension_version: APP_VERSION,
            })
          )
        );
      }

      if (!stored.mappings || isNewVersion) {
        tasks.push(
          this.fetchBundledJson<Record<string, string>>('mappings.json').then((defaults) =>
            this.storage.set({
              mappings: mergeDefaultsPreservingUser(defaults, stored.mappings),
            })
          )
        );
      }

      if (!Array.isArray(stored.drinks)) {
        tasks.push(
          this.fetchBundledJson<string[]>('drinks.json').then((defaults) =>
            this.storage.set({ drinks: defaults })
          )
        );
      }

      if (!Array.isArray(stored.endings)) {
        tasks.push(
          this.fetchBundledJson<string[]>('endings.json').then((defaults) =>
            this.storage.set({ endings: defaults })
          )
        );
      }

      if (!stored.exclusions_migrated_v1 || !Array.isArray(stored.exclusions)) {
        tasks.push(
          this.fetchBundledJson<string[]>('exclusions.json').then(async (defaults) => {
            const hasAnyStoredList =
              Array.isArray(stored.exclusions) ||
              Array.isArray(stored.wtr_exclusions) ||
              Array.isArray(stored.ocd_exclusions);

            const unified = hasAnyStoredList
              ? mergeUniqueExclusions(
                  stored.exclusions,
                  stored.wtr_exclusions,
                  stored.ocd_exclusions
                )
              : mergeUniqueExclusions(defaults);

            await this.storage.set({
              exclusions: unified,
              exclusions_migrated_v1: true,
            });
            if (stored.wtr_exclusions !== undefined || stored.ocd_exclusions !== undefined) {
              await this.storage.remove(['wtr_exclusions', 'ocd_exclusions']);
            }
          })
        );
      }

      const settled = await Promise.allSettled(tasks);
      settled.forEach((result) => {
        if (result.status === 'rejected') {
          console.error('[Background] Config seed task failed:', result.reason);
        }
      });
    } catch (err) {
      console.error('[Background] Error seeding initial config:', err);
    }
  }

  public dispose(): void {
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
}

/** Composition root wiring concrete infrastructure instances for the service worker. */
function createBackgroundServices(): BackgroundServiceWorker {
  const chromeApi = getChromeApi();
  const messageBus = new ChromeMessageBus(chromeApi);
  const storage = new ChromeStorageRepository(chromeApi);
  const h2Bridge = new H2ExtensionBridgeClient(chromeApi);
  return new BackgroundServiceWorker(chromeApi, messageBus, storage, h2Bridge);
}

if (getChromeApi()?.runtime) {
  createBackgroundServices().start();
}
