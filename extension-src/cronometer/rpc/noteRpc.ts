// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer Note protocol helpers for minting `/photoupload`
 * authorization nonces (`generateAuthorizationToken`), deleting notes (`removeNote`),
 * building multipart form fields, and parsing `/photoupload` responses.
 * Docs:
 * - GWT-RPC Wire Protocol: https://www.gwtproject.org/doc/latest/DevGuideServerCommunication.html
 * - MDN FormData: https://developer.mozilla.org/en-US/docs/Web/API/FormData
 */

import { ValidationError } from '../../shared/errors.ts';
import {
  CRONOMETER_MODULE_BASE,
  CRONOMETER_RPC_SERVICE,
  DEFAULT_AUTH_SCOPE_TYPE,
  DEFAULT_GWT_STRONG_NAME,
  encodeGwtBase64Long,
  packGroupOrder,
  unpackGroupOrder,
} from './rpcCore.ts';

export interface GenerateAuthTokenParams {
  authToken: string;
  userId: number;
  expirySeconds?: number;
  scopeOrdinal?: number;
  moduleBase?: string;
  gwtStrongName?: string;
  authScopeType?: string;
}

/**
 * Builds a GWT-RPC v7 `generateAuthorizationToken` payload used by Cronometer to
 * mint a short-lived 32-character hex `nonce` before posting to `/photoupload`.
 */
