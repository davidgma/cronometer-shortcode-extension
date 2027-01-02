// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP Day View modals for editing an existing diary food serving
 * (quantity, measure/unit, meal group, time with live macro preview) and
 * confirming single or multi-row food serving deletion.
 * Docs:
 * - ARIA dialog role: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles/dialog_role
 * - HTMLSelectElement: https://developer.mozilla.org/en-US/docs/Web/API/HTMLSelectElement
 * - KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate } from './calendarPanel.ts';
import {
  formatMeasureOptionLabel,
  parseTimeInputToHms,
} from './dayAddFoodModal.ts';
import { DayFoodItem } from './daySyncController.ts';
import { formatCompactMetric, formatFullDisplayDate } from './dayView.ts';
import {
  computeDisplayQuantityFromBaseGrams,
  computeFoodServingPreview,
  DayMealGroupOption,
  FoodDetailBundle,
} from './directApiClient.ts';
import { FoodMeasure } from './directRpcProtocol.ts';
import {
  capturePreviouslyFocusedElement,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  restoreFocusSafely,
} from './modalShared.ts';
import { DayServingRef } from './nutrientEngine.ts';
import { ThemeMode } from './types.ts';

export const DAY_EDIT_FOOD_MODAL_ID = 'cronometer-sc-day-edit-food-modal';
export const DAY_DELETE_CONFIRM_MODAL_ID = 'cronometer-sc-day-delete-confirm-modal';
const DAY_EDIT_FOOD_STYLE_ID = 'cronometer-sc-day-edit-food-style';

export interface DayEditFoodSubmitPayload {
  servingId: string;
  foodId: number;
  foodName: string;
  measure: FoodMeasure | null;
  measureId: number;
  quantity: number;
  unitLabel: string;
  hour: number | null;
  minute: number | null;
  second: number | null;
  group: number;
  order: number;
  translationId: number;
  shortVal?: number | null;
  flag1?: number;
  flag2?: number;
}

export interface DayEditFoodModalContext {
  date: CalendarDate;
  theme: ThemeMode;
  item: DayFoodItem;
  serving: DayServingRef;
  mealGroups: DayMealGroupOption[];
  calorieTargetKcal?: number | null;
  loadFoodDetail(foodId: number): Promise<FoodDetailBundle | null>;
  onSubmit(payload: DayEditFoodSubmitPayload): Promise<void>;
  onInspectNutrients(): void;
  onRequestDelete(): void;
}

