// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Cronometer Biometrics GWT-RPC v7 protocol helpers for parsing
 * `getMetricForest` and `getRecentBiometrics` responses, normalizing metric unit labels,
 * and building `addBiometric`, `editBiometric`, and `removeMeasurement` payloads.
 * Docs:
 * - GWT-RPC Wire Protocol: https://www.gwtproject.org/doc/latest/DevGuideServerCommunication.html
 */

import { ValidationError } from '../../shared/errors.ts';
import {
  CRONOMETER_MODULE_BASE,
  CRONOMETER_RPC_SERVICE,
  DEFAULT_BIOMETRIC_TYPE,
  DEFAULT_DAY_TYPE,
  DEFAULT_GWT_STRONG_NAME,
  DEFAULT_INTEGER_TYPE,
  DEFAULT_SHORT_TYPE,
  DEFAULT_TIME_TYPE,
  escapeGwtRpcString,
  packGroupOrder,
  parseAddEntryIdResponse,
  unpackGroupOrder,
} from './rpcCore.ts';

const BIOMETRIC_UNIT_DISPLAY_OVERRIDES: Record<string, string> = {
  Valutazione: 'Rating',
  'ore:min': 'hr:min',
  'Scala di Bristol': 'Bristol Scale',
  'unità': 'units',
};

/**
 * Normalizes Cronometer's occasional non-English metric unit labels from `getMetricForest`
 * into clean English display labels while preserving exact Cronometer `unitId` values on the wire.
 */
export function normalizeBiometricUnitLabel(rawLabel: string): string {
  const trimmed = String(rawLabel ?? '').trim();
  if (!trimmed) return '';
  return BIOMETRIC_UNIT_DISPLAY_OVERRIDES[trimmed] ?? trimmed;
}

export interface BiometricCatalogCategory {
  id: number;
  name: string;
  icon: string;
}

export interface BiometricCatalogUnit {
  unitId: number;
  name: string;
  rawName: string;
  conversionFactor: number;
}

export interface BiometricCatalogMetric {
  metricId: number;
  name: string;
  icon: string;
  isDuration: boolean;
  categoryId: number;
  categoryName: string;
  categoryIds: number[];
  units: BiometricCatalogUnit[];
  userId: number;
}

export interface BiometricCatalogData {
  categories: BiometricCatalogCategory[];
  metrics: BiometricCatalogMetric[];
  metricsById: Record<number, BiometricCatalogMetric>;
}

