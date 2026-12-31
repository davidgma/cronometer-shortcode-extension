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

export interface DirectLogResult {
  foodName: string;
  foodId: number;
  measureId: number;
  quantity: number;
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
    orderOffset?: number,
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
 * corresponding to `amount` units (defaulting to 1 when omitted).
 */
export function getMeasureGramsPerUnit(measure: FoodMeasure | null | undefined): number {
  if (!measure) return 1;
  const weight = typeof measure.value === 'number' && Number.isFinite(measure.value) && measure.value > 0
    ? measure.value
    : 0;
  if (weight <= 0) return 1;
  const divisor =
    typeof measure.amount === 'number' && Number.isFinite(measure.amount) && measure.amount > 0
      ? measure.amount
      : 1;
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
 * Builds selectable 0-based Cronometer meal group options (with next item order)
 * from live DOM group headers, Day View snapshot groups/meals, cached account
 * fallback groups, and `getDayInfo` servings.
 */
export function buildDayMealGroupOptions(
  snapshot: DayDiarySnapshot | null,
  servings: readonly DayServingRef[],
  domGroupNames: readonly string[] = [],
  fallbackGroupNames: readonly string[] = []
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
    let baseOffset = 0;

    if (!firstIsUncategorized) {
      if (hasUnheadedFood) {
        baseOffset = 1;
        labelByIndex.set(0, 'Uncategorized');
      } else if (servings.length > 0) {
        const servingGroups = Array.from(new Set(servings.map((s) => s.group))).sort(
          (a, b) => a - b
        );
        const minServingGroup = servingGroups[0];
        const populatedMeals = new Set(
          (snapshot?.foods ?? [])
            .filter((item) => (item.kind ?? 'food') === 'food' && item.meal.trim())
            .map((item) => item.meal.trim().toLowerCase())
        );
        const firstPopulatedPos = orderedGroupNames.findIndex((name) =>
          populatedMeals.has(name.toLowerCase())
        );
        if (firstPopulatedPos >= 0 && minServingGroup === firstPopulatedPos + 1) {
          baseOffset = 1;
        }
      }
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

export class CronometerDirectApiClient implements CronometerDirectClientPort {
  private context: RpcSessionContext = {};
  private profiles: CronometerApiProfiles = createDefaultApiProfiles();
  private readonly searchCache = new Map<string, FoodSearchHit>();
  private readonly foodDetailsCache = new Map<number, FoodDetailBundle>();
  private exerciseCatalogCache: ExerciseCatalogData | null = null;
  private biometricCatalogCache: BiometricCatalogData | null = null;
  private readonly handleWindowMessage: (event: MessageEvent) => void;
  private disposed = false;

  constructor() {
    this.handleWindowMessage = (event: MessageEvent) => {
      if (this.disposed) return;
      if (event.source !== window || event.origin !== window.location.origin) return;
      const payload = event.data as {
        source?: string;
        type?: string;
        context?: RpcSessionContext;
      } | null;
      if (
        payload?.source === SNIFFER_SOURCE &&
        payload.type === 'rpc-context' &&
        payload.context &&
        typeof payload.context === 'object'
      ) {
        this.context = { ...this.context, ...payload.context };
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

  public getContext(): RpcSessionContext {
    return { ...this.context };
  }

  public setApiProfiles(profiles: CronometerApiProfiles): void {
    this.profiles = profiles;
    this.searchCache.clear();
    this.foodDetailsCache.clear();
    this.exerciseCatalogCache = null;
    this.biometricCatalogCache = null;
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
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const query = foodData.foodName.trim();
    if (!query) {
      throw new ValidationError('Food name query cannot be empty.', 'foodName');
    }

    callbacks?.onStep(`Direct search: '${query}'...`);
    const hit = await this.findFoodHit(userId, query);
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
    orderOffset = 0,
    targetOverride?: { date: CalendarDate; group: number; order: number }
  ): Promise<DirectLogResult> {
    const resolved = await this.resolveShortcodeFoodSelection(foodData, callbacks);
    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const { hit, measure, measureId, translationId } = resolved;
    const { day, month, year } = targetOverride
      ? targetOverride.date
      : parseYyyyMmDdParts(getCronometerPageDateStr());
    const now = new Date();
    const detected = targetOverride
      ? { group: targetOverride.group, order: targetOverride.order }
      : this.detectTargetGroupAndOrder();
    const { group, order } = detected;
    void orderOffset;

    const baseGrams = computeFoodServingGrams(measure, quantity);
    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildUpdateDiaryPayload({
      authToken,
      userId,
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
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      addEntryChangeType: this.context.addEntryChangeType || addProfile.addEntryChangeType,
      servingType: this.context.servingType || addProfile.servingType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
    });

    callbacks.onStep(`Sending Direct updateDiary (${quantity} ${foodData.unit})...`);
    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer updateDiary failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }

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
      await new Promise((resolve) => window.setTimeout(resolve, 60));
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
   * and extracted per-100 nutrient profile (cached in memory for repeat views).
   */
  public async fetchFoodDetailBundle(foodId: number): Promise<FoodDetailBundle | null> {
    if (this.disposed || !Number.isInteger(foodId) || foodId <= 0) return null;
    const cached = this.foodDetailsCache.get(foodId);
    if (cached) return cached;

    const url = buildFoodDataUrl(this.profiles.foodData, foodId);
    try {
      const response = await fetch(url, {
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
      this.foodDetailsCache.set(foodId, bundle);
      return bundle;
    } catch {
      return null;
    }
  }

  /**
   * Logs a specific food serving directly to `params.date` via Cronometer's
   * GWT-RPC `updateDiary` (`AddEntryChange`), converting measure quantities into
   * Cronometer's normalized base grams (`Serving.grams`).
   */
  public async addFoodServing(params: AddFoodServingRequest): Promise<DirectLogResult> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
      throw new ValidationError('Quantity must be a positive number.', 'quantity');
    }

    const baseGrams = computeFoodServingGrams(params.measure, params.quantity);
    if (!Number.isFinite(baseGrams) || baseGrams <= 0) {
      throw new ValidationError('Calculated serving amount must be positive.', 'quantity');
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildUpdateDiaryPayload({
      authToken,
      userId,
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
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      addEntryChangeType: this.context.addEntryChangeType || addProfile.addEntryChangeType,
      servingType: this.context.servingType || addProfile.servingType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer updateDiary failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }

    this.context = {
      ...this.context,
      lastGroup: params.group,
      lastOrder: params.order,
    };

    return {
      foodName: params.foodName,
      foodId: params.foodId,
      measureId: params.measureId,
      quantity: baseGrams,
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
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
      throw new ValidationError('Quantity must be a positive number.', 'quantity');
    }

    const baseGrams = computeFoodServingGrams(params.measure, params.quantity);
    if (!Number.isFinite(baseGrams) || baseGrams <= 0) {
      throw new ValidationError('Calculated serving amount must be positive.', 'quantity');
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildEditServingPayload({
      authToken,
      userId,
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
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      servingType: this.context.servingType || addProfile.servingType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer editServing failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }

    return {
      foodName: params.foodName,
      foodId: params.foodId,
      measureId: params.measureId,
      quantity: baseGrams,
      group: params.group,
      order: params.order,
    };
  }

  /**
   * Deletes an existing diary food serving via Cronometer's GWT-RPC `removeServing`.
   */
  public async removeFoodServing(servingId: string): Promise<void> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildRemoveServingPayload({
      authToken,
      userId,
      servingId,
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer removeServing failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }
  }

  /**
   * Mints a short-lived authorization nonce via GWT-RPC `generateAuthorizationToken`
   * required by Cronometer's `/photoupload` diary-note endpoint.
   */
  public async generateAuthToken(expirySeconds = 500, scopeOrdinal = 5): Promise<string> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildGenerateAuthTokenPayload({
      authToken,
      userId,
      expirySeconds,
      scopeOrdinal,
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    const nonce = response.ok ? parseGenerateAuthTokenResponse(responseText) : null;
    if (!nonce) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer generateAuthorizationToken failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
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
    const response = await fetch(uploadUrl, {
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
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildRemoveNotePayload({
      authToken,
      userId,
      noteEntryId: entryId,
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer removeNote failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }
  }

  /**
   * Fetches and caches Cronometer's full exercise activity catalog via GWT-RPC
   * `getAllActivities(authToken)` (groups, 211 activities, keywords, and MET specs).
   */
  public async fetchExerciseCatalog(): Promise<ExerciseCatalogData | null> {
    if (this.disposed) return null;
    if (this.exerciseCatalogCache) return this.exerciseCatalogCache;

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!authToken || !gwtPermutation) return null;

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    try {
      const rpcBody = buildGetAllActivitiesPayload({
        authToken,
        moduleBase,
        gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      });

      const response = await fetch(rpcUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'include',
        headers: {
          accept: '*/*',
          'content-type': 'text/x-gwt-rpc; charset=UTF-8',
          'x-gwt-module-base': moduleBase,
          'x-gwt-permutation': gwtPermutation,
        },
        body: rpcBody,
      });

      if (!response.ok) return null;
      const responseText = await response.text();
      if (!responseText.startsWith('//OK')) return null;

      const parsed = parseGetAllActivitiesResponse(responseText);
      if (parsed) {
        this.exerciseCatalogCache = parsed;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Fetches the user's recently logged exercises from
   * `GET https://cronometer.com/api/v3/user/{userId}/recent-exercises`.
   */
  public async fetchRecentExercises(): Promise<RecentExerciseItem[]> {
    if (this.disposed) return [];

    if (!this.context.userId) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const userId = this.context.userId;
    if (!userId) return [];

    const url = `https://cronometer.com/api/v3/user/${userId}/recent-exercises`;
    try {
      const response = await fetch(url, {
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
    } catch {
      return [];
    }
  }

  /**
   * Logs a new diary exercise via Cronometer's GWT-RPC `addExercise` and returns
   * the authoritative GWT base-64 `entryId` returned immediately in `//OK["<id>",...]`.
   */
  public async addExercise(params: AddExerciseRequest): Promise<AddExerciseResult> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildAddExercisePayload({
      authToken,
      userId,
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
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      exerciseType: this.context.exerciseType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    const entryId = response.ok ? parseAddExerciseResponse(responseText) : null;
    if (!entryId) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer addExercise failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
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
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildEditExercisePayload({
      authToken,
      userId,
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
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      exerciseType: this.context.exerciseType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer editExercise failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }
  }

  /**
   * Deletes an existing diary exercise via Cronometer's GWT-RPC `removeExercise`.
   */
  public async removeExercise(entryId: string): Promise<void> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildRemoveExercisePayload({
      authToken,
      userId,
      exerciseEntryId: entryId,
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer removeExercise failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }
  }

  /**
   * Fetches and caches Cronometer's biometric metric forest via GWT-RPC
   * `getMetricForest(authToken, userId)` (categories, metrics, and measurement units).
   */
  public async fetchBiometricCatalog(): Promise<BiometricCatalogData | null> {
    if (this.disposed) return null;
    if (this.biometricCatalogCache) return this.biometricCatalogCache;

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) return null;

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    try {
      const rpcBody = buildGetMetricForestPayload({
        authToken,
        userId,
        moduleBase,
        gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      });

      const response = await fetch(rpcUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'include',
        headers: {
          accept: '*/*',
          'content-type': 'text/x-gwt-rpc; charset=UTF-8',
          'x-gwt-module-base': moduleBase,
          'x-gwt-permutation': gwtPermutation,
        },
        body: rpcBody,
      });

      if (!response.ok) return null;
      const responseText = await response.text();
      if (!responseText.startsWith('//OK')) return null;

      const parsed = parseGetMetricForestResponse(responseText);
      if (parsed) {
        this.biometricCatalogCache = parsed;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Fetches the user's recently logged biometrics via GWT-RPC
   * `getRecentBiometrics(authToken, userId)`.
   */
  public async fetchRecentBiometrics(): Promise<RecentBiometricEntry[]> {
    if (this.disposed) return [];

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) return [];

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    try {
      const rpcBody = buildGetRecentBiometricsPayload({
        authToken,
        userId,
        moduleBase,
        gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      });

      const response = await fetch(rpcUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'include',
        headers: {
          accept: '*/*',
          'content-type': 'text/x-gwt-rpc; charset=UTF-8',
          'x-gwt-module-base': moduleBase,
          'x-gwt-permutation': gwtPermutation,
        },
        body: rpcBody,
      });

      if (!response.ok) return [];
      const responseText = await response.text();
      if (!responseText.startsWith('//OK')) return [];

      return parseGetRecentBiometricsResponse(responseText);
    } catch {
      return [];
    }
  }

  /**
   * Logs a new diary biometric via Cronometer's GWT-RPC `addBiometric` and returns
   * the authoritative GWT base-64 `entryId` returned in `//OK["<id>",[],0,7]`.
   */
  public async addBiometric(params: AddBiometricRequest): Promise<AddBiometricResult> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildAddBiometricPayload({
      authToken,
      userId,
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
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      biometricType: this.context.biometricType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    const entryId = response.ok ? parseAddBiometricResponse(responseText) : null;
    if (!entryId) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer addBiometric failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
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
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildEditBiometricPayload({
      authToken,
      userId,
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
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      biometricType: this.context.biometricType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer editBiometric failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }
  }

  /**
   * Deletes an existing diary biometric via Cronometer's GWT-RPC `removeMeasurement`.
   */
  public async removeMeasurement(entryId: string): Promise<void> {
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildRemoveMeasurementPayload({
      authToken,
      userId,
      biometricEntryId: entryId,
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer removeMeasurement failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }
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

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or log one item normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildUpdateOrdersPayload({
      authToken,
      userId,
      day: date.day,
      month: date.month,
      year: date.year,
      entries,
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      servingType: this.context.servingType || addProfile.servingType,
      exerciseType: this.context.exerciseType,
      biometricType: this.context.biometricType,
      noteType: this.context.noteType,
      dayType: this.context.dayType || addProfile.dayType,
      timeType: this.context.timeType || addProfile.timeType,
      shortType: this.context.shortType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      const preview = responseText.slice(0, 140).replace(/\s+/g, ' ');
      throw new NetworkError(
        `Cronometer updateOrders failed (${response.status}): ${preview || 'Unexpected RPC response'}`,
        rpcUrl,
        response.status
      );
    }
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
    if (this.disposed) return null;

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      return null;
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    try {
      const rpcBody = buildGetDayInfoPayload({
        authToken,
        userId,
        day: date.day,
        month: date.month,
        year: date.year,
        moduleBase,
        gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
        dayType: this.context.dayType || addProfile.dayType,
      });

      const response = await fetch(rpcUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'include',
        headers: {
          accept: '*/*',
          'content-type': 'text/x-gwt-rpc; charset=UTF-8',
          'x-gwt-module-base': moduleBase,
          'x-gwt-permutation': gwtPermutation,
        },
        body: rpcBody,
      });

      if (!response.ok) return null;
      const responseText = await response.text();
      if (!responseText.startsWith('//OK')) return null;

      return parseGetDayInfoResponse(responseText);
    } catch {
      return null;
    }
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
    if (this.disposed) {
      throw new ValidationError('Direct API client has been disposed.');
    }

    if (!this.hasSessionContext()) {
      this.requestContextFromSniffer();
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }

    const { userId, authToken } = this.context;
    const gwtPermutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    if (!userId || !authToken || !gwtPermutation) {
      throw new ValidationError(
        'Direct API session context not captured yet. Reload the Cronometer page once or open a day normally.'
      );
    }

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildSetDayCompletePayload({
      authToken,
      userId,
      day: date.day,
      month: date.month,
      year: date.year,
      complete,
      moduleBase,
      gwtStrongName: this.context.gwtStrongName || addProfile.gwtStrongName,
      dayType: this.context.dayType || addProfile.dayType,
    });

    const response = await fetch(rpcUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'include',
      headers: {
        accept: '*/*',
        'content-type': 'text/x-gwt-rpc; charset=UTF-8',
        'x-gwt-module-base': moduleBase,
        'x-gwt-permutation': gwtPermutation,
      },
      body: rpcBody,
    });

    const responseText = await response.text();
    if (!response.ok || !responseText.startsWith('//OK')) {
      throw new ValidationError(
        `Cronometer rejected setDayComplete (${response.status}): ${responseText.slice(0, 180)}`
      );
    }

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

    const response = await fetch(searchUrl, {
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
    const cached = this.searchCache.get(cacheKey);
    if (cached) return cached;

    const hits = await this.fetchFoodSearchHits(userId, query);
    const best = selectBestFoodSearchResult(hits, query);
    if (best) {
      this.searchCache.set(cacheKey, best);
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
      document.querySelector<HTMLElement>('.diary-date-btn')?.textContent?.trim() ?? '';

    try {
      const initialLabel = readDateLabel();
      nav.prevBtn.click();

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
      (navAfter?.nextBtn ?? nav.nextBtn).click();
      return true;
    } catch {
      return false;
    }
  }

  public dispose(): void {
    this.disposed = true;
    window.removeEventListener('message', this.handleWindowMessage);
    this.searchCache.clear();
    this.foodDetailsCache.clear();
    this.exerciseCatalogCache = null;
    this.biometricCatalogCache = null;
  }
}
