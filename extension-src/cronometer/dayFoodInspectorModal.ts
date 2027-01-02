// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP single-row Food Nutrition Inspector modal showing complete macro
 * ratios and all configured or all 87 catalog nutrients for one diary food entry
 * using Cronometer's cached `/api/v3/food/{id}` profile and Day View RDA targets.
 * Docs:
 * - ARIA dialog role: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles/dialog_role
 * - Clipboard API: https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText
 * - KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate, formatShortDisplayDate } from './calendarPanel.ts';
import { computeMacrosFromServings } from './daySelection.ts';
import { DayFoodItem } from './daySyncController.ts';
import { formatCompactMetric } from './dayView.ts';
import {
  capturePreviouslyFocusedElement,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  restoreFocusSafely,
} from './modalShared.ts';
import { NUTRIENT_CATALOG } from './nutrientCatalog.ts';
import {
  computeDayNutrientSummary,
  ComputedNutrientGroupCard,
  DayServingRef,
  formatNutrientPercent,
  formatNutrientQuantity,
} from './nutrientEngine.ts';
import { sanitizeTsvCell } from './nutrientSpreadsheetExporter.ts';
import { DayViewNutrientPreferences, NutrientGroupId, ThemeMode } from './types.ts';

export const DAY_FOOD_INSPECTOR_MODAL_ID = 'cronometer-sc-day-food-inspector-modal';
const DAY_FOOD_INSPECTOR_STYLE_ID = 'cronometer-sc-day-food-inspector-style';

export type FoodInspectorScopeMode = 'configured' | 'all';

export interface DayFoodInspectorContext {
  date: CalendarDate;
  theme: ThemeMode;
  item: DayFoodItem;
  serving: DayServingRef | null;
  profile: CachedFoodNutrientProfile | null;
  loading?: boolean;
  errorMessage?: string | null;
  nutrientPrefs: DayViewNutrientPreferences;
  groupOrder: readonly NutrientGroupId[];
  calorieTargetKcal?: number | null;
  onCopyTsv?(tsv: string, foodName: string): void;
  onOpenNutrientPreferences?(): void;
}

