// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Day View domain helpers for formatting dates/metrics, computing
 * total table width, aggregating diary summary metrics (`computeDayViewSummary`),
 * and filtering/sorting diary rows.
 * Docs:
 * - MDN Intl.NumberFormat: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
 * - MDN Date.UTC: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/UTC
 */

import { CalendarDate, MONTH_NAMES } from './calendarPanel.ts';
import { DayDiaryEntryKind, DayFoodItem } from './daySyncController.ts';
import { buildDiarySummary, normalizeFoodName } from './diaryExporter.ts';
import { DAY_VIEW_COLUMN_KEYS } from './preferencesSchema.ts';
import { DayViewColumnWidths, DiaryRow, MacroTargetsSnapshot, MappingsMap } from './types.ts';

const FULL_WEEKDAYS_SUN_FIRST = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export type DaySortKey = 'time' | 'name' | 'weight' | 'calories';
export type DaySortDir = 'asc' | 'desc';

export interface DayViewSummaryMetrics {
  foodCount: number;
  exerciseCount: number;
  biometricCount: number;
  noteCount: number;
  excludedDrinkCount: number;
  weightEaten: number;
  hasGramEquivalentWeight: boolean;
  caloriesEaten: number;
  kcalPerG: string;
  totalExercise: number;
  netCalories: number;
  calorieTargetKcal: number | null;
  calorieTargetPercent: number | null;
  macros: MacroTargetsSnapshot;
  calorieType: string;
}

export const DEFAULT_MACROS: MacroTargetsSnapshot = {
  fatPercent: '0%',
  carbsPercent: '0%',
  proteinPercent: '0%',
  saturatedFat: '0g',
};

/** Sums all six Day View data column pixel widths. */
export function computeTotalTableWidth(widths: DayViewColumnWidths): number {
  return DAY_VIEW_COLUMN_KEYS.reduce((sum, key) => sum + widths[key], 0);
}

/** Formats a CalendarDate as "Thursday, 2 December 2027". */
export function formatFullDisplayDate(d: CalendarDate): string {
  const dowIdx = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
  const dow = FULL_WEEKDAYS_SUN_FIRST[dowIdx];
  const monthName = MONTH_NAMES[d.month - 1] ?? 'January';
  return `${dow}, ${d.day} ${monthName} ${d.year}`;
}

