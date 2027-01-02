// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP coordinator managing the Classic/Workbench side-panel CRUD forms
 * and auto-edit lookaheads (Shortcodes, Mappings, Drinks, Trim Endings), summary
 * folder persistence, detail export format, diary summary generation, and the
 * water adjustment workflow.
 * Docs:
 * - File System Access API: https://developer.mozilla.org/en-US/docs/Web/API/File_System_API
 * - MDN Clipboard API: https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText
 */

import { FolderHandleStorePort } from '../../infrastructure/folderHandleStore.ts';
import { StorageRepositoryPort } from '../../infrastructure/storageRepository.ts';
import { DirectoryHandleLike } from '../../shared/chromeEnv.ts';
import {
  buildDiarySummary,
  CronometerDetailExporter,
  getCronometerPageDateStr,
  scrapeDiaryRows,
  scrapeMacroTargets,
} from '../diaryExporter.ts';
import {
  renderGlossaryList,
  renderManageShortcodesList,
  renderMappingsList,
  renderSimpleStringList,
} from '../listRenderers.ts';
import { DetailExportFormat, MappingsMap, ShortcodesMap, ToastTone } from '../types.ts';

export const SUMMARY_FOLDER_KEY = 'cronometer_summary_folder';

const FULL_DIARY_SELECTOR = 'div.diary-row, tr.diary-row, .crono-table tbody tr';
const SELECTED_DIARY_SELECTOR =
  'div.diary-row.select, tr.diary-row.select, .crono-table tbody tr.select';

/** Strips redundant C:\Downloads\ prefixes from user-entered folder display paths. */
export function sanitizeSummaryPath(pathStr: string): string {
  if (!pathStr) return '';
  const trimmed = pathStr.trim();
  if (/^([a-zA-Z]:[/\\])?[Dd]ownloads[/\\]?$/.test(trimmed)) {
    return '';
  }
  return trimmed.replace(/^[a-zA-Z]:[/\\][Dd]ownloads[/\\]/, '');
}

export interface FormsExportCoordinatorDeps {
  storage: StorageRepositoryPort;
  folderStore: FolderHandleStorePort;
  detailExporter: CronometerDetailExporter;
}

export interface FormsExportHost {
  getSidebarEl(): HTMLDivElement | null;
  getRightSidebarEl?(): HTMLDivElement | null;
  getToggleBtn(): HTMLButtonElement | null;
  getLayoutStyleEl(): HTMLStyleElement | null;
  getShortcodes(): ShortcodesMap;
  getMappings(): MappingsMap;
  getDrinks(): string[];
  setDrinks(next: string[]): void;
  getEndings(): string[];
  setEndings(next: string[]): void;
  runSingleCode(code: string): Promise<void>;
  runAutomation(item: { foodName: string; unit: string }, amount: number): Promise<boolean>;
  maybeSoftRefreshAfterDirect(): Promise<void>;
  writeClipboardText(text: string, fallbackTextarea?: HTMLTextAreaElement): Promise<void>;
  schedule(fn: () => void, ms: number): void;
  updatePinnedUI(): void;
  renderAllViews(): void;
  showToast(message: string, tone?: ToastTone, duration?: number, bottomOffset?: string): void;
}

/**
 * Owns side-panel list/form state, summary folder handles, detail export format,
 * and diary/water summary generation so `CronometerSidebarController` stays focused.
 */
export class FormsExportCoordinator {
  private readonly deps: FormsExportCoordinatorDeps;
  private readonly host: FormsExportHost;

  private editingShortcodeKey: string | null = null;
  private pendingDeleteShortcode: string | null = null;
  private editingMappingKey: string | null = null;
  private pendingDeleteMapping: string | null = null;
  private editingDrinkVal: string | null = null;
  private pendingDeleteDrink: string | null = null;
  private editingEndingVal: string | null = null;
  private pendingDeleteEnding: string | null = null;

  private detailFormat: DetailExportFormat = 'html';
  private summaryFolderHandle: DirectoryHandleLike | null = null;
  private summaryFolderName = '';
  private summaryFolderPath = '';

  private lastCalculatedWaterWeight = 0;
  private currentWaterDiff = 0;