export interface DayFoodInspectorPort {
  open(ctx: DayFoodInspectorContext): void;
  update(
    patch: Partial<Pick<DayFoodInspectorContext, 'serving' | 'profile' | 'loading' | 'errorMessage'>>
  ): void;
  setTheme(theme: ThemeMode): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

/**
 * Returns a copy of `basePrefs` with every nutrient in the 87-item catalog enabled,
 * preserving each nutrient's configured display unit, RDA, and maximum thresholds.
 */
export function buildAllNutrientsEnabledPrefs(
  basePrefs: DayViewNutrientPreferences
): DayViewNutrientPreferences {
  const allEnabled: DayViewNutrientPreferences = {};
  for (const entry of NUTRIENT_CATALOG) {
    const existing = basePrefs[entry.key];
    allEnabled[entry.key] = {
      enabled: true,
      unit: existing?.unit ?? entry.defaultUnit,
      rda: existing ? existing.rda : entry.defaultRda,
      max: existing ? existing.max : entry.defaultMax,
    };
  }
  return allEnabled;
}

/** Formats the currently displayed single-food nutrient groups as clean TSV for spreadsheets. */
export function buildFoodInspectorTsv(params: {
  foodName: string;
  amountText: string;
  caloriesText: string;
  groups: readonly ComputedNutrientGroupCard[];
}): string {
  const lines: string[] = [
    `Food\t${sanitizeTsvCell(params.foodName)}`,
    `Serving\t${sanitizeTsvCell(params.amountText)}`,
    `Calories\t${sanitizeTsvCell(params.caloriesText)}`,
    '',
    'Group\tNutrient\tAmount\tUnit\t% Daily Target',
  ];

  for (const group of params.groups) {
    for (const row of group.rows) {
      lines.push(
        [
          sanitizeTsvCell(group.label),
          sanitizeTsvCell(row.name),
          formatNutrientQuantity(row.amount),
          sanitizeTsvCell(row.unit),
          row.percentRda !== null ? formatNutrientPercent(row.percentRda) : '',
        ].join('\t')
      );
    }
  }

  return lines.join('\n');
}

function buildDayFoodInspectorCss(): string {
  return `
    #${DAY_FOOD_INSPECTOR_MODAL_ID} {
      --dfi-surface: #ffffff;
      --dfi-panel: #f8fafc;
      --dfi-hover: #f1f5f9;
      --dfi-border: #cbd5e1;
      --dfi-border-soft: #e2e8f0;
      --dfi-text: #0f172a;
      --dfi-muted: #475569;
      --dfi-blue: #2563eb;
      --dfi-blue-tint: #eff6ff;
      --dfi-blue-border: #bfdbfe;
      --dfi-green: #16a34a;
      --dfi-green-tint: #f0fdf4;
      --dfi-green-border: #86efac;
      --dfi-red: #dc2626;
      --dfi-red-tint: #fef2f2;
      --dfi-red-border: #fecaca;
      --dfi-track: #e2e8f0;
      position: fixed;
      inset: 0;
      z-index: ${MODAL_Z_INDEX.foodInspector};
      background-color: rgba(15, 23, 42, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
      box-sizing: border-box;
      font-family: ${MODAL_SYSTEM_FONT_STACK};
      color: var(--dfi-text);
      user-select: text;
    }

    #${DAY_FOOD_INSPECTOR_MODAL_ID}[data-theme="dark"] {
      --dfi-surface: #0f172a;
      --dfi-panel: #0b1120;
      --dfi-hover: #1e293b;
      --dfi-border: #334155;
      --dfi-border-soft: #1e293b;
      --dfi-text: #f1f5f9;
      --dfi-muted: #94a3b8;
      --dfi-blue: #60a5fa;
      --dfi-blue-tint: #172554;
      --dfi-blue-border: #1d4ed8;
      --dfi-green: #4ade80;
      --dfi-green-tint: #052e16;
      --dfi-green-border: #166534;
      --dfi-red: #f87171;
      --dfi-red-tint: #450a0a;
      --dfi-red-border: #991b1b;
      --dfi-track: #1e293b;
      background-color: rgba(2, 6, 23, 0.74);
    }

    .sc-dfi-dialog {
      width: min(920px, 95vw);
      max-height: min(760px, 91vh);
      background-color: var(--dfi-surface);
      border: 1px solid var(--dfi-border);
      border-radius: 10px;
      box-shadow: 0 22px 48px rgba(0, 0, 0, 0.36);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-sizing: border-box;
    }

    .sc-dfi-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      background-color: var(--dfi-panel);
      border-bottom: 1px solid var(--dfi-border);
      flex-shrink: 0;
    }

    .sc-dfi-title {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
      color: var(--dfi-text);
      line-height: 1.3;
    }

    .sc-dfi-meta {
      margin-top: 4px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--dfi-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-dfi-chip {
      display: inline-flex;
      align-items: center;
      padding: 1px 7px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--dfi-blue-tint);
      border: 1px solid var(--dfi-blue-border);
      color: var(--dfi-blue);
    }

    .sc-dfi-chip.is-green {
      background-color: var(--dfi-green-tint);
      border-color: var(--dfi-green-border);
      color: var(--dfi-green);
    }

    .sc-dfi-chip.is-red {
      background-color: var(--dfi-red-tint);
      border-color: var(--dfi-red-border);
      color: var(--dfi-red);
    }

    .sc-dfi-close {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 6px;
      color: var(--dfi-muted);
      font-size: 19px;
      line-height: 1;
      width: 28px;
      height: 28px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sc-dfi-close:hover {
      background-color: var(--dfi-hover);
      color: var(--dfi-text);
    }

    .sc-dfi-macro-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
      gap: 8px;
      padding: 11px 18px;
      border-bottom: 1px solid var(--dfi-border-soft);
      background-color: var(--dfi-surface);
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }

    .sc-dfi-macro-card {
      background-color: var(--dfi-panel);
      border: 1px solid var(--dfi-border-soft);
      border-radius: 6px;
      padding: 7px 10px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .sc-dfi-macro-label {
      font-size: 11px;
      color: var(--dfi-muted);
    }

    .sc-dfi-macro-val {
      font-size: 14px;
      font-weight: 600;
      color: var(--dfi-text);
    }

    .sc-dfi-macro-val.is-green {
      color: var(--dfi-green);
    }

    .sc-dfi-macro-val.is-blue {
      color: var(--dfi-blue);
    }

    .sc-dfi-macro-val.is-red {
      color: var(--dfi-red);
    }

    .sc-dfi-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 18px;
      background-color: var(--dfi-panel);
      border-bottom: 1px solid var(--dfi-border-soft);
      flex-shrink: 0;
    }

    .sc-dfi-toolbar-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dfi-seg {
      display: inline-flex;
      border: 1px solid var(--dfi-border);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--dfi-surface);
    }

    .sc-dfi-seg-btn {
      background: transparent;
      border: none;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 500;
      color: var(--dfi-muted);
      cursor: pointer;
      font-family: inherit;
    }

    .sc-dfi-seg-btn.is-active {
      background-color: var(--dfi-blue);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-dfi-check {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      color: var(--dfi-text);
      cursor: pointer;
    }

    .sc-dfi-filter {
      background-color: var(--dfi-surface);
      color: var(--dfi-text);
      border: 1px solid var(--dfi-border);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      width: 185px;
      outline: none;
      font-family: inherit;
    }

    .sc-dfi-filter:focus,
    .sc-dfi-filter:focus-visible {
      border-color: var(--dfi-blue);
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.22);
    }

    .sc-dfi-btn {
      background-color: var(--dfi-surface);
      color: var(--dfi-text);
      border: 1px solid var(--dfi-border);
      border-radius: 6px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      font-family: inherit;
    }

    .sc-dfi-btn:hover:not(:disabled) {
      background-color: var(--dfi-hover);
    }

    .sc-dfi-btn:focus-visible,
    .sc-dfi-seg-btn:focus-visible,
    .sc-dfi-close:focus-visible {
      outline: 2px solid var(--dfi-blue);
      outline-offset: 1px;
    }

    .sc-dfi-body {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 14px 18px 20px;
      box-sizing: border-box;
    }

    .sc-dfi-groups {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
      gap: 12px;
      align-items: start;
    }

    .sc-dfi-group-card {
      border: 1px solid var(--dfi-border);
      border-radius: 8px;
      background-color: var(--dfi-surface);
      overflow: hidden;
    }

    .sc-dfi-group-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 7px 11px;
      background-color: var(--dfi-panel);
      border-bottom: 1px solid var(--dfi-border-soft);
      font-size: 12.5px;
      font-weight: 600;
      color: var(--dfi-text);
    }

    .sc-dfi-group-count {
      font-size: 11px;
      font-weight: 500;
      color: var(--dfi-muted);
    }

    .sc-dfi-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }

    .sc-dfi-table tr {
      border-bottom: 1px solid var(--dfi-border-soft);
    }

    .sc-dfi-table tr:last-child {
      border-bottom: none;
    }

    .sc-dfi-table td {
      padding: 5px 10px;
      vertical-align: middle;
    }

    .sc-dfi-col-name {
      color: var(--dfi-text);
    }

    .sc-dfi-col-amt {
      text-align: right;
      white-space: nowrap;
      color: var(--dfi-text);
      font-weight: 500;
    }

    .sc-dfi-col-bar {
      width: 82px;
    }

    .sc-dfi-track {
      width: 100%;
      height: 7px;
      border-radius: 999px;
      background-color: var(--dfi-track);
      overflow: hidden;
    }

    .sc-dfi-fill {
      height: 100%;
      border-radius: 999px;
      background-color: var(--dfi-blue);
    }

    .sc-dfi-fill.is-met {
      background-color: var(--dfi-green);
    }

    .sc-dfi-fill.is-over {
      background-color: var(--dfi-red);
    }

    .sc-dfi-col-pct {
      text-align: right;
      white-space: nowrap;
      width: 46px;
      color: var(--dfi-muted);
      font-weight: 600;
      font-size: 11.5px;
    }

    .sc-dfi-col-pct.is-met {
      color: var(--dfi-green);
    }

    .sc-dfi-col-pct.is-over {
      color: var(--dfi-red);
    }

    .sc-dfi-empty {
      padding: 32px 16px;
      text-align: center;
      font-size: 13px;
      color: var(--dfi-muted);
      line-height: 1.5;
    }
  `;
}

/**
 * OOP controller for the Day View single-food Nutrient Inspector modal.
 * Supports switching between Configured and All 87 nutrients, hiding zero values,
 * text filtering, TSV export, and explicit `dispose()` cleanup.
 */
export class DayFoodInspectorModal implements DayFoodInspectorPort {
  private overlayEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private ctx: DayFoodInspectorContext | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private returnFocusEl: HTMLElement | null = null;

