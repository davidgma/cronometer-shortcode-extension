// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP infrastructure service validating and downloading the versioned
 * Bash deployment script with tracked Blob object URL cleanup via dispose().
 * Docs:
 * - Blob API: https://developer.mozilla.org/en-US/docs/Web/API/Blob
 * - URL.createObjectURL(): https://developer.mozilla.org/en-US/docs/Web/API/URL/createObjectURL_static
 */

import {
  DeployScriptExpectations,
  ValidatedDeployScript,
  validateDeployScriptSource,
} from '../domain/deployScript';
import { TrackedBlobDownloader } from './blobDownload';

export interface DeployScriptDownloaderPort {
  getFileName(): string;
  getScriptVersion(): string;
  downloadScript(): string;
  dispose(): void;
}

export class BrowserDeployScriptDownloader implements DeployScriptDownloaderPort {
  private readonly rawScript: string;
  private readonly expected?: DeployScriptExpectations;
  private readonly blobDownloader: TrackedBlobDownloader;
  private cachedValidation: ValidatedDeployScript | null = null;

  constructor(
    rawScript: string,
    expected?: DeployScriptExpectations,
    blobDownloader: TrackedBlobDownloader = new TrackedBlobDownloader()
  ) {
    this.rawScript = rawScript;
    this.expected = expected;
    this.blobDownloader = blobDownloader;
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
  public downloadScript(): string {
    const validated = this.getValidated();
    const blob = new Blob([validated.content], {
      type: 'text/x-shellscript;charset=utf-8',
    });
    return this.blobDownloader.download(blob, validated.fileName, 'deploy-extension.sh');
  }

  /** Immediately revokes all pending Blob object URLs and clears scheduled cleanup timers. */
  public dispose(): void {
    this.blobDownloader.dispose();
  }
}
