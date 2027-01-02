/**
 * Purpose: Node/TSX unit test suite verifying pure shared helpers, security
 * validators, grocery date/price/XLSX engines, Cronometer parsers, manifest
 * version/key integrity, and styling constraints.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

import {
  APP_NAME,
  APP_VERSION,
  CONFIG_EXPORT_BASE_NAME,
  DEPLOY_SCRIPT_FILE_NAME,
  DEPLOY_SCRIPT_VERSION,
  formatConfigExportFileName,
  getExtensionZipFileName,
  MANIFEST_VERSION,
  TARGET_DIRECTORY,
  toManifestVersion,
  ZIP_BASE_NAME,
} from '../extension-src/shared/version.ts';
import {
  ExtensionContextInvalidatedError,
  H2BridgeError,
  ValidationError,
} from '../extension-src/shared/errors.ts';
import type { ChromeApiLike } from '../extension-src/shared/chromeEnv.ts';
import { ChromeMessageBus } from '../extension-src/infrastructure/messageBus.ts';
import { ChromeStorageRepository } from '../extension-src/infrastructure/storageRepository.ts';
import { mergeDefaultsPreservingUser } from '../extension-src/background/index.ts';
import {
  buildGoogleSheetsCreateUrl,
  buildH2RequestEnvelope,
  CLOCKIE_H2_EXTENSION_ID,
  DEFAULT_CLOUD_PREFS_PATH,
  ensureJsonFileName,
  extractParentFolderPath,
  getConnectedCloudDrives,
  GOOGLE_SHEET_MIME_TYPE,
  H2_PROTOCOL,
  H2_PROTOCOL_VERSION,
  H2_SUPPORTED_VERSIONS,
  H2ExtensionBridgeClient,
  isAllowedGoogleDriveTargetMimeType,
  isValidGoogleDriveFolderId,
  joinCloudPath,
  normalizeCloudFolderPath,
  normalizeCloudRelativePath,
  normalizeH2Capabilities,
  parseH2ListFolderResponse,
  resolveCloudDriveEnabledState,
  splitCloudFilePath,
  uint8ToBase64,
  validateGoogleSheetsUrl,
  XLSX_MIME_TYPE,
} from '../extension-src/infrastructure/h2BridgeClient.ts';
import {
  normalizeHexColor as normalizeSharedHexColor,
  resolveToggleActionForUrl,
  sanitizeFileName,
  sanitizeImageContentType,
  validateSafeUrl,
  validateStringArray,
  validateStringMap,
} from '../extension-src/shared/validation.ts';
import {
  escapeXml as escapeOoxmlXml,
  guardSpreadsheetFormulaText as guardOoxmlFormulaText,
  sanitizeTsvCell as sanitizeOoxmlTsvCell,
} from '../extension-src/shared/ooxmlWorkbook.ts';
import { isTermExcluded, mergeUniqueExclusions } from '../extension-src/shared/exclusions.ts';
import { runWithConcurrency } from '../extension-src/shared/concurrency.ts';
import {
  extractDateStr,
  formatDeliveryTitleWithYear,
  resolveRelativeDateTerms,
  toProperCase,
} from '../extension-src/grocery/dateParser.ts';
import { parseRawPriceValue, recalculateTotalCost } from '../extension-src/grocery/priceParser.ts';
import { buildOrderCalculationXlsx } from '../extension-src/grocery/xlsxBuilder.ts';
import { parseShortcodeCommands } from '../extension-src/cronometer/shortcodeEngine.ts';
import {
  buildDiarySummary,
  buildSafeStylesheetLinkTag,
  normalizeFoodName,
  parseCronometerDateText,
  parseEnergyTargetBarText,
  parseEnergyTargetValueText,
  sanitizeInlineCssText,
  stripUnsafeDomAttributes,
} from '../extension-src/cronometer/diaryExporter.ts';
import { createGwtRpcStackReader } from '../extension-src/cronometer/rpc/rpcCore.ts';
import { extractLastTokenPrefix } from '../extension-src/cronometer/listRenderers.ts';
import { sanitizeSummaryPath } from '../extension-src/cronometer/cronometerSidebar.ts';
import {
  buildAddBiometricPayload,
  buildAddExercisePayload,
  buildEditBiometricPayload,
  buildEditExercisePayload,
  buildEditServingPayload,
  buildGenerateAuthTokenPayload,
  buildGetAllActivitiesPayload,
  buildGetDayInfoPayload,
  buildGetMetricForestPayload,
  buildGetRecentBiometricsPayload,
  buildRemoveExercisePayload,
  buildRemoveMeasurementPayload,
  buildRemoveNotePayload,
  buildRemoveServingPayload,
  buildSaveNoteFormFields,
  buildSetDayCompletePayload,
  buildUpdateDiaryPayload,
  buildUpdateOrdersPayload,
  computeExerciseBurnedKcal,
  decodeGwtBase64Long,
  encodeGwtBase64Long,
  extractHitTranslationId,
  extractUserIdFromApiUrl,
  formatExerciseSpecDisplayName,
  getActivityIntensityLabel,
  normalizeBiometricUnitLabel,
  packGroupOrder,
  parseAddBiometricResponse,
  parseAddExerciseResponse,
  parseGenerateAuthTokenResponse,
  parseGetAllActivitiesResponse,
  parseGetMetricForestResponse,
  parseGetRecentBiometricsResponse,
  parseGwtRpcContextFromBody,
  parsePhotoUploadNoteResponse,
  parseYyyyMmDdParts,
  selectBestFoodSearchResult,
  selectBestMeasureId,
  unpackGroupOrder,
} from '../extension-src/cronometer/directRpcProtocol.ts';
import {
  applyArrowKeySelection,
  applyGroupHeadingClickSelection,
  applyRowClickSelection,
  computeMacrosFromServings,
  createEmptyRowSelection,
  invertRowSelection,
  matchesSelectionPattern,
  matchFoodRowsToServingMap,
  matchSelectedFoodRowsToServings,
  selectAllRows,
  selectRowsByPattern,
} from '../extension-src/cronometer/daySelection.ts';
import {
  buildDayViewNutrientsCss,
  buildDayViewNutrientsSectionHtml,
  computeNutrientMasonryColumnCount,
  packNutrientCardsIntoColumns,
} from '../extension-src/cronometer/dayViewNutrients.ts';
import {
  computeDayNutrientSummary,
  computeNutrientBreakdown,
  computeNutrientGroupMatrix,
  evaluateNutrientBarStatus,
  extractFoodNutrientProfile,
  formatNutrientPercent,
  formatNutrientQuantity,
  parseGetDayInfoResponse,
  resolveFoodNutrientPer100,
} from '../extension-src/cronometer/nutrientEngine.ts';
import {
  buildNutrientBreakdownTsv,
  buildNutrientGroupMatrixTsv,
  buildNutrientWorkbookXlsx,
  formatGoogleSheetTitle,
  formatNutrientExportFileName,
  sanitizeTsvCell,
} from '../extension-src/cronometer/nutrientSpreadsheetExporter.ts';
import {
  formatCurrentLocalTimeHm as formatSharedLocalTimeHm,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  normalizeTimeToHm,
} from '../extension-src/cronometer/modalShared.ts';
import { CloudFileModal } from '../extension-src/cronometer/cloudFileModal.ts';
import {
  filterNutrientMatrixRows,
  sortNutrientMatrixRows,
} from '../extension-src/cronometer/nutrientSpreadsheetView.ts';
import { IndexedDbFoodNutrientCache } from '../extension-src/infrastructure/foodNutrientCache.ts';
import {
  buildDayMealGroupOptions,
  computeDisplayQuantityFromBaseGrams,
  computeFoodServingGrams,
  computeFoodServingPreview,
  detectDiaryGroupBaseOffset,
  findCronometerDateNavButtons,
  getMeasureGramsPerUnit,
  resolveTargetGroupAndOrder,
  sanitizeRpcContextPatch,
} from '../extension-src/cronometer/directApiClient.ts';
import { redactTraceRequestBody } from '../extension-src/cronometer/pageRpcSniffer.ts';
import { sanitizeGoogleSheetsWebViewLink } from '../extension-src/cronometer/sidebar/cloudPrefsCoordinator.ts';
import {
  mapLiveRowIndicesByEntryKey,
  resolveLiveRowIndexForEntryKey,
} from '../extension-src/cronometer/sidebar/dayEntryHelpers.ts';
import {
  formatMeasureOptionLabel,
  getDefaultQuantityForMeasure,
  parseTimeInputToHms,
} from '../extension-src/cronometer/dayAddFoodModal.ts';
import { formatEditableQuantity } from '../extension-src/cronometer/dayEditFoodModal.ts';
import {
  deduplicateRecentExercises,
  filterExerciseCatalogActivities,
} from '../extension-src/cronometer/dayExerciseModal.ts';
import {
  deduplicateRecentBiometrics,
  filterBiometricCatalogMetrics,
  formatBiometricDisplayAmount,
} from '../extension-src/cronometer/dayBiometricModal.ts';
import {
  buildClipboardSummaryLabel,
  buildDayOrderedEntryRefs,
  computeNextGroupOrderForAllEntries,
  computeReorderedGroupUpdates,
  computeSequentialGroupOrders,
  computeTenMinuteTimestampPresets,
  computeUnifiedReorderedGroupUpdates,
  formatHmsHhMm,
  getClipboardCutSourceKeysForIso,
  isClipboardCutMode,
  matchDayRowsToOrderedEntries,
  normalizeExerciseMatchName,
  parseFlexibleTimeInputToHms,
  parseServingTimeParts,
  resolvePastedTimestamp,
  resolvePasteEntryTargetGroup,
  roundDateToNearestFiveMinutes,
  shouldCaptureDayViewScroll,
  shouldPreserveOriginalGroupsOnPaste,
} from '../extension-src/cronometer/dayServingTransfer.ts';
import { DayTransferCoordinator } from '../extension-src/cronometer/sidebar/dayTransferCoordinator.ts';
import {
  buildDayTimestampModalCss,
  DAY_TIMESTAMP_MODAL_ID,
} from '../extension-src/cronometer/dayTimestampModal.ts';
import {
  applyOptimisticAddBiometric,
  applyOptimisticAddExercise,
  applyOptimisticAddFood,
  applyOptimisticAddNote,
  applyOptimisticDeleteEntries,
  applyOptimisticDeleteFoods,
  applyOptimisticEditBiometric,
  applyOptimisticEditExercise,
  applyOptimisticEditFood,
  applyOptimisticEditNote,
  applyOptimisticMoveOrReorderEntries,
  applyOptimisticMoveOrReorderFoods,
  createPendingServingId,
  DaySyncQueue,
  isPendingServingId,
  matchReconciledServerServingId,
  rebuildDaySnapshotTotals,
  type DaySyncQueueStatus,
} from '../extension-src/cronometer/daySyncQueue.ts';
import {
  buildAllNutrientsEnabledPrefs,
  buildFoodInspectorTsv,
} from '../extension-src/cronometer/dayFoodInspectorModal.ts';
import {
  applyTraceToApiProfiles,
  buildFoodDataUrl,
  buildFoodSearchUrl,
  classifyCronometerTrace,
  createDefaultApiProfiles,
  extractGwtRpcMethodName,
  isCronometerApiUrl,
  isSafeCronometerHttpsUrl,
  mergeStoredApiProfiles,
  redactGwtRpcBody,
  redactTrace,
  sanitizeCronometerUrl,
} from '../extension-src/cronometer/apiProfiles.ts';
import {
  areDayViewNutrientsDefault,
  areDayViewNutrientsEqual,
  areNutrientGroupOrdersEqual,
  countEnabledNutrients,
  createDefaultDayViewNutrients,
  createDefaultNutrientGroupOrder,
  getNutrientCatalogEntry,
  getNutrientsByGroup,
  getOrderedNutrientGroups,
  isNutrientGroupOrderDefault,
  moveNutrientGroupInOrder,
  normalizeDayViewNutrients,
  normalizeNutrientGroupOrder,
  NUTRIENT_CATALOG,
  NUTRIENT_GROUPS,
  parseCronometerNutrientTargetsHtml,
  parseOptionalNutrientLimit,
  resolveNutrientApiId,
} from '../extension-src/cronometer/nutrientCatalog.ts';
import {
  areDayViewColorsDefault,
  areDayViewColumnWidthsDefault,
  areExcludedFoodSourcesEqual,
  buildUnifiedPreferencesExport,
  clampDayViewColumnWidth,
  createDefaultDayViewColors,
  createDefaultDayViewColumnWidths,
  createDefaultPreferences,
  DAY_VIEW_COLUMN_BOUNDS,
  getFoodSourceDisplayMeta,
  getLabCustomExcludedFoodSources,
  isFoodSearchHitExcluded,
  normalizeDayViewColors,
  normalizeDayViewColumnWidths,
  normalizeExcludedFoodSources,
  normalizeFoodSourceKey,
  normalizeHexColor,
  normalizeOptionalCalorieTarget,
  normalizePreferences,
  parseUnifiedPreferencesImport,
  shouldDisplayToast,
} from '../extension-src/cronometer/preferencesSchema.ts';
import {
  ACTIVITY_BAR_WIDTH,
  buildCronometerCompactDiaryCss,
  buildCronometerFixedChromeCss,
  buildCronometerModalViewportCss,
  buildPageOverlayHideCss,
  buildSidebarThemeCss,
  buildWorkbenchLayoutCss,
  clampWorkbenchSideWidth,
  closeMainTabState,
  CRONOMETER_XXL_BREAKPOINT,
  DEFAULT_WORKBENCH_SIDE_WIDTH,
  getMainTabMeta,
  getWorkbenchLeftOffset,
  getWorkbenchRightOffset,
  isToggleViewShortcut,
  MENU_BAR_HEIGHT,
  MIN_WORKBENCH_MAIN_WIDTH,
  openMainTabState,
  parseDayMainTabId,
  parseNutrientSheetMainTabId,
  parseTrendsMainTabId,
  reorderMainTabsState,
  resolveDualPanelTabAction,
  resolveDualSidePanelWidths,
  STATUS_BAR_HEIGHT,
  TAB_BAR_HEIGHT,
  toDayMainTabId,
  toNutrientSheetMainTabId,
  toTrendsMainTabId,
} from '../extension-src/cronometer/workbenchShell.ts';
import {
  IndexedDbDayEntriesCache,
  isDayCacheEligible,
} from '../extension-src/infrastructure/dayEntriesCache.ts';
import {
  buildPresetDateRange,
  computeRangeNutrientContributors,
  computeRangeTrendsSummary,
  enumerateDateRange,
  TRENDS_MAX_RANGE_DAYS,
} from '../extension-src/cronometer/trendsEngine.ts';
import {
  buildBiometricTrendChartSvg,
  buildCaloriesMacrosChartSvg,
  buildNutrientDrilldownChartSvg,
  buildTrendsChartsCss,
  computeNiceAxisMax,
  computeRollingAverage,
  extractBiometricTrendSeries,
} from '../extension-src/cronometer/trendsCharts.ts';
import {
  buildTrendsSummaryTsv,
  buildTrendsWorkbookXlsx,
  escapeTrendsXml,
  formatTrendsExportFileName,
  formatTrendsGoogleSheetTitle,
  guardSpreadsheetFormulaText,
} from '../extension-src/cronometer/trendsExporter.ts';
import {
  addDaysUtc,
  addMonths,
  applyCalendarArrowStep,
  buildCalendarPanelCss,
  buildCompactMonthGrid,
  buildMonthGrid,
  diffDaysUtc,
  formatCompactDayMonth,
  formatLiveClockLabel,
  formatShortDisplayDate,
  formatThreeMonthRangeTitle,
  normalizeDateRange,
  parseIsoDateKey,
  resolvePinnedFutureMonth,
  toIsoDateKey,
} from '../extension-src/cronometer/calendarPanel.ts';
import { buildCronometerSidebarHtml } from '../extension-src/cronometer/sidebarTemplate.ts';
import {
  buildDaySnapshotFromRpc,
  findFoodIdsNeedingProfileOrMeasures,
  resolveDiaryGroupLabelByIndex,
} from '../extension-src/cronometer/daySnapshotBuilder.ts';
import {
  classifyDiaryRow,
  computeMonthNavSteps,
  createMismatchedDaySnapshot,
  DayFoodItem,
  extractEnergyAndUnit,
  findStableDiaryObserverRoot,
  hasExplicitYearInCronometerDateText,
  isExtensionUiElementId,
  isGwtDatePickerFocusTrap,
  isNodeInsideExtensionUi,
  normalizeCalorieUnitLabel,
  parseCronometerDateToCalendarDate,
  parseGetDayInfoDateFromRpcBody,
  parseGwtDatePickerMonthLabel,
  resolveCronometerPageDate,
  shouldFinishDomPollEarly,
} from '../extension-src/cronometer/daySyncController.ts';
import {
  buildDayViewCss,
  computeDayViewSummary,
  computeTotalTableWidth,
  filterDayFoodItems,
  formatCompactMetric,
  formatFullDisplayDate,
  sortDayFoodItems,
} from '../extension-src/cronometer/dayView.ts';
import { compareDayFoodItems } from '../extension-src/cronometer/dayViewHelpers.ts';
import {
  areDayViewIconsEqual,
  BUILTIN_LUCIDE_INNER_SVGS,
  createDefaultDayViewIcons,
  escapeRegexLiteral,
  normalizeDayViewIcons,
  normalizeHexColor as normalizeIconHexColor,
  renderIconSpecHtml,
  resolveEntryIcon,
  sanitizeIconUrl,
  sanitizeLucideInnerSvg,
  testIconRegexMatch,
  validateIconRegexPattern,
} from '../extension-src/cronometer/iconEngine.ts';
import {
  filterEmojiEntries,
  filterLucideEntries,
  IconCatalogService,
} from '../extension-src/cronometer/iconCatalogService.ts';
import { PreferencesIconsTab } from '../extension-src/cronometer/preferencesIconsTab.ts';
import { validateDeployScriptSource } from '../src/domain/deployScript.ts';
import { parseManifestMetadata } from '../src/domain/extensionManifest.ts';
import {
  assertSafeZipEntryPath,
  BrowserExtensionPackager,
  isValidPngBytes,
} from '../src/services/extensionPackager.ts';
import { assertSafeLucideInnerSvg } from './rebuild-assets.js';

let passed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

async function runAll(): Promise<void> {
  console.log(`Running ${APP_NAME} unit tests...`);

  await test('toManifestVersion converts major.XYZ to 4-part MV3 version', () => {
    assert.equal(toManifestVersion('1.305'), '1.3.0.5');
    assert.equal(toManifestVersion('3.261'), '3.2.6.1');
    assert.equal(MANIFEST_VERSION, toManifestVersion(APP_VERSION));
    assert.throws(() => toManifestVersion('1.30'), ValidationError);
    assert.throws(() => toManifestVersion('v1.305'), ValidationError);
  });

  await test('standardized ZIP, deploy script, and timestamped config export filenames match spec', () => {
    assert.equal(ZIP_BASE_NAME, 'cronometer-shortcodes');
    assert.equal(CONFIG_EXPORT_BASE_NAME, 'cronometer-shortcodes-config');
    assert.equal(DEPLOY_SCRIPT_VERSION, '1.003');
    assert.equal(DEPLOY_SCRIPT_FILE_NAME, 'deploy-cronometer-helper_v1.003.sh');
    assert.equal(getExtensionZipFileName('1.336'), 'cronometer-shortcodes_v1.336.zip');
    assert.equal(
      formatConfigExportFileName(new Date(2026, 11, 24, 15, 12)),
      'cronometer-shortcodes-config 20261224 1512.json'
    );
    assert.equal(
      formatConfigExportFileName(new Date(2026, 0, 5, 7, 9)),
      'cronometer-shortcodes-config 20260105 0709.json'
    );
  });

  await test('validateSafeUrl enforces HTTPS and allowlisted image hosts', () => {
    assert.equal(
      validateSafeUrl('https://ecom-su-static-prod.wtrecom.com/images/123.jpg', {
        allowlistHosts: true,
      }),
      'https://ecom-su-static-prod.wtrecom.com/images/123.jpg'
    );
    assert.equal(
      validateSafeUrl('https://www.ocado.com/productImages/456.jpg', { allowlistHosts: true }),
      'https://www.ocado.com/productImages/456.jpg'
    );
    assert.throws(
      () => validateSafeUrl('http://www.ocado.com/productImages/456.jpg', { allowlistHosts: true }),
      ValidationError
    );
    assert.throws(
      () => validateSafeUrl('https://evil.example.com/pixel.png', { allowlistHosts: true }),
      ValidationError
    );
  });

  await test('sanitizeFileName and JSON schema validators reject bad boundaries', () => {
    assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
    assert.equal(sanitizeFileName('20261012: groceries*.html'), '20261012_ groceries_.html');
    assert.deepEqual(validateStringArray(['  water ', 'tea'], 'drinks'), ['water', 'tea']);
    assert.deepEqual(
      validateStringArray([', raw', ' (cooked) '], 'endings', { preserveWhitespace: true }),
      [', raw', ' (cooked) ']
    );
    assert.throws(() => validateStringArray([123], 'drinks'), ValidationError);
    assert.deepEqual(validateStringMap({ Apple: 'Apples' }, 'mappings'), { Apple: 'Apples' });
    assert.throws(() => validateStringMap(['not-an-object'], 'mappings'), ValidationError);
  });

  await test('exclusions wildcard matching and case-insensitive deduplication', () => {
    const terms = mergeUniqueExclusions(['*toilet roll*', 'Toilet Block'], ['*TOILET ROLL*', '*sanitary*']);
    assert.deepEqual(terms, ['*toilet roll*', 'Toilet Block', '*sanitary*']);
    assert.equal(isTermExcluded('Waitrose Essential Toilet Roll 9 Pack', terms), true);
    assert.equal(isTermExcluded('Organic Bananas', terms), false);
  });

  await test('runWithConcurrency bounds parallelism, preserves order, and isolates failures', async () => {
    let active = 0;
    let peak = 0;
    const results = await runWithConcurrency([10, 20, 30, 40, 50], 2, async (item) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      if (item === 30) throw new Error('boom');
      return item * 2;
    });

    assert.ok(peak <= 2, `Expected peak concurrency <= 2, got ${peak}`);
    assert.equal(results.length, 5);
    assert.equal(results[0].value, 20);
    assert.equal(results[2].status, 'rejected');
    assert.equal(results[4].value, 100);
  });

  await test('grocery dateParser resolves Today, infers missing years, and formats Proper Case', () => {
    const ref = new Date(2026, 0, 12); // 12 Jan 2026
    assert.equal(resolveRelativeDateTerms('Today 10:00am - 11:00am', ref), '12 Jan 2026 10:00am - 11:00am');
    assert.equal(extractDateStr('Today', ref), '20260112');
    assert.equal(toProperCase('FRIDAY 30 OCTOBER 10:00AM'), 'Friday 30 October 10:00am');
    assert.equal(
      formatDeliveryTitleWithYear('DELIVERY FOR FRIDAY 30 OCTOBER 10:00AM - 11:00AM', new Date(2026, 9, 25)),
      'Delivery for Friday 30 October 2026 10:00am - 11:00am'
    );
  });

  await test('grocery priceParser converts pence to pounds and recalculates totals accurately', () => {
    assert.equal(parseRawPriceValue('57p'), 0.57);
    assert.equal(parseRawPriceValue('57 p'), 0.57);
    assert.equal(parseRawPriceValue('£1.43'), 1.43);
    assert.equal(parseRawPriceValue('£0.05'), 0.05);
    assert.equal(
      recalculateTotalCost([{ totalPrice: '57p' }, { totalPrice: '£1.43' }, { price: '5p' }]),
      '£2.05'
    );
  });

  await test('buildOrderCalculationXlsx creates a valid 2-sheet OOXML workbook with XML escaping', async () => {
    const bytes = buildOrderCalculationXlsx({
      rawDateText: '12 Jan 2026',
      dateStr: '20260112',
      htmlFileName: '20260112 groceries w.html',
      orderNumber: 'WTR-12345',
      status: 'Delivered',
      deliveryDateTime: 'Delivery for 12 Jan 2026',
      totalCost: '£2.00',
      totalOriginalCount: 3,
      totalExcludedCount: 1,
      excludedItems: [
        {
          name: 'Essential Toilet Roll',
          size: '9 roll',
          quantity: '1',
          price: '£4.00',
          totalPrice: '£4.00',
          imageUrl: '',
          imageFileName: '',
          productUrl: '',
          category: 'Household',
        },
      ],
      categoryGroups: [
        {
          categoryName: 'Fruit & Veg',
          items: [
            {
              name: 'Apples & Pears',
              size: '500g',
              quantity: '1',
              price: '57p',
              totalPrice: '57p',
              imageUrl: '',
              imageFileName: '',
              productUrl: '',
            },
            {
              name: 'Bananas',
              size: '6 pack',
              quantity: '1',
              price: '£1.43',
              totalPrice: '£1.43',
              imageUrl: '',
              imageFileName: '',
              productUrl: '',
            },
          ],
        },
      ],
    });

    const zip = await JSZip.loadAsync(bytes);
    const sheet1 = await zip.file('xl/worksheets/sheet1.xml')?.async('string');
    const sheet2 = await zip.file('xl/worksheets/sheet2.xml')?.async('string');
    assert.ok(sheet1 && sheet1.includes('Apples &amp; Pears'), 'sheet1 should escape &');
    assert.ok(sheet1 && sheet1.includes('<v>0.57</v>'), 'sheet1 should convert 57p to 0.57');
    assert.ok(sheet1 && sheet1.includes('SUM(B2:B3)'), 'sheet1 should include SUM formula');
    assert.ok(sheet2 && sheet2.includes('Essential Toilet Roll'), 'sheet2 should list excluded items');
  });

  await test('Cronometer shortcode parser and diary summary builder compute exact output', () => {
    const sc = {
      e: { foodName: 'Egg, Whole, Raw', baseQuantity: 1, defaultQuantity: 2, unit: 'large' },
      pb: { foodName: 'Peanut Butter', baseQuantity: 15, defaultQuantity: 15, unit: 'g' },
    };
    const parsed = parseShortcodeCommands('3e pb 1.5e bad!', sc);
    assert.equal(parsed.commands.length, 3);
    assert.equal(parsed.commands[0].quantity, 3);
    assert.equal(parsed.commands[1].quantity, 15);
    assert.equal(parsed.commands[2].quantity, 1.5);
    assert.equal(parsed.errors.length, 1);

    assert.equal(
      normalizeFoodName('Almonds, Raw', { Almonds: 'Almonds' }, [', Raw']),
      'Almonds'
    );
    assert.equal(parseCronometerDateText('Today', new Date(2026, 0, 12)), '20260112');

    const summary = buildDiarySummary(
      [
        { meal: 'Breakfast', time: '08:00', type: 'food', name: 'Oats', value: 50, unit: 'g', calories: 190 },
        { meal: 'Breakfast', time: '08:00', type: 'food', name: 'Water', value: 250, unit: 'ml', calories: 0 },
        { meal: 'Breakfast', time: '08:00', type: 'food', name: 'Negative Adjustment', value: 10, unit: 'g', calories: 0 },
        { meal: 'Exercise', time: '12:00', type: 'exercise', name: 'Walking', value: 30, unit: 'min', calories: -120 },
      ],
      ['Water'],
      { fatPercent: '25%', carbsPercent: '50%', proteinPercent: '25%', saturatedFat: '4g' }
    );

    assert.equal(summary.weightEaten, 40);
    assert.equal(summary.caloriesEaten, 190);
    assert.equal(summary.totalExercise, 120);
    assert.equal(summary.netCalories, 70);
    assert.ok(summary.text.includes('Weight eaten: 40 g'));
    assert.ok(summary.text.includes('Net calories: 70 kCal'));

    assert.equal(extractLastTokenPrefix('3e pb'), 'pb');
    assert.equal(extractLastTokenPrefix('3e pb '), '');
    assert.equal(extractLastTokenPrefix('2.5oat'), 'oat');
    assert.equal(extractLastTokenPrefix('pb!'), '');

    assert.equal(sanitizeSummaryPath('C:\\Downloads\\Health\\2026'), 'Health\\2026');
    assert.equal(sanitizeSummaryPath('C:/Downloads'), '');
    assert.equal(sanitizeSummaryPath('MySummaries'), 'MySummaries');
  });

  await test('Cronometer Direct GWT-RPC protocol parses live context, matches units, and builds exact updateDiary payloads', () => {
    assert.equal(packGroupOrder(1, 1), 65537);
    assert.equal(packGroupOrder(2, 1), 131073);
    assert.equal(packGroupOrder(2, 2), 131074);
    assert.deepEqual(unpackGroupOrder(131074), { group: 2, order: 2 });

    assert.equal(
      extractUserIdFromApiUrl(
        'https://cronometer.com/api/v3/user/7862/food-search/string?query=curry'
      ),
      7862
    );

    const sampleRecipePayload =
      '7|0|13|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|updateDiary|java.lang.String/2004016611|I|java.util.List|baaf71e013d4cfe6e45a62ad5b25ebee|java.util.Collections$SingletonList/1586180994|com.cronometer.shared.entries.changes.AddEntryChange/3949104564|com.cronometer.shared.entries.models.Serving/2895043750|com.cronometer.shared.entries.models.Day/782579793|com.cronometer.shared.entries.models.Time/1552252503|1|2|3|4|3|5|6|7|8|7862|9|10|1|1|11|12|24|12|2026|1|1|0|131074|13|12|52|0|0|15.349|73536176|A|261869679|0|';

    const parsedCtx = parseGwtRpcContextFromBody(sampleRecipePayload);
    assert.equal(parsedCtx.userId, 7862);
    assert.equal(parsedCtx.authToken, 'baaf71e013d4cfe6e45a62ad5b25ebee');
    assert.equal(parsedCtx.gwtStrongName, 'C52D2FBC7F9F1326C3AAC17D1EC705B5');
    assert.equal(parsedCtx.lastGroup, 2);
    assert.equal(parsedCtx.lastOrder, 2);

    const rebuilt = buildUpdateDiaryPayload({
      authToken: 'baaf71e013d4cfe6e45a62ad5b25ebee',
      userId: 7862,
      foodId: 73536176,
      measureId: 261869679,
      quantity: 15.349,
      day: 24,
      month: 12,
      year: 2026,
      hour: 12,
      minute: 52,
      second: 0,
      group: 2,
      order: 2,
    });
    assert.equal(rebuilt, sampleRecipePayload);

    const bestHit = selectBestFoodSearchResult(
      [
        { id: 449684, name: 'Curry Sauce, Prepared With Water' },
        { id: 450538, name: 'Curry Powder' },
      ],
      'Curry Powder'
    );
    assert.equal(bestHit?.id, 450538);

    const pepperMeasures = [
      { id: 285735447, name: 'oz' },
      { id: 285735956, name: 'tbsp, ground' },
      { id: 285735958, name: 'tsp, ground' },
      { id: 285735446, name: 'g' },
      { id: 285735959, name: 'dash' },
    ];
    assert.equal(selectBestMeasureId(pepperMeasures, 'g', 285735958), 285735446);
    assert.equal(selectBestMeasureId(pepperMeasures, 'grams', 285735958), 285735446);
    assert.equal(selectBestMeasureId(pepperMeasures, 'tsp', 285735446), 285735958);
    assert.deepEqual(parseYyyyMmDdParts('20261224'), { day: 24, month: 12, year: 2026 });

    const prevStub = { className: 'diary-date-previous' } as unknown as HTMLElement;
    const nextStub = { className: 'diary-date-next' } as unknown as HTMLElement;
    const mockDoc = {
      querySelector(selector: string) {
        if (selector.includes('diary-date-previous')) return prevStub;
        if (selector.includes('diary-date-next')) return nextStub;
        return null;
      },
    } as unknown as Document;
    const nav = findCronometerDateNavButtons(mockDoc);
    assert.equal(nav?.prevBtn, prevStub);
    assert.equal(nav?.nextBtn, nextStub);

    // Verify 0-based meal group indexing (first group header = 0, second = 1, third = 2)
    const groupedRows = [
      { isGroupHeader: true, isSelected: false }, // group 0
      { isGroupHeader: false, isSelected: true }, // food in group 0
      { isGroupHeader: true, isSelected: false }, // group 1
      { isGroupHeader: false, isSelected: false }, // food in group 1
      { isGroupHeader: false, isSelected: false }, // food in group 1
      { isGroupHeader: true, isSelected: false }, // group 2
    ];
    assert.deepEqual(resolveTargetGroupAndOrder(groupedRows), { group: 0, order: 2 });

    const secondGroupSelected = groupedRows.map((r, i) => ({ ...r, isSelected: i === 2 }));
    assert.deepEqual(resolveTargetGroupAndOrder(secondGroupSelected), { group: 1, order: 3 });

    const thirdGroupSelected = groupedRows.map((r, i) => ({ ...r, isSelected: i === 5 }));
    assert.deepEqual(resolveTargetGroupAndOrder(thirdGroupSelected), { group: 2, order: 1 });

    // Unheaded rows before first group header occupy group 0; first header becomes group 1
    const unheadedThenGrouped = [
      { isGroupHeader: false, isSelected: false }, // group 0
      { isGroupHeader: true, isSelected: true }, // group 1
    ];
    assert.deepEqual(resolveTargetGroupAndOrder(unheadedThenGrouped), { group: 1, order: 1 });
  });

  await test('Workbench shell helpers clamp width, manage closeable main tabs, match Ctrl+Shift+K, and frame layout CSS', () => {
    assert.equal(clampWorkbenchSideWidth(100), 180);
    assert.equal(clampWorkbenchSideWidth(900), 720);
    assert.equal(clampWorkbenchSideWidth(380.4), 380);
    assert.equal(clampWorkbenchSideWidth(Number.NaN), DEFAULT_WORKBENCH_SIDE_WIDTH);

    assert.equal(getWorkbenchLeftOffset(false, 360), ACTIVITY_BAR_WIDTH);
    assert.equal(getWorkbenchLeftOffset(true, 360), ACTIVITY_BAR_WIDTH + 360);

    // Main-panel tab open/close transitions
    const openedPrefs = openMainTabState(['cronometer'], 'preferences');
    assert.deepEqual(openedPrefs, {
      openMainTabs: ['cronometer', 'preferences'],
      activeMainTab: 'preferences',
    });
    const closedCrono = closeMainTabState(openedPrefs.openMainTabs, openedPrefs.activeMainTab, 'cronometer');
    assert.deepEqual(closedCrono, {
      openMainTabs: ['preferences'],
      activeMainTab: 'preferences',
    });
    const closedLast = closeMainTabState(closedCrono.openMainTabs, closedCrono.activeMainTab, 'preferences');
    assert.deepEqual(closedLast, {
      openMainTabs: [],
      activeMainTab: null,
    });
    const reopenedCrono = openMainTabState(closedLast.openMainTabs, 'cronometer');
    assert.deepEqual(reopenedCrono, {
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
    });

    assert.equal(
      isToggleViewShortcut({ ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, key: 'K' }),
      true
    );
    assert.equal(
      isToggleViewShortcut({ ctrlKey: false, metaKey: true, shiftKey: true, altKey: false, key: 'k' }),
      true
    );
    assert.equal(
      isToggleViewShortcut({ ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, key: 'k' }),
      false
    );
    assert.equal(
      isToggleViewShortcut({ ctrlKey: true, metaKey: false, shiftKey: true, altKey: true, key: 'k' }),
      false
    );
    assert.equal(
      isToggleViewShortcut({ ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, key: 'j' }),
      false
    );

    const originalViewLight = buildWorkbenchLayoutCss({
      viewMode: 'classic',
      theme: 'light',
      workbenchSideOpen: true,
      workbenchSideWidth: 340,
      activeTab: 'log',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: true,
      hideSupportButton: true,
    });
    assert.ok(originalViewLight.includes(`margin-top: ${MENU_BAR_HEIGHT}px !important;`));
    assert.ok(originalViewLight.includes('width: 100% !important;'));
    assert.ok(originalViewLight.includes('margin-left: 0px !important;'));
    assert.ok(originalViewLight.includes('margin-right: 0px !important;'));
    assert.ok(originalViewLight.includes('#cronometer-sc-sidebar[data-theme="light"]'));
    assert.ok(originalViewLight.includes('button.CookiebotWidget-logo'));
    assert.ok(originalViewLight.includes('iframe#launcher'));

    assert.equal(buildPageOverlayHideCss(false, false), '');
    assert.ok(buildPageOverlayHideCss(true, false).includes('CookiebotWidget-logo'));
    assert.equal(buildPageOverlayHideCss(true, false).includes('iframe#launcher'), false);
    assert.ok(buildPageOverlayHideCss(false, true).includes('button[data-testid="launcher"][aria-label="Support"]'));
    assert.equal(buildPageOverlayHideCss(false, true).includes('CookiebotWidget-logo'), false);

    assert.equal(buildSidebarThemeCss('dark'), '');
    const lightCss = buildSidebarThemeCss('light');
    assert.ok(lightCss.includes('background-color: #ffffff !important;'));
    assert.ok(lightCss.includes('.sc-glossary-name'));
    assert.ok(lightCss.includes('.sc-glossary-qty'));

    const originalViewWatchDark = buildWorkbenchLayoutCss({
      viewMode: 'classic',
      theme: 'dark',
      workbenchSideOpen: true,
      workbenchSideWidth: 340,
      activeTab: 'log',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: 'foodData',
      watchCaptureCount: 0,
      hideCookiePreferencesButton: false,
      hideSupportButton: false,
    });
    assert.ok(originalViewWatchDark.includes('width: 100% !important;'));
    assert.ok(originalViewWatchDark.includes('margin-left: 0px !important;'));
    assert.ok(originalViewWatchDark.includes('margin-right: 0px !important;'));
    assert.ok(originalViewWatchDark.includes(`margin-top: ${MENU_BAR_HEIGHT}px !important;`));
    assert.ok(originalViewWatchDark.includes(`padding-bottom: ${STATUS_BAR_HEIGHT}px !important;`));
    assert.equal(originalViewWatchDark.includes('[data-theme="light"]'), false);
    assert.equal(originalViewWatchDark.includes('CookiebotWidget-logo'), false);
    assert.equal(originalViewWatchDark.includes('iframe#launcher'), false);

    const workbenchOpen = buildWorkbenchLayoutCss({
      viewMode: 'workbench',
      theme: 'light',
      workbenchSideOpen: true,
      workbenchSideWidth: 350,
      activeTab: 'log',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: true,
      hideSupportButton: true,
    });
    const expectedOpenLeft = ACTIVITY_BAR_WIDTH + 350;
    const expectedOpenRight = ACTIVITY_BAR_WIDTH;
    const expectedTop = MENU_BAR_HEIGHT + TAB_BAR_HEIGHT;
    assert.ok(
      workbenchOpen.includes(`width: calc(100% - ${expectedOpenLeft + expectedOpenRight}px) !important;`)
    );
    assert.ok(workbenchOpen.includes(`margin-left: ${expectedOpenLeft}px !important;`));
    assert.ok(workbenchOpen.includes(`margin-right: ${expectedOpenRight}px !important;`));
    assert.ok(workbenchOpen.includes(`margin-top: ${expectedTop}px !important;`));
    assert.ok(workbenchOpen.includes(`padding-bottom: ${STATUS_BAR_HEIGHT}px !important;`));
    assert.ok(workbenchOpen.includes('button.CookiebotWidget-logo'));
    assert.ok(workbenchOpen.includes('iframe#launcher'));
    assert.ok(workbenchOpen.includes('.gwt-DialogBox:not([id^="cronometer-sc-"]):not([id^="cronometer-wb-"])'));
    assert.ok(
      workbenchOpen.includes(
        `left: calc(${expectedOpenLeft}px + (100vw - ${expectedOpenLeft + expectedOpenRight}px) / 2) !important;`
      )
    );

    const modalPinnedRight = buildCronometerModalViewportCss({
      left: 0,
      right: 360,
      top: MENU_BAR_HEIGHT,
      bottom: 0,
    });
    assert.ok(modalPinnedRight.includes('right: 360px !important;'));
    assert.ok(modalPinnedRight.includes('width: calc(100vw - 360px) !important;'));
    assert.ok(modalPinnedRight.includes('left: calc(0px + (100vw - 360px) / 2) !important;'));
    assert.ok(modalPinnedRight.includes('overflow-y: auto !important;'));
    assert.ok(modalPinnedRight.includes('.dynamic-add-exercise-container'));
    assert.ok(modalPinnedRight.includes('.top-level-scroll-container'));
    assert.ok(modalPinnedRight.includes('.modal-body'));

    // Cronometer semantic sidebar, sticky calendar, and Crono Coach framing CSS
    const fixedChromeWb = buildCronometerFixedChromeCss({
      left: expectedOpenLeft,
      right: 0,
      top: expectedTop,
      bottom: STATUS_BAR_HEIGHT,
    });
    const expectedVert = expectedTop + STATUS_BAR_HEIGHT;
    assert.ok(fixedChromeWb.includes('#sidebar > .sidebar-content'));
    assert.ok(fixedChromeWb.includes(`top: ${expectedTop}px !important;`));
    assert.ok(fixedChromeWb.includes(`height: calc(100vh - ${expectedVert}px) !important;`));
    assert.ok(fixedChromeWb.includes('#sidebar .logo-container'));
    assert.ok(fixedChromeWb.includes('#sidebar .logo-container button.sidebar-toggle'));
    assert.ok(fixedChromeWb.includes('#sidebar .sidebar-link-container'));
    assert.ok(fixedChromeWb.includes(`.sticky-xxl-top`));
    assert.ok(fixedChromeWb.includes(`top: ${expectedTop + 16}px !important;`));
    assert.ok(fixedChromeWb.includes(`.coach-chat-shell`));
    assert.ok(fixedChromeWb.includes(`bottom: ${STATUS_BAR_HEIGHT}px !important;`));
    assert.ok(workbenchOpen.includes('#sidebar > .sidebar-content'));
    assert.ok(workbenchOpen.includes('#sidebar .sidebar-link-container'));

    const workbenchCollapsed = buildWorkbenchLayoutCss({
      viewMode: 'workbench',
      theme: 'dark',
      workbenchSideOpen: false,
      workbenchSideWidth: 350,
      activeTab: 'spreadsheet',
      openMainTabs: ['cronometer', 'preferences'],
      activeMainTab: 'preferences',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: false,
      hideSupportButton: true,
    });
    assert.ok(workbenchCollapsed.includes(`margin-left: ${ACTIVITY_BAR_WIDTH}px !important;`));
    assert.ok(workbenchCollapsed.includes(`margin-right: ${ACTIVITY_BAR_WIDTH}px !important;`));
    assert.ok(
      workbenchCollapsed.includes(`width: calc(100% - ${ACTIVITY_BAR_WIDTH * 2}px) !important;`)
    );
    assert.ok(workbenchCollapsed.includes('overflow: hidden !important;'));
  });

  await test('Preferences schema filters toasts and round-trips unified and legacy JSON files', () => {
    const defaults = createDefaultPreferences();
    assert.equal(defaults.directMode, false);
    assert.equal(defaults.directAutoRefresh, true);
    assert.equal(defaults.onlyShowErrorMessages, false);
    assert.equal(defaults.theme, 'light');
    assert.equal(defaults.useCloudDrive, false);
    assert.equal(defaults.hideCookiePreferencesButton, true);
    assert.equal(defaults.hideSupportButton, true);
    assert.equal(defaults.calendarPinnedMode, 'relativeYear');
    assert.equal(defaults.calendarPinnedYearOffset, 1);
    assert.equal(defaults.calendarPinnedFixedMonth, 1);
    assert.equal(defaults.calendarPinnedFixedYear, 2030);
    assert.deepEqual(defaults.dayViewColors, createDefaultDayViewColors());
    assert.equal(defaults.dayViewColors.light.groupHeaderBg, '#dcfce7');
    assert.equal(defaults.dayViewColors.light.noteRowBg, '#fef9c3');
    assert.equal(defaults.dayViewColors.light.exerciseRowBg, '#ecfdf5');
    assert.equal(defaults.dayViewColors.dark.groupHeaderBg, '#14532d');
    assert.equal(defaults.dayViewColors.dark.noteRowBg, '#2e2611');
    assert.equal(defaults.dayViewColors.dark.exerciseRowBg, '#052e16');
    assert.equal(areDayViewColorsDefault(defaults.dayViewColors), true);
    assert.equal(areDayViewColumnWidthsDefault(defaults.dayViewColumnWidths), true);
    assert.equal(normalizeHexColor('#ABC', '#000000'), '#aabbcc');
    assert.equal(normalizeHexColor('#12AB34', '#000000'), '#12ab34');
    assert.equal(normalizeHexColor('not-a-color', '#dbeafe'), '#dbeafe');
    assert.equal(clampDayViewColumnWidth('time', 20), 56);
    assert.equal(clampDayViewColumnWidth('name', 2000), 900);
    assert.equal(
      normalizeDayViewColors({ light: { groupHeaderBg: '#E0F2FE', noteRowBg: 'invalid' } }).light.noteRowBg,
      '#fef9c3'
    );
    assert.equal(normalizeDayViewColumnWidths({ name: 520, weight: 10 }).name, 520);
    assert.equal(normalizeDayViewColumnWidths({ name: 520, weight: 10 }).weight, 64);

    assert.equal(shouldDisplayToast('success', false), true);
    assert.equal(shouldDisplayToast('info', false), true);
    assert.equal(shouldDisplayToast('success', true), false);
    assert.equal(shouldDisplayToast('info', true), false);
    assert.equal(shouldDisplayToast('error', true), true);
    assert.equal(shouldDisplayToast('warning', true), true);

    const normalized = normalizePreferences({
      directMode: true,
      onlyShowErrorMessages: true,
      theme: 'dark',
      hideCookiePreferencesButton: false,
      calendarPinnedMode: 'fixed',
      calendarPinnedFixedMonth: 3,
      calendarPinnedFixedYear: 2031,
      dayViewColors: {
        light: { groupHeaderBg: '#cfe8ff', noteRowBg: '#fff8c5', exerciseRowBg: '#d1fae5' },
        dark: { groupHeaderBg: '#1e3a8a', noteRowBg: '#3b2f10', exerciseRowBg: '#064e3b' },
      },
      dayViewColumnWidths: {
        time: 96,
        name: 480,
        weight: 100,
        weightType: 120,
        calories: 104,
        calorieType: 118,
      },
    });
    assert.equal(normalized.directMode, true);
    assert.equal(normalized.onlyShowErrorMessages, true);
    assert.equal(normalized.theme, 'dark');
    assert.equal(normalized.directAutoRefresh, true);
    assert.equal(normalized.hideCookiePreferencesButton, false);
    assert.equal(normalized.hideSupportButton, true);
    assert.equal(normalized.calendarPinnedMode, 'fixed');
    assert.equal(normalized.calendarPinnedFixedMonth, 3);
    assert.equal(normalized.calendarPinnedFixedYear, 2031);
    assert.equal(normalized.dayViewColors.light.groupHeaderBg, '#cfe8ff');
    assert.equal(normalized.dayViewColors.dark.exerciseRowBg, '#064e3b');
    assert.equal(normalized.dayViewColumnWidths.name, 480);
    assert.equal(areDayViewColorsDefault(normalized.dayViewColors), false);
    assert.equal(areDayViewColumnWidthsDefault(normalized.dayViewColumnWidths), false);

    const baseSnapshot = {
      preferences: normalized,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: { e: { foodName: 'Eggs', baseQuantity: 2, defaultQuantity: 2, unit: 'large' } },
      mappings: { 'Eggs, Raw': 'Eggs' },
      drinks: ['Water'],
      endings: [', raw'],
      exclusions: ['*soap*'],
    };

    const exported = buildUnifiedPreferencesExport(baseSnapshot, '2026-12-22T18:30:00.000Z');
    const reimported = parseUnifiedPreferencesImport(JSON.stringify(exported), {
      ...baseSnapshot,
      preferences: defaults,
      shortcodes: {},
    });
    assert.equal(reimported.snapshot.preferences.directMode, true);
    assert.equal(reimported.snapshot.preferences.onlyShowErrorMessages, true);
    assert.equal(reimported.snapshot.preferences.hideCookiePreferencesButton, false);
    assert.equal(reimported.snapshot.preferences.hideSupportButton, true);
    assert.equal(reimported.snapshot.preferences.calendarPinnedMode, 'fixed');
    assert.equal(reimported.snapshot.preferences.calendarPinnedFixedMonth, 3);
    assert.equal(reimported.snapshot.preferences.calendarPinnedFixedYear, 2031);
    assert.equal(reimported.snapshot.preferences.dayViewColors.light.groupHeaderBg, '#cfe8ff');
    assert.equal(reimported.snapshot.preferences.dayViewColors.dark.noteRowBg, '#3b2f10');
    assert.equal(reimported.snapshot.preferences.dayViewColumnWidths.name, 480);
    assert.equal(reimported.snapshot.preferences.dayViewColumnWidths.time, 96);
    assert.equal(reimported.snapshot.shortcodes.e.foodName, 'Eggs');
    assert.deepEqual(reimported.snapshot.endings, [', raw']);
    assert.ok(reimported.importedSections.includes('preferences'));
    assert.ok(reimported.importedSections.includes('apiProfiles'));

    // Backwards-compatible legacy config-only JSON import
    const legacyImport = parseUnifiedPreferencesImport(
      JSON.stringify({ drinks: ['Coffee'], endings: [' (cooked)'] }),
      baseSnapshot
    );
    assert.deepEqual(legacyImport.snapshot.drinks, ['Coffee']);
    assert.deepEqual(legacyImport.snapshot.endings, [' (cooked)']);
    assert.equal(legacyImport.snapshot.preferences.onlyShowErrorMessages, true);

    assert.throws(() => parseUnifiedPreferencesImport('{bad json', baseSnapshot), ValidationError);
    assert.throws(() => parseUnifiedPreferencesImport('{}', baseSnapshot), ValidationError);
  });

  await test('Calendar panel helpers compute 42-cell Monday-first grids, DST-safe UTC ranges, and 4th pinned month', () => {
    // December 2026 starts on Tuesday -> Monday Nov 30 is cell[0], Dec 1 is cell[1]
    const dec2026 = buildMonthGrid(2026, 12);
    assert.equal(dec2026.length, 42);
    assert.equal(dec2026[0].isoKey, '2026-11-30');
    assert.equal(dec2026[0].inCurrentMonth, false);
    assert.equal(dec2026[1].isoKey, '2026-12-01');
    assert.equal(dec2026[1].inCurrentMonth, true);
    assert.equal(dec2026[31].isoKey, '2026-12-31');
    assert.equal(dec2026[31].inCurrentMonth, true);
    assert.equal(dec2026[32].isoKey, '2027-01-01');
    assert.equal(dec2026[32].inCurrentMonth, false);

    // DST spring-forward boundary in UK/Europe (28 Mar 2026 -> 30 Mar 2026 = exact 2 UTC days)
    assert.equal(
      diffDaysUtc({ year: 2026, month: 3, day: 28 }, { year: 2026, month: 3, day: 30 }),
      2
    );
    // Reverse-order Shift-click normalizes chronologically
    const range = normalizeDateRange(
      { year: 2026, month: 12, day: 25 },
      { year: 2026, month: 12, day: 20 }
    );
    assert.equal(toIsoDateKey(range.start), '2026-12-20');
    assert.equal(toIsoDateKey(range.end), '2026-12-25');
    assert.equal(range.dayDiff, 5);

    assert.deepEqual(addMonths(2026, 12, 1), { year: 2027, month: 1 });
    assert.deepEqual(addMonths(2026, 1, -1), { year: 2025, month: 12 });
    assert.equal(formatThreeMonthRangeTitle(2026, 12), 'November 2026 – January 2027');
    assert.equal(formatShortDisplayDate({ year: 2026, month: 12, day: 21 }), 'Mon 21/12/2026');
    assert.equal(parseIsoDateKey('2026-02-30'), null);
    assert.deepEqual(parseIsoDateKey('2027-12-02'), { year: 2027, month: 12, day: 2 });

    // 4th card defaults to +1 year ahead of centre month, or fixed month/year when configured
    const rel = resolvePinnedFutureMonth(2026, 12, {
      mode: 'relativeYear',
      yearOffset: 1,
      fixedMonth: 1,
      fixedYear: 2030,
    });
    assert.deepEqual(rel, { year: 2027, month: 12, badgeLabel: '+1 year ahead' });
    const fixed = resolvePinnedFutureMonth(2026, 12, {
      mode: 'fixed',
      yearOffset: 1,
      fixedMonth: 1,
      fixedYear: 2030,
    });
    assert.deepEqual(fixed, { year: 2030, month: 1, badgeLabel: 'Pinned month' });

    const clockStr = formatLiveClockLabel(new Date(2026, 11, 23, 8, 5, 9));
    assert.equal(clockStr, 'Today: Wed 23/12/2026 · 08:05:09');

    const calCss = buildCalendarPanelCss();
    assert.ok(calCss.includes('container-type: inline-size;'));
    assert.ok(calCss.includes('@container sc-calendar (max-width: 239px)'));
    assert.ok(calCss.includes('font-variant-numeric: tabular-nums;'));
    assert.ok(calCss.includes('user-select: text;'));
  });

  await test('Day tab sync, GWT DatePicker step math, getDayInfo date parsing, and Day View food table helpers work accurately', () => {
    // 1. Dynamic day:YYYY-MM-DD main-tab IDs and labels
    const targetDate = { year: 2027, month: 12, day: 2 };
    const dayTabId = toDayMainTabId(targetDate);
    assert.equal(dayTabId, 'day:2027-12-02');
    assert.deepEqual(parseDayMainTabId(dayTabId), targetDate);
    assert.equal(parseDayMainTabId('cronometer'), null);
    assert.equal(parseDayMainTabId('preferences'), null);
    assert.deepEqual(getMainTabMeta(dayTabId), { icon: '📅', label: 'Thu 02/12/2027' });

    const openedDay = openMainTabState(['cronometer'], dayTabId);
    assert.deepEqual(openedDay, {
      openMainTabs: ['cronometer', 'day:2027-12-02'],
      activeMainTab: 'day:2027-12-02',
    });
    // Focusing an existing day tab preserves order and avoids duplicates
    const focusedSame = openMainTabState(openedDay.openMainTabs, dayTabId);
    assert.deepEqual(focusedSame, openedDay);

    // 2. Cronometer header date parsing
    const refNow = new Date(2026, 11, 23, 9, 0, 0);
    assert.deepEqual(parseCronometerDateToCalendarDate('Today', refNow), {
      year: 2026,
      month: 12,
      day: 23,
    });
    assert.deepEqual(parseCronometerDateToCalendarDate('Yesterday', refNow), {
      year: 2026,
      month: 12,
      day: 22,
    });
    assert.deepEqual(parseCronometerDateToCalendarDate('Tomorrow', refNow), {
      year: 2026,
      month: 12,
      day: 24,
    });
    assert.deepEqual(parseCronometerDateToCalendarDate('Dec 2, 2027', refNow), {
      year: 2027,
      month: 12,
      day: 2,
    });
    assert.deepEqual(parseCronometerDateToCalendarDate('2 December 2027', refNow), {
      year: 2027,
      month: 12,
      day: 2,
    });
    assert.deepEqual(parseCronometerDateToCalendarDate('2027-12-02', refNow), {
      year: 2027,
      month: 12,
      day: 2,
    });

    // 3. GWT DatePicker month header parsing & minimal click path math
    assert.deepEqual(parseGwtDatePickerMonthLabel('2026 Dec'), { year: 2026, month: 12 });
    assert.deepEqual(parseGwtDatePickerMonthLabel('December 2027'), { year: 2027, month: 12 });
    assert.deepEqual(parseGwtDatePickerMonthLabel('2027-01'), { year: 2027, month: 1 });
    assert.equal(parseGwtDatePickerMonthLabel('invalid'), null);

    // Exactly +1 year ahead = 1 year click, 0 month clicks
    assert.deepEqual(computeMonthNavSteps({ year: 2026, month: 12 }, { year: 2027, month: 12 }), {
      yearClicks: 1,
      monthClicks: 0,
    });
    // +11 months optimizes to +1 year, -1 month (2 clicks instead of 11)
    assert.deepEqual(computeMonthNavSteps({ year: 2026, month: 12 }, { year: 2027, month: 11 }), {
      yearClicks: 1,
      monthClicks: -1,
    });
    // -11 months optimizes to -1 year, +1 month (2 clicks instead of 11)
    assert.deepEqual(computeMonthNavSteps({ year: 2027, month: 11 }, { year: 2026, month: 12 }), {
      yearClicks: -1,
      monthClicks: 1,
    });
    // Dec 2026 -> Jan 2027 is just +1 month
    assert.deepEqual(computeMonthNavSteps({ year: 2026, month: 12 }, { year: 2027, month: 1 }), {
      yearClicks: 0,
      monthClicks: 1,
    });

    // 4. Energy & unit extraction
    assert.deepEqual(extractEnergyAndUnit('142.5 kcal'), { calories: 142.5, calorieType: 'kcal' });
    assert.deepEqual(extractEnergyAndUnit('600 kJ'), { calories: 600, calorieType: 'kJ' });
    assert.deepEqual(extractEnergyAndUnit('245'), { calories: 245, calorieType: 'kcal' });
    assert.deepEqual(extractEnergyAndUnit('-120 kcal'), { calories: -120, calorieType: 'kcal' });

    // 5. Cronometer getDayInfo GWT-RPC request date parsing
    const sampleGetDayInfo =
      '7|0|8|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|getDayInfo|java.lang.String/2004016611|com.cronometer.shared.entries.models.Day/782579793|I|0123456789abcdef0123456789abcdef|1|2|3|4|3|5|6|7|8|6|2|12|2027|123456|';
    assert.deepEqual(parseGetDayInfoDateFromRpcBody(sampleGetDayInfo), {
      year: 2027,
      month: 12,
      day: 2,
    });

    // 5b. DOM poll must NOT finish early when GWT synchronously clears rows to 0 before getDayInfo returns
    assert.equal(
      shouldFinishDomPollEarly({
        dateMatchesTarget: true,
        msSinceDateMatched: 150,
        currentFoodRowCount: 0,
        currentFoodSignature: '0||',
        beforeFoodSignature: '5|Oats|Milk',
      }),
      false
    );
    // Cached non-empty day already rendered in DOM finishes immediately
    assert.equal(
      shouldFinishDomPollEarly({
        dateMatchesTarget: true,
        msSinceDateMatched: 100,
        currentFoodRowCount: 3,
        currentFoodSignature: '3|Banana|Yogurt',
        beforeFoodSignature: '5|Oats|Milk',
      }),
      true
    );
    // Genuinely empty cached day finishes only after the generous empty-day quiet window
    assert.equal(
      shouldFinishDomPollEarly({
        dateMatchesTarget: true,
        msSinceDateMatched: 1600,
        currentFoodRowCount: 0,
        currentFoodSignature: '0||',
        beforeFoodSignature: '5|Oats|Milk',
      }),
      true
    );
    // When getDayInfo RPC is actively in flight, never resolve early with 0 rows even after emptyWait
    assert.equal(
      shouldFinishDomPollEarly({
        dateMatchesTarget: true,
        msSinceDateMatched: 2200,
        currentFoodRowCount: 0,
        currentFoodSignature: '0||',
        beforeFoodSignature: '5|Oats|Milk',
        rpcInFlight: true,
      }),
      false
    );

    // 5c. Extension UI mutation filter & stable diary observer root (never .crono-table)
    assert.equal(isExtensionUiElementId('cronometer-wb-day-view'), true);
    assert.equal(isExtensionUiElementId('cronometer-sc-sidebar'), true);
    assert.equal(isExtensionUiElementId('cronometerApp'), false);

    const extRootNode = { nodeType: 1, id: 'cronometer-wb-calendar', parentNode: null };
    const extChildText = { nodeType: 3, parentNode: extRootNode };
    const appRootNode = { nodeType: 1, id: 'cronometerApp', parentNode: null };
    const appRowNode = { nodeType: 1, id: '', parentNode: appRootNode };
    assert.equal(isNodeInsideExtensionUi(extChildText as unknown as Node), true);
    assert.equal(isNodeInsideExtensionUi(appRowNode as unknown as Node), false);

    const fakeAppRoot = { id: 'cronometerApp' } as unknown as HTMLElement;
    const fakeDoc = {
      querySelector: (selector: string) =>
        selector.includes('#cronometerApp') && !selector.includes('.crono-table') ? fakeAppRoot : null,
      body: { id: 'body' } as unknown as HTMLElement,
      documentElement: { id: 'html' } as unknown as HTMLElement,
    } as unknown as Document;
    assert.equal(findStableDiaryObserverRoot(fakeDoc), fakeAppRoot);

    const gwtDayCell = {
      tagName: 'DIV',
      closest: (sel: string) => (sel.includes('.datePickerDay') ? {} : null),
      getAttribute: () => null,
    } as unknown as Element;
    const gwtHiddenInput = {
      tagName: 'INPUT',
      closest: () => null,
      getAttribute: (attr: string) => (attr === 'aria-hidden' ? 'true' : null),
    } as unknown as Element;
    const normalFilterInput = {
      tagName: 'INPUT',
      closest: () => null,
      getAttribute: () => null,
    } as unknown as Element;
    assert.equal(isGwtDatePickerFocusTrap(gwtDayCell), true);
    assert.equal(isGwtDatePickerFocusTrap(gwtHiddenInput), true);
    assert.equal(isGwtDatePickerFocusTrap(normalFilterInput), false);
    assert.equal(isGwtDatePickerFocusTrap(null), false);

    // 5d. Cronometer Note, Exercise, Food, and Biometric row classification + calorie unit normalization
    assert.equal(
      classifyDiaryRow(
        '<td class="diary-time"><div>07:00 </div></td><td><div class="gwt-HTML"><i class="icon-notes"></i></div></td><td><div class="gwt-HTML">Wednesday</div></td>',
        'even-row'
      ),
      'note'
    );
    assert.equal(
      classifyDiaryRow(
        '<td class="diary-time"><div>22:00 </div></td><td><div class="gwt-HTML"><i class="icon-exercise"><i></i></i></div></td><td><div class="gwt-HTML">General Walking, Light</div></td><td><div>30</div></td><td><div>minutes</div></td><td class="exercise fw-bold"><div>-61.8</div></td><td><div>kcal</div></td>',
        ''
      ),
      'exercise'
    );
    assert.equal(
      classifyDiaryRow('<td><i class="icon-add-biometric"></i></td><td>Weight</td>', ''),
      'biometric'
    );
    assert.equal(
      classifyDiaryRow('<td><div>08:15</div></td><td><div>Banana, Fresh</div></td>', ''),
      'food'
    );
    assert.equal(normalizeCalorieUnitLabel('kcal'), 'kcal');
    assert.equal(normalizeCalorieUnitLabel('kJ'), 'kJ');
    assert.equal(normalizeCalorieUnitLabel(''), '');

    // 6. Day View formatting, filtering, sorting (including inline notes & exercise), and CSS rules
    assert.equal(formatFullDisplayDate({ year: 2027, month: 12, day: 2 }), 'Thursday, 2 December 2027');
    assert.equal(formatCompactMetric(1485), '1,485');
    assert.equal(formatCompactMetric(12.5), '12.5');
    assert.equal(formatCompactMetric(12.04), '12');

    const sampleFoods: DayFoodItem[] = [
      { kind: 'note', meal: 'Breakfast', time: '07:00', name: 'Wednesday', weight: null, weightType: '', calories: null, calorieType: '' },
      { kind: 'food', meal: 'Lunch', time: '13:00', name: 'Waitrose Organic Oats', weight: 60, weightType: 'g', calories: 225, calorieType: 'kcal' },
      { kind: 'food', meal: 'Breakfast', time: '08:15', name: 'Banana, Fresh', weight: 120, weightType: 'g', calories: 107, calorieType: 'kcal' },
      { kind: 'exercise', meal: 'Dinner', time: '22:00', name: 'General Walking, Light', weight: 30, weightType: 'minutes', calories: -61.8, calorieType: 'kcal' },
      { kind: 'food', meal: 'Dinner', time: '', name: 'Almond Milk', weight: 250, weightType: 'ml', calories: 33, calorieType: 'kcal' },
    ];
    assert.equal(filterDayFoodItems(sampleFoods, 'oats').length, 1);
    assert.equal(filterDayFoodItems(sampleFoods, 'ml').length, 1);
    assert.equal(filterDayFoodItems(sampleFoods, 'note').length, 1);
    assert.equal(filterDayFoodItems(sampleFoods, 'exercise').length, 1);
    assert.equal(filterDayFoodItems(sampleFoods, '').length, 5);

    // Notes (null calories) always stay at the bottom when sorting by calories asc or desc
    const byCalDesc = sortDayFoodItems(sampleFoods, 'calories', 'desc');
    assert.deepEqual(
      byCalDesc.map((f) => f.name),
      ['Waitrose Organic Oats', 'Banana, Fresh', 'Almond Milk', 'General Walking, Light', 'Wednesday']
    );
    const byCalAsc = sortDayFoodItems(sampleFoods, 'calories', 'asc');
    assert.deepEqual(
      byCalAsc.map((f) => f.name),
      ['General Walking, Light', 'Almond Milk', 'Banana, Fresh', 'Waitrose Organic Oats', 'Wednesday']
    );
    const byTimeAsc = sortDayFoodItems(sampleFoods, 'time', 'asc');
    assert.deepEqual(
      byTimeAsc.map((f) => f.name),
      ['Wednesday', 'Banana, Fresh', 'Waitrose Organic Oats', 'General Walking, Light', 'Almond Milk']
    );

    const dayViewCss = buildDayViewCss();
    assert.ok(dayViewCss.includes('font-variant-numeric: tabular-nums;'));
    assert.ok(dayViewCss.includes('user-select: text;'));
    assert.equal(dayViewCss.includes('user-select: none'), false);
    assert.ok(dayViewCss.includes('flex-shrink: 0;'));
    assert.equal(dayViewCss.includes('position: sticky;'), false);
    assert.equal(dayViewCss.includes('width: max-content;'), false);
    assert.ok(dayViewCss.includes('overflow-x: auto;'));
    assert.ok(dayViewCss.includes('overflow-x: hidden;'));
    assert.ok(dayViewCss.includes('--dv-group-bg: #dcfce7;'));
    assert.ok(dayViewCss.includes('--dv-note-bg: #fef9c3;'));
    assert.ok(dayViewCss.includes('--dv-exercise-bg: #ecfdf5;'));
    assert.ok(dayViewCss.includes('.sc-dv-col-resizer'));
    assert.ok(dayViewCss.includes('.sc-dv-summary-grid'));
    assert.equal(computeTotalTableWidth(createDefaultDayViewColumnWidths()), 870);

    // 7. Column labels and Generate Summary parity (drinks exclusion, endings/mappings, kcal/g, macros, saturated fat)
    assert.equal(DAY_VIEW_COLUMN_BOUNDS.time.label, 'Time');
    assert.equal(DAY_VIEW_COLUMN_BOUNDS.name.label, 'Food Name');
    assert.equal(DAY_VIEW_COLUMN_BOUNDS.weight.label, 'Amount');
    assert.equal(DAY_VIEW_COLUMN_BOUNDS.weightType.label, 'Amount Unit');
    assert.equal(DAY_VIEW_COLUMN_BOUNDS.calories.label, 'Calories');
    assert.equal(DAY_VIEW_COLUMN_BOUNDS.calorieType.label, 'Calories Unit');

    const daySummary = computeDayViewSummary({
      items: [
        { kind: 'note', meal: 'Group 1', time: '07:00', name: 'Wednesday', weight: null, weightType: '', calories: null, calorieType: '' },
        { kind: 'food', meal: 'Group 1', time: '08:00', name: 'Oats, Raw', weight: 100, weightType: 'g', calories: 380, calorieType: 'kcal' },
        { kind: 'food', meal: 'Group 1', time: '08:30', name: 'Coffee, Black', weight: 600, weightType: 'g', calories: 6, calorieType: 'kcal' },
        { kind: 'food', meal: 'Group 1', time: '09:00', name: 'Negative Adjustment', weight: 20, weightType: 'g', calories: 40, calorieType: 'kcal' },
        { kind: 'exercise', meal: 'Group 1', time: '15:00', name: 'General Walking, Light', weight: 60, weightType: 'minutes', calories: -126.7, calorieType: 'kcal' },
      ],
      drinks: ['Coffee'],
      mappings: { 'Coffee, Black': 'Coffee' },
      endings: [', Raw'],
      macros: {
        fatPercent: '24%',
        carbsPercent: '52%',
        proteinPercent: '24%',
        saturatedFat: '11.4g',
      },
      calorieType: 'kcal',
    });
    assert.equal(daySummary.foodCount, 3);
    assert.equal(daySummary.exerciseCount, 1);
    assert.equal(daySummary.noteCount, 1);
    assert.equal(daySummary.excludedDrinkCount, 1);
    assert.equal(daySummary.weightEaten, 80); // 100g Oats - 20g Negative Adj (600g Coffee excluded)
    assert.equal(daySummary.caloriesEaten, 346); // 380 + 6 - 40
    assert.equal(daySummary.kcalPerG, (346 / 80).toFixed(1)); // '4.3'
    assert.equal(daySummary.totalExercise, 126.7);
    assert.equal(Math.round((daySummary.netCalories) * 10) / 10, 219.3);
    assert.equal(daySummary.macros.fatPercent, '24%');
    assert.equal(daySummary.macros.carbsPercent, '52%');
    assert.equal(daySummary.macros.proteinPercent, '24%');
    assert.equal(daySummary.macros.saturatedFat, '11.4g');
  });

  await test('Clockie H2 Bridge v1.8/v1.7 negotiates versions, validates paths, parses capabilities, and handles SESSION_EXPIRED / CONFLICT / UNSUPPORTED_VERSION / ORIGIN_NOT_AUTHORIZED', async () => {
    assert.equal(H2_PROTOCOL_VERSION, '1.8');
    assert.deepEqual([...H2_SUPPORTED_VERSIONS], ['1.8', '1.7']);
    assert.deepEqual(
      normalizeH2Capabilities({ listFolder: true, save: true, maxPayloadBytes: 33554432, ignored: 'x' }),
      { listFolder: true, save: true, maxPayloadBytes: 33554432 }
    );
    assert.deepEqual(normalizeH2Capabilities(['stat', 'read']), { stat: true, read: true });
    // 1. Pure helpers: cloud drive filtering & default-on rule
    const drives = {
      pcloud: { connected: true, visible: true },
      gdrive: { connected: false, visible: true },
      dropbox: { connected: true, visible: true },
      local: { connected: true, visible: true },
    };
    assert.deepEqual(getConnectedCloudDrives(drives), ['pcloud', 'dropbox']);
    assert.deepEqual(getConnectedCloudDrives({ local: { connected: true } }), []);

    // When no cloud drives available -> disabled & forced false
    assert.deepEqual(resolveCloudDriveEnabledState([], null), {
      canUseCloudDrive: false,
      effectiveUseCloudDrive: false,
    });
    assert.deepEqual(resolveCloudDriveEnabledState([], true), {
      canUseCloudDrive: false,
      effectiveUseCloudDrive: false,
    });
    // When >= 1 cloud drive available & no explicit choice -> enabled & defaults to true
    assert.deepEqual(resolveCloudDriveEnabledState(['pcloud'], null), {
      canUseCloudDrive: true,
      effectiveUseCloudDrive: true,
    });
    // Explicit user override is respected when connected
    assert.deepEqual(resolveCloudDriveEnabledState(['pcloud'], false), {
      canUseCloudDrive: true,
      effectiveUseCloudDrive: false,
    });

    // 2. Path normalization & H2 security rules
    assert.equal(
      normalizeCloudRelativePath(' /CronometerHelper\\preferences.json '),
      DEFAULT_CLOUD_PREFS_PATH
    );
    assert.equal(extractParentFolderPath('CronometerHelper/preferences.json'), 'CronometerHelper');
    assert.equal(extractParentFolderPath('preferences.json'), '');
    assert.equal(normalizeCloudFolderPath(' /Backups\\Cronometer/ '), 'Backups/Cronometer');
    assert.equal(normalizeCloudFolderPath(' / '), '');
    assert.equal(joinCloudPath('Backups/2026', 'prefs.json'), 'Backups/2026/prefs.json');
    assert.equal(joinCloudPath('', 'prefs.json'), 'prefs.json');
    assert.deepEqual(splitCloudFilePath('CronometerHelper/sub/my-prefs.json'), {
      folderPath: 'CronometerHelper/sub',
      fileName: 'my-prefs.json',
    });
    assert.deepEqual(splitCloudFilePath('preferences.json'), {
      folderPath: '',
      fileName: 'preferences.json',
    });
    assert.equal(ensureJsonFileName('backup-2026'), 'backup-2026.json');
    assert.equal(ensureJsonFileName('backup-2026.JSON'), 'backup-2026.JSON');
    assert.throws(() => ensureJsonFileName('nested/file.json'), ValidationError);
    assert.throws(() => normalizeCloudRelativePath('../secret.json'), ValidationError);
    assert.throws(() => normalizeCloudRelativePath('my-crypto-vault/prefs.json'), ValidationError);
    assert.throws(() => normalizeCloudRelativePath('   '), ValidationError);

    // 2b. Verify v1.7 H2_LIST_FOLDER_RES response parsing
    const parsedListing = parseH2ListFolderResponse('pcloud', 'CronometerHelper', {
      basePath: 'CronometerHelper',
      baseFolderId: 'fld_root_1',
      rootName: 'pCloud',
      folders: [
        {
          itemType: 'folder',
          name: 'Archive',
          relativePath: 'CronometerHelper/Archive',
          parentRelativePath: 'CronometerHelper',
          folderId: 'fld_2',
          parentFolderId: 'fld_root_1',
          childrenLoaded: false,
          modifiedMs: 1734890000000,
        },
      ],
      files: [
        {
          itemType: 'file',
          name: 'preferences.json',
          relativePath: 'CronometerHelper/preferences.json',
          parentRelativePath: 'CronometerHelper',
          fileId: 'fil_9',
          parentFolderId: 'fld_root_1',
          mimeType: 'application/json',
          contentType: 'application/json',
          encoding: 'utf-8',
          revision: 'rev-7',
          sizeBytes: 2048,
          modifiedMs: 1734891000000,
        },
      ],
    });
    assert.equal(parsedListing.folders.length, 1);
    assert.equal(parsedListing.folders[0].folderId, 'fld_2');
    assert.equal(parsedListing.files.length, 1);
    assert.equal(parsedListing.files[0].fileId, 'fil_9');
    assert.equal(parsedListing.files[0].revision, 'rev-7');
    assert.equal(parsedListing.files[0].sizeBytes, 2048);

    const env = buildH2RequestEnvelope('H2_READ_FILE_REQ', 'req-1', { provider: 'pcloud' }, 'sess-1');
    assert.equal(env.protocol, H2_PROTOCOL);
    assert.equal(env.protocolVersion, '1.8');
    assert.equal(env.sessionId, 'sess-1');
    const customVerEnv = buildH2RequestEnvelope(
      'H2_READ_FILE_REQ',
      'req-2',
      { provider: 'pcloud' },
      'sess-1',
      '1.7'
    );
    assert.equal(customVerEnv.protocolVersion, '1.7');

    // 3. Mock Chrome runtime verifying H2_CONNECT_REQ v1.7, negotiatedVersion stamping, SESSION_EXPIRED single reconnect, and CONFLICT
    const sessionStore: Record<string, unknown> = {};
    const sentMessages: Array<{ extId: string; msg: Record<string, unknown> }> = [];
    let connectCount = 0;
    let expireNextRead = true;

    const mockChrome: ChromeApiLike = {
      runtime: {
        id: 'abcdefghijklmnopabcdefghijklmnop',
        getURL: (p: string) => p,
        onMessage: { addListener: () => undefined, removeListener: () => undefined },
        onInstalled: { addListener: () => undefined },
        sendMessage(
          arg1: unknown,
          arg2?: unknown,
          arg3?: (res: unknown) => void
        ): void {
          const extId = String(arg1);
          const msg = arg2 as Record<string, unknown>;
          const cb = arg3!;
          sentMessages.push({ extId, msg });

          if (msg.type === 'H2_CONNECT_REQ') {
            connectCount += 1;
            cb({
              success: true,
              sessionId: `sess_${connectCount}`,
              negotiatedVersion: connectCount === 1 ? '1.7' : '1.7',
              supportedVersions: ['1.8', '1.7'],
              accessMode: 'readwrite',
              drives: { pcloud: { connected: true, visible: true } },
              capabilities: {
                listFolder: true,
                statFile: true,
                save: true,
                createFolders: true,
                launchedDrivePaths: true,
                maxPayloadBytes: 33554432,
              },
            });
            return;
          }
          if (msg.type === 'H2_READ_FILE_REQ') {
            if (expireNextRead) {
              expireNextRead = false;
              cb({ success: false, reasonCode: 'SESSION_EXPIRED', error: 'Session expired' });
              return;
            }
            cb({
              success: true,
              content: '{"preferences":{"theme":"dark"}}',
              revision: 'rev-42',
            });
            return;
          }
          if (msg.type === 'H2_LIST_FOLDER_REQ') {
            cb({
              success: true,
              provider: msg.provider,
              basePath: msg.basePath ?? '',
              baseFolderId: 'fld_1',
              rootName: 'pCloud',
              rootFolderId: '0',
              folders: [
                {
                  itemType: 'folder',
                  name: 'CronometerHelper',
                  relativePath: 'CronometerHelper',
                  parentRelativePath: '',
                  folderId: 'fld_2',
                  parentFolderId: '0',
                  childrenLoaded: false,
                  modifiedMs: 1734890000000,
                },
              ],
              files: [
                {
                  itemType: 'file',
                  name: 'preferences.json',
                  relativePath: 'CronometerHelper/preferences.json',
                  parentRelativePath: 'CronometerHelper',
                  fileId: 'fil_1',
                  parentFolderId: 'fld_2',
                  mimeType: 'application/json',
                  revision: 'rev-42',
                  sizeBytes: 1024,
                  modifiedMs: 1734890500000,
                },
              ],
            });
            return;
          }
          if (msg.type === 'H2_CREATE_FOLDER_REQ') {
            cb({
              success: true,
              created: true,
              provider: msg.provider,
              folderId: 'fld_new',
              folderName: 'Backups',
              relativePath: msg.relativePath,
              parentRelativePath: 'CronometerHelper',
            });
            return;
          }
          if (msg.type === 'H2_SAVE_FILE_REQ') {
            if (msg.expectedRevision === 'stale-rev') {
              cb({
                success: false,
                reasonCode: 'CONFLICT',
                currentRevision: 'rev-99',
                error: 'Revision mismatch',
              });
              return;
            }
            cb({ success: true, revision: 'rev-100' });
            return;
          }
          cb({ success: true });
        },
      },
      storage: {
        local: {
          get: (_k, cb) => cb({}),
          set: (_i, cb) => cb?.(),
          remove: (_k, cb) => cb?.(),
        },
        session: {
          get: (_k, cb) => cb({ ...sessionStore }),
          set: (items, cb) => {
            Object.assign(sessionStore, items);
            cb?.();
          },
          remove: (keys, cb) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) delete sessionStore[k];
            cb?.();
          },
        },
        onChanged: { addListener: () => undefined, removeListener: () => undefined },
      },
    };

    const client = new H2ExtensionBridgeClient(mockChrome);
    const status = await client.getStatus();
    assert.equal(status.connected, true);
    assert.equal(status.negotiatedVersion, '1.7');
    assert.deepEqual(status.supportedVersions, ['1.8', '1.7']);
    assert.equal(status.capabilities.listFolder, true);
    assert.equal(status.capabilities.launchedDrivePaths, true);
    assert.equal(status.capabilities.maxPayloadBytes, 33554432);
    assert.equal(status.extensionOrigin, 'chrome-extension://abcdefghijklmnopabcdefghijklmnop');
    assert.deepEqual(status.connectedCloudDrives, ['pcloud']);
    assert.equal(sentMessages[0].extId, CLOCKIE_H2_EXTENSION_ID);
    assert.equal(sentMessages[0].msg.protocolVersion, '1.8');
    assert.deepEqual(sentMessages[0].msg.supportedVersions, ['1.8', '1.7']);
    assert.equal(sessionStore.h2_bridge_session_id, 'sess_1');
    assert.equal(sessionStore.h2_bridge_negotiated_version, '1.7');

    // Read triggers SESSION_EXPIRED -> auto reconnect -> succeeds on retry
    const readRes = await client.readTextFile('pcloud', 'CronometerHelper/preferences.json');
    assert.equal(readRes.revision, 'rev-42');
    assert.equal(connectCount, 2);
    assert.equal(sessionStore.h2_bridge_session_id, 'sess_2');
    assert.equal(sessionStore.h2_bridge_negotiated_version, '1.7');

    // Simulate MV3 service-worker wake hydrating persisted sessionId + negotiatedVersion
    sessionStore.h2_bridge_negotiated_version = '1.8';
    const wokenClient = new H2ExtensionBridgeClient(mockChrome);
    await wokenClient.listFolder('pcloud', '');
    const wokenMsg = sentMessages[sentMessages.length - 1].msg;
    assert.equal(wokenMsg.type, 'H2_LIST_FOLDER_REQ');
    assert.equal(wokenMsg.sessionId, 'sess_2');
    assert.equal(wokenMsg.protocolVersion, '1.8');
    sessionStore.h2_bridge_negotiated_version = '1.7';
    wokenClient.dispose();

    // Save with stale expectedRevision surfaces H2BridgeError with CONFLICT metadata
    let conflictErr: unknown = null;
    try {
      await client.saveTextFile('pcloud', 'CronometerHelper/preferences.json', '{}', {
        expectedRevision: 'stale-rev',
      });
    } catch (err) {
      conflictErr = err;
    }
    assert.ok(conflictErr instanceof H2BridgeError);
    assert.equal(conflictErr.reasonCode, 'CONFLICT');
    assert.equal(conflictErr.currentRevision, 'rev-99');

    // Save with valid revision succeeds after ensuring parent folder exists
    const saveRes = await client.saveTextFile('pcloud', 'CronometerHelper/preferences.json', '{}', {
      expectedRevision: 'rev-99',
    });
    assert.equal(saveRes.revision, 'rev-100');

    // List folder and create folder via H2_LIST_FOLDER_REQ / H2_CREATE_FOLDER_REQ
    const listRes = await client.listFolder('pcloud', '');
    assert.equal(listRes.folders.length, 1);
    assert.equal(listRes.folders[0].relativePath, 'CronometerHelper');
    assert.equal(listRes.files[0].fileId, 'fil_1');
    const createRes = await client.createFolder('pcloud', 'CronometerHelper/Backups');
    assert.equal(createRes.created, true);
    assert.equal(createRes.folderId, 'fld_new');
    assert.equal(createRes.relativePath, 'CronometerHelper/Backups');

    // 4. ORIGIN_NOT_AUTHORIZED returns disconnected status preserving extensionOrigin
    const unauthChrome: ChromeApiLike = {
      ...mockChrome,
      runtime: {
        ...mockChrome.runtime!,
        sendMessage(_extId: unknown, _msg: unknown, cb?: (res: unknown) => void): void {
          cb?.({
            success: false,
            reasonCode: 'ORIGIN_NOT_AUTHORIZED',
            error: 'Origin not in allowlist',
          });
        },
      },
    };
    const unauthClient = new H2ExtensionBridgeClient(unauthChrome);
    const unauthStatus = await unauthClient.getStatus();
    assert.equal(unauthStatus.connected, false);
    assert.equal(unauthStatus.reasonCode, 'ORIGIN_NOT_AUTHORIZED');
    assert.equal(
      unauthStatus.extensionOrigin,
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
    );

    // 5. UNSUPPORTED_VERSION preserves supportedVersions from Clockie H2 error payload
    const unsupportedChrome: ChromeApiLike = {
      ...mockChrome,
      runtime: {
        ...mockChrome.runtime!,
        sendMessage(_extId: unknown, _msg: unknown, cb?: (res: unknown) => void): void {
          cb?.({
            success: false,
            reasonCode: 'UNSUPPORTED_VERSION',
            supportedVersions: ['2.0'],
            error: 'Protocol version not supported',
          });
        },
      },
    };
    const unsupportedClient = new H2ExtensionBridgeClient(unsupportedChrome);
    const unsupportedStatus = await unsupportedClient.getStatus();
    assert.equal(unsupportedStatus.connected, false);
    assert.equal(unsupportedStatus.reasonCode, 'UNSUPPORTED_VERSION');
    assert.deepEqual(unsupportedStatus.supportedVersions, ['2.0']);

    client.dispose();
    unauthClient.dispose();
    unsupportedClient.dispose();
  });

  await test('API Watcher classifies Cronometer traces, redacts auth tokens, and updates learned API profiles', () => {
    let profiles = createDefaultApiProfiles();
    assert.equal(
      buildFoodSearchUrl(profiles.foodSearch, 7862, 'Curry Powder'),
      'https://cronometer.com/api/v3/user/7862/food-search/string?query=Curry+Powder&maxResults=50&sources=All&categoryId=0&selectedTab=ALL&type=All'
    );
    assert.equal(buildFoodDataUrl(profiles.foodData, 78973032), 'https://cronometer.com/api/v3/food/78973032');

    // Simulate Cronometer upgrading Food Search to /api/v4 with param "q"
    const searchTrace = {
      id: 't1',
      timestamp: '2026-12-22T17:00:00.000Z',
      transport: 'fetch' as const,
      method: 'GET',
      url: 'https://cronometer.com/api/v4/user/7862/food-search/string?q=Salt&maxResults=40&sources=All',
      status: 200,
      requestHeaders: { accept: 'application/json', authorization: 'Bearer secret-token' },
      responsePreview: '[{"id":450486,"name":"Salt","source":"NCCDB"}]',
    };
    assert.equal(classifyCronometerTrace(searchTrace), 'foodSearch');
    const redactedSearch = redactTrace(searchTrace);
    assert.equal('authorization' in redactedSearch.requestHeaders, false);

    const afterSearch = applyTraceToApiProfiles(profiles, searchTrace, 'foodSearch');
    assert.equal(afterSearch.updated, true);
    assert.equal(afterSearch.matchedKind, 'foodSearch');
    profiles = afterSearch.nextProfiles;
    assert.equal(
      buildFoodSearchUrl(profiles.foodSearch, 1234, 'Butter'),
      'https://cronometer.com/api/v4/user/1234/food-search/string?q=Butter&maxResults=40&sources=All'
    );

    // Simulate Food Data upgrade to /api/v4/food/{foodId}
    const foodTrace = {
      id: 't2',
      timestamp: '2026-12-22T17:01:00.000Z',
      transport: 'fetch' as const,
      method: 'GET',
      url: 'https://cronometer.com/api/v4/food/78973032',
      status: 200,
      requestHeaders: { accept: 'application/json' },
      responsePreview: '{"id":78973032,"name":"Black Pepper","measures":[],"nutrients":[]}',
    };
    assert.equal(classifyCronometerTrace(foodTrace), 'foodData');
    // Targeted foodData watcher ignores unrelated search trace
    assert.equal(applyTraceToApiProfiles(profiles, searchTrace, 'foodData').updated, false);
    const afterFood = applyTraceToApiProfiles(profiles, foodTrace, 'foodData');
    assert.equal(afterFood.updated, true);
    profiles = afterFood.nextProfiles;
    assert.equal(buildFoodDataUrl(profiles.foodData, 999), 'https://cronometer.com/api/v4/food/999');

    // Simulate GWT-RPC updateDiary with rotated permutation and class hash, verifying authToken redaction
    const rawRpcBody =
      '7|0|13|https://cronometer.com/cronometer/|ABCDEF0123456789ABCDEF0123456789|com.cronometer.shared.rpc.CronometerService|updateDiary|java.lang.String/2004016611|I|java.util.List|baaf71e013d4cfe6e45a62ad5b25ebee|java.util.Collections$SingletonList/1586180994|com.cronometer.shared.entries.changes.AddEntryChange/9999999999|com.cronometer.shared.entries.models.Serving/8888888888|com.cronometer.shared.entries.models.Day/782579793|com.cronometer.shared.entries.models.Time/1552252503|1|2|3|4|3|5|6|7|8|7862|9|10|1|1|11|12|24|12|2026|1|1|0|65537|13|12|7|0|0|1|450538|A|997118|0|';
    assert.equal(extractGwtRpcMethodName(rawRpcBody), 'updateDiary');
    const redactedRpc = redactGwtRpcBody(rawRpcBody);
    assert.equal(redactedRpc.includes('baaf71e013d4cfe6e45a62ad5b25ebee'), false);
    assert.ok(redactedRpc.includes('<REDACTED_AUTH_TOKEN>'));

    const addTrace = {
      id: 't3',
      timestamp: '2026-12-22T17:02:00.000Z',
      transport: 'xhr' as const,
      method: 'POST',
      url: 'https://cronometer.com/cronometer/app',
      status: 200,
      requestHeaders: {
        'x-gwt-permutation': 'AAAABBBBCCCCDDDDEEEEFFFF00001111',
        'x-gwt-module-base': 'https://cronometer.com/cronometer/',
      },
      requestBody: rawRpcBody,
      responsePreview: '//OK[1,["ok"],0,7]',
    };
    const afterAdd = applyTraceToApiProfiles(profiles, addTrace, 'addServing');
    assert.equal(afterAdd.updated, true);
    profiles = afterAdd.nextProfiles;
    assert.equal(profiles.addServing.gwtStrongName, 'ABCDEF0123456789ABCDEF0123456789');
    assert.equal(profiles.addServing.gwtPermutation, 'AAAABBBBCCCCDDDDEEEEFFFF00001111');
    assert.equal(
      profiles.addServing.servingType,
      'com.cronometer.shared.entries.models.Serving/8888888888'
    );
    assert.equal(
      profiles.addServing.sampleBodyRedacted?.includes('baaf71e013d4cfe6e45a62ad5b25ebee'),
      false
    );

    // Simulate getDayInfo RPC capture via Watch All (matching Cronometer's live day fetch)
    const dayRpcBody =
      '7|0|8|https://cronometer.com/cronometer/|ABCDEF0123456789ABCDEF0123456789|com.cronometer.shared.rpc.CronometerService|getDayInfo|java.lang.String/2004016611|com.cronometer.shared.entries.models.Day/782579793|I|baaf71e013d4cfe6e45a62ad5b25ebee|1|2|3|4|3|5|6|7|8|6|2|12|2027|7862|';
    const dayTrace = {
      id: 't4',
      timestamp: '2026-12-22T17:03:00.000Z',
      transport: 'xhr' as const,
      method: 'POST',
      url: 'https://cronometer.com/cronometer/app',
      status: 200,
      requestHeaders: { 'x-gwt-permutation': 'AAAABBBBCCCCDDDDEEEEFFFF00001111' },
      requestBody: dayRpcBody,
      responsePreview: '//OK[...]',
    };
    assert.equal(classifyCronometerTrace(dayTrace), 'dayData');
    const afterDay = applyTraceToApiProfiles(profiles, dayTrace, 'all');
    assert.equal(afterDay.updated, true);
    assert.equal(afterDay.nextProfiles.dayData.rpcMethod, 'getDayInfo');
    assert.equal(
      afterDay.nextProfiles.dayData.sampleBodyRedacted?.includes('baaf71e013d4cfe6e45a62ad5b25ebee'),
      false
    );

    // Verify mergeStoredApiProfiles round-trips cleanly
    const merged = mergeStoredApiProfiles(afterDay.nextProfiles);
    assert.equal(merged.foodSearch.queryParam, 'q');
    assert.equal(merged.recentCaptures.length, 4);
  });

  await test('manifest.json keeps pinned RSA-2048 key, MAIN-world RPC sniffer, and matches APP_VERSION', () => {
    const manifestPath = path.resolve(process.cwd(), 'extension/manifest.json');
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      version: string;
      version_name: string;
      key?: string;
      background?: { type?: string };
      content_scripts?: Array<{ js?: string[]; world?: string; run_at?: string }>;
    };

    assert.equal(parsed.version_name, APP_VERSION);
    assert.equal(parsed.version, MANIFEST_VERSION);
    assert.equal(parsed.background?.type, 'module');
    assert.ok(parsed.key && parsed.key.startsWith('MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'));
    assert.ok(
      parsed.content_scripts?.some(
        (cs) =>
          cs.world === 'MAIN' &&
          cs.run_at === 'document_start' &&
          cs.js?.includes('cronometer_rpc_sniffer.js')
      ),
      'manifest.json must register cronometer_rpc_sniffer.js in MAIN world at document_start'
    );

    const meta = parseManifestMetadata(raw);
    assert.equal(meta.version, APP_VERSION);
    assert.equal(meta.zipFileName, getExtensionZipFileName(APP_VERSION));
  });

  await test('Day View two-layer icon engine, security sanitizers, search ranking, JSON round-trip, and bundled catalogs work', async () => {
    // 1. Canonical Layer 1 entry-type defaults
    const defaultIcons = createDefaultDayViewIcons();
    assert.equal(defaultIcons.defaults.food.kind, 'lucide');
    assert.equal(defaultIcons.defaults.food.value, 'apple');
    assert.equal(defaultIcons.defaults.food.lightColor, '#16a34a');
    assert.equal(defaultIcons.defaults.exercise.kind, 'lucide');
    assert.equal(defaultIcons.defaults.exercise.value, 'person-walking');
    assert.equal(defaultIcons.defaults.exercise.lightColor, '#15803d');
    assert.equal(defaultIcons.defaults.note.kind, 'lucide');
    assert.equal(defaultIcons.defaults.note.value, 'square-pen');
    assert.equal(defaultIcons.defaults.note.lightColor, '#a16207');
    assert.equal(defaultIcons.rules.length, 0);

    // 2. Two-layer priority resolution (first matching rule wins, respecting target)
    const customIcons = normalizeDayViewIcons({
      defaults: defaultIcons.defaults,
      rules: [
        {
          id: 'r-coffee',
          name: 'Coffee',
          target: 'food',
          pattern: 'coffee|espresso',
          icon: { kind: 'lucide', value: 'coffee', lightColor: '#7c2d12', darkColor: '#fdba74' },
        },
        {
          id: 'r-walk',
          name: 'Walking',
          target: 'exercise',
          pattern: 'walk',
          icon: { kind: 'emoji', value: '🚶' },
        },
        {
          id: 'r-any-note',
          name: 'Weekday Note',
          target: 'any',
          pattern: '^(monday|tuesday|wednesday)$',
          icon: { kind: 'url', value: 'https://cdn.example.com/day.png' },
        },
      ],
    });
    assert.equal(customIcons.rules.length, 3);
    assert.equal(resolveEntryIcon({ kind: 'food', name: 'Flat White Coffee' }, customIcons).value, 'coffee');
    // Rule targeted to 'food' must not override a note mentioning coffee
    assert.equal(resolveEntryIcon({ kind: 'note', name: 'Bought coffee beans' }, customIcons).value, 'square-pen');
    assert.equal(resolveEntryIcon({ kind: 'exercise', name: 'General Walking, Light' }, customIcons).value, '🚶');
    assert.equal(resolveEntryIcon({ kind: 'note', name: 'Wednesday' }, customIcons).kind, 'url');
    assert.equal(resolveEntryIcon({ kind: 'food', name: 'Organic Oats' }, customIcons).value, 'apple');

    // 3. Regex validation & test matcher
    assert.equal(validateIconRegexPattern('coffee|tea').valid, true);
    assert.equal(validateIconRegexPattern('[unclosed').valid, false);
    assert.equal(validateIconRegexPattern('   ').valid, false);
    assert.equal(testIconRegexMatch('^egg', 'Egg, Whole, Raw'), true);
    assert.equal(testIconRegexMatch('^egg', 'Hard-Boiled Egg'), false);

    // 4. URL & SVG boundary sanitization
    assert.equal(sanitizeIconUrl('https://example.com/icon.png'), 'https://example.com/icon.png');
    assert.ok(sanitizeIconUrl('data:image/png;base64,iVBORw0KGgo='));
    assert.equal(sanitizeIconUrl('http://example.com/insecure.png'), null);
    assert.equal(sanitizeIconUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeIconUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), null);
    assert.equal(sanitizeIconUrl('data:text/html;base64,PHNjcmlwdD4='), null);

    const safeSvg = sanitizeLucideInnerSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 2" /><circle cx="14" cy="4" r="1" fill="currentColor" /></svg>'
    );
    assert.ok(safeSvg && safeSvg.includes('fill="currentColor"'));
    assert.equal(sanitizeLucideInnerSvg('<svg><script>alert(1)</script></svg>'), null);
    assert.equal(sanitizeLucideInnerSvg('<svg><path d="M0 0" onload="alert(1)" /></svg>'), null);

    // 5. Inline icon HTML rendering
    const renderedLucide = renderIconSpecHtml(defaultIcons.defaults.exercise, {
      theme: 'light',
      resolveLucideSvg: (name) => BUILTIN_LUCIDE_INNER_SVGS[name] ?? null,
    });
    assert.ok(renderedLucide.includes('color: #15803d'));
    assert.ok(renderedLucide.includes('fill="currentColor"'));

    const renderedUrl = renderIconSpecHtml(
      { kind: 'url', value: 'https://example.com/icon.png' },
      {
        theme: 'light',
        resolveLucideSvg: (name) => BUILTIN_LUCIDE_INNER_SVGS[name] ?? null,
        fallbackSpec: defaultIcons.defaults.food,
      }
    );
    assert.ok(renderedUrl.includes('referrerpolicy="no-referrer"'));
    assert.ok(!renderedUrl.includes('data-sc-icon-fallback-html='));
    assert.ok(renderedUrl.includes('data-sc-icon-fallback-kind='));
    assert.ok(renderedUrl.includes('data-sc-icon-fallback-value='));

    // 6. Multi-token ranked catalog search
    const lucideSearch = filterLucideEntries(
      [
        { name: 'coffee', tags: 'drink caffeine morning', searchText: 'coffee drink caffeine morning', fromCdnOnly: false },
        { name: 'cup-soda', tags: 'drink beverage', searchText: 'cup-soda drink beverage', fromCdnOnly: false },
        { name: 'person-walking', tags: 'walk exercise steps', searchText: 'person-walking walk exercise steps', fromCdnOnly: false },
      ],
      'walk exercise'
    );
    assert.equal(lucideSearch.totalMatches, 1);
    assert.equal(lucideSearch.items[0].name, 'person-walking');

    const emojiSearch = filterEmojiEntries(
      [
        { unicode: '🍎', label: 'red apple', tags: 'fruit food', searchText: '🍎 red apple fruit food' },
        { unicode: '☕', label: 'hot beverage', tags: 'coffee tea drink', searchText: '☕ hot beverage coffee tea drink' },
      ],
      'coffee drink'
    );
    assert.equal(emojiSearch.totalMatches, 1);
    assert.equal(emojiSearch.items[0].unicode, '☕');

    // 7. Unified Preferences JSON export/import round-trip preserves dayViewIcons
    const basePrefs = createDefaultPreferences();
    const withIcons = normalizePreferences({ ...basePrefs, dayViewIcons: customIcons });
    assert.equal(areDayViewIconsEqual(withIcons.dayViewIcons, customIcons), true);
    const snapshot = {
      preferences: withIcons,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    };
    const exported = buildUnifiedPreferencesExport(snapshot, '2026-12-23T12:00:00.000Z');
    const reimported = parseUnifiedPreferencesImport(JSON.stringify(exported), {
      ...snapshot,
      preferences: basePrefs,
    });
    assert.equal(areDayViewIconsEqual(reimported.snapshot.preferences.dayViewIcons, customIcons), true);

    // 8. Verify generated offline Lucide & Emoji JSON catalogs in extension/data/
    const lucidePath = path.resolve(process.cwd(), 'extension/data/lucide-catalog.json');
    const emojiPath = path.resolve(process.cwd(), 'extension/data/emoji-catalog.json');
    assert.equal(fs.existsSync(lucidePath), true, 'extension/data/lucide-catalog.json must exist');
    assert.equal(fs.existsSync(emojiPath), true, 'extension/data/emoji-catalog.json must exist');

    const lucideJson = JSON.parse(fs.readFileSync(lucidePath, 'utf8')) as {
      version: string;
      icons: Array<[string, string, string]>;
    };
    assert.ok(lucideJson.icons.length > 2000, `Expected >2000 Lucide icons, got ${lucideJson.icons.length}`);
    const lucideNames = new Set(lucideJson.icons.map((row) => row[0]));
    assert.equal(lucideNames.has('apple'), true);
    assert.equal(lucideNames.has('person-walking'), true);
    assert.equal(lucideNames.has('square-pen'), true);

    const emojiJson = JSON.parse(fs.readFileSync(emojiPath, 'utf8')) as {
      emojis: Array<[string, string, string]>;
    };
    assert.ok(emojiJson.emojis.length > 1500, `Expected >1500 emojis, got ${emojiJson.emojis.length}`);
    assert.equal(lucideNames.has('vegan'), true, 'Lucide catalog must include vegan icon');

    // 9. Verify public/extension/data/ and BrowserExtensionPackager ZIP output include both catalogs
    const publicLucidePath = path.resolve(process.cwd(), 'public/extension/data/lucide-catalog.json');
    const publicEmojiPath = path.resolve(process.cwd(), 'public/extension/data/emoji-catalog.json');
    assert.equal(fs.existsSync(publicLucidePath), true, 'public/extension/data/lucide-catalog.json must exist');
    assert.equal(fs.existsSync(publicEmojiPath), true, 'public/extension/data/emoji-catalog.json must exist');

    const packager = new BrowserExtensionPackager(async (url) => {
      if (url === '/extension/data/lucide-catalog.json') {
        const text = fs.readFileSync(publicLucidePath, 'utf8');
        return { ok: true, status: 200, text: async () => text, blob: async () => Buffer.from(text) };
      }
      if (url === '/extension/data/emoji-catalog.json') {
        const text = fs.readFileSync(publicEmojiPath, 'utf8');
        return { ok: true, status: 200, text: async () => text, blob: async () => Buffer.from(text) };
      }
      if (url.startsWith('/extension/icons/')) {
        const iconName = url.slice('/extension/icons/'.length);
        const iconPath = path.resolve(process.cwd(), 'public/extension/icons', iconName);
        if (fs.existsSync(iconPath)) {
          const buf = fs.readFileSync(iconPath);
          return { ok: true, status: 200, text: async () => '', blob: async () => new Uint8Array(buf) };
        }
      }
      return { ok: false, status: 404, text: async () => '', blob: async () => new Uint8Array() };
    });
    const packagedBlob = await packager.createZipBlob({ 'manifest.json': '{"manifest_version":3}' });
    const packagedZip = await JSZip.loadAsync(await packagedBlob.arrayBuffer());
    assert.ok(packagedZip.file('data/lucide-catalog.json'), 'Packaged ZIP must include data/lucide-catalog.json');
    assert.ok(packagedZip.file('data/emoji-catalog.json'), 'Packaged ZIP must include data/emoji-catalog.json');
    assert.ok(packagedZip.file('icons/icon16.png'), 'Packaged ZIP must include icons/icon16.png');
    assert.ok(packagedZip.file('icons/icon48.png'), 'Packaged ZIP must include icons/icon48.png');
    assert.ok(packagedZip.file('icons/icon128.png'), 'Packaged ZIP must include icons/icon128.png');
    packager.dispose();

    // Packager must fail loudly if a required catalog asset is missing
    const brokenPackager = new BrowserExtensionPackager(async () => ({
      ok: false,
      status: 404,
      text: async () => '',
      blob: async () => new Uint8Array(),
    }));
    await assert.rejects(
      () => brokenPackager.createZipBlob({ 'manifest.json': '{}' }),
      /Failed to include required extension asset/
    );

    // 10. Verify web_accessible_resources explicitly covers both *.cronometer.com and apex cronometer.com
    const manifestJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'extension/manifest.json'), 'utf8')
    ) as {
      web_accessible_resources?: Array<{ resources?: string[]; matches?: string[] }>;
    };
    const war = manifestJson.web_accessible_resources?.[0];
    assert.ok(war?.resources?.includes('data/lucide-catalog.json'));
    assert.ok(war?.resources?.includes('data/emoji-catalog.json'));
    assert.ok(war?.matches?.includes('https://cronometer.com/*'));
    assert.ok(war?.matches?.includes('https://*.cronometer.com/*'));

    // 11. Verify IconCatalogService records lucideError / emojiError instead of hanging silently on failure
    const stubStorage = {
      get: async () => ({}),
      set: async () => {},
      remove: async () => {},
      loadOrMigrateExclusions: async () => [],
      saveExclusions: async (items: string[]) => items,
      onChange: () => () => {},
      dispose: () => {},
    };
    const stubBus = {
      sendRuntimeMessage: async <Res = unknown>() => ({ success: false }) as Res,
      sendTabMessage: async <Res = unknown>() => null as Res | null,
      queryActiveTab: async () => null,
      openTab: () => {},
      onMessage: () => () => {},
      dispose: () => {},
    };
    const catalogSvc = new IconCatalogService(stubStorage, stubBus);
    await catalogSvc.ensureLucideLoaded();
    await catalogSvc.ensureEmojiLoaded();
    assert.equal(catalogSvc.getStatus().lucideLoaded, false);
    assert.ok(catalogSvc.getStatus().lucideError, 'lucideError must be populated when catalog load fails');
    assert.equal(catalogSvc.getStatus().emojiLoaded, false);
    assert.ok(catalogSvc.getStatus().emojiError, 'emojiError must be populated when catalog load fails');
    catalogSvc.dispose();
  });

  await test('nutrient catalog, preferences normalization, Cronometer Nutrient Targets HTML importer, and unified JSON round-trip', () => {
    // 1. Catalog structure across the 5 groups
    assert.deepEqual(
      NUTRIENT_GROUPS.map((g) => g.id),
      ['carbohydrates', 'lipids', 'vitamins', 'protein', 'minerals']
    );
    assert.equal(NUTRIENT_CATALOG.length, 87);
    assert.equal(new Set(NUTRIENT_CATALOG.map((e) => e.key)).size, 87);
    assert.equal(getNutrientsByGroup('carbohydrates').length, 16);
    assert.equal(getNutrientsByGroup('lipids').length, 14);
    assert.equal(getNutrientsByGroup('vitamins').length, 23);
    assert.equal(getNutrientsByGroup('protein').length, 20);
    assert.equal(getNutrientsByGroup('minerals').length, 14);

    // 2. Unit-aware Cronometer API ID resolution (Vitamin A & Vitamin D)
    const vitA = getNutrientCatalogEntry('vitamin_a')!;
    const vitD = getNutrientCatalogEntry('vitamin_d')!;
    assert.equal(resolveNutrientApiId(vitA, 'µg'), 320);
    assert.equal(resolveNutrientApiId(vitA, 'IU'), 318);
    assert.equal(resolveNutrientApiId(vitD, 'IU'), 324);
    assert.equal(resolveNutrientApiId(vitD, 'µg'), 328);

    // 3. Defaults & normalization safety
    const defaults = createDefaultDayViewNutrients();
    assert.equal(areDayViewNutrientsDefault(defaults), true);
    assert.equal(countEnabledNutrients(defaults), 58);
    assert.equal(countEnabledNutrients(defaults, 'carbohydrates'), 6);
    assert.equal(countEnabledNutrients(defaults, 'lipids'), 10);
    assert.equal(countEnabledNutrients(defaults, 'vitamins'), 13);
    assert.equal(countEnabledNutrients(defaults, 'protein'), 20);
    assert.equal(countEnabledNutrients(defaults, 'minerals'), 9);

    assert.equal(parseOptionalNutrientLimit('-'), null);
    assert.equal(parseOptionalNutrientLimit(''), null);
    assert.equal(parseOptionalNutrientLimit(-5), null);
    assert.equal(parseOptionalNutrientLimit('30.0'), 30);
    assert.equal(parseOptionalNutrientLimit('1,500.5'), 1500.5);

    const normalized = normalizeDayViewNutrients({
      fiber: { enabled: false, rda: '35', max: '120', unit: 'g' },
      vitamin_d: { enabled: true, rda: 25, max: 100, unit: 'ug' },
      iron: { enabled: true, rda: -10, max: 'bad', unit: 'kg' },
    });
    assert.deepEqual(normalized.fiber, { enabled: false, rda: 35, max: 120, unit: 'g' });
    assert.deepEqual(normalized.vitamin_d, { enabled: true, rda: 25, max: 100, unit: 'µg' });
    assert.deepEqual(normalized.iron, { enabled: true, rda: null, max: null, unit: 'mg' });
    assert.equal(areDayViewNutrientsDefault(normalized), false);

    // 4. Parse real Cronometer Nutrient Targets HTML capture
    const notFound = parseCronometerNutrientTargetsHtml('<div>No targets here</div>');
    assert.equal(notFound.found, false);
    assert.equal(notFound.matchedCount, 0);

    const sampleTargetsPath = path.resolve(
      process.cwd(),
      'public/assets/aistudio/Paste_December_23__2026_-_8_39PM_1228a8b3'
    );
    if (fs.existsSync(sampleTargetsPath)) {
      const sampleHtml = fs.readFileSync(sampleTargetsPath, 'utf8');
      // Start from inverted state to prove every field is actually imported from HTML
      const inverted = createDefaultDayViewNutrients();
      for (const entry of NUTRIENT_CATALOG) {
        inverted[entry.key] = { enabled: false, rda: 999, max: 999, unit: entry.defaultUnit };
      }
      const imported = parseCronometerNutrientTargetsHtml(sampleHtml, inverted);
      assert.equal(imported.found, true);
      assert.equal(imported.matchedCount, 87);
      assert.equal(imported.enabledCount, 58);
      assert.deepEqual(imported.groupsFound, [
        'carbohydrates',
        'lipids',
        'vitamins',
        'protein',
        'minerals',
      ]);
      assert.deepEqual(imported.preferences.fiber, { enabled: true, rda: 30, max: 150, unit: 'g' });
      assert.deepEqual(imported.preferences.omega_3, { enabled: true, rda: 0.3, max: 20, unit: 'g' });
      assert.deepEqual(imported.preferences.saturated, { enabled: true, rda: 20, max: 20, unit: 'g' });
      assert.deepEqual(imported.preferences.vitamin_a, { enabled: true, rda: 700, max: 90000, unit: 'µg' });
      assert.deepEqual(imported.preferences.vitamin_d, { enabled: false, rda: 1000, max: 8000, unit: 'IU' });
      assert.deepEqual(imported.preferences.protein, { enabled: true, rda: 54, max: 150, unit: 'g' });
      assert.deepEqual(imported.preferences.histidine, { enabled: true, rda: 0.8, max: null, unit: 'g' });
      assert.deepEqual(imported.preferences.iron, { enabled: true, rda: 8.7, max: 45, unit: 'mg' });
      assert.deepEqual(imported.preferences.iodine, { enabled: false, rda: 140, max: null, unit: 'µg' });
      assert.equal(areDayViewNutrientsEqual(imported.preferences, defaults), true);
    }

    // 5. Unified Preferences JSON export/import round-trip preserves dayViewNutrients
    const basePrefs = createDefaultPreferences();
    const withNutrients = normalizePreferences({ ...basePrefs, dayViewNutrients: normalized });
    assert.equal(areDayViewNutrientsEqual(withNutrients.dayViewNutrients, normalized), true);
    const snapshot = {
      preferences: withNutrients,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    };
    const exported = buildUnifiedPreferencesExport(snapshot, '2026-12-23T21:00:00.000Z');
    const reimported = parseUnifiedPreferencesImport(JSON.stringify(exported), {
      ...snapshot,
      preferences: basePrefs,
    });
    assert.equal(
      areDayViewNutrientsEqual(reimported.snapshot.preferences.dayViewNutrients, normalized),
      true
    );
  });

  await test('getDayInfo RPC payload/parser, food nutrient cache, first-principles nutrient engine, and Day View nutrient cards', async () => {
    // 1. Exact GWT-RPC getDayInfo payload format matches real Cronometer capture
    const builtPayload = buildGetDayInfoPayload({
      authToken: '55a42e07fa53608a742265c14b435639',
      userId: 7862,
      day: 8,
      month: 12,
      year: 2026,
    });
    assert.equal(
      builtPayload,
      '7|0|8|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|getDayInfo|java.lang.String/2004016611|com.cronometer.shared.entries.models.Day/782579793|I|55a42e07fa53608a742265c14b435639|1|2|3|4|3|5|6|7|8|6|8|12|2026|7862|'
    );
    assert.throws(
      () =>
        buildGetDayInfoPayload({
          authToken: 'short',
          userId: 7862,
          day: 8,
          month: 12,
          year: 2026,
        }),
      ValidationError
    );

    // 2. Parse real full-day getDayInfo capture (2026-12-08)
    const dayInfoPath = path.resolve(
      process.cwd(),
      'public/assets/aistudio/getDayInfo-20261208_116bfc95.json'
    );
    if (fs.existsSync(dayInfoPath)) {
      const rawFile = fs.readFileSync(dayInfoPath, 'utf8');
      const startMarker = rawFile.indexOf('Response:\n[');
      const endMarker = rawFile.indexOf('\n\nSummary for that day:');
      assert.ok(startMarker >= 0 && endMarker > startMarker);
      const rawArray = rawFile.slice(startMarker + 'Response:\n'.length, endMarker).trim();

      const parsed = parseGetDayInfoResponse(`//OK${rawArray}`);
      assert.deepEqual(parsed.date, { year: 2026, month: 12, day: 8 });
      assert.equal(parsed.servings.length, 56);

      const qtyForFood = (foodId: number): number =>
        parsed.servings
          .filter((s) => s.foodId === foodId)
          .reduce((sum, s) => sum + s.quantity, 0);

      assert.equal(qtyForFood(450678), 600); // Coffee 600g
      assert.equal(qtyForFood(464823), 20); // Oat flour 3g + 17g = 20g
      assert.equal(qtyForFood(455522), 154); // Tomato 65g + 89g = 154g
    }

    // 3. Parse real non-gram serving capture (2 extra large eggs + 3 cod liver oil softgels)
    const nonGramPath = path.resolve(
      process.cwd(),
      'public/assets/aistudio/Non-gram_serving_behavior_23d3ea09.json'
    );
    if (fs.existsSync(nonGramPath)) {
      const rawFile = fs.readFileSync(nonGramPath, 'utf8');
      const arrStart = rawFile.indexOf('\n[');
      assert.ok(arrStart >= 0);
      const parsed = parseGetDayInfoResponse(rawFile.slice(arrStart + 1));
      assert.deepEqual(parsed.date, { year: 2026, month: 12, day: 31 });
      assert.equal(parsed.servings.length, 2);
      const byFood = new Map(parsed.servings.map((s) => [s.foodId, s]));
      assert.equal(byFood.get(464674)?.quantity, 112); // 2 extra-large eggs
      assert.equal(byFood.get(32579930)?.quantity, 300); // 3 softgels
    }

    // Empty / invalid response safety
    assert.deepEqual(parseGetDayInfoResponse(''), {
      date: null,
      isComplete: null,
      servings: [],
      exercises: [],
      biometrics: [],
      notes: [],
    });
    assert.deepEqual(parseGetDayInfoResponse('//EX[1,2,3]'), {
      date: null,
      isComplete: null,
      servings: [],
      exercises: [],
      biometrics: [],
      notes: [],
    });

    // 4. First-principles nutrient computation against real Salmon & Oat Flour API responses
    const salmonPath = path.resolve(process.cwd(), 'public/assets/aistudio/salmon_dd980c5c.json');
    const oatPath = path.resolve(process.cwd(), 'public/assets/aistudio/oat-flour_e60bd255.json');
    if (fs.existsSync(salmonPath) && fs.existsSync(oatPath)) {
      const salmonProfile = extractFoodNutrientProfile(
        JSON.parse(fs.readFileSync(salmonPath, 'utf8'))
      );
      const oatProfile = extractFoodNutrientProfile(JSON.parse(fs.readFileSync(oatPath, 'utf8')));
      assert.ok(salmonProfile && oatProfile);
      assert.equal(salmonProfile.foodId, 53508);
      assert.equal(oatProfile.foodId, 464823);

      // Salmon omits 10001/10002 -> Omega-3 & Omega-6 sum fatty acid components
      const omega3Entry = getNutrientCatalogEntry('omega_3')!;
      const omega6Entry = getNutrientCatalogEntry('omega_6')!;
      const vitAEntry = getNutrientCatalogEntry('vitamin_a')!;
      const vitDEntry = getNutrientCatalogEntry('vitamin_d')!;

      const salmonOmega3 = resolveFoodNutrientPer100(omega3Entry, 'g', salmonProfile.nutrients);
      assert.ok(salmonOmega3 > 1.5, `Expected salmon Omega-3 fallback > 1.5g/100g, got ${salmonOmega3}`);
      assert.equal(resolveFoodNutrientPer100(omega3Entry, 'g', oatProfile.nutrients), 0.104);
      assert.equal(resolveFoodNutrientPer100(omega6Entry, 'g', oatProfile.nutrients), 2.36);

      // Unit-aware Vitamin A & Vitamin D
      assert.equal(resolveFoodNutrientPer100(vitAEntry, 'µg', salmonProfile.nutrients), 15);
      assert.equal(resolveFoodNutrientPer100(vitAEntry, 'IU', salmonProfile.nutrients), 50);
      assert.equal(resolveFoodNutrientPer100(vitDEntry, 'IU', salmonProfile.nutrients), 241);
      assert.equal(resolveFoodNutrientPer100(vitDEntry, 'µg', salmonProfile.nutrients), 6);

      // Cache round-trip (in-memory fallback in Node)
      const cache = new IndexedDbFoodNutrientCache();
      await cache.putMany([salmonProfile, oatProfile]);
      assert.equal(await cache.count(), 2);
      const fetchedProfiles = await cache.getMany([53508, 464823, 999999]);
      assert.equal(fetchedProfiles.size, 2);

      // Compute day totals for 200g Salmon + 50g Oat Flour + 1 uncached food ID
      const prefs = createDefaultDayViewNutrients();
      const computation = computeDayNutrientSummary(
        [
          { servingId: 's1', foodId: 53508, measureId: 1, quantity: 200, group: 0, order: 1, time: '12:00' },
          { servingId: 's2', foodId: 464823, measureId: 1, quantity: 50, group: 0, order: 2, time: '18:00' },
          { servingId: 's3', foodId: 999999, measureId: 1, quantity: 100, group: 0, order: 3, time: '18:30' },
        ],
        fetchedProfiles,
        prefs
      );

      assert.equal(computation.servingCount, 3);
      assert.equal(computation.uniqueFoodCount, 3);
      assert.deepEqual(computation.missingFoodIds, [999999]);
      assert.deepEqual(
        computation.groups.map((g) => g.id),
        ['carbohydrates', 'lipids', 'vitamins', 'protein', 'minerals']
      );

      const allRows = new Map(
        computation.groups.flatMap((g) => g.rows.map((r) => [r.key, r] as const))
      );
      const netCarbs = allRows.get('net_carbs')!;
      // 50g of oat flour (-1205 = 59.42/100g) = 29.71g
      assert.ok(Math.abs(netCarbs.amount - 29.71) < 0.05);
      const cleared = await cache.clear();
      assert.equal(cleared, 2);
      assert.equal(await cache.count(), 0);
      cache.dispose();

      // 5. Render Day View nutrient cards HTML & CSS (compact masonry columns)
      assert.equal(computeNutrientMasonryColumnCount(500, 5), 1);
      assert.equal(computeNutrientMasonryColumnCount(720, 5), 2);
      assert.equal(computeNutrientMasonryColumnCount(1100, 5), 3);
      assert.equal(computeNutrientMasonryColumnCount(1100, 2), 2);
      assert.equal(computeNutrientMasonryColumnCount(1100, 1), 1);

      const packed3 = packNutrientCardsIntoColumns(computation.groups, 3);
      assert.equal(packed3.length, 3);
      // Top row preserves Carbohydrates, Lipids, Vitamins left-to-right;
      // Protein and Minerals tuck into the shorter columns with zero tall-row gaps
      assert.deepEqual(
        packed3.map((col) => col[0].id),
        ['carbohydrates', 'lipids', 'vitamins']
      );
      assert.equal(
        packed3.reduce((sum, col) => sum + col.length, 0),
        5
      );
      assert.equal(packed3[2].length, 1, 'Tall Vitamins card should occupy its own column');

      const packed2 = packNutrientCardsIntoColumns(computation.groups, 2);
      assert.equal(packed2.length, 2);
      assert.equal(
        packed2.reduce((sum, col) => sum + col.length, 0),
        5
      );

      const html = buildDayViewNutrientsSectionHtml({ loading: false, computation }, true, 3);
      assert.ok(html.includes('data-dv-nutrient-cols="3"'));
      assert.ok(html.includes('data-dv-nutrient-col="0"'));
      assert.ok(html.includes('data-dv-nutrient-col="1"'));
      assert.ok(html.includes('data-dv-nutrient-col="2"'));
      assert.ok(html.includes('data-dv-nutrient-group="carbohydrates"'));
      assert.ok(html.includes('data-dv-nutrient-group="lipids"'));
      assert.ok(html.includes('data-dv-nutrient-group="vitamins"'));
      assert.ok(html.includes('data-dv-nutrient-group="protein"'));
      assert.ok(html.includes('data-dv-nutrient-group="minerals"'));
      assert.ok(html.includes('data-dv-action="open-nutrient-prefs"'));
      assert.ok(html.includes('1 food unavailable from Cronometer food API'));

      const css = buildDayViewNutrientsCss();
      assert.ok(css.includes('.sc-dv-nutrient-col'));
      assert.ok(css.includes('width: fit-content;'));
      assert.ok(css.includes('.sc-dv-nut-bar-fill.is-met'));
      assert.ok(css.includes('.sc-dv-nut-bar-fill.is-over'));
      assert.ok(css.includes('.sc-dv-nut-bar-fill.is-under'));
    }

    // 6. Status classification rules (grey < 100%, green >= 100% up to max, red > max, muted no target)
    assert.deepEqual(evaluateNutrientBarStatus(50, 100, 200), {
      percentRda: 50,
      barPercent: 50,
      status: 'under',
    });
    assert.deepEqual(evaluateNutrientBarStatus(100, 100, 200), {
      percentRda: 100,
      barPercent: 100,
      status: 'met',
    });
    assert.deepEqual(evaluateNutrientBarStatus(200, 100, 200), {
      percentRda: 200,
      barPercent: 100,
      status: 'met',
    });
    assert.deepEqual(evaluateNutrientBarStatus(200.1, 100, 200), {
      percentRda: 200.1,
      barPercent: 100,
      status: 'overMax',
    });
    assert.deepEqual(evaluateNutrientBarStatus(30, null, 20), {
      percentRda: null,
      barPercent: 100,
      status: 'overMax',
    });
    assert.deepEqual(evaluateNutrientBarStatus(10, null, null), {
      percentRda: null,
      barPercent: 0,
      status: 'noTarget',
    });
    assert.equal(formatNutrientQuantity(0.001), '0');
    assert.equal(formatNutrientQuantity(0.27), '0.27');
    assert.equal(formatNutrientQuantity(12.34), '12.3');
    assert.equal(formatNutrientPercent(null), '—');
    assert.equal(formatNutrientPercent(104.6), '105%');
  });

  await test('nutrient card order preference, food breakdown engine, what-if matrix, XLSX/TSV exporters, and sheet tabs', async () => {
    // 1. Group order normalization, movement, and unified JSON round-trip
    const defOrder = createDefaultNutrientGroupOrder();
    assert.deepEqual(defOrder, ['carbohydrates', 'lipids', 'vitamins', 'protein', 'minerals']);
    assert.equal(isNutrientGroupOrderDefault(defOrder), true);

    const moved = moveNutrientGroupInOrder(defOrder, 'minerals', -1);
    assert.deepEqual(moved, ['carbohydrates', 'lipids', 'vitamins', 'minerals', 'protein']);
    assert.equal(isNutrientGroupOrderDefault(moved), false);
    assert.equal(areNutrientGroupOrdersEqual(moved, defOrder), false);

    // Deduplicates and appends missing groups safely
    const repaired = normalizeNutrientGroupOrder(['vitamins', 'bogus', 'vitamins', 'protein']);
    assert.deepEqual(repaired, ['vitamins', 'protein', 'carbohydrates', 'lipids', 'minerals']);
    assert.deepEqual(
      getOrderedNutrientGroups(repaired).map((g) => g.id),
      repaired
    );

    const prefs = createDefaultPreferences();
    prefs.dayViewNutrientGroupOrder = ['minerals', 'protein', 'vitamins', 'lipids', 'carbohydrates'];
    const exportedJson = buildUnifiedPreferencesExport({
      preferences: prefs,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    const reimported = parseUnifiedPreferencesImport(JSON.stringify(exportedJson), {
      preferences: createDefaultPreferences(),
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    assert.deepEqual(
      reimported.snapshot.preferences.dayViewNutrientGroupOrder,
      ['minerals', 'protein', 'vitamins', 'lipids', 'carbohydrates']
    );

    // 2. First-principles breakdown across 15 foods (verifies no 11-item cap, descending sort, grouped vs servings)
    const profiles = new Map<number, { foodId: number; name: string; nutrients: Record<number, number>; cachedAt: number }>();
    const servings = [];
    for (let i = 1; i <= 15; i += 1) {
      profiles.set(i, {
        foodId: i,
        name: `Test Food ${String(i).padStart(2, '0')}`,
        nutrients: {
          401: i * 10, // Vitamin C mg per 100g
          203: i * 2, // Protein g per 100g
        },
        cachedAt: 1,
      });
      servings.push({
        servingId: `srv_${i}`,
        foodId: i,
        measureId: 1,
        quantity: 100, // 100g each
        group: 1,
        order: i,
        time: `0${Math.min(9, Math.floor(i / 2))}:00`,
      });
    }
    // Add a second serving of Food 01 to verify grouped aggregation vs individual servings
    servings.push({
      servingId: 'srv_1b',
      foodId: 1,
      measureId: 1,
      quantity: 50,
      group: 2,
      order: 16,
      time: '18:30',
    });

    const nutrientPrefs = createDefaultDayViewNutrients();
    const customSummary = computeDayNutrientSummary(
      servings,
      profiles,
      nutrientPrefs,
      ['minerals', 'protein', 'vitamins', 'lipids', 'carbohydrates']
    );
    assert.equal(customSummary.groups[0].id, 'minerals');
    assert.equal(customSummary.groups[1].id, 'protein');
    assert.equal(customSummary.groups[2].id, 'vitamins');

    // Day View card HTML includes Breakdown button & row click attributes
    const cardsHtml = buildDayViewNutrientsSectionHtml({ loading: false, computation: customSummary }, true, 3);
    assert.ok(cardsHtml.includes('data-dv-nutrient-breakdown-group="vitamins"'));
    assert.ok(cardsHtml.includes('data-dv-nutrient-row-group="vitamins"'));

    const groupedBreakdown = computeNutrientBreakdown({
      nutrientKey: 'vitamin_c',
      servings,
      profilesById: profiles,
      nutrientPrefs,
      mode: 'grouped',
    });
    assert.ok(groupedBreakdown);
    assert.equal(groupedBreakdown.rows.length, 15, 'Should return all 15 contributing foods without capping');
    assert.equal(groupedBreakdown.rows[0].foodId, 15, 'Highest contributor should be first');
    assert.equal(groupedBreakdown.rows[0].amount, 150);
    const food01Grouped = groupedBreakdown.rows.find((r) => r.foodId === 1)!;
    assert.equal(food01Grouped.servingCount, 2);
    assert.equal(food01Grouped.grams, 150);
    assert.equal(food01Grouped.amount, 15);
    assert.equal(groupedBreakdown.totalAmount, 1205); // sum(1..15)*10 + 5

    const servingsBreakdown = computeNutrientBreakdown({
      nutrientKey: 'vitamin_c',
      servings,
      profilesById: profiles,
      nutrientPrefs,
      mode: 'servings',
    });
    assert.ok(servingsBreakdown);
    assert.equal(servingsBreakdown.rows.length, 16);

    // 3. Matrix + live what-if recalculation + filter/sort helpers
    const fullMatrix = computeNutrientGroupMatrix({
      scope: 'vitamins',
      servings,
      profilesById: profiles,
      nutrientPrefs,
      mode: 'grouped',
    });
    assert.equal(fullMatrix.rows.length, 15);
    const vitCFull = fullMatrix.nutrients.find((n) => n.key === 'vitamin_c')!;
    assert.equal(vitCFull.amount, 1205);

    // Exclude Food 15 (150mg Vitamin C) via what-if includedRowIds
    const includedMinus15 = new Set(
      fullMatrix.rows.filter((r) => r.foodId !== 15).map((r) => r.id)
    );
    const whatIfMatrix = computeNutrientGroupMatrix({
      scope: 'vitamins',
      servings,
      profilesById: profiles,
      nutrientPrefs,
      mode: 'grouped',
      includedRowIds: includedMinus15,
    });
    const vitCWhatIf = whatIfMatrix.nutrients.find((n) => n.key === 'vitamin_c')!;
    assert.equal(vitCWhatIf.amount, 1055);
    assert.equal(filterNutrientMatrixRows(fullMatrix.rows, 'Food 15').length, 1);
    const sortedByVitC = sortNutrientMatrixRows(fullMatrix.rows, 'vitamin_c', 'desc');
    assert.equal(sortedByVitC[0].foodId, 15);

    // 4. TSV & OOXML .xlsx exporters with live Excel formulas
    const tsvSingle = buildNutrientBreakdownTsv(groupedBreakdown, '26 Dec 2026');
    assert.ok(tsvSingle.includes('Vitamin C (mg) — 26 Dec 2026'));
    assert.ok(tsvSingle.includes('Test Food 15\t1\t100\t150'));

    const tsvMatrix = buildNutrientGroupMatrixTsv(fullMatrix, '26 Dec 2026', 'percentRda');
    assert.ok(tsvMatrix.includes('Vitamins (% RDA) — 26 Dec 2026'));
    assert.ok(tsvMatrix.includes('% of RDA'));

    assert.equal(
      formatNutrientExportFileName('2026-12-26', 'Vitamin C'),
      'cronometer-nutrients-vitamin-c-2026-12-26.xlsx'
    );

    const xlsxBytes = buildNutrientWorkbookXlsx({
      dateLabel: '26 Dec 2026',
      matrix: fullMatrix,
      activeBreakdown: groupedBreakdown,
    });
    const zip = await JSZip.loadAsync(xlsxBytes);
    const workbookXml = await zip.file('xl/workbook.xml')!.async('string');
    const sheet1Xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const sheet2Xml = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    assert.ok(workbookXml.includes('name="Vitamin C"'));
    assert.ok(workbookXml.includes('name="Vitamins"'));
    assert.ok(sheet1Xml.includes('<f>SUM(D3:D17)</f>'), 'Breakdown sheet should use live =SUM formula');
    assert.ok(sheet2Xml.includes('<f>SUM('), 'Matrix sheet should use live =SUM formulas');
    assert.ok(sheet2Xml.includes('/D19,0)</f>') || sheet2Xml.includes('IF('), 'Matrix sheet should include % of RDA formulas');

    // 5. Workbench spreadsheet tab IDs and metadata
    const sheetTabId = toNutrientSheetMainTabId({ year: 2026, month: 12, day: 26 }, 'vitamins');
    assert.equal(sheetTabId, 'sheet:2026-12-26:vitamins');
    assert.deepEqual(parseNutrientSheetMainTabId(sheetTabId), {
      date: { year: 2026, month: 12, day: 26 },
      isoDate: '2026-12-26',
      scope: 'vitamins',
    });
    assert.equal(parseNutrientSheetMainTabId('sheet:2026-12-26:invalid' as never), null);
    assert.deepEqual(getMainTabMeta(sheetTabId), {
      icon: '📊',
      label: 'Vitamins · Sat 26/12/2026',
    });
    const allTabId = toNutrientSheetMainTabId({ year: 2026, month: 12, day: 26 }, 'all');
    assert.deepEqual(getMainTabMeta(allTabId), {
      icon: '📊',
      label: 'All Nutrients · Sat 26/12/2026',
    });

    // 6. H2 v1.8 binary Drive convert, Google Sheets URL/folder guards, and title formatting
    assert.equal(H2_PROTOCOL_VERSION, '1.8');
    assert.deepEqual(H2_SUPPORTED_VERSIONS, ['1.8', '1.7']);
    assert.equal(uint8ToBase64(new Uint8Array([72, 101, 108, 108, 111])), 'SGVsbG8=');
    assert.equal(isValidGoogleDriveFolderId('1aBcDeFgHiJkLmNoPqRsTuVwXyZ_-0123'), true);
    assert.equal(isValidGoogleDriveFolderId('bad/id?x=1'), false);
    assert.equal(isValidGoogleDriveFolderId(''), false);

    assert.equal(
      buildGoogleSheetsCreateUrl('1AbCdEfGhIjKlMnOpQr'),
      'https://docs.google.com/spreadsheets/create?usp=drive_web&folder=1AbCdEfGhIjKlMnOpQr'
    );
    assert.equal(buildGoogleSheetsCreateUrl(''), 'https://sheets.new');
    assert.equal(buildGoogleSheetsCreateUrl('root'), 'https://sheets.new');
    assert.equal(
      validateGoogleSheetsUrl('https://docs.google.com/spreadsheets/d/1abcXYZ/edit'),
      'https://docs.google.com/spreadsheets/d/1abcXYZ/edit'
    );
    assert.equal(validateGoogleSheetsUrl('https://sheets.new'), 'https://sheets.new/');
    assert.throws(() => validateGoogleSheetsUrl('javascript:alert(1)'), ValidationError);
    assert.throws(() => validateGoogleSheetsUrl('https://evil.example.com/sheet'), ValidationError);
    assert.throws(() => validateGoogleSheetsUrl('http://docs.google.com/spreadsheets/d/1/edit'), ValidationError);

    assert.equal(
      formatGoogleSheetTitle('Vitamins / Minerals: Test*', '2026-12-27', new Date(2026, 11, 27, 9, 5)),
      'Cronometer Vitamins Minerals Test 2026-12-27 0905'
    );

    // Preferences unified JSON round-trip preserves Google Sheets export folder & sanitizes bad IDs
    const folderPrefs = createDefaultPreferences();
    folderPrefs.googleSheetsExportFolderPath = '/Cronometer/Sheets/';
    folderPrefs.googleSheetsExportFolderId = '1FolderId_Valid-12345';
    const exportedFolderBundle = buildUnifiedPreferencesExport({
      preferences: folderPrefs,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    const reimportedFolder = parseUnifiedPreferencesImport(JSON.stringify(exportedFolderBundle), {
      preferences: createDefaultPreferences(),
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    assert.equal(reimportedFolder.snapshot.preferences.googleSheetsExportFolderPath, 'Cronometer/Sheets');
    assert.equal(reimportedFolder.snapshot.preferences.googleSheetsExportFolderId, '1FolderId_Valid-12345');

    // H2 v1.8 client saveBinaryFile sends targetMimeType + parentFolderId and validates webViewLink
    const v18Sent: Array<Record<string, unknown>> = [];
    const v18Session: Record<string, unknown> = {};
    const v18Chrome: ChromeApiLike = {
      runtime: {
        id: 'abcdefghijklmnopabcdefghijklmnop',
        getURL: (p: string) => p,
        onMessage: { addListener: () => undefined, removeListener: () => undefined },
        onInstalled: { addListener: () => undefined },
        sendMessage(_extId: unknown, msg: unknown, cb?: (res: unknown) => void): void {
          const payload = msg as Record<string, unknown>;
          v18Sent.push(payload);
          if (payload.type === 'H2_CONNECT_REQ') {
            cb?.({
              success: true,
              sessionId: 'sess_v18',
              negotiatedVersion: '1.8',
              supportedVersions: ['1.8', '1.7'],
              accessMode: 'readwrite',
              drives: { gdrive: { connected: true, visible: true } },
              capabilities: {
                listFolder: true,
                save: true,
                googleDriveConvert: true,
              },
            });
            return;
          }
          if (payload.type === 'H2_SAVE_FILE_REQ') {
            cb?.({
              success: true,
              fileId: '1sheetId_ABC',
              filename: String(payload.relativePath ?? ''),
              mimeType: String(payload.targetMimeType ?? payload.mimeType ?? ''),
              revision: 'rev-1',
              webViewLink:
                payload.relativePath === 'UnsafeLinkTest'
                  ? 'javascript:alert(1)'
                  : 'https://docs.google.com/spreadsheets/d/1sheetId_ABC/edit',
            });
            return;
          }
          cb?.({ success: true });
        },
      },
      storage: {
        local: {
          get: (_k, cb) => cb({}),
          set: (_i, cb) => cb?.(),
          remove: (_k, cb) => cb?.(),
        },
        session: {
          get: (_k, cb) => cb({ ...v18Session }),
          set: (items, cb) => {
            Object.assign(v18Session, items);
            cb?.();
          },
          remove: (keys, cb) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) delete v18Session[k];
            cb?.();
          },
        },
        onChanged: { addListener: () => undefined, removeListener: () => undefined },
      },
    };
    const v18Client = new H2ExtensionBridgeClient(v18Chrome);
    const v18Status = await v18Client.getStatus();
    assert.equal(v18Status.negotiatedVersion, '1.8');
    assert.equal(v18Status.capabilities.googleDriveConvert, true);

    assert.equal(isAllowedGoogleDriveTargetMimeType(GOOGLE_SHEET_MIME_TYPE), true);
    assert.equal(isAllowedGoogleDriveTargetMimeType('application/vnd.google-apps.folder'), false);

    // Leaf-only relativePath alongside explicit parentFolderId (Clockie H2 v1.8 rule)
    const binRes = await v18Client.saveBinaryFile(
      'gdrive',
      'Cronometer Vitamins 2026-12-27 0905',
      uint8ToBase64(xlsxBytes),
      {
        mimeType: XLSX_MIME_TYPE,
        targetMimeType: GOOGLE_SHEET_MIME_TYPE,
        parentFolderId: '1FolderId_Valid-12345',
      }
    );
    assert.equal(binRes.fileId, '1sheetId_ABC');
    assert.equal(binRes.filename, 'Cronometer Vitamins 2026-12-27 0905');
    assert.equal(binRes.mimeType, GOOGLE_SHEET_MIME_TYPE);
    assert.equal(binRes.webViewLink, 'https://docs.google.com/spreadsheets/d/1sheetId_ABC/edit');
    const saveReq = v18Sent.find((m) => m.type === 'H2_SAVE_FILE_REQ')!;
    assert.equal(saveReq.protocolVersion, '1.8');
    assert.equal(saveReq.relativePath, 'Cronometer Vitamins 2026-12-27 0905');
    assert.equal(saveReq.contentType, 'binary');
    assert.equal(saveReq.encoding, 'base64');
    assert.equal(saveReq.mimeType, XLSX_MIME_TYPE);
    assert.equal(saveReq.targetMimeType, GOOGLE_SHEET_MIME_TYPE);
    assert.equal(saveReq.parentFolderId, '1FolderId_Valid-12345');

    // parentFolderId: 'root' is omitted on the wire so Drive saves cleanly to My Drive root
    await v18Client.saveBinaryFile('gdrive', 'RootSheet', 'SGVsbG8=', {
      mimeType: XLSX_MIME_TYPE,
      targetMimeType: GOOGLE_SHEET_MIME_TYPE,
      parentFolderId: 'root',
    });
    const rootReq = v18Sent[v18Sent.length - 1];
    assert.equal(rootReq.parentFolderId, undefined);

    // Combining parentFolderId with folder slashes in relativePath must be rejected
    await assert.rejects(
      () =>
        v18Client.saveBinaryFile('gdrive', 'Subfolder/LeafName', 'SGVsbG8=', {
          mimeType: XLSX_MIME_TYPE,
          targetMimeType: GOOGLE_SHEET_MIME_TYPE,
          parentFolderId: '1FolderId_Valid-12345',
        }),
      ValidationError
    );

    // targetMimeType on non-gdrive provider or disallowed targetMimeType must be rejected
    await assert.rejects(
      () =>
        v18Client.saveBinaryFile('pcloud', 'LeafName', 'SGVsbG8=', {
          mimeType: XLSX_MIME_TYPE,
          targetMimeType: GOOGLE_SHEET_MIME_TYPE,
        }),
      ValidationError
    );
    await assert.rejects(
      () =>
        v18Client.saveBinaryFile('gdrive', 'LeafName', 'SGVsbG8=', {
          mimeType: XLSX_MIME_TYPE,
          targetMimeType: 'application/vnd.google-apps.folder',
        }),
      ValidationError
    );

    // Unsafe webViewLink returned by bridge must be discarded
    const unsafeRes = await v18Client.saveBinaryFile('gdrive', 'UnsafeLinkTest', 'SGVsbG8=', {
      mimeType: XLSX_MIME_TYPE,
      targetMimeType: GOOGLE_SHEET_MIME_TYPE,
    });
    assert.equal(unsafeRes.webViewLink, undefined);
    v18Client.dispose();
  });

  await test('deploy script passes domain validation, Unix LF check, bash -n, and sandboxed E2E execution', async () => {
    const scriptPath = path.resolve(process.cwd(), `scripts/deploy-${TARGET_DIRECTORY}.sh`);
    const rawScript = fs.readFileSync(scriptPath, 'utf8');

    assert.equal(rawScript.includes('\r\n'), false, 'Deploy script must use Unix LF endings');

    const validated = validateDeployScriptSource(rawScript);
    assert.equal(validated.scriptVersion, DEPLOY_SCRIPT_VERSION);
    assert.equal(validated.targetDirectory, TARGET_DIRECTORY);
    assert.equal(validated.zipBaseName, ZIP_BASE_NAME);
    assert.equal(validated.fileName, DEPLOY_SCRIPT_FILE_NAME);

    assert.throws(
      () =>
        validateDeployScriptSource(rawScript, {
          scriptVersion: '9.999',
          targetDirectory: TARGET_DIRECTORY,
          zipBaseName: ZIP_BASE_NAME,
        }),
      ValidationError
    );

    // Verify deploy script derives the current year dynamically instead of hardcoding 2026
    assert.equal(rawScript.includes('pCloudDrive/2026/'), false, 'Deploy script must not hardcode 2026');
    assert.ok(rawScript.includes('date +%Y'), 'Deploy script must resolve current year via date +%Y');

    // Syntax check via bash -n
    execFileSync('bash', ['-n', scriptPath], { stdio: 'pipe' });

    // End-to-end sandbox test with mocked HOME using the live system year
    const liveYear = execFileSync('date', ['+%Y'], { encoding: 'utf8' }).trim();
    assert.match(liveYear, /^\d{4}$/);
    const sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-script-e2e-'));
    try {
      const downloadsDir = path.join(sandboxHome, `pCloudDrive/${liveYear}/downloads`);
      const localTargetDir = path.join(sandboxHome, 'local/setup/chrome', TARGET_DIRECTORY);
      const pcloudBaseDir = path.join(
        sandboxHome,
        `pCloudDrive/${liveYear}/subjects/computers/setup/chrome`
      );
      const pcloudTargetDir = path.join(pcloudBaseDir, TARGET_DIRECTORY);

      fs.mkdirSync(downloadsDir, { recursive: true });
      fs.mkdirSync(localTargetDir, { recursive: true });
      fs.mkdirSync(pcloudTargetDir, { recursive: true });

      // Seed stale files to confirm clean --delete syncing
      fs.writeFileSync(path.join(localTargetDir, 'stale.txt'), 'old-local');
      fs.writeFileSync(path.join(pcloudTargetDir, 'stale.txt'), 'old-pcloud');

      const writeZip = async (fileName: string, marker: string, mtimeSec: number): Promise<string> => {
        const zip = new JSZip();
        zip.file('manifest.json', JSON.stringify({ name: 'Test', version_name: marker }));
        zip.file('marker.txt', marker);
        const buf = await zip.generateAsync({ type: 'nodebuffer' });
        const fullPath = path.join(downloadsDir, fileName);
        fs.writeFileSync(fullPath, buf);
        const ts = new Date(mtimeSec * 1000);
        fs.utimesSync(fullPath, ts, ts);
        return fullPath;
      };

      const baseSec = Math.floor(Date.now() / 1000) - 600;
      const zipOldVerNewTime = await writeZip(`${ZIP_BASE_NAME}_v1.3.0.zip`, '1.3.0', baseSec + 300);
      const zipCurrentFirst = await writeZip(`${ZIP_BASE_NAME}_v${APP_VERSION}.zip`, 'first', baseSec + 100);
      const zipCurrentDup = await writeZip(`${ZIP_BASE_NAME}_v${APP_VERSION} (1).zip`, 'duplicate-newest', baseSec + 200);
      await writeZip(`${ZIP_BASE_NAME}_v9.999_backup.zip`, 'ignored-backup', baseSec + 400);

      const stdout = execFileSync('bash', [scriptPath], {
        env: { ...process.env, HOME: sandboxHome },
        encoding: 'utf8',
      });

      assert.ok(stdout.includes(`Deploy script version: ${DEPLOY_SCRIPT_VERSION}`));
      assert.ok(stdout.includes(`${ZIP_BASE_NAME}_v${APP_VERSION} (1).zip`));
      assert.ok(stdout.includes(localTargetDir));
      assert.ok(stdout.includes(pcloudTargetDir));

      // Verify newest version + mtime tie-breaker archive was unpacked into both targets
      assert.equal(fs.readFileSync(path.join(localTargetDir, 'marker.txt'), 'utf8'), 'duplicate-newest');
      assert.equal(fs.readFileSync(path.join(pcloudTargetDir, 'marker.txt'), 'utf8'), 'duplicate-newest');
      assert.equal(fs.existsSync(path.join(localTargetDir, 'stale.txt')), false);
      assert.equal(fs.existsSync(path.join(pcloudTargetDir, 'stale.txt')), false);

      // Verify no .zip was copied into target or pCloud folders and originals remain in downloads
      assert.equal(fs.readdirSync(localTargetDir).some((f) => f.endsWith('.zip')), false);
      assert.equal(fs.readdirSync(pcloudTargetDir).some((f) => f.endsWith('.zip')), false);
      assert.equal(fs.existsSync(zipOldVerNewTime), true);
      assert.equal(fs.existsSync(zipCurrentFirst), true);
      assert.equal(fs.existsSync(zipCurrentDup), true);

      // Verify unmounted pCloud check aborts safely before wiping local target
      fs.rmSync(pcloudBaseDir, { recursive: true, force: true });
      let failedOnMissingPcloud = false;
      try {
        execFileSync('bash', [scriptPath], {
          env: { ...process.env, HOME: sandboxHome },
          stdio: 'pipe',
        });
      } catch {
        failedOnMissingPcloud = true;
      }
      assert.equal(failedOnMissingPcloud, true, 'Script must abort when pCloud base directory is missing');
      assert.equal(fs.readFileSync(path.join(localTargetDir, 'marker.txt'), 'utf8'), 'duplicate-newest');
    } finally {
      fs.rmSync(sandboxHome, { recursive: true, force: true });
    }
  });

  await test('codebase contains zero user-select: none and zero text-transform: uppercase', () => {
    const dirs = ['src', 'extension-src', 'extension'];
    const forbidden = [/user-select\s*:\s*none/i, /text-transform\s*:\s*uppercase/i];

    const walk = (dir: string): void => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx|js|css|html)$/.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          for (const regex of forbidden) {
            assert.equal(
              regex.test(content),
              false,
              `Forbidden CSS rule ${regex} found in ${full}`
            );
          }
        }
      }
    };

    for (const d of dirs) walk(path.resolve(process.cwd(), d));
  });

  await test('all built extension files pass strict Chromium UTF-8 validation (no BOM, NUL, or noncharacters)', () => {
    const extDir = path.resolve(process.cwd(), 'extension');
    const decoder = new TextDecoder('utf-8', { fatal: true });

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(js|css|html|json)$/.test(entry.name)) continue;

        const bytes = fs.readFileSync(full);
        // Reject UTF-8 BOM
        assert.equal(
          bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
          false,
          `Unexpected UTF-8 BOM in ${full}`
        );

        // Reject NUL bytes
        assert.equal(bytes.includes(0x00), false, `Unexpected NUL byte in ${full}`);

        // Strict UTF-8 decoding (rejects overlong sequences, truncated bytes, lone surrogates)
        const decoded = decoder.decode(bytes);

        // Reject Unicode noncharacters rejected by Chromium's base::IsStringUTF8 (U+FDD0..U+FDEF, xFFFE, xFFFF)
        for (const ch of decoded) {
          const cp = ch.codePointAt(0)!;
          const isNoncharacter =
            (cp >= 0xfdd0 && cp <= 0xfdef) || (cp & 0xfffe) === 0xfffe;
          assert.equal(
            isNoncharacter,
            false,
            `Unicode noncharacter U+${cp.toString(16).toUpperCase()} found in ${full}`
          );
        }
      }
    };

    walk(extDir);
  });

  await test('GPL-3.0-or-later license, third-party notices, metadata, ZIP bundle, and SPDX headers are intact', async () => {
    const rootLicense = fs.readFileSync(path.resolve(process.cwd(), 'LICENSE'), 'utf8');
    const extLicense = fs.readFileSync(path.resolve(process.cwd(), 'extension/LICENSE'), 'utf8');
    assert.ok(rootLicense.includes('GNU GENERAL PUBLIC LICENSE'));
    assert.ok(rootLicense.includes('Version 3, 29 June 2007'));
    assert.equal(extLicense, rootLicense, 'extension/LICENSE must match root LICENSE verbatim');

    const rootNotices = fs.readFileSync(
      path.resolve(process.cwd(), 'THIRD_PARTY_NOTICES.txt'),
      'utf8'
    );
    const extNotices = fs.readFileSync(
      path.resolve(process.cwd(), 'extension/THIRD_PARTY_NOTICES.txt'),
      'utf8'
    );
    assert.equal(extNotices, rootNotices, 'extension/THIRD_PARTY_NOTICES.txt must match root notices');
    for (const credit of ['lucide-static', 'emojibase-data', 'jszip', 'jspdf', 'html2canvas']) {
      assert.ok(rootNotices.includes(credit), `THIRD_PARTY_NOTICES.txt must credit ${credit}`);
    }

    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      author?: string;
      license?: string;
    };
    assert.equal(pkg.author, 'David Ma');
    assert.equal(pkg.license, 'GPL-3.0-or-later');

    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'extension/manifest.json'), 'utf8')
    ) as { name?: string; author?: string };
    assert.equal(manifest.name, APP_NAME);
    assert.equal(manifest.name, 'Cronometer Shortcode Extension');
    assert.equal(manifest.author, 'David Ma');

    const zipBytes = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'public/assets/aistudio/cronometer_shortcode_companion_0f67f9f1.zip'
      )
    );
    const builtZip = await JSZip.loadAsync(zipBytes);
    assert.ok(builtZip.file('LICENSE'), 'Built extension ZIP must contain LICENSE');
    assert.ok(
      builtZip.file('THIRD_PARTY_NOTICES.txt'),
      'Built extension ZIP must contain THIRD_PARTY_NOTICES.txt'
    );

    const checkSpdx = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          checkSpdx(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = fs.readFileSync(full, 'utf8');
          assert.ok(
            text.startsWith(
              '// Copyright (C) 2026 David Ma\n// SPDX-License-Identifier: GPL-3.0-or-later'
            ),
            `Missing SPDX GPL-3.0-or-later header in ${full}`
          );
        }
      }
    };
    checkSpdx(path.resolve(process.cwd(), 'extension-src'));
    checkSpdx(path.resolve(process.cwd(), 'src'));
  });

  await test('Day View file-manager row selection, group toggle, keyboard Shift+Arrow, pattern match, and selection-scoped recalculation', () => {
    const visibleIds = ['0', '1', '2', '3', '4'];

    // 1. Plain click selects one row; clicking an already-selected row clears the entire selection (Option A)
    let sel = createEmptyRowSelection();
    sel = applyRowClickSelection(sel, visibleIds, '1', {});
    assert.deepEqual([...sel.selectedIds], ['1']);
    assert.equal(sel.anchorId, '1');
    assert.equal(sel.cursorId, '1');

    // Clicking another unselected row switches selection to only that row
    sel = applyRowClickSelection(sel, visibleIds, '3', {});
    assert.deepEqual([...sel.selectedIds], ['3']);

    // Clicking the already-selected row clears it
    sel = applyRowClickSelection(sel, visibleIds, '3', {});
    assert.equal(sel.selectedIds.size, 0);

    // 2. Ctrl+Click toggles individual items independently; plain click on any selected item clears all
    sel = applyRowClickSelection(sel, visibleIds, '0', {});
    sel = applyRowClickSelection(sel, visibleIds, '2', { ctrlOrMetaKey: true });
    sel = applyRowClickSelection(sel, visibleIds, '4', { ctrlOrMetaKey: true });
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '2', '4']);
    // Ctrl+Click removes only '2'
    sel = applyRowClickSelection(sel, visibleIds, '2', { ctrlOrMetaKey: true });
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '4']);
    // Plain click on selected '4' clears everything in one click
    sel = applyRowClickSelection(sel, visibleIds, '4', {});
    assert.equal(sel.selectedIds.size, 0);

    // 3. Shift+Click is strictly additive (unions range into existing selection, never unselects)
    sel = applyRowClickSelection(sel, visibleIds, '0', {});
    sel = applyRowClickSelection(sel, visibleIds, '2', { shiftKey: true });
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '1', '2']);
    // Move anchor via Ctrl+Click on '4', then Shift+Click on '3' -> adds 3..4 while keeping 0..2!
    sel = applyRowClickSelection(sel, visibleIds, '4', { ctrlOrMetaKey: true });
    sel = applyRowClickSelection(sel, visibleIds, '3', { shiftKey: true });
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '1', '2', '3', '4']);
    // Shift+Click on already-selected row never unselects
    sel = applyRowClickSelection(sel, visibleIds, '1', { shiftKey: true });
    assert.equal(sel.selectedIds.size, 5);

    // 4. Arrow keys: plain arrow moves single selection; Shift+Arrow adds without ever unselecting
    sel = createEmptyRowSelection();
    sel = applyArrowKeySelection(sel, visibleIds, 'down', { shiftKey: false });
    assert.deepEqual([...sel.selectedIds], ['0']);
    sel = applyArrowKeySelection(sel, visibleIds, 'down', { shiftKey: true });
    sel = applyArrowKeySelection(sel, visibleIds, 'down', { shiftKey: true });
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '1', '2']);
    // Shift+ArrowUp moves cursor back to '1' but NEVER unselects '2'
    sel = applyArrowKeySelection(sel, visibleIds, 'up', { shiftKey: true });
    assert.equal(sel.cursorId, '1');
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '1', '2']);

    // 5. Group heading click: toggles group (unselecting other groups); Shift+click adds group without unselecting
    sel = createEmptyRowSelection();
    sel = applyGroupHeadingClickSelection(sel, ['0', '1'], { shiftKey: false });
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '1']);
    // Clicking another group without Shift selects only the second group
    sel = applyGroupHeadingClickSelection(sel, ['2', '3'], { shiftKey: false });
    assert.deepEqual([...sel.selectedIds].sort(), ['2', '3']);
    // Shift+clicking first group adds it without clearing the second group
    sel = applyGroupHeadingClickSelection(sel, ['0', '1'], { shiftKey: true });
    assert.deepEqual([...sel.selectedIds].sort(), ['0', '1', '2', '3']);
    // Clicking first group again without Shift: all of ['0','1'] are selected -> clears selection
    sel = applyGroupHeadingClickSelection(sel, ['0', '1'], { shiftKey: false });
    assert.equal(sel.selectedIds.size, 0);

    // 6. All / Invert / By Pattern (case-insensitive glob * / ? + plain substring)
    sel = selectAllRows(visibleIds);
    assert.equal(sel.selectedIds.size, 5);
    sel = applyRowClickSelection(sel, visibleIds, '1', { ctrlOrMetaKey: true });
    sel = invertRowSelection(sel, visibleIds);
    assert.deepEqual([...sel.selectedIds], ['1']);

    assert.equal(matchesSelectionPattern('Rolled Oats, Dry', '*oats*'), true);
    assert.equal(matchesSelectionPattern('Rolled Oats, Dry', 'oat'), true);
    assert.equal(matchesSelectionPattern('Egg', 'e?g'), true);
    assert.equal(matchesSelectionPattern('Eggs', 'e?g'), false);

    const sampleItems = [
      { id: '0', item: { time: '08:00', meal: 'Breakfast', name: 'Rolled Oats', weight: 60, weightType: 'g', calories: 228, calorieType: 'kcal', kind: 'food' as const } },
      { id: '1', item: { time: '08:00', meal: 'Breakfast', name: 'Whole Milk', weight: 200, weightType: 'g', calories: 122, calorieType: 'kcal', kind: 'food' as const } },
      { id: '2', item: { time: '12:30', meal: 'Lunch', name: 'Rolled Oats', weight: 40, weightType: 'g', calories: 152, calorieType: 'kcal', kind: 'food' as const } },
      { id: '3', item: { time: '17:00', meal: 'Exercise', name: 'Running', weight: 30, weightType: 'min', calories: 300, calorieType: 'kcal', kind: 'exercise' as const } },
    ];
    const patReplace = selectRowsByPattern(createEmptyRowSelection(), sampleItems, '*oats*', { additive: false });
    assert.equal(patReplace.matchedCount, 2);
    assert.deepEqual([...patReplace.nextState.selectedIds].sort(), ['0', '2']);
    const patAdditive = selectRowsByPattern(patReplace.nextState, sampleItems, 'milk', { additive: true });
    assert.equal(patAdditive.matchedCount, 1);
    assert.deepEqual([...patAdditive.nextState.selectedIds].sort(), ['0', '1', '2']);

    // 7. 1-to-1 food row -> serving matching (disambiguates duplicate names by time & ignores exercise)
    const profiles = new Map<number, { foodId: number; name: string; nutrients: Record<number, number>; cachedAt: number }>([
      [101, { foodId: 101, name: 'Rolled Oats', nutrients: { 203: 15, 204: 7, '-1205': 60, 606: 1.5 }, cachedAt: 1 }],
      [102, { foodId: 102, name: 'Whole Milk', nutrients: { 203: 3.3, 204: 3.5, '-1205': 4.8, 606: 2.0 }, cachedAt: 1 }],
    ]);
    const servings = [
      { servingId: 's1', foodId: 101, measureId: 1, quantity: 60, group: 1, order: 1, time: '08:00' },
      { servingId: 's2', foodId: 102, measureId: 1, quantity: 200, group: 1, order: 2, time: '08:00' },
      { servingId: 's3', foodId: 101, measureId: 1, quantity: 40, group: 2, order: 3, time: '12:30' },
    ];
    const allItems = sampleItems.map((e) => e.item);
    const matchedLunchOats = matchSelectedFoodRowsToServings(allItems, new Set([2, 3]), servings, profiles);
    assert.equal(matchedLunchOats.length, 1);
    assert.equal(matchedLunchOats[0].servingId, 's3');

    // 8. Selection-scoped macro & saturated fat recalculation
    // For 100g of Rolled Oats (15g protein = 60 kcal, 7g fat = 63 kcal, 60g net carbs = 240 kcal; total = 363 kcal; sat fat = 1.5g)
    // For 40g lunch oats: sat fat = 0.6g -> rounds to "0.6g", fat=17%, carbs=66%, protein=17%
    const macros = computeMacrosFromServings(matchedLunchOats, profiles);
    assert.ok(macros);
    assert.equal(macros.saturatedFat, '0.6g');
    assert.equal(macros.fatPercent, '17%');
    assert.equal(macros.carbsPercent, '66%');
    assert.equal(macros.proteinPercent, '17%');

    // Nutrients section HTML renders selection badge when selectionLabel is provided
    const scopedSummary = computeDayNutrientSummary(matchedLunchOats, profiles, createDefaultDayViewNutrients());
    const scopedHtml = buildDayViewNutrientsSectionHtml(
      { loading: false, computation: scopedSummary },
      true,
      3,
      'Selection · 1 food'
    );
    assert.ok(scopedHtml.includes('sc-dv-selection-badge'));
    assert.ok(scopedHtml.includes('Selection · 1 food'));
  });

  await test('daily calorie target parsing, summary percentage math, and preference override round-trip', () => {
    // Diary target bar parser (over-target with net, under-target without net, commas, kJ conversion)
    assert.equal(parseEnergyTargetBarText('2609 (2503 net) / 2200 kcal'), 2200);
    assert.equal(parseEnergyTargetBarText('1,850 / 2,200 kcal'), 2200);
    assert.equal(parseEnergyTargetBarText('9205 (8800 net) / 9205 kJ'), 2200);
    assert.equal(parseEnergyTargetBarText('No slash here 2200 kcal'), null);
    assert.equal(parseEnergyTargetBarText('10 / 20 kcal'), null); // below minimum sanity bound

    // Targets + Profiles standalone energy target value parser
    assert.equal(parseEnergyTargetValueText('2200 kcal'), 2200);
    assert.equal(parseEnergyTargetValueText('2,450.4 kcal'), 2450);
    assert.equal(parseEnergyTargetValueText('9205 kJ'), 2200);
    assert.equal(parseEnergyTargetValueText('not a number'), null);

    // Day View summary percentage uses net calories over fixed daily calorie target
    const dayItems: DayFoodItem[] = [
      { kind: 'food', meal: 'Breakfast', time: '08:00', name: 'Oats', weight: 100, weightType: 'g', calories: 1500, calorieType: 'kcal' },
      { kind: 'food', meal: 'Dinner', time: '19:00', name: 'Pasta', weight: 200, weightType: 'g', calories: 1109, calorieType: 'kcal' },
      { kind: 'exercise', meal: 'Exercise', time: '17:00', name: 'Walking', weight: 30, weightType: 'min', calories: -106, calorieType: 'kcal' },
    ];
    // Full day: 2609 eaten - 106 exercise = 2503 net; 2503 / 2200 = 114%
    const fullSummary = computeDayViewSummary({
      items: dayItems,
      drinks: [],
      mappings: {},
      endings: [],
      calorieTargetKcal: 2200,
    });
    assert.equal(fullSummary.netCalories, 2503);
    assert.equal(fullSummary.calorieTargetKcal, 2200);
    assert.equal(fullSummary.calorieTargetPercent, 114);

    // Partial selection (1 food only, exercise NOT selected): 1500 / 2200 = 68%
    const foodOnlySummary = computeDayViewSummary({
      items: [dayItems[0]],
      drinks: [],
      mappings: {},
      endings: [],
      calorieTargetKcal: 2200,
    });
    assert.equal(foodOnlySummary.netCalories, 1500);
    assert.equal(foodOnlySummary.calorieTargetPercent, 68);

    // Partial selection (1 food + 1 exercise): (1500 - 106) = 1394 / 2200 = 63%
    const foodAndExerciseSummary = computeDayViewSummary({
      items: [dayItems[0], dayItems[2]],
      drinks: [],
      mappings: {},
      endings: [],
      calorieTargetKcal: 2200,
    });
    assert.equal(foodAndExerciseSummary.netCalories, 1394);
    assert.equal(foodAndExerciseSummary.calorieTargetPercent, 63);

    // Exercise-only selection: -106 / 2200 = -5% (signed negative percentage)
    const exerciseOnlySummary = computeDayViewSummary({
      items: [dayItems[2]],
      drinks: [],
      mappings: {},
      endings: [],
      calorieTargetKcal: 2200,
    });
    assert.equal(exerciseOnlySummary.netCalories, -106);
    assert.equal(exerciseOnlySummary.calorieTargetPercent, -5);

    // Missing target yields null percentage
    const noTargetSummary = computeDayViewSummary({
      items: dayItems,
      drinks: [],
      mappings: {},
      endings: [],
      calorieTargetKcal: null,
    });
    assert.equal(noTargetSummary.calorieTargetKcal, null);
    assert.equal(noTargetSummary.calorieTargetPercent, null);

    // Preference override normalization and unified JSON round-trip
    assert.equal(normalizeOptionalCalorieTarget('2,250', null), 2250);
    assert.equal(normalizeOptionalCalorieTarget('', 2200), null);
    assert.equal(normalizeOptionalCalorieTarget(null, 2200), null);
    assert.equal(normalizeOptionalCalorieTarget(undefined, 2200), 2200);
    assert.equal(normalizeOptionalCalorieTarget(50, 2200), 2200); // out of range retains fallback

    const defaults = createDefaultPreferences();
    assert.equal(defaults.dailyCalorieTargetOverride, null);
    const customized = normalizePreferences({ dailyCalorieTargetOverride: 2150 }, defaults);
    assert.equal(customized.dailyCalorieTargetOverride, 2150);

    const exported = buildUnifiedPreferencesExport({
      preferences: customized,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    const reimported = parseUnifiedPreferencesImport(JSON.stringify(exported), {
      preferences: defaults,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    assert.equal(reimported.snapshot.preferences.dailyCalorieTargetOverride, 2150);
  });

  await test('Define Icon regex escaping and Preferences -> Icons rule pre-fill / existing lookup', () => {
    const trickyName = 'Oats (100% Organic) + Honey [2.5g]';
    const escaped = escapeRegexLiteral(trickyName);
    assert.equal(validateIconRegexPattern(escaped).valid, true);
    assert.equal(testIconRegexMatch(escaped, trickyName), true);
    assert.equal(testIconRegexMatch(escaped, 'Oats 100% Organic + Honey 2X5g'), false);

    const catalog = new IconCatalogService(
      {
        get: async () => ({}),
        set: async () => {},
        remove: async () => {},
        loadOrMigrateExclusions: async () => [],
        saveExclusions: async (items: string[]) => items,
        onChange: () => () => {},
        dispose: () => {},
      },
      {
        sendRuntimeMessage: async <Res = unknown>() => ({ success: false }) as Res,
        sendTabMessage: async <Res = unknown>() => null as Res | null,
        queryActiveTab: async () => null,
        openTab: () => {},
        onMessage: () => () => {},
        dispose: () => {},
      }
    );
    const iconsTab = new PreferencesIconsTab(catalog);
    const icons = createDefaultDayViewIcons();
    icons.rules.push({
      id: 'rule-coffee',
      name: 'Espresso Coffee',
      target: 'food',
      pattern: 'espresso',
      icon: { kind: 'emoji', value: '☕' },
    });

    // New rule pre-fill: sets name, escaped regex pattern, and target 'any'
    const created = iconsTab.openOrCreateRuleForEntry(trickyName, icons);
    assert.equal(created.mode, 'new');
    assert.equal(created.ruleName, trickyName);
    assert.equal(created.pattern, escaped);
    assert.equal(created.target, 'any');
    assert.equal(testIconRegexMatch(created.pattern, trickyName), true);

    // Existing rule lookup (case-insensitive by setting name): selects existing rule for editing
    const existing = iconsTab.openOrCreateRuleForEntry('  espresso coffee  ', icons);
    assert.equal(existing.mode, 'existing');
    assert.equal(existing.ruleName, 'Espresso Coffee');
    assert.equal(existing.pattern, 'espresso');
    assert.equal(existing.target, 'food');

    catalog.dispose();
  });

  await test('Day View Add Food serving gram scaling, nutrition preview, meal groups, and time helpers', () => {
    const gramMeasure = { id: 1, name: 'g', amount: 1, value: 1 };
    const cupMeasure = { id: 2, name: 'cup', amount: 1, value: 240 };
    const multiAmountMeasure = { id: 3, name: '100 g', amount: 100, value: 100 };

    assert.equal(getMeasureGramsPerUnit(gramMeasure), 1);
    assert.equal(getMeasureGramsPerUnit(cupMeasure), 240);
    assert.equal(getMeasureGramsPerUnit(multiAmountMeasure), 1);
    assert.equal(computeFoodServingGrams(gramMeasure, 150), 150);
    assert.equal(computeFoodServingGrams(cupMeasure, 0.5), 120);
    assert.equal(computeFoodServingGrams(null, 2), 2);
    assert.equal(computeFoodServingGrams(cupMeasure, -5), 0);

    const oatsProfile = {
      foodId: 5001,
      name: 'Rolled Oats',
      nutrients: {
        208: 389,
        203: 16.9,
        205: 66.3,
        291: 10.6,
        204: 6.9,
        606: 1.2,
      },
      cachedAt: 1000,
    };

    const preview = computeFoodServingPreview(oatsProfile, cupMeasure, 0.5, 2200);
    assert.equal(preview.grams, 120);
    assert.equal(Math.round(preview.calories), Math.round(389 * 1.2));
    assert.ok(Math.abs(preview.proteinG - 16.9 * 1.2) < 1e-6);
    assert.ok(Math.abs(preview.netCarbsG - (66.3 - 10.6) * 1.2) < 1e-6);
    assert.ok(Math.abs(preview.fatG - 6.9 * 1.2) < 1e-6);
    assert.ok(Math.abs(preview.satFatG - 1.2 * 1.2) < 1e-6);
    assert.equal(preview.targetPercent, Math.round((389 * 1.2 / 2200) * 100));

    const noProfilePreview = computeFoodServingPreview(null, gramMeasure, 50, 2200);
    assert.equal(noProfilePreview.grams, 50);
    assert.equal(noProfilePreview.calories, 0);
    assert.equal(noProfilePreview.targetPercent, null);

    // Meal group options from DOM headers + servings max orders
    const domOptions = buildDayMealGroupOptions(
      null,
      [
        { servingId: 's1', foodId: 1, measureId: 1, quantity: 100, group: 1, order: 3, time: '08:00' },
        { servingId: 's2', foodId: 2, measureId: 1, quantity: 50, group: 1, order: 1, time: '08:05' },
      ],
      ['Uncategorized', 'Breakfast', 'Lunch']
    );
    assert.deepEqual(domOptions, [
      { index: 0, label: 'Uncategorized', nextOrder: 1 },
      { index: 1, label: 'Breakfast', nextOrder: 4 },
      { index: 2, label: 'Lunch', nextOrder: 1 },
    ]);

    // Empty day falls back to group 0 Uncategorized
    const emptyOptions = buildDayMealGroupOptions(null, []);
    assert.deepEqual(emptyOptions, [{ index: 0, label: 'Uncategorized', nextOrder: 1 }]);

    assert.equal(getDefaultQuantityForMeasure(gramMeasure), 100);
    assert.equal(getDefaultQuantityForMeasure(cupMeasure), 1);
    assert.equal(formatMeasureOptionLabel(gramMeasure), 'g');
    assert.equal(formatMeasureOptionLabel(cupMeasure), 'cup (240 g)');

    const parsedTime = parseTimeInputToHms('09:45');
    assert.deepEqual(parsedTime, { hour: 9, minute: 45, second: 0 });
    const fallbackDate = new Date(2026, 11, 29, 14, 22, 0);
    assert.deepEqual(parseTimeInputToHms('invalid', fallbackDate), {
      hour: 14,
      minute: 22,
      second: 0,
    });
  });

  await test('Single-row Food Nutrition Inspector all-87 prefs expansion and TSV builder', () => {
    const basePrefs = createDefaultDayViewNutrients();
    const allEnabled = buildAllNutrientsEnabledPrefs(basePrefs);

    assert.equal(Object.keys(allEnabled).length, NUTRIENT_CATALOG.length);
    assert.equal(countEnabledNutrients(allEnabled), NUTRIENT_CATALOG.length);
    // Preserves customized unit/RDA from user preferences
    basePrefs.vitamin_d = { enabled: false, unit: 'µg', rda: 25, max: 100 };
    const expanded = buildAllNutrientsEnabledPrefs(basePrefs);
    assert.equal(expanded.vitamin_d.enabled, true);
    assert.equal(expanded.vitamin_d.unit, 'µg');
    assert.equal(expanded.vitamin_d.rda, 25);

    const profile = {
      foodId: 888,
      name: 'Salmon Fillet',
      nutrients: { 203: 20, 204: 13, 606: 3.1, 324: 526, 418: 3.2 },
      cachedAt: 1000,
    };
    const serving = {
      servingId: 'srv-1',
      foodId: 888,
      measureId: 1,
      quantity: 150,
      group: 2,
      order: 1,
      time: '18:30',
    };
    const summary = computeDayNutrientSummary(
      [serving],
      new Map([[888, profile]]),
      expanded,
      createDefaultNutrientGroupOrder()
    );
    const tsv = buildFoodInspectorTsv({
      foodName: 'Salmon Fillet',
      amountText: '150 g',
      caloriesText: '312 kcal',
      groups: summary.groups,
    });
    assert.ok(tsv.startsWith('Food\tSalmon Fillet\nServing\t150 g\nCalories\t312 kcal\n'));
    assert.ok(tsv.includes('Protein\tProtein\t30\tg\t'));
    assert.ok(tsv.includes('Vitamins\tB12 (Cobalamin)\t4.8\tµg\t'));
  });

  await test('Add Food translationId serialization, food source exclusions, and empty diary meal groups', () => {
    // 1. translationId extraction & GWT-RPC updateDiaryEntry serialization (preserves synonym display names like Apple Cider Vinegar)
    assert.equal(extractHitTranslationId({ id: 10, name: 'Apple Cider Vinegar', translationId: 54321 }), 54321);
    assert.equal(extractHitTranslationId({ id: 10, name: 'Apple Cider Vinegar', foodTranslationId: 12345 }), 12345);
    assert.equal(extractHitTranslationId({ id: 10, name: 'Apple Cider Vinegar', synonymId: 777 }), 777);
    assert.equal(extractHitTranslationId({ id: 10, name: 'Cider Vinegar' }), 0);

    const payloadWithTranslation = buildUpdateDiaryPayload({
      authToken: 'baaf71e013d4cfe6e45a62ad5b25ebee',
      userId: 99,
      foodId: 444,
      measureId: 555,
      quantity: 15,
      year: 2026,
      month: 12,
      day: 29,
      hour: 8,
      minute: 30,
      second: 0,
      group: 1,
      order: 2,
      translationId: 54321,
    });
    assert.ok(payloadWithTranslation.endsWith('|54321|'), `Expected payload to end with |54321|, got: ${payloadWithTranslation.slice(-30)}`);

    const payloadDefaultTranslation = buildUpdateDiaryPayload({
      authToken: 'baaf71e013d4cfe6e45a62ad5b25ebee',
      userId: 99,
      foodId: 444,
      measureId: 555,
      quantity: 15,
      year: 2026,
      month: 12,
      day: 29,
      hour: 8,
      minute: 30,
      second: 0,
      group: 1,
      order: 2,
    });
    assert.ok(payloadDefaultTranslation.endsWith('|0|'), `Expected payload to end with |0|, got: ${payloadDefaultTranslation.slice(-30)}`);

    // 2. Food source normalization, badge tiers, Lab & Custom preset, and hit exclusion
    assert.equal(normalizeFoodSourceKey('NCCDB'), 'NCCDB');
    assert.equal(normalizeFoodSourceKey('USDA'), 'USDA');
    assert.equal(normalizeFoodSourceKey('CUSTOM'), 'CUSTOM');
    assert.equal(normalizeFoodSourceKey('Branded Foods'), 'USDA_BRANDED');
    assert.equal(normalizeFoodSourceKey('CRDB'), 'CRDB');
    assert.equal(normalizeFoodSourceKey('UnknownSourceXYZ'), 'UNKNOWNSOURCEXYZ');
    assert.equal(normalizeFoodSourceKey(''), 'OTHER');
    assert.equal(normalizeFoodSourceKey('NCCDB', { recipe: true }), 'RECIPE');

    assert.equal(getFoodSourceDisplayMeta('NCCDB').tier, 'lab');
    assert.equal(getFoodSourceDisplayMeta('CUSTOM').label, 'Custom Food');
    assert.equal(getFoodSourceDisplayMeta('CNF').tier, 'national');
    assert.equal(getFoodSourceDisplayMeta('CRDB').tier, 'branded');
    assert.equal(getFoodSourceDisplayMeta('MyVendorDB').label, 'MyVendorDB');
    assert.equal(getFoodSourceDisplayMeta('MyVendorDB').tier, 'branded');

    const labOnlyExcluded = getLabCustomExcludedFoodSources();
    assert.equal(labOnlyExcluded.includes('NCCDB'), false);
    assert.equal(labOnlyExcluded.includes('USDA'), false);
    assert.equal(labOnlyExcluded.includes('CUSTOM'), false);
    assert.equal(labOnlyExcluded.includes('RECIPE'), false);
    assert.equal(labOnlyExcluded.includes('CRDB'), true);
    assert.equal(labOnlyExcluded.includes('UPC'), true);
    assert.equal(labOnlyExcluded.includes('OTHER'), true);

    assert.equal(isFoodSearchHitExcluded({ source: 'NCCDB' }, labOnlyExcluded), false);
    assert.equal(isFoodSearchHitExcluded({ source: 'CUSTOM' }, labOnlyExcluded), false);
    assert.equal(isFoodSearchHitExcluded({ source: 'CRDB', recipe: true }, labOnlyExcluded), false);
    assert.equal(isFoodSearchHitExcluded({ source: 'CRDB' }, labOnlyExcluded), true);
    assert.equal(isFoodSearchHitExcluded({ source: 'UnrecognizedDB' }, labOnlyExcluded), true);
    assert.equal(isFoodSearchHitExcluded({ source: 'CRDB' }, []), false);

    assert.equal(
      areExcludedFoodSourcesEqual(['CRDB', 'USDA_BRANDED'], ['usda_branded', 'crdb', 'CRDB']),
      true
    );
    assert.deepEqual(normalizeExcludedFoodSources(['crdb', '  ', 'upc', 'CRDB']), ['CRDB', 'UPC']);

    // Unified preferences JSON export/import preserves excludedFoodSources
    const basePrefs = createDefaultPreferences();
    basePrefs.excludedFoodSources = ['CRDB', 'UPC', 'OTHER'];
    const exportedBundle = buildUnifiedPreferencesExport({
      preferences: basePrefs,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    const reimportedBundle = parseUnifiedPreferencesImport(JSON.stringify(exportedBundle), {
      preferences: createDefaultPreferences(),
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    assert.deepEqual(reimportedBundle.snapshot.preferences.excludedFoodSources, ['CRDB', 'UPC', 'OTHER']);

    // 3. buildDayMealGroupOptions includes empty groups from snapshot.groups / fallbackGroupNames and aligns 1-based offsets when Uncategorized is hidden
    const emptyGroupOptions = buildDayMealGroupOptions(
      {
        isoDate: '2026-12-29',
        date: { year: 2026, month: 12, day: 29 },
        groups: ['Breakfast', 'Lunch', 'Dinner', 'Snacks'],
        foods: [
          { kind: 'food', meal: 'Breakfast', time: '08:00', name: 'Oats', weight: 60, weightType: 'g', calories: 225, calorieType: 'kcal' },
        ],
        notes: [],
        foodCount: 1,
        exerciseCount: 0,
        noteCount: 0,
        totalWeightGrams: 60,
        hasGramEquivalentWeight: true,
        totalCalories: 225,
        exerciseCalories: 0,
        netCalories: 225,
        calorieType: 'kcal',
        macros: { fatPercent: '', carbsPercent: '', proteinPercent: '', saturatedFat: '' },
        syncedAtIso: '2026-12-29T08:00:00.000Z',
      },
      [{ servingId: 's1', foodId: 1, measureId: 1, quantity: 60, group: 1, order: 2, time: '08:00' }],
      [],
      ['Breakfast', 'Lunch', 'Dinner', 'Snacks']
    );
    assert.deepEqual(emptyGroupOptions, [
      { index: 1, label: 'Breakfast', nextOrder: 3 },
      { index: 2, label: 'Lunch', nextOrder: 1 },
      { index: 3, label: 'Dinner', nextOrder: 1 },
      { index: 4, label: 'Snacks', nextOrder: 1 },
    ]);

    const fallbackOnlyOptions = buildDayMealGroupOptions(null, [], [], ['Uncategorized', 'Breakfast', 'Dinner']);
    assert.deepEqual(fallbackOnlyOptions, [
      { index: 0, label: 'Uncategorized', nextOrder: 1 },
      { index: 1, label: 'Breakfast', nextOrder: 1 },
      { index: 2, label: 'Dinner', nextOrder: 1 },
    ]);
  });

  await test('Phase 1B-1: editServing / removeServing GWT-RPC wire contracts, DayServingRef preservation, quantity math, and diary chevron preference', async () => {
    const authToken = 'baaf71e013d4cfe6e45a62ad5b25ebee';

    // 1. Exact byte-for-byte match against captured Cronometer editServing wire trace
    const editPayload = buildEditServingPayload({
      authToken,
      userId: 7862,
      servingId: 'FO_6P2',
      foodId: 453687,
      measureId: 1014543,
      quantity: 151,
      year: 2026,
      month: 12,
      day: 29,
      group: 1,
      order: 1,
      hour: 11,
      minute: 10,
      second: 0,
      translationId: 2374677,
      shortVal: 60,
      flag1: 1,
      flag2: 1,
      gwtStrongName: 'C52D2FBC7F9F1326C3AAC17D1EC705B5',
    });
    const expectedEditPayload =
      `7|0|11|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|editServing|java.lang.String/2004016611|com.cronometer.shared.entries.models.Serving/2895043750|I|${authToken}|com.cronometer.shared.entries.models.Day/782579793|java.lang.Short/551743396|com.cronometer.shared.entries.models.Time/1552252503|1|2|3|4|3|5|6|7|8|6|9|29|12|2026|1|1|10|60|65537|11|11|10|0|7862|151|453687|FO_6P2|1014543|2374677|7862|`;
    assert.equal(editPayload, expectedEditPayload);

    // 2. editServing variant with null shortVal and null time omits Short/Time from string table and emits 0 placeholders
    const editWithoutOptionalFields = buildEditServingPayload({
      authToken,
      userId: 7862,
      servingId: 'FO_6P2',
      foodId: 453687,
      measureId: 1014543,
      quantity: 200,
      year: 2026,
      month: 12,
      day: 29,
      group: 2,
      order: 3,
      hour: null,
      minute: null,
      second: null,
      shortVal: null,
      translationId: 0,
      gwtStrongName: 'C52D2FBC7F9F1326C3AAC17D1EC705B5',
    });
    const expectedMinimalEdit =
      `7|0|9|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|editServing|java.lang.String/2004016611|com.cronometer.shared.entries.models.Serving/2895043750|I|${authToken}|com.cronometer.shared.entries.models.Day/782579793|1|2|3|4|3|5|6|7|8|6|9|29|12|2026|1|1|0|131075|0|7862|200|453687|FO_6P2|1014543|0|7862|`;
    assert.equal(editWithoutOptionalFields, expectedMinimalEdit);

    // 3. parseGwtRpcContextFromBody extracts shortType, servingType, dayType, timeType from editServing body
    const parsedEditContext = parseGwtRpcContextFromBody(editPayload);
    assert.equal(parsedEditContext.shortType, 'java.lang.Short/551743396');
    assert.equal(parsedEditContext.servingType, 'com.cronometer.shared.entries.models.Serving/2895043750');
    assert.equal(parsedEditContext.dayType, 'com.cronometer.shared.entries.models.Day/782579793');
    assert.equal(parsedEditContext.timeType, 'com.cronometer.shared.entries.models.Time/1552252503');

    // 4. Exact byte-for-byte match against captured Cronometer removeServing wire trace
    const removePayload = buildRemoveServingPayload({
      authToken,
      userId: 7862,
      servingId: 'FPQRO5',
      gwtStrongName: 'C52D2FBC7F9F1326C3AAC17D1EC705B5',
    });
    const expectedRemovePayload =
      `7|0|8|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|removeServing|java.lang.String/2004016611|J|I|${authToken}|1|2|3|4|3|5|6|7|8|FPQRO5|7862|`;
    assert.equal(removePayload, expectedRemovePayload);

    // Validation guards reject invalid serving IDs
    assert.throws(
      () => buildRemoveServingPayload({ authToken, userId: 7862, servingId: '' }),
      ValidationError
    );
    assert.throws(
      () =>
        buildEditServingPayload({
          authToken,
          userId: 7862,
          servingId: 'bad id with spaces',
          foodId: 1,
          measureId: 1,
          quantity: 10,
          year: 2026,
          month: 12,
          day: 29,
          group: 1,
          order: 1,
        }),
      ValidationError
    );

    // 5. parseGetDayInfoResponse preserves translationId, shortVal, seconds, flag1, flag2
    // GWT-RPC //OK data stream is read right-to-left (reverse order of Java field stream).
    // Forward sequence: DayInfo header [1, 3, 29, 12, 2026] followed by one Serving with Short(60) and Time(11:10:25):
    // [servingType=2, dayType=3, day=29, month=12, year=2026, flag1=1, flag2=1,
    //  shortType=4, shortVal=60, packedGroupOrder=65537, timeType=5, hour=11, min=10, sec=25,
    //  userId=7862, quantity=151, foodId=453687, servingId="FO_6P2", measureId=1014543, translationId=2374677]
    const forwardTokens: Array<number | string> = [
      1, 3, 29, 12, 2026,
      2, 3, 29, 12, 2026, 1, 1, 4, 60, 65537, 5, 11, 10, 25, 7862, 151, 453687, 'FO_6P2', 1014543, 2374677,
    ];
    const reversedTokens = [...forwardTokens].reverse();
    const stringTable = [
      'com.cronometer.shared.entries.models.DayInfo/123456',
      'com.cronometer.shared.entries.models.Serving/2895043750',
      'com.cronometer.shared.entries.models.Day/782579793',
      'java.lang.Short/551743396',
      'com.cronometer.shared.entries.models.Time/1552252503',
    ];
    const syntheticDayInfo = `//OK${JSON.stringify([...reversedTokens, stringTable, 0, 7])}`;
    const parsedDayInfo = parseGetDayInfoResponse(syntheticDayInfo);
    assert.ok(parsedDayInfo);
    assert.deepEqual(parsedDayInfo.date, { year: 2026, month: 12, day: 29 });
    assert.equal(parsedDayInfo.servings.length, 1);
    const parsedServing = parsedDayInfo.servings[0];
    assert.equal(parsedServing.servingId, 'FO_6P2');
    assert.equal(parsedServing.foodId, 453687);
    assert.equal(parsedServing.measureId, 1014543);
    assert.equal(parsedServing.quantity, 151);
    assert.equal(parsedServing.group, 1);
    assert.equal(parsedServing.order, 1);
    assert.equal(parsedServing.time, '11:10');
    assert.equal(parsedServing.seconds, 25);
    assert.equal(parsedServing.translationId, 2374677);
    assert.equal(parsedServing.shortVal, 60);
    assert.equal(parsedServing.flag1, 1);
    assert.equal(parsedServing.flag2, 1);

    // 6. Display quantity conversion & editable quantity formatting
    assert.equal(computeDisplayQuantityFromBaseGrams({ id: 1, name: 'g', value: 1 }, 151), 151);
    assert.equal(computeDisplayQuantityFromBaseGrams({ id: 2, name: 'cup', value: 240, amount: 1 }, 120), 0.5);
    assert.equal(computeDisplayQuantityFromBaseGrams({ id: 3, name: 'tbsp', value: 30, amount: 2 }, 45), 3);
    assert.equal(computeDisplayQuantityFromBaseGrams({ id: 1, name: 'g', value: 1 }, 0), 0);
    assert.equal(formatEditableQuantity(151), '151');
    assert.equal(formatEditableQuantity(0.5), '0.5');
    assert.equal(formatEditableQuantity(1.333333), '1.333');
    assert.equal(formatEditableQuantity(0), '1');

    // 7. overrideDiaryChevronToDayView defaults to true, normalizes false, and round-trips via Unified JSON
    const defaultChevronPrefs = createDefaultPreferences();
    assert.equal(defaultChevronPrefs.overrideDiaryChevronToDayView, true);
    const normalizedFalsePrefs = normalizePreferences({ overrideDiaryChevronToDayView: false });
    assert.equal(normalizedFalsePrefs.overrideDiaryChevronToDayView, false);

    const exportedChevronBundle = buildUnifiedPreferencesExport({
      preferences: normalizedFalsePrefs,
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    const importedChevronBundle = parseUnifiedPreferencesImport(JSON.stringify(exportedChevronBundle), {
      preferences: createDefaultPreferences(),
      apiProfiles: createDefaultApiProfiles(),
      shortcodes: {},
      mappings: {},
      drinks: [],
      endings: [],
      exclusions: [],
    });
    assert.equal(importedChevronBundle.snapshot.preferences.overrideDiaryChevronToDayView, false);
  });

  await test('Phase 1B-2: serving transfer timestamps, group ordering, drag-and-drop reorder diffs, clipboard summary, and scroll collapse guard', async () => {
    const fixedNow = new Date(2026, 11, 29, 14, 25, 9);

    // 1. parseServingTimeParts
    assert.deepEqual(parseServingTimeParts('08:15', 30), { hour: 8, minute: 15, second: 30 });
    assert.deepEqual(parseServingTimeParts('23:59:45'), { hour: 23, minute: 59, second: 45 });
    assert.equal(parseServingTimeParts(''), null);
    assert.equal(parseServingTimeParts('25:00'), null);

    // 2. resolvePastedTimestamp rules
    // Different date with preserveOriginalTime=true -> keeps original timestamp
    assert.deepEqual(
      resolvePastedTimestamp({
        originalTime: '07:45',
        originalSeconds: 12,
        sourceIsoDate: '2026-12-28',
        targetIsoDate: '2026-12-29',
        sourceGroupIndex: 1,
        targetGroupIndex: 2,
        preserveOriginalTime: true,
        now: fixedNow,
      }),
      { hour: 7, minute: 45, second: 12 }
    );

    // Same date, SAME group (duplicate) with preserveOriginalTime=true -> keeps original timestamp
    assert.deepEqual(
      resolvePastedTimestamp({
        originalTime: '07:45',
        originalSeconds: 0,
        sourceIsoDate: '2026-12-29',
        targetIsoDate: '2026-12-29',
        sourceGroupIndex: 1,
        targetGroupIndex: 1,
        preserveOriginalTime: true,
        now: fixedNow,
      }),
      { hour: 7, minute: 45, second: 0 }
    );

    // Same date, DIFFERENT group with preserveOriginalTime=true -> uses current time
    assert.deepEqual(
      resolvePastedTimestamp({
        originalTime: '07:45',
        originalSeconds: 0,
        sourceIsoDate: '2026-12-29',
        targetIsoDate: '2026-12-29',
        sourceGroupIndex: 1,
        targetGroupIndex: 3,
        preserveOriginalTime: true,
        now: fixedNow,
      }),
      { hour: 14, minute: 25, second: 9 }
    );

    // preserveOriginalTime=false -> always uses current time even across dates
    assert.deepEqual(
      resolvePastedTimestamp({
        originalTime: '07:45',
        originalSeconds: 0,
        sourceIsoDate: '2026-12-28',
        targetIsoDate: '2026-12-29',
        sourceGroupIndex: 1,
        targetGroupIndex: 1,
        preserveOriginalTime: false,
        now: fixedNow,
      }),
      { hour: 14, minute: 25, second: 9 }
    );

    // 3. computeSequentialGroupOrders
    const sampleServings = [
      { servingId: 's1', foodId: 10, measureId: 1, quantity: 100, group: 1, order: 1, time: '08:00' },
      { servingId: 's2', foodId: 20, measureId: 1, quantity: 50, group: 1, order: 2, time: '08:05' },
      { servingId: 's3', foodId: 30, measureId: 1, quantity: 75, group: 1, order: 3, time: '08:10' },
      { servingId: 's4', foodId: 40, measureId: 1, quantity: 200, group: 2, order: 4, time: '12:30' },
    ];
    assert.deepEqual(computeSequentialGroupOrders(sampleServings, 1, 2), [4, 5]);
    assert.deepEqual(computeSequentialGroupOrders(sampleServings, 2, 3), [5, 6, 7]);
    assert.deepEqual(computeSequentialGroupOrders(sampleServings, 4, 2), [1, 2]);

    // 4. computeReorderedGroupUpdates: move s3 before s1 within group 1
    const withinGroupChanges = computeReorderedGroupUpdates({
      allServings: sampleServings,
      draggedServingIds: ['s3'],
      targetGroupIndex: 1,
      targetServingId: 's1',
      dropPosition: 'before',
    });
    assert.deepEqual(
      withinGroupChanges.map((c) => ({ id: c.serving.servingId, group: c.newGroup, order: c.newOrder })),
      [
        { id: 's3', group: 1, order: 1 },
        { id: 's1', group: 1, order: 2 },
        { id: 's2', group: 1, order: 3 },
      ]
    );

    // Dragging s1 & s2 onto empty group 4 appends them as orders 1 and 2
    const crossGroupChanges = computeReorderedGroupUpdates({
      allServings: sampleServings,
      draggedServingIds: ['s1', 's2'],
      targetGroupIndex: 4,
      targetServingId: null,
      dropPosition: 'end',
    });
    assert.deepEqual(
      crossGroupChanges.map((c) => ({ id: c.serving.servingId, group: c.newGroup, order: c.newOrder })),
      [
        { id: 's1', group: 4, order: 1 },
        { id: 's2', group: 4, order: 2 },
      ]
    );

    // Dropping onto itself is a no-op
    assert.deepEqual(
      computeReorderedGroupUpdates({
        allServings: sampleServings,
        draggedServingIds: ['s2'],
        targetGroupIndex: 1,
        targetServingId: 's2',
        dropPosition: 'after',
      }),
      []
    );

    // 5. buildClipboardSummaryLabel
    assert.equal(buildClipboardSummaryLabel(null), '');
    assert.equal(
      buildClipboardSummaryLabel({
        sourceIsoDate: '2026-12-29',
        sourceGroupIndex: 1,
        sourceGroupLabel: 'Breakfast',
        entries: [
          {
            foodId: 10,
            foodName: 'Oats',
            measureId: 1,
            quantity: 60,
            amountLabel: '60 g',
            group: 1,
            groupLabel: 'Breakfast',
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
          {
            foodId: 20,
            foodName: 'Milk',
            measureId: 1,
            quantity: 200,
            amountLabel: '200 g',
            group: 1,
            groupLabel: 'Breakfast',
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
        ],
        copiedAtMs: 1,
      }),
      '2 foods from Breakfast (Tue 29/12/2026)'
    );

    // 6. shouldCaptureDayViewScroll blocks transient 0-row / loading / height-collapse scroll clobbers
    assert.equal(
      shouldCaptureDayViewScroll({
        isRestoring: true,
        isLoading: false,
        currentScrollTop: 0,
        savedScrollTop: 420,
        scrollHeight: 1600,
        clientHeight: 700,
        currentFoodRowCount: 12,
      }),
      false
    );
    assert.equal(
      shouldCaptureDayViewScroll({
        isRestoring: false,
        isLoading: true,
        currentScrollTop: 0,
        savedScrollTop: 420,
        scrollHeight: 1600,
        clientHeight: 700,
        currentFoodRowCount: 12,
      }),
      false
    );
    assert.equal(
      shouldCaptureDayViewScroll({
        isRestoring: false,
        isLoading: false,
        currentScrollTop: 0,
        savedScrollTop: 420,
        scrollHeight: 680,
        clientHeight: 700,
        currentFoodRowCount: 12,
      }),
      false
    );
    assert.equal(
      shouldCaptureDayViewScroll({
        isRestoring: false,
        isLoading: false,
        currentScrollTop: 0,
        savedScrollTop: 420,
        scrollHeight: 1600,
        clientHeight: 700,
        currentFoodRowCount: 0,
      }),
      false
    );
    // Legitimate user scroll back to top on a populated, scrollable, non-loading view IS captured
    assert.equal(
      shouldCaptureDayViewScroll({
        isRestoring: false,
        isLoading: false,
        currentScrollTop: 0,
        savedScrollTop: 420,
        scrollHeight: 1600,
        clientHeight: 700,
        currentFoodRowCount: 12,
      }),
      true
    );
  });

  await test('Optimistic DaySyncQueue, legacy group header colour migration, and Home/End selection', async () => {
    // 1. Legacy untouched blue defaults migrate cleanly to light/dark green while preserving custom colours
    const migratedLegacy = normalizeDayViewColors({
      light: { groupHeaderBg: '#dbeafe', noteRowBg: '#fef9c3', exerciseRowBg: '#dcfce7' },
      dark: { groupHeaderBg: '#172554', noteRowBg: '#2e2611', exerciseRowBg: '#052e16' },
    });
    assert.equal(migratedLegacy.light.groupHeaderBg, '#dcfce7');
    assert.equal(migratedLegacy.light.exerciseRowBg, '#ecfdf5');
    assert.equal(migratedLegacy.dark.groupHeaderBg, '#14532d');
    assert.equal(areDayViewColorsDefault(migratedLegacy), true);

    const customPreserved = normalizeDayViewColors({
      light: { groupHeaderBg: '#fee2e2', noteRowBg: '#fef9c3', exerciseRowBg: '#dcfce7' },
      dark: { groupHeaderBg: '#1e3a8a', noteRowBg: '#2e2611', exerciseRowBg: '#052e16' },
    });
    assert.equal(customPreserved.light.groupHeaderBg, '#fee2e2');
    assert.equal(customPreserved.light.exerciseRowBg, '#dcfce7');
    assert.equal(customPreserved.dark.groupHeaderBg, '#1e3a8a');

    // 2. Arrow Up/Down + Home/End + Shift+Home/Shift+End selection
    const selectable = ['row-0', 'row-2', 'row-4', 'row-6'];
    let sel = applyArrowKeySelection(createEmptyRowSelection(), selectable, 'down', { shiftKey: false });
    assert.deepEqual([...sel.selectedIds], ['row-0']);
    sel = applyArrowKeySelection(sel, selectable, 'down', { shiftKey: true });
    assert.deepEqual([...sel.selectedIds], ['row-0', 'row-2']);
    sel = applyArrowKeySelection(sel, selectable, 'end', { shiftKey: true });
    assert.deepEqual([...sel.selectedIds], ['row-0', 'row-2', 'row-4', 'row-6']);
    assert.equal(sel.cursorId, 'row-6');
    sel = applyArrowKeySelection(sel, selectable, 'home', { shiftKey: false });
    assert.deepEqual([...sel.selectedIds], ['row-0']);
    assert.equal(sel.cursorId, 'row-0');
    sel = applyArrowKeySelection(sel, selectable, 'end', { shiftKey: false });
    assert.deepEqual([...sel.selectedIds], ['row-6']);
    sel = applyArrowKeySelection(sel, selectable, 'home', { shiftKey: true });
    assert.deepEqual([...sel.selectedIds].sort(), ['row-0', 'row-2', 'row-4', 'row-6']);

    // 3. Pure optimistic mutation helpers (add, edit, move/reorder, delete, temp-ID reconciliation)
    const tempId = createPendingServingId();
    assert.equal(isPendingServingId(tempId), true);
    assert.equal(isPendingServingId('SRV_9001'), false);

    const baseSnapshot = {
      isoDate: '2026-12-29',
      date: { year: 2026, month: 12, day: 29 },
      groups: ['Breakfast', 'Lunch', 'Dinner'],
      foods: [
        {
          kind: 'food' as const,
          meal: 'Breakfast',
          time: '08:00',
          name: 'Oats',
          weight: 50,
          weightType: 'g',
          calories: 190,
          calorieType: 'kcal',
        },
        {
          kind: 'food' as const,
          meal: 'Dinner',
          time: '19:00',
          name: 'Salmon',
          weight: 150,
          weightType: 'g',
          calories: 310,
          calorieType: 'kcal',
        },
      ],
      notes: [],
      foodCount: 2,
      exerciseCount: 0,
      noteCount: 0,
      totalWeightGrams: 200,
      hasGramEquivalentWeight: true,
      totalCalories: 500,
      exerciseCalories: 0,
      netCalories: 500,
      calorieType: 'kcal',
      macros: { fatPercent: '', carbsPercent: '', proteinPercent: '', saturatedFat: '' },
      syncedAtIso: '2026-12-29T08:00:00.000Z',
    };
    const baseServings = [
      { servingId: 's1', foodId: 10, measureId: 1, quantity: 50, group: 1, order: 1, time: '08:00' },
      { servingId: 's2', foodId: 20, measureId: 1, quantity: 150, group: 3, order: 1, time: '19:00' },
    ];

    // Add into currently-empty middle group ("Lunch") inserts between Breakfast and Dinner
    const afterAdd = applyOptimisticAddFood(
      baseSnapshot,
      baseServings,
      {
        kind: 'food',
        meal: 'Lunch',
        time: '12:30',
        name: 'Apple Cider Vinegar',
        weight: 15,
        weightType: 'g',
        calories: 3.3,
        calorieType: 'kcal',
      },
      { servingId: tempId, foodId: 30, measureId: 2, quantity: 15, group: 2, order: 1, time: '12:30' }
    );
    assert.deepEqual(
      afterAdd.snapshot.foods.map((f) => `${f.meal}:${f.name}`),
      ['Breakfast:Oats', 'Lunch:Apple Cider Vinegar', 'Dinner:Salmon']
    );
    assert.equal(afterAdd.snapshot.foodCount, 3);
    assert.equal(afterAdd.snapshot.totalCalories, 503.3);

    // Edit updates amount/calories in place
    const afterEdit = applyOptimisticEditFood(afterAdd.snapshot, afterAdd.servings, {
      rowIndex: 1,
      servingId: tempId,
      updatedItem: { weight: 30, calories: 6.6 },
      updatedServing: { quantity: 30 },
    });
    assert.equal(afterEdit.snapshot.foods[1].weight, 30);
    assert.equal(afterEdit.snapshot.totalCalories, 506.6);
    assert.equal(afterEdit.servings[2].quantity, 30);

    // Move Lunch row before Breakfast row
    const afterMove = applyOptimisticMoveOrReorderFoods(afterEdit.snapshot, afterEdit.servings, {
      movedRowIndices: [1],
      targetGroupLabel: 'Breakfast',
      targetRowIndex: 0,
      position: 'before',
      orderChanges: [
        { serving: afterEdit.servings[2], newGroup: 1, newOrder: 1 },
        { serving: afterEdit.servings[0], newGroup: 1, newOrder: 2 },
      ],
    });
    assert.deepEqual(
      afterMove.snapshot.foods.map((f) => `${f.meal}:${f.name}`),
      ['Breakfast:Apple Cider Vinegar', 'Breakfast:Oats', 'Dinner:Salmon']
    );
    assert.equal(afterMove.servings.find((s) => s.servingId === tempId)?.group, 1);

    // Delete removes row and serving and recomputes totals
    const afterDelete = applyOptimisticDeleteFoods(afterMove.snapshot, afterMove.servings, [0], [tempId]);
    assert.deepEqual(
      afterDelete.snapshot.foods.map((f) => f.name),
      ['Oats', 'Salmon']
    );
    assert.equal(afterDelete.snapshot.totalCalories, 500);
    assert.equal(afterDelete.servings.length, 2);

    // Server ID reconciliation matches newly added serving
    const reconciledId = matchReconciledServerServingId(
      [
        { servingId: 's1', foodId: 10, measureId: 1, quantity: 50, group: 1, order: 1, time: '08:00' },
        { servingId: 'SRV_NEW_77', foodId: 30, measureId: 2, quantity: 15, group: 2, order: 1, time: '12:30' },
      ],
      new Set(['s1', 's2']),
      { foodId: 30, measureId: 2, group: 2, quantity: 15 }
    );
    assert.equal(reconciledId, 'SRV_NEW_77');

    // 4. DaySyncQueue FIFO execution, temp-ID resolution, coalesced reconcile, and error callback
    const queue = new DaySyncQueue();
    const executionOrder: string[] = [];
    const statusHistory: DaySyncQueueStatus[] = [];
    const reconciledDates: string[] = [];
    const taskErrors: Array<{ iso: string; label: string; msg: string }> = [];

    queue.setCallbacks({
      onStatusChange: (status) => statusHistory.push(status),
      onIdleReconcile: async (dates) => {
        for (const d of dates) {
          reconciledDates.push(`${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`);
        }
      },
      onTaskError: (isoDate, label, err) => {
        taskErrors.push({ iso: isoDate, label, msg: err instanceof Error ? err.message : String(err) });
      },
    });

    let resolvedFollowupId = '';
    let doneResolve!: () => void;
    const batchDone = new Promise<void>((resolve) => {
      doneResolve = resolve;
    });

    queue.enqueue({
      isoDate: '2026-12-29',
      label: 'Adding Vinegar',
      run: async (ctx) => {
        executionOrder.push('add');
        await Promise.resolve();
        ctx.registerReconciledServingId('__pending_test_1', 'SRV_REAL_42');
      },
    });
    queue.enqueue({
      isoDate: '2026-12-29',
      label: 'Editing Vinegar',
      run: async (ctx) => {
        executionOrder.push('edit');
        resolvedFollowupId = ctx.resolveServingId('__pending_test_1');
        doneResolve();
      },
    });

    assert.equal(queue.hasPendingWork('2026-12-29'), true);
    await batchDone;
    // Allow drain finally + idle reconcile microtasks to settle
    await new Promise((r) => setTimeout(r, 15));

    assert.deepEqual(executionOrder, ['add', 'edit']);
    assert.equal(resolvedFollowupId, 'SRV_REAL_42');
    assert.deepEqual(reconciledDates, ['2026-12-29']);
    assert.equal(queue.hasPendingWork(), false);
    assert.ok(statusHistory.some((s) => s.state === 'syncing'));
    assert.ok(statusHistory.some((s) => s.state === 'synced'));
    assert.equal(statusHistory[statusHistory.length - 1].state, 'idle');

    // Error handling emits onTaskError and error status without hanging the queue
    queue.enqueue({
      isoDate: '2026-12-29',
      label: 'Failing task',
      run: async () => {
        throw new Error('RPC timeout');
      },
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(taskErrors.length, 1);
    assert.equal(taskErrors[0].msg, 'RPC timeout');
    assert.ok(statusHistory.some((s) => s.state === 'error' && s.lastError === 'RPC timeout'));

    queue.dispose();
  });

  await test('Unified Exercise/Note getDayInfo parsing, atomic updateOrders RPC, multi-kind drag-and-drop, and 4px drop line', async () => {
    // 1. parseGetDayInfoResponse parses Serving + Exercise + Note together from GWT-RPC reverse stack
    const st = [
      'com.cronometer.shared.entries.models.DayInfo/1', // 1
      'com.cronometer.shared.entries.models.Day/782579793', // 2
      'com.cronometer.shared.entries.models.Serving/2895043750', // 3
      'com.cronometer.shared.exercise.Exercise/2894167537', // 4
      'com.cronometer.shared.notes.Note/252681293', // 5
      'com.cronometer.shared.entries.models.Time/1552252503', // 6
      'java.lang.Short/551743396', // 7
      'yoga, Hatha, null', // 8
      '{}', // 9
      'Tuesday', // 10
    ];
    // Reverse-stack encoding: each entry's fields appear in reverse order before its typeIdx
    const servingRev = [
      0, 1060656, 'FO_6P1', 462687, 600.0, 7862, 0, 0, 18, 6, 3, 0, 7, 1, 1, 2026, 12, 29, 2, 3,
    ];
    const exerciseRev = [
      133.4, 7862, 0, 0, 9, 6, 0, 65541, 0, 7, 8, 10, 0, 0, '3hZsB', 2026, 12, 29, 2, -15.88, 0, 0, 376, 4,
    ];
    const noteRev = [
      7862, 0, 0, 7, 6, 10, 65540, 0, 7, 9, 'CllXk', 2026, 12, 29, 2, 5,
    ];
    const headerRev = [2026, 12, 29, 2, 1];
    const rawDayInfo = `//OK${JSON.stringify([...noteRev, ...exerciseRev, ...servingRev, ...headerRev, st, 0, 7])}`;
    const parsed = parseGetDayInfoResponse(rawDayInfo);
    assert.deepEqual(parsed.date, { year: 2026, month: 12, day: 29 });
    assert.equal(parsed.servings.length, 1);
    assert.equal(parsed.servings[0].servingId, 'FO_6P1');
    assert.equal(parsed.exercises.length, 1);
    assert.equal(parsed.exercises[0].entryId, '3hZsB');
    assert.equal(parsed.exercises[0].name, 'yoga, Hatha, null');
    assert.equal(parsed.exercises[0].group, 1);
    assert.equal(parsed.exercises[0].order, 5);
    assert.equal(parsed.exercises[0].time, '09:00');
    assert.equal(parsed.notes.length, 1);
    assert.equal(parsed.notes[0].entryId, 'CllXk');
    assert.equal(parsed.notes[0].text, 'Tuesday');
    assert.equal(parsed.notes[0].metadata, '{}');
    assert.equal(parsed.notes[0].group, 1);
    assert.equal(parsed.notes[0].order, 4);
    assert.equal(parsed.notes[0].time, '07:00');

    // 2. buildUpdateOrdersPayload serializes mixed Serving + Exercise + Note cleanly (including | escaping)
    const ordersPayload = buildUpdateOrdersPayload({
      authToken: '0123456789abcdef0123456789abcdef',
      userId: 7862,
      day: 29,
      month: 12,
      year: 2026,
      entries: [
        {
          kind: 'serving',
          servingId: 'FO_6P1',
          foodId: 462687,
          measureId: 1060656,
          quantity: 600,
          group: 0,
          order: 1,
          hour: 18,
          minute: 0,
          second: 0,
          translationId: 0,
          shortVal: 0,
        },
        {
          kind: 'exercise',
          entryId: '3hZsB',
          activityId: 376,
          categoryId: 0,
          extraInt: 0,
          calories: -15.88,
          field7: 0,
          field8: 0,
          minutes: 10,
          name: 'yoga, Hatha, null',
          group: 1,
          order: 1,
          source: null,
          hour: 9,
          minute: 0,
          second: 0,
          weight: 133.4,
          shortVal: 0,
        },
        {
          kind: 'note',
          entryId: 'CllXk',
          metadata: '{}',
          text: 'Tuesday | morning',
          group: 1,
          order: 2,
          hour: 7,
          minute: 0,
          second: 0,
          shortVal: 0,
        },
      ],
    });
    assert.ok(ordersPayload.includes('|updateOrders|'));
    assert.ok(ordersPayload.includes('|java.util.ArrayList/4159755760|'));
    assert.ok(ordersPayload.includes('|com.cronometer.shared.exercise.Exercise/2894167537|'));
    assert.ok(ordersPayload.includes('|com.cronometer.shared.notes.Note/252681293|'));
    assert.ok(ordersPayload.includes('|yoga, Hatha, null|'));
    assert.ok(ordersPayload.includes('|Tuesday \\! morning|'));
    assert.ok(ordersPayload.includes('|FO_6P1|'));
    assert.ok(ordersPayload.includes('|3hZsB|'));
    assert.ok(ordersPayload.includes('|CllXk|'));
    assert.ok(ordersPayload.includes('|65537|')); // group 1, order 1
    assert.ok(ordersPayload.includes('|65538|')); // group 1, order 2

    // 3. Matching & unified reordering across foods, exercises, and notes
    assert.equal(normalizeExerciseMatchName('yoga, Hatha, null'), 'yoga, hatha');
    const foods = [
      { kind: 'food' as const, meal: 'Breakfast', time: '08:00', name: 'Oats', weight: 60, weightType: 'g', calories: 220, calorieType: 'kcal' },
      { kind: 'exercise' as const, meal: 'Breakfast', time: '09:00', name: 'yoga, Hatha', weight: 10, weightType: 'minutes', calories: -15.9, calorieType: 'kcal' },
      { kind: 'note' as const, meal: 'Lunch', time: '07:00', name: 'Tuesday', weight: null, weightType: '', calories: null, calorieType: '' },
    ];
    const servingsList = [
      { servingId: 'FO_6P1', foodId: 462687, measureId: 1060656, quantity: 60, group: 0, order: 1, time: '08:00' },
    ];
    const exercisesList = [{ ...parsed.exercises[0], group: 0, order: 2 }];
    const notesList = [{ ...parsed.notes[0], group: 1, order: 1 }];
    const profiles = new Map([
      [462687, { foodId: 462687, name: 'Oats', nutrients: { 208: 366.6 }, cachedAt: 1 }],
    ]);
    const groupMap = new Map([
      ['breakfast', 0],
      ['lunch', 1],
    ]);

    const matched = matchDayRowsToOrderedEntries({
      foods,
      rowIndices: [0, 1, 2],
      servings: servingsList,
      exercises: exercisesList,
      notes: notesList,
      profilesById: profiles,
      mealGroupIndexByName: groupMap,
    });
    assert.equal(matched.get(0)?.key, 'food:FO_6P1');
    assert.equal(matched.get(1)?.key, 'exercise:3hZsB');
    assert.equal(matched.get(2)?.key, 'note:CllXk');

    const allEntries = buildDayOrderedEntryRefs(servingsList, exercisesList, notesList);

    // Drop food BEFORE the note in Lunch (cross-group move renumbers Breakfast too!)
    const dropBeforeNote = computeUnifiedReorderedGroupUpdates({
      allEntries,
      draggedKeys: ['food:FO_6P1'],
      targetGroupIndex: 1,
      targetKey: 'note:CllXk',
      dropPosition: 'before',
    });
    assert.deepEqual(
      dropBeforeNote.map((c) => ({ key: c.entry.key, group: c.newGroup, order: c.newOrder })),
      [
        { key: 'exercise:3hZsB', group: 0, order: 1 }, // source group renumbered
        { key: 'food:FO_6P1', group: 1, order: 1 },
        { key: 'note:CllXk', group: 1, order: 2 },
      ]
    );

    // Drag exercise into Lunch AFTER the note
    const dragExerciseAfterNote = computeUnifiedReorderedGroupUpdates({
      allEntries,
      draggedKeys: ['exercise:3hZsB'],
      targetGroupIndex: 1,
      targetKey: 'note:CllXk',
      dropPosition: 'after',
    });
    assert.deepEqual(
      dragExerciseAfterNote.map((c) => ({ key: c.entry.key, group: c.newGroup, order: c.newOrder })),
      [{ key: 'exercise:3hZsB', group: 1, order: 2 }]
    );

    // Optimistic multi-kind reorder moves the exercise row and updates exercises cache
    const snap = {
      isoDate: '2026-12-29',
      date: { year: 2026, month: 12, day: 29 },
      groups: ['Breakfast', 'Lunch'],
      foods,
      notes: ['Tuesday'],
      foodCount: 1,
      exerciseCount: 1,
      noteCount: 1,
      totalWeightGrams: 60,
      hasGramEquivalentWeight: true,
      totalCalories: 220,
      exerciseCalories: 15.9,
      netCalories: 204.1,
      calorieType: 'kcal',
      syncedAtIso: '2026-12-29T08:00:00.000Z',
    };
    const optMoved = applyOptimisticMoveOrReorderEntries(
      snap,
      { servings: servingsList, exercises: exercisesList, notes: notesList },
      {
        movedRowIndices: [1],
        targetGroupLabel: 'Lunch',
        targetRowIndex: 2,
        position: 'after',
        orderChanges: dragExerciseAfterNote,
      }
    );
    assert.deepEqual(
      optMoved.snapshot.foods.map((f) => `${f.meal}:${f.name}`),
      ['Breakfast:Oats', 'Lunch:Tuesday', 'Lunch:yoga, Hatha']
    );
    assert.equal(optMoved.exercises[0].group, 1);
    assert.equal(optMoved.exercises[0].order, 2);

    // 4. Next order across mixed entries + 4px drop indicator CSS
    assert.deepEqual(
      computeNextGroupOrderForAllEntries(servingsList, exercisesList, notesList, 0, 2),
      [3, 4]
    );
    const dvCss = buildDayViewCss();
    assert.ok(dvCss.includes('box-shadow: inset 0 4px 0 0 var(--dv-blue);'));
    assert.ok(dvCss.includes('box-shadow: inset 0 -4px 0 0 var(--dv-blue);'));
  });

  await test('Phase 1C-1 Notes CRUD protocol, GWT base-64 codec, optimistic note CRUD, mixed clipboard, and Exercise API watcher', () => {
    // 1. GWT base-64 long codec verified against live Cronometer noteId captures
    assert.equal(encodeGwtBase64Long(0), 'A');
    assert.equal(decodeGwtBase64Long('A'), 0);
    assert.equal(encodeGwtBase64Long(43427813), 'Clqfl');
    assert.equal(decodeGwtBase64Long('Clqfl'), 43427813);
    assert.equal(decodeGwtBase64Long(encodeGwtBase64Long(43427984)), 43427984);
    assert.throws(() => encodeGwtBase64Long(-1), ValidationError);
    assert.throws(() => decodeGwtBase64Long('bad!id'), ValidationError);

    // 2. generateAuthorizationToken payload & response parser
    const authTokenPayload = buildGenerateAuthTokenPayload({
      authToken: 'a5a69986ecd95ef3d52ae26b32b8376d',
      userId: 7862,
      expirySeconds: 500,
      scopeOrdinal: 5,
    });
    assert.equal(
      authTokenPayload,
      '7|0|8|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|generateAuthorizationToken|java.lang.String/2004016611|I|com.cronometer.shared.user.AuthScope/2065601159|a5a69986ecd95ef3d52ae26b32b8376d|1|2|3|4|4|5|6|6|7|8|7862|500|7|5|'
    );
    assert.equal(
      parseGenerateAuthTokenResponse('//OK[1,["3a6700614e5b4e4dccfe9428a3aa486c"],0,7]'),
      '3a6700614e5b4e4dccfe9428a3aa486c'
    );
    assert.equal(parseGenerateAuthTokenResponse('//EX[1,2,3]'), null);

    // 3. removeNote GWT-RPC payload
    const removeNotePayload = buildRemoveNotePayload({
      authToken: 'a5a69986ecd95ef3d52ae26b32b8376d',
      noteEntryId: 'Clqfl',
      userId: 7862,
    });
    assert.equal(
      removeNotePayload,
      '7|0|8|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|removeNote|java.lang.String/2004016611|J|I|a5a69986ecd95ef3d52ae26b32b8376d|1|2|3|4|3|5|6|7|8|Clqfl|7862|'
    );

    // 4. /photoupload FormData fields (Add & Edit) + JSON/<pre> response parser
    const addFields = buildSaveNoteFormFields({
      nonce: 'f963176766d2bf40efd5f27546ed226c',
      noteId: 0,
      dayIso: '2026-12-29',
      group: 1,
      order: 11,
      noteText: 'test note 8',
      hour: 16,
      minute: 18,
      second: 0,
    });
    assert.equal(addFields.action, 'diaryImage');
    assert.equal(addFields.noteId, '0');
    assert.equal(addFields.order, String(packGroupOrder(1, 11)));
    assert.equal(addFields.deleteExistingPhoto, 'false');
    assert.equal(addFields.time, '16:18:00');
    assert.equal(addFields.source, 'web');

    const editFields = buildSaveNoteFormFields({
      nonce: 'f963176766d2bf40efd5f27546ed226c',
      noteId: 43427984,
      dayIso: '2026-12-29',
      group: 2,
      order: 3,
      noteText: 'edited note',
      hour: null,
      minute: null,
      second: null,
    });
    assert.equal(editFields.noteId, '43427984');
    assert.equal(editFields.time, '');
    assert.equal(editFields.deleteExistingPhoto, 'false');

    const rawUploadResp = parsePhotoUploadNoteResponse(
      '{"offset":0,"meta":{},"noteId":43427984,"text":"test note 8","time":"16:18:00","userId":7862,"day":"2026-12-29","order":65547}'
    );
    assert.ok(rawUploadResp);
    assert.equal(rawUploadResp.noteId, 43427984);
    assert.equal(rawUploadResp.entryId, encodeGwtBase64Long(43427984));
    assert.equal(rawUploadResp.group, 1);
    assert.equal(rawUploadResp.order, 11);
    assert.equal(rawUploadResp.time, '16:18');

    const preWrappedResp = parsePhotoUploadNoteResponse(
      '<html><body><pre>{"noteId":43427813,"text":"Tuesday","time":"","order":131073}</pre></body></html>'
    );
    assert.ok(preWrappedResp);
    assert.equal(preWrappedResp.entryId, 'Clqfl');
    assert.equal(preWrappedResp.group, 2);
    assert.equal(preWrappedResp.order, 1);
    assert.equal(preWrappedResp.time, '');

    const htmlEscapedResp = parsePhotoUploadNoteResponse(
      '{&quot;offset&quot;:0,&quot;meta&quot;:{},&quot;noteId&quot;:43440215,&quot;text&quot;:&quot;test &amp; &#39;ok&#39; &lt;1&gt;&quot;,&quot;time&quot;:&quot;10:58:00&quot;,&quot;userId&quot;:7862,&quot;day&quot;:&quot;2026-12-30&quot;,&quot;order&quot;:65547}'
    );
    assert.ok(htmlEscapedResp);
    assert.equal(htmlEscapedResp.noteId, 43440215);
    assert.equal(htmlEscapedResp.entryId, encodeGwtBase64Long(43440215));
    assert.equal(htmlEscapedResp.text, "test & 'ok' <1>");
    assert.equal(htmlEscapedResp.time, '10:58');
    assert.equal(htmlEscapedResp.group, 1);
    assert.equal(htmlEscapedResp.order, 11);

    // 5. Optimistic Add / Edit / Mixed Delete for notes
    const baseSnap = {
      isoDate: '2026-12-29',
      date: { year: 2026, month: 12, day: 29 },
      groups: ['Breakfast', 'Lunch'],
      foods: [
        {
          kind: 'food' as const,
          meal: 'Breakfast',
          time: '08:00',
          name: 'Oats',
          weight: 50,
          weightType: 'g',
          calories: 190,
          calorieType: 'kcal',
        },
      ],
      notes: [],
      foodCount: 1,
      exerciseCount: 0,
      noteCount: 0,
      totalWeightGrams: 50,
      hasGramEquivalentWeight: true,
      totalCalories: 190,
      exerciseCalories: 0,
      netCalories: 190,
      calorieType: 'kcal',
      syncedAtIso: '2026-12-29T08:00:00.000Z',
    };
    const baseServings = [
      { servingId: 'FO_1', foodId: 10, measureId: 1, quantity: 50, group: 0, order: 1, time: '08:00' },
    ];
    const addedNote = applyOptimisticAddNote(
      baseSnap,
      [],
      {
        kind: 'note',
        meal: 'Breakfast',
        time: '08:15',
        name: 'Morning check-in',
        weight: null,
        weightType: '',
        calories: null,
        calorieType: '',
      },
      {
        entryId: '__pending_note_1',
        userId: 7862,
        text: 'Morning check-in',
        metadata: null,
        group: 0,
        order: 2,
        time: '08:15',
        seconds: 0,
        shortVal: 0,
      }
    );
    assert.equal(addedNote.snapshot.noteCount, 1);
    assert.equal(addedNote.snapshot.foodCount, 1);
    assert.equal(addedNote.notes.length, 1);

    const editedNote = applyOptimisticEditNote(addedNote.snapshot, addedNote.notes, {
      rowIndex: 1,
      entryId: '__pending_note_1',
      updatedItem: { meal: 'Lunch', time: '12:30', name: 'Updated check-in' },
      updatedNote: { text: 'Updated check-in', group: 1, order: 1, time: '12:30' },
    });
    assert.equal(editedNote.snapshot.foods[1].meal, 'Lunch');
    assert.equal(editedNote.snapshot.foods[1].name, 'Updated check-in');
    assert.equal(editedNote.notes[0].group, 1);

    const deletedMixed = applyOptimisticDeleteEntries(
      editedNote.snapshot,
      { servings: baseServings, notes: editedNote.notes },
      { rowIndices: [0, 1], servingIds: ['FO_1'], noteIds: ['__pending_note_1'] }
    );
    assert.equal(deletedMixed.snapshot.foods.length, 0);
    assert.equal(deletedMixed.servings.length, 0);
    assert.equal(deletedMixed.notes.length, 0);

    // 6. Mixed food + note clipboard summary labels
    assert.equal(
      buildClipboardSummaryLabel({
        sourceIsoDate: '2026-12-29',
        sourceGroupIndex: 0,
        sourceGroupLabel: 'Breakfast',
        copiedAtMs: 1,
        entries: [
          { kind: 'note', text: 'Hydrate', metadata: null, group: 0, groupLabel: 'Breakfast', time: '', seconds: 0 },
        ],
      }),
      '1 note from Breakfast (Tue 29/12/2026)'
    );
    assert.equal(
      buildClipboardSummaryLabel({
        sourceIsoDate: '2026-12-29',
        sourceGroupIndex: 0,
        sourceGroupLabel: 'Breakfast',
        copiedAtMs: 1,
        entries: [
          {
            kind: 'food',
            foodId: 10,
            foodName: 'Oats',
            measureId: 1,
            quantity: 50,
            amountLabel: '50 g',
            group: 0,
            groupLabel: 'Breakfast',
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
          { kind: 'note', text: 'Hydrate', metadata: null, group: 0, groupLabel: 'Breakfast', time: '', seconds: 0 },
        ],
      }),
      '1 food, 1 note from Breakfast (Tue 29/12/2026)'
    );

    // 7. Enhanced API Watcher (broadened URL filter, nonce redaction, continuous Exercise recorder)
    assert.equal(isCronometerApiUrl('https://cronometer.com/photoupload'), true);
    assert.equal(isCronometerApiUrl('https://cronometer.com/api/exercise/search?q=yoga'), true);
    assert.equal(isCronometerApiUrl('https://cronometer.com/static/app.js'), false);
    assert.equal(isCronometerApiUrl('https://cronometer.com/images/logo.png'), false);

    const redacted = redactTrace({
      id: 't1',
      timestamp: '2026-12-30T08:00:00.000Z',
      transport: 'fetch',
      method: 'POST',
      url: 'https://cronometer.com/photoupload',
      status: 200,
      requestHeaders: { 'content-type': 'multipart/form-data' },
      requestBody: 'nonce=f963176766d2bf40efd5f27546ed226c&action=diaryImage',
      responsePreview: '{"noteId":123}',
    });
    assert.ok(redacted.requestBody?.includes('<REDACTED_NONCE>'));
    assert.ok(!redacted.requestBody?.includes('f963176766d2bf40efd5f27546ed226c'));

    const exSearchTrace = {
      id: 'ex-1',
      timestamp: '2026-12-30T08:01:00.000Z',
      transport: 'fetch' as const,
      method: 'GET',
      url: 'https://cronometer.com/api/v1/exercises/search?q=yoga',
      status: 200,
      requestHeaders: {},
      responsePreview: '[{"id":376,"name":"Yoga, Hatha"}]',
    };
    const exAddTrace = {
      id: 'ex-2',
      timestamp: '2026-12-30T08:01:05.000Z',
      transport: 'xhr' as const,
      method: 'POST',
      url: 'https://cronometer.com/cronometer/app',
      status: 200,
      requestHeaders: {},
      requestBody:
        '7|0|6|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|addExercise|java.lang.String/2004016611|abcdef0123456789abcdef0123456789|1|2|3|4|',
      rpcMethod: 'addExercise',
      responsePreview: '//OK[[],0,7]',
    };
    const keepAliveTrace = {
      id: 'ka-1',
      timestamp: '2026-12-30T08:01:10.000Z',
      transport: 'xhr' as const,
      method: 'POST',
      url: 'https://cronometer.com/cronometer/app',
      status: 200,
      requestHeaders: {},
      rpcMethod: 'keepAlive',
      responsePreview: '//OK[[],0,7]',
    };

    assert.equal(classifyCronometerTrace(exSearchTrace), 'exercise');
    assert.equal(classifyCronometerTrace(exAddTrace), 'exercise');

    let profs = createDefaultApiProfiles();
    const r1 = applyTraceToApiProfiles(profs, exSearchTrace, 'exercise');
    assert.equal(r1.updated, true);
    profs = r1.nextProfiles;
    const r2 = applyTraceToApiProfiles(profs, exAddTrace, 'exercise');
    assert.equal(r2.updated, true);
    profs = r2.nextProfiles;
    const rKeep = applyTraceToApiProfiles(profs, keepAliveTrace, 'exercise');
    assert.equal(rKeep.updated, false, 'keepAlive should be ignored during Exercise watch');
    assert.equal(profs.exercise.captureCount, 2);
    assert.ok(profs.exercise.rpcMethods.includes('addExercise'));
    assert.ok(profs.exercise.endpoints.some((e) => e.includes('/api/v1/exercises/search')));
    assert.equal(profs.recentCaptures.length, 2);
  });

  await test('Phase 1C-2: Exercises GWT-RPC protocol, real getAllActivities catalog parser, MET formula, optimistic state, and 3-way clipboard', () => {
    // 1. Parse real captured Cronometer getAllActivities response fixture (211 activities, 9 groups)
    const fixturePath = path.resolve(
      process.cwd(),
      'public/assets/aistudio/Paste_December_30__2026_-_11_38AM_b47f9532'
    );
    const rawCatalog = fs.readFileSync(fixturePath, 'utf8');
    const catalog = parseGetAllActivitiesResponse(rawCatalog);
    assert.ok(catalog, 'should decode real getAllActivities response');
    assert.equal(catalog.groups.length, 9);
    assert.equal(catalog.activities.length, 211);

    const walking = catalog.activitiesById[1319];
    assert.ok(walking, 'should include General Walking (id=1319)');
    assert.equal(walking.name, 'General Walking');
    assert.equal(walking.specs.length, 4);
    assert.deepEqual(
      walking.specs.map((s) => ({ specId: s.specId, met: s.met, label: s.intensityLabel })),
      [
        { specId: 319, met: 3, label: 'Light' },
        { specId: 320, met: 4.8, label: 'Moderate' },
        { specId: 321, met: 8, label: 'Vigorous' },
        { specId: 322, met: 10, label: 'Very Vigorous' },
      ]
    );

    const resistance = catalog.activitiesById[1256];
    assert.ok(resistance, 'should include Resistance Training (id=1256)');
    assert.ok(
      resistance.specs.some((s) => s.intensityLabel === 'Strength endurance') &&
        resistance.specs.some((s) => s.intensityLabel === 'Strength / Power'),
      'should decode Strength endurance and Strength / Power intensity ordinals'
    );
    assert.equal(getActivityIntensityLabel(1), 'Light');
    assert.equal(
      formatExerciseSpecDisplayName('General Walking', walking.specs[0].intensityLabel),
      'General Walking, Light'
    );
    assert.equal(formatExerciseSpecDisplayName('General Walking', null), 'General Walking');

    // 2. Verify exact Cronometer MET calorie-burn formula against captured live traces
    const walkingBurn = computeExerciseBurnedKcal(3.0, 133.39989107248, 50);
    assert.ok(
      Math.abs(walkingBurn - 105.8910524) < 0.05,
      `expected ~105.89 kcal for General Walking Light 50 min, got ${walkingBurn}`
    );
    const calisthenics = catalog.activitiesById[1146];
    const calisthenicsSpec = calisthenics?.specs.find((s) => s.specId === 17);
    assert.ok(calisthenicsSpec, 'Calisthenics spec 17 should exist');
    const calBurn = computeExerciseBurnedKcal(calisthenicsSpec.met, 133.39989107248, 20);
    assert.ok(
      Math.abs(calBurn - 38.120778864) < 0.05,
      `expected ~38.12 kcal for Calisthenics Light 20 min, got ${calBurn}`
    );

    // 3. Build getAllActivities, addExercise, editExercise, and removeExercise GWT-RPC payloads
    const rpcBase = {
      moduleBase: 'https://cronometer.com/cronometer/',
      gwtStrongName: 'C52D2FBC7F9F1326C3AAC17D1EC705B5',
      authToken: '6911b17589c915c9f0c8911b1133ad7b',
      userId: 7862,
    };

    const getAllBody = buildGetAllActivitiesPayload({
      authToken: rpcBase.authToken,
      moduleBase: rpcBase.moduleBase,
      gwtStrongName: rpcBase.gwtStrongName,
    });
    assert.equal(
      getAllBody,
      '7|0|6|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|getAllActivities|java.lang.String/2004016611|6911b17589c915c9f0c8911b1133ad7b|1|2|3|4|1|5|6|'
    );

    const addBody = buildAddExercisePayload({
      ...rpcBase,
      day: 22,
      month: 12,
      year: 2026,
      activityId: 1319,
      activitySpecId: 319,
      calorieOverride: false,
      calories: -42.35642096,
      minutes: 20,
      name: 'General Walking, Light',
      group: 2,
      order: 1,
      hour: 11,
      minute: 25,
      second: 0,
      weightLbs: 133.39989107248,
    });
    assert.ok(addBody.includes('|addExercise|'));
    assert.ok(addBody.includes('|com.cronometer.shared.exercise.Exercise/2894167537|'));
    assert.ok(addBody.includes('|General Walking, Light|'));
    assert.ok(addBody.includes('|com.cronometer.shared.entries.models.Time/1552252503|'));
    assert.ok(
      addBody.includes(
        '|1319|319|0|-42.35642096|9|22|12|2026|A|0|0|20|10|0|131073|0|11|11|25|0|7862|133.39989107248|7862|'
      )
    );

    const addNoTimeBody = buildAddExercisePayload({
      ...rpcBase,
      day: 22,
      month: 12,
      year: 2026,
      activityId: 1319,
      activitySpecId: 319,
      calorieOverride: true,
      calories: -120,
      minutes: 45,
      name: 'General Walking, Light',
      group: 1,
      order: 2,
      hour: null,
      minute: null,
      second: null,
      weightLbs: 133.4,
    });
    assert.ok(!addNoTimeBody.includes('Time/1552252503'));
    assert.ok(
      addNoTimeBody.includes('|1319|319|1|-120|9|22|12|2026|A|0|0|45|10|0|65538|0|0|7862|133.4|7862|')
    );

    const editBody = buildEditExercisePayload({
      ...rpcBase,
      day: 22,
      month: 12,
      year: 2026,
      entryId: '3j44v',
      activityId: 1319,
      activitySpecId: 319,
      calorieOverride: false,
      calories: -105.8910524,
      minutes: 50,
      name: 'General Walking, Light',
      group: 2,
      order: 1,
      hour: 11,
      minute: 25,
      second: 0,
      weightLbs: 133.39989107248,
    });
    assert.ok(editBody.includes('|editExercise|'));
    assert.ok(
      editBody.includes(
        '|1319|319|0|-105.8910524|9|22|12|2026|3j44v|0|0|50|10|0|131073|0|11|11|25|0|7862|133.39989107248|7862|'
      )
    );

    assert.equal(parseAddExerciseResponse('//OK["3j44v",[],0,7]'), '3j44v');
    assert.equal(parseAddExerciseResponse('//EX[1,["error"],0,7]'), null);

    const removeBody = buildRemoveExercisePayload({
      ...rpcBase,
      exerciseEntryId: '3j44v',
    });
    assert.equal(
      removeBody,
      '7|0|8|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|removeExercise|java.lang.String/2004016611|J|I|6911b17589c915c9f0c8911b1133ad7b|1|2|3|4|3|5|6|7|8|3j44v|7862|'
    );

    // 4. Activity search filter & recent exercises deduplication
    const walkHits = filterExerciseCatalogActivities(catalog.activities, 'general walking');
    assert.ok(
      walkHits.length > 0 && walkHits[0].activityId === 1319,
      'exact match for general walking should rank first'
    );
    const firstGroup = catalog.groups[0];
    if (firstGroup) {
      const groupHits = filterExerciseCatalogActivities(catalog.activities, '', firstGroup.id);
      assert.ok(groupHits.length > 0 && groupHits.every((a) => a.groupId === firstGroup.id));
    }
    const deduped = deduplicateRecentExercises([
      {
        id: 1,
        activityId: 1319,
        activitySpecId: 319,
        name: 'General Walking, Light',
        minutes: 50,
        burnedKcal: 105.89,
        weightLbs: 133.4,
        calorieOverride: false,
        day: '2026-12-22',
        time: '11:25',
        group: 2,
        order: 1,
      },
      {
        id: 2,
        activityId: 1319,
        activitySpecId: 319,
        name: 'General Walking, Light',
        minutes: 20,
        burnedKcal: 42.35,
        weightLbs: 133.4,
        calorieOverride: false,
        day: '2026-12-21',
        time: '09:00',
        group: 1,
        order: 1,
      },
      {
        id: 3,
        activityId: 1146,
        activitySpecId: 17,
        name: 'Calisthenics, Light',
        minutes: 20,
        burnedKcal: 38.12,
        weightLbs: 133.4,
        calorieOverride: false,
        day: '2026-12-22',
        time: '11:30',
        group: 2,
        order: 2,
      },
    ]);
    assert.equal(deduped.length, 2);
    assert.equal(deduped[0].minutes, 50);

    // 5. Optimistic add/edit/delete exercises & mixed 3-way deletion
    const baseSnap = {
      isoDate: '2026-12-30',
      date: { year: 2026, month: 12, day: 30 },
      groups: ['Breakfast', 'Lunch'],
      foods: [
        {
          kind: 'food' as const,
          meal: 'Breakfast',
          time: '08:00',
          name: 'Oats',
          weight: 50,
          weightType: 'g',
          calories: 200,
          calorieType: 'kcal',
        },
      ],
      notes: [],
      foodCount: 1,
      exerciseCount: 0,
      noteCount: 0,
      totalWeightGrams: 50,
      hasGramEquivalentWeight: true,
      totalCalories: 200,
      exerciseCalories: 0,
      netCalories: 200,
      calorieType: 'kcal',
      syncedAtIso: '2026-12-30T08:00:00.000Z',
    };
    const tempExId = createPendingServingId();
    const addedEx = applyOptimisticAddExercise(
      baseSnap,
      [],
      {
        kind: 'exercise',
        meal: 'Lunch',
        time: '12:15',
        name: 'General Walking, Light',
        weight: 30,
        weightType: 'min',
        calories: -63.5,
        calorieType: 'kcal',
      },
      {
        entryId: tempExId,
        userId: 7862,
        activityId: 1319,
        categoryId: 319,
        extraInt: 0,
        calories: -63.5,
        field7: 0,
        field8: 0,
        minutes: 30,
        name: 'General Walking, Light',
        group: 1,
        order: 1,
        source: null,
        time: '12:15',
        seconds: 0,
        weight: 133.4,
        shortVal: 0,
      }
    );
    assert.equal(addedEx.snapshot.exerciseCount, 1);
    assert.equal(addedEx.snapshot.exerciseCalories, -63.5);
    assert.equal(addedEx.snapshot.netCalories, 136.5);
    assert.equal(addedEx.exercises.length, 1);

    const editedEx = applyOptimisticEditExercise(addedEx.snapshot, addedEx.exercises, {
      rowIndex: 1,
      entryId: tempExId,
      updatedItem: {
        meal: 'Breakfast',
        name: 'General Walking, Moderate',
        weight: 45,
        calories: -152.5,
      },
      updatedExercise: {
        categoryId: 320,
        minutes: 45,
        calories: -152.5,
        name: 'General Walking, Moderate',
        group: 0,
        order: 2,
      },
    });
    assert.equal(editedEx.snapshot.exerciseCount, 1);
    assert.equal(editedEx.snapshot.exerciseCalories, -152.5);
    assert.equal(editedEx.snapshot.netCalories, 47.5);
    assert.equal(editedEx.snapshot.foods[1].meal, 'Breakfast');
    assert.equal(editedEx.exercises[0].categoryId, 320);

    const deletedAll = applyOptimisticDeleteEntries(
      editedEx.snapshot,
      {
        servings: [
          {
            servingId: 'srv-1',
            foodId: 10,
            measureId: 1,
            quantity: 50,
            group: 0,
            order: 1,
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
        ],
        exercises: editedEx.exercises,
        notes: [],
      },
      {
        rowIndices: [0, 1],
        servingIds: ['srv-1'],
        exerciseIds: [tempExId],
        noteIds: [],
      }
    );
    assert.equal(deletedAll.snapshot.foods.length, 0);
    assert.equal(deletedAll.snapshot.exerciseCount, 0);
    assert.equal(deletedAll.exercises.length, 0);
    assert.equal(deletedAll.servings.length, 0);

    // 6. 3-way clipboard summary labels (foods + exercises + notes)
    assert.equal(
      buildClipboardSummaryLabel({
        sourceIsoDate: '2026-12-30',
        sourceGroupIndex: 1,
        sourceGroupLabel: 'Lunch',
        copiedAtMs: 1,
        entries: [
          {
            kind: 'exercise',
            activityId: 1319,
            activitySpecId: 319,
            calorieOverride: false,
            calories: -105.9,
            minutes: 50,
            name: 'General Walking, Light',
            weightLbs: 133.4,
            group: 1,
            groupLabel: 'Lunch',
            time: '12:00',
            seconds: 0,
            source: null,
            shortVal: 0,
            field7: 0,
            field8: 0,
          },
        ],
      }),
      '1 exercise from Lunch (Wed 30/12/2026)'
    );
    assert.equal(
      buildClipboardSummaryLabel({
        sourceIsoDate: '2026-12-30',
        sourceGroupIndex: null,
        sourceGroupLabel: '',
        copiedAtMs: 1,
        entries: [
          {
            kind: 'food',
            foodId: 10,
            foodName: 'Oats',
            measureId: 1,
            quantity: 50,
            amountLabel: '50 g',
            group: 0,
            groupLabel: 'Breakfast',
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
          {
            kind: 'exercise',
            activityId: 1319,
            activitySpecId: 319,
            calorieOverride: false,
            calories: -105.9,
            minutes: 50,
            name: 'General Walking, Light',
            weightLbs: 133.4,
            group: 1,
            groupLabel: 'Lunch',
            time: '12:00',
            seconds: 0,
            source: null,
            shortVal: 0,
            field7: 0,
            field8: 0,
          },
          {
            kind: 'note',
            text: 'Felt great',
            metadata: null,
            group: 1,
            groupLabel: 'Lunch',
            time: '',
            seconds: 0,
          },
        ],
      }),
      '1 food, 1 exercise, 1 note from Wed 30/12/2026'
    );
  });

  await test('Phase 1C-3 biometrics GWT-RPC protocol, metric forest/recent parsers, optimistic queue, and Day View integration', async () => {
    const authToken = '6911b17589c915c9f0c8911b1133ad7b';

    // 1. Italian unit label normalization (for UI display while preserving Cronometer unitIds on wire)
    assert.equal(normalizeBiometricUnitLabel('Valutazione'), 'Rating');
    assert.equal(normalizeBiometricUnitLabel('ore:min'), 'hr:min');
    assert.equal(normalizeBiometricUnitLabel('Scala di Bristol'), 'Bristol Scale');
    assert.equal(normalizeBiometricUnitLabel('unità'), 'units');
    assert.equal(normalizeBiometricUnitLabel('lbs'), 'lbs');
    assert.equal(normalizeBiometricUnitLabel('  %  '), '%');

    // 2. getMetricForest request & GWT response parser (including back-ref `-132` and Italian units)
    const forestReq = buildGetMetricForestPayload({ authToken, userId: 7862 });
    assert.equal(
      forestReq,
      `7|0|7|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|getMetricForest|java.lang.String/2004016611|I|${authToken}|1|2|3|4|2|5|6|7|7862|`
    );

    // Compact authentic MetricForest payload exercising 2 categories, Unit[] back-ref reuse,
    // isDuration flag, and Italian unit label normalization (ore:min -> hr:min, Valutazione -> Rating)
    const sampleForestStrings = [
      'com.cronometer.shared.metrics.MetricForest/2452383416',
      'java.util.HashMap/1797211028',
      'java.lang.Integer/3438268394',
      'com.cronometer.shared.metrics.MetricCategory/3063317272',
      'General',
      'Medical',
      'java.util.ArrayList/4159755760',
      'com.cronometer.shared.metrics.Metric/3525205288',
      'Weight',
      '[Lcom.cronometer.shared.entries.models.Unit;/249982497',
      'com.cronometer.shared.entries.models.Unit/1490801233',
      'kg',
      'lbs',
      'Sleep',
      'ore:min',
      'Blood Oxygen (SPO2)',
      '%',
      'Body Fat',
    ];
    // Forward pop-order tokens (refs tracked 1-based on each object instantiation):
    // 1: MetricForest
    // 2: categoriesById HashMap
    // 3: Integer(1)
    // 4: MetricCategory(1, '', 'General')
    // 5: Integer(2)
    // 6: MetricCategory(2, '', 'Medical')
    // 7: metricsByCategoryId HashMap
    // 8: Integer(1) (key)
    // 9: ArrayList (2 metrics)
    // 10: Metric Weight (id=1, isDuration=0)
    // 11: Unit[] (2 units)
    // 12: Unit(kg, id=1)
    // 13: Unit(lbs, id=2)
    // 14: Metric Sleep (id=20, isDuration=1)
    // 15: Unit[] (1 unit)
    // 16: Unit(ore:min, id=55)
    // 17: Integer(2) (key)
    // 18: ArrayList (2 metrics)
    // 19: Metric SPO2 (id=30)
    // 20: Unit[] (1 unit)
    // 21: Unit(%, id=7)
    // 22: Metric Body Fat (id=31, reuses ref -20 = Unit[] for [%])
    const forwardTokens: number[] = [
      1, // MetricForest
      2, 2, // categoriesById HashMap, size=2
      3, 1, 4, 1, 0, 5, // Integer(1), MetricCategory(id=1, icon=0, name='General'(5))
      3, 2, 4, 2, 0, 6, // Integer(2), MetricCategory(id=2, icon=0, name='Medical'(6))
      2, 2, // metricsByCategoryId HashMap, size=2
      // Category 1 metrics
      3, 1, 7, 2, // Integer(1), ArrayList(size=2)
      8, 0, 1, 0, 0, 9, 10, 2, // Metric(isDuration=0, id=1, icon=0, field4=0, name='Weight'(9), Unit[](size=2))
      11, 1, 1, 12, // Unit(factor=1, unitId=1, name='kg'(12))
      11, 0.453592, 2, 13, // Unit(factor=0.453592, unitId=2, name='lbs'(13))
      0, // userId=0 for Weight
      8, 1, 20, 0, 0, 14, 10, 1, // Metric(isDuration=1, id=20, icon=0, field4=0, name='Sleep'(14), Unit[](size=1))
      11, 1, 55, 15, // Unit(factor=1, unitId=55, name='ore:min'(15))
      0, // userId=0 for Sleep
      // Category 2 metrics
      3, 2, 7, 2, // Integer(2), ArrayList(size=2)
      8, 0, 30, 0, 0, 16, 10, 1, // Metric(isDuration=0, id=30, icon=0, field4=0, name='Blood Oxygen (SPO2)'(16), Unit[](size=1))
      11, 1, 7, 17, // Unit(factor=1, unitId=7, name='%'(17))
      0, // userId=0 for SPO2
      8, 0, 31, 0, 0, 18, -20, 0, // Metric(isDuration=0, id=31, name='Body Fat'(18), units=back-ref -20, userId=0)
    ];
    const wireForest = `//OK[${[...forwardTokens].reverse().join(',')},${JSON.stringify(sampleForestStrings)},0,7]`;
    const parsedForest = parseGetMetricForestResponse(wireForest);
    assert.ok(parsedForest, 'parseGetMetricForestResponse should parse valid GWT forest');
    assert.equal(parsedForest.categories.length, 2);
    assert.equal(parsedForest.metrics.length, 4);
    const weightMetric = parsedForest.metricsById[1];
    assert.ok(weightMetric);
    assert.equal(weightMetric.name, 'Weight');
    assert.equal(weightMetric.isDuration, false);
    assert.deepEqual(
      weightMetric.units.map((u) => [u.unitId, u.name]),
      [
        [1, 'kg'],
        [2, 'lbs'],
      ]
    );
    const sleepMetric = parsedForest.metricsById[20];
    assert.ok(sleepMetric);
    assert.equal(sleepMetric.isDuration, true);
    assert.equal(sleepMetric.units[0].rawName, 'ore:min');
    assert.equal(sleepMetric.units[0].name, 'hr:min');
    // Back-ref -20 reused Unit[] [%(unitId=7)]
    const bfMetric = parsedForest.metricsById[31];
    assert.ok(bfMetric);
    assert.equal(bfMetric.units.length, 1);
    assert.equal(bfMetric.units[0].unitId, 7);
    assert.equal(bfMetric.units[0].name, '%');

    // 3. getRecentBiometrics request & GWT response parser (including `-5` back-ref on Integer(0))
    const recentReq = buildGetRecentBiometricsPayload({ authToken, userId: 7862 });
    assert.equal(
      recentReq,
      `7|0|7|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|getRecentBiometrics|java.lang.String/2004016611|I|${authToken}|1|2|3|4|2|5|6|7|7862|`
    );

    // Forward pop-order tokens for ArrayList(2 Biometrics) with back-ref -5 reusing Integer(0):
    // refs: 1=ArrayList, 2=Biometric1, 3=Day1, 4=Short(0), 5=Integer(0), 6=Biometric2, 7=Day2, 8=Short(0)
    const recentForward: Array<number | string> = [
      1, 2, // ArrayList, size=2
      // Biometric 1: Weight 133.4 lbs (B5NPC2)
      2, 133.4, 3, 22, 12, 2026, 0, 'B5NPC2', 0, 1, 6, 0, 131074, 0, 0, 5, 0, 0, 0, 2, 7862,
      // Biometric 2: Body Fat 18.5 % (NFmWV), reuses Integer(0) via -5 and has Time 08:15:00
      2, 18.5, 3, 22, 12, 2026, 0, 'NFmWV', 0, 2, 6, 0, 131073, 0, 0, -5, 0, 4, 8, 15, 0, 6, 7862,
    ];
    const recentStrings = [
      'java.util.ArrayList/4159755760',
      'com.cronometer.shared.biometrics.Biometric/2989635787',
      'com.cronometer.shared.entries.models.Day/782579793',
      'com.cronometer.shared.entries.models.Time/1552252503',
      'java.lang.Integer/3438268394',
      'java.lang.Short/551743396',
    ];
    const recentResp = `//OK[${[...recentForward].reverse().map((v) => JSON.stringify(v)).join(',')},${JSON.stringify(recentStrings)},0,7]`;
    const parsedRecent = parseGetRecentBiometricsResponse(recentResp);
    assert.equal(parsedRecent.length, 2);
    assert.equal(parsedRecent[0].entryId, 'B5NPC2');
    assert.equal(parsedRecent[0].metricId, 1);
    assert.equal(parsedRecent[0].unitId, 2);
    assert.equal(parsedRecent[0].amount, 133.4);
    assert.equal(parsedRecent[0].dayIso, '2026-12-22');
    assert.equal(parsedRecent[1].entryId, 'NFmWV');
    assert.equal(parsedRecent[1].metricId, 2);
    assert.equal(parsedRecent[1].unitId, 6);
    assert.equal(parsedRecent[1].amount, 18.5);
    assert.equal(parsedRecent[1].time, '08:15');

    // 4. addBiometric (with & without time), editBiometric (exact captured trace), parseAddBiometricResponse, removeMeasurement, updateOrders
    const addWithTime = buildAddBiometricPayload({
      authToken,
      userId: 7862,
      metricId: 1,
      unitId: 2,
      amount: 145,
      day: 22,
      month: 12,
      year: 2026,
      group: 0,
      order: 1,
      hour: 12,
      minute: 39,
      second: 0,
    });
    assert.equal(
      addWithTime,
      `7|0|10|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|addBiometric|java.lang.String/2004016611|com.cronometer.shared.biometrics.Biometric/2989635787|I|${authToken}|com.cronometer.shared.entries.models.Day/782579793|com.cronometer.shared.entries.models.Time/1552252503|1|2|3|4|3|5|6|7|8|6|145|9|22|12|2026|0|A|0|1|0|1|0|0|0|0|10|12|39|0|2|0|7862|`
    );

    const addNoTime = buildAddBiometricPayload({
      authToken,
      userId: 7862,
      metricId: 1,
      unitId: 2,
      amount: 145,
      day: 22,
      month: 12,
      year: 2026,
      group: 0,
      order: 1,
      hour: null,
      minute: null,
    });
    assert.equal(
      addNoTime,
      `7|0|9|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|addBiometric|java.lang.String/2004016611|com.cronometer.shared.biometrics.Biometric/2989635787|I|${authToken}|com.cronometer.shared.entries.models.Day/782579793|1|2|3|4|3|5|6|7|8|6|145|9|22|12|2026|0|A|0|1|0|1|0|0|0|0|0|2|0|7862|`
    );

    const editPayload = buildEditBiometricPayload({
      authToken,
      userId: 7862,
      entryId: 'B5uqa5',
      metricId: 1,
      unitId: 2,
      amount: 150,
      day: 22,
      month: 12,
      year: 2026,
      group: 0,
      order: 1,
      hour: 12,
      minute: 39,
      second: 0,
    });
    assert.equal(
      editPayload,
      `7|0|10|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|editBiometric|java.lang.String/2004016611|com.cronometer.shared.biometrics.Biometric/2989635787|I|${authToken}|com.cronometer.shared.entries.models.Day/782579793|com.cronometer.shared.entries.models.Time/1552252503|1|2|3|4|3|5|6|7|8|6|150|9|22|12|2026|0|B5uqa5|0|1|0|1|0|0|0|0|10|12|39|0|2|0|7862|`
    );

    assert.equal(parseAddBiometricResponse('//OK["B5uqa5",[],0,7]'), 'B5uqa5');
    assert.equal(parseAddBiometricResponse('//OK[[],0,7]'), null);

    const removePayload = buildRemoveMeasurementPayload({
      authToken,
      userId: 7862,
      biometricEntryId: 'B5uqa5',
    });
    assert.equal(
      removePayload,
      `7|0|8|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|removeMeasurement|java.lang.String/2004016611|J|I|${authToken}|1|2|3|4|3|5|6|7|8|B5uqa5|7862|`
    );

    const updateOrdersBio = buildUpdateOrdersPayload({
      authToken,
      userId: 7862,
      day: 22,
      month: 12,
      year: 2026,
      entries: [
        {
          kind: 'biometric',
          entryId: 'B5uqa5',
          metricId: 1,
          unitId: 2,
          amount: 150,
          group: 2,
          order: 3,
          hour: 12,
          minute: 39,
          second: 0,
          shortVal: 0,
          extraIntObj: 0,
        },
      ],
    });
    assert.ok(updateOrdersBio.includes('|com.cronometer.shared.biometrics.Biometric/2989635787|'));
    assert.ok(updateOrdersBio.includes('|B5uqa5|'));
    assert.ok(updateOrdersBio.includes(`|${packGroupOrder(2, 3)}|`));

    // 5. parseGetDayInfoResponse extracts Biometric/2989635787 alongside servings/exercises/notes
    const dayInfoStrings = [
      'com.cronometer.shared.entries.models.DayInfo/123456',
      'com.cronometer.shared.biometrics.Biometric/2989635787',
      'com.cronometer.shared.entries.models.Day/782579793',
      'com.cronometer.shared.entries.models.Time/1552252503',
      'java.lang.Integer/3438268394',
      'java.lang.Short/551743396',
    ];
    const dayInfoForward: Array<number | string> = [
      1, // DayInfo
      3, 22, 12, 2026, // top-level Day
      // Biometric entry: amount=150, Day(22,12,2026), ext=0, id='B5uqa5', meta=0, metricId=1, Short(0), packedOrder=131073 (group 2, order 1), field9=0, field10=0, Integer(0), source=0, Time(12,39,0), unitId=2, userId=7862
      2, 150, 3, 22, 12, 2026, 0, 'B5uqa5', 0, 1, 6, 0, 131073, 0, 0, 5, 0, 0, 4, 12, 39, 0, 2, 7862,
    ];
    const dayInfoWithBio = `//OK[${[...dayInfoForward].reverse().map((v) => JSON.stringify(v)).join(',')},${JSON.stringify(dayInfoStrings)},0,7]`;
    const parsedDayWithBio = parseGetDayInfoResponse(dayInfoWithBio);
    assert.deepEqual(parsedDayWithBio.date, { year: 2026, month: 12, day: 22 });
    assert.equal(parsedDayWithBio.biometrics.length, 1);
    assert.equal(parsedDayWithBio.biometrics[0].entryId, 'B5uqa5');
    assert.equal(parsedDayWithBio.biometrics[0].metricId, 1);
    assert.equal(parsedDayWithBio.biometrics[0].unitId, 2);
    assert.equal(parsedDayWithBio.biometrics[0].amount, 150);
    assert.equal(parsedDayWithBio.biometrics[0].group, 2);
    assert.equal(parsedDayWithBio.biometrics[0].order, 1);
    assert.equal(parsedDayWithBio.biometrics[0].time, '12:39');

    // 6. Modal helpers: filterBiometricCatalogMetrics, deduplicateRecentBiometrics, formatBiometricDisplayAmount
    assert.equal(filterBiometricCatalogMetrics(parsedForest.metrics, 'weight', null).length, 1);
    assert.equal(filterBiometricCatalogMetrics(parsedForest.metrics, '', 2).length, 2);
    assert.equal(formatBiometricDisplayAmount(133.4000001), '133.4');
    const dedupRecentBio = deduplicateRecentBiometrics([
      ...parsedRecent,
      { ...parsedRecent[0], entryId: 'OLDER1', amount: 134.0 },
    ]);
    assert.equal(dedupRecentBio.length, 2);
    assert.equal(dedupRecentBio[0].amount, 133.4);

    // 7. Optimistic add/edit/delete biometrics, Day View summary exclusion, row matching, and 4-way clipboard summary
    const bioBaseSnap = {
      isoDate: '2026-12-30',
      date: { year: 2026, month: 12, day: 30 },
      groups: ['Breakfast', 'Lunch'],
      foods: [
        {
          kind: 'food' as const,
          meal: 'Breakfast',
          time: '08:00',
          name: 'Oats',
          weight: 50,
          weightType: 'g',
          calories: 200,
          calorieType: 'kcal',
        },
      ],
      notes: [],
      foodCount: 1,
      exerciseCount: 0,
      biometricCount: 0,
      noteCount: 0,
      totalWeightGrams: 50,
      hasGramEquivalentWeight: true,
      totalCalories: 200,
      exerciseCalories: 0,
      netCalories: 200,
      calorieType: 'kcal',
      syncedAtIso: '2026-12-30T08:00:00.000Z',
    };
    const tempBioId = createPendingServingId();
    const addedBio = applyOptimisticAddBiometric(
      bioBaseSnap,
      [],
      {
        kind: 'biometric',
        meal: 'Breakfast',
        time: '07:30',
        name: 'Weight',
        weight: 133.4,
        weightType: 'lbs',
        calories: null,
        calorieType: '',
      },
      {
        entryId: tempBioId,
        userId: 7862,
        metricId: 1,
        unitId: 2,
        amount: 133.4,
        group: 0,
        order: 2,
        time: '07:30',
        seconds: 0,
        meta: null,
        externalId: null,
        source: null,
        shortVal: 0,
        extraIntObj: null,
        field9: 0,
        field10: 0,
      }
    );
    assert.equal(addedBio.snapshot.biometricCount, 1);
    // Biometric rows must NEVER pollute food weight, food kcal, or exercise kcal totals
    assert.equal(addedBio.snapshot.foodCount, 1);
    assert.equal(addedBio.snapshot.totalWeightGrams, 50);
    assert.equal(addedBio.snapshot.totalCalories, 200);
    assert.equal(addedBio.snapshot.exerciseCalories, 0);
    assert.equal(addedBio.snapshot.netCalories, 200);

    const dvSummary = computeDayViewSummary({
      items: addedBio.snapshot.foods,
      drinks: [],
      mappings: {},
      endings: [],
    });
    assert.equal(dvSummary.foodCount, 1);
    assert.equal(dvSummary.biometricCount, 1);
    assert.equal(dvSummary.weightEaten, 50);
    assert.equal(dvSummary.caloriesEaten, 200);
    assert.equal(dvSummary.totalExercise, 0);

    const editedBio = applyOptimisticEditBiometric(addedBio.snapshot, addedBio.biometrics, {
      rowIndex: 1,
      entryId: tempBioId,
      updatedItem: { meal: 'Lunch', weight: 132.8 },
      updatedBiometric: { amount: 132.8, group: 1, order: 1 },
    });
    assert.equal(editedBio.snapshot.biometricCount, 1);
    assert.equal(editedBio.snapshot.foods[1].meal, 'Lunch');
    assert.equal(editedBio.biometrics[0].amount, 132.8);

    const matchedBioMap = matchDayRowsToOrderedEntries({
      foods: editedBio.snapshot.foods,
      rowIndices: [1],
      servings: [],
      exercises: [],
      biometrics: editedBio.biometrics,
      notes: [],
      profilesById: new Map(),
      biometricCatalog: parsedForest,
      mealGroupIndexByName: new Map([
        ['breakfast', 0],
        ['lunch', 1],
      ]),
    });
    const matchedBioEntry = matchedBioMap.get(1);
    assert.ok(matchedBioEntry && matchedBioEntry.kind === 'biometric');
    assert.equal(matchedBioEntry.biometric.entryId, tempBioId);

    const deletedMixed = applyOptimisticDeleteEntries(
      editedBio.snapshot,
      {
        servings: [
          {
            servingId: 'srv-1',
            foodId: 10,
            measureId: 1,
            quantity: 50,
            group: 0,
            order: 1,
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
        ],
        exercises: [],
        biometrics: editedBio.biometrics,
        notes: [],
      },
      {
        rowIndices: [0, 1],
        servingIds: ['srv-1'],
        exerciseIds: [],
        biometricIds: [tempBioId],
        noteIds: [],
      }
    );
    assert.equal(deletedMixed.snapshot.foods.length, 0);
    assert.equal(deletedMixed.snapshot.biometricCount, 0);
    assert.equal(deletedMixed.biometrics.length, 0);

    // 4-way clipboard summary (food + exercise + biometric + note)
    assert.equal(
      buildClipboardSummaryLabel({
        sourceIsoDate: '2026-12-30',
        sourceGroupIndex: null,
        sourceGroupLabel: '',
        copiedAtMs: 1,
        entries: [
          {
            kind: 'food',
            foodId: 10,
            foodName: 'Oats',
            measureId: 1,
            quantity: 50,
            amountLabel: '50 g',
            group: 0,
            groupLabel: 'Breakfast',
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
          {
            kind: 'exercise',
            activityId: 1319,
            activitySpecId: 319,
            calorieOverride: false,
            calories: -105.9,
            minutes: 50,
            name: 'General Walking, Light',
            weightLbs: 133.4,
            group: 1,
            groupLabel: 'Lunch',
            time: '12:00',
            seconds: 0,
            source: null,
            shortVal: 0,
            field7: 0,
            field8: 0,
          },
          {
            kind: 'biometric',
            metricId: 1,
            metricName: 'Weight',
            unitId: 2,
            unitName: 'lbs',
            amount: 133.4,
            group: 0,
            groupLabel: 'Breakfast',
            time: '07:30',
            seconds: 0,
            meta: null,
            externalId: null,
            source: null,
            shortVal: 0,
            extraIntObj: null,
            field9: 0,
            field10: 0,
          },
          {
            kind: 'note',
            text: 'Felt great',
            metadata: null,
            group: 1,
            groupLabel: 'Lunch',
            time: '',
            seconds: 0,
          },
        ],
      }),
      '1 food, 1 exercise, 1 biometric, 1 note from Wed 30/12/2026'
    );
  });

  await test('Phase 2A-1 Trends engine, IndexedDB day cache, and Trends tab IDs', async () => {
    // 1. Trends tab IDs and metadata
    const start = { year: 2026, month: 12, day: 1 };
    const end = { year: 2026, month: 12, day: 30 };
    const trendsTabId = toTrendsMainTabId(start, end);
    assert.equal(trendsTabId, 'trends:2026-12-01..2026-12-30');
    assert.deepEqual(parseTrendsMainTabId(trendsTabId), {
      start,
      end,
      startIso: '2026-12-01',
      endIso: '2026-12-30',
    });
    assert.equal(parseTrendsMainTabId('trends:bad..range' as never), null);
    const meta = getMainTabMeta(trendsTabId);
    assert.equal(meta.icon, '📈');
    assert.ok(meta.label.includes('01/12/2026') && meta.label.includes('30/12/2026'));

    // 2. Date range enumeration, order normalization, 90-day cap, and presets
    const revEnum = enumerateDateRange(
      { year: 2026, month: 12, day: 5 },
      { year: 2026, month: 12, day: 1 }
    );
    assert.equal(revEnum.wasClamped, false);
    assert.equal(revEnum.dates.length, 5);
    assert.equal(toIsoDateKey(revEnum.start), '2026-12-01');
    assert.equal(toIsoDateKey(revEnum.end), '2026-12-05');

    const capped = enumerateDateRange(
      { year: 2026, month: 1, day: 1 },
      { year: 2026, month: 12, day: 31 }
    );
    assert.equal(capped.wasClamped, true);
    assert.equal(capped.dates.length, TRENDS_MAX_RANGE_DAYS);
    assert.equal(toIsoDateKey(capped.end), '2026-12-31');

    const today = { year: 2026, month: 12, day: 31 };
    const p7 = buildPresetDateRange('7d', today);
    assert.equal(toIsoDateKey(p7.start), '2026-12-25');
    assert.equal(toIsoDateKey(p7.end), '2026-12-31');
    const p14 = buildPresetDateRange('14d', today);
    assert.equal(enumerateDateRange(p14.start, p14.end).dates.length, 14);
    const p30 = buildPresetDateRange('30d', today);
    assert.equal(enumerateDateRange(p30.start, p30.end).dates.length, 30);
    const pMonth = buildPresetDateRange('thisMonth', today);
    assert.equal(toIsoDateKey(pMonth.start), '2026-12-01');
    assert.equal(toIsoDateKey(pMonth.end), '2026-12-31');

    // 3. Historical day cache eligibility (> 2 days old) & in-memory fallback CRUD
    assert.equal(isDayCacheEligible('2026-12-31', today), false);
    assert.equal(isDayCacheEligible('2026-12-30', today), false);
    assert.equal(isDayCacheEligible('2026-12-29', today), false);
    assert.equal(isDayCacheEligible('2026-12-28', today), true);
    assert.equal(isDayCacheEligible('2026-11-01', today), true);

    const dayCache = new IndexedDbDayEntriesCache();
    await dayCache.putMany([
      {
        isoDate: '2026-12-20',
        cachedAt: 1000,
        entries: {
          date: { year: 2026, month: 12, day: 20 },
          servings: [],
          exercises: [],
          biometrics: [],
          notes: [],
        },
      },
    ]);
    assert.equal(await dayCache.count(), 1);
    const got = await dayCache.getMany(['2026-12-20', '2026-12-19']);
    assert.equal(got.size, 1);
    assert.ok(got.has('2026-12-20'));
    await dayCache.delete('2026-12-20');
    assert.equal(await dayCache.count(), 0);
    dayCache.dispose();

    // 4. Multi-day Trends computation (excluding vs including empty days) & top food contributors
    const rangeDates = enumerateDateRange(
      { year: 2026, month: 12, day: 1 },
      { year: 2026, month: 12, day: 3 }
    ).dates;
    const profiles = new Map([
      [
        101,
        {
          foodId: 101,
          name: 'Orange Juice',
          nutrients: { 208: 45, 204: 0.2, 205: 10.4, 291: 0.2, 203: 0.7, 401: 50 },
          cachedAt: 1,
        },
      ],
      [
        102,
        {
          foodId: 102,
          name: 'Chicken Breast',
          nutrients: { 208: 165, 204: 3.6, 205: 0, 291: 0, 203: 31, 401: 0 },
          cachedAt: 1,
        },
      ],
    ]);

    const entriesByIso = new Map([
      [
        '2026-12-01',
        {
          date: rangeDates[0],
          servings: [
            { servingId: 's1', foodId: 101, measureId: 1, quantity: 200, group: 0, order: 1, time: '08:00' },
            { servingId: 's2', foodId: 102, measureId: 1, quantity: 100, group: 1, order: 1, time: '12:00' },
          ],
          exercises: [
            {
              entryId: 'e1',
              activityId: 1,
              categoryId: 1,
              extraInt: 0,
              calories: -100,
              field7: 0,
              field8: 0,
              minutes: 30,
              name: 'Walking',
              group: 0,
              order: 2,
              source: null,
              time: '09:00',
              userId: 1,
              weight: 150,
            },
          ],
          biometrics: [],
          notes: [],
        },
      ],
      // Day 2: empty (0 foods)
      [
        '2026-12-02',
        {
          date: rangeDates[1],
          servings: [],
          exercises: [],
          biometrics: [],
          notes: [],
        },
      ],
      // Day 3: 100g Orange Juice (50mg Vit C, 45 kcal)
      [
        '2026-12-03',
        {
          date: rangeDates[2],
          servings: [
            { servingId: 's3', foodId: 101, measureId: 1, quantity: 100, group: 0, order: 1, time: '08:30' },
          ],
          exercises: [],
          biometrics: [],
          notes: [],
        },
      ],
    ]);

    const prefs = createDefaultDayViewNutrients();
    prefs.vitamin_c = { ...prefs.vitamin_c, enabled: true, rda: 90, max: 95 };
    // Day 1 intake: 200/100*45 + 100/100*165 = 90 + 165 = 255 kcal; Day 3 intake: 45 kcal => sum 300 kcal
    const compExcludeEmpty = computeRangeTrendsSummary({
      dates: rangeDates,
      entriesByIso,
      profilesById: profiles,
      nutrientPrefs: prefs,
      calorieTargetKcal: 2000,
      includeEmptyDays: false,
    });
    assert.equal(compExcludeEmpty.totalDays, 3);
    assert.equal(compExcludeEmpty.loggedDays, 2);
    assert.equal(compExcludeEmpty.emptyDays, 1);
    assert.equal(compExcludeEmpty.divisorDays, 2);
    assert.equal(Math.round(compExcludeEmpty.avgIntakeCalories), 150);
    assert.equal(Math.round(compExcludeEmpty.avgExerciseCalories), 50);
    assert.equal(Math.round(compExcludeEmpty.avgNetCalories), 100);

    const vitCRow = compExcludeEmpty.groups
      .flatMap((g) => g.rows)
      .find((r) => r.key === 'vitamin_c')!;
    assert.ok(vitCRow);
    // Day 1 = 100mg (meets 90mg RDA and exceeds 95mg max), Day 3 = 50mg (under RDA) => avg = 75mg, min 50, max 100
    assert.equal(Math.round(vitCRow.avgAmount), 75);
    assert.equal(Math.round(vitCRow.minAmount), 50);
    assert.equal(Math.round(vitCRow.maxAmount), 100);
    assert.equal(vitCRow.daysMet, 1);
    assert.equal(vitCRow.daysOverMax, 1);

    const compIncludeEmpty = computeRangeTrendsSummary({
      dates: rangeDates,
      entriesByIso,
      profilesById: profiles,
      nutrientPrefs: prefs,
      calorieTargetKcal: 2000,
      includeEmptyDays: true,
    });
    assert.equal(compIncludeEmpty.divisorDays, 3);
    assert.equal(Math.round(compIncludeEmpty.avgIntakeCalories), 100);
    const vitCIncl = compIncludeEmpty.groups
      .flatMap((g) => g.rows)
      .find((r) => r.key === 'vitamin_c')!;
    assert.equal(Math.round(vitCIncl.avgAmount), 50);
    assert.equal(Math.round(vitCIncl.minAmount), 0);

    const drilldown = computeRangeNutrientContributors({
      nutrientKey: 'vitamin_c',
      computation: compExcludeEmpty,
      entriesByIso,
      profilesById: profiles,
      nutrientPrefs: prefs,
    });
    assert.ok(drilldown);
    assert.equal(drilldown.contributors.length, 1);
    assert.equal(drilldown.contributors[0].foodId, 101);
    assert.equal(drilldown.contributors[0].daysAppeared, 2);
    assert.equal(drilldown.contributors[0].servingCount, 2);
    assert.equal(Math.round(drilldown.contributors[0].totalAmount), 150);
    assert.equal(Math.round(drilldown.contributors[0].avgDailyAmount), 75);
    assert.equal(Math.round(drilldown.contributors[0].percentOfRangeTotal ?? 0), 100);
    assert.equal(drilldown.dailyPoints.length, 3);
    assert.equal(drilldown.dailyPoints[1].isLogged, false);
  });

  await test('Compact calendar grids (2-week prev/next & expanded +1yr) and dual Workbench side panels work cleanly', () => {
    // Previous month (Nov 2026) last 2 weeks => 14 Monday-Sunday cells ending on the final week of Nov 2026
    const prevLast2 = buildCompactMonthGrid(2026, 11, 'last2Weeks');
    assert.equal(prevLast2.length, 14);
    assert.deepEqual(prevLast2[0].date, { year: 2026, month: 11, day: 23 });
    assert.equal(prevLast2[0].inCurrentMonth, true);
    assert.deepEqual(prevLast2[7].date, { year: 2026, month: 11, day: 30 });
    assert.equal(prevLast2[7].inCurrentMonth, true);
    assert.deepEqual(prevLast2[13].date, { year: 2026, month: 12, day: 6 });
    assert.equal(prevLast2[13].inCurrentMonth, false);

    // Next month (Jan 2027) first 2 weeks => 14 Monday-Sunday cells starting on the first week of Jan 2027
    const nextFirst2 = buildCompactMonthGrid(2027, 1, 'first2Weeks');
    assert.equal(nextFirst2.length, 14);
    assert.deepEqual(nextFirst2[0].date, { year: 2026, month: 12, day: 28 });
    assert.equal(nextFirst2[0].inCurrentMonth, false);
    assert.deepEqual(nextFirst2[4].date, { year: 2027, month: 1, day: 1 });
    assert.equal(nextFirst2[4].inCurrentMonth, true);
    assert.deepEqual(nextFirst2[13].date, { year: 2027, month: 1, day: 10 });
    assert.equal(nextFirst2[13].inCurrentMonth, true);

    // Pinned +1 year (Dec 2027): 5 natural weeks + 1 week before + 1 week after = 7 rows = 49 cells
    const dec2027Full = buildCompactMonthGrid(2027, 12, 'full');
    assert.equal(dec2027Full.length, 35);
    const dec2027Expanded = buildCompactMonthGrid(2027, 12, 'pinnedExpanded');
    assert.equal(dec2027Expanded.length, 49);
    // First row is extra week before Dec 2027 (Mon 22 Nov – Sun 28 Nov 2027), all out-of-month
    assert.deepEqual(dec2027Expanded[0].date, { year: 2027, month: 11, day: 22 });
    assert.equal(dec2027Expanded[0].inCurrentMonth, false);
    assert.deepEqual(dec2027Expanded[6].date, { year: 2027, month: 11, day: 28 });
    assert.equal(dec2027Expanded[6].inCurrentMonth, false);
    // Dec 1 2027 is in-month
    const dec1Cell = dec2027Expanded.find(
      (c) => c.date.year === 2027 && c.date.month === 12 && c.date.day === 1
    );
    assert.ok(dec1Cell && dec1Cell.inCurrentMonth);
    // Last row is extra week after Dec 2027 (Mon 3 Jan – Sun 9 Jan 2028), all out-of-month
    assert.deepEqual(dec2027Expanded[42].date, { year: 2028, month: 1, day: 3 });
    assert.equal(dec2027Expanded[42].inCurrentMonth, false);
    assert.deepEqual(dec2027Expanded[48].date, { year: 2028, month: 1, day: 9 });
    assert.equal(dec2027Expanded[48].inCurrentMonth, false);

    // Right offset helper
    assert.equal(getWorkbenchRightOffset(false, 360), ACTIVITY_BAR_WIDTH);
    assert.equal(getWorkbenchRightOffset(undefined, 360), ACTIVITY_BAR_WIDTH);
    assert.equal(getWorkbenchRightOffset(true, 360), ACTIVITY_BAR_WIDTH + 360);

    // Dual-side viewport width clamping protects MIN_WORKBENCH_MAIN_WIDTH
    const clampedWide = resolveDualSidePanelWidths(true, 340, true, 340, 1600);
    assert.equal(clampedWide.leftWidth, 340);
    assert.equal(clampedWide.rightWidth, 340);

    const clampedTight = resolveDualSidePanelWidths(true, 500, true, 500, 1200);
    const remainingMain = 1200 - ACTIVITY_BAR_WIDTH * 2 - clampedTight.leftWidth - clampedTight.rightWidth;
    assert.ok(remainingMain >= MIN_WORKBENCH_MAIN_WIDTH);
    assert.ok(clampedTight.leftWidth >= 180 && clampedTight.rightWidth >= 180);

    // Dual-panel Activity Bar tab transitions & swapping
    const s0 = {
      leftOpen: true,
      leftTab: 'log' as const,
      rightOpen: false,
      rightTab: 'calendar' as const,
    };
    // Open right panel on calendar
    const s1 = resolveDualPanelTabAction(s0, 'right', 'calendar');
    assert.deepEqual(s1, {
      leftOpen: true,
      leftTab: 'log',
      rightOpen: true,
      rightTab: 'calendar',
    });
    // Clicking 'log' on the right activity bar while 'log' is open on the left swaps them cleanly
    const s2 = resolveDualPanelTabAction(s1, 'right', 'log');
    assert.deepEqual(s2, {
      leftOpen: true,
      leftTab: 'calendar',
      rightOpen: true,
      rightTab: 'log',
    });
    // Clicking the already-active tab on the right collapses the right panel
    const s3 = resolveDualPanelTabAction(s2, 'right', 'log');
    assert.deepEqual(s3, {
      leftOpen: true,
      leftTab: 'calendar',
      rightOpen: false,
      rightTab: 'log',
    });
    // Clicking 'log' on the left while 'log' is assigned to the collapsed right panel moves it left and reassigns right
    const s4 = resolveDualPanelTabAction(s3, 'left', 'log');
    assert.deepEqual(s4, {
      leftOpen: true,
      leftTab: 'log',
      rightOpen: false,
      rightTab: 'calendar',
    });

    // Dual-inset Workbench layout CSS & Light theme CSS covering right sidebar
    const dualCss = buildWorkbenchLayoutCss({
      viewMode: 'workbench',
      theme: 'light',
      workbenchSideOpen: true,
      workbenchSideWidth: 320,
      activeTab: 'calendar',
      workbenchRightOpen: true,
      workbenchRightWidth: 300,
      rightActiveTab: 'log',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: false,
      hideSupportButton: false,
    });
    const expLeft = ACTIVITY_BAR_WIDTH + 320;
    const expRight = ACTIVITY_BAR_WIDTH + 300;
    assert.ok(dualCss.includes(`margin-left: ${expLeft}px !important;`));
    assert.ok(dualCss.includes(`margin-right: ${expRight}px !important;`));
    assert.ok(dualCss.includes(`width: calc(100% - ${expLeft + expRight}px) !important;`));

    const lightSidebarCss = buildSidebarThemeCss('light');
    assert.ok(lightSidebarCss.includes('#cronometer-sc-right-sidebar'));
    assert.ok(lightSidebarCss.includes('#cronometer-sc-right-workbench-panel-header'));
  });

  await test('Unified ±2 week calendar grid, compact calendar CSS, and Cronometer compact diary layout CSS work accurately', () => {
    // Dec 2026: 5 natural weeks + 2 weeks before + 2 weeks after = 9 rows = 63 cells
    const dec2026Center = buildCompactMonthGrid(2026, 12, 'centerExpanded');
    assert.equal(dec2026Center.length, 63);
    // First 2 extra weeks start Mon 16 Nov 2026 and end Sun 29 Nov 2026, all out-of-month
    assert.deepEqual(dec2026Center[0].date, { year: 2026, month: 11, day: 16 });
    assert.equal(dec2026Center[0].inCurrentMonth, false);
    assert.deepEqual(dec2026Center[13].date, { year: 2026, month: 11, day: 29 });
    assert.equal(dec2026Center[13].inCurrentMonth, false);
    // Dec 1 and Dec 31 2026 are in-month
    const dec1 = dec2026Center.find(
      (c) => c.date.year === 2026 && c.date.month === 12 && c.date.day === 1
    );
    const dec31 = dec2026Center.find(
      (c) => c.date.year === 2026 && c.date.month === 12 && c.date.day === 31
    );
    assert.ok(dec1 && dec1.inCurrentMonth);
    assert.ok(dec31 && dec31.inCurrentMonth);
    // Last 2 extra weeks start Mon 4 Jan 2027 and end Sun 17 Jan 2027, all out-of-month
    assert.deepEqual(dec2026Center[49].date, { year: 2027, month: 1, day: 4 });
    assert.equal(dec2026Center[49].inCurrentMonth, false);
    assert.deepEqual(dec2026Center[62].date, { year: 2027, month: 1, day: 17 });
    assert.equal(dec2026Center[62].inCurrentMonth, false);

    assert.equal(formatCompactDayMonth({ year: 2026, month: 12, day: 5 }), '05/12');

    // Compact calendar CSS omits removed clock/range-title/info chrome and includes inline range slot
    const compactCalCss = buildCalendarPanelCss();
    assert.ok(!compactCalCss.includes('.sc-cal-clock'));
    assert.ok(!compactCalCss.includes('.sc-cal-range-title'));
    assert.ok(!compactCalCss.includes('.sc-cal-info'));
    assert.ok(compactCalCss.includes('.sc-cal-range-slot'));
    assert.ok(compactCalCss.includes('.sc-cal-range-clear-btn'));

    // Cronometer compact diary layout CSS triggers strictly when available middle width < 1400px
    assert.equal(CRONOMETER_XXL_BREAKPOINT, 1400);
    assert.equal(buildCronometerCompactDiaryCss(undefined), '');
    assert.equal(buildCronometerCompactDiaryCss(0), '');
    assert.equal(buildCronometerCompactDiaryCss(1400), '');
    assert.equal(buildCronometerCompactDiaryCss(1650), '');

    const compactDiaryCss = buildCronometerCompactDiaryCss(1192);
    assert.ok(compactDiaryCss.includes('.row:has(> .calendar-sidebar) > .calendar-sidebar { display: none !important; }'));
    assert.ok(compactDiaryCss.includes('.row:has(> .calendar-sidebar) .d-xxl-none.d-xl-block { display: block !important; }'));
    assert.ok(compactDiaryCss.includes('.row:has(> .calendar-sidebar) .d-xxl-none.d-xl-flex { display: flex !important; }'));

    // Workbench mode with 2 panels open on a 1920px viewport leaves 1920 - 364 - 344 = 1212px (< 1400px) => compact diary CSS active
    const dualNarrowMiddleCss = buildWorkbenchLayoutCss({
      viewMode: 'workbench',
      theme: 'light',
      workbenchSideOpen: true,
      workbenchSideWidth: 320,
      activeTab: 'calendar',
      workbenchRightOpen: true,
      workbenchRightWidth: 300,
      rightActiveTab: 'log',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: false,
      hideSupportButton: false,
      viewportWidth: 1920,
    });
    assert.ok(dualNarrowMiddleCss.includes('.row:has(> .calendar-sidebar) > .calendar-sidebar { display: none !important; }'));

    // Workbench mode with both panels collapsed on a 1920px viewport leaves 1920 - 88 = 1832px (>= 1400px) => no compact override
    const collapsedWideMiddleCss = buildWorkbenchLayoutCss({
      viewMode: 'workbench',
      theme: 'light',
      workbenchSideOpen: false,
      workbenchSideWidth: 320,
      activeTab: 'calendar',
      workbenchRightOpen: false,
      workbenchRightWidth: 300,
      rightActiveTab: 'log',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: false,
      hideSupportButton: false,
      viewportWidth: 1920,
    });
    assert.ok(!collapsedWideMiddleCss.includes('.calendar-sidebar { display: none !important; }'));

    // Original Cronometer view on a wide viewport has no sidebar offsets, so no compact diary override
    const originalWideCss = buildWorkbenchLayoutCss({
      viewMode: 'classic',
      theme: 'light',
      workbenchSideOpen: true,
      workbenchSideWidth: 320,
      activeTab: 'calendar',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: false,
      hideSupportButton: false,
      viewportWidth: 1700,
    });
    assert.ok(!originalWideCss.includes('.row:has(> .calendar-sidebar) > .calendar-sidebar { display: none !important; }'));

    // Cronometer modal viewport CSS resets min-width and constrains inner Add Food containers between dual panels
    const dualModalCss = buildCronometerModalViewportCss({
      left: 364,
      right: 344,
      top: 64,
      bottom: 24,
    });
    assert.ok(dualModalCss.includes('min-width: 0 !important;'));
    assert.ok(dualModalCss.includes('max-width: calc(100vw - 728px) !important;'));
    assert.ok(dualModalCss.includes('[style*="min-width"]'));
    assert.ok(dualModalCss.includes('[style*="width:"]'));
    assert.ok(dualModalCss.includes('.gwt-TabPanelBottom'));
  });

  await test('Phase 2A-2: 90d preset, rolling averages, biometric trend series, inline SVG charts, and XLSX/TSV Trends exports work accurately', () => {
    // 1. 90d preset spans exactly 90 calendar days ending on today
    const preset90 = buildPresetDateRange('90d', { year: 2026, month: 12, day: 31 });
    assert.deepEqual(preset90.end, { year: 2026, month: 12, day: 31 });
    assert.equal(enumerateDateRange(preset90.start, preset90.end).dates.length, 90);

    // 2. Rolling average ignores nulls cleanly
    const rolling = computeRollingAverage([100, null, 200, 300], 2);
    assert.deepEqual(rolling, [100, 100, 200, 250]);
    assert.equal(computeNiceAxisMax(1850), 2000);

    // 3. Build a 3-day range with foods, exercises, and biometrics
    const dates = enumerateDateRange(
      { year: 2026, month: 12, day: 29 },
      { year: 2026, month: 12, day: 31 }
    ).dates;
    const profiles = new Map([
      [
        101,
        {
          foodId: 101,
          name: 'Oats',
          cachedAt: Date.now(),
          nutrients: {
            208: 380, // kcal
            203: 14,  // protein g
            204: 7,   // fat g
            205: 66,  // total carbs g
            291: 10,  // fiber g -> net carbs 56g
            401: 20,  // vitamin C mg
          },
        },
      ],
    ]);
    const entriesByIso = new Map([
      [
        '2026-12-29',
        {
          date: dates[0],
          servings: [{ servingId: 's1', foodId: 101, measureId: 1, quantity: 100, group: 0, order: 1, time: '08:00' }],
          exercises: [
            {
              entryId: 'e1',
              activityId: 1,
              categoryId: 1,
              extraInt: 0,
              calories: -250,
              field7: 0,
              field8: 0,
              minutes: 30,
              name: 'Walk',
              group: 0,
              order: 2,
              source: null,
              time: '12:00',
              userId: 1,
              weight: 165,
            },
          ],
          biometrics: [
            { entryId: 'b1', metricId: 1, unitId: 10, amount: 75.4, group: 0, order: 3, time: '07:00', userId: 1, meta: null, externalId: null, source: null },
            { entryId: 'b2', metricId: 1, unitId: 10, amount: 75.0, group: 0, order: 4, time: '19:00', userId: 1, meta: null, externalId: null, source: null },
          ],
          notes: [],
        },
      ],
      [
        '2026-12-30',
        {
          date: dates[1],
          servings: [],
          exercises: [],
          biometrics: [],
          notes: [],
        },
      ],
      [
        '2026-12-31',
        {
          date: dates[2],
          servings: [{ servingId: 's2', foodId: 101, measureId: 1, quantity: 200, group: 0, order: 1, time: '09:00' }],
          exercises: [],
          biometrics: [
            { entryId: 'b3', metricId: 1, unitId: 10, amount: 74.6, group: 0, order: 2, time: '07:15', userId: 1, meta: null, externalId: null, source: null },
          ],
          notes: [],
        },
      ],
    ]);

    const bioCatalog = {
      categories: [{ id: 1, name: 'Body', icon: '' }],
      metrics: [
        {
          metricId: 1,
          name: 'Weight',
          icon: '',
          isDuration: false,
          categoryId: 1,
          categoryName: 'Body',
          categoryIds: [1],
          units: [{ unitId: 10, name: 'kg', rawName: 'Kilograms', conversionFactor: 1 }],
          userId: 0,
        },
      ],
      metricsById: {
        1: {
          metricId: 1,
          name: 'Weight',
          icon: '',
          isDuration: false,
          categoryId: 1,
          categoryName: 'Body',
          categoryIds: [1],
          units: [{ unitId: 10, name: 'kg', rawName: 'Kilograms', conversionFactor: 1 }],
          userId: 0,
        },
      },
    };

    const bioSeries = extractBiometricTrendSeries({
      dates,
      entriesByIso,
      biometricCatalog: bioCatalog,
    });
    assert.equal(bioSeries.length, 1);
    assert.equal(bioSeries[0].name, 'Weight');
    assert.equal(bioSeries[0].unit, 'kg');
    assert.equal(bioSeries[0].loggedDays, 2);
    assert.equal(bioSeries[0].totalReadings, 3);
    // Day 1 averages 75.4 and 75.0 => 75.2; Day 2 is null; Day 3 is 74.6
    assert.equal(Math.round((bioSeries[0].points[0].value ?? 0) * 10), 752);
    assert.equal(bioSeries[0].points[1].value, null);
    assert.equal(Math.round((bioSeries[0].points[2].value ?? 0) * 10), 746);
    assert.equal(Math.round(bioSeries[0].delta * 10), -6);

    const prefs = normalizePreferences({}).dayViewNutrients;
    const comp = computeRangeTrendsSummary({
      dates,
      entriesByIso,
      profilesById: profiles,
      nutrientPrefs: prefs,
      calorieTargetKcal: 2000,
      includeEmptyDays: false,
    });

    // 4. SVG charts render cleanly with clickable day hooks, target lines, and rolling avg
    const macrosSvg = buildCaloriesMacrosChartSvg(comp, { mode: 'macros', showRollingAvg: true });
    assert.ok(macrosSvg.includes('<svg class="sc-tr-svg-chart"'));
    assert.ok(macrosSvg.includes('data-tr-open-day="2026-12-29"'));
    assert.ok(macrosSvg.includes('sc-tr-bar-fat'));
    assert.ok(macrosSvg.includes('sc-tr-line-target'));
    assert.ok(macrosSvg.includes('sc-tr-line-rolling'));

    const netSvg = buildCaloriesMacrosChartSvg(comp, { mode: 'net', showRollingAvg: false });
    assert.ok(netSvg.includes('sc-tr-bar-burned'));
    assert.ok(netSvg.includes('sc-tr-line-net'));
    assert.ok(!netSvg.includes('sc-tr-line-rolling'));

    const drilldown = computeRangeNutrientContributors({
      nutrientKey: 'vitamin_c',
      computation: comp,
      entriesByIso,
      profilesById: profiles,
      nutrientPrefs: prefs,
    });
    assert.ok(drilldown);
    const drillSvg = buildNutrientDrilldownChartSvg(drilldown!, true);
    assert.ok(drillSvg.includes('<svg class="sc-tr-svg-chart"'));
    assert.ok(drillSvg.includes('data-tr-open-day="2026-12-31"'));

    const bioSvg = buildBiometricTrendChartSvg(bioSeries[0], true);
    assert.ok(bioSvg.includes('sc-tr-bio-line'));
    assert.ok(bioSvg.includes('sc-tr-bio-dot'));
    assert.ok(bioSvg.includes('data-tr-open-day="2026-12-29"'));

    const chartsCss = buildTrendsChartsCss();
    assert.ok(chartsCss.includes('var(--tr-surface)'));
    assert.ok(!chartsCss.includes('var(--tr-card)'));

    // 5. Trends XLSX workbook & TSV exports
    assert.equal(
      formatTrendsExportFileName(dates[0], dates[2], 'xlsx'),
      'cronometer-trends_2026-12-29_to_2026-12-31.xlsx'
    );
    assert.ok(
      formatTrendsGoogleSheetTitle(dates[0], dates[2], new Date(2026, 11, 31, 14, 5)).startsWith(
        'Cronometer Trends 2026-12-29 to 2026-12-31 1405'
      )
    );

    const tsv = buildTrendsSummaryTsv(comp, bioSeries);
    assert.ok(tsv.includes('Cronometer Trends\t2026-12-29 to 2026-12-31'));
    assert.ok(tsv.includes('Vitamin C'));
    assert.ok(tsv.includes('Weight\tkg\t2'));

    const xlsxBytes = buildTrendsWorkbookXlsx({ computation: comp, biometricSeries: bioSeries });
    // Valid ZIP header 'PK\x03\x04' and contains all 4 worksheets
    assert.equal(xlsxBytes[0], 0x50);
    assert.equal(xlsxBytes[1], 0x4b);
    const decodedXml = new TextDecoder().decode(xlsxBytes);
    assert.ok(decodedXml.includes('name="Summary"'));
    assert.ok(decodedXml.includes('name="Nutrient Averages"'));
    assert.ok(decodedXml.includes('name="Daily Totals"'));
    assert.ok(decodedXml.includes('name="Biometrics"'));
    assert.ok(decodedXml.includes('Weight (kg)'));
  });

  await test('Stage A: 5-minute rounded timestamps (23:55 clamp) and group-preserving cross-day paste rules', () => {
    // 1. Nearest 5-minute rounding & late-night 23:55 clamping
    assert.equal(formatHmsHhMm(roundDateToNearestFiveMinutes(new Date(2026, 11, 31, 17, 2, 0))), '17:00');
    assert.equal(formatHmsHhMm(roundDateToNearestFiveMinutes(new Date(2026, 11, 31, 17, 2, 30))), '17:05');
    assert.equal(formatHmsHhMm(roundDateToNearestFiveMinutes(new Date(2026, 11, 31, 17, 3, 0))), '17:05');
    assert.equal(formatHmsHhMm(roundDateToNearestFiveMinutes(new Date(2026, 11, 31, 17, 58, 0))), '18:00');
    assert.equal(formatHmsHhMm(roundDateToNearestFiveMinutes(new Date(2026, 11, 31, 0, 1, 0))), '00:00');
    const lateClamp = roundDateToNearestFiveMinutes(new Date(2026, 11, 31, 23, 58, 10));
    assert.deepEqual(lateClamp, { hour: 23, minute: 55, second: 0 });
    assert.equal(formatHmsHhMm(lateClamp), '23:55');
    assert.equal(
      formatHmsHhMm(roundDateToNearestFiveMinutes(new Date(2026, 11, 31, 23, 59, 59))),
      '23:55'
    );

    // 2. Group-preserving cross-day paste vs same-day / single-group selected-group paste
    const mealGroups = [
      { index: 1, label: 'Breakfast' },
      { index: 2, label: 'Lunch' },
      { index: 3, label: 'Dinner' },
      { index: 4, label: 'Snacks' },
    ];
    const breakfastEntry = {
      kind: 'food' as const,
      foodId: 10,
      foodName: 'Oats',
      measureId: 1,
      quantity: 50,
      amountLabel: '50 g',
      group: 1,
      groupLabel: 'Breakfast',
      time: '08:00',
      seconds: 0,
      translationId: 0,
    };
    const lunchEntry = {
      kind: 'food' as const,
      foodId: 20,
      foodName: 'Soup',
      measureId: 1,
      quantity: 250,
      amountLabel: '250 g',
      group: 2,
      groupLabel: 'Lunch',
      time: '12:30',
      seconds: 0,
      translationId: 0,
    };
    const multiGroupClipboard = {
      sourceIsoDate: '2026-12-30',
      sourceGroupIndex: null,
      sourceGroupLabel: '',
      entries: [breakfastEntry, lunchEntry],
      copiedAtMs: 1,
    };
    const singleGroupClipboard = {
      sourceIsoDate: '2026-12-30',
      sourceGroupIndex: 1,
      sourceGroupLabel: 'Breakfast',
      entries: [breakfastEntry],
      copiedAtMs: 1,
    };
    const selectedDinner = { index: 3, label: 'Dinner' };

    // Multi-group -> different day: preserves each item's original group despite Dinner being selected
    assert.equal(shouldPreserveOriginalGroupsOnPaste(multiGroupClipboard, '2026-12-31'), true);
    assert.deepEqual(
      resolvePasteEntryTargetGroup({
        clipboard: multiGroupClipboard,
        entry: breakfastEntry,
        targetIsoDate: '2026-12-31',
        explicitGroup: selectedDinner,
        mealGroups,
      }),
      { index: 1, label: 'Breakfast', preservedOriginalGroup: true }
    );
    assert.deepEqual(
      resolvePasteEntryTargetGroup({
        clipboard: multiGroupClipboard,
        entry: lunchEntry,
        targetIsoDate: '2026-12-31',
        explicitGroup: selectedDinner,
        mealGroups,
      }),
      { index: 2, label: 'Lunch', preservedOriginalGroup: true }
    );

    // Multi-group -> SAME day: uses the selected target group (Dinner)
    assert.equal(shouldPreserveOriginalGroupsOnPaste(multiGroupClipboard, '2026-12-30'), false);
    assert.deepEqual(
      resolvePasteEntryTargetGroup({
        clipboard: multiGroupClipboard,
        entry: breakfastEntry,
        targetIsoDate: '2026-12-30',
        explicitGroup: selectedDinner,
        mealGroups,
      }),
      { index: 3, label: 'Dinner', preservedOriginalGroup: false }
    );

    // Single-group -> different day: uses the selected target group (Dinner)
    assert.equal(shouldPreserveOriginalGroupsOnPaste(singleGroupClipboard, '2026-12-31'), false);
    assert.deepEqual(
      resolvePasteEntryTargetGroup({
        clipboard: singleGroupClipboard,
        entry: breakfastEntry,
        targetIsoDate: '2026-12-31',
        explicitGroup: selectedDinner,
        mealGroups,
      }),
      { index: 3, label: 'Dinner', preservedOriginalGroup: false }
    );

    // Cross-day multi-group label fallback when target group index differs
    const renamedIndexGroups = [
      { index: 9, label: 'Breakfast' },
      { index: 10, label: 'Lunch' },
    ];
    assert.deepEqual(
      resolvePasteEntryTargetGroup({
        clipboard: multiGroupClipboard,
        entry: lunchEntry,
        targetIsoDate: '2026-12-31',
        explicitGroup: selectedDinner,
        mealGroups: renamedIndexGroups,
      }),
      { index: 10, label: 'Lunch', preservedOriginalGroup: true }
    );
  });

  await test('Stage B: setDayComplete RPC builder, DayInfo isComplete parsing, completion cache, and lock CSS', async () => {
    // 1. Verified setDayComplete GWT-RPC wire payload (true -> 1, false -> 0)
    const completePayload = buildSetDayCompletePayload({
      authToken: '55a42e07fa53608a742265c14b435639',
      userId: 7862,
      day: 23,
      month: 12,
      year: 2026,
      complete: true,
    });
    assert.equal(
      completePayload,
      '7|0|9|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|setDayComplete|java.lang.String/2004016611|com.cronometer.shared.entries.models.Day/782579793|Z|I|55a42e07fa53608a742265c14b435639|1|2|3|4|4|5|6|7|8|9|6|23|12|2026|1|7862|'
    );

    const incompletePayload = buildSetDayCompletePayload({
      authToken: '55a42e07fa53608a742265c14b435639',
      userId: 7862,
      day: 23,
      month: 12,
      year: 2026,
      complete: false,
    });
    assert.equal(
      incompletePayload,
      '7|0|9|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|setDayComplete|java.lang.String/2004016611|com.cronometer.shared.entries.models.Day/782579793|Z|I|55a42e07fa53608a742265c14b435639|1|2|3|4|4|5|6|7|8|9|6|23|12|2026|0|7862|'
    );

    assert.throws(
      () =>
        buildSetDayCompletePayload({
          authToken: 'bad',
          userId: 7862,
          day: 23,
          month: 12,
          year: 2026,
          complete: true,
        }),
      ValidationError
    );

    // 2. Parse real captured setDayComplete & empty getDayInfo responses
    const parsedCompleteTrue = parseGetDayInfoResponse(
      '//OK[0,0,0,0,2026,12,23,2,1,1,["com.cronometer.shared.entries.models.DayInfo/416556043","com.cronometer.shared.entries.models.Day/782579793"],0,7]'
    );
    assert.deepEqual(parsedCompleteTrue.date, { year: 2026, month: 12, day: 23 });
    assert.equal(parsedCompleteTrue.isComplete, true);
    assert.equal(parsedCompleteTrue.servings.length, 0);

    const parsedCompleteFalse = parseGetDayInfoResponse(
      '//OK[0,0,0,0,2026,12,23,2,0,1,["com.cronometer.shared.entries.models.DayInfo/416556043","com.cronometer.shared.entries.models.Day/782579793"],0,7]'
    );
    assert.deepEqual(parsedCompleteFalse.date, { year: 2026, month: 12, day: 23 });
    assert.equal(parsedCompleteFalse.isComplete, false);

    const parsedEmptyIncomplete = parseGetDayInfoResponse(
      '//OK[0,0,0,3,0,3,2026,12,22,2,0,1,["com.cronometer.shared.entries.models.DayInfo/416556043","com.cronometer.shared.entries.models.Day/782579793","java.util.ArrayList/4159755760"],0,7]'
    );
    assert.deepEqual(parsedEmptyIncomplete.date, { year: 2026, month: 12, day: 22 });
    assert.equal(parsedEmptyIncomplete.isComplete, false);

    // Real full-day capture (2026-12-08) also resolves boolean isComplete cleanly
    const dayInfoPath = path.resolve(
      process.cwd(),
      'public/assets/aistudio/getDayInfo-20261208_116bfc95.json'
    );
    if (fs.existsSync(dayInfoPath)) {
      const rawFile = fs.readFileSync(dayInfoPath, 'utf8');
      const startMarker = rawFile.indexOf('Response:\n[');
      const endMarker = rawFile.indexOf('\n\nSummary for that day:');
      const rawArray = rawFile.slice(startMarker + 'Response:\n'.length, endMarker).trim();
      const parsedFull = parseGetDayInfoResponse(`//OK${rawArray}`);
      assert.equal(typeof parsedFull.isComplete, 'boolean');
      assert.equal(parsedFull.servings.length, 56);
    }

    // 3. IndexedDbDayEntriesCache completion persistence (in-memory Node fallback)
    const dayCache = new IndexedDbDayEntriesCache();
    await dayCache.putMany([
      {
        isoDate: '2026-12-23',
        entries: {
          date: { year: 2026, month: 12, day: 23 },
          isComplete: true,
          servings: [
            { servingId: 's1', foodId: 10, measureId: 1, quantity: 100, group: 1, order: 1, time: '08:00' },
          ],
          exercises: [],
          biometrics: [],
          notes: [],
        },
        cachedAt: 1000,
      },
    ]);
    assert.deepEqual(await dayCache.getAllCompletedIsoDates(), ['2026-12-23']);

    // Flipping completion on cached day preserves servings and updates list
    await dayCache.updateDayComplete('2026-12-23', false);
    assert.deepEqual(await dayCache.getAllCompletedIsoDates(), []);
    const cachedAfterFlip = (await dayCache.getMany(['2026-12-23'])).get('2026-12-23');
    assert.equal(cachedAfterFlip?.entries.servings.length, 1);
    assert.equal(cachedAfterFlip?.entries.isComplete, false);

    // Updating completion for an uncached date creates a lightweight record
    await dayCache.updateDayComplete('2026-12-24', true);
    assert.deepEqual(await dayCache.getAllCompletedIsoDates(), ['2026-12-24']);
    dayCache.dispose();

    // 4. Day View lock badge/button & Calendar completed dot CSS checks
    const dvCss = buildDayViewCss();
    assert.ok(dvCss.includes('.sc-dv-complete-badge'));
    assert.ok(dvCss.includes('.sc-dv-btn-complete'));
    assert.ok(!/user-select\s*:\s*none/i.test(dvCss));
    assert.ok(!/text-transform\s*:\s*uppercase/i.test(dvCss));

    const calCss = buildCalendarPanelCss();
    assert.ok(calCss.includes('.sc-cal-day-complete::after'));
    assert.ok(!/user-select\s*:\s*none/i.test(calCss));
    assert.ok(!/text-transform\s*:\s*uppercase/i.test(calCss));
  });

  await test('Add Timestamp modal: 10-minute preset slots, midnight boundaries, flexible HH:MM parsing, and modal CSS', () => {
    // 1. Standard mid-day example: 14:03 -> default 14:05, 5 earlier & 5 later 10-min marks
    const midDay = computeTenMinuteTimestampPresets(new Date(2026, 11, 31, 14, 3, 0));
    assert.equal(midDay.defaultTime, '14:05');
    assert.deepEqual(midDay.earlierTimes, ['13:20', '13:30', '13:40', '13:50', '14:00']);
    assert.deepEqual(midDay.laterTimes, ['14:10', '14:20', '14:30', '14:40', '14:50']);

    // 2. Exact 10-minute default (14:01 -> 14:00): does not duplicate 14:00 in presets
    const exactTen = computeTenMinuteTimestampPresets(new Date(2026, 11, 31, 14, 1, 0));
    assert.equal(exactTen.defaultTime, '14:00');
    assert.deepEqual(exactTen.earlierTimes, ['13:10', '13:20', '13:30', '13:40', '13:50']);
    assert.deepEqual(exactTen.laterTimes, ['14:10', '14:20', '14:30', '14:40', '14:50']);

    // 3. Midnight lower boundary: omits negative/previous-day slots
    const earlyMorning = computeTenMinuteTimestampPresets(new Date(2026, 11, 31, 0, 14, 0));
    assert.equal(earlyMorning.defaultTime, '00:15');
    assert.deepEqual(earlyMorning.earlierTimes, ['00:00', '00:10']);
    assert.deepEqual(earlyMorning.laterTimes, ['00:20', '00:30', '00:40', '00:50', '01:00']);

    const midnight = computeTenMinuteTimestampPresets(new Date(2026, 11, 31, 0, 1, 0));
    assert.equal(midnight.defaultTime, '00:00');
    assert.deepEqual(midnight.earlierTimes, []);
    assert.deepEqual(midnight.laterTimes, ['00:10', '00:20', '00:30', '00:40', '00:50']);

    // 4. Midnight upper boundary: clamped at 23:55 with no wrap-around later slots
    const lateNight = computeTenMinuteTimestampPresets(new Date(2026, 11, 31, 23, 58, 0));
    assert.equal(lateNight.defaultTime, '23:55');
    assert.deepEqual(lateNight.earlierTimes, ['23:10', '23:20', '23:30', '23:40', '23:50']);
    assert.deepEqual(lateNight.laterTimes, []);

    // 5. Flexible 24-hour user time input parsing
    assert.deepEqual(parseFlexibleTimeInputToHms('14:05'), { hour: 14, minute: 5, second: 0 });
    assert.deepEqual(parseFlexibleTimeInputToHms('9:30'), { hour: 9, minute: 30, second: 0 });
    assert.deepEqual(parseFlexibleTimeInputToHms('1345'), { hour: 13, minute: 45, second: 0 });
    assert.deepEqual(parseFlexibleTimeInputToHms('930'), { hour: 9, minute: 30, second: 0 });
    assert.deepEqual(parseFlexibleTimeInputToHms('14.05'), { hour: 14, minute: 5, second: 0 });
    assert.deepEqual(parseFlexibleTimeInputToHms('23:59:12'), { hour: 23, minute: 59, second: 12 });
    assert.equal(parseFlexibleTimeInputToHms(''), null);
    assert.equal(parseFlexibleTimeInputToHms('24:00'), null);
    assert.equal(parseFlexibleTimeInputToHms('14:60'), null);
    assert.equal(parseFlexibleTimeInputToHms('abc'), null);
    assert.equal(parseFlexibleTimeInputToHms('99'), null);

    // 6. Modal CSS checks
    const tsCss = buildDayTimestampModalCss();
    assert.ok(tsCss.includes(`#${DAY_TIMESTAMP_MODAL_ID}`));
    assert.ok(tsCss.includes('.sc-dts-preset-row'));
    assert.ok(tsCss.includes('.sc-dts-input'));
    assert.ok(!/user-select\s*:\s*none/i.test(tsCss));
    assert.ok(!/text-transform\s*:\s*uppercase/i.test(tsCss));
  });

  await test('Audit Pass 1: HTTPS-only manifest, strict URL/MIME guards, user-preserving install merge, sender check, and offline popup', async () => {
    // 1. Manifest least-privilege & HTTPS-only patterns
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'extension/manifest.json'), 'utf8')
    ) as {
      permissions: string[];
      host_permissions: string[];
      content_scripts: Array<{ matches: string[] }>;
      web_accessible_resources: Array<{ matches: string[] }>;
      key: string;
    };
    assert.ok(!manifest.permissions.includes('scripting'));
    assert.ok(manifest.host_permissions.every((p) => p.startsWith('https://')));
    assert.ok(manifest.content_scripts.every((cs) => cs.matches.every((m) => m.startsWith('https://'))));
    assert.ok(
      manifest.web_accessible_resources.every((war) => war.matches.every((m) => m.startsWith('https://')))
    );
    assert.ok(manifest.key.length > 200);

    // 2. Strict hostname toggle URL resolver
    assert.equal(resolveToggleActionForUrl('https://cronometer.com/#diary'), 'toggle_sidebar');
    assert.equal(resolveToggleActionForUrl('https://app.cronometer.com/'), 'toggle_sidebar');
    assert.equal(resolveToggleActionForUrl('https://www.waitrose.com/ecom/my-orders'), 'toggle_waitrose_panel');
    assert.equal(resolveToggleActionForUrl('https://www.ocado.com/webshop/'), 'toggle_ocado_panel');
    assert.equal(resolveToggleActionForUrl('http://cronometer.com/'), null);
    assert.equal(resolveToggleActionForUrl('https://evil.example/?ref=cronometer.com'), null);
    assert.equal(resolveToggleActionForUrl('https://notcronometer.com/'), null);
    assert.equal(resolveToggleActionForUrl(undefined), null);

    // 3. Safe raster image Content-Type sanitization
    assert.equal(sanitizeImageContentType('image/jpeg; charset=utf-8'), 'image/jpeg');
    assert.equal(sanitizeImageContentType('image/jpg'), 'image/jpeg');
    assert.equal(sanitizeImageContentType('IMAGE/PNG'), 'image/png');
    assert.equal(sanitizeImageContentType('image/webp'), 'image/webp');
    assert.equal(sanitizeImageContentType('image/svg+xml'), null);
    assert.equal(sanitizeImageContentType('text/html'), null);
    assert.equal(sanitizeImageContentType(null), null);

    // 4. Install/update default merging preserves user edits while adding new defaults
    const merged = mergeDefaultsPreservingUser(
      { pb: 'Default PB', oats: 'Default Oats' },
      { pb: 'My Custom PB', chia: 'My Chia' }
    );
    assert.deepEqual(merged, {
      pb: 'My Custom PB',
      oats: 'Default Oats',
      chia: 'My Chia',
    });

    // 5. ChromeStorageRepository.remove maps Extension context invalidated error consistently
    const invalidatedChrome: ChromeApiLike = {
      runtime: {
        id: 'ext-self',
        lastError: { message: 'Extension context invalidated.' },
        getURL: (p) => p,
        sendMessage: () => undefined,
        onMessage: { addListener: () => undefined, removeListener: () => undefined },
        onInstalled: { addListener: () => undefined },
      },
      storage: {
        local: {
          get: (_k, cb) => cb({}),
          set: (_v, cb) => cb?.(),
          remove: (_k, cb) => cb?.(),
        },
        onChanged: { addListener: () => undefined, removeListener: () => undefined },
      },
    };
    const storageRepo = new ChromeStorageRepository(invalidatedChrome);
    await assert.rejects(
      () => storageRepo.remove(['wtr_exclusions']),
      ExtensionContextInvalidatedError
    );

    // 6. ChromeMessageBus.onMessage rejects foreign sender.id
    const capturedListeners: Array<
      (msg: unknown, sender: unknown, sendResponse: (res?: unknown) => void) => boolean | void
    > = [];
    const busChrome: ChromeApiLike = {
      runtime: {
        id: 'ext-self',
        getURL: (p) => p,
        sendMessage: () => undefined,
        onMessage: {
          addListener: (fn) => {
            capturedListeners.push(fn);
          },
          removeListener: () => undefined,
        },
        onInstalled: { addListener: () => undefined },
      },
    };
    const bus = new ChromeMessageBus(busChrome);
    let handledCount = 0;
    bus.onMessage(() => {
      handledCount += 1;
      return { ok: true };
    });
    assert.equal(capturedListeners.length, 1);
    const listener = capturedListeners[0];
    listener({ action: 'toggle_sidebar' }, { id: 'foreign-ext' }, () => undefined);
    assert.equal(handledCount, 0);
    listener({ action: 'toggle_sidebar' }, { id: 'ext-self' }, () => undefined);
    assert.equal(handledCount, 1);
    bus.dispose();

    // 7. Offline popup.html (no Google Fonts CDN link, no inline style attributes)
    const popupHtml = fs.readFileSync(path.resolve(process.cwd(), 'extension/popup.html'), 'utf8');
    assert.ok(!popupHtml.includes('fonts.googleapis.com'));
    assert.ok(!popupHtml.includes('fonts.gstatic.com'));
    assert.ok(!/\sstyle\s*=/i.test(popupHtml));
  });

  await test('Audit Pass 2: URL/HTML/TSV hardening, RPC validators, optimistic queue, single-pass matcher, strict shortcodes, and caches', async () => {
    // 1. Cronometer HTTPS-only URL guards in apiProfiles
    assert.equal(isSafeCronometerHttpsUrl('https://cronometer.com/cronometer/app'), true);
    assert.equal(isSafeCronometerHttpsUrl('https://api.cronometer.com/api/v3/food/123'), true);
    assert.equal(isSafeCronometerHttpsUrl('http://cronometer.com/cronometer/app'), false);
    assert.equal(isSafeCronometerHttpsUrl('https://evil.example/cronometer/app'), false);
    assert.equal(isSafeCronometerHttpsUrl('https://user:pass@cronometer.com/app'), false);
    assert.equal(
      sanitizeCronometerUrl('https://evil.example/steal', 'https://cronometer.com/cronometer/app'),
      'https://cronometer.com/cronometer/app'
    );

    const poisonedProfiles = mergeStoredApiProfiles({
      foodSearch: { urlTemplate: 'https://evil.example/search?query={query}' },
      foodData: { urlTemplate: 'http://cronometer.com/api/v3/food/{foodId}' },
      addServing: { rpcUrl: 'https://evil.example/rpc', moduleBase: 'http://evil.example/' },
      dayData: { rpcUrl: 'http://cronometer.com/rpc', moduleBase: 'https://evil.example/' },
    });
    assert.ok(poisonedProfiles.foodSearch.urlTemplate.startsWith('https://cronometer.com/'));
    assert.ok(poisonedProfiles.foodData.urlTemplate.startsWith('https://cronometer.com/'));
    assert.ok(poisonedProfiles.addServing.rpcUrl.startsWith('https://cronometer.com/'));
    assert.ok(poisonedProfiles.addServing.moduleBase.startsWith('https://cronometer.com/'));
    assert.ok(poisonedProfiles.dayData.rpcUrl.startsWith('https://cronometer.com/'));
    assert.ok(poisonedProfiles.dayData.moduleBase.startsWith('https://cronometer.com/'));
    const defaultProfiles = createDefaultApiProfiles();
    assert.ok(
      buildFoodSearchUrl(
        { ...defaultProfiles.foodSearch, urlTemplate: 'https://evil.example/{userId}?query={query}' },
        7862,
        'oats'
      ).startsWith('https://cronometer.com/')
    );
    assert.ok(
      buildFoodDataUrl(
        { ...defaultProfiles.foodData, urlTemplate: 'javascript:alert(1)' },
        42
      ).startsWith('https://cronometer.com/')
    );

    // 2. HTML snapshot sanitization & Tomorrow date parsing in diaryExporter
    assert.equal(
      parseCronometerDateText('Tomorrow', new Date(2026, 11, 31, 12, 0, 0)),
      '20270101'
    );
    assert.equal(
      sanitizeInlineCssText('body { color: red; }</style><script>alert(1)</script>'),
      'body { color: red; }<\\/style><script>alert(1)</script>'
    );
    assert.equal(
      buildSafeStylesheetLinkTag('https://cdn.example.com/a.css?x=1&y="2"'),
      '<link rel="stylesheet" href="https://cdn.example.com/a.css?x=1&amp;y=%222%22">'
    );
    assert.equal(buildSafeStylesheetLinkTag('javascript:alert(1)'), null);
    assert.equal(buildSafeStylesheetLinkTag('http://insecure.example.com/a.css'), null);

    const removedAttrs: string[] = [];
    const fakeEl = {
      attributes: [
        { name: 'class', value: 'row' },
        { name: 'onclick', value: 'alert(1)' },
        { name: 'href', value: 'javascript:alert(2)' },
        { name: 'src', value: 'data:text/html,<script>1</script>' },
      ],
      removeAttribute(name: string) {
        removedAttrs.push(name);
      },
      querySelectorAll() {
        return [];
      },
    };
    stripUnsafeDomAttributes(fakeEl as unknown as Element);
    assert.deepEqual(removedAttrs, ['onclick', 'href', 'src']);

    // 3. TSV formula neutralization (preserves negative numbers while neutralizing formula text)
    const formulaBreakdown = computeNutrientBreakdown({
      nutrientKey: 'protein',
      servings: [
        { servingId: 's1', foodId: 1, measureId: 1, quantity: 100, group: 0, order: 1, time: '08:00' },
      ],
      profilesById: new Map([
        [1, { foodId: 1, name: "=cmd|' /C calc'!A0", nutrients: { 203: 12 }, cachedAt: 1 }],
      ]),
      nutrientPrefs: createDefaultDayViewNutrients(),
      mode: 'grouped',
    })!;
    const formulaTsv = buildNutrientBreakdownTsv(formulaBreakdown, '=SUM(A1:A2)');
    assert.ok(formulaTsv.includes("'=cmd|' /C calc'!A0"));
    assert.ok(formulaTsv.includes('=SUM(A1:A2)'));

    // 4. Unified RPC validators (year upper bound 2199) & null shortVal encoding in updateOrders & stack reader
    assert.throws(
      () =>
        buildUpdateDiaryPayload({
          authToken: '6911b17589c915c9f0c8911b1133ad7b',
          userId: 7862,
          foodId: 1,
          measureId: 1,
          quantity: 100,
          day: 1,
          month: 1,
          year: 2250,
          group: 0,
          order: 1,
          hour: 8,
          minute: 0,
          second: 0,
        }),
      ValidationError
    );
    assert.throws(
      () =>
        buildUpdateOrdersPayload({
          authToken: '6911b17589c915c9f0c8911b1133ad7b',
          userId: 7862,
          day: 1,
          month: 1,
          year: 2250,
          entries: [],
        }),
      ValidationError
    );
    const nullShortPayload = buildUpdateOrdersPayload({
      authToken: '6911b17589c915c9f0c8911b1133ad7b',
      userId: 7862,
      day: 31,
      month: 12,
      year: 2026,
      entries: [
        {
          kind: 'note',
          entryId: 'B5n0te',
          metadata: null,
          text: 'Test',
          group: 0,
          order: 1,
          shortVal: null,
        },
      ],
    });
    assert.ok(!nullShortPayload.includes('java.lang.Short/551743396'));

    const stackReader = createGwtRpcStackReader('//OK[0,2,1,20,30,["Alpha","Beta"],0,7]');
    assert.ok(stackReader);
    assert.equal(stackReader.read(), 30);
    assert.equal(stackReader.readNum(), 20);
    assert.equal(stackReader.readStr(), 'Alpha');
    assert.equal(stackReader.readStr(), 'Beta');
    assert.equal(stackReader.readNullableStr(), null);

    // 5. rebuildDaySnapshotTotals handles Negative Adj & L -> mL conversion
    const totalsSnap = rebuildDaySnapshotTotals({
      isoDate: '2026-12-31',
      date: { year: 2026, month: 12, day: 31 },
      groups: ['Breakfast', 'Lunch', 'Dinner'],
      foods: [
        {
          kind: 'food',
          meal: 'Breakfast',
          time: '08:00',
          name: 'Water',
          weight: 0.5,
          weightType: 'L',
          calories: 0,
          calorieType: 'kcal',
        },
        {
          kind: 'food',
          meal: 'Breakfast',
          time: '08:05',
          name: 'Oats',
          weight: 100,
          weightType: 'g',
          calories: 380,
          calorieType: 'kcal',
        },
        {
          kind: 'food',
          meal: 'Breakfast',
          time: '08:10',
          name: 'Negative Adj Leftover',
          weight: 20,
          weightType: 'g',
          calories: 80,
          calorieType: 'kcal',
        },
      ],
      notes: [],
      foodCount: 0,
      exerciseCount: 0,
      noteCount: 0,
      totalWeightGrams: 0,
      hasGramEquivalentWeight: false,
      totalCalories: 0,
      exerciseCalories: 0,
      netCalories: 0,
      calorieType: 'kcal',
      syncedAtIso: '',
    });
    assert.equal(totalsSnap.totalWeightGrams, 580);
    assert.equal(totalsSnap.totalCalories, 300);
    assert.equal(totalsSnap.hasGramEquivalentWeight, true);

    // 6. applyOptimisticEditFood places item moved into empty middle group by snapshot.groups order
    const editOrderSnap = {
      ...totalsSnap,
      groups: ['Breakfast', 'Lunch', 'Dinner'],
      foods: [
        {
          kind: 'food' as const,
          meal: 'Breakfast',
          time: '08:00',
          name: 'Oats',
          weight: 50,
          weightType: 'g',
          calories: 200,
          calorieType: 'kcal',
        },
        {
          kind: 'food' as const,
          meal: 'Dinner',
          time: '19:00',
          name: 'Salmon',
          weight: 150,
          weightType: 'g',
          calories: 300,
          calorieType: 'kcal',
        },
      ],
    };
    const movedToEmptyLunch = applyOptimisticEditFood(
      editOrderSnap,
      [
        { servingId: 's1', foodId: 1, measureId: 1, quantity: 50, group: 0, order: 1, time: '08:00' },
        { servingId: 's2', foodId: 2, measureId: 1, quantity: 150, group: 2, order: 1, time: '19:00' },
      ],
      {
        rowIndex: 1,
        servingId: 's2',
        updatedItem: { meal: 'Lunch' },
        updatedServing: { group: 1, order: 1 },
      }
    );
    assert.deepEqual(
      movedToEmptyLunch.snapshot.foods.map((f) => `${f.meal}:${f.name}`),
      ['Breakfast:Oats', 'Lunch:Salmon']
    );

    const movedToEmptyFirst = applyOptimisticEditFood(
      {
        ...editOrderSnap,
        foods: [
          {
            kind: 'food',
            meal: 'Dinner',
            time: '19:00',
            name: 'Salmon',
            weight: 150,
            weightType: 'g',
            calories: 300,
            calorieType: 'kcal',
          },
          {
            kind: 'food',
            meal: 'Dinner',
            time: '19:05',
            name: 'Rice',
            weight: 100,
            weightType: 'g',
            calories: 130,
            calorieType: 'kcal',
          },
        ],
      },
      [
        { servingId: 's2', foodId: 2, measureId: 1, quantity: 150, group: 2, order: 1, time: '19:00' },
        { servingId: 's3', foodId: 3, measureId: 1, quantity: 100, group: 2, order: 2, time: '19:05' },
      ],
      {
        rowIndex: 1,
        servingId: 's3',
        updatedItem: { meal: 'Lunch' },
        updatedServing: { group: 1, order: 1 },
      }
    );
    assert.deepEqual(
      movedToEmptyFirst.snapshot.foods.map((f) => `${f.meal}:${f.name}`),
      ['Lunch:Rice', 'Dinner:Salmon']
    );

    // 7. DaySyncQueue reconciles touched dates even when a task fails, while preserving error status
    const q = new DaySyncQueue();
    const reconciledIsos: string[] = [];
    const seenStates: string[] = [];
    q.setCallbacks({
      onStatusChange: (s) => seenStates.push(s.state),
      onIdleReconcile: async (dates) => {
        for (const d of dates) reconciledIsos.push(toIsoDateKey(d));
      },
    });
    q.enqueue({
      isoDate: '2026-12-30',
      label: 'Good write',
      run: async () => undefined,
    });
    q.enqueue({
      isoDate: '2026-12-31',
      label: 'Failing write',
      run: async () => {
        throw new Error('Simulated RPC failure');
      },
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(reconciledIsos, ['2026-12-30', '2026-12-31']);
    assert.ok(seenStates.includes('error'));
    q.dispose();

    // 8. Single-pass matchFoodRowsToServingMap aligns rows accurately
    const mapResult = matchFoodRowsToServingMap(
      [
        { kind: 'food', meal: 'Breakfast', time: '08:00', name: 'Oats', weight: 50, weightType: 'g', calories: 190, calorieType: 'kcal' },
        { kind: 'note', meal: 'Breakfast', time: '08:05', name: 'Note', weight: null, weightType: '', calories: null, calorieType: '' },
        { kind: 'food', meal: 'Lunch', time: '12:00', name: 'Oats', weight: 80, weightType: 'g', calories: 304, calorieType: 'kcal' },
      ],
      [
        { servingId: 'srv-a', foodId: 10, measureId: 1, quantity: 50, group: 0, order: 1, time: '08:00' },
        { servingId: 'srv-b', foodId: 10, measureId: 1, quantity: 80, group: 1, order: 1, time: '12:00' },
      ],
      new Map([[10, { foodId: 10, name: 'Oats', nutrients: {}, cachedAt: 1 }]])
    );
    assert.equal(mapResult.get(0)?.servingId, 'srv-a');
    assert.equal(mapResult.get(1), undefined);
    assert.equal(mapResult.get(2)?.servingId, 'srv-b');

    // 9. Strict shortcode quantity parsing rejects malformed decimals and zero quantities
    const scMap = {
      e: { foodName: 'Egg', unit: 'Large', baseQuantity: 2, defaultQuantity: 2 },
    };
    const goodSc = parseShortcodeCommands('2e e1.5 .5e e', scMap);
    assert.equal(goodSc.errors.length, 0);
    assert.deepEqual(
      goodSc.commands.map((c) => c.quantity),
      [2, 1.5, 0.5, 2]
    );
    const badSc = parseShortcodeCommands('.e 1.2.3e 0e 1.e 2e3', scMap);
    assert.equal(badSc.commands.length, 0);
    assert.equal(badSc.errors.length, 5);

    // 10. Pre-indexed getNutrientsByGroup & cached icon regex resolution & IconCatalogService error isolation
    assert.equal(getNutrientsByGroup('vitamins'), getNutrientsByGroup('vitamins'));
    const iconPrefs = createDefaultDayViewIcons();
    iconPrefs.rules.push({
      id: 'r1',
      name: 'Coffee',
      target: 'food',
      pattern: 'coffee|espresso',
      icon: { kind: 'emoji', value: '☕' },
    });
    assert.equal(resolveEntryIcon({ kind: 'food', name: 'Iced Espresso' }, iconPrefs).value, '☕');
    assert.equal(resolveEntryIcon({ kind: 'food', name: 'Morning Coffee' }, iconPrefs).value, '☕');

    const fakeStorage = {
      get: async () => ({}),
      set: async () => undefined,
      remove: async () => undefined,
      onChanged: () => () => undefined,
    };
    const fakeBus = {
      sendRuntimeMessage: async () => ({ success: false }),
      sendTabMessage: async () => ({}),
      onMessage: () => () => undefined,
      dispose: () => undefined,
    };
    const catalogSvc = new IconCatalogService(fakeStorage as never, fakeBus as never);
    let secondListenerCalled = false;
    catalogSvc.onChange(() => {
      throw new Error('Boom in listener 1');
    });
    catalogSvc.onChange(() => {
      secondListenerCalled = true;
    });
    // Trigger emitChange via failed load in Node (no chrome.runtime.getURL)
    await catalogSvc.ensureEmojiLoaded();
    assert.equal(secondListenerCalled, true);
    catalogSvc.dispose();
  });

  await test('Day View bug fixes (mismatch snapshot, gram/ml measures, fixed-height diary toolbar CSS)', async () => {
    // 1. Mismatched day snapshot never carries another day's rows
    const mismatch = createMismatchedDaySnapshot(
      { year: 2028, month: 1, day: 1 },
      'Cronometer currently displays 2027-01-01 instead of 2028-01-01. Click Refresh to retry.'
    );
    assert.equal(mismatch.isoDate, '2028-01-01');
    assert.equal(mismatch.foods.length, 0);
    assert.equal(mismatch.notes.length, 0);
    assert.equal(mismatch.foodCount, 0);
    assert.equal(mismatch.totalCalories, 0);
    assert.ok(mismatch.syncWarning?.includes('2028-01-01'));

    // 2. Gram measures always equal 1 g/unit even when Cronometer sends value: 100 without amount: 100
    const chickpeaGramMeasure = { id: 901, name: 'g', value: 100 };
    assert.equal(getMeasureGramsPerUnit(chickpeaGramMeasure), 1);
    assert.equal(computeFoodServingGrams(chickpeaGramMeasure, 2), 2);
    assert.equal(computeDisplayQuantityFromBaseGrams(chickpeaGramMeasure, 2), 2);
    assert.equal(formatMeasureOptionLabel(chickpeaGramMeasure), 'g');

    assert.equal(getMeasureGramsPerUnit({ id: 902, name: 'grams', value: 100, amount: 1 }), 1);
    assert.equal(getMeasureGramsPerUnit({ id: 903, name: 'ml', value: 100 }), 1);
    assert.equal(formatMeasureOptionLabel({ id: 903, name: 'ml', value: 100 }), 'ml');

    const oilMlMeasure = { id: 904, name: 'ml', value: 92 };
    assert.equal(getMeasureGramsPerUnit(oilMlMeasure), 0.92);
    assert.equal(formatMeasureOptionLabel(oilMlMeasure), 'ml (0.9 g)');

    const cupMeasure = { id: 905, name: 'cup', value: 240 };
    assert.equal(getMeasureGramsPerUnit(cupMeasure), 240);
    assert.equal(formatMeasureOptionLabel(cupMeasure), 'cup (240 g)');

    // 3. Fixed single-line Diary toolbar & icon buttons CSS with selectable text
    const dvCss = buildDayViewCss();
    assert.ok(dvCss.includes('.sc-dv-diary-toolbar'));
    assert.ok(dvCss.includes('flex-wrap: nowrap;'));
    assert.ok(dvCss.includes('.sc-dv-btn-icon'));
    assert.ok(!/user-select\s*:\s*none/i.test(dvCss));
  });

  await test('Direct RPC Day View snapshot builder, cached food measures, and yearless date hardening', async () => {
    // 1. extractFoodNutrientProfile preserves sanitized measures alongside nutrients
    const extracted = extractFoodNutrientProfile(
      {
        id: 501,
        name: '  Chickpea Flour  ',
        nutrients: [
          { id: 208, amount: 387 },
          { id: 203, amount: 22.4 },
          { id: 204, amount: 6.7 },
          { id: 205, amount: 57.8 },
          { id: 291, amount: 10.8 },
        ],
        measures: [
          { id: 10, name: 'g', value: 100 },
          { id: 11, name: 'cup', value: 92, amount: 1 },
          { id: -1, name: 'invalid' },
        ],
      },
      1700000000000
    );
    assert.ok(extracted);
    assert.equal(extracted.foodId, 501);
    assert.equal(extracted.name, 'Chickpea Flour');
    assert.equal(extracted.nutrients[208], 387);
    assert.deepEqual(extracted.measures, [
      { id: 10, name: 'g', value: 100 },
      { id: 11, name: 'cup', value: 92, amount: 1 },
    ]);

    // 2. IndexedDbFoodNutrientCache preserves measures and stays compatible with legacy records without measures
    const cache = new IndexedDbFoodNutrientCache();
    await cache.putMany([
      extracted,
      { foodId: 502, name: 'Legacy Food', nutrients: { 208: 100 }, cachedAt: 1700000000000 },
    ]);
    const loaded = await cache.getMany([501, 502]);
    assert.deepEqual(loaded.get(501)?.measures, extracted.measures);
    assert.equal(loaded.get(502)?.measures, undefined);
    cache.dispose();

    // 3. findFoodIdsNeedingProfileOrMeasures flags missing profiles and legacy profiles without measures
    const needed = findFoodIdsNeedingProfileOrMeasures(
      [
        { servingId: 's1', foodId: 501, measureId: 11, quantity: 92, group: 1, order: 1, time: '08:00' },
        { servingId: 's2', foodId: 502, measureId: 1, quantity: 50, group: 1, order: 2, time: '08:05' },
        { servingId: 's3', foodId: 503, measureId: 1, quantity: 10, group: 1, order: 3, time: '08:10' },
      ],
      loaded
    );
    assert.deepEqual(needed, [502, 503]);

    // 4. resolveDiaryGroupLabelByIndex & detectDiaryGroupBaseOffset support 0-based custom groups by default
    //    and 1-based hidden-Uncategorized accounts when explicitly detected/configured
    assert.equal(resolveDiaryGroupLabelByIndex(0, ['Uncategorized', 'Breakfast', 'Lunch']), 'Uncategorized');
    assert.equal(resolveDiaryGroupLabelByIndex(1, ['Uncategorized', 'Breakfast', 'Lunch']), 'Breakfast');
    assert.equal(resolveDiaryGroupLabelByIndex(0, ['Breakfast', 'Lunch', 'Dinner']), 'Breakfast');
    assert.equal(resolveDiaryGroupLabelByIndex(1, ['Breakfast', 'Lunch', 'Dinner']), 'Lunch');
    assert.equal(resolveDiaryGroupLabelByIndex(2, ['Breakfast', 'Lunch', 'Dinner']), 'Dinner');
    assert.equal(resolveDiaryGroupLabelByIndex(0, ['Breakfast', 'Lunch', 'Dinner'], 1), 'Uncategorized');
    assert.equal(resolveDiaryGroupLabelByIndex(1, ['Breakfast', 'Lunch', 'Dinner'], 1), 'Breakfast');
    assert.equal(resolveDiaryGroupLabelByIndex(3, ['Breakfast', 'Lunch', 'Dinner'], 1), 'Dinner');
    assert.equal(resolveDiaryGroupLabelByIndex(0, []), '');
    assert.equal(resolveDiaryGroupLabelByIndex(2, []), 'Group 3');

    assert.equal(detectDiaryGroupBaseOffset(['Breakfast', 'Lunch', 'Dinner'], null, [0, 1, 2], null), 0);
    assert.equal(detectDiaryGroupBaseOffset(['Breakfast', 'Lunch', 'Dinner'], null, [1, 2], null), 0);
    assert.equal(detectDiaryGroupBaseOffset(['Breakfast', 'Lunch', 'Dinner'], null, [1, 3], null), 1);
    assert.equal(detectDiaryGroupBaseOffset(['Breakfast', 'Lunch', 'Dinner'], null, [0, 1], 1), 1);
    assert.equal(detectDiaryGroupBaseOffset(['Uncategorized', 'Breakfast', 'Lunch'], null, [0, 1], 1), 0);

    // 5. buildDaySnapshotFromRpc maps 0-based custom groups directly (no phantom Uncategorized)
    //    and agrees 1:1 with buildDayMealGroupOptions for Add Food and drag-and-drop
    const snapshot = buildDaySnapshotFromRpc({
      date: { year: 2028, month: 1, day: 1 },
      dayInfo: {
        date: { year: 2028, month: 1, day: 1 },
        isComplete: true,
        servings: [
          { servingId: 's1', foodId: 501, measureId: 11, quantity: 46, group: 0, order: 2, time: '08:30' },
          { servingId: 's2', foodId: 501, measureId: 10, quantity: 2, group: 0, order: 3, time: '08:35' },
        ],
        exercises: [
          {
            entryId: 'ex1',
            userId: 1,
            activityId: 10,
            categoryId: 1,
            extraInt: 0,
            calories: -150.4,
            field7: 0,
            field8: 0,
            minutes: 30,
            name: 'Brisk Walk',
            group: 1,
            order: 1,
            source: null,
            time: '12:00',
            seconds: 0,
            weight: 165,
            shortVal: 0,
          },
        ],
        biometrics: [
          {
            entryId: 'bio1',
            userId: 1,
            metricId: 7,
            unitId: 99,
            amount: 72.5,
            group: 0,
            order: 1,
            time: '07:00',
            seconds: 0,
            meta: null,
            externalId: null,
            source: null,
            shortVal: 0,
            extraIntObj: null,
            field9: 0,
            field10: 0,
          },
        ],
        notes: [
          {
            entryId: 'n1',
            userId: 1,
            metadata: null,
            text: 'New Year plan',
            group: 0,
            order: 4,
            time: '08:40',
            seconds: 0,
            shortVal: 0,
          },
        ],
      },
      profilesById: new Map([[501, extracted]]),
      knownDiaryGroups: ['Breakfast', 'Lunch', 'Dinner'],
      biometricCatalog: {
        categories: [],
        metrics: [],
        metricsById: {
          7: {
            metricId: 7,
            name: 'Weight',
            icon: '',
            isDuration: false,
            categoryId: 1,
            categoryName: 'Body',
            categoryIds: [1],
            units: [{ unitId: 99, name: 'kg', rawName: 'kg', conversionFactor: 1 }],
            userId: 0,
          },
        },
      },
      calorieTargetKcal: 2000,
    });

    assert.equal(snapshot.isoDate, '2028-01-01');
    assert.equal(snapshot.isComplete, true);
    assert.equal(snapshot.syncWarning, undefined);
    assert.deepEqual(snapshot.groups, ['Breakfast', 'Lunch', 'Dinner']);
    assert.equal(snapshot.foodCount, 2);
    assert.equal(snapshot.exerciseCount, 1);
    assert.equal(snapshot.biometricCount, 1);
    assert.equal(snapshot.noteCount, 1);
    assert.deepEqual(snapshot.notes, ['New Year plan']);
    assert.equal(snapshot.foods[0].kind, 'biometric');
    assert.equal(snapshot.foods[0].meal, 'Breakfast');
    assert.equal(snapshot.foods[0].name, 'Weight');
    assert.equal(snapshot.foods[0].weight, 72.5);
    assert.equal(snapshot.foods[0].weightType, 'kg');
    assert.equal(snapshot.foods[1].kind, 'food');
    assert.equal(snapshot.foods[1].meal, 'Breakfast');
    assert.equal(snapshot.foods[1].weight, 0.5);
    assert.equal(snapshot.foods[1].weightType, 'cup');
    assert.equal(snapshot.foods[2].kind, 'food');
    assert.equal(snapshot.foods[2].meal, 'Breakfast');
    assert.equal(snapshot.foods[2].weight, 2);
    assert.equal(snapshot.foods[2].weightType, 'g');
    assert.equal(snapshot.foods[3].kind, 'note');
    assert.equal(snapshot.foods[3].meal, 'Breakfast');
    assert.equal(snapshot.foods[3].name, 'New Year plan');
    assert.equal(snapshot.foods[4].kind, 'exercise');
    assert.equal(snapshot.foods[4].meal, 'Lunch');
    assert.equal(snapshot.foods[4].calories, -150.4);
    assert.equal(snapshot.exerciseCalories, -150.4);
    assert.ok(snapshot.totalCalories > 180);

    // Parity check: buildDayMealGroupOptions maps the exact same 0-based group indices
    const mealOpts = buildDayMealGroupOptions(
      snapshot,
      [
        { servingId: 's1', foodId: 501, measureId: 11, quantity: 46, group: 0, order: 2, time: '08:30' },
        { servingId: 's2', foodId: 501, measureId: 10, quantity: 2, group: 0, order: 3, time: '08:35' },
      ],
      [],
      ['Breakfast', 'Lunch', 'Dinner'],
      0
    );
    assert.deepEqual(mealOpts, [
      { index: 0, label: 'Breakfast', nextOrder: 4 },
      { index: 1, label: 'Lunch', nextOrder: 1 },
      { index: 2, label: 'Dinner', nextOrder: 1 },
    ]);

    // Hidden-Uncategorized (1-based) account parity check
    const hiddenUncatSnapshot = buildDaySnapshotFromRpc({
      date: { year: 2028, month: 1, day: 2 },
      dayInfo: {
        date: { year: 2028, month: 1, day: 2 },
        servings: [
          { servingId: 's9', foodId: 501, measureId: 10, quantity: 10, group: 1, order: 1, time: '09:00' },
        ],
        exercises: [],
        biometrics: [],
        notes: [],
      },
      profilesById: new Map([[501, extracted]]),
      knownDiaryGroups: ['Breakfast', 'Lunch', 'Dinner'],
      groupBaseOffset: 1,
    });
    assert.deepEqual(hiddenUncatSnapshot.groups, ['Breakfast', 'Lunch', 'Dinner']);
    assert.equal(hiddenUncatSnapshot.foods[0].meal, 'Breakfast');

    // 6. Yearless DOM date header hardening prevents 2028-01-01 from misreading as 2027-01-01
    assert.equal(hasExplicitYearInCronometerDateText('Jan 1'), false);
    assert.equal(hasExplicitYearInCronometerDateText('Sat, Jan 1'), false);
    assert.equal(hasExplicitYearInCronometerDateText('Jan 1, 2028'), true);
    assert.equal(hasExplicitYearInCronometerDateText('2028-01-01'), true);
    assert.equal(hasExplicitYearInCronometerDateText('Today'), true);

    const fixedNow = new Date(2027, 0, 1);
    const resolvedWithRpcYear = resolveCronometerPageDate(
      'Jan 1',
      { year: 2028, month: 1, day: 1 },
      fixedNow
    );
    assert.deepEqual(resolvedWithRpcYear, {
      date: { year: 2028, month: 1, day: 1 },
      yearVerified: true,
    });

    const resolvedYearlessNoRpc = resolveCronometerPageDate('Jan 1', null, fixedNow);
    assert.deepEqual(resolvedYearlessNoRpc, {
      date: { year: 2027, month: 1, day: 1 },
      yearVerified: false,
    });

    const resolvedExplicitYear = resolveCronometerPageDate(
      'Jan 2, 2027',
      { year: 2028, month: 1, day: 1 },
      fixedNow
    );
    assert.deepEqual(resolvedExplicitYear, {
      date: { year: 2027, month: 1, day: 2 },
      yearVerified: true,
    });
  });

  await test('Audit Pass 3: sniffer redaction, RPC context validation, Sheets URL sanitization, calendar date validation, and live row re-matching', () => {
    // 1. Sniffer request body redaction preserves gwtStrongName while redacting authToken & form/query secrets
    const rpcBody =
      '7|0|10|https://cronometer.com/cronometer/|C52D2FBC7F9F1326C3AAC17D1EC705B5|com.cronometer.shared.rpc.CronometerService|getDayInfo|java.lang.String/2004016611|com.cronometer.shared.entries.models.Day/782579793|I|deadbeef0123456789abcdef01234567|extra|slot|1|2|3|4|';
    const redactedRpc = redactTraceRequestBody(rpcBody);
    assert.ok(redactedRpc?.includes('C52D2FBC7F9F1326C3AAC17D1EC705B5'));
    assert.equal(redactedRpc?.includes('deadbeef0123456789abcdef01234567'), false);
    assert.ok(redactedRpc?.includes('[REDACTED]'));

    const formBody = 'note=Hello&nonce=secret12345&authToken=abcd9876&csrf=tok_999&safe=ok';
    const redactedForm = redactTraceRequestBody(formBody);
    assert.equal(redactedForm?.includes('secret12345'), false);
    assert.equal(redactedForm?.includes('abcd9876'), false);
    assert.equal(redactedForm?.includes('tok_999'), false);
    assert.ok(redactedForm?.includes('note=Hello'));
    assert.ok(redactedForm?.includes('safe=ok'));
    assert.equal(redactTraceRequestBody(undefined), undefined);

    // 2. RPC context patch sanitization whitelists fields and blocks injection
    const validPatch = sanitizeRpcContextPatch({
      userId: 7862,
      authToken: '0123456789abcdef0123456789abcdef',
      gwtStrongName: 'C52D2FBC7F9F1326C3AAC17D1EC705B5',
      gwtPermutation: 'AAAABBBBCCCCDDDDEEEEFFFF00001111',
      moduleBase: 'https://cronometer.com/cronometer/',
      dayType: 'com.cronometer.shared.entries.models.Day/782579793',
      servingType: 'com.cronometer.shared.entries.models.Serving/123456789',
      lastGroup: 2,
      lastOrder: 5,
      injectedEvilKey: 'ignored',
    });
    assert.equal(validPatch.userId, 7862);
    assert.equal(validPatch.authToken, '0123456789abcdef0123456789abcdef');
    assert.equal(validPatch.gwtStrongName, 'C52D2FBC7F9F1326C3AAC17D1EC705B5');
    assert.equal(validPatch.gwtPermutation, 'AAAABBBBCCCCDDDDEEEEFFFF00001111');
    assert.equal(validPatch.moduleBase, 'https://cronometer.com/cronometer/');
    assert.equal(validPatch.dayType, 'com.cronometer.shared.entries.models.Day/782579793');
    assert.equal(validPatch.servingType, 'com.cronometer.shared.entries.models.Serving/123456789');
    assert.equal(validPatch.lastGroup, 2);
    assert.equal(validPatch.lastOrder, 5);
    assert.equal('injectedEvilKey' in validPatch, false);

    const maliciousPatch = sanitizeRpcContextPatch({
      userId: -1,
      authToken: '0123456789abcdef|injected|token',
      gwtStrongName: 'not-32-hex',
      gwtPermutation: 'short',
      moduleBase: 'https://evil.example.com/cronometer/',
      dayType: 'com.evil/123|456',
      lastGroup: -5,
      lastOrder: 999999,
    });
    assert.deepEqual(maliciousPatch, {});
    assert.deepEqual(sanitizeRpcContextPatch(null), {});
    assert.deepEqual(sanitizeRpcContextPatch(['array']), {});

    // 3. Google Sheets webViewLink sanitization allows only https Google hosts and falls back to fileId
    assert.equal(
      sanitizeGoogleSheetsWebViewLink('https://docs.google.com/spreadsheets/d/abc123/edit?usp=drivesdk', 'abc123'),
      'https://docs.google.com/spreadsheets/d/abc123/edit?usp=drivesdk'
    );
    assert.equal(
      sanitizeGoogleSheetsWebViewLink('javascript:alert(1)', 'abc123'),
      'https://docs.google.com/spreadsheets/d/abc123/edit'
    );
    assert.equal(
      sanitizeGoogleSheetsWebViewLink('https://evil.com/phish', 'sheet_99'),
      'https://docs.google.com/spreadsheets/d/sheet_99/edit'
    );
    assert.equal(
      sanitizeGoogleSheetsWebViewLink('http://docs.google.com/spreadsheets/d/abc123/edit', 'abc123'),
      'https://docs.google.com/spreadsheets/d/abc123/edit'
    );
    assert.equal(sanitizeGoogleSheetsWebViewLink('https://evil.com/phish'), '');

    // 4. Calendar date validation rejects impossible dates and handles leap years & 21xx years
    const refNow = new Date(2027, 0, 1);
    assert.equal(parseCronometerDateToCalendarDate('Feb 30, 2027', refNow), null);
    assert.equal(parseCronometerDateToCalendarDate('Apr 31, 2027', refNow), null);
    assert.equal(parseCronometerDateToCalendarDate('2027-02-29', refNow), null);
    assert.deepEqual(parseCronometerDateToCalendarDate('Feb 29, 2028', refNow), {
      year: 2028,
      month: 2,
      day: 29,
    });
    assert.equal(hasExplicitYearInCronometerDateText('Jan 1, 2105'), true);
    assert.deepEqual(parseCronometerDateToCalendarDate('Jan 1, 2105', refNow), {
      year: 2105,
      month: 1,
      day: 1,
    });

    // 5. Live row index re-matching resolves shifted indices after concurrent insertions/deletions
    const mealGroups = [
      { index: 0, label: 'Breakfast', nextOrder: 3 },
      { index: 1, label: 'Lunch', nextOrder: 2 },
    ];
    const entries = {
      servings: [
        { servingId: 's10', foodId: 100, measureId: 1, quantity: 50, group: 0, order: 1, time: '08:00' },
        { servingId: 's20', foodId: 200, measureId: 1, quantity: 100, group: 0, order: 2, time: '08:15' },
      ],
      exercises: [],
      biometrics: [],
      notes: [
        {
          entryId: 'n30',
          userId: 1,
          metadata: null,
          text: 'Morning check-in',
          group: 1,
          order: 1,
          time: '12:00',
          seconds: 0,
          shortVal: 0,
        },
      ],
    };
    const shiftedSnapshot = {
      date: { year: 2027, month: 1, day: 1 },
      isoDate: '2027-01-01',
      title: 'Friday, 1 January 2027',
      foods: [
        { kind: 'food' as const, meal: 'Breakfast', time: '08:00', name: 'Oats', weight: 50, weightType: 'g', calories: 190, calorieType: 'kcal' },
        { kind: 'food' as const, meal: 'Breakfast', time: '08:15', name: 'Milk', weight: 100, weightType: 'g', calories: 60, calorieType: 'kcal' },
        { kind: 'note' as const, meal: 'Lunch', time: '12:00', name: 'Morning check-in', weight: null, weightType: '', calories: null, calorieType: '' },
      ],
      groups: ['Breakfast', 'Lunch'],
      notes: ['Morning check-in'],
      foodCount: 2,
      exerciseCount: 0,
      biometricCount: 0,
      noteCount: 1,
      totalCalories: 250,
      exerciseCalories: 0,
      netCalories: 250,
      calorieType: 'kcal',
      calorieTargetKcal: 2000,
      totalWeightGrams: 150,
      hasGramEquivalentWeight: true,
      macros: { fatPercent: '', carbsPercent: '', proteinPercent: '', saturatedFat: '' },
      isComplete: false,
      syncedAtIso: '2027-01-01T09:00:00.000Z',
    };

    const liveMap = mapLiveRowIndicesByEntryKey({ snapshot: shiftedSnapshot, entries, mealGroups });
    assert.equal(liveMap.get('food:s10'), 0);
    assert.equal(liveMap.get('food:s20'), 1);
    assert.equal(liveMap.get('note:n30'), 2);

    assert.equal(
      resolveLiveRowIndexForEntryKey({
        snapshot: shiftedSnapshot,
        entries,
        mealGroups,
        targetKey: 'food:s20',
      }),
      1
    );
    assert.equal(
      resolveLiveRowIndexForEntryKey({
        snapshot: shiftedSnapshot,
        entries,
        mealGroups,
        targetKey: 'food:deleted_id',
      }),
      -1
    );
  });

  await test(
    'Audit Pass 4A modal hardening (TSV formula escaping, modalShared helpers, CloudFileModal empty drives)',
    async () => {
      // 1. sanitizeTsvCell neutralizes spreadsheet formula prefixes and control whitespace
      assert.equal(sanitizeTsvCell('=HYPERLINK("https://evil.test")'), "'=HYPERLINK(\"https://evil.test\")");
      assert.equal(sanitizeTsvCell('+cmd|\' /C calc\'!A0'), "'+cmd|' /C calc'!A0");
      assert.equal(sanitizeTsvCell('-1+2'), "'-1+2");
      assert.equal(sanitizeTsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
      assert.equal(sanitizeTsvCell('Oats\twith\nMilk\r\n'), 'Oats with Milk');
      assert.equal(sanitizeTsvCell('100 g'), '100 g');

      // 2. buildFoodInspectorTsv sanitizes food metadata and nutrient fields
      const tsv = buildFoodInspectorTsv({
        foodName: '=IMPORTXML("https://evil.test","//a")',
        amountText: '+100 g',
        caloriesText: '250 kcal',
        groups: [
          {
            id: 'protein',
            label: '@General\tGroup',
            rows: [
              {
                key: 'protein',
                name: '=Protein\nRow',
                group: 'protein',
                indent: 0,
                amount: 12.5,
                unit: 'g',
                rda: 50,
                max: null,
                percentRda: 25,
                barPercent: 25,
                status: 'under',
              },
            ],
          },
        ],
      });
      assert.ok(tsv.includes("Food\t'=IMPORTXML(\"https://evil.test\",\"//a\")"));
      assert.ok(tsv.includes("Serving\t'+100 g"));
      assert.ok(tsv.includes("'@General Group\t'=Protein Row\t12.5\tg\t25%"));

      // 3. Shared time normalization & formatting
      assert.equal(normalizeTimeToHm('7:05'), '07:05');
      assert.equal(normalizeTimeToHm('23:59:12'), '23:59');
      assert.equal(normalizeTimeToHm('00:00'), '00:00');
      assert.equal(normalizeTimeToHm('25:00'), '');
      assert.equal(normalizeTimeToHm('12:99'), '');
      assert.equal(normalizeTimeToHm('not-a-time'), '');
      assert.equal(normalizeTimeToHm(undefined), '');
      assert.equal(formatSharedLocalTimeHm(new Date(2027, 0, 1, 6, 4)), '06:04');
      assert.equal(formatSharedLocalTimeHm(new Date(2027, 0, 1, 18, 45)), '18:45');

      // 4. Shared modal z-index hierarchy and font stack invariants
      assert.ok(MODAL_SYSTEM_FONT_STACK.length > 0);
      assert.ok(MODAL_Z_INDEX.deleteConfirm > MODAL_Z_INDEX.cloudFile);
      assert.ok(MODAL_Z_INDEX.cloudFile > MODAL_Z_INDEX.crudDialog);
      assert.ok(MODAL_Z_INDEX.crudDialog > MODAL_Z_INDEX.timestamp);
      assert.ok(MODAL_Z_INDEX.timestamp > MODAL_Z_INDEX.transferFood);
      assert.ok(MODAL_Z_INDEX.transferFood > MODAL_Z_INDEX.addFood);
      assert.ok(MODAL_Z_INDEX.foodInspector > MODAL_Z_INDEX.nutrientBreakdown);

      // 5. CloudFileModal returns null safely when no cloud drives are connected
      const modal = new CloudFileModal();
      const result = await modal.open({
        mode: 'open',
        theme: 'light',
        connectedDrives: [],
        initialProvider: 'pcloud',
        initialFolderPath: '',
        initialFileName: 'config.json',
        listFolder: async () => {
          throw new Error('listFolder should not be called when connectedDrives is empty');
        },
        createFolder: async () => {
          throw new Error('createFolder should not be called');
        },
      });
      assert.equal(result, null);
      assert.equal(modal.isOpen(), false);
    }
  );

  await test(
    'Audit Pass 4B views, exporters, and accessibility hardening',
    async () => {
      // 1. trendsExporter XML 1.0 control-char stripping & formula injection guard
      assert.equal(escapeTrendsXml('A\x00B\x0BC\x1FD\t\n\r<&>"\''), 'ABCD\t\n\r&lt;&amp;&gt;&quot;&apos;');
      assert.equal(guardSpreadsheetFormulaText('=SUM(A1:A2)'), "'=SUM(A1:A2)");
      assert.equal(guardSpreadsheetFormulaText('+1+1'), "'+1+1");
      assert.equal(guardSpreadsheetFormulaText('-2+3'), "'-2+3");
      assert.equal(guardSpreadsheetFormulaText('@HYPERLINK("x")'), "'@HYPERLINK(\"x\")");
      assert.equal(guardSpreadsheetFormulaText('\tcmd'), "'\tcmd");
      assert.equal(guardSpreadsheetFormulaText('Plain text'), 'Plain text');

      // 2. trendsExporter Summary sheet sums foods + exercises + biometrics + notes & guards formula strings
      const sampleDay = {
        date: { year: 2027, month: 1, day: 2 },
        isoDate: '2027-01-02',
        isLogged: true,
        foodCount: 2,
        exerciseCount: 1,
        biometricCount: 3,
        noteCount: 1,
        intakeCalories: 500,
        exerciseCalories: 100,
        netCalories: 400,
        fatGrams: 10,
        netCarbsGrams: 60,
        proteinGrams: 40,
        fatPct: 18,
        carbsPct: 49,
        proteinPct: 33,
        dayComputation: computeDayNutrientSummary([], new Map(), createDefaultDayViewNutrients()),
      };
      const sampleTrendsComp = {
        start: sampleDay.date,
        end: sampleDay.date,
        totalDays: 1,
        loggedDays: 1,
        emptyDays: 0,
        includeEmptyDays: false,
        divisorDays: 1,
        totalServings: 2,
        totalExercises: 1,
        totalBiometrics: 3,
        totalNotes: 1,
        missingFoodIds: [],
        avgIntakeCalories: 500,
        avgExerciseCalories: 100,
        avgNetCalories: 400,
        calorieTargetKcal: 2000,
        avgCalorieTargetPct: 25,
        avgFatGrams: 10,
        avgNetCarbsGrams: 60,
        avgProteinGrams: 40,
        avgFatPct: 18,
        avgCarbsPct: 49,
        avgProteinPct: 33,
        groups: [
          {
            id: 'protein' as const,
            label: '=InjectedGroup',
            rows: [
              {
                key: 'protein',
                name: '+Protein',
                group: 'protein' as const,
                indent: 0 as const,
                unit: 'g',
                rda: 50,
                max: null,
                avgAmount: 40,
                totalAmount: 40,
                minAmount: 40,
                maxAmount: 40,
                percentRda: 80,
                barPercent: 80,
                status: 'under' as const,
                daysMet: 0,
                daysOverMax: 0,
                activeDayCount: 1,
              },
            ],
          },
        ],
        days: [sampleDay],
      };
      const xlsxBytes = buildTrendsWorkbookXlsx({ computation: sampleTrendsComp });
      const xlsxZip = await JSZip.loadAsync(xlsxBytes);
      const summaryXml = await xlsxZip.file('xl/worksheets/sheet1.xml')!.async('string');
      assert.match(
        summaryXml,
        /<t[^>]*>Total Logged Entries<\/t><\/is><\/c><c r="B\d+"[^>]*><v>7<\/v><\/c>/,
        'Summary sheet Total Logged Entries must sum servings + exercises + biometrics + notes (2+1+3+1=7)'
      );
      const nutrientsXml = await xlsxZip.file('xl/worksheets/sheet2.xml')!.async('string');
      assert.ok(nutrientsXml.includes('&apos;=InjectedGroup</t>'));
      assert.ok(nutrientsXml.includes('&apos;+Protein</t>'));

      // 3. iconEngine hex color normalization & typed fallback attributes (zero raw fallback HTML)
      assert.equal(normalizeIconHexColor('#2563eb', '#000000'), '#2563eb');
      assert.equal(normalizeIconHexColor('#2563eb; background:url(javascript:alert(1))', '#16a34a'), '#16a34a');
      const imgHtml = renderIconSpecHtml(
        { kind: 'url', value: 'https://example.com/icon.png' },
        {
          theme: 'light',
          size: 16,
          resolveLucideSvg: () => null,
          fallbackSpec: { kind: 'lucide', value: 'apple', lightColor: '#16a34a', darkColor: '#4ade80' },
        }
      );
      assert.ok(!imgHtml.includes('data-sc-icon-fallback-html'), 'Must not embed raw fallback HTML in data attribute');
      assert.ok(imgHtml.includes('data-sc-icon-fallback-kind="lucide"'));
      assert.ok(imgHtml.includes('data-sc-icon-fallback-value="apple"'));
      assert.ok(imgHtml.includes('data-sc-icon-fallback-color="#16a34a"'));

      // 4. Shared compareDayFoodItems & formatCompactMetric cached formatter
      const itemA: DayFoodItem = {
        kind: 'food',
        meal: 'Breakfast',
        time: '08:00',
        name: 'Banana',
        weight: 120,
        weightType: 'g',
        calories: 105,
        calorieType: 'kcal',
      };
      const itemB: DayFoodItem = {
        kind: 'food',
        meal: 'Breakfast',
        time: '09:30',
        name: 'Apple',
        weight: 200,
        weightType: 'g',
        calories: 95,
        calorieType: 'kcal',
      };
      assert.ok(compareDayFoodItems(itemA, itemB, 'name', 'asc') > 0);
      assert.ok(compareDayFoodItems(itemA, itemB, 'calories', 'desc') < 0);
      assert.ok(compareDayFoodItems(itemA, itemB, 'time', 'asc') < 0);
      assert.equal(formatCompactMetric(1234), '1,234');
      assert.equal(formatCompactMetric(12.34), '12.3');

      // 5. Generic packNutrientCardsIntoColumns packs arbitrary card types evenly
      const customCards = [
        { id: 'c1', rows: [1, 2, 3, 4, 5] },
        { id: 'c2', rows: [1] },
        { id: 'c3', rows: [1, 2] },
      ];
      const packedCustom = packNutrientCardsIntoColumns(customCards, 2);
      assert.equal(packedCustom.length, 2);
      assert.deepEqual(
        packedCustom.map((col) => col.map((c) => c.id)),
        [['c1'], ['c2', 'c3']]
      );

      // 6. Single-pass excludedRowIds in computeNutrientGroupMatrix
      const prefs = createDefaultDayViewNutrients();
      const profiles = new Map([
        [1, { foodId: 1, name: 'Food A', nutrients: { '203': 20 }, cachedAt: 0 }],
        [2, { foodId: 2, name: 'Food B', nutrients: { '203': 10 }, cachedAt: 0 }],
      ]);
      const servings = [
        { servingId: 's1', foodId: 1, measureId: 1, quantity: 100, group: 0, order: 1, time: '08:00' },
        { servingId: 's2', foodId: 2, measureId: 1, quantity: 100, group: 0, order: 2, time: '12:00' },
      ];
      const excludedMatrix = computeNutrientGroupMatrix({
        scope: 'protein',
        servings,
        profilesById: profiles,
        nutrientPrefs: prefs,
        mode: 'grouped',
        excludedRowIds: new Set(['food:1', 'food:stale-999']),
      });
      assert.equal(excludedMatrix.rows.length, 2);
      assert.equal(excludedMatrix.totalGrams, 100);
      const proteinRow = excludedMatrix.nutrients.find((n) => n.key === 'protein');
      assert.equal(proteinRow?.amount, 10);

      // 7. Interactive SVG day targets include keyboard tabindex + button role + focus-visible CSS
      const chartSvg = buildCaloriesMacrosChartSvg(sampleTrendsComp, {
        mode: 'macros',
        showRollingAvg: false,
      });
      assert.ok(chartSvg.includes('tabindex="0" role="button" aria-label="'));
      assert.ok(buildTrendsChartsCss().includes('.sc-tr-chart-day:focus-visible'));
    }
  );

  await test(
    'v1.374 UX enhancements: Cut+Paste transfer safety, tab drag-and-drop reorder, compact header icons, and context submenus',
    async () => {
      // 1. reorderMainTabsState pure tab reordering (left, right, before, after, no-op)
      const tabs = ['cronometer', 'day:2027-01-01', 'day:2027-01-02', 'preferences'] as const;
      assert.deepEqual(
        reorderMainTabsState(tabs, 'preferences', 'cronometer', true),
        ['preferences', 'cronometer', 'day:2027-01-01', 'day:2027-01-02']
      );
      assert.deepEqual(
        reorderMainTabsState(tabs, 'cronometer', 'day:2027-01-02', false),
        ['day:2027-01-01', 'day:2027-01-02', 'cronometer', 'preferences']
      );
      assert.deepEqual(
        reorderMainTabsState(tabs, 'day:2027-01-02', 'day:2027-01-01', true),
        ['cronometer', 'day:2027-01-02', 'day:2027-01-01', 'preferences']
      );
      // Same-tab or missing tab is a clean no-op
      assert.deepEqual(
        reorderMainTabsState(tabs, 'day:2027-01-01', 'day:2027-01-01', true),
        [...tabs]
      );
      assert.deepEqual(
        reorderMainTabsState(tabs, 'day:2099-01-01', 'cronometer', true),
        [...tabs]
      );

      // 2. Cut clipboard pure helpers (copy vs cut, source key extraction by ISO date)
      assert.equal(isClipboardCutMode(null), false);
      const copyClipboard = {
        mode: 'copy' as const,
        sourceIsoDate: '2027-01-01',
        sourceGroupIndex: 0,
        sourceGroupLabel: 'Breakfast',
        entries: [
          {
            kind: 'food' as const,
            sourceEntryId: 'srv-1',
            foodId: 101,
            foodName: 'Oats',
            measureId: 1,
            quantity: 50,
            amountLabel: '50 g',
            group: 0,
            groupLabel: 'Breakfast',
            time: '08:00',
            seconds: 0,
            translationId: 0,
          },
        ],
        copiedAtMs: Date.now(),
      };
      assert.equal(isClipboardCutMode(copyClipboard), false);
      assert.equal(getClipboardCutSourceKeysForIso(copyClipboard, '2027-01-01').size, 0);

      const cutClipboard = { ...copyClipboard, mode: 'cut' as const };
      assert.equal(isClipboardCutMode(cutClipboard), true);
      assert.deepEqual(
        Array.from(getClipboardCutSourceKeysForIso(cutClipboard, '2027-01-01')),
        ['food:srv-1']
      );
      assert.equal(getClipboardCutSourceKeysForIso(cutClipboard, '2027-01-02').size, 0);

      // 3. DayTransferCoordinator Cut + Paste deletes source ONLY after paste succeeds,
      //    preserves source on failed paste, and respects Complete-locked source day
      const makeFoodSnapshot = (isoDate: string, foods: DayFoodItem[]) => ({
        date: { year: 2027, month: 1, day: Number(isoDate.slice(8, 10)) },
        isoDate,
        title: isoDate,
        foods,
        groups: ['Breakfast', 'Lunch'],
        notes: [],
        foodCount: foods.length,
        exerciseCount: 0,
        biometricCount: 0,
        noteCount: 0,
        totalCalories: foods.reduce((sum, f) => sum + (f.calories ?? 0), 0),
        exerciseCalories: 0,
        netCalories: foods.reduce((sum, f) => sum + (f.calories ?? 0), 0),
        calorieType: 'kcal',
        calorieTargetKcal: 2000,
        totalWeightGrams: foods.reduce((sum, f) => sum + (f.weight ?? 0), 0),
        hasGramEquivalentWeight: true,
        macros: { fatPercent: '', carbsPercent: '', proteinPercent: '', saturatedFat: '' },
        isComplete: false,
        syncedAtIso: '2027-01-01T09:00:00.000Z',
      });

      const createCutHarness = (opts: {
        failAdd?: boolean;
        sourceComplete?: boolean;
      } = {}) => {
        const removedServingIds: string[] = [];
        const addedPayloads: Array<{ isoDate: string; foodId: number; group: number }> = [];
        const toasts: Array<{ msg: string; tone?: string }> = [];
        const snapshots = new Map<string, ReturnType<typeof makeFoodSnapshot>>([
          [
            '2027-01-01',
            makeFoodSnapshot('2027-01-01', [
              {
                kind: 'food',
                meal: 'Breakfast',
                time: '08:00',
                name: 'Oats',
                weight: 50,
                weightType: 'g',
                calories: 190,
                calorieType: 'kcal',
              },
            ]),
          ],
          ['2027-01-02', makeFoodSnapshot('2027-01-02', [])],
        ]);
        const servingsByIso = new Map<string, Array<{ servingId: string; foodId: number; measureId: number; quantity: number; group: number; order: number; time: string }>>([
          [
            '2027-01-01',
            [{ servingId: 'srv-cut-1', foodId: 101, measureId: 1, quantity: 50, group: 0, order: 1, time: '08:00' }],
          ],
          ['2027-01-02', []],
        ]);

        const pendingQueuePromises: Promise<unknown>[] = [];
        let getSourceComplete = () => Boolean(opts.sourceComplete);
        const directClient = {
          getContext: () => ({ userId: 1 }),
          addFoodServing: async (params: { date: { year: number; month: number; day: number }; foodId: number; group: number }) => {
            if (opts.failAdd) {
              throw new Error('Simulated paste failure');
            }
            const iso = `${params.date.year}-${String(params.date.month).padStart(2, '0')}-${String(params.date.day).padStart(2, '0')}`;
            addedPayloads.push({ isoDate: iso, foodId: params.foodId, group: params.group });
          },
          fetchDayInfoServings: async (date: { year: number; month: number; day: number }) => {
            const iso = `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
            return iso === '2027-01-02'
              ? [{ servingId: 'srv-pasted-1', foodId: 101, measureId: 1, quantity: 50, group: 1, order: 1, time: '08:00' }]
              : servingsByIso.get(iso) ?? [];
          },
          removeFoodServing: async (servingId: string) => {
            removedServingIds.push(servingId);
          },
        };
        const daySync = {
          getCapturedServings: (iso: string) => servingsByIso.get(iso) ?? [],
          setCapturedServings: (iso: string, next: typeof servingsByIso extends Map<string, infer V> ? V : never) => {
            servingsByIso.set(iso, [...next]);
          },
          getCapturedExercises: () => [],
          setCapturedExercises: () => {},
          getCapturedBiometrics: () => [],
          setCapturedBiometrics: () => {},
          getCapturedNotes: () => [],
          setCapturedNotes: () => {},
          getCapturedGroupNames: () => ['Breakfast', 'Lunch'],
          getCapturedBiometricCatalog: () => null,
          markCronometerPageDirty: () => {},
          setCapturedComplete: () => {},
          getCapturedComplete: (iso: string) => (iso === '2027-01-01' ? getSourceComplete() : false),
        };
        const syncQueue = {
          enqueue: (job: {
            isoDate: string;
            label: string;
            run: (ctx: {
              registerReconciledServingId: (tempId: string, realId: string) => void;
              resolveServingId: (id: string) => string;
            }) => Promise<void>;
            onSuccess?: () => void | Promise<void>;
            onError?: (err: unknown) => void | Promise<void>;
          }) => {
            const idMap = new Map<string, string>();
            const p = Promise.resolve()
              .then(() =>
                job.run({
                  registerReconciledServingId: (tempId, realId) => idMap.set(tempId, realId),
                  resolveServingId: (id) => idMap.get(id) ?? id,
                })
              )
              .then(async () => {
                await job.onSuccess?.();
              })
              .catch(async (err) => {
                await job.onError?.(err);
              });
            pendingQueuePromises.push(p);
          },
        };

        const coordinator = new DayTransferCoordinator(
          {
            directClient: directClient as never,
            daySync: daySync as never,
            syncQueue: syncQueue as never,
            foodNutrientCache: { getMany: async () => new Map() } as never,
            dayView: { clearSelection: () => {} } as never,
            dayDeleteConfirmModal: {} as never,
            dayTimestampModal: {} as never,
            dayTransferFoodModal: {} as never,
          },
          {
            getTheme: () => 'light',
            getKnownDiaryGroups: () => ['Breakfast', 'Lunch'],
            getKnownDiaryGroupOffset: () => 0,
            getDaySnapshot: (iso) => snapshots.get(iso),
            isDayComplete: (iso) => (iso === '2027-01-01' ? getSourceComplete() : false),
            getDayNutrientProfiles: () => new Map(),
            captureKnownDiaryGroups: () => {},
            buildEmptyDaySnapshot: (iso) => makeFoodSnapshot(iso, []),
            commitOptimisticDayState: (iso, nextSnap, nextServings) => {
              snapshots.set(iso, nextSnap as ReturnType<typeof makeFoodSnapshot>);
              servingsByIso.set(iso, nextServings as never);
            },
            ensureDayEntriesAndProfilesForIso: async (iso) => ({
              servings: servingsByIso.get(iso) ?? [],
              exercises: [],
              biometrics: [],
              notes: [],
              biometricCatalog: null,
              profilesById: new Map(),
            }),
            renderWorkbenchAndDayView: () => {},
            showToast: (msg, tone) => {
              toasts.push({ msg, tone });
            },
          }
        );

        const flushQueue = async () => {
          while (pendingQueuePromises.length > 0) {
            const batch = pendingQueuePromises.splice(0, pendingQueuePromises.length);
            await Promise.all(batch);
          }
        };

        const setSourceComplete = (fn: () => boolean) => {
          getSourceComplete = fn;
        };

        return {
          coordinator,
          flushQueue,
          setSourceComplete,
          removedServingIds,
          addedPayloads,
          toasts,
          snapshots,
          servingsByIso,
        };
      };

      // 3a. Happy path: Cut from Jan 1 -> Paste to Jan 2 -> source removed, clipboard cleared
      const happy = createCutHarness();
      await happy.coordinator.cutFoodRowsToClipboard('2027-01-01', [0], 'Breakfast');
      assert.equal(happy.coordinator.getClipboardMode(), 'cut');
      assert.equal(happy.coordinator.getClipboardCount(), 1);
      assert.deepEqual(Array.from(happy.coordinator.getCutRowIndicesForIso('2027-01-01')), [0]);
      assert.deepEqual(Array.from(happy.coordinator.getCutRowIndicesForIso('2027-01-02')), []);
      await happy.coordinator.pasteFoodClipboard('2027-01-02', 'Lunch');
      await happy.flushQueue();
      assert.equal(happy.addedPayloads.length, 1);
      assert.deepEqual(happy.removedServingIds, ['srv-cut-1']);
      assert.equal(happy.coordinator.getClipboardCount(), 0);
      assert.equal(happy.coordinator.getClipboardMode(), 'copy');
      assert.equal(happy.snapshots.get('2027-01-01')?.foodCount, 0);

      // 3b. Failed paste: source NOT deleted, clipboard restored so user can retry
      const failed = createCutHarness({ failAdd: true });
      await failed.coordinator.cutFoodRowsToClipboard('2027-01-01', [0], 'Breakfast');
      await failed.coordinator.pasteFoodClipboard('2027-01-02', 'Lunch');
      await failed.flushQueue();
      assert.deepEqual(failed.removedServingIds, []);
      assert.equal(failed.coordinator.getClipboardCount(), 1);
      assert.equal(failed.coordinator.getClipboardMode(), 'cut');
      assert.equal(failed.snapshots.get('2027-01-01')?.foodCount, 1);

      // 3c. Attempting to Cut on an already-Complete day is blocked cleanly
      const preLocked = createCutHarness({ sourceComplete: true });
      await preLocked.coordinator.cutFoodRowsToClipboard('2027-01-01', [0], 'Breakfast');
      assert.equal(preLocked.coordinator.getClipboardCount(), 0);
      assert.ok(preLocked.toasts.some((t) => /complete/i.test(t.msg)));

      // 3d. Source day locked Complete AFTER Cut and BEFORE Paste: paste succeeds, source NOT deleted, warning toast shown
      let lockedAfterCut = false;
      const locked = createCutHarness();
      locked.setSourceComplete(() => lockedAfterCut);
      await locked.coordinator.cutFoodRowsToClipboard('2027-01-01', [0], 'Breakfast');
      assert.equal(locked.coordinator.getClipboardCount(), 1);
      lockedAfterCut = true;
      await locked.coordinator.pasteFoodClipboard('2027-01-02', 'Lunch');
      await locked.flushQueue();
      assert.equal(locked.addedPayloads.length, 1);
      assert.deepEqual(locked.removedServingIds, []);
      assert.equal(locked.coordinator.getClipboardCount(), 0);
      assert.ok(
        locked.toasts.some((t) => /marked complete/i.test(t.msg)),
        'Should warn when source day was locked Complete'
      );

      // 4. Day View stylesheet contains compact icon buttons, Cut pending row style, submenu edge-flip rules,
      //    and respects no user-select: none / no text-transform: uppercase
      const dvCss = buildDayViewCss();
      assert.ok(dvCss.includes('.sc-dv-btn-add-entry'));
      assert.ok(dvCss.includes('.sc-dv-plus-icon'));
      assert.ok(dvCss.includes('.sc-dv-btn-hdr-icon'));
      assert.ok(dvCss.includes('.sc-dv-hdr-green'));
      assert.ok(dvCss.includes('.sc-dv-hdr-red'));
      assert.ok(dvCss.includes('.sc-dv-hdr-close'));
      assert.ok(dvCss.includes('.sc-dv-food-row.is-cut-pending'));
      assert.ok(dvCss.includes('.sc-dv-ctx-subwrap'));
      assert.ok(dvCss.includes('.sc-dv-ctx-submenu'));
      assert.ok(dvCss.includes('.sc-dv-ctx-submenu.is-flip-left'));
      assert.ok(dvCss.includes('.sc-dv-ctx-submenu.is-flip-up'));
      assert.ok(!/user-select\s*:\s*none/i.test(dvCss), 'Day View CSS must not set user-select: none');
      assert.ok(!/text-transform\s*:\s*uppercase/i.test(dvCss), 'Day View CSS must not set text-transform: uppercase');
    }
  );

  await test('v1.375: Calendar keyboard arrow navigation helpers and retired Classic sidebar cleanup work accurately', () => {
    // 1. addDaysUtc crosses month, year, and leap-year boundaries accurately
    assert.deepEqual(addDaysUtc({ year: 2026, month: 12, day: 31 }, 1), {
      year: 2027,
      month: 1,
      day: 1,
    });
    assert.deepEqual(addDaysUtc({ year: 2027, month: 1, day: 1 }, -1), {
      year: 2026,
      month: 12,
      day: 31,
    });
    assert.deepEqual(addDaysUtc({ year: 2028, month: 2, day: 28 }, 1), {
      year: 2028,
      month: 2,
      day: 29,
    });
    assert.deepEqual(addDaysUtc({ year: 2028, month: 2, day: 28 }, 7), {
      year: 2028,
      month: 3,
      day: 6,
    });

    const today = { year: 2027, month: 1, day: 2 };

    // 2. Single-date navigation with plain arrows (±1 day, ±7 days)
    const stepRight = applyCalendarArrowStep({
      primary: { year: 2027, month: 1, day: 2 },
      rangeStart: null,
      rangeEnd: null,
      rangeActiveEnd: null,
      fallbackDate: today,
      deltaDays: 1,
      shiftKey: false,
    });
    assert.deepEqual(stepRight.primary, { year: 2027, month: 1, day: 3 });
    assert.equal(stepRight.rangeStart, null);
    assert.equal(stepRight.rangeEnd, null);
    assert.deepEqual(stepRight.focusDate, { year: 2027, month: 1, day: 3 });

    const stepUp = applyCalendarArrowStep({
      primary: { year: 2027, month: 1, day: 2 },
      rangeStart: null,
      rangeEnd: null,
      rangeActiveEnd: null,
      fallbackDate: today,
      deltaDays: -7,
      shiftKey: false,
    });
    assert.deepEqual(stepUp.primary, { year: 2026, month: 12, day: 26 });
    assert.equal(stepUp.rangeStart, null);

    // 3. Whole-range shifting with plain arrows preserves span length
    const shiftRangeRight = applyCalendarArrowStep({
      primary: { year: 2027, month: 1, day: 5 },
      rangeStart: { year: 2027, month: 1, day: 5 },
      rangeEnd: { year: 2027, month: 1, day: 8 },
      rangeActiveEnd: { year: 2027, month: 1, day: 8 },
      fallbackDate: today,
      deltaDays: 1,
      shiftKey: false,
    });
    assert.deepEqual(shiftRangeRight.rangeStart, { year: 2027, month: 1, day: 6 });
    assert.deepEqual(shiftRangeRight.rangeEnd, { year: 2027, month: 1, day: 9 });
    assert.deepEqual(shiftRangeRight.primary, { year: 2027, month: 1, day: 6 });
    assert.deepEqual(shiftRangeRight.rangeActiveEnd, { year: 2027, month: 1, day: 9 });
    assert.deepEqual(shiftRangeRight.focusDate, { year: 2027, month: 1, day: 9 });

    const shiftRangeDown = applyCalendarArrowStep({
      primary: shiftRangeRight.primary,
      rangeStart: shiftRangeRight.rangeStart,
      rangeEnd: shiftRangeRight.rangeEnd,
      rangeActiveEnd: shiftRangeRight.rangeActiveEnd,
      fallbackDate: today,
      deltaDays: 7,
      shiftKey: false,
    });
    assert.deepEqual(shiftRangeDown.rangeStart, { year: 2027, month: 1, day: 13 });
    assert.deepEqual(shiftRangeDown.rangeEnd, { year: 2027, month: 1, day: 16 });
    assert.equal(shiftRangeDown.rangeDiff, 3);

    // 4. Shift + Arrow starts a range from a single selected date, expands, shrinks, collapses, and flips
    const startRange = applyCalendarArrowStep({
      primary: { year: 2027, month: 1, day: 10 },
      rangeStart: null,
      rangeEnd: null,
      rangeActiveEnd: null,
      fallbackDate: today,
      deltaDays: 1,
      shiftKey: true,
    });
    assert.deepEqual(startRange.primary, { year: 2027, month: 1, day: 10 });
    assert.deepEqual(startRange.rangeStart, { year: 2027, month: 1, day: 10 });
    assert.deepEqual(startRange.rangeEnd, { year: 2027, month: 1, day: 11 });
    assert.deepEqual(startRange.rangeActiveEnd, { year: 2027, month: 1, day: 11 });

    // Expand by 1 week
    const expandRange = applyCalendarArrowStep({
      primary: startRange.primary,
      rangeStart: startRange.rangeStart,
      rangeEnd: startRange.rangeEnd,
      rangeActiveEnd: startRange.rangeActiveEnd,
      fallbackDate: today,
      deltaDays: 7,
      shiftKey: true,
    });
    assert.deepEqual(expandRange.rangeStart, { year: 2027, month: 1, day: 10 });
    assert.deepEqual(expandRange.rangeEnd, { year: 2027, month: 1, day: 18 });
    assert.equal(expandRange.rangeDiff, 8);

    // Collapse active end back onto anchor -> clears range cleanly
    const collapseRange = applyCalendarArrowStep({
      primary: startRange.primary,
      rangeStart: startRange.rangeStart,
      rangeEnd: startRange.rangeEnd,
      rangeActiveEnd: startRange.rangeActiveEnd,
      fallbackDate: today,
      deltaDays: -1,
      shiftKey: true,
    });
    assert.deepEqual(collapseRange.primary, { year: 2027, month: 1, day: 10 });
    assert.equal(collapseRange.rangeStart, null);
    assert.equal(collapseRange.rangeEnd, null);
    assert.equal(collapseRange.rangeDiff, null);
    assert.deepEqual(collapseRange.rangeActiveEnd, { year: 2027, month: 1, day: 10 });

    // Flip active end across the anchor to before the anchor
    const flipRange = applyCalendarArrowStep({
      primary: startRange.primary,
      rangeStart: startRange.rangeStart,
      rangeEnd: startRange.rangeEnd,
      rangeActiveEnd: startRange.rangeActiveEnd,
      fallbackDate: today,
      deltaDays: -3,
      shiftKey: true,
    });
    assert.deepEqual(flipRange.primary, { year: 2027, month: 1, day: 10 });
    assert.deepEqual(flipRange.rangeStart, { year: 2027, month: 1, day: 8 });
    assert.deepEqual(flipRange.rangeEnd, { year: 2027, month: 1, day: 10 });
    assert.deepEqual(flipRange.rangeActiveEnd, { year: 2027, month: 1, day: 8 });
    assert.deepEqual(flipRange.focusDate, { year: 2027, month: 1, day: 8 });

    // 5. Retired Classic sidebar chrome is absent from sidebarTemplate HTML while Workbench panel host stays intact
    const sidebarHtml = buildCronometerSidebarHtml();
    assert.equal(sidebarHtml.includes('cronometer-sc-classic-header'), false);
    assert.equal(sidebarHtml.includes('cronometer-sc-classic-footer'), false);
    assert.equal(sidebarHtml.includes('cronometer-sc-primary-nav-row'), false);
    assert.equal(sidebarHtml.includes('cronometer-sc-pin'), false);
    assert.equal(sidebarHtml.includes('cronometer-sc-position'), false);
    assert.equal(sidebarHtml.includes('cronometer-sc-close'), false);
    assert.ok(sidebarHtml.includes('cronometer-sc-workbench-panel-header'));
    assert.ok(sidebarHtml.includes('cronometer-sc-left-pane-host'));
    assert.ok(sidebarHtml.includes('cronometer-sc-tab-log'));
    assert.ok(sidebarHtml.includes('cronometer-sc-tab-calendar'));

    // 6. Original Cronometer view CSS renders full-width unobstructed layout without Classic sidebar offsets
    const originalCss = buildWorkbenchLayoutCss({
      viewMode: 'classic',
      theme: 'light',
      workbenchSideOpen: true,
      workbenchSideWidth: 360,
      activeTab: 'calendar',
      openMainTabs: ['cronometer'],
      activeMainTab: 'cronometer',
      watchTarget: null,
      watchCaptureCount: 0,
      hideCookiePreferencesButton: false,
      hideSupportButton: false,
    });
    assert.ok(originalCss.includes('width: 100% !important;'));
    assert.ok(originalCss.includes('margin-left: 0px !important;'));
    assert.ok(originalCss.includes('margin-right: 0px !important;'));
    assert.ok(originalCss.includes(`margin-top: ${MENU_BAR_HEIGHT}px !important;`));
    assert.equal(originalCss.includes(`padding-bottom: ${STATUS_BAR_HEIGHT}px !important;`), false);
  });

  await test('Audit Pass 5: Download SPA packager, build SVG guard, deploy script safety, and lightweight manifest work accurately', async () => {
    // 1. parseManifestMetadata handles 4-part MV3 versions without version_name and invalid JSON cleanly
    const fourPartOnly = parseManifestMetadata(JSON.stringify({ name: 'Test Ext', version: '1.3.7.6' }));
    assert.equal(fourPartOnly.name, 'Test Ext');
    assert.equal(fourPartOnly.version, APP_VERSION);
    assert.equal(fourPartOnly.manifestVersion, '1.3.7.6');
    assert.equal(fourPartOnly.zipFileName, getExtensionZipFileName(APP_VERSION));

    const brokenJsonMeta = parseManifestMetadata('{invalid json');
    assert.equal(brokenJsonMeta.name, APP_NAME);
    assert.equal(brokenJsonMeta.version, APP_VERSION);

    // 2. ZIP entry path validator & PNG signature guard
    assert.equal(assertSafeZipEntryPath('icons/icon48.png'), 'icons/icon48.png');
    assert.throws(() => assertSafeZipEntryPath('../evil.js'), ValidationError);
    assert.throws(() => assertSafeZipEntryPath('/etc/passwd'), ValidationError);
    assert.throws(() => assertSafeZipEntryPath('foo\\bar.js'), ValidationError);
    assert.throws(() => assertSafeZipEntryPath('a//b.js'), ValidationError);

    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    assert.equal(isValidPngBytes(pngHeader), true);
    assert.equal(isValidPngBytes(new TextEncoder().encode('<!doctype html>')), false);

    // 3. BrowserExtensionPackager rejects HTML-disguised PNG icons and supports on-demand asset list packaging
    const htmlFallbackPackager = new BrowserExtensionPackager(async (url) => {
      if (url.endsWith('.json')) {
        return { ok: true, status: 200, text: async () => '{}', blob: async () => new Uint8Array() };
      }
      return {
        ok: true,
        status: 200,
        text: async () => '<html>not a png</html>',
        blob: async () => new TextEncoder().encode('<html>not a png</html>'),
      };
    });
    await assert.rejects(
      () => htmlFallbackPackager.createZipBlob({ 'manifest.json': '{}' }),
      ValidationError
    );
    await assert.rejects(
      () => htmlFallbackPackager.createZipBlob({ '../escape.txt': 'x' }),
      ValidationError
    );

    const publicExtDir = path.resolve(process.cwd(), 'public/extension');
    const onDemandPackager = new BrowserExtensionPackager(async (url) => {
      assert.ok(url.startsWith('/extension/'));
      const rel = url.slice('/extension/'.length);
      const abs = path.join(publicExtDir, rel);
      if (!fs.existsSync(abs)) {
        return { ok: false, status: 404, text: async () => '', blob: async () => new Uint8Array() };
      }
      const buf = fs.readFileSync(abs);
      return {
        ok: true,
        status: 200,
        text: async () => buf.toString('utf8'),
        blob: async () => new Uint8Array(buf),
      };
    });
    const manifestModule = await import('../src/data/extensionManifest.ts');
    assert.ok(manifestModule.EXTENSION_PACKAGE_ASSETS.includes('manifest.json'));
    assert.ok(manifestModule.EXTENSION_PACKAGE_ASSETS.includes('icons/icon48.png'));
    assert.ok(manifestModule.EXTENSION_PACKAGE_ASSETS.includes('data/lucide-catalog.json'));

    const onDemandBlob = await onDemandPackager.createZipBlobFromAssetList(
      manifestModule.EXTENSION_PACKAGE_ASSETS
    );
    const onDemandZip = await JSZip.loadAsync(await onDemandBlob.arrayBuffer());
    assert.ok(onDemandZip.file('manifest.json'));
    assert.ok(onDemandZip.file('content.js'));
    assert.ok(onDemandZip.file('icons/icon128.png'));
    assert.ok(onDemandZip.file('data/emoji-catalog.json'));
    onDemandPackager.dispose();

    // 4. Build-time Lucide SVG sanitizer accepts static geometry and rejects active/unsafe markup
    assert.doesNotThrow(() =>
      assertSafeLucideInnerSvg('check', '<path d="M20 6 9 17l-5-5" /><circle cx="12" cy="12" r="2" />')
    );
    assert.throws(() => assertSafeLucideInnerSvg('bad1', '<script>alert(1)</script>'));
    assert.throws(() => assertSafeLucideInnerSvg('bad2', '<foreignObject><div>x</div></foreignObject>'));
    assert.throws(() => assertSafeLucideInnerSvg('bad3', '<path d="M0 0" onload="alert(1)" />'));
    assert.throws(() => assertSafeLucideInnerSvg('bad4', '<image href="javascript:alert(1)" />'));

    // 5. Lightweight extensionManifest.ts (< 10 KB), DEFLATE pre-built ZIP, and no Google Fonts in index.html
    const manifestModSize = fs.statSync(path.resolve(process.cwd(), 'src/data/extensionManifest.ts')).size;
    assert.ok(manifestModSize < 10_000, `Expected lightweight extensionManifest.ts (<10KB), got ${manifestModSize} bytes`);

    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    assert.equal(indexHtml.includes('fonts.googleapis.com'), false, 'index.html must not load unused Google Fonts');
    assert.equal(indexHtml.includes('fonts.gstatic.com'), false, 'index.html must not preconnect to Google Fonts');

    const prebuiltZipBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public/assets/aistudio/cronometer_shortcode_companion_0f67f9f1.zip')
    );
    // ZIP local file header compression method bytes at offset 8..9 (little-endian 8 = DEFLATE)
    const compressionMethod = prebuiltZipBytes.readUInt16LE(8);
    assert.equal(compressionMethod, 8, 'Pre-built ZIP should use DEFLATE compression (method 8)');

    // 6. Deploy script rejects archives missing top-level manifest.json without modifying existing targets
    const scriptPath = path.resolve(process.cwd(), `scripts/deploy-${TARGET_DIRECTORY}.sh`);
    const liveYear = execFileSync('date', ['+%Y'], { encoding: 'utf8' }).trim();
    const guardHome = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-script-guard-'));
    try {
      const downloadsDir = path.join(guardHome, `pCloudDrive/${liveYear}/downloads`);
      const localTargetDir = path.join(guardHome, 'local/setup/chrome', TARGET_DIRECTORY);
      const pcloudTargetDir = path.join(
        guardHome,
        `pCloudDrive/${liveYear}/subjects/computers/setup/chrome`,
        TARGET_DIRECTORY
      );
      fs.mkdirSync(downloadsDir, { recursive: true });
      fs.mkdirSync(localTargetDir, { recursive: true });
      fs.mkdirSync(pcloudTargetDir, { recursive: true });
      fs.writeFileSync(path.join(localTargetDir, 'keep.txt'), 'preserved');

      const noManifestZip = new JSZip();
      noManifestZip.file('nested/manifest.json', '{}');
      fs.writeFileSync(
        path.join(downloadsDir, `${ZIP_BASE_NAME}_v9.000.zip`),
        await noManifestZip.generateAsync({ type: 'nodebuffer' })
      );

      let rejectedMissingManifest = false;
      try {
        execFileSync('bash', [scriptPath], {
          env: { ...process.env, HOME: guardHome },
          stdio: 'pipe',
        });
      } catch {
        rejectedMissingManifest = true;
      }
      assert.equal(rejectedMissingManifest, true, 'Deploy script must reject ZIP missing top-level manifest.json');
      assert.equal(
        fs.readFileSync(path.join(localTargetDir, 'keep.txt'), 'utf8'),
        'preserved',
        'Existing local Chrome folder must remain untouched when archive validation fails'
      );
    } finally {
      fs.rmSync(guardHome, { recursive: true, force: true });
    }
  });

  await test('Audit Pass 6 (Stage 6A): Shared OOXML hardening, helper deduplication, and pagehide lifecycle wiring', async () => {
    // 1. Shared single-source-of-truth references across domain modules
    assert.strictEqual(normalizeSharedHexColor, normalizeHexColor);
    assert.strictEqual(normalizeSharedHexColor, normalizeIconHexColor);
    assert.strictEqual(escapeOoxmlXml, escapeTrendsXml);
    assert.strictEqual(guardOoxmlFormulaText, guardSpreadsheetFormulaText);
    assert.strictEqual(sanitizeOoxmlTsvCell, sanitizeTsvCell);

    // 2. Nutrient .xlsx workbook strips XML 1.0 control chars and guards formula-injection food names
    const riskyFoodName = '=SUM(A1:A2)\x07 & <script>';
    const nutrientXlsx = buildNutrientWorkbookXlsx({
      dateLabel: '2027-01-02',
      matrix: {
        scope: 'vitamins',
        label: 'Vitamins',
        mode: 'servings',
        nutrients: [
          {
            key: 'vitaminC',
            name: 'Vitamin C',
            group: 'vitamins',
            indent: 0,
            amount: 45,
            unit: 'mg',
            rda: 90,
            max: 2000,
            percentRda: 50,
            barPercent: 50,
            status: 'under',
          },
        ],
        rows: [
          {
            id: 'row-1',
            foodId: 101,
            foodName: riskyFoodName,
            servingCount: 1,
            times: ['08:30'],
            grams: 100,
            values: { vitaminC: 45 },
          },
        ],
        totalGrams: 100,
        missingFoodIds: [],
      },
    });
    const nutrientZip = await JSZip.loadAsync(nutrientXlsx);
    const nutrientSheet1 = await nutrientZip.file('xl/worksheets/sheet1.xml')!.async('string');
    assert.equal(nutrientSheet1.includes('\x07'), false, 'Illegal XML 1.0 control char must be stripped');
    assert.ok(
      nutrientSheet1.includes('&apos;=SUM(A1:A2) &amp; &lt;script&gt;'),
      'Formula-triggering food name must be single-quote guarded and XML-escaped'
    );

    // 3. Grocery .xlsx workbook guards scraped names/prices while preserving legitimate SUM formula cell
    const groceryXlsx = buildOrderCalculationXlsx({
      rawDateText: '2 Jan 2027',
      dateStr: '2027-01-02',
      htmlFileName: 'waitrose-2027-01-02.html',
      orderNumber: 'WTR-123',
      status: 'Delivered',
      deliveryDateTime: '2027-01-02 10:00',
      totalCost: '£2.50',
      totalOriginalCount: 2,
      totalExcludedCount: 1,
      categoryGroups: [
        {
          categoryName: '+Category\x0b',
          items: [
            {
              name: '=HYPERLINK("https://evil.example")\x00',
              size: '500g',
              price: '£2.50',
              totalPrice: '£2.50',
              quantity: '1',
              imageUrl: '',
              imageFileName: '',
              productUrl: '',
            },
          ],
        },
      ],
      excludedItems: [
        {
          name: '@SUM(1,2)',
          size: '1 pack',
          price: '£1.00',
          totalPrice: '£1.00',
          quantity: '1',
          imageUrl: '',
          imageFileName: '',
          productUrl: '',
          category: 'Excluded',
        },
      ],
    });
    const groceryZip = await JSZip.loadAsync(groceryXlsx);
    const grocerySheet1 = await groceryZip.file('xl/worksheets/sheet1.xml')!.async('string');
    const grocerySheet2 = await groceryZip.file('xl/worksheets/sheet2.xml')!.async('string');
    assert.equal(grocerySheet1.includes('\x00'), false);
    assert.equal(grocerySheet1.includes('\x0b'), false);
    assert.ok(grocerySheet1.includes('&apos;=HYPERLINK(&quot;https://evil.example&quot;)'));
    assert.ok(grocerySheet1.includes('&apos;+Category'));
    assert.ok(grocerySheet1.includes('<f>SUM(B2:B2)</f><v>2.50</v>'));
    assert.ok(grocerySheet2.includes('&apos;@SUM(1,2)'));

    // 4. Cross-domain dependency & lifecycle hygiene verification
    const readSrc = (rel: string): string => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.equal(
      readSrc('extension-src/cronometer/nutrientSpreadsheetExporter.ts').includes('../grocery/xlsxBuilder'),
      false
    );
    assert.equal(
      readSrc('extension-src/cronometer/trendsExporter.ts').includes('../grocery/xlsxBuilder'),
      false
    );
    const diaryExporterSrc = readSrc('extension-src/cronometer/diaryExporter.ts');
    assert.equal(diaryExporterSrc.includes('#cronometer-sc-toggle'), false);
    assert.ok(diaryExporterSrc.includes('isNodeInsideExtensionUi'));

    const trendsEngineSrc = readSrc('extension-src/cronometer/trendsEngine.ts');
    assert.equal(trendsEngineSrc.includes('function addDaysUtc('), false);
    assert.ok(trendsEngineSrc.includes('addDaysUtc'));

    const cronEntrySrc = readSrc('extension-src/cronometer/entry.ts');
    assert.ok(cronEntrySrc.includes("'pagehide'"));
    assert.ok(cronEntrySrc.includes('disposePendingBlobDownloads'));
    assert.ok(cronEntrySrc.includes('controller.dispose()'));

    const grocerySidebarSrc = readSrc('extension-src/grocery/grocerySidebar.ts');
    assert.ok(grocerySidebarSrc.includes('export function mountGrocerySidebar'));
    assert.ok(grocerySidebarSrc.includes("'pagehide'"));
    assert.ok(readSrc('extension-src/grocery/waitroseEntry.ts').includes('mountGrocerySidebar'));
    assert.ok(readSrc('extension-src/grocery/ocadoEntry.ts').includes('mountGrocerySidebar'));
  });

  console.log(`\nAll ${passed} unit test groups passed.`);
}

runAll().catch((err) => {
  console.error('\nTest suite failed:', err);
  process.exit(1);
});
