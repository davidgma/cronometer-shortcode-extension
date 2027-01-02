// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure layout/tab/theme helpers and OOP VS Code-style Workbench shell
 * controller providing the top Menu Bar (Edit, View, Tools, Help), far-left Activity Bar,
 * multi-tab closeable Main Tab Strip, empty-tab canvas, About dialog, and bottom Status Bar.
 * Docs:
 * - DOM Elements & Events: https://developer.mozilla.org/en-US/docs/Web/API/Document
 * - KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 */

import {
  APP_LICENSE_SUMMARY,
  APP_NAME,
  APP_VERSION,
  MANIFEST_VERSION,
} from '../shared/version.ts';
import { WATCH_TARGET_HINTS, WATCH_TARGET_LABELS } from './apiProfiles.ts';
import {
  CalendarDate,
  formatShortDisplayDate,
  parseIsoDateKey,
  toIsoDateKey,
} from './calendarPanel.ts';
import { DaySelectMenuCommand } from './daySelection.ts';
import { DaySyncQueueStatus } from './daySyncQueue.ts';
import {
  capturePreviouslyFocusedElement,
  restoreFocusSafely,
} from './modalShared.ts';
import { NUTRIENT_GROUPS } from './nutrientCatalog.ts';
import { TrendsPresetId } from './trendsEngine.ts';
import {
  ApiWatchTarget,
  DayMainTabId,
  MainTabId,
  NutrientGroupId,
  NutrientSheetMainTabId,
  PrimaryTabId,
  SidebarPosition,
  ThemeMode,
  TrendsMainTabId,
  ViewMode,
} from './types.ts';

export const MENU_BAR_HEIGHT = 32;
export const ACTIVITY_BAR_WIDTH = 48;
export const TAB_BAR_HEIGHT = 36;
export const STATUS_BAR_HEIGHT = 24;
export const DEFAULT_WORKBENCH_SIDE_WIDTH = 340;
export const MIN_WORKBENCH_MAIN_WIDTH = 420;

export const PRIMARY_TAB_LABELS: Record<PrimaryTabId, string> = {
  log: 'Log Food',
  manage: 'Manage',
  spreadsheet: 'Spreadsheet output',
  calendar: 'Calendar',
};

export const MAIN_TAB_META: Record<'cronometer' | 'preferences', { icon: string; label: string }> = {
  cronometer: { icon: '🍎', label: 'Cronometer' },
  preferences: { icon: '⚙️', label: 'Preferences' },
};

/** Formats a CalendarDate into its canonical Workbench main-tab ID (`day:YYYY-MM-DD`). */
export function toDayMainTabId(date: CalendarDate): DayMainTabId {
  return `day:${toIsoDateKey(date)}`;
}

/** Parses a `day:YYYY-MM-DD` main-tab ID back into a validated CalendarDate (or null for non-day tabs). */
export function parseDayMainTabId(tabId: MainTabId | null | undefined): CalendarDate | null {
  if (!tabId || !tabId.startsWith('day:')) return null;
  return parseIsoDateKey(tabId.slice(4));
}

const VALID_SHEET_SCOPES = new Set<string>([
  'all',
  ...NUTRIENT_GROUPS.map((g) => g.id),
]);

/** Formats a CalendarDate and nutrient group scope into a Workbench main-tab ID (`sheet:YYYY-MM-DD:scope`). */
export function toNutrientSheetMainTabId(
  date: CalendarDate,
  scope: NutrientGroupId | 'all'
): NutrientSheetMainTabId {
  return `sheet:${toIsoDateKey(date)}:${scope}`;
}

/** Parses a `sheet:YYYY-MM-DD:scope` main-tab ID into date, isoDate, and validated scope (or null). */
export function parseNutrientSheetMainTabId(
  tabId: MainTabId | null | undefined
): { date: CalendarDate; isoDate: string; scope: NutrientGroupId | 'all' } | null {
  if (!tabId || !tabId.startsWith('sheet:')) return null;
  const parts = tabId.slice(6).split(':');
  if (parts.length !== 2) return null;
  const [isoDate, rawScope] = parts;
  const date = parseIsoDateKey(isoDate);
  if (!date || !VALID_SHEET_SCOPES.has(rawScope)) return null;
  return {
    date,
    isoDate,
    scope: rawScope as NutrientGroupId | 'all',
  };
}

/** Formats a start/end date pair into a canonical Workbench Trends main-tab ID (`trends:YYYY-MM-DD..YYYY-MM-DD`). */
export function toTrendsMainTabId(start: CalendarDate, end: CalendarDate): TrendsMainTabId {
  return `trends:${toIsoDateKey(start)}..${toIsoDateKey(end)}`;
}

/** Parses a `trends:YYYY-MM-DD..YYYY-MM-DD` main-tab ID back into validated start/end dates (or null). */
export function parseTrendsMainTabId(
  tabId: MainTabId | null | undefined
): { start: CalendarDate; end: CalendarDate; startIso: string; endIso: string } | null {
  if (!tabId || !tabId.startsWith('trends:')) return null;
  const parts = tabId.slice(7).split('..');
  if (parts.length !== 2) return null;
  const [startIso, endIso] = parts;
  const start = parseIsoDateKey(startIso);
  const end = parseIsoDateKey(endIso);
  if (!start || !end) return null;
  return { start, end, startIso, endIso };
}

/** Resolves icon and human-readable label for static, day, nutrient spreadsheet, and trends main tabs. */
export function getMainTabMeta(tabId: MainTabId): { icon: string; label: string } {
  if (tabId === 'cronometer' || tabId === 'preferences') {
    return MAIN_TAB_META[tabId];
  }
  const parsedDay = parseDayMainTabId(tabId);
  if (parsedDay) {
    return { icon: '📅', label: formatShortDisplayDate(parsedDay) };
  }
  const parsedSheet = parseNutrientSheetMainTabId(tabId);
  if (parsedSheet) {
    const scopeLabel =
      parsedSheet.scope === 'all'
        ? 'All Nutrients'
        : NUTRIENT_GROUPS.find((g) => g.id === parsedSheet.scope)?.label ?? parsedSheet.scope;
    return {
      icon: '📊',
      label: `${scopeLabel} · ${formatShortDisplayDate(parsedSheet.date)}`,
    };
  }
  const parsedTrends = parseTrendsMainTabId(tabId);
  if (parsedTrends) {
    return {
      icon: '📈',
      label: `${formatShortDisplayDate(parsedTrends.start)} – ${formatShortDisplayDate(parsedTrends.end)}`,
    };
  }
  return { icon: '📅', label: tabId.replace(/^(day|sheet|trends):/, '') };
}

const ACTIVITY_ICONS: Record<PrimaryTabId, string> = {
  log: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>',
  manage:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>',
  spreadsheet:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><line x1="3" x2="21" y1="9" y2="9" /><line x1="3" x2="21" y1="15" y2="15" /><line x1="9" x2="9" y1="9" y2="21" /><line x1="15" x2="15" y1="9" y2="21" /></svg>',
  calendar:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px;"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>',
};

interface ChromePalette {
  barBg: string;
  barBorder: string;
  barText: string;
  barTextMuted: string;
  barHover: string;
  dropdownBg: string;
  dropdownBorder: string;
  dropdownShadow: string;
  tabBarBg: string;
  tabActiveBg: string;
  tabActiveText: string;
  tabInactiveBg: string;
  canvasBg: string;
  accentGreen: string;
  accentGreenTint: string;
  accentBlue: string;
  accentRed: string;
}

const LIGHT_CHROME: ChromePalette = {
  barBg: '#f8fafc',
  barBorder: '#cbd5e1',
  barText: '#0f172a',
  barTextMuted: '#475569',
  barHover: '#e2e8f0',
  dropdownBg: '#ffffff',
  dropdownBorder: '#cbd5e1',
  dropdownShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
  tabBarBg: '#f1f5f9',
  tabActiveBg: '#ffffff',
  tabActiveText: '#0f172a',
  tabInactiveBg: '#e2e8f0',
  canvasBg: '#f8fafc',
  accentGreen: '#16a34a',
  accentGreenTint: 'rgba(22, 163, 74, 0.1)',
  accentBlue: '#2563eb',
  accentRed: '#dc2626',
};

const DARK_CHROME: ChromePalette = {
  barBg: '#0b1120',
  barBorder: '#1e293b',
  barText: '#e2e8f0',
  barTextMuted: '#94a3b8',
  barHover: '#1e293b',
  dropdownBg: '#0f172a',
  dropdownBorder: '#334155',
  dropdownShadow: '0 10px 25px rgba(0, 0, 0, 0.45)',
  tabBarBg: '#0f172a',
  tabActiveBg: '#1e293b',
  tabActiveText: '#f8fafc',
  tabInactiveBg: '#0f172a',
  canvasBg: '#0f172a',
  accentGreen: '#4caf50',
  accentGreenTint: 'rgba(76, 175, 80, 0.1)',
  accentBlue: '#3b82f6',
  accentRed: '#ef4444',
};

export interface WorkbenchLayoutState {
  viewMode: ViewMode;
  theme: ThemeMode;
  classicOpen: boolean;
  classicPinned: boolean;
  classicPosition: SidebarPosition;
  classicWidth: number;
  workbenchSideOpen: boolean;
  workbenchSideWidth: number;
  activeTab: PrimaryTabId;
  workbenchRightOpen?: boolean;
  workbenchRightWidth?: number;
  rightActiveTab?: PrimaryTabId;
  openMainTabs: MainTabId[];
  activeMainTab: MainTabId | null;
  watchTarget: ApiWatchTarget | null;
  watchCaptureCount: number;
  hideCookiePreferencesButton: boolean;
  hideSupportButton: boolean;
  daySelectedRowCount?: number;
  daySingleFoodSelected?: boolean;
  daySelectedFoodCount?: number;
  daySingleExerciseSelected?: boolean;
  daySingleBiometricSelected?: boolean;
  daySingleNoteSelected?: boolean;
  daySelectedEditableCount?: number;
  dayClipboardCount?: number;
  dayClipboardMode?: 'copy' | 'cut';
  dayClipboardSummary?: string;
  dayClipboardPreservesGroups?: boolean;
  dayHasFoods?: boolean;
  dayHasCopyableItems?: boolean;
  dayIsComplete?: boolean;
  syncStatus?: DaySyncQueueStatus;
  /** Current browser viewport width (`window.innerWidth`) used to detect compact Cronometer diary layout. */
  viewportWidth?: number;
}

export interface WorkbenchShellCallbacks {
  onToggleView(): void;
  onToggleTheme(): void;
  onSelectMenuTab(tabId: PrimaryTabId): void;
  onClickActivityTab(tabId: PrimaryTabId): void;
  onClickRightActivityTab?(tabId: PrimaryTabId): void;
  onOpenPreferences(): void;
  onOpenCronometerPage(): void;
  onSelectMainTab(tabId: MainTabId): void;
  onCloseMainTab(tabId: MainTabId): void;
  onReorderMainTabs?(nextTabs: MainTabId[]): void;
  onCloseActiveMainTab(): void;
  onCloseAllMainTabs(): void;
  onOpenAddFood?(): void;
  onOpenAddExercise?(): void;
  onOpenAddBiometric?(): void;
  onOpenAddNote?(): void;
  onSelectCommand?(cmd: DaySelectMenuCommand): void;
  onEditSelectedFood?(): void;
  onDeleteSelectedFoods?(): void;
  onAddRoundedTimestamp?(): void;
  onCutSelectedFoods?(): void;
  onCopySelectedFoods?(): void;
  onPasteFoods?(): void;
  onMoveSelectedFoodsToGroup?(): void;
  onCopySelectedFoodsToDate?(): void;
  onCopyEntireDay?(): void;
  onCopyEntireDayToDate?(): void;
  onClearEntireDay?(): void;
  onToggleDayComplete?(): void;
  onInspectSelectedFood?(): void;
  onDefineIconForSelectedRow?(): void;
  onStartWatch(target: ApiWatchTarget): void;
  onStopWatch(): void;
  onOpenApiProfiles(): void;
  onOpenTrendsPreset?(preset: TrendsPresetId): void;
}

export interface WorkbenchShellPort {
  mount(callbacks: WorkbenchShellCallbacks): void;
  render(state: WorkbenchLayoutState): void;
  dispose(): void;
}

/** Opens (or focuses) a main-panel tab while preserving existing tab order. */
export function openMainTabState(
  openMainTabs: ReadonlyArray<MainTabId>,
  tabId: MainTabId
): { openMainTabs: MainTabId[]; activeMainTab: MainTabId } {
  const nextTabs = openMainTabs.includes(tabId) ? [...openMainTabs] : [...openMainTabs, tabId];
  return { openMainTabs: nextTabs, activeMainTab: tabId };
}

/** Closes one main-panel tab and selects the nearest remaining tab (or null if none remain). */
export function closeMainTabState(
  openMainTabs: ReadonlyArray<MainTabId>,
  activeMainTab: MainTabId | null,
  tabIdToClose: MainTabId
): { openMainTabs: MainTabId[]; activeMainTab: MainTabId | null } {
  const idx = openMainTabs.indexOf(tabIdToClose);
  if (idx === -1) {
    return { openMainTabs: [...openMainTabs], activeMainTab };
  }
  const nextTabs = openMainTabs.filter((t) => t !== tabIdToClose);
  if (nextTabs.length === 0) {
    return { openMainTabs: [], activeMainTab: null };
  }
  if (activeMainTab !== tabIdToClose) {
    return { openMainTabs: nextTabs, activeMainTab };
  }
  const fallbackIndex = Math.min(idx, nextTabs.length - 1);
  return { openMainTabs: nextTabs, activeMainTab: nextTabs[fallbackIndex] };
}

/**
 * Pure helper moving `draggedTabId` before or after `targetTabId` within `openMainTabs`.
 * Returns a fresh array in the updated order, or a shallow copy unchanged when the move is a no-op.
 */
export function reorderMainTabsState(
  openMainTabs: ReadonlyArray<MainTabId>,
  draggedTabId: MainTabId,
  targetTabId: MainTabId,
  insertBefore: boolean
): MainTabId[] {
  if (draggedTabId === targetTabId) return [...openMainTabs];
  const fromIdx = openMainTabs.indexOf(draggedTabId);
  const targetIdx = openMainTabs.indexOf(targetTabId);
  if (fromIdx === -1 || targetIdx === -1) return [...openMainTabs];

  const remaining = openMainTabs.filter((id) => id !== draggedTabId);
  const adjustedTargetIdx = remaining.indexOf(targetTabId);
  if (adjustedTargetIdx === -1) return [...openMainTabs];
  const insertIdx = insertBefore ? adjustedTargetIdx : adjustedTargetIdx + 1;
  remaining.splice(insertIdx, 0, draggedTabId);
  return remaining;
}

