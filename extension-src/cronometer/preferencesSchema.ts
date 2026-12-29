// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure schema, toast filtering, and unified JSON export/import helpers
 * for user preferences, API profiles, and the five Cronometer config dictionaries.
 * Docs:
 * - JSON API: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON
 * - Blob / Download: https://developer.mozilla.org/en-US/docs/Web/API/Blob
 */

import {
  DEFAULT_CLOUD_PREFS_PATH,
  isCloudDriveProvider,
  isValidGoogleDriveFolderId,
  normalizeCloudFolderPath,
} from '../infrastructure/h2BridgeClient.ts';
import { ValidationError } from '../shared/errors.ts';
import { mergeUniqueExclusions } from '../shared/exclusions.ts';
import { validateStringArray, validateStringMap } from '../shared/validation.ts';
import { CronometerApiProfiles, mergeStoredApiProfiles } from './apiProfiles.ts';
import { validateShortcodesMap } from './configTransfer.ts';
import {
  cloneDayViewIcons,
  createDefaultDayViewIcons,
  normalizeDayViewIcons,
} from './iconEngine.ts';
import {
  cloneDayViewNutrients,
  createDefaultDayViewNutrients,
  createDefaultNutrientGroupOrder,
  normalizeDayViewNutrients,
  normalizeNutrientGroupOrder,
} from './nutrientCatalog.ts';
import {
  DayViewColorPreferences,
  DayViewColumnKey,
  DayViewColumnWidths,
  DayViewThemeColors,
  MappingsMap,
  ShortcodesMap,
  ToastTone,
  UserPreferences,
} from './types.ts';

export const UNIFIED_PREFERENCES_SCHEMA_VERSION = 1;

export const DAY_VIEW_COLUMN_KEYS: readonly DayViewColumnKey[] = [
  'time',
  'name',
  'weight',
  'weightType',
  'calories',
  'calorieType',
] as const;

export const DAY_VIEW_COLUMN_BOUNDS: Record<
  DayViewColumnKey,
  { min: number; max: number; defaultWidth: number; label: string }
> = {
  time: { min: 56, max: 200, defaultWidth: 82, label: 'Time' },
  name: { min: 160, max: 900, defaultWidth: 380, label: 'Food Name' },
  weight: { min: 64, max: 220, defaultWidth: 92, label: 'Amount' },
  weightType: { min: 72, max: 260, defaultWidth: 112, label: 'Amount Unit' },
  calories: { min: 68, max: 220, defaultWidth: 92, label: 'Calories' },
  calorieType: { min: 72, max: 240, defaultWidth: 112, label: 'Calories Unit' },
};

export const DEFAULT_DAY_VIEW_COLORS: DayViewColorPreferences = {
  light: {
    groupHeaderBg: '#dcfce7',
    noteRowBg: '#fef9c3',
    exerciseRowBg: '#ecfdf5',
  },
  dark: {
    groupHeaderBg: '#14532d',
    noteRowBg: '#2e2611',
    exerciseRowBg: '#052e16',
  },
};

const LEGACY_DEFAULT_GROUP_HEADER_LIGHT = '#dbeafe';
const LEGACY_DEFAULT_EXERCISE_LIGHT = '#dcfce7';
const LEGACY_DEFAULT_GROUP_HEADER_DARK = '#172554';

export interface UnifiedPreferencesSnapshot {
  preferences: UserPreferences;
  apiProfiles: CronometerApiProfiles;
  shortcodes: ShortcodesMap;
  mappings: MappingsMap;
  drinks: string[];
  endings: string[];
  exclusions: string[];
}

export interface UnifiedPreferencesExport extends UnifiedPreferencesSnapshot {
  schemaVersion: typeof UNIFIED_PREFERENCES_SCHEMA_VERSION;
  exportedAt: string;
}

export const MIN_DAILY_CALORIE_TARGET_KCAL = 100;
export const MAX_DAILY_CALORIE_TARGET_KCAL = 25000;

export type FoodSourceTier = 'lab' | 'national' | 'branded';

