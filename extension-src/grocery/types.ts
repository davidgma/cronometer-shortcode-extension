// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Domain interfaces shared across Waitrose and Ocado order scrapers,
 * HTML receipt generators, .xlsx builders, and the reusable grocery sidebar.
 */

export interface GroceryItem {
  name: string;
  size: string;
  quantity: string;
  price: string;
  totalPrice?: string;
  unitPrice?: string;
  imageUrl: string;
  imageFileName: string;
  productUrl: string;
}

export interface ExcludedGroceryItem extends GroceryItem {
  category: string;
}

export interface GroceryCategoryGroup {
  categoryName: string;
  items: GroceryItem[];
}

export interface GroceryOrderData {
  rawDateText: string;
  dateStr: string;
  htmlFileName: string;
  orderNumber: string;
  status: string;
  deliveryDateTime: string;
  totalCost: string;
  totalOriginalCount: number;
  totalExcludedCount: number;
  categoryGroups: GroceryCategoryGroup[];
  excludedItems: ExcludedGroceryItem[];
}

export interface GroceryScraperPort {
  parseOrder(exclusions: readonly string[]): GroceryOrderData;
  generateReceiptHtml(order: GroceryOrderData): string;
}

export interface GrocerySiteTheme {
  accentHex: string;
  accentHoverHex: string;
  accentTextHex: string;
  accentForegroundHex?: string;
  toggleBgHex?: string;
  toggleHoverHex?: string;
  badgeBgRgba: string;
  badgeBorderRgba: string;
  badgeTextHex: string;
}

export interface GrocerySiteConfig {
  idPrefix: 'wtr' | 'ocd';
  siteName: 'Waitrose' | 'Ocado';
  origin: string;
  windowGuardKey: string;
  hostElementId: string;
  layoutStyleId: string;
  folderHandleKey: string;
  storagePrefix: 'wtr' | 'ocd';
  toggleAction: 'toggle_waitrose_panel' | 'toggle_ocado_panel';
  launcherIcon: string;
  panelTitle: string;
  orderDetectedHeading: string;
  dateFieldLabel: string;
  showCategoryCount: boolean;
  emptyOrderHint: string;
  xlsxSlug: 'waitrose' | 'ocado';
  theme: GrocerySiteTheme;
}
