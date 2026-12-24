// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure price parsing (including pence-to-pounds conversion) and order
 * total recalculation shared by Waitrose, Ocado, and .xlsx reconciliation exports.
 */

export interface PricedItemLike {
  price?: string;
  totalPrice?: string;
}

/**
 * Parses a scraped price string into a numeric pound value.
 * Converts pence-denominated values (e.g. "57p", "57 p", "57p each") into
 * pounds by dividing by 100 so "57p" evaluates to 0.57 rather than 57.
 */
export function parseRawPriceValue(rawPrice: string | undefined | null): number {
  const str = String(rawPrice ?? '').trim();
  if (!str) return 0;

  // Explicit currency symbol (e.g. "£3.50", "£0.57") parses directly as pounds
  const currencyMatch = str.match(/[£$€]\s*(\d+(?:\.\d+)?)/);
  if (currencyMatch) {
    return parseFloat(currencyMatch[1]) || 0;
  }

  // Pence values without a currency symbol (e.g. "57p", "57 p") divide by 100
  const penceMatch = str.match(/(\d+(?:\.\d+)?)\s*p\b/i);
  if (penceMatch) {
    return (parseFloat(penceMatch[1]) || 0) / 100;
  }

  return parseFloat(str.replace(/[^0-9.]/g, '')) || 0;
}

/** Sums non-excluded item prices and formats the total with currency symbol. */
export function recalculateTotalCost(items: readonly PricedItemLike[]): string {
  let currencySymbol = '£';
  let sum = 0;

  for (const item of items) {
    const rawPrice = item.totalPrice || item.price || '';
    const symMatch = rawPrice.match(/^[^\d\s]/);
    if (symMatch) currencySymbol = symMatch[0];
    sum += parseRawPriceValue(rawPrice);
  }

  return `${currencySymbol}${sum.toFixed(2)}`;
}
