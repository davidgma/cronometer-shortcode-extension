// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure UTC calendar math helpers and OOP responsive compact calendar
 * panel (Centre month with ±2 overflow weeks + Pinned Future Month with ±1
 * overflow week) with CSS container queries, midnight rollover check,
 * Shift-click range selection, double-click Day View opening, and Light/Dark
 * theme support.
 * Docs:
 * - CSS Container Queries: https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries
 * - Date.UTC: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/UTC
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarPinnedMode, ThemeMode } from './types.ts';

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const SHORT_WEEKDAYS_SUN_FIRST = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_HEADERS_2 = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const WEEKDAY_HEADERS_1 = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const MS_PER_UTC_DAY = 86_400_000;
const CALENDAR_STYLE_ID = 'cronometer-sc-calendar-style';

export interface CalendarDate {
  year: number;
  /** 1-based month (1 = January .. 12 = December). */
  month: number;
  /** 1-based day of month (1..31). */
  day: number;
}

export interface CalendarPinnedConfig {
  mode: CalendarPinnedMode;
  yearOffset: number;
  fixedMonth: number;
  fixedYear: number;
}

export interface CalendarGridCell {
  date: CalendarDate;
  isoKey: string;
  inCurrentMonth: boolean;
}

export interface CalendarSelectionState {
  primary: CalendarDate | null;
  start: CalendarDate | null;
  end: CalendarDate | null;
  dayDiff: number | null;
}

export interface CalendarPanelRenderState {
  theme: ThemeMode;
  pinnedConfig: CalendarPinnedConfig;
  completedIsoDates?: ReadonlySet<string>;
}

export interface CalendarPanelCallbacks {
  /** Fired when the user opens a date (double-click on a calendar day cell). */
  onSelectDate(date: CalendarDate): void;
  onSelectRange?(start: CalendarDate, end: CalendarDate, dayDiff: number): void;
  onOpenTrendsRange?(start: CalendarDate, end: CalendarDate): void;
  onOpenTrendsPreset?(preset: '7d' | '14d' | '30d' | '90d' | 'thisMonth'): void;
}

export interface CalendarPanelPort {
  mount(hostEl: HTMLElement, callbacks: CalendarPanelCallbacks): void;
  render(state: CalendarPanelRenderState): void;
  setSelectedDate(date: CalendarDate | null): void;
  getSelection(): CalendarSelectionState;
  dispose(): void;
}

/** Converts a local JS Date into a 1-based CalendarDate. */
export function fromLocalJsDate(d: Date = new Date()): CalendarDate {
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
  };
}

