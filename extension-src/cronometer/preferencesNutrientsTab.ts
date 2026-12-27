// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Modular Preferences -> Nutrients sub-tab controller for configuring
 * which nutrients appear in the Day View nutrient cards, their RDA and Maximum
 * targets, importing live settings from Cronometer's Nutrient Targets page,
 * and clearing the cached food nutrient store.
 * Docs:
 * - MDN HTMLInputElement: https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement
 * - MDN Document.querySelectorAll: https://developer.mozilla.org/en-US/docs/Web/API/Document/querySelectorAll
 */

import { H2BridgeStatusSnapshot } from '../infrastructure/h2BridgeClient.ts';
import { escapeHtml } from '../shared/validation.ts';
import { scrapeCronometerCalorieTarget } from './diaryExporter.ts';
import {
  areDayViewNutrientsDefault,
  cloneDayViewNutrients,
  countEnabledNutrients,
  createDefaultDayViewNutrients,
  createDefaultNutrientGroupOrder,
  formatNutrientLimitInput,
  getNutrientsByGroup,
  getOrderedNutrientGroups,
  isNutrientGroupOrderDefault,
  moveNutrientGroupInOrder,
  NUTRIENT_CATALOG,
  NutrientCatalogEntry,
  parseOptionalNutrientLimit,
  scrapeCronometerNutrientTargets,
} from './nutrientCatalog.ts';
import {
  MAX_DAILY_CALORIE_TARGET_KCAL,
  MIN_DAILY_CALORIE_TARGET_KCAL,
  normalizeOptionalCalorieTarget,
} from './preferencesSchema.ts';
import { DayViewNutrientPreferences, NutrientGroupId, ThemeMode } from './types.ts';

export interface NutrientsTabPalette {
  surface: string;
  headerBg: string;
  cardBg: string;
  codeBg: string;
  border: string;
  textPrimary: string;
  textMuted: string;
  accentGreen: string;
  accentBlue: string;
  accentRed: string;
  btnSecondaryBg: string;
  btnSecondaryText: string;
  toggleBg: string;
  toggleBorder: string;
}

export interface NutrientsTabRenderContext {
  theme: ThemeMode;
  nutrients: DayViewNutrientPreferences;
  groupOrder: NutrientGroupId[];
  dailyCalorieTargetOverride: number | null;
  detectedCalorieTargetKcal: number | null;
  googleSheetsExportFolderPath: string;
  googleSheetsExportFolderId: string;
  h2Status: H2BridgeStatusSnapshot;
  palette: NutrientsTabPalette;
  nutrientCacheCount: number;
}

export interface NutrientsTabCallbacks {
  onUpdateNutrientsDraft(next: DayViewNutrientPreferences, rerender: boolean): void;
  onUpdateGroupOrder(nextOrder: NutrientGroupId[]): void;
  onUpdateCalorieTargetOverride(next: number | null, rerender: boolean): void;
  onDetectedCalorieTarget?(kcal: number): void;
  onChooseGoogleSheetsFolder?(): Promise<{ folderPath: string; folderId: string } | null>;
  onClearGoogleSheetsFolder(): void;
  onClearNutrientCache(): Promise<number>;
  onStatusBanner(text: string, tone: 'success' | 'error' | 'info'): void;
  onRequestRerender(): void;
}

type GroupFilter = 'all' | NutrientGroupId;

export class PreferencesNutrientsTab {
  private selectedGroup: GroupFilter = 'all';
  private searchQuery = '';
  private showVisibleOnly = false;
  private cacheClearing = false;

