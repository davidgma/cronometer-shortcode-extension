// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure OOXML (.xlsx) workbook and TSV exporters for multi-day Trends
 * summaries, 87-nutrient daily averages/adherence, day-by-day totals, and
 * logged biometrics using zero third-party dependencies.
 * Docs:
 * - ECMA-376 OpenXML SpreadsheetML: https://ecma-international.org/publications-and-standards/standards/ecma-376/
 * - MDN Clipboard API: https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText
 */

import { createStoreZip } from '../grocery/xlsxBuilder.ts';
import { sanitizeFileName } from '../shared/validation.ts';
import { CalendarDate, toIsoDateKey } from './calendarPanel.ts';
import { BiometricTrendSeries } from './trendsCharts.ts';
import { RangeTrendsComputation } from './trendsEngine.ts';

interface XlsxCell {
  kind: 'text' | 'number' | 'formula';
  value: string | number;
  styleIndex: number;
}

interface XlsxSheetSpec {
  name: string;
  colWidths: number[];
  rows: XlsxCell[][];
}

/** Strips invalid XML 1.0 control characters and escapes XML entities. */
export function escapeTrendsXml(str: string): string {
  return str
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Prefixes text cells starting with spreadsheet formula triggers to prevent formula injection. */
export function guardSpreadsheetFormulaText(raw: string): string {
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

function escapeXml(str: string): string {
  return escapeTrendsXml(str);
}

function toExcelColName(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetTabName(raw: string): string {
  const cleaned = raw.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
  return (cleaned || 'Trends').slice(0, 31);
}

function sanitizeTsvCell(raw: string): string {
  const cleaned = raw.replace(/[\t\r\n]+/g, ' ').trim();
  return /^[=+\-@]/.test(cleaned) ? `'${cleaned}` : cleaned;
}

function roundNum(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/** Formats a clean download filename such as `cronometer-trends_2026-12-01_to_2026-12-31.xlsx`. */
export function formatTrendsExportFileName(
  start: CalendarDate,
  end: CalendarDate,
  ext: 'xlsx' | 'tsv' = 'xlsx'
): string {
  const startIso = toIsoDateKey(start);
  const endIso = toIsoDateKey(end);
  return sanitizeFileName(`cronometer-trends_${startIso}_to_${endIso}.${ext}`);
}

/** Formats a Drive-safe Google Sheets title for Trends exports. */
export function formatTrendsGoogleSheetTitle(
  start: CalendarDate,
  end: CalendarDate,
  now: Date = new Date()
): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `Cronometer Trends ${toIsoDateKey(start)} to ${toIsoDateKey(end)} ${hh}${mm}`.slice(0, 120);
}

/** Builds clean tab-separated text (TSV) containing KPIs and 87-nutrient averages for direct spreadsheet paste. */
export function buildTrendsSummaryTsv(
  comp: RangeTrendsComputation,
  biometricSeries: readonly BiometricTrendSeries[] = []
): string {
  const startIso = toIsoDateKey(comp.start);
  const endIso = toIsoDateKey(comp.end);
  const lines: string[] = [
    `Cronometer Trends\t${startIso} to ${endIso}`,
    `Logged Days\t${comp.loggedDays} / ${comp.totalDays}\tEmpty Days\t${comp.emptyDays}`,
    `Avg Daily Intake (kcal)\t${roundNum(comp.avgIntakeCalories, 1)}\tAvg Exercise (kcal)\t${roundNum(comp.avgExerciseCalories, 1)}\tAvg Net (kcal)\t${roundNum(comp.avgNetCalories, 1)}`,
    `Avg Macros\tFat ${roundNum(comp.avgFatGrams, 1)}g (${comp.avgFatPct}%)\tNet Carbs ${roundNum(comp.avgNetCarbsGrams, 1)}g (${comp.avgCarbsPct}%)\tProtein ${roundNum(comp.avgProteinGrams, 1)}g (${comp.avgProteinPct}%)`,
    '',
    [
      'Group',
      'Nutrient',
      'Unit',
      'Daily Avg',
      'Range Min',
      'Range Max',
      'Range Total',
      'Target (RDA)',
      '% of Target',
      'Max Limit',
      'Days Met',
      'Days Over Max',
      'Active Days',
    ].join('\t'),
  ];

  for (const group of comp.groups) {
    for (const row of group.rows) {
      lines.push(
        [
          sanitizeTsvCell(group.label),
          sanitizeTsvCell(row.name),
          sanitizeTsvCell(row.unit),
          String(roundNum(row.avgAmount, 3)),
          String(roundNum(row.minAmount, 3)),
          String(roundNum(row.maxAmount, 3)),
          String(roundNum(row.totalAmount, 2)),
          row.rda !== null ? String(roundNum(row.rda, 3)) : '',
          row.percentRda !== null ? `${roundNum(row.percentRda, 1)}%` : '',
          row.max !== null ? String(roundNum(row.max, 3)) : '',
          row.rda !== null ? String(row.daysMet) : '',
          row.max !== null ? String(row.daysOverMax) : '',
          String(row.activeDayCount),
        ].join('\t')
      );
    }
  }

  if (biometricSeries.length > 0) {
    lines.push('');
    lines.push(['Biometric', 'Unit', 'Logged Days', 'Average', 'Min', 'Max', 'Latest', 'Change'].join('\t'));
    for (const s of biometricSeries) {
      lines.push(
        [
          sanitizeTsvCell(s.name),
          sanitizeTsvCell(s.unit),
          String(s.loggedDays),
          String(roundNum(s.avg, 2)),
          String(roundNum(s.min, 2)),
          String(roundNum(s.max, 2)),
          String(roundNum(s.latestValue, 2)),
          String(roundNum(s.delta, 2)),
        ].join('\t')
      );
    }
  }

  return lines.join('\n');
}

function buildStylesXml(): string {
  // Style indexes:
  // 0 = regular text, 1 = title bold, 2 = header fill bold, 3 = decimal (0.00),
  // 4 = percent (0.0%), 5 = bold summary text, 6 = bold decimal, 7 = bold percent, 8 = integer (#,##0)
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="3">' +
    '<numFmt numFmtId="164" formatCode="#,##0.00"/>' +
    '<numFmt numFmtId="165" formatCode="0.0%"/>' +
    '<numFmt numFmtId="166" formatCode="#,##0"/>' +
    '</numFmts>' +
    '<fonts count="3">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="13"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="4">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="9">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '<xf numFmtId="164" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/>' +
    '<xf numFmtId="165" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/>' +
    '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '</cellXfs>' +
    '</styleSheet>'
  );
}

function buildWorksheetXml(spec: XlsxSheetSpec): string {
  const colsXml = spec.colWidths
    .map(
      (width, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
    )
    .join('');

  const rowsXml = spec.rows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = cells
        .map((cell, cIdx) => {
          const ref = `${toExcelColName(cIdx)}${rowNum}`;
          if (cell.kind === 'number') {
            return `<c r="${ref}" s="${cell.styleIndex}"><v>${cell.value}</v></c>`;
          }
          if (cell.kind === 'formula') {
            return `<c r="${ref}" s="${cell.styleIndex}"><f>${escapeXml(String(cell.value))}</f></c>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${cell.styleIndex}"><is><t xml:space="preserve">${escapeXml(guardSpreadsheetFormulaText(String(cell.value)))}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    '</worksheet>'
  );
}

function buildSummarySheet(comp: RangeTrendsComputation): XlsxSheetSpec {
  const startIso = toIsoDateKey(comp.start);
  const endIso = toIsoDateKey(comp.end);
  const rows: XlsxCell[][] = [
    [{ kind: 'text', value: `Cronometer Trends Summary (${startIso} to ${endIso})`, styleIndex: 1 }],
    [
      { kind: 'text', value: 'Metric', styleIndex: 2 },
      { kind: 'text', value: 'Value', styleIndex: 2 },
      { kind: 'text', value: 'Notes', styleIndex: 2 },
    ],
    [
      { kind: 'text', value: 'Date Range', styleIndex: 0 },
      { kind: 'text', value: `${startIso} to ${endIso}`, styleIndex: 0 },
      { kind: 'text', value: `${comp.totalDays} calendar days`, styleIndex: 0 },
    ],
    [
      { kind: 'text', value: 'Logged Days', styleIndex: 0 },
      { kind: 'number', value: comp.loggedDays, styleIndex: 8 },
      { kind: 'text', value: `${comp.emptyDays} empty days (${comp.includeEmptyDays ? 'included' : 'excluded'} from averages)`, styleIndex: 0 },
    ],
    [
      { kind: 'text', value: 'Avg Daily Intake (kcal)', styleIndex: 0 },
      { kind: 'number', value: roundNum(comp.avgIntakeCalories, 1), styleIndex: 3 },
      {
        kind: 'text',
        value:
          comp.calorieTargetKcal !== null
            ? `Target: ${Math.round(comp.calorieTargetKcal)} kcal (${Math.round(comp.avgCalorieTargetPct ?? 0)}%)`
            : 'No calorie target configured',
        styleIndex: 0,
      },
    ],
    [
      { kind: 'text', value: 'Avg Daily Exercise Burned (kcal)', styleIndex: 0 },
      { kind: 'number', value: roundNum(comp.avgExerciseCalories, 1), styleIndex: 3 },
      { kind: 'text', value: `${comp.totalExercises} exercise entries`, styleIndex: 0 },
    ],
    [
      { kind: 'text', value: 'Avg Daily Net Calories (kcal)', styleIndex: 0 },
      { kind: 'number', value: roundNum(comp.avgNetCalories, 1), styleIndex: 3 },
      { kind: 'text', value: 'Intake minus exercise burned', styleIndex: 0 },
    ],
    [
      { kind: 'text', value: 'Avg Fat (g)', styleIndex: 0 },
      { kind: 'number', value: roundNum(comp.avgFatGrams, 1), styleIndex: 3 },
      { kind: 'text', value: `${comp.avgFatPct}% of macro calories`, styleIndex: 0 },
    ],
    [
      { kind: 'text', value: 'Avg Net Carbs (g)', styleIndex: 0 },
      { kind: 'number', value: roundNum(comp.avgNetCarbsGrams, 1), styleIndex: 3 },
      { kind: 'text', value: `${comp.avgCarbsPct}% of macro calories`, styleIndex: 0 },
    ],
    [
      { kind: 'text', value: 'Avg Protein (g)', styleIndex: 0 },
      { kind: 'number', value: roundNum(comp.avgProteinGrams, 1), styleIndex: 3 },
      { kind: 'text', value: `${comp.avgProteinPct}% of macro calories`, styleIndex: 0 },
    ],
    [
      { kind: 'text', value: 'Total Logged Entries', styleIndex: 0 },
      {
        kind: 'number',
        value:
          comp.totalServings +
          comp.totalExercises +
          comp.totalBiometrics +
          comp.totalNotes,
        styleIndex: 8,
      },
      {
        kind: 'text',
        value: `${comp.totalServings} foods · ${comp.totalExercises} exercises · ${comp.totalBiometrics} biometrics · ${comp.totalNotes} notes`,
        styleIndex: 0,
      },
    ],
  ];

  return {
    name: sanitizeSheetTabName('Summary'),
    colWidths: [32, 22, 48],
    rows,
  };
}

function buildNutrientAveragesSheet(comp: RangeTrendsComputation): XlsxSheetSpec {
  const rows: XlsxCell[][] = [
    [
      { kind: 'text', value: 'Group', styleIndex: 2 },
      { kind: 'text', value: 'Nutrient', styleIndex: 2 },
      { kind: 'text', value: 'Unit', styleIndex: 2 },
      { kind: 'text', value: 'Daily Avg', styleIndex: 2 },
      { kind: 'text', value: 'Range Min', styleIndex: 2 },
      { kind: 'text', value: 'Range Max', styleIndex: 2 },
      { kind: 'text', value: 'Range Total', styleIndex: 2 },
      { kind: 'text', value: 'Target (RDA)', styleIndex: 2 },
      { kind: 'text', value: '% of Target', styleIndex: 2 },
      { kind: 'text', value: 'Max Limit', styleIndex: 2 },
      { kind: 'text', value: 'Days Met', styleIndex: 2 },
      { kind: 'text', value: 'Days Over Max', styleIndex: 2 },
      { kind: 'text', value: 'Active Days', styleIndex: 2 },
    ],
  ];

  for (const group of comp.groups) {
    for (const row of group.rows) {
      rows.push([
        { kind: 'text', value: group.label, styleIndex: 0 },
        { kind: 'text', value: `${'  '.repeat(row.indent)}${row.name}`, styleIndex: 0 },
        { kind: 'text', value: row.unit, styleIndex: 0 },
        { kind: 'number', value: roundNum(row.avgAmount, 4), styleIndex: 3 },
        { kind: 'number', value: roundNum(row.minAmount, 4), styleIndex: 3 },
        { kind: 'number', value: roundNum(row.maxAmount, 4), styleIndex: 3 },
        { kind: 'number', value: roundNum(row.totalAmount, 2), styleIndex: 3 },
        row.rda !== null
          ? { kind: 'number', value: roundNum(row.rda, 4), styleIndex: 3 }
          : { kind: 'text', value: '', styleIndex: 0 },
        row.percentRda !== null
          ? { kind: 'number', value: roundNum(row.percentRda / 100, 4), styleIndex: 4 }
          : { kind: 'text', value: '', styleIndex: 0 },
        row.max !== null
          ? { kind: 'number', value: roundNum(row.max, 4), styleIndex: 3 }
          : { kind: 'text', value: '', styleIndex: 0 },
        row.rda !== null
          ? { kind: 'number', value: row.daysMet, styleIndex: 8 }
          : { kind: 'text', value: '', styleIndex: 0 },
        row.max !== null
          ? { kind: 'number', value: row.daysOverMax, styleIndex: 8 }
          : { kind: 'text', value: '', styleIndex: 0 },
        { kind: 'number', value: row.activeDayCount, styleIndex: 8 },
      ]);
    }
  }

  return {
    name: sanitizeSheetTabName('Nutrient Averages'),
    colWidths: [18, 28, 10, 13, 13, 13, 14, 13, 13, 13, 11, 14, 12],
    rows,
  };
}

function buildDailyTotalsSheet(comp: RangeTrendsComputation): XlsxSheetSpec {
  const rows: XlsxCell[][] = [
    [
      { kind: 'text', value: 'Date', styleIndex: 2 },
      { kind: 'text', value: 'Logged', styleIndex: 2 },
      { kind: 'text', value: 'Foods', styleIndex: 2 },
      { kind: 'text', value: 'Exercises', styleIndex: 2 },
      { kind: 'text', value: 'Biometrics', styleIndex: 2 },
      { kind: 'text', value: 'Notes', styleIndex: 2 },
      { kind: 'text', value: 'Intake (kcal)', styleIndex: 2 },
      { kind: 'text', value: 'Burned (kcal)', styleIndex: 2 },
      { kind: 'text', value: 'Net (kcal)', styleIndex: 2 },
      { kind: 'text', value: 'Fat (g)', styleIndex: 2 },
      { kind: 'text', value: 'Net Carbs (g)', styleIndex: 2 },
      { kind: 'text', value: 'Protein (g)', styleIndex: 2 },
      { kind: 'text', value: 'Fat %', styleIndex: 2 },
      { kind: 'text', value: 'Net Carbs %', styleIndex: 2 },
      { kind: 'text', value: 'Protein %', styleIndex: 2 },
    ],
  ];

  const firstDataRow = 2;
  for (const day of comp.days) {
    rows.push([
      { kind: 'text', value: day.isoDate, styleIndex: 0 },
      { kind: 'text', value: day.isLogged ? 'Yes' : 'No', styleIndex: 0 },
      { kind: 'number', value: day.foodCount, styleIndex: 8 },
      { kind: 'number', value: day.exerciseCount, styleIndex: 8 },
      { kind: 'number', value: day.biometricCount, styleIndex: 8 },
      { kind: 'number', value: day.noteCount, styleIndex: 8 },
      { kind: 'number', value: roundNum(day.intakeCalories, 1), styleIndex: 3 },
      { kind: 'number', value: roundNum(day.exerciseCalories, 1), styleIndex: 3 },
      { kind: 'number', value: roundNum(day.netCalories, 1), styleIndex: 3 },
      { kind: 'number', value: roundNum(day.fatGrams, 1), styleIndex: 3 },
      { kind: 'number', value: roundNum(day.netCarbsGrams, 1), styleIndex: 3 },
      { kind: 'number', value: roundNum(day.proteinGrams, 1), styleIndex: 3 },
      { kind: 'number', value: roundNum(day.fatPct / 100, 4), styleIndex: 4 },
      { kind: 'number', value: roundNum(day.carbsPct / 100, 4), styleIndex: 4 },
      { kind: 'number', value: roundNum(day.proteinPct / 100, 4), styleIndex: 4 },
    ]);
  }

  const lastDataRow = rows.length;
  if (lastDataRow >= firstDataRow) {
    rows.push([
      { kind: 'text', value: 'Range Total', styleIndex: 5 },
      { kind: 'text', value: '', styleIndex: 5 },
      ...['C', 'D', 'E', 'F'].map(
        (col): XlsxCell => ({
          kind: 'formula',
          value: `SUM(${col}${firstDataRow}:${col}${lastDataRow})`,
          styleIndex: 6,
        })
      ),
      ...['G', 'H', 'I', 'J', 'K', 'L'].map(
        (col): XlsxCell => ({
          kind: 'formula',
          value: `SUM(${col}${firstDataRow}:${col}${lastDataRow})`,
          styleIndex: 6,
        })
      ),
      { kind: 'text', value: '', styleIndex: 5 },
      { kind: 'text', value: '', styleIndex: 5 },
      { kind: 'text', value: '', styleIndex: 5 },
    ]);

    rows.push([
      { kind: 'text', value: 'Daily Average (All Days)', styleIndex: 5 },
      { kind: 'text', value: '', styleIndex: 5 },
      ...['C', 'D', 'E', 'F'].map(
        (col): XlsxCell => ({
          kind: 'formula',
          value: `AVERAGE(${col}${firstDataRow}:${col}${lastDataRow})`,
          styleIndex: 6,
        })
      ),
      ...['G', 'H', 'I', 'J', 'K', 'L'].map(
        (col): XlsxCell => ({
          kind: 'formula',
          value: `AVERAGE(${col}${firstDataRow}:${col}${lastDataRow})`,
          styleIndex: 6,
        })
      ),
      ...['M', 'N', 'O'].map(
        (col): XlsxCell => ({
          kind: 'formula',
          value: `AVERAGE(${col}${firstDataRow}:${col}${lastDataRow})`,
          styleIndex: 7,
        })
      ),
    ]);
  }

  return {
    name: sanitizeSheetTabName('Daily Totals'),
    colWidths: [13, 9, 9, 11, 11, 9, 14, 14, 13, 11, 14, 12, 10, 12, 11],
    rows,
  };
}

function buildBiometricsSheet(
  comp: RangeTrendsComputation,
  biometricSeries: readonly BiometricTrendSeries[]
): XlsxSheetSpec {
  const rows: XlsxCell[][] = [
    [
      { kind: 'text', value: 'Date', styleIndex: 2 },
      ...biometricSeries.map(
        (s): XlsxCell => ({ kind: 'text', value: s.label, styleIndex: 2 })
      ),
    ],
  ];

  const firstDataRow = 2;
  for (let dayIdx = 0; dayIdx < comp.days.length; dayIdx += 1) {
    const day = comp.days[dayIdx];
    rows.push([
      { kind: 'text', value: day.isoDate, styleIndex: 0 },
      ...biometricSeries.map((s): XlsxCell => {
        const pt = s.points[dayIdx];
        if (pt && pt.value !== null) {
          return { kind: 'number', value: roundNum(pt.value, 3), styleIndex: 3 };
        }
        return { kind: 'text', value: '', styleIndex: 0 };
      }),
    ]);
  }

  const lastDataRow = rows.length;
  if (lastDataRow >= firstDataRow) {
    rows.push([
      { kind: 'text', value: 'Average', styleIndex: 5 },
      ...biometricSeries.map(
        (_s, idx): XlsxCell => {
          const col = toExcelColName(idx + 1);
          return {
            kind: 'formula',
            value: `AVERAGE(${col}${firstDataRow}:${col}${lastDataRow})`,
            styleIndex: 6,
          };
        }
      ),
    ]);
    rows.push([
      { kind: 'text', value: 'Min', styleIndex: 5 },
      ...biometricSeries.map(
        (_s, idx): XlsxCell => {
          const col = toExcelColName(idx + 1);
          return {
            kind: 'formula',
            value: `MIN(${col}${firstDataRow}:${col}${lastDataRow})`,
            styleIndex: 6,
          };
        }
      ),
    ]);
    rows.push([
      { kind: 'text', value: 'Max', styleIndex: 5 },
      ...biometricSeries.map(
        (_s, idx): XlsxCell => {
          const col = toExcelColName(idx + 1);
          return {
            kind: 'formula',
            value: `MAX(${col}${firstDataRow}:${col}${lastDataRow})`,
            styleIndex: 6,
          };
        }
      ),
    ]);
  }

  return {
    name: sanitizeSheetTabName('Biometrics'),
    colWidths: [14, ...biometricSeries.map(() => 20)],
    rows,
  };
}

/**
 * Generates a valid multi-sheet OOXML `.xlsx` workbook for a multi-day Trends
 * range containing Summary, Nutrient Averages, Daily Totals, and (when present)
 * Biometrics tabs with live Excel formulas.
 */
export function buildTrendsWorkbookXlsx(params: {
  computation: RangeTrendsComputation;
  biometricSeries?: readonly BiometricTrendSeries[];
}): Uint8Array {
  const biometricSeries = params.biometricSeries ?? [];
  const sheets: XlsxSheetSpec[] = [
    buildSummarySheet(params.computation),
    buildNutrientAveragesSheet(params.computation),
    buildDailyTotalsSheet(params.computation),
  ];
  if (biometricSeries.length > 0) {
    sheets.push(buildBiometricsSheet(params.computation, biometricSeries));
  }

  const encoder = new TextEncoder();
  const contentTypeOverrides = sheets
    .map(
      (_s, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    contentTypeOverrides +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookSheetsXml = sheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets>${workbookSheetsXml}</sheets>` +
    '</workbook>';

  const sheetRelsXml = sheets
    .map(
      (_s, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('');
  const stylesRelId = `rId${sheets.length + 1}`;

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheetRelsXml +
    `<Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';

  const entries = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: encoder.encode(buildStylesXml()) },
    ...sheets.map((s, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: encoder.encode(buildWorksheetXml(s)),
    })),
  ];

  return createStoreZip(entries);
}
