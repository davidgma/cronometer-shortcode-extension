// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP Day View "Add Food" modal dialog enabling live Cronometer food
 * search, serving unit/quantity selection with real-time calorie & macro preview,
 * meal group & timestamp assignment, and direct logging to the active Day View date.
 * Docs:
 * - HTMLDialog/Modal ARIA: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles/dialog_role
 * - HTMLSelectElement: https://developer.mozilla.org/en-US/docs/Web/API/HTMLSelectElement
 * - KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate } from './calendarPanel.ts';
import { formatCompactMetric, formatFullDisplayDate } from './dayView.ts';
import {
  computeFoodServingPreview,
  DayMealGroupOption,
  FoodDetailBundle,
  getMeasureGramsPerUnit,
} from './directApiClient.ts';
import { extractHitTranslationId, FoodMeasure, FoodSearchHit } from './directRpcProtocol.ts';
import {
  capturePreviouslyFocusedElement,
  formatCurrentLocalTimeHm,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  restoreFocusSafely,
} from './modalShared.ts';
import {
  getFoodSourceDisplayMeta,
  isFoodSearchHitExcluded,
  normalizeExcludedFoodSources,
  normalizeFoodSourceKey,
} from './preferencesSchema.ts';
import { ThemeMode } from './types.ts';

export { formatCurrentLocalTimeHm };

export const DAY_ADD_FOOD_MODAL_ID = 'cronometer-sc-day-add-food-modal';
const DAY_ADD_FOOD_STYLE_ID = 'cronometer-sc-day-add-food-style';
const SEARCH_DEBOUNCE_MS = 250;

export interface DayAddFoodSubmitPayload {
  foodId: number;
  foodName: string;
  translationId: number;
  measure: FoodMeasure | null;
  measureId: number;
  quantity: number;
  unitLabel: string;
  hour: number;
  minute: number;
  second: number;
  group: number;
  order: number;
  keepOpen: boolean;
}

export interface DayAddFoodModalContext {
  date: CalendarDate;
  theme: ThemeMode;
  mealGroups: DayMealGroupOption[];
  defaultGroupIndex?: number;
  calorieTargetKcal?: number | null;
  excludedFoodSources?: readonly string[];
  searchFoods(query: string, options?: { maxResults?: number }): Promise<FoodSearchHit[]>;
  loadFoodDetail(foodId: number): Promise<FoodDetailBundle | null>;
  onSubmit(payload: DayAddFoodSubmitPayload): Promise<void>;
}

export interface DayAddFoodModalPort {
  open(ctx: DayAddFoodModalContext): void;
  setTheme(theme: ThemeMode): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

/** Parses an `HH:MM` string into validated hour/minute/second integers, falling back to `fallback`. */
export function parseTimeInputToHms(
  raw: string,
  fallback: Date = new Date()
): { hour: number; minute: number; second: number } {
  const match = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (match) {
    const hour = Number.parseInt(match[1], 10);
    const minute = Number.parseInt(match[2], 10);
    const second = match[3] ? Number.parseInt(match[3], 10) : 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59) {
      return { hour, minute, second };
    }
  }
  return {
    hour: fallback.getHours(),
    minute: fallback.getMinutes(),
    second: 0,
  };
}

/** Returns a practical starting quantity (`100` for `g`/`ml` units, `1` for household units). */
export function getDefaultQuantityForMeasure(measure: FoodMeasure | null | undefined): number {
  const name = (measure?.name || '').trim().toLowerCase();
  if (name === 'g' || name === 'gram' || name === 'grams' || name === 'ml') {
    return 100;
  }
  return 1;
}

/** Formats a serving measure label, appending its gram equivalent when helpful (e.g. `cup (240 g)`). */
export function formatMeasureOptionLabel(measure: FoodMeasure): string {
  const name = measure.name.trim() || 'serving';
  const lower = name.toLowerCase();
  if (lower === 'g' || lower === 'gram' || lower === 'grams') {
    return name;
  }
  const perUnit = getMeasureGramsPerUnit(measure);
  if (
    (lower === 'ml' ||
      lower === 'milliliter' ||
      lower === 'milliliters' ||
      lower === 'millilitre' ||
      lower === 'millilitres') &&
    Math.abs(perUnit - 1) < 0.001
  ) {
    return name;
  }
  if (typeof measure.value === 'number' && Number.isFinite(measure.value) && measure.value > 0) {
    return `${name} (${formatCompactMetric(perUnit)} g)`;
  }
  return name;
}

