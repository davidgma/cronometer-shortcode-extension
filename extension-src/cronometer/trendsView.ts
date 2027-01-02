// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Full-panel Workbench Trends View displaying multi-day calorie/macro KPIs,
 * 87-nutrient daily averages with target adherence badges, an interactive nutrient
 * drill-down drawer (range-wide top food contributors + per-day breakdown), and a
 * clickable day-by-day summary table that jumps straight into any day's Day View.
 * Docs:
 * - MDN ResizeObserver: https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver
 * - MDN CSS Custom Properties: https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate, parseIsoDateKey, toIsoDateKey } from './calendarPanel.ts';
import {
  computeNutrientMasonryColumnCount,
  packNutrientCardsIntoColumns,
} from './dayViewNutrients.ts';
import {
  formatNutrientPercent,
  formatNutrientQuantity,
  ParsedDayInfoResponse,
} from './nutrientEngine.ts';
import {
  CreateGoogleSheetHandler,
  downloadXlsxBytes,
} from './nutrientSpreadsheetExporter.ts';
import { BiometricCatalogData } from './rpc/biometricRpc.ts';
import {
  BiometricTrendSeries,
  buildBiometricTrendChartSvg,
  buildCaloriesMacrosChartSvg,
  buildNutrientDrilldownChartSvg,
  buildTrendsChartsCss,
  CaloriesChartMode,
  extractBiometricTrendSeries,
} from './trendsCharts.ts';
import {
  ComputedRangeNutrientRow,
  computeRangeNutrientContributors,
  RangeNutrientDrilldownResult,
  RangeTrendsComputation,
  TRENDS_SOFT_WARN_DAYS,
  TrendsPresetId,
} from './trendsEngine.ts';
import {
  buildTrendsSummaryTsv,
  buildTrendsWorkbookXlsx,
  formatTrendsExportFileName,
  formatTrendsGoogleSheetTitle,
} from './trendsExporter.ts';
import { DayViewNutrientPreferences, ThemeMode, ToastTone } from './types.ts';
import { MENU_BAR_HEIGHT, STATUS_BAR_HEIGHT, TAB_BAR_HEIGHT } from './workbenchShell.ts';

export interface TrendsLoadingProgress {
  phase: 'days' | 'profiles';
  completed: number;
  total: number;
  cachedHits: number;
}

export interface TrendsViewRenderState {
  visible: boolean;
  tabId: string | null;
  leftOffset: number;
  rightOffset?: number;
  theme: ThemeMode;
  start: CalendarDate | null;
  end: CalendarDate | null;
  totalDays: number;
  includeEmptyDays: boolean;
  loading: boolean;
  progress: TrendsLoadingProgress | null;
  cachedDayHits: number;
  liveDayFetches: number;
  error: string | null;
  computation: RangeTrendsComputation | null;
  entriesByIso: ReadonlyMap<string, ParsedDayInfoResponse>;
  profilesById: ReadonlyMap<number, CachedFoodNutrientProfile>;
  biometricCatalog?: BiometricCatalogData | null;
  nutrientPrefs: DayViewNutrientPreferences;
}

export interface TrendsViewCallbacks {
  onToggleIncludeEmptyDays(tabId: string, includeEmptyDays: boolean): void;
  onRefreshRange(tabId: string): void;
  onCancelLoad(tabId: string): void;
  onOpenPreset(preset: TrendsPresetId): void;
  onOpenCustomRange?(start: CalendarDate, end: CalendarDate): void;
  onOpenDayView(date: CalendarDate): void;
  onCreateGoogleSheet?: CreateGoogleSheetHandler;
  onShowToast?(message: string, tone?: ToastTone, duration?: number): void;
}

export interface TrendsViewPort {
  mount(callbacks: TrendsViewCallbacks): void;
  render(state: TrendsViewRenderState): void;
  clearTabState(tabId: string): void;
  clearAllTabStates(): void;
  dispose(): void;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatShortDate(date: CalendarDate): string {
  const monthLabel = MONTH_SHORT_NAMES[date.month - 1] ?? String(date.month);
  return `${date.day} ${monthLabel} ${date.year}`;
}

function formatDayRowDate(date: CalendarDate): string {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day));
  const wd = WEEKDAY_SHORT[utc.getUTCDay()] ?? '';
  const monthLabel = MONTH_SHORT_NAMES[date.month - 1] ?? String(date.month);
  return `${wd}, ${date.day} ${monthLabel}`;
}

const WHOLE_NUMBER_FMT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const ONE_DEC_INT_FMT = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const ONE_DEC_FMT = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

function formatWholeNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return WHOLE_NUMBER_FMT.format(Math.round(value));
}

function formatOneDecimal(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? ONE_DEC_INT_FMT.format(rounded) : ONE_DEC_FMT.format(rounded);
}

