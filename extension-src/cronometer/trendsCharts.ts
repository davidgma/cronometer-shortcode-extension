// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure rolling-average math, biometric time-series aggregation, and
 * responsive inline SVG chart renderers (Calories & Macros, Nutrient Drill-down,
 * and Biometrics) for the Workbench Trends View.
 * Docs:
 * - MDN SVG Tutorial: https://developer.mozilla.org/en-US/docs/Web/SVG/Tutorial
 * - MDN CSS Custom Properties: https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate, toIsoDateKey } from './calendarPanel.ts';
import {
  formatNutrientPercent,
  formatNutrientQuantity,
  ParsedDayInfoResponse,
} from './nutrientEngine.ts';
import {
  BiometricCatalogData,
  normalizeBiometricUnitLabel,
} from './rpc/biometricRpc.ts';
import {
  RangeNutrientDrilldownResult,
  RangeTrendsComputation,
} from './trendsEngine.ts';

export type CaloriesChartMode = 'macros' | 'net';

export interface BiometricDayPoint {
  isoDate: string;
  date: CalendarDate;
  /** Daily mean value when logged on this date, or null if no readings on this date. */
  value: number | null;
  readingCount: number;
}

export interface BiometricTrendSeries {
  /** Stable composite key (`metricId:unitId`). */
  key: string;
  metricId: number;
  unitId: number;
  name: string;
  unit: string;
  label: string;
  loggedDays: number;
  totalReadings: number;
  min: number;
  max: number;
  avg: number;
  firstValue: number;
  latestValue: number;
  delta: number;
  points: BiometricDayPoint[];
}

const MONTH_SHORT = [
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

function formatShortAxisDate(date: CalendarDate): string {
  const m = MONTH_SHORT[date.month - 1] ?? String(date.month);
  return `${date.day} ${m}`;
}

const AXIS_INT_FMT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const METRIC_TWO_DEC_FMT = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function formatAxisNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1000) {
    return AXIS_INT_FMT.format(Math.round(value));
  }
  if (abs >= 100) {
    return String(Math.round(value));
  }
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function formatMetricValue(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return METRIC_TWO_DEC_FMT.format(rounded);
}

/**
 * Computes a nice upper axis bound (1, 2, 2.5, 5 x 10^n) so horizontal gridlines
 * land on clean human-readable numbers.
 */
export function computeNiceAxisMax(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) return 10;
  const padded = rawMax * 1.08;
  const exp = Math.floor(Math.log10(padded));
  const base = Math.pow(10, exp);
  const fraction = padded / base;
  let nice = 10;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 1.5) nice = 1.5;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 2.5) nice = 2.5;
  else if (fraction <= 3) nice = 3;
  else if (fraction <= 4) nice = 4;
  else if (fraction <= 5) nice = 5;
  else if (fraction <= 6) nice = 6;
  else if (fraction <= 8) nice = 8;
  return nice * base;
}

/**
 * Computes a trailing rolling mean over `windowSize` entries, ignoring `null` or
 * non-finite values so unlogged days never distort the trend curve.
 */
export function computeRollingAverage(
  values: ReadonlyArray<number | null>,
  windowSize = 7
): Array<number | null> {
  const safeWindow = Math.max(1, Math.floor(windowSize));
  const out: Array<number | null> = [];
  for (let i = 0; i < values.length; i += 1) {
    const startIdx = Math.max(0, i - safeWindow + 1);
    let sum = 0;
    let count = 0;
    for (let j = startIdx; j <= i; j += 1) {
      const v = values[j];
      if (typeof v === 'number' && Number.isFinite(v)) {
        sum += v;
        count += 1;
      }
    }
    out.push(count > 0 ? sum / count : null);
  }
  return out;
}

/**
 * Extracts per-metric biometric time series across all days in `dates`, averaging
 * multiple readings of the same metric+unit within a single day and sorting the
 * most frequently logged biometrics first.
 */
