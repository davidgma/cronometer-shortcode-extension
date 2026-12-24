// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Browser popup OOP controller managing food shortcode CRUD via
 * ChromeStorageRepository and active-tab sidebar toggling via ChromeMessageBus.
 */

import { getChromeApi } from '../shared/chromeEnv.ts';
import { escapeHtml } from '../shared/validation.ts';
import { APP_VERSION } from '../shared/version.ts';
import { ChromeMessageBus, MessageBusPort } from '../infrastructure/messageBus.ts';
import {
  ChromeStorageRepository,
  StorageRepositoryPort,
} from '../infrastructure/storageRepository.ts';

interface ShortcodeEntry {
  foodName: string;
  defaultQuantity?: number;
  baseQuantity?: number;
  unit: string;
}

class PopupController {
  private readonly messageBus: MessageBusPort;
  private readonly storage: StorageRepositoryPort;
  private shortcodes: Record<string, ShortcodeEntry> = {};
  private editingKey: string | null = null;
  private pendingDeleteKey: string | null = null;
  private unsubscribeStorage: (() => void) | null = null;

  private codeListEl: HTMLElement | null = null;
  private saveBtn: HTMLButtonElement | null = null;
  private cancelEditBtn: HTMLButtonElement | null = null;
  private formHeaderEl: HTMLElement | null = null;
  private toggleTabSidebarBtn: HTMLButtonElement | null = null;
  private statusEl: HTMLElement | null = null;
  private versionEl: HTMLElement | null = null;
  private codeIn: HTMLInputElement | null = null;
  private foodNameIn: HTMLInputElement | null = null;
  private quantityIn: HTMLInputElement | null = null;
  private unitIn: HTMLInputElement | null = null;

  constructor(messageBus: MessageBusPort, storage: StorageRepositoryPort) {
    this.messageBus = messageBus;
    this.storage = storage;
  }

  public init(): void {
    this.codeListEl = document.getElementById('code-list');
    this.saveBtn = document.getElementById('save-sc-btn') as HTMLButtonElement | null;
    this.cancelEditBtn = document.getElementById('cancel-edit-btn') as HTMLButtonElement | null;
    this.formHeaderEl = document.getElementById('form-header');
    this.toggleTabSidebarBtn = document.getElementById('toggle-tab-sidebar-btn') as HTMLButtonElement | null;
    this.statusEl = document.getElementById('popup-status');
    this.versionEl = document.getElementById('popup-version');
    this.codeIn = document.getElementById('code') as HTMLInputElement | null;
    this.foodNameIn = document.getElementById('foodName') as HTMLInputElement | null;
    this.quantityIn = document.getElementById('quantity') as HTMLInputElement | null;
    this.unitIn = document.getElementById('unit') as HTMLInputElement | null;

    if (this.versionEl) {
      this.versionEl.textContent = `v${APP_VERSION}`;
    }

    this.toggleTabSidebarBtn?.addEventListener('click', () => {
      void this.toggleActiveTabSidebar();
    });

    this.cancelEditBtn?.addEventListener('click', () => this.resetForm());
    this.saveBtn?.addEventListener('click', () => {
      void this.handleSave();
    });

    this.unsubscribeStorage = this.storage.onChange((changes) => {
      if (changes.shortcodes?.newValue && typeof changes.shortcodes.newValue === 'object') {
        this.shortcodes = changes.shortcodes.newValue as Record<string, ShortcodeEntry>;
        this.renderList();
      }
    });

    window.addEventListener('unload', () => this.dispose(), { once: true });
    void this.loadAndRender();
  }

  private setStatus(message: string, isError = false): void {
    if (!this.statusEl) return;
    if (!message) {
      this.statusEl.className = 'status-banner';
      this.statusEl.textContent = '';
      return;
    }
    this.statusEl.className = `status-banner ${isError ? 'error' : 'info'}`;
    this.statusEl.textContent = message;
  }

