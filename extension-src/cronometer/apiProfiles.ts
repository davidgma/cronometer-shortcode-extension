// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure domain schemas, redaction helpers, and live trace analyzer for
 * Cronometer's learned REST & GWT-RPC API profiles (Tools -> Watch for ...).
 * Docs:
 * - URL API: https://developer.mozilla.org/en-US/docs/Web/API/URL
 * - Fetch API: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
 */

import {
  CRONOMETER_MODULE_BASE,
  DEFAULT_ADD_ENTRY_CHANGE_TYPE,
  DEFAULT_DAY_TYPE,
  DEFAULT_GWT_STRONG_NAME,
  DEFAULT_SERVING_TYPE,
  DEFAULT_TIME_TYPE,
  parseGwtRpcContextFromBody,
} from './directRpcProtocol.ts';
import { ApiWatchTarget } from './types.ts';

export type ApiProfileKey = Exclude<ApiWatchTarget, 'all'>;

export const WATCH_TARGET_LABELS: Record<ApiWatchTarget, string> = {
  foodSearch: 'Food Search',
  foodData: 'Food Data',
  addServing: 'Add Serving',
  dayData: 'Day / Diary Data',
  all: 'All Cronometer Calls',
};

export const WATCH_TARGET_HINTS: Record<ApiWatchTarget, string> = {
  foodSearch: 'Open Add Food and type a search term in Cronometer',
  foodData: 'Click a food you have not opened yet this session (or refresh first)',
  addServing: 'Add any food serving to your diary in Cronometer',
  dayData: 'Switch to another date in Cronometer to load a day',
  all: 'Perform actions in Cronometer — capturing all API & RPC calls',
};

export interface CapturedNetworkTrace {
  id: string;
  timestamp: string;
  transport: 'fetch' | 'xhr';
  method: string;
  url: string;
  status?: number;
  requestHeaders: Record<string, string>;
  requestBody?: string;
  responsePreview?: string;
  rpcMethod?: string;
  matchedTarget?: ApiProfileKey;
}

export interface FoodSearchProfile {
  urlTemplate: string;
  method: string;
  queryParam: string;
  staticParams: Record<string, string>;
  responseKeys: string[];
  updatedAt: string | null;
  sampleUrl?: string;
  sampleResponsePreview?: string;
}

export interface FoodDataProfile {
  urlTemplate: string;
  method: string;
  responseKeys: string[];
  updatedAt: string | null;
  sampleUrl?: string;
  sampleResponsePreview?: string;
}

export interface AddServingProfile {
  rpcUrl: string;
  moduleBase: string;
  gwtStrongName: string;
  gwtPermutation?: string;
  rpcMethod: string;
  addEntryChangeType: string;
  servingType: string;
  dayType: string;
  timeType: string;
  updatedAt: string | null;
  sampleBodyRedacted?: string;
  sampleResponsePreview?: string;
}

export interface DayDataProfile {
  rpcUrl: string;
  moduleBase: string;
  gwtStrongName: string;
  gwtPermutation?: string;
  rpcMethod: string;
  updatedAt: string | null;
  sampleBodyRedacted?: string;
  sampleResponsePreview?: string;
}

export interface CronometerApiProfiles {
  version: 1;
  foodSearch: FoodSearchProfile;
  foodData: FoodDataProfile;
  addServing: AddServingProfile;
  dayData: DayDataProfile;
  recentCaptures: CapturedNetworkTrace[];
}

export interface ApplyTraceResult {
  updated: boolean;
  matchedKind: ApiProfileKey | null;
  nextProfiles: CronometerApiProfiles;
  summary: string;
}

const MAX_RECENT_CAPTURES = 25;
const MAX_PREVIEW_LEN = 2500;
const SENSITIVE_HEADER_KEYS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key']);

