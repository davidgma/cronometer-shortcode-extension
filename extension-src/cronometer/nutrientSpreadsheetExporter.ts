// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure OOXML (.xlsx) workbook and TSV (Google Sheets paste) exporters for
 * Day View nutrient breakdowns and Foods x Nutrients matrices, using live Excel
 * formulas (=SUM, % of Total, % of RDA) with zero third-party dependencies.
 * Docs:
 * - ECMA-376 OpenXML SpreadsheetML: https://ecma-international.org/publications-and-standards/standards/ecma-376/
 * - MDN Blob & Object URLs: https://developer.mozilla.org/en-US/docs/Web/API/URL/createObjectURL_static
 */

import { createStoreZip } from '../grocery/xlsxBuilder.ts';
import { sanitizeFileName } from '../shared/validation.ts';
import {
  NutrientBreakdownResult,
  NutrientGroupMatrixResult,
} from './nutrientEngine.ts';

export type NutrientSheetValueMode = 'amount' | 'percentTotal' | 'percentRda';

export interface CreateGoogleSheetRequest {
  /** Display title for the newly created Google Sheet (no `.xlsx` extension). */
  title: string;
  /** In-memory OOXML `.xlsx` workbook bytes ready for H2 v1.8 Drive conversion. */
  xlsxBytes: Uint8Array;
  /** Tab-separated fallback text copied to the clipboard when H2 v1.8 convert is unavailable. */
  tsv: string;
}

export interface CreateGoogleSheetResult {
  /** `created` when H2 v1.8 uploaded and converted directly in Drive; `fallback` when copied + opened. */
  mode: 'created' | 'fallback';
  /** Opened Google Sheets URL (clickable fallback link in the status bar). */
  url: string;
  /** Human-readable status summary shown in the modal or spreadsheet banner. */
  message: string;
}

export type CreateGoogleSheetHandler = (
  request: CreateGoogleSheetRequest
) => Promise<CreateGoogleSheetResult>;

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

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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
  return (cleaned || 'Nutrients').slice(0, 31);
}

export function sanitizeTsvCell(raw: string): string {
  const cleaned = raw.replace(/[\t\r\n]+/g, ' ').trim();
  return /^[=+\-@]/.test(cleaned) ? `'${cleaned}` : cleaned;
}

function roundNum(value: number, decimals = 4): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Formats a clean download filename such as
 * `cronometer-nutrients-vitamins-2026-12-26.xlsx`.
 */
export function formatNutrientExportFileName(
  dateIso: string,
  scopeLabel: string,
  ext: 'xlsx' = 'xlsx'
): string {
  const slug = scopeLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cleanDate = dateIso.replace(/[^0-9-]/g, '') || 'day';
  return sanitizeFileName(`cronometer-nutrients-${slug || 'all'}-${cleanDate}.${ext}`);
}

/**
 * Formats a clean, Drive-safe Google Sheets title with date and local HHMM timestamp
 * so repeated exports for the same day never collide, e.g.:
 * `Cronometer Vitamins 2026-12-27 1530`.
 */
