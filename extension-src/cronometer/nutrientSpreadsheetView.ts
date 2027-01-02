// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP main-panel Workbench Nutrient Spreadsheet tab (`sheet:YYYY-MM-DD:scope`)
 * rendering an interactive Foods x Nutrients matrix with sticky headers & Food column,
 * column sorting, display mode switching (Amount / % Total / % RDA), live "what-if"
 * food checkboxes, per-tab scroll position memory, `.xlsx` download, and Google Sheets TSV copy.
 * Docs:
 * - CSS Position Sticky: https://developer.mozilla.org/en-US/docs/Web/CSS/position
 * - Clipboard API: https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate, formatShortDisplayDate, toIsoDateKey } from './calendarPanel.ts';
import { getOrderedNutrientGroups } from './nutrientCatalog.ts';
import {
  ComputedNutrientRow,
  computeNutrientGroupMatrix,
  DayServingRef,
  formatNutrientPercent,
  formatNutrientQuantity,
  NutrientBreakdownMode,
  NutrientMatrixFoodRow,
} from './nutrientEngine.ts';
import {
  buildNutrientGroupMatrixTsv,
  buildNutrientWorkbookXlsx,
  CreateGoogleSheetHandler,
  downloadXlsxBytes,
  formatGoogleSheetTitle,
  formatNutrientExportFileName,
  NutrientSheetValueMode,
} from './nutrientSpreadsheetExporter.ts';
import { sanitizeGoogleSheetsWebViewLink } from './sidebar/cloudPrefsCoordinator.ts';
import {
  DayViewNutrientPreferences,
  NutrientGroupId,
  NutrientSheetMainTabId,
  ThemeMode,
} from './types.ts';
import {
  MENU_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
  TAB_BAR_HEIGHT,
} from './workbenchShell.ts';

const SHEET_VIEW_ID = 'cronometer-wb-nutrient-sheet';
const SHEET_STYLE_ID = 'cronometer-sc-nutrient-sheet-style';

export type NutrientSheetSortKey = 'food' | 'grams' | string;
export type NutrientSheetSortDir = 'asc' | 'desc';

export interface NutrientSpreadsheetState {
  visible: boolean;
  tabId: NutrientSheetMainTabId | null;
  leftOffset: number;
  rightOffset?: number;
  theme: ThemeMode;
  date: CalendarDate | null;
  initialScope: NutrientGroupId | 'all';
  servings: readonly DayServingRef[];
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  nutrientPrefs: DayViewNutrientPreferences;
  groupOrder: readonly NutrientGroupId[];
  selectionLabel?: string;
  loading: boolean;
}

export interface NutrientSpreadsheetCallbacks {
  onOpenDayView(date: CalendarDate): void;
  onCloseTab(tabId: NutrientSheetMainTabId): void;
  onCreateGoogleSheet?: CreateGoogleSheetHandler;
}

export interface NutrientSpreadsheetTabConfig {
  scope?: NutrientGroupId | 'all';
  mode?: NutrientBreakdownMode;
  sortKey?: NutrientSheetSortKey;
  sortDir?: NutrientSheetSortDir;
}

export interface NutrientSpreadsheetViewPort {
  mount(callbacks: NutrientSpreadsheetCallbacks): void;
  configureTab(tabId: NutrientSheetMainTabId, config: NutrientSpreadsheetTabConfig): void;
  render(state: NutrientSpreadsheetState): void;
  clearTabState(tabId: string): void;
  clearAllTabStates(): void;
  dispose(): void;
}

interface SheetTabMemory {
  scope: NutrientGroupId | 'all';
  mode: NutrientBreakdownMode;
  valueMode: NutrientSheetValueMode;
  sortKey: NutrientSheetSortKey;
  sortDir: NutrientSheetSortDir;
  filterQuery: string;
  excludedRowIds: Set<string>;
  scrollTop: number;
  scrollLeft: number;
  statusHtml: string;
  creatingGoogleSheet: boolean;
}

/** Filters matrix food rows case-insensitively by food name or time. */
export function filterNutrientMatrixRows(
  rows: readonly NutrientMatrixFoodRow[],
  query: string
): NutrientMatrixFoodRow[] {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter(
    (row) =>
      row.foodName.toLowerCase().includes(needle) ||
      row.times.some((t) => t.toLowerCase().includes(needle))
  );
}

/** Sorts matrix food rows by food name, weight (g), or any nutrient key. */
export function sortNutrientMatrixRows(
  rows: readonly NutrientMatrixFoodRow[],
  sortKey: NutrientSheetSortKey,
  sortDir: NutrientSheetSortDir
): NutrientMatrixFoodRow[] {
  const factor = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let cmp = 0;
    if (sortKey === 'food') {
      cmp = a.foodName.localeCompare(b.foodName, undefined, { sensitivity: 'base' });
    } else if (sortKey === 'grams') {
      cmp = a.grams - b.grams;
    } else {
      cmp = (a.values[sortKey] ?? 0) - (b.values[sortKey] ?? 0);
    }
    if (cmp === 0) {
      return a.foodName.localeCompare(b.foodName, undefined, { sensitivity: 'base' });
    }
    return cmp * factor;
  });
}

