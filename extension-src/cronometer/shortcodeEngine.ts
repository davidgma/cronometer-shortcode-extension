// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure shortcode command parser and OOP GWT DOM automation controller
 * for logging food items into Cronometer's web diary dialog.
 */

import { ParseCommandsResult, ShortcodeEntry, ShortcodesMap, ToastTone } from './types.ts';

/**
 * Parses space-separated shortcode commands such as "2e 1.5b pb" or "e2.5".
 * Pure function suitable for unit testing without DOM dependencies.
 */
export function parseShortcodeCommands(
  text: string,
  shortcodes: ShortcodesMap
): ParseCommandsResult {
  const tokens = String(text || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const commands: ParseCommandsResult['commands'] = [];
  const errors: string[] = [];

  for (const token of tokens) {
    // Allow either `<qty><code>` (e.g. "2e", "1.5b") or `<code><qty?>` (e.g. "pb", "e2.5")
    const splitMatch = token.match(/^(?:([0-9.]+)([a-z]+)|([a-z]+)([0-9.]+)?)$/i);
    if (!splitMatch) {
      errors.push(`Invalid command: '${token}'`);
      continue;
    }

    const code = (splitMatch[2] ?? splitMatch[3]).toLowerCase();
    const rawQty = splitMatch[1] ?? splitMatch[4] ?? '';

    const sc = shortcodes[code];
    if (!sc) {
      errors.push(`Shortcode '${code}' not found.`);
      continue;
    }

    let quantity: number;
    if (rawQty) {
      if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(rawQty)) {
        errors.push(`Invalid quantity '${rawQty}' in command '${token}'.`);
        continue;
      }
      const parsedQty = Number(rawQty);
      if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
        errors.push(`Quantity must be greater than zero in command '${token}'.`);
        continue;
      }
      quantity = parsedQty;
    } else {
      quantity = sc.defaultQuantity ?? sc.baseQuantity ?? 1;
    }

    commands.push({ code, quantity, data: sc });
  }

  return { commands, errors };
}

export interface AutomationCallbacks {
  onStep(text: string): void;
  onActiveChange(active: boolean): void;
  onNotify(message: string, tone: ToastTone): void;
  onCompleteFocus(): void;
}

/**
 * Automates Cronometer's GWT "Add Food" dialog using synthetic Mouse/Pointer/Keyboard
 * events to stay compliant with Chrome MV3 CSP rules.
 */
export class CronometerAutomator {
  private readonly pendingTimers = new Set<number>();
  private activeClickCleanup: (() => void) | null = null;
  private disposed = false;

