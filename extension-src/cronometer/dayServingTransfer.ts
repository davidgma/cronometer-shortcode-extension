// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure domain helpers for Phase 1B-2 food serving transfers — in-memory
 * food clipboard state, timestamp resolution across dates/groups, sequential meal-group
 * order assignment, drag-and-drop reorder diffs, and scroll-capture collapse guards.
 * Docs:
 * - Date: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date
 * - Array.prototype.sort: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/sort
 */

import type { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { formatShortDisplayDate, parseIsoDateKey } from './calendarPanel.ts';
import { matchFoodRowsToServingMap } from './daySelection.ts';
import type { DayFoodItem } from './daySyncController.ts';
import {
  BiometricCatalogData,
  normalizeBiometricUnitLabel,
} from './directRpcProtocol.ts';
import type {
  DayBiometricRef,
  DayExerciseRef,
  DayNoteRef,
  DayOrderedEntryRef,
  DayServingRef,
} from './nutrientEngine.ts';

export interface FoodClipboardEntry {
  kind?: 'food';
  foodId: number;
  foodName: string;
  measureId: number;
  /** Cronometer normalized base grams (matches DayServingRef.quantity and updateDiary quantity). */
  quantity: number;
  /** Human-readable display metric for UI previews (e.g. "150 g"). */
  amountLabel: string;
  /** Original meal group index on the source day. */
  group: number;
  /** Original meal group label on the source day (e.g. "Breakfast"). */
  groupLabel: string;
  /** Original HH:MM timestamp (or empty string if none). */
  time: string;
  /** Original seconds component (0-59). */
  seconds: number;
  /** Optional Cronometer translationId preserved for exact display-name fidelity. */
  translationId: number;
  /** Stable Cronometer servingId from the source day (used when deleting after Cut+Paste). */
  sourceEntryId?: string;
}

export interface NoteClipboardEntry {
  kind: 'note';
  text: string;
  metadata: string | null;
  group: number;
  groupLabel: string;
  time: string;
  seconds: number;
  /** Stable Cronometer note entryId from the source day (used when deleting after Cut+Paste). */
  sourceEntryId?: string;
}

export interface ExerciseClipboardEntry {
  kind: 'exercise';
  activityId: number;
  activitySpecId: number;
  name: string;
  minutes: number;
  /** Cronometer wire calories (negative double). */
  calories: number;
  calorieOverride: boolean;
  weightLbs: number;
  group: number;
  groupLabel: string;
  time: string;
  seconds: number;
  source: string | null;
  shortVal: number | null;
  field7: number;
  field8: number;
  /** Stable Cronometer exercise entryId from the source day (used when deleting after Cut+Paste). */
  sourceEntryId?: string;
}

export interface BiometricClipboardEntry {
  kind: 'biometric';
  metricId: number;
  metricName: string;
  unitId: number;
  unitName: string;
  amount: number;
  group: number;
  groupLabel: string;
  time: string;
  seconds: number;
  meta: string | null;
  externalId: string | null;
  source: string | null;
  shortVal: number | null;
  extraIntObj: number | null;
  field9: number;
  field10: number;
  /** Stable Cronometer biometric entryId from the source day (used when deleting after Cut+Paste). */
  sourceEntryId?: string;
}

export type DayClipboardEntry =
  | FoodClipboardEntry
  | NoteClipboardEntry
  | ExerciseClipboardEntry
  | BiometricClipboardEntry;

export type DayClipboardMode = 'copy' | 'cut';

export interface FoodClipboardState {
  /** Whether pasting duplicates ('copy', default) or moves and deletes source entries ('cut'). */
  mode?: DayClipboardMode;
  sourceIsoDate: string;
  /** Non-null when all copied entries came from the same meal group. */
  sourceGroupIndex: number | null;
  sourceGroupLabel: string;
  entries: DayClipboardEntry[];
  copiedAtMs: number;
}

/** Returns true when the diary clipboard is armed for a Cut (move-on-paste) operation. */
export function isClipboardCutMode(clipboard: FoodClipboardState | null | undefined): boolean {
  return clipboard?.mode === 'cut' && clipboard.entries.length > 0;
}

/** Returns stable `kind:entryId` keys for source entries pending deletion in a Cut clipboard for `isoDate`. */
export function getClipboardCutSourceKeysForIso(
  clipboard: FoodClipboardState | null | undefined,
  isoDate: string
): Set<string> {
  const keys = new Set<string>();
  if (!clipboard || clipboard.mode !== 'cut' || clipboard.sourceIsoDate !== isoDate) {
    return keys;
  }
  for (const entry of clipboard.entries) {
    if (!entry.sourceEntryId) continue;
    const kind = entry.kind ?? 'food';
    keys.add(`${kind}:${entry.sourceEntryId}`);
  }
  return keys;
}

export interface ResolvedServingHms {
  hour: number;
  minute: number;
  second: number;
}

export interface ServingOrderChange {
  serving: DayServingRef;
  newGroup: number;
  newOrder: number;
}

export interface UnifiedOrderChange {
  entry: DayOrderedEntryRef;
  newGroup: number;
  newOrder: number;
}

export type DropInsertPosition = 'before' | 'after' | 'end';

/** Parses a Cronometer HH:MM (or HH:MM:SS) time string into validated hour/minute/second parts. */
export function parseServingTimeParts(
  timeStr: string | null | undefined,
  fallbackSeconds = 0
): ResolvedServingHms | null {
  const trimmed = String(timeStr ?? '').trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const parsedSec =
    match[3] !== undefined
      ? Number.parseInt(match[3], 10)
      : Number.isInteger(fallbackSeconds)
        ? fallbackSeconds
        : 0;
  if (
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }
  const second = Math.max(0, Math.min(59, Math.trunc(parsedSec)));
  return { hour, minute, second };
}

/**
 * Resolves the timestamp to write when copying/pasting/duplicating a food serving:
 * - When `preserveOriginalTime` is false: always uses `now`.
 * - When `preserveOriginalTime` is true:
 *   - Copying/pasting to a *different* meal group on the *same* day uses `now`
 *     (e.g. copying a Breakfast item to Dinner logs Dinner's current time).
 *   - Copying to another date, or duplicating within the same group, preserves
 *     the original HH:MM:SS timestamp (falling back to `now` if the original had none).
 */
export function resolvePastedTimestamp(params: {
  originalTime: string;
  originalSeconds?: number;
  sourceIsoDate: string;
  targetIsoDate: string;
  sourceGroupIndex: number | null;
  targetGroupIndex: number;
  preserveOriginalTime: boolean;
  now?: Date;
}): ResolvedServingHms {
  const now = params.now ?? new Date();
  const nowHms: ResolvedServingHms = {
    hour: now.getHours(),
    minute: now.getMinutes(),
    second: now.getSeconds(),
  };

  if (!params.preserveOriginalTime) {
    return nowHms;
  }

  const sameDayDifferentGroup =
    params.sourceIsoDate === params.targetIsoDate &&
    params.sourceGroupIndex !== null &&
    params.sourceGroupIndex !== params.targetGroupIndex;

  if (sameDayDifferentGroup) {
    return nowHms;
  }

  return parseServingTimeParts(params.originalTime, params.originalSeconds ?? 0) ?? nowHms;
}

/**
 * Rounds a local Date to the nearest 5-minute mark (seconds zeroed).
 * Clamps at `23:55` (rather than wrapping to `00:00`) so late-night entries
 * logged at 23:58–23:59 remain at the end of the current diary day.
 */
export function roundDateToNearestFiveMinutes(date: Date = new Date()): ResolvedServingHms {
  const totalMinutes = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
  const rounded = Math.round(totalMinutes / 5) * 5;
  const clamped = Math.max(0, Math.min(23 * 60 + 55, rounded));
  return {
    hour: Math.floor(clamped / 60),
    minute: clamped % 60,
    second: 0,
  };
}

/** Formats a resolved hour/minute pair as zero-padded 24-hour `HH:MM`. */
export function formatHmsHhMm(hms: Pick<ResolvedServingHms, 'hour' | 'minute'>): string {
  const hh = String(Math.max(0, Math.min(23, Math.trunc(hms.hour)))).padStart(2, '0');
  const mm = String(Math.max(0, Math.min(59, Math.trunc(hms.minute)))).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface TimestampPresetSlots {
  /** Nearest 5-minute default timestamp (clamped at 23:55). */
  defaultHms: ResolvedServingHms;
  /** Formatted 24-hour `HH:MM` default timestamp (e.g. `14:05`). */
  defaultTime: string;
  /** Up to `countEachSide` strictly earlier 10-minute marks in chronological order within `00:00`–`23:50`. */
  earlierTimes: string[];
  /** Up to `countEachSide` strictly later 10-minute marks in chronological order within `00:00`–`23:50`. */
  laterTimes: string[];
}

/**
 * Computes the nearest-5-minute default timestamp and up to `countEachSide`
 * strictly earlier and strictly later rounded 10-minute quick-pick buttons
 * bounded to the current diary day (`00:00`–`23:50`).
 */
export function computeTenMinuteTimestampPresets(
  date: Date = new Date(),
  countEachSide = 5
): TimestampPresetSlots {
  const count = Math.max(0, Math.trunc(countEachSide));
  const defaultHms = roundDateToNearestFiveMinutes(date);
  const defaultTime = formatHmsHhMm(defaultHms);
  const defaultMins = defaultHms.hour * 60 + defaultHms.minute;

  const firstEarlier =
    defaultMins % 10 === 0 ? defaultMins - 10 : Math.floor(defaultMins / 10) * 10;
  const earlierDesc: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const mins = firstEarlier - i * 10;
    if (mins < 0) break;
    earlierDesc.push(formatHmsHhMm({ hour: Math.floor(mins / 60), minute: mins % 60 }));
  }

  const firstLater =
    defaultMins % 10 === 0 ? defaultMins + 10 : Math.ceil(defaultMins / 10) * 10;
  const laterTimes: string[] = [];
  const maxTenMinSlot = 23 * 60 + 50;
  for (let i = 0; i < count; i += 1) {
    const mins = firstLater + i * 10;
    if (mins > maxTenMinSlot) break;
    laterTimes.push(formatHmsHhMm({ hour: Math.floor(mins / 60), minute: mins % 60 }));
  }

  return {
    defaultHms,
    defaultTime,
    earlierTimes: earlierDesc.reverse(),
    laterTimes,
  };
}

/**
 * Parses a user-entered 24-hour timestamp into validated hour/minute/second parts.
 * Accepts `HH:MM`, `H:MM`, `HH:MM:SS`, dot-separated `HH.MM`, and compact 3- or 4-digit
 * shorthand such as `1345` (`13:45`) or `930` (`09:30`).
 */
export function parseFlexibleTimeInputToHms(raw: string): ResolvedServingHms | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;

  const colonParsed = parseServingTimeParts(trimmed, 0);
  if (colonParsed) return colonParsed;

  const dotMatch = trimmed.match(/^(\d{1,2})\.(\d{2})$/);
  if (dotMatch) {
    return parseServingTimeParts(`${dotMatch[1]}:${dotMatch[2]}`, 0);
  }

  const compactMatch = trimmed.match(/^(\d{3,4})$/);
  if (compactMatch) {
    const digits = compactMatch[1];
    const hourStr = digits.length === 3 ? digits.slice(0, 1) : digits.slice(0, 2);
    const minStr = digits.slice(-2);
    return parseServingTimeParts(`${hourStr}:${minStr}`, 0);
  }

  return null;
}