function buildSpreadsheetCss(): string {
  return `
    #${SHEET_VIEW_ID} {
      --ns-surface: #ffffff;
      --ns-panel: #f8fafc;
      --ns-hover: #f1f5f9;
      --ns-border: #e2e8f0;
      --ns-border-strong: #cbd5e1;
      --ns-text: #0f172a;
      --ns-text-strong: #000000;
      --ns-muted: #475569;
      --ns-blue: #2563eb;
      --ns-blue-tint: #eff6ff;
      --ns-blue-border: #bfdbfe;
      --ns-green: #16a34a;
      --ns-green-tint: #f0fdf4;
      --ns-red: #dc2626;
      --ns-red-tint: #fef2f2;
      --ns-sort-col: rgba(37, 99, 235, 0.06);
      background-color: var(--ns-surface);
      color: var(--ns-text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
      user-select: text;
    }

    #${SHEET_VIEW_ID}[data-theme="dark"] {
      --ns-surface: #0f172a;
      --ns-panel: #0b1120;
      --ns-hover: #1e293b;
      --ns-border: #1e293b;
      --ns-border-strong: #334155;
      --ns-text: #e2e8f0;
      --ns-text-strong: #f8fafc;
      --ns-muted: #94a3b8;
      --ns-blue: #60a5fa;
      --ns-blue-tint: #172554;
      --ns-blue-border: #1d4ed8;
      --ns-green: #4ade80;
      --ns-green-tint: #052e16;
      --ns-red: #f87171;
      --ns-red-tint: #450a0a;
      --ns-sort-col: rgba(96, 165, 250, 0.09);
    }

    .sc-ns-header {
      background-color: var(--ns-panel);
      border-bottom: 1px solid var(--ns-border-strong);
      padding: 11px 18px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-ns-title {
      margin: 0;
      font-size: 15.5px;
      font-weight: 600;
      color: var(--ns-text-strong);
      line-height: 1.3;
    }

    .sc-ns-subtitle {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--ns-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-ns-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-ns-btn {
      background-color: var(--ns-surface);
      color: var(--ns-text);
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.25;
      transition: background-color 0.12s ease;
    }

    .sc-ns-btn:hover {
      background-color: var(--ns-hover);
    }

    .sc-ns-btn-primary {
      background-color: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
    }

    .sc-ns-btn-primary:hover {
      background-color: #1d4ed8;
      border-color: #1d4ed8;
    }

    .sc-ns-btn-green {
      background-color: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
    }

    .sc-ns-btn-green:hover {
      background-color: #15803d;
      border-color: #15803d;
    }

    .sc-ns-toolbar {
      background-color: var(--ns-panel);
      border-bottom: 1px solid var(--ns-border);
      padding: 8px 18px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px 12px;
      flex-shrink: 0;
    }

    .sc-ns-toolbar-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-ns-select {
      background-color: var(--ns-surface);
      color: var(--ns-text-strong);
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      padding: 4px 9px;
      font-size: 12px;
      font-weight: 500;
    }

    .sc-ns-select:focus {
      border-color: var(--ns-blue);
    }

    .sc-ns-btn:focus-visible,
    .sc-ns-select:focus-visible,
    .sc-ns-seg-btn:focus-visible,
    .sc-ns-filter:focus-visible,
    .sc-ns-sort-btn:focus-visible {
      outline: 2px solid var(--ns-blue);
      outline-offset: 2px;
    }

    .sc-ns-segmented {
      display: inline-flex;
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--ns-surface);
    }

    .sc-ns-seg-btn {
      border: none;
      background: transparent;
      color: var(--ns-muted);
      padding: 4px 9px;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      border-right: 1px solid var(--ns-border);
    }

    .sc-ns-seg-btn:last-child {
      border-right: none;
    }

    .sc-ns-seg-btn.is-active {
      background-color: var(--ns-blue-tint);
      color: var(--ns-blue);
      font-weight: 600;
    }

    .sc-ns-filter {
      background-color: var(--ns-surface);
      color: var(--ns-text-strong);
      border: 1px solid var(--ns-border-strong);
      border-radius: 6px;
      padding: 4px 9px;
      font-size: 12px;
      width: 190px;
      max-width: 100%;
      box-sizing: border-box;
    }

    .sc-ns-filter:focus {
      border-color: var(--ns-blue);
    }

    .sc-ns-status-bar {
      padding: 6px 18px;
      background-color: var(--ns-blue-tint);
      border-bottom: 1px solid var(--ns-blue-border);
      color: var(--ns-blue);
      font-size: 11.5px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .sc-ns-status-link {
      color: var(--ns-blue);
      font-weight: 600;
      text-decoration: underline;
    }

    .sc-ns-grid-wrap {
      flex: 1;
      min-height: 0;
      overflow: auto;
      position: relative;
      background-color: var(--ns-surface);
    }

    .sc-ns-table {
      border-collapse: separate;
      border-spacing: 0;
      width: max-content;
      min-width: 100%;
      font-size: 12px;
      line-height: 1.35;
      font-variant-numeric: tabular-nums;
    }

    .sc-ns-table th,
    .sc-ns-table td {
      padding: 6px 10px;
      border-right: 1px solid var(--ns-border);
      border-bottom: 1px solid var(--ns-border);
      box-sizing: border-box;
      white-space: nowrap;
      vertical-align: middle;
    }

    .sc-ns-table thead th {
      position: sticky;
      top: 0;
      z-index: 4;
      background-color: var(--ns-panel);
      color: var(--ns-muted);
      font-size: 11px;
      font-weight: 600;
      text-align: right;
      border-bottom: 1px solid var(--ns-border-strong);
    }

    .sc-ns-table thead th.is-left {
      text-align: left;
    }

    .sc-ns-table th.is-sticky-check,
    .sc-ns-table td.is-sticky-check {
      position: sticky;
      left: 0;
      width: 34px;
      min-width: 34px;
      max-width: 34px;
      text-align: center;
      padding: 6px 6px;
      background-color: var(--ns-surface);
      z-index: 3;
    }

    .sc-ns-table th.is-sticky-food,
    .sc-ns-table td.is-sticky-food {
      position: sticky;
      left: 34px;
      min-width: 220px;
      max-width: 310px;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: left;
      background-color: var(--ns-surface);
      border-right: 2px solid var(--ns-border-strong);
      z-index: 3;
    }

    .sc-ns-table thead th.is-sticky-check,
    .sc-ns-table thead th.is-sticky-food {
      background-color: var(--ns-panel);
      z-index: 6;
    }

    .sc-ns-table tfoot td {
      background-color: var(--ns-panel);
      font-weight: 600;
      color: var(--ns-text-strong);
      text-align: right;
    }

    .sc-ns-table tfoot td.is-sticky-check,
    .sc-ns-table tfoot td.is-sticky-food {
      background-color: var(--ns-panel);
      z-index: 5;
    }

    .sc-ns-table tfoot tr.sc-ns-foot-sub td {
      font-weight: 500;
      color: var(--ns-muted);
    }

    .sc-ns-table tfoot tr:first-child td {
      border-top: 2px solid var(--ns-border-strong);
    }

    .sc-ns-sort-btn {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;
      display: inline-flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 1px;
    }

    .sc-ns-sort-btn.is-left {
      align-items: flex-start;
    }

    .sc-ns-sort-btn:hover {
      color: var(--ns-blue);
    }

    .sc-ns-col-unit {
      font-size: 10px;
      font-weight: 400;
      color: var(--ns-muted);
    }

    .sc-ns-table tbody tr:hover td {
      background-color: var(--ns-hover);
    }

    .sc-ns-table tbody tr.is-excluded td {
      opacity: 0.42;
      text-decoration: line-through;
    }

    .sc-ns-table tbody tr.is-excluded td.is-sticky-check {
      text-decoration: none;
      opacity: 1;
    }

    .sc-ns-num {
      text-align: right;
    }

    .sc-ns-zero {
      color: var(--ns-muted);
      opacity: 0.55;
    }

    .sc-ns-sort-highlight {
      background-color: var(--ns-sort-col);
    }

    .sc-ns-pct-met {
      color: var(--ns-green) !important;
      background-color: var(--ns-green-tint) !important;
    }

    .sc-ns-pct-over {
      color: var(--ns-red) !important;
      background-color: var(--ns-red-tint) !important;
    }

    .sc-ns-empty {
      padding: 36px 20px;
      text-align: center;
      color: var(--ns-muted);
      font-size: 13px;
    }
  `;
}

