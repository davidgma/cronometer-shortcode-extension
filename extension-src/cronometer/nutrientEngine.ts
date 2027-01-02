// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer GWT-RPC `getDayInfo` serving parser, `/api/v3/food/{id}`
 * nutrient profile extractor, and first-principles daily nutrient calculation engine.
 * Docs:
 * - GWT-RPC Wire Protocol: https://www.gwtproject.org/doc/latest/DevGuideServerCommunication.html
 * - Intl.NumberFormat: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { CalendarDate } from './calendarPanel.ts';
import { unpackGroupOrder } from './directRpcProtocol.ts';
import {
  getNutrientCatalogEntry,
  getNutrientsByGroup,
  getOrderedNutrientGroups,
  NutrientCatalogEntry,
  resolveNutrientApiId,
} from './nutrientCatalog.ts';
import { DayViewNutrientPreferences, NutrientGroupId } from './types.ts';

export interface DayServingRef {
  servingId: string;
  foodId: number;
  measureId: number;
  /** Cronometer normalized base quantity (grams / base units; nutrients are per 100). */
  quantity: number;
  group: number;
  order: number;
  time: string;
  /** Optional seconds component from Serving.Time (defaults to 0 when omitted). */
  seconds?: number;
  /** Optional Cronometer synonym/translation ID preserving displayed food name on edit. */
  translationId?: number;
  /** Optional Cronometer Serving Short field (e.g. timezone offset 60) preserved on edit. */
  shortVal?: number | null;
  /** Small Serving boolean/int flags preserved on edit (typically 1, 1). */
  flag1?: number;
  flag2?: number;
}

export interface DayExerciseRef {
  entryId: string;
  activityId: number;
  categoryId: number;
  extraInt: number;
  calories: number;
  field7: number;
  field8: number;
  minutes: number;
  /** Exact Cronometer exercise name string (preserved verbatim on updateOrders). */
  name: string;
  group: number;
  order: number;
  source: string | null;
  time: string;
  seconds?: number;
  userId: number;
  weight: number;
  shortVal?: number | null;
}

export interface DayNoteRef {
  entryId: string;
  /** Exact Cronometer note metadata JSON string (e.g. "{}"), or null. */
  metadata: string | null;
  text: string;
  group: number;
  order: number;
  time: string;
  seconds?: number;
  userId: number;
  shortVal?: number | null;
}

export interface DayBiometricRef {
  entryId: string;
  metricId: number;
  unitId: number;
  amount: number;
  group: number;
  order: number;
  time: string;
  seconds?: number;
  userId: number;
  meta: string | null;
  externalId: string | null;
  source: string | null;
  shortVal?: number | null;
  extraIntObj?: number | null;
  field9?: number;
  field10?: number;
}

export type DayOrderedEntryRef =
  | { kind: 'food'; key: string; group: number; order: number; serving: DayServingRef }
  | { kind: 'exercise'; key: string; group: number; order: number; exercise: DayExerciseRef }
  | { kind: 'biometric'; key: string; group: number; order: number; biometric: DayBiometricRef }
  | { kind: 'note'; key: string; group: number; order: number; note: DayNoteRef };

export interface ParsedDayInfoResponse {
  date: CalendarDate | null;
  isComplete?: boolean | null;
  servings: DayServingRef[];
  exercises: DayExerciseRef[];
  biometrics: DayBiometricRef[];
  notes: DayNoteRef[];
}

export type NutrientBarStatus = 'under' | 'met' | 'overMax' | 'noTarget';

export interface ComputedNutrientRow {
  key: string;
  name: string;
  group: NutrientGroupId;
  indent: 0 | 1 | 2 | 3;
  amount: number;
  unit: string;
  rda: number | null;
  max: number | null;
  percentRda: number | null;
  barPercent: number;
  status: NutrientBarStatus;
}

export interface ComputedNutrientGroupCard {
  id: NutrientGroupId;
  label: string;
  rows: ComputedNutrientRow[];
}

export interface DayNutrientsComputation {
  groups: ComputedNutrientGroupCard[];
  servingCount: number;
  uniqueFoodCount: number;
  missingFoodIds: number[];
}

export type NutrientBreakdownMode = 'grouped' | 'servings';

export interface NutrientFoodContribution {
  id: string;
  foodId: number;
  foodName: string;
  servingCount: number;
  times: string[];
  grams: number;
  amount: number;
  percentOfTotal: number | null;
  percentOfRda: number | null;
}

export interface NutrientBreakdownResult {
  nutrient: ComputedNutrientRow;
  mode: NutrientBreakdownMode;
  rows: NutrientFoodContribution[];
  totalGrams: number;
  totalAmount: number;
  missingFoodIds: number[];
}

export interface NutrientMatrixFoodRow {
  id: string;
  foodId: number;
  foodName: string;
  servingCount: number;
  times: string[];
  grams: number;
  /** Map from nutrient key -> exact contributed amount for this food/serving. */
  values: Record<string, number>;
}

export interface NutrientGroupMatrixResult {
  scope: NutrientGroupId | 'all';
  label: string;
  mode: NutrientBreakdownMode;
  nutrients: ComputedNutrientRow[];
  rows: NutrientMatrixFoodRow[];
  totalGrams: number;
  missingFoodIds: number[];
}

