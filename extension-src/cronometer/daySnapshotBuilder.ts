// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure domain builder converting Cronometer GWT-RPC `getDayInfo`
 * responses + cached food profiles/measures + biometric catalog into a full
 * `DayDiarySnapshot`, allowing Day View tabs to open any date directly via
 * read-only RPC without navigating or mutating Cronometer's underlying DOM tab.
 * Docs:
 * - GWT-RPC Wire Protocol: https://www.gwtproject.org/doc/latest/DevGuideServerCommunication.html
 * - MDN Map: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map
 */

import type {
  CachedFoodMeasure,
  CachedFoodNutrientProfile,
} from '../infrastructure/foodNutrientCache.ts';
import { CalendarDate, toIsoDateKey } from './calendarPanel.ts';
import { computeMacrosFromServings } from './daySelection.ts';
import { buildDayOrderedEntryRefs } from './dayServingTransfer.ts';
import type { DayDiarySnapshot, DayFoodItem } from './daySyncController.ts';
import { rebuildDaySnapshotTotals } from './daySyncQueue.ts';
import {
  computeDisplayQuantityFromBaseGrams,
  computeFoodServingPreview,
  detectDiaryGroupBaseOffset,
} from './directApiClient.ts';
import {
  BiometricCatalogData,
  normalizeBiometricUnitLabel,
} from './directRpcProtocol.ts';
import type {
  DayServingRef,
  ParsedDayInfoResponse,
} from './nutrientEngine.ts';
import type { MacroTargetsSnapshot } from './types.ts';

const EMPTY_MACROS: MacroTargetsSnapshot = {
  fatPercent: '0%',
  carbsPercent: '0%',
  proteinPercent: '0%',
  saturatedFat: '0g',
};

const KJ_PER_KCAL = 4.184;

export interface BuildDaySnapshotFromRpcParams {
  date: CalendarDate;
  dayInfo: ParsedDayInfoResponse;
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  knownDiaryGroups?: readonly string[];
  groupBaseOffset?: 0 | 1 | null;
  biometricCatalog?: BiometricCatalogData | null;
  calorieTargetKcal?: number | null;
  defaultCalorieUnit?: string;
}