export interface DayEditFoodModalPort {
  open(ctx: DayEditFoodModalContext): void;
  setTheme(theme: ThemeMode): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

export interface DayDeleteConfirmItem {
  foodName: string;
  amountLabel: string;
  caloriesLabel: string;
  groupLabel: string;
}

export interface DayDeleteConfirmModalContext {
  date: CalendarDate;
  theme: ThemeMode;
  heading?: string;
  confirmLabel?: string;
  deletingLabel?: string;
  items: readonly DayDeleteConfirmItem[];
  onConfirm(): Promise<void>;
}

export interface DayDeleteConfirmModalPort {
  open(ctx: DayDeleteConfirmModalContext): void;
  setTheme(theme: ThemeMode): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

function buildModalCss(): string {
  return `
    #${DAY_EDIT_FOOD_MODAL_ID},
    #${DAY_DELETE_CONFIRM_MODAL_ID} {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(15, 23, 42, 0.56);
      font-family: ${MODAL_SYSTEM_FONT_STACK};
      box-sizing: border-box;
      user-select: text;
    }

    #${DAY_EDIT_FOOD_MODAL_ID} {
      z-index: ${MODAL_Z_INDEX.crudDialog};
    }

    #${DAY_DELETE_CONFIRM_MODAL_ID} {
      z-index: ${MODAL_Z_INDEX.deleteConfirm};
    }

    #${DAY_EDIT_FOOD_MODAL_ID}[data-theme="light"],
    #${DAY_DELETE_CONFIRM_MODAL_ID}[data-theme="light"] {
      --ed-bg: #ffffff;
      --ed-bg-subtle: #f8fafc;
      --ed-bg-card: #f1f5f9;
      --ed-border: #cbd5e1;
      --ed-border-soft: #e2e8f0;
      --ed-text: #0f172a;
      --ed-text-muted: #475569;
      --ed-accent: #2563eb;
      --ed-accent-hover: #1d4ed8;
      --ed-green: #15803d;
      --ed-red: #dc2626;
      --ed-red-hover: #b91c1c;
      --ed-red-bg: #fef2f2;
      --ed-red-border: #fecaca;
    }

    #${DAY_EDIT_FOOD_MODAL_ID}[data-theme="dark"],
    #${DAY_DELETE_CONFIRM_MODAL_ID}[data-theme="dark"] {
      --ed-bg: #0f172a;
      --ed-bg-subtle: #1e293b;
      --ed-bg-card: #1e293b;
      --ed-border: #334155;
      --ed-border-soft: #1e293b;
      --ed-text: #f8fafc;
      --ed-text-muted: #94a3b8;
      --ed-accent: #3b82f6;
      --ed-accent-hover: #2563eb;
      --ed-green: #4ade80;
      --ed-red: #ef4444;
      --ed-red-hover: #dc2626;
      --ed-red-bg: #450a0a;
      --ed-red-border: #991b1b;
    }

    .sc-ed-dialog {
      width: min(560px, 96vw);
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      background: var(--ed-bg);
      color: var(--ed-text);
      border: 1px solid var(--ed-border);
      border-radius: 10px;
      box-shadow: 0 22px 60px rgba(0, 0, 0, 0.34);
      overflow: hidden;
    }

    .sc-ed-dialog.sc-ed-dialog-compact {
      width: min(460px, 94vw);
    }

    .sc-ed-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--ed-border-soft);
      background: var(--ed-bg-subtle);
    }

    .sc-ed-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--ed-text);
      line-height: 1.3;
    }

    .sc-ed-subtitle {
      font-size: 12px;
      color: var(--ed-text-muted);
      margin-top: 2px;
    }

    .sc-ed-close {
      background: transparent;
      border: 1px solid var(--ed-border);
      border-radius: 6px;
      color: var(--ed-text-muted);
      width: 28px;
      height: 28px;
      font-size: 16px;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }

    .sc-ed-close:hover {
      color: var(--ed-text);
      border-color: var(--ed-accent);
    }

    .sc-ed-body {
      padding: 16px 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sc-ed-food-banner {
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--ed-border-soft);
      background: var(--ed-bg-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .sc-ed-food-name {
      font-size: 14px;
      font-weight: 600;
      color: var(--ed-text);
      min-width: 0;
      flex: 1 1 200px;
    }

    .sc-ed-food-base {
      font-size: 11.5px;
      color: var(--ed-text-muted);
      margin-top: 2px;
    }

    .sc-ed-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .sc-ed-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }

    .sc-ed-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--ed-text-muted);
    }

    .sc-ed-input,
    .sc-ed-select {
      width: 100%;
      box-sizing: border-box;
      padding: 7px 10px;
      border: 1px solid var(--ed-border);
      border-radius: 6px;
      background: var(--ed-bg);
      color: var(--ed-text);
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }

    .sc-ed-input:focus,
    .sc-ed-select:focus {
      border-color: var(--ed-accent);
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.16);
    }

    .sc-ed-time-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    .sc-ed-preview {
      border: 1px solid var(--ed-border-soft);
      border-radius: 8px;
      background: var(--ed-bg-card);
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-ed-preview-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .sc-ed-preview-kcal {
      font-size: 18px;
      font-weight: 700;
      color: var(--ed-accent);
      font-variant-numeric: tabular-nums;
    }

    .sc-ed-preview-meta {
      font-size: 12px;
      color: var(--ed-text-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-ed-macro-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }

    .sc-ed-macro-cell {
      background: var(--ed-bg);
      border: 1px solid var(--ed-border-soft);
      border-radius: 6px;
      padding: 6px 8px;
    }

    .sc-ed-macro-label {
      font-size: 11px;
      color: var(--ed-text-muted);
    }

    .sc-ed-macro-val {
      font-size: 13px;
      font-weight: 600;
      color: var(--ed-text);
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }

    .sc-ed-error {
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--ed-red-border);
      background: var(--ed-red-bg);
      color: var(--ed-red);
      font-size: 12px;
      line-height: 1.4;
    }

    .sc-ed-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 18px;
      border-top: 1px solid var(--ed-border-soft);
      background: var(--ed-bg-subtle);
      flex-wrap: wrap;
    }

    .sc-ed-footer-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-ed-btn {
      padding: 7px 13px;
      border-radius: 6px;
      border: 1px solid var(--ed-border);
      background: var(--ed-bg);
      color: var(--ed-text);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }

    .sc-ed-btn:hover:not(:disabled) {
      border-color: var(--ed-accent);
    }

    .sc-ed-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .sc-ed-btn-primary {
      background: var(--ed-accent);
      border-color: var(--ed-accent);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-ed-btn-primary:hover:not(:disabled) {
      background: var(--ed-accent-hover);
      border-color: var(--ed-accent-hover);
    }

    .sc-ed-btn-danger {
      background: var(--ed-red);
      border-color: var(--ed-red);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-ed-btn-danger:hover:not(:disabled) {
      background: var(--ed-red-hover);
      border-color: var(--ed-red-hover);
    }

    .sc-ed-btn-danger-outline {
      background: transparent;
      border-color: var(--ed-red-border);
      color: var(--ed-red);
    }

    .sc-ed-btn-danger-outline:hover:not(:disabled) {
      background: var(--ed-red-bg);
      border-color: var(--ed-red);
    }

    .sc-ed-delete-list {
      margin: 0;
      padding: 0;
      list-style: none;
      max-height: 220px;
      overflow-y: auto;
      border: 1px solid var(--ed-border-soft);
      border-radius: 7px;
      background: var(--ed-bg-subtle);
    }

    .sc-ed-delete-item {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 11px;
      border-bottom: 1px solid var(--ed-border-soft);
      font-size: 12.5px;
    }

    .sc-ed-delete-item:last-child {
      border-bottom: none;
    }

    .sc-ed-delete-item-name {
      font-weight: 600;
      color: var(--ed-text);
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .sc-ed-delete-item-meta {
      color: var(--ed-text-muted);
      font-size: 11.5px;
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }

    .sc-ed-btn:focus-visible,
    .sc-ed-close:focus-visible {
      outline: 2px solid var(--ed-accent);
      outline-offset: 2px;
    }
  `;
}

function ensureModalStyles(): void {
  if (document.getElementById(DAY_EDIT_FOOD_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DAY_EDIT_FOOD_STYLE_ID;
  style.textContent = buildModalCss();
  document.head.appendChild(style);
}

function cleanupModalStylesIfUnused(): void {
  if (
    !document.getElementById(DAY_EDIT_FOOD_MODAL_ID) &&
    !document.getElementById(DAY_DELETE_CONFIRM_MODAL_ID)
  ) {
    document.getElementById(DAY_EDIT_FOOD_STYLE_ID)?.remove();
  }
}

/**
 * Formats a numeric serving quantity cleanly for an `<input type="number">`
 * without trailing floating-point noise (e.g. `1.5`, `151`, `0.25`).
 */
export function formatEditableQuantity(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '1';
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}

export class DayEditFoodModal implements DayEditFoodModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private ctx: DayEditFoodModalContext | null = null;
  private detail: FoodDetailBundle | null = null;
  private measures: FoodMeasure[] = [];
  private selectedMeasureId = 0;
  private quantityStr = '1';
  private selectedGroupIndex = 0;
  private timeStr = '';
  private loadingDetail = false;
  private submitting = false;
  private errorText: string | null = null;
  private loadSeq = 0;
  private previouslyFocusedEl: HTMLElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  public open(ctx: DayEditFoodModalContext): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    ensureModalStyles();
    this.ctx = ctx;
    this.detail = null;
    this.measures = [];
    this.selectedMeasureId = ctx.serving.measureId;
    this.selectedGroupIndex = ctx.serving.group;
    this.timeStr = ctx.serving.time || '';
    this.quantityStr =
      typeof ctx.item.weight === 'number' && Number.isFinite(ctx.item.weight) && ctx.item.weight > 0
        ? formatEditableQuantity(ctx.item.weight)
        : formatEditableQuantity(ctx.serving.quantity);
    this.loadingDetail = true;
    this.submitting = false;
    this.errorText = null;

    this.mountOverlay(ctx.theme);
    if (!this.overlayEl) return;
    this.render();

    const seq = ++this.loadSeq;
    void ctx
      .loadFoodDetail(ctx.serving.foodId)
      .then((bundle) => {
        if (seq !== this.loadSeq || !this.ctx || !this.isOpen()) return;
        this.detail = bundle;
        const rawMeasures = bundle?.measures ?? [];
        const visible = rawMeasures.filter((m) => !m.hidden || m.id === ctx.serving.measureId);
        this.measures = visible.length > 0 ? visible : rawMeasures;

        const activeMeasure =
          this.measures.find((m) => m.id === ctx.serving.measureId) ??
          this.measures.find((m) => m.id === bundle?.defaultMeasureId) ??
          this.measures[0] ??
          null;

        if (activeMeasure) {
          this.selectedMeasureId = activeMeasure.id;
          const computedQty = computeDisplayQuantityFromBaseGrams(
            activeMeasure,
            ctx.serving.quantity
          );
          if (computedQty > 0) {
            this.quantityStr = formatEditableQuantity(computedQty);
          }
        }
        this.loadingDetail = false;
        this.render();
        this.focusQuantityInput();
      })
      .catch((err) => {
        if (seq !== this.loadSeq || !this.isOpen()) return;
        this.loadingDetail = false;
        this.errorText =
          err instanceof Error
            ? `Could not load food measures: ${err.message}`
            : 'Could not load food measures.';
        this.render();
      });
  }

  public setTheme(theme: ThemeMode): void {
    if (this.ctx) {
      this.ctx = { ...this.ctx, theme };
    }
    if (this.overlayEl) {
      this.overlayEl.dataset.theme = theme;
    }
  }

  public close(restoreFocus = true): void {
    this.loadSeq += 1;
    this.ctx = null;
    this.detail = null;
    this.submitting = false;
    this.errorText = null;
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

  public isOpen(): boolean {
    return Boolean(this.ctx && this.overlayEl);
  }

  public dispose(): void {
    this.close(false);
    cleanupModalStylesIfUnused();
  }

  private mountOverlay(theme: ThemeMode): void {
    const div = document.createElement('div');
    div.id = DAY_EDIT_FOOD_MODAL_ID;
    div.dataset.theme = theme;
    div.setAttribute('role', 'dialog');
    div.setAttribute('aria-modal', 'true');
    div.setAttribute('aria-label', 'Edit Food Serving');
    div.addEventListener('click', (e) => {
      if (e.target === div && !this.submitting) {
        this.close();
      }
    });
    this.keydownHandler = (e: KeyboardEvent) => {
      if (!this.isOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!this.submitting) this.close();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);
    document.body.appendChild(div);
    this.overlayEl = div;
  }

  private getSelectedMeasure(): FoodMeasure | null {
    return (
      this.measures.find((m) => m.id === this.selectedMeasureId) ??
      this.measures[0] ??
      null
    );
  }

  private focusQuantityInput(): void {
    const input = this.overlayEl?.querySelector<HTMLInputElement>('#sc-ed-qty-input');
    if (input) {
      input.focus();
      input.select();
    }
  }

  private renderPreviewHtml(): string {
    if (!this.ctx) return '';
    const qty = Number.parseFloat(this.quantityStr);
    const measure = this.getSelectedMeasure();
    const preview = computeFoodServingPreview(
      this.detail?.nutrientProfile,
      measure,
      Number.isFinite(qty) && qty > 0 ? qty : 0,
      this.ctx.calorieTargetKcal
    );
    const targetBadge =
      preview.targetPercent !== null ? ` · ${preview.targetPercent}% of daily target` : '';
    const gramText =
      preview.grams > 0 ? `${formatCompactMetric(preview.grams)} g` : '0 g';

    return `
      <div class="sc-ed-preview-head">
        <div class="sc-ed-preview-kcal">${escapeHtml(formatCompactMetric(preview.calories))} kcal</div>
        <div class="sc-ed-preview-meta">${escapeHtml(gramText)}${escapeHtml(targetBadge)}</div>
      </div>
      <div class="sc-ed-macro-row">
        <div class="sc-ed-macro-cell">
          <div class="sc-ed-macro-label">Protein</div>
          <div class="sc-ed-macro-val">${escapeHtml(formatCompactMetric(preview.proteinG))} g</div>
        </div>
        <div class="sc-ed-macro-cell">
          <div class="sc-ed-macro-label">Net Carbs</div>
          <div class="sc-ed-macro-val">${escapeHtml(formatCompactMetric(preview.netCarbsG))} g</div>
        </div>
        <div class="sc-ed-macro-cell">
          <div class="sc-ed-macro-label">Fat</div>
          <div class="sc-ed-macro-val">${escapeHtml(formatCompactMetric(preview.fatG))} g</div>
        </div>
        <div class="sc-ed-macro-cell">
          <div class="sc-ed-macro-label">Sat. Fat</div>
          <div class="sc-ed-macro-val">${escapeHtml(formatCompactMetric(preview.satFatG))} g</div>
        </div>
      </div>
    `;
  }

  private updatePreviewOnly(): void {
    const previewEl = this.overlayEl?.querySelector<HTMLDivElement>('#sc-ed-preview');
    if (previewEl) {
      previewEl.innerHTML = this.renderPreviewHtml();
    }
  }

  private render(): void {
    if (!this.overlayEl || !this.ctx) return;
    const ctx = this.ctx;
    const displayName = ctx.item.name || this.detail?.name || 'Food Serving';
    const baseName =
      this.detail?.name &&
      this.detail.name.trim().toLowerCase() !== displayName.trim().toLowerCase()
        ? this.detail.name.trim()
        : '';

    const measureOptionsHtml =
      this.measures.length > 0
        ? this.measures
            .map(
              (m) =>
                `<option value="${m.id}" ${m.id === this.selectedMeasureId ? 'selected' : ''}>${escapeHtml(
                  formatMeasureOptionLabel(m)
                )}</option>`
            )
            .join('')
        : `<option value="${this.selectedMeasureId}" selected>${escapeHtml(
            ctx.item.weightType || (this.loadingDetail ? 'Loading units…' : 'g')
          )}</option>`;

    const groupOptions = ctx.mealGroups.some((g) => g.index === this.selectedGroupIndex)
      ? ctx.mealGroups
      : [
          ...ctx.mealGroups,
          {
            index: this.selectedGroupIndex,
            label: ctx.item.meal || `Group ${this.selectedGroupIndex}`,
            nextOrder: ctx.serving.order,
          },
        ];

    const groupOptionsHtml = groupOptions
      .map(
        (g) =>
          `<option value="${g.index}" ${g.index === this.selectedGroupIndex ? 'selected' : ''}>${escapeHtml(
            g.label
          )}</option>`
      )
      .join('');

    this.overlayEl.innerHTML = `
      <div class="sc-ed-dialog">
        <div class="sc-ed-header">
          <div>
            <div class="sc-ed-title">Edit Food Serving</div>
            <div class="sc-ed-subtitle">${escapeHtml(formatFullDisplayDate(ctx.date))}</div>
          </div>
          <button type="button" class="sc-ed-close" id="sc-ed-close-btn" aria-label="Close" ${this.submitting ? 'disabled' : ''}>×</button>
        </div>

        <form id="sc-ed-form" style="display: flex; flex-direction: column; min-height: 0;">
          <div class="sc-ed-body">
            <div class="sc-ed-food-banner">
              <div class="sc-ed-food-name">
                ${escapeHtml(displayName)}
                ${baseName ? `<div class="sc-ed-food-base">Base entry: ${escapeHtml(baseName)}</div>` : ''}
              </div>
              <button type="button" class="sc-ed-btn" id="sc-ed-inspect-btn" ${this.submitting ? 'disabled' : ''}>
                Inspect All Nutrients
              </button>
            </div>

            <div class="sc-ed-grid">
              <label class="sc-ed-field">
                <span class="sc-ed-label">Amount</span>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  id="sc-ed-qty-input"
                  class="sc-ed-input"
                  value="${escapeHtml(this.quantityStr)}"
                  ${this.submitting ? 'disabled' : ''}
                  required
                />
              </label>

              <label class="sc-ed-field">
                <span class="sc-ed-label">Unit</span>
                <select id="sc-ed-unit-select" class="sc-ed-select" ${this.loadingDetail || this.submitting ? 'disabled' : ''}>
                  ${measureOptionsHtml}
                </select>
              </label>

              <label class="sc-ed-field">
                <span class="sc-ed-label">Meal Group</span>
                <select id="sc-ed-group-select" class="sc-ed-select" ${this.submitting ? 'disabled' : ''}>
                  ${groupOptionsHtml}
                </select>
              </label>

              <div class="sc-ed-field">
                <label class="sc-ed-label" for="sc-ed-time-input">Time (optional)</label>
                <div class="sc-ed-time-row">
                  <input
                    type="time"
                    id="sc-ed-time-input"
                    class="sc-ed-input"
                    value="${escapeHtml(this.timeStr)}"
                    ${this.submitting ? 'disabled' : ''}
                  />
                  <button type="button" class="sc-ed-btn" id="sc-ed-clear-time-btn" title="Clear timestamp"${this.timeStr ? '' : ' hidden'}${this.submitting ? ' disabled' : ''}>Clear</button>
                </div>
              </div>
            </div>

            <div class="sc-ed-preview" id="sc-ed-preview">
              ${
                this.loadingDetail
                  ? '<div class="sc-ed-preview-meta">Loading serving units and nutrition profile…</div>'
                  : this.renderPreviewHtml()
              }
            </div>

            ${this.errorText ? `<div class="sc-ed-error" role="alert">${escapeHtml(this.errorText)}</div>` : ''}
          </div>

          <div class="sc-ed-footer">
            <div class="sc-ed-footer-group">
              <button type="button" class="sc-ed-btn sc-ed-btn-danger-outline" id="sc-ed-delete-btn" ${this.submitting ? 'disabled' : ''}>
                Delete Serving…
              </button>
            </div>
            <div class="sc-ed-footer-group">
              <button type="button" class="sc-ed-btn" id="sc-ed-cancel-btn" ${this.submitting ? 'disabled' : ''}>
                Cancel
              </button>
              <button type="submit" class="sc-ed-btn sc-ed-btn-primary" id="sc-ed-save-btn" ${this.loadingDetail || this.submitting ? 'disabled' : ''}>
                ${this.submitting ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    const root = this.overlayEl;
    if (!root || !this.ctx) return;
    const ctx = this.ctx;

    root.querySelector('#sc-ed-close-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-ed-cancel-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-ed-inspect-btn')?.addEventListener('click', () => {
      if (this.submitting) return;
      const onInspect = ctx.onInspectNutrients;
      this.close(false);
      onInspect();
    });
    root.querySelector('#sc-ed-delete-btn')?.addEventListener('click', () => {
      if (this.submitting) return;
      const onDelete = ctx.onRequestDelete;
      this.close(false);
      onDelete();
    });

    const qtyInput = root.querySelector<HTMLInputElement>('#sc-ed-qty-input');
    qtyInput?.addEventListener('input', () => {
      this.quantityStr = qtyInput.value;
      this.updatePreviewOnly();
    });

    const unitSelect = root.querySelector<HTMLSelectElement>('#sc-ed-unit-select');
    unitSelect?.addEventListener('change', () => {
      const nextId = Number.parseInt(unitSelect.value, 10);
      if (Number.isInteger(nextId) && nextId > 0) {
        this.selectedMeasureId = nextId;
        this.updatePreviewOnly();
      }
    });

    const groupSelect = root.querySelector<HTMLSelectElement>('#sc-ed-group-select');
    groupSelect?.addEventListener('change', () => {
      const nextGroup = Number.parseInt(groupSelect.value, 10);
      if (Number.isInteger(nextGroup) && nextGroup >= 0) {
        this.selectedGroupIndex = nextGroup;
      }
    });

    const timeInput = root.querySelector<HTMLInputElement>('#sc-ed-time-input');
    const clearTimeBtn = root.querySelector<HTMLButtonElement>('#sc-ed-clear-time-btn');
    timeInput?.addEventListener('input', () => {
      this.timeStr = timeInput.value;
      if (clearTimeBtn) {
        clearTimeBtn.hidden = this.timeStr.length === 0;
      }
    });

    clearTimeBtn?.addEventListener('click', () => {
      this.timeStr = '';
      if (timeInput) {
        timeInput.value = '';
        timeInput.focus();
      }
      clearTimeBtn.hidden = true;
    });

    const form = root.querySelector<HTMLFormElement>('#sc-ed-form');
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.handleSubmit();
    });
  }

  private async handleSubmit(): Promise<void> {
    if (!this.ctx || this.submitting || this.loadingDetail) return;
    const ctx = this.ctx;

    const quantity = Number.parseFloat(this.quantityStr);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      this.errorText = 'Please enter a positive serving amount.';
      this.render();
      return;
    }

    const measure = this.getSelectedMeasure();
    const measureId = measure?.id ?? this.selectedMeasureId;
    if (!Number.isInteger(measureId) || measureId <= 0) {
      this.errorText = 'Please select a valid serving unit.';
      this.render();
      return;
    }

    let hour: number | null = null;
    let minute: number | null = null;
    let second: number | null = null;
    if (this.timeStr.trim()) {
      const parsed = parseTimeInputToHms(this.timeStr);
      hour = parsed.hour;
      minute = parsed.minute;
      second = ctx.serving.time === this.timeStr.trim() ? (ctx.serving.seconds ?? 0) : 0;
    }

    // Preserve item's order when staying in the same group; append to end when moving groups
    const movedGroup = this.selectedGroupIndex !== ctx.serving.group;
    const targetGroupMeta = ctx.mealGroups.find((g) => g.index === this.selectedGroupIndex);
    const nextOrder = movedGroup ? (targetGroupMeta?.nextOrder ?? 1) : ctx.serving.order;

    this.submitting = true;
    this.errorText = null;
    this.render();

    try {
      await ctx.onSubmit({
        servingId: ctx.serving.servingId,
        foodId: ctx.serving.foodId,
        foodName: ctx.item.name || this.detail?.name || 'Food',
        measure,
        measureId,
        quantity,
        unitLabel: measure?.name || ctx.item.weightType || 'g',
        hour,
        minute,
        second,
        group: this.selectedGroupIndex,
        order: nextOrder,
        translationId: ctx.serving.translationId ?? 0,
        shortVal: ctx.serving.shortVal,
        flag1: ctx.serving.flag1,
        flag2: ctx.serving.flag2,
      });
      if (this.ctx !== ctx || !this.overlayEl) return;
      this.close();
    } catch (err) {
      if (this.ctx !== ctx || !this.overlayEl) return;
      this.submitting = false;
      this.errorText =
        err instanceof Error ? err.message : 'Could not update serving in Cronometer.';
      this.render();
    }
  }
}

export class DayDeleteConfirmModal implements DayDeleteConfirmModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private ctx: DayDeleteConfirmModalContext | null = null;
  private deleting = false;
  private errorText: string | null = null;
  private previouslyFocusedEl: HTMLElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  public open(ctx: DayDeleteConfirmModalContext): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    ensureModalStyles();
    this.ctx = ctx;
    this.deleting = false;
    this.errorText = null;
    this.mountOverlay(ctx.theme);
    if (!this.overlayEl) return;
    this.render();
    this.overlayEl.querySelector<HTMLButtonElement>('#sc-del-confirm-btn')?.focus();
  }

  public setTheme(theme: ThemeMode): void {
    if (this.ctx) {
      this.ctx = { ...this.ctx, theme };
    }
    if (this.overlayEl) {
      this.overlayEl.dataset.theme = theme;
    }
  }

  public close(restoreFocus = true): void {
    this.ctx = null;
    this.deleting = false;
    this.errorText = null;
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

  public isOpen(): boolean {
    return Boolean(this.ctx && this.overlayEl);
  }

  public dispose(): void {
    this.close(false);
    cleanupModalStylesIfUnused();
  }

  private mountOverlay(theme: ThemeMode): void {
    const div = document.createElement('div');
    div.id = DAY_DELETE_CONFIRM_MODAL_ID;
    div.dataset.theme = theme;
    div.setAttribute('role', 'dialog');
    div.setAttribute('aria-modal', 'true');
    div.setAttribute('aria-label', 'Confirm Delete Food Serving');
    div.addEventListener('click', (e) => {
      if (e.target === div && !this.deleting) {
        this.close();
      }
    });
    this.keydownHandler = (e: KeyboardEvent) => {
      if (!this.isOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!this.deleting) this.close();
      } else if (e.key === 'Enter' && !this.deleting) {
        const active = document.activeElement as HTMLElement | null;
        if (active?.id === 'sc-del-cancel-btn' || active?.id === 'sc-del-close-btn') return;
        e.preventDefault();
        e.stopPropagation();
        void this.handleConfirm();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);
    document.body.appendChild(div);
    this.overlayEl = div;
  }

  private render(): void {
    if (!this.overlayEl || !this.ctx) return;
    const ctx = this.ctx;
    const count = ctx.items.length;
    const heading =
      ctx.heading ||
      (count === 1 ? 'Delete Food Serving?' : `Delete ${count} Food Servings?`);
    const subtext =
      count === 1
        ? `This will permanently remove this entry from ${formatFullDisplayDate(ctx.date)} in Cronometer.`
        : `This will permanently remove these ${count} entries from ${formatFullDisplayDate(ctx.date)} in Cronometer.`;

    const itemsHtml = ctx.items
      .map((item) => {
        const meta = [item.amountLabel, item.caloriesLabel, item.groupLabel]
          .filter(Boolean)
          .join(' · ');
        return `
          <li class="sc-ed-delete-item">
            <span class="sc-ed-delete-item-name" title="${escapeHtml(item.foodName)}">${escapeHtml(item.foodName)}</span>
            <span class="sc-ed-delete-item-meta">${escapeHtml(meta)}</span>
          </li>
        `;
      })
      .join('');

    this.overlayEl.innerHTML = `
      <div class="sc-ed-dialog sc-ed-dialog-compact">
        <div class="sc-ed-header">
          <div>
            <div class="sc-ed-title">${escapeHtml(heading)}</div>
            <div class="sc-ed-subtitle">${escapeHtml(subtext)}</div>
          </div>
          <button type="button" class="sc-ed-close" id="sc-del-close-btn" aria-label="Close" ${this.deleting ? 'disabled' : ''}>×</button>
        </div>

        <div class="sc-ed-body">
          <ul class="sc-ed-delete-list">${itemsHtml}</ul>
          ${this.errorText ? `<div class="sc-ed-error" role="alert">${escapeHtml(this.errorText)}</div>` : ''}
        </div>

        <div class="sc-ed-footer">
          <span class="sc-ed-preview-meta">Press Enter to confirm or Esc to cancel</span>
          <div class="sc-ed-footer-group">
            <button type="button" class="sc-ed-btn" id="sc-del-cancel-btn" ${this.deleting ? 'disabled' : ''}>
              Cancel
            </button>
            <button type="button" class="sc-ed-btn sc-ed-btn-danger" id="sc-del-confirm-btn" ${this.deleting ? 'disabled' : ''}>
              ${
                this.deleting
                  ? escapeHtml(ctx.deletingLabel || 'Deleting…')
                  : escapeHtml(ctx.confirmLabel || (count === 1 ? 'Delete' : `Delete ${count} Items`))
              }
            </button>
          </div>
        </div>
      </div>
    `;

    this.overlayEl.querySelector('#sc-del-close-btn')?.addEventListener('click', () => {
      if (!this.deleting) this.close();
    });
    this.overlayEl.querySelector('#sc-del-cancel-btn')?.addEventListener('click', () => {
      if (!this.deleting) this.close();
    });
    this.overlayEl.querySelector('#sc-del-confirm-btn')?.addEventListener('click', () => {
      void this.handleConfirm();
    });
  }

  private async handleConfirm(): Promise<void> {
    if (!this.ctx || this.deleting) return;
    const ctx = this.ctx;
    this.deleting = true;
    this.errorText = null;
    this.render();
    try {
      await ctx.onConfirm();
      if (this.ctx !== ctx || !this.overlayEl) return;
      this.close();
    } catch (err) {
      if (this.ctx !== ctx || !this.overlayEl) return;
      this.deleting = false;
      this.errorText =
        err instanceof Error ? err.message : 'Could not delete serving from Cronometer.';
      this.render();
    }
  }
}