/** Clamps the workbench side panel width to a comfortable responsive range. */
export function clampWorkbenchSideWidth(width: number): number {
  const numeric = Number.isFinite(width) ? Math.round(width) : DEFAULT_WORKBENCH_SIDE_WIDTH;
  return Math.max(180, Math.min(720, numeric));
}

/** Computes the left pixel offset reserved by the Left Activity Bar and optional Left Side Panel in Workbench mode. */
export function getWorkbenchLeftOffset(sideOpen: boolean, sideWidth: number): number {
  return ACTIVITY_BAR_WIDTH + (sideOpen ? clampWorkbenchSideWidth(sideWidth) : 0);
}

/** Computes the right pixel offset reserved by the Right Activity Bar and optional Right Side Panel in Workbench mode. */
export function getWorkbenchRightOffset(rightOpen?: boolean, rightWidth?: number): number {
  return (
    ACTIVITY_BAR_WIDTH +
    (rightOpen ? clampWorkbenchSideWidth(rightWidth ?? DEFAULT_WORKBENCH_SIDE_WIDTH) : 0)
  );
}

/**
 * Clamps left and right Workbench side panel widths against the current viewport so the
 * center main panel retains at least `MIN_WORKBENCH_MAIN_WIDTH` whenever viewport width permits.
 */
export function resolveDualSidePanelWidths(
  leftOpen: boolean,
  leftWidth: number,
  rightOpen: boolean,
  rightWidth: number,
  viewportWidth: number
): { leftWidth: number; rightWidth: number } {
  let left = clampWorkbenchSideWidth(leftWidth);
  let right = clampWorkbenchSideWidth(rightWidth);
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return { leftWidth: left, rightWidth: right };
  }

  const maxCombined = Math.max(0, Math.floor(viewportWidth - ACTIVITY_BAR_WIDTH * 2 - MIN_WORKBENCH_MAIN_WIDTH));

  if (leftOpen && rightOpen) {
    const total = left + right;
    if (total > maxCombined) {
      if (maxCombined <= 360) {
        left = 180;
        right = 180;
      } else {
        const ratio = left / total;
        left = Math.max(180, Math.min(maxCombined - 180, Math.round(maxCombined * ratio)));
        right = Math.max(180, maxCombined - left);
      }
    }
  } else if (leftOpen && left > maxCombined && maxCombined >= 180) {
    left = maxCombined;
  } else if (rightOpen && right > maxCombined && maxCombined >= 180) {
    right = maxCombined;
  }

  return { leftWidth: left, rightWidth: right };
}

export interface DualPanelTabState {
  leftOpen: boolean;
  leftTab: PrimaryTabId;
  rightOpen: boolean;
  rightTab: PrimaryTabId;
}

const PRIMARY_TAB_ORDER: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];

/** Picks the first PrimaryTabId distinct from `exclude`. */
export function pickDistinctPrimaryTab(exclude: PrimaryTabId): PrimaryTabId {
  return PRIMARY_TAB_ORDER.find((t) => t !== exclude) ?? 'calendar';
}

/**
 * Pure state transition when clicking an Activity Bar icon on either the Left or Right side.
 * - Clicking the already-open active tab on the same side collapses that side.
 * - Clicking a tab currently open on the opposite side swaps the two sides cleanly.
 * - Clicking a tab currently assigned to a collapsed opposite side opens it on the clicked side
 *   and reassigns the collapsed side to a distinct fallback tab so `leftTab !== rightTab` holds.
 */
export function resolveDualPanelTabAction(
  state: DualPanelTabState,
  side: 'left' | 'right',
  clickedTab: PrimaryTabId
): DualPanelTabState {
  if (side === 'left') {
    if (state.leftOpen && state.leftTab === clickedTab) {
      return { ...state, leftOpen: false };
    }
    if (state.rightTab === clickedTab) {
      if (state.rightOpen) {
        return {
          leftOpen: true,
          leftTab: clickedTab,
          rightOpen: true,
          rightTab: state.leftTab !== clickedTab ? state.leftTab : pickDistinctPrimaryTab(clickedTab),
        };
      }
      return {
        leftOpen: true,
        leftTab: clickedTab,
        rightOpen: false,
        rightTab: state.leftTab !== clickedTab ? state.leftTab : pickDistinctPrimaryTab(clickedTab),
      };
    }
    return { ...state, leftOpen: true, leftTab: clickedTab };
  }

  if (state.rightOpen && state.rightTab === clickedTab) {
    return { ...state, rightOpen: false };
  }
  if (state.leftTab === clickedTab) {
    if (state.leftOpen) {
      return {
        leftOpen: true,
        leftTab: state.rightTab !== clickedTab ? state.rightTab : pickDistinctPrimaryTab(clickedTab),
        rightOpen: true,
        rightTab: clickedTab,
      };
    }
    return {
      leftOpen: false,
      leftTab: state.rightTab !== clickedTab ? state.rightTab : pickDistinctPrimaryTab(clickedTab),
      rightOpen: true,
      rightTab: clickedTab,
    };
  }
  return { ...state, rightOpen: true, rightTab: clickedTab };
}

/** Matches Ctrl+Shift+K (or Cmd+Shift+K on macOS) for toggling between Classic and Workbench views. */
export function isToggleViewShortcut(
  ev: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'key'>
): boolean {
  return (ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'k';
}

/**
 * Generates the theme-specific CSS rules applied to both left (`#cronometer-sc-sidebar`)
 * and right (`#cronometer-sc-right-sidebar`) panels so Light mode styles every pane,
 * card, form input, and dynamic list item cleanly regardless of which side it is docked on.
 */
export function buildSidebarThemeCss(theme: ThemeMode): string {
  if (theme !== 'light') return '';
  const host =
    ':is(#cronometer-sc-sidebar[data-theme="light"], #cronometer-sc-right-sidebar[data-theme="light"])';
  return `
    ${host} {
      background-color: #ffffff !important;
      color: #0f172a !important;
      border-color: #cbd5e1 !important;
    }
    ${host} #cronometer-sc-classic-header,
    ${host} #cronometer-sc-workbench-panel-header,
    ${host} #cronometer-sc-right-workbench-panel-header,
    ${host} #cronometer-sc-classic-footer,
    ${host} #cronometer-sc-secondary-nav {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
      color: #334155 !important;
    }
    ${host} #cronometer-sc-workbench-panel-title,
    ${host} #cronometer-sc-right-workbench-panel-title {
      color: #0f172a !important;
    }
    ${host} #cronometer-sc-primary-nav-row {
      background-color: #f8fafc !important;
    }
    ${host} > div[style*="background-color: #0f172a"],
    ${host} > div[style*="background-color: rgb(15, 23, 42)"] {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
    }
    ${host} [id^="cronometer-sc-tab-"] {
      background-color: #ffffff !important;
      color: #0f172a !important;
    }
    ${host} div[style*="background-color: #0f172a"],
    ${host} div[style*="background-color: rgb(15, 23, 42)"],
    ${host} div[style*="background-color: rgba(15,23,42"],
    ${host} div[style*="background: rgba(15,23,42"],
    ${host} div[style*="background: #0f172a"] {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
    }
    ${host} input[type="text"],
    ${host} input[type="number"],
    ${host} textarea {
      background-color: #ffffff !important;
      color: #0f172a !important;
      border-color: #cbd5e1 !important;
    }
    ${host} #cronometer-sc-water-textarea,
    ${host} #cronometer-sc-summary-textarea {
      background-color: transparent !important;
      color: #0f172a !important;
    }
    ${host} label,
    ${host} h4,
    ${host} p,
    ${host} #cronometer-sc-list-heading,
    ${host} #cronometer-sc-summary-folder-info {
      color: #334155 !important;
    }
    ${host} #cronometer-sc-summary-folder-name {
      color: #2563eb !important;
    }
    ${host} code {
      background-color: #e2e8f0 !important;
      color: #0f172a !important;
    }
    ${host} #cronometer-sc-active-automation {
      background-color: #eff6ff !important;
      border-color: #93c5fd !important;
    }
    ${host} #cronometer-sc-active-title {
      color: #1d4ed8 !important;
    }
    ${host} #cronometer-sc-step {
      color: #1e40af !important;
    }
    ${host} .sc-glossary-card {
      background-color: #f8fafc !important;
      border: 1px solid #cbd5e1 !important;
      border-left: 3px solid #16a34a !important;
      color: #0f172a !important;
    }
    ${host} .sc-glossary-code {
      color: #15803d !important;
    }
    ${host} .sc-glossary-qty {
      color: #334155 !important;
      font-weight: 500 !important;
    }
    ${host} .sc-glossary-name {
      color: #0f172a !important;
    }
    ${host} .sc-glossary-footer {
      border-top-color: #cbd5e1 !important;
    }
    ${host} .cronometer-sc-inject-btn {
      color: #15803d !important;
    }
    ${host} .sc-list-card {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
      color: #0f172a !important;
    }
    ${host} .sc-list-title {
      color: #0f172a !important;
    }
    ${host} .sc-list-sub {
      color: #334155 !important;
    }
    ${host} .sc-list-pill {
      background-color: #e2e8f0 !important;
      color: #0f172a !important;
    }
    ${host} .sc-glossary-empty,
    ${host} .sc-list-empty {
      color: #475569 !important;
    }
    ${host} #cronometer-sc-btn-folder-summary,
    ${host} #cronometer-sc-btn-copy-water,
    ${host} #cronometer-sc-btn-copy-summary,
    ${host} #cronometer-sc-summary-path-cancel {
      background-color: #f1f5f9 !important;
      color: #0f172a !important;
      border-color: #cbd5e1 !important;
    }
  `;
}

/**
 * Generates CSS rules that hide Cronometer's floating Cookiebot preferences widget
 * and/or Zendesk Support launcher (covering both Zendesk's fixed iframe wrapper and
 * direct-DOM containers) so they do not overlap the extension panels.
 */
export function buildPageOverlayHideCss(
  hideCookiePreferencesButton: boolean,
  hideSupportButton: boolean
): string {
  const rules: string[] = [];

  if (hideCookiePreferencesButton) {
    rules.push(`
      #CookiebotWidget,
      .CookiebotWidget,
      button.CookiebotWidget-logo,
      button[aria-label="Open cookie settings widget"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `);
  }

  if (hideSupportButton) {
    rules.push(`
      iframe#launcher,
      iframe[id="launcher"],
      iframe[data-product="web_widget"],
      iframe[title*="Opens a widget" i],
      iframe[title*="Button to launch messaging" i],
      [class*="WidgetLauncherContainer"],
      div:has(> div > button[data-testid="launcher"][aria-label="Support"]),
      button[data-testid="launcher"][aria-label="Support"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `);
  }

  return rules.join('');
}

export interface ModalViewportInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Generates pure CSS rules that frame Cronometer's native sidebar (`#sidebar`,
 * `.sidebar-content`, `.logo-container`, `.sidebar-link-container`), sticky
 * right-hand calendar (`.sticky-xxl-top`), and bottom-right Crono Coach launcher
 * (`.coach-chat-shell`) cleanly inside the active viewport without breaking
 * Cronometer's native collapsed (70px) <-> expanded width toggle.
 */
export function buildCronometerFixedChromeCss(insets: ModalViewportInsets): string {
  const right = Math.max(0, Math.round(insets.right));
  const top = Math.max(0, Math.round(insets.top));
  const bottom = Math.max(0, Math.round(insets.bottom));
  const vert = top + bottom;

  return `
    .wrapper {
      overflow-x: clip !important;
      overflow-y: visible !important;
    }
    #sidebar {
      position: relative !important;
      overflow: visible !important;
      flex-shrink: 0 !important;
    }
    #sidebar > .sidebar-content {
      position: sticky !important;
      top: ${top}px !important;
      height: calc(100vh - ${vert}px) !important;
      max-height: calc(100vh - ${vert}px) !important;
      min-height: 0 !important;
      overflow: hidden !important;
      box-sizing: border-box !important;
    }
    #sidebar > .sidebar-content > div {
      display: flex !important;
      flex-direction: column !important;
      align-items: stretch !important;
      width: 100% !important;
      height: 100% !important;
      min-height: 0 !important;
      box-sizing: border-box !important;
    }
    #sidebar .logo-container {
      position: relative !important;
      top: auto !important;
      left: auto !important;
      right: auto !important;
      bottom: auto !important;
      flex: 0 0 auto !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 8px !important;
      width: 100% !important;
      min-height: 56px !important;
      margin: 0 !important;
      padding: 8px 12px !important;
      box-sizing: border-box !important;
      z-index: 2 !important;
    }
    #sidebar .logo-container > div {
      margin-right: auto !important;
      min-width: 0 !important;
    }
    #sidebar .logo-container button.sidebar-toggle {
      position: relative !important;
      top: auto !important;
      left: auto !important;
      right: auto !important;
      bottom: auto !important;
      margin: 0 !important;
      flex: 0 0 auto !important;
    }
    #sidebar .sidebar-link-container {
      position: relative !important;
      top: auto !important;
      left: auto !important;
      right: auto !important;
      bottom: auto !important;
      flex: 1 1 auto !important;
      min-height: 0 !important;
      height: auto !important;
      max-height: 100% !important;
      width: 100% !important;
      margin-top: 0 !important;
      padding-top: 4px !important;
      overflow-y: auto !important;
      overflow-x: hidden !important;
      box-sizing: border-box !important;
    }
    .sticky-xxl-top {
      top: ${top + 16}px !important;
    }
    .coach-chat-shell {
      bottom: ${bottom}px !important;
      right: ${right}px !important;
    }
  `;
}

/**
 * Generates CSS rules that recenter and constrain Cronometer's fixed/GWT modal
 * dialogs (such as Add Food/Add Exercise `.pretty-dialog`, `.gwt-DialogBox`,
 * `.modal`, and their backdrops) inside the visible main viewport so the Activity Bar,
 * Side Panel, Menu Bar, Tab Bar, and Status Bar never obscure their headers or footer buttons.
 */
