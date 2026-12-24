// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Dependency-free OOXML (.xlsx) workbook builder using STORE-mode ZIP
 * packaging over Uint8Array and DataView so content scripts need no third-party
 * spreadsheet library or eval/WASM.
 */

import { parseRawPriceValue } from './priceParser.ts';
import { GroceryOrderData } from './types.ts';

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

interface BreakdownRowItem {
  name: string;
  price?: string;
  totalPrice?: string;
  category: string;
}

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
  const encoder = new TextEncoder();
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
    const nameBytes = encoder.encode(entry.name);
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

    localParts.push(localHeader, fileData);
    centralParts.push(centralHeader);
    offset += localHeader.length + fileData.length;
  }

  const centralDirSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const output = new Uint8Array(offset + centralDirSize + eocd.length);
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
function xmlEscape(value: unknown): string {
  return String(value ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildBreakdownWorksheetXml(items: readonly BreakdownRowItem[], totalLabel: string): string {
  const rowsXml: string[] = [
    '<row r="1">' +
      '<c r="A1" t="inlineStr" s="1"><is><t>Item Name</t></is></c>' +
      '<c r="B1" t="inlineStr" s="1"><is><t>Cost</t></is></c>' +
      '<c r="C1" t="inlineStr" s="1"><is><t>Scraped Price Text</t></is></c>' +
      '<c r="D1" t="inlineStr" s="1"><is><t>Category</t></is></c>' +
      '</row>',
  ];

  let sum = 0;
  items.forEach((item, index) => {
    const rowNum = index + 2;
    const rawPrice = item.totalPrice || item.price || '';
    const costNum = parseRawPriceValue(rawPrice);
    sum += costNum;

    rowsXml.push(
      `<row r="${rowNum}">` +
        `<c r="A${rowNum}" t="inlineStr" s="0"><is><t xml:space="preserve">${xmlEscape(item.name)}</t></is></c>` +
        `<c r="B${rowNum}" s="2"><v>${costNum.toFixed(2)}</v></c>` +
        `<c r="C${rowNum}" t="inlineStr" s="0"><is><t xml:space="preserve">${xmlEscape(rawPrice)}</t></is></c>` +
        `<c r="D${rowNum}" t="inlineStr" s="0"><is><t xml:space="preserve">${xmlEscape(item.category)}</t></is></c>` +
        '</row>'
    );
  });

  const totalRowNum = items.length + 2;
  const totalFormulaCell =
    items.length > 0
      ? `<c r="B${totalRowNum}" s="3"><f>SUM(B2:B${items.length + 1})</f><v>${sum.toFixed(2)}</v></c>`
      : `<c r="B${totalRowNum}" s="3"><v>0.00</v></c>`;

  rowsXml.push(
    `<row r="${totalRowNum}">` +
      `<c r="A${totalRowNum}" t="inlineStr" s="4"><is><t>${xmlEscape(totalLabel)}</t></is></c>` +
      totalFormulaCell +
      `<c r="C${totalRowNum}" t="inlineStr" s="4"><is><t></t></is></c>` +
      `<c r="D${totalRowNum}" t="inlineStr" s="4"><is><t></t></is></c>` +
      '</row>'
  );

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<cols>' +
    '<col min="1" max="1" width="52" customWidth="1"/>' +
    '<col min="2" max="2" width="14" customWidth="1"/>' +
    '<col min="3" max="3" width="22" customWidth="1"/>' +
    '<col min="4" max="4" width="30" customWidth="1"/>' +
    '</cols>' +
    `<sheetData>${rowsXml.join('')}</sheetData>` +
    '</worksheet>'
  );
}

/**
 * Builds a two-sheet .xlsx workbook:
 *   Sheet 1 ("Calculation")    — every non-excluded item & total included in Recalculated Total
 *   Sheet 2 ("Excluded Items") — items filtered out by shared exclusion rules
 */
export function buildOrderCalculationXlsx(orderData: GroceryOrderData): Uint8Array {
  const encoder = new TextEncoder();

  const includedItems: BreakdownRowItem[] = [];
  if (orderData.totalOriginalCount > 0) {
    for (const group of orderData.categoryGroups) {
      for (const item of group.items) {
        includedItems.push({
          name: item.name,
          price: item.price,
          totalPrice: item.totalPrice,
          category: group.categoryName,
        });
      }
    }
  }

  const excludedItems: BreakdownRowItem[] = (orderData.excludedItems || []).map((item) => ({
    name: item.name,
    price: item.price,
    totalPrice: item.totalPrice,
    category: item.category,
  }));

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="Calculation" sheetId="1" r:id="rId1"/>' +
    '<sheet name="Excluded Items" sheetId="2" r:id="rId2"/>' +
    '</sheets>' +
    '</workbook>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;£&quot;#,##0.00"/></numFmts>' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left/><right/><top style="thin"><color rgb="FF334155"/></top><bottom style="double"><color rgb="FF334155"/></bottom><diagonal/></border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="5">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>' +
    '</cellXfs>' +
    '</styleSheet>';

  return createStoreZip([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: encoder.encode(buildBreakdownWorksheetXml(includedItems, 'Total')) },
    { name: 'xl/worksheets/sheet2.xml', data: encoder.encode(buildBreakdownWorksheetXml(excludedItems, 'Excluded Total')) },
  ]);
}