export interface GetMetricForestParams {
  authToken: string;
  userId: number;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `getMetricForest(String authToken, int userId)` payload that
 * fetches Cronometer's biometric categories, metrics, and allowed measurement units.
 */
export function buildGetMetricForestPayload(params: GetMetricForestParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'getMetricForest',
    'java.lang.String/2004016611',
    'I',
    params.authToken,
  ];
  const dataTail: Array<number | string> = [1, 2, 3, 4, 2, 5, 6, 7, params.userId];
  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Parses Cronometer's GWT-RPC v7 `getMetricForest` response (`//OK[...]` or raw JSON array)
 * into biometric categories, metrics, and units while resolving GWT object back-references
 * (including shared `Unit[]` arrays across multi-category metrics like SPO2).
 */
export function parseGetMetricForestResponse(rawResponse: string): BiometricCatalogData | null {
  if (typeof rawResponse !== 'string' || !rawResponse.trim()) return null;
  let jsonSlice = rawResponse.trim();
  if (jsonSlice.startsWith('//OK')) {
    jsonSlice = jsonSlice.slice(4).trim();
  }
  if (!jsonSlice.startsWith('[')) return null;

  let arr: unknown;
  try {
    arr = JSON.parse(jsonSlice);
  } catch {
    return null;
  }
  if (!Array.isArray(arr) || arr.length < 4) return null;

  const stringTable = arr[arr.length - 3];
  if (!Array.isArray(stringTable) || !stringTable.every((s) => typeof s === 'string')) {
    return null;
  }

  const data = arr.slice(0, arr.length - 3);
  let pos = data.length - 1;
  const read = (): unknown => (pos >= 0 ? data[pos--] : undefined);
  const readNum = (): number => {
    const v = read();
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const readStr = (): string => {
    const idx = read();
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 1 && idx <= stringTable.length) {
      return stringTable[idx - 1];
    }
    return '';
  };

  const refs: unknown[] = [];
  const track = <T>(obj: T): T => {
    refs.push(obj);
    return obj;
  };

  const readObject = (): unknown => {
    const tok = read();
    if (tok === 0 || tok === undefined) return null;
    if (typeof tok === 'number' && tok < 0) {
      return refs[-tok - 1] ?? null;
    }
    if (typeof tok !== 'number' || !Number.isInteger(tok) || tok < 1 || tok > stringTable.length) {
      throw new Error('Invalid GWT-RPC metric forest type token');
    }
    const type = stringTable[tok - 1];

    if (type.startsWith('com.cronometer.shared.metrics.MetricForest/')) {
      const obj: Record<string, unknown> = track({});
      obj.categoriesById = readObject();
      obj.metricsByCategoryId = readObject();
      return obj;
    }
    if (type.startsWith('java.util.HashMap/')) {
      const map: Array<[unknown, unknown]> = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        const k = readObject();
        const v = readObject();
        map.push([k, v]);
      }
      return map;
    }
    if (type.startsWith('java.util.ArrayList/')) {
      const list: unknown[] = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        list.push(readObject());
      }
      return list;
    }
    if (type.startsWith('java.lang.Integer/')) {
      return track(Math.trunc(readNum()));
    }
    if (type.startsWith('com.cronometer.shared.metrics.MetricCategory/')) {
      const obj: Record<string, unknown> = track({});
      obj.id = Math.trunc(readNum());
      obj.icon = readStr();
      obj.name = readStr();
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.metrics.Metric/')) {
      const obj: Record<string, unknown> = track({});
      obj.isDuration = Math.trunc(readNum()) !== 0;
      obj.id = Math.trunc(readNum());
      obj.icon = readStr();
      obj.field4 = readNum();
      obj.name = readStr();
      obj.units = readObject();
      obj.userId = Math.trunc(readNum());
      return obj;
    }
    if (type.startsWith('[Lcom.cronometer.shared.entries.models.Unit;/')) {
      const unitArr: unknown[] = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        unitArr.push(readObject());
      }
      return unitArr;
    }
    if (type.startsWith('com.cronometer.shared.entries.models.Unit/')) {
      const obj: Record<string, unknown> = track({});
      obj.conversionFactor = readNum();
      obj.unitId = Math.trunc(readNum());
      obj.name = readStr();
      return obj;
    }
    throw new Error(`Unsupported GWT-RPC metric forest type: ${type}`);
  };

  let root: Record<string, unknown> | null = null;
  try {
    const parsed = readObject();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    root = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const categories: BiometricCatalogCategory[] = [];
  const categoryNameById = new Map<number, string>();
  if (Array.isArray(root.categoriesById)) {
    for (const [rawKey, rawCat] of root.categoriesById as Array<[unknown, unknown]>) {
      if (!rawCat || typeof rawCat !== 'object') continue;
      const rec = rawCat as Record<string, unknown>;
      const id =
        typeof rec.id === 'number' && rec.id > 0
          ? rec.id
          : typeof rawKey === 'number' && rawKey > 0
            ? rawKey
            : 0;
      const name = typeof rec.name === 'string' ? rec.name.trim() : '';
      const icon = typeof rec.icon === 'string' ? rec.icon.trim() : '';
      if (id > 0 && name) {
        categories.push({ id, name, icon });
        categoryNameById.set(id, name);
      }
    }
  }
  categories.sort((a, b) => a.id - b.id);

  const metrics: BiometricCatalogMetric[] = [];
  const metricsById: Record<number, BiometricCatalogMetric> = {};

  if (Array.isArray(root.metricsByCategoryId)) {
    for (const [rawCatId, rawMetricList] of root.metricsByCategoryId as Array<[unknown, unknown]>) {
      const catId = typeof rawCatId === 'number' ? rawCatId : 0;
      const catName = categoryNameById.get(catId) ?? '';
      if (!Array.isArray(rawMetricList)) continue;

      for (const rawMetric of rawMetricList) {
        if (!rawMetric || typeof rawMetric !== 'object') continue;
        const rec = rawMetric as Record<string, unknown>;
        const metricId = typeof rec.id === 'number' ? rec.id : 0;
        const name = typeof rec.name === 'string' ? rec.name.trim() : '';
        if (metricId <= 0 || !name) continue;

        const existing = metricsById[metricId];
        if (existing) {
          if (catId > 0 && !existing.categoryIds.includes(catId)) {
            existing.categoryIds.push(catId);
          }
          continue;
        }

        const rawUnits = Array.isArray(rec.units) ? rec.units : [];
        const units: BiometricCatalogUnit[] = [];
        for (const rawUnit of rawUnits) {
          if (!rawUnit || typeof rawUnit !== 'object') continue;
          const u = rawUnit as Record<string, unknown>;
          const unitId = typeof u.unitId === 'number' ? u.unitId : 0;
          const rawName = typeof u.name === 'string' ? u.name.trim() : '';
          const conversionFactor =
            typeof u.conversionFactor === 'number' && Number.isFinite(u.conversionFactor)
              ? u.conversionFactor
              : 1;
          if (unitId > 0) {
            units.push({
              unitId,
              rawName,
              name: normalizeBiometricUnitLabel(rawName),
              conversionFactor,
            });
          }
        }

        const metric: BiometricCatalogMetric = {
          metricId,
          name,
          icon: typeof rec.icon === 'string' ? rec.icon.trim() : '',
          isDuration: Boolean(rec.isDuration),
          categoryId: catId,
          categoryName: catName,
          categoryIds: catId > 0 ? [catId] : [],
          units,
          userId: typeof rec.userId === 'number' ? rec.userId : 0,
        };
        metrics.push(metric);
        metricsById[metricId] = metric;
      }
    }
  }

  metrics.sort((a, b) => a.name.localeCompare(b.name));
  if (metrics.length === 0) return null;

  return { categories, metrics, metricsById };
}