export function formatGoogleSheetTitle(
  scopeLabel: string,
  dateIso: string,
  now: Date = new Date()
): string {
  const cleanScope = String(scopeLabel || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanDate = String(dateIso || '').replace(/[^0-9-]/g, '') || 'day';
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `Cronometer ${cleanScope || 'Nutrients'} ${cleanDate} ${hh}${mm}`.slice(0, 120);
}

/** Builds tab-separated text (TSV) for a single nutrient's contributing foods (ideal for pasting into Google Sheets). */
export function buildNutrientBreakdownTsv(
  breakdown: NutrientBreakdownResult,
  dateLabel: string
): string {
  const n = breakdown.nutrient;
  const secondColHeader = breakdown.mode === 'grouped' ? 'Servings' : 'Time';
  const lines: string[] = [
    [
      sanitizeTsvCell(`${n.name} (${n.unit}) — ${dateLabel}`),
      '',
      '',
      '',
      '',
      '',
    ].join('\t'),
    [
      'Food',
      secondColHeader,
      'Weight (g)',
      `${n.name} (${n.unit})`,
      '% of Total',
      '% of RDA',
    ].join('\t'),
  ];

  for (const row of breakdown.rows) {
    const secondCol =
      breakdown.mode === 'grouped'
        ? String(row.servingCount)
        : row.times[0] || '';
    lines.push(
      [
        sanitizeTsvCell(row.foodName),
        sanitizeTsvCell(secondCol),
        String(roundNum(row.grams, 2)),
        String(roundNum(row.amount, 4)),
        row.percentOfTotal !== null ? `${roundNum(row.percentOfTotal, 1)}%` : '',
        row.percentOfRda !== null ? `${roundNum(row.percentOfRda, 1)}%` : '',
      ].join('\t')
    );
  }

  lines.push(
    [
      'Total',
      String(breakdown.rows.length),
      String(roundNum(breakdown.totalGrams, 2)),
      String(roundNum(breakdown.totalAmount, 4)),
      breakdown.totalAmount > 0 ? '100%' : '',
      n.percentRda !== null ? `${roundNum(n.percentRda, 1)}%` : '',
    ].join('\t')
  );

  if (n.rda !== null || n.max !== null) {
    lines.push(
      [
        'Target (RDA / Max)',
        '',
        '',
        n.rda !== null ? String(roundNum(n.rda, 4)) : '',
        n.max !== null ? `Max ${roundNum(n.max, 4)} ${n.unit}` : '',
        '',
      ].join('\t')
    );
  }

  return lines.join('\n');
}

/** Builds tab-separated text (TSV) for a Foods x Nutrients matrix (ideal for pasting into Google Sheets). */
export function buildNutrientGroupMatrixTsv(
  matrix: NutrientGroupMatrixResult,
  dateLabel: string,
  valueMode: NutrientSheetValueMode = 'amount',
  includedRowIds?: ReadonlySet<string> | null
): string {
  const secondColHeader = matrix.mode === 'grouped' ? 'Servings' : 'Time';
  const modeSuffix =
    valueMode === 'percentTotal'
      ? ' (% Total)'
      : valueMode === 'percentRda'
        ? ' (% RDA)'
        : '';

  const headerRow = [
    'Food',
    secondColHeader,
    'Weight (g)',
    ...matrix.nutrients.map((n) =>
      sanitizeTsvCell(valueMode === 'amount' ? `${n.name} (${n.unit})` : `${n.name}${modeSuffix}`)
    ),
  ];

  const lines: string[] = [
    sanitizeTsvCell(`${matrix.label}${modeSuffix} — ${dateLabel}`),
    headerRow.join('\t'),
  ];

  const visibleRows = includedRowIds
    ? matrix.rows.filter((r) => includedRowIds.has(r.id))
    : matrix.rows;

  for (const row of visibleRows) {
    const secondCol =
      matrix.mode === 'grouped'
        ? String(row.servingCount)
        : row.times[0] || '';
    const cells = matrix.nutrients.map((n) => {
      const amount = row.values[n.key] ?? 0;
      if (valueMode === 'percentTotal') {
        return n.amount > 1e-9 ? `${roundNum((amount / n.amount) * 100, 1)}%` : '';
      }
      if (valueMode === 'percentRda') {
        return n.rda !== null && n.rda > 0 ? `${roundNum((amount / n.rda) * 100, 1)}%` : '';
      }
      return String(roundNum(amount, 4));
    });
    lines.push(
      [sanitizeTsvCell(row.foodName), sanitizeTsvCell(secondCol), String(roundNum(row.grams, 2)), ...cells].join(
        '\t'
      )
    );
  }

  lines.push(
    [
      'Total',
      String(visibleRows.length),
      String(roundNum(matrix.totalGrams, 2)),
      ...matrix.nutrients.map((n) => {
        if (valueMode === 'percentTotal') return n.amount > 1e-9 ? '100%' : '';
        if (valueMode === 'percentRda') {
          return n.percentRda !== null ? `${roundNum(n.percentRda, 1)}%` : '';
        }
        return String(roundNum(n.amount, 4));
      }),
    ].join('\t')
  );

  lines.push(
    [
      'RDA',
      '',
      '',
      ...matrix.nutrients.map((n) => (n.rda !== null ? String(roundNum(n.rda, 4)) : '')),
    ].join('\t')
  );

  lines.push(
    [
      '% of RDA',
      '',
      '',
      ...matrix.nutrients.map((n) => (n.percentRda !== null ? `${roundNum(n.percentRda, 1)}%` : '')),
    ].join('\t')
  );

  return lines.join('\n');
}

function buildWorksheetXml(sheet: XlsxSheetSpec): string {
  const colsXml = sheet.colWidths
    .map(
      (width, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
    )
    .join('');

  const rowsXml = sheet.rows
    .map((cells, rowIdx) => {
      const r = rowIdx + 1;
      const cellsXml = cells
        .map((cell, colIdx) => {
          const ref = `${toExcelColName(colIdx)}${r}`;
          if (cell.kind === 'number') {
            return `<c r="${ref}" s="${cell.styleIndex}"><v>${cell.value}</v></c>`;
          }
          if (cell.kind === 'formula') {
            return `<c r="${ref}" s="${cell.styleIndex}"><f>${escapeXml(String(cell.value))}</f></c>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${cell.styleIndex}"><is><t xml:space="preserve">${escapeXml(
            String(cell.value)
          )}</t></is></c>`;
        })
        .join('');
      return `<row r="${r}">${cellsXml}</row>`;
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

// Style indices:
// 0 = regular text
// 1 = bold title
// 2 = table header (bold white on blue #1D4ED8)
// 3 = numeric (0.##)
// 4 = percentage (0.0%)
// 5 = bold total text (light grey fill)
// 6 = bold total numeric (0.##, light grey fill)
// 7 = bold total percentage (0.0%, light grey fill)
function buildStylesXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="2">' +
    '<numFmt numFmtId="164" formatCode="#,##0.##"/>' +
    '<numFmt numFmtId="165" formatCode="0.0%"/>' +
    '</numFmts>' +
    '<fonts count="3">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="4">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left/><right/><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="8">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0"/>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="165" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>' +
    '</cellXfs>' +
    '</styleSheet>'
  );
}

function buildSingleBreakdownSheet(
  breakdown: NutrientBreakdownResult,
  dateLabel: string
): XlsxSheetSpec {
  const n = breakdown.nutrient;
  const secondColHeader = breakdown.mode === 'grouped' ? 'Servings' : 'Time';
  const rows: XlsxCell[][] = [
    [{ kind: 'text', value: `${n.name} (${n.unit}) — ${dateLabel}`, styleIndex: 1 }],
    [
      { kind: 'text', value: 'Food', styleIndex: 2 },
      { kind: 'text', value: secondColHeader, styleIndex: 2 },
      { kind: 'text', value: 'Weight (g)', styleIndex: 2 },
      { kind: 'text', value: `${n.name} (${n.unit})`, styleIndex: 2 },
      { kind: 'text', value: '% of Total', styleIndex: 2 },
      { kind: 'text', value: '% of RDA', styleIndex: 2 },
    ],
  ];

  const firstDataRow = 3;
  const lastDataRow = firstDataRow + breakdown.rows.length - 1;
  const totalRowNum = lastDataRow + 1;
  const rdaRowNum = totalRowNum + 1;

  for (let i = 0; i < breakdown.rows.length; i += 1) {
    const item = breakdown.rows[i];
    const r = firstDataRow + i;
    const secondCell: XlsxCell =
      breakdown.mode === 'grouped'
        ? { kind: 'number', value: item.servingCount, styleIndex: 3 }
        : { kind: 'text', value: item.times[0] || '', styleIndex: 0 };

    rows.push([
      { kind: 'text', value: item.foodName, styleIndex: 0 },
      secondCell,
      { kind: 'number', value: roundNum(item.grams, 2), styleIndex: 3 },
      { kind: 'number', value: roundNum(item.amount, 4), styleIndex: 3 },
      {
        kind: 'formula',
        value: `IF(D${totalRowNum}>0,D${r}/D${totalRowNum},0)`,
        styleIndex: 4,
      },
      n.rda !== null && n.rda > 0
        ? { kind: 'formula', value: `IF(D${rdaRowNum}>0,D${r}/D${rdaRowNum},0)`, styleIndex: 4 }
        : { kind: 'text', value: '', styleIndex: 0 },
    ]);
  }

  const hasData = breakdown.rows.length > 0;
  rows.push([
    { kind: 'text', value: 'Total', styleIndex: 5 },
    { kind: 'number', value: breakdown.rows.length, styleIndex: 6 },
    hasData
      ? { kind: 'formula', value: `SUM(C${firstDataRow}:C${lastDataRow})`, styleIndex: 6 }
      : { kind: 'number', value: 0, styleIndex: 6 },
    hasData
      ? { kind: 'formula', value: `SUM(D${firstDataRow}:D${lastDataRow})`, styleIndex: 6 }
      : { kind: 'number', value: 0, styleIndex: 6 },
    hasData
      ? { kind: 'formula', value: `IF(D${totalRowNum}>0,1,0)`, styleIndex: 7 }
      : { kind: 'number', value: 0, styleIndex: 7 },
    n.rda !== null && n.rda > 0
      ? { kind: 'formula', value: `IF(D${rdaRowNum}>0,D${totalRowNum}/D${rdaRowNum},0)`, styleIndex: 7 }
      : { kind: 'text', value: '', styleIndex: 5 },
  ]);

  rows.push([
    { kind: 'text', value: 'Daily Target (RDA)', styleIndex: 0 },
    { kind: 'text', value: '', styleIndex: 0 },
    { kind: 'text', value: '', styleIndex: 0 },
    n.rda !== null
      ? { kind: 'number', value: roundNum(n.rda, 4), styleIndex: 3 }
      : { kind: 'text', value: '', styleIndex: 0 },
    {
      kind: 'text',
      value: n.max !== null ? `Max: ${roundNum(n.max, 4)} ${n.unit}` : '',
      styleIndex: 0,
    },
    { kind: 'text', value: '', styleIndex: 0 },
  ]);

  return {
    name: sanitizeSheetTabName(n.name),
    colWidths: [42, 12, 13, 18, 13, 13],
    rows,
  };
}

function buildMatrixSheet(
  matrix: NutrientGroupMatrixResult,
  dateLabel: string,
  includedRowIds?: ReadonlySet<string> | null
): XlsxSheetSpec {
  const secondColHeader = matrix.mode === 'grouped' ? 'Servings' : 'Time';
  const visibleRows = includedRowIds
    ? matrix.rows.filter((r) => includedRowIds.has(r.id))
    : matrix.rows;

  const headerCells: XlsxCell[] = [
    { kind: 'text', value: 'Food', styleIndex: 2 },
    { kind: 'text', value: secondColHeader, styleIndex: 2 },
    { kind: 'text', value: 'Weight (g)', styleIndex: 2 },
    ...matrix.nutrients.map((n): XlsxCell => ({
      kind: 'text',
      value: `${n.name} (${n.unit})`,
      styleIndex: 2,
    })),
  ];

  const rows: XlsxCell[][] = [
    [{ kind: 'text', value: `${matrix.label} — ${dateLabel}`, styleIndex: 1 }],
    headerCells,
  ];

  const firstDataRow = 3;
  const lastDataRow = firstDataRow + visibleRows.length - 1;
  const totalRowNum = lastDataRow + 1;
  const rdaRowNum = totalRowNum + 1;

  for (const item of visibleRows) {
    const secondCell: XlsxCell =
      matrix.mode === 'grouped'
        ? { kind: 'number', value: item.servingCount, styleIndex: 3 }
        : { kind: 'text', value: item.times[0] || '', styleIndex: 0 };
    rows.push([
      { kind: 'text', value: item.foodName, styleIndex: 0 },
      secondCell,
      { kind: 'number', value: roundNum(item.grams, 2), styleIndex: 3 },
      ...matrix.nutrients.map((n): XlsxCell => ({
        kind: 'number',
        value: roundNum(item.values[n.key] ?? 0, 4),
        styleIndex: 3,
      })),
    ]);
  }

  const hasData = visibleRows.length > 0;
  // Total row with live =SUM(...) formulas
  rows.push([
    { kind: 'text', value: 'Total', styleIndex: 5 },
    { kind: 'number', value: visibleRows.length, styleIndex: 6 },
    hasData
      ? { kind: 'formula', value: `SUM(C${firstDataRow}:C${lastDataRow})`, styleIndex: 6 }
      : { kind: 'number', value: 0, styleIndex: 6 },
    ...matrix.nutrients.map((_n, idx): XlsxCell => {
      const col = toExcelColName(idx + 3);
      return hasData
        ? { kind: 'formula', value: `SUM(${col}${firstDataRow}:${col}${lastDataRow})`, styleIndex: 6 }
        : { kind: 'number', value: 0, styleIndex: 6 };
    }),
  ]);

  // RDA row
  rows.push([
    { kind: 'text', value: 'Daily Target (RDA)', styleIndex: 0 },
    { kind: 'text', value: '', styleIndex: 0 },
    { kind: 'text', value: '', styleIndex: 0 },
    ...matrix.nutrients.map((n): XlsxCell =>
      n.rda !== null
        ? { kind: 'number', value: roundNum(n.rda, 4), styleIndex: 3 }
        : { kind: 'text', value: '', styleIndex: 0 }
    ),
  ]);

  // % of RDA row using live formulas
  rows.push([
    { kind: 'text', value: '% of RDA', styleIndex: 5 },
    { kind: 'text', value: '', styleIndex: 5 },
    { kind: 'text', value: '', styleIndex: 5 },
    ...matrix.nutrients.map((n, idx): XlsxCell => {
      if (n.rda === null || n.rda <= 0) {
        return { kind: 'text', value: '', styleIndex: 5 };
      }
      const col = toExcelColName(idx + 3);
      return {
        kind: 'formula',
        value: `IF(${col}${rdaRowNum}>0,${col}${totalRowNum}/${col}${rdaRowNum},0)`,
        styleIndex: 7,
      };
    }),
  ]);

  // Maximum limit row
  rows.push([
    { kind: 'text', value: 'Maximum', styleIndex: 0 },
    { kind: 'text', value: '', styleIndex: 0 },
    { kind: 'text', value: '', styleIndex: 0 },
    ...matrix.nutrients.map((n): XlsxCell =>
      n.max !== null
        ? { kind: 'number', value: roundNum(n.max, 4), styleIndex: 3 }
        : { kind: 'text', value: '', styleIndex: 0 }
    ),
  ]);

  return {
    name: sanitizeSheetTabName(matrix.label),
    colWidths: [40, 11, 13, ...matrix.nutrients.map(() => 15)],
    rows,
  };
}

/**
 * Generates a valid OOXML `.xlsx` workbook with live `=SUM(...)` and `% of RDA`
 * formulas for the active nutrient breakdown and/or full group matrix.
 */
export function buildNutrientWorkbookXlsx(params: {
  dateLabel: string;
  matrix: NutrientGroupMatrixResult;
  activeBreakdown?: NutrientBreakdownResult | null;
  includedRowIds?: ReadonlySet<string> | null;
}): Uint8Array {
  const sheets: XlsxSheetSpec[] = [];
  if (params.activeBreakdown) {
    sheets.push(buildSingleBreakdownSheet(params.activeBreakdown, params.dateLabel));
  }
  const matrixSheet = buildMatrixSheet(params.matrix, params.dateLabel, params.includedRowIds);
  if (sheets.some((s) => s.name.toLowerCase() === matrixSheet.name.toLowerCase())) {
    matrixSheet.name = sanitizeSheetTabName(`${matrixSheet.name} Matrix`);
  }
  sheets.push(matrixSheet);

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
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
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

/** Triggers a clean browser download for generated `.xlsx` bytes and revokes the object URL. */
export function downloadXlsxBytes(bytes: Uint8Array, fileName: string): void {
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeFileName(fileName);
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