  /**
   * Dispatches a synthetic MouseEvent click rather than invoking native `.click()`,
   * preventing Chrome CSP errors when GWT anchors use `javascript:` hrefs.
   */
  public safeClick(el: Element | null): void {
    if (!el) return;
    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      view: window,
      buttons: 1,
    });
    el.dispatchEvent(event);
  }

  public async logFoodItem(
    foodData: Pick<ShortcodeEntry, 'foodName' | 'unit'>,
    quantity: number,
    callbacks: AutomationCallbacks
  ): Promise<void> {
    if (this.disposed) return;

    const searchQuery = foodData.foodName;
    const selectUnit = foodData.unit;

    callbacks.onActiveChange(true);

    try {
      callbacks.onStep("Seeking 'Add Food' button...");
      const addFoodButton = this.findAddFoodButton();
      if (!addFoodButton) {
        throw new Error(
          "Could not find the 'Add Food' button on this page. Make sure you are logged in and in the Diary tab."
        );
      }

      this.safeClick(addFoodButton);
      await this.sleep(1500);

      callbacks.onStep('Seeking food search input...');
      const searchInput = this.findSearchInput();
      if (!searchInput) {
        throw new Error(
          'Food search input field not found. Please check that the dialog opened successfully.'
        );
      }

      callbacks.onStep(`Entering search query: '${searchQuery}'`);
      await this.typeIntoGwtSearch(searchInput, searchQuery);
      await this.sleep(2200);

      callbacks.onStep('Picking first search result...');
      const firstResult = this.findFirstSearchResult();
      if (firstResult) {
        this.activateResultRow(firstResult);
        await this.sleep(1500);
      } else {
        callbacks.onStep(
          'Suggest list missing. Click the desired search result manually to continue.'
        );
        callbacks.onNotify(
          'Auto-click result failed. Tap the correct result and let the extension fill quantity.',
          'warning'
        );
        await this.waitForUserOrTimeout(5000);
      }

      callbacks.onStep(`Filling unit (${selectUnit}) and quantity (${quantity})...`);
      await this.fillUnitAndQuantity(selectUnit, quantity);
      await this.sleep(650);

      callbacks.onStep('Clicking Add/Save...');
      const saveBtn = this.findSaveButton();
      if (saveBtn) {
        this.safeClick(saveBtn);
        callbacks.onStep('Food logged successfully.');
        callbacks.onNotify(`Logged: ${quantity}x ${searchQuery}`, 'success');
      } else {
        callbacks.onStep("Complete by clicking 'Add' manually.");
        callbacks.onNotify("Ready. Click Cronometer's green 'Add' button to finish.", 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[CronometerAutomator] Error:', err);
      callbacks.onStep(`Automation error: ${msg}`);

      try {
        await navigator.clipboard.writeText(searchQuery);
        callbacks.onNotify(
          `Copied '${searchQuery}' to clipboard. Paste and enter ${quantity} ${selectUnit}.`,
          'warning'
        );
      } catch {
        callbacks.onNotify(
          `Backup: enter ${quantity} x ${searchQuery} (${selectUnit}) in Cronometer.`,
          'warning'
        );
      }
    }

    await this.sleep(2500);
    if (!this.disposed) {
      callbacks.onActiveChange(false);
      callbacks.onCompleteFocus();
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const timerId of this.pendingTimers) {
      window.clearTimeout(timerId);
    }
    this.pendingTimers.clear();
    if (this.activeClickCleanup) {
      this.activeClickCleanup();
      this.activeClickCleanup = null;
    }
  }

  private findAddFoodButton(): Element | null {
    const selectors = [
      'button.gwt-Button.button-panel-btn',
      '.gwt-Button.button-panel-btn',
      'button.button-panel-btn',
      '.button-panel-btn',
      '.gwt-Button',
      '.add-food-btn',
      "button[title*='Add Food']",
      "div[role='button']",
    ];

    // Prefer an explicit "Add Food" button label when multiple GWT buttons exist
    const textButtons = Array.from(document.querySelectorAll('button, div, span, a'));
    const exactMatch = textButtons.find((el) => {
      const txt = (el.textContent || '').trim();
      return txt === 'Add Food';
    });
    if (exactMatch) return exactMatch;

    for (const selector of selectors) {
      const found = document.querySelector(selector);
      if (found) return found;
    }

    return (
      textButtons.find((el) => (el.textContent || '').trim().includes('Add Food')) ?? null
    );
  }

  private findSearchInput(): HTMLInputElement | null {
    const direct = document.querySelector<HTMLInputElement>(
      ".gwt-TextBox.search-field, input.gwt-TextBox.search-field, .search-field, input[placeholder*='Search'], input.gwt-TextBox, input.search-box"
    );
    if (direct) return direct;

    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
      return document.activeElement as HTMLInputElement;
    }
    return document.querySelector<HTMLInputElement>(
      ".gwt-DialogBox input[type='text'], input.gwt-SuggestBox"
    );
  }

  private async typeIntoGwtSearch(input: HTMLInputElement, query: string): Promise<void> {
    input.focus();
    input.value = '';
    for (let i = 0; i < query.length; i++) {
      if (this.disposed) return;
      const ch = query[i];
      input.value += ch;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keypress', { key: ch, bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
      await this.sleep(50);
    }

    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
  }

  private findFirstSearchResult(): HTMLElement | null {
    return (
      document.querySelector<HTMLElement>("table.crono-table.crono-table-hover tr[tabindex='0']") ||
      document.querySelector<HTMLElement>(".crono-table-hover tr[tabindex='0']") ||
      document.querySelector<HTMLElement>(".crono-table tr[tabindex='0']") ||
      document.querySelector<HTMLElement>(
        '.gwt-SuggestBoxPopup .item, .search-result-row, table.suggest-popup-table tr'
      ) ||
      document.querySelector<HTMLElement>(
        '.gwt-CellList div, .suggest-popup-item, .suggest-item'
      )
    );
  }

  private activateResultRow(row: HTMLElement): void {
    try {
      row.focus();
    } catch {
      // Non-focusable table rows are safe to ignore before synthetic click dispatch
    }

    const deepClick = (target: Element): void => {
      for (const type of ['pointerdown', 'pointerup'] as const) {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window,
            buttons: 1,
            pointerId: 1,
            isPrimary: true,
          })
        );
      }
      for (const type of ['mousedown', 'mouseup'] as const) {
        target.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window,
            buttons: 1,
          })
        );
      }
      this.safeClick(target);
    };

    deepClick(row);
    const firstTd = row.querySelector('td');
    if (firstTd) {
      deepClick(firstTd);
    }
  }

  private async fillUnitAndQuantity(selectUnit: string, quantity: number): Promise<void> {
    const amountDiv = document.querySelector('.amount') || document.querySelector('div.amount');
    if (!amountDiv) return;

    const qtyInput = amountDiv.querySelector<HTMLInputElement>('input');

    // Locate the unit dropdown container (first sibling div after `.amount`)
    let sibling: Element | null = amountDiv.nextElementSibling;
    while (sibling && sibling.tagName.toLowerCase() !== 'div') {
      sibling = sibling.nextElementSibling;
    }
    const unitBtn = sibling?.querySelector('button') ?? null;

    // Select the unit first so Cronometer does not overwrite the quantity input afterward
    if (unitBtn && selectUnit) {
      this.safeClick(unitBtn);
      await this.sleep(400);

      let menuSib: Element | null = unitBtn.nextElementSibling;
      while (menuSib && menuSib.tagName.toLowerCase() !== 'div') {
        menuSib = menuSib.nextElementSibling;
      }
      if (menuSib) {
        const anchors = Array.from(menuSib.querySelectorAll('a'));
        const wanted = selectUnit.toLowerCase();
        const match =
          anchors.find((a) => (a.textContent || '').trim().toLowerCase() === wanted) ??
          anchors.find((a) => (a.textContent || '').trim().toLowerCase().includes(wanted));
        if (match) {
          this.safeClick(match);
        }
      }
    }

    await this.sleep(500);

    if (qtyInput) {
      qtyInput.focus();
      qtyInput.value = String(quantity);
      qtyInput.dispatchEvent(new Event('input', { bubbles: true }));
      qtyInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  private findSaveButton(): Element | null {
    const direct =
      document.querySelector('.add-to-diary-btn-container button') ||
      document.querySelector('.add-to-diary-btn-container > button') ||
      document.querySelector('button.save-btn');
    if (direct) return direct;

    const buttons = Array.from(document.querySelectorAll('.gwt-DialogBox button, button'));
    return (
      buttons.find((btn) => {
        const txt = (btn.textContent || '').trim().toLowerCase();
        return txt === 'add' || txt === 'save' || txt.includes('add food');
      }) ?? null
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const id = window.setTimeout(() => {
        this.pendingTimers.delete(id);
        resolve();
      }, ms);
      this.pendingTimers.add(id);
    });
  }

  private waitForUserOrTimeout(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const cleanup = (): void => {
        window.clearTimeout(timerId);
        this.pendingTimers.delete(timerId);
        document.removeEventListener('click', onClick);
        this.activeClickCleanup = null;
      };
      const onClick = (): void => {
        cleanup();
        resolve();
      };
      const timerId = window.setTimeout(() => {
        cleanup();
        resolve();
      }, ms);
      this.pendingTimers.add(timerId);
      this.activeClickCleanup = cleanup;
      document.addEventListener('click', onClick);
    });
  }
}
