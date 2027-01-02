// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Coordinates multi-day Trends tabs inside the Workbench, orchestrating
 * IndexedDB historical day caching, bounded-concurrency `getDayInfo` and food profile
 * loading, progress/cancellation handling, and live recomputation on preference changes.
 * Docs:
 * - MDN Promise: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise
 * - IndexedDB API: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
 */

import {
  CachedDayEntriesRecord,
  DayEntriesCachePort,
  isDayCacheEligible,
} from '../../infrastructure/dayEntriesCache.ts';
import {
  CachedFoodNutrientProfile,
  FoodNutrientCachePort,
} from '../../infrastructure/foodNutrientCache.ts';
import { CalendarDate, fromLocalJsDate, toIsoDateKey } from '../calendarPanel.ts';
import { CronometerDirectClientPort } from '../directApiClient.ts';
import { ParsedDayInfoResponse } from '../nutrientEngine.ts';
import { BiometricCatalogData } from '../rpc/biometricRpc.ts';
import {
  buildPresetDateRange,
  computeRangeTrendsSummary,
  enumerateDateRange,
  RangeTrendsComputation,
  TRENDS_MAX_RANGE_DAYS,
  TrendsPresetId,
} from '../trendsEngine.ts';
import { TrendsLoadingProgress, TrendsViewPort } from '../trendsView.ts';
import {
  DayViewNutrientPreferences,
  MainTabId,
  NutrientGroupId,
  ThemeMode,
  ToastTone,
  TrendsMainTabId,
  ViewMode,
} from '../types.ts';
import {
  getWorkbenchLeftOffset,
  getWorkbenchRightOffset,
  parseTrendsMainTabId,
  toTrendsMainTabId,
} from '../workbenchShell.ts';

const DAY_FETCH_CONCURRENCY = 4;
const FOOD_PROFILE_FETCH_CONCURRENCY = 6;

interface TrendsTabState {
  tabId: TrendsMainTabId;
  start: CalendarDate;
  end: CalendarDate;
  dates: CalendarDate[];
  includeEmptyDays: boolean;
  loading: boolean;
  loadSeq: number;
  progress: TrendsLoadingProgress | null;
  cachedDayHits: number;
  liveDayFetches: number;
  error: string | null;
  entriesByIso: Map<string, ParsedDayInfoResponse>;
  profilesById: Map<number, CachedFoodNutrientProfile>;
  computation: RangeTrendsComputation | null;
}

export interface TrendsCoordinatorDeps {
  directClient: CronometerDirectClientPort;
  dayEntriesCache: DayEntriesCachePort;
  foodNutrientCache: FoodNutrientCachePort;
  trendsView: TrendsViewPort;
}

export interface TrendsCoordinatorHost {
  getLayoutSnapshot(): {
    viewMode: ViewMode;
    theme: ThemeMode;
    activeMainTab: MainTabId | null;
    workbenchSideOpen: boolean;
    workbenchSideWidth: number;
    workbenchRightOpen?: boolean;
    workbenchRightWidth?: number;
  };
  getNutrientPrefs(): DayViewNutrientPreferences;
  getNutrientGroupOrder(): NutrientGroupId[];
  getEffectiveCalorieTargetKcal(): number | null;
  getBiometricCatalog(): BiometricCatalogData | null;
  ensureBiometricCatalogLoaded(): Promise<BiometricCatalogData | null>;
  openTrendsMainTab(tabId: TrendsMainTabId): void;
  onRefreshNutrientCacheCount(): void;
  onDayCompleteObserved?(isoDate: string, isComplete: boolean): void;
  showToast(message: string, tone?: ToastTone, duration?: number): void;
}

const TRENDS_PROGRESS_RENDER_THROTTLE_MS = 100;

export class TrendsCoordinator {
  private readonly deps: TrendsCoordinatorDeps;
  private readonly host: TrendsCoordinatorHost;
  private readonly tabs = new Map<TrendsMainTabId, TrendsTabState>();
  private progressRenderTimer: number | null = null;
  private lastProgressRenderAt = 0;