function buildTrendsViewCss(): string {
  return `
    #cronometer-wb-trends-view {
      --tr-bg: #f8fafc;
      --tr-surface: #ffffff;
      --tr-panel: #f1f5f9;
      --tr-border: #e2e8f0;
      --tr-border-strong: #cbd5e1;
      --tr-text: #1e293b;
      --tr-text-strong: #0f172a;
      --tr-muted: #64748b;
      --tr-row-hover: #eff6ff;
      --tr-blue: #2563eb;
      --tr-blue-tint: rgba(37, 99, 235, 0.1);
      --tr-blue-border: rgba(37, 99, 235, 0.35);
      --tr-green: #16a34a;
      --tr-green-tint: rgba(22, 163, 74, 0.12);
      --tr-green-border: rgba(22, 163, 74, 0.35);
      --tr-red: #dc2626;
      --tr-red-tint: rgba(220, 38, 38, 0.12);
      --tr-red-border: rgba(220, 38, 38, 0.35);
      --tr-bar-track: #e2e8f0;
      --tr-bar-under: #94a3b8;
      --tr-bar-met: #16a34a;
      --tr-bar-over: #dc2626;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      color: var(--tr-text);
      background-color: var(--tr-bg);
      box-sizing: border-box;
      overflow-y: auto;
      overflow-x: hidden;
    }

    #cronometer-wb-trends-view[data-theme="dark"] {
      --tr-bg: #0f172a;
      --tr-surface: #1e293b;
      --tr-panel: #162032;
      --tr-border: #334155;
      --tr-border-strong: #475569;
      --tr-text: #e2e8f0;
      --tr-text-strong: #f8fafc;
      --tr-muted: #94a3b8;
      --tr-row-hover: rgba(59, 130, 246, 0.14);
      --tr-blue: #3b82f6;
      --tr-blue-tint: rgba(59, 130, 246, 0.16);
      --tr-blue-border: rgba(59, 130, 246, 0.45);
      --tr-green: #22c55e;
      --tr-green-tint: rgba(34, 197, 94, 0.16);
      --tr-green-border: rgba(34, 197, 94, 0.45);
      --tr-red: #ef4444;
      --tr-red-tint: rgba(239, 68, 68, 0.16);
      --tr-red-border: rgba(239, 68, 68, 0.45);
      --tr-bar-track: #0f172a;
      --tr-bar-under: #64748b;
      --tr-bar-met: #22c55e;
      --tr-bar-over: #ef4444;
    }

    .sc-tr-shell {
      max-width: 1480px;
      margin: 0 auto;
      padding: 16px 20px 36px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      box-sizing: border-box;
    }

    .sc-tr-header {
      background-color: var(--tr-surface);
      border: 1px solid var(--tr-border-strong);
      border-radius: 8px;
      padding: 12px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .sc-tr-title-group {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 220px;
    }

    .sc-tr-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: var(--tr-text-strong);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-tr-subtitle {
      font-size: 12px;
      color: var(--tr-muted);
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .sc-tr-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      border-radius: 5px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--tr-blue-tint);
      color: var(--tr-blue);
      border: 1px solid var(--tr-blue-border);
    }

    .sc-tr-badge.is-green {
      background-color: var(--tr-green-tint);
      color: var(--tr-green);
      border-color: var(--tr-green-border);
    }

    .sc-tr-badge.is-red {
      background-color: var(--tr-red-tint);
      color: var(--tr-red);
      border-color: var(--tr-red-border);
    }

    .sc-tr-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-tr-presets {
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--tr-border-strong);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--tr-panel);
    }

    .sc-tr-preset-btn {
      border: none;
      border-right: 1px solid var(--tr-border);
      background: transparent;
      color: var(--tr-text);
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.12s ease, color 0.12s ease;
    }

    .sc-tr-preset-btn:last-child {
      border-right: none;
    }

    .sc-tr-preset-btn:hover {
      background-color: var(--tr-blue-tint);
      color: var(--tr-blue);
    }

    .sc-tr-toggle-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 6px;
      border: 1px solid var(--tr-border-strong);
      background-color: var(--tr-panel);
      font-size: 12px;
      font-weight: 500;
      color: var(--tr-text);
      cursor: pointer;
    }

    .sc-tr-btn {
      border: 1px solid var(--tr-blue-border);
      background-color: var(--tr-blue-tint);
      color: var(--tr-blue);
      border-radius: 6px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.12s ease, border-color 0.12s ease;
    }

    .sc-tr-btn:hover:not(:disabled) {
      border-color: var(--tr-blue);
    }

    .sc-tr-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .sc-tr-preset-btn:focus-visible,
    .sc-tr-btn:focus-visible {
      outline: 2px solid var(--tr-blue);
      outline-offset: 2px;
    }

    .sc-tr-btn.is-danger {
      border-color: var(--tr-red-border);
      background-color: var(--tr-red-tint);
      color: var(--tr-red);
    }

    .sc-tr-notice {
      border-radius: 7px;
      padding: 9px 12px;
      font-size: 12px;
      line-height: 1.45;
      border: 1px solid var(--tr-blue-border);
      background-color: var(--tr-blue-tint);
      color: var(--tr-text-strong);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .sc-tr-notice.is-error {
      border-color: var(--tr-red-border);
      background-color: var(--tr-red-tint);
      color: var(--tr-red);
    }

    .sc-tr-progress-card {
      background-color: var(--tr-surface);
      border: 1px solid var(--tr-border-strong);
      border-radius: 8px;
      padding: 12px 16px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-tr-progress-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--tr-text-strong);
    }

    .sc-tr-progress-track {
      height: 8px;
      border-radius: 999px;
      background-color: var(--tr-bar-track);
      overflow: hidden;
    }

    .sc-tr-progress-fill {
      height: 100%;
      background-color: var(--tr-blue);
      transition: width 0.16s ease;
    }

    .sc-tr-kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 12px;
      font-variant-numeric: tabular-nums;
    }

    .sc-tr-kpi-card {
      background-color: var(--tr-surface);
      border: 1px solid var(--tr-border-strong);
      border-radius: 8px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sc-tr-kpi-label {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--tr-muted);
    }

    .sc-tr-kpi-value {
      font-size: 20px;
      font-weight: 700;
      color: var(--tr-text-strong);
      line-height: 1.2;
    }

    .sc-tr-kpi-sub {
      font-size: 11.5px;
      color: var(--tr-muted);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-tr-macro-bar {
      display: flex;
      height: 7px;
      border-radius: 999px;
      overflow: hidden;
      background-color: var(--tr-bar-track);
      margin-top: 4px;
    }

    .sc-tr-macro-fat { background-color: #dc2626; }
    .sc-tr-macro-carbs { background-color: #2563eb; }
    .sc-tr-macro-protein { background-color: #16a34a; }

    .sc-tr-section {
      background-color: var(--tr-surface);
      border: 1px solid var(--tr-border-strong);
      border-radius: 8px;
      overflow: hidden;
    }

    .sc-tr-section-head {
      background-color: var(--tr-panel);
      border-bottom: 1px solid var(--tr-border);
      padding: 9px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .sc-tr-section-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--tr-text-strong);
      margin: 0;
    }

    .sc-tr-section-hint {
      font-size: 11.5px;
      color: var(--tr-muted);
    }

    .sc-tr-nutrients-wrap {
      display: flex;
      flex-direction: row;
      align-items: flex-start;
      gap: 14px;
      padding: 12px;
      overflow-x: auto;
      font-variant-numeric: tabular-nums;
    }

    .sc-tr-nutrient-col {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 14px;
      flex: 1 1 0;
      min-width: 300px;
    }

    .sc-tr-nutrient-card {
      border: 1px solid var(--tr-border-strong);
      border-radius: 7px;
      background-color: var(--tr-surface);
      overflow-x: auto;
    }

    .sc-tr-nutrient-card-head {
      background-color: var(--tr-panel);
      border-bottom: 1px solid var(--tr-border);
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      color: var(--tr-text-strong);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .sc-tr-nutrient-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11.5px;
      line-height: 1.35;
      font-variant-numeric: tabular-nums;
    }

    .sc-tr-nutrient-table tbody tr {
      border-bottom: 1px solid var(--tr-border);
      cursor: pointer;
      transition: background-color 0.1s ease;
    }

    .sc-tr-nutrient-table tbody tr:last-child {
      border-bottom: none;
    }

    .sc-tr-nutrient-table tbody tr:hover,
    .sc-tr-nutrient-table tbody tr.is-selected {
      background-color: var(--tr-row-hover);
    }

    .sc-tr-nutrient-table tbody tr:focus-visible {
      outline: 2px solid var(--tr-blue);
      outline-offset: -2px;
    }

    .sc-tr-nut-name {
      padding: 4px 8px 4px 10px;
      white-space: nowrap;
      width: 100%;
      color: var(--tr-text);
    }

    .sc-tr-nut-name.is-root {
      font-weight: 600;
      color: var(--tr-text-strong);
    }

    .sc-tr-nut-qty {
      padding: 4px 7px;
      text-align: right;
      white-space: nowrap;
      color: var(--tr-text-strong);
      font-weight: 500;
    }

    .sc-tr-nut-bar-cell {
      padding: 4px 6px;
      width: 68px;
      min-width: 68px;
    }

    .sc-tr-nut-bar-track {
      height: 7px;
      border-radius: 4px;
      background-color: var(--tr-bar-track);
      overflow: hidden;
    }

    .sc-tr-nut-bar-fill {
      height: 100%;
      border-radius: 4px;
    }

    .sc-tr-nut-bar-fill.is-under { background-color: var(--tr-bar-under); }
    .sc-tr-nut-bar-fill.is-met { background-color: var(--tr-bar-met); }
    .sc-tr-nut-bar-fill.is-over { background-color: var(--tr-bar-over); }
    .sc-tr-nut-bar-fill.is-none { background-color: transparent; }

    .sc-tr-nut-pct {
      padding: 4px 6px;
      text-align: right;
      white-space: nowrap;
      font-weight: 600;
      min-width: 38px;
    }

    .sc-tr-nut-pct.is-met { color: var(--tr-green); }
    .sc-tr-nut-pct.is-over { color: var(--tr-red); }
    .sc-tr-nut-pct.is-under { color: var(--tr-muted); }

    .sc-tr-nut-adherence {
      padding: 4px 9px 4px 4px;
      text-align: right;
      white-space: nowrap;
      font-size: 10.5px;
      color: var(--tr-muted);
    }

    .sc-tr-nut-adherence.is-over {
      color: var(--tr-red);
      font-weight: 600;
    }

    .sc-tr-drilldown {
      background-color: var(--tr-surface);
      border: 2px solid var(--tr-blue-border);
      border-radius: 8px;
      overflow: hidden;
    }

    .sc-tr-drilldown-head {
      background-color: var(--tr-blue-tint);
      border-bottom: 1px solid var(--tr-blue-border);
      padding: 10px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .sc-tr-drilldown-grid {
      display: grid;
      grid-template-columns: minmax(280px, 1.35fr) minmax(240px, 1fr);
      gap: 0;
    }

    @media (max-width: 900px) {
      .sc-tr-drilldown-grid {
        grid-template-columns: 1fr;
      }
    }

    .sc-tr-drilldown-pane {
      padding: 12px 14px;
      max-height: 360px;
      overflow-y: auto;
      border-right: 1px solid var(--tr-border);
    }

    .sc-tr-drilldown-pane:last-child {
      border-right: none;
    }

    .sc-tr-pane-heading {
      font-size: 12px;
      font-weight: 700;
      color: var(--tr-text-strong);
      margin: 0 0 8px 0;
    }

    .sc-tr-data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }

    .sc-tr-data-table th {
      text-align: left;
      padding: 6px 8px;
      font-size: 11px;
      font-weight: 600;
      color: var(--tr-muted);
      border-bottom: 1px solid var(--tr-border-strong);
      background-color: var(--tr-panel);
      position: sticky;
      top: 0;
    }

    .sc-tr-data-table th.is-num,
    .sc-tr-data-table td.is-num {
      text-align: right;
      white-space: nowrap;
    }

    .sc-tr-data-table td {
      padding: 6px 8px;
      border-bottom: 1px solid var(--tr-border);
      color: var(--tr-text);
    }

    .sc-tr-data-table tbody tr:last-child td {
      border-bottom: none;
    }

    .sc-tr-data-table tbody tr.is-clickable {
      cursor: pointer;
    }

    .sc-tr-data-table tbody tr.is-clickable:hover {
      background-color: var(--tr-row-hover);
    }

    .sc-tr-data-table tbody tr.is-clickable:focus-visible {
      outline: 2px solid var(--tr-blue);
      outline-offset: -2px;
    }

    .sc-tr-data-table tbody tr.is-empty-day td {
      color: var(--tr-muted);
      opacity: 0.78;
    }

    .sc-tr-day-link {
      color: var(--tr-blue);
      font-weight: 600;
    }

    .sc-tr-empty-state {
      padding: 28px 18px;
      text-align: center;
      color: var(--tr-muted);
      font-size: 13px;
    }
  ` + buildTrendsChartsCss();
}