/** Formats a CalendarDate as a canonical ISO key (YYYY-MM-DD). */
export function toIsoDateKey(d: CalendarDate): string {
  const yyyy = String(d.year).padStart(4, '0');
  const mm = String(d.month).padStart(2, '0');
  const dd = String(d.day).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Parses an ISO YYYY-MM-DD date key back into a validated CalendarDate. */
export function parseIsoDateKey(iso: string): CalendarDate | null {
  const match = String(iso ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** Converts a CalendarDate to UTC day index so DST transitions never cause off-by-one errors. */
export function toUtcDayNumber(d: CalendarDate): number {
  return Math.floor(Date.UTC(d.year, d.month - 1, d.day) / MS_PER_UTC_DAY);
}

/** Returns signed UTC day difference (b - a). */
export function diffDaysUtc(a: CalendarDate, b: CalendarDate): number {
  return toUtcDayNumber(b) - toUtcDayNumber(a);
}

/** Compares two CalendarDates chronologically (< 0, 0, > 0). */
export function compareCalendarDates(a: CalendarDate, b: CalendarDate): number {
  return toUtcDayNumber(a) - toUtcDayNumber(b);
}

/** Returns true when two CalendarDates represent the same calendar day. */
export function isSameCalendarDate(a: CalendarDate | null, b: CalendarDate | null): boolean {
  if (!a || !b) return false;
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

/** Offsets a CalendarDate by `deltaDays` using pure UTC math (immune to DST). */
export function addDaysUtc(d: CalendarDate, deltaDays: number): CalendarDate {
  const dt = new Date(Date.UTC(d.year, d.month - 1, d.day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

/** Normalizes any two clicked dates into chronological start..end with exact UTC day difference. */
export function normalizeDateRange(
  a: CalendarDate,
  b: CalendarDate
): { start: CalendarDate; end: CalendarDate; dayDiff: number } {
  const diff = diffDaysUtc(a, b);
  if (diff >= 0) {
    return { start: a, end: b, dayDiff: diff };
  }
  return { start: b, end: a, dayDiff: Math.abs(diff) };
}

export interface CalendarKeyboardStepInput {
  primary: CalendarDate | null;
  rangeStart: CalendarDate | null;
  rangeEnd: CalendarDate | null;
  rangeActiveEnd: CalendarDate | null;
  fallbackDate: CalendarDate;
  deltaDays: number;
  shiftKey: boolean;
}

export interface CalendarKeyboardStepResult {
  primary: CalendarDate;
  rangeStart: CalendarDate | null;
  rangeEnd: CalendarDate | null;
  rangeDiff: number | null;
  rangeActiveEnd: CalendarDate;
  focusDate: CalendarDate;
}

/**
 * Pure keyboard step resolver for Calendar arrow navigation:
 * - Single date + plain Arrow: moves single date by `deltaDays`.
 * - Multi-day range + plain Arrow: shifts the entire range by `deltaDays` while preserving its length.
 * - Single date or range + Shift+Arrow: extends or shrinks the active end of the range around `primary`.
 */
export function applyCalendarArrowStep(
  input: CalendarKeyboardStepInput
): CalendarKeyboardStepResult {
  const { primary, rangeStart, rangeEnd, rangeActiveEnd, fallbackDate, deltaDays, shiftKey } =
    input;
  const hasRange = Boolean(rangeStart && rangeEnd);

  if (hasRange && rangeStart && rangeEnd) {
    if (!shiftKey) {
      const nextStart = addDaysUtc(rangeStart, deltaDays);
      const nextEnd = addDaysUtc(rangeEnd, deltaDays);
      const nextPrimary = primary ? addDaysUtc(primary, deltaDays) : nextStart;
      const nextActive = rangeActiveEnd ? addDaysUtc(rangeActiveEnd, deltaDays) : nextEnd;
      const focusDate = deltaDays < 0 ? nextStart : nextEnd;
      return {
        primary: nextPrimary,
        rangeStart: nextStart,
        rangeEnd: nextEnd,
        rangeDiff: Math.abs(diffDaysUtc(nextStart, nextEnd)),
        rangeActiveEnd: nextActive,
        focusDate,
      };
    }

    const anchor = primary ?? rangeStart;
    const movingEnd =
      rangeActiveEnd ?? (isSameCalendarDate(anchor, rangeStart) ? rangeEnd : rangeStart);
    const nextEnd = addDaysUtc(movingEnd, deltaDays);
    if (isSameCalendarDate(anchor, nextEnd)) {
      return {
        primary: anchor,
        rangeStart: null,
        rangeEnd: null,
        rangeDiff: null,
        rangeActiveEnd: anchor,
        focusDate: anchor,
      };
    }
    const norm = normalizeDateRange(anchor, nextEnd);
    return {
      primary: anchor,
      rangeStart: norm.start,
      rangeEnd: norm.end,
      rangeDiff: norm.dayDiff,
      rangeActiveEnd: nextEnd,
      focusDate: nextEnd,
    };
  }

  const anchor = primary ?? fallbackDate;
  if (!shiftKey) {
    const next = addDaysUtc(anchor, deltaDays);
    return {
      primary: next,
      rangeStart: null,
      rangeEnd: null,
      rangeDiff: null,
      rangeActiveEnd: next,
      focusDate: next,
    };
  }

  const nextEnd = addDaysUtc(anchor, deltaDays);
  if (isSameCalendarDate(anchor, nextEnd)) {
    return {
      primary: anchor,
      rangeStart: null,
      rangeEnd: null,
      rangeDiff: null,
      rangeActiveEnd: anchor,
      focusDate: anchor,
    };
  }
  const norm = normalizeDateRange(anchor, nextEnd);
  return {
    primary: anchor,
    rangeStart: norm.start,
    rangeEnd: norm.end,
    rangeDiff: norm.dayDiff,
    rangeActiveEnd: nextEnd,
    focusDate: nextEnd,
  };
}

/** Offsets a 1-based (year, month) pair by `deltaMonths` (positive or negative). */
export function addMonths(
  year: number,
  month: number,
  deltaMonths: number
): { year: number; month: number } {
  const zeroBasedTotal = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(zeroBasedTotal / 12);
  const nextMonthZero = ((zeroBasedTotal % 12) + 12) % 12;
  return { year: nextYear, month: nextMonthZero + 1 };
}

/** Resolves the 4th pinned future month card from the current centre month and user preference. */
export function resolvePinnedFutureMonth(
  centerYear: number,
  centerMonth: number,
  config: CalendarPinnedConfig
): { year: number; month: number; badgeLabel: string } {
  if (config.mode === 'fixed') {
    const safeMonth = Math.max(1, Math.min(12, Math.trunc(config.fixedMonth || 1)));
    const safeYear = Math.max(2020, Math.min(2099, Math.trunc(config.fixedYear || 2030)));
    return {
      year: safeYear,
      month: safeMonth,
      badgeLabel: 'Pinned month',
    };
  }
  const offset = Math.max(1, Math.min(20, Math.trunc(config.yearOffset || 1)));
  return {
    year: centerYear + offset,
    month: centerMonth,
    badgeLabel: `+${offset} ${offset === 1 ? 'year' : 'years'} ahead`,
  };
}

/**
 * Builds a Monday-first fixed 6-row x 7-column (42-cell) month grid so month
 * card heights remain completely stable when paging between months.
 */
export function buildMonthGrid(year: number, month: number): CalendarGridCell[] {
  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
  // Convert Sunday=0..Saturday=6 into Monday=0..Sunday=6
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const gridStartUtc = Date.UTC(year, month - 1, 1 - startOffset);

  const cells: CalendarGridCell[] = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(gridStartUtc + i * MS_PER_UTC_DAY);
    const cellDate: CalendarDate = {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
    };
    cells.push({
      date: cellDate,
      isoKey: toIsoDateKey(cellDate),
      inCurrentMonth: cellDate.year === year && cellDate.month === month,
    });
  }
  return cells;
}

export type CompactMonthGridMode =
  | 'full'
  | 'last2Weeks'
  | 'first2Weeks'
  | 'centerExpanded'
  | 'pinnedExpanded';

/**
 * Builds a compact Monday-first month grid tailored to each calendar slot:
 * - `full`: tight natural week rows (4–6 rows) for a month
 * - `last2Weeks`: last 2 Monday–Sunday weeks of the previous month (14 cells)
 * - `first2Weeks`: first 2 Monday–Sunday weeks of the next month (14 cells)
 * - `centerExpanded`: natural month rows plus 2 full extra weeks before and 2 full
 *   extra weeks after (typically 9 rows), with out-of-month days flagged `inCurrentMonth: false`
 * - `pinnedExpanded`: natural month rows plus 1 full extra week before and 1 full
 *   extra week after (typically 7 rows), with out-of-month days flagged `inCurrentMonth: false`.
 */
export function buildCompactMonthGrid(
  year: number,
  month: number,
  mode: CompactMonthGridMode
): CalendarGridCell[] {
  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const naturalRows = Math.max(4, Math.ceil((startOffset + daysInMonth) / 7));
  const naturalStartUtc = Date.UTC(year, month - 1, 1 - startOffset);

  let startUtc = naturalStartUtc;
  let totalRows = naturalRows;

  if (mode === 'last2Weeks') {
    totalRows = 2;
    startUtc = naturalStartUtc + (naturalRows - 2) * 7 * MS_PER_UTC_DAY;
  } else if (mode === 'first2Weeks') {
    totalRows = 2;
    startUtc = naturalStartUtc;
  } else if (mode === 'centerExpanded') {
    totalRows = naturalRows + 4;
    startUtc = naturalStartUtc - 14 * MS_PER_UTC_DAY;
  } else if (mode === 'pinnedExpanded') {
    totalRows = naturalRows + 2;
    startUtc = naturalStartUtc - 7 * MS_PER_UTC_DAY;
  }

  const totalCells = totalRows * 7;
  const cells: CalendarGridCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dt = new Date(startUtc + i * MS_PER_UTC_DAY);
    const cellDate: CalendarDate = {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
    };
    cells.push({
      date: cellDate,
      isoKey: toIsoDateKey(cellDate),
      inCurrentMonth: cellDate.year === year && cellDate.month === month,
    });
  }
  return cells;
}

/** Formats a CalendarDate as "Mon 21/12/2026". */
export function formatShortDisplayDate(d: CalendarDate): string {
  const dowIdx = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
  const dow = SHORT_WEEKDAYS_SUN_FIRST[dowIdx];
  const dd = String(d.day).padStart(2, '0');
  const mm = String(d.month).padStart(2, '0');
  return `${dow} ${dd}/${mm}/${d.year}`;
}

/** Formats a live local clock string as "Today: Wed 23/12/2026 · 08:22:18". */
export function formatLiveClockLabel(now: Date = new Date()): string {
  const datePart = formatShortDisplayDate(fromLocalJsDate(now));
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `Today: ${datePart} · ${hh}:${mi}:${ss}`;
}

/** Formats a CalendarDate as compact "DD/MM" for inline range badges. */
export function formatCompactDayMonth(d: CalendarDate): string {
  const dd = String(d.day).padStart(2, '0');
  const mm = String(d.month).padStart(2, '0');
  return `${dd}/${mm}`;
}

/** Formats a month title such as "December 2026". */
export function formatMonthHeading(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1] ?? 'January'} ${year}`;
}

/** Formats the 3-month range heading (e.g. "November 2026 – January 2027"). */
export function formatThreeMonthRangeTitle(centerYear: number, centerMonth: number): string {
  const prev = addMonths(centerYear, centerMonth, -1);
  const next = addMonths(centerYear, centerMonth, 1);
  if (prev.year === next.year) {
    return `${MONTH_NAMES[prev.month - 1]} – ${MONTH_NAMES[next.month - 1]} ${next.year}`;
  }
  return `${MONTH_NAMES[prev.month - 1]} ${prev.year} – ${MONTH_NAMES[next.month - 1]} ${next.year}`;
}

/** Generates the container-query CSS for the responsive vertical calendar panel. */
export function buildCalendarPanelCss(): string {
  return `
    .sc-cal-root {
      container-type: inline-size;
      container-name: sc-calendar;
      width: 100%;
      min-width: 0;
      box-sizing: border-box;
      overflow-x: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      user-select: text;
      --cal-bg: #ffffff;
      --cal-text: #000000;
      --cal-muted: #475569;
      --cal-overflow: #94a3b8;
      --cal-border: #e2e8f0;
      --cal-border-strong: #cbd5e1;
      --cal-panel-bg: #f8fafc;
      --cal-card-bg: #ffffff;
      --cal-center-border: #93c5fd;
      --cal-center-bg: #fcfdff;
      --cal-pinned-border: #86efac;
      --cal-pinned-bg: #fcfffd;
      --cal-day-hover: #f1f5f9;
      --cal-today-bg: #dcfce7;
      --cal-today-ring: #16a34a;
      --cal-today-btn-bg: #f0fdf4;
      --cal-today-btn-hover: #dcfce7;
      --cal-nav-hover: #e2e8f0;
      --cal-sel-bg: #bfdbfe;
      --cal-sel-border: #2563eb;
      --cal-range-bg: #dbeafe;
      --cal-diff-text: #1d4ed8;
      background-color: var(--cal-bg);
      color: var(--cal-text);
      padding: 6px 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .sc-cal-root[data-theme="dark"] {
      --cal-bg: #0f172a;
      --cal-text: #f8fafc;
      --cal-muted: #94a3b8;
      --cal-overflow: #64748b;
      --cal-border: #334155;
      --cal-border-strong: #475569;
      --cal-panel-bg: #1e293b;
      --cal-card-bg: #1e293b;
      --cal-center-border: #3b82f6;
      --cal-center-bg: #172554;
      --cal-pinned-border: #22c55e;
      --cal-pinned-bg: #052e16;
      --cal-day-hover: #334155;
      --cal-today-bg: #14532d;
      --cal-today-ring: #22c55e;
      --cal-today-btn-bg: #14532d;
      --cal-today-btn-hover: #166534;
      --cal-nav-hover: #334155;
      --cal-sel-bg: #1d4ed8;
      --cal-sel-border: #60a5fa;
      --cal-range-bg: #1e3a8a;
      --cal-diff-text: #60a5fa;
    }

    .sc-cal-inner {
      width: 100%;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .sc-cal-nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 4px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--cal-border);
      min-width: 0;
    }

    .sc-cal-nav-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 4px;
      max-width: 100%;
    }

    .sc-cal-nav-btn {
      border: 1px solid var(--cal-border-strong);
      border-radius: 6px;
      background: var(--cal-panel-bg);
      color: var(--cal-text);
      font-size: 12px;
      font-weight: 500;
      padding: 2px 8px;
      line-height: 1.3;
      cursor: pointer;
      transition: background-color 0.15s ease;
    }

    .sc-cal-nav-btn:hover {
      background: var(--cal-nav-hover);
    }

    .sc-cal-nav-btn-today {
      border-color: var(--cal-today-ring);
      background: var(--cal-today-btn-bg);
      color: var(--cal-text);
      font-weight: 600;
    }

    .sc-cal-nav-btn-today:hover {
      background: var(--cal-today-btn-hover);
    }

    .sc-cal-months {
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }

    .sc-cal-pinned-divider {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 1px;
      font-size: 11px;
      font-weight: 600;
      color: var(--cal-muted);
    }

    .sc-cal-pinned-divider::before,
    .sc-cal-pinned-divider::after {
      content: '';
      flex: 1;
      height: 1px;
      background: var(--cal-border);
    }

    .sc-cal-card {
      border: 1px solid var(--cal-border);
      border-radius: 8px;
      background: var(--cal-card-bg);
      padding: 5px 6px;
      min-width: 0;
      box-sizing: border-box;
    }

    .sc-cal-card-center {
      border-color: var(--cal-center-border);
      background: var(--cal-center-bg);
    }

    .sc-cal-card-pinned {
      border-color: var(--cal-pinned-border);
      background: var(--cal-pinned-bg);
    }

    .sc-cal-month-heading {
      text-align: center;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--cal-text);
      margin: 0 0 4px 0;
      line-height: 1.25;
    }

    .sc-cal-grid {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 1px;
      min-width: 0;
    }

    .sc-cal-weekday {
      text-align: center;
      font-size: 11px;
      font-weight: 600;
      color: var(--cal-muted);
      padding: 1px 0 3px 0;
      min-width: 0;
      overflow: hidden;
    }

    .sc-cal-wd-short {
      display: none;
    }

    .sc-cal-wd-long {
      display: inline;
    }

    .sc-cal-day {
      position: relative;
      min-width: 0;
      width: 100%;
      height: clamp(21px, 7.8cqi, 25px);
      padding: 0;
      border: 1px solid transparent;
      border-radius: 4px;
      background: transparent;
      color: var(--cal-text);
      font-family: inherit;
      font-size: clamp(11px, 3.6cqi, 12.5px);
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-sizing: border-box;
      transition: background-color 0.12s ease;
    }

    .sc-cal-day:hover {
      background: var(--cal-day-hover);
    }

    .sc-cal-day-complete::after {
      content: '';
      position: absolute;
      bottom: 2px;
      left: 50%;
      transform: translateX(-50%);
      width: 4px;
      height: 4px;
      border-radius: 50%;
      background: var(--cal-today-ring);
      pointer-events: none;
    }

    .sc-cal-day-overflow {
      color: var(--cal-overflow);
      font-weight: 400;
    }

    .sc-cal-day-today {
      background: var(--cal-today-bg);
      box-shadow: inset 0 0 0 1.5px var(--cal-today-ring);
      color: var(--cal-text);
      font-weight: 700;
    }

    .sc-cal-day-today:hover {
      background: var(--cal-today-bg);
    }

    .sc-cal-day-range {
      background: var(--cal-range-bg);
      color: var(--cal-text);
      font-weight: 500;
    }

    .sc-cal-day-range:hover {
      background: var(--cal-range-bg);
    }

    .sc-cal-day-selected {
      background: var(--cal-sel-bg);
      border-color: var(--cal-sel-border);
      color: var(--cal-text);
      font-weight: 700;
    }

    .sc-cal-day-selected:hover {
      background: var(--cal-sel-bg);
    }

    .sc-cal-day-today.sc-cal-day-range {
      background: var(--cal-range-bg);
      box-shadow: inset 0 0 0 1.5px var(--cal-today-ring);
      font-weight: 700;
    }

    .sc-cal-day-today.sc-cal-day-selected {
      background: var(--cal-sel-bg);
      border-color: var(--cal-sel-border);
      box-shadow: inset 0 0 0 1.5px var(--cal-today-ring);
      font-weight: 700;
    }

    .sc-cal-trends-bar {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 5px 7px;
      border: 1px solid var(--cal-border);
      border-radius: 6px;
      background: var(--cal-panel-bg);
      font-variant-numeric: tabular-nums;
    }

    .sc-cal-trends-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }

    .sc-cal-trends-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--cal-muted);
      margin-right: 2px;
    }

    .sc-cal-trends-btn {
      border: 1px solid var(--cal-border-strong);
      border-radius: 4px;
      background: var(--cal-card-bg);
      color: var(--cal-text);
      font-family: inherit;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 6px;
      cursor: pointer;
      transition: background-color 0.12s ease, border-color 0.12s ease;
    }

    .sc-cal-trends-btn:hover {
      background: var(--cal-range-bg);
      border-color: var(--cal-sel-border);
    }

    .sc-cal-range-slot {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
    }

    .sc-cal-range-slot:empty {
      display: none;
    }

    .sc-cal-range-trends-btn {
      flex: 1 1 auto;
      min-width: 0;
      padding: 3px 7px;
      border-radius: 4px;
      border: 1px solid var(--cal-sel-border);
      background: var(--cal-sel-bg);
      color: var(--cal-text);
      font-family: inherit;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: filter 0.12s ease;
    }

    .sc-cal-range-trends-btn:hover {
      filter: brightness(0.96);
    }

    .sc-cal-range-clear-btn {
      flex: 0 0 auto;
      border: 1px solid var(--cal-border-strong);
      border-radius: 4px;
      background: var(--cal-card-bg);
      color: var(--cal-muted);
      font-family: inherit;
      font-size: 12px;
      line-height: 1;
      padding: 3px 6px;
      cursor: pointer;
    }

    .sc-cal-range-clear-btn:hover {
      background: var(--cal-nav-hover);
      color: var(--cal-text);
    }

    .sc-cal-nav-btn:focus-visible,
    .sc-cal-day:focus-visible,
    .sc-cal-trends-btn:focus-visible,
    .sc-cal-range-trends-btn:focus-visible,
    .sc-cal-range-clear-btn:focus-visible {
      outline: 2px solid var(--cal-sel-border);
      outline-offset: 1px;
      z-index: 1;
    }

    @container sc-calendar (max-width: 239px) {
      .sc-cal-root {
        padding: 4px;
        gap: 5px;
      }
      .sc-cal-card {
        padding: 4px;
      }
      .sc-cal-month-heading {
        font-size: 11.5px;
        margin-bottom: 3px;
      }
      .sc-cal-wd-long {
        display: none;
      }
      .sc-cal-wd-short {
        display: inline;
      }
      .sc-cal-weekday {
        font-size: 10px;
      }
      .sc-cal-day {
        height: 22px;
        font-size: 10.5px;
      }
      .sc-cal-nav-btn {
        padding: 2px 6px;
        font-size: 11px;
      }
    }

    @container sc-calendar (min-width: 421px) {
      .sc-cal-inner {
        max-width: 400px;
        margin: 0 auto;
      }
      .sc-cal-day {
        height: 28px;
        font-size: 12.5px;
      }
    }
  `;
}

/**
 * OOP controller rendering the responsive compact calendar inside the sidebar
 * pane, owning its midnight-rollover check, in-place selection/range updates,
 * and double-click Day View opening.
 */
export class CronometerCalendarPanel implements CalendarPanelPort {
  private hostEl: HTMLElement | null = null;
  private rootEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private callbacks: CalendarPanelCallbacks | null = null;

  private theme: ThemeMode = 'light';
  private pinnedConfig: CalendarPinnedConfig = {
    mode: 'relativeYear',
    yearOffset: 1,
    fixedMonth: 1,
    fixedYear: 2030,
  };

  private today: CalendarDate = fromLocalJsDate();
  private centerYear = this.today.year;
  private centerMonth = this.today.month;

  private selectedPrimary: CalendarDate | null = null;
  private rangeStart: CalendarDate | null = null;
  private rangeEnd: CalendarDate | null = null;
  private rangeDiff: number | null = null;
  private rangeActiveEnd: CalendarDate | null = null;
  private completedIsoDates: ReadonlySet<string> = new Set<string>();

  private midnightIntervalId: number | null = null;
  private lastRenderSignature = '';

  private readonly handleRootClick = (ev: MouseEvent): void => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;

    const navBtn = target.closest<HTMLButtonElement>('[data-cal-nav]');
    if (navBtn) {
      const nav = navBtn.dataset.calNav;
      if (nav === 'prev-year') {
        const next = addMonths(this.centerYear, this.centerMonth, -12);
        this.centerYear = next.year;
        this.centerMonth = next.month;
      } else if (nav === 'prev-month') {
        const next = addMonths(this.centerYear, this.centerMonth, -1);
        this.centerYear = next.year;
        this.centerMonth = next.month;
      } else if (nav === 'next-month') {
        const next = addMonths(this.centerYear, this.centerMonth, 1);
        this.centerYear = next.year;
        this.centerMonth = next.month;
      } else if (nav === 'next-year') {
        const next = addMonths(this.centerYear, this.centerMonth, 12);
        this.centerYear = next.year;
        this.centerMonth = next.month;
      } else if (nav === 'today') {
        this.today = fromLocalJsDate();
        this.centerYear = this.today.year;
        this.centerMonth = this.today.month;
      }
      this.renderCalendarDom();
      return;
    }

    const dayBtn = target.closest<HTMLButtonElement>('[data-cal-date]');
    if (dayBtn) {
      const parsed = parseIsoDateKey(dayBtn.dataset.calDate ?? '');
      if (!parsed) return;

      if (ev.shiftKey && this.selectedPrimary) {
        const range = normalizeDateRange(this.selectedPrimary, parsed);
        this.rangeStart = range.start;
        this.rangeEnd = range.end;
        this.rangeDiff = range.dayDiff;
        this.rangeActiveEnd = parsed;
        this.syncSelectionInPlace();
        dayBtn.focus({ preventScroll: true });
        this.callbacks?.onSelectRange?.(range.start, range.end, range.dayDiff);
        return;
      }

      this.selectedPrimary = parsed;
      this.rangeStart = null;
      this.rangeEnd = null;
      this.rangeDiff = null;
      this.rangeActiveEnd = parsed;
      this.syncSelectionInPlace();
      dayBtn.focus({ preventScroll: true });
      return;
    }

    const actionBtn = target.closest<HTMLButtonElement>('[data-cal-action]');
    if (actionBtn) {
      const action = actionBtn.dataset.calAction;
      if (action === 'open-range-trends') {
        if (this.rangeStart && this.rangeEnd) {
          this.callbacks?.onOpenTrendsRange?.(this.rangeStart, this.rangeEnd);
        }
      } else if (action === 'clear-range') {
        this.rangeStart = null;
        this.rangeEnd = null;
        this.rangeDiff = null;
        this.rangeActiveEnd = this.selectedPrimary;
        this.syncSelectionInPlace();
      }
      return;
    }

    const presetBtn = target.closest<HTMLButtonElement>('[data-cal-trends-preset]');
    if (presetBtn) {
      const preset = presetBtn.dataset.calTrendsPreset as
        | '7d'
        | '14d'
        | '30d'
        | '90d'
        | 'thisMonth'
        | undefined;
      if (preset) {
        this.callbacks?.onOpenTrendsPreset?.(preset);
      }
    }
  };

  private readonly handleRootDblClick = (ev: MouseEvent): void => {
    const target = ev.target instanceof Element ? ev.target : null;
    const dayBtn = target?.closest<HTMLButtonElement>('[data-cal-date]');
    if (!dayBtn) return;

    const parsed = parseIsoDateKey(dayBtn.dataset.calDate ?? '');
    if (!parsed) return;

    this.selectedPrimary = parsed;
    this.rangeStart = null;
    this.rangeEnd = null;
    this.rangeDiff = null;
    this.rangeActiveEnd = parsed;
    this.syncSelectionInPlace();
    this.callbacks?.onSelectDate(parsed);
  };

  private readonly handleRootKeyDown = (ev: KeyboardEvent): void => {
    if (!this.rootEl) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

    const target = ev.target instanceof HTMLElement ? ev.target : null;
    if (!target || !this.rootEl.contains(target)) return;
    if (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT'
    ) {
      return;
    }

    const focusedDayBtn = target.closest<HTMLButtonElement>('[data-cal-date]');

    if (
      ev.key === 'ArrowLeft' ||
      ev.key === 'ArrowRight' ||
      ev.key === 'ArrowUp' ||
      ev.key === 'ArrowDown'
    ) {
      const deltaDays =
        ev.key === 'ArrowLeft'
          ? -1
          : ev.key === 'ArrowRight'
            ? 1
            : ev.key === 'ArrowUp'
              ? -7
              : 7;
      ev.preventDefault();
      ev.stopPropagation();

      const focusedDate = focusedDayBtn ? parseIsoDateKey(focusedDayBtn.dataset.calDate ?? '') : null;
      const inPinnedCard = Boolean(focusedDayBtn?.closest('.sc-cal-card-pinned'));

      const step = applyCalendarArrowStep({
        primary: this.selectedPrimary,
        rangeStart: this.rangeStart,
        rangeEnd: this.rangeEnd,
        rangeActiveEnd: this.rangeActiveEnd,
        fallbackDate: focusedDate ?? this.today,
        deltaDays,
        shiftKey: ev.shiftKey,
      });

      this.selectedPrimary = step.primary;
      this.rangeStart = step.rangeStart;
      this.rangeEnd = step.rangeEnd;
      this.rangeDiff = step.rangeDiff;
      this.rangeActiveEnd = step.rangeActiveEnd;

      const focusIso = toIsoDateKey(step.focusDate);
      const preferredCardSelector = inPinnedCard ? '.sc-cal-card-pinned' : '.sc-cal-card-center';
      let targetBtn =
        this.rootEl.querySelector<HTMLButtonElement>(
          `${preferredCardSelector} [data-cal-date="${focusIso}"][data-cal-highlightable="1"]`
        ) ??
        this.rootEl.querySelector<HTMLButtonElement>(
          `[data-cal-date="${focusIso}"][data-cal-highlightable="1"]`
        );

      if (!targetBtn) {
        // Re-centre the main calendar card when keyboard stepping moves past the visible grid
        this.centerYear = step.focusDate.year;
        this.centerMonth = step.focusDate.month;
        this.renderCalendarDom();
        targetBtn =
          this.rootEl.querySelector<HTMLButtonElement>(
            `.sc-cal-card-center [data-cal-date="${focusIso}"][data-cal-highlightable="1"]`
          ) ??
          this.rootEl.querySelector<HTMLButtonElement>(`[data-cal-date="${focusIso}"]`);
      } else {
        this.syncSelectionInPlace();
      }

      targetBtn?.focus({ preventScroll: false });

      if (this.rangeStart && this.rangeEnd && this.rangeDiff !== null) {
        this.callbacks?.onSelectRange?.(this.rangeStart, this.rangeEnd, this.rangeDiff);
      }
      return;
    }

    if (ev.key === 'Enter' && (focusedDayBtn || target === this.rootEl)) {
      ev.preventDefault();
      ev.stopPropagation();
      if (this.rangeStart && this.rangeEnd) {
        this.callbacks?.onOpenTrendsRange?.(this.rangeStart, this.rangeEnd);
      } else {
        const chosen =
          this.selectedPrimary ??
          (focusedDayBtn ? parseIsoDateKey(focusedDayBtn.dataset.calDate ?? '') : null);
        if (chosen) {
          this.callbacks?.onSelectDate(chosen);
        }
      }
      return;
    }

    if (ev.key === 'Escape' && this.rangeStart && this.rangeEnd) {
      ev.preventDefault();
      ev.stopPropagation();
      this.rangeStart = null;
      this.rangeEnd = null;
      this.rangeDiff = null;
      this.rangeActiveEnd = this.selectedPrimary;
      this.syncSelectionInPlace();
      if (this.selectedPrimary) {
        const anchorIso = toIsoDateKey(this.selectedPrimary);
        this.rootEl
          .querySelector<HTMLButtonElement>(`[data-cal-date="${anchorIso}"][data-cal-highlightable="1"]`)
          ?.focus({ preventScroll: true });
      }
    }
  };

  public mount(hostEl: HTMLElement, callbacks: CalendarPanelCallbacks): void {
    this.hostEl = hostEl;
    this.callbacks = callbacks;

    this.ensureStyles();
    if (!this.rootEl) {
      const root = document.createElement('div');
      root.id = 'cronometer-sc-calendar-root';
      root.className = 'sc-cal-root';
      root.tabIndex = -1;
      root.dataset.theme = this.theme;
      root.addEventListener('click', this.handleRootClick);
      root.addEventListener('dblclick', this.handleRootDblClick);
      root.addEventListener('keydown', this.handleRootKeyDown);
      this.hostEl.innerHTML = '';
      this.hostEl.appendChild(root);
      this.rootEl = root;
      this.lastRenderSignature = '';
    } else if (this.rootEl.parentElement !== hostEl) {
      hostEl.innerHTML = '';
      hostEl.appendChild(this.rootEl);
    }

    this.startMidnightWatch();
    this.renderCalendarDom();
  }

  public render(state: CalendarPanelRenderState): void {
    this.theme = state.theme;
    this.pinnedConfig = { ...state.pinnedConfig };
    if (state.completedIsoDates) {
      this.completedIsoDates = new Set(state.completedIsoDates);
    }
    if (this.rootEl) {
      this.rootEl.dataset.theme = this.theme;
      const nextSig = this.computeRenderSignature();
      if (nextSig === this.lastRenderSignature) {
        this.syncSelectionInPlace();
      } else {
        this.renderCalendarDom();
      }
    }
  }

  public setSelectedDate(date: CalendarDate | null): void {
    if (
      isSameCalendarDate(this.selectedPrimary, date) &&
      this.rangeStart === null &&
      this.rangeEnd === null
    ) {
      return;
    }
    this.selectedPrimary = date ? { ...date } : null;
    this.rangeStart = null;
    this.rangeEnd = null;
    this.rangeDiff = null;
    this.rangeActiveEnd = this.selectedPrimary;
    if (this.rootEl) {
      this.syncSelectionInPlace();
    }
  }

  public getSelection(): CalendarSelectionState {
    return {
      primary: this.selectedPrimary ? { ...this.selectedPrimary } : null,
      start: this.rangeStart ? { ...this.rangeStart } : null,
      end: this.rangeEnd ? { ...this.rangeEnd } : null,
      dayDiff: this.rangeDiff,
    };
  }

  public dispose(): void {
    if (this.midnightIntervalId !== null) {
      window.clearInterval(this.midnightIntervalId);
      this.midnightIntervalId = null;
    }
    if (this.rootEl) {
      this.rootEl.removeEventListener('click', this.handleRootClick);
      this.rootEl.removeEventListener('dblclick', this.handleRootDblClick);
      this.rootEl.removeEventListener('keydown', this.handleRootKeyDown);
      this.rootEl.remove();
    }
    this.styleEl?.remove();
    this.rootEl = null;
    this.styleEl = null;
    this.hostEl = null;
    this.callbacks = null;
    this.lastRenderSignature = '';
  }

  private computeRenderSignature(): string {
    const completedKey = Array.from(this.completedIsoDates).sort().join(',');
    return [
      this.theme,
      this.centerYear,
      this.centerMonth,
      toIsoDateKey(this.today),
      this.pinnedConfig.mode,
      this.pinnedConfig.yearOffset,
      this.pinnedConfig.fixedMonth,
      this.pinnedConfig.fixedYear,
      completedKey,
    ].join('|');
  }

  private ensureStyles(): void {
    if (this.styleEl && document.head.contains(this.styleEl)) return;
    const existing = document.getElementById(CALENDAR_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = CALENDAR_STYLE_ID;
    style.textContent = buildCalendarPanelCss();
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private startMidnightWatch(): void {
    if (this.midnightIntervalId !== null) return;
    // Lightweight 30-second rollover check keeps the Today highlight accurate across midnight.
    this.midnightIntervalId = window.setInterval(() => {
      const currentToday = fromLocalJsDate(new Date());
      if (!isSameCalendarDate(currentToday, this.today)) {
        this.today = currentToday;
        this.renderCalendarDom();
      }
    }, 30_000);
  }

  private buildMonthCardHtml(
    year: number,
    month: number,
    variant: 'normal' | 'center' | 'pinned',
    gridMode: CompactMonthGridMode
  ): string {
    const cells = buildCompactMonthGrid(year, month, gridMode);
    const cardClass =
      variant === 'center'
        ? 'sc-cal-card sc-cal-card-center'
        : variant === 'pinned'
          ? 'sc-cal-card sc-cal-card-pinned'
          : 'sc-cal-card';

    const weekdaysHtml = WEEKDAY_HEADERS_2.map(
      (wd, idx) =>
        `<div class="sc-cal-weekday" aria-hidden="true"><span class="sc-cal-wd-long">${wd}</span><span class="sc-cal-wd-short">${WEEKDAY_HEADERS_1[idx]}</span></div>`
    ).join('');

    const highlightOverflowDates =
      gridMode === 'centerExpanded' || gridMode === 'pinnedExpanded';

    const daysHtml = cells
      .map((cell) => {
        const classes = ['sc-cal-day'];
        if (!cell.inCurrentMonth) {
          classes.push('sc-cal-day-overflow');
        }
        const canHighlight = cell.inCurrentMonth || highlightOverflowDates;
        const isComplete = this.completedIsoDates.has(cell.isoKey);
        const isToday = canHighlight && isSameCalendarDate(cell.date, this.today);
        if (canHighlight) {
          if (isComplete) {
            classes.push('sc-cal-day-complete');
          }
          if (isToday) {
            classes.push('sc-cal-day-today');
          }
          if (this.rangeStart && this.rangeEnd) {
            const cmpStart = compareCalendarDates(cell.date, this.rangeStart);
            const cmpEnd = compareCalendarDates(cell.date, this.rangeEnd);
            if (cmpStart === 0 || cmpEnd === 0) {
              classes.push('sc-cal-day-selected');
            } else if (cmpStart > 0 && cmpEnd < 0) {
              classes.push('sc-cal-day-range');
            }
          } else if (isSameCalendarDate(cell.date, this.selectedPrimary)) {
            classes.push('sc-cal-day-selected');
          }
        }

        const baseDateLabel = formatShortDisplayDate(cell.date);
        const ariaLabel = isComplete ? `${baseDateLabel} (Completed)` : baseDateLabel;
        const tooltip = `${baseDateLabel}${isComplete ? ' · Completed' : ''} · Double-click or Enter to open Day View · Arrows / Shift+Arrows to move or select range`;
        const isSelected = classes.includes('sc-cal-day-selected');
        const ariaCurrentAttr = isToday ? ' aria-current="date"' : '';
        return `<button type="button" class="${classes.join(' ')}" data-cal-date="${cell.isoKey}" data-cal-highlightable="${canHighlight ? '1' : '0'}" title="${escapeHtml(tooltip)}" aria-label="${escapeHtml(ariaLabel)}" aria-pressed="${isSelected ? 'true' : 'false'}"${ariaCurrentAttr}>${cell.date.day}</button>`;
      })
      .join('');

    return `
      <section class="${cardClass}" aria-label="${escapeHtml(formatMonthHeading(year, month))}">
        <div class="sc-cal-month-heading" role="heading" aria-level="4">${escapeHtml(formatMonthHeading(year, month))}</div>
        <div class="sc-cal-grid">${weekdaysHtml}</div>
        <div class="sc-cal-grid">${daysHtml}</div>
      </section>
    `;
  }

  private buildRangeActionHtml(): string {
    if (!this.rangeStart || !this.rangeEnd || this.rangeDiff === null) {
      return '';
    }
    const inclusiveDays = this.rangeDiff + 1;
    const diffWord = this.rangeDiff === 1 ? 'day' : 'days';
    const compactLabel = `${formatCompactDayMonth(this.rangeStart)}–${formatCompactDayMonth(this.rangeEnd)}`;
    const tooltip = `${formatShortDisplayDate(this.rangeStart)} – ${formatShortDisplayDate(this.rangeEnd)} · ${this.rangeDiff} ${diffWord} apart (${inclusiveDays} days inclusive) · Click to view Trends`;
    return `
      <button type="button" class="sc-cal-range-trends-btn" data-cal-action="open-range-trends" title="${escapeHtml(tooltip)}">📈 Range (${inclusiveDays}d): ${escapeHtml(compactLabel)}</button>
      <button type="button" class="sc-cal-range-clear-btn" data-cal-action="clear-range" title="Clear selected range" aria-label="Clear selected range">&times;</button>
    `;
  }

  /**
   * Updates day-cell selection/range classes and the inline Trends range slot
   * in-place without rebuilding the DOM so native double-click (`dblclick`)
   * events fire reliably on calendar cells.
   */
  private syncSelectionInPlace(): void {
    if (!this.rootEl) return;

    for (const dayBtn of Array.from(
      this.rootEl.querySelectorAll<HTMLButtonElement>('[data-cal-date]')
    )) {
      const canHighlight = dayBtn.dataset.calHighlightable !== '0';
      const parsed = parseIsoDateKey(dayBtn.dataset.calDate ?? '');
      let isSelected = false;
      let isInRange = false;

      if (canHighlight && parsed) {
        if (this.rangeStart && this.rangeEnd) {
          const cmpStart = compareCalendarDates(parsed, this.rangeStart);
          const cmpEnd = compareCalendarDates(parsed, this.rangeEnd);
          if (cmpStart === 0 || cmpEnd === 0) {
            isSelected = true;
          } else if (cmpStart > 0 && cmpEnd < 0) {
            isInRange = true;
          }
        } else if (isSameCalendarDate(parsed, this.selectedPrimary)) {
          isSelected = true;
        }
      }

      dayBtn.classList.toggle('sc-cal-day-selected', isSelected);
      dayBtn.classList.toggle('sc-cal-day-range', isInRange);
      dayBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    }

    const rangeSlot = this.rootEl.querySelector<HTMLElement>('[data-cal-range-slot]');
    if (rangeSlot) {
      rangeSlot.innerHTML = this.buildRangeActionHtml();
    }
  }

  private renderCalendarDom(): void {
    if (!this.rootEl) return;

    const pinnedMonth = resolvePinnedFutureMonth(
      this.centerYear,
      this.centerMonth,
      this.pinnedConfig
    );
    const todayTooltip = `Jump to today (${formatShortDisplayDate(this.today)})`;

    this.rootEl.dataset.theme = this.theme;
    this.rootEl.innerHTML = `
      <div class="sc-cal-inner">
        <div class="sc-cal-nav">
          <div class="sc-cal-nav-controls">
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="prev-year" title="Previous year (−12 months)" aria-label="Previous year">&laquo;</button>
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="prev-month" title="Previous month (−1 month)" aria-label="Previous month">&lsaquo;</button>
            <button type="button" class="sc-cal-nav-btn sc-cal-nav-btn-today" data-cal-nav="today" title="${escapeHtml(todayTooltip)}">Today</button>
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="next-month" title="Next month (+1 month)" aria-label="Next month">&rsaquo;</button>
            <button type="button" class="sc-cal-nav-btn" data-cal-nav="next-year" title="Next year (+12 months)" aria-label="Next year">&raquo;</button>
          </div>
        </div>

        <div class="sc-cal-months">
          ${this.buildMonthCardHtml(this.centerYear, this.centerMonth, 'center', 'centerExpanded')}

          <div class="sc-cal-pinned-divider"><span>${escapeHtml(pinnedMonth.badgeLabel)}</span></div>
          ${this.buildMonthCardHtml(pinnedMonth.year, pinnedMonth.month, 'pinned', 'pinnedExpanded')}
        </div>

        <div class="sc-cal-trends-bar" role="group" aria-label="Quick Trends presets">
          <div class="sc-cal-trends-row">
            <span class="sc-cal-trends-label">📈 Trends:</span>
            <button type="button" class="sc-cal-trends-btn" data-cal-trends-preset="7d" title="Open 7-day Trends">7d</button>
            <button type="button" class="sc-cal-trends-btn" data-cal-trends-preset="14d" title="Open 14-day Trends">14d</button>
            <button type="button" class="sc-cal-trends-btn" data-cal-trends-preset="30d" title="Open 30-day Trends">30d</button>
            <button type="button" class="sc-cal-trends-btn" data-cal-trends-preset="90d" title="Open 90-day Trends">90d</button>
            <button type="button" class="sc-cal-trends-btn" data-cal-trends-preset="thisMonth" title="Open This Month Trends">Month</button>
          </div>
          <div class="sc-cal-range-slot" data-cal-range-slot>${this.buildRangeActionHtml()}</div>
        </div>
      </div>
    `;
    this.lastRenderSignature = this.computeRenderSignature();
  }
}
