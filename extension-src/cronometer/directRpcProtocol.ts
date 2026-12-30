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
export const DEFAULT_INTEGER_TYPE = 'java.lang.Integer/3438268394';
export const DEFAULT_ARRAY_LIST_TYPE = 'java.util.ArrayList/4159755760';
export const DEFAULT_EXERCISE_TYPE = 'com.cronometer.shared.exercise.Exercise/2894167537';
export const DEFAULT_BIOMETRIC_TYPE = 'com.cronometer.shared.biometrics.Biometric/2989635787';
export const DEFAULT_NOTE_TYPE = 'com.cronometer.shared.notes.Note/252681293';
export const DEFAULT_AUTH_SCOPE_TYPE = 'com.cronometer.shared.user.AuthScope/2065601159';

export interface RpcSessionContext {
  userId?: number;
  authToken?: string;
  gwtStrongName?: string;
  gwtPermutation?: string;
  moduleBase?: string;
  addEntryChangeType?: string;
  servingType?: string;
  exerciseType?: string;
  biometricType?: string;
  noteType?: string;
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
    } else if (entry.startsWith('com.cronometer.shared.exercise.Exercise/')) {
      result.exerciseType = entry;
    } else if (entry.startsWith('com.cronometer.shared.biometrics.Biometric/')) {
      result.biometricType = entry;
    } else if (entry.startsWith('com.cronometer.shared.notes.Note/')) {
      result.noteType = entry;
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

export type UpdateOrdersEntryInput =
  | {
      kind: 'serving';
      servingId: string;
      foodId: number;
      measureId: number;
      quantity: number;
      group: number;
      order: number;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      translationId?: number;
      shortVal?: number | null;
      flag1?: number;
      flag2?: number;
    }
  | {
      kind: 'exercise';
      entryId: string;
      activityId: number;
      categoryId: number;
      extraInt: number;
      calories: number;
      field7: number;
      field8: number;
      minutes: number;
      name: string;
      group: number;
      order: number;
      source: string | null;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      weight: number;
      shortVal?: number | null;
    }
  | {
      kind: 'biometric';
      entryId: string;
      metricId: number;
      unitId: number;
      amount: number;
      group: number;
      order: number;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      meta?: string | null;
      externalId?: string | null;
      source?: string | null;
      shortVal?: number | null;
      extraIntObj?: number | null;
      field9?: number;
      field10?: number;
    }
  | {
      kind: 'note';
      entryId: string;
      metadata: string | null;
      text: string;
      group: number;
      order: number;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      shortVal?: number | null;
    };

export interface UpdateOrdersParams {
  authToken: string;
  userId: number;
  day: number;
  month: number;
  year: number;
  entries: readonly UpdateOrdersEntryInput[];
  moduleBase?: string;
  gwtStrongName?: string;
  servingType?: string;
  exerciseType?: string;
  biometricType?: string;
  noteType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
}

/** Escapes pipe and backslash characters for GWT-RPC v7 pipe-delimited string tables. */
function escapeGwtRpcString(raw: string): string {
  return String(raw).replace(/\\/g, '\\\\').replace(/\|/g, '\\!');
}

/**
 * Builds an atomic GWT-RPC v7 `updateOrders` payload matching Cronometer's
 * `CronometerService.updateOrders(String authToken, List<DiaryEntry> entries, int userId)`
 * wire contract for reordering/moving any mix of Serving, Exercise, Biometric, and Note entries.
 */
export function buildUpdateOrdersPayload(params: UpdateOrdersParams): string {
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
    params.year < 2000
  ) {
    throw new ValidationError('Invalid Cronometer diary date.', 'date');
  }
  if (!Array.isArray(params.entries) || params.entries.length === 0) {
    throw new ValidationError('updateOrders requires at least one entry.', 'entries');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const servingType = params.servingType || DEFAULT_SERVING_TYPE;
  const exerciseType = params.exerciseType || DEFAULT_EXERCISE_TYPE;
  const biometricType = params.biometricType || DEFAULT_BIOMETRIC_TYPE;
  const noteType = params.noteType || DEFAULT_NOTE_TYPE;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;
  const timeType = params.timeType || DEFAULT_TIME_TYPE;
  const shortType = params.shortType || DEFAULT_SHORT_TYPE;

  const stringTable: string[] = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'updateOrders',
    'java.lang.String/2004016611',
    'java.util.List',
    'I',
    params.authToken,
    DEFAULT_ARRAY_LIST_TYPE,
  ];
  const stringIndexMap = new Map<string, number>();
  for (let i = 0; i < stringTable.length; i++) {
    stringIndexMap.set(stringTable[i], i + 1);
  }

  const intern = (raw: string): number => {
    const escaped = escapeGwtRpcString(raw);
    const existing = stringIndexMap.get(escaped);
    if (existing !== undefined) return existing;
    stringTable.push(escaped);
    const idx = stringTable.length;
    stringIndexMap.set(escaped, idx);
    return idx;
  };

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
    9,
    params.entries.length,
  ];

  const appendTimeTokens = (
    hour: number | null | undefined,
    minute: number | null | undefined,
    second: number | null | undefined
  ): void => {
    if (typeof hour === 'number' && Number.isFinite(hour) && typeof minute === 'number' && Number.isFinite(minute)) {
      const timeIdx = intern(timeType);
      const safeHour = Math.max(0, Math.min(23, Math.trunc(hour)));
      const safeMinute = Math.max(0, Math.min(59, Math.trunc(minute)));
      const safeSecond = Math.max(0, Math.min(59, Math.trunc(second ?? 0)));
      dataTail.push(timeIdx, safeHour, safeMinute, safeSecond);
    } else {
      dataTail.push(0);
    }
  };

  for (const entry of params.entries) {
    const packedOrder = packGroupOrder(entry.group, entry.order);
    const safeShort =
      typeof entry.shortVal === 'number' && Number.isInteger(entry.shortVal) ? entry.shortVal : 0;

    if (entry.kind === 'serving') {
      const cleanId = String(entry.servingId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer servingId in updateOrders.', 'servingId');
      }
      const servingIdx = intern(servingType);
      const dayIdx = intern(dayType);
      const shortIdx = intern(shortType);
      const safeFlag1 =
        typeof entry.flag1 === 'number' && Number.isInteger(entry.flag1) && entry.flag1 >= 0
          ? entry.flag1
          : 1;
      const safeFlag2 =
        typeof entry.flag2 === 'number' && Number.isInteger(entry.flag2) && entry.flag2 >= 0
          ? entry.flag2
          : 1;
      const safeTranslationId =
        typeof entry.translationId === 'number' &&
        Number.isInteger(entry.translationId) &&
        entry.translationId > 0
          ? entry.translationId
          : 0;

      dataTail.push(
        servingIdx,
        dayIdx,
        params.day,
        params.month,
        params.year,
        safeFlag1,
        safeFlag2,
        shortIdx,
        safeShort,
        packedOrder
      );
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(
        params.userId,
        entry.quantity,
        entry.foodId,
        cleanId,
        entry.measureId,
        safeTranslationId
      );
    } else if (entry.kind === 'exercise') {
      const cleanId = String(entry.entryId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer exercise entryId in updateOrders.', 'entryId');
      }
      const exerciseIdx = intern(exerciseType);
      const dayIdx = intern(dayType);
      const nameIdx = intern(entry.name);
      const shortIdx = intern(shortType);
      const sourceIdx = entry.source !== null ? intern(entry.source) : 0;

      dataTail.push(
        exerciseIdx,
        entry.activityId,
        entry.categoryId,
        entry.extraInt,
        entry.calories,
        dayIdx,
        params.day,
        params.month,
        params.year,
        cleanId,
        entry.field7,
        entry.field8,
        entry.minutes,
        nameIdx,
        shortIdx,
        safeShort,
        packedOrder,
        sourceIdx
      );
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(params.userId, entry.weight);
    } else if (entry.kind === 'biometric') {
      const cleanId = String(entry.entryId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer biometric entryId in updateOrders.', 'entryId');
      }
      const bioIdx = intern(biometricType);
      const dayIdx = intern(dayType);
      const externalIdIdx =
        typeof entry.externalId === 'string' && entry.externalId.length > 0
          ? intern(entry.externalId)
          : 0;
      const metaIdx =
        typeof entry.meta === 'string' && entry.meta.length > 0 ? intern(entry.meta) : 0;
      const shortIdx = intern(shortType);
      const hasExtraIntObj =
        typeof entry.extraIntObj === 'number' && Number.isInteger(entry.extraIntObj);
      const intIdx = hasExtraIntObj ? intern(DEFAULT_INTEGER_TYPE) : 0;
      const sourceIdx =
        typeof entry.source === 'string' && entry.source.length > 0 ? intern(entry.source) : 0;
      const safeField9 =
        typeof entry.field9 === 'number' && Number.isFinite(entry.field9) ? entry.field9 : 0;
      const safeField10 =
        typeof entry.field10 === 'number' && Number.isFinite(entry.field10) ? entry.field10 : 0;

      dataTail.push(
        bioIdx,
        entry.amount,
        dayIdx,
        params.day,
        params.month,
        params.year,
        externalIdIdx,
        cleanId,
        metaIdx,
        entry.metricId,
        shortIdx,
        safeShort,
        packedOrder,
        safeField9,
        safeField10
      );
      if (hasExtraIntObj) {
        dataTail.push(intIdx, entry.extraIntObj as number);
      } else {
        dataTail.push(0);
      }
      dataTail.push(sourceIdx);
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(entry.unitId, params.userId);
    } else {
      const cleanId = String(entry.entryId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer note entryId in updateOrders.', 'entryId');
      }
      const noteIdx = intern(noteType);
      const dayIdx = intern(dayType);
      const metadataIdx = entry.metadata !== null ? intern(entry.metadata) : 0;
      const shortIdx = intern(shortType);
      const textIdx = intern(entry.text);

      dataTail.push(
        noteIdx,
        dayIdx,
        params.day,
        params.month,
        params.year,
        cleanId,
        metadataIdx,
        shortIdx,
        safeShort,
        packedOrder,
        textIdx
      );
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(params.userId);
    }
  }

  dataTail.push(params.userId);
  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

