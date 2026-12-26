// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP infrastructure service packaging extension source files, PNG icons,
 * and offline icon catalog JSON assets into a downloadable ZIP archive using JSZip.
 * Docs:
 * - JSZip API: https://stuk.github.io/jszip/documentation/api_jszip.html
 * - Fetch API: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
 */

import JSZip from 'jszip';
import { sanitizeFileName } from '../../extension-src/shared/validation';
import { ZIP_BASE_NAME } from '../../extension-src/shared/version';

export type ExtensionFilesMap = Record<string, string>;

export interface ExtensionPackagerPort {
  packageAndDownload(files: ExtensionFilesMap, zipFileName: string): Promise<void>;
}

export type FetchLike = (input: string) => Promise<{
  ok: boolean;
  status: number;
  blob(): Promise<Blob | Uint8Array | ArrayBuffer>;
  text(): Promise<string>;
}>;

const ICON_SIZES = ['16', '48', '128'] as const;
export const REQUIRED_EXTENSION_DATA_ASSETS = [
  'lucide-catalog.json',
  'emoji-catalog.json',
] as const;

export class BrowserExtensionPackager implements ExtensionPackagerPort {
  private readonly fetcher: FetchLike;

  constructor(fetcher?: FetchLike) {
    this.fetcher = fetcher ?? ((url) => globalThis.fetch(url));
  }

  /** Packages bundled extension files, PNG icons, and offline icon catalogs into a DEFLATE ZIP blob. */
  public async createZipBlob(files: ExtensionFilesMap): Promise<Blob> {
    const zip = new JSZip();

    for (const [fileName, content] of Object.entries(files)) {
      zip.file(fileName, content);
    }

    const iconsFolder = zip.folder('icons');
    const dataFolder = zip.folder('data');

    await Promise.all([
      ...(iconsFolder
        ? ICON_SIZES.map(async (size) => {
            try {
              const response = await this.fetcher(`/icons/icon${size}.png`);
              if (response.ok) {
                const blob = await response.blob();
                iconsFolder.file(`icon${size}.png`, blob);
              }
            } catch (err) {
              console.warn(`[ExtensionPackager] Could not include icon${size}.png:`, err);
            }
          })
        : []),
      ...(dataFolder
        ? REQUIRED_EXTENSION_DATA_ASSETS.map(async (assetName) => {
            const response = await this.fetcher(`/extension/data/${assetName}`);
            if (!response.ok) {
              throw new Error(
                `Failed to include required extension asset data/${assetName} (HTTP ${response.status}).`
              );
            }
            const rawJson = await response.text();
            // Validate JSON integrity before writing into the downloadable ZIP archive
            JSON.parse(rawJson);
            dataFolder.file(assetName, rawJson);
          })
        : []),
    ]);

    return zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
  }

  public async packageAndDownload(files: ExtensionFilesMap, zipFileName: string): Promise<void> {
    const blob = await this.createZipBlob(files);
    const safeName = sanitizeFileName(zipFileName, `${ZIP_BASE_NAME}.zip`);
    this.triggerBrowserDownload(blob, safeName);
  }

  private triggerBrowserDownload(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
