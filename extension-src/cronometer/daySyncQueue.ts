// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Optimistic Day View state mutation helpers and a single-responsibility
 * FIFO background async sync queue (`DaySyncQueue`) that executes Cronometer RPC
 * writes silently behind the scenes, reconciles temporary serving IDs, coalesces
 * page refreshes when idle, and exposes live status for the bottom Status Bar.
 * Docs:
 * - Promise: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise
 * - Window beforeunload event: https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event
 */

import { CalendarDate, parseIsoDateKey } from './calendarPanel.ts';
import type {
  DropInsertPosition,
  ServingOrderChange,
  UnifiedOrderChange,
} from './dayServingTransfer.ts';
import type { DayDiarySnapshot, DayFoodItem } from './daySyncController.ts';
import type {
  DayBiometricRef,
  DayExerciseRef,
  DayNoteRef,
  DayServingRef,
} from './nutrientEngine.ts';

export type DaySyncQueueVisualState = 'idle' | 'syncing' | 'synced' | 'error';

export interface DaySyncQueueStatus {
  state: DaySyncQueueVisualState;
  pendingCount: number;
  activeLabel: string;
  lastError: string | null;
}

export interface DaySyncTaskContext {
  /** Resolves a temporary optimistic ID (`__pending_*`) to its reconciled Cronometer server ID. */
  resolveServingId(id: string): string;
  /** Registers a mapping from a temporary optimistic serving ID to its real Cronometer server ID. */
  registerReconciledServingId(tempId: string, realServingId: string): void;
}

export interface DaySyncTask {
  isoDate: string;
  label: string;
  run(ctx: DaySyncTaskContext): Promise<void>;
}

export interface DaySyncQueueCallbacks {
  onStatusChange?(status: DaySyncQueueStatus): void;
  onIdleReconcile?(touchedDates: CalendarDate[]): Promise<void>;
  onTaskError?(isoDate: string, label: string, error: unknown): void;
}

export interface DaySyncQueuePort {
  setCallbacks(callbacks: DaySyncQueueCallbacks): void;
  getStatus(): DaySyncQueueStatus;
  hasPendingWork(isoDate?: string): boolean;
  enqueue(task: DaySyncTask): void;
  dispose(): void;
}

let pendingServingCounter = 0;

/** Generates a unique temporary serving ID for optimistically added food rows before server confirmation. */
export function createPendingServingId(): string {
  pendingServingCounter += 1;
  return `__pending_${Date.now()}_${pendingServingCounter}`;
}

/** Returns true when `servingId` is a local optimistic placeholder not yet confirmed by Cronometer. */
export function isPendingServingId(servingId: string | null | undefined): boolean {
  return typeof servingId === 'string' && servingId.startsWith('__pending_');
}

/** Recomputes snapshot counts and calorie/weight totals after any optimistic row mutation. */
export function rebuildDaySnapshotTotals(snapshot: DayDiarySnapshot): DayDiarySnapshot {
  let foodCount = 0;
  let exerciseCount = 0;
  let biometricCount = 0;
  let noteCount = 0;
  let totalWeightGrams = 0;
  let hasGramEquivalentWeight = false;
  let totalCalories = 0;
  let exerciseCalories = 0;

  for (const item of snapshot.foods) {
    const kind = item.kind ?? 'food';
    if (kind === 'note') {
      noteCount += 1;
      continue;
    }
    if (kind === 'biometric') {
      biometricCount += 1;
      continue;
    }
    if (kind === 'exercise') {
      exerciseCount += 1;
      if (typeof item.calories === 'number' && Number.isFinite(item.calories)) {
        exerciseCalories += item.calories === 0 ? 0 : -Math.abs(item.calories);
      }
      continue;
    }
    foodCount += 1;
    if (typeof item.calories === 'number' && Number.isFinite(item.calories)) {
      totalCalories += item.calories;
    }
    if (typeof item.weight === 'number' && Number.isFinite(item.weight)) {
      const unit = (item.weightType || '').trim().toLowerCase();
      if (unit === 'g' || unit === 'ml' || unit === 'grams' || unit === 'gram') {
        totalWeightGrams += item.weight;
        hasGramEquivalentWeight = true;
      }
    }
  }

  return {
    ...snapshot,
    foodCount,
    exerciseCount,
    biometricCount,
    noteCount,
    totalWeightGrams: Math.round(totalWeightGrams * 100) / 100,
    hasGramEquivalentWeight,
    totalCalories: Math.round(totalCalories * 10) / 10,
    exerciseCalories: Math.round(exerciseCalories * 10) / 10,
    netCalories: Math.round((totalCalories + exerciseCalories) * 10) / 10,
    syncedAtIso: new Date().toISOString(),
  };
}

