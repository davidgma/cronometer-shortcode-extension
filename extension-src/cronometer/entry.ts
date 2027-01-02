// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Composition root for the Cronometer content script, wiring shared
 * infrastructure services into CronometerSidebarController with a single-instance guard.
 * Docs:
 * - Chrome Content Scripts: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
 * - MDN DOMContentLoaded: https://developer.mozilla.org/en-US/docs/Web/API/Document/DOMContentLoaded_event
 */

import { IndexedDbDayEntriesCache } from '../infrastructure/dayEntriesCache.ts';
import { IndexedDbFolderStore } from '../infrastructure/folderHandleStore.ts';
import { IndexedDbFoodNutrientCache } from '../infrastructure/foodNutrientCache.ts';
import { ChromeMessageBus } from '../infrastructure/messageBus.ts';
import { ChromeStorageRepository } from '../infrastructure/storageRepository.ts';
import { disposePendingBlobDownloads } from '../shared/ooxmlWorkbook.ts';
import { CronometerCalendarPanel } from './calendarPanel.ts';
import { CloudFileModal } from './cloudFileModal.ts';
import { CronometerSidebarController } from './cronometerSidebar.ts';
import { DayAddFoodModal } from './dayAddFoodModal.ts';
import { DayBiometricModal } from './dayBiometricModal.ts';
import { DayDeleteConfirmModal, DayEditFoodModal } from './dayEditFoodModal.ts';
import { DayExerciseModal } from './dayExerciseModal.ts';
import { DayFoodInspectorModal } from './dayFoodInspectorModal.ts';
import { DayNoteModal } from './dayNoteModal.ts';
import { CronometerDaySyncController } from './daySyncController.ts';
import { DaySyncQueue } from './daySyncQueue.ts';
import { DayTimestampModal } from './dayTimestampModal.ts';
import { DayTransferFoodModal } from './dayTransferFoodModal.ts';
import { CronometerDayView } from './dayView.ts';
import { CronometerDetailExporter } from './diaryExporter.ts';
import { CronometerDirectApiClient } from './directApiClient.ts';
import { IconCatalogService } from './iconCatalogService.ts';
import { NutrientBreakdownModal } from './nutrientBreakdownModal.ts';
import { CronometerNutrientSpreadsheetView } from './nutrientSpreadsheetView.ts';
import { CronometerPreferencesView } from './preferencesView.ts';
import { CronometerAutomator } from './shortcodeEngine.ts';
import { CronometerTrendsView } from './trendsView.ts';
import { CronometerWorkbenchShell } from './workbenchShell.ts';

declare global {
  interface Window {
    hasCronometerShortcodeCompanion?: boolean;
  }
}

if (!window.hasCronometerShortcodeCompanion) {
  window.hasCronometerShortcodeCompanion = true;

  const storage = new ChromeStorageRepository();
  const messageBus = new ChromeMessageBus();
  const folderStore = new IndexedDbFolderStore();
  const foodNutrientCache = new IndexedDbFoodNutrientCache();
  const dayEntriesCache = new IndexedDbDayEntriesCache();
  const iconCatalog = new IconCatalogService(storage, messageBus);
  const automator = new CronometerAutomator();
  const directClient = new CronometerDirectApiClient();
  const workbenchShell = new CronometerWorkbenchShell();
  const preferencesView = new CronometerPreferencesView(iconCatalog);
  const cloudFileModal = new CloudFileModal();
  const calendarPanel = new CronometerCalendarPanel();
  const dayView = new CronometerDayView();
  const dayAddFoodModal = new DayAddFoodModal();
  const dayEditFoodModal = new DayEditFoodModal();
  const dayExerciseModal = new DayExerciseModal();
  const dayBiometricModal = new DayBiometricModal();
  const dayNoteModal = new DayNoteModal();
  const dayDeleteConfirmModal = new DayDeleteConfirmModal();
  const dayTimestampModal = new DayTimestampModal();
  const dayTransferFoodModal = new DayTransferFoodModal();
  const dayFoodInspectorModal = new DayFoodInspectorModal();
  const nutrientBreakdownModal = new NutrientBreakdownModal();
  const nutrientSpreadsheetView = new CronometerNutrientSpreadsheetView();
  const trendsView = new CronometerTrendsView();
  const daySync = new CronometerDaySyncController();
  const syncQueue = new DaySyncQueue();
  const detailExporter = new CronometerDetailExporter(folderStore);

  const controller = new CronometerSidebarController({
    storage,
    messageBus,
    folderStore,
    foodNutrientCache,
    dayEntriesCache,
    iconCatalog,
    automator,
    directClient,
    workbenchShell,
    preferencesView,
    cloudFileModal,
    calendarPanel,
    dayView,
    dayAddFoodModal,
    dayEditFoodModal,
    dayExerciseModal,
    dayBiometricModal,
    dayNoteModal,
    dayDeleteConfirmModal,
    dayTimestampModal,
    dayTransferFoodModal,
    dayFoodInspectorModal,
    nutrientBreakdownModal,
    nutrientSpreadsheetView,
    trendsView,
    daySync,
    syncQueue,
    detailExporter,
  });

  const mount = (): void => {
    void controller.start().catch((err) => {
      console.error('[CronometerShortcodes] Failed to start sidebar controller:', err);
    });
  };

  const handlePageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    window.removeEventListener('pagehide', handlePageHide);
    disposePendingBlobDownloads();
    controller.dispose();
  };
  window.addEventListener('pagehide', handlePageHide);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
}
