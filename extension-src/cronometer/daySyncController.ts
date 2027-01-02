// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer date parsing, GWT DatePicker navigation math, raw
 * day-food & day-note DOM extraction, and OOP CronometerDaySyncController
 * keeping the underlying Cronometer page synchronized with selected calendar tabs.
 * Docs:
 * - DOM Querying & Events: https://developer.mozilla.org/en-US/docs/Web/API/MouseEvent
 * - MutationObserver: https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
 */

import {
  CalendarDate,
  diffDaysUtc,
  fromLocalJsDate,
  isSameCalendarDate,
  parseIsoDateKey,
  toIsoDateKey,
} from './calendarPanel.ts';
import { findCronometerDateNavButtons } from './directApiClient.ts';
import { normalizeBiometricUnitLabel } from './directRpcProtocol.ts';
import {
  scrapeCronometerCalorieTarget,
  scrapeDiaryCalorieTarget,
  scrapeMacroTargets,
} from './diaryExporter.ts';
import {
  DayBiometricRef,
  DayExerciseRef,
  DayNoteRef,
  DayServingRef,
  parseGetDayInfoResponse,
} from './nutrientEngine.ts';
import { MacroTargetsSnapshot } from './types.ts';

const SNIFFER_SOURCE = 'cronometer-sc-sniffer';
const EXT_SOURCE = 'cronometer-sc-ext';
const FULL_DIARY_ROW_SELECTOR = 'div.diary-row, tr.diary-row, .crono-table tbody tr';
const DATE_HEADER_SELECTOR = ".diary-date-btn, [data-test='diary-date'], .date-btn, .diary-date";

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

export type DayDiaryEntryKind = 'food' | 'exercise' | 'biometric' | 'note';

export interface DayFoodItem {
  kind?: DayDiaryEntryKind;
  meal: string;
  time: string;
  name: string;
  weight: number | null;
  weightType: string;
  calories: number | null;
  calorieType: string;
}

export interface DayDiarySnapshot {
  isoDate: string;
  date: CalendarDate;
  groups?: string[];
  foods: DayFoodItem[];
  notes: string[];
  foodCount: number;
  exerciseCount: number;
  biometricCount?: number;
  noteCount: number;
  totalWeightGrams: number;
  hasGramEquivalentWeight: boolean;
  totalCalories: number;
  exerciseCalories: number;
  netCalories: number;
  calorieType: string;
  calorieTargetKcal?: number | null;
  macros?: MacroTargetsSnapshot;
  isComplete?: boolean;
  syncedAtIso: string;
  syncWarning?: string;
}

export interface CronometerDaySyncPort {
  syncAndReadDay(targetDate: CalendarDate): Promise<DayDiarySnapshot>;
  readCurrentPageDay(fallbackDate?: CalendarDate): DayDiarySnapshot;
  getCurrentPageDate(): CalendarDate | null;
  getCapturedServings(isoDate: string): DayServingRef[] | null;
  setCapturedServings(isoDate: string, servings: readonly DayServingRef[]): void;
  getCapturedExercises(isoDate: string): DayExerciseRef[] | null;
  setCapturedExercises(isoDate: string, exercises: readonly DayExerciseRef[]): void;
  getCapturedBiometrics(isoDate: string): DayBiometricRef[] | null;
  setCapturedBiometrics(isoDate: string, biometrics: readonly DayBiometricRef[]): void;
  getCapturedNotes(isoDate: string): DayNoteRef[] | null;
  setCapturedNotes(isoDate: string, notes: readonly DayNoteRef[]): void;
  getCapturedComplete?(isoDate: string): boolean | null;
  setCapturedComplete?(isoDate: string, isComplete: boolean, notify?: boolean): void;
  onDayCompleteUpdated?(listener: (isoDate: string, isComplete: boolean) => void): () => void;
  onDayInfoLoaded(listener: (loadedDate: CalendarDate | null) => void): () => void;
  observeDiaryChanges(listener: () => void, shouldScrape?: () => boolean): () => void;
  dispose(): void;
}

/**
 * Parses Cronometer's header date label ("Today", "Yesterday", "Tomorrow",
 * "Dec 2, 2027", "2 Dec 2027", "Oct 12", "2027-12-02") into a CalendarDate.
 */
export function parseCronometerDateToCalendarDate(
  rawDateText: string,
  now: Date = new Date()
): CalendarDate | null {
  const trimmed = String(rawDateText || '').trim();
  if (!trimmed) return null;

  const isoDirect = parseIsoDateKey(trimmed);
  if (isoDirect) return isoDirect;

  const lower = trimmed.toLowerCase();
  if (lower === 'today' || lower.includes('today')) {
    return fromLocalJsDate(now);
  }
  if (lower === 'yesterday' || lower.includes('yesterday')) {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    return fromLocalJsDate(d);
  }
  if (lower === 'tomorrow' || lower.includes('tomorrow')) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    return fromLocalJsDate(d);
  }

  const match = trimmed.match(/([A-Za-z]+)\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?|(\d{1,2})\s+([A-Za-z]+)\.?(?:,?\s*(\d{4}))?/);
  if (match) {
    const monthToken = (match[1] ?? match[5] ?? '').toLowerCase();
    const dayNum = Number.parseInt(match[2] ?? match[4] ?? '0', 10);
    const explicitYear = match[3] ?? match[6];
    const fallbackYearMatch = trimmed.match(/\b((?:20|21)\d{2})\b/);
    const yearNum = explicitYear
      ? Number.parseInt(explicitYear, 10)
      : fallbackYearMatch
        ? Number.parseInt(fallbackYearMatch[1], 10)
        : now.getFullYear();
    const monthNum = MONTH_NAME_TO_NUMBER[monthToken];

    if (monthNum && dayNum >= 1 && dayNum <= 31 && yearNum >= 2000 && yearNum <= 2199) {
      // Round-trip via UTC Date to reject impossible calendar dates (e.g. Feb 30, Apr 31)
      const check = new Date(Date.UTC(yearNum, monthNum - 1, dayNum));
      if (
        check.getUTCFullYear() === yearNum &&
        check.getUTCMonth() + 1 === monthNum &&
        check.getUTCDate() === dayNum
      ) {
        return { year: yearNum, month: monthNum, day: dayNum };
      }
    }
  }

  return null;
}

/**
 * Returns true when Cronometer's displayed header date text unambiguously identifies
 * its calendar year (explicit 4-digit year, ISO date, or Today/Yesterday/Tomorrow).
 * Returns false for yearless labels such as `"Jan 1"` or `"Sat, Jan 1"`.
 */