/** Inserts an optimistically added food item at the end of its target meal group in `snapshot.foods`. */
export function applyOptimisticAddFood(
  snapshot: DayDiarySnapshot,
  servings: readonly DayServingRef[],
  newItem: DayFoodItem,
  newServing: DayServingRef
): { snapshot: DayDiarySnapshot; servings: DayServingRef[] } {
  const nextFoods = [...snapshot.foods];
  const targetMeal = newItem.meal.trim().toLowerCase();

  let insertIdx = nextFoods.length;
  if (targetMeal) {
    let lastMatchIdx = -1;
    for (let i = 0; i < nextFoods.length; i++) {
      if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
        lastMatchIdx = i;
      }
    }
    const snapshotGroups = snapshot.groups ?? [];
    if (lastMatchIdx >= 0) {
      insertIdx = lastMatchIdx + 1;
    } else if (snapshotGroups.length > 0) {
      // Place before the first item belonging to a group that comes *after* targetMeal in snapshot.groups
      const targetGroupPos = snapshotGroups.findIndex(
        (g) => g.trim().toLowerCase() === targetMeal
      );
      if (targetGroupPos >= 0) {
        for (let i = 0; i < nextFoods.length; i++) {
          const itemGroupPos = snapshotGroups.findIndex(
            (g) => g.trim().toLowerCase() === nextFoods[i].meal.trim().toLowerCase()
          );
          if (itemGroupPos > targetGroupPos) {
            insertIdx = i;
            break;
          }
        }
      }
    }
  }

  nextFoods.splice(insertIdx, 0, newItem);

  const nextGroups = [...(snapshot.groups ?? [])];
  if (
    newItem.meal.trim() &&
    !nextGroups.some((g) => g.trim().toLowerCase() === targetMeal)
  ) {
    nextGroups.push(newItem.meal.trim());
  }

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      groups: nextGroups,
      foods: nextFoods,
    }),
    servings: [...servings, newServing],
  };
}

/** Updates an optimistically edited food row and its matching DayServingRef in place (moving groups if needed). */
export function applyOptimisticEditFood(
  snapshot: DayDiarySnapshot,
  servings: readonly DayServingRef[],
  params: {
    rowIndex: number;
    servingId: string;
    updatedItem: Partial<DayFoodItem>;
    updatedServing: Partial<DayServingRef>;
  }
): { snapshot: DayDiarySnapshot; servings: DayServingRef[] } {
  const nextFoods = [...snapshot.foods];
  if (params.rowIndex >= 0 && params.rowIndex < nextFoods.length) {
    const prev = nextFoods[params.rowIndex];
    const merged: DayFoodItem = { ...prev, ...params.updatedItem };
    const mealChanged =
      prev.meal.trim().toLowerCase() !== merged.meal.trim().toLowerCase();

    if (!mealChanged) {
      nextFoods[params.rowIndex] = merged;
    } else {
      nextFoods.splice(params.rowIndex, 1);
      const targetMeal = merged.meal.trim().toLowerCase();
      let insertIdx = nextFoods.length;
      let lastMatchIdx = -1;
      for (let i = 0; i < nextFoods.length; i++) {
        if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
          lastMatchIdx = i;
        }
      }
      if (lastMatchIdx >= 0) {
        insertIdx = lastMatchIdx + 1;
      }
      nextFoods.splice(insertIdx, 0, merged);
    }
  }

  const nextServings = servings.map((s) =>
    s.servingId === params.servingId ? { ...s, ...params.updatedServing } : s
  );

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      foods: nextFoods,
    }),
    servings: nextServings,
  };
}

/** Removes optimistically deleted food rows and servings immediately from the day snapshot. */
export function applyOptimisticDeleteFoods(
  snapshot: DayDiarySnapshot,
  servings: readonly DayServingRef[],
  rowIndices: readonly number[],
  servingIds: readonly string[]
): { snapshot: DayDiarySnapshot; servings: DayServingRef[] } {
  const removeRowSet = new Set(rowIndices);
  const removeIdSet = new Set(servingIds);
  const nextFoods = snapshot.foods.filter((_, idx) => !removeRowSet.has(idx));
  const nextServings = servings.filter((s) => !s.servingId || !removeIdSet.has(s.servingId));
  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      foods: nextFoods,
    }),
    servings: nextServings,
  };
}

