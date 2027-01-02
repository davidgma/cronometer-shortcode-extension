// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP modals for Phase 1B-2 food serving transfers — Move to Group
 * (batch editServing) and Copy to Date / Group (batch updateDiary with quick date
 * presets, original-group preservation, and timestamp preference).
 * Docs:
 * - HTMLInputElement (type="date"): https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input/date
 * - KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 */

import {
  CalendarDate,
  formatShortDisplayDate,
  fromLocalJsDate,
  parseIsoDateKey,
  toIsoDateKey,
} from './calendarPanel.ts';
import type { DayMealGroupOption } from './directApiClient.ts';
import {
  capturePreviouslyFocusedElement,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  restoreFocusSafely,
} from './modalShared.ts';
import type { ThemeMode } from './types.ts';
import { escapeHtml } from '../shared/validation.ts';

export const DAY_TRANSFER_FOOD_MODAL_ID = 'cronometer-sc-day-transfer-food-modal';
const DAY_TRANSFER_FOOD_STYLE_ID = 'cronometer-sc-day-transfer-food-styles';

export interface DayTransferPreviewItem {
  foodName: string;
  amountLabel: string;
  groupLabel: string;
}

export interface DayMoveFoodModalOptions {
  date: CalendarDate;
  theme: ThemeMode;
  items: DayTransferPreviewItem[];
  mealGroups: DayMealGroupOption[];
  currentGroupIndex: number | null;
  itemNounSingular?: string;
  itemNounPlural?: string;
  onConfirm: (targetGroupIndex: number, targetGroupLabel: string) => Promise<void>;
}

export interface DayCopyFoodModalOptions {
  sourceDate: CalendarDate;
  theme: ThemeMode;
  scopeLabel: string;
  items: DayTransferPreviewItem[];
  mealGroups: DayMealGroupOption[];
  /** Null defaults to "Keep original meal group(s)". */
  defaultTargetGroupIndex: number | null;
  /** Default target date (defaults to today if sourceDate is not today, else sourceDate). */
  defaultTargetDate?: CalendarDate;
  itemNounSingular?: string;
  itemNounPlural?: string;
  onConfirm: (payload: {
    targetDate: CalendarDate;
    targetGroupIndex: number | null;
    targetGroupLabel: string;
    preserveOriginalTime: boolean;
  }) => Promise<void>;
}

export interface DayTransferFoodModalPort {
  openMoveToGroup(options: DayMoveFoodModalOptions): void;
  openCopyToDate(options: DayCopyFoodModalOptions): void;
  setTheme(theme: ThemeMode): void;
  isOpen(): boolean;
  close(): void;
  dispose(): void;
}

function offsetCalendarDate(base: CalendarDate, deltaDays: number): CalendarDate {
  const js = new Date(base.year, base.month - 1, base.day + deltaDays);
  return {
    year: js.getFullYear(),
    month: js.getMonth() + 1,
    day: js.getDate(),
  };
}

