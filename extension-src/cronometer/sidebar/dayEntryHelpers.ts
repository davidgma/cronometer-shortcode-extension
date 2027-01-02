// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure helper functions shared across Day Entry CRUD, Transfer/Clipboard,
 * and Sidebar controllers for optimistic timestamps, amount label parsing, meal
 * group option resolution, entry kind nouns, temp-ID cache replacement, and
 * `updateOrders` RPC payload mapping.
 * Docs:
 * - MDN Intl & Date: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date
 * - TypeScript Discriminated Unions: https://www.typescriptlang.org/docs/handbook/2/narrowing.html#discriminated-unions
 */

import { CachedFoodNutrientProfile } from '../../infrastructure/foodNutrientCache.ts';
import { CalendarDate } from '../calendarPanel.ts';
import {
  matchDayRowsToOrderedEntries,
  parseServingTimeParts,
  UnifiedOrderChange,
} from '../dayServingTransfer.ts';
import { CronometerDaySyncPort, DayDiarySnapshot, DayFoodItem } from '../daySyncController.ts';
import { formatCompactMetric } from '../dayView.ts';
import { getCronometerPageDateStr } from '../diaryExporter.ts';
import {
  buildDayMealGroupOptions,
  DayMealGroupOption,
  scrapeDomMealGroupNames,
} from '../directApiClient.ts';
import {
  BiometricCatalogData,
  parseYyyyMmDdParts,
  UpdateOrdersEntryInput,
} from '../directRpcProtocol.ts';
import {
  DayBiometricRef,
  DayExerciseRef,
  DayNoteRef,
  DayOrderedEntryRef,
  DayServingRef,
} from '../nutrientEngine.ts';

export interface CachedDayEntriesBundle {
  servings: DayServingRef[];
  exercises: DayExerciseRef[];
  biometrics: DayBiometricRef[];
  notes: DayNoteRef[];
}

/** Reads all four captured day-entry caches (servings, exercises, biometrics, notes) with fallback arrays. */
export function readDayEntryCaches(
  daySync: CronometerDaySyncPort,
  isoDate: string,
  fallback?: Partial<CachedDayEntriesBundle>
): CachedDayEntriesBundle {
  return {
    servings: daySync.getCapturedServings(isoDate) ?? (fallback?.servings ? [...fallback.servings] : []),
    exercises:
      daySync.getCapturedExercises(isoDate) ?? (fallback?.exercises ? [...fallback.exercises] : []),
    biometrics:
      daySync.getCapturedBiometrics(isoDate) ??
      (fallback?.biometrics ? [...fallback.biometrics] : []),
    notes: daySync.getCapturedNotes(isoDate) ?? (fallback?.notes ? [...fallback.notes] : []),
  };
}

/** Persists any subset of the four captured day-entry caches into `daySync`. */
export function writeDayEntryCaches(
  daySync: CronometerDaySyncPort,
  isoDate: string,
  entries: Partial<CachedDayEntriesBundle>
): void {
  if (entries.servings !== undefined) {
    daySync.setCapturedServings(isoDate, entries.servings);
  }
  if (entries.exercises !== undefined) {
    daySync.setCapturedExercises(isoDate, entries.exercises);
  }
  if (entries.biometrics !== undefined) {
    daySync.setCapturedBiometrics(isoDate, entries.biometrics);
  }
  if (entries.notes !== undefined) {
    daySync.setCapturedNotes(isoDate, entries.notes);
  }
}

/**
 * Re-matches every row in `snapshot.foods` against the latest day-entry caches
 * and returns a lookup from `DayOrderedEntryRef.key` (e.g. `food:<id>`, `note:<id>`)
 * to its current live row index so delayed modal submits never target a stale row.
 */
