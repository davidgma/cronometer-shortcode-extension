// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP IndexedDB repository persisting FileSystemDirectoryHandle objects
 * across reloads and managing non-blocking File System Access permission checks.
 */

import { DirectoryHandleLike, getShowDirectoryPicker } from '../shared/chromeEnv.ts';
import { StorageError } from '../shared/errors.ts';
import { sanitizeFileName } from '../shared/validation.ts';

export interface LegacySummaryFolderRecord {
  handle: DirectoryHandleLike | null;
  path: string;
}

export interface FolderHandleStorePort {
  getHandle(key: string): Promise<DirectoryHandleLike | null>;
  saveHandle(key: string, handle: DirectoryHandleLike): Promise<void>;
  getLegacySummaryFolder(): Promise<LegacySummaryFolderRecord>;
  saveLegacySummaryFolder(handle: DirectoryHandleLike | null, customPath: string): Promise<void>;
  pickAndSaveFolder(key: string, mode?: 'read' | 'readwrite'): Promise<DirectoryHandleLike>;
  ensureWritableHandle(
    key: string,
    cachedHandle: DirectoryHandleLike | null
  ): Promise<DirectoryHandleLike>;
  writeFile(
    handle: DirectoryHandleLike,
    fileName: string,
    content: Blob | string | ArrayBuffer | Uint8Array
  ): Promise<void>;
  dispose(): void;
}

const DB_NAME = 'CronometerCompanionDB';
const DB_VERSION = 1;
const HANDLES_STORE = 'handles';
const SETTINGS_STORE = 'settings';

const LEGACY_SUMMARY_DB = 'CronometerSummaryFolderDB';
const LEGACY_SUMMARY_HANDLE_KEY = 'summary_dir';
const LEGACY_SUMMARY_PATH_KEY = 'summary_path';

export class IndexedDbFolderStore implements FolderHandleStorePort {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private dbInstance: IDBDatabase | null = null;
  private legacyDbPromise: Promise<IDBDatabase> | null = null;
  private legacyDbInstance: IDBDatabase | null = null;
  private disposed = false;

