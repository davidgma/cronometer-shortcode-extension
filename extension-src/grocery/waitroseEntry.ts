// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Composition root for the Waitrose content script (waitrose_content.js),
 * delegating service wiring, single-instance guard, and pagehide disposal to mountGrocerySidebar().
 * Docs:
 * - Chrome Content Scripts: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
 * - MDN pagehide Event: https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event
 */

import { mountGrocerySidebar } from './grocerySidebar.ts';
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

mountGrocerySidebar(WAITROSE_CONFIG, new WaitroseOrderScraper());