const COMPACT_INT_FORMATTER = new Intl.NumberFormat('en-GB', {
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

const COMPACT_ONE_DEC_FORMATTER = new Intl.NumberFormat('en-GB', {
  maximumFractionDigits: 1,
  minimumFractionDigits: 0,
});

/** Formats numeric weights/calories cleanly with grouping and up to 1 decimal place. */
export function formatCompactMetric(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return (Number.isInteger(rounded) ? COMPACT_INT_FORMATTER : COMPACT_ONE_DEC_FORMATTER).format(
    rounded
  );
}

/** Returns the normalized diary entry kind, defaulting omitted values to "food". */
export function getEntryKind(item: DayFoodItem): DayDiaryEntryKind {
  return item.kind ?? 'food';
}

/**
 * Aggregates Day View entries using the exact same rules as Spreadsheet Output ->
 * Generate Summary (`buildDiarySummary`): endings/mappings normalization, drinks
 * exclusion from eaten weight, Negative Adjustment subtraction, kcal/g, exercise
 * & net calories, macronutrient ratios, and saturated fat.
 */
export function computeDayViewSummary(params: {
  items: readonly DayFoodItem[];
  drinks: readonly string[];
  mappings: MappingsMap;
  endings: readonly string[];
  macros?: MacroTargetsSnapshot;
  calorieType?: string;
  calorieTargetKcal?: number | null;
}): DayViewSummaryMetrics {
  const { items, drinks, mappings, endings } = params;
  const macros: MacroTargetsSnapshot = {
    fatPercent: params.macros?.fatPercent || DEFAULT_MACROS.fatPercent,
    carbsPercent: params.macros?.carbsPercent || DEFAULT_MACROS.carbsPercent,
    proteinPercent: params.macros?.proteinPercent || DEFAULT_MACROS.proteinPercent,
    saturatedFat: params.macros?.saturatedFat || DEFAULT_MACROS.saturatedFat,
  };

  const normalizedDrinks = new Set(drinks.map((d) => d.trim().toLowerCase()));
  let foodCount = 0;
  let exerciseCount = 0;
  let biometricCount = 0;
  let noteCount = 0;
  let excludedDrinkCount = 0;
  let hasGramEquivalentWeight = false;

  const diaryRows: DiaryRow[] = [];
  for (const item of items) {
    const kind = getEntryKind(item);
    if (kind === 'note') {
      noteCount += 1;
      continue;
    }
    if (kind === 'biometric') {
      biometricCount += 1;
      continue;
    }
    if (kind === 'exercise') {
      exerciseCount += 1;
      diaryRows.push({
        meal: item.meal,
        time: item.time,
        type: 'exercise',
        name: item.name,
        value: item.weight ?? 0,
        unit: item.weightType,
        calories: item.calories ?? 0,
      });
      continue;
    }

    foodCount += 1;
    const normalizedName = normalizeFoodName(item.name, mappings, endings);
    const rawUnit = item.weightType.trim();
    const unitLower = rawUnit.toLowerCase();
    const summaryUnit =
      unitLower === 'l' ? 'L' : unitLower === 'g' ? 'g' : unitLower === 'ml' ? 'ml' : rawUnit;
    const isDrink = normalizedDrinks.has(normalizedName.trim().toLowerCase());
    const isWeightUnit = summaryUnit === 'g' || summaryUnit === 'ml' || summaryUnit === 'L';
    if (isDrink && isWeightUnit) {
      excludedDrinkCount += 1;
    } else if (!isDrink && isWeightUnit && item.weight !== null) {
      hasGramEquivalentWeight = true;
    }

    diaryRows.push({
      meal: item.meal,
      time: item.time,
      type: 'food',
      name: normalizedName,
      value: item.weight ?? 0,
      unit: summaryUnit,
      calories: item.calories ?? 0,
    });
  }

  const summary = buildDiarySummary(diaryRows, drinks, macros);
  const kcalPerG =
    summary.weightEaten > 0 ? (summary.caloriesEaten / summary.weightEaten).toFixed(1) : '0.0';
  const firstUnit = items.find((entry) => Boolean(entry.calorieType))?.calorieType;
  const calorieTargetKcal =
    typeof params.calorieTargetKcal === 'number' &&
    Number.isFinite(params.calorieTargetKcal) &&
    params.calorieTargetKcal > 0
      ? Math.round(params.calorieTargetKcal)
      : null;
  const calorieTargetPercent =
    calorieTargetKcal !== null
      ? Math.round((summary.netCalories / calorieTargetKcal) * 100)
      : null;

  return {
    foodCount,
    exerciseCount,
    biometricCount,
    noteCount,
    excludedDrinkCount,
    weightEaten: summary.weightEaten,
    hasGramEquivalentWeight,
    caloriesEaten: summary.caloriesEaten,
    kcalPerG,
    totalExercise: summary.totalExercise,
    netCalories: summary.netCalories,
    calorieTargetKcal,
    calorieTargetPercent,
    macros,
    calorieType: params.calorieType || firstUnit || 'kcal',
  };
}

/** Filters diary entries case-insensitively by name, meal group, unit, time, or type (food/exercise/note). */
export function filterDayFoodItems(
  items: readonly DayFoodItem[],
  query: string
): DayFoodItem[] {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return [...items];
  return items.filter(
    (item) =>
      item.name.toLowerCase().includes(needle) ||
      item.meal.toLowerCase().includes(needle) ||
      item.weightType.toLowerCase().includes(needle) ||
      item.time.toLowerCase().includes(needle) ||
      getEntryKind(item).includes(needle)
  );
}

/** Shared column comparator for Day View entries, keeping blank numeric/time cells at the bottom. */
export function compareDayFoodItems(
  a: DayFoodItem,
  b: DayFoodItem,
  sortKey: DaySortKey,
  sortDir: DaySortDir
): number {
  const factor = sortDir === 'asc' ? 1 : -1;
  let cmp = 0;
  if (sortKey === 'time') {
    if (!a.time && !b.time) {
      cmp = 0;
    } else if (!a.time) {
      return 1;
    } else if (!b.time) {
      return -1;
    } else {
      cmp = a.time.localeCompare(b.time);
    }
  } else if (sortKey === 'name') {
    cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  } else if (sortKey === 'weight') {
    if (a.weight === null && b.weight === null) {
      cmp = 0;
    } else if (a.weight === null) {
      return 1;
    } else if (b.weight === null) {
      return -1;
    } else {
      cmp = a.weight - b.weight;
    }
  } else if (sortKey === 'calories') {
    if (a.calories === null && b.calories === null) {
      cmp = 0;
    } else if (a.calories === null) {
      return 1;
    } else if (b.calories === null) {
      return -1;
    } else {
      cmp = a.calories - b.calories;
    }
  }
  if (cmp === 0) {
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  }
  return cmp * factor;
}

/** Sorts diary entries by the chosen file-manager column, keeping blank numeric cells at the bottom. */
export function sortDayFoodItems(
  items: readonly DayFoodItem[],
  sortKey: DaySortKey | null,
  sortDir: DaySortDir
): DayFoodItem[] {
  if (!sortKey) return [...items];
  return [...items].sort((a, b) => compareDayFoodItems(a, b, sortKey, sortDir));
}