/** Fatty acid USDA/CNF IDs summed when Cronometer omits aggregate Omega-3 (10001). */
const OMEGA_3_COMPONENT_IDS = [851, 627, 629, 631, 621, 852] as const;
/** Fatty acid USDA/CNF IDs summed when Cronometer omits aggregate Omega-6 (10002). */
const OMEGA_6_COMPONENT_IDS = [675, 685, 853, 689, 855] as const;
const VITAMIN_D_IU_PER_UG = 40;

function isInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val);
}

function isValidDayParts(day: unknown, month: unknown, year: unknown): boolean {
  return (
    isInt(day) &&
    day >= 1 &&
    day <= 31 &&
    isInt(month) &&
    month >= 1 &&
    month <= 12 &&
    isInt(year) &&
    year >= 2000 &&
    year <= 2199
  );
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Parses a Cronometer GWT-RPC `getDayInfo` response (`//OK[...]` or raw JSON array)
 * into the day's date and exact `Serving` records (foodId, measureId, base quantity).
 *
 * GWT-RPC v7 responses are serialized as a right-to-left stack ending with
 * `[..., stringTable, flags, version]`. Each Serving is structurally validated
 * before committing so arbitrary numbers matching `servingTypeIdx` cannot misfire.
 */
export function parseGetDayInfoResponse(rawResponse: string): ParsedDayInfoResponse {
  const emptyResult = (
    date: CalendarDate | null = null,
    isComplete: boolean | null = null
  ): ParsedDayInfoResponse => ({
    date,
    isComplete,
    servings: [],
    exercises: [],
    biometrics: [],
    notes: [],
  });

  if (typeof rawResponse !== 'string' || !rawResponse.trim()) {
    return emptyResult();
  }

  let jsonSlice = rawResponse.trim();
  if (jsonSlice.startsWith('//OK')) {
    jsonSlice = jsonSlice.slice(4).trim();
  }
  if (!jsonSlice.startsWith('[')) {
    return emptyResult();
  }

  let arr: unknown;
  try {
    arr = JSON.parse(jsonSlice);
  } catch {
    return emptyResult();
  }

  if (!Array.isArray(arr) || arr.length < 4) {
    return emptyResult();
  }

  const stringTable = arr[arr.length - 3];
  if (!Array.isArray(stringTable) || !stringTable.every((s) => typeof s === 'string')) {
    return emptyResult();
  }

  const findTypeIndex = (prefix: string): number => {
    const idx = stringTable.findIndex((entry) => entry.startsWith(prefix));
    return idx >= 0 ? idx + 1 : -1;
  };

  const readStringRef = (tok: unknown): { ok: true; value: string | null } | { ok: false } => {
    if (tok === 0) return { ok: true, value: null };
    if (isInt(tok) && tok >= 1 && tok <= stringTable.length) {
      return { ok: true, value: stringTable[tok - 1] };
    }
    return { ok: false };
  };

  const dayInfoTypeIdx = findTypeIndex('com.cronometer.shared.entries.models.DayInfo/');
  const dayTypeIdx = findTypeIndex('com.cronometer.shared.entries.models.Day/');
  const servingTypeIdx = findTypeIndex('com.cronometer.shared.entries.models.Serving/');
  const exerciseTypeIdx = findTypeIndex('com.cronometer.shared.exercise.Exercise/');
  const biometricTypeIdx = findTypeIndex('com.cronometer.shared.biometrics.Biometric/');
  const noteTypeIdx = findTypeIndex('com.cronometer.shared.notes.Note/');
  const timeTypeIdx = findTypeIndex('com.cronometer.shared.entries.models.Time/');
  const shortTypeIdx = findTypeIndex('java.lang.Short/');
  const intTypeIdx = findTypeIndex('java.lang.Integer/');

  // Extract top-level DayInfo date & complete flag (near end of payload before stringTable)
  // Wire layout at tail: [..., year, month, day, dayTypeIdx, completeFlag(0|1), dayInfoTypeIdx]
  let dayInfoDate: CalendarDate | null = null;
  let dayInfoComplete: boolean | null = null;
  const payloadEnd = arr.length - 4;
  if (dayInfoTypeIdx > 0 && payloadEnd >= 1 && arr[payloadEnd] === dayInfoTypeIdx) {
    const rawComplete = arr[payloadEnd - 1];
    if (rawComplete === 1) {
      dayInfoComplete = true;
    } else if (rawComplete === 0) {
      dayInfoComplete = false;
    }
  }
  if (dayInfoTypeIdx > 0 && dayTypeIdx > 0) {
    const searchMin = Math.max(0, payloadEnd - 12);
    for (let i = payloadEnd; i >= searchMin; i--) {
      if (arr[i] === dayTypeIdx && i >= 3) {
        const d = arr[i - 1];
        const m = arr[i - 2];
        const y = arr[i - 3];
        if (isValidDayParts(d, m, y)) {
          dayInfoDate = { year: y as number, month: m as number, day: d as number };
          break;
        }
      }
    }
  }

  if (servingTypeIdx < 0 && exerciseTypeIdx < 0 && biometricTypeIdx < 0 && noteTypeIdx < 0) {
    return emptyResult(dayInfoDate, dayInfoComplete);
  }

  const readDayField = (p: number): number | null => {
    if (p < 0) return null;
    const dayTok = arr[p];
    if (dayTypeIdx > 0 && dayTok === dayTypeIdx) {
      if (p < 4) return null;
      const d = arr[p - 1];
      const m = arr[p - 2];
      const y = arr[p - 3];
      if (!isValidDayParts(d, m, y)) return null;
      if (dayInfoDate && (dayInfoDate.day !== d || dayInfoDate.month !== m || dayInfoDate.year !== y)) {
        return null;
      }
      return p - 4;
    }
    if (isInt(dayTok) && dayTok <= 0) {
      return p - 1;
    }
    return null;
  };

  const readShortField = (p: number): { shortVal: number | null; nextP: number } | null => {
    if (p < 0) return null;
    const shortTok = arr[p];
    if (shortTypeIdx > 0 && shortTok === shortTypeIdx) {
      if (p < 1 || !isInt(arr[p - 1])) return null;
      return { shortVal: arr[p - 1] as number, nextP: p - 2 };
    }
    if (isInt(shortTok) && shortTok <= 0) {
      return { shortVal: null, nextP: p - 1 };
    }
    return null;
  };

  const readIntObjField = (p: number): { intVal: number | null; nextP: number } | null => {
    if (p < 0) return null;
    const intTok = arr[p];
    if (intTypeIdx > 0 && intTok === intTypeIdx) {
      if (p < 1 || !isInt(arr[p - 1])) return null;
      return { intVal: arr[p - 1] as number, nextP: p - 2 };
    }
    if (isInt(intTok) && intTok <= 0) {
      return { intVal: null, nextP: p - 1 };
    }
    return null;
  };

  const readTimeField = (p: number): { time: string; seconds: number; nextP: number } | null => {
    if (p < 0) return null;
    const timeTok = arr[p];
    if (timeTypeIdx > 0 && timeTok === timeTypeIdx) {
      if (p < 3) return null;
      const hour = arr[p - 1];
      const minute = arr[p - 2];
      const second = arr[p - 3];
      if (
        !isInt(hour) ||
        hour < 0 ||
        hour > 23 ||
        !isInt(minute) ||
        minute < 0 ||
        minute > 59 ||
        !isInt(second) ||
        second < 0 ||
        second > 59
      ) {
        return null;
      }
      return { time: `${pad2(hour)}:${pad2(minute)}`, seconds: second, nextP: p - 4 };
    }
    if (isInt(timeTok) && timeTok <= 0) {
      return { time: '', seconds: 0, nextP: p - 1 };
    }
    return null;
  };

  const tryReadServingAt = (
    startIdx: number
  ): { serving: DayServingRef; nextIdx: number } | null => {
    let p = startIdx;
    if (arr[p] !== servingTypeIdx) return null;
    p -= 1;
    if (p < 8) return null;

    // 1. Day field (inline Day or GWT back-ref/null; scanner consumes back-refs as 1 token)
    const afterDay = readDayField(p);
    if (afterDay === null) return null;
    p = afterDay;

    // 2. Two small boolean/int flags (e.g. 1, 1)
    if (p < 8) return null;
    const flag1 = arr[p];
    const flag2 = arr[p - 1];
    if (!isInt(flag1) || flag1 < 0 || flag1 > 10 || !isInt(flag2) || flag2 < 0 || flag2 > 10) {
      return null;
    }
    p -= 2;

    // 3. Short field (inline Short or GWT back-ref/null)
    if (p < 6) return null;
    const shortRes = readShortField(p);
    if (!shortRes) return null;
    const shortVal = shortRes.shortVal;
    p = shortRes.nextP;

    // 4. Packed group/order int
    if (p < 5 || !isInt(arr[p]) || (arr[p] as number) < 0) return null;
    const packedOrder = arr[p] as number;
    p -= 1;

    // 5. Time field (inline Time or GWT back-ref/null)
    if (p < 5) return null;
    const timeRes = readTimeField(p);
    if (!timeRes) return null;
    const { time, seconds } = timeRes;
    p = timeRes.nextP;

    // 6. userId, quantity (grams/base), foodId, servingId (GWT base64 long string), measureId, translationId
    if (p < 5) return null;
    const userId = arr[p];
    const quantity = arr[p - 1];
    const foodId = arr[p - 2];
    const servingId = arr[p - 3];
    const measureId = arr[p - 4];
    const translationId = arr[p - 5];

    if (!isInt(userId) || userId < 0) return null;
    if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return null;
    if (!isInt(foodId) || foodId <= 0) return null;
    if (typeof servingId !== 'string' || !/^[A-Za-z0-9_$+-]+$/.test(servingId)) return null;
    if (!isInt(measureId) || measureId < 0) return null;
    if (!isInt(translationId) || translationId < 0) return null;

    const { group, order } = unpackGroupOrder(packedOrder);
    return {
      serving: {
        servingId,
        foodId,
        measureId,
        quantity,
        group,
        order,
        time,
        seconds,
        translationId,
        shortVal,
        flag1,
        flag2,
      },
      nextIdx: p - 6,
    };
  };

  const tryReadExerciseAt = (
    startIdx: number
  ): { exercise: DayExerciseRef; nextIdx: number } | null => {
    let p = startIdx;
    if (exerciseTypeIdx < 0 || arr[p] !== exerciseTypeIdx) return null;
    p -= 1;
    if (p < 14) return null;

    // 1. activityId, categoryId, extraInt, calories
    const activityId = arr[p];
    const categoryId = arr[p - 1];
    const extraInt = arr[p - 2];
    const calories = arr[p - 3];
    if (!isInt(activityId) || activityId < 0) return null;
    if (!isInt(categoryId) || categoryId < 0) return null;
    if (!isInt(extraInt)) return null;
    if (typeof calories !== 'number' || !Number.isFinite(calories)) return null;
    p -= 4;

    // 2. Day field
    const afterDay = readDayField(p);
    if (afterDay === null) return null;
    p = afterDay;

    // 3. entryId (GWT base64 long string), field7, field8, minutes, name (stringTable ref)
    if (p < 8) return null;
    const entryId = arr[p];
    const field7 = arr[p - 1];
    const field8 = arr[p - 2];
    const minutes = arr[p - 3];
    const nameRef = readStringRef(arr[p - 4]);
    if (typeof entryId !== 'string' || !/^[A-Za-z0-9_$+-]+$/.test(entryId)) return null;
    if (typeof field7 !== 'number' || !Number.isFinite(field7)) return null;
    if (typeof field8 !== 'number' || !Number.isFinite(field8)) return null;
    if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return null;
    if (!nameRef.ok) return null;
    p -= 5;

    // 4. Short field
    const shortRes = readShortField(p);
    if (!shortRes) return null;
    p = shortRes.nextP;

    // 5. packedOrder, source (stringTable ref or 0)
    if (p < 4 || !isInt(arr[p]) || (arr[p] as number) < 0) return null;
    const packedOrder = arr[p] as number;
    const sourceRef = readStringRef(arr[p - 1]);
    if (!sourceRef.ok) return null;
    p -= 2;

    // 6. Time field
    const timeRes = readTimeField(p);
    if (!timeRes) return null;
    p = timeRes.nextP;

    // 7. userId, weight
    if (p < 1) return null;
    const userId = arr[p];
    const weight = arr[p - 1];
    if (!isInt(userId) || userId < 0) return null;
    if (typeof weight !== 'number' || !Number.isFinite(weight)) return null;

    const { group, order } = unpackGroupOrder(packedOrder);
    return {
      exercise: {
        entryId,
        activityId,
        categoryId,
        extraInt,
        calories,
        field7,
        field8,
        minutes,
        name: nameRef.value ?? '',
        group,
        order,
        source: sourceRef.value,
        time: timeRes.time,
        seconds: timeRes.seconds,
        userId,
        weight,
        shortVal: shortRes.shortVal,
      },
      nextIdx: p - 2,
    };
  };

  const tryReadNoteAt = (
    startIdx: number
  ): { note: DayNoteRef; nextIdx: number } | null => {
    let p = startIdx;
    if (noteTypeIdx < 0 || arr[p] !== noteTypeIdx) return null;
    p -= 1;
    if (p < 6) return null;

    // 1. Day field
    const afterDay = readDayField(p);
    if (afterDay === null) return null;
    p = afterDay;

    // 2. entryId (GWT base64 long string), metadata (stringTable ref or 0)
    if (p < 5) return null;
    const entryId = arr[p];
    const metadataRef = readStringRef(arr[p - 1]);
    if (typeof entryId !== 'string' || !/^[A-Za-z0-9_$+-]+$/.test(entryId)) return null;
    if (!metadataRef.ok) return null;
    p -= 2;

    // 3. Short field
    const shortRes = readShortField(p);
    if (!shortRes) return null;
    p = shortRes.nextP;

    // 4. packedOrder, text (stringTable ref or 0)
    if (p < 3 || !isInt(arr[p]) || (arr[p] as number) < 0) return null;
    const packedOrder = arr[p] as number;
    const textRef = readStringRef(arr[p - 1]);
    if (!textRef.ok) return null;
    p -= 2;

    // 5. Time field
    const timeRes = readTimeField(p);
    if (!timeRes) return null;
    p = timeRes.nextP;

    // 6. userId
    if (p < 0) return null;
    const userId = arr[p];
    if (!isInt(userId) || userId < 0) return null;

    const { group, order } = unpackGroupOrder(packedOrder);
    return {
      note: {
        entryId,
        metadata: metadataRef.value,
        text: textRef.value ?? '',
        group,
        order,
        time: timeRes.time,
        seconds: timeRes.seconds,
        userId,
        shortVal: shortRes.shortVal,
      },
      nextIdx: p - 1,
    };
  };

  const tryReadBiometricAt = (
    startIdx: number
  ): { biometric: DayBiometricRef; nextIdx: number } | null => {
    let p = startIdx;
    if (biometricTypeIdx < 0 || arr[p] !== biometricTypeIdx) return null;
    p -= 1;
    if (p < 14) return null;

    // 1. amount (double)
    const amount = arr[p];
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
    p -= 1;

    // 2. Day field
    const afterDay = readDayField(p);
    if (afterDay === null) return null;
    p = afterDay;

    // 3. externalId (string ref or 0), entryId (GWT base64 long), meta (string ref or 0), metricId (int)
    if (p < 11) return null;
    const externalIdRef = readStringRef(arr[p]);
    const entryId = arr[p - 1];
    const metaRef = readStringRef(arr[p - 2]);
    const metricId = arr[p - 3];
    if (!externalIdRef.ok) return null;
    if (typeof entryId !== 'string' || !/^[A-Za-z0-9_$+-]+$/.test(entryId)) return null;
    if (!metaRef.ok) return null;
    if (!isInt(metricId) || metricId <= 0) return null;
    p -= 4;

    // 4. Short offset field
    const shortRes = readShortField(p);
    if (!shortRes) return null;
    p = shortRes.nextP;

    // 5. packedOrder, field9, field10
    if (p < 6 || !isInt(arr[p]) || (arr[p] as number) < 0) return null;
    const packedOrder = arr[p] as number;
    const field9 = arr[p - 1];
    const field10 = arr[p - 2];
    if (typeof field9 !== 'number' || !Number.isFinite(field9)) return null;
    if (typeof field10 !== 'number' || !Number.isFinite(field10)) return null;
    p -= 3;

    // 6. Boxed Integer (rating/extra) field
    const intObjRes = readIntObjField(p);
    if (!intObjRes) return null;
    p = intObjRes.nextP;

    // 7. source (string ref or 0)
    if (p < 3) return null;
    const sourceRef = readStringRef(arr[p]);
    if (!sourceRef.ok) return null;
    p -= 1;

    // 8. Time field
    const timeRes = readTimeField(p);
    if (!timeRes) return null;
    p = timeRes.nextP;

    // 9. unitId, userId
    if (p < 1) return null;
    const unitId = arr[p];
    const userId = arr[p - 1];
    if (!isInt(unitId) || unitId < 0) return null;
    if (!isInt(userId) || userId < 0) return null;

    const { group, order } = unpackGroupOrder(packedOrder);
    return {
      biometric: {
        entryId,
        metricId,
        unitId,
        amount,
        group,
        order,
        time: timeRes.time,
        seconds: timeRes.seconds,
        userId,
        meta: metaRef.value,
        externalId: externalIdRef.value,
        source: sourceRef.value,
        shortVal: shortRes.shortVal,
        extraIntObj: intObjRes.intVal,
        field9,
        field10,
      },
      nextIdx: p - 2,
    };
  };

  const servings: DayServingRef[] = [];
  const exercises: DayExerciseRef[] = [];
  const biometrics: DayBiometricRef[] = [];
  const notes: DayNoteRef[] = [];
  let idx = payloadEnd;
  while (idx >= 6) {
    if (servingTypeIdx > 0 && arr[idx] === servingTypeIdx) {
      const parsed = tryReadServingAt(idx);
      if (parsed) {
        servings.push(parsed.serving);
        idx = parsed.nextIdx;
        continue;
      }
    } else if (exerciseTypeIdx > 0 && arr[idx] === exerciseTypeIdx) {
      const parsed = tryReadExerciseAt(idx);
      if (parsed) {
        exercises.push(parsed.exercise);
        idx = parsed.nextIdx;
        continue;
      }
    } else if (biometricTypeIdx > 0 && arr[idx] === biometricTypeIdx) {
      const parsed = tryReadBiometricAt(idx);
      if (parsed) {
        biometrics.push(parsed.biometric);
        idx = parsed.nextIdx;
        continue;
      }
    } else if (noteTypeIdx > 0 && arr[idx] === noteTypeIdx) {
      const parsed = tryReadNoteAt(idx);
      if (parsed) {
        notes.push(parsed.note);
        idx = parsed.nextIdx;
        continue;
      }
    }
    idx -= 1;
  }

  return {
    date: dayInfoDate,
    isComplete: dayInfoComplete,
    servings,
    exercises,
    biometrics,
    notes,
  };
}

/**
 * Extracts a compact, cacheable `CachedFoodNutrientProfile` (including serving
 * measures when present) from Cronometer's `/api/v3/food/{foodId}` JSON payload.
 */
export function extractFoodNutrientProfile(
  rawFoodJson: unknown,
  nowMs: number = Date.now()
): CachedFoodNutrientProfile | null {
  if (!rawFoodJson || typeof rawFoodJson !== 'object' || Array.isArray(rawFoodJson)) {
    return null;
  }
  const obj = rawFoodJson as Record<string, unknown>;
  const foodId = typeof obj.id === 'number' ? Math.trunc(obj.id) : NaN;
  if (!Number.isInteger(foodId) || foodId <= 0) return null;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';

  const nutrients: Record<number, number> = {};
  if (Array.isArray(obj.nutrients)) {
    for (const item of obj.nutrients) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'number' ? Math.trunc(rec.id) : NaN;
      const amount = typeof rec.amount === 'number' ? rec.amount : Number(rec.amount);
      if (Number.isInteger(id) && Number.isFinite(amount)) {
        nutrients[id] = amount;
      }
    }
  }

  const measures: NonNullable<CachedFoodNutrientProfile['measures']> = [];
  if (Array.isArray(obj.measures)) {
    for (const rawMeasure of obj.measures) {
      if (!rawMeasure || typeof rawMeasure !== 'object' || Array.isArray(rawMeasure)) continue;
      const m = rawMeasure as Record<string, unknown>;
      const id = typeof m.id === 'number' ? Math.trunc(m.id) : NaN;
      const mName = typeof m.name === 'string' ? m.name.trim() : '';
      if (!Number.isInteger(id) || id < 0 || !mName) continue;
      const entry: NonNullable<CachedFoodNutrientProfile['measures']>[number] = { id, name: mName };
      if (typeof m.value === 'number' && Number.isFinite(m.value)) {
        entry.value = m.value;
      }
      if (typeof m.amount === 'number' && Number.isFinite(m.amount)) {
        entry.amount = m.amount;
      }
      if (typeof m.hidden === 'boolean') {
        entry.hidden = m.hidden;
      }
      measures.push(entry);
    }
  }

  return {
    foodId,
    name,
    nutrients,
    ...(Array.isArray(obj.measures) ? { measures } : {}),
    cachedAt: nowMs,
  };
}

