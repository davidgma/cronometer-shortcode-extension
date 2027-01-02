// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP coordinator managing Day View nutrient profile loading (IndexedDB
 * cache-first with bounded parallel API hydration), single-row Food Nutrition
 * Inspector modals, Nutrient Breakdown modals, and Nutrient Spreadsheet tabs.
 * Docs:
 * - MDN IndexedDB API: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
 * - MDN Promise.all: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all
 */

import {
  CachedFoodNutrientProfile,
  FoodNutrientCachePort,
} from '../../infrastructure/foodNutrientCache.ts';
import { CalendarDate, parseIsoDateKey, toIsoDateKey } from '../calendarPanel.ts';
import { DayFoodInspectorPort } from '../dayFoodInspectorModal.ts';
import { matchSelectedFoodRowsToServings } from '../daySelection.ts';
import { CronometerDaySyncPort, DayDiarySnapshot } from '../daySyncController.ts';
import { DayViewNutrientSelectionContext } from '../dayView.ts';
import { DayViewNutrientsState } from '../dayViewNutrients.ts';
import { CronometerDirectClientPort } from '../directApiClient.ts';
import { NutrientBreakdownModalPort } from '../nutrientBreakdownModal.ts';
import { computeDayNutrientSummary, NutrientBreakdownMode } from '../nutrientEngine.ts';
import {
  CreateGoogleSheetRequest,
  CreateGoogleSheetResult,
} from '../nutrientSpreadsheetExporter.ts';
import { NutrientSpreadsheetViewPort } from '../nutrientSpreadsheetView.ts';
import {
  DayViewNutrientPreferences,
  MainTabId,
  NutrientGroupId,
  PreferencesSubTabId,
  ThemeMode,
  ToastTone,
} from '../types.ts';
import {
  parseDayMainTabId,
  parseNutrientSheetMainTabId,
  toNutrientSheetMainTabId,
} from '../workbenchShell.ts';

export interface NutrientsCoordinatorDeps {
  foodNutrientCache: FoodNutrientCachePort;
  directClient: CronometerDirectClientPort;
  daySync: CronometerDaySyncPort;
  dayFoodInspectorModal: DayFoodInspectorPort;
  nutrientBreakdownModal: NutrientBreakdownModalPort;
  nutrientSpreadsheetView: NutrientSpreadsheetViewPort;
}

export interface NutrientsHost {
  getTheme(): ThemeMode;
  getActiveMainTab(): MainTabId | null;
  getDaySnapshot(isoDate: string): DayDiarySnapshot | undefined;
  getDayNutrientsMap(): Map<string, DayViewNutrientsState>;
  getDayNutrientProfiles(): Map<string, Map<number, CachedFoodNutrientProfile>>;
  getSheetScopedSelections(): Map<string, DayViewNutrientSelectionContext>;
  getDayViewNutrients(): DayViewNutrientPreferences;
  getDayViewNutrientGroupOrder(): NutrientGroupId[];
  setNutrientCacheCount(count: number): void;
  resolveEffectiveCalorieTarget(snapshot: DayDiarySnapshot | null): {
    targetKcal: number | null;
    isOverride: boolean;
  };
  ensureWorkbenchView(): void;
  openMainTab(tabId: MainTabId): void;
  openPreferencesTab(subTab: PreferencesSubTabId): void;
  createGoogleSheetFromWorkbook(req: CreateGoogleSheetRequest): Promise<CreateGoogleSheetResult>;
  writeClipboardText(text: string): Promise<void>;
  renderDayView(): void;
  renderNutrientSpreadsheetView(): void;
  renderPreferencesView(): void;
  showToast(message: string, tone?: ToastTone, duration?: number, bottomOffset?: string): void;
}

/**
 * Coordinates cache-first nutrient loading, Food Inspector modal hydration,
 * Nutrient Breakdown modals, and Nutrient Spreadsheet tab opening.
 */
export class NutrientsCoordinator {
  private readonly deps: NutrientsCoordinatorDeps;
  private readonly host: NutrientsHost;

