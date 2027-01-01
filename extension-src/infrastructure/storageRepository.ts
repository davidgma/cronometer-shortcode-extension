// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP wrapper over chrome.storage.local providing typed reads/writes,
 * live cross-tab change subscriptions, and one-time single-source exclusions migration.
 */

import { ChromeApiLike, ChromeStorageChange, getChromeApi } from '../shared/chromeEnv.ts';
import {
  ExtensionContextInvalidatedError,
  isContextInvalidatedMessage,
  StorageError,
} from '../shared/errors.ts';
import { DEFAULT_EXCLUSIONS, mergeUniqueExclusions } from '../shared/exclusions.ts';

export interface StorageRepositoryPort {
  get<T extends Record<string, unknown>>(keys: string[]): Promise<Partial<T>>;
  set(values: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
  loadOrMigrateExclusions(fallbackDefaults?: readonly string[]): Promise<string[]>;
  saveExclusions(exclusions: readonly string[]): Promise<string[]>;
  onChange(listener: (changes: Record<string, ChromeStorageChange>) => void): () => void;
  dispose(): void;
}

export class ChromeStorageRepository implements StorageRepositoryPort {
  private readonly chromeApi: ChromeApiLike | null;
  private readonly listeners: Array<
    (changes: Record<string, ChromeStorageChange>, areaName: string) => void
  > = [];

  constructor(chromeApi: ChromeApiLike | null = getChromeApi()) {
    this.chromeApi = chromeApi;
  }

  public get<T extends Record<string, unknown>>(keys: string[]): Promise<Partial<T>> {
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
              isContextInvalidatedMessage(errMsg)
                ? new ExtensionContextInvalidatedError(errMsg)
                : new StorageError(errMsg, 'get')
            );
            return;
          }
          resolve((result ?? {}) as Partial<T>);
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reject(
          isContextInvalidatedMessage(msg)
            ? new ExtensionContextInvalidatedError(msg)
            : new StorageError(msg, 'get', err)
        );
      }
    });
  }

  public set(values: Record<string, unknown>): Promise<void> {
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
              isContextInvalidatedMessage(errMsg)
                ? new ExtensionContextInvalidatedError(errMsg)
                : new StorageError(errMsg, 'set')
            );
            return;
          }
          resolve();
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reject(
          isContextInvalidatedMessage(msg)
            ? new ExtensionContextInvalidatedError(msg)
            : new StorageError(msg, 'set', err)
        );
      }
    });
  }

  public remove(keys: string[]): Promise<void> {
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
              isContextInvalidatedMessage(errMsg)
                ? new ExtensionContextInvalidatedError(errMsg)
                : new StorageError(errMsg, 'remove')
            );
            return;
          }
          resolve();
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reject(
          isContextInvalidatedMessage(msg)
            ? new ExtensionContextInvalidatedError(msg)
            : new StorageError(msg, 'remove', err)
        );
      }
    });
  }

  /**
   * Loads the unified 'exclusions' list, migrating any legacy per-site keys
   * ('wtr_exclusions', 'ocd_exclusions') once and removing them afterward.
   */
  public async loadOrMigrateExclusions(
    fallbackDefaults: readonly string[] = DEFAULT_EXCLUSIONS
  ): Promise<string[]> {
    const raw = await this.get<{
      exclusions?: unknown;
      wtr_exclusions?: unknown;
      ocd_exclusions?: unknown;
      exclusions_migrated_v1?: boolean;
    }>(['exclusions', 'wtr_exclusions', 'ocd_exclusions', 'exclusions_migrated_v1']);

    const hasAnyStoredList =
      Array.isArray(raw.exclusions) ||
      Array.isArray(raw.wtr_exclusions) ||
      Array.isArray(raw.ocd_exclusions);

    if (!raw.exclusions_migrated_v1 && hasAnyStoredList) {
      const merged = mergeUniqueExclusions(
        raw.exclusions,
        raw.wtr_exclusions,
        raw.ocd_exclusions
      );
      await this.set({ exclusions: merged, exclusions_migrated_v1: true });
      if (raw.wtr_exclusions !== undefined || raw.ocd_exclusions !== undefined) {
        await this.remove(['wtr_exclusions', 'ocd_exclusions']);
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

  public async saveExclusions(exclusions: readonly string[]): Promise<string[]> {
    const cleaned = mergeUniqueExclusions(exclusions);
    await this.set({ exclusions: cleaned, exclusions_migrated_v1: true });
    return cleaned;
  }

  public onChange(listener: (changes: Record<string, ChromeStorageChange>) => void): () => void {
    const onChanged = this.chromeApi?.storage?.onChanged;
    if (!onChanged) return () => undefined;

    const wrapped = (changes: Record<string, ChromeStorageChange>, areaName: string): void => {
      if (areaName === 'local') {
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

  public dispose(): void {
    const onChanged = this.chromeApi?.storage?.onChanged;
    if (onChanged) {
      for (const listener of this.listeners) {
        onChanged.removeListener(listener);
      }
    }
    this.listeners.length = 0;
  }
}
