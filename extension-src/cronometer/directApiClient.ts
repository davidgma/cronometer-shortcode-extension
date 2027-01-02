// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP infrastructure client logging foods and recipes directly to
 * Cronometer's REST search/food endpoints and GWT-RPC updateDiary endpoint,
 * using passively captured session context and exposing explicit dispose().
 * Docs:
 * - Fetch API: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
 * - Window.postMessage: https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { NetworkError, ValidationError } from '../shared/errors.ts';
import {
  buildFoodDataUrl,
  buildFoodSearchUrl,
  createDefaultApiProfiles,
  CronometerApiProfiles,
  sanitizeCronometerUrl,
} from './apiProfiles.ts';
import { CalendarDate, toIsoDateKey } from './calendarPanel.ts';
import { DayDiarySnapshot } from './daySyncController.ts';
import { getCronometerPageDateStr } from './diaryExporter.ts';
import {
  BiometricCatalogData,
  buildAddBiometricPayload,
  buildAddExercisePayload,
  buildEditBiometricPayload,
  buildEditExercisePayload,
  buildEditServingPayload,
  buildGenerateAuthTokenPayload,
  buildGetAllActivitiesPayload,
  buildGetDayInfoPayload,
  buildGetMetricForestPayload,
  buildGetRecentBiometricsPayload,
  buildRemoveExercisePayload,
  buildRemoveMeasurementPayload,
  buildRemoveNotePayload,
  buildRemoveServingPayload,
  buildSaveNoteFormFields,
  buildSetDayCompletePayload,
  buildUpdateDiaryPayload,
  buildUpdateOrdersPayload,
  CRONOMETER_MODULE_BASE,
  decodeGwtBase64Long,
  ExerciseCatalogData,
  extractHitTranslationId,
  FoodMeasure,
  FoodSearchHit,
  parseAddBiometricResponse,
  parseAddExerciseResponse,
  parseGenerateAuthTokenResponse,
  parseGetAllActivitiesResponse,
  parseGetMetricForestResponse,
  parseGetRecentBiometricsResponse,
  parsePhotoUploadNoteResponse,
  parseYyyyMmDdParts,
  RecentBiometricEntry,
  RpcSessionContext,
  selectBestFoodSearchResult,
  selectBestMeasureId,
  unpackGroupOrder,
  UpdateOrdersEntryInput,
} from './directRpcProtocol.ts';
import {
  DayServingRef,
  extractFoodNutrientProfile,
  ParsedDayInfoResponse,
  parseGetDayInfoResponse,
} from './nutrientEngine.ts';
import { ShortcodeEntry } from './types.ts';

const SNIFFER_SOURCE = 'cronometer-sc-sniffer';
const EXT_SOURCE = 'cronometer-sc-ext';
const DEFAULT_RPC_URL = 'https://cronometer.com/cronometer/app';
const DEFAULT_FETCH_TIMEOUT_MS = 20_000;
const MAX_SEARCH_CACHE_ENTRIES = 200;
const MAX_FOOD_DETAILS_CACHE_ENTRIES = 500;

interface ResolvedRpcSession {
  userId: number;
  authToken: string;
  gwtPermutation: string;
  rpcUrl: string;
  moduleBase: string;
  gwtStrongName: string;
}

export interface DirectLogResult {
  foodName: string;
  foodId: number;
  measureId: number;
  /** User-entered quantity in the selected measure's units. */
  quantity: number;
  /** Cronometer wire normalized base quantity (grams / base units). */
  baseGrams: number;
  group: number;
  order: number;
}

export interface DirectLogCallbacks {
  onStep(text: string): void;
}

export interface FoodDetailBundle {
  foodId: number;
  name: string;
  defaultMeasureId?: number;
  measures: FoodMeasure[];
  nutrientProfile: CachedFoodNutrientProfile | null;
}

export interface AddFoodServingRequest {
  date: CalendarDate;
  foodId: number;
  foodName: string;
  measure: FoodMeasure | null;
  measureId: number;
  quantity: number;
  hour: number;
  minute: number;
  second?: number;
  group: number;
  order: number;
  translationId?: number;
}

export interface EditFoodServingRequest {
  date: CalendarDate;
  servingId: string;
  foodId: number;
  foodName: string;
  measure: FoodMeasure | null;
  measureId: number;
  /** User-entered quantity in the selected measure's units. */
  quantity: number;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  group: number;
  order: number;
  translationId?: number;
  shortVal?: number | null;
  flag1?: number;
  flag2?: number;
}

export interface FoodServingPreview {
  grams: number;
  calories: number;
  proteinG: number;
  netCarbsG: number;
  totalCarbsG: number;
  fatG: number;
  satFatG: number;
  targetPercent: number | null;
}

export interface DayMealGroupOption {
  index: number;
  label: string;
  nextOrder: number;
}

export interface ResolvedShortcodeFoodSelection {
  hit: FoodSearchHit;
  bundle: FoodDetailBundle | null;
  measure: FoodMeasure | null;
  measureId: number;
  translationId: number;
}

export interface SaveDiaryNoteRequest {
  date: CalendarDate;
  /** Omit or pass 0 / null for Add Note; pass GWT base-64 entryId or positive numeric ID for Edit Note. */
  noteId?: number | string | null;
  text: string;
  group: number;
  order: number;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  deleteExistingPhoto?: boolean;
}

export interface SaveDiaryNoteResult {
  noteId: number;
  entryId: string;
  text: string;
  time: string;
  seconds: number;
  group: number;
  order: number;
}

export interface RecentExerciseItem {
  id: number;
  activityId: number;
  activitySpecId: number;
  name: string;
  minutes: number;
  weightLbs: number;
  /** Positive burned calories magnitude (kcal). */
  burnedKcal: number;
  calorieOverride: boolean;
  day: string;
  time: string;
  group: number;
  order: number;
}

export interface AddExerciseRequest {
  date: CalendarDate;
  activityId: number;
  activitySpecId: number;
  name: string;
  minutes: number;
  /** Burned calories (positive or negative; normalized to negative on wire). */
  calories: number;
  calorieOverride: boolean;
  weightLbs: number;
  group: number;
  order: number;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  source?: string | null;
  shortVal?: number | null;
  field7?: number;
  field8?: number;
}

export interface EditExerciseRequest extends AddExerciseRequest {
  entryId: string;
}

export interface AddExerciseResult {
  entryId: string;
  activityId: number;
  activitySpecId: number;
  name: string;
  minutes: number;
  /** Cronometer wire calories (negative kcal). */
  calories: number;
  calorieOverride: boolean;
  weightLbs: number;
  group: number;
  order: number;
}

export interface AddBiometricRequest {
  date: CalendarDate;
  metricId: number;
  unitId: number;
  amount: number;
  group: number;
  order: number;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  meta?: string | null;
  externalId?: string | null;
  source?: string | null;
  shortVal?: number | null;
  extraIntObj?: number | null;
  field9?: number;
  field10?: number;
}

export interface EditBiometricRequest extends AddBiometricRequest {
  entryId: string;
}

export interface AddBiometricResult {
  entryId: string;
  metricId: number;
  unitId: number;
  amount: number;
  group: number;
  order: number;
}

export interface CronometerDirectClientPort {
  hasSessionContext(): boolean;
  getContext(): RpcSessionContext;
  setApiProfiles(profiles: CronometerApiProfiles): void;
  getApiProfiles(): CronometerApiProfiles;
  logFoodItem(
    foodData: Pick<ShortcodeEntry, 'foodName' | 'unit'>,
    quantity: number,
    callbacks: DirectLogCallbacks,
    targetOverride?: { date: CalendarDate; group: number; order: number }
  ): Promise<DirectLogResult>;
  resolveShortcodeFoodSelection(
    foodData: Pick<ShortcodeEntry, 'foodName' | 'unit'>,
    callbacks?: DirectLogCallbacks
  ): Promise<ResolvedShortcodeFoodSelection>;
  searchFoods(query: string, options?: { maxResults?: number }): Promise<FoodSearchHit[]>;
  fetchFoodDetailBundle(foodId: number): Promise<FoodDetailBundle | null>;
  addFoodServing(params: AddFoodServingRequest): Promise<DirectLogResult>;
  editFoodServing(params: EditFoodServingRequest): Promise<DirectLogResult>;
  removeFoodServing(servingId: string): Promise<void>;
  saveDiaryNote(params: SaveDiaryNoteRequest): Promise<SaveDiaryNoteResult>;
  removeDiaryNote(entryId: string): Promise<void>;
  fetchExerciseCatalog(): Promise<ExerciseCatalogData | null>;
  fetchRecentExercises(): Promise<RecentExerciseItem[]>;
  addExercise(params: AddExerciseRequest): Promise<AddExerciseResult>;
  editExercise(params: EditExerciseRequest): Promise<void>;
  removeExercise(entryId: string): Promise<void>;
  fetchBiometricCatalog(): Promise<BiometricCatalogData | null>;
  fetchRecentBiometrics(): Promise<RecentBiometricEntry[]>;
  addBiometric(params: AddBiometricRequest): Promise<AddBiometricResult>;
  editBiometric(params: EditBiometricRequest): Promise<void>;
  removeMeasurement(entryId: string): Promise<void>;
  updateDiaryOrders(date: CalendarDate, entries: readonly UpdateOrdersEntryInput[]): Promise<void>;
  fetchFoodNutrientProfile(foodId: number): Promise<CachedFoodNutrientProfile | null>;
  fetchDayInfoEntries(date: CalendarDate): Promise<ParsedDayInfoResponse | null>;
  fetchDayInfoServings(date: CalendarDate): Promise<DayServingRef[] | null>;
  setDayComplete(date: CalendarDate, complete: boolean): Promise<boolean>;
  triggerDateBounceRefresh(delayMs?: number): Promise<boolean>;
  dispose(): void;
}