  private foodInspectorSeq = 0;
  private readonly dayNutrientsSeq = new Map<string, number>();

  constructor(deps: NutrientsCoordinatorDeps, host: NutrientsHost) {
    this.deps = deps;
    this.host = host;
  }

  public async refreshNutrientCacheCount(): Promise<void> {
    try {
      const count = await this.deps.foodNutrientCache.count();
      this.host.setNutrientCacheCount(count);
      this.host.renderPreferencesView();
    } catch {
      // Non-fatal cache count lookup
    }
  }

  public invalidateAndRecomputeNutrients(): void {
    this.host.getDayNutrientsMap().clear();
    const activeMainTab = this.host.getActiveMainTab();
    const activeDay = parseDayMainTabId(activeMainTab);
    const activeSheet = parseNutrientSheetMainTabId(activeMainTab);
    if (activeDay) {
      void this.loadDayNutrients(activeDay);
    } else if (activeSheet) {
      void this.loadDayNutrients(activeSheet.date);
    }
    this.host.renderNutrientSpreadsheetView();
  }

  public openNutrientBreakdownModal(
    isoDate: string,
    groupId: NutrientGroupId,
    nutrientKey?: string,
    selectionContext?: DayViewNutrientSelectionContext
  ): void {
    const date = parseIsoDateKey(isoDate);
    if (!date) return;
    const servings = selectionContext
      ? selectionContext.servings
      : (this.deps.daySync.getCapturedServings(isoDate) ?? []);
    const profiles =
      this.host.getDayNutrientProfiles().get(isoDate) ??
      new Map<number, CachedFoodNutrientProfile>();
    this.deps.nutrientBreakdownModal.open({
      date,
      groupId,
      initialNutrientKey: nutrientKey,
      servings,
      profilesById: profiles,
      nutrientPrefs: this.host.getDayViewNutrients(),
      groupOrder: this.host.getDayViewNutrientGroupOrder(),
      selectionLabel: selectionContext?.label,
      theme: this.host.getTheme(),
      onOpenSpreadsheet: ({ date: targetDate, scope, focusNutrientKey, mode }) => {
        this.openNutrientSpreadsheetTab(
          targetDate,
          scope,
          focusNutrientKey,
          mode,
          selectionContext
        );
      },
      onCreateGoogleSheet: (req) => this.host.createGoogleSheetFromWorkbook(req),
    });
  }

