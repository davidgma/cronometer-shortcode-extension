// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP Cloud File Open/Save Picker Modal backed by Clockie H2 Bridge v1.7
 * (H2_LIST_FOLDER_REQ / H2_CREATE_FOLDER_REQ), supporting drive switching,
 * breadcrumb browsing, inline folder creation, JSON filtering, and overwrite confirmation.
 * Docs:
 * - DOM Elements: https://developer.mozilla.org/en-US/docs/Web/API/Document/createElement
 * - KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 */

import {
  CloudDriveProvider,
  ensureJsonFileName,
  extractParentFolderPath,
  formatCloudDriveLabel,
  H2CreateFolderResult,
  H2FileEntry,
  H2FolderEntry,
  H2ListFolderResult,
  joinCloudPath,
} from '../infrastructure/h2BridgeClient.ts';
import { escapeHtml } from '../shared/validation.ts';
import { formatConfigExportFileName } from '../shared/version.ts';
import {
  capturePreviouslyFocusedElement,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  restoreFocusSafely,
} from './modalShared.ts';
import { ThemeMode } from './types.ts';

export type CloudFileModalMode = 'open' | 'save' | 'pick-folder';

export interface CloudFileSelection {
  provider: CloudDriveProvider;
  relativePath: string;
  fileId?: string;
  folderId?: string;
  existingRevision?: string | null;
}

export interface CloudFileModalOptions {
  mode: CloudFileModalMode;
  title?: string;
  theme: ThemeMode;
  connectedDrives: CloudDriveProvider[];
  initialProvider: CloudDriveProvider;
  initialFolderPath: string;
  initialFolderId?: string;
  initialFileName: string;
  listFolder(
    provider: CloudDriveProvider,
    basePath: string,
    baseFolderId?: string
  ): Promise<H2ListFolderResult>;
  createFolder(provider: CloudDriveProvider, relativePath: string): Promise<H2CreateFolderResult>;
}

export interface CloudFileModalPort {
  open(options: CloudFileModalOptions): Promise<CloudFileSelection | null>;
  setTheme(theme: ThemeMode): void;
  isOpen(): boolean;
  dispose(): void;
}

interface ModalPalette {
  surface: string;
  headerBg: string;
  subtleBg: string;
  hoverBg: string;
  selectedBg: string;
  border: string;
  textPrimary: string;
  textMuted: string;
  accentGreen: string;
  accentBlue: string;
  accentRed: string;
}

const LIGHT_MODAL: ModalPalette = {
  surface: '#ffffff',
  headerBg: '#f8fafc',
  subtleBg: '#f1f5f9',
  hoverBg: '#f8fafc',
  selectedBg: '#dbeafe',
  border: '#cbd5e1',
  textPrimary: '#0f172a',
  textMuted: '#475569',
  accentGreen: '#16a34a',
  accentBlue: '#2563eb',
  accentRed: '#dc2626',
};

const DARK_MODAL: ModalPalette = {
  surface: '#0f172a',
  headerBg: '#0b1120',
  subtleBg: '#1e293b',
  hoverBg: '#1e293b',
  selectedBg: '#1d4ed8',
  border: '#334155',
  textPrimary: '#f8fafc',
  textMuted: '#94a3b8',
  accentGreen: '#4caf50',
  accentBlue: '#3b82f6',
  accentRed: '#ef4444',
};

