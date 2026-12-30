// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer Exercise GWT-RPC v7 protocol helpers for parsing the
 * `getAllActivities` activity/MET catalog, computing MET calorie burn, and building
 * `addExercise`, `editExercise`, and `removeExercise` payloads.
 * Docs:
 * - GWT-RPC Wire Protocol: https://www.gwtproject.org/doc/latest/DevGuideServerCommunication.html
 */

import { ValidationError } from '../../shared/errors.ts';
import {
  CRONOMETER_MODULE_BASE,
  CRONOMETER_RPC_SERVICE,
  DEFAULT_DAY_TYPE,
  DEFAULT_EXERCISE_TYPE,
  DEFAULT_GWT_STRONG_NAME,
  DEFAULT_SHORT_TYPE,
  DEFAULT_TIME_TYPE,
  escapeGwtRpcString,
  packGroupOrder,
  parseAddEntryIdResponse,
} from './rpcCore.ts';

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
  return parseAddEntryIdResponse(responseText);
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