  public buildHtml(ctx: NutrientsTabRenderContext): string {
    const { nutrients, groupOrder, palette, theme } = ctx;
    const orderedGroups = getOrderedNutrientGroups(groupOrder);
    const totalCount = NUTRIENT_CATALOG.length;
    const totalEnabled = countEnabledNutrients(nutrients);
    const isDefault = areDayViewNutrientsDefault(nutrients);
    const isOrderDefault = isNutrientGroupOrderDefault(groupOrder);

    const cardOrderChipsHtml = orderedGroups
      .map((group, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === orderedGroups.length - 1;
        return `
          <div style="
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 8px;
            border: 1px solid ${palette.border};
            border-radius: 6px;
            background: ${palette.surface};
            font-size: 12px;
            color: ${palette.textPrimary};
          ">
            <span style="font-size: 11px; font-weight: 600; color: ${palette.textMuted};">${idx + 1}.</span>
            <span style="font-weight: 500;">${escapeHtml(group.label)}</span>
            <span style="display: inline-flex; gap: 2px; margin-left: 2px;">
              <button
                type="button"
                data-nutrient-order-move="${group.id}"
                data-nutrient-order-delta="-1"
                title="Move ${escapeHtml(group.label)} earlier"
                ${isFirst ? 'disabled' : ''}
                style="
                  padding: 1px 5px;
                  border: 1px solid ${palette.border};
                  border-radius: 4px;
                  background: ${palette.btnSecondaryBg};
                  color: ${palette.btnSecondaryText};
                  font-size: 11px;
                  line-height: 1.2;
                  cursor: ${isFirst ? 'not-allowed' : 'pointer'};
                  opacity: ${isFirst ? '0.4' : '1'};
                "
              >←</button>
              <button
                type="button"
                data-nutrient-order-move="${group.id}"
                data-nutrient-order-delta="1"
                title="Move ${escapeHtml(group.label)} later"
                ${isLast ? 'disabled' : ''}
                style="
                  padding: 1px 5px;
                  border: 1px solid ${palette.border};
                  border-radius: 4px;
                  background: ${palette.btnSecondaryBg};
                  color: ${palette.btnSecondaryText};
                  font-size: 11px;
                  line-height: 1.2;
                  cursor: ${isLast ? 'not-allowed' : 'pointer'};
                  opacity: ${isLast ? '0.4' : '1'};
                "
              >→</button>
            </span>
          </div>
        `;
      })
      .join('');

    const groupFilterButtonsHtml = [
      { id: 'all' as GroupFilter, label: `All (${totalEnabled}/${totalCount})` },
      ...orderedGroups.map((group) => {
        const items = getNutrientsByGroup(group.id);
        const enabled = countEnabledNutrients(nutrients, group.id);
        return {
          id: group.id as GroupFilter,
          label: `${group.label} (${enabled}/${items.length})`,
        };
      }),
    ]
      .map((tab) => {
        const active = this.selectedGroup === tab.id;
        return `
          <button
            type="button"
            data-nutrient-group-filter="${tab.id}"
            style="
              padding: 5px 10px;
              border: 1px solid ${active ? palette.accentBlue : palette.border};
              border-radius: 6px;
              background: ${active ? palette.accentBlue : palette.btnSecondaryBg};
              color: ${active ? '#ffffff' : palette.btnSecondaryText};
              font-size: 11.5px;
              font-weight: ${active ? '600' : '500'};
              cursor: pointer;
              white-space: nowrap;
            "
          >${escapeHtml(tab.label)}</button>
        `;
      })
      .join('');

    const groupsToRender =
      this.selectedGroup === 'all'
        ? orderedGroups
        : orderedGroups.filter((g) => g.id === this.selectedGroup);

    const normalizedQuery = this.searchQuery.trim().toLowerCase();
    const cardsHtml = groupsToRender
      .map((group) =>
        this.buildGroupCardHtml(group.id, group.label, nutrients, normalizedQuery, theme, palette)
      )
      .filter(Boolean)
      .join('');

    const cacheBtnLabel = this.cacheClearing
      ? 'Clearing cache…'
      : ctx.nutrientCacheCount > 0
        ? `Clear nutrient cache (${ctx.nutrientCacheCount})`
        : 'Clear nutrient cache';

    const gdriveConnected =
      ctx.h2Status.connected && ctx.h2Status.connectedCloudDrives.includes('gdrive');
    const directConvertReady =
      gdriveConnected &&
      ctx.h2Status.capabilities.googleDriveConvert === true &&
      ctx.h2Status.accessMode !== 'readonly';
    const hasCustomFolder = Boolean(
      ctx.googleSheetsExportFolderPath || ctx.googleSheetsExportFolderId
    );
    const folderSummaryText = ctx.googleSheetsExportFolderPath
      ? `Google Drive / ${ctx.googleSheetsExportFolderPath}`
      : ctx.googleSheetsExportFolderId
        ? `Google Drive folder (${ctx.googleSheetsExportFolderId})`
        : 'Google Drive root (default)';
    const sheetsStatusText = directConvertReady
      ? `Direct in-memory .xlsx → Google Sheet conversion ready (Clockie H2 v${ctx.h2Status.negotiatedVersion || '1.8'})`
      : gdriveConnected && ctx.h2Status.accessMode === 'readonly'
        ? 'Clockie H2 is in read-only mode — Create in Google Sheets will open this folder and copy TSV to paste.'
        : gdriveConnected
          ? `Clockie H2 v${ctx.h2Status.negotiatedVersion || '1.7'} connected — Create in Google Sheets opens this folder and copies TSV to paste. Upgrade H2 to v1.8 for one-click populated sheets.`
          : 'Connect Google Drive in Clockie H2 to choose a target folder (otherwise exports open sheets.new with TSV copied).';
    const sheetsStatusColor = directConvertReady
      ? palette.accentGreen
      : gdriveConnected
        ? palette.accentBlue
        : palette.textMuted;

    const detectedTargetText =
      ctx.detectedCalorieTargetKcal !== null
        ? `Auto-detected from Cronometer: ${ctx.detectedCalorieTargetKcal.toLocaleString()} kcal`
        : 'Not detected yet — open Cronometer Diary or More → Targets + Profile to detect automatically.';
    const hasCalorieOverride = ctx.dailyCalorieTargetOverride !== null;
    const calorieOverrideInputValue =
      ctx.dailyCalorieTargetOverride !== null ? String(ctx.dailyCalorieTargetOverride) : '';

    return `
      <div style="max-width: 1040px; width: 100%; display: flex; flex-direction: column; gap: 14px;">
        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
          <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px;">
            <div style="flex: 1 1 300px; min-width: 0;">
              <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Day View Nutrient Targets</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
                Choose which nutrients appear in the Day View nutrient cards, along with each nutrient's Daily Target (RDA), Maximum limit, and card order. Included in Preferences JSON export and import.
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0;">
              <button
                type="button"
                id="sc-nutrients-import-cronometer"
                title="Reads Visible, Daily Target, Maximum, Units, and Energy Target from Cronometer"
                style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer;"
              >Import from Cronometer</button>
              <button
                type="button"
                id="sc-nutrients-reset-defaults"
                ${isDefault ? 'disabled' : ''}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 11px; font-size: 12px; font-weight: 500; cursor: ${isDefault ? 'not-allowed' : 'pointer'}; opacity: ${isDefault ? '0.55' : '1'};"
              >Reset defaults</button>
              <button
                type="button"
                id="sc-nutrients-clear-cache"
                ${this.cacheClearing ? 'disabled' : ''}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 11px; font-size: 12px; font-weight: 500; cursor: ${this.cacheClearing ? 'not-allowed' : 'pointer'}; opacity: ${this.cacheClearing ? '0.6' : '1'};"
              >${escapeHtml(cacheBtnLabel)}</button>
            </div>
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-direction: column; gap: 7px;">
            <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
              <div style="font-size: 12px; font-weight: 600; color: ${palette.textPrimary};">
                Card display order
                <span style="font-weight: 400; color: ${palette.textMuted}; margin-left: 6px;">Controls the order of the 5 nutrient cards in Day View</span>
              </div>
              <button
                type="button"
                id="sc-nutrients-reset-order"
                ${isOrderDefault ? 'disabled' : ''}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 500; cursor: ${isOrderDefault ? 'not-allowed' : 'pointer'}; opacity: ${isOrderDefault ? '0.55' : '1'};"
              >Reset order</button>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
              ${cardOrderChipsHtml}
            </div>
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
              ${groupFilterButtonsHtml}
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px;">
              <input
                type="text"
                id="sc-nutrients-search"
                value="${escapeHtml(this.searchQuery)}"
                placeholder="Filter nutrients…"
                style="width: 185px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 9px; font-size: 12px; outline: none;"
              />
              <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: ${palette.textPrimary}; cursor: pointer; white-space: nowrap;">
                <input type="checkbox" id="sc-nutrients-visible-only" ${this.showVisibleOnly ? 'checked' : ''} style="cursor: pointer;" />
                <span>Visible only</span>
              </label>
            </div>
          </div>
        </div>

        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
            <div style="flex: 1 1 280px; min-width: 0;">
              <div style="font-size: 13.5px; font-weight: 600; color: ${palette.textPrimary};">Daily Calorie Target</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
                Used as the denominator for the Day View summary percentage (Net calories ÷ Daily target). Leave override blank to use the live target detected from Cronometer.
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0;">
              <label for="sc-nutrients-calorie-target-override" style="font-size: 12px; color: ${palette.textMuted};">Override (kcal):</label>
              <input
                type="number"
                id="sc-nutrients-calorie-target-override"
                min="${MIN_DAILY_CALORIE_TARGET_KCAL}"
                max="${MAX_DAILY_CALORIE_TARGET_KCAL}"
                step="1"
                placeholder="Auto"
                value="${escapeHtml(calorieOverrideInputValue)}"
                style="width: 104px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 8px; font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; outline: none;"
              />
              <button
                type="button"
                id="sc-nutrients-calorie-target-clear"
                ${hasCalorieOverride ? '' : 'disabled'}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 500; cursor: ${hasCalorieOverride ? 'pointer' : 'not-allowed'}; opacity: ${hasCalorieOverride ? '1' : '0.55'};"
              >Clear</button>
            </div>
          </div>
          <div style="font-size: 12px; color: ${ctx.detectedCalorieTargetKcal !== null ? palette.accentGreen : palette.textMuted};">
            ${escapeHtml(detectedTargetText)}
          </div>
        </div>

        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px;">
            <div style="flex: 1 1 300px; min-width: 0;">
              <div style="font-size: 13.5px; font-weight: 600; color: ${palette.textPrimary};">Google Sheets Export Folder</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
                Choose the Google Drive folder used when clicking <strong>Create in Google Sheets</strong> from a nutrient breakdown modal or spreadsheet tab.
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0;">
              <button
                type="button"
                id="sc-nutrients-choose-gsheets-folder"
                ${gdriveConnected ? '' : 'disabled'}
                title="${gdriveConnected ? 'Browse Google Drive folders via Clockie H2 Bridge' : 'Connect Google Drive in Clockie H2 first'}"
                style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: ${gdriveConnected ? 'pointer' : 'not-allowed'}; opacity: ${gdriveConnected ? '1' : '0.55'};"
              >Choose folder</button>
              <button
                type="button"
                id="sc-nutrients-clear-gsheets-folder"
                ${hasCustomFolder ? '' : 'disabled'}
                style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 11px; font-size: 12px; font-weight: 500; cursor: ${hasCustomFolder ? 'pointer' : 'not-allowed'}; opacity: ${hasCustomFolder ? '1' : '0.55'};"
              >Clear</button>
            </div>
          </div>
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; color: ${palette.textPrimary};">
            <span style="color: ${palette.textMuted};">Target folder:</span>
            <strong style="font-weight: 600;">${escapeHtml(folderSummaryText)}</strong>
            ${
              ctx.googleSheetsExportFolderId
                ? `<code style="background: ${palette.codeBg}; border: 1px solid ${palette.border}; border-radius: 4px; padding: 1px 6px; font-size: 11px; color: ${palette.textMuted};">ID: ${escapeHtml(ctx.googleSheetsExportFolderId)}</code>`
                : ''
            }
          </div>
          <div style="font-size: 11.5px; color: ${sheetsStatusColor}; line-height: 1.4;">
            ${escapeHtml(sheetsStatusText)}
          </div>
        </div>

        <div id="sc-nutrients-groups-wrap" style="display: flex; flex-direction: column; gap: 14px;">
          ${
            cardsHtml ||
            `<div style="padding: 18px; text-align: center; font-size: 12px; color: ${palette.textMuted}; background: ${palette.cardBg}; border: 1px dashed ${palette.border}; border-radius: 8px;">No nutrients match the current filter.</div>`
          }
        </div>
      </div>
    `;
  }