function buildDayAddFoodModalCss(): string {
  return `
    #${DAY_ADD_FOOD_MODAL_ID} {
      --daf-surface: #ffffff;
      --daf-panel: #f8fafc;
      --daf-hover: #f1f5f9;
      --daf-border: #cbd5e1;
      --daf-border-soft: #e2e8f0;
      --daf-text: #0f172a;
      --daf-muted: #475569;
      --daf-blue: #2563eb;
      --daf-blue-tint: #eff6ff;
      --daf-blue-border: #bfdbfe;
      --daf-green: #16a34a;
      --daf-green-hover: #15803d;
      --daf-green-tint: #f0fdf4;
      --daf-green-border: #86efac;
      --daf-red: #dc2626;
      --daf-red-tint: #fef2f2;
      --daf-red-border: #fecaca;
      position: fixed;
      inset: 0;
      z-index: ${MODAL_Z_INDEX.addFood};
      background-color: rgba(15, 23, 42, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
      box-sizing: border-box;
      font-family: ${MODAL_SYSTEM_FONT_STACK};
      color: var(--daf-text);
      user-select: text;
    }

    #${DAY_ADD_FOOD_MODAL_ID}[data-theme="dark"] {
      --daf-surface: #0f172a;
      --daf-panel: #0b1120;
      --daf-hover: #1e293b;
      --daf-border: #334155;
      --daf-border-soft: #1e293b;
      --daf-text: #f1f5f9;
      --daf-muted: #94a3b8;
      --daf-blue: #60a5fa;
      --daf-blue-tint: #172554;
      --daf-blue-border: #1d4ed8;
      --daf-green: #4ade80;
      --daf-green-hover: #16a34a;
      --daf-green-tint: #052e16;
      --daf-green-border: #166534;
      --daf-red: #f87171;
      --daf-red-tint: #450a0a;
      --daf-red-border: #991b1b;
      background-color: rgba(2, 6, 23, 0.74);
    }

    .sc-daf-dialog {
      width: min(860px, 95vw);
      max-height: min(680px, 90vh);
      background-color: var(--daf-surface);
      border: 1px solid var(--daf-border);
      border-radius: 10px;
      box-shadow: 0 22px 48px rgba(0, 0, 0, 0.35);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-sizing: border-box;
    }

    .sc-daf-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 13px 18px;
      background-color: var(--daf-panel);
      border-bottom: 1px solid var(--daf-border);
      flex-shrink: 0;
    }

    .sc-daf-title {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--daf-text);
    }

    .sc-daf-sub {
      margin-top: 2px;
      font-size: 12px;
      color: var(--daf-muted);
    }

    .sc-daf-close {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 6px;
      color: var(--daf-muted);
      font-size: 19px;
      line-height: 1;
      width: 28px;
      height: 28px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .sc-daf-close:hover {
      background-color: var(--daf-hover);
      color: var(--daf-text);
    }

    .sc-daf-grid {
      display: grid;
      grid-template-columns: minmax(260px, 1.05fr) minmax(300px, 1fr);
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    @media (max-width: 700px) {
      .sc-daf-grid {
        grid-template-columns: 1fr;
        overflow-y: auto;
      }
    }

    .sc-daf-col-left {
      display: flex;
      flex-direction: column;
      min-height: 0;
      border-right: 1px solid var(--daf-border-soft);
      padding: 14px 16px;
      gap: 10px;
      box-sizing: border-box;
    }

    .sc-daf-col-right {
      display: flex;
      flex-direction: column;
      min-height: 0;
      padding: 14px 16px;
      gap: 12px;
      overflow-y: auto;
      box-sizing: border-box;
    }

    .sc-daf-search-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .sc-daf-input,
    .sc-daf-select {
      width: 100%;
      box-sizing: border-box;
      background-color: var(--daf-panel);
      color: var(--daf-text);
      border: 1px solid var(--daf-border);
      border-radius: 6px;
      padding: 7px 10px;
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }

    .sc-daf-input:focus,
    .sc-daf-select:focus {
      border-color: var(--daf-blue);
    }

    .sc-daf-results {
      flex: 1;
      min-height: 220px;
      overflow-y: auto;
      border: 1px solid var(--daf-border-soft);
      border-radius: 7px;
      background-color: var(--daf-panel);
    }

    .sc-daf-result-btn {
      width: 100%;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 3px;
      padding: 8px 11px;
      background: transparent;
      border: none;
      border-bottom: 1px solid var(--daf-border-soft);
      text-align: left;
      cursor: pointer;
      color: var(--daf-text);
      font-family: inherit;
      box-sizing: border-box;
    }

    .sc-daf-result-btn:last-child {
      border-bottom: none;
    }

    .sc-daf-result-btn:hover {
      background-color: var(--daf-hover);
    }

    .sc-daf-result-btn.is-selected {
      background-color: var(--daf-blue-tint);
      box-shadow: inset 3px 0 0 var(--daf-blue);
    }

    .sc-daf-result-name {
      font-size: 12.5px;
      font-weight: 500;
      color: var(--daf-text);
      line-height: 1.35;
    }

    .sc-daf-result-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      color: var(--daf-muted);
    }

    .sc-daf-filter-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 11.5px;
      color: var(--daf-muted);
    }

    .sc-daf-filter-check {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      color: var(--daf-text);
    }

    .sc-daf-filter-count {
      font-size: 11px;
      color: var(--daf-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-daf-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 600;
      background-color: var(--daf-green-tint);
      border: 1px solid var(--daf-green-border);
      color: var(--daf-green);
    }

    .sc-daf-badge-national {
      background-color: var(--daf-blue-tint);
      border-color: var(--daf-blue-border);
      color: var(--daf-blue);
    }

    .sc-daf-badge-branded {
      background-color: var(--daf-surface);
      border-color: var(--daf-border);
      color: var(--daf-muted);
    }

    .sc-daf-empty {
      padding: 24px 14px;
      text-align: center;
      font-size: 12.5px;
      color: var(--daf-muted);
      line-height: 1.5;
    }

    .sc-daf-detail-head {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sc-daf-selected-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--daf-text);
      line-height: 1.35;
    }

    .sc-daf-selected-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      color: var(--daf-muted);
    }

    .sc-daf-form-grid {
      display: grid;
      grid-template-columns: 115px 1fr;
      gap: 10px;
    }

    .sc-daf-form-grid-2 {
      display: grid;
      grid-template-columns: 1fr 125px;
      gap: 10px;
    }

    .sc-daf-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sc-daf-label {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--daf-muted);
    }

    .sc-daf-preview-card {
      background-color: var(--daf-panel);
      border: 1px solid var(--daf-border-soft);
      border-radius: 8px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-variant-numeric: tabular-nums;
    }

    .sc-daf-preview-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-daf-kcal {
      font-size: 18px;
      font-weight: 700;
      color: var(--daf-text);
    }

    .sc-daf-grams {
      font-size: 11.5px;
      color: var(--daf-muted);
    }

    .sc-daf-target-chip {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--daf-blue-tint);
      border: 1px solid var(--daf-blue-border);
      color: var(--daf-blue);
    }

    .sc-daf-target-chip.is-green {
      background-color: var(--daf-green-tint);
      border-color: var(--daf-green-border);
      color: var(--daf-green);
    }

    .sc-daf-target-chip.is-red {
      background-color: var(--daf-red-tint);
      border-color: var(--daf-red-border);
      color: var(--daf-red);
    }

    .sc-daf-macros {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }

    .sc-daf-macro-box {
      background-color: var(--daf-surface);
      border: 1px solid var(--daf-border-soft);
      border-radius: 6px;
      padding: 6px 8px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .sc-daf-macro-label {
      font-size: 10.5px;
      color: var(--daf-muted);
    }

    .sc-daf-macro-val {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--daf-text);
    }

    .sc-daf-status {
      padding: 8px 10px;
      border-radius: 6px;
      font-size: 12px;
      line-height: 1.4;
    }

    .sc-daf-status-error {
      background-color: var(--daf-red-tint);
      border: 1px solid var(--daf-red-border);
      color: var(--daf-red);
    }

    .sc-daf-status-success {
      background-color: var(--daf-green-tint);
      border: 1px solid var(--daf-green-border);
      color: var(--daf-green);
    }

    .sc-daf-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 11px 18px;
      background-color: var(--daf-panel);
      border-top: 1px solid var(--daf-border);
      flex-shrink: 0;
    }

    .sc-daf-footer-hint {
      font-size: 11.5px;
      color: var(--daf-muted);
    }

    .sc-daf-footer-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .sc-daf-btn {
      background-color: var(--daf-surface);
      color: var(--daf-text);
      border: 1px solid var(--daf-border);
      border-radius: 6px;
      padding: 6px 13px;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      font-family: inherit;
    }

    .sc-daf-btn:hover:not(:disabled) {
      background-color: var(--daf-hover);
    }

    .sc-daf-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .sc-daf-btn-primary {
      background-color: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
      font-weight: 600;
    }

    .sc-daf-btn-primary:hover:not(:disabled) {
      background-color: #15803d;
      border-color: #15803d;
    }

    .sc-daf-btn-secondary {
      background-color: var(--daf-blue-tint);
      border-color: var(--daf-blue-border);
      color: var(--daf-blue);
      font-weight: 600;
    }

    .sc-daf-btn:focus-visible,
    .sc-daf-close:focus-visible,
    .sc-daf-result-btn:focus-visible {
      outline: 2px solid var(--daf-blue);
      outline-offset: 2px;
    }
  `;
}

