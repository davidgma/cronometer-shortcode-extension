// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Waitrose.com DOM order scraper extracting grouped product pods,
 * product detail page URLs, resolved delivery dates, and recalculated totals.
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
import { recalculateTotalCost } from './priceParser.ts';
import { generateWaitroseReceiptHtml } from './receiptHtml.ts';
import {
  ExcludedGroceryItem,
  GroceryCategoryGroup,
  GroceryItem,
  GroceryOrderData,
  GroceryScraperPort,
} from './types.ts';

const WAITROSE_ORIGIN = 'https://www.waitrose.com';

export class WaitroseOrderScraper implements GroceryScraperPort {
  private extractItemsFromPods(pods: Element[]): GroceryItem[] {
    const items: GroceryItem[] = [];

    pods.forEach((pod, idx) => {
      const nameEl = pod.querySelector(
        "[data-testid='description'], a[data-testid='link-pdp'], [data-testid='link-pdp'], .productNameAndSize___sMlZP dd a, [data-testid*='name'], h3, h4"
      );
      const sizeEl = pod.querySelector(
        "[data-testid='product-size'], .sizeMessage___iVxLN, [data-testid*='size']"
      );
      const qtyEl = pod.querySelector(
        "[data-testid='qty'], .quantityValue___wBm_u, [data-testid*='quantity']"
      );
      const costEl = pod.querySelector(
        "[data-testid='cost'], .cost___jTTue dd, [data-testid*='price'], [data-testid*='total']"
      );
      const imgEl = pod.querySelector<HTMLImageElement>(
        "a[data-testid='link-pdp'] img, [data-testid='link-pdp'] img, .productImage___Q67Hy img, [data-testid*='image'] img, picture img, img"
      );

      const pdpAnchor = pod.querySelector(
        "a[data-testid='link-pdp'], [data-testid='link-pdp'], a[href*='/ecom/products/'], a[href*='/products/']"
      );
      let rawProductUrl = pdpAnchor?.getAttribute('href') || '';
      if (!rawProductUrl && nameEl && nameEl.tagName === 'A') {
        rawProductUrl = nameEl.getAttribute('href') || '';
      }
      if (!rawProductUrl) {
        rawProductUrl = pod.querySelector('a[href]')?.getAttribute('href') || '';
      }
      const productUrl = normalizeOriginUrl(rawProductUrl, WAITROSE_ORIGIN);

      let name = nameEl?.textContent?.trim() || '';
      if (!name && imgEl?.alt) name = imgEl.alt.trim();
      if (!name) name = `Product ${idx + 1}`;

      const size = sizeEl?.textContent?.trim() || '';
      const quantity = qtyEl?.textContent?.trim().replace(/^Qty:\s*/i, '') || '1';
      const price = costEl?.textContent?.trim() || '£0.00';

      let rawImgUrl =
        imgEl?.currentSrc ||
        imgEl?.src ||
        imgEl?.getAttribute('src') ||
        imgEl?.getAttribute('data-src') ||
        '';
      if (!rawImgUrl && imgEl?.srcset) {
        rawImgUrl = imgEl.srcset.split(',')[0].trim().split(' ')[0];
      }
      const imageUrl = normalizeOriginUrl(rawImgUrl, WAITROSE_ORIGIN);

      let derivedName = '';
      if (imageUrl) {
        try {
          const parts = new URL(imageUrl).pathname.split('/').filter(Boolean);
          derivedName = parts.length > 0 ? parts[parts.length - 1].split('?')[0] : '';
        } catch {
          const parts = imageUrl.split('/');
          derivedName = (parts[parts.length - 1] || '').split('?')[0];
        }
      }

      if (!derivedName || !derivedName.includes('.')) {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
        derivedName = `${slug || `food_item_${idx + 1}`}.jpg`;
      }

      items.push({
        name,
        size,
        quantity,
        price,
        imageUrl,
        imageFileName: sanitizeFileName(derivedName, `food_item_${idx + 1}.jpg`),
        productUrl,
      });
    });

    return items;
  }

