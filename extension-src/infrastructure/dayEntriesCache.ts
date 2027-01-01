// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Persistent IndexedDB cache for historical Cronometer `getDayInfo`
 * parsed day entries (`servings`, `exercises`, `biometrics`, `notes`) so multi-day
 * Trends queries avoid re-fetching immutable past days while always refreshing
 * today and the most recent 2 days unless explicitly reused in-session.
 * Docs:
 * - IndexedDB API: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
 * - IDBObjectStore: https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore
 */

import {
  CalendarDate,
  diffDaysUtc,
  fromLocalJsDate,
  parseIsoDateKey,
  toIsoDateKey,
} from '../cronometer/calendarPanel.ts';
import { ParsedDayInfoResponse } from '../cronometer/nutrientEngine.ts';
import { StorageError } from '../shared/errors.ts';

export const DAY_CACHE_FRESH_WINDOW_DAYS = 2;

export interface CachedDayEntriesRecord {
  isoDate: string;
  entries: ParsedDayInfoResponse;
  cachedAt: number;
}

export interface DayEntriesCachePort {
  getMany(isoDates: readonly string[]): Promise<Map<string, CachedDayEntriesRecord>>;
  putMany(records: readonly CachedDayEntriesRecord[]): Promise<void>;
  getAllCompletedIsoDates?(): Promise<string[]>;
  updateDayComplete?(isoDate: string, isComplete: boolean): Promise<void>;
  delete(isoDate: string): Promise<void>;
  count(): Promise<number>;
  clear(): Promise<void>;
  dispose(): void;
}

const DB_NAME = 'CronometerDayEntriesCacheDB';
const DB_VERSION = 1;
const STORE_NAME = 'days';

/**
 * Returns true when `isoDate` is strictly older than `DAY_CACHE_FRESH_WINDOW_DAYS`
 * (2 days) prior to `today`. Today, yesterday, and 2 days ago are always considered
 * mutable and fetched fresh from Cronometer.
 */
export function isDayCacheEligible(
  isoDate: string,
  today: CalendarDate = fromLocalJsDate(new Date())
): boolean {
  const parsed = parseIsoDateKey(isoDate);
  if (!parsed) return false;
  // diffDaysUtc(a, b) = (b - a) in whole UTC days; positive when `parsed` is before `today`
  const daysAgo = diffDaysUtc(parsed, today);
  return daysAgo > DAY_CACHE_FRESH_WINDOW_DAYS;
}

function isValidCachedDayRecord(value: unknown): value is CachedDayEntriesRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  if (typeof rec.isoDate !== 'string' || !parseIsoDateKey(rec.isoDate)) return false;
  if (typeof rec.cachedAt !== 'number' || !Number.isFinite(rec.cachedAt)) return false;
  const entries = rec.entries as Record<string, unknown> | undefined;
  if (!entries || typeof entries !== 'object') return false;
  return (
    Array.isArray(entries.servings) &&
    Array.isArray(entries.exercises) &&
    Array.isArray(entries.biometrics) &&
    Array.isArray(entries.notes)
  );
}

/**
 * IndexedDB-backed cache with a hot in-memory mirror. Falls back gracefully to
 * memory-only operation when `indexedDB` is unavailable (e.g. Node unit tests).
 */
export class IndexedDbDayEntriesCache implements DayEntriesCachePort {
  private readonly memory = new Map<string, CachedDayEntriesRecord>();
  private dbPromise: Promise<IDBDatabase> | null = null;
  private openDbInstance: IDBDatabase | null = null;
  private disposed = false;