function formatCellValue(
  amount: number,
  nutrient: ComputedNutrientRow,
  valueMode: NutrientSheetValueMode
): { text: string; isZero: boolean } {
  if (amount <= 1e-9) {
    return { text: '—', isZero: true };
  }
  if (valueMode === 'percentTotal') {
    if (nutrient.amount <= 1e-9) return { text: '—', isZero: true };
    const pct = (amount / nutrient.amount) * 100;
    if (pct < 0.1) return { text: '<0.1%', isZero: false };
    const rounded = Math.round(pct * 10) / 10;
    return {
      text: `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`,
      isZero: false,
    };
  }
  if (valueMode === 'percentRda') {
    if (nutrient.rda === null || nutrient.rda <= 0) return { text: '—', isZero: true };
    const pct = (amount / nutrient.rda) * 100;
    if (pct < 0.1) return { text: '<0.1%', isZero: false };
    const rounded = Math.round(pct * 10) / 10;
    return {
      text: `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`,
      isZero: false,
    };
  }
  return { text: formatNutrientQuantity(amount), isZero: false };
}

const GRAMS_INT_FMT = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const GRAMS_ONE_DEC_FMT = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

function formatGrams(grams: number): string {
  if (!Number.isFinite(grams)) return '0';
  const rounded = Math.round(grams * 10) / 10;
  return Number.isInteger(rounded)
    ? GRAMS_INT_FMT.format(rounded)
    : GRAMS_ONE_DEC_FMT.format(rounded);
}

/**
 * Interactive internal Workbench spreadsheet view showing a Foods x Nutrients
 * matrix with sticky headers, sorting, what-if food toggles, scroll memory,
 * `.xlsx` export, and Google Sheets TSV copy.
 */
export class CronometerNutrientSpreadsheetView implements NutrientSpreadsheetViewPort {
  private callbacks: NutrientSpreadsheetCallbacks | null = null;
  private containerEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private lastState: NutrientSpreadsheetState | null = null;
  private activeTabId: NutrientSheetMainTabId | null = null;
  private readonly tabStates = new Map<string, SheetTabMemory>();

