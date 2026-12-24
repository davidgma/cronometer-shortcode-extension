// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP infrastructure service validating and downloading the versioned
 * Bash deployment script with tracked Blob object URL cleanup via dispose().
 */

import { sanitizeFileName } from '../../extension-src/shared/validation';
import {
  DeployScriptExpectations,
  ValidatedDeployScript,
  validateDeployScriptSource,
} from '../domain/deployScript';

export interface DeployScriptDownloaderPort {
  getFileName(): string;
  getScriptVersion(): string;
  downloadScript(): void;
  dispose(): void;
}

const URL_REVOKE_DELAY_MS = 1000;

export class BrowserDeployScriptDownloader implements DeployScriptDownloaderPort {
  private readonly rawScript: string;
  private readonly expected?: DeployScriptExpectations;
  private readonly activeUrls = new Set<string>();
  private readonly cleanupTimers = new Set<number>();
  private cachedValidation: ValidatedDeployScript | null = null;

  constructor(rawScript: string, expected?: DeployScriptExpectations) {
    this.rawScript = rawScript;
    this.expected = expected;
  }

  private getValidated(): ValidatedDeployScript {
    if (!this.cachedValidation) {
      this.cachedValidation = validateDeployScriptSource(this.rawScript, this.expected);
    }
    return this.cachedValidation;
  }

  public getFileName(): string {
    return this.getValidated().fileName;
  }

  public getScriptVersion(): string {
    return this.getValidated().scriptVersion;
  }

  /** Creates a Unix-LF shell script Blob, triggers download, and tracks the object URL for disposal. */
  public downloadScript(): void {
    const validated = this.getValidated();
    const safeName = sanitizeFileName(validated.fileName, 'deploy-extension.sh');
    const blob = new Blob([validated.content], {
      type: 'text/x-shellscript;charset=utf-8',
    });

    const objectUrl = URL.createObjectURL(blob);
    this.activeUrls.add(objectUrl);

    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = safeName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);

    const timerId = window.setTimeout(() => {
      this.cleanupTimers.delete(timerId);
      this.revokeTrackedUrl(objectUrl);
    }, URL_REVOKE_DELAY_MS);
    this.cleanupTimers.add(timerId);
  }

  private revokeTrackedUrl(objectUrl: string): void {
    if (!this.activeUrls.has(objectUrl)) return;
    URL.revokeObjectURL(objectUrl);
    this.activeUrls.delete(objectUrl);
  }

  /** Immediately revokes all pending Blob object URLs and clears scheduled cleanup timers. */
  public dispose(): void {
    for (const timerId of this.cleanupTimers) {
      window.clearTimeout(timerId);
    }
    this.cleanupTimers.clear();

    for (const url of this.activeUrls) {
      URL.revokeObjectURL(url);
    }
    this.activeUrls.clear();
  }
}