export function mapLiveRowIndicesByEntryKey(params: {
  snapshot: DayDiarySnapshot;
  entries: CachedDayEntriesBundle;
  profilesById?: ReadonlyMap<number, CachedFoodNutrientProfile>;
  biometricCatalog?: BiometricCatalogData | null;
  mealGroups: readonly DayMealGroupOption[];
}): Map<string, number> {
  const { snapshot, entries, profilesById, biometricCatalog, mealGroups } = params;
  const out = new Map<string, number>();
  if (snapshot.foods.length === 0) return out;
  const allIndices = snapshot.foods.map((_, idx) => idx);
  const matched = matchDayRowsToOrderedEntries({
    foods: snapshot.foods,
    rowIndices: allIndices,
    servings: entries.servings,
    exercises: entries.exercises,
    biometrics: entries.biometrics,
    notes: entries.notes,
    profilesById: profilesById ?? new Map(),
    biometricCatalog,
    mealGroupIndexByName: buildMealGroupIndexByName(mealGroups),
  });
  for (const [rowIdx, ref] of matched.entries()) {
    out.set(ref.key, rowIdx);
  }
  return out;
}

/**
 * Resolves the live row index for a single target entry key against the latest
 * snapshot, returning `-1` if the entry is no longer present.
 */
export function resolveLiveRowIndexForEntryKey(params: {
  snapshot: DayDiarySnapshot;
  entries: CachedDayEntriesBundle;
  profilesById?: ReadonlyMap<number, CachedFoodNutrientProfile>;
  biometricCatalog?: BiometricCatalogData | null;
  mealGroups: readonly DayMealGroupOption[];
  targetKey: string;
}): number {
  const map = mapLiveRowIndicesByEntryKey(params);
  return map.get(params.targetKey) ?? -1;
}

/** Formats hour/minute integers as zero-padded `HH:MM`, or empty string when unset. */
export function formatOptimisticTime(hour: number | null, minute: number | null): string {
  if (hour === null || minute === null || !Number.isFinite(hour) || !Number.isFinite(minute)) {
    return '';
  }
  return `${String(Math.max(0, Math.min(23, Math.trunc(hour)))).padStart(2, '0')}:${String(
    Math.max(0, Math.min(59, Math.trunc(minute)))
  ).padStart(2, '0')}`;
}

/** Extracts numeric quantity and unit string from a display amount label (e.g. `"120 g"`). */
export function parseAmountLabelParts(
  label: string,
  fallbackQuantity: number
): { weight: number | null; weightType: string } {
  const trimmed = String(label || '').trim();
  const match = trimmed.match(/^(-?\d+(?:[.,]\d+)?)\s*(.*)$/);
  if (match) {
    const num = Number.parseFloat(match[1].replace(/,/g, ''));
    if (Number.isFinite(num)) {
      return { weight: num, weightType: match[2].trim() || 'g' };
    }
  }
  return {
    weight: Number.isFinite(fallbackQuantity) ? fallbackQuantity : null,
    weightType: 'g',
  };
}

/** Formats a Day View row's amount for clipboard entries and confirmation/transfer previews. */
export function formatFoodRowAmountLabel(item: DayFoodItem): string {
  if ((item.kind ?? 'food') === 'note') return 'Note';
  return item.weight !== null
    ? `${formatCompactMetric(item.weight)}${item.weightType ? ` ${item.weightType}` : ''}`
    : '';
}

/** Finds a meal group option matching a group label case-insensitively. */
export function resolveMealGroupOptionByName(
  mealGroups: readonly DayMealGroupOption[],
  groupName?: string | null
): DayMealGroupOption | null {
  const clean = (groupName ?? '').trim().toLowerCase();
  if (!clean) return null;
  return mealGroups.find((g) => g.label.trim().toLowerCase() === clean) ?? null;
}

/** Builds a lowercase group-name -> Cronometer group-index lookup map. */
export function buildMealGroupIndexByName(
  mealGroups: readonly DayMealGroupOption[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const grp of mealGroups) {
    map.set(grp.label.trim().toLowerCase(), grp.index);
  }
  return map;
}

/**
 * Builds meal group options for a given day, enriching from the live Cronometer DOM
 * when the target date matches the currently displayed Cronometer diary page.
 */
export function buildDayMealGroupOptionsWithDom(
  date: CalendarDate,
  snapshot: DayDiarySnapshot | null,
  servings: Parameters<typeof buildDayMealGroupOptions>[1],
  knownDiaryGroups: readonly string[],
  captureKnownDiaryGroups: (groups: string[], persist: boolean) => void,
  groupBaseOffset?: 0 | 1 | null
): DayMealGroupOption[] {
  let domGroupNames: string[] = [];
  if (typeof document !== 'undefined') {
    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
  }
  captureKnownDiaryGroups(domGroupNames, false);
  return buildDayMealGroupOptions(
    snapshot,
    servings,
    domGroupNames,
    knownDiaryGroups,
    groupBaseOffset
  );
}

