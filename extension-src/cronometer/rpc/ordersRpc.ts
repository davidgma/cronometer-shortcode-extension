// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer GWT-RPC v7 `updateOrders` payload builder for atomically
 * reordering or moving any mix of Serving, Exercise, Biometric, and Note diary entries.
 * Docs:
 * - GWT-RPC Wire Protocol: https://www.gwtproject.org/doc/latest/DevGuideServerCommunication.html
 */

import { ValidationError } from '../../shared/errors.ts';
import {
  CRONOMETER_MODULE_BASE,
  CRONOMETER_RPC_SERVICE,
  DEFAULT_ARRAY_LIST_TYPE,
  DEFAULT_BIOMETRIC_TYPE,
  DEFAULT_DAY_TYPE,
  DEFAULT_EXERCISE_TYPE,
  DEFAULT_GWT_STRONG_NAME,
  DEFAULT_INTEGER_TYPE,
  DEFAULT_NOTE_TYPE,
  DEFAULT_SERVING_TYPE,
  DEFAULT_SHORT_TYPE,
  DEFAULT_TIME_TYPE,
  escapeGwtRpcString,
  packGroupOrder,
} from './rpcCore.ts';

export type UpdateOrdersEntryInput =
  | {
      kind: 'serving';
      servingId: string;
      foodId: number;
      measureId: number;
      quantity: number;
      group: number;
      order: number;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      translationId?: number;
      shortVal?: number | null;
      flag1?: number;
      flag2?: number;
    }
  | {
      kind: 'exercise';
      entryId: string;
      activityId: number;
      categoryId: number;
      extraInt: number;
      calories: number;
      field7: number;
      field8: number;
      minutes: number;
      name: string;
      group: number;
      order: number;
      source: string | null;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      weight: number;
      shortVal?: number | null;
    }
  | {
      kind: 'biometric';
      entryId: string;
      metricId: number;
      unitId: number;
      amount: number;
      group: number;
      order: number;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      meta?: string | null;
      externalId?: string | null;
      source?: string | null;
      shortVal?: number | null;
      extraIntObj?: number | null;
      field9?: number;
      field10?: number;
    }
  | {
      kind: 'note';
      entryId: string;
      metadata: string | null;
      text: string;
      group: number;
      order: number;
      hour?: number | null;
      minute?: number | null;
      second?: number | null;
      shortVal?: number | null;
    };

export interface UpdateOrdersParams {
  authToken: string;
  userId: number;
  day: number;
  month: number;
  year: number;
  entries: readonly UpdateOrdersEntryInput[];
  moduleBase?: string;
  gwtStrongName?: string;
  servingType?: string;
  exerciseType?: string;
  biometricType?: string;
  noteType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
}

/**
 * Builds an atomic GWT-RPC v7 `updateOrders` payload matching Cronometer's
 * `CronometerService.updateOrders(String authToken, List<DiaryEntry> entries, int userId)`
 * wire contract for reordering/moving any mix of Serving, Exercise, Biometric, and Note entries.
 */