export function buildCronometerModalViewportCss(insets: ModalViewportInsets): string {
  const left = Math.max(0, Math.round(insets.left));
  const right = Math.max(0, Math.round(insets.right));
  const top = Math.max(0, Math.round(insets.top));
  const bottom = Math.max(0, Math.round(insets.bottom));
  const horiz = left + right;
  const vert = top + bottom;

  return `
    body > .gwt-PopupPanelGlass,
    .gwt-PopupPanelGlass,
    .modal-backdrop,
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    [role="dialog"].modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      left: ${left}px !important;
      right: ${right}px !important;
      top: ${top}px !important;
      bottom: ${bottom}px !important;
      width: calc(100vw - ${horiz}px) !important;
      height: calc(100vh - ${vert}px) !important;
      max-width: calc(100vw - ${horiz}px) !important;
      max-height: calc(100vh - ${vert}px) !important;
      box-sizing: border-box !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    [role="dialog"].modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      overflow-y: auto !important;
      overflow-x: hidden !important;
      padding-bottom: 16px !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-dialog {
      min-width: 0 !important;
      max-width: calc(100vw - ${horiz + 24}px) !important;
      margin-left: auto !important;
      margin-right: auto !important;
      box-sizing: border-box !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-content {
      min-width: 0 !important;
      max-width: 100% !important;
      max-height: calc(100vh - ${vert + 24}px) !important;
      display: flex !important;
      flex-direction: column !important;
      overflow: hidden !important;
      box-sizing: border-box !important;
    }
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-body {
      overflow-y: auto !important;
      overflow-x: auto !important;
      min-height: 0 !important;
      min-width: 0 !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    .gwt-DialogBox:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    body > [role="dialog"]:not(.modal):not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]),
    body > [aria-modal="true"]:not(.modal):not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      position: fixed !important;
      left: calc(${left}px + (100vw - ${horiz}px) / 2) !important;
      top: calc(${top}px + (100vh - ${vert}px) / 2) !important;
      right: auto !important;
      bottom: auto !important;
      transform: translate(-50%, -50%) !important;
      margin: 0 !important;
      min-width: 0 !important;
      max-width: calc(100vw - ${horiz + 20}px) !important;
      max-height: calc(100vh - ${vert + 16}px) !important;
      overflow-y: auto !important;
      overflow-x: auto !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) {
      display: flex !important;
      flex-direction: column !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) > .popupContent {
      display: flex !important;
      flex-direction: column !important;
      flex: 1 1 auto !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
      min-height: 0 !important;
      max-height: calc(100vh - ${vert + 16}px) !important;
      overflow-y: auto !important;
      overflow-x: auto !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) > .popupContent > .container {
      display: flex !important;
      flex-direction: column !important;
      flex: 1 1 auto !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
      min-height: 0 !important;
      max-height: 100% !important;
      overflow-y: auto !important;
      overflow-x: auto !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .titlebar-container,
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .static-panel {
      flex: 0 0 auto !important;
      min-width: 0 !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .dynamic-add-exercise-container {
      display: flex !important;
      flex-direction: column !important;
      flex: 1 1 auto !important;
      min-width: 0 !important;
      max-width: 100% !important;
      min-height: 0 !important;
      max-height: calc(100vh - ${vert + 84}px) !important;
      overflow-y: auto !important;
      overflow-x: auto !important;
      padding-bottom: 8px !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .top-level-scroll-container {
      flex: 1 1 auto !important;
      min-width: 0 !important;
      max-width: 100% !important;
      min-height: 120px !important;
      max-height: clamp(160px, calc(100vh - ${vert + 260}px), 520px) !important;
      overflow: auto !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .top-level-scroll-container > table,
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .gwt-TabPanel,
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .gwt-TabPanelBottom,
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .gwt-TabPanelBottom > div {
      width: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .top-level-scroll-container .gwt-TabPanelBottom [style*="overflow: auto"] {
      max-height: clamp(120px, calc(100vh - ${vert + 340}px), 420px) !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) [style*="min-width"],
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-content [style*="min-width"] {
      min-width: 0 !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) [style*="width:"],
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .modal-content [style*="width:"] {
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .row > *,
    .modal:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .row > * {
      min-width: 0 !important;
      box-sizing: border-box !important;
    }
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) input[type="text"],
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) input[type="search"],
    .pretty-dialog:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) select {
      min-width: 0 !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    .gwt-DialogBox:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .dialogContent,
    .gwt-DialogBox:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"]) .dialogMiddleCenterInner {
      min-width: 0 !important;
      max-width: calc(100vw - ${horiz + 36}px) !important;
      box-sizing: border-box !important;
    }
  `;
}

/** Bootstrap 5 `xxl` viewport breakpoint where Cronometer moves its right calendar sidebar to the compact top bar. */
export const CRONOMETER_XXL_BREAKPOINT = 1400;

/**
 * Generates targeted CSS overriding Cronometer's Bootstrap `xxl` responsive
 * classes whenever the middle width left to Cronometer (`viewportWidth` minus
 * extension sidebars/bars) drops below 1400px. Because Bootstrap `@media`
 * rules inspect the full browser window rather than Cronometer's narrowed
 * `<html>` box, this switches Cronometer to its native compact top date bar
 * and lets the main food listing `.col` expand to 100% of available width.
 */
export function buildCronometerCompactDiaryCss(availableMainWidth?: number): string {
  if (
    typeof availableMainWidth !== 'number' ||
    !Number.isFinite(availableMainWidth) ||
    availableMainWidth <= 0 ||
    availableMainWidth >= CRONOMETER_XXL_BREAKPOINT
  ) {
    return '';
  }

  return (
    `.row:has(> .calendar-sidebar) > .calendar-sidebar { display: none !important; }` +
    `.row:has(> .calendar-sidebar) .d-xxl-none.d-xl-block { display: block !important; }` +
    `.row:has(> .calendar-sidebar) .d-xxl-none.d-xl-flex { display: flex !important; }`
  );
}

const WORKBENCH_FOCUS_VISIBLE_CSS =
  `#cronometer-sc-sidebar button:focus-visible, ` +
  `#cronometer-sc-right-sidebar button:focus-visible, ` +
  `#cronometer-sc-sidebar input:focus-visible, ` +
  `#cronometer-sc-sidebar textarea:focus-visible, ` +
  `#cronometer-wb-tab-bar [role="tab"]:focus-visible, ` +
  `#cronometer-wb-tab-bar button:focus-visible { ` +
  `outline: 2px solid #2563eb !important; outline-offset: 1px !important; ` +
  `}`;

/**
 * Generates the injected page-framing CSS that keeps Cronometer's live GWT page
 * positioned cleanly inside either Classic View (below the top Menu Bar) or
 * Workbench View (inside the main tabbed viewport between chrome bars).
 */
export function buildWorkbenchLayoutCss(state: WorkbenchLayoutState): string {
  const themeCss = buildSidebarThemeCss(state.theme);
  const overlayCss = buildPageOverlayHideCss(
    state.hideCookiePreferencesButton,
    state.hideSupportButton
  );

  if (state.viewMode === 'workbench') {
    const leftOffset = getWorkbenchLeftOffset(state.workbenchSideOpen, state.workbenchSideWidth);
    const rightOffset = getWorkbenchRightOffset(state.workbenchRightOpen, state.workbenchRightWidth);
    const topOffset = MENU_BAR_HEIGHT + TAB_BAR_HEIGHT;
    const bottomOffset = STATUS_BAR_HEIGHT;
    const hidePageScroll = state.activeMainTab !== 'cronometer';
    const availableMainWidth =
      typeof state.viewportWidth === 'number'
        ? state.viewportWidth - leftOffset - rightOffset
        : undefined;
    const insets: ModalViewportInsets = {
      left: leftOffset,
      right: rightOffset,
      top: topOffset,
      bottom: bottomOffset,
    };
    const modalCss = buildCronometerModalViewportCss(insets);
    const fixedChromeCss = buildCronometerFixedChromeCss(insets);
    const compactDiaryCss = buildCronometerCompactDiaryCss(availableMainWidth);
    return (
      `html { ` +
      `width: calc(100% - ${leftOffset + rightOffset}px) !important; ` +
      `margin-left: ${leftOffset}px !important; ` +
      `margin-right: ${rightOffset}px !important; ` +
      `margin-top: ${topOffset}px !important; ` +
      `padding-bottom: ${bottomOffset}px !important; ` +
      `min-height: calc(100vh - ${topOffset + bottomOffset}px) !important; ` +
      `box-sizing: border-box !important; ` +
      (hidePageScroll ? `overflow: hidden !important; ` : '') +
      `}` +
      `body { width: 100% !important; min-width: 0 !important; }` +
      `body > div { max-width: 100% !important; }` +
      fixedChromeCss +
      compactDiaryCss +
      modalCss +
      themeCss +
      WORKBENCH_FOCUS_VISIBLE_CSS +
      overlayCss
    );
  }

  const classicBottom = state.watchTarget ? STATUS_BAR_HEIGHT : 0;

  if (state.classicOpen && state.classicPinned) {
    const marginProp = state.classicPosition === 'left' ? 'margin-left' : 'margin-right';
    const clearProp = state.classicPosition === 'left' ? 'margin-right' : 'margin-left';
    const availableMainWidth =
      typeof state.viewportWidth === 'number'
        ? state.viewportWidth - state.classicWidth
        : undefined;
    const insets: ModalViewportInsets = {
      left: state.classicPosition === 'left' ? state.classicWidth : 0,
      right: state.classicPosition === 'right' ? state.classicWidth : 0,
      top: MENU_BAR_HEIGHT,
      bottom: classicBottom,
    };
    const modalCss = buildCronometerModalViewportCss(insets);
    const fixedChromeCss = buildCronometerFixedChromeCss(insets);
    const compactDiaryCss = buildCronometerCompactDiaryCss(availableMainWidth);
    return (
      `html { ` +
      `width: calc(100% - ${state.classicWidth}px) !important; ` +
      `${marginProp}: ${state.classicWidth}px !important; ` +
      `${clearProp}: 0px !important; ` +
      `margin-top: ${MENU_BAR_HEIGHT}px !important; ` +
      `padding-bottom: ${classicBottom}px !important; ` +
      `transition: width 0.3s, margin 0.3s; ` +
      `}` +
      `body { width: 100% !important; min-width: 0 !important; }` +
      `body > div { max-width: 100% !important; }` +
      fixedChromeCss +
      compactDiaryCss +
      modalCss +
      themeCss +
      WORKBENCH_FOCUS_VISIBLE_CSS +
      overlayCss
    );
  }

  const insets: ModalViewportInsets = {
    left: 0,
    right: 0,
    top: MENU_BAR_HEIGHT,
    bottom: classicBottom,
  };
  const modalCss = buildCronometerModalViewportCss(insets);
  const fixedChromeCss = buildCronometerFixedChromeCss(insets);

  return (
    `html { ` +
    `width: 100% !important; ` +
    `margin-left: 0px !important; ` +
    `margin-right: 0px !important; ` +
    `margin-top: ${MENU_BAR_HEIGHT}px !important; ` +
    `padding-bottom: ${classicBottom}px !important; ` +
    `transition: width 0.3s, margin 0.3s; ` +
    `}` +
    fixedChromeCss +
    modalCss +
    themeCss +
    WORKBENCH_FOCUS_VISIBLE_CSS +
    overlayCss
  );
}

type OpenMenuId = 'edit' | 'view' | 'tools' | 'help' | null;

/**
 * Manages the fixed VS Code-style chrome elements (top Menu Bar with Edit, View, Tools & Help,
 * far-left Activity Bar, multi-tab closeable Main Tab Strip, empty-tabs backdrop,
 * About dialog, and bottom Status Bar) plus Ctrl+Shift+K.
 */
export class CronometerWorkbenchShell implements WorkbenchShellPort {
  private callbacks: WorkbenchShellCallbacks | null = null;
  private menuBarEl: HTMLDivElement | null = null;
  private editMenuBtn: HTMLButtonElement | null = null;
  private editDropdownEl: HTMLDivElement | null = null;
  private addFoodItemEl: HTMLButtonElement | null = null;
  private addExerciseItemEl: HTMLButtonElement | null = null;
  private addBiometricItemEl: HTMLButtonElement | null = null;
  private addNoteItemEl: HTMLButtonElement | null = null;
  private selectTriggerEl: HTMLButtonElement | null = null;
  private selectSubmenuEl: HTMLDivElement | null = null;
  private editFoodItemEl: HTMLButtonElement | null = null;
  private editFoodLabelEl: HTMLSpanElement | null = null;
  private deleteFoodItemEl: HTMLButtonElement | null = null;
  private addTimestampItemEl: HTMLButtonElement | null = null;
  private cutFoodItemEl: HTMLButtonElement | null = null;
  private copyFoodItemEl: HTMLButtonElement | null = null;
  private pasteFoodItemEl: HTMLButtonElement | null = null;
  private pasteFoodLabelEl: HTMLSpanElement | null = null;
  private moveFoodGroupItemEl: HTMLButtonElement | null = null;
  private copyFoodToDateItemEl: HTMLButtonElement | null = null;
  private copyEntireDayItemEl: HTMLButtonElement | null = null;
  private copyDayToDateItemEl: HTMLButtonElement | null = null;
  private clearEntireDayItemEl: HTMLButtonElement | null = null;
  private toggleDayCompleteItemEl: HTMLButtonElement | null = null;
  private toggleDayCompleteLabelEl: HTMLSpanElement | null = null;
  private inspectFoodItemEl: HTMLButtonElement | null = null;
  private defineIconItemEl: HTMLButtonElement | null = null;
  private tabsSubmenuEl: HTMLDivElement | null = null;
  private closeActiveTabItemEl: HTMLButtonElement | null = null;
  private closeAllTabsItemEl: HTMLButtonElement | null = null;
  private viewMenuBtn: HTMLButtonElement | null = null;
  private viewDropdownEl: HTMLDivElement | null = null;
  private cronometerPageCheckEl: HTMLSpanElement | null = null;
  private toolsMenuBtn: HTMLButtonElement | null = null;
  private toolsDropdownEl: HTMLDivElement | null = null;
  private helpMenuBtn: HTMLButtonElement | null = null;
  private helpDropdownEl: HTMLDivElement | null = null;
  private aboutModalEl: HTMLDivElement | null = null;
  private aboutReturnFocusEl: HTMLElement | null = null;
  private watchSubmenuEl: HTMLDivElement | null = null;
  private watchParentCheckEl: HTMLSpanElement | null = null;
  private themeHintEl: HTMLSpanElement | null = null;
  private stopWatchItemEl: HTMLButtonElement | null = null;
  private activityBarEl: HTMLDivElement | null = null;
  private rightActivityBarEl: HTMLDivElement | null = null;
  private tabBarEl: HTMLDivElement | null = null;
  private emptyCanvasEl: HTMLDivElement | null = null;
  private statusBarEl: HTMLDivElement | null = null;
  private lastMainTabsSignature = '';
  private lastOpenMainTabs: MainTabId[] = [];
  private draggedTabId: MainTabId | null = null;
  private lastStatusBarSignature = '';
  private openMenu: OpenMenuId = null;
  private isWatchSubmenuOpen = false;
  private isTabsSubmenuOpen = false;
  private isSelectSubmenuOpen = false;
  private isSelectMenuEnabled = false;
  private currentPalette: ChromePalette = LIGHT_CHROME;
  private readonly cleanups: Array<() => void> = [];