  public mount(callbacks: NutrientSpreadsheetCallbacks): void {
    this.callbacks = callbacks;
    this.ensureStyles();
    if (this.containerEl) return;

    const container = document.createElement('div');
    container.id = SHEET_VIEW_ID;
    container.tabIndex = -1;
    Object.assign(container.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
      left: '0px',
      right: '0px',
      bottom: `${STATUS_BAR_HEIGHT}px`,
      display: 'none',
      flexDirection: 'column',
      boxSizing: 'border-box',
      zIndex: '999998',
      overflow: 'hidden',
    });

    document.body.appendChild(container);
    this.containerEl = container;
  }

  public configureTab(
    tabId: NutrientSheetMainTabId,
    config: NutrientSpreadsheetTabConfig
  ): void {
    const existing = this.tabStates.get(tabId);
    if (existing) {
      if (config.scope) existing.scope = config.scope;
      if (config.mode) existing.mode = config.mode;
      if (config.sortKey) {
        existing.sortKey = config.sortKey;
        existing.sortDir = config.sortDir ?? 'desc';
      }
      return;
    }
    this.tabStates.set(tabId, {
      scope: config.scope ?? 'all',
      mode: config.mode ?? 'grouped',
      valueMode: 'amount',
      sortKey: config.sortKey ?? 'grams',
      sortDir: config.sortDir ?? 'desc',
      filterQuery: '',
      excludedRowIds: new Set<string>(),
      scrollTop: 0,
      scrollLeft: 0,
      statusHtml: '',
      creatingGoogleSheet: false,
    });
  }

  public render(state: NutrientSpreadsheetState): void {
    this.captureCurrentScroll();
    this.lastState = state;
    if (!this.containerEl) return;

    this.ensureStyles();
    this.containerEl.dataset.theme = state.theme;
    this.containerEl.style.left = `${state.leftOffset}px`;
    this.containerEl.style.right = `${state.rightOffset ?? 0}px`;
    this.containerEl.style.display = state.visible && state.tabId && state.date ? 'flex' : 'none';

    if (!state.visible || !state.tabId || !state.date) {
      return;
    }

    this.activeTabId = state.tabId;
    const mem = this.ensureTabMemory(state.tabId, state.initialScope);
    this.renderDom(state, mem);
  }

  public clearTabState(tabId: string): void {
    this.tabStates.delete(tabId);
    if (this.activeTabId === tabId) {
      this.activeTabId = null;
    }
  }

  public clearAllTabStates(): void {
    this.tabStates.clear();
    this.activeTabId = null;
  }

  public dispose(): void {
    this.tabStates.clear();
    this.containerEl?.remove();
    this.styleEl?.remove();
    this.containerEl = null;
    this.styleEl = null;
    this.callbacks = null;
    this.lastState = null;
    this.activeTabId = null;
  }

  private ensureStyles(): void {
    if (this.styleEl && document.head.contains(this.styleEl)) return;
    const existing = document.getElementById(SHEET_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = SHEET_STYLE_ID;
    style.textContent = buildSpreadsheetCss();
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private ensureTabMemory(
    tabId: NutrientSheetMainTabId,
    initialScope: NutrientGroupId | 'all'
  ): SheetTabMemory {
    let mem = this.tabStates.get(tabId);
    if (!mem) {
      mem = {
        scope: initialScope,
        mode: 'grouped',
        valueMode: 'amount',
        sortKey: 'grams',
        sortDir: 'desc',
        filterQuery: '',
        excludedRowIds: new Set<string>(),
        scrollTop: 0,
        scrollLeft: 0,
        statusHtml: '',
        creatingGoogleSheet: false,
      };
      this.tabStates.set(tabId, mem);
    }
    return mem;
  }

  private computeMatrix(state: NutrientSpreadsheetState, mem: SheetTabMemory) {
    // Compute matrix in a single pass, then prune any stale excludedRowIds no longer present in the day
    const matrix = computeNutrientGroupMatrix({
      scope: mem.scope,
      servings: state.servings,
      profilesById: state.profilesById,
      nutrientPrefs: state.nutrientPrefs,
      groupOrder: state.groupOrder,
      mode: mem.mode,
      excludedRowIds: mem.excludedRowIds.size > 0 ? mem.excludedRowIds : null,
    });

    if (mem.excludedRowIds.size === 0) {
      return { matrix, includedIds: null as Set<string> | null };
    }

    const validRowIds = new Set(matrix.rows.map((r) => r.id));
    for (const rowId of Array.from(mem.excludedRowIds)) {
      if (!validRowIds.has(rowId)) {
        mem.excludedRowIds.delete(rowId);
      }
    }

    if (mem.excludedRowIds.size === 0) {
      return { matrix, includedIds: null as Set<string> | null };
    }

    const includedIds = new Set<string>(
      matrix.rows.filter((r) => !mem.excludedRowIds.has(r.id)).map((r) => r.id)
    );
    return { matrix, includedIds };
  }

  private renderDom(state: NutrientSpreadsheetState, mem: SheetTabMemory): void {
    if (!this.containerEl || !state.date || !state.tabId) return;
    const date = state.date;
    const dateLabel = formatShortDisplayDate(date);
    const { matrix, includedIds } = this.computeMatrix(state, mem);
    const totalCount = matrix.rows.length;
    const includedCount = includedIds ? includedIds.size : totalCount;
    const hasExcluded = includedCount < totalCount;

    const orderedGroups = getOrderedNutrientGroups(state.groupOrder);
    const scopeOptionsHtml = [
      ...orderedGroups.map(
        (g) =>
          `<option value="${escapeHtml(g.id)}"${mem.scope === g.id ? ' selected' : ''}>${escapeHtml(g.label)}</option>`
      ),
      `<option value="all"${mem.scope === 'all' ? ' selected' : ''}>All Nutrients</option>`,
    ].join('');

    const subtitleParts = [
      ...(state.selectionLabel ? [state.selectionLabel] : []),
      `${totalCount} ${mem.mode === 'grouped' ? (totalCount === 1 ? 'food' : 'foods') : totalCount === 1 ? 'serving' : 'servings'}`,
      `${matrix.nutrients.length} ${matrix.nutrients.length === 1 ? 'nutrient' : 'nutrients'}`,
    ];
    if (hasExcluded) {
      subtitleParts.push(`What-if active: ${includedCount} of ${totalCount} included`);
    }
    if (matrix.missingFoodIds.length > 0) {
      subtitleParts.push(`${matrix.missingFoodIds.length} unavailable`);
    }

    const statusBarHtml = mem.statusHtml
      ? `<div class="sc-ns-status-bar" role="status" aria-live="polite"><span>${mem.statusHtml}</span><button type="button" class="sc-ns-btn" data-ns-action="clear-status">Dismiss</button></div>`
      : '';

    this.containerEl.innerHTML = `
      <header class="sc-ns-header">
        <div>
          <h2 class="sc-ns-title">${escapeHtml(matrix.label)} Spreadsheet — ${escapeHtml(dateLabel)}</h2>
          <div class="sc-ns-subtitle">${escapeHtml(subtitleParts.join(' · '))}</div>
        </div>
        <div class="sc-ns-actions">
          <button type="button" class="sc-ns-btn sc-ns-btn-green" data-ns-action="create-gsheet"${mem.creatingGoogleSheet ? ' disabled' : ''}>${mem.creatingGoogleSheet ? 'Creating…' : 'Create in Google Sheets'}</button>
          <button type="button" class="sc-ns-btn" data-ns-action="download-xlsx">Download .xlsx</button>
          <button type="button" class="sc-ns-btn sc-ns-btn-primary" data-ns-action="open-day">Day View</button>
          <button type="button" class="sc-ns-btn" data-ns-action="close">Close</button>
        </div>
      </header>

      <div class="sc-ns-toolbar">
        <div class="sc-ns-toolbar-group">
          <select class="sc-ns-select" data-ns-scope aria-label="Nutrient group">
            ${scopeOptionsHtml}
          </select>

          <div class="sc-ns-segmented" role="group" aria-label="Grouping mode">
            <button type="button" class="sc-ns-seg-btn${mem.mode === 'grouped' ? ' is-active' : ''}" aria-pressed="${mem.mode === 'grouped' ? 'true' : 'false'}" data-ns-mode="grouped">Grouped</button>
            <button type="button" class="sc-ns-seg-btn${mem.mode === 'servings' ? ' is-active' : ''}" aria-pressed="${mem.mode === 'servings' ? 'true' : 'false'}" data-ns-mode="servings">Servings</button>
          </div>

          <div class="sc-ns-segmented" role="group" aria-label="Display values">
            <button type="button" class="sc-ns-seg-btn${mem.valueMode === 'amount' ? ' is-active' : ''}" aria-pressed="${mem.valueMode === 'amount' ? 'true' : 'false'}" data-ns-value-mode="amount">Amount</button>
            <button type="button" class="sc-ns-seg-btn${mem.valueMode === 'percentTotal' ? ' is-active' : ''}" aria-pressed="${mem.valueMode === 'percentTotal' ? 'true' : 'false'}" data-ns-value-mode="percentTotal">% Total</button>
            <button type="button" class="sc-ns-seg-btn${mem.valueMode === 'percentRda' ? ' is-active' : ''}" aria-pressed="${mem.valueMode === 'percentRda' ? 'true' : 'false'}" data-ns-value-mode="percentRda">% RDA</button>
          </div>
        </div>

        <div class="sc-ns-toolbar-group">
          ${
            hasExcluded
              ? '<button type="button" class="sc-ns-btn" data-ns-action="select-all">Select all foods</button>'
              : ''
          }
          <input
            type="text"
            class="sc-ns-filter"
            data-ns-filter
            placeholder="Filter foods…"
            aria-label="Filter foods"
            value="${escapeHtml(mem.filterQuery)}"
          />
        </div>
      </div>

      ${statusBarHtml}

      <div class="sc-ns-grid-wrap" data-ns-grid-wrap>
        ${this.buildGridHtml(state, matrix, mem)}
      </div>
    `;

    this.bindEvents(state, mem);
    this.restoreScroll(mem);
  }

  private buildGridHtml(
    state: NutrientSpreadsheetState,
    matrix: ReturnType<typeof computeNutrientGroupMatrix>,
    mem: SheetTabMemory
  ): string {
    if (state.loading && matrix.rows.length === 0) {
      return '<div class="sc-ns-empty">Loading nutrient data for this day…</div>';
    }
    if (matrix.nutrients.length === 0) {
      return '<div class="sc-ns-empty">No nutrients are enabled for this group. Enable nutrients in Preferences → Nutrients.</div>';
    }
    if (matrix.rows.length === 0) {
      return '<div class="sc-ns-empty">No foods with nutrient data logged for this day.</div>';
    }

    const filteredRows = filterNutrientMatrixRows(matrix.rows, mem.filterQuery);
    if (filteredRows.length === 0) {
      return `<div class="sc-ns-empty">No foods match “${escapeHtml(mem.filterQuery)}”.</div>`;
    }

    const sortedRows = sortNutrientMatrixRows(filteredRows, mem.sortKey, mem.sortDir);
    const secondColLabel = mem.mode === 'grouped' ? 'Servings' : 'Time';
    const allChecked = mem.excludedRowIds.size === 0;

    const arrowFor = (key: NutrientSheetSortKey): string =>
      mem.sortKey === key ? (mem.sortDir === 'desc' ? ' ▼' : ' ▲') : '';

    const nutrientHeadersHtml = matrix.nutrients
      .map((n) => {
        const isSorted = mem.sortKey === n.key;
        const unitLabel =
          mem.valueMode === 'amount'
            ? n.unit
            : mem.valueMode === 'percentTotal'
              ? '% total'
              : '% RDA';
        return `
          <th class="${isSorted ? 'sc-ns-sort-highlight' : ''}">
            <button type="button" class="sc-ns-sort-btn" data-ns-sort="${escapeHtml(n.key)}" title="Sort by ${escapeHtml(n.name)}">
              <span>${escapeHtml(n.name)}${arrowFor(n.key)}</span>
              <span class="sc-ns-col-unit">${escapeHtml(unitLabel)}</span>
            </button>
          </th>
        `;
      })
      .join('');

    const bodyRowsHtml = sortedRows
      .map((row) => {
        const isExcluded = mem.excludedRowIds.has(row.id);
        const secondVal =
          mem.mode === 'grouped' ? String(row.servingCount) : row.times[0] || '—';
        const cellsHtml = matrix.nutrients
          .map((n) => {
            const { text, isZero } = formatCellValue(
              row.values[n.key] ?? 0,
              n,
              mem.valueMode
            );
            const classes = ['sc-ns-num'];
            if (isZero) classes.push('sc-ns-zero');
            if (mem.sortKey === n.key) classes.push('sc-ns-sort-highlight');
            return `<td class="${classes.join(' ')}">${escapeHtml(text)}</td>`;
          })
          .join('');

        return `
          <tr class="${isExcluded ? 'is-excluded' : ''}">
            <td class="is-sticky-check">
              <input
                type="checkbox"
                data-ns-row-toggle="${escapeHtml(row.id)}"
                aria-label="Include ${escapeHtml(row.foodName)} in totals"
                ${isExcluded ? '' : 'checked'}
              />
            </td>
            <td class="is-sticky-food" title="${escapeHtml(row.foodName)}">${escapeHtml(row.foodName)}</td>
            <td class="sc-ns-num">${escapeHtml(secondVal)}</td>
            <td class="sc-ns-num${mem.sortKey === 'grams' ? ' sc-ns-sort-highlight' : ''}">${escapeHtml(formatGrams(row.grams))} g</td>
            ${cellsHtml}
          </tr>
        `;
      })
      .join('');

    const totalCellsHtml = matrix.nutrients
      .map((n) => {
        const display =
          mem.valueMode === 'percentTotal'
            ? n.amount > 1e-9
              ? '100%'
              : '—'
            : mem.valueMode === 'percentRda'
              ? formatNutrientPercent(n.percentRda)
              : `${formatNutrientQuantity(n.amount)} ${n.unit}`;
        return `<td>${escapeHtml(display)}</td>`;
      })
      .join('');

    const rdaCellsHtml = matrix.nutrients
      .map((n) =>
        `<td>${n.rda !== null ? `${escapeHtml(formatNutrientQuantity(n.rda))} ${escapeHtml(n.unit)}` : '—'}</td>`
      )
      .join('');

    const pctRdaCellsHtml = matrix.nutrients
      .map((n) => {
        const cls =
          n.status === 'overMax'
            ? ' class="sc-ns-pct-over"'
            : n.status === 'met'
              ? ' class="sc-ns-pct-met"'
              : '';
        return `<td${cls}>${escapeHtml(formatNutrientPercent(n.percentRda))}</td>`;
      })
      .join('');

    const hasAnyMax = matrix.nutrients.some((n) => n.max !== null);
    const maxRowHtml = hasAnyMax
      ? `
        <tr class="sc-ns-foot-sub">
          <td class="is-sticky-check"></td>
          <td class="is-sticky-food">Maximum</td>
          <td></td>
          <td></td>
          ${matrix.nutrients
            .map(
              (n) =>
                `<td>${n.max !== null ? `${escapeHtml(formatNutrientQuantity(n.max))} ${escapeHtml(n.unit)}` : '—'}</td>`
            )
            .join('')}
        </tr>
      `
      : '';

    const includedCount = matrix.rows.length - mem.excludedRowIds.size;

    return `
      <table class="sc-ns-table">
        <thead>
          <tr>
            <th class="is-sticky-check">
              <input type="checkbox" data-ns-toggle-all aria-label="Toggle all foods" ${allChecked ? 'checked' : ''} />
            </th>
            <th class="is-sticky-food is-left">
              <button type="button" class="sc-ns-sort-btn is-left" data-ns-sort="food">
                <span>Food${arrowFor('food')}</span>
                <span class="sc-ns-col-unit">Uncheck for what-if</span>
              </button>
            </th>
            <th>${escapeHtml(secondColLabel)}</th>
            <th class="${mem.sortKey === 'grams' ? 'sc-ns-sort-highlight' : ''}">
              <button type="button" class="sc-ns-sort-btn" data-ns-sort="grams">
                <span>Weight${arrowFor('grams')}</span>
                <span class="sc-ns-col-unit">g</span>
              </button>
            </th>
            ${nutrientHeadersHtml}
          </tr>
        </thead>
        <tbody>
          ${bodyRowsHtml}
        </tbody>
        <tfoot>
          <tr>
            <td class="is-sticky-check"></td>
            <td class="is-sticky-food">Total (${includedCount} included)</td>
            <td></td>
            <td>${escapeHtml(formatGrams(matrix.totalGrams))} g</td>
            ${totalCellsHtml}
          </tr>
          <tr class="sc-ns-foot-sub">
            <td class="is-sticky-check"></td>
            <td class="is-sticky-food">Daily Target (RDA)</td>
            <td></td>
            <td></td>
            ${rdaCellsHtml}
          </tr>
          <tr>
            <td class="is-sticky-check"></td>
            <td class="is-sticky-food">% of RDA</td>
            <td></td>
            <td></td>
            ${pctRdaCellsHtml}
          </tr>
          ${maxRowHtml}
        </tfoot>
      </table>
    `;
  }

  private bindEvents(state: NutrientSpreadsheetState, mem: SheetTabMemory): void {
    if (!this.containerEl || !state.date || !state.tabId) return;
    const date = state.date;
    const tabId = state.tabId;

    const scopeSelect = this.containerEl.querySelector<HTMLSelectElement>('[data-ns-scope]');
    scopeSelect?.addEventListener('change', () => {
      mem.scope = scopeSelect.value as NutrientGroupId | 'all';
      mem.statusHtml = '';
      this.renderDom(state, mem);
    });

    for (const btn of Array.from(
      this.containerEl.querySelectorAll<HTMLButtonElement>('[data-ns-mode]')
    )) {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.nsMode === 'servings' ? 'servings' : 'grouped';
        if (nextMode !== mem.mode) {
          mem.mode = nextMode;
          mem.excludedRowIds.clear();
          mem.statusHtml = '';
          this.renderDom(state, mem);
        }
      });
    }

    for (const btn of Array.from(
      this.containerEl.querySelectorAll<HTMLButtonElement>('[data-ns-value-mode]')
    )) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.nsValueMode as NutrientSheetValueMode | undefined;
        if (next && next !== mem.valueMode) {
          mem.valueMode = next;
          this.renderDom(state, mem);
        }
      });
    }

    const filterInput = this.containerEl.querySelector<HTMLInputElement>('[data-ns-filter]');
    filterInput?.addEventListener('input', () => {
      this.captureCurrentScroll();
      mem.filterQuery = filterInput.value;
      const gridWrap = this.containerEl?.querySelector<HTMLElement>('[data-ns-grid-wrap]');
      if (gridWrap) {
        const { matrix } = this.computeMatrix(state, mem);
        gridWrap.innerHTML = this.buildGridHtml(state, matrix, mem);
        this.restoreScroll(mem);
      }
    });

    for (const btn of Array.from(
      this.containerEl.querySelectorAll<HTMLButtonElement>('[data-ns-action]')
    )) {
      btn.addEventListener('click', () => {
        const action = btn.dataset.nsAction;
        if (action === 'open-day') {
          this.callbacks?.onOpenDayView(date);
        } else if (action === 'close') {
          this.callbacks?.onCloseTab(tabId);
        } else if (action === 'select-all') {
          mem.excludedRowIds.clear();
          this.renderDom(state, mem);
        } else if (action === 'clear-status') {
          mem.statusHtml = '';
          this.renderDom(state, mem);
        } else if (action === 'download-xlsx') {
          this.handleDownloadXlsx(state, mem);
        } else if (action === 'create-gsheet') {
          void this.handleCreateGoogleSheet(state, mem);
        }
      });
    }

    const gridWrap = this.containerEl.querySelector<HTMLElement>('[data-ns-grid-wrap]');
    if (gridWrap) {
      this.bindGridEvents(gridWrap, state, mem);
      gridWrap.addEventListener(
        'scroll',
        () => {
          if (this.activeTabId === tabId) {
            mem.scrollTop = gridWrap.scrollTop;
            mem.scrollLeft = gridWrap.scrollLeft;
          }
        },
        { passive: true }
      );
    }
  }

  private bindGridEvents(
    gridWrap: HTMLElement,
    state: NutrientSpreadsheetState,
    mem: SheetTabMemory
  ): void {
    // Delegate header sort clicks and checkbox toggles on gridWrap so filtering never rebinds listeners
    gridWrap.addEventListener('click', (ev) => {
      const target = ev.target as Element | null;
      const sortBtn = target?.closest<HTMLButtonElement>('[data-ns-sort]');
      if (!sortBtn) return;
      const key = sortBtn.dataset.nsSort;
      if (!key) return;
      this.captureCurrentScroll();
      if (mem.sortKey === key) {
        mem.sortDir = mem.sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        mem.sortKey = key;
        mem.sortDir = key === 'food' ? 'asc' : 'desc';
      }
      this.renderDom(state, mem);
    });

    gridWrap.addEventListener('change', (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLInputElement)) return;

      if (target.hasAttribute('data-ns-toggle-all')) {
        this.captureCurrentScroll();
        if (target.checked) {
          mem.excludedRowIds.clear();
        } else {
          const { matrix } = this.computeMatrix(state, mem);
          for (const row of matrix.rows) {
            mem.excludedRowIds.add(row.id);
          }
        }
        this.renderDom(state, mem);
        return;
      }

      const rowId = target.dataset.nsRowToggle;
      if (!rowId) return;
      this.captureCurrentScroll();
      if (target.checked) {
        mem.excludedRowIds.delete(rowId);
      } else {
        mem.excludedRowIds.add(rowId);
      }
      this.renderDom(state, mem);
    });
  }

  private handleDownloadXlsx(state: NutrientSpreadsheetState, mem: SheetTabMemory): void {
    if (!state.date) return;
    const dateLabel = formatShortDisplayDate(state.date);
    const isoDate = toIsoDateKey(state.date);
    const { matrix, includedIds } = this.computeMatrix(state, mem);
    const bytes = buildNutrientWorkbookXlsx({
      dateLabel,
      matrix,
      includedRowIds: includedIds,
    });
    const fileName = formatNutrientExportFileName(isoDate, matrix.label, 'xlsx');
    downloadXlsxBytes(bytes, fileName);
    mem.statusHtml = `Downloaded ${escapeHtml(fileName)} with live Excel formulas (=SUM and % of RDA).`;
    this.renderDom(state, mem);
  }

  private async handleCreateGoogleSheet(
    state: NutrientSpreadsheetState,
    mem: SheetTabMemory
  ): Promise<void> {
    if (!state.date || mem.creatingGoogleSheet) return;
    const dateLabel = formatShortDisplayDate(state.date);
    const isoDate = toIsoDateKey(state.date);
    const { matrix, includedIds } = this.computeMatrix(state, mem);
    const xlsxBytes = buildNutrientWorkbookXlsx({
      dateLabel,
      matrix,
      includedRowIds: includedIds,
    });
    const tsv = buildNutrientGroupMatrixTsv(matrix, dateLabel, mem.valueMode, includedIds);
    const title = formatGoogleSheetTitle(matrix.label, isoDate);

    if (!this.callbacks?.onCreateGoogleSheet) {
      try {
        await navigator.clipboard.writeText(tsv);
        mem.statusHtml =
          'Copied spreadsheet TSV to clipboard — paste with Ctrl+V into <a class="sc-ns-status-link" href="https://sheets.new" target="_blank" rel="noopener noreferrer">sheets.new ↗</a>';
      } catch {
        mem.statusHtml = 'Clipboard access blocked. Use Download .xlsx instead.';
      }
      if (
        state.tabId &&
        this.activeTabId === state.tabId &&
        this.tabStates.get(state.tabId) === mem &&
        this.lastState
      ) {
        this.renderDom(this.lastState, mem);
      }
      return;
    }

    mem.creatingGoogleSheet = true;
    mem.statusHtml = 'Creating Google Sheet…';
    this.renderDom(state, mem);

    try {
      const result = await this.callbacks.onCreateGoogleSheet({ title, xlsxBytes, tsv });
      const safeUrl = sanitizeGoogleSheetsWebViewLink(result.url);
      const linkHtml = safeUrl
        ? ` <a class="sc-ns-status-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Open Google Sheet ↗</a>`
        : '';
      mem.statusHtml = `${escapeHtml(result.message)}${linkHtml}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      mem.statusHtml = `Could not create Google Sheet: ${escapeHtml(msg)}`;
    } finally {
      mem.creatingGoogleSheet = false;
      if (
        state.tabId &&
        this.activeTabId === state.tabId &&
        this.tabStates.get(state.tabId) === mem &&
        this.lastState
      ) {
        this.renderDom(this.lastState, mem);
      }
    }
  }

  private captureCurrentScroll(): void {
    if (!this.containerEl || this.containerEl.style.display === 'none' || !this.activeTabId) {
      return;
    }
    const mem = this.tabStates.get(this.activeTabId);
    const gridWrap = this.containerEl.querySelector<HTMLElement>('[data-ns-grid-wrap]');
    if (mem && gridWrap) {
      mem.scrollTop = gridWrap.scrollTop;
      mem.scrollLeft = gridWrap.scrollLeft;
    }
  }

  private restoreScroll(mem: SheetTabMemory): void {
    const gridWrap = this.containerEl?.querySelector<HTMLElement>('[data-ns-grid-wrap]');
    if (!gridWrap) return;
    const apply = (): void => {
      gridWrap.scrollTop = mem.scrollTop;
      gridWrap.scrollLeft = mem.scrollLeft;
    };
    apply();
    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function' &&
      (mem.scrollTop > 0 || mem.scrollLeft > 0)
    ) {
      window.requestAnimationFrame(() => apply());
    }
  }
}