export interface FoodSourceMeta {
  key: string;
  label: string;
  description: string;
  tier: FoodSourceTier;
}

export const KNOWN_FOOD_SOURCES: readonly FoodSourceMeta[] = [
  {
    key: 'NCCDB',
    label: 'NCCDB',
    description: 'Nutrition Coordinating Center (full lab micronutrients)',
    tier: 'lab',
  },
  {
    key: 'USDA',
    label: 'USDA',
    description: 'USDA SR28 & Foundation Foods (full lab micronutrients)',
    tier: 'lab',
  },
  {
    key: 'CUSTOM',
    label: 'Custom Food',
    description: 'Your own custom foods',
    tier: 'lab',
  },
  {
    key: 'RECIPE',
    label: 'Recipe / Meal',
    description: 'Your custom recipes and meals',
    tier: 'lab',
  },
  {
    key: 'CNF',
    label: 'CNF',
    description: 'Canadian Nutrient File (national lab database)',
    tier: 'national',
  },
  {
    key: 'NUTTAB',
    label: 'NUTTAB',
    description: 'Australian Food Composition Database',
    tier: 'national',
  },
  {
    key: 'IFCT',
    label: 'IFCT',
    description: 'Indian Food Composition Tables',
    tier: 'national',
  },
  {
    key: 'CRDB',
    label: 'CRDB',
    description: 'Cronometer community / packaged entries (often label-only)',
    tier: 'branded',
  },
  {
    key: 'USDA_BRANDED',
    label: 'USDA Branded',
    description: 'USDA Branded Food Products (nutrition label only)',
    tier: 'branded',
  },
  {
    key: 'ESHA',
    label: 'ESHA',
    description: 'ESHA Research branded database (often macros only)',
    tier: 'branded',
  },
  {
    key: 'UPC',
    label: 'UPC / Barcode',
    description: 'Packaged barcode scans (nutrition label only)',
    tier: 'branded',
  },
  {
    key: 'OTHER',
    label: 'Other / Unknown',
    description: 'Any other or unlisted food database source',
    tier: 'branded',
  },
] as const;

export const LAB_CUSTOM_FOOD_SOURCES: readonly string[] = [
  'NCCDB',
  'USDA',
  'CUSTOM',
  'RECIPE',
] as const;

const KNOWN_FOOD_SOURCE_MAP = new Map<string, FoodSourceMeta>(
  KNOWN_FOOD_SOURCES.map((entry) => [entry.key, entry])
);
const KNOWN_NON_OTHER_SOURCE_KEYS = new Set<string>(
  KNOWN_FOOD_SOURCES.filter((entry) => entry.key !== 'OTHER').map((entry) => entry.key)
);

/** Returns the list of food sources excluded by the "Lab & Custom only" preset. */
export function getLabCustomExcludedFoodSources(): string[] {
  const allowed = new Set(LAB_CUSTOM_FOOD_SOURCES);
  return KNOWN_FOOD_SOURCES.map((s) => s.key).filter((key) => !allowed.has(key));
}

/**
 * Normalizes a Cronometer food search hit's database source label (plus recipe/meal flags)
 * into a canonical source key such as `NCCDB`, `USDA`, `CUSTOM`, `RECIPE`, `CRDB`, or `USDA_BRANDED`.
 */
