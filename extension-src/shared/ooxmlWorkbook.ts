// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Shared, dependency-free OOXML (.xlsx) workbook builder, STORE-mode ZIP
 * packager, XML 1.0 entity/control-character escaper, spreadsheet formula-injection
 * guard, TSV cell sanitizer, and tracked Blob download helper used across Cronometer
 * and grocery exporters.
 * Docs:
 * - ECMA-376 OpenXML SpreadsheetML: https://ecma-international.org/publications-and-standards/standards/ecma-376/
 * - ZIP File Format Specification: https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
 * - MDN TextEncoder: https://developer.mozilla.org/en-US/docs/Web/API/TextEncoder
 */

import { sanitizeFileName } from './validation.ts';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

export interface XlsxCell {
  kind: 'text' | 'number' | 'formula';
  value: string | number;
  styleIndex: number;
  /** Optional pre-computed cached value emitted inside `<v>` for formula cells. */
  cachedValue?: string | number;
}

export interface XlsxSheetSpec {
  name: string;
  colWidths: number[];
  rows: XlsxCell[][];
}

const SHARED_TEXT_ENCODER = new TextEncoder();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Packages named byte arrays into a valid uncompressed (STORE method 0) ZIP archive. */
export function createStoreZip(entries: readonly ZipEntry[]): Uint8Array {
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(now.getFullYear(), 1980) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = SHARED_TEXT_ENCODER.encode(entry.name);
    const fileData = entry.data;
    const crc = computeCrc32(fileData);
    const size = fileData.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE compression
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, fileData);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + fileData.length;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);
  return output;
}

/** Strips invalid XML 1.0 control characters and escapes special XML entities. */
export function escapeXml(value: unknown): string {
  return String(value ?? '')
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

/** Sanitizes a cell for TSV output by flattening whitespace and neutralizing leading formula triggers. */
export function sanitizeTsvCell(raw: string): string {
  const cleaned = String(raw ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  return /^[=+\-@]/.test(cleaned) ? `'${cleaned}` : cleaned;
}

/** Converts a 0-based column index to an Excel column name (0 -> "A", 26 -> "AA"). */
export function toExcelColName(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Sanitizes a worksheet tab name to conform to Excel's 31-character and restricted-character rules. */
export function sanitizeSheetTabName(raw: string, fallback = 'Sheet'): string {
  const cleaned = String(raw || '').replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
  return (cleaned || fallback).slice(0, 31);
}

/** Builds OOXML worksheet markup with automatic XML escaping and formula-injection guarding on text cells. */
export function buildWorksheetXml(spec: XlsxSheetSpec): string {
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
            const cachedXml =
              cell.cachedValue !== undefined ? `<v>${escapeXml(cell.cachedValue)}</v>` : '';
            return `<c r="${ref}" s="${cell.styleIndex}"><f>${escapeXml(String(cell.value))}</f>${cachedXml}</c>`;
          }
          const safeText = escapeXml(guardSpreadsheetFormulaText(String(cell.value)));
          return `<c r="${ref}" t="inlineStr" s="${cell.styleIndex}"><is><t xml:space="preserve">${safeText}</t></is></c>`;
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

/** Assembles a complete multi-sheet OOXML `.xlsx` archive using a shared TextEncoder and STORE ZIP. */
export function buildXlsxWorkbook(
  sheets: readonly XlsxSheetSpec[],
  stylesXml: string
): Uint8Array {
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

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: SHARED_TEXT_ENCODER.encode(contentTypesXml) },
    { name: '_rels/.rels', data: SHARED_TEXT_ENCODER.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: SHARED_TEXT_ENCODER.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: SHARED_TEXT_ENCODER.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: SHARED_TEXT_ENCODER.encode(stylesXml) },
    ...sheets.map((s, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: SHARED_TEXT_ENCODER.encode(buildWorksheetXml(s)),
    })),
  ];

  return createStoreZip(entries);
}

const pendingBlobDownloadDisposers = new Set<() => void>();

/**
 * Triggers a browser download for a Blob with deferred object URL revocation,
 * returning an immediate cleanup disposer and tracking pending timers globally.
 */
export function triggerTrackedBlobDownload(
  blob: Blob,
  fileName: string,
  fallbackName = 'export.xlsx',
  revokeDelayMs = 1000
): () => void {
  const url = URL.createObjectURL(blob);
  let disposed = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    URL.revokeObjectURL(url);
    pendingBlobDownloadDisposers.delete(dispose);
  };

  pendingBlobDownloadDisposers.add(dispose);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeFileName(fileName, fallbackName);
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
  }

  timerId = setTimeout(dispose, revokeDelayMs);
  return dispose;
}

/** Revokes any in-flight Blob download URLs and clears their timers (e.g. on pagehide). */
export function disposePendingBlobDownloads(): void {
  for (const dispose of Array.from(pendingBlobDownloadDisposers)) {
    dispose();
  }
}
