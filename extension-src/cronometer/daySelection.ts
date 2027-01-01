// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Day View row-selection state machine (single-click toggle, Ctrl+Click,
 * additive Shift+Click range, additive Shift+Arrow keyboard navigation, meal-group
 * heading selection, and wildcard/substring pattern matching), plus deterministic
 * food-row-to-serving alignment and selection-scoped macronutrient calculation.
 * Docs:
 * - MDN KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 * - MDN MouseEvent: https://developer.mozilla.org/en-US/docs/Web/API/MouseEvent
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { DayFoodItem } from './daySyncController.ts';
import { NUTRIENT_CATALOG } from './nutrientCatalog.ts';
import { DayServingRef, resolveFoodNutrientPer100 } from './nutrientEngine.ts';
import { MacroTargetsSnapshot } from './types.ts';

const MACRO_ENTRIES = {
  fat: NUTRIENT_CATALOG.find((e) => e.key === 'fat')!,
  saturated: NUTRIENT_CATALOG.find((e) => e.key === 'saturated')!,
  netCarbs: NUTRIENT_CATALOG.find((e) => e.key === 'net_carbs')!,
  protein: NUTRIENT_CATALOG.find((e) => e.key === 'protein')!,
};

export type DaySelectMenuCommand = 'all' | 'none' | 'invert' | 'byPattern';

export interface DayRowSelectionState {
  selectedIds: Set<string>;
  anchorId: string | null;
  cursorId: string | null;
}

export interface DaySelectableItemRef {
  id: string;
  item: DayFoodItem;
}

/** Creates an empty row-selection state. */
export function createEmptyRowSelection(): DayRowSelectionState {
  return {
    selectedIds: new Set<string>(),
    anchorId: null,
    cursorId: null,
  };
}

/** Clones a row-selection state safely so callers never mutate shared sets. */
export function cloneRowSelection(state: DayRowSelectionState): DayRowSelectionState {
  return {
    selectedIds: new Set<string>(state.selectedIds),
    anchorId: state.anchorId,
    cursorId: state.cursorId,
  };
}

/** Removes any selected IDs that are no longer present in `validRowIds`. */
export function pruneRowSelection(
  state: DayRowSelectionState,
  validRowIds: ReadonlySet<string>
): DayRowSelectionState {
  const nextIds = new Set<string>();
  for (const id of state.selectedIds) {
    if (validRowIds.has(id)) nextIds.add(id);
  }
  return {
    selectedIds: nextIds,
    anchorId: state.anchorId && validRowIds.has(state.anchorId) ? state.anchorId : null,
    cursorId: state.cursorId && validRowIds.has(state.cursorId) ? state.cursorId : null,
  };
}

/**
 * Applies a mouse click on a single Day View row:
 * - Ctrl/Cmd+Click: toggles only `rowId` without altering any other selected rows.
 * - Shift+Click: additive range selection from `anchorId` to `rowId` (never unselects).
 * - Plain click: toggles `rowId` and clears all other selected rows (clicking any
 *   already-selected row clears the entire selection in one click).
 */
export function applyRowClickSelection(
  state: DayRowSelectionState,
  visibleRowIds: readonly string[],
  rowId: string,
  modifiers: { shiftKey?: boolean; ctrlOrMetaKey?: boolean } = {}
): DayRowSelectionState {
  if (!rowId) return cloneRowSelection(state);

  if (modifiers.ctrlOrMetaKey) {
    const nextIds = new Set<string>(state.selectedIds);
    if (nextIds.has(rowId)) {
      nextIds.delete(rowId);
    } else {
      nextIds.add(rowId);
    }
    return {
      selectedIds: nextIds,
      anchorId: rowId,
      cursorId: rowId,
    };
  }

  if (modifiers.shiftKey) {
    const nextIds = new Set<string>(state.selectedIds);
    const targetIdx = visibleRowIds.indexOf(rowId);
    const anchorIdx = state.anchorId ? visibleRowIds.indexOf(state.anchorId) : -1;
    if (anchorIdx !== -1 && targetIdx !== -1) {
      const start = Math.min(anchorIdx, targetIdx);
      const end = Math.max(anchorIdx, targetIdx);
      for (let i = start; i <= end; i += 1) {
        nextIds.add(visibleRowIds[i]);
      }
      return {
        selectedIds: nextIds,
        anchorId: state.anchorId,
        cursorId: rowId,
      };
    }
    nextIds.add(rowId);
    return {
      selectedIds: nextIds,
      anchorId: state.anchorId && anchorIdx !== -1 ? state.anchorId : rowId,
      cursorId: rowId,
    };
  }

  // Plain click: strict toggle + clear others
  if (state.selectedIds.has(rowId)) {
    return {
      selectedIds: new Set<string>(),
      anchorId: null,
      cursorId: rowId,
    };
  }

  return {
    selectedIds: new Set<string>([rowId]),
    anchorId: rowId,
    cursorId: rowId,
  };
}