function hasNutrientId(nutrients: Record<number, number>, id: number): boolean {
  return Object.prototype.hasOwnProperty.call(nutrients, id) && Number.isFinite(nutrients[id]);
}

/**
 * Resolves a single nutrient's amount per 100 base units from a cached food profile,
 * handling derived totals (Net Carbs, Omega-3, Omega-6) and unit conversions (Vitamin D).
 */
export function resolveFoodNutrientPer100(
  entry: NutrientCatalogEntry,
  unit: string,
  nutrients: Record<number, number>
): number {
  if (entry.key === 'net_carbs') {
    if (hasNutrientId(nutrients, -1205)) return nutrients[-1205];
    const carbs = nutrients[205] ?? 0;
    const fiber = nutrients[291] ?? 0;
    const sugarAlcohol = nutrients[10009] ?? 0;
    const allulose = nutrients[10010] ?? 0;
    return Math.max(0, carbs - fiber - sugarAlcohol - allulose);
  }

  if (entry.key === 'omega_3') {
    if (hasNutrientId(nutrients, 10001)) return nutrients[10001];
    let sum = 0;
    for (const id of OMEGA_3_COMPONENT_IDS) {
      sum += nutrients[id] ?? 0;
    }
    return sum;
  }

  if (entry.key === 'omega_6') {
    if (hasNutrientId(nutrients, 10002)) return nutrients[10002];
    let sum = 0;
    for (const id of OMEGA_6_COMPONENT_IDS) {
      sum += nutrients[id] ?? 0;
    }
    return sum;
  }

  if (entry.key === 'vitamin_d') {
    if (unit === 'µg') {
      if (hasNutrientId(nutrients, 328)) return nutrients[328];
      if (hasNutrientId(nutrients, 324)) return nutrients[324] / VITAMIN_D_IU_PER_UG;
      return 0;
    }
    if (hasNutrientId(nutrients, 324)) return nutrients[324];
    if (hasNutrientId(nutrients, 328)) return nutrients[328] * VITAMIN_D_IU_PER_UG;
    return 0;
  }

  const apiId = resolveNutrientApiId(entry, unit);
  return hasNutrientId(nutrients, apiId) ? nutrients[apiId] : 0;
}