export function buildUpdateOrdersPayload(params: UpdateOrdersParams): string {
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
    params.year < 2000
  ) {
    throw new ValidationError('Invalid Cronometer diary date.', 'date');
  }
  if (!Array.isArray(params.entries) || params.entries.length === 0) {
    throw new ValidationError('updateOrders requires at least one entry.', 'entries');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const servingType = params.servingType || DEFAULT_SERVING_TYPE;
  const exerciseType = params.exerciseType || DEFAULT_EXERCISE_TYPE;
  const biometricType = params.biometricType || DEFAULT_BIOMETRIC_TYPE;
  const noteType = params.noteType || DEFAULT_NOTE_TYPE;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;
  const timeType = params.timeType || DEFAULT_TIME_TYPE;
  const shortType = params.shortType || DEFAULT_SHORT_TYPE;

  const stringTable: string[] = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'updateOrders',
    'java.lang.String/2004016611',
    'java.util.List',
    'I',
    params.authToken,
    DEFAULT_ARRAY_LIST_TYPE,
  ];
  const stringIndexMap = new Map<string, number>();
  for (let i = 0; i < stringTable.length; i++) {
    stringIndexMap.set(stringTable[i], i + 1);
  }

  const intern = (raw: string): number => {
    const escaped = escapeGwtRpcString(raw);
    const existing = stringIndexMap.get(escaped);
    if (existing !== undefined) return existing;
    stringTable.push(escaped);
    const idx = stringTable.length;
    stringIndexMap.set(escaped, idx);
    return idx;
  };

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
    9,
    params.entries.length,
  ];

  const appendTimeTokens = (
    hour: number | null | undefined,
    minute: number | null | undefined,
    second: number | null | undefined
  ): void => {
    if (typeof hour === 'number' && Number.isFinite(hour) && typeof minute === 'number' && Number.isFinite(minute)) {
      const timeIdx = intern(timeType);
      const safeHour = Math.max(0, Math.min(23, Math.trunc(hour)));
      const safeMinute = Math.max(0, Math.min(59, Math.trunc(minute)));
      const safeSecond = Math.max(0, Math.min(59, Math.trunc(second ?? 0)));
      dataTail.push(timeIdx, safeHour, safeMinute, safeSecond);
    } else {
      dataTail.push(0);
    }
  };

  for (const entry of params.entries) {
    const packedOrder = packGroupOrder(entry.group, entry.order);
    const safeShort =
      typeof entry.shortVal === 'number' && Number.isInteger(entry.shortVal) ? entry.shortVal : 0;

    if (entry.kind === 'serving') {
      const cleanId = String(entry.servingId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer servingId in updateOrders.', 'servingId');
      }
      const servingIdx = intern(servingType);
      const dayIdx = intern(dayType);
      const shortIdx = intern(shortType);
      const safeFlag1 =
        typeof entry.flag1 === 'number' && Number.isInteger(entry.flag1) && entry.flag1 >= 0
          ? entry.flag1
          : 1;
      const safeFlag2 =
        typeof entry.flag2 === 'number' && Number.isInteger(entry.flag2) && entry.flag2 >= 0
          ? entry.flag2
          : 1;
      const safeTranslationId =
        typeof entry.translationId === 'number' &&
        Number.isInteger(entry.translationId) &&
        entry.translationId > 0
          ? entry.translationId
          : 0;

      dataTail.push(
        servingIdx,
        dayIdx,
        params.day,
        params.month,
        params.year,
        safeFlag1,
        safeFlag2,
        shortIdx,
        safeShort,
        packedOrder
      );
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(
        params.userId,
        entry.quantity,
        entry.foodId,
        cleanId,
        entry.measureId,
        safeTranslationId
      );
    } else if (entry.kind === 'exercise') {
      const cleanId = String(entry.entryId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer exercise entryId in updateOrders.', 'entryId');
      }
      const exerciseIdx = intern(exerciseType);
      const dayIdx = intern(dayType);
      const nameIdx = intern(entry.name);
      const shortIdx = intern(shortType);
      const sourceIdx = entry.source !== null ? intern(entry.source) : 0;

      dataTail.push(
        exerciseIdx,
        entry.activityId,
        entry.categoryId,
        entry.extraInt,
        entry.calories,
        dayIdx,
        params.day,
        params.month,
        params.year,
        cleanId,
        entry.field7,
        entry.field8,
        entry.minutes,
        nameIdx,
        shortIdx,
        safeShort,
        packedOrder,
        sourceIdx
      );
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(params.userId, entry.weight);
    } else if (entry.kind === 'biometric') {
      const cleanId = String(entry.entryId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer biometric entryId in updateOrders.', 'entryId');
      }
      const bioIdx = intern(biometricType);
      const dayIdx = intern(dayType);
      const externalIdIdx =
        typeof entry.externalId === 'string' && entry.externalId.length > 0
          ? intern(entry.externalId)
          : 0;
      const metaIdx =
        typeof entry.meta === 'string' && entry.meta.length > 0 ? intern(entry.meta) : 0;
      const shortIdx = intern(shortType);
      const hasExtraIntObj =
        typeof entry.extraIntObj === 'number' && Number.isInteger(entry.extraIntObj);
      const intIdx = hasExtraIntObj ? intern(DEFAULT_INTEGER_TYPE) : 0;
      const sourceIdx =
        typeof entry.source === 'string' && entry.source.length > 0 ? intern(entry.source) : 0;
      const safeField9 =
        typeof entry.field9 === 'number' && Number.isFinite(entry.field9) ? entry.field9 : 0;
      const safeField10 =
        typeof entry.field10 === 'number' && Number.isFinite(entry.field10) ? entry.field10 : 0;

      dataTail.push(
        bioIdx,
        entry.amount,
        dayIdx,
        params.day,
        params.month,
        params.year,
        externalIdIdx,
        cleanId,
        metaIdx,
        entry.metricId,
        shortIdx,
        safeShort,
        packedOrder,
        safeField9,
        safeField10
      );
      if (hasExtraIntObj) {
        dataTail.push(intIdx, entry.extraIntObj as number);
      } else {
        dataTail.push(0);
      }
      dataTail.push(sourceIdx);
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(entry.unitId, params.userId);
    } else {
      const cleanId = String(entry.entryId ?? '').trim();
      if (!cleanId || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
        throw new ValidationError('Invalid Cronometer note entryId in updateOrders.', 'entryId');
      }
      const noteIdx = intern(noteType);
      const dayIdx = intern(dayType);
      const metadataIdx = entry.metadata !== null ? intern(entry.metadata) : 0;
      const shortIdx = intern(shortType);
      const textIdx = intern(entry.text);

      dataTail.push(
        noteIdx,
        dayIdx,
        params.day,
        params.month,
        params.year,
        cleanId,
        metadataIdx,
        shortIdx,
        safeShort,
        packedOrder,
        textIdx
      );
      appendTimeTokens(entry.hour, entry.minute, entry.second);
      dataTail.push(params.userId);
    }
  }

  dataTail.push(params.userId);
  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}