/**
 * Applies a click on a meal-group heading row:
 * - Shift+Click: additively selects all visible rows in that group (never unselects).
 * - Plain click: if every visible row in the group is already selected, clears selection;
 *   otherwise selects all visible rows in that group and unselects all other groups.
 */
export function applyGroupHeadingClickSelection(
  state: DayRowSelectionState,
  visibleGroupRowIds: readonly string[],
  modifiers: { shiftKey?: boolean } = {}
): DayRowSelectionState {
  if (visibleGroupRowIds.length === 0) {
    return cloneRowSelection(state);
  }

  if (modifiers.shiftKey) {
    const nextIds = new Set<string>(state.selectedIds);
    for (const id of visibleGroupRowIds) {
      nextIds.add(id);
    }
    return {
      selectedIds: nextIds,
      anchorId: state.anchorId ?? visibleGroupRowIds[0],
      cursorId: visibleGroupRowIds[visibleGroupRowIds.length - 1],
    };
  }

  const allGroupSelected = visibleGroupRowIds.every((id) => state.selectedIds.has(id));
  if (allGroupSelected) {
    return {
      selectedIds: new Set<string>(),
      anchorId: null,
      cursorId: visibleGroupRowIds[0],
    };
  }

  return {
    selectedIds: new Set<string>(visibleGroupRowIds),
    anchorId: visibleGroupRowIds[0],
    cursorId: visibleGroupRowIds[visibleGroupRowIds.length - 1],
  };
}

/**
 * Applies ArrowUp / ArrowDown / Home / End keyboard navigation on visible rows:
 * - Shift+Arrow: moves the active cursor by one row and additively selects both the
 *   previous cursor row and the newly focused row (never unselects).
 * - Shift+Home / Shift+End: additively selects all rows from the anchor/cursor to the
 *   first or last visible row.
 * - Plain Arrow / Home / End: moves the cursor and selects only that row.
 */
export function applyArrowKeySelection(
  state: DayRowSelectionState,
  visibleRowIds: readonly string[],
  direction: 'up' | 'down' | 'home' | 'end',
  modifiers: { shiftKey?: boolean } = {}
): DayRowSelectionState {
  if (visibleRowIds.length === 0) {
    return cloneRowSelection(state);
  }

  const curIdx = state.cursorId ? visibleRowIds.indexOf(state.cursorId) : -1;
  let nextIdx: number;
  if (direction === 'home') {
    nextIdx = 0;
  } else if (direction === 'end') {
    nextIdx = visibleRowIds.length - 1;
  } else if (curIdx === -1) {
    nextIdx = direction === 'down' ? 0 : visibleRowIds.length - 1;
  } else {
    nextIdx = Math.max(
      0,
      Math.min(visibleRowIds.length - 1, curIdx + (direction === 'down' ? 1 : -1))
    );
  }
  const nextId = visibleRowIds[nextIdx];

  if (modifiers.shiftKey) {
    const nextIds = new Set<string>(state.selectedIds);
    if (direction === 'home' || direction === 'end') {
      const anchorIdx = state.anchorId ? visibleRowIds.indexOf(state.anchorId) : curIdx;
      const startIdx = anchorIdx !== -1 ? Math.min(anchorIdx, nextIdx) : nextIdx;
      const endIdx = anchorIdx !== -1 ? Math.max(anchorIdx, nextIdx) : nextIdx;
      for (let i = startIdx; i <= endIdx; i += 1) {
        nextIds.add(visibleRowIds[i]);
      }
    } else {
      if (curIdx !== -1) {
        nextIds.add(visibleRowIds[curIdx]);
      }
      nextIds.add(nextId);
    }
    return {
      selectedIds: nextIds,
      anchorId: state.anchorId ?? (curIdx !== -1 ? visibleRowIds[curIdx] : nextId),
      cursorId: nextId,
    };
  }

  return {
    selectedIds: new Set<string>([nextId]),
    anchorId: nextId,
    cursorId: nextId,
  };
}