export function normalizeFoodSourceKey(
  rawSource: unknown,
  flags?: { recipe?: boolean; meal?: boolean; recipeOrMeal?: boolean }
): string {
  if (flags?.recipe || flags?.meal || flags?.recipeOrMeal) {
    return 'RECIPE';
  }
  const raw = typeof rawSource === 'string' ? rawSource.trim() : '';
  if (!raw) return 'OTHER';

  const upper = raw.toUpperCase().replace(/\s+/g, ' ');
  if (upper === 'NCCDB' || upper === 'NCC') return 'NCCDB';
  if (
    upper === 'USDA' ||
    upper === 'USDA SR28' ||
    upper === 'SR28' ||
    upper === 'USDA FOUNDATION' ||
    upper === 'FOUNDATION'
  ) {
    return 'USDA';
  }
  if (
    upper === 'USDA_BRANDED' ||
    upper === 'USDA BRANDED' ||
    upper === 'BRANDED' ||
    upper === 'BRANDED FOODS' ||
    upper === 'BFPD' ||
    upper === 'LI'
  ) {
    return 'USDA_BRANDED';
  }
  if (upper === 'CUSTOM' || upper === 'CUSTOM FOOD' || upper === 'USER' || upper === 'MY FOODS') {
    return 'CUSTOM';
  }
  if (upper === 'RECIPE' || upper === 'CUSTOM RECIPE' || upper === 'MEAL') {
    return 'RECIPE';
  }
  if (upper === 'CRDB' || upper === 'COMMUNITY') return 'CRDB';
  if (upper === 'CNF') return 'CNF';
  if (upper === 'NUTTAB' || upper === 'AUSNUT' || upper === 'AFCD') return 'NUTTAB';
  if (upper === 'IFCT') return 'IFCT';
  if (upper === 'ESHA') return 'ESHA';
  if (upper === 'UPC' || upper === 'BARCODE') return 'UPC';
  if (upper === 'OTHER' || upper === 'UNKNOWN') return 'OTHER';
  return upper;
}

/** Returns display metadata and quality tier for a normalized food database source key. */
export function getFoodSourceDisplayMeta(sourceKey: string): {
  key: string;
  label: string;
  tier: FoodSourceTier;
} {
  const known = KNOWN_FOOD_SOURCE_MAP.get(sourceKey);
  if (known) {
    return { key: known.key, label: known.label, tier: known.tier };
  }
  const clean = String(sourceKey || '').trim();
  return {
    key: clean || 'OTHER',
    label: clean || 'Other',
    tier: 'branded',
  };
}

