// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP coordinator managing Day View entry deletion, copy/paste diary
 * clipboard (food, exercise, biometric, note), Move-to-Group and Copy-to-Date
 * modals, and drag-and-drop intra/cross-group reordering via `DaySyncQueue`.
 * Docs:
 * - MDN Drag and Drop API: https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API
 * - TypeScript Narrowing: https://www.typescriptlang.org/docs/handbook/2/narrowing.html
 */

import {
  CachedFoodNutrientProfile,
  FoodNutrientCachePort,
} from '../../infrastructure/foodNutrientCache.ts';
import { runWithConcurrency } from '../../shared/concurrency.ts';
import {
  CalendarDate,
  formatShortDisplayDate,
  parseIsoDateKey,
  toIsoDateKey,
} from '../calendarPanel.ts';
import { DayDeleteConfirmItem, DayDeleteConfirmModalPort } from '../dayEditFoodModal.ts';
import {
  BiometricClipboardEntry,
  buildClipboardSummaryLabel,
  buildDayOrderedEntryRefs,
  computeNextGroupOrderForAllEntries,
  computeUnifiedReorderedGroupUpdates,
  DayClipboardEntry,
  DayClipboardMode,
  DropInsertPosition,
  ExerciseClipboardEntry,
  FoodClipboardEntry,
  FoodClipboardState,
  formatHmsHhMm,
  getClipboardCutSourceKeysForIso,
  isClipboardCutMode,
  matchDayRowsToOrderedEntries,
  NoteClipboardEntry,
  parseServingTimeParts,
  ResolvedServingHms,
  resolvePastedTimestamp,
  resolvePasteEntryTargetGroup,
  shouldPreserveOriginalGroupsOnPaste,
  UnifiedOrderChange,
} from '../dayServingTransfer.ts';
import { CronometerDaySyncPort, DayDiarySnapshot, DayFoodItem } from '../daySyncController.ts';
import {
  applyOptimisticAddBiometric,
  applyOptimisticAddExercise,
  applyOptimisticAddFood,
  applyOptimisticAddNote,
  applyOptimisticDeleteEntries,
  applyOptimisticEditBiometric,
  applyOptimisticEditExercise,
  applyOptimisticEditFood,
  applyOptimisticEditNote,
  applyOptimisticMoveOrReorderEntries,
  createPendingServingId,
  DaySyncQueuePort,
  isPendingServingId,
  matchReconciledServerServingId,
} from '../daySyncQueue.ts';
import { DayTimestampModalPort } from '../dayTimestampModal.ts';
import { DayTransferFoodModalPort, DayTransferPreviewItem } from '../dayTransferFoodModal.ts';
import { DayViewPort, formatCompactMetric } from '../dayView.ts';
import {
  buildDayMealGroupOptions,
  computeFoodServingPreview,
  CronometerDirectClientPort,
} from '../directApiClient.ts';
import { BiometricCatalogData, normalizeBiometricUnitLabel } from '../directRpcProtocol.ts';
import {
  DayBiometricRef,
  DayExerciseRef,
  DayNoteRef,
  DayOrderedEntryRef,
  DayServingRef,
} from '../nutrientEngine.ts';
import { ThemeMode, ToastTone } from '../types.ts';
import { DayEntriesAndProfilesResult } from './dayEntryCrudCoordinator.ts';
import {
  buildDayMealGroupOptionsWithDom,
  buildMealGroupIndexByName,
  buildUpdateOrdersPayload,
  describeMatchedEntryKinds,
  formatFoodRowAmountLabel,
  formatOptimisticTime,
  mapLiveRowIndicesByEntryKey,
  parseAmountLabelParts,
  readDayEntryCaches,
  replaceTempEntryIdInCache,
  resolveMealGroupOptionByName,
  writeDayEntryCaches,
} from './dayEntryHelpers.ts';

const BULK_RPC_CONCURRENCY = 3;

export interface DayTransferDeps {
  directClient: CronometerDirectClientPort;
  daySync: CronometerDaySyncPort;
  syncQueue: DaySyncQueuePort;
  foodNutrientCache: FoodNutrientCachePort;
  dayView: DayViewPort;
  dayDeleteConfirmModal: DayDeleteConfirmModalPort;
  dayTimestampModal: DayTimestampModalPort;
  dayTransferFoodModal: DayTransferFoodModalPort;
}

export interface DayTransferHost {
  getTheme(): ThemeMode;
  getKnownDiaryGroups(): string[];
  getKnownDiaryGroupOffset?(): 0 | 1 | null;
  getDaySnapshot(isoDate: string): DayDiarySnapshot | undefined;
  isDayComplete?(isoDate: string): boolean;
  getDayNutrientProfiles(): Map<string, Map<number, CachedFoodNutrientProfile>>;
  captureKnownDiaryGroups(groups: string[], persist: boolean): void;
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
  renderWorkbenchAndDayView(): void;
  showToast(message: string, tone?: ToastTone, duration?: number, bottomOffset?: string): void;
}

interface ResolvedMatchedEntries {
  servings: DayServingRef[];
  exercises: DayExerciseRef[];
  biometrics: DayBiometricRef[];
  notes: DayNoteRef[];
  biometricCatalog: BiometricCatalogData | null;
  mealGroups: ReturnType<typeof buildDayMealGroupOptions>;
  paired: Array<{
    rowIndex: number;
    item: DayFoodItem;
    entry: DayOrderedEntryRef;
  }>;
}

/**
 * Coordinates Day View delete confirmation, 4-kind diary clipboard (copy/paste),
 * Move-to-Group, Copy-to-Date, and drag-and-drop reordering.
 */
export class DayTransferCoordinator {
  private readonly deps: DayTransferDeps;
  private readonly host: DayTransferHost;

  private foodClipboard: FoodClipboardState | null = null;

  constructor(deps: DayTransferDeps, host: DayTransferHost) {
    this.deps = deps;
    this.host = host;
  }

  public getClipboardCount(): number {
    return this.foodClipboard?.entries.length ?? 0;
  }

  public getClipboardMode(): DayClipboardMode {
    return isClipboardCutMode(this.foodClipboard) ? 'cut' : 'copy';
  }

  public getClipboardSummary(): string {
    return buildClipboardSummaryLabel(this.foodClipboard);
  }

  public shouldPreserveOriginalGroupsOnPaste(targetIsoDate: string): boolean {
    return shouldPreserveOriginalGroupsOnPaste(this.foodClipboard, targetIsoDate);
  }

