// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP coordinator managing Clockie H2 Bridge cloud connectivity, folder
 * browsing, Google Sheets export, user preference persistence, unified JSON
 * backup/restore (local & cloud), and individual config-section JSON sync.
 * Docs:
 * - File System Access API: https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker
 * - Chrome Runtime Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
 */

import {
  buildGoogleSheetsCreateUrl,
  CloudDriveProvider,
  createDisconnectedH2Status,
  DEFAULT_CLOUD_PREFS_PATH,
  formatCloudDriveLabel,
  GOOGLE_SHEET_MIME_TYPE,
  H2BridgeStatusSnapshot,
  H2CreateFolderResult,
  H2ListFolderResult,
  isValidGoogleDriveFolderId,
  joinCloudPath,
  normalizeCloudFolderPath,
  normalizeCloudRelativePath,
  splitCloudFilePath,
  uint8ToBase64,
  XLSX_MIME_TYPE,
} from '../../infrastructure/h2BridgeClient.ts';
import {
  H2BridgeCreateFolderResponse,
  H2BridgeListFolderResponse,
  H2BridgeReadResponse,
  H2BridgeSaveResponse,
  H2BridgeStatusResponse,
  MessageBusPort,
  OpenTabUrlResponse,
} from '../../infrastructure/messageBus.ts';
import { StorageRepositoryPort } from '../../infrastructure/storageRepository.ts';
import { getShowSaveFilePicker } from '../../shared/chromeEnv.ts';
import { H2BridgeError, ValidationError } from '../../shared/errors.ts';
import { mergeUniqueExclusions } from '../../shared/exclusions.ts';
import { validateStringArray, validateStringMap } from '../../shared/validation.ts';
import { formatConfigExportFileName } from '../../shared/version.ts';
import { CronometerApiProfiles } from '../apiProfiles.ts';
import { CloudFileModalPort } from '../cloudFileModal.ts';
import { validateShortcodesMap } from '../configTransfer.ts';
import { CronometerDirectClientPort } from '../directApiClient.ts';
import {
  CreateGoogleSheetRequest,
  CreateGoogleSheetResult,
} from '../nutrientSpreadsheetExporter.ts';
import {
  buildUnifiedPreferencesExport,
  parseUnifiedPreferencesImport,
} from '../preferencesSchema.ts';
import { PreferencesViewPort } from '../preferencesView.ts';
import {
  ConfigSectionKey,
  MappingsMap,
  ShortcodesMap,
  ToastTone,
  UserPreferences,
} from '../types.ts';

export interface CloudTargetState {
  cloudDriveProvider: CloudDriveProvider | '';
  cloudPrefsPath: string;
  cloudExportProvider: CloudDriveProvider | '';
  cloudExportPath: string;
  cloudImportProvider: CloudDriveProvider | '';
  cloudImportPath: string;
  googleSheetsExportFolderPath: string;
  googleSheetsExportFolderId: string;
}

export interface SidebarConfigSnapshot {
  apiProfiles: CronometerApiProfiles;
  shortcodes: ShortcodesMap;
  mappings: MappingsMap;
  drinks: string[];
  endings: string[];
  exclusions: string[];
}

export interface CloudPrefsCoordinatorDeps {
  storage: StorageRepositoryPort;
  messageBus: MessageBusPort;
  cloudFileModal: CloudFileModalPort;
  preferencesView: PreferencesViewPort;
  directClient: CronometerDirectClientPort;
}

