// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP coordinator managing Day View Add/Edit modals for all four diary
 * entry kinds (Food Servings, Notes, Exercises, Biometrics) with optimistic state
 * updates and queued Cronometer GWT-RPC persistence.
 * Docs:
 * - TypeScript Interfaces: https://www.typescriptlang.org/docs/handbook/2/objects.html
 * - MDN Promise: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise
 */

import {
  CachedFoodNutrientProfile,
  FoodNutrientCachePort,
} from '../../infrastructure/foodNutrientCache.ts';
import { CalendarDate, parseIsoDateKey, toIsoDateKey } from '../calendarPanel.ts';
import { DayAddFoodModalPort } from '../dayAddFoodModal.ts';
import { DayBiometricModalPort } from '../dayBiometricModal.ts';
import { DayEditFoodModalPort } from '../dayEditFoodModal.ts';
import { DayExerciseModalPort } from '../dayExerciseModal.ts';
import { DayNoteModalPort } from '../dayNoteModal.ts';
import { matchSelectedFoodRowsToServings } from '../daySelection.ts';
import {
  computeNextGroupOrderForAllEntries,
  matchDayRowsToOrderedEntries,
  parseServingTimeParts,
} from '../dayServingTransfer.ts';
import { CronometerDaySyncPort, DayDiarySnapshot, DayFoodItem } from '../daySyncController.ts';
import {
  applyOptimisticAddBiometric,
  applyOptimisticAddExercise,
  applyOptimisticAddFood,
  applyOptimisticAddNote,
  applyOptimisticEditBiometric,
  applyOptimisticEditExercise,
  applyOptimisticEditFood,
  applyOptimisticEditNote,
  createPendingServingId,
  DaySyncQueuePort,
  isPendingServingId,
  matchReconciledServerServingId,
} from '../daySyncQueue.ts';
import { DayViewPort, formatCompactMetric } from '../dayView.ts';
import {
  computeFoodServingGrams,
  computeFoodServingPreview,
  CronometerDirectClientPort,
} from '../directApiClient.ts';
import { BiometricCatalogData, normalizeBiometricUnitLabel } from '../directRpcProtocol.ts';
import {
  DayBiometricRef,
  DayExerciseRef,
  DayNoteRef,
  DayServingRef,
} from '../nutrientEngine.ts';
import { ThemeMode, ToastTone } from '../types.ts';
import {
  buildDayMealGroupOptionsWithDom,
  buildMealGroupIndexByName,
  formatOptimisticTime,
  readDayEntryCaches,
  replaceTempEntryIdInCache,
  resolveDefaultAddGroupIndex,
  resolveLiveRowIndexForEntryKey,
} from './dayEntryHelpers.ts';

export interface DayEntriesAndProfilesResult {
  servings: DayServingRef[];
  exercises: DayExerciseRef[];
  biometrics: DayBiometricRef[];
  notes: DayNoteRef[];
  profilesById: Map<number, CachedFoodNutrientProfile>;
  biometricCatalog: BiometricCatalogData | null;
}

export interface DayEntryCrudDeps {
  directClient: CronometerDirectClientPort;
  daySync: CronometerDaySyncPort;
  syncQueue: DaySyncQueuePort;
  foodNutrientCache: FoodNutrientCachePort;
  dayView: DayViewPort;
  dayAddFoodModal: DayAddFoodModalPort;
  dayEditFoodModal: DayEditFoodModalPort;
  dayNoteModal: DayNoteModalPort;
  dayExerciseModal: DayExerciseModalPort;
  dayBiometricModal: DayBiometricModalPort;
}

export interface DayEntryCrudHost {
  getTheme(): ThemeMode;
  getKnownDiaryGroups(): string[];
  getKnownDiaryGroupOffset?(): 0 | 1 | null;
  getExcludedFoodSources(): string[];
  getDaySnapshot(isoDate: string): DayDiarySnapshot | undefined;
  isDayComplete?(isoDate: string): boolean;
  getDayNutrientProfiles(): Map<string, Map<number, CachedFoodNutrientProfile>>;
  captureKnownDiaryGroups(groups: string[], persist: boolean): void;
  resolveEffectiveCalorieTarget(snapshot: DayDiarySnapshot | null): {
    targetKcal: number | null;
    isOverride: boolean;
  };
  buildEmptyDaySnapshot(isoDate: string): DayDiarySnapshot;
  commitOptimisticDayState(
    isoDate: string,
    nextSnapshot: DayDiarySnapshot,
    nextServings: DayServingRef[],
    extraProfiles?: readonly (CachedFoodNutrientProfile | null | undefined)[]
  ): void;
  ensureDayEntriesAndProfilesForIso(
    isoDate: string,
    date: CalendarDate
  ): Promise<DayEntriesAndProfilesResult>;
  ensureBiometricCatalogLoaded(): Promise<BiometricCatalogData | null>;
  resolveDefaultExerciseWeightLbs(isoDate: string): number;
  setLastKnownWeightLbs(weightLbs: number): void;
  refreshNutrientCacheCount(): Promise<void>;
  openFoodInspectorForRow(isoDate: string, rowIndex: number): Promise<void>;
  requestDeleteFoodRows(isoDate: string, rowIndices: number[]): Promise<void>;
  showToast(message: string, tone?: ToastTone, duration?: number, bottomOffset?: string): void;
}