/**
 * Returns `true` when pasting `clipboard` onto `targetIsoDate` should preserve
 * each entry's original meal group rather than collapsing everything into the
 * currently selected group:
 * - True only when copied items came from multiple groups (`sourceGroupIndex === null`)
 *   AND the destination is a different day (`sourceIsoDate !== targetIsoDate`).
 * - False when all copied items came from one group, or when pasting into the same day.
 */
export function shouldPreserveOriginalGroupsOnPaste(
  clipboard: FoodClipboardState | null,
  targetIsoDate: string
): boolean {
  if (!clipboard || clipboard.entries.length === 0) return false;
  return clipboard.sourceGroupIndex === null && clipboard.sourceIsoDate !== targetIsoDate;
}

/**
 * Resolves the destination meal group index and label for a single clipboard entry,
 * applying the cross-day multi-group preservation rule.
 */
export function resolvePasteEntryTargetGroup(params: {
  clipboard: FoodClipboardState;
  entry: DayClipboardEntry;
  targetIsoDate: string;
  explicitGroup: { index: number; label: string } | null;
  mealGroups: ReadonlyArray<{ index: number; label: string }>;
}): { index: number; label: string; preservedOriginalGroup: boolean } {
  const preserveOriginalGroup = shouldPreserveOriginalGroupsOnPaste(
    params.clipboard,
    params.targetIsoDate
  );

  if (!preserveOriginalGroup && params.explicitGroup) {
    return {
      index: params.explicitGroup.index,
      label: params.explicitGroup.label,
      preservedOriginalGroup: false,
    };
  }

  const byIndex = params.mealGroups.find((g) => g.index === params.entry.group);
  if (byIndex) {
    return {
      index: byIndex.index,
      label: byIndex.label || params.entry.groupLabel || '',
      preservedOriginalGroup: preserveOriginalGroup,
    };
  }

  const wantedLabel = params.entry.groupLabel.trim().toLowerCase();
  if (wantedLabel) {
    const byLabel = params.mealGroups.find((g) => g.label.trim().toLowerCase() === wantedLabel);
    if (byLabel) {
      return {
        index: byLabel.index,
        label: byLabel.label,
        preservedOriginalGroup: preserveOriginalGroup,
      };
    }
  }

  const fallback = params.mealGroups[0];
  return {
    index: fallback?.index ?? params.entry.group,
    label: fallback?.label || params.entry.groupLabel || '',
    preservedOriginalGroup: preserveOriginalGroup,
  };
}