  constructor(deps: FormsExportCoordinatorDeps, host: FormsExportHost) {
    this.deps = deps;
    this.host = host;
  }

  private getSidebarQueryRoot(): {
    querySelector<T extends Element = Element>(selectors: string): T | null;
  } | null {
    const left = this.host.getSidebarEl();
    const right = this.host.getRightSidebarEl?.() ?? null;
    if (!left && !right) return null;
    return {
      querySelector: <T extends Element = Element>(selectors: string): T | null =>
        left?.querySelector<T>(selectors) ?? right?.querySelector<T>(selectors) ?? null,
    };
  }

  public async hydrateFolderAndFormat(data: {
    detail_format?: unknown;
    summary_folder_name?: string;
    summary_folder_path?: string;
  }): Promise<void> {
    this.detailFormat = data.detail_format === 'pdf' ? 'pdf' : 'html';
    if (data.summary_folder_name) this.summaryFolderName = data.summary_folder_name;
    if (data.summary_folder_path) {
      this.summaryFolderPath = sanitizeSummaryPath(data.summary_folder_path);
    }

    // Check both legacy CronometerSummaryFolderDB and CronometerCompanionDB so saved folders stay intact
    const [legacyRecord, modernHandle] = await Promise.all([
      this.deps.folderStore.getLegacySummaryFolder(),
      this.deps.folderStore.getHandle(SUMMARY_FOLDER_KEY),
    ]);
    const resolvedHandle = modernHandle ?? legacyRecord.handle;
    if (resolvedHandle) {
      this.summaryFolderHandle = resolvedHandle;
      this.summaryFolderName = resolvedHandle.name || this.summaryFolderName;
      if (!modernHandle) {
        void this.deps.folderStore.saveHandle(SUMMARY_FOLDER_KEY, resolvedHandle);
      }
    }
    if (legacyRecord.path && !this.summaryFolderPath) {
      this.summaryFolderPath = sanitizeSummaryPath(legacyRecord.path);
    }
  }

  public setDetailFormatFromStorage(format: DetailExportFormat): void {
    this.detailFormat = format;
  }

  // --- Side Panel List Renderers ---

  public renderGlossary(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const container = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-list');
    const headingEl = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-list-heading') ?? null;
    const input = sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-input');
    if (!container) return;

    renderGlossaryList({
      container,
      headingEl,
      shortcodes: this.host.getShortcodes(),
      inputVal: input?.value ?? '',
      onRunCode: (code) => {
        void this.host.runSingleCode(code);
      },
    });
  }

  public renderManageList(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const container = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-manage-list');
    if (!container) return;
    const codeFilter =
      sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-form-code')?.value ?? '';
    const nameFilter =
      sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-form-name')?.value ?? '';
    const shortcodes = this.host.getShortcodes();

    renderManageShortcodesList({
      container,
      shortcodes,
      codeFilter,
      nameFilter,
      editingKey: this.editingShortcodeKey,
      pendingDeleteKey: this.pendingDeleteShortcode,
      onEdit: (key) => {
        this.pendingDeleteShortcode = null;
        this.startEditShortcode(key);
      },
      onRequestDelete: (key) => {
        this.pendingDeleteShortcode = key;
        this.renderManageList();
      },
      onConfirmDelete: (key) => {
        delete shortcodes[key];
        this.pendingDeleteShortcode = null;
        if (this.editingShortcodeKey === key) this.resetShortcodeForm();
        void this.deps.storage.set({ shortcodes });
        this.host.renderAllViews();
      },
    });
  }

  public renderMappings(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const container = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-mapping-list');
    if (!container) return;
    const sourceFilter =
      sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source')?.value ?? '';
    const mappings = this.host.getMappings();

    renderMappingsList({
      container,
      mappings,
      sourceFilter,
      editingKey: this.editingMappingKey,
      pendingDeleteKey: this.pendingDeleteMapping,
      onEdit: (key) => {
        this.pendingDeleteMapping = null;
        this.startEditMapping(key);
      },
      onRequestDelete: (key) => {
        this.pendingDeleteMapping = key;
        this.renderMappings();
      },
      onConfirmDelete: (key) => {
        delete mappings[key];
        this.pendingDeleteMapping = null;
        if (this.editingMappingKey === key) this.resetMappingForm();
        void this.deps.storage.set({ mappings });
        this.host.renderAllViews();
      },
    });
  }