const GWT_BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789$_';

/**
 * Encodes a non-negative integer into GWT-RPC's standard 64-bit base-64 long
 * string representation (`A-Z`, `a-z`, `0-9`, `$`, `_`), matching Cronometer's
 * wire IDs (e.g. `43427813` -> `"Clqfl"`).
 */
export function encodeGwtBase64Long(value: number): string {
  if (!Number.isInteger(value) || value < 0 || !Number.isSafeInteger(value)) {
    throw new ValidationError('GWT base-64 long requires a non-negative safe integer.', 'noteId');
  }
  if (value === 0) return 'A';
  let remaining = BigInt(value);
  let out = '';
  while (remaining > 0n) {
    const digit = Number(remaining & 63n);
    out = GWT_BASE64_ALPHABET[digit] + out;
    remaining >>= 6n;
  }
  return out;
}

/**
 * Decodes a GWT-RPC base-64 long ID (e.g. `"Clqfl"` -> `43427813`) back into a
 * non-negative JavaScript safe integer for REST/multipart endpoints like `/photoupload`.
 */
export function decodeGwtBase64Long(encoded: string): number {
  const clean = String(encoded ?? '').trim();
  if (!clean || clean.length > 11) {
    throw new ValidationError('Invalid GWT base-64 long identifier.', 'entryId');
  }
  let acc = 0n;
  for (let i = 0; i < clean.length; i++) {
    const idx = GWT_BASE64_ALPHABET.indexOf(clean[i]);
    if (idx < 0) {
      throw new ValidationError(`Invalid GWT base-64 character "${clean[i]}".`, 'entryId');
    }
    acc = (acc << 6n) | BigInt(idx);
  }
  const num = Number(acc);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new ValidationError('Decoded GWT base-64 long exceeds safe integer bounds.', 'entryId');
  }
  return num;
}

export interface GenerateAuthTokenParams {
  authToken: string;
  userId: number;
  expirySeconds?: number;
  scopeOrdinal?: number;
  moduleBase?: string;
  gwtStrongName?: string;
  authScopeType?: string;
}

/**
 * Builds a GWT-RPC v7 `generateAuthorizationToken` payload used by Cronometer to
 * mint a short-lived 32-character hex `nonce` before posting to `/photoupload`.
 */