function ensureTransferModalStyles(): void {
  if (document.getElementById(DAY_TRANSFER_FOOD_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DAY_TRANSFER_FOOD_STYLE_ID;
  style.textContent = `
    #${DAY_TRANSFER_FOOD_MODAL_ID} {
      --dtf-bg: #ffffff;
      --dtf-surface: #f8fafc;
      --dtf-border: #cbd5e1;
      --dtf-border-soft: #e2e8f0;
      --dtf-text: #0f172a;
      --dtf-muted: #64748b;
      --dtf-accent: #2563eb;
      --dtf-accent-hover: #1d4ed8;
      --dtf-accent-soft: #eff6ff;
      --dtf-green: #16a34a;
      --dtf-green-hover: #15803d;
      --dtf-danger: #dc2626;
      --dtf-danger-soft: #fef2f2;
      position: fixed;
      inset: 0;
      z-index: ${MODAL_Z_INDEX.transferFood};
      background: rgba(15, 23, 42, 0.54);
      backdrop-filter: blur(2px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
      font-family: ${MODAL_SYSTEM_FONT_STACK};
    }

    #${DAY_TRANSFER_FOOD_MODAL_ID}[data-theme="dark"] {
      --dtf-bg: #0f172a;
      --dtf-surface: #1e293b;
      --dtf-border: #334155;
      --dtf-border-soft: #263449;
      --dtf-text: #f1f5f9;
      --dtf-muted: #94a3b8;
      --dtf-accent: #3b82f6;
      --dtf-accent-hover: #2563eb;
      --dtf-accent-soft: #172554;
      --dtf-green: #22c55e;
      --dtf-green-hover: #16a34a;
      --dtf-danger: #f87171;
      --dtf-danger-soft: #450a0a;
    }

    .sc-dtf-card {
      width: min(500px, 94vw);
      max-height: min(640px, 90vh);
      background: var(--dtf-bg);
      color: var(--dtf-text);
      border: 1px solid var(--dtf-border);
      border-radius: 10px;
      box-shadow: 0 24px 54px rgba(2, 6, 23, 0.42);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .sc-dtf-header {
      padding: 14px 18px;
      background: var(--dtf-surface);
      border-bottom: 1px solid var(--dtf-border-soft);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .sc-dtf-title {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      color: var(--dtf-text);
    }

    .sc-dtf-subtitle {
      font-size: 12px;
      color: var(--dtf-muted);
      margin-top: 2px;
    }

    .sc-dtf-close {
      border: 1px solid var(--dtf-border);
      background: var(--dtf-bg);
      color: var(--dtf-text);
      border-radius: 6px;
      width: 28px;
      height: 28px;
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
      flex-shrink: 0;
    }

    .sc-dtf-body {
      padding: 16px 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sc-dtf-preview-list {
      max-height: 145px;
      overflow-y: auto;
      border: 1px solid var(--dtf-border-soft);
      border-radius: 7px;
      background: var(--dtf-surface);
      padding: 6px 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sc-dtf-preview-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
      font-size: 12.5px;
      padding: 3px 0;
      border-bottom: 1px solid var(--dtf-border-soft);
    }

    .sc-dtf-preview-row:last-child {
      border-bottom: none;
    }

    .sc-dtf-preview-name {
      font-weight: 600;
      color: var(--dtf-text);
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .sc-dtf-preview-meta {
      font-size: 11.5px;
      color: var(--dtf-muted);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .sc-dtf-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .sc-dtf-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--dtf-text);
    }

    .sc-dtf-input,
    .sc-dtf-select {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--dtf-border);
      border-radius: 6px;
      background: var(--dtf-bg);
      color: var(--dtf-text);
      padding: 8px 10px;
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }

    .sc-dtf-input:focus,
    .sc-dtf-select:focus {
      border-color: var(--dtf-accent);
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.18);
    }

    .sc-dtf-date-presets {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .sc-dtf-preset-btn {
      border: 1px solid var(--dtf-border);
      background: var(--dtf-surface);
      color: var(--dtf-text);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }

    .sc-dtf-preset-btn:hover {
      border-color: var(--dtf-accent);
      background: var(--dtf-accent-soft);
      color: var(--dtf-accent);
    }

    .sc-dtf-group-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 220px;
      overflow-y: auto;
    }

    .sc-dtf-group-option {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 11px;
      border: 1px solid var(--dtf-border-soft);
      border-radius: 7px;
      background: var(--dtf-bg);
      color: var(--dtf-text);
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
    }

    .sc-dtf-group-option:hover {
      border-color: var(--dtf-accent);
      background: var(--dtf-accent-soft);
    }

    .sc-dtf-group-option[data-selected="true"] {
      border-color: var(--dtf-accent);
      background: var(--dtf-accent-soft);
      font-weight: 600;
    }

    .sc-dtf-group-radio-wrap {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .sc-dtf-current-tag {
      font-size: 11px;
      color: var(--dtf-muted);
    }

    .sc-dtf-checkbox-row {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      padding: 10px 12px;
      border: 1px solid var(--dtf-border-soft);
      border-radius: 7px;
      background: var(--dtf-surface);
      cursor: pointer;
    }

    .sc-dtf-checkbox-row input {
      margin-top: 2px;
      cursor: pointer;
    }

    .sc-dtf-checkbox-title {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--dtf-text);
    }

    .sc-dtf-checkbox-hint {
      font-size: 11.5px;
      color: var(--dtf-muted);
      margin-top: 2px;
      line-height: 1.4;
    }

    .sc-dtf-error {
      font-size: 12px;
      color: var(--dtf-danger);
      background: var(--dtf-danger-soft);
      border: 1px solid var(--dtf-danger);
      border-radius: 6px;
      padding: 7px 10px;
    }

    .sc-dtf-footer {
      padding: 12px 18px;
      border-top: 1px solid var(--dtf-border-soft);
      background: var(--dtf-surface);
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
    }

    .sc-dtf-btn {
      border: 1px solid var(--dtf-border);
      background: var(--dtf-bg);
      color: var(--dtf-text);
      border-radius: 6px;
      padding: 7px 14px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }

    .sc-dtf-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .sc-dtf-btn-primary {
      border-color: var(--dtf-accent);
      background: var(--dtf-accent);
      color: #ffffff;
    }

    .sc-dtf-btn-primary:hover:not(:disabled) {
      background: var(--dtf-accent-hover);
      border-color: var(--dtf-accent-hover);
    }

    .sc-dtf-btn-green {
      border-color: var(--dtf-green);
      background: var(--dtf-green);
      color: #ffffff;
    }

    .sc-dtf-btn-green:hover:not(:disabled) {
      background: var(--dtf-green-hover);
      border-color: var(--dtf-green-hover);
    }

    .sc-dtf-btn:focus-visible,
    .sc-dtf-close:focus-visible,
    .sc-dtf-preset-btn:focus-visible {
      outline: 2px solid var(--dtf-accent);
      outline-offset: 2px;
    }
  `;
  document.head.appendChild(style);
}

export class DayTransferFoodModal implements DayTransferFoodModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private submitting = false;
  private previouslyFocusedEl: HTMLElement | null = null;

  public isOpen(): boolean {
    return this.overlayEl !== null;
  }

  public setTheme(theme: ThemeMode): void {
    if (this.overlayEl) {
      this.overlayEl.dataset.theme = theme;
    }
  }

  public openMoveToGroup(options: DayMoveFoodModalOptions): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    ensureTransferModalStyles();

    const groups = options.mealGroups;
    const defaultGroup =
      groups.find((g) => g.index !== options.currentGroupIndex) ?? groups[0] ?? null;
    let selectedGroupIndex = defaultGroup ? defaultGroup.index : 0;

    const count = options.items.length;
    const singular = options.itemNounSingular ?? 'food';
    const plural = options.itemNounPlural ?? 'foods';
    const capSingular = singular.charAt(0).toUpperCase() + singular.slice(1);
    const capPlural = plural.charAt(0).toUpperCase() + plural.slice(1);
    const title = count === 1 ? `Move ${singular} to group` : `Move ${count} ${plural} to group`;
    const previewHtml = this.buildPreviewListHtml(options.items, singular, plural);

    const overlay = document.createElement('div');
    overlay.id = DAY_TRANSFER_FOOD_MODAL_ID;
    overlay.dataset.theme = options.theme;

    const renderGroupOptions = (): string =>
      groups
        .map((g) => {
          const isSelected = g.index === selectedGroupIndex;
          const isCurrent = options.currentGroupIndex !== null && g.index === options.currentGroupIndex;
          return `
            <label class="sc-dtf-group-option" data-group-option="${g.index}" data-selected="${isSelected ? 'true' : 'false'}">
              <span class="sc-dtf-group-radio-wrap">
                <input type="radio" name="sc-dtf-move-group" value="${g.index}" ${isSelected ? 'checked' : ''} />
                <span>${escapeHtml(g.label)}</span>
              </span>
              ${isCurrent ? '<span class="sc-dtf-current-tag">Current group</span>' : ''}
            </label>
          `;
        })
        .join('');

    overlay.innerHTML = `
      <div class="sc-dtf-card" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="sc-dtf-header">
          <div>
            <h3 class="sc-dtf-title">${escapeHtml(title)}</h3>
            <div class="sc-dtf-subtitle">${escapeHtml(formatShortDisplayDate(options.date))}</div>
          </div>
          <button type="button" class="sc-dtf-close" data-dtf-close aria-label="Close">×</button>
        </div>

        <div class="sc-dtf-body">
          ${previewHtml}
          <div class="sc-dtf-field">
            <div class="sc-dtf-label">Destination meal group</div>
            <div class="sc-dtf-group-list" data-dtf-group-list>
              ${renderGroupOptions()}
            </div>
          </div>
          <div class="sc-dtf-error" data-dtf-error role="alert" aria-live="assertive" style="display: none;"></div>
        </div>

        <div class="sc-dtf-footer">
          <button type="button" class="sc-dtf-btn" data-dtf-close>Cancel</button>
          <button type="button" class="sc-dtf-btn sc-dtf-btn-primary" data-dtf-confirm>Move ${count === 1 ? capSingular : `${count} ${capPlural}`}</button>
        </div>
      </div>
    `;

    this.mountOverlay(overlay);

    const groupListEl = overlay.querySelector<HTMLElement>('[data-dtf-group-list]');
    const confirmBtn = overlay.querySelector<HTMLButtonElement>('[data-dtf-confirm]');
    const errorEl = overlay.querySelector<HTMLElement>('[data-dtf-error]');

    const updateSelectionUi = (): void => {
      for (const labelEl of Array.from(overlay.querySelectorAll<HTMLElement>('[data-group-option]'))) {
        const idx = Number.parseInt(labelEl.dataset.groupOption ?? '', 10);
        const isSel = idx === selectedGroupIndex;
        labelEl.dataset.selected = isSel ? 'true' : 'false';
        const radio = labelEl.querySelector<HTMLInputElement>('input[type="radio"]');
        if (radio) radio.checked = isSel;
      }
    };

    groupListEl?.addEventListener('change', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (!target || target.type !== 'radio') return;
      const parsed = Number.parseInt(target.value, 10);
      if (Number.isInteger(parsed)) {
        selectedGroupIndex = parsed;
        updateSelectionUi();
      }
    });

    const submit = async (): Promise<void> => {
      if (this.submitting) return;
      const chosen = groups.find((g) => g.index === selectedGroupIndex);
      if (!chosen) return;
      this.submitting = true;
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Moving…';
      }
      if (errorEl) {
        errorEl.style.display = 'none';
        errorEl.textContent = '';
      }
      try {
        await options.onConfirm(chosen.index, chosen.label);
        if (this.overlayEl !== overlay) return;
        this.close();
      } catch (err) {
        if (this.overlayEl !== overlay) return;
        this.submitting = false;
        if (confirmBtn) {
          confirmBtn.disabled = false;
          confirmBtn.textContent = `Move ${count === 1 ? capSingular : `${count} ${capPlural}`}`;
        }
        if (errorEl) {
          errorEl.textContent = err instanceof Error ? err.message : String(err);
          errorEl.style.display = 'block';
        }
      }
    };

    confirmBtn?.addEventListener('click', () => {
      void submit();
    });

    this.bindKeydown(
      () => this.close(),
      () => {
        void submit();
      }
    );

    overlay.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  }

  public openCopyToDate(options: DayCopyFoodModalOptions): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    ensureTransferModalStyles();

    const today = fromLocalJsDate();
    const yesterday = offsetCalendarDate(today, -1);
    const tomorrow = offsetCalendarDate(today, 1);
    const sourceIso = toIsoDateKey(options.sourceDate);
    const todayIso = toIsoDateKey(today);
    const initialDate =
      options.defaultTargetDate ?? (sourceIso !== todayIso ? today : options.sourceDate);

    const count = options.items.length;
    const singular = options.itemNounSingular ?? 'food';
    const plural = options.itemNounPlural ?? 'foods';
    const capSingular = singular.charAt(0).toUpperCase() + singular.slice(1);
    const capPlural = plural.charAt(0).toUpperCase() + plural.slice(1);
    const title = `Copy ${options.scopeLabel} to Date / Group`;
    const previewHtml = this.buildPreviewListHtml(options.items, singular, plural);

    const groupOptionsHtml = [
      `<option value="__keep__" ${options.defaultTargetGroupIndex === null ? 'selected' : ''}>Keep original meal group(s)</option>`,
      ...options.mealGroups.map(
        (g) =>
          `<option value="${g.index}" ${options.defaultTargetGroupIndex === g.index ? 'selected' : ''}>${escapeHtml(g.label)}</option>`
      ),
    ].join('');

    const overlay = document.createElement('div');
    overlay.id = DAY_TRANSFER_FOOD_MODAL_ID;
    overlay.dataset.theme = options.theme;

    overlay.innerHTML = `
      <div class="sc-dtf-card" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="sc-dtf-header">
          <div>
            <h3 class="sc-dtf-title">${escapeHtml(title)}</h3>
            <div class="sc-dtf-subtitle">From ${escapeHtml(formatShortDisplayDate(options.sourceDate))} · ${count} ${count === 1 ? singular : plural}</div>
          </div>
          <button type="button" class="sc-dtf-close" data-dtf-close aria-label="Close">×</button>
        </div>

        <div class="sc-dtf-body">
          ${previewHtml}

          <div class="sc-dtf-field">
            <label class="sc-dtf-label" for="sc-dtf-target-date">Target date</label>
            <input
              id="sc-dtf-target-date"
              type="date"
              class="sc-dtf-input"
              data-dtf-date
              value="${escapeHtml(toIsoDateKey(initialDate))}"
            />
            <div class="sc-dtf-date-presets">
              <button type="button" class="sc-dtf-preset-btn" data-dtf-date-preset="${escapeHtml(toIsoDateKey(yesterday))}">Yesterday (${escapeHtml(formatShortDisplayDate(yesterday))})</button>
              <button type="button" class="sc-dtf-preset-btn" data-dtf-date-preset="${escapeHtml(todayIso)}">Today (${escapeHtml(formatShortDisplayDate(today))})</button>
              <button type="button" class="sc-dtf-preset-btn" data-dtf-date-preset="${escapeHtml(toIsoDateKey(tomorrow))}">Tomorrow (${escapeHtml(formatShortDisplayDate(tomorrow))})</button>
            </div>
          </div>

          <div class="sc-dtf-field">
            <label class="sc-dtf-label" for="sc-dtf-target-group">Target meal group</label>
            <select id="sc-dtf-target-group" class="sc-dtf-select" data-dtf-group>
              ${groupOptionsHtml}
            </select>
          </div>

          <label class="sc-dtf-checkbox-row">
            <input type="checkbox" data-dtf-preserve-time checked />
            <div>
              <div class="sc-dtf-checkbox-title">Preserve original timestamps</div>
              <div class="sc-dtf-checkbox-hint">Keeps each food's original time when copying to another date or the same meal group. Uses the current time when copying into a different group on the same day.</div>
            </div>
          </label>

          <div class="sc-dtf-error" data-dtf-error role="alert" aria-live="assertive" style="display: none;"></div>
        </div>

        <div class="sc-dtf-footer">
          <button type="button" class="sc-dtf-btn" data-dtf-close>Cancel</button>
          <button type="button" class="sc-dtf-btn sc-dtf-btn-green" data-dtf-confirm>Copy ${count === 1 ? capSingular : `${count} ${capPlural}`}</button>
        </div>
      </div>
    `;

    this.mountOverlay(overlay);

    const dateInput = overlay.querySelector<HTMLInputElement>('[data-dtf-date]');
    const groupSelect = overlay.querySelector<HTMLSelectElement>('[data-dtf-group]');
    const preserveCheck = overlay.querySelector<HTMLInputElement>('[data-dtf-preserve-time]');
    const confirmBtn = overlay.querySelector<HTMLButtonElement>('[data-dtf-confirm]');
    const errorEl = overlay.querySelector<HTMLElement>('[data-dtf-error]');

    for (const presetBtn of Array.from(overlay.querySelectorAll<HTMLButtonElement>('[data-dtf-date-preset]'))) {
      presetBtn.addEventListener('click', () => {
        const presetIso = presetBtn.dataset.dtfDatePreset;
        if (presetIso && dateInput) {
          dateInput.value = presetIso;
        }
      });
    }

    const submit = async (): Promise<void> => {
      if (this.submitting) return;
      const parsedDate = parseIsoDateKey(dateInput?.value ?? '');
      if (!parsedDate) {
        if (errorEl) {
          errorEl.textContent = 'Please select a valid target date.';
          errorEl.style.display = 'block';
        }
        dateInput?.focus();
        return;
      }

      const rawGroup = groupSelect?.value ?? '__keep__';
      let targetGroupIndex: number | null = null;
      let targetGroupLabel = 'original meal groups';
      if (rawGroup !== '__keep__') {
        const parsedGroup = Number.parseInt(rawGroup, 10);
        if (Number.isInteger(parsedGroup)) {
          targetGroupIndex = parsedGroup;
          targetGroupLabel =
            options.mealGroups.find((g) => g.index === parsedGroup)?.label ?? `Group ${parsedGroup}`;
        }
      }

      const preserveOriginalTime = Boolean(preserveCheck?.checked ?? true);

      this.submitting = true;
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Copying…';
      }
      if (errorEl) {
        errorEl.style.display = 'none';
        errorEl.textContent = '';
      }

      try {
        await options.onConfirm({
          targetDate: parsedDate,
          targetGroupIndex,
          targetGroupLabel,
          preserveOriginalTime,
        });
        if (this.overlayEl !== overlay) return;
        this.close();
      } catch (err) {
        if (this.overlayEl !== overlay) return;
        this.submitting = false;
        if (confirmBtn) {
          confirmBtn.disabled = false;
          confirmBtn.textContent = `Copy ${count === 1 ? capSingular : `${count} ${capPlural}`}`;
        }
        if (errorEl) {
          errorEl.textContent = err instanceof Error ? err.message : String(err);
          errorEl.style.display = 'block';
        }
      }
    };

    confirmBtn?.addEventListener('click', () => {
      void submit();
    });

    this.bindKeydown(
      () => this.close(),
      () => {
        void submit();
      }
    );

    dateInput?.focus();
  }

  public close(restoreFocus = true): void {
    this.submitting = false;
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    if (this.overlayEl) {
      this.overlayEl.remove();
      this.overlayEl = null;
    }
    const prevFocus = this.previouslyFocusedEl;
    this.previouslyFocusedEl = null;
    if (restoreFocus) {
      restoreFocusSafely(prevFocus);
    }
  }

  public dispose(): void {
    this.close(false);
    document.getElementById(DAY_TRANSFER_FOOD_STYLE_ID)?.remove();
  }

  private mountOverlay(overlay: HTMLDivElement): void {
    document.body.appendChild(overlay);
    this.overlayEl = overlay;

    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay && !this.submitting) {
        this.close();
      }
    });

    for (const closeBtn of Array.from(overlay.querySelectorAll<HTMLElement>('[data-dtf-close]'))) {
      closeBtn.addEventListener('click', () => {
        if (!this.submitting) this.close();
      });
    }
  }

  private bindKeydown(onEscape: () => void, onEnter: () => void): void {
    this.keydownHandler = (ev: KeyboardEvent): void => {
      if (!this.overlayEl) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!this.submitting) onEscape();
        return;
      }
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
        if (activeTag === 'button') return;
        ev.preventDefault();
        ev.stopPropagation();
        onEnter();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);
  }

  private buildPreviewListHtml(
    items: DayTransferPreviewItem[],
    singular = 'food',
    plural = 'foods'
  ): string {
    const visibleItems = items.slice(0, 8);
    const remaining = items.length - visibleItems.length;
    const rowsHtml = visibleItems
      .map((item) => {
        const metaParts = [item.amountLabel, item.groupLabel].filter((p) => p.length > 0);
        return `
          <div class="sc-dtf-preview-row">
            <span class="sc-dtf-preview-name">${escapeHtml(item.foodName)}</span>
            <span class="sc-dtf-preview-meta">${escapeHtml(metaParts.join(' · '))}</span>
          </div>
        `;
      })
      .join('');
    const extraHtml =
      remaining > 0
        ? `<div class="sc-dtf-preview-row"><span class="sc-dtf-preview-meta">+ ${remaining} more ${remaining === 1 ? singular : plural}…</span></div>`
        : '';
    return `<div class="sc-dtf-preview-list">${rowsHtml}${extraHtml}</div>`;
  }
}
