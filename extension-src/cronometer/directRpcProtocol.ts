// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer GWT-RPC v7 protocol helpers for parsing live session
 * tokens/hashes from CronometerService requests, matching food search results
 * and units, bit-packing diary group/order indices, and building updateDiary payloads.
 */

import { ValidationError } from '../shared/errors.ts';

export const CRONOMETER_MODULE_BASE = 'https://cronometer.com/cronometer/';
export const CRONOMETER_RPC_SERVICE = 'com.cronometer.shared.rpc.CronometerService';
export const DEFAULT_GWT_STRONG_NAME = 'C52D2FBC7F9F1326C3AAC17D1EC705B5';
export const DEFAULT_ADD_ENTRY_CHANGE_TYPE =
  'com.cronometer.shared.entries.changes.AddEntryChange/3949104564';
export const DEFAULT_SERVING_TYPE = 'com.cronometer.shared.entries.models.Serving/2895043750';
export const DEFAULT_DAY_TYPE = 'com.cronometer.shared.entries.models.Day/782579793';
export const DEFAULT_TIME_TYPE = 'com.cronometer.shared.entries.models.Time/1552252503';
export const DEFAULT_SHORT_TYPE = 'java.lang.Short/551743396';

export interface RpcSessionContext {
  userId?: number;
  authToken?: string;
  gwtStrongName?: string;
  gwtPermutation?: string;
  moduleBase?: string;
  addEntryChangeType?: string;
  servingType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
  lastGroup?: number;
  lastOrder?: number;
}

export interface FoodSearchHit {
  id: number;
  name: string;
  displayString?: string;
  source?: string;
  translationId?: number;
  foodTranslationId?: number;
  synonymId?: number;
  measureId?: number;
  measureDisplayName?: string;
  retired?: boolean;
  recipeOrMeal?: boolean;
  recipe?: boolean;
  meal?: boolean;
}

export interface FoodMeasure {
  id: number;
  name: string;
  value?: number;
  amount?: number;
  hidden?: boolean;
}

export interface GetDayInfoParams {
  authToken: string;
  userId: number;
  day: number;
  month: number;
  year: number;
  moduleBase?: string;
  gwtStrongName?: string;
  dayType?: string;
}

export interface UpdateDiaryEntryParams {
  authToken: string;
  userId: number;
  foodId: number;
  measureId: number;
  quantity: number;
  day: number;
  month: number;
  year: number;
  hour: number;
  minute: number;
  second: number;
  group: number;
  order: number;
  translationId?: number;
  moduleBase?: string;
  gwtStrongName?: string;
  addEntryChangeType?: string;
  servingType?: string;
  dayType?: string;
  timeType?: string;
}

export interface EditServingParams {
  authToken: string;
  userId: number;
  servingId: string;
  foodId: number;
  measureId: number;
  /** Cronometer normalized base quantity (grams / base units). */
  quantity: number;
  day: number;
  month: number;
  year: number;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  group: number;
  order: number;
  translationId?: number;
  shortVal?: number | null;
  flag1?: number;
  flag2?: number;
  moduleBase?: string;
  gwtStrongName?: string;
  servingType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
}

export interface RemoveServingParams {
  authToken: string;
  userId: number;
  servingId: string;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Extracts a positive integer Cronometer synonym/translation ID from a food
 * search hit (`translationId` / `foodTranslationId` / `synonymId`), returning
 * `0` when the canonical food name applies.
 */
export function extractHitTranslationId(hit: FoodSearchHit | null | undefined): number {
  if (!hit) return 0;
  const candidates = [hit.translationId, hit.foodTranslationId, hit.synonymId];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isInteger(val) && val > 0) {
      return val;
    }
  }
  return 0;
}

const UNIT_ALIASES: Record<string, string[]> = {
  g: ['g', 'gram', 'grams'],
  gram: ['g', 'gram', 'grams'],
  grams: ['g', 'gram', 'grams'],
  oz: ['oz', 'ounce', 'ounces'],
  ounce: ['oz', 'ounce', 'ounces'],
  ounces: ['oz', 'ounce', 'ounces'],
  ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  tsp: ['tsp', 'teaspoon', 'teaspoons'],
  tbsp: ['tbsp', 'tablespoon', 'tablespoons'],
  cup: ['cup', 'cups'],
  serving: ['serving', 'servings'],
};