  private scopeMode: FoodInspectorScopeMode = 'configured';
  private hideZeros = false;
  private filterQuery = '';

  public open(ctx: DayFoodInspectorContext): void {
    const prevFocus = this.isOpen() ? this.returnFocusEl : capturePreviouslyFocusedElement();
    this.close(false);
    this.returnFocusEl = prevFocus;
    this.ctx = { ...ctx };
    this.scopeMode = 'configured';
    this.hideZeros = false;
    this.filterQuery = '';
    this.ensureStyles();

    const overlay = document.createElement('div');
    overlay.id = DAY_FOOD_INSPECTOR_MODAL_ID;
    overlay.dataset.theme = ctx.theme;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'cronometer-sc-dfi-title');

    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) {
        this.close();
      }
    });

    this.keydownHandler = (ev: KeyboardEvent): void => {
      if (!this.overlayEl) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);

    document.body.appendChild(overlay);
    this.overlayEl = overlay;
    this.renderDialog();
  }

  public update(
    patch: Partial<Pick<DayFoodInspectorContext, 'serving' | 'profile' | 'loading' | 'errorMessage'>>
  ): void {
    if (!this.ctx || !this.overlayEl) return;
    this.ctx = { ...this.ctx, ...patch };
    this.renderDialog();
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
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    this.overlayEl?.remove();
    this.overlayEl = null;
    this.ctx = null;
    const focusTarget = this.returnFocusEl;
    this.returnFocusEl = null;
    if (restoreFocus) {
      restoreFocusSafely(focusTarget);
    }
  }

  public dispose(): void {
    this.close();
    this.styleEl?.remove();
    this.styleEl = null;
  }

  private ensureStyles(): void {
    if (this.styleEl && document.head.contains(this.styleEl)) return;
    const existing = document.getElementById(DAY_FOOD_INSPECTOR_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = DAY_FOOD_INSPECTOR_STYLE_ID;
    style.textContent = buildDayFoodInspectorCss();
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private computeVisibleGroups(): ComputedNutrientGroupCard[] {
    if (!this.ctx || !this.ctx.serving || !this.ctx.profile) return [];
    const activePrefs =
      this.scopeMode === 'all'
        ? buildAllNutrientsEnabledPrefs(this.ctx.nutrientPrefs)
        : this.ctx.nutrientPrefs;
    const singleMap = new Map<number, CachedFoodNutrientProfile>([
      [this.ctx.profile.foodId, this.ctx.profile],
    ]);
    const summary = computeDayNutrientSummary(
      [this.ctx.serving],
      singleMap,
      activePrefs,
      this.ctx.groupOrder
    );

    const needle = this.filterQuery.trim().toLowerCase();
    const filtered: ComputedNutrientGroupCard[] = [];
    for (const group of summary.groups) {
      const rows = group.rows.filter((row) => {
        if (this.hideZeros && row.amount <= 0) return false;
        if (needle && !row.name.toLowerCase().includes(needle) && !group.label.toLowerCase().includes(needle)) {
          return false;
        }
        return true;
      });
      if (rows.length > 0) {
        filtered.push({
          ...group,
          rows,
        });
      }
    }
    return filtered;
  }

  private formatAmountText(): string {
    if (!this.ctx) return '';
    const { item, serving } = this.ctx;
    if (item.weight !== null) {
      return `${formatCompactMetric(item.weight)} ${item.weightType || ''}`.trim();
    }
    if (serving) {
      return `${formatCompactMetric(serving.quantity)} g`;
    }
    return '—';
  }

  private formatCaloriesText(): string {
    if (!this.ctx) return '—';
    const { item, serving, profile } = this.ctx;
    if (item.calories !== null) {
      return `${formatCompactMetric(item.calories)} ${item.calorieType || 'kcal'}`.trim();
    }
    if (serving && profile && Number.isFinite(profile.nutrients[208])) {
      const kcal = (profile.nutrients[208] * serving.quantity) / 100;
      return `${formatCompactMetric(kcal)} kcal`;
    }
    return '—';
  }

  private renderDialog(): void {
    if (!this.overlayEl || !this.ctx) return;
    const { date, item, serving, profile, loading, errorMessage, calorieTargetKcal } = this.ctx;

    const amountText = this.formatAmountText();
    const caloriesText = this.formatCaloriesText();
    const caloriesNumeric =
      item.calories !== null
        ? item.calories
        : serving && profile && Number.isFinite(profile.nutrients[208])
          ? (profile.nutrients[208] * serving.quantity) / 100
          : null;
    const targetPct =
      caloriesNumeric !== null &&
      typeof calorieTargetKcal === 'number' &&
      Number.isFinite(calorieTargetKcal) &&
      calorieTargetKcal > 0
        ? Math.round((caloriesNumeric / calorieTargetKcal) * 100)
        : null;

    const metaParts: string[] = [formatShortDisplayDate(date)];
    if (item.meal) metaParts.push(item.meal);
    if (item.time) metaParts.push(item.time);
    if (amountText) metaParts.push(amountText);
    if (serving && item.weightType.toLowerCase() !== 'g') {
      metaParts.push(`${formatCompactMetric(serving.quantity)} g base`);
    }

    const targetChipHtml =
      targetPct !== null
        ? `<span class="sc-dfi-chip${targetPct > 100 ? ' is-red' : targetPct >= 25 ? ' is-green' : ''}">${targetPct}% of daily target</span>`
        : '';

    const macroStripHtml = this.buildMacroStripHtml(caloriesText);

    this.overlayEl.innerHTML = `
      <div class="sc-dfi-dialog">
        <div class="sc-dfi-header">
          <div>
            <h3 id="cronometer-sc-dfi-title" class="sc-dfi-title">${escapeHtml(item.name)}</h3>
            <div class="sc-dfi-meta">
              <span>${escapeHtml(metaParts.join(' · '))}</span>
              ${targetChipHtml}
            </div>
          </div>
          <button type="button" class="sc-dfi-close" data-dfi-close aria-label="Close Inspector">×</button>
        </div>

        ${macroStripHtml}

        <div class="sc-dfi-toolbar">
          <div class="sc-dfi-toolbar-group">
            <div class="sc-dfi-seg" role="group" aria-label="Nutrient scope">
              <button type="button" class="sc-dfi-seg-btn${this.scopeMode === 'configured' ? ' is-active' : ''}" data-dfi-scope="configured" aria-pressed="${this.scopeMode === 'configured' ? 'true' : 'false'}">Configured</button>
              <button type="button" class="sc-dfi-seg-btn${this.scopeMode === 'all' ? ' is-active' : ''}" data-dfi-scope="all" aria-pressed="${this.scopeMode === 'all' ? 'true' : 'false'}">All 87 nutrients</button>
            </div>
            <label class="sc-dfi-check">
              <input type="checkbox" data-dfi-hide-zeros ${this.hideZeros ? 'checked' : ''} />
              <span>Hide zeros</span>
            </label>
          </div>
          <div class="sc-dfi-toolbar-group">
            <input
              type="text"
              class="sc-dfi-filter"
              data-dfi-filter
              placeholder="Filter nutrients…"
              aria-label="Filter nutrients"
              value="${escapeHtml(this.filterQuery)}"
            />
            <button type="button" class="sc-dfi-btn" data-dfi-copy ${!serving || !profile || loading ? 'disabled' : ''}>Copy TSV</button>
            <button type="button" class="sc-dfi-btn" data-dfi-prefs>Nutrient Settings</button>
          </div>
        </div>

        <div class="sc-dfi-body" data-dfi-body>
          ${this.buildBodyHtml(Boolean(loading), errorMessage ?? null)}
        </div>
      </div>
    `;

    this.overlayEl.querySelector('[data-dfi-close]')?.addEventListener('click', () => this.close());
    for (const btn of Array.from(
      this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-dfi-scope]')
    )) {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.dfiScope as FoodInspectorScopeMode | undefined;
        if (!nextMode || nextMode === this.scopeMode) return;
        this.scopeMode = nextMode;
        this.renderBodyAndToolbarState();
      });
    }

    const hideZerosEl = this.overlayEl.querySelector<HTMLInputElement>('[data-dfi-hide-zeros]');
    hideZerosEl?.addEventListener('change', () => {
      this.hideZeros = hideZerosEl.checked;
      this.renderBodyOnly();
    });

    const filterEl = this.overlayEl.querySelector<HTMLInputElement>('[data-dfi-filter]');
    filterEl?.addEventListener('input', () => {
      this.filterQuery = filterEl.value;
      this.renderBodyOnly();
    });

    this.overlayEl.querySelector('[data-dfi-copy]')?.addEventListener('click', () => {
      if (!this.ctx) return;
      const groups = this.computeVisibleGroups();
      const tsv = buildFoodInspectorTsv({
        foodName: this.ctx.item.name,
        amountText: this.formatAmountText(),
        caloriesText: this.formatCaloriesText(),
        groups,
      });
      this.ctx.onCopyTsv?.(tsv, this.ctx.item.name);
    });

    this.overlayEl.querySelector('[data-dfi-prefs]')?.addEventListener('click', () => {
      const cb = this.ctx?.onOpenNutrientPreferences;
      this.close();
      cb?.();
    });
  }

  private buildMacroStripHtml(caloriesText: string): string {
    if (!this.ctx) return '';
    const { serving, profile } = this.ctx;

    if (!serving || !profile) {
      return `
        <div class="sc-dfi-macro-strip">
          <div class="sc-dfi-macro-card">
            <span class="sc-dfi-macro-label">Energy</span>
            <span class="sc-dfi-macro-val">${escapeHtml(caloriesText)}</span>
          </div>
        </div>
      `;
    }

    const scale = serving.quantity / 100;
    const proteinG = Math.max(0, (profile.nutrients[203] ?? 0) * scale);
    const carbsG = Math.max(0, (profile.nutrients[205] ?? 0) * scale);
    const fatG = Math.max(0, (profile.nutrients[204] ?? 0) * scale);
    const singleMap = new Map<number, CachedFoodNutrientProfile>([[profile.foodId, profile]]);
    const ratios = computeMacrosFromServings([serving], singleMap);

    return `
      <div class="sc-dfi-macro-strip">
        <div class="sc-dfi-macro-card">
          <span class="sc-dfi-macro-label">Energy</span>
          <span class="sc-dfi-macro-val">${escapeHtml(caloriesText)}</span>
        </div>
        <div class="sc-dfi-macro-card">
          <span class="sc-dfi-macro-label">Protein</span>
          <span class="sc-dfi-macro-val is-green">${escapeHtml(formatCompactMetric(proteinG))} g${ratios ? ` (${escapeHtml(ratios.proteinPercent)})` : ''}</span>
        </div>
        <div class="sc-dfi-macro-card">
          <span class="sc-dfi-macro-label">Carbs</span>
          <span class="sc-dfi-macro-val is-blue">${escapeHtml(formatCompactMetric(carbsG))} g${ratios ? ` (${escapeHtml(ratios.carbsPercent)})` : ''}</span>
        </div>
        <div class="sc-dfi-macro-card">
          <span class="sc-dfi-macro-label">Fat</span>
          <span class="sc-dfi-macro-val is-red">${escapeHtml(formatCompactMetric(fatG))} g${ratios ? ` (${escapeHtml(ratios.fatPercent)})` : ''}</span>
        </div>
        <div class="sc-dfi-macro-card">
          <span class="sc-dfi-macro-label">Saturated fat</span>
          <span class="sc-dfi-macro-val">${escapeHtml(ratios?.saturatedFat ?? '0g')}</span>
        </div>
      </div>
    `;
  }

  private buildBodyHtml(loading: boolean, errorMessage: string | null): string {
    if (loading) {
      return '<div class="sc-dfi-empty">Loading full nutrient profile from Cronometer…</div>';
    }
    if (errorMessage) {
      return `<div class="sc-dfi-empty">${escapeHtml(errorMessage)}</div>`;
    }
    if (!this.ctx?.serving || !this.ctx?.profile) {
      return '<div class="sc-dfi-empty">Nutrient profile is not available yet for this food entry. Click Refresh in Day View to sync serving details from Cronometer.</div>';
    }

    const groups = this.computeVisibleGroups();
    if (groups.length === 0) {
      return '<div class="sc-dfi-empty">No nutrients match the current filter.</div>';
    }

    const cardsHtml = groups
      .map((group) => {
        const rowsHtml = group.rows
          .map((row) => {
            const padLeft = 10 + row.indent * 12;
            const fillCls =
              row.status === 'overMax'
                ? ' is-over'
                : row.status === 'met'
                  ? ' is-met'
                  : '';
            const pctText =
              row.percentRda !== null ? formatNutrientPercent(row.percentRda) : '—';
            return `
              <tr>
                <td class="sc-dfi-col-name" style="padding-left: ${padLeft}px;">${escapeHtml(row.name)}</td>
                <td class="sc-dfi-col-amt">${escapeHtml(formatNutrientQuantity(row.amount))} ${escapeHtml(row.unit)}</td>
                <td class="sc-dfi-col-bar">
                  <div class="sc-dfi-track">
                    <div class="sc-dfi-fill${fillCls}" style="width: ${Math.max(0, Math.min(100, row.barPercent))}%;"></div>
                  </div>
                </td>
                <td class="sc-dfi-col-pct${fillCls}">${escapeHtml(pctText)}</td>
              </tr>
            `;
          })
          .join('');

        return `
          <section class="sc-dfi-group-card">
            <div class="sc-dfi-group-head">
              <span>${escapeHtml(group.label)}</span>
              <span class="sc-dfi-group-count">${group.rows.length}</span>
            </div>
            <table class="sc-dfi-table">
              <tbody>${rowsHtml}</tbody>
            </table>
          </section>
        `;
      })
      .join('');

    return `<div class="sc-dfi-groups">${cardsHtml}</div>`;
  }

  private renderBodyAndToolbarState(): void {
    if (!this.overlayEl) return;
    for (const btn of Array.from(
      this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-dfi-scope]')
    )) {
      const isActive = btn.dataset.dfiScope === this.scopeMode;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
    this.renderBodyOnly();
  }

  private renderBodyOnly(): void {
    if (!this.overlayEl || !this.ctx) return;
    const bodyEl = this.overlayEl.querySelector<HTMLElement>('[data-dfi-body]');
    if (bodyEl) {
      bodyEl.innerHTML = this.buildBodyHtml(
        Boolean(this.ctx.loading),
        this.ctx.errorMessage ?? null
      );
    }
  }
}