/** Returns the built-in default Cronometer API profiles. */
export function createDefaultApiProfiles(): CronometerApiProfiles {
  return {
    version: 1,
    foodSearch: {
      urlTemplate: 'https://cronometer.com/api/v3/user/{userId}/food-search/string',
      method: 'GET',
      queryParam: 'query',
      staticParams: {
        maxResults: '50',
        sources: 'All',
        categoryId: '0',
        selectedTab: 'ALL',
        type: 'All',
      },
      responseKeys: ['id', 'name', 'displayString', 'measureId', 'source'],
      updatedAt: null,
    },
    foodData: {
      urlTemplate: 'https://cronometer.com/api/v3/food/{foodId}',
      method: 'GET',
      responseKeys: ['id', 'name', 'defaultMeasureId', 'measures', 'nutrients'],
      updatedAt: null,
    },
    addServing: {
      rpcUrl: 'https://cronometer.com/cronometer/app',
      moduleBase: CRONOMETER_MODULE_BASE,
      gwtStrongName: DEFAULT_GWT_STRONG_NAME,
      rpcMethod: 'updateDiary',
      addEntryChangeType: DEFAULT_ADD_ENTRY_CHANGE_TYPE,
      servingType: DEFAULT_SERVING_TYPE,
      dayType: DEFAULT_DAY_TYPE,
      timeType: DEFAULT_TIME_TYPE,
      updatedAt: null,
    },
    dayData: {
      rpcUrl: 'https://cronometer.com/cronometer/app',
      moduleBase: CRONOMETER_MODULE_BASE,
      gwtStrongName: DEFAULT_GWT_STRONG_NAME,
      rpcMethod: 'getDayInfo',
      updatedAt: null,
    },
    recentCaptures: [],
  };
}

/** Safely merges persisted chrome.storage.local data onto default profiles. */
export function mergeStoredApiProfiles(raw: unknown): CronometerApiProfiles {
  const defaults = createDefaultApiProfiles();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Partial<CronometerApiProfiles>;

  return {
    version: 1,
    foodSearch:
      obj.foodSearch && typeof obj.foodSearch === 'object'
        ? {
            ...defaults.foodSearch,
            ...obj.foodSearch,
            staticParams:
              obj.foodSearch.staticParams && typeof obj.foodSearch.staticParams === 'object'
                ? { ...obj.foodSearch.staticParams }
                : defaults.foodSearch.staticParams,
            responseKeys: Array.isArray(obj.foodSearch.responseKeys)
              ? obj.foodSearch.responseKeys.filter((k): k is string => typeof k === 'string')
              : defaults.foodSearch.responseKeys,
          }
        : defaults.foodSearch,
    foodData:
      obj.foodData && typeof obj.foodData === 'object'
        ? {
            ...defaults.foodData,
            ...obj.foodData,
            responseKeys: Array.isArray(obj.foodData.responseKeys)
              ? obj.foodData.responseKeys.filter((k): k is string => typeof k === 'string')
              : defaults.foodData.responseKeys,
          }
        : defaults.foodData,
    addServing:
      obj.addServing && typeof obj.addServing === 'object'
        ? { ...defaults.addServing, ...obj.addServing }
        : defaults.addServing,
    dayData:
      obj.dayData && typeof obj.dayData === 'object'
        ? { ...defaults.dayData, ...obj.dayData }
        : defaults.dayData,
    recentCaptures: Array.isArray(obj.recentCaptures)
      ? obj.recentCaptures
          .filter((item): item is CapturedNetworkTrace => Boolean(item && typeof item === 'object' && typeof item.url === 'string'))
          .slice(0, MAX_RECENT_CAPTURES)
      : [],
  };
}

/** Extracts the RPC method name (e.g. updateDiary, getDay) from a GWT-RPC v7 request body. */
export function extractGwtRpcMethodName(body: string): string | undefined {
  if (typeof body !== 'string' || !body.startsWith('7|0|')) return undefined;
  const parts = body.split('|');
  const method = parts[6]?.trim();
  return method && /^[A-Za-z_][A-Za-z0-9_]*$/.test(method) ? method : undefined;
}