export class CronometerTrendsView implements TrendsViewPort {
  private callbacks: TrendsViewCallbacks | null = null;
  private rootEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastState: TrendsViewRenderState | null = null;
  private availableWidthPx = 1100;

  private readonly scrollTopByTab = new Map<string, number>();
  private readonly selectedNutrientByTab = new Map<string, string>();
  private readonly daysTableExpandedByTab = new Map<string, boolean>();
  private readonly caloriesModeByTab = new Map<string, CaloriesChartMode>();
  private readonly showRollingAvgByTab = new Map<string, boolean>();
  private readonly selectedBiometricByTab = new Map<string, string>();
  private readonly creatingGoogleSheetByTab = new Set<string>();

  public mount(callbacks: TrendsViewCallbacks): void {
    this.callbacks = callbacks;

    if (!this.styleEl) {
      const style = document.createElement('style');
      style.id = 'cronometer-wb-trends-view-style';
      style.textContent = buildTrendsViewCss();
      document.head.appendChild(style);
      this.styleEl = style;
    }

    if (!this.rootEl) {
      const root = document.createElement('div');
      root.id = 'cronometer-wb-trends-view';
      Object.assign(root.style, {
        position: 'fixed',
        top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
        bottom: `${STATUS_BAR_HEIGHT}px`,
        left: '0px',
        right: '0px',
        zIndex: '999995',
        display: 'none',
      });

      root.addEventListener('scroll', () => {
        if (this.lastState?.tabId) {
          this.scrollTopByTab.set(this.lastState.tabId, root.scrollTop);
        }
      });

      root.addEventListener('click', (ev) => this.handleClick(ev));
      root.addEventListener('keydown', (ev) => this.handleKeyDown(ev));
      root.addEventListener('change', (ev) => this.handleChange(ev));

      document.body.appendChild(root);
      this.rootEl = root;

      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver((entries) => {
          const width = entries[0]?.contentRect?.width ?? 0;
          if (width > 0 && Math.abs(width - this.availableWidthPx) >= 48) {
            this.availableWidthPx = width;
            if (this.lastState?.visible) {
              this.render(this.lastState);
            }
          }
        });
        this.resizeObserver.observe(root);
      }
    }
  }

  public clearTabState(tabId: string): void {
    this.scrollTopByTab.delete(tabId);
    this.selectedNutrientByTab.delete(tabId);
    this.daysTableExpandedByTab.delete(tabId);
    this.caloriesModeByTab.delete(tabId);
    this.showRollingAvgByTab.delete(tabId);
    this.selectedBiometricByTab.delete(tabId);
    this.creatingGoogleSheetByTab.delete(tabId);
  }

  public clearAllTabStates(): void {
    this.scrollTopByTab.clear();
    this.selectedNutrientByTab.clear();
    this.daysTableExpandedByTab.clear();
    this.caloriesModeByTab.clear();
    this.showRollingAvgByTab.clear();
    this.selectedBiometricByTab.clear();
    this.creatingGoogleSheetByTab.clear();
  }

  public dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.rootEl?.remove();
    this.rootEl = null;
    this.styleEl?.remove();
    this.styleEl = null;
    this.callbacks = null;
    this.lastState = null;
    this.clearAllTabStates();
  }

  public render(state: TrendsViewRenderState): void {
    this.lastState = state;
    if (!this.rootEl) return;

    this.rootEl.dataset.theme = state.theme;
    this.rootEl.style.left = `${state.leftOffset}px`;
    this.rootEl.style.right = `${state.rightOffset ?? 0}px`;
    this.rootEl.style.display = state.visible ? 'block' : 'none';

    if (!state.visible || !state.tabId || !state.start || !state.end) {
      return;
    }

    const measuredWidth = this.rootEl.clientWidth;
    if (measuredWidth > 0) {
      this.availableWidthPx = measuredWidth;
    }

    const tabId = state.tabId;
    const savedScrollTop = this.scrollTopByTab.get(tabId) ?? 0;

    this.rootEl.innerHTML = this.buildHtml(state);
    this.rootEl.scrollTop = savedScrollTop;
  }

  private handleChange(ev: Event): void {
    const target = ev.target as HTMLElement | null;
    if (!target || !this.lastState?.tabId) return;
    const tabId = this.lastState.tabId;
    if (target instanceof HTMLInputElement && target.dataset.trAction === 'toggle-exclude-empty') {
      // Checkbox is "Exclude empty days", so includeEmptyDays is the inverse of checked
      this.callbacks?.onToggleIncludeEmptyDays(tabId, !target.checked);
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.trAction === 'toggle-rolling-avg') {
      this.showRollingAvgByTab.set(tabId, target.checked);
      this.render(this.lastState);
      return;
    }
    if (target instanceof HTMLSelectElement && target.dataset.trAction === 'select-biometric') {
      this.selectedBiometricByTab.set(tabId, target.value);
      this.render(this.lastState);
    }
  }

  private handleClick(ev: MouseEvent): void {
    const target = ev.target as Element | null;
    if (!target || !this.lastState?.tabId) return;
    const tabId = this.lastState.tabId;

    const actionEl = target.closest('[data-tr-action]');
    if (actionEl) {
      const action = actionEl.getAttribute('data-tr-action');
      if (action === 'refresh') {
        this.callbacks?.onRefreshRange(tabId);
        return;
      }
      if (action === 'cancel') {
        this.callbacks?.onCancelLoad(tabId);
        return;
      }
      if (action === 'preset') {
        const preset = actionEl.getAttribute('data-tr-preset') as TrendsPresetId | null;
        if (preset) {
          this.callbacks?.onOpenPreset(preset);
        }
        return;
      }
      if (action === 'apply-custom-range') {
        const startInput = this.rootEl?.querySelector<HTMLInputElement>('[data-tr-range="start"]');
        const endInput = this.rootEl?.querySelector<HTMLInputElement>('[data-tr-range="end"]');
        const parsedStart = parseIsoDateKey(startInput?.value ?? '');
        const parsedEnd = parseIsoDateKey(endInput?.value ?? '');
        if (!parsedStart || !parsedEnd) {
          this.callbacks?.onShowToast?.('Please choose valid start and end dates.', 'error', 3200);
          return;
        }
        this.callbacks?.onOpenCustomRange?.(parsedStart, parsedEnd);
        return;
      }
      if (action === 'set-calories-mode') {
        const mode = actionEl.getAttribute('data-tr-mode') as CaloriesChartMode | null;
        if (mode === 'macros' || mode === 'net') {
          this.caloriesModeByTab.set(tabId, mode);
          this.render(this.lastState);
        }
        return;
      }
      if (action === 'export-xlsx') {
        this.handleExportXlsx();
        return;
      }
      if (action === 'copy-tsv') {
        void this.handleCopyTsv();
        return;
      }
      if (action === 'create-google-sheet') {
        void this.handleCreateGoogleSheet();
        return;
      }
      if (action === 'close-drilldown') {
        this.selectedNutrientByTab.delete(tabId);
        this.render(this.lastState);
        return;
      }
      if (action === 'toggle-days-table') {
        const current = this.isDaysTableExpanded(tabId, this.lastState.totalDays);
        this.daysTableExpandedByTab.set(tabId, !current);
        this.render(this.lastState);
        return;
      }
    }

    const nutrientRowEl = target.closest('[data-tr-nutrient-key]');
    if (nutrientRowEl) {
      const key = nutrientRowEl.getAttribute('data-tr-nutrient-key');
      if (key) {
        const current = this.selectedNutrientByTab.get(tabId);
        if (current === key) {
          this.selectedNutrientByTab.delete(tabId);
        } else {
          this.selectedNutrientByTab.set(tabId, key);
        }
        this.render(this.lastState);
      }
      return;
    }

    const dayRowEl = target.closest('[data-tr-open-day]');
    if (dayRowEl) {
      const iso = dayRowEl.getAttribute('data-tr-open-day');
      const parsed = iso ? parseIsoDateKey(iso) : null;
      if (parsed) {
        this.callbacks?.onOpenDayView(parsed);
      }
    }
  }

  private handleKeyDown(ev: KeyboardEvent): void {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const target = ev.target as Element | null;
    if (!target || !this.lastState?.tabId) return;
    const tabId = this.lastState.tabId;

    const nutrientRowEl = target.closest('[data-tr-nutrient-key]');
    if (nutrientRowEl) {
      ev.preventDefault();
      const key = nutrientRowEl.getAttribute('data-tr-nutrient-key');
      if (key) {
        const current = this.selectedNutrientByTab.get(tabId);
        if (current === key) {
          this.selectedNutrientByTab.delete(tabId);
        } else {
          this.selectedNutrientByTab.set(tabId, key);
        }
        this.render(this.lastState);
      }
      return;
    }

    const dayRowEl = target.closest('[data-tr-open-day]');
    if (dayRowEl) {
      ev.preventDefault();
      const iso = dayRowEl.getAttribute('data-tr-open-day');
      const parsed = iso ? parseIsoDateKey(iso) : null;
      if (parsed) {
        this.callbacks?.onOpenDayView(parsed);
      }
    }
  }

  private getCurrentBiometricSeries(state: TrendsViewRenderState): BiometricTrendSeries[] {
    if (!state.computation || state.computation.totalBiometrics <= 0) return [];
    return extractBiometricTrendSeries({
      dates: state.computation.days.map((d) => d.date),
      entriesByIso: state.entriesByIso,
      biometricCatalog: state.biometricCatalog,
    });
  }

  private handleExportXlsx(): void {
    const state = this.lastState;
    if (!state?.computation) return;
    const biometricSeries = this.getCurrentBiometricSeries(state);
    const bytes = buildTrendsWorkbookXlsx({
      computation: state.computation,
      biometricSeries,
    });
    const fileName = formatTrendsExportFileName(
      state.computation.start,
      state.computation.end,
      'xlsx'
    );
    downloadXlsxBytes(bytes, fileName);
    this.callbacks?.onShowToast?.(`Exported ${fileName}`, 'success', 3200);
  }

  private async handleCopyTsv(): Promise<void> {
    const state = this.lastState;
    if (!state?.computation) return;
    const biometricSeries = this.getCurrentBiometricSeries(state);
    const tsv = buildTrendsSummaryTsv(state.computation, biometricSeries);
    try {
      await navigator.clipboard.writeText(tsv);
      this.callbacks?.onShowToast?.(
        'Copied Trends summary & nutrient averages as TSV (ready to paste into Sheets/Excel).',
        'success',
        3400
      );
    } catch {
      this.callbacks?.onShowToast?.(
        'Could not access clipboard. Use Export XLSX instead.',
        'error',
        3600
      );
    }
  }

  private async handleCreateGoogleSheet(): Promise<void> {
    const state = this.lastState;
    const tabId = state?.tabId;
    if (
      !tabId ||
      !state?.computation ||
      !this.callbacks?.onCreateGoogleSheet ||
      this.creatingGoogleSheetByTab.has(tabId)
    ) {
      return;
    }
    this.creatingGoogleSheetByTab.add(tabId);
    this.render(state);
    const biometricSeries = this.getCurrentBiometricSeries(state);
    const xlsxBytes = buildTrendsWorkbookXlsx({
      computation: state.computation,
      biometricSeries,
    });
    const tsv = buildTrendsSummaryTsv(state.computation, biometricSeries);
    const title = formatTrendsGoogleSheetTitle(state.computation.start, state.computation.end);
    try {
      const result = await this.callbacks.onCreateGoogleSheet({ title, xlsxBytes, tsv });
      this.callbacks?.onShowToast?.(result.message, 'success', 4200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sheet export failed.';
      this.callbacks?.onShowToast?.(msg, 'error', 4200);
    } finally {
      this.creatingGoogleSheetByTab.delete(tabId);
      if (this.rootEl && this.lastState?.tabId === tabId && this.lastState.visible) {
        this.render(this.lastState);
      }
    }
  }

  private isDaysTableExpanded(tabId: string, totalDays: number): boolean {
    const stored = this.daysTableExpandedByTab.get(tabId);
    if (stored !== undefined) return stored;
    return totalDays <= 14;
  }

  private buildHtml(state: TrendsViewRenderState): string {
    const tabId = state.tabId!;
    const rangeLabel = `${formatShortDate(state.start!)} – ${formatShortDate(state.end!)}`;
    const dayPlural = state.totalDays === 1 ? 'day' : 'days';
    const excludeEmptyChecked = !state.includeEmptyDays;

    const cacheParts: string[] = [];
    if (state.cachedDayHits > 0) cacheParts.push(`${state.cachedDayHits} cached`);
    if (state.liveDayFetches > 0) cacheParts.push(`${state.liveDayFetches} fetched`);
    const cacheMeta = cacheParts.length > 0 ? cacheParts.join(' · ') : '';

    const parts: string[] = [];
    parts.push('<div class="sc-tr-shell">');

    // Header
    parts.push('<div class="sc-tr-header">');
    parts.push('<div class="sc-tr-title-group">');
    parts.push(
      `<h2 class="sc-tr-title"><span>📈 Trends: ${escapeHtml(rangeLabel)}</span>` +
        `<span class="sc-tr-badge">${state.totalDays} ${dayPlural}</span></h2>`
    );
    parts.push('<div class="sc-tr-subtitle">');
    if (cacheMeta) {
      parts.push(`<span>${escapeHtml(cacheMeta)}</span>`);
    }
    if (state.computation) {
      const basisLabel = state.includeEmptyDays
        ? `Averages across all ${state.computation.totalDays} calendar days`
        : `Averages across ${state.computation.loggedDays} logged ${state.computation.loggedDays === 1 ? 'day' : 'days'} (${state.computation.emptyDays} empty excluded)`;
      parts.push(`<span>${escapeHtml(basisLabel)}</span>`);
    }
    parts.push('</div></div>');

    parts.push('<div class="sc-tr-controls">');
    parts.push('<div class="sc-tr-presets" role="group" aria-label="Quick date range presets">');
    const presets: Array<{ id: TrendsPresetId; label: string }> = [
      { id: '7d', label: '7d' },
      { id: '14d', label: '14d' },
      { id: '30d', label: '30d' },
      { id: '90d', label: '90d' },
      { id: 'thisMonth', label: 'This Month' },
    ];
    for (const p of presets) {
      parts.push(
        `<button type="button" class="sc-tr-preset-btn" data-tr-action="preset" data-tr-preset="${p.id}">${p.label}</button>`
      );
    }
    parts.push('</div>');

    const startIso = toIsoDateKey(state.start!);
    const endIso = toIsoDateKey(state.end!);
    parts.push(
      '<div class="sc-tr-custom-range" role="group" aria-label="Custom date range">' +
        `<input type="date" class="sc-tr-date-input" data-tr-range="start" value="${escapeHtml(startIso)}" aria-label="Start date" />` +
        '<span class="sc-tr-date-sep">–</span>' +
        `<input type="date" class="sc-tr-date-input" data-tr-range="end" value="${escapeHtml(endIso)}" aria-label="End date" />` +
        '<button type="button" class="sc-tr-btn" data-tr-action="apply-custom-range">Go</button>' +
        '</div>'
    );

    parts.push(
      `<label class="sc-tr-toggle-label" title="When checked, days with 0 logged foods are excluded from daily averages">` +
        `<input type="checkbox" data-tr-action="toggle-exclude-empty"${excludeEmptyChecked ? ' checked' : ''} />` +
        `<span>Exclude empty days</span></label>`
    );

    if (state.computation) {
      parts.push(
        `<button type="button" class="sc-tr-btn" data-tr-action="export-xlsx" title="Download multi-sheet Excel workbook (.xlsx)">⬇ XLSX</button>`
      );
      parts.push(
        `<button type="button" class="sc-tr-btn" data-tr-action="copy-tsv" title="Copy summary and nutrient averages as tab-separated text">📋 TSV</button>`
      );
      if (this.callbacks?.onCreateGoogleSheet) {
        const creatingSheet = this.creatingGoogleSheetByTab.has(tabId);
        parts.push(
          `<button type="button" class="sc-tr-btn" data-tr-action="create-google-sheet"${creatingSheet ? ' disabled' : ''} title="Create Google Sheet via Clockie H2 Bridge or clipboard fallback">${creatingSheet ? 'Creating…' : '📊 Sheets'}</button>`
        );
      }
    }

    parts.push(
      `<button type="button" class="sc-tr-btn" data-tr-action="refresh"${state.loading ? ' disabled' : ''} title="Bypass local cache and re-fetch every day in this range from Cronometer">↻ Refresh</button>`
    );
    parts.push('</div></div>');

    // Soft notice for large ranges (> 31 days)
    if (state.totalDays > TRENDS_SOFT_WARN_DAYS) {
      parts.push(
        '<div class="sc-tr-notice">' +
          '<span>Ranges over 31 days may take a few seconds on the first load. Past days older than 2 days are cached locally for instant reuse.</span>' +
          '</div>'
      );
    }

    // Error banner
    if (state.error) {
      parts.push(
        `<div class="sc-tr-notice is-error"><span>${escapeHtml(state.error)}</span></div>`
      );
    }

    // Progress bar while loading
    if (state.loading && state.progress) {
      const pct =
        state.progress.total > 0
          ? Math.max(2, Math.min(100, Math.round((state.progress.completed / state.progress.total) * 100)))
          : 15;
      const phaseText =
        state.progress.phase === 'days'
          ? `Loading diary days (${state.progress.completed} / ${state.progress.total})…`
          : `Loading food nutrient profiles (${state.progress.completed} / ${state.progress.total})…`;
      parts.push('<div class="sc-tr-progress-card">');
      parts.push(
        `<div class="sc-tr-progress-row"><span>${escapeHtml(phaseText)}</span>` +
          `<button type="button" class="sc-tr-btn is-danger" data-tr-action="cancel">Cancel</button></div>`
      );
      parts.push(
        `<div class="sc-tr-progress-track"><div class="sc-tr-progress-fill" style="width:${pct}%"></div></div>`
      );
      parts.push('</div>');
    }

    const comp = state.computation;
    if (!comp) {
      if (!state.loading && !state.error) {
        parts.push('<div class="sc-tr-empty-state">No data loaded yet for this date range.</div>');
      }
      parts.push('</div>');
      return parts.join('');
    }

    // KPI Summary Row
    parts.push(this.buildKpiGridHtml(comp));

    // Calories & Macros Interactive SVG Chart
    const caloriesMode = this.caloriesModeByTab.get(tabId) ?? 'macros';
    const showRollingAvg = this.showRollingAvgByTab.get(tabId) ?? true;
    parts.push(this.buildCaloriesChartCardHtml(comp, caloriesMode, showRollingAvg));

    // Biometrics Trend Card (shown only when at least one biometric is logged in range)
    const biometricSeries = this.getCurrentBiometricSeries(state);
    if (biometricSeries.length > 0) {
      const selectedBioKey = this.selectedBiometricByTab.get(tabId) ?? biometricSeries[0].key;
      const activeBio =
        biometricSeries.find((s) => s.key === selectedBioKey) ?? biometricSeries[0];
      parts.push(this.buildBiometricsChartCardHtml(biometricSeries, activeBio, showRollingAvg));
    }

    // Active Nutrient Drill-down Drawer (with inline SVG daily trend chart)
    const selectedKey = this.selectedNutrientByTab.get(tabId);
    if (selectedKey) {
      const drilldown = computeRangeNutrientContributors({
        nutrientKey: selectedKey,
        computation: comp,
        entriesByIso: state.entriesByIso,
        profilesById: state.profilesById,
        nutrientPrefs: state.nutrientPrefs,
      });
      if (drilldown) {
        parts.push(this.buildDrilldownHtml(drilldown, showRollingAvg));
      }
    }

    // 87-Nutrient Averages Masonry Cards
    parts.push(this.buildNutrientsSectionHtml(comp, selectedKey ?? null));

    // Day-by-Day Overview Table (clickable rows -> Day View)
    const expanded = this.isDaysTableExpanded(tabId, comp.totalDays);
    parts.push(this.buildDailyTableSectionHtml(comp, expanded));

    parts.push('</div>');
    return parts.join('');
  }

  private buildCaloriesChartCardHtml(
    comp: RangeTrendsComputation,
    mode: CaloriesChartMode,
    showRollingAvg: boolean
  ): string {
    const legendItems =
      mode === 'macros'
        ? '<span class="sc-tr-legend-item"><span class="sc-tr-legend-swatch" style="background:#dc2626"></span>Fat</span>' +
          '<span class="sc-tr-legend-item"><span class="sc-tr-legend-swatch" style="background:#2563eb"></span>Net Carbs</span>' +
          '<span class="sc-tr-legend-item"><span class="sc-tr-legend-swatch" style="background:#16a34a"></span>Protein</span>'
        : '<span class="sc-tr-legend-item"><span class="sc-tr-legend-swatch" style="background:#2563eb"></span>Intake</span>' +
          '<span class="sc-tr-legend-item"><span class="sc-tr-legend-swatch" style="background:#16a34a"></span>Burned</span>' +
          '<span class="sc-tr-legend-item"><span class="sc-tr-legend-line is-net"></span>Net kcal</span>';

    const targetLegend =
      comp.calorieTargetKcal !== null && comp.calorieTargetKcal > 0
        ? '<span class="sc-tr-legend-item"><span class="sc-tr-legend-line is-target"></span>Target</span>'
        : '';
    const rollingLegend = showRollingAvg
      ? '<span class="sc-tr-legend-item"><span class="sc-tr-legend-line"></span>7d avg</span>'
      : '';

    return (
      '<div class="sc-tr-chart-card">' +
      '<div class="sc-tr-chart-header">' +
      '<h3 class="sc-tr-section-title">Calories &amp; Macros Trend</h3>' +
      '<div class="sc-tr-chart-controls">' +
      '<div class="sc-tr-seg-group" role="group" aria-label="Calories chart mode">' +
      `<button type="button" class="sc-tr-seg-btn${mode === 'macros' ? ' is-active' : ''}" aria-pressed="${mode === 'macros' ? 'true' : 'false'}" data-tr-action="set-calories-mode" data-tr-mode="macros">Stacked Macros</button>` +
      `<button type="button" class="sc-tr-seg-btn${mode === 'net' ? ' is-active' : ''}" aria-pressed="${mode === 'net' ? 'true' : 'false'}" data-tr-action="set-calories-mode" data-tr-mode="net">Intake vs. Net</button>` +
      '</div>' +
      `<label class="sc-tr-toggle-label"><input type="checkbox" data-tr-action="toggle-rolling-avg"${showRollingAvg ? ' checked' : ''} /><span>7d avg</span></label>` +
      '</div>' +
      '</div>' +
      `<div class="sc-tr-legend">${legendItems}${targetLegend}${rollingLegend}<span class="sc-tr-section-hint">Click any day bar to open Day View</span></div>` +
      `<div class="sc-tr-svg-wrap">${buildCaloriesMacrosChartSvg(comp, { mode, showRollingAvg })}</div>` +
      '</div>'
    );
  }

  private buildBiometricsChartCardHtml(
    seriesList: readonly BiometricTrendSeries[],
    active: BiometricTrendSeries,
    showRollingAvg: boolean
  ): string {
    const unitSuffix = active.unit ? ` ${active.unit}` : '';
    const deltaSign = active.delta > 0 ? '+' : '';
    const deltaBadge =
      active.loggedDays >= 2
        ? `<span class="sc-tr-badge">${deltaSign}${formatOneDecimal(active.delta)}${escapeHtml(unitSuffix)} change</span>`
        : '';

    const optionsHtml = seriesList
      .map(
        (s) =>
          `<option value="${escapeHtml(s.key)}"${s.key === active.key ? ' selected' : ''}>${escapeHtml(s.label)} (${s.loggedDays}d)</option>`
      )
      .join('');

    const selectorHtml =
      seriesList.length > 1
        ? `<select class="sc-tr-select" data-tr-action="select-biometric" aria-label="Select biometric metric">${optionsHtml}</select>`
        : `<span class="sc-tr-badge">${escapeHtml(active.label)}</span>`;

    return (
      '<div class="sc-tr-chart-card">' +
      '<div class="sc-tr-chart-header">' +
      '<h3 class="sc-tr-section-title">Biometrics Trend</h3>' +
      `<div class="sc-tr-chart-controls">${selectorHtml}</div>` +
      '</div>' +
      '<div class="sc-tr-bio-stats">' +
      `<span class="sc-tr-badge">Latest: ${formatOneDecimal(active.latestValue)}${escapeHtml(unitSuffix)}</span>` +
      `<span class="sc-tr-badge">Avg: ${formatOneDecimal(active.avg)}${escapeHtml(unitSuffix)}</span>` +
      `<span class="sc-tr-badge">Min ${formatOneDecimal(active.min)} – Max ${formatOneDecimal(active.max)}${escapeHtml(unitSuffix)}</span>` +
      deltaBadge +
      '<span class="sc-tr-section-hint">Click any point to open Day View</span>' +
      '</div>' +
      `<div class="sc-tr-svg-wrap">${buildBiometricTrendChartSvg(active, showRollingAvg)}</div>` +
      '</div>'
    );
  }

  private buildKpiGridHtml(comp: RangeTrendsComputation): string {
    const targetBadge =
      comp.avgCalorieTargetPct !== null && comp.calorieTargetKcal !== null
        ? `<span class="sc-tr-badge ${comp.avgCalorieTargetPct > 105 ? 'is-red' : 'is-green'}">${Math.round(comp.avgCalorieTargetPct)}% of ${formatWholeNumber(comp.calorieTargetKcal)} kcal</span>`
        : '';

    return (
      '<div class="sc-tr-kpi-grid">' +
      `<div class="sc-tr-kpi-card">` +
      `<div class="sc-tr-kpi-label">Logged Days</div>` +
      `<div class="sc-tr-kpi-value">${comp.loggedDays} / ${comp.totalDays}</div>` +
      `<div class="sc-tr-kpi-sub"><span>${comp.totalServings} servings</span><span>·</span><span>${comp.emptyDays} empty</span></div>` +
      `</div>` +
      `<div class="sc-tr-kpi-card">` +
      `<div class="sc-tr-kpi-label">Avg Daily Intake</div>` +
      `<div class="sc-tr-kpi-value">${formatWholeNumber(comp.avgIntakeCalories)} kcal</div>` +
      `<div class="sc-tr-kpi-sub">${targetBadge || '<span>No calorie target set</span>'}</div>` +
      `</div>` +
      `<div class="sc-tr-kpi-card">` +
      `<div class="sc-tr-kpi-label">Avg Exercise & Net</div>` +
      `<div class="sc-tr-kpi-value">${formatWholeNumber(comp.avgNetCalories)} kcal net</div>` +
      `<div class="sc-tr-kpi-sub"><span>Burned: ${formatWholeNumber(comp.avgExerciseCalories)} kcal/day</span><span>(${comp.totalExercises} logged)</span></div>` +
      `</div>` +
      `<div class="sc-tr-kpi-card">` +
      `<div class="sc-tr-kpi-label">Avg Macro Split (Fat / Net Carbs / Protein)</div>` +
      `<div class="sc-tr-kpi-value">${comp.avgFatPct}% / ${comp.avgCarbsPct}% / ${comp.avgProteinPct}%</div>` +
      `<div class="sc-tr-kpi-sub"><span>${formatOneDecimal(comp.avgFatGrams)}g F</span><span>·</span><span>${formatOneDecimal(comp.avgNetCarbsGrams)}g C</span><span>·</span><span>${formatOneDecimal(comp.avgProteinGrams)}g P</span></div>` +
      `<div class="sc-tr-macro-bar">` +
      `<div class="sc-tr-macro-fat" style="width:${comp.avgFatPct}%"></div>` +
      `<div class="sc-tr-macro-carbs" style="width:${comp.avgCarbsPct}%"></div>` +
      `<div class="sc-tr-macro-protein" style="width:${comp.avgProteinPct}%"></div>` +
      `</div>` +
      `</div>` +
      '</div>'
    );
  }

  private buildNutrientsSectionHtml(
    comp: RangeTrendsComputation,
    selectedKey: string | null
  ): string {
    const colCount = computeNutrientMasonryColumnCount(
      Math.max(320, this.availableWidthPx - 64),
      comp.groups.length
    );
    const columns = packNutrientCardsIntoColumns(comp.groups, colCount);

    const hint =
      comp.divisorDays === 0
        ? 'No logged days in range — uncheck "Exclude empty days" or log foods to see averages.'
        : 'Click any nutrient row to inspect top contributing foods and day-by-day totals.';

    const parts: string[] = [];
    parts.push('<div class="sc-tr-section">');
    parts.push(
      `<div class="sc-tr-section-head">` +
        `<h3 class="sc-tr-section-title">Daily Nutrient Averages</h3>` +
        `<span class="sc-tr-section-hint">${escapeHtml(hint)}</span>` +
        `</div>`
    );

    if (comp.groups.length === 0) {
      parts.push(
        '<div class="sc-tr-empty-state">No enabled nutrients in Preferences → Nutrients.</div>'
      );
      parts.push('</div>');
      return parts.join('');
    }

    parts.push('<div class="sc-tr-nutrients-wrap">');
    for (const col of columns) {
      parts.push('<div class="sc-tr-nutrient-col">');
      for (const card of col) {
        parts.push('<div class="sc-tr-nutrient-card">');
        parts.push(
          `<div class="sc-tr-nutrient-card-head"><span>${escapeHtml(card.label)}</span>` +
            `<span class="sc-tr-section-hint">${card.rows.length} tracked</span></div>`
        );
        parts.push('<table class="sc-tr-nutrient-table"><tbody>');
        for (const row of card.rows) {
          parts.push(this.buildNutrientRowHtml(row, row.key === selectedKey));
        }
        parts.push('</tbody></table></div>');
      }
      parts.push('</div>');
    }
    parts.push('</div></div>');
    return parts.join('');
  }

  private buildNutrientRowHtml(row: ComputedRangeNutrientRow, isSelected: boolean): string {
    const padLeft = 10 + row.indent * 12;
    const fillClass =
      row.status === 'overMax'
        ? 'is-over'
        : row.status === 'met'
          ? 'is-met'
          : row.status === 'under'
            ? 'is-under'
            : 'is-none';
    const pctClass =
      row.status === 'overMax' ? 'is-over' : row.status === 'met' ? 'is-met' : 'is-under';

    const adherenceText =
      row.daysOverMax > 0
        ? `${row.daysOverMax}/${row.activeDayCount} over`
        : row.rda !== null && row.activeDayCount > 0
          ? `${row.daysMet}/${row.activeDayCount} met`
          : '';
    const adherenceClass = row.daysOverMax > 0 ? 'is-over' : '';

    const tooltipParts = [
      `Daily avg: ${formatNutrientQuantity(row.avgAmount)} ${row.unit}`,
      `Range min–max: ${formatNutrientQuantity(row.minAmount)} – ${formatNutrientQuantity(row.maxAmount)} ${row.unit}`,
      `Range total: ${formatNutrientQuantity(row.totalAmount)} ${row.unit}`,
    ];
    if (row.rda !== null) tooltipParts.push(`Target: ${formatNutrientQuantity(row.rda)} ${row.unit}`);
    if (row.max !== null) tooltipParts.push(`Max: ${formatNutrientQuantity(row.max)} ${row.unit}`);

    return (
      `<tr class="${isSelected ? 'is-selected' : ''}" tabindex="0" aria-label="Inspect ${escapeHtml(row.name)} range breakdown" data-tr-nutrient-key="${escapeHtml(row.key)}" title="${escapeHtml(tooltipParts.join(' · '))}">` +
      `<td class="sc-tr-nut-name${row.indent === 0 ? ' is-root' : ''}" style="padding-left:${padLeft}px">${escapeHtml(row.name)}</td>` +
      `<td class="sc-tr-nut-qty">${escapeHtml(formatNutrientQuantity(row.avgAmount))} ${escapeHtml(row.unit)}</td>` +
      `<td class="sc-tr-nut-bar-cell"><div class="sc-tr-nut-bar-track"><div class="sc-tr-nut-bar-fill ${fillClass}" style="width:${Math.round(row.barPercent)}%"></div></div></td>` +
      `<td class="sc-tr-nut-pct ${pctClass}">${escapeHtml(formatNutrientPercent(row.percentRda))}</td>` +
      `<td class="sc-tr-nut-adherence ${adherenceClass}">${escapeHtml(adherenceText)}</td>` +
      `</tr>`
    );
  }

  private buildDrilldownHtml(
    drilldown: RangeNutrientDrilldownResult,
    showRollingAvg: boolean
  ): string {
    const n = drilldown.nutrient;
    const parts: string[] = [];
    parts.push('<div class="sc-tr-drilldown">');
    parts.push(
      `<div class="sc-tr-drilldown-head">` +
        `<div>` +
        `<strong>${escapeHtml(n.name)} — Range Breakdown</strong> ` +
        `<span class="sc-tr-badge">Avg ${escapeHtml(formatNutrientQuantity(n.avgAmount))} ${escapeHtml(n.unit)}/day</span> ` +
        `<span class="sc-tr-badge">Min ${escapeHtml(formatNutrientQuantity(n.minAmount))} – Max ${escapeHtml(formatNutrientQuantity(n.maxAmount))} ${escapeHtml(n.unit)}</span>` +
        `</div>` +
        `<button type="button" class="sc-tr-btn" data-tr-action="close-drilldown">✕ Close</button>` +
        `</div>`
    );

    const chartSvg = buildNutrientDrilldownChartSvg(drilldown, showRollingAvg);
    if (chartSvg) {
      parts.push(`<div class="sc-tr-drilldown-chart"><div class="sc-tr-svg-wrap">${chartSvg}</div></div>`);
    }

    parts.push('<div class="sc-tr-drilldown-grid">');

    // Left pane: Top food contributors across the range
    parts.push('<div class="sc-tr-drilldown-pane">');
    parts.push(
      `<h4 class="sc-tr-pane-heading">Top Contributing Foods (${drilldown.contributors.length})</h4>`
    );
    if (drilldown.contributors.length === 0) {
      parts.push('<div class="sc-tr-empty-state">No food contributions recorded for this nutrient.</div>');
    } else {
      parts.push(
        '<table class="sc-tr-data-table"><thead><tr>' +
          '<th>Food</th>' +
          '<th class="is-num">Daily Avg</th>' +
          '<th class="is-num">Range Total</th>' +
          '<th class="is-num">% Share</th>' +
          '<th class="is-num">Days</th>' +
          '</tr></thead><tbody>'
      );
      const topList = drilldown.contributors.slice(0, 40);
      for (const item of topList) {
        const shareStr =
          item.percentOfRangeTotal !== null ? `${Math.round(item.percentOfRangeTotal)}%` : '—';
        parts.push(
          `<tr>` +
            `<td title="${escapeHtml(`${item.foodName} · ${item.servingCount} servings · ${formatOneDecimal(item.totalGrams)}g total`)}">${escapeHtml(item.foodName)}</td>` +
            `<td class="is-num">${escapeHtml(formatNutrientQuantity(item.avgDailyAmount))} ${escapeHtml(n.unit)}</td>` +
            `<td class="is-num">${escapeHtml(formatNutrientQuantity(item.totalAmount))} ${escapeHtml(n.unit)}</td>` +
            `<td class="is-num">${shareStr}</td>` +
            `<td class="is-num">${item.daysAppeared}</td>` +
            `</tr>`
        );
      }
      parts.push('</tbody></table>');
    }
    parts.push('</div>');

    // Right pane: Day-by-day breakdown (click any day -> Day View)
    parts.push('<div class="sc-tr-drilldown-pane">');
    parts.push('<h4 class="sc-tr-pane-heading">Day-by-Day Totals (click a day to open Day View)</h4>');
    parts.push(
      '<table class="sc-tr-data-table"><thead><tr>' +
        '<th>Date</th>' +
        '<th class="is-num">Amount</th>' +
        '<th class="is-num">% Target</th>' +
        '</tr></thead><tbody>'
    );
    for (const pt of drilldown.dailyPoints) {
      const pctCls =
        pt.status === 'overMax' ? 'is-over' : pt.status === 'met' ? 'is-met' : 'is-under';
      parts.push(
        `<tr class="is-clickable${pt.isLogged ? '' : ' is-empty-day'}" tabindex="0" aria-label="Open ${escapeHtml(pt.isoDate)} in Day View" data-tr-open-day="${escapeHtml(pt.isoDate)}" title="Open ${escapeHtml(pt.isoDate)} in Day View">` +
          `<td><span class="sc-tr-day-link">${escapeHtml(formatDayRowDate(pt.date))}</span>${pt.isLogged ? '' : ' (empty)'}</td>` +
          `<td class="is-num">${escapeHtml(formatNutrientQuantity(pt.amount))} ${escapeHtml(n.unit)}</td>` +
          `<td class="is-num sc-tr-nut-pct ${pctCls}">${escapeHtml(formatNutrientPercent(pt.percentRda))}</td>` +
          `</tr>`
      );
    }
    parts.push('</tbody></table>');
    parts.push('</div>');

    parts.push('</div></div>');
    return parts.join('');
  }

  private buildDailyTableSectionHtml(comp: RangeTrendsComputation, expanded: boolean): string {
    const parts: string[] = [];
    parts.push('<div class="sc-tr-section">');
    parts.push(
      `<div class="sc-tr-section-head">` +
        `<h3 class="sc-tr-section-title">Daily Overview (${comp.totalDays} ${comp.totalDays === 1 ? 'day' : 'days'})</h3>` +
        `<button type="button" class="sc-tr-btn" data-tr-action="toggle-days-table">${expanded ? 'Hide Daily Table' : 'Show Daily Table'}</button>` +
        `</div>`
    );

    if (expanded) {
      parts.push(
        '<div style="overflow-x:auto"><table class="sc-tr-data-table"><thead><tr>' +
          '<th>Date</th>' +
          '<th class="is-num">Foods</th>' +
          '<th class="is-num">Intake</th>' +
          '<th class="is-num">Burned</th>' +
          '<th class="is-num">Net</th>' +
          '<th class="is-num">Fat</th>' +
          '<th class="is-num">Net Carbs</th>' +
          '<th class="is-num">Protein</th>' +
          '<th class="is-num">Macro Split</th>' +
          '</tr></thead><tbody>'
      );

      for (const day of comp.days) {
        parts.push(
          `<tr class="is-clickable${day.isLogged ? '' : ' is-empty-day'}" tabindex="0" aria-label="Open ${escapeHtml(day.isoDate)} in Day View" data-tr-open-day="${escapeHtml(day.isoDate)}" title="Open ${escapeHtml(day.isoDate)} in Day View">` +
            `<td><span class="sc-tr-day-link">${escapeHtml(formatDayRowDate(day.date))}</span></td>` +
            `<td class="is-num">${day.foodCount}</td>` +
            `<td class="is-num">${formatWholeNumber(day.intakeCalories)} kcal</td>` +
            `<td class="is-num">${day.exerciseCalories > 0 ? `${formatWholeNumber(day.exerciseCalories)} kcal` : '—'}</td>` +
            `<td class="is-num">${formatWholeNumber(day.netCalories)} kcal</td>` +
            `<td class="is-num">${formatOneDecimal(day.fatGrams)}g</td>` +
            `<td class="is-num">${formatOneDecimal(day.netCarbsGrams)}g</td>` +
            `<td class="is-num">${formatOneDecimal(day.proteinGrams)}g</td>` +
            `<td class="is-num">${day.isLogged ? `${day.fatPct}% / ${day.carbsPct}% / ${day.proteinPct}%` : '—'}</td>` +
            `</tr>`
        );
      }

      parts.push('</tbody></table></div>');
    }

    parts.push('</div>');
    return parts.join('');
  }
}
