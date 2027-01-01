// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Canonical 5-group Cronometer nutrient catalog, preference defaults,
 * normalization/equality helpers, and Cronometer Nutrient Targets DOM/HTML importer.
 * Docs:
 * - USDA FoodData Central Nutrient Definitions: https://fdc.nal.usda.gov/
 * - MDN Document.querySelectorAll: https://developer.mozilla.org/en-US/docs/Web/API/Document/querySelectorAll
 */

import {
  DayViewNutrientPreferences,
  NutrientGroupId,
  NutrientPreferenceEntry,
} from './types.ts';

export interface NutrientGroupMeta {
  id: NutrientGroupId;
  label: string;
}

export interface NutrientCatalogEntry {
  /** Stable internal preference key (e.g. 'fiber', 'vitamin_a'). */
  key: string;
  /** Cronometer display label matching Nutrient Targets and Diary tables. */
  name: string;
  group: NutrientGroupId;
  /** Hierarchy nesting depth (0 = top-level, 1..3 = sub-nutrient). */
  indent: 0 | 1 | 2 | 3;
  /** Default display unit (e.g. 'g', 'mg', 'µg', 'IU'). */
  defaultUnit: string;
  /** Optional selectable units for nutrients Cronometer exposes in multiple units (e.g. Vitamin A/D). */
  allowedUnits?: readonly string[];
  /** Primary Cronometer /api/v3/food/{id} nutrient ID. */
  apiId: number;
  /** Optional unit-specific Cronometer API nutrient ID overrides (e.g. µg RAE vs IU). */
  unitApiIds?: Readonly<Record<string, number>>;
  /** Built-in starting preferences seeded from Cronometer Nutrient Targets. */
  defaultEnabled: boolean;
  defaultRda: number | null;
  defaultMax: number | null;
}

export interface NutrientTargetsImportResult {
  found: boolean;
  preferences: DayViewNutrientPreferences;
  matchedCount: number;
  enabledCount: number;
  groupsFound: NutrientGroupId[];
}

export const NUTRIENT_GROUPS: readonly NutrientGroupMeta[] = [
  { id: 'carbohydrates', label: 'Carbohydrates' },
  { id: 'lipids', label: 'Lipids' },
  { id: 'vitamins', label: 'Vitamins' },
  { id: 'protein', label: 'Protein' },
  { id: 'minerals', label: 'Minerals' },
] as const;