/** Classifies a nutrient's consumed total against its configured RDA and Maximum thresholds. */
export function evaluateNutrientBarStatus(
  amount: number,
  rda: number | null,
  max: number | null
): { percentRda: number | null; barPercent: number; status: NutrientBarStatus } {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const hasRda = rda !== null && Number.isFinite(rda) && rda > 0;
  const percentRda = hasRda ? (safeAmount / rda) * 100 : null;

  if (max !== null && Number.isFinite(max) && safeAmount > max) {
    return {
      percentRda,
      barPercent: 100,
      status: 'overMax',
    };
  }

  if (percentRda !== null) {
    return {
      percentRda,
      barPercent: Math.max(0, Math.min(100, percentRda)),
      status: percentRda >= 100 ? 'met' : 'under',
    };
  }

  return {
    percentRda: null,
    barPercent: 0,
    status: 'noTarget',
  };
}

/**
 * Computes first-principles daily nutrient totals across the five groups
 * in the user's preferred card order from the day's servings and cached
 * `/api/v3/food/{foodId}` profiles.
 */
export function computeDayNutrientSummary(
  servings: readonly DayServingRef[],
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>,
  nutrientPrefs: DayViewNutrientPreferences,
  groupOrder?: readonly NutrientGroupId[]
): DayNutrientsComputation {
  const uniqueIds = new Set<number>();
  const missingSet = new Set<number>();

  for (const serving of servings) {
    uniqueIds.add(serving.foodId);
    if (!profilesById.has(serving.foodId)) {
      missingSet.add(serving.foodId);
    }
  }

  const orderedGroups = getOrderedNutrientGroups(groupOrder);
  const groups: ComputedNutrientGroupCard[] = [];

  for (const groupMeta of orderedGroups) {
    const entries = getNutrientsByGroup(groupMeta.id);
    const rows: ComputedNutrientRow[] = [];

    for (const entry of entries) {
      const pref = nutrientPrefs[entry.key];
      if (!pref?.enabled) continue;

      let total = 0;
      for (const serving of servings) {
        const profile = profilesById.get(serving.foodId);
        if (!profile) continue;
        const per100 = resolveFoodNutrientPer100(entry, pref.unit, profile.nutrients);
        if (per100 !== 0 && Number.isFinite(serving.quantity)) {
          total += per100 * (serving.quantity / 100);
        }
      }

      const safeTotal = Math.max(0, total);
      const { percentRda, barPercent, status } = evaluateNutrientBarStatus(
        safeTotal,
        pref.rda,
        pref.max
      );

      rows.push({
        key: entry.key,
        name: entry.name,
        group: entry.group,
        indent: entry.indent,
        amount: safeTotal,
        unit: pref.unit,
        rda: pref.rda,
        max: pref.max,
        percentRda,
        barPercent,
        status,
      });
    }

    if (rows.length > 0) {
      groups.push({
        id: groupMeta.id,
        label: groupMeta.label,
        rows,
      });
    }
  }

  return {
    groups,
    servingCount: servings.length,
    uniqueFoodCount: uniqueIds.size,
    missingFoodIds: Array.from(missingSet),
  };
}

