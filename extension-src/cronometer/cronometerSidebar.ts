// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP controller managing the Cronometer Shortcode Extension sidebar,
 * restoring v1.3.0 slide transitions, pin/position behaviour, auto-focus rules,
 * CRUD auto-edit lookaheads, water adjustment workflow, Config folder sync,
 * and legacy CronometerSummaryFolderDB compatibility.
 */

import { FolderHandleStorePort } from '../infrastructure/folderHandleStore.ts';
import {
  CachedFoodNutrientProfile,
  FoodNutrientCachePort,
} from '../infrastructure/foodNutrientCache.ts';
import {
  buildGoogleSheetsCreateUrl,
  CloudDriveProvider,
  createDisconnectedH2Status,
  DEFAULT_CLOUD_PREFS_PATH,
  formatCloudDriveLabel,
  GOOGLE_SHEET_MIME_TYPE,
  H2BridgeStatusSnapshot,
  H2CreateFolderResult,
  H2ListFolderResult,
  isCloudDriveProvider,
  isValidGoogleDriveFolderId,
  joinCloudPath,
  normalizeCloudFolderPath,
  normalizeCloudRelativePath,
  resolveCloudDriveEnabledState,
  splitCloudFilePath,
  uint8ToBase64,
  XLSX_MIME_TYPE,
} from '../infrastructure/h2BridgeClient.ts';
import {
  H2BridgeCreateFolderResponse,
  H2BridgeListFolderResponse,
  H2BridgeReadResponse,
  H2BridgeSaveResponse,
  H2BridgeStatusResponse,
  MessageBusPort,
  OpenTabUrlResponse,
} from '../infrastructure/messageBus.ts';
import { StorageRepositoryPort } from '../infrastructure/storageRepository.ts';
import {
  DirectoryHandleLike,
  getChromeApi,
  getShowSaveFilePicker,
} from '../shared/chromeEnv.ts';
import { H2BridgeError, ValidationError } from '../shared/errors.ts';
import { mergeUniqueExclusions } from '../shared/exclusions.ts';
import { validateStringArray, validateStringMap } from '../shared/validation.ts';
import { formatConfigExportFileName } from '../shared/version.ts';
import {
  applyTraceToApiProfiles,
  CapturedNetworkTrace,
  createDefaultApiProfiles,
  CronometerApiProfiles,
  mergeStoredApiProfiles,
  WATCH_TARGET_HINTS,
  WATCH_TARGET_LABELS,
} from './apiProfiles.ts';
import {
  CalendarDate,
  CalendarPanelPort,
  formatShortDisplayDate,
  fromLocalJsDate,
  isSameCalendarDate,
  parseIsoDateKey,
  toIsoDateKey,
} from './calendarPanel.ts';
import { CloudFileModalPort } from './cloudFileModal.ts';
import { validateShortcodesMap } from './configTransfer.ts';
import { DayAddFoodModalPort } from './dayAddFoodModal.ts';
import { DayBiometricModalPort } from './dayBiometricModal.ts';
import {
  DayDeleteConfirmItem,
  DayDeleteConfirmModalPort,
  DayEditFoodModalPort,
} from './dayEditFoodModal.ts';
import { DayExerciseModalPort } from './dayExerciseModal.ts';
import { DayFoodInspectorPort } from './dayFoodInspectorModal.ts';
import { DayNoteModalPort } from './dayNoteModal.ts';
import { computeMacrosFromServings, matchSelectedFoodRowsToServings } from './daySelection.ts';
import {
  BiometricClipboardEntry,
  buildClipboardSummaryLabel,
  buildDayOrderedEntryRefs,
  computeNextGroupOrderForAllEntries,
  computeUnifiedReorderedGroupUpdates,
  DayClipboardEntry,
  DropInsertPosition,
  ExerciseClipboardEntry,
  FoodClipboardEntry,
  FoodClipboardState,
  matchDayRowsToOrderedEntries,
  NoteClipboardEntry,
  parseServingTimeParts,
  resolvePastedTimestamp,
  UnifiedOrderChange,
} from './dayServingTransfer.ts';
import { CronometerDaySyncPort, DayDiarySnapshot, DayFoodItem } from './daySyncController.ts';
import {
  applyOptimisticAddBiometric,
  applyOptimisticAddExercise,
  applyOptimisticAddFood,
  applyOptimisticAddNote,
  applyOptimisticDeleteEntries,
  applyOptimisticEditBiometric,
  applyOptimisticEditExercise,
  applyOptimisticEditFood,
  applyOptimisticEditNote,
  applyOptimisticMoveOrReorderEntries,
  createPendingServingId,
  DaySyncQueuePort,
  DaySyncQueueStatus,
  isPendingServingId,
  matchReconciledServerServingId,
} from './daySyncQueue.ts';
import {
  DayTransferFoodModalPort,
  DayTransferPreviewItem,
} from './dayTransferFoodModal.ts';
import {
  DayViewNutrientSelectionContext,
  DayViewPort,
  formatCompactMetric,
} from './dayView.ts';
import { DayViewNutrientsState } from './dayViewNutrients.ts';
import {
  buildDiarySummary,
  CronometerDetailExporter,
  getCronometerPageDateStr,
  scrapeCronometerCalorieTarget,
  scrapeDiaryRows,
  scrapeMacroTargets,
} from './diaryExporter.ts';
import {
  renderGlossaryList,
  renderManageShortcodesList,
  renderMappingsList,
  renderSimpleStringList,
} from './listRenderers.ts';
import {
  buildDayMealGroupOptions,
  computeFoodServingGrams,
  computeFoodServingPreview,
  CronometerDirectClientPort,
  scrapeDomMealGroupNames,
} from './directApiClient.ts';
import {
  BiometricCatalogData,
  normalizeBiometricUnitLabel,
  parseYyyyMmDdParts,
  UpdateOrdersEntryInput,
} from './directRpcProtocol.ts';
import { IconCatalogServicePort } from './iconCatalogService.ts';
import {
  BUILTIN_LUCIDE_INNER_SVGS,
  createDefaultDayViewIcons,
  normalizeDayViewIcons,
} from './iconEngine.ts';
import { NutrientBreakdownModalPort } from './nutrientBreakdownModal.ts';
import {
  createDefaultDayViewNutrients,
  createDefaultNutrientGroupOrder,
  normalizeDayViewNutrients,
  normalizeNutrientGroupOrder,
} from './nutrientCatalog.ts';
import {
  computeDayNutrientSummary,
  DayBiometricRef,
  DayExerciseRef,
  DayNoteRef,
  DayOrderedEntryRef,
  DayServingRef,
  NutrientBreakdownMode,
} from './nutrientEngine.ts';
import {
  CreateGoogleSheetRequest,
  CreateGoogleSheetResult,
} from './nutrientSpreadsheetExporter.ts';
import { NutrientSpreadsheetViewPort } from './nutrientSpreadsheetView.ts';
import {
  buildUnifiedPreferencesExport,
  createDefaultDayViewColors,
  createDefaultDayViewColumnWidths,
  normalizeDayViewColors,
  normalizeDayViewColumnWidths,
  normalizeExcludedFoodSources,
  normalizeOptionalCalorieTarget,
  parseUnifiedPreferencesImport,
  shouldDisplayToast,
} from './preferencesSchema.ts';
import { PreferencesViewPort } from './preferencesView.ts';
import { CronometerAutomator, parseShortcodeCommands } from './shortcodeEngine.ts';
import { buildCronometerSidebarHtml } from './sidebarTemplate.ts';
import {
  ApiWatchTarget,
  CalendarPinnedMode,
  ConfigSectionKey,
  DayViewColorPreferences,
  DayViewColumnWidths,
  DayViewIconPreferences,
  DayViewNutrientPreferences,
  DetailExportFormat,
  MainTabId,
  MappingsMap,
  NutrientGroupId,
  PreferencesSubTabId,
  PrimaryTabId,
  SecondaryTabId,
  ShortcodesMap,
  SidebarPosition,
  ThemeMode,
  ToastTone,
  UserPreferences,
  ViewMode,
} from './types.ts';
import {
  ACTIVITY_BAR_WIDTH,
  buildWorkbenchLayoutCss,
  clampWorkbenchSideWidth,
  closeMainTabState,
  DEFAULT_WORKBENCH_SIDE_WIDTH,
  getWorkbenchLeftOffset,
  MENU_BAR_HEIGHT,
  openMainTabState,
  parseDayMainTabId,
  parseNutrientSheetMainTabId,
  PRIMARY_TAB_LABELS,
  STATUS_BAR_HEIGHT,
  toDayMainTabId,
  toNutrientSheetMainTabId,
  WorkbenchLayoutState,
  WorkbenchShellPort,
} from './workbenchShell.ts';

const SUMMARY_FOLDER_KEY = 'cronometer_summary_folder';
const SNIFFER_SOURCE = 'cronometer-sc-sniffer';
const EXT_SOURCE = 'cronometer-sc-ext';
const FULL_DIARY_SELECTOR = 'div.diary-row, tr.diary-row, .crono-table tbody tr';
const SELECTED_DIARY_SELECTOR =
  'div.diary-row.select, tr.diary-row.select, .crono-table tbody tr.select';

/** Strips redundant C:\Downloads\ prefixes from user-entered folder display paths. */
export function sanitizeSummaryPath(pathStr: string): string {
  if (!pathStr) return '';
  const trimmed = pathStr.trim();
  if (/^([a-zA-Z]:[/\\])?[Dd]ownloads[/\\]?$/.test(trimmed)) {
    return '';
  }
  return trimmed.replace(/^[a-zA-Z]:[/\\][Dd]ownloads[/\\]/, '');
}

/**
 * Detects Cronometer's diary top-bar collapse chevron
 * (`<i class="icon-chevron-down cursor-pointer jungle-green ...">`) while excluding
 * extension overlays, modals, and diary table rows.
 */
export function findCronometerDiaryTopBarChevron(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof Element === 'undefined') return null;
  const startEl =
    target instanceof Element
      ? target
      : target instanceof Node
        ? target.parentElement
        : null;
  if (!startEl) return null;
  const chevron = startEl.closest<HTMLElement>('i.icon-chevron-down.jungle-green.cursor-pointer');
  if (!chevron) return null;
  if (
    chevron.closest('[id^="cronometer-sc-"], [id^="cronometer-wb-"]') ||
    chevron.closest('.modal, .gwt-DialogBox, .pretty-dialog, [role="dialog"]') ||
    chevron.closest('tr.diary-row, div.diary-row, .crono-table tbody')
  ) {
    return null;
  }
  return chevron;
}

export interface CronometerSidebarDeps {
  storage: StorageRepositoryPort;
  messageBus: MessageBusPort;
  folderStore: FolderHandleStorePort;
  foodNutrientCache: FoodNutrientCachePort;
  iconCatalog: IconCatalogServicePort;
  automator: CronometerAutomator;
  directClient: CronometerDirectClientPort;
  workbenchShell: WorkbenchShellPort;
  preferencesView: PreferencesViewPort;
  cloudFileModal: CloudFileModalPort;
  calendarPanel: CalendarPanelPort;
  dayView: DayViewPort;
  dayAddFoodModal: DayAddFoodModalPort;
  dayEditFoodModal: DayEditFoodModalPort;
  dayExerciseModal: DayExerciseModalPort;
  dayBiometricModal: DayBiometricModalPort;
  dayNoteModal: DayNoteModalPort;
  dayDeleteConfirmModal: DayDeleteConfirmModalPort;
  dayTransferFoodModal: DayTransferFoodModalPort;
  dayFoodInspectorModal: DayFoodInspectorPort;
  nutrientBreakdownModal: NutrientBreakdownModalPort;
  nutrientSpreadsheetView: NutrientSpreadsheetViewPort;
  daySync: CronometerDaySyncPort;
  syncQueue: DaySyncQueuePort;
  detailExporter: CronometerDetailExporter;
}

export class CronometerSidebarController {
  private readonly deps: CronometerSidebarDeps;

  private shortcodes: ShortcodesMap = {};
  private mappings: MappingsMap = {};
  private drinks: string[] = [];
  private endings: string[] = [];
  private exclusions: string[] = [];

  private isOpen = false;
  private isPinned = false;
  private position: SidebarPosition = 'right';
  private width = 350;
  private viewMode: ViewMode = 'classic';
  private theme: ThemeMode = 'light';
  private workbenchSideOpen = true;
  private workbenchSideWidth = DEFAULT_WORKBENCH_SIDE_WIDTH;
  private detailFormat: DetailExportFormat = 'html';
  private directMode = false;
  private directAutoRefresh = true;
  private onlyShowErrorMessages = false;
  private hideCookiePreferencesButton = true;
  private hideSupportButton = true;
  private calendarPinnedMode: CalendarPinnedMode = 'relativeYear';
  private calendarPinnedYearOffset = 1;
  private calendarPinnedFixedMonth = 1;
  private calendarPinnedFixedYear = 2030;
  private dayViewColors: DayViewColorPreferences = createDefaultDayViewColors();
  private dayViewColumnWidths: DayViewColumnWidths = createDefaultDayViewColumnWidths();
  private dayViewIcons: DayViewIconPreferences = createDefaultDayViewIcons();
  private dayViewNutrients: DayViewNutrientPreferences = createDefaultDayViewNutrients();
  private dayViewNutrientGroupOrder: NutrientGroupId[] = createDefaultNutrientGroupOrder();
  private googleSheetsExportFolderPath = '';
  private googleSheetsExportFolderId = '';
  private dailyCalorieTargetOverride: number | null = null;
  private detectedCalorieTargetKcal: number | null = null;
  private excludedFoodSources: string[] = [];
  private overrideDiaryChevronToDayView = true;
  private knownDiaryGroups: string[] = [];
  private daySelectedRowCount = 0;
  private daySingleFoodSelected = false;
  private daySelectedFoodCount = 0;
  private daySingleExerciseSelected = false;
  private daySingleBiometricSelected = false;
  private daySingleNoteSelected = false;
  private daySelectedEditableCount = 0;
  private lastKnownWeightLbs = 0;
  private biometricCatalogCache: BiometricCatalogData | null = null;
  private foodInspectorSeq = 0;
  private useCloudDriveExplicit: boolean | null = null;
  private cloudDriveProvider: CloudDriveProvider | '' = '';
  private cloudPrefsPath: string = DEFAULT_CLOUD_PREFS_PATH;
  private cloudExportProvider: CloudDriveProvider | '' = '';
  private cloudExportPath: string = '';
  private cloudImportProvider: CloudDriveProvider | '' = '';
  private cloudImportPath: string = '';
  private h2Status: H2BridgeStatusSnapshot = createDisconnectedH2Status(
    null,
    'UNREACHABLE',
    'Checking Clockie H2 Bridge...'
  );
  private cloudSyncBusy = false;
  private lastCloudSyncNote: string | null = null;
  private apiProfiles: CronometerApiProfiles = createDefaultApiProfiles();
  private watchTarget: ApiWatchTarget | null = null;
  private watchCaptureCount = 0;

  private activePrimaryTab: PrimaryTabId = 'log';
  private activeSecondaryTab: SecondaryTabId = 'summary';
  private openMainTabs: MainTabId[] = ['cronometer'];
  private activeMainTab: MainTabId | null = 'cronometer';
  private activePreferencesSubTab: PreferencesSubTabId = 'general';
  private readonly daySnapshots = new Map<string, DayDiarySnapshot>();
  private readonly dayNutrientsMap = new Map<string, DayViewNutrientsState>();
  private readonly dayNutrientProfiles = new Map<string, Map<number, CachedFoodNutrientProfile>>();
  private readonly dayNutrientsSeq = new Map<string, number>();
  private readonly sheetScopedSelections = new Map<string, DayViewNutrientSelectionContext>();
  private nutrientCacheCount = 0;
  private dayLoadingIso: string | null = null;
  private dayBouncingIso: string | null = null;
  private daySyncSeq = 0;
  private foodClipboard: FoodClipboardState | null = null;
  private syncStatus: DaySyncQueueStatus = {
    state: 'idle',
    pendingCount: 0,
    activeLabel: '',
    lastError: null,
  };

  private editingShortcodeKey: string | null = null;
  private pendingDeleteShortcode: string | null = null;
  private editingMappingKey: string | null = null;
  private pendingDeleteMapping: string | null = null;
  private editingDrinkVal: string | null = null;
  private pendingDeleteDrink: string | null = null;
  private editingEndingVal: string | null = null;
  private pendingDeleteEnding: string | null = null;

  private summaryFolderHandle: DirectoryHandleLike | null = null;
  private summaryFolderName = '';
  private summaryFolderPath = '';

  private lastCalculatedWaterWeight = 0;
  private currentWaterDiff = 0;

  private toggleBtn: HTMLButtonElement | null = null;
  private sidebarEl: HTMLDivElement | null = null;
  private layoutStyleEl: HTMLStyleElement | null = null;
  private fontLinkEl: HTMLLinkElement | null = null;
  private readonly cleanups: Array<() => void> = [];
  private readonly timers = new Set<number>();

  constructor(deps: CronometerSidebarDeps) {
    this.deps = deps;
  }

