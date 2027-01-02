// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP Day View modal for adding and editing Cronometer diary biometrics,
 * featuring Recent Biometrics, live search and category filtering across Cronometer's
 * metric library, unit selection with normalized English labels, meal group placement,
 * and optional HH:MM timestamp.
 * Docs:
 * - ARIA dialog role: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles/dialog_role
 * - HTMLInputElement (number/time): https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate } from './calendarPanel.ts';
import { formatFullDisplayDate } from './dayView.ts';
import { DayMealGroupOption } from './directApiClient.ts';
import {
  BiometricCatalogData,
  BiometricCatalogMetric,
  BiometricCatalogUnit,
  normalizeBiometricUnitLabel,
  RecentBiometricEntry,
} from './directRpcProtocol.ts';
import {
  capturePreviouslyFocusedElement,
  formatCurrentLocalTimeHm as formatLocalTimeHm,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  normalizeTimeToHm,
  restoreFocusSafely,
} from './modalShared.ts';
import { ThemeMode } from './types.ts';

export const DAY_BIOMETRIC_MODAL_ID = 'cronometer-sc-day-biometric-modal';
const DAY_BIOMETRIC_STYLE_ID = 'cronometer-sc-day-biometric-style';

export type DayBiometricModalMode = 'add' | 'edit';

export interface DayBiometricSubmitPayload {
  mode: DayBiometricModalMode;
  entryId: string | null;
  metricId: number;
  metricName: string;
  unitId: number;
  unitName: string;
  amount: number;
  group: number;
  order: number;
  /** Normalized "HH:MM" or empty string when cleared. */
  time: string;
}

export interface DayBiometricModalContext {
  mode: DayBiometricModalMode;
  date: CalendarDate;
  theme: ThemeMode;
  mealGroups: DayMealGroupOption[];
  initialGroupIndex: number;
  initialOrder: number;
  loadCatalog(): Promise<BiometricCatalogData | null>;
  loadRecent(): Promise<RecentBiometricEntry[]>;
  entryId?: string | null;
  initialMetricId?: number;
  initialMetricName?: string;
  initialUnitId?: number;
  initialUnitName?: string;
  initialAmount?: number;
  initialTime?: string;
  onSubmit(payload: DayBiometricSubmitPayload): Promise<void>;
  onRequestDelete?(): void;
}

export interface DayBiometricModalPort {
  open(ctx: DayBiometricModalContext): void;
  setTheme(theme: ThemeMode): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

/** Formats a numeric biometric measurement cleanly without noisy floating-point tails. */
export function formatBiometricDisplayAmount(amount: number): string {
  if (!Number.isFinite(amount)) return '';
  const rounded = Math.round(amount * 10000) / 10000;
  return String(rounded);
}

/**
 * Filters and ranks Cronometer's biometric metrics by search query tokens
 * (matching metric name, category name, and unit names) and optional category filter.
 */
export function filterBiometricCatalogMetrics(
  metrics: readonly BiometricCatalogMetric[],
  query: string,
  categoryId: number | null = null
): BiometricCatalogMetric[] {
  const trimmed = query.trim().toLowerCase();
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];

