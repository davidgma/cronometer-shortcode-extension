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
  exercise: 'Exercises (Search / Add / Edit / Delete)',
  all: 'All Cronometer Calls',
};

export const WATCH_TARGET_HINTS: Record<ApiWatchTarget, string> = {
  foodSearch: 'Open Add Food and type a search term in Cronometer',
  foodData: 'Click a food you have not opened yet this session (or refresh first)',
  addServing: 'Add any food serving to your diary in Cronometer',
  dayData: 'Switch to another date in Cronometer to load a day',
  exercise: 'Search, add, edit, and delete an exercise in Cronometer — click Stop when done',
  all: 'Perform actions in Cronometer — capturing all API & RPC calls',
};

export interface CapturedNetworkTrace {
  id: string;
  timestamp: string;
  transport: 'fetch' | 'xhr' | 'form';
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

export interface ExerciseProfile {
  endpoints: string[];
  rpcMethods: string[];
  captureCount: number;
  updatedAt: string | null;
  sampleUrl?: string;
  sampleBodyRedacted?: string;
  sampleResponsePreview?: string;
}

export interface CronometerApiProfiles {
  version: 1;
  foodSearch: FoodSearchProfile;
  foodData: FoodDataProfile;
  addServing: AddServingProfile;
  dayData: DayDataProfile;
  exercise: ExerciseProfile;
  recentCaptures: CapturedNetworkTrace[];
}

export interface ApplyTraceResult {
  updated: boolean;
  matchedKind: ApiProfileKey | null;
  nextProfiles: CronometerApiProfiles;
  summary: string;
}

const MAX_RECENT_CAPTURES = 60;
const MAX_PREVIEW_LEN = 4000;
const SENSITIVE_HEADER_KEYS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key']);
const CRONOMETER_HOST_RE = /(^|\.)cronometer\.com$/i;

/**
 * Returns true only for absolute HTTPS URLs targeting cronometer.com (or its subdomains)
 * without embedded userinfo credentials.
 */
export function isSafeCronometerHttpsUrl(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      CRONOMETER_HOST_RE.test(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Validates a persisted or imported Cronometer endpoint URL (or template containing
 * `{userId}`/`{foodId}` placeholders) and falls back to the trusted built-in default
 * if the URL is malformed or points off-origin.
 */
export function sanitizeCronometerUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  return isSafeCronometerHttpsUrl(trimmed) ? trimmed : fallback;
}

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
    exercise: {
      endpoints: [],
      rpcMethods: [],
      captureCount: 0,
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
            urlTemplate: sanitizeCronometerUrl(
              obj.foodSearch.urlTemplate,
              defaults.foodSearch.urlTemplate
            ),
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
            urlTemplate: sanitizeCronometerUrl(
              obj.foodData.urlTemplate,
              defaults.foodData.urlTemplate
            ),
            responseKeys: Array.isArray(obj.foodData.responseKeys)
              ? obj.foodData.responseKeys.filter((k): k is string => typeof k === 'string')
              : defaults.foodData.responseKeys,
          }
        : defaults.foodData,
    addServing:
      obj.addServing && typeof obj.addServing === 'object'
        ? {
            ...defaults.addServing,
            ...obj.addServing,
            rpcUrl: sanitizeCronometerUrl(obj.addServing.rpcUrl, defaults.addServing.rpcUrl),
            moduleBase: sanitizeCronometerUrl(
              obj.addServing.moduleBase,
              defaults.addServing.moduleBase
            ),
          }
        : defaults.addServing,
    dayData:
      obj.dayData && typeof obj.dayData === 'object'
        ? {
            ...defaults.dayData,
            ...obj.dayData,
            rpcUrl: sanitizeCronometerUrl(obj.dayData.rpcUrl, defaults.dayData.rpcUrl),
            moduleBase: sanitizeCronometerUrl(
              obj.dayData.moduleBase,
              defaults.dayData.moduleBase
            ),
          }
        : defaults.dayData,
    exercise:
      obj.exercise && typeof obj.exercise === 'object'
        ? {
            ...defaults.exercise,
            ...obj.exercise,
            endpoints: Array.isArray(obj.exercise.endpoints)
              ? obj.exercise.endpoints.filter((e): e is string => typeof e === 'string')
              : defaults.exercise.endpoints,
            rpcMethods: Array.isArray(obj.exercise.rpcMethods)
              ? obj.exercise.rpcMethods.filter((m): m is string => typeof m === 'string')
              : defaults.exercise.rpcMethods,
            captureCount:
              typeof obj.exercise.captureCount === 'number' && Number.isFinite(obj.exercise.captureCount)
                ? obj.exercise.captureCount
                : 0,
          }
        : defaults.exercise,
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

/** Returns a safe copy of a network trace with auth tokens, nonces, and sensitive headers stripped. */
export function redactTrace(trace: CapturedNetworkTrace): CapturedNetworkTrace {
  const safeHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(trace.requestHeaders || {})) {
    if (!SENSITIVE_HEADER_KEYS.has(k.toLowerCase())) {
      safeHeaders[k] = v;
    }
  }

  const rawBody = trace.requestBody;
  let safeBody: string | undefined;
  if (typeof rawBody === 'string') {
    const base = rawBody.startsWith('7|0|') ? redactGwtRpcBody(rawBody) : rawBody;
    safeBody = base
      .replace(/(\bnonce\s*=\s*)[0-9a-f]{16,64}\b/gi, '$1<REDACTED_NONCE>')
      .replace(/("nonce"\s*:\s*")[0-9a-f]{16,64}(")/gi, '$1<REDACTED_NONCE>$2')
      .replace(/(name="nonce"\r?\n\r?\n)[0-9a-f]{16,64}/gi, '$1<REDACTED_NONCE>')
      .slice(0, MAX_PREVIEW_LEN);
  }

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

const STATIC_ASSET_PATH_RE =
  /\.(?:js|mjs|cjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|map|html?|xml|txt|webmanifest)$/i;
const STATIC_DIR_PREFIXES = ['/assets/', '/images/', '/img/', '/static/', '/fonts/', '/icons/'];

/** Determines whether a URL belongs to Cronometer's API, GWT-RPC, or form endpoints (excluding static assets). */
export function isCronometerApiUrl(url: string): boolean {
  try {
    const parsed = new URL(url, 'https://cronometer.com');
    if (!/(^|\.)cronometer\.com$/i.test(parsed.hostname)) return false;
    const pathname = parsed.pathname || '/';
    if (
      pathname.startsWith('/api/') ||
      pathname.includes('/cronometer/app') ||
      pathname.includes('/photoupload')
    ) {
      return true;
    }
    if (pathname === '/' || STATIC_ASSET_PATH_RE.test(pathname)) {
      return false;
    }
    const lowerPath = pathname.toLowerCase();
    if (STATIC_DIR_PREFIXES.some((prefix) => lowerPath.startsWith(prefix))) {
      return false;
    }
    return true;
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

  if (/\/api\/v\d+\/(?:user\/\d+\/)?(?:exercise|exercises|activity|activities|workout)/i.test(pathname)) {
    return 'exercise';
  }

  if (pathname.includes('/cronometer/app') && typeof trace.requestBody === 'string') {
    const rpcMethod = extractGwtRpcMethodName(trace.requestBody);
    if (
      (rpcMethod && /exercise|activity|workout/i.test(rpcMethod)) ||
      /models\.Exercise\/|ExerciseEntry\/|RemoveExercise/i.test(trace.requestBody)
    ) {
      return 'exercise';
    }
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

  // In Exercise watch mode, capture every relevant REST, RPC, or form call (excluding keepAlive noise)
  // so multi-step Search / Estimate / Add / Edit / Delete workflows are recorded in one pass.
  const isExerciseSessionMatch =
    watchTarget === 'exercise' &&
    rpcMethod !== 'keepAlive' &&
    (classified === 'exercise' ||
      Boolean(rpcMethod) ||
      rawTrace.transport === 'form' ||
      rawTrace.method.toUpperCase() !== 'GET' ||
      /\/api\//i.test(rawTrace.url));

  if (watchTarget !== 'all' && !isExerciseSessionMatch && classified !== watchTarget) {
    return { updated: false, matchedKind: null, nextProfiles: current, summary: '' };
  }

  const effectiveMatchedTarget: ApiProfileKey | undefined =
    watchTarget === 'exercise' ? 'exercise' : (classified ?? undefined);

  const safeTrace = redactTrace({
    ...rawTrace,
    rpcMethod,
    matchedTarget: effectiveMatchedTarget,
  });

  const next: CronometerApiProfiles = {
    ...current,
    foodSearch: { ...current.foodSearch, staticParams: { ...current.foodSearch.staticParams } },
    foodData: { ...current.foodData },
    addServing: { ...current.addServing },
    dayData: { ...current.dayData },
    exercise: {
      ...current.exercise,
      endpoints: [...current.exercise.endpoints],
      rpcMethods: [...current.exercise.rpcMethods],
    },
    recentCaptures: [safeTrace, ...current.recentCaptures].slice(0, MAX_RECENT_CAPTURES),
  };

  const nowIso = safeTrace.timestamp || new Date().toISOString();
  let summary = `Captured ${safeTrace.method} ${safeTrace.rpcMethod ? `RPC ${safeTrace.rpcMethod}` : safeTrace.url}`;

  if (watchTarget === 'exercise' || classified === 'exercise') {
    const parsedUrl = new URL(rawTrace.url, 'https://cronometer.com');
    const endpoint = `${rawTrace.method.toUpperCase()} ${parsedUrl.pathname}`;
    const endpoints = next.exercise.endpoints.includes(endpoint)
      ? next.exercise.endpoints
      : [...next.exercise.endpoints, endpoint].slice(-20);
    const rpcMethods =
      rpcMethod && !next.exercise.rpcMethods.includes(rpcMethod)
        ? [...next.exercise.rpcMethods, rpcMethod].slice(-20)
        : next.exercise.rpcMethods;
    next.exercise = {
      endpoints,
      rpcMethods,
      captureCount: next.exercise.captureCount + 1,
      updatedAt: nowIso,
      sampleUrl: rawTrace.url,
      sampleBodyRedacted: safeTrace.requestBody,
      sampleResponsePreview: safeTrace.responsePreview,
    };
    summary = `Captured Exercise trace (${rpcMethod ? `RPC ${rpcMethod}` : endpoint})`;
  } else if (classified === 'foodSearch') {
    const parsedUrl = new URL(rawTrace.url, 'https://cronometer.com');
    const urlTemplate = sanitizeCronometerUrl(
      `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/user\/\d+\//i, '/user/{userId}/')}`,
      current.foodSearch.urlTemplate
    );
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
    const urlTemplate = sanitizeCronometerUrl(
      `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/food\/\d+\/?$/i, '/food/{foodId}')}`,
      current.foodData.urlTemplate
    );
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
    const resolvedRpcUrl = new URL(rawTrace.url, 'https://cronometer.com');
    next.addServing = {
      rpcUrl: sanitizeCronometerUrl(
        `${resolvedRpcUrl.origin}${resolvedRpcUrl.pathname}`,
        current.addServing.rpcUrl
      ),
      moduleBase: sanitizeCronometerUrl(modBase, current.addServing.moduleBase),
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
    const resolvedRpcUrl = new URL(rawTrace.url, 'https://cronometer.com');
    next.dayData = {
      rpcUrl: sanitizeCronometerUrl(
        `${resolvedRpcUrl.origin}${resolvedRpcUrl.pathname}`,
        current.dayData.rpcUrl
      ),
      moduleBase: sanitizeCronometerUrl(modBase, current.dayData.moduleBase),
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
    matchedKind: effectiveMatchedTarget ?? null,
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
  const safeTemplate = sanitizeCronometerUrl(
    profile.urlTemplate,
    createDefaultApiProfiles().foodSearch.urlTemplate
  );
  const base = safeTemplate.replace('{userId}', encodeURIComponent(String(userId)));
  const url = new URL(base);
  url.searchParams.set(profile.queryParam || 'query', query);
  for (const [k, v] of Object.entries(profile.staticParams || {})) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

/** Builds a concrete Cronometer food-details URL from the learned FoodDataProfile. */
export function buildFoodDataUrl(profile: FoodDataProfile, foodId: number): string {
  const safeTemplate = sanitizeCronometerUrl(
    profile.urlTemplate,
    createDefaultApiProfiles().foodData.urlTemplate
  );
  return safeTemplate.replace('{foodId}', encodeURIComponent(String(foodId)));
}
