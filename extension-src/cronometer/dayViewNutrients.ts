// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure HTML and CSS renderers for the Day View compact per-group
 * Nutrient Cards (Carbohydrates, Lipids, Vitamins, Protein, Minerals) displayed
 * beneath the Day Summary section.
 * Docs:
 * - CSS Flexible Box Layout: https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_flexible_box_layout
 * - HTML Tables: https://developer.mozilla.org/en-US/docs/Web/HTML/Element/table
 */

import { escapeHtml } from '../shared/validation.ts';
import {
  ComputedNutrientGroupCard,
  ComputedNutrientRow,
  DayNutrientsComputation,
  formatNutrientPercent,
  formatNutrientQuantity,
} from './nutrientEngine.ts';

export interface DayViewNutrientsState {
  loading: boolean;
  fetchingCount?: number;
  computation: DayNutrientsComputation | null;
  error?: string;
  servingsUnavailable?: boolean;
}

/** Generates Light/Dark CSS for the compact Day View Nutrient Cards section. */
export function buildDayViewNutrientsCss(): string {
  return `
    #cronometer-wb-day-view {
      --dv-bar-track: #e2e8f0;
      --dv-bar-under: #94a3b8;
      --dv-bar-met: #16a34a;
      --dv-bar-over: #dc2626;
      --dv-bar-empty-border: #cbd5e1;
    }

    #cronometer-wb-day-view[data-theme="dark"] {
      --dv-bar-track: #1e293b;
      --dv-bar-under: #64748b;
      --dv-bar-met: #22c55e;
      --dv-bar-over: #ef4444;
      --dv-bar-empty-border: #334155;
    }

    .sc-dv-nutrients-wrap {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 14px;
      padding: 12px;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-nutrient-card {
      flex: 0 0 auto;
      width: fit-content;
      max-width: 100%;
      overflow-x: auto;
      border: 1px solid var(--dv-border-strong);
      border-radius: 7px;
      background-color: var(--dv-surface);
      box-sizing: border-box;
    }

    .sc-dv-nutrient-card-head {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border);
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .sc-dv-nutrient-card-count {
      font-size: 11px;
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-nutrient-table {
      width: auto;
      border-collapse: collapse;
      font-size: 11.5px;
      line-height: 1.35;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-nutrient-table tbody tr {
      border-bottom: 1px solid var(--dv-border);
      transition: background-color 0.1s ease;
    }

    .sc-dv-nutrient-table tbody tr:last-child {
      border-bottom: none;
    }

    .sc-dv-nutrient-table tbody tr:hover {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-nut-name {
      white-space: nowrap;
      padding: 4px 10px 4px 10px;
      color: var(--dv-text);
    }

    .sc-dv-nut-name.is-root {
      font-weight: 600;
      color: var(--dv-text-strong);
    }

    .sc-dv-nut-qty {
      white-space: nowrap;
      text-align: right;
      padding: 4px 8px;
      color: var(--dv-text-strong);
      font-weight: 500;
    }

    .sc-dv-nut-unit {
      color: var(--dv-muted);
      font-weight: 400;
    }

    .sc-dv-nut-bar-cell {
      padding: 4px 6px;
      vertical-align: middle;
    }

    .sc-dv-nut-bar-track {
      width: 66px;
      height: 9px;
      border-radius: 999px;
      background-color: var(--dv-bar-track);
      overflow: hidden;
      box-sizing: border-box;
    }

    .sc-dv-nut-bar-track.is-no-target {
      background-color: transparent;
      border: 1px dashed var(--dv-bar-empty-border);
    }

    .sc-dv-nut-bar-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.16s ease;
    }

    .sc-dv-nut-bar-fill.is-under {
      background-color: var(--dv-bar-under);
    }

    .sc-dv-nut-bar-fill.is-met {
      background-color: var(--dv-bar-met);
    }

    .sc-dv-nut-bar-fill.is-over {
      background-color: var(--dv-bar-over);
    }

    .sc-dv-nut-pct {
      white-space: nowrap;
      text-align: right;
      padding: 4px 10px 4px 6px;
      font-weight: 600;
      min-width: 36px;
    }

    .sc-dv-nut-pct.is-under {
      color: var(--dv-muted);
    }

    .sc-dv-nut-pct.is-met {
      color: var(--dv-green);
    }

    .sc-dv-nut-pct.is-over {
      color: var(--dv-red);
    }

    .sc-dv-nut-pct.is-no-target {
      color: var(--dv-muted);
      font-weight: 500;
    }
  `;
}

function buildRowTooltip(row: ComputedNutrientRow): string {
  const parts = [`${row.name}: ${formatNutrientQuantity(row.amount)} ${row.unit}`];
  if (row.rda !== null) {
    parts.push(`RDA ${formatNutrientQuantity(row.rda)} ${row.unit}`);
  }
  if (row.max !== null) {
    parts.push(`Max ${formatNutrientQuantity(row.max)} ${row.unit}`);
  }
  if (row.percentRda !== null) {
    parts.push(`${Math.round(row.percentRda)}% of RDA`);
  }
  return parts.join(' · ');
}