export interface DiaryRowGroupSnapshot {
  isGroupHeader: boolean;
  isSelected: boolean;
}

/**
 * Resolves the 0-based diary meal group index and next item order from a snapshot
 * of Cronometer diary rows. When the first row is a group header, it receives index 0;
 * if unheaded food rows appear before any header, those rows occupy group 0 and the
 * first subsequent header becomes group 1.
 */
export function resolveTargetGroupAndOrder(
  rows: ReadonlyArray<DiaryRowGroupSnapshot>,
  context: Pick<RpcSessionContext, 'lastGroup' | 'lastOrder'> = {}
): { group: number; order: number } {
  let detectedGroup: number | null = null;
  const countsByGroup = new Map<number, number>();
  let currentGroupIndex = -1;

  for (const row of rows) {
    if (row.isGroupHeader) {
      currentGroupIndex += 1;
      if (row.isSelected) {
        detectedGroup = currentGroupIndex;
      }
    } else {
      if (currentGroupIndex < 0) {
        currentGroupIndex = 0;
      }
      countsByGroup.set(currentGroupIndex, (countsByGroup.get(currentGroupIndex) ?? 0) + 1);
      if (row.isSelected) {
        detectedGroup = currentGroupIndex;
      }
    }
  }

  const group = detectedGroup ?? context.lastGroup ?? 0;
  const domCount = countsByGroup.get(group) ?? 0;
  const priorCount = context.lastGroup === group ? (context.lastOrder ?? 0) : 0;
  const order = Math.max(domCount, priorCount) + 1;
  return { group, order };
}

function isNavElementVisible(el: HTMLElement): boolean {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return true;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }
  return true;
}

function queryPreferredVisibleElement(doc: Document, selector: string): HTMLElement | null {
  if (typeof doc.querySelectorAll === 'function') {
    const matches = Array.from(doc.querySelectorAll<HTMLElement>(selector));
    const visible = matches.find((el) => isNavElementVisible(el));
    if (visible) return visible;
    if (matches.length > 0) return matches[0];
  }
  return doc.querySelector<HTMLElement>(selector);
}

/**
 * Locates Cronometer's Previous Day and Next Day navigation controls around the
 * diary date header so Direct mode can trigger a lightweight GWT soft-refresh.
 */
export function findCronometerDateNavButtons(
  doc: Document = document
): { prevBtn: HTMLElement; nextBtn: HTMLElement } | null {
  const explicitPrev = queryPreferredVisibleElement(
    doc,
    '.diary-date-nav button.diary-date-previous, button.diary-date-previous, .diary-date-previous, button[title*="Previous" i], button[aria-label*="Previous" i], .diary-date-prev, .date-prev, .prev-day'
  );
  const explicitNext = queryPreferredVisibleElement(
    doc,
    '.diary-date-nav button.diary-date-next, button.diary-date-next, .diary-date-next, button[title*="Next" i], button[aria-label*="Next" i], .diary-date-next, .date-next, .next-day'
  );
  if (explicitPrev && explicitNext) {
    return { prevBtn: explicitPrev, nextBtn: explicitNext };
  }

  const dateEl = queryPreferredVisibleElement(
    doc,
    ".diary-date-btn, [data-test='diary-date'], .date-btn, .diary-date"
  );
  if (!dateEl) return null;

  let container: HTMLElement | null = dateEl.parentElement;
  for (let depth = 0; depth < 3 && container; depth++) {
    const clickables = Array.from(
      container.querySelectorAll<HTMLElement>('button, a, [role="button"], .gwt-Button')
    ).filter(
      (el) =>
        el !== dateEl &&
        !dateEl.contains(el) &&
        !el.contains(dateEl) &&
        !el.closest('.diary-date-btn-container')
    );

    if (clickables.length >= 2) {
      let prevBtn: HTMLElement | null = null;
      let nextBtn: HTMLElement | null = null;

      for (const el of clickables) {
        const rel = dateEl.compareDocumentPosition(el);
        if (rel & Node.DOCUMENT_POSITION_PRECEDING) {
          prevBtn = el;
        } else if (rel & Node.DOCUMENT_POSITION_FOLLOWING && !nextBtn) {
          nextBtn = el;
        }
      }

      if (prevBtn && nextBtn) {
        return { prevBtn, nextBtn };
      }
    }
    container = container.parentElement;
  }

  return null;
}

/**
 * Returns grams per 1 unit of a Cronometer `FoodMeasure`.
 * Cronometer's `/api/v3/food/{id}` measures store `value` as the gram weight
 * corresponding to `amount` units (defaulting to 1 when omitted). Some foods
 * return a `"g"` measure with `value: 100` and no `amount` (or `amount: 1`);
 * gram units always equal exactly 1 g/unit, and milliliter units with an
 * un-divided per-100ml weight (`>= 10`) are normalized by dividing by 100.
 */
export function getMeasureGramsPerUnit(measure: FoodMeasure | null | undefined): number {
  if (!measure) return 1;
  const name = (measure.name || '').trim().toLowerCase();
  if (name === 'g' || name === 'gram' || name === 'grams') {
    return 1;
  }
  const weight =
    typeof measure.value === 'number' && Number.isFinite(measure.value) && measure.value > 0
      ? measure.value
      : 0;
  if (weight <= 0) return 1;
  const divisor =
    typeof measure.amount === 'number' && Number.isFinite(measure.amount) && measure.amount > 0
      ? measure.amount
      : 1;
  if (
    divisor === 1 &&
    weight >= 10 &&
    (name === 'ml' ||
      name === 'milliliter' ||
      name === 'milliliters' ||
      name === 'millilitre' ||
      name === 'millilitres')
  ) {
    return weight / 100;
  }
  return weight / divisor;
}

/**
 * Converts a user-entered quantity of `measure` into Cronometer's base grams
 * sent on `Serving` records and used to scale per-100g nutrient profiles.
 */
