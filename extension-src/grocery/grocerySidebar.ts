// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Reusable Shadow DOM OOP sidebar controller powering both Waitrose
 * and Ocado order writers with bounded-concurrency image downloads, shared
 * exclusions CRUD + JSON import/export, .xlsx export, and explicit dispose().
 */

import { DirectoryHandleLike, getChromeApi } from '../shared/chromeEnv.ts';
import { runWithConcurrency } from '../shared/concurrency.ts';
import { DEFAULT_EXCLUSIONS, mergeUniqueExclusions } from '../shared/exclusions.ts';
import { escapeHtml, validateStringArray } from '../shared/validation.ts';
import { FolderHandleStorePort, IndexedDbFolderStore } from '../infrastructure/folderHandleStore.ts';
import { ExtensionImageFetcher, ImageFetcherPort } from '../infrastructure/imageFetcher.ts';
import { ChromeMessageBus, MessageBusPort } from '../infrastructure/messageBus.ts';
import { ChromeStorageRepository, StorageRepositoryPort } from '../infrastructure/storageRepository.ts';
import { GroceryItem, GroceryScraperPort, GrocerySiteConfig } from './types.ts';
import { buildOrderCalculationXlsx } from './xlsxBuilder.ts';

const IMAGE_DOWNLOAD_CONCURRENCY = 5;

export class GrocerySidebarController {
  private readonly config: GrocerySiteConfig;
  private readonly scraper: GroceryScraperPort;
  private readonly storage: StorageRepositoryPort;
  private readonly folderStore: FolderHandleStorePort;
  private readonly imageFetcher: ImageFetcherPort;
  private readonly messageBus: MessageBusPort;

  private shadowHost: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private sidebarEl: HTMLDivElement | null = null;
  private directoryHandle: DirectoryHandleLike | null = null;

  private isOpen = false;
  private currentTab: 'write' | 'exclusions' = 'write';
  private isWritingFiles = false;
  private isPinned = false;
  private position: 'left' | 'right' = 'right';
  private width = 380;
  private sharedExclusions: string[] = [...DEFAULT_EXCLUSIONS];
  private editingExclusionIndex: number | null = null;
  private pendingDeleteExclusionIndex: number | null = null;

  private isResizing = false;
  private resizeStartX = 0;
  private resizeStartWidth = 380;