/** Inserts an optimistically added diary note at the end of its target meal group in `snapshot.foods`. */
export function applyOptimisticAddNote(
  snapshot: DayDiarySnapshot,
  notes: readonly DayNoteRef[],
  newItem: DayFoodItem,
  newNote: DayNoteRef
): { snapshot: DayDiarySnapshot; notes: DayNoteRef[] } {
  const nextFoods = [...snapshot.foods];
  const targetMeal = newItem.meal.trim().toLowerCase();

  let insertIdx = nextFoods.length;
  if (targetMeal) {
    let lastMatchIdx = -1;
    for (let i = 0; i < nextFoods.length; i++) {
      if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
        lastMatchIdx = i;
      }
    }
    const snapshotGroups = snapshot.groups ?? [];
    if (lastMatchIdx >= 0) {
      insertIdx = lastMatchIdx + 1;
    } else if (snapshotGroups.length > 0) {
      const targetGroupPos = snapshotGroups.findIndex(
        (g) => g.trim().toLowerCase() === targetMeal
      );
      if (targetGroupPos >= 0) {
        for (let i = 0; i < nextFoods.length; i++) {
          const itemGroupPos = snapshotGroups.findIndex(
            (g) => g.trim().toLowerCase() === nextFoods[i].meal.trim().toLowerCase()
          );
          if (itemGroupPos > targetGroupPos) {
            insertIdx = i;
            break;
          }
        }
      }
    }
  }

  nextFoods.splice(insertIdx, 0, { ...newItem, kind: 'note' });

  const nextGroups = [...(snapshot.groups ?? [])];
  if (
    newItem.meal.trim() &&
    !nextGroups.some((g) => g.trim().toLowerCase() === targetMeal)
  ) {
    nextGroups.push(newItem.meal.trim());
  }

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      groups: nextGroups,
      foods: nextFoods,
    }),
    notes: [...notes, newNote],
  };
}

/** Updates an optimistically edited note row and its matching DayNoteRef in place (moving groups if needed). */
export function applyOptimisticEditNote(
  snapshot: DayDiarySnapshot,
  notes: readonly DayNoteRef[],
  params: {
    rowIndex: number;
    entryId: string;
    updatedItem: Partial<DayFoodItem>;
    updatedNote: Partial<DayNoteRef>;
  }
): { snapshot: DayDiarySnapshot; notes: DayNoteRef[] } {
  const nextFoods = [...snapshot.foods];
  if (params.rowIndex >= 0 && params.rowIndex < nextFoods.length) {
    const prev = nextFoods[params.rowIndex];
    const merged: DayFoodItem = { ...prev, ...params.updatedItem, kind: 'note' };
    const mealChanged =
      prev.meal.trim().toLowerCase() !== merged.meal.trim().toLowerCase();

    if (!mealChanged) {
      nextFoods[params.rowIndex] = merged;
    } else {
      nextFoods.splice(params.rowIndex, 1);
      const targetMeal = merged.meal.trim().toLowerCase();
      let insertIdx = nextFoods.length;
      let lastMatchIdx = -1;
      for (let i = 0; i < nextFoods.length; i++) {
        if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
          lastMatchIdx = i;
        }
      }
      if (lastMatchIdx >= 0) {
        insertIdx = lastMatchIdx + 1;
      } else {
        const snapshotGroups = snapshot.groups ?? [];
        const targetGroupPos = snapshotGroups.findIndex(
          (g) => g.trim().toLowerCase() === targetMeal
        );
        if (targetGroupPos >= 0) {
          for (let i = 0; i < nextFoods.length; i++) {
            const itemGroupPos = snapshotGroups.findIndex(
              (g) => g.trim().toLowerCase() === nextFoods[i].meal.trim().toLowerCase()
            );
            if (itemGroupPos > targetGroupPos) {
              insertIdx = i;
              break;
            }
          }
        }
      }
      nextFoods.splice(insertIdx, 0, merged);
    }
  }

  const nextNotes = notes.map((n) =>
    n.entryId === params.entryId ? { ...n, ...params.updatedNote } : n
  );

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      foods: nextFoods,
    }),
    notes: nextNotes,
  };
}