/**
 * Coordinates Add & Edit modals for Food Servings, Diary Notes, Exercises,
 * and Biometrics in Day View, applying optimistic updates immediately and
 * reconciling confirmed server IDs via `DaySyncQueue`.
 */
export class DayEntryCrudCoordinator {
  private readonly deps: DayEntryCrudDeps;
  private readonly host: DayEntryCrudHost;

  constructor(deps: DayEntryCrudDeps, host: DayEntryCrudHost) {
    this.deps = deps;
    this.host = host;
  }

  private guardEditableDay(isoDate: string): boolean {
    const locked =
      Boolean(this.host.isDayComplete?.(isoDate)) ||
      this.deps.daySync.getCapturedComplete?.(isoDate) === true;
    if (locked) {
      this.host.showToast(
        'This day is marked complete. Mark it incomplete to make edits.',
        'info',
        3000
      );
      return false;
    }
    return true;
  }

  public openAddFoodModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    if (!this.guardEditableDay(iso)) return;
    const snapshot = this.host.getDaySnapshot(iso) ?? null;
    const servings = this.deps.daySync.getCapturedServings(iso) ?? [];
    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const effectiveTarget = this.host.resolveEffectiveCalorieTarget(snapshot);
    const defaultGroupIndex = resolveDefaultAddGroupIndex(
      mealGroups,
      explicitGroupName,
      this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null,
      this.deps.directClient.getContext().lastGroup
    );
    const loadedProfiles = new Map<number, CachedFoodNutrientProfile>();