/** Deduplicates and trims a list of diary group names while preserving order. */
function normalizeGroupNames(names: readonly string[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of names ?? []) {
    const label = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

/**
 * Resolves Cronometer's 0-based `group` integer to its user-facing meal group label.
 * Defaults to direct 0-based indexing (`0` -> `knownGroups[0]`, `1` -> `knownGroups[1]`, ...)
 * to match Cronometer's custom diary groups and `buildDayMealGroupOptions`. Pass `baseOffset = 1`
 * only for accounts with a hidden `Uncategorized` group at index `0`.
 */
export function resolveDiaryGroupLabelByIndex(
  groupIndex: number,
  knownGroups: readonly string[] = [],
  baseOffset: 0 | 1 = 0
): string {
  const cleanGroups = normalizeGroupNames(knownGroups);
  const safeIndex = Number.isInteger(groupIndex) && groupIndex >= 0 ? groupIndex : 0;

  if (cleanGroups.length === 0) {
    return safeIndex === 0 ? '' : `Group ${safeIndex + 1}`;
  }

  const firstIsUncategorized = cleanGroups[0].toLowerCase() === 'uncategorized';
  if (firstIsUncategorized || baseOffset === 0) {
    if (safeIndex < cleanGroups.length) {
      return cleanGroups[safeIndex];
    }
    return `Group ${safeIndex + 1}`;
  }

  if (safeIndex === 0) {
    return 'Uncategorized';
  }
  if (safeIndex - 1 < cleanGroups.length) {
    return cleanGroups[safeIndex - 1];
  }
  return `Group ${safeIndex + 1}`;
}

/**
 * Returns unique positive `foodId`s from `servings` whose cached profile is either
 * absent or predates measure caching (`profile.measures === undefined`) so the caller
 * can hydrate them once via `/api/v3/food/{foodId}`.
 */
export function findFoodIdsNeedingProfileOrMeasures(
  servings: readonly DayServingRef[],
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>
): number[] {
  const needed: number[] = [];
  const seen = new Set<number>();

  for (const serving of servings) {
    const foodId = serving.foodId;
    if (!Number.isInteger(foodId) || foodId <= 0 || seen.has(foodId)) continue;
    const profile = profilesById.get(foodId);
    if (!profile || !Array.isArray(profile.measures)) {
      seen.add(foodId);
      needed.push(foodId);
    }
  }

  return needed;
}

/** Formats a food serving's display amount and unit from its cached measure metadata. */
function resolveServingDisplayAmount(
  serving: DayServingRef,
  measures: readonly CachedFoodMeasure[] | undefined
): { weight: number; weightType: string } {
  const baseGrams = Number.isFinite(serving.quantity) ? Math.max(0, serving.quantity) : 0;
  const matchedMeasure =
    serving.measureId > 0 && Array.isArray(measures)
      ? measures.find((m) => m.id === serving.measureId)
      : undefined;

  if (matchedMeasure) {
    const displayQty = computeDisplayQuantityFromBaseGrams(matchedMeasure, baseGrams);
    return {
      weight: displayQty,
      weightType: matchedMeasure.name,
    };
  }

  return {
    weight: Math.round(baseGrams * 100) / 100,
    weightType: 'g',
  };
}

/**
 * Builds a complete `DayDiarySnapshot` directly from Cronometer's read-only
 * `getDayInfo` RPC payload, matching DOM-scraped ordering, meal group headers,
 * display units, calories, macros, completion status, and day totals.
 */
export function buildDaySnapshotFromRpc(params: BuildDaySnapshotFromRpcParams): DayDiarySnapshot {
  const {
    date,
    dayInfo,
    profilesById,
    biometricCatalog = null,
    calorieTargetKcal = null,
  } = params;
  const calorieUnit = params.defaultCalorieUnit === 'kJ' ? 'kJ' : 'kcal';
  const cleanKnownGroups = normalizeGroupNames(params.knownDiaryGroups);

  const orderedEntries = buildDayOrderedEntryRefs(
    dayInfo.servings,
    dayInfo.exercises,
    dayInfo.notes,
    dayInfo.biometrics
  ).sort((a, b) => (a.group - b.group) || (a.order - b.order));

  const effectiveBaseOffset = detectDiaryGroupBaseOffset(
    cleanKnownGroups,
    null,
    orderedEntries.map((entry) => entry.group),
    params.groupBaseOffset
  );

  const foods: DayFoodItem[] = [];
  const notes: string[] = [];
  const seenNotes = new Set<string>();
  const extraGroupLabels: string[] = [];
  const seenExtraGroups = new Set<string>(cleanKnownGroups.map((g) => g.toLowerCase()));
  let hasUncategorizedEntry = false;

  for (const entry of orderedEntries) {
    const meal = resolveDiaryGroupLabelByIndex(entry.group, cleanKnownGroups, effectiveBaseOffset);
    if (meal) {
      const key = meal.toLowerCase();
      if (key === 'uncategorized') {
        hasUncategorizedEntry = true;
      } else if (!seenExtraGroups.has(key)) {
        seenExtraGroups.add(key);
        extraGroupLabels.push(meal);
      }
    }

    if (entry.kind === 'food') {
      const serving = entry.serving;
      const profile = profilesById.get(serving.foodId);
      const name = profile?.name?.trim() || `Food #${serving.foodId}`;
      const { weight, weightType } = resolveServingDisplayAmount(serving, profile?.measures);
      const absBaseGrams = Number.isFinite(serving.quantity) ? Math.abs(serving.quantity) : 0;
      const preview = profile ? computeFoodServingPreview(profile, null, absBaseGrams) : null;
      const rawEnergy = preview
        ? calorieUnit === 'kJ'
          ? preview.calories * KJ_PER_KCAL
          : preview.calories
        : 0;
      const calories = Math.round(rawEnergy * 10) / 10;

      foods.push({
        kind: 'food',
        meal,
        time: serving.time || '',
        name,
        weight,
        weightType,
        calories,
        calorieType: calorieUnit,
      });
      continue;
    }

    if (entry.kind === 'exercise') {
      const ex = entry.exercise;
      const rawEnergy = Number.isFinite(ex.calories)
        ? calorieUnit === 'kJ'
          ? Math.abs(ex.calories) * KJ_PER_KCAL
          : Math.abs(ex.calories)
        : 0;
      const burnedCalories = rawEnergy === 0 ? 0 : -Math.round(rawEnergy * 10) / 10;
      const hasMinutes = Number.isFinite(ex.minutes) && ex.minutes > 0;

      foods.push({
        kind: 'exercise',
        meal,
        time: ex.time || '',
        name: ex.name?.trim() || 'Exercise',
        weight: hasMinutes ? Math.round(ex.minutes * 100) / 100 : null,
        weightType: hasMinutes ? 'min' : '',
        calories: burnedCalories,
        calorieType: calorieUnit,
      });
      continue;
    }

    if (entry.kind === 'biometric') {
      const bio = entry.biometric;
      const metric = biometricCatalog?.metricsById[bio.metricId];
      const unit = metric?.units.find((u) => u.unitId === bio.unitId);
      const name = metric?.name?.trim() || `Biometric #${bio.metricId}`;
      const unitLabel = normalizeBiometricUnitLabel(unit?.name ?? '');

      foods.push({
        kind: 'biometric',
        meal,
        time: bio.time || '',
        name,
        weight: Number.isFinite(bio.amount) ? bio.amount : null,
        weightType: unitLabel,
        calories: null,
        calorieType: '',
      });
      continue;
    }

    // Note entry
    const noteText = entry.note.text.trim();
    if (noteText && !seenNotes.has(noteText)) {
      seenNotes.add(noteText);
      notes.push(noteText);
    }
    foods.push({
      kind: 'note',
      meal,
      time: entry.note.time || '',
      name: noteText || '(Empty note)',
      weight: null,
      weightType: '',
      calories: null,
      calorieType: '',
    });
  }

  const groups: string[] = [...cleanKnownGroups, ...extraGroupLabels];
  if (
    effectiveBaseOffset === 1 &&
    hasUncategorizedEntry &&
    groups.length > 0 &&
    !groups.some((g) => g.toLowerCase() === 'uncategorized')
  ) {
    groups.unshift('Uncategorized');
  }

  const macros = computeMacrosFromServings(dayInfo.servings, profilesById) ?? EMPTY_MACROS;

  const baseSnapshot: DayDiarySnapshot = {
    isoDate: toIsoDateKey(date),
    date: { ...date },
    groups,
    foods,
    notes,
    foodCount: 0,
    exerciseCount: 0,
    biometricCount: 0,
    noteCount: 0,
    totalWeightGrams: 0,
    hasGramEquivalentWeight: false,
    totalCalories: 0,
    exerciseCalories: 0,
    netCalories: 0,
    calorieType: calorieUnit,
    calorieTargetKcal,
    macros,
    isComplete: typeof dayInfo.isComplete === 'boolean' ? dayInfo.isComplete : undefined,
    syncedAtIso: new Date().toISOString(),
  };

  return rebuildDaySnapshotTotals(baseSnapshot);
}
