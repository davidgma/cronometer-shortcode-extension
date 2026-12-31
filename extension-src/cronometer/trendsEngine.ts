// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure multi-day Trends aggregation engine computing per-day summaries,
 * date-range calorie/macro/87-nutrient averages, min/max bounds, target adherence
 * counts, and range-wide top food contributors across up to 90 days.
 * Docs:
 * - MDN Date.UTC: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/UTC
 * - Intl.NumberFormat: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import {
  CalendarDate,
  fromLocalJsDate,
  normalizeDateRange,
  toIsoDateKey,
} from './calendarPanel.ts';
import {
  getNutrientCatalogEntry,
  getNutrientsByGroup,
  getOrderedNutrientGroups,
  NUTRIENT_CATALOG,
} from './nutrientCatalog.ts';
import {
  computeDayNutrientSummary,
  DayNutrientsComputation,
  evaluateNutrientBarStatus,
  NutrientBarStatus,
  ParsedDayInfoResponse,
  resolveFoodNutrientPer100,
} from './nutrientEngine.ts';
import { DayViewNutrientPreferences, NutrientGroupId } from './types.ts';

export const TRENDS_MAX_RANGE_DAYS = 90;
export const TRENDS_SOFT_WARN_DAYS = 31;

export type TrendsPresetId = '7d' | '14d' | '30d' | '90d' | 'thisMonth';

const MACRO_ENTRIES = {
  fat: NUTRIENT_CATALOG.find((e) => e.key === 'fat')!,
  netCarbs: NUTRIENT_CATALOG.find((e) => e.key === 'net_carbs')!,
  protein: NUTRIENT_CATALOG.find((e) => e.key === 'protein')!,
};

export interface EnumeratedDateRange {
  start: CalendarDate;
  end: CalendarDate;
  dates: CalendarDate[];
  wasClamped: boolean;
  requestedDayCount: number;
}

export interface TrendDaySummary {
  isoDate: string;
  date: CalendarDate;
  foodCount: number;
  exerciseCount: number;
  biometricCount: number;
  noteCount: number;
  /** True when at least one food serving is logged on this day. */
  isLogged: boolean;
  intakeCalories: number;
  /** Positive burned kcal magnitude summed from logged exercises. */
  exerciseCalories: number;
  netCalories: number;
  fatGrams: number;
  netCarbsGrams: number;
  proteinGrams: number;
  fatPct: number;
  carbsPct: number;
  proteinPct: number;
  dayComputation: DayNutrientsComputation;
}

export interface ComputedRangeNutrientRow {
  key: string;
  name: string;
  group: NutrientGroupId;
  indent: 0 | 1 | 2 | 3;
  unit: string;
  avgAmount: number;
  totalAmount: number;
  minAmount: number;
  maxAmount: number;
  rda: number | null;
  max: number | null;
  percentRda: number | null;
  barPercent: number;
  status: NutrientBarStatus;
  /** Number of active days meeting >= 100% of RDA (0 when no RDA configured). */
  daysMet: number;
  /** Number of active days strictly exceeding configured maximum (0 when no max configured). */
  daysOverMax: number;
  /** Denominator count of days used for averages and adherence counts. */
  activeDayCount: number;
}

export interface ComputedRangeNutrientGroupCard {
  id: NutrientGroupId;
  label: string;
  rows: ComputedRangeNutrientRow[];
}

export interface RangeTrendsComputation {
  start: CalendarDate;
  end: CalendarDate;
  includeEmptyDays: boolean;
  totalDays: number;
  loggedDays: number;
  emptyDays: number;
  divisorDays: number;
  avgIntakeCalories: number;
  avgExerciseCalories: number;
  avgNetCalories: number;
  calorieTargetKcal: number | null;
  avgCalorieTargetPct: number | null;
  avgFatGrams: number;
  avgNetCarbsGrams: number;
  avgProteinGrams: number;
  avgFatPct: number;
  avgCarbsPct: number;
  avgProteinPct: number;
  totalServings: number;
  totalExercises: number;
  totalBiometrics: number;
  totalNotes: number;
  missingFoodIds: number[];
  days: TrendDaySummary[];
  groups: ComputedRangeNutrientGroupCard[];
}