export const NUTRIENT_CATALOG: readonly NutrientCatalogEntry[] = [
  // Carbohydrates (16)
  { key: 'carbs', name: 'Carbs', group: 'carbohydrates', indent: 0, defaultUnit: 'g', apiId: 205, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'net_carbs', name: 'Net Carbs', group: 'carbohydrates', indent: 1, defaultUnit: 'g', apiId: -1205, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'fiber', name: 'Fiber', group: 'carbohydrates', indent: 1, defaultUnit: 'g', apiId: 291, defaultEnabled: true, defaultRda: 30, defaultMax: 150 },
  { key: 'insoluble_fiber', name: 'Insoluble Fiber', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 297, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'soluble_fiber', name: 'Soluble Fiber', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 295, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'starch', name: 'Starch', group: 'carbohydrates', indent: 1, defaultUnit: 'g', apiId: 209, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'sugars', name: 'Sugars', group: 'carbohydrates', indent: 1, defaultUnit: 'g', apiId: 269, defaultEnabled: false, defaultRda: 40, defaultMax: 180 },
  { key: 'allulose', name: 'Allulose', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 10010, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'fructose', name: 'Fructose', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 212, defaultEnabled: false, defaultRda: 10, defaultMax: 15 },
  { key: 'galactose', name: 'Galactose', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 287, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'glucose', name: 'Glucose', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 211, defaultEnabled: false, defaultRda: 30, defaultMax: 50 },
  { key: 'lactose', name: 'Lactose', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 213, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'maltose', name: 'Maltose', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 214, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'sucrose', name: 'Sucrose', group: 'carbohydrates', indent: 2, defaultUnit: 'g', apiId: 210, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'added_sugars', name: 'Added Sugars', group: 'carbohydrates', indent: 1, defaultUnit: 'g', apiId: 10007, defaultEnabled: false, defaultRda: null, defaultMax: 50 },
  { key: 'sugar_alcohol', name: 'Sugar Alcohol', group: 'carbohydrates', indent: 1, defaultUnit: 'g', apiId: 10009, defaultEnabled: false, defaultRda: null, defaultMax: null },

  // Lipids (14)
  { key: 'fat', name: 'Fat', group: 'lipids', indent: 0, defaultUnit: 'g', apiId: 204, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'monounsaturated', name: 'Monounsaturated', group: 'lipids', indent: 1, defaultUnit: 'g', apiId: 645, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'polyunsaturated', name: 'Polyunsaturated', group: 'lipids', indent: 1, defaultUnit: 'g', apiId: 646, defaultEnabled: false, defaultRda: 18, defaultMax: 180 },
  { key: 'omega_3', name: 'Omega-3', group: 'lipids', indent: 2, defaultUnit: 'g', apiId: 10001, defaultEnabled: true, defaultRda: 0.3, defaultMax: 20 },
  { key: 'ala', name: 'ALA', group: 'lipids', indent: 3, defaultUnit: 'g', apiId: 851, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'dha', name: 'DHA', group: 'lipids', indent: 3, defaultUnit: 'g', apiId: 621, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'epa', name: 'EPA', group: 'lipids', indent: 3, defaultUnit: 'g', apiId: 629, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'omega_6', name: 'Omega-6', group: 'lipids', indent: 2, defaultUnit: 'g', apiId: 10002, defaultEnabled: true, defaultRda: 8, defaultMax: 40 },
  { key: 'aa', name: 'AA', group: 'lipids', indent: 3, defaultUnit: 'g', apiId: 855, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'la', name: 'LA', group: 'lipids', indent: 3, defaultUnit: 'g', apiId: 675, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'saturated', name: 'Saturated', group: 'lipids', indent: 1, defaultUnit: 'g', apiId: 606, defaultEnabled: true, defaultRda: 20, defaultMax: 20 },
  { key: 'trans_fats', name: 'Trans-Fats', group: 'lipids', indent: 1, defaultUnit: 'g', apiId: 605, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'cholesterol', name: 'Cholesterol', group: 'lipids', indent: 0, defaultUnit: 'mg', apiId: 601, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'phytosterol', name: 'Phytosterol', group: 'lipids', indent: 0, defaultUnit: 'mg', apiId: 636, defaultEnabled: false, defaultRda: null, defaultMax: null },

  // Vitamins (23)
  { key: 'b1', name: 'B1 (Thiamine)', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 404, defaultEnabled: true, defaultRda: 0.9, defaultMax: 6 },
  { key: 'b2', name: 'B2 (Riboflavin)', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 405, defaultEnabled: true, defaultRda: 1.3, defaultMax: 5.1 },
  { key: 'b3', name: 'B3 (Niacin)', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 406, defaultEnabled: true, defaultRda: 16, defaultMax: 3000 },
  { key: 'b5', name: 'B5 (Pantothenic Acid)', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 410, defaultEnabled: true, defaultRda: 5, defaultMax: 30 },
  { key: 'b6', name: 'B6 (Pyridoxine)', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 415, defaultEnabled: true, defaultRda: 1.4, defaultMax: 100 },
  { key: 'b12', name: 'B12 (Cobalamin)', group: 'vitamins', indent: 0, defaultUnit: 'µg', apiId: 418, defaultEnabled: true, defaultRda: 1.5, defaultMax: 1000 },
  { key: 'biotin', name: 'Biotin', group: 'vitamins', indent: 0, defaultUnit: 'µg', apiId: 10012, defaultEnabled: false, defaultRda: 30, defaultMax: 900 },
  { key: 'choline', name: 'Choline', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 421, defaultEnabled: true, defaultRda: 400, defaultMax: 3500 },
  { key: 'folate', name: 'Folate', group: 'vitamins', indent: 0, defaultUnit: 'µg', apiId: 417, defaultEnabled: true, defaultRda: 200, defaultMax: 1500 },
  {
    key: 'vitamin_a',
    name: 'Vitamin A',
    group: 'vitamins',
    indent: 0,
    defaultUnit: 'µg',
    allowedUnits: ['µg', 'IU'],
    apiId: 320,
    unitApiIds: { 'µg': 320, IU: 318 },
    defaultEnabled: true,
    defaultRda: 700,
    defaultMax: 90000,
  },
  { key: 'alpha_carotene', name: 'Alpha-carotene', group: 'vitamins', indent: 1, defaultUnit: 'µg', apiId: 322, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'beta_carotene', name: 'Beta-carotene', group: 'vitamins', indent: 1, defaultUnit: 'µg', apiId: 321, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'beta_cryptoxanthin', name: 'Beta-cryptoxanthin', group: 'vitamins', indent: 1, defaultUnit: 'µg', apiId: 334, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'lutein_zeaxanthin', name: 'Lutein+Zeaxanthin', group: 'vitamins', indent: 1, defaultUnit: 'µg', apiId: 338, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'lycopene', name: 'Lycopene', group: 'vitamins', indent: 1, defaultUnit: 'µg', apiId: 337, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'retinol', name: 'Retinol', group: 'vitamins', indent: 1, defaultUnit: 'µg', apiId: 319, defaultEnabled: true, defaultRda: 100, defaultMax: 3000 },
  { key: 'vitamin_c', name: 'Vitamin C', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 401, defaultEnabled: true, defaultRda: 40, defaultMax: 2000 },
  {
    key: 'vitamin_d',
    name: 'Vitamin D',
    group: 'vitamins',
    indent: 0,
    defaultUnit: 'IU',
    allowedUnits: ['IU', 'µg'],
    apiId: 324,
    unitApiIds: { IU: 324, 'µg': 328 },
    defaultEnabled: false,
    defaultRda: 1000,
    defaultMax: 8000,
  },
  { key: 'vitamin_e', name: 'Vitamin E', group: 'vitamins', indent: 0, defaultUnit: 'mg', apiId: 323, defaultEnabled: true, defaultRda: 4, defaultMax: 1000 },
  { key: 'beta_tocopherol', name: 'Beta Tocopherol', group: 'vitamins', indent: 1, defaultUnit: 'mg', apiId: 341, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'delta_tocopherol', name: 'Delta Tocopherol', group: 'vitamins', indent: 1, defaultUnit: 'mg', apiId: 343, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'gamma_tocopherol', name: 'Gamma Tocopherol', group: 'vitamins', indent: 1, defaultUnit: 'mg', apiId: 342, defaultEnabled: false, defaultRda: null, defaultMax: null },
  { key: 'vitamin_k', name: 'Vitamin K', group: 'vitamins', indent: 0, defaultUnit: 'µg', apiId: 430, defaultEnabled: true, defaultRda: 60, defaultMax: 2000 },

  // Protein (20)
  { key: 'protein', name: 'Protein', group: 'protein', indent: 0, defaultUnit: 'g', apiId: 203, defaultEnabled: true, defaultRda: 54, defaultMax: 150 },
  { key: 'alanine', name: 'Alanine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 513, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'arginine', name: 'Arginine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 511, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'aspartic_acid', name: 'Aspartic acid', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 514, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'cystine', name: 'Cystine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 507, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'glutamic_acid', name: 'Glutamic acid', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 515, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'glycine', name: 'Glycine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 516, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'histidine', name: 'Histidine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 512, defaultEnabled: true, defaultRda: 0.8, defaultMax: null },
  { key: 'hydroxyproline', name: 'Hydroxyproline', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 521, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'isoleucine', name: 'Isoleucine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 503, defaultEnabled: true, defaultRda: 1.1, defaultMax: null },
  { key: 'leucine', name: 'Leucine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 504, defaultEnabled: true, defaultRda: 2.5, defaultMax: null },
  { key: 'lysine', name: 'Lysine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 505, defaultEnabled: true, defaultRda: 2.3, defaultMax: null },
  { key: 'methionine', name: 'Methionine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 506, defaultEnabled: true, defaultRda: 0.7, defaultMax: null },
  { key: 'phenylalanine', name: 'Phenylalanine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 508, defaultEnabled: true, defaultRda: 2.4, defaultMax: null },
  { key: 'proline', name: 'Proline', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 517, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'serine', name: 'Serine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 518, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'threonine', name: 'Threonine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 502, defaultEnabled: true, defaultRda: 1.2, defaultMax: null },
  { key: 'tryptophan', name: 'Tryptophan', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 501, defaultEnabled: true, defaultRda: 0.3, defaultMax: null },
  { key: 'tyrosine', name: 'Tyrosine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 509, defaultEnabled: true, defaultRda: null, defaultMax: null },
  { key: 'valine', name: 'Valine', group: 'protein', indent: 1, defaultUnit: 'g', apiId: 510, defaultEnabled: true, defaultRda: 1.4, defaultMax: null },

  // Minerals (14)
  { key: 'calcium', name: 'Calcium', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 301, defaultEnabled: true, defaultRda: 500, defaultMax: 2500 },
  { key: 'chromium', name: 'Chromium', group: 'minerals', indent: 0, defaultUnit: 'µg', apiId: 314, defaultEnabled: false, defaultRda: 25, defaultMax: 10000 },
  { key: 'copper', name: 'Copper', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 312, defaultEnabled: true, defaultRda: 1.2, defaultMax: 10 },
  { key: 'fluoride', name: 'Fluoride', group: 'minerals', indent: 0, defaultUnit: 'µg', apiId: 313, defaultEnabled: false, defaultRda: 4000, defaultMax: 10000 },
  { key: 'iodine', name: 'Iodine', group: 'minerals', indent: 0, defaultUnit: 'µg', apiId: 316, defaultEnabled: false, defaultRda: 140, defaultMax: null },
  { key: 'iron', name: 'Iron', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 303, defaultEnabled: true, defaultRda: 8.7, defaultMax: 45 },
  { key: 'magnesium', name: 'Magnesium', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 304, defaultEnabled: true, defaultRda: 300, defaultMax: 1200 },
  { key: 'manganese', name: 'Manganese', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 315, defaultEnabled: true, defaultRda: 2.3, defaultMax: 200 },
  { key: 'molybdenum', name: 'Molybdenum', group: 'minerals', indent: 0, defaultUnit: 'µg', apiId: 311, defaultEnabled: false, defaultRda: 45, defaultMax: 2000 },
  { key: 'phosphorus', name: 'Phosphorus', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 305, defaultEnabled: true, defaultRda: 550, defaultMax: 4000 },
  { key: 'potassium', name: 'Potassium', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 306, defaultEnabled: true, defaultRda: 800, defaultMax: 10500 },
  { key: 'selenium', name: 'Selenium', group: 'minerals', indent: 0, defaultUnit: 'µg', apiId: 317, defaultEnabled: true, defaultRda: 75, defaultMax: 400 },
  { key: 'sodium', name: 'Sodium', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 307, defaultEnabled: false, defaultRda: 1500, defaultMax: 2300 },
  { key: 'zinc', name: 'Zinc', group: 'minerals', indent: 0, defaultUnit: 'mg', apiId: 309, defaultEnabled: true, defaultRda: 9.5, defaultMax: 40 },
] as const;

const CATALOG_BY_KEY = new Map<string, NutrientCatalogEntry>(
  NUTRIENT_CATALOG.map((entry) => [entry.key, entry])
);

const CATALOG_BY_NORMALIZED_NAME = new Map<string, NutrientCatalogEntry>(
  NUTRIENT_CATALOG.map((entry) => [normalizeNutrientName(entry.name), entry])
);

/** Normalizes a nutrient display label from Cronometer DOM/HTML for reliable matching. */
export function normalizeNutrientName(name: string): string {
  return name
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Normalizes a nutrient unit string (e.g. "ug" / "mcg" -> "µg", "iu" -> "IU"). */
export function normalizeNutrientUnit(raw: unknown, entry: NutrientCatalogEntry): string {
  if (typeof raw !== 'string') return entry.defaultUnit;
  const trimmed = raw.trim();
  if (!trimmed) return entry.defaultUnit;

  let canonical = trimmed;
  if (/^(ug|mcg|µg|μg)$/i.test(trimmed)) {
    canonical = 'µg';
  } else if (/^iu$/i.test(trimmed)) {
    canonical = 'IU';
  } else if (/^(mg|g|kcal)$/i.test(trimmed)) {
    canonical = trimmed.toLowerCase();
  }

  if (entry.allowedUnits && entry.allowedUnits.length > 0) {
    return entry.allowedUnits.includes(canonical) ? canonical : entry.defaultUnit;
  }
  return entry.defaultUnit;
}

/** Resolves the Cronometer /api/v3/food/{id} numeric nutrient ID for a catalog entry and active unit. */
export function resolveNutrientApiId(entry: NutrientCatalogEntry, unit: string): number {
  if (entry.unitApiIds && Object.prototype.hasOwnProperty.call(entry.unitApiIds, unit)) {
    return entry.unitApiIds[unit];
  }
  return entry.apiId;
}

const EMPTY_NUTRIENT_GROUP_ENTRIES: readonly NutrientCatalogEntry[] = [];

const NUTRIENTS_BY_GROUP = new Map<NutrientGroupId, readonly NutrientCatalogEntry[]>(
  NUTRIENT_GROUPS.map((g) => [
    g.id,
    NUTRIENT_CATALOG.filter((entry) => entry.group === g.id),
  ])
);

/** Returns all catalog entries belonging to a specific nutrient group in Cronometer order. */
export function getNutrientsByGroup(group: NutrientGroupId): readonly NutrientCatalogEntry[] {
  return NUTRIENTS_BY_GROUP.get(group) ?? EMPTY_NUTRIENT_GROUP_ENTRIES;
}

/** Looks up a catalog entry by its stable preference key. */
export function getNutrientCatalogEntry(key: string): NutrientCatalogEntry | undefined {
  return CATALOG_BY_KEY.get(key);
}

const VALID_NUTRIENT_GROUP_IDS = new Set<NutrientGroupId>(NUTRIENT_GROUPS.map((g) => g.id));
const GROUP_META_BY_ID = new Map<NutrientGroupId, NutrientGroupMeta>(
  NUTRIENT_GROUPS.map((g) => [g.id, g])
);

/** Returns the default display order for the 5 Day View nutrient group cards. */
export function createDefaultNutrientGroupOrder(): NutrientGroupId[] {
  return NUTRIENT_GROUPS.map((g) => g.id);
}

/**
 * Normalizes a stored or imported nutrient card order so every valid group appears
 * exactly once, appending any missing groups from the fallback/default order.
 */
export function normalizeNutrientGroupOrder(
  raw: unknown,
  fallback: readonly NutrientGroupId[] = createDefaultNutrientGroupOrder()
): NutrientGroupId[] {
  const seen = new Set<NutrientGroupId>();
  const ordered: NutrientGroupId[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (
        typeof item === 'string' &&
        VALID_NUTRIENT_GROUP_IDS.has(item as NutrientGroupId) &&
        !seen.has(item as NutrientGroupId)
      ) {
        const id = item as NutrientGroupId;
        seen.add(id);
        ordered.push(id);
      }
    }
  }

  for (const id of fallback) {
    if (VALID_NUTRIENT_GROUP_IDS.has(id) && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }

  for (const group of NUTRIENT_GROUPS) {
    if (!seen.has(group.id)) {
      seen.add(group.id);
      ordered.push(group.id);
    }
  }

  return ordered;
}

/** Returns true when two nutrient card orders have identical sequence. */
export function areNutrientGroupOrdersEqual(
  a: readonly NutrientGroupId[],
  b: readonly NutrientGroupId[]
): boolean {
  if (a.length !== b.length) return false;
  return a.every((id, idx) => id === b[idx]);
}

/** Returns true when the given nutrient card order matches the built-in default order. */
export function isNutrientGroupOrderDefault(order: readonly NutrientGroupId[]): boolean {
  return areNutrientGroupOrdersEqual(order, createDefaultNutrientGroupOrder());
}

/** Returns NutrientGroupMeta entries arranged in the user's preferred card order. */
export function getOrderedNutrientGroups(
  order?: readonly NutrientGroupId[]
): NutrientGroupMeta[] {
  const normalized = normalizeNutrientGroupOrder(order);
  return normalized.map((id) => GROUP_META_BY_ID.get(id)!);
}

/** Moves one nutrient group earlier (-1) or later (+1) in the order array without mutating input. */
export function moveNutrientGroupInOrder(
  order: readonly NutrientGroupId[],
  groupId: NutrientGroupId,
  delta: -1 | 1
): NutrientGroupId[] {
  const next = normalizeNutrientGroupOrder(order);
  const idx = next.indexOf(groupId);
  if (idx < 0) return next;
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= next.length) return next;
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

/** Parses an optional non-negative target or maximum value (blank / "-" / null -> null). */
export function parseOptionalNutrientLimit(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.replace(/\u00a0/g, '').replace(/,/g, '').trim();
    if (!trimmed || trimmed === '-' || trimmed === '—') return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return Math.round(parsed * 10000) / 10000;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(value * 10000) / 10000;
  }
  return null;
}

/** Returns a fresh default DayViewNutrientPreferences map covering all 87 catalog nutrients. */
export function createDefaultDayViewNutrients(): DayViewNutrientPreferences {
  const result: DayViewNutrientPreferences = {};
  for (const entry of NUTRIENT_CATALOG) {
    result[entry.key] = {
      enabled: entry.defaultEnabled,
      rda: entry.defaultRda,
      max: entry.defaultMax,
      unit: entry.defaultUnit,
    };
  }
  return result;
}

/** Deep-clones a DayViewNutrientPreferences map so draft edits never mutate saved state. */
export function cloneDayViewNutrients(
  prefs: DayViewNutrientPreferences
): DayViewNutrientPreferences {
  const result: DayViewNutrientPreferences = {};
  for (const entry of NUTRIENT_CATALOG) {
    const src = prefs[entry.key];
    result[entry.key] = src
      ? {
          enabled: Boolean(src.enabled),
          rda: src.rda,
          max: src.max,
          unit: src.unit,
        }
      : {
          enabled: entry.defaultEnabled,
          rda: entry.defaultRda,
          max: entry.defaultMax,
          unit: entry.defaultUnit,
        };
  }
  return result;
}

/** Safely normalizes stored or imported Day View nutrient preferences against the canonical catalog. */
export function normalizeDayViewNutrients(
  raw: unknown,
  fallback: DayViewNutrientPreferences = createDefaultDayViewNutrients()
): DayViewNutrientPreferences {
  const safeFallback = cloneDayViewNutrients(fallback);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return safeFallback;
  }
  const obj = raw as Record<string, unknown>;
  const result: DayViewNutrientPreferences = {};

  for (const entry of NUTRIENT_CATALOG) {
    const fb = safeFallback[entry.key];
    const item = obj[entry.key];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      result[entry.key] = { ...fb };
      continue;
    }
    const rec = item as Record<string, unknown>;
    const hasRda = Object.prototype.hasOwnProperty.call(rec, 'rda');
    const hasMax = Object.prototype.hasOwnProperty.call(rec, 'max');
    result[entry.key] = {
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : fb.enabled,
      rda: hasRda ? parseOptionalNutrientLimit(rec.rda) : fb.rda,
      max: hasMax ? parseOptionalNutrientLimit(rec.max) : fb.max,
      unit:
        rec.unit !== undefined
          ? normalizeNutrientUnit(rec.unit, entry)
          : normalizeNutrientUnit(fb.unit, entry),
    };
  }

  return result;
}

/** Compares two DayViewNutrientPreferences maps for exact equality across all catalog entries. */
export function areDayViewNutrientsEqual(
  a: DayViewNutrientPreferences,
  b: DayViewNutrientPreferences
): boolean {
  for (const entry of NUTRIENT_CATALOG) {
    const left = a[entry.key];
    const right = b[entry.key];
    if (!left || !right) return false;
    if (
      left.enabled !== right.enabled ||
      left.rda !== right.rda ||
      left.max !== right.max ||
      left.unit !== right.unit
    ) {
      return false;
    }
  }
  return true;
}

/** Returns true when all nutrient preferences match the built-in defaults. */
export function areDayViewNutrientsDefault(prefs: DayViewNutrientPreferences): boolean {
  return areDayViewNutrientsEqual(prefs, createDefaultDayViewNutrients());
}

/** Counts enabled nutrients across all groups or within a single nutrient group. */
export function countEnabledNutrients(
  prefs: DayViewNutrientPreferences,
  group?: NutrientGroupId
): number {
  let count = 0;
  for (const entry of NUTRIENT_CATALOG) {
    if (group && entry.group !== group) continue;
    if (prefs[entry.key]?.enabled) count += 1;
  }
  return count;
}

interface ParsedTargetRow {
  name: string;
  rda: number | null;
  max: number | null;
  unit: string;
  visible: boolean;
}

function applyParsedTargetRows(
  rows: ParsedTargetRow[],
  base: DayViewNutrientPreferences
): NutrientTargetsImportResult {
  const next = cloneDayViewNutrients(base);
  const groupsSet = new Set<NutrientGroupId>();
  let matchedCount = 0;

  for (const row of rows) {
    const entry = CATALOG_BY_NORMALIZED_NAME.get(normalizeNutrientName(row.name));
    if (!entry) continue;
    next[entry.key] = {
      enabled: row.visible,
      rda: row.rda,
      max: row.max,
      unit: normalizeNutrientUnit(row.unit, entry),
    };
    groupsSet.add(entry.group);
    matchedCount += 1;
  }

  return {
    found: matchedCount > 0,
    preferences: next,
    matchedCount,
    enabledCount: countEnabledNutrients(next),
    groupsFound: NUTRIENT_GROUPS.map((g) => g.id).filter((id) => groupsSet.has(id)),
  };
}

/**
 * Scrapes Cronometer's live Nutrient Targets DOM (More -> Targets + Profile -> Nutrient Targets).
 * All 6 tab tables inside `.nutrient-tab-panel` are present simultaneously in the DOM.
 */
export function scrapeCronometerNutrientTargets(
  doc: Document,
  base: DayViewNutrientPreferences = createDefaultDayViewNutrients()
): NutrientTargetsImportResult {
  const tables = Array.from(
    doc.querySelectorAll<HTMLTableElement>('.nutrient-tab-panel table.nutrition-editor-table')
  );
  if (tables.length === 0) {
    return {
      found: false,
      preferences: cloneDayViewNutrients(base),
      matchedCount: 0,
      enabledCount: countEnabledNutrients(base),
      groupsFound: [],
    };
  }

  const parsedRows: ParsedTargetRow[] = [];
  for (const table of tables) {
    const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr'));
    for (const tr of rows) {
      if (tr.classList.contains('table-header')) continue;
      const cells = Array.from(tr.children).filter(
        (el): el is HTMLTableCellElement => el.tagName === 'TD'
      );
      if (cells.length < 6) continue;
      const name = (cells[0].textContent ?? '').replace(/\u00a0/g, ' ').trim();
      if (!name) continue;
      const rda = parseOptionalNutrientLimit(cells[1].textContent ?? '');
      const max = parseOptionalNutrientLimit(cells[2].textContent ?? '');
      const unit = (cells[3].textContent ?? '').replace(/\u00a0/g, ' ').trim();
      const visibleCheckbox = cells[5].querySelector<HTMLInputElement>('input[type="checkbox"]');
      const visible = visibleCheckbox ? visibleCheckbox.checked : false;
      parsedRows.push({ name, rda, max, unit, visible });
    }
  }

  return applyParsedTargetRows(parsedRows, base);
}

function decodeHtmlText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .trim();
}

/**
 * Pure HTML parser equivalent of `scrapeCronometerNutrientTargets` for Node unit tests
 * and offline verification against Cronometer's `.nutrient-tab-panel` markup.
 */
export function parseCronometerNutrientTargetsHtml(
  html: string,
  base: DayViewNutrientPreferences = createDefaultDayViewNutrients()
): NutrientTargetsImportResult {
  if (!html || !html.includes('nutrition-editor-table')) {
    return {
      found: false,
      preferences: cloneDayViewNutrients(base),
      matchedCount: 0,
      enabledCount: countEnabledNutrients(base),
      groupsFound: [],
    };
  }

  const parsedRows: ParsedTargetRow[] = [];
  const tableRegex = /<table[^>]*class="[^"]*nutrition-editor-table[^"]*"[^>]*>([\s\S]*?)<\/table>/gi;
  let tableMatch: RegExpExecArray | null;

  while ((tableMatch = tableRegex.exec(html)) !== null) {
    const tableBody = tableMatch[1];
    const rowRegex = /<tr([^>]*)>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;

    while ((rowMatch = rowRegex.exec(tableBody)) !== null) {
      if (/class="[^"]*table-header[^"]*"/i.test(rowMatch[1])) continue;
      const cells: string[] = [];
      const tdRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
      let tdMatch: RegExpExecArray | null;
      while ((tdMatch = tdRegex.exec(rowMatch[2])) !== null) {
        cells.push(tdMatch[1]);
      }
      if (cells.length < 6) continue;
      const name = decodeHtmlText(cells[0]);
      if (!name) continue;
      const rda = parseOptionalNutrientLimit(decodeHtmlText(cells[1]));
      const max = parseOptionalNutrientLimit(decodeHtmlText(cells[2]));
      const unit = decodeHtmlText(cells[3]);
      const visible = /<input[^>]*\bchecked\b/i.test(cells[5]);
      parsedRows.push({ name, rda, max, unit, visible });
    }
  }

  return applyParsedTargetRows(parsedRows, base);
}

/** Formats a numeric RDA or Maximum value cleanly for input display. */
export function formatNutrientLimitInput(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  return String(value);
}
