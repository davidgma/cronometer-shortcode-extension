// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Composition root for the Waitrose content script (waitrose_content.js),
 * wiring WaitroseOrderScraper and infrastructure adapters into GrocerySidebarController.
 */

import { getChromeApi } from '../shared/chromeEnv.ts';
import { IndexedDbFolderStore } from '../infrastructure/folderHandleStore.ts';
import { ExtensionImageFetcher } from '../infrastructure/imageFetcher.ts';
import { ChromeMessageBus } from '../infrastructure/messageBus.ts';
import { ChromeStorageRepository } from '../infrastructure/storageRepository.ts';
import { GrocerySidebarController } from './grocerySidebar.ts';
import { GrocerySiteConfig } from './types.ts';
import { WaitroseOrderScraper } from './waitroseScraper.ts';

const WAITROSE_CONFIG: GrocerySiteConfig = {
  idPrefix: 'wtr',
  siteName: 'Waitrose',
  origin: 'https://www.waitrose.com',
  windowGuardKey: 'hasWaitroseOrderSaverInjected',
  hostElementId: 'wtr-order-saver-host',
  layoutStyleId: 'wtr-order-layout-style',
  folderHandleKey: 'waitrose_folder_handle',
  storagePrefix: 'wtr',
  toggleAction: 'toggle_waitrose_panel',
  launcherIcon: '🛒',
  panelTitle: 'Waitrose Order Writer',
  orderDetectedHeading: 'Current Order Detected',
  dateFieldLabel: 'Title',
  showCategoryCount: true,
  emptyOrderHint:
    'No Waitrose order items detected on this page yet. Open a Waitrose order details page and try again.',
  xlsxSlug: 'waitrose',
  theme: {
    toggleBgHex: '#5a802b',
    toggleHoverHex: '#4a6d21',
    accentHex: '#84cc16',
    accentHoverHex: '#65a30d',
    accentTextHex: '#84cc16',
    accentForegroundHex: '#0f172a',
    badgeBgRgba: 'rgba(22, 101, 52, 0.2)',
    badgeBorderRgba: 'rgba(34, 197, 94, 0.3)',
    badgeTextHex: '#4ade80',
  },
};

function createWaitroseSidebar(): GrocerySidebarController {
  const chromeApi = getChromeApi();
  const messageBus = new ChromeMessageBus(chromeApi);
  const storage = new ChromeStorageRepository(chromeApi);
  const folderStore = new IndexedDbFolderStore();
  const imageFetcher = new ExtensionImageFetcher(WAITROSE_CONFIG.origin, messageBus);
  const scraper = new WaitroseOrderScraper();
  return new GrocerySidebarController(
    WAITROSE_CONFIG,
    scraper,
    storage,
    folderStore,
    imageFetcher,
    messageBus
  );
}

const win = window as unknown as Record<string, unknown>;
if (!win[WAITROSE_CONFIG.windowGuardKey]) {
  win[WAITROSE_CONFIG.windowGuardKey] = true;
  createWaitroseSidebar().start();
}