interface NormalizedFoodBucket {
  id: string;
  foodId: number;
  foodName: string;
  servingCount: number;
  times: string[];
  grams: number;
  profile: CachedFoodNutrientProfile;
}

function buildFoodBuckets(
  servings: readonly DayServingRef[],
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>,
  mode: NutrientBreakdownMode
): { buckets: NormalizedFoodBucket[]; missingFoodIds: number[] } {
  const missingSet = new Set<number>();
  const buckets: NormalizedFoodBucket[] = [];

  if (mode === 'grouped') {
    const byFoodId = new Map<number, NormalizedFoodBucket>();
    for (const serving of servings) {
      const profile = profilesById.get(serving.foodId);
      if (!profile) {
        missingSet.add(serving.foodId);
        continue;
      }
      const grams = Number.isFinite(serving.quantity) ? Math.max(0, serving.quantity) : 0;
      let bucket = byFoodId.get(serving.foodId);
      if (!bucket) {
        bucket = {
          id: `food:${serving.foodId}`,
          foodId: serving.foodId,
          foodName: profile.name || `Food #${serving.foodId}`,
          servingCount: 0,
          times: [],
          grams: 0,
          profile,
        };
        byFoodId.set(serving.foodId, bucket);
        buckets.push(bucket);
      }
      bucket.servingCount += 1;
      bucket.grams += grams;
      if (serving.time && !bucket.times.includes(serving.time)) {
        bucket.times.push(serving.time);
      }
    }
    for (const bucket of buckets) {
      bucket.times.sort();
    }
  } else {
    servings.forEach((serving, idx) => {
      const profile = profilesById.get(serving.foodId);
      if (!profile) {
        missingSet.add(serving.foodId);
        return;
      }
      const grams = Number.isFinite(serving.quantity) ? Math.max(0, serving.quantity) : 0;
      buckets.push({
        id: serving.servingId ? `srv:${serving.servingId}:${idx}` : `srv:${serving.foodId}:${idx}`,
        foodId: serving.foodId,
        foodName: profile.name || `Food #${serving.foodId}`,
        servingCount: 1,
        times: serving.time ? [serving.time] : [],
        grams,
        profile,
      });
    });
  }

  return { buckets, missingFoodIds: Array.from(missingSet) };
}