/**
 * Redacts Cronometer's live 32-char session authToken inside a GWT-RPC payload so
 * copied captures can be inspected or shared safely without exposing credentials.
 */
export function redactGwtRpcBody(body: string, explicitToken?: string): string {
  if (typeof body !== 'string' || !body) return '';
  let result = body;
  const parsed = parseGwtRpcContextFromBody(body);
  const tokensToMask = [explicitToken, parsed.authToken].filter(
    (token): token is string => typeof token === 'string' && token.length >= 16
  );

  for (const token of tokensToMask) {
    result = result.split(token).join('<REDACTED_AUTH_TOKEN>');
  }

  // Fallback for GWT-RPC calls whose string table places a 32-char lowercase hex token directly
  if (result.startsWith('7|0|') && !result.includes('<REDACTED_AUTH_TOKEN>')) {
    const parts = result.split('|');
    const strCount = Number.parseInt(parts[2] ?? '', 10);
    if (Number.isInteger(strCount) && strCount > 4) {
      const end = Math.min(parts.length, 3 + strCount);
      for (let i = 5; i < end; i++) {
        if (/^[0-9a-f]{32}$/.test(parts[i])) {
          parts[i] = '<REDACTED_AUTH_TOKEN>';
        }
      }
      result = parts.join('|');
    }
  }

  return result;
}

/** Returns a safe copy of a network trace with auth tokens and sensitive headers stripped. */
export function redactTrace(trace: CapturedNetworkTrace): CapturedNetworkTrace {
  const safeHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(trace.requestHeaders || {})) {
    if (!SENSITIVE_HEADER_KEYS.has(k.toLowerCase())) {
      safeHeaders[k] = v;
    }
  }

  const rawBody = trace.requestBody;
  const safeBody =
    typeof rawBody === 'string'
      ? (rawBody.startsWith('7|0|') ? redactGwtRpcBody(rawBody) : rawBody).slice(0, MAX_PREVIEW_LEN)
      : undefined;

  return {
    ...trace,
    requestHeaders: safeHeaders,
    requestBody: safeBody,
    responsePreview:
      typeof trace.responsePreview === 'string'
        ? trace.responsePreview.slice(0, MAX_PREVIEW_LEN)
        : undefined,
  };
}

/** Determines whether a URL belongs to Cronometer's API or GWT-RPC endpoints. */
export function isCronometerApiUrl(url: string): boolean {
  try {
    const parsed = new URL(url, 'https://cronometer.com');
    if (!/(^|\.)cronometer\.com$/i.test(parsed.hostname)) return false;
    return parsed.pathname.startsWith('/api/') || parsed.pathname.includes('/cronometer/app');
  } catch {
    return false;
  }
}

/** Classifies a Cronometer network trace into one of our known profile categories. */
export function classifyCronometerTrace(
  trace: Pick<CapturedNetworkTrace, 'url' | 'method' | 'requestBody'>
): ApiProfileKey | null {
  let pathname = '';
  try {
    const parsed = new URL(trace.url, 'https://cronometer.com');
    if (!/(^|\.)cronometer\.com$/i.test(parsed.hostname)) return null;
    pathname = parsed.pathname;
  } catch {
    return null;
  }

  if (/\/api\/v\d+\/(?:user\/\d+\/)?food-search/i.test(pathname)) {
    return 'foodSearch';
  }

  if (/\/api\/v\d+\/food\/\d+\/?$/i.test(pathname)) {
    return 'foodData';
  }

  if (pathname.includes('/cronometer/app') && typeof trace.requestBody === 'string') {
    const rpcMethod = extractGwtRpcMethodName(trace.requestBody);
    if (
      rpcMethod === 'updateDiary' ||
      trace.requestBody.includes('AddEntryChange/')
    ) {
      return 'addServing';
    }
    if (
      rpcMethod &&
      /^(get|load|fetch|read).*(day|diary|serving|summary|entries)/i.test(rpcMethod)
    ) {
      return 'dayData';
    }
  }

  if (/\/api\/v\d+\/(?:user\/\d+\/)?(?:diary|day)/i.test(pathname)) {
    return 'dayData';
  }

  return null;
}

