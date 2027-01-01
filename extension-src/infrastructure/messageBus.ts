// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Typed MessageBus wrapping chrome.runtime and chrome.tabs messaging
 * with boundary payload validation and explicit listener disposal.
 * Docs:
 * - Chrome Runtime Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
 */

import { ChromeApiLike, ChromeTab, getChromeApi } from '../shared/chromeEnv.ts';
import {
  ExtensionContextInvalidatedError,
  isContextInvalidatedMessage,
  ValidationError,
} from '../shared/errors.ts';
import {
  CloudDriveProvider,
  H2BridgeStatusSnapshot,
  H2CreateFolderResult,
  H2FileStatResult,
  H2ListFolderResult,
  H2ReadFileResult,
  H2SaveFileResult,
  isCloudDriveProvider,
} from './h2BridgeClient.ts';

export type TogglePanelAction =
  | 'toggle_sidebar'
  | 'toggle_waitrose_panel'
  | 'toggle_ocado_panel';

export type ExtensionMessage =
  | { action: TogglePanelAction }
  | { action: 'fetch_image_blob'; url: string }
  | { action: 'h2_bridge_status'; forceReconnect?: boolean }
  | {
      action: 'h2_bridge_list_folder';
      provider: CloudDriveProvider;
      basePath: string;
      baseFolderId?: string;
    }
  | { action: 'h2_bridge_create_folder'; provider: CloudDriveProvider; relativePath: string }
  | { action: 'h2_bridge_stat_file'; provider: CloudDriveProvider; relativePath: string }
  | {
      action: 'h2_bridge_read_file';
      provider: CloudDriveProvider;
      relativePath: string;
      fileId?: string;
    }
  | {
      action: 'h2_bridge_save_file';
      provider: CloudDriveProvider;
      relativePath: string;
      content: string;
      expectedRevision?: string;
      mimeType?: string;
      fileId?: string;
    }
  | {
      action: 'h2_bridge_save_binary_file';
      provider: CloudDriveProvider;
      relativePath: string;
      contentBase64: string;
      mimeType: string;
      targetMimeType?: string;
      parentFolderId?: string;
      expectedRevision?: string;
      fileId?: string;
    }
  | { action: 'h2_bridge_disconnect' }
  | { action: 'open_tab_url'; url: string }
  | { action: 'fetch_lucide_tags' }
  | { action: 'fetch_lucide_svg'; name: string };

export interface OpenTabUrlResponse {
  success: boolean;
  error?: string;
}

export interface FetchImageResponse {
  success: boolean;
  dataUrl?: string;
  contentType?: string;
  error?: string;
}

export interface FetchLucideTagsResponse {
  success: boolean;
  tags?: Record<string, string[]>;
  fetchedAt?: string;
  error?: string;
}

export interface FetchLucideSvgResponse {
  success: boolean;
  name?: string;
  innerSvg?: string;
  error?: string;
}

export interface H2BridgeStatusResponse {
  success: boolean;
  status?: H2BridgeStatusSnapshot;
  error?: string;
}

export interface H2BridgeListFolderResponse {
  success: boolean;
  result?: H2ListFolderResult;
  reasonCode?: string | null;
  error?: string;
}

export interface H2BridgeCreateFolderResponse {
  success: boolean;
  result?: H2CreateFolderResult;
  reasonCode?: string | null;
  error?: string;
}

export interface H2BridgeStatResponse {
  success: boolean;
  result?: H2FileStatResult;
  reasonCode?: string | null;
  error?: string;
}

export interface H2BridgeReadResponse {
  success: boolean;
  result?: H2ReadFileResult;
  reasonCode?: string | null;
  error?: string;
}

export interface H2BridgeSaveResponse {
  success: boolean;
  result?: H2SaveFileResult;
  reasonCode?: string | null;
  currentRevision?: string | null;
  error?: string;
}

export interface ToggleResponse {
  status: 'toggled';
}

export interface MessageBusPort {
  sendRuntimeMessage<Res = unknown>(message: ExtensionMessage): Promise<Res>;
  sendTabMessage<Res = unknown>(tabId: number, message: ExtensionMessage): Promise<Res | null>;
  queryActiveTab(): Promise<ChromeTab | null>;
  openTab(url: string): void;
  onMessage(
    handler: (
      message: ExtensionMessage,
      sender: unknown
    ) => Promise<unknown> | unknown
  ): () => void;
  dispose(): void;
}