  private pollTimerId: number | null = null;
  private domObserver: MutationObserver | null = null;
  private unsubscribeStorage: (() => void) | null = null;
  private unsubscribeMessages: (() => void) | null = null;

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.isResizing || !this.sidebarEl) return;
    const delta =
      this.position === 'left'
        ? event.clientX - this.resizeStartX
        : this.resizeStartX - event.clientX;
    const nextWidth = Math.max(280, Math.min(800, this.resizeStartWidth + delta));
    this.sidebarEl.style.width = `${nextWidth}px`;

    if (this.isPinned) {
      document.body.style.marginLeft = this.position === 'left' ? `${nextWidth}px` : '0px';
      document.body.style.marginRight = this.position === 'right' ? `${nextWidth}px` : '0px';
    }
  };

  private readonly handleMouseUp = (): void => {
    if (!this.isResizing || !this.sidebarEl) return;
    this.isResizing = false;
    document.body.style.cursor = '';
    const finalWidth = parseInt(getComputedStyle(this.sidebarEl).width, 10) || 380;
    this.width = finalWidth;
    void this.storage
      .set({ [`${this.config.storagePrefix}_width`]: finalWidth })
      .finally(() => this.updatePinnedUI());
  };

  constructor(
    config: GrocerySiteConfig,
    scraper: GroceryScraperPort,
    storage: StorageRepositoryPort,
    folderStore: FolderHandleStorePort,
    imageFetcher: ImageFetcherPort,
    messageBus: MessageBusPort
  ) {
    this.config = config;
    this.scraper = scraper;
    this.storage = storage;
    this.folderStore = folderStore;
    this.imageFetcher = imageFetcher;
    this.messageBus = messageBus;
  }

  public start(): void {
    this.unsubscribeMessages = this.messageBus.onMessage((msg) => {
      if (msg.action === this.config.toggleAction) {
        this.ensureShadowHost();
        this.togglePanel();
        return { status: 'toggled' };
      }
      return undefined;
    });

    const p = this.config.storagePrefix;
    this.unsubscribeStorage = this.storage.onChange((changes) => {
      if (changes[`${p}_pinned`] !== undefined) {
        this.isPinned = Boolean(changes[`${p}_pinned`].newValue);
        this.updatePinnedUI();
      }
      if (changes[`${p}_position`] !== undefined) {
        this.position = changes[`${p}_position`].newValue === 'left' ? 'left' : 'right';
        this.updatePinnedUI();
      }
      if (changes[`${p}_width`] !== undefined) {
        this.width = Number(changes[`${p}_width`].newValue) || 380;
        this.updatePinnedUI();
      }
      if (changes.exclusions !== undefined) {
        this.sharedExclusions = Array.isArray(changes.exclusions.newValue)
          ? mergeUniqueExclusions(changes.exclusions.newValue)
          : [];
        this.editingExclusionIndex = null;
        this.pendingDeleteExclusionIndex = null;
        this.renderExclusionsList();
        if (this.isOpen) this.updateOrderDetails();
      }
    });

    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('mouseup', this.handleMouseUp);

    void this.hydrateSettings();

    this.pollTimerId = window.setInterval(() => {
      this.ensureShadowHost();
      if (this.isOpen) this.updateOrderDetails();
    }, 500);

    this.domObserver = new MutationObserver(() => this.ensureShadowHost());
    this.waitForBodyAndObserve();
  }

  private waitForBodyAndObserve(): void {
    if (document.body) {
      this.ensureShadowHost();
      this.domObserver?.observe(document.body, { childList: true, subtree: false });
    } else {
      window.setTimeout(() => this.waitForBodyAndObserve(), 50);
    }
  }

  private async hydrateSettings(): Promise<void> {
    try {
      const p = this.config.storagePrefix;
      const stored = await this.storage.get<Record<string, unknown>>([
        `${p}_pinned`,
        `${p}_position`,
        `${p}_width`,
      ]);
      this.isPinned = Boolean(stored[`${p}_pinned`]);
      this.position = stored[`${p}_position`] === 'left' ? 'left' : 'right';
      this.width = Number(stored[`${p}_width`]) || 380;
      this.sharedExclusions = await this.storage.loadOrMigrateExclusions(DEFAULT_EXCLUSIONS);
      this.updatePinnedUI();
      this.renderExclusionsList();
      if (this.isOpen) this.updateOrderDetails();
    } catch (err) {
      console.warn(`[${this.config.siteName} Saver] Settings hydration error:`, err);
    }
  }

  private ensureShadowHost(): void {
    if (!document.body) return;
    const existing = document.getElementById(this.config.hostElementId) as HTMLDivElement | null;
    if (existing && document.body.contains(existing) && this.shadowRoot) {
      this.shadowHost = existing;
      return;
    }
    if (existing?.parentNode) existing.parentNode.removeChild(existing);

    const host = document.createElement('div');
    host.id = this.config.hostElementId;
    Object.assign(host.style, {
      position: 'fixed',
      bottom: '90px',
      right: '24px',
      width: '60px',
      height: '60px',
      zIndex: '2147483647',
      pointerEvents: 'auto',
    });

    document.body.appendChild(host);
    this.shadowHost = host;
    this.shadowRoot = host.attachShadow({ mode: 'open' });
    this.buildShadowUI();
  }

  private buildShadowUI(): void {
    if (!this.shadowRoot) return;
    const id = this.config.idPrefix;
    const theme = this.config.theme;

    const toggleBg = theme.toggleBgHex ?? theme.accentHex;
    const toggleHover = theme.toggleHoverHex ?? theme.accentHoverHex;
    const accentFg = theme.accentForegroundHex ?? '#ffffff';

    const style = document.createElement('style');
    style.textContent = `
      :host { display: block !important; width: 60px !important; height: 60px !important; }
      #${id}-toggle-btn {
        width: 60px; height: 60px; border-radius: 50%;
        background-color: ${toggleBg}; color: #ffffff; border: 3px solid #ffffff;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.45); font-size: 26px;
        font-family: system-ui, -apple-system, sans-serif; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        transition: transform 0.2s ease, background-color 0.2s; outline: none;
      }
      #${id}-toggle-btn:hover { transform: scale(1.1); background-color: ${toggleHover}; }
      #${id}-sidebar {
        position: fixed; top: 0; right: 0; width: 380px; height: 100vh;
        background-color: #0f172a; color: #f8fafc;
        box-shadow: -8px 0 32px rgba(0,0,0,0.55); z-index: 2147483646;
        display: flex; flex-direction: column;
        font-family: system-ui, -apple-system, sans-serif;
        transform: translateX(100%); transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .icon-btn {
        background: none; border: none; display: flex; align-items: center;
        justify-content: center; padding: 4px; cursor: pointer;
        transition: background-color 0.2s; border-radius: 4px;
      }
      .icon-btn:hover { background-color: #1e293b; }
      .nav-tab {
        flex: 1; padding: 8px 12px; border: none; border-radius: 6px;
        font-size: 11px; font-weight: 700; cursor: pointer;
        display: flex; align-items: center; justify-content: center; gap: 6px;
        transition: background-color 0.2s, color 0.2s;
      }
    `;
    this.shadowRoot.appendChild(style);

    const toggleBtn = document.createElement('button');
    toggleBtn.id = `${id}-toggle-btn`;
    toggleBtn.type = 'button';
    toggleBtn.textContent = this.config.launcherIcon;
    toggleBtn.title = `${this.config.siteName} Order Local Writer`;
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePanel();
    });
    this.shadowRoot.appendChild(toggleBtn);

    const sidebar = document.createElement('div');
    sidebar.id = `${id}-sidebar`;
    sidebar.innerHTML = `
      <div style="background-color:#020617; border-bottom:1px solid #1e293b;">
        <div style="padding:12px 16px; display:flex; align-items:center; justify-content:space-between;">
          <h3 style="margin:0; font-size:14px; font-weight:700; color:${theme.accentTextHex}; display:flex; align-items:center; gap:8px;">
            <span>${this.config.launcherIcon}</span> ${escapeHtml(this.config.panelTitle)}
          </h3>
          <div style="display:flex; align-items:center; gap:8px;">
            <button id="${id}-position" type="button" class="icon-btn" title="Toggle Sidebar Position">
              <svg id="${id}-position-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px; height:14px; color:#94a3b8;">
                <path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>
              </svg>
            </button>
            <button id="${id}-pin" type="button" class="icon-btn" title="Pin Sidebar (Reduce Page Width)">
              <svg id="${id}-pin-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px; height:14px; color:#94a3b8;">
                <line x1="12" y1="17" x2="12" y2="22"></line>
                <path d="M5 17h14v-1.76a2 2 0 0 0-.44-1.24l-2.33-2.9A2 2 0 0 1 15.79 9.9V5a1 1 0 0 0-1-1H9.21a1 1 0 0 0-1 1v4.9a2 2 0 0 1-.44 1.21l-2.33 2.9a2 2 0 0 0-.44 1.24V17Z"></path>
              </svg>
            </button>
            <button id="${id}-close" type="button" style="background:none; border:none; color:#94a3b8; font-size:22px; cursor:pointer; padding:2px; line-height:1;" title="Close Panel">&times;</button>
          </div>
        </div>
        <div style="display:flex; background-color:#0f172a; border-top:1px solid #1e293b; padding:6px 12px; gap:8px;">
          <button id="${id}-nav-write" type="button" class="nav-tab" style="background-color:${theme.accentHex}; color:${accentFg};">
            <span>💾</span> Write File
          </button>
          <button id="${id}-nav-exclude" type="button" class="nav-tab" style="background-color:#1e293b; color:#94a3b8;">
            <span>🚫</span> Exclusions (<span id="${id}-exclusions-count">0</span>)
          </button>
        </div>
      </div>

      <div style="flex:1; overflow-y:auto; position:relative;">
        <div id="${id}-view-write" style="display:flex; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:${theme.accentTextHex}; margin-bottom:6px;">${escapeHtml(this.config.orderDetectedHeading)}</div>
            <div id="${id}-order-details" style="font-size:11px; font-family:monospace; color:#cbd5e1; line-height:1.6;">
              <div>${escapeHtml(this.config.dateFieldLabel)}: <strong id="${id}-order-title"></strong></div>
              <div>File: <span id="${id}-order-file" style="color:${theme.accentTextHex};"></span></div>
              <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px;">
                <span>Recalculated total: <strong id="${id}-order-total" style="color:${theme.accentTextHex};"></strong></span>
                <button id="${id}-output-calc" type="button" style="background-color:#2563eb; color:#ffffff; border:1px solid #3b82f6; padding:2px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer; font-family:system-ui,-apple-system,sans-serif;" title="Download a .xlsx breakdown of the items and costs used in this calculation">
                  Output calculation
                </button>
              </div>
              <div>Items: <span id="${id}-order-items"></span></div>
            </div>
            <div style="margin-top:8px; padding:6px 8px; background-color:${theme.badgeBgRgba}; border:1px solid ${theme.badgeBorderRgba}; border-radius:4px; font-size:10px; color:${theme.badgeTextHex};">
              🔒 Delivery address omitted for privacy.
            </div>
          </div>

          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1; margin-bottom:6px;">Target Local Folder</div>
            <button id="${id}-select-folder" type="button" style="width:100%; background-color:#334155; color:#ffffff; border:1px solid #475569; padding:8px 12px; border-radius:6px; font-size:12px; font-weight:600; cursor:pointer;">
              Choose Local Folder
            </button>
            <div id="${id}-folder-name" style="margin-top:8px; font-size:10px; font-family:monospace; color:#94a3b8; word-break:break-all;">
              No folder selected yet.
            </div>
          </div>

          <button id="${id}-write-files" type="button" style="width:100%; background-color:${theme.accentHex}; color:${accentFg}; border:none; padding:12px; border-radius:6px; font-size:13px; font-weight:700; cursor:pointer;">
            💾 Write HTML &amp; Food Pictures
          </button>

          <div id="${id}-status-log" style="font-size:11px; font-family:monospace; color:${theme.accentTextHex}; min-height:20px; line-height:1.5;"></div>
        </div>

        <div id="${id}-view-exclusions" style="display:none; flex-direction:column; gap:14px; padding:16px;">
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:12px;">
            <div style="font-size:11px; font-weight:700; color:#60a5fa; margin-bottom:4px;">Shared Product Exclusion Rules</div>
            <div style="font-size:11px; color:#cbd5e1; line-height:1.4;">
              Items matching any rule below will be omitted from the outputted HTML and food pictures. The total cost is automatically recalculated as the sum of displayed items.
              <br/><span style="color:#93c5fd;">Shared across Waitrose, Ocado, and Cronometer Config. Wildcards e.g. <code>*toilet block*</code> supported.</span>
            </div>
          </div>

          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:8px; padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1;">Import / Export Exclusions (.json)</div>
            <div style="display:flex; gap:8px;">
              <button id="${id}-export-json-btn" type="button" style="flex:1; background-color:#16a34a; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">Export JSON</button>
              <button id="${id}-import-json-btn" type="button" style="flex:1; background-color:#2563eb; color:#ffffff; border:none; padding:7px 10px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">Import JSON</button>
              <input id="${id}-import-file-input" type="file" accept=".json,application/json" style="display:none;" />
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; font-size:11px; color:#cbd5e1; padding-top:2px;">
              <span style="color:#94a3b8;">Import mode:</span>
              <div style="display:flex; align-items:center; gap:12px;">
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="${id}-import-mode" value="replace" checked style="accent-color:#2563eb; cursor:pointer;" />
                  <span>Replace</span>
                </label>
                <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                  <input type="radio" name="${id}-import-mode" value="merge" style="accent-color:#16a34a; cursor:pointer;" />
                  <span>Merge</span>
                </label>
              </div>
            </div>
            <div id="${id}-exclusions-status" style="display:none; font-size:10px; font-family:monospace; line-height:1.4;"></div>
          </div>

          <div style="display:flex; gap:8px;">
            <input id="${id}-add-term-input" type="text" placeholder="e.g. *toilet block*" style="flex:1; background-color:#1e293b; border:1px solid #334155; color:#f8fafc; padding:8px 10px; border-radius:6px; font-size:12px; outline:none;" />
            <button id="${id}-add-term-btn" type="button" style="background-color:#16a34a; color:#ffffff; border:none; padding:8px 14px; border-radius:6px; font-size:12px; font-weight:700; cursor:pointer;">Add</button>
          </div>

          <div id="${id}-exclusions-list" style="display:flex; flex-direction:column; gap:8px;"></div>
        </div>
      </div>

      <div id="${id}-resizer" style="position:absolute; top:0; bottom:0; left:-4px; width:8px; cursor:col-resize; z-index:999999; background:transparent;"></div>
    `;
    this.shadowRoot.appendChild(sidebar);
    this.sidebarEl = sidebar;

    this.bindUIEvents();
    void this.restoreSavedFolderName();
    this.renderExclusionsList();
    this.updateOrderDetails();
    this.updatePinnedUI();
  }

  private bindUIEvents(): void {
    if (!this.shadowRoot) return;
    const id = this.config.idPrefix;

    this.shadowRoot.querySelector(`#${id}-nav-write`)?.addEventListener('click', () => this.switchTab('write'));
    this.shadowRoot.querySelector(`#${id}-nav-exclude`)?.addEventListener('click', () => this.switchTab('exclusions'));
    this.shadowRoot.querySelector(`#${id}-close`)?.addEventListener('click', () => this.togglePanel(false));

    this.shadowRoot.querySelector(`#${id}-pin`)?.addEventListener('click', () => {
      this.isPinned = !this.isPinned;
      void this.storage
        .set({ [`${this.config.storagePrefix}_pinned`]: this.isPinned })
        .finally(() => this.updatePinnedUI());
    });

    this.shadowRoot.querySelector(`#${id}-position`)?.addEventListener('click', () => {
      this.position = this.position === 'right' ? 'left' : 'right';
      void this.storage
        .set({ [`${this.config.storagePrefix}_position`]: this.position })
        .finally(() => this.updatePinnedUI());
    });

    this.shadowRoot.querySelector(`#${id}-resizer`)?.addEventListener('mousedown', (event) => {
      if (!this.sidebarEl) return;
      this.isResizing = true;
      this.resizeStartX = (event as MouseEvent).clientX;
      this.resizeStartWidth = parseInt(getComputedStyle(this.sidebarEl).width, 10) || 380;
      document.body.style.cursor = 'col-resize';
      if (this.isPinned) document.body.style.transition = 'none';
    });

    this.shadowRoot.querySelector(`#${id}-output-calc`)?.addEventListener('click', () => {
      this.handleExportXlsx();
    });

    this.shadowRoot.querySelector(`#${id}-select-folder`)?.addEventListener('click', () => {
      void this.handleSelectFolder();
    });

    this.shadowRoot.querySelector(`#${id}-write-files`)?.addEventListener('click', () => {
      void this.handleWriteFiles();
    });

    const addInput = this.shadowRoot.querySelector<HTMLInputElement>(`#${id}-add-term-input`);
    const submitNewTerm = async () => {
      const val = addInput?.value.trim() || '';
      if (!val) return;
      this.sharedExclusions = await this.storage.saveExclusions([...this.sharedExclusions, val]);
      if (addInput) addInput.value = '';
      this.renderExclusionsList();
      this.updateOrderDetails();
      this.setExclusionsStatus(`Added "${val}" to shared exclusions.`);
    };

    this.shadowRoot.querySelector(`#${id}-add-term-btn`)?.addEventListener('click', () => {
      void submitNewTerm();
    });
    addInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void submitNewTerm();
    });

    this.shadowRoot.querySelector(`#${id}-export-json-btn`)?.addEventListener('click', () => {
      this.handleExportExclusionsJson();
    });

    const importFileInput = this.shadowRoot.querySelector<HTMLInputElement>(`#${id}-import-file-input`);
    this.shadowRoot.querySelector(`#${id}-import-json-btn`)?.addEventListener('click', () => {
      importFileInput?.click();
    });
    importFileInput?.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      const file = target.files?.[0];
      if (file) void this.handleImportExclusionsJson(file, target);
    });
  }

  private async restoreSavedFolderName(): Promise<void> {
    const stored = await this.folderStore.getHandle(this.config.folderHandleKey);
    if (stored) {
      this.directoryHandle = stored;
      const el = this.shadowRoot?.querySelector<HTMLElement>(`#${this.config.idPrefix}-folder-name`);
      if (el) el.textContent = `Folder: ${stored.name}`;
    }
  }

  private setStatusLog(html: string): void {
    const el = this.shadowRoot?.querySelector<HTMLElement>(`#${this.config.idPrefix}-status-log`);
    if (el) el.innerHTML = html;
  }

  private setExclusionsStatus(message: string, isError = false): void {
    const el = this.shadowRoot?.querySelector<HTMLElement>(`#${this.config.idPrefix}-exclusions-status`);
    if (!el) return;
    el.style.display = message ? 'block' : 'none';
    el.style.color = isError ? '#f87171' : '#4ade80';
    el.textContent = message;
  }

  private triggerBrowserDownload(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private handleExportXlsx(): void {
    try {
      const orderData = this.scraper.parseOrder(this.sharedExclusions);
      if (orderData.totalOriginalCount === 0) {
        this.setStatusLog(`<span style="color:#f87171;">${escapeHtml(this.config.emptyOrderHint)}</span>`);
        return;
      }
      const bytes = buildOrderCalculationXlsx(orderData);
      const fileName = `${orderData.dateStr} ${this.config.xlsxSlug} calculation.xlsx`;
      this.triggerBrowserDownload(
        new Blob([bytes.buffer as ArrayBuffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        fileName
      );
      this.setStatusLog(`<span style="color:#4ade80;">✓ Downloaded ${escapeHtml(fileName)}!</span>`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatusLog(`<span style="color:#f87171;">Calculation export error: ${escapeHtml(msg)}</span>`);
    }
  }

  private handleExportExclusionsJson(): void {
    try {
      const blob = new Blob([JSON.stringify(this.sharedExclusions, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      this.triggerBrowserDownload(blob, 'exclusions.json');
      this.setExclusionsStatus(`Exported ${this.sharedExclusions.length} rules to exclusions.json.`);
    } catch (err) {
      this.setExclusionsStatus(`Export failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  }

  private async handleImportExclusionsJson(file: File, inputEl: HTMLInputElement): Promise<void> {
    try {
      const parsed = JSON.parse(await file.text());
      const cleanedImported = mergeUniqueExclusions(validateStringArray(parsed, 'exclusions'));
      const modeEl = this.shadowRoot?.querySelector<HTMLInputElement>(
        `input[name='${this.config.idPrefix}-import-mode']:checked`
      );
      const mode = modeEl?.value === 'merge' ? 'merge' : 'replace';

      if (mode === 'merge') {
        const beforeCount = this.sharedExclusions.length;
        this.sharedExclusions = await this.storage.saveExclusions([
          ...this.sharedExclusions,
          ...cleanedImported,
        ]);
        const added = this.sharedExclusions.length - beforeCount;
        this.setExclusionsStatus(`Merged ${added} new rule(s) (${this.sharedExclusions.length} total).`);
      } else {
        this.sharedExclusions = await this.storage.saveExclusions(cleanedImported);
        this.setExclusionsStatus(
          `Replaced exclusions with ${this.sharedExclusions.length} rule(s) from ${file.name}.`
        );
      }

      this.renderExclusionsList();
      this.updateOrderDetails();
    } catch (err) {
      this.setExclusionsStatus(`Import error: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      inputEl.value = '';
    }
  }

  private async handleSelectFolder(): Promise<void> {
    try {
      this.directoryHandle = await this.folderStore.pickAndSaveFolder(
        this.config.folderHandleKey,
        'readwrite'
      );
      const el = this.shadowRoot?.querySelector<HTMLElement>(`#${this.config.idPrefix}-folder-name`);
      if (el) el.textContent = `Folder: ${this.directoryHandle.name}`;
      this.setStatusLog(`<span style="color:#4ade80;">Selected folder: ${escapeHtml(this.directoryHandle.name)}</span>`);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Failed to choose folder.';
      this.setStatusLog(`<span style="color:#f87171;">${escapeHtml(msg)}</span>`);
    }
  }

  private async handleWriteFiles(): Promise<void> {
    if (this.isWritingFiles) return;
    const writeBtn = this.shadowRoot?.querySelector<HTMLButtonElement>(`#${this.config.idPrefix}-write-files`);

    this.isWritingFiles = true;
    if (writeBtn) {
      writeBtn.disabled = true;
      writeBtn.style.opacity = '0.6';
      writeBtn.style.cursor = 'wait';
    }

    try {
      const orderData = this.scraper.parseOrder(this.sharedExclusions);
      if (orderData.totalOriginalCount === 0) {
        this.setStatusLog(`<span style="color:#f87171;">${escapeHtml(this.config.emptyOrderHint)}</span>`);
        return;
      }

      this.directoryHandle = await this.folderStore.ensureWritableHandle(
        this.config.folderHandleKey,
        this.directoryHandle
      );
      const folderNameEl = this.shadowRoot?.querySelector<HTMLElement>(`#${this.config.idPrefix}-folder-name`);
      if (folderNameEl) folderNameEl.textContent = `Folder: ${this.directoryHandle.name}`;

      this.setStatusLog('Writing HTML receipt...');
      const htmlContent = this.scraper.generateReceiptHtml(orderData);
      await this.folderStore.writeFile(this.directoryHandle, orderData.htmlFileName, htmlContent);

      const imageItems: GroceryItem[] = orderData.categoryGroups
        .flatMap((group) => group.items)
        .filter((item) => Boolean(item.imageUrl && item.imageFileName));

      let savedCount = 0;
      let failedCount = 0;
      const targetHandle = this.directoryHandle;

      // Download and write product images in parallel with bounded concurrency
      await runWithConcurrency(
        imageItems,
        IMAGE_DOWNLOAD_CONCURRENCY,
        async (item) => {
          const blob = await this.imageFetcher.downloadImageBlob(item.imageUrl);
          await this.folderStore.writeFile(targetHandle, item.imageFileName, blob);
          return item.imageFileName;
        },
        (completed, total, outcome) => {
          if (outcome.status === 'fulfilled') {
            savedCount++;
          } else {
            failedCount++;
            console.warn(`[${this.config.siteName} Saver] Image download failed:`, outcome.reason);
          }
          this.setStatusLog(`Saving images (${completed}/${total})...`);
        }
      );

      if (failedCount > 0 && savedCount === 0) {
        this.setStatusLog(
          `<span style="color:#f87171;">Saved ${escapeHtml(orderData.htmlFileName)}, but pictures failed to download.</span>`
        );
      } else if (failedCount > 0) {
        this.setStatusLog(
          `<span style="color:#f87171;">Saved ${escapeHtml(orderData.htmlFileName)} &amp; ${savedCount} pictures (${failedCount} failed).</span>`
        );
      } else {
        this.setStatusLog(
          `<span style="color:#4ade80;">✓ Saved ${escapeHtml(orderData.htmlFileName)} &amp; ${savedCount} food pictures!</span>`
        );
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        const msg = err instanceof Error ? err.message : String(err);
        this.setStatusLog(`<span style="color:#f87171;">Error: ${escapeHtml(msg)}</span>`);
      }
    } finally {
      this.isWritingFiles = false;
      if (writeBtn) {
        writeBtn.disabled = false;
        writeBtn.style.opacity = '1';
        writeBtn.style.cursor = 'pointer';
      }
    }
  }

  private renderExclusionsList(): void {
    if (!this.shadowRoot) return;
    const id = this.config.idPrefix;
    const listEl = this.shadowRoot.querySelector<HTMLElement>(`#${id}-exclusions-list`);
    const countEl = this.shadowRoot.querySelector<HTMLElement>(`#${id}-exclusions-count`);
    if (countEl) countEl.textContent = String(this.sharedExclusions.length);
    if (!listEl) return;

    if (this.sharedExclusions.length === 0) {
      listEl.innerHTML = `<div style="font-size:11px; color:#94a3b8; font-style:italic; padding:8px 0; text-align:center;">No exclusion rules added yet.</div>`;
      return;
    }

    listEl.innerHTML = this.sharedExclusions
      .map((term, idx) => {
        if (this.editingExclusionIndex === idx) {
          return `
            <div style="background-color:#1e293b; border:1px solid #3b82f6; border-radius:6px; padding:8px 10px; display:flex; align-items:center; gap:6px;">
              <input data-edit-input="${idx}" type="text" value="${escapeHtml(term)}" style="flex:1; background:#0f172a; border:1px solid #475569; color:#f8fafc; padding:4px 8px; border-radius:4px; font-size:12px; font-family:monospace; outline:none;" />
              <button data-edit-save="${idx}" type="button" style="background:#16a34a; border:none; color:#ffffff; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:700; cursor:pointer;">Save</button>
              <button data-edit-cancel="${idx}" type="button" style="background:#334155; border:none; color:#cbd5e1; padding:4px 8px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer;">Cancel</button>
            </div>`;
        }
        const isConfirmingDelete = this.pendingDeleteExclusionIndex === idx;
        return `
          <div style="background-color:#1e293b; border:1px solid #334155; border-radius:6px; padding:8px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px;">
            <span style="font-size:12px; font-family:monospace; color:${this.config.theme.accentTextHex}; font-weight:600; word-break:break-all; flex:1;">
              ${escapeHtml(term)}
            </span>
            <div style="display:flex; align-items:center; gap:4px; flex-shrink:0;">
              <button data-edit-start="${idx}" type="button" title="Amend rule" style="background:#334155; border:1px solid #475569; color:#cbd5e1; padding:3px 7px; border-radius:4px; font-size:10px; font-weight:600; cursor:pointer; display:flex; align-items:center; gap:3px;">✏️ Amend</button>
              <button data-delete-term="${idx}" type="button" title="${isConfirmingDelete ? 'Click again to confirm deletion' : 'Delete rule'}" style="${
                isConfirmingDelete
                  ? 'background:#dc2626; border:1px solid #ef4444; color:#ffffff; padding:3px 7px; border-radius:4px; font-size:10px; font-weight:700; cursor:pointer;'
                  : 'background:none; border:none; color:#ef4444; padding:3px 5px; border-radius:4px; font-size:13px; cursor:pointer; line-height:1;'
              }">${isConfirmingDelete ? 'Del?' : '🗑️'}</button>
            </div>
          </div>`;
      })
      .join('');

    listEl.querySelectorAll<HTMLButtonElement>('[data-edit-start]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.pendingDeleteExclusionIndex = null;
        this.editingExclusionIndex = Number(btn.dataset.editStart);
        this.renderExclusionsList();
        const editInput = listEl.querySelector<HTMLInputElement>(
          `[data-edit-input="${this.editingExclusionIndex}"]`
        );
        editInput?.focus();
        editInput?.select();
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('[data-edit-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingExclusionIndex = null;
        this.renderExclusionsList();
      });
    });

    const saveEditedExclusion = (idx: number): void => {
      const input = listEl.querySelector<HTMLInputElement>(`[data-edit-input="${idx}"]`);
      const nextVal = input?.value.trim() || '';
      if (nextVal) {
        const updated = [...this.sharedExclusions];
        updated[idx] = nextVal;
        this.editingExclusionIndex = null;
        void this.storage.saveExclusions(updated).then((saved) => {
          this.sharedExclusions = saved;
          this.renderExclusionsList();
          if (this.isOpen) this.updateOrderDetails();
        });
      }
    };

    listEl.querySelectorAll<HTMLButtonElement>('[data-edit-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        saveEditedExclusion(Number(btn.dataset.editSave));
      });
    });

    listEl.querySelectorAll<HTMLInputElement>('[data-edit-input]').forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          saveEditedExclusion(Number(input.dataset.editInput));
        } else if (e.key === 'Escape') {
          this.editingExclusionIndex = null;
          this.renderExclusionsList();
        }
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('[data-delete-term]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.deleteTerm);
        if (this.pendingDeleteExclusionIndex !== idx) {
          this.pendingDeleteExclusionIndex = idx;
          this.renderExclusionsList();
          return;
        }
        const updated = this.sharedExclusions.filter((_t, i) => i !== idx);
        this.editingExclusionIndex = null;
        this.pendingDeleteExclusionIndex = null;
        void this.storage.saveExclusions(updated).then((saved) => {
          this.sharedExclusions = saved;
          this.renderExclusionsList();
          if (this.isOpen) this.updateOrderDetails();
        });
      });
    });
  }

  private switchTab(tab: 'write' | 'exclusions'): void {
    this.currentTab = tab;
    if (!this.shadowRoot) return;
    const id = this.config.idPrefix;
    const accentFg = this.config.theme.accentForegroundHex ?? '#ffffff';
    const navWrite = this.shadowRoot.querySelector<HTMLElement>(`#${id}-nav-write`);
    const navExclude = this.shadowRoot.querySelector<HTMLElement>(`#${id}-nav-exclude`);
    const viewWrite = this.shadowRoot.querySelector<HTMLElement>(`#${id}-view-write`);
    const viewExclude = this.shadowRoot.querySelector<HTMLElement>(`#${id}-view-exclusions`);

    const isWrite = tab === 'write';
    if (navWrite) {
      navWrite.style.backgroundColor = isWrite ? this.config.theme.accentHex : '#1e293b';
      navWrite.style.color = isWrite ? accentFg : '#94a3b8';
    }
    if (navExclude) {
      navExclude.style.backgroundColor = isWrite ? '#1e293b' : this.config.theme.accentHex;
      navExclude.style.color = isWrite ? '#94a3b8' : accentFg;
    }
    if (viewWrite) viewWrite.style.display = isWrite ? 'flex' : 'none';
    if (viewExclude) viewExclude.style.display = isWrite ? 'none' : 'flex';
  }

  private updateOrderDetails(): void {
    if (!this.shadowRoot) return;
    const id = this.config.idPrefix;
    const titleEl = this.shadowRoot.querySelector<HTMLElement>(`#${id}-order-title`);
    const fileEl = this.shadowRoot.querySelector<HTMLElement>(`#${id}-order-file`);
    const totalEl = this.shadowRoot.querySelector<HTMLElement>(`#${id}-order-total`);
    const itemsEl = this.shadowRoot.querySelector<HTMLElement>(`#${id}-order-items`);
    if (!titleEl || !fileEl || !totalEl || !itemsEl) return;

    const orderData = this.scraper.parseOrder(this.sharedExclusions);
    const totalItems = orderData.categoryGroups.reduce((acc, g) => acc + g.items.length, 0);
    const excludedTag =
      orderData.totalExcludedCount > 0
        ? ` <span style="color:#60a5fa;">(${orderData.totalExcludedCount} excluded)</span>`
        : '';

    if (titleEl.textContent !== orderData.rawDateText) titleEl.textContent = orderData.rawDateText;
    if (fileEl.textContent !== orderData.htmlFileName) fileEl.textContent = orderData.htmlFileName;
    if (totalEl.textContent !== orderData.totalCost) totalEl.textContent = orderData.totalCost;

    const itemsSummary = this.config.showCategoryCount
      ? `${totalItems} displayed${excludedTag} across ${orderData.categoryGroups.length} categories`
      : `${totalItems} displayed${excludedTag}`;
    if (itemsEl.innerHTML !== itemsSummary) itemsEl.innerHTML = itemsSummary;
  }

  private updatePinnedUI(): void {
    if (!this.sidebarEl) return;
    const id = this.config.idPrefix;
    this.sidebarEl.style.width = `${this.width}px`;

    const resizer = this.shadowRoot?.querySelector<HTMLElement>(`#${id}-resizer`);
    if (this.position === 'left') {
      this.sidebarEl.style.left = '0';
      this.sidebarEl.style.right = 'auto';
      this.sidebarEl.style.borderRight = '1px solid #334155';
      this.sidebarEl.style.borderLeft = 'none';
      if (resizer) {
        resizer.style.left = 'auto';
        resizer.style.right = '-4px';
      }
    } else {
      this.sidebarEl.style.right = '0';
      this.sidebarEl.style.left = 'auto';
      this.sidebarEl.style.borderLeft = '1px solid #334155';
      this.sidebarEl.style.borderRight = 'none';
      if (resizer) {
        resizer.style.right = 'auto';
        resizer.style.left = '-4px';
      }
    }

    this.sidebarEl.style.transform = this.isOpen
      ? 'translateX(0)'
      : this.position === 'left'
        ? 'translateX(-150%)'
        : 'translateX(150%)';

    const pinSvg = this.shadowRoot?.querySelector<SVGElement>(`#${id}-pin-svg`);
    if (pinSvg) {
      pinSvg.style.color = this.isPinned ? this.config.theme.accentTextHex : '#94a3b8';
      pinSvg.style.transform = this.isPinned ? 'rotate(45deg)' : 'none';
      pinSvg.setAttribute('fill', this.isPinned ? this.config.theme.badgeBgRgba : 'none');
    }

    const posSvg = this.shadowRoot?.querySelector<SVGElement>(`#${id}-position-svg`);
    if (posSvg) {
      posSvg.innerHTML =
        this.position === 'left'
          ? '<path d="M5 12h14"/><path d="m13 18 6-6-6-6"/>'
          : '<path d="m11 18-6-6 6-6"/><path d="M5 12h14"/>';
    }

    let layoutStyle = document.getElementById(this.config.layoutStyleId);
    if (!layoutStyle) {
      layoutStyle = document.createElement('style');
      layoutStyle.id = this.config.layoutStyleId;
      document.head.appendChild(layoutStyle);
    }

    if (this.isOpen && this.isPinned) {
      const marginProp = this.position === 'left' ? 'margin-left' : 'margin-right';
      layoutStyle.textContent =
        `html { width: calc(100% - ${this.width}px) !important; ${marginProp}: ${this.width}px !important; transition: width 0.3s, margin 0.3s; }` +
        `body { width: 100% !important; min-width: 0 !important; }` +
        `body > div { max-width: 100% !important; }`;
    } else {
      layoutStyle.textContent =
        'html { width: 100% !important; margin-left: 0px !important; margin-right: 0px !important; transition: width 0.3s, margin 0.3s; }';
    }
  }

  public togglePanel(force?: boolean): void {
    this.isOpen = typeof force === 'boolean' ? force : !this.isOpen;
    if (this.sidebarEl) {
      this.updatePinnedUI();
      if (this.isOpen) this.updateOrderDetails();
    }
  }

  public dispose(): void {
    if (this.pollTimerId !== null) {
      window.clearInterval(this.pollTimerId);
      this.pollTimerId = null;
    }
    this.domObserver?.disconnect();
    this.domObserver = null;
    this.unsubscribeStorage?.();
    this.unsubscribeStorage = null;
    this.unsubscribeMessages?.();
    this.unsubscribeMessages = null;
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('mouseup', this.handleMouseUp);
    this.shadowHost?.remove();
    this.shadowHost = null;
    this.shadowRoot = null;
    this.sidebarEl = null;
    document.getElementById(this.config.layoutStyleId)?.remove();
    this.messageBus.dispose();
    this.storage.dispose();
    this.folderStore.dispose();
  }
}

/**
 * Shared composition root mounting a GrocerySidebarController once per window
 * with automatic pagehide disposal when the page is permanently unloaded.
 */
export function mountGrocerySidebar(
  config: GrocerySiteConfig,
  scraper: GroceryScraperPort
): GrocerySidebarController | null {
  const win = window as unknown as Record<string, unknown>;
  if (win[config.windowGuardKey]) {
    return null;
  }
  win[config.windowGuardKey] = true;

  const chromeApi = getChromeApi();
  const messageBus = new ChromeMessageBus(chromeApi);
  const storage = new ChromeStorageRepository(chromeApi);
  const folderStore = new IndexedDbFolderStore();
  const imageFetcher = new ExtensionImageFetcher(config.origin, messageBus);

  const controller = new GrocerySidebarController(
    config,
    scraper,
    storage,
    folderStore,
    imageFetcher,
    messageBus
  );
  controller.start();

  const handlePageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    window.removeEventListener('pagehide', handlePageHide);
    controller.dispose();
  };
  window.addEventListener('pagehide', handlePageHide);

  return controller;
}