export function buildGenerateAuthTokenPayload(params: GenerateAuthTokenParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const authScopeType = params.authScopeType || DEFAULT_AUTH_SCOPE_TYPE;
  const expirySeconds =
    typeof params.expirySeconds === 'number' &&
    Number.isInteger(params.expirySeconds) &&
    params.expirySeconds > 0
      ? params.expirySeconds
      : 500;
  const scopeOrdinal =
    typeof params.scopeOrdinal === 'number' &&
    Number.isInteger(params.scopeOrdinal) &&
    params.scopeOrdinal >= 0
      ? params.scopeOrdinal
      : 5;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'generateAuthorizationToken',
    'java.lang.String/2004016611',
    'I',
    authScopeType,
    params.authToken,
  ];

  const dataTail: Array<number | string> = [
    1,
    2,
    3,
    4,
    4,
    5,
    6,
    6,
    7,
    8,
    params.userId,
    expirySeconds,
    7,
    scopeOrdinal,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/** Extracts the 32-char hex nonce from a `//OK[1,["<nonce>"],0,7]` GWT-RPC response. */
export function parseGenerateAuthTokenResponse(responseText: string): string | null {
  if (typeof responseText !== 'string' || !responseText.startsWith('//OK')) return null;
  const match = responseText.match(/\["([0-9a-f]{16,128})"\]/i);
  return match ? match[1] : null;
}

export interface RemoveNoteParams {
  authToken: string;
  userId: number;
  noteEntryId: string;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `removeNote` payload matching Cronometer's
 * `CronometerService.removeNote(String authToken, long noteId, int userId)` wire contract.
 */
export function buildRemoveNotePayload(params: RemoveNoteParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const cleanNoteId = String(params.noteEntryId ?? '').trim();
  if (!cleanNoteId || !/^[A-Za-z0-9_$+-]{1,32}$/.test(cleanNoteId)) {
    throw new ValidationError('Invalid or missing Cronometer noteId.', 'noteEntryId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'removeNote',
    'java.lang.String/2004016611',
    'J',
    'I',
    params.authToken,
  ];

  const dataTail: Array<number | string> = [
    1,
    2,
    3,
    4,
    3,
    5,
    6,
    7,
    8,
    cleanNoteId,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

export interface SaveNoteFormFieldsParams {
  nonce: string;
  /** Numeric decimal noteId (`0` for Add Note, positive integer for Edit Note). */
  noteId: number;
  dayIso: string;
  group: number;
  order: number;
  noteText: string;
  hour?: number | null;
  minute?: number | null;
  second?: number | null;
  deleteExistingPhoto?: boolean;
}

/**
 * Builds the exact multipart form fields expected by `POST https://cronometer.com/photoupload`
 * for adding (`noteId=0`) or editing (`noteId>0`) a diary note while preserving attached photos.
 */
export function buildSaveNoteFormFields(params: SaveNoteFormFieldsParams): Record<string, string> {
  const cleanNonce = String(params.nonce ?? '').trim();
  if (!/^[0-9a-f]{16,128}$/i.test(cleanNonce)) {
    throw new ValidationError('Invalid or missing /photoupload authorization nonce.', 'nonce');
  }
  if (!Number.isInteger(params.noteId) || params.noteId < 0) {
    throw new ValidationError('noteId must be 0 (new note) or a positive integer.', 'noteId');
  }
  const cleanDay = String(params.dayIso ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDay)) {
    throw new ValidationError('Note day must follow YYYY-MM-DD format.', 'dayIso');
  }
  const cleanText = String(params.noteText ?? '').trim();
  if (!cleanText) {
    throw new ValidationError('Note text cannot be empty.', 'noteText');
  }

  let timeField = '';
  if (
    typeof params.hour === 'number' &&
    Number.isFinite(params.hour) &&
    typeof params.minute === 'number' &&
    Number.isFinite(params.minute)
  ) {
    const pad2 = (n: number): string => String(n).padStart(2, '0');
    const hh = Math.max(0, Math.min(23, Math.trunc(params.hour)));
    const mm = Math.max(0, Math.min(59, Math.trunc(params.minute)));
    const ss = Math.max(0, Math.min(59, Math.trunc(params.second ?? 0)));
    timeField = `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
  }

  return {
    nonce: cleanNonce,
    action: 'diaryImage',
    noteId: String(params.noteId),
    day: cleanDay,
    order: String(packGroupOrder(params.group, params.order)),
    noteText: cleanText,
    deleteExistingPhoto: params.deleteExistingPhoto ? 'true' : 'false',
    time: timeField,
    source: 'web',
  };
}

export interface ParsedPhotoUploadNoteResponse {
  noteId: number;
  entryId: string;
  text: string;
  time: string;
  seconds: number;
  day: string;
  group: number;
  order: number;
  userId: number;
}

/** Decodes standard named and numeric HTML character entities in a single pass. */
function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(quot|apos|amp|lt|gt|#x[0-9a-fA-F]+|#\d+);/g,
    (match, entity: string) => {
      switch (entity) {
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        default: {
          const codePoint =
            entity.startsWith('#x') || entity.startsWith('#X')
              ? Number.parseInt(entity.slice(2), 16)
              : Number.parseInt(entity.slice(1), 10);
          if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
            return String.fromCodePoint(codePoint);
          }
          return match;
        }
      }
    }
  );
}

/**
 * Parses the JSON response returned by `POST https://cronometer.com/photoupload`,
 * tolerating both HTML `<pre>` wrappers and HTML-entity-escaped JSON (`&quot;`)
 * returned for legacy GWT hidden-iframe form targets.
 */
export function parsePhotoUploadNoteResponse(
  rawText: string
): ParsedPhotoUploadNoteResponse | null {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  let candidate = rawText.trim();
  const preMatch = candidate.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
  if (preMatch) {
    candidate = preMatch[1].trim();
  }

  const parseJsonObject = (input: string): Record<string, unknown> | null => {
    const firstBrace = input.indexOf('{');
    const lastBrace = input.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace <= firstBrace) return null;
    try {
      const parsed = JSON.parse(input.slice(firstBrace, lastBrace + 1)) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  // Try raw JSON first so unescaped payloads stay verbatim; fall back to HTML-entity decoding.
  const obj = parseJsonObject(candidate) ?? parseJsonObject(decodeHtmlEntities(candidate));
  if (!obj) return null;

  const noteId = typeof obj.noteId === 'number' ? obj.noteId : Number(obj.noteId);
  if (!Number.isInteger(noteId) || noteId <= 0) return null;

  const packedOrder = typeof obj.order === 'number' ? obj.order : Number(obj.order ?? 0);
  const { group, order } = unpackGroupOrder(Number.isFinite(packedOrder) ? packedOrder : 0);

  const rawTime = typeof obj.time === 'string' ? obj.time.trim() : '';
  let time = '';
  let seconds = 0;
  const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (timeMatch) {
    time = `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`;
    seconds = timeMatch[3] ? Number.parseInt(timeMatch[3], 10) : 0;
  }

  return {
    noteId,
    entryId: encodeGwtBase64Long(noteId),
    text: typeof obj.text === 'string' ? obj.text : '',
    time,
    seconds: Number.isFinite(seconds) ? seconds : 0,
    day: typeof obj.day === 'string' ? obj.day : '',
    group,
    order,
    userId: typeof obj.userId === 'number' && Number.isInteger(obj.userId) ? obj.userId : 0,
  };
}