function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatModifiedDate(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

export class CloudFileModal implements CloudFileModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private resolver: ((value: CloudFileSelection | null) => void) | null = null;
  private options: CloudFileModalOptions | null = null;

  private provider: CloudDriveProvider = 'pcloud';
  private currentPath = '';
  private currentFolderId: string | undefined = undefined;
  private folders: H2FolderEntry[] = [];
  private files: H2FileEntry[] = [];
  private loading = false;
  private errorText: string | null = null;
  private infoText: string | null = null;
  private jsonOnly = true;
  private fileNameInput = '';
  private selectedFile: H2FileEntry | null = null;
  private showNewFolderRow = false;
  private newFolderName = '';
  private creatingFolder = false;
  private pendingOverwrite: CloudFileSelection | null = null;
  private loadToken = 0;
  private openSessionId = 0;
  private visibleFiles: H2FileEntry[] = [];
  private previouslyFocusedEl: HTMLElement | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;

  public isOpen(): boolean {
    return this.overlayEl !== null;
  }

  public setTheme(theme: ThemeMode): void {
    if (!this.options) return;
    if (this.options.theme === theme) return;
    this.options = { ...this.options, theme };
    if (this.overlayEl) {
      this.render();
    }
  }

  public open(options: CloudFileModalOptions): Promise<CloudFileSelection | null> {
    if (options.connectedDrives.length === 0) {
      this.closeWithResult(null);
      return Promise.resolve(null);
    }

    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.closeWithResult(null, false);
    this.previouslyFocusedEl = prevFocus;
    this.openSessionId += 1;
    this.options = { ...options };
    this.provider = options.connectedDrives.includes(options.initialProvider)
      ? options.initialProvider
      : options.connectedDrives[0];
    this.currentPath = options.initialFolderPath || '';
    this.currentFolderId = options.initialFolderId || undefined;
    this.folders = [];
    this.files = [];
    this.visibleFiles = [];
    this.loading = true;
    this.errorText = null;
    this.infoText = null;
    this.jsonOnly = true;
    this.fileNameInput = options.initialFileName || formatConfigExportFileName();
    this.selectedFile = null;
    this.showNewFolderRow = false;
    this.newFolderName = '';
    this.creatingFolder = false;
    this.pendingOverwrite = null;

    return new Promise<CloudFileSelection | null>((resolve) => {
      this.resolver = resolve;
      this.mountOverlay();
      this.render();
      void this.loadDirectory(this.currentPath, this.currentFolderId, true);
    });
  }

  public dispose(): void {
    this.closeWithResult(null, false);
  }

  private closeWithResult(result: CloudFileSelection | null, restoreFocus = true): void {
    this.openSessionId += 1;
    this.loadToken += 1;
    if (this.keydownHandler) {
      document.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    this.overlayEl?.remove();
    this.overlayEl = null;
    this.options = null;
    this.visibleFiles = [];
    const prevFocus = this.previouslyFocusedEl;
    this.previouslyFocusedEl = null;
    if (restoreFocus) {
      restoreFocusSafely(prevFocus);
    }
    const resolve = this.resolver;
    this.resolver = null;
    resolve?.(result);
  }

  private mountOverlay(): void {
    const overlay = document.createElement('div');
    overlay.id = 'cronometer-h2-file-modal-overlay';
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      backgroundColor: 'rgba(15, 23, 42, 0.56)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
      zIndex: String(MODAL_Z_INDEX.cloudFile),
      fontFamily: MODAL_SYSTEM_FONT_STACK,
      boxSizing: 'border-box',
    });

    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) {
        this.closeWithResult(null);
      }
    });

    this.keydownHandler = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeWithResult(null);
      }
    };
    document.addEventListener('keydown', this.keydownHandler, true);

    document.body.appendChild(overlay);
    this.overlayEl = overlay;
  }

  private async loadDirectory(
    path: string,
    folderId?: string,
    fallbackToRootOnError = false
  ): Promise<void> {
    if (!this.options) return;
    const token = ++this.loadToken;
    this.loading = true;
    this.errorText = null;
    this.pendingOverwrite = null;
    this.selectedFile = null;
    this.render();

    try {
      const listing = await this.options.listFolder(this.provider, path, folderId);
      if (token !== this.loadToken || !this.options) return;
      this.currentPath = listing.basePath;
      this.currentFolderId = listing.baseFolderId;
      this.folders = listing.folders;
      this.files = listing.files;
      this.loading = false;

      // In open mode, pre-select the remembered file if it exists in this folder
      if (this.options.mode === 'open' && this.fileNameInput) {
        const targetLower = this.fileNameInput.toLowerCase();
        const match = this.files.find((f) => f.name.toLowerCase() === targetLower);
        if (match) this.selectedFile = match;
      }

      this.render();
    } catch (err) {
      if (token !== this.loadToken || !this.options) return;
      if (fallbackToRootOnError && path !== '') {
        this.infoText = `Saved folder "${path}" was not found on ${formatCloudDriveLabel(this.provider)}; opened drive root instead.`;
        this.currentPath = '';
        this.currentFolderId = undefined;
        await this.loadDirectory('', undefined, false);
        return;
      }
      this.loading = false;
      this.folders = [];
      this.files = [];
      this.errorText = err instanceof Error ? err.message : 'Failed to list cloud folder.';
      this.render();
    }
  }

  private getVisibleFiles(): H2FileEntry[] {
    if (!this.jsonOnly) return this.files;
    return this.files.filter((f) => f.name.toLowerCase().endsWith('.json'));
  }

  private handleSubmitSave(confirmedOverwrite = false): void {
    if (!this.options || this.loading) return;
    this.errorText = null;

    let normalizedName: string;
    let targetPath: string;
    try {
      normalizedName = ensureJsonFileName(this.fileNameInput);
      targetPath = joinCloudPath(this.currentPath, normalizedName);
    } catch (err) {
      this.errorText = err instanceof Error ? err.message : 'Invalid file name.';
      this.render();
      return;
    }

    const existing = this.files.find((f) => f.name.toLowerCase() === normalizedName.toLowerCase());
    if (existing && !confirmedOverwrite) {
      this.pendingOverwrite = {
        provider: this.provider,
        relativePath: targetPath,
        fileId: existing.fileId,
        existingRevision: existing.revision ?? null,
      };
      this.render();
      return;
    }

    this.closeWithResult({
      provider: this.provider,
      relativePath: targetPath,
      fileId: existing?.fileId,
      existingRevision: existing?.revision ?? null,
    });
  }

  private handleSubmitOpen(file: H2FileEntry | null = this.selectedFile): void {
    if (!this.options || this.loading || !file) return;
    this.closeWithResult({
      provider: this.provider,
      relativePath: file.relativePath,
      fileId: file.fileId,
      existingRevision: file.revision ?? null,
    });
  }

  private handleSubmitPickFolder(): void {
    if (!this.options || this.loading) return;
    this.closeWithResult({
      provider: this.provider,
      relativePath: this.currentPath,
      folderId: this.currentFolderId,
    });
  }

  private async handleCreateFolder(): Promise<void> {
    if (!this.options || this.creatingFolder) return;
    const rawName = this.newFolderName.trim();
    if (!rawName) {
      this.errorText = 'Enter a folder name to create.';
      this.render();
      return;
    }

    let folderPath: string;
    try {
      folderPath = joinCloudPath(this.currentPath, rawName);
    } catch (err) {
      this.errorText = err instanceof Error ? err.message : 'Invalid folder name.';
      this.render();
      return;
    }

    const sessionId = this.openSessionId;
    this.creatingFolder = true;
    this.errorText = null;
    this.render();

    try {
      const created = await this.options.createFolder(this.provider, folderPath);
      if (sessionId !== this.openSessionId || !this.overlayEl || !this.options) return;
      this.creatingFolder = false;
      this.showNewFolderRow = false;
      this.newFolderName = '';
      this.infoText = `Created folder "${created.folderName}".`;
      await this.loadDirectory(created.relativePath, created.folderId, false);
    } catch (err) {
      if (sessionId !== this.openSessionId || !this.overlayEl) return;
      this.creatingFolder = false;
      this.errorText = err instanceof Error ? err.message : 'Failed to create cloud folder.';
      this.render();
    }
  }

  private render(): void {
    if (!this.overlayEl || !this.options) return;
    const opts = this.options;
    const palette = opts.theme === 'light' ? LIGHT_MODAL : DARK_MODAL;
    const isSave = opts.mode === 'save';
    const isPickFolder = opts.mode === 'pick-folder';
    const canCreateFolder = isSave || isPickFolder;
    const title =
      opts.title ||
      (isPickFolder
        ? `Choose ${formatCloudDriveLabel(this.provider)} Folder`
        : isSave
          ? 'Export Preferences JSON to Cloud Drive'
          : 'Import Preferences JSON from Cloud Drive');

    const driveButtonsHtml = opts.connectedDrives
      .map((drv) => {
        const active = drv === this.provider;
        return `
          <button type="button" data-h2-drive="${drv}" aria-pressed="${active ? 'true' : 'false'}" style="
            padding: 5px 11px;
            border-radius: 6px;
            border: 1px solid ${active ? palette.accentBlue : palette.border};
            background: ${active ? palette.accentBlue : palette.surface};
            color: ${active ? '#ffffff' : palette.textPrimary};
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
          ">${escapeHtml(formatCloudDriveLabel(drv))}</button>
        `;
      })
      .join('');

    const pathSegments = this.currentPath ? this.currentPath.split('/').filter(Boolean) : [];
    const breadcrumbsHtml = [
      `<button type="button" data-h2-crumb="" style="background: transparent; border: none; padding: 2px 4px; color: ${pathSegments.length === 0 ? palette.textPrimary : palette.accentBlue}; font-size: 12px; font-weight: 600; cursor: pointer;">Root</button>`,
      ...pathSegments.map((seg, idx) => {
        const crumbPath = pathSegments.slice(0, idx + 1).join('/');
        const isLast = idx === pathSegments.length - 1;
        return `
          <span style="color: ${palette.textMuted}; font-size: 12px;">/</span>
          <button type="button" data-h2-crumb="${escapeHtml(crumbPath)}" style="background: transparent; border: none; padding: 2px 4px; color: ${isLast ? palette.textPrimary : palette.accentBlue}; font-size: 12px; font-weight: ${isLast ? '600' : '500'}; cursor: pointer;">${escapeHtml(seg)}</button>
        `;
      }),
    ].join('');

    const visibleFiles = isPickFolder ? [] : this.getVisibleFiles();
    this.visibleFiles = visibleFiles;
    const listBodyHtml = this.loading
      ? `<div style="padding: 28px 16px; text-align: center; color: ${palette.textMuted}; font-size: 12px;">Loading ${escapeHtml(formatCloudDriveLabel(this.provider))} folder...</div>`
      : this.folders.length === 0 && visibleFiles.length === 0
        ? `<div style="padding: 28px 16px; text-align: center; color: ${palette.textMuted}; font-size: 12px;">${
            isPickFolder
              ? 'No subfolders here — click "Select this folder" to use this location.'
              : this.files.length > 0 && this.jsonOnly
                ? 'No .json files in this folder. Uncheck "Show .json files only" to see all files.'
                : 'This folder is empty.'
          }</div>`
        : [
            ...this.folders.map(
              (folder, idx) => `
                <button type="button" data-h2-folder-idx="${idx}" style="
                  width: 100%;
                  display: flex;
                  align-items: center;
                  justify-content: space-between;
                  gap: 10px;
                  padding: 8px 12px;
                  background: transparent;
                  border: none;
                  border-bottom: 1px solid ${palette.border};
                  color: ${palette.textPrimary};
                  font-size: 12px;
                  text-align: left;
                  cursor: pointer;
                ">
                  <span style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${palette.accentBlue}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>
                    <span style="font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(folder.name)}</span>
                  </span>
                  <span style="font-size: 11px; color: ${palette.textMuted}; flex-shrink: 0;">Folder</span>
                </button>
              `
            ),
            ...visibleFiles.map((file, idx) => {
              const isSelected = this.selectedFile?.relativePath === file.relativePath;
              const metaParts = [formatFileSize(file.sizeBytes), formatModifiedDate(file.modifiedMs)].filter(Boolean);
              return `
                <button type="button" data-h2-file-idx="${idx}" style="
                  width: 100%;
                  display: flex;
                  align-items: center;
                  justify-content: space-between;
                  gap: 10px;
                  padding: 8px 12px;
                  background: ${isSelected ? palette.selectedBg : 'transparent'};
                  border: none;
                  border-bottom: 1px solid ${palette.border};
                  color: ${isSelected && opts.theme === 'dark' ? '#ffffff' : palette.textPrimary};
                  font-size: 12px;
                  text-align: left;
                  cursor: pointer;
                ">
                  <span style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${palette.accentGreen}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                    <span style="font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(file.name)}</span>
                  </span>
                  <span style="font-size: 11px; color: ${isSelected && opts.theme === 'dark' ? '#e2e8f0' : palette.textMuted}; flex-shrink: 0;">${escapeHtml(metaParts.join(' · '))}</span>
                </button>
              `;
            }),
          ].join('');

    const newFolderRowHtml =
      canCreateFolder && this.showNewFolderRow
        ? `
          <div style="padding: 8px 14px; background: ${palette.subtleBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <input id="h2-modal-new-folder-input" type="text" value="${escapeHtml(this.newFolderName)}" placeholder="New folder name" style="flex: 1 1 180px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 8px; font-size: 12px;" />
            <button type="button" id="h2-modal-new-folder-create" ${this.creatingFolder ? 'disabled' : ''} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 5px; padding: 5px 11px; font-size: 12px; font-weight: 600; cursor: pointer;">${this.creatingFolder ? 'Creating...' : 'Create'}</button>
            <button type="button" id="h2-modal-new-folder-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 10px; font-size: 12px; cursor: pointer;">Cancel</button>
          </div>
        `
        : '';

    const overwriteBannerHtml = this.pendingOverwrite
      ? `
        <div role="alert" style="padding: 10px 14px; background: rgba(220, 38, 38, 0.09); border-top: 1px solid rgba(220, 38, 38, 0.35); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <span style="font-size: 12px; color: ${palette.accentRed}; font-weight: 500;">
            "${escapeHtml(this.pendingOverwrite.relativePath.split('/').pop() || '')}" already exists in this folder. Overwrite it?
          </span>
          <div style="display: flex; gap: 8px;">
            <button type="button" id="h2-modal-overwrite-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 10px; font-size: 12px; cursor: pointer;">Cancel</button>
            <button type="button" id="h2-modal-overwrite-confirm" style="background: ${palette.accentRed}; color: #ffffff; border: none; border-radius: 5px; padding: 4px 12px; font-size: 12px; font-weight: 600; cursor: pointer;">Overwrite</button>
          </div>
        </div>
      `
      : '';

    const folderDisplayLabel = this.currentPath
      ? `${formatCloudDriveLabel(this.provider)} / ${this.currentPath}`
      : `${formatCloudDriveLabel(this.provider)} root`;

    const footerHtml = isPickFolder
      ? `
        <div style="padding: 12px 14px; background: ${palette.headerBg}; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="font-size: 12px; color: ${palette.textMuted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 220px;">
            Folder: <strong style="color: ${palette.textPrimary};">${escapeHtml(folderDisplayLabel)}</strong>${
              this.currentFolderId
                ? ` <span style="font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px;">(${escapeHtml(this.currentFolderId)})</span>`
                : ''
            }
          </div>
          <div style="display: flex; gap: 8px; flex-shrink: 0;">
            <button type="button" id="h2-modal-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>
            <button type="button" id="h2-modal-confirm" ${this.loading ? 'disabled' : ''} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${this.loading ? 'not-allowed' : 'pointer'}; opacity: ${this.loading ? '0.6' : '1'};">Select this folder</button>
          </div>
        </div>
      `
      : isSave
        ? `
          <div style="padding: 12px 14px; background: ${palette.headerBg}; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <label style="display: flex; align-items: center; gap: 8px; flex: 1 1 240px; min-width: 180px; font-size: 12px; font-weight: 600; color: ${palette.textMuted};">
              File name
              <input id="h2-modal-filename" type="text" value="${escapeHtml(this.fileNameInput)}" placeholder="${escapeHtml(formatConfigExportFileName())}" style="flex: 1; min-width: 120px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 8px; font-size: 12px; font-family: 'JetBrains Mono', ui-monospace, monospace;" />
            </label>
            <div style="display: flex; gap: 8px; flex-shrink: 0;">
              <button type="button" id="h2-modal-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>
              <button type="button" id="h2-modal-confirm" ${this.loading ? 'disabled' : ''} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${this.loading ? 'not-allowed' : 'pointer'}; opacity: ${this.loading ? '0.6' : '1'};">Export JSON</button>
            </div>
          </div>
        `
        : `
          <div style="padding: 12px 14px; background: ${palette.headerBg}; border-top: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
            <div style="font-size: 12px; color: ${palette.textMuted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 200px;">
              ${
                this.selectedFile
                  ? `Selected: <strong style="color: ${palette.textPrimary}; font-family: 'JetBrains Mono', ui-monospace, monospace;">${escapeHtml(this.selectedFile.name)}</strong>`
                  : 'Select a .json file above to import.'
              }
            </div>
            <div style="display: flex; gap: 8px; flex-shrink: 0;">
              <button type="button" id="h2-modal-cancel" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>
              <button type="button" id="h2-modal-confirm" ${!this.selectedFile || this.loading ? 'disabled' : ''} style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: ${!this.selectedFile || this.loading ? 'not-allowed' : 'pointer'}; opacity: ${!this.selectedFile || this.loading ? '0.55' : '1'};">Import JSON</button>
            </div>
          </div>
        `;

    this.overlayEl.innerHTML = `
      <div role="dialog" aria-modal="true" aria-labelledby="h2-modal-title" style="
        width: 100%;
        max-width: 640px;
        max-height: 82vh;
        background: ${palette.surface};
        color: ${palette.textPrimary};
        border: 1px solid ${palette.border};
        border-radius: 10px;
        box-shadow: 0 20px 50px rgba(15, 23, 42, 0.35);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      ">
        <div style="padding: 12px 14px; background: ${palette.headerBg}; border-bottom: 1px solid ${palette.border}; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
          <div id="h2-modal-title" style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(title)}</div>
          <button type="button" id="h2-modal-close-x" aria-label="Close" style="background: transparent; border: none; color: ${palette.textMuted}; font-size: 18px; line-height: 1; padding: 2px 6px; cursor: pointer;">&times;</button>
        </div>

        <div style="padding: 8px 14px; background: ${palette.headerBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
            ${driveButtonsHtml}
          </div>
          ${
            isPickFolder
              ? `<span style="font-size: 11px; color: ${palette.textMuted};">Open a folder to navigate, then click Select this folder</span>`
              : `<label style="display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: ${palette.textMuted}; cursor: pointer;">
                  <input type="checkbox" id="h2-modal-json-only" ${this.jsonOnly ? 'checked' : ''} style="margin: 0; accent-color: ${palette.accentBlue};" />
                  Show .json files only
                </label>`
          }
        </div>

        <div style="padding: 7px 14px; background: ${palette.subtleBg}; border-bottom: 1px solid ${palette.border}; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 3px; min-width: 0; flex: 1;">
            <button type="button" id="h2-modal-up" ${!this.currentPath || this.loading ? 'disabled' : ''} style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 600; margin-right: 6px; cursor: ${!this.currentPath || this.loading ? 'not-allowed' : 'pointer'}; opacity: ${!this.currentPath || this.loading ? '0.5' : '1'};">Up</button>
            ${breadcrumbsHtml}
          </div>
          <div style="display: flex; gap: 6px; flex-shrink: 0;">
            ${
              canCreateFolder
                ? `<button type="button" id="h2-modal-new-folder-btn" style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 9px; font-size: 11px; font-weight: 500; cursor: pointer;">New Folder</button>`
                : ''
            }
            <button type="button" id="h2-modal-refresh" ${this.loading ? 'disabled' : ''} style="background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 4px 9px; font-size: 11px; font-weight: 500; cursor: ${this.loading ? 'not-allowed' : 'pointer'};">Refresh</button>
          </div>
        </div>

        ${newFolderRowHtml}

        ${
          this.infoText
            ? `<div role="status" aria-live="polite" style="padding: 7px 14px; font-size: 11.5px; color: ${palette.accentBlue}; background: rgba(37, 99, 235, 0.08); border-bottom: 1px solid ${palette.border};">${escapeHtml(this.infoText)}</div>`
            : ''
        }

        ${
          this.errorText
            ? `<div role="alert" style="padding: 7px 14px; font-size: 11.5px; color: ${palette.accentRed}; background: rgba(220, 38, 38, 0.08); border-bottom: 1px solid rgba(220, 38, 38, 0.3);">${escapeHtml(this.errorText)}</div>`
            : ''
        }

        <div id="h2-modal-list-body" style="flex: 1; min-height: 220px; max-height: 360px; overflow-y: auto; background: ${palette.surface};">
          ${listBodyHtml}
        </div>

        ${overwriteBannerHtml}
        ${footerHtml}
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    const root = this.overlayEl;
    if (!root || !this.options) return;

    root.querySelector('#h2-modal-close-x')?.addEventListener('click', () => {
      this.closeWithResult(null);
    });
    root.querySelector('#h2-modal-cancel')?.addEventListener('click', () => {
      this.closeWithResult(null);
    });

    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-h2-drive]'))) {
      btn.addEventListener('click', () => {
        const drv = btn.dataset.h2Drive as CloudDriveProvider | undefined;
        if (!drv || drv === this.provider) return;
        this.provider = drv;
        this.currentPath = '';
        this.currentFolderId = undefined;
        this.infoText = null;
        void this.loadDirectory('', undefined, false);
      });
    }

    root.querySelector<HTMLInputElement>('#h2-modal-json-only')?.addEventListener('change', (ev) => {
      this.jsonOnly = (ev.target as HTMLInputElement).checked;
      this.render();
    });

    root.querySelector('#h2-modal-up')?.addEventListener('click', () => {
      if (!this.currentPath) return;
      const parent = extractParentFolderPath(this.currentPath);
      this.infoText = null;
      void this.loadDirectory(parent, undefined, false);
    });

    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-h2-crumb]'))) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.h2Crumb ?? '';
        if (target === this.currentPath) return;
        this.infoText = null;
        void this.loadDirectory(target, undefined, false);
      });
    }

    root.querySelector('#h2-modal-refresh')?.addEventListener('click', () => {
      this.infoText = null;
      void this.loadDirectory(this.currentPath, this.currentFolderId, false);
    });

    root.querySelector('#h2-modal-new-folder-btn')?.addEventListener('click', () => {
      this.showNewFolderRow = !this.showNewFolderRow;
      this.newFolderName = '';
      this.errorText = null;
      this.render();
      root.querySelector<HTMLInputElement>('#h2-modal-new-folder-input')?.focus();
    });

    const newFolderInput = root.querySelector<HTMLInputElement>('#h2-modal-new-folder-input');
    newFolderInput?.addEventListener('input', () => {
      this.newFolderName = newFolderInput.value;
    });
    newFolderInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void this.handleCreateFolder();
      }
    });
    root.querySelector('#h2-modal-new-folder-create')?.addEventListener('click', () => {
      void this.handleCreateFolder();
    });
    root.querySelector('#h2-modal-new-folder-cancel')?.addEventListener('click', () => {
      this.showNewFolderRow = false;
      this.newFolderName = '';
      this.render();
    });

    const listBody = root.querySelector<HTMLElement>('#h2-modal-list-body');
    listBody?.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const folderBtn = target?.closest<HTMLButtonElement>('[data-h2-folder-idx]');
      if (folderBtn) {
        const idx = Number.parseInt(folderBtn.dataset.h2FolderIdx ?? '', 10);
        const folder = this.folders[idx];
        if (!folder) return;
        this.infoText = null;
        void this.loadDirectory(folder.relativePath, folder.folderId, false);
        return;
      }

      const fileBtn = target?.closest<HTMLButtonElement>('[data-h2-file-idx]');
      if (fileBtn) {
        const idx = Number.parseInt(fileBtn.dataset.h2FileIdx ?? '', 10);
        const file = this.visibleFiles[idx];
        if (!file) return;
        this.selectedFile = file;
        this.pendingOverwrite = null;
        if (this.options?.mode === 'save') {
          this.fileNameInput = file.name;
        }
        this.render();
      }
    });

    listBody?.addEventListener('dblclick', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const fileBtn = target?.closest<HTMLButtonElement>('[data-h2-file-idx]');
      if (!fileBtn || this.options?.mode !== 'open') return;
      const idx = Number.parseInt(fileBtn.dataset.h2FileIdx ?? '', 10);
      const file = this.visibleFiles[idx];
      if (!file) return;
      this.handleSubmitOpen(file);
    });

    const fileNameEl = root.querySelector<HTMLInputElement>('#h2-modal-filename');
    fileNameEl?.addEventListener('input', () => {
      this.fileNameInput = fileNameEl.value;
      this.pendingOverwrite = null;
    });
    fileNameEl?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        this.handleSubmitSave(false);
      }
    });

    root.querySelector('#h2-modal-overwrite-cancel')?.addEventListener('click', () => {
      this.pendingOverwrite = null;
      this.render();
    });
    root.querySelector('#h2-modal-overwrite-confirm')?.addEventListener('click', () => {
      this.handleSubmitSave(true);
    });

    root.querySelector('#h2-modal-confirm')?.addEventListener('click', () => {
      if (this.options?.mode === 'pick-folder') {
        this.handleSubmitPickFolder();
      } else if (this.options?.mode === 'save') {
        this.handleSubmitSave(false);
      } else {
        this.handleSubmitOpen();
      }
    });
  }
}