/**
 * OOP controller for the Day View Add Food modal dialog.
 * Handles debounced food search, detail loading, live serving preview,
 * and explicit `dispose()` cleanup.
 */
export class DayAddFoodModal implements DayAddFoodModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private ctx: DayAddFoodModalContext | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private searchTimer: number | null = null;

  private searchSeq = 0;
  private detailSeq = 0;
  private openSessionId = 0;
  private previouslyFocusedEl: HTMLElement | null = null;
  private rawResults: FoodSearchHit[] = [];
  private results: FoodSearchHit[] = [];
  private excludedSources: string[] = [];
  private applySourceFilter = false;
  private hiddenByFilterCount = 0;
  private selectedHit: FoodSearchHit | null = null;
  private selectedDetail: FoodDetailBundle | null = null;
  private selectedMeasureId: number | null = null;
  private quantityText = '100';
  private selectedGroupIndex = 0;
  private timeValue = '';
  private searchLoading = false;
  private detailLoading = false;
  private submitting = false;
  private statusMessage: { kind: 'error' | 'success'; text: string } | null = null;
  private readonly nextOrderByGroup = new Map<number, number>();

  public open(ctx: DayAddFoodModalContext): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    this.openSessionId += 1;
    this.ctx = ctx;
    this.ensureStyles();

    this.rawResults = [];
    this.results = [];
    this.excludedSources = normalizeExcludedFoodSources(ctx.excludedFoodSources);
    this.applySourceFilter = this.excludedSources.length > 0;
    this.hiddenByFilterCount = 0;
    this.selectedHit = null;
    this.selectedDetail = null;
    this.selectedMeasureId = null;
    this.quantityText = '100';
    const hasDefaultGroup =
      typeof ctx.defaultGroupIndex === 'number' &&
      ctx.mealGroups.some((grp) => grp.index === ctx.defaultGroupIndex);
    this.selectedGroupIndex = hasDefaultGroup
      ? (ctx.defaultGroupIndex as number)
      : (ctx.mealGroups[0]?.index ?? 0);
    this.timeValue = formatCurrentLocalTimeHm();
    this.searchLoading = false;
    this.detailLoading = false;
    this.submitting = false;
    this.statusMessage = null;
    this.nextOrderByGroup.clear();
    for (const grp of ctx.mealGroups) {
      this.nextOrderByGroup.set(grp.index, grp.nextOrder);
    }

    const overlay = document.createElement('div');
    overlay.id = DAY_ADD_FOOD_MODAL_ID;
    overlay.dataset.theme = ctx.theme;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'cronometer-sc-daf-title');

    const groupOptionsHtml =
      ctx.mealGroups.length > 0
        ? ctx.mealGroups
            .map(
              (grp) =>
                `<option value="${grp.index}"${grp.index === this.selectedGroupIndex ? ' selected' : ''}>${escapeHtml(grp.label)}</option>`
            )
            .join('')
        : '<option value="0" selected>Uncategorized</option>';

    const filterBarHtml =
      this.excludedSources.length > 0
        ? `
          <div class="sc-daf-filter-bar">
            <label class="sc-daf-filter-check">
              <input type="checkbox" data-daf-apply-filter ${this.applySourceFilter ? 'checked' : ''} />
              <span>Apply source exclusions (${this.excludedSources.length})</span>
            </label>
            <span class="sc-daf-filter-count" data-daf-filter-count></span>
          </div>
        `
        : '';

    overlay.innerHTML = `
      <div class="sc-daf-dialog">
        <div class="sc-daf-header">
          <div>
            <h3 id="cronometer-sc-daf-title" class="sc-daf-title">Add Food</h3>
            <div class="sc-daf-sub">${escapeHtml(formatFullDisplayDate(ctx.date))}</div>
          </div>
          <button type="button" class="sc-daf-close" data-daf-close aria-label="Close Add Food">×</button>
        </div>

        <div class="sc-daf-grid">
          <div class="sc-daf-col-left">
            <div class="sc-daf-search-row">
              <input
                type="text"
                class="sc-daf-input"
                data-daf-search
                placeholder="Search Cronometer foods & recipes…"
                aria-label="Search foods"
              />
              <button type="button" class="sc-daf-btn" data-daf-search-btn>Search</button>
            </div>
            ${filterBarHtml}
            <div class="sc-daf-results" data-daf-results role="listbox" aria-label="Food search results">
              <div class="sc-daf-empty">Type a food or recipe name to search your Cronometer database.</div>
            </div>
          </div>

          <div class="sc-daf-col-right">
            <div data-daf-detail-area>
              <div class="sc-daf-empty">Select a food from the search results to configure serving size, meal group, and time.</div>
            </div>

            <div class="sc-daf-form-grid-2">
              <label class="sc-daf-field">
                <span class="sc-daf-label">Meal group</span>
                <select class="sc-daf-select" data-daf-group>${groupOptionsHtml}</select>
              </label>
              <label class="sc-daf-field">
                <span class="sc-daf-label">Time</span>
                <input type="time" class="sc-daf-input" data-daf-time value="${escapeHtml(this.timeValue)}" />
              </label>
            </div>

            <div data-daf-status-wrap role="status" aria-live="polite"></div>
          </div>
        </div>

        <div class="sc-daf-footer">
          <span class="sc-daf-footer-hint">Up/Down to browse results · Ctrl+Enter to add</span>
          <div class="sc-daf-footer-actions">
            <button type="button" class="sc-daf-btn" data-daf-close>Cancel</button>
            <button type="button" class="sc-daf-btn sc-daf-btn-secondary" data-daf-submit-keep disabled>Add &amp; Keep Open</button>
            <button type="button" class="sc-daf-btn sc-daf-btn-primary" data-daf-submit disabled>Add to Diary</button>
          </div>
        </div>
      </div>
    `;

    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay && !this.submitting) {
        this.close();
      }
    });

    for (const closeBtn of Array.from(overlay.querySelectorAll<HTMLButtonElement>('[data-daf-close]'))) {
      closeBtn.addEventListener('click', () => {
        if (!this.submitting) this.close();
      });
    }

    const searchInput = overlay.querySelector<HTMLInputElement>('[data-daf-search]');
    const searchBtn = overlay.querySelector<HTMLButtonElement>('[data-daf-search-btn]');
    const groupSelect = overlay.querySelector<HTMLSelectElement>('[data-daf-group]');
    const timeInput = overlay.querySelector<HTMLInputElement>('[data-daf-time]');
    const submitBtn = overlay.querySelector<HTMLButtonElement>('[data-daf-submit]');
    const submitKeepBtn = overlay.querySelector<HTMLButtonElement>('[data-daf-submit-keep]');

    searchInput?.addEventListener('input', () => {
      this.scheduleSearch(searchInput.value);
    });
    searchInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        this.clearSearchTimer();
        void this.executeSearch(searchInput.value);
      } else if (ev.key === 'ArrowDown' && this.results.length > 0) {
        ev.preventDefault();
        this.moveSelectedResult(1);
      } else if (ev.key === 'ArrowUp' && this.results.length > 0) {
        ev.preventDefault();
        this.moveSelectedResult(-1);
      }
    });
    const resultsEl = overlay.querySelector<HTMLElement>('[data-daf-results]');
    resultsEl?.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const btn = target?.closest<HTMLButtonElement>('[data-daf-hit-id]');
      if (!btn) return;
      const id = Number.parseInt(btn.dataset.dafHitId || '', 10);
      const hit = this.results.find((item) => item.id === id);
      if (hit) {
        void this.selectHit(hit, { focusQuantity: true });
      }
    });

    searchBtn?.addEventListener('click', () => {
      this.clearSearchTimer();
      void this.executeSearch(searchInput?.value ?? '');
    });

    const filterCheckbox = overlay.querySelector<HTMLInputElement>('[data-daf-apply-filter]');
    filterCheckbox?.addEventListener('change', () => {
      this.applySourceFilter = filterCheckbox.checked;
      if (this.rawResults.length > 0) {
        this.applyCurrentSourceFilter();
        this.renderResultsList();
      } else if ((searchInput?.value ?? '').trim().length >= 2) {
        void this.executeSearch(searchInput?.value ?? '');
      }
    });

    groupSelect?.addEventListener('change', () => {
      const parsed = Number.parseInt(groupSelect.value, 10);
      if (Number.isInteger(parsed) && parsed >= 0) {
        this.selectedGroupIndex = parsed;
      }
    });
    timeInput?.addEventListener('input', () => {
      this.timeValue = timeInput.value;
    });

    submitBtn?.addEventListener('click', () => {
      void this.submit(false);
    });
    submitKeepBtn?.addEventListener('click', () => {
      void this.submit(true);
    });

    this.keydownHandler = (ev: KeyboardEvent): void => {
      if (!this.overlayEl) return;
      if (ev.key === 'Escape') {
        if (!this.submitting) {
          ev.preventDefault();
          ev.stopPropagation();
          this.close();
        }
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        void this.submit(false);
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);

    document.body.appendChild(overlay);
    this.overlayEl = overlay;
    searchInput?.focus();
  }

  public setTheme(theme: ThemeMode): void {
    if (this.ctx) {
      this.ctx.theme = theme;
    }
    if (this.overlayEl) {
      this.overlayEl.dataset.theme = theme;
    }
  }

  public isOpen(): boolean {
    return this.overlayEl !== null;
  }

  public close(restoreFocus = true): void {
    this.clearSearchTimer();
    this.openSessionId += 1;
    this.searchSeq += 1;
    this.detailSeq += 1;
    this.submitting = false;
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    this.overlayEl?.remove();
    this.overlayEl = null;
    this.ctx = null;
    const prevFocus = this.previouslyFocusedEl;
    this.previouslyFocusedEl = null;
    if (restoreFocus) {
      restoreFocusSafely(prevFocus);
    }
  }

  public dispose(): void {
    this.close(false);
    this.styleEl?.remove();
    this.styleEl = null;
  }

  private ensureStyles(): void {
    if (this.styleEl && document.head.contains(this.styleEl)) return;
    const existing = document.getElementById(DAY_ADD_FOOD_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = DAY_ADD_FOOD_STYLE_ID;
    style.textContent = buildDayAddFoodModalCss();
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private clearSearchTimer(): void {
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  private scheduleSearch(query: string): void {
    this.clearSearchTimer();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      this.searchSeq += 1;
      this.searchLoading = false;
      this.rawResults = [];
      this.results = [];
      this.hiddenByFilterCount = 0;
      this.updateFilterCountLabel();
      this.renderResultsList(
        trimmed.length === 0
          ? 'Type a food or recipe name to search your Cronometer database.'
          : 'Enter at least 2 characters or press Enter to search.'
      );
      return;
    }
    this.searchTimer = window.setTimeout(() => {
      this.searchTimer = null;
      void this.executeSearch(trimmed);
    }, SEARCH_DEBOUNCE_MS);
  }

  private applyCurrentSourceFilter(): void {
    if (!this.applySourceFilter || this.excludedSources.length === 0) {
      this.results = [...this.rawResults];
      this.hiddenByFilterCount = 0;
    } else {
      const kept: FoodSearchHit[] = [];
      let hidden = 0;
      for (const hit of this.rawResults) {
        if (isFoodSearchHitExcluded(hit, this.excludedSources)) {
          hidden += 1;
        } else {
          kept.push(hit);
        }
      }
      this.results = kept;
      this.hiddenByFilterCount = hidden;
    }
    this.updateFilterCountLabel();
  }

  private updateFilterCountLabel(): void {
    const countEl = this.overlayEl?.querySelector<HTMLElement>('[data-daf-filter-count]');
    if (!countEl) return;
    if (this.hiddenByFilterCount > 0) {
      countEl.textContent = `${this.hiddenByFilterCount} hidden by source filter`;
    } else {
      countEl.textContent = '';
    }
  }

  private buildSourceBadgeHtml(hit: FoodSearchHit): string {
    const key = normalizeFoodSourceKey(hit.source, hit);
    const meta = getFoodSourceDisplayMeta(key);
    if (meta.key === 'OTHER' && !hit.source && !hit.recipe && !hit.meal && !hit.recipeOrMeal) {
      return '';
    }
    const tierClass =
      meta.tier === 'lab'
        ? ''
        : meta.tier === 'national'
          ? ' sc-daf-badge-national'
          : ' sc-daf-badge-branded';
    return `<span class="sc-daf-badge${tierClass}">${escapeHtml(meta.label)}</span>`;
  }

  private async executeSearch(rawQuery: string): Promise<void> {
    if (!this.ctx || !this.overlayEl) return;
    const query = rawQuery.trim();
    if (!query) {
      this.rawResults = [];
      this.results = [];
      this.hiddenByFilterCount = 0;
      this.updateFilterCountLabel();
      this.renderResultsList('Type a food or recipe name to search your Cronometer database.');
      return;
    }

    const seq = ++this.searchSeq;
    this.searchLoading = true;
    this.statusMessage = null;
    this.renderStatus();
    this.renderResultsList('Searching Cronometer…');

    try {
      const maxResults =
        this.applySourceFilter && this.excludedSources.length > 0 ? 100 : 50;
      const hits = await this.ctx.searchFoods(query, { maxResults });
      if (seq !== this.searchSeq || !this.overlayEl) return;
      this.searchLoading = false;
      this.rawResults = hits;
      this.applyCurrentSourceFilter();
      this.renderResultsList();
    } catch (err) {
      if (seq !== this.searchSeq || !this.overlayEl) return;
      this.searchLoading = false;
      this.rawResults = [];
      this.results = [];
      this.hiddenByFilterCount = 0;
      this.updateFilterCountLabel();
      const message = err instanceof Error ? err.message : String(err);
      this.statusMessage = { kind: 'error', text: message };
      this.renderStatus();
      this.renderResultsList('Search failed. Check the message on the right.');
    }
  }

  private moveSelectedResult(delta: number): void {
    if (this.results.length === 0) return;
    const currentIdx = this.selectedHit
      ? this.results.findIndex((h) => h.id === this.selectedHit?.id)
      : -1;
    const nextIdx =
      currentIdx < 0
        ? delta > 0
          ? 0
          : this.results.length - 1
        : Math.max(0, Math.min(this.results.length - 1, currentIdx + delta));
    const target = this.results[nextIdx];
    if (target) {
      void this.selectHit(target, { focusQuantity: false });
    }
  }

  private renderResultsList(emptyMessage?: string): void {
    const listEl = this.overlayEl?.querySelector<HTMLElement>('[data-daf-results]');
    if (!listEl) return;

    if (this.searchLoading && emptyMessage) {
      listEl.innerHTML = `<div class="sc-daf-empty">${escapeHtml(emptyMessage)}</div>`;
      return;
    }

    if (this.results.length === 0) {
      const fallbackMsg =
        this.hiddenByFilterCount > 0
          ? `All ${this.hiddenByFilterCount} matching foods were hidden by your source exclusions. Untick "Apply source exclusions" above to show them.`
          : 'No matching foods or recipes found.';
      listEl.innerHTML = `<div class="sc-daf-empty">${escapeHtml(
        emptyMessage || fallbackMsg
      )}</div>`;
      return;
    }

    listEl.innerHTML = this.results
      .map((hit) => {
        const isSelected = this.selectedHit?.id === hit.id;
        const sourceBadge = this.buildSourceBadgeHtml(hit);
        const unitHint = hit.measureDisplayName
          ? `<span>Default: ${escapeHtml(hit.measureDisplayName)}</span>`
          : '';
        return `
          <button
            type="button"
            class="sc-daf-result-btn${isSelected ? ' is-selected' : ''}"
            data-daf-hit-id="${hit.id}"
            role="option"
            aria-selected="${isSelected ? 'true' : 'false'}"
          >
            <span class="sc-daf-result-name">${escapeHtml(hit.name)}</span>
            ${sourceBadge || unitHint ? `<span class="sc-daf-result-meta">${sourceBadge}${unitHint}</span>` : ''}
          </button>
        `;
      })
      .join('');

    if (this.selectedHit) {
      const selectedBtn = listEl.querySelector<HTMLButtonElement>(
        `[data-daf-hit-id="${this.selectedHit.id}"]`
      );
      selectedBtn?.scrollIntoView({ block: 'nearest' });
    }
  }

  private async selectHit(
    hit: FoodSearchHit,
    options: { focusQuantity?: boolean } = {}
  ): Promise<void> {
    if (!this.ctx || !this.overlayEl) return;
    const shouldFocusQty = options.focusQuantity !== false;
    const seq = ++this.detailSeq;
    this.selectedHit = hit;
    this.selectedDetail = null;
    this.selectedMeasureId = hit.measureId ?? null;
    this.detailLoading = true;
    this.statusMessage = null;
    this.renderStatus();
    this.renderResultsList();
    this.renderDetailArea();
    this.updateSubmitButtons();

    try {
      const bundle = await this.ctx.loadFoodDetail(hit.id);
      if (seq !== this.detailSeq || !this.overlayEl) return;
      this.detailLoading = false;
      this.selectedDetail = bundle;

      const measures = this.getAvailableMeasures();
      const preferredMeasure =
        measures.find((m) => m.id === (bundle?.defaultMeasureId ?? hit.measureId)) ??
        measures[0] ??
        null;
      this.selectedMeasureId = preferredMeasure?.id ?? hit.measureId ?? null;
      this.quantityText = String(getDefaultQuantityForMeasure(preferredMeasure));

      this.renderDetailArea();
      this.updateSubmitButtons();
      if (shouldFocusQty) {
        const qtyInput = this.overlayEl.querySelector<HTMLInputElement>('[data-daf-qty]');
        qtyInput?.focus();
        qtyInput?.select();
      }
    } catch (err) {
      if (seq !== this.detailSeq || !this.overlayEl) return;
      this.detailLoading = false;
      const message = err instanceof Error ? err.message : String(err);
      this.statusMessage = { kind: 'error', text: `Could not load serving details: ${message}` };
      this.renderDetailArea();
      this.renderStatus();
      this.updateSubmitButtons();
    }
  }

  private getAvailableMeasures(): FoodMeasure[] {
    const raw = this.selectedDetail?.measures ?? [];
    const visible = raw.filter((m) => !m.hidden);
    const list = visible.length > 0 ? visible : raw;
    if (list.length > 0) return list;

    if (this.selectedHit?.measureId && this.selectedHit.measureId > 0) {
      return [
        {
          id: this.selectedHit.measureId,
          name: this.selectedHit.measureDisplayName || 'serving',
        },
      ];
    }
    return [];
  }

  private getSelectedMeasure(): FoodMeasure | null {
    const measures = this.getAvailableMeasures();
    if (measures.length === 0) return null;
    return measures.find((m) => m.id === this.selectedMeasureId) ?? measures[0];
  }

  private renderDetailArea(): void {
    const area = this.overlayEl?.querySelector<HTMLElement>('[data-daf-detail-area]');
    if (!area) return;

    if (!this.selectedHit) {
      area.innerHTML =
        '<div class="sc-daf-empty">Select a food from the search results to configure serving size, meal group, and time.</div>';
      return;
    }

    if (this.detailLoading) {
      area.innerHTML = `
        <div class="sc-daf-selected-title">${escapeHtml(this.selectedHit.name)}</div>
        <div class="sc-daf-empty">Loading serving units &amp; nutrition profile…</div>
      `;
      return;
    }

    const measures = this.getAvailableMeasures();
    const activeMeasure = this.getSelectedMeasure();
    if (activeMeasure && this.selectedMeasureId !== activeMeasure.id) {
      this.selectedMeasureId = activeMeasure.id;
    }

    const measureOptionsHtml =
      measures.length > 0
        ? measures
            .map(
              (m) =>
                `<option value="${m.id}"${m.id === activeMeasure?.id ? ' selected' : ''}>${escapeHtml(formatMeasureOptionLabel(m))}</option>`
            )
            .join('')
        : '<option value="">No units available</option>';

    const displayFoodName = this.selectedHit.name || this.selectedDetail?.name || '';
    const canonicalName = this.selectedDetail?.name || '';
    const showCanonicalHint =
      Boolean(canonicalName) &&
      canonicalName.trim().toLowerCase() !== displayFoodName.trim().toLowerCase();
    const detailSourceBadge = this.buildSourceBadgeHtml(this.selectedHit);

    area.innerHTML = `
      <div class="sc-daf-detail-head">
        <div class="sc-daf-selected-title">${escapeHtml(displayFoodName)}</div>
        ${
          detailSourceBadge || showCanonicalHint
            ? `<div class="sc-daf-selected-meta">${detailSourceBadge}${
                showCanonicalHint ? `<span>Base entry: ${escapeHtml(canonicalName)}</span>` : ''
              }</div>`
            : ''
        }
      </div>
      <div class="sc-daf-form-grid" style="margin-top: 10px;">
        <label class="sc-daf-field">
          <span class="sc-daf-label">Amount</span>
          <input
            type="number"
            step="any"
            min="0.01"
            class="sc-daf-input"
            data-daf-qty
            value="${escapeHtml(this.quantityText)}"
          />
        </label>
        <label class="sc-daf-field">
          <span class="sc-daf-label">Serving unit</span>
          <select class="sc-daf-select" data-daf-unit ${measures.length === 0 ? 'disabled' : ''}>${measureOptionsHtml}</select>
        </label>
      </div>
      <div data-daf-preview-wrap style="margin-top: 10px;">
        ${this.buildPreviewHtml()}
      </div>
    `;

    const qtyInput = area.querySelector<HTMLInputElement>('[data-daf-qty]');
    const unitSelect = area.querySelector<HTMLSelectElement>('[data-daf-unit]');

    qtyInput?.addEventListener('input', () => {
      this.quantityText = qtyInput.value;
      this.updatePreviewOnly();
      this.updateSubmitButtons();
    });
    qtyInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        void this.submit(false);
      }
    });

    unitSelect?.addEventListener('change', () => {
      const nextId = Number.parseInt(unitSelect.value, 10);
      if (Number.isInteger(nextId) && nextId > 0) {
        this.selectedMeasureId = nextId;
        this.updatePreviewOnly();
        this.updateSubmitButtons();
      }
    });
  }

  private buildPreviewHtml(): string {
    const qty = Number.parseFloat(this.quantityText);
    const activeMeasure = this.getSelectedMeasure();
    const profile = this.selectedDetail?.nutrientProfile ?? null;

    if (!profile) {
      return `
        <div class="sc-daf-preview-card">
          <div class="sc-daf-grams">Nutrition preview unavailable for this entry, but it can still be logged.</div>
        </div>
      `;
    }

    const preview = computeFoodServingPreview(
      profile,
      activeMeasure,
      Number.isFinite(qty) && qty > 0 ? qty : 0,
      this.ctx?.calorieTargetKcal ?? null
    );

    const targetChipHtml =
      preview.targetPercent !== null
        ? `<span class="sc-daf-target-chip${preview.targetPercent > 100 ? ' is-red' : preview.targetPercent >= 25 ? ' is-green' : ''}">${preview.targetPercent}% of daily target</span>`
        : '';

    return `
      <div class="sc-daf-preview-card">
        <div class="sc-daf-preview-top">
          <div>
            <span class="sc-daf-kcal">${escapeHtml(formatCompactMetric(preview.calories))} kcal</span>
            <span class="sc-daf-grams"> · ${escapeHtml(formatCompactMetric(preview.grams))} g</span>
          </div>
          ${targetChipHtml}
        </div>
        <div class="sc-daf-macros">
          <div class="sc-daf-macro-box">
            <span class="sc-daf-macro-label">Protein</span>
            <span class="sc-daf-macro-val">${escapeHtml(formatCompactMetric(preview.proteinG))} g</span>
          </div>
          <div class="sc-daf-macro-box">
            <span class="sc-daf-macro-label">Net carbs</span>
            <span class="sc-daf-macro-val">${escapeHtml(formatCompactMetric(preview.netCarbsG))} g</span>
          </div>
          <div class="sc-daf-macro-box">
            <span class="sc-daf-macro-label">Fat</span>
            <span class="sc-daf-macro-val">${escapeHtml(formatCompactMetric(preview.fatG))} g</span>
          </div>
          <div class="sc-daf-macro-box">
            <span class="sc-daf-macro-label">Sat. fat</span>
            <span class="sc-daf-macro-val">${escapeHtml(formatCompactMetric(preview.satFatG))} g</span>
          </div>
        </div>
      </div>
    `;
  }

  private updatePreviewOnly(): void {
    const wrap = this.overlayEl?.querySelector<HTMLElement>('[data-daf-preview-wrap]');
    if (wrap) {
      wrap.innerHTML = this.buildPreviewHtml();
    }
  }

  private renderStatus(): void {
    const wrap = this.overlayEl?.querySelector<HTMLElement>('[data-daf-status-wrap]');
    if (!wrap) return;
    if (!this.statusMessage) {
      wrap.innerHTML = '';
      return;
    }
    const isError = this.statusMessage.kind === 'error';
    const cls = isError ? 'sc-daf-status sc-daf-status-error' : 'sc-daf-status sc-daf-status-success';
    const roleAttr = isError ? ' role="alert"' : '';
    wrap.innerHTML = `<div class="${cls}"${roleAttr}>${escapeHtml(this.statusMessage.text)}</div>`;
  }

  private canSubmit(): boolean {
    if (!this.selectedHit || this.detailLoading || this.submitting) return false;
    const qty = Number.parseFloat(this.quantityText);
    const measureId = this.getSelectedMeasure()?.id ?? this.selectedMeasureId;
    return Number.isFinite(qty) && qty > 0 && typeof measureId === 'number' && measureId > 0;
  }

  private updateSubmitButtons(): void {
    const enabled = this.canSubmit();
    const submitBtn = this.overlayEl?.querySelector<HTMLButtonElement>('[data-daf-submit]');
    const submitKeepBtn = this.overlayEl?.querySelector<HTMLButtonElement>('[data-daf-submit-keep]');
    if (submitBtn) {
      submitBtn.disabled = !enabled;
      submitBtn.textContent = this.submitting ? 'Adding…' : 'Add to Diary';
    }
    if (submitKeepBtn) {
      submitKeepBtn.disabled = !enabled;
    }
  }

  private async submit(keepOpen: boolean): Promise<void> {
    if (!this.ctx || !this.canSubmit() || !this.selectedHit) return;
    const qty = Number.parseFloat(this.quantityText);
    const measure = this.getSelectedMeasure();
    const measureId = measure?.id ?? this.selectedMeasureId;
    if (!measureId || !Number.isFinite(qty) || qty <= 0) return;

    const { hour, minute, second } = parseTimeInputToHms(this.timeValue);
    const order = this.nextOrderByGroup.get(this.selectedGroupIndex) ?? 1;
    const translationId = extractHitTranslationId(this.selectedHit);
    const foodName = this.selectedHit.name || this.selectedDetail?.name || '';
    const unitLabel = measure?.name || this.selectedHit.measureDisplayName || 'serving';

    const sessionId = this.openSessionId;
    const ctx = this.ctx;
    this.submitting = true;
    this.statusMessage = null;
    this.renderStatus();
    this.updateSubmitButtons();

    try {
      await ctx.onSubmit({
        foodId: this.selectedHit.id,
        foodName,
        translationId,
        measure,
        measureId,
        quantity: qty,
        unitLabel,
        hour,
        minute,
        second,
        group: this.selectedGroupIndex,
        order,
        keepOpen,
      });

      if (sessionId !== this.openSessionId || !this.overlayEl) return;
      this.nextOrderByGroup.set(this.selectedGroupIndex, order + 1);
      this.submitting = false;

      if (!keepOpen) {
        this.close();
        return;
      }

      this.statusMessage = {
        kind: 'success',
        text: `Added ${formatCompactMetric(qty)} ${unitLabel} ${foodName}.`,
      };
      this.renderStatus();
      this.updateSubmitButtons();
      const searchInput = this.overlayEl.querySelector<HTMLInputElement>('[data-daf-search]');
      searchInput?.focus();
      searchInput?.select();
    } catch (err) {
      if (sessionId !== this.openSessionId || !this.overlayEl) return;
      this.submitting = false;
      const message = err instanceof Error ? err.message : String(err);
      this.statusMessage = { kind: 'error', text: message };
      this.renderStatus();
      this.updateSubmitButtons();
    }
  }
}