/** Safely normalizes an array of excluded food database source keys. */
export function normalizeExcludedFoodSources(
  raw: unknown,
  fallback: readonly string[] = []
): string[] {
  if (!Array.isArray(raw)) {
    return [...fallback];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const key = normalizeFoodSourceKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

/** Compares two excluded food source arrays as sets regardless of ordering. */
export function areExcludedFoodSourcesEqual(
  a: readonly string[],
  b: readonly string[]
): boolean {
  const setA = new Set(normalizeExcludedFoodSources(a));
  const setB = new Set(normalizeExcludedFoodSources(b));
  if (setA.size !== setB.size) return false;
  for (const key of setA) {
    if (!setB.has(key)) return false;
  }
  return true;
}

/** Returns true when a Cronometer food search hit should be hidden by `excludedSources`. */
export function isFoodSearchHitExcluded(
  hit: { source?: string; recipe?: boolean; meal?: boolean; recipeOrMeal?: boolean },
  excludedSources: readonly string[]
): boolean {
  if (!excludedSources || excludedSources.length === 0) return false;
  const excludedSet = new Set(normalizeExcludedFoodSources(excludedSources));
  if (excludedSet.size === 0) return false;
  const key = normalizeFoodSourceKey(hit.source, hit);
  if (excludedSet.has(key)) return true;
  if (excludedSet.has('OTHER') && !KNOWN_NON_OTHER_SOURCE_KEYS.has(key)) {
    return true;
  }
  return false;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

/**
 * Validates and normalizes an optional daily calorie target override (kcal).
 * Explicit null or blank string clears the override; out-of-range or malformed values keep fallback.
 */
export function normalizeOptionalCalorieTarget(
  value: unknown,
  fallback: number | null = null
): number | null {
  if (value === undefined) return fallback;
  if (value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number.parseFloat(trimmed.replace(/,/g, ''));
    if (
      !Number.isFinite(parsed) ||
      parsed < MIN_DAILY_CALORIE_TARGET_KCAL ||
      parsed > MAX_DAILY_CALORIE_TARGET_KCAL
    ) {
      return fallback;
    }
    return Math.round(parsed);
  }
  if (typeof value === 'number') {
    if (
      !Number.isFinite(value) ||
      value < MIN_DAILY_CALORIE_TARGET_KCAL ||
      value > MAX_DAILY_CALORIE_TARGET_KCAL
    ) {
      return fallback;
    }
    return Math.round(value);
  }
  return fallback;
}

/** Validates and normalizes a 3- or 6-digit CSS hex colour string to lowercase #rrggbb. */
export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const shortMatch = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (shortMatch) {
    const [, r, g, b] = shortMatch;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

/** Returns a fresh deep copy of the canonical Light and Dark Day View colours. */
export function createDefaultDayViewColors(): DayViewColorPreferences {
  return {
    light: { ...DEFAULT_DAY_VIEW_COLORS.light },
    dark: { ...DEFAULT_DAY_VIEW_COLORS.dark },
  };
}

/** Returns a fresh copy of the canonical Day View table column widths (in px). */
export function createDefaultDayViewColumnWidths(): DayViewColumnWidths {
  return {
    time: DAY_VIEW_COLUMN_BOUNDS.time.defaultWidth,
    name: DAY_VIEW_COLUMN_BOUNDS.name.defaultWidth,
    weight: DAY_VIEW_COLUMN_BOUNDS.weight.defaultWidth,
    weightType: DAY_VIEW_COLUMN_BOUNDS.weightType.defaultWidth,
    calories: DAY_VIEW_COLUMN_BOUNDS.calories.defaultWidth,
    calorieType: DAY_VIEW_COLUMN_BOUNDS.calorieType.defaultWidth,
  };
}

function normalizeThemeColors(raw: unknown, fallback: DayViewThemeColors): DayViewThemeColors {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...fallback };
  }
  const obj = raw as Record<string, unknown>;
  return {
    groupHeaderBg: normalizeHexColor(obj.groupHeaderBg, fallback.groupHeaderBg),
    noteRowBg: normalizeHexColor(obj.noteRowBg, fallback.noteRowBg),
    exerciseRowBg: normalizeHexColor(obj.exerciseRowBg, fallback.exerciseRowBg),
  };
}

/** Safely normalizes stored or imported Day View colour preferences. */
export function normalizeDayViewColors(
  raw: unknown,
  fallback: DayViewColorPreferences = createDefaultDayViewColors()
): DayViewColorPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      light: { ...fallback.light },
      dark: { ...fallback.dark },
    };
  }
  const obj = raw as Record<string, unknown>;
  const light = normalizeThemeColors(obj.light, fallback.light);
  const dark = normalizeThemeColors(obj.dark, fallback.dark);

  // Auto-migrate untouched legacy blue group header defaults to light/forest green
  // so group headers remain visually distinct from blue selected food rows.
  if (light.groupHeaderBg === LEGACY_DEFAULT_GROUP_HEADER_LIGHT) {
    light.groupHeaderBg = DEFAULT_DAY_VIEW_COLORS.light.groupHeaderBg;
    if (light.exerciseRowBg === LEGACY_DEFAULT_EXERCISE_LIGHT) {
      light.exerciseRowBg = DEFAULT_DAY_VIEW_COLORS.light.exerciseRowBg;
    }
  }
  if (dark.groupHeaderBg === LEGACY_DEFAULT_GROUP_HEADER_DARK) {
    dark.groupHeaderBg = DEFAULT_DAY_VIEW_COLORS.dark.groupHeaderBg;
  }

  return { light, dark };
}

/** Clamps a single Day View column width to its safe min/max pixel bounds. */
export function clampDayViewColumnWidth(
  key: DayViewColumnKey,
  value: unknown,
  fallback: number = DAY_VIEW_COLUMN_BOUNDS[key].defaultWidth
): number {
  const bounds = DAY_VIEW_COLUMN_BOUNDS[key];
  return clampInt(value, bounds.min, bounds.max, fallback);
}