export function hasExplicitYearInCronometerDateText(rawDateText: string): boolean {
  const trimmed = String(rawDateText || '').trim();
  if (!trimmed) return false;
  if (parseIsoDateKey(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  if (
    lower === 'today' ||
    lower.includes('today') ||
    lower === 'yesterday' ||
    lower.includes('yesterday') ||
    lower === 'tomorrow' ||
    lower.includes('tomorrow')
  ) {
    return true;
  }
  return /\b(?:19|20|21)\d{2}\b/.test(trimmed);
}

/**
 * Resolves Cronometer's currently displayed page date by combining the header label
 * with the authoritative `lastDayInfoDate` observed from GWT-RPC `getDayInfo`.
 * When the header text omits a 4-digit year (e.g. `"Jan 1"` while viewing `2028-01-01`),
 * a matching month/day in `lastDayInfoDate` supplies the true year instead of guessing
 * `now.getFullYear()`.
 */
export function resolveCronometerPageDate(
  rawDateText: string,
  lastDayInfoDate: CalendarDate | null,
  now: Date = new Date()
): { date: CalendarDate | null; yearVerified: boolean } {
  const trimmed = String(rawDateText || '').trim();
  const domParsed = trimmed ? parseCronometerDateToCalendarDate(trimmed, now) : null;
  const hasExplicitYear = trimmed ? hasExplicitYearInCronometerDateText(trimmed) : false;

  if (domParsed && hasExplicitYear) {
    return { date: domParsed, yearVerified: true };
  }

  if (domParsed && lastDayInfoDate) {
    if (lastDayInfoDate.month === domParsed.month && lastDayInfoDate.day === domParsed.day) {
      return { date: { ...lastDayInfoDate }, yearVerified: true };
    }
  }

  if (domParsed) {
    return { date: domParsed, yearVerified: false };
  }

  if (lastDayInfoDate) {
    return { date: { ...lastDayInfoDate }, yearVerified: true };
  }

  return { date: null, yearVerified: false };
}

/**
 * Parses GWT DatePicker's `.datePickerMonth` label (e.g. "2026 Dec", "Dec 2026",
 * "December 2026", "2027-01") into a 1-based `{ year, month }`.
 */
export function parseGwtDatePickerMonthLabel(
  rawMonthText: string
): { year: number; month: number } | null {
  const trimmed = String(rawMonthText || '').trim();
  if (!trimmed) return null;

  const isoYm = trimmed.match(/^(\d{4})[-/](\d{1,2})$/);
  if (isoYm) {
    const year = Number.parseInt(isoYm[1], 10);
    const month = Number.parseInt(isoYm[2], 10);
    if (month >= 1 && month <= 12) return { year, month };
  }

  const yearMatch = trimmed.match(/\b(20\d{2}|19\d{2})\b/);
  if (!yearMatch) return null;
  const year = Number.parseInt(yearMatch[1], 10);

  const tokens = trimmed
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  for (const token of tokens) {
    const month = MONTH_NAME_TO_NUMBER[token];
    if (month) return { year, month };
  }

  return null;
}

/**
 * Computes the shortest sequence of GWT DatePicker year (`«`/`»`) and month
 * (`‹`/`›`) button clicks from `current` to `target`. Uses ±1 year when
 * remainder exceeds 6 months so e.g. +11 months takes 2 clicks instead of 11.
 */
export function computeMonthNavSteps(
  current: { year: number; month: number },
  target: { year: number; month: number }
): { yearClicks: number; monthClicks: number } {
  const currentTotal = current.year * 12 + (current.month - 1);
  const targetTotal = target.year * 12 + (target.month - 1);
  const delta = targetTotal - currentTotal;

  let yearClicks = Math.trunc(delta / 12);
  let monthClicks = delta - yearClicks * 12;

  if (monthClicks > 6) {
    yearClicks += 1;
    monthClicks -= 12;
  } else if (monthClicks < -6) {
    yearClicks -= 1;
    monthClicks += 12;
  }

  return { yearClicks, monthClicks };
}

/**
 * Extracts the numeric energy value and unit label (e.g. "kcal", "kJ") from a
 * Cronometer diary energy cell, defaulting the unit to "kcal" when omitted.
 */
export function extractEnergyAndUnit(
  rawEnergyText: string,
  fallbackUnit = 'kcal'
): { calories: number; calorieType: string } {
  const trimmed = String(rawEnergyText || '').trim();
  const numMatch = trimmed.match(/-?\d+(?:,\d{3})*(?:\.\d+)?/);
  const numeric = numMatch ? Number.parseFloat(numMatch[0].replace(/,/g, '')) : 0;
  const calories = Number.isFinite(numeric) ? numeric : 0;

  const unitMatch = trimmed.match(/\b(kcal|kj|cal|calories)\b/i);
  if (unitMatch) {
    const rawUnit = unitMatch[1].toLowerCase();
    if (rawUnit === 'kj') return { calories, calorieType: 'kJ' };
    if (rawUnit === 'kcal' || rawUnit === 'calories') return { calories, calorieType: 'kcal' };
    return { calories, calorieType: unitMatch[1] };
  }

  return { calories, calorieType: fallbackUnit || 'kcal' };
}

/**
 * Extracts the requested CalendarDate from Cronometer's `getDayInfo` GWT-RPC
 * request body (`...|Day/782579793|...|6|<day>|<month>|<year>|<userId>|`).
 */
export function parseGetDayInfoDateFromRpcBody(body: string): CalendarDate | null {
  if (typeof body !== 'string' || !body.startsWith('7|0|')) return null;
  const parts = body.split('|');
  const strCount = Number.parseInt(parts[2] ?? '', 10);
  if (!Number.isInteger(strCount) || strCount < 4) return null;

  const table = parts.slice(3, 3 + strCount);
  if (table[3] !== 'getDayInfo') return null;

  const dayTypeIdx = table.findIndex((entry) =>
    entry.startsWith('com.cronometer.shared.entries.models.Day/')
  );
  if (dayTypeIdx === -1) return null;

  const dayToken = String(dayTypeIdx + 1);
  const data = parts.slice(3 + strCount);
  const paramCount = Number.parseInt(data[4] ?? '', 10);
  const argStart = Number.isInteger(paramCount) && paramCount >= 1 ? 5 + paramCount : 7;
  // Look for the serialized Day instance (`<dayToken>|<day>|<month>|<year>`) after parameter type header
  for (let i = argStart; i + 3 < data.length; i++) {
    if (data[i] !== dayToken) continue;
    const day = Number.parseInt(data[i + 1] ?? '', 10);
    const month = Number.parseInt(data[i + 2] ?? '', 10);
    const year = Number.parseInt(data[i + 3] ?? '', 10);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 2000 && year <= 2199) {
      return { year, month, day };
    }
  }
  return null;
}

/**
 * Pure helper deciding whether a DOM-only poll (before `getDayInfo` RPC fires)
 * should finish early. Prevents resolving prematurely on GWT's synchronous
 * header-date update + row clearing before server data arrives.
 */
export function shouldFinishDomPollEarly(params: {
  dateMatchesTarget: boolean;
  msSinceDateMatched: number;
  currentFoodRowCount: number;
  currentFoodSignature: string;
  beforeFoodSignature: string;
  rpcInFlight?: boolean;
  cachedEmptyWaitMs?: number;
}): boolean {
  if (!params.dateMatchesTarget) return false;
  // Cached non-empty day already painted into DOM without needing an RPC round-trip
  if (
    params.currentFoodRowCount > 0 &&
    params.currentFoodSignature !== params.beforeFoodSignature
  ) {
    return true;
  }
  // If getDayInfo for this day is actively in flight, wait for the RPC to finish instead of resolving early with 0 rows
  if (params.rpcInFlight) {
    return false;
  }
  // If Cronometer had an empty day cached in memory (so no RPC ever fires), allow generous quiet window
  const emptyWait = params.cachedEmptyWaitMs ?? 1500;
  return params.msSinceDateMatched >= emptyWait;
}

/** Returns true when a DOM element ID belongs to this extension's own injected UI roots. */
export function isExtensionUiElementId(id: string): boolean {
  return id.startsWith('cronometer-sc-') || id.startsWith('cronometer-wb-');
}

/** Returns true when a DOM node lies inside our extension's own UI so observers ignore self-mutations. */
export function isNodeInsideExtensionUi(node: Node | null): boolean {
  let current: Node | null = node;
  while (current) {
    if (current.nodeType === 1) {
      const el = current as Element;
      if (el.id && isExtensionUiElementId(el.id)) {
        return true;
      }
    }
    current = current.parentNode;
  }
  return false;
}

/**
 * Selects a stable Cronometer ancestor container for MutationObserver.
 * Never returns `.crono-table` because GWT can detach and replace the table when switching days.
 */
export function findStableDiaryObserverRoot(doc: Document = document): HTMLElement {
  return (
    doc.querySelector<HTMLElement>('main#cronometerApp, #cronometerApp, #app, main') ??
    doc.body ??
    doc.documentElement
  );
}

const GWT_DATE_PICKER_TRAP_SELECTOR =
  '.gwt-DatePicker, .gwt-PopupPanel, .datePickerDay, .datePickerMonthSelector, .calendar-date-td, .diary-date-btn, .date-btn';

/**
 * Detects when keyboard focus landed inside Cronometer's GWT DatePicker,
 * PopupPanel, or one of GWT's hidden `aria-hidden="true"` focus inputs, which
 * can intercept browser shortcuts (e.g. Ctrl+1..9, Ctrl+Shift+R) behind the Day View.
 */
export function isGwtDatePickerFocusTrap(el: Element | null): boolean {
  if (!el) return false;
  if (typeof el.closest === 'function' && el.closest(GWT_DATE_PICKER_TRAP_SELECTOR)) {
    return true;
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' && typeof el.getAttribute === 'function') {
    if (el.getAttribute('aria-hidden') === 'true' || el.getAttribute('tabindex') === '-1') {
      return true;
    }
  }
  return false;
}

/** Normalizes a scraped diary time label, returning "" when blank or placeholder. */
function normalizeDiaryTime(raw: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned || cleaned === '--' || cleaned === '—' || cleaned.toLowerCase() === 'unknown') {
    return '';
  }
  return cleaned;
}