function mapStatusClass(status: ComputedNutrientRow['status']): string {
  if (status === 'met') return 'is-met';
  if (status === 'overMax') return 'is-over';
  if (status === 'noTarget') return 'is-no-target';
  return 'is-under';
}

function buildNutrientRowHtml(row: ComputedNutrientRow): string {
  const statusCls = mapStatusClass(row.status);
  const indentPx = 10 + row.indent * 12;
  const nameCls = row.indent === 0 ? 'sc-dv-nut-name is-root' : 'sc-dv-nut-name';
  const clampedBar = Math.max(0, Math.min(100, Math.round(row.barPercent)));
  const tooltip = buildRowTooltip(row);
  const trackCls =
    row.status === 'noTarget'
      ? 'sc-dv-nut-bar-track is-no-target'
      : 'sc-dv-nut-bar-track';
  const fillHtml =
    row.status === 'noTarget'
      ? ''
      : `<div class="sc-dv-nut-bar-fill ${statusCls}" style="width: ${clampedBar}%;"></div>`;

  return `
    <tr title="${escapeHtml(tooltip)}" data-dv-nutrient-row="${escapeHtml(row.key)}">
      <td class="${nameCls}" style="padding-left: ${indentPx}px;">${escapeHtml(row.name)}</td>
      <td class="sc-dv-nut-qty">${escapeHtml(formatNutrientQuantity(row.amount))} <span class="sc-dv-nut-unit">${escapeHtml(row.unit)}</span></td>
      <td class="sc-dv-nut-bar-cell">
        <div class="${trackCls}" aria-hidden="true">${fillHtml}</div>
      </td>
      <td class="sc-dv-nut-pct ${statusCls}">${escapeHtml(formatNutrientPercent(row.percentRda))}</td>
    </tr>
  `;
}

function buildGroupCardHtml(card: ComputedNutrientGroupCard): string {
  const rowsHtml = card.rows.map((row) => buildNutrientRowHtml(row)).join('');
  return `
    <div class="sc-dv-nutrient-card" data-dv-nutrient-group="${escapeHtml(card.id)}">
      <div class="sc-dv-nutrient-card-head">
        <span>${escapeHtml(card.label)}</span>
        <span class="sc-dv-nutrient-card-count">${card.rows.length}</span>
      </div>
      <table class="sc-dv-nutrient-table">
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  `;
}

/**
 * Renders the full Day View Nutrients section below Summary, containing up to
 * five compact per-group cards (Carbohydrates, Lipids, Vitamins, Protein, Minerals).
 */
export function buildDayViewNutrientsSectionHtml(
  state: DayViewNutrientsState | null,
  hasFoods: boolean
): string {
  if (!hasFoods && !state?.loading && !state?.computation?.servingCount) {
    return '';
  }

  let hintText = '';
  if (state?.loading) {
    hintText =
      state.fetchingCount && state.fetchingCount > 0
        ? `Fetching ${state.fetchingCount} ${state.fetchingCount === 1 ? 'food' : 'foods'}…`
        : 'Calculating nutrients…';
  } else if (state?.computation) {
    const missing = state.computation.missingFoodIds.length;
    if (missing > 0) {
      hintText = `${missing} ${missing === 1 ? 'food' : 'foods'} unavailable from Cronometer food API`;
    }
  }

  let bodyHtml = '';
  if (state?.error) {
    bodyHtml = `<div class="sc-dv-empty">${escapeHtml(state.error)}</div>`;
  } else if (state?.loading && !state.computation) {
    bodyHtml = `<div class="sc-dv-empty">${escapeHtml(hintText || 'Calculating nutrients…')}</div>`;
  } else if (state?.servingsUnavailable) {
    bodyHtml =
      '<div class="sc-dv-empty">Nutrient details are not loaded for this day yet. Click Refresh to fetch serving data from Cronometer.</div>';
  } else if (!state?.computation) {
    bodyHtml = '<div class="sc-dv-empty">Calculating nutrients from diary servings…</div>';
  } else if (state.computation.groups.length === 0) {
    bodyHtml =
      '<div class="sc-dv-empty">No nutrients are enabled. Open Preferences → Nutrients to choose which nutrients to display.</div>';
  } else {
    const cardsHtml = state.computation.groups.map((group) => buildGroupCardHtml(group)).join('');
    bodyHtml = `<div class="sc-dv-nutrients-wrap">${cardsHtml}</div>`;
  }

  return `
    <section class="sc-dv-section" aria-label="Nutrients">
      <div class="sc-dv-toolbar">
        <div class="sc-dv-section-heading">
          <span>Nutrients</span>
          ${hintText ? `<span class="sc-dv-count-hint">${escapeHtml(hintText)}</span>` : ''}
        </div>
        <div class="sc-dv-toolbar-controls">
          <button
            type="button"
            class="sc-dv-btn sc-dv-btn-sm"
            data-dv-action="open-nutrient-prefs"
            title="Configure displayed nutrients, RDAs, and maximums"
          >Configure</button>
        </div>
      </div>
      ${bodyHtml}
    </section>
  `;
}
