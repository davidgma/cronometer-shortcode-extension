// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP infrastructure client logging foods and recipes directly to
 * Cronometer's REST search/food endpoints and GWT-RPC updateDiary endpoint,
 * using passively captured session context and exposing explicit dispose().
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { NetworkError, ValidationError } from '../shared/errors.ts';
import {
  buildFoodDataUrl,
  buildFoodSearchUrl,
  createDefaultApiProfiles,
  CronometerApiProfiles,
} from './apiProfiles.ts';
import { CalendarDate } from './calendarPanel.ts';
import { getCronometerPageDateStr } from './diaryExporter.ts';
import {
  buildGetDayInfoPayload,
  buildUpdateDiaryPayload,
  CRONOMETER_MODULE_BASE,
  FoodMeasure,
  FoodSearchHit,
  parseYyyyMmDdParts,
  RpcSessionContext,
  selectBestFoodSearchResult,
  selectBestMeasureId,
} from './directRpcProtocol.ts';
import {
  DayServingRef,
  extractFoodNutrientProfile,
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

export interface CronometerDirectClientPort {
  hasSessionContext(): boolean;
  getContext(): RpcSessionContext;
  setApiProfiles(profiles: CronometerApiProfiles): void;
  getApiProfiles(): CronometerApiProfiles;
  logFoodItem(
    foodData: Pick<ShortcodeEntry, 'foodName' | 'unit'>,
    quantity: number,
    callbacks: DirectLogCallbacks,
    orderOffset?: number
  ): Promise<DirectLogResult>;
  fetchFoodNutrientProfile(foodId: number): Promise<CachedFoodNutrientProfile | null>;
  fetchDayInfoServings(date: CalendarDate): Promise<DayServingRef[] | null>;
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

/**
 * Locates Cronometer's Previous Day and Next Day navigation controls around the
 * diary date header so Direct mode can trigger a lightweight GWT soft-refresh.
 */
export function findCronometerDateNavButtons(
  doc: Document = document
): { prevBtn: HTMLElement; nextBtn: HTMLElement } | null {
  const explicitPrev = doc.querySelector<HTMLElement>(
    '.diary-date-nav button.diary-date-previous, button.diary-date-previous, .diary-date-previous, button[title*="Previous" i], button[aria-label*="Previous" i], .diary-date-prev, .date-prev, .prev-day'
  );
  const explicitNext = doc.querySelector<HTMLElement>(
    '.diary-date-nav button.diary-date-next, button.diary-date-next, .diary-date-next, button[title*="Next" i], button[aria-label*="Next" i], .diary-date-next, .date-next, .next-day'
  );
  if (explicitPrev && explicitNext) {
    return { prevBtn: explicitPrev, nextBtn: explicitNext };
  }

  const dateEl = doc.querySelector<HTMLElement>(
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

interface CachedFoodDetails {
  defaultMeasureId?: number;
  measures: FoodMeasure[];
}

export class CronometerDirectApiClient implements CronometerDirectClientPort {
  private context: RpcSessionContext = {};
  private profiles: CronometerApiProfiles = createDefaultApiProfiles();
  private readonly searchCache = new Map<string, FoodSearchHit>();
  private readonly foodDetailsCache = new Map<number, CachedFoodDetails>();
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
  }

  public getApiProfiles(): CronometerApiProfiles {
    return this.profiles;
  }

  public hasSessionContext(): boolean {
    const permutation = this.context.gwtPermutation || this.profiles.addServing.gwtPermutation;
    return Boolean(this.context.userId && this.context.authToken && permutation);
  }

  public async logFoodItem(
    foodData: Pick<ShortcodeEntry, 'foodName' | 'unit'>,
    quantity: number,
    callbacks: DirectLogCallbacks,
    orderOffset = 0
  ): Promise<DirectLogResult> {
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

    callbacks.onStep(`Direct search: '${query}'...`);
    const hit = await this.findFoodHit(userId, query);
    if (!hit) {
      throw new ValidationError(`No Cronometer food or recipe matched '${query}'.`, 'foodName');
    }

    callbacks.onStep(`Resolving unit '${foodData.unit}' for ${hit.name}...`);
    const measureId = await this.resolveMeasureId(hit, foodData.unit);
    if (!measureId) {
      throw new ValidationError(`Could not resolve unit '${foodData.unit}' for '${hit.name}'.`, 'unit');
    }

    const { day, month, year } = parseYyyyMmDdParts(getCronometerPageDateStr());
    const now = new Date();
    const { group, order } = this.detectTargetGroupAndOrder();
    void orderOffset;

    const addProfile = this.profiles.addServing;
    const rpcUrl = addProfile.rpcUrl || 'https://cronometer.com/cronometer/app';
    const moduleBase = this.context.moduleBase || addProfile.moduleBase || CRONOMETER_MODULE_BASE;

    const rpcBody = buildUpdateDiaryPayload({
      authToken,
      userId,
      foodId: hit.id,
      measureId,
      quantity,
      day,
      month,
      year,
      hour: now.getHours(),
      minute: now.getMinutes(),
      second: 0,
      group,
      order,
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
   * Fetches `/api/v3/food/{foodId}` and extracts a compact per-100 nutrient profile
   * for persistent IndexedDB caching. Returns null on non-OK responses so a single
   * missing/retired food never breaks the rest of the day's nutrient summary.
   */
  public async fetchFoodNutrientProfile(
    foodId: number
  ): Promise<CachedFoodNutrientProfile | null> {
    if (this.disposed || !Number.isInteger(foodId) || foodId <= 0) return null;

    const url = buildFoodDataUrl(this.profiles.foodData, foodId);
    try {
      const response = await fetch(url, {
        method: this.profiles.foodData.method || 'GET',
        mode: 'cors',
        credentials: 'include',
        headers: { accept: 'application/json, */*' },
      });
      if (!response.ok) return null;
      const parsed: unknown = await response.json();
      return extractFoodNutrientProfile(parsed);
    } catch {
      return null;
    }
  }

  /**
   * Fetches Cronometer's GWT-RPC `getDayInfo` directly for `date` using the passively
   * captured session token and permutation, returning parsed `DayServingRef[]` or null.
   */
  public async fetchDayInfoServings(date: CalendarDate): Promise<DayServingRef[] | null> {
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

      const parsed = parseGetDayInfoResponse(responseText);
      return parsed.servings;
    } catch {
      return null;
    }
  }

  private async findFoodHit(userId: number, query: string): Promise<FoodSearchHit | null> {
    const cacheKey = `${userId}:${query.toLowerCase()}`;
    const cached = this.searchCache.get(cacheKey);
    if (cached) return cached;

    const searchUrl = buildFoodSearchUrl(this.profiles.foodSearch, userId, query);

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

    const hits: FoodSearchHit[] = parsed
      .filter(
        (item): item is FoodSearchHit =>
          Boolean(item && typeof item === 'object') &&
          typeof (item as FoodSearchHit).id === 'number' &&
          typeof (item as FoodSearchHit).name === 'string'
      );

    const best = selectBestFoodSearchResult(hits, query);
    if (best) {
      this.searchCache.set(cacheKey, best);
    }
    return best;
  }

  private async resolveMeasureId(hit: FoodSearchHit, desiredUnit: string): Promise<number | null> {
    const details = await this.fetchFoodDetails(hit.id);
    if (details && details.measures.length > 0) {
      return selectBestMeasureId(
        details.measures,
        desiredUnit,
        details.defaultMeasureId ?? hit.measureId
      );
    }
    return hit.measureId && hit.measureId > 0 ? hit.measureId : null;
  }

  private async fetchFoodDetails(foodId: number): Promise<CachedFoodDetails | null> {
    const cached = this.foodDetailsCache.get(foodId);
    if (cached) return cached;

    const url = buildFoodDataUrl(this.profiles.foodData, foodId);
    const response = await fetch(url, {
      method: this.profiles.foodData.method || 'GET',
      mode: 'cors',
      credentials: 'include',
      headers: { accept: 'application/json, */*' },
    });

    if (!response.ok) {
      // Custom recipes or cached entries may occasionally omit /api/v3/food/{id}; fall back to search measureId
      return null;
    }

    const parsed = (await response.json()) as {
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

    const details: CachedFoodDetails = {
      defaultMeasureId:
        typeof parsed.defaultMeasureId === 'number' ? parsed.defaultMeasureId : undefined,
      measures,
    };
    this.foodDetailsCache.set(foodId, details);
    return details;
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
          row.classList.contains('select') || row.classList.contains('selected');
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
  }
}
