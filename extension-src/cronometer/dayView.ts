// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP main-panel Day View rendered inside the Workbench viewport for
 * active calendar date tabs (`day:YYYY-MM-DD`), displaying a file-manager-style
 * 6-column foods table (Time, Food Name, Amount, Amount Unit, Calories, Calories Unit),
 * meal-group dividers, column sorting, quick filter, totals footer, and Day Summary metrics.
 * Docs:
 * - HTMLTableElement: https://developer.mozilla.org/en-US/docs/Web/API/HTMLTableElement
 * - Intl.NumberFormat: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
 */

import { escapeHtml } from '../shared/validation.ts';
import {
  CalendarDate,
  formatShortDisplayDate,
  fromLocalJsDate,
  isSameCalendarDate,
  MONTH_NAMES,
  toIsoDateKey,
} from './calendarPanel.ts';
import { DayDiaryEntryKind, DayDiarySnapshot, DayFoodItem } from './daySyncController.ts';
import {
  buildDayViewNutrientsCss,
  buildDayViewNutrientsSectionHtml,
  computeNutrientMasonryColumnCount,
  DayViewNutrientsState,
} from './dayViewNutrients.ts';
import { buildDiarySummary, normalizeFoodName } from './diaryExporter.ts';
import { renderIconSpecHtml, resolveEntryIcon } from './iconEngine.ts';
import {
  areDayViewColumnWidthsDefault,
  clampDayViewColumnWidth,
  createDefaultDayViewColumnWidths,
  DAY_VIEW_COLUMN_BOUNDS,
  DAY_VIEW_COLUMN_KEYS,
} from './preferencesSchema.ts';
import {
  DayViewColorPreferences,
  DayViewColumnKey,
  DayViewColumnWidths,
  DayViewIconPreferences,
  DiaryRow,
  MacroTargetsSnapshot,
  MappingsMap,
  NutrientGroupId,
  ThemeMode,
} from './types.ts';
import {
  MENU_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
  TAB_BAR_HEIGHT,
} from './workbenchShell.ts';

const DAY_VIEW_STYLE_ID = 'cronometer-sc-dayview-style';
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

export interface DayViewState {
  visible: boolean;
  leftOffset: number;
  theme: ThemeMode;
  date: CalendarDate | null;
  snapshot: DayDiarySnapshot | null;
  nutrientsState: DayViewNutrientsState | null;
  loading: boolean;
  colors: DayViewColorPreferences;
  columnWidths: DayViewColumnWidths;
  icons: DayViewIconPreferences;
  drinks: readonly string[];
  mappings: MappingsMap;
  endings: readonly string[];
  resolveLucideSvg(name: string): string | null;
}

export interface DayViewSummaryMetrics {
  foodCount: number;
  exerciseCount: number;
  noteCount: number;
  excludedDrinkCount: number;
  weightEaten: number;
  hasGramEquivalentWeight: boolean;
  caloriesEaten: number;
  kcalPerG: string;
  totalExercise: number;
  netCalories: number;
  macros: MacroTargetsSnapshot;
  calorieType: string;
}

const DEFAULT_MACROS: MacroTargetsSnapshot = {
  fatPercent: '0%',
  carbsPercent: '0%',
  proteinPercent: '0%',
  saturatedFat: '0g',
};

export interface DayViewCallbacks {
  onRefresh(date: CalendarDate): void;
  onOpenCronometerPage(): void;
  onCloseTab(isoDate: string): void;
  onColumnWidthsChange(widths: DayViewColumnWidths): void;
  onOpenNutrientPreferences?(): void;
  onOpenNutrientBreakdown?(
    isoDate: string,
    groupId: NutrientGroupId,
    nutrientKey?: string
  ): void;
}

export interface DayViewScrollPosition {
  bodyScrollTop: number;
  tableScrollLeft: number;
}

export interface DayViewPort {
  mount(callbacks: DayViewCallbacks): void;
  render(state: DayViewState): void;
  clearTabState?(isoDate: string): void;
  clearAllTabStates?(): void;
  dispose(): void;
}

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

/** Formats numeric weights/calories cleanly with grouping and up to 1 decimal place. */
export function formatCompactMetric(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return new Intl.NumberFormat('en-GB', {
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
    minimumFractionDigits: 0,
  }).format(rounded);
}

/** Returns the normalized diary entry kind, defaulting omitted values to "food". */
function getEntryKind(item: DayFoodItem): DayDiaryEntryKind {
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

  return {
    foodCount,
    exerciseCount,
    noteCount,
    excludedDrinkCount,
    weightEaten: summary.weightEaten,
    hasGramEquivalentWeight,
    caloriesEaten: summary.caloriesEaten,
    kcalPerG,
    totalExercise: summary.totalExercise,
    netCalories: summary.netCalories,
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

/** Sorts diary entries by the chosen file-manager column, keeping blank numeric cells at the bottom. */
export function sortDayFoodItems(
  items: readonly DayFoodItem[],
  sortKey: DaySortKey | null,
  sortDir: DaySortDir
): DayFoodItem[] {
  if (!sortKey) return [...items];
  const factor = sortDir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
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
  });
}