/** Inserts an optimistically added exercise at the end of its target meal group in `snapshot.foods`. */
export function applyOptimisticAddExercise(
  snapshot: DayDiarySnapshot,
  exercises: readonly DayExerciseRef[],
  newItem: DayFoodItem,
  newExercise: DayExerciseRef
): { snapshot: DayDiarySnapshot; exercises: DayExerciseRef[] } {
  const nextFoods = [...snapshot.foods];
  const targetMeal = newItem.meal.trim().toLowerCase();

  let insertIdx = nextFoods.length;
  if (targetMeal) {
    let lastMatchIdx = -1;
    for (let i = 0; i < nextFoods.length; i++) {
      if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
        lastMatchIdx = i;
      }
    }
    const snapshotGroups = snapshot.groups ?? [];
    if (lastMatchIdx >= 0) {
      insertIdx = lastMatchIdx + 1;
    } else if (snapshotGroups.length > 0) {
      const targetGroupPos = snapshotGroups.findIndex(
        (g) => g.trim().toLowerCase() === targetMeal
      );
      if (targetGroupPos >= 0) {
        for (let i = 0; i < nextFoods.length; i++) {
          const itemGroupPos = snapshotGroups.findIndex(
            (g) => g.trim().toLowerCase() === nextFoods[i].meal.trim().toLowerCase()
          );
          if (itemGroupPos > targetGroupPos) {
            insertIdx = i;
            break;
          }
        }
      }
    }
  }

  nextFoods.splice(insertIdx, 0, { ...newItem, kind: 'exercise' });

  const nextGroups = [...(snapshot.groups ?? [])];
  if (
    newItem.meal.trim() &&
    !nextGroups.some((g) => g.trim().toLowerCase() === targetMeal)
  ) {
    nextGroups.push(newItem.meal.trim());
  }

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      groups: nextGroups,
      foods: nextFoods,
    }),
    exercises: [...exercises, newExercise],
  };
}

/** Updates an optimistically edited exercise row and its matching DayExerciseRef in place (moving groups if needed). */
export function applyOptimisticEditExercise(
  snapshot: DayDiarySnapshot,
  exercises: readonly DayExerciseRef[],
  params: {
    rowIndex: number;
    entryId: string;
    updatedItem: Partial<DayFoodItem>;
    updatedExercise: Partial<DayExerciseRef>;
  }
): { snapshot: DayDiarySnapshot; exercises: DayExerciseRef[] } {
  const nextFoods = [...snapshot.foods];
  if (params.rowIndex >= 0 && params.rowIndex < nextFoods.length) {
    const prev = nextFoods[params.rowIndex];
    const merged: DayFoodItem = { ...prev, ...params.updatedItem, kind: 'exercise' };
    const mealChanged =
      prev.meal.trim().toLowerCase() !== merged.meal.trim().toLowerCase();

    if (!mealChanged) {
      nextFoods[params.rowIndex] = merged;
    } else {
      nextFoods.splice(params.rowIndex, 1);
      const targetMeal = merged.meal.trim().toLowerCase();
      let insertIdx = nextFoods.length;
      let lastMatchIdx = -1;
      for (let i = 0; i < nextFoods.length; i++) {
        if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
          lastMatchIdx = i;
        }
      }
      if (lastMatchIdx >= 0) {
        insertIdx = lastMatchIdx + 1;
      } else {
        const snapshotGroups = snapshot.groups ?? [];
        const targetGroupPos = snapshotGroups.findIndex(
          (g) => g.trim().toLowerCase() === targetMeal
        );
        if (targetGroupPos >= 0) {
          for (let i = 0; i < nextFoods.length; i++) {
            const itemGroupPos = snapshotGroups.findIndex(
              (g) => g.trim().toLowerCase() === nextFoods[i].meal.trim().toLowerCase()
            );
            if (itemGroupPos > targetGroupPos) {
              insertIdx = i;
              break;
            }
          }
        }
      }
      nextFoods.splice(insertIdx, 0, merged);
    }
  }

  const nextExercises = exercises.map((ex) =>
    ex.entryId === params.entryId ? { ...ex, ...params.updatedExercise } : ex
  );

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      foods: nextFoods,
    }),
    exercises: nextExercises,
  };
}

/** Inserts an optimistically added biometric at the end of its target meal group in `snapshot.foods`. */
export function applyOptimisticAddBiometric(
  snapshot: DayDiarySnapshot,
  biometrics: readonly DayBiometricRef[],
  newItem: DayFoodItem,
  newBiometric: DayBiometricRef
): { snapshot: DayDiarySnapshot; biometrics: DayBiometricRef[] } {
  const nextFoods = [...snapshot.foods];
  const targetMeal = newItem.meal.trim().toLowerCase();

  let insertIdx = nextFoods.length;
  if (targetMeal) {
    let lastMatchIdx = -1;
    for (let i = 0; i < nextFoods.length; i++) {
      if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
        lastMatchIdx = i;
      }
    }
    const snapshotGroups = snapshot.groups ?? [];
    if (lastMatchIdx >= 0) {
      insertIdx = lastMatchIdx + 1;
    } else if (snapshotGroups.length > 0) {
      const targetGroupPos = snapshotGroups.findIndex(
        (g) => g.trim().toLowerCase() === targetMeal
      );
      if (targetGroupPos >= 0) {
        for (let i = 0; i < nextFoods.length; i++) {
          const itemGroupPos = snapshotGroups.findIndex(
            (g) => g.trim().toLowerCase() === nextFoods[i].meal.trim().toLowerCase()
          );
          if (itemGroupPos > targetGroupPos) {
            insertIdx = i;
            break;
          }
        }
      }
    }
  }

  nextFoods.splice(insertIdx, 0, { ...newItem, kind: 'biometric' });

  const nextGroups = [...(snapshot.groups ?? [])];
  if (
    newItem.meal.trim() &&
    !nextGroups.some((g) => g.trim().toLowerCase() === targetMeal)
  ) {
    nextGroups.push(newItem.meal.trim());
  }

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      groups: nextGroups,
      foods: nextFoods,
    }),
    biometrics: [...biometrics, newBiometric],
  };
}