/**
 * Computes `count` sequential 1-based `order` values for appending items to `targetGroupIndex`.
 */
export function computeSequentialGroupOrders(
  existingServings: readonly DayServingRef[],
  targetGroupIndex: number,
  count: number
): number[] {
  if (!Number.isInteger(count) || count <= 0) return [];
  let maxOrder = 0;
  for (const serving of existingServings) {
    if (serving.group === targetGroupIndex && serving.order > maxOrder) {
      maxOrder = serving.order;
    }
  }
  const orders: number[] = [];
  for (let i = 1; i <= count; i++) {
    orders.push(maxOrder + i);
  }
  return orders;
}

/**
 * Computes the minimal set of `editServing` group/order updates required to move
 * or reorder `draggedServingIds` into `targetGroupIndex` at the requested slot
 * (`before` or `after` `targetServingId`, or at the `end` of the group).
 *
 * Only returns servings whose `group` or `order` actually changes so unchanged
 * rows do not trigger unnecessary RPC round-trips.
 */
export function computeReorderedGroupUpdates(params: {
  allServings: readonly DayServingRef[];
  draggedServingIds: readonly string[];
  targetGroupIndex: number;
  targetServingId?: string | null;
  dropPosition: DropInsertPosition;
}): ServingOrderChange[] {
  const draggedSet = new Set(
    params.draggedServingIds.map((id) => String(id).trim()).filter((id) => id.length > 0)
  );
  if (draggedSet.size === 0) return [];

  // Preserve dragged items in their existing order within allServings
  const dragged: DayServingRef[] = [];
  for (const serving of params.allServings) {
    if (serving.servingId && draggedSet.has(serving.servingId)) {
      dragged.push(serving);
    }
  }
  if (dragged.length === 0) return [];

  // Dropping onto one of the dragged items themselves is a no-op
  if (params.targetServingId && draggedSet.has(params.targetServingId)) {
    return [];
  }

  // Remaining items in the target group sorted stably by order
  const targetRemaining = params.allServings
    .map((serving, index) => ({ serving, index }))
    .filter(
      ({ serving }) =>
        serving.group === params.targetGroupIndex &&
        (!serving.servingId || !draggedSet.has(serving.servingId))
    )
    .sort((a, b) => a.serving.order - b.serving.order || a.index - b.index)
    .map((entry) => entry.serving);

  let insertIndex = targetRemaining.length;
  if (params.dropPosition !== 'end' && params.targetServingId) {
    const anchorIdx = targetRemaining.findIndex((s) => s.servingId === params.targetServingId);
    if (anchorIdx >= 0) {
      insertIndex = params.dropPosition === 'before' ? anchorIdx : anchorIdx + 1;
    }
  }

  const finalTargetList: DayServingRef[] = [
    ...targetRemaining.slice(0, insertIndex),
    ...dragged,
    ...targetRemaining.slice(insertIndex),
  ];

  const changes: ServingOrderChange[] = [];
  for (let i = 0; i < finalTargetList.length; i++) {
    const serving = finalTargetList[i];
    const desiredOrder = i + 1;
    if (serving.group !== params.targetGroupIndex || serving.order !== desiredOrder) {
      changes.push({
        serving,
        newGroup: params.targetGroupIndex,
        newOrder: desiredOrder,
      });
    }
  }

  return changes;
}