export interface RangeNutrientFoodContributor {
  foodId: number;
  foodName: string;
  totalAmount: number;
  avgDailyAmount: number;
  percentOfRangeTotal: number | null;
  totalGrams: number;
  servingCount: number;
  daysAppeared: number;
}

export interface RangeNutrientDayPoint {
  isoDate: string;
  date: CalendarDate;
  isLogged: boolean;
  amount: number;
  percentRda: number | null;
  status: NutrientBarStatus;
}

export interface RangeNutrientDrilldownResult {
  nutrient: ComputedRangeNutrientRow;
  contributors: RangeNutrientFoodContributor[];
  dailyPoints: RangeNutrientDayPoint[];
  totalAmount: number;
  divisorDays: number;
}

function addDaysUtc(date: CalendarDate, deltaDays: number): CalendarDate {
  const ms = Date.UTC(date.year, date.month - 1, date.day + deltaDays);
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

/**
 * Enumerates every calendar date between `rawStart` and `rawEnd` (inclusive),
 * normalizing order and capping length to `maxDays` (defaults to 90 days, keeping
 * the most recent `maxDays` ending at `end` when clamped).
 */
export function enumerateDateRange(
  rawStart: CalendarDate,
  rawEnd: CalendarDate,
  maxDays: number = TRENDS_MAX_RANGE_DAYS
): EnumeratedDateRange {
  const safeMax = Math.max(1, Math.floor(maxDays));
  const { start, end } = normalizeDateRange(rawStart, rawEnd);
  const startUtc = Date.UTC(start.year, start.month - 1, start.day);
  const endUtc = Date.UTC(end.year, end.month - 1, end.day);
  const requestedDayCount = Math.max(1, Math.round((endUtc - startUtc) / 86_400_000) + 1);

  const wasClamped = requestedDayCount > safeMax;
  const effectiveStart = wasClamped ? addDaysUtc(end, -(safeMax - 1)) : start;
  const effectiveCount = wasClamped ? safeMax : requestedDayCount;

  const dates: CalendarDate[] = [];
  for (let i = 0; i < effectiveCount; i += 1) {
    dates.push(addDaysUtc(effectiveStart, i));
  }

  return {
    start: dates[0],
    end: dates[dates.length - 1],
    dates,
    wasClamped,
    requestedDayCount,
  };
}

/** Builds a preset start/end date range relative to `today`. */
export function buildPresetDateRange(
  preset: TrendsPresetId,
  today: CalendarDate = fromLocalJsDate(new Date())
): { start: CalendarDate; end: CalendarDate } {
  if (preset === '7d') {
    return { start: addDaysUtc(today, -6), end: today };
  }
  if (preset === '14d') {
    return { start: addDaysUtc(today, -13), end: today };
  }
  if (preset === '30d') {
    return { start: addDaysUtc(today, -29), end: today };
  }
  if (preset === '90d') {
    return { start: addDaysUtc(today, -89), end: today };
  }
  // 'thisMonth': 1st of current month through today
  return {
    start: { year: today.year, month: today.month, day: 1 },
    end: today,
  };
}

function computeMacroPctsFromGrams(
  fatG: number,
  netCarbsG: number,
  proteinG: number
): { fatPct: number; carbsPct: number; proteinPct: number } {
  const fatKcal = Math.max(0, fatG) * 9;
  const carbsKcal = Math.max(0, netCarbsG) * 4;
  const proteinKcal = Math.max(0, proteinG) * 4;
  const totalKcal = fatKcal + carbsKcal + proteinKcal;
  if (totalKcal <= 1e-6) {
    return { fatPct: 0, carbsPct: 0, proteinPct: 0 };
  }
  const fatPct = Math.round((fatKcal / totalKcal) * 100);
  const carbsPct = Math.round((carbsKcal / totalKcal) * 100);
  const proteinPct = Math.max(0, 100 - fatPct - carbsPct);
  return { fatPct, carbsPct, proteinPct };
}

/**
 * Computes per-day nutrition metrics and range-wide averages across all enabled
 * nutrients from fetched `ParsedDayInfoResponse` records and cached food profiles.
 */
export function computeRangeTrendsSummary(params: {
  dates: readonly CalendarDate[];
  entriesByIso: ReadonlyMap<string, ParsedDayInfoResponse>;
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  nutrientPrefs: DayViewNutrientPreferences;
  groupOrder?: readonly NutrientGroupId[];
  calorieTargetKcal?: number | null;
  includeEmptyDays: boolean;
}): RangeTrendsComputation {
  const orderedDates = [...params.dates];
  const fallbackDate = fromLocalJsDate(new Date());
  const start = orderedDates[0] ?? fallbackDate;
  const end = orderedDates[orderedDates.length - 1] ?? start;

  const missingSet = new Set<number>();
  const days: TrendDaySummary[] = [];
  let totalServings = 0;
  let totalExercises = 0;
  let totalBiometrics = 0;
  let totalNotes = 0;

  for (const date of orderedDates) {
    const isoDate = toIsoDateKey(date);
    const parsed = params.entriesByIso.get(isoDate);
    const servings = parsed?.servings ?? [];
    const exercises = parsed?.exercises ?? [];
    const biometrics = parsed?.biometrics ?? [];
    const notes = parsed?.notes ?? [];

    totalServings += servings.length;
    totalExercises += exercises.length;
    totalBiometrics += biometrics.length;
    totalNotes += notes.length;

    let intakeCalories = 0;
    let fatGrams = 0;
    let netCarbsGrams = 0;
    let proteinGrams = 0;

    for (const serving of servings) {
      const profile = params.profilesById.get(serving.foodId);
      if (!profile) {
        missingSet.add(serving.foodId);
        continue;
      }
      const scale = Number.isFinite(serving.quantity) ? Math.max(0, serving.quantity) / 100 : 0;
      const kcalPer100 =
        Object.prototype.hasOwnProperty.call(profile.nutrients, 208) &&
        Number.isFinite(profile.nutrients[208])
          ? Math.max(0, profile.nutrients[208])
          : 0;
      intakeCalories += kcalPer100 * scale;
      fatGrams += resolveFoodNutrientPer100(MACRO_ENTRIES.fat, 'g', profile.nutrients) * scale;
      netCarbsGrams +=
        resolveFoodNutrientPer100(MACRO_ENTRIES.netCarbs, 'g', profile.nutrients) * scale;
      proteinGrams +=
        resolveFoodNutrientPer100(MACRO_ENTRIES.protein, 'g', profile.nutrients) * scale;
    }

    let exerciseCalories = 0;
    for (const ex of exercises) {
      if (Number.isFinite(ex.calories)) {
        exerciseCalories += Math.abs(ex.calories);
      }
    }

    const macroPcts = computeMacroPctsFromGrams(fatGrams, netCarbsGrams, proteinGrams);
    const dayComputation = computeDayNutrientSummary(
      servings,
      params.profilesById,
      params.nutrientPrefs,
      params.groupOrder
    );
    for (const mid of dayComputation.missingFoodIds) {
      missingSet.add(mid);
    }

    days.push({
      isoDate,
      date,
      foodCount: servings.length,
      exerciseCount: exercises.length,
      biometricCount: biometrics.length,
      noteCount: notes.length,
      isLogged: servings.length > 0,
      intakeCalories,
      exerciseCalories,
      netCalories: intakeCalories - exerciseCalories,
      fatGrams,
      netCarbsGrams,
      proteinGrams,
      fatPct: macroPcts.fatPct,
      carbsPct: macroPcts.carbsPct,
      proteinPct: macroPcts.proteinPct,
      dayComputation,
    });
  }

  const totalDays = days.length;
  const loggedDayList = days.filter((d) => d.isLogged);
  const loggedDays = loggedDayList.length;
  const emptyDays = totalDays - loggedDays;
  const activeDays = params.includeEmptyDays ? days : loggedDayList;
  const divisorDays = activeDays.length;

  let sumIntake = 0;
  let sumExercise = 0;
  let sumFatG = 0;
  let sumNetCarbsG = 0;
  let sumProteinG = 0;

  // Map per-day nutrient amounts by key for fast aggregation
  const dailyAmountsByKey = new Map<string, number[]>();

  for (const day of activeDays) {
    sumIntake += day.intakeCalories;
    sumExercise += day.exerciseCalories;
    sumFatG += day.fatGrams;
    sumNetCarbsG += day.netCarbsGrams;
    sumProteinG += day.proteinGrams;

    for (const group of day.dayComputation.groups) {
      for (const row of group.rows) {
        let arr = dailyAmountsByKey.get(row.key);
        if (!arr) {
          arr = [];
          dailyAmountsByKey.set(row.key, arr);
        }
        arr.push(row.amount);
      }
    }
  }

  const avgIntakeCalories = divisorDays > 0 ? sumIntake / divisorDays : 0;
  const avgExerciseCalories = divisorDays > 0 ? sumExercise / divisorDays : 0;
  const avgNetCalories = avgIntakeCalories - avgExerciseCalories;
  const avgFatGrams = divisorDays > 0 ? sumFatG / divisorDays : 0;
  const avgNetCarbsGrams = divisorDays > 0 ? sumNetCarbsG / divisorDays : 0;
  const avgProteinGrams = divisorDays > 0 ? sumProteinG / divisorDays : 0;
  const avgMacroPcts = computeMacroPctsFromGrams(avgFatGrams, avgNetCarbsGrams, avgProteinGrams);

  const calorieTargetKcal =
    typeof params.calorieTargetKcal === 'number' &&
    Number.isFinite(params.calorieTargetKcal) &&
    params.calorieTargetKcal > 0
      ? params.calorieTargetKcal
      : null;
  const avgCalorieTargetPct =
    calorieTargetKcal !== null && divisorDays > 0
      ? (avgIntakeCalories / calorieTargetKcal) * 100
      : null;

  const orderedGroups = getOrderedNutrientGroups(params.groupOrder);
  const groups: ComputedRangeNutrientGroupCard[] = [];

  for (const groupMeta of orderedGroups) {
    const entries = getNutrientsByGroup(groupMeta.id);
    const rows: ComputedRangeNutrientRow[] = [];

    for (const entry of entries) {
      const pref = params.nutrientPrefs[entry.key];
      if (!pref?.enabled) continue;

      const values = dailyAmountsByKey.get(entry.key) ?? [];
      let totalAmount = 0;
      let minAmount = values.length > 0 ? Number.POSITIVE_INFINITY : 0;
      let maxAmount = 0;
      let daysMet = 0;
      let daysOverMax = 0;

      for (const amt of values) {
        totalAmount += amt;
        if (amt < minAmount) minAmount = amt;
        if (amt > maxAmount) maxAmount = amt;
        const dayEval = evaluateNutrientBarStatus(amt, pref.rda, pref.max);
        if (dayEval.status === 'overMax') {
          daysOverMax += 1;
        }
        if (dayEval.percentRda !== null && dayEval.percentRda >= 100) {
          daysMet += 1;
        }
      }

      if (!Number.isFinite(minAmount)) minAmount = 0;
      const avgAmount = divisorDays > 0 ? totalAmount / divisorDays : 0;
      const avgEval = evaluateNutrientBarStatus(avgAmount, pref.rda, pref.max);

      rows.push({
        key: entry.key,
        name: entry.name,
        group: entry.group,
        indent: entry.indent,
        unit: pref.unit,
        avgAmount,
        totalAmount,
        minAmount,
        maxAmount,
        rda: pref.rda,
        max: pref.max,
        percentRda: avgEval.percentRda,
        barPercent: avgEval.barPercent,
        status: avgEval.status,
        daysMet,
        daysOverMax,
        activeDayCount: divisorDays,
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
    start,
    end,
    includeEmptyDays: params.includeEmptyDays,
    totalDays,
    loggedDays,
    emptyDays,
    divisorDays,
    avgIntakeCalories,
    avgExerciseCalories,
    avgNetCalories,
    calorieTargetKcal,
    avgCalorieTargetPct,
    avgFatGrams,
    avgNetCarbsGrams,
    avgProteinGrams,
    avgFatPct: avgMacroPcts.fatPct,
    avgCarbsPct: avgMacroPcts.carbsPct,
    avgProteinPct: avgMacroPcts.proteinPct,
    totalServings,
    totalExercises,
    totalBiometrics,
    totalNotes,
    missingFoodIds: Array.from(missingSet),
    days,
    groups,
  };
}

/**
 * Computes top food contributors across the date range AND the day-by-day series
 * for a single selected nutrient row, allowing instant drill-down and click-to-jump
 * into any individual day's Day View.
 */
export function computeRangeNutrientContributors(params: {
  nutrientKey: string;
  computation: RangeTrendsComputation;
  entriesByIso: ReadonlyMap<string, ParsedDayInfoResponse>;
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  nutrientPrefs: DayViewNutrientPreferences;
}): RangeNutrientDrilldownResult | null {
  const entry = getNutrientCatalogEntry(params.nutrientKey);
  if (!entry) return null;

  let targetRow: ComputedRangeNutrientRow | null = null;
  for (const group of params.computation.groups) {
    const found = group.rows.find((r) => r.key === params.nutrientKey);
    if (found) {
      targetRow = found;
      break;
    }
  }
  if (!targetRow) return null;

  const pref = params.nutrientPrefs[entry.key] ?? {
    enabled: entry.defaultEnabled,
    rda: entry.defaultRda,
    max: entry.defaultMax,
    unit: entry.defaultUnit,
  };

  interface FoodAccum {
    foodId: number;
    foodName: string;
    totalAmount: number;
    totalGrams: number;
    servingCount: number;
    daySet: Set<string>;
  }

  const byFood = new Map<number, FoodAccum>();
  const dailyPoints: RangeNutrientDayPoint[] = [];
  let rangeTotal = 0;

  for (const day of params.computation.days) {
    const parsed = params.entriesByIso.get(day.isoDate);
    const servings = parsed?.servings ?? [];
    let dayAmt = 0;

    const includeInContributors = params.computation.includeEmptyDays || day.isLogged;

    for (const serving of servings) {
      const profile = params.profilesById.get(serving.foodId);
      if (!profile) continue;
      const grams = Number.isFinite(serving.quantity) ? Math.max(0, serving.quantity) : 0;
      const per100 = resolveFoodNutrientPer100(entry, pref.unit, profile.nutrients);
      const amt = Math.max(0, per100 * (grams / 100));
      dayAmt += amt;

      if (includeInContributors && amt > 1e-9) {
        let acc = byFood.get(serving.foodId);
        if (!acc) {
          acc = {
            foodId: serving.foodId,
            foodName: profile.name || `Food #${serving.foodId}`,
            totalAmount: 0,
            totalGrams: 0,
            servingCount: 0,
            daySet: new Set<string>(),
          };
          byFood.set(serving.foodId, acc);
        }
        acc.totalAmount += amt;
        acc.totalGrams += grams;
        acc.servingCount += 1;
        acc.daySet.add(day.isoDate);
      }
    }

    if (includeInContributors) {
      rangeTotal += dayAmt;
    }

    const dayEval = evaluateNutrientBarStatus(dayAmt, pref.rda, pref.max);
    dailyPoints.push({
      isoDate: day.isoDate,
      date: day.date,
      isLogged: day.isLogged,
      amount: dayAmt,
      percentRda: dayEval.percentRda,
      status: dayEval.status,
    });
  }

  const divisorDays = params.computation.divisorDays;
  const contributors: RangeNutrientFoodContributor[] = Array.from(byFood.values())
    .map((acc) => ({
      foodId: acc.foodId,
      foodName: acc.foodName,
      totalAmount: acc.totalAmount,
      avgDailyAmount: divisorDays > 0 ? acc.totalAmount / divisorDays : 0,
      percentOfRangeTotal: rangeTotal > 1e-9 ? (acc.totalAmount / rangeTotal) * 100 : null,
      totalGrams: acc.totalGrams,
      servingCount: acc.servingCount,
      daysAppeared: acc.daySet.size,
    }))
    .sort((a, b) => {
      if (b.totalAmount !== a.totalAmount) return b.totalAmount - a.totalAmount;
      if (b.daysAppeared !== a.daysAppeared) return b.daysAppeared - a.daysAppeared;
      return a.foodName.localeCompare(b.foodName, undefined, { sensitivity: 'base' });
    });

  return {
    nutrient: targetRow,
    contributors,
    dailyPoints,
    totalAmount: rangeTotal,
    divisorDays,
  };
}