  private buildGroupCardHtml(
    groupId: NutrientGroupId,
    groupLabel: string,
    nutrients: DayViewNutrientPreferences,
    normalizedQuery: string,
    theme: ThemeMode,
    palette: NutrientsTabPalette
  ): string {
    const allItems = getNutrientsByGroup(groupId);
    const enabledCount = countEnabledNutrients(nutrients, groupId);
    const filteredItems = allItems.filter((entry) => {
      const pref = nutrients[entry.key];
      if (this.showVisibleOnly && !pref?.enabled) return false;
      if (normalizedQuery && !entry.name.toLowerCase().includes(normalizedQuery)) return false;
      return true;
    });

    if (filteredItems.length === 0) return '';

    const inputStyle = `
      width: 96px;
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 5px;
      padding: 4px 7px;
      font-size: 12px;
      font-family: inherit;
      font-variant-numeric: tabular-nums;
      text-align: right;
      outline: none;
      box-sizing: border-box;
    `;

    const rowsHtml = filteredItems
      .map((entry) => this.buildNutrientRowHtml(entry, nutrients, inputStyle, theme, palette))
      .join('');

    return `
      <section style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; overflow: hidden;">
        <div style="padding: 10px 14px; background: ${palette.headerBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: flex; align-items: baseline; gap: 8px;">
            <span style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(groupLabel)}</span>
            <span style="font-size: 11.5px; color: ${palette.textMuted};">${enabledCount} of ${allItems.length} visible</span>
          </div>
          <div style="display: inline-flex; align-items: center; gap: 6px;">
            <button type="button" data-nutrient-group-toggle="${groupId}" data-nutrient-group-val="true" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 500; cursor: pointer;">Show all</button>
            <button type="button" data-nutrient-group-toggle="${groupId}" data-nutrient-group-val="false" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 500; cursor: pointer;">Hide all</button>
          </div>
        </div>
        <div style="overflow-x: auto;">
          <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
            <thead>
              <tr style="border-bottom: 1px solid ${palette.border}; color: ${palette.textMuted}; font-size: 11px; font-weight: 600;">
                <th style="text-align: center; padding: 7px 10px; width: 64px;">Visible</th>
                <th style="text-align: left; padding: 7px 10px;">Nutrient</th>
                <th style="text-align: right; padding: 7px 10px; width: 116px;">RDA (Target)</th>
                <th style="text-align: right; padding: 7px 10px; width: 116px;">Maximum</th>
                <th style="text-align: left; padding: 7px 12px; width: 84px;">Unit</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  private buildNutrientRowHtml(
    entry: NutrientCatalogEntry,
    nutrients: DayViewNutrientPreferences,
    inputStyle: string,
    theme: ThemeMode,
    palette: NutrientsTabPalette
  ): string {
    const pref = nutrients[entry.key] ?? {
      enabled: entry.defaultEnabled,
      rda: entry.defaultRda,
      max: entry.defaultMax,
      unit: entry.defaultUnit,
    };
    const indentPx = entry.indent * 16;
    const rowMutedOpacity = pref.enabled ? '1' : '0.62';
    const hasInvalidRange = pref.rda !== null && pref.max !== null && pref.max < pref.rda;
    const maxBorderColor = hasInvalidRange ? palette.accentRed : palette.border;
    const rowBg =
      entry.indent === 0
        ? theme === 'dark'
          ? 'rgba(15, 23, 42, 0.35)'
          : 'rgba(241, 245, 249, 0.6)'
        : 'transparent';

    const unitCellHtml =
      entry.allowedUnits && entry.allowedUnits.length > 1
        ? `
          <select
            data-nutrient-unit="${escapeHtml(entry.key)}"
            aria-label="${escapeHtml(entry.name)} unit"
            style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 6px; font-size: 11.5px; cursor: pointer;"
          >
            ${entry.allowedUnits
              .map(
                (unitOpt) =>
                  `<option value="${escapeHtml(unitOpt)}" ${pref.unit === unitOpt ? 'selected' : ''}>${escapeHtml(unitOpt)}</option>`
              )
              .join('')}
          </select>
        `
        : `<span style="color: ${palette.textMuted}; font-size: 12px;">${escapeHtml(pref.unit)}</span>`;

    return `
      <tr style="border-bottom: 1px solid ${palette.border}; background: ${rowBg}; opacity: ${rowMutedOpacity};">
        <td style="text-align: center; padding: 6px 10px;">
          <input
            type="checkbox"
            aria-label="Show ${escapeHtml(entry.name)}"
            data-nutrient-enabled="${escapeHtml(entry.key)}"
            ${pref.enabled ? 'checked' : ''}
            style="cursor: pointer;"
          />
        </td>
        <td style="padding: 6px 10px; padding-left: ${10 + indentPx}px; color: ${palette.textPrimary}; font-weight: ${entry.indent === 0 ? '600' : '400'};">
          ${escapeHtml(entry.name)}
        </td>
        <td style="text-align: right; padding: 5px 10px;">
          <input
            type="number"
            min="0"
            step="any"
            placeholder="—"
            aria-label="${escapeHtml(entry.name)} RDA"
            data-nutrient-rda="${escapeHtml(entry.key)}"
            value="${escapeHtml(formatNutrientLimitInput(pref.rda))}"
            style="${inputStyle}"
          />
        </td>
        <td style="text-align: right; padding: 5px 10px;">
          <input
            type="number"
            min="0"
            step="any"
            placeholder="—"
            title="${hasInvalidRange ? 'Maximum is lower than RDA' : ''}"
            aria-label="${escapeHtml(entry.name)} maximum"
            data-nutrient-max="${escapeHtml(entry.key)}"
            value="${escapeHtml(formatNutrientLimitInput(pref.max))}"
            style="${inputStyle} border-color: ${maxBorderColor};"
          />
        </td>
        <td style="padding: 6px 12px;">
          ${unitCellHtml}
        </td>
      </tr>
    `;
  }

  public bindEvents(
    root: HTMLElement,
    ctx: NutrientsTabRenderContext,
    callbacks: NutrientsTabCallbacks
  ): void {
    // Keep a mutable working reference so sequential input events don't clobber each other
    let working = cloneDayViewNutrients(ctx.nutrients);
    const orderedGroups = getOrderedNutrientGroups(ctx.groupOrder);

    // Card display order buttons
    for (const btn of Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-nutrient-order-move]')
    )) {
      btn.addEventListener('click', () => {
        const groupId = btn.dataset.nutrientOrderMove as NutrientGroupId | undefined;
        const delta = btn.dataset.nutrientOrderDelta === '-1' ? -1 : 1;
        if (!groupId) return;
        const nextOrder = moveNutrientGroupInOrder(ctx.groupOrder, groupId, delta);
        callbacks.onUpdateGroupOrder(nextOrder);
      });
    }

    root.querySelector('#sc-nutrients-reset-order')?.addEventListener('click', () => {
      callbacks.onUpdateGroupOrder(createDefaultNutrientGroupOrder());
      callbacks.onStatusBanner('Nutrient card order reset to default. Click Save to apply.', 'info');
    });

    // Google Sheets export folder chooser & clear
    root.querySelector('#sc-nutrients-choose-gsheets-folder')?.addEventListener('click', () => {
      if (!callbacks.onChooseGoogleSheetsFolder) return;
      void callbacks
        .onChooseGoogleSheetsFolder()
        .then((picked) => {
          if (!picked) return;
          const label = picked.folderPath
            ? `Google Drive / ${picked.folderPath}`
            : 'Google Drive root';
          callbacks.onStatusBanner(
            `Selected ${label} for Google Sheets exports. Click Save to apply.`,
            'success'
          );
        })
        .catch((err) => {
          callbacks.onStatusBanner(
            err instanceof Error ? err.message : 'Could not choose Google Drive folder.',
            'error'
          );
        });
    });

    root.querySelector('#sc-nutrients-clear-gsheets-folder')?.addEventListener('click', () => {
      callbacks.onClearGoogleSheetsFolder();
      callbacks.onStatusBanner(
        'Cleared Google Sheets export folder (reverted to Drive root). Click Save to apply.',
        'info'
      );
    });

    // Group filter buttons
    for (const btn of Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-nutrient-group-filter]')
    )) {
      btn.addEventListener('click', () => {
        const nextGroup = btn.dataset.nutrientGroupFilter as GroupFilter | undefined;
        if (!nextGroup) return;
        this.selectedGroup = nextGroup;
        callbacks.onRequestRerender();
      });
    }

    // Search filter (re-render groups list in-place so input focus is preserved)
    const searchInput = root.querySelector<HTMLInputElement>('#sc-nutrients-search');
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      const groupsWrap = root.querySelector<HTMLElement>('#sc-nutrients-groups-wrap');
      if (!groupsWrap) return;
      const groupsToRender =
        this.selectedGroup === 'all'
          ? orderedGroups
          : orderedGroups.filter((g) => g.id === this.selectedGroup);
      const normalizedQuery = this.searchQuery.trim().toLowerCase();
      const cardsHtml = groupsToRender
        .map((group) =>
          this.buildGroupCardHtml(
            group.id,
            group.label,
            working,
            normalizedQuery,
            ctx.theme,
            ctx.palette
          )
        )
        .filter(Boolean)
        .join('');
      groupsWrap.innerHTML =
        cardsHtml ||
        `<div style="padding: 18px; text-align: center; font-size: 12px; color: ${ctx.palette.textMuted}; background: ${ctx.palette.cardBg}; border: 1px dashed ${ctx.palette.border}; border-radius: 8px;">No nutrients match the current filter.</div>`;
      this.bindTableRowEvents(groupsWrap, () => working, (next, rerender) => {
        working = next;
        callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(next), rerender);
      });
    });

    // Visible-only toggle
    root
      .querySelector<HTMLInputElement>('#sc-nutrients-visible-only')
      ?.addEventListener('change', (ev) => {
        this.showVisibleOnly = (ev.target as HTMLInputElement).checked;
        callbacks.onRequestRerender();
      });

    // Daily calorie target override input & clear
    const calorieOverrideInput = root.querySelector<HTMLInputElement>(
      '#sc-nutrients-calorie-target-override'
    );
    calorieOverrideInput?.addEventListener('input', () => {
      const raw = calorieOverrideInput.value.trim();
      if (!raw) {
        callbacks.onUpdateCalorieTargetOverride(null, false);
        return;
      }
      const parsed = normalizeOptionalCalorieTarget(raw, null);
      if (parsed !== null) {
        callbacks.onUpdateCalorieTargetOverride(parsed, false);
      }
    });
    calorieOverrideInput?.addEventListener('change', () => {
      const raw = calorieOverrideInput.value.trim();
      if (!raw) {
        callbacks.onUpdateCalorieTargetOverride(null, true);
        return;
      }
      const parsed = normalizeOptionalCalorieTarget(raw, null);
      if (parsed === null) {
        callbacks.onStatusBanner(
          `Daily calorie target override must be between ${MIN_DAILY_CALORIE_TARGET_KCAL} and ${MAX_DAILY_CALORIE_TARGET_KCAL.toLocaleString()} kcal.`,
          'error'
        );
        callbacks.onRequestRerender();
        return;
      }
      callbacks.onUpdateCalorieTargetOverride(parsed, true);
    });
    root.querySelector('#sc-nutrients-calorie-target-clear')?.addEventListener('click', () => {
      callbacks.onUpdateCalorieTargetOverride(null, true);
      callbacks.onStatusBanner(
        'Cleared daily calorie target override (using Cronometer target). Click Save to apply.',
        'info'
      );
    });

    // Import from Cronometer Nutrient Targets / Targets + Profile page
    root.querySelector('#sc-nutrients-import-cronometer')?.addEventListener('click', () => {
      const result = scrapeCronometerNutrientTargets(document, working);
      const detectedTarget = scrapeCronometerCalorieTarget(document);
      if (detectedTarget !== null) {
        callbacks.onDetectedCalorieTarget?.(detectedTarget);
      }

      if (!result.found && detectedTarget === null) {
        callbacks.onStatusBanner(
          'Open Cronometer -> More -> Targets + Profile -> Nutrient Targets (or Diary), then click Import from Cronometer again.',
          'info'
        );
        return;
      }

      if (!result.found && detectedTarget !== null) {
        callbacks.onStatusBanner(
          `Detected daily calorie target (${detectedTarget.toLocaleString()} kcal) from Cronometer.`,
          'success'
        );
        return;
      }

      working = cloneDayViewNutrients(result.preferences);
      callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(working), false);
      const targetSuffix =
        detectedTarget !== null
          ? ` and detected daily calorie target (${detectedTarget.toLocaleString()} kcal)`
          : '';
      callbacks.onStatusBanner(
        `Imported ${result.matchedCount} nutrient targets (${result.enabledCount} visible)${targetSuffix} from Cronometer. Click Save to apply.`,
        'success'
      );
    });

    // Reset defaults
    root.querySelector('#sc-nutrients-reset-defaults')?.addEventListener('click', () => {
      working = createDefaultDayViewNutrients();
      callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(working), false);
      callbacks.onStatusBanner('Nutrient targets reset to built-in defaults. Click Save to apply.', 'info');
    });

    // Clear food nutrient cache
    root.querySelector('#sc-nutrients-clear-cache')?.addEventListener('click', () => {
      if (this.cacheClearing) return;
      this.cacheClearing = true;
      callbacks.onRequestRerender();
      void callbacks
        .onClearNutrientCache()
        .then((clearedCount) => {
          this.cacheClearing = false;
          callbacks.onStatusBanner(
            clearedCount > 0
              ? `Cleared ${clearedCount} cached food nutrient ${clearedCount === 1 ? 'entry' : 'entries'}.`
              : 'Food nutrient cache is already empty.',
            'info'
          );
        })
        .catch((err) => {
          this.cacheClearing = false;
          callbacks.onStatusBanner(
            err instanceof Error ? err.message : 'Failed to clear food nutrient cache.',
            'error'
          );
        });
    });

    // Group & row events
    const groupsWrap = root.querySelector<HTMLElement>('#sc-nutrients-groups-wrap');
    if (groupsWrap) {
      this.bindTableRowEvents(groupsWrap, () => working, (next, rerender) => {
        working = next;
        callbacks.onUpdateNutrientsDraft(cloneDayViewNutrients(next), rerender);
      });
    }
  }

  private bindTableRowEvents(
    scope: HTMLElement,
    getWorking: () => DayViewNutrientPreferences,
    commit: (next: DayViewNutrientPreferences, rerender: boolean) => void
  ): void {
    // Group Show all / Hide all
    for (const btn of Array.from(
      scope.querySelectorAll<HTMLButtonElement>('[data-nutrient-group-toggle]')
    )) {
      btn.addEventListener('click', () => {
        const groupId = btn.dataset.nutrientGroupToggle as NutrientGroupId | undefined;
        const enabled = btn.dataset.nutrientGroupVal === 'true';
        if (!groupId) return;
        const next = cloneDayViewNutrients(getWorking());
        for (const entry of getNutrientsByGroup(groupId)) {
          if (next[entry.key]) {
            next[entry.key] = { ...next[entry.key], enabled };
          }
        }
        commit(next, true);
      });
    }

    // Per-row visibility checkboxes
    for (const checkbox of Array.from(
      scope.querySelectorAll<HTMLInputElement>('[data-nutrient-enabled]')
    )) {
      checkbox.addEventListener('change', () => {
        const key = checkbox.dataset.nutrientEnabled;
        if (!key) return;
        const next = cloneDayViewNutrients(getWorking());
        if (!next[key]) return;
        next[key] = { ...next[key], enabled: checkbox.checked };
        commit(next, true);
      });
    }

    // Per-row RDA numeric inputs (update draft silently on input; re-render on change)
    for (const input of Array.from(
      scope.querySelectorAll<HTMLInputElement>('[data-nutrient-rda]')
    )) {
      const key = input.dataset.nutrientRda;
      if (!key) continue;
      input.addEventListener('input', () => {
        const next = cloneDayViewNutrients(getWorking());
        if (!next[key]) return;
        next[key] = { ...next[key], rda: parseOptionalNutrientLimit(input.value) };
        commit(next, false);
      });
      input.addEventListener('change', () => {
        const next = cloneDayViewNutrients(getWorking());
        if (!next[key]) return;
        next[key] = { ...next[key], rda: parseOptionalNutrientLimit(input.value) };
        commit(next, true);
      });
    }

    // Per-row Maximum numeric inputs
    for (const input of Array.from(
      scope.querySelectorAll<HTMLInputElement>('[data-nutrient-max]')
    )) {
      const key = input.dataset.nutrientMax;
      if (!key) continue;
      input.addEventListener('input', () => {
        const next = cloneDayViewNutrients(getWorking());
        if (!next[key]) return;
        next[key] = { ...next[key], max: parseOptionalNutrientLimit(input.value) };
        commit(next, false);
      });
      input.addEventListener('change', () => {
        const next = cloneDayViewNutrients(getWorking());
        if (!next[key]) return;
        next[key] = { ...next[key], max: parseOptionalNutrientLimit(input.value) };
        commit(next, true);
      });
    }

    // Per-row unit selector (Vitamin A / Vitamin D)
    for (const select of Array.from(
      scope.querySelectorAll<HTMLSelectElement>('[data-nutrient-unit]')
    )) {
      select.addEventListener('change', () => {
        const key = select.dataset.nutrientUnit;
        if (!key) return;
        const next = cloneDayViewNutrients(getWorking());
        if (!next[key]) return;
        next[key] = { ...next[key], unit: select.value };
        commit(next, true);
      });
    }
  }
}