/** Normalizes an exercise name for matching, stripping Cronometer's trailing ", null" suffix when present. */
export function normalizeExerciseMatchName(raw: string): string {
  return String(raw ?? '')
    .replace(/,\s*null\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Combines Serving, Exercise, Biometric, and Note refs into a unified ordered-entry list with stable keys. */
export function buildDayOrderedEntryRefs(
  servings: readonly DayServingRef[],
  exercises: readonly DayExerciseRef[],
  notes: readonly DayNoteRef[],
  biometrics: readonly DayBiometricRef[] = []
): DayOrderedEntryRef[] {
  const result: DayOrderedEntryRef[] = [];
  for (const serving of servings) {
    if (!serving.servingId) continue;
    result.push({
      kind: 'food',
      key: `food:${serving.servingId}`,
      group: serving.group,
      order: serving.order,
      serving,
    });
  }
  for (const exercise of exercises) {
    if (!exercise.entryId) continue;
    result.push({
      kind: 'exercise',
      key: `exercise:${exercise.entryId}`,
      group: exercise.group,
      order: exercise.order,
      exercise,
    });
  }
  for (const biometric of biometrics) {
    if (!biometric.entryId) continue;
    result.push({
      kind: 'biometric',
      key: `biometric:${biometric.entryId}`,
      group: biometric.group,
      order: biometric.order,
      biometric,
    });
  }
  for (const note of notes) {
    if (!note.entryId) continue;
    result.push({
      kind: 'note',
      key: `note:${note.entryId}`,
      group: note.group,
      order: note.order,
      note,
    });
  }
  return result;
}

/**
 * Computes sequential 1-based `order` values strictly after all existing foods,
 * exercises, biometrics, and notes in `targetGroupIndex`.
 */
export function computeNextGroupOrderForAllEntries(
  servings: readonly DayServingRef[],
  exercises: readonly DayExerciseRef[],
  notes: readonly DayNoteRef[],
  targetGroupIndex: number,
  count: number,
  biometrics: readonly DayBiometricRef[] = []
): number[] {
  if (!Number.isInteger(count) || count <= 0) return [];
  let maxOrder = 0;
  for (const s of servings) {
    if (s.group === targetGroupIndex && s.order > maxOrder) maxOrder = s.order;
  }
  for (const ex of exercises) {
    if (ex.group === targetGroupIndex && ex.order > maxOrder) maxOrder = ex.order;
  }
  for (const bio of biometrics) {
    if (bio.group === targetGroupIndex && bio.order > maxOrder) maxOrder = bio.order;
  }
  for (const n of notes) {
    if (n.group === targetGroupIndex && n.order > maxOrder) maxOrder = n.order;
  }
  const orders: number[] = [];
  for (let i = 1; i <= count; i++) {
    orders.push(maxOrder + i);
  }
  return orders;
}

/**
 * Deterministically maps Day View row indices (foods, exercises, biometrics, and notes)
 * to their corresponding server `DayOrderedEntryRef` objects from `getDayInfo`.
 */
export function matchDayRowsToOrderedEntries(params: {
  foods: readonly DayFoodItem[];
  rowIndices: readonly number[];
  servings: readonly DayServingRef[];
  exercises: readonly DayExerciseRef[];
  biometrics?: readonly DayBiometricRef[];
  notes: readonly DayNoteRef[];
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  biometricCatalog?: BiometricCatalogData | null;
  mealGroupIndexByName?: ReadonlyMap<string, number>;
}): Map<number, DayOrderedEntryRef> {
  const matched = new Map<number, DayOrderedEntryRef>();
  const uniqueIndices = Array.from(
    new Set(params.rowIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < params.foods.length))
  ).sort((a, b) => a - b);
  if (uniqueIndices.length === 0) return matched;

  // 1. Match food rows via single-pass deterministic food-to-serving map
  const foodIndices = uniqueIndices.filter((i) => (params.foods[i]?.kind ?? 'food') === 'food');
  if (foodIndices.length > 0 && params.servings.length > 0) {
    const servingByRowIdx = matchFoodRowsToServingMap(
      params.foods,
      params.servings,
      params.profilesById
    );
    for (const rowIdx of foodIndices) {
      const chosen = servingByRowIdx.get(rowIdx);
      if (chosen?.servingId) {
        matched.set(rowIdx, {
          kind: 'food',
          key: `food:${chosen.servingId}`,
          group: chosen.group,
          order: chosen.order,
          serving: chosen,
        });
      }
    }
  }

  // 2. Match exercise rows against DayExerciseRef[]
  const exerciseIndices = uniqueIndices.filter((i) => params.foods[i]?.kind === 'exercise');
  if (exerciseIndices.length > 0 && params.exercises.length > 0) {
    const usedExerciseIds = new Set<string>();
    for (const rowIdx of exerciseIndices) {
      const item = params.foods[rowIdx];
      const wantedName = normalizeExerciseMatchName(item.name);
      const wantedTime = (item.time || '').trim();
      const wantedGroup = params.mealGroupIndexByName?.get(item.meal.trim().toLowerCase());

      let best: DayExerciseRef | null = null;
      let bestScore = -1;
      for (const ex of params.exercises) {
        if (usedExerciseIds.has(ex.entryId)) continue;
        const exName = normalizeExerciseMatchName(ex.name);
        let score = 0;
        if (wantedName && exName === wantedName) {
          score += 100;
        } else if (wantedName && (exName.includes(wantedName) || wantedName.includes(exName))) {
          score += 60;
        }
        if (wantedGroup !== undefined && ex.group === wantedGroup) score += 25;
        if (wantedTime && ex.time === wantedTime) score += 15;
        if (
          typeof item.weight === 'number' &&
          Number.isFinite(item.weight) &&
          Math.abs(item.weight - ex.minutes) < 0.25
        ) {
          score += 10;
        }
        if (
          typeof item.calories === 'number' &&
          Number.isFinite(item.calories) &&
          Math.abs(Math.abs(item.calories) - Math.abs(ex.calories)) < 1.0
        ) {
          score += 10;
        }
        if (score > bestScore) {
          bestScore = score;
          best = ex;
        }
      }
      if (best && bestScore > 0) {
        usedExerciseIds.add(best.entryId);
        matched.set(rowIdx, {
          kind: 'exercise',
          key: `exercise:${best.entryId}`,
          group: best.group,
          order: best.order,
          exercise: best,
        });
      }
    }
  }

  // 3. Match note rows against DayNoteRef[]
  const noteIndices = uniqueIndices.filter((i) => params.foods[i]?.kind === 'note');
  if (noteIndices.length > 0 && params.notes.length > 0) {
    const usedNoteIds = new Set<string>();
    for (const rowIdx of noteIndices) {
      const item = params.foods[rowIdx];
      const wantedText = item.name.replace(/\s+/g, ' ').trim().toLowerCase();
      const wantedTime = (item.time || '').trim();
      const wantedGroup = params.mealGroupIndexByName?.get(item.meal.trim().toLowerCase());

      let best: DayNoteRef | null = null;
      let bestScore = -1;
      for (const note of params.notes) {
        if (usedNoteIds.has(note.entryId)) continue;
        const noteText = note.text.replace(/\s+/g, ' ').trim().toLowerCase();
        let score = 0;
        if (wantedText && noteText === wantedText) {
          score += 100;
        } else if (wantedText && (noteText.includes(wantedText) || wantedText.includes(noteText))) {
          score += 60;
        }
        if (wantedGroup !== undefined && note.group === wantedGroup) score += 25;
        if (wantedTime && note.time === wantedTime) score += 15;
        if (score > bestScore) {
          bestScore = score;
          best = note;
        }
      }
      if (best && bestScore > 0) {
        usedNoteIds.add(best.entryId);
        matched.set(rowIdx, {
          kind: 'note',
          key: `note:${best.entryId}`,
          group: best.group,
          order: best.order,
          note: best,
        });
      }
    }
  }

  // 4. Match biometric rows against DayBiometricRef[]
  const biometricIndices = uniqueIndices.filter((i) => params.foods[i]?.kind === 'biometric');
  const biometrics = params.biometrics ?? [];
  if (biometricIndices.length > 0 && biometrics.length > 0) {
    const usedBioIds = new Set<string>();
    const catalogById = params.biometricCatalog?.metricsById ?? null;
    for (const rowIdx of biometricIndices) {
      const item = params.foods[rowIdx];
      const wantedName = item.name.replace(/\s+/g, ' ').trim().toLowerCase();
      const wantedUnit = normalizeBiometricUnitLabel(item.weightType).toLowerCase();
      const wantedTime = (item.time || '').trim();
      const wantedGroup = params.mealGroupIndexByName?.get(item.meal.trim().toLowerCase());

      let best: DayBiometricRef | null = null;
      let bestScore = -1;
      for (const bio of biometrics) {
        if (usedBioIds.has(bio.entryId)) continue;
        const metric = catalogById ? catalogById[bio.metricId] : undefined;
        const metricName = (metric?.name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
        const unitObj = metric?.units.find((u) => u.unitId === bio.unitId);
        const unitName = normalizeBiometricUnitLabel(unitObj?.name ?? '').toLowerCase();

        let score = 0;
        if (wantedName && metricName) {
          if (metricName === wantedName) {
            score += 100;
          } else if (metricName.includes(wantedName) || wantedName.includes(metricName)) {
            score += 60;
          }
        }
        if (
          typeof item.weight === 'number' &&
          Number.isFinite(item.weight) &&
          Math.abs(item.weight - bio.amount) < 0.05
        ) {
          score += 40;
        }
        if (wantedUnit && unitName && wantedUnit === unitName) score += 20;
        if (wantedGroup !== undefined && bio.group === wantedGroup) score += 25;
        if (wantedTime && bio.time === wantedTime) score += 15;
        if (score > bestScore) {
          bestScore = score;
          best = bio;
        }
      }
      // Fallback when catalog wasn't loaded and only one unmatched biometric remains
      if ((!best || bestScore <= 0) && biometrics.length === 1 && !usedBioIds.has(biometrics[0].entryId)) {
        best = biometrics[0];
        bestScore = 1;
      }
      if (best && bestScore > 0) {
        usedBioIds.add(best.entryId);
        matched.set(rowIdx, {
          kind: 'biometric',
          key: `biometric:${best.entryId}`,
          group: best.group,
          order: best.order,
          biometric: best,
        });
      }
    }
  }

  return matched;
}

/**
 * Computes the minimal set of unified `updateOrders` changes across foods, exercises,
 * and notes to insert `draggedKeys` into `targetGroupIndex` (`before`/`after` `targetKey`,
 * or at `end`). Also re-packs affected source groups when items move across groups.
 */
export function computeUnifiedReorderedGroupUpdates(params: {
  allEntries: readonly DayOrderedEntryRef[];
  draggedKeys: readonly string[];
  targetGroupIndex: number;
  targetKey?: string | null;
  dropPosition: DropInsertPosition;
}): UnifiedOrderChange[] {
  const draggedSet = new Set(
    params.draggedKeys.map((k) => String(k).trim()).filter((k) => k.length > 0)
  );
  if (draggedSet.size === 0) return [];

  if (params.targetKey && draggedSet.has(params.targetKey)) {
    return [];
  }

  // Sort dragged items in their visual order (group, order, original index)
  const dragged = params.allEntries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => draggedSet.has(entry.key))
    .sort(
      (a, b) =>
        a.entry.group - b.entry.group ||
        a.entry.order - b.entry.order ||
        a.index - b.index
    )
    .map((x) => x.entry);
  if (dragged.length === 0) return [];

  const sourceGroups = new Set<number>();
  for (const d of dragged) {
    if (d.group !== params.targetGroupIndex) {
      sourceGroups.add(d.group);
    }
  }

  const targetRemaining = params.allEntries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.group === params.targetGroupIndex && !draggedSet.has(entry.key))
    .sort((a, b) => a.entry.order - b.entry.order || a.index - b.index)
    .map((x) => x.entry);

  let insertIndex = targetRemaining.length;
  if (params.dropPosition !== 'end' && params.targetKey) {
    const anchorIdx = targetRemaining.findIndex((e) => e.key === params.targetKey);
    if (anchorIdx >= 0) {
      insertIndex = params.dropPosition === 'before' ? anchorIdx : anchorIdx + 1;
    }
  }

  const finalTargetList: DayOrderedEntryRef[] = [
    ...targetRemaining.slice(0, insertIndex),
    ...dragged,
    ...targetRemaining.slice(insertIndex),
  ];

  const changes: UnifiedOrderChange[] = [];

  // 1. Renumber affected source groups (when dragged across groups) so order slots stay clean
  for (const srcGroup of Array.from(sourceGroups).sort((a, b) => a - b)) {
    const srcRemaining = params.allEntries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.group === srcGroup && !draggedSet.has(entry.key))
      .sort((a, b) => a.entry.order - b.entry.order || a.index - b.index)
      .map((x) => x.entry);
    for (let i = 0; i < srcRemaining.length; i++) {
      const entry = srcRemaining[i];
      const desiredOrder = i + 1;
      if (entry.order !== desiredOrder) {
        changes.push({ entry, newGroup: srcGroup, newOrder: desiredOrder });
      }
    }
  }

  // 2. Renumber target group sequentially across foods, exercises, and notes
  for (let i = 0; i < finalTargetList.length; i++) {
    const entry = finalTargetList[i];
    const desiredOrder = i + 1;
    if (entry.group !== params.targetGroupIndex || entry.order !== desiredOrder) {
      changes.push({
        entry,
        newGroup: params.targetGroupIndex,
        newOrder: desiredOrder,
      });
    }
  }

  return changes;
}