/** Safely normalizes stored or imported Day View column widths. */
export function normalizeDayViewColumnWidths(
  raw: unknown,
  fallback: DayViewColumnWidths = createDefaultDayViewColumnWidths()
): DayViewColumnWidths {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...fallback };
  }
  const obj = raw as Record<string, unknown>;
  return {
    time: clampDayViewColumnWidth('time', obj.time, fallback.time),
    name: clampDayViewColumnWidth('name', obj.name, fallback.name),
    weight: clampDayViewColumnWidth('weight', obj.weight, fallback.weight),
    weightType: clampDayViewColumnWidth('weightType', obj.weightType, fallback.weightType),
    calories: clampDayViewColumnWidth('calories', obj.calories, fallback.calories),
    calorieType: clampDayViewColumnWidth('calorieType', obj.calorieType, fallback.calorieType),
  };
}

/** Returns true when all six Day View column widths match their built-in defaults. */
export function areDayViewColumnWidthsDefault(widths: DayViewColumnWidths): boolean {
  return DAY_VIEW_COLUMN_KEYS.every(
    (key) => widths[key] === DAY_VIEW_COLUMN_BOUNDS[key].defaultWidth
  );
}

/** Returns true when all Light and Dark Day View colours match their built-in defaults. */
export function areDayViewColorsDefault(colors: DayViewColorPreferences): boolean {
  return (
    colors.light.groupHeaderBg === DEFAULT_DAY_VIEW_COLORS.light.groupHeaderBg &&
    colors.light.noteRowBg === DEFAULT_DAY_VIEW_COLORS.light.noteRowBg &&
    colors.light.exerciseRowBg === DEFAULT_DAY_VIEW_COLORS.light.exerciseRowBg &&
    colors.dark.groupHeaderBg === DEFAULT_DAY_VIEW_COLORS.dark.groupHeaderBg &&
    colors.dark.noteRowBg === DEFAULT_DAY_VIEW_COLORS.dark.noteRowBg &&
    colors.dark.exerciseRowBg === DEFAULT_DAY_VIEW_COLORS.dark.exerciseRowBg
  );
}

/** Deep-clones a UserPreferences record so draft edits never mutate saved state. */
export function cloneUserPreferences(prefs: UserPreferences): UserPreferences {
  return {
    ...prefs,
    dayViewColors: {
      light: { ...prefs.dayViewColors.light },
      dark: { ...prefs.dayViewColors.dark },
    },
    dayViewColumnWidths: { ...prefs.dayViewColumnWidths },
    dayViewIcons: cloneDayViewIcons(prefs.dayViewIcons),
    dayViewNutrients: cloneDayViewNutrients(prefs.dayViewNutrients),
    dayViewNutrientGroupOrder: normalizeNutrientGroupOrder(prefs.dayViewNutrientGroupOrder),
    excludedFoodSources: normalizeExcludedFoodSources(prefs.excludedFoodSources),
  };
}

/** Returns canonical defaults for all user preferences. */
export function createDefaultPreferences(): UserPreferences {
  return {
    directMode: false,
    directAutoRefresh: true,
    onlyShowErrorMessages: false,
    theme: 'light',
    useCloudDrive: false,
    cloudDriveProvider: '',
    cloudPrefsPath: DEFAULT_CLOUD_PREFS_PATH,
    hideCookiePreferencesButton: true,
    hideSupportButton: true,
    calendarPinnedMode: 'relativeYear',
    calendarPinnedYearOffset: 1,
    calendarPinnedFixedMonth: 1,
    calendarPinnedFixedYear: 2030,
    dayViewColors: createDefaultDayViewColors(),
    dayViewColumnWidths: createDefaultDayViewColumnWidths(),
    dayViewIcons: createDefaultDayViewIcons(),
    dayViewNutrients: createDefaultDayViewNutrients(),
    dayViewNutrientGroupOrder: createDefaultNutrientGroupOrder(),
    googleSheetsExportFolderPath: '',
    googleSheetsExportFolderId: '',
    dailyCalorieTargetOverride: null,
    excludedFoodSources: [],
    overrideDiaryChevronToDayView: true,
  };
}