  constructor(deps: TrendsCoordinatorDeps, host: TrendsCoordinatorHost) {
    this.deps = deps;
    this.host = host;
  }

  private clearPendingProgressRender(): void {
    if (this.progressRenderTimer !== null) {
      globalThis.clearTimeout(this.progressRenderTimer);
      this.progressRenderTimer = null;
    }
  }

  /** Throttles high-frequency loading-progress re-renders to ~10 Hz while keeping immediate flushes on transitions. */
  private scheduleProgressRender(): void {
    const now = Date.now();
    const elapsed = now - this.lastProgressRenderAt;
    if (elapsed >= TRENDS_PROGRESS_RENDER_THROTTLE_MS) {
      this.clearPendingProgressRender();
      this.lastProgressRenderAt = now;
      this.renderActiveTrendsView();
      return;
    }
    if (this.progressRenderTimer !== null) return;
    this.progressRenderTimer = globalThis.setTimeout(() => {
      this.progressRenderTimer = null;
      this.lastProgressRenderAt = Date.now();
      this.renderActiveTrendsView();
    }, TRENDS_PROGRESS_RENDER_THROTTLE_MS - elapsed) as unknown as number;
  }

  public async openTrendsRange(rawStart: CalendarDate, rawEnd: CalendarDate): Promise<void> {
    const enumerated = enumerateDateRange(rawStart, rawEnd, TRENDS_MAX_RANGE_DAYS);
    if (enumerated.wasClamped) {
      this.host.showToast(
        `Range capped to ${TRENDS_MAX_RANGE_DAYS} days (${enumerated.requestedDayCount} days requested).`,
        'info',
        3800
      );
    }

    const tabId = toTrendsMainTabId(enumerated.start, enumerated.end);
    const existing = this.tabs.get(tabId);
    if (!existing) {
      this.tabs.set(tabId, this.createInitialTabState(tabId, enumerated.start, enumerated.end, enumerated.dates));
    }

    this.host.openTrendsMainTab(tabId);

    const state = this.tabs.get(tabId);
    if (state && !state.loading && state.computation === null) {
      await this.loadTrendsTab(tabId, { forceRefresh: false });
    } else {
      this.renderActiveTrendsView();
    }
  }

  public async openTrendsPreset(preset: TrendsPresetId): Promise<void> {
    const { start, end } = buildPresetDateRange(preset);
    await this.openTrendsRange(start, end);
  }

  public ensureTabLoaded(tabId: TrendsMainTabId): void {
    let state = this.tabs.get(tabId);
    if (!state) {
      const parsed = parseTrendsMainTabId(tabId);
      if (!parsed) return;
      const enumerated = enumerateDateRange(parsed.start, parsed.end, TRENDS_MAX_RANGE_DAYS);
      state = this.createInitialTabState(tabId, enumerated.start, enumerated.end, enumerated.dates);
      this.tabs.set(tabId, state);
    }
    if (!state.loading && state.computation === null) {
      void this.loadTrendsTab(tabId, { forceRefresh: false });
    } else {
      this.renderActiveTrendsView();
    }
  }