/** Detects whether the page's diary table header displays kJ instead of kcal. */
function detectDefaultEnergyUnit(doc: Document): string {
  const headerCells = Array.from(
    doc.querySelectorAll<HTMLElement>(
      '.crono-table thead th, .diary-header, .diary-energy-header, th.energy'
    )
  );
  for (const cell of headerCells) {
    const txt = (cell.textContent ?? '').trim();
    if (/\bkj\b/i.test(txt)) return 'kJ';
    if (/\bkcal\b/i.test(txt)) return 'kcal';
  }
  return 'kcal';
}

/** Classifies a Cronometer diary table row into food, exercise, biometric, or note. */
export function classifyDiaryRow(
  rowHtml: string,
  rowClassName = ''
): DayDiaryEntryKind {
  const html = String(rowHtml || '').toLowerCase();
  const cls = String(rowClassName || '').toLowerCase();

  if (html.includes('icon-add-biometric') || html.includes('icon-biometric') || html.includes('biometric')) {
    return 'biometric';
  }
  if (
    html.includes('icon-notes') ||
    html.includes('diary-note') ||
    /\bnote\b/.test(cls)
  ) {
    return 'note';
  }
  if (
    html.includes('icon-exercise') ||
    /\bexercise\b/.test(cls) ||
    html.includes('class="exercise') ||
    html.includes("class='exercise") ||
    html.includes('-kcal')
  ) {
    return 'exercise';
  }
  return 'food';
}

/** Normalizes a scraped calorie unit label ("kcal", "kJ", "cal"), returning "" when unrecognized. */
export function normalizeCalorieUnitLabel(rawUnit: string): string {
  const trimmed = String(rawUnit || '').trim().toLowerCase();
  if (trimmed === 'kj') return 'kJ';
  if (trimmed === 'kcal' || trimmed === 'calories') return 'kcal';
  if (trimmed === 'cal') return 'cal';
  return '';
}

/**
 * Pure DOM scraper extracting original Cronometer diary entries (foods without
 * Spreadsheet mappings/endings rewrites, exercises, and day notes) in exact table order.
 */