/** Generates the Light/Dark theme stylesheet for the Day View main-panel tab. */
export function buildDayViewCss(): string {
  return `
    #cronometer-wb-day-view {
      --dv-surface: #ffffff;
      --dv-panel: #f8fafc;
      --dv-row-hover: #f1f5f9;
      --dv-group-bg: #dbeafe;
      --dv-note-bg: #fef9c3;
      --dv-exercise-bg: #dcfce7;
      --dv-note-badge-border: #ca8a04;
      --dv-note-badge-text: #854d0e;
      --dv-border: #e2e8f0;
      --dv-border-strong: #cbd5e1;
      --dv-text: #0f172a;
      --dv-text-strong: #000000;
      --dv-muted: #475569;
      --dv-blue: #2563eb;
      --dv-blue-tint: #eff6ff;
      --dv-blue-border: #bfdbfe;
      --dv-green: #16a34a;
      --dv-green-tint: #f0fdf4;
      --dv-green-border: #86efac;
      --dv-red: #dc2626;
      --dv-red-tint: #fef2f2;
      --dv-red-border: #fecaca;
      background-color: var(--dv-surface);
      color: var(--dv-text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
      user-select: text;
    }

    #cronometer-wb-day-view:focus {
      outline: none;
    }

    #cronometer-wb-day-view[data-theme="dark"] {
      --dv-surface: #0f172a;
      --dv-panel: #0b1120;
      --dv-row-hover: #1e293b;
      --dv-group-bg: #172554;
      --dv-note-bg: #2e2611;
      --dv-exercise-bg: #052e16;
      --dv-note-badge-border: #a16207;
      --dv-note-badge-text: #fde047;
      --dv-border: #1e293b;
      --dv-border-strong: #334155;
      --dv-text: #e2e8f0;
      --dv-text-strong: #f8fafc;
      --dv-muted: #94a3b8;
      --dv-blue: #60a5fa;
      --dv-blue-tint: #172554;
      --dv-blue-border: #1d4ed8;
      --dv-green: #4ade80;
      --dv-green-tint: #052e16;
      --dv-green-border: #166534;
      --dv-red: #f87171;
      --dv-red-tint: #450a0a;
      --dv-red-border: #991b1b;
    }

    .sc-dv-header {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border-strong);
      padding: 12px 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }

    .sc-dv-title-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-title {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
      color: var(--dv-text-strong);
      line-height: 1.3;
    }

    .sc-dv-today-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--dv-green-tint);
      border: 1px solid var(--dv-green-border);
      color: var(--dv-green);
    }

    .sc-dv-note-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11.5px;
      font-weight: 500;
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
    }

    .sc-dv-subtitle {
      margin-top: 3px;
      font-size: 12px;
      color: var(--dv-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-btn {
      background-color: var(--dv-surface);
      color: var(--dv-text);
      border: 1px solid var(--dv-border-strong);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.25;
      transition: background-color 0.14s ease, border-color 0.14s ease;
    }

    .sc-dv-btn:hover:not(:disabled) {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .sc-dv-btn-sm {
      padding: 4px 9px;
      font-size: 11.5px;
    }

    .sc-dv-btn-primary {
      background-color: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
    }

    .sc-dv-btn-primary:hover:not(:disabled) {
      background-color: #1d4ed8;
      border-color: #1d4ed8;
    }

    .sc-dv-body {
      flex: 1;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 16px 20px 28px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      min-height: 0;
    }

    .sc-dv-section {
      flex-shrink: 0;
      width: 100%;
      min-width: 0;
      overflow: hidden;
      box-sizing: border-box;
      border: 1px solid var(--dv-border-strong);
      border-radius: 8px;
      background-color: var(--dv-surface);
    }

    .sc-dv-toolbar {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border);
      border-radius: 7px 7px 0 0;
      padding: 8px 12px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-toolbar-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-section-heading {
      font-size: 13px;
      font-weight: 600;
      color: var(--dv-text-strong);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-count-hint {
      font-size: 11.5px;
      font-weight: 500;
      color: var(--dv-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-filter-input {
      background-color: var(--dv-surface);
      color: var(--dv-text-strong);
      border: 1px solid var(--dv-border-strong);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      width: 210px;
      max-width: 100%;
      box-sizing: border-box;
      outline: none;
    }

    .sc-dv-filter-input:focus {
      border-color: var(--dv-blue);
    }

    .sc-dv-banner {
      padding: 9px 12px;
      border-radius: 6px;
      font-size: 12px;
      line-height: 1.45;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-banner-info {
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
    }

    .sc-dv-banner-warn {
      background-color: var(--dv-red-tint);
      border: 1px solid var(--dv-red-border);
      color: var(--dv-red);
    }

    .sc-dv-table-wrap {
      width: 100%;
      overflow-x: auto;
      overflow-y: visible;
    }

    .sc-dv-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 12.5px;
      line-height: 1.4;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-col-filler {
      width: auto;
    }

    .sc-dv-filler-cell {
      padding: 0 !important;
    }

    .sc-dv-table thead th {
      position: relative;
      background-color: var(--dv-panel);
      color: var(--dv-muted);
      font-weight: 600;
      font-size: 11.5px;
      text-align: left;
      padding: 7px 14px 7px 12px;
      border-bottom: 1px solid var(--dv-border-strong);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      box-sizing: border-box;
    }

    .sc-dv-table thead th.sc-dv-num {
      text-align: right;
    }

    .sc-dv-col-resizer {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 7px;
      cursor: col-resize;
      z-index: 3;
    }

    .sc-dv-col-resizer::after {
      content: '';
      position: absolute;
      top: 5px;
      bottom: 5px;
      right: 1px;
      width: 1px;
      background-color: var(--dv-border-strong);
      opacity: 0.65;
      transition: background-color 0.12s ease, opacity 0.12s ease, width 0.12s ease;
    }

    .sc-dv-col-resizer:hover::after,
    .sc-dv-col-resizer.is-resizing::after {
      background-color: var(--dv-blue);
      opacity: 1;
      width: 2px;
    }

    .sc-dv-sort-btn {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sc-dv-sort-btn:hover {
      color: var(--dv-blue);
    }

    .sc-dv-table tbody tr.sc-dv-food-row {
      border-bottom: 1px solid var(--dv-border);
      transition: background-color 0.1s ease;
    }

    .sc-dv-table tbody tr.sc-dv-food-row:hover {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-table tbody tr.sc-dv-note-row {
      background-color: var(--dv-note-bg);
    }

    .sc-dv-table tbody tr.sc-dv-note-row:hover {
      filter: brightness(0.97);
    }

    .sc-dv-table tbody tr.sc-dv-exercise-row {
      background-color: var(--dv-exercise-bg);
    }

    .sc-dv-table tbody tr.sc-dv-exercise-row:hover {
      filter: brightness(0.97);
    }

    .sc-dv-table tbody td {
      padding: 6px 12px;
      color: var(--dv-text);
      vertical-align: middle;
      box-sizing: border-box;
    }

    .sc-dv-col-time {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--dv-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11.5px;
    }

    .sc-dv-col-name {
      color: var(--dv-text-strong);
      font-weight: 500;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .sc-dv-name-wrap {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      max-width: 100%;
    }

    .sc-dv-name-text-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      min-width: 0;
    }

    .sc-entry-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sc-entry-icon-img {
      display: block;
      object-fit: contain;
      border-radius: 3px;
    }

    .sc-dv-kind-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1.35;
      flex-shrink: 0;
    }

    .sc-dv-kind-note {
      background-color: var(--dv-surface);
      border: 1px solid var(--dv-note-badge-border);
      color: var(--dv-note-badge-text);
    }

    .sc-dv-kind-exercise {
      background-color: var(--dv-surface);
      border: 1px solid var(--dv-green-border);
      color: var(--dv-green);
    }

    .sc-dv-col-num {
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 500;
    }

    .sc-dv-cal-exercise {
      color: var(--dv-green);
      font-weight: 600;
    }

    .sc-dv-col-unit {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--dv-muted);
    }

    .sc-dv-group-row td {
      background-color: var(--dv-group-bg);
      border-top: 1px solid var(--dv-border-strong);
      border-bottom: 1px solid var(--dv-border);
      padding: 5px 12px;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--dv-text-strong);
    }

    .sc-dv-group-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-group-meta {
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-table tfoot td {
      background-color: var(--dv-panel);
      border-top: 1px solid var(--dv-border-strong);
      padding: 8px 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
      white-space: nowrap;
    }

    .sc-dv-table tfoot tr.sc-dv-foot-sub td {
      border-top: 1px solid var(--dv-border);
      padding: 6px 12px;
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-table tfoot tr:last-child td:first-child {
      border-bottom-left-radius: 7px;
    }

    .sc-dv-table tfoot tr:last-child td:last-child {
      border-bottom-right-radius: 7px;
    }

    .sc-dv-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--dv-muted);
      font-size: 12.5px;
      line-height: 1.5;
    }

    .sc-dv-summary-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
      padding: 12px;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-summary-card {
      background-color: var(--dv-panel);
      border: 1px solid var(--dv-border);
      border-radius: 6px;
      padding: 9px 11px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }

    .sc-dv-summary-card-accent {
      background-color: var(--dv-blue-tint);
      border-color: var(--dv-blue-border);
    }

    .sc-dv-summary-label {
      font-size: 11px;
      font-weight: 500;
      color: var(--dv-muted);
      line-height: 1.3;
    }

    .sc-dv-summary-value {
      font-size: 15px;
      font-weight: 600;
      color: var(--dv-text-strong);
      line-height: 1.3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sc-dv-summary-value-blue {
      color: var(--dv-blue);
    }

    .sc-dv-summary-value-green {
      color: var(--dv-green);
    }

    .sc-dv-summary-sub {
      font-size: 10.5px;
      color: var(--dv-muted);
      line-height: 1.3;
    }

    .sc-dv-macro-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 10px;
      margin-top: 2px;
      font-size: 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
    }

    .sc-dv-macro-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }

    .sc-dv-macro-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .sc-dv-macro-dot-fat {
      background-color: var(--dv-red);
    }

    .sc-dv-macro-dot-carbs {
      background-color: var(--dv-blue);
    }

    .sc-dv-macro-dot-protein {
      background-color: var(--dv-green);
    }
    ${buildDayViewNutrientsCss()}
  `;
}

