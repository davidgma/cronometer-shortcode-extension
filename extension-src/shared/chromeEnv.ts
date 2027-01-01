// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Minimal typed declarations for Chrome MV3 extension APIs and the
 * File System Access API used across extension infrastructure classes.
 * Docs:
 * - Chrome Runtime Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
 * - Chrome Storage API: https://developer.chrome.com/docs/extensions/reference/api/storage
 */

export interface ChromeTab {
  id?: number;
  url?: string;
}

export interface ChromeMessageSender {
  id?: string;
  url?: string;
  tab?: ChromeTab;
}

export interface ChromeStorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

export interface ChromePortLike {
  name: string;
  disconnect(): void;
  postMessage(message: unknown): void;
  onMessage: {
    addListener(listener: (message: unknown) => void): void;
    removeListener(listener: (message: unknown) => void): void;
  };
  onDisconnect: {
    addListener(listener: () => void): void;
    removeListener(listener: () => void): void;
  };
}

export interface ChromeRuntimeLike {
  id?: string;
  lastError?: { message?: string };
  getURL(path: string): string;
  sendMessage<Req, Res>(message: Req, callback?: (response: Res) => void): void;
  sendMessage<Req, Res>(
    extensionId: string,
    message: Req,
    callback?: (response: Res) => void
  ): void;
  connect?(extensionId: string, connectInfo?: { name?: string }): ChromePortLike;
  onMessage: {
    addListener(
      listener: (
        message: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void
      ) => boolean | void
    ): void;
    removeListener(
      listener: (
        message: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void
      ) => boolean | void
    ): void;
  };
  onInstalled: {
    addListener(listener: (details: { reason: string; previousVersion?: string }) => void): void;
    removeListener?(listener: (details: { reason: string; previousVersion?: string }) => void): void;
  };
}

export interface ChromeStorageAreaLike {
  get(keys: string | string[] | null, callback: (items: Record<string, unknown>) => void): void;
  set(items: Record<string, unknown>, callback?: () => void): void;
  remove(keys: string | string[], callback?: () => void): void;
}

export interface ChromeApiLike {
  runtime?: ChromeRuntimeLike;
  storage?: {
    local: ChromeStorageAreaLike;
    session?: ChromeStorageAreaLike;
    onChanged: {
      addListener(
        listener: (changes: Record<string, ChromeStorageChange>, areaName: string) => void
      ): void;
      removeListener(
        listener: (changes: Record<string, ChromeStorageChange>, areaName: string) => void
      ): void;
    };
  };
  tabs?: {
    query(queryInfo: { active?: boolean; currentWindow?: boolean }, callback: (tabs: ChromeTab[]) => void): void;
    sendMessage<Req, Res>(tabId: number, message: Req, callback?: (response: Res) => void): void;
    create(createProperties: { url: string }): void;
  };
  action?: {
    onClicked: {
      addListener(listener: (tab: ChromeTab) => void): void;
      removeListener?(listener: (tab: ChromeTab) => void): void;
    };
  };
}

export interface WritableFileStreamLike {
  write(data: Blob | string | ArrayBuffer | Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export interface FileHandleLike {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<WritableFileStreamLike>;
}

export interface DirectoryHandleLike {
  name: string;
  queryPermission(descriptor: { mode: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission(descriptor: { mode: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
}

export function getChromeApi(): ChromeApiLike | null {
  const globalObj = globalThis as unknown as { chrome?: ChromeApiLike };
  return globalObj.chrome ?? null;
}

export interface DirectoryPickerOptions {
  mode?: 'read' | 'readwrite';
  id?: string;
  startIn?: string;
}

export interface SaveFilePickerOptions {
  suggestedName?: string;
  excludeAcceptAllOption?: boolean;
  types?: Array<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
}

export function getShowDirectoryPicker():
  | ((options?: DirectoryPickerOptions) => Promise<DirectoryHandleLike>)
  | null {
  const win = globalThis as unknown as {
    showDirectoryPicker?: (options?: DirectoryPickerOptions) => Promise<DirectoryHandleLike>;
  };
  return typeof win.showDirectoryPicker === 'function' ? win.showDirectoryPicker.bind(win) : null;
}

export function getShowSaveFilePicker():
  | ((options?: SaveFilePickerOptions) => Promise<FileHandleLike>)
  | null {
  const win = globalThis as unknown as {
    showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileHandleLike>;
  };
  return typeof win.showSaveFilePicker === 'function' ? win.showSaveFilePicker.bind(win) : null;
}
