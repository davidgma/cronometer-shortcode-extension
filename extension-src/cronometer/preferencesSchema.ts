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
    groupHeaderBg: '#dbeafe',
    noteRowBg: '#fef9c3',
    exerciseRowBg: '#dcfce7',
  },
  dark: {
    groupHeaderBg: '#172554',
    noteRowBg: '#2e2611',
    exerciseRowBg: '#052e16',
  },
};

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
  return {
    light: normalizeThemeColors(obj.light, fallback.light),
    dark: normalizeThemeColors(obj.dark, fallback.dark),
  };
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