export function computeFoodServingGrams(
  measure: FoodMeasure | null | undefined,
  quantity: number
): number {
  if (!Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.round(quantity * getMeasureGramsPerUnit(measure) * 10000) / 10000;
}

/**
 * Inverse of `computeFoodServingGrams`: converts Cronometer's stored base grams
 * back into user-facing units for `measure` (e.g. `120 g` -> `0.5 cup`).
 */
export function computeDisplayQuantityFromBaseGrams(
  measure: FoodMeasure | null | undefined,
  baseGrams: number
): number {
  if (!Number.isFinite(baseGrams) || baseGrams <= 0) return 0;
  const gramsPerUnit = getMeasureGramsPerUnit(measure);
  if (!Number.isFinite(gramsPerUnit) || gramsPerUnit <= 0) return 0;
  return Math.round((baseGrams / gramsPerUnit) * 10000) / 10000;
}

/**
 * Computes live calories, macros, saturated fat, and % of daily calorie target
 * for a candidate serving using a cached `/api/v3/food/{id}` nutrient profile.
 */
export function computeFoodServingPreview(
  profile: CachedFoodNutrientProfile | null | undefined,
  measure: FoodMeasure | null | undefined,
  quantity: number,
  calorieTargetKcal?: number | null
): FoodServingPreview {
  const grams = computeFoodServingGrams(measure, quantity);
  if (!profile || grams <= 0) {
    return {
      grams,
      calories: 0,
      proteinG: 0,
      netCarbsG: 0,
      totalCarbsG: 0,
      fatG: 0,
      satFatG: 0,
      targetPercent: null,
    };
  }

  const n = profile.nutrients;
  const scale = grams / 100;
  const proteinG = Math.max(0, (n[203] ?? 0) * scale);
  const totalCarbsG = Math.max(0, (n[205] ?? 0) * scale);
  const fatG = Math.max(0, (n[204] ?? 0) * scale);
  const satFatG = Math.max(0, (n[606] ?? 0) * scale);

  const netCarbsPer100 = Object.prototype.hasOwnProperty.call(n, -1205) && Number.isFinite(n[-1205])
    ? n[-1205]
    : Math.max(0, (n[205] ?? 0) - (n[291] ?? 0) - (n[10009] ?? 0) - (n[10010] ?? 0));
  const netCarbsG = Math.max(0, netCarbsPer100 * scale);

  const rawKcal =
    Object.prototype.hasOwnProperty.call(n, 208) && Number.isFinite(n[208])
      ? Math.max(0, n[208] * scale)
      : Math.max(0, proteinG * 4 + netCarbsG * 4 + fatG * 9);

  const targetPercent =
    typeof calorieTargetKcal === 'number' &&
    Number.isFinite(calorieTargetKcal) &&
    calorieTargetKcal > 0
      ? Math.round((rawKcal / calorieTargetKcal) * 100)
      : null;

  return {
    grams,
    calories: rawKcal,
    proteinG,
    netCarbsG,
    totalCarbsG,
    fatG,
    satFatG,
    targetPercent,
  };
}

/**
 * Scrapes visible Cronometer diary group header labels in DOM order when
 * Cronometer's diary table is mounted on the active page.
 */
export function scrapeDomMealGroupNames(doc: Document = document): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  try {
    const headerEls = Array.from(
      doc.querySelectorAll<HTMLElement>('.diary-group-title, .group-header-name')
    );
    for (const el of headerEls) {
      const label = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(label);
    }
  } catch {
    // Non-fatal DOM scrape fallback
  }
  return names;
}

function deduplicateGroupNames(names: readonly string[] | undefined): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of names ?? []) {
    const label = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(label);
  }
  return result;
}

/**
 * Determines whether Cronometer's numeric `group` indices map directly to
 * `orderedGroupNames` (`0` -> `orderedGroupNames[0]`, returning `0`) or whether
 * Cronometer has a hidden `Uncategorized` group at index `0` (`1` -> `orderedGroupNames[0]`,
 * returning `1`). Always defaults to `0` unless explicit DOM alignment, an out-of-range
 * max group index, or a previously verified account offset indicates `1`.
 */
export function detectDiaryGroupBaseOffset(
  orderedGroupNames: readonly string[],
  snapshot: DayDiarySnapshot | null,
  entryGroups: readonly number[],
  storedOffset?: 0 | 1 | null
): 0 | 1 {
  const cleanNames = deduplicateGroupNames(orderedGroupNames);
  if (cleanNames.length === 0) return 0;
  if (cleanNames[0].toLowerCase() === 'uncategorized') return 0;

  const hasUnheadedFood = (snapshot?.foods ?? []).some((item) => !item.meal.trim());
  if (hasUnheadedFood) return 1;

  const validGroups = entryGroups.filter((g) => Number.isInteger(g) && g >= 0);
  if (validGroups.length > 0) {
    let minGroup = validGroups[0];
    let maxGroup = validGroups[0];
    for (const g of validGroups) {
      if (g < minGroup) minGroup = g;
      if (g > maxGroup) maxGroup = g;
    }

    if (snapshot && snapshot.foods.length > 0) {
      const populatedMeals = new Set(
        snapshot.foods
          .filter((item) => item.meal.trim().length > 0)
          .map((item) => item.meal.trim().toLowerCase())
      );
      const firstPopulatedPos = cleanNames.findIndex((name) =>
        populatedMeals.has(name.toLowerCase())
      );
      if (firstPopulatedPos >= 0) {
        if (minGroup === firstPopulatedPos + 1) return 1;
        if (minGroup === firstPopulatedPos) return 0;
      }
    }

    // Under 0-based indexing, valid group indices are 0..cleanNames.length-1.
    // Seeing maxGroup === cleanNames.length with no group 0 entries proves 1-based offset.
    if (minGroup >= 1 && maxGroup === cleanNames.length) {
      return 1;
    }
  }

  return storedOffset === 1 ? 1 : 0;
}

/**
 * Builds selectable 0-based Cronometer meal group options (with next item order)
 * from live DOM group headers, Day View snapshot groups/meals, cached account
 * fallback groups, and `getDayInfo` servings.
 */
export function buildDayMealGroupOptions(
  snapshot: DayDiarySnapshot | null,
  servings: readonly DayServingRef[],
  domGroupNames: readonly string[] = [],
  fallbackGroupNames: readonly string[] = [],
  groupBaseOffset?: 0 | 1 | null
): DayMealGroupOption[] {
  const maxOrderByGroup = new Map<number, number>();
  for (const serving of servings) {
    const prev = maxOrderByGroup.get(serving.group) ?? 0;
    if (serving.order > prev) {
      maxOrderByGroup.set(serving.group, serving.order);
    }
  }

  const labelByIndex = new Map<number, string>();
  const cleanDomNames = deduplicateGroupNames(domGroupNames);
  const cleanSnapshotGroups = deduplicateGroupNames(snapshot?.groups);
  const cleanFallbackGroups = deduplicateGroupNames(fallbackGroupNames);
  const orderedGroupNames =
    cleanDomNames.length > 0
      ? cleanDomNames
      : cleanSnapshotGroups.length > 0
        ? cleanSnapshotGroups
        : cleanFallbackGroups;

  if (orderedGroupNames.length > 0) {
    const firstIsUncategorized = orderedGroupNames[0].toLowerCase() === 'uncategorized';
    const hasUnheadedFood = (snapshot?.foods ?? []).some((item) => !item.meal.trim());
    const servingGroups = servings.map((s) => s.group);
    const baseOffset = detectDiaryGroupBaseOffset(
      orderedGroupNames,
      snapshot,
      servingGroups,
      groupBaseOffset
    );

    if (!firstIsUncategorized && baseOffset === 1 && hasUnheadedFood) {
      labelByIndex.set(0, 'Uncategorized');
    }

    for (let i = 0; i < orderedGroupNames.length; i += 1) {
      labelByIndex.set(i + baseOffset, orderedGroupNames[i]);
    }
  } else {
    const snapshotMeals = deduplicateGroupNames((snapshot?.foods ?? []).map((item) => item.meal));
    const servingGroups = Array.from(new Set(servings.map((s) => s.group))).sort((a, b) => a - b);
    if (snapshotMeals.length > 0) {
      if (servingGroups.length === snapshotMeals.length) {
        for (let i = 0; i < snapshotMeals.length; i += 1) {
          labelByIndex.set(servingGroups[i], snapshotMeals[i]);
        }
      } else {
        for (let i = 0; i < snapshotMeals.length; i += 1) {
          labelByIndex.set(i, snapshotMeals[i]);
        }
      }
    }
  }

  for (const groupIdx of maxOrderByGroup.keys()) {
    if (!labelByIndex.has(groupIdx)) {
      labelByIndex.set(groupIdx, groupIdx === 0 ? 'Uncategorized' : `Group ${groupIdx + 1}`);
    }
  }

  if (labelByIndex.size === 0) {
    labelByIndex.set(0, 'Uncategorized');
  }

  return Array.from(labelByIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, label]) => ({
      index,
      label,
      nextOrder: (maxOrderByGroup.get(index) ?? 0) + 1,
    }));
}

const GWT_TYPE_DESCRIPTOR_RE = /^[A-Za-z0-9_.$]+\/\d{1,15}$/;
const HEX_32_RE = /^[0-9A-Fa-f]{32}$/;
const AUTH_TOKEN_RE = /^[0-9a-f]{24,64}$/i;
const DATE_HEADER_LABEL_SELECTOR =
  ".diary-date-btn, [data-test='diary-date'], .date-btn, .diary-date";

const GWT_TYPE_CONTEXT_KEYS = [
  'addEntryChangeType',
  'servingType',
  'exerciseType',
  'biometricType',
  'noteType',
  'dayType',
  'timeType',
  'shortType',
] as const;

/**
 * Validates and whitelists fields from an untrusted MAIN-world `rpc-context`
 * `postMessage` payload so malformed strings or pipe delimiters cannot corrupt
 * outgoing GWT-RPC wire frames.
 */