function isExtensionMessage(raw: unknown): raw is ExtensionMessage {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  const action = obj.action;
  if (
    action === 'toggle_sidebar' ||
    action === 'toggle_waitrose_panel' ||
    action === 'toggle_ocado_panel' ||
    action === 'h2_bridge_disconnect' ||
    action === 'fetch_lucide_tags'
  ) {
    return true;
  }
  if (action === 'fetch_lucide_svg') {
    return typeof obj.name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(obj.name);
  }
  if (action === 'fetch_image_blob') {
    return typeof obj.url === 'string';
  }
  if (action === 'h2_bridge_status') {
    return obj.forceReconnect === undefined || typeof obj.forceReconnect === 'boolean';
  }
  if (action === 'h2_bridge_list_folder') {
    return (
      isCloudDriveProvider(obj.provider) &&
      typeof obj.basePath === 'string' &&
      (obj.baseFolderId === undefined || typeof obj.baseFolderId === 'string')
    );
  }
  if (action === 'h2_bridge_create_folder' || action === 'h2_bridge_stat_file') {
    return isCloudDriveProvider(obj.provider) && typeof obj.relativePath === 'string';
  }
  if (action === 'h2_bridge_read_file') {
    return (
      isCloudDriveProvider(obj.provider) &&
      typeof obj.relativePath === 'string' &&
      (obj.fileId === undefined || typeof obj.fileId === 'string')
    );
  }
  if (action === 'h2_bridge_save_file') {
    return (
      isCloudDriveProvider(obj.provider) &&
      typeof obj.relativePath === 'string' &&
      typeof obj.content === 'string' &&
      (obj.expectedRevision === undefined || typeof obj.expectedRevision === 'string') &&
      (obj.mimeType === undefined || typeof obj.mimeType === 'string') &&
      (obj.fileId === undefined || typeof obj.fileId === 'string')
    );
  }
  if (action === 'h2_bridge_save_binary_file') {
    return (
      isCloudDriveProvider(obj.provider) &&
      typeof obj.relativePath === 'string' &&
      typeof obj.contentBase64 === 'string' &&
      typeof obj.mimeType === 'string' &&
      (obj.targetMimeType === undefined || typeof obj.targetMimeType === 'string') &&
      (obj.parentFolderId === undefined || typeof obj.parentFolderId === 'string') &&
      (obj.expectedRevision === undefined || typeof obj.expectedRevision === 'string') &&
      (obj.fileId === undefined || typeof obj.fileId === 'string')
    );
  }
  if (action === 'open_tab_url') {
    return typeof obj.url === 'string' && obj.url.trim().length > 0;
  }
  return false;
}

export class ChromeMessageBus implements MessageBusPort {
  private readonly chromeApi: ChromeApiLike | null;
  private readonly registeredListeners: Array<
    (message: unknown, sender: unknown, sendResponse: (res?: unknown) => void) => boolean | void
  > = [];

  constructor(chromeApi: ChromeApiLike | null = getChromeApi()) {
    this.chromeApi = chromeApi;
  }

  public sendRuntimeMessage<Res = unknown>(message: ExtensionMessage): Promise<Res> {
    if (!isExtensionMessage(message)) {
      return Promise.reject(new ValidationError('Invalid extension message payload.', 'message'));
    }
    const runtime = this.chromeApi?.runtime;
    if (!runtime) {
      return Promise.reject(new ExtensionContextInvalidatedError());
    }

    return new Promise<Res>((resolve, reject) => {
      try {
        runtime.sendMessage<ExtensionMessage, Res>(message, (response) => {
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
          isContextInvalidatedMessage(msg)
            ? new ExtensionContextInvalidatedError(msg)
            : err
        );
      }
    });
  }

  public sendTabMessage<Res = unknown>(
    tabId: number,
    message: ExtensionMessage
  ): Promise<Res | null> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.reject(new ValidationError('tabId must be a non-negative integer.', 'tabId'));
    }
    const tabs = this.chromeApi?.tabs;
    const runtime = this.chromeApi?.runtime;
    if (!tabs) {
      return Promise.resolve(null);
    }

    return new Promise<Res | null>((resolve) => {
      tabs.sendMessage<ExtensionMessage, Res>(tabId, message, (response) => {
        if (runtime?.lastError) {
          console.warn('[MessageBus] Tab message failed:', runtime.lastError.message);
          resolve(null);
          return;
        }
        resolve(response ?? null);
      });
    });
  }

  public queryActiveTab(): Promise<ChromeTab | null> {
    const tabs = this.chromeApi?.tabs;
    if (!tabs) return Promise.resolve(null);

    return new Promise<ChromeTab | null>((resolve) => {
      tabs.query({ active: true, currentWindow: true }, (results) => {
        resolve(results && results.length > 0 ? results[0] : null);
      });
    });
  }

  public openTab(url: string): void {
    const tabs = this.chromeApi?.tabs;
    if (!tabs) return;
    tabs.create({ url });
  }

  public onMessage(
    handler: (message: ExtensionMessage, sender: unknown) => Promise<unknown> | unknown
  ): () => void {
    const runtime = this.chromeApi?.runtime;
    if (!runtime?.onMessage) {
      return () => undefined;
    }

    const listener = (
      rawMessage: unknown,
      sender: unknown,
      sendResponse: (response?: unknown) => void
    ): boolean | void => {
      const senderId =
        sender && typeof sender === 'object' && 'id' in sender
          ? (sender as { id?: unknown }).id
          : undefined;
      if (
        typeof runtime.id === 'string' &&
        runtime.id.length > 0 &&
        typeof senderId === 'string' &&
        senderId !== runtime.id
      ) {
        return undefined;
      }
      if (!isExtensionMessage(rawMessage)) return undefined;

      const outcome = handler(rawMessage, sender);
      if (outcome === undefined) return undefined;

      if (outcome instanceof Promise) {
        outcome
          .then((res) => sendResponse(res))
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            sendResponse({ success: false, error: msg });
          });
        // Returning true keeps Chrome's async response channel open until sendResponse() fires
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

  public dispose(): void {
    const runtime = this.chromeApi?.runtime;
    if (runtime?.onMessage) {
      for (const listener of this.registeredListeners) {
        runtime.onMessage.removeListener(listener);
      }
    }
    this.registeredListeners.length = 0;
  }
}
