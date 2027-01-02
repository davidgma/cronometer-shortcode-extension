// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP Day View modal for adding and editing Cronometer diary exercises,
 * featuring Recent Exercises, live search across Cronometer's 211-activity library,
 * effort/intensity selection, exact MET calorie-burn auto-calculation with manual
 * calorie override, meal group placement, and optional HH:MM timestamp.
 * Docs:
 * - ARIA dialog role: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles/dialog_role
 * - HTMLInputElement (number/time): https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate } from './calendarPanel.ts';
import { formatFullDisplayDate } from './dayView.ts';
import { DayMealGroupOption, RecentExerciseItem } from './directApiClient.ts';
import {
  computeExerciseBurnedKcal,
  ExerciseCatalogActivity,
  ExerciseCatalogData,
  ExerciseCatalogSpec,
  formatExerciseSpecDisplayName,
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

export const DAY_EXERCISE_MODAL_ID = 'cronometer-sc-day-exercise-modal';
const DAY_EXERCISE_STYLE_ID = 'cronometer-sc-day-exercise-style';
const FALLBACK_WEIGHT_LBS = 154.3235835; // 70 kg fallback when no body weight is present yet

export type DayExerciseModalMode = 'add' | 'edit';

export interface DayExerciseSubmitPayload {
  mode: DayExerciseModalMode;
  entryId: string | null;
  activityId: number;
  activitySpecId: number;
  name: string;
  minutes: number;
  /** Positive calories burned magnitude (kcal). */
  burnedKcal: number;
  calorieOverride: boolean;
  weightLbs: number;
  group: number;
  order: number;
  /** Normalized "HH:MM" or empty string when cleared. */
  time: string;
}

export interface DayExerciseModalContext {
  mode: DayExerciseModalMode;
  date: CalendarDate;
  theme: ThemeMode;
  mealGroups: DayMealGroupOption[];
  initialGroupIndex: number;
  initialOrder: number;
  /** Best known user body weight in lbs (0 if unknown — falls back to recent exercises or 70 kg). */
  defaultWeightLbs: number;
  loadCatalog(): Promise<ExerciseCatalogData | null>;
  loadRecent(): Promise<RecentExerciseItem[]>;
  entryId?: string | null;
  initialActivityId?: number;
  initialActivitySpecId?: number;
  initialName?: string;
  initialMinutes?: number;
  /** Positive burned calories magnitude when editing. */
  initialBurnedKcal?: number;
  initialCalorieOverride?: boolean;
  initialTime?: string;
  onSubmit(payload: DayExerciseSubmitPayload): Promise<void>;
  onRequestDelete?(): void;
}

export interface DayExerciseModalPort {
  open(ctx: DayExerciseModalContext): void;
  setTheme(theme: ThemeMode): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

function formatKcalInputValue(kcal: number): string {
  if (!Number.isFinite(kcal) || kcal < 0) return '0';
  const rounded = Math.round(kcal * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Filters and ranks Cronometer's exercise catalog activities by search query tokens
 * (matching activity name, keywords, category, and group) and optional group filter.
 */
export function filterExerciseCatalogActivities(
  activities: readonly ExerciseCatalogActivity[],
  query: string,
  groupId: number | null = null
): ExerciseCatalogActivity[] {
  const trimmed = query.trim().toLowerCase();
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];

  const scored: Array<{ activity: ExerciseCatalogActivity; score: number }> = [];
  for (const act of activities) {
    if (groupId !== null && act.groupId !== groupId) continue;
    if (tokens.length === 0) {
      scored.push({ activity: act, score: 0 });
      continue;
    }
    const nameLower = act.name.toLowerCase();
    const keywordsLower = act.keywords.toLowerCase();
    const catLower = act.categoryName.toLowerCase();
    const groupLower = act.groupName.toLowerCase();
    const haystack = `${nameLower} ${keywordsLower} ${catLower} ${groupLower}`;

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
      } else if (keywordsLower.includes(token)) {
        score += 30;
      } else {
        score += 15;
      }
    }
    if (allMatched) {
      if (nameLower === trimmed) score += 150;
      else if (nameLower.startsWith(trimmed)) score += 90;
      scored.push({ activity: act, score });
    }
  }

  scored.sort(
    (a, b) => b.score - a.score || a.activity.name.localeCompare(b.activity.name)
  );
  return scored.map((entry) => entry.activity);
}

/** Deduplicates recent exercises by activityId + activitySpecId + normalized name. */
export function deduplicateRecentExercises(
  recent: readonly RecentExerciseItem[]
): RecentExerciseItem[] {
  const seen = new Set<string>();
  const result: RecentExerciseItem[] = [];
  for (const item of recent) {
    const key = `${item.activityId}:${item.activitySpecId}:${item.name.trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function buildExerciseModalCss(): string {
  return `
    #${DAY_EXERCISE_MODAL_ID} {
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

    #${DAY_EXERCISE_MODAL_ID}[data-theme="light"] {
      --de-bg: #ffffff;
      --de-bg-subtle: #f8fafc;
      --de-bg-hover: #f1f5f9;
      --de-bg-selected: #eff6ff;
      --de-border: #cbd5e1;
      --de-border-soft: #e2e8f0;
      --de-text: #0f172a;
      --de-text-muted: #475569;
      --de-accent: #2563eb;
      --de-accent-hover: #1d4ed8;
      --de-green: #15803d;
      --de-green-bg: #f0fdf4;
      --de-green-border: #bbf7d0;
      --de-red: #dc2626;
      --de-red-bg: #fef2f2;
      --de-red-border: #fecaca;
    }

    #${DAY_EXERCISE_MODAL_ID}[data-theme="dark"] {
      --de-bg: #0f172a;
      --de-bg-subtle: #1e293b;
      --de-bg-hover: #263449;
      --de-bg-selected: #172554;
      --de-border: #334155;
      --de-border-soft: #1e293b;
      --de-text: #f8fafc;
      --de-text-muted: #94a3b8;
      --de-accent: #3b82f6;
      --de-accent-hover: #2563eb;
      --de-green: #4ade80;
      --de-green-bg: #052e16;
      --de-green-border: #166534;
      --de-red: #ef4444;
      --de-red-bg: #450a0a;
      --de-red-border: #991b1b;
    }

    .sc-de-dialog {
      width: min(640px, 96vw);
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      background: var(--de-bg);
      color: var(--de-text);
      border: 1px solid var(--de-border);
      border-radius: 10px;
      box-shadow: 0 22px 60px rgba(0, 0, 0, 0.34);
      overflow: hidden;
    }

    .sc-de-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--de-border-soft);
      background: var(--de-bg-subtle);
    }

    .sc-de-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--de-text);
      line-height: 1.3;
    }

    .sc-de-subtitle {
      font-size: 12px;
      color: var(--de-text-muted);
      margin-top: 2px;
    }

    .sc-de-close {
      background: transparent;
      border: 1px solid var(--de-border);
      border-radius: 6px;
      color: var(--de-text-muted);
      width: 28px;
      height: 28px;
      font-size: 16px;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }

    .sc-de-close:hover {
      color: var(--de-text);
      border-color: var(--de-accent);
    }

    .sc-de-body {
      padding: 14px 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .sc-de-search-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .sc-de-list-box {
      border: 1px solid var(--de-border);
      border-radius: 8px;
      background: var(--de-bg);
      max-height: 210px;
      overflow-y: auto;
    }

    .sc-de-section-hdr {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 5px 10px;
      font-size: 11px;
      font-weight: 600;
      color: var(--de-text-muted);
      background: var(--de-bg-subtle);
      border-bottom: 1px solid var(--de-border-soft);
    }

    .sc-de-list-item {
      width: 100%;
      text-align: left;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 10px;
      border: none;
      border-bottom: 1px solid var(--de-border-soft);
      background: transparent;
      color: var(--de-text);
      font-size: 12.5px;
      cursor: pointer;
      font-family: inherit;
    }

    .sc-de-list-item:last-child {
      border-bottom: none;
    }

    .sc-de-list-item:hover {
      background: var(--de-bg-hover);
    }

    .sc-de-list-item.is-selected {
      background: var(--de-bg-selected);
      color: var(--de-accent);
      font-weight: 600;
    }

    .sc-de-item-meta {
      font-size: 11.5px;
      color: var(--de-text-muted);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .sc-de-list-empty {
      padding: 16px 12px;
      font-size: 12.5px;
      color: var(--de-text-muted);
      text-align: center;
    }

    .sc-de-selected-card {
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--de-green-border);
      background: var(--de-green-bg);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-de-selected-name {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--de-text);
    }

    .sc-de-selected-kcal {
      font-size: 13px;
      font-weight: 700;
      color: var(--de-green);
      white-space: nowrap;
    }

    .sc-de-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .sc-de-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }

    .sc-de-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--de-text-muted);
    }

    .sc-de-input,
    .sc-de-select {
      width: 100%;
      box-sizing: border-box;
      padding: 7px 10px;
      border: 1px solid var(--de-border);
      border-radius: 6px;
      background: var(--de-bg);
      color: var(--de-text);
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }

    .sc-de-input:focus,
    .sc-de-select:focus {
      border-color: var(--de-accent);
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.16);
    }

    .sc-de-inline-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    .sc-de-check-row {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--de-text-muted);
      cursor: pointer;
      margin-top: 2px;
    }

    .sc-de-hint {
      font-size: 11.5px;
      color: var(--de-text-muted);
    }

    .sc-de-error {
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--de-red-border);
      background: var(--de-red-bg);
      color: var(--de-red);
      font-size: 12px;
      line-height: 1.4;
    }

    .sc-de-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 18px;
      border-top: 1px solid var(--de-border-soft);
      background: var(--de-bg-subtle);
      flex-wrap: wrap;
    }

    .sc-de-footer-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-de-btn {
      padding: 7px 13px;
      border-radius: 6px;
      border: 1px solid var(--de-border);
      background: var(--de-bg);
      color: var(--de-text);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }

    .sc-de-btn:hover:not(:disabled) {
      border-color: var(--de-accent);
    }

    .sc-de-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .sc-de-btn-primary {
      background: var(--de-accent);
      border-color: var(--de-accent);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-de-btn-primary:hover:not(:disabled) {
      background: var(--de-accent-hover);
      border-color: var(--de-accent-hover);
    }

    .sc-de-btn-danger-outline {
      background: transparent;
      border-color: var(--de-red-border);
      color: var(--de-red);
    }

    .sc-de-btn-danger-outline:hover:not(:disabled) {
      background: var(--de-red-bg);
      border-color: var(--de-red);
    }

    .sc-de-btn:focus-visible,
    .sc-de-close:focus-visible,
    .sc-de-list-item:focus-visible {
      outline: 2px solid var(--de-accent);
      outline-offset: 2px;
    }
  `;
}

function ensureExerciseModalStyles(): void {
  if (document.getElementById(DAY_EXERCISE_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DAY_EXERCISE_STYLE_ID;
  style.textContent = buildExerciseModalCss();
  document.head.appendChild(style);
}

/**
 * OOP dialog controller for adding and editing Cronometer diary exercises.
 * Mounts its overlay on open and removes it completely on close so global modal
 * guards (`document.getElementById(DAY_EXERCISE_MODAL_ID)`) stay exact.
 */
export class DayExerciseModal implements DayExerciseModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private ctx: DayExerciseModalContext | null = null;
  private openSessionId = 0;

  private catalog: ExerciseCatalogData | null = null;
  private recent: RecentExerciseItem[] = [];
  private visibleRecent: RecentExerciseItem[] = [];
  private loadingData = false;
  private catalogLoadError: string | null = null;

  private searchQuery = '';
  private selectedGroupFilterId: number | null = null;

  private selectedActivityId = 0;
  private selectedSpecId = 0;
  private selectedBaseName = '';
  private selectedDisplayName = '';
  /** Fallback kcal-per-minute rate used for legacy (`activitySpecId === 0`) entries. */
  private legacyKcalPerMin: number | null = null;

  private minutesStr = '30';
  private caloriesStr = '0';
  private calorieOverride = false;
  private weightLbs = FALLBACK_WEIGHT_LBS;
  private hadAuthoritativeWeight = false;

  private selectedMealGroupIndex = 0;
  private timeStr = '';
  private submitting = false;
  private errorText: string | null = null;
  private previouslyFocusedEl: HTMLElement | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;

  public open(ctx: DayExerciseModalContext): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    ensureExerciseModalStyles();

    this.openSessionId += 1;
    const sessionId = this.openSessionId;

    this.ctx = ctx;
    this.catalog = null;
    this.recent = [];
    this.visibleRecent = [];
    this.loadingData = true;
    this.catalogLoadError = null;
    this.searchQuery = '';
    this.selectedGroupFilterId = null;
    this.submitting = false;
    this.errorText = null;

    this.hadAuthoritativeWeight =
      Number.isFinite(ctx.defaultWeightLbs) && ctx.defaultWeightLbs > 0;
    this.weightLbs = this.hadAuthoritativeWeight ? ctx.defaultWeightLbs : FALLBACK_WEIGHT_LBS;

    this.selectedMealGroupIndex = ctx.initialGroupIndex;
    this.timeStr =
      ctx.initialTime !== undefined
        ? normalizeTimeToHm(ctx.initialTime)
        : ctx.mode === 'add'
          ? formatLocalTimeHm()
          : '';

    if (ctx.mode === 'edit') {
      this.selectedActivityId = ctx.initialActivityId ?? 0;
      this.selectedSpecId = ctx.initialActivitySpecId ?? 0;
      this.selectedDisplayName = (ctx.initialName ?? '').trim();
      this.selectedBaseName = this.selectedDisplayName;
      const initMinutes =
        typeof ctx.initialMinutes === 'number' && ctx.initialMinutes > 0
          ? ctx.initialMinutes
          : 30;
      const initBurned =
        typeof ctx.initialBurnedKcal === 'number' && Number.isFinite(ctx.initialBurnedKcal)
          ? Math.abs(ctx.initialBurnedKcal)
          : 0;
      this.minutesStr = String(Math.round(initMinutes * 100) / 100);
      this.caloriesStr = formatKcalInputValue(initBurned);
      this.calorieOverride = Boolean(ctx.initialCalorieOverride);
      this.legacyKcalPerMin = initMinutes > 0 && initBurned > 0 ? initBurned / initMinutes : null;
    } else {
      this.selectedActivityId = 0;
      this.selectedSpecId = 0;
      this.selectedBaseName = '';
      this.selectedDisplayName = '';
      this.legacyKcalPerMin = null;
      this.minutesStr = '30';
      this.caloriesStr = '0';
      this.calorieOverride = false;
    }

    const div = document.createElement('div');
    div.id = DAY_EXERCISE_MODAL_ID;
    div.dataset.theme = ctx.theme;
    div.setAttribute('role', 'dialog');
    div.setAttribute('aria-modal', 'true');
    div.setAttribute('aria-label', ctx.mode === 'edit' ? 'Edit Exercise' : 'Add Exercise');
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
    void this.loadAsyncExerciseData(sessionId, ctx);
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
    document.getElementById(DAY_EXERCISE_STYLE_ID)?.remove();
  }

  private async loadAsyncExerciseData(
    sessionId: number,
    ctx: DayExerciseModalContext
  ): Promise<void> {
    try {
      let catalogError: string | null = null;
      const [catalog, recent] = await Promise.all([
        ctx.loadCatalog().catch((err) => {
          console.warn('[Cronometer Shortcode] Failed to load exercise catalog:', err);
          catalogError =
            err instanceof Error ? err.message : 'Could not load the Cronometer exercise library.';
          return null;
        }),
        ctx.loadRecent().catch((err) => {
          console.warn('[Cronometer Shortcode] Failed to load recent exercises:', err);
          return [] as RecentExerciseItem[];
        }),
      ]);
      if (sessionId !== this.openSessionId || !this.isOpen()) return;

      this.catalog = catalog;
      this.catalogLoadError = catalog ? null : catalogError;
      this.recent = deduplicateRecentExercises(recent);
      this.loadingData = false;

      if (!this.hadAuthoritativeWeight) {
        const recentWeight = this.recent.find((r) => r.weightLbs > 0)?.weightLbs;
        if (recentWeight && recentWeight > 0) {
          this.weightLbs = recentWeight;
          this.hadAuthoritativeWeight = true;
        }
      }

      if (ctx.mode === 'edit' && this.selectedActivityId > 0 && this.catalog) {
        const act = this.catalog.activitiesById[this.selectedActivityId];
        if (act) {
          this.selectedBaseName = act.name;
          const matchedSpec = act.specs.find((s) => s.specId === this.selectedSpecId);
          if (matchedSpec && !this.calorieOverride) {
            this.recomputeCaloriesFromCurrentSpec();
          }
        }
      }

      // Preserve search input focus if user already started typing
      const activeId = document.activeElement?.id;
      this.render();
      if (activeId === 'sc-de-search-input') {
        const searchEl = this.overlayEl?.querySelector<HTMLInputElement>('#sc-de-search-input');
        if (searchEl) {
          searchEl.focus();
          const len = searchEl.value.length;
          searchEl.setSelectionRange(len, len);
        }
      }
    } catch (err) {
      if (sessionId !== this.openSessionId || !this.isOpen()) return;
      console.warn('[Cronometer Shortcode] Unexpected error loading exercise data:', err);
      this.loadingData = false;
      this.catalogLoadError =
        err instanceof Error ? err.message : 'Could not load Cronometer exercises.';
      this.render();
    }
  }

  private focusInitialInput(): void {
    const selector = this.ctx?.mode === 'edit' ? '#sc-de-minutes-input' : '#sc-de-search-input';
    const input = this.overlayEl?.querySelector<HTMLInputElement>(selector);
    if (input) {
      input.focus();
      input.select();
    }
  }

  private getSelectedCatalogActivity(): ExerciseCatalogActivity | null {
    if (!this.catalog || this.selectedActivityId <= 0) return null;
    return this.catalog.activitiesById[this.selectedActivityId] ?? null;
  }

  private getSelectedCatalogSpec(): ExerciseCatalogSpec | null {
    const act = this.getSelectedCatalogActivity();
    if (!act || act.specs.length === 0) return null;
    return act.specs.find((s) => s.specId === this.selectedSpecId) ?? null;
  }

  private parseMinutes(): number {
    const num = Number.parseFloat(this.minutesStr);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  private computeAutoBurnedKcal(): number | null {
    const minutes = this.parseMinutes();
    if (minutes <= 0) return 0;

    const spec = this.getSelectedCatalogSpec();
    if (spec) {
      return computeExerciseBurnedKcal(spec.met, this.weightLbs, minutes);
    }

    if (this.legacyKcalPerMin !== null && this.legacyKcalPerMin > 0) {
      return Math.round(this.legacyKcalPerMin * minutes * 1e4) / 1e4;
    }

    return null;
  }

  private recomputeCaloriesFromCurrentSpec(): void {
    const autoKcal = this.computeAutoBurnedKcal();
    if (autoKcal !== null) {
      this.caloriesStr = formatKcalInputValue(autoKcal);
    }
  }

  private selectCatalogActivity(activity: ExerciseCatalogActivity): void {
    this.selectedActivityId = activity.activityId;
    this.selectedBaseName = activity.name;
    this.legacyKcalPerMin = null;
    this.calorieOverride = false;

    const defaultSpec =
      activity.specs.find((s) => s.intensityOrdinal === 2) ??
      activity.specs.find((s) => s.intensityOrdinal === 1) ??
      activity.specs[0] ??
      null;
    this.selectedSpecId = defaultSpec?.specId ?? 0;
    this.selectedDisplayName = formatExerciseSpecDisplayName(
      activity.name,
      defaultSpec?.intensityLabel
    );
    this.recomputeCaloriesFromCurrentSpec();
    this.errorText = null;
    this.render();
    const minEl = this.overlayEl?.querySelector<HTMLInputElement>('#sc-de-minutes-input');
    minEl?.focus();
    minEl?.select();
  }

  private selectRecentExercise(item: RecentExerciseItem): void {
    this.selectedActivityId = item.activityId;
    this.selectedSpecId = item.activitySpecId;
    this.selectedDisplayName = item.name;
    const catalogAct = this.catalog?.activitiesById[item.activityId];
    this.selectedBaseName = catalogAct ? catalogAct.name : item.name;
    if (item.weightLbs > 0 && !this.hadAuthoritativeWeight) {
      this.weightLbs = item.weightLbs;
      this.hadAuthoritativeWeight = true;
    }
    this.minutesStr = String(Math.round(item.minutes * 100) / 100);
    this.calorieOverride = item.calorieOverride;
    this.legacyKcalPerMin =
      item.minutes > 0 && item.burnedKcal > 0 ? item.burnedKcal / item.minutes : null;

    if (item.calorieOverride) {
      this.caloriesStr = formatKcalInputValue(item.burnedKcal);
    } else {
      const autoKcal = this.computeAutoBurnedKcal();
      this.caloriesStr = formatKcalInputValue(autoKcal !== null ? autoKcal : item.burnedKcal);
    }

    this.errorText = null;
    this.render();
    const minEl = this.overlayEl?.querySelector<HTMLInputElement>('#sc-de-minutes-input');
    minEl?.focus();
    minEl?.select();
  }

  private updateCalorieSummaryDomOnly(): void {
    const kcalBadge = this.overlayEl?.querySelector<HTMLElement>('#sc-de-summary-kcal');
    const calInput = this.overlayEl?.querySelector<HTMLInputElement>('#sc-de-calories-input');
    const parsedCal = Number.parseFloat(this.caloriesStr);
    const displayKcal = Number.isFinite(parsedCal) && parsedCal >= 0 ? parsedCal : 0;
    if (kcalBadge) {
      kcalBadge.textContent = `-${Math.round(displayKcal)} kcal`;
    }
    if (calInput && document.activeElement !== calInput) {
      calInput.value = this.caloriesStr;
    }
  }

  private renderPickerListHtml(): string {
    const query = this.searchQuery.trim();
    const queryLower = query.toLowerCase();
    this.visibleRecent = [];

    if (this.loadingData && !this.catalog && this.recent.length === 0) {
      return '<div class="sc-de-list-empty">Loading Cronometer exercises…</div>';
    }

    const sections: string[] = [];

    if (!this.catalog && this.catalogLoadError) {
      sections.push(
        `<div class="sc-de-error" role="alert" style="margin: 8px;">Could not load the exercise library: ${escapeHtml(this.catalogLoadError)}</div>`
      );
    }

    // Recent exercises (shown when no group filter is active, filtered by query if typed)
    if (this.selectedGroupFilterId === null && this.recent.length > 0) {
      const matchingRecent = queryLower
        ? this.recent.filter((r) => r.name.toLowerCase().includes(queryLower))
        : this.recent;
      if (matchingRecent.length > 0) {
        const shownRecent = matchingRecent.slice(0, 12);
        this.visibleRecent = shownRecent;
        const itemsHtml = shownRecent
          .map((item, idx) => {
            const isSelected =
              this.selectedActivityId === item.activityId &&
              this.selectedSpecId === item.activitySpecId &&
              this.selectedDisplayName.toLowerCase() === item.name.toLowerCase();
            return `
              <button type="button" class="sc-de-list-item ${isSelected ? 'is-selected' : ''}" data-de-recent-idx="${idx}" role="option" aria-selected="${isSelected ? 'true' : 'false'}">
                <span>${escapeHtml(item.name)}</span>
                <span class="sc-de-item-meta">${escapeHtml(String(Math.round(item.minutes * 10) / 10))} min · -${Math.round(item.burnedKcal)} kcal</span>
              </button>
            `;
          })
          .join('');
        sections.push(`<div class="sc-de-section-hdr">Recent Exercises</div>${itemsHtml}`);
      }
    }

    // Full 211-activity library
    if (this.catalog) {
      const filtered = filterExerciseCatalogActivities(
        this.catalog.activities,
        query,
        this.selectedGroupFilterId
      );
      if (filtered.length > 0) {
        const shown = filtered.slice(0, 60);
        const itemsHtml = shown
          .map((act) => {
            const isSelected = this.selectedActivityId === act.activityId;
            const meta = act.groupName || act.categoryName || `${act.specs.length} efforts`;
            return `
              <button type="button" class="sc-de-list-item ${isSelected ? 'is-selected' : ''}" data-de-activity-id="${act.activityId}" role="option" aria-selected="${isSelected ? 'true' : 'false'}">
                <span>${escapeHtml(act.name)}</span>
                <span class="sc-de-item-meta">${escapeHtml(meta)}</span>
              </button>
            `;
          })
          .join('');
        const label =
          filtered.length > shown.length
            ? `All Activities (showing ${shown.length} of ${filtered.length})`
            : `All Activities (${filtered.length})`;
        sections.push(`<div class="sc-de-section-hdr">${escapeHtml(label)}</div>${itemsHtml}`);
      }
    }

    if (sections.length === 0) {
      return '<div class="sc-de-list-empty">No matching exercises found. Try a different keyword.</div>';
    }
    return sections.join('');
  }

  private render(): void {
    if (!this.overlayEl || !this.ctx) return;
    const ctx = this.ctx;
    const isEdit = ctx.mode === 'edit';
    const title = isEdit ? 'Edit Exercise' : 'Add Exercise';

    const selectedAct = this.getSelectedCatalogActivity();
    const specs = selectedAct?.specs ?? [];
    const hasSelection = this.selectedActivityId > 0 && this.selectedDisplayName.length > 0;
    const parsedCal = Number.parseFloat(this.caloriesStr);
    const displayKcal = Number.isFinite(parsedCal) && parsedCal >= 0 ? parsedCal : 0;

    const groupFilterOptionsHtml = [
      `<option value="">All Categories</option>`,
      ...(this.catalog?.groups ?? []).map(
        (g) =>
          `<option value="${g.id}" ${this.selectedGroupFilterId === g.id ? 'selected' : ''}>${escapeHtml(
            g.name
          )}</option>`
      ),
    ].join('');

    const effortOptionsHtml = specs
      .map(
        (s) =>
          `<option value="${s.specId}" ${s.specId === this.selectedSpecId ? 'selected' : ''}>${escapeHtml(
            `${s.intensityLabel} (${s.met.toFixed(1)} MET)`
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
        <div class="sc-de-search-row">
          <input
            type="search"
            id="sc-de-search-input"
            class="sc-de-input"
            placeholder="Search exercises (e.g. walking, running, yoga, cycling)…"
            value="${escapeHtml(this.searchQuery)}"
            ${this.submitting ? 'disabled' : ''}
          />
          <select id="sc-de-group-filter" class="sc-de-select" style="width: 170px; flex-shrink: 0;" ${this.submitting ? 'disabled' : ''}>
            ${groupFilterOptionsHtml}
          </select>
        </div>
        <div class="sc-de-list-box" id="sc-de-picker-list" role="listbox" aria-label="Exercises">
          ${this.renderPickerListHtml()}
        </div>
      `;

    const selectedSummaryHtml = hasSelection
      ? `
        <div class="sc-de-selected-card">
          <div>
            <div class="sc-de-selected-name">${escapeHtml(this.selectedDisplayName)}</div>
            <div class="sc-de-hint">
              ${
                specs.length > 0 && this.getSelectedCatalogSpec()
                  ? `MET ${this.getSelectedCatalogSpec()!.met.toFixed(1)} · ${Math.round(this.weightLbs * 0.45359237 * 10) / 10} kg (${Math.round(this.weightLbs * 10) / 10} lbs)`
                  : 'Custom / legacy Cronometer activity'
              }
            </div>
          </div>
          <div class="sc-de-selected-kcal" id="sc-de-summary-kcal">-${Math.round(displayKcal)} kcal</div>
        </div>
      `
      : `<div class="sc-de-hint">Select a recent exercise or search the Cronometer activity library above.</div>`;

    this.overlayEl.innerHTML = `
      <div class="sc-de-dialog">
        <div class="sc-de-header">
          <div>
            <div class="sc-de-title">${escapeHtml(title)}</div>
            <div class="sc-de-subtitle">${escapeHtml(formatFullDisplayDate(ctx.date))}</div>
          </div>
          <button type="button" class="sc-de-close" id="sc-de-close-btn" aria-label="Close" ${this.submitting ? 'disabled' : ''}>×</button>
        </div>

        <form id="sc-de-form" style="display: flex; flex-direction: column; min-height: 0;">
          <div class="sc-de-body">
            ${pickerSectionHtml}
            ${selectedSummaryHtml}

            ${
              specs.length > 0
                ? `
                  <label class="sc-de-field">
                    <span class="sc-de-label">Effort / Intensity</span>
                    <select id="sc-de-effort-select" class="sc-de-select" ${this.submitting || !hasSelection ? 'disabled' : ''}>
                      ${effortOptionsHtml}
                    </select>
                  </label>
                `
                : ''
            }

            <div class="sc-de-grid">
              <label class="sc-de-field">
                <span class="sc-de-label">Duration (minutes)</span>
                <input
                  type="number"
                  id="sc-de-minutes-input"
                  class="sc-de-input"
                  min="0.5"
                  max="1440"
                  step="any"
                  value="${escapeHtml(this.minutesStr)}"
                  ${this.submitting || !hasSelection ? 'disabled' : ''}
                  required
                />
              </label>

              <div class="sc-de-field">
                <label class="sc-de-label" for="sc-de-calories-input">Calories Burned (kcal)</label>
                <div class="sc-de-inline-row">
                  <input
                    type="number"
                    id="sc-de-calories-input"
                    class="sc-de-input"
                    min="0"
                    max="25000"
                    step="any"
                    value="${escapeHtml(this.caloriesStr)}"
                    ${this.submitting || !hasSelection ? 'disabled' : ''}
                    required
                  />
                  ${
                    this.calorieOverride && this.computeAutoBurnedKcal() !== null
                      ? `<button type="button" class="sc-de-btn" id="sc-de-reset-kcal-btn" title="Recalculate from MET formula" ${this.submitting ? 'disabled' : ''}>Auto</button>`
                      : ''
                  }
                </div>
                <label class="sc-de-check-row">
                  <input
                    type="checkbox"
                    id="sc-de-override-check"
                    ${this.calorieOverride ? 'checked' : ''}
                    ${this.submitting || !hasSelection ? 'disabled' : ''}
                  />
                  <span>Manual calorie override</span>
                </label>
              </div>
            </div>

            <div class="sc-de-grid">
              <label class="sc-de-field">
                <span class="sc-de-label">Meal Group</span>
                <select id="sc-de-meal-group-select" class="sc-de-select" ${this.submitting ? 'disabled' : ''}>
                  ${mealGroupOptionsHtml}
                </select>
              </label>

              <div class="sc-de-field">
                <label class="sc-de-label" for="sc-de-time-input">Time (optional)</label>
                <div class="sc-de-inline-row">
                  <input
                    type="time"
                    id="sc-de-time-input"
                    class="sc-de-input"
                    value="${escapeHtml(this.timeStr)}"
                    ${this.submitting ? 'disabled' : ''}
                  />
                  <button type="button" class="sc-de-btn" id="sc-de-clear-time-btn" title="Clear timestamp"${this.timeStr ? '' : ' hidden'}${this.submitting ? ' disabled' : ''}>Clear</button>
                </div>
              </div>
            </div>

            <div class="sc-de-hint">Press Ctrl+Enter to save or Esc to cancel.</div>
            ${this.errorText ? `<div class="sc-de-error" role="alert">${escapeHtml(this.errorText)}</div>` : ''}
          </div>

          <div class="sc-de-footer">
            <div class="sc-de-footer-group">
              ${
                isEdit && ctx.onRequestDelete
                  ? `<button type="button" class="sc-de-btn sc-de-btn-danger-outline" id="sc-de-delete-btn" ${this.submitting ? 'disabled' : ''}>Delete Exercise…</button>`
                  : ''
              }
            </div>
            <div class="sc-de-footer-group">
              <button type="button" class="sc-de-btn" id="sc-de-cancel-btn" ${this.submitting ? 'disabled' : ''}>Cancel</button>
              <button type="submit" class="sc-de-btn sc-de-btn-primary" id="sc-de-save-btn" ${this.submitting || !hasSelection ? 'disabled' : ''}>
                ${this.submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Exercise'}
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

    root.querySelector('#sc-de-close-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-de-cancel-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-de-delete-btn')?.addEventListener('click', () => {
      if (this.submitting || !ctx.onRequestDelete) return;
      const onDelete = ctx.onRequestDelete;
      this.close(false);
      onDelete();
    });

    const pickerBox = root.querySelector<HTMLElement>('#sc-de-picker-list');
    pickerBox?.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const recentBtn = target?.closest<HTMLButtonElement>('[data-de-recent-idx]');
      if (recentBtn) {
        const idx = Number.parseInt(recentBtn.dataset.deRecentIdx ?? '', 10);
        const item = this.visibleRecent[idx];
        if (item) this.selectRecentExercise(item);
        return;
      }
      const actBtn = target?.closest<HTMLButtonElement>('[data-de-activity-id]');
      if (actBtn) {
        const actId = Number.parseInt(actBtn.dataset.deActivityId ?? '', 10);
        const act = this.catalog?.activitiesById[actId];
        if (act) this.selectCatalogActivity(act);
      }
    });

    const searchInput = root.querySelector<HTMLInputElement>('#sc-de-search-input');
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      if (pickerBox) {
        pickerBox.innerHTML = this.renderPickerListHtml();
      }
    });

    const groupFilter = root.querySelector<HTMLSelectElement>('#sc-de-group-filter');
    groupFilter?.addEventListener('change', () => {
      const val = Number.parseInt(groupFilter.value, 10);
      this.selectedGroupFilterId = Number.isInteger(val) && val > 0 ? val : null;
      if (pickerBox) {
        pickerBox.innerHTML = this.renderPickerListHtml();
      }
    });

    const effortSelect = root.querySelector<HTMLSelectElement>('#sc-de-effort-select');
    effortSelect?.addEventListener('change', () => {
      const nextSpecId = Number.parseInt(effortSelect.value, 10);
      const act = this.getSelectedCatalogActivity();
      if (!act || !Number.isInteger(nextSpecId)) return;
      const nextSpec = act.specs.find((s) => s.specId === nextSpecId);
      if (!nextSpec) return;
      this.selectedSpecId = nextSpec.specId;
      this.selectedDisplayName = formatExerciseSpecDisplayName(
        act.name,
        nextSpec.intensityLabel
      );
      if (!this.calorieOverride) {
        this.recomputeCaloriesFromCurrentSpec();
      }
      this.render();
    });

    const minutesInput = root.querySelector<HTMLInputElement>('#sc-de-minutes-input');
    minutesInput?.addEventListener('input', () => {
      this.minutesStr = minutesInput.value;
      if (!this.calorieOverride) {
        this.recomputeCaloriesFromCurrentSpec();
        this.updateCalorieSummaryDomOnly();
      }
    });

    const caloriesInput = root.querySelector<HTMLInputElement>('#sc-de-calories-input');
    caloriesInput?.addEventListener('input', () => {
      this.caloriesStr = caloriesInput.value;
      if (!this.calorieOverride) {
        this.calorieOverride = true;
        const overrideCheck = root.querySelector<HTMLInputElement>('#sc-de-override-check');
        if (overrideCheck) overrideCheck.checked = true;
      }
      this.updateCalorieSummaryDomOnly();
    });

    const overrideCheck = root.querySelector<HTMLInputElement>('#sc-de-override-check');
    overrideCheck?.addEventListener('change', () => {
      this.calorieOverride = overrideCheck.checked;
      if (!this.calorieOverride) {
        this.recomputeCaloriesFromCurrentSpec();
      }
      this.render();
    });

    root.querySelector('#sc-de-reset-kcal-btn')?.addEventListener('click', () => {
      this.calorieOverride = false;
      this.recomputeCaloriesFromCurrentSpec();
      this.render();
    });

    const mealGroupSelect = root.querySelector<HTMLSelectElement>('#sc-de-meal-group-select');
    mealGroupSelect?.addEventListener('change', () => {
      const nextGroup = Number.parseInt(mealGroupSelect.value, 10);
      if (Number.isInteger(nextGroup) && nextGroup >= 0) {
        this.selectedMealGroupIndex = nextGroup;
      }
    });

    const timeInput = root.querySelector<HTMLInputElement>('#sc-de-time-input');
    const clearTimeBtn = root.querySelector<HTMLButtonElement>('#sc-de-clear-time-btn');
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

    const form = root.querySelector<HTMLFormElement>('#sc-de-form');
    form?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void this.handleSubmit();
    });
  }

  private async handleSubmit(): Promise<void> {
    if (!this.ctx || this.submitting) return;
    const ctx = this.ctx;
    const sessionId = this.openSessionId;

    if (this.selectedActivityId <= 0 || !this.selectedDisplayName.trim()) {
      this.errorText = 'Please select an exercise before saving.';
      this.render();
      return;
    }

    const minutes = this.parseMinutes();
    if (!Number.isFinite(minutes) || minutes <= 0) {
      this.errorText = 'Please enter a positive duration in minutes.';
      this.render();
      return;
    }

    const parsedCalories = Number.parseFloat(this.caloriesStr);
    const burnedKcal = this.calorieOverride
      ? parsedCalories
      : (this.computeAutoBurnedKcal() ?? parsedCalories);
    if (!Number.isFinite(burnedKcal) || burnedKcal < 0) {
      this.errorText = 'Please enter a valid non-negative calorie value.';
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
        activityId: this.selectedActivityId,
        activitySpecId: this.selectedSpecId,
        name: this.selectedDisplayName.trim(),
        minutes,
        burnedKcal,
        calorieOverride: this.calorieOverride,
        weightLbs: this.weightLbs,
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
        err instanceof Error ? err.message : 'Could not save exercise in Cronometer.';
      this.render();
    }
  }
}