  public async loadTrendsTab(
    tabId: TrendsMainTabId,
    options: { forceRefresh?: boolean } = {}
  ): Promise<void> {
    let state = this.tabs.get(tabId);
    if (!state) {
      const parsed = parseTrendsMainTabId(tabId);
      if (!parsed) return;
      const enumerated = enumerateDateRange(parsed.start, parsed.end, TRENDS_MAX_RANGE_DAYS);
      state = this.createInitialTabState(tabId, enumerated.start, enumerated.end, enumerated.dates);
      this.tabs.set(tabId, state);
    }

    const seq = ++state.loadSeq;
    const forceRefresh = Boolean(options.forceRefresh);
    const today = fromLocalJsDate(new Date());

    state.loading = true;
    state.error = null;
    state.cachedDayHits = 0;
    state.liveDayFetches = 0;
    state.progress = {
      phase: 'days',
      completed: 0,
      total: state.dates.length,
      cachedHits: 0,
    };
    this.renderActiveTrendsView();

    try {
      const isoDates = state.dates.map((d) => toIsoDateKey(d));
      const eligibleCacheDates = forceRefresh
        ? []
        : isoDates.filter((iso) => isDayCacheEligible(iso, today));

      const cachedMap =
        eligibleCacheDates.length > 0
          ? await this.deps.dayEntriesCache.getMany(eligibleCacheDates)
          : new Map<string, CachedDayEntriesRecord>();

      if (seq !== state.loadSeq) return;

      const entriesByIso = new Map<string, ParsedDayInfoResponse>();
      const datesToFetch: CalendarDate[] = [];

      for (const date of state.dates) {
        const iso = toIsoDateKey(date);
        const cached = cachedMap.get(iso);
        if (cached) {
          entriesByIso.set(iso, cached.entries);
          state.cachedDayHits += 1;
          if (typeof cached.entries.isComplete === 'boolean') {
            this.host.onDayCompleteObserved?.(iso, cached.entries.isComplete);
          }
        } else {
          datesToFetch.push(date);
        }
      }

      let completedDays = state.cachedDayHits;
      state.progress = {
        phase: 'days',
        completed: completedDays,
        total: state.dates.length,
        cachedHits: state.cachedDayHits,
      };
      this.renderActiveTrendsView();

      const newlyCacheableRecords: CachedDayEntriesRecord[] = [];
      let failedDayCount = 0;

      if (datesToFetch.length > 0) {
        let cursor = 0;
        const workerCount = Math.min(DAY_FETCH_CONCURRENCY, datesToFetch.length);

        const worker = async (): Promise<void> => {
          while (cursor < datesToFetch.length && seq === state!.loadSeq) {
            const idx = cursor++;
            const targetDate = datesToFetch[idx];
            const iso = toIsoDateKey(targetDate);
            try {
              const parsed = await this.deps.directClient.fetchDayInfoEntries(targetDate);
              if (seq !== state!.loadSeq) return;
              const resolved: ParsedDayInfoResponse = parsed ?? {
                date: targetDate,
                servings: [],
                exercises: [],
                biometrics: [],
                notes: [],
              };
              entriesByIso.set(iso, resolved);
              state!.liveDayFetches += 1;
              if (parsed !== null && typeof parsed.isComplete === 'boolean') {
                this.host.onDayCompleteObserved?.(iso, parsed.isComplete);
              }
              if (parsed !== null && isDayCacheEligible(iso, today)) {
                newlyCacheableRecords.push({
                  isoDate: iso,
                  entries: resolved,
                  cachedAt: Date.now(),
                });
              }
            } catch {
              failedDayCount += 1;
              entriesByIso.set(iso, {
                date: targetDate,
                servings: [],
                exercises: [],
                biometrics: [],
                notes: [],
              });
            } finally {
              if (seq === state!.loadSeq) {
                completedDays += 1;
                state!.progress = {
                  phase: 'days',
                  completed: completedDays,
                  total: state!.dates.length,
                  cachedHits: state!.cachedDayHits,
                };
                this.scheduleProgressRender();
              }
            }
          }
        };

        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      }

      if (seq !== state.loadSeq) return;

      if (newlyCacheableRecords.length > 0) {
        try {
          await this.deps.dayEntriesCache.putMany(newlyCacheableRecords);
        } catch (cacheErr) {
          console.warn('[TrendsCoordinator] Failed to persist day entries cache:', cacheErr);
        }
      }
      if (seq !== state.loadSeq) return;

      // Collect unique food IDs across all loaded days
      const uniqueFoodIds = new Set<number>();
      for (const parsed of entriesByIso.values()) {
        for (const serving of parsed.servings) {
          if (Number.isInteger(serving.foodId) && serving.foodId > 0) {
            uniqueFoodIds.add(serving.foodId);
          }
        }
      }

      const profilesById = await this.deps.foodNutrientCache.getMany(Array.from(uniqueFoodIds));
      if (seq !== state.loadSeq) return;

      const missingFoodIds = Array.from(uniqueFoodIds).filter((id) => !profilesById.has(id));
      if (missingFoodIds.length > 0) {
        let fetchedProfiles = 0;
        const newlyFetchedProfiles: CachedFoodNutrientProfile[] = [];
        state.progress = {
          phase: 'profiles',
          completed: 0,
          total: missingFoodIds.length,
          cachedHits: state.cachedDayHits,
        };
        this.renderActiveTrendsView();

        let pCursor = 0;
        const pWorkers = Math.min(FOOD_PROFILE_FETCH_CONCURRENCY, missingFoodIds.length);
        const profileWorker = async (): Promise<void> => {
          while (pCursor < missingFoodIds.length && seq === state!.loadSeq) {
            const foodId = missingFoodIds[pCursor++];
            try {
              const profile = await this.deps.directClient.fetchFoodNutrientProfile(foodId);
              if (seq !== state!.loadSeq) return;
              if (profile) {
                profilesById.set(foodId, profile);
                newlyFetchedProfiles.push(profile);
              }
            } catch {
              // Skip failed individual profile fetches; missing IDs are tracked on computation
            } finally {
              if (seq === state!.loadSeq) {
                fetchedProfiles += 1;
                state!.progress = {
                  phase: 'profiles',
                  completed: fetchedProfiles,
                  total: missingFoodIds.length,
                  cachedHits: state!.cachedDayHits,
                };
                this.scheduleProgressRender();
              }
            }
          }
        };

        await Promise.all(Array.from({ length: pWorkers }, () => profileWorker()));
        if (seq !== state.loadSeq) return;

        if (newlyFetchedProfiles.length > 0) {
          try {
            await this.deps.foodNutrientCache.putMany(newlyFetchedProfiles);
            this.host.onRefreshNutrientCacheCount();
          } catch (cacheErr) {
            console.warn('[TrendsCoordinator] Failed to persist food profile cache:', cacheErr);
          }
        }
      }

      if (seq !== state.loadSeq) return;

      state.entriesByIso = entriesByIso;
      state.profilesById = profilesById;
      state.computation = this.computeForState(state);
      if (state.computation.totalBiometrics > 0 && !this.host.getBiometricCatalog()) {
        await this.host.ensureBiometricCatalogLoaded();
        if (seq !== state.loadSeq) return;
      }
      state.loading = false;
      state.progress = null;
      if (failedDayCount > 0) {
        state.error = `${failedDayCount} ${failedDayCount === 1 ? 'day' : 'days'} could not be fetched from Cronometer. Click Refresh Range to retry.`;
      }
      this.renderActiveTrendsView();
    } catch (err) {
      if (seq !== state.loadSeq) return;
      state.loading = false;
      state.progress = null;
      state.error =
        err instanceof Error ? err.message : 'Could not load Trends data for this date range.';
      this.renderActiveTrendsView();
    }
  }

