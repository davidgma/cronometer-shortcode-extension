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

import { formatShortDisplayDate, parseIsoDateKey } from './calendarPanel.ts';
import type { DayServingRef } from './nutrientEngine.ts';

export interface FoodClipboardEntry {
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
}

export interface FoodClipboardState {
  sourceIsoDate: string;
  /** Non-null when all copied entries came from the same meal group. */
  sourceGroupIndex: number | null;
  sourceGroupLabel: string;
  entries: FoodClipboardEntry[];
  copiedAtMs: number;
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

/** Builds a concise human-readable description of the current food clipboard for menus/toasts. */
export function buildClipboardSummaryLabel(clipboard: FoodClipboardState | null): string {
  if (!clipboard || clipboard.entries.length === 0) return '';
  const count = clipboard.entries.length;
  const noun = count === 1 ? 'food' : 'foods';
  const parsedDate = parseIsoDateKey(clipboard.sourceIsoDate);
  const datePart = parsedDate ? formatShortDisplayDate(parsedDate) : clipboard.sourceIsoDate;
  if (clipboard.sourceGroupLabel) {
    return `${count} ${noun} from ${clipboard.sourceGroupLabel} (${datePart})`;
  }
  return `${count} ${noun} from ${datePart}`;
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
