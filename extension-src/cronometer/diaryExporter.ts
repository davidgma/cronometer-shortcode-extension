// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer diary scraping, summary text calculation, and OOP
 * exporter writing summary.txt and sanitized offline detail.html (or PDF print).
 */

import { FolderHandleStorePort } from '../infrastructure/folderHandleStore.ts';
import { DirectoryHandleLike } from '../shared/chromeEnv.ts';
import { DETAIL_EXPORT_BASE_STYLE, CUSTOM_RECIPE_SVG, EXERCISE_SVG } from './svgIcons.ts';
import {
  DetailExportFormat,
  DiaryRow,
  DiarySummaryResult,
  MacroTargetsSnapshot,
  MappingsMap,
} from './types.ts';

const MONTH_MAP: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

function formatYyyymmdd(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

/**
 * Resolves a Cronometer header date label ("Today", "Yesterday", "Oct 12", "12 Jan 2026")
 * into a YYYYMMDD file prefix.
 */
export function parseCronometerDateText(rawDateText: string, now: Date = new Date()): string {
  const trimmed = String(rawDateText || '').trim();
  if (!trimmed) return formatYyyymmdd(now);

  const lower = trimmed.toLowerCase();
  if (lower.includes('today')) {
    return formatYyyymmdd(now);
  }
  if (lower.includes('yesterday')) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return formatYyyymmdd(yesterday);
  }
  if (lower.includes('tomorrow')) {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return formatYyyymmdd(tomorrow);
  }

  const match = trimmed.match(/([A-Za-z]+)\s+(\d{1,2})|(\d{1,2})\s+([A-Za-z]+)/);
  if (match) {
    const monthStr = (match[1] ?? match[4] ?? '').toLowerCase();
    const dayNum = Number.parseInt(match[2] ?? match[3] ?? '0', 10);
    if (MONTH_MAP[monthStr] !== undefined && dayNum >= 1 && dayNum <= 31) {
      const yearMatch = trimmed.match(/\b(20\d\d)\b/);
      const year = yearMatch ? Number.parseInt(yearMatch[1], 10) : now.getFullYear();
      const mm = String(MONTH_MAP[monthStr] + 1).padStart(2, '0');
      const dd = String(dayNum).padStart(2, '0');
      return `${year}${mm}${dd}`;
    }
  }

  return formatYyyymmdd(now);
}

const EXTENSION_UI_CONTAINER_SELECTOR =
  '#cronometer-sc-sidebar, #cronometer-sc-toggle, #cronometer-wb-root, [id^="cronometer-sc-"], [id^="cronometer-wb-"]';

/** Reads the active diary date from the Cronometer DOM header. */
export function getCronometerPageDateStr(doc: Document = document, now: Date = new Date()): string {
  const dateEl = doc.querySelector(
    ".diary-date-btn, [data-test='diary-date'], .date-btn, .diary-date"
  );
  let rawDateText = dateEl?.textContent?.trim() ?? '';

  if (!rawDateText) {
    const candidates = Array.from(doc.querySelectorAll('[class*="date"]'));
    const fallbackEl = candidates.find((el) => {
      if (el.closest(EXTENSION_UI_CONTAINER_SELECTOR)) return false;
      const txt = el.textContent?.trim() ?? '';
      return txt.length > 0 && txt.length < 30;
    });
    if (fallbackEl?.textContent) {
      rawDateText = fallbackEl.textContent.trim();
    }
  }

  return parseCronometerDateText(rawDateText, now);
}

/** Applies configured suffix stripping and case-insensitive display name mappings. */
export function normalizeFoodName(
  rawName: string,
  mappings: MappingsMap,
  endings: readonly string[]
): string {
  let cleaned = String(rawName || 'unknown').trim();
  for (const ending of endings) {
    if (ending && cleaned.toLowerCase().endsWith(ending.toLowerCase())) {
      cleaned = cleaned.slice(0, cleaned.length - ending.length);
    }
  }

  if (mappings[cleaned]) {
    return mappings[cleaned];
  }
  const lowerCleaned = cleaned.toLowerCase();
  const matchedKey = Object.keys(mappings).find((k) => k.toLowerCase() === lowerCleaned);
  return matchedKey ? mappings[matchedKey] : cleaned;
}

/**
 * Shared row scraper used by both the full diary Summary and selected-row Water Summary.
 */