export interface RecentBiometricEntry {
  entryId: string;
  metricId: number;
  unitId: number;
  amount: number;
  dayIso: string;
  time: string;
  seconds: number;
  group: number;
  order: number;
  userId: number;
}

export interface GetRecentBiometricsParams {
  authToken: string;
  userId: number;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `getRecentBiometrics(String authToken, int userId)` payload.
 */
export function buildGetRecentBiometricsPayload(params: GetRecentBiometricsParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'getRecentBiometrics',
    'java.lang.String/2004016611',
    'I',
    params.authToken,
  ];
  const dataTail: Array<number | string> = [1, 2, 3, 4, 2, 5, 6, 7, params.userId];
  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Parses Cronometer's GWT-RPC v7 `getRecentBiometrics` `ArrayList<Biometric>` response
 * into typed recent biometric items, resolving boxed `Integer`/`Short`/`Day`/`Time` back-references.
 */
export function parseGetRecentBiometricsResponse(rawResponse: string): RecentBiometricEntry[] {
  if (typeof rawResponse !== 'string' || !rawResponse.trim()) return [];
  let jsonSlice = rawResponse.trim();
  if (jsonSlice.startsWith('//OK')) {
    jsonSlice = jsonSlice.slice(4).trim();
  }
  if (!jsonSlice.startsWith('[')) return [];

  let arr: unknown;
  try {
    arr = JSON.parse(jsonSlice);
  } catch {
    return [];
  }
  if (!Array.isArray(arr) || arr.length < 4) return [];

  const stringTable = arr[arr.length - 3];
  if (!Array.isArray(stringTable) || !stringTable.every((s) => typeof s === 'string')) {
    return [];
  }

  const data = arr.slice(0, arr.length - 3);
  let pos = data.length - 1;
  const read = (): unknown => (pos >= 0 ? data[pos--] : undefined);
  const readNum = (): number => {
    const v = read();
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const readStr = (): string | null => {
    const idx = read();
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 1 && idx <= stringTable.length) {
      return stringTable[idx - 1];
    }
    return null;
  };

  const refs: unknown[] = [];
  const track = <T>(obj: T): T => {
    refs.push(obj);
    return obj;
  };

  const pad2 = (n: number): string => String(Math.max(0, Math.trunc(n))).padStart(2, '0');

  const readObject = (): unknown => {
    const tok = read();
    if (tok === 0 || tok === undefined) return null;
    if (typeof tok === 'number' && tok < 0) {
      return refs[-tok - 1] ?? null;
    }
    if (typeof tok !== 'number' || !Number.isInteger(tok) || tok < 1 || tok > stringTable.length) {
      throw new Error('Invalid GWT-RPC recent biometric type token');
    }
    const type = stringTable[tok - 1];

    if (type.startsWith('java.util.ArrayList/')) {
      const list: unknown[] = track([]);
      const size = Math.max(0, Math.trunc(readNum()));
      for (let i = 0; i < size; i++) {
        list.push(readObject());
      }
      return list;
    }
    if (type.startsWith('com.cronometer.shared.biometrics.Biometric/')) {
      const obj: Record<string, unknown> = track({});
      obj.amount = readNum();
      obj.day = readObject();
      obj.externalId = readStr();
      const rawEntryId = read();
      obj.entryId = typeof rawEntryId === 'string' ? rawEntryId : '';
      obj.meta = readStr();
      obj.metricId = Math.trunc(readNum());
      obj.offset = readObject();
      obj.packedOrder = Math.trunc(readNum());
      obj.field9 = readNum();
      obj.field10 = readNum();
      obj.extraIntObj = readObject();
      obj.source = readStr();
      obj.time = readObject();
      obj.unitId = Math.trunc(readNum());
      obj.userId = Math.trunc(readNum());
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.entries.models.Day/')) {
      const obj = track({
        day: Math.trunc(readNum()),
        month: Math.trunc(readNum()),
        year: Math.trunc(readNum()),
      });
      return obj;
    }
    if (type.startsWith('com.cronometer.shared.entries.models.Time/')) {
      const obj = track({
        hour: Math.trunc(readNum()),
        minute: Math.trunc(readNum()),
        second: Math.trunc(readNum()),
      });
      return obj;
    }
    if (type.startsWith('java.lang.Short/')) {
      return track(Math.trunc(readNum()));
    }
    if (type.startsWith('java.lang.Integer/')) {
      return track(Math.trunc(readNum()));
    }
    throw new Error(`Unsupported GWT-RPC recent biometric type: ${type}`);
  };

  let rawList: unknown;
  try {
    rawList = readObject();
  } catch {
    return [];
  }
  if (!Array.isArray(rawList)) return [];

  const entries: RecentBiometricEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const metricId = typeof rec.metricId === 'number' ? rec.metricId : 0;
    const unitId = typeof rec.unitId === 'number' ? rec.unitId : 0;
    const amount = typeof rec.amount === 'number' && Number.isFinite(rec.amount) ? rec.amount : NaN;
    if (metricId <= 0 || unitId <= 0 || !Number.isFinite(amount)) continue;

    const dayObj = rec.day as { day?: number; month?: number; year?: number } | null;
    const dayIso =
      dayObj && dayObj.year && dayObj.month && dayObj.day
        ? `${dayObj.year}-${pad2(dayObj.month)}-${pad2(dayObj.day)}`
        : '';
    const timeObj = rec.time as { hour?: number; minute?: number; second?: number } | null;
    const time =
      timeObj && typeof timeObj.hour === 'number' && typeof timeObj.minute === 'number'
        ? `${pad2(timeObj.hour)}:${pad2(timeObj.minute)}`
        : '';
    const seconds = timeObj && typeof timeObj.second === 'number' ? timeObj.second : 0;
    const packedOrder = typeof rec.packedOrder === 'number' ? rec.packedOrder : 0;
    const { group, order } = unpackGroupOrder(packedOrder);

    entries.push({
      entryId: typeof rec.entryId === 'string' ? rec.entryId : '',
      metricId,
      unitId,
      amount,
      dayIso,
      time,
      seconds,
      group,
      order,
      userId: typeof rec.userId === 'number' ? rec.userId : 0,
    });
  }