export function scrapeCronometerDaySnapshot(
  targetDate: CalendarDate,
  doc: Document = document,
  syncWarning?: string
): DayDiarySnapshot {
  const tableRows = doc.querySelectorAll(FULL_DIARY_ROW_SELECTOR);
  const defaultCalorieUnit = detectDefaultEnergyUnit(doc);

  const groups: string[] = [];
  const seenGroups = new Set<string>();
  const foods: DayFoodItem[] = [];
  const notes: string[] = [];
  const seenNotes = new Set<string>();

  let currentMeal = '';
  let foodCount = 0;
  let exerciseCount = 0;
  let biometricCount = 0;
  let noteCount = 0;
  let totalWeightGrams = 0;
  let hasGramEquivalentWeight = false;
  let totalCalories = 0;
  let exerciseCalories = 0;

  for (const row of Array.from(tableRows)) {
    const mealTitleEl = row.querySelector('.diary-group-title, .group-header-name');
    if (mealTitleEl?.textContent) {
      const trimmedGroup = mealTitleEl.textContent.replace(/\s+/g, ' ').trim();
      currentMeal = trimmedGroup;
      if (trimmedGroup) {
        const key = trimmedGroup.toLowerCase();
        if (!seenGroups.has(key)) {
          seenGroups.add(key);
          groups.push(trimmedGroup);
        }
      }
      continue;
    }

    const tds = row.querySelectorAll('td, div.cell');
    if (!tds || tds.length < 5) continue;

    const kind = classifyDiaryRow(row.innerHTML, row.className);

    const nameEl = row.querySelector('.diary-description, .food-name') || tds[2];
    const originalName = (nameEl?.textContent ?? '').trim();
    if (!originalName) continue;

    const timeEl = row.querySelector('.diary-time') || tds[0];
    const time = normalizeDiaryTime(timeEl?.textContent ?? '');

    if (kind === 'note') {
      if (!seenNotes.has(originalName)) {
        seenNotes.add(originalName);
        notes.push(originalName);
      }
      noteCount += 1;
      foods.push({
        kind: 'note',
        meal: currentMeal,
        time,
        name: originalName,
        weight: null,
        weightType: '',
        calories: null,
        calorieType: '',
      });
      continue;
    }

    const amtEl = row.querySelector('.amount, .diary-amount') || tds[3];
    const rawAmtText = (amtEl?.textContent ?? '').replace(/,/g, '').trim();
    let parsedAmt = Number.parseFloat(rawAmtText);
    if (!Number.isFinite(parsedAmt) && amtEl) {
      const input = amtEl.querySelector('input');
      if (input?.value) {
        parsedAmt = Number.parseFloat(input.value.replace(/,/g, '').trim());
      }
    }

    const unitEl = row.querySelector('.unit, .diary-unit') || tds[4];
    const weightType = (unitEl?.textContent ?? '').trim();

    if (kind === 'biometric') {
      biometricCount += 1;
      foods.push({
        kind: 'biometric',
        meal: currentMeal,
        time,
        name: originalName,
        weight: Number.isFinite(parsedAmt) ? parsedAmt : null,
        weightType: normalizeBiometricUnitLabel(weightType),
        calories: null,
        calorieType: '',
      });
      continue;
    }

    const weight = Number.isFinite(parsedAmt) ? parsedAmt : 0;

    const calEl = row.querySelector('.energy, .diary-energy, .calories') || tds[5];
    const calText = (calEl?.textContent ?? '').trim();
    const calUnitCell = row.querySelector('.energy-unit, .diary-energy-unit') || tds[6];
    const explicitUnit = normalizeCalorieUnitLabel(calUnitCell?.textContent ?? '');
    const fallbackUnit = explicitUnit || defaultCalorieUnit;
    const extracted = extractEnergyAndUnit(calText, fallbackUnit);

    if (kind === 'exercise') {
      const burnedCalories = extracted.calories === 0 ? 0 : -Math.abs(extracted.calories);
      exerciseCount += 1;
      exerciseCalories += burnedCalories;
      foods.push({
        kind: 'exercise',
        meal: currentMeal,
        time,
        name: originalName,
        weight: weight > 0 ? weight : null,
        weightType,
        calories: burnedCalories,
        calorieType: extracted.calorieType,
      });
      continue;
    }

    const calories = extracted.calories;
    const isNegativeAdj = originalName.toLowerCase().startsWith('negative adj');
    foodCount += 1;
    totalCalories += isNegativeAdj ? -calories : calories;

    const lowerUnit = weightType.toLowerCase();
    if (lowerUnit === 'g' || lowerUnit === 'ml' || lowerUnit === 'l') {
      const multiplier = lowerUnit === 'l' ? 1000 : 1;
      const delta = weight * multiplier;
      totalWeightGrams += isNegativeAdj ? -delta : delta;
      hasGramEquivalentWeight = true;
    }

    foods.push({
      kind: 'food',
      meal: currentMeal,
      time,
      name: originalName,
      weight,
      weightType,
      calories,
      calorieType: extracted.calorieType,
    });
  }

  const firstUnitEntry = foods.find((entry) => Boolean(entry.calorieType));
  const macros = scrapeMacroTargets(doc);
  const calorieTargetKcal = scrapeDiaryCalorieTarget(doc);

  return {
    isoDate: toIsoDateKey(targetDate),
    date: { ...targetDate },
    groups,
    foods,
    notes,
    foodCount,
    exerciseCount,
    biometricCount,
    noteCount,
    totalWeightGrams,
    hasGramEquivalentWeight,
    totalCalories,
    exerciseCalories,
    netCalories: totalCalories + exerciseCalories,
    calorieType: firstUnitEntry?.calorieType || defaultCalorieUnit,
    calorieTargetKcal,
    macros,
    syncedAtIso: new Date().toISOString(),
    syncWarning,
  };
}

/**
 * Builds an empty `DayDiarySnapshot` carrying a `syncWarning` when Cronometer's
 * visible page date does not match `targetDate`, preventing another day's rows
 * from contaminating the requested tab.
 */
export function createMismatchedDaySnapshot(
  targetDate: CalendarDate,
  syncWarning: string,
  doc?: Document
): DayDiarySnapshot {
  const macros = doc ? scrapeMacroTargets(doc) : undefined;
  const calorieTargetKcal = doc ? scrapeDiaryCalorieTarget(doc) : null;
  return {
    isoDate: toIsoDateKey(targetDate),
    date: { ...targetDate },
    groups: [],
    foods: [],
    notes: [],
    foodCount: 0,
    exerciseCount: 0,
    biometricCount: 0,
    noteCount: 0,
    totalWeightGrams: 0,
    hasGramEquivalentWeight: false,
    totalCalories: 0,
    exerciseCalories: 0,
    netCalories: 0,
    calorieType: 'kcal',
    calorieTargetKcal,
    macros,
    syncedAtIso: new Date().toISOString(),
    syncWarning,
  };
}

/** Finds an active (non-filler) day cell matching `day` inside a GWT DatePicker root. */
export function findDayCellInDatePicker(pickerRoot: ParentNode, day: number): HTMLElement | null {
  const targetText = String(day);
  const candidates = Array.from(
    pickerRoot.querySelectorAll<HTMLElement>('.calendar-date-td .datePickerDay, .datePickerDay')
  );
  for (const el of candidates) {
    if (
      el.classList.contains('datePickerDayIsFiller') ||
      el.classList.contains('datePickerDayIsDisabled')
    ) {
      continue;
    }
    if ((el.textContent ?? '').trim() === targetText) {
      return el;
    }
  }
  return null;
}