/** Updates an optimistically edited biometric row and its matching DayBiometricRef in place (moving groups if needed). */
export function applyOptimisticEditBiometric(
  snapshot: DayDiarySnapshot,
  biometrics: readonly DayBiometricRef[],
  params: {
    rowIndex: number;
    entryId: string;
    updatedItem: Partial<DayFoodItem>;
    updatedBiometric: Partial<DayBiometricRef>;
  }
): { snapshot: DayDiarySnapshot; biometrics: DayBiometricRef[] } {
  const nextFoods = [...snapshot.foods];
  if (params.rowIndex >= 0 && params.rowIndex < nextFoods.length) {
    const prev = nextFoods[params.rowIndex];
    const merged: DayFoodItem = { ...prev, ...params.updatedItem, kind: 'biometric' };
    const mealChanged =
      prev.meal.trim().toLowerCase() !== merged.meal.trim().toLowerCase();

    if (!mealChanged) {
      nextFoods[params.rowIndex] = merged;
    } else {
      nextFoods.splice(params.rowIndex, 1);
      const targetMeal = merged.meal.trim().toLowerCase();
      let insertIdx = nextFoods.length;
      let lastMatchIdx = -1;
      for (let i = 0; i < nextFoods.length; i++) {
        if (nextFoods[i].meal.trim().toLowerCase() === targetMeal) {
          lastMatchIdx = i;
        }
      }
      if (lastMatchIdx >= 0) {
        insertIdx = lastMatchIdx + 1;
      } else {
        const snapshotGroups = snapshot.groups ?? [];
        const targetGroupPos = snapshotGroups.findIndex(
          (g) => g.trim().toLowerCase() === targetMeal
        );
        if (targetGroupPos >= 0) {
          for (let i = 0; i < nextFoods.length; i++) {
            const itemGroupPos = snapshotGroups.findIndex(
              (g) => g.trim().toLowerCase() === nextFoods[i].meal.trim().toLowerCase()
            );
            if (itemGroupPos > targetGroupPos) {
              insertIdx = i;
              break;
            }
          }
        }
      }
      nextFoods.splice(insertIdx, 0, merged);
    }
  }

  const nextBiometrics = biometrics.map((bio) =>
    bio.entryId === params.entryId ? { ...bio, ...params.updatedBiometric } : bio
  );

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      foods: nextFoods,
    }),
    biometrics: nextBiometrics,
  };
}

/** Removes any mix of optimistically deleted food, exercise, biometric, and note rows from the day snapshot and entry caches. */
export function applyOptimisticDeleteEntries(
  snapshot: DayDiarySnapshot,
  entries: {
    servings: readonly DayServingRef[];
    exercises?: readonly DayExerciseRef[];
    biometrics?: readonly DayBiometricRef[];
    notes: readonly DayNoteRef[];
  },
  params: {
    rowIndices: readonly number[];
    servingIds: readonly string[];
    exerciseIds?: readonly string[];
    biometricIds?: readonly string[];
    noteIds: readonly string[];
  }
): {
  snapshot: DayDiarySnapshot;
  servings: DayServingRef[];
  exercises: DayExerciseRef[];
  biometrics: DayBiometricRef[];
  notes: DayNoteRef[];
} {
  const removeRowSet = new Set(params.rowIndices);
  const removeServingSet = new Set(params.servingIds);
  const removeExerciseSet = new Set(params.exerciseIds ?? []);
  const removeBiometricSet = new Set(params.biometricIds ?? []);
  const removeNoteSet = new Set(params.noteIds);
  const nextFoods = snapshot.foods.filter((_, idx) => !removeRowSet.has(idx));
  const nextServings = entries.servings.filter(
    (s) => !s.servingId || !removeServingSet.has(s.servingId)
  );
  const nextExercises = (entries.exercises ?? []).filter(
    (ex) => !ex.entryId || !removeExerciseSet.has(ex.entryId)
  );
  const nextBiometrics = (entries.biometrics ?? []).filter(
    (bio) => !bio.entryId || !removeBiometricSet.has(bio.entryId)
  );
  const nextNotes = entries.notes.filter((n) => !n.entryId || !removeNoteSet.has(n.entryId));
  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      foods: nextFoods,
    }),
    servings: nextServings,
    exercises: nextExercises,
    biometrics: nextBiometrics,
    notes: nextNotes,
  };
}