/**
 * Resolves the default meal group index for Add modals:
 * explicit right-clicked group > currently selected empty/row group > last-used group > first group.
 */
export function resolveDefaultAddGroupIndex(
  mealGroups: readonly DayMealGroupOption[],
  explicitGroupName: string | undefined,
  selectedGroupName: string | null,
  lastGroup: number | null | undefined
): number {
  const findGroupIndexByName = (name: string | null | undefined): number | null => {
    const normalized = (name ?? '').trim().toLowerCase();
    if (!normalized) return null;
    const hit = mealGroups.find((g) => g.label.trim().toLowerCase() === normalized);
    return hit ? hit.index : null;
  };
  return (
    findGroupIndexByName(explicitGroupName) ??
    findGroupIndexByName(selectedGroupName) ??
    (typeof lastGroup === 'number' && mealGroups.some((g) => g.index === lastGroup)
      ? lastGroup
      : (mealGroups[0]?.index ?? 0))
  );
}

/** Summarizes homogeneous vs mixed diary entry kinds for user-facing modals and toasts. */
export function describeMatchedEntryKinds(entries: readonly DayOrderedEntryRef[]): {
  foodCount: number;
  exerciseCount: number;
  biometricCount: number;
  noteCount: number;
  onlyFoods: boolean;
  onlyExercises: boolean;
  onlyBiometrics: boolean;
  onlyNotes: boolean;
  itemNounSingular: string;
  itemNounPlural: string;
} {
  let foodCount = 0;
  let exerciseCount = 0;
  let biometricCount = 0;
  let noteCount = 0;
  for (const entry of entries) {
    if (entry.kind === 'food') foodCount += 1;
    else if (entry.kind === 'exercise') exerciseCount += 1;
    else if (entry.kind === 'biometric') biometricCount += 1;
    else noteCount += 1;
  }
  const onlyFoods = exerciseCount === 0 && biometricCount === 0 && noteCount === 0;
  const onlyExercises = foodCount === 0 && biometricCount === 0 && noteCount === 0;
  const onlyBiometrics = foodCount === 0 && exerciseCount === 0 && noteCount === 0;
  const onlyNotes = foodCount === 0 && exerciseCount === 0 && biometricCount === 0;

  const itemNounSingular = onlyFoods
    ? 'food'
    : onlyExercises
      ? 'exercise'
      : onlyBiometrics
        ? 'biometric'
        : onlyNotes
          ? 'note'
          : 'item';
  const itemNounPlural = onlyFoods
    ? 'foods'
    : onlyExercises
      ? 'exercises'
      : onlyBiometrics
        ? 'biometrics'
        : onlyNotes
          ? 'notes'
          : 'items';

  return {
    foodCount,
    exerciseCount,
    biometricCount,
    noteCount,
    onlyFoods,
    onlyExercises,
    onlyBiometrics,
    onlyNotes,
    itemNounSingular,
    itemNounPlural,
  };
}

