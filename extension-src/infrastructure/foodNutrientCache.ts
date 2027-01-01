// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP IndexedDB repository caching per-food nutrient profiles from
 * Cronometer's /api/v3/food/{foodId} endpoint so Day View nutrient cards
 * calculate totals locally in milliseconds without redundant network requests.
 * Docs:
 * - IndexedDB API: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
 * - IDBObjectStore: https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore
 */

import { StorageError } from '../shared/errors.ts';

export interface CachedFoodMeasure {
  id: number;
  name: string;
  value?: number;
  amount?: number;
  hidden?: boolean;
}

export interface CachedFoodNutrientProfile {
  foodId: number;
  name: string;
  /** Cronometer numeric nutrient ID -> amount per 100 base units. */
  nutrients: Record<number, number>;
  /** Optional Cronometer serving measures from `/api/v3/food/{foodId}` for RPC Day View display. */
  measures?: CachedFoodMeasure[];
  cachedAt: number;
}

export interface FoodNutrientCachePort {
  getMany(foodIds: readonly number[]): Promise<Map<number, CachedFoodNutrientProfile>>;
  putMany(profiles: readonly CachedFoodNutrientProfile[]): Promise<void>;
  count(): Promise<number>;
  clear(): Promise<number>;
  dispose(): void;
}

const DB_NAME = 'CronometerFoodNutrientCacheDB';
const DB_VERSION = 1;
const STORE_NAME = 'foods';

/** Validates and clones an optional measures list from a cached food profile. */
function normalizeCachedMeasures(rawMeasures: unknown): CachedFoodMeasure[] | undefined {
  if (!Array.isArray(rawMeasures)) return undefined;
  const measures: CachedFoodMeasure[] = [];
  for (const raw of rawMeasures) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const m = raw as Record<string, unknown>;
    const id = typeof m.id === 'number' ? Math.trunc(m.id) : NaN;
    const name = typeof m.name === 'string' ? m.name.trim() : '';
    if (!Number.isInteger(id) || id < 0 || !name) continue;
    const normalized: CachedFoodMeasure = { id, name };
    if (typeof m.value === 'number' && Number.isFinite(m.value)) {
      normalized.value = m.value;
    }
    if (typeof m.amount === 'number' && Number.isFinite(m.amount)) {
      normalized.amount = m.amount;
    }
    if (typeof m.hidden === 'boolean') {
      normalized.hidden = m.hidden;
    }
    measures.push(normalized);
  }
  return measures;
}

/** Validates and clones a cached food nutrient profile before returning or storing. */
function normalizeCachedProfile(raw: unknown): CachedFoodNutrientProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const foodId = typeof obj.foodId === 'number' ? Math.trunc(obj.foodId) : NaN;
  if (!Number.isInteger(foodId) || foodId <= 0) return null;
  const name = typeof obj.name === 'string' ? obj.name : '';
  const cachedAt = typeof obj.cachedAt === 'number' && Number.isFinite(obj.cachedAt)
    ? obj.cachedAt
    : Date.now();
  const rawNutrients = obj.nutrients;
  if (!rawNutrients || typeof rawNutrients !== 'object' || Array.isArray(rawNutrients)) {
    return null;
  }

  const nutrients: Record<number, number> = {};
  for (const [k, v] of Object.entries(rawNutrients as Record<string, unknown>)) {
    const id = Number(k);
    if (Number.isInteger(id) && typeof v === 'number' && Number.isFinite(v)) {
      nutrients[id] = v;
    }
  }

  const measures = normalizeCachedMeasures(obj.measures);
  return measures !== undefined
    ? { foodId, name, nutrients, measures, cachedAt }
    : { foodId, name, nutrients, cachedAt };
}

export class IndexedDbFoodNutrientCache implements FoodNutrientCachePort {
  private readonly memoryCache = new Map<number, CachedFoodNutrientProfile>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private dbInstance: IDBDatabase | null = null;
  private disposed = false;

  private async openDb(): Promise<IDBDatabase | null> {
    if (this.disposed) return null;
    if (typeof indexedDB === 'undefined') return null;
    if (this.dbInstance) return this.dbInstance;
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'foodId' });
          }
        };
        request.onsuccess = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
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
            '[FoodNutrientCache] Could not open IndexedDB; using in-memory cache:',
            (event.target as IDBOpenDBRequest).error
          );
          this.dbPromise = null;
          resolve(null);
        };
      } catch (err) {
        console.warn('[FoodNutrientCache] IndexedDB unavailable; using in-memory cache:', err);
        this.dbPromise = null;
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  public async getMany(
    foodIds: readonly number[]
  ): Promise<Map<number, CachedFoodNutrientProfile>> {
    const result = new Map<number, CachedFoodNutrientProfile>();
    const missingFromMemory: number[] = [];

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

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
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

  public async putMany(profiles: readonly CachedFoodNutrientProfile[]): Promise<void> {
    if (this.disposed || profiles.length === 0) return;

    const valid: CachedFoodNutrientProfile[] = [];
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

    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const profile of valid) {
          store.put(profile);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(new StorageError('Failed to write food nutrient profiles.', 'putMany', tx.error));
        tx.onabort = () =>
          reject(new StorageError('Food nutrient cache write aborted.', 'putMany', tx.error));
      } catch (err) {
        reject(new StorageError('Failed to persist food nutrient cache.', 'putMany', err));
      }
    }).catch((err) => {
      console.warn('[FoodNutrientCache] Persist warning:', err);
    });
  }

  public async count(): Promise<number> {
    const db = await this.openDb();
    if (!db) {
      return this.memoryCache.size;
    }

    return new Promise<number>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : this.memoryCache.size);
        req.onerror = () => resolve(this.memoryCache.size);
      } catch {
        resolve(this.memoryCache.size);
      }
    });
  }

  public async clear(): Promise<number> {
    const existingCount = await this.count();
    this.memoryCache.clear();

    const db = await this.openDb();
    if (!db) {
      return existingCount;
    }

    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const req = tx.objectStore(STORE_NAME).clear();
        req.onsuccess = () => resolve();
        req.onerror = () =>
          reject(new StorageError('Failed to clear food nutrient cache.', 'clear', req.error));
      } catch (err) {
        reject(new StorageError('Failed to clear food nutrient cache.', 'clear', err));
      }
    });

    return existingCount;
  }

  public dispose(): void {
    this.disposed = true;
    this.memoryCache.clear();
    if (this.dbInstance) {
      this.dbInstance.close();
      this.dbInstance = null;
    }
    this.dbPromise = null;
  }
}
