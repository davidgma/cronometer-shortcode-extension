// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Domain types and configuration interfaces shared across the
 * Cronometer sidebar modules, diary exporter, and shortcode automation engine.
 * Docs:
 * - TypeScript Handbook (Types): https://www.typescriptlang.org/docs/handbook/2/everyday-types.html
 */

import type { CloudDriveProvider } from '../infrastructure/h2BridgeClient.ts';

export type { CloudDriveProvider };

export interface ShortcodeEntry {
  foodName: string;
  baseQuantity: number;
  unit: string;
  defaultQuantity?: number;
}

export type ShortcodesMap = Record<string, ShortcodeEntry>;
export type MappingsMap = Record<string, string>;

export type PrimaryTabId = 'log' | 'manage' | 'spreadsheet' | 'calendar';
export type SecondaryTabId = 'mappings' | 'drinks' | 'endings' | 'water' | 'summary';
export type ConfigSectionKey = 'shortcodes' | 'mappings' | 'drinks' | 'endings' | 'exclusions';
export type DayMainTabId = `day:${string}`;
export type NutrientSheetMainTabId = `sheet:${string}`;
export type TrendsMainTabId = `trends:${string}..${string}`;
export type MainTabId =
  | 'cronometer'
  | 'preferences'
  | DayMainTabId
  | NutrientSheetMainTabId
  | TrendsMainTabId;
export type PreferencesSubTabId = 'general' | 'icons' | 'nutrients' | 'apiProfiles' | ConfigSectionKey;
export type SidebarPosition = 'left' | 'right';
export type ViewMode = 'classic' | 'workbench';
export type ThemeMode = 'light' | 'dark';
export type ApiWatchTarget = 'foodSearch' | 'foodData' | 'addServing' | 'dayData' | 'exercise' | 'all';
export type DetailExportFormat = 'html' | 'pdf';
export type CalendarPinnedMode = 'relativeYear' | 'fixed';

export type NutrientGroupId = 'carbohydrates' | 'lipids' | 'vitamins' | 'protein' | 'minerals';

export interface NutrientPreferenceEntry {
  enabled: boolean;
  rda: number | null;
  max: number | null;
  unit: string;
}

export type DayViewNutrientPreferences = Record<string, NutrientPreferenceEntry>;

export interface DayViewThemeColors {
  groupHeaderBg: string;
  noteRowBg: string;
  exerciseRowBg: string;
}

export interface DayViewColorPreferences {
  light: DayViewThemeColors;
  dark: DayViewThemeColors;
}

export type DayViewColumnKey =
  | 'time'
  | 'name'
  | 'weight'
  | 'weightType'
  | 'calories'
  | 'calorieType';

export type DayViewColumnWidths = Record<DayViewColumnKey, number>;

export type IconKind = 'lucide' | 'emoji' | 'url';
export type IconRuleTarget = 'any' | 'food' | 'exercise' | 'biometric' | 'note';

export interface IconSpec {
  kind: IconKind;
  value: string;
  lightColor?: string;
  darkColor?: string;
}

export interface EntryTypeDefaultIcons {
  food: IconSpec;
  exercise: IconSpec;
  biometric: IconSpec;
  note: IconSpec;
}

export interface EntryIconRule {
  id: string;
  name: string;
  target: IconRuleTarget;
  pattern: string;
  icon: IconSpec;
}

export interface DayViewIconPreferences {
  defaults: EntryTypeDefaultIcons;
  rules: EntryIconRule[];
}

export interface UserPreferences {
  directMode: boolean;
  directAutoRefresh: boolean;
  onlyShowErrorMessages: boolean;
  theme: ThemeMode;
  useCloudDrive: boolean;
  cloudDriveProvider: CloudDriveProvider | '';
  cloudPrefsPath: string;
  hideCookiePreferencesButton: boolean;
  hideSupportButton: boolean;
  calendarPinnedMode: CalendarPinnedMode;
  calendarPinnedYearOffset: number;
  calendarPinnedFixedMonth: number;
  calendarPinnedFixedYear: number;
  dayViewColors: DayViewColorPreferences;
  dayViewColumnWidths: DayViewColumnWidths;
  dayViewIcons: DayViewIconPreferences;
  dayViewNutrients: DayViewNutrientPreferences;
  dayViewNutrientGroupOrder: NutrientGroupId[];
  googleSheetsExportFolderPath: string;
  googleSheetsExportFolderId: string;
  dailyCalorieTargetOverride: number | null;
  excludedFoodSources: string[];
  overrideDiaryChevronToDayView: boolean;
}

export interface CronometerConfigBundle {
  shortcodes: ShortcodesMap;
  mappings: MappingsMap;
  drinks: string[];
  endings: string[];
  exclusions: string[];
}

export interface ParsedShortcodeCommand {
  code: string;
  quantity: number;
  data: ShortcodeEntry;
}

export interface ParseCommandsResult {
  commands: ParsedShortcodeCommand[];
  errors: string[];
}

export type DiaryRowType = 'food' | 'exercise' | 'biometric' | 'note';

export interface DiaryRow {
  meal: string;
  time: string;
  type: DiaryRowType;
  name: string;
  value: number;
  unit: string;
  calories: number;
}

export interface MacroTargetsSnapshot {
  fatPercent: string;
  carbsPercent: string;
  proteinPercent: string;
  saturatedFat: string;
}

export interface DiarySummaryResult {
  text: string;
  weightEaten: number;
  caloriesEaten: number;
  totalExercise: number;
  netCalories: number;
  groupedFoodCount: number;
}

export type ToastTone = 'info' | 'success' | 'error' | 'warning';
