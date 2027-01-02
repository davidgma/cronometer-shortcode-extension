// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Composition root for the Ocado content script (ocado_content.js),
 * delegating service wiring, single-instance guard, and pagehide disposal to mountGrocerySidebar().
 * Docs:
 * - Chrome Content Scripts: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
 * - MDN pagehide Event: https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event
 */

import { mountGrocerySidebar } from './grocerySidebar.ts';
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

mountGrocerySidebar(OCADO_CONFIG, new OcadoOrderScraper());