/** Selects all currently visible rows. */
export function selectAllRows(visibleRowIds: readonly string[]): DayRowSelectionState {
  if (visibleRowIds.length === 0) return createEmptyRowSelection();
  return {
    selectedIds: new Set<string>(visibleRowIds),
    anchorId: visibleRowIds[0],
    cursorId: visibleRowIds[visibleRowIds.length - 1],
  };
}

/** Inverts selection across all currently visible rows. */
export function invertRowSelection(
  state: DayRowSelectionState,
  visibleRowIds: readonly string[]
): DayRowSelectionState {
  const nextIds = new Set<string>();
  for (const id of visibleRowIds) {
    if (!state.selectedIds.has(id)) {
      nextIds.add(id);
    }
  }
  const firstSelected = visibleRowIds.find((id) => nextIds.has(id)) ?? null;
  return {
    selectedIds: nextIds,
    anchorId: firstSelected,
    cursorId: state.cursorId && visibleRowIds.includes(state.cursorId) ? state.cursorId : firstSelected,
  };
}

/**
 * Matches text against a case-insensitive wildcard pattern (`*` matches any sequence,
 * `?` matches a single character). Plain text without `*` or `?` acts as a
 * case-insensitive substring match.
 */
export function matchesSelectionPattern(candidateText: string, rawPattern: string): boolean {
  const trimmed = String(rawPattern ?? '').trim();
  if (!trimmed) return false;
  const text = String(candidateText ?? '');
  if (!trimmed.includes('*') && !trimmed.includes('?')) {
    return text.toLowerCase().includes(trimmed.toLowerCase());
  }
  const escaped = trimmed
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(text);
}

/** Returns true when a diary entry matches the pattern on name, meal group, or time. */
export function itemMatchesSelectionPattern(item: DayFoodItem, rawPattern: string): boolean {
  return (
    matchesSelectionPattern(item.name, rawPattern) ||
    matchesSelectionPattern(item.meal, rawPattern) ||
    matchesSelectionPattern(item.time, rawPattern)
  );
}

/** Selects visible rows matching `rawPattern`, replacing or unioning into `state`. */
export function selectRowsByPattern(
  state: DayRowSelectionState,
  visibleEntries: readonly DaySelectableItemRef[],
  rawPattern: string,
  options: { additive?: boolean } = {}
): { nextState: DayRowSelectionState; matchedCount: number } {
  const matchedIds = visibleEntries
    .filter((entry) => itemMatchesSelectionPattern(entry.item, rawPattern))
    .map((entry) => entry.id);

  const nextIds = options.additive ? new Set<string>(state.selectedIds) : new Set<string>();
  for (const id of matchedIds) {
    nextIds.add(id);
  }

  return {
    nextState: {
      selectedIds: nextIds,
      anchorId: matchedIds[0] ?? (options.additive ? state.anchorId : null),
      cursorId: matchedIds[matchedIds.length - 1] ?? (options.additive ? state.cursorId : null),
    },
    matchedCount: matchedIds.length,
  };
}