export function scrapeDiaryRows(
  selector: string,
  mappings: MappingsMap,
  endings: readonly string[],
  doc: Document = document
): DiaryRow[] {
  const tableRows = doc.querySelectorAll(selector);
  const rows: DiaryRow[] = [];
  let currentMeal = 'unknown';

  for (const row of Array.from(tableRows)) {
    const mealTitleEl = row.querySelector('.diary-group-title');
    if (mealTitleEl?.textContent) {
      currentMeal = mealTitleEl.textContent.trim();
      continue;
    }

    const tds = row.querySelectorAll('td, div.cell');
    if (!tds || tds.length < 5) continue;

    const timeEl = row.querySelector('.diary-time') || tds[0];
    const time = timeEl?.textContent?.trim() || 'unknown';

    const html = row.innerHTML.toLowerCase();
    let type: DiaryRow['type'] = 'food';
    if (html.includes('icon-add-biometric') || html.includes('biometric')) {
      type = 'biometric';
    } else if (
      html.includes('icon-exercise') ||
      html.includes('exercise') ||
      html.includes('-kcal')
    ) {
      type = 'exercise';
    } else if (html.includes('icon-notes') || html.includes('note')) {
      type = 'note';
    }

    const nameDiv = row.querySelector('.diary-description, .food-name') || tds[2];
    const rawName = nameDiv?.textContent?.trim() || 'unknown';
    const name = normalizeFoodName(rawName, mappings, endings);

    const amtDiv = row.querySelector('.amount, .diary-amount') || tds[3];
    let value = Number.parseFloat(amtDiv?.textContent || '') || 0;
    if (value === 0 && amtDiv) {
      const input = amtDiv.querySelector('input');
      if (input?.value) {
        value = Number.parseFloat(input.value) || 0;
      }
    }

    const unitDiv = row.querySelector('.unit, .diary-unit') || tds[4];
    const unit = unitDiv?.textContent?.trim() || 'unknown';

    const calDiv = row.querySelector('.energy, .diary-energy, .calories') || tds[5];
    const calories = Number.parseFloat(calDiv?.textContent || '') || 0;

    rows.push({ meal: currentMeal, time, type, name, value, unit, calories });
  }

  return rows;
}

/** Reads Fat / Carbs / Protein percentages and Saturated Fat from Cronometer's targets panel. */
export function scrapeMacroTargets(doc: Document = document): MacroTargetsSnapshot {
  const getPercent = (className: string): string => {
    const titleDiv = doc.querySelector(`div.${className}.totals-title`);
    const percentDiv = titleDiv?.parentElement?.querySelector('div.totals-percent');
    return percentDiv?.textContent?.trim() || '0%';
  };

  let saturatedFat = '0g';
  const nutrientNames = Array.from(doc.querySelectorAll('div.nutrient-name'));
  const satFatDiv = nutrientNames.find((div) => div.textContent?.includes('Saturated'));
  const parentTd = satFatDiv?.closest('td');
  const valueTd = parentTd?.parentElement?.querySelector('td.targets-table-number');
  if (valueTd?.textContent) {
    saturatedFat = `${valueTd.textContent.trim()}g`;
  }

  return {
    fatPercent: getPercent('fat'),
    carbsPercent: getPercent('carbs'),
    proteinPercent: getPercent('protein'),
    saturatedFat,
  };
}

const KJ_PER_KCAL = 4.184;
const MIN_SCRAPED_ENERGY_TARGET_KCAL = 100;
const MAX_SCRAPED_ENERGY_TARGET_KCAL = 25000;

function normalizeParsedEnergyTargetKcal(rawNumber: string, rawUnit: string): number | null {
  const numeric = Number.parseFloat(String(rawNumber || '').replace(/,/g, ''));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const kcal = rawUnit.toLowerCase() === 'kj' ? numeric / KJ_PER_KCAL : numeric;
  const rounded = Math.round(kcal);
  if (rounded < MIN_SCRAPED_ENERGY_TARGET_KCAL || rounded > MAX_SCRAPED_ENERGY_TARGET_KCAL) {
    return null;
  }
  return rounded;
}

/**
 * Parses the daily calorie target from Cronometer's Diary energy target bar label, e.g.:
 * - "2609 (2503 net) / 2200 kcal" -> 2200
 * - "1,850 / 2,200 kcal" -> 2200
 * - "9205 / 9205 kJ" -> 2200 (converted to kcal)
 */
export function parseEnergyTargetBarText(rawText: string): number | null {
  const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const match = cleaned.match(/\d[\d.,]*(?:\s*\([^)]*\))?\s*\/\s*(\d[\d.,]*)\s*(kcal|kj)\b/i);
  if (!match) return null;
  return normalizeParsedEnergyTargetKcal(match[1], match[2]);
}

