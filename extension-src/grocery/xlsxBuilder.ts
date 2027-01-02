// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Grocery order calculation OOXML (.xlsx) workbook builder delegating
 * ZIP packaging, XML escaping, and spreadsheet formula-injection guarding to
 * the shared extension-src/shared/ooxmlWorkbook.ts module.
 * Docs:
 * - ECMA-376 OpenXML SpreadsheetML: https://ecma-international.org/publications-and-standards/standards/ecma-376/
 */

import {
  buildXlsxWorkbook,
  createStoreZip,
  sanitizeSheetTabName,
  XlsxCell,
  XlsxSheetSpec,
} from '../shared/ooxmlWorkbook.ts';
import { parseRawPriceValue } from './priceParser.ts';
import { GroceryOrderData } from './types.ts';

export { createStoreZip };

interface BreakdownRowItem {
  name: string;
  price?: string;
  totalPrice?: string;
  category: string;
}

const GROCERY_STYLES_XML =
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

function buildBreakdownSheetSpec(
  sheetName: string,
  items: readonly BreakdownRowItem[],
  totalLabel: string
): XlsxSheetSpec {
  const rows: XlsxCell[][] = [
    [
      { kind: 'text', value: 'Item Name', styleIndex: 1 },
      { kind: 'text', value: 'Cost', styleIndex: 1 },
      { kind: 'text', value: 'Scraped Price Text', styleIndex: 1 },
      { kind: 'text', value: 'Category', styleIndex: 1 },
    ],
  ];

  let sum = 0;
  for (const item of items) {
    const rawPrice = item.totalPrice || item.price || '';
    const costNum = parseRawPriceValue(rawPrice);
    sum += costNum;
    rows.push([
      { kind: 'text', value: item.name, styleIndex: 0 },
      { kind: 'number', value: costNum.toFixed(2), styleIndex: 2 },
      { kind: 'text', value: rawPrice, styleIndex: 0 },
      { kind: 'text', value: item.category, styleIndex: 0 },
    ]);
  }

  const totalCostCell: XlsxCell =
    items.length > 0
      ? {
          kind: 'formula',
          value: `SUM(B2:B${items.length + 1})`,
          cachedValue: sum.toFixed(2),
          styleIndex: 3,
        }
      : { kind: 'number', value: '0.00', styleIndex: 3 };

  rows.push([
    { kind: 'text', value: totalLabel, styleIndex: 4 },
    totalCostCell,
    { kind: 'text', value: '', styleIndex: 4 },
    { kind: 'text', value: '', styleIndex: 4 },
  ]);

  return {
    name: sanitizeSheetTabName(sheetName, 'Calculation'),
    colWidths: [52, 14, 22, 30],
    rows,
  };
}

/**
 * Builds a two-sheet .xlsx workbook:
 *   Sheet 1 ("Calculation")    — every non-excluded item & total included in Recalculated Total
 *   Sheet 2 ("Excluded Items") — items filtered out by shared exclusion rules
 */
export function buildOrderCalculationXlsx(orderData: GroceryOrderData): Uint8Array {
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

  return buildXlsxWorkbook(
    [
      buildBreakdownSheetSpec('Calculation', includedItems, 'Total'),
      buildBreakdownSheetSpec('Excluded Items', excludedItems, 'Excluded Total'),
    ],
    GROCERY_STYLES_XML
  );
}