  public setIncludeEmptyDays(tabId: string, includeEmptyDays: boolean): void {
    const state = this.tabs.get(tabId as TrendsMainTabId);
    if (!state || state.includeEmptyDays === includeEmptyDays) return;
    state.includeEmptyDays = includeEmptyDays;
    if (state.computation !== null) {
      state.computation = this.computeForState(state);
    }
    this.renderActiveTrendsView();
  }

  public cancelLoad(tabId: string): void {
    const state = this.tabs.get(tabId as TrendsMainTabId);
    if (!state || !state.loading) return;
    state.loadSeq += 1;
    state.loading = false;
    state.progress = null;
    state.error = 'Range load cancelled.';
    this.renderActiveTrendsView();
  }

  public async invalidateCachedDay(isoDate: string): Promise<void> {
    await this.deps.dayEntriesCache.delete(isoDate);
    for (const state of this.tabs.values()) {
      if (state.entriesByIso.has(isoDate)) {
        state.entriesByIso.delete(isoDate);
        state.computation = null;
      }
    }
    const activeTab = this.host.getLayoutSnapshot().activeMainTab;
    if (activeTab && parseTrendsMainTabId(activeTab)) {
      const activeState = this.tabs.get(activeTab as TrendsMainTabId);
      if (activeState && activeState.computation === null && !activeState.loading) {
        void this.loadTrendsTab(activeTab as TrendsMainTabId, { forceRefresh: false });
      }
    }
  }