  public async openFoodInspectorForRow(isoDate: string, rowIndex: number): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'food') return;

    const seq = ++this.foodInspectorSeq;
    const effectiveTarget = this.host.resolveEffectiveCalorieTarget(snapshot);
    let servings = this.deps.daySync.getCapturedServings(isoDate) ?? [];
    let profilesById =
      this.host.getDayNutrientProfiles().get(isoDate) ??
      new Map<number, CachedFoodNutrientProfile>();

    const resolveMatch = (): {
      serving: ReturnType<typeof matchSelectedFoodRowsToServings>[number] | null;
      profile: CachedFoodNutrientProfile | null;
    } => {
      const matched =
        matchSelectedFoodRowsToServings(
          snapshot.foods,
          new Set([rowIndex]),
          servings,
          profilesById
        )[0] ?? null;
      const profile = matched ? (profilesById.get(matched.foodId) ?? null) : null;
      return { serving: matched, profile };
    };

    const initial = resolveMatch();
    const needsFetch = !initial.serving || !initial.profile;

    this.deps.dayFoodInspectorModal.open({
      date,
      theme: this.host.getTheme(),
      item,
      serving: initial.serving,
      profile: initial.profile,
      loading: needsFetch,
      nutrientPrefs: this.host.getDayViewNutrients(),
      groupOrder: this.host.getDayViewNutrientGroupOrder(),
      calorieTargetKcal: effectiveTarget.targetKcal,
      onCopyTsv: (tsv, foodName) => {
        void this.host.writeClipboardText(tsv);
        this.host.showToast(`Copied nutrients for ${foodName} to clipboard.`, 'success', 2400);
      },
      onOpenNutrientPreferences: () => this.host.openPreferencesTab('nutrients'),
    });

    if (!needsFetch) return;

    try {
      if (servings.length === 0) {
        const fetchedServings = await this.deps.directClient.fetchDayInfoServings(date);
        if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
        if (fetchedServings) {
          this.deps.daySync.setCapturedServings(isoDate, fetchedServings);
          servings = fetchedServings;
        }
      }

      const uniqueFoodIds = Array.from(
        new Set(servings.map((s) => s.foodId).filter((id) => Number.isInteger(id) && id > 0))
      );
      if (uniqueFoodIds.length > 0 && profilesById.size === 0) {
        const cached = await this.deps.foodNutrientCache.getMany(uniqueFoodIds);
        if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
        profilesById = cached;
      }

      const afterServings = resolveMatch();
      let resolvedProfile = afterServings.profile;

      if (afterServings.serving && !resolvedProfile) {
        const fetchedProfile = await this.deps.directClient.fetchFoodNutrientProfile(
          afterServings.serving.foodId
        );
        if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
        if (fetchedProfile) {
          resolvedProfile = fetchedProfile;
          const nextMap = new Map(profilesById);
          nextMap.set(fetchedProfile.foodId, fetchedProfile);
          this.host.getDayNutrientProfiles().set(isoDate, nextMap);
          try {
            await this.deps.foodNutrientCache.putMany([fetchedProfile]);
            void this.refreshNutrientCacheCount();
          } catch (cacheErr) {
            console.warn('[NutrientsCoordinator] Failed to persist food profile cache:', cacheErr);
          }
        }
      }

      this.deps.dayFoodInspectorModal.update({
        serving: afterServings.serving,
        profile: resolvedProfile,
        loading: false,
      });
    } catch (err) {
      if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
      const message = err instanceof Error ? err.message : String(err);
      this.deps.dayFoodInspectorModal.update({
        loading: false,
        errorMessage: `Could not load nutrient profile: ${message}`,
      });
    }
  }

  public openNutrientSpreadsheetTab(
    date: CalendarDate,
    scope: NutrientGroupId | 'all',
    focusNutrientKey?: string,
    mode: NutrientBreakdownMode = 'grouped',
    selectionContext?: DayViewNutrientSelectionContext
  ): void {
    this.host.ensureWorkbenchView();
    const tabId = toNutrientSheetMainTabId(date, scope);
    if (selectionContext) {
      this.host.getSheetScopedSelections().set(tabId, selectionContext);
    } else {
      this.host.getSheetScopedSelections().delete(tabId);
    }
    this.deps.nutrientSpreadsheetView.configureTab(tabId, {
      scope,
      mode,
      sortKey: focusNutrientKey,
      sortDir: 'desc',
    });
    this.host.openMainTab(tabId);
    const iso = toIsoDateKey(date);
    if (!this.host.getDayNutrientProfiles().has(iso)) {
      void this.loadDayNutrients(date);
    }
  }

  /**
   * Resolves the day's servings (from captured GWT-RPC `getDayInfo` or on-demand RPC),
   * loads food nutrient profiles cache-first from IndexedDB (fetching only uncached IDs
   * in bounded parallel batches), and updates the Day View nutrient cards.
   */
  public async loadDayNutrients(
    date: CalendarDate,
    options: { forceFetchDayInfo?: boolean; silent?: boolean } = {}
  ): Promise<void> {
    const iso = toIsoDateKey(date);
    const seq = (this.dayNutrientsSeq.get(iso) ?? 0) + 1;
    this.dayNutrientsSeq.set(iso, seq);

    const dayNutrientsMap = this.host.getDayNutrientsMap();
    const existing = dayNutrientsMap.get(iso);
    const suppressLoadingFlash = Boolean(options.silent && existing?.computation);
    let servings = options.forceFetchDayInfo
      ? null
      : this.deps.daySync.getCapturedServings(iso);

    if (servings === null) {
      if (!suppressLoadingFlash) {
        dayNutrientsMap.set(iso, {
          loading: true,
          computation: existing?.computation ?? null,
        });
        this.host.renderDayView();
      }

      const fetched = await this.deps.directClient.fetchDayInfoEntries(date);
      if (this.dayNutrientsSeq.get(iso) !== seq) return;
      if (fetched !== null) {
        this.deps.daySync.setCapturedServings(iso, fetched.servings);
        this.deps.daySync.setCapturedExercises(iso, fetched.exercises);
        this.deps.daySync.setCapturedBiometrics(iso, fetched.biometrics);
        this.deps.daySync.setCapturedNotes(iso, fetched.notes);
        if (typeof fetched.isComplete === 'boolean') {
          this.deps.daySync.setCapturedComplete?.(iso, fetched.isComplete, true);
        }
        servings = fetched.servings;
      } else {
        // Re-check passive cache in case getDayInfo completed while awaiting
        servings = this.deps.daySync.getCapturedServings(iso);
      }
    }

    if (servings === null) {
      const snapshot = this.host.getDaySnapshot(iso);
      if (snapshot && snapshot.foodCount === 0) {
        servings = [];
      } else {
        dayNutrientsMap.set(iso, {
          loading: false,
          computation: existing?.computation ?? null,
          servingsUnavailable: true,
        });
        this.host.renderDayView();
        return;
      }
    }

    const uniqueFoodIds = Array.from(
      new Set(servings.map((s) => s.foodId).filter((id) => Number.isInteger(id) && id > 0))
    );

    try {
      const profiles = await this.deps.foodNutrientCache.getMany(uniqueFoodIds);
      if (this.dayNutrientsSeq.get(iso) !== seq) return;

      const missingIds = uniqueFoodIds.filter((id) => !profiles.has(id));
      if (missingIds.length > 0) {
        if (!suppressLoadingFlash) {
          dayNutrientsMap.set(iso, {
            loading: true,
            fetchingCount: missingIds.length,
            computation: existing?.computation ?? null,
          });
          this.host.renderDayView();
        }

        const newlyFetched: CachedFoodNutrientProfile[] = [];
        const concurrency = Math.min(6, missingIds.length);
        let cursor = 0;

        const worker = async (): Promise<void> => {
          while (cursor < missingIds.length) {
            const idx = cursor++;
            const foodId = missingIds[idx];
            try {
              const profile = await this.deps.directClient.fetchFoodNutrientProfile(foodId);
              if (profile) {
                profiles.set(profile.foodId, profile);
                newlyFetched.push(profile);
              }
            } catch (fetchErr) {
              console.warn(
                `[NutrientsCoordinator] Skipping nutrient profile fetch for foodId ${foodId}:`,
                fetchErr
              );
            }
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        if (this.dayNutrientsSeq.get(iso) !== seq) return;

        if (newlyFetched.length > 0) {
          try {
            await this.deps.foodNutrientCache.putMany(newlyFetched);
            void this.refreshNutrientCacheCount();
          } catch (cacheErr) {
            console.warn('[NutrientsCoordinator] Failed to cache fetched food profiles:', cacheErr);
          }
        }
      }

      if (this.dayNutrientsSeq.get(iso) !== seq) return;
      this.host.getDayNutrientProfiles().set(iso, profiles);
      const computation = computeDayNutrientSummary(
        servings,
        profiles,
        this.host.getDayViewNutrients(),
        this.host.getDayViewNutrientGroupOrder()
      );
      dayNutrientsMap.set(iso, {
        loading: false,
        computation,
      });
      this.host.renderDayView();
      this.host.renderNutrientSpreadsheetView();
    } catch (err) {
      if (this.dayNutrientsSeq.get(iso) !== seq) return;
      const message = err instanceof Error ? err.message : String(err);
      dayNutrientsMap.set(iso, {
        loading: false,
        computation: existing?.computation ?? null,
        error: `Could not calculate nutrients: ${message}`,
      });
      this.host.renderDayView();
      this.host.renderNutrientSpreadsheetView();
    }
  }
}