/**
 * Computes every contributing food's (or individual serving's) exact first-principles
 * contribution to a single nutrient, sorted descending by contribution.
 */
export function computeNutrientBreakdown(params: {
  nutrientKey: string;
  servings: readonly DayServingRef[];
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  nutrientPrefs: DayViewNutrientPreferences;
  mode?: NutrientBreakdownMode;
  includeZeroContributors?: boolean;
}): NutrientBreakdownResult | null {
  const entry = getNutrientCatalogEntry(params.nutrientKey);
  if (!entry) return null;

  const mode: NutrientBreakdownMode = params.mode ?? 'grouped';
  const pref = params.nutrientPrefs[entry.key] ?? {
    enabled: entry.defaultEnabled,
    rda: entry.defaultRda,
    max: entry.defaultMax,
    unit: entry.defaultUnit,
  };

  const { buckets, missingFoodIds } = buildFoodBuckets(params.servings, params.profilesById, mode);

  let totalAmount = 0;
  let totalGrams = 0;
  const rawRows: Array<{ bucket: NormalizedFoodBucket; amount: number }> = [];

  for (const bucket of buckets) {
    const per100 = resolveFoodNutrientPer100(entry, pref.unit, bucket.profile.nutrients);
    const amount = Math.max(0, per100 * (bucket.grams / 100));
    totalAmount += amount;
    totalGrams += bucket.grams;
    if (params.includeZeroContributors || amount > 1e-9) {
      rawRows.push({ bucket, amount });
    }
  }

  const safeTotal = Math.max(0, totalAmount);
  const { percentRda, barPercent, status } = evaluateNutrientBarStatus(
    safeTotal,
    pref.rda,
    pref.max
  );

  const rows: NutrientFoodContribution[] = rawRows
    .map(({ bucket, amount }) => ({
      id: bucket.id,
      foodId: bucket.foodId,
      foodName: bucket.foodName,
      servingCount: bucket.servingCount,
      times: bucket.times,
      grams: bucket.grams,
      amount,
      percentOfTotal: safeTotal > 1e-9 ? (amount / safeTotal) * 100 : null,
      percentOfRda: pref.rda !== null && pref.rda > 0 ? (amount / pref.rda) * 100 : null,
    }))
    .sort((a, b) => {
      if (b.amount !== a.amount) return b.amount - a.amount;
      if (b.grams !== a.grams) return b.grams - a.grams;
      return a.foodName.localeCompare(b.foodName, undefined, { sensitivity: 'base' });
    });

  return {
    nutrient: {
      key: entry.key,
      name: entry.name,
      group: entry.group,
      indent: entry.indent,
      amount: safeTotal,
      unit: pref.unit,
      rda: pref.rda,
      max: pref.max,
      percentRda,
      barPercent,
      status,
    },
    mode,
    rows,
    totalGrams,
    totalAmount: safeTotal,
    missingFoodIds,
  };
}