/** Maps unified move/reorder diffs into Cronometer's atomic `updateOrders` GWT-RPC payload. */
export function buildUpdateOrdersPayload(
  changes: readonly UnifiedOrderChange[],
  resolveServingId: (id: string) => string
): UpdateOrdersEntryInput[] {
  const orderPayload: UpdateOrdersEntryInput[] = [];
  for (const change of changes) {
    const entry = change.entry;
    if (entry.kind === 'food') {
      const s = entry.serving;
      const parsedTime = parseServingTimeParts(s.time, s.seconds ?? 0);
      orderPayload.push({
        kind: 'serving',
        servingId: resolveServingId(s.servingId),
        foodId: s.foodId,
        measureId: s.measureId,
        quantity: s.quantity,
        group: change.newGroup,
        order: change.newOrder,
        hour: parsedTime?.hour ?? null,
        minute: parsedTime?.minute ?? null,
        second: parsedTime?.second ?? null,
        translationId: s.translationId ?? 0,
        shortVal: s.shortVal ?? 0,
        flag1: s.flag1,
        flag2: s.flag2,
      });
    } else if (entry.kind === 'exercise') {
      const ex = entry.exercise;
      const parsedTime = parseServingTimeParts(ex.time, ex.seconds ?? 0);
      orderPayload.push({
        kind: 'exercise',
        entryId: resolveServingId(ex.entryId),
        activityId: ex.activityId,
        categoryId: ex.categoryId,
        extraInt: ex.extraInt,
        calories: ex.calories,
        field7: ex.field7,
        field8: ex.field8,
        minutes: ex.minutes,
        name: ex.name,
        group: change.newGroup,
        order: change.newOrder,
        source: ex.source,
        hour: parsedTime?.hour ?? null,
        minute: parsedTime?.minute ?? null,
        second: parsedTime?.second ?? null,
        weight: ex.weight,
        shortVal: ex.shortVal ?? 0,
      });
    } else if (entry.kind === 'biometric') {
      const bio = entry.biometric;
      const parsedTime = parseServingTimeParts(bio.time, bio.seconds ?? 0);
      orderPayload.push({
        kind: 'biometric',
        entryId: resolveServingId(bio.entryId),
        metricId: bio.metricId,
        unitId: bio.unitId,
        amount: bio.amount,
        group: change.newGroup,
        order: change.newOrder,
        hour: parsedTime?.hour ?? null,
        minute: parsedTime?.minute ?? null,
        second: parsedTime?.second ?? null,
        meta: bio.meta,
        externalId: bio.externalId,
        source: bio.source,
        shortVal: bio.shortVal ?? 0,
        extraIntObj: bio.extraIntObj,
        field9: bio.field9,
        field10: bio.field10,
      });
    } else {
      const n = entry.note;
      const parsedTime = parseServingTimeParts(n.time, n.seconds ?? 0);
      orderPayload.push({
        kind: 'note',
        entryId: resolveServingId(n.entryId),
        metadata: n.metadata,
        text: n.text,
        group: change.newGroup,
        order: change.newOrder,
        hour: parsedTime?.hour ?? null,
        minute: parsedTime?.minute ?? null,
        second: parsedTime?.second ?? null,
        shortVal: n.shortVal ?? 0,
      });
    }
  }
  return orderPayload;
}

/** Replaces a temporary `__pending_*` entry ID in the matching DaySync cache once confirmed. */
export function replaceTempEntryIdInCache(
  daySync: CronometerDaySyncPort,
  kind: 'serving' | 'note' | 'exercise' | 'biometric',
  isoDate: string,
  tempId: string,
  realId: string
): void {
  if (kind === 'serving') {
    const current = daySync.getCapturedServings(isoDate);
    if (!current) return;
    let changed = false;
    const next = current.map((s) => {
      if (s.servingId === tempId) {
        changed = true;
        return { ...s, servingId: realId };
      }
      return s;
    });
    if (changed) daySync.setCapturedServings(isoDate, next);
    return;
  }

  if (kind === 'note') {
    const current = daySync.getCapturedNotes(isoDate);
    if (!current) return;
    let changed = false;
    const next = current.map((n) => {
      if (n.entryId === tempId) {
        changed = true;
        return { ...n, entryId: realId };
      }
      return n;
    });
    if (changed) daySync.setCapturedNotes(isoDate, next);
    return;
  }

  if (kind === 'exercise') {
    const current = daySync.getCapturedExercises(isoDate);
    if (!current) return;
    let changed = false;
    const next = current.map((ex) => {
      if (ex.entryId === tempId) {
        changed = true;
        return { ...ex, entryId: realId };
      }
      return ex;
    });
    if (changed) daySync.setCapturedExercises(isoDate, next);
    return;
  }

  const current = daySync.getCapturedBiometrics(isoDate);
  if (!current) return;
  let changed = false;
  const next = current.map((bio) => {
    if (bio.entryId === tempId) {
      changed = true;
      return { ...bio, entryId: realId };
    }
    return bio;
  });
  if (changed) daySync.setCapturedBiometrics(isoDate, next);
}
