// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP modal dialog displaying the complete per-food first-principles
 * contribution breakdown for any Day View nutrient (every contributing food,
 * sorted descending), with nutrient switching, grouped/servings toggle,
 * `.xlsx` workbook download, Google Sheets TSV copy, and one-click launch into
 * the internal Workbench Nutrient Spreadsheet tab.
 * Docs:
 * - Clipboard API: https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText
 * - WAI-ARIA Dialog Pattern: https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate, formatShortDisplayDate, toIsoDateKey } from './calendarPanel.ts';
import {
  capturePreviouslyFocusedElement,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  restoreFocusSafely,
} from './modalShared.ts';
import { getNutrientsByGroup, NUTRIENT_GROUPS } from './nutrientCatalog.ts';
import {
  computeNutrientBreakdown,
  computeNutrientGroupMatrix,
  DayServingRef,
  formatNutrientPercent,
  formatNutrientQuantity,
  NutrientBreakdownMode,
} from './nutrientEngine.ts';
import {
  buildNutrientBreakdownTsv,
  buildNutrientWorkbookXlsx,
  CreateGoogleSheetHandler,
  downloadXlsxBytes,
  formatGoogleSheetTitle,
  formatNutrientExportFileName,
} from './nutrientSpreadsheetExporter.ts';
import { sanitizeGoogleSheetsWebViewLink } from './sidebar/cloudPrefsCoordinator.ts';
import {
  DayViewNutrientPreferences,
  NutrientGroupId,
  ThemeMode,
} from './types.ts';

const MODAL_ID = 'cronometer-sc-nutrient-breakdown-modal';
const MODAL_STYLE_ID = 'cronometer-sc-nutrient-breakdown-style';

export interface NutrientBreakdownModalContext {
  date: CalendarDate;
  groupId: NutrientGroupId;
  initialNutrientKey?: string;
  servings: readonly DayServingRef[];
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  nutrientPrefs: DayViewNutrientPreferences;
  groupOrder?: readonly NutrientGroupId[];
  selectionLabel?: string;
  theme: ThemeMode;
  onOpenSpreadsheet(params: {
    date: CalendarDate;
    scope: NutrientGroupId | 'all';
    focusNutrientKey?: string;
    mode: NutrientBreakdownMode;
  }): void;
  onCreateGoogleSheet?: CreateGoogleSheetHandler;
}

export interface NutrientBreakdownModalPort {
  open(context: NutrientBreakdownModalContext): void;
  setTheme(theme: ThemeMode): void;
  isOpen(): boolean;
  close(): void;
  dispose(): void;
}