export function extractBiometricTrendSeries(params: {
  dates: readonly CalendarDate[];
  entriesByIso: ReadonlyMap<string, ParsedDayInfoResponse>;
  biometricCatalog?: BiometricCatalogData | null;
}): BiometricTrendSeries[] {
  const { dates, entriesByIso, biometricCatalog } = params;
  if (dates.length === 0) return [];

  interface MetricBucket {
    key: string;
    metricId: number;
    unitId: number;
    byIso: Map<string, { sum: number; count: number }>;
    totalReadings: number;
  }

  const buckets = new Map<string, MetricBucket>();

  for (const date of dates) {
    const iso = toIsoDateKey(date);
    const parsed = entriesByIso.get(iso);
    if (!parsed || parsed.biometrics.length === 0) continue;

    for (const bio of parsed.biometrics) {
      if (!Number.isFinite(bio.amount)) continue;
      const key = `${bio.metricId}:${bio.unitId}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          key,
          metricId: bio.metricId,
          unitId: bio.unitId,
          byIso: new Map(),
          totalReadings: 0,
        };
        buckets.set(key, bucket);
      }
      const existingDay = bucket.byIso.get(iso) ?? { sum: 0, count: 0 };
      existingDay.sum += bio.amount;
      existingDay.count += 1;
      bucket.byIso.set(iso, existingDay);
      bucket.totalReadings += 1;
    }
  }

  const catalogById = biometricCatalog?.metricsById ?? null;
  const seriesList: BiometricTrendSeries[] = [];

  for (const bucket of buckets.values()) {
    const catalogMetric = catalogById ? catalogById[bucket.metricId] : undefined;
    const name = catalogMetric?.name?.trim() || `Biometric #${bucket.metricId}`;
    const unitObj = catalogMetric?.units.find((u) => u.unitId === bucket.unitId);
    const unit = normalizeBiometricUnitLabel(unitObj?.name ?? '');
    const label = unit ? `${name} (${unit})` : name;

    const points: BiometricDayPoint[] = [];
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let sum = 0;
    let loggedDays = 0;
    let firstValue = 0;
    let latestValue = 0;

    for (const date of dates) {
      const iso = toIsoDateKey(date);
      const dayRec = bucket.byIso.get(iso);
      if (dayRec && dayRec.count > 0) {
        const value = dayRec.sum / dayRec.count;
        if (loggedDays === 0) firstValue = value;
        latestValue = value;
        if (value < min) min = value;
        if (value > max) max = value;
        sum += value;
        loggedDays += 1;
        points.push({ isoDate: iso, date, value, readingCount: dayRec.count });
      } else {
        points.push({ isoDate: iso, date, value: null, readingCount: 0 });
      }
    }

    if (loggedDays === 0) continue;

    seriesList.push({
      key: bucket.key,
      metricId: bucket.metricId,
      unitId: bucket.unitId,
      name,
      unit,
      label,
      loggedDays,
      totalReadings: bucket.totalReadings,
      min,
      max,
      avg: sum / loggedDays,
      firstValue,
      latestValue,
      delta: latestValue - firstValue,
      points,
    });
  }

  seriesList.sort((a, b) => {
    if (b.loggedDays !== a.loggedDays) return b.loggedDays - a.loggedDays;
    if (b.totalReadings !== a.totalReadings) return b.totalReadings - a.totalReadings;
    return a.name.localeCompare(b.name);
  });

  return seriesList;
}

function chooseXLabelIndices(count: number, maxLabels = 8): Set<number> {
  const indices = new Set<number>();
  if (count <= 0) return indices;
  if (count <= maxLabels) {
    for (let i = 0; i < count; i += 1) indices.add(i);
    return indices;
  }
  const step = Math.ceil((count - 1) / (maxLabels - 1));
  for (let i = 0; i < count; i += step) {
    indices.add(i);
  }
  indices.add(count - 1);
  return indices;
}

function buildPolylineSegments(
  coords: ReadonlyArray<{ x: number; y: number } | null>
): string[] {
  const segments: string[] = [];
  let current: string[] = [];
  for (const pt of coords) {
    if (pt) {
      current.push(`${pt.x.toFixed(1)},${pt.y.toFixed(1)}`);
    } else if (current.length > 0) {
      segments.push(current.join(' '));
      current = [];
    }
  }
  if (current.length > 0) {
    segments.push(current.join(' '));
  }
  return segments;
}

/**
 * Renders the daily Calories & Macros (stacked macro kcal bars) or Intake vs.
 * Burned & Net kcal interactive SVG chart with optional target and 7-day rolling
 * average lines. Clicking any day bar opens that date in Day View.
 */
export function buildCaloriesMacrosChartSvg(
  comp: RangeTrendsComputation,
  options: { mode: CaloriesChartMode; showRollingAvg: boolean }
): string {
  const days = comp.days;
  if (days.length === 0) {
    return '<div class="sc-tr-empty-state">No days in range to chart.</div>';
  }

  const width = 820;
  const height = 228;
  const padLeft = 52;
  const padRight = 18;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  let rawMax = comp.calorieTargetKcal ?? 0;
  for (const d of days) {
    rawMax = Math.max(rawMax, d.intakeCalories, d.exerciseCalories, d.netCalories);
  }
  const yMax = computeNiceAxisMax(Math.max(rawMax, 100));
  const yScale = (val: number): number => {
    const clamped = Math.max(0, Math.min(yMax, val));
    return padTop + plotH - (clamped / yMax) * plotH;
  };

  const slotW = plotW / days.length;
  const barGap = days.length > 45 ? 1 : days.length > 20 ? 2 : 4;
  const barW = Math.max(2.5, Math.min(34, slotW - barGap));
  const labelIndices = chooseXLabelIndices(days.length, 8);

  const parts: string[] = [];
  parts.push(
    `<svg class="sc-tr-svg-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily calories and macros chart">`
  );

  // Horizontal gridlines & Y-axis labels
  const gridSteps = 4;
  for (let i = 0; i <= gridSteps; i += 1) {
    const val = (yMax / gridSteps) * i;
    const y = yScale(val);
    parts.push(
      `<line class="sc-tr-chart-grid" x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" />`
    );
    parts.push(
      `<text class="sc-tr-chart-axis-text" x="${padLeft - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${escapeHtml(formatAxisNumber(val))}</text>`
    );
  }

  // Bars per day
  for (let i = 0; i < days.length; i += 1) {
    const day = days[i];
    const centerX = padLeft + (i + 0.5) * slotW;
    const x = centerX - barW / 2;
    const dateLabel = formatShortAxisDate(day.date);

    if (options.mode === 'macros') {
      const tooltip = day.isLogged
        ? `${dateLabel}: ${Math.round(day.intakeCalories)} kcal · Fat ${day.fatPct}% (${formatMetricValue(day.fatGrams)}g) · Net Carbs ${day.carbsPct}% (${formatMetricValue(day.netCarbsGrams)}g) · Protein ${day.proteinPct}% (${formatMetricValue(day.proteinGrams)}g) · Click to open Day View`
        : `${dateLabel}: No foods logged · Click to open Day View`;

      parts.push(
        `<g class="sc-tr-chart-day" tabindex="0" role="button" aria-label="${escapeHtml(tooltip)}" data-tr-open-day="${escapeHtml(day.isoDate)}"><title>${escapeHtml(tooltip)}</title>`
      );

      if (day.intakeCalories > 0) {
        const fatKcal = Math.max(0, day.fatGrams) * 9;
        const carbsKcal = Math.max(0, day.netCarbsGrams) * 4;
        const proteinKcal = Math.max(0, day.proteinGrams) * 4;
        const macroSum = fatKcal + carbsKcal + proteinKcal;
        const totalH = Math.max(1.5, (Math.min(day.intakeCalories, yMax) / yMax) * plotH);

        if (macroSum > 0.01) {
          const fatH = (fatKcal / macroSum) * totalH;
          const carbsH = (carbsKcal / macroSum) * totalH;
          const proteinH = Math.max(0, totalH - fatH - carbsH);
          const baseY = padTop + plotH;

          const fatY = baseY - fatH;
          const carbsY = fatY - carbsH;
          const proteinY = carbsY - proteinH;

          if (fatH > 0.2) {
            parts.push(
              `<rect class="sc-tr-bar-fat" x="${x.toFixed(1)}" y="${fatY.toFixed(1)}" width="${barW.toFixed(1)}" height="${fatH.toFixed(1)}" rx="1" />`
            );
          }
          if (carbsH > 0.2) {
            parts.push(
              `<rect class="sc-tr-bar-carbs" x="${x.toFixed(1)}" y="${carbsY.toFixed(1)}" width="${barW.toFixed(1)}" height="${carbsH.toFixed(1)}" rx="1" />`
            );
          }
          if (proteinH > 0.2) {
            parts.push(
              `<rect class="sc-tr-bar-protein" x="${x.toFixed(1)}" y="${proteinY.toFixed(1)}" width="${barW.toFixed(1)}" height="${proteinH.toFixed(1)}" rx="1" />`
            );
          }
        } else {
          const y = yScale(day.intakeCalories);
          parts.push(
            `<rect class="sc-tr-bar-intake" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${totalH.toFixed(1)}" rx="1.5" />`
          );
        }
      } else {
        parts.push(
          `<rect class="sc-tr-bar-empty" x="${x.toFixed(1)}" y="${(padTop + plotH - 3).toFixed(1)}" width="${barW.toFixed(1)}" height="3" rx="1" />`
        );
      }

      // Full-column transparent click target so narrow/empty days are effortless to click
      parts.push(
        `<rect class="sc-tr-chart-hit" x="${(padLeft + i * slotW).toFixed(1)}" y="${padTop}" width="${slotW.toFixed(1)}" height="${plotH}" />`
      );
      parts.push('</g>');
    } else {
      const tooltip = day.isLogged || day.exerciseCalories > 0
        ? `${dateLabel}: Intake ${Math.round(day.intakeCalories)} kcal · Burned ${Math.round(day.exerciseCalories)} kcal · Net ${Math.round(day.netCalories)} kcal · Click to open Day View`
        : `${dateLabel}: No entries logged · Click to open Day View`;

      parts.push(
        `<g class="sc-tr-chart-day" tabindex="0" role="button" aria-label="${escapeHtml(tooltip)}" data-tr-open-day="${escapeHtml(day.isoDate)}"><title>${escapeHtml(tooltip)}</title>`
      );

      if (day.intakeCalories > 0) {
        const yIntake = yScale(day.intakeCalories);
        const hIntake = Math.max(1.5, padTop + plotH - yIntake);
        const intakeW = day.exerciseCalories > 0 ? Math.max(2, barW * 0.68) : barW;
        parts.push(
          `<rect class="sc-tr-bar-intake" x="${x.toFixed(1)}" y="${yIntake.toFixed(1)}" width="${intakeW.toFixed(1)}" height="${hIntake.toFixed(1)}" rx="1.5" />`
        );
      } else {
        parts.push(
          `<rect class="sc-tr-bar-empty" x="${x.toFixed(1)}" y="${(padTop + plotH - 3).toFixed(1)}" width="${barW.toFixed(1)}" height="3" rx="1" />`
        );
      }

      if (day.exerciseCalories > 0) {
        const yBurn = yScale(day.exerciseCalories);
        const hBurn = Math.max(1.5, padTop + plotH - yBurn);
        const burnW = Math.max(2, barW * 0.34);
        const burnX = x + barW - burnW;
        parts.push(
          `<rect class="sc-tr-bar-burned" x="${burnX.toFixed(1)}" y="${yBurn.toFixed(1)}" width="${burnW.toFixed(1)}" height="${hBurn.toFixed(1)}" rx="1.5" />`
        );
      }

      parts.push(
        `<rect class="sc-tr-chart-hit" x="${(padLeft + i * slotW).toFixed(1)}" y="${padTop}" width="${slotW.toFixed(1)}" height="${plotH}" />`
      );
      parts.push('</g>');
    }

    if (labelIndices.has(i)) {
      parts.push(
        `<text class="sc-tr-chart-axis-text" x="${centerX.toFixed(1)}" y="${height - 10}" text-anchor="middle">${escapeHtml(dateLabel)}</text>`
      );
    }
  }

  // Net kcal line overlay in 'net' mode
  if (options.mode === 'net') {
    const netCoords = days.map((day, idx) =>
      day.isLogged || day.exerciseCalories > 0
        ? { x: padLeft + (idx + 0.5) * slotW, y: yScale(day.netCalories) }
        : null
    );
    for (const seg of buildPolylineSegments(netCoords)) {
      parts.push(`<polyline class="sc-tr-line-net" points="${seg}" />`);
    }
    if (days.length <= 45) {
      for (const pt of netCoords) {
        if (pt) {
          parts.push(
            `<circle class="sc-tr-dot-net" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="2.6" />`
          );
        }
      }
    }
  }

  // Calorie target reference line
  if (comp.calorieTargetKcal !== null && comp.calorieTargetKcal > 0) {
    const ty = yScale(comp.calorieTargetKcal);
    parts.push(
      `<line class="sc-tr-line-target" x1="${padLeft}" y1="${ty.toFixed(1)}" x2="${width - padRight}" y2="${ty.toFixed(1)}" />`
    );
    parts.push(
      `<text class="sc-tr-chart-ref-label is-target" x="${width - padRight - 4}" y="${Math.max(padTop + 10, ty - 4).toFixed(1)}" text-anchor="end">Target ${escapeHtml(formatAxisNumber(comp.calorieTargetKcal))} kcal</text>`
    );
  }

  // 7-day rolling average line
  if (options.showRollingAvg) {
    const seriesValues = days.map((d) => {
      const value = options.mode === 'net' ? d.netCalories : d.intakeCalories;
      if (!comp.includeEmptyDays && !d.isLogged) return null;
      return value;
    });
    const rolling = computeRollingAverage(seriesValues, 7);
    const rollingCoords = rolling.map((v, idx) =>
      v !== null ? { x: padLeft + (idx + 0.5) * slotW, y: yScale(v) } : null
    );
    for (const seg of buildPolylineSegments(rollingCoords)) {
      parts.push(`<polyline class="sc-tr-line-rolling" points="${seg}" />`);
    }
  }

  parts.push('</svg>');
  return parts.join('');
}

/**
 * Renders an inline SVG daily trend chart for a selected nutrient inside the
 * Trends drill-down drawer, showing daily bars against RDA target and Max lines.
 */
export function buildNutrientDrilldownChartSvg(
  drilldown: RangeNutrientDrilldownResult,
  showRollingAvg = true
): string {
  const pts = drilldown.dailyPoints;
  if (pts.length === 0) return '';

  const n = drilldown.nutrient;
  const width = 820;
  const height = 180;
  const padLeft = 52;
  const padRight = 18;
  const padTop = 16;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  let rawMax = Math.max(n.rda ?? 0, n.max ?? 0);
  for (const pt of pts) {
    if (pt.amount > rawMax) rawMax = pt.amount;
  }
  const yMax = computeNiceAxisMax(Math.max(rawMax, 1));
  const yScale = (val: number): number => {
    const clamped = Math.max(0, Math.min(yMax, val));
    return padTop + plotH - (clamped / yMax) * plotH;
  };

  const slotW = plotW / pts.length;
  const barGap = pts.length > 45 ? 1 : pts.length > 20 ? 2 : 4;
  const barW = Math.max(2.5, Math.min(30, slotW - barGap));
  const labelIndices = chooseXLabelIndices(pts.length, 8);

  const parts: string[] = [];
  parts.push(
    `<svg class="sc-tr-svg-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(n.name)} daily trend chart">`
  );

  for (let i = 0; i <= 3; i += 1) {
    const val = (yMax / 3) * i;
    const y = yScale(val);
    parts.push(
      `<line class="sc-tr-chart-grid" x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" />`
    );
    parts.push(
      `<text class="sc-tr-chart-axis-text" x="${padLeft - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${escapeHtml(formatAxisNumber(val))}</text>`
    );
  }

  for (let i = 0; i < pts.length; i += 1) {
    const pt = pts[i];
    const centerX = padLeft + (i + 0.5) * slotW;
    const x = centerX - barW / 2;
    const dateLabel = formatShortAxisDate(pt.date);
    const pctStr = pt.percentRda !== null ? ` (${formatNutrientPercent(pt.percentRda)} target)` : '';
    const tooltip = pt.isLogged
      ? `${dateLabel}: ${formatNutrientQuantity(pt.amount)} ${n.unit}${pctStr} · Click to open Day View`
      : `${dateLabel}: No foods logged · Click to open Day View`;

    const barClass =
      !pt.isLogged
        ? 'sc-tr-bar-empty'
        : pt.status === 'overMax'
          ? 'sc-tr-bar-fat'
          : pt.status === 'met'
            ? 'sc-tr-bar-protein'
            : 'sc-tr-bar-carbs';

    parts.push(
      `<g class="sc-tr-chart-day" tabindex="0" role="button" aria-label="${escapeHtml(tooltip)}" data-tr-open-day="${escapeHtml(pt.isoDate)}"><title>${escapeHtml(tooltip)}</title>`
    );
    if (pt.amount > 0) {
      const y = yScale(pt.amount);
      const h = Math.max(1.5, padTop + plotH - y);
      parts.push(
        `<rect class="${barClass}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" />`
      );
    } else {
      parts.push(
        `<rect class="sc-tr-bar-empty" x="${x.toFixed(1)}" y="${(padTop + plotH - 3).toFixed(1)}" width="${barW.toFixed(1)}" height="3" rx="1" />`
      );
    }
    parts.push(
      `<rect class="sc-tr-chart-hit" x="${(padLeft + i * slotW).toFixed(1)}" y="${padTop}" width="${slotW.toFixed(1)}" height="${plotH}" />`
    );
    parts.push('</g>');

    if (labelIndices.has(i)) {
      parts.push(
        `<text class="sc-tr-chart-axis-text" x="${centerX.toFixed(1)}" y="${height - 8}" text-anchor="middle">${escapeHtml(dateLabel)}</text>`
      );
    }
  }

  // RDA reference line
  if (n.rda !== null && n.rda > 0) {
    const ry = yScale(n.rda);
    parts.push(
      `<line class="sc-tr-line-target" x1="${padLeft}" y1="${ry.toFixed(1)}" x2="${width - padRight}" y2="${ry.toFixed(1)}" />`
    );
    parts.push(
      `<text class="sc-tr-chart-ref-label is-target" x="${width - padRight - 4}" y="${Math.max(padTop + 10, ry - 4).toFixed(1)}" text-anchor="end">Target ${escapeHtml(formatNutrientQuantity(n.rda))} ${escapeHtml(n.unit)}</text>`
    );
  }

  // Max threshold reference line
  if (n.max !== null && n.max > 0) {
    const my = yScale(n.max);
    parts.push(
      `<line class="sc-tr-line-max" x1="${padLeft}" y1="${my.toFixed(1)}" x2="${width - padRight}" y2="${my.toFixed(1)}" />`
    );
    parts.push(
      `<text class="sc-tr-chart-ref-label is-max" x="${padLeft + 4}" y="${Math.max(padTop + 10, my - 4).toFixed(1)}" text-anchor="start">Max ${escapeHtml(formatNutrientQuantity(n.max))} ${escapeHtml(n.unit)}</text>`
    );
  }

  // 7-day rolling average
  if (showRollingAvg) {
    const rolling = computeRollingAverage(
      pts.map((pt) => (pt.isLogged ? pt.amount : null)),
      7
    );
    const coords = rolling.map((v, idx) =>
      v !== null ? { x: padLeft + (idx + 0.5) * slotW, y: yScale(v) } : null
    );
    for (const seg of buildPolylineSegments(coords)) {
      parts.push(`<polyline class="sc-tr-line-rolling" points="${seg}" />`);
    }
  }

  parts.push('</svg>');
  return parts.join('');
}

/**
 * Renders a tightly-scaled line + point SVG trend chart for a biometric metric
 * across the selected date range (connecting across unlogged days smoothly).
 */
export function buildBiometricTrendChartSvg(
  series: BiometricTrendSeries,
  showRollingAvg = true
): string {
  const pts = series.points;
  if (pts.length === 0 || series.loggedDays === 0) return '';

  const width = 820;
  const height = 192;
  const padLeft = 56;
  const padRight = 18;
  const padTop = 16;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const span = series.max - series.min;
  const margin = span > 1e-6 ? span * 0.14 : Math.max(1, Math.abs(series.max) * 0.05);
  const yMin = series.min >= 0 ? Math.max(0, series.min - margin) : series.min - margin;
  const yMax = series.max + margin;
  const yRange = Math.max(1e-6, yMax - yMin);

  const yScale = (val: number): number => padTop + plotH - ((val - yMin) / yRange) * plotH;
  const slotW = plotW / pts.length;
  const labelIndices = chooseXLabelIndices(pts.length, 8);

  const parts: string[] = [];
  parts.push(
    `<svg class="sc-tr-svg-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(series.label)} trend chart">`
  );

  // Horizontal gridlines
  for (let i = 0; i <= 3; i += 1) {
    const val = yMin + (yRange / 3) * i;
    const y = yScale(val);
    parts.push(
      `<line class="sc-tr-chart-grid" x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" />`
    );
    parts.push(
      `<text class="sc-tr-chart-axis-text" x="${padLeft - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${escapeHtml(formatMetricValue(val))}</text>`
    );
  }

  // Connect logged readings directly so intermittent weigh-ins show a clear trajectory
  const loggedCoords: Array<{ x: number; y: number; pt: BiometricDayPoint }> = [];
  for (let i = 0; i < pts.length; i += 1) {
    const pt = pts[i];
    const cx = padLeft + (i + 0.5) * slotW;
    if (pt.value !== null) {
      loggedCoords.push({ x: cx, y: yScale(pt.value), pt });
    }
    if (labelIndices.has(i)) {
      parts.push(
        `<text class="sc-tr-chart-axis-text" x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle">${escapeHtml(formatShortAxisDate(pt.date))}</text>`
      );
    }
  }

  if (loggedCoords.length >= 2) {
    const linePoints = loggedCoords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const baseY = (padTop + plotH).toFixed(1);
    const areaPoints =
      `${loggedCoords[0].x.toFixed(1)},${baseY} ${linePoints} ` +
      `${loggedCoords[loggedCoords.length - 1].x.toFixed(1)},${baseY}`;
    parts.push(`<polygon class="sc-tr-bio-area" points="${areaPoints}" />`);
    parts.push(`<polyline class="sc-tr-bio-line" points="${linePoints}" />`);
  }

  // 7-day rolling average
  if (showRollingAvg && loggedCoords.length >= 2) {
    const rolling = computeRollingAverage(
      pts.map((pt) => pt.value),
      7
    );
    const rollingLogged = rolling
      .map((v, idx) =>
        v !== null && pts[idx].value !== null
          ? `${(padLeft + (idx + 0.5) * slotW).toFixed(1)},${yScale(v).toFixed(1)}`
          : null
      )
      .filter((s): s is string => s !== null);
    if (rollingLogged.length >= 2) {
      parts.push(`<polyline class="sc-tr-line-target" points="${rollingLogged.join(' ')}" />`);
    }
  }

  // Interactive clickable points for each logged reading
  for (const c of loggedCoords) {
    const dateLabel = formatShortAxisDate(c.pt.date);
    const readingNote = c.pt.readingCount > 1 ? ` (avg of ${c.pt.readingCount} readings)` : '';
    const unitSuffix = series.unit ? ` ${series.unit}` : '';
    const tooltip = `${dateLabel}: ${formatMetricValue(c.pt.value!)}${unitSuffix}${readingNote} · Click to open Day View`;
    parts.push(
      `<g class="sc-tr-chart-day" tabindex="0" role="button" aria-label="${escapeHtml(tooltip)}" data-tr-open-day="${escapeHtml(c.pt.isoDate)}"><title>${escapeHtml(tooltip)}</title>` +
        `<circle class="sc-tr-bio-dot" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.8" />` +
        `<circle class="sc-tr-chart-hit" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="10" />` +
        `</g>`
    );
  }

  parts.push('</svg>');
  return parts.join('');
}

/** Companion CSS rules for inline SVG Trends charts and range/export controls. */
export function buildTrendsChartsCss(): string {
  return `
    .sc-tr-custom-range {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      padding: 2px 6px;
      border: 1px solid var(--tr-border-strong);
      border-radius: 6px;
      background-color: var(--tr-panel);
    }

    .sc-tr-date-input {
      border: 1px solid var(--tr-border);
      border-radius: 4px;
      background-color: var(--tr-surface);
      color: var(--tr-text);
      font-family: inherit;
      font-size: 11.5px;
      padding: 2px 5px;
      font-variant-numeric: tabular-nums;
    }

    .sc-tr-date-sep {
      font-size: 11.5px;
      color: var(--tr-muted);
    }

    .sc-tr-chart-card {
      background-color: var(--tr-surface);
      border: 1px solid var(--tr-border);
      border-radius: 10px;
      padding: 12px 14px 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-tr-chart-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .sc-tr-chart-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-tr-select {
      border: 1px solid var(--tr-border-strong);
      border-radius: 6px;
      background-color: var(--tr-panel);
      color: var(--tr-text);
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      padding: 4px 8px;
      cursor: pointer;
    }

    .sc-tr-seg-group {
      display: inline-flex;
      border: 1px solid var(--tr-border-strong);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--tr-panel);
    }

    .sc-tr-seg-btn {
      border: none;
      border-right: 1px solid var(--tr-border);
      background: transparent;
      color: var(--tr-muted);
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 600;
      padding: 4px 9px;
      cursor: pointer;
    }

    .sc-tr-seg-btn:last-child {
      border-right: none;
    }

    .sc-tr-seg-btn.is-active {
      background-color: var(--tr-blue);
      color: #ffffff;
    }

    .sc-tr-legend {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      font-size: 11.5px;
      color: var(--tr-muted);
    }

    .sc-tr-legend-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .sc-tr-legend-swatch {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      display: inline-block;
    }

    .sc-tr-legend-line {
      width: 14px;
      height: 0;
      border-top: 2px dashed var(--tr-text);
      display: inline-block;
    }

    .sc-tr-legend-line.is-target {
      border-top-color: var(--tr-green);
    }

    .sc-tr-legend-line.is-max {
      border-top-color: var(--tr-red);
    }

    .sc-tr-legend-line.is-net {
      border-top-style: solid;
      border-top-color: var(--tr-red);
    }

    .sc-tr-svg-wrap {
      width: 100%;
      overflow-x: auto;
    }

    .sc-tr-svg-chart {
      width: 100%;
      height: auto;
      display: block;
    }

    .sc-tr-chart-grid {
      stroke: var(--tr-border);
      stroke-width: 1;
    }

    .sc-tr-chart-axis-text {
      fill: var(--tr-muted);
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
    }

    .sc-tr-chart-ref-label {
      font-size: 10px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    .sc-tr-chart-ref-label.is-target {
      fill: var(--tr-green);
    }

    .sc-tr-chart-ref-label.is-max {
      fill: var(--tr-red);
    }

    .sc-tr-chart-day {
      cursor: pointer;
    }

    .sc-tr-date-input:focus-visible,
    .sc-tr-select:focus-visible,
    .sc-tr-seg-btn:focus-visible,
    .sc-tr-chart-day:focus-visible {
      outline: 2px solid var(--tr-blue);
      outline-offset: 2px;
    }

    .sc-tr-chart-day:hover rect:not(.sc-tr-chart-hit),
    .sc-tr-chart-day:hover circle.sc-tr-bio-dot,
    .sc-tr-chart-day:focus-visible rect:not(.sc-tr-chart-hit),
    .sc-tr-chart-day:focus-visible circle.sc-tr-bio-dot {
      opacity: 0.82;
    }

    .sc-tr-chart-hit {
      fill: transparent;
    }

    .sc-tr-bar-fat {
      fill: #dc2626;
    }

    .sc-tr-bar-carbs {
      fill: #2563eb;
    }

    .sc-tr-bar-protein {
      fill: #16a34a;
    }

    .sc-tr-bar-intake {
      fill: #2563eb;
    }

    .sc-tr-bar-burned {
      fill: #16a34a;
    }

    .sc-tr-bar-empty {
      fill: var(--tr-border-strong);
      opacity: 0.7;
    }

    #cronometer-wb-trends-view[data-theme="dark"] .sc-tr-bar-fat {
      fill: #f87171;
    }

    #cronometer-wb-trends-view[data-theme="dark"] .sc-tr-bar-carbs,
    #cronometer-wb-trends-view[data-theme="dark"] .sc-tr-bar-intake {
      fill: #60a5fa;
    }

    #cronometer-wb-trends-view[data-theme="dark"] .sc-tr-bar-protein,
    #cronometer-wb-trends-view[data-theme="dark"] .sc-tr-bar-burned {
      fill: #4ade80;
    }

    .sc-tr-line-target {
      fill: none;
      stroke: var(--tr-green);
      stroke-width: 1.75;
      stroke-dasharray: 5 4;
      pointer-events: none;
    }

    .sc-tr-line-max {
      fill: none;
      stroke: var(--tr-red);
      stroke-width: 1.75;
      stroke-dasharray: 4 3;
      pointer-events: none;
    }

    .sc-tr-line-rolling {
      fill: none;
      stroke: var(--tr-text);
      stroke-width: 1.85;
      stroke-dasharray: 4 3;
      opacity: 0.88;
      pointer-events: none;
    }

    .sc-tr-line-net {
      fill: none;
      stroke: var(--tr-red);
      stroke-width: 2;
      pointer-events: none;
    }

    .sc-tr-dot-net {
      fill: var(--tr-red);
      stroke: var(--tr-surface);
      stroke-width: 1.2;
      pointer-events: none;
    }

    .sc-tr-bio-area {
      fill: var(--tr-blue);
      opacity: 0.12;
      pointer-events: none;
    }

    .sc-tr-bio-line {
      fill: none;
      stroke: var(--tr-blue);
      stroke-width: 2.2;
      pointer-events: none;
    }

    .sc-tr-bio-dot {
      fill: var(--tr-blue);
      stroke: var(--tr-surface);
      stroke-width: 1.5;
    }

    .sc-tr-drilldown-chart {
      margin-bottom: 10px;
      padding: 8px 10px;
      border: 1px solid var(--tr-border);
      border-radius: 8px;
      background-color: var(--tr-panel);
    }

    .sc-tr-bio-stats {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
  `;
}