/**
 * Parses a standalone energy target value label from Cronometer's Targets and Profiles view, e.g.:
 * - "2200 kcal" -> 2200
 * - "2,200 kcal" -> 2200
 * - "9205 kJ" -> 2200
 */
export function parseEnergyTargetValueText(rawText: string): number | null {
  const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const match = cleaned.match(/(\d[\d.,]*)\s*(kcal|kj)\b/i);
  if (!match) return null;
  return normalizeParsedEnergyTargetKcal(match[1], match[2]);
}

/**
 * Scrapes the daily calorie target (in kcal) from Cronometer's main Diary energy target bar
 * (e.g. `<div class="gwt-Label target-bar-over">2609 (2503 net) / 2200 kcal</div>`).
 */
export function scrapeDiaryCalorieTarget(doc: Document = document): number | null {
  const barEls = Array.from(doc.querySelectorAll('[class*="target-bar"]'));
  for (const el of barEls) {
    const parsed = parseEnergyTargetBarText(el.textContent ?? '');
    if (parsed !== null) return parsed;
  }

  // Fallback for minor Cronometer class renames: inspect concise GWT labels with "/ NNN kcal"
  const labelEls = Array.from(doc.querySelectorAll('.gwt-Label'));
  for (const el of labelEls) {
    const txt = (el.textContent ?? '').trim();
    if (!txt || txt.length > 80 || !txt.includes('/')) continue;
    const parsed = parseEnergyTargetBarText(txt);
    if (parsed !== null) return parsed;
  }

  return null;
}

/**
 * Scrapes the daily calorie target (in kcal) from Cronometer's More -> Targets and Profiles card
 * (e.g. `<div class="gwt-Label fw-semi-bold">Custom Energy Target</div><div class="gwt-Label fw-normal">2200 kcal</div>`).
 */
export function scrapeProfileCalorieTarget(doc: Document = document): number | null {
  const candidates = Array.from(doc.querySelectorAll('.gwt-Label, div'));
  for (const el of candidates) {
    if (el.children.length > 0) continue;
    const label = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!/^(?:custom\s+)?energy\s+target$/i.test(label)) continue;

    const siblingText = el.nextElementSibling?.textContent ?? '';
    const fromSibling = parseEnergyTargetValueText(siblingText);
    if (fromSibling !== null) return fromSibling;

    const parentText = el.parentElement?.textContent ?? '';
    const fromParent = parseEnergyTargetValueText(parentText);
    if (fromParent !== null) return fromParent;
  }

  return null;
}

/** Scrapes Cronometer's daily calorie target from either the Diary target bar or Targets + Profiles. */
export function scrapeCronometerCalorieTarget(doc: Document = document): number | null {
  return scrapeDiaryCalorieTarget(doc) ?? scrapeProfileCalorieTarget(doc);
}

/**
 * Pure summary aggregator producing Cronometer's exact multi-line summary text
 * and numeric totals. Reused by both full Summary and selected-row Water Summary.
 */