  const scored: Array<{ metric: BiometricCatalogMetric; score: number }> = [];
  for (const metric of metrics) {
    if (
      categoryId !== null &&
      metric.categoryId !== categoryId &&
      !metric.categoryIds.includes(categoryId)
    ) {
      continue;
    }
    if (tokens.length === 0) {
      scored.push({ metric, score: 0 });
      continue;
    }

    const nameLower = metric.name.toLowerCase();
    const catLower = metric.categoryName.toLowerCase();
    const unitsLower = metric.units.map((u) => u.name.toLowerCase()).join(' ');
    const haystack = `${nameLower} ${catLower} ${unitsLower}`;

    let allMatched = true;
    let score = 0;
    for (const token of tokens) {
      if (!haystack.includes(token)) {
        allMatched = false;
        break;
      }
      if (nameLower === token) {
        score += 120;
      } else if (nameLower.startsWith(token)) {
        score += 80;
      } else if (nameLower.includes(token)) {
        score += 50;
      } else if (catLower.includes(token)) {
        score += 25;
      } else {
        score += 15;
      }
    }

    if (allMatched) {
      if (nameLower === trimmed) score += 150;
      else if (nameLower.startsWith(trimmed)) score += 90;
      scored.push({ metric, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.metric.name.localeCompare(b.metric.name));
  return scored.map((entry) => entry.metric);
}

/** Deduplicates recent biometrics by metricId + unitId, preserving most recent first. */
export function deduplicateRecentBiometrics(
  recent: readonly RecentBiometricEntry[]
): RecentBiometricEntry[] {
  const seen = new Set<string>();
  const result: RecentBiometricEntry[] = [];
  for (const item of recent) {
    const key = `${item.metricId}:${item.unitId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function buildBiometricModalCss(): string {
  return `
    #${DAY_BIOMETRIC_MODAL_ID} {
      position: fixed;
      inset: 0;
      z-index: ${MODAL_Z_INDEX.crudDialog};
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(15, 23, 42, 0.56);
      font-family: ${MODAL_SYSTEM_FONT_STACK};
      box-sizing: border-box;
      user-select: text;
    }

    #${DAY_BIOMETRIC_MODAL_ID}[data-theme="light"] {
      --db-bg: #ffffff;
      --db-bg-subtle: #f8fafc;
      --db-bg-hover: #f1f5f9;
      --db-bg-selected: #eff6ff;
      --db-border: #cbd5e1;
      --db-border-soft: #e2e8f0;
      --db-text: #0f172a;
      --db-text-muted: #475569;
      --db-accent: #2563eb;
      --db-accent-hover: #1d4ed8;
      --db-accent-soft: #eff6ff;
      --db-accent-border: #bfdbfe;
      --db-green: #15803d;
      --db-red: #dc2626;
      --db-red-bg: #fef2f2;
      --db-red-border: #fecaca;
    }

    #${DAY_BIOMETRIC_MODAL_ID}[data-theme="dark"] {
      --db-bg: #0f172a;
      --db-bg-subtle: #1e293b;
      --db-bg-hover: #263449;
      --db-bg-selected: #172554;
      --db-border: #334155;
      --db-border-soft: #1e293b;
      --db-text: #f8fafc;
      --db-text-muted: #94a3b8;
      --db-accent: #3b82f6;
      --db-accent-hover: #2563eb;
      --db-accent-soft: #172554;
      --db-accent-border: #1d4ed8;
      --db-green: #4ade80;
      --db-red: #ef4444;
      --db-red-bg: #450a0a;
      --db-red-border: #991b1b;
    }

    .sc-db-dialog {
      width: min(600px, 96vw);
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      background: var(--db-bg);
      color: var(--db-text);
      border: 1px solid var(--db-border);
      border-radius: 10px;
      box-shadow: 0 22px 60px rgba(0, 0, 0, 0.34);
      overflow: hidden;
    }

    .sc-db-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--db-border-soft);
      background: var(--db-bg-subtle);
    }

    .sc-db-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--db-text);
      line-height: 1.3;
    }

    .sc-db-subtitle {
      font-size: 12px;
      color: var(--db-text-muted);
      margin-top: 2px;
    }

    .sc-db-close {
      background: transparent;
      border: 1px solid var(--db-border);
      border-radius: 6px;
      color: var(--db-text-muted);
      width: 28px;
      height: 28px;
      font-size: 16px;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }

    .sc-db-close:hover {
      color: var(--db-text);
      border-color: var(--db-accent);
    }

    .sc-db-body {
      padding: 14px 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .sc-db-search-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .sc-db-list-box {
      border: 1px solid var(--db-border);
      border-radius: 8px;
      background: var(--db-bg);
      max-height: 210px;
      overflow-y: auto;
    }

    .sc-db-section-hdr {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 5px 10px;
      font-size: 11px;
      font-weight: 600;
      color: var(--db-text-muted);
      background: var(--db-bg-subtle);
      border-bottom: 1px solid var(--db-border-soft);
    }

    .sc-db-list-item {
      width: 100%;
      text-align: left;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 10px;
      border: none;
      border-bottom: 1px solid var(--db-border-soft);
      background: transparent;
      color: var(--db-text);
      font-size: 12.5px;
      cursor: pointer;
      font-family: inherit;
    }

    .sc-db-list-item:last-child {
      border-bottom: none;
    }

    .sc-db-list-item:hover {
      background: var(--db-bg-hover);
    }

    .sc-db-list-item.is-selected {
      background: var(--db-bg-selected);
      color: var(--db-accent);
      font-weight: 600;
    }

    .sc-db-item-meta {
      font-size: 11.5px;
      color: var(--db-text-muted);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .sc-db-list-empty {
      padding: 16px 12px;
      font-size: 12.5px;
      color: var(--db-text-muted);
      text-align: center;
    }

    .sc-db-selected-card {
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--db-accent-border);
      background: var(--db-accent-soft);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-db-selected-name {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--db-text);
    }

    .sc-db-selected-val {
      font-size: 13px;
      font-weight: 700;
      color: var(--db-accent);
      white-space: nowrap;
    }

    .sc-db-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .sc-db-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }

    .sc-db-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--db-text-muted);
    }

    .sc-db-input,
    .sc-db-select {
      width: 100%;
      box-sizing: border-box;
      padding: 7px 10px;
      border: 1px solid var(--db-border);
      border-radius: 6px;
      background: var(--db-bg);
      color: var(--db-text);
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }

    .sc-db-input:focus,
    .sc-db-select:focus {
      border-color: var(--db-accent);
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.16);
    }

    .sc-db-inline-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    .sc-db-hint {
      font-size: 11.5px;
      color: var(--db-text-muted);
    }

    .sc-db-error {
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--db-red-border);
      background: var(--db-red-bg);
      color: var(--db-red);
      font-size: 12px;
      line-height: 1.4;
    }

    .sc-db-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 18px;
      border-top: 1px solid var(--db-border-soft);
      background: var(--db-bg-subtle);
      flex-wrap: wrap;
    }

    .sc-db-footer-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-db-btn {
      padding: 7px 13px;
      border-radius: 6px;
      border: 1px solid var(--db-border);
      background: var(--db-bg);
      color: var(--db-text);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }

    .sc-db-btn:hover:not(:disabled) {
      border-color: var(--db-accent);
    }

    .sc-db-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .sc-db-btn-primary {
      background: var(--db-accent);
      border-color: var(--db-accent);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-db-btn-primary:hover:not(:disabled) {
      background: var(--db-accent-hover);
      border-color: var(--db-accent-hover);
    }

    .sc-db-btn-danger-outline {
      background: transparent;
      border-color: var(--db-red-border);
      color: var(--db-red);
    }

    .sc-db-btn-danger-outline:hover:not(:disabled) {
      background: var(--db-red-bg);
      border-color: var(--db-red);
    }

    .sc-db-btn:focus-visible,
    .sc-db-close:focus-visible,
    .sc-db-list-item:focus-visible {
      outline: 2px solid var(--db-accent);
      outline-offset: 2px;
    }
  `;
}

function ensureBiometricModalStyles(): void {
  if (document.getElementById(DAY_BIOMETRIC_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DAY_BIOMETRIC_STYLE_ID;
  style.textContent = buildBiometricModalCss();
  document.head.appendChild(style);
}

/**
 * OOP dialog controller for adding and editing Cronometer diary biometrics.
 * Mounts its overlay on open and removes it completely on close so global modal
 * guards (`document.getElementById(DAY_BIOMETRIC_MODAL_ID)`) stay exact.
 */
export class DayBiometricModal implements DayBiometricModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private ctx: DayBiometricModalContext | null = null;
  private openSessionId = 0;

  private catalog: BiometricCatalogData | null = null;
  private recent: RecentBiometricEntry[] = [];
  private visibleRecent: RecentBiometricEntry[] = [];
  private loadingData = false;
  private catalogLoadError: string | null = null;

  private searchQuery = '';
  private selectedCategoryFilterId: number | null = null;

  private selectedMetricId = 0;
  private selectedMetricName = '';
  private selectedUnitId = 0;
  private selectedUnitName = '';
  private amountStr = '';

  private selectedMealGroupIndex = 0;
  private timeStr = '';
  private submitting = false;
  private errorText: string | null = null;
  private previouslyFocusedEl: HTMLElement | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;

  public open(ctx: DayBiometricModalContext): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    ensureBiometricModalStyles();

    this.openSessionId += 1;
    const sessionId = this.openSessionId;

    this.ctx = ctx;
    this.catalog = null;
    this.recent = [];
    this.visibleRecent = [];
    this.loadingData = true;
    this.catalogLoadError = null;
    this.searchQuery = '';
    this.selectedCategoryFilterId = null;
    this.submitting = false;
    this.errorText = null;

    this.selectedMealGroupIndex = ctx.initialGroupIndex;
    this.timeStr =
      ctx.initialTime !== undefined
        ? normalizeTimeToHm(ctx.initialTime)
        : ctx.mode === 'add'
          ? formatLocalTimeHm()
          : '';

    if (ctx.mode === 'edit') {
      this.selectedMetricId = ctx.initialMetricId ?? 0;
      this.selectedMetricName = (ctx.initialMetricName ?? '').trim();
      this.selectedUnitId = ctx.initialUnitId ?? 0;
      this.selectedUnitName = normalizeBiometricUnitLabel(ctx.initialUnitName ?? '');
      this.amountStr =
        typeof ctx.initialAmount === 'number' && Number.isFinite(ctx.initialAmount)
          ? formatBiometricDisplayAmount(ctx.initialAmount)
          : '';
    } else {
      this.selectedMetricId = 0;
      this.selectedMetricName = '';
      this.selectedUnitId = 0;
      this.selectedUnitName = '';
      this.amountStr = '';
    }

    const div = document.createElement('div');
    div.id = DAY_BIOMETRIC_MODAL_ID;
    div.dataset.theme = ctx.theme;
    div.setAttribute('role', 'dialog');
    div.setAttribute('aria-modal', 'true');
    div.setAttribute('aria-label', ctx.mode === 'edit' ? 'Edit Biometric' : 'Add Biometric');
    div.addEventListener('click', (ev) => {
      if (ev.target === div && !this.submitting) {
        this.close();
      }
    });
    document.body.appendChild(div);
    this.overlayEl = div;

    this.keydownHandler = (ev: KeyboardEvent): void => {
      if (!this.isOpen()) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!this.submitting) this.close();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        void this.handleSubmit();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);

    this.render();
    this.focusInitialInput();
    void this.loadAsyncBiometricData(sessionId, ctx);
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
    this.openSessionId += 1;
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    this.ctx = null;
    this.visibleRecent = [];
    this.submitting = false;
    this.errorText = null;
    this.catalogLoadError = null;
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
    return this.overlayEl !== null && this.ctx !== null;
  }

  public dispose(): void {
    this.close(false);
    document.getElementById(DAY_BIOMETRIC_STYLE_ID)?.remove();
  }

  private async loadAsyncBiometricData(
    sessionId: number,
    ctx: DayBiometricModalContext
  ): Promise<void> {
    try {
      let catalogError: string | null = null;
      const [catalog, recent] = await Promise.all([
        ctx.loadCatalog().catch((err) => {
          console.warn('[Cronometer Shortcode] Failed to load biometric catalog:', err);
          catalogError =
            err instanceof Error
              ? err.message
              : 'Could not load the Cronometer biometric library.';
          return null;
        }),
        ctx.loadRecent().catch((err) => {
          console.warn('[Cronometer Shortcode] Failed to load recent biometrics:', err);
          return [] as RecentBiometricEntry[];
        }),
      ]);
      if (sessionId !== this.openSessionId || !this.isOpen()) return;

      this.catalog = catalog;
      this.catalogLoadError = catalog ? null : catalogError;
      this.recent = deduplicateRecentBiometrics(recent);
      this.loadingData = false;

      if (ctx.mode === 'edit' && this.selectedMetricId > 0 && this.catalog) {
        const metric = this.catalog.metricsById[this.selectedMetricId];
        if (metric) {
          if (!this.selectedMetricName) this.selectedMetricName = metric.name;
          const unit = metric.units.find((u) => u.unitId === this.selectedUnitId);
          if (unit) {
            this.selectedUnitName = unit.name;
          } else if (this.selectedUnitId <= 0 && metric.units.length > 0) {
            this.selectedUnitId = metric.units[0].unitId;
            this.selectedUnitName = metric.units[0].name;
          }
        }
      }

      const activeId = document.activeElement?.id;
      this.render();
      if (activeId === 'sc-db-search-input') {
        const searchEl = this.overlayEl?.querySelector<HTMLInputElement>('#sc-db-search-input');
        if (searchEl) {
          searchEl.focus();
          const len = searchEl.value.length;
          searchEl.setSelectionRange(len, len);
        }
      }
    } catch (err) {
      if (sessionId !== this.openSessionId || !this.isOpen()) return;
      console.warn('[Cronometer Shortcode] Unexpected error loading biometric data:', err);
      this.loadingData = false;
      this.catalogLoadError =
        err instanceof Error ? err.message : 'Could not load Cronometer biometrics.';
      this.render();
    }
  }

  private focusInitialInput(): void {
    const selector = this.ctx?.mode === 'edit' ? '#sc-db-amount-input' : '#sc-db-search-input';
    const input = this.overlayEl?.querySelector<HTMLInputElement>(selector);
    if (input) {
      input.focus();
      input.select();
    }
  }

  private getSelectedCatalogMetric(): BiometricCatalogMetric | null {
    if (!this.catalog || this.selectedMetricId <= 0) return null;
    return this.catalog.metricsById[this.selectedMetricId] ?? null;
  }

  private getAvailableUnitsForSelectedMetric(): BiometricCatalogUnit[] {
    const metric = this.getSelectedCatalogMetric();
    if (metric && metric.units.length > 0) {
      return metric.units;
    }
    if (this.selectedUnitId > 0) {
      return [
        {
          unitId: this.selectedUnitId,
          name: this.selectedUnitName || `Unit #${this.selectedUnitId}`,
          rawName: this.selectedUnitName || '',
          conversionFactor: 1,
        },
      ];
    }
    return [];
  }

  private resolveRecentLabel(item: RecentBiometricEntry): { metricName: string; unitName: string } {
    const metric = this.catalog?.metricsById[item.metricId];
    const unit = metric?.units.find((u) => u.unitId === item.unitId);
    return {
      metricName: metric?.name ?? `Metric #${item.metricId}`,
      unitName: unit?.name ?? '',
    };
  }

  private selectCatalogMetric(metric: BiometricCatalogMetric): void {
    this.selectedMetricId = metric.metricId;
    this.selectedMetricName = metric.name;

    // Prefer the user's most recently used unit for this metric when available
    const recentMatch = this.recent.find((r) => r.metricId === metric.metricId);
    const preferredUnit =
      (recentMatch ? metric.units.find((u) => u.unitId === recentMatch.unitId) : undefined) ??
      metric.units[0] ??
      null;
    this.selectedUnitId = preferredUnit?.unitId ?? 0;
    this.selectedUnitName = preferredUnit?.name ?? '';
    if (recentMatch && !this.amountStr.trim()) {
      this.amountStr = formatBiometricDisplayAmount(recentMatch.amount);
    }

    this.errorText = null;
    this.render();
    const amountEl = this.overlayEl?.querySelector<HTMLInputElement>('#sc-db-amount-input');
    amountEl?.focus();
    amountEl?.select();
  }

  private selectRecentBiometric(item: RecentBiometricEntry): void {
    const { metricName, unitName } = this.resolveRecentLabel(item);
    this.selectedMetricId = item.metricId;
    this.selectedMetricName = metricName;
    this.selectedUnitId = item.unitId;
    this.selectedUnitName = unitName;
    this.amountStr = formatBiometricDisplayAmount(item.amount);
    this.errorText = null;
    this.render();
    const amountEl = this.overlayEl?.querySelector<HTMLInputElement>('#sc-db-amount-input');
    amountEl?.focus();
    amountEl?.select();
  }

  private updateSummaryDomOnly(): void {
    const badge = this.overlayEl?.querySelector<HTMLElement>('#sc-db-summary-val');
    if (!badge) return;
    const val = this.amountStr.trim();
    badge.textContent = val ? `${val}${this.selectedUnitName ? ` ${this.selectedUnitName}` : ''}` : '—';
  }

  private renderPickerListHtml(): string {
    const query = this.searchQuery.trim();
    const queryLower = query.toLowerCase();
    this.visibleRecent = [];

    if (this.loadingData && !this.catalog && this.recent.length === 0) {
      return '<div class="sc-db-list-empty">Loading Cronometer biometrics…</div>';
    }

    const sections: string[] = [];

    if (!this.catalog && this.catalogLoadError) {
      sections.push(
        `<div class="sc-db-error" role="alert" style="margin: 8px;">Could not load the biometric library: ${escapeHtml(this.catalogLoadError)}</div>`
      );
    }

    if (this.selectedCategoryFilterId === null && this.recent.length > 0) {
      const matchingRecent = this.recent.filter((r) => {
        if (!queryLower) return true;
        const { metricName, unitName } = this.resolveRecentLabel(r);
        return `${metricName} ${unitName}`.toLowerCase().includes(queryLower);
      });
      if (matchingRecent.length > 0) {
        const shownRecent = matchingRecent.slice(0, 10);
        this.visibleRecent = shownRecent;
        const itemsHtml = shownRecent
          .map((item, idx) => {
            const { metricName, unitName } = this.resolveRecentLabel(item);
            const isSelected =
              this.selectedMetricId === item.metricId && this.selectedUnitId === item.unitId;
            const amountLabel = `${formatBiometricDisplayAmount(item.amount)}${unitName ? ` ${unitName}` : ''}`;
            return `
              <button type="button" class="sc-db-list-item ${isSelected ? 'is-selected' : ''}" data-db-recent-idx="${idx}" role="option" aria-selected="${isSelected ? 'true' : 'false'}">
                <span>${escapeHtml(metricName)}</span>
                <span class="sc-db-item-meta">${escapeHtml(amountLabel)}</span>
              </button>
            `;
          })
          .join('');
        sections.push(`<div class="sc-db-section-hdr">Recent Biometrics</div>${itemsHtml}`);
      }
    }

    if (this.catalog) {
      const filtered = filterBiometricCatalogMetrics(
        this.catalog.metrics,
        query,
        this.selectedCategoryFilterId
      );
      if (filtered.length > 0) {
        const itemsHtml = filtered
          .map((metric) => {
            const isSelected = this.selectedMetricId === metric.metricId;
            const unitsPreview = metric.units.map((u) => u.name).filter(Boolean).join(', ');
            const meta = [metric.categoryName, unitsPreview].filter(Boolean).join(' · ');
            return `
              <button type="button" class="sc-db-list-item ${isSelected ? 'is-selected' : ''}" data-db-metric-id="${metric.metricId}" role="option" aria-selected="${isSelected ? 'true' : 'false'}">
                <span>${escapeHtml(metric.name)}</span>
                <span class="sc-db-item-meta">${escapeHtml(meta)}</span>
              </button>
            `;
          })
          .join('');
        sections.push(
          `<div class="sc-db-section-hdr">All Biometrics (${filtered.length})</div>${itemsHtml}`
        );
      }
    }

    if (sections.length === 0) {
      return '<div class="sc-db-list-empty">No matching biometrics found. Try a different keyword.</div>';
    }
    return sections.join('');
  }

  private render(): void {
    if (!this.overlayEl || !this.ctx) return;
    const ctx = this.ctx;
    const isEdit = ctx.mode === 'edit';
    const title = isEdit ? 'Edit Biometric' : 'Add Biometric';

    const selectedMetric = this.getSelectedCatalogMetric();
    const units = this.getAvailableUnitsForSelectedMetric();
    const hasSelection = this.selectedMetricId > 0 && this.selectedUnitId > 0;
    const summaryAmount = this.amountStr.trim()
      ? `${this.amountStr.trim()}${this.selectedUnitName ? ` ${this.selectedUnitName}` : ''}`
      : '—';

    const categoryOptionsHtml = [
      `<option value="">All Categories</option>`,
      ...(this.catalog?.categories ?? []).map(
        (c) =>
          `<option value="${c.id}" ${this.selectedCategoryFilterId === c.id ? 'selected' : ''}>${escapeHtml(
            c.name
          )}</option>`
      ),
    ].join('');

    const unitOptionsHtml = units
      .map(
        (u) =>
          `<option value="${u.unitId}" ${u.unitId === this.selectedUnitId ? 'selected' : ''}>${escapeHtml(
            u.name
          )}</option>`
      )
      .join('');

    const mealGroupOptions = ctx.mealGroups.some((g) => g.index === this.selectedMealGroupIndex)
      ? ctx.mealGroups
      : [
          ...ctx.mealGroups,
          {
            index: this.selectedMealGroupIndex,
            label: `Group ${this.selectedMealGroupIndex}`,
            nextOrder: ctx.initialOrder,
          },
        ];
    const mealGroupOptionsHtml = mealGroupOptions
      .map(
        (g) =>
          `<option value="${g.index}" ${g.index === this.selectedMealGroupIndex ? 'selected' : ''}>${escapeHtml(
            g.label
          )}</option>`
      )
      .join('');

    const pickerSectionHtml = isEdit
      ? ''
      : `
        <div class="sc-db-search-row">
          <input
            type="search"
            id="sc-db-search-input"
            class="sc-db-input"
            placeholder="Search biometrics (e.g. weight, body fat, sleep, heart rate)…"
            value="${escapeHtml(this.searchQuery)}"
            ${this.submitting ? 'disabled' : ''}
          />
          <select id="sc-db-category-filter" class="sc-db-select" style="width: 150px; flex-shrink: 0;" ${this.submitting ? 'disabled' : ''}>
            ${categoryOptionsHtml}
          </select>
        </div>
        <div class="sc-db-list-box" id="sc-db-picker-list" role="listbox" aria-label="Biometrics">
          ${this.renderPickerListHtml()}
        </div>
      `;

    const selectedSummaryHtml = hasSelection
      ? `
        <div class="sc-db-selected-card">
          <div>
            <div class="sc-db-selected-name">${escapeHtml(this.selectedMetricName || `Metric #${this.selectedMetricId}`)}</div>
            <div class="sc-db-hint">${escapeHtml(selectedMetric?.categoryName || 'Biometric measurement')}</div>
          </div>
          <div class="sc-db-selected-val" id="sc-db-summary-val">${escapeHtml(summaryAmount)}</div>
        </div>
      `
      : `<div class="sc-db-hint">Select a recent biometric or search the Cronometer metric library above.</div>`;

    this.overlayEl.innerHTML = `
      <div class="sc-db-dialog">
        <div class="sc-db-header">
          <div>
            <div class="sc-db-title">${escapeHtml(title)}</div>
            <div class="sc-db-subtitle">${escapeHtml(formatFullDisplayDate(ctx.date))}</div>
          </div>
          <button type="button" class="sc-db-close" id="sc-db-close-btn" aria-label="Close" ${this.submitting ? 'disabled' : ''}>×</button>
        </div>

        <form id="sc-db-form" style="display: flex; flex-direction: column; min-height: 0;">
          <div class="sc-db-body">
            ${pickerSectionHtml}
            ${selectedSummaryHtml}

            <div class="sc-db-grid">
              <label class="sc-db-field">
                <span class="sc-db-label">Value</span>
                <input
                  type="number"
                  id="sc-db-amount-input"
                  class="sc-db-input"
                  step="any"
                  placeholder="Enter value…"
                  value="${escapeHtml(this.amountStr)}"
                  ${this.submitting || !hasSelection ? 'disabled' : ''}
                  required
                />
              </label>

              <label class="sc-db-field">
                <span class="sc-db-label">Unit</span>
                <select id="sc-db-unit-select" class="sc-db-select" ${this.submitting || !hasSelection || units.length === 0 ? 'disabled' : ''}>
                  ${unitOptionsHtml}
                </select>
              </label>
            </div>

            <div class="sc-db-grid">
              <label class="sc-db-field">
                <span class="sc-db-label">Meal Group</span>
                <select id="sc-db-meal-group-select" class="sc-db-select" ${this.submitting ? 'disabled' : ''}>
                  ${mealGroupOptionsHtml}
                </select>
              </label>

              <div class="sc-db-field">
                <label class="sc-db-label" for="sc-db-time-input">Time (optional)</label>
                <div class="sc-db-inline-row">
                  <input
                    type="time"
                    id="sc-db-time-input"
                    class="sc-db-input"
                    value="${escapeHtml(this.timeStr)}"
                    ${this.submitting ? 'disabled' : ''}
                  />
                  <button type="button" class="sc-db-btn" id="sc-db-clear-time-btn" title="Clear timestamp"${this.timeStr ? '' : ' hidden'}${this.submitting ? ' disabled' : ''}>Clear</button>
                </div>
              </div>
            </div>

            <div class="sc-db-hint">Press Ctrl+Enter to save or Esc to cancel.</div>
            ${this.errorText ? `<div class="sc-db-error" role="alert">${escapeHtml(this.errorText)}</div>` : ''}
          </div>

          <div class="sc-db-footer">
            <div class="sc-db-footer-group">
              ${
                isEdit && ctx.onRequestDelete
                  ? `<button type="button" class="sc-db-btn sc-db-btn-danger-outline" id="sc-db-delete-btn" ${this.submitting ? 'disabled' : ''}>Delete Biometric…</button>`
                  : ''
              }
            </div>
            <div class="sc-db-footer-group">
              <button type="button" class="sc-db-btn" id="sc-db-cancel-btn" ${this.submitting ? 'disabled' : ''}>Cancel</button>
              <button type="submit" class="sc-db-btn sc-db-btn-primary" id="sc-db-save-btn" ${this.submitting || !hasSelection ? 'disabled' : ''}>
                ${this.submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Biometric'}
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

    root.querySelector('#sc-db-close-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-db-cancel-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-db-delete-btn')?.addEventListener('click', () => {
      if (this.submitting || !ctx.onRequestDelete) return;
      const onDelete = ctx.onRequestDelete;
      this.close(false);
      onDelete();
    });

    const pickerBox = root.querySelector<HTMLElement>('#sc-db-picker-list');
    pickerBox?.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const recentBtn = target?.closest<HTMLButtonElement>('[data-db-recent-idx]');
      if (recentBtn) {
        const idx = Number.parseInt(recentBtn.dataset.dbRecentIdx ?? '', 10);
        const item = this.visibleRecent[idx];
        if (item) this.selectRecentBiometric(item);
        return;
      }
      const metricBtn = target?.closest<HTMLButtonElement>('[data-db-metric-id]');
      if (metricBtn) {
        const metricId = Number.parseInt(metricBtn.dataset.dbMetricId ?? '', 10);
        const metric = this.catalog?.metricsById[metricId];
        if (metric) this.selectCatalogMetric(metric);
      }
    });

    const searchInput = root.querySelector<HTMLInputElement>('#sc-db-search-input');
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      if (pickerBox) {
        pickerBox.innerHTML = this.renderPickerListHtml();
      }
    });

    const categoryFilter = root.querySelector<HTMLSelectElement>('#sc-db-category-filter');
    categoryFilter?.addEventListener('change', () => {
      const val = Number.parseInt(categoryFilter.value, 10);
      this.selectedCategoryFilterId = Number.isInteger(val) && val > 0 ? val : null;
      if (pickerBox) {
        pickerBox.innerHTML = this.renderPickerListHtml();
      }
    });

    const amountInput = root.querySelector<HTMLInputElement>('#sc-db-amount-input');
    amountInput?.addEventListener('input', () => {
      this.amountStr = amountInput.value;
      this.updateSummaryDomOnly();
    });

    const unitSelect = root.querySelector<HTMLSelectElement>('#sc-db-unit-select');
    unitSelect?.addEventListener('change', () => {
      const nextUnitId = Number.parseInt(unitSelect.value, 10);
      const units = this.getAvailableUnitsForSelectedMetric();
      const matched = units.find((u) => u.unitId === nextUnitId);
      if (matched) {
        this.selectedUnitId = matched.unitId;
        this.selectedUnitName = matched.name;
        this.updateSummaryDomOnly();
      }
    });

    const mealGroupSelect = root.querySelector<HTMLSelectElement>('#sc-db-meal-group-select');
    mealGroupSelect?.addEventListener('change', () => {
      const nextGroup = Number.parseInt(mealGroupSelect.value, 10);
      if (Number.isInteger(nextGroup) && nextGroup >= 0) {
        this.selectedMealGroupIndex = nextGroup;
      }
    });

    const timeInput = root.querySelector<HTMLInputElement>('#sc-db-time-input');
    const clearTimeBtn = root.querySelector<HTMLButtonElement>('#sc-db-clear-time-btn');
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

    const form = root.querySelector<HTMLFormElement>('#sc-db-form');
    form?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void this.handleSubmit();
    });
  }

  private async handleSubmit(): Promise<void> {
    if (!this.ctx || this.submitting) return;
    const ctx = this.ctx;
    const sessionId = this.openSessionId;

    if (this.selectedMetricId <= 0 || this.selectedUnitId <= 0) {
      this.errorText = 'Please select a biometric metric before saving.';
      this.render();
      return;
    }

    const amount = Number.parseFloat(this.amountStr);
    if (!Number.isFinite(amount)) {
      this.errorText = 'Please enter a valid numeric biometric value.';
      this.render();
      return;
    }

    const movedGroup =
      ctx.mode === 'add' || this.selectedMealGroupIndex !== ctx.initialGroupIndex;
    const targetGroupMeta = ctx.mealGroups.find((g) => g.index === this.selectedMealGroupIndex);
    const nextOrder = movedGroup ? (targetGroupMeta?.nextOrder ?? 1) : ctx.initialOrder;

    this.submitting = true;
    this.errorText = null;
    this.render();

    try {
      await ctx.onSubmit({
        mode: ctx.mode,
        entryId: ctx.mode === 'edit' ? (ctx.entryId ?? null) : null,
        metricId: this.selectedMetricId,
        metricName: this.selectedMetricName.trim() || `Metric #${this.selectedMetricId}`,
        unitId: this.selectedUnitId,
        unitName: this.selectedUnitName.trim(),
        amount,
        group: this.selectedMealGroupIndex,
        order: nextOrder,
        time: normalizeTimeToHm(this.timeStr),
      });
      if (sessionId !== this.openSessionId || this.ctx !== ctx || !this.overlayEl) return;
      this.close();
    } catch (err) {
      if (sessionId !== this.openSessionId || this.ctx !== ctx || !this.overlayEl) return;
      this.submitting = false;
      this.errorText =
        err instanceof Error ? err.message : 'Could not save biometric in Cronometer.';
      this.render();
    }
  }
}