export function buildGenerateAuthTokenPayload(params: GenerateAuthTokenParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const authScopeType = params.authScopeType || DEFAULT_AUTH_SCOPE_TYPE;
  const expirySeconds =
    typeof params.expirySeconds === 'number' &&
    Number.isInteger(params.expirySeconds) &&
    params.expirySeconds > 0
      ? params.expirySeconds
      : 500;
  const scopeOrdinal =
    typeof params.scopeOrdinal === 'number' &&
    Number.isInteger(params.scopeOrdinal) &&
    params.scopeOrdinal >= 0
      ? params.scopeOrdinal
      : 5;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'generateAuthorizationToken',
    'java.lang.String/2004016611',
    'I',
    authScopeType,
    params.authToken,
  ];

  const dataTail: Array<number | string> = [
    1,
    2,
    3,
    4,
    4,
    5,
    6,
    6,
    7,
    8,
    params.userId,
    expirySeconds,
    7,
    scopeOrdinal,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/** Extracts the 32-char hex nonce from a `//OK[1,["<nonce>"],0,7]` GWT-RPC response. */
export function parseGenerateAuthTokenResponse(responseText: string): string | null {
  if (typeof responseText !== 'string' || !responseText.startsWith('//OK')) return null;
  const match = responseText.match(/\["([0-9a-f]{16,128})"\]/i);
  return match ? match[1] : null;
}

export interface RemoveNoteParams {
  authToken: string;
  userId: number;
  noteEntryId: string;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `removeNote` payload matching Cronometer's
 * `CronometerService.removeNote(String authToken, long noteId, int userId)` wire contract.
 */
export function buildRemoveNotePayload(params: RemoveNoteParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const cleanNoteId = String(params.noteEntryId ?? '').trim();
  if (!cleanNoteId || !/^[A-Za-z0-9_$+-]{1,32}$/.test(cleanNoteId)) {
    throw new ValidationError('Invalid or missing Cronometer noteId.', 'noteEntryId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'removeNote',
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
    cleanNoteId,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

export interface SaveNoteFormFieldsParams {
  nonce: string;
  /** Numeric decimal noteId (`0` for Add Note, positive integer for Edit Note). */
  noteId: number;
  dayIso: string;
  group: number;
  order: number;
  noteText: string;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  deleteExistingPhoto?: boolean;
}

/**
 * Builds the exact multipart form fields expected by `POST https://cronometer.com/photoupload`
 * for adding (`noteId=0`) or editing (`noteId>0`) a diary note while preserving attached photos.
 */
export function buildSaveNoteFormFields(params: SaveNoteFormFieldsParams): Record<string, string> {
  const cleanNonce = String(params.nonce ?? '').trim();
  if (!/^[0-9a-f]{16,128}$/i.test(cleanNonce)) {
    throw new ValidationError('Invalid or missing /photoupload authorization nonce.', 'nonce');
  }
  if (!Number.isInteger(params.noteId) || params.noteId < 0) {
    throw new ValidationError('noteId must be 0 (new note) or a positive integer.', 'noteId');
  }
  const cleanDay = String(params.dayIso ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDay)) {
    throw new ValidationError('Note day must follow YYYY-MM-DD format.', 'dayIso');
  }
  const cleanText = String(params.noteText ?? '').trim();
  if (!cleanText) {
    throw new ValidationError('Note text cannot be empty.', 'noteText');
  }

  let timeField = '';
  if (
    typeof params.hour === 'number' &&
    Number.isFinite(params.hour) &&
    typeof params.minute === 'number' &&
    Number.isFinite(params.minute)
  ) {
    const pad2 = (n: number): string => String(n).padStart(2, '0');
    const hh = Math.max(0, Math.min(23, Math.trunc(params.hour)));
    const mm = Math.max(0, Math.min(59, Math.trunc(params.minute)));
    const ss = Math.max(0, Math.min(59, Math.trunc(params.second ?? 0)));
    timeField = `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
  }

  return {
    nonce: cleanNonce,
    action: 'diaryImage',
    noteId: String(params.noteId),
    day: cleanDay,
    order: String(packGroupOrder(params.group, params.order)),
    noteText: cleanText,
    deleteExistingPhoto: params.deleteExistingPhoto ? 'true' : 'false',
    time: timeField,
    source: 'web',
  };
}

export interface ParsedPhotoUploadNoteResponse {
  noteId: number;
  entryId: string;
  text: string;
  time: string;
  seconds: number;
  day: string;
  group: number;
  order: number;
  userId: number;
}

/** Decodes standard named and numeric HTML character entities in a single pass. */
function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(quot|apos|amp|lt|gt|#x[0-9a-fA-F]+|#\d+);/g,
    (match, entity: string) => {
      switch (entity) {
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        default: {
          const codePoint =
            entity.startsWith('#x') || entity.startsWith('#X')
              ? Number.parseInt(entity.slice(2), 16)
              : Number.parseInt(entity.slice(1), 10);
          if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
            return String.fromCodePoint(codePoint);
          }
          return match;
        }
      }
    }
  );
}

/**
 * Parses the JSON response returned by `POST https://cronometer.com/photoupload`,
 * tolerating both HTML `<pre>` wrappers and HTML-entity-escaped JSON (`&quot;`)
 * returned for legacy GWT hidden-iframe form targets.
 */
export function parsePhotoUploadNoteResponse(
  rawText: string
): ParsedPhotoUploadNoteResponse | null {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  let candidate = rawText.trim();
  const preMatch = candidate.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
  if (preMatch) {
    candidate = preMatch[1].trim();
  }

  const parseJsonObject = (input: string): Record<string, unknown> | null => {
    const firstBrace = input.indexOf('{');
    const lastBrace = input.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace <= firstBrace) return null;
    try {
      const parsed = JSON.parse(input.slice(firstBrace, lastBrace + 1)) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  // Try raw JSON first so unescaped payloads stay verbatim; fall back to HTML-entity decoding.
  const obj = parseJsonObject(candidate) ?? parseJsonObject(decodeHtmlEntities(candidate));
  if (!obj) return null;

  const noteId = typeof obj.noteId === 'number' ? obj.noteId : Number(obj.noteId);
  if (!Number.isInteger(noteId) || noteId <= 0) return null;

  const packedOrder = typeof obj.order === 'number' ? obj.order : Number(obj.order ?? 0);
  const { group, order } = unpackGroupOrder(Number.isFinite(packedOrder) ? packedOrder : 0);

  const rawTime = typeof obj.time === 'string' ? obj.time.trim() : '';
  let time = '';
  let seconds = 0;
  const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (timeMatch) {
    time = `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`;
    seconds = timeMatch[3] ? Number.parseInt(timeMatch[3], 10) : 0;
  }

  return {
    noteId,
    entryId: encodeGwtBase64Long(noteId),
    text: typeof obj.text === 'string' ? obj.text : '',
    time,
    seconds: Number.isFinite(seconds) ? seconds : 0,
    day: typeof obj.day === 'string' ? obj.day : '',
    group,
    order,
    userId: typeof obj.userId === 'number' && Number.isInteger(obj.userId) ? obj.userId : 0,
  };
}

/**
 * Official Cronometer `ActivityIntensityTypeEnum` ordinal -> display label mapping,
 * verified against live `getAllActivities` and `recent-exercises` responses.
 */
export const ACTIVITY_INTENSITY_LABELS: Record<number, string> = {
  0: 'Very Light',
  1: 'Light',
  2: 'Moderate',
  3: 'Vigorous',
  4: 'Very Vigorous',
  5: 'Extreme',
  6: 'Strength endurance',
  7: 'Strength / Power',
};

/** Returns the Cronometer display label for an `ActivityIntensityTypeEnum` ordinal. */
export function getActivityIntensityLabel(ordinal: number): string {
  return ACTIVITY_INTENSITY_LABELS[ordinal] ?? `Effort ${ordinal + 1}`;
}

/** Formats Cronometer's canonical exercise display name (`"<Activity>, <Intensity>"`). */
export function formatExerciseSpecDisplayName(
  activityName: string,
  intensityLabel?: string | null
): string {
  const cleanName = String(activityName ?? '').trim();
  const cleanIntensity = String(intensityLabel ?? '').trim();
  if (!cleanName) return cleanIntensity;
  if (!cleanIntensity) return cleanName;
  const suffix = `, ${cleanIntensity}`.toLowerCase();
  if (cleanName.toLowerCase().endsWith(suffix)) {
    return cleanName;
  }
  return `${cleanName}, ${cleanIntensity}`;
}

/**
 * Computes Cronometer's exact active calories burned (positive kcal) for a MET-based
 * activity spec using body weight in pounds and duration in minutes:
 * `burnedKcal = max(0, (MET - 1.0) * (weightLbs * 0.45359237) * (minutes / 60) * 1.05)`.
 * Cronometer stores `Exercise.calories` as the negated value (`-burnedKcal`).
 */
export function computeExerciseBurnedKcal(
  met: number,
  weightLbs: number,
  minutes: number
): number {
  if (
    !Number.isFinite(met) ||
    !Number.isFinite(weightLbs) ||
    !Number.isFinite(minutes) ||
    met <= 1.0 ||
    weightLbs <= 0 ||
    minutes <= 0
  ) {
    return 0;
  }
  const weightKg = weightLbs * 0.45359237;
  const raw = (met - 1.0) * weightKg * (minutes / 60) * 1.05;
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.round(raw * 1e6) / 1e6;
}

export interface ExerciseCatalogGroup {
  id: number;
  name: string;
}

export interface ExerciseCatalogSpec {
  specId: number;
  activityId: number;
  met: number;
  intensityOrdinal: number;
  intensityLabel: string;
}

export interface ExerciseCatalogActivity {
  activityId: number;
  name: string;
  keywords: string;
  description: string;
  source: string;
  groupId: number | null;
  groupName: string;
  categoryName: string;
  specs: ExerciseCatalogSpec[];
}

export interface ExerciseCatalogData {
  groups: ExerciseCatalogGroup[];
  activities: ExerciseCatalogActivity[];
  activitiesById: Record<number, ExerciseCatalogActivity>;
}

export interface GetAllActivitiesParams {
  authToken: string;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `getAllActivities(String authToken)` payload that fetches
 * Cronometer's full exercise activity catalog (groups, categories, activities, and MET specs).
 */
export function buildGetAllActivitiesPayload(params: GetAllActivitiesParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'getAllActivities',
    'java.lang.String/2004016611',
    params.authToken,
  ];
  const dataTail = [1, 2, 3, 4, 1, 5, 6];
  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Parses Cronometer's GWT-RPC v7 `getAllActivities` response (`//OK[...]` or raw JSON array)
 * into structured groups, activities, keywords, categories, and MET-bearing intensity specs.
 */
export function parseGetAllActivitiesResponse(rawResponse: string): ExerciseCatalogData | null {
  if (typeof rawResponse !== 'string' || !rawResponse.trim()) return null;
  let jsonSlice = rawResponse.trim();
  if (jsonSlice.startsWith('//OK')) {
    jsonSlice = jsonSlice.slice(4).trim();
  }
  if (!jsonSlice.startsWith('[')) return null;

  let arr: unknown;
  try {
    arr = JSON.parse(jsonSlice);
  } catch {
    return null;
  }
  if (!Array.isArray(arr) || arr.length < 4) return null;

  const stringTable = arr[arr.length - 3];
  if (!Array.isArray(stringTable) || !stringTable.every((s) => typeof s === 'string')) {
    return null;
  }

  const data = arr.slice(0, arr.length - 3);
  let pos = data.length - 1;
  const read = (): unknown => (pos >= 0 ? data[pos--] : undefined);
  const readNum = (): number => {
    const v = read();
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const readStr = (): string => {
    const idx = read();
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 1 && idx <= stringTable.length) {
      return stringTable[idx - 1];
    }
    return '';
  };

  const refs: unknown[] = [];
  const track = <T>(obj: T): T => {
    refs.push(obj);
    return obj;
  };

  const readObject = (): unknown => {
    const tok = read();
    if (tok === 0 || tok === undefined) return null;
    if (typeof tok === 'number' && tok < 0) {
      return refs[-tok - 1] ?? null;
    }
    if (typeof tok !== 'number' || !Number.isInteger(tok) || tok < 1 || tok > stringTable.length) {
      throw new Error('Invalid GWT-RPC type token');
    }
    const type = stringTable[tok - 1];

    if (type.startsWith('com.cronometer.shared.activity.Activities/')) {
      const obj: Record<string, unknown> = track({});
      obj.groups = readObject();
      obj.activitiesById = readObject();
      obj.specsByActivityId = readObject();
      obj.categoriesById = readObject();
      obj.activitiesByCategoryId = pos >= 0 ? readObject() : null;
      obj.activitiesByGroupId = pos >= 0 ? readObject() : null;
      obj.groupsById = pos >= 0 ? readObject() : null;
      return obj;
    }
    if (type.startsWith('java.util.ArrayList/')) {
      const list: unknown[] = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        list.push(readObject());
      }
      return list;
    }
    if (type.startsWith('java.util.HashMap/')) {
      const map: Array<[unknown, unknown]> = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        const k = readObject();
        const v = readObject();
        map.push([k, v]);
      }
      return map;
    }
    if (type.startsWith('java.lang.Integer/')) {
      return track(Math.trunc(readNum()));
    }
    if (type.startsWith('com.cronometer.shared.activity.ActivityGroup/')) {
      const obj: Record<string, unknown> = track({});
      obj.id = Math.trunc(readNum());
      obj.image = readStr();
      obj.name = readStr();
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.activity.Activity/')) {
      const obj: Record<string, unknown> = track({});
      obj.calories = readNum();
      obj.description = readStr();
      obj.keywords = readStr();
      obj.id = Math.trunc(readNum());
      obj.image = readStr();
      obj.met = readNum();
      obj.name = readStr();
      obj.notes = readStr();
      obj.source = readStr();
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.activity.ActivitySpec/')) {
      const obj: Record<string, unknown> = track({});
      obj.met = readNum();
      obj.activityId = Math.trunc(readNum());
      obj.id = Math.trunc(readNum());
      obj.intensity = readObject();
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.activity.ActivityIntensity/')) {
      const obj: Record<string, unknown> = track({});
      obj.typeEnum = readObject();
      return obj;
    }
    if (
      type.startsWith(
        'com.cronometer.shared.activity.ActivityIntensity$ActivityIntensityTypeEnum/'
      )
    ) {
      return track(Math.trunc(readNum()));
    }
    if (type.startsWith('com.cronometer.shared.activity.ActivityCategory/')) {
      const obj: Record<string, unknown> = track({});
      obj.id = Math.trunc(readNum());
      obj.image = readStr();
      obj.name = readStr();
      return obj;
    }
    throw new Error(`Unsupported GWT-RPC activity type: ${type}`);
  };

  let root: Record<string, unknown> | null = null;
  try {
    const parsed = readObject();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    root = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const rawGroups = Array.isArray(root.groups) ? root.groups : [];
  const groups: ExerciseCatalogGroup[] = [];
  const groupNameById = new Map<number, string>();
  for (const g of rawGroups) {
    if (!g || typeof g !== 'object') continue;
    const rec = g as Record<string, unknown>;
    const id = typeof rec.id === 'number' ? rec.id : 0;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (id > 0 && name) {
      groups.push({ id, name });
      groupNameById.set(id, name);
    }
  }

  const categoryNameById = new Map<number, string>();
  if (Array.isArray(root.categoriesById)) {
    for (const pair of root.categoriesById as Array<[unknown, unknown]>) {
      const cat = pair[1] as Record<string, unknown> | null;
      if (cat && typeof cat === 'object') {
        const id = typeof cat.id === 'number' ? cat.id : 0;
        const name = typeof cat.name === 'string' ? cat.name.trim() : '';
        if (id > 0 && name) categoryNameById.set(id, name);
      }
    }
  }

  const groupIdByActivityId = new Map<number, number>();
  if (Array.isArray(root.activitiesByGroupId)) {
    for (const [rawGroupId, rawList] of root.activitiesByGroupId as Array<[unknown, unknown]>) {
      if (typeof rawGroupId !== 'number' || !Array.isArray(rawList)) continue;
      for (const act of rawList) {
        if (act && typeof act === 'object') {
          const actId = (act as Record<string, unknown>).id;
          if (typeof actId === 'number' && actId > 0) {
            groupIdByActivityId.set(actId, rawGroupId);
          }
        }
      }
    }
  }

  const categoryNameByActivityId = new Map<number, string>();
  if (Array.isArray(root.activitiesByCategoryId)) {
    for (const [rawCatId, rawList] of root.activitiesByCategoryId as Array<[unknown, unknown]>) {
      if (typeof rawCatId !== 'number' || !Array.isArray(rawList)) continue;
      const catName = categoryNameById.get(rawCatId) ?? '';
      if (!catName) continue;
      for (const act of rawList) {
        if (act && typeof act === 'object') {
          const actId = (act as Record<string, unknown>).id;
          if (typeof actId === 'number' && actId > 0) {
            categoryNameByActivityId.set(actId, catName);
          }
        }
      }
    }
  }

  const specsByActId = new Map<number, ExerciseCatalogSpec[]>();
  if (Array.isArray(root.specsByActivityId)) {
    for (const [rawActId, rawSpecs] of root.specsByActivityId as Array<[unknown, unknown]>) {
      if (typeof rawActId !== 'number' || !Array.isArray(rawSpecs)) continue;
      const parsedSpecs: ExerciseCatalogSpec[] = [];
      for (const sp of rawSpecs) {
        if (!sp || typeof sp !== 'object') continue;
        const rec = sp as Record<string, unknown>;
        const specId = typeof rec.id === 'number' ? rec.id : 0;
        const met = typeof rec.met === 'number' && Number.isFinite(rec.met) ? rec.met : 0;
        const intensityRec = rec.intensity as Record<string, unknown> | null;
        const intensityOrdinal =
          intensityRec && typeof intensityRec.typeEnum === 'number' ? intensityRec.typeEnum : 1;
        if (specId > 0 && met > 0) {
          parsedSpecs.push({
            specId,
            activityId: rawActId,
            met,
            intensityOrdinal,
            intensityLabel: getActivityIntensityLabel(intensityOrdinal),
          });
        }
      }
      parsedSpecs.sort((a, b) => a.intensityOrdinal - b.intensityOrdinal || a.met - b.met);
      specsByActId.set(rawActId, parsedSpecs);
    }
  }

  const activities: ExerciseCatalogActivity[] = [];
  const activitiesById: Record<number, ExerciseCatalogActivity> = {};
  if (Array.isArray(root.activitiesById)) {
    for (const [, rawAct] of root.activitiesById as Array<[unknown, unknown]>) {
      if (!rawAct || typeof rawAct !== 'object') continue;
      const rec = rawAct as Record<string, unknown>;
      const activityId = typeof rec.id === 'number' ? rec.id : 0;
      const name = typeof rec.name === 'string' ? rec.name.trim() : '';
      if (activityId <= 0 || !name) continue;
      const groupId = groupIdByActivityId.get(activityId) ?? null;
      const entry: ExerciseCatalogActivity = {
        activityId,
        name,
        keywords: typeof rec.keywords === 'string' ? rec.keywords.trim() : '',
        description: typeof rec.description === 'string' ? rec.description.trim() : '',
        source: typeof rec.source === 'string' ? rec.source.trim() : '',
        groupId,
        groupName: groupId !== null ? (groupNameById.get(groupId) ?? '') : '',
        categoryName: categoryNameByActivityId.get(activityId) ?? '',
        specs: specsByActId.get(activityId) ?? [],
      };
      activities.push(entry);
      activitiesById[activityId] = entry;
    }
  }

  activities.sort((a, b) => a.name.localeCompare(b.name));
  if (activities.length === 0) return null;

  return { groups, activities, activitiesById };
}

export interface MutateExerciseParams {
  authToken: string;
  userId: number;
  /** GWT base-64 long ID (`"A"` for addExercise; real ID like `"3j44v"` for editExercise). */
  entryId?: string;
  activityId: number;
  /** Cronometer `activitySpecId` (`0` for legacy activities without a spec). */
  activitySpecId: number;
  /** Whether the user manually overrode Cronometer's MET-calculated calories. */
  calorieOverride: boolean;
  /** Calories burned — accepted as either negative (Cronometer wire format) or positive (automatically negated). */
  calories: number;
  day: number;
  month: number;
  year: number;
  minutes: number;
  name: string;
  group: number;
  order: number;
  /** User body weight in pounds used by Cronometer's Exercise model. */
  weightLbs: number;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  field7?: number;
  field8?: number;
  source?: string | null;
  shortVal?: number | null;
  moduleBase?: string;
  gwtStrongName?: string;
  exerciseType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
}

function buildExerciseMutationPayload(
  rpcMethod: 'addExercise' | 'editExercise',
  params: MutateExerciseParams
): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  if (!Number.isInteger(params.activityId) || params.activityId <= 0) {
    throw new ValidationError('Invalid Cronometer activityId.', 'activityId');
  }
  if (!Number.isInteger(params.activitySpecId) || params.activitySpecId < 0) {
    throw new ValidationError('Invalid Cronometer activitySpecId.', 'activitySpecId');
  }
  if (!Number.isFinite(params.minutes) || params.minutes <= 0) {
    throw new ValidationError('Exercise duration must be a positive number of minutes.', 'minutes');
  }
  if (!Number.isFinite(params.calories)) {
    throw new ValidationError('Exercise calories must be a finite number.', 'calories');
  }
  if (!Number.isFinite(params.weightLbs) || params.weightLbs <= 0) {
    throw new ValidationError('Exercise body weight must be a positive number.', 'weightLbs');
  }
  const cleanName = String(params.name ?? '').trim();
  if (!cleanName) {
    throw new ValidationError('Exercise name cannot be empty.', 'name');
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

  let wireEntryId = 'A';
  if (rpcMethod === 'editExercise') {
    const cleanId = String(params.entryId ?? '').trim();
    if (!cleanId || cleanId === 'A' || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
      throw new ValidationError('Invalid or missing Cronometer exercise entryId.', 'entryId');
    }
    wireEntryId = cleanId;
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const exerciseType = params.exerciseType || DEFAULT_EXERCISE_TYPE;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;
  const timeType = params.timeType || DEFAULT_TIME_TYPE;
  const shortType = params.shortType || DEFAULT_SHORT_TYPE;

  const hasShort = typeof params.shortVal === 'number' && Number.isInteger(params.shortVal);
  const hasSource = typeof params.source === 'string' && params.source.length > 0;
  const hasTime =
    typeof params.hour === 'number' &&
    Number.isInteger(params.hour) &&
    typeof params.minute === 'number' &&
    Number.isInteger(params.minute);

  const stringTable: string[] = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    rpcMethod,
    'java.lang.String/2004016611',
    exerciseType,
    'I',
    params.authToken,
    dayType,
    escapeGwtRpcString(cleanName),
  ];

  let shortTypeIdx = 0;
  if (hasShort) {
    stringTable.push(shortType);
    shortTypeIdx = stringTable.length;
  }

  let sourceIdx = 0;
  if (hasSource) {
    stringTable.push(escapeGwtRpcString(params.source as string));
    sourceIdx = stringTable.length;
  }

  let timeTypeIdx = 0;
  if (hasTime) {
    stringTable.push(timeType);
    timeTypeIdx = stringTable.length;
  }

  const negativeCalories = -Math.abs(params.calories);
  const packedGroupOrder = packGroupOrder(params.group, params.order);
  const safeField7 =
    typeof params.field7 === 'number' && Number.isFinite(params.field7) ? params.field7 : 0;
  const safeField8 =
    typeof params.field8 === 'number' && Number.isFinite(params.field8) ? params.field8 : 0;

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
    params.activityId,
    params.activitySpecId,
    params.calorieOverride ? 1 : 0,
    negativeCalories,
    9,
    params.day,
    params.month,
    params.year,
    wireEntryId,
    safeField7,
    safeField8,
    params.minutes,
    10,
  ];

  if (hasShort) {
    dataTail.push(shortTypeIdx, params.shortVal as number);
  } else {
    dataTail.push(0);
  }

  dataTail.push(packedGroupOrder, sourceIdx);

  if (hasTime) {
    const safeHour = Math.max(0, Math.min(23, Math.trunc(params.hour as number)));
    const safeMinute = Math.max(0, Math.min(59, Math.trunc(params.minute as number)));
    const safeSecond = Math.max(0, Math.min(59, Math.trunc(params.second ?? 0)));
    dataTail.push(timeTypeIdx, safeHour, safeMinute, safeSecond);
  } else {
    dataTail.push(0);
  }

  dataTail.push(params.userId, params.weightLbs, params.userId);

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Builds a GWT-RPC v7 `addExercise` payload matching Cronometer's
 * `CronometerService.addExercise(String authToken, Exercise exercise, int userId)` wire contract.
 */
export function buildAddExercisePayload(params: MutateExerciseParams): string {
  return buildExerciseMutationPayload('addExercise', params);
}

/**
 * Builds a GWT-RPC v7 `editExercise` payload matching Cronometer's
 * `CronometerService.editExercise(String authToken, Exercise exercise, int userId)` wire contract.
 */
export function buildEditExercisePayload(params: MutateExerciseParams): string {
  return buildExerciseMutationPayload('editExercise', params);
}

/**
 * Extracts the newly created GWT base-64 `entryId` from Cronometer's `addExercise`
 * response (e.g. `//OK["3j44v",[],0,7]` -> `"3j44v"`).
 */
export function parseAddExerciseResponse(responseText: string): string | null {
  if (typeof responseText !== 'string' || !responseText.startsWith('//OK')) return null;
  try {
    const parsed = JSON.parse(responseText.slice(4)) as unknown;
    if (!Array.isArray(parsed) || parsed.length < 3) return null;
    const first = parsed[0];
    if (typeof first === 'string' && /^[A-Za-z0-9_$+-]{2,32}$/.test(first.trim())) {
      return first.trim();
    }
    return null;
  } catch {
    return null;
  }
}

export interface RemoveExerciseParams {
  authToken: string;
  userId: number;
  exerciseEntryId: string;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `removeExercise` payload matching Cronometer's
 * `CronometerService.removeExercise(String authToken, long exerciseId, int userId)` wire contract.
 */
export function buildRemoveExercisePayload(params: RemoveExerciseParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const cleanExerciseId = String(params.exerciseEntryId ?? '').trim();
  if (!cleanExerciseId || !/^[A-Za-z0-9_$+-]{1,32}$/.test(cleanExerciseId)) {
    throw new ValidationError('Invalid or missing Cronometer exerciseId.', 'exerciseEntryId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'removeExercise',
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
    cleanExerciseId,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

const BIOMETRIC_UNIT_DISPLAY_OVERRIDES: Record<string, string> = {
  Valutazione: 'Rating',
  'ore:min': 'hr:min',
  'Scala di Bristol': 'Bristol Scale',
  'unità': 'units',
};

/**
 * Normalizes Cronometer's occasional non-English metric unit labels from `getMetricForest`
 * into clean English display labels while preserving exact Cronometer `unitId` values on the wire.
 */
export function normalizeBiometricUnitLabel(rawLabel: string): string {
  const trimmed = String(rawLabel ?? '').trim();
  if (!trimmed) return '';
  return BIOMETRIC_UNIT_DISPLAY_OVERRIDES[trimmed] ?? trimmed;
}

export interface BiometricCatalogCategory {
  id: number;
  name: string;
  icon: string;
}

export interface BiometricCatalogUnit {
  unitId: number;
  name: string;
  rawName: string;
  conversionFactor: number;
}

export interface BiometricCatalogMetric {
  metricId: number;
  name: string;
  icon: string;
  isDuration: boolean;
  categoryId: number;
  categoryName: string;
  categoryIds: number[];
  units: BiometricCatalogUnit[];
  userId: number;
}

export interface BiometricCatalogData {
  categories: BiometricCatalogCategory[];
  metrics: BiometricCatalogMetric[];
  metricsById: Record<number, BiometricCatalogMetric>;
}

export interface GetMetricForestParams {
  authToken: string;
  userId: number;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `getMetricForest(String authToken, int userId)` payload that
 * fetches Cronometer's biometric categories, metrics, and allowed measurement units.
 */
export function buildGetMetricForestPayload(params: GetMetricForestParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'getMetricForest',
    'java.lang.String/2004016611',
    'I',
    params.authToken,
  ];
  const dataTail: Array<number | string> = [1, 2, 3, 4, 2, 5, 6, 7, params.userId];
  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Parses Cronometer's GWT-RPC v7 `getMetricForest` response (`//OK[...]` or raw JSON array)
 * into biometric categories, metrics, and units while resolving GWT object back-references
 * (including shared `Unit[]` arrays across multi-category metrics like SPO2).
 */
export function parseGetMetricForestResponse(rawResponse: string): BiometricCatalogData | null {
  if (typeof rawResponse !== 'string' || !rawResponse.trim()) return null;
  let jsonSlice = rawResponse.trim();
  if (jsonSlice.startsWith('//OK')) {
    jsonSlice = jsonSlice.slice(4).trim();
  }
  if (!jsonSlice.startsWith('[')) return null;

  let arr: unknown;
  try {
    arr = JSON.parse(jsonSlice);
  } catch {
    return null;
  }
  if (!Array.isArray(arr) || arr.length < 4) return null;

  const stringTable = arr[arr.length - 3];
  if (!Array.isArray(stringTable) || !stringTable.every((s) => typeof s === 'string')) {
    return null;
  }

  const data = arr.slice(0, arr.length - 3);
  let pos = data.length - 1;
  const read = (): unknown => (pos >= 0 ? data[pos--] : undefined);
  const readNum = (): number => {
    const v = read();
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const readStr = (): string => {
    const idx = read();
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 1 && idx <= stringTable.length) {
      return stringTable[idx - 1];
    }
    return '';
  };

  const refs: unknown[] = [];
  const track = <T>(obj: T): T => {
    refs.push(obj);
    return obj;
  };

  const readObject = (): unknown => {
    const tok = read();
    if (tok === 0 || tok === undefined) return null;
    if (typeof tok === 'number' && tok < 0) {
      return refs[-tok - 1] ?? null;
    }
    if (typeof tok !== 'number' || !Number.isInteger(tok) || tok < 1 || tok > stringTable.length) {
      throw new Error('Invalid GWT-RPC metric forest type token');
    }
    const type = stringTable[tok - 1];

    if (type.startsWith('com.cronometer.shared.metrics.MetricForest/')) {
      const obj: Record<string, unknown> = track({});
      obj.categoriesById = readObject();
      obj.metricsByCategoryId = readObject();
      return obj;
    }
    if (type.startsWith('java.util.HashMap/')) {
      const map: Array<[unknown, unknown]> = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        const k = readObject();
        const v = readObject();
        map.push([k, v]);
      }
      return map;
    }
    if (type.startsWith('java.util.ArrayList/')) {
      const list: unknown[] = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        list.push(readObject());
      }
      return list;
    }
    if (type.startsWith('java.lang.Integer/')) {
      return track(Math.trunc(readNum()));
    }
    if (type.startsWith('com.cronometer.shared.metrics.MetricCategory/')) {
      const obj: Record<string, unknown> = track({});
      obj.id = Math.trunc(readNum());
      obj.icon = readStr();
      obj.name = readStr();
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.metrics.Metric/')) {
      const obj: Record<string, unknown> = track({});
      obj.isDuration = Math.trunc(readNum()) !== 0;
      obj.id = Math.trunc(readNum());
      obj.icon = readStr();
      obj.field4 = readNum();
      obj.name = readStr();
      obj.units = readObject();
      obj.userId = Math.trunc(readNum());
      return obj;
    }
    if (type.startsWith('[Lcom.cronometer.shared.entries.models.Unit;/')) {
      const unitArr: unknown[] = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        unitArr.push(readObject());
      }
      return unitArr;
    }
    if (type.startsWith('com.cronometer.shared.entries.models.Unit/')) {
      const obj: Record<string, unknown> = track({});
      obj.conversionFactor = readNum();
      obj.unitId = Math.trunc(readNum());
      obj.name = readStr();
      return obj;
    }
    throw new Error(`Unsupported GWT-RPC metric forest type: ${type}`);
  };

  let root: Record<string, unknown> | null = null;
  try {
    const parsed = readObject();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    root = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const categories: BiometricCatalogCategory[] = [];
  const categoryNameById = new Map<number, string>();
  if (Array.isArray(root.categoriesById)) {
    for (const [rawKey, rawCat] of root.categoriesById as Array<[unknown, unknown]>) {
      if (!rawCat || typeof rawCat !== 'object') continue;
      const rec = rawCat as Record<string, unknown>;
      const id =
        typeof rec.id === 'number' && rec.id > 0
          ? rec.id
          : typeof rawKey === 'number' && rawKey > 0
            ? rawKey
            : 0;
      const name = typeof rec.name === 'string' ? rec.name.trim() : '';
      const icon = typeof rec.icon === 'string' ? rec.icon.trim() : '';
      if (id > 0 && name) {
        categories.push({ id, name, icon });
        categoryNameById.set(id, name);
      }
    }
  }
  categories.sort((a, b) => a.id - b.id);

  const metrics: BiometricCatalogMetric[] = [];
  const metricsById: Record<number, BiometricCatalogMetric> = {};

  if (Array.isArray(root.metricsByCategoryId)) {
    for (const [rawCatId, rawMetricList] of root.metricsByCategoryId as Array<[unknown, unknown]>) {
      const catId = typeof rawCatId === 'number' ? rawCatId : 0;
      const catName = categoryNameById.get(catId) ?? '';
      if (!Array.isArray(rawMetricList)) continue;

      for (const rawMetric of rawMetricList) {
        if (!rawMetric || typeof rawMetric !== 'object') continue;
        const rec = rawMetric as Record<string, unknown>;
        const metricId = typeof rec.id === 'number' ? rec.id : 0;
        const name = typeof rec.name === 'string' ? rec.name.trim() : '';
        if (metricId <= 0 || !name) continue;

        const existing = metricsById[metricId];
        if (existing) {
          if (catId > 0 && !existing.categoryIds.includes(catId)) {
            existing.categoryIds.push(catId);
          }
          continue;
        }

        const rawUnits = Array.isArray(rec.units) ? rec.units : [];
        const units: BiometricCatalogUnit[] = [];
        for (const rawUnit of rawUnits) {
          if (!rawUnit || typeof rawUnit !== 'object') continue;
          const u = rawUnit as Record<string, unknown>;
          const unitId = typeof u.unitId === 'number' ? u.unitId : 0;
          const rawName = typeof u.name === 'string' ? u.name.trim() : '';
          const conversionFactor =
            typeof u.conversionFactor === 'number' && Number.isFinite(u.conversionFactor)
              ? u.conversionFactor
              : 1;
          if (unitId > 0) {
            units.push({
              unitId,
              rawName,
              name: normalizeBiometricUnitLabel(rawName),
              conversionFactor,
            });
          }
        }

        const metric: BiometricCatalogMetric = {
          metricId,
          name,
          icon: typeof rec.icon === 'string' ? rec.icon.trim() : '',
          isDuration: Boolean(rec.isDuration),
          categoryId: catId,
          categoryName: catName,
          categoryIds: catId > 0 ? [catId] : [],
          units,
          userId: typeof rec.userId === 'number' ? rec.userId : 0,
        };
        metrics.push(metric);
        metricsById[metricId] = metric;
      }
    }
  }

  metrics.sort((a, b) => a.name.localeCompare(b.name));
  if (metrics.length === 0) return null;

  return { categories, metrics, metricsById };
}

export interface RecentBiometricEntry {
  entryId: string;
  metricId: number;
  unitId: number;
  amount: number;
  dayIso: string;
  time: string;
  seconds: number;
  group: number;
  order: number;
  userId: number;
}

export interface GetRecentBiometricsParams {
  authToken: string;
  userId: number;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `getRecentBiometrics(String authToken, int userId)` payload.
 */
export function buildGetRecentBiometricsPayload(params: GetRecentBiometricsParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'getRecentBiometrics',
    'java.lang.String/2004016611',
    'I',
    params.authToken,
  ];
  const dataTail: Array<number | string> = [1, 2, 3, 4, 2, 5, 6, 7, params.userId];
  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Parses Cronometer's GWT-RPC v7 `getRecentBiometrics` `ArrayList<Biometric>` response
 * into typed recent biometric items, resolving boxed `Integer`/`Short`/`Day`/`Time` back-references.
 */
export function parseGetRecentBiometricsResponse(rawResponse: string): RecentBiometricEntry[] {
  if (typeof rawResponse !== 'string' || !rawResponse.trim()) return [];
  let jsonSlice = rawResponse.trim();
  if (jsonSlice.startsWith('//OK')) {
    jsonSlice = jsonSlice.slice(4).trim();
  }
  if (!jsonSlice.startsWith('[')) return [];

  let arr: unknown;
  try {
    arr = JSON.parse(jsonSlice);
  } catch {
    return [];
  }
  if (!Array.isArray(arr) || arr.length < 4) return [];

  const stringTable = arr[arr.length - 3];
  if (!Array.isArray(stringTable) || !stringTable.every((s) => typeof s === 'string')) {
    return [];
  }

  const data = arr.slice(0, arr.length - 3);
  let pos = data.length - 1;
  const read = (): unknown => (pos >= 0 ? data[pos--] : undefined);
  const readNum = (): number => {
    const v = read();
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const readStr = (): string | null => {
    const idx = read();
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 1 && idx <= stringTable.length) {
      return stringTable[idx - 1];
    }
    return null;
  };

  const refs: unknown[] = [];
  const track = <T>(obj: T): T => {
    refs.push(obj);
    return obj;
  };

  const pad2 = (n: number): string => String(Math.max(0, Math.trunc(n))).padStart(2, '0');

  const readObject = (): unknown => {
    const tok = read();
    if (tok === 0 || tok === undefined) return null;
    if (typeof tok === 'number' && tok < 0) {
      return refs[-tok - 1] ?? null;
    }
    if (typeof tok !== 'number' || !Number.isInteger(tok) || tok < 1 || tok > stringTable.length) {
      throw new Error('Invalid GWT-RPC recent biometric type token');
    }
    const type = stringTable[tok - 1];

    if (type.startsWith('java.util.ArrayList/')) {
      const list: unknown[] = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        list.push(readObject());
      }
      return list;
    }
    if (type.startsWith('com.cronometer.shared.biometrics.Biometric/')) {
      const obj: Record<string, unknown> = track({});
      obj.amount = readNum();
      obj.day = readObject();
      obj.externalId = readStr();
      const rawEntryId = read();
      obj.entryId = typeof rawEntryId === 'string' ? rawEntryId : '';
      obj.meta = readStr();
      obj.metricId = Math.trunc(readNum());
      obj.offset = readObject();
      obj.packedOrder = Math.trunc(readNum());
      obj.field9 = readNum();
      obj.field10 = readNum();
      obj.extraIntObj = readObject();
      obj.source = readStr();
      obj.time = readObject();
      obj.unitId = Math.trunc(readNum());
      obj.userId = Math.trunc(readNum());
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.entries.models.Day/')) {
      const obj = track({
        day: Math.trunc(readNum()),
        month: Math.trunc(readNum()),
        year: Math.trunc(readNum()),
      });
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.entries.models.Time/')) {
      const obj = track({
        hour: Math.trunc(readNum()),
        minute: Math.trunc(readNum()),
        second: Math.trunc(readNum()),
      });
      return obj;
    }
    if (type.startsWith('java.lang.Short/')) {
      return track(Math.trunc(readNum()));
    }
    if (type.startsWith('java.lang.Integer/')) {
      return track(Math.trunc(readNum()));
    }
    throw new Error(`Unsupported GWT-RPC recent biometric type: ${type}`);
  };

  let rawList: unknown;
  try {
    rawList = readObject();
  } catch {
    return [];
  }
  if (!Array.isArray(rawList)) return [];

  const entries: RecentBiometricEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const metricId = typeof rec.metricId === 'number' ? rec.metricId : 0;
    const unitId = typeof rec.unitId === 'number' ? rec.unitId : 0;
    const amount = typeof rec.amount === 'number' && Number.isFinite(rec.amount) ? rec.amount : NaN;
    if (metricId <= 0 || unitId <= 0 || !Number.isFinite(amount)) continue;

    const dayObj = rec.day as { day?: number; month?: number; year?: number } | null;
    const dayIso =
      dayObj && dayObj.year && dayObj.month && dayObj.day
        ? `${dayObj.year}-${pad2(dayObj.month)}-${pad2(dayObj.day)}`
        : '';
    const timeObj = rec.time as { hour?: number; minute?: number; second?: number } | null;
    const time =
      timeObj && typeof timeObj.hour === 'number' && typeof timeObj.minute === 'number'
        ? `${pad2(timeObj.hour)}:${pad2(timeObj.minute)}`
        : '';
    const seconds = timeObj && typeof timeObj.second === 'number' ? timeObj.second : 0;
    const packedOrder = typeof rec.packedOrder === 'number' ? rec.packedOrder : 0;
    const { group, order } = unpackGroupOrder(packedOrder);

    entries.push({
      entryId: typeof rec.entryId === 'string' ? rec.entryId : '',
      metricId,
      unitId,
      amount,
      dayIso,
      time,
      seconds,
      group,
      order,
      userId: typeof rec.userId === 'number' ? rec.userId : 0,
    });
  }

  return entries;
}

export interface MutateBiometricParams {
  authToken: string;
  userId: number;
  /** GWT base-64 long ID (`"A"` for addBiometric; real ID like `"B5uqa5"` for editBiometric). */
  entryId?: string;
  metricId: number;
  unitId: number;
  amount: number;
  day: number;
  month: number;
  year: number;
  group: number;
  order: number;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  meta?: string | null;
  externalId?: string | null;
  source?: string | null;
  shortVal?: number | null;
  extraIntObj?: number | null;
  field9?: number;
  field10?: number;
  moduleBase?: string;
  gwtStrongName?: string;
  biometricType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
}

function buildBiometricMutationPayload(
  rpcMethod: 'addBiometric' | 'editBiometric',
  params: MutateBiometricParams
): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  if (!Number.isInteger(params.metricId) || params.metricId <= 0) {
    throw new ValidationError('Invalid Cronometer metricId.', 'metricId');
  }
  if (!Number.isInteger(params.unitId) || params.unitId <= 0) {
    throw new ValidationError('Invalid Cronometer biometric unitId.', 'unitId');
  }
  if (!Number.isFinite(params.amount)) {
    throw new ValidationError('Biometric value must be a finite number.', 'amount');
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

  let wireEntryId = 'A';
  if (rpcMethod === 'editBiometric') {
    const cleanId = String(params.entryId ?? '').trim();
    if (!cleanId || cleanId === 'A' || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
      throw new ValidationError('Invalid or missing Cronometer biometric entryId.', 'entryId');
    }
    wireEntryId = cleanId;
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const biometricType = params.biometricType || DEFAULT_BIOMETRIC_TYPE;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;
  const timeType = params.timeType || DEFAULT_TIME_TYPE;
  const shortType = params.shortType || DEFAULT_SHORT_TYPE;

  const hasExternalId = typeof params.externalId === 'string' && params.externalId.length > 0;
  const hasMeta = typeof params.meta === 'string' && params.meta.length > 0;
  const hasShort = typeof params.shortVal === 'number' && Number.isInteger(params.shortVal);
  const hasExtraIntObj =
    typeof params.extraIntObj === 'number' && Number.isInteger(params.extraIntObj);
  const hasSource = typeof params.source === 'string' && params.source.length > 0;
  const hasTime =
    typeof params.hour === 'number' &&
    Number.isInteger(params.hour) &&
    typeof params.minute === 'number' &&
    Number.isInteger(params.minute);

  const stringTable: string[] = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    rpcMethod,
    'java.lang.String/2004016611',
    biometricType,
    'I',
    params.authToken,
    dayType,
  ];

  const pushStr = (raw: string): number => {
    stringTable.push(raw);
    return stringTable.length;
  };

  const externalIdIdx = hasExternalId ? pushStr(escapeGwtRpcString(params.externalId as string)) : 0;
  const metaIdx = hasMeta ? pushStr(escapeGwtRpcString(params.meta as string)) : 0;
  const shortTypeIdx = hasShort ? pushStr(shortType) : 0;
  const intTypeIdx = hasExtraIntObj ? pushStr(DEFAULT_INTEGER_TYPE) : 0;
  const sourceIdx = hasSource ? pushStr(escapeGwtRpcString(params.source as string)) : 0;
  const timeTypeIdx = hasTime ? pushStr(timeType) : 0;

  const packedGroupOrder = packGroupOrder(params.group, params.order);
  const safeField9 =
    typeof params.field9 === 'number' && Number.isFinite(params.field9) ? params.field9 : 0;
  const safeField10 =
    typeof params.field10 === 'number' && Number.isFinite(params.field10) ? params.field10 : 0;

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
    params.amount,
    9,
    params.day,
    params.month,
    params.year,
    externalIdIdx,
    wireEntryId,
    metaIdx,
    params.metricId,
  ];

  if (hasShort) {
    dataTail.push(shortTypeIdx, params.shortVal as number);
  } else {
    dataTail.push(0);
  }

  dataTail.push(packedGroupOrder, safeField9, safeField10);

  if (hasExtraIntObj) {
    dataTail.push(intTypeIdx, params.extraIntObj as number);
  } else {
    dataTail.push(0);
  }

  dataTail.push(sourceIdx);

  if (hasTime) {
    const safeHour = Math.max(0, Math.min(23, Math.trunc(params.hour as number)));
    const safeMinute = Math.max(0, Math.min(59, Math.trunc(params.minute as number)));
    const safeSecond = Math.max(0, Math.min(59, Math.trunc(params.second ?? 0)));
    dataTail.push(timeTypeIdx, safeHour, safeMinute, safeSecond);
  } else {
    dataTail.push(0);
  }

  // Cronometer sets Biometric.userId = 0 inside addBiometric/editBiometric and passes userId as arg 3.
  dataTail.push(params.unitId, 0, params.userId);

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Builds a GWT-RPC v7 `addBiometric` payload matching Cronometer's
 * `CronometerService.addBiometric(String authToken, Biometric biometric, int userId)` wire contract.
 */
export function buildAddBiometricPayload(params: MutateBiometricParams): string {
  return buildBiometricMutationPayload('addBiometric', params);
}

/**
 * Builds a GWT-RPC v7 `editBiometric` payload matching Cronometer's
 * `CronometerService.editBiometric(String authToken, Biometric biometric, int userId)` wire contract.
 */
export function buildEditBiometricPayload(params: MutateBiometricParams): string {
  return buildBiometricMutationPayload('editBiometric', params);
}

/**
 * Extracts the newly created GWT base-64 `entryId` from Cronometer's `addBiometric`
 * response (e.g. `//OK["B5uqa5",[],0,7]` -> `"B5uqa5"`).
 */
export function parseAddBiometricResponse(responseText: string): string | null {
  return parseAddExerciseResponse(responseText);
}

export interface RemoveMeasurementParams {
  authToken: string;
  userId: number;
  biometricEntryId: string;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `removeMeasurement` payload matching Cronometer's
 * `CronometerService.removeMeasurement(String authToken, long entryId, int userId)` wire contract.
 */
export function buildRemoveMeasurementPayload(params: RemoveMeasurementParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const cleanId = String(params.biometricEntryId ?? '').trim();
  if (!cleanId || !/^[A-Za-z0-9_$+-]{1,32}$/.test(cleanId)) {
    throw new ValidationError('Invalid or missing Cronometer biometric entryId.', 'biometricEntryId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'removeMeasurement',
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
    cleanId,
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