function inspectJsonKeys(preview: string | undefined): string[] {
  if (!preview) return [];
  try {
    const parsed = JSON.parse(preview) as unknown;
    const sample = Array.isArray(parsed) ? parsed[0] : parsed;
    if (sample && typeof sample === 'object' && !Array.isArray(sample)) {
      return Object.keys(sample as Record<string, unknown>).slice(0, 20);
    }
  } catch {
    // Truncated JSON previews may not parse cleanly; fall back to regex key extraction
    const keys = new Set<string>();
    const matches = preview.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g);
    for (const m of matches) {
      keys.add(m[1]);
      if (keys.size >= 16) break;
    }
    return Array.from(keys);
  }
  return [];
}

function readHeaderCaseInsensitive(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/**
 * Applies an observed Cronometer network trace to the persisted API profiles
 * according to the active watchTarget, returning the updated profile bundle.
 */
export function applyTraceToApiProfiles(
  current: CronometerApiProfiles,
  rawTrace: CapturedNetworkTrace,
  watchTarget: ApiWatchTarget
): ApplyTraceResult {
  if (!isCronometerApiUrl(rawTrace.url)) {
    return { updated: false, matchedKind: null, nextProfiles: current, summary: '' };
  }

  const rpcMethod =
    rawTrace.rpcMethod ??
    (rawTrace.requestBody ? extractGwtRpcMethodName(rawTrace.requestBody) : undefined);
  const classified = classifyCronometerTrace(rawTrace);

  if (watchTarget !== 'all' && classified !== watchTarget) {
    return { updated: false, matchedKind: null, nextProfiles: current, summary: '' };
  }

  const safeTrace = redactTrace({
    ...rawTrace,
    rpcMethod,
    matchedTarget: classified ?? undefined,
  });

  const next: CronometerApiProfiles = {
    ...current,
    foodSearch: { ...current.foodSearch, staticParams: { ...current.foodSearch.staticParams } },
    foodData: { ...current.foodData },
    addServing: { ...current.addServing },
    dayData: { ...current.dayData },
    recentCaptures: [safeTrace, ...current.recentCaptures].slice(0, MAX_RECENT_CAPTURES),
  };

  const nowIso = safeTrace.timestamp || new Date().toISOString();
  let summary = `Captured ${safeTrace.method} ${safeTrace.rpcMethod ? `RPC ${safeTrace.rpcMethod}` : safeTrace.url}`;

  if (classified === 'foodSearch') {
    const parsedUrl = new URL(rawTrace.url, 'https://cronometer.com');
    const urlTemplate = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/user\/\d+\//i, '/user/{userId}/')}`;
    const staticParams: Record<string, string> = {};
    let queryParam = current.foodSearch.queryParam || 'query';

    for (const [key, value] of parsedUrl.searchParams.entries()) {
      if (/^(query|q|search|term)$/i.test(key)) {
        queryParam = key;
      } else {
        staticParams[key] = value;
      }
    }

    const keys = inspectJsonKeys(rawTrace.responsePreview);
    next.foodSearch = {
      urlTemplate,
      method: rawTrace.method.toUpperCase() || 'GET',
      queryParam,
      staticParams,
      responseKeys: keys.length > 0 ? keys : current.foodSearch.responseKeys,
      updatedAt: nowIso,
      sampleUrl: rawTrace.url,
      sampleResponsePreview: safeTrace.responsePreview,
    };
    summary = `Updated Food Search profile (${urlTemplate})`;
  } else if (classified === 'foodData') {
    const parsedUrl = new URL(rawTrace.url, 'https://cronometer.com');
    const urlTemplate = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/food\/\d+\/?$/i, '/food/{foodId}')}`;
    const keys = inspectJsonKeys(rawTrace.responsePreview);
    next.foodData = {
      urlTemplate,
      method: rawTrace.method.toUpperCase() || 'GET',
      responseKeys: keys.length > 0 ? keys : current.foodData.responseKeys,
      updatedAt: nowIso,
      sampleUrl: rawTrace.url,
      sampleResponsePreview: safeTrace.responsePreview,
    };
    summary = `Updated Food Data profile (${urlTemplate})`;
  } else if (classified === 'addServing' && rawTrace.requestBody) {
    const parsedCtx = parseGwtRpcContextFromBody(rawTrace.requestBody);
    const perm = readHeaderCaseInsensitive(rawTrace.requestHeaders, 'x-gwt-permutation');
    const modBase =
      readHeaderCaseInsensitive(rawTrace.requestHeaders, 'x-gwt-module-base') ||
      parsedCtx.moduleBase;
    next.addServing = {
      rpcUrl: rawTrace.url.split('?')[0],
      moduleBase: modBase || current.addServing.moduleBase,
      gwtStrongName: parsedCtx.gwtStrongName || current.addServing.gwtStrongName,
      gwtPermutation: perm || current.addServing.gwtPermutation,
      rpcMethod: rpcMethod || current.addServing.rpcMethod,
      addEntryChangeType: parsedCtx.addEntryChangeType || current.addServing.addEntryChangeType,
      servingType: parsedCtx.servingType || current.addServing.servingType,
      dayType: parsedCtx.dayType || current.addServing.dayType,
      timeType: parsedCtx.timeType || current.addServing.timeType,
      updatedAt: nowIso,
      sampleBodyRedacted: safeTrace.requestBody,
      sampleResponsePreview: safeTrace.responsePreview,
    };
    summary = `Updated Add Serving RPC profile (${next.addServing.rpcMethod})`;
  } else if (classified === 'dayData') {
    const parsedCtx = rawTrace.requestBody
      ? parseGwtRpcContextFromBody(rawTrace.requestBody)
      : {};
    const perm = readHeaderCaseInsensitive(rawTrace.requestHeaders, 'x-gwt-permutation');
    const modBase =
      readHeaderCaseInsensitive(rawTrace.requestHeaders, 'x-gwt-module-base') ||
      parsedCtx.moduleBase;
    next.dayData = {
      rpcUrl: rawTrace.url.split('?')[0],
      moduleBase: modBase || current.dayData.moduleBase,
      gwtStrongName: parsedCtx.gwtStrongName || current.dayData.gwtStrongName,
      gwtPermutation: perm || current.dayData.gwtPermutation,
      rpcMethod: rpcMethod || current.dayData.rpcMethod,
      updatedAt: nowIso,
      sampleBodyRedacted: safeTrace.requestBody,
      sampleResponsePreview: safeTrace.responsePreview,
    };
    summary = `Updated Day / Diary Data profile (${next.dayData.rpcMethod})`;
  }

  return {
    updated: true,
    matchedKind: classified,
    nextProfiles: next,
    summary,
  };
}

/** Builds a concrete Cronometer food-search URL from the learned FoodSearchProfile. */
export function buildFoodSearchUrl(
  profile: FoodSearchProfile,
  userId: number,
  query: string
): string {
  const base = profile.urlTemplate.replace('{userId}', encodeURIComponent(String(userId)));
  const url = new URL(base);
  url.searchParams.set(profile.queryParam || 'query', query);
  for (const [k, v] of Object.entries(profile.staticParams || {})) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

/** Builds a concrete Cronometer food-details URL from the learned FoodDataProfile. */
export function buildFoodDataUrl(profile: FoodDataProfile, foodId: number): string {
  return profile.urlTemplate.replace('{foodId}', encodeURIComponent(String(foodId)));
}