export function sanitizeRpcContextPatch(raw: unknown): Partial<RpcSessionContext> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const patch: Partial<RpcSessionContext> = {};

  if (typeof src.userId === 'number' && Number.isSafeInteger(src.userId) && src.userId > 0) {
    patch.userId = src.userId;
  }
  if (typeof src.authToken === 'string') {
    const token = src.authToken.trim();
    if (AUTH_TOKEN_RE.test(token)) {
      patch.authToken = token;
    }
  }
  if (typeof src.gwtStrongName === 'string') {
    const strongName = src.gwtStrongName.trim();
    if (HEX_32_RE.test(strongName)) {
      patch.gwtStrongName = strongName;
    }
  }
  if (typeof src.gwtPermutation === 'string') {
    const perm = src.gwtPermutation.trim();
    if (HEX_32_RE.test(perm)) {
      patch.gwtPermutation = perm;
    }
  }
  if (typeof src.moduleBase === 'string') {
    const safeBase = sanitizeCronometerUrl(src.moduleBase.trim(), '');
    if (safeBase && !safeBase.includes('|')) {
      patch.moduleBase = safeBase;
    }
  }
  for (const key of GWT_TYPE_CONTEXT_KEYS) {
    const val = src[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (GWT_TYPE_DESCRIPTOR_RE.test(trimmed)) {
        patch[key] = trimmed;
      }
    }
  }
  if (
    typeof src.lastGroup === 'number' &&
    Number.isSafeInteger(src.lastGroup) &&
    src.lastGroup >= 0 &&
    src.lastGroup <= 0xffff
  ) {
    patch.lastGroup = src.lastGroup;
  }
  if (
    typeof src.lastOrder === 'number' &&
    Number.isSafeInteger(src.lastOrder) &&
    src.lastOrder >= 0 &&
    src.lastOrder <= 0xffff
  ) {
    patch.lastOrder = src.lastOrder;
  }

  return patch;
}

function dispatchGwtMouseClick(el: HTMLElement): void {
  const opts: MouseEventInit = { bubbles: true, cancelable: true, view: window };
  el.dispatchEvent(new MouseEvent('mouseover', opts));
  el.dispatchEvent(new MouseEvent('mousedown', opts));
  el.dispatchEvent(new MouseEvent('mouseup', opts));
  el.dispatchEvent(new MouseEvent('click', opts));
}

export class CronometerDirectApiClient implements CronometerDirectClientPort {
  private context: RpcSessionContext = {};
  private profiles: CronometerApiProfiles = createDefaultApiProfiles();
  private readonly searchCache = new Map<string, FoodSearchHit>();
  private readonly foodDetailsCache = new Map<number, FoodDetailBundle>();
  private readonly foodDetailsInFlight = new Map<number, Promise<FoodDetailBundle | null>>();
  private exerciseCatalogCache: ExerciseCatalogData | null = null;
  private exerciseCatalogInFlight: Promise<ExerciseCatalogData | null> | null = null;
  private biometricCatalogCache: BiometricCatalogData | null = null;
  private biometricCatalogInFlight: Promise<BiometricCatalogData | null> | null = null;
  private readonly disposeAbortController = new AbortController();
  private readonly handleWindowMessage: (event: MessageEvent) => void;
  private profileEpoch = 0;
  private disposed = false;

  constructor() {
    this.handleWindowMessage = (event: MessageEvent) => {
      if (this.disposed) return;
      if (event.source !== window || event.origin !== window.location.origin) return;
      const payload = event.data as {
        source?: string;
        type?: string;
        context?: unknown;
      } | null;
      if (
        payload?.source === SNIFFER_SOURCE &&
        payload.type === 'rpc-context' &&
        payload.context &&
        typeof payload.context === 'object'
      ) {
        const sanitized = sanitizeRpcContextPatch(payload.context);
        if (Object.keys(sanitized).length > 0) {
          this.context = { ...this.context, ...sanitized };
        }
      }
    };

    window.addEventListener('message', this.handleWindowMessage);
    this.requestContextFromSniffer();
  }

  private requestContextFromSniffer(): void {
    try {
      window.postMessage(
        { source: EXT_SOURCE, type: 'request-rpc-context' },
        window.location.origin
      );
    } catch {
      // Safe to ignore if window origin is unavailable
    }
  }

  private getLruValue<K, V>(cache: Map<K, V>, key: K): V | undefined {
    const val = cache.get(key);
    if (val === undefined) return undefined;
    cache.delete(key);
    cache.set(key, val);
    return val;
  }