  public renderDrinks(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const container = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-drink-list');
    if (!container) return;
    const filterVal =
      sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-drink-name')?.value.trim() ?? '';

    renderSimpleStringList({
      container,
      items: this.host.getDrinks(),
      filterVal,
      emptyText: 'No drinks matched.',
      editingValue: this.editingDrinkVal,
      pendingDeleteValue: this.pendingDeleteDrink,
      onEdit: (val) => {
        this.pendingDeleteDrink = null;
        this.startEditDrink(val);
      },
      onRequestDelete: (val) => {
        this.pendingDeleteDrink = val;
        this.renderDrinks();
      },
      onConfirmDelete: (val) => {
        const nextDrinks = this.host.getDrinks().filter((d) => d !== val);
        this.host.setDrinks(nextDrinks);
        this.pendingDeleteDrink = null;
        if (this.editingDrinkVal === val) this.resetDrinkForm();
        void this.deps.storage.set({ drinks: nextDrinks });
        this.host.renderAllViews();
      },
    });
  }

  public renderEndings(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const container = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-ending-list');
    if (!container) return;
    // Preserve spaces in endings filter (e.g. ", raw")
    const filterVal =
      sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-ending-name')?.value ?? '';

    renderSimpleStringList({
      container,
      items: this.host.getEndings(),
      filterVal,
      emptyText: 'No endings matched.',
      monospacePill: true,
      editingValue: this.editingEndingVal,
      pendingDeleteValue: this.pendingDeleteEnding,
      onEdit: (val) => {
        this.pendingDeleteEnding = null;
        this.startEditEnding(val);
      },
      onRequestDelete: (val) => {
        this.pendingDeleteEnding = val;
        this.renderEndings();
      },
      onConfirmDelete: (val) => {
        const nextEndings = this.host.getEndings().filter((e) => e !== val);
        this.host.setEndings(nextEndings);
        this.pendingDeleteEnding = null;
        if (this.editingEndingVal === val) this.resetEndingForm();
        void this.deps.storage.set({ endings: nextEndings });
        this.host.renderAllViews();
      },
    });
  }

  // --- Shortcodes Form & Lookahead ---

  private setShortcodeEditChrome(isEditing: boolean): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const header = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-header');
    const badge = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-badge');
    const saveBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-save');
    const cancelBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-cancel');
    if (header) header.textContent = isEditing ? 'Edit Shortcode' : 'Add New Shortcode';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Create Shortcode';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  public startEditShortcode(key: string): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const data = this.host.getShortcodes()[key];
    if (!data || !sidebarEl) return;
    this.editingShortcodeKey = key;

    const codeIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-code');
    const nameIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name');
    const qtyIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty');
    const unitIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit');
    const errEl = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');

    if (codeIn) codeIn.value = key;
    if (nameIn) nameIn.value = data.foodName;
    if (qtyIn) qtyIn.value = String(data.defaultQuantity ?? data.baseQuantity ?? 1);
    if (unitIn) unitIn.value = data.unit;
    if (errEl) errEl.style.display = 'none';

