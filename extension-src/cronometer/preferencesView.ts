// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP main-panel Preferences workspace view rendered inside the Workbench
 * viewport, hosting General Yes/No toggles, learned API Profiles & Captures, the
 * five moved Config JSON sub-tabs, and unified top-bar Export/Import/Save/Close controls.
 * Docs:
 * - DOM Elements: https://developer.mozilla.org/en-US/docs/Web/API/Document/createElement
 * - FileReader / Blob: https://developer.mozilla.org/en-US/docs/Web/API/Blob
 */

import {
  DEFAULT_CLOUD_PREFS_PATH,
  formatCloudDriveLabel,
  H2BridgeStatusSnapshot,
} from '../infrastructure/h2BridgeClient.ts';
import { escapeHtml } from '../shared/validation.ts';
import { APP_LICENSE_SUMMARY, APP_VERSION } from '../shared/version.ts';
import {
  ApiProfileKey,
  CronometerApiProfiles,
  WATCH_TARGET_LABELS,
} from './apiProfiles.ts';
import { MONTH_NAMES } from './calendarPanel.ts';
import { IconCatalogServicePort } from './iconCatalogService.ts';
import { areDayViewIconsEqual } from './iconEngine.ts';
import {
  areDayViewNutrientsEqual,
  areNutrientGroupOrdersEqual,
  countEnabledNutrients,
} from './nutrientCatalog.ts';
import { PreferencesIconsTab } from './preferencesIconsTab.ts';
import { PreferencesNutrientsTab } from './preferencesNutrientsTab.ts';
import {
  areDayViewColorsDefault,
  areDayViewColumnWidthsDefault,
  areExcludedFoodSourcesEqual,
  cloneUserPreferences,
  createDefaultDayViewColors,
  createDefaultDayViewColumnWidths,
  DAY_VIEW_COLUMN_BOUNDS,
  DAY_VIEW_COLUMN_KEYS,
  getLabCustomExcludedFoodSources,
  KNOWN_FOOD_SOURCES,
  normalizeExcludedFoodSources,
  normalizeHexColor,
} from './preferencesSchema.ts';
import {
  ApiWatchTarget,
  ConfigSectionKey,
  DayViewThemeColors,
  MappingsMap,
  PreferencesSubTabId,
  ShortcodesMap,
  ThemeMode,
  UserPreferences,
} from './types.ts';
import {
  MENU_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
  TAB_BAR_HEIGHT,
} from './workbenchShell.ts';

const PREFS_CONTENT_MAX_WIDTH = '820px';

export interface PreferencesViewState {
  visible: boolean;
  leftOffset: number;
  rightOffset?: number;
  theme: ThemeMode;
  activeSubTab: PreferencesSubTabId;
  savedPreferences: UserPreferences;
  h2Status: H2BridgeStatusSnapshot;
  cloudSyncBusy: boolean;
  lastCloudSyncNote: string | null;
  lastCloudTargetLabel: string | null;
  apiProfiles: CronometerApiProfiles;
  watchTarget: ApiWatchTarget | null;
  shortcodes: ShortcodesMap;
  mappings: MappingsMap;
  drinks: string[];
  endings: string[];
  exclusions: string[];
  nutrientCacheCount?: number;
  detectedCalorieTargetKcal?: number | null;
}

export interface PreferencesViewCallbacks {
  onSelectSubTab(subTab: PreferencesSubTabId): void;
  onSavePreferences(nextPrefs: UserPreferences): Promise<string | void>;
  onCloseTab(): void;
  onExportJson(draftPrefs: UserPreferences): Promise<string | null>;
  onImportFromCloud(draftPrefs: UserPreferences): Promise<string | null>;
  onImportUnifiedJson(rawText: string): Promise<string>;
  onRefreshH2Status(): Promise<void>;
  onApplyConfigSection(section: ConfigSectionKey, rawJson: string): Promise<void>;
  onCopyText(text: string, label: string): void;
  onStartWatch(target: ApiWatchTarget): void;
  onResetApiProfiles(): Promise<void>;
  onClearApiCaptures(): Promise<void>;
  onClearNutrientCache?(): Promise<number>;
  onDetectedCalorieTarget?(kcal: number): void;
  onChooseGoogleSheetsFolder?(
    draftPrefs: UserPreferences
  ): Promise<{ folderPath: string; folderId: string } | null>;
}

export interface PreferencesViewPort {
  mount(callbacks: PreferencesViewCallbacks): void;
  render(state: PreferencesViewState): void;
  resetDraft(prefs: UserPreferences): void;
  openIconRuleForEntry?(entryName: string, savedPrefs: UserPreferences): void;
  clearScrollPositions?(): void;
  dispose(): void;
}

interface PrefsPalette {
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
  codeText: string;
}

const LIGHT_PREFS: PrefsPalette = {
  surface: '#ffffff',
  headerBg: '#f8fafc',
  cardBg: '#f8fafc',
  codeBg: '#f1f5f9',
  border: '#cbd5e1',
  textPrimary: '#0f172a',
  textMuted: '#475569',
  accentGreen: '#16a34a',
  accentBlue: '#2563eb',
  accentRed: '#dc2626',
  btnSecondaryBg: '#ffffff',
  btnSecondaryText: '#0f172a',
  toggleBg: '#e2e8f0',
  toggleBorder: '#cbd5e1',
  codeText: '#166534',
};

const DARK_PREFS: PrefsPalette = {
  surface: '#0f172a',
  headerBg: '#0b1120',
  cardBg: '#1e293b',
  codeBg: '#0b1120',
  border: '#334155',
  textPrimary: '#f8fafc',
  textMuted: '#94a3b8',
  accentGreen: '#4caf50',
  accentBlue: '#3b82f6',
  accentRed: '#ef4444',
  btnSecondaryBg: '#1e293b',
  btnSecondaryText: '#f8fafc',
  toggleBg: '#0b1120',
  toggleBorder: '#334155',
  codeText: '#4caf50',
};

const SUB_TABS: Array<{ id: PreferencesSubTabId; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'icons', label: 'Icons' },
  { id: 'nutrients', label: 'Nutrients' },
  { id: 'apiProfiles', label: 'API Profiles' },
  { id: 'shortcodes', label: 'Shortcodes' },
  { id: 'mappings', label: 'Mappings' },
  { id: 'drinks', label: 'Drinks' },
  { id: 'endings', label: 'Endings' },
  { id: 'exclusions', label: 'Exclusions' },
];

const CONFIG_META: Record<ConfigSectionKey, { file: string; label: string }> = {
  shortcodes: { file: 'shortcodes.json', label: 'Shortcodes' },
  mappings: { file: 'mappings.json', label: 'Mappings' },
  drinks: { file: 'drinks.json', label: 'Drinks Excluded' },
  endings: { file: 'endings.json', label: 'Trim Endings' },
  exclusions: { file: 'exclusions.json', label: 'Grocery Exclusions' },
};

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Built-in default';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `Updated ${date.toLocaleString()}`;
}

function arePreferencesEqual(a: UserPreferences, b: UserPreferences): boolean {
  return (
    a.directMode === b.directMode &&
    a.directAutoRefresh === b.directAutoRefresh &&
    a.onlyShowErrorMessages === b.onlyShowErrorMessages &&
    a.theme === b.theme &&
    a.useCloudDrive === b.useCloudDrive &&
    a.cloudDriveProvider === b.cloudDriveProvider &&
    a.cloudPrefsPath === b.cloudPrefsPath &&
    a.hideCookiePreferencesButton === b.hideCookiePreferencesButton &&
    a.hideSupportButton === b.hideSupportButton &&
    a.calendarPinnedMode === b.calendarPinnedMode &&
    a.calendarPinnedYearOffset === b.calendarPinnedYearOffset &&
    a.calendarPinnedFixedMonth === b.calendarPinnedFixedMonth &&
    a.calendarPinnedFixedYear === b.calendarPinnedFixedYear &&
    a.dayViewColors.light.groupHeaderBg === b.dayViewColors.light.groupHeaderBg &&
    a.dayViewColors.light.noteRowBg === b.dayViewColors.light.noteRowBg &&
    a.dayViewColors.light.exerciseRowBg === b.dayViewColors.light.exerciseRowBg &&
    a.dayViewColors.dark.groupHeaderBg === b.dayViewColors.dark.groupHeaderBg &&
    a.dayViewColors.dark.noteRowBg === b.dayViewColors.dark.noteRowBg &&
    a.dayViewColors.dark.exerciseRowBg === b.dayViewColors.dark.exerciseRowBg &&
    DAY_VIEW_COLUMN_KEYS.every((key) => a.dayViewColumnWidths[key] === b.dayViewColumnWidths[key]) &&
    areDayViewIconsEqual(a.dayViewIcons, b.dayViewIcons) &&
    areDayViewNutrientsEqual(a.dayViewNutrients, b.dayViewNutrients) &&
    areNutrientGroupOrdersEqual(a.dayViewNutrientGroupOrder, b.dayViewNutrientGroupOrder) &&
    a.googleSheetsExportFolderPath === b.googleSheetsExportFolderPath &&
    a.googleSheetsExportFolderId === b.googleSheetsExportFolderId &&
    a.dailyCalorieTargetOverride === b.dailyCalorieTargetOverride &&
    areExcludedFoodSourcesEqual(a.excludedFoodSources, b.excludedFoodSources) &&
    a.overrideDiaryChevronToDayView === b.overrideDiaryChevronToDayView
  );
}