  public recomputeAllOpenTabs(): void {
    for (const state of this.tabs.values()) {
      if (state.computation !== null) {
        state.computation = this.computeForState(state);
      }
    }
    this.renderActiveTrendsView();
  }

  public renderActiveTrendsView(): void {
    this.clearPendingProgressRender();
    this.lastProgressRenderAt = Date.now();
    const layout = this.host.getLayoutSnapshot();
    const parsedActive =
      layout.viewMode === 'workbench' ? parseTrendsMainTabId(layout.activeMainTab) : null;
    const leftOffset = getWorkbenchLeftOffset(layout.workbenchSideOpen, layout.workbenchSideWidth);
    const rightOffset = getWorkbenchRightOffset(
      layout.workbenchRightOpen,
      layout.workbenchRightWidth
    );

    if (!parsedActive || !layout.activeMainTab) {
      this.deps.trendsView.render({
        visible: false,
        tabId: null,
        leftOffset,
        rightOffset,
        theme: layout.theme,
        start: null,
        end: null,
        totalDays: 0,
        includeEmptyDays: false,
        loading: false,
        progress: null,
        cachedDayHits: 0,
        liveDayFetches: 0,
        error: null,
        computation: null,
        entriesByIso: new Map(),
        profilesById: new Map(),
        biometricCatalog: this.host.getBiometricCatalog(),
        nutrientPrefs: this.host.getNutrientPrefs(),
      });
      return;
    }

    const tabId = layout.activeMainTab as TrendsMainTabId;
    const state = this.tabs.get(tabId);
    const start = state?.start ?? parsedActive.start;
    const end = state?.end ?? parsedActive.end;

    this.deps.trendsView.render({
      visible: true,
      tabId,
      leftOffset,
      rightOffset,
      theme: layout.theme,
      start,
      end,
      totalDays: state?.dates.length ?? 0,
      includeEmptyDays: state?.includeEmptyDays ?? false,
      loading: state?.loading ?? false,
      progress: state?.progress ?? null,
      cachedDayHits: state?.cachedDayHits ?? 0,
      liveDayFetches: state?.liveDayFetches ?? 0,
      error: state?.error ?? null,
      computation: state?.computation ?? null,
      entriesByIso: state?.entriesByIso ?? new Map(),
      profilesById: state?.profilesById ?? new Map(),
      biometricCatalog: this.host.getBiometricCatalog(),
      nutrientPrefs: this.host.getNutrientPrefs(),
    });
  }

  public clearTabState(tabId: string): void {
    const typed = tabId as TrendsMainTabId;
    const state = this.tabs.get(typed);
    if (state) {
      state.loadSeq += 1;
      this.tabs.delete(typed);
    }
    this.deps.trendsView.clearTabState(tabId);
  }

  public clearAllTabStates(): void {
    for (const state of this.tabs.values()) {
      state.loadSeq += 1;
    }
    this.tabs.clear();
    this.deps.trendsView.clearAllTabStates();
  }

  public dispose(): void {
    this.clearPendingProgressRender();
    this.clearAllTabStates();
  }

  private createInitialTabState(
    tabId: TrendsMainTabId,
    start: CalendarDate,
    end: CalendarDate,
    dates: CalendarDate[]
  ): TrendsTabState {
    return {
      tabId,
      start,
      end,
      dates,
      includeEmptyDays: false,
      loading: false,
      loadSeq: 0,
      progress: null,
      cachedDayHits: 0,
      liveDayFetches: 0,
      error: null,
      entriesByIso: new Map(),
      profilesById: new Map(),
      computation: null,
    };
  }

  private computeForState(state: TrendsTabState): RangeTrendsComputation {
    return computeRangeTrendsSummary({
      dates: state.dates,
      entriesByIso: state.entriesByIso,
      profilesById: state.profilesById,
      nutrientPrefs: this.host.getNutrientPrefs(),
      groupOrder: this.host.getNutrientGroupOrder(),
      calorieTargetKcal: this.host.getEffectiveCalorieTargetKcal(),
      includeEmptyDays: state.includeEmptyDays,
    });
  }
}