export function buildDiarySummary(
  rows: readonly DiaryRow[],
  drinks: readonly string[],
  macros: MacroTargetsSnapshot
): DiarySummaryResult {
  const foodMap = new Map<string, DiaryRow>();
  const normalizedDrinks = new Set(drinks.map((d) => d.trim().toLowerCase()));

  let weightEaten = 0;
  let caloriesEaten = 0;
  let totalExercise = 0;

  for (const row of rows) {
    if (row.type === 'food') {
      const isNegativeAdj = row.name.toLowerCase().startsWith('negative adj');
      caloriesEaten += isNegativeAdj ? -row.calories : row.calories;

      const skipWeight = normalizedDrinks.has(row.name.trim().toLowerCase());
      if (!skipWeight && (row.unit === 'g' || row.unit === 'ml' || row.unit === 'L')) {
        const multiplier = row.unit === 'L' ? 1000 : 1;
        const delta = row.value * multiplier;
        weightEaten += isNegativeAdj ? -delta : delta;
      }

      const key = `${row.name}|${row.time}|${row.unit}`;
      const existing = foodMap.get(key);
      if (!existing) {
        foodMap.set(key, { ...row });
      } else {
        existing.value += row.value;
        existing.calories += row.calories;
      }
    } else if (row.type === 'exercise') {
      totalExercise += row.calories * -1;
    }
  }

  const finalFoods = Array.from(foodMap.values()).sort((a, b) => {
    if (a.time < b.time) return -1;
    if (a.time > b.time) return 1;
    const lowerA = a.name.toLowerCase();
    const lowerB = b.name.toLowerCase();
    if (lowerA < lowerB) return -1;
    if (lowerA > lowerB) return 1;
    return 0;
  });

  const lines: string[] = finalFoods.map(
    (f) => `${f.name} (${f.value}${f.unit} ${f.time} )`
  );

  const kcalPerG = weightEaten > 0 ? (caloriesEaten / weightEaten).toFixed(1) : '0.0';
  const netCalories = caloriesEaten - totalExercise;

  lines.push(`Weight eaten: ${Math.round(weightEaten)} g`);
  lines.push(`Calories eaten: ${Math.round(caloriesEaten)} kCal`);
  lines.push(`kcal/g: ${kcalPerG}`);
  lines.push(`Total exercise: ${Math.round(totalExercise)} kCal`);
  lines.push(`Net calories: ${Math.round(netCalories)} kCal`);
  lines.push(
    `Fat ${macros.fatPercent}, Carbs ${macros.carbsPercent}, Protein ${macros.proteinPercent}`
  );
  lines.push(`Saturated fat: ${macros.saturatedFat}`);

  return {
    text: lines.join('\n'),
    weightEaten,
    caloriesEaten,
    totalExercise,
    netCalories,
    groupedFoodCount: finalFoods.length,
  };
}

export interface DetailExportHooks {
  hideOverlayForCapture(): void;
  restoreOverlayAfterCapture(): void;
}

const UNSAFE_URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction']);
const UNSAFE_URI_SCHEME_RE = /^\s*(?:javascript|vbscript|data\s*:\s*text\/html)/i;

/** Escapes closing `</style` sequences so inlined CSS rules cannot break out of a `<style>` tag. */
export function sanitizeInlineCssText(css: string): string {
  return String(css || '').replace(/<\/style/gi, '<\\/style');
}

/** Validates an external stylesheet href (HTTPS only) and returns an escaped `<link>` tag or null. */
export function buildSafeStylesheetLinkTag(href: string): string | null {
  if (typeof href !== 'string' || !href.trim()) return null;
  try {
    const parsed = new URL(href.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null;
    }
    const escaped = parsed
      .toString()
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return `<link rel="stylesheet" href="${escaped}">`;
  } catch {
    return null;
  }
}

