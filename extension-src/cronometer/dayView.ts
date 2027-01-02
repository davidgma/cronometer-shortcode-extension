// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP main-panel Day View rendered inside the Workbench viewport for
 * active calendar date tabs (`day:YYYY-MM-DD`), displaying a file-manager-style
 * 6-column foods table (Time, Food Name, Amount, Amount Unit, Calories, Calories Unit),
 * meal-group dividers, column sorting, quick filter, totals footer, and Day Summary metrics.
 * Docs:
 * - HTMLTableElement: https://developer.mozilla.org/en-US/docs/Web/API/HTMLTableElement
 * - Intl.NumberFormat: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
 */

import { CachedFoodNutrientProfile } from '../infrastructure/foodNutrientCache.ts';
import { escapeHtml } from '../shared/validation.ts';
import {
  CalendarDate,
  formatShortDisplayDate,
  fromLocalJsDate,
  isSameCalendarDate,
  toIsoDateKey,
} from './calendarPanel.ts';
import {
  applyArrowKeySelection,
  applyGroupHeadingClickSelection,
  applyRowClickSelection,
  computeMacrosFromServings,
  createEmptyRowSelection,
  DayRowSelectionState,
  DaySelectableItemRef,
  DaySelectMenuCommand,
  invertRowSelection,
  itemMatchesSelectionPattern,
  matchSelectedFoodRowsToServings,
  pruneRowSelection,
  selectAllRows,
  selectRowsByPattern,
} from './daySelection.ts';
import { DAY_BIOMETRIC_MODAL_ID } from './dayBiometricModal.ts';
import { DAY_EXERCISE_MODAL_ID } from './dayExerciseModal.ts';
import { DAY_NOTE_MODAL_ID } from './dayNoteModal.ts';
import {
  DropInsertPosition,
  shouldCaptureDayViewScroll,
} from './dayServingTransfer.ts';
import { DayDiarySnapshot, DayFoodItem } from './daySyncController.ts';
import { DAY_TIMESTAMP_MODAL_ID } from './dayTimestampModal.ts';
import { DAY_TRANSFER_FOOD_MODAL_ID } from './dayTransferFoodModal.ts';
import {
  compareDayFoodItems,
  computeDayViewSummary,
  computeTotalTableWidth,
  DaySortDir,
  DaySortKey,
  DayViewSummaryMetrics,
  DEFAULT_MACROS,
  filterDayFoodItems,
  formatCompactMetric,
  formatFullDisplayDate,
  getEntryKind,
  sortDayFoodItems,
} from './dayViewHelpers.ts';
import {
  buildDayViewNutrientsSectionHtml,
  computeNutrientMasonryColumnCount,
  DayViewNutrientsState,
} from './dayViewNutrients.ts';
import { buildDayViewCss } from './dayViewStyles.ts';
import {
  buildSafeFallbackIconElement,
  renderIconSpecHtml,
  resolveEntryIcon,
} from './iconEngine.ts';
import {
  capturePreviouslyFocusedElement,
  restoreFocusSafely,
} from './modalShared.ts';
import { computeDayNutrientSummary, DayServingRef } from './nutrientEngine.ts';
import {
  areDayViewColumnWidthsDefault,
  clampDayViewColumnWidth,
  createDefaultDayViewColumnWidths,
  DAY_VIEW_COLUMN_BOUNDS,
  DAY_VIEW_COLUMN_KEYS,
} from './preferencesSchema.ts';
import {
  DayViewColorPreferences,
  DayViewColumnKey,
  DayViewColumnWidths,
  DayViewIconPreferences,
  DayViewNutrientPreferences,
  MacroTargetsSnapshot,
  MappingsMap,
  NutrientGroupId,
  ThemeMode,
} from './types.ts';
import {
  MENU_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
  TAB_BAR_HEIGHT,
} from './workbenchShell.ts';

export {
  buildDayViewCss,
  computeDayViewSummary,
  computeTotalTableWidth,
  filterDayFoodItems,
  formatCompactMetric,
  formatFullDisplayDate,
  sortDayFoodItems,
};
export type { DaySortDir, DaySortKey, DayViewSummaryMetrics };

const DAY_VIEW_STYLE_ID = 'cronometer-sc-dayview-style';

export interface DayViewNutrientSelectionContext {
  servings: DayServingRef[];
  label: string;
}

export interface DayViewState {
  visible: boolean;
  leftOffset: number;
  rightOffset?: number;
  theme: ThemeMode;
  date: CalendarDate | null;
  snapshot: DayDiarySnapshot | null;
  knownGroups?: readonly string[];
  nutrientsState: DayViewNutrientsState | null;
  servings?: readonly DayServingRef[];
  profilesById?: ReadonlyMap<number, CachedFoodNutrientProfile>;
  nutrientPrefs?: DayViewNutrientPreferences;
  groupOrder?: readonly NutrientGroupId[];
  loading: boolean;
  colors: DayViewColorPreferences;
  columnWidths: DayViewColumnWidths;
  icons: DayViewIconPreferences;
  drinks: readonly string[];
  mappings: MappingsMap;
  endings: readonly string[];
  calorieTargetKcal?: number | null;
  calorieTargetIsOverride?: boolean;
  clipboardCount?: number;
  clipboardMode?: 'copy' | 'cut';
  clipboardSummary?: string;
  clipboardPreservesGroups?: boolean;
  cutRowIndices?: ReadonlySet<number>;
  isComplete?: boolean;
  resolveLucideSvg(name: string): string | null;
}

export interface DayViewCallbacks {
  onRefresh(date: CalendarDate): void;
  onOpenAddFood?(date: CalendarDate, preferredGroupName?: string): void;
  onOpenAddExercise?(date: CalendarDate, preferredGroupName?: string): void;
  onOpenAddBiometric?(date: CalendarDate, preferredGroupName?: string): void;
  onOpenAddNote?(date: CalendarDate, preferredGroupName?: string): void;
  onOpenCronometerPage(): void;
  onCloseTab(isoDate: string): void;
  onColumnWidthsChange(widths: DayViewColumnWidths): void;
  onOpenNutrientPreferences?(): void;
  onOpenNutrientBreakdown?(
    isoDate: string,
    groupId: NutrientGroupId,
    nutrientKey?: string,
    selectionContext?: DayViewNutrientSelectionContext
  ): void;
  onInspectFoodRow?(isoDate: string, rowIndex: number): void;
  onEditFoodRow?(isoDate: string, rowIndex: number): void;
  onEditExerciseRow?(isoDate: string, rowIndex: number): void;
  onEditBiometricRow?(isoDate: string, rowIndex: number): void;
  onEditNoteRow?(isoDate: string, rowIndex: number): void;
  onDeleteFoodRows?(isoDate: string, rowIndices: number[]): void;
  onCutFoodRows?(isoDate: string, rowIndices: number[], sourceGroupName?: string): void;
  onCopyFoodRows?(isoDate: string, rowIndices: number[], sourceGroupName?: string): void;
  onPasteFoodClipboard?(isoDate: string, targetGroupName?: string): void;
  onAddRoundedTimestamp?(isoDate: string, rowIndices: number[]): void;
  onCopyEntireDay?(isoDate: string): void;
  onClearEntireDay?(isoDate: string): void;
  onToggleDayComplete?(isoDate: string): void;
  onMoveFoodRowsToGroup?(isoDate: string, rowIndices: number[]): void;
  onCopyFoodRowsToDate?(
    isoDate: string,
    scope: 'selection' | 'group' | 'day',
    rowIndices?: number[],
    groupName?: string
  ): void;
  onReorderOrMoveFoodRows?(
    isoDate: string,
    draggedRowIndices: number[],
    targetGroupName: string,
    targetRowIndex: number | null,
    position: DropInsertPosition
  ): void;
  onDefineIcon?(entryName: string): void;
  onSelectionChange?(
    selectedCount: number,
    singleFoodSelected: boolean,
    selectedFoodCount?: number,
    singleNoteSelected?: boolean,
    selectedEditableCount?: number,
    singleExerciseSelected?: boolean,
    singleBiometricSelected?: boolean
  ): void;
}

export interface DayViewScrollPosition {
  bodyScrollTop: number;
  tableScrollLeft: number;
}

export interface DayViewPort {
  mount(callbacks: DayViewCallbacks): void;
  render(state: DayViewState): void;
  runSelectCommand?(cmd: DaySelectMenuCommand): void;
  getSingleSelectedEntryName?(): string | null;
  getSingleSelectedFoodRow?(): { isoDate: string; rowIndex: number; item: DayFoodItem } | null;
  getSingleSelectedExerciseRow?(): { isoDate: string; rowIndex: number; item: DayFoodItem } | null;
  getSingleSelectedBiometricRow?(): { isoDate: string; rowIndex: number; item: DayFoodItem } | null;
  getSingleSelectedNoteRow?(): { isoDate: string; rowIndex: number; item: DayFoodItem } | null;
  getSelectedFoodRowIndices?(): { isoDate: string; rowIndices: number[] } | null;
  getSelectedEditableRowIndices?(): { isoDate: string; rowIndices: number[] } | null;
  getPreferredAddFoodGroupName?(): string | null;
  clearTabState?(isoDate: string): void;
  clearAllTabStates?(): void;
  dispose(): void;
}

interface DayIndexedFoodItem extends DaySelectableItemRef {
  originalIndex: number;
}

interface ResolvedSelectionScope {
  active: boolean;
  selectedCount: number;
  selectedFoodCount: number;
  selectedExerciseCount: number;
  selectedBiometricCount: number;
  selectedNoteCount: number;
  selectedEditableCount: number;
  selectedItems: DayFoodItem[];
  matchedServings: DayServingRef[];
  selectionLabel: string | null;
  macros: MacroTargetsSnapshot;
  nutrientsState: DayViewNutrientsState | null;
}

/**
 * OOP main-panel Day View controller managing the fixed viewport container,
 * sort/filter UI state, and delegated header actions.
 */
export class CronometerDayView implements DayViewPort {
  private callbacks: DayViewCallbacks | null = null;
  private containerEl: HTMLDivElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private containerMouseDownHandler: ((ev: MouseEvent) => void) | null = null;
  private patternModalEl: HTMLDivElement | null = null;
  private contextMenuEl: HTMLDivElement | null = null;
  private contextMenuCleanup: (() => void) | null = null;

  private lastState: DayViewState | null = null;
  private activeIsoDate: string | null = null;
  private filterQuery = '';
  private sortKey: DaySortKey | null = null;
  private sortDir: DaySortDir = 'asc';
  private lastPatternQuery = '';
  private activeResizeCleanup: (() => void) | null = null;
  private readonly scrollPositions = new Map<string, DayViewScrollPosition>();
  private readonly selectionByIso = new Map<string, DayRowSelectionState>();
  private readonly selectedGroupByIso = new Map<string, string | null>();
  private lastNutrientColumnCount = 3;
  private lastReportedSelectionCount = -1;
  private lastReportedSingleFoodSelected = false;
  private lastReportedSelectedFoodCount = -1;
  private lastReportedSingleExerciseSelected = false;
  private lastReportedSingleBiometricSelected = false;
  private lastReportedSingleNoteSelected = false;
  private lastReportedSelectedEditableCount = -1;
  private scrollRestoring = false;
  private restoreScrollRafId: number | null = null;
  private mountedShellIso: string | null = null;
  private lastBannersHtml = '';
  private lastSelectionToolbarHtml = '';
  private lastTableHtml = '';
  private lastTableStructureKey: {
    snapshot: DayDiarySnapshot | null;
    foodCount: number;
    loading: boolean;
    theme: ThemeMode;
    isComplete: boolean;
    filterQuery: string;
    sortKey: DaySortKey | null;
    sortDir: DaySortDir;
    widthsKey: string;
    knownGroupsKey: string;
    iconsRef: DayViewIconPreferences;
    iconProbeCount: number;
    drinksRef: readonly string[];
    mappingsRef: MappingsMap;
    endingsRef: readonly string[];
  } | null = null;
  private lastSummaryHtml = '';
  private lastNutrientsHtml = '';
  private draggedRowIndices: number[] | null = null;
  private patternReturnFocusEl: HTMLElement | null = null;

  private static readonly ICON_CLOCK_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>';
  private static readonly ICON_CLEAR_SEL_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  private static readonly ICON_COPY_DAY_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  private static readonly ICON_TRASH_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
  private static readonly ICON_RESET_COLS_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>';
  private static readonly ICON_PLUS_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
  private static readonly ICON_SHIELD_CHECK_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>';
  private static readonly ICON_SHIELD_OFF_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71"/><path d="M9.309 3.652A12.3 12.3 0 0 0 11.24 2.28a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1v7a10 10 0 0 1-.08 1.264"/></svg>';
  private static readonly ICON_REFRESH_CW_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>';
  private static readonly ICON_CLOSE_X_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