  return entries;
}

export interface MutateBiometricParams {
  authToken: string;
  userId: number;
  /** GWT base-64 long ID (`"A"` for addBiometric; real ID like `"B5uqa5"` for editBiometric). */
  entryId?: string;
  metricId: number;
  unitId: number;
  amount: number;
  day: number;
  month: number;
  year: number;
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
  moduleBase?: string;
  gwtStrongName?: string;
  biometricType?: string;
  dayType?: string;
  timeType?: string;
  shortType?: string;
}

function buildBiometricMutationPayload(
  rpcMethod: 'addBiometric' | 'editBiometric',
  params: MutateBiometricParams
): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  if (!Number.isInteger(params.metricId) || params.metricId <= 0) {
    throw new ValidationError('Invalid Cronometer metricId.', 'metricId');
  }
  if (!Number.isInteger(params.unitId) || params.unitId <= 0) {
    throw new ValidationError('Invalid Cronometer biometric unitId.', 'unitId');
  }
  if (!Number.isFinite(params.amount)) {
    throw new ValidationError('Biometric value must be a finite number.', 'amount');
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

  let wireEntryId = 'A';
  if (rpcMethod === 'editBiometric') {
    const cleanId = String(params.entryId ?? '').trim();
    if (!cleanId || cleanId === 'A' || !/^[A-Za-z0-9_$+-]{2,32}$/.test(cleanId)) {
      throw new ValidationError('Invalid or missing Cronometer biometric entryId.', 'entryId');
    }
    wireEntryId = cleanId;
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;
  const biometricType = params.biometricType || DEFAULT_BIOMETRIC_TYPE;
  const dayType = params.dayType || DEFAULT_DAY_TYPE;
  const timeType = params.timeType || DEFAULT_TIME_TYPE;
  const shortType = params.shortType || DEFAULT_SHORT_TYPE;

  const hasExternalId = typeof params.externalId === 'string' && params.externalId.length > 0;
  const hasMeta = typeof params.meta === 'string' && params.meta.length > 0;
  const hasShort = typeof params.shortVal === 'number' && Number.isInteger(params.shortVal);
  const hasExtraIntObj =
    typeof params.extraIntObj === 'number' && Number.isInteger(params.extraIntObj);
  const hasSource = typeof params.source === 'string' && params.source.length > 0;
  const hasTime =
    typeof params.hour === 'number' &&
    Number.isInteger(params.hour) &&
    typeof params.minute === 'number' &&
    Number.isInteger(params.minute);

  const stringTable: string[] = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    rpcMethod,
    'java.lang.String/2004016611',
    biometricType,
    'I',
    params.authToken,
    dayType,
  ];

  const pushStr = (raw: string): number => {
    stringTable.push(raw);
    return stringTable.length;
  };

  const externalIdIdx = hasExternalId ? pushStr(escapeGwtRpcString(params.externalId as string)) : 0;
  const metaIdx = hasMeta ? pushStr(escapeGwtRpcString(params.meta as string)) : 0;
  const shortTypeIdx = hasShort ? pushStr(shortType) : 0;
  const intTypeIdx = hasExtraIntObj ? pushStr(DEFAULT_INTEGER_TYPE) : 0;
  const sourceIdx = hasSource ? pushStr(escapeGwtRpcString(params.source as string)) : 0;
  const timeTypeIdx = hasTime ? pushStr(timeType) : 0;

  const packedGroupOrder = packGroupOrder(params.group, params.order);
  const safeField9 =
    typeof params.field9 === 'number' && Number.isFinite(params.field9) ? params.field9 : 0;
  const safeField10 =
    typeof params.field10 === 'number' && Number.isFinite(params.field10) ? params.field10 : 0;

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
    6,
    params.amount,
    9,
    params.day,
    params.month,
    params.year,
    externalIdIdx,
    wireEntryId,
    metaIdx,
    params.metricId,
  ];

  if (hasShort) {
    dataTail.push(shortTypeIdx, params.shortVal as number);
  } else {
    dataTail.push(0);
  }

  dataTail.push(packedGroupOrder, safeField9, safeField10);

  if (hasExtraIntObj) {
    dataTail.push(intTypeIdx, params.extraIntObj as number);
  } else {
    dataTail.push(0);
  }

  dataTail.push(sourceIdx);

  if (hasTime) {
    const safeHour = Math.max(0, Math.min(23, Math.trunc(params.hour as number)));
    const safeMinute = Math.max(0, Math.min(59, Math.trunc(params.minute as number)));
    const safeSecond = Math.max(0, Math.min(59, Math.trunc(params.second ?? 0)));
    dataTail.push(timeTypeIdx, safeHour, safeMinute, safeSecond);
  } else {
    dataTail.push(0);
  }

  // Cronometer sets Biometric.userId = 0 inside addBiometric/editBiometric and passes userId as arg 3.
  dataTail.push(params.unitId, 0, params.userId);

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}