function normalizeMatchText(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeMatchTime(raw: string): string {
  const trimmed = String(raw ?? '').trim().toLowerCase();
  const match = trimmed.match(/^0?(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/);
  if (!match) return trimmed;
  let hh = Number.parseInt(match[1], 10);
  const mm = match[2];
  const meridiem = match[3];
  if (meridiem === 'pm' && hh < 12) hh += 12;
  if (meridiem === 'am' && hh === 12) hh = 0;
  return `${hh}:${mm}`;
}

/**
 * Deterministically aligns all food `DayFoodItem` rows (by index in `allItems`)
 * with captured `getDayInfo` RPC `DayServingRef` entries in a single pass.
 */
export function matchFoodRowsToServingMap(
  allItems: readonly DayFoodItem[],
  servings: readonly DayServingRef[],
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>
): Map<number, DayServingRef> {
  const matchedByFoodRowIdx = new Map<number, DayServingRef>();
  if (allItems.length === 0 || servings.length === 0) return matchedByFoodRowIdx;

  const foodEntries: Array<{ idx: number; item: DayFoodItem; normName: string; normTime: string }> = [];
  for (let i = 0; i < allItems.length; i += 1) {
    const item = allItems[i];
    if ((item.kind ?? 'food') !== 'food') continue;
    foodEntries.push({
      idx: i,
      item,
      normName: normalizeMatchText(item.name),
      normTime: normalizeMatchTime(item.time),
    });
  }
  if (foodEntries.length === 0) return matchedByFoodRowIdx;

  const orderedServings = [...servings].sort((a, b) => a.group - b.group || a.order - b.order);
  const servingNormNames = orderedServings.map((s) =>
    normalizeMatchText(profilesById.get(s.foodId)?.name ?? '')
  );
  const servingNormTimes = orderedServings.map((s) => normalizeMatchTime(s.time));
  const usedServingIndices = new Set<number>();

  // Pass 1: exact normalized food name + normalized time match (closest gram weight tie-breaker)
  for (const entry of foodEntries) {
    let bestIdx = -1;
    let bestWeightDiff = Number.POSITIVE_INFINITY;
    for (let si = 0; si < orderedServings.length; si += 1) {
      if (usedServingIndices.has(si)) continue;
      const sName = servingNormNames[si];
      if (!sName || sName !== entry.normName) continue;
      if (entry.normTime && servingNormTimes[si] !== entry.normTime) continue;

      const s = orderedServings[si];
      const weightDiff =
        entry.item.weight !== null && entry.item.weightType.trim().toLowerCase() === 'g'
          ? Math.abs(s.quantity - entry.item.weight)
          : 0;
      if (weightDiff < bestWeightDiff) {
        bestWeightDiff = weightDiff;
        bestIdx = si;
      }
    }
    if (bestIdx !== -1) {
      usedServingIndices.add(bestIdx);
      matchedByFoodRowIdx.set(entry.idx, orderedServings[bestIdx]);
    }
  }

  // Pass 2: normalized food name match ignoring time (handles formats where time isn't logged)
  for (const entry of foodEntries) {
    if (matchedByFoodRowIdx.has(entry.idx)) continue;
    let bestIdx = -1;
    let bestWeightDiff = Number.POSITIVE_INFINITY;
    for (let si = 0; si < orderedServings.length; si += 1) {
      if (usedServingIndices.has(si)) continue;
      const sName = servingNormNames[si];
      if (!sName || sName !== entry.normName) continue;

      const s = orderedServings[si];
      const weightDiff =
        entry.item.weight !== null && entry.item.weightType.trim().toLowerCase() === 'g'
          ? Math.abs(s.quantity - entry.item.weight)
          : 0;
      if (weightDiff < bestWeightDiff) {
        bestWeightDiff = weightDiff;
        bestIdx = si;
      }
    }
    if (bestIdx !== -1) {
      usedServingIndices.add(bestIdx);
      matchedByFoodRowIdx.set(entry.idx, orderedServings[bestIdx]);
    }
  }

  // Pass 3: positional fallback for any remaining unmatched rows (e.g. uncached profile names)
  const remainingEntries = foodEntries.filter((e) => !matchedByFoodRowIdx.has(e.idx));
  const remainingServings = orderedServings.filter((_, si) => !usedServingIndices.has(si));
  if (remainingEntries.length > 0 && remainingEntries.length === remainingServings.length) {
    for (let i = 0; i < remainingEntries.length; i += 1) {
      matchedByFoodRowIdx.set(remainingEntries[i].idx, remainingServings[i]);
    }
  }

  return matchedByFoodRowIdx;
}

/**
 * Deterministically aligns selected Day View `DayFoodItem` rows (scraped from Cronometer's
 * DOM) with captured `getDayInfo` RPC `DayServingRef` entries so selection-scoped nutrient
 * and macronutrient totals match the exact selected servings.
 */
export function matchSelectedFoodRowsToServings(
  allItems: readonly DayFoodItem[],
  selectedIndices: ReadonlySet<number>,
  servings: readonly DayServingRef[],
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>
): DayServingRef[] {
  if (selectedIndices.size === 0 || servings.length === 0) return [];
  const matchedByFoodRowIdx = matchFoodRowsToServingMap(allItems, servings, profilesById);

  const result: DayServingRef[] = [];
  for (let i = 0; i < allItems.length; i += 1) {
    if (!selectedIndices.has(i)) continue;
    const matched = matchedByFoodRowIdx.get(i);
    if (matched) result.push(matched);
  }
  return result;
}

/**
 * Computes macronutrient calorie ratios (Fat %, Carbs %, Protein %) and total
 * Saturated Fat (g) from first principles for a given set of servings.
 */
export function computeMacrosFromServings(
  servings: readonly DayServingRef[],
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>
): MacroTargetsSnapshot | null {
  if (servings.length === 0) {
    return {
      fatPercent: '0%',
      carbsPercent: '0%',
      proteinPercent: '0%',
      saturatedFat: '0g',
    };
  }

  let matchedAnyProfile = false;
  let fatG = 0;
  let satFatG = 0;
  let carbsG = 0;
  let proteinG = 0;

  for (const serving of servings) {
    const profile = profilesById.get(serving.foodId);
    if (!profile) continue;
    matchedAnyProfile = true;
    const scale = serving.quantity / 100;
    fatG += resolveFoodNutrientPer100(MACRO_ENTRIES.fat, 'g', profile.nutrients) * scale;
    satFatG += resolveFoodNutrientPer100(MACRO_ENTRIES.saturated, 'g', profile.nutrients) * scale;
    // Net carbs (-1205 or total carbs minus fiber/sugar alcohols/allulose) matches Cronometer's energy ratio basis
    carbsG += resolveFoodNutrientPer100(MACRO_ENTRIES.netCarbs, 'g', profile.nutrients) * scale;
    proteinG += resolveFoodNutrientPer100(MACRO_ENTRIES.protein, 'g', profile.nutrients) * scale;
  }

  if (!matchedAnyProfile) {
    return null;
  }

  const fatKcal = Math.max(0, fatG) * 9;
  const carbsKcal = Math.max(0, carbsG) * 4;
  const proteinKcal = Math.max(0, proteinG) * 4;
  const totalKcal = fatKcal + carbsKcal + proteinKcal;

  let fatPct = 0;
  let carbsPct = 0;
  let proteinPct = 0;
  if (totalKcal > 1e-6) {
    fatPct = Math.round((fatKcal / totalKcal) * 100);
    carbsPct = Math.round((carbsKcal / totalKcal) * 100);
    proteinPct = Math.max(0, 100 - fatPct - carbsPct);
  }

  const roundedSat = Math.round(satFatG * 10) / 10;
  const satStr = `${Number.isInteger(roundedSat) ? roundedSat.toFixed(0) : roundedSat.toFixed(1)}g`;

  return {
    fatPercent: `${fatPct}%`,
    carbsPercent: `${carbsPct}%`,
    proteinPercent: `${proteinPct}%`,
    saturatedFat: satStr,
  };
}
