// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure HTML generators producing standalone, offline-viewable grocery
 * order receipt pages for Waitrose and Ocado with linked product cards.
 */

import { escapeHtml } from '../shared/validation.ts';
import { toProperCase } from './dateParser.ts';
import { GroceryOrderData } from './types.ts';

/** Generates the clean standalone HTML receipt page for a Waitrose order. */
export function generateWaitroseReceiptHtml(order: GroceryOrderData): string {
  const categoriesHtml = order.categoryGroups
    .map((group) => {
      const itemsHtml = group.items
        .map((item) => {
          const itemHref = item.productUrl ? escapeHtml(item.productUrl) : '#';
          const targetAttr = item.productUrl ? 'target="_blank" rel="noopener noreferrer"' : '';
          return `
        <a href="${itemHref}" ${targetAttr} class="product-item">
          <div class="product-img-box">
            <img src="${escapeHtml(item.imageFileName)}" alt="${escapeHtml(item.name)}" loading="lazy" />
          </div>
          <div class="product-details">
            <div class="product-title">${escapeHtml(item.name)}</div>
            <div class="product-size">${escapeHtml(item.size)}</div>
          </div>
          <div class="product-qty">Qty: ${escapeHtml(item.quantity)}</div>
          <div class="product-price">${escapeHtml(item.price)}</div>
        </a>`;
        })
        .join('\n');

      return `
        <section class="category-section">
          <h2 class="category-header">${escapeHtml(group.categoryName)}</h2>
          <div class="product-list">
            ${itemsHtml}
          </div>
        </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(order.rawDateText)} | Waitrose &amp; Partners</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: "Gill Sans", "Gill Sans MT", Arial, sans-serif; background: #ffffff; color: #333333; line-height: 1.5; padding: 40px 20px; }
    .container { max-width: 800px; margin: 0 auto; background: #ffffff; }
    header.order-header { text-align: center; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 1px solid #e0e0e0; }
    .order-title { font-size: 22px; font-weight: 500; color: #111111; margin-bottom: 8px; }
    .status-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; color: #168a43; }
    .category-section { margin-bottom: 35px; }
    .category-header { font-size: 18px; font-weight: 400; color: #111111; padding-bottom: 10px; margin-bottom: 15px; border-bottom: 2px solid #5a802b; }
    .product-list { display: flex; flex-direction: column; gap: 12px; }
    .product-item { display: flex; align-items: center; padding: 12px 16px; border: 1px solid #eeeeee; border-radius: 6px; background: #ffffff; gap: 16px; text-decoration: none; color: inherit; transition: border-color 0.2s, box-shadow 0.2s; }
    .product-item:hover { border-color: #5a802b; box-shadow: 0 2px 8px rgba(90, 128, 43, 0.15); }
    .product-img-box { width: 75px; height: 75px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: #fafafa; border-radius: 4px; overflow: hidden; }
    .product-img-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
    .product-details { flex: 1; min-width: 0; }
    .product-title { font-size: 14px; font-weight: 500; color: #111111; margin-bottom: 4px; }
    .product-size { font-size: 12px; color: #666666; }
    .product-qty { font-size: 13px; font-weight: 600; color: #444444; min-width: 60px; text-align: center; }
    .product-price { font-size: 15px; font-weight: 600; color: #111111; min-width: 70px; text-align: right; }
    .cost-totals { margin-top: 30px; padding-top: 20px; border-top: 2px solid #111111; display: flex; justify-content: flex-end; }
    .totals-table { width: 260px; font-size: 14px; }
    .totals-row.grand-total { font-size: 18px; font-weight: 700; border-top: 1px solid #dddddd; margin-top: 6px; padding-top: 10px; color: #111111; display: flex; justify-content: space-between; }
    footer { margin-top: 50px; text-align: center; font-size: 11px; color: #888888; border-top: 1px solid #eeeeee; padding-top: 20px; }
  </style>
</head>
<body>
  <div class="container">
    <header class="order-header">
      <h1 class="order-title">${escapeHtml(order.rawDateText)}</h1>
      <div class="status-badge"><span>✓ ${escapeHtml(order.status)}</span></div>
    </header>
    ${categoriesHtml}
    <div class="cost-totals">
      <div class="totals-table">
        <div class="totals-row grand-total">
          <span>Total:</span>
          <span>${escapeHtml(order.totalCost)}</span>
        </div>
      </div>
    </div>
    <footer>
      <p>Copyright &copy; 2026 Waitrose &amp; Partners. Saved via Cronometer Shortcode Extension.</p>
    </footer>
  </div>
</body>
</html>`;
}

/** Generates the standalone HTML receipt page for an Ocado order. */
export function generateOcadoReceiptHtml(order: GroceryOrderData): string {
  const logoUrl = 'https://filedn.com/l8l3tmJlFBQbibudQ3R2XYu/icons/ocado.png';

  const categoriesHtml = order.categoryGroups
    .map((group) => {
      const itemsHtml = group.items
        .map((item) => {
          const itemHref = item.productUrl ? escapeHtml(item.productUrl) : '#';
          const targetAttr = item.productUrl ? 'target="_blank" rel="noopener noreferrer"' : '';
          const displayName = toProperCase(item.name);
          const displaySize = toProperCase(item.size);
          const unitPrice = item.unitPrice || `${item.price} per item`;
          return `
        <a href="${itemHref}" ${targetAttr} class="product-item">
          <div class="product-img-box">
            <img src="${escapeHtml(item.imageFileName)}" alt="${escapeHtml(displayName)}" loading="lazy" />
          </div>
          <div class="product-details">
            <div class="product-title">${escapeHtml(displayName)}</div>
            <div class="product-size">${escapeHtml(displaySize)}</div>
            <div class="product-unit-price">${escapeHtml(unitPrice)}</div>
          </div>
          <div class="product-qty">Qty: ${escapeHtml(item.quantity)}</div>
          <div class="product-price">${escapeHtml(item.totalPrice || item.price)}</div>
        </a>`;
        })
        .join('\n');

      return `
        <section class="category-section">
          <h2 class="category-header">${escapeHtml(toProperCase(group.categoryName))}</h2>
          <div class="product-list">
            ${itemsHtml}
          </div>
        </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(order.rawDateText)} | Ocado Orders</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: "Helvetica Neue", Arial, sans-serif; background: #ffffff; color: #333333; line-height: 1.5; padding: 40px 20px; }
    .container { max-width: 800px; margin: 0 auto; background: #ffffff; }
    header.order-header { text-align: center; margin-bottom: 30px; padding-bottom: 10px; }
    .logo-container { display: flex; justify-content: center; margin-bottom: 15px; }
    .logo-container img { max-height: 48px; max-width: 200px; height: auto; width: auto; display: block; }
    .order-title { font-size: 22px; font-weight: 500; color: #0f172a; margin-bottom: 8px; }
    .status-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #00875a; }
    .category-section { margin-bottom: 35px; }
    .category-header { font-size: 18px; font-weight: 600; color: #0f172a; padding-bottom: 10px; margin-bottom: 15px; border-bottom: 2px solid #2563eb; }
    .product-list { display: flex; flex-direction: column; gap: 12px; }
    .product-item { display: flex; align-items: center; padding: 12px 16px; border: 1px solid #dbeafe; border-radius: 8px; background: #ffffff; gap: 16px; text-decoration: none; color: inherit; transition: border-color 0.2s, box-shadow 0.2s; }
    .product-item:hover { border-color: #2563eb; box-shadow: 0 2px 8px rgba(37, 99, 235, 0.15); }
    .product-img-box { width: 75px; height: 75px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: #fafafa; border-radius: 6px; overflow: hidden; }
    .product-img-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
    .product-details { flex: 1; min-width: 0; }
    .product-title { font-size: 14px; font-weight: 600; color: #0f172a; margin-bottom: 2px; }
    .product-size { font-size: 12px; color: #666666; margin-bottom: 2px; }
    .product-unit-price { font-size: 11px; color: #1d4ed8; font-weight: 600; }
    .product-qty { font-size: 13px; font-weight: 600; color: #444444; min-width: 60px; text-align: center; }
    .product-price { font-size: 15px; font-weight: 700; color: #0f172a; min-width: 70px; text-align: right; }
    .cost-totals { margin-top: 30px; padding-top: 20px; border-top: 2px solid #0f172a; display: flex; justify-content: flex-end; }
    .totals-table { width: 260px; font-size: 14px; }
    .totals-row.grand-total { font-size: 18px; font-weight: 700; border-top: 1px solid #dddddd; margin-top: 6px; padding-top: 10px; color: #0f172a; display: flex; justify-content: space-between; }
    footer { margin-top: 50px; text-align: center; font-size: 11px; color: #888888; border-top: 1px solid #eeeeee; padding-top: 20px; }
  </style>
</head>
<body>
  <div class="container">
    <header class="order-header">
      <div class="logo-container"><img src="${logoUrl}" alt="Ocado Logo" /></div>
      <h1 class="order-title">${escapeHtml(order.rawDateText)}</h1>
      <div class="status-badge"><span>✓ ${escapeHtml(toProperCase(order.status))}</span></div>
    </header>
    ${categoriesHtml}
    <div class="cost-totals">
      <div class="totals-table">
        <div class="totals-row grand-total">
          <span>Total:</span>
          <span>${escapeHtml(order.totalCost)}</span>
        </div>
      </div>
    </div>
    <footer>
      <p>Copyright &copy; 2026 Ocado Retail Ltd. Saved via Cronometer Shortcode Extension.</p>
    </footer>
  </div>
</body>
</html>`;
}