  public mount(callbacks: WorkbenchShellCallbacks): void {
    if (this.menuBarEl) return;
    this.callbacks = callbacks;

    this.createMenuBar();
    this.createActivityBar();
    this.createRightActivityBar();
    this.createMainTabBar();
    this.createEmptyCanvas();
    this.createStatusBar();

    const onKeyDown = (ev: KeyboardEvent): void => {
      if (isToggleViewShortcut(ev)) {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeMenus();
        this.callbacks?.onToggleView();
        return;
      }
      if (ev.key === 'Escape') {
        if (this.aboutModalEl) {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeAboutModal();
          return;
        }
        if (this.openMenu) {
          this.closeMenus();
        }
      }
    };

    const onDocumentClick = (ev: MouseEvent): void => {
      if (!this.openMenu) return;
      const target = ev.target as Node | null;
      if (target && this.menuBarEl?.contains(target)) return;
      this.closeMenus();
    };

    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousedown', onDocumentClick);
    this.cleanups.push(() => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mousedown', onDocumentClick);
    });
  }

  public render(state: WorkbenchLayoutState): void {
    const isWorkbench = state.viewMode === 'workbench';
    const palette = state.theme === 'light' ? LIGHT_CHROME : DARK_CHROME;
    this.currentPalette = palette;

    this.applyChromeTheme(palette, state);

    const rightOpen = Boolean(state.workbenchRightOpen);
    const rightActiveTab = state.rightActiveTab ?? 'calendar';
    const tabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];

    if (this.activityBarEl) {
      this.activityBarEl.style.display = isWorkbench ? 'flex' : 'none';
      for (const tab of tabs) {
        const btn = this.activityBarEl.querySelector<HTMLButtonElement>(
          `[data-wb-activity="${tab}"]`
        );
        if (!btn) continue;
        const active = isWorkbench && state.workbenchSideOpen && state.activeTab === tab;
        const openOnOpposite = isWorkbench && rightOpen && rightActiveTab === tab;
        btn.style.color = active ? palette.accentGreen : palette.barTextMuted;
        btn.style.borderLeft = active
          ? `2px solid ${palette.accentGreen}`
          : '2px solid transparent';
        btn.style.backgroundColor = active ? palette.accentGreenTint : 'transparent';
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.title = openOnOpposite
          ? `${PRIMARY_TAB_LABELS[tab]} (open on right — click to swap)`
          : PRIMARY_TAB_LABELS[tab];
        const dot = btn.querySelector<HTMLElement>('[data-wb-opposite-dot]');
        if (dot) {
          dot.style.display = openOnOpposite ? 'block' : 'none';
          dot.style.backgroundColor = palette.accentBlue;
        }
      }
    }

    if (this.rightActivityBarEl) {
      this.rightActivityBarEl.style.display = isWorkbench ? 'flex' : 'none';
      for (const tab of tabs) {
        const btn = this.rightActivityBarEl.querySelector<HTMLButtonElement>(
          `[data-wb-right-activity="${tab}"]`
        );
        if (!btn) continue;
        const active = isWorkbench && rightOpen && rightActiveTab === tab;
        const openOnOpposite = isWorkbench && state.workbenchSideOpen && state.activeTab === tab;
        btn.style.color = active ? palette.accentGreen : palette.barTextMuted;
        btn.style.borderRight = active
          ? `2px solid ${palette.accentGreen}`
          : '2px solid transparent';
        btn.style.backgroundColor = active ? palette.accentGreenTint : 'transparent';
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.title = openOnOpposite
          ? `${PRIMARY_TAB_LABELS[tab]} (open on left — click to swap)`
          : PRIMARY_TAB_LABELS[tab];
        const dot = btn.querySelector<HTMLElement>('[data-wb-opposite-dot]');
        if (dot) {
          dot.style.display = openOnOpposite ? 'block' : 'none';
          dot.style.backgroundColor = palette.accentBlue;
        }
      }
    }

    const leftOffset = getWorkbenchLeftOffset(state.workbenchSideOpen, state.workbenchSideWidth);
    const rightOffset = getWorkbenchRightOffset(state.workbenchRightOpen, state.workbenchRightWidth);

    if (this.tabBarEl) {
      this.tabBarEl.style.display = isWorkbench ? 'flex' : 'none';
      if (isWorkbench) {
        this.tabBarEl.style.left = `${leftOffset}px`;
        this.tabBarEl.style.right = `${rightOffset}px`;
        this.renderMainTabs(state, palette);
      }
    }

    if (this.emptyCanvasEl) {
      const showEmpty = isWorkbench && state.openMainTabs.length === 0;
      this.emptyCanvasEl.style.display = showEmpty ? 'flex' : 'none';
      if (showEmpty) {
        this.emptyCanvasEl.style.left = `${leftOffset}px`;
        this.emptyCanvasEl.style.right = `${rightOffset}px`;
        this.emptyCanvasEl.style.backgroundColor = palette.canvasBg;
        this.emptyCanvasEl.style.color = palette.barTextMuted;
        const titleEl = this.emptyCanvasEl.querySelector<HTMLElement>('[data-wb-empty-title]');
        if (titleEl) titleEl.style.color = palette.barText;
        const secondaryBtn = this.emptyCanvasEl.querySelector<HTMLButtonElement>(
          '#cronometer-wb-empty-open-prefs'
        );
        if (secondaryBtn) {
          secondaryBtn.style.backgroundColor = palette.barBg;
          secondaryBtn.style.color = palette.barText;
          secondaryBtn.style.border = `1px solid ${palette.barBorder}`;
        }
      }
    }

    if (this.statusBarEl) {
      const hasSyncActivity = Boolean(state.syncStatus && state.syncStatus.state !== 'idle');
      const showStatusBar = isWorkbench || state.watchTarget !== null || hasSyncActivity;
      this.statusBarEl.style.display = showStatusBar ? 'flex' : 'none';
      this.renderStatusBarContent(state, palette);
    }

    const isDayTabActive = isWorkbench && parseDayMainTabId(state.activeMainTab) !== null;
    this.isSelectMenuEnabled = isDayTabActive;
    const dayIsComplete = Boolean(state.dayIsComplete);
    const canMutateDay = isDayTabActive && !dayIsComplete;
    if (this.addFoodItemEl) {
      this.addFoodItemEl.disabled = !canMutateDay;
      this.addFoodItemEl.style.opacity = canMutateDay ? '1' : '0.45';
      this.addFoodItemEl.style.cursor = canMutateDay ? 'pointer' : 'default';
    }
    if (this.addExerciseItemEl) {
      this.addExerciseItemEl.disabled = !canMutateDay;
      this.addExerciseItemEl.style.opacity = canMutateDay ? '1' : '0.45';
      this.addExerciseItemEl.style.cursor = canMutateDay ? 'pointer' : 'default';
    }
    if (this.addBiometricItemEl) {
      this.addBiometricItemEl.disabled = !canMutateDay;
      this.addBiometricItemEl.style.opacity = canMutateDay ? '1' : '0.45';
      this.addBiometricItemEl.style.cursor = canMutateDay ? 'pointer' : 'default';
    }
    if (this.addNoteItemEl) {
      this.addNoteItemEl.disabled = !canMutateDay;
      this.addNoteItemEl.style.opacity = canMutateDay ? '1' : '0.45';
      this.addNoteItemEl.style.cursor = canMutateDay ? 'pointer' : 'default';
    }
    if (!isDayTabActive && this.isSelectSubmenuOpen) {
      this.setSelectSubmenuOpen(false);
    }
    if (this.selectTriggerEl) {
      this.selectTriggerEl.disabled = !isDayTabActive;
      this.selectTriggerEl.style.opacity = isDayTabActive ? '1' : '0.45';
      this.selectTriggerEl.style.cursor = isDayTabActive ? 'pointer' : 'default';
    }
    if (this.selectSubmenuEl) {
      for (const item of Array.from(
        this.selectSubmenuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      )) {
        item.disabled = !isDayTabActive;
        item.style.opacity = isDayTabActive ? '1' : '0.45';
        item.style.cursor = isDayTabActive ? 'pointer' : 'default';
      }
    }

    const selectedFoodCount = state.daySelectedFoodCount ?? (state.daySingleFoodSelected ? 1 : 0);
    const selectedEditableCount = state.daySelectedEditableCount ?? selectedFoodCount;
    const hasSelectedEditable = isDayTabActive && selectedEditableCount > 0;
    const canEditSingle =
      canMutateDay &&
      (Boolean(state.daySingleFoodSelected) ||
        Boolean(state.daySingleExerciseSelected) ||
        Boolean(state.daySingleBiometricSelected) ||
        Boolean(state.daySingleNoteSelected));
    const clipboardCount = state.dayClipboardCount ?? 0;

    const setMenuBtnEnabled = (el: HTMLButtonElement | null, enabled: boolean): void => {
      if (!el) return;
      el.disabled = !enabled;
      el.style.opacity = enabled ? '1' : '0.45';
      el.style.cursor = enabled ? 'pointer' : 'default';
    };

    setMenuBtnEnabled(this.editFoodItemEl, canEditSingle);
    if (this.editFoodLabelEl) {
      this.editFoodLabelEl.textContent = state.daySingleExerciseSelected
        ? 'Edit Exercise…'
        : state.daySingleBiometricSelected
          ? 'Edit Biometric…'
          : state.daySingleNoteSelected
            ? 'Edit Note…'
            : 'Edit Serving…';
    }
    setMenuBtnEnabled(this.deleteFoodItemEl, hasSelectedEditable && !dayIsComplete);
    setMenuBtnEnabled(this.addTimestampItemEl, hasSelectedEditable && !dayIsComplete);
    setMenuBtnEnabled(this.cutFoodItemEl, hasSelectedEditable && !dayIsComplete);
    setMenuBtnEnabled(this.copyFoodItemEl, hasSelectedEditable);
    setMenuBtnEnabled(this.pasteFoodItemEl, canMutateDay && clipboardCount > 0);
    const preservesGroups = Boolean(state.dayClipboardPreservesGroups);
    const isCutClipboard = state.dayClipboardMode === 'cut';
    if (this.pasteFoodLabelEl) {
      const baseSummary =
        state.dayClipboardSummary || `${clipboardCount} ${clipboardCount === 1 ? 'Item' : 'Items'}`;
      const pasteVerb = isCutClipboard ? 'Move' : 'Paste';
      this.pasteFoodLabelEl.textContent =
        clipboardCount > 0
          ? `${pasteVerb} ${baseSummary}${preservesGroups ? ' (original groups)' : ''}`
          : 'Paste Item(s)';
    }
    if (this.pasteFoodItemEl) {
      this.pasteFoodItemEl.title = dayIsComplete
        ? 'Day is marked complete — mark incomplete to paste'
        : clipboardCount > 0 && state.dayClipboardSummary
          ? `Paste ${state.dayClipboardSummary}${preservesGroups ? ' into original groups' : ''}`
          : 'Copy food, exercise, biometric, or note rows first to paste';
    }
    setMenuBtnEnabled(this.moveFoodGroupItemEl, hasSelectedEditable && !dayIsComplete);
    setMenuBtnEnabled(this.copyFoodToDateItemEl, hasSelectedEditable);
    const dayHasItems = isDayTabActive && Boolean(state.dayHasCopyableItems ?? state.dayHasFoods);
    setMenuBtnEnabled(this.copyEntireDayItemEl, dayHasItems);
    setMenuBtnEnabled(this.copyDayToDateItemEl, dayHasItems);
    setMenuBtnEnabled(this.clearEntireDayItemEl, dayHasItems && !dayIsComplete);
    setMenuBtnEnabled(this.toggleDayCompleteItemEl, isDayTabActive);
    if (this.toggleDayCompleteLabelEl) {
      this.toggleDayCompleteLabelEl.textContent = dayIsComplete
        ? 'Mark Day Incomplete'
        : 'Mark Day Complete';
    }
    if (this.toggleDayCompleteItemEl) {
      this.toggleDayCompleteItemEl.title = dayIsComplete
        ? 'Mark this day incomplete to unlock editing'
        : 'Mark this day complete to lock editing';
    }
    setMenuBtnEnabled(this.inspectFoodItemEl, isDayTabActive && Boolean(state.daySingleFoodSelected));
    setMenuBtnEnabled(
      this.defineIconItemEl,
      isDayTabActive && (state.daySelectedRowCount ?? 0) === 1
    );

    if (this.closeActiveTabItemEl) {
      const disabled = !isWorkbench || state.activeMainTab === null;
      this.closeActiveTabItemEl.disabled = disabled;
      this.closeActiveTabItemEl.style.opacity = disabled ? '0.45' : '1';
      this.closeActiveTabItemEl.style.cursor = disabled ? 'default' : 'pointer';
    }
    if (this.closeAllTabsItemEl) {
      const disabled = !isWorkbench || state.openMainTabs.length === 0;
      this.closeAllTabsItemEl.disabled = disabled;
      this.closeAllTabsItemEl.style.opacity = disabled ? '0.45' : '1';
      this.closeAllTabsItemEl.style.cursor = disabled ? 'default' : 'pointer';
    }

    if (this.cronometerPageCheckEl) {
      const isCronometerVisible =
        !isWorkbench ||
        (state.openMainTabs.includes('cronometer') && state.activeMainTab === 'cronometer');
      this.cronometerPageCheckEl.style.visibility = isCronometerVisible ? 'visible' : 'hidden';
      this.cronometerPageCheckEl.style.color = palette.accentGreen;
    }

    if (this.viewDropdownEl) {
      const tabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];
      for (const tab of tabs) {
        const check = this.viewDropdownEl.querySelector<HTMLElement>(
          `[data-wb-menu-check="${tab}"]`
        );
        if (check) {
          const isCurrent =
            (isWorkbench &&
              ((state.workbenchSideOpen && state.activeTab === tab) ||
                (rightOpen && rightActiveTab === tab))) ||
            (!isWorkbench && state.classicOpen && state.activeTab === tab);
          check.style.visibility = isCurrent ? 'visible' : 'hidden';
          check.style.color = palette.accentGreen;
        }
      }
    }

    if (this.themeHintEl) {
      this.themeHintEl.textContent = state.theme === 'light' ? 'Light' : 'Dark';
    }

    if (this.watchParentCheckEl) {
      this.watchParentCheckEl.style.visibility = state.watchTarget ? 'visible' : 'hidden';
      this.watchParentCheckEl.style.color = palette.accentBlue;
    }

    if (this.watchSubmenuEl) {
      const targets: ApiWatchTarget[] = [
        'foodSearch',
        'foodData',
        'addServing',
        'dayData',
        'exercise',
        'all',
      ];
      for (const target of targets) {
        const check = this.watchSubmenuEl.querySelector<HTMLElement>(
          `[data-wb-watch-check="${target}"]`
        );
        if (check) {
          check.style.visibility = state.watchTarget === target ? 'visible' : 'hidden';
          check.style.color = palette.accentBlue;
        }
      }
    }

    if (this.stopWatchItemEl) {
      this.stopWatchItemEl.style.display = state.watchTarget ? 'flex' : 'none';
    }
  }

  public dispose(): void {
    for (const fn of this.cleanups) fn();
    this.cleanups.length = 0;
    this.closeAboutModal();
    this.menuBarEl?.remove();
    this.activityBarEl?.remove();
    this.rightActivityBarEl?.remove();
    this.tabBarEl?.remove();
    this.emptyCanvasEl?.remove();
    this.statusBarEl?.remove();
    this.menuBarEl = null;
    this.editMenuBtn = null;
    this.editDropdownEl = null;
    this.addFoodItemEl = null;
    this.addExerciseItemEl = null;
    this.addBiometricItemEl = null;
    this.addNoteItemEl = null;
    this.selectTriggerEl = null;
    this.selectSubmenuEl = null;
    this.editFoodItemEl = null;
    this.editFoodLabelEl = null;
    this.deleteFoodItemEl = null;
    this.addTimestampItemEl = null;
    this.cutFoodItemEl = null;
    this.copyFoodItemEl = null;
    this.pasteFoodItemEl = null;
    this.pasteFoodLabelEl = null;
    this.moveFoodGroupItemEl = null;
    this.copyFoodToDateItemEl = null;
    this.copyEntireDayItemEl = null;
    this.copyDayToDateItemEl = null;
    this.clearEntireDayItemEl = null;
    this.toggleDayCompleteItemEl = null;
    this.toggleDayCompleteLabelEl = null;
    this.inspectFoodItemEl = null;
    this.defineIconItemEl = null;
    this.tabsSubmenuEl = null;
    this.closeActiveTabItemEl = null;
    this.closeAllTabsItemEl = null;
    this.viewMenuBtn = null;
    this.viewDropdownEl = null;
    this.cronometerPageCheckEl = null;
    this.toolsMenuBtn = null;
    this.toolsDropdownEl = null;
    this.helpMenuBtn = null;
    this.helpDropdownEl = null;
    this.watchSubmenuEl = null;
    this.watchParentCheckEl = null;
    this.themeHintEl = null;
    this.stopWatchItemEl = null;
    this.activityBarEl = null;
    this.rightActivityBarEl = null;
    this.tabBarEl = null;
    this.emptyCanvasEl = null;
    this.statusBarEl = null;
    this.aboutReturnFocusEl = null;
    this.lastMainTabsSignature = '';
    this.lastOpenMainTabs = [];
    this.draggedTabId = null;
    this.lastStatusBarSignature = '';
    this.callbacks = null;
  }

  private clearTabDropIndicators(): void {
    if (!this.tabBarEl) return;
    for (const child of Array.from(this.tabBarEl.children)) {
      if (child instanceof HTMLElement) {
        child.style.boxShadow = '';
        child.style.opacity = '';
      }
    }
  }

  private renderMainTabs(state: WorkbenchLayoutState, palette: ChromePalette): void {
    if (!this.tabBarEl) return;
    this.lastOpenMainTabs = [...state.openMainTabs];
    const signature = [
      state.theme,
      state.activeMainTab ?? '',
      state.openMainTabs.join(','),
    ].join('|');
    if (
      signature === this.lastMainTabsSignature &&
      this.tabBarEl.childElementCount === state.openMainTabs.length
    ) {
      return;
    }
    this.lastMainTabsSignature = signature;
    this.tabBarEl.innerHTML = '';
    const canDragTabs = state.openMainTabs.length > 1;

    for (const tabId of state.openMainTabs) {
      const meta = getMainTabMeta(tabId);
      const isActive = state.activeMainTab === tabId;

      const tabEl = document.createElement('div');
      tabEl.id = `cronometer-wb-tab-${tabId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
      tabEl.dataset.wbTabId = tabId;
      tabEl.setAttribute('role', 'tab');
      tabEl.setAttribute('aria-selected', isActive ? 'true' : 'false');
      tabEl.tabIndex = 0;
      tabEl.draggable = canDragTabs;
      Object.assign(tabEl.style, {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        padding: '0 8px 0 14px',
        backgroundColor: isActive ? palette.tabActiveBg : palette.tabInactiveBg,
        color: isActive ? palette.tabActiveText : palette.barTextMuted,
        borderTop: isActive ? `2px solid ${palette.accentGreen}` : '2px solid transparent',
        borderRight: `1px solid ${palette.barBorder}`,
        fontSize: '12px',
        fontWeight: isActive ? '600' : '500',
        cursor: 'pointer',
        flexShrink: '0',
      });

      const labelWrap = document.createElement('span');
      Object.assign(labelWrap.style, {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
      });
      const iconSpan = document.createElement('span');
      iconSpan.textContent = meta.icon;
      iconSpan.style.fontSize = '13px';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = meta.label;
      labelWrap.appendChild(iconSpan);
      labelWrap.appendChild(titleSpan);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.dataset.wbCloseTab = tabId;
      closeBtn.title = `Close ${meta.label}`;
      closeBtn.setAttribute('aria-label', `Close ${meta.label}`);
      closeBtn.textContent = '×';
      closeBtn.draggable = false;
      Object.assign(closeBtn.style, {
        width: '20px',
        height: '20px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        border: 'none',
        borderRadius: '4px',
        color: palette.barTextMuted,
        fontSize: '15px',
        lineHeight: '1',
        cursor: 'pointer',
        padding: '0',
      });

      closeBtn.addEventListener('mouseenter', () => {
        closeBtn.style.backgroundColor = palette.barHover;
        closeBtn.style.color = palette.barText;
      });
      closeBtn.addEventListener('mouseleave', () => {
        closeBtn.style.backgroundColor = 'transparent';
        closeBtn.style.color = palette.barTextMuted;
      });
      closeBtn.addEventListener('mousedown', (ev) => {
        // Prevent dragging from starting when clicking the close button
        ev.stopPropagation();
      });
      closeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.callbacks?.onCloseMainTab(tabId);
      });

      tabEl.addEventListener('click', () => {
        this.callbacks?.onSelectMainTab(tabId);
      });
      tabEl.addEventListener('keydown', (ev) => {
        if (ev.target !== tabEl) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.callbacks?.onSelectMainTab(tabId);
        }
      });

      if (canDragTabs) {
        tabEl.addEventListener('dragstart', (ev) => {
          const targetEl = ev.target as HTMLElement | null;
          if (targetEl?.closest('[data-wb-close-tab]')) {
            ev.preventDefault();
            return;
          }
          this.draggedTabId = tabId;
          tabEl.style.opacity = '0.55';
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', tabId);
          }
        });
        tabEl.addEventListener('dragend', () => {
          this.draggedTabId = null;
          this.clearTabDropIndicators();
        });
        tabEl.addEventListener('dragover', (ev) => {
          if (!this.draggedTabId || this.draggedTabId === tabId) return;
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
          const rect = tabEl.getBoundingClientRect();
          const insertBefore = ev.clientX < rect.left + rect.width / 2;
          for (const child of Array.from(this.tabBarEl?.children ?? [])) {
            if (child instanceof HTMLElement && child !== tabEl) {
              child.style.boxShadow = '';
            }
          }
          tabEl.style.boxShadow = insertBefore
            ? `inset 2px 0 0 ${this.currentPalette.accentBlue}`
            : `inset -2px 0 0 ${this.currentPalette.accentBlue}`;
        });
        tabEl.addEventListener('dragleave', () => {
          tabEl.style.boxShadow = '';
        });
        tabEl.addEventListener('drop', (ev) => {
          if (!this.draggedTabId || this.draggedTabId === tabId) return;
          ev.preventDefault();
          ev.stopPropagation();
          const rect = tabEl.getBoundingClientRect();
          const insertBefore = ev.clientX < rect.left + rect.width / 2;
          const dragged = this.draggedTabId;
          this.draggedTabId = null;
          this.clearTabDropIndicators();
          const nextOrder = reorderMainTabsState(
            this.lastOpenMainTabs,
            dragged,
            tabId,
            insertBefore
          );
          if (nextOrder.join(',') !== this.lastOpenMainTabs.join(',')) {
            this.callbacks?.onReorderMainTabs?.(nextOrder);
          }
        });
      }

      tabEl.appendChild(labelWrap);
      tabEl.appendChild(closeBtn);
      this.tabBarEl.appendChild(tabEl);
    }
  }

  private applyChromeTheme(palette: ChromePalette, state: WorkbenchLayoutState): void {
    if (this.menuBarEl) {
      this.menuBarEl.style.backgroundColor = palette.barBg;
      this.menuBarEl.style.borderBottom = `1px solid ${palette.barBorder}`;
      this.menuBarEl.style.color = palette.barText;
    }

    const menuButtons: Array<[HTMLButtonElement | null, OpenMenuId]> = [
      [this.editMenuBtn, 'edit'],
      [this.viewMenuBtn, 'view'],
      [this.toolsMenuBtn, 'tools'],
      [this.helpMenuBtn, 'help'],
    ];
    for (const [btn, id] of menuButtons) {
      if (!btn) continue;
      btn.style.color = palette.barText;
      btn.style.backgroundColor = this.openMenu === id ? palette.barHover : 'transparent';
    }

    for (const dropdown of [
      this.editDropdownEl,
      this.selectSubmenuEl,
      this.tabsSubmenuEl,
      this.viewDropdownEl,
      this.toolsDropdownEl,
      this.watchSubmenuEl,
      this.helpDropdownEl,
    ]) {
      if (!dropdown) continue;
      dropdown.style.backgroundColor = palette.dropdownBg;
      dropdown.style.border = `1px solid ${palette.dropdownBorder}`;
      dropdown.style.boxShadow = palette.dropdownShadow;

      for (const div of Array.from(dropdown.querySelectorAll<HTMLElement>('[data-wb-divider]'))) {
        div.style.backgroundColor = palette.dropdownBorder;
      }
      for (const item of Array.from(
        dropdown.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      )) {
        item.style.color = item.dataset.wbDanger === 'true' ? palette.accentRed : palette.barText;
      }
      for (const hint of Array.from(dropdown.querySelectorAll<HTMLElement>('[data-wb-hint]'))) {
        hint.style.color = palette.barTextMuted;
      }
    }

    if (this.aboutModalEl) {
      this.applyAboutModalTheme(palette);
    }

    if (this.activityBarEl) {
      this.activityBarEl.style.backgroundColor = palette.barBg;
      this.activityBarEl.style.borderRight = `1px solid ${palette.barBorder}`;
    }

    if (this.rightActivityBarEl) {
      this.rightActivityBarEl.style.backgroundColor = palette.barBg;
      this.rightActivityBarEl.style.borderLeft = `1px solid ${palette.barBorder}`;
    }

    if (this.tabBarEl) {
      this.tabBarEl.style.backgroundColor = palette.tabBarBg;
      this.tabBarEl.style.borderBottom = `1px solid ${palette.barBorder}`;
    }

    if (this.statusBarEl) {
      this.statusBarEl.style.backgroundColor = state.watchTarget
        ? palette.accentBlue
        : palette.barBg;
      this.statusBarEl.style.borderTop = `1px solid ${
        state.watchTarget ? palette.accentBlue : palette.barBorder
      }`;
      this.statusBarEl.style.color = state.watchTarget ? '#ffffff' : palette.barTextMuted;
    }
  }

  private renderStatusBarContent(state: WorkbenchLayoutState, palette: ChromePalette): void {
    if (!this.statusBarEl) return;
    const syncStatus = state.syncStatus;
    const signature = [
      state.theme,
      state.watchTarget ?? '',
      String(state.watchCaptureCount),
      syncStatus?.state ?? 'idle',
      syncStatus?.activeLabel ?? '',
      String(syncStatus?.pendingCount ?? 0),
      syncStatus?.lastError ?? '',
    ].join('|');
    if (signature === this.lastStatusBarSignature) {
      return;
    }
    this.lastStatusBarSignature = signature;
    this.statusBarEl.innerHTML = '';
    const formatSyncText = (st: DaySyncQueueStatus | undefined): string => {
      if (!st || st.state === 'idle') return '';
      if (st.state === 'syncing') {
        const base = st.activeLabel || 'Syncing with Cronometer…';
        return st.pendingCount > 1 ? `${base} (${st.pendingCount} queued)` : base;
      }
      if (st.state === 'synced') {
        return st.activeLabel || 'Synced with Cronometer';
      }
      return st.lastError ? `Sync failed: ${st.lastError}` : 'Sync failed — reloaded from Cronometer';
    };
    const syncText = formatSyncText(syncStatus);
    const hasSyncNotice = Boolean(syncStatus && syncStatus.state !== 'idle' && syncText);

    const buildSyncBadge = (onDarkBlueBar: boolean): HTMLDivElement | null => {
      if (!hasSyncNotice || !syncStatus) return null;
      const wrap = document.createElement('div');
      wrap.dataset.wbSyncIndicator = syncStatus.state;
      Object.assign(wrap.style, {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        minWidth: '0',
        maxWidth: onDarkBlueBar ? '340px' : '100%',
        overflow: 'hidden',
        flexShrink: onDarkBlueBar ? '0' : '1',
      });

      const dot = document.createElement('span');
      dot.style.fontSize = '10px';
      dot.style.lineHeight = '1';
      dot.style.flexShrink = '0';

      const msg = document.createElement('span');
      msg.textContent = syncText;
      Object.assign(msg.style, {
        fontWeight: '500',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      });

      if (syncStatus.state === 'syncing') {
        dot.textContent = '●';
        dot.style.color = onDarkBlueBar ? '#bfdbfe' : palette.accentBlue;
        msg.style.color = onDarkBlueBar ? '#ffffff' : palette.accentBlue;
      } else if (syncStatus.state === 'synced') {
        dot.textContent = '✓';
        dot.style.fontWeight = '700';
        dot.style.color = onDarkBlueBar ? '#86efac' : palette.accentGreen;
        msg.style.color = onDarkBlueBar ? '#ffffff' : palette.accentGreen;
      } else {
        dot.textContent = '●';
        dot.style.color = onDarkBlueBar ? '#fecaca' : palette.accentRed;
        msg.style.color = onDarkBlueBar ? '#ffffff' : palette.accentRed;
      }

      wrap.appendChild(dot);
      wrap.appendChild(msg);
      return wrap;
    };

    if (!state.watchTarget) {
      const syncEl = buildSyncBadge(false);
      if (syncEl) {
        this.statusBarEl.appendChild(syncEl);
      }
      return;
    }

    const label = WATCH_TARGET_LABELS[state.watchTarget];
    const hint = WATCH_TARGET_HINTS[state.watchTarget];
    const countSuffix =
      state.watchTarget === 'all' || state.watchTarget === 'exercise'
        ? ` (${state.watchCaptureCount} captured)`
        : '';

    const left = document.createElement('div');
    Object.assign(left.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      minWidth: '0',
      flex: '1',
      overflow: 'hidden',
    });

    const dot = document.createElement('span');
    dot.textContent = '●';
    dot.style.color = '#86efac';
    dot.style.fontSize = '10px';

    const text = document.createElement('span');
    text.textContent = `Watching ${label}${countSuffix} — ${hint}`;
    Object.assign(text.style, {
      color: '#ffffff',
      fontWeight: '500',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    });

    left.appendChild(dot);
    left.appendChild(text);

    const actions = document.createElement('div');
    Object.assign(actions.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      flexShrink: '0',
    });

    const syncEl = buildSyncBadge(true);
    if (syncEl) {
      actions.appendChild(syncEl);
    }

    const inspectBtn = document.createElement('button');
    inspectBtn.type = 'button';
    inspectBtn.textContent = 'Profiles';
    Object.assign(inspectBtn.style, {
      background: 'rgba(255, 255, 255, 0.16)',
      color: '#ffffff',
      border: '1px solid rgba(255, 255, 255, 0.35)',
      borderRadius: '3px',
      padding: '1px 7px',
      fontSize: '10px',
      fontWeight: '600',
      cursor: 'pointer',
      lineHeight: '1.3',
    });
    inspectBtn.addEventListener('click', () => this.callbacks?.onOpenApiProfiles());

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.textContent = 'Stop';
    Object.assign(stopBtn.style, {
      background: palette.accentRed,
      color: '#ffffff',
      border: 'none',
      borderRadius: '3px',
      padding: '2px 8px',
      fontSize: '10px',
      fontWeight: '600',
      cursor: 'pointer',
      lineHeight: '1.3',
    });
    stopBtn.addEventListener('click', () => this.callbacks?.onStopWatch());

    actions.appendChild(inspectBtn);
    actions.appendChild(stopBtn);
    this.statusBarEl.appendChild(left);
    this.statusBarEl.appendChild(actions);
  }

  private createMenuBar(): void {
    const bar = document.createElement('div');
    bar.id = 'cronometer-wb-menubar';
    Object.assign(bar.style, {
      position: 'fixed',
      top: '0',
      left: '0',
      right: '0',
      height: `${MENU_BAR_HEIGHT}px`,
      backgroundColor: this.currentPalette.barBg,
      borderBottom: `1px solid ${this.currentPalette.barBorder}`,
      color: this.currentPalette.barText,
      display: 'flex',
      alignItems: 'center',
      gap: '2px',
      padding: '0 8px',
      boxSizing: 'border-box',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      fontSize: '12px',
      zIndex: '1000002',
    });

    // Edit menu
    const editGroup = this.createTopMenu(
      'edit',
      'Edit',
      'cronometer-wb-menu-edit',
      'cronometer-wb-edit-dropdown'
    );
    editGroup.dropdown.appendChild(
      this.createMenuItem({
        id: 'cronometer-wb-menu-preferences',
        label: 'Preferences',
        onClick: () => {
          this.closeMenus();
          this.callbacks?.onOpenPreferences();
        },
      })
    );
    editGroup.dropdown.appendChild(this.createDivider());

    const addFoodItem = this.createMenuItem({
      id: 'cronometer-wb-menu-add-food',
      label: 'Add Food…',
      hint: 'A',
      onClick: () => {
        if (addFoodItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onOpenAddFood?.();
      },
    });
    editGroup.dropdown.appendChild(addFoodItem);

    const addExerciseItem = this.createMenuItem({
      id: 'cronometer-wb-menu-add-exercise',
      label: 'Add Exercise…',
      hint: 'E',
      onClick: () => {
        if (addExerciseItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onOpenAddExercise?.();
      },
    });
    editGroup.dropdown.appendChild(addExerciseItem);

    const addBiometricItem = this.createMenuItem({
      id: 'cronometer-wb-menu-add-biometric',
      label: 'Add Biometric…',
      hint: 'B',
      onClick: () => {
        if (addBiometricItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onOpenAddBiometric?.();
      },
    });
    editGroup.dropdown.appendChild(addBiometricItem);

    const addNoteItem = this.createMenuItem({
      id: 'cronometer-wb-menu-add-note',
      label: 'Add Note…',
      hint: 'N',
      onClick: () => {
        if (addNoteItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onOpenAddNote?.();
      },
    });
    editGroup.dropdown.appendChild(addNoteItem);
    editGroup.dropdown.appendChild(this.createDivider());

    const selectWrapper = document.createElement('div');
    selectWrapper.style.position = 'relative';

    const selectTrigger = this.createMenuItem({
      id: 'cronometer-wb-menu-select-trigger',
      label: 'Select',
      hint: '▸',
      onClick: () => {
        if (!this.isSelectMenuEnabled) return;
        this.setTabsSubmenuOpen(false);
        this.setSelectSubmenuOpen(!this.isSelectSubmenuOpen);
      },
    });
    selectTrigger.setAttribute('aria-haspopup', 'menu');
    selectTrigger.setAttribute('aria-expanded', 'false');

    const selectSubmenu = this.createSubmenuContainer('cronometer-wb-select-submenu', '185px');
    const selectItems: Array<{ id: string; label: string; hint?: string; cmd: DaySelectMenuCommand }> = [
      { id: 'cronometer-wb-menu-select-all', label: 'All', hint: 'Ctrl+A', cmd: 'all' },
      { id: 'cronometer-wb-menu-select-none', label: 'None', hint: 'Esc', cmd: 'none' },
      { id: 'cronometer-wb-menu-select-invert', label: 'Invert', cmd: 'invert' },
      { id: 'cronometer-wb-menu-select-pattern', label: 'By Pattern…', cmd: 'byPattern' },
    ];
    for (const def of selectItems) {
      const item = this.createMenuItem({
        id: def.id,
        label: def.label,
        hint: def.hint,
        onClick: () => {
          if (item.disabled || !this.isSelectMenuEnabled) return;
          this.closeMenus();
          this.callbacks?.onSelectCommand?.(def.cmd);
        },
      });
      selectSubmenu.appendChild(item);
    }

    selectWrapper.addEventListener('mouseenter', () => {
      if (!this.isSelectMenuEnabled) return;
      this.setTabsSubmenuOpen(false);
      this.setSelectSubmenuOpen(true);
    });
    selectWrapper.addEventListener('mouseleave', () => this.setSelectSubmenuOpen(false));
    selectWrapper.appendChild(selectTrigger);
    selectWrapper.appendChild(selectSubmenu);
    editGroup.dropdown.appendChild(selectWrapper);

    const editFoodItem = this.createMenuItem({
      id: 'cronometer-wb-menu-edit-food',
      label: 'Edit Serving…',
      hint: 'Enter',
      onClick: () => {
        if (editFoodItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onEditSelectedFood?.();
      },
    });
    const editFoodLabel = editFoodItem.querySelector<HTMLSpanElement>('span > span:last-child');
    editGroup.dropdown.appendChild(editFoodItem);

    const deleteFoodItem = this.createMenuItem({
      id: 'cronometer-wb-menu-delete-food',
      label: 'Delete Item(s)…',
      hint: 'Del',
      onClick: () => {
        if (deleteFoodItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onDeleteSelectedFoods?.();
      },
    });
    editGroup.dropdown.appendChild(deleteFoodItem);

    const addTimestampItem = this.createMenuItem({
      id: 'cronometer-wb-menu-add-timestamp',
      label: 'Add Timestamp…',
      onClick: () => {
        if (addTimestampItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onAddRoundedTimestamp?.();
      },
    });
    editGroup.dropdown.appendChild(addTimestampItem);

    editGroup.dropdown.appendChild(this.createDivider());

    const cutFoodItem = this.createMenuItem({
      id: 'cronometer-wb-menu-cut-food',
      label: 'Cut Item(s)',
      hint: 'Ctrl+X',
      onClick: () => {
        if (cutFoodItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onCutSelectedFoods?.();
      },
    });
    editGroup.dropdown.appendChild(cutFoodItem);

    const copyFoodItem = this.createMenuItem({
      id: 'cronometer-wb-menu-copy-food',
      label: 'Copy Item(s)',
      hint: 'Ctrl+C',
      onClick: () => {
        if (copyFoodItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onCopySelectedFoods?.();
      },
    });
    editGroup.dropdown.appendChild(copyFoodItem);

    const pasteFoodItem = this.createMenuItem({
      id: 'cronometer-wb-menu-paste-food',
      label: 'Paste Item(s)',
      hint: 'Ctrl+V',
      onClick: () => {
        if (pasteFoodItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onPasteFoods?.();
      },
    });
    const pasteFoodLabel = pasteFoodItem.querySelector<HTMLSpanElement>('span > span:last-child');
    editGroup.dropdown.appendChild(pasteFoodItem);

    const moveFoodGroupItem = this.createMenuItem({
      id: 'cronometer-wb-menu-move-food-group',
      label: 'Move to Group…',
      onClick: () => {
        if (moveFoodGroupItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onMoveSelectedFoodsToGroup?.();
      },
    });
    editGroup.dropdown.appendChild(moveFoodGroupItem);

    const copyFoodToDateItem = this.createMenuItem({
      id: 'cronometer-wb-menu-copy-food-date',
      label: 'Copy to Date / Group…',
      onClick: () => {
        if (copyFoodToDateItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onCopySelectedFoodsToDate?.();
      },
    });
    editGroup.dropdown.appendChild(copyFoodToDateItem);

    const copyEntireDayItem = this.createMenuItem({
      id: 'cronometer-wb-menu-copy-day',
      label: 'Copy Entire Day',
      onClick: () => {
        if (copyEntireDayItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onCopyEntireDay?.();
      },
    });
    editGroup.dropdown.appendChild(copyEntireDayItem);

    const copyDayToDateItem = this.createMenuItem({
      id: 'cronometer-wb-menu-copy-day-date',
      label: 'Copy Entire Day to Date…',
      onClick: () => {
        if (copyDayToDateItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onCopyEntireDayToDate?.();
      },
    });
    editGroup.dropdown.appendChild(copyDayToDateItem);

    const clearEntireDayItem = this.createMenuItem({
      id: 'cronometer-wb-menu-clear-day',
      label: 'Clear Entire Day…',
      onClick: () => {
        if (clearEntireDayItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onClearEntireDay?.();
      },
    });
    editGroup.dropdown.appendChild(clearEntireDayItem);

    const toggleDayCompleteItem = this.createMenuItem({
      id: 'cronometer-wb-menu-toggle-day-complete',
      label: 'Mark Day Complete',
      onClick: () => {
        if (toggleDayCompleteItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onToggleDayComplete?.();
      },
    });
    const toggleDayCompleteLabel = toggleDayCompleteItem.querySelector<HTMLSpanElement>(
      'span > span:last-child'
    );
    editGroup.dropdown.appendChild(toggleDayCompleteItem);

    editGroup.dropdown.appendChild(this.createDivider());

    const inspectFoodItem = this.createMenuItem({
      id: 'cronometer-wb-menu-inspect-food',
      label: 'Inspect Nutrients',
      onClick: () => {
        if (inspectFoodItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onInspectSelectedFood?.();
      },
    });
    editGroup.dropdown.appendChild(inspectFoodItem);

    const defineIconItem = this.createMenuItem({
      id: 'cronometer-wb-menu-define-icon',
      label: 'Define Icon',
      onClick: () => {
        if (defineIconItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onDefineIconForSelectedRow?.();
      },
    });
    editGroup.dropdown.appendChild(defineIconItem);

    editGroup.dropdown.appendChild(this.createDivider());

    const tabsWrapper = document.createElement('div');
    tabsWrapper.style.position = 'relative';

    const tabsTrigger = this.createMenuItem({
      id: 'cronometer-wb-menu-tabs-trigger',
      label: 'Tabs',
      hint: '▸',
      onClick: () => {
        this.setSelectSubmenuOpen(false);
        this.setTabsSubmenuOpen(!this.isTabsSubmenuOpen);
      },
    });
    tabsTrigger.setAttribute('aria-haspopup', 'menu');
    tabsTrigger.setAttribute('aria-expanded', 'false');

    const tabsSubmenu = this.createSubmenuContainer('cronometer-wb-tabs-submenu', '175px');
    const closeActiveItem = this.createMenuItem({
      id: 'cronometer-wb-menu-tabs-close',
      label: 'Close',
      onClick: () => {
        if (closeActiveItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onCloseActiveMainTab();
      },
    });
    const closeAllItem = this.createMenuItem({
      id: 'cronometer-wb-menu-tabs-close-all',
      label: 'Close All',
      onClick: () => {
        if (closeAllItem.disabled) return;
        this.closeMenus();
        this.callbacks?.onCloseAllMainTabs();
      },
    });
    tabsSubmenu.appendChild(closeActiveItem);
    tabsSubmenu.appendChild(closeAllItem);

    tabsWrapper.addEventListener('mouseenter', () => {
      this.setSelectSubmenuOpen(false);
      this.setTabsSubmenuOpen(true);
    });
    tabsWrapper.addEventListener('mouseleave', () => this.setTabsSubmenuOpen(false));
    tabsWrapper.appendChild(tabsTrigger);
    tabsWrapper.appendChild(tabsSubmenu);
    editGroup.dropdown.appendChild(tabsWrapper);

    // View menu
    const viewGroup = this.createTopMenu(
      'view',
      'View',
      'cronometer-wb-menu-view',
      'cronometer-wb-view-dropdown'
    );
    viewGroup.dropdown.appendChild(
      this.createMenuItem({
        id: 'cronometer-wb-menu-toggle-view',
        label: 'Toggle view',
        hint: 'Ctrl+Shift+K',
        onClick: () => {
          this.closeMenus();
          this.callbacks?.onToggleView();
        },
      })
    );

    const themeItem = this.createMenuItem({
      id: 'cronometer-wb-menu-toggle-theme',
      label: 'Toggle Light/Dark mode',
      hint: 'Light',
      onClick: () => {
        this.closeMenus();
        this.callbacks?.onToggleTheme();
      },
    });
    this.themeHintEl = themeItem.querySelector<HTMLSpanElement>('[data-wb-hint]');
    viewGroup.dropdown.appendChild(themeItem);
    viewGroup.dropdown.appendChild(this.createDivider());

    const cronometerPageItem = this.createMenuItem({
      id: 'cronometer-wb-menu-cronometer-page',
      label: 'Cronometer Page',
      checkAttr: ['data-wb-cronometer-check', 'true'],
      onClick: () => {
        this.closeMenus();
        this.callbacks?.onOpenCronometerPage();
      },
    });
    this.cronometerPageCheckEl = cronometerPageItem.querySelector<HTMLSpanElement>(
      '[data-wb-cronometer-check]'
    );
    viewGroup.dropdown.appendChild(cronometerPageItem);
    viewGroup.dropdown.appendChild(this.createDivider());

    const tabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];
    for (const tab of tabs) {
      viewGroup.dropdown.appendChild(
        this.createMenuItem({
          label: PRIMARY_TAB_LABELS[tab],
          checkAttr: ['data-wb-menu-check', tab],
          onClick: () => {
            this.closeMenus();
            this.callbacks?.onSelectMenuTab(tab);
          },
        })
      );
    }

    viewGroup.dropdown.appendChild(this.createDivider());
    const trendPresets: Array<{ preset: TrendsPresetId; label: string }> = [
      { preset: '7d', label: 'Trends: Last 7 Days' },
      { preset: '14d', label: 'Trends: Last 14 Days' },
      { preset: '30d', label: 'Trends: Last 30 Days' },
      { preset: '90d', label: 'Trends: Last 90 Days' },
      { preset: 'thisMonth', label: 'Trends: This Month' },
    ];
    for (const item of trendPresets) {
      viewGroup.dropdown.appendChild(
        this.createMenuItem({
          id: `cronometer-wb-menu-trends-${item.preset}`,
          label: item.label,
          onClick: () => {
            this.closeMenus();
            this.callbacks?.onOpenTrendsPreset?.(item.preset);
          },
        })
      );
    }

    // Tools menu with cascading "Watch for..." submenu
    const toolsGroup = this.createTopMenu(
      'tools',
      'Tools',
      'cronometer-wb-menu-tools',
      'cronometer-wb-tools-dropdown'
    );

    const watchGroupWrapper = document.createElement('div');
    watchGroupWrapper.style.position = 'relative';

    const watchTrigger = this.createMenuItem({
      id: 'cronometer-wb-menu-watch-trigger',
      label: 'Watch for...',
      hint: '▸',
      checkAttr: ['data-wb-watch-parent', 'true'],
      onClick: () => {
        this.setWatchSubmenuOpen(!this.isWatchSubmenuOpen);
      },
    });
    watchTrigger.setAttribute('aria-haspopup', 'menu');
    watchTrigger.setAttribute('aria-expanded', 'false');
    this.watchParentCheckEl = watchTrigger.querySelector<HTMLSpanElement>('[data-wb-watch-parent]');
    if (this.watchParentCheckEl) {
      this.watchParentCheckEl.textContent = '●';
      this.watchParentCheckEl.style.fontSize = '9px';
    }

    const watchSubmenu = this.createSubmenuContainer('cronometer-wb-watch-submenu', '220px');

    const watchTargets: ApiWatchTarget[] = [
      'foodSearch',
      'foodData',
      'addServing',
      'dayData',
      'exercise',
      'all',
    ];
    for (const target of watchTargets) {
      watchSubmenu.appendChild(
        this.createMenuItem({
          label: WATCH_TARGET_LABELS[target],
          checkAttr: ['data-wb-watch-check', target],
          onClick: () => {
            this.closeMenus();
            this.callbacks?.onStartWatch(target);
          },
        })
      );
    }

    watchGroupWrapper.addEventListener('mouseenter', () => this.setWatchSubmenuOpen(true));
    watchGroupWrapper.addEventListener('mouseleave', () => this.setWatchSubmenuOpen(false));
    watchGroupWrapper.appendChild(watchTrigger);
    watchGroupWrapper.appendChild(watchSubmenu);
    toolsGroup.dropdown.appendChild(watchGroupWrapper);

    const stopItem = this.createMenuItem({
      id: 'cronometer-wb-menu-stop-watch',
      label: 'Stop Watching',
      danger: true,
      onClick: () => {
        this.closeMenus();
        this.callbacks?.onStopWatch();
      },
    });
    stopItem.style.display = 'none';
    this.stopWatchItemEl = stopItem;
    toolsGroup.dropdown.appendChild(stopItem);

    toolsGroup.dropdown.appendChild(this.createDivider());

    toolsGroup.dropdown.appendChild(
      this.createMenuItem({
        id: 'cronometer-wb-menu-api-profiles',
        label: 'API Profiles & Captures...',
        onClick: () => {
          this.closeMenus();
          this.callbacks?.onOpenApiProfiles();
        },
      })
    );

    // Help menu
    const helpGroup = this.createTopMenu(
      'help',
      'Help',
      'cronometer-wb-menu-help',
      'cronometer-wb-help-dropdown'
    );
    helpGroup.dropdown.appendChild(
      this.createMenuItem({
        id: 'cronometer-wb-menu-about',
        label: 'About',
        onClick: () => {
          this.closeMenus();
          this.openAboutModal();
        },
      })
    );

    bar.appendChild(editGroup.wrapper);
    bar.appendChild(viewGroup.wrapper);
    bar.appendChild(toolsGroup.wrapper);
    bar.appendChild(helpGroup.wrapper);
    document.body.appendChild(bar);

    this.menuBarEl = bar;
    this.editMenuBtn = editGroup.button;
    this.editDropdownEl = editGroup.dropdown;
    this.addFoodItemEl = addFoodItem;
    this.addExerciseItemEl = addExerciseItem;
    this.addBiometricItemEl = addBiometricItem;
    this.addNoteItemEl = addNoteItem;
    this.selectTriggerEl = selectTrigger;
    this.selectSubmenuEl = selectSubmenu;
    this.editFoodItemEl = editFoodItem;
    this.editFoodLabelEl = editFoodLabel;
    this.deleteFoodItemEl = deleteFoodItem;
    this.addTimestampItemEl = addTimestampItem;
    this.cutFoodItemEl = cutFoodItem;
    this.copyFoodItemEl = copyFoodItem;
    this.pasteFoodItemEl = pasteFoodItem;
    this.pasteFoodLabelEl = pasteFoodLabel;
    this.moveFoodGroupItemEl = moveFoodGroupItem;
    this.copyFoodToDateItemEl = copyFoodToDateItem;
    this.copyEntireDayItemEl = copyEntireDayItem;
    this.copyDayToDateItemEl = copyDayToDateItem;
    this.clearEntireDayItemEl = clearEntireDayItem;
    this.toggleDayCompleteItemEl = toggleDayCompleteItem;
    this.toggleDayCompleteLabelEl = toggleDayCompleteLabel;
    this.inspectFoodItemEl = inspectFoodItem;
    this.defineIconItemEl = defineIconItem;
    this.tabsSubmenuEl = tabsSubmenu;
    this.closeActiveTabItemEl = closeActiveItem;
    this.closeAllTabsItemEl = closeAllItem;
    this.viewMenuBtn = viewGroup.button;
    this.viewDropdownEl = viewGroup.dropdown;
    this.toolsMenuBtn = toolsGroup.button;
    this.toolsDropdownEl = toolsGroup.dropdown;
    this.helpMenuBtn = helpGroup.button;
    this.helpDropdownEl = helpGroup.dropdown;
    this.watchSubmenuEl = watchSubmenu;
  }

  private createSubmenuContainer(id: string, minWidth: string): HTMLDivElement {
    const submenu = document.createElement('div');
    submenu.id = id;
    submenu.setAttribute('role', 'menu');
    Object.assign(submenu.style, {
      display: 'none',
      position: 'absolute',
      top: '-4px',
      left: '100%',
      minWidth,
      backgroundColor: this.currentPalette.dropdownBg,
      border: `1px solid ${this.currentPalette.dropdownBorder}`,
      borderRadius: '6px',
      boxShadow: this.currentPalette.dropdownShadow,
      padding: '4px',
      zIndex: '1000004',
    });
    return submenu;
  }

  private createTopMenu(
    menuId: Exclude<OpenMenuId, null>,
    label: string,
    buttonId: string,
    dropdownId: string
  ): { wrapper: HTMLDivElement; button: HTMLButtonElement; dropdown: HTMLDivElement } {
    const wrapper = document.createElement('div');
    wrapper.style.position = 'relative';

    const button = document.createElement('button');
    button.id = buttonId;
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    Object.assign(button.style, {
      background: 'transparent',
      border: 'none',
      color: this.currentPalette.barText,
      fontSize: '12px',
      fontWeight: '500',
      padding: '4px 10px',
      borderRadius: '4px',
      cursor: 'pointer',
      lineHeight: '1.2',
    });

    button.addEventListener('mouseenter', () => {
      if (this.openMenu && this.openMenu !== menuId) {
        this.setOpenMenu(menuId);
      } else if (this.openMenu !== menuId) {
        button.style.backgroundColor = this.currentPalette.barHover;
      }
    });
    button.addEventListener('mouseleave', () => {
      if (this.openMenu !== menuId) {
        button.style.backgroundColor = 'transparent';
      }
    });
    button.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.setOpenMenu(this.openMenu === menuId ? null : menuId);
    });

    const dropdown = document.createElement('div');
    dropdown.id = dropdownId;
    dropdown.setAttribute('role', 'menu');
    Object.assign(dropdown.style, {
      display: 'none',
      position: 'absolute',
      top: 'calc(100% + 2px)',
      left: '0',
      minWidth: '245px',
      backgroundColor: this.currentPalette.dropdownBg,
      border: `1px solid ${this.currentPalette.dropdownBorder}`,
      borderRadius: '6px',
      boxShadow: this.currentPalette.dropdownShadow,
      padding: '4px',
      zIndex: '1000003',
    });

    wrapper.appendChild(button);
    wrapper.appendChild(dropdown);
    return { wrapper, button, dropdown };
  }

  private createDivider(): HTMLDivElement {
    const divider = document.createElement('div');
    divider.dataset.wbDivider = 'true';
    Object.assign(divider.style, {
      height: '1px',
      backgroundColor: this.currentPalette.dropdownBorder,
      margin: '4px 6px',
    });
    return divider;
  }

  private createMenuItem(opts: {
    id?: string;
    label: string;
    hint?: string;
    checkAttr?: [string, string];
    danger?: boolean;
    onClick: () => void;
  }): HTMLButtonElement {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    if (opts.id) item.id = opts.id;
    if (opts.danger) item.dataset.wbDanger = 'true';

    Object.assign(item.style, {
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '6px 10px',
      backgroundColor: 'transparent',
      border: 'none',
      borderRadius: '4px',
      color: opts.danger ? this.currentPalette.accentRed : this.currentPalette.barText,
      fontSize: '12px',
      cursor: 'pointer',
      textAlign: 'left',
    });

    const left = document.createElement('span');
    Object.assign(left.style, {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '8px',
    });

    const check = document.createElement('span');
    if (opts.checkAttr) {
      check.setAttribute(opts.checkAttr[0], opts.checkAttr[1]);
      check.textContent = '✓';
    }
    Object.assign(check.style, {
      width: '12px',
      display: 'inline-block',
      color: this.currentPalette.accentGreen,
      fontWeight: '700',
      visibility: 'hidden',
    });

    const labelSpan = document.createElement('span');
    labelSpan.textContent = opts.label;
    left.appendChild(check);
    left.appendChild(labelSpan);
    item.appendChild(left);

    if (opts.hint) {
      const hintSpan = document.createElement('span');
      hintSpan.dataset.wbHint = 'true';
      hintSpan.textContent = opts.hint;
      Object.assign(hintSpan.style, {
        fontSize: '11px',
        color: this.currentPalette.barTextMuted,
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
      });
      item.appendChild(hintSpan);
    }

    item.addEventListener('mouseenter', () => {
      if (!item.disabled) {
        item.style.backgroundColor = this.currentPalette.barHover;
      }
    });
    item.addEventListener('mouseleave', () => {
      item.style.backgroundColor = 'transparent';
    });
    item.addEventListener('click', (ev) => {
      ev.stopPropagation();
      opts.onClick();
    });

    return item;
  }

  private setSelectSubmenuOpen(open: boolean): void {
    const nextOpen = open && this.isSelectMenuEnabled;
    this.isSelectSubmenuOpen = nextOpen;
    if (this.selectSubmenuEl) {
      this.selectSubmenuEl.style.display = nextOpen ? 'block' : 'none';
    }
    if (this.selectTriggerEl) {
      this.selectTriggerEl.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    }
  }

  private setTabsSubmenuOpen(open: boolean): void {
    this.isTabsSubmenuOpen = open;
    if (this.tabsSubmenuEl) {
      this.tabsSubmenuEl.style.display = open ? 'block' : 'none';
    }
    const trigger = this.editDropdownEl?.querySelector<HTMLButtonElement>(
      '#cronometer-wb-menu-tabs-trigger'
    );
    if (trigger) {
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }

  private setWatchSubmenuOpen(open: boolean): void {
    this.isWatchSubmenuOpen = open;
    if (this.watchSubmenuEl) {
      this.watchSubmenuEl.style.display = open ? 'block' : 'none';
    }
    const trigger = this.toolsDropdownEl?.querySelector<HTMLButtonElement>(
      '#cronometer-wb-menu-watch-trigger'
    );
    if (trigger) {
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }

  private setOpenMenu(next: OpenMenuId): void {
    this.openMenu = next;
    if (next !== 'edit') {
      this.setSelectSubmenuOpen(false);
      this.setTabsSubmenuOpen(false);
    }
    if (next !== 'tools') this.setWatchSubmenuOpen(false);

    const toggle = (
      id: Exclude<OpenMenuId, null>,
      btn: HTMLButtonElement | null,
      dropdown: HTMLDivElement | null
    ): void => {
      const isOpen = this.openMenu === id;
      if (dropdown) dropdown.style.display = isOpen ? 'block' : 'none';
      if (btn) {
        btn.style.backgroundColor = isOpen ? this.currentPalette.barHover : 'transparent';
        btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      }
    };
    toggle('edit', this.editMenuBtn, this.editDropdownEl);
    toggle('view', this.viewMenuBtn, this.viewDropdownEl);
    toggle('tools', this.toolsMenuBtn, this.toolsDropdownEl);
    toggle('help', this.helpMenuBtn, this.helpDropdownEl);
  }

  private closeMenus(): void {
    this.setOpenMenu(null);
  }

  private openAboutModal(): void {
    if (this.aboutModalEl) {
      this.applyAboutModalTheme(this.currentPalette);
      return;
    }
    this.aboutReturnFocusEl = capturePreviouslyFocusedElement();

    const overlay = document.createElement('div');
    overlay.id = 'cronometer-wb-about-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'cronometer-wb-about-title');
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '1000012',
      backgroundColor: 'rgba(15, 23, 42, 0.56)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '20px',
      boxSizing: 'border-box',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
    });

    const card = document.createElement('div');
    card.dataset.wbAboutCard = 'true';
    Object.assign(card.style, {
      width: 'min(420px, 94vw)',
      borderRadius: '10px',
      padding: '20px 22px',
      boxSizing: 'border-box',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
    });

    const header = document.createElement('div');
    Object.assign(header.style, {
      display: 'flex',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: '12px',
    });

    const titleWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.id = 'cronometer-wb-about-title';
    title.dataset.wbAboutTitle = 'true';
    title.textContent = APP_NAME;
    Object.assign(title.style, {
      margin: '0',
      fontSize: '16px',
      fontWeight: '700',
      lineHeight: '1.3',
    });

    const versionLine = document.createElement('div');
    versionLine.dataset.wbAboutVersion = 'true';
    versionLine.textContent = `Version ${APP_VERSION} (Manifest ${MANIFEST_VERSION})`;
    Object.assign(versionLine.style, {
      marginTop: '4px',
      fontSize: '13px',
      fontWeight: '600',
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
    });

    titleWrap.appendChild(title);
    titleWrap.appendChild(versionLine);

    const closeIconBtn = document.createElement('button');
    closeIconBtn.type = 'button';
    closeIconBtn.dataset.wbAboutClose = 'true';
    closeIconBtn.setAttribute('aria-label', 'Close About dialog');
    closeIconBtn.textContent = '×';
    Object.assign(closeIconBtn.style, {
      width: '28px',
      height: '28px',
      borderRadius: '6px',
      fontSize: '17px',
      lineHeight: '1',
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: '0',
    });
    closeIconBtn.addEventListener('click', () => this.closeAboutModal());

    header.appendChild(titleWrap);
    header.appendChild(closeIconBtn);

    const divider = document.createElement('div');
    divider.dataset.wbAboutDivider = 'true';
    divider.style.height = '1px';

    const meta = document.createElement('div');
    meta.dataset.wbAboutMeta = 'true';
    meta.textContent = APP_LICENSE_SUMMARY;
    Object.assign(meta.style, {
      fontSize: '12px',
      lineHeight: '1.5',
    });

    const footer = document.createElement('div');
    Object.assign(footer.style, {
      display: 'flex',
      justifyContent: 'flex-end',
      marginTop: '4px',
    });

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.textContent = 'Close';
    Object.assign(okBtn.style, {
      backgroundColor: '#2563eb',
      color: '#ffffff',
      border: 'none',
      borderRadius: '6px',
      padding: '6px 14px',
      fontSize: '12px',
      fontWeight: '600',
      cursor: 'pointer',
    });
    okBtn.addEventListener('click', () => this.closeAboutModal());
    footer.appendChild(okBtn);

    card.appendChild(header);
    card.appendChild(divider);
    card.appendChild(meta);
    card.appendChild(footer);
    overlay.appendChild(card);

    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) {
        this.closeAboutModal();
      }
    });

    document.body.appendChild(overlay);
    this.aboutModalEl = overlay;
    this.applyAboutModalTheme(this.currentPalette);
    okBtn.focus();
  }

  private applyAboutModalTheme(palette: ChromePalette): void {
    if (!this.aboutModalEl) return;
    const card = this.aboutModalEl.querySelector<HTMLElement>('[data-wb-about-card]');
    if (card) {
      card.style.backgroundColor = palette.dropdownBg;
      card.style.color = palette.barText;
      card.style.border = `1px solid ${palette.dropdownBorder}`;
      card.style.boxShadow = palette.dropdownShadow;
    }
    const title = this.aboutModalEl.querySelector<HTMLElement>('[data-wb-about-title]');
    if (title) title.style.color = palette.barText;
    const version = this.aboutModalEl.querySelector<HTMLElement>('[data-wb-about-version]');
    if (version) version.style.color = palette.accentBlue;
    const divider = this.aboutModalEl.querySelector<HTMLElement>('[data-wb-about-divider]');
    if (divider) divider.style.backgroundColor = palette.dropdownBorder;
    const meta = this.aboutModalEl.querySelector<HTMLElement>('[data-wb-about-meta]');
    if (meta) meta.style.color = palette.barTextMuted;
    const closeBtn = this.aboutModalEl.querySelector<HTMLElement>('[data-wb-about-close]');
    if (closeBtn) {
      closeBtn.style.backgroundColor = palette.barBg;
      closeBtn.style.color = palette.barText;
      closeBtn.style.border = `1px solid ${palette.dropdownBorder}`;
    }
  }

  private closeAboutModal(): void {
    if (!this.aboutModalEl) return;
    this.aboutModalEl.remove();
    this.aboutModalEl = null;
    const returnFocus = this.aboutReturnFocusEl;
    this.aboutReturnFocusEl = null;
    restoreFocusSafely(returnFocus);
  }

  private createActivityBar(): void {
    const bar = document.createElement('div');
    bar.id = 'cronometer-wb-activitybar';
    Object.assign(bar.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT}px`,
      bottom: `${STATUS_BAR_HEIGHT}px`,
      left: '0',
      width: `${ACTIVITY_BAR_WIDTH}px`,
      backgroundColor: this.currentPalette.barBg,
      borderRight: `1px solid ${this.currentPalette.barBorder}`,
      display: 'none',
      flexDirection: 'column',
      alignItems: 'center',
      paddingTop: '6px',
      gap: '4px',
      boxSizing: 'border-box',
      zIndex: '1000000',
    });

    const tabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];
    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.wbActivity = tab;
      btn.title = PRIMARY_TAB_LABELS[tab];
      btn.setAttribute('aria-label', `${PRIMARY_TAB_LABELS[tab]} (left panel)`);
      btn.innerHTML = `${ACTIVITY_ICONS[tab]}<span data-wb-opposite-dot="true" style="display: none; position: absolute; right: 6px; bottom: 7px; width: 5px; height: 5px; border-radius: 999px; background-color: ${this.currentPalette.accentBlue};"></span>`;
      Object.assign(btn.style, {
        position: 'relative',
        width: '100%',
        height: '44px',
        background: 'transparent',
        border: 'none',
        borderLeft: '2px solid transparent',
        color: this.currentPalette.barTextMuted,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        padding: '0',
        transition: 'color 0.15s, background-color 0.15s',
      });

      btn.addEventListener('mouseenter', () => {
        if (btn.getAttribute('aria-pressed') !== 'true') {
          btn.style.color = this.currentPalette.barText;
        }
      });
      btn.addEventListener('mouseleave', () => {
        if (btn.getAttribute('aria-pressed') !== 'true') {
          btn.style.color = this.currentPalette.barTextMuted;
        }
      });
      btn.addEventListener('click', () => {
        this.callbacks?.onClickActivityTab(tab);
      });

      bar.appendChild(btn);
    }

    document.body.appendChild(bar);
    this.activityBarEl = bar;
  }

  private createRightActivityBar(): void {
    const bar = document.createElement('div');
    bar.id = 'cronometer-wb-right-activitybar';
    Object.assign(bar.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT}px`,
      bottom: `${STATUS_BAR_HEIGHT}px`,
      right: '0',
      width: `${ACTIVITY_BAR_WIDTH}px`,
      backgroundColor: this.currentPalette.barBg,
      borderLeft: `1px solid ${this.currentPalette.barBorder}`,
      display: 'none',
      flexDirection: 'column',
      alignItems: 'center',
      paddingTop: '6px',
      gap: '4px',
      boxSizing: 'border-box',
      zIndex: '1000000',
    });

    const tabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];
    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.wbRightActivity = tab;
      btn.title = PRIMARY_TAB_LABELS[tab];
      btn.setAttribute('aria-label', `${PRIMARY_TAB_LABELS[tab]} (right panel)`);
      btn.innerHTML = `${ACTIVITY_ICONS[tab]}<span data-wb-opposite-dot="true" style="display: none; position: absolute; left: 6px; bottom: 7px; width: 5px; height: 5px; border-radius: 999px; background-color: ${this.currentPalette.accentBlue};"></span>`;
      Object.assign(btn.style, {
        position: 'relative',
        width: '100%',
        height: '44px',
        background: 'transparent',
        border: 'none',
        borderRight: '2px solid transparent',
        color: this.currentPalette.barTextMuted,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        padding: '0',
        transition: 'color 0.15s, background-color 0.15s',
      });

      btn.addEventListener('mouseenter', () => {
        if (btn.getAttribute('aria-pressed') !== 'true') {
          btn.style.color = this.currentPalette.barText;
        }
      });
      btn.addEventListener('mouseleave', () => {
        if (btn.getAttribute('aria-pressed') !== 'true') {
          btn.style.color = this.currentPalette.barTextMuted;
        }
      });
      btn.addEventListener('click', () => {
        this.callbacks?.onClickRightActivityTab?.(tab);
      });

      bar.appendChild(btn);
    }

    document.body.appendChild(bar);
    this.rightActivityBarEl = bar;
  }

  private createMainTabBar(): void {
    const bar = document.createElement('div');
    bar.id = 'cronometer-wb-tabbar';
    bar.setAttribute('role', 'tablist');
    Object.assign(bar.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT}px`,
      left: `${ACTIVITY_BAR_WIDTH + DEFAULT_WORKBENCH_SIDE_WIDTH}px`,
      right: '0',
      height: `${TAB_BAR_HEIGHT}px`,
      backgroundColor: this.currentPalette.tabBarBg,
      borderBottom: `1px solid ${this.currentPalette.barBorder}`,
      display: 'none',
      alignItems: 'stretch',
      overflowX: 'auto',
      boxSizing: 'border-box',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      zIndex: '999999',
    });

    document.body.appendChild(bar);
    this.tabBarEl = bar;
  }

  private createEmptyCanvas(): void {
    const canvas = document.createElement('div');
    canvas.id = 'cronometer-wb-empty-canvas';
    Object.assign(canvas.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
      left: `${ACTIVITY_BAR_WIDTH + DEFAULT_WORKBENCH_SIDE_WIDTH}px`,
      right: '0',
      bottom: `${STATUS_BAR_HEIGHT}px`,
      backgroundColor: this.currentPalette.canvasBg,
      color: this.currentPalette.barTextMuted,
      display: 'none',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '12px',
      padding: '24px',
      boxSizing: 'border-box',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      zIndex: '999997',
    });

    canvas.innerHTML = `
      <div data-wb-empty-title style="font-size: 15px; font-weight: 600; color: ${this.currentPalette.barText};">No tabs open</div>
      <div style="font-size: 12px; text-align: center; max-width: 340px; line-height: 1.5;">
        Use <strong>View &rarr; Cronometer Page</strong> or <strong>Edit &rarr; Preferences</strong> to open a tab in the main panel.
      </div>
      <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px;">
        <button id="cronometer-wb-empty-open-cronometer" type="button" style="background: #16a34a; color: #ffffff; border: none; border-radius: 6px; padding: 7px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Open Cronometer Page</button>
        <button id="cronometer-wb-empty-open-prefs" type="button" style="background: ${this.currentPalette.barBg}; color: ${this.currentPalette.barText}; border: 1px solid ${this.currentPalette.barBorder}; border-radius: 6px; padding: 7px 14px; font-size: 12px; font-weight: 600; cursor: pointer;">Open Preferences</button>
      </div>
    `;

    canvas
      .querySelector('#cronometer-wb-empty-open-cronometer')
      ?.addEventListener('click', () => this.callbacks?.onOpenCronometerPage());
    canvas
      .querySelector('#cronometer-wb-empty-open-prefs')
      ?.addEventListener('click', () => this.callbacks?.onOpenPreferences());

    document.body.appendChild(canvas);
    this.emptyCanvasEl = canvas;
  }

  private createStatusBar(): void {
    const bar = document.createElement('div');
    bar.id = 'cronometer-wb-statusbar';
    Object.assign(bar.style, {
      position: 'fixed',
      bottom: '0',
      left: '0',
      right: '0',
      height: `${STATUS_BAR_HEIGHT}px`,
      backgroundColor: this.currentPalette.barBg,
      borderTop: `1px solid ${this.currentPalette.barBorder}`,
      color: this.currentPalette.barTextMuted,
      display: 'none',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '10px',
      padding: '0 12px',
      boxSizing: 'border-box',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      fontSize: '11px',
      zIndex: '1000001',
    });

    document.body.appendChild(bar);
    this.statusBarEl = bar;
  }
}