/** Packs diary group (high 16 bits) and item order (low 16 bits) into Cronometer's int field. */
export function packGroupOrder(group: number, order: number): number {
  const safeGroup = Math.max(0, Math.min(0xffff, Math.trunc(group)));
  const safeOrder = Math.max(0, Math.min(0xffff, Math.trunc(order)));
  return ((safeGroup << 16) | safeOrder) >>> 0;
}

/** Unpacks Cronometer's diary group/order integer into its 16-bit components. */
export function unpackGroupOrder(packed: number): { group: number; order: number } {
  const normalized = Math.trunc(packed) >>> 0;
  return {
    group: (normalized >>> 16) & 0xffff,
    order: normalized & 0xffff,
  };
}

/** Extracts a Cronometer user ID from `/api/v3/user/{userId}/...` URLs. */
export function extractUserIdFromApiUrl(url: string): number | undefined {
  const match = String(url || '').match(/\/api\/v\d+\/user\/(\d+)(?:\/|\?|$)/i);
  if (!match) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Passively extracts live session tokens, user ID, GWT strong name, class type hashes,
 * and last-used diary group/order from Cronometer's own GWT-RPC v7 request bodies.
 */
export function parseGwtRpcContextFromBody(body: string): Partial<RpcSessionContext> {
  if (typeof body !== 'string' || !body.startsWith('7|0|')) return {};

  const parts = body.split('|');
  const strCount = Number.parseInt(parts[2] ?? '', 10);
  if (!Number.isInteger(strCount) || strCount < 4 || parts.length < 3 + strCount + 5) {
    return {};
  }

  const table = parts.slice(3, 3 + strCount);
  if (table[2] !== CRONOMETER_RPC_SERVICE) {
    return {};
  }

  const result: Partial<RpcSessionContext> = {};
  if (table[0] && /^https:\/\/cronometer\.com\/cronometer\/$/i.test(table[0])) {
    result.moduleBase = table[0];
  }
  if (table[1] && /^[0-9A-Fa-f]{32}$/.test(table[1])) {
    result.gwtStrongName = table[1];
  }

  // Capture any updated GWT serialization class hashes present in the string table
  for (const entry of table) {
    if (entry.startsWith('com.cronometer.shared.entries.changes.AddEntryChange/')) {
      result.addEntryChangeType = entry;
    } else if (entry.startsWith('com.cronometer.shared.entries.models.Serving/')) {
      result.servingType = entry;
    } else if (entry.startsWith('com.cronometer.shared.entries.models.Day/')) {
      result.dayType = entry;
    } else if (entry.startsWith('com.cronometer.shared.entries.models.Time/')) {
      result.timeType = entry;
    } else if (entry.startsWith('java.lang.Short/')) {
      result.shortType = entry;
    }
  }

  // Parse the method invocation tail: 1|2|3|4|<paramCount>|<typeIdx...>|<argValues...>
  const data = parts.slice(3 + strCount);
  const paramCount = Number.parseInt(data[4] ?? '', 10);
  if (Number.isInteger(paramCount) && paramCount >= 1 && data.length >= 5 + paramCount * 2) {
    const typeIndices = data.slice(5, 5 + paramCount).map((n) => Number.parseInt(n, 10));
    const argStart = 5 + paramCount;

    const firstType = table[typeIndices[0] - 1] ?? '';
    if (firstType.startsWith('java.lang.String/')) {
      const tokenIdx = Number.parseInt(data[argStart] ?? '', 10);
      const candidateToken = table[tokenIdx - 1] ?? '';
      if (/^[0-9a-f]{24,64}$/i.test(candidateToken)) {
        result.authToken = candidateToken;
      }
    }

    if (paramCount >= 2 && table[typeIndices[1] - 1] === 'I') {
      const candidateUserId = Number.parseInt(data[argStart + 1] ?? '', 10);
      if (Number.isInteger(candidateUserId) && candidateUserId > 0) {
        result.userId = candidateUserId;
      }
    }

    // If this call is updateDiary with a Serving, capture the last group/order bitfield
    if (table[3] === 'updateDiary' && result.servingType && result.dayType) {
      const servingIdx = table.indexOf(result.servingType) + 1;
      const dayIdx = table.indexOf(result.dayType) + 1;
      const searchStart = argStart + 2;
      for (let i = searchStart; i + 8 < data.length; i++) {
        if (
          Number.parseInt(data[i], 10) === servingIdx &&
          Number.parseInt(data[i + 1], 10) === dayIdx
        ) {
          // Layout: servingIdx | dayIdx | day | month | year | 1 | 1 | 0 | packedGroupOrder
          const packed = Number.parseInt(data[i + 8] ?? '', 10);
          if (Number.isInteger(packed) && packed >= 0) {
            const unpacked = unpackGroupOrder(packed);
            result.lastGroup = unpacked.group;
            result.lastOrder = unpacked.order;
          }
          break;
        }
      }
    }
  }

  return result;
}

/** Picks the best food/recipe search hit for a query (exact name match -> prefix -> top ranked). */
export function selectBestFoodSearchResult(
  results: readonly FoodSearchHit[],
  query: string
): FoodSearchHit | null {
  if (!Array.isArray(results) || results.length === 0) return null;

  const nonRetired = results.filter((item) => !item.retired);
  const pool = nonRetired.length > 0 ? nonRetired : [...results];
  const wanted = query.trim().toLowerCase();
  if (!wanted) return pool[0] ?? null;

  const exact = pool.find(
    (item) =>
      item.name.trim().toLowerCase() === wanted ||
      (item.displayString ?? '').trim().toLowerCase() === wanted
  );
  if (exact) return exact;

  const startsWith = pool.find((item) => item.name.trim().toLowerCase().startsWith(wanted));
  if (startsWith) return startsWith;

  return pool[0] ?? null;
}

/** Matches a shortcode's unit string (e.g. "g", "tsp", "large") to the best Cronometer measure ID. */
export function selectBestMeasureId(
  measures: readonly FoodMeasure[],
  desiredUnit: string,
  defaultMeasureId?: number
): number | null {
  const visible = measures.filter((m) => !m.hidden);
  const pool = visible.length > 0 ? visible : [...measures];

  const wanted = desiredUnit.trim().toLowerCase();
  if (!wanted) {
    return defaultMeasureId ?? pool[0]?.id ?? null;
  }

  const aliasCandidates = UNIT_ALIASES[wanted] ?? [wanted];

  // 1. Exact case-insensitive match (prevents "g" matching "tbsp, ground")
  for (const candidate of aliasCandidates) {
    const exact = pool.find((m) => m.name.trim().toLowerCase() === candidate);
    if (exact) return exact.id;
  }

  // 2. Prefix or comma/space-delimited token match (e.g. "tsp" -> "tsp, ground")
  for (const candidate of aliasCandidates) {
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryRegex = new RegExp(`(^|[\\s,(])${escaped}([\\s,)]|$)`, 'i');
    const boundaryMatch = pool.find((m) => boundaryRegex.test(m.name));
    if (boundaryMatch) return boundaryMatch.id;
  }

  // 3. Substring fallback
  const substringMatch = pool.find((m) => m.name.toLowerCase().includes(wanted));
  if (substringMatch) return substringMatch.id;

  return defaultMeasureId ?? pool[0]?.id ?? null;
}

/**
 * Builds a valid GWT-RPC v7 `updateDiary` payload for a single food or recipe `Serving`.
 * Validates all numeric and token boundaries to prevent malformed RPC requests.
 */
export function buildUpdateDiaryPayload(params: UpdateDiaryEntryParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  if (!Number.isInteger(params.foodId) || params.foodId <= 0) {
    throw new ValidationError('Invalid Cronometer foodId.', 'foodId');
  }
  if (!Number.isInteger(params.measureId) || params.measureId <= 0) {
    throw new ValidationError('Invalid Cronometer measureId.', 'measureId');
  }
  if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
    throw new ValidationError('Quantity must be a positive finite number.', 'quantity');
  }
  if (
    !Number.isInteger(params.day) ||
    params.day < 1 ||
    params.day > 31 ||
    !Number.isInteger(params.month) ||
    params.month < 1 ||
    params.month > 12 ||
    !Number.isInteger(params.year) ||
    params.year < 2000
  ) {
    throw new ValidationError('Invalid Cronometer diary date.', 'date');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const addEntryChangeType = params.addEntryChangeType || DEFAULT_ADD_ENTRY_CHANGE_TYPE;
  const servingType = params.servingType || DEFAULT_SERVING_TYPE;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;
  const timeType = params.timeType || DEFAULT_TIME_TYPE;

  const packedGroupOrder = packGroupOrder(params.group, params.order);
  const safeHour = Math.max(0, Math.min(23, Math.trunc(params.hour)));
  const safeMinute = Math.max(0, Math.min(59, Math.trunc(params.minute)));
  const safeSecond = Math.max(0, Math.min(59, Math.trunc(params.second)));
  const safeTranslationId =
    typeof params.translationId === 'number' &&
    Number.isInteger(params.translationId) &&
    params.translationId > 0
      ? params.translationId
      : 0;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'updateDiary',
    'java.lang.String/2004016611',
    'I',
    'java.util.List',
    params.authToken,
    'java.util.Collections$SingletonList/1586180994',
    addEntryChangeType,
    servingType,
    dayType,
    timeType,
  ];

  const dataTail = [
    1,
    2,
    3,
    4,
    3,
    5,
    6,
    7,
    8,
    params.userId,
    9,
    10,
    1,
    1,
    11,
    12,
    params.day,
    params.month,
    params.year,
    1,
    1,
    0,
    packedGroupOrder,
    13,
    safeHour,
    safeMinute,
    safeSecond,
    0,
    params.quantity,
    params.foodId,
    'A',
    params.measureId,
    safeTranslationId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Builds a valid GWT-RPC v7 `getDayInfo` payload to fetch a day's exact Serving
 * records (foodId, measureId, normalized base quantity) on demand when Cronometer
 * serves a day from GWT's in-memory cache without issuing a network request.
 */
export function buildGetDayInfoPayload(params: GetDayInfoParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  if (
    !Number.isInteger(params.day) ||
    params.day < 1 ||
    params.day > 31 ||
    !Number.isInteger(params.month) ||
    params.month < 1 ||
    params.month > 12 ||
    !Number.isInteger(params.year) ||
    params.year < 2000 ||
    params.year > 2199
  ) {
    throw new ValidationError('Invalid Cronometer diary date.', 'date');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'getDayInfo',
    'java.lang.String/2004016611',
    dayType,
    'I',
    params.authToken,
  ];

  const dataTail = [
    1,
    2,
    3,
    4,
    3,
    5,
    6,
    7,
    8,
    6,
    params.day,
    params.month,
    params.year,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Builds a valid GWT-RPC v7 `editServing` payload matching Cronometer's
 * `CronometerService.editServing(String authToken, Serving serving, int userId)` wire contract.
 */
export function buildEditServingPayload(params: EditServingParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const cleanServingId = String(params.servingId ?? '').trim();
  if (!cleanServingId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanServingId)) {
    throw new ValidationError('Invalid or missing Cronometer servingId.', 'servingId');
  }
  if (!Number.isInteger(params.foodId) || params.foodId <= 0) {
    throw new ValidationError('Invalid Cronometer foodId.', 'foodId');
  }
  if (!Number.isInteger(params.measureId) || params.measureId <= 0) {
    throw new ValidationError('Invalid Cronometer measureId.', 'measureId');
  }
  if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
    throw new ValidationError('Quantity must be a positive finite number.', 'quantity');
  }
  if (
    !Number.isInteger(params.day) ||
    params.day < 1 ||
    params.day > 31 ||
    !Number.isInteger(params.month) ||
    params.month < 1 ||
    params.month > 12 ||
    !Number.isInteger(params.year) ||
    params.year < 2000 ||
    params.year > 2199
  ) {
    throw new ValidationError('Invalid Cronometer diary date.', 'date');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const servingType = params.servingType || DEFAULT_SERVING_TYPE;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;
  const shortType = params.shortType || DEFAULT_SHORT_TYPE;
  const timeType = params.timeType || DEFAULT_TIME_TYPE;

  const hasShort = typeof params.shortVal === 'number' && Number.isInteger(params.shortVal);
  const hasTime =
    typeof params.hour === 'number' &&
    Number.isInteger(params.hour) &&
    typeof params.minute === 'number' &&
    Number.isInteger(params.minute);

  const stringTable: string[] = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'editServing',
    'java.lang.String/2004016611',
    servingType,
    'I',
    params.authToken,
    dayType,
  ];

  let shortTypeIdx = 0;
  if (hasShort) {
    stringTable.push(shortType);
    shortTypeIdx = stringTable.length;
  }

  let timeTypeIdx = 0;
  if (hasTime) {
    stringTable.push(timeType);
    timeTypeIdx = stringTable.length;
  }

  const packedGroupOrder = packGroupOrder(params.group, params.order);
  const safeFlag1 =
    typeof params.flag1 === 'number' && Number.isInteger(params.flag1) && params.flag1 >= 0
      ? params.flag1
      : 1;
  const safeFlag2 =
    typeof params.flag2 === 'number' && Number.isInteger(params.flag2) && params.flag2 >= 0
      ? params.flag2
      : 1;
  const safeTranslationId =
    typeof params.translationId === 'number' &&
    Number.isInteger(params.translationId) &&
    params.translationId > 0
      ? params.translationId
      : 0;

  const dataTail: Array<number | string> = [
    1,
    2,
    3,
    4,
    3,
    5,
    6,
    7,
    8,
    6,
    9,
    params.day,
    params.month,
    params.year,
    safeFlag1,
    safeFlag2,
  ];

  if (hasShort) {
    dataTail.push(shortTypeIdx, params.shortVal as number);
  } else {
    dataTail.push(0);
  }

  dataTail.push(packedGroupOrder);

  if (hasTime) {
    const safeHour = Math.max(0, Math.min(23, Math.trunc(params.hour as number)));
    const safeMinute = Math.max(0, Math.min(59, Math.trunc(params.minute as number)));
    const safeSecond = Math.max(0, Math.min(59, Math.trunc(params.second ?? 0)));
    dataTail.push(timeTypeIdx, safeHour, safeMinute, safeSecond);
  } else {
    dataTail.push(0);
  }

  dataTail.push(
    params.userId,
    params.quantity,
    params.foodId,
    cleanServingId,
    params.measureId,
    safeTranslationId,
    params.userId
  );

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Builds a valid GWT-RPC v7 `removeServing` payload matching Cronometer's
 * `CronometerService.removeServing(String authToken, long servingId, int userId)` wire contract.
 */
export function buildRemoveServingPayload(params: RemoveServingParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const cleanServingId = String(params.servingId ?? '').trim();
  if (!cleanServingId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanServingId)) {
    throw new ValidationError('Invalid or missing Cronometer servingId.', 'servingId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'removeServing',
    'java.lang.String/2004016611',
    'J',
    'I',
    params.authToken,
  ];

  const dataTail: Array<number | string> = [
    1,
    2,
    3,
    4,
    3,
    5,
    6,
    7,
    8,
    cleanServingId,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/** Parses YYYYMMDD (from diaryExporter) into numeric day/month/year parts. */
export function parseYyyyMmDdParts(
  dateStr: string,
  fallbackDate: Date = new Date()
): { day: number; month: number; year: number } {
  const match = String(dateStr || '').match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) {
    const year = Number.parseInt(match[1], 10);
    const month = Number.parseInt(match[2], 10);
    const day = Number.parseInt(match[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { day, month, year };
    }
  }
  return {
    day: fallbackDate.getDate(),
    month: fallbackDate.getMonth() + 1,
    year: fallbackDate.getFullYear(),
  };
}