/** Dispatches full mouse event lifecycle so GWT CustomButton / DatePicker widgets reliably respond. */
function triggerGwtClick(el: HTMLElement): void {
  const opts: MouseEventInit = { bubbles: true, cancelable: true, view: window };
  el.dispatchEvent(new MouseEvent('mouseover', opts));
  el.dispatchEvent(new MouseEvent('mousedown', opts));
  el.dispatchEvent(new MouseEvent('mouseup', opts));
  el.dispatchEvent(new MouseEvent('click', opts));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isElementRendered(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * OOP controller synchronizing Cronometer's underlying GWT Diary date via its
 * DatePicker widget (or ±1 day buttons) and scraping the loaded foods & notes.
 */
export class CronometerDaySyncController implements CronometerDaySyncPort {
  private disposed = false;
  private lastDayInfoLoadedAt = 0;
  private lastDayInfoDate: CalendarDate | null = null;
  private inFlightDayInfoStartedAt = 0;
  private inFlightDayInfoDate: CalendarDate | null = null;
  private dayInfoWaiters: Array<(date: CalendarDate | null) => void> = [];
  private readonly dayInfoListeners = new Set<(date: CalendarDate | null) => void>();
  private readonly dayCompleteListeners = new Set<(isoDate: string, isComplete: boolean) => void>();
  private readonly diaryChangeListeners = new Set<{
    listener: () => void;
    shouldScrape?: () => boolean;
  }>();
  private readonly activeSettleCleanups = new Set<() => void>();
  private readonly servingsByIsoDate = new Map<string, DayServingRef[]>();
  private readonly exercisesByIsoDate = new Map<string, DayExerciseRef[]>();
  private readonly biometricsByIsoDate = new Map<string, DayBiometricRef[]>();
  private readonly notesByIsoDate = new Map<string, DayNoteRef[]>();
  private readonly completeByIsoDate = new Map<string, boolean>();
  private diaryObserver: MutationObserver | null = null;
  private diaryDebounceTimer: number | null = null;
  private lastObservedDiaryState = '';
  private readonly handleWindowMessage: (event: MessageEvent) => void;

  constructor() {
    this.handleWindowMessage = (event: MessageEvent) => {
      if (this.disposed) return;
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as {
        source?: string;
        type?: string;
        timestamp?: number;
        requestBody?: string;
        responseText?: string;
        replayed?: boolean;
      } | null;
      if (data?.source !== SNIFFER_SOURCE) return;

      if (data.type === 'day-info-started') {
        this.inFlightDayInfoStartedAt = Date.now();
        this.inFlightDayInfoDate = data.requestBody
          ? parseGetDayInfoDateFromRpcBody(data.requestBody)
          : null;
        return;
      }

      if (data.type === 'day-complete-updated') {
        if (typeof data.responseText === 'string' && data.responseText.length > 0) {
          const parsed = parseGetDayInfoResponse(data.responseText);
          if (parsed.date && typeof parsed.isComplete === 'boolean') {
            const iso = toIsoDateKey(parsed.date);
            // Only update the completion flag — setDayComplete returns empty entry lists.
            this.setCapturedComplete(iso, parsed.isComplete, true);
          }
        }
        return;
      }

      if (data.type === 'day-info-loaded') {
        const requestDate = data.requestBody
          ? parseGetDayInfoDateFromRpcBody(data.requestBody)
          : null;
        let resolvedDate: CalendarDate | null = requestDate;

        if (typeof data.responseText === 'string' && data.responseText.length > 0) {
          const parsed = parseGetDayInfoResponse(data.responseText);
          if (parsed.date) {
            resolvedDate = parsed.date;
          }
          if (resolvedDate) {
            const iso = toIsoDateKey(resolvedDate);
            this.servingsByIsoDate.set(iso, parsed.servings);
            this.exercisesByIsoDate.set(iso, parsed.exercises);
            this.biometricsByIsoDate.set(iso, parsed.biometrics);
            this.notesByIsoDate.set(iso, parsed.notes);
            if (typeof parsed.isComplete === 'boolean') {
              this.setCapturedComplete(iso, parsed.isComplete, true);
            }
          }
        }

        if (data.replayed) {
          for (const listener of Array.from(this.dayInfoListeners)) {
            try {
              listener(resolvedDate);
            } catch {
              // Isolate listener errors
            }
          }
          return;
        }

        this.lastDayInfoLoadedAt = Date.now();
        this.lastDayInfoDate = resolvedDate;
        if (
          !this.inFlightDayInfoDate ||
          !this.lastDayInfoDate ||
          isSameCalendarDate(this.inFlightDayInfoDate, this.lastDayInfoDate)
        ) {
          this.inFlightDayInfoStartedAt = 0;
          this.inFlightDayInfoDate = null;
        }
        const waiters = this.dayInfoWaiters.splice(0, this.dayInfoWaiters.length);
        for (const resolve of waiters) {
          resolve(this.lastDayInfoDate);
        }
        for (const listener of Array.from(this.dayInfoListeners)) {
          try {
            listener(this.lastDayInfoDate);
          } catch {
            // Isolate listener errors
          }
        }
      }
    };
    window.addEventListener('message', this.handleWindowMessage);
    this.requestDayInfoCacheReplay();
  }

  private requestDayInfoCacheReplay(): void {
    try {
      window.postMessage(
        { source: EXT_SOURCE, type: 'request-day-info-cache' },
        window.location.origin
      );
    } catch {
      // Safe to ignore when origin is unavailable
    }
  }

  public getCapturedServings(isoDate: string): DayServingRef[] | null {
    const found = this.servingsByIsoDate.get(isoDate);
    return found ? [...found] : null;
  }

  public setCapturedServings(isoDate: string, servings: readonly DayServingRef[]): void {
    this.servingsByIsoDate.set(isoDate, [...servings]);
  }

  public getCapturedExercises(isoDate: string): DayExerciseRef[] | null {
    const found = this.exercisesByIsoDate.get(isoDate);
    return found ? [...found] : null;
  }

  public setCapturedExercises(isoDate: string, exercises: readonly DayExerciseRef[]): void {
    this.exercisesByIsoDate.set(isoDate, [...exercises]);
  }

  public getCapturedBiometrics(isoDate: string): DayBiometricRef[] | null {
    const found = this.biometricsByIsoDate.get(isoDate);
    return found ? [...found] : null;
  }

  public setCapturedBiometrics(isoDate: string, biometrics: readonly DayBiometricRef[]): void {
    this.biometricsByIsoDate.set(isoDate, [...biometrics]);
  }

  public getCapturedNotes(isoDate: string): DayNoteRef[] | null {
    const found = this.notesByIsoDate.get(isoDate);
    return found ? [...found] : null;
  }

  public setCapturedNotes(isoDate: string, notes: readonly DayNoteRef[]): void {
    this.notesByIsoDate.set(isoDate, [...notes]);
  }

  public getCapturedComplete(isoDate: string): boolean | null {
    const val = this.completeByIsoDate.get(isoDate);
    return typeof val === 'boolean' ? val : null;
  }

  public setCapturedComplete(isoDate: string, isComplete: boolean, notify = true): void {
    const prev = this.completeByIsoDate.get(isoDate);
    this.completeByIsoDate.set(isoDate, isComplete);
    if (!notify || prev === isComplete) return;
    for (const listener of Array.from(this.dayCompleteListeners)) {
      try {
        listener(isoDate, isComplete);
      } catch {
        // Isolate listener errors
      }
    }
  }

  public onDayCompleteUpdated(
    listener: (isoDate: string, isComplete: boolean) => void
  ): () => void {
    this.dayCompleteListeners.add(listener);
    return () => {
      this.dayCompleteListeners.delete(listener);
    };
  }

  public onDayInfoLoaded(listener: (loadedDate: CalendarDate | null) => void): () => void {
    this.dayInfoListeners.add(listener);
    return () => {
      this.dayInfoListeners.delete(listener);
    };
  }

  public observeDiaryChanges(listener: () => void, shouldScrape?: () => boolean): () => void {
    const entry = { listener, shouldScrape };
    this.diaryChangeListeners.add(entry);
    this.ensureDiaryObserverActive();
    return () => {
      this.diaryChangeListeners.delete(entry);
      if (this.diaryChangeListeners.size === 0) {
        this.stopDiaryObserver();
      }
    };
  }

  private readCurrentPageDateWithTrust(): { date: CalendarDate | null; yearVerified: boolean } {
    const dateEl = document.querySelector<HTMLElement>(DATE_HEADER_SELECTOR);
    const raw = dateEl?.textContent?.trim() ?? '';
    if (raw) {
      const resolved = resolveCronometerPageDate(raw, this.lastDayInfoDate);
      if (resolved.date) return resolved;
    }

    const fallback = Array.from(document.querySelectorAll<HTMLElement>('[class*="date"]')).find(
      (el) =>
        !isNodeInsideExtensionUi(el) &&
        (el.textContent?.trim().length ?? 0) > 0 &&
        (el.textContent?.trim().length ?? 0) < 28
    );
    if (fallback?.textContent) {
      const resolved = resolveCronometerPageDate(
        fallback.textContent.trim(),
        this.lastDayInfoDate
      );
      if (resolved.date) return resolved;
    }

    if (this.lastDayInfoDate) {
      return { date: { ...this.lastDayInfoDate }, yearVerified: true };
    }
    return { date: null, yearVerified: false };
  }

  public getCurrentPageDate(): CalendarDate | null {
    return this.readCurrentPageDateWithTrust().date;
  }

  public readCurrentPageDay(fallbackDate?: CalendarDate): DayDiarySnapshot {
    const activeDate = fallbackDate ?? this.getCurrentPageDate() ?? fromLocalJsDate();
    return scrapeCronometerDaySnapshot(activeDate, document);
  }

  public async syncAndReadDay(targetDate: CalendarDate): Promise<DayDiarySnapshot> {
    if (this.disposed) {
      return scrapeCronometerDaySnapshot(targetDate, document, 'Sync controller disposed.');
    }

    const current = this.readCurrentPageDateWithTrust();
    const currentDate = current.date;
    if (currentDate && current.yearVerified && isSameCalendarDate(currentDate, targetDate)) {
      return scrapeCronometerDaySnapshot(targetDate, document);
    }

    const beforeSignature = this.captureDiaryDomSignature();
    const syncStartedAt = Date.now();
    let clickedNavigation = false;
    let usedDatePicker = false;
    let openedPopup = false;

    try {
      // Fast path: +/- 1 day via Cronometer's previous/next day header buttons
      // Only use relative arrow clicks when the current page date's year is verified,
      // preventing yearless headers from stepping across years by mistake.
      if (currentDate && current.yearVerified) {
        const dayDelta = diffDaysUtc(currentDate, targetDate);
        if (dayDelta === 1 || dayDelta === -1) {
          const nav = findCronometerDateNavButtons(document);
          if (nav) {
            triggerGwtClick(dayDelta === 1 ? nav.nextBtn : nav.prevBtn);
            clickedNavigation = true;
          }
        }
      }

      // General path: use Cronometer's GWT DatePicker widget (inline or popup)
      if (!clickedNavigation) {
        usedDatePicker = true;
        let picker = this.findVisibleDatePicker();
        if (!picker) {
          const trigger = this.findDateHeaderTrigger();
          if (trigger) {
            triggerGwtClick(trigger);
            openedPopup = true;
            picker = await this.waitForDatePicker(450);
          }
        }

        if (!picker) {
          return createMismatchedDaySnapshot(
            targetDate,
            'Could not find Cronometer’s Diary date picker on this page. Switch to the Cronometer Diary view and click Refresh.',
            document
          );
        }

        const navigated = await this.navigateDatePickerToDate(picker, targetDate);
        if (!navigated) {
          return createMismatchedDaySnapshot(
            targetDate,
            'Could not select the requested date in Cronometer’s calendar widget. Switch to the Cronometer Page tab to check the date.',
            document
          );
        }
        clickedNavigation = true;
        // Immediately dismiss any GWT popup/focus capture so keyboard shortcuts stay responsive during load
        this.releaseGwtDatePickerFocusAndPopup(openedPopup);
      }

      if (clickedNavigation) {
        await this.waitForDiaryLoad(targetDate, beforeSignature, syncStartedAt);
      }
    } finally {
      if (usedDatePicker || openedPopup) {
        this.releaseGwtDatePickerFocusAndPopup(openedPopup);
      }
    }

    const afterDate = this.getCurrentPageDate();
    if (!afterDate || !isSameCalendarDate(afterDate, targetDate)) {
      const warning = afterDate
        ? `Cronometer currently displays ${toIsoDateKey(afterDate)} instead of ${toIsoDateKey(targetDate)}. Click Refresh to retry.`
        : `Could not verify Cronometer’s displayed date for ${toIsoDateKey(targetDate)}. Click Refresh to retry.`;
      return createMismatchedDaySnapshot(targetDate, warning, document);
    }

    return scrapeCronometerDaySnapshot(targetDate, document, undefined);
  }

  /**
   * Dismisses any still-open GWT DatePicker PopupPanel and blurs GWT focus traps
   * so Chrome tab/reload shortcuts (Ctrl+1..9, Ctrl+Shift+R) are never swallowed.
   */
  private releaseGwtDatePickerFocusAndPopup(openedPopup: boolean): void {
    try {
      const findOpenDatePopup = (): HTMLElement | null => {
        const popups = Array.from(document.querySelectorAll<HTMLElement>('.gwt-PopupPanel'));
        for (const popup of popups) {
          if (
            isElementRendered(popup) &&
            popup.querySelector('.gwt-DatePicker, .datePickerDay, .datePickerMonthSelector')
          ) {
            return popup;
          }
        }
        return null;
      };

      let openPopup = findOpenDatePopup();
      if (openPopup || openedPopup) {
        // Dispatching mousedown/mouseup on document.body triggers GWT PopupPanel auto-hide
        // and removes its NativePreviewHandler without clicking any Cronometer controls.
        const bodyOpts: MouseEventInit = { bubbles: true, cancelable: true, view: window };
        document.body?.dispatchEvent(new MouseEvent('mousedown', bodyOpts));
        document.body?.dispatchEvent(new MouseEvent('mouseup', bodyOpts));

        openPopup = findOpenDatePopup();
        if (openPopup) {
          const escOpts: KeyboardEventInit = {
            key: 'Escape',
            code: 'Escape',
            keyCode: 27,
            bubbles: true,
            cancelable: true,
          };
          openPopup.dispatchEvent(new KeyboardEvent('keydown', escOpts));
          document.dispatchEvent(new KeyboardEvent('keydown', escOpts));
        }

        if (openedPopup && findOpenDatePopup()) {
          const trigger = this.findDateHeaderTrigger();
          if (trigger) triggerGwtClick(trigger);
        }
      }

      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        active !== document.body &&
        (isGwtDatePickerFocusTrap(active) || !isNodeInsideExtensionUi(active))
      ) {
        active.blur();
      }

      // Transfer neutral focus to the visible Day View container if user isn't typing in an extension input
      const dayViewEl = document.getElementById('cronometer-wb-day-view') as HTMLElement | null;
      if (
        dayViewEl &&
        isElementRendered(dayViewEl) &&
        (!document.activeElement || !isNodeInsideExtensionUi(document.activeElement))
      ) {
        if (!dayViewEl.hasAttribute('tabindex')) {
          dayViewEl.tabIndex = -1;
        }
        dayViewEl.focus({ preventScroll: true });
      }
    } catch {
      // Best-effort focus cleanup must never interrupt day sync
    }
  }

  public dispose(): void {
    this.disposed = true;
    window.removeEventListener('message', this.handleWindowMessage);
    this.stopDiaryObserver();
    for (const cleanup of Array.from(this.activeSettleCleanups)) {
      cleanup();
    }
    this.activeSettleCleanups.clear();
    this.diaryChangeListeners.clear();
    this.dayInfoListeners.clear();
    this.dayCompleteListeners.clear();
    this.servingsByIsoDate.clear();
    this.exercisesByIsoDate.clear();
    this.biometricsByIsoDate.clear();
    this.notesByIsoDate.clear();
    this.completeByIsoDate.clear();
    for (const resolve of this.dayInfoWaiters.splice(0, this.dayInfoWaiters.length)) {
      resolve(null);
    }
  }

  private captureDiaryStateKey(): string {
    const pageDate = this.getCurrentPageDate();
    const dateKey = pageDate ? toIsoDateKey(pageDate) : '';
    const m = scrapeMacroTargets(document);
    const targetKcal = scrapeCronometerCalorieTarget(document);
    return `${dateKey}#${this.captureDiaryDomSignature()}#${m.fatPercent}|${m.carbsPercent}|${m.proteinPercent}|${m.saturatedFat}#${targetKcal ?? ''}`;
  }

  private ensureDiaryObserverActive(): void {
    if (this.disposed || this.diaryObserver || typeof MutationObserver === 'undefined') return;
    const root = findStableDiaryObserverRoot(document);
    if (!root) return;
    this.lastObservedDiaryState = this.captureDiaryStateKey();

    this.diaryObserver = new MutationObserver((mutations) => {
      if (this.disposed || this.diaryChangeListeners.size === 0) return;
      // Ignore mutations inside our own extension UI roots (e.g. live clock ticks, Day View redraws)
      let hasExternalMutation = false;
      for (const mutation of mutations) {
        if (!isNodeInsideExtensionUi(mutation.target)) {
          hasExternalMutation = true;
          break;
        }
      }
      if (!hasExternalMutation) return;

      if (this.diaryDebounceTimer !== null) {
        window.clearTimeout(this.diaryDebounceTimer);
      }
      this.diaryDebounceTimer = window.setTimeout(() => {
        this.diaryDebounceTimer = null;
        if (this.disposed || this.diaryChangeListeners.size === 0) return;
        const activeListeners = Array.from(this.diaryChangeListeners).filter(
          (entry) => !entry.shouldScrape || entry.shouldScrape()
        );
        if (activeListeners.length === 0) return;
        const nextState = this.captureDiaryStateKey();
        if (nextState === this.lastObservedDiaryState) return;
        this.lastObservedDiaryState = nextState;
        for (const entry of activeListeners) {
          try {
            entry.listener();
          } catch {
            // Isolate listener errors
          }
        }
      }, 140);
    });

    this.diaryObserver.observe(root, { childList: true, subtree: true, characterData: true });
  }

  private stopDiaryObserver(): void {
    if (this.diaryDebounceTimer !== null) {
      window.clearTimeout(this.diaryDebounceTimer);
      this.diaryDebounceTimer = null;
    }
    this.diaryObserver?.disconnect();
    this.diaryObserver = null;
  }

  private findDateHeaderTrigger(): HTMLElement | null {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(DATE_HEADER_SELECTOR));
    for (const el of candidates) {
      if (isElementRendered(el)) return el;
    }
    return candidates[0] ?? null;
  }

  private findVisibleDatePicker(): HTMLElement | null {
    const pickers = Array.from(
      document.querySelectorAll<HTMLElement>('.gwt-DatePicker, table.gwt-DatePicker')
    );
    for (const picker of pickers) {
      if (isElementRendered(picker) && picker.querySelector('.datePickerDay')) {
        return picker;
      }
    }

    const selectors = Array.from(document.querySelectorAll<HTMLElement>('.datePickerMonthSelector'));
    for (const selectorEl of selectors) {
      if (!isElementRendered(selectorEl)) continue;
      const parentTable =
        selectorEl.closest<HTMLElement>('table, .calendar-sidebar, .gwt-PopupPanel, div') ??
        selectorEl.parentElement;
      if (parentTable && isElementRendered(parentTable) && parentTable.querySelector('.datePickerDay')) {
        return parentTable;
      }
    }
    return null;
  }

  private async waitForDatePicker(timeoutMs: number): Promise<HTMLElement | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this.disposed) {
      const picker = this.findVisibleDatePicker();
      if (picker) return picker;
      await delay(30);
    }
    return this.findVisibleDatePicker();
  }

  private readPickerMonth(picker: HTMLElement): { year: number; month: number } | null {
    const monthEl =
      picker.querySelector<HTMLElement>('.datePickerMonth') ??
      document.querySelector<HTMLElement>('.datePickerMonth');
    if (!monthEl?.textContent) return null;
    return parseGwtDatePickerMonthLabel(monthEl.textContent);
  }

  private async navigateDatePickerToDate(
    picker: HTMLElement,
    targetDate: CalendarDate
  ): Promise<boolean> {
    const targetYm = { year: targetDate.year, month: targetDate.month };

    // Up to 4 passes: use year controls when available and effective, otherwise fall back
    // to month arrows so multi-year jumps work even when GWT omits year buttons.
    for (let pass = 0; pass < 4; pass++) {
      if (this.disposed) return false;
      const displayed = this.readPickerMonth(picker);
      if (!displayed) break;
      if (displayed.year === targetYm.year && displayed.month === targetYm.month) {
        break;
      }

      const { yearClicks } = computeMonthNavSteps(displayed, targetYm);
      if (yearClicks !== 0) {
        // Support a native <select> year dropdown if present inside the picker
        const yearSelect = Array.from(picker.querySelectorAll<HTMLSelectElement>('select')).find(
          (sel) => Array.from(sel.options).some((opt) => opt.value === String(targetYm.year) || opt.text.trim() === String(targetYm.year))
        );
        if (yearSelect) {
          const matchingOpt = Array.from(yearSelect.options).find(
            (opt) => opt.value === String(targetYm.year) || opt.text.trim() === String(targetYm.year)
          );
          if (matchingOpt) {
            yearSelect.value = matchingOpt.value;
            yearSelect.dispatchEvent(new Event('change', { bubbles: true }));
            await delay(45);
          }
        } else {
          const maxYearSteps = Math.min(Math.abs(yearClicks), 15);
          const yearSelector =
            yearClicks > 0 ? '.datePickerNextYearButton' : '.datePickerPreviousYearButton';

          for (let i = 0; i < maxYearSteps; i++) {
            const btn =
              picker.querySelector<HTMLElement>(yearSelector) ??
              document.querySelector<HTMLElement>(yearSelector);
            if (!btn || !isElementRendered(btn)) break;
            const beforeStep = this.readPickerMonth(picker);
            triggerGwtClick(btn);
            await delay(35);
            const afterStep = this.readPickerMonth(picker);
            // Stop using year buttons immediately if clicking did not advance the year
            if (
              beforeStep &&
              afterStep &&
              beforeStep.year === afterStep.year &&
              beforeStep.month === afterStep.month
            ) {
              break;
            }
          }
        }
      }

      // Compute remaining total month delta after any year-button/dropdown movement so
      // pickers without year buttons smoothly step across years via month arrows.
      const afterYear = this.readPickerMonth(picker) ?? displayed;
      const remainingMonths =
        (targetYm.year - afterYear.year) * 12 + (targetYm.month - afterYear.month);

      if (remainingMonths !== 0) {
        const maxMonthSteps = Math.min(Math.abs(remainingMonths), 36);
        const monthSelector =
          remainingMonths > 0 ? '.datePickerNextButton' : '.datePickerPreviousButton';

        for (let i = 0; i < maxMonthSteps; i++) {
          const btn =
            picker.querySelector<HTMLElement>(monthSelector) ??
            document.querySelector<HTMLElement>(monthSelector);
          if (!btn || !isElementRendered(btn)) break;
          triggerGwtClick(btn);
          await delay(30);
          const current = this.readPickerMonth(picker);
          if (current && current.year === targetYm.year && current.month === targetYm.month) {
            break;
          }
        }
      }

      await delay(45);
    }

    // Never click a day cell unless the picker is confirmed to be on the exact target year & month
    const finalDisplayed = this.readPickerMonth(picker);
    if (
      !finalDisplayed ||
      finalDisplayed.year !== targetYm.year ||
      finalDisplayed.month !== targetYm.month
    ) {
      return false;
    }

    const dayCell = findDayCellInDatePicker(picker, targetDate.day);
    if (!dayCell) return false;

    triggerGwtClick(dayCell);
    return true;
  }

  /**
   * Captures a signature of ONLY the current diary food/note rows (excluding the
   * header date label) so synchronous date-label changes never look like loaded foods.
   */
  private captureDiaryDomSignature(): string {
    const rows = Array.from(document.querySelectorAll(FULL_DIARY_ROW_SELECTOR));
    const itemTexts: string[] = [];
    for (const row of rows) {
      if (row.querySelector('.diary-group-title, .group-header-name')) continue;
      const tds = row.querySelectorAll('td, div.cell');
      if (tds.length < 5) continue;
      const txt = (row.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (txt) itemTexts.push(txt);
    }
    return `${itemTexts.length}|${itemTexts[0] ?? ''}|${itemTexts[itemTexts.length - 1] ?? ''}`;
  }

  private countDiaryEntryRows(): number {
    const rows = Array.from(document.querySelectorAll(FULL_DIARY_ROW_SELECTOR));
    let count = 0;
    for (const row of rows) {
      if (row.querySelector('.diary-group-title, .group-header-name')) continue;
      if (row.querySelectorAll('td, div.cell').length >= 5) count += 1;
    }
    return count;
  }

  /**
   * Waits for GWT to finish flushing diary row mutations after `getDayInfo`
   * resolves, ending once the diary DOM is quiet for `quietMs` (capped at `maxWaitMs`).
   */
  private waitForGwtDiarySettle(
    beforeFoodSignature: string,
    quietMs = 180,
    maxWaitMs = 950
  ): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return new Promise((resolve) => {
      const targetRoot = findStableDiaryObserverRoot(document);

      let settled = false;
      let quietTimer: number | null = null;
      let maxTimer: number | null = null;
      let observer: MutationObserver | null = null;

      const finish = (): void => {
        if (settled) return;
        settled = true;
        this.activeSettleCleanups.delete(finish);
        if (quietTimer !== null) window.clearTimeout(quietTimer);
        if (maxTimer !== null) window.clearTimeout(maxTimer);
        observer?.disconnect();
        resolve();
      };
      this.activeSettleCleanups.add(finish);

      const scheduleQuiet = (ms: number): void => {
        if (quietTimer !== null) window.clearTimeout(quietTimer);
        quietTimer = window.setTimeout(finish, ms);
      };

      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          if (!isNodeInsideExtensionUi(mutation.target)) {
            scheduleQuiet(quietMs);
            break;
          }
        }
      });
      observer.observe(targetRoot, { childList: true, subtree: true, characterData: true });

      maxTimer = window.setTimeout(finish, maxWaitMs);

      // Give GWT slightly longer initially if the food rows haven't appeared yet
      const currentSig = this.captureDiaryDomSignature();
      const initialWait =
        this.countDiaryEntryRows() > 0 && currentSig !== beforeFoodSignature ? quietMs : 360;
      scheduleQuiet(initialWait);
    });
  }

  private isDayInfoRpcInFlightFor(targetDate: CalendarDate, startedAt: number): boolean {
    if (this.inFlightDayInfoStartedAt < startedAt) return false;
    if (this.lastDayInfoLoadedAt >= this.inFlightDayInfoStartedAt) {
      if (!this.lastDayInfoDate || isSameCalendarDate(this.lastDayInfoDate, targetDate)) {
        return false;
      }
    }
    return !this.inFlightDayInfoDate || isSameCalendarDate(this.inFlightDayInfoDate, targetDate);
  }

  private async waitForDiaryLoad(
    targetDate: CalendarDate,
    beforeFoodSignature: string,
    startedAt: number
  ): Promise<void> {
    let cancelled = false;
    let rpcTimeoutId: number | null = null;
    let rpcHandler: ((loadedDate: CalendarDate | null) => void) | null = null;

    const cleanupRace = (): void => {
      cancelled = true;
      if (rpcTimeoutId !== null) {
        window.clearTimeout(rpcTimeoutId);
        rpcTimeoutId = null;
      }
      if (rpcHandler) {
        const idx = this.dayInfoWaiters.indexOf(rpcHandler);
        if (idx !== -1) {
          this.dayInfoWaiters.splice(idx, 1);
        }
        rpcHandler = null;
      }
    };

    const rpcPromise = new Promise<'rpc' | 'timeout'>((resolve) => {
      if (this.lastDayInfoLoadedAt >= startedAt) {
        if (!this.lastDayInfoDate || isSameCalendarDate(this.lastDayInfoDate, targetDate)) {
          resolve('rpc');
          return;
        }
      }
      rpcTimeoutId = window.setTimeout(() => {
        rpcTimeoutId = null;
        if (!cancelled) {
          resolve('timeout');
        }
      }, 4500);
      rpcHandler = (loadedDate: CalendarDate | null): void => {
        if (cancelled) return;
        if (loadedDate && !isSameCalendarDate(loadedDate, targetDate)) {
          if (rpcHandler) {
            this.dayInfoWaiters.push(rpcHandler);
          }
          return;
        }
        if (rpcTimeoutId !== null) {
          window.clearTimeout(rpcTimeoutId);
          rpcTimeoutId = null;
        }
        rpcHandler = null;
        resolve('rpc');
      };
      this.dayInfoWaiters.push(rpcHandler);
    });

    const domPollPromise = (async (): Promise<'dom-cached' | 'dom-timeout'> => {
      const deadline = Date.now() + 4200;
      let dateMatchedAt: number | null = null;
      while (Date.now() < deadline && !this.disposed && !cancelled) {
        const pageDate = this.getCurrentPageDate();
        const dateMatchesTarget = Boolean(pageDate && isSameCalendarDate(pageDate, targetDate));
        if (dateMatchesTarget && dateMatchedAt === null) {
          dateMatchedAt = Date.now();
        }
        const currentFoodRowCount = this.countDiaryEntryRows();
        const currentFoodSignature = this.captureDiaryDomSignature();

        if (
          shouldFinishDomPollEarly({
            dateMatchesTarget,
            msSinceDateMatched: dateMatchedAt === null ? 0 : Date.now() - dateMatchedAt,
            currentFoodRowCount,
            currentFoodSignature,
            beforeFoodSignature,
            rpcInFlight: this.isDayInfoRpcInFlightFor(targetDate, startedAt),
            cachedEmptyWaitMs: 1500,
          })
        ) {
          return 'dom-cached';
        }
        await delay(60);
      }
      return 'dom-timeout';
    })();

    let winner: 'rpc' | 'timeout' | 'dom-cached' | 'dom-timeout';
    try {
      winner = await Promise.race([rpcPromise, domPollPromise]);
    } finally {
      cleanupRace();
    }

    if (!this.disposed) {
      if (winner === 'rpc') {
        await this.waitForGwtDiarySettle(beforeFoodSignature, 180, 950);
      } else if (winner === 'dom-cached') {
        await this.waitForGwtDiarySettle(beforeFoodSignature, 140, 450);
      }
    }
  }
}