/** Removes inline `on*` event handlers and unsafe `javascript:`/`vbscript:`/`data:text/html` URL attributes. */
export function stripUnsafeDomAttributes(root: Element): void {
  const nodes: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of nodes) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if (UNSAFE_URL_ATTRS.has(name) && UNSAFE_URI_SCHEME_RE.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

/**
 * Handles writing `${dateStr} summary.txt` and `${dateStr} detail.html` (or PDF print)
 * to the user's selected local directory via FolderHandleStorePort.
 */
export class CronometerDetailExporter {
  private readonly folderStore: FolderHandleStorePort;

  constructor(folderStore: FolderHandleStorePort) {
    this.folderStore = folderStore;
  }

  public async writeSummaryFiles(params: {
    summaryText: string;
    dateStr: string;
    handle: DirectoryHandleLike;
    detailFormat: DetailExportFormat;
    hooks: DetailExportHooks;
  }): Promise<{ summaryFileName: string; detailFileName?: string }> {
    const { summaryText, dateStr, handle, detailFormat, hooks } = params;
    const summaryFileName = `${dateStr} summary.txt`;
    await this.folderStore.writeFile(handle, summaryFileName, summaryText);

    if (detailFormat === 'pdf') {
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      window.print();
      return { summaryFileName };
    }

    const detailFileName = `${dateStr} detail.html`;
    const html = await this.captureSanitizedDetailHtml(hooks);
    await this.folderStore.writeFile(handle, detailFileName, html);
    return { summaryFileName, detailFileName };
  }

  private async captureSanitizedDetailHtml(hooks: DetailExportHooks): Promise<string> {
    hooks.hideOverlayForCapture();
    await new Promise((resolve) => window.setTimeout(resolve, 150));

    try {
      const clone = document.documentElement.cloneNode(true) as HTMLElement;

      clone
        .querySelectorAll('script, iframe, object, embed, base, meta[http-equiv="refresh"]')
        .forEach((el) => el.remove());

      const removeSelectors = [
        '.calendar-sidebar',
        "[class*='calendar-sidebar']",
        '#navigation',
        'nav#sidebar',
        '#sidebar',
        '#cronometer-sc-sidebar',
        '#cronometer-sc-toggle',
        "[id^='cronometer-sc-']",
        "[class*='cronometer-sc-']",
        '#cronometer-wb-root',
        "[id^='cronometer-wb-']",
        "[class*='cronometer-wb-']",
      ];
      clone.querySelectorAll(removeSelectors.join(', ')).forEach((el) => el.remove());
      stripUnsafeDomAttributes(clone);

      // Strip transient toast elements without touching legitimate diary containers
      clone.querySelectorAll('body > div, div').forEach((div) => {
        const htmlDiv = div as HTMLElement;
        if (
          htmlDiv.style &&
          (htmlDiv.style.position === 'fixed' || htmlDiv.style.zIndex === '1000000')
        ) {
          htmlDiv.remove();
        }
      });

      // Exclude the energy summary card and its immediate wrapper container
      clone.querySelectorAll(".energy-summary, [class*='energy-summary']").forEach((el) => {
        const parent = el.parentElement;
        const parentTag = parent?.tagName.toLowerCase();
        if (parent && parent !== clone && parentTag !== 'body' && parentTag !== 'html') {
          parent.remove();
        } else {
          el.remove();
        }
      });

      const iconClassesToRemove = [
        'icon-check-circle',
        'icon-chevron-left',
        'icon-calendar',
        'icon-chevron-right',
        'icon-chevron-down',
        'icon-question-circle',
      ];
      for (const cls of iconClassesToRemove) {
        clone.querySelectorAll(`[class*='${cls}']`).forEach((el) => el.remove());
      }

      // Inject offline green fork-and-knife SVG for custom recipes
      clone
        .querySelectorAll(
          ".icon-custom-recipe, [class*='icon-custom-recipe'], .icon-recipe, [class*='icon-recipe']"
        )
        .forEach((el) => {
          const htmlEl = el as HTMLElement;
          htmlEl.innerHTML = CUSTOM_RECIPE_SVG;
          htmlEl.style.display = 'inline-block';
          htmlEl.style.width = '16px';
          htmlEl.style.height = '16px';
          htmlEl.style.verticalAlign = 'middle';
        });

      // Inject offline cyan running-figure SVG for exercise entries
      clone
        .querySelectorAll(
          ".icon-exercise, [class*='icon-exercise'], [class*='icon-add-exercise']"
        )
        .forEach((el) => {
          const htmlEl = el as HTMLElement;
          htmlEl.innerHTML = EXERCISE_SVG;
          htmlEl.style.display = 'inline-block';
          htmlEl.style.width = '16px';
          htmlEl.style.height = '16px';
          htmlEl.style.verticalAlign = 'middle';
        });

      const mainApp = clone.querySelector<HTMLElement>('main#cronometerApp, #cronometerApp, main');
      if (mainApp) {
        mainApp.style.maxWidth = '900px';
        mainApp.style.marginLeft = 'auto';
        mainApp.style.marginRight = 'auto';
        mainApp.style.width = '100%';
      }

      const cloneBody = clone.querySelector('body');
      if (cloneBody) {
        cloneBody.style.marginLeft = '0px';
        cloneBody.style.marginRight = '0px';
        cloneBody.style.width = '100%';
      }

      const stylesChunks: string[] = [DETAIL_EXPORT_BASE_STYLE];
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          if (sheet.cssRules) {
            const rules = Array.from(sheet.cssRules)
              .map((r) => r.cssText)
              .join('\n');
            stylesChunks.push(`<style>${sanitizeInlineCssText(rules)}</style>`);
          }
        } catch {
          // Cross-origin stylesheets throw SecurityError on cssRules access; preserve safe HTTPS link
          if (sheet.href) {
            const linkTag = buildSafeStylesheetLinkTag(sheet.href);
            if (linkTag) {
              stylesChunks.push(linkTag);
            }
          }
        }
      }

      let head = clone.querySelector('head');
      if (!head) {
        head = document.createElement('head');
        clone.insertBefore(head, clone.firstChild);
      }

      const existingMeta = head.querySelector('meta[charset]');
      if (existingMeta) existingMeta.remove();
      head.insertAdjacentHTML('afterbegin', '<meta charset="utf-8">\n');
      head.insertAdjacentHTML('beforeend', stylesChunks.join('\n'));

      return `<!DOCTYPE html>\n${clone.outerHTML}`;
    } finally {
      hooks.restoreOverlayAfterCapture();
    }
  }
}