export class CronometerPreferencesView implements PreferencesViewPort {
  private readonly iconsTab: PreferencesIconsTab;
  private readonly nutrientsTab = new PreferencesNutrientsTab();
  private readonly unsubscribeCatalog: () => void;
  private callbacks: PreferencesViewCallbacks | null = null;
  private containerEl: HTMLDivElement | null = null;
  private fileInputEl: HTMLInputElement | null = null;
  private currentState: PreferencesViewState | null = null;
  private draftPrefs: UserPreferences | null = null;
  private statusBanner: { text: string; tone: 'success' | 'error' | 'info' } | null = null;
  private configErrorText: string | null = null;
  private statusTimerId: number | null = null;
  private readonly scrollPositions = new Map<PreferencesSubTabId, number>();
  private renderedSubTab: PreferencesSubTabId | null = null;
  private disposed = false;

  constructor(iconCatalog: IconCatalogServicePort) {
    this.iconsTab = new PreferencesIconsTab(iconCatalog);
    this.unsubscribeCatalog = iconCatalog.onChange(() => {
      if (!this.disposed && this.currentState?.visible && this.currentState.activeSubTab === 'icons') {
        this.renderContent();
      }
    });
  }

  public mount(callbacks: PreferencesViewCallbacks): void {
    this.disposed = false;
    this.callbacks = callbacks;
  }

  public resetDraft(prefs: UserPreferences): void {
    this.draftPrefs = cloneUserPreferences(prefs);
    this.configErrorText = null;
    if (this.currentState?.visible) {
      this.renderContent();
    }
  }

  public openIconRuleForEntry(entryName: string, savedPrefs: UserPreferences): void {
    this.draftPrefs = cloneUserPreferences(savedPrefs);
    this.configErrorText = null;
    const outcome = this.iconsTab.openOrCreateRuleForEntry(
      entryName,
      this.draftPrefs.dayViewIcons
    );
    const banner =
      outcome.mode === 'existing'
        ? `Editing existing icon rule "${outcome.ruleName}".`
        : `New icon rule pre-filled for "${outcome.ruleName}". Choose an icon and click Save.`;
    this.setStatusBanner(banner, 'info');
  }

  public clearScrollPositions(): void {
    this.scrollPositions.clear();
  }

  public render(state: PreferencesViewState): void {
    // Save currently rendered sub-tab scroll before switching sub-tab or hiding Preferences
    this.captureCurrentScroll();
    const wasVisible = this.currentState?.visible ?? false;
    const prevSaved = this.currentState?.savedPreferences;
    this.currentState = state;

    // Initialize or resync draft preferences when opening or when saved state changed externally
    if (
      !this.draftPrefs ||
      (!wasVisible && state.visible) ||
      (prevSaved && !arePreferencesEqual(prevSaved, state.savedPreferences))
    ) {
      this.draftPrefs = cloneUserPreferences(state.savedPreferences);
    }

    if (!state.visible) {
      this.renderedSubTab = null;
      if (this.containerEl) {
        this.containerEl.style.display = 'none';
      }
      return;
    }

    this.ensureContainer();
    if (!this.containerEl) return;

    this.containerEl.style.display = 'flex';
    this.containerEl.style.left = `${state.leftOffset}px`;
    this.containerEl.style.right = `${state.rightOffset ?? 0}px`;
    this.renderContent(false);
  }

  public dispose(): void {
    this.disposed = true;
    this.unsubscribeCatalog();
    if (this.statusTimerId !== null) {
      window.clearTimeout(this.statusTimerId);
      this.statusTimerId = null;
    }
    this.scrollPositions.clear();
    this.renderedSubTab = null;
    this.containerEl?.remove();
    this.fileInputEl?.remove();
    this.containerEl = null;
    this.fileInputEl = null;
    this.callbacks = null;
    this.currentState = null;
    this.draftPrefs = null;
  }