function buildModalCss(): string {
  return `
    #${MODAL_ID} {
      --nbm-surface: #ffffff;
      --nbm-panel: #f8fafc;
      --nbm-hover: #f1f5f9;
      --nbm-border: #e2e8f0;
      --nbm-border-strong: #cbd5e1;
      --nbm-text: #0f172a;
      --nbm-text-strong: #000000;
      --nbm-muted: #475569;
      --nbm-blue: #2563eb;
      --nbm-blue-hover: #1d4ed8;
      --nbm-blue-tint: #eff6ff;
      --nbm-blue-border: #bfdbfe;
      --nbm-green: #16a34a;
      --nbm-green-tint: #f0fdf4;
      --nbm-green-border: #86efac;
      --nbm-red: #dc2626;
      --nbm-red-tint: #fef2f2;
      --nbm-red-border: #fecaca;
      --nbm-bar-track: #e2e8f0;
      position: fixed;
      inset: 0;
      z-index: ${MODAL_Z_INDEX.nutrientBreakdown};
      background-color: rgba(15, 23, 42, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      box-sizing: border-box;
      font-family: ${MODAL_SYSTEM_FONT_STACK};
      user-select: text;
    }

    #${MODAL_ID}[data-theme="dark"] {
      --nbm-surface: #0f172a;
      --nbm-panel: #0b1120;
      --nbm-hover: #1e293b;
      --nbm-border: #1e293b;
      --nbm-border-strong: #334155;
      --nbm-text: #e2e8f0;
      --nbm-text-strong: #f8fafc;
      --nbm-muted: #94a3b8;
      --nbm-blue: #60a5fa;
      --nbm-blue-hover: #3b82f6;
      --nbm-blue-tint: #172554;
      --nbm-blue-border: #1d4ed8;
      --nbm-green: #4ade80;
      --nbm-green-tint: #052e16;
      --nbm-green-border: #166534;
      --nbm-red: #f87171;
      --nbm-red-tint: #450a0a;
      --nbm-red-border: #991b1b;
      --nbm-bar-track: #1e293b;
      background-color: rgba(2, 6, 23, 0.74);
    }

    .sc-nbm-dialog {
      width: min(880px, 96vw);
      max-height: min(86vh, 780px);
      background-color: var(--nbm-surface);
      color: var(--nbm-text);
      border: 1px solid var(--nbm-border-strong);
      border-radius: 10px;
      box-shadow: 0 22px 48px rgba(0, 0, 0, 0.32);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .sc-nbm-header {
      background-color: var(--nbm-panel);
      border-bottom: 1px solid var(--nbm-border-strong);
      padding: 12px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }

    .sc-nbm-title {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--nbm-text-strong);
      line-height: 1.3;
    }

    .sc-nbm-subtitle {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--nbm-muted);
    }

    .sc-nbm-close {
      width: 28px;
      height: 28px;
      border-radius: 6px;
      border: 1px solid var(--nbm-border-strong);
      background-color: var(--nbm-surface);
      color: var(--nbm-text);
      font-size: 17px;
      line-height: 1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sc-nbm-close:hover {
      background-color: var(--nbm-hover);
    }

    .sc-nbm-controls {
      padding: 10px 16px;
      background-color: var(--nbm-panel);
      border-bottom: 1px solid var(--nbm-border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-nbm-control-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-nbm-select {
      background-color: var(--nbm-surface);
      color: var(--nbm-text-strong);
      border: 1px solid var(--nbm-border-strong);
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 12.5px;
      font-weight: 500;
      min-width: 190px;
      outline: none;
    }

    .sc-nbm-select:focus,
    .sc-nbm-select:focus-visible {
      border-color: var(--nbm-blue);
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.22);
    }

    .sc-nbm-btn:focus-visible,
    .sc-nbm-seg-btn:focus-visible,
    .sc-nbm-close:focus-visible {
      outline: 2px solid var(--nbm-blue);
      outline-offset: 1px;
    }

    .sc-nbm-segmented {
      display: inline-flex;
      border: 1px solid var(--nbm-border-strong);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--nbm-surface);
    }

    .sc-nbm-seg-btn {
      border: none;
      background: transparent;
      color: var(--nbm-muted);
      padding: 5px 10px;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      border-right: 1px solid var(--nbm-border);
    }

    .sc-nbm-seg-btn:last-child {
      border-right: none;
    }

    .sc-nbm-seg-btn.is-active {
      background-color: var(--nbm-blue-tint);
      color: var(--nbm-blue);
      font-weight: 600;
    }

    .sc-nbm-check-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11.5px;
      color: var(--nbm-muted);
      cursor: pointer;
    }

    .sc-nbm-summary-bar {
      padding: 10px 16px;
      border-bottom: 1px solid var(--nbm-border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 18px;
      background-color: var(--nbm-surface);
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }

    .sc-nbm-stat {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .sc-nbm-stat-label {
      font-size: 10.5px;
      color: var(--nbm-muted);
    }

    .sc-nbm-stat-value {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--nbm-text-strong);
    }

    .sc-nbm-stat-value.is-met {
      color: var(--nbm-green);
    }

    .sc-nbm-stat-value.is-over {
      color: var(--nbm-red);
    }

    .sc-nbm-table-wrap {
      flex: 1;
      min-height: 140px;
      overflow: auto;
      background-color: var(--nbm-surface);
    }

    .sc-nbm-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      line-height: 1.4;
      font-variant-numeric: tabular-nums;
    }

    .sc-nbm-table thead th {
      position: sticky;
      top: 0;
      z-index: 2;
      background-color: var(--nbm-panel);
      color: var(--nbm-muted);
      font-size: 11px;
      font-weight: 600;
      text-align: left;
      padding: 7px 10px;
      border-bottom: 1px solid var(--nbm-border-strong);
      white-space: nowrap;
    }

    .sc-nbm-table thead th.is-num,
    .sc-nbm-table td.is-num {
      text-align: right;
      white-space: nowrap;
    }

    .sc-nbm-table tbody tr {
      border-bottom: 1px solid var(--nbm-border);
    }

    .sc-nbm-table tbody tr:hover {
      background-color: var(--nbm-hover);
    }

    .sc-nbm-table td {
      padding: 6px 10px;
      color: var(--nbm-text);
      vertical-align: middle;
    }

    .sc-nbm-rank {
      color: var(--nbm-muted);
      width: 30px;
      text-align: right;
    }

    .sc-nbm-food-name {
      font-weight: 500;
      color: var(--nbm-text-strong);
      max-width: 320px;
      overflow-wrap: anywhere;
    }

    .sc-nbm-bar-wrap {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      justify-content: flex-end;
    }

    .sc-nbm-bar-track {
      width: 58px;
      height: 7px;
      border-radius: 999px;
      background-color: var(--nbm-bar-track);
      overflow: hidden;
      flex-shrink: 0;
    }

    .sc-nbm-bar-fill {
      height: 100%;
      border-radius: 999px;
      background-color: var(--nbm-blue);
    }

    .sc-nbm-table tfoot td {
      position: sticky;
      bottom: 0;
      z-index: 2;
      background-color: var(--nbm-panel);
      border-top: 1px solid var(--nbm-border-strong);
      padding: 7px 10px;
      font-weight: 600;
      color: var(--nbm-text-strong);
      white-space: nowrap;
    }

    .sc-nbm-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--nbm-muted);
      font-size: 12.5px;
    }

    .sc-nbm-footer {
      background-color: var(--nbm-panel);
      border-top: 1px solid var(--nbm-border-strong);
      padding: 10px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-nbm-footer-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-nbm-btn {
      background-color: var(--nbm-surface);
      color: var(--nbm-text);
      border: 1px solid var(--nbm-border-strong);
      border-radius: 6px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.25;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .sc-nbm-btn:hover {
      background-color: var(--nbm-hover);
    }

    .sc-nbm-btn-primary {
      background-color: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
    }

    .sc-nbm-btn-primary:hover {
      background-color: #1d4ed8;
      border-color: #1d4ed8;
    }

    .sc-nbm-btn-green {
      background-color: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
    }

    .sc-nbm-btn-green:hover {
      background-color: #15803d;
      border-color: #15803d;
    }

    .sc-nbm-status {
      font-size: 11.5px;
      color: var(--nbm-green);
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-nbm-status-link {
      color: var(--nbm-blue);
      font-weight: 600;
      text-decoration: underline;
    }
  `;
}

function formatSharePercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (value > 0 && value < 0.1) return '<0.1%';
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

const GRAMS_INT_FORMATTER = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const GRAMS_DEC_FORMATTER = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

function formatGrams(grams: number): string {
  if (!Number.isFinite(grams)) return '0';
  const rounded = Math.round(grams * 10) / 10;
  return Number.isInteger(rounded)
    ? GRAMS_INT_FORMATTER.format(rounded)
    : GRAMS_DEC_FORMATTER.format(rounded);
}

/**
 * Self-contained modal dialog showing every food contributing to a selected
 * nutrient total, with export and internal Workbench spreadsheet launch actions.
 */
export class NutrientBreakdownModal implements NutrientBreakdownModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private context: NutrientBreakdownModalContext | null = null;
  private activeNutrientKey = '';
  private mode: NutrientBreakdownMode = 'grouped';
  private includeZero = false;
  private statusHtml = '';
  private creatingGoogleSheet = false;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private returnFocusEl: HTMLElement | null = null;

  public open(context: NutrientBreakdownModalContext): void {
    const prevFocus = this.isOpen() ? this.returnFocusEl : capturePreviouslyFocusedElement();
    this.close(false);
    this.returnFocusEl = prevFocus;
    this.ensureStyles();
    this.context = context;
    this.mode = 'grouped';
    this.includeZero = false;
    this.statusHtml = '';
    this.creatingGoogleSheet = false;

    const groupNutrients = this.getEnabledGroupNutrients(context);
    const hasInitial =
      context.initialNutrientKey &&
      groupNutrients.some((entry) => entry.key === context.initialNutrientKey);
    this.activeNutrientKey = hasInitial
      ? context.initialNutrientKey!
      : groupNutrients[0]?.key ?? getNutrientsByGroup(context.groupId)[0]?.key ?? '';

    const overlay = document.createElement('div');
    overlay.id = MODAL_ID;
    overlay.dataset.theme = context.theme;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'cronometer-sc-nbm-title');
    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) {
        this.close();
      }
    });

    document.body.appendChild(overlay);
    this.overlayEl = overlay;

    this.keydownHandler = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);

    this.render();
  }

  public setTheme(theme: ThemeMode): void {
    if (this.context) {
      this.context = { ...this.context, theme };
    }
    if (this.overlayEl) {
      this.overlayEl.dataset.theme = theme;
    }
  }

  public isOpen(): boolean {
    return this.overlayEl !== null && this.context !== null;
  }

  public close(restoreFocus = true): void {
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    this.overlayEl?.remove();
    this.overlayEl = null;
    this.context = null;
    this.statusHtml = '';
    this.creatingGoogleSheet = false;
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
    const existing = document.getElementById(MODAL_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = MODAL_STYLE_ID;
    style.textContent = buildModalCss();
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private getEnabledGroupNutrients(ctx: NutrientBreakdownModalContext) {
    const entries = getNutrientsByGroup(ctx.groupId);
    const enabled = entries.filter((e) => ctx.nutrientPrefs[e.key]?.enabled);
    return enabled.length > 0 ? enabled : entries;
  }

  private render(): void {
    if (!this.overlayEl || !this.context) return;
    const ctx = this.context;
    const groupLabel =
      NUTRIENT_GROUPS.find((g) => g.id === ctx.groupId)?.label ?? ctx.groupId;
    const dateLabel = formatShortDisplayDate(ctx.date);
    const groupNutrients = this.getEnabledGroupNutrients(ctx);

    const breakdown = computeNutrientBreakdown({
      nutrientKey: this.activeNutrientKey,
      servings: ctx.servings,
      profilesById: ctx.profilesById,
      nutrientPrefs: ctx.nutrientPrefs,
      mode: this.mode,
      includeZeroContributors: this.includeZero,
    });

    const optionsHtml = groupNutrients
      .map(
        (entry) =>
          `<option value="${escapeHtml(entry.key)}"${
            entry.key === this.activeNutrientKey ? ' selected' : ''
          }>${escapeHtml(entry.name)}</option>`
      )
      .join('');

    const n = breakdown?.nutrient ?? null;
    const statusCls =
      n?.status === 'met' ? ' is-met' : n?.status === 'overMax' ? ' is-over' : '';
    const secondColLabel = this.mode === 'grouped' ? 'Servings' : 'Time';

    let tableHtml = '<div class="sc-nbm-empty">Select a nutrient to inspect food contributions.</div>';
    if (breakdown) {
      if (breakdown.rows.length === 0) {
        tableHtml = `<div class="sc-nbm-empty">No foods contributed ${escapeHtml(breakdown.nutrient.name)} on ${escapeHtml(dateLabel)}.</div>`;
      } else {
        const rowsHtml = breakdown.rows
          .map((row, idx) => {
            const secondVal =
              this.mode === 'grouped'
                ? `${row.servingCount}`
                : row.times[0] || '—';
            const barWidth = Math.max(
              0,
              Math.min(100, Math.round(row.percentOfTotal ?? 0))
            );
            return `
              <tr>
                <td class="sc-nbm-rank">${idx + 1}</td>
                <td class="sc-nbm-food-name">${escapeHtml(row.foodName)}</td>
                <td class="is-num">${escapeHtml(secondVal)}</td>
                <td class="is-num">${escapeHtml(formatGrams(row.grams))} g</td>
                <td class="is-num"><strong>${escapeHtml(formatNutrientQuantity(row.amount))}</strong> ${escapeHtml(breakdown.nutrient.unit)}</td>
                <td class="is-num">
                  <span class="sc-nbm-bar-wrap">
                    <span class="sc-nbm-bar-track" aria-hidden="true"><span class="sc-nbm-bar-fill" style="width: ${barWidth}%;"></span></span>
                    <span>${escapeHtml(formatSharePercent(row.percentOfTotal))}</span>
                  </span>
                </td>
                <td class="is-num">${escapeHtml(formatSharePercent(row.percentOfRda))}</td>
              </tr>
            `;
          })
          .join('');

        tableHtml = `
          <table class="sc-nbm-table">
            <thead>
              <tr>
                <th class="is-num">#</th>
                <th>Food</th>
                <th class="is-num">${escapeHtml(secondColLabel)}</th>
                <th class="is-num">Weight</th>
                <th class="is-num">${escapeHtml(breakdown.nutrient.name)}</th>
                <th class="is-num">% of Total</th>
                <th class="is-num">% of RDA</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td class="is-num"></td>
                <td>Total (${breakdown.rows.length} ${
                  this.mode === 'grouped'
                    ? breakdown.rows.length === 1
                      ? 'food'
                      : 'foods'
                    : breakdown.rows.length === 1
                      ? 'serving'
                      : 'servings'
                })</td>
                <td class="is-num"></td>
                <td class="is-num">${escapeHtml(formatGrams(breakdown.totalGrams))} g</td>
                <td class="is-num">${escapeHtml(formatNutrientQuantity(breakdown.totalAmount))} ${escapeHtml(breakdown.nutrient.unit)}</td>
                <td class="is-num">${breakdown.totalAmount > 1e-9 ? '100%' : '—'}</td>
                <td class="is-num">${escapeHtml(formatNutrientPercent(breakdown.nutrient.percentRda))}</td>
              </tr>
            </tfoot>
          </table>
        `;
      }
    }

    const totalLabel = ctx.selectionLabel ? 'Selection total' : 'Day total';
    const summaryBarHtml = n
      ? `
        <div class="sc-nbm-summary-bar">
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">${escapeHtml(totalLabel)}</span>
            <span class="sc-nbm-stat-value">${escapeHtml(formatNutrientQuantity(n.amount))} ${escapeHtml(n.unit)}</span>
          </div>
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">Daily target (RDA)</span>
            <span class="sc-nbm-stat-value">${n.rda !== null ? `${escapeHtml(formatNutrientQuantity(n.rda))} ${escapeHtml(n.unit)}` : '—'}</span>
          </div>
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">% of RDA</span>
            <span class="sc-nbm-stat-value${statusCls}">${escapeHtml(formatNutrientPercent(n.percentRda))}</span>
          </div>
          ${
            n.max !== null
              ? `
            <div class="sc-nbm-stat">
              <span class="sc-nbm-stat-label">Maximum</span>
              <span class="sc-nbm-stat-value">${escapeHtml(formatNutrientQuantity(n.max))} ${escapeHtml(n.unit)}</span>
            </div>
          `
              : ''
          }
          <div class="sc-nbm-stat">
            <span class="sc-nbm-stat-label">Contributing items</span>
            <span class="sc-nbm-stat-value">${breakdown?.rows.length ?? 0}</span>
          </div>
        </div>
      `
      : '';

    const subtitleText = ctx.selectionLabel
      ? `Showing selected entries (${ctx.selectionLabel}) — calculated from first principles using per-100g Cronometer food profiles and logged serving weights.`
      : 'Calculated from first principles using per-100g Cronometer food profiles and logged serving weights.';

    this.overlayEl.innerHTML = `
      <div class="sc-nbm-dialog">
        <div class="sc-nbm-header">
          <div>
            <h3 id="cronometer-sc-nbm-title" class="sc-nbm-title">${escapeHtml(groupLabel)} breakdown — ${escapeHtml(dateLabel)}</h3>
            <div class="sc-nbm-subtitle">${escapeHtml(subtitleText)}</div>
          </div>
          <button type="button" class="sc-nbm-close" data-nbm-action="close" aria-label="Close breakdown">×</button>
        </div>

        <div class="sc-nbm-controls">
          <div class="sc-nbm-control-group">
            <select class="sc-nbm-select" data-nbm-nutrient-select aria-label="Choose nutrient">
              ${optionsHtml}
            </select>
            <div class="sc-nbm-segmented" role="group" aria-label="Grouping mode">
              <button type="button" class="sc-nbm-seg-btn${this.mode === 'grouped' ? ' is-active' : ''}" data-nbm-mode="grouped" aria-pressed="${this.mode === 'grouped' ? 'true' : 'false'}">Grouped by food</button>
              <button type="button" class="sc-nbm-seg-btn${this.mode === 'servings' ? ' is-active' : ''}" data-nbm-mode="servings" aria-pressed="${this.mode === 'servings' ? 'true' : 'false'}">Individual servings</button>
            </div>
          </div>
          <label class="sc-nbm-check-label">
            <input type="checkbox" data-nbm-include-zero ${this.includeZero ? 'checked' : ''} />
            <span>Include 0 contributors</span>
          </label>
        </div>

        ${summaryBarHtml}

        <div class="sc-nbm-table-wrap">
          ${tableHtml}
        </div>

        <div class="sc-nbm-footer">
          <div class="sc-nbm-status" data-nbm-status role="status" aria-live="polite">${this.statusHtml}</div>
          <div class="sc-nbm-footer-actions">
            <button type="button" class="sc-nbm-btn sc-nbm-btn-primary" data-nbm-action="open-sheet">Open Spreadsheet Tab</button>
            <button type="button" class="sc-nbm-btn sc-nbm-btn-green" data-nbm-action="create-gsheet"${this.creatingGoogleSheet ? ' disabled' : ''}>${this.creatingGoogleSheet ? 'Creating…' : 'Create in Google Sheets'}</button>
            <button type="button" class="sc-nbm-btn" data-nbm-action="download-xlsx">Download .xlsx</button>
            <button type="button" class="sc-nbm-btn" data-nbm-action="close">Close</button>
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    if (!this.overlayEl || !this.context) return;
    const ctx = this.context;

    const selectEl = this.overlayEl.querySelector<HTMLSelectElement>('[data-nbm-nutrient-select]');
    selectEl?.addEventListener('change', () => {
      this.activeNutrientKey = selectEl.value;
      this.statusHtml = '';
      this.render();
    });

    for (const btn of Array.from(
      this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-nbm-mode]')
    )) {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.nbmMode === 'servings' ? 'servings' : 'grouped';
        if (nextMode !== this.mode) {
          this.mode = nextMode;
          this.statusHtml = '';
          this.render();
        }
      });
    }

    const zeroCheckbox = this.overlayEl.querySelector<HTMLInputElement>('[data-nbm-include-zero]');
    zeroCheckbox?.addEventListener('change', () => {
      this.includeZero = zeroCheckbox.checked;
      this.render();
    });

    for (const btn of Array.from(
      this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-nbm-action]')
    )) {
      btn.addEventListener('click', () => {
        const action = btn.dataset.nbmAction;
        if (action === 'close') {
          this.close();
          return;
        }
        if (action === 'open-sheet') {
          const openFn = ctx.onOpenSpreadsheet;
          const date = ctx.date;
          const groupId = ctx.groupId;
          const focusKey = this.activeNutrientKey;
          const mode = this.mode;
          this.close();
          openFn({
            date,
            scope: groupId,
            focusNutrientKey: focusKey,
            mode,
          });
          return;
        }
        if (action === 'download-xlsx') {
          this.handleDownloadXlsx(ctx);
          return;
        }
        if (action === 'create-gsheet') {
          void this.handleCreateGoogleSheet(ctx);
        }
      });
    }
  }

  private handleDownloadXlsx(ctx: NutrientBreakdownModalContext): void {
    const dateLabel = formatShortDisplayDate(ctx.date);
    const isoDate = toIsoDateKey(ctx.date);
    const breakdown = computeNutrientBreakdown({
      nutrientKey: this.activeNutrientKey,
      servings: ctx.servings,
      profilesById: ctx.profilesById,
      nutrientPrefs: ctx.nutrientPrefs,
      mode: this.mode,
      includeZeroContributors: this.includeZero,
    });
    const matrix = computeNutrientGroupMatrix({
      scope: ctx.groupId,
      servings: ctx.servings,
      profilesById: ctx.profilesById,
      nutrientPrefs: ctx.nutrientPrefs,
      groupOrder: ctx.groupOrder,
      mode: this.mode,
    });
    const bytes = buildNutrientWorkbookXlsx({
      dateLabel,
      matrix,
      activeBreakdown: breakdown,
    });
    const scopeName = breakdown?.nutrient.name || matrix.label;
    const fileName = formatNutrientExportFileName(isoDate, scopeName, 'xlsx');
    downloadXlsxBytes(bytes, fileName);
    this.setStatusHtml(`Downloaded ${escapeHtml(fileName)}`);
  }

  private async handleCreateGoogleSheet(ctx: NutrientBreakdownModalContext): Promise<void> {
    if (this.creatingGoogleSheet) return;
    const dateLabel = formatShortDisplayDate(ctx.date);
    const isoDate = toIsoDateKey(ctx.date);
    const breakdown = computeNutrientBreakdown({
      nutrientKey: this.activeNutrientKey,
      servings: ctx.servings,
      profilesById: ctx.profilesById,
      nutrientPrefs: ctx.nutrientPrefs,
      mode: this.mode,
      includeZeroContributors: this.includeZero,
    });
    if (!breakdown) return;
    const matrix = computeNutrientGroupMatrix({
      scope: ctx.groupId,
      servings: ctx.servings,
      profilesById: ctx.profilesById,
      nutrientPrefs: ctx.nutrientPrefs,
      groupOrder: ctx.groupOrder,
      mode: this.mode,
    });
    const xlsxBytes = buildNutrientWorkbookXlsx({
      dateLabel,
      matrix,
      activeBreakdown: breakdown,
    });
    const tsv = buildNutrientBreakdownTsv(breakdown, dateLabel);
    const title = formatGoogleSheetTitle(breakdown.nutrient.name || matrix.label, isoDate);

    if (!ctx.onCreateGoogleSheet) {
      try {
        await navigator.clipboard.writeText(tsv);
        this.setStatusHtml(
          'Copied TSV to clipboard — paste with Ctrl+V into <a class="sc-nbm-status-link" href="https://sheets.new" target="_blank" rel="noopener noreferrer">sheets.new ↗</a>'
        );
      } catch {
        this.setStatusHtml('Clipboard access blocked. Use Download .xlsx instead.');
      }
      return;
    }

    this.creatingGoogleSheet = true;
    this.statusHtml = 'Creating Google Sheet…';
    this.render();

    try {
      const result = await ctx.onCreateGoogleSheet({ title, xlsxBytes, tsv });
      if (!this.overlayEl || this.context !== ctx) return;
      const safeUrl = sanitizeGoogleSheetsWebViewLink(result.url);
      const linkHtml = safeUrl
        ? ` <a class="sc-nbm-status-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Open Google Sheet ↗</a>`
        : '';
      this.statusHtml = `${escapeHtml(result.message)}${linkHtml}`;
    } catch (err) {
      if (!this.overlayEl || this.context !== ctx) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.statusHtml = `Could not create Google Sheet: ${escapeHtml(msg)}`;
    } finally {
      if (this.overlayEl && this.context === ctx) {
        this.creatingGoogleSheet = false;
        this.render();
      }
    }
  }

  private setStatusHtml(html: string): void {
    this.statusHtml = html;
    const statusEl = this.overlayEl?.querySelector<HTMLElement>('[data-nbm-status]');
    if (statusEl) {
      statusEl.innerHTML = html;
    }
  }
}