  private async toggleActiveTabSidebar(): Promise<void> {
    try {
      const tab = await this.messageBus.queryActiveTab();
      const url = tab?.url ?? '';
      if (typeof tab?.id === 'number') {
        if (url.includes('cronometer.com')) {
          await this.messageBus.sendTabMessage(tab.id, { action: 'toggle_sidebar' });
          return;
        }
        if (url.includes('waitrose.com')) {
          await this.messageBus.sendTabMessage(tab.id, { action: 'toggle_waitrose_panel' });
          return;
        }
        if (url.includes('ocado.com')) {
          await this.messageBus.sendTabMessage(tab.id, { action: 'toggle_ocado_panel' });
          return;
        }
      }
      this.messageBus.openTab('https://cronometer.com');
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : 'Unable to toggle sidebar.', true);
    }
  }

  private async loadAndRender(): Promise<void> {
    try {
      const data = await this.storage.get<{ shortcodes?: Record<string, ShortcodeEntry> }>([
        'shortcodes',
      ]);
      this.shortcodes = data.shortcodes ?? {};
      this.renderList();
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : 'Failed to load shortcodes.', true);
    }
  }

  private renderList(): void {
    if (!this.codeListEl) return;
    Array.from(this.codeListEl.querySelectorAll('.shortcode-item')).forEach((el) => el.remove());

    const keys = Object.keys(this.shortcodes).sort();
    if (keys.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'shortcode-item';
      emptyEl.style.justifyContent = 'center';
      emptyEl.style.color = '#94a3b8';
      emptyEl.style.fontStyle = 'italic';
      emptyEl.textContent = 'No codes saved yet.';
      this.codeListEl.appendChild(emptyEl);
      return;
    }

    for (const key of keys) {
      const data = this.shortcodes[key];
      const qty = data.defaultQuantity ?? data.baseQuantity ?? 1;
      const isConfirming = this.pendingDeleteKey === key;

      const row = document.createElement('div');
      row.className = 'shortcode-item';
      row.innerHTML = `
        <div class="shortcode-info">
          <span class="shortcode-meta">${escapeHtml(key)}</span> &rarr;
          <span style="color:#ffffff; font-size:12px; font-weight:500;">${escapeHtml(qty)} ${escapeHtml(data.unit)}</span>
          <div class="shortcode-name">${escapeHtml(data.foodName)}</div>
        </div>
        <div style="display:flex; gap:4px; align-items:center;">
          <button type="button" class="edit-btn" title="Edit">✏️</button>
          <button type="button" class="delete-btn ${isConfirming ? 'confirming' : ''}" title="${isConfirming ? 'Click again to delete' : 'Delete'}">${isConfirming ? 'Del?' : '&times;'}</button>
        </div>
      `;

      row.querySelector('.edit-btn')?.addEventListener('click', () => {
        this.pendingDeleteKey = null;
        this.startEdit(key);
      });

      row.querySelector('.delete-btn')?.addEventListener('click', () => {
        void this.handleDeleteClick(key);
      });

      this.codeListEl.appendChild(row);
    }
  }

  private async handleDeleteClick(key: string): Promise<void> {
    // Two-click inline confirmation avoids blocking window.confirm() dialogs
    if (this.pendingDeleteKey !== key) {
      this.pendingDeleteKey = key;
      this.renderList();
      return;
    }

    this.pendingDeleteKey = null;
    const updated = { ...this.shortcodes };
    delete updated[key];
    try {
      await this.storage.set({ shortcodes: updated });
      this.shortcodes = updated;
      if (this.editingKey === key) this.resetForm();
      this.renderList();
      this.setStatus(`Deleted shortcode "${key}".`);
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : 'Failed to delete shortcode.', true);
    }
  }

  private startEdit(key: string): void {
    const data = this.shortcodes[key];
    if (!data) return;
    this.editingKey = key;

    if (this.codeIn) this.codeIn.value = key;
    if (this.foodNameIn) this.foodNameIn.value = data.foodName;
    if (this.quantityIn) this.quantityIn.value = String(data.defaultQuantity ?? data.baseQuantity ?? 1);
    if (this.unitIn) this.unitIn.value = data.unit;
    if (this.formHeaderEl) this.formHeaderEl.textContent = 'Edit Shortcode';
    if (this.saveBtn) this.saveBtn.textContent = 'Save Changes';
    if (this.cancelEditBtn) this.cancelEditBtn.style.display = 'block';
    this.codeIn?.focus();
  }

  private resetForm(): void {
    this.editingKey = null;
    if (this.codeIn) this.codeIn.value = '';
    if (this.foodNameIn) this.foodNameIn.value = '';
    if (this.quantityIn) this.quantityIn.value = '1';
    if (this.unitIn) this.unitIn.value = 'g';
    if (this.formHeaderEl) this.formHeaderEl.textContent = 'Register New Shortcode';
    if (this.saveBtn) this.saveBtn.textContent = 'Save Shortcode';
    if (this.cancelEditBtn) this.cancelEditBtn.style.display = 'none';
  }

  private async handleSave(): Promise<void> {
    const rawKey = (this.codeIn?.value ?? '').trim().toLowerCase();
    const foodName = (this.foodNameIn?.value ?? '').trim();
    const qty = parseFloat(this.quantityIn?.value ?? '1') || 1;
    const unit = (this.unitIn?.value ?? '').trim() || 'g';

    if (!rawKey || !foodName) {
      this.setStatus('Please provide both a shortcode and a Cronometer food search name.', true);
      return;
    }

    const updated = { ...this.shortcodes };
    if (this.editingKey && this.editingKey !== rawKey) {
      delete updated[this.editingKey];
    }
    updated[rawKey] = { foodName, defaultQuantity: qty, unit };

    try {
      await this.storage.set({ shortcodes: updated });
      this.shortcodes = updated;
      this.resetForm();
      this.renderList();
      this.setStatus(`Saved shortcode "${rawKey}".`);
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : 'Failed to save shortcode.', true);
    }
  }

  public dispose(): void {
    this.unsubscribeStorage?.();
    this.unsubscribeStorage = null;
    this.messageBus.dispose();
    this.storage.dispose();
  }
}

function createPopupController(): PopupController {
  const chromeApi = getChromeApi();
  return new PopupController(
    new ChromeMessageBus(chromeApi),
    new ChromeStorageRepository(chromeApi)
  );
}

document.addEventListener('DOMContentLoaded', () => {
  createPopupController().init();
});