/**
 * OOP main-panel Day View controller managing the fixed viewport container,
 * sort/filter UI state, and delegated header actions.
 */
export class CronometerDayView implements DayViewPort {
  private callbacks: DayViewCallbacks | null = null;
  private containerEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private lastState: DayViewState | null = null;
  private activeIsoDate: string | null = null;
  private filterQuery = '';
  private sortKey: DaySortKey | null = null;
  private sortDir: DaySortDir = 'asc';
  private activeResizeCleanup: (() => void) | null = null;
  private readonly scrollPositions = new Map<string, DayViewScrollPosition>();
  private lastNutrientColumnCount = 3;

  public mount(callbacks: DayViewCallbacks): void {
    this.callbacks = callbacks;
    this.ensureStyles();

    if (this.containerEl) return;
    const container = document.createElement('div');
    container.id = 'cronometer-wb-day-view';
    container.tabIndex = -1;
    Object.assign(container.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
      left: '0px',
      right: '0px',
      bottom: `${STATUS_BAR_HEIGHT}px`,
      display: 'none',
      flexDirection: 'column',
      boxSizing: 'border-box',
      zIndex: '999998',
      overflow: 'hidden',
    });

    document.body.appendChild(container);
    this.containerEl = container;

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.handleContainerResize();
      });
      this.resizeObserver.observe(container);
    }
  }

  public render(state: DayViewState): void {
    // Capture scroll of the previously visible day tab before hiding or re-rendering
    this.captureCurrentScroll();
    this.lastState = state;
    if (!this.containerEl) return;

    this.ensureStyles();
    this.containerEl.dataset.theme = state.theme;
    const themeColors = state.colors[state.theme];
    this.containerEl.style.setProperty('--dv-group-bg', themeColors.groupHeaderBg);
    this.containerEl.style.setProperty('--dv-note-bg', themeColors.noteRowBg);
    this.containerEl.style.setProperty('--dv-exercise-bg', themeColors.exerciseRowBg);

    this.containerEl.style.left = `${state.leftOffset}px`;
    this.containerEl.style.display = state.visible && state.date ? 'flex' : 'none';

    if (!state.visible || !state.date) {
      this.clearActiveResize();
      return;
    }

    const nextIso = toIsoDateKey(state.date);
    if (this.activeIsoDate !== nextIso) {
      this.activeIsoDate = nextIso;
      this.filterQuery = '';
      this.sortKey = null;
      this.sortDir = 'asc';
    }

    this.renderDom(state);
  }

  public clearTabState(isoDate: string): void {
    this.scrollPositions.delete(isoDate);
    if (this.activeIsoDate === isoDate) {
      this.activeIsoDate = null;
    }
  }

  public clearAllTabStates(): void {
    this.scrollPositions.clear();
    this.activeIsoDate = null;
  }

  public dispose(): void {
    this.clearActiveResize();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.scrollPositions.clear();
    this.containerEl?.remove();
    this.styleEl?.remove();
    this.containerEl = null;
    this.styleEl = null;
    this.callbacks = null;
    this.lastState = null;
    this.activeIsoDate = null;
  }

  private clearActiveResize(): void {
    if (this.activeResizeCleanup) {
      this.activeResizeCleanup();
      this.activeResizeCleanup = null;
    }
  }

  private ensureStyles(): void {
    if (this.styleEl && document.head.contains(this.styleEl)) return;
    const existing = document.getElementById(DAY_VIEW_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = DAY_VIEW_STYLE_ID;
    style.textContent = buildDayViewCss();
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private renderDom(state: DayViewState): void {
    if (!this.containerEl || !state.date) return;

    const date = state.date;
    const isoDate = toIsoDateKey(date);
    const snapshot = state.snapshot;
    const isToday = isSameCalendarDate(date, fromLocalJsDate());

    const totalEntryCount = snapshot?.foods.length ?? 0;

    const subtitleText = state.loading
      ? snapshot
        ? `Syncing ${formatShortDisplayDate(date)} with Cronometer… (showing cached ${totalEntryCount} ${totalEntryCount === 1 ? 'entry' : 'entries'})`
        : `Syncing ${formatShortDisplayDate(date)} with Cronometer…`
      : snapshot
        ? this.formatSnapshotSummary(state, snapshot)
        : `Ready to load ${formatShortDisplayDate(date)}.`;

    const loadingBannerHtml = state.loading
      ? `<div class="sc-dv-banner sc-dv-banner-info"><span>Syncing underlying Cronometer Diary to ${escapeHtml(formatShortDisplayDate(date))}…</span></div>`
      : '';

    const warningBannerHtml = snapshot?.syncWarning
      ? `<div class="sc-dv-banner sc-dv-banner-warn"><span>${escapeHtml(snapshot.syncWarning)}</span><button type="button" class="sc-dv-btn" data-dv-action="open-cronometer">Open Cronometer Page</button></div>`
      : '';

    const isDefaultWidths = areDayViewColumnWidthsDefault(state.columnWidths);
    const nutrientGroupsCount = state.nutrientsState?.computation?.groups.length ?? 0;
    const nutrientColumnCount = computeNutrientMasonryColumnCount(
      this.getAvailableNutrientsWidth(state),
      nutrientGroupsCount
    );
    this.lastNutrientColumnCount = nutrientColumnCount;

    this.clearActiveResize();
    this.containerEl.innerHTML = `
      <header class="sc-dv-header">
        <div>
          <div class="sc-dv-title-row">
            <h2 class="sc-dv-title">${escapeHtml(formatFullDisplayDate(date))}</h2>
            ${isToday ? '<span class="sc-dv-today-badge">Today</span>' : ''}
          </div>
          <div class="sc-dv-subtitle">${escapeHtml(subtitleText)}</div>
        </div>
        <div class="sc-dv-actions">
          <button type="button" class="sc-dv-btn" data-dv-action="refresh" ${state.loading ? 'disabled' : ''}>Refresh</button>
          <button type="button" class="sc-dv-btn sc-dv-btn-primary" data-dv-action="open-cronometer">Cronometer Page</button>
          <button type="button" class="sc-dv-btn" data-dv-action="close" title="Close ${escapeHtml(formatShortDisplayDate(date))}">Close</button>
        </div>
      </header>

      <div class="sc-dv-body" data-dv-body>
        ${loadingBannerHtml}
        ${warningBannerHtml}

        <section class="sc-dv-section" aria-label="Diary">
          <div class="sc-dv-toolbar">
            <div class="sc-dv-section-heading">
              <span>Diary</span>
              <span class="sc-dv-count-hint" data-dv-count-hint>${escapeHtml(this.formatCountHint(snapshot))}</span>
            </div>
            <div class="sc-dv-toolbar-controls">
              <button
                type="button"
                class="sc-dv-btn sc-dv-btn-sm"
                data-dv-action="reset-widths"
                title="Reset all column widths to defaults"
                ${isDefaultWidths ? 'disabled' : ''}
              >Reset widths</button>
              <input
                type="text"
                class="sc-dv-filter-input"
                data-dv-filter
                placeholder="Filter diary…"
                aria-label="Filter diary"
                value="${escapeHtml(this.filterQuery)}"
              />
            </div>
          </div>
          <div class="sc-dv-table-wrap" data-dv-table-wrap>
            ${this.buildFoodsTableHtml(state)}
          </div>
        </section>

        <div data-dv-summary-wrap>
          ${this.buildSummarySectionHtml(state)}
        </div>

        <div data-dv-nutrients-wrap>
          ${buildDayViewNutrientsSectionHtml(
            state.nutrientsState,
            Boolean(snapshot && snapshot.foodCount > 0),
            nutrientColumnCount
          )}
        </div>
      </div>
    `;

    this.bindHeaderEvents(date, isoDate);
    this.bindNutrientEvents(isoDate);
    this.bindTableEvents();
    this.bindScrollTracking(isoDate);
    this.restoreScroll(isoDate);
  }

  private formatCountHint(snapshot: DayDiarySnapshot | null): string {
    if (!snapshot) return '0 items';
    const total = snapshot.foods.length;
    const shown = filterDayFoodItems(snapshot.foods, this.filterQuery).length;
    if (this.filterQuery.trim().length > 0) {
      return `${shown} of ${total}`;
    }
    const parts: string[] = [];
    if (snapshot.foodCount > 0 || (snapshot.exerciseCount === 0 && snapshot.noteCount === 0)) {
      parts.push(`${snapshot.foodCount} ${snapshot.foodCount === 1 ? 'food' : 'foods'}`);
    }
    if (snapshot.exerciseCount > 0) {
      parts.push(`${snapshot.exerciseCount} exercise`);
    }
    if (snapshot.noteCount > 0) {
      parts.push(`${snapshot.noteCount} ${snapshot.noteCount === 1 ? 'note' : 'notes'}`);
    }
    return parts.join(' · ');
  }

  private formatSnapshotSummary(state: DayViewState, snapshot: DayDiarySnapshot): string {
    const summary = computeDayViewSummary({
      items: snapshot.foods,
      drinks: state.drinks,
      mappings: state.mappings,
      endings: state.endings,
      macros: snapshot.macros,
      calorieType: snapshot.calorieType,
    });
    const parts: string[] = [];
    if (snapshot.foodCount > 0 || (snapshot.exerciseCount === 0 && snapshot.noteCount === 0)) {
      parts.push(`${snapshot.foodCount} ${snapshot.foodCount === 1 ? 'food' : 'foods'}`);
    }
    if (snapshot.exerciseCount > 0) {
      parts.push(`${snapshot.exerciseCount} exercise`);
    }
    if (snapshot.noteCount > 0) {
      parts.push(`${snapshot.noteCount} ${snapshot.noteCount === 1 ? 'note' : 'notes'}`);
    }
    if (summary.hasGramEquivalentWeight) {
      parts.push(`${formatCompactMetric(Math.round(summary.weightEaten))} g`);
    }
    if (summary.exerciseCount > 0) {
      parts.push(`${formatCompactMetric(Math.round(summary.caloriesEaten))} ${summary.calorieType} food`);
      parts.push(`${formatCompactMetric(Math.round(summary.totalExercise))} ${summary.calorieType} exercise`);
      parts.push(`${formatCompactMetric(Math.round(summary.netCalories))} ${summary.calorieType} net`);
    } else if (summary.foodCount > 0) {
      parts.push(`${formatCompactMetric(Math.round(summary.caloriesEaten))} ${summary.calorieType}`);
    }
    return parts.join(' · ');
  }

  private buildColResizerHandle(colKey: DayViewColumnKey): string {
    return `<span class="sc-dv-col-resizer" data-dv-col-resize="${colKey}" title="Drag to resize column · Double-click to reset width" aria-hidden="true"></span>`;
  }

  private buildSortHeader(key: DaySortKey, label: string, isNumeric = false): string {
    const arrow =
      this.sortKey === key ? (this.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    const thClass = isNumeric ? ' class="sc-dv-num"' : '';
    return `<th${thClass}><button type="button" class="sc-dv-sort-btn" data-dv-sort="${key}">${escapeHtml(label)}${arrow}</button>${this.buildColResizerHandle(key)}</th>`;
  }

  private buildPlainHeader(colKey: DayViewColumnKey, label: string): string {
    return `<th><span>${escapeHtml(label)}</span>${this.buildColResizerHandle(colKey)}</th>`;
  }

  private buildFoodsTableHtml(state: DayViewState): string {
    const snapshot = state.snapshot;
    if (!snapshot) {
      return state.loading
        ? '<div class="sc-dv-empty">Loading diary from Cronometer…</div>'
        : '<div class="sc-dv-empty">No diary data loaded yet. Click Refresh to read from Cronometer.</div>';
    }

    if (snapshot.foods.length === 0) {
      const label = state.date ? formatShortDisplayDate(state.date) : snapshot.isoDate;
      return `<div class="sc-dv-empty">No diary entries logged for ${escapeHtml(label)}.</div>`;
    }

    const filtered = filterDayFoodItems(snapshot.foods, this.filterQuery);
    if (filtered.length === 0) {
      return `<div class="sc-dv-empty">No diary entries match “${escapeHtml(this.filterQuery)}”.</div>`;
    }

    const rowsToRender = sortDayFoodItems(filtered, this.sortKey, this.sortDir);
    const showGroupDividers =
      this.sortKey === null && rowsToRender.some((item) => Boolean(item.meal));

    const bodyChunks: string[] = [];
    if (showGroupDividers) {
      const groupTotals = new Map<
        string,
        {
          count: number;
          foodCount: number;
          exerciseCount: number;
          foodCalories: number;
          exerciseCalories: number;
          unit: string;
        }
      >();
      for (const item of rowsToRender) {
        const key = item.meal || 'Uncategorized';
        const kind = getEntryKind(item);
        const prev = groupTotals.get(key) ?? {
          count: 0,
          foodCount: 0,
          exerciseCount: 0,
          foodCalories: 0,
          exerciseCalories: 0,
          unit: item.calorieType || snapshot.calorieType,
        };
        prev.count += 1;
        if (item.calorieType && !prev.unit) prev.unit = item.calorieType;
        if (kind === 'food' && item.calories !== null) {
          prev.foodCount += 1;
          prev.foodCalories += item.name.toLowerCase().startsWith('negative adj')
            ? -item.calories
            : item.calories;
        } else if (kind === 'exercise' && item.calories !== null) {
          prev.exerciseCount += 1;
          prev.exerciseCalories += item.calories;
        }
        groupTotals.set(key, prev);
      }

      let lastMeal: string | null = null;
      for (const item of rowsToRender) {
        const mealKey = item.meal || 'Uncategorized';
        if (mealKey !== lastMeal) {
          lastMeal = mealKey;
          const meta = groupTotals.get(mealKey);
          const metaParts: string[] = [];
          if (meta) {
            metaParts.push(`${meta.count} ${meta.count === 1 ? 'item' : 'items'}`);
            if (meta.foodCount > 0) {
              metaParts.push(`${formatCompactMetric(meta.foodCalories)} ${meta.unit}`);
            }
            if (meta.exerciseCount > 0) {
              metaParts.push(`${formatCompactMetric(meta.exerciseCalories)} ${meta.unit} exercise`);
            }
          }
          bodyChunks.push(`
            <tr class="sc-dv-group-row">
              <td colspan="6">
                <div class="sc-dv-group-inner">
                  <span>${escapeHtml(mealKey)}</span>
                  <span class="sc-dv-group-meta">${escapeHtml(metaParts.join(' · '))}</span>
                </div>
              </td>
              <td class="sc-dv-filler-cell"></td>
            </tr>
          `);
        }
        bodyChunks.push(this.buildFoodRowHtml(item, state));
      }
    } else {
      for (const item of rowsToRender) {
        bodyChunks.push(this.buildFoodRowHtml(item, state));
      }
    }

    const visibleSummary = computeDayViewSummary({
      items: rowsToRender,
      drinks: state.drinks,
      mappings: state.mappings,
      endings: state.endings,
      macros: snapshot.macros,
      calorieType: snapshot.calorieType,
    });

    const isFiltered = this.filterQuery.trim().length > 0;
    const foodRowLabel =
      visibleSummary.exerciseCount > 0
        ? `Food total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? 'food' : 'foods'})`
        : isFiltered
          ? `Showing ${rowsToRender.length} of ${snapshot.foods.length}`
          : `Total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? 'food' : 'foods'})`;

    const exerciseFooterHtml =
      visibleSummary.exerciseCount > 0
        ? `
          <tr class="sc-dv-foot-sub">
            <td colspan="2">Exercise (${visibleSummary.exerciseCount} ${visibleSummary.exerciseCount === 1 ? 'entry' : 'entries'})</td>
            <td class="sc-dv-col-num">—</td>
            <td class="sc-dv-col-unit"></td>
            <td class="sc-dv-col-num sc-dv-cal-exercise">${escapeHtml(formatCompactMetric(visibleSummary.totalExercise === 0 ? 0 : -visibleSummary.totalExercise))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
          <tr>
            <td colspan="2">Net calories</td>
            <td class="sc-dv-col-num"></td>
            <td class="sc-dv-col-unit"></td>
            <td class="sc-dv-col-num">${escapeHtml(formatCompactMetric(visibleSummary.netCalories))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
        `
        : '';

    const colgroupHtml = DAY_VIEW_COLUMN_KEYS.map(
      (key) => `<col data-dv-col="${key}" style="width: ${state.columnWidths[key]}px;" />`
    ).join('');
    const totalColsWidth = computeTotalTableWidth(state.columnWidths);

    return `
      <table class="sc-dv-table" data-dv-table style="min-width: ${totalColsWidth}px;">
        <colgroup>
          ${colgroupHtml}
          <col class="sc-dv-col-filler" />
        </colgroup>
        <thead>
          <tr>
            ${this.buildSortHeader('time', DAY_VIEW_COLUMN_BOUNDS.time.label)}
            ${this.buildSortHeader('name', DAY_VIEW_COLUMN_BOUNDS.name.label)}
            ${this.buildSortHeader('weight', DAY_VIEW_COLUMN_BOUNDS.weight.label, true)}
            ${this.buildPlainHeader('weightType', DAY_VIEW_COLUMN_BOUNDS.weightType.label)}
            ${this.buildSortHeader('calories', DAY_VIEW_COLUMN_BOUNDS.calories.label, true)}
            ${this.buildPlainHeader('calorieType', DAY_VIEW_COLUMN_BOUNDS.calorieType.label)}
            <th class="sc-dv-filler-cell" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          ${bodyChunks.join('')}
        </tbody>
        <tfoot>
          <tr${visibleSummary.exerciseCount > 0 ? ' class="sc-dv-foot-sub"' : ''}>
            <td colspan="2">${escapeHtml(foodRowLabel)}</td>
            <td class="sc-dv-col-num">${visibleSummary.hasGramEquivalentWeight ? escapeHtml(formatCompactMetric(visibleSummary.weightEaten)) : '—'}</td>
            <td class="sc-dv-col-unit">${visibleSummary.hasGramEquivalentWeight ? 'g' : ''}</td>
            <td class="sc-dv-col-num">${escapeHtml(formatCompactMetric(visibleSummary.caloriesEaten))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
          ${exerciseFooterHtml}
        </tfoot>
      </table>
    `;
  }

  private buildSummarySectionHtml(state: DayViewState): string {
    const snapshot = state.snapshot;
    if (!snapshot || snapshot.foods.length === 0) {
      return '';
    }

    const isFiltered = this.filterQuery.trim().length > 0;
    const filtered = filterDayFoodItems(snapshot.foods, this.filterQuery);
    const summary = computeDayViewSummary({
      items: filtered,
      drinks: state.drinks,
      mappings: state.mappings,
      endings: state.endings,
      macros: snapshot.macros,
      calorieType: snapshot.calorieType,
    });

    const drinkNote =
      summary.excludedDrinkCount > 0
        ? `Excludes ${summary.excludedDrinkCount} ${summary.excludedDrinkCount === 1 ? 'drink' : 'drinks'}`
        : 'Drinks excluded per settings';
    const fullDaySubHtml = isFiltered ? '<div class="sc-dv-summary-sub">Full day</div>' : '';
    const summaryHintHtml = isFiltered
      ? '<span class="sc-dv-count-hint">Filtered entries · macros &amp; saturated fat reflect full day</span>'
      : '';

    return `
      <section class="sc-dv-section" aria-label="Day Summary">
        <div class="sc-dv-toolbar">
          <div class="sc-dv-section-heading">
            <span>Summary</span>
            ${summaryHintHtml}
          </div>
        </div>
        <div class="sc-dv-summary-grid">
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Weight eaten</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.weightEaten)))} g</div>
            <div class="sc-dv-summary-sub">${escapeHtml(drinkNote)}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Calories eaten</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.caloriesEaten)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">${summary.foodCount} ${summary.foodCount === 1 ? 'food' : 'foods'}</div>
          </div>
          <div class="sc-dv-summary-card sc-dv-summary-card-accent">
            <div class="sc-dv-summary-label">kcal/g</div>
            <div class="sc-dv-summary-value sc-dv-summary-value-blue">${escapeHtml(summary.kcalPerG)}</div>
            <div class="sc-dv-summary-sub">Energy density</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Total exercise</div>
            <div class="sc-dv-summary-value${summary.totalExercise > 0 ? ' sc-dv-summary-value-green' : ''}">${escapeHtml(formatCompactMetric(Math.round(summary.totalExercise)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">${summary.exerciseCount} ${summary.exerciseCount === 1 ? 'entry' : 'entries'}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Net calories</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.netCalories)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">Eaten minus exercise</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Saturated fat</div>
            <div class="sc-dv-summary-value">${escapeHtml(summary.macros.saturatedFat)}</div>
            ${fullDaySubHtml}
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Macronutrient ratios</div>
            <div class="sc-dv-macro-row">
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-fat"></span>Fat ${escapeHtml(summary.macros.fatPercent)}</span>
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-carbs"></span>Carbs ${escapeHtml(summary.macros.carbsPercent)}</span>
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-protein"></span>Protein ${escapeHtml(summary.macros.proteinPercent)}</span>
            </div>
            ${fullDaySubHtml}
          </div>
        </div>
      </section>
    `;
  }

  private buildFoodRowHtml(item: DayFoodItem, state: DayViewState): string {
    const kind = getEntryKind(item);
    const resolvedIcon = resolveEntryIcon({ kind, name: item.name }, state.icons);
    const fallbackIcon = state.icons.defaults[kind];
    const iconHtml = renderIconSpecHtml(resolvedIcon, {
      theme: state.theme,
      size: 16,
      resolveLucideSvg: state.resolveLucideSvg,
      fallbackSpec: fallbackIcon,
    });

    if (kind === 'note') {
      return `
        <tr class="sc-dv-food-row sc-dv-note-row">
          <td class="sc-dv-col-time">${escapeHtml(item.time || '—')}</td>
          <td class="sc-dv-col-name">
            <span class="sc-dv-name-wrap">
              ${iconHtml}
              <span class="sc-dv-name-text-group">
                <span class="sc-dv-kind-badge sc-dv-kind-note">Note</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
            </span>
          </td>
          <td class="sc-dv-col-num"></td>
          <td class="sc-dv-col-unit"></td>
          <td class="sc-dv-col-num"></td>
          <td class="sc-dv-col-unit"></td>
          <td class="sc-dv-filler-cell"></td>
        </tr>
      `;
    }

    if (kind === 'exercise') {
      return `
        <tr class="sc-dv-food-row sc-dv-exercise-row">
          <td class="sc-dv-col-time">${escapeHtml(item.time || '—')}</td>
          <td class="sc-dv-col-name">
            <span class="sc-dv-name-wrap">
              ${iconHtml}
              <span class="sc-dv-name-text-group">
                <span class="sc-dv-kind-badge sc-dv-kind-exercise">Exercise</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
            </span>
          </td>
          <td class="sc-dv-col-num">${item.weight !== null ? escapeHtml(formatCompactMetric(item.weight)) : '—'}</td>
          <td class="sc-dv-col-unit">${escapeHtml(item.weightType || '')}</td>
          <td class="sc-dv-col-num sc-dv-cal-exercise">${item.calories !== null ? escapeHtml(formatCompactMetric(item.calories)) : '—'}</td>
          <td class="sc-dv-col-unit">${escapeHtml(item.calorieType || 'kcal')}</td>
          <td class="sc-dv-filler-cell"></td>
        </tr>
      `;
    }

    return `
      <tr class="sc-dv-food-row">
        <td class="sc-dv-col-time">${escapeHtml(item.time || '—')}</td>
        <td class="sc-dv-col-name">
          <span class="sc-dv-name-wrap">
            ${iconHtml}
            <span>${escapeHtml(item.name)}</span>
          </span>
        </td>
        <td class="sc-dv-col-num">${item.weight !== null ? escapeHtml(formatCompactMetric(item.weight)) : '—'}</td>
        <td class="sc-dv-col-unit">${escapeHtml(item.weightType || '—')}</td>
        <td class="sc-dv-col-num">${item.calories !== null ? escapeHtml(formatCompactMetric(item.calories)) : '—'}</td>
        <td class="sc-dv-col-unit">${escapeHtml(item.calorieType || 'kcal')}</td>
        <td class="sc-dv-filler-cell"></td>
      </tr>
    `;
  }

  private bindHeaderEvents(date: CalendarDate, isoDate: string): void {
    if (!this.containerEl) return;

    for (const btn of Array.from(
      this.containerEl.querySelectorAll<HTMLButtonElement>('[data-dv-action]')
    )) {
      btn.addEventListener('click', () => {
        const action = btn.dataset.dvAction;
        if (action === 'refresh') {
          this.callbacks?.onRefresh(date);
        } else if (action === 'open-cronometer') {
          this.callbacks?.onOpenCronometerPage();
        } else if (action === 'close') {
          this.callbacks?.onCloseTab(isoDate);
        } else if (action === 'reset-widths') {
          this.callbacks?.onColumnWidthsChange(createDefaultDayViewColumnWidths());
        }
      });
    }

    const filterInput = this.containerEl.querySelector<HTMLInputElement>('[data-dv-filter]');
    if (filterInput) {
      filterInput.addEventListener('input', () => {
        this.filterQuery = filterInput.value;
        this.rerenderTableOnly();
      });
    }
  }

  private bindNutrientEvents(isoDate: string): void {
    if (!this.containerEl) return;
    const nutrientsWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-nutrients-wrap]');
    if (!nutrientsWrap) return;

    const configBtn = nutrientsWrap.querySelector<HTMLButtonElement>(
      '[data-dv-action="open-nutrient-prefs"]'
    );
    if (configBtn && !configBtn.dataset.dvBound) {
      configBtn.dataset.dvBound = '1';
      configBtn.addEventListener('click', () => {
        this.callbacks?.onOpenNutrientPreferences?.();
      });
    }

    for (const btn of Array.from(
      nutrientsWrap.querySelectorAll<HTMLButtonElement>('[data-dv-nutrient-breakdown-group]')
    )) {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const groupId = btn.dataset.dvNutrientBreakdownGroup as NutrientGroupId | undefined;
        if (!groupId) return;
        this.callbacks?.onOpenNutrientBreakdown?.(isoDate, groupId);
      });
    }

    for (const rowEl of Array.from(
      nutrientsWrap.querySelectorAll<HTMLTableRowElement>('tr[data-dv-nutrient-row]')
    )) {
      rowEl.addEventListener('click', () => {
        const nutrientKey = rowEl.dataset.dvNutrientRow;
        const groupId = rowEl.dataset.dvNutrientRowGroup as NutrientGroupId | undefined;
        if (!groupId || !nutrientKey) return;
        this.callbacks?.onOpenNutrientBreakdown?.(isoDate, groupId, nutrientKey);
      });
    }
  }

  private bindTableEvents(): void {
    if (!this.containerEl) return;
    for (const btn of Array.from(
      this.containerEl.querySelectorAll<HTMLButtonElement>('[data-dv-sort]')
    )) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.dvSort as DaySortKey | undefined;
        if (!key) return;
        if (this.sortKey !== key) {
          this.sortKey = key;
          this.sortDir = 'asc';
        } else if (this.sortDir === 'asc') {
          this.sortDir = 'desc';
        } else {
          this.sortKey = null;
          this.sortDir = 'asc';
        }
        this.rerenderTableOnly();
      });
    }

    for (const img of Array.from(
      this.containerEl.querySelectorAll<HTMLImageElement>('img.sc-entry-icon-img')
    )) {
      img.addEventListener('error', () => {
        const wrap = img.closest<HTMLElement>('[data-sc-icon-fallback-html]');
        const fallbackHtml = wrap?.dataset.scIconFallbackHtml;
        if (wrap && fallbackHtml) {
          wrap.innerHTML = fallbackHtml;
        }
      });
    }

    for (const handle of Array.from(
      this.containerEl.querySelectorAll<HTMLElement>('[data-dv-col-resize]')
    )) {
      const colKey = handle.dataset.dvColResize as DayViewColumnKey | undefined;
      if (!colKey || !DAY_VIEW_COLUMN_BOUNDS[colKey]) continue;

      handle.addEventListener('dblclick', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (!this.lastState) return;
        const nextWidths: DayViewColumnWidths = {
          ...this.lastState.columnWidths,
          [colKey]: DAY_VIEW_COLUMN_BOUNDS[colKey].defaultWidth,
        };
        this.callbacks?.onColumnWidthsChange(nextWidths);
      });

      handle.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0 || !this.lastState || !this.containerEl) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.clearActiveResize();

        const colEl = this.containerEl.querySelector<HTMLTableColElement>(
          `col[data-dv-col="${colKey}"]`
        );
        const tableEl = this.containerEl.querySelector<HTMLTableElement>('[data-dv-table]');
        const startX = ev.clientX;
        const startWidth = this.lastState.columnWidths[colKey];
        const workingWidths: DayViewColumnWidths = { ...this.lastState.columnWidths };

        handle.classList.add('is-resizing');
        document.body.style.cursor = 'col-resize';

        const onMove = (moveEv: MouseEvent): void => {
          const nextWidth = clampDayViewColumnWidth(
            colKey,
            startWidth + (moveEv.clientX - startX),
            startWidth
          );
          workingWidths[colKey] = nextWidth;
          if (colEl) {
            colEl.style.width = `${nextWidth}px`;
          }
          if (tableEl) {
            tableEl.style.minWidth = `${computeTotalTableWidth(workingWidths)}px`;
          }
        };

        const cleanup = (): void => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          handle.classList.remove('is-resizing');
          document.body.style.cursor = '';
        };

        const onUp = (): void => {
          cleanup();
          if (this.activeResizeCleanup === cleanup) {
            this.activeResizeCleanup = null;
          }
          if (workingWidths[colKey] !== startWidth) {
            this.callbacks?.onColumnWidthsChange(workingWidths);
          }
        };

        this.activeResizeCleanup = cleanup;
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }
  }

  private rerenderTableOnly(): void {
    if (!this.containerEl || !this.lastState) return;
    this.captureCurrentScroll();
    this.clearActiveResize();
    const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');
    if (tableWrap) {
      tableWrap.innerHTML = this.buildFoodsTableHtml(this.lastState);
      this.bindTableEvents();
      if (this.activeIsoDate) {
        const saved = this.scrollPositions.get(this.activeIsoDate);
        if (saved) {
          tableWrap.scrollLeft = saved.tableScrollLeft;
        }
      }
    }
    const countHint = this.containerEl.querySelector<HTMLElement>('[data-dv-count-hint]');
    if (countHint) {
      countHint.textContent = this.formatCountHint(this.lastState.snapshot);
    }
    const summaryWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-summary-wrap]');
    if (summaryWrap) {
      summaryWrap.innerHTML = this.buildSummarySectionHtml(this.lastState);
    }
  }

  private getAvailableNutrientsWidth(state: DayViewState): number {
    const measured = this.containerEl?.clientWidth ?? 0;
    const viewportFallback =
      typeof window !== 'undefined' ? Math.max(0, window.innerWidth - state.leftOffset) : 0;
    const containerWidth = measured > 0 ? measured : viewportFallback;
    // Subtract .sc-dv-body horizontal padding (32px) + section border & inner padding (26px)
    return Math.max(0, containerWidth - 58);
  }

  private handleContainerResize(): void {
    if (!this.containerEl || this.containerEl.style.display === 'none' || !this.lastState?.visible) {
      return;
    }
    const groupsCount = this.lastState.nutrientsState?.computation?.groups.length ?? 0;
    if (groupsCount <= 1) return;
    const nextCols = computeNutrientMasonryColumnCount(
      this.getAvailableNutrientsWidth(this.lastState),
      groupsCount
    );
    if (nextCols === this.lastNutrientColumnCount) return;
    this.lastNutrientColumnCount = nextCols;

    const nutrientsWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-nutrients-wrap]');
    if (!nutrientsWrap) return;
    this.captureCurrentScroll();
    nutrientsWrap.innerHTML = buildDayViewNutrientsSectionHtml(
      this.lastState.nutrientsState,
      Boolean(this.lastState.snapshot && this.lastState.snapshot.foodCount > 0),
      nextCols
    );
    if (this.activeIsoDate) {
      this.bindNutrientEvents(this.activeIsoDate);
      this.restoreScroll(this.activeIsoDate);
    }
  }

  private captureCurrentScroll(): void {
    if (!this.containerEl || this.containerEl.style.display === 'none' || !this.activeIsoDate) {
      return;
    }
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-dv-body]');
    if (!bodyEl) return;
    const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');
    this.scrollPositions.set(this.activeIsoDate, {
      bodyScrollTop: bodyEl.scrollTop,
      tableScrollLeft: tableWrap?.scrollLeft ?? 0,
    });
  }

  private bindScrollTracking(isoDate: string): void {
    if (!this.containerEl) return;
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-dv-body]');
    const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');

    const save = (): void => {
      if (this.activeIsoDate !== isoDate) return;
      this.scrollPositions.set(isoDate, {
        bodyScrollTop: bodyEl?.scrollTop ?? 0,
        tableScrollLeft: tableWrap?.scrollLeft ?? 0,
      });
    };

    bodyEl?.addEventListener('scroll', save, { passive: true });
    tableWrap?.addEventListener('scroll', save, { passive: true });
  }

  private restoreScroll(isoDate: string): void {
    if (!this.containerEl) return;
    const saved = this.scrollPositions.get(isoDate);
    if (!saved) return;
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-dv-body]');
    const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');

    const apply = (): void => {
      if (this.activeIsoDate !== isoDate) return;
      if (bodyEl) {
        bodyEl.scrollTop = saved.bodyScrollTop;
      }
      if (tableWrap) {
        tableWrap.scrollLeft = saved.tableScrollLeft;
      }
    };

    apply();
    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function' &&
      saved.bodyScrollTop > 0 &&
      bodyEl &&
      bodyEl.scrollTop !== saved.bodyScrollTop
    ) {
      window.requestAnimationFrame(() => apply());
    }
  }
}
