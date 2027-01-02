// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP infrastructure service packaging compiled Chrome extension assets,
 * validated PNG icons, and offline icon catalog JSON files into a DEFLATE ZIP archive.
 * Supports on-demand fetching from /extension/* (avoiding multi-MB inline JS bundles)
 * as well as explicit file-map packaging for tests, with tracked Blob URL disposal.
 * Docs:
 * - JSZip API: https://stuk.github.io/jszip/documentation/api_jszip.html
 * - Fetch API: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
 * - PNG File Signature: https://www.w3.org/TR/png-3/#5PNG-file-signature
 */

import JSZip from 'jszip';
import { runWithConcurrency } from '../../extension-src/shared/concurrency';
import { ValidationError } from '../../extension-src/shared/errors';
import { ZIP_BASE_NAME } from '../../extension-src/shared/version';
import { TrackedBlobDownloader } from './blobDownload';

export type ExtensionFilesMap = Record<string, string>;

export interface ExtensionPackagerPort {
  packageAndDownload(files: ExtensionFilesMap, zipFileName: string): Promise<string>;
  packageAssetsAndDownload(assetPaths: readonly string[], zipFileName: string): Promise<string>;
  dispose(): void;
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

const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const MAX_FETCH_CONCURRENCY = 6;

/** Validates that a ZIP archive entry path is a clean, traversal-free relative POSIX path. */
export function assertSafeZipEntryPath(entryPath: string): string {
  if (typeof entryPath !== 'string' || !entryPath.trim()) {
    throw new ValidationError('ZIP entry path must be a non-empty string.');
  }
  if (entryPath.startsWith('/') || entryPath.includes('\\') || /[\x00-\x1f\x7f]/.test(entryPath)) {
    throw new ValidationError(`Unsafe ZIP entry path rejected: "${entryPath}".`);
  }
  const segments = entryPath.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new ValidationError(`Unsafe ZIP entry path segment rejected: "${entryPath}".`);
  }
  return entryPath;
}

/** Verifies that a byte buffer begins with the standard 8-byte PNG signature. */
export function isValidPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_MAGIC_BYTES.length) return false;
  for (let i = 0; i < PNG_MAGIC_BYTES.length; i++) {
    if (bytes[i] !== PNG_MAGIC_BYTES[i]) return false;
  }
  return true;
}

async function readBinaryBytes(payload: Blob | Uint8Array | ArrayBuffer): Promise<Uint8Array> {
  if (payload instanceof Uint8Array) return payload;
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
  return new Uint8Array(await payload.arrayBuffer());
}

export class BrowserExtensionPackager implements ExtensionPackagerPort {
  private readonly fetcher: FetchLike;
  private readonly blobDownloader: TrackedBlobDownloader;
  private readonly assetBaseUrl: string;

  constructor(
    fetcher?: FetchLike,
    blobDownloader: TrackedBlobDownloader = new TrackedBlobDownloader(),
    assetBaseUrl: string = '/extension'
  ) {
    this.fetcher = fetcher ?? ((url) => globalThis.fetch(url));
    this.blobDownloader = blobDownloader;
    this.assetBaseUrl = assetBaseUrl.replace(/\/+$/, '');
  }

  private async fetchRequiredPng(relPath: string): Promise<Uint8Array> {
    const safePath = assertSafeZipEntryPath(relPath);
    const response = await this.fetcher(`${this.assetBaseUrl}/${safePath}`);
    if (!response.ok) {
      throw new Error(
        `Failed to include required extension asset ${safePath} (HTTP ${response.status}).`
      );
    }
    const bytes = await readBinaryBytes(await response.blob());
    if (!isValidPngBytes(bytes)) {
      throw new ValidationError(
        `Required extension icon ${safePath} did not contain valid PNG data.`
      );
    }
    return bytes;
  }

  private async fetchRequiredText(relPath: string, validateJson: boolean): Promise<string> {
    const safePath = assertSafeZipEntryPath(relPath);
    const response = await this.fetcher(`${this.assetBaseUrl}/${safePath}`);
    if (!response.ok) {
      throw new Error(
        `Failed to include required extension asset ${safePath} (HTTP ${response.status}).`
      );
    }
    const text = await response.text();
    if (validateJson) {
      JSON.parse(text);
    }
    return text;
  }

  /** Packages an explicit file map plus required PNG icons and offline icon catalogs into a ZIP blob. */
  public async createZipBlob(files: ExtensionFilesMap): Promise<Blob> {
    const zip = new JSZip();
    const providedPaths = new Set<string>();

    for (const [fileName, content] of Object.entries(files)) {
      const safePath = assertSafeZipEntryPath(fileName);
      zip.file(safePath, content);
      providedPaths.add(safePath);
    }

    const iconTasks = ICON_SIZES.map((size) => `icons/icon${size}.png`).filter(
      (p) => !providedPaths.has(p)
    );
    const dataTasks = REQUIRED_EXTENSION_DATA_ASSETS.map((name) => `data/${name}`).filter(
      (p) => !providedPaths.has(p)
    );

    await Promise.all([
      ...iconTasks.map(async (relPath) => {
        const bytes = await this.fetchRequiredPng(relPath);
        zip.file(relPath, bytes);
      }),
      ...dataTasks.map(async (relPath) => {
        const rawJson = await this.fetchRequiredText(relPath, true);
        zip.file(relPath, rawJson);
      }),
    ]);

    return zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
  }

  /** Fetches the exact compiled asset list on demand from /extension/* and builds a DEFLATE ZIP blob. */
  public async createZipBlobFromAssetList(assetPaths: readonly string[]): Promise<Blob> {
    if (!Array.isArray(assetPaths) || assetPaths.length === 0) {
      throw new ValidationError('Extension asset list must contain at least one file.');
    }

    const safePaths = assetPaths.map((entry) => assertSafeZipEntryPath(entry));
    const uniquePaths = Array.from(new Set(safePaths));
    if (!uniquePaths.includes('manifest.json')) {
      throw new ValidationError('Extension asset list must include manifest.json.');
    }

    const fetchedEntries = await runWithConcurrency(
      uniquePaths,
      MAX_FETCH_CONCURRENCY,
      async (relPath) => {
        if (relPath.endsWith('.png')) {
          const bytes = await this.fetchRequiredPng(relPath);
          return { relPath, data: bytes as Uint8Array | string };
        }
        const isJson = relPath.endsWith('.json');
        const text = await this.fetchRequiredText(relPath, isJson);
        return { relPath, data: text as Uint8Array | string };
      }
    );

    const zip = new JSZip();
    for (const settled of fetchedEntries) {
      if (settled.status !== 'fulfilled' || !settled.value) {
        throw settled.reason instanceof Error
          ? settled.reason
          : new Error(String(settled.reason ?? 'Failed to fetch extension asset.'));
      }
      zip.file(settled.value.relPath, settled.value.data);
    }

    return zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
  }

  public async packageAndDownload(files: ExtensionFilesMap, zipFileName: string): Promise<string> {
    const blob = await this.createZipBlob(files);
    return this.blobDownloader.download(blob, zipFileName, `${ZIP_BASE_NAME}.zip`);
  }

  public async packageAssetsAndDownload(
    assetPaths: readonly string[],
    zipFileName: string
  ): Promise<string> {
    const blob = await this.createZipBlobFromAssetList(assetPaths);
    return this.blobDownloader.download(blob, zipFileName, `${ZIP_BASE_NAME}.zip`);
  }

  /** Immediately revokes all pending Blob object URLs and clears scheduled cleanup timers. */
  public dispose(): void {
    this.blobDownloader.dispose();
  }
}