  public mount(callbacks: DayViewCallbacks): void {
    this.callbacks = callbacks;
    this.ensureStyles();

    if (this.containerEl) return;
    const container = document.createElement('div');
    container.id = 'cronometer-wb-day-view';
    container.tabIndex = -1;
    Object.assign(container.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT + TAB_BAR_HEIGHT}px`,
      left: '0px',
      right: '0px',
      bottom: `${STATUS_BAR_HEIGHT}px`,
      display: 'none',
      flexDirection: 'column',
      boxSizing: 'border-box',
      zIndex: '999998',
      overflow: 'hidden',
      outline: 'none',
    });
    container.tabIndex = -1;

    document.body.appendChild(container);
    this.containerEl = container;

    this.containerMouseDownHandler = (ev: MouseEvent): void => {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      if (target && target.closest('input, textarea, select, button, a, [contenteditable="true"]')) {
        return;
      }
      if (!container.contains(document.activeElement)) {
        container.focus({ preventScroll: true });
      }
    };
    container.addEventListener('mousedown', this.containerMouseDownHandler);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.handleContainerResize();
      });
      this.resizeObserver.observe(container);
    }

    this.keydownHandler = (ev: KeyboardEvent): void => {
      this.handleWindowKeyDown(ev);
    };
    // Capture phase ensures Day View handles Arrow/Shift+Arrow/Home/End before Cronometer's GWT diary table
    window.addEventListener('keydown', this.keydownHandler, true);
  }

  public render(state: DayViewState): void {
    // Capture scroll of the previously visible day tab before hiding or re-rendering
    this.captureCurrentScroll();
    this.lastState = state;
    if (!this.containerEl) return;

    this.ensureStyles();
    this.containerEl.dataset.theme = state.theme;
    const themeColors = state.colors[state.theme];
    this.containerEl.style.setProperty('--dv-group-bg', themeColors.groupHeaderBg);
    this.containerEl.style.setProperty('--dv-note-bg', themeColors.noteRowBg);
    this.containerEl.style.setProperty('--dv-exercise-bg', themeColors.exerciseRowBg);

    this.containerEl.style.left = `${state.leftOffset}px`;
    this.containerEl.style.right = `${state.rightOffset ?? 0}px`;
    this.containerEl.style.display = state.visible && state.date ? 'flex' : 'none';

    if (!state.visible || !state.date) {
      this.clearActiveResize();
      this.closePatternModal();
      this.closeContextMenu();
      this.notifySelectionChange(0, false, 0, false, 0);
      return;
    }

    const nextIso = toIsoDateKey(state.date);
    if (this.activeIsoDate !== nextIso) {
      this.activeIsoDate = nextIso;
      this.filterQuery = '';
      this.sortKey = null;
      this.sortDir = 'asc';
      this.closePatternModal();
      this.closeContextMenu();
    }

    if (this.patternModalEl) {
      this.patternModalEl.dataset.theme = state.theme;
    }
    if (this.contextMenuEl) {
      this.contextMenuEl.dataset.theme = state.theme;
    }

    this.renderDom(state);
  }

  public getSingleSelectedEntryName(): string | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size !== 1) return null;
    const [onlyId] = Array.from(selection.selectedIds);
    const idx = Number.parseInt(onlyId, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) return null;
    return state.snapshot.foods[idx].name || null;
  }

  public getSingleSelectedFoodRow(): { isoDate: string; rowIndex: number; item: DayFoodItem } | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size !== 1) return null;
    const [onlyId] = Array.from(selection.selectedIds);
    const idx = Number.parseInt(onlyId, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) return null;
    const item = state.snapshot.foods[idx];
    if (getEntryKind(item) !== 'food') return null;
    return { isoDate: this.activeIsoDate, rowIndex: idx, item };
  }

  public getSingleSelectedNoteRow(): { isoDate: string; rowIndex: number; item: DayFoodItem } | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size !== 1) return null;
    const [onlyId] = Array.from(selection.selectedIds);
    const idx = Number.parseInt(onlyId, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) return null;
    const item = state.snapshot.foods[idx];
    if (getEntryKind(item) !== 'note') return null;
    return { isoDate: this.activeIsoDate, rowIndex: idx, item };
  }

  public getSingleSelectedExerciseRow(): {
    isoDate: string;
    rowIndex: number;
    item: DayFoodItem;
  } | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size !== 1) return null;
    const onlyId = Array.from(selection.selectedIds)[0];
    const idx = Number.parseInt(onlyId, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) return null;
    const item = state.snapshot.foods[idx];
    if (getEntryKind(item) !== 'exercise') return null;
    return { isoDate: this.activeIsoDate, rowIndex: idx, item };
  }

  public getSingleSelectedBiometricRow(): {
    isoDate: string;
    rowIndex: number;
    item: DayFoodItem;
  } | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size !== 1) return null;
    const onlyId = Array.from(selection.selectedIds)[0];
    const idx = Number.parseInt(onlyId, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) return null;
    const item = state.snapshot.foods[idx];
    if (getEntryKind(item) !== 'biometric') return null;
    return { isoDate: this.activeIsoDate, rowIndex: idx, item };
  }

  public getSelectedFoodRowIndices(): { isoDate: string; rowIndices: number[] } | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size === 0) return null;
    const indices: number[] = [];
    for (const id of selection.selectedIds) {
      const idx = Number.parseInt(id, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) continue;
      if (getEntryKind(state.snapshot.foods[idx]) === 'food') {
        indices.push(idx);
      }
    }
    if (indices.length === 0) return null;
    indices.sort((a, b) => a - b);
    return { isoDate: this.activeIsoDate, rowIndices: indices };
  }

  public getSelectedEditableRowIndices(): { isoDate: string; rowIndices: number[] } | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size === 0) return null;
    const indices: number[] = [];
    for (const id of selection.selectedIds) {
      const idx = Number.parseInt(id, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) continue;
      const kind = getEntryKind(state.snapshot.foods[idx]);
      if (kind === 'food' || kind === 'exercise' || kind === 'biometric' || kind === 'note') {
        indices.push(idx);
      }
    }
    if (indices.length === 0) return null;
    indices.sort((a, b) => a - b);
    return { isoDate: this.activeIsoDate, rowIndices: indices };
  }

  private getSelectedAnyRowIndices(): { isoDate: string; rowIndices: number[] } | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;
    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size === 0) return null;
    const indices: number[] = [];
    for (const id of selection.selectedIds) {
      const idx = Number.parseInt(id, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) continue;
      indices.push(idx);
    }
    if (indices.length === 0) return null;
    indices.sort((a, b) => a - b);
    return { isoDate: this.activeIsoDate, rowIndices: indices };
  }

  public getPreferredAddFoodGroupName(): string | null {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return null;

    const explicitEmptyGroup = this.selectedGroupByIso.get(this.activeIsoDate);
    if (explicitEmptyGroup && explicitEmptyGroup.trim()) {
      return explicitEmptyGroup.trim();
    }

    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    if (selection.selectedIds.size === 0) return null;

    const groupNames = new Set<string>();
    let firstLabel: string | null = null;
    for (const id of selection.selectedIds) {
      const idx = Number.parseInt(id, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= state.snapshot.foods.length) continue;
      const meal = state.snapshot.foods[idx].meal.trim() || 'Uncategorized';
      groupNames.add(meal.toLowerCase());
      if (firstLabel === null) firstLabel = meal;
    }
    if (groupNames.size === 1 && firstLabel) {
      return firstLabel;
    }
    if (selection.cursorId && selection.selectedIds.has(selection.cursorId)) {
      const cursorIdx = Number.parseInt(selection.cursorId, 10);
      if (
        Number.isInteger(cursorIdx) &&
        cursorIdx >= 0 &&
        cursorIdx < state.snapshot.foods.length
      ) {
        return state.snapshot.foods[cursorIdx].meal.trim() || 'Uncategorized';
      }
    }
    return null;
  }

  public runSelectCommand(cmd: DaySelectMenuCommand): void {
    const state = this.lastState;
    if (!state?.visible || !state.date || !state.snapshot || !this.activeIsoDate) return;
    const isoDate = this.activeIsoDate;
    const visibleItems = this.getVisibleIndexedItems(state.snapshot);
    const visibleIds = visibleItems.map((entry) => entry.id);
    const current = this.getSelectionState(isoDate, state.snapshot);

    if (cmd === 'all') {
      this.selectedGroupByIso.delete(isoDate);
      this.selectionByIso.set(isoDate, selectAllRows(visibleIds));
      this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
    } else if (cmd === 'none') {
      this.selectedGroupByIso.delete(isoDate);
      this.selectionByIso.set(isoDate, createEmptyRowSelection());
      this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
    } else if (cmd === 'invert') {
      this.selectedGroupByIso.delete(isoDate);
      this.selectionByIso.set(isoDate, invertRowSelection(current, visibleIds));
      this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
    } else if (cmd === 'byPattern') {
      this.openPatternModal();
    }
  }

  private resetCachedSectionHtml(): void {
    this.lastBannersHtml = '';
    this.lastSelectionToolbarHtml = '';
    this.lastTableHtml = '';
    this.lastTableStructureKey = null;
    this.lastSummaryHtml = '';
    this.lastNutrientsHtml = '';
  }

  private computeResolvedIconProbeCount(state: DayViewState): number {
    let count = 0;
    const defaults = state.icons.defaults;
    for (const spec of [defaults.food, defaults.exercise, defaults.biometric, defaults.note]) {
      if (spec.kind === 'lucide' && state.resolveLucideSvg(spec.value) !== null) {
        count += 1;
      }
    }
    for (const rule of state.icons.rules) {
      if (rule.icon.kind === 'lucide' && state.resolveLucideSvg(rule.icon.value) !== null) {
        count += 1;
      }
    }
    return count;
  }

  private captureTableStructureKey(state: DayViewState) {
    return {
      snapshot: state.snapshot,
      foodCount: state.snapshot?.foods.length ?? -1,
      loading: state.loading,
      theme: state.theme,
      isComplete: Boolean(state.isComplete),
      filterQuery: this.filterQuery,
      sortKey: this.sortKey,
      sortDir: this.sortDir,
      widthsKey: DAY_VIEW_COLUMN_KEYS.map((k) => state.columnWidths[k]).join(','),
      knownGroupsKey: (state.knownGroups ?? []).join('\u001f'),
      iconsRef: state.icons,
      iconProbeCount: this.computeResolvedIconProbeCount(state),
      drinksRef: state.drinks,
      mappingsRef: state.mappings,
      endingsRef: state.endings,
    };
  }

  private isTableStructureUnchanged(state: DayViewState): boolean {
    const prev = this.lastTableStructureKey;
    if (!prev) return false;
    const next = this.captureTableStructureKey(state);
    return (
      prev.snapshot === next.snapshot &&
      prev.foodCount === next.foodCount &&
      prev.loading === next.loading &&
      prev.theme === next.theme &&
      prev.isComplete === next.isComplete &&
      prev.filterQuery === next.filterQuery &&
      prev.sortKey === next.sortKey &&
      prev.sortDir === next.sortDir &&
      prev.widthsKey === next.widthsKey &&
      prev.knownGroupsKey === next.knownGroupsKey &&
      prev.iconsRef === next.iconsRef &&
      prev.iconProbeCount === next.iconProbeCount &&
      prev.drinksRef === next.drinksRef &&
      prev.mappingsRef === next.mappingsRef &&
      prev.endingsRef === next.endingsRef
    );
  }

  public clearTabState(isoDate: string): void {
    this.scrollPositions.delete(isoDate);
    this.selectionByIso.delete(isoDate);
    this.selectedGroupByIso.delete(isoDate);
    if (this.mountedShellIso === isoDate) {
      this.mountedShellIso = null;
      this.resetCachedSectionHtml();
    }
    if (this.activeIsoDate === isoDate) {
      this.activeIsoDate = null;
      this.closePatternModal();
      this.closeContextMenu();
      this.notifySelectionChange(0, false, 0, false, 0);
    }
  }

  public clearAllTabStates(): void {
    this.scrollPositions.clear();
    this.selectionByIso.clear();
    this.selectedGroupByIso.clear();
    this.activeIsoDate = null;
    this.mountedShellIso = null;
    this.resetCachedSectionHtml();
    this.closePatternModal();
    this.closeContextMenu();
    this.notifySelectionChange(0, false, 0, false, 0);
  }

  public dispose(): void {
    this.cancelPendingScrollRestore();
    this.clearActiveResize();
    this.closePatternModal();
    this.closeContextMenu();
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    if (this.containerMouseDownHandler && this.containerEl) {
      this.containerEl.removeEventListener('mousedown', this.containerMouseDownHandler);
      this.containerMouseDownHandler = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.scrollPositions.clear();
    this.selectionByIso.clear();
    this.selectedGroupByIso.clear();
    this.containerEl?.remove();
    this.styleEl?.remove();
    this.containerEl = null;
    this.styleEl = null;
    this.callbacks = null;
    this.lastState = null;
    this.activeIsoDate = null;
    this.mountedShellIso = null;
    this.resetCachedSectionHtml();
    this.lastReportedSelectionCount = -1;
    this.lastReportedSingleFoodSelected = false;
    this.lastReportedSelectedFoodCount = -1;
    this.lastReportedSingleExerciseSelected = false;
    this.lastReportedSingleBiometricSelected = false;
    this.lastReportedSingleNoteSelected = false;
    this.lastReportedSelectedEditableCount = -1;
  }

  private notifySelectionChange(
    count: number,
    singleFoodSelected: boolean,
    selectedFoodCount = 0,
    singleNoteSelected = false,
    selectedEditableCount = selectedFoodCount,
    singleExerciseSelected = false,
    singleBiometricSelected = false
  ): void {
    if (
      this.lastReportedSelectionCount === count &&
      this.lastReportedSingleFoodSelected === singleFoodSelected &&
      this.lastReportedSelectedFoodCount === selectedFoodCount &&
      this.lastReportedSingleNoteSelected === singleNoteSelected &&
      this.lastReportedSelectedEditableCount === selectedEditableCount &&
      this.lastReportedSingleExerciseSelected === singleExerciseSelected &&
      this.lastReportedSingleBiometricSelected === singleBiometricSelected
    ) {
      return;
    }
    this.lastReportedSelectionCount = count;
    this.lastReportedSingleFoodSelected = singleFoodSelected;
    this.lastReportedSelectedFoodCount = selectedFoodCount;
    this.lastReportedSingleNoteSelected = singleNoteSelected;
    this.lastReportedSelectedEditableCount = selectedEditableCount;
    this.lastReportedSingleExerciseSelected = singleExerciseSelected;
    this.lastReportedSingleBiometricSelected = singleBiometricSelected;
    this.callbacks?.onSelectionChange?.(
      count,
      singleFoodSelected,
      selectedFoodCount,
      singleNoteSelected,
      selectedEditableCount,
      singleExerciseSelected,
      singleBiometricSelected
    );
  }

  private clearActiveResize(): void {
    if (this.activeResizeCleanup) {
      this.activeResizeCleanup();
      this.activeResizeCleanup = null;
    }
  }

  private ensureStyles(): void {
    if (this.styleEl && document.head.contains(this.styleEl)) return;
    const existing = document.getElementById(DAY_VIEW_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = DAY_VIEW_STYLE_ID;
    style.textContent = buildDayViewCss();
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private getSelectionState(
    isoDate: string,
    snapshot: DayDiarySnapshot | null
  ): DayRowSelectionState {
    const existing = this.selectionByIso.get(isoDate) ?? createEmptyRowSelection();
    if (!snapshot) return createEmptyRowSelection();
    const validIds = new Set<string>(snapshot.foods.map((_, idx) => String(idx)));
    const pruned = pruneRowSelection(existing, validIds);
    this.selectionByIso.set(isoDate, pruned);
    return pruned;
  }

  private getVisibleIndexedItems(snapshot: DayDiarySnapshot): DayIndexedFoodItem[] {
    const needle = String(this.filterQuery || '').trim().toLowerCase();
    const indexed: DayIndexedFoodItem[] = [];
    for (let idx = 0; idx < snapshot.foods.length; idx += 1) {
      const item = snapshot.foods[idx];
      if (
        needle &&
        !item.name.toLowerCase().includes(needle) &&
        !item.meal.toLowerCase().includes(needle) &&
        !item.weightType.toLowerCase().includes(needle) &&
        !item.time.toLowerCase().includes(needle) &&
        !getEntryKind(item).includes(needle)
      ) {
        continue;
      }
      indexed.push({ id: String(idx), originalIndex: idx, item });
    }

    if (!this.sortKey) return indexed;
    const sortKey = this.sortKey;
    const sortDir = this.sortDir;
    return [...indexed].sort((aWrap, bWrap) =>
      compareDayFoodItems(aWrap.item, bWrap.item, sortKey, sortDir)
    );
  }

  private resolveSelectionScope(state: DayViewState): ResolvedSelectionScope {
    const snapshot = state.snapshot;
    const isoDate = state.date ? toIsoDateKey(state.date) : this.activeIsoDate;
    if (!snapshot || !isoDate) {
      return {
        active: false,
        selectedCount: 0,
        selectedFoodCount: 0,
        selectedExerciseCount: 0,
        selectedBiometricCount: 0,
        selectedNoteCount: 0,
        selectedEditableCount: 0,
        selectedItems: [],
        matchedServings: [],
        selectionLabel: null,
        macros: snapshot?.macros ?? DEFAULT_MACROS,
        nutrientsState: state.nutrientsState,
      };
    }

    const selection = this.getSelectionState(isoDate, snapshot);
    if (selection.selectedIds.size === 0) {
      return {
        active: false,
        selectedCount: 0,
        selectedFoodCount: 0,
        selectedExerciseCount: 0,
        selectedBiometricCount: 0,
        selectedNoteCount: 0,
        selectedEditableCount: 0,
        selectedItems: [],
        matchedServings: [],
        selectionLabel: null,
        macros: snapshot.macros ?? DEFAULT_MACROS,
        nutrientsState: state.nutrientsState,
      };
    }

    const selectedIndices = new Set<number>();
    const selectedItems: DayFoodItem[] = [];
    let selectedFoodCount = 0;
    let selectedExerciseCount = 0;
    let selectedBiometricCount = 0;
    let selectedNoteCount = 0;
    for (let idx = 0; idx < snapshot.foods.length; idx += 1) {
      if (selection.selectedIds.has(String(idx))) {
        selectedIndices.add(idx);
        const item = snapshot.foods[idx];
        selectedItems.push(item);
        const kind = getEntryKind(item);
        if (kind === 'food') {
          selectedFoodCount += 1;
        } else if (kind === 'exercise') {
          selectedExerciseCount += 1;
        } else if (kind === 'biometric') {
          selectedBiometricCount += 1;
        } else if (kind === 'note') {
          selectedNoteCount += 1;
        }
      }
    }

    const allFoods = selectedFoodCount === selectedItems.length;
    const allExercises = selectedExerciseCount === selectedItems.length;
    const allBiometrics = selectedBiometricCount === selectedItems.length;
    const allNotes = selectedNoteCount === selectedItems.length;
    const unitNoun = allFoods
      ? selectedItems.length === 1
        ? 'food'
        : 'foods'
      : allExercises
        ? selectedItems.length === 1
          ? 'exercise'
          : 'exercises'
        : allBiometrics
          ? selectedItems.length === 1
            ? 'biometric'
            : 'biometrics'
          : allNotes
            ? selectedItems.length === 1
              ? 'note'
              : 'notes'
            : selectedItems.length === 1
              ? 'item'
              : 'items';
    const selectionLabel = `Selection · ${selectedItems.length} ${unitNoun}`;

    const servings = state.servings ?? [];
    const profilesById = state.profilesById ?? new Map<number, CachedFoodNutrientProfile>();
    const matchedServings = matchSelectedFoodRowsToServings(
      snapshot.foods,
      selectedIndices,
      servings,
      profilesById
    );

    const macros =
      selectedFoodCount === 0
        ? DEFAULT_MACROS
        : matchedServings.length > 0 && profilesById.size > 0
          ? (computeMacrosFromServings(matchedServings, profilesById) ?? DEFAULT_MACROS)
          : DEFAULT_MACROS;

    let nutrientsState = state.nutrientsState;
    if (state.nutrientPrefs && (state.nutrientsState?.computation || servings.length > 0 || selectedFoodCount === 0)) {
      const scopedComputation = computeDayNutrientSummary(
        matchedServings,
        profilesById,
        state.nutrientPrefs,
        state.groupOrder
      );
      nutrientsState = {
        loading: Boolean(state.nutrientsState?.loading),
        fetchingCount: state.nutrientsState?.fetchingCount,
        computation: scopedComputation,
        error: state.nutrientsState?.error,
        servingsUnavailable:
          selectedFoodCount > 0 ? state.nutrientsState?.servingsUnavailable : false,
      };
    }

    return {
      active: true,
      selectedCount: selectedItems.length,
      selectedFoodCount,
      selectedExerciseCount,
      selectedBiometricCount,
      selectedNoteCount,
      selectedEditableCount:
        selectedFoodCount + selectedExerciseCount + selectedBiometricCount + selectedNoteCount,
      selectedItems,
      matchedServings,
      selectionLabel,
      macros,
      nutrientsState,
    };
  }

  private buildSelectionToolbarHtml(state: DayViewState): string {
    const snapshot = state.snapshot;
    if (!snapshot || !this.activeIsoDate) return '';
    const selection = this.getSelectionState(this.activeIsoDate, snapshot);
    const count = selection.selectedIds.size;
    if (count === 0) return '';
    const isComplete = Boolean(state.isComplete);
    const timestampTitle = isComplete
      ? 'Day is marked complete — mark incomplete to edit'
      : 'Add timestamp for selected items…';
    return `
      <span class="sc-dv-selection-bar">
        <span class="sc-dv-selection-badge" title="${count} of ${snapshot.foods.length} selected">${count}/${snapshot.foods.length}</span>
        <button
          type="button"
          class="sc-dv-btn sc-dv-btn-icon"
          data-dv-action="add-timestamp"
          title="${timestampTitle}"
          aria-label="${timestampTitle}"
          ${isComplete ? 'disabled' : ''}
        >${CronometerDayView.ICON_CLOCK_SVG}</button>
        <button
          type="button"
          class="sc-dv-btn sc-dv-btn-icon"
          data-dv-action="clear-selection"
          title="Clear row selection (Esc)"
          aria-label="Clear row selection"
        >${CronometerDayView.ICON_CLEAR_SEL_SVG}</button>
      </span>
    `;
  }

  private renderDom(state: DayViewState): void {
    if (!this.containerEl || !state.date) return;

    const date = state.date;
    const isoDate = toIsoDateKey(date);
    const snapshot = state.snapshot;
    const isToday = isSameCalendarDate(date, fromLocalJsDate());
    const scope = this.resolveSelectionScope(state);

    const totalEntryCount = snapshot?.foods.length ?? 0;

    const subtitleText = state.loading
      ? snapshot
        ? `Syncing ${formatShortDisplayDate(date)} with Cronometer… (showing cached ${totalEntryCount} ${totalEntryCount === 1 ? 'entry' : 'entries'})`
        : `Syncing ${formatShortDisplayDate(date)} with Cronometer…`
      : snapshot
        ? this.formatSnapshotSummary(state, snapshot)
        : `Ready to load ${formatShortDisplayDate(date)}.`;

    const loadingBannerHtml = state.loading
      ? `<div class="sc-dv-banner sc-dv-banner-info"><span>Syncing underlying Cronometer Diary to ${escapeHtml(formatShortDisplayDate(date))}…</span></div>`
      : '';

    const warningBannerHtml = snapshot?.syncWarning
      ? `<div class="sc-dv-banner sc-dv-banner-warn"><span>${escapeHtml(snapshot.syncWarning)}</span><button type="button" class="sc-dv-btn" data-dv-action="open-cronometer">Open Cronometer Page</button></div>`
      : '';

    const bannersHtml = `${loadingBannerHtml}${warningBannerHtml}`;
    const isDefaultWidths = areDayViewColumnWidthsDefault(state.columnWidths);
    const nutrientGroupsCount = scope.nutrientsState?.computation?.groups.length ?? 0;
    const nutrientColumnCount = computeNutrientMasonryColumnCount(
      this.getAvailableNutrientsWidth(state),
      nutrientGroupsCount
    );
    this.lastNutrientColumnCount = nutrientColumnCount;

    const isComplete = Boolean(state.isComplete);
    const existingBody =
      this.mountedShellIso === isoDate
        ? this.containerEl.querySelector<HTMLElement>('[data-dv-body]')
        : null;

    if (existingBody) {
      // Patch sections in place while keeping [data-dv-body] mounted so browser scrollTop stays rock-solid
      this.clearActiveResize();
      const subtitleEl = this.containerEl.querySelector<HTMLElement>('[data-dv-subtitle]');
      if (subtitleEl) subtitleEl.textContent = subtitleText;

      const completeBadgeSlot = this.containerEl.querySelector<HTMLElement>('[data-dv-complete-badge]');
      if (completeBadgeSlot) {
        completeBadgeSlot.innerHTML = isComplete
          ? '<span class="sc-dv-complete-badge" title="This day is marked complete — editing is locked">✓ Complete</span>'
          : '';
      }

      const toggleCompleteBtn = this.containerEl.querySelector<HTMLButtonElement>(
        '[data-dv-action="toggle-complete"]'
      );
      if (toggleCompleteBtn) {
        const nextLabel = isComplete ? 'Mark Incomplete' : 'Mark Complete';
        toggleCompleteBtn.innerHTML = isComplete
          ? CronometerDayView.ICON_SHIELD_OFF_SVG
          : CronometerDayView.ICON_SHIELD_CHECK_SVG;
        toggleCompleteBtn.classList.toggle('is-complete', isComplete);
        toggleCompleteBtn.classList.toggle('sc-dv-hdr-red', isComplete);
        toggleCompleteBtn.classList.toggle('sc-dv-hdr-green', !isComplete);
        toggleCompleteBtn.title = nextLabel;
        toggleCompleteBtn.setAttribute('aria-label', nextLabel);
      }

      for (const addAction of ['add-food', 'add-exercise', 'add-biometric', 'add-note']) {
        const addBtn = this.containerEl.querySelector<HTMLButtonElement>(
          `[data-dv-action="${addAction}"]`
        );
        if (addBtn) {
          addBtn.disabled = isComplete;
        }
      }

      const refreshBtn = this.containerEl.querySelector<HTMLButtonElement>(
        '[data-dv-action="refresh"]'
      );
      if (refreshBtn) refreshBtn.disabled = state.loading;

      const resetWidthsBtn = this.containerEl.querySelector<HTMLButtonElement>(
        '[data-dv-action="reset-widths"]'
      );
      if (resetWidthsBtn) resetWidthsBtn.disabled = isDefaultWidths;

      const copyDayBtn = this.containerEl.querySelector<HTMLButtonElement>(
        '[data-dv-action="copy-day"]'
      );
      if (copyDayBtn) copyDayBtn.disabled = totalEntryCount === 0;

      const clearDayBtn = this.containerEl.querySelector<HTMLButtonElement>(
        '[data-dv-action="clear-day"]'
      );
      if (clearDayBtn) {
        clearDayBtn.disabled = totalEntryCount === 0 || isComplete;
        clearDayBtn.title = isComplete
          ? 'Day is marked complete — mark incomplete to clear'
          : `Clear all items on ${formatShortDisplayDate(date)} (asks for confirmation)`;
      }

      const bannersEl = this.containerEl.querySelector<HTMLElement>('[data-dv-banners]');
      if (bannersEl && bannersHtml !== this.lastBannersHtml) {
        bannersEl.innerHTML = bannersHtml;
        this.lastBannersHtml = bannersHtml;
        const openCronoBtn = bannersEl.querySelector<HTMLButtonElement>(
          '[data-dv-action="open-cronometer"]'
        );
        openCronoBtn?.addEventListener('click', () => {
          this.callbacks?.onOpenCronometerPage();
        });
      }

      const countHint = this.containerEl.querySelector<HTMLElement>('[data-dv-count-hint]');
      if (countHint) {
        const nextCountHint = this.formatCountHint(snapshot);
        if (countHint.textContent !== nextCountHint) {
          countHint.textContent = nextCountHint;
        }
      }

      const nextSelectionToolbarHtml = this.buildSelectionToolbarHtml(state);
      const selectionToolbar = this.containerEl.querySelector<HTMLElement>(
        '[data-dv-selection-toolbar]'
      );
      if (selectionToolbar && nextSelectionToolbarHtml !== this.lastSelectionToolbarHtml) {
        selectionToolbar.innerHTML = nextSelectionToolbarHtml;
        this.lastSelectionToolbarHtml = nextSelectionToolbarHtml;
        this.bindSelectionToolbarEvents();
      }

      const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');
      if (tableWrap) {
        const canSyncInPlace =
          this.isTableStructureUnchanged(state) &&
          this.syncTableSelectionInPlace(state, scope);
        if (!canSyncInPlace) {
          const nextTableHtml = this.buildFoodsTableHtml(state, scope);
          if (nextTableHtml !== this.lastTableHtml) {
            const prevLeft = tableWrap.scrollLeft;
            tableWrap.innerHTML = nextTableHtml;
            this.lastTableHtml = nextTableHtml;
            this.bindTableEvents();
            const savedLeft = this.scrollPositions.get(isoDate)?.tableScrollLeft ?? prevLeft;
            tableWrap.scrollLeft = savedLeft;
          }
          this.lastTableStructureKey = this.captureTableStructureKey(state);
        }
      }

      const nextSummaryHtml = this.buildSummarySectionHtml(state, scope);
      const summaryWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-summary-wrap]');
      if (summaryWrap && nextSummaryHtml !== this.lastSummaryHtml) {
        summaryWrap.innerHTML = nextSummaryHtml;
        this.lastSummaryHtml = nextSummaryHtml;
      }

      const nextNutrientsHtml = buildDayViewNutrientsSectionHtml(
        scope.nutrientsState,
        Boolean(snapshot && snapshot.foodCount > 0),
        nutrientColumnCount,
        scope.selectionLabel
      );
      const nutrientsWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-nutrients-wrap]');
      if (nutrientsWrap && nextNutrientsHtml !== this.lastNutrientsHtml) {
        nutrientsWrap.innerHTML = nextNutrientsHtml;
        this.lastNutrientsHtml = nextNutrientsHtml;
        this.bindNutrientEvents(isoDate);
      }

      const saved = this.scrollPositions.get(isoDate);
      if (saved && saved.bodyScrollTop > 0 && Math.abs(existingBody.scrollTop - saved.bodyScrollTop) > 2) {
        this.restoreScroll(isoDate);
      }
      this.notifySelectionChange(
        scope.selectedCount,
        scope.selectedCount === 1 && scope.selectedFoodCount === 1,
        scope.selectedFoodCount,
        scope.selectedCount === 1 && scope.selectedNoteCount === 1,
        scope.selectedEditableCount,
        scope.selectedCount === 1 && scope.selectedExerciseCount === 1,
        scope.selectedCount === 1 && scope.selectedBiometricCount === 1
      );
      return;
    }

    this.clearActiveResize();
    this.mountedShellIso = isoDate;
    const initialSelectionToolbarHtml = this.buildSelectionToolbarHtml(state);
    const initialTableHtml = this.buildFoodsTableHtml(state, scope);
    const initialSummaryHtml = this.buildSummarySectionHtml(state, scope);
    const initialNutrientsHtml = buildDayViewNutrientsSectionHtml(
      scope.nutrientsState,
      Boolean(snapshot && snapshot.foodCount > 0),
      nutrientColumnCount,
      scope.selectionLabel
    );
    this.lastBannersHtml = bannersHtml;
    this.lastSelectionToolbarHtml = initialSelectionToolbarHtml;
    this.lastTableHtml = initialTableHtml;
    this.lastTableStructureKey = this.captureTableStructureKey(state);
    this.lastSummaryHtml = initialSummaryHtml;
    this.lastNutrientsHtml = initialNutrientsHtml;

    const copyDayTitle = `Copy all items on ${escapeHtml(formatShortDisplayDate(date))} to clipboard`;
    const clearDayTitle = isComplete
      ? 'Day is marked complete — mark incomplete to clear'
      : `Clear all items on ${escapeHtml(formatShortDisplayDate(date))} (asks for confirmation)`;
    const resetWidthsTitle = 'Reset all column widths to defaults';

    this.containerEl.innerHTML = `
      <header class="sc-dv-header">
        <div>
          <div class="sc-dv-title-row">
            <h2 class="sc-dv-title">${escapeHtml(formatFullDisplayDate(date))}</h2>
            ${isToday ? '<span class="sc-dv-today-badge">Today</span>' : ''}
            <span data-dv-complete-badge style="display: contents;">${isComplete ? '<span class="sc-dv-complete-badge" title="This day is marked complete — editing is locked">✓ Complete</span>' : ''}</span>
          </div>
          <div class="sc-dv-subtitle" data-dv-subtitle>${escapeHtml(subtitleText)}</div>
        </div>
        <div class="sc-dv-actions">
          <button type="button" class="sc-dv-btn sc-dv-btn-add-entry" data-dv-action="add-food" title="${isComplete ? 'Day is marked complete — mark incomplete to edit' : `Add Food to ${escapeHtml(formatShortDisplayDate(date))} (A)`}" ${isComplete ? 'disabled' : ''}><span class="sc-dv-plus-icon">${CronometerDayView.ICON_PLUS_SVG}</span><span>Food</span></button>
          <button type="button" class="sc-dv-btn sc-dv-btn-add-entry" data-dv-action="add-exercise" title="${isComplete ? 'Day is marked complete — mark incomplete to edit' : `Add Exercise to ${escapeHtml(formatShortDisplayDate(date))} (E)`}" ${isComplete ? 'disabled' : ''}><span class="sc-dv-plus-icon">${CronometerDayView.ICON_PLUS_SVG}</span><span>Exercise</span></button>
          <button type="button" class="sc-dv-btn sc-dv-btn-add-entry" data-dv-action="add-biometric" title="${isComplete ? 'Day is marked complete — mark incomplete to edit' : `Add Biometric to ${escapeHtml(formatShortDisplayDate(date))} (B)`}" ${isComplete ? 'disabled' : ''}><span class="sc-dv-plus-icon">${CronometerDayView.ICON_PLUS_SVG}</span><span>Biometric</span></button>
          <button type="button" class="sc-dv-btn sc-dv-btn-add-entry" data-dv-action="add-note" title="${isComplete ? 'Day is marked complete — mark incomplete to edit' : `Add Note to ${escapeHtml(formatShortDisplayDate(date))} (N)`}" ${isComplete ? 'disabled' : ''}><span class="sc-dv-plus-icon">${CronometerDayView.ICON_PLUS_SVG}</span><span>Note</span></button>
          <button type="button" class="sc-dv-btn sc-dv-btn-hdr-icon ${isComplete ? 'sc-dv-hdr-red is-complete' : 'sc-dv-hdr-green'}" data-dv-action="toggle-complete" title="${isComplete ? 'Mark Incomplete' : 'Mark Complete'}" aria-label="${isComplete ? 'Mark Incomplete' : 'Mark Complete'}">${isComplete ? CronometerDayView.ICON_SHIELD_OFF_SVG : CronometerDayView.ICON_SHIELD_CHECK_SVG}</button>
          <button type="button" class="sc-dv-btn sc-dv-btn-hdr-icon sc-dv-hdr-green" data-dv-action="refresh" title="Refresh" aria-label="Refresh" ${state.loading ? 'disabled' : ''}>${CronometerDayView.ICON_REFRESH_CW_SVG}</button>
          <button type="button" class="sc-dv-btn sc-dv-btn-hdr-icon" data-dv-action="open-cronometer" title="Open Cronometer Tab" aria-label="Open Cronometer Tab"><span class="sc-dv-hdr-emoji" aria-hidden="true">🍎</span></button>
          <button type="button" class="sc-dv-btn sc-dv-btn-hdr-icon sc-dv-hdr-close" data-dv-action="close" title="Close Tab" aria-label="Close Tab">${CronometerDayView.ICON_CLOSE_X_SVG}</button>
        </div>
      </header>

      <div class="sc-dv-body" data-dv-body>
        <div data-dv-banners style="display: contents;">${bannersHtml}</div>

        <section class="sc-dv-section" aria-label="Diary">
          <div class="sc-dv-toolbar sc-dv-diary-toolbar">
            <div class="sc-dv-section-heading">
              <span>Diary</span>
              <span class="sc-dv-count-hint" data-dv-count-hint>${escapeHtml(this.formatCountHint(snapshot))}</span>
              <span class="sc-dv-selection-slot" data-dv-selection-toolbar>${initialSelectionToolbarHtml}</span>
            </div>
            <div class="sc-dv-toolbar-controls">
              <button
                type="button"
                class="sc-dv-btn sc-dv-btn-icon"
                data-dv-action="copy-day"
                title="${copyDayTitle}"
                aria-label="Copy Day"
                ${totalEntryCount === 0 ? 'disabled' : ''}
              >${CronometerDayView.ICON_COPY_DAY_SVG}</button>
              <button
                type="button"
                class="sc-dv-btn sc-dv-btn-icon sc-dv-btn-danger"
                data-dv-action="clear-day"
                title="${clearDayTitle}"
                aria-label="Clear Day"
                ${totalEntryCount === 0 || isComplete ? 'disabled' : ''}
              >${CronometerDayView.ICON_TRASH_SVG}</button>
              <button
                type="button"
                class="sc-dv-btn sc-dv-btn-icon"
                data-dv-action="reset-widths"
                title="${resetWidthsTitle}"
                aria-label="${resetWidthsTitle}"
                ${isDefaultWidths ? 'disabled' : ''}
              >${CronometerDayView.ICON_RESET_COLS_SVG}</button>
              <input
                type="text"
                class="sc-dv-filter-input"
                data-dv-filter
                placeholder="Filter…"
                aria-label="Filter diary"
                value="${escapeHtml(this.filterQuery)}"
              />
            </div>
          </div>
          <div class="sc-dv-table-wrap" data-dv-table-wrap>
            ${initialTableHtml}
          </div>
        </section>

        <div data-dv-summary-wrap>
          ${initialSummaryHtml}
        </div>

        <div data-dv-nutrients-wrap>
          ${initialNutrientsHtml}
        </div>
      </div>
    `;

    this.bindHeaderEvents(date, isoDate);
    this.bindSelectionToolbarEvents();
    this.bindNutrientEvents(isoDate);
    this.bindTableEvents();
    this.bindScrollTracking(isoDate);
    this.restoreScroll(isoDate);
    this.notifySelectionChange(
      scope.selectedCount,
      scope.selectedCount === 1 && scope.selectedFoodCount === 1,
      scope.selectedFoodCount,
      scope.selectedCount === 1 && scope.selectedNoteCount === 1,
      scope.selectedEditableCount,
      scope.selectedCount === 1 && scope.selectedExerciseCount === 1,
      scope.selectedCount === 1 && scope.selectedBiometricCount === 1
    );
  }

  private formatCountHint(snapshot: DayDiarySnapshot | null): string {
    if (!snapshot) return '0 items';
    const total = snapshot.foods.length;
    const shown = filterDayFoodItems(snapshot.foods, this.filterQuery).length;
    if (this.filterQuery.trim().length > 0) {
      return `${shown} of ${total}`;
    }
    const biometricCount = snapshot.biometricCount ?? 0;
    const parts: string[] = [];
    if (
      snapshot.foodCount > 0 ||
      (snapshot.exerciseCount === 0 && biometricCount === 0 && snapshot.noteCount === 0)
    ) {
      parts.push(`${snapshot.foodCount} ${snapshot.foodCount === 1 ? 'food' : 'foods'}`);
    }
    if (snapshot.exerciseCount > 0) {
      parts.push(`${snapshot.exerciseCount} exercise`);
    }
    if (biometricCount > 0) {
      parts.push(`${biometricCount} ${biometricCount === 1 ? 'biometric' : 'biometrics'}`);
    }
    if (snapshot.noteCount > 0) {
      parts.push(`${snapshot.noteCount} ${snapshot.noteCount === 1 ? 'note' : 'notes'}`);
    }
    return parts.join(' · ');
  }

  private formatSnapshotSummary(state: DayViewState, snapshot: DayDiarySnapshot): string {
    const summary = computeDayViewSummary({
      items: snapshot.foods,
      drinks: state.drinks,
      mappings: state.mappings,
      endings: state.endings,
      macros: snapshot.macros,
      calorieType: snapshot.calorieType,
    });
    const biometricCount = snapshot.biometricCount ?? summary.biometricCount;
    const parts: string[] = [];
    if (
      snapshot.foodCount > 0 ||
      (snapshot.exerciseCount === 0 && biometricCount === 0 && snapshot.noteCount === 0)
    ) {
      parts.push(`${snapshot.foodCount} ${snapshot.foodCount === 1 ? 'food' : 'foods'}`);
    }
    if (snapshot.exerciseCount > 0) {
      parts.push(`${snapshot.exerciseCount} exercise`);
    }
    if (biometricCount > 0) {
      parts.push(`${biometricCount} ${biometricCount === 1 ? 'biometric' : 'biometrics'}`);
    }
    if (snapshot.noteCount > 0) {
      parts.push(`${snapshot.noteCount} ${snapshot.noteCount === 1 ? 'note' : 'notes'}`);
    }
    if (summary.hasGramEquivalentWeight) {
      parts.push(`${formatCompactMetric(Math.round(summary.weightEaten))} g`);
    }
    if (summary.exerciseCount > 0) {
      parts.push(`${formatCompactMetric(Math.round(summary.caloriesEaten))} ${summary.calorieType} food`);
      parts.push(`${formatCompactMetric(Math.round(summary.totalExercise))} ${summary.calorieType} exercise`);
      parts.push(`${formatCompactMetric(Math.round(summary.netCalories))} ${summary.calorieType} net`);
    } else if (summary.foodCount > 0) {
      parts.push(`${formatCompactMetric(Math.round(summary.caloriesEaten))} ${summary.calorieType}`);
    }
    return parts.join(' · ');
  }

  private buildColResizerHandle(colKey: DayViewColumnKey): string {
    return `<span class="sc-dv-col-resizer" data-dv-col-resize="${colKey}" title="Drag to resize column · Double-click to reset width" aria-hidden="true"></span>`;
  }

  private buildSortHeader(key: DaySortKey, label: string, isNumeric = false): string {
    const arrow =
      this.sortKey === key ? (this.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    const thClass = isNumeric ? ' class="sc-dv-num"' : '';
    return `<th${thClass}><button type="button" class="sc-dv-sort-btn" data-dv-sort="${key}">${escapeHtml(label)}${arrow}</button>${this.buildColResizerHandle(key)}</th>`;
  }

  private buildPlainHeader(colKey: DayViewColumnKey, label: string): string {
    return `<th><span>${escapeHtml(label)}</span>${this.buildColResizerHandle(colKey)}</th>`;
  }

  private resolveOrderedGroupNames(
    snapshot: DayDiarySnapshot,
    knownGroups?: readonly string[]
  ): string[] {
    const baseSource =
      snapshot.groups && snapshot.groups.length > 0
        ? snapshot.groups
        : knownGroups && knownGroups.length > 0
          ? knownGroups
          : [];

    const ordered: string[] = [];
    const seen = new Set<string>();
    const addLabel = (raw: string): void => {
      const label = raw.replace(/\s+/g, ' ').trim();
      if (!label) return;
      const key = label.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      ordered.push(label);
    };

    for (const grp of baseSource) {
      addLabel(grp);
    }
    for (const item of snapshot.foods) {
      if (item.meal.trim()) {
        addLabel(item.meal);
      }
    }

    const hasUncategorizedItem = snapshot.foods.some((item) => !item.meal.trim());
    if (ordered.length > 0 && hasUncategorizedItem && !seen.has('uncategorized')) {
      ordered.unshift('Uncategorized');
    }
    return ordered;
  }

  private buildFoodsTableHtml(
    state: DayViewState,
    scope: ResolvedSelectionScope = this.resolveSelectionScope(state)
  ): string {
    const snapshot = state.snapshot;
    if (!snapshot) {
      return state.loading
        ? '<div class="sc-dv-empty">Loading diary from Cronometer…</div>'
        : '<div class="sc-dv-empty">No diary data loaded yet. Click Refresh to read from Cronometer.</div>';
    }

    const orderedGroups = this.resolveOrderedGroupNames(snapshot, state.knownGroups);
    const filterNeedle = this.filterQuery.trim().toLowerCase();
    const isFiltered = filterNeedle.length > 0;
    const indexedRows = this.getVisibleIndexedItems(snapshot);

    if (snapshot.foods.length === 0 && (orderedGroups.length === 0 || this.sortKey !== null)) {
      const label = state.date ? formatShortDisplayDate(state.date) : snapshot.isoDate;
      return `<div class="sc-dv-empty">No diary entries logged for ${escapeHtml(label)}.</div>`;
    }

    const matchingEmptyGroups =
      isFiltered && this.sortKey === null
        ? orderedGroups.filter((name) => name.toLowerCase().includes(filterNeedle))
        : [];

    if (indexedRows.length === 0 && isFiltered && matchingEmptyGroups.length === 0) {
      return `<div class="sc-dv-empty">No diary entries match “${escapeHtml(this.filterQuery)}”.</div>`;
    }

    const isoDate = state.date ? toIsoDateKey(state.date) : this.activeIsoDate;
    const selection = isoDate ? this.getSelectionState(isoDate, snapshot) : createEmptyRowSelection();
    const selectedEmptyGroup = isoDate ? (this.selectedGroupByIso.get(isoDate) ?? null) : null;
    const showGroupDividers = this.sortKey === null && orderedGroups.length > 0;

    const bodyChunks: string[] = [];
    if (showGroupDividers) {
      const entriesByGroupKey = new Map<string, DayIndexedFoodItem[]>();
      const groupTotals = new Map<
        string,
        {
          count: number;
          foodCount: number;
          exerciseCount: number;
          foodCalories: number;
          exerciseCalories: number;
          unit: string;
          rowIds: string[];
        }
      >();
      for (const entry of indexedRows) {
        const { item, id } = entry;
        const label = item.meal.trim() || 'Uncategorized';
        const normKey = label.toLowerCase();
        const list = entriesByGroupKey.get(normKey) ?? [];
        list.push(entry);
        entriesByGroupKey.set(normKey, list);

        const kind = getEntryKind(item);
        const prev = groupTotals.get(normKey) ?? {
          count: 0,
          foodCount: 0,
          exerciseCount: 0,
          foodCalories: 0,
          exerciseCalories: 0,
          unit: item.calorieType || snapshot.calorieType,
          rowIds: [],
        };
        prev.count += 1;
        prev.rowIds.push(id);
        if (item.calorieType && !prev.unit) prev.unit = item.calorieType;
        if (kind === 'food' && item.calories !== null) {
          prev.foodCount += 1;
          prev.foodCalories += item.name.toLowerCase().startsWith('negative adj')
            ? -item.calories
            : item.calories;
        } else if (kind === 'exercise' && item.calories !== null) {
          prev.exerciseCount += 1;
          prev.exerciseCalories += item.calories;
        }
        groupTotals.set(normKey, prev);
      }

      for (const mealKey of orderedGroups) {
        const normKey = mealKey.toLowerCase();
        const groupEntries = entriesByGroupKey.get(normKey) ?? [];
        if (
          isFiltered &&
          groupEntries.length === 0 &&
          !normKey.includes(filterNeedle)
        ) {
          continue;
        }
        const meta = groupTotals.get(normKey);
        const groupRowIds = meta?.rowIds ?? [];
        const isGroupSelected =
          groupRowIds.length > 0
            ? groupRowIds.every((rowId) => selection.selectedIds.has(rowId))
            : Boolean(selectedEmptyGroup && selectedEmptyGroup.toLowerCase() === normKey);
        const metaParts: string[] = [];
        if (meta && meta.count > 0) {
          metaParts.push(`${meta.count} ${meta.count === 1 ? 'item' : 'items'}`);
          if (meta.foodCount > 0) {
            metaParts.push(`${formatCompactMetric(meta.foodCalories)} ${meta.unit}`);
          }
          if (meta.exerciseCount > 0) {
            metaParts.push(`${formatCompactMetric(meta.exerciseCalories)} ${meta.unit} exercise`);
          }
        } else {
          metaParts.push('0 items');
        }
        const titleHint =
          groupRowIds.length > 0
            ? 'Click to select/unselect group · Shift+click to add · Right-click to add food'
            : 'Click to select group · Right-click to add food';
        bodyChunks.push(`
          <tr
            class="sc-dv-group-row${isGroupSelected ? ' is-group-selected' : ''}"
            data-dv-group-row="${escapeHtml(mealKey)}"
            data-dv-group-ids="${escapeHtml(groupRowIds.join(','))}"
            title="${titleHint}"
          >
            <td colspan="6">
              <div class="sc-dv-group-inner">
                <span>${escapeHtml(mealKey)}</span>
                <span class="sc-dv-group-meta">${escapeHtml(metaParts.join(' · '))}</span>
              </div>
            </td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
        `);
        for (const entry of groupEntries) {
          bodyChunks.push(this.buildFoodRowHtml(entry, state, selection));
        }
      }
    } else {
      for (const entry of indexedRows) {
        bodyChunks.push(this.buildFoodRowHtml(entry, state, selection));
      }
    }

    const footerInnerHtml = this.buildTableFooterInnerHtml(state, scope, indexedRows);

    const colgroupHtml = DAY_VIEW_COLUMN_KEYS.map(
      (key) => `<col data-dv-col="${key}" style="width: ${state.columnWidths[key]}px;" />`
    ).join('');
    const totalColsWidth = computeTotalTableWidth(state.columnWidths);

    return `
      <table class="sc-dv-table" data-dv-table style="min-width: ${totalColsWidth}px;">
        <colgroup>
          ${colgroupHtml}
          <col class="sc-dv-col-filler" />
        </colgroup>
        <thead>
          <tr>
            ${this.buildSortHeader('time', DAY_VIEW_COLUMN_BOUNDS.time.label)}
            ${this.buildSortHeader('name', DAY_VIEW_COLUMN_BOUNDS.name.label)}
            ${this.buildSortHeader('weight', DAY_VIEW_COLUMN_BOUNDS.weight.label, true)}
            ${this.buildPlainHeader('weightType', DAY_VIEW_COLUMN_BOUNDS.weightType.label)}
            ${this.buildSortHeader('calories', DAY_VIEW_COLUMN_BOUNDS.calories.label, true)}
            ${this.buildPlainHeader('calorieType', DAY_VIEW_COLUMN_BOUNDS.calorieType.label)}
            <th class="sc-dv-filler-cell" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          ${bodyChunks.join('')}
        </tbody>
        <tfoot data-dv-tfoot>
          ${footerInnerHtml}
        </tfoot>
      </table>
    `;
  }

  private buildTableFooterInnerHtml(
    state: DayViewState,
    scope: ResolvedSelectionScope,
    indexedRows: readonly DayIndexedFoodItem[]
  ): string {
    const snapshot = state.snapshot;
    if (!snapshot) return '';
    const isFiltered = this.filterQuery.trim().length > 0;
    const footerItems = scope.active
      ? scope.selectedItems
      : indexedRows.map((entry) => entry.item);
    const visibleSummary = computeDayViewSummary({
      items: footerItems,
      drinks: state.drinks,
      mappings: state.mappings,
      endings: state.endings,
      macros: scope.active ? scope.macros : snapshot.macros,
      calorieType: snapshot.calorieType,
    });

    const foodRowLabel = scope.active
      ? visibleSummary.exerciseCount > 0
        ? `Selected food total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? 'food' : 'foods'})`
        : `Selected (${scope.selectedCount} ${scope.selectedCount === 1 ? 'item' : 'items'})`
      : visibleSummary.exerciseCount > 0
        ? `Food total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? 'food' : 'foods'})`
        : isFiltered
          ? `Showing ${indexedRows.length} of ${snapshot.foods.length}`
          : `Total (${visibleSummary.foodCount} ${visibleSummary.foodCount === 1 ? 'food' : 'foods'})`;

    const exerciseFooterHtml =
      visibleSummary.exerciseCount > 0
        ? `
          <tr class="sc-dv-foot-sub">
            <td colspan="2">${scope.active ? 'Selected exercise' : 'Exercise'} (${visibleSummary.exerciseCount} ${visibleSummary.exerciseCount === 1 ? 'entry' : 'entries'})</td>
            <td class="sc-dv-col-num">—</td>
            <td class="sc-dv-col-unit"></td>
            <td class="sc-dv-col-num sc-dv-cal-exercise">${escapeHtml(formatCompactMetric(visibleSummary.totalExercise === 0 ? 0 : -visibleSummary.totalExercise))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
          <tr>
            <td colspan="2">${scope.active ? 'Selected net calories' : 'Net calories'}</td>
            <td class="sc-dv-col-num"></td>
            <td class="sc-dv-col-unit"></td>
            <td class="sc-dv-col-num">${escapeHtml(formatCompactMetric(visibleSummary.netCalories))}</td>
            <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
            <td class="sc-dv-filler-cell"></td>
          </tr>
        `
        : '';

    return `
      <tr${visibleSummary.exerciseCount > 0 ? ' class="sc-dv-foot-sub"' : ''}>
        <td colspan="2">${escapeHtml(foodRowLabel)}</td>
        <td class="sc-dv-col-num">${visibleSummary.hasGramEquivalentWeight ? escapeHtml(formatCompactMetric(visibleSummary.weightEaten)) : '—'}</td>
        <td class="sc-dv-col-unit">${visibleSummary.hasGramEquivalentWeight ? 'g' : ''}</td>
        <td class="sc-dv-col-num">${escapeHtml(formatCompactMetric(visibleSummary.caloriesEaten))}</td>
        <td class="sc-dv-col-unit">${escapeHtml(visibleSummary.calorieType)}</td>
        <td class="sc-dv-filler-cell"></td>
      </tr>
      ${exerciseFooterHtml}
    `;
  }

  private buildSummarySectionHtml(
    state: DayViewState,
    scope: ResolvedSelectionScope = this.resolveSelectionScope(state)
  ): string {
    const snapshot = state.snapshot;
    if (!snapshot || snapshot.foods.length === 0) {
      return '';
    }

    const isFiltered = !scope.active && this.filterQuery.trim().length > 0;
    const summaryItems = scope.active
      ? scope.selectedItems
      : filterDayFoodItems(snapshot.foods, this.filterQuery);
    const summary = computeDayViewSummary({
      items: summaryItems,
      drinks: state.drinks,
      mappings: state.mappings,
      endings: state.endings,
      macros: scope.active ? scope.macros : snapshot.macros,
      calorieType: snapshot.calorieType,
      calorieTargetKcal: state.calorieTargetKcal ?? snapshot.calorieTargetKcal ?? null,
    });

    const drinkNote =
      summary.excludedDrinkCount > 0
        ? `Excludes ${summary.excludedDrinkCount} ${summary.excludedDrinkCount === 1 ? 'drink' : 'drinks'}`
        : 'Drinks excluded per settings';
    const fullDaySubHtml = isFiltered ? '<div class="sc-dv-summary-sub">Full day</div>' : '';
    const selectionBadgeHtml = scope.selectionLabel
      ? `<span class="sc-dv-selection-badge">${escapeHtml(scope.selectionLabel)}</span>`
      : '';
    const summaryHintHtml = isFiltered
      ? '<span class="sc-dv-count-hint">Filtered entries · macros &amp; saturated fat reflect full day</span>'
      : '';

    const targetPercentText =
      summary.calorieTargetPercent !== null ? `${summary.calorieTargetPercent}%` : '—';
    const targetPercentClass =
      summary.calorieTargetPercent === null
        ? ''
        : summary.calorieTargetPercent > 100
          ? ' sc-dv-summary-value-red'
          : summary.calorieTargetPercent >= 85
            ? ' sc-dv-summary-value-green'
            : ' sc-dv-summary-value-blue';
    const targetSubText =
      summary.calorieTargetKcal !== null
        ? `of ${formatCompactMetric(summary.calorieTargetKcal)} kcal${state.calorieTargetIsOverride ? ' (override)' : ''}`
        : 'No target detected';

    return `
      <section class="sc-dv-section" aria-label="Day Summary">
        <div class="sc-dv-toolbar">
          <div class="sc-dv-section-heading">
            <span>Summary</span>
            ${selectionBadgeHtml}
            ${summaryHintHtml}
          </div>
        </div>
        <div class="sc-dv-summary-grid">
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Weight eaten</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.weightEaten)))} g</div>
            <div class="sc-dv-summary-sub">${escapeHtml(drinkNote)}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Calories eaten</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.caloriesEaten)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">${summary.foodCount} ${summary.foodCount === 1 ? 'food' : 'foods'}</div>
          </div>
          <div class="sc-dv-summary-card sc-dv-summary-card-accent">
            <div class="sc-dv-summary-label">kcal/g</div>
            <div class="sc-dv-summary-value sc-dv-summary-value-blue">${escapeHtml(summary.kcalPerG)}</div>
            <div class="sc-dv-summary-sub">Energy density</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Total exercise</div>
            <div class="sc-dv-summary-value${summary.totalExercise > 0 ? ' sc-dv-summary-value-green' : ''}">${escapeHtml(formatCompactMetric(Math.round(summary.totalExercise)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">${summary.exerciseCount} ${summary.exerciseCount === 1 ? 'entry' : 'entries'}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Net calories</div>
            <div class="sc-dv-summary-value">${escapeHtml(formatCompactMetric(Math.round(summary.netCalories)))} ${escapeHtml(summary.calorieType)}</div>
            <div class="sc-dv-summary-sub">Eaten minus exercise</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Calorie target</div>
            <div class="sc-dv-summary-value${targetPercentClass}">${escapeHtml(targetPercentText)}</div>
            <div class="sc-dv-summary-sub">${escapeHtml(targetSubText)}</div>
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Saturated fat</div>
            <div class="sc-dv-summary-value">${escapeHtml(summary.macros.saturatedFat)}</div>
            ${fullDaySubHtml}
          </div>
          <div class="sc-dv-summary-card">
            <div class="sc-dv-summary-label">Macronutrient ratios</div>
            <div class="sc-dv-macro-row">
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-fat"></span>Fat ${escapeHtml(summary.macros.fatPercent)}</span>
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-carbs"></span>Carbs ${escapeHtml(summary.macros.carbsPercent)}</span>
              <span class="sc-dv-macro-item"><span class="sc-dv-macro-dot sc-dv-macro-dot-protein"></span>Protein ${escapeHtml(summary.macros.proteinPercent)}</span>
            </div>
            ${fullDaySubHtml}
          </div>
        </div>
      </section>
    `;
  }

  private buildFoodRowHtml(
    entry: DayIndexedFoodItem,
    state: DayViewState,
    selection: DayRowSelectionState
  ): string {
    const { id, item } = entry;
    const isSelected = selection.selectedIds.has(id);
    const isCursor = selection.cursorId === id && selection.selectedIds.size > 0;
    const isCutPending = Boolean(state.cutRowIndices?.has(entry.originalIndex));
    const stateClasses = `${isSelected ? ' is-selected' : ''}${isCursor ? ' is-cursor' : ''}${isCutPending ? ' is-cut-pending' : ''}`;
    const rowAttrs = `data-dv-row-id="${escapeHtml(id)}" aria-selected="${isSelected ? 'true' : 'false'}"`;

    const kind = getEntryKind(item);
    const resolvedIcon = resolveEntryIcon({ kind, name: item.name }, state.icons);
    const fallbackIcon = state.icons.defaults[kind];
    const iconHtml = renderIconSpecHtml(resolvedIcon, {
      theme: state.theme,
      size: 16,
      resolveLucideSvg: state.resolveLucideSvg,
      fallbackSpec: fallbackIcon,
    });

    const canDragRow = !state.isComplete && this.sortKey === null && !this.filterQuery.trim();
    const dragAttrs = canDragRow
      ? ` draggable="true" data-dv-row-group="${escapeHtml(item.meal.trim())}"`
      : ` data-dv-row-group="${escapeHtml(item.meal.trim())}"`;

    if (kind === 'note') {
      return `
        <tr class="sc-dv-food-row sc-dv-note-row${stateClasses}" ${rowAttrs}${dragAttrs}>
          <td class="sc-dv-col-time">${escapeHtml(item.time || '—')}</td>
          <td class="sc-dv-col-name">
            <span class="sc-dv-name-wrap">
              ${iconHtml}
              <span class="sc-dv-name-text-group">
                <span class="sc-dv-kind-badge sc-dv-kind-note">Note</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
            </span>
          </td>
          <td class="sc-dv-col-num"></td>
          <td class="sc-dv-col-unit"></td>
          <td class="sc-dv-col-num"></td>
          <td class="sc-dv-col-unit"></td>
          <td class="sc-dv-filler-cell"></td>
        </tr>
      `;
    }

    if (kind === 'exercise') {
      return `
        <tr class="sc-dv-food-row sc-dv-exercise-row${stateClasses}" ${rowAttrs}${dragAttrs}>
          <td class="sc-dv-col-time">${escapeHtml(item.time || '—')}</td>
          <td class="sc-dv-col-name">
            <span class="sc-dv-name-wrap">
              ${iconHtml}
              <span class="sc-dv-name-text-group">
                <span class="sc-dv-kind-badge sc-dv-kind-exercise">Exercise</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
            </span>
          </td>
          <td class="sc-dv-col-num">${item.weight !== null ? escapeHtml(formatCompactMetric(item.weight)) : '—'}</td>
          <td class="sc-dv-col-unit">${escapeHtml(item.weightType || '')}</td>
          <td class="sc-dv-col-num sc-dv-cal-exercise">${item.calories !== null ? escapeHtml(formatCompactMetric(item.calories)) : '—'}</td>
          <td class="sc-dv-col-unit">${escapeHtml(item.calorieType || 'kcal')}</td>
          <td class="sc-dv-filler-cell"></td>
        </tr>
      `;
    }

    if (kind === 'biometric') {
      return `
        <tr class="sc-dv-food-row sc-dv-biometric-row${stateClasses}" ${rowAttrs}${dragAttrs}>
          <td class="sc-dv-col-time">${escapeHtml(item.time || '—')}</td>
          <td class="sc-dv-col-name">
            <span class="sc-dv-name-wrap">
              ${iconHtml}
              <span class="sc-dv-name-text-group">
                <span class="sc-dv-kind-badge sc-dv-kind-biometric">Biometric</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
            </span>
          </td>
          <td class="sc-dv-col-num">${item.weight !== null ? escapeHtml(formatCompactMetric(item.weight)) : '—'}</td>
          <td class="sc-dv-col-unit">${escapeHtml(item.weightType || '')}</td>
          <td class="sc-dv-col-num"></td>
          <td class="sc-dv-col-unit"></td>
          <td class="sc-dv-filler-cell"></td>
        </tr>
      `;
    }

    return `
      <tr class="sc-dv-food-row${stateClasses}" ${rowAttrs}${dragAttrs}>
        <td class="sc-dv-col-time">${escapeHtml(item.time || '—')}</td>
        <td class="sc-dv-col-name">
          <span class="sc-dv-name-wrap">
            ${iconHtml}
            <span>${escapeHtml(item.name)}</span>
          </span>
        </td>
        <td class="sc-dv-col-num">${item.weight !== null ? escapeHtml(formatCompactMetric(item.weight)) : '—'}</td>
        <td class="sc-dv-col-unit">${escapeHtml(item.weightType || '—')}</td>
        <td class="sc-dv-col-num">${item.calories !== null ? escapeHtml(formatCompactMetric(item.calories)) : '—'}</td>
        <td class="sc-dv-col-unit">${escapeHtml(item.calorieType || 'kcal')}</td>
        <td class="sc-dv-filler-cell"></td>
      </tr>
    `;
  }

  private bindHeaderEvents(date: CalendarDate, isoDate: string): void {
    if (!this.containerEl) return;

    for (const btn of Array.from(
      this.containerEl.querySelectorAll<HTMLButtonElement>('[data-dv-action]')
    )) {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const action = btn.dataset.dvAction;
        if (action === 'add-food') {
          this.callbacks?.onOpenAddFood?.(date);
        } else if (action === 'add-exercise') {
          this.callbacks?.onOpenAddExercise?.(date);
        } else if (action === 'add-biometric') {
          this.callbacks?.onOpenAddBiometric?.(date);
        } else if (action === 'add-note') {
          this.callbacks?.onOpenAddNote?.(date);
        } else if (action === 'toggle-complete') {
          this.callbacks?.onToggleDayComplete?.(isoDate);
        } else if (action === 'refresh') {
          this.callbacks?.onRefresh(date);
        } else if (action === 'open-cronometer') {
          this.callbacks?.onOpenCronometerPage();
        } else if (action === 'close') {
          this.callbacks?.onCloseTab(isoDate);
        } else if (action === 'reset-widths') {
          this.callbacks?.onColumnWidthsChange(createDefaultDayViewColumnWidths());
        } else if (action === 'copy-day') {
          this.callbacks?.onCopyEntireDay?.(isoDate);
        } else if (action === 'clear-day') {
          this.callbacks?.onClearEntireDay?.(isoDate);
        }
      });
    }

    const filterInput = this.containerEl.querySelector<HTMLInputElement>('[data-dv-filter]');
    if (filterInput) {
      filterInput.addEventListener('input', () => {
        this.filterQuery = filterInput.value;
        this.rerenderTableOnly();
      });
    }
  }

  private bindSelectionToolbarEvents(): void {
    if (!this.containerEl) return;
    const timestampBtn = this.containerEl.querySelector<HTMLButtonElement>(
      '[data-dv-action="add-timestamp"]'
    );
    if (timestampBtn && !timestampBtn.dataset.dvBound) {
      timestampBtn.dataset.dvBound = '1';
      timestampBtn.addEventListener('click', () => {
        const selected = this.getSelectedEditableRowIndices();
        if (selected && selected.rowIndices.length > 0) {
          this.callbacks?.onAddRoundedTimestamp?.(selected.isoDate, selected.rowIndices);
        }
      });
    }

    const clearBtn = this.containerEl.querySelector<HTMLButtonElement>(
      '[data-dv-action="clear-selection"]'
    );
    if (clearBtn && !clearBtn.dataset.dvBound) {
      clearBtn.dataset.dvBound = '1';
      clearBtn.addEventListener('click', () => {
        this.runSelectCommand('none');
      });
    }
  }

  private bindNutrientEvents(_isoDate: string): void {
    if (!this.containerEl) return;
    const nutrientsWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-nutrients-wrap]');
    if (!nutrientsWrap || nutrientsWrap.dataset.dvNutrientsDelegated === '1') return;
    nutrientsWrap.dataset.dvNutrientsDelegated = '1';

    const getSelectionContext = (): DayViewNutrientSelectionContext | undefined => {
      if (!this.lastState) return undefined;
      const scope = this.resolveSelectionScope(this.lastState);
      if (!scope.active || !scope.selectionLabel) return undefined;
      return {
        servings: scope.matchedServings,
        label: scope.selectionLabel,
      };
    };

    const activateRow = (rowEl: HTMLTableRowElement): void => {
      const iso = this.activeIsoDate;
      const nutrientKey = rowEl.dataset.dvNutrientRow;
      const groupId = rowEl.dataset.dvNutrientRowGroup as NutrientGroupId | undefined;
      if (!iso || !groupId || !nutrientKey) return;
      this.callbacks?.onOpenNutrientBreakdown?.(
        iso,
        groupId,
        nutrientKey,
        getSelectionContext()
      );
    };

    nutrientsWrap.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;

      const configBtn = target.closest<HTMLButtonElement>('[data-dv-action="open-nutrient-prefs"]');
      if (configBtn) {
        this.callbacks?.onOpenNutrientPreferences?.();
        return;
      }

      const breakdownBtn = target.closest<HTMLButtonElement>('[data-dv-nutrient-breakdown-group]');
      if (breakdownBtn) {
        ev.stopPropagation();
        const iso = this.activeIsoDate;
        const groupId = breakdownBtn.dataset.dvNutrientBreakdownGroup as NutrientGroupId | undefined;
        if (!iso || !groupId) return;
        this.callbacks?.onOpenNutrientBreakdown?.(
          iso,
          groupId,
          undefined,
          getSelectionContext()
        );
        return;
      }

      const rowEl = target.closest<HTMLTableRowElement>('tr[data-dv-nutrient-row]');
      if (rowEl) {
        activateRow(rowEl);
      }
    });

    nutrientsWrap.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const target = ev.target instanceof Element ? ev.target : null;
      const rowEl = target?.closest<HTMLTableRowElement>('tr[data-dv-nutrient-row]');
      if (!rowEl) return;
      ev.preventDefault();
      activateRow(rowEl);
    });
  }

  private bindTableEvents(): void {
    if (!this.containerEl) return;
    for (const btn of Array.from(
      this.containerEl.querySelectorAll<HTMLButtonElement>('[data-dv-sort]')
    )) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.dvSort as DaySortKey | undefined;
        if (!key) return;
        if (this.sortKey !== key) {
          this.sortKey = key;
          this.sortDir = 'asc';
        } else if (this.sortDir === 'asc') {
          this.sortDir = 'desc';
        } else {
          this.sortKey = null;
          this.sortDir = 'asc';
        }
        this.rerenderTableOnly();
      });
    }

    // Row click selection (single-click strict toggle, Ctrl/Cmd toggle, Shift additive range)
    for (const rowEl of Array.from(
      this.containerEl.querySelectorAll<HTMLTableRowElement>('tr[data-dv-row-id]')
    )) {
      rowEl.addEventListener('mousedown', (ev) => {
        // Prevent browser drag-text highlight during Shift+click without ever disabling user-select
        if (ev.shiftKey) {
          ev.preventDefault();
        }
      });
      rowEl.addEventListener('click', (ev) => {
        if (ev.button !== 0) return;
        const selObj = typeof window !== 'undefined' ? window.getSelection() : null;
        if (!ev.shiftKey && !ev.ctrlKey && !ev.metaKey && selObj && selObj.toString().length > 0) {
          return;
        }
        const rowId = rowEl.dataset.dvRowId;
        if (!rowId || !this.lastState?.snapshot || !this.activeIsoDate) return;
        const visibleIds = this.getVisibleIndexedItems(this.lastState.snapshot).map((e) => e.id);
        const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
        const next = applyRowClickSelection(current, visibleIds, rowId, {
          shiftKey: ev.shiftKey,
          ctrlOrMetaKey: ev.ctrlKey || ev.metaKey,
        });
        this.containerEl?.focus({ preventScroll: true });
        this.selectedGroupByIso.delete(this.activeIsoDate);
        this.selectionByIso.set(this.activeIsoDate, next);
        this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
      });
      rowEl.addEventListener('dblclick', (ev) => {
        if (
          ev.button !== 0 ||
          !this.lastState?.snapshot ||
          !this.activeIsoDate ||
          this.lastState.isComplete
        ) {
          return;
        }
        const rowId = rowEl.dataset.dvRowId;
        if (!rowId) return;
        const idx = Number.parseInt(rowId, 10);
        if (!Number.isInteger(idx) || idx < 0 || idx >= this.lastState.snapshot.foods.length) return;
        const entry = this.lastState.snapshot.foods[idx];
        const kind = getEntryKind(entry);

        // Double-clicking the Time column opens the Add Timestamp modal instead of the entry Edit modal
        const targetEl = ev.target instanceof HTMLElement ? ev.target : null;
        if (targetEl?.closest('td.sc-dv-col-time') && this.callbacks?.onAddRoundedTimestamp) {
          const selected = this.getSelectedEditableRowIndices();
          const targetIndices =
            selected &&
            selected.isoDate === this.activeIsoDate &&
            selected.rowIndices.length > 1 &&
            selected.rowIndices.includes(idx)
              ? selected.rowIndices
              : [idx];
          this.callbacks.onAddRoundedTimestamp(this.activeIsoDate, targetIndices);
          return;
        }

        if (kind === 'food') {
          if (this.callbacks?.onEditFoodRow) {
            this.callbacks.onEditFoodRow(this.activeIsoDate, idx);
          } else {
            this.callbacks?.onInspectFoodRow?.(this.activeIsoDate, idx);
          }
        } else if (kind === 'exercise') {
          this.callbacks?.onEditExerciseRow?.(this.activeIsoDate, idx);
        } else if (kind === 'biometric') {
          this.callbacks?.onEditBiometricRow?.(this.activeIsoDate, idx);
        } else if (kind === 'note') {
          this.callbacks?.onEditNoteRow?.(this.activeIsoDate, idx);
        }
      });
      rowEl.addEventListener('contextmenu', (ev) => {
        // Preserve native browser Copy menu when the user has actively highlighted text
        const highlighted = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
        if (highlighted) return;

        const rowId = rowEl.dataset.dvRowId;
        if (!rowId || !this.lastState?.snapshot || !this.activeIsoDate) return;
        const idx = Number.parseInt(rowId, 10);
        if (!Number.isInteger(idx) || idx < 0 || idx >= this.lastState.snapshot.foods.length) return;
        const entry = this.lastState.snapshot.foods[idx];
        if (!entry?.name) return;

        ev.preventDefault();
        ev.stopPropagation();
        this.openContextMenu(ev.clientX, ev.clientY, this.activeIsoDate, entry, idx);
      });

      // Drag-and-drop reorder & cross-group move for food rows (active in default diary order)
      if (rowEl.draggable) {
        rowEl.addEventListener('dragstart', (ev) => {
          if (!this.lastState?.snapshot || !this.activeIsoDate) return;
          const rowId = rowEl.dataset.dvRowId;
          const idx = rowId ? Number.parseInt(rowId, 10) : -1;
          if (!Number.isInteger(idx) || idx < 0 || idx >= this.lastState.snapshot.foods.length) {
            return;
          }
          const selected = this.getSelectedAnyRowIndices();
          const indices =
            selected &&
            selected.isoDate === this.activeIsoDate &&
            selected.rowIndices.includes(idx)
              ? selected.rowIndices
              : [idx];
          this.draggedRowIndices = indices;
          rowEl.classList.add('is-dragging');
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', indices.join(','));
          }
        });

        rowEl.addEventListener('dragend', () => {
          this.draggedRowIndices = null;
          this.clearDropIndicators();
        });

        rowEl.addEventListener('dragover', (ev) => {
          if (!this.draggedRowIndices || this.draggedRowIndices.length === 0) return;
          const rowId = rowEl.dataset.dvRowId;
          const idx = rowId ? Number.parseInt(rowId, 10) : -1;
          if (!Number.isInteger(idx) || this.draggedRowIndices.includes(idx)) return;
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
          const rect = rowEl.getBoundingClientRect();
          const isBefore = ev.clientY < rect.top + rect.height / 2;
          this.clearDropIndicators(rowEl);
          rowEl.classList.toggle('is-drop-before', isBefore);
          rowEl.classList.toggle('is-drop-after', !isBefore);
        });

        rowEl.addEventListener('dragleave', () => {
          rowEl.classList.remove('is-drop-before', 'is-drop-after');
        });

        rowEl.addEventListener('drop', (ev) => {
          if (!this.draggedRowIndices || this.draggedRowIndices.length === 0 || !this.activeIsoDate) {
            return;
          }
          const rowId = rowEl.dataset.dvRowId;
          const targetIdx = rowId ? Number.parseInt(rowId, 10) : -1;
          const targetGroupName = (rowEl.dataset.dvRowGroup || '').trim();
          const dragged = [...this.draggedRowIndices];
          const rect = rowEl.getBoundingClientRect();
          const pos: DropInsertPosition = ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          this.draggedRowIndices = null;
          this.clearDropIndicators();
          if (!Number.isInteger(targetIdx) || dragged.includes(targetIdx)) return;
          ev.preventDefault();
          ev.stopPropagation();
          this.callbacks?.onReorderOrMoveFoodRows?.(
            this.activeIsoDate,
            dragged,
            targetGroupName,
            targetIdx,
            pos
          );
        });
      }
    }

    // Meal group heading click selection, drop target, & right-click context menu
    for (const groupEl of Array.from(
      this.containerEl.querySelectorAll<HTMLTableRowElement>('tr[data-dv-group-row]')
    )) {
      groupEl.addEventListener('mousedown', (ev) => {
        if (ev.shiftKey) {
          ev.preventDefault();
        }
      });
      groupEl.addEventListener('click', (ev) => {
        if (ev.button !== 0 || !this.lastState?.snapshot || !this.activeIsoDate) return;
        this.containerEl?.focus({ preventScroll: true });
        const mealName = (groupEl.dataset.dvGroupRow || '').trim();
        const rawIds = groupEl.dataset.dvGroupIds || '';
        const groupRowIds = rawIds ? rawIds.split(',').filter(Boolean) : [];
        if (groupRowIds.length === 0) {
          const prevSelected = this.selectedGroupByIso.get(this.activeIsoDate) ?? null;
          const isSame = Boolean(
            prevSelected && mealName && prevSelected.toLowerCase() === mealName.toLowerCase()
          );
          if (isSame && !ev.shiftKey) {
            this.selectedGroupByIso.delete(this.activeIsoDate);
          } else if (mealName) {
            this.selectedGroupByIso.set(this.activeIsoDate, mealName);
          }
          if (!ev.shiftKey) {
            this.selectionByIso.set(this.activeIsoDate, createEmptyRowSelection());
          }
          this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
          return;
        }
        this.selectedGroupByIso.delete(this.activeIsoDate);
        const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
        const next = applyGroupHeadingClickSelection(current, groupRowIds, {
          shiftKey: ev.shiftKey,
        });
        this.selectionByIso.set(this.activeIsoDate, next);
        this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
      });
      groupEl.addEventListener('contextmenu', (ev) => {
        const highlighted = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
        if (highlighted) return;
        if (!this.lastState?.date) return;
        const mealName = (groupEl.dataset.dvGroupRow || '').trim();
        if (!mealName) return;

        ev.preventDefault();
        ev.stopPropagation();
        this.openGroupContextMenu(ev.clientX, ev.clientY, this.lastState.date, mealName);
      });
      groupEl.addEventListener('dragover', (ev) => {
        if (this.lastState?.isComplete || !this.draggedRowIndices || this.draggedRowIndices.length === 0) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        this.clearDropIndicators(groupEl);
        groupEl.classList.add('is-drop-target');
      });
      groupEl.addEventListener('dragleave', () => {
        groupEl.classList.remove('is-drop-target');
      });
      groupEl.addEventListener('drop', (ev) => {
        if (
          this.lastState?.isComplete ||
          !this.draggedRowIndices ||
          this.draggedRowIndices.length === 0 ||
          !this.activeIsoDate
        ) {
          return;
        }
        const mealName = (groupEl.dataset.dvGroupRow || '').trim();
        const dragged = [...this.draggedRowIndices];
        this.draggedRowIndices = null;
        this.clearDropIndicators();
        if (!mealName) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.callbacks?.onReorderOrMoveFoodRows?.(
          this.activeIsoDate,
          dragged,
          mealName,
          null,
          'end'
        );
      });
    }

    for (const img of Array.from(
      this.containerEl.querySelectorAll<HTMLImageElement>('img.sc-entry-icon-img')
    )) {
      img.addEventListener('error', () => {
        const wrap = img.closest<HTMLElement>('[data-sc-icon-fallback-kind]');
        if (!wrap) return;
        const resolver = this.lastState?.resolveLucideSvg ?? (() => null);
        const fallbackEl = buildSafeFallbackIconElement(wrap, resolver);
        if (fallbackEl) {
          wrap.replaceWith(fallbackEl);
        }
      });
    }

    for (const handle of Array.from(
      this.containerEl.querySelectorAll<HTMLElement>('[data-dv-col-resize]')
    )) {
      const colKey = handle.dataset.dvColResize as DayViewColumnKey | undefined;
      if (!colKey || !DAY_VIEW_COLUMN_BOUNDS[colKey]) continue;

      handle.addEventListener('dblclick', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (!this.lastState) return;
        const nextWidths: DayViewColumnWidths = {
          ...this.lastState.columnWidths,
          [colKey]: DAY_VIEW_COLUMN_BOUNDS[colKey].defaultWidth,
        };
        this.callbacks?.onColumnWidthsChange(nextWidths);
      });

      handle.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0 || !this.lastState || !this.containerEl) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.clearActiveResize();

        const colEl = this.containerEl.querySelector<HTMLTableColElement>(
          `col[data-dv-col="${colKey}"]`
        );
        const tableEl = this.containerEl.querySelector<HTMLTableElement>('[data-dv-table]');
        const startX = ev.clientX;
        const startWidth = this.lastState.columnWidths[colKey];
        const workingWidths: DayViewColumnWidths = { ...this.lastState.columnWidths };

        handle.classList.add('is-resizing');
        document.body.style.cursor = 'col-resize';

        const onMove = (moveEv: MouseEvent): void => {
          const nextWidth = clampDayViewColumnWidth(
            colKey,
            startWidth + (moveEv.clientX - startX),
            startWidth
          );
          workingWidths[colKey] = nextWidth;
          if (colEl) {
            colEl.style.width = `${nextWidth}px`;
          }
          if (tableEl) {
            tableEl.style.minWidth = `${computeTotalTableWidth(workingWidths)}px`;
          }
        };

        const cleanup = (): void => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          handle.classList.remove('is-resizing');
          document.body.style.cursor = '';
        };

        const onUp = (): void => {
          cleanup();
          if (this.activeResizeCleanup === cleanup) {
            this.activeResizeCleanup = null;
          }
          if (workingWidths[colKey] !== startWidth) {
            this.callbacks?.onColumnWidthsChange(workingWidths);
          }
        };

        this.activeResizeCleanup = cleanup;
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }
  }

  private handleWindowKeyDown(ev: KeyboardEvent): void {
    if (this.contextMenuEl) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeContextMenu();
      }
      return;
    }

    if (this.patternModalEl) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.closePatternModal();
      }
      return;
    }

    if (!this.lastState?.visible || !this.lastState.date || !this.lastState.snapshot || !this.activeIsoDate) {
      return;
    }

    // Do not hijack keys while any visible modal dialog is open
    if (
      this.hasVisibleModalDialog() ||
      document.getElementById('cronometer-wb-about-modal') ||
      document.getElementById('cronometer-sc-nutrient-breakdown-modal') ||
      document.getElementById('cronometer-sc-day-add-food-modal') ||
      document.getElementById('cronometer-sc-day-edit-food-modal') ||
      document.getElementById('cronometer-sc-day-delete-confirm-modal') ||
      document.getElementById(DAY_EXERCISE_MODAL_ID) ||
      document.getElementById(DAY_BIOMETRIC_MODAL_ID) ||
      document.getElementById(DAY_NOTE_MODAL_ID) ||
      document.getElementById(DAY_TIMESTAMP_MODAL_ID) ||
      document.getElementById(DAY_TRANSFER_FOOD_MODAL_ID) ||
      document.getElementById('cronometer-sc-day-food-inspector-modal')
    ) {
      return;
    }

    const activeEl = document.activeElement as HTMLElement | null;
    if (this.isVisibleExtensionInput(activeEl) || this.isFocusInExternalExtensionSurface(activeEl)) {
      return;
    }

    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === 'a') {
      ev.preventDefault();
      ev.stopPropagation();
      this.runSelectCommand('all');
      return;
    }

    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === 'c') {
      // Never intercept Ctrl+C when the user has highlighted selectable text
      const highlighted = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
      if (!highlighted) {
        const selectedItems = this.getSelectedEditableRowIndices();
        if (selectedItems && selectedItems.rowIndices.length > 0 && this.callbacks?.onCopyFoodRows) {
          ev.preventDefault();
          ev.stopPropagation();
          this.callbacks.onCopyFoodRows(selectedItems.isoDate, selectedItems.rowIndices);
          return;
        }
      }
    }

    const isDayComplete = Boolean(this.lastState.isComplete);

    if (
      !isDayComplete &&
      (ev.ctrlKey || ev.metaKey) &&
      !ev.altKey &&
      !ev.shiftKey &&
      ev.key.toLowerCase() === 'x'
    ) {
      // Never intercept Ctrl+X when the user has highlighted selectable text
      const highlighted = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
      if (!highlighted) {
        const selectedItems = this.getSelectedEditableRowIndices();
        if (selectedItems && selectedItems.rowIndices.length > 0 && this.callbacks?.onCutFoodRows) {
          ev.preventDefault();
          ev.stopPropagation();
          this.callbacks.onCutFoodRows(selectedItems.isoDate, selectedItems.rowIndices);
          return;
        }
      }
    }

    if (
      !isDayComplete &&
      (ev.ctrlKey || ev.metaKey) &&
      !ev.altKey &&
      !ev.shiftKey &&
      ev.key.toLowerCase() === 'v'
    ) {
      const clipboardCount = this.lastState.clipboardCount ?? 0;
      if (clipboardCount > 0 && this.callbacks?.onPasteFoodClipboard) {
        ev.preventDefault();
        ev.stopPropagation();
        const preferredGroup = this.getPreferredAddFoodGroupName() ?? undefined;
        this.callbacks.onPasteFoodClipboard(this.activeIsoDate, preferredGroup);
        return;
      }
    }

    if (
      !isDayComplete &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      ev.key.toLowerCase() === 'a'
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks?.onOpenAddFood?.(this.lastState.date);
      return;
    }

    if (
      !isDayComplete &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      ev.key.toLowerCase() === 'e'
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks?.onOpenAddExercise?.(this.lastState.date);
      return;
    }

    if (
      !isDayComplete &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      ev.key.toLowerCase() === 'b'
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks?.onOpenAddBiometric?.(this.lastState.date);
      return;
    }

    if (
      !isDayComplete &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      ev.key.toLowerCase() === 'n'
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks?.onOpenAddNote?.(this.lastState.date);
      return;
    }

    if (!isDayComplete && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey && ev.key === 'Enter') {
      const singleFood = this.getSingleSelectedFoodRow();
      if (singleFood && this.callbacks?.onEditFoodRow) {
        ev.preventDefault();
        ev.stopPropagation();
        this.callbacks.onEditFoodRow(singleFood.isoDate, singleFood.rowIndex);
        return;
      }
      const singleExercise = this.getSingleSelectedExerciseRow();
      if (singleExercise && this.callbacks?.onEditExerciseRow) {
        ev.preventDefault();
        ev.stopPropagation();
        this.callbacks.onEditExerciseRow(singleExercise.isoDate, singleExercise.rowIndex);
        return;
      }
      const singleBiometric = this.getSingleSelectedBiometricRow();
      if (singleBiometric && this.callbacks?.onEditBiometricRow) {
        ev.preventDefault();
        ev.stopPropagation();
        this.callbacks.onEditBiometricRow(singleBiometric.isoDate, singleBiometric.rowIndex);
        return;
      }
      const singleNote = this.getSingleSelectedNoteRow();
      if (singleNote && this.callbacks?.onEditNoteRow) {
        ev.preventDefault();
        ev.stopPropagation();
        this.callbacks.onEditNoteRow(singleNote.isoDate, singleNote.rowIndex);
        return;
      }
    }

    if (
      !isDayComplete &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      (ev.key === 'Delete' || ev.key === 'Del' || ev.code === 'Delete' || ev.key === 'Backspace')
    ) {
      const selectedItems = this.getSelectedEditableRowIndices();
      if (selectedItems && selectedItems.rowIndices.length > 0 && this.callbacks?.onDeleteFoodRows) {
        ev.preventDefault();
        ev.stopPropagation();
        this.callbacks.onDeleteFoodRows(selectedItems.isoDate, selectedItems.rowIndices);
        return;
      }
    }

    if (ev.key === 'Escape') {
      const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
      const hasEmptyGroup = Boolean(this.selectedGroupByIso.get(this.activeIsoDate));
      if (current.selectedIds.size > 0 || hasEmptyGroup) {
        ev.preventDefault();
        ev.stopPropagation();
        this.runSelectCommand('none');
      }
      return;
    }

    if (
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Home' || ev.key === 'End')
    ) {
      const visibleIds = this.getVisibleIndexedItems(this.lastState.snapshot).map((e) => e.id);
      if (visibleIds.length === 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.selectedGroupByIso.delete(this.activeIsoDate);
      const current = this.getSelectionState(this.activeIsoDate, this.lastState.snapshot);
      const direction =
        ev.key === 'ArrowDown'
          ? 'down'
          : ev.key === 'ArrowUp'
            ? 'up'
            : ev.key === 'Home'
              ? 'home'
              : 'end';
      const next = applyArrowKeySelection(current, visibleIds, direction, {
        shiftKey: ev.shiftKey,
      });
      this.selectionByIso.set(this.activeIsoDate, next);
      this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
      if (next.cursorId && this.containerEl) {
        const cursorRow = this.containerEl.querySelector<HTMLTableRowElement>(
          `tr[data-dv-row-id="${CSS.escape(next.cursorId)}"]`
        );
        cursorRow?.scrollIntoView({ block: 'nearest' });
        const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-dv-body]');
        const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');
        if (bodyEl) {
          this.scrollPositions.set(this.activeIsoDate, {
            bodyScrollTop: bodyEl.scrollTop,
            tableScrollLeft: tableWrap?.scrollLeft ?? 0,
          });
        }
      }
    }
  }

  /**
   * Returns true only when an actually visible modal dialog with `role="dialog"` and
   * `aria-modal="true"` is present, preventing hidden host-page elements from blocking shortcuts.
   */
  private hasVisibleModalDialog(): boolean {
    const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
    for (const dialog of Array.from(dialogs)) {
      if (!dialog.isConnected) continue;
      if (dialog.hasAttribute('hidden') || dialog.getAttribute('aria-hidden') === 'true') continue;
      const computed = typeof window !== 'undefined' ? window.getComputedStyle(dialog) : null;
      if (computed) {
        if (
          computed.display === 'none' ||
          computed.visibility === 'hidden' ||
          computed.opacity === '0'
        ) {
          continue;
        }
      } else if (dialog.style.display === 'none' || dialog.style.visibility === 'hidden') {
        continue;
      }
      return true;
    }
    return false;
  }

  /**
   * Returns true only when `activeEl` is an editable control belonging to our visible
   * extension UI (such as the Day View filter box, sidebar forms, or extension modals).
   * Hidden Cronometer GWT inputs sitting behind the Day View overlay must NOT block keyboard navigation.
   */
  private isVisibleExtensionInput(activeEl: HTMLElement | null): boolean {
    if (!activeEl) return false;
    const isEditable =
      activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      activeEl.tagName === 'SELECT' ||
      activeEl.isContentEditable;
    if (!isEditable) return false;
    return Boolean(
      activeEl.closest(
        '#cronometer-wb-day-view, #cronometer-sc-sidebar, #cronometer-sc-right-sidebar, #cronometer-wb-menubar, [id^="cronometer-sc-"], [id^="cronometer-wb-"], [id^="cronometer-dv-"]'
      )
    );
  }

  /**
   * Returns true when keyboard focus currently sits inside a visible non-Day-View
   * extension surface (such as the Calendar side panel, Workbench sidebars, menu bar,
   * or tab bar), so Day View yields arrow/Enter/shortcut keys to that surface.
   */
  private isFocusInExternalExtensionSurface(activeEl: HTMLElement | null): boolean {
    if (!activeEl) return false;
    if (this.containerEl && this.containerEl.contains(activeEl)) return false;
    const surface = activeEl.closest<HTMLElement>(
      '#cronometer-sc-calendar-root, #cronometer-sc-sidebar, #cronometer-sc-right-sidebar, #cronometer-wb-menubar, #cronometer-wb-tabbar, #cronometer-wb-activity-bar, #cronometer-wb-right-activity-bar'
    );
    if (!surface || !surface.isConnected) return false;
    const computed = typeof window !== 'undefined' ? window.getComputedStyle(surface) : null;
    if (computed && (computed.display === 'none' || computed.visibility === 'hidden')) {
      return false;
    }
    return surface.style.display !== 'none';
  }

  private openPatternModal(): void {
    const state = this.lastState;
    if (!state?.visible || !state.snapshot || !this.activeIsoDate) return;
    this.closePatternModal();
    this.patternReturnFocusEl = capturePreviouslyFocusedElement();

    const isoDate = this.activeIsoDate;
    const snapshot = state.snapshot;
    const visibleItems = this.getVisibleIndexedItems(snapshot);

    const overlay = document.createElement('div');
    overlay.id = 'cronometer-dv-pattern-modal';
    overlay.dataset.theme = state.theme;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'cronometer-dv-pattern-title');

    overlay.innerHTML = `
      <div class="sc-dvp-dialog">
        <h3 id="cronometer-dv-pattern-title" class="sc-dvp-title">Select rows by pattern</h3>
        <div class="sc-dvp-hint">
          Case-insensitive match against food name, meal group, or time. Use <code>*</code> (any characters) or <code>?</code> (single character), or enter plain text to match anywhere.
        </div>
        <input
          type="text"
          class="sc-dvp-input"
          data-dvp-input
          placeholder="e.g. *oat*, breakfast, or protein"
          value="${escapeHtml(this.lastPatternQuery)}"
        />
        <label class="sc-dvp-check">
          <input type="checkbox" data-dvp-additive />
          <span>Add to current selection</span>
        </label>
        <div class="sc-dvp-preview" data-dvp-preview></div>
        <div class="sc-dvp-footer">
          <button type="button" class="sc-dvp-btn" data-dvp-action="cancel">Cancel</button>
          <button type="button" class="sc-dvp-btn sc-dvp-btn-primary" data-dvp-action="apply">Select</button>
        </div>
      </div>
    `;

    const inputEl = overlay.querySelector<HTMLInputElement>('[data-dvp-input]');
    const additiveEl = overlay.querySelector<HTMLInputElement>('[data-dvp-additive]');
    const previewEl = overlay.querySelector<HTMLElement>('[data-dvp-preview]');

    const updatePreview = (): void => {
      const pattern = inputEl?.value ?? '';
      if (!previewEl) return;
      if (!pattern.trim()) {
        previewEl.textContent = `Enter a pattern to match from ${visibleItems.length} visible ${visibleItems.length === 1 ? 'item' : 'items'}.`;
        return;
      }
      const matchCount = visibleItems.filter((entry) =>
        itemMatchesSelectionPattern(entry.item, pattern)
      ).length;
      previewEl.textContent = `Matches ${matchCount} of ${visibleItems.length} visible ${visibleItems.length === 1 ? 'item' : 'items'}`;
    };

    const applyPattern = (): void => {
      const pattern = inputEl?.value ?? '';
      this.lastPatternQuery = pattern;
      const additive = Boolean(additiveEl?.checked);
      const current = this.getSelectionState(isoDate, snapshot);
      const { nextState } = selectRowsByPattern(current, visibleItems, pattern, { additive });
      this.selectionByIso.set(isoDate, nextState);
      this.closePatternModal();
      this.rerenderSelectionDependentSections({ preserveTableDom: true, skipScrollRestore: true });
    };

    inputEl?.addEventListener('input', updatePreview);
    inputEl?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        applyPattern();
      }
    });
    overlay
      .querySelector('[data-dvp-action="cancel"]')
      ?.addEventListener('click', () => this.closePatternModal());
    overlay
      .querySelector('[data-dvp-action="apply"]')
      ?.addEventListener('click', applyPattern);
    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) {
        this.closePatternModal();
      }
    });

    document.body.appendChild(overlay);
    this.patternModalEl = overlay;
    updatePreview();
    inputEl?.focus();
    inputEl?.select();
  }

  private closePatternModal(): void {
    if (!this.patternModalEl) return;
    this.patternModalEl.remove();
    this.patternModalEl = null;
    const returnFocus = this.patternReturnFocusEl;
    this.patternReturnFocusEl = null;
    restoreFocusSafely(returnFocus);
  }

  private openContextMenu(
    clientX: number,
    clientY: number,
    isoDate: string,
    entry: DayFoodItem,
    rowIndex: number
  ): void {
    this.closeContextMenu();
    const theme = this.lastState?.theme ?? 'light';
    const activeDate = this.lastState?.date ?? null;
    const kind = getEntryKind(entry);
    const isFood = kind === 'food';
    const isExercise = kind === 'exercise';
    const isBiometric = kind === 'biometric';
    const isNote = kind === 'note';
    const isEditable = isFood || isExercise || isBiometric || isNote;
    const groupLabel = entry.meal.trim();

    const menu = document.createElement('div');
    menu.id = 'cronometer-wb-dv-context-menu';
    menu.dataset.theme = theme;
    menu.setAttribute('role', 'menu');
    menu.style.left = `${clientX}px`;
    menu.style.top = `${clientY}px`;

    const selectedEditable = this.getSelectedEditableRowIndices();
    const activeEditableIndices =
      isEditable &&
      selectedEditable &&
      selectedEditable.isoDate === isoDate &&
      selectedEditable.rowIndices.length > 1 &&
      selectedEditable.rowIndices.includes(rowIndex)
        ? selectedEditable.rowIndices
        : isEditable
          ? [rowIndex]
          : [];
    const multiCount = activeEditableIndices.length;
    const clipboardCount = this.lastState?.clipboardCount ?? 0;
    const clipboardLabel =
      this.lastState?.clipboardSummary ||
      `${clipboardCount} ${clipboardCount === 1 ? 'Item' : 'Items'}`;

    const isComplete = Boolean(this.lastState?.isComplete);
    const lockAttr = isComplete
      ? ' disabled title="Day is marked complete — mark incomplete to edit"'
      : '';

    const editBtnHtml = isFood
      ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="edit-serving"${lockAttr}>
          <span>Edit Serving…</span>
          <span class="sc-dv-ctx-shortcut">Enter</span>
        </button>
      `
      : isExercise
        ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="edit-exercise"${lockAttr}>
          <span>Edit Exercise…</span>
          <span class="sc-dv-ctx-shortcut">Enter</span>
        </button>
      `
        : isBiometric
          ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="edit-biometric"${lockAttr}>
          <span>Edit Biometric…</span>
          <span class="sc-dv-ctx-shortcut">Enter</span>
        </button>
      `
          : isNote
            ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="edit-note"${lockAttr}>
          <span>Edit Note…</span>
          <span class="sc-dv-ctx-shortcut">Enter</span>
        </button>
      `
            : '';

    const inspectBtnHtml = isFood
      ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="inspect-nutrients">
          <span>Inspect Nutrients</span>
        </button>
      `
      : '';

    const singleCutLabel = isExercise
      ? 'Cut Exercise'
      : isBiometric
        ? 'Cut Biometric'
        : isNote
          ? 'Cut Note'
          : 'Cut Food';
    const singleCopyLabel = isExercise
      ? 'Copy Exercise'
      : isBiometric
        ? 'Copy Biometric'
        : isNote
          ? 'Copy Note'
          : 'Copy Food';
    const singleDeleteLabel = isExercise
      ? 'Delete Exercise…'
      : isBiometric
        ? 'Delete Biometric…'
        : isNote
          ? 'Delete Note…'
          : 'Delete Serving…';

    const preservesGroupsOnPaste = Boolean(this.lastState?.clipboardPreservesGroups);
    const pasteVerb = this.lastState?.clipboardMode === 'cut' ? 'Move' : 'Paste';
    const pasteRowLabel = preservesGroupsOnPaste
      ? `${pasteVerb} ${escapeHtml(clipboardLabel)} (original groups)`
      : groupLabel
        ? `${pasteVerb} ${escapeHtml(clipboardLabel)} into ${escapeHtml(groupLabel)}`
        : `${pasteVerb} ${escapeHtml(clipboardLabel)}`;

    const pasteBtnHtml =
      clipboardCount > 0
        ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="paste-food"${lockAttr}>
          <span>${pasteRowLabel}</span>
          <span class="sc-dv-ctx-shortcut">Ctrl+V</span>
        </button>
      `
        : '';

    const deleteBtnHtml =
      activeEditableIndices.length > 0
        ? `
        <div class="sc-dv-ctx-sep"></div>
        <button type="button" class="sc-dv-ctx-item sc-dv-ctx-danger" role="menuitem" data-dv-ctx-action="delete-serving"${lockAttr}>
          <span>${
            activeEditableIndices.length > 1
              ? `Delete ${activeEditableIndices.length} Selected Items…`
              : singleDeleteLabel
          }</span>
          <span class="sc-dv-ctx-shortcut">Del</span>
        </button>
      `
        : '';

    const editSubmenuBodyHtml = isEditable
      ? `
        ${editBtnHtml}
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="cut-food"${lockAttr}>
          <span>${multiCount > 1 ? `Cut ${multiCount} Selected Items` : singleCutLabel}</span>
          <span class="sc-dv-ctx-shortcut">Ctrl+X</span>
        </button>
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="copy-food">
          <span>${multiCount > 1 ? `Copy ${multiCount} Selected Items` : singleCopyLabel}</span>
          <span class="sc-dv-ctx-shortcut">Ctrl+C</span>
        </button>
        ${pasteBtnHtml}
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="move-group"${lockAttr}>
          <span>${multiCount > 1 ? `Move ${multiCount} Selected to Group…` : 'Move to Group…'}</span>
        </button>
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="copy-to-date">
          <span>${multiCount > 1 ? `Copy ${multiCount} Selected to Date…` : 'Copy to Date / Group…'}</span>
        </button>
        ${deleteBtnHtml}
      `
      : pasteBtnHtml;

    const editSubmenuHtml = editSubmenuBodyHtml.trim()
      ? `
        <div class="sc-dv-ctx-subwrap" data-dv-ctx-subwrap="edit">
          <button type="button" class="sc-dv-ctx-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-dv-ctx-subtrigger="edit">
            <span>Edit…</span>
            <span class="sc-dv-ctx-subarrow" aria-hidden="true">▸</span>
          </button>
          <div class="sc-dv-ctx-submenu" role="menu" data-dv-ctx-submenu="edit">
            ${editSubmenuBodyHtml}
          </div>
        </div>
      `
      : '';

    const addTimestampBtnHtml = isEditable
      ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-timestamp"${lockAttr}>
          <span>${multiCount > 1 ? `Add Timestamp to ${multiCount} Selected…` : 'Add Timestamp…'}</span>
        </button>
      `
      : '';

    const addEntriesItemsHtml = activeDate
      ? `
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-food"${lockAttr}>
          <span>${groupLabel ? `Add Food to ${escapeHtml(groupLabel)}…` : 'Add Food…'}</span>
        </button>
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-exercise"${lockAttr}>
          <span>${groupLabel ? `Add Exercise to ${escapeHtml(groupLabel)}…` : 'Add Exercise…'}</span>
        </button>
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-biometric"${lockAttr}>
          <span>${groupLabel ? `Add Biometric to ${escapeHtml(groupLabel)}…` : 'Add Biometric…'}</span>
        </button>
        <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-note"${lockAttr}>
          <span>${groupLabel ? `Add Note to ${escapeHtml(groupLabel)}…` : 'Add Note…'}</span>
        </button>
      `
      : '';

    const addSubmenuBodyHtml = `${addTimestampBtnHtml}${addTimestampBtnHtml && addEntriesItemsHtml ? '<div class="sc-dv-ctx-sep"></div>' : ''}${addEntriesItemsHtml}`;
    const addSubmenuHtml = addSubmenuBodyHtml.trim()
      ? `
        <div class="sc-dv-ctx-subwrap" data-dv-ctx-subwrap="add">
          <button type="button" class="sc-dv-ctx-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-dv-ctx-subtrigger="add">
            <span>Add…</span>
            <span class="sc-dv-ctx-subarrow" aria-hidden="true">▸</span>
          </button>
          <div class="sc-dv-ctx-submenu" role="menu" data-dv-ctx-submenu="add">
            ${addSubmenuBodyHtml}
          </div>
        </div>
      `
      : '';

    menu.innerHTML = `
      <div class="sc-dv-ctx-header" title="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</div>
      ${editSubmenuHtml}
      ${addSubmenuHtml}
      ${(editSubmenuHtml || addSubmenuHtml) ? '<div class="sc-dv-ctx-sep"></div>' : ''}
      ${inspectBtnHtml}
      <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="define-icon">
        <span>Define Icon</span>
      </button>
    `;

    const bindAction = (action: string, fn: () => void): void => {
      const btn = menu.querySelector<HTMLButtonElement>(`[data-dv-ctx-action="${action}"]`);
      btn?.addEventListener('click', (ev) => {
        if (btn.disabled) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.closeContextMenu();
        fn();
      });
    };

    bindAction('edit-serving', () => this.callbacks?.onEditFoodRow?.(isoDate, rowIndex));
    bindAction('edit-exercise', () => this.callbacks?.onEditExerciseRow?.(isoDate, rowIndex));
    bindAction('edit-biometric', () => this.callbacks?.onEditBiometricRow?.(isoDate, rowIndex));
    bindAction('edit-note', () => this.callbacks?.onEditNoteRow?.(isoDate, rowIndex));
    bindAction('inspect-nutrients', () => this.callbacks?.onInspectFoodRow?.(isoDate, rowIndex));
    bindAction('define-icon', () => this.callbacks?.onDefineIcon?.(entry.name));
    bindAction('add-timestamp', () => {
      if (activeEditableIndices.length > 0) {
        this.callbacks?.onAddRoundedTimestamp?.(isoDate, activeEditableIndices);
      }
    });
    bindAction('cut-food', () => {
      if (activeEditableIndices.length > 0) {
        this.callbacks?.onCutFoodRows?.(isoDate, activeEditableIndices, groupLabel || undefined);
      }
    });
    bindAction('copy-food', () => {
      if (activeEditableIndices.length > 0) {
        this.callbacks?.onCopyFoodRows?.(isoDate, activeEditableIndices, groupLabel || undefined);
      }
    });
    bindAction('paste-food', () => {
      this.callbacks?.onPasteFoodClipboard?.(isoDate, groupLabel || undefined);
    });
    bindAction('move-group', () => {
      if (activeEditableIndices.length > 0) {
        this.callbacks?.onMoveFoodRowsToGroup?.(isoDate, activeEditableIndices);
      }
    });
    bindAction('copy-to-date', () => {
      if (activeEditableIndices.length > 0) {
        this.callbacks?.onCopyFoodRowsToDate?.(
          isoDate,
          'selection',
          activeEditableIndices,
          groupLabel || undefined
        );
      }
    });
    bindAction('add-food', () => {
      if (activeDate) {
        this.callbacks?.onOpenAddFood?.(activeDate, groupLabel || undefined);
      }
    });
    bindAction('add-exercise', () => {
      if (activeDate) {
        this.callbacks?.onOpenAddExercise?.(activeDate, groupLabel || undefined);
      }
    });
    bindAction('add-biometric', () => {
      if (activeDate) {
        this.callbacks?.onOpenAddBiometric?.(activeDate, groupLabel || undefined);
      }
    });
    bindAction('add-note', () => {
      if (activeDate) {
        this.callbacks?.onOpenAddNote?.(activeDate, groupLabel || undefined);
      }
    });
    bindAction('delete-serving', () => {
      if (activeEditableIndices.length > 0) {
        this.callbacks?.onDeleteFoodRows?.(isoDate, activeEditableIndices);
      }
    });

    this.mountContextMenu(menu, clientX, clientY);
  }

  private openGroupContextMenu(
    clientX: number,
    clientY: number,
    date: CalendarDate,
    groupName: string
  ): void {
    this.closeContextMenu();
    const theme = this.lastState?.theme ?? 'light';
    const isoDate = toIsoDateKey(date);
    const snapshot = this.lastState?.snapshot ?? null;
    const clipboardCount = this.lastState?.clipboardCount ?? 0;
    const clipboardLabel =
      this.lastState?.clipboardSummary ||
      `${clipboardCount} ${clipboardCount === 1 ? 'Item' : 'Items'}`;

    const groupEditableIndices: number[] = [];
    if (snapshot) {
      for (let i = 0; i < snapshot.foods.length; i++) {
        const entry = snapshot.foods[i];
        const kind = getEntryKind(entry);
        if (
          (kind === 'food' || kind === 'exercise' || kind === 'biometric' || kind === 'note') &&
          entry.meal.trim().toLowerCase() === groupName.trim().toLowerCase()
        ) {
          groupEditableIndices.push(i);
        }
      }
    }

    const menu = document.createElement('div');
    menu.id = 'cronometer-wb-dv-context-menu';
    menu.dataset.theme = theme;
    menu.setAttribute('role', 'menu');
    menu.style.left = `${clientX}px`;
    menu.style.top = `${clientY}px`;

    const isComplete = Boolean(this.lastState?.isComplete);
    const lockAttr = isComplete
      ? ' disabled title="Day is marked complete — mark incomplete to edit"'
      : '';
    const hasGroupItems = groupEditableIndices.length > 0;
    const preservesGroupsOnPaste = Boolean(this.lastState?.clipboardPreservesGroups);
    const pasteVerb = this.lastState?.clipboardMode === 'cut' ? 'Move' : 'Paste';
    const pasteGroupLabel = preservesGroupsOnPaste
      ? `${pasteVerb} ${escapeHtml(clipboardLabel)} (original groups)`
      : `${pasteVerb} ${escapeHtml(clipboardLabel)} into ${escapeHtml(groupName)}`;
    const pasteHtml =
      clipboardCount > 0
        ? `
      <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="paste-food-group"${lockAttr}>
        <span>${pasteGroupLabel}</span>
        <span class="sc-dv-ctx-shortcut">Ctrl+V</span>
      </button>
    `
        : '';

    menu.innerHTML = `
      <div class="sc-dv-ctx-header" title="${escapeHtml(groupName)}">${escapeHtml(groupName)}</div>
      <div class="sc-dv-ctx-subwrap" data-dv-ctx-subwrap="add-group">
        <button type="button" class="sc-dv-ctx-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-dv-ctx-subtrigger="add-group">
          <span>Add…</span>
          <span class="sc-dv-ctx-subarrow" aria-hidden="true">▸</span>
        </button>
        <div class="sc-dv-ctx-submenu" role="menu" data-dv-ctx-submenu="add-group">
          <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-food-group"${lockAttr}>
            <span>Add Food to ${escapeHtml(groupName)}…</span>
          </button>
          <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-exercise-group"${lockAttr}>
            <span>Add Exercise to ${escapeHtml(groupName)}…</span>
          </button>
          <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-biometric-group"${lockAttr}>
            <span>Add Biometric to ${escapeHtml(groupName)}…</span>
          </button>
          <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="add-note-group"${lockAttr}>
            <span>Add Note to ${escapeHtml(groupName)}…</span>
          </button>
        </div>
      </div>
      ${pasteHtml}
      <div class="sc-dv-ctx-sep"></div>
      <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="cut-group-foods" ${hasGroupItems && !isComplete ? '' : 'disabled'}>
        <span>Cut All Items in ${escapeHtml(groupName)}${hasGroupItems ? ` (${groupEditableIndices.length})` : ''}</span>
      </button>
      <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="copy-group-foods" ${hasGroupItems ? '' : 'disabled'}>
        <span>Copy All Items in ${escapeHtml(groupName)}${hasGroupItems ? ` (${groupEditableIndices.length})` : ''}</span>
      </button>
      <button type="button" class="sc-dv-ctx-item" role="menuitem" data-dv-ctx-action="copy-group-to-date" ${hasGroupItems ? '' : 'disabled'}>
        <span>Copy ${escapeHtml(groupName)} to Date…</span>
      </button>
    `;

    const bindGroupAction = (action: string, fn: () => void): void => {
      const btn = menu.querySelector<HTMLButtonElement>(`[data-dv-ctx-action="${action}"]`);
      btn?.addEventListener('click', (ev) => {
        if (btn.disabled) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.closeContextMenu();
        fn();
      });
    };

    bindGroupAction('add-food-group', () => {
      this.callbacks?.onOpenAddFood?.(date, groupName);
    });
    bindGroupAction('add-exercise-group', () => {
      this.callbacks?.onOpenAddExercise?.(date, groupName);
    });
    bindGroupAction('add-biometric-group', () => {
      this.callbacks?.onOpenAddBiometric?.(date, groupName);
    });
    bindGroupAction('add-note-group', () => {
      this.callbacks?.onOpenAddNote?.(date, groupName);
    });
    bindGroupAction('paste-food-group', () => {
      this.callbacks?.onPasteFoodClipboard?.(isoDate, groupName);
    });
    bindGroupAction('cut-group-foods', () => {
      if (groupEditableIndices.length > 0) {
        this.callbacks?.onCutFoodRows?.(isoDate, groupEditableIndices, groupName);
      }
    });
    bindGroupAction('copy-group-foods', () => {
      if (groupEditableIndices.length > 0) {
        this.callbacks?.onCopyFoodRows?.(isoDate, groupEditableIndices, groupName);
      }
    });
    bindGroupAction('copy-group-to-date', () => {
      if (groupEditableIndices.length > 0) {
        this.callbacks?.onCopyFoodRowsToDate?.(isoDate, 'group', groupEditableIndices, groupName);
      }
    });

    this.mountContextMenu(menu, clientX, clientY);
  }

  private clearDropIndicators(exceptEl?: HTMLElement): void {
    if (!this.containerEl) return;
    for (const el of Array.from(
      this.containerEl.querySelectorAll<HTMLElement>(
        '.is-drop-before, .is-drop-after, .is-drop-target, .is-dragging'
      )
    )) {
      if (exceptEl && el === exceptEl) continue;
      if (this.draggedRowIndices === null) {
        el.classList.remove('is-dragging');
      }
      el.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-target');
    }
  }

  private wireContextSubmenus(menu: HTMLDivElement): () => void {
    const subwraps = Array.from(menu.querySelectorAll<HTMLElement>('[data-dv-ctx-subwrap]'));
    let closeTimer: number | null = null;

    const clearTimer = (): void => {
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
    };

    const closeAllExcept = (keepWrap: HTMLElement | null): void => {
      for (const wrap of subwraps) {
        if (wrap === keepWrap) continue;
        wrap.classList.remove('is-open');
        const trigger = wrap.querySelector<HTMLButtonElement>('[data-dv-ctx-subtrigger]');
        trigger?.setAttribute('aria-expanded', 'false');
      }
    };

    const openSubmenu = (wrap: HTMLElement): void => {
      clearTimer();
      closeAllExcept(wrap);
      const trigger = wrap.querySelector<HTMLButtonElement>('[data-dv-ctx-subtrigger]');
      const submenu = wrap.querySelector<HTMLElement>('[data-dv-ctx-submenu]');
      if (!submenu) return;
      submenu.classList.remove('is-flip-left', 'is-flip-up');
      wrap.classList.add('is-open');
      trigger?.setAttribute('aria-expanded', 'true');

      // Flip left/up automatically if the submenu would overflow the viewport
      const subRect = submenu.getBoundingClientRect();
      if (subRect.right > window.innerWidth - 8) {
        submenu.classList.add('is-flip-left');
      }
      if (subRect.bottom > window.innerHeight - 8) {
        submenu.classList.add('is-flip-up');
      }
    };

    for (const wrap of subwraps) {
      const trigger = wrap.querySelector<HTMLButtonElement>('[data-dv-ctx-subtrigger]');
      const submenu = wrap.querySelector<HTMLElement>('[data-dv-ctx-submenu]');

      wrap.addEventListener('mouseenter', () => {
        openSubmenu(wrap);
      });
      wrap.addEventListener('mouseleave', () => {
        clearTimer();
        closeTimer = window.setTimeout(() => {
          closeAllExcept(null);
        }, 120);
      });
      trigger?.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (wrap.classList.contains('is-open')) {
          closeAllExcept(null);
        } else {
          openSubmenu(wrap);
        }
      });
      trigger?.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowRight' || ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          openSubmenu(wrap);
          const firstItem = submenu?.querySelector<HTMLButtonElement>(
            '.sc-dv-ctx-item:not(:disabled)'
          );
          firstItem?.focus();
        }
      });
      submenu?.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowLeft') {
          ev.preventDefault();
          ev.stopPropagation();
          closeAllExcept(null);
          trigger?.focus();
        }
      });
    }

    // Hovering any non-submenu top-level item closes open submenus
    for (const item of Array.from(
      menu.querySelectorAll<HTMLButtonElement>(':scope > .sc-dv-ctx-item')
    )) {
      item.addEventListener('mouseenter', () => {
        clearTimer();
        closeAllExcept(null);
      });
    }

    return () => {
      clearTimer();
    };
  }

  private mountContextMenu(menu: HTMLDivElement, clientX: number, clientY: number): void {
    document.body.appendChild(menu);
    this.contextMenuEl = menu;

    // Clamp menu position inside viewport bounds after layout
    const rect = menu.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(8, Math.min(clientX, maxLeft))}px`;
    menu.style.top = `${Math.max(8, Math.min(clientY, maxTop))}px`;

    const cleanupSubmenus = this.wireContextSubmenus(menu);

    const onOutsideMouseDown = (ev: MouseEvent): void => {
      if (this.contextMenuEl && !this.contextMenuEl.contains(ev.target as Node | null)) {
        this.closeContextMenu();
      }
    };
    const onScrollOrResize = (): void => {
      this.closeContextMenu();
    };
    document.addEventListener('mousedown', onOutsideMouseDown, true);
    document.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    this.contextMenuCleanup = () => {
      cleanupSubmenus();
      document.removeEventListener('mousedown', onOutsideMouseDown, true);
      document.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }

  private closeContextMenu(): void {
    if (this.contextMenuCleanup) {
      this.contextMenuCleanup();
      this.contextMenuCleanup = null;
    }
    if (this.contextMenuEl) {
      this.contextMenuEl.remove();
      this.contextMenuEl = null;
    }
  }

  /**
   * Updates row/group selection CSS classes and table footer totals directly on the
   * existing `<table>` DOM so clicks never tear down `<tr>` nodes mid-double-click or
   * cause browser scroll jumps.
   */
  private syncTableSelectionInPlace(state: DayViewState, scope: ResolvedSelectionScope): boolean {
    if (!this.containerEl || !state.snapshot || !this.activeIsoDate) return false;
    const tableEl = this.containerEl.querySelector<HTMLTableElement>(
      '[data-dv-table-wrap] table[data-dv-table]'
    );
    if (!tableEl) return false;

    const selection = this.getSelectionState(this.activeIsoDate, state.snapshot);
    const selectedEmptyGroup = this.selectedGroupByIso.get(this.activeIsoDate) ?? null;

    for (const rowEl of Array.from(tableEl.querySelectorAll<HTMLTableRowElement>('tr[data-dv-row-id]'))) {
      const rowId = rowEl.dataset.dvRowId ?? '';
      const rowIndex = Number.parseInt(rowId, 10);
      const isSelected = selection.selectedIds.has(rowId);
      const isCursor = selection.cursorId === rowId && selection.selectedIds.size > 0;
      const isCutPending = Number.isInteger(rowIndex) && Boolean(state.cutRowIndices?.has(rowIndex));
      rowEl.classList.toggle('is-selected', isSelected);
      rowEl.classList.toggle('is-cursor', isCursor);
      rowEl.classList.toggle('is-cut-pending', isCutPending);
      rowEl.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    }

    for (const groupEl of Array.from(
      tableEl.querySelectorAll<HTMLTableRowElement>('tr[data-dv-group-row]')
    )) {
      const mealName = (groupEl.dataset.dvGroupRow || '').trim().toLowerCase();
      const rawIds = groupEl.dataset.dvGroupIds || '';
      const groupRowIds = rawIds ? rawIds.split(',').filter(Boolean) : [];
      const isGroupSelected =
        groupRowIds.length > 0
          ? groupRowIds.every((rowId) => selection.selectedIds.has(rowId))
          : Boolean(selectedEmptyGroup && selectedEmptyGroup.toLowerCase() === mealName);
      groupEl.classList.toggle('is-group-selected', isGroupSelected);
    }

    const tfootEl = tableEl.querySelector<HTMLTableSectionElement>('tfoot[data-dv-tfoot]');
    if (tfootEl) {
      const indexedRows = this.getVisibleIndexedItems(state.snapshot);
      const nextFooterHtml = this.buildTableFooterInnerHtml(state, scope, indexedRows);
      if (tfootEl.innerHTML !== nextFooterHtml) {
        tfootEl.innerHTML = nextFooterHtml;
      }
    }

    // Structural table cache remains valid — no need to rebuild the full table HTML string on selection clicks
    return true;
  }

  private rerenderSelectionDependentSections(
    options: { skipScrollRestore?: boolean; preserveTableDom?: boolean } = {}
  ): void {
    if (!this.containerEl || !this.lastState) return;
    if (!options.preserveTableDom) {
      this.captureCurrentScroll();
      this.clearActiveResize();
    }
    this.closeContextMenu();

    const state = this.lastState;
    const scope = this.resolveSelectionScope(state);

    const nextSelectionToolbarHtml = this.buildSelectionToolbarHtml(state);
    const selectionToolbar = this.containerEl.querySelector<HTMLElement>(
      '[data-dv-selection-toolbar]'
    );
    if (selectionToolbar && nextSelectionToolbarHtml !== this.lastSelectionToolbarHtml) {
      selectionToolbar.innerHTML = nextSelectionToolbarHtml;
      this.lastSelectionToolbarHtml = nextSelectionToolbarHtml;
      this.bindSelectionToolbarEvents();
    }

    const patchedInPlace = options.preserveTableDom
      ? this.syncTableSelectionInPlace(state, scope)
      : false;

    if (!patchedInPlace) {
      const nextTableHtml = this.buildFoodsTableHtml(state, scope);
      const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');
      if (tableWrap && nextTableHtml !== this.lastTableHtml) {
        tableWrap.innerHTML = nextTableHtml;
        this.lastTableHtml = nextTableHtml;
        this.lastTableStructureKey = this.captureTableStructureKey(state);
        this.bindTableEvents();
        if (this.activeIsoDate) {
          const saved = this.scrollPositions.get(this.activeIsoDate);
          if (saved) {
            tableWrap.scrollLeft = saved.tableScrollLeft;
          }
        }
      }
    }

    const countHint = this.containerEl.querySelector<HTMLElement>('[data-dv-count-hint]');
    if (countHint) {
      const nextCountHint = this.formatCountHint(state.snapshot);
      if (countHint.textContent !== nextCountHint) {
        countHint.textContent = nextCountHint;
      }
    }

    const nextSummaryHtml = this.buildSummarySectionHtml(state, scope);
    const summaryWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-summary-wrap]');
    if (summaryWrap && nextSummaryHtml !== this.lastSummaryHtml) {
      summaryWrap.innerHTML = nextSummaryHtml;
      this.lastSummaryHtml = nextSummaryHtml;
    }

    const nutrientsWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-nutrients-wrap]');
    if (nutrientsWrap && this.activeIsoDate) {
      const groupsCount = scope.nutrientsState?.computation?.groups.length ?? 0;
      const cols = computeNutrientMasonryColumnCount(
        this.getAvailableNutrientsWidth(state),
        groupsCount
      );
      this.lastNutrientColumnCount = cols;
      const nextNutrientsHtml = buildDayViewNutrientsSectionHtml(
        scope.nutrientsState,
        Boolean(state.snapshot && state.snapshot.foodCount > 0),
        cols,
        scope.selectionLabel
      );
      if (nextNutrientsHtml !== this.lastNutrientsHtml) {
        nutrientsWrap.innerHTML = nextNutrientsHtml;
        this.lastNutrientsHtml = nextNutrientsHtml;
        this.bindNutrientEvents(this.activeIsoDate);
      }
    }

    if (this.activeIsoDate && !options.skipScrollRestore && !options.preserveTableDom) {
      this.restoreScroll(this.activeIsoDate);
    }
    this.notifySelectionChange(
      scope.selectedCount,
      scope.selectedCount === 1 && scope.selectedFoodCount === 1,
      scope.selectedFoodCount,
      scope.selectedCount === 1 && scope.selectedNoteCount === 1,
      scope.selectedEditableCount,
      scope.selectedCount === 1 && scope.selectedExerciseCount === 1,
      scope.selectedCount === 1 && scope.selectedBiometricCount === 1
    );
  }

  private rerenderTableOnly(): void {
    this.rerenderSelectionDependentSections({ preserveTableDom: false });
  }

  private getAvailableNutrientsWidth(state: DayViewState): number {
    const measured = this.containerEl?.clientWidth ?? 0;
    const viewportFallback =
      typeof window !== 'undefined'
        ? Math.max(0, window.innerWidth - state.leftOffset - (state.rightOffset ?? 0))
        : 0;
    const containerWidth = measured > 0 ? measured : viewportFallback;
    // Subtract .sc-dv-body horizontal padding (32px) + section border & inner padding (26px)
    return Math.max(0, containerWidth - 58);
  }

  private handleContainerResize(): void {
    if (!this.containerEl || this.containerEl.style.display === 'none' || !this.lastState?.visible) {
      return;
    }
    const scope = this.resolveSelectionScope(this.lastState);
    const groupsCount = scope.nutrientsState?.computation?.groups.length ?? 0;
    if (groupsCount <= 1) return;
    const nextCols = computeNutrientMasonryColumnCount(
      this.getAvailableNutrientsWidth(this.lastState),
      groupsCount
    );
    if (nextCols === this.lastNutrientColumnCount) return;
    this.lastNutrientColumnCount = nextCols;

    const nutrientsWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-nutrients-wrap]');
    if (!nutrientsWrap) return;
    this.captureCurrentScroll();
    const nextNutrientsHtml = buildDayViewNutrientsSectionHtml(
      scope.nutrientsState,
      Boolean(this.lastState.snapshot && this.lastState.snapshot.foodCount > 0),
      nextCols,
      scope.selectionLabel
    );
    nutrientsWrap.innerHTML = nextNutrientsHtml;
    this.lastNutrientsHtml = nextNutrientsHtml;
    if (this.activeIsoDate) {
      this.bindNutrientEvents(this.activeIsoDate);
      this.restoreScroll(this.activeIsoDate);
    }
  }

  private captureCurrentScroll(): void {
    if (!this.containerEl || this.containerEl.style.display === 'none' || !this.activeIsoDate) {
      return;
    }
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-dv-body]');
    if (!bodyEl) return;
    const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');
    const saved = this.scrollPositions.get(this.activeIsoDate);
    const shouldCapture = shouldCaptureDayViewScroll({
      isRestoring: this.scrollRestoring,
      isLoading: Boolean(this.lastState?.loading),
      currentScrollTop: bodyEl.scrollTop,
      savedScrollTop: saved?.bodyScrollTop ?? 0,
      scrollHeight: bodyEl.scrollHeight,
      clientHeight: bodyEl.clientHeight,
      currentFoodRowCount: this.lastState?.snapshot?.foods.length ?? 0,
    });
    if (!shouldCapture) return;

    this.scrollPositions.set(this.activeIsoDate, {
      bodyScrollTop: bodyEl.scrollTop,
      tableScrollLeft: tableWrap?.scrollLeft ?? 0,
    });
  }

  private bindScrollTracking(isoDate: string): void {
    if (!this.containerEl) return;
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-dv-body]');
    const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');

    const save = (): void => {
      if (this.activeIsoDate !== isoDate || !bodyEl) return;
      const saved = this.scrollPositions.get(isoDate);
      const shouldCapture = shouldCaptureDayViewScroll({
        isRestoring: this.scrollRestoring,
        isLoading: Boolean(this.lastState?.loading),
        currentScrollTop: bodyEl.scrollTop,
        savedScrollTop: saved?.bodyScrollTop ?? 0,
        scrollHeight: bodyEl.scrollHeight,
        clientHeight: bodyEl.clientHeight,
        currentFoodRowCount: this.lastState?.snapshot?.foods.length ?? 0,
      });
      if (!shouldCapture) return;
      this.scrollPositions.set(isoDate, {
        bodyScrollTop: bodyEl.scrollTop,
        tableScrollLeft: tableWrap?.scrollLeft ?? 0,
      });
    };

    bodyEl?.addEventListener('scroll', save, { passive: true });
    tableWrap?.addEventListener('scroll', save, { passive: true });
  }

  private cancelPendingScrollRestore(): void {
    if (
      this.restoreScrollRafId !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(this.restoreScrollRafId);
    }
    this.restoreScrollRafId = null;
    this.scrollRestoring = false;
  }

  private restoreScroll(isoDate: string): void {
    if (!this.containerEl) return;
    const saved = this.scrollPositions.get(isoDate);
    if (!saved) return;
    const bodyEl = this.containerEl.querySelector<HTMLElement>('[data-dv-body]');
    const tableWrap = this.containerEl.querySelector<HTMLElement>('[data-dv-table-wrap]');

    this.cancelPendingScrollRestore();
    this.scrollRestoring = true;
    const apply = (): void => {
      if (this.activeIsoDate !== isoDate) return;
      if (bodyEl) {
        bodyEl.scrollTop = saved.bodyScrollTop;
      }
      if (tableWrap) {
        tableWrap.scrollLeft = saved.tableScrollLeft;
      }
    };

    apply();
    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      this.restoreScrollRafId = window.requestAnimationFrame(() => {
        this.restoreScrollRafId = null;
        apply();
        this.scrollRestoring = false;
      });
    } else {
      this.scrollRestoring = false;
    }
  }
}