    this.setShortcodeEditChrome(true);
    codeIn?.focus();
    this.renderManageList();
  }

  public resetShortcodeForm(): void {
    this.editingShortcodeKey = null;
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;

    const codeIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-code');
    const nameIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name');
    const qtyIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty');
    const unitIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit');
    const errEl = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');

    if (codeIn) codeIn.value = '';
    if (nameIn) nameIn.value = '';
    if (qtyIn) qtyIn.value = '1';
    if (unitIn) unitIn.value = 'g';
    if (errEl) errEl.style.display = 'none';

    this.setShortcodeEditChrome(false);
    this.renderManageList();
  }

  public updateShortcodeLookahead(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const codeInput = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-code');
    const errorEl = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');
    if (!codeInput) return;

    const val = codeInput.value.trim().toLowerCase();
    if (errorEl) {
      errorEl.style.display = val && !/^[a-z]+$/.test(val) ? 'block' : 'none';
    }

    if (!val) {
      if (this.editingShortcodeKey) {
        this.resetShortcodeForm();
      } else {
        this.renderManageList();
      }
      return;
    }

    const matched = this.host.getShortcodes()[val];
    if (matched) {
      if (this.editingShortcodeKey !== val) {
        this.editingShortcodeKey = val;
        const nameIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name');
        const qtyIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty');
        const unitIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit');
        if (nameIn) nameIn.value = matched.foodName;
        if (qtyIn) qtyIn.value = String(matched.defaultQuantity ?? matched.baseQuantity ?? 1);
        if (unitIn) unitIn.value = matched.unit;
        this.setShortcodeEditChrome(true);
      }
    } else if (this.editingShortcodeKey) {
      this.editingShortcodeKey = null;
      this.setShortcodeEditChrome(false);
    }

    this.renderManageList();
  }

  public async submitShortcodeForm(): Promise<void> {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const rawKey =
      sidebarEl
        .querySelector<HTMLInputElement>('#cronometer-sc-form-code')
        ?.value.trim()
        .toLowerCase() ?? '';
    const foodName =
      sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-name')?.value.trim() ?? '';
    const qtyRaw =
      sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-qty')?.value ?? '1';
    const unit =
      sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-form-unit')?.value.trim() || 'g';

    if (!rawKey || !foodName) {
      this.host.showToast('Please provide both a code trigger and a food name query.', 'error');
      return;
    }
    if (!/^[a-z]+$/.test(rawKey)) {
      const errorEl = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-form-code-error');
      if (errorEl) errorEl.style.display = 'block';
      return;
    }

    const parsedQty = Number.parseFloat(qtyRaw);
    const defaultQuantity = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;

    const shortcodes = this.host.getShortcodes();
    if (this.editingShortcodeKey && this.editingShortcodeKey !== rawKey) {
      delete shortcodes[this.editingShortcodeKey];
    }

    shortcodes[rawKey] = {
      foodName,
      baseQuantity: defaultQuantity,
      defaultQuantity,
      unit,
    };

    await this.deps.storage.set({ shortcodes });
    this.resetShortcodeForm();
    this.host.showToast('Shortcut saved!', 'success');
    this.host.renderAllViews();
  }

  // --- Mappings Form & Lookahead ---

  private setMappingEditChrome(isEditing: boolean): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const header = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-header');
    const badge = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-badge');
    const saveBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-save');
    const cancelBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-mapping-cancel');
    if (header) header.textContent = isEditing ? 'Edit Mapping' : 'Add New Mapping';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Create Mapping';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  public startEditMapping(key: string): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    this.editingMappingKey = key;
    const srcIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source');
    const dstIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-target');
    if (srcIn) srcIn.value = key;
    if (dstIn) dstIn.value = this.host.getMappings()[key] || '';
    this.setMappingEditChrome(true);
    srcIn?.focus();
    this.renderMappings();
  }

  public resetMappingForm(): void {
    this.editingMappingKey = null;
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const srcIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source');
    const dstIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-target');
    if (srcIn) srcIn.value = '';
    if (dstIn) dstIn.value = '';
    this.setMappingEditChrome(false);
    this.renderMappings();
  }

  public updateMappingLookahead(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const sourceInput = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source');
    if (!sourceInput) return;
    const val = sourceInput.value.trim().toLowerCase();

    if (!val) {
      if (this.editingMappingKey) {
        this.resetMappingForm();
      } else {
        this.renderMappings();
      }
      return;
    }

    const mappings = this.host.getMappings();
    const matchedKey = Object.keys(mappings).find((k) => k.toLowerCase() === val);
    if (matchedKey) {
      if (!this.editingMappingKey || this.editingMappingKey.toLowerCase() !== val) {
        this.editingMappingKey = matchedKey;
        const dstIn = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-target');
        if (dstIn) dstIn.value = mappings[matchedKey];
        this.setMappingEditChrome(true);
      }
    } else if (this.editingMappingKey) {
      this.editingMappingKey = null;
      this.setMappingEditChrome(false);
    }

    this.renderMappings();
  }

  public async submitMappingForm(): Promise<void> {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const rawSource =
      sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-source')?.value.trim() ?? '';
    const targetName =
      sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-mapping-target')?.value.trim() ?? '';

    if (!rawSource || !targetName) {
      this.host.showToast('Please provide both a source and a target mapping name.', 'error');
      return;
    }

    const mappings = this.host.getMappings();
    if (this.editingMappingKey && this.editingMappingKey.toLowerCase() !== rawSource.toLowerCase()) {
      delete mappings[this.editingMappingKey];
    }

    mappings[rawSource] = targetName;
    await this.deps.storage.set({ mappings });
    this.resetMappingForm();
    this.host.showToast('Mapping saved!', 'success');
    this.host.renderAllViews();
  }

  // --- Drinks Form & Lookahead ---

  private setDrinkEditChrome(isEditing: boolean): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const header = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-header');
    const badge = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-badge');
    const saveBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-save');
    const cancelBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-drink-cancel');
    if (header) header.textContent = isEditing ? 'Edit Excluded Drink' : 'Add New Drink Filter';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Add Drink';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  public startEditDrink(val: string): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    this.editingDrinkVal = val;
    const inp = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-drink-name');
    if (inp) inp.value = val;
    this.setDrinkEditChrome(true);
    this.renderDrinks();
  }

  public resetDrinkForm(): void {
    this.editingDrinkVal = null;
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const inp = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-drink-name');
    if (inp) inp.value = '';
    this.setDrinkEditChrome(false);
    this.renderDrinks();
  }

  public updateDrinkLookahead(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const inp = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-drink-name');
    if (!inp) return;
    const val = inp.value.trim().toLowerCase();

    if (!val) {
      if (this.editingDrinkVal) {
        this.resetDrinkForm();
      } else {
        this.renderDrinks();
      }
      return;
    }

    const matched = this.host.getDrinks().find((d) => d.toLowerCase() === val);
    if (matched) {
      if (!this.editingDrinkVal || this.editingDrinkVal.toLowerCase() !== val) {
        this.editingDrinkVal = matched;
        this.setDrinkEditChrome(true);
      }
    } else if (this.editingDrinkVal) {
      this.editingDrinkVal = null;
      this.setDrinkEditChrome(false);
    }

    this.renderDrinks();
  }

  public async submitDrinkForm(): Promise<void> {
    const sidebarEl = this.getSidebarQueryRoot();
    const drinkName =
      sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-drink-name')?.value.trim() ?? '';
    if (!drinkName) {
      this.host.showToast('Please provide a drink name to exclude.', 'error');
      return;
    }

    let drinks = this.host.getDrinks();
    if (this.editingDrinkVal && this.editingDrinkVal !== drinkName) {
      drinks = drinks.filter((d) => d !== this.editingDrinkVal);
    } else if (!this.editingDrinkVal && drinks.includes(drinkName)) {
      this.host.showToast(`The drink '${drinkName}' is already excluded.`, 'warning');
      return;
    }

    if (!drinks.includes(drinkName)) drinks.push(drinkName);
    this.host.setDrinks(drinks);
    await this.deps.storage.set({ drinks });
    this.resetDrinkForm();
    this.host.showToast('Drink excluded!', 'success');
    this.host.renderAllViews();
  }

  // --- Trim Endings Form & Lookahead (deliberately preserves leading/trailing spaces) ---

  private setEndingEditChrome(isEditing: boolean): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const header = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-header');
    const badge = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-badge');
    const saveBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-save');
    const cancelBtn = sidebarEl.querySelector<HTMLElement>('#cronometer-sc-ending-cancel');
    if (header) header.textContent = isEditing ? 'Edit Trim Ending' : 'Add Endings To Trim';
    if (badge) badge.style.display = isEditing ? 'inline-block' : 'none';
    if (saveBtn) saveBtn.textContent = isEditing ? 'Save Changes' : 'Add Ending';
    if (cancelBtn) cancelBtn.style.display = isEditing ? 'block' : 'none';
  }

  public startEditEnding(val: string): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    this.editingEndingVal = val;
    const inp = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-ending-name');
    if (inp) inp.value = val;
    this.setEndingEditChrome(true);
    this.renderEndings();
  }

  public resetEndingForm(): void {
    this.editingEndingVal = null;
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const inp = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-ending-name');
    if (inp) inp.value = '';
    this.setEndingEditChrome(false);
    this.renderEndings();
  }

  public updateEndingLookahead(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    if (!sidebarEl) return;
    const inp = sidebarEl.querySelector<HTMLInputElement>('#cronometer-sc-ending-name');
    if (!inp) return;
    const val = inp.value.toLowerCase();

    if (!val) {
      if (this.editingEndingVal) {
        this.resetEndingForm();
      } else {
        this.renderEndings();
      }
      return;
    }

    const matched = this.host.getEndings().find((e) => e.toLowerCase() === val);
    if (matched) {
      if (!this.editingEndingVal || this.editingEndingVal.toLowerCase() !== val) {
        this.editingEndingVal = matched;
        this.setEndingEditChrome(true);
      }
    } else if (this.editingEndingVal) {
      this.editingEndingVal = null;
      this.setEndingEditChrome(false);
    }

    this.renderEndings();
  }

  public async submitEndingForm(): Promise<void> {
    // Do NOT trim: endings like ", raw" or " (raw)" intentionally include leading spaces
    const sidebarEl = this.getSidebarQueryRoot();
    const endingName =
      sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-ending-name')?.value ?? '';
    if (!endingName) {
      this.host.showToast('Please provide an ending string to trim.', 'error');
      return;
    }

    let endings = this.host.getEndings();
    if (this.editingEndingVal && this.editingEndingVal !== endingName) {
      endings = endings.filter((e) => e !== this.editingEndingVal);
    } else if (!this.editingEndingVal && endings.includes(endingName)) {
      this.host.showToast(`The ending '${endingName}' is already registered.`, 'warning');
      return;
    }

    if (!endings.includes(endingName)) endings.push(endingName);
    this.host.setEndings(endings);
    await this.deps.storage.set({ endings });
    this.resetEndingForm();
    this.host.showToast('Ending registered!', 'success');
    this.host.renderAllViews();
  }

  // --- Summary Folder, Format & Diary Export ---

  public async persistSummaryFolder(
    handle: DirectoryHandleLike | null,
    customPath?: string
  ): Promise<void> {
    if (handle) {
      this.summaryFolderHandle = handle;
      this.summaryFolderName = handle.name;
    }
    if (customPath !== undefined) {
      this.summaryFolderPath = sanitizeSummaryPath(customPath);
    } else if (!this.summaryFolderPath && handle) {
      this.summaryFolderPath = handle.name;
    } else {
      this.summaryFolderPath = sanitizeSummaryPath(this.summaryFolderPath);
    }

    await Promise.all([
      handle ? this.deps.folderStore.saveHandle(SUMMARY_FOLDER_KEY, handle) : Promise.resolve(),
      this.deps.folderStore.saveLegacySummaryFolder(handle, this.summaryFolderPath),
      this.deps.storage.set({
        summary_folder_name: this.summaryFolderName,
        summary_folder_path: this.summaryFolderPath,
      }),
    ]);

    this.updateSummaryFolderUI();
  }

  public async pickSummaryFolder(): Promise<DirectoryHandleLike | null> {
    try {
      const handle = await this.deps.folderStore.pickAndSaveFolder(SUMMARY_FOLDER_KEY, 'readwrite');
      await this.persistSummaryFolder(handle);
      this.host.showToast(`Folder selected: ${handle.name}`, 'success');
      return handle;
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        this.host.showToast(
          err instanceof Error ? err.message : 'Failed to select folder.',
          'error'
        );
      }
      return null;
    }
  }

  public toggleFolderLabelEditor(show: boolean): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const editor = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-summary-path-editor');
    const input = sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-summary-path-input');
    if (!editor || !input) return;
    editor.style.display = show ? 'flex' : 'none';
    if (show) {
      input.value = this.summaryFolderPath || this.summaryFolderName || '';
      input.focus();
      input.select();
    }
  }

  public async saveCustomFolderLabel(): Promise<void> {
    const sidebarEl = this.getSidebarQueryRoot();
    const input = sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-summary-path-input');
    const trimmed = input?.value.trim() ?? '';
    if (trimmed) {
      await this.persistSummaryFolder(this.summaryFolderHandle, trimmed);
      this.host.showToast('Folder path updated!', 'success');
    }
    this.toggleFolderLabelEditor(false);
  }

  public updateSummaryFolderUI(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const nameEl = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-summary-folder-name');
    if (!nameEl) return;
    const displayStr =
      sanitizeSummaryPath(this.summaryFolderPath) || sanitizeSummaryPath(this.summaryFolderName);
    if (displayStr) {
      nameEl.textContent = displayStr;
      nameEl.style.color = '#38bdf8';
    } else {
      nameEl.textContent = 'No folder selected';
      nameEl.style.color = '#94a3b8';
    }
  }

  public setDetailFormat(format: DetailExportFormat): void {
    this.detailFormat = format;
    void this.deps.storage.set({ detail_format: format });
    this.updateDetailFormatUI();
  }

  public updateDetailFormatUI(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const htmlBtn = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-fmt-html');
    const pdfBtn = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-fmt-pdf');
    if (!htmlBtn || !pdfBtn) return;

    const isPdf = this.detailFormat === 'pdf';
    pdfBtn.setAttribute('aria-pressed', isPdf ? 'true' : 'false');
    htmlBtn.setAttribute('aria-pressed', isPdf ? 'false' : 'true');

    if (isPdf) {
      pdfBtn.style.backgroundColor = '#3b82f6';
      pdfBtn.style.color = '#ffffff';
      htmlBtn.style.backgroundColor = 'transparent';
      htmlBtn.style.color = '#94a3b8';
    } else {
      htmlBtn.style.backgroundColor = '#3b82f6';
      htmlBtn.style.color = '#ffffff';
      pdfBtn.style.backgroundColor = 'transparent';
      pdfBtn.style.color = '#94a3b8';
    }
  }

  public async runDiarySummary(writeToFile: boolean): Promise<void> {
    const rows = scrapeDiaryRows(
      FULL_DIARY_SELECTOR,
      this.host.getMappings(),
      this.host.getEndings()
    );
    if (rows.length === 0) {
      this.host.showToast(
        'No diary entries found. Please ensure you are on the Cronometer diary page.',
        'warning'
      );
      return;
    }

    const summary = buildDiarySummary(rows, this.host.getDrinks(), scrapeMacroTargets());
    const sidebarEl = this.getSidebarQueryRoot();
    const container = sidebarEl?.querySelector<HTMLElement>(
      '#cronometer-sc-summary-result-container'
    );
    const textarea = sidebarEl?.querySelector<HTMLTextAreaElement>(
      '#cronometer-sc-summary-textarea'
    );
    if (container && textarea) {
      container.style.display = 'flex';
      textarea.value = summary.text;
    }

    await this.host.writeClipboardText(summary.text, textarea ?? undefined);
    this.host.showToast('Summary generated and copied to clipboard!', 'success', 1000);

    if (!writeToFile) return;

    try {
      const handle = await this.deps.folderStore.ensureWritableHandle(
        SUMMARY_FOLDER_KEY,
        this.summaryFolderHandle
      );
      await this.persistSummaryFolder(handle);

      const dateStr = getCronometerPageDateStr();
      const written = await this.deps.detailExporter.writeSummaryFiles({
        summaryText: summary.text,
        dateStr,
        handle,
        detailFormat: this.detailFormat,
        hooks: {
          hideOverlayForCapture: () => {
            const sb = this.host.getSidebarEl();
            const rightSb = this.host.getRightSidebarEl?.() ?? null;
            const btn = this.host.getToggleBtn();
            const styleEl = this.host.getLayoutStyleEl();
            if (sb) sb.style.display = 'none';
            if (rightSb) rightSb.style.display = 'none';
            if (btn) btn.style.display = 'none';
            if (styleEl) {
              styleEl.textContent =
                'html { width: 100% !important; margin-left: 0px !important; margin-right: 0px !important; }';
            }
          },
          restoreOverlayAfterCapture: () => {
            const sb = this.host.getSidebarEl();
            const btn = this.host.getToggleBtn();
            if (sb) sb.style.display = 'flex';
            if (btn) btn.style.display = 'flex';
            this.host.updatePinnedUI();
          },
        },
      });

      const msg = written.detailFileName
        ? `✓ Written ${written.summaryFileName} & ${written.detailFileName}!`
        : `✓ Written ${written.summaryFileName}! Opening print dialog...`;
      this.host.showToast(msg, 'success', 2500);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        this.host.showToast(
          `Write error: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    }
  }

  // --- Water Adjustment Workflow ---

  public async runWaterSummary(): Promise<void> {
    const rows = scrapeDiaryRows(
      SELECTED_DIARY_SELECTOR,
      this.host.getMappings(),
      this.host.getEndings()
    );
    if (rows.length === 0) {
      this.host.showToast(
        'No selected diary entries found. Please select rows on the Cronometer diary page.',
        'warning'
      );
      return;
    }

    const summary = buildDiarySummary(rows, this.host.getDrinks(), scrapeMacroTargets());
    this.lastCalculatedWaterWeight = summary.weightEaten;
    this.updateWaterDifferenceUI();

    const sidebarEl = this.getSidebarQueryRoot();
    const container = sidebarEl?.querySelector<HTMLElement>(
      '#cronometer-sc-water-result-container'
    );
    const textarea = sidebarEl?.querySelector<HTMLTextAreaElement>(
      '#cronometer-sc-water-textarea'
    );
    if (container && textarea) {
      container.style.display = 'flex';
      textarea.value = summary.text;

      await this.host.writeClipboardText(summary.text, textarea);
      this.host.showToast('Summary generated and copied to clipboard!', 'success', 1000, '160px');

      // Jump cursor directly into the actual finished weight input just like v1.3.0
      this.host.schedule(() => {
        this.getSidebarQueryRoot()
          ?.querySelector<HTMLInputElement>('#cronometer-sc-water-input')
          ?.focus();
      }, 50);
    }
  }

  public updateWaterDifferenceUI(): void {
    const sidebarEl = this.getSidebarQueryRoot();
    const input = sidebarEl?.querySelector<HTMLInputElement>('#cronometer-sc-water-input');
    const diffEl = sidebarEl?.querySelector<HTMLElement>('#cronometer-sc-water-diff');
    const logBtn = sidebarEl?.querySelector<HTMLButtonElement>('#cronometer-sc-btn-log-water');
    if (!input || !diffEl) return;

    const inputVal = Number.parseFloat(input.value);
    if (!Number.isFinite(inputVal)) {
      diffEl.textContent = '';
      if (logBtn) logBtn.style.display = 'none';
      return;
    }

    this.currentWaterDiff = inputVal - this.lastCalculatedWaterWeight;
    const sign = this.currentWaterDiff > 0 ? '+' : '';
    diffEl.textContent = `Difference: ${sign}${this.currentWaterDiff.toFixed(1)} g`;
    if (logBtn) {
      logBtn.style.display = this.currentWaterDiff !== 0 ? 'block' : 'none';
    }
  }

  public async logWaterAdjustment(): Promise<void> {
    const isPositive = this.currentWaterDiff > 0;
    const foodName = isPositive ? 'positive adjustment' : 'negative adjustment';
    const amount = Math.round(Math.abs(this.currentWaterDiff));
    if (amount === 0) {
      this.host.showToast('Difference rounds to 0g; nothing to log.', 'warning');
      return;
    }

    const logBtn = this.getSidebarQueryRoot()
      ?.querySelector<HTMLButtonElement>('#cronometer-sc-btn-log-water');
    const originalText = logBtn?.textContent || 'Log';
    if (logBtn) logBtn.textContent = 'Logging...';

    try {
      const usedDirect = await this.host.runAutomation({ foodName, unit: 'g' }, amount);
      if (usedDirect) {
        await this.host.maybeSoftRefreshAfterDirect();
      }
      this.host.showToast(`Logged ${foodName}!`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.host.showToast(`Failed to log ${foodName}: ${msg}`, 'error');
    } finally {
      if (logBtn) logBtn.textContent = originalText;
    }
  }
}