    this.deps.dayAddFoodModal.open({
      date,
      theme: this.host.getTheme(),
      mealGroups,
      defaultGroupIndex,
      calorieTargetKcal: effectiveTarget.targetKcal,
      excludedFoodSources: this.host.getExcludedFoodSources(),
      searchFoods: (query, opts) => this.deps.directClient.searchFoods(query, opts),
      loadFoodDetail: async (foodId) => {
        const bundle = await this.deps.directClient.fetchFoodDetailBundle(foodId);
        if (bundle?.nutrientProfile) {
          loadedProfiles.set(foodId, bundle.nutrientProfile);
          void this.deps.foodNutrientCache.putMany([bundle.nutrientProfile]).then(() => {
            void this.host.refreshNutrientCacheCount();
          });
        }
        return bundle;
      },
      onSubmit: async (payload) => {
        const currentSnapshot =
          this.host.getDaySnapshot(iso) ?? this.host.buildEmptyDaySnapshot(iso);
        const currentServings = this.deps.daySync.getCapturedServings(iso) ?? [];
        const profile =
          loadedProfiles.get(payload.foodId) ??
          this.host.getDayNutrientProfiles().get(iso)?.get(payload.foodId) ??
          null;
        const baseGrams = computeFoodServingGrams(payload.measure, payload.quantity);
        const effectiveGrams = baseGrams > 0 ? baseGrams : payload.quantity;
        const preview = computeFoodServingPreview(
          profile,
          payload.measure,
          payload.quantity,
          effectiveTarget.targetKcal
        );
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const timeStr = formatOptimisticTime(payload.hour, payload.minute);
        const tempServingId = createPendingServingId();

        const optimisticItem: DayFoodItem = {
          kind: 'food',
          time: timeStr,
          meal: groupLabel,
          name: payload.foodName,
          weight: payload.quantity,
          weightType: payload.unitLabel,
          calories: profile ? Math.round(preview.calories * 10) / 10 : null,
          calorieType: currentSnapshot.calorieType || 'kcal',
        };
        const optimisticServing: DayServingRef = {
          servingId: tempServingId,
          foodId: payload.foodId,
          measureId: payload.measureId,
          quantity: effectiveGrams,
          group: payload.group,
          order: payload.order,
          time: timeStr,
          seconds: payload.second,
          translationId: payload.translationId,
        };

        const knownRealIdsBeforeAdd = new Set(
          currentServings
            .map((s) => s.servingId)
            .filter((id): id is string => Boolean(id) && !isPendingServingId(id))
        );

        const next = applyOptimisticAddFood(
          currentSnapshot,
          currentServings,
          optimisticItem,
          optimisticServing
        );
        this.host.commitOptimisticDayState(iso, next.snapshot, next.servings, [profile]);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: `Adding ${payload.foodName}…`,
          run: async (ctx) => {
            await this.deps.directClient.addFoodServing({
              date,
              foodId: payload.foodId,
              foodName: payload.foodName,
              measure: payload.measure,
              measureId: payload.measureId,
              quantity: payload.quantity,
              hour: payload.hour,
              minute: payload.minute,
              second: payload.second,
              group: payload.group,
              order: payload.order,
              translationId: payload.translationId,
            });
            const serverServings = await this.deps.directClient.fetchDayInfoServings(date);
            if (serverServings) {
              const realId = matchReconciledServerServingId(
                serverServings,
                knownRealIdsBeforeAdd,
                {
                  foodId: payload.foodId,
                  measureId: payload.measureId,
                  group: payload.group,
                  quantity: effectiveGrams,
                }
              );
              if (realId) {
                ctx.registerReconciledServingId(tempServingId, realId);
                replaceTempEntryIdInCache(this.deps.daySync, 'serving', iso, tempServingId, realId);
              }
            }
          },
        });

        this.host.showToast(
          `Added ${payload.quantity} ${payload.unitLabel} ${payload.foodName}.`,
          'success',
          2400
        );
      },
    });
  }

  public async openEditFoodForRow(isoDate: string, rowIndex: number): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'food') return;

    const { servings, profilesById } = await this.host.ensureDayEntriesAndProfilesForIso(
      isoDate,
      date
    );
    const matchedServing =
      matchSelectedFoodRowsToServings(
        snapshot.foods,
        new Set([rowIndex]),
        servings,
        profilesById
      )[0] ?? null;

    if (!matchedServing) {
      this.host.showToast(
        'Could not locate this serving ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }

    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const effectiveTarget = this.host.resolveEffectiveCalorieTarget(snapshot);
    const loadedProfiles = new Map<number, CachedFoodNutrientProfile>();

    this.deps.dayEditFoodModal.open({
      date,
      theme: this.host.getTheme(),
      item,
      serving: matchedServing,
      mealGroups,
      calorieTargetKcal: effectiveTarget.targetKcal,
      loadFoodDetail: async (foodId) => {
        const bundle = await this.deps.directClient.fetchFoodDetailBundle(foodId);
        if (bundle?.nutrientProfile) {
          loadedProfiles.set(foodId, bundle.nutrientProfile);
          void this.deps.foodNutrientCache.putMany([bundle.nutrientProfile]).then(() => {
            void this.host.refreshNutrientCacheCount();
          });
        }
        return bundle;
      },
      onInspectNutrients: () => {
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const liveRowIdx =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: readDayEntryCaches(this.deps.daySync, isoDate, { servings }),
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                mealGroups,
                targetKey: `food:${matchedServing.servingId}`,
              });
        if (liveRowIdx >= 0) {
          void this.host.openFoodInspectorForRow(isoDate, liveRowIdx);
        }
      },
      onRequestDelete: () => {
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const liveRowIdx =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: readDayEntryCaches(this.deps.daySync, isoDate, { servings }),
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                mealGroups,
                targetKey: `food:${matchedServing.servingId}`,
              });
        if (liveRowIdx >= 0) {
          void this.host.requestDeleteFoodRows(isoDate, [liveRowIdx]);
        }
      },
      onSubmit: async (payload) => {
        if (!this.guardEditableDay(isoDate)) return;
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, { servings });
        const currentServings = currentEntries.servings;
        const liveProfiles = this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById;
        const liveRowIndex =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: currentEntries,
                profilesById: liveProfiles,
                mealGroups,
                targetKey: `food:${payload.servingId}`,
              });
        const profile =
          loadedProfiles.get(payload.foodId) ??
          liveProfiles.get(payload.foodId) ??
          null;
        const baseGrams = computeFoodServingGrams(payload.measure, payload.quantity);
        const effectiveGrams = baseGrams > 0 ? baseGrams : payload.quantity;
        const preview = computeFoodServingPreview(
          profile,
          payload.measure,
          payload.quantity,
          effectiveTarget.targetKcal
        );
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const timeStr = formatOptimisticTime(payload.hour, payload.minute);
        const scaledCalories = profile
          ? Math.round(preview.calories * 10) / 10
          : item.calories !== null && matchedServing.quantity > 0
            ? Math.round(item.calories * (effectiveGrams / matchedServing.quantity) * 10) / 10
            : item.calories;

        const next = applyOptimisticEditFood(currentSnapshot, currentServings, {
          rowIndex: liveRowIndex,
          servingId: payload.servingId,
          updatedItem: {
            time: timeStr,
            meal: groupLabel,
            weight: payload.quantity,
            weightType: payload.unitLabel,
            calories: scaledCalories,
          },
          updatedServing: {
            measureId: payload.measureId,
            quantity: effectiveGrams,
            group: payload.group,
            order: payload.order,
            time: timeStr,
            seconds: payload.second ?? 0,
            translationId: payload.translationId,
          },
        });
        this.host.commitOptimisticDayState(isoDate, next.snapshot, next.servings, [profile]);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: `Updating ${payload.foodName}…`,
          run: async (ctx) => {
            const realServingId = ctx.resolveServingId(payload.servingId);
            await this.deps.directClient.editFoodServing({
              date,
              servingId: realServingId,
              foodId: payload.foodId,
              foodName: payload.foodName,
              measure: payload.measure,
              measureId: payload.measureId,
              quantity: payload.quantity,
              hour: payload.hour,
              minute: payload.minute,
              second: payload.second,
              group: payload.group,
              order: payload.order,
              translationId: payload.translationId,
              shortVal: payload.shortVal,
              flag1: payload.flag1,
              flag2: payload.flag2,
            });
          },
        });

        this.host.showToast(
          `Updated ${payload.foodName} (${payload.quantity} ${payload.unitLabel}).`,
          'success',
          2400
        );
      },
    });
  }

  public openAddNoteModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    if (!this.guardEditableDay(iso)) return;
    const snapshot = this.host.getDaySnapshot(iso) ?? null;
    const { servings, exercises, biometrics, notes } = readDayEntryCaches(this.deps.daySync, iso);
    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const defaultGroupIndex = resolveDefaultAddGroupIndex(
      mealGroups,
      explicitGroupName,
      this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null,
      this.deps.directClient.getContext().lastGroup
    );
    const initialOrder =
      computeNextGroupOrderForAllEntries(
        servings,
        exercises,
        notes,
        defaultGroupIndex,
        1,
        biometrics
      )[0] ?? 1;

    this.deps.dayNoteModal.open({
      mode: 'add',
      date,
      theme: this.host.getTheme(),
      mealGroups,
      initialGroupIndex: defaultGroupIndex,
      initialOrder,
      onSubmit: async (payload) => {
        if (!this.guardEditableDay(iso)) return;
        const currentSnapshot =
          this.host.getDaySnapshot(iso) ?? this.host.buildEmptyDaySnapshot(iso);
        const {
          servings: currentServings,
          exercises: currentExercises,
          biometrics: currentBiometrics,
          notes: currentNotes,
        } = readDayEntryCaches(this.deps.daySync, iso);
        const targetOrder =
          computeNextGroupOrderForAllEntries(
            currentServings,
            currentExercises,
            currentNotes,
            payload.group,
            1,
            currentBiometrics
          )[0] ?? 1;
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const parsedTime = parseServingTimeParts(payload.time, 0);
        const tempNoteId = createPendingServingId();

        const optimisticItem: DayFoodItem = {
          kind: 'note',
          time: payload.time,
          meal: groupLabel,
          name: payload.text,
          weight: null,
          weightType: '',
          calories: null,
          calorieType: '',
        };
        const optimisticNote: DayNoteRef = {
          entryId: tempNoteId,
          userId: this.deps.directClient.getContext().userId ?? 0,
          text: payload.text,
          metadata: null,
          group: payload.group,
          order: targetOrder,
          time: payload.time,
          seconds: parsedTime?.second ?? 0,
          shortVal: 0,
        };

        const next = applyOptimisticAddNote(
          currentSnapshot,
          currentNotes,
          optimisticItem,
          optimisticNote
        );
        this.deps.daySync.setCapturedNotes(iso, next.notes);
        this.host.commitOptimisticDayState(iso, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: 'Adding note…',
          run: async (ctx) => {
            const saved = await this.deps.directClient.saveDiaryNote({
              date,
              noteId: null,
              text: payload.text,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              deleteExistingPhoto: false,
            });
            ctx.registerReconciledServingId(tempNoteId, saved.entryId);
            replaceTempEntryIdInCache(this.deps.daySync, 'note', iso, tempNoteId, saved.entryId);
          },
        });

        this.host.showToast('Added diary note.', 'success', 2200);
      },
    });
  }

  public async openEditNoteForRow(isoDate: string, rowIndex: number): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'note') return;

    const { servings, exercises, biometrics, notes, profilesById } =
      await this.host.ensureDayEntriesAndProfilesForIso(isoDate, date);

    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: [rowIndex],
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      mealGroupIndexByName: buildMealGroupIndexByName(mealGroups),
    });
    const matchedEntry = matchedMap.get(rowIndex);
    if (!matchedEntry || matchedEntry.kind !== 'note') {
      this.host.showToast(
        'Could not locate this note ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }
    const matchedNote = matchedEntry.note;

    this.deps.dayNoteModal.open({
      mode: 'edit',
      date,
      theme: this.host.getTheme(),
      mealGroups,
      initialGroupIndex: matchedNote.group,
      initialOrder: matchedNote.order,
      initialText: matchedNote.text || item.name,
      initialTime: matchedNote.time || item.time || '',
      entryId: matchedNote.entryId,
      onRequestDelete: () => {
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
          servings,
          exercises,
          biometrics,
          notes,
        });
        const liveRowIdx =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: currentEntries,
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                mealGroups,
                targetKey: `note:${matchedNote.entryId}`,
              });
        if (liveRowIdx >= 0) {
          void this.host.requestDeleteFoodRows(isoDate, [liveRowIdx]);
        }
      },
      onSubmit: async (payload) => {
        if (!this.guardEditableDay(isoDate)) return;
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
          servings,
          exercises,
          biometrics,
          notes,
        });
        const {
          servings: currentServings,
          exercises: currentExercises,
          biometrics: currentBiometrics,
          notes: currentNotes,
        } = currentEntries;
        const liveRowIndex =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: currentEntries,
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                mealGroups,
                targetKey: `note:${matchedNote.entryId}`,
              });
        const groupChanged = payload.group !== matchedNote.group;
        const targetOrder = groupChanged
          ? (computeNextGroupOrderForAllEntries(
              currentServings,
              currentExercises,
              currentNotes,
              payload.group,
              1,
              currentBiometrics
            )[0] ?? 1)
          : matchedNote.order;
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const parsedTime = parseServingTimeParts(payload.time, matchedNote.seconds ?? 0);

        const next = applyOptimisticEditNote(currentSnapshot, currentNotes, {
          rowIndex: liveRowIndex,
          entryId: matchedNote.entryId,
          updatedItem: {
            time: payload.time,
            meal: groupLabel,
            name: payload.text,
          },
          updatedNote: {
            text: payload.text,
            group: payload.group,
            order: targetOrder,
            time: payload.time,
            seconds: parsedTime?.second ?? 0,
          },
        });
        this.deps.daySync.setCapturedNotes(isoDate, next.notes);
        this.host.commitOptimisticDayState(isoDate, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: 'Updating note…',
          run: async (ctx) => {
            const realNoteId = ctx.resolveServingId(matchedNote.entryId);
            await this.deps.directClient.saveDiaryNote({
              date,
              noteId: realNoteId,
              text: payload.text,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              deleteExistingPhoto: false,
            });
          },
        });

        this.host.showToast('Updated diary note.', 'success', 2200);
      },
    });
  }

  public openAddExerciseModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    if (!this.guardEditableDay(iso)) return;
    const snapshot = this.host.getDaySnapshot(iso) ?? null;
    const { servings, exercises, biometrics, notes } = readDayEntryCaches(this.deps.daySync, iso);
    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const defaultGroupIndex = resolveDefaultAddGroupIndex(
      mealGroups,
      explicitGroupName,
      this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null,
      this.deps.directClient.getContext().lastGroup
    );
    const initialOrder =
      computeNextGroupOrderForAllEntries(
        servings,
        exercises,
        notes,
        defaultGroupIndex,
        1,
        biometrics
      )[0] ?? 1;

    this.deps.dayExerciseModal.open({
      mode: 'add',
      date,
      theme: this.host.getTheme(),
      mealGroups,
      initialGroupIndex: defaultGroupIndex,
      initialOrder,
      defaultWeightLbs: this.host.resolveDefaultExerciseWeightLbs(iso),
      loadCatalog: () => this.deps.directClient.fetchExerciseCatalog(),
      loadRecent: () => this.deps.directClient.fetchRecentExercises(),
      onSubmit: async (payload) => {
        if (!this.guardEditableDay(iso)) return;
        const currentSnapshot =
          this.host.getDaySnapshot(iso) ?? this.host.buildEmptyDaySnapshot(iso);
        const {
          servings: currentServings,
          exercises: currentExercises,
          biometrics: currentBiometrics,
          notes: currentNotes,
        } = readDayEntryCaches(this.deps.daySync, iso);
        const targetOrder =
          computeNextGroupOrderForAllEntries(
            currentServings,
            currentExercises,
            currentNotes,
            payload.group,
            1,
            currentBiometrics
          )[0] ?? 1;
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const parsedTime = parseServingTimeParts(payload.time, 0);
        const tempExerciseId = createPendingServingId();
        const burnedMag = Math.max(0, Math.abs(payload.burnedKcal));
        const negativeCalories = burnedMag === 0 ? 0 : -burnedMag;
        if (payload.weightLbs > 0) {
          this.host.setLastKnownWeightLbs(payload.weightLbs);
        }

        const optimisticItem: DayFoodItem = {
          kind: 'exercise',
          time: payload.time,
          meal: groupLabel,
          name: payload.name,
          weight: payload.minutes,
          weightType: 'min',
          calories: negativeCalories === 0 ? 0 : Math.round(negativeCalories * 10) / 10,
          calorieType: currentSnapshot.calorieType || 'kcal',
        };
        const optimisticExercise: DayExerciseRef = {
          entryId: tempExerciseId,
          userId: this.deps.directClient.getContext().userId ?? 0,
          activityId: payload.activityId,
          categoryId: payload.activitySpecId,
          extraInt: payload.calorieOverride ? 1 : 0,
          calories: negativeCalories,
          field7: 0,
          field8: 0,
          minutes: payload.minutes,
          name: payload.name,
          group: payload.group,
          order: targetOrder,
          source: null,
          time: payload.time,
          seconds: parsedTime?.second ?? 0,
          weight: payload.weightLbs,
          shortVal: 0,
        };

        const next = applyOptimisticAddExercise(
          currentSnapshot,
          currentExercises,
          optimisticItem,
          optimisticExercise
        );
        this.deps.daySync.setCapturedExercises(iso, next.exercises);
        this.host.commitOptimisticDayState(iso, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: `Adding ${payload.name}…`,
          run: async (ctx) => {
            const added = await this.deps.directClient.addExercise({
              date,
              activityId: payload.activityId,
              activitySpecId: payload.activitySpecId,
              calorieOverride: payload.calorieOverride,
              calories: negativeCalories,
              minutes: payload.minutes,
              name: payload.name,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              weightLbs: payload.weightLbs,
            });
            ctx.registerReconciledServingId(tempExerciseId, added.entryId);
            replaceTempEntryIdInCache(
              this.deps.daySync,
              'exercise',
              iso,
              tempExerciseId,
              added.entryId
            );
          },
        });

        this.host.showToast(
          `Added ${formatCompactMetric(payload.minutes)} min ${payload.name}.`,
          'success',
          2400
        );
      },
    });
  }

  public async openEditExerciseForRow(isoDate: string, rowIndex: number): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'exercise') return;

    const { servings, exercises, biometrics, notes, profilesById } =
      await this.host.ensureDayEntriesAndProfilesForIso(isoDate, date);

    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: [rowIndex],
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      mealGroupIndexByName: buildMealGroupIndexByName(mealGroups),
    });
    const matchedEntry = matchedMap.get(rowIndex);
    if (!matchedEntry || matchedEntry.kind !== 'exercise') {
      this.host.showToast(
        'Could not locate this exercise ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }
    const matchedExercise = matchedEntry.exercise;
    const effectiveWeight =
      Number.isFinite(matchedExercise.weight) && matchedExercise.weight > 0
        ? matchedExercise.weight
        : this.host.resolveDefaultExerciseWeightLbs(isoDate);

    this.deps.dayExerciseModal.open({
      mode: 'edit',
      date,
      theme: this.host.getTheme(),
      mealGroups,
      initialGroupIndex: matchedExercise.group,
      initialOrder: matchedExercise.order,
      defaultWeightLbs: effectiveWeight,
      loadCatalog: () => this.deps.directClient.fetchExerciseCatalog(),
      loadRecent: () => this.deps.directClient.fetchRecentExercises(),
      entryId: matchedExercise.entryId,
      initialActivityId: matchedExercise.activityId,
      initialActivitySpecId: matchedExercise.categoryId,
      initialName: matchedExercise.name || item.name,
      initialMinutes: matchedExercise.minutes > 0 ? matchedExercise.minutes : (item.weight ?? 30),
      initialBurnedKcal: Math.abs(matchedExercise.calories || item.calories || 0),
      initialCalorieOverride: matchedExercise.extraInt !== 0,
      initialTime: matchedExercise.time || item.time || '',
      onRequestDelete: () => {
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
          servings,
          exercises,
          biometrics,
          notes,
        });
        const liveRowIdx =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: currentEntries,
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                mealGroups,
                targetKey: `exercise:${matchedExercise.entryId}`,
              });
        if (liveRowIdx >= 0) {
          void this.host.requestDeleteFoodRows(isoDate, [liveRowIdx]);
        }
      },
      onSubmit: async (payload) => {
        if (!this.guardEditableDay(isoDate)) return;
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
          servings,
          exercises,
          biometrics,
          notes,
        });
        const {
          servings: currentServings,
          exercises: currentExercises,
          biometrics: currentBiometrics,
          notes: currentNotes,
        } = currentEntries;
        const liveRowIndex =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: currentEntries,
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                mealGroups,
                targetKey: `exercise:${matchedExercise.entryId}`,
              });
        const groupChanged = payload.group !== matchedExercise.group;
        const targetOrder = groupChanged
          ? (computeNextGroupOrderForAllEntries(
              currentServings,
              currentExercises,
              currentNotes,
              payload.group,
              1,
              currentBiometrics
            )[0] ?? 1)
          : matchedExercise.order;
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const parsedTime = parseServingTimeParts(payload.time, matchedExercise.seconds ?? 0);
        const burnedMag = Math.max(0, Math.abs(payload.burnedKcal));
        const negativeCalories = burnedMag === 0 ? 0 : -burnedMag;
        const weightLbs = payload.weightLbs > 0 ? payload.weightLbs : effectiveWeight;
        if (weightLbs > 0) {
          this.host.setLastKnownWeightLbs(weightLbs);
        }

        const next = applyOptimisticEditExercise(currentSnapshot, currentExercises, {
          rowIndex: liveRowIndex,
          entryId: matchedExercise.entryId,
          updatedItem: {
            time: payload.time,
            meal: groupLabel,
            name: payload.name,
            weight: payload.minutes,
            weightType: item.weightType || 'min',
            calories: negativeCalories === 0 ? 0 : Math.round(negativeCalories * 10) / 10,
            calorieType: item.calorieType || currentSnapshot.calorieType || 'kcal',
          },
          updatedExercise: {
            activityId: payload.activityId,
            categoryId: payload.activitySpecId,
            extraInt: payload.calorieOverride ? 1 : 0,
            calories: negativeCalories,
            minutes: payload.minutes,
            name: payload.name,
            group: payload.group,
            order: targetOrder,
            time: payload.time,
            seconds: parsedTime?.second ?? 0,
            weight: weightLbs,
          },
        });
        this.deps.daySync.setCapturedExercises(isoDate, next.exercises);
        this.host.commitOptimisticDayState(isoDate, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: `Updating ${payload.name}…`,
          run: async (ctx) => {
            const realEntryId = ctx.resolveServingId(matchedExercise.entryId);
            await this.deps.directClient.editExercise({
              date,
              entryId: realEntryId,
              activityId: payload.activityId,
              activitySpecId: payload.activitySpecId,
              calorieOverride: payload.calorieOverride,
              calories: negativeCalories,
              minutes: payload.minutes,
              name: payload.name,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              weightLbs,
              field7: matchedExercise.field7,
              field8: matchedExercise.field8,
              source: matchedExercise.source,
              shortVal: matchedExercise.shortVal ?? 0,
            });
          },
        });

        this.host.showToast(`Updated ${payload.name}.`, 'success', 2200);
      },
    });
  }

  public openAddBiometricModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    if (!this.guardEditableDay(iso)) return;
    const snapshot = this.host.getDaySnapshot(iso) ?? null;
    const { servings, exercises, biometrics, notes } = readDayEntryCaches(this.deps.daySync, iso);
    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const defaultGroupIndex = resolveDefaultAddGroupIndex(
      mealGroups,
      explicitGroupName,
      this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null,
      this.deps.directClient.getContext().lastGroup
    );
    const initialOrder =
      computeNextGroupOrderForAllEntries(
        servings,
        exercises,
        notes,
        defaultGroupIndex,
        1,
        biometrics
      )[0] ?? 1;

    this.deps.dayBiometricModal.open({
      mode: 'add',
      date,
      theme: this.host.getTheme(),
      mealGroups,
      initialGroupIndex: defaultGroupIndex,
      initialOrder,
      loadCatalog: () => this.host.ensureBiometricCatalogLoaded(),
      loadRecent: () => this.deps.directClient.fetchRecentBiometrics(),
      onSubmit: async (payload) => {
        if (!this.guardEditableDay(iso)) return;
        const currentSnapshot =
          this.host.getDaySnapshot(iso) ?? this.host.buildEmptyDaySnapshot(iso);
        const {
          servings: currentServings,
          exercises: currentExercises,
          biometrics: currentBiometrics,
          notes: currentNotes,
        } = readDayEntryCaches(this.deps.daySync, iso);
        const targetOrder =
          computeNextGroupOrderForAllEntries(
            currentServings,
            currentExercises,
            currentNotes,
            payload.group,
            1,
            currentBiometrics
          )[0] ?? 1;
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const parsedTime = parseServingTimeParts(payload.time, 0);
        const tempBiometricId = createPendingServingId();
        const displayUnit = normalizeBiometricUnitLabel(payload.unitName);

        const optimisticItem: DayFoodItem = {
          kind: 'biometric',
          time: payload.time,
          meal: groupLabel,
          name: payload.metricName,
          weight: payload.amount,
          weightType: displayUnit,
          calories: null,
          calorieType: '',
        };
        const optimisticBiometric: DayBiometricRef = {
          entryId: tempBiometricId,
          userId: this.deps.directClient.getContext().userId ?? 0,
          metricId: payload.metricId,
          unitId: payload.unitId,
          amount: payload.amount,
          group: payload.group,
          order: targetOrder,
          time: payload.time,
          seconds: parsedTime?.second ?? 0,
          meta: null,
          externalId: null,
          source: null,
          shortVal: 0,
          extraIntObj: null,
          field9: 0,
          field10: 0,
        };

        const next = applyOptimisticAddBiometric(
          currentSnapshot,
          currentBiometrics,
          optimisticItem,
          optimisticBiometric
        );
        this.deps.daySync.setCapturedBiometrics(iso, next.biometrics);
        this.host.commitOptimisticDayState(iso, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: `Adding ${payload.metricName}…`,
          run: async (ctx) => {
            const added = await this.deps.directClient.addBiometric({
              date,
              metricId: payload.metricId,
              unitId: payload.unitId,
              amount: payload.amount,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
            });
            ctx.registerReconciledServingId(tempBiometricId, added.entryId);
            replaceTempEntryIdInCache(
              this.deps.daySync,
              'biometric',
              iso,
              tempBiometricId,
              added.entryId
            );
          },
        });

        this.host.showToast(
          `Added ${payload.metricName} (${formatCompactMetric(payload.amount)}${displayUnit ? ` ${displayUnit}` : ''}).`,
          'success',
          2400
        );
      },
    });
  }

  public async openEditBiometricForRow(isoDate: string, rowIndex: number): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'biometric') return;

    const { servings, exercises, biometrics, notes, profilesById, biometricCatalog } =
      await this.host.ensureDayEntriesAndProfilesForIso(isoDate, date);

    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: [rowIndex],
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      biometricCatalog,
      mealGroupIndexByName: buildMealGroupIndexByName(mealGroups),
    });
    const matchedEntry = matchedMap.get(rowIndex);
    if (!matchedEntry || matchedEntry.kind !== 'biometric') {
      this.host.showToast(
        'Could not locate this biometric ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }
    const matchedBiometric = matchedEntry.biometric;
    const catalogMetric = biometricCatalog?.metricsById[matchedBiometric.metricId] ?? null;
    const catalogUnit =
      catalogMetric?.units.find((u) => u.unitId === matchedBiometric.unitId) ?? null;
    const resolvedMetricName =
      catalogMetric?.name || item.name || `Biometric #${matchedBiometric.metricId}`;
    const resolvedUnitName = normalizeBiometricUnitLabel(
      catalogUnit?.name || item.weightType || ''
    );

    this.deps.dayBiometricModal.open({
      mode: 'edit',
      date,
      theme: this.host.getTheme(),
      mealGroups,
      initialGroupIndex: matchedBiometric.group,
      initialOrder: matchedBiometric.order,
      loadCatalog: () => this.host.ensureBiometricCatalogLoaded(),
      loadRecent: () => this.deps.directClient.fetchRecentBiometrics(),
      entryId: matchedBiometric.entryId,
      initialMetricId: matchedBiometric.metricId,
      initialMetricName: resolvedMetricName,
      initialUnitId: matchedBiometric.unitId,
      initialUnitName: resolvedUnitName,
      initialAmount: matchedBiometric.amount,
      initialTime: matchedBiometric.time || item.time || '',
      onRequestDelete: () => {
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
          servings,
          exercises,
          biometrics,
          notes,
        });
        const liveRowIdx =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: currentEntries,
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                biometricCatalog,
                mealGroups,
                targetKey: `biometric:${matchedBiometric.entryId}`,
              });
        if (liveRowIdx >= 0) {
          void this.host.requestDeleteFoodRows(isoDate, [liveRowIdx]);
        }
      },
      onSubmit: async (payload) => {
        if (!this.guardEditableDay(isoDate)) return;
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
          servings,
          exercises,
          biometrics,
          notes,
        });
        const {
          servings: currentServings,
          exercises: currentExercises,
          biometrics: currentBiometrics,
          notes: currentNotes,
        } = currentEntries;
        const liveRowIndex =
          currentSnapshot === snapshot
            ? rowIndex
            : resolveLiveRowIndexForEntryKey({
                snapshot: currentSnapshot,
                entries: currentEntries,
                profilesById: this.host.getDayNutrientProfiles().get(isoDate) ?? profilesById,
                biometricCatalog,
                mealGroups,
                targetKey: `biometric:${matchedBiometric.entryId}`,
              });
        const groupChanged = payload.group !== matchedBiometric.group;
        const targetOrder = groupChanged
          ? (computeNextGroupOrderForAllEntries(
              currentServings,
              currentExercises,
              currentNotes,
              payload.group,
              1,
              currentBiometrics
            )[0] ?? 1)
          : matchedBiometric.order;
        const groupLabel = mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const parsedTime = parseServingTimeParts(payload.time, matchedBiometric.seconds ?? 0);
        const displayUnit = normalizeBiometricUnitLabel(payload.unitName);

        const next = applyOptimisticEditBiometric(currentSnapshot, currentBiometrics, {
          rowIndex: liveRowIndex,
          entryId: matchedBiometric.entryId,
          updatedItem: {
            time: payload.time,
            meal: groupLabel,
            name: payload.metricName,
            weight: payload.amount,
            weightType: displayUnit,
          },
          updatedBiometric: {
            metricId: payload.metricId,
            unitId: payload.unitId,
            amount: payload.amount,
            group: payload.group,
            order: targetOrder,
            time: payload.time,
            seconds: parsedTime?.second ?? 0,
          },
        });
        this.deps.daySync.setCapturedBiometrics(isoDate, next.biometrics);
        this.host.commitOptimisticDayState(isoDate, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: `Updating ${payload.metricName}…`,
          run: async (ctx) => {
            const realEntryId = ctx.resolveServingId(matchedBiometric.entryId);
            await this.deps.directClient.editBiometric({
              date,
              entryId: realEntryId,
              metricId: payload.metricId,
              unitId: payload.unitId,
              amount: payload.amount,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              meta: matchedBiometric.meta,
              externalId: matchedBiometric.externalId,
              source: matchedBiometric.source,
              shortVal: matchedBiometric.shortVal ?? 0,
              extraIntObj: matchedBiometric.extraIntObj,
              field9: matchedBiometric.field9,
              field10: matchedBiometric.field10,
            });
          },
        });

        this.host.showToast(`Updated ${payload.metricName}.`, 'success', 2200);
      },
    });
  }
}