  private ensureContainer(): void {
    if (this.containerEl) return;

    const el = document.createElement('div');
    el.id = 'cronometer-wb-preferences-panel';
    Object.assign(el.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
      left: '0px',
      right: '0',
      bottom: `${STATUS_BAR_HEIGHT}px`,
      display: 'none',
      flexDirection: 'column',
      boxSizing: 'border-box',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      zIndex: '999997',
      overflow: 'hidden',
    });

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      void file
        .text()
        .then(async (rawText) => {
          if (this.disposed) return;
          const summary = await this.callbacks?.onImportUnifiedJson(rawText);
          if (this.disposed) return;
          this.setStatusBanner(summary || 'Imported preferences JSON.', 'success');
        })
        .catch((err) => {
          if (this.disposed) return;
          this.setStatusBanner(
            err instanceof Error ? err.message : 'Failed to import JSON file.',
            'error'
          );
        });
    });

    document.body.appendChild(fileInput);
    document.body.appendChild(el);
    this.fileInputEl = fileInput;
    this.containerEl = el;
  }

  private setStatusBanner(text: string, tone: 'success' | 'error' | 'info'): void {
    if (this.disposed) return;
    this.statusBanner = { text, tone };
    if (this.statusTimerId !== null) {
      window.clearTimeout(this.statusTimerId);
    }
    this.statusTimerId = window.setTimeout(() => {
      this.statusTimerId = null;
      this.statusBanner = null;
      if (!this.disposed && this.currentState?.visible) {
        this.renderContent();
      }
    }, 4000);
    if (this.currentState?.visible) {
      this.renderContent();
    }
  }

  private renderContent(captureBeforeRender = true): void {
    const state = this.currentState;
    const draft = this.draftPrefs;
    if (!this.containerEl || !state || !draft) return;
    if (captureBeforeRender) {
      this.captureCurrentScroll();
    }

    const effectiveTheme = draft.theme;
    const palette = effectiveTheme === 'light' ? LIGHT_PREFS : DARK_PREFS;
    const isDirty = !arePreferencesEqual(draft, state.savedPreferences);

    this.containerEl.style.backgroundColor = palette.surface;
    this.containerEl.style.color = palette.textPrimary;

    const statusBadgeHtml = this.statusBanner
      ? `<span role="status" aria-live="polite" style="font-size: 11px; font-weight: 600; color: ${
          this.statusBanner.tone === 'error'
            ? palette.accentRed
            : this.statusBanner.tone === 'success'
              ? palette.accentGreen
              : palette.accentBlue
        };">${escapeHtml(this.statusBanner.text)}</span>`
      : isDirty
        ? `<span role="status" aria-live="polite" style="font-size: 11px; font-weight: 600; color: ${palette.accentBlue};">Unsaved changes</span>`
        : '';

    const subTabsHtml = SUB_TABS.map((tab) => {
      const active = state.activeSubTab === tab.id;
      const countBadge = this.getSubTabCountLabel(tab.id, state);
      return `
        <button type="button" role="tab" aria-selected="${active ? 'true' : 'false'}" data-prefs-subtab="${tab.id}" style="
          padding: 8px 12px;
          background: transparent;
          border: none;
          border-bottom: 2px solid ${active ? palette.accentGreen : 'transparent'};
          color: ${active ? palette.textPrimary : palette.textMuted};
          font-size: 12px;
          font-weight: ${active ? '600' : '500'};
          cursor: pointer;
          white-space: nowrap;
        ">${escapeHtml(tab.label)}${countBadge}</button>
      `;
    }).join('');

    let bodyHtml = '';
    if (state.activeSubTab === 'general') {
      bodyHtml = this.buildGeneralBodyHtml(draft, state, palette);
    } else if (state.activeSubTab === 'icons') {
      bodyHtml = this.iconsTab.buildHtml({
        theme: effectiveTheme,
        colors: draft.dayViewColors,
        icons: draft.dayViewIcons,
        palette,
      });
    } else if (state.activeSubTab === 'nutrients') {
      bodyHtml = this.nutrientsTab.buildHtml({
        theme: effectiveTheme,
        nutrients: draft.dayViewNutrients,
        groupOrder: draft.dayViewNutrientGroupOrder,
        dailyCalorieTargetOverride: draft.dailyCalorieTargetOverride,
        detectedCalorieTargetKcal: state.detectedCalorieTargetKcal ?? null,
        googleSheetsExportFolderPath: draft.googleSheetsExportFolderPath,
        googleSheetsExportFolderId: draft.googleSheetsExportFolderId,
        h2Status: state.h2Status,
        palette,
        nutrientCacheCount: state.nutrientCacheCount ?? 0,
      });
    } else if (state.activeSubTab === 'apiProfiles') {
      bodyHtml = this.buildApiProfilesBodyHtml(state, palette);
    } else {
      bodyHtml = this.buildConfigSectionBodyHtml(state.activeSubTab, state, palette);
    }

    const headerMaxWidth =
      state.activeSubTab === 'icons' || state.activeSubTab === 'nutrients'
        ? '1040px'
        : PREFS_CONTENT_MAX_WIDTH;

    this.containerEl.innerHTML = `
      <div style="
        padding: 12px 18px;
        background: ${palette.headerBg};
        border-bottom: 1px solid ${palette.border};
        flex-shrink: 0;
      ">
        <div style="
          max-width: ${headerMaxWidth};
          width: 100%;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        ">
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px;">
            <h2 style="margin: 0; font-size: 16px; font-weight: 600; color: ${palette.textPrimary};">Preferences</h2>
            ${statusBadgeHtml}
          </div>
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <button type="button" id="cronometer-prefs-save" style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Save</button>
            <button type="button" id="cronometer-prefs-close" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Close</button>
          </div>
        </div>
      </div>

      <div role="tablist" aria-label="Preferences sections" style="
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 2px;
        padding: 0 14px;
        background: ${palette.headerBg};
        border-bottom: 1px solid ${palette.border};
        flex-shrink: 0;
      ">${subTabsHtml}</div>

      <div data-prefs-scroll-body style="flex: 1; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; min-height: 0;">
        ${bodyHtml}
      </div>

      <div style="
        padding: 7px 18px;
        background: ${palette.headerBg};
        border-top: 1px solid ${palette.border};
        font-size: 11px;
        color: ${palette.textMuted};
        flex-shrink: 0;
      ">v${escapeHtml(APP_VERSION)} · ${escapeHtml(APP_LICENSE_SUMMARY)}</div>
    `;

    this.renderedSubTab = state.activeSubTab;
    this.bindRenderedEvents(state);
    this.bindScrollTracking(state.activeSubTab);
    this.restoreScroll(state.activeSubTab);
  }

  private captureCurrentScroll(): void {
    if (!this.containerEl || this.containerEl.style.display === 'none' || !this.renderedSubTab) {
      return;
    }
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-prefs-scroll-body]');
    if (!bodyEl) return;
    this.scrollPositions.set(this.renderedSubTab, bodyEl.scrollTop);
  }

  private bindScrollTracking(subTab: PreferencesSubTabId): void {
    if (!this.containerEl) return;
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-prefs-scroll-body]');
    if (!bodyEl) return;
    bodyEl.addEventListener(
      'scroll',
      () => {
        if (this.currentState?.activeSubTab === subTab) {
          this.scrollPositions.set(subTab, bodyEl.scrollTop);
        }
      },
      { passive: true }
    );
  }

  private restoreScroll(subTab: PreferencesSubTabId): void {
    if (!this.containerEl) return;
    const savedTop = this.scrollPositions.get(subTab);
    if (savedTop === undefined) return;
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-prefs-scroll-body]');
    if (!bodyEl) return;
    bodyEl.scrollTop = savedTop;
    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function' &&
      savedTop > 0 &&
      bodyEl.scrollTop !== savedTop
    ) {
      window.requestAnimationFrame(() => {
        if (this.currentState?.activeSubTab === subTab) {
          bodyEl.scrollTop = savedTop;
        }
      });
    }
  }

  private getSubTabCountLabel(id: PreferencesSubTabId, state: PreferencesViewState): string {
    if (id === 'icons') {
      const ruleCount = (
        this.draftPrefs?.dayViewIcons ?? state.savedPreferences.dayViewIcons
      ).rules.length;
      return ruleCount > 0 ? ` (${ruleCount})` : '';
    }
    if (id === 'nutrients') {
      const enabledCount = countEnabledNutrients(
        this.draftPrefs?.dayViewNutrients ?? state.savedPreferences.dayViewNutrients
      );
      return ` (${enabledCount})`;
    }
    if (id === 'shortcodes') return ` (${Object.keys(state.shortcodes).length})`;
    if (id === 'mappings') return ` (${Object.keys(state.mappings).length})`;
    if (id === 'drinks') return ` (${state.drinks.length})`;
    if (id === 'endings') return ` (${state.endings.length})`;
    if (id === 'exclusions') return ` (${state.exclusions.length})`;
    return '';
  }

  private buildYesNoToggle(
    field: keyof Pick<
      UserPreferences,
      | 'directMode'
      | 'directAutoRefresh'
      | 'onlyShowErrorMessages'
      | 'useCloudDrive'
      | 'hideCookiePreferencesButton'
      | 'hideSupportButton'
      | 'overrideDiaryChevronToDayView'
    >,
    value: boolean,
    palette: PrefsPalette,
    disabled = false
  ): string {
    const yesActive = value && !disabled;
    const noActive = !value || disabled;
    const cursor = disabled ? 'not-allowed' : 'pointer';
    return `
      <div role="radiogroup" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px; flex-shrink: 0; opacity: ${disabled ? '0.55' : '1'};">
        <button type="button" role="radio" aria-checked="${yesActive ? 'true' : 'false'}" data-pref-toggle="${field}" data-pref-val="true" ${disabled ? 'disabled' : ''} style="
          padding: 4px 12px;
          border: none;
          border-radius: 4px;
          font-size: 12px;
          font-weight: 600;
          cursor: ${cursor};
          background: ${yesActive ? palette.accentGreen : 'transparent'};
          color: ${yesActive ? '#ffffff' : palette.textMuted};
        ">Yes</button>
        <button type="button" role="radio" aria-checked="${noActive ? 'true' : 'false'}" data-pref-toggle="${field}" data-pref-val="false" ${disabled ? 'disabled' : ''} style="
          padding: 4px 12px;
          border: none;
          border-radius: 4px;
          font-size: 12px;
          font-weight: 600;
          cursor: ${cursor};
          background: ${noActive ? palette.accentBlue : 'transparent'};
          color: ${noActive ? '#ffffff' : palette.textMuted};
        ">No</button>
      </div>
    `;
  }

  private buildImportExportCardHtml(
    draft: UserPreferences,
    state: PreferencesViewState,
    palette: PrefsPalette
  ): string {
    const h2 = state.h2Status;
    const connectedDrives = h2.connectedCloudDrives;
    const canUseCloudDrive = h2.connected && connectedDrives.length > 0;
    const effectiveUseCloud = canUseCloudDrive && draft.useCloudDrive;
    const isReadOnly = effectiveUseCloud && h2.accessMode === 'readonly';

    let statusColor = palette.accentRed;
    let statusLabel = 'Disconnected';
    let bridgeNote =
      h2.error || 'Clockie H2 Bridge is not connected. Export and Import will use your local file dialog.';

    if (h2.checking) {
      statusColor = palette.accentBlue;
      statusLabel = 'Checking Clockie H2...';
      bridgeNote = 'Checking Clockie H2 Bridge connection and connected cloud drives.';
    } else if (h2.connected && connectedDrives.length > 0) {
      statusColor = palette.accentGreen;
      const driveListText = connectedDrives.map((p) => formatCloudDriveLabel(p)).join(', ');
      statusLabel = `Connected (${driveListText})`;
      bridgeNote = effectiveUseCloud
        ? isReadOnly
          ? 'Clockie H2 Bridge is connected in read-only mode. Import JSON can browse cloud drives; Export JSON is disabled until write access is granted.'
          : 'Export JSON and Import JSON will open a cloud file picker via Clockie H2 Bridge and remember your last chosen location.'
        : 'Cloud drive is off. Export JSON and Import JSON will use your computer\'s local Save/Open file dialog.';
    } else if (h2.connected && connectedDrives.length === 0) {
      statusColor = palette.accentBlue;
      statusLabel = 'Connected (no cloud drives)';
      bridgeNote =
        'Clockie H2 Bridge is connected, but no cloud drives (pCloud, Google Drive, Dropbox) are currently connected. Local file dialogs will be used.';
    } else if (h2.reasonCode === 'ORIGIN_NOT_AUTHORIZED') {
      statusColor = palette.accentRed;
      statusLabel = 'Origin not authorised';
      bridgeNote =
        'Authorise this extension in Clockie H2 to enable cloud drive Export/Import, or use local file dialogs below.';
    } else if (h2.reasonCode === 'BRIDGE_DISABLED' || h2.reasonCode === 'ORIGIN_DISABLED') {
      statusColor = palette.accentRed;
      statusLabel = 'Bridge disabled';
      bridgeNote =
        h2.error || 'Clockie H2 Bridge is currently disabled in Clockie H2 Preferences. Local file dialogs will be used.';
    } else if (h2.reasonCode === 'UNSUPPORTED_VERSION') {
      statusColor = palette.accentRed;
      statusLabel = 'Version mismatch';
      const supportedNote =
        h2.supportedVersions && h2.supportedVersions.length > 0
          ? ` Clockie H2 supports bridge version(s): ${h2.supportedVersions.join(', ')}.`
          : '';
      bridgeNote =
        `Clockie H2 Bridge rejected this extension's protocol version.${supportedNote} Update Clockie H2 or this extension to restore cloud drive Export/Import.`;
    }

    const authHelperHtml =
      !h2.checking && h2.reasonCode === 'ORIGIN_NOT_AUTHORIZED' && h2.extensionOrigin
        ? `
          <div style="margin-top: 10px; padding: 10px 12px; background: ${palette.codeBg}; border: 1px solid ${palette.accentBlue}; border-radius: 6px; display: flex; flex-direction: column; gap: 6px;">
            <div style="font-size: 12px; color: ${palette.textPrimary}; font-weight: 500;">
              Add this origin in <strong>Clockie H2 &rarr; Preferences &rarr; General &rarr; Authorised Bridge Origins</strong>, then click <strong>Refresh</strong>:
            </div>
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
              <code style="flex: 1 1 220px; padding: 5px 8px; background: ${palette.surface}; border: 1px solid ${palette.border}; border-radius: 4px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; word-break: break-all;">${escapeHtml(h2.extensionOrigin)}</code>
              <button type="button" id="cronometer-prefs-h2-copy-origin" style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer;">Copy Origin</button>
            </div>
          </div>
        `
        : '';

    const defaultCloudHint =
      state.lastCloudTargetLabel ||
      `${formatCloudDriveLabel(connectedDrives[0] ?? 'pcloud')} — ${DEFAULT_CLOUD_PREFS_PATH}`;

    const footerNote = state.lastCloudSyncNote
      ? state.lastCloudSyncNote
      : effectiveUseCloud
        ? `Default cloud file: ${defaultCloudHint}`
        : 'Uses your computer\'s local Save/Open file dialog.';

    return `
      <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
        <div>
          <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Preferences Import and Export</div>
          <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
            Back up or restore all preferences, nutrient targets, learned API profiles, shortcodes, mappings, drinks, endings, and exclusions in a single <code style="background: ${palette.codeBg}; padding: 1px 4px; border-radius: 3px; font-family: 'JetBrains Mono', ui-monospace, monospace;">.json</code> file.
          </div>
        </div>

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
              <span style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Use cloud drive</span>
              <span style="font-size: 11px; font-weight: 600; color: ${statusColor};">${escapeHtml(statusLabel)}</span>
              <button type="button" id="cronometer-prefs-h2-refresh" ${h2.checking ? 'disabled' : ''} style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 4px; padding: 2px 8px; font-size: 11px; font-weight: 500; cursor: ${h2.checking ? 'not-allowed' : 'pointer'}; opacity: ${h2.checking ? '0.6' : '1'};">Refresh</button>
            </div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">${escapeHtml(bridgeNote)}</div>
          </div>
          ${this.buildYesNoToggle('useCloudDrive', effectiveUseCloud, palette, !canUseCloudDrive)}
        </div>

        ${authHelperHtml}

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
          <div style="font-size: 11.5px; color: ${palette.textMuted}; flex: 1 1 240px; min-width: 0; word-break: break-word;">
            ${escapeHtml(footerNote)}
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px; flex-shrink: 0;">
            <button type="button" id="cronometer-prefs-import" ${state.cloudSyncBusy ? 'disabled' : ''} style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 13px; font-size: 12px; font-weight: 500; cursor: ${state.cloudSyncBusy ? 'not-allowed' : 'pointer'}; opacity: ${state.cloudSyncBusy ? '0.6' : '1'};">${state.cloudSyncBusy ? 'Working...' : 'Import JSON'}</button>
            <button type="button" id="cronometer-prefs-export" ${state.cloudSyncBusy || isReadOnly ? 'disabled' : ''} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${state.cloudSyncBusy || isReadOnly ? 'not-allowed' : 'pointer'}; opacity: ${state.cloudSyncBusy || isReadOnly ? '0.55' : '1'};">${state.cloudSyncBusy ? 'Working...' : 'Export JSON'}</button>
          </div>
        </div>
      </div>
    `;
  }

  private buildGeneralBodyHtml(
    draft: UserPreferences,
    state: PreferencesViewState,
    palette: PrefsPalette
  ): string {
    const rowStyle = `
      background: ${palette.cardBg};
      border: 1px solid ${palette.border};
      border-radius: 8px;
      padding: 14px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    `;

    const themeLight = draft.theme === 'light';

    return `
      <div style="max-width: ${PREFS_CONTENT_MAX_WIDTH}; width: 100%; display: flex; flex-direction: column; gap: 12px;">
        ${this.buildImportExportCardHtml(draft, state, palette)}

        <div style="${rowStyle}">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Use direct food input method</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Send foods directly to Cronometer's API instead of simulating UI clicks.</div>
          </div>
          ${this.buildYesNoToggle('directMode', draft.directMode, palette)}
        </div>

        <div style="${rowStyle} opacity: ${draft.directMode ? '1' : '0.72'};">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Automatically refresh the Cronometer page after food input</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Bounce Previous/Next Day once after Direct logging finishes to refresh foods and nutrient totals.${
              draft.directMode ? '' : ' (Applies when direct food input is set to Yes.)'
            }</div>
          </div>
          ${this.buildYesNoToggle('directAutoRefresh', draft.directAutoRefresh, palette)}
        </div>

        <div style="${rowStyle}">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Only show error messages</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">When set to Yes, suppress green success and informational toast notifications and only show errors.</div>
          </div>
          ${this.buildYesNoToggle('onlyShowErrorMessages', draft.onlyShowErrorMessages, palette)}
        </div>

        <div style="${rowStyle}">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Theme</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Choose Light or Dark appearance for the Workbench, sidebar, and Preferences.</div>
          </div>
          <div role="radiogroup" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px; flex-shrink: 0;">
            <button type="button" role="radio" aria-checked="${themeLight ? 'true' : 'false'}" data-pref-theme="light" style="
              padding: 4px 12px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${themeLight ? palette.accentGreen : 'transparent'};
              color: ${themeLight ? '#ffffff' : palette.textMuted};
            ">Light</button>
            <button type="button" role="radio" aria-checked="${!themeLight ? 'true' : 'false'}" data-pref-theme="dark" style="
              padding: 4px 12px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${!themeLight ? palette.accentBlue : 'transparent'};
              color: ${!themeLight ? '#ffffff' : palette.textMuted};
            ">Dark</button>
          </div>
        </div>

        ${this.buildDayViewAppearanceCardHtml(draft, palette)}

        ${this.buildFoodSearchSourcesCardHtml(draft, palette)}

        <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
          <div>
            <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Page Overlays</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Hide floating Cronometer widgets that overlap the sidebar in Workbench and Classic views.</div>
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="flex: 1 1 280px; min-width: 0;">
              <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Hide cookie preferences button</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Hide Cronometer's floating Cookiebot cookie settings button.</div>
            </div>
            ${this.buildYesNoToggle('hideCookiePreferencesButton', draft.hideCookiePreferencesButton, palette)}
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="flex: 1 1 280px; min-width: 0;">
              <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Hide support button</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Hide Cronometer's floating Zendesk Support launcher button.</div>
            </div>
            ${this.buildYesNoToggle('hideSupportButton', draft.hideSupportButton, palette)}
          </div>

          <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="flex: 1 1 280px; min-width: 0;">
              <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Open Day View from diary top-bar chevron</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Override Cronometer's top-bar diary chevron button to open or activate the Day View tab for the current date instead of collapsing the food list.</div>
            </div>
            ${this.buildYesNoToggle('overrideDiaryChevronToDayView', draft.overrideDiaryChevronToDayView, palette)}
          </div>
        </div>

        ${this.buildCalendarPrefsCardHtml(draft, palette)}
      </div>
    `;
  }

  private buildDayViewAppearanceCardHtml(draft: UserPreferences, palette: PrefsPalette): string {
    const colorsDefault = areDayViewColorsDefault(draft.dayViewColors);
    const widthsDefault = areDayViewColumnWidthsDefault(draft.dayViewColumnWidths);
    const colorRows: Array<{
      field: keyof DayViewThemeColors;
      label: string;
      sampleText: string;
    }> = [
      { field: 'groupHeaderBg', label: 'Group headers', sampleText: 'Breakfast · 4 items · 410 kcal' },
      { field: 'noteRowBg', label: 'Note rows', sampleText: 'Note · Wednesday' },
      { field: 'exerciseRowBg', label: 'Exercise rows', sampleText: 'Exercise · General Walking, Light (-61.8 kcal)' },
    ];

    const inputHexStyle = `
      width: 76px;
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 5px;
      padding: 4px 7px;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 11.5px;
    `;

    const rowsHtml = colorRows
      .map((row) => {
        const lightHex = normalizeHexColor(draft.dayViewColors.light[row.field], '#ffffff');
        const darkHex = normalizeHexColor(draft.dayViewColors.dark[row.field], '#0f172a');
        const activeHex = draft.theme === 'dark' ? darkHex : lightHex;
        const previewTextColor = draft.theme === 'dark' ? '#f8fafc' : '#0f172a';
        return `
          <div style="
            display: grid;
            grid-template-columns: minmax(120px, 1fr) auto auto;
            align-items: center;
            gap: 10px 14px;
            padding: 8px 0;
            border-top: 1px solid ${palette.border};
          ">
            <div style="min-width: 0;">
              <div style="font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(row.label)}</div>
              <div data-dv-color-preview="${row.field}" style="
                margin-top: 4px;
                padding: 3px 8px;
                border-radius: 4px;
                border: 1px solid ${palette.border};
                background: ${escapeHtml(activeHex)};
                color: ${previewTextColor};
                font-size: 11px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
              ">${escapeHtml(row.sampleText)}</div>
            </div>

            <div style="display: inline-flex; align-items: center; gap: 6px;">
              <input
                type="color"
                aria-label="${escapeHtml(row.label)} light mode colour"
                data-dv-color-picker="light:${row.field}"
                value="${escapeHtml(lightHex)}"
                style="width: 28px; height: 26px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 5px; background: ${palette.surface}; cursor: pointer;"
              />
              <input
                type="text"
                aria-label="${escapeHtml(row.label)} light mode hex"
                data-dv-color-hex="light:${row.field}"
                value="${escapeHtml(lightHex)}"
                maxlength="7"
                spellcheck="false"
                style="${inputHexStyle}"
              />
            </div>

            <div style="display: inline-flex; align-items: center; gap: 6px;">
              <input
                type="color"
                aria-label="${escapeHtml(row.label)} dark mode colour"
                data-dv-color-picker="dark:${row.field}"
                value="${escapeHtml(darkHex)}"
                style="width: 28px; height: 26px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 5px; background: ${palette.surface}; cursor: pointer;"
              />
              <input
                type="text"
                aria-label="${escapeHtml(row.label)} dark mode hex"
                data-dv-color-hex="dark:${row.field}"
                value="${escapeHtml(darkHex)}"
                maxlength="7"
                spellcheck="false"
                style="${inputHexStyle}"
              />
            </div>
          </div>
        `;
      })
      .join('');

    const widthsSummary = DAY_VIEW_COLUMN_KEYS.map(
      (key) => `${DAY_VIEW_COLUMN_BOUNDS[key].label} ${draft.dayViewColumnWidths[key]}px`
    ).join(' · ');

    return `
      <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;">
        <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px;">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Day View Appearance</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
              Customise Light and Dark row background colours for Day tabs, or reset resized column widths. Included in Preferences JSON export and import.
            </div>
          </div>
          <button
            type="button"
            id="cronometer-prefs-dv-colors-reset"
            ${colorsDefault ? 'disabled' : ''}
            style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 11px; font-size: 11.5px; font-weight: 500; cursor: ${colorsDefault ? 'not-allowed' : 'pointer'}; opacity: ${colorsDefault ? '0.55' : '1'}; flex-shrink: 0;"
          >Reset colours</button>
        </div>

        <div style="display: grid; grid-template-columns: minmax(120px, 1fr) 110px 110px; gap: 14px; font-size: 11px; font-weight: 600; color: ${palette.textMuted}; padding-top: 4px;">
          <span>Row type</span>
          <span>Light mode</span>
          <span>Dark mode</span>
        </div>

        <div style="display: flex; flex-direction: column;">
          ${rowsHtml}
        </div>

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary};">Column widths</div>
            <div style="font-size: 11.5px; color: ${palette.textMuted}; margin-top: 2px; line-height: 1.45; font-variant-numeric: tabular-nums;">
              Drag column dividers in any Day tab to resize (double-click a divider to reset one column). Current: ${escapeHtml(widthsSummary)}.
            </div>
          </div>
          <button
            type="button"
            id="cronometer-prefs-dv-widths-reset"
            ${widthsDefault ? 'disabled' : ''}
            style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 11px; font-size: 11.5px; font-weight: 500; cursor: ${widthsDefault ? 'not-allowed' : 'pointer'}; opacity: ${widthsDefault ? '0.55' : '1'}; flex-shrink: 0;"
          >Reset column widths</button>
        </div>
      </div>
    `;
  }

  private buildFoodSearchSourcesCardHtml(draft: UserPreferences, palette: PrefsPalette): string {
    const excludedSet = new Set(normalizeExcludedFoodSources(draft.excludedFoodSources));
    const labPresetExcluded = getLabCustomExcludedFoodSources();
    const isLabPresetActive = areExcludedFoodSourcesEqual(draft.excludedFoodSources, labPresetExcluded);
    const isAllowAllActive = excludedSet.size === 0;

    const rowsHtml = KNOWN_FOOD_SOURCES.map((src) => {
      const checked = excludedSet.has(src.key);
      const badgeColor =
        src.tier === 'lab'
          ? palette.accentGreen
          : src.tier === 'national'
            ? palette.accentBlue
            : palette.textMuted;
      return `
        <label style="
          display: flex;
          align-items: flex-start;
          gap: 8px;
          padding: 7px 9px;
          background: ${palette.surface};
          border: 1px solid ${checked ? palette.accentRed : palette.border};
          border-radius: 6px;
          cursor: pointer;
          box-sizing: border-box;
        ">
          <input
            type="checkbox"
            data-pref-exclude-source="${escapeHtml(src.key)}"
            ${checked ? 'checked' : ''}
            style="margin-top: 2px; cursor: pointer;"
          />
          <span style="display: flex; flex-direction: column; gap: 2px; min-width: 0;">
            <span style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <span style="font-size: 12px; font-weight: 600; color: ${badgeColor};">${escapeHtml(src.label)}</span>
              ${checked ? `<span style="font-size: 10.5px; font-weight: 600; color: ${palette.accentRed};">Excluded</span>` : ''}
            </span>
            <span style="font-size: 11px; color: ${palette.textMuted}; line-height: 1.35;">${escapeHtml(src.description)}</span>
          </span>
        </label>
      `;
    }).join('');

    return `
      <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 11px;">
        <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px;">
          <div style="flex: 1 1 280px; min-width: 0;">
            <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Food Search Sources</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">
              Tick any database source to hide it from the Day View Add Food search list (useful for hiding label-only sources without full micronutrients). Direct shortcode lookups are never filtered.
            </div>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0;">
            <button
              type="button"
              id="cronometer-prefs-sources-lab-only"
              ${isLabPresetActive ? 'disabled' : ''}
              style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 5px 10px; font-size: 11.5px; font-weight: 600; cursor: ${isLabPresetActive ? 'not-allowed' : 'pointer'}; opacity: ${isLabPresetActive ? '0.55' : '1'};"
            >Lab &amp; Custom only</button>
            <button
              type="button"
              id="cronometer-prefs-sources-allow-all"
              ${isAllowAllActive ? 'disabled' : ''}
              style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 10px; font-size: 11.5px; font-weight: 500; cursor: ${isAllowAllActive ? 'not-allowed' : 'pointer'}; opacity: ${isAllowAllActive ? '0.55' : '1'};"
            >Allow all</button>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px;">
          ${rowsHtml}
        </div>
      </div>
    `;
  }

  private buildCalendarPrefsCardHtml(draft: UserPreferences, palette: PrefsPalette): string {
    const isRelative = draft.calendarPinnedMode !== 'fixed';
    const monthOptionsHtml = MONTH_NAMES.map(
      (name, idx) =>
        `<option value="${idx + 1}" ${draft.calendarPinnedFixedMonth === idx + 1 ? 'selected' : ''}>${escapeHtml(name)}</option>`
    ).join('');

    const inputStyle = `
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 6px;
      padding: 5px 8px;
      font-size: 12px;
      font-family: inherit;
    `;

    const detailRowHtml = isRelative
      ? `
        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 260px; min-width: 0;">
            <label for="cronometer-prefs-cal-year-offset" style="display: block; font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Years ahead of current month</label>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Default is 1 year ahead so your weekly template days are one year-jump away in Cronometer.</div>
          </div>
          <input type="number" id="cronometer-prefs-cal-year-offset" aria-label="Years ahead of current month" min="1" max="20" value="${draft.calendarPinnedYearOffset}" style="${inputStyle} width: 76px; font-variant-numeric: tabular-nums;" />
        </div>
      `
      : `
        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 240px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Fixed pinned month &amp; year</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Always keep this exact future month pinned as the 4th card in the Calendar panel.</div>
          </div>
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <select id="cronometer-prefs-cal-fixed-month" aria-label="Fixed pinned month" style="${inputStyle}">${monthOptionsHtml}</select>
            <input type="number" id="cronometer-prefs-cal-fixed-year" aria-label="Fixed pinned year" min="2020" max="2099" value="${draft.calendarPinnedFixedYear}" style="${inputStyle} width: 84px; font-variant-numeric: tabular-nums;" />
          </div>
        </div>
      `;

    return `
      <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;">
        <div>
          <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">Calendar</div>
          <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Configure the 4th future month card displayed below the rolling 3-month calendar stack.</div>
        </div>

        <div style="padding-top: 10px; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="flex: 1 1 260px; min-width: 0;">
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Future month mode</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 3px; line-height: 1.45;">Choose whether the 4th card stays relative to the centre month or fixed to a specific month.</div>
          </div>
          <div role="radiogroup" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px; flex-shrink: 0;">
            <button type="button" role="radio" aria-checked="${isRelative ? 'true' : 'false'}" data-pref-cal-mode="relativeYear" style="
              padding: 4px 10px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${isRelative ? palette.accentGreen : 'transparent'};
              color: ${isRelative ? '#ffffff' : palette.textMuted};
            ">Relative (+yr)</button>
            <button type="button" role="radio" aria-checked="${!isRelative ? 'true' : 'false'}" data-pref-cal-mode="fixed" style="
              padding: 4px 10px;
              border: none;
              border-radius: 4px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
              background: ${!isRelative ? palette.accentBlue : 'transparent'};
              color: ${!isRelative ? '#ffffff' : palette.textMuted};
            ">Fixed month</button>
          </div>
        </div>

        ${detailRowHtml}
      </div>
    `;
  }

  private buildApiProfilesBodyHtml(state: PreferencesViewState, palette: PrefsPalette): string {
    const profiles = state.apiProfiles;
    const profileCards: Array<{
      key: ApiProfileKey;
      title: string;
      updatedAt: string | null;
      lines: Array<{ label: string; value: string }>;
    }> = [
      {
        key: 'foodSearch',
        title: WATCH_TARGET_LABELS.foodSearch,
        updatedAt: profiles.foodSearch.updatedAt,
        lines: [
          { label: 'Endpoint', value: `${profiles.foodSearch.method} ${profiles.foodSearch.urlTemplate}` },
          {
            label: 'Query param',
            value: `${profiles.foodSearch.queryParam} (${Object.keys(profiles.foodSearch.staticParams).join(', ') || 'none'})`,
          },
          { label: 'Response keys', value: profiles.foodSearch.responseKeys.slice(0, 8).join(', ') || '—' },
        ],
      },
      {
        key: 'foodData',
        title: WATCH_TARGET_LABELS.foodData,
        updatedAt: profiles.foodData.updatedAt,
        lines: [
          { label: 'Endpoint', value: `${profiles.foodData.method} ${profiles.foodData.urlTemplate}` },
          { label: 'Response keys', value: profiles.foodData.responseKeys.slice(0, 8).join(', ') || '—' },
        ],
      },
      {
        key: 'addServing',
        title: `${WATCH_TARGET_LABELS.addServing} (GWT-RPC)`,
        updatedAt: profiles.addServing.updatedAt,
        lines: [
          { label: 'RPC method', value: `${profiles.addServing.rpcMethod} -> ${profiles.addServing.rpcUrl}` },
          {
            label: 'Strong name / Perm',
            value: `${profiles.addServing.gwtStrongName} / ${profiles.addServing.gwtPermutation || 'captured at runtime'}`,
          },
          { label: 'Serving type', value: profiles.addServing.servingType },
        ],
      },
      {
        key: 'dayData',
        title: `${WATCH_TARGET_LABELS.dayData} (GWT-RPC)`,
        updatedAt: profiles.dayData.updatedAt,
        lines: [
          { label: 'RPC method', value: `${profiles.dayData.rpcMethod} -> ${profiles.dayData.rpcUrl}` },
          {
            label: 'Strong name / Perm',
            value: `${profiles.dayData.gwtStrongName} / ${profiles.dayData.gwtPermutation || 'captured at runtime'}`,
          },
        ],
      },
      {
        key: 'exercise',
        title: WATCH_TARGET_LABELS.exercise,
        updatedAt: profiles.exercise.updatedAt,
        lines: [
          {
            label: 'Captured calls',
            value: `${profiles.exercise.captureCount} recorded (continuous until Stop)`,
          },
          {
            label: 'RPC methods',
            value: profiles.exercise.rpcMethods.join(', ') || '—',
          },
          {
            label: 'Endpoints',
            value: profiles.exercise.endpoints.slice(-4).join(', ') || '—',
          },
        ],
      },
    ];

    const profilesHtml = profileCards
      .map((card) => {
        const isWatchingThis = state.watchTarget === card.key;
        const rowsHtml = card.lines
          .map(
            (line) => `
              <div style="display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; line-height: 1.45; margin-top: 4px;">
                <span style="min-width: 118px; color: ${palette.textMuted}; font-weight: 500;">${escapeHtml(line.label)}:</span>
                <span style="color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; word-break: break-all;">${escapeHtml(line.value)}</span>
              </div>
            `
          )
          .join('');

        return `
          <div style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 12px 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <div>
                <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(card.title)}</div>
                <div style="font-size: 11px; color: ${card.updatedAt ? palette.accentGreen : palette.textMuted}; margin-top: 2px;">${escapeHtml(formatTimestamp(card.updatedAt))}</div>
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button type="button" data-api-watch="${card.key}" style="background: ${isWatchingThis ? palette.accentGreen : palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer;">${isWatchingThis ? 'Watching...' : 'Watch'}</button>
                <button type="button" data-api-copy-profile="${card.key}" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 500; cursor: pointer;">Copy JSON</button>
              </div>
            </div>
            <div style="margin-top: 6px;">${rowsHtml}</div>
          </div>
        `;
      })
      .join('');

    const capturesHtml =
      profiles.recentCaptures.length === 0
        ? `<div style="padding: 14px; font-size: 12px; color: ${palette.textMuted}; background: ${palette.cardBg}; border: 1px dashed ${palette.border}; border-radius: 8px;">No Cronometer calls captured yet. Click <strong>Watch</strong> on any profile above or use <strong>Tools &rarr; Watch for...</strong> while interacting with Cronometer.</div>`
        : profiles.recentCaptures
            .map((trace, idx) => {
              const statusOk = !trace.status || (trace.status >= 200 && trace.status < 300);
              const statusColor = statusOk ? palette.accentGreen : palette.accentRed;
              const titleText = trace.rpcMethod
                ? `${trace.method} RPC:${trace.rpcMethod}`
                : `${trace.method} ${trace.url.replace(/^https:\/\/cronometer\.com/i, '')}`;
              const badgeHtml = trace.matchedTarget
                ? `<span style="font-size: 10px; color: ${palette.accentBlue}; border: 1px solid ${palette.accentBlue}; padding: 1px 6px; border-radius: 4px; font-weight: 600;">${escapeHtml(WATCH_TARGET_LABELS[trace.matchedTarget])}</span>`
                : '';

              return `
                <details style="background: ${palette.cardBg}; border: 1px solid ${palette.border}; border-radius: 8px; padding: 8px 12px;">
                  <summary style="cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; list-style: none;">
                    <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
                      <span style="font-size: 11px; font-weight: 700; color: ${statusColor}; font-family: 'JetBrains Mono', ui-monospace, monospace;">${trace.status ?? '—'}</span>
                      <span style="font-size: 11px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(titleText)}</span>
                      ${badgeHtml}
                    </div>
                    <button type="button" data-api-copy-trace="${idx}" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 4px; padding: 3px 8px; font-size: 10px; font-weight: 600; cursor: pointer; flex-shrink: 0;">Copy Capture</button>
                  </summary>
                  <div style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px; font-size: 11px;">
                    <div style="color: ${palette.textMuted};">Captured ${escapeHtml(formatTimestamp(trace.timestamp))} via ${escapeHtml(trace.transport)}</div>
                    ${
                      trace.requestBody
                        ? `<div><div style="font-weight: 600; color: ${palette.textMuted}; margin-bottom: 2px;">Request body (auth token redacted):</div><pre style="margin: 0; padding: 8px; background: ${palette.codeBg}; border: 1px solid ${palette.border}; border-radius: 6px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; white-space: pre-wrap; word-break: break-all; max-height: 120px; overflow: auto;">${escapeHtml(trace.requestBody)}</pre></div>`
                        : ''
                    }
                    ${
                      trace.responsePreview
                        ? `<div><div style="font-weight: 600; color: ${palette.textMuted}; margin-bottom: 2px;">Response preview:</div><pre style="margin: 0; padding: 8px; background: ${palette.codeBg}; border: 1px solid ${palette.border}; border-radius: 6px; color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; white-space: pre-wrap; word-break: break-all; max-height: 140px; overflow: auto;">${escapeHtml(trace.responsePreview)}</pre></div>`
                        : ''
                    }
                  </div>
                </details>
              `;
            })
            .join('');

    return `
      <div style="max-width: ${PREFS_CONTENT_MAX_WIDTH}; width: 100%; display: flex; flex-direction: column; gap: 18px;">
        <div>
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px;">
            <div>
              <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Learned API Profiles</div>
              <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 2px;">Endpoints and GWT-RPC signatures used by Direct mode (auth tokens are redacted before copy or export).</div>
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 6px;">
              <button type="button" data-api-watch="all" style="background: ${state.watchTarget === 'all' ? palette.accentGreen : palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 6px 12px; font-size: 11px; font-weight: 600; cursor: pointer;">${state.watchTarget === 'all' ? 'Watching All Calls...' : 'Watch All Cronometer Calls'}</button>
              <button type="button" id="cronometer-prefs-api-reset" style="background: transparent; color: ${palette.accentRed}; border: 1px solid ${palette.accentRed}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer;">Reset to Defaults</button>
            </div>
          </div>
          <div style="display: flex; flex-direction: column; gap: 10px;">${profilesHtml}</div>
        </div>

        <div>
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
            <span style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">Recent Captured Traces (${profiles.recentCaptures.length})</span>
            <div style="display: flex; flex-wrap: wrap; gap: 6px;">
              <button type="button" id="cronometer-prefs-api-copy-traces" ${profiles.recentCaptures.length === 0 ? 'disabled' : ''} style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: ${profiles.recentCaptures.length === 0 ? 'not-allowed' : 'pointer'}; opacity: ${profiles.recentCaptures.length === 0 ? '0.55' : '1'};">Copy All Traces JSON</button>
              <button type="button" id="cronometer-prefs-api-copy-all" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 500; cursor: pointer;">Copy All Profiles JSON</button>
              <button type="button" id="cronometer-prefs-api-clear" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 11px; font-weight: 500; cursor: pointer;">Clear Traces</button>
            </div>
          </div>
          <div style="display: flex; flex-direction: column; gap: 8px;">${capturesHtml}</div>
        </div>
      </div>
    `;
  }

  private buildConfigSectionBodyHtml(
    section: ConfigSectionKey,
    state: PreferencesViewState,
    palette: PrefsPalette
  ): string {
    const meta = CONFIG_META[section];
    const dataMap: Record<ConfigSectionKey, { payload: unknown; count: number }> = {
      shortcodes: { payload: state.shortcodes, count: Object.keys(state.shortcodes).length },
      mappings: { payload: state.mappings, count: Object.keys(state.mappings).length },
      drinks: { payload: state.drinks, count: state.drinks.length },
      endings: { payload: state.endings, count: state.endings.length },
      exclusions: { payload: state.exclusions, count: state.exclusions.length },
    };
    const item = dataMap[section];
    const jsonText = JSON.stringify(item.payload, null, 2);

    return `
      <div style="max-width: ${PREFS_CONTENT_MAX_WIDTH}; width: 100%; flex: 1; display: flex; flex-direction: column; gap: 10px; min-height: 0;">
        <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px;">
          <div>
            <div style="font-size: 13px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(meta.label)} (${item.count})</div>
            <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 2px;">Edit raw JSON for <code style="background: ${palette.codeBg}; padding: 1px 5px; border-radius: 4px; font-family: 'JetBrains Mono', ui-monospace, monospace;">${escapeHtml(meta.file)}</code> below and click Apply JSON to update, or use Preferences Import and Export on the General tab to transfer everything in one file.</div>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px;">
            <button type="button" id="cronometer-prefs-config-copy" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Copy Text</button>
            <button type="button" id="cronometer-prefs-config-apply" style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Apply JSON</button>
          </div>
        </div>

        ${
          this.configErrorText
            ? `<div role="alert" style="font-size: 12px; color: ${palette.accentRed}; background: rgba(220, 38, 38, 0.08); border: 1px solid rgba(220, 38, 38, 0.3); padding: 8px 12px; border-radius: 6px; word-break: break-word;">${escapeHtml(this.configErrorText)}</div>`
            : ''
        }

        <textarea id="cronometer-prefs-config-textarea" aria-label="${escapeHtml(meta.label)} JSON editor" spellcheck="false" style="
          width: 100%;
          flex: 1;
          min-height: 300px;
          box-sizing: border-box;
          background: ${palette.codeBg};
          color: ${palette.codeText};
          border: 1px solid ${palette.border};
          border-radius: 8px;
          padding: 12px;
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 12px;
          line-height: 1.5;
          resize: vertical;
        ">${escapeHtml(jsonText)}</textarea>
      </div>
    `;
  }

  private bindRenderedEvents(state: PreferencesViewState): void {
    const root = this.containerEl;
    if (!root) return;

    root.querySelector('#cronometer-prefs-export')?.addEventListener('click', () => {
      if (!this.draftPrefs) return;
      void this.callbacks
        ?.onExportJson(cloneUserPreferences(this.draftPrefs))
        .then((msg) => {
          if (msg) this.setStatusBanner(msg, 'success');
        })
        .catch((err) => {
          this.setStatusBanner(
            err instanceof Error ? err.message : 'Failed to export preferences JSON.',
            'error'
          );
        });
    });

    root.querySelector('#cronometer-prefs-import')?.addEventListener('click', () => {
      if (!this.draftPrefs) return;
      const useCloud =
        state.h2Status.connected &&
        state.h2Status.connectedCloudDrives.length > 0 &&
        this.draftPrefs.useCloudDrive;
      if (!useCloud) {
        this.fileInputEl?.click();
        return;
      }
      void this.callbacks
        ?.onImportFromCloud(cloneUserPreferences(this.draftPrefs))
        .then((msg) => {
          if (msg) this.setStatusBanner(msg, 'success');
        })
        .catch((err) => {
          this.setStatusBanner(
            err instanceof Error ? err.message : 'Failed to import preferences from cloud drive.',
            'error'
          );
        });
    });

    root.querySelector('#cronometer-prefs-save')?.addEventListener('click', () => {
      if (!this.draftPrefs) return;
      const toSave = cloneUserPreferences(this.draftPrefs);
      void this.callbacks
        ?.onSavePreferences(toSave)
        .then((msg) => {
          this.setStatusBanner(msg || 'Preferences saved.', 'success');
        })
        .catch((err) => {
          this.setStatusBanner(
            err instanceof Error ? err.message : 'Failed to save preferences.',
            'error'
          );
        });
    });

    root.querySelector('#cronometer-prefs-close')?.addEventListener('click', () => {
      this.callbacks?.onCloseTab();
    });

    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-prefs-subtab]'))) {
      btn.addEventListener('click', () => {
        const subTab = btn.dataset.prefsSubtab as PreferencesSubTabId | undefined;
        if (!subTab) return;
        this.configErrorText = null;
        this.callbacks?.onSelectSubTab(subTab);
      });
    }

    // General Yes/No toggles
    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-pref-toggle]'))) {
      btn.addEventListener('click', () => {
        if (btn.disabled || !this.draftPrefs) return;
        const field = btn.dataset.prefToggle as
          | 'directMode'
          | 'directAutoRefresh'
          | 'onlyShowErrorMessages'
          | 'useCloudDrive'
          | 'hideCookiePreferencesButton'
          | 'hideSupportButton'
          | 'overrideDiaryChevronToDayView'
          | undefined;
        const val = btn.dataset.prefVal === 'true';
        if (!field) return;
        this.draftPrefs = { ...this.draftPrefs, [field]: val };
        if (
          field === 'useCloudDrive' &&
          val &&
          !this.draftPrefs.cloudDriveProvider &&
          state.h2Status.connectedCloudDrives.length > 0
        ) {
          this.draftPrefs = {
            ...this.draftPrefs,
            cloudDriveProvider: state.h2Status.connectedCloudDrives[0],
          };
        }
        this.renderContent();
      });
    }

    // Clockie H2 Bridge refresh & authorisation origin helper
    root.querySelector('#cronometer-prefs-h2-refresh')?.addEventListener('click', () => {
      void this.callbacks?.onRefreshH2Status().catch((err) => {
        if (this.disposed) return;
        this.setStatusBanner(
          err instanceof Error ? err.message : 'Failed to refresh Clockie H2 status.',
          'error'
        );
      });
    });

    root.querySelector('#cronometer-prefs-h2-copy-origin')?.addEventListener('click', () => {
      const origin = state.h2Status.extensionOrigin;
      if (!origin) return;
      this.callbacks?.onCopyText(origin, 'extension bridge origin');
      this.setStatusBanner('Copied extension origin for Clockie H2.', 'success');
    });

    // General Theme toggle
    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-pref-theme]'))) {
      btn.addEventListener('click', () => {
        if (!this.draftPrefs) return;
        const nextTheme = btn.dataset.prefTheme === 'dark' ? 'dark' : 'light';
        this.draftPrefs = { ...this.draftPrefs, theme: nextTheme };
        this.renderContent();
      });
    }

    // Day View Appearance colour pickers (update live in DOM on input so native picker stays open)
    for (const picker of Array.from(
      root.querySelectorAll<HTMLInputElement>('[data-dv-color-picker]')
    )) {
      const token = picker.dataset.dvColorPicker ?? '';
      const [mode, field] = token.split(':') as [ThemeMode | undefined, keyof DayViewThemeColors | undefined];
      if ((mode !== 'light' && mode !== 'dark') || !field) continue;

      picker.addEventListener('input', () => {
        if (!this.draftPrefs) return;
        const nextHex = normalizeHexColor(picker.value, this.draftPrefs.dayViewColors[mode][field]);
        this.draftPrefs = {
          ...this.draftPrefs,
          dayViewColors: {
            ...this.draftPrefs.dayViewColors,
            [mode]: {
              ...this.draftPrefs.dayViewColors[mode],
              [field]: nextHex,
            },
          },
        };
        const hexInput = root.querySelector<HTMLInputElement>(
          `[data-dv-color-hex="${mode}:${field}"]`
        );
        if (hexInput) hexInput.value = nextHex;
        if (this.draftPrefs.theme === mode) {
          const previewEl = root.querySelector<HTMLElement>(`[data-dv-color-preview="${field}"]`);
          if (previewEl) previewEl.style.background = nextHex;
        }
      });

      picker.addEventListener('change', () => {
        this.renderContent();
      });
    }

    for (const hexInput of Array.from(
      root.querySelectorAll<HTMLInputElement>('[data-dv-color-hex]')
    )) {
      const token = hexInput.dataset.dvColorHex ?? '';
      const [mode, field] = token.split(':') as [ThemeMode | undefined, keyof DayViewThemeColors | undefined];
      if ((mode !== 'light' && mode !== 'dark') || !field) continue;

      hexInput.addEventListener('change', () => {
        if (!this.draftPrefs) return;
        const currentHex = this.draftPrefs.dayViewColors[mode][field];
        const nextHex = normalizeHexColor(hexInput.value, currentHex);
        this.draftPrefs = {
          ...this.draftPrefs,
          dayViewColors: {
            ...this.draftPrefs.dayViewColors,
            [mode]: {
              ...this.draftPrefs.dayViewColors[mode],
              [field]: nextHex,
            },
          },
        };
        this.renderContent();
      });
    }

    root.querySelector('#cronometer-prefs-dv-colors-reset')?.addEventListener('click', () => {
      if (!this.draftPrefs) return;
      this.draftPrefs = {
        ...this.draftPrefs,
        dayViewColors: createDefaultDayViewColors(),
      };
      this.renderContent();
    });

    root.querySelector('#cronometer-prefs-dv-widths-reset')?.addEventListener('click', () => {
      if (!this.draftPrefs) return;
      this.draftPrefs = {
        ...this.draftPrefs,
        dayViewColumnWidths: createDefaultDayViewColumnWidths(),
      };
      this.renderContent();
    });

    // Food Search Sources exclusion checkboxes & presets
    for (const cb of Array.from(
      root.querySelectorAll<HTMLInputElement>('[data-pref-exclude-source]')
    )) {
      cb.addEventListener('change', () => {
        if (!this.draftPrefs) return;
        const sourceKey = cb.dataset.prefExcludeSource;
        if (!sourceKey) return;
        const nextSet = new Set(normalizeExcludedFoodSources(this.draftPrefs.excludedFoodSources));
        if (cb.checked) {
          nextSet.add(sourceKey);
        } else {
          nextSet.delete(sourceKey);
        }
        this.draftPrefs = {
          ...this.draftPrefs,
          excludedFoodSources: Array.from(nextSet),
        };
        this.renderContent();
      });
    }

    root.querySelector('#cronometer-prefs-sources-lab-only')?.addEventListener('click', () => {
      if (!this.draftPrefs) return;
      this.draftPrefs = {
        ...this.draftPrefs,
        excludedFoodSources: getLabCustomExcludedFoodSources(),
      };
      this.renderContent();
    });

    root.querySelector('#cronometer-prefs-sources-allow-all')?.addEventListener('click', () => {
      if (!this.draftPrefs) return;
      this.draftPrefs = {
        ...this.draftPrefs,
        excludedFoodSources: [],
      };
      this.renderContent();
    });

    // Calendar 4th-month preferences
    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-pref-cal-mode]'))) {
      btn.addEventListener('click', () => {
        if (!this.draftPrefs) return;
        const mode = btn.dataset.prefCalMode === 'fixed' ? 'fixed' : 'relativeYear';
        this.draftPrefs = { ...this.draftPrefs, calendarPinnedMode: mode };
        this.renderContent();
      });
    }

    root
      .querySelector<HTMLInputElement>('#cronometer-prefs-cal-year-offset')
      ?.addEventListener('change', (ev) => {
        if (!this.draftPrefs) return;
        const val = Number.parseInt((ev.target as HTMLInputElement).value, 10);
        const clamped = Number.isFinite(val) ? Math.max(1, Math.min(20, val)) : 1;
        this.draftPrefs = { ...this.draftPrefs, calendarPinnedYearOffset: clamped };
        this.renderContent();
      });

    root
      .querySelector<HTMLSelectElement>('#cronometer-prefs-cal-fixed-month')
      ?.addEventListener('change', (ev) => {
        if (!this.draftPrefs) return;
        const val = Number.parseInt((ev.target as HTMLSelectElement).value, 10);
        const clamped = Number.isFinite(val) ? Math.max(1, Math.min(12, val)) : 1;
        this.draftPrefs = { ...this.draftPrefs, calendarPinnedFixedMonth: clamped };
        this.renderContent();
      });

    root
      .querySelector<HTMLInputElement>('#cronometer-prefs-cal-fixed-year')
      ?.addEventListener('change', (ev) => {
        if (!this.draftPrefs) return;
        const val = Number.parseInt((ev.target as HTMLInputElement).value, 10);
        const clamped = Number.isFinite(val) ? Math.max(2020, Math.min(2099, val)) : 2030;
        this.draftPrefs = { ...this.draftPrefs, calendarPinnedFixedYear: clamped };
        this.renderContent();
      });

    // API Profiles actions
    root.querySelector('#cronometer-prefs-api-reset')?.addEventListener('click', () => {
      void this.callbacks
        ?.onResetApiProfiles()
        .then(() => {
          if (this.disposed) return;
          this.setStatusBanner('API profiles reset to built-in defaults.', 'info');
        })
        .catch((err) => {
          if (this.disposed) return;
          this.setStatusBanner(
            err instanceof Error ? err.message : 'Failed to reset API profiles.',
            'error'
          );
        });
    });

    root.querySelector('#cronometer-prefs-api-clear')?.addEventListener('click', () => {
      void this.callbacks
        ?.onClearApiCaptures()
        .then(() => {
          if (this.disposed) return;
          this.setStatusBanner('Cleared captured network traces.', 'info');
        })
        .catch((err) => {
          if (this.disposed) return;
          this.setStatusBanner(
            err instanceof Error ? err.message : 'Failed to clear captured network traces.',
            'error'
          );
        });
    });

    root.querySelector('#cronometer-prefs-api-copy-traces')?.addEventListener('click', () => {
      if (state.apiProfiles.recentCaptures.length === 0) return;
      this.callbacks?.onCopyText(
        JSON.stringify(state.apiProfiles.recentCaptures, null, 2),
        `all ${state.apiProfiles.recentCaptures.length} captured traces`
      );
      this.setStatusBanner(
        `Copied ${state.apiProfiles.recentCaptures.length} captured traces JSON.`,
        'success'
      );
    });

    root.querySelector('#cronometer-prefs-api-copy-all')?.addEventListener('click', () => {
      this.callbacks?.onCopyText(JSON.stringify(state.apiProfiles, null, 2), 'API profiles JSON');
      this.setStatusBanner('Copied all API profiles JSON.', 'success');
    });

    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-api-watch]'))) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.apiWatch as ApiWatchTarget | undefined;
        if (target) this.callbacks?.onStartWatch(target);
      });
    }

    for (const btn of Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-api-copy-profile]')
    )) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.apiCopyProfile as ApiProfileKey | undefined;
        if (!key) return;
        const payload = state.apiProfiles[key];
        this.callbacks?.onCopyText(
          JSON.stringify(payload, null, 2),
          `${WATCH_TARGET_LABELS[key]} profile`
        );
        this.setStatusBanner(`Copied ${WATCH_TARGET_LABELS[key]} JSON.`, 'success');
      });
    }

    for (const btn of Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-api-copy-trace]')
    )) {
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const idx = Number.parseInt(btn.dataset.apiCopyTrace ?? '', 10);
        const trace = state.apiProfiles.recentCaptures[idx];
        if (trace) {
          this.callbacks?.onCopyText(JSON.stringify(trace, null, 2), 'captured network trace');
          this.setStatusBanner('Copied captured network trace.', 'success');
        }
      });
    }

    // Icons sub-tab events
    if (state.activeSubTab === 'icons' && this.draftPrefs) {
      const effectiveTheme = this.draftPrefs.theme;
      const palette = effectiveTheme === 'light' ? LIGHT_PREFS : DARK_PREFS;
      this.iconsTab.bindEvents(
        root,
        {
          theme: effectiveTheme,
          colors: this.draftPrefs.dayViewColors,
          icons: this.draftPrefs.dayViewIcons,
          palette,
        },
        {
          onCommitIcons: (nextIcons, message) => {
            if (!this.draftPrefs) return;
            this.draftPrefs = {
              ...this.draftPrefs,
              dayViewIcons: nextIcons,
            };
            const toSave = cloneUserPreferences(this.draftPrefs);
            void this.callbacks
              ?.onSavePreferences(toSave)
              .then(() => {
                this.setStatusBanner(message, 'success');
              })
              .catch((err) => {
                this.setStatusBanner(
                  err instanceof Error ? err.message : 'Failed to save icon settings.',
                  'error'
                );
              });
          },
          onStatusBanner: (text, tone) => this.setStatusBanner(text, tone),
          onRequestRerender: () => this.renderContent(),
        }
      );
    }

    // Nutrients sub-tab events
    if (state.activeSubTab === 'nutrients' && this.draftPrefs) {
      const effectiveTheme = this.draftPrefs.theme;
      const palette = effectiveTheme === 'light' ? LIGHT_PREFS : DARK_PREFS;
      this.nutrientsTab.bindEvents(
        root,
        {
          theme: effectiveTheme,
          nutrients: this.draftPrefs.dayViewNutrients,
          groupOrder: this.draftPrefs.dayViewNutrientGroupOrder,
          dailyCalorieTargetOverride: this.draftPrefs.dailyCalorieTargetOverride,
          detectedCalorieTargetKcal: state.detectedCalorieTargetKcal ?? null,
          googleSheetsExportFolderPath: this.draftPrefs.googleSheetsExportFolderPath,
          googleSheetsExportFolderId: this.draftPrefs.googleSheetsExportFolderId,
          h2Status: state.h2Status,
          palette,
          nutrientCacheCount: state.nutrientCacheCount ?? 0,
        },
        {
          onUpdateNutrientsDraft: (nextNutrients, rerender) => {
            if (!this.draftPrefs) return;
            this.draftPrefs = {
              ...this.draftPrefs,
              dayViewNutrients: nextNutrients,
            };
            if (rerender) {
              this.renderContent();
            }
          },
          onUpdateGroupOrder: (nextOrder) => {
            if (!this.draftPrefs) return;
            this.draftPrefs = {
              ...this.draftPrefs,
              dayViewNutrientGroupOrder: nextOrder,
            };
            this.renderContent();
          },
          onUpdateCalorieTargetOverride: (nextTarget, rerender) => {
            if (!this.draftPrefs) return;
            this.draftPrefs = {
              ...this.draftPrefs,
              dailyCalorieTargetOverride: nextTarget,
            };
            if (rerender) {
              this.renderContent();
            }
          },
          onDetectedCalorieTarget: (kcal) => {
            this.callbacks?.onDetectedCalorieTarget?.(kcal);
          },
          onChooseGoogleSheetsFolder: async () => {
            if (!this.draftPrefs || !this.callbacks?.onChooseGoogleSheetsFolder) return null;
            const picked = await this.callbacks.onChooseGoogleSheetsFolder(
              cloneUserPreferences(this.draftPrefs)
            );
            if (!picked || !this.draftPrefs) return null;
            this.draftPrefs = {
              ...this.draftPrefs,
              googleSheetsExportFolderPath: picked.folderPath,
              googleSheetsExportFolderId: picked.folderId,
            };
            this.renderContent();
            return picked;
          },
          onClearGoogleSheetsFolder: () => {
            if (!this.draftPrefs) return;
            this.draftPrefs = {
              ...this.draftPrefs,
              googleSheetsExportFolderPath: '',
              googleSheetsExportFolderId: '',
            };
            this.renderContent();
          },
          onClearNutrientCache: async () => {
            if (!this.callbacks?.onClearNutrientCache) return 0;
            return this.callbacks.onClearNutrientCache();
          },
          onStatusBanner: (text, tone) => this.setStatusBanner(text, tone),
          onRequestRerender: () => this.renderContent(),
        }
      );
    }

    // Config JSON editor actions
    if (
      state.activeSubTab === 'shortcodes' ||
      state.activeSubTab === 'mappings' ||
      state.activeSubTab === 'drinks' ||
      state.activeSubTab === 'endings' ||
      state.activeSubTab === 'exclusions'
    ) {
      const section = state.activeSubTab;
      root.querySelector('#cronometer-prefs-config-copy')?.addEventListener('click', () => {
        const ta = root.querySelector<HTMLTextAreaElement>('#cronometer-prefs-config-textarea');
        if (!ta) return;
        this.callbacks?.onCopyText(ta.value, `${CONFIG_META[section].file}`);
        this.setStatusBanner(`Copied ${CONFIG_META[section].file}.`, 'success');
      });

      root.querySelector('#cronometer-prefs-config-apply')?.addEventListener('click', () => {
        const ta = root.querySelector<HTMLTextAreaElement>('#cronometer-prefs-config-textarea');
        if (!ta) return;
        void this.callbacks
          ?.onApplyConfigSection(section, ta.value)
          .then(() => {
            if (this.disposed) return;
            this.configErrorText = null;
            this.setStatusBanner(`Updated ${CONFIG_META[section].file}.`, 'success');
          })
          .catch((err) => {
            if (this.disposed) return;
            this.configErrorText = `Parse Error: ${
              err instanceof Error ? err.message : String(err)
            }`;
            this.renderContent();
          });
      });
    }
  }
}
