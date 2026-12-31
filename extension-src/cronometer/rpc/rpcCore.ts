// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Core Cronometer GWT-RPC v7 protocol constants, session-context parser,
 * 16-bit group/order bit-packing, GWT base-64 long encoding/decoding, `getDayInfo`
 * payload builder, and shared response/date helpers.
 * Docs:
 * - GWT-RPC Wire Protocol: https://www.gwtproject.org/doc/latest/DevGuideServerCommunication.html
 * - MDN BigInt: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/BigInt
 */

import { ValidationError } from '../../shared/errors.ts';

export const CRONOMETER_MODULE_BASE = 'https://cronometer.com/cronometer/';
export const CRONOMETER_RPC_SERVICE = 'com.cronometer.shared.rpc.CronometerService';
export const DEFAULT_GWT_STRONG_NAME = 'C52D2FBC7F9F1326C3AAC17D1EC705B5';
export const DEFAULT_ADD_ENTRY_CHANGE_TYPE =
  'com.cronometer.shared.entries.changes.AddEntryChange/3949104564';
export const DEFAULT_SERVING_TYPE = 'com.cronometer.shared.entries.models.Serving/2895043750';
export const DEFAULT_DAY_TYPE = 'com.cronometer.shared.entries.models.Day/782579793';
export const DEFAULT_TIME_TYPE = 'com.cronometer.shared.entries.models.Time/1552252503';
export const DEFAULT_SHORT_TYPE = 'java.lang.Short/551743396';
export const DEFAULT_INTEGER_TYPE = 'java.lang.Integer/3438268394';
export const DEFAULT_ARRAY_LIST_TYPE = 'java.util.ArrayList/4159755760';
export const DEFAULT_EXERCISE_TYPE = 'com.cronometer.shared.exercise.Exercise/2894167537';
export const DEFAULT_BIOMETRIC_TYPE = 'com.cronometer.shared.biometrics.Biometric/2989635787';
export const DEFAULT_NOTE_TYPE = 'com.cronometer.shared.notes.Note/252681293';
export const DEFAULT_AUTH_SCOPE_TYPE = 'com.cronometer.shared.user.AuthScope/2065601159';

export interface RpcSessionContext {
  userId?: number;
  authToken?: string;
  gwtStrongName?: string;
  gwtPermutation?: string;
  moduleBase?: string;
  addEntryChangeType?: string;
  servingType?: string;
  exerciseType?: string;
  biometricType?: string;
  noteType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
  lastGroup?: number;
  lastOrder?: number;
}

export interface GetDayInfoParams {
  authToken: string;
  userId: number;
  day: number;
  month: number;
  year: number;
  moduleBase?: string;
  gwtStrongName?: string;
  dayType?: string;
}

export interface SetDayCompleteParams extends GetDayInfoParams {
  complete: boolean;
}

/** Packs diary group (high 16 bits) and item order (low 16 bits) into Cronometer's int field. */
export function packGroupOrder(group: number, order: number): number {
  const safeGroup = Math.max(0, Math.min(0xffff, Math.trunc(group)));
  const safeOrder = Math.max(0, Math.min(0xffff, Math.trunc(order)));
  return ((safeGroup << 16) | safeOrder) >>> 0;
}

/** Unpacks Cronometer's diary group/order integer into its 16-bit components. */
export function unpackGroupOrder(packed: number): { group: number; order: number } {
  const normalized = Math.trunc(packed) >>> 0;
  return {
    group: (normalized >>> 16) & 0xffff,
    order: normalized & 0xffff,
  };
}

/** Escapes pipe and backslash characters for GWT-RPC v7 pipe-delimited string tables. */
export function escapeGwtRpcString(raw: string): string {
  return String(raw).replace(/\\/g, '\\\\').replace(/\|/g, '\\!');
}