/**
 * Optimistically moves or reorders dragged/selected food rows inside `snapshot.foods`
 * and updates the corresponding `group`/`order` fields on `servings`.
 */
export function applyOptimisticMoveOrReorderFoods(
  snapshot: DayDiarySnapshot,
  servings: readonly DayServingRef[],
  params: {
    movedRowIndices: readonly number[];
    targetGroupLabel: string;
    targetRowIndex: number | null;
    position: DropInsertPosition;
    orderChanges: readonly ServingOrderChange[];
  }
): { snapshot: DayDiarySnapshot; servings: DayServingRef[] } {
  const movedSet = new Set(params.movedRowIndices);
  const movedItems: DayFoodItem[] = [];
  const remaining: Array<{ origIdx: number; item: DayFoodItem }> = [];

  for (let i = 0; i < snapshot.foods.length; i++) {
    const item = snapshot.foods[i];
    if (movedSet.has(i)) {
      movedItems.push({
        ...item,
        meal: params.targetGroupLabel || item.meal,
      });
    } else {
      remaining.push({ origIdx: i, item });
    }
  }

  let insertPos = remaining.length;
  if (params.position !== 'end' && params.targetRowIndex !== null) {
    const anchorPos = remaining.findIndex((r) => r.origIdx === params.targetRowIndex);
    if (anchorPos >= 0) {
      insertPos = params.position === 'before' ? anchorPos : anchorPos + 1;
    }
  } else {
    // Insert at the end of targetGroupLabel (or ordered position in snapshot.groups)
    const targetMealLower = params.targetGroupLabel.trim().toLowerCase();
    let lastInGroup = -1;
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i].item.meal.trim().toLowerCase() === targetMealLower) {
        lastInGroup = i;
      }
    }
    const snapshotGroups = snapshot.groups ?? [];
    if (lastInGroup >= 0) {
      insertPos = lastInGroup + 1;
    } else if (targetMealLower && snapshotGroups.length > 0) {
      const targetGroupPos = snapshotGroups.findIndex(
        (g) => g.trim().toLowerCase() === targetMealLower
      );
      if (targetGroupPos >= 0) {
        for (let i = 0; i < remaining.length; i++) {
          const itemGroupPos = snapshotGroups.findIndex(
            (g) => g.trim().toLowerCase() === remaining[i].item.meal.trim().toLowerCase()
          );
          if (itemGroupPos > targetGroupPos) {
            insertPos = i;
            break;
          }
        }
      }
    }
  }

  const nextFoods: DayFoodItem[] = [
    ...remaining.slice(0, insertPos).map((r) => r.item),
    ...movedItems,
    ...remaining.slice(insertPos).map((r) => r.item),
  ];

  const changeById = new Map<string, ServingOrderChange>();
  for (const ch of params.orderChanges) {
    if (ch.serving.servingId) {
      changeById.set(ch.serving.servingId, ch);
    }
  }

  const nextServings = servings.map((s) => {
    const ch = s.servingId ? changeById.get(s.servingId) : undefined;
    return ch ? { ...s, group: ch.newGroup, order: ch.newOrder } : s;
  });

  return {
    snapshot: rebuildDaySnapshotTotals({
      ...snapshot,
      foods: nextFoods,
    }),
    servings: nextServings,
  };
}

/**
 * Optimistically moves or reorders any mix of food, exercise, biometric, and note rows inside
 * `snapshot.foods` and updates `servings`, `exercises`, `biometrics`, and `notes` caches together.
 */