export interface CloudPrefsHost {
  getH2Status(): H2BridgeStatusSnapshot;
  setH2Status(status: H2BridgeStatusSnapshot): void;
  getLocalExtensionOrigin(): string | null;
  getEffectiveCloudDriveState(): { canUseCloudDrive: boolean; effectiveUseCloudDrive: boolean };
  resolveSelectedCloudProvider(preferred?: CloudDriveProvider | ''): CloudDriveProvider | '';
  getCurrentUserPreferences(): UserPreferences;
  getCloudTargetState(): CloudTargetState;
  setCloudTargetState(patch: Partial<CloudTargetState>): void;
  getConfigData(): SidebarConfigSnapshot;
  applySavedPreferences(
    nextPrefs: UserPreferences,
    safePath: string,
    canUseCloudDrive: boolean
  ): Record<string, unknown>;
  applyImportedSnapshot(
    snapshot: SidebarConfigSnapshot & { preferences: UserPreferences },
    preserveCloudTarget?: { provider: CloudDriveProvider; path: string }
  ): Record<string, unknown>;
  setConfigSection(section: ConfigSectionKey, value: unknown): void;
  invalidateAndRecomputeNutrients(): void;
  updatePinnedUI(): void;
  renderAllViews(): void;
  renderPreferencesView(): void;
  showToast(message: string, tone?: ToastTone, duration?: number, bottomOffset?: string): void;
}

/**
 * Validates a `webViewLink` returned by Clockie H2 Bridge before opening it in a
 * browser tab, requiring `https:` and a `google.com` host (or falling back to a
 * canonical Google Sheets URL when a valid `fileId` is provided).
 */
