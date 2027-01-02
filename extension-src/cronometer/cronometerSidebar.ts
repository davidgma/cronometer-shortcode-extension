// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP controller managing the Cronometer Shortcode Extension sidebar,
 * restoring v1.3.0 slide transitions, pin/position behaviour, auto-focus rules,
 * CRUD auto-edit lookaheads, water adjustment workflow, Config folder sync,
 * and legacy CronometerSummaryFolderDB compatibility.
 * Docs:
 * - Chrome Storage API: https://developer.chrome.com/docs/extensions/reference/api/storage
 * - MDN MutationObserver: https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
 * - MDN requestAnimationFrame: https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame
 */

import { DayEntriesCachePort } from '../infrastructure/dayEntriesCache.ts';
import { FolderHandleStorePort } from '../infrastructure/folderHandleStore.ts';
import {
  CachedFoodNutrientProfile,
  FoodNutrientCachePort,
} from '../infrastructure/foodNutrientCache.ts';
import {
  CloudDriveProvider,
  createDisconnectedH2Status,
  DEFAULT_CLOUD_PREFS_PATH,
  H2BridgeStatusSnapshot,
  isCloudDriveProvider,
  isValidGoogleDriveFolderId,
  normalizeCloudFolderPath,
  resolveCloudDriveEnabledState,
} from '../infrastructure/h2BridgeClient.ts';
import { MessageBusPort } from '../infrastructure/messageBus.ts';
import { StorageRepositoryPort } from '../infrastructure/storageRepository.ts';
import { getChromeApi } from '../shared/chromeEnv.ts';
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
import { DayAddFoodModalPort } from './dayAddFoodModal.ts';
import { DayBiometricModalPort } from './dayBiometricModal.ts';
import { DayDeleteConfirmModalPort, DayEditFoodModalPort } from './dayEditFoodModal.ts';
import { DayExerciseModalPort } from './dayExerciseModal.ts';
import { DayFoodInspectorPort } from './dayFoodInspectorModal.ts';
import { DayNoteModalPort } from './dayNoteModal.ts';
import { computeMacrosFromServings } from './daySelection.ts';
import { computeNextGroupOrderForAllEntries, DropInsertPosition } from './dayServingTransfer.ts';
import {
  buildDaySnapshotFromRpc,
  findFoodIdsNeedingProfileOrMeasures,
} from './daySnapshotBuilder.ts';
import { CronometerDaySyncPort, DayDiarySnapshot } from './daySyncController.ts';
import {
  applyOptimisticAddFood,
  createPendingServingId,
  DaySyncQueuePort,
  DaySyncQueueStatus,
  isPendingServingId,
  matchReconciledServerServingId,
} from './daySyncQueue.ts';
import { DayTimestampModalPort } from './dayTimestampModal.ts';
import { DayTransferFoodModalPort } from './dayTransferFoodModal.ts';
import { DayViewNutrientSelectionContext, DayViewPort } from './dayView.ts';
import { DayViewNutrientsState } from './dayViewNutrients.ts';
import {
  CronometerDetailExporter,
  getCronometerPageDateStr,
  scrapeCronometerCalorieTarget,
} from './diaryExporter.ts';
import {
  computeFoodServingGrams,
  computeFoodServingPreview,
  CronometerDirectClientPort,
  detectDiaryGroupBaseOffset,
  scrapeDomMealGroupNames,
} from './directApiClient.ts';
import { BiometricCatalogData, parseYyyyMmDdParts } from './directRpcProtocol.ts';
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
  DayServingRef,
  NutrientBreakdownMode,
} from './nutrientEngine.ts';
import {
  CreateGoogleSheetRequest,
  CreateGoogleSheetResult,
} from './nutrientSpreadsheetExporter.ts';
import { NutrientSpreadsheetViewPort } from './nutrientSpreadsheetView.ts';
import {
  createDefaultDayViewColors,
  createDefaultDayViewColumnWidths,
  normalizeDayViewColors,
  normalizeDayViewColumnWidths,
  normalizeExcludedFoodSources,
  normalizeOptionalCalorieTarget,
  shouldDisplayToast,
} from './preferencesSchema.ts';
import { CloudPrefsCoordinator } from './sidebar/cloudPrefsCoordinator.ts';
import { DayEntryCrudCoordinator } from './sidebar/dayEntryCrudCoordinator.ts';
import {
  buildDayMealGroupOptionsWithDom,
  readDayEntryCaches,
  replaceTempEntryIdInCache,
  resolveMealGroupOptionByName,
  writeDayEntryCaches,
} from './sidebar/dayEntryHelpers.ts';
import { DayTransferCoordinator } from './sidebar/dayTransferCoordinator.ts';
import {
  FormsExportCoordinator,
  sanitizeSummaryPath,
} from './sidebar/formsExportCoordinator.ts';
import { NutrientsCoordinator } from './sidebar/nutrientsCoordinator.ts';
import { TrendsCoordinator } from './sidebar/trendsCoordinator.ts';
import { PreferencesViewPort } from './preferencesView.ts';
import { CronometerAutomator, parseShortcodeCommands } from './shortcodeEngine.ts';
import {
  buildCronometerRightSidebarHtml,
  buildCronometerSidebarHtml,
} from './sidebarTemplate.ts';
import { TrendsViewPort } from './trendsView.ts';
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
  TrendsMainTabId,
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
  getWorkbenchRightOffset,
  MENU_BAR_HEIGHT,
  openMainTabState,
  parseDayMainTabId,
  parseNutrientSheetMainTabId,
  parseTrendsMainTabId,
  pickDistinctPrimaryTab,
  PRIMARY_TAB_LABELS,
  resolveDualPanelTabAction,
  resolveDualSidePanelWidths,
  STATUS_BAR_HEIGHT,
  toDayMainTabId,
  WorkbenchLayoutState,
  WorkbenchShellPort,
} from './workbenchShell.ts';

export { sanitizeSummaryPath };