/** Safely normalizes stored or imported preference records into a full UserPreferences object. */
export function normalizePreferences(
  raw: unknown,
  fallback: UserPreferences = createDefaultPreferences()
): UserPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return cloneUserPreferences(fallback);
  }
  const obj = raw as Record<string, unknown>;
  const rawPath = typeof obj.cloudPrefsPath === 'string' ? obj.cloudPrefsPath.trim() : '';
  return {
    directMode: typeof obj.directMode === 'boolean' ? obj.directMode : fallback.directMode,
    directAutoRefresh:
      typeof obj.directAutoRefresh === 'boolean'
        ? obj.directAutoRefresh
        : fallback.directAutoRefresh,
    onlyShowErrorMessages:
      typeof obj.onlyShowErrorMessages === 'boolean'
        ? obj.onlyShowErrorMessages
        : fallback.onlyShowErrorMessages,
    theme: obj.theme === 'dark' ? 'dark' : obj.theme === 'light' ? 'light' : fallback.theme,
    useCloudDrive:
      typeof obj.useCloudDrive === 'boolean' ? obj.useCloudDrive : fallback.useCloudDrive,
    cloudDriveProvider: isCloudDriveProvider(obj.cloudDriveProvider)
      ? obj.cloudDriveProvider
      : obj.cloudDriveProvider === ''
        ? ''
        : fallback.cloudDriveProvider,
    cloudPrefsPath: rawPath || fallback.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH,
    hideCookiePreferencesButton:
      typeof obj.hideCookiePreferencesButton === 'boolean'
        ? obj.hideCookiePreferencesButton
        : fallback.hideCookiePreferencesButton,
    hideSupportButton:
      typeof obj.hideSupportButton === 'boolean'
        ? obj.hideSupportButton
        : fallback.hideSupportButton,
    calendarPinnedMode:
      obj.calendarPinnedMode === 'fixed'
        ? 'fixed'
        : obj.calendarPinnedMode === 'relativeYear'
          ? 'relativeYear'
          : fallback.calendarPinnedMode,
    calendarPinnedYearOffset: clampInt(
      obj.calendarPinnedYearOffset,
      1,
      20,
      fallback.calendarPinnedYearOffset
    ),
    calendarPinnedFixedMonth: clampInt(
      obj.calendarPinnedFixedMonth,
      1,
      12,
      fallback.calendarPinnedFixedMonth
    ),
    calendarPinnedFixedYear: clampInt(
      obj.calendarPinnedFixedYear,
      2020,
      2099,
      fallback.calendarPinnedFixedYear
    ),
    dayViewColors: normalizeDayViewColors(obj.dayViewColors, fallback.dayViewColors),
    dayViewColumnWidths: normalizeDayViewColumnWidths(
      obj.dayViewColumnWidths,
      fallback.dayViewColumnWidths
    ),
    dayViewIcons: normalizeDayViewIcons(obj.dayViewIcons, fallback.dayViewIcons),
    dayViewNutrients: normalizeDayViewNutrients(obj.dayViewNutrients, fallback.dayViewNutrients),
    dayViewNutrientGroupOrder: normalizeNutrientGroupOrder(
      obj.dayViewNutrientGroupOrder,
      fallback.dayViewNutrientGroupOrder
    ),
    googleSheetsExportFolderPath: (() => {
      if (typeof obj.googleSheetsExportFolderPath !== 'string') {
        return fallback.googleSheetsExportFolderPath;
      }
      try {
        return normalizeCloudFolderPath(obj.googleSheetsExportFolderPath);
      } catch {
        return fallback.googleSheetsExportFolderPath;
      }
    })(),
    googleSheetsExportFolderId: (() => {
      if (typeof obj.googleSheetsExportFolderId !== 'string') {
        return fallback.googleSheetsExportFolderId;
      }
      const trimmed = obj.googleSheetsExportFolderId.trim();
      if (!trimmed) return '';
      return isValidGoogleDriveFolderId(trimmed)
        ? trimmed
        : fallback.googleSheetsExportFolderId;
    })(),
    dailyCalorieTargetOverride: normalizeOptionalCalorieTarget(
      obj.dailyCalorieTargetOverride,
      fallback.dailyCalorieTargetOverride
    ),
    excludedFoodSources: normalizeExcludedFoodSources(
      obj.excludedFoodSources,
      fallback.excludedFoodSources
    ),
    overrideDiaryChevronToDayView:
      typeof obj.overrideDiaryChevronToDayView === 'boolean'
        ? obj.overrideDiaryChevronToDayView
        : fallback.overrideDiaryChevronToDayView,
  };
}