/** Extracts a Cronometer user ID from `/api/v3/user/{userId}/...` URLs. */
export function extractUserIdFromApiUrl(url: string): number | undefined {
  const match = String(url || '').match(/\/api\/v\d+\/user\/(\d+)(?:\/|\?|$)/i);
  if (!match) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Passively extracts live session tokens, user ID, GWT strong name, class type hashes,
 * and last-used diary group/order from Cronometer's own GWT-RPC v7 request bodies.
 */
export function parseGwtRpcContextFromBody(body: string): Partial<RpcSessionContext> {
  if (typeof body !== 'string' || !body.startsWith('7|0|')) return {};

  const parts = body.split('|');
  const strCount = Number.parseInt(parts[2] ?? '', 10);
  if (!Number.isInteger(strCount) || strCount < 4 || parts.length < 3 + strCount + 5) {
    return {};
  }

  const table = parts.slice(3, 3 + strCount);
  if (table[2] !== CRONOMETER_RPC_SERVICE) {
    return {};
  }

  const result: Partial<RpcSessionContext> = {};
  if (table[0] && /^https:\/\/cronometer\.com\/cronometer\/$/i.test(table[0])) {
    result.moduleBase = table[0];
  }
  if (table[1] && /^[0-9A-Fa-f]{32}$/.test(table[1])) {
    result.gwtStrongName = table[1];
  }

  // Capture any updated GWT serialization class hashes present in the string table
  for (const entry of table) {
    if (entry.startsWith('com.cronometer.shared.entries.changes.AddEntryChange/')) {
      result.addEntryChangeType = entry;
    } else if (entry.startsWith('com.cronometer.shared.entries.models.Serving/')) {
      result.servingType = entry;
    } else if (entry.startsWith('com.cronometer.shared.exercise.Exercise/')) {
      result.exerciseType = entry;
    } else if (entry.startsWith('com.cronometer.shared.biometrics.Biometric/')) {
      result.biometricType = entry;
    } else if (entry.startsWith('com.cronometer.shared.notes.Note/')) {
      result.noteType = entry;
    } else if (entry.startsWith('com.cronometer.shared.entries.models.Day/')) {
      result.dayType = entry;
    } else if (entry.startsWith('com.cronometer.shared.entries.models.Time/')) {
      result.timeType = entry;
    } else if (entry.startsWith('java.lang.Short/')) {
      result.shortType = entry;
    }
  }

  // Parse the method invocation tail: 1|2|3|4|<paramCount>|<typeIdx...>|<argValues...>
  const data = parts.slice(3 + strCount);
  const paramCount = Number.parseInt(data[4] ?? '', 10);
  if (Number.isInteger(paramCount) && paramCount >= 1 && data.length >= 5 + paramCount * 2) {
    const typeIndices = data.slice(5, 5 + paramCount).map((n) => Number.parseInt(n, 10));
    const argStart = 5 + paramCount;

    const firstType = table[typeIndices[0] - 1] ?? '';
    if (firstType.startsWith('java.lang.String/')) {
      const tokenIdx = Number.parseInt(data[argStart] ?? '', 10);
      const candidateToken = table[tokenIdx - 1] ?? '';
      if (/^[0-9a-f]{24,64}$/i.test(candidateToken)) {
        result.authToken = candidateToken;
      }
    }

    if (paramCount >= 2 && table[typeIndices[1] - 1] === 'I') {
      const candidateUserId = Number.parseInt(data[argStart + 1] ?? '', 10);
      if (Number.isInteger(candidateUserId) && candidateUserId > 0) {
        result.userId = candidateUserId;
      }
    }

    // If this call is updateDiary with a Serving, capture the last group/order bitfield
    if (table[3] === 'updateDiary' && result.servingType && result.dayType) {
      const servingIdx = table.indexOf(result.servingType) + 1;
      const dayIdx = table.indexOf(result.dayType) + 1;
      const searchStart = argStart + 2;
      for (let i = searchStart; i + 8 < data.length; i++) {
        if (
          Number.parseInt(data[i], 10) === servingIdx &&
          Number.parseInt(data[i + 1], 10) === dayIdx
        ) {
          // Layout: servingIdx | dayIdx | day | month | year | 1 | 1 | 0 | packedGroupOrder
          const packed = Number.parseInt(data[i + 8] ?? '', 10);
          if (Number.isInteger(packed) && packed >= 0) {
            const unpacked = unpackGroupOrder(packed);
            result.lastGroup = unpacked.group;
            result.lastOrder = unpacked.order;
          }
          break;
        }
      }
    }
  }

  return result;
}

/**
 * Builds a valid GWT-RPC v7 `getDayInfo` payload to fetch a day's exact Serving
 * records (foodId, measureId, normalized base quantity) on demand when Cronometer
 * serves a day from GWT's in-memory cache without issuing a network request.
 */
export function buildGetDayInfoPayload(params: GetDayInfoParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  if (
    !Number.isInteger(params.day) ||
    params.day < 1 ||
    params.day > 31 ||
    !Number.isInteger(params.month) ||
    params.month < 1 ||
    params.month > 12 ||
    !Number.isInteger(params.year) ||
    params.year < 2000 ||
    params.year > 2199
  ) {
    throw new ValidationError('Invalid Cronometer diary date.', 'date');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'getDayInfo',
    'java.lang.String/2004016611',
    dayType,
    'I',
    params.authToken,
  ];

  const dataTail = [
    1,
    2,
    3,
    4,
    3,
    5,
    6,
    7,
    8,
    6,
    params.day,
    params.month,
    params.year,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Builds a valid GWT-RPC v7 `setDayComplete` payload matching Cronometer's
 * `CronometerService.setDayComplete(String authToken, Day day, boolean complete, int userId)`
 * wire contract.
 */
export function buildSetDayCompletePayload(params: SetDayCompleteParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  if (
    !Number.isInteger(params.day) ||
    params.day < 1 ||
    params.day > 31 ||
    !Number.isInteger(params.month) ||
    params.month < 1 ||
    params.month > 12 ||
    !Number.isInteger(params.year) ||
    params.year < 2000 ||
    params.year > 2199
  ) {
    throw new ValidationError('Invalid Cronometer diary date.', 'date');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'setDayComplete',
    'java.lang.String/2004016611',
    dayType,
    'Z',
    'I',
    params.authToken,
  ];

  const dataTail = [
    1,
    2,
    3,
    4,
    4,
    5,
    6,
    7,
    8,
    9,
    6,
    params.day,
    params.month,
    params.year,
    params.complete ? 1 : 0,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

const GWT_BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789$_';

/**
 * Encodes a non-negative integer into GWT-RPC's standard 64-bit base-64 long
 * string representation (`A-Z`, `a-z`, `0-9`, `$`, `_`), matching Cronometer's
 * wire IDs (e.g. `43427813` -> `"Clqfl"`).
 */
export function encodeGwtBase64Long(value: number): string {
  if (!Number.isInteger(value) || value < 0 || !Number.isSafeInteger(value)) {
    throw new ValidationError('GWT base-64 long requires a non-negative safe integer.', 'noteId');
  }
  if (value === 0) return 'A';
  let remaining = BigInt(value);
  let out = '';
  while (remaining > 0n) {
    const digit = Number(remaining & 63n);
    out = GWT_BASE64_ALPHABET[digit] + out;
    remaining >>= 6n;
  }
  return out;
}

/**
 * Decodes a GWT-RPC base-64 long ID (e.g. `"Clqfl"` -> `43427813`) back into a
 * non-negative JavaScript safe integer for REST/multipart endpoints like `/photoupload`.
 */
export function decodeGwtBase64Long(encoded: string): number {
  const clean = String(encoded ?? '').trim();
  if (!clean || clean.length > 11) {
    throw new ValidationError('Invalid GWT base-64 long identifier.', 'entryId');
  }
  let acc = 0n;
  for (let i = 0; i < clean.length; i++) {
    const idx = GWT_BASE64_ALPHABET.indexOf(clean[i]);
    if (idx < 0) {
      throw new ValidationError(`Invalid GWT base-64 character "${clean[i]}".`, 'entryId');
    }
    acc = (acc << 6n) | BigInt(idx);
  }
  const num = Number(acc);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new ValidationError('Decoded GWT base-64 long exceeds safe integer bounds.', 'entryId');
  }
  return num;
}

/**
 * Extracts a newly created GWT base-64 `entryId` from single-long `//OK["<id>",[],0,7]`
 * GWT-RPC responses (used by `addExercise` and `addBiometric`).
 */
export function parseAddEntryIdResponse(responseText: string): string | null {
  if (typeof responseText !== 'string' || !responseText.startsWith('//OK')) return null;
  try {
    const parsed = JSON.parse(responseText.slice(4)) as unknown;
    if (!Array.isArray(parsed) || parsed.length < 3) return null;
    const first = parsed[0];
    if (typeof first === 'string' && /^[A-Za-z0-9_$+-]{2,32}$/.test(first.trim())) {
      return first.trim();
    }
    return null;
  } catch {
    return null;
  }
}

/** Parses YYYYMMDD (from diaryExporter) into numeric day/month/year parts. */
export function parseYyyyMmDdParts(
  dateStr: string,
  fallbackDate: Date = new Date()
): { day: number; month: number; year: number } {
  const match = String(dateStr || '').match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) {
    const year = Number.parseInt(match[1], 10);
    const month = Number.parseInt(match[2], 10);
    const day = Number.parseInt(match[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { day, month, year };
    }
  }
  return {
    day: fallbackDate.getDate(),
    month: fallbackDate.getMonth() + 1,
    year: fallbackDate.getFullYear(),
  };
}
