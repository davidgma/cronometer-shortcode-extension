// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Composition root for the Ocado content script (ocado_content.js),
 * wiring OcadoOrderScraper and infrastructure adapters into GrocerySidebarController
 * using a blue/green/red palette.
 */

import { getChromeApi } from '../shared/chromeEnv.ts';
import { IndexedDbFolderStore } from '../infrastructure/folderHandleStore.ts';
import { ExtensionImageFetcher } from '../infrastructure/imageFetcher.ts';
import { ChromeMessageBus } from '../infrastructure/messageBus.ts';
import { ChromeStorageRepository } from '../infrastructure/storageRepository.ts';
import { GrocerySidebarController } from './grocerySidebar.ts';
import { OcadoOrderScraper } from './ocadoScraper.ts';
import { GrocerySiteConfig } from './types.ts';

const OCADO_CONFIG: GrocerySiteConfig = {
  idPrefix: 'ocd',
  siteName: 'Ocado',
  origin: 'https://www.ocado.com',
  windowGuardKey: 'hasOcadoOrderSaverInjected',
  hostElementId: 'ocd-order-saver-host',
  layoutStyleId: 'ocd-order-layout-style',
  folderHandleKey: 'ocado_folder_handle',
  storagePrefix: 'ocd',
  toggleAction: 'toggle_ocado_panel',
  launcherIcon: '📦',
  panelTitle: 'Ocado Order Writer',
  orderDetectedHeading: 'Ocado Order Detected',
  dateFieldLabel: 'Date',
  showCategoryCount: false,
  emptyOrderHint:
    'No Ocado order items detected on this page yet. Open an Ocado order receipt page and try again.',
  xlsxSlug: 'ocado',
  theme: {
    accentHex: '#2563eb',
    accentHoverHex: '#1d4ed8',
    accentTextHex: '#60a5fa',
    badgeBgRgba: 'rgba(37, 99, 235, 0.2)',
    badgeBorderRgba: 'rgba(96, 165, 250, 0.35)',
    badgeTextHex: '#bfdbfe',
  },
};

function createOcadoSidebar(): GrocerySidebarController {
  const chromeApi = getChromeApi();
  const messageBus = new ChromeMessageBus(chromeApi);
  const storage = new ChromeStorageRepository(chromeApi);
  const folderStore = new IndexedDbFolderStore();
  const imageFetcher = new ExtensionImageFetcher(OCADO_CONFIG.origin, messageBus);
  const scraper = new OcadoOrderScraper();
  return new GrocerySidebarController(
    OCADO_CONFIG,
    scraper,
    storage,
    folderStore,
    imageFetcher,
    messageBus
  );
}

const win = window as unknown as Record<string, unknown>;
if (!win[OCADO_CONFIG.windowGuardKey]) {
  win[OCADO_CONFIG.windowGuardKey] = true;
  createOcadoSidebar().start();
}