export function applyOptimisticMoveOrReorderEntries(
  snapshot: DayDiarySnapshot,
  entries: {
    servings: readonly DayServingRef[];
    exercises: readonly DayExerciseRef[];
    biometrics?: readonly DayBiometricRef[];
    notes: readonly DayNoteRef[];
  },
  params: {
    movedRowIndices: readonly number[];
    targetGroupLabel: string;
    targetRowIndex: number | null;
    position: DropInsertPosition;
    orderChanges: readonly UnifiedOrderChange[];
  }
): {
  snapshot: DayDiarySnapshot;
  servings: DayServingRef[];
  exercises: DayExerciseRef[];
  biometrics: DayBiometricRef[];
  notes: DayNoteRef[];
} {
  const servingChanges: ServingOrderChange[] = [];
  const exerciseChangeById = new Map<string, UnifiedOrderChange>();
  const biometricChangeById = new Map<string, UnifiedOrderChange>();
  const noteChangeById = new Map<string, UnifiedOrderChange>();

  for (const ch of params.orderChanges) {
    if (ch.entry.kind === 'food') {
      servingChanges.push({
        serving: ch.entry.serving,
        newGroup: ch.newGroup,
        newOrder: ch.newOrder,
      });
    } else if (ch.entry.kind === 'exercise') {
      exerciseChangeById.set(ch.entry.exercise.entryId, ch);
    } else if (ch.entry.kind === 'biometric') {
      biometricChangeById.set(ch.entry.biometric.entryId, ch);
    } else {
      noteChangeById.set(ch.entry.note.entryId, ch);
    }
  }

  const base = applyOptimisticMoveOrReorderFoods(snapshot, entries.servings, {
    movedRowIndices: params.movedRowIndices,
    targetGroupLabel: params.targetGroupLabel,
    targetRowIndex: params.targetRowIndex,
    position: params.position,
    orderChanges: servingChanges,
  });

  const nextExercises = entries.exercises.map((ex) => {
    const ch = exerciseChangeById.get(ex.entryId);
    return ch ? { ...ex, group: ch.newGroup, order: ch.newOrder } : ex;
  });

  const nextBiometrics = (entries.biometrics ?? []).map((bio) => {
    const ch = biometricChangeById.get(bio.entryId);
    return ch ? { ...bio, group: ch.newGroup, order: ch.newOrder } : bio;
  });

  const nextNotes = entries.notes.map((n) => {
    const ch = noteChangeById.get(n.entryId);
    return ch ? { ...n, group: ch.newGroup, order: ch.newOrder } : n;
  });

  return {
    snapshot: base.snapshot,
    servings: base.servings,
    exercises: nextExercises,
    biometrics: nextBiometrics,
    notes: nextNotes,
  };
}

/**
 * Matches a newly created server `DayServingRef` from `getDayInfo` against an
 * optimistic pending serving so follow-up queued edits/moves/deletes resolve to
 * the real Cronometer `servingId`.
 */
export function matchReconciledServerServingId(
  serverServings: readonly DayServingRef[],
  knownRealIdsBeforeAdd: ReadonlySet<string>,
  expected: { foodId: number; measureId: number; group: number; quantity: number }
): string | null {
  const candidates = serverServings.filter(
    (s) =>
      s.servingId &&
      !knownRealIdsBeforeAdd.has(s.servingId) &&
      s.foodId === expected.foodId
  );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0].servingId;

  const exact = candidates.find(
    (s) =>
      s.measureId === expected.measureId &&
      s.group === expected.group &&
      Math.abs(s.quantity - expected.quantity) < 0.05
  );
  return exact?.servingId ?? candidates[candidates.length - 1].servingId;
}

/**
 * Single-responsibility FIFO background sync queue for Day View RPC mutations.
 * Serializes writes, tracks temporary-to-server serving ID reconciliation, coalesces
 * post-drain Cronometer refreshes, and notifies the Status Bar of live progress.
 */
export class DaySyncQueue implements DaySyncQueuePort {
  private callbacks: DaySyncQueueCallbacks = {};
  private readonly queue: DaySyncTask[] = [];
  private readonly tempIdMap = new Map<string, string>();
  private readonly touchedIsoDates = new Set<string>();
  private processing = false;
  private activeTask: DaySyncTask | null = null;
  private disposed = false;
  private syncedResetTimer: number | null = null;
  private beforeUnloadHandler: ((ev: BeforeUnloadEvent) => void) | null = null;

  private status: DaySyncQueueStatus = {
    state: 'idle',
    pendingCount: 0,
    activeLabel: '',
    lastError: null,
  };

  public setCallbacks(callbacks: DaySyncQueueCallbacks): void {
    this.callbacks = callbacks;
  }

  public getStatus(): DaySyncQueueStatus {
    return { ...this.status };
  }

  public hasPendingWork(isoDate?: string): boolean {
    if (!isoDate) {
      return this.processing || this.queue.length > 0;
    }
    if (this.activeTask?.isoDate === isoDate) return true;
    return this.queue.some((t) => t.isoDate === isoDate);
  }

