// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP service for workspace folder selection, parallel folder export/import,
 * and schema validation of all five extension JSON config files.
 */

import { FolderHandleStorePort } from '../infrastructure/folderHandleStore.ts';
import { DirectoryHandleLike, getShowDirectoryPicker } from '../shared/chromeEnv.ts';
import { StorageError, ValidationError } from '../shared/errors.ts';
import { mergeUniqueExclusions } from '../shared/exclusions.ts';
import { validateStringArray, validateStringMap } from '../shared/validation.ts';
import { CronometerConfigBundle, ShortcodeEntry, ShortcodesMap } from './types.ts';

/** Validates a shortcodes.json dictionary against the required entry schema. */
export function validateShortcodesMap(raw: unknown): ShortcodesMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('shortcodes.json must be a JSON object.', 'shortcodes');
  }

  const result: ShortcodesMap = {};
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ValidationError(`Shortcode "${key}" must be an object.`, key);
    }
    const obj = entry as Record<string, unknown>;
    if (typeof obj.foodName !== 'string' || !obj.foodName.trim()) {
      throw new ValidationError(`Shortcode "${key}" is missing a valid foodName.`, key);
    }
    const baseQty = Number(obj.baseQuantity ?? obj.defaultQuantity ?? 1);
    const defaultQty = Number(obj.defaultQuantity ?? obj.baseQuantity ?? 1);
    const normalized: ShortcodeEntry = {
      foodName: obj.foodName.trim(),
      baseQuantity: Number.isFinite(baseQty) && baseQty > 0 ? baseQty : 1,
      unit: typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim() : 'g',
      defaultQuantity: Number.isFinite(defaultQty) && defaultQty > 0 ? defaultQty : 1,
    };
    result[key.toLowerCase()] = normalized;
  }
  return result;
}

export class CronometerConfigTransfer {
  private readonly folderStore: FolderHandleStorePort;

  constructor(folderStore: FolderHandleStorePort) {
    this.folderStore = folderStore;
  }

  /** Prompts for the JSON sync workspace folder starting in Downloads with a stable picker ID. */
  public async pickWorkspaceFolder(): Promise<DirectoryHandleLike> {
    const showDirectoryPicker = getShowDirectoryPicker();
    if (!showDirectoryPicker) {
      throw new StorageError(
        'File System API not supported by browser.',
        'pickWorkspaceFolder'
      );
    }
    return showDirectoryPicker({
      mode: 'readwrite',
      id: 'cronometer-json-sync',
      startIn: 'downloads',
    });
  }

  /** Exports all 5 JSON configuration files to the chosen directory in parallel. */
  public async exportAllToFolder(
    bundle: CronometerConfigBundle,
    existingHandle?: DirectoryHandleLike | null
  ): Promise<void> {
    const dirHandle = existingHandle ?? (await this.pickWorkspaceFolder());
    const files: Array<{ name: string; data: unknown }> = [
      { name: 'shortcodes.json', data: bundle.shortcodes },
      { name: 'mappings.json', data: bundle.mappings },
      { name: 'drinks.json', data: bundle.drinks },
      { name: 'endings.json', data: bundle.endings },
      { name: 'exclusions.json', data: bundle.exclusions },
    ];

    await Promise.all(
      files.map(({ name, data }) =>
        this.folderStore.writeFile(dirHandle, name, JSON.stringify(data, null, 2))
      )
    );
  }

  /** Reads and validates all 5 JSON configuration files from the chosen directory in parallel. */
  public async importAllFromFolder(
    existingHandle?: DirectoryHandleLike | null
  ): Promise<CronometerConfigBundle> {
    const dirHandle = existingHandle ?? (await this.pickWorkspaceFolder());
    const readJson = async (name: string): Promise<unknown> => {
      const fileHandle = await dirHandle.getFileHandle(name);
      const file = await fileHandle.getFile();
      const text = await file.text();
      return JSON.parse(text);
    };

    const [rawShortcodes, rawMappings, rawDrinks, rawEndings, rawExclusions] = await Promise.all([
      readJson('shortcodes.json'),
      readJson('mappings.json'),
      readJson('drinks.json'),
      readJson('endings.json'),
      readJson('exclusions.json'),
    ]);

    return {
      shortcodes: validateShortcodesMap(rawShortcodes),
      mappings: validateStringMap(rawMappings, 'mappings.json'),
      drinks: validateStringArray(rawDrinks, 'drinks.json'),
      // Preserve leading/trailing spaces on trim endings such as ", raw"
      endings: validateStringArray(rawEndings, 'endings.json', { preserveWhitespace: true }),
      exclusions: mergeUniqueExclusions(validateStringArray(rawExclusions, 'exclusions.json')),
    };
  }
}