  private setLruValue<K, V>(cache: Map<K, V>, key: K, value: V, maxEntries: number): void {
    if (cache.has(key)) {
      cache.delete(key);
    }
    cache.set(key, value);
    while (cache.size > maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
  ): Promise<Response> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    const controller = new AbortController();
    let timedOut = false;
    const onDisposeAbort = (): void => {
      controller.abort();
    };
    if (this.disposeAbortController.signal.aborted) {
      controller.abort();
    } else {
      this.disposeAbortController.signal.addEventListener('abort', onDisposeAbort, { once: true });
    }

    const timerId = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (timedOut) {
        throw new NetworkError(`Cronometer request timed out after ${timeoutMs}ms.`, url);
      }
      throw err;
    } finally {
      globalThis.clearTimeout(timerId);
      this.disposeAbortController.signal.removeEventListener('abort', onDisposeAbort);
    }
  }

  private isAbortError(err: unknown): boolean {
    return (
      this.disposed ||
      (err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted')))
    );
  }

  private async resolveSessionContext(requireUserId = true): Promise<ResolvedRpcSession | null> {
    if (this.disposed) return null;

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    }

    if (this.disposed) return null;

    const userId = this.context.userId ?? 0;
    const authToken = this.context.authToken;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!authToken || !gwtPermutation || (requireUserId && !userId)) {
      return null;
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = sanitizeCronometerUrl(addProfile.rpcUrl, DEFAULT_RPC_URL);
    const moduleBase = sanitizeCronometerUrl(
      this.context.moduleBase || addProfile.moduleBase,
      CRONOMETER_MODULE_BASE
    );
    const gwtStrongName = this.context.gwtStrongName || addProfile.gwtStrongName;

    return {
      userId,
      authToken,
      gwtPermutation,
      rpcUrl,
      moduleBase,
      gwtStrongName,
    };
  }

  private async requireSessionContext(hint?: string): Promise<ResolvedRpcSession> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }
    const session = await this.resolveSessionContext(true);
    if (!session) {
      throw new ValidationError(
        hint ??
          'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }
    return session;
  }

  private async postGwtRpc(
    session: ResolvedRpcSession,
    rpcBody: string,
    methodName: string
  ): Promise<string> {
    const response = await this.fetchWithTimeout(session.rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': session.moduleBase,
        'x-gwt-permutation': session.gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer ${methodName} failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        session.rpcUrl,
        response.status
      );
    }
    return responseText;
  }

  private async postGwtRpcSoft(
    session: ResolvedRpcSession,
    rpcBody: string,
    methodName: string
  ): Promise<string | null> {
    try {
      const response = await this.fetchWithTimeout(session.rpcUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'include',
        headers: {
          accept: '*/*',
          'content-type': 'text/x-gwt-rpc; charset=UTF-8',
          'x-gwt-module-base': session.moduleBase,
          'x-gwt-permutation': session.gwtPermutation,
        },
        body: rpcBody,
      });

      if (!response.ok) return null;
      const responseText = await response.text();
      return responseText.startsWith('//OK') ? responseText : null;
    } catch (err) {
      if (!this.isAbortError(err)) {
        console.warn(`[CronometerDirectApiClient] ${methodName} request failed:`, err);
      }
      return null;
    }
  }

  public getContext(): RpcSessionContext {
    return { ...this.context };
  }

  public setApiProfiles(profiles: CronometerApiProfiles): void {
    this.profiles = profiles;
    this.profileEpoch += 1;
    this.searchCache.clear();
    this.foodDetailsCache.clear();
    this.foodDetailsInFlight.clear();
    this.exerciseCatalogCache = null;
    this.exerciseCatalogInFlight = null;
    this.biometricCatalogCache = null;
    this.biometricCatalogInFlight = null;
  }

  public getApiProfiles(): CronometerApiProfiles {
    return this.profiles;
  }

  public hasSessionContext(): boolean {
    const permutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    return Boolean(this.context.userId && this.context.authToken && permutation);
  }

  public async resolveShortcodeFoodSelection(
    foodData: Pick<ShortcodeEntry, 'foodName' | 'unit'>,
    callbacks?: DirectLogCallbacks
  ): Promise<ResolvedShortcodeFoodSelection> {
    const session = await this.requireSessionContext();

    const query = foodData.foodName.trim();
    if (!query) {
      throw new ValidationError('Food name query cannot be empty.', 'foodName');
    }

    callbacks?.onStep(`Direct search: '${query}'...`);
    const hit = await this.findFoodHit(session.userId, query);
    if (!hit) {
      throw new ValidationError(`No Cronometer food or recipe matched '${query}'.`, 'foodName');
    }

    callbacks?.onStep(`Resolving unit '${foodData.unit}' for ${hit.name}...`);
    const bundle = await this.fetchFoodDetailBundle(hit.id);
    const measures = bundle?.measures ?? [];
    let measureId =
      measures.length > 0
        ? selectBestMeasureId(measures, foodData.unit, bundle?.defaultMeasureId)
        : null;
    if (!measureId) {
      measureId = await this.resolveMeasureId(hit, foodData.unit);
    }
    if (!measureId) {
      throw new ValidationError(`Could not resolve unit '${foodData.unit}' for '${hit.name}'.`, 'unit');
    }

    const measure = measures.find((m) => m.id === measureId) ?? null;
    return {
      hit,
      bundle,
      measure,
      measureId,
      translationId: extractHitTranslationId(hit),
    };
  }

  public async logFoodItem(
    foodData: Pick<ShortcodeEntry, 'foodName' | 'unit'>,
    quantity: number,
    callbacks: DirectLogCallbacks,
    targetOverride?: { date: CalendarDate; group: number; order: number }
  ): Promise<DirectLogResult> {
    const resolved = await this.resolveShortcodeFoodSelection(foodData, callbacks);
    const session = await this.requireSessionContext();

    const { hit, measure, measureId, translationId } = resolved;
    const { day, month, year } = targetOverride
      ? targetOverride.date
      : parseYyyyMmDdParts(getCronometerPageDateStr());
    const now = new Date();
    const detected = targetOverride
      ? { group: targetOverride.group, order: targetOverride.order }
      : this.detectTargetGroupAndOrder();
    const { group, order } = detected;

    const baseGrams = computeFoodServingGrams(measure, quantity);
    const addProfile = this.profiles.addServing;

    const rpcBody = buildUpdateDiaryPayload({
      authToken: session.authToken,
      userId: session.userId,
      foodId: hit.id,
      measureId,
      quantity: baseGrams,
      day,
      month,
      year,
      hour: now.getHours(),
      minute: now.getMinutes(),
      second: 0,
      group,
      order,
      translationId,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      addEntryChangeType: this.context.addEntryChangeType || addProfile.addEntryChangeType,
      servingType: this.context.servingType || addProfile.servingType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
    });

    callbacks.onStep(`Sending Direct updateDiary (${quantity} ${foodData.unit})...`);
    await this.postGwtRpc(session, rpcBody, 'updateDiary');

    // Track last-used group and incremented order for subsequent direct logs
    this.context = {
      ...this.context,
      lastGroup: group,
      lastOrder: order,
    };

    callbacks.onStep(`Logged ${quantity} ${foodData.unit} ${hit.name} via Direct API.`);
    return {
      foodName: hit.name,
      foodId: hit.id,
      measureId,
      quantity,
      baseGrams,
      group,
      order,
    };
  }

  /**
   * Searches Cronometer's `/api/v3/user/{userId}/food-search/string` endpoint and
   * returns up to `maxResults` matching foods/recipes (non-retired items ranked first).
   */
  public async searchFoods(
    query: string,
    options?: { maxResults?: number }
  ): Promise<FoodSearchHit[]> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    const trimmed = query.trim();
    if (!trimmed) return [];

    if (!this.context.userId) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    }

    const userId = this.context.userId;
    if (!userId) {
      throw new ValidationError(
        'Cronometer session user ID not captured yet. Switch dates or reload Cronometer once to initialize.'
      );
    }

    const requestedMax =
      typeof options?.maxResults === 'number' && Number.isFinite(options.maxResults)
        ? Math.max(1, Math.min(150, Math.trunc(options.maxResults)))
        : 50;
    const hits = await this.fetchFoodSearchHits(userId, trimmed, requestedMax);
    const active = hits.filter((h) => !h.retired);
    const retired = hits.filter((h) => Boolean(h.retired));
    return [...active, ...retired].slice(0, requestedMax);
  }

  /**
   * Fetches `/api/v3/food/{foodId}` once and returns measures, defaultMeasureId,
   * and extracted per-100 nutrient profile (cached with bounded LRU eviction and
   * in-flight request deduplication).
   */
  public async fetchFoodDetailBundle(foodId: number): Promise<FoodDetailBundle | null> {
    if (this.disposed || !Number.isInteger(foodId) || foodId <= 0) return null;
    const cached = this.getLruValue(this.foodDetailsCache, foodId);
    if (cached) return cached;

    const pending = this.foodDetailsInFlight.get(foodId);
    if (pending) return pending;

    const epoch = this.profileEpoch;
    const url = buildFoodDataUrl(this.profiles.foodData, foodId);
    let task: Promise<FoodDetailBundle | null> | null = null;
    task = (async (): Promise<FoodDetailBundle | null> => {
      try {
        const response = await this.fetchWithTimeout(url, {
          method: this.profiles.foodData.method || 'GET',
          mode: 'cors',
          credentials: 'include',
          headers: { accept: 'application/json, */*' },
        });
        if (!response.ok) return null;

        const parsed = (await response.json()) as {
          id?: unknown;
          name?: unknown;
          defaultMeasureId?: unknown;
          measures?: unknown;
        };

        const measures: FoodMeasure[] = Array.isArray(parsed.measures)
          ? parsed.measures.filter(
              (m): m is FoodMeasure =>
                Boolean(m && typeof m === 'object') &&
                typeof (m as FoodMeasure).id === 'number' &&
                typeof (m as FoodMeasure).name === 'string'
            )
          : [];

        const nutrientProfile = extractFoodNutrientProfile(parsed);
        const bundle: FoodDetailBundle = {
          foodId,
          name: typeof parsed.name === 'string' ? parsed.name.trim() : nutrientProfile?.name ?? '',
          defaultMeasureId:
            typeof parsed.defaultMeasureId === 'number' ? parsed.defaultMeasureId : undefined,
          measures,
          nutrientProfile,
        };
        if (!this.disposed && this.profileEpoch === epoch) {
          this.setLruValue(this.foodDetailsCache, foodId, bundle, MAX_FOOD_DETAILS_CACHE_ENTRIES);
        }
        return bundle;
      } catch (err) {
        if (!this.isAbortError(err)) {
          console.warn(`[CronometerDirectApiClient] fetchFoodDetailBundle(${foodId}) failed:`, err);
        }
        return null;
      } finally {
        if (this.foodDetailsInFlight.get(foodId) === task) {
          this.foodDetailsInFlight.delete(foodId);
        }
      }
    })();

    this.foodDetailsInFlight.set(foodId, task);
    return task;
  }

  /**
   * Logs a specific food serving directly to `params.date` via Cronometer's
   * GWT-RPC `updateDiary` (`AddEntryChange`), converting measure quantities into
   * Cronometer's normalized base grams (`Serving.grams`).
   */
  public async addFoodServing(params: AddFoodServingRequest): Promise<DirectLogResult> {
    const session = await this.requireSessionContext();

    if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
      throw new ValidationError('Quantity must be a positive number.', 'quantity');
    }

    const baseGrams = computeFoodServingGrams(params.measure, params.quantity);
    if (!Number.isFinite(baseGrams) || baseGrams <= 0) {
      throw new ValidationError('Calculated serving amount must be positive.', 'quantity');
    }

    const addProfile = this.profiles.addServing;
    const rpcBody = buildUpdateDiaryPayload({
      authToken: session.authToken,
      userId: session.userId,
      foodId: params.foodId,
      measureId: params.measureId,
      quantity: baseGrams,
      day: params.date.day,
      month: params.date.month,
      year: params.date.year,
      hour: params.hour,
      minute: params.minute,
      second: params.second ?? 0,
      group: params.group,
      order: params.order,
      translationId: params.translationId ?? 0,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      addEntryChangeType: this.context.addEntryChangeType || addProfile.addEntryChangeType,
      servingType: this.context.servingType || addProfile.servingType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
    });

    await this.postGwtRpc(session, rpcBody, 'updateDiary');

    this.context = {
      ...this.context,
      lastGroup: params.group,
      lastOrder: params.order,
    };

    return {
      foodName: params.foodName,
      foodId: params.foodId,
      measureId: params.measureId,
      quantity: params.quantity,
      baseGrams,
      group: params.group,
      order: params.order,
    };
  }

  /**
   * Updates an existing diary food serving via Cronometer's GWT-RPC `editServing`,
   * preserving `servingId`, `translationId`, and `shortVal` while applying updated
   * quantity, unit/measure, meal group, order, and time.
   */
  public async editFoodServing(params: EditFoodServingRequest): Promise<DirectLogResult> {
    const session = await this.requireSessionContext();

    if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
      throw new ValidationError('Quantity must be a positive number.', 'quantity');
    }

    const baseGrams = computeFoodServingGrams(params.measure, params.quantity);
    if (!Number.isFinite(baseGrams) || baseGrams <= 0) {
      throw new ValidationError('Calculated serving amount must be positive.', 'quantity');
    }

    const addProfile = this.profiles.addServing;
    const rpcBody = buildEditServingPayload({
      authToken: session.authToken,
      userId: session.userId,
      servingId: params.servingId,
      foodId: params.foodId,
      measureId: params.measureId,
      quantity: baseGrams,
      day: params.date.day,
      month: params.date.month,
      year: params.date.year,
      hour: params.hour,
      minute: params.minute,
      second: params.second ?? 0,
      group: params.group,
      order: params.order,
      translationId: params.translationId ?? 0,
      shortVal: params.shortVal,
      flag1: params.flag1,
      flag2: params.flag2,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      servingType: this.context.servingType || addProfile.servingType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    await this.postGwtRpc(session, rpcBody, 'editServing');

    return {
      foodName: params.foodName,
      foodId: params.foodId,
      measureId: params.measureId,
      quantity: params.quantity,
      baseGrams,
      group: params.group,
      order: params.order,
    };
  }

  /**
   * Deletes an existing diary food serving via Cronometer's GWT-RPC `removeServing`.
   */
  public async removeFoodServing(servingId: string): Promise<void> {
    const session = await this.requireSessionContext();
    const rpcBody = buildRemoveServingPayload({
      authToken: session.authToken,
      userId: session.userId,
      servingId,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
    });

    await this.postGwtRpc(session, rpcBody, 'removeServing');
  }

  /**
   * Mints a short-lived authorization nonce via GWT-RPC `generateAuthorizationToken`
   * required by Cronometer's `/photoupload` diary-note endpoint.
   */
  public async generateAuthToken(expirySeconds = 500, scopeOrdinal = 5): Promise<string> {
    const session = await this.requireSessionContext();
    const rpcBody = buildGenerateAuthTokenPayload({
      authToken: session.authToken,
      userId: session.userId,
      expirySeconds,
      scopeOrdinal,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
    });

    const responseText = await this.postGwtRpc(session, rpcBody, 'generateAuthorizationToken');
    const nonce = parseGenerateAuthTokenResponse(responseText);
    if (!nonce) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer generateAuthorizationToken failed: ${preview || 'Unexpected RPC response'}`,
        session.rpcUrl
      );
    }
    return nonce;
  }

  /**
   * Adds (`noteId=0`) or edits (`noteId>0`) a diary note via Cronometer's
   * `POST /photoupload` multipart endpoint, returning the authoritative numeric
   * `noteId` and GWT base-64 `entryId` from Cronometer's JSON response.
   */
  public async saveDiaryNote(params: SaveDiaryNoteRequest): Promise<SaveDiaryNoteResult> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    let numericNoteId = 0;
    if (typeof params.noteId === 'number' && Number.isInteger(params.noteId) && params.noteId > 0) {
      numericNoteId = params.noteId;
    } else if (typeof params.noteId === 'string' && params.noteId.trim().length > 0) {
      const trimmedId = params.noteId.trim();
      numericNoteId = /^\d+$/.test(trimmedId)
        ? Number.parseInt(trimmedId, 10)
        : decodeGwtBase64Long(trimmedId);
    }

    const nonce = await this.generateAuthToken(500, 5);
    const fields = buildSaveNoteFormFields({
      nonce,
      noteId: numericNoteId,
      dayIso: toIsoDateKey(params.date),
      group: params.group,
      order: params.order,
      noteText: params.text,
      hour: params.hour,
      minute: params.minute,
      second: params.second,
      deleteExistingPhoto: params.deleteExistingPhoto ?? false,
    });

    const formData = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      formData.append(key, value);
    }
    // Cronometer expects an empty photofile part when saving text-only notes
    formData.append('photofile', new Blob([], { type: 'application/octet-stream' }), '');

    const uploadUrl = 'https://cronometer.com/photoupload';
    const response = await this.fetchWithTimeout(uploadUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      body: formData,
    });

    const responseText = await response.text();
    const parsed = response.ok ? parsePhotoUploadNoteResponse(responseText) : null;
    if (!parsed) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer saveDiaryNote failed (${response.status}): ${preview || 'Unexpected /photoupload response'}`,
        uploadUrl,
        response.status
      );
    }

    return {
      noteId: parsed.noteId,
      entryId: parsed.entryId,
      text: parsed.text || params.text.trim(),
      time: parsed.time,
      seconds: parsed.seconds,
      group: parsed.group,
      order: parsed.order,
    };
  }

  /**
   * Deletes an existing diary note via Cronometer's GWT-RPC `removeNote`.
   */
  public async removeDiaryNote(entryId: string): Promise<void> {
    const session = await this.requireSessionContext();
    const rpcBody = buildRemoveNotePayload({
      authToken: session.authToken,
      userId: session.userId,
      noteEntryId: entryId,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
    });

    await this.postGwtRpc(session, rpcBody, 'removeNote');
  }

  /**
   * Fetches and caches Cronometer's full exercise activity catalog via GWT-RPC
   * `getAllActivities(authToken)` (deduplicating concurrent calls).
   */
  public async fetchExerciseCatalog(): Promise<ExerciseCatalogData | null> {
    if (this.disposed) return null;
    if (this.exerciseCatalogCache) return this.exerciseCatalogCache;
    if (this.exerciseCatalogInFlight) return this.exerciseCatalogInFlight;

    const epoch = this.profileEpoch;
    let task: Promise<ExerciseCatalogData | null> | null = null;
    task = (async (): Promise<ExerciseCatalogData | null> => {
      try {
        const session = await this.resolveSessionContext(false);
        if (!session) return null;

        const rpcBody = buildGetAllActivitiesPayload({
          authToken: session.authToken,
          moduleBase: session.moduleBase,
          gwtStrongName: session.gwtStrongName,
        });
        const responseText = await this.postGwtRpcSoft(session, rpcBody, 'getAllActivities');
        if (!responseText) return null;

        const parsed = parseGetAllActivitiesResponse(responseText);
        if (parsed && !this.disposed && this.profileEpoch === epoch) {
          this.exerciseCatalogCache = parsed;
        }
        return parsed;
      } finally {
        if (this.exerciseCatalogInFlight === task) {
          this.exerciseCatalogInFlight = null;
        }
      }
    })();

    this.exerciseCatalogInFlight = task;
    return task;
  }

  /**
   * Fetches the user's recently logged exercises from
   * `GET https://cronometer.com/api/v3/user/{userId}/recent-exercises`.
   */
  public async fetchRecentExercises(): Promise<RecentExerciseItem[]> {
    if (this.disposed) return [];

    if (!this.context.userId) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    }

    const userId = this.context.userId;
    if (!userId) return [];

    const url = `https://cronometer.com/api/v3/user/${userId}/recent-exercises`;
    try {
      const response = await this.fetchWithTimeout(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'include',
        headers: { accept: 'application/json, */*' },
      });
      if (!response.ok) return [];
      const parsed = (await response.json()) as unknown;
      if (!Array.isArray(parsed)) return [];

      const items: RecentExerciseItem[] = [];
      for (const raw of parsed) {
        if (!raw || typeof raw !== 'object') continue;
        const rec = raw as Record<string, unknown>;
        const activityId = typeof rec.activityId === 'number' ? rec.activityId : 0;
        const name = typeof rec.name === 'string' ? rec.name.trim() : '';
        if (activityId <= 0 || !name) continue;
        const activitySpecId =
          typeof rec.activitySpecId === 'number' && Number.isInteger(rec.activitySpecId)
            ? rec.activitySpecId
            : 0;
        const minutes =
          typeof rec.minutes === 'number' && Number.isFinite(rec.minutes) && rec.minutes > 0
            ? rec.minutes
            : typeof rec.amount === 'number' && Number.isFinite(rec.amount) && rec.amount > 0
              ? rec.amount
              : 30;
        const weightLbs =
          typeof rec.weight === 'number' && Number.isFinite(rec.weight) && rec.weight > 0
            ? rec.weight
            : 0;
        const rawCalories =
          typeof rec.calories === 'number' && Number.isFinite(rec.calories)
            ? Math.abs(rec.calories)
            : 0;
        const packedOrder =
          typeof rec.order === 'number' && Number.isFinite(rec.order) ? rec.order : 0;
        const { group, order } = unpackGroupOrder(packedOrder);
        items.push({
          id: typeof rec.id === 'number' ? rec.id : 0,
          activityId,
          activitySpecId,
          name,
          minutes,
          weightLbs,
          burnedKcal: rawCalories,
          calorieOverride: Boolean(rec.calorieOverride),
          day: typeof rec.day === 'string' ? rec.day : '',
          time: typeof rec.time === 'string' ? rec.time : '',
          group,
          order,
        });
      }
      return items;
    } catch (err) {
      if (!this.isAbortError(err)) {
        console.warn('[CronometerDirectApiClient] fetchRecentExercises failed:', err);
      }
      return [];
    }
  }

  /**
   * Logs a new diary exercise via Cronometer's GWT-RPC `addExercise` and returns
   * the authoritative GWT base-64 `entryId` returned immediately in `//OK["<id>",...]`.
   */
  public async addExercise(params: AddExerciseRequest): Promise<AddExerciseResult> {
    const session = await this.requireSessionContext();
    const addProfile = this.profiles.addServing;

    const rpcBody = buildAddExercisePayload({
      authToken: session.authToken,
      userId: session.userId,
      activityId: params.activityId,
      activitySpecId: params.activitySpecId,
      calorieOverride: params.calorieOverride,
      calories: params.calories,
      day: params.date.day,
      month: params.date.month,
      year: params.date.year,
      minutes: params.minutes,
      name: params.name,
      group: params.group,
      order: params.order,
      weightLbs: params.weightLbs,
      hour: params.hour,
      minute: params.minute,
      second: params.second ?? 0,
      source: params.source ?? null,
      shortVal: params.shortVal ?? null,
      field7: params.field7 ?? 0,
      field8: params.field8 ?? 0,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      exerciseType: this.context.exerciseType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const responseText = await this.postGwtRpc(session, rpcBody, 'addExercise');
    const entryId = parseAddExerciseResponse(responseText);
    if (!entryId) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer addExercise failed: ${preview || 'Unexpected RPC response'}`,
        session.rpcUrl
      );
    }

    return {
      entryId,
      activityId: params.activityId,
      activitySpecId: params.activitySpecId,
      name: params.name.trim(),
      minutes: params.minutes,
      calories: -Math.abs(params.calories),
      calorieOverride: params.calorieOverride,
      weightLbs: params.weightLbs,
      group: params.group,
      order: params.order,
    };
  }

  /**
   * Updates an existing diary exercise via Cronometer's GWT-RPC `editExercise`.
   */
  public async editExercise(params: EditExerciseRequest): Promise<void> {
    const session = await this.requireSessionContext();
    const addProfile = this.profiles.addServing;

    const rpcBody = buildEditExercisePayload({
      authToken: session.authToken,
      userId: session.userId,
      entryId: params.entryId,
      activityId: params.activityId,
      activitySpecId: params.activitySpecId,
      calorieOverride: params.calorieOverride,
      calories: params.calories,
      day: params.date.day,
      month: params.date.month,
      year: params.date.year,
      minutes: params.minutes,
      name: params.name,
      group: params.group,
      order: params.order,
      weightLbs: params.weightLbs,
      hour: params.hour,
      minute: params.minute,
      second: params.second ?? 0,
      source: params.source ?? null,
      shortVal: params.shortVal ?? null,
      field7: params.field7 ?? 0,
      field8: params.field8 ?? 0,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      exerciseType: this.context.exerciseType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    await this.postGwtRpc(session, rpcBody, 'editExercise');
  }

  /**
   * Deletes an existing diary exercise via Cronometer's GWT-RPC `removeExercise`.
   */
  public async removeExercise(entryId: string): Promise<void> {
    const session = await this.requireSessionContext();
    const rpcBody = buildRemoveExercisePayload({
      authToken: session.authToken,
      userId: session.userId,
      exerciseEntryId: entryId,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
    });

    await this.postGwtRpc(session, rpcBody, 'removeExercise');
  }

  /**
   * Fetches and caches Cronometer's biometric metric forest via GWT-RPC
   * `getMetricForest(authToken, userId)` (deduplicating concurrent calls).
   */
  public async fetchBiometricCatalog(): Promise<BiometricCatalogData | null> {
    if (this.disposed) return null;
    if (this.biometricCatalogCache) return this.biometricCatalogCache;
    if (this.biometricCatalogInFlight) return this.biometricCatalogInFlight;

    const epoch = this.profileEpoch;
    let task: Promise<BiometricCatalogData | null> | null = null;
    task = (async (): Promise<BiometricCatalogData | null> => {
      try {
        const session = await this.resolveSessionContext(true);
        if (!session) return null;

        const rpcBody = buildGetMetricForestPayload({
          authToken: session.authToken,
          userId: session.userId,
          moduleBase: session.moduleBase,
          gwtStrongName: session.gwtStrongName,
        });
        const responseText = await this.postGwtRpcSoft(session, rpcBody, 'getMetricForest');
        if (!responseText) return null;

        const parsed = parseGetMetricForestResponse(responseText);
        if (parsed && !this.disposed && this.profileEpoch === epoch) {
          this.biometricCatalogCache = parsed;
        }
        return parsed;
      } finally {
        if (this.biometricCatalogInFlight === task) {
          this.biometricCatalogInFlight = null;
        }
      }
    })();

    this.biometricCatalogInFlight = task;
    return task;
  }

  /**
   * Fetches the user's recently logged biometrics via GWT-RPC
   * `getRecentBiometrics(authToken, userId)`.
   */
  public async fetchRecentBiometrics(): Promise<RecentBiometricEntry[]> {
    const session = await this.resolveSessionContext(true);
    if (!session) return [];

    const rpcBody = buildGetRecentBiometricsPayload({
      authToken: session.authToken,
      userId: session.userId,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
    });
    const responseText = await this.postGwtRpcSoft(session, rpcBody, 'getRecentBiometrics');
    return responseText ? parseGetRecentBiometricsResponse(responseText) : [];
  }

  /**
   * Logs a new diary biometric via Cronometer's GWT-RPC `addBiometric` and returns
   * the authoritative GWT base-64 `entryId` returned in `//OK["<id>",[],0,7]`.
   */
  public async addBiometric(params: AddBiometricRequest): Promise<AddBiometricResult> {
    const session = await this.requireSessionContext();
    const addProfile = this.profiles.addServing;

    const rpcBody = buildAddBiometricPayload({
      authToken: session.authToken,
      userId: session.userId,
      metricId: params.metricId,
      unitId: params.unitId,
      amount: params.amount,
      day: params.date.day,
      month: params.date.month,
      year: params.date.year,
      group: params.group,
      order: params.order,
      hour: params.hour,
      minute: params.minute,
      second: params.second ?? 0,
      meta: params.meta ?? null,
      externalId: params.externalId ?? null,
      source: params.source ?? null,
      shortVal: params.shortVal ?? null,
      extraIntObj: params.extraIntObj ?? null,
      field9: params.field9 ?? 0,
      field10: params.field10 ?? 0,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      biometricType: this.context.biometricType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const responseText = await this.postGwtRpc(session, rpcBody, 'addBiometric');
    const entryId = parseAddBiometricResponse(responseText);
    if (!entryId) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer addBiometric failed: ${preview || 'Unexpected RPC response'}`,
        session.rpcUrl
      );
    }

    return {
      entryId,
      metricId: params.metricId,
      unitId: params.unitId,
      amount: params.amount,
      group: params.group,
      order: params.order,
    };
  }

  /**
   * Updates an existing diary biometric via Cronometer's GWT-RPC `editBiometric`.
   */
  public async editBiometric(params: EditBiometricRequest): Promise<void> {
    const session = await this.requireSessionContext();
    const addProfile = this.profiles.addServing;

    const rpcBody = buildEditBiometricPayload({
      authToken: session.authToken,
      userId: session.userId,
      entryId: params.entryId,
      metricId: params.metricId,
      unitId: params.unitId,
      amount: params.amount,
      day: params.date.day,
      month: params.date.month,
      year: params.date.year,
      group: params.group,
      order: params.order,
      hour: params.hour,
      minute: params.minute,
      second: params.second ?? 0,
      meta: params.meta ?? null,
      externalId: params.externalId ?? null,
      source: params.source ?? null,
      shortVal: params.shortVal ?? null,
      extraIntObj: params.extraIntObj ?? null,
      field9: params.field9 ?? 0,
      field10: params.field10 ?? 0,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      biometricType: this.context.biometricType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    await this.postGwtRpc(session, rpcBody, 'editBiometric');
  }

  /**
   * Deletes an existing diary biometric via Cronometer's GWT-RPC `removeMeasurement`.
   */
  public async removeMeasurement(entryId: string): Promise<void> {
    const session = await this.requireSessionContext();
    const rpcBody = buildRemoveMeasurementPayload({
      authToken: session.authToken,
      userId: session.userId,
      biometricEntryId: entryId,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
    });

    await this.postGwtRpc(session, rpcBody, 'removeMeasurement');
  }

  /**
   * Atomically updates the meal group and order of any mix of Serving, Exercise,
   * Biometric, and Note entries via Cronometer's GWT-RPC `updateOrders` method.
   */
  public async updateDiaryOrders(
    date: CalendarDate,
    entries: readonly UpdateOrdersEntryInput[]
  ): Promise<void> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }
    if (entries.length === 0) return;

    const session = await this.requireSessionContext();
    const addProfile = this.profiles.addServing;

    const rpcBody = buildUpdateOrdersPayload({
      authToken: session.authToken,
      userId: session.userId,
      day: date.day,
      month: date.month,
      year: date.year,
      entries,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      servingType: this.context.servingType || addProfile.servingType,
      exerciseType: this.context.exerciseType,
      biometricType: this.context.biometricType,
      noteType: this.context.noteType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    await this.postGwtRpc(session, rpcBody, 'updateOrders');
  }

  /**
   * Fetches `/api/v3/food/{foodId}` and extracts a compact per-100 nutrient profile
   * for persistent IndexedDB caching. Returns null on non-OK responses so a single
   * missing/retired food never breaks the rest of the day's nutrient summary.
   */
  public async fetchFoodNutrientProfile(
    foodId: number
  ): Promise<CachedFoodNutrientProfile | null> {
    const bundle = await this.fetchFoodDetailBundle(foodId);
    return bundle?.nutrientProfile ?? null;
  }

  /**
   * Fetches Cronometer's GWT-RPC `getDayInfo` directly for `date` using the passively
   * captured session token and permutation, returning parsed servings, exercises, and notes.
   */
  public async fetchDayInfoEntries(date: CalendarDate): Promise<ParsedDayInfoResponse | null> {
    const session = await this.resolveSessionContext(true);
    if (!session) return null;

    const addProfile = this.profiles.addServing;
    const rpcBody = buildGetDayInfoPayload({
      authToken: session.authToken,
      userId: session.userId,
      day: date.day,
      month: date.month,
      year: date.year,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      dayType: this.context.dayType || addProfile.dayType,
    });

    const responseText = await this.postGwtRpcSoft(session, rpcBody, 'getDayInfo');
    return responseText ? parseGetDayInfoResponse(responseText) : null;
  }

  /**
   * Convenience wrapper returning only the parsed `DayServingRef[]` from `getDayInfo`.
   */
  public async fetchDayInfoServings(date: CalendarDate): Promise<DayServingRef[] | null> {
    const parsed = await this.fetchDayInfoEntries(date);
    return parsed ? parsed.servings : null;
  }

  /**
   * Marks a Cronometer diary day complete or incomplete via GWT-RPC `setDayComplete`,
   * returning the server-confirmed completion flag from the `DayInfo` response.
   */
  public async setDayComplete(date: CalendarDate, complete: boolean): Promise<boolean> {
    const session = await this.requireSessionContext(
      'Direct API session context not captured yet. Reload the Cronometer page once or open a day normally.'
    );
    const addProfile = this.profiles.addServing;

    const rpcBody = buildSetDayCompletePayload({
      authToken: session.authToken,
      userId: session.userId,
      day: date.day,
      month: date.month,
      year: date.year,
      complete,
      moduleBase: session.moduleBase,
      gwtStrongName: session.gwtStrongName,
      dayType: this.context.dayType || addProfile.dayType,
    });

    const responseText = await this.postGwtRpc(session, rpcBody, 'setDayComplete');
    const parsed = parseGetDayInfoResponse(responseText);
    return typeof parsed.isComplete === 'boolean' ? parsed.isComplete : complete;
  }

  private async fetchFoodSearchHits(
    userId: number,
    query: string,
    maxResults?: number
  ): Promise<FoodSearchHit[]> {
    const profile =
      typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults > 0
        ? {
            ...this.profiles.foodSearch,
            staticParams: {
              ...this.profiles.foodSearch.staticParams,
              maxResults: String(Math.trunc(maxResults)),
            },
          }
        : this.profiles.foodSearch;
    const searchUrl = buildFoodSearchUrl(profile, userId, query);

    const response = await this.fetchWithTimeout(searchUrl, {
      method: this.profiles.foodSearch.method || 'GET',
      mode: 'cors',
      credentials: 'include',
      headers: { accept: 'application/json, */*' },
    });

    if (!response.ok) {
      throw new NetworkError(
        `Food search failed with HTTP ${response.status}.`,
        searchUrl,
        response.status
      );
    }

    const parsed = (await response.json()) as unknown;
    if (!Array.isArray(parsed)) {
      throw new ValidationError('Unexpected food search response format.');
    }

    return parsed.filter(
      (item): item is FoodSearchHit =>
        Boolean(item && typeof item === 'object') &&
        typeof (item as FoodSearchHit).id === 'number' &&
        typeof (item as FoodSearchHit).name === 'string'
    );
  }

  private async findFoodHit(userId: number, query: string): Promise<FoodSearchHit | null> {
    const cacheKey = `${userId}:${query.toLowerCase()}`;
    const cached = this.getLruValue(this.searchCache, cacheKey);
    if (cached) return cached;

    const epoch = this.profileEpoch;
    const hits = await this.fetchFoodSearchHits(userId, query);
    const best = selectBestFoodSearchResult(hits, query);
    if (best && !this.disposed && this.profileEpoch === epoch) {
      this.setLruValue(this.searchCache, cacheKey, best, MAX_SEARCH_CACHE_ENTRIES);
    }
    return best;
  }

  private async resolveMeasureId(hit: FoodSearchHit, desiredUnit: string): Promise<number | null> {
    const details = await this.fetchFoodDetailBundle(hit.id);
    if (details && details.measures.length > 0) {
      return selectBestMeasureId(
        details.measures,
        desiredUnit,
        details.defaultMeasureId ?? hit.measureId
      );
    }
    return hit.measureId && hit.measureId > 0 ? hit.measureId : null;
  }

  /**
   * Detects the currently selected diary group from Cronometer's DOM when available,
   * using 0-based meal group indexing, and returns the next item order within that group.
   */
  private detectTargetGroupAndOrder(): { group: number; order: number } {
    const snapshots: DiaryRowGroupSnapshot[] = [];

    try {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>('div.diary-row, tr.diary-row, .crono-table tbody tr')
      );

      for (const row of rows) {
        const isGroupHeader =
          row.classList.contains('diary-group-header') ||
          row.classList.contains('diary-group-row') ||
          Boolean(row.querySelector('.diary-group-title, .group-header-name'));
        const isSelected =
          row.classList.contains('select') ||
          row.classList.contains('selected') ||
          row.classList.contains('diary-row-selected') ||
          row.getAttribute('aria-selected') === 'true';
        snapshots.push({ isGroupHeader, isSelected });
      }
    } catch {
      // Fall back cleanly if DOM layout differs
    }

    return resolveTargetGroupAndOrder(snapshots, this.context);
  }

  /**
   * Triggers a single Previous Day -> Next Day navigation bounce so Cronometer's
   * GWT client reloads the active diary and recalculates all nutrients without a full page reload.
   */
  public async triggerDateBounceRefresh(delayMs = 180): Promise<boolean> {
    if (this.disposed) return false;
    const nav = findCronometerDateNavButtons(document);
    if (!nav) return false;

    const readDateLabel = (): string =>
      document.querySelector<HTMLElement>(DATE_HEADER_LABEL_SELECTOR)?.textContent?.trim() ?? '';

    try {
      const initialLabel = readDateLabel();
      dispatchGwtMouseClick(nav.prevBtn);

      const deadline = Date.now() + Math.max(delayMs, 550);
      while (Date.now() < deadline) {
        if (this.disposed) return false;
        await new Promise((resolve) => window.setTimeout(resolve, 30));
        const currentLabel = readDateLabel();
        if (initialLabel && currentLabel && currentLabel !== initialLabel) {
          await new Promise((resolve) => window.setTimeout(resolve, 60));
          break;
        }
      }

      if (this.disposed) return false;
      const navAfter = findCronometerDateNavButtons(document);
      dispatchGwtMouseClick(navAfter?.nextBtn ?? nav.nextBtn);
      return true;
    } catch {
      return false;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.disposeAbortController.abort();
    window.removeEventListener('message', this.handleWindowMessage);
    this.searchCache.clear();
    this.foodDetailsCache.clear();
    this.foodDetailsInFlight.clear();
    this.exerciseCatalogCache = null;
    this.exerciseCatalogInFlight = null;
    this.biometricCatalogCache = null;
    this.biometricCatalogInFlight = null;
  }
}
