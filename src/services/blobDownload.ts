// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Single-responsibility OOP helper for triggering browser Blob downloads
 * with safe filename sanitization, deferred object URL revocation (preventing
 * synchronous-revoke download races), and deterministic timer/URL disposal.
 * Docs:
 * - URL.createObjectURL(): https://developer.mozilla.org/en-US/docs/Web/API/URL/createObjectURL_static
 * - HTMLAnchorElement.download: https://developer.mozilla.org/en-US/docs/Web/API/HTMLAnchorElement/download
 */

import { sanitizeFileName } from '../../extension-src/shared/validation';

const DEFAULT_REVOKE_DELAY_MS = 1000;

export class TrackedBlobDownloader {
  private readonly revokeDelayMs: number;
  private readonly activeUrls = new Set<string>();
  private readonly cleanupTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(revokeDelayMs: number = DEFAULT_REVOKE_DELAY_MS) {
    this.revokeDelayMs = revokeDelayMs;
  }

  /** Triggers a browser download and schedules tracked object URL revocation. */
  public download(blob: Blob, requestedFileName: string, fallbackFileName: string): string {
    const safeName = sanitizeFileName(requestedFileName, fallbackFileName);
    const objectUrl = URL.createObjectURL(blob);
    this.activeUrls.add(objectUrl);

    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = safeName;
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      document.body.removeChild(anchor);
    }

    const timerId = setTimeout(() => {
      this.cleanupTimers.delete(timerId);
      this.revokeTrackedUrl(objectUrl);
    }, this.revokeDelayMs);
    this.cleanupTimers.add(timerId);

    return safeName;
  }

  public getPendingUrlCount(): number {
    return this.activeUrls.size;
  }

  private revokeTrackedUrl(objectUrl: string): void {
    if (!this.activeUrls.has(objectUrl)) return;
    URL.revokeObjectURL(objectUrl);
    this.activeUrls.delete(objectUrl);
  }

  /** Immediately revokes all pending Blob object URLs and clears scheduled cleanup timers. */
  public dispose(): void {
    for (const timerId of this.cleanupTimers) {
      clearTimeout(timerId);
    }
    this.cleanupTimers.clear();

    for (const url of this.activeUrls) {
      URL.revokeObjectURL(url);
    }
    this.activeUrls.clear();
  }
}
