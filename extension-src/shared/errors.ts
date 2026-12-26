// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Typed Error subclasses for distinct failure modes across storage,
 * boundary validation, network requests, H2 Cloud Bridge calls, and Chrome lifecycle events.
 * Docs:
 * - MDN Error: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Error
 */

export class ValidationError extends Error {
  public readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export class StorageError extends Error {
  public readonly operation: string;
  public readonly causeError?: unknown;

  constructor(message: string, operation = 'storage', causeError?: unknown) {
    super(message);
    this.name = 'StorageError';
    this.operation = operation;
    this.causeError = causeError;
  }
}

export class NetworkError extends Error {
  public readonly status?: number;
  public readonly url?: string;

  constructor(message: string, url?: string, status?: number) {
    super(message);
    this.name = 'NetworkError';
    this.url = url;
    this.status = status;
  }
}

export class ExtensionContextInvalidatedError extends Error {
  constructor(message = 'Chrome extension context was invalidated. Reload the page to reconnect.') {
    super(message);
    this.name = 'ExtensionContextInvalidatedError';
  }
}

export interface H2BridgeErrorDetails {
  reasonCode?: string | null;
  supportedVersions?: string[];
  currentRevision?: string | null;
  exists?: boolean;
  modifiedMs?: number;
  sizeBytes?: number;
  maxPayloadBytes?: number;
}

export class H2BridgeError extends Error {
  public readonly reasonCode: string | null;
  public readonly supportedVersions?: string[];
  public readonly currentRevision?: string | null;
  public readonly exists?: boolean;
  public readonly modifiedMs?: number;
  public readonly sizeBytes?: number;
  public readonly maxPayloadBytes?: number;

  constructor(message: string, details: H2BridgeErrorDetails = {}) {
    super(message);
    this.name = 'H2BridgeError';
    this.reasonCode = details.reasonCode ?? null;
    this.supportedVersions = details.supportedVersions;
    this.currentRevision = details.currentRevision;
    this.exists = details.exists;
    this.modifiedMs = details.modifiedMs;
    this.sizeBytes = details.sizeBytes;
    this.maxPayloadBytes = details.maxPayloadBytes;
  }
}

/** Checks whether a thrown error or runtime message indicates an invalidated extension context. */
export function isContextInvalidatedMessage(message: string): boolean {
  return /extension context invalidated|receiving end does not exist/i.test(message);
}