/** Builds a concise human-readable description of the current diary clipboard for menus/toasts. */
export function buildClipboardSummaryLabel(clipboard: FoodClipboardState | null): string {
  if (!clipboard || clipboard.entries.length === 0) return '';
  let foodCount = 0;
  let exerciseCount = 0;
  let biometricCount = 0;
  let noteCount = 0;
  for (const entry of clipboard.entries) {
    if (entry.kind === 'note') {
      noteCount += 1;
    } else if (entry.kind === 'exercise') {
      exerciseCount += 1;
    } else if (entry.kind === 'biometric') {
      biometricCount += 1;
    } else {
      foodCount += 1;
    }
  }
  const parts: string[] = [];
  if (foodCount > 0) {
    parts.push(`${foodCount} ${foodCount === 1 ? 'food' : 'foods'}`);
  }
  if (exerciseCount > 0) {
    parts.push(`${exerciseCount} ${exerciseCount === 1 ? 'exercise' : 'exercises'}`);
  }
  if (biometricCount > 0) {
    parts.push(`${biometricCount} ${biometricCount === 1 ? 'biometric' : 'biometrics'}`);
  }
  if (noteCount > 0) {
    parts.push(`${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`);
  }
  const countLabel = parts.join(', ');
  const parsedDate = parseIsoDateKey(clipboard.sourceIsoDate);
  const datePart = parsedDate ? formatShortDisplayDate(parsedDate) : clipboard.sourceIsoDate;
  if (clipboard.sourceGroupLabel) {
    return `${countLabel} from ${clipboard.sourceGroupLabel} (${datePart})`;
  }
  return `${countLabel} from ${datePart}`;
}

/**
 * Guard deciding whether `captureCurrentScroll()` should record the DOM's current
 * `scrollTop` over a previously saved scroll position.
 *
 * Returns `false` when the container is mid-restore or when a transient loading /
 * empty-table render collapsed `scrollHeight` and caused the browser to clamp
 * `scrollTop` back to `0` (the root cause of scroll jumps after adding a brand-new food).
 */
export function shouldCaptureDayViewScroll(params: {
  isRestoring: boolean;
  isLoading: boolean;
  currentScrollTop: number;
  savedScrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  currentFoodRowCount: number;
}): boolean {
  if (params.isRestoring) return false;
  if (params.savedScrollTop > 0 && params.currentScrollTop === 0) {
    if (params.isLoading) return false;
    if (params.currentFoodRowCount === 0) return false;
    if (params.scrollHeight <= params.clientHeight + 2) return false;
  }
  return true;
}
