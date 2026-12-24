// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure wildcard exclusion matching and case-insensitive deduplication
 * shared across Cronometer, Waitrose, Ocado, and background migrations.
 */

export const DEFAULT_EXCLUSIONS: readonly string[] = [
  '*toilet roll*',
  '*toilet block*',
  '*sanitary*',
  '*kitchen roll*',
];

/**
 * Merges one or more wildcard pattern lists without duplicates.
 * Compares trimmed lowercase keys while preserving original casing and first-seen order.
 */
export function mergeUniqueExclusions(...lists: Array<unknown>): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(trimmed);
      }
    }
  }
  return merged;
}

/**
 * Tests whether a product name matches any case-insensitive wildcard rule.
 * Supports '*' wildcards; rules without '*' perform a substring match.
 */
export function isTermExcluded(productName: string, terms: readonly string[]): boolean {
  if (!productName || !terms || terms.length === 0) return false;
  const lowerName = productName.toLowerCase().trim();

  return terms.some((rawTerm) => {
    if (!rawTerm || !rawTerm.trim()) return false;
    const term = rawTerm.trim().toLowerCase();
    if (!term.includes('*')) {
      return lowerName.includes(term);
    }
    const escapedParts = term
      .split('*')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = `^${escapedParts.join('.*')}$`;
    try {
      return new RegExp(pattern, 'i').test(lowerName);
    } catch {
      return lowerName.includes(term.replace(/\*/g, ''));
    }
  });
}