  public enqueue(task: DaySyncTask): void {
    if (this.disposed) return;
    this.clearSyncedResetTimer();
    this.queue.push(task);
    this.touchedIsoDates.add(task.isoDate);
    this.emitStatus({
      state: 'syncing',
      pendingCount: this.queue.length + (this.activeTask ? 1 : 0),
      activeLabel: this.activeTask?.label || task.label,
      lastError: null,
    });
    this.ensureBeforeUnloadGuard(true);

    if (!this.processing) {
      void this.drain();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.tempIdMap.clear();
    this.touchedIsoDates.clear();
    this.activeTask = null;
    this.processing = false;
    this.clearSyncedResetTimer();
    this.ensureBeforeUnloadGuard(false);
  }

  private async drain(): Promise<void> {
    if (this.processing || this.disposed) return;
    this.processing = true;
    let hadError = false;

    const ctx: DaySyncTaskContext = {
      resolveServingId: (id: string): string => this.tempIdMap.get(id) ?? id,
      registerReconciledServingId: (tempId: string, realServingId: string): void => {
        if (tempId && realServingId) {
          this.tempIdMap.set(tempId, realServingId);
        }
      },
    };

    try {
      while (!this.disposed && this.queue.length > 0) {
        const task = this.queue.shift()!;
        this.activeTask = task;
        this.emitStatus({
          state: 'syncing',
          pendingCount: this.queue.length + 1,
          activeLabel: task.label,
          lastError: null,
        });

        try {
          await task.run(ctx);
        } catch (err) {
          hadError = true;
          const message = err instanceof Error ? err.message : String(err);
          this.emitStatus({
            state: 'error',
            pendingCount: this.queue.length,
            activeLabel: task.label,
            lastError: message,
          });
          this.callbacks.onTaskError?.(task.isoDate, task.label, err);
        }
      }

      this.activeTask = null;
      if (this.disposed) return;

      const datesToReconcile: CalendarDate[] = [];
      for (const iso of this.touchedIsoDates) {
        const parsed = parseIsoDateKey(iso);
        if (parsed) datesToReconcile.push(parsed);
      }
      this.touchedIsoDates.clear();

      if (!hadError && datesToReconcile.length > 0 && this.callbacks.onIdleReconcile) {
        this.emitStatus({
          state: 'syncing',
          pendingCount: 1,
          activeLabel: 'Finalizing sync with Cronometer…',
          lastError: null,
        });
        try {
          await this.callbacks.onIdleReconcile(datesToReconcile);
        } catch {
          // Non-fatal background reconcile; optimistic state already matches server writes
        }
      }
    } finally {
      this.activeTask = null;
      this.processing = false;

      if (!this.disposed && this.queue.length > 0) {
        // New tasks arrived while finalizing reconciliation — keep draining
        void this.drain();
      } else if (!this.disposed) {
        this.ensureBeforeUnloadGuard(false);
        this.tempIdMap.clear();
        if (!hadError) {
          this.emitStatus({
            state: 'synced',
            pendingCount: 0,
            activeLabel: 'Synced with Cronometer',
            lastError: null,
          });
          this.scheduleIdleReset(1800);
        } else {
          this.scheduleIdleReset(4500);
        }
      }
    }
  }

  private emitStatus(next: DaySyncQueueStatus): void {
    this.status = next;
    this.callbacks.onStatusChange?.(this.getStatus());
  }

  private scheduleIdleReset(delayMs: number): void {
    this.clearSyncedResetTimer();
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
      this.emitStatus({ state: 'idle', pendingCount: 0, activeLabel: '', lastError: null });
      return;
    }
    this.syncedResetTimer = window.setTimeout(() => {
      this.syncedResetTimer = null;
      if (!this.disposed && !this.processing && this.queue.length === 0) {
        this.emitStatus({ state: 'idle', pendingCount: 0, activeLabel: '', lastError: null });
      }
    }, delayMs);
  }

  private clearSyncedResetTimer(): void {
    if (this.syncedResetTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.syncedResetTimer);
      this.syncedResetTimer = null;
    }
  }

  private ensureBeforeUnloadGuard(active: boolean): void {
    if (typeof window === 'undefined') return;
    if (active && !this.beforeUnloadHandler) {
      this.beforeUnloadHandler = (ev: BeforeUnloadEvent): void => {
        if (this.processing || this.queue.length > 0) {
          ev.preventDefault();
          ev.returnValue = '';
        }
      };
      window.addEventListener('beforeunload', this.beforeUnloadHandler);
    } else if (!active && this.beforeUnloadHandler) {
      window.removeEventListener('beforeunload', this.beforeUnloadHandler);
      this.beforeUnloadHandler = null;
    }
  }
}