  /**
   * Resolves live Day View row indices currently armed for a Cut operation on `isoDate`
   * so Day View can render a subtle dimmed/dashed visual indicator.
   */
  public getCutRowIndicesForIso(isoDate: string): ReadonlySet<number> {
    const cutKeys = getClipboardCutSourceKeysForIso(this.foodClipboard, isoDate);
    if (cutKeys.size === 0) return new Set<number>();

    const snapshot = this.host.getDaySnapshot(isoDate);
    const date = parseIsoDateKey(isoDate);
    if (!snapshot || !date || snapshot.foods.length === 0) return new Set<number>();

    const entries = readDayEntryCaches(this.deps.daySync, isoDate);
    const mealGroups = buildDayMealGroupOptionsWithDom(
      date,
      snapshot,
      entries.servings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const liveIndexByKey = mapLiveRowIndicesByEntryKey({
      snapshot,
      entries,
      profilesById: this.host.getDayNutrientProfiles().get(isoDate),
      mealGroups,
    });

    const indices = new Set<number>();
    for (const key of cutKeys) {
      const idx = liveIndexByKey.get(key);
      if (idx !== undefined) {
        indices.add(idx);
      }
    }
    return indices;
  }

  private isDayMarkedComplete(isoDate: string): boolean {
    return (
      Boolean(this.host.isDayComplete?.(isoDate)) ||
      this.deps.daySync.getCapturedComplete?.(isoDate) === true
    );
  }

  private guardEditableDay(isoDate: string): boolean {
    if (this.isDayMarkedComplete(isoDate)) {
      this.host.showToast(
        'This day is marked complete. Mark it incomplete to make edits.',
        'info',
        3000
      );
      return false;
    }
    return true;
  }

  private async resolveMatchedEditableEntries(
    isoDate: string,
    date: CalendarDate,
    rowIndices: number[]
  ): Promise<ResolvedMatchedEntries | null> {
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!snapshot) return null;

    const validIndices = Array.from(
      new Set(
        rowIndices.filter((idx) => {
          if (!Number.isInteger(idx) || idx < 0 || idx >= snapshot.foods.length) return false;
          const kind = snapshot.foods[idx].kind ?? 'food';
          return kind === 'food' || kind === 'exercise' || kind === 'biometric' || kind === 'note';
        })
      )
    ).sort((a, b) => a - b);
    if (validIndices.length === 0) return null;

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
      rowIndices: validIndices,
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      biometricCatalog,
      mealGroupIndexByName: buildMealGroupIndexByName(mealGroups),
    });

    const paired: ResolvedMatchedEntries['paired'] = [];
    const seenKeys = new Set<string>();
    for (const rowIndex of validIndices) {
      const entry = matchedMap.get(rowIndex);
      if (!entry || seenKeys.has(entry.key)) continue;
      seenKeys.add(entry.key);
      paired.push({ rowIndex, item: snapshot.foods[rowIndex], entry });
    }

    if (paired.length === 0) {
      this.host.showToast(
        'Could not match selected diary items with Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return null;
    }

    return { servings, exercises, biometrics, notes, biometricCatalog, mealGroups, paired };
  }

  public async requestDeleteFoodRows(
    isoDate: string,
    rowIndices: number[],
    options?: {
      heading?: string;
      confirmLabel?: string;
      deletingLabel?: string;
      toastVerb?: string;
    }
  ): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot) return;

    const resolved = await this.resolveMatchedEditableEntries(isoDate, date, rowIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const foodsToDelete: DayServingRef[] = [];
    const exercisesToDelete: DayExerciseRef[] = [];
    const biometricsToDelete: DayBiometricRef[] = [];
    const notesToDelete: DayNoteRef[] = [];
    const deleteRowIndices: number[] = [];

    for (const { rowIndex, entry } of resolved.paired) {
      deleteRowIndices.push(rowIndex);
      if (entry.kind === 'food') foodsToDelete.push(entry.serving);
      else if (entry.kind === 'exercise') exercisesToDelete.push(entry.exercise);
      else if (entry.kind === 'biometric') biometricsToDelete.push(entry.biometric);
      else notesToDelete.push(entry.note);
    }

    const totalCount =
      foodsToDelete.length +
      exercisesToDelete.length +
      biometricsToDelete.length +
      notesToDelete.length;
    if (totalCount === 0) return;

    const { onlyFoods, onlyExercises, onlyBiometrics, onlyNotes } = describeMatchedEntryKinds(
      resolved.paired.map((p) => p.entry)
    );

    const heading = onlyFoods
      ? totalCount === 1
        ? 'Delete Food Serving?'
        : `Delete ${totalCount} Food Servings?`
      : onlyExercises
        ? totalCount === 1
          ? 'Delete Exercise?'
          : `Delete ${totalCount} Exercises?`
        : onlyBiometrics
          ? totalCount === 1
            ? 'Delete Biometric?'
            : `Delete ${totalCount} Biometrics?`
          : onlyNotes
            ? totalCount === 1
              ? 'Delete Note?'
              : `Delete ${totalCount} Notes?`
            : `Delete ${totalCount} Diary Items?`;

    const confirmItems: DayDeleteConfirmItem[] = resolved.paired.map(({ item, entry }) => {
      if (entry.kind === 'note') {
        return {
          foodName: item.name || entry.note.text || 'Note',
          amountLabel: 'Note',
          caloriesLabel: item.time || entry.note.time || '',
          groupLabel: item.meal.trim(),
        };
      }
      if (entry.kind === 'exercise') {
        const mins = item.weight ?? entry.exercise.minutes;
        const kcal = item.calories ?? entry.exercise.calories;
        return {
          foodName: item.name || entry.exercise.name || 'Exercise',
          amountLabel: `${formatCompactMetric(mins)} ${item.weightType || 'min'}`,
          caloriesLabel: `${formatCompactMetric(kcal)} ${item.calorieType || 'kcal'}`,
          groupLabel: item.meal.trim(),
        };
      }
      if (entry.kind === 'biometric') {
        const catalogMetric = resolved.biometricCatalog?.metricsById[entry.biometric.metricId];
        const catalogUnit =
          catalogMetric?.units.find((u) => u.unitId === entry.biometric.unitId) ?? null;
        const val = item.weight ?? entry.biometric.amount;
        const unitLabel = item.weightType || catalogUnit?.name || '';
        return {
          foodName: item.name || catalogMetric?.name || 'Biometric',
          amountLabel: `${formatCompactMetric(val)}${unitLabel ? ` ${unitLabel}` : ''}`,
          caloriesLabel: item.time || entry.biometric.time || '',
          groupLabel: item.meal.trim(),
        };
      }
      const amountLabel =
        item.weight !== null
          ? `${formatCompactMetric(item.weight)}${item.weightType ? ` ${item.weightType}` : ''}`
          : '';
      const caloriesLabel =
        item.calories !== null
          ? `${formatCompactMetric(item.calories)}${item.calorieType ? ` ${item.calorieType}` : ' kcal'}`
          : '';
      return {
        foodName: item.name || 'Food',
        amountLabel,
        caloriesLabel,
        groupLabel: item.meal.trim(),
      };
    });

    this.deps.dayDeleteConfirmModal.open({
      date,
      theme: this.host.getTheme(),
      heading: options?.heading || heading,
      confirmLabel: options?.confirmLabel,
      deletingLabel: options?.deletingLabel,
      items: confirmItems,
      onConfirm: async () => {
        if (!this.guardEditableDay(isoDate)) return;
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
          servings: resolved.servings,
          exercises: resolved.exercises,
          biometrics: resolved.biometrics,
          notes: resolved.notes,
        });
        const liveRowIndices =
          currentSnapshot === snapshot
            ? deleteRowIndices
            : (() => {
                const liveMap = mapLiveRowIndicesByEntryKey({
                  snapshot: currentSnapshot,
                  entries: currentEntries,
                  profilesById: this.host.getDayNutrientProfiles().get(isoDate),
                  biometricCatalog: resolved.biometricCatalog,
                  mealGroups: resolved.mealGroups,
                });
                const matched: number[] = [];
                for (const { entry } of resolved.paired) {
                  const idx = liveMap.get(entry.key);
                  if (idx !== undefined) matched.push(idx);
                }
                return matched;
              })();

        const next = applyOptimisticDeleteEntries(
          currentSnapshot,
          currentEntries,
          {
            rowIndices: liveRowIndices,
            servingIds: foodsToDelete.map((s) => s.servingId),
            exerciseIds: exercisesToDelete.map((ex) => ex.entryId),
            biometricIds: biometricsToDelete.map((b) => b.entryId),
            noteIds: notesToDelete.map((n) => n.entryId),
          }
        );
        this.deps.dayView.runSelectCommand?.('none');
        if (this.foodClipboard && this.foodClipboard.sourceIsoDate === isoDate && isClipboardCutMode(this.foodClipboard)) {
          const deletedKeys = new Set<string>([
            ...foodsToDelete.map((s) => `food:${s.servingId}`),
            ...exercisesToDelete.map((ex) => `exercise:${ex.entryId}`),
            ...biometricsToDelete.map((b) => `biometric:${b.entryId}`),
            ...notesToDelete.map((n) => `note:${n.entryId}`),
          ]);
          const remainingEntries = this.foodClipboard.entries.filter((entry) => {
            if (!entry.sourceEntryId) return true;
            return !deletedKeys.has(`${entry.kind ?? 'food'}:${entry.sourceEntryId}`);
          });
          this.foodClipboard =
            remainingEntries.length > 0
              ? { ...this.foodClipboard, entries: remainingEntries }
              : null;
        }
        writeDayEntryCaches(this.deps.daySync, isoDate, {
          exercises: next.exercises,
          biometrics: next.biometrics,
          notes: next.notes,
        });
        this.host.commitOptimisticDayState(isoDate, next.snapshot, next.servings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label:
            totalCount === 1
              ? `Deleting ${confirmItems[0].foodName}…`
              : onlyFoods
                ? `Deleting ${totalCount} servings…`
                : onlyExercises
                  ? `Deleting ${totalCount} exercises…`
                  : onlyBiometrics
                    ? `Deleting ${totalCount} biometrics…`
                    : onlyNotes
                      ? `Deleting ${totalCount} notes…`
                      : `Deleting ${totalCount} items…`,
          run: async (ctx) => {
            const deleteTasks: Array<() => Promise<void>> = [
              ...foodsToDelete.map((serving) => async () => {
                const realId = ctx.resolveServingId(serving.servingId);
                await this.deps.directClient.removeFoodServing(realId);
              }),
              ...exercisesToDelete.map((exercise) => async () => {
                const realId = ctx.resolveServingId(exercise.entryId);
                await this.deps.directClient.removeExercise(realId);
              }),
              ...biometricsToDelete.map((biometric) => async () => {
                const realId = ctx.resolveServingId(biometric.entryId);
                await this.deps.directClient.removeMeasurement(realId);
              }),
              ...notesToDelete.map((note) => async () => {
                const realId = ctx.resolveServingId(note.entryId);
                await this.deps.directClient.removeDiaryNote(realId);
              }),
            ];
            const settled = await runWithConcurrency(
              deleteTasks,
              BULK_RPC_CONCURRENCY,
              (task) => task()
            );
            const firstRejected = settled.find((r) => r.status === 'rejected');
            if (firstRejected) {
              throw firstRejected.reason;
            }
          },
        });

        const deletedSummary =
          totalCount === 1
            ? confirmItems[0].foodName
            : onlyFoods
              ? `${totalCount} food servings`
              : onlyExercises
                ? `${totalCount} exercises`
                : onlyBiometrics
                  ? `${totalCount} biometrics`
                  : onlyNotes
                    ? `${totalCount} notes`
                    : `${totalCount} diary items`;
        const toastVerb = options?.toastVerb || 'Deleted';
        this.host.showToast(`${toastVerb} ${deletedSummary}.`, 'success', 2400);
      },
    });
  }

  /** Copies every editable diary entry on `isoDate` into the diary clipboard. */
  public async copyEntireDayToClipboard(isoDate: string): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot || snapshot.foods.length === 0) {
      this.host.showToast(
        date ? `No diary items to copy on ${formatShortDisplayDate(date)}.` : 'No diary items to copy.',
        'info',
        2200
      );
      return;
    }
    const allIndices = snapshot.foods.map((_, idx) => idx);
    await this.copyFoodRowsToClipboard(isoDate, allIndices);
  }

  /** Opens a confirmation dialog to remove every diary entry on `isoDate`. */
  public async requestClearEntireDay(isoDate: string): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot || snapshot.foods.length === 0) {
      this.host.showToast(
        date ? `${formatShortDisplayDate(date)} is already empty.` : 'Day is already empty.',
        'info',
        2200
      );
      return;
    }
    const allIndices = snapshot.foods.map((_, idx) => idx);
    await this.requestDeleteFoodRows(isoDate, allIndices, {
      heading: `Clear Entire Day (${formatShortDisplayDate(date)})?`,
      confirmLabel: `Clear Day (${allIndices.length})`,
      deletingLabel: 'Clearing…',
      toastVerb: 'Cleared',
    });
  }

  /**
   * Opens the keyboard-first Add Timestamp modal for the selected diary rows
   * (defaulting to the nearest 5-minute mark with 1-click 10-minute preset buttons),
   * then stamps all matched entries optimistically and syncs via `DaySyncQueue`.
   */
  public async addRoundedTimestampToRows(
    isoDate: string,
    rowIndices: number[],
    now: Date = new Date()
  ): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate);
    if (!date || !snapshot) return;

    const resolved = await this.resolveMatchedEditableEntries(isoDate, date, rowIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const { itemNounSingular, itemNounPlural } = describeMatchedEntryKinds(
      resolved.paired.map((p) => p.entry)
    );
    const singleExistingTime =
      resolved.paired.length === 1 ? (resolved.paired[0].item.time || '').trim() : '';

    this.deps.dayTimestampModal.open({
      date,
      theme: this.host.getTheme(),
      itemCount: resolved.paired.length,
      itemNounSingular,
      itemNounPlural,
      now,
      initialTime: singleExistingTime || undefined,
      onConfirm: (hms) => {
        this.applyTimestampToMatchedEntries(isoDate, date, snapshot, resolved, hms);
      },
    });
  }

  private applyTimestampToMatchedEntries(
    isoDate: string,
    date: CalendarDate,
    fallbackSnapshot: DayDiarySnapshot,
    resolved: ResolvedMatchedEntries,
    hms: ResolvedServingHms
  ): void {
    if (!this.guardEditableDay(isoDate)) return;
    const timeStr = formatHmsHhMm(hms);

    let workingSnapshot = this.host.getDaySnapshot(isoDate) ?? fallbackSnapshot;
    const initialEntries = readDayEntryCaches(this.deps.daySync, isoDate, {
      servings: resolved.servings,
      exercises: resolved.exercises,
      biometrics: resolved.biometrics,
      notes: resolved.notes,
    });
    let workingServings = initialEntries.servings;
    let workingExercises = initialEntries.exercises;
    let workingBiometrics = initialEntries.biometrics;
    let workingNotes = initialEntries.notes;

    const liveIndexByKey =
      workingSnapshot === fallbackSnapshot
        ? null
        : mapLiveRowIndicesByEntryKey({
            snapshot: workingSnapshot,
            entries: initialEntries,
            profilesById: this.host.getDayNutrientProfiles().get(isoDate),
            biometricCatalog: resolved.biometricCatalog,
            mealGroups: resolved.mealGroups,
          });

    for (const { rowIndex, entry } of resolved.paired) {
      const liveRowIndex = liveIndexByKey ? (liveIndexByKey.get(entry.key) ?? -1) : rowIndex;
      if (entry.kind === 'food') {
        const next = applyOptimisticEditFood(workingSnapshot, workingServings, {
          rowIndex: liveRowIndex,
          servingId: entry.serving.servingId,
          updatedItem: { time: timeStr },
          updatedServing: { time: timeStr, seconds: hms.second },
        });
        workingSnapshot = next.snapshot;
        workingServings = next.servings;
      } else if (entry.kind === 'exercise') {
        const next = applyOptimisticEditExercise(workingSnapshot, workingExercises, {
          rowIndex: liveRowIndex,
          entryId: entry.exercise.entryId,
          updatedItem: { time: timeStr },
          updatedExercise: { time: timeStr, seconds: hms.second },
        });
        workingSnapshot = next.snapshot;
        workingExercises = next.exercises;
      } else if (entry.kind === 'biometric') {
        const next = applyOptimisticEditBiometric(workingSnapshot, workingBiometrics, {
          rowIndex: liveRowIndex,
          entryId: entry.biometric.entryId,
          updatedItem: { time: timeStr },
          updatedBiometric: { time: timeStr, seconds: hms.second },
        });
        workingSnapshot = next.snapshot;
        workingBiometrics = next.biometrics;
      } else {
        const next = applyOptimisticEditNote(workingSnapshot, workingNotes, {
          rowIndex: liveRowIndex,
          entryId: entry.note.entryId,
          updatedItem: { time: timeStr },
          updatedNote: { time: timeStr, seconds: hms.second },
        });
        workingSnapshot = next.snapshot;
        workingNotes = next.notes;
      }
    }

    writeDayEntryCaches(this.deps.daySync, isoDate, {
      exercises: workingExercises,
      biometrics: workingBiometrics,
      notes: workingNotes,
    });
    this.host.commitOptimisticDayState(isoDate, workingSnapshot, workingServings);

    const paired = resolved.paired;
    const { itemNounSingular, itemNounPlural } = describeMatchedEntryKinds(
      paired.map((p) => p.entry)
    );
    const noun = paired.length === 1 ? itemNounSingular : itemNounPlural;

    this.deps.syncQueue.enqueue({
      isoDate,
      label: `Setting timestamp ${timeStr} on ${paired.length} ${noun}…`,
      run: async (ctx) => {
        const settled = await runWithConcurrency(
          paired,
          BULK_RPC_CONCURRENCY,
          async ({ item, entry }) => {
            if (entry.kind === 'food') {
              const s = entry.serving;
              const realServingId = ctx.resolveServingId(s.servingId);
              await this.deps.directClient.editFoodServing({
                date,
                servingId: realServingId,
                foodId: s.foodId,
                foodName: item.name || `Food #${s.foodId}`,
                measure: null,
                measureId: s.measureId,
                quantity: s.quantity,
                hour: hms.hour,
                minute: hms.minute,
                second: hms.second,
                group: s.group,
                order: s.order,
                translationId: s.translationId ?? 0,
                shortVal: s.shortVal,
                flag1: s.flag1,
                flag2: s.flag2,
              });
            } else if (entry.kind === 'exercise') {
              const ex = entry.exercise;
              const realEntryId = ctx.resolveServingId(ex.entryId);
              await this.deps.directClient.editExercise({
                date,
                entryId: realEntryId,
                activityId: ex.activityId,
                activitySpecId: ex.categoryId,
                calorieOverride: ex.extraInt !== 0,
                calories: ex.calories,
                minutes: ex.minutes,
                name: ex.name,
                group: ex.group,
                order: ex.order,
                hour: hms.hour,
                minute: hms.minute,
                second: hms.second,
                weightLbs: ex.weight,
                field7: ex.field7,
                field8: ex.field8,
                source: ex.source,
                shortVal: ex.shortVal ?? 0,
              });
            } else if (entry.kind === 'biometric') {
              const bio = entry.biometric;
              const realEntryId = ctx.resolveServingId(bio.entryId);
              await this.deps.directClient.editBiometric({
                date,
                entryId: realEntryId,
                metricId: bio.metricId,
                unitId: bio.unitId,
                amount: bio.amount,
                group: bio.group,
                order: bio.order,
                hour: hms.hour,
                minute: hms.minute,
                second: hms.second,
                meta: bio.meta,
                externalId: bio.externalId,
                source: bio.source,
                shortVal: bio.shortVal ?? 0,
                extraIntObj: bio.extraIntObj,
                field9: bio.field9,
                field10: bio.field10,
              });
            } else {
              const n = entry.note;
              const realNoteId = ctx.resolveServingId(n.entryId);
              await this.deps.directClient.saveDiaryNote({
                date,
                noteId: realNoteId,
                text: n.text,
                group: n.group,
                order: n.order,
                hour: hms.hour,
                minute: hms.minute,
                second: hms.second,
                deleteExistingPhoto: false,
              });
            }
          }
        );
        const firstRejected = settled.find((r) => r.status === 'rejected');
        if (firstRejected) {
          throw firstRejected.reason;
        }
      },
    });

    this.host.showToast(
      `Set timestamp ${timeStr} on ${paired.length} ${noun}.`,
      'success',
      2400
    );
  }

  public async cutFoodRowsToClipboard(
    isoDate: string,
    rowIndices: number[],
    sourceGroupName?: string
  ): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    await this.copyFoodRowsToClipboard(isoDate, rowIndices, sourceGroupName, 'cut');
  }

  public async copyFoodRowsToClipboard(
    isoDate: string,
    rowIndices: number[],
    sourceGroupName?: string,
    mode: DayClipboardMode = 'copy'
  ): Promise<void> {
    if (mode === 'cut' && !this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    if (!date) return;
    const resolved = await this.resolveMatchedEditableEntries(isoDate, date, rowIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const entries: DayClipboardEntry[] = resolved.paired.map(({ item, entry }) => {
      if (entry.kind === 'note') {
        const noteEntry: NoteClipboardEntry = {
          kind: 'note',
          text: entry.note.text || item.name || '',
          metadata: entry.note.metadata ?? null,
          group: entry.note.group,
          groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
          time: entry.note.time || item.time || '',
          seconds: entry.note.seconds ?? 0,
          sourceEntryId: entry.note.entryId,
        };
        return noteEntry;
      }
      if (entry.kind === 'exercise') {
        const exerciseEntry: ExerciseClipboardEntry = {
          kind: 'exercise',
          activityId: entry.exercise.activityId,
          activitySpecId: entry.exercise.categoryId,
          calorieOverride: entry.exercise.extraInt !== 0,
          calories: entry.exercise.calories,
          minutes: entry.exercise.minutes,
          name: entry.exercise.name || item.name || 'Exercise',
          weightLbs: entry.exercise.weight,
          group: entry.exercise.group,
          groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
          time: entry.exercise.time || item.time || '',
          seconds: entry.exercise.seconds ?? 0,
          source: entry.exercise.source,
          shortVal: entry.exercise.shortVal ?? null,
          field7: entry.exercise.field7,
          field8: entry.exercise.field8,
          sourceEntryId: entry.exercise.entryId,
        };
        return exerciseEntry;
      }
      if (entry.kind === 'biometric') {
        const catalogMetric = resolved.biometricCatalog?.metricsById[entry.biometric.metricId];
        const catalogUnit =
          catalogMetric?.units.find((u) => u.unitId === entry.biometric.unitId) ?? null;
        const bioEntry: BiometricClipboardEntry = {
          kind: 'biometric',
          metricId: entry.biometric.metricId,
          metricName:
            item.name || catalogMetric?.name || `Biometric #${entry.biometric.metricId}`,
          unitId: entry.biometric.unitId,
          unitName: normalizeBiometricUnitLabel(item.weightType || catalogUnit?.name || ''),
          amount: entry.biometric.amount,
          group: entry.biometric.group,
          groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
          time: entry.biometric.time || item.time || '',
          seconds: entry.biometric.seconds ?? 0,
          meta: entry.biometric.meta,
          externalId: entry.biometric.externalId,
          source: entry.biometric.source,
          shortVal: entry.biometric.shortVal ?? null,
          extraIntObj: entry.biometric.extraIntObj ?? null,
          field9: entry.biometric.field9 ?? 0,
          field10: entry.biometric.field10 ?? 0,
          sourceEntryId: entry.biometric.entryId,
        };
        return bioEntry;
      }
      const foodEntry: FoodClipboardEntry = {
        kind: 'food',
        foodId: entry.serving.foodId,
        foodName: item.name || `Food #${entry.serving.foodId}`,
        measureId: entry.serving.measureId,
        quantity: entry.serving.quantity,
        amountLabel: formatFoodRowAmountLabel(item),
        group: entry.serving.group,
        groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
        time: entry.serving.time || item.time || '',
        seconds: entry.serving.seconds ?? 0,
        translationId: entry.serving.translationId ?? 0,
        sourceEntryId: entry.serving.servingId,
      };
      return foodEntry;
    });

    const distinctGroups = new Set(entries.map((e) => e.group));
    const singleGroupIndex = distinctGroups.size === 1 ? entries[0].group : null;
    const singleGroupLabel =
      singleGroupIndex !== null ? entries[0].groupLabel || sourceGroupName?.trim() || '' : '';

    this.foodClipboard = {
      mode,
      sourceIsoDate: isoDate,
      sourceGroupIndex: singleGroupIndex,
      sourceGroupLabel: singleGroupLabel,
      entries,
      copiedAtMs: Date.now(),
    };

    this.host.renderWorkbenchAndDayView();

    const summary = buildClipboardSummaryLabel(this.foodClipboard);
    if (mode === 'cut') {
      this.host.showToast(
        `Cut ${summary}. Press Ctrl+V to move (source items will be removed on paste).`,
        'success',
        3000
      );
    } else {
      this.host.showToast(`Copied ${summary}. Press Ctrl+V to paste.`, 'success', 2600);
    }
  }

  public async pasteFoodClipboard(isoDate: string, targetGroupName?: string): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const clipboard = this.foodClipboard;
    if (!clipboard || clipboard.entries.length === 0) {
      this.host.showToast('Diary clipboard is empty.', 'info', 2200);
      return;
    }
    const targetDate = parseIsoDateKey(isoDate);
    if (!targetDate) return;

    let workingSnapshot =
      this.host.getDaySnapshot(isoDate) ?? this.host.buildEmptyDaySnapshot(isoDate);
    let {
      servings: workingServings,
      exercises: workingExercises,
      biometrics: workingBiometrics,
      notes: workingNotes,
    } = readDayEntryCaches(this.deps.daySync, isoDate);
    if (
      (workingServings.length === 0 && workingSnapshot.foodCount > 0) ||
      (workingExercises.length === 0 && workingSnapshot.exerciseCount > 0) ||
      (workingBiometrics.length === 0 && (workingSnapshot.biometricCount ?? 0) > 0) ||
      (workingNotes.length === 0 && workingSnapshot.noteCount > 0)
    ) {
      const fetched = await this.deps.directClient.fetchDayInfoEntries(targetDate);
      if (fetched) {
        writeDayEntryCaches(this.deps.daySync, isoDate, {
          servings: fetched.servings,
          exercises: fetched.exercises,
          biometrics: fetched.biometrics,
          notes: fetched.notes,
        });
        if (typeof fetched.isComplete === 'boolean') {
          this.deps.daySync.setCapturedComplete?.(isoDate, fetched.isComplete, true);
          if (fetched.isComplete) {
            this.guardEditableDay(isoDate);
            return;
          }
        }
        workingServings = fetched.servings;
        workingExercises = fetched.exercises;
        workingBiometrics = fetched.biometrics;
        workingNotes = fetched.notes;
      }
    }

    const mealGroups = buildDayMealGroupOptionsWithDom(
      targetDate,
      workingSnapshot,
      workingServings,
      this.host.getKnownDiaryGroups(),
      (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
      this.host.getKnownDiaryGroupOffset?.()
    );
    const explicitGroup = resolveMealGroupOptionByName(mealGroups, targetGroupName);

    const profilesMap = this.host.getDayNutrientProfiles();
    const sourceProfiles = profilesMap.get(clipboard.sourceIsoDate);
    const targetProfiles = profilesMap.get(isoDate);
    const missingProfileIds = Array.from(
      new Set(
        clipboard.entries
          .filter((e): e is FoodClipboardEntry => e.kind === 'food')
          .map((e) => e.foodId)
          .filter((id) => !sourceProfiles?.has(id) && !targetProfiles?.has(id))
      )
    );
    const cachedLookup =
      missingProfileIds.length > 0
        ? await this.deps.foodNutrientCache.getMany(missingProfileIds)
        : new Map<number, CachedFoodNutrientProfile>();

    const runningOrders = new Map<number, number>();
    const nextOrderForGroup = (groupIdx: number): number => {
      if (!runningOrders.has(groupIdx)) {
        const first =
          computeNextGroupOrderForAllEntries(
            workingServings,
            workingExercises,
            workingNotes,
            groupIdx,
            1,
            workingBiometrics
          )[0] ?? 1;
        runningOrders.set(groupIdx, first);
        return first;
      }
      const next = (runningOrders.get(groupIdx) ?? 1) + 1;
      runningOrders.set(groupIdx, next);
      return next;
    };

    const now = new Date();
    const extraProfiles: CachedFoodNutrientProfile[] = [];
    type PlannedPasteFood = {
      kind: 'food';
      tempId: string;
      entry: FoodClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number };
    };
    type PlannedPasteExercise = {
      kind: 'exercise';
      tempId: string;
      entry: ExerciseClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number } | null;
      timeStr: string;
    };
    type PlannedPasteBiometric = {
      kind: 'biometric';
      tempId: string;
      entry: BiometricClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number } | null;
      timeStr: string;
    };
    type PlannedPasteNote = {
      kind: 'note';
      tempId: string;
      entry: NoteClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number } | null;
      timeStr: string;
    };
    const plannedAdds: Array<
      PlannedPasteFood | PlannedPasteExercise | PlannedPasteBiometric | PlannedPasteNote
    > = [];

    const preserveOriginalGroups = shouldPreserveOriginalGroupsOnPaste(clipboard, isoDate);

    for (const entry of clipboard.entries) {
      const resolvedGroup = resolvePasteEntryTargetGroup({
        clipboard,
        entry,
        targetIsoDate: isoDate,
        explicitGroup,
        mealGroups,
      });
      const targetGroupIndex = resolvedGroup.index;
      const targetGroupLabel = resolvedGroup.label;
      const order = nextOrderForGroup(targetGroupIndex);
      const tempId = createPendingServingId();

      if (entry.kind === 'note') {
        const hasOrigTime = Boolean(parseServingTimeParts(entry.time, entry.seconds));
        const hms = hasOrigTime
          ? resolvePastedTimestamp({
              originalTime: entry.time,
              originalSeconds: entry.seconds,
              sourceIsoDate: clipboard.sourceIsoDate,
              targetIsoDate: isoDate,
              sourceGroupIndex: entry.group,
              targetGroupIndex,
              preserveOriginalTime: true,
              now,
            })
          : null;
        const timeStr = hms ? formatOptimisticTime(hms.hour, hms.minute) : '';
        const step = applyOptimisticAddNote(
          workingSnapshot,
          workingNotes,
          {
            kind: 'note',
            time: timeStr,
            meal: targetGroupLabel,
            name: entry.text,
            weight: null,
            weightType: '',
            calories: null,
            calorieType: '',
          },
          {
            entryId: tempId,
            userId: this.deps.directClient.getContext().userId ?? 0,
            text: entry.text,
            metadata: null,
            group: targetGroupIndex,
            order,
            time: timeStr,
            seconds: hms?.second ?? 0,
            shortVal: 0,
          }
        );
        workingSnapshot = step.snapshot;
        workingNotes = step.notes;
        plannedAdds.push({
          kind: 'note',
          tempId,
          entry,
          targetGroupIndex,
          order,
          hms,
          timeStr,
        });
        continue;
      }

      if (entry.kind === 'exercise') {
        const hasOrigTime = Boolean(parseServingTimeParts(entry.time, entry.seconds));
        const hms = hasOrigTime
          ? resolvePastedTimestamp({
              originalTime: entry.time,
              originalSeconds: entry.seconds,
              sourceIsoDate: clipboard.sourceIsoDate,
              targetIsoDate: isoDate,
              sourceGroupIndex: entry.group,
              targetGroupIndex,
              preserveOriginalTime: true,
              now,
            })
          : null;
        const timeStr = hms ? formatOptimisticTime(hms.hour, hms.minute) : '';
        const negativeCalories = entry.calories === 0 ? 0 : -Math.abs(entry.calories);
        const step = applyOptimisticAddExercise(
          workingSnapshot,
          workingExercises,
          {
            kind: 'exercise',
            time: timeStr,
            meal: targetGroupLabel,
            name: entry.name,
            weight: entry.minutes,
            weightType: 'min',
            calories: negativeCalories === 0 ? 0 : Math.round(negativeCalories * 10) / 10,
            calorieType: workingSnapshot.calorieType || 'kcal',
          },
          {
            entryId: tempId,
            userId: this.deps.directClient.getContext().userId ?? 0,
            activityId: entry.activityId,
            categoryId: entry.activitySpecId,
            extraInt: entry.calorieOverride ? 1 : 0,
            calories: negativeCalories,
            field7: 0,
            field8: 0,
            minutes: entry.minutes,
            name: entry.name,
            group: targetGroupIndex,
            order,
            source: null,
            time: timeStr,
            seconds: hms?.second ?? 0,
            weight: entry.weightLbs,
            shortVal: 0,
          }
        );
        workingSnapshot = step.snapshot;
        workingExercises = step.exercises;
        plannedAdds.push({
          kind: 'exercise',
          tempId,
          entry,
          targetGroupIndex,
          order,
          hms,
          timeStr,
        });
        continue;
      }

      if (entry.kind === 'biometric') {
        const hasOrigTime = Boolean(parseServingTimeParts(entry.time, entry.seconds));
        const hms = hasOrigTime
          ? resolvePastedTimestamp({
              originalTime: entry.time,
              originalSeconds: entry.seconds,
              sourceIsoDate: clipboard.sourceIsoDate,
              targetIsoDate: isoDate,
              sourceGroupIndex: entry.group,
              targetGroupIndex,
              preserveOriginalTime: true,
              now,
            })
          : null;
        const timeStr = hms ? formatOptimisticTime(hms.hour, hms.minute) : '';
        const step = applyOptimisticAddBiometric(
          workingSnapshot,
          workingBiometrics,
          {
            kind: 'biometric',
            time: timeStr,
            meal: targetGroupLabel,
            name: entry.metricName,
            weight: entry.amount,
            weightType: normalizeBiometricUnitLabel(entry.unitName),
            calories: null,
            calorieType: '',
          },
          {
            entryId: tempId,
            userId: this.deps.directClient.getContext().userId ?? 0,
            metricId: entry.metricId,
            unitId: entry.unitId,
            amount: entry.amount,
            group: targetGroupIndex,
            order,
            time: timeStr,
            seconds: hms?.second ?? 0,
            meta: entry.meta,
            externalId: null,
            source: null,
            shortVal: 0,
            extraIntObj: entry.extraIntObj,
            field9: entry.field9,
            field10: entry.field10,
          }
        );
        workingSnapshot = step.snapshot;
        workingBiometrics = step.biometrics;
        plannedAdds.push({
          kind: 'biometric',
          tempId,
          entry,
          targetGroupIndex,
          order,
          hms,
          timeStr,
        });
        continue;
      }

      const hms = resolvePastedTimestamp({
        originalTime: entry.time,
        originalSeconds: entry.seconds,
        sourceIsoDate: clipboard.sourceIsoDate,
        targetIsoDate: isoDate,
        sourceGroupIndex: entry.group,
        targetGroupIndex,
        preserveOriginalTime: true,
        now,
      });
      const profile =
        targetProfiles?.get(entry.foodId) ??
        sourceProfiles?.get(entry.foodId) ??
        cachedLookup.get(entry.foodId) ??
        null;
      if (profile) extraProfiles.push(profile);

      const preview = profile
        ? computeFoodServingPreview(profile, null, entry.quantity)
        : null;
      const amountParts = parseAmountLabelParts(entry.amountLabel, entry.quantity);
      const timeStr = formatOptimisticTime(hms.hour, hms.minute);

      const step = applyOptimisticAddFood(
        workingSnapshot,
        workingServings,
        {
          kind: 'food',
          time: timeStr,
          meal: targetGroupLabel,
          name: entry.foodName,
          weight: amountParts.weight,
          weightType: amountParts.weightType,
          calories: preview ? Math.round(preview.calories * 10) / 10 : null,
          calorieType: workingSnapshot.calorieType || 'kcal',
        },
        {
          servingId: tempId,
          foodId: entry.foodId,
          measureId: entry.measureId,
          quantity: entry.quantity,
          group: targetGroupIndex,
          order,
          time: timeStr,
          seconds: hms.second,
          translationId: entry.translationId,
        }
      );
      workingSnapshot = step.snapshot;
      workingServings = step.servings;
      plannedAdds.push({
        kind: 'food',
        tempId,
        entry,
        targetGroupIndex,
        order,
        hms,
      });
    }

    const knownRealIdsBeforePaste = new Set(
      (this.deps.daySync.getCapturedServings(isoDate) ?? [])
        .map((s) => s.servingId)
        .filter((id): id is string => Boolean(id) && !isPendingServingId(id))
    );

    this.deps.daySync.setCapturedExercises(isoDate, workingExercises);
    this.deps.daySync.setCapturedBiometrics(isoDate, workingBiometrics);
    this.deps.daySync.setCapturedNotes(isoDate, workingNotes);
    this.host.commitOptimisticDayState(isoDate, workingSnapshot, workingServings, extraProfiles);

    const plannedFoods = plannedAdds.filter((a): a is PlannedPasteFood => a.kind === 'food');
    const pasteSummary = buildClipboardSummaryLabel(clipboard);
    const isCutPaste = isClipboardCutMode(clipboard);
    const sourceIsoDate = clipboard.sourceIsoDate;

    // Disarm Cut clipboard immediately to prevent duplicate move-pastes while RPCs run
    if (isCutPaste) {
      this.foodClipboard = null;
      this.host.renderWorkbenchAndDayView();
    }

    this.deps.syncQueue.enqueue({
      isoDate,
      label: `${isCutPaste ? 'Moving' : 'Pasting'} ${pasteSummary}…`,
      run: async (ctx) => {
        const reconciledIds = new Set(knownRealIdsBeforePaste);
        const succeededAdds: typeof plannedAdds = [];
        let pasteError: unknown = null;

        try {
          for (const add of plannedAdds) {
            if (add.kind === 'note') {
              const saved = await this.deps.directClient.saveDiaryNote({
                date: targetDate,
                noteId: null,
                text: add.entry.text,
                group: add.targetGroupIndex,
                order: add.order,
                hour: add.hms?.hour ?? null,
                minute: add.hms?.minute ?? null,
                second: add.hms?.second ?? null,
                deleteExistingPhoto: false,
              });
              ctx.registerReconciledServingId(add.tempId, saved.entryId);
              replaceTempEntryIdInCache(this.deps.daySync, 'note', isoDate, add.tempId, saved.entryId);
              succeededAdds.push(add);
            } else if (add.kind === 'exercise') {
              const added = await this.deps.directClient.addExercise({
                date: targetDate,
                activityId: add.entry.activityId,
                activitySpecId: add.entry.activitySpecId,
                calorieOverride: add.entry.calorieOverride,
                calories: add.entry.calories === 0 ? 0 : -Math.abs(add.entry.calories),
                minutes: add.entry.minutes,
                name: add.entry.name,
                group: add.targetGroupIndex,
                order: add.order,
                hour: add.hms?.hour ?? null,
                minute: add.hms?.minute ?? null,
                second: add.hms?.second ?? null,
                weightLbs: add.entry.weightLbs,
              });
              ctx.registerReconciledServingId(add.tempId, added.entryId);
              replaceTempEntryIdInCache(
                this.deps.daySync,
                'exercise',
                isoDate,
                add.tempId,
                added.entryId
              );
              succeededAdds.push(add);
            } else if (add.kind === 'biometric') {
              const added = await this.deps.directClient.addBiometric({
                date: targetDate,
                metricId: add.entry.metricId,
                unitId: add.entry.unitId,
                amount: add.entry.amount,
                group: add.targetGroupIndex,
                order: add.order,
                hour: add.hms?.hour ?? null,
                minute: add.hms?.minute ?? null,
                second: add.hms?.second ?? null,
                meta: add.entry.meta,
                extraIntObj: add.entry.extraIntObj,
                field9: add.entry.field9,
                field10: add.entry.field10,
              });
              ctx.registerReconciledServingId(add.tempId, added.entryId);
              replaceTempEntryIdInCache(
                this.deps.daySync,
                'biometric',
                isoDate,
                add.tempId,
                added.entryId
              );
              succeededAdds.push(add);
            } else {
              await this.deps.directClient.addFoodServing({
                date: targetDate,
                foodId: add.entry.foodId,
                foodName: add.entry.foodName,
                measure: null,
                measureId: add.entry.measureId,
                quantity: add.entry.quantity,
                hour: add.hms.hour,
                minute: add.hms.minute,
                second: add.hms.second,
                group: add.targetGroupIndex,
                order: add.order,
                translationId: add.entry.translationId,
              });
              succeededAdds.push(add);
            }
          }
          if (plannedFoods.length > 0) {
            const serverServings = await this.deps.directClient.fetchDayInfoServings(targetDate);
            if (serverServings) {
              for (const add of plannedFoods) {
                const realId = matchReconciledServerServingId(serverServings, reconciledIds, {
                  foodId: add.entry.foodId,
                  measureId: add.entry.measureId,
                  group: add.targetGroupIndex,
                  quantity: add.entry.quantity,
                });
                if (realId) {
                  reconciledIds.add(realId);
                  ctx.registerReconciledServingId(add.tempId, realId);
                  replaceTempEntryIdInCache(
                    this.deps.daySync,
                    'serving',
                    isoDate,
                    add.tempId,
                    realId
                  );
                }
              }
            }
          }
        } catch (err) {
          pasteError = err;
        }

        // For Cut operations, delete ONLY the source items whose paste RPC actually succeeded
        if (isCutPaste) {
          if (succeededAdds.length === 0) {
            // Restore clipboard if nothing pasted so the user can retry without losing items
            if (!this.foodClipboard) {
              this.foodClipboard = clipboard;
              this.host.renderWorkbenchAndDayView();
            }
          } else if (this.isDayMarkedComplete(sourceIsoDate)) {
            this.host.showToast(
              'Pasted items, but source items were kept because the source day is marked complete.',
              'info',
              4200
            );
          } else {
            const succeededSources = succeededAdds
              .filter((add) => Boolean(add.entry.sourceEntryId))
              .map((add) => ({
                kind: add.kind,
                rawId: add.entry.sourceEntryId as string,
                realId: ctx.resolveServingId(add.entry.sourceEntryId as string),
              }));

            const deletedFoodIds: string[] = [];
            const deletedExerciseIds: string[] = [];
            const deletedBiometricIds: string[] = [];
            const deletedNoteIds: string[] = [];
            const deletedKeys = new Set<string>();

            const deleteSettled = await runWithConcurrency(
              succeededSources,
              BULK_RPC_CONCURRENCY,
              async (src) => {
                if (src.kind === 'food') {
                  await this.deps.directClient.removeFoodServing(src.realId);
                  deletedFoodIds.push(src.rawId, src.realId);
                } else if (src.kind === 'exercise') {
                  await this.deps.directClient.removeExercise(src.realId);
                  deletedExerciseIds.push(src.rawId, src.realId);
                } else if (src.kind === 'biometric') {
                  await this.deps.directClient.removeMeasurement(src.realId);
                  deletedBiometricIds.push(src.rawId, src.realId);
                } else {
                  await this.deps.directClient.removeDiaryNote(src.realId);
                  deletedNoteIds.push(src.rawId, src.realId);
                }
                deletedKeys.add(`${src.kind}:${src.rawId}`);
                deletedKeys.add(`${src.kind}:${src.realId}`);
              }
            );

            // Remove successfully deleted source entries from the source day's local snapshot & caches
            if (deletedKeys.size > 0) {
              const sourceSnapshot = this.host.getDaySnapshot(sourceIsoDate);
              const sourceDate = parseIsoDateKey(sourceIsoDate);
              const sourceEntries = readDayEntryCaches(this.deps.daySync, sourceIsoDate);
              if (sourceSnapshot && sourceDate) {
                const sourceMealGroups = buildDayMealGroupOptionsWithDom(
                  sourceDate,
                  sourceSnapshot,
                  sourceEntries.servings,
                  this.host.getKnownDiaryGroups(),
                  (groups, persist) => this.host.captureKnownDiaryGroups(groups, persist),
                  this.host.getKnownDiaryGroupOffset?.()
                );
                const liveMap = mapLiveRowIndicesByEntryKey({
                  snapshot: sourceSnapshot,
                  entries: sourceEntries,
                  profilesById: this.host.getDayNutrientProfiles().get(sourceIsoDate),
                  mealGroups: sourceMealGroups,
                });
                const liveRowIndices: number[] = [];
                for (const key of deletedKeys) {
                  const idx = liveMap.get(key);
                  if (idx !== undefined && !liveRowIndices.includes(idx)) {
                    liveRowIndices.push(idx);
                  }
                }
                const nextSource = applyOptimisticDeleteEntries(sourceSnapshot, sourceEntries, {
                  rowIndices: liveRowIndices,
                  servingIds: deletedFoodIds,
                  exerciseIds: deletedExerciseIds,
                  biometricIds: deletedBiometricIds,
                  noteIds: deletedNoteIds,
                });
                writeDayEntryCaches(this.deps.daySync, sourceIsoDate, {
                  exercises: nextSource.exercises,
                  biometrics: nextSource.biometrics,
                  notes: nextSource.notes,
                });
                this.host.commitOptimisticDayState(
                  sourceIsoDate,
                  nextSource.snapshot,
                  nextSource.servings
                );
              }
            }

            const firstDeleteRejected = deleteSettled.find((r) => r.status === 'rejected');
            if (firstDeleteRejected && !pasteError) {
              this.host.showToast(
                'Pasted items, but one or more source items could not be deleted.',
                'error',
                4200
              );
            }
          }
        }

        if (pasteError) {
          throw pasteError;
        }
      },
    });

    const destLabel = preserveOriginalGroups
      ? ` into original groups on ${formatShortDisplayDate(targetDate)}`
      : explicitGroup
        ? ` into ${explicitGroup.label}`
        : ` on ${formatShortDisplayDate(targetDate)}`;
    this.host.showToast(
      `${isCutPaste ? 'Moved' : 'Pasted'} ${pasteSummary}${destLabel}.`,
      'success',
      2400
    );
  }

  public async openMoveFoodRowsModal(isoDate: string, rowIndices: number[]): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate) ?? null;
    if (!date || !snapshot) return;

    const resolved = await this.resolveMatchedEditableEntries(isoDate, date, rowIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const { itemNounSingular, itemNounPlural } = describeMatchedEntryKinds(
      resolved.paired.map((p) => p.entry)
    );
    const distinctGroups = new Set(resolved.paired.map((p) => p.entry.group));
    const currentGroupIndex = distinctGroups.size === 1 ? resolved.paired[0].entry.group : null;

    const previewItems: DayTransferPreviewItem[] = resolved.paired.map(({ item, entry }) => ({
      foodName:
        item.name ||
        (entry.kind === 'note'
          ? 'Note'
          : entry.kind === 'exercise'
            ? 'Exercise'
            : entry.kind === 'biometric'
              ? 'Biometric'
              : 'Food'),
      amountLabel: formatFoodRowAmountLabel(item),
      groupLabel: item.meal.trim(),
    }));

    this.deps.dayTransferFoodModal.openMoveToGroup({
      date,
      theme: this.host.getTheme(),
      items: previewItems,
      mealGroups: resolved.mealGroups,
      currentGroupIndex,
      itemNounSingular,
      itemNounPlural,
      onConfirm: async (targetGroupIndex, targetGroupLabel) => {
        const toMove = resolved.paired.filter((p) => p.entry.group !== targetGroupIndex);
        if (toMove.length === 0) {
          this.host.showToast(
            `Selected ${resolved.paired.length === 1 ? itemNounSingular : itemNounPlural} already in ${targetGroupLabel}.`,
            'info',
            2400
          );
          return;
        }
        const currentSnapshot = this.host.getDaySnapshot(isoDate) ?? snapshot;
        const currentServings =
          this.deps.daySync.getCapturedServings(isoDate) ?? resolved.servings;
        const currentExercises =
          this.deps.daySync.getCapturedExercises(isoDate) ?? resolved.exercises;
        const currentBiometrics =
          this.deps.daySync.getCapturedBiometrics(isoDate) ?? resolved.biometrics;
        const currentNotes = this.deps.daySync.getCapturedNotes(isoDate) ?? resolved.notes;

        const orders = computeNextGroupOrderForAllEntries(
          currentServings,
          currentExercises,
          currentNotes,
          targetGroupIndex,
          toMove.length,
          currentBiometrics
        );
        const orderChanges: UnifiedOrderChange[] = toMove.map(({ entry }, i) => ({
          entry,
          newGroup: targetGroupIndex,
          newOrder: orders[i],
        }));

        const next = applyOptimisticMoveOrReorderEntries(
          currentSnapshot,
          {
            servings: currentServings,
            exercises: currentExercises,
            biometrics: currentBiometrics,
            notes: currentNotes,
          },
          {
            movedRowIndices: toMove.map((p) => p.rowIndex),
            targetGroupLabel,
            targetRowIndex: null,
            position: 'end',
            orderChanges,
          }
        );
        this.deps.dayView.runSelectCommand?.('none');
        this.deps.daySync.setCapturedExercises(isoDate, next.exercises);
        this.deps.daySync.setCapturedBiometrics(isoDate, next.biometrics);
        this.deps.daySync.setCapturedNotes(isoDate, next.notes);
        this.host.commitOptimisticDayState(isoDate, next.snapshot, next.servings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label:
            toMove.length === 1
              ? `Moving ${toMove[0].item.name} to ${targetGroupLabel}…`
              : `Moving ${toMove.length} ${itemNounPlural} to ${targetGroupLabel}…`,
          run: async (ctx) => {
            const orderPayload = buildUpdateOrdersPayload(orderChanges, (id) =>
              ctx.resolveServingId(id)
            );
            await this.deps.directClient.updateDiaryOrders(date, orderPayload);
          },
        });

        this.host.showToast(
          toMove.length === 1
            ? `Moved ${toMove[0].item.name} to ${targetGroupLabel}.`
            : `Moved ${toMove.length} ${itemNounPlural} to ${targetGroupLabel}.`,
          'success',
          2400
        );
      },
    });
  }

  public async openCopyFoodsToDateModal(
    isoDate: string,
    scope: 'selection' | 'group' | 'day',
    rowIndices?: number[],
    groupName?: string
  ): Promise<void> {
    const sourceDate = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate) ?? null;
    if (!sourceDate || !snapshot) return;

    let targetIndices = rowIndices ?? [];
    if (scope === 'day') {
      targetIndices = [];
      for (let i = 0; i < snapshot.foods.length; i++) {
        const kind = snapshot.foods[i].kind ?? 'food';
        if (kind === 'food' || kind === 'exercise' || kind === 'biometric' || kind === 'note') {
          targetIndices.push(i);
        }
      }
    }
    if (targetIndices.length === 0) {
      this.host.showToast('No food, exercise, biometric, or note items to copy.', 'info', 2400);
      return;
    }

    const resolved = await this.resolveMatchedEditableEntries(isoDate, sourceDate, targetIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const { onlyFoods, onlyExercises, onlyBiometrics, onlyNotes, itemNounSingular, itemNounPlural } =
      describeMatchedEntryKinds(resolved.paired.map((p) => p.entry));

    const scopeLabel =
      scope === 'day'
        ? 'Entire Day'
        : scope === 'group' && groupName
          ? groupName
          : resolved.paired.length === 1
            ? resolved.paired[0].item.name
            : onlyFoods
              ? `${resolved.paired.length} Selected Foods`
              : onlyExercises
                ? `${resolved.paired.length} Selected Exercises`
                : onlyBiometrics
                  ? `${resolved.paired.length} Selected Biometrics`
                  : onlyNotes
                    ? `${resolved.paired.length} Selected Notes`
                    : `${resolved.paired.length} Selected Items`;

    const previewItems: DayTransferPreviewItem[] = resolved.paired.map(({ item, entry }) => ({
      foodName:
        item.name ||
        (entry.kind === 'note'
          ? 'Note'
          : entry.kind === 'exercise'
            ? 'Exercise'
            : entry.kind === 'biometric'
              ? 'Biometric'
              : 'Food'),
      amountLabel: formatFoodRowAmountLabel(item),
      groupLabel: item.meal.trim(),
    }));

    this.deps.dayTransferFoodModal.openCopyToDate({
      sourceDate,
      theme: this.host.getTheme(),
      scopeLabel,
      items: previewItems,
      mealGroups: resolved.mealGroups,
      defaultTargetGroupIndex: null,
      itemNounSingular,
      itemNounPlural,
      onConfirm: async ({
        targetDate,
        targetGroupIndex,
        targetGroupLabel,
        preserveOriginalTime,
      }) => {
        const targetIso = toIsoDateKey(targetDate);
        if (this.isDayMarkedComplete(targetIso)) {
          this.host.showToast(
            `${formatShortDisplayDate(targetDate)} is marked complete. Mark it incomplete before copying items to it.`,
            'error',
            3600
          );
          return;
        }
        if (this.deps.daySync.getCapturedComplete?.(targetIso) === null) {
          const prefetchedTarget = await this.deps.directClient.fetchDayInfoEntries(targetDate);
          if (prefetchedTarget && typeof prefetchedTarget.isComplete === 'boolean') {
            this.deps.daySync.setCapturedComplete?.(targetIso, prefetchedTarget.isComplete, true);
            if (prefetchedTarget.isComplete) {
              this.host.showToast(
                `${formatShortDisplayDate(targetDate)} is marked complete. Mark it incomplete before copying items to it.`,
                'error',
                3600
              );
              return;
            }
          }
        }
        const now = new Date();
        const cachedTargetSnapshot = this.host.getDaySnapshot(targetIso) ?? null;
        const cachedTargetServings = this.deps.daySync.getCapturedServings(targetIso) ?? [];
        const cachedTargetExercises = this.deps.daySync.getCapturedExercises(targetIso) ?? [];
        const cachedTargetBiometrics = this.deps.daySync.getCapturedBiometrics(targetIso) ?? [];
        const cachedTargetNotes = this.deps.daySync.getCapturedNotes(targetIso) ?? [];
        const sourceProfiles = this.host.getDayNutrientProfiles().get(isoDate);

        type PlannedCopyFood = {
          kind: 'food';
          tempId: string;
          item: DayFoodItem;
          serving: DayServingRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number };
        };
        type PlannedCopyExercise = {
          kind: 'exercise';
          tempId: string;
          item: DayFoodItem;
          exercise: DayExerciseRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number } | null;
        };
        type PlannedCopyBiometric = {
          kind: 'biometric';
          tempId: string;
          item: DayFoodItem;
          biometric: DayBiometricRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number } | null;
        };
        type PlannedCopyNote = {
          kind: 'note';
          tempId: string;
          item: DayFoodItem;
          note: DayNoteRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number } | null;
        };

        const plannedCopies: Array<
          PlannedCopyFood | PlannedCopyExercise | PlannedCopyBiometric | PlannedCopyNote
        > = resolved.paired.map(({ item, entry }) => {
          const destGroup = targetGroupIndex !== null ? targetGroupIndex : entry.group;
          const destGroupLabel =
            targetGroupIndex !== null
              ? targetGroupLabel
              : item.meal.trim() ||
                resolved.mealGroups.find((g) => g.index === destGroup)?.label ||
                '';

          if (entry.kind === 'note') {
            const origTime = entry.note.time || item.time || '';
            const hasOrigTime = Boolean(parseServingTimeParts(origTime, entry.note.seconds ?? 0));
            const hms = hasOrigTime
              ? resolvePastedTimestamp({
                  originalTime: origTime,
                  originalSeconds: entry.note.seconds ?? 0,
                  sourceIsoDate: isoDate,
                  targetIsoDate: targetIso,
                  sourceGroupIndex: entry.note.group,
                  targetGroupIndex: destGroup,
                  preserveOriginalTime,
                  now,
                })
              : null;
            return {
              kind: 'note',
              tempId: createPendingServingId(),
              item,
              note: entry.note,
              destGroup,
              destGroupLabel,
              hms,
            };
          }

          if (entry.kind === 'exercise') {
            const origTime = entry.exercise.time || item.time || '';
            const hasOrigTime = Boolean(
              parseServingTimeParts(origTime, entry.exercise.seconds ?? 0)
            );
            const hms = hasOrigTime
              ? resolvePastedTimestamp({
                  originalTime: origTime,
                  originalSeconds: entry.exercise.seconds ?? 0,
                  sourceIsoDate: isoDate,
                  targetIsoDate: targetIso,
                  sourceGroupIndex: entry.exercise.group,
                  targetGroupIndex: destGroup,
                  preserveOriginalTime,
                  now,
                })
              : null;
            return {
              kind: 'exercise',
              tempId: createPendingServingId(),
              item,
              exercise: entry.exercise,
              destGroup,
              destGroupLabel,
              hms,
            };
          }

          if (entry.kind === 'biometric') {
            const origTime = entry.biometric.time || item.time || '';
            const hasOrigTime = Boolean(
              parseServingTimeParts(origTime, entry.biometric.seconds ?? 0)
            );
            const hms = hasOrigTime
              ? resolvePastedTimestamp({
                  originalTime: origTime,
                  originalSeconds: entry.biometric.seconds ?? 0,
                  sourceIsoDate: isoDate,
                  targetIsoDate: targetIso,
                  sourceGroupIndex: entry.biometric.group,
                  targetGroupIndex: destGroup,
                  preserveOriginalTime,
                  now,
                })
              : null;
            return {
              kind: 'biometric',
              tempId: createPendingServingId(),
              item,
              biometric: entry.biometric,
              destGroup,
              destGroupLabel,
              hms,
            };
          }

          const hms = resolvePastedTimestamp({
            originalTime: entry.serving.time || item.time || '',
            originalSeconds: entry.serving.seconds ?? 0,
            sourceIsoDate: isoDate,
            targetIsoDate: targetIso,
            sourceGroupIndex: entry.serving.group,
            targetGroupIndex: destGroup,
            preserveOriginalTime,
            now,
          });
          return {
            kind: 'food',
            tempId: createPendingServingId(),
            item,
            serving: entry.serving,
            destGroup,
            destGroupLabel,
            hms,
          };
        });

        // If target date is already cached/open, update it optimistically right away
        if (cachedTargetSnapshot) {
          let workingSnapshot = cachedTargetSnapshot;
          let workingServings = cachedTargetServings;
          let workingExercises = cachedTargetExercises;
          let workingBiometrics = cachedTargetBiometrics;
          let workingNotes = cachedTargetNotes;
          const extraProfiles: CachedFoodNutrientProfile[] = [];
          const localRunningOrders = new Map<number, number>();
          const nextLocalOrder = (groupIdx: number): number => {
            if (!localRunningOrders.has(groupIdx)) {
              const first =
                computeNextGroupOrderForAllEntries(
                  workingServings,
                  workingExercises,
                  workingNotes,
                  groupIdx,
                  1,
                  workingBiometrics
                )[0] ?? 1;
              localRunningOrders.set(groupIdx, first);
              return first;
            }
            const next = (localRunningOrders.get(groupIdx) ?? 1) + 1;
            localRunningOrders.set(groupIdx, next);
            return next;
          };

          for (const cp of plannedCopies) {
            if (cp.kind === 'note') {
              const timeStr = cp.hms ? formatOptimisticTime(cp.hms.hour, cp.hms.minute) : '';
              const step = applyOptimisticAddNote(
                workingSnapshot,
                workingNotes,
                {
                  ...cp.item,
                  kind: 'note',
                  time: timeStr,
                  meal: cp.destGroupLabel,
                },
                {
                  entryId: cp.tempId,
                  userId: this.deps.directClient.getContext().userId ?? 0,
                  text: cp.note.text || cp.item.name,
                  metadata: null,
                  group: cp.destGroup,
                  order: nextLocalOrder(cp.destGroup),
                  time: timeStr,
                  seconds: cp.hms?.second ?? 0,
                  shortVal: 0,
                }
              );
              workingSnapshot = step.snapshot;
              workingNotes = step.notes;
              continue;
            }

            if (cp.kind === 'exercise') {
              const timeStr = cp.hms ? formatOptimisticTime(cp.hms.hour, cp.hms.minute) : '';
              const negativeCalories =
                cp.exercise.calories === 0 ? 0 : -Math.abs(cp.exercise.calories);
              const step = applyOptimisticAddExercise(
                workingSnapshot,
                workingExercises,
                {
                  ...cp.item,
                  kind: 'exercise',
                  time: timeStr,
                  meal: cp.destGroupLabel,
                },
                {
                  entryId: cp.tempId,
                  userId: this.deps.directClient.getContext().userId ?? 0,
                  activityId: cp.exercise.activityId,
                  categoryId: cp.exercise.categoryId,
                  extraInt: cp.exercise.extraInt,
                  calories: negativeCalories,
                  field7: 0,
                  field8: 0,
                  minutes: cp.exercise.minutes,
                  name: cp.exercise.name || cp.item.name,
                  group: cp.destGroup,
                  order: nextLocalOrder(cp.destGroup),
                  source: null,
                  time: timeStr,
                  seconds: cp.hms?.second ?? 0,
                  weight: cp.exercise.weight,
                  shortVal: 0,
                }
              );
              workingSnapshot = step.snapshot;
              workingExercises = step.exercises;
              continue;
            }

            if (cp.kind === 'biometric') {
              const timeStr = cp.hms ? formatOptimisticTime(cp.hms.hour, cp.hms.minute) : '';
              const step = applyOptimisticAddBiometric(
                workingSnapshot,
                workingBiometrics,
                {
                  ...cp.item,
                  kind: 'biometric',
                  time: timeStr,
                  meal: cp.destGroupLabel,
                },
                {
                  entryId: cp.tempId,
                  userId: this.deps.directClient.getContext().userId ?? 0,
                  metricId: cp.biometric.metricId,
                  unitId: cp.biometric.unitId,
                  amount: cp.biometric.amount,
                  group: cp.destGroup,
                  order: nextLocalOrder(cp.destGroup),
                  time: timeStr,
                  seconds: cp.hms?.second ?? 0,
                  meta: cp.biometric.meta,
                  externalId: null,
                  source: null,
                  shortVal: 0,
                  extraIntObj: cp.biometric.extraIntObj,
                  field9: cp.biometric.field9,
                  field10: cp.biometric.field10,
                }
              );
              workingSnapshot = step.snapshot;
              workingBiometrics = step.biometrics;
              continue;
            }

            const p = sourceProfiles?.get(cp.serving.foodId);
            if (p) extraProfiles.push(p);
            const timeStr = formatOptimisticTime(cp.hms.hour, cp.hms.minute);
            const step = applyOptimisticAddFood(
              workingSnapshot,
              workingServings,
              {
                ...cp.item,
                time: timeStr,
                meal: cp.destGroupLabel,
              },
              {
                servingId: cp.tempId,
                foodId: cp.serving.foodId,
                measureId: cp.serving.measureId,
                quantity: cp.serving.quantity,
                group: cp.destGroup,
                order: nextLocalOrder(cp.destGroup),
                time: timeStr,
                seconds: cp.hms.second,
                translationId: cp.serving.translationId ?? 0,
              }
            );
            workingSnapshot = step.snapshot;
            workingServings = step.servings;
          }
          this.deps.daySync.setCapturedExercises(targetIso, workingExercises);
          this.deps.daySync.setCapturedBiometrics(targetIso, workingBiometrics);
          this.deps.daySync.setCapturedNotes(targetIso, workingNotes);
          this.host.commitOptimisticDayState(
            targetIso,
            workingSnapshot,
            workingServings,
            extraProfiles
          );
        }

        const knownRealIdsBeforeCopy = new Set(
          cachedTargetServings
            .map((s) => s.servingId)
            .filter((id): id is string => Boolean(id) && !isPendingServingId(id))
        );
        const plannedFoodCopies = plannedCopies.filter(
          (cp): cp is PlannedCopyFood => cp.kind === 'food'
        );

        this.deps.syncQueue.enqueue({
          isoDate: targetIso,
          label:
            plannedCopies.length === 1
              ? `Copying ${plannedCopies[0].item.name} to ${formatShortDisplayDate(targetDate)}…`
              : `Copying ${plannedCopies.length} ${itemNounPlural} to ${formatShortDisplayDate(targetDate)}…`,
          run: async (ctx) => {
            const fetchedTarget = await this.deps.directClient.fetchDayInfoEntries(targetDate);
            if (fetchedTarget && typeof fetchedTarget.isComplete === 'boolean') {
              this.deps.daySync.setCapturedComplete?.(targetIso, fetchedTarget.isComplete, true);
              if (fetchedTarget.isComplete) {
                throw new Error(
                  `${formatShortDisplayDate(targetDate)} is marked complete and cannot be edited.`
                );
              }
            }
            const targetServings =
              fetchedTarget?.servings ?? this.deps.daySync.getCapturedServings(targetIso) ?? [];
            const targetExercises =
              fetchedTarget?.exercises ?? this.deps.daySync.getCapturedExercises(targetIso) ?? [];
            const targetBiometrics =
              fetchedTarget?.biometrics ??
              this.deps.daySync.getCapturedBiometrics(targetIso) ??
              [];
            const targetNotes =
              fetchedTarget?.notes ?? this.deps.daySync.getCapturedNotes(targetIso) ?? [];

            const reconciledIds = new Set(knownRealIdsBeforeCopy);
            for (const s of targetServings) {
              if (s.servingId && !isPendingServingId(s.servingId)) {
                reconciledIds.add(s.servingId);
              }
            }

            const runningOrders = new Map<number, number>();
            const nextOrderForGroup = (groupIdx: number): number => {
              if (!runningOrders.has(groupIdx)) {
                const first =
                  computeNextGroupOrderForAllEntries(
                    targetServings,
                    targetExercises,
                    targetNotes,
                    groupIdx,
                    1,
                    targetBiometrics
                  )[0] ?? 1;
                runningOrders.set(groupIdx, first);
                return first;
              }
              const next = (runningOrders.get(groupIdx) ?? 1) + 1;
              runningOrders.set(groupIdx, next);
              return next;
            };

            for (const cp of plannedCopies) {
              const order = nextOrderForGroup(cp.destGroup);
              if (cp.kind === 'note') {
                const saved = await this.deps.directClient.saveDiaryNote({
                  date: targetDate,
                  noteId: null,
                  text: cp.note.text || cp.item.name,
                  group: cp.destGroup,
                  order,
                  hour: cp.hms?.hour ?? null,
                  minute: cp.hms?.minute ?? null,
                  second: cp.hms?.second ?? null,
                  deleteExistingPhoto: false,
                });
                ctx.registerReconciledServingId(cp.tempId, saved.entryId);
                replaceTempEntryIdInCache(
                  this.deps.daySync,
                  'note',
                  targetIso,
                  cp.tempId,
                  saved.entryId
                );
              } else if (cp.kind === 'exercise') {
                const added = await this.deps.directClient.addExercise({
                  date: targetDate,
                  activityId: cp.exercise.activityId,
                  activitySpecId: cp.exercise.categoryId,
                  calorieOverride: cp.exercise.extraInt !== 0,
                  calories:
                    cp.exercise.calories === 0 ? 0 : -Math.abs(cp.exercise.calories),
                  minutes: cp.exercise.minutes,
                  name: cp.exercise.name || cp.item.name,
                  group: cp.destGroup,
                  order,
                  hour: cp.hms?.hour ?? null,
                  minute: cp.hms?.minute ?? null,
                  second: cp.hms?.second ?? null,
                  weightLbs: cp.exercise.weight,
                });
                ctx.registerReconciledServingId(cp.tempId, added.entryId);
                replaceTempEntryIdInCache(
                  this.deps.daySync,
                  'exercise',
                  targetIso,
                  cp.tempId,
                  added.entryId
                );
              } else if (cp.kind === 'biometric') {
                const added = await this.deps.directClient.addBiometric({
                  date: targetDate,
                  metricId: cp.biometric.metricId,
                  unitId: cp.biometric.unitId,
                  amount: cp.biometric.amount,
                  group: cp.destGroup,
                  order,
                  hour: cp.hms?.hour ?? null,
                  minute: cp.hms?.minute ?? null,
                  second: cp.hms?.second ?? null,
                  meta: cp.biometric.meta,
                  extraIntObj: cp.biometric.extraIntObj,
                  field9: cp.biometric.field9,
                  field10: cp.biometric.field10,
                });
                ctx.registerReconciledServingId(cp.tempId, added.entryId);
                replaceTempEntryIdInCache(
                  this.deps.daySync,
                  'biometric',
                  targetIso,
                  cp.tempId,
                  added.entryId
                );
              } else {
                await this.deps.directClient.addFoodServing({
                  date: targetDate,
                  foodId: cp.serving.foodId,
                  foodName: cp.item.name || `Food #${cp.serving.foodId}`,
                  measure: null,
                  measureId: cp.serving.measureId,
                  quantity: cp.serving.quantity,
                  hour: cp.hms.hour,
                  minute: cp.hms.minute,
                  second: cp.hms.second,
                  group: cp.destGroup,
                  order,
                  translationId: cp.serving.translationId ?? 0,
                });
              }
            }

            if (plannedFoodCopies.length > 0) {
              const refreshed = await this.deps.directClient.fetchDayInfoServings(targetDate);
              if (refreshed) {
                for (const cp of plannedFoodCopies) {
                  const realId = matchReconciledServerServingId(refreshed, reconciledIds, {
                    foodId: cp.serving.foodId,
                    measureId: cp.serving.measureId,
                    group: cp.destGroup,
                    quantity: cp.serving.quantity,
                  });
                  if (realId) {
                    reconciledIds.add(realId);
                    ctx.registerReconciledServingId(cp.tempId, realId);
                    replaceTempEntryIdInCache(
                      this.deps.daySync,
                      'serving',
                      targetIso,
                      cp.tempId,
                      realId
                    );
                  }
                }
              }
            }
          },
        });

        const destGroupSuffix = targetGroupIndex !== null ? ` (${targetGroupLabel})` : '';
        this.host.showToast(
          `Copied ${plannedCopies.length} ${plannedCopies.length === 1 ? itemNounSingular : itemNounPlural} to ${formatShortDisplayDate(targetDate)}${destGroupSuffix}.`,
          'success',
          2600
        );
      },
    });
  }

  public async reorderOrMoveFoodRows(
    isoDate: string,
    draggedRowIndices: number[],
    targetGroupName: string,
    targetRowIndex: number | null,
    position: DropInsertPosition
  ): Promise<void> {
    if (!this.guardEditableDay(isoDate)) return;
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.host.getDaySnapshot(isoDate) ?? null;
    if (!date || !snapshot || draggedRowIndices.length === 0) return;

    const { servings, exercises, biometrics, notes, profilesById, biometricCatalog } =
      await this.host.ensureDayEntriesAndProfilesForIso(isoDate, date);
    const allEntries = buildDayOrderedEntryRefs(servings, exercises, notes, biometrics);
    if (allEntries.length === 0) {
      this.host.showToast(
        'Could not locate diary entry order in Cronometer. Try clicking Refresh first.',
        'error',
        3400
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
    const targetGroupOpt = resolveMealGroupOptionByName(mealGroups, targetGroupName);

    const indicesToMatch =
      targetRowIndex !== null ? [...draggedRowIndices, targetRowIndex] : [...draggedRowIndices];
    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: indicesToMatch,
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      biometricCatalog,
      mealGroupIndexByName: buildMealGroupIndexByName(mealGroups),
    });

    const draggedKeys: string[] = [];
    for (const rowIdx of draggedRowIndices) {
      const entry = matchedMap.get(rowIdx);
      if (entry) draggedKeys.push(entry.key);
    }
    if (draggedKeys.length === 0) return;

    let targetKey: string | null = null;
    let targetGroupIndex: number | null = targetGroupOpt?.index ?? null;
    if (targetRowIndex !== null && targetRowIndex >= 0 && targetRowIndex < snapshot.foods.length) {
      const targetEntry = matchedMap.get(targetRowIndex);
      if (targetEntry) {
        targetKey = targetEntry.key;
        if (targetGroupIndex === null) {
          targetGroupIndex = targetEntry.group;
        }
      }
    }
    if (targetGroupIndex === null) return;

    const changes = computeUnifiedReorderedGroupUpdates({
      allEntries,
      draggedKeys,
      targetGroupIndex,
      targetKey,
      dropPosition: position,
    });
    if (changes.length === 0) return;

    const destLabel = targetGroupOpt?.label || targetGroupName || 'group';
    const next = applyOptimisticMoveOrReorderEntries(
      snapshot,
      { servings, exercises, biometrics, notes },
      {
        movedRowIndices: draggedRowIndices,
        targetGroupLabel: destLabel,
        targetRowIndex,
        position,
        orderChanges: changes,
      }
    );
    this.deps.dayView.runSelectCommand?.('none');
    writeDayEntryCaches(this.deps.daySync, isoDate, {
      exercises: next.exercises,
      biometrics: next.biometrics,
      notes: next.notes,
    });
    this.host.commitOptimisticDayState(isoDate, next.snapshot, next.servings);

    this.deps.syncQueue.enqueue({
      isoDate,
      label:
        draggedKeys.length === 1
          ? `Reordering in ${destLabel}…`
          : `Reordering ${draggedKeys.length} entries in ${destLabel}…`,
      run: async (ctx) => {
        const orderPayload = buildUpdateOrdersPayload(changes, (id) => ctx.resolveServingId(id));
        await this.deps.directClient.updateDiaryOrders(date, orderPayload);
      },
    });
  }
}