/**
 * Builds a GWT-RPC v7 `addBiometric` payload matching Cronometer's
 * `CronometerService.addBiometric(String authToken, Biometric biometric, int userId)` wire contract.
 */
export function buildAddBiometricPayload(params: MutateBiometricParams): string {
  return buildBiometricMutationPayload('addBiometric', params);
}

/**
 * Builds a GWT-RPC v7 `editBiometric` payload matching Cronometer's
 * `CronometerService.editBiometric(String authToken, Biometric biometric, int userId)` wire contract.
 */
export function buildEditBiometricPayload(params: MutateBiometricParams): string {
  return buildBiometricMutationPayload('editBiometric', params);
}

/**
 * Extracts the newly created GWT base-64 `entryId` from Cronometer's `addBiometric`
 * response (e.g. `//OK["B5uqa5",[],0,7]` -> `"B5uqa5"`).
 */
export function parseAddBiometricResponse(responseText: string): string | null {
  return parseAddEntryIdResponse(responseText);
}

export interface RemoveMeasurementParams {
  authToken: string;
  userId: number;
  biometricEntryId: string;
  moduleBase?: string;
  gwtStrongName?: string;
}

/**
 * Builds a GWT-RPC v7 `removeMeasurement` payload matching Cronometer's
 * `CronometerService.removeMeasurement(String authToken, long entryId, int userId)` wire contract.
 */
export function buildRemoveMeasurementPayload(params: RemoveMeasurementParams): string {
  if (!/^[0-9a-f]{24,64}$/i.test(params.authToken)) {
    throw new ValidationError('Invalid or missing Cronometer session authToken.', 'authToken');
  }
  if (!Number.isInteger(params.userId) || params.userId <= 0) {
    throw new ValidationError('Invalid Cronometer userId.', 'userId');
  }
  const cleanId = String(params.biometricEntryId ?? '').trim();
  if (!cleanId || !/^[A-Za-z0-9_$+-]{1,32}$/.test(cleanId)) {
    throw new ValidationError('Invalid or missing Cronometer biometric entryId.', 'biometricEntryId');
  }

  const moduleBase = params.moduleBase || CRONOMETER_MODULE_BASE;
  const gwtStrongName = params.gwtStrongName || DEFAULT_GWT_STRONG_NAME;

  const stringTable = [
    moduleBase,
    gwtStrongName,
    CRONOMETER_RPC_SERVICE,
    'removeMeasurement',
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
    cleanId,
    params.userId,
  ];

  return `7|0|${stringTable.length}|${stringTable.join('|')}|${dataTail.join('|')}|`;
}