const SNIFFER_SOURCE = 'cronometer-sc-sniffer';
const EXT_SOURCE = 'cronometer-sc-ext';
const SYSTEM_UI_FONT_STACK =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const WORKBENCH_OFFSET_ELEMENT_IDS = [
  'cronometer-wb-tabbar',
  'cronometer-wb-empty-canvas',
  'cronometer-wb-day-view',
  'cronometer-wb-preferences-panel',
  'cronometer-wb-trends-view',
  'cronometer-wb-nutrient-sheet',
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function toSafeStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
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
  dayEntriesCache: DayEntriesCachePort;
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
  dayTimestampModal: DayTimestampModalPort;
  dayTransferFoodModal: DayTransferFoodModalPort;
  dayFoodInspectorModal: DayFoodInspectorPort;
  nutrientBreakdownModal: NutrientBreakdownModalPort;
  nutrientSpreadsheetView: NutrientSpreadsheetViewPort;
  trendsView: TrendsViewPort;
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
  private workbenchRightOpen = false;
  private workbenchRightWidth = DEFAULT_WORKBENCH_SIDE_WIDTH;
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
  private knownDiaryGroupOffset: 0 | 1 | null = null;
  private daySelectedRowCount = 0;
  private daySingleFoodSelected = false;
  private daySelectedFoodCount = 0;
  private daySingleExerciseSelected = false;
  private daySingleBiometricSelected = false;
  private daySingleNoteSelected = false;
  private daySelectedEditableCount = 0;
  private lastKnownWeightLbs = 0;
  private biometricCatalogCache: BiometricCatalogData | null = null;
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
  private apiProfiles: CronometerApiProfiles = createDefaultApiProfiles();
  private watchTarget: ApiWatchTarget | null = null;
  private watchCaptureCount = 0;

  private activePrimaryTab: PrimaryTabId = 'log';
  private rightActivePrimaryTab: PrimaryTabId = 'calendar';
  private activeSecondaryTab: SecondaryTabId = 'summary';
  private openMainTabs: MainTabId[] = ['cronometer'];
  private activeMainTab: MainTabId | null = 'cronometer';
  private activePreferencesSubTab: PreferencesSubTabId = 'general';
  private readonly daySnapshots = new Map<string, DayDiarySnapshot>();
  private readonly completedIsoDates = new Set<string>();
  private readonly dayNutrientsMap = new Map<string, DayViewNutrientsState>();
  private readonly dayNutrientProfiles = new Map<string, Map<number, CachedFoodNutrientProfile>>();
  private readonly sheetScopedSelections = new Map<string, DayViewNutrientSelectionContext>();
  private nutrientCacheCount = 0;
  private dayLoadingIso: string | null = null;
  private dayBouncingIso: string | null = null;
  private readonly dirtyCronometerPageDates = new Set<string>();
  private daySyncSeq = 0;
  private syncStatus: DaySyncQueueStatus = {
    state: 'idle',
    pendingCount: 0,
    activeLabel: '',
    lastError: null,
  };

  private toggleBtn: HTMLButtonElement | null = null;
  private sidebarEl: HTMLDivElement | null = null;
  private rightSidebarEl: HTMLDivElement | null = null;
  private layoutStyleEl: HTMLStyleElement | null = null;
  private toastStackEl: HTMLDivElement | null = null;
  private readonly cleanups: Array<() => void> = [];
  private readonly timers = new Set<number>();

  private readonly cloudPrefsCoordinator: CloudPrefsCoordinator;
  private readonly formsExportCoordinator: FormsExportCoordinator;
  private readonly nutrientsCoordinator: NutrientsCoordinator;
  private readonly dayEntryCrudCoordinator: DayEntryCrudCoordinator;
  private readonly dayTransferCoordinator: DayTransferCoordinator;
  private readonly trendsCoordinator: TrendsCoordinator;

  constructor(deps: CronometerSidebarDeps) {
    this.deps = deps;

    this.cloudPrefsCoordinator = new CloudPrefsCoordinator(
      {
        storage: deps.storage,
        messageBus: deps.messageBus,
        cloudFileModal: deps.cloudFileModal,
        preferencesView: deps.preferencesView,
        directClient: deps.directClient,
      },
      {
        getH2Status: () => this.h2Status,
        setH2Status: (status) => {
          this.h2Status = status;
        },
        getLocalExtensionOrigin: () => this.getLocalExtensionOrigin(),
        getEffectiveCloudDriveState: () => this.getEffectiveCloudDriveState(),
        resolveSelectedCloudProvider: (preferred) => this.resolveSelectedCloudProvider(preferred),
        getCurrentUserPreferences: () => this.getCurrentUserPreferences(),
        getCloudTargetState: () => ({
          cloudDriveProvider: this.cloudDriveProvider,
          cloudPrefsPath: this.cloudPrefsPath,
          cloudExportProvider: this.cloudExportProvider,
          cloudExportPath: this.cloudExportPath,
          cloudImportProvider: this.cloudImportProvider,
          cloudImportPath: this.cloudImportPath,
          googleSheetsExportFolderPath: this.googleSheetsExportFolderPath,
          googleSheetsExportFolderId: this.googleSheetsExportFolderId,
        }),
        setCloudTargetState: (patch) => {
          if (patch.cloudDriveProvider !== undefined) {
            this.cloudDriveProvider = patch.cloudDriveProvider;
          }
          if (patch.cloudPrefsPath !== undefined) this.cloudPrefsPath = patch.cloudPrefsPath;
          if (patch.cloudExportProvider !== undefined) {
            this.cloudExportProvider = patch.cloudExportProvider;
          }
          if (patch.cloudExportPath !== undefined) this.cloudExportPath = patch.cloudExportPath;
          if (patch.cloudImportProvider !== undefined) {
            this.cloudImportProvider = patch.cloudImportProvider;
          }
          if (patch.cloudImportPath !== undefined) this.cloudImportPath = patch.cloudImportPath;
          if (patch.googleSheetsExportFolderPath !== undefined) {
            this.googleSheetsExportFolderPath = patch.googleSheetsExportFolderPath;
          }
          if (patch.googleSheetsExportFolderId !== undefined) {
            this.googleSheetsExportFolderId = patch.googleSheetsExportFolderId;
          }
        },
        getConfigData: () => ({
          apiProfiles: this.apiProfiles,
          shortcodes: this.shortcodes,
          mappings: this.mappings,
          drinks: this.drinks,
          endings: this.endings,
          exclusions: this.exclusions,
        }),
        applySavedPreferences: (nextPrefs, safePath, canUseCloudDrive) => {
          const toStore = this.applyCorePreferences(nextPrefs, safePath);
          if (canUseCloudDrive) {
            this.useCloudDriveExplicit = nextPrefs.useCloudDrive;
            toStore.sc_use_cloud_drive = nextPrefs.useCloudDrive;
            const resolvedProvider = this.resolveSelectedCloudProvider(
              nextPrefs.cloudDriveProvider
            );
            this.cloudDriveProvider = resolvedProvider;
            toStore.sc_cloud_drive_provider = resolvedProvider;
          }
          return toStore;
        },
        applyImportedSnapshot: (snapshot, preserveCloudTarget) => {
          const safePath =
            preserveCloudTarget?.path ??
            (snapshot.preferences.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH);
          const toStore = this.applyCorePreferences(snapshot.preferences, safePath);
          this.useCloudDriveExplicit = snapshot.preferences.useCloudDrive;
          this.cloudDriveProvider =
            preserveCloudTarget?.provider ?? snapshot.preferences.cloudDriveProvider;
          this.apiProfiles = snapshot.apiProfiles;
          this.shortcodes = snapshot.shortcodes;
          this.mappings = snapshot.mappings;
          this.drinks = snapshot.drinks;
          this.endings = snapshot.endings;
          this.exclusions = snapshot.exclusions;
          return {
            ...toStore,
            sc_use_cloud_drive: this.useCloudDriveExplicit,
            sc_cloud_drive_provider: this.cloudDriveProvider,
            sc_api_profiles: this.apiProfiles,
            shortcodes: this.shortcodes,
            mappings: this.mappings,
            drinks: this.drinks,
            endings: this.endings,
            exclusions: this.exclusions,
            exclusions_migrated_v1: true,
          };
        },
        setConfigSection: (section, value) => {
          if (section === 'shortcodes') this.shortcodes = value as ShortcodesMap;
          else if (section === 'mappings') this.mappings = value as MappingsMap;
          else if (section === 'drinks') this.drinks = value as string[];
          else if (section === 'endings') this.endings = value as string[];
          else if (section === 'exclusions') this.exclusions = value as string[];
        },
        invalidateAndRecomputeNutrients: () => this.invalidateAndRecomputeNutrients(),
        updatePinnedUI: () => this.updatePinnedUI(),
        renderAllViews: () => this.renderAllViews(),
        renderPreferencesView: () => this.renderPreferencesView(),
        showToast: (message, tone, duration, bottomOffset) =>
          this.showToast(message, tone, duration, bottomOffset),
      }
    );

    this.formsExportCoordinator = new FormsExportCoordinator(
      {
        storage: deps.storage,
        folderStore: deps.folderStore,
        detailExporter: deps.detailExporter,
      },
      {
        getSidebarEl: () => this.sidebarEl,
        getRightSidebarEl: () => this.rightSidebarEl,
        getToggleBtn: () => this.toggleBtn,
        getLayoutStyleEl: () => this.layoutStyleEl,
        getShortcodes: () => this.shortcodes,
        getMappings: () => this.mappings,
        getDrinks: () => this.drinks,
        setDrinks: (next) => {
          this.drinks = next;
        },
        getEndings: () => this.endings,
        setEndings: (next) => {
          this.endings = next;
        },
        runSingleCode: (code) => this.runSingleCode(code),
        runAutomation: (item, amount) => this.runAutomation(item, amount),
        maybeSoftRefreshAfterDirect: () => this.maybeSoftRefreshAfterDirect(),
        writeClipboardText: (text, fallback) => this.writeClipboardText(text, fallback),
        schedule: (fn, ms) => this.schedule(fn, ms),
        updatePinnedUI: () => this.updatePinnedUI(),
        renderAllViews: () => this.renderAllViews(),
        showToast: (message, tone, duration, bottomOffset) =>
          this.showToast(message, tone, duration, bottomOffset),
      }
    );

    this.nutrientsCoordinator = new NutrientsCoordinator(
      {
        foodNutrientCache: deps.foodNutrientCache,
        directClient: deps.directClient,
        daySync: deps.daySync,
        dayFoodInspectorModal: deps.dayFoodInspectorModal,
        nutrientBreakdownModal: deps.nutrientBreakdownModal,
        nutrientSpreadsheetView: deps.nutrientSpreadsheetView,
      },
      {
        getTheme: () => this.theme,
        getActiveMainTab: () => this.activeMainTab,
        getDaySnapshot: (isoDate) => this.daySnapshots.get(isoDate),
        getDayNutrientsMap: () => this.dayNutrientsMap,
        getDayNutrientProfiles: () => this.dayNutrientProfiles,
        getSheetScopedSelections: () => this.sheetScopedSelections,
        getDayViewNutrients: () => this.dayViewNutrients,
        getDayViewNutrientGroupOrder: () => this.dayViewNutrientGroupOrder,
        setNutrientCacheCount: (count) => {
          this.nutrientCacheCount = count;
        },
        resolveEffectiveCalorieTarget: (snapshot) => this.resolveEffectiveCalorieTarget(snapshot),
        ensureWorkbenchView: () => this.ensureWorkbenchView(),
        openMainTab: (tabId) => {
          const next = openMainTabState(this.openMainTabs, tabId);
          this.openMainTabs = next.openMainTabs;
          this.activeMainTab = next.activeMainTab;
          this.updatePinnedUI();
        },
        openPreferencesTab: (subTab) => this.openPreferencesTab(subTab),
        createGoogleSheetFromWorkbook: (req) => this.createGoogleSheetFromWorkbook(req),
        writeClipboardText: (text) => this.writeClipboardText(text),
        renderDayView: () => this.renderDayView(),
        renderNutrientSpreadsheetView: () => this.renderNutrientSpreadsheetView(),
        renderPreferencesView: () => this.renderPreferencesView(),
        showToast: (message, tone, duration, bottomOffset) =>
          this.showToast(message, tone, duration, bottomOffset),
      }
    );

    this.dayEntryCrudCoordinator = new DayEntryCrudCoordinator(
      {
        directClient: deps.directClient,
        daySync: deps.daySync,
        syncQueue: deps.syncQueue,
        foodNutrientCache: deps.foodNutrientCache,
        dayView: deps.dayView,
        dayAddFoodModal: deps.dayAddFoodModal,
        dayEditFoodModal: deps.dayEditFoodModal,
        dayNoteModal: deps.dayNoteModal,
        dayExerciseModal: deps.dayExerciseModal,
        dayBiometricModal: deps.dayBiometricModal,
      },
      {
        getTheme: () => this.theme,
        getKnownDiaryGroups: () => this.knownDiaryGroups,
        getKnownDiaryGroupOffset: () => this.knownDiaryGroupOffset,
        getExcludedFoodSources: () => this.excludedFoodSources,
        getDaySnapshot: (isoDate) => this.daySnapshots.get(isoDate),
        isDayComplete: (isoDate) => this.isDayComplete(isoDate),
        getDayNutrientProfiles: () => this.dayNutrientProfiles,
        captureKnownDiaryGroups: (groups, persist) => this.captureKnownDiaryGroups(groups, persist),
        resolveEffectiveCalorieTarget: (snapshot) => this.resolveEffectiveCalorieTarget(snapshot),
        buildEmptyDaySnapshot: (isoDate) => this.buildEmptyDaySnapshot(isoDate),
        commitOptimisticDayState: (isoDate, nextSnapshot, nextServings, extraProfiles) =>
          this.commitOptimisticDayState(isoDate, nextSnapshot, nextServings, extraProfiles),
        ensureDayEntriesAndProfilesForIso: (isoDate, date) =>
          this.ensureDayEntriesAndProfilesForIso(isoDate, date),
        ensureBiometricCatalogLoaded: () => this.ensureBiometricCatalogLoaded(),
        resolveDefaultExerciseWeightLbs: (isoDate) => this.resolveDefaultExerciseWeightLbs(isoDate),
        setLastKnownWeightLbs: (weightLbs) => {
          this.lastKnownWeightLbs = weightLbs;
        },
        refreshNutrientCacheCount: () => this.refreshNutrientCacheCount(),
        openFoodInspectorForRow: (isoDate, rowIndex) =>
          this.openFoodInspectorForRow(isoDate, rowIndex),
        requestDeleteFoodRows: (isoDate, rowIndices) =>
          this.requestDeleteFoodRows(isoDate, rowIndices),
        showToast: (message, tone, duration, bottomOffset) =>
          this.showToast(message, tone, duration, bottomOffset),
      }
    );

    this.dayTransferCoordinator = new DayTransferCoordinator(
      {
        directClient: deps.directClient,
        daySync: deps.daySync,
        syncQueue: deps.syncQueue,
        foodNutrientCache: deps.foodNutrientCache,
        dayView: deps.dayView,
        dayDeleteConfirmModal: deps.dayDeleteConfirmModal,
        dayTimestampModal: deps.dayTimestampModal,
        dayTransferFoodModal: deps.dayTransferFoodModal,
      },
      {
        getTheme: () => this.theme,
        getKnownDiaryGroups: () => this.knownDiaryGroups,
        getKnownDiaryGroupOffset: () => this.knownDiaryGroupOffset,
        getDaySnapshot: (isoDate) => this.daySnapshots.get(isoDate),
        isDayComplete: (isoDate) => this.isDayComplete(isoDate),
        getDayNutrientProfiles: () => this.dayNutrientProfiles,
        captureKnownDiaryGroups: (groups, persist) => this.captureKnownDiaryGroups(groups, persist),
        buildEmptyDaySnapshot: (isoDate) => this.buildEmptyDaySnapshot(isoDate),
        commitOptimisticDayState: (isoDate, nextSnapshot, nextServings, extraProfiles) =>
          this.commitOptimisticDayState(isoDate, nextSnapshot, nextServings, extraProfiles),
        ensureDayEntriesAndProfilesForIso: (isoDate, date) =>
          this.ensureDayEntriesAndProfilesForIso(isoDate, date),
        renderWorkbenchAndDayView: () => {
          this.deps.workbenchShell.render(this.getLayoutState());
          this.renderDayView();
        },
        showToast: (message, tone, duration, bottomOffset) =>
          this.showToast(message, tone, duration, bottomOffset),
      }
    );

    this.trendsCoordinator = new TrendsCoordinator(
      {
        directClient: deps.directClient,
        dayEntriesCache: deps.dayEntriesCache,
        foodNutrientCache: deps.foodNutrientCache,
        trendsView: deps.trendsView,
      },
      {
        getLayoutSnapshot: () => {
          const eff = this.getEffectiveWorkbenchWidths();
          return {
            viewMode: this.viewMode,
            theme: this.theme,
            activeMainTab: this.activeMainTab,
            workbenchSideOpen: this.workbenchSideOpen,
            workbenchSideWidth: eff.leftWidth,
            workbenchRightOpen: this.workbenchRightOpen,
            workbenchRightWidth: eff.rightWidth,
          };
        },
        getNutrientPrefs: () => this.dayViewNutrients,
        getNutrientGroupOrder: () => this.dayViewNutrientGroupOrder,
        getEffectiveCalorieTargetKcal: () =>
          this.dailyCalorieTargetOverride ?? this.detectedCalorieTargetKcal,
        getBiometricCatalog: () => this.biometricCatalogCache,
        ensureBiometricCatalogLoaded: () => this.ensureBiometricCatalogLoaded(),
        openTrendsMainTab: (tabId) => {
          this.openTrendsTab(tabId);
        },
        onRefreshNutrientCacheCount: () => {
          void this.refreshNutrientCacheCount();
        },
        onDayCompleteObserved: (isoDate, isComplete) => {
          this.recordDayCompleteStatus(isoDate, isComplete, false);
        },
        showToast: (message, tone, duration) => this.showToast(message, tone, duration),
      }
    );
  }

  public async start(): Promise<void> {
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
      onCutFoodRows: (isoDate, rowIndices, sourceGroupName) => {
        void this.cutFoodRowsToClipboard(isoDate, rowIndices, sourceGroupName);
      },
      onPasteFoodClipboard: (isoDate, targetGroupName) => {
        void this.pasteFoodClipboard(isoDate, targetGroupName);
      },
      onAddRoundedTimestamp: (isoDate, rowIndices) => {
        void this.dayTransferCoordinator.addRoundedTimestampToRows(isoDate, rowIndices);
      },
      onCopyEntireDay: (isoDate) => {
        void this.dayTransferCoordinator.copyEntireDayToClipboard(isoDate);
      },
      onClearEntireDay: (isoDate) => {
        void this.dayTransferCoordinator.requestClearEntireDay(isoDate);
      },
      onToggleDayComplete: (isoDate) => {
        this.toggleDayComplete(isoDate);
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
    this.deps.trendsView.mount({
      onToggleIncludeEmptyDays: (tabId, includeEmptyDays) => {
        this.trendsCoordinator.setIncludeEmptyDays(tabId, includeEmptyDays);
      },
      onRefreshRange: (tabId) => {
        void this.trendsCoordinator.loadTrendsTab(tabId as TrendsMainTabId, { forceRefresh: true });
      },
      onCancelLoad: (tabId) => {
        this.trendsCoordinator.cancelLoad(tabId);
      },
      onOpenPreset: (preset) => {
        void this.trendsCoordinator.openTrendsPreset(preset);
      },
      onOpenCustomRange: (start, end) => {
        void this.trendsCoordinator.openTrendsRange(start, end);
      },
      onOpenDayView: (date) => {
        void this.openDayTab(date);
      },
      onCreateGoogleSheet: (req) => this.createGoogleSheetFromWorkbook(req),
      onShowToast: (message, tone, duration) => this.showToast(message, tone, duration),
    });
    this.deps.workbenchShell.mount({
      onToggleView: () => this.toggleViewMode(),
      onToggleTheme: () => this.toggleTheme(),
      onSelectMenuTab: (tabId) => this.handleMenuSelectTab(tabId),
      onClickActivityTab: (tabId) => this.handleActivityBarClick(tabId),
      onClickRightActivityTab: (tabId) => this.handleRightActivityBarClick(tabId),
      onOpenPreferences: () => this.openPreferencesTab('general'),
      onOpenCronometerPage: () => this.openCronometerPageTab(),
      onSelectMainTab: (tabId) => this.selectMainTab(tabId),
      onReorderMainTabs: (nextTabs) => this.reorderMainTabs(nextTabs),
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
      onAddRoundedTimestamp: () => {
        const selected = this.deps.dayView.getSelectedEditableRowIndices?.();
        if (selected && selected.rowIndices.length > 0) {
          void this.dayTransferCoordinator.addRoundedTimestampToRows(
            selected.isoDate,
            selected.rowIndices
          );
        }
      },
      onCopySelectedFoods: () => {
        const selected = this.deps.dayView.getSelectedEditableRowIndices?.();
        if (selected && selected.rowIndices.length > 0) {
          void this.copyFoodRowsToClipboard(selected.isoDate, selected.rowIndices);
        }
      },
      onCutSelectedFoods: () => {
        const selected = this.deps.dayView.getSelectedEditableRowIndices?.();
        if (selected && selected.rowIndices.length > 0) {
          void this.cutFoodRowsToClipboard(selected.isoDate, selected.rowIndices);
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
      onCopyEntireDay: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return;
        void this.dayTransferCoordinator.copyEntireDayToClipboard(toIsoDateKey(activeDay));
      },
      onCopyEntireDayToDate: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return;
        void this.openCopyFoodsToDateModal(toIsoDateKey(activeDay), 'day');
      },
      onClearEntireDay: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return;
        void this.dayTransferCoordinator.requestClearEntireDay(toIsoDateKey(activeDay));
      },
      onToggleDayComplete: () => {
        const activeDay = parseDayMainTabId(this.activeMainTab);
        if (!activeDay) return;
        this.toggleDayComplete(toIsoDateKey(activeDay));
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
      onOpenTrendsPreset: (preset) => {
        void this.trendsCoordinator.openTrendsPreset(preset);
      },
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

    const onWindowResize = (): void => {
      if (this.viewMode === 'workbench' || (this.isOpen && this.isPinned)) {
        this.updatePinnedUI();
      }
    };
    window.addEventListener('resize', onWindowResize);
    this.cleanups.push(() => window.removeEventListener('resize', onWindowResize));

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
      if (!pageDate || !isSameCalendarDate(pageDate, activeDay)) return null;
      const targetIso = toIsoDateKey(activeDay);
      if (
        this.dayBouncingIso === targetIso ||
        this.dirtyCronometerPageDates.has(targetIso) ||
        this.deps.syncQueue.hasPendingWork(targetIso)
      ) {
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
      this.captureDiaryGroupOffsetFromDomSnapshot(fresh, targetIso);
      this.captureDetectedCalorieTarget(fresh.calorieTargetKcal);
      if (this.dayLoadingIso === targetIso && (fresh.foods.length > 0 || fresh.notes.length > 0)) {
        this.dayLoadingIso = null;
      }
      this.renderDayView();
      return { activeDay, foodsChanged };
    };

    this.cleanups.push(
      this.deps.daySync.onDayInfoLoaded((loadedDate) => {
        if (loadedDate) {
          const loadedIso = toIsoDateKey(loadedDate);
          this.schedule(() => {
            const pageDate = this.deps.daySync.getCurrentPageDate();
            if (!pageDate || !isSameCalendarDate(pageDate, loadedDate)) return;
            const domSnapshot = this.deps.daySync.readCurrentPageDay(loadedDate);
            this.captureKnownDiaryGroups(domSnapshot.groups, false);
            this.captureDiaryGroupOffsetFromDomSnapshot(domSnapshot, loadedIso);
          }, 260);
        }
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
      this.deps.daySync.observeDiaryChanges(
        () => {
          this.captureDetectedCalorieTarget(scrapeCronometerCalorieTarget(document));
          const outcome = refreshActiveDayViewFromDom();
          if (outcome?.foodsChanged && this.dayLoadingIso === null) {
            void this.loadDayNutrients(outcome.activeDay, { forceFetchDayInfo: true });
          }
        },
        () =>
          this.viewMode === 'classic' ||
          this.activeMainTab === 'cronometer' ||
          this.detectedCalorieTargetKcal === null
      )
    );

    if (this.deps.daySync.onDayCompleteUpdated) {
      this.cleanups.push(
        this.deps.daySync.onDayCompleteUpdated((isoDate, isComplete) => {
          this.recordDayCompleteStatus(isoDate, isComplete, true);
        })
      );
    }

    this.cleanups.push(
      this.deps.iconCatalog.onChange(() => {
        this.renderDayView();
      })
    );

    this.updatePinnedUI();
    await this.hydrateFromStorage();

    if (this.deps.dayEntriesCache.getAllCompletedIsoDates) {
      void this.deps.dayEntriesCache
        .getAllCompletedIsoDates()
        .then((isoDates) => {
          let changed = false;
          for (const iso of isoDates) {
            if (!this.completedIsoDates.has(iso)) {
              this.completedIsoDates.add(iso);
              changed = true;
            }
          }
          if (changed) {
            this.renderCalendarPanel();
            this.renderDayView();
            this.deps.workbenchShell.render(this.getLayoutState());
          }
        })
        .catch((err) => {
          console.warn('[CronometerSidebar] Failed to load completed day dates from cache:', err);
        });
    }

    this.cleanups.push(
      this.deps.storage.onChange((changes) => {
        const flat: Record<string, unknown> = {};
        for (const [key, change] of Object.entries(changes)) {
          flat[key] = change?.newValue;
        }
        this.applyStoragePreferenceValues(flat, 'change');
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
    this.dirtyCronometerPageDates.clear();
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
    this.deps.dayTimestampModal.dispose();
    this.deps.dayTransferFoodModal.dispose();
    this.deps.dayFoodInspectorModal.dispose();
    this.deps.nutrientBreakdownModal.dispose();
    this.deps.nutrientSpreadsheetView.dispose();
    this.trendsCoordinator.dispose();
    this.deps.trendsView.dispose();
    this.deps.daySync.dispose();
    this.deps.syncQueue.dispose();
    this.deps.foodNutrientCache.dispose();
    this.deps.dayEntriesCache.dispose();
    this.deps.folderStore.dispose();
    this.deps.iconCatalog.dispose();
    this.deps.storage.dispose();
    this.deps.messageBus.dispose();
    this.toggleBtn?.remove();
    this.sidebarEl?.remove();
    this.rightSidebarEl?.remove();
    this.rightSidebarEl = null;
    this.layoutStyleEl?.remove();
    this.toastStackEl?.remove();
    this.toastStackEl = null;
  }

  private schedule(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  /**
   * Single source of truth applying persisted preference & config values both during
   * initial `hydrateFromStorage` and live `storage.onChange` events, with runtime type guards.
   */
  private applyStoragePreferenceValues(
    values: Record<string, unknown>,
    mode: 'hydrate' | 'change'
  ): void {
    const has = (key: string): boolean =>
      mode === 'hydrate' || Object.prototype.hasOwnProperty.call(values, key);

    if (has('shortcodes')) {
      this.shortcodes = isPlainRecord(values.shortcodes)
        ? (values.shortcodes as ShortcodesMap)
        : {};
    }
    if (has('mappings')) {
      this.mappings = isPlainRecord(values.mappings) ? (values.mappings as MappingsMap) : {};
    }
    if (has('drinks')) {
      this.drinks = toSafeStringArray(values.drinks);
    }
    if (has('endings')) {
      this.endings = toSafeStringArray(values.endings);
    }
    if (mode === 'change' && has('exclusions')) {
      this.exclusions = toSafeStringArray(values.exclusions);
    }
    if (has('sc_pinned')) {
      this.isPinned = Boolean(values.sc_pinned);
    }
    if (has('sc_position')) {
      this.position = values.sc_position === 'left' ? 'left' : 'right';
    }
    if (has('sc_width')) {
      this.width = Number(values.sc_width) || 350;
    }
    if (has('sc_view_mode')) {
      this.viewMode = values.sc_view_mode === 'workbench' ? 'workbench' : 'classic';
      if (mode === 'change' && this.viewMode === 'workbench') {
        this.ensureSidebarBuilt();
      }
    }
    if (has('sc_theme')) {
      this.theme = values.sc_theme === 'dark' ? 'dark' : 'light';
    }
    if (has('sc_workbench_side_open')) {
      this.workbenchSideOpen =
        values.sc_workbench_side_open !== undefined ? Boolean(values.sc_workbench_side_open) : true;
    }
    if (has('sc_workbench_side_width')) {
      this.workbenchSideWidth = clampWorkbenchSideWidth(
        values.sc_workbench_side_width !== undefined
          ? Number(values.sc_workbench_side_width)
          : DEFAULT_WORKBENCH_SIDE_WIDTH
      );
    }
    if (has('sc_workbench_right_open')) {
      this.workbenchRightOpen =
        values.sc_workbench_right_open !== undefined
          ? Boolean(values.sc_workbench_right_open)
          : false;
    }
    if (has('sc_workbench_right_width')) {
      this.workbenchRightWidth = clampWorkbenchSideWidth(
        values.sc_workbench_right_width !== undefined
          ? Number(values.sc_workbench_right_width)
          : DEFAULT_WORKBENCH_SIDE_WIDTH
      );
    }
    if (has('sc_active_tab')) {
      const nextTab = values.sc_active_tab;
      if (
        nextTab === 'log' ||
        nextTab === 'manage' ||
        nextTab === 'spreadsheet' ||
        nextTab === 'calendar'
      ) {
        this.activePrimaryTab = nextTab;
        if (mode === 'change') {
          if (this.rightActivePrimaryTab === nextTab) {
            this.rightActivePrimaryTab = pickDistinctPrimaryTab(nextTab);
          }
          if (this.sidebarEl) this.switchPrimaryTab(nextTab, false);
        }
      } else if (mode === 'hydrate') {
        this.activePrimaryTab = 'log';
      }
    }
    if (has('sc_workbench_right_tab')) {
      const nextRightTab = values.sc_workbench_right_tab;
      if (
        nextRightTab === 'log' ||
        nextRightTab === 'manage' ||
        nextRightTab === 'spreadsheet' ||
        nextRightTab === 'calendar'
      ) {
        this.rightActivePrimaryTab =
          nextRightTab !== this.activePrimaryTab
            ? nextRightTab
            : pickDistinctPrimaryTab(this.activePrimaryTab);
      } else if (mode === 'hydrate') {
        this.rightActivePrimaryTab =
          this.activePrimaryTab !== 'calendar'
            ? 'calendar'
            : pickDistinctPrimaryTab(this.activePrimaryTab);
      }
    }
    if (mode === 'change' && has('detail_format')) {
      this.formsExportCoordinator.setDetailFormatFromStorage(
        values.detail_format === 'pdf' ? 'pdf' : 'html'
      );
      this.updateDetailFormatUI();
    }
    if (has('sc_direct_mode')) {
      this.directMode = Boolean(values.sc_direct_mode);
    }
    if (has('sc_direct_autorefresh')) {
      this.directAutoRefresh =
        values.sc_direct_autorefresh !== undefined ? Boolean(values.sc_direct_autorefresh) : true;
    }
    if (has('sc_only_show_errors')) {
      this.onlyShowErrorMessages = Boolean(values.sc_only_show_errors);
    }
    if (has('sc_hide_cookie_button')) {
      this.hideCookiePreferencesButton =
        values.sc_hide_cookie_button !== undefined ? Boolean(values.sc_hide_cookie_button) : true;
    }
    if (has('sc_hide_support_button')) {
      this.hideSupportButton =
        values.sc_hide_support_button !== undefined ? Boolean(values.sc_hide_support_button) : true;
    }
    if (has('sc_cal_pinned_mode')) {
      this.calendarPinnedMode = values.sc_cal_pinned_mode === 'fixed' ? 'fixed' : 'relativeYear';
    }
    if (has('sc_cal_pinned_year_offset')) {
      const val = Number(values.sc_cal_pinned_year_offset);
      this.calendarPinnedYearOffset =
        values.sc_cal_pinned_year_offset !== undefined && Number.isFinite(val)
          ? Math.max(1, Math.min(20, Math.trunc(val)))
          : 1;
    }
    if (has('sc_cal_pinned_fixed_month')) {
      const val = Number(values.sc_cal_pinned_fixed_month);
      this.calendarPinnedFixedMonth =
        values.sc_cal_pinned_fixed_month !== undefined && Number.isFinite(val)
          ? Math.max(1, Math.min(12, Math.trunc(val)))
          : 1;
    }
    if (has('sc_cal_pinned_fixed_year')) {
      const val = Number(values.sc_cal_pinned_fixed_year);
      this.calendarPinnedFixedYear =
        values.sc_cal_pinned_fixed_year !== undefined && Number.isFinite(val)
          ? Math.max(2020, Math.min(2099, Math.trunc(val)))
          : 2030;
    }
    if (has('sc_day_view_colors')) {
      this.dayViewColors = normalizeDayViewColors(values.sc_day_view_colors);
    }
    if (has('sc_day_view_column_widths')) {
      this.dayViewColumnWidths = normalizeDayViewColumnWidths(values.sc_day_view_column_widths);
    }
    if (has('sc_day_view_icons')) {
      this.dayViewIcons = normalizeDayViewIcons(values.sc_day_view_icons);
      this.preloadConfiguredLucideIcons();
    }
    let nutrientsChanged = false;
    if (has('sc_day_view_nutrients')) {
      this.dayViewNutrients = normalizeDayViewNutrients(values.sc_day_view_nutrients);
      nutrientsChanged = true;
    }
    if (has('sc_day_view_nutrient_group_order')) {
      this.dayViewNutrientGroupOrder = normalizeNutrientGroupOrder(
        values.sc_day_view_nutrient_group_order
      );
      nutrientsChanged = true;
    }
    if (mode === 'change' && nutrientsChanged) {
      this.invalidateAndRecomputeNutrients();
    }
    if (has('sc_google_sheets_folder_path')) {
      this.googleSheetsExportFolderPath = normalizeCloudFolderPath(
        typeof values.sc_google_sheets_folder_path === 'string'
          ? values.sc_google_sheets_folder_path
          : String(values.sc_google_sheets_folder_path ?? '')
      );
    }
    if (has('sc_google_sheets_folder_id')) {
      const rawId =
        typeof values.sc_google_sheets_folder_id === 'string'
          ? values.sc_google_sheets_folder_id.trim()
          : String(values.sc_google_sheets_folder_id ?? '').trim();
      this.googleSheetsExportFolderId = isValidGoogleDriveFolderId(rawId) ? rawId : '';
    }
    if (has('sc_daily_calorie_target_override')) {
      this.dailyCalorieTargetOverride = normalizeOptionalCalorieTarget(
        values.sc_daily_calorie_target_override,
        null
      );
    }
    if (has('sc_detected_calorie_target_kcal')) {
      this.detectedCalorieTargetKcal = normalizeOptionalCalorieTarget(
        values.sc_detected_calorie_target_kcal,
        null
      );
    }
    if (has('sc_excluded_food_sources')) {
      this.excludedFoodSources = normalizeExcludedFoodSources(values.sc_excluded_food_sources, []);
    }
    if (has('sc_override_diary_chevron')) {
      this.overrideDiaryChevronToDayView =
        values.sc_override_diary_chevron !== undefined
          ? Boolean(values.sc_override_diary_chevron)
          : true;
      this.syncAllDiaryChevronTooltips();
    }
    if (has('sc_known_diary_groups')) {
      this.knownDiaryGroups = this.normalizeKnownGroupList(values.sc_known_diary_groups);
    }
    if (has('sc_known_diary_group_offset')) {
      const val = values.sc_known_diary_group_offset;
      this.knownDiaryGroupOffset = val === 0 || val === 1 ? val : null;
    }
    if (has('sc_use_cloud_drive')) {
      this.useCloudDriveExplicit =
        typeof values.sc_use_cloud_drive === 'boolean' ? values.sc_use_cloud_drive : null;
    }
    if (has('sc_cloud_drive_provider')) {
      this.cloudDriveProvider = isCloudDriveProvider(values.sc_cloud_drive_provider)
        ? values.sc_cloud_drive_provider
        : '';
    }
    if (has('sc_cloud_prefs_path')) {
      const rawPath =
        typeof values.sc_cloud_prefs_path === 'string'
          ? values.sc_cloud_prefs_path.trim()
          : String(values.sc_cloud_prefs_path ?? '').trim();
      this.cloudPrefsPath = rawPath || DEFAULT_CLOUD_PREFS_PATH;
    }
    if (has('sc_cloud_export_provider')) {
      this.cloudExportProvider = isCloudDriveProvider(values.sc_cloud_export_provider)
        ? values.sc_cloud_export_provider
        : mode === 'hydrate'
          ? this.cloudDriveProvider
          : '';
    }
    if (has('sc_cloud_export_path')) {
      this.cloudExportPath =
        typeof values.sc_cloud_export_path === 'string'
          ? values.sc_cloud_export_path.trim()
          : String(values.sc_cloud_export_path ?? '').trim();
    }
    if (has('sc_cloud_import_provider')) {
      this.cloudImportProvider = isCloudDriveProvider(values.sc_cloud_import_provider)
        ? values.sc_cloud_import_provider
        : '';
    }
    if (has('sc_cloud_import_path')) {
      this.cloudImportPath =
        typeof values.sc_cloud_import_path === 'string'
          ? values.sc_cloud_import_path.trim()
          : String(values.sc_cloud_import_path ?? '').trim();
    }
    if (has('sc_api_profiles')) {
      this.apiProfiles = mergeStoredApiProfiles(values.sc_api_profiles);
      this.deps.directClient.setApiProfiles(this.apiProfiles);
    }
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
      sc_workbench_right_open?: boolean;
      sc_workbench_right_width?: number;
      sc_workbench_right_tab?: string;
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
      sc_known_diary_group_offset?: 0 | 1;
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
      'sc_workbench_right_open',
      'sc_workbench_right_width',
      'sc_workbench_right_tab',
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
      'sc_known_diary_group_offset',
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

    this.applyStoragePreferenceValues(data as Record<string, unknown>, 'hydrate');
    this.exclusions = await this.deps.storage.loadOrMigrateExclusions();
    this.captureKnownDiaryGroups(scrapeDomMealGroupNames(document), false);
    this.captureDetectedCalorieTarget(scrapeCronometerCalorieTarget(document), false);
    await this.formsExportCoordinator.hydrateFolderAndFormat(data);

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
    btn.setAttribute('aria-label', 'Toggle Cronometer Shortcodes');
    btn.setAttribute('aria-expanded', 'false');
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
      fontFamily: SYSTEM_UI_FONT_STACK,
      transform: this.position === 'left' ? 'translateX(-150%)' : 'translateX(150%)',
    });

    sidebar.innerHTML = buildCronometerSidebarHtml();
    document.body.appendChild(sidebar);
    this.sidebarEl = sidebar;

    const rightSidebar = document.createElement('div');
    rightSidebar.id = 'cronometer-sc-right-sidebar';
    Object.assign(rightSidebar.style, {
      position: 'fixed',
      top: `${MENU_BAR_HEIGHT}px`,
      right: `${ACTIVITY_BAR_WIDTH}px`,
      width: `${this.workbenchRightWidth}px`,
      height: `calc(100vh - ${MENU_BAR_HEIGHT + STATUS_BAR_HEIGHT}px)`,
      backgroundColor: '#1e293b',
      color: '#f8fafc',
      zIndex: '999998',
      display: 'none',
      flexDirection: 'column',
      fontFamily: SYSTEM_UI_FONT_STACK,
      boxSizing: 'border-box',
    });
    rightSidebar.innerHTML = buildCronometerRightSidebarHtml();
    document.body.appendChild(rightSidebar);
    this.rightSidebarEl = rightSidebar;

    rightSidebar
      .querySelector<HTMLElement>('#cronometer-sc-right-workbench-collapse')
      ?.addEventListener('click', () => this.setWorkbenchRightOpen(false));
    this.bindRightResizeHandle(rightSidebar);

    const calendarHost = sidebar.querySelector<HTMLElement>('#cronometer-sc-tab-calendar');
    if (calendarHost) {
      this.deps.calendarPanel.mount(calendarHost, {
        onSelectDate: (date) => {
          void this.openDayTab(date);
        },
        onOpenTrendsRange: (start, end) => {
          void this.trendsCoordinator.openTrendsRange(start, end);
        },
        onOpenTrendsPreset: (preset) => {
          void this.trendsCoordinator.openTrendsPreset(preset);
        },
      });
    }

    this.bindSidebarEvents(sidebar);
    this.syncDockedPanes();
    this.updatePinnedUI();
    this.updateDetailFormatUI();
    this.updateSummaryFolderUI();
    this.renderAllViews();
  }

  private querySidebar<T extends Element = HTMLElement>(selector: string): T | null {
    return (
      this.sidebarEl?.querySelector<T>(selector) ??
      this.rightSidebarEl?.querySelector<T>(selector) ??
      null
    );
  }

  private getEffectiveWorkbenchWidths(): { leftWidth: number; rightWidth: number } {
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
    return resolveDualSidePanelWidths(
      this.workbenchSideOpen,
      this.workbenchSideWidth,
      this.workbenchRightOpen,
      this.workbenchRightWidth,
      viewportWidth
    );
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
      const textarea = this.querySidebar<HTMLTextAreaElement>('#cronometer-sc-water-textarea');
      if (textarea) {
        void this.writeClipboardText(textarea.value, textarea);
        this.showToast('Water summary copied to clipboard!', 'success', 1000, '160px');
      }
    });
    on('#cronometer-sc-water-input', 'input', () => this.updateWaterDifferenceUI());
    on('#cronometer-sc-water-input', 'keydown', (ev) => {
      if ((ev as KeyboardEvent).key === 'Enter') {
        ev.preventDefault();
        const logBtn = this.querySidebar<HTMLButtonElement>('#cronometer-sc-btn-log-water');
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
      const textarea = this.querySidebar<HTMLTextAreaElement>('#cronometer-sc-summary-textarea');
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

  /**
   * Lightweight layout-only update used during active sidebar resize drags so
   * `mousemove` stays smooth at 60fps without rebuilding all 6 Workbench views.
   */
  private applyWorkbenchResizeGeometry(): void {
    const layoutState = this.getLayoutState();
    if (this.layoutStyleEl) {
      this.layoutStyleEl.textContent = buildWorkbenchLayoutCss(layoutState);
    }
    if (this.sidebarEl) {
      this.sidebarEl.style.width = `${layoutState.workbenchSideWidth}px`;
    }
    if (this.rightSidebarEl) {
      this.rightSidebarEl.style.width = `${layoutState.workbenchRightWidth ?? DEFAULT_WORKBENCH_SIDE_WIDTH}px`;
    }
    const leftOffset = getWorkbenchLeftOffset(
      layoutState.workbenchSideOpen,
      layoutState.workbenchSideWidth
    );
    const rightOffset = getWorkbenchRightOffset(
      layoutState.workbenchRightOpen,
      layoutState.workbenchRightWidth
    );
    for (const id of WORKBENCH_OFFSET_ELEMENT_IDS) {
      const el = document.getElementById(id);
      if (el) {
        el.style.left = `${leftOffset}px`;
        el.style.right = `${rightOffset}px`;
      }
    }
  }

  private bindResizeHandle(sidebar: HTMLDivElement): void {
    const resizer = sidebar.querySelector<HTMLElement>('#cronometer-sc-resizer');
    if (!resizer) return;
    resizer.setAttribute('role', 'separator');
    resizer.setAttribute('aria-orientation', 'vertical');
    resizer.setAttribute('aria-label', 'Resize sidebar');

    let isResizing = false;
    let resizeStartX = 0;
    let resizeStartWidth = 350;
    let pendingRafId: number | null = null;
    let latestClientX = 0;

    const flushResizeFrame = (): void => {
      pendingRafId = null;
      if (!isResizing) return;
      if (this.viewMode === 'workbench') {
        const delta = latestClientX - resizeStartX;
        this.workbenchSideWidth = clampWorkbenchSideWidth(resizeStartWidth + delta);
        this.applyWorkbenchResizeGeometry();
        return;
      }

      const delta =
        this.position === 'left' ? latestClientX - resizeStartX : resizeStartX - latestClientX;
      const newWidth = Math.max(200, Math.min(800, resizeStartWidth + delta));
      this.width = newWidth;
      sidebar.style.width = `${newWidth}px`;
      if (this.isPinned) {
        document.body.style.marginLeft = this.position === 'left' ? `${newWidth}px` : '0px';
        document.body.style.marginRight = this.position === 'right' ? `${newWidth}px` : '0px';
      }
    };

    const onMove = (ev: MouseEvent): void => {
      if (!isResizing) return;
      latestClientX = ev.clientX;
      if (pendingRafId === null) {
        pendingRafId = window.requestAnimationFrame(flushResizeFrame);
      }
    };

    const onUp = (): void => {
      if (!isResizing) return;
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
        flushResizeFrame();
      }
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
      latestClientX = ev.clientX;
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
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
      }
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    });
  }

  private bindRightResizeHandle(rightSidebar: HTMLDivElement): void {
    const resizer = rightSidebar.querySelector<HTMLElement>('#cronometer-sc-right-resizer');
    if (!resizer) return;
    resizer.setAttribute('role', 'separator');
    resizer.setAttribute('aria-orientation', 'vertical');
    resizer.setAttribute('aria-label', 'Resize right sidebar');

    let isResizing = false;
    let resizeStartX = 0;
    let resizeStartWidth = DEFAULT_WORKBENCH_SIDE_WIDTH;
    let pendingRafId: number | null = null;
    let latestClientX = 0;

    const flushResizeFrame = (): void => {
      pendingRafId = null;
      if (!isResizing || this.viewMode !== 'workbench') return;
      const delta = resizeStartX - latestClientX;
      this.workbenchRightWidth = clampWorkbenchSideWidth(resizeStartWidth + delta);
      this.applyWorkbenchResizeGeometry();
    };

    const onMove = (ev: MouseEvent): void => {
      if (!isResizing || this.viewMode !== 'workbench') return;
      latestClientX = ev.clientX;
      if (pendingRafId === null) {
        pendingRafId = window.requestAnimationFrame(flushResizeFrame);
      }
    };

    const onUp = (): void => {
      if (!isResizing) return;
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
        flushResizeFrame();
      }
      isResizing = false;
      document.body.style.cursor = '';
      const finalWidth = clampWorkbenchSideWidth(
        parseInt(getComputedStyle(rightSidebar).width, 10) || DEFAULT_WORKBENCH_SIDE_WIDTH
      );
      this.workbenchRightWidth = finalWidth;
      void this.deps.storage
        .set({ sc_workbench_right_width: finalWidth })
        .finally(() => this.updatePinnedUI());
    };

    resizer.addEventListener('mousedown', (ev) => {
      if (this.viewMode !== 'workbench') return;
      isResizing = true;
      resizeStartX = ev.clientX;
      latestClientX = ev.clientX;
      resizeStartWidth =
        parseInt(getComputedStyle(rightSidebar).width, 10) || this.workbenchRightWidth;
      document.body.style.cursor = 'col-resize';
    });

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    this.cleanups.push(() => {
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
      }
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
    this.deps.dayTimestampModal.setTheme(this.theme);
    this.deps.dayTransferFoodModal.setTheme(this.theme);
    this.deps.dayFoodInspectorModal.setTheme(this.theme);
    this.deps.nutrientBreakdownModal.setTheme(this.theme);
    this.deps.cloudFileModal.setTheme(this.theme);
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

  /**
   * Aligns a DOM-scraped Cronometer snapshot with captured GWT-RPC entries for the
   * same date to persist whether the user's diary groups are 0-based or 1-based.
   */
  private captureDiaryGroupOffsetFromDomSnapshot(
    domSnapshot: DayDiarySnapshot,
    isoDate: string
  ): void {
    const groups = domSnapshot.groups ?? [];
    if (groups.length === 0 || domSnapshot.foods.length === 0) return;
    const entryGroups: number[] = [
      ...(this.deps.daySync.getCapturedServings(isoDate) ?? []).map((s) => s.group),
      ...(this.deps.daySync.getCapturedExercises(isoDate) ?? []).map((e) => e.group),
      ...(this.deps.daySync.getCapturedBiometrics(isoDate) ?? []).map((b) => b.group),
      ...(this.deps.daySync.getCapturedNotes(isoDate) ?? []).map((n) => n.group),
    ];
    if (entryGroups.length === 0) return;
    const detected = detectDiaryGroupBaseOffset(groups, domSnapshot, entryGroups, null);
    if (this.knownDiaryGroupOffset !== detected) {
      this.knownDiaryGroupOffset = detected;
      void this.deps.storage.set({ sc_known_diary_group_offset: detected });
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
    this.flushDirtyCronometerPageIfNeeded();
  }

  /**
   * Lazily bounces Cronometer's live diary page only when the user actually switches
   * back to the Cronometer Page tab on a date that was modified optimistically in Day View.
   */
  private flushDirtyCronometerPageIfNeeded(): void {
    if (this.dirtyCronometerPageDates.size === 0) return;
    const pageDate = this.deps.daySync.getCurrentPageDate();
    if (!pageDate) return;
    const pageIso = toIsoDateKey(pageDate);
    if (!this.dirtyCronometerPageDates.has(pageIso)) return;
    this.dirtyCronometerPageDates.delete(pageIso);
    this.dayBouncingIso = pageIso;
    void this.deps.directClient.triggerDateBounceRefresh().finally(() => {
      this.schedule(() => {
        if (this.dayBouncingIso === pageIso) {
          this.dayBouncingIso = null;
        }
      }, 320);
    });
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

  /**
   * Loads a Day View tab directly via read-only GWT-RPC `getDayInfo`, cached
   * `/api/v3/food/{id}` profiles & measures, and (when needed) the biometric catalog.
   * Never drives Cronometer's underlying GWT DatePicker or mutates the Cronometer tab.
   * Returns `true` when handled (including staleness/pending-queue bailouts), or `false`
   * when the GWT-RPC session is not yet available so the caller can fall back to DOM sync.
   */
  private async tryLoadDayTabViaRpc(date: CalendarDate, seq: number): Promise<boolean> {
    const iso = toIsoDateKey(date);
    if (this.deps.syncQueue.hasPendingWork(iso)) {
      return true;
    }

    const fetched = await this.deps.directClient.fetchDayInfoEntries(date);
    if (seq !== this.daySyncSeq) return true;
    if (fetched === null) return false;
    if (this.deps.syncQueue.hasPendingWork(iso)) return true;

    this.deps.daySync.setCapturedServings(iso, fetched.servings);
    this.deps.daySync.setCapturedExercises(iso, fetched.exercises);
    this.deps.daySync.setCapturedBiometrics(iso, fetched.biometrics);
    this.deps.daySync.setCapturedNotes(iso, fetched.notes);
    if (typeof fetched.isComplete === 'boolean') {
      this.recordDayCompleteStatus(iso, fetched.isComplete, true);
    }
    const weightSample = fetched.exercises.find(
      (ex) => Number.isFinite(ex.weight) && ex.weight > 0
    );
    if (weightSample) {
      this.lastKnownWeightLbs = weightSample.weight;
    }

    const uniqueFoodIds = Array.from(
      new Set(
        fetched.servings
          .map((s) => s.foodId)
          .filter((id) => Number.isInteger(id) && id > 0)
      )
    );

    const profiles =
      uniqueFoodIds.length > 0
        ? await this.deps.foodNutrientCache.getMany(uniqueFoodIds)
        : new Map<number, CachedFoodNutrientProfile>();
    if (seq !== this.daySyncSeq) return true;

    const missingIds = findFoodIdsNeedingProfileOrMeasures(fetched.servings, profiles);
    if (missingIds.length > 0) {
      const newlyFetched: CachedFoodNutrientProfile[] = [];
      const concurrency = Math.min(6, missingIds.length);
      let cursor = 0;

      const worker = async (): Promise<void> => {
        while (cursor < missingIds.length) {
          const idx = cursor++;
          const foodId = missingIds[idx];
          const bundle = await this.deps.directClient.fetchFoodDetailBundle(foodId);
          if (bundle?.nutrientProfile) {
            const profileWithMeasures: CachedFoodNutrientProfile =
              bundle.nutrientProfile.measures !== undefined
                ? bundle.nutrientProfile
                : { ...bundle.nutrientProfile, measures: bundle.measures };
            profiles.set(profileWithMeasures.foodId, profileWithMeasures);
            newlyFetched.push(profileWithMeasures);
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      if (seq !== this.daySyncSeq) return true;

      if (newlyFetched.length > 0) {
        await this.deps.foodNutrientCache.putMany(newlyFetched);
        void this.refreshNutrientCacheCount();
      }
    }

    const biometricCatalog =
      fetched.biometrics.length > 0
        ? await this.ensureBiometricCatalogLoaded()
        : this.biometricCatalogCache;
    if (seq !== this.daySyncSeq) return true;
    if (this.deps.syncQueue.hasPendingWork(iso)) return true;

    if (this.knownDiaryGroups.length === 0) {
      this.captureKnownDiaryGroups(scrapeDomMealGroupNames(document), false);
    }

    const existing = this.daySnapshots.get(iso);
    const snapshot = buildDaySnapshotFromRpc({
      date,
      dayInfo: fetched,
      profilesById: profiles,
      knownDiaryGroups: this.knownDiaryGroups,
      groupBaseOffset: this.knownDiaryGroupOffset,
      biometricCatalog,
      calorieTargetKcal: existing?.calorieTargetKcal ?? this.detectedCalorieTargetKcal,
      defaultCalorieUnit: existing?.calorieType || 'kcal',
    });

    this.daySnapshots.set(iso, snapshot);
    this.dayNutrientProfiles.set(iso, profiles);

    const computation = computeDayNutrientSummary(
      fetched.servings,
      profiles,
      this.dayViewNutrients,
      this.dayViewNutrientGroupOrder
    );
    this.dayNutrientsMap.set(iso, {
      loading: false,
      computation,
    });

    return true;
  }

  private async syncAndLoadDayTab(
    date: CalendarDate,
    options: { forceFetchDayInfo?: boolean } = {}
  ): Promise<void> {
    const iso = toIsoDateKey(date);
    const seq = ++this.daySyncSeq;
    const existing = this.daySnapshots.get(iso);
    const hasCleanSnapshot = Boolean(existing && !existing.syncWarning);
    const silentRefresh = hasCleanSnapshot && !options.forceFetchDayInfo;

    if (!silentRefresh) {
      this.dayLoadingIso = iso;
      this.renderDayView();
    }

    // Primary path: read directly via Cronometer's read-only GWT-RPC `getDayInfo`
    // without touching or navigating Cronometer's underlying GWT page/DatePicker.
    let loadedViaRpc = false;
    try {
      loadedViaRpc = await this.tryLoadDayTabViaRpc(date, seq);
    } catch (err) {
      console.warn('[CronometerSidebar] Direct RPC day load failed; falling back to DOM sync:', err);
      loadedViaRpc = false;
    }

    if (seq !== this.daySyncSeq) return;
    if (loadedViaRpc) {
      this.dayLoadingIso = null;
      this.renderDayView();
      this.renderNutrientSpreadsheetView();
      this.deps.workbenchShell.render(this.getLayoutState());
      return;
    }

    // When switching between already-loaded tabs before RPC session capture, keep the clean
    // cached snapshot rather than driving Cronometer's hidden DatePicker.
    if (silentRefresh) {
      void this.loadDayNutrients(date, { forceFetchDayInfo: false, silent: true });
      return;
    }

    // Fallback path (only when GWT-RPC session token has not been captured yet):
    // synchronize via Cronometer's DOM DatePicker and scrape the loaded diary table.
    if (this.dirtyCronometerPageDates.has(iso)) {
      const pageDate = this.deps.daySync.getCurrentPageDate();
      if (pageDate && isSameCalendarDate(pageDate, date)) {
        this.dirtyCronometerPageDates.delete(iso);
        this.dayBouncingIso = iso;
        try {
          await this.deps.directClient.triggerDateBounceRefresh();
          await new Promise((resolve) => window.setTimeout(resolve, 260));
        } finally {
          if (this.dayBouncingIso === iso) {
            this.dayBouncingIso = null;
          }
        }
        if (seq !== this.daySyncSeq) return;
      }
    }

    try {
      const snapshot = await this.deps.daySync.syncAndReadDay(date);
      if (seq !== this.daySyncSeq) return;
      const latestExisting = this.daySnapshots.get(iso);
      if (snapshot.syncWarning) {
        // Preserve previously loaded clean entries rather than wiping them on a transient mismatch
        if (latestExisting && !latestExisting.syncWarning) {
          this.daySnapshots.set(iso, {
            ...latestExisting,
            syncWarning: snapshot.syncWarning,
          });
        } else {
          this.daySnapshots.set(iso, snapshot);
        }
      } else {
        this.dirtyCronometerPageDates.delete(iso);
        this.daySnapshots.set(iso, snapshot);
        this.captureKnownDiaryGroups(snapshot.groups, false);
        this.captureDiaryGroupOffsetFromDomSnapshot(snapshot, iso);
        this.captureDetectedCalorieTarget(snapshot.calorieTargetKcal, false);
      }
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
    return this.nutrientsCoordinator.refreshNutrientCacheCount();
  }

  private openTrendsTab(tabId: TrendsMainTabId): void {
    this.ensureWorkbenchView();
    const next = openMainTabState(this.openMainTabs, tabId);
    this.openMainTabs = next.openMainTabs;
    this.activeMainTab = next.activeMainTab;
    this.updatePinnedUI();
  }

  private invalidateAndRecomputeNutrients(): void {
    this.nutrientsCoordinator.invalidateAndRecomputeNutrients();
    this.trendsCoordinator.recomputeAllOpenTabs();
  }

  private openNutrientBreakdownModal(
    isoDate: string,
    groupId: NutrientGroupId,
    nutrientKey?: string,
    selectionContext?: DayViewNutrientSelectionContext
  ): void {
    this.nutrientsCoordinator.openNutrientBreakdownModal(
      isoDate,
      groupId,
      nutrientKey,
      selectionContext
    );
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
   * silently fetches authoritative server IDs/completion via GWT-RPC `getDayInfo` and
   * updates nutrients in place without bouncing Cronometer's hidden GWT DOM while in Day View.
   * Any modified dates are marked dirty and lazily bounced if the user switches to Cronometer Page.
   */
  private async reconcileDatesAfterQueueDrain(touchedDates: CalendarDate[]): Promise<void> {
    const liveParts = parseYyyyMmDdParts(getCronometerPageDateStr());

    for (const date of touchedDates) {
      const iso = toIsoDateKey(date);
      void this.trendsCoordinator.invalidateCachedDay(iso);
      if (this.deps.syncQueue.hasPendingWork(iso)) continue;

      const onSamePageDate =
        liveParts.year === date.year &&
        liveParts.month === date.month &&
        liveParts.day === date.day;

      if (onSamePageDate && this.activeMainTab === 'cronometer') {
        // User is currently looking directly at Cronometer's own page, so refresh it now
        this.dirtyCronometerPageDates.delete(iso);
        this.dayBouncingIso = iso;
        try {
          await this.deps.directClient.triggerDateBounceRefresh();
          await new Promise((resolve) => window.setTimeout(resolve, 260));
        } finally {
          if (this.dayBouncingIso === iso) {
            this.dayBouncingIso = null;
          }
        }
      } else {
        // Defer Cronometer page bounce until the user visits the Cronometer Page tab
        this.dirtyCronometerPageDates.add(iso);
      }

      if (this.deps.syncQueue.hasPendingWork(iso)) continue;

      const fetchedEntries = await this.deps.directClient.fetchDayInfoEntries(date);
      if (this.deps.syncQueue.hasPendingWork(iso)) continue;
      if (fetchedEntries !== null) {
        writeDayEntryCaches(this.deps.daySync, iso, {
          servings: fetchedEntries.servings,
          exercises: fetchedEntries.exercises,
          biometrics: fetchedEntries.biometrics,
          notes: fetchedEntries.notes,
        });
        if (typeof fetchedEntries.isComplete === 'boolean') {
          this.recordDayCompleteStatus(iso, fetchedEntries.isComplete, true);
        }
        const weightSample = fetchedEntries.exercises.find(
          (ex) => Number.isFinite(ex.weight) && ex.weight > 0
        );
        if (weightSample) {
          this.lastKnownWeightLbs = weightSample.weight;
        }
      }

      const activeDay = parseDayMainTabId(this.activeMainTab);
      const activeSheet = parseNutrientSheetMainTabId(this.activeMainTab);
      const isVisibleIso =
        (activeDay && toIsoDateKey(activeDay) === iso) ||
        (activeSheet && activeSheet.isoDate === iso);

      if (isVisibleIso || this.daySnapshots.has(iso)) {
        await this.loadDayNutrients(date, { forceFetchDayInfo: false, silent: true });
        if (fetchedEntries !== null && !this.deps.syncQueue.hasPendingWork(iso)) {
          const profiles = new Map(this.dayNutrientProfiles.get(iso) ?? []);
          const missingMeasures = findFoodIdsNeedingProfileOrMeasures(
            fetchedEntries.servings,
            profiles
          );
          if (missingMeasures.length > 0) {
            const newlyHydrated: CachedFoodNutrientProfile[] = [];
            for (const foodId of missingMeasures) {
              if (this.deps.syncQueue.hasPendingWork(iso)) break;
              try {
                const bundle = await this.deps.directClient.fetchFoodDetailBundle(foodId);
                if (bundle?.nutrientProfile) {
                  profiles.set(bundle.nutrientProfile.foodId, bundle.nutrientProfile);
                  newlyHydrated.push(bundle.nutrientProfile);
                }
              } catch {
                // Non-fatal: keep existing profile or fallback display
              }
            }
            if (newlyHydrated.length > 0) {
              try {
                await this.deps.foodNutrientCache.putMany(newlyHydrated);
              } catch (cacheErr) {
                console.warn('[CronometerSidebar] Failed to persist reconciled profiles:', cacheErr);
              }
              this.dayNutrientProfiles.set(iso, profiles);
            }
          }
          if (!this.deps.syncQueue.hasPendingWork(iso)) {
            const existing = this.daySnapshots.get(iso);
            const biometricCatalog =
              fetchedEntries.biometrics.length > 0
                ? await this.ensureBiometricCatalogLoaded()
                : this.biometricCatalogCache;
            if (!this.deps.syncQueue.hasPendingWork(iso)) {
              const reconciledSnapshot = buildDaySnapshotFromRpc({
                date,
                dayInfo: fetchedEntries,
                profilesById: profiles,
                knownDiaryGroups: this.knownDiaryGroups,
                groupBaseOffset: this.knownDiaryGroupOffset,
                biometricCatalog,
                calorieTargetKcal: existing?.calorieTargetKcal ?? this.detectedCalorieTargetKcal,
                defaultCalorieUnit: existing?.calorieType || 'kcal',
              });
              this.daySnapshots.set(iso, reconciledSnapshot);
              this.renderDayView();
            }
          }
        }
      }
    }
  }

  private openAddFoodModal(date: CalendarDate, explicitGroupName?: string): void {
    this.dayEntryCrudCoordinator.openAddFoodModal(date, explicitGroupName);
  }

  private openAddNoteModal(date: CalendarDate, explicitGroupName?: string): void {
    this.dayEntryCrudCoordinator.openAddNoteModal(date, explicitGroupName);
  }

  private openEditNoteForRow(isoDate: string, rowIndex: number): Promise<void> {
    return this.dayEntryCrudCoordinator.openEditNoteForRow(isoDate, rowIndex);
  }

  private openAddExerciseModal(date: CalendarDate, explicitGroupName?: string): void {
    this.dayEntryCrudCoordinator.openAddExerciseModal(date, explicitGroupName);
  }

  private openEditExerciseForRow(isoDate: string, rowIndex: number): Promise<void> {
    return this.dayEntryCrudCoordinator.openEditExerciseForRow(isoDate, rowIndex);
  }

  private openAddBiometricModal(date: CalendarDate, explicitGroupName?: string): void {
    this.dayEntryCrudCoordinator.openAddBiometricModal(date, explicitGroupName);
  }

  private openEditBiometricForRow(isoDate: string, rowIndex: number): Promise<void> {
    return this.dayEntryCrudCoordinator.openEditBiometricForRow(isoDate, rowIndex);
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
        if (typeof fetched.isComplete === 'boolean') {
          this.recordDayCompleteStatus(isoDate, fetched.isComplete, true);
        }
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

  private openEditFoodForRow(isoDate: string, rowIndex: number): Promise<void> {
    return this.dayEntryCrudCoordinator.openEditFoodForRow(isoDate, rowIndex);
  }

  private requestDeleteFoodRows(isoDate: string, rowIndices: number[]): Promise<void> {
    return this.dayTransferCoordinator.requestDeleteFoodRows(isoDate, rowIndices);
  }

  private copyFoodRowsToClipboard(
    isoDate: string,
    rowIndices: number[],
    sourceGroupName?: string
  ): Promise<void> {
    return this.dayTransferCoordinator.copyFoodRowsToClipboard(
      isoDate,
      rowIndices,
      sourceGroupName
    );
  }

  private cutFoodRowsToClipboard(
    isoDate: string,
    rowIndices: number[],
    sourceGroupName?: string
  ): Promise<void> {
    return this.dayTransferCoordinator.cutFoodRowsToClipboard(
      isoDate,
      rowIndices,
      sourceGroupName
    );
  }

  private pasteFoodClipboard(isoDate: string, targetGroupName?: string): Promise<void> {
    return this.dayTransferCoordinator.pasteFoodClipboard(isoDate, targetGroupName);
  }

  private openMoveFoodRowsModal(isoDate: string, rowIndices: number[]): Promise<void> {
    return this.dayTransferCoordinator.openMoveFoodRowsModal(isoDate, rowIndices);
  }

  private openCopyFoodsToDateModal(
    isoDate: string,
    scope: 'selection' | 'group' | 'day',
    rowIndices?: number[],
    groupName?: string
  ): Promise<void> {
    return this.dayTransferCoordinator.openCopyFoodsToDateModal(
      isoDate,
      scope,
      rowIndices,
      groupName
    );
  }

  private reorderOrMoveFoodRows(
    isoDate: string,
    draggedRowIndices: number[],
    targetGroupName: string,
    targetRowIndex: number | null,
    position: DropInsertPosition
  ): Promise<void> {
    return this.dayTransferCoordinator.reorderOrMoveFoodRows(
      isoDate,
      draggedRowIndices,
      targetGroupName,
      targetRowIndex,
      position
    );
  }

  private async openFoodInspectorForRow(isoDate: string, rowIndex: number): Promise<void> {
    return this.nutrientsCoordinator.openFoodInspectorForRow(isoDate, rowIndex);
  }

  private openNutrientSpreadsheetTab(
    date: CalendarDate,
    scope: NutrientGroupId | 'all',
    focusNutrientKey?: string,
    mode: NutrientBreakdownMode = 'grouped',
    selectionContext?: DayViewNutrientSelectionContext
  ): void {
    this.nutrientsCoordinator.openNutrientSpreadsheetTab(
      date,
      scope,
      focusNutrientKey,
      mode,
      selectionContext
    );
  }

  private async loadDayNutrients(
    date: CalendarDate,
    options: { forceFetchDayInfo?: boolean; silent?: boolean } = {}
  ): Promise<void> {
    return this.nutrientsCoordinator.loadDayNutrients(date, options);
  }

  private selectMainTab(tabId: MainTabId): void {
    if (!this.openMainTabs.includes(tabId)) return;
    this.activeMainTab = tabId;
    const dayDate = parseDayMainTabId(tabId);
    const sheetInfo = parseNutrientSheetMainTabId(tabId);
    const trendsInfo = parseTrendsMainTabId(tabId);
    if (dayDate) {
      this.deps.calendarPanel.setSelectedDate(dayDate);
    }
    this.updatePinnedUI();
    if (tabId === 'cronometer') {
      this.flushDirtyCronometerPageIfNeeded();
    } else if (dayDate) {
      const needsFreshDayInfo = !this.daySnapshots.has(toIsoDateKey(dayDate));
      void this.syncAndLoadDayTab(dayDate, { forceFetchDayInfo: needsFreshDayInfo });
    } else if (sheetInfo && !this.dayNutrientProfiles.has(sheetInfo.isoDate)) {
      void this.loadDayNutrients(sheetInfo.date);
    } else if (trendsInfo) {
      this.trendsCoordinator.ensureTabLoaded(tabId as TrendsMainTabId);
    }
  }

  private reorderMainTabs(nextTabs: MainTabId[]): void {
    if (nextTabs.length !== this.openMainTabs.length) return;
    const currentSet = new Set(this.openMainTabs);
    const seen = new Set<MainTabId>();
    for (const id of nextTabs) {
      if (!currentSet.has(id) || seen.has(id)) return;
      seen.add(id);
    }
    const unchanged = nextTabs.every((id, idx) => id === this.openMainTabs[idx]);
    if (unchanged) return;
    this.openMainTabs = [...nextTabs];
    this.deps.workbenchShell.render(this.getLayoutState());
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
      } else if (parseTrendsMainTabId(tabId)) {
        this.trendsCoordinator.clearTabState(tabId);
      }
    }
    const next = closeMainTabState(this.openMainTabs, this.activeMainTab, tabId);
    this.openMainTabs = next.openMainTabs;
    this.activeMainTab = next.activeMainTab;
    const nextDayDate = parseDayMainTabId(this.activeMainTab);
    const nextSheet = parseNutrientSheetMainTabId(this.activeMainTab);
    const nextTrends = parseTrendsMainTabId(this.activeMainTab);
    if (nextDayDate) {
      this.deps.calendarPanel.setSelectedDate(nextDayDate);
    }
    this.updatePinnedUI();
    if (this.activeMainTab === 'cronometer') {
      this.flushDirtyCronometerPageIfNeeded();
    } else if (nextDayDate) {
      void this.syncAndLoadDayTab(nextDayDate);
    } else if (nextSheet && !this.dayNutrientProfiles.has(nextSheet.isoDate)) {
      void this.loadDayNutrients(nextSheet.date);
    } else if (nextTrends && this.activeMainTab) {
      this.trendsCoordinator.ensureTabLoaded(this.activeMainTab as TrendsMainTabId);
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
    this.trendsCoordinator.clearAllTabStates();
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
    const eff = this.getEffectiveWorkbenchWidths();
    const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, eff.leftWidth);
    const rightOffset = getWorkbenchRightOffset(this.workbenchRightOpen, eff.rightWidth);

    const snapshot = iso ? (this.daySnapshots.get(iso) ?? null) : null;
    const effectiveTarget = this.resolveEffectiveCalorieTarget(snapshot);

    this.deps.dayView.render({
      visible,
      leftOffset,
      rightOffset,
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
      clipboardCount: this.dayTransferCoordinator.getClipboardCount(),
      clipboardMode: this.dayTransferCoordinator.getClipboardMode(),
      clipboardSummary: this.dayTransferCoordinator.getClipboardSummary(),
      clipboardPreservesGroups: iso
        ? this.dayTransferCoordinator.shouldPreserveOriginalGroupsOnPaste(iso)
        : false,
      cutRowIndices: iso ? this.dayTransferCoordinator.getCutRowIndicesForIso(iso) : undefined,
      isComplete: iso ? this.isDayComplete(iso) : false,
      resolveLucideSvg: (name) => this.deps.iconCatalog.getLucideInnerSvg(name),
    });
  }

  private isDayComplete(isoDate: string): boolean {
    const captured = this.deps.daySync.getCapturedComplete?.(isoDate);
    if (typeof captured === 'boolean') return captured;
    return this.completedIsoDates.has(isoDate);
  }

  private recordDayCompleteStatus(
    isoDate: string,
    isComplete: boolean,
    persistCache = true
  ): void {
    const wasComplete = this.completedIsoDates.has(isoDate);
    if (isComplete) {
      this.completedIsoDates.add(isoDate);
    } else {
      this.completedIsoDates.delete(isoDate);
    }
    this.deps.daySync.setCapturedComplete?.(isoDate, isComplete, false);
    const snap = this.daySnapshots.get(isoDate);
    if (snap && snap.isComplete !== isComplete) {
      this.daySnapshots.set(isoDate, { ...snap, isComplete });
    }
    if (persistCache) {
      void this.deps.dayEntriesCache.updateDayComplete?.(isoDate, isComplete);
    }
    if (wasComplete !== isComplete) {
      this.renderCalendarPanel();
      const activeDay = parseDayMainTabId(this.activeMainTab);
      if (activeDay && toIsoDateKey(activeDay) === isoDate) {
        this.renderDayView();
        this.deps.workbenchShell.render(this.getLayoutState());
      }
    }
  }

  private toggleDayComplete(isoDate: string): void {
    const date = parseIsoDateKey(isoDate);
    if (!date) return;
    const prevComplete = this.isDayComplete(isoDate);
    const nextComplete = !prevComplete;

    this.recordDayCompleteStatus(isoDate, nextComplete, true);
    this.renderDayView();
    this.deps.workbenchShell.render(this.getLayoutState());

    this.deps.syncQueue.enqueue({
      isoDate,
      label: nextComplete ? 'Marking day complete…' : 'Marking day incomplete…',
      run: async () => {
        try {
          await this.deps.directClient.setDayComplete(date, nextComplete);
        } catch (err) {
          this.recordDayCompleteStatus(isoDate, prevComplete, true);
          this.renderDayView();
          this.deps.workbenchShell.render(this.getLayoutState());
          throw err;
        }
      },
    });

    this.showToast(
      nextComplete
        ? `Marked ${formatShortDisplayDate(date)} complete (editing locked).`
        : `Marked ${formatShortDisplayDate(date)} incomplete (editing unlocked).`,
      'success',
      2600
    );
  }

  private renderNutrientSpreadsheetView(): void {
    const activeSheet =
      this.viewMode === 'workbench' ? parseNutrientSheetMainTabId(this.activeMainTab) : null;
    const visible = Boolean(activeSheet);
    const iso = activeSheet?.isoDate ?? null;
    const eff = this.getEffectiveWorkbenchWidths();
    const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, eff.leftWidth);
    const rightOffset = getWorkbenchRightOffset(this.workbenchRightOpen, eff.rightWidth);
    const nutrientsState = iso ? this.dayNutrientsMap.get(iso) : undefined;
    const tabId = visible ? (this.activeMainTab as `sheet:${string}`) : null;
    const scopedSelection = tabId ? this.sheetScopedSelections.get(tabId) : undefined;

    this.deps.nutrientSpreadsheetView.render({
      visible,
      tabId,
      leftOffset,
      rightOffset,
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
    const eff = this.getEffectiveWorkbenchWidths();
    const leftOffset = getWorkbenchLeftOffset(this.workbenchSideOpen, eff.leftWidth);
    const rightOffset = getWorkbenchRightOffset(this.workbenchRightOpen, eff.rightWidth);

    this.deps.preferencesView.render({
      visible,
      leftOffset,
      rightOffset,
      theme: this.theme,
      activeSubTab: this.activePreferencesSubTab,
      savedPreferences: this.getCurrentUserPreferences(),
      h2Status: this.h2Status,
      cloudSyncBusy: this.cloudPrefsCoordinator.isCloudSyncBusy(),
      lastCloudSyncNote: this.cloudPrefsCoordinator.getLastCloudSyncNote(),
      lastCloudTargetLabel: this.cloudPrefsCoordinator.getLastCloudTargetLabel(),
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

  /** Normalizes and applies the shared preference fields to controller state and returns their storage payload. */
  private applyCorePreferences(
    nextPrefs: UserPreferences,
    safePath: string
  ): Record<string, unknown> {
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

    return {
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
  }

  private async refreshH2BridgeStatus(forceReconnect = false): Promise<void> {
    return this.cloudPrefsCoordinator.refreshH2BridgeStatus(forceReconnect);
  }

  private async saveUserPreferences(nextPrefs: UserPreferences): Promise<string> {
    return this.cloudPrefsCoordinator.saveUserPreferences(nextPrefs);
  }

  private async chooseGoogleSheetsExportFolder(
    draftPrefs: UserPreferences
  ): Promise<{ folderPath: string; folderId: string } | null> {
    return this.cloudPrefsCoordinator.chooseGoogleSheetsExportFolder(draftPrefs);
  }

  private async createGoogleSheetFromWorkbook(
    req: CreateGoogleSheetRequest
  ): Promise<CreateGoogleSheetResult> {
    return this.cloudPrefsCoordinator.createGoogleSheetFromWorkbook(req);
  }

  private async exportPreferencesJson(draftPrefs: UserPreferences): Promise<string | null> {
    return this.cloudPrefsCoordinator.exportPreferencesJson(draftPrefs);
  }

  private async importPreferencesFromCloud(draftPrefs: UserPreferences): Promise<string | null> {
    return this.cloudPrefsCoordinator.importPreferencesFromCloud(draftPrefs);
  }

  private async importUnifiedPreferencesJson(
    rawText: string,
    options: { preserveCloudTarget?: { provider: CloudDriveProvider; path: string } } = {}
  ): Promise<string> {
    return this.cloudPrefsCoordinator.importUnifiedPreferencesJson(rawText, options);
  }

  private async applyConfigSectionJson(section: ConfigSectionKey, rawJson: string): Promise<void> {
    return this.cloudPrefsCoordinator.applyConfigSectionJson(section, rawJson);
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

  private setWorkbenchRightOpen(open: boolean): void {
    this.workbenchRightOpen = open;
    void this.deps.storage.set({ sc_workbench_right_open: open });
    this.updatePinnedUI();
  }

  private focusPrimaryTabInput(tabId: PrimaryTabId): void {
    if (tabId === 'log') {
      this.schedule(
        () => this.querySidebar<HTMLInputElement>('#cronometer-sc-input')?.focus(),
        10
      );
    } else if (tabId === 'manage') {
      this.schedule(
        () => this.querySidebar<HTMLInputElement>('#cronometer-sc-form-code')?.focus(),
        10
      );
    }
  }

  private handleMenuSelectTab(tabId: PrimaryTabId): void {
    this.ensureSidebarBuilt();

    if (this.viewMode === 'workbench') {
      if (this.workbenchRightOpen && this.rightActivePrimaryTab === tabId) {
        this.focusPrimaryTabInput(tabId);
        return;
      }
      if (this.rightActivePrimaryTab === tabId) {
        this.rightActivePrimaryTab =
          this.activePrimaryTab !== tabId ? this.activePrimaryTab : pickDistinctPrimaryTab(tabId);
      }
      this.workbenchSideOpen = true;
      this.activePrimaryTab = tabId;
      void this.deps.storage.set({
        sc_workbench_side_open: true,
        sc_active_tab: this.activePrimaryTab,
        sc_workbench_right_tab: this.rightActivePrimaryTab,
      });
      this.syncDockedPanes();
      this.focusPrimaryTabInput(tabId);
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
    const next = resolveDualPanelTabAction(
      {
        leftOpen: this.workbenchSideOpen,
        leftTab: this.activePrimaryTab,
        rightOpen: this.workbenchRightOpen,
        rightTab: this.rightActivePrimaryTab,
      },
      'left',
      tabId
    );
    const openedLeft = next.leftOpen && (!this.workbenchSideOpen || next.leftTab !== this.activePrimaryTab);
    this.workbenchSideOpen = next.leftOpen;
    this.activePrimaryTab = next.leftTab;
    this.workbenchRightOpen = next.rightOpen;
    this.rightActivePrimaryTab = next.rightTab;
    void this.deps.storage.set({
      sc_workbench_side_open: this.workbenchSideOpen,
      sc_active_tab: this.activePrimaryTab,
      sc_workbench_right_open: this.workbenchRightOpen,
      sc_workbench_right_tab: this.rightActivePrimaryTab,
    });
    this.syncDockedPanes();
    if (openedLeft) {
      this.focusPrimaryTabInput(this.activePrimaryTab);
    }
    this.updatePinnedUI();
  }

  private handleRightActivityBarClick(tabId: PrimaryTabId): void {
    this.ensureSidebarBuilt();
    const next = resolveDualPanelTabAction(
      {
        leftOpen: this.workbenchSideOpen,
        leftTab: this.activePrimaryTab,
        rightOpen: this.workbenchRightOpen,
        rightTab: this.rightActivePrimaryTab,
      },
      'right',
      tabId
    );
    const openedRight =
      next.rightOpen && (!this.workbenchRightOpen || next.rightTab !== this.rightActivePrimaryTab);
    this.workbenchSideOpen = next.leftOpen;
    this.activePrimaryTab = next.leftTab;
    this.workbenchRightOpen = next.rightOpen;
    this.rightActivePrimaryTab = next.rightTab;
    void this.deps.storage.set({
      sc_workbench_side_open: this.workbenchSideOpen,
      sc_active_tab: this.activePrimaryTab,
      sc_workbench_right_open: this.workbenchRightOpen,
      sc_workbench_right_tab: this.rightActivePrimaryTab,
    });
    this.syncDockedPanes();
    if (openedRight) {
      this.focusPrimaryTabInput(this.rightActivePrimaryTab);
    }
    this.updatePinnedUI();
  }

  private getLayoutState(): WorkbenchLayoutState {
    const activeDay = parseDayMainTabId(this.activeMainTab);
    const activeDayIso = activeDay ? toIsoDateKey(activeDay) : null;
    const activeSnapshot = activeDayIso ? this.daySnapshots.get(activeDayIso) : null;
    const eff = this.getEffectiveWorkbenchWidths();
    return {
      viewMode: this.viewMode,
      theme: this.theme,
      classicOpen: this.isOpen,
      classicPinned: this.isPinned,
      classicPosition: this.position,
      classicWidth: this.width,
      workbenchSideOpen: this.workbenchSideOpen,
      workbenchSideWidth: eff.leftWidth,
      activeTab: this.activePrimaryTab,
      workbenchRightOpen: this.workbenchRightOpen,
      workbenchRightWidth: eff.rightWidth,
      rightActiveTab: this.rightActivePrimaryTab,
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
      dayClipboardCount: this.dayTransferCoordinator.getClipboardCount(),
      dayClipboardMode: this.dayTransferCoordinator.getClipboardMode(),
      dayClipboardSummary: this.dayTransferCoordinator.getClipboardSummary(),
      dayClipboardPreservesGroups: activeDayIso
        ? this.dayTransferCoordinator.shouldPreserveOriginalGroupsOnPaste(activeDayIso)
        : false,
      dayHasFoods: Boolean(activeSnapshot && activeSnapshot.foodCount > 0),
      dayHasCopyableItems: Boolean(
        activeSnapshot &&
          (activeSnapshot.foodCount > 0 ||
            activeSnapshot.exerciseCount > 0 ||
            (activeSnapshot.biometricCount ?? 0) > 0 ||
            activeSnapshot.noteCount > 0)
      ),
      dayIsComplete: activeDayIso ? this.isDayComplete(activeDayIso) : false,
      syncStatus: this.syncStatus,
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : undefined,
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
      this.toggleBtn.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
    }

    this.updatePinnedUI();

    if (this.isOpen) {
      this.renderAllViews();
      this.schedule(() => {
        this.querySidebar<HTMLInputElement>('#cronometer-sc-input')?.focus();
      }, 150);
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
    this.trendsCoordinator.renderActiveTrendsView();
    this.renderCalendarPanel();

    if (!this.sidebarEl) return;

    this.syncDockedPanes();

    this.sidebarEl.dataset.theme = this.theme;
    const borderColor = this.theme === 'light' ? '#cbd5e1' : '#334155';

    const resizer = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-resizer');
    const classicHeader = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-classic-header');
    const primaryNavWrap = this.sidebarEl.querySelector<HTMLElement>(
      '#cronometer-sc-primary-nav-wrap'
    );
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
      if (primaryNavWrap) primaryNavWrap.style.display = 'none';
      if (primaryNavRow) primaryNavRow.style.display = 'none';
      if (classicFooter) classicFooter.style.display = 'none';
      if (wbPanelHeader) wbPanelHeader.style.display = 'flex';
      if (wbPanelTitle) wbPanelTitle.textContent = PRIMARY_TAB_LABELS[this.activePrimaryTab];

      this.sidebarEl.style.display = this.workbenchSideOpen ? 'flex' : 'none';
      this.sidebarEl.style.top = `${MENU_BAR_HEIGHT}px`;
      this.sidebarEl.style.height = `calc(100vh - ${MENU_BAR_HEIGHT + STATUS_BAR_HEIGHT}px)`;
      this.sidebarEl.style.left = `${ACTIVITY_BAR_WIDTH}px`;
      this.sidebarEl.style.right = 'auto';
      this.sidebarEl.style.width = `${layoutState.workbenchSideWidth}px`;
      this.sidebarEl.style.transform = 'translateX(0)';
      this.sidebarEl.style.boxShadow = 'none';
      this.sidebarEl.style.borderLeft = 'none';
      this.sidebarEl.style.borderRight = `1px solid ${borderColor}`;
      if (resizer) {
        resizer.style.left = 'auto';
        resizer.style.right = '-4px';
      }

      if (this.rightSidebarEl) {
        this.rightSidebarEl.dataset.theme = this.theme;
        this.rightSidebarEl.style.display = this.workbenchRightOpen ? 'flex' : 'none';
        this.rightSidebarEl.style.top = `${MENU_BAR_HEIGHT}px`;
        this.rightSidebarEl.style.height = `calc(100vh - ${MENU_BAR_HEIGHT + STATUS_BAR_HEIGHT}px)`;
        this.rightSidebarEl.style.right = `${ACTIVITY_BAR_WIDTH}px`;
        this.rightSidebarEl.style.left = 'auto';
        this.rightSidebarEl.style.width = `${layoutState.workbenchRightWidth ?? DEFAULT_WORKBENCH_SIDE_WIDTH}px`;
        this.rightSidebarEl.style.borderLeft = `1px solid ${borderColor}`;
        this.rightSidebarEl.style.borderRight = 'none';
        const rightTitle = this.rightSidebarEl.querySelector<HTMLElement>(
          '#cronometer-sc-right-workbench-panel-title'
        );
        if (rightTitle) {
          rightTitle.textContent = PRIMARY_TAB_LABELS[this.rightActivePrimaryTab];
        }
      }
      return;
    }

    if (this.rightSidebarEl) {
      this.rightSidebarEl.style.display = 'none';
    }

    if (classicHeader) classicHeader.style.display = 'flex';
    if (primaryNavWrap) primaryNavWrap.style.display = 'flex';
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
      completedIsoDates: this.completedIsoDates,
    });
  }

  private getPrimaryPaneElement(tabId: PrimaryTabId): HTMLElement | null {
    const selector =
      tabId === 'spreadsheet' ? '#cronometer-sc-pane-spreadsheet' : `#cronometer-sc-tab-${tabId}`;
    return this.querySidebar<HTMLElement>(selector);
  }

  /**
   * Keeps each of the 4 live tool panes docked in the correct host (`left` vs `right` in
   * Workbench mode, or all inside the left/classic host in Classic mode) and syncs
   * active visibility and navigation button highlights.
   */
  private syncDockedPanes(): void {
    if (!this.sidebarEl) return;
    const leftHost = this.sidebarEl.querySelector<HTMLElement>('#cronometer-sc-left-pane-host');
    const rightHost =
      this.rightSidebarEl?.querySelector<HTMLElement>('#cronometer-sc-right-pane-host') ?? null;
    if (!leftHost) return;

    if (this.rightActivePrimaryTab === this.activePrimaryTab) {
      this.rightActivePrimaryTab = pickDistinctPrimaryTab(this.activePrimaryTab);
    }

    const isWorkbench = this.viewMode === 'workbench';
    const allTabs: PrimaryTabId[] = ['log', 'manage', 'spreadsheet', 'calendar'];

    for (const tab of allTabs) {
      const pane = this.getPrimaryPaneElement(tab);
      if (!pane) continue;

      if (isWorkbench && rightHost && tab === this.rightActivePrimaryTab) {
        if (pane.parentElement !== rightHost) {
          rightHost.appendChild(pane);
        }
        pane.style.display = this.workbenchRightOpen ? 'flex' : 'none';
      } else {
        if (pane.parentElement !== leftHost) {
          leftHost.appendChild(pane);
        }
        const visibleOnLeft = isWorkbench
          ? this.workbenchSideOpen && tab === this.activePrimaryTab
          : tab === this.activePrimaryTab;
        pane.style.display = visibleOnLeft ? 'flex' : 'none';
      }
    }

    // Sync active sub-pane inside the Spreadsheet output wrapper
    const secTabs: SecondaryTabId[] = ['mappings', 'drinks', 'endings', 'water', 'summary'];
    for (const sec of secTabs) {
      const secPane = this.querySidebar<HTMLElement>(`#cronometer-sc-tab-${sec}`);
      if (secPane) {
        secPane.style.display = sec === this.activeSecondaryTab ? 'flex' : 'none';
      }
      const btn = this.querySidebar<HTMLElement>(`#cronometer-sc-tabbtn-${sec}`);
      if (!btn) continue;
      if (sec === this.activeSecondaryTab) {
        btn.style.color = '#22d3ee';
        btn.style.borderBottom = '2px solid #22d3ee';
      } else {
        btn.style.color = '#64748b';
        btn.style.borderBottom = '2px solid transparent';
      }
    }

    // Sync Classic view primary tab highlight
    for (const t of allTabs) {
      const btn = this.sidebarEl.querySelector<HTMLElement>(`#cronometer-sc-tabbtn-${t}`);
      if (!btn) continue;
      if (t === this.activePrimaryTab) {
        btn.style.color = '#4caf50';
        btn.style.borderBottom = '2px solid #4caf50';
        btn.style.fontWeight = '600';
      } else {
        btn.style.color = '#94a3b8';
        btn.style.borderBottom = '2px solid transparent';
        btn.style.fontWeight = '500';
      }
    }
  }

  private switchPrimaryTab(tabId: PrimaryTabId, persist = true): void {
    this.activePrimaryTab = tabId;
    if (this.rightActivePrimaryTab === tabId) {
      this.rightActivePrimaryTab = pickDistinctPrimaryTab(tabId);
    }
    if (persist) {
      void this.deps.storage.set({
        sc_active_tab: tabId,
        sc_workbench_right_tab: this.rightActivePrimaryTab,
      });
    }

    this.syncDockedPanes();

    if (tabId === 'log' || tabId === 'manage') {
      this.focusPrimaryTabInput(tabId);
    }

    this.updatePinnedUI();
  }

  private switchSecondaryTab(tabId: SecondaryTabId): void {
    this.activeSecondaryTab = tabId;
    if (this.viewMode !== 'workbench') {
      this.activePrimaryTab = 'spreadsheet';
    }
    this.syncDockedPanes();

    if (tabId === 'mappings') {
      this.schedule(
        () => this.querySidebar<HTMLInputElement>('#cronometer-sc-mapping-source')?.focus(),
        10
      );
    } else if (tabId === 'drinks') {
      this.schedule(
        () => this.querySidebar<HTMLInputElement>('#cronometer-sc-drink-name')?.focus(),
        10
      );
    } else if (tabId === 'endings') {
      this.schedule(
        () => this.querySidebar<HTMLInputElement>('#cronometer-sc-ending-name')?.focus(),
        10
      );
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
    this.formsExportCoordinator.renderGlossary();
  }

  private renderManageList(): void {
    this.formsExportCoordinator.renderManageList();
  }

  private renderMappings(): void {
    this.formsExportCoordinator.renderMappings();
  }

  private renderDrinks(): void {
    this.formsExportCoordinator.renderDrinks();
  }

  private renderEndings(): void {
    this.formsExportCoordinator.renderEndings();
  }

  private async maybeSoftRefreshAfterDirect(): Promise<void> {
    if (!this.directAutoRefresh) return;
    await this.deps.directClient.triggerDateBounceRefresh();
  }

  private async executeCommandInput(): Promise<void> {
    const input = this.querySidebar<HTMLInputElement>('#cronometer-sc-input');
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
      const usedDirect = await this.runAutomation(cmd.data, cmd.quantity);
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
    const usedDirect = await this.runAutomation(sc, qty);
    if (usedDirect) {
      await this.maybeSoftRefreshAfterDirect();
    }
  }

  private async runAutomation(
    foodData: { foodName: string; unit: string },
    quantity: number
  ): Promise<boolean> {
    const banner = this.querySidebar<HTMLElement>('#cronometer-sc-active-automation');
    const titleEl = this.querySidebar<HTMLElement>('#cronometer-sc-active-title');
    const stepEl = this.querySidebar<HTMLElement>('#cronometer-sc-step');

    if (this.directMode) {
      if (titleEl) titleEl.textContent = '⚡ Direct API Active';
      if (banner) banner.style.display = 'block';
      try {
        const activeDayDate = parseDayMainTabId(this.activeMainTab);
        if (activeDayDate) {
          const iso = toIsoDateKey(activeDayDate);
          if (this.isDayComplete(iso)) {
            if (banner) banner.style.display = 'none';
            this.showToast(
              'This day is marked complete. Mark it incomplete to make edits.',
              'info',
              3000
            );
            return false;
          }
          const currentSnapshot = this.daySnapshots.get(iso) ?? this.buildEmptyDaySnapshot(iso);
          const {
            servings: currentServings,
            exercises: currentExercises,
            biometrics: currentBiometrics,
            notes: currentNotes,
          } = readDayEntryCaches(this.deps.daySync, iso);
          const mealGroups = buildDayMealGroupOptionsWithDom(
            activeDayDate,
            currentSnapshot,
            currentServings,
            this.knownDiaryGroups,
            (groups, persist) => this.captureKnownDiaryGroups(groups, persist),
            this.knownDiaryGroupOffset
          );

          const preferredGroupName = this.deps.dayView.getPreferredAddFoodGroupName?.() ?? null;
          const preferredOpt = preferredGroupName
            ? resolveMealGroupOptionByName(mealGroups, preferredGroupName)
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
                  replaceTempEntryIdInCache(this.deps.daySync, 'serving', iso, tempServingId, realId);
                }
              }
            },
          });

          this.showToast(
            `Logged (Direct): ${quantity} ${unitLabel} ${displayName} → ${targetGroupOpt.label}`,
            'success'
          );
          if (banner) banner.style.display = 'none';
          this.querySidebar<HTMLInputElement>('#cronometer-sc-input')?.focus();
          return false;
        }

        const result = await this.deps.directClient.logFoodItem(foodData, quantity, {
          onStep: (text) => {
            if (stepEl) stepEl.textContent = text;
          },
        });
        this.showToast(`Logged (Direct): ${result.quantity} ${foodData.unit} ${result.foodName}`, 'success');
        if (banner) banner.style.display = 'none';
        this.querySidebar<HTMLInputElement>('#cronometer-sc-input')?.focus();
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
        this.querySidebar<HTMLInputElement>('#cronometer-sc-input')?.focus();
      },
    });
    return false;
  }

  // --- Manage Shortcodes Form & Lookahead ---

  // --- Delegated Forms, Folder, Diary & Water Export Workflows ---

  private resetShortcodeForm(): void {
    this.formsExportCoordinator.resetShortcodeForm();
  }

  private updateShortcodeLookahead(): void {
    this.formsExportCoordinator.updateShortcodeLookahead();
  }

  private async submitShortcodeForm(): Promise<void> {
    return this.formsExportCoordinator.submitShortcodeForm();
  }

  private resetMappingForm(): void {
    this.formsExportCoordinator.resetMappingForm();
  }

  private updateMappingLookahead(): void {
    this.formsExportCoordinator.updateMappingLookahead();
  }

  private async submitMappingForm(): Promise<void> {
    return this.formsExportCoordinator.submitMappingForm();
  }

  private resetDrinkForm(): void {
    this.formsExportCoordinator.resetDrinkForm();
  }

  private updateDrinkLookahead(): void {
    this.formsExportCoordinator.updateDrinkLookahead();
  }

  private async submitDrinkForm(): Promise<void> {
    return this.formsExportCoordinator.submitDrinkForm();
  }

  private resetEndingForm(): void {
    this.formsExportCoordinator.resetEndingForm();
  }

  private updateEndingLookahead(): void {
    this.formsExportCoordinator.updateEndingLookahead();
  }

  private async submitEndingForm(): Promise<void> {
    return this.formsExportCoordinator.submitEndingForm();
  }

  private async pickSummaryFolder(): Promise<void> {
    await this.formsExportCoordinator.pickSummaryFolder();
  }

  private toggleFolderLabelEditor(show: boolean): void {
    this.formsExportCoordinator.toggleFolderLabelEditor(show);
  }

  private async saveCustomFolderLabel(): Promise<void> {
    return this.formsExportCoordinator.saveCustomFolderLabel();
  }

  private updateSummaryFolderUI(): void {
    this.formsExportCoordinator.updateSummaryFolderUI();
  }

  private setDetailFormat(format: DetailExportFormat): void {
    this.formsExportCoordinator.setDetailFormat(format);
  }

  private updateDetailFormatUI(): void {
    this.formsExportCoordinator.updateDetailFormatUI();
  }

  private async runDiarySummary(writeToFile: boolean): Promise<void> {
    return this.formsExportCoordinator.runDiarySummary(writeToFile);
  }

  private async runWaterSummary(): Promise<void> {
    return this.formsExportCoordinator.runWaterSummary();
  }

  private updateWaterDifferenceUI(): void {
    this.formsExportCoordinator.updateWaterDifferenceUI();
  }

  private async logWaterAdjustment(): Promise<void> {
    return this.formsExportCoordinator.logWaterAdjustment();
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

  private ensureToastStackContainer(): HTMLDivElement {
    if (this.toastStackEl && this.toastStackEl.isConnected) {
      return this.toastStackEl;
    }
    const stack = document.createElement('div');
    stack.id = 'cronometer-sc-toast-stack';
    Object.assign(stack.style, {
      position: 'fixed',
      bottom: '80px',
      right: '20px',
      display: 'flex',
      flexDirection: 'column-reverse',
      alignItems: 'flex-end',
      gap: '8px',
      zIndex: '1000012',
      pointerEvents: 'none',
      maxWidth: '420px',
    });
    document.body.appendChild(stack);
    this.toastStackEl = stack;
    return stack;
  }

  private showToast(
    message: string,
    tone: ToastTone = 'info',
    duration = 4000,
    bottomOffset = '80px'
  ): void {
    if (!shouldDisplayToast(tone, this.onlyShowErrorMessages)) return;

    const stack = this.ensureToastStackContainer();
    if (stack.childElementCount === 0) {
      stack.style.bottom = bottomOffset;
    }

    const toast = document.createElement('div');
    const isUrgent = tone === 'warning' || tone === 'error';
    toast.setAttribute('role', isUrgent ? 'alert' : 'status');
    toast.setAttribute('aria-live', isUrgent ? 'assertive' : 'polite');

    let bg = '#0284c7';
    if (tone === 'success') bg = '#16a34a';
    if (isUrgent) bg = '#dc2626';

    Object.assign(toast.style, {
      padding: '12px 18px',
      backgroundColor: bg,
      color: '#ffffff',
      borderRadius: '6px',
      boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
      fontSize: '13px',
      fontFamily: SYSTEM_UI_FONT_STACK,
      fontWeight: '500',
      pointerEvents: 'auto',
      transition: 'opacity 0.2s ease, transform 0.2s ease',
    });

    toast.textContent = message;
    stack.appendChild(toast);

    this.schedule(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      this.schedule(() => {
        toast.remove();
        if (this.toastStackEl && this.toastStackEl.childElementCount === 0) {
          this.toastStackEl.style.bottom = '80px';
        }
      }, 200);
    }, duration);
  }
}