/**
 * Computes a complete Foods x Nutrients matrix for either one nutrient group or all
 * enabled groups, optionally filtering totals by `includedRowIds` for live "what-if" analysis.
 */
export function computeNutrientGroupMatrix(params: {
  scope: NutrientGroupId | 'all';
  servings: readonly DayServingRef[];
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  nutrientPrefs: DayViewNutrientPreferences;
  groupOrder?: readonly NutrientGroupId[];
  mode?: NutrientBreakdownMode;
  includedRowIds?: ReadonlySet<string> | null;
  excludedRowIds?: ReadonlySet<string> | null;
}): NutrientGroupMatrixResult {
  const mode: NutrientBreakdownMode = params.mode ?? 'grouped';
  const orderedGroups = getOrderedNutrientGroups(params.groupOrder);
  const targetGroups =
    params.scope === 'all'
      ? orderedGroups
      : orderedGroups.filter((g) => g.id === params.scope);

  const label =
    params.scope === 'all'
      ? 'All Nutrients'
      : targetGroups[0]?.label ?? params.scope;

  const activeEntries: NutrientCatalogEntry[] = [];
  for (const group of targetGroups) {
    for (const entry of getNutrientsByGroup(group.id)) {
      if (params.nutrientPrefs[entry.key]?.enabled) {
        activeEntries.push(entry);
      }
    }
  }

  const { buckets, missingFoodIds } = buildFoodBuckets(params.servings, params.profilesById, mode);
  const totalsByKey = new Map<string, number>(activeEntries.map((e) => [e.key, 0]));
  let totalGrams = 0;

  const rows: NutrientMatrixFoodRow[] = buckets.map((bucket) => {
    const isIncluded =
      (!params.includedRowIds || params.includedRowIds.has(bucket.id)) &&
      (!params.excludedRowIds || !params.excludedRowIds.has(bucket.id));
    if (isIncluded) {
      totalGrams += bucket.grams;
    }
    const values: Record<string, number> = {};
    for (const entry of activeEntries) {
      const pref = params.nutrientPrefs[entry.key];
      const unit = pref?.unit ?? entry.defaultUnit;
      const per100 = resolveFoodNutrientPer100(entry, unit, bucket.profile.nutrients);
      const amount = Math.max(0, per100 * (bucket.grams / 100));
      values[entry.key] = amount;
      if (isIncluded) {
        totalsByKey.set(entry.key, (totalsByKey.get(entry.key) ?? 0) + amount);
      }
    }
    return {
      id: bucket.id,
      foodId: bucket.foodId,
      foodName: bucket.foodName,
      servingCount: bucket.servingCount,
      times: bucket.times,
      grams: bucket.grams,
      values,
    };
  });

  const nutrients: ComputedNutrientRow[] = activeEntries.map((entry) => {
    const pref = params.nutrientPrefs[entry.key] ?? {
      enabled: entry.defaultEnabled,
      rda: entry.defaultRda,
      max: entry.defaultMax,
      unit: entry.defaultUnit,
    };
    const safeTotal = Math.max(0, totalsByKey.get(entry.key) ?? 0);
    const { percentRda, barPercent, status } = evaluateNutrientBarStatus(
      safeTotal,
      pref.rda,
      pref.max
    );
    return {
      key: entry.key,
      name: entry.name,
      group: entry.group,
      indent: entry.indent,
      amount: safeTotal,
      unit: pref.unit,
      rda: pref.rda,
      max: pref.max,
      percentRda,
      barPercent,
      status,
    };
  });

  return {
    scope: params.scope,
    label,
    mode,
    nutrients,
    rows,
    totalGrams,
    missingFoodIds,
  };
}

const NUTRIENT_QTY_FMT_0 = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const NUTRIENT_QTY_FMT_1 = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});
const NUTRIENT_QTY_FMT_2 = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Formats a computed nutrient quantity cleanly for compact card tables. */
export function formatNutrientQuantity(amount: number): string {
  if (!Number.isFinite(amount) || Math.abs(amount) < 0.005) return '0';
  if (amount < 1) {
    const rounded = Math.round(amount * 100) / 100;
    return NUTRIENT_QTY_FMT_2.format(rounded);
  }
  const rounded = Math.round(amount * 10) / 10;
  return Number.isInteger(rounded)
    ? NUTRIENT_QTY_FMT_0.format(rounded)
    : NUTRIENT_QTY_FMT_1.format(rounded);
}

/** Formats a % RDA value as a rounded integer percentage (or "—" when no RDA is configured). */
export function formatNutrientPercent(percentRda: number | null): string {
  if (percentRda === null || !Number.isFinite(percentRda)) return '—';
  return `${Math.round(percentRda)}%`;
}
