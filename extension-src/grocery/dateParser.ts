// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure date normalization, relative day resolution ("Today" -> "12 Jan 2026"),
 * missing-year inference, and Proper Case formatting shared by Waitrose and Ocado.
 */

const MONTH_INDEX_MAP: Record<string, number> = {
  january: 0, jan: 0,
  february: 1, feb: 1,
  march: 2, mar: 2,
  april: 3, apr: 3,
  may: 4,
  june: 5, jun: 5,
  july: 6, jul: 6,
  august: 7, aug: 7,
  september: 8, sep: 8, sept: 8,
  october: 9, oct: 9,
  november: 10, nov: 10,
  december: 11, dec: 11,
};

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export const DATE_DETECTOR_REGEX =
  /\b(today|tomorrow|yesterday)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,}|\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b/i;

/**
 * Converts block-capital words (e.g. "FRIDAY 30 OCTOBER") into readable Proper Case
 * while keeping time suffixes ("am"/"pm") lowercase.
 */
export function toProperCase(str: string): string {
  if (!str) return '';
  return str
    .replace(/\b([A-Z])([A-Z]+)\b/g, (_m, first: string, rest: string) => first + rest.toLowerCase())
    .replace(/(\d+)(AM|PM)/gi, (_m, digits: string, ap: string) => `${digits}${ap.toLowerCase()}`);
}

/** Formats a Date object into "12 Jan 2026". */
export function formatDateDisplay(dateObj: Date = new Date()): string {
  return `${dateObj.getDate()} ${SHORT_MONTHS[dateObj.getMonth()]} ${dateObj.getFullYear()}`;
}

/** Formats a Date object into a sortable "YYYYMMDD" filename prefix. */
export function formatDateYYYYMMDD(dateObj: Date = new Date()): string {
  const year = String(dateObj.getFullYear());
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

/** Strips day ordinals ("13th" -> "13") and converts DD/MM/YYYY or YYYY-MM-DD into "DD Mon YYYY". */
export function normalizeDateText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, '$1')
    .replace(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g, (match, dd: string, mm: string, yyyy: string) => {
      const mIdx = parseInt(mm, 10) - 1;
      return mIdx >= 0 && mIdx <= 11 ? `${parseInt(dd, 10)} ${SHORT_MONTHS[mIdx]} ${yyyy}` : match;
    })
    .replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (match, yyyy: string, mm: string, dd: string) => {
      const mIdx = parseInt(mm, 10) - 1;
      return mIdx >= 0 && mIdx <= 11 ? `${parseInt(dd, 10)} ${SHORT_MONTHS[mIdx]} ${yyyy}` : match;
    });
}

/**
 * Replaces relative day labels ("Today", "Tomorrow", "Yesterday") with concrete
 * calendar dates so archived HTML receipts stay accurate when viewed in the future.
 */
export function resolveRelativeDateTerms(text: string, referenceDate: Date = new Date()): string {
  if (!text) return '';
  const normalized = normalizeDateText(text);
  if (!/\b(today|tomorrow|yesterday)\b/i.test(normalized)) {
    return normalized;
  }

  const hasExplicitDate =
    /\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(
      normalized
    );

  if (hasExplicitDate) {
    return normalized.replace(/\b(today|tomorrow|yesterday)\b[\s,:-]*/gi, '').trim();
  }

  return normalized
    .replace(/\b(today|tomorrow|yesterday)\b[\s,:]*/gi, (_match, keyword: string) => {
      const target = new Date(referenceDate.getTime());
      const lower = keyword.toLowerCase();
      if (lower === 'tomorrow') target.setDate(target.getDate() + 1);
      else if (lower === 'yesterday') target.setDate(target.getDate() - 1);
      return `${formatDateDisplay(target)} `;
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Picks the year (previous, current, or next) whose date is closest to `referenceDate`. */
export function inferYearForMonthAndDay(
  day: number,
  monthIndex: number,
  referenceDate: Date = new Date()
): number {
  const curYear = referenceDate.getFullYear();
  const candidates = [curYear, curYear - 1, curYear + 1];
  let bestYear = curYear;
  let smallestDiff = Number.POSITIVE_INFINITY;

  for (const year of candidates) {
    const diff = Math.abs(referenceDate.getTime() - new Date(year, monthIndex, day).getTime());
    if (diff < smallestDiff) {
      smallestDiff = diff;
      bestYear = year;
    }
  }
  return bestYear;
}

/**
 * Standardizes delivery titles into Proper Case with a full 4-digit year,
 * e.g. "Delivery for Friday 30 October 2026 10:00am - 11:00am".
 */
export function formatDeliveryTitleWithYear(
  rawSource: string,
  referenceDate: Date = new Date()
): string {
  const source = rawSource || formatDateDisplay(referenceDate);
  let clean = source
    .replace(/^order reserved for/i, '')
    .replace(/^delivery reserved for/i, '')
    .replace(/^order for/i, '')
    .replace(/^delivery for/i, '')
    .trim();

  clean = toProperCase(resolveRelativeDateTerms(clean, referenceDate));

  const match = clean.match(/^(?:([A-Za-z]+),?\s+)?(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?(.*)/);
  if (match) {
    const dayOfWeek = match[1] ? toProperCase(match[1]) : '';
    const dayNum = match[2];
    const monthName = toProperCase(match[3]);
    let year = match[4];
    const timeSlot = match[5] ? toProperCase(match[5].trim()) : '';

    if (!year) {
      const monthIndex = MONTH_INDEX_MAP[monthName.toLowerCase()] ?? referenceDate.getMonth();
      year = String(inferYearForMonthAndDay(parseInt(dayNum, 10), monthIndex, referenceDate));
    }

    const datePart = [dayOfWeek, dayNum, monthName, year].filter(Boolean).join(' ');
    return `Delivery for ${timeSlot ? `${datePart} ${timeSlot}` : datePart}`;
  }

  if (!clean.toLowerCase().startsWith('delivery for')) {
    clean = `Delivery for ${clean}`;
  }
  return toProperCase(clean);
}

/** Extracts a sortable YYYYMMDD filename prefix, falling back to today's date if unparseable. */
export function extractDateStr(rawDateText: string, referenceDate: Date = new Date()): string {
  if (!rawDateText) return formatDateYYYYMMDD(referenceDate);
  const resolved = resolveRelativeDateTerms(rawDateText, referenceDate);
  const match = resolved.match(/(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/i);
  if (match) {
    const monthIndex = MONTH_INDEX_MAP[match[2].toLowerCase()];
    if (monthIndex !== undefined) {
      const day = parseInt(match[1], 10);
      const dayStr = String(day).padStart(2, '0');
      const monthStr = String(monthIndex + 1).padStart(2, '0');
      const year = match[3] || String(inferYearForMonthAndDay(day, monthIndex, referenceDate));
      return `${year}${monthStr}${dayStr}`;
    }
  }
  return formatDateYYYYMMDD(referenceDate);
}
