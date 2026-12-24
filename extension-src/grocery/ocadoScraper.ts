// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Ocado.com DOM order scraper extracting received receipt items,
 * pence-aware unit/total prices, product URLs, resolved delivery dates, and totals.
 */

import { isTermExcluded } from '../shared/exclusions.ts';
import { normalizeOriginUrl, sanitizeFileName } from '../shared/validation.ts';
import {
  DATE_DETECTOR_REGEX,
  extractDateStr,
  formatDateDisplay,
  formatDeliveryTitleWithYear,
  toProperCase,
} from './dateParser.ts';
import { parseRawPriceValue, recalculateTotalCost } from './priceParser.ts';
import { generateOcadoReceiptHtml } from './receiptHtml.ts';
import {
  ExcludedGroceryItem,
  GroceryItem,
  GroceryOrderData,
  GroceryScraperPort,
} from './types.ts';

const OCADO_ORIGIN = 'https://www.ocado.com';

export class OcadoOrderScraper implements GroceryScraperPort {
  private extractItemsFromPage(): GroceryItem[] {
    const items: GroceryItem[] = [];
    const receivedAccordion = document.querySelector(
      "div[data-test='received-items-accordion'], [data-test='received-items-accordion']"
    );
    const searchRoot: ParentNode = receivedAccordion || document;
    const nameEls = Array.from(
      searchRoot.querySelectorAll("[data-test='receipt-element-product-name']")
    );

    nameEls.forEach((nameEl, idx) => {
      const cardContainer =
        nameEl.closest("._box_scheu_1, .sc-xnlio4-2, [class*='receipt-element'], [class*='product']") ||
        nameEl.parentElement?.parentElement?.parentElement ||
        null;

      const rawNameText = nameEl.textContent?.trim() || '';
      if (!rawNameText) return;

      let quantityStr = '1';
      let name = rawNameText;
      const qtyMatch = rawNameText.match(/^(\d+)[хxX]\s*(.*)/i);
      if (qtyMatch) {
        quantityStr = qtyMatch[1];
        name = qtyMatch[2].trim();
      }
      const qtyNum = parseInt(quantityStr, 10) || 1;
      name = toProperCase(name);

      const size = toProperCase(
        cardContainer?.querySelector("[data-test='receipt-element-product-size-details']")?.textContent?.trim() || ''
      );

      let unitPriceText = toProperCase(
        cardContainer?.querySelector("[data-test='receipt-element-price-per-item-text']")?.textContent?.trim() || ''
      );
      let totalPriceText = toProperCase(
        cardContainer?.querySelector("[data-test='receipt-element-total-product-price']")?.textContent?.trim() || ''
      );

      let numericUnitPrice = parseRawPriceValue(unitPriceText);
      let numericTotalPrice = parseRawPriceValue(totalPriceText);

      if (numericUnitPrice === 0 && numericTotalPrice > 0) {
        numericUnitPrice = numericTotalPrice / qtyNum;
        unitPriceText = `£${numericUnitPrice.toFixed(2)} per item`;
      } else if (numericTotalPrice === 0 && numericUnitPrice > 0) {
        numericTotalPrice = numericUnitPrice * qtyNum;
        totalPriceText = `£${numericTotalPrice.toFixed(2)}`;
      }

      if (numericUnitPrice === 0 && numericTotalPrice === 0) return;

      if (!unitPriceText.toLowerCase().includes('per item') && numericUnitPrice > 0) {
        unitPriceText = `£${numericUnitPrice.toFixed(2)} per item`;
      }
      if (!/[£$€]/.test(totalPriceText) && !/\dp\b/i.test(totalPriceText) && numericTotalPrice > 0) {
        totalPriceText = `£${numericTotalPrice.toFixed(2)}`;
      }

      const linkEl = cardContainer?.querySelector(
        "a[data-test='receipt-element-product-link'], a[href*='/products/']"
      );
      const rawProductUrl =
        linkEl?.getAttribute('href') || nameEl.closest('a[href]')?.getAttribute('href') || '';
      const productUrl = normalizeOriginUrl(rawProductUrl, OCADO_ORIGIN);

      const imgEl = cardContainer?.querySelector<HTMLImageElement>(
        "img[data-test='receipt-element-product-image'], img"
      );
      const rawImgUrl = imgEl?.currentSrc || imgEl?.src || imgEl?.getAttribute('src') || '';
      const imageUrl = normalizeOriginUrl(rawImgUrl, OCADO_ORIGIN);

      let derivedName = '';
      if (imageUrl) {
        try {
          const urlParts = imageUrl.split('/').filter(Boolean);
          const lastPart = (urlParts[urlParts.length - 1] || '').split('?')[0];
          const prevPart = urlParts.length > 1 ? urlParts[urlParts.length - 2] : '';
          if (lastPart === '300x300.jpg' && prevPart) {
            derivedName = `${prevPart.split('-')[0] || prevPart}_300x300.jpg`;
          } else if (lastPart.includes('.')) {
            derivedName = lastPart;
          }
        } catch {
          derivedName = '';
        }
      }

      if (!derivedName || !derivedName.includes('.')) {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
        derivedName = `${slug || `ocado_item_${idx + 1}`}.jpg`;
      }

      items.push({
        name,
        size,
        quantity: String(qtyNum),
        unitPrice: unitPriceText,
        totalPrice: totalPriceText,
        price: totalPriceText,
        imageUrl,
        imageFileName: sanitizeFileName(derivedName, `ocado_item_${idx + 1}.jpg`),
        productUrl,
      });
    });

    return items;
  }

  public parseOrder(exclusions: readonly string[]): GroceryOrderData {
    const slotEl = document.querySelector("[data-test='order-delivery-slot-info']");
    let rawDateText = slotEl?.textContent?.trim() || '';

    const fallbackEl =
      document.querySelector("[data-test*='delivery-slot']") ||
      document.querySelector('main h1, h1') ||
      document.querySelector('main h2, h2');
    const fallbackText = fallbackEl?.textContent?.trim() || '';

    if (rawDateText && !DATE_DETECTOR_REGEX.test(rawDateText) && DATE_DETECTOR_REGEX.test(fallbackText)) {
      rawDateText = `${fallbackText} ${rawDateText}`.trim();
    } else if (!rawDateText) {
      rawDateText = fallbackText || formatDateDisplay(new Date());
    }

    const formattedDeliveryTitle = formatDeliveryTitleWithYear(rawDateText);
    const dateStr = extractDateStr(formattedDeliveryTitle);
    const htmlFileName = `${dateStr} groceries o.html`;

    const rawItems = this.extractItemsFromPage();
    let totalExcludedCount = 0;
    const excludedItems: ExcludedGroceryItem[] = [];
    const validItems: GroceryItem[] = [];

    for (const item of rawItems) {
      if (isTermExcluded(item.name, exclusions)) {
        totalExcludedCount++;
        excludedItems.push({ category: 'Ocado Groceries', ...item });
      } else {
        validItems.push(item);
      }
    }

    const totalCost = recalculateTotalCost(validItems);

    return {
      rawDateText: formattedDeliveryTitle,
      dateStr,
      htmlFileName,
      orderNumber: '',
      status: 'Delivered',
      deliveryDateTime: formattedDeliveryTitle,
      totalCost,
      totalOriginalCount: rawItems.length,
      totalExcludedCount,
      excludedItems,
      categoryGroups: [
        {
          categoryName: 'Ocado Groceries',
          items: validItems,
        },
      ],
    };
  }

  public generateReceiptHtml(order: GroceryOrderData): string {
    return generateOcadoReceiptHtml(order);
  }
}
