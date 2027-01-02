// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Shared utilities, system font stack, layered z-index scale, time
 * normalization helpers, and keyboard focus-restoration helpers reused across
 * all Cronometer Workbench / Day View modal dialogs.
 * Docs:
 * - HTMLElement.focus(): https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/focus
 * - ARIA dialog role: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles/dialog_role
 * - MDN Date: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date
 */

/** Native system UI font stack shared across all extension modals (no external font requests). */
export const MODAL_SYSTEM_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

/**
 * Single source of truth for modal stacking order.
 * Keeps utility pickers (CloudFileModal) above analysis modals (NutrientBreakdownModal)
 * and destructive confirmations (DayDeleteConfirmModal) on top of CRUD editors.
 */
export const MODAL_Z_INDEX = {
  nutrientBreakdown: 1000010,
  foodInspector: 1000014,
  addFood: 1000014,
  transferFood: 1000018,
  timestamp: 1000019,
  crudDialog: 2147483642,
  cloudFile: 2147483644,
  deleteConfirm: 2147483646,
} as const;

/** Formats a local JS Date as zero-padded `HH:MM` for `<input type="time">`. */
export function formatCurrentLocalTimeHm(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Validates and normalizes a raw time string (`H:MM`, `HH:MM`, or `HH:MM:SS`) to `HH:MM`, or `''`. */
export function normalizeTimeToHm(raw: string | undefined): string {
  const trimmed = String(raw ?? '').trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return '';
  const hh = Number.parseInt(match[1], 10);
  const mm = Number.parseInt(match[2], 10);
  const ss = match[3] ? Number.parseInt(match[3], 10) : 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Captures the currently focused element before a modal opens so focus can return on close. */
export function capturePreviouslyFocusedElement(): HTMLElement | null {
  if (typeof document === 'undefined' || typeof HTMLElement === 'undefined') {
    return null;
  }
  const active = document.activeElement;
  return active instanceof HTMLElement ? active : null;
}

/** Restores keyboard focus to a previously captured element if it is still connected to the DOM. */
export function restoreFocusSafely(el: HTMLElement | null): void {
  if (!el || !el.isConnected) return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    try {
      el.focus();
    } catch {
      // Element may be disabled or non-focusable after state updates
    }
  }
}