  public parseOrder(exclusions: readonly string[]): GroceryOrderData {
    // Check order-specific heading selectors first so site nav headings never shadow it
    const headingEl =
      document.querySelector('.title___m0p9r h1') ||
      document.querySelector('h1.screenHeading___ZrRxs') ||
      document.querySelector('main h1, h1');
    const rawHeadingText = headingEl?.textContent?.trim() || '';

    const delTimeEl =
      document.querySelector("[data-testid='order-details-date-time']") ||
      document.querySelector("[data-testid='slot-date-and-time']") ||
      document.querySelector("[data-testid*='date-time']") ||
      document.querySelector("[data-testid*='slot']");
    let deliveryDateTimeRaw = delTimeEl?.textContent?.trim() || '';

    if (!DATE_DETECTOR_REGEX.test(deliveryDateTimeRaw) && !DATE_DETECTOR_REGEX.test(rawHeadingText)) {
      const candidates = document.querySelectorAll(
        "[data-testid*='delivery'], [data-testid*='date'], time, main h2, main p, dl dd"
      );
      for (const el of Array.from(candidates)) {
        const txt = el.textContent?.trim() || '';
        if (txt && txt.length < 120 && DATE_DETECTOR_REGEX.test(txt)) {
          deliveryDateTimeRaw = txt;
          break;
        }
      }
    }

    const hasDateInSlot = DATE_DETECTOR_REGEX.test(deliveryDateTimeRaw);
    const hasDateInHeading = DATE_DETECTOR_REGEX.test(rawHeadingText);
    if (deliveryDateTimeRaw && !hasDateInSlot && hasDateInHeading) {
      const cleanHeadingDate = rawHeadingText
        .replace(/^order reserved for/i, '')
        .replace(/^delivery reserved for/i, '')
        .replace(/^order for/i, '')
        .replace(/^delivery for/i, '')
        .trim();
      deliveryDateTimeRaw = `${cleanHeadingDate} ${deliveryDateTimeRaw}`.trim();
    }

    const sourceDate = deliveryDateTimeRaw || rawHeadingText || formatDateDisplay(new Date());
    const formattedDeliveryTitle = formatDeliveryTitleWithYear(sourceDate);
    const dateStr = extractDateStr(formattedDeliveryTitle);
    const htmlFileName = `${dateStr} groceries w.html`;

    const orderNumEl = document.querySelector(
      "[data-testid*='order-card-id'], dl div dd, .orderDetails___lZoCx dd"
    );
    const orderNumber = orderNumEl?.textContent?.match(/\d{8,12}/)?.[0] || '';

    const statusEl = document.querySelector(
      ".orderStatusLabel___MigM2, [data-testid='pending-order-status']"
    );
    const status = toProperCase(statusEl?.textContent?.trim() || 'Completed');

    const groupedSections = Array.from(
      document.querySelectorAll(
        "[data-test='grouped-section'], section[data-testid*='group'], .groupedSection___2Z4mQ"
      )
    );
    const rawCategoryGroups: GroceryCategoryGroup[] = [];

    if (groupedSections.length > 0) {
      for (const sec of groupedSections) {
        const titleEl = sec.querySelector("[data-testid='product-group-title'], h2, h3");
        const categoryName = titleEl?.textContent?.trim() || 'Groceries';
        const pods = Array.from(
          sec.querySelectorAll(
            "[data-testid='ordered-product-pod'], .orderedProductPod___oTrRh, [data-testid*='product-pod']"
          )
        );
        const items = this.extractItemsFromPods(pods);
        if (items.length > 0) {
          rawCategoryGroups.push({ categoryName, items });
        }
      }
    }

    if (rawCategoryGroups.length === 0) {
      let directPods = Array.from(
        document.querySelectorAll(
          "[data-testid='ordered-product-pod'], .orderedProductPod___oTrRh, [data-testid*='product-pod']"
        )
      );
      if (directPods.length === 0) {
        const pdpLinks = Array.from(document.querySelectorAll("a[data-testid='link-pdp']"));
        directPods = pdpLinks
          .map((link) => link.closest("li, div[class*='pod'], div[class*='item'], div[class*='row']") || link.parentElement)
          .filter((el): el is Element => Boolean(el));
      }
      if (directPods.length > 0) {
        const items = this.extractItemsFromPods(directPods);
        if (items.length > 0) {
          rawCategoryGroups.push({ categoryName: 'Ordered Groceries', items });
        }
      }
    }

    let totalOriginalCount = 0;
    let totalExcludedCount = 0;
    const categoryGroups: GroceryCategoryGroup[] = [];
    const excludedItems: ExcludedGroceryItem[] = [];

    for (const group of rawCategoryGroups) {
      totalOriginalCount += group.items.length;
      const validItems: GroceryItem[] = [];
      for (const item of group.items) {
        if (isTermExcluded(item.name, exclusions)) {
          totalExcludedCount++;
          excludedItems.push({ category: group.categoryName, ...item });
        } else {
          validItems.push(item);
        }
      }
      if (validItems.length > 0) {
        categoryGroups.push({ categoryName: group.categoryName, items: validItems });
      }
    }

    const allRemainingItems = categoryGroups.flatMap((g) => g.items);
    const totalCost = recalculateTotalCost(allRemainingItems);

    return {
      rawDateText: formattedDeliveryTitle,
      dateStr,
      htmlFileName,
      orderNumber,
      status,
      deliveryDateTime: formattedDeliveryTitle,
      totalCost,
      totalOriginalCount,
      totalExcludedCount,
      categoryGroups,
      excludedItems,
    };
  }

  public generateReceiptHtml(order: GroceryOrderData): string {
    return generateWaitroseReceiptHtml(order);
  }
}