  private openDb(): Promise<IDBDatabase> {
    if (this.disposed) {
      return Promise.reject(new StorageError('Folder handle store has been disposed.', 'openDb'));
    }
    if (this.dbInstance) return Promise.resolve(this.dbInstance);
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(HANDLES_STORE)) {
            db.createObjectStore(HANDLES_STORE);
          }
          if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
            db.createObjectStore(SETTINGS_STORE);
          }
        };
        request.onsuccess = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (this.disposed) {
            db.close();
            this.dbPromise = null;
            reject(new StorageError('Folder handle store has been disposed.', 'openDb'));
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
              'Failed to open IndexedDB handle store.',
              'openDb',
              (event.target as IDBOpenDBRequest).error
            )
          );
        };
      } catch (err) {
        this.dbPromise = null;
        reject(new StorageError('Failed to open IndexedDB handle store.', 'openDb', err));
      }
    });

    return this.dbPromise;
  }

  /** Opens the original v1.3.0 CronometerSummaryFolderDB so existing saved folders stay intact. */
  private openLegacySummaryDb(): Promise<IDBDatabase> {
    if (this.disposed) {
      return Promise.reject(
        new StorageError('Folder handle store has been disposed.', 'openLegacySummaryDb')
      );
    }
    if (this.legacyDbInstance) return Promise.resolve(this.legacyDbInstance);
    if (this.legacyDbPromise) return this.legacyDbPromise;

    this.legacyDbPromise = new Promise((resolve, reject) => {
      try {
        const request = indexedDB.open(LEGACY_SUMMARY_DB, 1);
        request.onupgradeneeded = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(HANDLES_STORE)) {
            db.createObjectStore(HANDLES_STORE);
          }
        };
        request.onsuccess = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (this.disposed) {
            db.close();
            this.legacyDbPromise = null;
            reject(
              new StorageError('Folder handle store has been disposed.', 'openLegacySummaryDb')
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
          reject((event.target as IDBOpenDBRequest).error);
        };
      } catch (err) {
        this.legacyDbPromise = null;
        reject(err);
      }
    });

    return this.legacyDbPromise;
  }

  public async getHandle(key: string): Promise<DirectoryHandleLike | null> {
    try {
      const db = await this.openDb();
      return await new Promise<DirectoryHandleLike | null>((resolve) => {
        const tx = db.transaction(HANDLES_STORE, 'readonly');
        const req = tx.objectStore(HANDLES_STORE).get(key);
        req.onsuccess = () => resolve((req.result as DirectoryHandleLike | undefined) ?? null);
        req.onerror = () => resolve(null);
      });
    } catch (err) {
      console.warn(`[FolderStore] Could not read handle "${key}":`, err);
      return null;
    }
  }

  public async saveHandle(key: string, handle: DirectoryHandleLike): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLES_STORE, 'readwrite');
      const req = tx.objectStore(HANDLES_STORE).put(handle, key);
      req.onsuccess = () => resolve();
      req.onerror = () =>
        reject(new StorageError(`Failed to persist folder handle "${key}".`, 'saveHandle', req.error));
    });
  }

  public async getLegacySummaryFolder(): Promise<LegacySummaryFolderRecord> {
    try {
      const db = await this.openLegacySummaryDb();
      const [handle, path] = await Promise.all([
        new Promise<DirectoryHandleLike | null>((resolve) => {
          const tx = db.transaction(HANDLES_STORE, 'readonly');
          const req = tx.objectStore(HANDLES_STORE).get(LEGACY_SUMMARY_HANDLE_KEY);
          req.onsuccess = () => resolve((req.result as DirectoryHandleLike | undefined) ?? null);
          req.onerror = () => resolve(null);
        }),
        new Promise<string>((resolve) => {
          const tx = db.transaction(HANDLES_STORE, 'readonly');
          const req = tx.objectStore(HANDLES_STORE).get(LEGACY_SUMMARY_PATH_KEY);
          req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : '');
          req.onerror = () => resolve('');
        }),
      ]);
      return { handle, path };
    } catch {
      return { handle: null, path: '' };
    }
  }

  public async saveLegacySummaryFolder(
    handle: DirectoryHandleLike | null,
    customPath: string
  ): Promise<void> {
    try {
      const db = await this.openLegacySummaryDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(HANDLES_STORE, 'readwrite');
        const store = tx.objectStore(HANDLES_STORE);
        if (handle) store.put(handle, LEGACY_SUMMARY_HANDLE_KEY);
        if (customPath) store.put(customPath, LEGACY_SUMMARY_PATH_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[FolderStore] Could not mirror summary folder to legacy DB:', err);
    }
  }

  public async pickAndSaveFolder(
    key: string,
    mode: 'read' | 'readwrite' = 'readwrite'
  ): Promise<DirectoryHandleLike> {
    const showDirectoryPicker = getShowDirectoryPicker();
    if (!showDirectoryPicker) {
      throw new StorageError(
        'File System Access API is not supported by this browser context.',
        'pickFolder'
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
  public async ensureWritableHandle(
    key: string,
    cachedHandle: DirectoryHandleLike | null
  ): Promise<DirectoryHandleLike> {
    let handle = cachedHandle ?? (await this.getHandle(key));

    if (handle) {
      try {
        let permission = await handle.queryPermission({ mode: 'readwrite' });
        if (permission === 'prompt') {
          permission = await handle.requestPermission({ mode: 'readwrite' });
        }
        if (permission === 'granted') {
          return handle;
        }
      } catch (err) {
        console.warn(`[FolderStore] Permission check failed for "${key}":`, err);
      }
    }

    handle = await this.pickAndSaveFolder(key, 'readwrite');
    return handle;
  }

  public async writeFile(
    handle: DirectoryHandleLike,
    fileName: string,
    content: Blob | string | ArrayBuffer | Uint8Array
  ): Promise<void> {
    const safeName = sanitizeFileName(fileName, 'output.txt');
    const fileHandle = await handle.getFileHandle(safeName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(content);
    } finally {
      await writable.close();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.dbInstance?.close();
    this.dbInstance = null;
    this.dbPromise = null;
    this.legacyDbInstance?.close();
    this.legacyDbInstance = null;
    this.legacyDbPromise = null;
  }
}