/**
 * Determines whether a toast notification should be displayed.
 * When `onlyShowErrorMessages` is enabled, green success and blue info toasts are suppressed
 * while error/warning alerts remain visible.
 */
export function shouldDisplayToast(tone: ToastTone, onlyShowErrorMessages: boolean): boolean {
  if (!onlyShowErrorMessages) return true;
  return tone === 'error' || tone === 'warning';
}

/** Serializes preferences, API profiles, and all five config dictionaries into one JSON export payload. */
export function buildUnifiedPreferencesExport(
  snapshot: UnifiedPreferencesSnapshot,
  exportedAt: string = new Date().toISOString()
): UnifiedPreferencesExport {
  return {
    schemaVersion: UNIFIED_PREFERENCES_SCHEMA_VERSION,
    exportedAt,
    preferences: normalizePreferences(snapshot.preferences),
    apiProfiles: mergeStoredApiProfiles(snapshot.apiProfiles),
    shortcodes: snapshot.shortcodes,
    mappings: snapshot.mappings,
    drinks: [...snapshot.drinks],
    endings: [...snapshot.endings],
    exclusions: [...snapshot.exclusions],
  };
}

/**
 * Parses and validates an imported unified Preferences JSON file (also accepting
 * legacy config-only JSON files containing a subset of dictionaries).
 */
export function parseUnifiedPreferencesImport(
  rawText: string,
  current: UnifiedPreferencesSnapshot
): { snapshot: UnifiedPreferencesSnapshot; importedSections: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new ValidationError(
      `Invalid JSON file: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('Preferences JSON must be a top-level JSON object.');
  }

  const obj = parsed as Record<string, unknown>;
  const importedSections: string[] = [];

  let preferences = cloneUserPreferences(current.preferences);
  let apiProfiles = current.apiProfiles;
  let shortcodes = current.shortcodes;
  let mappings = current.mappings;
  let drinks = current.drinks;
  let endings = current.endings;
  let exclusions = current.exclusions;

  if (obj.preferences !== undefined) {
    if (!obj.preferences || typeof obj.preferences !== 'object' || Array.isArray(obj.preferences)) {
      throw new ValidationError('"preferences" must be a JSON object.', 'preferences');
    }
    preferences = normalizePreferences(obj.preferences, current.preferences);
    importedSections.push('preferences');
  }

  if (obj.apiProfiles !== undefined) {
    if (!obj.apiProfiles || typeof obj.apiProfiles !== 'object' || Array.isArray(obj.apiProfiles)) {
      throw new ValidationError('"apiProfiles" must be a JSON object.', 'apiProfiles');
    }
    apiProfiles = mergeStoredApiProfiles(obj.apiProfiles);
    importedSections.push('apiProfiles');
  }

  if (obj.shortcodes !== undefined) {
    shortcodes = validateShortcodesMap(obj.shortcodes);
    importedSections.push('shortcodes');
  }

  if (obj.mappings !== undefined) {
    mappings = validateStringMap(obj.mappings, 'mappings');
    importedSections.push('mappings');
  }

  if (obj.drinks !== undefined) {
    drinks = validateStringArray(obj.drinks, 'drinks');
    importedSections.push('drinks');
  }

  if (obj.endings !== undefined) {
    endings = validateStringArray(obj.endings, 'endings', { preserveWhitespace: true });
    importedSections.push('endings');
  }

  if (obj.exclusions !== undefined) {
    exclusions = mergeUniqueExclusions(validateStringArray(obj.exclusions, 'exclusions'));
    importedSections.push('exclusions');
  }

  if (importedSections.length === 0) {
    throw new ValidationError(
      'JSON file did not contain any recognized preferences, apiProfiles, or config sections.'
    );
  }

  return {
    snapshot: {
      preferences,
      apiProfiles,
      shortcodes,
      mappings,
      drinks,
      endings,
      exclusions,
    },
    importedSections,
  };
}