export function sanitizeGoogleSheetsWebViewLink(
  rawUrl: string | undefined,
  fileId?: string
): string {
  const candidate = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      const host = parsed.hostname.toLowerCase();
      if (
        parsed.protocol === 'https:' &&
        (host === 'google.com' || host.endsWith('.google.com'))
      ) {
        return parsed.toString();
      }
    } catch {
      // Fall through to safe fileId URL fallback
    }
  }
  const cleanId = typeof fileId === 'string' ? fileId.trim() : '';
  return cleanId
    ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanId)}/edit`
    : '';
}

/**
 * Coordinates H2 Bridge cloud drives, Google Sheets conversion/fallback,
 * user preference persistence, and local/cloud JSON backup & restore.
 */
export class CloudPrefsCoordinator {
  private readonly deps: CloudPrefsCoordinatorDeps;
  private readonly host: CloudPrefsHost;

  private cloudSyncBusy = false;
  private lastCloudSyncNote: string | null = null;

  constructor(deps: CloudPrefsCoordinatorDeps, host: CloudPrefsHost) {
    this.deps = deps;
    this.host = host;
  }

  public isCloudSyncBusy(): boolean {
    return this.cloudSyncBusy;
  }

  public getLastCloudSyncNote(): string | null {
    return this.lastCloudSyncNote;
  }

  public getLastCloudTargetLabel(): string | null {
    const cloud = this.host.getCloudTargetState();
    const h2Status = this.host.getH2Status();
    const parts: string[] = [];
    if (cloud.cloudExportProvider && cloud.cloudExportPath) {
      parts.push(
        `Last export: ${formatCloudDriveLabel(cloud.cloudExportProvider)} / ${cloud.cloudExportPath}`
      );
    }
    if (cloud.cloudImportProvider && cloud.cloudImportPath) {
      parts.push(
        `Last import: ${formatCloudDriveLabel(cloud.cloudImportProvider)} / ${cloud.cloudImportPath}`
      );
    }
    if (parts.length > 0) return parts.join('  •  ');
    if (h2Status.connected && h2Status.connectedCloudDrives.length > 0) {
      const defaultDrive = this.host.resolveSelectedCloudProvider();
      if (defaultDrive) {
        return `Default cloud location: ${formatCloudDriveLabel(defaultDrive)} / ${cloud.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH}`;
      }
    }
    return null;
  }

  public async refreshH2BridgeStatus(forceReconnect = false): Promise<void> {
    const localOrigin = this.host.getLocalExtensionOrigin();
    this.host.setH2Status({
      ...this.host.getH2Status(),
      checking: true,
      extensionOrigin: localOrigin,
    });
    this.host.renderPreferencesView();

    let nextStatus: H2BridgeStatusSnapshot;
    try {
      const response = await this.deps.messageBus.sendRuntimeMessage<H2BridgeStatusResponse>({
        action: 'h2_bridge_status',
        forceReconnect,
      });
      if (response?.success && response.status) {
        nextStatus = {
          ...response.status,
          checking: false,
          extensionOrigin: response.status.extensionOrigin ?? localOrigin,
        };
      } else {
        nextStatus = createDisconnectedH2Status(
          localOrigin,
          'UNREACHABLE',
          response?.error ?? 'Clockie H2 Bridge did not respond.'
        );
      }
    } catch (err) {
      nextStatus = createDisconnectedH2Status(
        localOrigin,
        'UNREACHABLE',
        err instanceof Error ? err.message : String(err)
      );
    }

    this.host.setH2Status(nextStatus);

    if (nextStatus.connected && nextStatus.connectedCloudDrives.length > 0) {
      const selected = this.host.resolveSelectedCloudProvider();
      const currentProvider = this.host.getCloudTargetState().cloudDriveProvider;
      if (selected && selected !== currentProvider) {
        this.host.setCloudTargetState({ cloudDriveProvider: selected });
        void this.deps.storage.set({ sc_cloud_drive_provider: selected });
      }
    }

    this.host.renderPreferencesView();
  }

  public async saveUserPreferences(nextPrefs: UserPreferences): Promise<string> {
    const { canUseCloudDrive } = this.host.getEffectiveCloudDriveState();
    const currentCloudPath = this.host.getCloudTargetState().cloudPrefsPath;
    const cleanPath = (nextPrefs.cloudPrefsPath || currentCloudPath || DEFAULT_CLOUD_PREFS_PATH).trim();
    const safePath =
      canUseCloudDrive && nextPrefs.useCloudDrive
        ? normalizeCloudRelativePath(cleanPath || DEFAULT_CLOUD_PREFS_PATH)
        : cleanPath || DEFAULT_CLOUD_PREFS_PATH;

    const toStore = this.host.applySavedPreferences(nextPrefs, safePath, canUseCloudDrive);
    await this.deps.storage.set(toStore);
    this.host.invalidateAndRecomputeNutrients();
    this.host.updatePinnedUI();
    return 'Preferences saved.';
  }

  public async chooseGoogleSheetsExportFolder(
    draftPrefs: UserPreferences
  ): Promise<{ folderPath: string; folderId: string } | null> {
    if (!this.host.getH2Status().connected) {
      await this.refreshH2BridgeStatus(false);
    }
    const h2Status = this.host.getH2Status();
    if (!h2Status.connected || !h2Status.connectedCloudDrives.includes('gdrive')) {
      throw new H2BridgeError(
        'Google Drive is not currently connected in Clockie H2 Bridge. Connect Google Drive in Clockie H2 and click Refresh Status.'
      );
    }

    const selection = await this.deps.cloudFileModal.open({
      mode: 'pick-folder',
      title: 'Choose Google Sheets Export Folder (Google Drive)',
      theme: draftPrefs.theme,
      connectedDrives: ['gdrive'],
      initialProvider: 'gdrive',
      initialFolderPath: draftPrefs.googleSheetsExportFolderPath,
      initialFolderId: draftPrefs.googleSheetsExportFolderId || undefined,
      initialFileName: '',
      listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
      createFolder: (p, relPath) => this.createCloudFolder(p, relPath),
    });

    if (!selection) return null;

    const folderPath = normalizeCloudFolderPath(selection.relativePath);
    const rawId = String(selection.folderId ?? '').trim();
    const folderId = isValidGoogleDriveFolderId(rawId) ? rawId : '';
    return { folderPath, folderId };
  }

  public async createGoogleSheetFromWorkbook(
    req: CreateGoogleSheetRequest
  ): Promise<CreateGoogleSheetResult> {
    const initialStatus = this.host.getH2Status();
    if (!initialStatus.connected || initialStatus.capabilities.googleDriveConvert !== true) {
      await this.refreshH2BridgeStatus(false);
    }

    const h2Status = this.host.getH2Status();
    const cloud = this.host.getCloudTargetState();
    const canDirectConvert =
      h2Status.connected &&
      h2Status.connectedCloudDrives.includes('gdrive') &&
      h2Status.capabilities.googleDriveConvert === true &&
      h2Status.accessMode !== 'readonly';

    if (canDirectConvert) {
      const explicitParentFolderId =
        cloud.googleSheetsExportFolderId && cloud.googleSheetsExportFolderId !== 'root'
          ? cloud.googleSheetsExportFolderId
          : undefined;
      // Clockie H2 v1.8 rejects combining parentFolderId with folder slashes in relativePath
      // to avoid placement ambiguity: pass leaf-only title when targeting by parentFolderId.
      const relativePath = explicitParentFolderId
        ? req.title
        : cloud.googleSheetsExportFolderPath
          ? joinCloudPath(cloud.googleSheetsExportFolderPath, req.title)
          : req.title;

      const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeSaveResponse>({
        action: 'h2_bridge_save_binary_file',
        provider: 'gdrive',
        relativePath,
        contentBase64: uint8ToBase64(req.xlsxBytes),
        mimeType: XLSX_MIME_TYPE,
        targetMimeType: GOOGLE_SHEET_MIME_TYPE,
        parentFolderId: explicitParentFolderId,
      });

      if (!res?.success) {
        throw new H2BridgeError(
          res?.error ?? 'Clockie H2 Bridge could not create the Google Sheet in Drive.',
          { reasonCode: res?.reasonCode }
        );
      }

      const sheetUrl = sanitizeGoogleSheetsWebViewLink(
        res.result?.webViewLink,
        res.result?.fileId
      );

      if (sheetUrl) {
        await this.deps.messageBus.sendRuntimeMessage<OpenTabUrlResponse>({
          action: 'open_tab_url',
          url: sheetUrl,
        });
      }

      const targetLabel = cloud.googleSheetsExportFolderPath
        ? `Google Drive / ${cloud.googleSheetsExportFolderPath}`
        : 'Google Drive';
      this.host.showToast(`Created Google Sheet in ${targetLabel}.`, 'success', 3200);
      return {
        mode: 'created',
        url: sheetUrl,
        message: `Created populated Google Sheet “${req.title}” in ${targetLabel}.`,
      };
    }

    // Fallback (H2 v1.7 / disconnected / read-only): copy TSV to clipboard and open a new Sheet
    // in the chosen Drive folder (when configured) via background chrome.tabs.create.
    let copied = true;
    try {
      await navigator.clipboard.writeText(req.tsv);
    } catch {
      copied = false;
    }

    const fallbackUrl = buildGoogleSheetsCreateUrl(cloud.googleSheetsExportFolderId);
    const openRes = await this.deps.messageBus.sendRuntimeMessage<OpenTabUrlResponse>({
      action: 'open_tab_url',
      url: fallbackUrl,
    });

    if (!openRes?.success && !copied) {
      throw new H2BridgeError(
        openRes?.error ?? 'Could not open Google Sheets or copy TSV to clipboard.'
      );
    }

    const folderNote = cloud.googleSheetsExportFolderPath
      ? ` in ${cloud.googleSheetsExportFolderPath}`
      : cloud.googleSheetsExportFolderId
        ? ' in your chosen Drive folder'
        : '';

    const message = copied
      ? `Copied TSV and opened a new Google Sheet${folderNote} — press Ctrl+V to paste.`
      : `Opened a new Google Sheet${folderNote} (clipboard was blocked — use Download .xlsx if needed).`;

    return {
      mode: 'fallback',
      url: fallbackUrl,
      message,
    };
  }

  public async listCloudFolder(
    provider: CloudDriveProvider,
    basePath: string,
    baseFolderId?: string
  ): Promise<H2ListFolderResult> {
    const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeListFolderResponse>({
      action: 'h2_bridge_list_folder',
      provider,
      basePath,
      baseFolderId,
    });
    if (!res?.success || !res.result) {
      throw new H2BridgeError(res?.error ?? 'Could not list cloud folder contents.', {
        reasonCode: res?.reasonCode,
      });
    }
    return res.result;
  }

  public async createCloudFolder(
    provider: CloudDriveProvider,
    relativePath: string
  ): Promise<H2CreateFolderResult> {
    const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeCreateFolderResponse>({
      action: 'h2_bridge_create_folder',
      provider,
      relativePath,
    });
    if (!res?.success || !res.result) {
      throw new H2BridgeError(res?.error ?? 'Could not create cloud folder.', {
        reasonCode: res?.reasonCode,
      });
    }
    return res.result;
  }

  public async exportPreferencesJson(draftPrefs: UserPreferences): Promise<string | null> {
    const h2Status = this.host.getH2Status();
    const useCloud =
      h2Status.connected &&
      h2Status.connectedCloudDrives.length > 0 &&
      draftPrefs.useCloudDrive;

    if (!useCloud) {
      return this.exportUnifiedPreferencesLocal(draftPrefs);
    }

    if (h2Status.accessMode === 'readonly') {
      throw new H2BridgeError('Clockie H2 Bridge is currently in read-only mode.', {
        reasonCode: 'READONLY_ACCESS',
      });
    }

    const cloud = this.host.getCloudTargetState();
    const initialProvider = this.host.resolveSelectedCloudProvider(
      cloud.cloudExportProvider || draftPrefs.cloudDriveProvider
    );
    if (!initialProvider) {
      throw new H2BridgeError('No connected Clockie H2 cloud drive is available.');
    }

    const rememberedPath =
      cloud.cloudExportPath || cloud.cloudPrefsPath || DEFAULT_CLOUD_PREFS_PATH;
    const { folderPath } = splitCloudFilePath(rememberedPath);
    const freshFileName = formatConfigExportFileName();

    const selection = await this.deps.cloudFileModal.open({
      mode: 'save',
      theme: draftPrefs.theme,
      connectedDrives: h2Status.connectedCloudDrives,
      initialProvider,
      initialFolderPath: folderPath,
      initialFileName: freshFileName,
      listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
      createFolder: (p, relPath) => this.createCloudFolder(p, relPath),
    });

    if (!selection) return null;

    const safePath = normalizeCloudRelativePath(selection.relativePath);
    const cfg = this.host.getConfigData();
    const bundle = buildUnifiedPreferencesExport({
      preferences: {
        ...draftPrefs,
        cloudDriveProvider: selection.provider,
        cloudPrefsPath: safePath,
      },
      apiProfiles: cfg.apiProfiles,
      shortcodes: cfg.shortcodes,
      mappings: cfg.mappings,
      drinks: cfg.drinks,
      endings: cfg.endings,
      exclusions: cfg.exclusions,
    });

    this.cloudSyncBusy = true;
    this.host.renderPreferencesView();
    try {
      const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeSaveResponse>({
        action: 'h2_bridge_save_file',
        provider: selection.provider,
        relativePath: safePath,
        fileId: selection.fileId,
        content: JSON.stringify(bundle, null, 2),
        expectedRevision: selection.existingRevision ?? undefined,
        mimeType: 'application/json',
      });

      if (!res?.success) {
        if (res?.reasonCode === 'CONFLICT') {
          throw new H2BridgeError(
            'That cloud file changed while the dialog was open (revision conflict). Please click Export JSON again to confirm overwriting the latest version.',
            { reasonCode: 'CONFLICT', currentRevision: res.currentRevision }
          );
        }
        throw new H2BridgeError(res?.error ?? 'Failed to export preferences to cloud drive.', {
          reasonCode: res?.reasonCode,
        });
      }

      this.host.setCloudTargetState({
        cloudExportProvider: selection.provider,
        cloudExportPath: safePath,
        cloudDriveProvider: selection.provider,
        cloudPrefsPath: safePath,
      });
      await this.deps.storage.set({
        sc_cloud_export_provider: selection.provider,
        sc_cloud_export_path: safePath,
        sc_cloud_drive_provider: selection.provider,
        sc_cloud_prefs_path: safePath,
      });

      const timeLabel = new Date().toLocaleTimeString();
      const driveLabel = formatCloudDriveLabel(selection.provider);
      this.lastCloudSyncNote = `Exported to ${driveLabel} (${safePath}) at ${timeLabel}.`;
      this.host.showToast(`Preferences exported to ${driveLabel}.`, 'success', 2600);
      return `Exported to ${driveLabel} (${safePath}).`;
    } finally {
      this.cloudSyncBusy = false;
      this.host.renderPreferencesView();
    }
  }

  public async exportUnifiedPreferencesLocal(draftPrefs: UserPreferences): Promise<string | null> {
    const cfg = this.host.getConfigData();
    const bundle = buildUnifiedPreferencesExport({
      preferences: draftPrefs,
      apiProfiles: cfg.apiProfiles,
      shortcodes: cfg.shortcodes,
      mappings: cfg.mappings,
      drinks: cfg.drinks,
      endings: cfg.endings,
      exclusions: cfg.exclusions,
    });
    const jsonText = JSON.stringify(bundle, null, 2);
    const suggestedName = formatConfigExportFileName();

    const showSaveFilePicker = getShowSaveFilePicker();
    if (showSaveFilePicker) {
      try {
        const handle = await showSaveFilePicker({
          suggestedName,
          types: [
            {
              description: 'JSON Files',
              accept: { 'application/json': ['.json'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonText);
        await writable.close();
        const savedName = handle.name || suggestedName;
        this.host.showToast(`Exported ${savedName}.`, 'success', 2400);
        return `Exported ${savedName}.`;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return null;
        }
        // Fall through to browser download if the native picker is blocked by permissions
      }
    }

    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestedName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    this.host.showToast(`Exported ${suggestedName}.`, 'success', 2400);
    return `Exported ${suggestedName}.`;
  }

  public async importPreferencesFromCloud(draftPrefs: UserPreferences): Promise<string | null> {
    const h2Status = this.host.getH2Status();
    if (!h2Status.connected || h2Status.connectedCloudDrives.length === 0) {
      throw new H2BridgeError('No connected Clockie H2 cloud drive is available.');
    }

    const cloud = this.host.getCloudTargetState();
    const initialProvider = this.host.resolveSelectedCloudProvider(
      cloud.cloudImportProvider || cloud.cloudExportProvider || draftPrefs.cloudDriveProvider
    );
    if (!initialProvider) {
      throw new H2BridgeError('No connected Clockie H2 cloud drive is available.');
    }

    const rememberedPath =
      cloud.cloudImportPath ||
      cloud.cloudExportPath ||
      cloud.cloudPrefsPath ||
      DEFAULT_CLOUD_PREFS_PATH;
    const { folderPath, fileName } = splitCloudFilePath(rememberedPath);

    const selection = await this.deps.cloudFileModal.open({
      mode: 'open',
      theme: draftPrefs.theme,
      connectedDrives: h2Status.connectedCloudDrives,
      initialProvider,
      initialFolderPath: folderPath,
      initialFileName: fileName,
      listFolder: (p, base, folderId) => this.listCloudFolder(p, base, folderId),
      createFolder: (p, relPath) => this.createCloudFolder(p, relPath),
    });

    if (!selection) return null;

    const safePath = normalizeCloudRelativePath(selection.relativePath);
    this.cloudSyncBusy = true;
    this.host.renderPreferencesView();
    try {
      const res = await this.deps.messageBus.sendRuntimeMessage<H2BridgeReadResponse>({
        action: 'h2_bridge_read_file',
        provider: selection.provider,
        relativePath: safePath,
        fileId: selection.fileId,
      });
      if (!res?.success || !res.result) {
        throw new H2BridgeError(res?.error ?? `Could not read ${safePath} from cloud drive.`, {
          reasonCode: res?.reasonCode,
        });
      }

      const summary = await this.importUnifiedPreferencesJson(res.result.content, {
        preserveCloudTarget: { provider: selection.provider, path: safePath },
      });

      this.host.setCloudTargetState({
        cloudImportProvider: selection.provider,
        cloudImportPath: safePath,
      });
      await this.deps.storage.set({
        sc_cloud_import_provider: selection.provider,
        sc_cloud_import_path: safePath,
      });

      const timeLabel = new Date().toLocaleTimeString();
      const driveLabel = formatCloudDriveLabel(selection.provider);
      this.lastCloudSyncNote = `Imported from ${driveLabel} (${safePath}) at ${timeLabel}.`;
      this.host.showToast(`Imported preferences from ${driveLabel}.`, 'success', 2600);
      return `Imported from ${driveLabel} (${safePath}). ${summary}`;
    } finally {
      this.cloudSyncBusy = false;
      this.host.renderPreferencesView();
    }
  }

  public async importUnifiedPreferencesJson(
    rawText: string,
    options: { preserveCloudTarget?: { provider: CloudDriveProvider; path: string } } = {}
  ): Promise<string> {
    if (typeof rawText !== 'string' || !rawText.trim()) {
      throw new ValidationError('Imported JSON content is empty.');
    }
    const cfg = this.host.getConfigData();
    const { snapshot, importedSections } = parseUnifiedPreferencesImport(rawText, {
      preferences: this.host.getCurrentUserPreferences(),
      apiProfiles: cfg.apiProfiles,
      shortcodes: cfg.shortcodes,
      mappings: cfg.mappings,
      drinks: cfg.drinks,
      endings: cfg.endings,
      exclusions: cfg.exclusions,
    });

    const toStore = this.host.applyImportedSnapshot(snapshot, options.preserveCloudTarget);
    this.deps.directClient.setApiProfiles(snapshot.apiProfiles);

    await this.deps.storage.set(toStore);

    this.deps.preferencesView.resetDraft(this.host.getCurrentUserPreferences());
    this.host.invalidateAndRecomputeNutrients();
    this.host.updatePinnedUI();
    this.host.renderAllViews();
    return `Imported: ${importedSections.join(', ')}.`;
  }

  public async applyConfigSectionJson(section: ConfigSectionKey, rawJson: string): Promise<void> {
    const parsed: unknown = JSON.parse(rawJson);
    if (section === 'shortcodes') {
      const validated = validateShortcodesMap(parsed);
      this.host.setConfigSection('shortcodes', validated);
      await this.deps.storage.set({ shortcodes: validated });
    } else if (section === 'mappings') {
      const validated = validateStringMap(parsed, 'mappings.json');
      this.host.setConfigSection('mappings', validated);
      await this.deps.storage.set({ mappings: validated });
    } else if (section === 'drinks') {
      const validated = validateStringArray(parsed, 'drinks.json');
      this.host.setConfigSection('drinks', validated);
      await this.deps.storage.set({ drinks: validated });
    } else if (section === 'endings') {
      const validated = validateStringArray(parsed, 'endings.json', { preserveWhitespace: true });
      this.host.setConfigSection('endings', validated);
      await this.deps.storage.set({ endings: validated });
    } else if (section === 'exclusions') {
      const validated = mergeUniqueExclusions(validateStringArray(parsed, 'exclusions.json'));
      this.host.setConfigSection('exclusions', validated);
      await this.deps.storage.saveExclusions(validated);
    }

    this.host.showToast(`Sync success! Synced ${section}.json.`, 'success');
    this.host.renderAllViews();
    this.host.renderPreferencesView();
  }
}