  private get hasIndexedDb(): boolean {
    return !this.disposed && typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.disposed) {
      return Promise.reject(new StorageError('Day entries cache has been disposed.'));
    }
    if (this.openDbInstance) return Promise.resolve(this.openDbInstance);
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'isoDate' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          if (this.disposed) {
            db.close();
            this.dbPromise = null;
            reject(new StorageError('Day entries cache has been disposed.'));
            return;
          }
          db.onversionchange = () => {
            db.close();
            if (this.openDbInstance === db) {
              this.openDbInstance = null;
              this.dbPromise = null;
            }
          };
          this.openDbInstance = db;
          resolve(db);
        };
        req.onerror = () => {
          this.dbPromise = null;
          reject(new StorageError(req.error?.message || 'Failed to open day entries cache DB.'));
        };
      } catch (err) {
        this.dbPromise = null;
        reject(
          new StorageError(
            err instanceof Error ? err.message : 'Failed to open day entries cache DB.'
          )
        );
      }
    });

    return this.dbPromise;
  }

  public async getMany(isoDates: readonly string[]): Promise<Map<string, CachedDayEntriesRecord>> {
    const result = new Map<string, CachedDayEntriesRecord>();
    const uniqueDates = Array.from(
      new Set(isoDates.filter((d) => typeof d === 'string' && parseIsoDateKey(d) !== null))
    );
    if (uniqueDates.length === 0) return result;

    const missingForIdb: string[] = [];
    for (const isoDate of uniqueDates) {
      const mem = this.memory.get(isoDate);
      if (mem) {
        result.set(isoDate, mem);
      } else {
        missingForIdb.push(isoDate);
      }
    }

    if (missingForIdb.length === 0 || !this.hasIndexedDb) {
      return result;
    }

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);

        for (const isoDate of missingForIdb) {
          const req = store.get(isoDate);
          req.onsuccess = () => {
            const val = req.result as unknown;
            if (isValidCachedDayRecord(val)) {
              this.memory.set(isoDate, val);
              result.set(isoDate, val);
            }
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Day entries cache read failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Day entries cache read aborted.'));
      });
    } catch {
      // Fall back to in-memory hits if IndexedDB is blocked in a restricted context
    }

    return result;
  }

  public async putMany(records: readonly CachedDayEntriesRecord[]): Promise<void> {
    if (this.disposed) return;
    const valid = records.filter((rec) => isValidCachedDayRecord(rec));
    if (valid.length === 0) return;

    for (const rec of valid) {
      const normalizedIso = toIsoDateKey(parseIsoDateKey(rec.isoDate)!);
      this.memory.set(normalizedIso, { ...rec, isoDate: normalizedIso });
    }

    if (!this.hasIndexedDb) return;

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const rec of valid) {
          const normalizedIso = toIsoDateKey(parseIsoDateKey(rec.isoDate)!);
          store.put({ ...rec, isoDate: normalizedIso });
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Day entries cache write failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Day entries cache write aborted.'));
      });
    } catch {
      // Memory mirror already holds the entries for the current session
    }
  }

  /** Returns all cached ISO date keys whose stored `DayInfo` has `isComplete === true`. */
  public async getAllCompletedIsoDates(): Promise<string[]> {
    const completed = new Set<string>();
    for (const [iso, rec] of this.memory.entries()) {
      if (rec.entries.isComplete === true) {
        completed.add(iso);
      }
    }

    if (!this.hasIndexedDb) {
      return Array.from(completed);
    }

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? req.result : [];
          for (const raw of all) {
            if (isValidCachedDayRecord(raw)) {
              this.memory.set(raw.isoDate, raw);
              if (raw.entries.isComplete === true) {
                completed.add(raw.isoDate);
              } else {
                completed.delete(raw.isoDate);
              }
            }
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Day entries cache scan failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Day entries cache scan aborted.'));
      });
    } catch {
      // Return whatever is in the memory mirror
    }

    return Array.from(completed);
  }

  /** Updates `isComplete` on an already-cached day record (creating a minimal entry if absent). */
  public async updateDayComplete(isoDate: string, isComplete: boolean): Promise<void> {
    const parsed = parseIsoDateKey(isoDate);
    if (!parsed) return;
    const normalizedIso = toIsoDateKey(parsed);
    const existing = (await this.getMany([normalizedIso])).get(normalizedIso);
    if (existing) {
      await this.putMany([
        {
          ...existing,
          entries: {
            ...existing.entries,
            isComplete,
          },
          cachedAt: Date.now(),
        },
      ]);
      return;
    }
    await this.putMany([
      {
        isoDate: normalizedIso,
        entries: {
          date: parsed,
          isComplete,
          servings: [],
          exercises: [],
          biometrics: [],
          notes: [],
        },
        cachedAt: Date.now(),
      },
    ]);
  }

  public async delete(isoDate: string): Promise<void> {
    const parsed = parseIsoDateKey(isoDate);
    if (!parsed) return;
    const normalizedIso = toIsoDateKey(parsed);
    this.memory.delete(normalizedIso);

    if (!this.hasIndexedDb) return;

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(normalizedIso);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Day entries cache delete failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Day entries cache delete aborted.'));
      });
    } catch {
      // Ignore IndexedDB error after memory invalidation
    }
  }

  public async count(): Promise<number> {
    if (!this.hasIndexedDb) return this.memory.size;

    try {
      const db = await this.openDb();
      return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : this.memory.size);
        req.onerror = () => reject(req.error ?? new Error('Day entries cache count failed.'));
      });
    } catch {
      return this.memory.size;
    }
  }

  public async clear(): Promise<void> {
    this.memory.clear();
    if (!this.hasIndexedDb) return;

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Day entries cache clear failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Day entries cache clear aborted.'));
      });
    } catch {
      // Memory mirror already cleared
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.openDbInstance?.close();
    this.openDbInstance = null;
    this.dbPromise = null;
    this.memory.clear();
  }
}