  public async start(): Promise<void> {
    this.loadFonts();
    this.createToggleButton();
    this.deps.preferencesView.mount({
      onSelectSubTab: (subTab) => {
        this.activePreferencesSubTab = subTab;
        this.renderPreferencesView();
      },
      onSavePreferences: (nextPrefs) => this.saveUserPreferences(nextPrefs),
      onCloseTab: () => this.closeMainTab('preferences'),
      onExportJson: (draftPrefs) => this.exportPreferencesJson(draftPrefs),
      onImportFromCloud: (draftPrefs) => this.importPreferencesFromCloud(draftPrefs),
      onImportUnifiedJson: (rawText) => this.importUnifiedPreferencesJson(rawText),
      onRefreshH2Status: () => this.refreshH2BridgeStatus(true),
      onApplyConfigSection: (section, rawJson) => this.applyConfigSectionJson(section, rawJson),
      onCopyText: (text, label) => {
        void this.writeClipboardText(text);
        this.showToast(`Copied ${label} to clipboard.`, 'success', 2200);
      },
      onStartWatch: (target) => this.startApiWatch(target, true),
      onResetApiProfiles: () => this.resetApiProfiles(),
      onClearApiCaptures: () => this.clearApiCaptures(),
      onClearNutrientCache: async () => {
        const cleared = await this.deps.foodNutrientCache.clear();
        this.nutrientCacheCount = 0;
        this.dayNutrientsMap.clear();
        this.dayNutrientProfiles.clear();
        this.renderPreferencesView();
        const activeDay = parseDayMainTabId(this.activeMainTab);
        const activeSheet = parseNutrientSheetMainTabId(this.activeMainTab);
        if (activeDay) {
          void this.loadDayNutrients(activeDay);
        } else if (activeSheet) {
          void this.loadDayNutrients(activeSheet.date);
        }
        return cleared;
      },
      onDetectedCalorieTarget: (kcal) => {
        this.captureDetectedCalorieTarget(kcal);
      },
      onChooseGoogleSheetsFolder: (draftPrefs) =>
        this.chooseGoogleSheetsExportFolder(draftPrefs),
    });
    this.deps.dayView.mount({
      onRefresh: (date) => {
        void this.syncAndLoadDayTab(date, { forceFetchDayInfo: true });
      },
      onOpenAddFood: (date, preferredGroupName) => {
        this.openAddFoodModal(date, preferredGroupName);
      },
      onOpenAddExercise: (date, preferredGroupName) => {
        this.openAddExerciseModal(date, preferredGroupName);
      },
      onOpenAddBiometric: (date, preferredGroupName) => {
        this.openAddBiometricModal(date, preferredGroupName);
      },
      onOpenAddNote: (date, preferredGroupName) => {
        this.openAddNoteModal(date, preferredGroupName);
      },
      onOpenCronometerPage: () => this.openCronometerPageTab(),
      onCloseTab: (isoDate) => this.closeMainTab(`day:${isoDate}`),
      onColumnWidthsChange: (widths) => {
        this.dayViewColumnWidths = normalizeDayViewColumnWidths(widths);
        void this.deps.storage.set({ sc_day_view_column_widths: this.dayViewColumnWidths });
        this.renderDayView();
        this.renderPreferencesView();
      },
      onOpenNutrientPreferences: () => this.openPreferencesTab('nutrients'),
      onOpenNutrientBreakdown: (isoDate, groupId, nutrientKey, selectionContext) => {
        this.openNutrientBreakdownModal(isoDate, groupId, nutrientKey, selectionContext);
      },
      onInspectFoodRow: (isoDate, rowIndex) => {
        void this.openFoodInspectorForRow(isoDate, rowIndex);
      },
      onEditFoodRow: (isoDate, rowIndex) => {
        void this.openEditFoodForRow(isoDate, rowIndex);
      },
      onEditExerciseRow: (isoDate, rowIndex) => {
        void this.openEditExerciseForRow(isoDate, rowIndex);
      },
      onEditBiometricRow: (isoDate, rowIndex) => {
        void this.openEditBiometricForRow(isoDate, rowIndex);
      },
      onEditNoteRow: (isoDate, rowIndex) => {
        void this.openEditNoteForRow(isoDate, rowIndex);
      },
      onDeleteFoodRows: (isoDate, rowIndices) => {
        void this.requestDeleteFoodRows(isoDate, rowIndices);
      },
      onCopyFoodRows: (isoDate, rowIndices, sourceGroupName) => {
        void this.copyFoodRowsToClipboard(isoDate, rowIndices, sourceGroupName);
      },
      onPasteFoodClipboard: (isoDate, targetGroupName) => {
        void this.pasteFoodClipboard(isoDate, targetGroupName);
      },
      onMoveFoodRowsToGroup: (isoDate, rowIndices) => {
        void this.openMoveFoodRowsModal(isoDate, rowIndices);
      },
      onCopyFoodRowsToDate: (isoDate, scope, rowIndices, groupName) => {
        void this.openCopyFoodsToDateModal(isoDate, scope, rowIndices, groupName);
      },
      onReorderOrMoveFoodRows: (isoDate, draggedRowIndices, targetGroupName, targetRowIndex, pos) => {
        void this.reorderOrMoveFoodRows(
          isoDate,
          draggedRowIndices,
          targetGroupName,
          targetRowIndex,
          pos
        );
      },
      onDefineIcon: (entryName) => {
        this.openDefineIconForEntry(entryName);
      },
      onSelectionChange: (
        selectedCount,
        singleFoodSelected,
        selectedFoodCount = 0,
        singleNoteSelected = false,
        selectedEditableCount = selectedFoodCount,
        singleExerciseSelected = false,
        singleBiometricSelected = false
      ) => {
        if (
          this.daySelectedRowCount !== selectedCount ||
          this.daySingleFoodSelected !== singleFoodSelected ||
          this.daySelectedFoodCount !== selectedFoodCount ||
          this.daySingleExerciseSelected !== singleExerciseSelected ||
          this.daySingleBiometricSelected !== singleBiometricSelected ||
          this.daySingleNoteSelected !== singleNoteSelected ||
          this.daySelectedEditableCount !== selectedEditableCount
        ) {
          this.daySelectedRowCount = selectedCount;
          this.daySingleFoodSelected = singleFoodSelected;
          this.daySelectedFoodCount = selectedFoodCount;
          this.daySingleExerciseSelected = singleExerciseSelected;
          this.daySingleBiometricSelected = singleBiometricSelected;
          this.daySingleNoteSelected = singleNoteSelected;
          this.daySelectedEditableCount = selectedEditableCount;
          this.deps.workbenchShell.render(this.getLayoutState());
        }
      },
    });
    this.deps.nutrientSpreadsheetView.mount({
      onOpenDayView: (date) => {
        void this.openDayTab(date);
      },
      onCloseTab: (tabId) => this.closeMainTab(tabId),
      onCreateGoogleSheet: (req) => this.createGoogleSheetFromWorkbook(req),
    });
    this.deps.workbenchShell.mount({
      onToggleView: () => this.toggleViewMode(),
      onToggleTheme: () => this.toggleTheme(),
      onSelectMenuTab: (tabId) => this.handleMenuSelectTab(tabId),
      onClickActivityTab: (tabId) => this.handleActivityBarClick(tabId),
      onOpenPreferences: () => this.openPreferencesTab('general'),
      onOpenCronometerPage: () => this.openCronometerPageTab(),
      onSelectMainTab: (tabId) => this.selectMainTab(tabId),
      onCloseMainTab: (tabId) => this.closeMainTab(tabId),
      onCloseActiveMainTab: () => this.closeActiveMainTab(),
      onCloseAllMainTabs: () => this.closeAllMainTabs(),
      onOpenAddFood: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (activeDay) {
          this.openAddFoodModal(activeDay);
        }
      },
      onOpenAddExercise: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (activeDay) {
          this.openAddExerciseModal(activeDay);
        }
      },
      onOpenAddBiometric: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (activeDay) {
          this.openAddBiometricModal(activeDay);
        }
      },
      onOpenAddNote: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (activeDay) {
          this.openAddNoteModal(activeDay);
        }
      },
      onSelectCommand: (cmd) => this.deps.dayView.runSelectCommand?.(cmd),
      onEditSelectedFood: () => {
        const selectedFood = this.deps.dayView.getSingleSelectedFoodRow?.();
        if (selectedFood) {
          void this.openEditFoodForRow(selectedFood.isoDate, selectedFood.rowIndex);
          return;
        }
        const selectedExercise = this.deps.dayView.getSingleSelectedExerciseRow?.();
        if (selectedExercise) {
          void this.openEditExerciseForRow(selectedExercise.isoDate, selectedExercise.rowIndex);
          return;
        }
        const selectedBiometric = this.deps.dayView.getSingleSelectedBiometricRow?.();
        if (selectedBiometric) {
          void this.openEditBiometricForRow(selectedBiometric.isoDate, selectedBiometric.rowIndex);
          return;
        }
        const selectedNote = this.deps.dayView.getSingleSelectedNoteRow?.();
        if (selectedNote) {
          void this.openEditNoteForRow(selectedNote.isoDate, selectedNote.rowIndex);
        }
      },
      onDeleteSelectedFoods: () => {
        const selected = this.deps.dayView.getSelectedEditableRowIndices?.();
        if (selected && selected.rowIndices.length > 0) {
          void this.requestDeleteFoodRows(selected.isoDate, selected.rowIndices);
        }
      },
      onCopySelectedFoods: () => {
        const selected = this.deps.dayView.getSelectedEditableRowIndices?.();
        if (selected && selected.rowIndices.length > 0) {
          void this.copyFoodRowsToClipboard(selected.isoDate, selected.rowIndices);
        }
      },
      onPasteFoods: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return;
        const preferredGroup = this.deps.dayView.getPreferredAddFoodGroupName?.() ?? undefined;
        void this.pasteFoodClipboard(toIsoDateKey(activeDay), preferredGroup);
      },
      onMoveSelectedFoodsToGroup: () => {
        const selected = this.deps.dayView.getSelectedEditableRowIndices?.();
        if (selected && selected.rowIndices.length > 0) {
          void this.openMoveFoodRowsModal(selected.isoDate, selected.rowIndices);
        }
      },
      onCopySelectedFoodsToDate: () => {
        const selected = this.deps.dayView.getSelectedEditableRowIndices?.();
        if (selected && selected.rowIndices.length > 0) {
          void this.openCopyFoodsToDateModal(selected.isoDate, 'selection', selected.rowIndices);
        }
      },
      onCopyEntireDayToDate: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return;
        void this.openCopyFoodsToDateModal(toIsoDateKey(activeDay), 'day');
      },
      onInspectSelectedFood: () => {
        const selected = this.deps.dayView.getSingleSelectedFoodRow?.();
        if (selected) {
          void this.openFoodInspectorForRow(selected.isoDate, selected.rowIndex);
        }
      },
      onDefineIconForSelectedRow: () => {
        const entryName = this.deps.dayView.getSingleSelectedEntryName?.();
        if (entryName) {
          this.openDefineIconForEntry(entryName);
        }
      },
      onStartWatch: (target) => this.startApiWatch(target),
      onStopWatch: () => this.stopApiWatch(true),
      onOpenApiProfiles: () => this.openPreferencesTab('apiProfiles'),
    });

    // Capture-phase intercept on Cronometer's diary top-bar chevron to open/activate Day View
    const onDiaryChevronClick = (ev: MouseEvent): void => {
      if (!this.overrideDiaryChevronToDayView || ev.button !== 0) return;
      const chevron = findCronometerDiaryTopBarChevron(ev.target);
      if (!chevron) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      const targetDate =
        this.deps.daySync.getCurrentPageDate() ?? parseYyyyMmDdParts(getCronometerPageDateStr());
      void this.openDayTab(targetDate);
    };
    const onDiaryChevronHover = (ev: MouseEvent): void => {
      const chevron = findCronometerDiaryTopBarChevron(ev.target);
      if (!chevron) return;
      this.syncDiaryChevronTooltip(chevron);
    };
    document.addEventListener('click', onDiaryChevronClick, true);
    document.addEventListener('mouseover', onDiaryChevronHover, true);
    this.cleanups.push(() => {
      document.removeEventListener('click', onDiaryChevronClick, true);
      document.removeEventListener('mouseover', onDiaryChevronHover, true);
      this.restoreAllDiaryChevronTooltips();
    });

    const onSnifferTrace = (event: MessageEvent): void => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as {
        source?: string;
        type?: string;
        trace?: CapturedNetworkTrace;
      } | null;
      if (data?.source === SNIFFER_SOURCE && data.type === 'network-trace' && data.trace) {
        this.handleObservedNetworkTrace(data.trace);
      }
    };
    window.addEventListener('message', onSnifferTrace);
    this.cleanups.push(() => window.removeEventListener('message', onSnifferTrace));

    this.deps.syncQueue.setCallbacks({
      onStatusChange: (status) => {
        this.syncStatus = status;
        this.deps.workbenchShell.render(this.getLayoutState());
      },
      onIdleReconcile: async (touchedDates) => {
        await this.reconcileDatesAfterQueueDrain(touchedDates);
      },
      onTaskError: (isoDate, label, error) => {
        const msg = error instanceof Error ? error.message : String(error);
        this.showToast(`Sync failed (${label}): ${msg}`, 'error', 4200);
        const parsed = parseIsoDateKey(isoDate);
        if (parsed) {
          void this.syncAndLoadDayTab(parsed, { forceFetchDayInfo: true });
        }
      },
    });

    // Automatically re-scrape the active Day View tab when Cronometer finishes loading or updating diary rows
    const refreshActiveDayViewFromDom = (): { activeDay: CalendarDate; foodsChanged: boolean } | null => {
      if (this.viewMode !== 'workbench') return null;
      const activeDay = parseDayMainTabId(this.activeMainTab);
      if (!activeDay) return null;
      const pageDate = this.deps.daySync.getCurrentPageDate();
      if (pageDate && !isSameCalendarDate(pageDate, activeDay)) return null;
      const targetIso = toIsoDateKey(activeDay);
      if (this.dayBouncingIso === targetIso || this.deps.syncQueue.hasPendingWork(targetIso)) {
        return null;
      }
      const fresh = this.deps.daySync.readCurrentPageDay(activeDay);
      const existing = this.daySnapshots.get(targetIso);
      // Avoid overwriting a populated snapshot with a transient 0-row state while an explicit sync is in progress
      if (
        this.dayLoadingIso === targetIso &&
        fresh.foods.length === 0 &&
        fresh.notes.length === 0 &&
        existing &&
        existing.foods.length > 0
      ) {
        return null;
      }
      const foodsChanged = Boolean(
        existing &&
          (existing.foodCount !== fresh.foodCount ||
            existing.totalCalories !== fresh.totalCalories ||
            existing.totalWeightGrams !== fresh.totalWeightGrams)
      );
      this.daySnapshots.set(targetIso, fresh);
      this.captureKnownDiaryGroups(fresh.groups, false);
      this.captureDetectedCalorieTarget(fresh.calorieTargetKcal);
      if (this.dayLoadingIso === targetIso && (fresh.foods.length > 0 || fresh.notes.length > 0)) {
        this.dayLoadingIso = null;
      }
      this.renderDayView();
      return { activeDay, foodsChanged };
    };

    this.cleanups.push(
      this.deps.daySync.onDayInfoLoaded((loadedDate) => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return;
        if (loadedDate && !isSameCalendarDate(loadedDate, activeDay)) return;
        const targetIso = toIsoDateKey(activeDay);
        if (this.deps.syncQueue.hasPendingWork(targetIso)) return;
        this.schedule(() => {
          const stillActive = parseDayMainTabId(this.activeMainTab);
          if (!stillActive || toIsoDateKey(stillActive) !== targetIso) return;
          if (this.deps.syncQueue.hasPendingWork(targetIso)) return;
          refreshActiveDayViewFromDom();
          if (this.dayLoadingIso === targetIso) {
            this.dayLoadingIso = null;
            this.renderDayView();
          }
          void this.loadDayNutrients(stillActive);
        }, 240);
      })
    );

    this.cleanups.push(
      this.deps.daySync.observeDiaryChanges(() => {
        this.captureDetectedCalorieTarget(scrapeCronometerCalorieTarget(document));
        const outcome = refreshActiveDayViewFromDom();
        if (outcome?.foodsChanged && this.dayLoadingIso === null) {
          void this.loadDayNutrients(outcome.activeDay, { forceFetchDayInfo: true });
        }
      })
    );

    this.cleanups.push(
      this.deps.iconCatalog.onChange(() => {
        this.renderDayView();
      })
    );

    this.updatePinnedUI();
    await this.hydrateFromStorage();

    this.cleanups.push(
      this.deps.storage.onChange((changes) => {
        if (changes.shortcodes) this.shortcodes = (changes.shortcodes.newValue as ShortcodesMap) || {};
        if (changes.mappings) this.mappings = (changes.mappings.newValue as MappingsMap) || {};
        if (changes.drinks) this.drinks = (changes.drinks.newValue as string[]) || [];
        if (changes.endings) this.endings = (changes.endings.newValue as string[]) || [];
        if (changes.exclusions) this.exclusions = (changes.exclusions.newValue as string[]) || [];
        if (changes.sc_pinned !== undefined) this.isPinned = Boolean(changes.sc_pinned.newValue);
        if (changes.sc_position !== undefined) {
          this.position = changes.sc_position.newValue === 'left' ? 'left' : 'right';
        }
        if (changes.sc_width !== undefined) {
          this.width = Number(changes.sc_width.newValue) || 350;
        }
        if (changes.sc_view_mode !== undefined) {
          this.viewMode = changes.sc_view_mode.newValue === 'workbench' ? 'workbench' : 'classic';
          if (this.viewMode === 'workbench') {
            this.ensureSidebarBuilt();
          }
        }
        if (changes.sc_theme !== undefined) {
          this.theme = changes.sc_theme.newValue === 'dark' ? 'dark' : 'light';
        }
        if (changes.sc_workbench_side_open !== undefined) {
          this.workbenchSideOpen = Boolean(changes.sc_workbench_side_open.newValue);
        }
        if (changes.sc_workbench_side_width !== undefined) {
          this.workbenchSideWidth = clampWorkbenchSideWidth(
            Number(changes.sc_workbench_side_width.newValue)
          );
        }
        if (changes.sc_active_tab !== undefined) {
          const nextTab = changes.sc_active_tab.newValue as string;
          if (
            nextTab === 'log' ||
            nextTab === 'manage' ||
            nextTab === 'spreadsheet' ||
            nextTab === 'calendar'
          ) {
            this.activePrimaryTab = nextTab;
            if (this.sidebarEl) this.switchPrimaryTab(nextTab, false);
          }
        }
        if (changes.detail_format !== undefined) {
          this.detailFormat = changes.detail_format.newValue === 'pdf' ? 'pdf' : 'html';
          this.updateDetailFormatUI();
        }
        if (changes.sc_direct_mode !== undefined) {
          this.directMode = Boolean(changes.sc_direct_mode.newValue);
        }
        if (changes.sc_direct_autorefresh !== undefined) {
          this.directAutoRefresh = Boolean(changes.sc_direct_autorefresh.newValue);
        }
        if (changes.sc_only_show_errors !== undefined) {
          this.onlyShowErrorMessages = Boolean(changes.sc_only_show_errors.newValue);
        }
        if (changes.sc_hide_cookie_button !== undefined) {
          this.hideCookiePreferencesButton = Boolean(changes.sc_hide_cookie_button.newValue);
        }
        if (changes.sc_hide_support_button !== undefined) {
          this.hideSupportButton = Boolean(changes.sc_hide_support_button.newValue);
        }
        if (changes.sc_cal_pinned_mode !== undefined) {
          this.calendarPinnedMode =
            changes.sc_cal_pinned_mode.newValue === 'fixed' ? 'fixed' : 'relativeYear';
        }
        if (changes.sc_cal_pinned_year_offset !== undefined) {
          const val = Number(changes.sc_cal_pinned_year_offset.newValue);
          this.calendarPinnedYearOffset = Number.isFinite(val)
            ? Math.max(1, Math.min(20, Math.trunc(val)))
            : 1;
        }
        if (changes.sc_cal_pinned_fixed_month !== undefined) {
          const val = Number(changes.sc_cal_pinned_fixed_month.newValue);
          this.calendarPinnedFixedMonth = Number.isFinite(val)
            ? Math.max(1, Math.min(12, Math.trunc(val)))
            : 1;
        }
        if (changes.sc_cal_pinned_fixed_year !== undefined) {
          const val = Number(changes.sc_cal_pinned_fixed_year.newValue);
          this.calendarPinnedFixedYear = Number.isFinite(val)
            ? Math.max(2020, Math.min(2099, Math.trunc(val)))
            : 2030;
        }
        if (changes.sc_day_view_colors !== undefined) {
          this.dayViewColors = normalizeDayViewColors(changes.sc_day_view_colors.newValue);
        }
        if (changes.sc_day_view_column_widths !== undefined) {
          this.dayViewColumnWidths = normalizeDayViewColumnWidths(
            changes.sc_day_view_column_widths.newValue
          );
        }
        if (changes.sc_day_view_icons !== undefined) {
          this.dayViewIcons = normalizeDayViewIcons(changes.sc_day_view_icons.newValue);
          this.preloadConfiguredLucideIcons();
        }
        if (changes.sc_day_view_nutrients !== undefined) {
          this.dayViewNutrients = normalizeDayViewNutrients(
            changes.sc_day_view_nutrients.newValue
          );
          this.invalidateAndRecomputeNutrients();
        }
        if (changes.sc_day_view_nutrient_group_order !== undefined) {
          this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
            changes.sc_day_view_nutrient_group_order.newValue
          );
          this.invalidateAndRecomputeNutrients();
        }
        if (changes.sc_google_sheets_folder_path !== undefined) {
          this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
            String(changes.sc_google_sheets_folder_path.newValue ?? '')
          );
        }
        if (changes.sc_google_sheets_folder_id !== undefined) {
          const rawId = String(changes.sc_google_sheets_folder_id.newValue ?? '').trim();
          this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(rawId) ? rawId : '';
        }
        if (changes.sc_daily_calorie_target_override !== undefined) {
          this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
            changes.sc_daily_calorie_target_override.newValue,
            null
          );
        }
        if (changes.sc_detected_calorie_target_kcal !== undefined) {
          this.detectedCalorieTargetKcal = normalizeOptionalCalorieTarget(
            changes.sc_detected_calorie_target_kcal.newValue,
            null
          );
        }
        if (changes.sc_excluded_food_sources !== undefined) {
          this.excludedFoodSources = normalizeExcludedFoodSources(
            changes.sc_excluded_food_sources.newValue,
            []
          );
        }
        if (changes.sc_override_diary_chevron !== undefined) {
          this.overrideDiaryChevronToDayView = Boolean(changes.sc_override_diary_chevron.newValue);
          this.syncAllDiaryChevronTooltips();
        }
        if (changes.sc_known_diary_groups !== undefined) {
          this.knownDiaryGroups = this.normalizeKnownGroupList(
            changes.sc_known_diary_groups.newValue
          );
        }
        if (changes.sc_use_cloud_drive !== undefined) {
          this.useCloudDriveExplicit =
            typeof changes.sc_use_cloud_drive.newValue === 'boolean'
              ? changes.sc_use_cloud_drive.newValue
              : null;
        }
        if (changes.sc_cloud_drive_provider !== undefined) {
          const val = changes.sc_cloud_drive_provider.newValue;
          this.cloudDriveProvider = isCloudDriveProvider(val) ? val : '';
        }
        if (changes.sc_cloud_prefs_path !== undefined) {
          const rawPath = String(changes.sc_cloud_prefs_path.newValue ?? '').trim();
          this.cloudPrefsPath = rawPath || DEFAULT_CLOUD_PREFS_PATH;
        }
        if (changes.sc_cloud_export_provider !== undefined) {
          const val = changes.sc_cloud_export_provider.newValue;
          this.cloudExportProvider = isCloudDriveProvider(val) ? val : '';
        }
        if (changes.sc_cloud_export_path !== undefined) {
          this.cloudExportPath = String(changes.sc_cloud_export_path.newValue ?? '').trim();
        }
        if (changes.sc_cloud_import_provider !== undefined) {
          const val = changes.sc_cloud_import_provider.newValue;
          this.cloudImportProvider = isCloudDriveProvider(val) ? val : '';
        }
        if (changes.sc_cloud_import_path !== undefined) {
          this.cloudImportPath = String(changes.sc_cloud_import_path.newValue ?? '').trim();
        }
        if (changes.sc_api_profiles !== undefined) {
          this.apiProfiles = mergeStoredApiProfiles(changes.sc_api_profiles.newValue);
          this.deps.directClient.setApiProfiles(this.apiProfiles);
        }
        this.updatePinnedUI();
        this.renderAllViews();
      })
    );

    this.cleanups.push(
      this.deps.messageBus.onMessage((msg) => {
        if (msg.action === 'toggle_sidebar') {
          if (this.viewMode === 'workbench') {
            this.setWorkbenchSideOpen(!this.workbenchSideOpen);
          } else {
            this.toggleSidebar();
          }
          return { status: 'toggled' };
        }
        return undefined;
      })
    );
  }

  public dispose(): void {
    this.postWatchModeToSniffer(false);
    for (const fn of this.cleanups) fn();
    this.cleanups.length = 0;
    for (const timerId of this.timers) window.clearTimeout(timerId);
    this.timers.clear();
    this.deps.automator.dispose();
    this.deps.directClient.dispose();
    this.deps.workbenchShell.dispose();
    this.deps.preferencesView.dispose();
    this.deps.cloudFileModal.dispose();
    this.deps.calendarPanel.dispose();
    this.deps.dayView.dispose();
    this.deps.dayAddFoodModal.dispose();
    this.deps.dayEditFoodModal.dispose();
    this.deps.dayExerciseModal.dispose();
    this.deps.dayBiometricModal.dispose();
    this.deps.dayNoteModal.dispose();
    this.deps.dayDeleteConfirmModal.dispose();
    this.deps.dayTransferFoodModal.dispose();
    this.deps.dayFoodInspectorModal.dispose();
    this.deps.nutrientBreakdownModal.dispose();
    this.deps.nutrientSpreadsheetView.dispose();
    this.deps.daySync.dispose();
    this.deps.syncQueue.dispose();
    this.deps.foodNutrientCache.dispose();
    this.deps.iconCatalog.dispose();
    this.deps.storage.dispose();
    this.deps.messageBus.dispose();
    this.toggleBtn?.remove();
    this.sidebarEl?.remove();
    this.layoutStyleEl?.remove();
    this.fontLinkEl?.remove();
  }

  private schedule(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  private loadFonts(): void {
    if (this.fontLinkEl) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400&display=swap';
    document.head.appendChild(link);
    this.fontLinkEl = link;
  }

  private async hydrateFromStorage(): Promise<void> {
    const data = await this.deps.storage.get<{
      shortcodes?: ShortcodesMap;
      mappings?: MappingsMap;
      drinks?: string[];
      endings?: string[];
      sc_pinned?: boolean;
      sc_position?: SidebarPosition;
      sc_width?: number;
      sc_view_mode?: ViewMode;
      sc_theme?: ThemeMode;
      sc_workbench_side_open?: boolean;
      sc_workbench_side_width?: number;
      sc_active_tab?: string;
      sc_direct_mode?: boolean;
      sc_direct_autorefresh?: boolean;
      sc_only_show_errors?: boolean;
      sc_hide_cookie_button?: boolean;
      sc_hide_support_button?: boolean;
      sc_cal_pinned_mode?: CalendarPinnedMode;
      sc_cal_pinned_year_offset?: number;
      sc_cal_pinned_fixed_month?: number;
      sc_cal_pinned_fixed_year?: number;
      sc_day_view_colors?: DayViewColorPreferences;
      sc_day_view_column_widths?: DayViewColumnWidths;
      sc_day_view_icons?: DayViewIconPreferences;
      sc_day_view_nutrients?: DayViewNutrientPreferences;
      sc_day_view_nutrient_group_order?: NutrientGroupId[];
      sc_google_sheets_folder_path?: string;
      sc_google_sheets_folder_id?: string;
      sc_daily_calorie_target_override?: number | null;
      sc_detected_calorie_target_kcal?: number | null;
      sc_excluded_food_sources?: string[];
      sc_override_diary_chevron?: boolean;
      sc_known_diary_groups?: string[];
      sc_use_cloud_drive?: boolean;
      sc_cloud_drive_provider?: string;
      sc_cloud_prefs_path?: string;
      sc_cloud_export_provider?: string;
      sc_cloud_export_path?: string;
      sc_cloud_import_provider?: string;
      sc_cloud_import_path?: string;
      sc_api_profiles?: CronometerApiProfiles;
      detail_format?: DetailExportFormat;
      summary_folder_name?: string;
      summary_folder_path?: string;
    }>([
      'shortcodes',
      'mappings',
      'drinks',
      'endings',
      'sc_pinned',
      'sc_position',
      'sc_width',
      'sc_view_mode',
      'sc_theme',
      'sc_workbench_side_open',
      'sc_workbench_side_width',
      'sc_active_tab',
      'sc_direct_mode',
      'sc_direct_autorefresh',
      'sc_only_show_errors',
      'sc_hide_cookie_button',
      'sc_hide_support_button',
      'sc_cal_pinned_mode',
      'sc_cal_pinned_year_offset',
      'sc_cal_pinned_fixed_month',
      'sc_cal_pinned_fixed_year',
      'sc_day_view_colors',
      'sc_day_view_column_widths',
      'sc_day_view_icons',
      'sc_day_view_nutrients',
      'sc_day_view_nutrient_group_order',
      'sc_google_sheets_folder_path',
      'sc_google_sheets_folder_id',
      'sc_daily_calorie_target_override',
      'sc_detected_calorie_target_kcal',
      'sc_excluded_food_sources',
      'sc_override_diary_chevron',
      'sc_known_diary_groups',
      'sc_use_cloud_drive',
      'sc_cloud_drive_provider',
      'sc_cloud_prefs_path',
      'sc_cloud_export_provider',
      'sc_cloud_export_path',
      'sc_cloud_import_provider',
      'sc_cloud_import_path',
      'sc_api_profiles',
      'detail_format',
      'summary_folder_name',
      'summary_folder_path',
    ]);

    this.shortcodes = data.shortcodes || {};
    this.mappings = data.mappings || {};
    this.drinks = Array.isArray(data.drinks) ? data.drinks : [];
    this.endings = Array.isArray(data.endings) ? data.endings : [];
    this.exclusions = await this.deps.storage.loadOrMigrateExclusions();

    this.isPinned = Boolean(data.sc_pinned);
    this.position = data.sc_position === 'left' ? 'left' : 'right';
    this.width = Number(data.sc_width) || 350;
    this.viewMode = data.sc_view_mode === 'workbench' ? 'workbench' : 'classic';
    this.theme = data.sc_theme === 'dark' ? 'dark' : 'light';
    this.workbenchSideOpen =
      data.sc_workbench_side_open !== undefined ? Boolean(data.sc_workbench_side_open) : true;
    this.workbenchSideWidth = clampWorkbenchSideWidth(
      data.sc_workbench_side_width !== undefined
        ? Number(data.sc_workbench_side_width)
        : DEFAULT_WORKBENCH_SIDE_WIDTH
    );
    if (
      data.sc_active_tab === 'log' ||
      data.sc_active_tab === 'manage' ||
      data.sc_active_tab === 'spreadsheet' ||
      data.sc_active_tab === 'calendar'
    ) {
      this.activePrimaryTab = data.sc_active_tab;
    } else {
      this.activePrimaryTab = 'log';
    }
    this.directMode = Boolean(data.sc_direct_mode);
    this.directAutoRefresh =
      data.sc_direct_autorefresh !== undefined ? Boolean(data.sc_direct_autorefresh) : true;
    this.onlyShowErrorMessages = Boolean(data.sc_only_show_errors);
    this.hideCookiePreferencesButton =
      data.sc_hide_cookie_button !== undefined ? Boolean(data.sc_hide_cookie_button) : true;
    this.hideSupportButton =
      data.sc_hide_support_button !== undefined ? Boolean(data.sc_hide_support_button) : true;
    this.calendarPinnedMode = data.sc_cal_pinned_mode === 'fixed' ? 'fixed' : 'relativeYear';
    this.calendarPinnedYearOffset =
      data.sc_cal_pinned_year_offset !== undefined && Number.isFinite(Number(data.sc_cal_pinned_year_offset))
        ? Math.max(1, Math.min(20, Math.trunc(Number(data.sc_cal_pinned_year_offset))))
        : 1;
    this.calendarPinnedFixedMonth =
      data.sc_cal_pinned_fixed_month !== undefined && Number.isFinite(Number(data.sc_cal_pinned_fixed_month))
        ? Math.max(1, Math.min(12, Math.trunc(Number(data.sc_cal_pinned_fixed_month))))
        : 1;
    this.calendarPinnedFixedYear =
      data.sc_cal_pinned_fixed_year !== undefined && Number.isFinite(Number(data.sc_cal_pinned_fixed_year))
        ? Math.max(2020, Math.min(2099, Math.trunc(Number(data.sc_cal_pinned_fixed_year))))
        : 2030;
    this.dayViewColors = normalizeDayViewColors(data.sc_day_view_colors);
    this.dayViewColumnWidths = normalizeDayViewColumnWidths(data.sc_day_view_column_widths);
    this.dayViewIcons = normalizeDayViewIcons(data.sc_day_view_icons);
    this.dayViewNutrients = normalizeDayViewNutrients(data.sc_day_view_nutrients);
    this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
      data.sc_day_view_nutrient_group_order
    );
    this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
      typeof data.sc_google_sheets_folder_path === 'string' ? data.sc_google_sheets_folder_path : ''
    );
    const storedFolderId =
      typeof data.sc_google_sheets_folder_id === 'string'
        ? data.sc_google_sheets_folder_id.trim()
        : '';
    this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(storedFolderId)
      ? storedFolderId
      : '';
    this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
      data.sc_daily_calorie_target_override,
      null
    );
    this.detectedCalorieTargetKcal = normalizeOptionalCalorieTarget(
      data.sc_detected_calorie_target_kcal,
      null
    );
    this.excludedFoodSources = normalizeExcludedFoodSources(data.sc_excluded_food_sources, []);
    this.overrideDiaryChevronToDayView =
      data.sc_override_diary_chevron !== undefined ? Boolean(data.sc_override_diary_chevron) : true;
    this.syncAllDiaryChevronTooltips();
    this.knownDiaryGroups = this.normalizeKnownGroupList(data.sc_known_diary_groups);
    this.captureKnownDiaryGroups(scrapeDomMealGroupNames(document), false);
    this.captureDetectedCalorieTarget(scrapeCronometerCalorieTarget(document), false);
    this.preloadConfiguredLucideIcons();
    this.useCloudDriveExplicit =
      typeof data.sc_use_cloud_drive === 'boolean' ? data.sc_use_cloud_drive : null;
    this.cloudDriveProvider = isCloudDriveProvider(data.sc_cloud_drive_provider)
      ? data.sc_cloud_drive_provider
      : '';
    this.cloudPrefsPath =
      typeof data.sc_cloud_prefs_path === 'string' && data.sc_cloud_prefs_path.trim()
        ? data.sc_cloud_prefs_path.trim()
        : DEFAULT_CLOUD_PREFS_PATH;
    this.cloudExportProvider = isCloudDriveProvider(data.sc_cloud_export_provider)
      ? data.sc_cloud_export_provider
      : this.cloudDriveProvider;
    this.cloudExportPath =
      typeof data.sc_cloud_export_path === 'string' && data.sc_cloud_export_path.trim()
        ? data.sc_cloud_export_path.trim()
        : '';
    this.cloudImportProvider = isCloudDriveProvider(data.sc_cloud_import_provider)
      ? data.sc_cloud_import_provider
      : '';
    this.cloudImportPath =
      typeof data.sc_cloud_import_path === 'string' && data.sc_cloud_import_path.trim()
        ? data.sc_cloud_import_path.trim()
        : '';
    this.apiProfiles = mergeStoredApiProfiles(data.sc_api_profiles);
    this.deps.directClient.setApiProfiles(this.apiProfiles);
    this.detailFormat = data.detail_format === 'pdf' ? 'pdf' : 'html';
    if (data.summary_folder_name) this.summaryFolderName = data.summary_folder_name;
    if (data.summary_folder_path) this.summaryFolderPath = sanitizeSummaryPath(data.summary_folder_path);

    // Check both legacy CronometerSummaryFolderDB and CronometerCompanionDB so saved folders stay intact
    const [legacyRecord, modernHandle] = await Promise.all([
      this.deps.folderStore.getLegacySummaryFolder(),
      this.deps.folderStore.getHandle(SUMMARY_FOLDER_KEY),
    ]);
    const resolvedHandle = modernHandle ?? legacyRecord.handle;
    if (resolvedHandle) {
      this.summaryFolderHandle = resolvedHandle;
      this.summaryFolderName = resolvedHandle.name || this.summaryFolderName;
      if (!modernHandle) {
        void this.deps.folderStore.saveHandle(SUMMARY_FOLDER_KEY, resolvedHandle);
      }
    }
    if (legacyRecord.path && !this.summaryFolderPath) {
      this.summaryFolderPath = sanitizeSummaryPath(legacyRecord.path);
    }

    if (this.viewMode === 'workbench') {
      this.ensureSidebarBuilt();
      this.switchPrimaryTab(this.activePrimaryTab, false);
    }

    this.updatePinnedUI();
    this.updateDetailFormatUI();
    this.updateSummaryFolderUI();
    this.renderAllViews();
    void this.refreshH2BridgeStatus(false);
    void this.refreshNutrientCacheCount();
  }

  private createToggleButton(): void {
    const btn = document.createElement('button');
    btn.id = 'cronometer-sc-toggle';
    btn.type = 'button';
    btn.title = 'Toggle Cronometer Shortcodes';
    btn.textContent = '⌨️';
    Object.assign(btn.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      width: '48px',
      height: '48px',
      borderRadius: '50%',
      backgroundColor: '#4caf50',
      color: 'white',
      border: 'none',
      boxShadow: '0 4px 10px rgba(0,0,0,0.25)',
      fontSize: '22px',
      cursor: 'pointer',
      zIndex: '999999',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      transition: 'transform 0.2s ease',
    });

    btn.addEventListener('mouseenter', () => {
      btn.style.transform = 'scale(1.08)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.transform = 'scale(1)';
    });
    btn.addEventListener('click', () => this.toggleSidebar());
    document.body.appendChild(btn);
    this.toggleBtn = btn;
  }

  private ensureSidebarBuilt(): void {
    if (this.sidebarEl) return;

    const sidebar = document.createElement('div');
    sidebar.id = 'cronometer-sc-sidebar';
    sidebar.dataset.isOpen = 'false';
    Object.assign(sidebar.style, {
      position: 'fixed',
      top: '0',
      width: `${this.width}px`,
      height: '100%',
      backgroundColor: '#1e293b',
      color: '#f8fafc',
      boxShadow: '-4px 0 20px rgba(0,0,0,0.3)',
      zIndex: '999998',
      transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
      display: 'flex',
      flexDirection: 'column',
      fontFamily: "'Inter', sans-serif",
      transform: this.position === 'left' ? 'translateX(-150%)' : 'translateX(150%)',
    });

    sidebar.innerHTML = buildCronometerSidebarHtml();
    document.body.appendChild(sidebar);
    this.sidebarEl = sidebar;

    const calendarHost = sidebar.querySelector<HTMLElement>('#cronometer-sc-tab-calendar');
    if (calendarHost) {
      this.deps.calendarPanel.mount(calendarHost, {
        onSelectDate: (date) => {
          void this.openDayTab(date);
        },
      });
    }

    this.bindSidebarEvents(sidebar);
    this.updatePinnedUI();
    this.updateDetailFormatUI();
    this.updateSummaryFolderUI();
    this.renderAllViews();
  }

  private bindSidebarEvents(el: HTMLDivElement): void {
    const on = <K extends keyof HTMLElementEventMap>(
      selector: string,
      event: K,
      handler: (ev: HTMLElementEventMap[K]) => void
    ): void => {
      el.querySelector<HTMLElement>(selector)?.addEventListener(event, handler);
    };

    on('#cronometer-sc-close', 'click', () => this.toggleSidebar());
    on('#cronometer-sc-workbench-collapse', 'click', () => this.setWorkbenchSideOpen(false));
    on('#cronometer-sc-pin', 'click', () => {
      this.isPinned = !this.isPinned;
      void this.deps.storage.set({ sc_pinned: this.isPinned });
      this.updatePinnedUI();
    });
    on('#cronometer-sc-position', 'click', () => {
      this.position = this.position === 'right' ? 'left' : 'right';
      void this.deps.storage.set({ sc_position: this.position });
      this.updatePinnedUI();
    });

    this.bindResizeHandle(el);

    // Primary tabs
    const primaryTabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];
    for (const tab of primaryTabs) {
      on(`#cronometer-sc-tabbtn-${tab}`, 'click', () => this.switchPrimaryTab(tab));
    }

    // Secondary tabs (Spreadsheet output section)
    const secTabs: SecondaryTabId[] = ['mappings', 'drinks', 'endings', 'water', 'summary'];
    for (const tab of secTabs) {
      on(`#cronometer-sc-tabbtn-${tab}`, 'click', () => this.switchSecondaryTab(tab));
    }

    // Tab 1: Log Food
    on('#cronometer-sc-log-btn', 'click', () => void this.executeCommandInput());
    on('#cronometer-sc-input', 'input', () => this.renderGlossary());
    on('#cronometer-sc-input', 'keydown', (ev) => {
      if ((ev as KeyboardEvent).key === 'Enter') {
        void this.executeCommandInput();
      }
    });

    // Tab 2: Manage Shortcodes (exact-match lookahead + live list filtering)
    on('#cronometer-sc-form-save', 'click', () => void this.submitShortcodeForm());
    on('#cronometer-sc-form-cancel', 'click', () => this.resetShortcodeForm());
    on('#cronometer-sc-form-code', 'input', () => this.updateShortcodeLookahead());
    on('#cronometer-sc-form-name', 'input', () => this.renderManageList());

    // Secondary CRUD tabs: Mappings, Drinks, Endings (lookahead + live filtering)
    on('#cronometer-sc-mapping-save', 'click', () => void this.submitMappingForm());
    on('#cronometer-sc-mapping-cancel', 'click', () => this.resetMappingForm());
    on('#cronometer-sc-mapping-source', 'input', () => this.updateMappingLookahead());

    on('#cronometer-sc-drink-save', 'click', () => void this.submitDrinkForm());
    on('#cronometer-sc-drink-cancel', 'click', () => this.resetDrinkForm());
    on('#cronometer-sc-drink-name', 'input', () => this.updateDrinkLookahead());

    on('#cronometer-sc-ending-save', 'click', () => void this.submitEndingForm());
    on('#cronometer-sc-ending-cancel', 'click', () => this.resetEndingForm());
    on('#cronometer-sc-ending-name', 'input', () => this.updateEndingLookahead());

    // Water Adjustment tab
    on('#cronometer-sc-btn-generate-water', 'click', () => void this.runWaterSummary());
    on('#cronometer-sc-btn-copy-water', 'click', () => {
      const textarea = this.sidebarEl?.querySelector<HTMLTextAreaElement>(
        '#cronometer-sc-water-textarea'
      );
      if (textarea) {
        void this.writeClipboardText(textarea.value, textarea);
        this.showToast('Water summary copied to clipboard!', 'success', 1000, '160px');
      }
    });
    on('#cronometer-sc-water-input', 'input', () => this.updateWaterDifferenceUI());
    on('#cronometer-sc-water-input', 'keydown', (ev) => {
      if ((ev as KeyboardEvent).key === 'Enter') {
        ev.preventDefault();
        const logBtn = this.sidebarEl?.querySelector<HTMLButtonElement>(
          '#cronometer-sc-btn-log-water'
        );
        if (logBtn && logBtn.style.display !== 'none') {
          logBtn.click();
        }
      }
    });
    on('#cronometer-sc-btn-log-water', 'click', () => void this.logWaterAdjustment());

    // Generate Summary tab
    on('#cronometer-sc-btn-generate-summary', 'click', () => void this.runDiarySummary(false));
    on('#cronometer-sc-btn-folder-summary', 'click', () => void this.pickSummaryFolder());
    on('#cronometer-sc-btn-write-summary', 'click', () => void this.runDiarySummary(true));
    on('#cronometer-sc-fmt-html', 'click', () => this.setDetailFormat('html'));
    on('#cronometer-sc-fmt-pdf', 'click', () => this.setDetailFormat('pdf'));
    on('#cronometer-sc-btn-copy-summary', 'click', () => {
      const textarea = this.sidebarEl?.querySelector<HTMLTextAreaElement>(
        '#cronometer-sc-summary-textarea'
      );
      if (textarea) {
        void this.writeClipboardText(textarea.value, textarea);
        this.showToast('Summary copied to clipboard!', 'success');
      }
    });
    on('#cronometer-sc-summary-folder-info', 'click', () => this.toggleFolderLabelEditor(true));
    on('#cronometer-sc-summary-path-cancel', 'click', () => this.toggleFolderLabelEditor(false));
    on('#cronometer-sc-summary-path-save', 'click', () => void this.saveCustomFolderLabel());
    on('#cronometer-sc-summary-path-input', 'keydown', (ev) => {
      const key = (ev as KeyboardEvent).key;
      if (key === 'Enter') {
        ev.preventDefault();
        void this.saveCustomFolderLabel();
      } else if (key === 'Escape') {
        this.toggleFolderLabelEditor(false);
      }
    });
  }

  private bindResizeHandle(sidebar: HTMLDivElement): void {
    const resizer = sidebar.querySelector<HTMLElement>('#cronometer-sc-resizer');
    if (!resizer) return;

    let isResizing = false;
    let resizeStartX = 0;
    let resizeStartWidth = 350;

    const onMove = (ev: MouseEvent): void => {
      if (!isResizing) return;
      if (this.viewMode === 'workbench') {
        const delta = ev.clientX - resizeStartX;
        this.workbenchSideWidth = clampWorkbenchSideWidth(resizeStartWidth + delta);
        this.updatePinnedUI();
        return;
      }

      const delta =
        this.position === 'left' ? ev.clientX - resizeStartX : resizeStartX - ev.clientX;
      const newWidth = Math.max(200, Math.min(800, resizeStartWidth + delta));
      this.width = newWidth;
      sidebar.style.width = `${newWidth}px`;
      if (this.isPinned) {
        document.body.style.marginLeft = this.position === 'left' ? `${newWidth}px` : '0px';
        document.body.style.marginRight = this.position === 'right' ? `${newWidth}px` : '0px';
      }
    };

    const onUp = (): void => {
      if (!isResizing) return;
      isResizing = false;
      document.body.style.cursor = '';
      if (this.viewMode === 'workbench') {
        const finalWidth = clampWorkbenchSideWidth(
          parseInt(getComputedStyle(sidebar).width, 10) || DEFAULT_WORKBENCH_SIDE_WIDTH
        );
        this.workbenchSideWidth = finalWidth;
        void this.deps.storage
          .set({ sc_workbench_side_width: finalWidth })
          .finally(() => this.updatePinnedUI());
        return;
      }

      const finalWidth = parseInt(getComputedStyle(sidebar).width, 10) || 350;
      this.width = finalWidth;
      void this.deps.storage.set({ sc_width: finalWidth }).finally(() => this.updatePinnedUI());
    };

    resizer.addEventListener('mousedown', (ev) => {
      isResizing = true;
      resizeStartX = ev.clientX;
      resizeStartWidth =
        parseInt(getComputedStyle(sidebar).width, 10) ||
        (this.viewMode === 'workbench' ? this.workbenchSideWidth : this.width);
      document.body.style.cursor = 'col-resize';
      if (this.isPinned && this.viewMode === 'classic') {
        document.body.style.transition = 'none';
      }
    });

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    this.cleanups.push(() => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    });
  }

  private toggleViewMode(): void {
    this.viewMode = this.viewMode === 'workbench' ? 'classic' : 'workbench';
    void this.deps.storage.set({ sc_view_mode: this.viewMode });

    if (this.viewMode === 'workbench') {
      this.ensureSidebarBuilt();
      this.switchPrimaryTab(this.activePrimaryTab, false);
    }

    this.updatePinnedUI();
  }

  private toggleTheme(): void {
    this.theme = this.theme === 'light' ? 'dark' : 'light';
    void this.deps.storage.set({ sc_theme: this.theme });
    this.deps.preferencesView.resetDraft(this.getCurrentUserPreferences());
    this.deps.dayAddFoodModal.setTheme(this.theme);
    this.deps.dayEditFoodModal.setTheme(this.theme);
    this.deps.dayExerciseModal.setTheme(this.theme);
    this.deps.dayBiometricModal.setTheme(this.theme);
    this.deps.dayNoteModal.setTheme(this.theme);
    this.deps.dayDeleteConfirmModal.setTheme(this.theme);
    this.deps.dayTransferFoodModal.setTheme(this.theme);
    this.deps.dayFoodInspectorModal.setTheme(this.theme);
    this.updatePinnedUI();
  }

  private syncDiaryChevronTooltip(chevron: HTMLElement): void {
    if (this.overrideDiaryChevronToDayView) {
      if (chevron.dataset.scOrigTitle === undefined) {
        chevron.dataset.scOrigTitle = chevron.getAttribute('title') ?? '';
      }
      chevron.title = 'Open in Day View tab';
    } else if (chevron.dataset.scOrigTitle !== undefined) {
      const orig = chevron.dataset.scOrigTitle;
      if (orig) {
        chevron.setAttribute('title', orig);
      } else {
        chevron.removeAttribute('title');
      }
      delete chevron.dataset.scOrigTitle;
    }
  }

  private syncAllDiaryChevronTooltips(): void {
    for (const el of Array.from(
      document.querySelectorAll<HTMLElement>('i.icon-chevron-down.jungle-green.cursor-pointer')
    )) {
      if (findCronometerDiaryTopBarChevron(el)) {
        this.syncDiaryChevronTooltip(el);
      }
    }
  }

  private restoreAllDiaryChevronTooltips(): void {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-sc-orig-title]'))) {
      const orig = el.dataset.scOrigTitle ?? '';
      if (orig) {
        el.setAttribute('title', orig);
      } else {
        el.removeAttribute('title');
      }
      delete el.dataset.scOrigTitle;
    }
  }

  private getLocalExtensionOrigin(): string | null {
    const id = getChromeApi()?.runtime?.id;
    return id ? `chrome-extension://${id}` : null;
  }

  private getEffectiveCloudDriveState(): {
    canUseCloudDrive: boolean;
    effectiveUseCloudDrive: boolean;
  } {
    const available = this.h2Status.connected ? this.h2Status.connectedCloudDrives : [];
    return resolveCloudDriveEnabledState(available, this.useCloudDriveExplicit);
  }

  private resolveSelectedCloudProvider(
    preferred?: CloudDriveProvider | ''
  ): CloudDriveProvider | '' {
    const available = this.h2Status.connected ? this.h2Status.connectedCloudDrives : [];
    if (available.length === 0) return '';
    if (preferred && available.includes(preferred)) return preferred;
    if (this.cloudDriveProvider && available.includes(this.cloudDriveProvider)) {
      return this.cloudDriveProvider;
    }
    return available[0];
  }

  private getCurrentUserPreferences(): UserPreferences {
    const { effectiveUseCloudDrive } = this.getEffectiveCloudDriveState();
    return {
      directMode: this.directMode,
      directAutoRefresh: this.directAutoRefresh,
      onlyShowErrorMessages: this.onlyShowErrorMessages,
      theme: this.theme,
      useCloudDrive: effectiveUseCloudDrive,
      cloudDriveProvider: this.resolveSelectedCloudProvider(),
      cloudPrefsPath: this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH,
      hideCookiePreferencesButton: this.hideCookiePreferencesButton,
      hideSupportButton: this.hideSupportButton,
      calendarPinnedMode: this.calendarPinnedMode,
      calendarPinnedYearOffset: this.calendarPinnedYearOffset,
      calendarPinnedFixedMonth: this.calendarPinnedFixedMonth,
      calendarPinnedFixedYear: this.calendarPinnedFixedYear,
      dayViewColors: normalizeDayViewColors(this.dayViewColors),
      dayViewColumnWidths: normalizeDayViewColumnWidths(this.dayViewColumnWidths),
      dayViewIcons: normalizeDayViewIcons(this.dayViewIcons),
      dayViewNutrients: normalizeDayViewNutrients(this.dayViewNutrients),
      dayViewNutrientGroupOrder: normalizeNutrientGroupOrder(this.dayViewNutrientGroupOrder),
      googleSheetsExportFolderPath: this.googleSheetsExportFolderPath,
      googleSheetsExportFolderId: this.googleSheetsExportFolderId,
      dailyCalorieTargetOverride: this.dailyCalorieTargetOverride,
      excludedFoodSources: normalizeExcludedFoodSources(this.excludedFoodSources, []),
      overrideDiaryChevronToDayView: this.overrideDiaryChevronToDayView,
    };
  }

  private normalizeKnownGroupList(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      if (typeof entry !== 'string') continue;
      const trimmed = entry.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
    }
    return out;
  }

  private captureKnownDiaryGroups(
    rawGroups: readonly string[] | undefined,
    rerender = true
  ): void {
    const normalized = this.normalizeKnownGroupList(rawGroups);
    if (normalized.length === 0) return;
    const unchanged =
      normalized.length === this.knownDiaryGroups.length &&
      normalized.every((g, i) => g === this.knownDiaryGroups[i]);
    if (unchanged) return;
    this.knownDiaryGroups = normalized;
    void this.deps.storage.set({ sc_known_diary_groups: this.knownDiaryGroups });
    if (rerender) {
      this.renderDayView();
    }
  }

  private captureDetectedCalorieTarget(
    rawKcal: number | null | undefined,
    rerender = true
  ): void {
    const normalized = normalizeOptionalCalorieTarget(rawKcal, null);
    if (normalized === null || normalized === this.detectedCalorieTargetKcal) return;
    this.detectedCalorieTargetKcal = normalized;
    void this.deps.storage.set({ sc_detected_calorie_target_kcal: normalized });
    if (rerender) {
      this.renderDayView();
      this.renderPreferencesView();
    }
  }

  private resolveEffectiveCalorieTarget(snapshot: DayDiarySnapshot | null): {
    targetKcal: number | null;
    isOverride: boolean;
  } {
    if (this.dailyCalorieTargetOverride !== null) {
      return { targetKcal: this.dailyCalorieTargetOverride, isOverride: true };
    }
    const liveTarget = normalizeOptionalCalorieTarget(snapshot?.calorieTargetKcal, null);
    if (liveTarget !== null) {
      return { targetKcal: liveTarget, isOverride: false };
    }
    return { targetKcal: this.detectedCalorieTargetKcal, isOverride: false };
  }

  /** Lazily loads bundled Lucide SVGs (and any CDN-only SVGs) referenced by active Day View icon settings. */
  private preloadConfiguredLucideIcons(): void {
    const names = new Set<string>();
    const specs = [
      this.dayViewIcons.defaults.food,
      this.dayViewIcons.defaults.exercise,
      this.dayViewIcons.defaults.biometric,
      this.dayViewIcons.defaults.note,
      ...this.dayViewIcons.rules.map((r) => r.icon),
    ];
    for (const spec of specs) {
      if (spec.kind === 'lucide' && !BUILTIN_LUCIDE_INNER_SVGS[spec.value]) {
        names.add(spec.value);
      }
    }
    if (names.size === 0) return;

    void this.deps.iconCatalog.ensureLucideLoaded().then(() => {
      for (const iconName of names) {
        if (!this.deps.iconCatalog.getLucideInnerSvg(iconName)) {
          void this.deps.iconCatalog.ensureLucideSvg(iconName);
        }
      }
    });
  }

  private ensureWorkbenchView(): void {
    if (this.viewMode !== 'workbench') {
      this.viewMode = 'workbench';
      void this.deps.storage.set({ sc_view_mode: 'workbench' });
      this.ensureSidebarBuilt();
      this.switchPrimaryTab(this.activePrimaryTab, false);
    }
  }

  private openPreferencesTab(subTab: PreferencesSubTabId = 'general'): void {
    this.ensureWorkbenchView();
    this.activePreferencesSubTab = subTab;
    const next = openMainTabState(this.openMainTabs, 'preferences');
    this.openMainTabs = next.openMainTabs;
    this.activeMainTab = next.activeMainTab;
    this.deps.preferencesView.resetDraft(this.getCurrentUserPreferences());
    this.updatePinnedUI();
    void this.refreshH2BridgeStatus(false);
  }

  private openDefineIconForEntry(entryName: string): void {
    const trimmed = entryName.trim();
    if (!trimmed) return;
    this.openPreferencesTab('icons');
    this.deps.preferencesView.openIconRuleForEntry?.(trimmed, this.getCurrentUserPreferences());
  }

  private openCronometerPageTab(): void {
    this.ensureWorkbenchView();
    const next = openMainTabState(this.openMainTabs, 'cronometer');
    this.openMainTabs = next.openMainTabs;
    this.activeMainTab = next.activeMainTab;
    this.updatePinnedUI();
  }

  private openDayTab(date: CalendarDate): Promise<void> {
    this.ensureWorkbenchView();
    const tabId = toDayMainTabId(date);
    const next = openMainTabState(this.openMainTabs, tabId);
    this.openMainTabs = next.openMainTabs;
    this.activeMainTab = next.activeMainTab;
    this.deps.calendarPanel.setSelectedDate(date);
    this.updatePinnedUI();
    return this.syncAndLoadDayTab(date);
  }

  private async syncAndLoadDayTab(
    date: CalendarDate,
    options: { forceFetchDayInfo?: boolean } = {}
  ): Promise<void> {
    const iso = toIsoDateKey(date);
    const seq = ++this.daySyncSeq;
    this.dayLoadingIso = iso;
    this.renderDayView();

    try {
      const snapshot = await this.deps.daySync.syncAndReadDay(date);
      if (seq !== this.daySyncSeq) return;
      this.daySnapshots.set(iso, snapshot);
      this.captureKnownDiaryGroups(snapshot.groups, false);
      this.captureDetectedCalorieTarget(snapshot.calorieTargetKcal, false);
    } catch (err) {
      if (seq !== this.daySyncSeq) return;
      const message = err instanceof Error ? err.message : String(err);
      this.showToast(`Could not sync Cronometer date: ${message}`, 'error', 4000);
    } finally {
      if (seq === this.daySyncSeq) {
        this.dayLoadingIso = null;
        this.renderDayView();
        this.deps.workbenchShell.render(this.getLayoutState());
        void this.loadDayNutrients(date, { forceFetchDayInfo: options.forceFetchDayInfo });
      }
    }
  }

  private async refreshNutrientCacheCount(): Promise<void> {
    try {
      this.nutrientCacheCount = await this.deps.foodNutrientCache.count();
      this.renderPreferencesView();
    } catch {
      // Non-fatal cache count lookup
    }
  }

  private invalidateAndRecomputeNutrients(): void {
    this.dayNutrientsMap.clear();
    const activeDay = parseDayMainTabId(this.activeMainTab);
    const activeSheet = parseNutrientSheetMainTabId(this.activeMainTab);
    if (activeDay) {
      void this.loadDayNutrients(activeDay);
    } else if (activeSheet) {
      void this.loadDayNutrients(activeSheet.date);
    }
    this.renderNutrientSpreadsheetView();
  }

  private openNutrientBreakdownModal(
    isoDate: string,
    groupId: NutrientGroupId,
    nutrientKey?: string,
    selectionContext?: DayViewNutrientSelectionContext
  ): void {
    const date = parseIsoDateKey(isoDate);
    if (!date) return;
    const servings = selectionContext
      ? selectionContext.servings
      : (this.deps.daySync.getCapturedServings(isoDate) ?? []);
    const profiles = this.dayNutrientProfiles.get(isoDate) ?? new Map<number, CachedFoodNutrientProfile>();
    this.deps.nutrientBreakdownModal.open({
      date,
      groupId,
      initialNutrientKey: nutrientKey,
      servings,
      profilesById: profiles,
      nutrientPrefs: this.dayViewNutrients,
      groupOrder: this.dayViewNutrientGroupOrder,
      selectionLabel: selectionContext?.label,
      theme: this.theme,
      onOpenSpreadsheet: ({ date: targetDate, scope, focusNutrientKey, mode }) => {
        this.openNutrientSpreadsheetTab(
          targetDate,
          scope,
          focusNutrientKey,
          mode,
          selectionContext
        );
      },
      onCreateGoogleSheet: (req) => this.createGoogleSheetFromWorkbook(req),
    });
  }

  private formatOptimisticTime(hour: number | null, minute: number | null): string {
    if (hour === null || minute === null || !Number.isFinite(hour) || !Number.isFinite(minute)) {
      return '';
    }
    return `${String(Math.max(0, Math.min(23, Math.trunc(hour)))).padStart(2, '0')}:${String(
      Math.max(0, Math.min(59, Math.trunc(minute)))
    ).padStart(2, '0')}`;
  }

  private parseAmountLabelParts(
    label: string,
    fallbackQuantity: number
  ): { weight: number | null; weightType: string } {
    const trimmed = String(label || '').trim();
    const match = trimmed.match(/^(-?\d+(?:[.,]\d+)?)\s*(.*)$/);
    if (match) {
      const num = Number.parseFloat(match[1].replace(/,/g, ''));
      if (Number.isFinite(num)) {
        return { weight: num, weightType: match[2].trim() || 'g' };
      }
    }
    return {
      weight: Number.isFinite(fallbackQuantity) ? fallbackQuantity : null,
      weightType: 'g',
    };
  }

  private buildEmptyDaySnapshot(isoDate: string): DayDiarySnapshot {
    return {
      isoDate,
      date: parseIsoDateKey(isoDate) ?? fromLocalJsDate(new Date()),
      groups: [...this.knownDiaryGroups],
      foods: [],
      notes: [],
      foodCount: 0,
      exerciseCount: 0,
      biometricCount: 0,
      noteCount: 0,
      totalWeightGrams: 0,
      hasGramEquivalentWeight: false,
      totalCalories: 0,
      exerciseCalories: 0,
      netCalories: 0,
      calorieType: 'kcal',
      calorieTargetKcal: this.detectedCalorieTargetKcal,
      macros: {
        fatPercent: '0%',
        carbsPercent: '0%',
        proteinPercent: '0%',
        saturatedFat: '0g',
      },
      syncedAtIso: new Date().toISOString(),
    };
  }

  /**
   * Commits an optimistic Day View snapshot + servings update immediately in memory,
   * recalculates macros and all 87 nutrients synchronously, and updates the UI (<5 ms).
   */
  private commitOptimisticDayState(
    isoDate: string,
    nextSnapshot: DayDiarySnapshot,
    nextServings: DayServingRef[],
    extraProfiles?: readonly (CachedFoodNutrientProfile | null | undefined)[]
  ): void {
    this.deps.daySync.setCapturedServings(isoDate, nextServings);

    let profiles = this.dayNutrientProfiles.get(isoDate);
    if (!profiles) {
      profiles = new Map<number, CachedFoodNutrientProfile>();
      this.dayNutrientProfiles.set(isoDate, profiles);
    }
    if (extraProfiles) {
      for (const p of extraProfiles) {
        if (p) {
          profiles.set(p.foodId, p);
        }
      }
    }

    const recomputedMacros = computeMacrosFromServings(nextServings, profiles);
    const snapshotWithMacros: DayDiarySnapshot = recomputedMacros
      ? { ...nextSnapshot, macros: recomputedMacros }
      : nextSnapshot;
    this.daySnapshots.set(isoDate, snapshotWithMacros);

    const computation = computeDayNutrientSummary(
      nextServings,
      profiles,
      this.dayViewNutrients,
      this.dayViewNutrientGroupOrder
    );
    this.dayNutrientsMap.set(isoDate, {
      loading: false,
      computation,
    });

    this.renderDayView();
    this.renderNutrientSpreadsheetView();
    this.deps.workbenchShell.render(this.getLayoutState());
  }

  /** Replaces a temporary `__pending_*` serving ID in the cached servings array once Cronometer confirms the real ID. */
  private replaceTempServingIdInCache(
    isoDate: string,
    tempServingId: string,
    realServingId: string
  ): void {
    const current = this.deps.daySync.getCapturedServings(isoDate);
    if (!current) return;
    let changed = false;
    const next = current.map((s) => {
      if (s.servingId === tempServingId) {
        changed = true;
        return { ...s, servingId: realServingId };
      }
      return s;
    });
    if (changed) {
      this.deps.daySync.setCapturedServings(isoDate, next);
    }
  }

  /** Replaces a temporary `__pending_*` note ID in the cached notes array once Cronometer confirms the real ID. */
  private replaceTempNoteIdInCache(
    isoDate: string,
    tempNoteId: string,
    realEntryId: string
  ): void {
    const current = this.deps.daySync.getCapturedNotes(isoDate);
    if (!current) return;
    let changed = false;
    const next = current.map((n) => {
      if (n.entryId === tempNoteId) {
        changed = true;
        return { ...n, entryId: realEntryId };
      }
      return n;
    });
    if (changed) {
      this.deps.daySync.setCapturedNotes(isoDate, next);
    }
  }

  /** Replaces a temporary `__pending_*` exercise ID in the cached exercises array once Cronometer confirms the real ID. */
  private replaceTempExerciseIdInCache(
    isoDate: string,
    tempExerciseId: string,
    realEntryId: string
  ): void {
    const current = this.deps.daySync.getCapturedExercises(isoDate);
    if (!current) return;
    let changed = false;
    const next = current.map((ex) => {
      if (ex.entryId === tempExerciseId) {
        changed = true;
        return { ...ex, entryId: realEntryId };
      }
      return ex;
    });
    if (changed) {
      this.deps.daySync.setCapturedExercises(isoDate, next);
    }
  }

  /** Replaces a temporary `__pending_*` biometric ID in the cached biometrics array once Cronometer confirms the real ID. */
  private replaceTempBiometricIdInCache(
    isoDate: string,
    tempBiometricId: string,
    realEntryId: string
  ): void {
    const current = this.deps.daySync.getCapturedBiometrics(isoDate);
    if (!current) return;
    let changed = false;
    const next = current.map((bio) => {
      if (bio.entryId === tempBiometricId) {
        changed = true;
        return { ...bio, entryId: realEntryId };
      }
      return bio;
    });
    if (changed) {
      this.deps.daySync.setCapturedBiometrics(isoDate, next);
    }
  }

  /** Lazily loads and caches Cronometer's biometric metric forest for catalog/unit lookups. */
  private async ensureBiometricCatalogLoaded(): Promise<BiometricCatalogData | null> {
    if (this.biometricCatalogCache) return this.biometricCatalogCache;
    try {
      const catalog = await this.deps.directClient.fetchBiometricCatalog();
      if (catalog) {
        this.biometricCatalogCache = catalog;
      }
      return catalog;
    } catch {
      return null;
    }
  }

  /** Finds the most recent known user body weight (lbs) across cached exercise entries for MET calorie estimation. */
  private resolveDefaultExerciseWeightLbs(isoDate: string): number {
    const localExercises = this.deps.daySync.getCapturedExercises(isoDate) ?? [];
    for (const ex of localExercises) {
      if (Number.isFinite(ex.weight) && ex.weight > 0) {
        this.lastKnownWeightLbs = ex.weight;
        return ex.weight;
      }
    }
    if (this.lastKnownWeightLbs > 0) {
      return this.lastKnownWeightLbs;
    }
    for (const key of this.daySnapshots.keys()) {
      const exList = this.deps.daySync.getCapturedExercises(key) ?? [];
      for (const ex of exList) {
        if (Number.isFinite(ex.weight) && ex.weight > 0) {
          this.lastKnownWeightLbs = ex.weight;
          return ex.weight;
        }
      }
    }
    return 0;
  }

  /**
   * Coalesced background reconciliation executed once the `DaySyncQueue` drains:
   * refreshes Cronometer's live diary silently (at most once per touched date) and
   * reconciles authoritative servings, exercises, notes, and nutrients without flashing loading banners.
   */
  private async reconcileDatesAfterQueueDrain(touchedDates: CalendarDate[]): Promise<void> {
    const liveParts = parseYyyyMmDdParts(getCronometerPageDateStr());

    for (const date of touchedDates) {
      const iso = toIsoDateKey(date);
      if (this.deps.syncQueue.hasPendingWork(iso)) continue;

      const onSamePageDate =
        liveParts.year === date.year &&
        liveParts.month === date.month &&
        liveParts.day === date.day;

      if (onSamePageDate) {
        this.dayBouncingIso = iso;
        try {
          await this.deps.directClient.triggerDateBounceRefresh();
          await new Promise((resolve) => window.setTimeout(resolve, 260));
        } finally {
          if (this.dayBouncingIso === iso) {
            this.dayBouncingIso = null;
          }
        }
      }

      if (this.deps.syncQueue.hasPendingWork(iso)) continue;

      const fetchedEntries = await this.deps.directClient.fetchDayInfoEntries(date);
      if (this.deps.syncQueue.hasPendingWork(iso)) continue;
      if (fetchedEntries !== null) {
        this.deps.daySync.setCapturedServings(iso, fetchedEntries.servings);
        this.deps.daySync.setCapturedExercises(iso, fetchedEntries.exercises);
        this.deps.daySync.setCapturedBiometrics(iso, fetchedEntries.biometrics);
        this.deps.daySync.setCapturedNotes(iso, fetchedEntries.notes);
        const weightSample = fetchedEntries.exercises.find(
          (ex) => Number.isFinite(ex.weight) && ex.weight > 0
        );
        if (weightSample) {
          this.lastKnownWeightLbs = weightSample.weight;
        }
      }

      if (onSamePageDate) {
        const freshDom = this.deps.daySync.readCurrentPageDay(date);
        const currentSnap = this.daySnapshots.get(iso);
        const expectedFoods = fetchedEntries
          ? fetchedEntries.servings.length
          : (currentSnap?.foodCount ?? 0);
        const expectedExercises = fetchedEntries
          ? fetchedEntries.exercises.length
          : (currentSnap?.exerciseCount ?? 0);
        const expectedBiometrics = fetchedEntries
          ? fetchedEntries.biometrics.length
          : (currentSnap?.biometricCount ?? 0);
        const expectedNotes = fetchedEntries
          ? fetchedEntries.notes.length
          : (currentSnap?.noteCount ?? 0);
        // Only adopt the scraped DOM snapshot if Cronometer finished rendering the expected foods, exercises, biometrics & notes
        // (avoids clobbering optimistic state if GWT is still fetching metadata for a brand-new entry).
        if (
          (freshDom.foodCount >= expectedFoods || expectedFoods === 0) &&
          (freshDom.exerciseCount >= expectedExercises || expectedExercises === 0) &&
          ((freshDom.biometricCount ?? 0) >= expectedBiometrics || expectedBiometrics === 0) &&
          (freshDom.noteCount >= expectedNotes || expectedNotes === 0)
        ) {
          this.daySnapshots.set(iso, freshDom);
          this.captureKnownDiaryGroups(freshDom.groups, false);
          this.captureDetectedCalorieTarget(freshDom.calorieTargetKcal, false);
        }
      }

      const activeDay = parseDayMainTabId(this.activeMainTab);
      const activeSheet = parseNutrientSheetMainTabId(this.activeMainTab);
      const isVisibleIso =
        (activeDay && toIsoDateKey(activeDay) === iso) ||
        (activeSheet && activeSheet.isoDate === iso);

      if (isVisibleIso || this.daySnapshots.has(iso)) {
        await this.loadDayNutrients(date, { forceFetchDayInfo: false });
      }
    }
  }

  private openAddFoodModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    const snapshot = this.daySnapshots.get(iso) ?? null;
    const servings = this.deps.daySync.getCapturedServings(iso) ?? [];
    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const effectiveTarget = this.resolveEffectiveCalorieTarget(snapshot);
    const lastGroup = this.deps.directClient.getContext().lastGroup;
    const loadedProfiles = new Map<number, CachedFoodNutrientProfile>();

    // Priority: right-clicked group > currently selected empty group / selected row's group > last-used group > first group
    const findGroupIndexByName = (name: string | null | undefined): number | null => {
      const normalized = (name ?? '').trim().toLowerCase();
      if (!normalized) return null;
      const hit = mealGroups.find((g) => g.label.trim().toLowerCase() === normalized);
      return hit ? hit.index : null;
    };

    const selectedGroupName = this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null;
    const defaultGroupIndex =
      findGroupIndexByName(explicitGroupName) ??
      findGroupIndexByName(selectedGroupName) ??
      (typeof lastGroup === 'number' && mealGroups.some((g) => g.index === lastGroup)
        ? lastGroup
        : mealGroups[0]?.index ?? 0);

    this.deps.dayAddFoodModal.open({
      date,
      theme: this.theme,
      mealGroups,
      defaultGroupIndex,
      calorieTargetKcal: effectiveTarget.targetKcal,
      excludedFoodSources: this.excludedFoodSources,
      searchFoods: (query, opts) => this.deps.directClient.searchFoods(query, opts),
      loadFoodDetail: async (foodId) => {
        const bundle = await this.deps.directClient.fetchFoodDetailBundle(foodId);
        if (bundle?.nutrientProfile) {
          loadedProfiles.set(foodId, bundle.nutrientProfile);
          void this.deps.foodNutrientCache.putMany([bundle.nutrientProfile]).then(() => {
            void this.refreshNutrientCacheCount();
          });
        }
        return bundle;
      },
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(iso) ?? this.buildEmptyDaySnapshot(iso);
        const currentServings = this.deps.daySync.getCapturedServings(iso) ?? [];
        const profile =
          loadedProfiles.get(payload.foodId) ??
          this.dayNutrientProfiles.get(iso)?.get(payload.foodId) ??
          null;
        const baseGrams = computeFoodServingGrams(payload.measure, payload.quantity);
        const effectiveGrams = baseGrams > 0 ? baseGrams : payload.quantity;
        const preview = computeFoodServingPreview(
          profile,
          payload.measure,
          payload.quantity,
          effectiveTarget.targetKcal
        );
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const timeStr = this.formatOptimisticTime(payload.hour, payload.minute);
        const tempServingId = createPendingServingId();

        const optimisticItem: DayFoodItem = {
          kind: 'food',
          time: timeStr,
          meal: groupLabel,
          name: payload.foodName,
          weight: payload.quantity,
          weightType: payload.unitLabel,
          calories: profile ? Math.round(preview.calories * 10) / 10 : null,
          calorieType: currentSnapshot.calorieType || 'kcal',
        };
        const optimisticServing: DayServingRef = {
          servingId: tempServingId,
          foodId: payload.foodId,
          measureId: payload.measureId,
          quantity: effectiveGrams,
          group: payload.group,
          order: payload.order,
          time: timeStr,
          seconds: payload.second,
          translationId: payload.translationId,
        };

        const knownRealIdsBeforeAdd = new Set(
          currentServings
            .map((s) => s.servingId)
            .filter((id): id is string => Boolean(id) && !isPendingServingId(id))
        );

        const next = applyOptimisticAddFood(
          currentSnapshot,
          currentServings,
          optimisticItem,
          optimisticServing
        );
        this.commitOptimisticDayState(iso, next.snapshot, next.servings, [profile]);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: `Adding ${payload.foodName}…`,
          run: async (ctx) => {
            await this.deps.directClient.addFoodServing({
              date,
              foodId: payload.foodId,
              foodName: payload.foodName,
              measure: payload.measure,
              measureId: payload.measureId,
              quantity: payload.quantity,
              hour: payload.hour,
              minute: payload.minute,
              second: payload.second,
              group: payload.group,
              order: payload.order,
              translationId: payload.translationId,
            });
            const serverServings = await this.deps.directClient.fetchDayInfoServings(date);
            if (serverServings) {
              const realId = matchReconciledServerServingId(
                serverServings,
                knownRealIdsBeforeAdd,
                {
                  foodId: payload.foodId,
                  measureId: payload.measureId,
                  group: payload.group,
                  quantity: effectiveGrams,
                }
              );
              if (realId) {
                ctx.registerReconciledServingId(tempServingId, realId);
                this.replaceTempServingIdInCache(iso, tempServingId, realId);
              }
            }
          },
        });

        this.showToast(
          `Added ${payload.quantity} ${payload.unitLabel} ${payload.foodName}.`,
          'success',
          2400
        );
      },
    });
  }

  private openAddNoteModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    const snapshot = this.daySnapshots.get(iso) ?? null;
    const servings = this.deps.daySync.getCapturedServings(iso) ?? [];
    const exercises = this.deps.daySync.getCapturedExercises(iso) ?? [];
    const biometrics = this.deps.daySync.getCapturedBiometrics(iso) ?? [];
    const notes = this.deps.daySync.getCapturedNotes(iso) ?? [];
    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const lastGroup = this.deps.directClient.getContext().lastGroup;

    const findGroupIndexByName = (name: string | null | undefined): number | null => {
      const normalized = (name ?? '').trim().toLowerCase();
      if (!normalized) return null;
      const hit = mealGroups.find((g) => g.label.trim().toLowerCase() === normalized);
      return hit ? hit.index : null;
    };

    const selectedGroupName = this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null;
    const defaultGroupIndex =
      findGroupIndexByName(explicitGroupName) ??
      findGroupIndexByName(selectedGroupName) ??
      (typeof lastGroup === 'number' && mealGroups.some((g) => g.index === lastGroup)
        ? lastGroup
        : (mealGroups[0]?.index ?? 0));

    const initialOrder =
      computeNextGroupOrderForAllEntries(
        servings,
        exercises,
        notes,
        defaultGroupIndex,
        1,
        biometrics
      )[0] ?? 1;

    this.deps.dayNoteModal.open({
      mode: 'add',
      date,
      theme: this.theme,
      mealGroups,
      initialGroupIndex: defaultGroupIndex,
      initialOrder,
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(iso) ?? this.buildEmptyDaySnapshot(iso);
        const currentServings = this.deps.daySync.getCapturedServings(iso) ?? [];
        const currentExercises = this.deps.daySync.getCapturedExercises(iso) ?? [];
        const currentBiometrics = this.deps.daySync.getCapturedBiometrics(iso) ?? [];
        const currentNotes = this.deps.daySync.getCapturedNotes(iso) ?? [];
        const targetOrder =
          computeNextGroupOrderForAllEntries(
            currentServings,
            currentExercises,
            currentNotes,
            payload.group,
            1,
            currentBiometrics
          )[0] ?? 1;
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const parsedTime = parseServingTimeParts(payload.time, 0);
        const tempNoteId = createPendingServingId();

        const optimisticItem: DayFoodItem = {
          kind: 'note',
          time: payload.time,
          meal: groupLabel,
          name: payload.text,
          weight: null,
          weightType: '',
          calories: null,
          calorieType: '',
        };
        const optimisticNote: DayNoteRef = {
          entryId: tempNoteId,
          userId: this.deps.directClient.getContext().userId ?? 0,
          text: payload.text,
          metadata: null,
          group: payload.group,
          order: targetOrder,
          time: payload.time,
          seconds: parsedTime?.second ?? 0,
          shortVal: 0,
        };

        const next = applyOptimisticAddNote(
          currentSnapshot,
          currentNotes,
          optimisticItem,
          optimisticNote
        );
        this.deps.daySync.setCapturedNotes(iso, next.notes);
        this.commitOptimisticDayState(iso, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: 'Adding note…',
          run: async (ctx) => {
            const saved = await this.deps.directClient.saveDiaryNote({
              date,
              noteId: null,
              text: payload.text,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              deleteExistingPhoto: false,
            });
            ctx.registerReconciledServingId(tempNoteId, saved.entryId);
            this.replaceTempNoteIdInCache(iso, tempNoteId, saved.entryId);
          },
        });

        this.showToast('Added diary note.', 'success', 2200);
      },
    });
  }

  private async openEditNoteForRow(isoDate: string, rowIndex: number): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'note') return;

    const { servings, exercises, biometrics, notes, profilesById } =
      await this.ensureDayEntriesAndProfilesForIso(isoDate, date);

    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const mealGroupIndexByName = new Map<string, number>();
    for (const grp of mealGroups) {
      mealGroupIndexByName.set(grp.label.trim().toLowerCase(), grp.index);
    }

    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: [rowIndex],
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      mealGroupIndexByName,
    });
    const matchedEntry = matchedMap.get(rowIndex);
    if (!matchedEntry || matchedEntry.kind !== 'note') {
      this.showToast(
        'Could not locate this note ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }
    const matchedNote = matchedEntry.note;

    this.deps.dayNoteModal.open({
      mode: 'edit',
      date,
      theme: this.theme,
      mealGroups,
      initialGroupIndex: matchedNote.group,
      initialOrder: matchedNote.order,
      initialText: matchedNote.text || item.name,
      initialTime: matchedNote.time || item.time || '',
      entryId: matchedNote.entryId,
      onRequestDelete: () => {
        void this.requestDeleteFoodRows(isoDate, [rowIndex]);
      },
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(isoDate) ?? snapshot;
        const currentServings = this.deps.daySync.getCapturedServings(isoDate) ?? servings;
        const currentExercises = this.deps.daySync.getCapturedExercises(isoDate) ?? exercises;
        const currentBiometrics = this.deps.daySync.getCapturedBiometrics(isoDate) ?? biometrics;
        const currentNotes = this.deps.daySync.getCapturedNotes(isoDate) ?? notes;
        const groupChanged = payload.group !== matchedNote.group;
        const targetOrder = groupChanged
          ? (computeNextGroupOrderForAllEntries(
              currentServings,
              currentExercises,
              currentNotes,
              payload.group,
              1,
              currentBiometrics
            )[0] ?? 1)
          : matchedNote.order;
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const parsedTime = parseServingTimeParts(payload.time, matchedNote.seconds ?? 0);

        const next = applyOptimisticEditNote(currentSnapshot, currentNotes, {
          rowIndex,
          entryId: matchedNote.entryId,
          updatedItem: {
            time: payload.time,
            meal: groupLabel,
            name: payload.text,
          },
          updatedNote: {
            text: payload.text,
            group: payload.group,
            order: targetOrder,
            time: payload.time,
            seconds: parsedTime?.second ?? 0,
          },
        });
        this.deps.daySync.setCapturedNotes(isoDate, next.notes);
        this.commitOptimisticDayState(isoDate, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: 'Updating note…',
          run: async (ctx) => {
            const realNoteId = ctx.resolveServingId(matchedNote.entryId);
            await this.deps.directClient.saveDiaryNote({
              date,
              noteId: realNoteId,
              text: payload.text,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              deleteExistingPhoto: false,
            });
          },
        });

        this.showToast('Updated diary note.', 'success', 2200);
      },
    });
  }

  private openAddExerciseModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    const snapshot = this.daySnapshots.get(iso) ?? null;
    const servings = this.deps.daySync.getCapturedServings(iso) ?? [];
    const exercises = this.deps.daySync.getCapturedExercises(iso) ?? [];
    const biometrics = this.deps.daySync.getCapturedBiometrics(iso) ?? [];
    const notes = this.deps.daySync.getCapturedNotes(iso) ?? [];
    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const lastGroup = this.deps.directClient.getContext().lastGroup;

    const findGroupIndexByName = (name: string | null | undefined): number | null => {
      const normalized = (name ?? '').trim().toLowerCase();
      if (!normalized) return null;
      const hit = mealGroups.find((g) => g.label.trim().toLowerCase() === normalized);
      return hit ? hit.index : null;
    };

    const selectedGroupName = this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null;
    const defaultGroupIndex =
      findGroupIndexByName(explicitGroupName) ??
      findGroupIndexByName(selectedGroupName) ??
      (typeof lastGroup === 'number' && mealGroups.some((g) => g.index === lastGroup)
        ? lastGroup
        : (mealGroups[0]?.index ?? 0));

    const initialOrder =
      computeNextGroupOrderForAllEntries(
        servings,
        exercises,
        notes,
        defaultGroupIndex,
        1,
        biometrics
      )[0] ?? 1;

    this.deps.dayExerciseModal.open({
      mode: 'add',
      date,
      theme: this.theme,
      mealGroups,
      initialGroupIndex: defaultGroupIndex,
      initialOrder,
      defaultWeightLbs: this.resolveDefaultExerciseWeightLbs(iso),
      loadCatalog: () => this.deps.directClient.fetchExerciseCatalog(),
      loadRecent: () => this.deps.directClient.fetchRecentExercises(),
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(iso) ?? this.buildEmptyDaySnapshot(iso);
        const currentServings = this.deps.daySync.getCapturedServings(iso) ?? [];
        const currentExercises = this.deps.daySync.getCapturedExercises(iso) ?? [];
        const currentBiometrics = this.deps.daySync.getCapturedBiometrics(iso) ?? [];
        const currentNotes = this.deps.daySync.getCapturedNotes(iso) ?? [];
        const targetOrder =
          computeNextGroupOrderForAllEntries(
            currentServings,
            currentExercises,
            currentNotes,
            payload.group,
            1,
            currentBiometrics
          )[0] ?? 1;
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const parsedTime = parseServingTimeParts(payload.time, 0);
        const tempExerciseId = createPendingServingId();
        const burnedMag = Math.max(0, Math.abs(payload.burnedKcal));
        const negativeCalories = burnedMag === 0 ? 0 : -burnedMag;
        if (payload.weightLbs > 0) {
          this.lastKnownWeightLbs = payload.weightLbs;
        }

        const optimisticItem: DayFoodItem = {
          kind: 'exercise',
          time: payload.time,
          meal: groupLabel,
          name: payload.name,
          weight: payload.minutes,
          weightType: 'min',
          calories: negativeCalories === 0 ? 0 : Math.round(negativeCalories * 10) / 10,
          calorieType: currentSnapshot.calorieType || 'kcal',
        };
        const optimisticExercise: DayExerciseRef = {
          entryId: tempExerciseId,
          userId: this.deps.directClient.getContext().userId ?? 0,
          activityId: payload.activityId,
          categoryId: payload.activitySpecId,
          extraInt: payload.calorieOverride ? 1 : 0,
          calories: negativeCalories,
          field7: 0,
          field8: 0,
          minutes: payload.minutes,
          name: payload.name,
          group: payload.group,
          order: targetOrder,
          source: null,
          time: payload.time,
          seconds: parsedTime?.second ?? 0,
          weight: payload.weightLbs,
          shortVal: 0,
        };

        const next = applyOptimisticAddExercise(
          currentSnapshot,
          currentExercises,
          optimisticItem,
          optimisticExercise
        );
        this.deps.daySync.setCapturedExercises(iso, next.exercises);
        this.commitOptimisticDayState(iso, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: `Adding ${payload.name}…`,
          run: async (ctx) => {
            const added = await this.deps.directClient.addExercise({
              date,
              activityId: payload.activityId,
              activitySpecId: payload.activitySpecId,
              calorieOverride: payload.calorieOverride,
              calories: negativeCalories,
              minutes: payload.minutes,
              name: payload.name,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              weightLbs: payload.weightLbs,
            });
            ctx.registerReconciledServingId(tempExerciseId, added.entryId);
            this.replaceTempExerciseIdInCache(iso, tempExerciseId, added.entryId);
          },
        });

        this.showToast(
          `Added ${formatCompactMetric(payload.minutes)} min ${payload.name}.`,
          'success',
          2400
        );
      },
    });
  }

  private async openEditExerciseForRow(isoDate: string, rowIndex: number): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'exercise') return;

    const { servings, exercises, biometrics, notes, profilesById } =
      await this.ensureDayEntriesAndProfilesForIso(isoDate, date);

    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const mealGroupIndexByName = new Map<string, number>();
    for (const grp of mealGroups) {
      mealGroupIndexByName.set(grp.label.trim().toLowerCase(), grp.index);
    }

    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: [rowIndex],
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      mealGroupIndexByName,
    });
    const matchedEntry = matchedMap.get(rowIndex);
    if (!matchedEntry || matchedEntry.kind !== 'exercise') {
      this.showToast(
        'Could not locate this exercise ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }
    const matchedExercise = matchedEntry.exercise;
    const effectiveWeight =
      Number.isFinite(matchedExercise.weight) && matchedExercise.weight > 0
        ? matchedExercise.weight
        : this.resolveDefaultExerciseWeightLbs(isoDate);

    this.deps.dayExerciseModal.open({
      mode: 'edit',
      date,
      theme: this.theme,
      mealGroups,
      initialGroupIndex: matchedExercise.group,
      initialOrder: matchedExercise.order,
      defaultWeightLbs: effectiveWeight,
      loadCatalog: () => this.deps.directClient.fetchExerciseCatalog(),
      loadRecent: () => this.deps.directClient.fetchRecentExercises(),
      entryId: matchedExercise.entryId,
      initialActivityId: matchedExercise.activityId,
      initialActivitySpecId: matchedExercise.categoryId,
      initialName: matchedExercise.name || item.name,
      initialMinutes: matchedExercise.minutes > 0 ? matchedExercise.minutes : (item.weight ?? 30),
      initialBurnedKcal: Math.abs(matchedExercise.calories || item.calories || 0),
      initialCalorieOverride: matchedExercise.extraInt !== 0,
      initialTime: matchedExercise.time || item.time || '',
      onRequestDelete: () => {
        void this.requestDeleteFoodRows(isoDate, [rowIndex]);
      },
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(isoDate) ?? snapshot;
        const currentServings = this.deps.daySync.getCapturedServings(isoDate) ?? servings;
        const currentExercises = this.deps.daySync.getCapturedExercises(isoDate) ?? exercises;
        const currentBiometrics = this.deps.daySync.getCapturedBiometrics(isoDate) ?? biometrics;
        const currentNotes = this.deps.daySync.getCapturedNotes(isoDate) ?? notes;
        const groupChanged = payload.group !== matchedExercise.group;
        const targetOrder = groupChanged
          ? (computeNextGroupOrderForAllEntries(
              currentServings,
              currentExercises,
              currentNotes,
              payload.group,
              1,
              currentBiometrics
            )[0] ?? 1)
          : matchedExercise.order;
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const parsedTime = parseServingTimeParts(payload.time, matchedExercise.seconds ?? 0);
        const burnedMag = Math.max(0, Math.abs(payload.burnedKcal));
        const negativeCalories = burnedMag === 0 ? 0 : -burnedMag;
        const weightLbs = payload.weightLbs > 0 ? payload.weightLbs : effectiveWeight;
        if (weightLbs > 0) {
          this.lastKnownWeightLbs = weightLbs;
        }

        const next = applyOptimisticEditExercise(currentSnapshot, currentExercises, {
          rowIndex,
          entryId: matchedExercise.entryId,
          updatedItem: {
            time: payload.time,
            meal: groupLabel,
            name: payload.name,
            weight: payload.minutes,
            weightType: item.weightType || 'min',
            calories: negativeCalories === 0 ? 0 : Math.round(negativeCalories * 10) / 10,
            calorieType: item.calorieType || currentSnapshot.calorieType || 'kcal',
          },
          updatedExercise: {
            activityId: payload.activityId,
            categoryId: payload.activitySpecId,
            extraInt: payload.calorieOverride ? 1 : 0,
            calories: negativeCalories,
            minutes: payload.minutes,
            name: payload.name,
            group: payload.group,
            order: targetOrder,
            time: payload.time,
            seconds: parsedTime?.second ?? 0,
            weight: weightLbs,
          },
        });
        this.deps.daySync.setCapturedExercises(isoDate, next.exercises);
        this.commitOptimisticDayState(isoDate, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: `Updating ${payload.name}…`,
          run: async (ctx) => {
            const realEntryId = ctx.resolveServingId(matchedExercise.entryId);
            await this.deps.directClient.editExercise({
              date,
              entryId: realEntryId,
              activityId: payload.activityId,
              activitySpecId: payload.activitySpecId,
              calorieOverride: payload.calorieOverride,
              calories: negativeCalories,
              minutes: payload.minutes,
              name: payload.name,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              weightLbs,
              field7: matchedExercise.field7,
              field8: matchedExercise.field8,
              source: matchedExercise.source,
              shortVal: matchedExercise.shortVal ?? 0,
            });
          },
        });

        this.showToast(`Updated ${payload.name}.`, 'success', 2200);
      },
    });
  }

  private openAddBiometricModal(date: CalendarDate, explicitGroupName?: string): void {
    const iso = toIsoDateKey(date);
    const snapshot = this.daySnapshots.get(iso) ?? null;
    const servings = this.deps.daySync.getCapturedServings(iso) ?? [];
    const exercises = this.deps.daySync.getCapturedExercises(iso) ?? [];
    const biometrics = this.deps.daySync.getCapturedBiometrics(iso) ?? [];
    const notes = this.deps.daySync.getCapturedNotes(iso) ?? [];
    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const lastGroup = this.deps.directClient.getContext().lastGroup;

    const findGroupIndexByName = (name: string | null | undefined): number | null => {
      const normalized = (name ?? '').trim().toLowerCase();
      if (!normalized) return null;
      const hit = mealGroups.find((g) => g.label.trim().toLowerCase() === normalized);
      return hit ? hit.index : null;
    };

    const selectedGroupName = this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null;
    const defaultGroupIndex =
      findGroupIndexByName(explicitGroupName) ??
      findGroupIndexByName(selectedGroupName) ??
      (typeof lastGroup === 'number' && mealGroups.some((g) => g.index === lastGroup)
        ? lastGroup
        : (mealGroups[0]?.index ?? 0));

    const initialOrder =
      computeNextGroupOrderForAllEntries(
        servings,
        exercises,
        notes,
        defaultGroupIndex,
        1,
        biometrics
      )[0] ?? 1;

    this.deps.dayBiometricModal.open({
      mode: 'add',
      date,
      theme: this.theme,
      mealGroups,
      initialGroupIndex: defaultGroupIndex,
      initialOrder,
      loadCatalog: async () => {
        const catalog = await this.ensureBiometricCatalogLoaded();
        return catalog;
      },
      loadRecent: () => this.deps.directClient.fetchRecentBiometrics(),
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(iso) ?? this.buildEmptyDaySnapshot(iso);
        const currentServings = this.deps.daySync.getCapturedServings(iso) ?? [];
        const currentExercises = this.deps.daySync.getCapturedExercises(iso) ?? [];
        const currentBiometrics = this.deps.daySync.getCapturedBiometrics(iso) ?? [];
        const currentNotes = this.deps.daySync.getCapturedNotes(iso) ?? [];
        const targetOrder =
          computeNextGroupOrderForAllEntries(
            currentServings,
            currentExercises,
            currentNotes,
            payload.group,
            1,
            currentBiometrics
          )[0] ?? 1;
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? '';
        const parsedTime = parseServingTimeParts(payload.time, 0);
        const tempBiometricId = createPendingServingId();
        const displayUnit = normalizeBiometricUnitLabel(payload.unitName);

        const optimisticItem: DayFoodItem = {
          kind: 'biometric',
          time: payload.time,
          meal: groupLabel,
          name: payload.metricName,
          weight: payload.amount,
          weightType: displayUnit,
          calories: null,
          calorieType: '',
        };
        const optimisticBiometric: DayBiometricRef = {
          entryId: tempBiometricId,
          userId: this.deps.directClient.getContext().userId ?? 0,
          metricId: payload.metricId,
          unitId: payload.unitId,
          amount: payload.amount,
          group: payload.group,
          order: targetOrder,
          time: payload.time,
          seconds: parsedTime?.second ?? 0,
          meta: null,
          externalId: null,
          source: null,
          shortVal: 0,
          extraIntObj: null,
          field9: 0,
          field10: 0,
        };

        const next = applyOptimisticAddBiometric(
          currentSnapshot,
          currentBiometrics,
          optimisticItem,
          optimisticBiometric
        );
        this.deps.daySync.setCapturedBiometrics(iso, next.biometrics);
        this.commitOptimisticDayState(iso, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate: iso,
          label: `Adding ${payload.metricName}…`,
          run: async (ctx) => {
            const added = await this.deps.directClient.addBiometric({
              date,
              metricId: payload.metricId,
              unitId: payload.unitId,
              amount: payload.amount,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
            });
            ctx.registerReconciledServingId(tempBiometricId, added.entryId);
            this.replaceTempBiometricIdInCache(iso, tempBiometricId, added.entryId);
          },
        });

        this.showToast(
          `Added ${payload.metricName} (${formatCompactMetric(payload.amount)}${displayUnit ? ` ${displayUnit}` : ''}).`,
          'success',
          2400
        );
      },
    });
  }

  private async openEditBiometricForRow(isoDate: string, rowIndex: number): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'biometric') return;

    const { servings, exercises, biometrics, notes, profilesById, biometricCatalog } =
      await this.ensureDayEntriesAndProfilesForIso(isoDate, date);

    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const mealGroupIndexByName = new Map<string, number>();
    for (const grp of mealGroups) {
      mealGroupIndexByName.set(grp.label.trim().toLowerCase(), grp.index);
    }

    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: [rowIndex],
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      biometricCatalog,
      mealGroupIndexByName,
    });
    const matchedEntry = matchedMap.get(rowIndex);
    if (!matchedEntry || matchedEntry.kind !== 'biometric') {
      this.showToast(
        'Could not locate this biometric ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }
    const matchedBiometric = matchedEntry.biometric;
    const catalogMetric = biometricCatalog?.metricsById[matchedBiometric.metricId] ?? null;
    const catalogUnit =
      catalogMetric?.units.find((u) => u.unitId === matchedBiometric.unitId) ?? null;
    const resolvedMetricName = catalogMetric?.name || item.name || `Biometric #${matchedBiometric.metricId}`;
    const resolvedUnitName = normalizeBiometricUnitLabel(
      catalogUnit?.name || item.weightType || ''
    );

    this.deps.dayBiometricModal.open({
      mode: 'edit',
      date,
      theme: this.theme,
      mealGroups,
      initialGroupIndex: matchedBiometric.group,
      initialOrder: matchedBiometric.order,
      loadCatalog: async () => {
        const catalog = await this.ensureBiometricCatalogLoaded();
        return catalog;
      },
      loadRecent: () => this.deps.directClient.fetchRecentBiometrics(),
      entryId: matchedBiometric.entryId,
      initialMetricId: matchedBiometric.metricId,
      initialMetricName: resolvedMetricName,
      initialUnitId: matchedBiometric.unitId,
      initialUnitName: resolvedUnitName,
      initialAmount: matchedBiometric.amount,
      initialTime: matchedBiometric.time || item.time || '',
      onRequestDelete: () => {
        void this.requestDeleteFoodRows(isoDate, [rowIndex]);
      },
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(isoDate) ?? snapshot;
        const currentServings = this.deps.daySync.getCapturedServings(isoDate) ?? servings;
        const currentExercises = this.deps.daySync.getCapturedExercises(isoDate) ?? exercises;
        const currentBiometrics = this.deps.daySync.getCapturedBiometrics(isoDate) ?? biometrics;
        const currentNotes = this.deps.daySync.getCapturedNotes(isoDate) ?? notes;
        const groupChanged = payload.group !== matchedBiometric.group;
        const targetOrder = groupChanged
          ? (computeNextGroupOrderForAllEntries(
              currentServings,
              currentExercises,
              currentNotes,
              payload.group,
              1,
              currentBiometrics
            )[0] ?? 1)
          : matchedBiometric.order;
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const parsedTime = parseServingTimeParts(payload.time, matchedBiometric.seconds ?? 0);
        const displayUnit = normalizeBiometricUnitLabel(payload.unitName);

        const next = applyOptimisticEditBiometric(currentSnapshot, currentBiometrics, {
          rowIndex,
          entryId: matchedBiometric.entryId,
          updatedItem: {
            time: payload.time,
            meal: groupLabel,
            name: payload.metricName,
            weight: payload.amount,
            weightType: displayUnit,
          },
          updatedBiometric: {
            metricId: payload.metricId,
            unitId: payload.unitId,
            amount: payload.amount,
            group: payload.group,
            order: targetOrder,
            time: payload.time,
            seconds: parsedTime?.second ?? 0,
          },
        });
        this.deps.daySync.setCapturedBiometrics(isoDate, next.biometrics);
        this.commitOptimisticDayState(isoDate, next.snapshot, currentServings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: `Updating ${payload.metricName}…`,
          run: async (ctx) => {
            const realEntryId = ctx.resolveServingId(matchedBiometric.entryId);
            await this.deps.directClient.editBiometric({
              date,
              entryId: realEntryId,
              metricId: payload.metricId,
              unitId: payload.unitId,
              amount: payload.amount,
              group: payload.group,
              order: targetOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              meta: matchedBiometric.meta,
              externalId: matchedBiometric.externalId,
              source: matchedBiometric.source,
              shortVal: matchedBiometric.shortVal ?? 0,
              extraIntObj: matchedBiometric.extraIntObj,
              field9: matchedBiometric.field9,
              field10: matchedBiometric.field10,
            });
          },
        });

        this.showToast(`Updated ${payload.metricName}.`, 'success', 2200);
      },
    });
  }

  private async ensureDayEntriesAndProfilesForIso(
    isoDate: string,
    date: CalendarDate
  ): Promise<{
    servings: DayServingRef[];
    exercises: DayExerciseRef[];
    biometrics: DayBiometricRef[];
    notes: DayNoteRef[];
    profilesById: Map<number, CachedFoodNutrientProfile>;
    biometricCatalog: BiometricCatalogData | null;
  }> {
    let servings = this.deps.daySync.getCapturedServings(isoDate);
    let exercises = this.deps.daySync.getCapturedExercises(isoDate);
    let biometrics = this.deps.daySync.getCapturedBiometrics(isoDate);
    let notes = this.deps.daySync.getCapturedNotes(isoDate);

    const snapshot = this.daySnapshots.get(isoDate);
    const missingAny =
      servings === null ||
      exercises === null ||
      biometrics === null ||
      notes === null ||
      (servings.length === 0 && (snapshot?.foodCount ?? 0) > 0) ||
      (exercises.length === 0 && (snapshot?.exerciseCount ?? 0) > 0) ||
      (biometrics.length === 0 && (snapshot?.biometricCount ?? 0) > 0) ||
      (notes.length === 0 && (snapshot?.noteCount ?? 0) > 0);

    if (missingAny) {
      const fetched = await this.deps.directClient.fetchDayInfoEntries(date);
      if (fetched) {
        this.deps.daySync.setCapturedServings(isoDate, fetched.servings);
        this.deps.daySync.setCapturedExercises(isoDate, fetched.exercises);
        this.deps.daySync.setCapturedBiometrics(isoDate, fetched.biometrics);
        this.deps.daySync.setCapturedNotes(isoDate, fetched.notes);
        servings = fetched.servings;
        exercises = fetched.exercises;
        biometrics = fetched.biometrics;
        notes = fetched.notes;
      }
    }

    const safeServings = servings ?? [];
    const safeExercises = exercises ?? [];
    const safeBiometrics = biometrics ?? [];
    const safeNotes = notes ?? [];

    let profilesById =
      this.dayNutrientProfiles.get(isoDate) ?? new Map<number, CachedFoodNutrientProfile>();
    const uniqueFoodIds = Array.from(
      new Set(safeServings.map((s) => s.foodId).filter((id) => Number.isInteger(id) && id > 0))
    );
    if (uniqueFoodIds.length > 0 && profilesById.size === 0) {
      profilesById = await this.deps.foodNutrientCache.getMany(uniqueFoodIds);
    }

    const biometricCatalog =
      safeBiometrics.length > 0 ? await this.ensureBiometricCatalogLoaded() : this.biometricCatalogCache;

    return {
      servings: safeServings,
      exercises: safeExercises,
      biometrics: safeBiometrics,
      notes: safeNotes,
      profilesById,
      biometricCatalog,
    };
  }

  private async ensureServingsAndProfilesForIso(
    isoDate: string,
    date: CalendarDate
  ): Promise<{
    servings: DayServingRef[];
    profilesById: Map<number, CachedFoodNutrientProfile>;
  }> {
    const { servings, profilesById } = await this.ensureDayEntriesAndProfilesForIso(isoDate, date);
    return { servings, profilesById };
  }

  private async openEditFoodForRow(isoDate: string, rowIndex: number): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'food') return;

    const { servings, profilesById } = await this.ensureServingsAndProfilesForIso(isoDate, date);
    const matchedServing =
      matchSelectedFoodRowsToServings(snapshot.foods, new Set([rowIndex]), servings, profilesById)[0] ??
      null;

    if (!matchedServing) {
      this.showToast(
        'Could not locate this serving ID in Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return;
    }

    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const effectiveTarget = this.resolveEffectiveCalorieTarget(snapshot);
    const loadedProfiles = new Map<number, CachedFoodNutrientProfile>();

    this.deps.dayEditFoodModal.open({
      date,
      theme: this.theme,
      item,
      serving: matchedServing,
      mealGroups,
      calorieTargetKcal: effectiveTarget.targetKcal,
      loadFoodDetail: async (foodId) => {
        const bundle = await this.deps.directClient.fetchFoodDetailBundle(foodId);
        if (bundle?.nutrientProfile) {
          loadedProfiles.set(foodId, bundle.nutrientProfile);
          void this.deps.foodNutrientCache.putMany([bundle.nutrientProfile]).then(() => {
            void this.refreshNutrientCacheCount();
          });
        }
        return bundle;
      },
      onInspectNutrients: () => {
        void this.openFoodInspectorForRow(isoDate, rowIndex);
      },
      onRequestDelete: () => {
        void this.requestDeleteFoodRows(isoDate, [rowIndex]);
      },
      onSubmit: async (payload) => {
        const currentSnapshot = this.daySnapshots.get(isoDate) ?? snapshot;
        const currentServings = this.deps.daySync.getCapturedServings(isoDate) ?? servings;
        const profile =
          loadedProfiles.get(payload.foodId) ??
          this.dayNutrientProfiles.get(isoDate)?.get(payload.foodId) ??
          profilesById.get(payload.foodId) ??
          null;
        const baseGrams = computeFoodServingGrams(payload.measure, payload.quantity);
        const effectiveGrams = baseGrams > 0 ? baseGrams : payload.quantity;
        const preview = computeFoodServingPreview(
          profile,
          payload.measure,
          payload.quantity,
          effectiveTarget.targetKcal
        );
        const groupLabel =
          mealGroups.find((g) => g.index === payload.group)?.label ?? item.meal;
        const timeStr = this.formatOptimisticTime(payload.hour, payload.minute);
        const scaledCalories = profile
          ? Math.round(preview.calories * 10) / 10
          : item.calories !== null && matchedServing.quantity > 0
            ? Math.round(item.calories * (effectiveGrams / matchedServing.quantity) * 10) / 10
            : item.calories;

        const next = applyOptimisticEditFood(currentSnapshot, currentServings, {
          rowIndex,
          servingId: payload.servingId,
          updatedItem: {
            time: timeStr,
            meal: groupLabel,
            weight: payload.quantity,
            weightType: payload.unitLabel,
            calories: scaledCalories,
          },
          updatedServing: {
            measureId: payload.measureId,
            quantity: effectiveGrams,
            group: payload.group,
            order: payload.order,
            time: timeStr,
            seconds: payload.second ?? 0,
            translationId: payload.translationId,
          },
        });
        this.commitOptimisticDayState(isoDate, next.snapshot, next.servings, [profile]);

        this.deps.syncQueue.enqueue({
          isoDate,
          label: `Updating ${payload.foodName}…`,
          run: async (ctx) => {
            const realServingId = ctx.resolveServingId(payload.servingId);
            await this.deps.directClient.editFoodServing({
              date,
              servingId: realServingId,
              foodId: payload.foodId,
              foodName: payload.foodName,
              measure: payload.measure,
              measureId: payload.measureId,
              quantity: payload.quantity,
              hour: payload.hour,
              minute: payload.minute,
              second: payload.second,
              group: payload.group,
              order: payload.order,
              translationId: payload.translationId,
              shortVal: payload.shortVal,
              flag1: payload.flag1,
              flag2: payload.flag2,
            });
          },
        });

        this.showToast(
          `Updated ${payload.foodName} (${payload.quantity} ${payload.unitLabel}).`,
          'success',
          2400
        );
      },
    });
  }

  private async resolveMatchedEditableEntries(
    isoDate: string,
    date: CalendarDate,
    rowIndices: number[]
  ): Promise<{
    servings: DayServingRef[];
    exercises: DayExerciseRef[];
    biometrics: DayBiometricRef[];
    notes: DayNoteRef[];
    biometricCatalog: BiometricCatalogData | null;
    mealGroups: ReturnType<typeof buildDayMealGroupOptions>;
    paired: Array<{
      rowIndex: number;
      item: DayDiarySnapshot['foods'][number];
      entry: DayOrderedEntryRef;
    }>;
  } | null> {
    const snapshot = this.daySnapshots.get(isoDate);
    if (!snapshot) return null;

    const validIndices = Array.from(
      new Set(
        rowIndices.filter((idx) => {
          if (!Number.isInteger(idx) || idx < 0 || idx >= snapshot.foods.length) return false;
          const kind = snapshot.foods[idx].kind ?? 'food';
          return kind === 'food' || kind === 'exercise' || kind === 'biometric' || kind === 'note';
        })
      )
    ).sort((a, b) => a - b);
    if (validIndices.length === 0) return null;

    const { servings, exercises, biometrics, notes, profilesById, biometricCatalog } =
      await this.ensureDayEntriesAndProfilesForIso(isoDate, date);

    const pageParts = parseYyyyMmDdParts(getCronometerPageDateStr());
    const isSamePageDate =
      pageParts.year === date.year &&
      pageParts.month === date.month &&
      pageParts.day === date.day;
    const domGroupNames = isSamePageDate ? scrapeDomMealGroupNames(document) : [];
    this.captureKnownDiaryGroups(domGroupNames, false);
    const mealGroups = buildDayMealGroupOptions(
      snapshot,
      servings,
      domGroupNames,
      this.knownDiaryGroups
    );
    const mealGroupIndexByName = new Map<string, number>();
    for (const grp of mealGroups) {
      mealGroupIndexByName.set(grp.label.trim().toLowerCase(), grp.index);
    }

    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: validIndices,
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      biometricCatalog,
      mealGroupIndexByName,
    });

    const paired: Array<{
      rowIndex: number;
      item: DayDiarySnapshot['foods'][number];
      entry: DayOrderedEntryRef;
    }> = [];
    const seenKeys = new Set<string>();
    for (const rowIndex of validIndices) {
      const entry = matchedMap.get(rowIndex);
      if (!entry) continue;
      if (seenKeys.has(entry.key)) continue;
      seenKeys.add(entry.key);
      paired.push({ rowIndex, item: snapshot.foods[rowIndex], entry });
    }

    if (paired.length === 0) {
      this.showToast(
        'Could not match selected diary items with Cronometer. Try clicking Refresh first.',
        'error',
        3600
      );
      return null;
    }

    return { servings, exercises, biometrics, notes, biometricCatalog, mealGroups, paired };
  }

  private async requestDeleteFoodRows(isoDate: string, rowIndices: number[]): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate);
    if (!date || !snapshot) return;

    const resolved = await this.resolveMatchedEditableEntries(isoDate, date, rowIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const foodsToDelete: DayServingRef[] = [];
    const exercisesToDelete: DayExerciseRef[] = [];
    const biometricsToDelete: DayBiometricRef[] = [];
    const notesToDelete: DayNoteRef[] = [];
    const deleteRowIndices: number[] = [];

    for (const { rowIndex, entry } of resolved.paired) {
      deleteRowIndices.push(rowIndex);
      if (entry.kind === 'food') {
        foodsToDelete.push(entry.serving);
      } else if (entry.kind === 'exercise') {
        exercisesToDelete.push(entry.exercise);
      } else if (entry.kind === 'biometric') {
        biometricsToDelete.push(entry.biometric);
      } else {
        notesToDelete.push(entry.note);
      }
    }

    const totalCount =
      foodsToDelete.length +
      exercisesToDelete.length +
      biometricsToDelete.length +
      notesToDelete.length;
    if (totalCount === 0) return;

    const onlyFoods =
      exercisesToDelete.length === 0 &&
      biometricsToDelete.length === 0 &&
      notesToDelete.length === 0;
    const onlyExercises =
      foodsToDelete.length === 0 &&
      biometricsToDelete.length === 0 &&
      notesToDelete.length === 0;
    const onlyBiometrics =
      foodsToDelete.length === 0 &&
      exercisesToDelete.length === 0 &&
      notesToDelete.length === 0;
    const onlyNotes =
      foodsToDelete.length === 0 &&
      exercisesToDelete.length === 0 &&
      biometricsToDelete.length === 0;

    const heading = onlyFoods
      ? totalCount === 1
        ? 'Delete Food Serving?'
        : `Delete ${totalCount} Food Servings?`
      : onlyExercises
        ? totalCount === 1
          ? 'Delete Exercise?'
          : `Delete ${totalCount} Exercises?`
        : onlyBiometrics
          ? totalCount === 1
            ? 'Delete Biometric?'
            : `Delete ${totalCount} Biometrics?`
          : onlyNotes
            ? totalCount === 1
              ? 'Delete Note?'
              : `Delete ${totalCount} Notes?`
            : `Delete ${totalCount} Diary Items?`;

    const confirmItems: DayDeleteConfirmItem[] = resolved.paired.map(({ item, entry }) => {
      if (entry.kind === 'note') {
        return {
          foodName: item.name || entry.note.text || 'Note',
          amountLabel: 'Note',
          caloriesLabel: item.time || entry.note.time || '',
          groupLabel: item.meal.trim(),
        };
      }
      if (entry.kind === 'exercise') {
        const mins = item.weight ?? entry.exercise.minutes;
        const kcal = item.calories ?? entry.exercise.calories;
        return {
          foodName: item.name || entry.exercise.name || 'Exercise',
          amountLabel: `${formatCompactMetric(mins)} ${item.weightType || 'min'}`,
          caloriesLabel: `${formatCompactMetric(kcal)} ${item.calorieType || 'kcal'}`,
          groupLabel: item.meal.trim(),
        };
      }
      if (entry.kind === 'biometric') {
        const catalogMetric = resolved.biometricCatalog?.metricsById[entry.biometric.metricId];
        const catalogUnit =
          catalogMetric?.units.find((u) => u.unitId === entry.biometric.unitId) ?? null;
        const val = item.weight ?? entry.biometric.amount;
        const unitLabel = item.weightType || catalogUnit?.name || '';
        return {
          foodName: item.name || catalogMetric?.name || 'Biometric',
          amountLabel: `${formatCompactMetric(val)}${unitLabel ? ` ${unitLabel}` : ''}`,
          caloriesLabel: item.time || entry.biometric.time || '',
          groupLabel: item.meal.trim(),
        };
      }
      const amountLabel =
        item.weight !== null
          ? `${formatCompactMetric(item.weight)}${item.weightType ? ` ${item.weightType}` : ''}`
          : '';
      const caloriesLabel =
        item.calories !== null
          ? `${formatCompactMetric(item.calories)}${item.calorieType ? ` ${item.calorieType}` : ' kcal'}`
          : '';
      return {
        foodName: item.name || 'Food',
        amountLabel,
        caloriesLabel,
        groupLabel: item.meal.trim(),
      };
    });

    this.deps.dayDeleteConfirmModal.open({
      date,
      theme: this.theme,
      heading,
      items: confirmItems,
      onConfirm: async () => {
        const currentSnapshot = this.daySnapshots.get(isoDate) ?? snapshot;
        const currentServings = this.deps.daySync.getCapturedServings(isoDate) ?? resolved.servings;
        const currentExercises =
          this.deps.daySync.getCapturedExercises(isoDate) ?? resolved.exercises;
        const currentBiometrics =
          this.deps.daySync.getCapturedBiometrics(isoDate) ?? resolved.biometrics;
        const currentNotes = this.deps.daySync.getCapturedNotes(isoDate) ?? resolved.notes;

        const next = applyOptimisticDeleteEntries(
          currentSnapshot,
          {
            servings: currentServings,
            exercises: currentExercises,
            biometrics: currentBiometrics,
            notes: currentNotes,
          },
          {
            rowIndices: deleteRowIndices,
            servingIds: foodsToDelete.map((s) => s.servingId),
            exerciseIds: exercisesToDelete.map((ex) => ex.entryId),
            biometricIds: biometricsToDelete.map((b) => b.entryId),
            noteIds: notesToDelete.map((n) => n.entryId),
          }
        );
        this.deps.dayView.runSelectCommand?.('none');
        this.deps.daySync.setCapturedExercises(isoDate, next.exercises);
        this.deps.daySync.setCapturedBiometrics(isoDate, next.biometrics);
        this.deps.daySync.setCapturedNotes(isoDate, next.notes);
        this.commitOptimisticDayState(isoDate, next.snapshot, next.servings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label:
            totalCount === 1
              ? `Deleting ${confirmItems[0].foodName}…`
              : onlyFoods
                ? `Deleting ${totalCount} servings…`
                : onlyExercises
                  ? `Deleting ${totalCount} exercises…`
                  : onlyBiometrics
                    ? `Deleting ${totalCount} biometrics…`
                    : onlyNotes
                      ? `Deleting ${totalCount} notes…`
                      : `Deleting ${totalCount} items…`,
          run: async (ctx) => {
            for (const serving of foodsToDelete) {
              const realId = ctx.resolveServingId(serving.servingId);
              await this.deps.directClient.removeFoodServing(realId);
            }
            for (const exercise of exercisesToDelete) {
              const realId = ctx.resolveServingId(exercise.entryId);
              await this.deps.directClient.removeExercise(realId);
            }
            for (const biometric of biometricsToDelete) {
              const realId = ctx.resolveServingId(biometric.entryId);
              await this.deps.directClient.removeMeasurement(realId);
            }
            for (const note of notesToDelete) {
              const realId = ctx.resolveServingId(note.entryId);
              await this.deps.directClient.removeDiaryNote(realId);
            }
          },
        });

        const deletedSummary =
          totalCount === 1
            ? confirmItems[0].foodName
            : onlyFoods
              ? `${totalCount} food servings`
              : onlyExercises
                ? `${totalCount} exercises`
                : onlyBiometrics
                  ? `${totalCount} biometrics`
                  : onlyNotes
                    ? `${totalCount} notes`
                    : `${totalCount} diary items`;
        this.showToast(`Deleted ${deletedSummary}.`, 'success', 2400);
      },
    });
  }

  private formatFoodRowAmountLabel(item: DayDiarySnapshot['foods'][number]): string {
    if ((item.kind ?? 'food') === 'note') return 'Note';
    return item.weight !== null
      ? `${formatCompactMetric(item.weight)}${item.weightType ? ` ${item.weightType}` : ''}`
      : '';
  }

  private resolveMealGroupOptionByName(
    mealGroups: ReturnType<typeof buildDayMealGroupOptions>,
    groupName?: string | null
  ): ReturnType<typeof buildDayMealGroupOptions>[number] | null {
    const clean = (groupName ?? '').trim().toLowerCase();
    if (!clean) return null;
    return mealGroups.find((g) => g.label.trim().toLowerCase() === clean) ?? null;
  }

  private async copyFoodRowsToClipboard(
    isoDate: string,
    rowIndices: number[],
    sourceGroupName?: string
  ): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    if (!date) return;
    const resolved = await this.resolveMatchedEditableEntries(isoDate, date, rowIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const entries: DayClipboardEntry[] = resolved.paired.map(({ item, entry }) => {
      if (entry.kind === 'note') {
        const noteEntry: NoteClipboardEntry = {
          kind: 'note',
          text: entry.note.text || item.name || '',
          metadata: entry.note.metadata ?? null,
          group: entry.note.group,
          groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
          time: entry.note.time || item.time || '',
          seconds: entry.note.seconds ?? 0,
        };
        return noteEntry;
      }
      if (entry.kind === 'exercise') {
        const exerciseEntry: ExerciseClipboardEntry = {
          kind: 'exercise',
          activityId: entry.exercise.activityId,
          activitySpecId: entry.exercise.categoryId,
          calorieOverride: entry.exercise.extraInt !== 0,
          calories: entry.exercise.calories,
          minutes: entry.exercise.minutes,
          name: entry.exercise.name || item.name || 'Exercise',
          weightLbs: entry.exercise.weight,
          group: entry.exercise.group,
          groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
          time: entry.exercise.time || item.time || '',
          seconds: entry.exercise.seconds ?? 0,
          source: entry.exercise.source,
          shortVal: entry.exercise.shortVal ?? null,
          field7: entry.exercise.field7,
          field8: entry.exercise.field8,
        };
        return exerciseEntry;
      }
      if (entry.kind === 'biometric') {
        const catalogMetric = resolved.biometricCatalog?.metricsById[entry.biometric.metricId];
        const catalogUnit =
          catalogMetric?.units.find((u) => u.unitId === entry.biometric.unitId) ?? null;
        const bioEntry: BiometricClipboardEntry = {
          kind: 'biometric',
          metricId: entry.biometric.metricId,
          metricName: item.name || catalogMetric?.name || `Biometric #${entry.biometric.metricId}`,
          unitId: entry.biometric.unitId,
          unitName: normalizeBiometricUnitLabel(item.weightType || catalogUnit?.name || ''),
          amount: entry.biometric.amount,
          group: entry.biometric.group,
          groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
          time: entry.biometric.time || item.time || '',
          seconds: entry.biometric.seconds ?? 0,
          meta: entry.biometric.meta,
          externalId: entry.biometric.externalId,
          source: entry.biometric.source,
          shortVal: entry.biometric.shortVal ?? null,
          extraIntObj: entry.biometric.extraIntObj ?? null,
          field9: entry.biometric.field9 ?? 0,
          field10: entry.biometric.field10 ?? 0,
        };
        return bioEntry;
      }
      const foodEntry: FoodClipboardEntry = {
        kind: 'food',
        foodId: entry.serving.foodId,
        foodName: item.name || `Food #${entry.serving.foodId}`,
        measureId: entry.serving.measureId,
        quantity: entry.serving.quantity,
        amountLabel: this.formatFoodRowAmountLabel(item),
        group: entry.serving.group,
        groupLabel: item.meal.trim() || sourceGroupName?.trim() || '',
        time: entry.serving.time || item.time || '',
        seconds: entry.serving.seconds ?? 0,
        translationId: entry.serving.translationId ?? 0,
      };
      return foodEntry;
    });

    const distinctGroups = new Set(entries.map((e) => e.group));
    const singleGroupIndex = distinctGroups.size === 1 ? entries[0].group : null;
    const singleGroupLabel =
      singleGroupIndex !== null ? entries[0].groupLabel || sourceGroupName?.trim() || '' : '';

    this.foodClipboard = {
      sourceIsoDate: isoDate,
      sourceGroupIndex: singleGroupIndex,
      sourceGroupLabel: singleGroupLabel,
      entries,
      copiedAtMs: Date.now(),
    };

    this.deps.workbenchShell.render(this.getLayoutState());
    this.renderDayView();

    const summary = buildClipboardSummaryLabel(this.foodClipboard);
    this.showToast(`Copied ${summary}. Press Ctrl+V to paste.`, 'success', 2600);
  }

  private async pasteFoodClipboard(isoDate: string, targetGroupName?: string): Promise<void> {
    const clipboard = this.foodClipboard;
    if (!clipboard || clipboard.entries.length === 0) {
      this.showToast('Diary clipboard is empty.', 'info', 2200);
      return;
    }
    const targetDate = parseIsoDateKey(isoDate);
    if (!targetDate) return;

    let workingSnapshot = this.daySnapshots.get(isoDate) ?? this.buildEmptyDaySnapshot(isoDate);
    let workingServings = this.deps.daySync.getCapturedServings(isoDate) ?? [];
    let workingExercises = this.deps.daySync.getCapturedExercises(isoDate) ?? [];
    let workingBiometrics = this.deps.daySync.getCapturedBiometrics(isoDate) ?? [];
    let workingNotes = this.deps.daySync.getCapturedNotes(isoDate) ?? [];
    if (
      (workingServings.length === 0 && workingSnapshot.foodCount > 0) ||
      (workingExercises.length === 0 && workingSnapshot.exerciseCount > 0) ||
      (workingBiometrics.length === 0 && (workingSnapshot.biometricCount ?? 0) > 0) ||
      (workingNotes.length === 0 && workingSnapshot.noteCount > 0)
    ) {
      const fetched = await this.deps.directClient.fetchDayInfoEntries(targetDate);
      if (fetched) {
        this.deps.daySync.setCapturedServings(isoDate, fetched.servings);
        this.deps.daySync.setCapturedExercises(isoDate, fetched.exercises);
        this.deps.daySync.setCapturedBiometrics(isoDate, fetched.biometrics);
        this.deps.daySync.setCapturedNotes(isoDate, fetched.notes);
        workingServings = fetched.servings;
        workingExercises = fetched.exercises;
        workingBiometrics = fetched.biometrics;
        workingNotes = fetched.notes;
      }
    }

    const mealGroups = buildDayMealGroupOptions(
      workingSnapshot,
      workingServings,
      this.knownDiaryGroups
    );
    const explicitGroup = this.resolveMealGroupOptionByName(mealGroups, targetGroupName);

    const sourceProfiles = this.dayNutrientProfiles.get(clipboard.sourceIsoDate);
    const targetProfiles = this.dayNutrientProfiles.get(isoDate);
    const missingProfileIds = Array.from(
      new Set(
        clipboard.entries
          .filter((e): e is FoodClipboardEntry => e.kind === 'food')
          .map((e) => e.foodId)
          .filter((id) => !sourceProfiles?.has(id) && !targetProfiles?.has(id))
      )
    );
    const cachedLookup =
      missingProfileIds.length > 0
        ? await this.deps.foodNutrientCache.getMany(missingProfileIds)
        : new Map<number, CachedFoodNutrientProfile>();

    const runningOrders = new Map<number, number>();
    const nextOrderForGroup = (groupIdx: number): number => {
      if (!runningOrders.has(groupIdx)) {
        const first =
          computeNextGroupOrderForAllEntries(
            workingServings,
            workingExercises,
            workingNotes,
            groupIdx,
            1,
            workingBiometrics
          )[0] ?? 1;
        runningOrders.set(groupIdx, first);
        return first;
      }
      const next = (runningOrders.get(groupIdx) ?? 1) + 1;
      runningOrders.set(groupIdx, next);
      return next;
    };

    const now = new Date();
    const extraProfiles: CachedFoodNutrientProfile[] = [];
    type PlannedPasteFood = {
      kind: 'food';
      tempId: string;
      entry: FoodClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number };
    };
    type PlannedPasteExercise = {
      kind: 'exercise';
      tempId: string;
      entry: ExerciseClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number } | null;
      timeStr: string;
    };
    type PlannedPasteBiometric = {
      kind: 'biometric';
      tempId: string;
      entry: BiometricClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number } | null;
      timeStr: string;
    };
    type PlannedPasteNote = {
      kind: 'note';
      tempId: string;
      entry: NoteClipboardEntry;
      targetGroupIndex: number;
      order: number;
      hms: { hour: number; minute: number; second: number } | null;
      timeStr: string;
    };
    const plannedAdds: Array<
      PlannedPasteFood | PlannedPasteExercise | PlannedPasteBiometric | PlannedPasteNote
    > = [];

    for (const entry of clipboard.entries) {
      const targetGroupIndex = explicitGroup
        ? explicitGroup.index
        : mealGroups.some((g) => g.index === entry.group)
          ? entry.group
          : (mealGroups[0]?.index ?? entry.group);
      const targetGroupLabel =
        explicitGroup?.label ||
        mealGroups.find((g) => g.index === targetGroupIndex)?.label ||
        entry.groupLabel ||
        '';
      const order = nextOrderForGroup(targetGroupIndex);
      const tempId = createPendingServingId();

      if (entry.kind === 'note') {
        const hasOrigTime = Boolean(parseServingTimeParts(entry.time, entry.seconds));
        const hms = hasOrigTime
          ? resolvePastedTimestamp({
              originalTime: entry.time,
              originalSeconds: entry.seconds,
              sourceIsoDate: clipboard.sourceIsoDate,
              targetIsoDate: isoDate,
              sourceGroupIndex: entry.group,
              targetGroupIndex,
              preserveOriginalTime: true,
              now,
            })
          : null;
        const timeStr = hms ? this.formatOptimisticTime(hms.hour, hms.minute) : '';
        const step = applyOptimisticAddNote(
          workingSnapshot,
          workingNotes,
          {
            kind: 'note',
            time: timeStr,
            meal: targetGroupLabel,
            name: entry.text,
            weight: null,
            weightType: '',
            calories: null,
            calorieType: '',
          },
          {
            entryId: tempId,
            userId: this.deps.directClient.getContext().userId ?? 0,
            text: entry.text,
            metadata: null,
            group: targetGroupIndex,
            order,
            time: timeStr,
            seconds: hms?.second ?? 0,
            shortVal: 0,
          }
        );
        workingSnapshot = step.snapshot;
        workingNotes = step.notes;
        plannedAdds.push({
          kind: 'note',
          tempId,
          entry,
          targetGroupIndex,
          order,
          hms,
          timeStr,
        });
        continue;
      }

      if (entry.kind === 'exercise') {
        const hasOrigTime = Boolean(parseServingTimeParts(entry.time, entry.seconds));
        const hms = hasOrigTime
          ? resolvePastedTimestamp({
              originalTime: entry.time,
              originalSeconds: entry.seconds,
              sourceIsoDate: clipboard.sourceIsoDate,
              targetIsoDate: isoDate,
              sourceGroupIndex: entry.group,
              targetGroupIndex,
              preserveOriginalTime: true,
              now,
            })
          : null;
        const timeStr = hms ? this.formatOptimisticTime(hms.hour, hms.minute) : '';
        const negativeCalories =
          entry.calories === 0 ? 0 : -Math.abs(entry.calories);
        const step = applyOptimisticAddExercise(
          workingSnapshot,
          workingExercises,
          {
            kind: 'exercise',
            time: timeStr,
            meal: targetGroupLabel,
            name: entry.name,
            weight: entry.minutes,
            weightType: 'min',
            calories: negativeCalories === 0 ? 0 : Math.round(negativeCalories * 10) / 10,
            calorieType: workingSnapshot.calorieType || 'kcal',
          },
          {
            entryId: tempId,
            userId: this.deps.directClient.getContext().userId ?? 0,
            activityId: entry.activityId,
            categoryId: entry.activitySpecId,
            extraInt: entry.calorieOverride ? 1 : 0,
            calories: negativeCalories,
            field7: 0,
            field8: 0,
            minutes: entry.minutes,
            name: entry.name,
            group: targetGroupIndex,
            order,
            source: null,
            time: timeStr,
            seconds: hms?.second ?? 0,
            weight: entry.weightLbs,
            shortVal: 0,
          }
        );
        workingSnapshot = step.snapshot;
        workingExercises = step.exercises;
        plannedAdds.push({
          kind: 'exercise',
          tempId,
          entry,
          targetGroupIndex,
          order,
          hms,
          timeStr,
        });
        continue;
      }

      if (entry.kind === 'biometric') {
        const hasOrigTime = Boolean(parseServingTimeParts(entry.time, entry.seconds));
        const hms = hasOrigTime
          ? resolvePastedTimestamp({
              originalTime: entry.time,
              originalSeconds: entry.seconds,
              sourceIsoDate: clipboard.sourceIsoDate,
              targetIsoDate: isoDate,
              sourceGroupIndex: entry.group,
              targetGroupIndex,
              preserveOriginalTime: true,
              now,
            })
          : null;
        const timeStr = hms ? this.formatOptimisticTime(hms.hour, hms.minute) : '';
        const step = applyOptimisticAddBiometric(
          workingSnapshot,
          workingBiometrics,
          {
            kind: 'biometric',
            time: timeStr,
            meal: targetGroupLabel,
            name: entry.metricName,
            weight: entry.amount,
            weightType: normalizeBiometricUnitLabel(entry.unitName),
            calories: null,
            calorieType: '',
          },
          {
            entryId: tempId,
            userId: this.deps.directClient.getContext().userId ?? 0,
            metricId: entry.metricId,
            unitId: entry.unitId,
            amount: entry.amount,
            group: targetGroupIndex,
            order,
            time: timeStr,
            seconds: hms?.second ?? 0,
            meta: entry.meta,
            externalId: null,
            source: null,
            shortVal: 0,
            extraIntObj: entry.extraIntObj,
            field9: entry.field9,
            field10: entry.field10,
          }
        );
        workingSnapshot = step.snapshot;
        workingBiometrics = step.biometrics;
        plannedAdds.push({
          kind: 'biometric',
          tempId,
          entry,
          targetGroupIndex,
          order,
          hms,
          timeStr,
        });
        continue;
      }

      const hms = resolvePastedTimestamp({
        originalTime: entry.time,
        originalSeconds: entry.seconds,
        sourceIsoDate: clipboard.sourceIsoDate,
        targetIsoDate: isoDate,
        sourceGroupIndex: entry.group,
        targetGroupIndex,
        preserveOriginalTime: true,
        now,
      });
      const profile =
        targetProfiles?.get(entry.foodId) ??
        sourceProfiles?.get(entry.foodId) ??
        cachedLookup.get(entry.foodId) ??
        null;
      if (profile) extraProfiles.push(profile);

      const preview = profile
        ? computeFoodServingPreview(profile, null, entry.quantity)
        : null;
      const amountParts = this.parseAmountLabelParts(entry.amountLabel, entry.quantity);
      const timeStr = this.formatOptimisticTime(hms.hour, hms.minute);

      const step = applyOptimisticAddFood(
        workingSnapshot,
        workingServings,
        {
          kind: 'food',
          time: timeStr,
          meal: targetGroupLabel,
          name: entry.foodName,
          weight: amountParts.weight,
          weightType: amountParts.weightType,
          calories: preview ? Math.round(preview.calories * 10) / 10 : null,
          calorieType: workingSnapshot.calorieType || 'kcal',
        },
        {
          servingId: tempId,
          foodId: entry.foodId,
          measureId: entry.measureId,
          quantity: entry.quantity,
          group: targetGroupIndex,
          order,
          time: timeStr,
          seconds: hms.second,
          translationId: entry.translationId,
        }
      );
      workingSnapshot = step.snapshot;
      workingServings = step.servings;
      plannedAdds.push({
        kind: 'food',
        tempId,
        entry,
        targetGroupIndex,
        order,
        hms,
      });
    }

    const knownRealIdsBeforePaste = new Set(
      (this.deps.daySync.getCapturedServings(isoDate) ?? [])
        .map((s) => s.servingId)
        .filter((id): id is string => Boolean(id) && !isPendingServingId(id))
    );

    this.deps.daySync.setCapturedExercises(isoDate, workingExercises);
    this.deps.daySync.setCapturedBiometrics(isoDate, workingBiometrics);
    this.deps.daySync.setCapturedNotes(isoDate, workingNotes);
    this.commitOptimisticDayState(isoDate, workingSnapshot, workingServings, extraProfiles);

    const plannedFoods = plannedAdds.filter((a): a is PlannedPasteFood => a.kind === 'food');
    const pasteSummary = buildClipboardSummaryLabel(clipboard);

    this.deps.syncQueue.enqueue({
      isoDate,
      label: `Pasting ${pasteSummary}…`,
      run: async (ctx) => {
        const reconciledIds = new Set(knownRealIdsBeforePaste);
        for (const add of plannedAdds) {
          if (add.kind === 'note') {
            const saved = await this.deps.directClient.saveDiaryNote({
              date: targetDate,
              noteId: null,
              text: add.entry.text,
              group: add.targetGroupIndex,
              order: add.order,
              hour: add.hms?.hour ?? null,
              minute: add.hms?.minute ?? null,
              second: add.hms?.second ?? null,
              deleteExistingPhoto: false,
            });
            ctx.registerReconciledServingId(add.tempId, saved.entryId);
            this.replaceTempNoteIdInCache(isoDate, add.tempId, saved.entryId);
          } else if (add.kind === 'exercise') {
            const added = await this.deps.directClient.addExercise({
              date: targetDate,
              activityId: add.entry.activityId,
              activitySpecId: add.entry.activitySpecId,
              calorieOverride: add.entry.calorieOverride,
              calories: add.entry.calories === 0 ? 0 : -Math.abs(add.entry.calories),
              minutes: add.entry.minutes,
              name: add.entry.name,
              group: add.targetGroupIndex,
              order: add.order,
              hour: add.hms?.hour ?? null,
              minute: add.hms?.minute ?? null,
              second: add.hms?.second ?? null,
              weightLbs: add.entry.weightLbs,
            });
            ctx.registerReconciledServingId(add.tempId, added.entryId);
            this.replaceTempExerciseIdInCache(isoDate, add.tempId, added.entryId);
          } else if (add.kind === 'biometric') {
            const added = await this.deps.directClient.addBiometric({
              date: targetDate,
              metricId: add.entry.metricId,
              unitId: add.entry.unitId,
              amount: add.entry.amount,
              group: add.targetGroupIndex,
              order: add.order,
              hour: add.hms?.hour ?? null,
              minute: add.hms?.minute ?? null,
              second: add.hms?.second ?? null,
              meta: add.entry.meta,
              extraIntObj: add.entry.extraIntObj,
              field9: add.entry.field9,
              field10: add.entry.field10,
            });
            ctx.registerReconciledServingId(add.tempId, added.entryId);
            this.replaceTempBiometricIdInCache(isoDate, add.tempId, added.entryId);
          } else {
            await this.deps.directClient.addFoodServing({
              date: targetDate,
              foodId: add.entry.foodId,
              foodName: add.entry.foodName,
              measure: null,
              measureId: add.entry.measureId,
              quantity: add.entry.quantity,
              hour: add.hms.hour,
              minute: add.hms.minute,
              second: add.hms.second,
              group: add.targetGroupIndex,
              order: add.order,
              translationId: add.entry.translationId,
            });
          }
        }
        if (plannedFoods.length > 0) {
          const serverServings = await this.deps.directClient.fetchDayInfoServings(targetDate);
          if (serverServings) {
            for (const add of plannedFoods) {
              const realId = matchReconciledServerServingId(serverServings, reconciledIds, {
                foodId: add.entry.foodId,
                measureId: add.entry.measureId,
                group: add.targetGroupIndex,
                quantity: add.entry.quantity,
              });
              if (realId) {
                reconciledIds.add(realId);
                ctx.registerReconciledServingId(add.tempId, realId);
                this.replaceTempServingIdInCache(isoDate, add.tempId, realId);
              }
            }
          }
        }
      },
    });

    const destLabel = explicitGroup
      ? ` into ${explicitGroup.label}`
      : ` on ${formatShortDisplayDate(targetDate)}`;
    this.showToast(`Pasted ${pasteSummary}${destLabel}.`, 'success', 2400);
  }

  private async openMoveFoodRowsModal(isoDate: string, rowIndices: number[]): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate) ?? null;
    if (!date || !snapshot) return;

    const resolved = await this.resolveMatchedEditableEntries(isoDate, date, rowIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const foodCount = resolved.paired.filter((p) => p.entry.kind === 'food').length;
    const exerciseCount = resolved.paired.filter((p) => p.entry.kind === 'exercise').length;
    const biometricCount = resolved.paired.filter((p) => p.entry.kind === 'biometric').length;
    const noteCount = resolved.paired.filter((p) => p.entry.kind === 'note').length;
    const onlyFoods = exerciseCount === 0 && biometricCount === 0 && noteCount === 0;
    const onlyExercises = foodCount === 0 && biometricCount === 0 && noteCount === 0;
    const onlyBiometrics = foodCount === 0 && exerciseCount === 0 && noteCount === 0;
    const onlyNotes = foodCount === 0 && exerciseCount === 0 && biometricCount === 0;
    const itemNounSingular = onlyFoods
      ? 'food'
      : onlyExercises
        ? 'exercise'
        : onlyBiometrics
          ? 'biometric'
          : onlyNotes
            ? 'note'
            : 'item';
    const itemNounPlural = onlyFoods
      ? 'foods'
      : onlyExercises
        ? 'exercises'
        : onlyBiometrics
          ? 'biometrics'
          : onlyNotes
            ? 'notes'
            : 'items';

    const distinctGroups = new Set(resolved.paired.map((p) => p.entry.group));
    const currentGroupIndex = distinctGroups.size === 1 ? resolved.paired[0].entry.group : null;

    const previewItems: DayTransferPreviewItem[] = resolved.paired.map(({ item, entry }) => ({
      foodName:
        item.name ||
        (entry.kind === 'note'
          ? 'Note'
          : entry.kind === 'exercise'
            ? 'Exercise'
            : entry.kind === 'biometric'
              ? 'Biometric'
              : 'Food'),
      amountLabel: this.formatFoodRowAmountLabel(item),
      groupLabel: item.meal.trim(),
    }));

    this.deps.dayTransferFoodModal.openMoveToGroup({
      date,
      theme: this.theme,
      items: previewItems,
      mealGroups: resolved.mealGroups,
      currentGroupIndex,
      itemNounSingular,
      itemNounPlural,
      onConfirm: async (targetGroupIndex, targetGroupLabel) => {
        const toMove = resolved.paired.filter((p) => p.entry.group !== targetGroupIndex);
        if (toMove.length === 0) {
          this.showToast(
            `Selected ${resolved.paired.length === 1 ? itemNounSingular : itemNounPlural} already in ${targetGroupLabel}.`,
            'info',
            2400
          );
          return;
        }
        const currentSnapshot = this.daySnapshots.get(isoDate) ?? snapshot;
        const currentServings = this.deps.daySync.getCapturedServings(isoDate) ?? resolved.servings;
        const currentExercises =
          this.deps.daySync.getCapturedExercises(isoDate) ?? resolved.exercises;
        const currentBiometrics =
          this.deps.daySync.getCapturedBiometrics(isoDate) ?? resolved.biometrics;
        const currentNotes = this.deps.daySync.getCapturedNotes(isoDate) ?? resolved.notes;

        const orders = computeNextGroupOrderForAllEntries(
          currentServings,
          currentExercises,
          currentNotes,
          targetGroupIndex,
          toMove.length,
          currentBiometrics
        );
        const orderChanges: UnifiedOrderChange[] = toMove.map(({ entry }, i) => ({
          entry,
          newGroup: targetGroupIndex,
          newOrder: orders[i],
        }));

        const next = applyOptimisticMoveOrReorderEntries(
          currentSnapshot,
          {
            servings: currentServings,
            exercises: currentExercises,
            biometrics: currentBiometrics,
            notes: currentNotes,
          },
          {
            movedRowIndices: toMove.map((p) => p.rowIndex),
            targetGroupLabel,
            targetRowIndex: null,
            position: 'end',
            orderChanges,
          }
        );
        this.deps.dayView.runSelectCommand?.('none');
        this.deps.daySync.setCapturedExercises(isoDate, next.exercises);
        this.deps.daySync.setCapturedBiometrics(isoDate, next.biometrics);
        this.deps.daySync.setCapturedNotes(isoDate, next.notes);
        this.commitOptimisticDayState(isoDate, next.snapshot, next.servings);

        this.deps.syncQueue.enqueue({
          isoDate,
          label:
            toMove.length === 1
              ? `Moving ${toMove[0].item.name} to ${targetGroupLabel}…`
              : `Moving ${toMove.length} ${itemNounPlural} to ${targetGroupLabel}…`,
          run: async (ctx) => {
            const orderPayload: UpdateOrdersEntryInput[] = [];
            for (const change of orderChanges) {
              const entry = change.entry;
              if (entry.kind === 'food') {
                const s = entry.serving;
                const parsedTime = parseServingTimeParts(s.time, s.seconds ?? 0);
                orderPayload.push({
                  kind: 'serving',
                  servingId: ctx.resolveServingId(s.servingId),
                  foodId: s.foodId,
                  measureId: s.measureId,
                  quantity: s.quantity,
                  group: change.newGroup,
                  order: change.newOrder,
                  hour: parsedTime?.hour ?? null,
                  minute: parsedTime?.minute ?? null,
                  second: parsedTime?.second ?? null,
                  translationId: s.translationId ?? 0,
                  shortVal: s.shortVal ?? 0,
                  flag1: s.flag1,
                  flag2: s.flag2,
                });
              } else if (entry.kind === 'exercise') {
                const ex = entry.exercise;
                const parsedTime = parseServingTimeParts(ex.time, ex.seconds ?? 0);
                orderPayload.push({
                  kind: 'exercise',
                  entryId: ctx.resolveServingId(ex.entryId),
                  activityId: ex.activityId,
                  categoryId: ex.categoryId,
                  extraInt: ex.extraInt,
                  calories: ex.calories,
                  field7: ex.field7,
                  field8: ex.field8,
                  minutes: ex.minutes,
                  name: ex.name,
                  group: change.newGroup,
                  order: change.newOrder,
                  source: ex.source,
                  hour: parsedTime?.hour ?? null,
                  minute: parsedTime?.minute ?? null,
                  second: parsedTime?.second ?? null,
                  weight: ex.weight,
                  shortVal: ex.shortVal ?? 0,
                });
              } else if (entry.kind === 'biometric') {
                const bio = entry.biometric;
                const parsedTime = parseServingTimeParts(bio.time, bio.seconds ?? 0);
                orderPayload.push({
                  kind: 'biometric',
                  entryId: ctx.resolveServingId(bio.entryId),
                  metricId: bio.metricId,
                  unitId: bio.unitId,
                  amount: bio.amount,
                  group: change.newGroup,
                  order: change.newOrder,
                  hour: parsedTime?.hour ?? null,
                  minute: parsedTime?.minute ?? null,
                  second: parsedTime?.second ?? null,
                  meta: bio.meta,
                  externalId: bio.externalId,
                  source: bio.source,
                  shortVal: bio.shortVal ?? 0,
                  extraIntObj: bio.extraIntObj,
                  field9: bio.field9,
                  field10: bio.field10,
                });
              } else {
                const n = entry.note;
                const parsedTime = parseServingTimeParts(n.time, n.seconds ?? 0);
                orderPayload.push({
                  kind: 'note',
                  entryId: ctx.resolveServingId(n.entryId),
                  metadata: n.metadata,
                  text: n.text,
                  group: change.newGroup,
                  order: change.newOrder,
                  hour: parsedTime?.hour ?? null,
                  minute: parsedTime?.minute ?? null,
                  second: parsedTime?.second ?? null,
                  shortVal: n.shortVal ?? 0,
                });
              }
            }
            await this.deps.directClient.updateDiaryOrders(date, orderPayload);
          },
        });

        this.showToast(
          toMove.length === 1
            ? `Moved ${toMove[0].item.name} to ${targetGroupLabel}.`
            : `Moved ${toMove.length} ${itemNounPlural} to ${targetGroupLabel}.`,
          'success',
          2400
        );
      },
    });
  }

  private async openCopyFoodsToDateModal(
    isoDate: string,
    scope: 'selection' | 'group' | 'day',
    rowIndices?: number[],
    groupName?: string
  ): Promise<void> {
    const sourceDate = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate) ?? null;
    if (!sourceDate || !snapshot) return;

    let targetIndices = rowIndices ?? [];
    if (scope === 'day') {
      targetIndices = [];
      for (let i = 0; i < snapshot.foods.length; i++) {
        const kind = snapshot.foods[i].kind ?? 'food';
        if (kind === 'food' || kind === 'exercise' || kind === 'biometric' || kind === 'note') {
          targetIndices.push(i);
        }
      }
    }
    if (targetIndices.length === 0) {
      this.showToast('No food, exercise, biometric, or note items to copy.', 'info', 2400);
      return;
    }

    const resolved = await this.resolveMatchedEditableEntries(isoDate, sourceDate, targetIndices);
    if (!resolved || resolved.paired.length === 0) return;

    const foodCount = resolved.paired.filter((p) => p.entry.kind === 'food').length;
    const exerciseCount = resolved.paired.filter((p) => p.entry.kind === 'exercise').length;
    const biometricCount = resolved.paired.filter((p) => p.entry.kind === 'biometric').length;
    const noteCount = resolved.paired.filter((p) => p.entry.kind === 'note').length;
    const onlyFoods = exerciseCount === 0 && biometricCount === 0 && noteCount === 0;
    const onlyExercises = foodCount === 0 && biometricCount === 0 && noteCount === 0;
    const onlyBiometrics = foodCount === 0 && exerciseCount === 0 && noteCount === 0;
    const onlyNotes = foodCount === 0 && exerciseCount === 0 && biometricCount === 0;
    const itemNounSingular = onlyFoods
      ? 'food'
      : onlyExercises
        ? 'exercise'
        : onlyBiometrics
          ? 'biometric'
          : onlyNotes
            ? 'note'
            : 'item';
    const itemNounPlural = onlyFoods
      ? 'foods'
      : onlyExercises
        ? 'exercises'
        : onlyBiometrics
          ? 'biometrics'
          : onlyNotes
            ? 'notes'
            : 'items';

    const scopeLabel =
      scope === 'day'
        ? 'Entire Day'
        : scope === 'group' && groupName
          ? groupName
          : resolved.paired.length === 1
            ? resolved.paired[0].item.name
            : onlyFoods
              ? `${resolved.paired.length} Selected Foods`
              : onlyExercises
                ? `${resolved.paired.length} Selected Exercises`
                : onlyBiometrics
                  ? `${resolved.paired.length} Selected Biometrics`
                  : onlyNotes
                    ? `${resolved.paired.length} Selected Notes`
                    : `${resolved.paired.length} Selected Items`;

    const previewItems: DayTransferPreviewItem[] = resolved.paired.map(({ item, entry }) => ({
      foodName:
        item.name ||
        (entry.kind === 'note'
          ? 'Note'
          : entry.kind === 'exercise'
            ? 'Exercise'
            : entry.kind === 'biometric'
              ? 'Biometric'
              : 'Food'),
      amountLabel: this.formatFoodRowAmountLabel(item),
      groupLabel: item.meal.trim(),
    }));

    this.deps.dayTransferFoodModal.openCopyToDate({
      sourceDate,
      theme: this.theme,
      scopeLabel,
      items: previewItems,
      mealGroups: resolved.mealGroups,
      defaultTargetGroupIndex: null,
      itemNounSingular,
      itemNounPlural,
      onConfirm: async ({
        targetDate,
        targetGroupIndex,
        targetGroupLabel,
        preserveOriginalTime,
      }) => {
        const targetIso = toIsoDateKey(targetDate);
        const now = new Date();
        const cachedTargetSnapshot = this.daySnapshots.get(targetIso) ?? null;
        const cachedTargetServings = this.deps.daySync.getCapturedServings(targetIso) ?? [];
        const cachedTargetExercises = this.deps.daySync.getCapturedExercises(targetIso) ?? [];
        const cachedTargetBiometrics = this.deps.daySync.getCapturedBiometrics(targetIso) ?? [];
        const cachedTargetNotes = this.deps.daySync.getCapturedNotes(targetIso) ?? [];
        const sourceProfiles = this.dayNutrientProfiles.get(isoDate);

        type PlannedCopyFood = {
          kind: 'food';
          tempId: string;
          item: DayFoodItem;
          serving: DayServingRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number };
        };
        type PlannedCopyExercise = {
          kind: 'exercise';
          tempId: string;
          item: DayFoodItem;
          exercise: DayExerciseRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number } | null;
        };
        type PlannedCopyBiometric = {
          kind: 'biometric';
          tempId: string;
          item: DayFoodItem;
          biometric: DayBiometricRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number } | null;
        };
        type PlannedCopyNote = {
          kind: 'note';
          tempId: string;
          item: DayFoodItem;
          note: DayNoteRef;
          destGroup: number;
          destGroupLabel: string;
          hms: { hour: number; minute: number; second: number } | null;
        };

        const plannedCopies: Array<
          PlannedCopyFood | PlannedCopyExercise | PlannedCopyBiometric | PlannedCopyNote
        > = resolved.paired.map(({ item, entry }) => {
          const destGroup = targetGroupIndex !== null ? targetGroupIndex : entry.group;
          const destGroupLabel =
            targetGroupIndex !== null
              ? targetGroupLabel
              : item.meal.trim() ||
                resolved.mealGroups.find((g) => g.index === destGroup)?.label ||
                '';

          if (entry.kind === 'note') {
            const origTime = entry.note.time || item.time || '';
            const hasOrigTime = Boolean(parseServingTimeParts(origTime, entry.note.seconds ?? 0));
            const hms = hasOrigTime
              ? resolvePastedTimestamp({
                  originalTime: origTime,
                  originalSeconds: entry.note.seconds ?? 0,
                  sourceIsoDate: isoDate,
                  targetIsoDate: targetIso,
                  sourceGroupIndex: entry.note.group,
                  targetGroupIndex: destGroup,
                  preserveOriginalTime,
                  now,
                })
              : null;
            return {
              kind: 'note',
              tempId: createPendingServingId(),
              item,
              note: entry.note,
              destGroup,
              destGroupLabel,
              hms,
            };
          }

          if (entry.kind === 'exercise') {
            const origTime = entry.exercise.time || item.time || '';
            const hasOrigTime = Boolean(
              parseServingTimeParts(origTime, entry.exercise.seconds ?? 0)
            );
            const hms = hasOrigTime
              ? resolvePastedTimestamp({
                  originalTime: origTime,
                  originalSeconds: entry.exercise.seconds ?? 0,
                  sourceIsoDate: isoDate,
                  targetIsoDate: targetIso,
                  sourceGroupIndex: entry.exercise.group,
                  targetGroupIndex: destGroup,
                  preserveOriginalTime,
                  now,
                })
              : null;
            return {
              kind: 'exercise',
              tempId: createPendingServingId(),
              item,
              exercise: entry.exercise,
              destGroup,
              destGroupLabel,
              hms,
            };
          }

          if (entry.kind === 'biometric') {
            const origTime = entry.biometric.time || item.time || '';
            const hasOrigTime = Boolean(
              parseServingTimeParts(origTime, entry.biometric.seconds ?? 0)
            );
            const hms = hasOrigTime
              ? resolvePastedTimestamp({
                  originalTime: origTime,
                  originalSeconds: entry.biometric.seconds ?? 0,
                  sourceIsoDate: isoDate,
                  targetIsoDate: targetIso,
                  sourceGroupIndex: entry.biometric.group,
                  targetGroupIndex: destGroup,
                  preserveOriginalTime,
                  now,
                })
              : null;
            return {
              kind: 'biometric',
              tempId: createPendingServingId(),
              item,
              biometric: entry.biometric,
              destGroup,
              destGroupLabel,
              hms,
            };
          }

          const hms = resolvePastedTimestamp({
            originalTime: entry.serving.time || item.time || '',
            originalSeconds: entry.serving.seconds ?? 0,
            sourceIsoDate: isoDate,
            targetIsoDate: targetIso,
            sourceGroupIndex: entry.serving.group,
            targetGroupIndex: destGroup,
            preserveOriginalTime,
            now,
          });
          return {
            kind: 'food',
            tempId: createPendingServingId(),
            item,
            serving: entry.serving,
            destGroup,
            destGroupLabel,
            hms,
          };
        });

        // If target date is already cached/open, update it optimistically right away!
        if (cachedTargetSnapshot) {
          let workingSnapshot = cachedTargetSnapshot;
          let workingServings = cachedTargetServings;
          let workingExercises = cachedTargetExercises;
          let workingBiometrics = cachedTargetBiometrics;
          let workingNotes = cachedTargetNotes;
          const extraProfiles: CachedFoodNutrientProfile[] = [];
          const localRunningOrders = new Map<number, number>();
          const nextLocalOrder = (groupIdx: number): number => {
            if (!localRunningOrders.has(groupIdx)) {
              const first =
                computeNextGroupOrderForAllEntries(
                  workingServings,
                  workingExercises,
                  workingNotes,
                  groupIdx,
                  1,
                  workingBiometrics
                )[0] ?? 1;
              localRunningOrders.set(groupIdx, first);
              return first;
            }
            const next = (localRunningOrders.get(groupIdx) ?? 1) + 1;
            localRunningOrders.set(groupIdx, next);
            return next;
          };

          for (const cp of plannedCopies) {
            if (cp.kind === 'note') {
              const timeStr = cp.hms ? this.formatOptimisticTime(cp.hms.hour, cp.hms.minute) : '';
              const step = applyOptimisticAddNote(
                workingSnapshot,
                workingNotes,
                {
                  ...cp.item,
                  kind: 'note',
                  time: timeStr,
                  meal: cp.destGroupLabel,
                },
                {
                  entryId: cp.tempId,
                  userId: this.deps.directClient.getContext().userId ?? 0,
                  text: cp.note.text || cp.item.name,
                  metadata: null,
                  group: cp.destGroup,
                  order: nextLocalOrder(cp.destGroup),
                  time: timeStr,
                  seconds: cp.hms?.second ?? 0,
                  shortVal: 0,
                }
              );
              workingSnapshot = step.snapshot;
              workingNotes = step.notes;
              continue;
            }

            if (cp.kind === 'exercise') {
              const timeStr = cp.hms ? this.formatOptimisticTime(cp.hms.hour, cp.hms.minute) : '';
              const negativeCalories =
                cp.exercise.calories === 0 ? 0 : -Math.abs(cp.exercise.calories);
              const step = applyOptimisticAddExercise(
                workingSnapshot,
                workingExercises,
                {
                  ...cp.item,
                  kind: 'exercise',
                  time: timeStr,
                  meal: cp.destGroupLabel,
                },
                {
                  entryId: cp.tempId,
                  userId: this.deps.directClient.getContext().userId ?? 0,
                  activityId: cp.exercise.activityId,
                  categoryId: cp.exercise.categoryId,
                  extraInt: cp.exercise.extraInt,
                  calories: negativeCalories,
                  field7: 0,
                  field8: 0,
                  minutes: cp.exercise.minutes,
                  name: cp.exercise.name || cp.item.name,
                  group: cp.destGroup,
                  order: nextLocalOrder(cp.destGroup),
                  source: null,
                  time: timeStr,
                  seconds: cp.hms?.second ?? 0,
                  weight: cp.exercise.weight,
                  shortVal: 0,
                }
              );
              workingSnapshot = step.snapshot;
              workingExercises = step.exercises;
              continue;
            }

            if (cp.kind === 'biometric') {
              const timeStr = cp.hms ? this.formatOptimisticTime(cp.hms.hour, cp.hms.minute) : '';
              const step = applyOptimisticAddBiometric(
                workingSnapshot,
                workingBiometrics,
                {
                  ...cp.item,
                  kind: 'biometric',
                  time: timeStr,
                  meal: cp.destGroupLabel,
                },
                {
                  entryId: cp.tempId,
                  userId: this.deps.directClient.getContext().userId ?? 0,
                  metricId: cp.biometric.metricId,
                  unitId: cp.biometric.unitId,
                  amount: cp.biometric.amount,
                  group: cp.destGroup,
                  order: nextLocalOrder(cp.destGroup),
                  time: timeStr,
                  seconds: cp.hms?.second ?? 0,
                  meta: cp.biometric.meta,
                  externalId: null,
                  source: null,
                  shortVal: 0,
                  extraIntObj: cp.biometric.extraIntObj,
                  field9: cp.biometric.field9,
                  field10: cp.biometric.field10,
                }
              );
              workingSnapshot = step.snapshot;
              workingBiometrics = step.biometrics;
              continue;
            }

            const p = sourceProfiles?.get(cp.serving.foodId);
            if (p) extraProfiles.push(p);
            const timeStr = this.formatOptimisticTime(cp.hms.hour, cp.hms.minute);
            const step = applyOptimisticAddFood(
              workingSnapshot,
              workingServings,
              {
                ...cp.item,
                time: timeStr,
                meal: cp.destGroupLabel,
              },
              {
                servingId: cp.tempId,
                foodId: cp.serving.foodId,
                measureId: cp.serving.measureId,
                quantity: cp.serving.quantity,
                group: cp.destGroup,
                order: nextLocalOrder(cp.destGroup),
                time: timeStr,
                seconds: cp.hms.second,
                translationId: cp.serving.translationId ?? 0,
              }
            );
            workingSnapshot = step.snapshot;
            workingServings = step.servings;
          }
          this.deps.daySync.setCapturedExercises(targetIso, workingExercises);
          this.deps.daySync.setCapturedBiometrics(targetIso, workingBiometrics);
          this.deps.daySync.setCapturedNotes(targetIso, workingNotes);
          this.commitOptimisticDayState(targetIso, workingSnapshot, workingServings, extraProfiles);
        }

        const knownRealIdsBeforeCopy = new Set(
          cachedTargetServings
            .map((s) => s.servingId)
            .filter((id): id is string => Boolean(id) && !isPendingServingId(id))
        );
        const plannedFoodCopies = plannedCopies.filter(
          (cp): cp is PlannedCopyFood => cp.kind === 'food'
        );

        this.deps.syncQueue.enqueue({
          isoDate: targetIso,
          label:
            plannedCopies.length === 1
              ? `Copying ${plannedCopies[0].item.name} to ${formatShortDisplayDate(targetDate)}…`
              : `Copying ${plannedCopies.length} ${itemNounPlural} to ${formatShortDisplayDate(targetDate)}…`,
          run: async (ctx) => {
            const fetchedTarget = await this.deps.directClient.fetchDayInfoEntries(targetDate);
            const targetServings =
              fetchedTarget?.servings ?? this.deps.daySync.getCapturedServings(targetIso) ?? [];
            const targetExercises =
              fetchedTarget?.exercises ?? this.deps.daySync.getCapturedExercises(targetIso) ?? [];
            const targetBiometrics =
              fetchedTarget?.biometrics ?? this.deps.daySync.getCapturedBiometrics(targetIso) ?? [];
            const targetNotes =
              fetchedTarget?.notes ?? this.deps.daySync.getCapturedNotes(targetIso) ?? [];

            const reconciledIds = new Set(knownRealIdsBeforeCopy);
            for (const s of targetServings) {
              if (s.servingId && !isPendingServingId(s.servingId)) {
                reconciledIds.add(s.servingId);
              }
            }

            const runningOrders = new Map<number, number>();
            const nextOrderForGroup = (groupIdx: number): number => {
              if (!runningOrders.has(groupIdx)) {
                const first =
                  computeNextGroupOrderForAllEntries(
                    targetServings,
                    targetExercises,
                    targetNotes,
                    groupIdx,
                    1,
                    targetBiometrics
                  )[0] ?? 1;
                runningOrders.set(groupIdx, first);
                return first;
              }
              const next = (runningOrders.get(groupIdx) ?? 1) + 1;
              runningOrders.set(groupIdx, next);
              return next;
            };

            for (const cp of plannedCopies) {
              const order = nextOrderForGroup(cp.destGroup);
              if (cp.kind === 'note') {
                const saved = await this.deps.directClient.saveDiaryNote({
                  date: targetDate,
                  noteId: null,
                  text: cp.note.text || cp.item.name,
                  group: cp.destGroup,
                  order,
                  hour: cp.hms?.hour ?? null,
                  minute: cp.hms?.minute ?? null,
                  second: cp.hms?.second ?? null,
                  deleteExistingPhoto: false,
                });
                ctx.registerReconciledServingId(cp.tempId, saved.entryId);
                this.replaceTempNoteIdInCache(targetIso, cp.tempId, saved.entryId);
              } else if (cp.kind === 'exercise') {
                const added = await this.deps.directClient.addExercise({
                  date: targetDate,
                  activityId: cp.exercise.activityId,
                  activitySpecId: cp.exercise.categoryId,
                  calorieOverride: cp.exercise.extraInt !== 0,
                  calories:
                    cp.exercise.calories === 0 ? 0 : -Math.abs(cp.exercise.calories),
                  minutes: cp.exercise.minutes,
                  name: cp.exercise.name || cp.item.name,
                  group: cp.destGroup,
                  order,
                  hour: cp.hms?.hour ?? null,
                  minute: cp.hms?.minute ?? null,
                  second: cp.hms?.second ?? null,
                  weightLbs: cp.exercise.weight,
                });
                ctx.registerReconciledServingId(cp.tempId, added.entryId);
                this.replaceTempExerciseIdInCache(targetIso, cp.tempId, added.entryId);
              } else if (cp.kind === 'biometric') {
                const added = await this.deps.directClient.addBiometric({
                  date: targetDate,
                  metricId: cp.biometric.metricId,
                  unitId: cp.biometric.unitId,
                  amount: cp.biometric.amount,
                  group: cp.destGroup,
                  order,
                  hour: cp.hms?.hour ?? null,
                  minute: cp.hms?.minute ?? null,
                  second: cp.hms?.second ?? null,
                  meta: cp.biometric.meta,
                  extraIntObj: cp.biometric.extraIntObj,
                  field9: cp.biometric.field9,
                  field10: cp.biometric.field10,
                });
                ctx.registerReconciledServingId(cp.tempId, added.entryId);
                this.replaceTempBiometricIdInCache(targetIso, cp.tempId, added.entryId);
              } else {
                await this.deps.directClient.addFoodServing({
                  date: targetDate,
                  foodId: cp.serving.foodId,
                  foodName: cp.item.name || `Food #${cp.serving.foodId}`,
                  measure: null,
                  measureId: cp.serving.measureId,
                  quantity: cp.serving.quantity,
                  hour: cp.hms.hour,
                  minute: cp.hms.minute,
                  second: cp.hms.second,
                  group: cp.destGroup,
                  order,
                  translationId: cp.serving.translationId ?? 0,
                });
              }
            }

            if (plannedFoodCopies.length > 0) {
              const refreshed = await this.deps.directClient.fetchDayInfoServings(targetDate);
              if (refreshed) {
                for (const cp of plannedFoodCopies) {
                  const realId = matchReconciledServerServingId(refreshed, reconciledIds, {
                    foodId: cp.serving.foodId,
                    measureId: cp.serving.measureId,
                    group: cp.destGroup,
                    quantity: cp.serving.quantity,
                  });
                  if (realId) {
                    reconciledIds.add(realId);
                    ctx.registerReconciledServingId(cp.tempId, realId);
                    this.replaceTempServingIdInCache(targetIso, cp.tempId, realId);
                  }
                }
              }
            }
          },
        });

        const destGroupSuffix = targetGroupIndex !== null ? ` (${targetGroupLabel})` : '';
        this.showToast(
          `Copied ${plannedCopies.length} ${plannedCopies.length === 1 ? itemNounSingular : itemNounPlural} to ${formatShortDisplayDate(targetDate)}${destGroupSuffix}.`,
          'success',
          2600
        );
      },
    });
  }

  private async reorderOrMoveFoodRows(
    isoDate: string,
    draggedRowIndices: number[],
    targetGroupName: string,
    targetRowIndex: number | null,
    position: DropInsertPosition
  ): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate) ?? null;
    if (!date || !snapshot || draggedRowIndices.length === 0) return;

    const { servings, exercises, biometrics, notes, profilesById, biometricCatalog } =
      await this.ensureDayEntriesAndProfilesForIso(isoDate, date);
    const allEntries = buildDayOrderedEntryRefs(servings, exercises, notes, biometrics);
    if (allEntries.length === 0) {
      this.showToast(
        'Could not locate diary entry order in Cronometer. Try clicking Refresh first.',
        'error',
        3400
      );
      return;
    }

    const mealGroups = buildDayMealGroupOptions(snapshot, servings, this.knownDiaryGroups);
    const targetGroupOpt = this.resolveMealGroupOptionByName(mealGroups, targetGroupName);
    const mealGroupIndexByName = new Map<string, number>();
    for (const grp of mealGroups) {
      mealGroupIndexByName.set(grp.label.trim().toLowerCase(), grp.index);
    }

    const indicesToMatch =
      targetRowIndex !== null ? [...draggedRowIndices, targetRowIndex] : [...draggedRowIndices];
    const matchedMap = matchDayRowsToOrderedEntries({
      foods: snapshot.foods,
      rowIndices: indicesToMatch,
      servings,
      exercises,
      biometrics,
      notes,
      profilesById,
      biometricCatalog,
      mealGroupIndexByName,
    });

    const draggedKeys: string[] = [];
    for (const rowIdx of draggedRowIndices) {
      const entry = matchedMap.get(rowIdx);
      if (entry) draggedKeys.push(entry.key);
    }
    if (draggedKeys.length === 0) return;

    let targetKey: string | null = null;
    let targetGroupIndex: number | null = targetGroupOpt?.index ?? null;
    if (targetRowIndex !== null && targetRowIndex >= 0 && targetRowIndex < snapshot.foods.length) {
      const targetEntry = matchedMap.get(targetRowIndex);
      if (targetEntry) {
        targetKey = targetEntry.key;
        if (targetGroupIndex === null) {
          targetGroupIndex = targetEntry.group;
        }
      }
    }
    if (targetGroupIndex === null) return;

    const changes = computeUnifiedReorderedGroupUpdates({
      allEntries,
      draggedKeys,
      targetGroupIndex,
      targetKey,
      dropPosition: position,
    });
    if (changes.length === 0) return;

    const destLabel = targetGroupOpt?.label || targetGroupName || 'group';
    const next = applyOptimisticMoveOrReorderEntries(
      snapshot,
      { servings, exercises, biometrics, notes },
      {
        movedRowIndices: draggedRowIndices,
        targetGroupLabel: destLabel,
        targetRowIndex,
        position,
        orderChanges: changes,
      }
    );
    this.deps.dayView.runSelectCommand?.('none');
    this.deps.daySync.setCapturedExercises(isoDate, next.exercises);
    this.deps.daySync.setCapturedBiometrics(isoDate, next.biometrics);
    this.deps.daySync.setCapturedNotes(isoDate, next.notes);
    this.commitOptimisticDayState(isoDate, next.snapshot, next.servings);

    this.deps.syncQueue.enqueue({
      isoDate,
      label:
        draggedKeys.length === 1
          ? `Reordering in ${destLabel}…`
          : `Reordering ${draggedKeys.length} entries in ${destLabel}…`,
      run: async (ctx) => {
        const orderPayload: UpdateOrdersEntryInput[] = [];
        for (const change of changes) {
          const entry = change.entry;
          if (entry.kind === 'food') {
            const s = entry.serving;
            const parsedTime = parseServingTimeParts(s.time, s.seconds ?? 0);
            orderPayload.push({
              kind: 'serving',
              servingId: ctx.resolveServingId(s.servingId),
              foodId: s.foodId,
              measureId: s.measureId,
              quantity: s.quantity,
              group: change.newGroup,
              order: change.newOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              translationId: s.translationId ?? 0,
              shortVal: s.shortVal ?? 0,
              flag1: s.flag1,
              flag2: s.flag2,
            });
          } else if (entry.kind === 'exercise') {
            const ex = entry.exercise;
            const parsedTime = parseServingTimeParts(ex.time, ex.seconds ?? 0);
            orderPayload.push({
              kind: 'exercise',
              entryId: ctx.resolveServingId(ex.entryId),
              activityId: ex.activityId,
              categoryId: ex.categoryId,
              extraInt: ex.extraInt,
              calories: ex.calories,
              field7: ex.field7,
              field8: ex.field8,
              minutes: ex.minutes,
              name: ex.name,
              group: change.newGroup,
              order: change.newOrder,
              source: ex.source,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              weight: ex.weight,
              shortVal: ex.shortVal ?? 0,
            });
          } else if (entry.kind === 'biometric') {
            const bio = entry.biometric;
            const parsedTime = parseServingTimeParts(bio.time, bio.seconds ?? 0);
            orderPayload.push({
              kind: 'biometric',
              entryId: ctx.resolveServingId(bio.entryId),
              metricId: bio.metricId,
              unitId: bio.unitId,
              amount: bio.amount,
              group: change.newGroup,
              order: change.newOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              meta: bio.meta,
              externalId: bio.externalId,
              source: bio.source,
              shortVal: bio.shortVal ?? 0,
              extraIntObj: bio.extraIntObj,
              field9: bio.field9,
              field10: bio.field10,
            });
          } else {
            const n = entry.note;
            const parsedTime = parseServingTimeParts(n.time, n.seconds ?? 0);
            orderPayload.push({
              kind: 'note',
              entryId: ctx.resolveServingId(n.entryId),
              metadata: n.metadata,
              text: n.text,
              group: change.newGroup,
              order: change.newOrder,
              hour: parsedTime?.hour ?? null,
              minute: parsedTime?.minute ?? null,
              second: parsedTime?.second ?? null,
              shortVal: n.shortVal ?? 0,
            });
          }
        }
        await this.deps.directClient.updateDiaryOrders(date, orderPayload);
      },
    });
  }

  private async openFoodInspectorForRow(isoDate: string, rowIndex: number): Promise<void> {
    const date = parseIsoDateKey(isoDate);
    const snapshot = this.daySnapshots.get(isoDate);
    if (!date || !snapshot || rowIndex < 0 || rowIndex >= snapshot.foods.length) return;
    const item = snapshot.foods[rowIndex];
    if ((item.kind ?? 'food') !== 'food') return;

    const seq = ++this.foodInspectorSeq;
    const effectiveTarget = this.resolveEffectiveCalorieTarget(snapshot);
    let servings = this.deps.daySync.getCapturedServings(isoDate) ?? [];
    let profilesById =
      this.dayNutrientProfiles.get(isoDate) ?? new Map<number, CachedFoodNutrientProfile>();

    const resolveMatch = (): {
      serving: ReturnType<typeof matchSelectedFoodRowsToServings>[number] | null;
      profile: CachedFoodNutrientProfile | null;
    } => {
      const matched = matchSelectedFoodRowsToServings(
        snapshot.foods,
        new Set([rowIndex]),
        servings,
        profilesById
      )[0] ?? null;
      const profile = matched ? (profilesById.get(matched.foodId) ?? null) : null;
      return { serving: matched, profile };
    };

    const initial = resolveMatch();
    const needsFetch = !initial.serving || !initial.profile;

    this.deps.dayFoodInspectorModal.open({
      date,
      theme: this.theme,
      item,
      serving: initial.serving,
      profile: initial.profile,
      loading: needsFetch,
      nutrientPrefs: this.dayViewNutrients,
      groupOrder: this.dayViewNutrientGroupOrder,
      calorieTargetKcal: effectiveTarget.targetKcal,
      onCopyTsv: (tsv, foodName) => {
        void this.writeClipboardText(tsv);
        this.showToast(`Copied nutrients for ${foodName} to clipboard.`, 'success', 2400);
      },
      onOpenNutrientPreferences: () => this.openPreferencesTab('nutrients'),
    });

    if (!needsFetch) return;

    try {
      if (servings.length === 0) {
        const fetchedServings = await this.deps.directClient.fetchDayInfoServings(date);
        if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
        if (fetchedServings) {
          this.deps.daySync.setCapturedServings(isoDate, fetchedServings);
          servings = fetchedServings;
        }
      }

      const uniqueFoodIds = Array.from(
        new Set(servings.map((s) => s.foodId).filter((id) => Number.isInteger(id) && id > 0))
      );
      if (uniqueFoodIds.length > 0 && profilesById.size === 0) {
        const cached = await this.deps.foodNutrientCache.getMany(uniqueFoodIds);
        if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
        profilesById = cached;
      }

      const afterServings = resolveMatch();
      let resolvedProfile = afterServings.profile;

      if (afterServings.serving && !resolvedProfile) {
        const fetchedProfile = await this.deps.directClient.fetchFoodNutrientProfile(
          afterServings.serving.foodId
        );
        if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
        if (fetchedProfile) {
          resolvedProfile = fetchedProfile;
          const nextMap = new Map(profilesById);
          nextMap.set(fetchedProfile.foodId, fetchedProfile);
          this.dayNutrientProfiles.set(isoDate, nextMap);
          await this.deps.foodNutrientCache.putMany([fetchedProfile]);
          void this.refreshNutrientCacheCount();
        }
      }

      this.deps.dayFoodInspectorModal.update({
        serving: afterServings.serving,
        profile: resolvedProfile,
        loading: false,
      });
    } catch (err) {
      if (seq !== this.foodInspectorSeq || !this.deps.dayFoodInspectorModal.isOpen()) return;
      const message = err instanceof Error ? err.message : String(err);
      this.deps.dayFoodInspectorModal.update({
        loading: false,
        errorMessage: `Could not load nutrient profile: ${message}`,
      });
    }
  }

  private openNutrientSpreadsheetTab(
    date: CalendarDate,
    scope: NutrientGroupId | 'all',
    focusNutrientKey?: string,
    mode: NutrientBreakdownMode = 'grouped',
    selectionContext?: DayViewNutrientSelectionContext
  ): void {
    this.ensureWorkbenchView();
    const tabId = toNutrientSheetMainTabId(date, scope);
    if (selectionContext) {
      this.sheetScopedSelections.set(tabId, selectionContext);
    } else {
      this.sheetScopedSelections.delete(tabId);
    }
    this.deps.nutrientSpreadsheetView.configureTab(tabId, {
      scope,
      mode,
      sortKey: focusNutrientKey,
      sortDir: 'desc',
    });
    const next = openMainTabState(this.openMainTabs, tabId);
    this.openMainTabs = next.openMainTabs;
    this.activeMainTab = next.activeMainTab;
    this.updatePinnedUI();
    const iso = toIsoDateKey(date);
    if (!this.dayNutrientProfiles.has(iso)) {
      void this.loadDayNutrients(date);
    }
  }

  /**
   * Resolves the day's servings (from captured GWT-RPC `getDayInfo` or on-demand RPC),
   * loads food nutrient profiles cache-first from IndexedDB (fetching only uncached IDs
   * in bounded parallel batches), and updates the Day View nutrient cards.
   */
  private async loadDayNutrients(
    date: CalendarDate,
    options: { forceFetchDayInfo?: boolean } = {}
  ): Promise<void> {
    const iso = toIsoDateKey(date);
    const seq = (this.dayNutrientsSeq.get(iso) ?? 0) + 1;
    this.dayNutrientsSeq.set(iso, seq);

    const existing = this.dayNutrientsMap.get(iso);
    let servings = options.forceFetchDayInfo
      ? null
      : this.deps.daySync.getCapturedServings(iso);

    if (servings === null) {
      this.dayNutrientsMap.set(iso, {
        loading: true,
        computation: existing?.computation ?? null,
      });
      this.renderDayView();

      const fetched = await this.deps.directClient.fetchDayInfoServings(date);
      if (this.dayNutrientsSeq.get(iso) !== seq) return;
      if (fetched !== null) {
        this.deps.daySync.setCapturedServings(iso, fetched);
        servings = fetched;
      } else {
        // Re-check passive cache in case getDayInfo completed while awaiting
        servings = this.deps.daySync.getCapturedServings(iso);
      }
    }

    if (servings === null) {
      const snapshot = this.daySnapshots.get(iso);
      if (snapshot && snapshot.foodCount === 0) {
        servings = [];
      } else {
        this.dayNutrientsMap.set(iso, {
          loading: false,
          computation: existing?.computation ?? null,
          servingsUnavailable: true,
        });
        this.renderDayView();
        return;
      }
    }

    const uniqueFoodIds = Array.from(
      new Set(servings.map((s) => s.foodId).filter((id) => Number.isInteger(id) && id > 0))
    );

    try {
      const profiles = await this.deps.foodNutrientCache.getMany(uniqueFoodIds);
      if (this.dayNutrientsSeq.get(iso) !== seq) return;

      const missingIds = uniqueFoodIds.filter((id) => !profiles.has(id));
      if (missingIds.length > 0) {
        this.dayNutrientsMap.set(iso, {
          loading: true,
          fetchingCount: missingIds.length,
          computation: existing?.computation ?? null,
        });
        this.renderDayView();

        const newlyFetched: CachedFoodNutrientProfile[] = [];
        const concurrency = Math.min(6, missingIds.length);
        let cursor = 0;

        const worker = async (): Promise<void> => {
          while (cursor < missingIds.length) {
            const idx = cursor++;
            const foodId = missingIds[idx];
            const profile = await this.deps.directClient.fetchFoodNutrientProfile(foodId);
            if (profile) {
              profiles.set(profile.foodId, profile);
              newlyFetched.push(profile);
            }
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        if (this.dayNutrientsSeq.get(iso) !== seq) return;

        if (newlyFetched.length > 0) {
          await this.deps.foodNutrientCache.putMany(newlyFetched);
          void this.refreshNutrientCacheCount();
        }
      }

      if (this.dayNutrientsSeq.get(iso) !== seq) return;
      this.dayNutrientProfiles.set(iso, profiles);
      const computation = computeDayNutrientSummary(
        servings,
        profiles,
        this.dayViewNutrients,
        this.dayViewNutrientGroupOrder
      );
      this.dayNutrientsMap.set(iso, {
        loading: false,
        computation,
      });
      this.renderDayView();
      this.renderNutrientSpreadsheetView();
    } catch (err) {
      if (this.dayNutrientsSeq.get(iso) !== seq) return;
      const message = err instanceof Error ? err.message : String(err);
      this.dayNutrientsMap.set(iso, {
        loading: false,
        computation: existing?.computation ?? null,
        error: `Could not calculate nutrients: ${message}`,
      });
      this.renderDayView();
      this.renderNutrientSpreadsheetView();
    }
  }

  private selectMainTab(tabId: MainTabId): void {
    if (!this.openMainTabs.includes(tabId)) return;
    this.activeMainTab = tabId;
    const dayDate = parseDayMainTabId(tabId);
    const sheetInfo = parseNutrientSheetMainTabId(tabId);
    if (dayDate) {
      this.deps.calendarPanel.setSelectedDate(dayDate);
    }
    this.updatePinnedUI();
    if (dayDate) {
      const needsFreshDayInfo = !this.daySnapshots.has(toIsoDateKey(dayDate));
      void this.syncAndLoadDayTab(dayDate, { forceFetchDayInfo: needsFreshDayInfo });
    } else if (sheetInfo && !this.dayNutrientProfiles.has(sheetInfo.isoDate)) {
      void this.loadDayNutrients(sheetInfo.date);
    }
  }

  private closeMainTab(tabId: MainTabId): void {
    if (tabId === 'preferences') {
      this.deps.preferencesView.clearScrollPositions?.();
    } else {
      const closedDay = parseDayMainTabId(tabId);
      if (closedDay) {
        this.deps.dayView.clearTabState?.(toIsoDateKey(closedDay));
      } else if (parseNutrientSheetMainTabId(tabId)) {
        this.sheetScopedSelections.delete(tabId);
        this.deps.nutrientSpreadsheetView.clearTabState(tabId);
      }
    }
    const next = closeMainTabState(this.openMainTabs, this.activeMainTab, tabId);
    this.openMainTabs = next.openMainTabs;
    this.activeMainTab = next.activeMainTab;
    const nextDayDate = parseDayMainTabId(this.activeMainTab);
    const nextSheet = parseNutrientSheetMainTabId(this.activeMainTab);
    if (nextDayDate) {
      this.deps.calendarPanel.setSelectedDate(nextDayDate);
    }
    this.updatePinnedUI();
    if (nextDayDate) {
      void this.syncAndLoadDayTab(nextDayDate);
    } else if (nextSheet && !this.dayNutrientProfiles.has(nextSheet.isoDate)) {
      void this.loadDayNutrients(nextSheet.date);
    }
  }

  private closeActiveMainTab(): void {
    if (!this.activeMainTab) return;
    this.closeMainTab(this.activeMainTab);
  }

  private closeAllMainTabs(): void {
    this.deps.dayView.clearAllTabStates?.();
    this.sheetScopedSelections.clear();
    this.deps.nutrientSpreadsheetView.clearAllTabStates();
    this.deps.preferencesView.clearScrollPositions?.();
    this.openMainTabs = [];
    this.activeMainTab = null;
    this.daySyncSeq += 1;
    this.dayLoadingIso = null;
    this.updatePinnedUI();
  }

  private renderDayView(): void {
    const activeDayDate =
      this.viewMode === 'workbench' ? parseDayMainTabId(this.activeMainTab) : null;
    const visible = Boolean(activeDayDate);
    const iso = activeDayDate ? toIsoDateKey(activeDayDate) : null;
    const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, this.workbenchSideWidth);

    const snapshot = iso ? (this.daySnapshots.get(iso) ?? null) : null;
    const effectiveTarget = this.resolveEffectiveCalorieTarget(snapshot);

    this.deps.dayView.render({
      visible,
      leftOffset,
      theme: this.theme,
      date: activeDayDate,
      snapshot,
      knownGroups: this.knownDiaryGroups,
      nutrientsState: iso ? (this.dayNutrientsMap.get(iso) ?? null) : null,
      servings: iso ? (this.deps.daySync.getCapturedServings(iso) ?? []) : [],
      profilesById: iso
        ? (this.dayNutrientProfiles.get(iso) ?? new Map<number, CachedFoodNutrientProfile>())
        : new Map<number, CachedFoodNutrientProfile>(),
      nutrientPrefs: this.dayViewNutrients,
      groupOrder: this.dayViewNutrientGroupOrder,
      loading: Boolean(iso && this.dayLoadingIso === iso),
      colors: this.dayViewColors,
      columnWidths: this.dayViewColumnWidths,
      icons: this.dayViewIcons,
      drinks: this.drinks,
      mappings: this.mappings,
      endings: this.endings,
      calorieTargetKcal: effectiveTarget.targetKcal,
      calorieTargetIsOverride: effectiveTarget.isOverride,
      clipboardCount: this.foodClipboard?.entries.length ?? 0,
      clipboardSummary: buildClipboardSummaryLabel(this.foodClipboard),
      resolveLucideSvg: (name) => this.deps.iconCatalog.getLucideInnerSvg(name),
    });
  }

  private renderNutrientSpreadsheetView(): void {
    const activeSheet =
      this.viewMode === 'workbench' ? parseNutrientSheetMainTabId(this.activeMainTab) : null;
    const visible = Boolean(activeSheet);
    const iso = activeSheet?.isoDate ?? null;
    const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, this.workbenchSideWidth);
    const nutrientsState = iso ? this.dayNutrientsMap.get(iso) : undefined;
    const tabId = visible ? (this.activeMainTab as `sheet:${string}`) : null;
    const scopedSelection = tabId ? this.sheetScopedSelections.get(tabId) : undefined;

    this.deps.nutrientSpreadsheetView.render({
      visible,
      tabId,
      leftOffset,
      theme: this.theme,
      date: activeSheet?.date ?? null,
      initialScope: activeSheet?.scope ?? 'all',
      servings: scopedSelection
        ? scopedSelection.servings
        : iso
          ? (this.deps.daySync.getCapturedServings(iso) ?? [])
          : [],
      profilesById: iso
        ? (this.dayNutrientProfiles.get(iso) ?? new Map<number, CachedFoodNutrientProfile>())
        : new Map<number, CachedFoodNutrientProfile>(),
      nutrientPrefs: this.dayViewNutrients,
      groupOrder: this.dayViewNutrientGroupOrder,
      selectionLabel: scopedSelection?.label,
      loading: Boolean(nutrientsState?.loading),
    });
  }

  private renderPreferencesView(): void {
    const visible =
      this.viewMode === 'workbench' &&
      this.openMainTabs.includes('preferences') &&
      this.activeMainTab === 'preferences';
    const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, this.workbenchSideWidth);

    this.deps.preferencesView.render({
      visible,
      leftOffset,
      theme: this.theme,
      activeSubTab: this.activePreferencesSubTab,
      savedPreferences: this.getCurrentUserPreferences(),
      h2Status: this.h2Status,
      cloudSyncBusy: this.cloudSyncBusy,
      lastCloudSyncNote: this.lastCloudSyncNote,
      lastCloudTargetLabel: this.getLastCloudTargetLabel(),
      apiProfiles: this.apiProfiles,
      watchTarget: this.watchTarget,
      shortcodes: this.shortcodes,
      mappings: this.mappings,
      drinks: this.drinks,
      endings: this.endings,
      exclusions: this.exclusions,
      nutrientCacheCount: this.nutrientCacheCount,
      detectedCalorieTargetKcal: this.detectedCalorieTargetKcal,
    });
  }

  private getLastCloudTargetLabel(): string | null {
    const parts: string[] = [];
    if (this.cloudExportProvider && this.cloudExportPath) {
      parts.push(`Last export: ${formatCloudDriveLabel(this.cloudExportProvider)} / ${this.cloudExportPath}`);
    }
    if (this.cloudImportProvider && this.cloudImportPath) {
      parts.push(`Last import: ${formatCloudDriveLabel(this.cloudImportProvider)} / ${this.cloudImportPath}`);
    }
    if (parts.length > 0) return parts.join('  •  ');
    if (this.h2Status.connected && this.h2Status.connectedCloudDrives.length > 0) {
      const defaultDrive = this.resolveSelectedCloudProvider();
      if (defaultDrive) {
        return `Default cloud location: ${formatCloudDriveLabel(defaultDrive)} / ${this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH}`;
      }
    }
    return null;
  }

  private async refreshH2BridgeStatus(forceReconnect = false): Promise<void> {
    const localOrigin = this.getLocalExtensionOrigin();
    this.h2Status = { ...this.h2Status, checking: true, extensionOrigin: localOrigin };
    this.renderPreferencesView();

    try {
      const response = await this.deps.messageBus.sendRuntimeMessage<H2BridgeStatusResponse>({
        action: 'h2_bridge_status',
        forceReconnect,
      });
      if (response?.success && response.status) {
        this.h2Status = {
          ...response.status,
          checking: false,
          extensionOrigin: response.status.extensionOrigin ?? localOrigin,
        };
      } else {
        this.h2Status = createDisconnectedH2Status(
          localOrigin,
          'UNREACHABLE',
          response?.error ?? 'Clockie H2 Bridge did not respond.'
        );
      }
    } catch (err) {
      this.h2Status = createDisconnectedH2Status(
        localOrigin,
        'UNREACHABLE',
        err instanceof Error ? err.message : String(err)
      );
    }

    if (this.h2Status.connected && this.h2Status.connectedCloudDrives.length > 0) {
      const selected = this.resolveSelectedCloudProvider();
      if (selected && selected !== this.cloudDriveProvider) {
        this.cloudDriveProvider = selected;
        void this.deps.storage.set({ sc_cloud_drive_provider: selected });
      }
    }

    this.renderPreferencesView();
  }

  private async saveUserPreferences(nextPrefs: UserPreferences): Promise<string> {
    const { canUseCloudDrive } = this.getEffectiveCloudDriveState();
    const cleanPath = (nextPrefs.cloudPrefsPath || this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH).trim();
    const safePath =
      canUseCloudDrive && nextPrefs.useCloudDrive
        ? normalizeCloudRelativePath(cleanPath || DEFAULT_CLOUD_PREFS_PATH)
        : cleanPath || DEFAULT_CLOUD_PREFS_PATH;

    this.directMode = nextPrefs.directMode;
    this.directAutoRefresh = nextPrefs.directAutoRefresh;
    this.onlyShowErrorMessages = nextPrefs.onlyShowErrorMessages;
    this.hideCookiePreferencesButton = nextPrefs.hideCookiePreferencesButton;
    this.hideSupportButton = nextPrefs.hideSupportButton;
    this.calendarPinnedMode = nextPrefs.calendarPinnedMode;
    this.calendarPinnedYearOffset = nextPrefs.calendarPinnedYearOffset;
    this.calendarPinnedFixedMonth = nextPrefs.calendarPinnedFixedMonth;
    this.calendarPinnedFixedYear = nextPrefs.calendarPinnedFixedYear;
    this.dayViewColors = normalizeDayViewColors(nextPrefs.dayViewColors);
    this.dayViewColumnWidths = normalizeDayViewColumnWidths(nextPrefs.dayViewColumnWidths);
    this.dayViewIcons = normalizeDayViewIcons(nextPrefs.dayViewIcons);
    this.dayViewNutrients = normalizeDayViewNutrients(nextPrefs.dayViewNutrients);
    this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
      nextPrefs.dayViewNutrientGroupOrder
    );
    this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
      nextPrefs.googleSheetsExportFolderPath
    );
    const trimmedFolderId = String(nextPrefs.googleSheetsExportFolderId ?? '').trim();
    this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(trimmedFolderId)
      ? trimmedFolderId
      : '';
    this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
      nextPrefs.dailyCalorieTargetOverride,
      null
    );
    this.excludedFoodSources = normalizeExcludedFoodSources(nextPrefs.excludedFoodSources, []);
    this.overrideDiaryChevronToDayView = Boolean(nextPrefs.overrideDiaryChevronToDayView);
    this.syncAllDiaryChevronTooltips();
    this.preloadConfiguredLucideIcons();
    this.theme = nextPrefs.theme;
    this.cloudPrefsPath = safePath;

    const toStore: Record<string, unknown> = {
      sc_direct_mode: this.directMode,
      sc_direct_autorefresh: this.directAutoRefresh,
      sc_only_show_errors: this.onlyShowErrorMessages,
      sc_hide_cookie_button: this.hideCookiePreferencesButton,
      sc_hide_support_button: this.hideSupportButton,
      sc_cal_pinned_mode: this.calendarPinnedMode,
      sc_cal_pinned_year_offset: this.calendarPinnedYearOffset,
      sc_cal_pinned_fixed_month: this.calendarPinnedFixedMonth,
      sc_cal_pinned_fixed_year: this.calendarPinnedFixedYear,
      sc_day_view_colors: this.dayViewColors,
      sc_day_view_column_widths: this.dayViewColumnWidths,
      sc_day_view_icons: this.dayViewIcons,
      sc_day_view_nutrients: this.dayViewNutrients,
      sc_day_view_nutrient_group_order: this.dayViewNutrientGroupOrder,
      sc_google_sheets_folder_path: this.googleSheetsExportFolderPath,
      sc_google_sheets_folder_id: this.googleSheetsExportFolderId,
      sc_daily_calorie_target_override: this.dailyCalorieTargetOverride,
      sc_excluded_food_sources: this.excludedFoodSources,
      sc_override_diary_chevron: this.overrideDiaryChevronToDayView,
      sc_theme: this.theme,
      sc_cloud_prefs_path: this.cloudPrefsPath,
    };

    if (canUseCloudDrive) {
      this.useCloudDriveExplicit = nextPrefs.useCloudDrive;
      toStore.sc_use_cloud_drive = nextPrefs.useCloudDrive;
      const resolvedProvider = this.resolveSelectedCloudProvider(nextPrefs.cloudDriveProvider);
      this.cloudDriveProvider = resolvedProvider;
      toStore.sc_cloud_drive_provider = resolvedProvider;
    }

    await this.deps.storage.set(toStore);
    this.invalidateAndRecomputeNutrients();
    this.updatePinnedUI();
    return 'Preferences saved.';
  }

  private async chooseGoogleSheetsExportFolder(
    draftPrefs: UserPreferences
  ): Promise<{ folderPath: string; folderId: string } | null> {
    if (!this.h2Status.connected) {
      await this.refreshH2BridgeStatus(false);
    }
    if (!this.h2Status.connected || !this.h2Status.connectedCloudDrives.includes('gdrive')) {
      throw new H2BridgeError(
        'Google Drive is not currently connected in Clockie H2 Bridge. Connect Google Drive in Clockie H2 and click Refresh Status.'
      );
    }

    const selection = await this.deps.cloudFileModal.open({
      mode: 'pick-folder',
      title: 'Choose Google Sheets Export Folder (Google Drive)',
      theme: draftPrefs.theme,
      connectedDrives: ['gdrive'],
      initialProvider: 'gdrive',
      initialFolderPath: draftPrefs.googleSheetsExportFolderPath,
      initialFolderId: draftPrefs.googleSheetsExportFolderId || undefined,
      initialFileName: '',
      listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
      createFolder: (p, relPath) => this.createCloudFolder(p, relPath),
    });

    if (!selection) return null;

    const folderPath = normalizeCloudFolderPath(selection.relativePath);
    const rawId = String(selection.folderId ?? '').trim();
    const folderId = isValidGoogleDriveFolderId(rawId) ? rawId : '';
    return { folderPath, folderId };
  }

  private async createGoogleSheetFromWorkbook(
    req: CreateGoogleSheetRequest
  ): Promise<CreateGoogleSheetResult> {
    if (!this.h2Status.connected || this.h2Status.capabilities.googleDriveConvert !== true) {
      await this.refreshH2BridgeStatus(false);
    }

    const canDirectConvert =
      this.h2Status.connected &&
      this.h2Status.connectedCloudDrives.includes('gdrive') &&
      this.h2Status.capabilities.googleDriveConvert === true &&
      this.h2Status.accessMode !== 'readonly';

    if (canDirectConvert) {
      const explicitParentFolderId =
        this.googleSheetsExportFolderId && this.googleSheetsExportFolderId !== 'root'
          ? this.googleSheetsExportFolderId
          : undefined;
      // Clockie H2 v1.8 rejects combining parentFolderId with folder slashes in relativePath
      // to avoid placement ambiguity: pass leaf-only title when targeting by parentFolderId.
      const relativePath = explicitParentFolderId
        ? req.title
        : this.googleSheetsExportFolderPath
          ? joinCloudPath(this.googleSheetsExportFolderPath, req.title)
          : req.title;

      const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeSaveResponse>({
        action: 'h2_bridge_save_binary_file',
        provider: 'gdrive',
        relativePath,
        contentBase64: uint8ToBase64(req.xlsxBytes),
        mimeType: XLSX_MIME_TYPE,
        targetMimeType: GOOGLE_SHEET_MIME_TYPE,
        parentFolderId: explicitParentFolderId,
      });

      if (!res?.success) {
        throw new H2BridgeError(
          res?.error ?? 'Clockie H2 Bridge could not create the Google Sheet in Drive.',
          { reasonCode: res?.reasonCode }
        );
      }

      const sheetUrl =
        res.result?.webViewLink ||
        (res.result?.fileId
          ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(res.result.fileId)}/edit`
          : '');

      if (sheetUrl) {
        await this.deps.messageBus.sendRuntimeMessage<OpenTabUrlResponse>({
          action: 'open_tab_url',
          url: sheetUrl,
        });
      }

      const targetLabel = this.googleSheetsExportFolderPath
        ? `Google Drive / ${this.googleSheetsExportFolderPath}`
        : 'Google Drive';
      this.showToast(`Created Google Sheet in ${targetLabel}.`, 'success', 3200);
      return {
        mode: 'created',
        url: sheetUrl,
        message: `Created populated Google Sheet “${req.title}” in ${targetLabel}.`,
      };
    }

    // Fallback (H2 v1.7 / disconnected / read-only): copy TSV to clipboard and open a new Sheet
    // in the chosen Drive folder (when configured) via background chrome.tabs.create.
    let copied = true;
    try {
      await navigator.clipboard.writeText(req.tsv);
    } catch {
      copied = false;
    }

    const fallbackUrl = buildGoogleSheetsCreateUrl(this.googleSheetsExportFolderId);
    const openRes = await this.deps.messageBus.sendRuntimeMessage<OpenTabUrlResponse>({
      action: 'open_tab_url',
      url: fallbackUrl,
    });

    if (!openRes?.success && !copied) {
      throw new H2BridgeError(
        openRes?.error ?? 'Could not open Google Sheets or copy TSV to clipboard.'
      );
    }

    const folderNote = this.googleSheetsExportFolderPath
      ? ` in ${this.googleSheetsExportFolderPath}`
      : this.googleSheetsExportFolderId
        ? ' in your chosen Drive folder'
        : '';

    const message = copied
      ? `Copied TSV and opened a new Google Sheet${folderNote} — press Ctrl+V to paste.`
      : `Opened a new Google Sheet${folderNote} (clipboard was blocked — use Download .xlsx if needed).`;

    return {
      mode: 'fallback',
      url: fallbackUrl,
      message,
    };
  }

  private async listCloudFolder(
    provider: CloudDriveProvider,
    basePath: string,
    baseFolderId?: string
  ): Promise<H2ListFolderResult> {
    const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeListFolderResponse>({
      action: 'h2_bridge_list_folder',
      provider,
      basePath,
      baseFolderId,
    });
    if (!res?.success || !res.result) {
      throw new H2BridgeError(res?.error ?? 'Could not list cloud folder contents.', {
        reasonCode: res?.reasonCode,
      });
    }
    return res.result;
  }

  private async createCloudFolder(
    provider: CloudDriveProvider,
    relativePath: string
  ): Promise<H2CreateFolderResult> {
    const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeCreateFolderResponse>({
      action: 'h2_bridge_create_folder',
      provider,
      relativePath,
    });
    if (!res?.success || !res.result) {
      throw new H2BridgeError(res?.error ?? 'Could not create cloud folder.', {
        reasonCode: res?.reasonCode,
      });
    }
    return res.result;
  }

  private async exportPreferencesJson(draftPrefs: UserPreferences): Promise<string | null> {
    const useCloud =
      this.h2Status.connected &&
      this.h2Status.connectedCloudDrives.length > 0 &&
      draftPrefs.useCloudDrive;

    if (!useCloud) {
      return this.exportUnifiedPreferencesLocal(draftPrefs);
    }

    if (this.h2Status.accessMode === 'readonly') {
      throw new H2BridgeError('Clockie H2 Bridge is currently in read-only mode.', {
        reasonCode: 'READONLY_ACCESS',
      });
    }

    const initialProvider = this.resolveSelectedCloudProvider(
      this.cloudExportProvider || draftPrefs.cloudDriveProvider
    );
    if (!initialProvider) {
      throw new H2BridgeError('No connected Clockie H2 cloud drive is available.');
    }

    const rememberedPath = this.cloudExportPath || this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH;
    const { folderPath } = splitCloudFilePath(rememberedPath);
    const freshFileName = formatConfigExportFileName();

    const selection = await this.deps.cloudFileModal.open({
      mode: 'save',
      theme: draftPrefs.theme,
      connectedDrives: this.h2Status.connectedCloudDrives,
      initialProvider,
      initialFolderPath: folderPath,
      initialFileName: freshFileName,
      listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
      createFolder: (p, relPath) => this.createCloudFolder(p, relPath),
    });

    if (!selection) return null;

    const safePath = normalizeCloudRelativePath(selection.relativePath);
    const bundle = buildUnifiedPreferencesExport({
      preferences: {
        ...draftPrefs,
        cloudDriveProvider: selection.provider,
        cloudPrefsPath: safePath,
      },
      apiProfiles: this.apiProfiles,
      shortcodes: this.shortcodes,
      mappings: this.mappings,
      drinks: this.drinks,
      endings: this.endings,
      exclusions: this.exclusions,
    });

    this.cloudSyncBusy = true;
    this.renderPreferencesView();
    try {
      const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeSaveResponse>({
        action: 'h2_bridge_save_file',
        provider: selection.provider,
        relativePath: safePath,
        fileId: selection.fileId,
        content: JSON.stringify(bundle, null, 2),
        expectedRevision: selection.existingRevision ?? undefined,
        mimeType: 'application/json',
      });

      if (!res?.success) {
        if (res?.reasonCode === 'CONFLICT') {
          throw new H2BridgeError(
            'That cloud file changed while the dialog was open (revision conflict). Please click Export JSON again to confirm overwriting the latest version.',
            { reasonCode: 'CONFLICT', currentRevision: res.currentRevision }
          );
        }
        throw new H2BridgeError(res?.error ?? 'Failed to export preferences to cloud drive.', {
          reasonCode: res?.reasonCode,
        });
      }

      this.cloudExportProvider = selection.provider;
      this.cloudExportPath = safePath;
      this.cloudDriveProvider = selection.provider;
      this.cloudPrefsPath = safePath;
      await this.deps.storage.set({
        sc_cloud_export_provider: selection.provider,
        sc_cloud_export_path: safePath,
        sc_cloud_drive_provider: selection.provider,
        sc_cloud_prefs_path: safePath,
      });

      const timeLabel = new Date().toLocaleTimeString();
      const driveLabel = formatCloudDriveLabel(selection.provider);
      this.lastCloudSyncNote = `Exported to ${driveLabel} (${safePath}) at ${timeLabel}.`;
      this.showToast(`Preferences exported to ${driveLabel}.`, 'success', 2600);
      return `Exported to ${driveLabel} (${safePath}).`;
    } finally {
      this.cloudSyncBusy = false;
      this.renderPreferencesView();
    }
  }

  private async exportUnifiedPreferencesLocal(draftPrefs: UserPreferences): Promise<string | null> {
    const bundle = buildUnifiedPreferencesExport({
      preferences: draftPrefs,
      apiProfiles: this.apiProfiles,
      shortcodes: this.shortcodes,
      mappings: this.mappings,
      drinks: this.drinks,
      endings: this.endings,
      exclusions: this.exclusions,
    });
    const jsonText = JSON.stringify(bundle, null, 2);
    const suggestedName = formatConfigExportFileName();

    const showSaveFilePicker = getShowSaveFilePicker();
    if (showSaveFilePicker) {
      try {
        const handle = await showSaveFilePicker({
          suggestedName,
          types: [
            {
              description: 'JSON Files',
              accept: { 'application/json': ['.json'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonText);
        await writable.close();
        const savedName = handle.name || suggestedName;
        this.showToast(`Exported ${savedName}.`, 'success', 2400);
        return `Exported ${savedName}.`;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return null;
        }
        // Fall through to browser download if the native picker is blocked by permissions
      }
    }

    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestedName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    this.showToast(`Exported ${suggestedName}.`, 'success', 2400);
    return `Exported ${suggestedName}.`;
  }

  private async importPreferencesFromCloud(draftPrefs: UserPreferences): Promise<string | null> {
    if (!this.h2Status.connected || this.h2Status.connectedCloudDrives.length === 0) {
      throw new H2BridgeError('No connected Clockie H2 cloud drive is available.');
    }

    const initialProvider = this.resolveSelectedCloudProvider(
      this.cloudImportProvider || this.cloudExportProvider || draftPrefs.cloudDriveProvider
    );
    if (!initialProvider) {
      throw new H2BridgeError('No connected Clockie H2 cloud drive is available.');
    }

    const rememberedPath =
      this.cloudImportPath || this.cloudExportPath || this.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH;
    const { folderPath, fileName } = splitCloudFilePath(rememberedPath);

    const selection = await this.deps.cloudFileModal.open({
      mode: 'open',
      theme: draftPrefs.theme,
      connectedDrives: this.h2Status.connectedCloudDrives,
      initialProvider,
      initialFolderPath: folderPath,
      initialFileName: fileName,
      listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
      createFolder: (p, relPath) => this.createCloudFolder(p, relPath),
    });

    if (!selection) return null;

    const safePath = normalizeCloudRelativePath(selection.relativePath);
    this.cloudSyncBusy = true;
    this.renderPreferencesView();
    try {
      const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeReadResponse>({
        action: 'h2_bridge_read_file',
        provider: selection.provider,
        relativePath: safePath,
        fileId: selection.fileId,
      });
      if (!res?.success || !res.result) {
        throw new H2BridgeError(res?.error ?? `Could not read ${safePath} from cloud drive.`, {
          reasonCode: res?.reasonCode,
        });
      }

      const summary = await this.importUnifiedPreferencesJson(res.result.content, {
        preserveCloudTarget: { provider: selection.provider, path: safePath },
      });

      this.cloudImportProvider = selection.provider;
      this.cloudImportPath = safePath;
      await this.deps.storage.set({
        sc_cloud_import_provider: selection.provider,
        sc_cloud_import_path: safePath,
      });

      const timeLabel = new Date().toLocaleTimeString();
      const driveLabel = formatCloudDriveLabel(selection.provider);
      this.lastCloudSyncNote = `Imported from ${driveLabel} (${safePath}) at ${timeLabel}.`;
      this.showToast(`Imported preferences from ${driveLabel}.`, 'success', 2600);
      return `Imported from ${driveLabel} (${safePath}). ${summary}`;
    } finally {
      this.cloudSyncBusy = false;
      this.renderPreferencesView();
    }
  }

  private async importUnifiedPreferencesJson(
    rawText: string,
    options: { preserveCloudTarget?: { provider: CloudDriveProvider; path: string } } = {}
  ): Promise<string> {
    if (typeof rawText !== 'string' || !rawText.trim()) {
      throw new ValidationError('Imported JSON content is empty.');
    }
    const { snapshot, importedSections } = parseUnifiedPreferencesImport(rawText, {
      preferences: this.getCurrentUserPreferences(),
      apiProfiles: this.apiProfiles,
      shortcodes: this.shortcodes,
      mappings: this.mappings,
      drinks: this.drinks,
      endings: this.endings,
      exclusions: this.exclusions,
    });

    this.directMode = snapshot.preferences.directMode;
    this.directAutoRefresh = snapshot.preferences.directAutoRefresh;
    this.onlyShowErrorMessages = snapshot.preferences.onlyShowErrorMessages;
    this.hideCookiePreferencesButton = snapshot.preferences.hideCookiePreferencesButton;
    this.hideSupportButton = snapshot.preferences.hideSupportButton;
    this.calendarPinnedMode = snapshot.preferences.calendarPinnedMode;
    this.calendarPinnedYearOffset = snapshot.preferences.calendarPinnedYearOffset;
    this.calendarPinnedFixedMonth = snapshot.preferences.calendarPinnedFixedMonth;
    this.calendarPinnedFixedYear = snapshot.preferences.calendarPinnedFixedYear;
    this.dayViewColors = normalizeDayViewColors(snapshot.preferences.dayViewColors);
    this.dayViewColumnWidths = normalizeDayViewColumnWidths(snapshot.preferences.dayViewColumnWidths);
    this.dayViewIcons = normalizeDayViewIcons(snapshot.preferences.dayViewIcons);
    this.dayViewNutrients = normalizeDayViewNutrients(snapshot.preferences.dayViewNutrients);
    this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
      snapshot.preferences.dayViewNutrientGroupOrder
    );
    this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
      snapshot.preferences.googleSheetsExportFolderPath
    );
    const importedFolderId = String(snapshot.preferences.googleSheetsExportFolderId ?? '').trim();
    this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(importedFolderId)
      ? importedFolderId
      : '';
    this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
      snapshot.preferences.dailyCalorieTargetOverride,
      null
    );
    this.excludedFoodSources = normalizeExcludedFoodSources(
      snapshot.preferences.excludedFoodSources,
      []
    );
    this.overrideDiaryChevronToDayView = Boolean(
      snapshot.preferences.overrideDiaryChevronToDayView
    );
    this.syncAllDiaryChevronTooltips();
    this.preloadConfiguredLucideIcons();
    this.theme = snapshot.preferences.theme;
    this.useCloudDriveExplicit = snapshot.preferences.useCloudDrive;
    this.cloudDriveProvider =
      options.preserveCloudTarget?.provider ?? snapshot.preferences.cloudDriveProvider;
    this.cloudPrefsPath =
      options.preserveCloudTarget?.path ??
      (snapshot.preferences.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH);
    this.apiProfiles = snapshot.apiProfiles;
    this.deps.directClient.setApiProfiles(this.apiProfiles);
    this.shortcodes = snapshot.shortcodes;
    this.mappings = snapshot.mappings;
    this.drinks = snapshot.drinks;
    this.endings = snapshot.endings;
    this.exclusions = snapshot.exclusions;

    await this.deps.storage.set({
      sc_direct_mode: this.directMode,
      sc_direct_autorefresh: this.directAutoRefresh,
      sc_only_show_errors: this.onlyShowErrorMessages,
      sc_hide_cookie_button: this.hideCookiePreferencesButton,
      sc_hide_support_button: this.hideSupportButton,
      sc_cal_pinned_mode: this.calendarPinnedMode,
      sc_cal_pinned_year_offset: this.calendarPinnedYearOffset,
      sc_cal_pinned_fixed_month: this.calendarPinnedFixedMonth,
      sc_cal_pinned_fixed_year: this.calendarPinnedFixedYear,
      sc_day_view_colors: this.dayViewColors,
      sc_day_view_column_widths: this.dayViewColumnWidths,
      sc_day_view_icons: this.dayViewIcons,
      sc_day_view_nutrients: this.dayViewNutrients,
      sc_day_view_nutrient_group_order: this.dayViewNutrientGroupOrder,
      sc_google_sheets_folder_path: this.googleSheetsExportFolderPath,
      sc_google_sheets_folder_id: this.googleSheetsExportFolderId,
      sc_daily_calorie_target_override: this.dailyCalorieTargetOverride,
      sc_excluded_food_sources: this.excludedFoodSources,
      sc_override_diary_chevron: this.overrideDiaryChevronToDayView,
      sc_theme: this.theme,
      sc_use_cloud_drive: this.useCloudDriveExplicit,
      sc_cloud_drive_provider: this.cloudDriveProvider,
      sc_cloud_prefs_path: this.cloudPrefsPath,
      sc_api_profiles: this.apiProfiles,
      shortcodes: this.shortcodes,
      mappings: this.mappings,
      drinks: this.drinks,
      endings: this.endings,
      exclusions: this.exclusions,
      exclusions_migrated_v1: true,
    });

    this.deps.preferencesView.resetDraft(this.getCurrentUserPreferences());
    this.invalidateAndRecomputeNutrients();
    this.updatePinnedUI();
    this.renderAllViews();
    return `Imported: ${importedSections.join(', ')}.`;
  }

  private async applyConfigSectionJson(section: ConfigSectionKey, rawJson: string): Promise<void> {
    const parsed: unknown = JSON.parse(rawJson);
    if (section === 'shortcodes') {
      this.shortcodes = validateShortcodesMap(parsed);
      await this.deps.storage.set({ shortcodes: this.shortcodes });
    } else if (section === 'mappings') {
      this.mappings = validateStringMap(parsed, 'mappings.json');
      await this.deps.storage.set({ mappings: this.mappings });
    } else if (section === 'drinks') {
      this.drinks = validateStringArray(parsed, 'drinks.json');
      await this.deps.storage.set({ drinks: this.drinks });
    } else if (section === 'endings') {
      this.endings = validateStringArray(parsed, 'endings.json', { preserveWhitespace: true });
      await this.deps.storage.set({ endings: this.endings });
    } else if (section === 'exclusions') {
      this.exclusions = mergeUniqueExclusions(validateStringArray(parsed, 'exclusions.json'));
      await this.deps.storage.saveExclusions(this.exclusions);
    }

    this.showToast(`Sync success! Synced ${section}.json.`, 'success');
    this.renderAllViews();
    this.renderPreferencesView();
  }

  private postWatchModeToSniffer(active: boolean): void {
    try {
      window.postMessage(
        { source: EXT_SOURCE, type: 'set-watch-mode', active },
        window.location.origin
      );
    } catch {
      // Safe to ignore if window origin is unavailable
    }
  }

  private startApiWatch(target: ApiWatchTarget, focusCronometer = false): void {
    this.watchTarget = target;
    this.watchCaptureCount = 0;
    this.postWatchModeToSniffer(true);
    if (focusCronometer && this.viewMode === 'workbench') {
      const next = openMainTabState(this.openMainTabs, 'cronometer');
      this.openMainTabs = next.openMainTabs;
      this.activeMainTab = next.activeMainTab;
    }
    this.updatePinnedUI();
    this.showToast(
      `Watching for ${WATCH_TARGET_LABELS[target]}: ${WATCH_TARGET_HINTS[target]}`,
      'info',
      5000
    );
  }

  private stopApiWatch(notify = false): void {
    const previous = this.watchTarget;
    this.watchTarget = null;
    this.postWatchModeToSniffer(false);
    this.updatePinnedUI();
    if (notify && previous) {
      this.showToast(`Stopped watching ${WATCH_TARGET_LABELS[previous]}.`, 'info', 2500);
    }
  }

  private handleObservedNetworkTrace(trace: CapturedNetworkTrace): void {
    if (!this.watchTarget) return;

    const result = applyTraceToApiProfiles(this.apiProfiles, trace, this.watchTarget);
    if (!result.updated) return;

    this.apiProfiles = result.nextProfiles;
    this.watchCaptureCount += 1;
    this.deps.directClient.setApiProfiles(this.apiProfiles);
    void this.deps.storage.set({ sc_api_profiles: this.apiProfiles });

    if (this.watchTarget !== 'all' && this.watchTarget !== 'exercise') {
      this.watchTarget = null;
      this.postWatchModeToSniffer(false);
      this.showToast(result.summary, 'success', 4500);
    }

    this.updatePinnedUI();
  }

  private async resetApiProfiles(): Promise<void> {
    this.apiProfiles = createDefaultApiProfiles();
    this.deps.directClient.setApiProfiles(this.apiProfiles);
    await this.deps.storage.set({ sc_api_profiles: this.apiProfiles });
    this.updatePinnedUI();
    this.showToast('API profiles reset to built-in defaults.', 'info', 3000);
  }

  private async clearApiCaptures(): Promise<void> {
    this.apiProfiles = { ...this.apiProfiles, recentCaptures: [] };
    this.deps.directClient.setApiProfiles(this.apiProfiles);
    await this.deps.storage.set({ sc_api_profiles: this.apiProfiles });
    this.updatePinnedUI();
    this.showToast('Cleared captured network traces.', 'info', 2500);
  }

  private setWorkbenchSideOpen(open: boolean): void {
    this.workbenchSideOpen = open;
    void this.deps.storage.set({ sc_workbench_side_open: open });
    this.updatePinnedUI();
  }

  private handleMenuSelectTab(tabId: PrimaryTabId): void {
    this.ensureSidebarBuilt();

    if (this.viewMode === 'workbench') {
      this.workbenchSideOpen = true;
      void this.deps.storage.set({ sc_workbench_side_open: true });
      this.switchPrimaryTab(tabId);
      this.updatePinnedUI();
      return;
    }

    if (!this.isOpen) {
      this.isOpen = true;
      if (this.sidebarEl) this.sidebarEl.dataset.isOpen = 'true';
      if (this.toggleBtn) this.toggleBtn.textContent = '❌';
    }
    this.switchPrimaryTab(tabId);
    this.updatePinnedUI();
  }

  private handleActivityBarClick(tabId: PrimaryTabId): void {
    this.ensureSidebarBuilt();

    if (this.workbenchSideOpen && this.activePrimaryTab === tabId) {
      this.setWorkbenchSideOpen(false);
      return;
    }

    this.workbenchSideOpen = true;
    void this.deps.storage.set({ sc_workbench_side_open: true });
    this.switchPrimaryTab(tabId);
    this.updatePinnedUI();
  }

  private getLayoutState(): WorkbenchLayoutState {
    const activeDay = parseDayMainTabId(this.activeMainTab);
    const activeSnapshot = activeDay ? this.daySnapshots.get(toIsoDateKey(activeDay)) : null;
    return {
      viewMode: this.viewMode,
      theme: this.theme,
      classicOpen: this.isOpen,
      classicPinned: this.isPinned,
      classicPosition: this.position,
      classicWidth: this.width,
      workbenchSideOpen: this.workbenchSideOpen,
      workbenchSideWidth: this.workbenchSideWidth,
      activeTab: this.activePrimaryTab,
      openMainTabs: [...this.openMainTabs],
      activeMainTab: this.activeMainTab,
      watchTarget: this.watchTarget,
      watchCaptureCount: this.watchCaptureCount,
      hideCookiePreferencesButton: this.hideCookiePreferencesButton,
      hideSupportButton: this.hideSupportButton,
      daySelectedRowCount: this.daySelectedRowCount,
      daySingleFoodSelected: this.daySingleFoodSelected,
      daySelectedFoodCount: this.daySelectedFoodCount,
      daySingleExerciseSelected: this.daySingleExerciseSelected,
      daySingleBiometricSelected: this.daySingleBiometricSelected,
      daySingleNoteSelected: this.daySingleNoteSelected,
      daySelectedEditableCount: this.daySelectedEditableCount,
      dayClipboardCount: this.foodClipboard?.entries.length ?? 0,
      dayClipboardSummary: buildClipboardSummaryLabel(this.foodClipboard),
      dayHasFoods: Boolean(activeSnapshot && activeSnapshot.foodCount > 0),
      dayHasCopyableItems: Boolean(
        activeSnapshot &&
          (activeSnapshot.foodCount > 0 ||
            activeSnapshot.exerciseCount > 0 ||
            (activeSnapshot.biometricCount ?? 0) > 0 ||
            activeSnapshot.noteCount > 0)
      ),
      syncStatus: this.syncStatus,
    };
  }

  private toggleSidebar(): void {
    this.ensureSidebarBuilt();
    this.isOpen = !this.isOpen;

    if (this.sidebarEl) {
      this.sidebarEl.dataset.isOpen = this.isOpen ? 'true' : 'false';
    }

    if (this.toggleBtn) {
      this.toggleBtn.textContent = this.isOpen ? '❌' : '⌨️';
    }

    this.updatePinnedUI();

    if (this.isOpen) {
      this.schedule(() => {
        this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input')?.focus();
      }, 150);
      void this.hydrateFromStorage();
    }
  }

  private updatePinnedUI(): void {
    const layoutState = this.getLayoutState();
    const isWorkbench = layoutState.viewMode === 'workbench';

    if (this.toggleBtn) {
      this.toggleBtn.style.display = isWorkbench ? 'none' : 'flex';
    }

    if (!this.layoutStyleEl) {
      this.layoutStyleEl = document.createElement('style');
      this.layoutStyleEl.id = 'cronometer-sc-layout-style';
      document.head.appendChild(this.layoutStyleEl);
    }
    this.layoutStyleEl.textContent = buildWorkbenchLayoutCss(layoutState);
    this.deps.workbenchShell.render(layoutState);
    this.renderPreferencesView();
    this.renderDayView();
    this.renderNutrientSpreadsheetView();
    this.renderCalendarPanel();

    if (!this.sidebarEl) return;

    this.sidebarEl.dataset.theme = this.theme;
    const borderColor = this.theme === 'light' ? '#cbd5e1' : '#334155';

    const resizer = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-resizer');
    const classicHeader = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-classic-header');
    const primaryNavRow = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-primary-nav-row');
    const classicFooter = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-classic-footer');
    const wbPanelHeader = this.sidebarEl.querySelector<HTMLElement>(
      '#cronometer-sc-workbench-panel-header'
    );
    const wbPanelTitle = this.sidebarEl.querySelector<HTMLElement>(
      '#cronometer-sc-workbench-panel-title'
    );

    if (isWorkbench) {
      if (classicHeader) classicHeader.style.display = 'none';
      if (primaryNavRow) primaryNavRow.style.display = 'none';
      if (classicFooter) classicFooter.style.display = 'none';
      if (wbPanelHeader) wbPanelHeader.style.display = 'flex';
      if (wbPanelTitle) wbPanelTitle.textContent = PRIMARY_TAB_LABELS[this.activePrimaryTab];

      this.sidebarEl.style.display = this.workbenchSideOpen ? 'flex' : 'none';
      this.sidebarEl.style.top = `${MENU_BAR_HEIGHT}px`;
      this.sidebarEl.style.height = `calc(100vh - ${MENU_BAR_HEIGHT + STATUS_BAR_HEIGHT}px)`;
      this.sidebarEl.style.left = `${ACTIVITY_BAR_WIDTH}px`;
      this.sidebarEl.style.right = 'auto';
      this.sidebarEl.style.width = `${this.workbenchSideWidth}px`;
      this.sidebarEl.style.transform = 'translateX(0)';
      this.sidebarEl.style.boxShadow = 'none';
      this.sidebarEl.style.borderLeft = 'none';
      this.sidebarEl.style.borderRight = `1px solid ${borderColor}`;
      if (resizer) {
        resizer.style.left = 'auto';
        resizer.style.right = '-4px';
      }
      return;
    }

    if (classicHeader) classicHeader.style.display = 'flex';
    if (primaryNavRow) primaryNavRow.style.display = 'flex';
    if (classicFooter) classicFooter.style.display = 'flex';
    if (wbPanelHeader) wbPanelHeader.style.display = 'none';

    this.sidebarEl.style.display = 'flex';
    this.sidebarEl.style.top = `${MENU_BAR_HEIGHT}px`;
    this.sidebarEl.style.height = `calc(100vh - ${MENU_BAR_HEIGHT}px)`;
    this.sidebarEl.style.width = `${this.width}px`;
    this.sidebarEl.style.boxShadow =
      this.theme === 'light' ? '-4px 0 18px rgba(15,23,42,0.12)' : '-4px 0 20px rgba(0,0,0,0.3)';
    if (this.position === 'left') {
      this.sidebarEl.style.left = '0';
      this.sidebarEl.style.right = 'auto';
      this.sidebarEl.style.borderRight = `1px solid ${borderColor}`;
      this.sidebarEl.style.borderLeft = 'none';
      if (resizer) {
        resizer.style.left = 'auto';
        resizer.style.right = '-4px';
      }
    } else {
      this.sidebarEl.style.right = '0';
      this.sidebarEl.style.left = 'auto';
      this.sidebarEl.style.borderLeft = `1px solid ${borderColor}`;
      this.sidebarEl.style.borderRight = 'none';
      if (resizer) {
        resizer.style.right = 'auto';
        resizer.style.left = '-4px';
      }
    }

    this.sidebarEl.style.transform = this.isOpen
      ? 'translateX(0)'
      : this.position === 'left'
        ? 'translateX(-150%)'
        : 'translateX(150%)';

    const pinSvg = this.sidebarEl.querySelector<SVGElement>('#cronometer-sc-pin-svg');
    if (pinSvg) {
      if (this.isPinned) {
        pinSvg.style.color = '#4caf50';
        pinSvg.style.transform = 'rotate(45deg)';
        pinSvg.setAttribute('fill', 'rgba(76, 175, 80, 0.2)');
      } else {
        pinSvg.style.color = '#94a3b8';
        pinSvg.style.transform = 'none';
        pinSvg.setAttribute('fill', 'none');
      }
    }

    const posSvg = this.sidebarEl.querySelector<SVGElement>('#cronometer-sc-position-svg');
    if (posSvg) {
      posSvg.innerHTML =
        this.position === 'left'
          ? '<path d="M5 12h14"/><path d="m13 18 6-6-6-6"/>'
          : '<path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>';
    }
  }

  private renderCalendarPanel(): void {
    this.deps.calendarPanel.render({
      theme: this.theme,
      pinnedConfig: {
        mode: this.calendarPinnedMode,
        yearOffset: this.calendarPinnedYearOffset,
        fixedMonth: this.calendarPinnedFixedMonth,
        fixedYear: this.calendarPinnedFixedYear,
      },
    });
  }

  private switchPrimaryTab(tabId: PrimaryTabId, persist = true): void {
    this.activePrimaryTab = tabId;
    if (persist) {
      void this.deps.storage.set({ sc_active_tab: tabId });
    }

    if (tabId === 'spreadsheet') {
      const secNav = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-secondary-nav');
      if (secNav) secNav.style.display = 'flex';
      this.switchSecondaryTab(this.activeSecondaryTab);
      this.updatePinnedUI();
      return;
    }

    if (!this.sidebarEl) return;

    const secNav = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-secondary-nav');
    if (secNav) secNav.style.display = 'none';

    const paneIds = ['log', 'manage', 'calendar', 'mappings', 'drinks', 'endings', 'summary', 'water'];
    for (const id of paneIds) {
      const pane = this.sidebarEl.querySelector<HTMLElement>(`#cronometer-sc-tab-${id}`);
      if (pane) pane.style.display = id === tabId ? 'flex' : 'none';
    }

    if (tabId === 'log') {
      this.schedule(
        () => this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input')?.focus(),
        10
      );
    } else if (tabId === 'manage') {
      this.schedule(
        () => this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-form-code')?.focus(),
        10
      );
    }

    const mainTabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];
    for (const t of mainTabs) {
      const btn = this.sidebarEl.querySelector<HTMLElement>(`#cronometer-sc-tabbtn-${t}`);
      if (!btn) continue;
      if (t === tabId) {
        btn.style.color = '#4caf50';
        btn.style.borderBottom = '2px solid #4caf50';
        btn.style.fontWeight = '600';
      } else {
        btn.style.color = '#94a3b8';
        btn.style.borderBottom = '2px solid transparent';
        btn.style.fontWeight = '500';
      }
    }

    this.updatePinnedUI();
  }

  private switchSecondaryTab(tabId: SecondaryTabId): void {
    this.activeSecondaryTab = tabId;
    this.activePrimaryTab = 'spreadsheet';
    if (!this.sidebarEl) return;

    const secNav = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-secondary-nav');
    if (secNav) secNav.style.display = 'flex';

    const paneIds = ['log', 'manage', 'calendar', 'mappings', 'drinks', 'endings', 'summary', 'water'];
    for (const id of paneIds) {
      const pane = this.sidebarEl.querySelector<HTMLElement>(`#cronometer-sc-tab-${id}`);
      if (pane) pane.style.display = id === tabId ? 'flex' : 'none';
    }

    if (tabId === 'mappings') {
      this.schedule(
        () =>
          this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source')?.focus(),
        10
      );
    } else if (tabId === 'drinks') {
      this.schedule(
        () => this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-drink-name')?.focus(),
        10
      );
    } else if (tabId === 'endings') {
      this.schedule(
        () =>
          this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-ending-name')?.focus(),
        10
      );
    }

    const mainTabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];
    for (const t of mainTabs) {
      const btn = this.sidebarEl.querySelector<HTMLElement>(`#cronometer-sc-tabbtn-${t}`);
      if (!btn) continue;
      if (t === 'spreadsheet') {
        btn.style.color = '#4caf50';
        btn.style.borderBottom = '2px solid #4caf50';
        btn.style.fontWeight = '600';
      } else {
        btn.style.color = '#94a3b8';
        btn.style.borderBottom = '2px solid transparent';
        btn.style.fontWeight = '500';
      }
    }

    // Includes 'water' so all 5 secondary tabs highlight cleanly in cyan when active
    const secTabs: SecondaryTabId[] = ['mappings', 'drinks', 'endings', 'water', 'summary'];
    for (const t of secTabs) {
      const btn = this.sidebarEl.querySelector<HTMLElement>(`#cronometer-sc-tabbtn-${t}`);
      if (!btn) continue;
      if (t === tabId) {
        btn.style.color = '#22d3ee';
        btn.style.borderBottom = '2px solid #22d3ee';
      } else {
        btn.style.color = '#64748b';
        btn.style.borderBottom = '2px solid transparent';
      }
    }
  }

  private renderAllViews(): void {
    this.renderPreferencesView();
    if (!this.sidebarEl) return;
    this.renderGlossary();
    this.renderManageList();
    this.renderMappings();
    this.renderDrinks();
    this.renderEndings();
  }

  private renderGlossary(): void {
    const container = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-list');
    const headingEl = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-list-heading') ?? null;
    const input = this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input');
    if (!container) return;

    renderGlossaryList({
      container,
      headingEl,
      shortcodes: this.shortcodes,
      inputVal: input?.value ?? '',
      onRunCode: (code) => {
        void this.runSingleCode(code);
      },
    });
  }

  private renderManageList(): void {
    const container = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-manage-list');
    if (!container) return;
    const codeFilter =
      this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-form-code')?.value ?? '';
    const nameFilter =
      this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-form-name')?.value ?? '';

    renderManageShortcodesList({
      container,
      shortcodes: this.shortcodes,
      codeFilter,
      nameFilter,
      editingKey: this.editingShortcodeKey,
      pendingDeleteKey: this.pendingDeleteShortcode,
      onEdit: (key) => {
        this.pendingDeleteShortcode = null;
        this.startEditShortcode(key);
      },
      onRequestDelete: (key) => {
        this.pendingDeleteShortcode = key;
        this.renderManageList();
      },
      onConfirmDelete: (key) => {
        delete this.shortcodes[key];
        this.pendingDeleteShortcode = null;
        if (this.editingShortcodeKey === key) this.resetShortcodeForm();
        void this.deps.storage.set({ shortcodes: this.shortcodes });
        this.renderAllViews();
      },
    });
  }

  private renderMappings(): void {
    const container = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-mapping-list');
    if (!container) return;
    const sourceFilter =
      this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source')?.value ?? '';

    renderMappingsList({
      container,
      mappings: this.mappings,
      sourceFilter,
      editingKey: this.editingMappingKey,
      pendingDeleteKey: this.pendingDeleteMapping,
      onEdit: (key) => {
        this.pendingDeleteMapping = null;
        this.startEditMapping(key);
      },
      onRequestDelete: (key) => {
        this.pendingDeleteMapping = key;
        this.renderMappings();
      },
      onConfirmDelete: (key) => {
        delete this.mappings[key];
        this.pendingDeleteMapping = null;
        if (this.editingMappingKey === key) this.resetMappingForm();
        void this.deps.storage.set({ mappings: this.mappings });
        this.renderAllViews();
      },
    });
  }

  private renderDrinks(): void {
    const container = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-drink-list');
    if (!container) return;
    const filterVal =
      this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-drink-name')?.value.trim() ??
      '';

    renderSimpleStringList({
      container,
      items: this.drinks,
      filterVal,
      emptyText: 'No drinks matched.',
      editingValue: this.editingDrinkVal,
      pendingDeleteValue: this.pendingDeleteDrink,
      onEdit: (val) => {
        this.pendingDeleteDrink = null;
        this.startEditDrink(val);
      },
      onRequestDelete: (val) => {
        this.pendingDeleteDrink = val;
        this.renderDrinks();
      },
      onConfirmDelete: (val) => {
        this.drinks = this.drinks.filter((d) => d !== val);
        this.pendingDeleteDrink = null;
        if (this.editingDrinkVal === val) this.resetDrinkForm();
        void this.deps.storage.set({ drinks: this.drinks });
        this.renderAllViews();
      },
    });
  }

  private renderEndings(): void {
    const container = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-ending-list');
    if (!container) return;
    // Preserve spaces in endings filter (e.g. ", raw")
    const filterVal =
      this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-ending-name')?.value ?? '';

    renderSimpleStringList({
      container,
      items: this.endings,
      filterVal,
      emptyText: 'No endings matched.',
      monospacePill: true,
      editingValue: this.editingEndingVal,
      pendingDeleteValue: this.pendingDeleteEnding,
      onEdit: (val) => {
        this.pendingDeleteEnding = null;
        this.startEditEnding(val);
      },
      onRequestDelete: (val) => {
        this.pendingDeleteEnding = val;
        this.renderEndings();
      },
      onConfirmDelete: (val) => {
        this.endings = this.endings.filter((e) => e !== val);
        this.pendingDeleteEnding = null;
        if (this.editingEndingVal === val) this.resetEndingForm();
        void this.deps.storage.set({ endings: this.endings });
        this.renderAllViews();
      },
    });
  }

  private async maybeSoftRefreshAfterDirect(): Promise<void> {
    if (!this.directAutoRefresh) return;
    await this.deps.directClient.triggerDateBounceRefresh();
  }

  private async executeCommandInput(): Promise<void> {
    const input = this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input');
    if (!input || !input.value.trim()) return;

    const { commands, errors } = parseShortcodeCommands(input.value, this.shortcodes);
    for (const err of errors) {
      this.showToast(err, 'error');
    }
    if (commands.length === 0) return;

    input.value = '';
    this.renderGlossary();
    this.showToast(`Processing ${commands.length} commands...`, 'info');

    let anyDirectLogged = false;
    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i];
      const usedDirect = await this.runAutomation(cmd.data, cmd.quantity, i);
      if (usedDirect) anyDirectLogged = true;
    }

    if (anyDirectLogged) {
      await this.maybeSoftRefreshAfterDirect();
    }
  }

  private async runSingleCode(code: string): Promise<void> {
    const sc = this.shortcodes[code];
    if (!sc) return;
    const qty = sc.defaultQuantity ?? sc.baseQuantity ?? 1;
    this.showToast(`Logging ${code}...`, 'info');
    const usedDirect = await this.runAutomation(sc, qty, 0);
    if (usedDirect) {
      await this.maybeSoftRefreshAfterDirect();
    }
  }

  private async runAutomation(
    foodData: { foodName: string; unit: string },
    quantity: number,
    orderOffset = 0
  ): Promise<boolean> {
    const banner = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-active-automation');
    const titleEl = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-active-title');
    const stepEl = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-step');

    if (this.directMode) {
      if (titleEl) titleEl.textContent = '⚡ Direct API Active';
      if (banner) banner.style.display = 'block';
      try {
        const activeDayDate = parseDayMainTabId(this.activeMainTab);
        if (activeDayDate) {
          const iso = toIsoDateKey(activeDayDate);
          const currentSnapshot = this.daySnapshots.get(iso) ?? this.buildEmptyDaySnapshot(iso);
          const currentServings = this.deps.daySync.getCapturedServings(iso) ?? [];
          const currentExercises = this.deps.daySync.getCapturedExercises(iso) ?? [];
          const currentBiometrics = this.deps.daySync.getCapturedBiometrics(iso) ?? [];
          const currentNotes = this.deps.daySync.getCapturedNotes(iso) ?? [];
          const domGroupNames = scrapeDomMealGroupNames(document);
          if (domGroupNames.length > 0) {
            this.captureKnownDiaryGroups(domGroupNames, false);
          }
          const mealGroups = buildDayMealGroupOptions(
            currentSnapshot,
            currentServings,
            domGroupNames,
            this.knownDiaryGroups
          );

          const preferredGroupName = this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null;
          const preferredOpt = preferredGroupName
            ? this.resolveMealGroupOptionByName(mealGroups, preferredGroupName)
            : null;
          const lastGroup = this.deps.directClient.getContext().lastGroup;
          const lastGroupOpt =
            typeof lastGroup === 'number'
              ? (mealGroups.find((g) => g.index === lastGroup) ?? null)
              : null;
          const targetGroupOpt =
            preferredOpt ??
            lastGroupOpt ??
            mealGroups[0] ?? { index: 0, label: 'Uncategorized', nextOrder: 1 };

          const resolved = await this.deps.directClient.resolveShortcodeFoodSelection(foodData, {
            onStep: (text) => {
              if (stepEl) stepEl.textContent = text;
            },
          });

          const profile =
            resolved.bundle?.nutrientProfile ??
            this.dayNutrientProfiles.get(iso)?.get(resolved.hit.id) ??
            null;
          if (profile) {
            void this.deps.foodNutrientCache.putMany([profile]).then(() => {
              void this.refreshNutrientCacheCount();
            });
          }

          const effectiveTarget = this.resolveEffectiveCalorieTarget(currentSnapshot);
          const baseGrams = computeFoodServingGrams(resolved.measure, quantity);
          const preview = computeFoodServingPreview(
            profile,
            resolved.measure,
            quantity,
            effectiveTarget.targetKcal
          );
          const now = new Date();
          const hh = String(now.getHours()).padStart(2, '0');
          const mm = String(now.getMinutes()).padStart(2, '0');
          const nextOrder =
            computeNextGroupOrderForAllEntries(
              currentServings,
              currentExercises,
              currentNotes,
              targetGroupOpt.index,
              1,
              currentBiometrics
            )[0] ?? 1;
          const tempServingId = createPendingServingId();
          const displayName = (
            resolved.hit.displayString ||
            resolved.hit.name ||
            foodData.foodName
          ).trim();
          const unitLabel = (resolved.measure?.name || foodData.unit || 'g').trim();

          const optimistic = applyOptimisticAddFood(
            currentSnapshot,
            currentServings,
            {
              kind: 'food',
              meal: targetGroupOpt.label,
              time: `${hh}:${mm}`,
              name: displayName,
              weight: quantity,
              weightType: unitLabel,
              calories: Math.round(preview.calories * 10) / 10,
              calorieType: currentSnapshot.calorieType || 'kcal',
            },
            {
              servingId: tempServingId,
              foodId: resolved.hit.id,
              measureId: resolved.measureId,
              quantity: baseGrams,
              group: targetGroupOpt.index,
              order: nextOrder,
              time: `${hh}:${mm}`,
              seconds: 0,
              translationId: resolved.translationId,
            }
          );

          this.commitOptimisticDayState(iso, optimistic.snapshot, optimistic.servings, [profile]);

          const knownRealIds = new Set(
            currentServings
              .map((s) => s.servingId)
              .filter((id) => Boolean(id) && !isPendingServingId(id))
          );
          this.deps.syncQueue.enqueue({
            isoDate: iso,
            label: `Adding ${displayName} to ${targetGroupOpt.label}…`,
            run: async (ctx) => {
              await this.deps.directClient.addFoodServing({
                date: activeDayDate,
                foodId: resolved.hit.id,
                foodName: displayName,
                measure: resolved.measure,
                measureId: resolved.measureId,
                quantity,
                hour: now.getHours(),
                minute: now.getMinutes(),
                second: 0,
                group: targetGroupOpt.index,
                order: nextOrder,
                translationId: resolved.translationId,
              });
              const serverServings = await this.deps.directClient.fetchDayInfoServings(activeDayDate);
              if (serverServings) {
                const realId = matchReconciledServerServingId(serverServings, knownRealIds, {
                  foodId: resolved.hit.id,
                  measureId: resolved.measureId,
                  group: targetGroupOpt.index,
                  quantity: baseGrams,
                });
                if (realId) {
                  ctx.registerReconciledServingId(tempServingId, realId);
                  this.replaceTempServingIdInCache(iso, tempServingId, realId);
                }
              }
            },
          });

          this.showToast(
            `Logged (Direct): ${quantity} ${unitLabel} ${displayName} → ${targetGroupOpt.label}`,
            'success'
          );
          if (banner) banner.style.display = 'none';
          this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input')?.focus();
          return false;
        }

        const result = await this.deps.directClient.logFoodItem(
          foodData,
          quantity,
          {
            onStep: (text) => {
              if (stepEl) stepEl.textContent = text;
            },
          },
          orderOffset
        );
        this.showToast(`Logged (Direct): ${result.quantity} ${foodData.unit} ${result.foodName}`, 'success');
        if (banner) banner.style.display = 'none';
        this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input')?.focus();
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn('[CronometerSidebar] Direct API failed, falling back to UI automation:', err);
        this.showToast(`Direct failed (${msg}). Falling back to UI input...`, 'warning');
      }
    }

    if (titleEl) titleEl.textContent = '⚙️ Auto Input Active';
    await this.deps.automator.logFoodItem(foodData, quantity, {
      onActiveChange: (active) => {
        if (banner) banner.style.display = active ? 'block' : 'none';
      },
      onStep: (text) => {
        if (stepEl) stepEl.textContent = text;
      },
      onNotify: (msg, tone) => this.showToast(msg, tone),
      onCompleteFocus: () => {
        this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input')?.focus();
      },
    });
    return false;
  }

  // --- Manage Shortcodes Form & Lookahead ---

  private setShortcodeEditChrome(isEditing: boolean): void {
    if (!this.sidebarEl) return;
    const header = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-header');
    const badge = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-badge');
    const saveBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-save');
    const cancelBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-cancel');
    if (header) header.textContent = isEditing ? 'Edit Shortcode' : 'Add New Shortcode';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Create Shortcode';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  private startEditShortcode(key: string): void {
    const data = this.shortcodes[key];
    if (!data || !this.sidebarEl) return;
    this.editingShortcodeKey = key;

    const codeIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-code');
    const nameIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name');
    const qtyIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty');
    const unitIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit');
    const errEl = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');

    if (codeIn) codeIn.value = key;
    if (nameIn) nameIn.value = data.foodName;
    if (qtyIn) qtyIn.value = String(data.defaultQuantity ?? data.baseQuantity ?? 1);
    if (unitIn) unitIn.value = data.unit;
    if (errEl) errEl.style.display = 'none';

    this.setShortcodeEditChrome(true);
    codeIn?.focus();
    this.renderManageList();
  }

  private resetShortcodeForm(): void {
    this.editingShortcodeKey = null;
    if (!this.sidebarEl) return;

    const codeIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-code');
    const nameIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name');
    const qtyIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty');
    const unitIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit');
    const errEl = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');

    if (codeIn) codeIn.value = '';
    if (nameIn) nameIn.value = '';
    if (qtyIn) qtyIn.value = '1';
    if (unitIn) unitIn.value = 'g';
    if (errEl) errEl.style.display = 'none';

    this.setShortcodeEditChrome(false);
    this.renderManageList();
  }

  private updateShortcodeLookahead(): void {
    if (!this.sidebarEl) return;
    const codeInput = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-code');
    const errorEl = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');
    if (!codeInput) return;

    const val = codeInput.value.trim().toLowerCase();
    if (errorEl) {
      errorEl.style.display = val && !/^[a-z]+$/.test(val) ? 'block' : 'none';
    }

    if (!val) {
      if (this.editingShortcodeKey) {
        this.resetShortcodeForm();
      } else {
        this.renderManageList();
      }
      return;
    }

    const matched = this.shortcodes[val];
    if (matched) {
      if (this.editingShortcodeKey !== val) {
        this.editingShortcodeKey = val;
        const nameIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name');
        const qtyIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty');
        const unitIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit');
        if (nameIn) nameIn.value = matched.foodName;
        if (qtyIn) qtyIn.value = String(matched.defaultQuantity ?? matched.baseQuantity ?? 1);
        if (unitIn) unitIn.value = matched.unit;
        this.setShortcodeEditChrome(true);
      }
    } else if (this.editingShortcodeKey) {
      this.editingShortcodeKey = null;
      this.setShortcodeEditChrome(false);
    }

    this.renderManageList();
  }

  private async submitShortcodeForm(): Promise<void> {
    if (!this.sidebarEl) return;
    const rawKey =
      this.sidebarEl
        .querySelector<HTMLInputElement>('#cronometer-sc-form-code')
        ?.value.trim()
        .toLowerCase() ?? '';
    const foodName =
      this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name')?.value.trim() ??
      '';
    const qtyRaw =
      this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty')?.value ?? '1';
    const unit =
      this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit')?.value.trim() ||
      'g';

    if (!rawKey || !foodName) {
      this.showToast('Please provide both a code trigger and a food name query.', 'error');
      return;
    }
    if (!/^[a-z]+$/.test(rawKey)) {
      const errorEl = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');
      if (errorEl) errorEl.style.display = 'block';
      return;
    }

    const parsedQty = Number.parseFloat(qtyRaw);
    const defaultQuantity = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;

    if (this.editingShortcodeKey && this.editingShortcodeKey !== rawKey) {
      delete this.shortcodes[this.editingShortcodeKey];
    }

    this.shortcodes[rawKey] = {
      foodName,
      baseQuantity: defaultQuantity,
      defaultQuantity,
      unit,
    };

    await this.deps.storage.set({ shortcodes: this.shortcodes });
    this.resetShortcodeForm();
    this.showToast('Shortcut saved!', 'success');
    this.renderAllViews();
  }

  // --- Mappings Form & Lookahead ---

  private setMappingEditChrome(isEditing: boolean): void {
    if (!this.sidebarEl) return;
    const header = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-header');
    const badge = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-badge');
    const saveBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-save');
    const cancelBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-cancel');
    if (header) header.textContent = isEditing ? 'Edit Mapping' : 'Add New Mapping';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Create Mapping';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  private startEditMapping(key: string): void {
    if (!this.sidebarEl) return;
    this.editingMappingKey = key;
    const srcIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source');
    const dstIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-target');
    if (srcIn) srcIn.value = key;
    if (dstIn) dstIn.value = this.mappings[key] || '';
    this.setMappingEditChrome(true);
    srcIn?.focus();
    this.renderMappings();
  }

  private resetMappingForm(): void {
    this.editingMappingKey = null;
    if (!this.sidebarEl) return;
    const srcIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source');
    const dstIn = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-target');
    if (srcIn) srcIn.value = '';
    if (dstIn) dstIn.value = '';
    this.setMappingEditChrome(false);
    this.renderMappings();
  }

  private updateMappingLookahead(): void {
    if (!this.sidebarEl) return;
    const sourceInput = this.sidebarEl.querySelector<HTMLInputElement>(
      '#cronometer-sc-mapping-source'
    );
    if (!sourceInput) return;
    const val = sourceInput.value.trim().toLowerCase();

    if (!val) {
      if (this.editingMappingKey) {
        this.resetMappingForm();
      } else {
        this.renderMappings();
      }
      return;
    }

    const matchedKey = Object.keys(this.mappings).find((k) => k.toLowerCase() === val);
    if (matchedKey) {
      if (!this.editingMappingKey || this.editingMappingKey.toLowerCase() !== val) {
        this.editingMappingKey = matchedKey;
        const dstIn = this.sidebarEl.querySelector<HTMLInputElement>(
          '#cronometer-sc-mapping-target'
        );
        if (dstIn) dstIn.value = this.mappings[matchedKey];
        this.setMappingEditChrome(true);
      }
    } else if (this.editingMappingKey) {
      this.editingMappingKey = null;
      this.setMappingEditChrome(false);
    }

    this.renderMappings();
  }

  private async submitMappingForm(): Promise<void> {
    if (!this.sidebarEl) return;
    const rawSource =
      this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source')?.value.trim() ??
      '';
    const targetName =
      this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-target')?.value.trim() ??
      '';

    if (!rawSource || !targetName) {
      this.showToast('Please provide both a source and a target mapping name.', 'error');
      return;
    }

    if (this.editingMappingKey && this.editingMappingKey.toLowerCase() !== rawSource.toLowerCase()) {
      delete this.mappings[this.editingMappingKey];
    }

    this.mappings[rawSource] = targetName;
    await this.deps.storage.set({ mappings: this.mappings });
    this.resetMappingForm();
    this.showToast('Mapping saved!', 'success');
    this.renderAllViews();
  }

  // --- Drinks Form & Lookahead ---

  private setDrinkEditChrome(isEditing: boolean): void {
    if (!this.sidebarEl) return;
    const header = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-header');
    const badge = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-badge');
    const saveBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-save');
    const cancelBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-cancel');
    if (header) header.textContent = isEditing ? 'Edit Excluded Drink' : 'Add New Drink Filter';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Add Drink';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  private startEditDrink(val: string): void {
    if (!this.sidebarEl) return;
    this.editingDrinkVal = val;
    const inp = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-drink-name');
    if (inp) inp.value = val;
    this.setDrinkEditChrome(true);
    this.renderDrinks();
  }

  private resetDrinkForm(): void {
    this.editingDrinkVal = null;
    if (!this.sidebarEl) return;
    const inp = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-drink-name');
    if (inp) inp.value = '';
    this.setDrinkEditChrome(false);
    this.renderDrinks();
  }

  private updateDrinkLookahead(): void {
    if (!this.sidebarEl) return;
    const inp = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-drink-name');
    if (!inp) return;
    const val = inp.value.trim().toLowerCase();

    if (!val) {
      if (this.editingDrinkVal) {
        this.resetDrinkForm();
      } else {
        this.renderDrinks();
      }
      return;
    }

    const matched = this.drinks.find((d) => d.toLowerCase() === val);
    if (matched) {
      if (!this.editingDrinkVal || this.editingDrinkVal.toLowerCase() !== val) {
        this.editingDrinkVal = matched;
        this.setDrinkEditChrome(true);
      }
    } else if (this.editingDrinkVal) {
      this.editingDrinkVal = null;
      this.setDrinkEditChrome(false);
    }

    this.renderDrinks();
  }

  private async submitDrinkForm(): Promise<void> {
    const drinkName =
      this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-drink-name')?.value.trim() ??
      '';
    if (!drinkName) {
      this.showToast('Please provide a drink name to exclude.', 'error');
      return;
    }

    if (this.editingDrinkVal && this.editingDrinkVal !== drinkName) {
      this.drinks = this.drinks.filter((d) => d !== this.editingDrinkVal);
    } else if (!this.editingDrinkVal && this.drinks.includes(drinkName)) {
      this.showToast(`The drink '${drinkName}' is already excluded.`, 'warning');
      return;
    }

    if (!this.drinks.includes(drinkName)) this.drinks.push(drinkName);
    await this.deps.storage.set({ drinks: this.drinks });
    this.resetDrinkForm();
    this.showToast('Drink excluded!', 'success');
    this.renderAllViews();
  }

  // --- Trim Endings Form & Lookahead (deliberately preserves leading/trailing spaces) ---

  private setEndingEditChrome(isEditing: boolean): void {
    if (!this.sidebarEl) return;
    const header = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-header');
    const badge = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-badge');
    const saveBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-save');
    const cancelBtn = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-cancel');
    if (header) header.textContent = isEditing ? 'Edit Trim Ending' : 'Add Endings To Trim';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Add Ending';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  private startEditEnding(val: string): void {
    if (!this.sidebarEl) return;
    this.editingEndingVal = val;
    const inp = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-ending-name');
    if (inp) inp.value = val;
    this.setEndingEditChrome(true);
    this.renderEndings();
  }

  private resetEndingForm(): void {
    this.editingEndingVal = null;
    if (!this.sidebarEl) return;
    const inp = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-ending-name');
    if (inp) inp.value = '';
    this.setEndingEditChrome(false);
    this.renderEndings();
  }

  private updateEndingLookahead(): void {
    if (!this.sidebarEl) return;
    const inp = this.sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-ending-name');
    if (!inp) return;
    const val = inp.value.toLowerCase();

    if (!val) {
      if (this.editingEndingVal) {
        this.resetEndingForm();
      } else {
        this.renderEndings();
      }
      return;
    }

    const matched = this.endings.find((e) => e.toLowerCase() === val);
    if (matched) {
      if (!this.editingEndingVal || this.editingEndingVal.toLowerCase() !== val) {
        this.editingEndingVal = matched;
        this.setEndingEditChrome(true);
      }
    } else if (this.editingEndingVal) {
      this.editingEndingVal = null;
      this.setEndingEditChrome(false);
    }

    this.renderEndings();
  }

  private async submitEndingForm(): Promise<void> {
    // Do NOT trim: endings like ", raw" or " (raw)" intentionally include leading spaces
    const endingName =
      this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-ending-name')?.value ?? '';
    if (!endingName) {
      this.showToast('Please provide an ending string to trim.', 'error');
      return;
    }

    if (this.editingEndingVal && this.editingEndingVal !== endingName) {
      this.endings = this.endings.filter((e) => e !== this.editingEndingVal);
    } else if (!this.editingEndingVal && this.endings.includes(endingName)) {
      this.showToast(`The ending '${endingName}' is already registered.`, 'warning');
      return;
    }

    if (!this.endings.includes(endingName)) this.endings.push(endingName);
    await this.deps.storage.set({ endings: this.endings });
    this.resetEndingForm();
    this.showToast('Ending registered!', 'success');
    this.renderAllViews();
  }

  // --- Summary Folder, Format & Diary Export ---

  private async persistSummaryFolder(
    handle: DirectoryHandleLike | null,
    customPath?: string
  ): Promise<void> {
    if (handle) {
      this.summaryFolderHandle = handle;
      this.summaryFolderName = handle.name;
    }
    if (customPath !== undefined) {
      this.summaryFolderPath = sanitizeSummaryPath(customPath);
    } else if (!this.summaryFolderPath && handle) {
      this.summaryFolderPath = handle.name;
    } else {
      this.summaryFolderPath = sanitizeSummaryPath(this.summaryFolderPath);
    }

    await Promise.all([
      handle ? this.deps.folderStore.saveHandle(SUMMARY_FOLDER_KEY, handle) : Promise.resolve(),
      this.deps.folderStore.saveLegacySummaryFolder(handle, this.summaryFolderPath),
      this.deps.storage.set({
        summary_folder_name: this.summaryFolderName,
        summary_folder_path: this.summaryFolderPath,
      }),
    ]);

    this.updateSummaryFolderUI();
  }

  private async pickSummaryFolder(): Promise<DirectoryHandleLike | null> {
    try {
      const handle = await this.deps.folderStore.pickAndSaveFolder(SUMMARY_FOLDER_KEY, 'readwrite');
      await this.persistSummaryFolder(handle);
      this.showToast(`Folder selected: ${handle.name}`, 'success');
      return handle;
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        this.showToast(err instanceof Error ? err.message : 'Failed to select folder.', 'error');
      }
      return null;
    }
  }

  private toggleFolderLabelEditor(show: boolean): void {
    const editor = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-summary-path-editor');
    const input = this.sidebarEl?.querySelector<HTMLInputElement>(
      '#cronometer-sc-summary-path-input'
    );
    if (!editor || !input) return;
    editor.style.display = show ? 'flex' : 'none';
    if (show) {
      input.value = this.summaryFolderPath || this.summaryFolderName || '';
      input.focus();
      input.select();
    }
  }

  private async saveCustomFolderLabel(): Promise<void> {
    const input = this.sidebarEl?.querySelector<HTMLInputElement>(
      '#cronometer-sc-summary-path-input'
    );
    const trimmed = input?.value.trim() ?? '';
    if (trimmed) {
      await this.persistSummaryFolder(this.summaryFolderHandle, trimmed);
      this.showToast('Folder path updated!', 'success');
    }
    this.toggleFolderLabelEditor(false);
  }

  private updateSummaryFolderUI(): void {
    const nameEl = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-summary-folder-name');
    if (!nameEl) return;
    const displayStr =
      sanitizeSummaryPath(this.summaryFolderPath) || sanitizeSummaryPath(this.summaryFolderName);
    if (displayStr) {
      nameEl.textContent = displayStr;
      nameEl.style.color = '#38bdf8';
    } else {
      nameEl.textContent = 'No folder selected';
      nameEl.style.color = '#94a3b8';
    }
  }

  private setDetailFormat(format: DetailExportFormat): void {
    this.detailFormat = format;
    void this.deps.storage.set({ detail_format: format });
    this.updateDetailFormatUI();
  }

  private updateDetailFormatUI(): void {
    const htmlBtn = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-fmt-html');
    const pdfBtn = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-fmt-pdf');
    if (!htmlBtn || !pdfBtn) return;

    if (this.detailFormat === 'pdf') {
      pdfBtn.style.backgroundColor = '#3b82f6';
      pdfBtn.style.color = '#ffffff';
      htmlBtn.style.backgroundColor = 'transparent';
      htmlBtn.style.color = '#94a3b8';
    } else {
      htmlBtn.style.backgroundColor = '#3b82f6';
      htmlBtn.style.color = '#ffffff';
      pdfBtn.style.backgroundColor = 'transparent';
      pdfBtn.style.color = '#94a3b8';
    }
  }

  private async runDiarySummary(writeToFile: boolean): Promise<void> {
    const rows = scrapeDiaryRows(FULL_DIARY_SELECTOR, this.mappings, this.endings);
    if (rows.length === 0) {
      this.showToast(
        'No diary entries found. Please ensure you are on the Cronometer diary page.',
        'warning'
      );
      return;
    }

    const summary = buildDiarySummary(rows, this.drinks, scrapeMacroTargets());
    const container = this.sidebarEl?.querySelector<HTMLElement>(
      '#cronometer-sc-summary-result-container'
    );
    const textarea = this.sidebarEl?.querySelector<HTMLTextAreaElement>(
      '#cronometer-sc-summary-textarea'
    );
    if (container && textarea) {
      container.style.display = 'flex';
      textarea.value = summary.text;
    }

    await this.writeClipboardText(summary.text, textarea ?? undefined);
    this.showToast('Summary generated and copied to clipboard!', 'success', 1000);

    if (!writeToFile) return;

    try {
      const handle = await this.deps.folderStore.ensureWritableHandle(
        SUMMARY_FOLDER_KEY,
        this.summaryFolderHandle
      );
      await this.persistSummaryFolder(handle);

      const dateStr = getCronometerPageDateStr();
      const written = await this.deps.detailExporter.writeSummaryFiles({
        summaryText: summary.text,
        dateStr,
        handle,
        detailFormat: this.detailFormat,
        hooks: {
          hideOverlayForCapture: () => {
            if (this.sidebarEl) this.sidebarEl.style.display = 'none';
            if (this.toggleBtn) this.toggleBtn.style.display = 'none';
            if (this.layoutStyleEl) {
              this.layoutStyleEl.textContent =
                'html { width: 100% !important; margin-left: 0px !important; margin-right: 0px !important; }';
            }
          },
          restoreOverlayAfterCapture: () => {
            if (this.sidebarEl) this.sidebarEl.style.display = 'flex';
            if (this.toggleBtn) this.toggleBtn.style.display = 'flex';
            this.updatePinnedUI();
          },
        },
      });

      const msg = written.detailFileName
        ? `✓ Written ${written.summaryFileName} & ${written.detailFileName}!`
        : `✓ Written ${written.summaryFileName}! Opening print dialog...`;
      this.showToast(msg, 'success', 2500);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        this.showToast(
          `Write error: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    }
  }

  // --- Water Adjustment Workflow ---

  private async runWaterSummary(): Promise<void> {
    const rows = scrapeDiaryRows(SELECTED_DIARY_SELECTOR, this.mappings, this.endings);
    if (rows.length === 0) {
      this.showToast(
        'No selected diary entries found. Please select rows on the Cronometer diary page.',
        'warning'
      );
      return;
    }

    const summary = buildDiarySummary(rows, this.drinks, scrapeMacroTargets());
    this.lastCalculatedWaterWeight = summary.weightEaten;
    this.updateWaterDifferenceUI();

    const container = this.sidebarEl?.querySelector<HTMLElement>(
      '#cronometer-sc-water-result-container'
    );
    const textarea = this.sidebarEl?.querySelector<HTMLTextAreaElement>(
      '#cronometer-sc-water-textarea'
    );
    if (container && textarea) {
      container.style.display = 'flex';
      textarea.value = summary.text;

      await this.writeClipboardText(summary.text, textarea);
      this.showToast('Summary generated and copied to clipboard!', 'success', 1000, '160px');

      // Jump cursor directly into the actual finished weight input just like v1.3.0
      this.schedule(() => {
        this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-water-input')?.focus();
      }, 50);
    }
  }

  private updateWaterDifferenceUI(): void {
    const input = this.sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-water-input');
    const diffEl = this.sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-water-diff');
    const logBtn = this.sidebarEl?.querySelector<HTMLButtonElement>('#cronometer-sc-btn-log-water');
    if (!input || !diffEl) return;

    const inputVal = Number.parseFloat(input.value);
    if (!Number.isFinite(inputVal)) {
      diffEl.textContent = '';
      if (logBtn) logBtn.style.display = 'none';
      return;
    }

    this.currentWaterDiff = inputVal - this.lastCalculatedWaterWeight;
    const sign = this.currentWaterDiff > 0 ? '+' : '';
    diffEl.textContent = `Difference: ${sign}${this.currentWaterDiff.toFixed(1)} g`;
    if (logBtn) {
      logBtn.style.display = this.currentWaterDiff !== 0 ? 'block' : 'none';
    }
  }

  private async logWaterAdjustment(): Promise<void> {
    const isPositive = this.currentWaterDiff > 0;
    const foodName = isPositive ? 'positive adjustment' : 'negative adjustment';
    const amount = Math.round(Math.abs(this.currentWaterDiff));
    if (amount === 0) {
      this.showToast('Difference rounds to 0g; nothing to log.', 'warning');
      return;
    }

    const logBtn = this.sidebarEl?.querySelector<HTMLButtonElement>('#cronometer-sc-btn-log-water');
    const originalText = logBtn?.textContent || 'Log';
    if (logBtn) logBtn.textContent = 'Logging...';

    try {
      const usedDirect = await this.runAutomation({ foodName, unit: 'g' }, amount);
      if (usedDirect) {
        await this.maybeSoftRefreshAfterDirect();
      }
      this.showToast(`Logged ${foodName}!`, 'success');
    } catch {
      this.showToast('Failed to log', 'error');
    } finally {
      if (logBtn) logBtn.textContent = originalText;
    }
  }

  private async writeClipboardText(
    text: string,
    fallbackTextarea?: HTMLTextAreaElement
  ): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (fallbackTextarea) {
        fallbackTextarea.select();
        document.execCommand('copy');
      }
    }
  }

  private showToast(
    message: string,
    tone: ToastTone = 'info',
    duration = 4000,
    bottomOffset = '80px'
  ): void {
    if (!shouldDisplayToast(tone, this.onlyShowErrorMessages)) return;

    const toast = document.createElement('div');
    let bg = '#0284c7';
    if (tone === 'success') bg = '#16a34a';
    if (tone === 'warning' || tone === 'error') bg = '#dc2626';

    Object.assign(toast.style, {
      position: 'fixed',
      bottom: bottomOffset,
      right: '20px',
      padding: '12px 18px',
      backgroundColor: bg,
      color: '#ffffff',
      borderRadius: '6px',
      boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
      zIndex: '1000012',
      fontSize: '13px',
      fontFamily: "'Inter', sans-serif",
      fontWeight: '500',
      transition: 'opacity 0.2s ease, transform 0.2s ease',
    });

    toast.textContent = message;
    document.body.appendChild(toast);

    this.schedule(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      this.schedule(() => {
        toast.remove();
      }, 200);
    }, duration);
  }
}
