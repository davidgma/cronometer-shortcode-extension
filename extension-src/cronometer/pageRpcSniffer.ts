// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Passive MAIN-world content script (document_start) on cronometer.com
 * that observes Cronometer's own fetch/XMLHttpRequest traffic to capture live
 * userId, GWT-RPC session token, permutation header, and serialization hashes,
 * and streams request/response traces when Watch Mode is explicitly enabled.
 * Docs:
 * - Fetch API: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
 * - XMLHttpRequest: https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest
 */

import {
  CapturedNetworkTrace,
  extractGwtRpcMethodName,
  isCronometerApiUrl,
} from './apiProfiles.ts';
import {
  extractUserIdFromApiUrl,
  parseGwtRpcContextFromBody,
  RpcSessionContext,
} from './directRpcProtocol.ts';

const SNIFFER_SOURCE = 'cronometer-sc-sniffer';
const EXT_SOURCE = 'cronometer-sc-ext';
const MAX_SNIFFER_PREVIEW_CHARS = 4000;
const CAPTURED_HEADER_WHITELIST = new Set([
  'accept',
  'content-type',
  'x-gwt-module-base',
  'x-gwt-permutation',
]);

declare global {
  interface Window {
    __cronometerRpcSnifferInstalled?: boolean;
  }
}

interface TrackedXhr extends XMLHttpRequest {
  __scUrl?: string;
  __scMethod?: string;
  __scHeaders?: Record<string, string>;
  __scPermutation?: string;
}

const MAX_DAY_INFO_CACHE_ENTRIES = 20;
const MAX_DAY_INFO_CACHE_ENTRY_CHARS = 512 * 1024;
const SENSITIVE_FORM_FIELD_RE =
  /((?:^|[&\n\r])\s*(?:nonce|auth|authtoken|auth_token|token|session|sessionid|csrf|xsrf)\s*=)([^&\n\r]*)/gi;

/**
 * Redacts sensitive session credentials (GWT-RPC hex authTokens and form/query
 * nonces/tokens) from Watch Mode trace previews while preserving GWT strong names
 * and type descriptors used for API profile learning.
 */
export function redactTraceRequestBody(rawBody: string | undefined): string | undefined {
  if (typeof rawBody !== 'string' || rawBody.length === 0) return rawBody;

  let sanitized = rawBody;

  // GWT-RPC v7 request frames: 7|0|<tableLen>|<moduleBase>|<gwtStrongName>|<entries...>|
  if (/^7\|0\|\d+\|/.test(sanitized)) {
    const parts = sanitized.split('|');
    const tableLen = Number.parseInt(parts[2] ?? '', 10);
    if (Number.isInteger(tableLen) && tableLen > 0 && parts.length >= 3 + tableLen) {
      // Index 3 = moduleBase, index 4 = gwtStrongName; redact hex auth tokens from index 5 onward
      const endIdx = Math.min(parts.length, 3 + tableLen);
      for (let i = 5; i < endIdx; i += 1) {
        if (/^[0-9a-f]{24,64}$/i.test(parts[i])) {
          parts[i] = '[REDACTED]';
        }
      }
      sanitized = parts.join('|');
    }
  }

  // Redact sensitive key=value fields in FormData serialization or URL-encoded bodies
  sanitized = sanitized.replace(SENSITIVE_FORM_FIELD_RE, '$1[REDACTED]');
  return sanitized;
}

interface CachedDayInfoEntry {
  requestBody?: string;
  responseText: string;
  timestamp: number;
}

class CronometerPageRpcSniffer {
  private context: RpcSessionContext = {};
  private watchActive = false;
  private traceCounter = 0;
  private readonly dayInfoCache = new Map<string, CachedDayInfoEntry>();
  private readonly patchedWindows = new WeakSet<Window>();
  private readonly boundIframes = new WeakSet<HTMLIFrameElement>();

  public install(): void {
    if (window.__cronometerRpcSnifferInstalled) return;
    window.__cronometerRpcSnifferInstalled = true;

    this.patchWindow(window);
    this.observeSameOriginIframes();

    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { source?: string; type?: string; active?: boolean } | null;
      if (data?.source !== EXT_SOURCE) return;

      if (data.type === 'request-rpc-context') {
        this.broadcastContext();
      } else if (data.type === 'request-day-info-cache') {
        this.replayDayInfoCache();
      } else if (data.type === 'set-watch-mode') {
        this.watchActive = Boolean(data.active);
      }
    });
  }

  private patchWindow(targetWin: Window): void {
    if (this.patchedWindows.has(targetWin)) return;
    try {
      // Touching location.origin verifies same-origin access before patching
      if (targetWin.location.origin !== window.location.origin && targetWin.location.href !== 'about:blank') {
        return;
      }
    } catch {
      return;
    }
    this.patchedWindows.add(targetWin);
    this.patchFetch(targetWin);
    this.patchXmlHttpRequest(targetWin);
    this.patchFormSubmissions(targetWin);
  }

  private tryPatchIframe(iframe: HTMLIFrameElement): void {
    if (!this.boundIframes.has(iframe)) {
      this.boundIframes.add(iframe);
      iframe.addEventListener('load', () => {
        try {
          if (iframe.contentWindow) {
            this.patchWindow(iframe.contentWindow);
          }
        } catch {
          // Ignore cross-origin iframes
        }
      });
    }
    try {
      if (iframe.contentWindow) {
        this.patchWindow(iframe.contentWindow);
      }
    } catch {
      // Ignore cross-origin iframes
    }
  }

  /**
   * GWT's xsiframe linker runs compiled Cronometer RPC code inside a hidden
   * same-origin iframe, so its XHR calls use that iframe's XMLHttpRequest.prototype.
   */
  private observeSameOriginIframes(): void {
    const scanAll = (): void => {
      try {
        const frames = document.querySelectorAll('iframe');
        for (const frame of Array.from(frames)) {
          this.tryPatchIframe(frame);
        }
      } catch {
        // Passive sniffer must never disrupt host page
      }
    };

    const startObserver = (): void => {
      scanAll();
      const root = document.documentElement;
      if (!root || typeof MutationObserver === 'undefined') return;
      const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of Array.from(mutation.addedNodes)) {
            if (node instanceof HTMLIFrameElement) {
              this.tryPatchIframe(node);
            } else if (node instanceof Element && node.childElementCount > 0) {
              const id = node.id || '';
              if (id.startsWith('cronometer-sc-') || id.startsWith('cronometer-wb-')) {
                continue;
              }
              if (node.closest('[id^="cronometer-sc-"], [id^="cronometer-wb-"]')) {
                continue;
              }
              const nested = node.querySelectorAll('iframe');
              for (const frame of Array.from(nested)) {
                this.tryPatchIframe(frame);
              }
            }
          }
        }
      });
      observer.observe(root, { childList: true, subtree: true });
    };

    if (document.documentElement) {
      startObserver();
    } else {
      window.addEventListener('DOMContentLoaded', startObserver, { once: true });
    }
  }

  private mergeContext(patch: Partial<RpcSessionContext>): void {
    let changed = false;
    const next: RpcSessionContext = { ...this.context };
    for (const key of Object.keys(patch) as Array<keyof RpcSessionContext>) {
      const value = patch[key];
      if (value !== undefined && next[key] !== value) {
        (next as Record<string, unknown>)[key] = value;
        changed = true;
      }
    }
    if (changed) {
      this.context = next;
      this.broadcastContext();
    }
  }

  private broadcastContext(): void {
    try {
      window.postMessage(
        {
          source: SNIFFER_SOURCE,
          type: 'rpc-context',
          context: { ...this.context },
        },
        window.location.origin
      );
    } catch {
      // Ignore cross-origin frame postMessage edge cases
    }
  }

  private broadcastTrace(trace: CapturedNetworkTrace): void {
    try {
      window.postMessage(
        {
          source: SNIFFER_SOURCE,
          type: 'network-trace',
          trace,
        },
        window.location.origin
      );
    } catch {
      // Passive sniffer must never disrupt host page
    }
  }

  private deriveDayInfoCacheKey(rpcBody?: string): string {
    if (!rpcBody) return 'latest';
    const tail = rpcBody.slice(-120);
    return tail || 'latest';
  }

  private rememberDayInfoResponse(rpcBody: string | undefined, responseText: string): void {
    if (responseText.length > MAX_DAY_INFO_CACHE_ENTRY_CHARS) {
      return;
    }
    const key = this.deriveDayInfoCacheKey(rpcBody);
    if (this.dayInfoCache.has(key)) {
      this.dayInfoCache.delete(key);
    }
    this.dayInfoCache.set(key, {
      requestBody: rpcBody ? rpcBody.slice(0, 600) : undefined,
      responseText,
      timestamp: Date.now(),
    });
    while (this.dayInfoCache.size > MAX_DAY_INFO_CACHE_ENTRIES) {
      const oldestKey = this.dayInfoCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.dayInfoCache.delete(oldestKey);
    }
  }

  private replayDayInfoCache(): void {
    for (const entry of this.dayInfoCache.values()) {
      try {
        window.postMessage(
          {
            source: SNIFFER_SOURCE,
            type: 'day-info-loaded',
            timestamp: entry.timestamp,
            requestBody: entry.requestBody,
            responseText: entry.responseText,
            replayed: true,
          },
          window.location.origin
        );
      } catch {
        // Passive sniffer must never disrupt host page
      }
    }
  }

  private broadcastDayInfoEvent(
    type: 'day-info-started' | 'day-info-loaded',
    rpcBody?: string,
    responseText?: string
  ): void {
    if (type === 'day-info-loaded' && typeof responseText === 'string' && responseText.length > 0) {
      this.rememberDayInfoResponse(rpcBody, responseText);
    }
    try {
      window.postMessage(
        {
          source: SNIFFER_SOURCE,
          type,
          timestamp: Date.now(),
          requestBody: rpcBody ? rpcBody.slice(0, 600) : undefined,
          responseText:
            type === 'day-info-loaded' && typeof responseText === 'string' && responseText.length > 0
              ? responseText
              : undefined,
        },
        window.location.origin
      );
    } catch {
      // Passive sniffer must never disrupt host page
    }
  }

  private broadcastDayCompleteEvent(rpcBody?: string, responseText?: string): void {
    try {
      window.postMessage(
        {
          source: SNIFFER_SOURCE,
          type: 'day-complete-updated',
          timestamp: Date.now(),
          requestBody: rpcBody ? rpcBody.slice(0, 600) : undefined,
          responseText:
            typeof responseText === 'string' && responseText.length > 0 ? responseText : undefined,
        },
        window.location.origin
      );
    } catch {
      // Passive sniffer must never disrupt host page
    }
  }

  private inspectRequest(url: string, body: unknown, gwtPermutation?: string): void {
    try {
      const patch: Partial<RpcSessionContext> = {};

      const userId = extractUserIdFromApiUrl(url);
      if (userId !== undefined) {
        patch.userId = userId;
      }

      if (gwtPermutation && /^[0-9A-Fa-f]{32}$/.test(gwtPermutation.trim())) {
        patch.gwtPermutation = gwtPermutation.trim();
      }

      if (typeof body === 'string' && url.includes('/cronometer/app')) {
        Object.assign(patch, parseGwtRpcContextFromBody(body));
      }

      if (Object.keys(patch).length > 0) {
        this.mergeContext(patch);
      }
    } catch {
      // Passive sniffer must never interfere with Cronometer's own network calls
    }
  }

  private extractSafeHeaders(
    headers: HeadersInit | undefined,
    requestObj?: Request
  ): Record<string, string> {
    const out: Record<string, string> = {};
    const collect = (key: string, val: string): void => {
      const lower = key.toLowerCase();
      if (CAPTURED_HEADER_WHITELIST.has(lower)) {
        out[lower] = val;
      }
    };

    if (requestObj) {
      requestObj.headers.forEach((v, k) => collect(k, v));
    }

    if (headers instanceof Headers) {
      headers.forEach((v, k) => collect(k, v));
    } else if (Array.isArray(headers)) {
      for (const [k, v] of headers) collect(k, v);
    } else if (headers && typeof headers === 'object') {
      for (const [k, v] of Object.entries(headers)) collect(k, v);
    }

    return out;
  }

  private readHeader(headers: HeadersInit | undefined, name: string): string | undefined {
    if (!headers) return undefined;
    const target = name.toLowerCase();
    if (headers instanceof Headers) {
      return headers.get(name) ?? undefined;
    }
    if (Array.isArray(headers)) {
      const found = headers.find(([k]) => k.toLowerCase() === target);
      return found ? found[1] : undefined;
    }
    for (const [key, val] of Object.entries(headers)) {
      if (key.toLowerCase() === target) return val;
    }
    return undefined;
  }

  private nextTraceId(): string {
    this.traceCounter += 1;
    return `trace-${Date.now()}-${this.traceCounter}`;
  }

  private serializeRequestBody(body: unknown): string | undefined {
    if (typeof body === 'string') return body;
    if (body instanceof URLSearchParams) return body.toString();
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const lines: string[] = [];
      body.forEach((value, key) => {
        if (typeof value === 'string') {
          lines.push(`${key}=${value}`);
        } else if (value && typeof value === 'object' && 'size' in value) {
          const fileLike = value as File;
          lines.push(`${key}=[File: ${fileLike.name || 'empty'} (${fileLike.size} B)]`);
        }
      });
      return lines.join('\n');
    }
    return undefined;
  }

  private patchFormSubmissions(targetWin: Window): void {
    const winWithForm = targetWin as Window & { HTMLFormElement?: typeof HTMLFormElement };
    const formProto = winWithForm.HTMLFormElement?.prototype;
    const self = this;

    const emitFormTrace = (form: HTMLFormElement): void => {
      if (!self.watchActive) return;
      try {
        const rawAction = form.getAttribute('action') || form.action || '';
        if (!rawAction) return;
        const absoluteUrl = new URL(rawAction, window.location.origin).toString();
        if (!isCronometerApiUrl(absoluteUrl)) return;
        const method = (form.method || 'POST').toUpperCase();
        const requestBody = redactTraceRequestBody(
          self.serializeRequestBody(new FormData(form))
        );
        self.broadcastTrace({
          id: self.nextTraceId(),
          timestamp: new Date().toISOString(),
          transport: 'form',
          method,
          url: absoluteUrl,
          requestHeaders: form.enctype ? { 'content-type': form.enctype } : {},
          requestBody: requestBody?.slice(0, MAX_SNIFFER_PREVIEW_CHARS),
        });
      } catch {
        // Passive sniffer must never disrupt form submission
      }
    };

    if (formProto && typeof formProto.submit === 'function') {
      const originalSubmit = formProto.submit;
      formProto.submit = function patchedFormSubmit(this: HTMLFormElement): void {
        emitFormTrace(this);
        return originalSubmit.call(this);
      };
    }

    try {
      targetWin.document?.addEventListener(
        'submit',
        (ev) => {
          if (ev.target instanceof HTMLFormElement) {
            emitFormTrace(ev.target);
          }
        },
        true
      );
    } catch {
      // Ignore documents without submit support
    }
  }

  private patchFetch(targetWin: Window): void {
    if (typeof targetWin.fetch !== 'function') return;
    const originalFetch = targetWin.fetch.bind(targetWin);
    const self = this;

    targetWin.fetch = function patchedFetch(
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      let url = '';
      let method = 'GET';
      let requestBody: string | undefined;
      let capturedHeaders: Record<string, string> = {};
      const shouldTrace = self.watchActive;

      try {
        const isReqLike =
          typeof input === 'object' &&
          input !== null &&
          'url' in input &&
          typeof (input as Request).url === 'string';
        url =
          typeof input === 'string'
            ? input
            : isReqLike
              ? (input as Request).url
              : String((input as URL)?.href ?? '');
        method = (init?.method || (isReqLike ? (input as Request).method : 'GET')).toUpperCase();
        requestBody = self.serializeRequestBody(init?.body);
        const reqHeaders = isReqLike ? (input as Request).headers : undefined;
        const perm =
          self.readHeader(init?.headers, 'x-gwt-permutation') ??
          (reqHeaders && typeof reqHeaders.get === 'function'
            ? (reqHeaders.get('x-gwt-permutation') ?? undefined)
            : undefined);
        self.inspectRequest(url, init?.body, perm);

        if (shouldTrace && isCronometerApiUrl(url)) {
          capturedHeaders = self.extractSafeHeaders(
            init?.headers,
            isReqLike ? (input as Request) : undefined
          );
        }
      } catch {
        // Never block native fetch
      }

      const rpcMethodForDay =
        url.includes('/cronometer/app') && requestBody
          ? extractGwtRpcMethodName(requestBody)
          : undefined;
      if (rpcMethodForDay === 'getDayInfo') {
        self.broadcastDayInfoEvent('day-info-started', requestBody);
      }

      const promise = originalFetch(input, init);
      if (rpcMethodForDay === 'getDayInfo') {
        promise
          .then((res) =>
            res
              .clone()
              .text()
              .then((text) => self.broadcastDayInfoEvent('day-info-loaded', requestBody, text))
              .catch(() => self.broadcastDayInfoEvent('day-info-loaded', requestBody))
          )
          .catch(() => {
            // Native fetch rejection is handled by caller
          });
      } else if (rpcMethodForDay === 'setDayComplete') {
        promise
          .then((res) =>
            res
              .clone()
              .text()
              .then((text) => self.broadcastDayCompleteEvent(requestBody, text))
              .catch(() => self.broadcastDayCompleteEvent(requestBody))
          )
          .catch(() => {
            // Native fetch rejection is handled by caller
          });
      }

      if (shouldTrace && url && isCronometerApiUrl(url)) {
        let absoluteUrl = url;
        try {
          absoluteUrl = new URL(url, window.location.origin).toString();
        } catch {
          // Keep original URL string if origin resolution fails
        }
        const rpcMethod = requestBody ? extractGwtRpcMethodName(requestBody) : undefined;
        const safeTraceBody = redactTraceRequestBody(requestBody)?.slice(
          0,
          MAX_SNIFFER_PREVIEW_CHARS
        );
        promise
          .then((res) => {
            const status = res.status;
            return res
              .clone()
              .text()
              .then((text) => {
                self.broadcastTrace({
                  id: self.nextTraceId(),
                  timestamp: new Date().toISOString(),
                  transport: 'fetch',
                  method,
                  url: absoluteUrl,
                  status,
                  requestHeaders: capturedHeaders,
                  requestBody: safeTraceBody,
                  responsePreview: text.slice(0, MAX_SNIFFER_PREVIEW_CHARS),
                  rpcMethod,
                });
              })
              .catch(() => {
                self.broadcastTrace({
                  id: self.nextTraceId(),
                  timestamp: new Date().toISOString(),
                  transport: 'fetch',
                  method,
                  url: absoluteUrl,
                  status,
                  requestHeaders: capturedHeaders,
                  requestBody: safeTraceBody,
                  rpcMethod,
                });
              });
          })
          .catch(() => {
            // Native fetch rejection is handled by caller
          });
      }

      return promise;
    };
  }

  private patchXmlHttpRequest(targetWin: Window): void {
    const winWithXhr = targetWin as Window & { XMLHttpRequest?: typeof XMLHttpRequest };
    const proto = winWithXhr.XMLHttpRequest?.prototype;
    if (!proto) return;
    const originalOpen = proto.open;
    const originalSetHeader = proto.setRequestHeader;
    const originalSend = proto.send;
    const self = this;

    proto.open = function patchedOpen(
      this: TrackedXhr,
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null
    ): void {
      this.__scMethod = String(method || 'GET').toUpperCase();
      this.__scUrl = typeof url === 'string' ? url : String(url?.href ?? '');
      this.__scHeaders = {};
      this.__scPermutation = undefined;
      if (arguments.length <= 2) {
        return originalOpen.call(this, method, url, true);
      }
      if (arguments.length === 3) {
        return originalOpen.call(this, method, url, Boolean(async));
      }
      if (arguments.length === 4) {
        return originalOpen.call(this, method, url, Boolean(async), username ?? null);
      }
      return originalOpen.call(
        this,
        method,
        url,
        Boolean(async),
        username ?? null,
        password ?? null
      );
    };

    proto.setRequestHeader = function patchedSetHeader(
      this: TrackedXhr,
      name: string,
      value: string
    ): void {
      const lower = name.toLowerCase();
      if (lower === 'x-gwt-permutation') {
        this.__scPermutation = value;
      }
      if (this.__scHeaders && CAPTURED_HEADER_WHITELIST.has(lower)) {
        this.__scHeaders[lower] = value;
      }
      return originalSetHeader.call(this, name, value);
    };

    proto.send = function patchedSend(
      this: TrackedXhr,
      body?: Document | XMLHttpRequestBodyInit | null
    ): void {
      if (this.__scUrl) {
        self.inspectRequest(this.__scUrl, body, this.__scPermutation);

        const rawBody = self.serializeRequestBody(body);
        const xhrRpcMethod =
          this.__scUrl.includes('/cronometer/app') && rawBody
            ? extractGwtRpcMethodName(rawBody)
            : undefined;
        if (xhrRpcMethod === 'getDayInfo') {
          self.broadcastDayInfoEvent('day-info-started', rawBody);
          this.addEventListener(
            'loadend',
            () => {
              let responseText: string | undefined;
              try {
                if (typeof this.responseText === 'string') {
                  responseText = this.responseText;
                }
              } catch {
                // Ignore non-text XHR response types
              }
              self.broadcastDayInfoEvent('day-info-loaded', rawBody, responseText);
            },
            { once: true }
          );
        } else if (xhrRpcMethod === 'setDayComplete') {
          this.addEventListener(
            'loadend',
            () => {
              let responseText: string | undefined;
              try {
                if (typeof this.responseText === 'string') {
                  responseText = this.responseText;
                }
              } catch {
                // Ignore non-text XHR response types
              }
              self.broadcastDayCompleteEvent(rawBody, responseText);
            },
            { once: true }
          );
        }

        if (self.watchActive && isCronometerApiUrl(this.__scUrl)) {
          let absoluteUrl = this.__scUrl;
          try {
            absoluteUrl = new URL(this.__scUrl, window.location.origin).toString();
          } catch {
            // Keep original URL string if origin resolution fails
          }
          const method = this.__scMethod || 'GET';
          const headers = { ...(this.__scHeaders || {}) };
          const requestBody = rawBody;
          const rpcMethod = xhrRpcMethod ?? (requestBody ? extractGwtRpcMethodName(requestBody) : undefined);

          const safeTraceBody = redactTraceRequestBody(requestBody)?.slice(
            0,
            MAX_SNIFFER_PREVIEW_CHARS
          );

          const onLoadEnd = (): void => {
            try {
              const responsePreview =
                typeof this.responseText === 'string'
                  ? this.responseText.slice(0, MAX_SNIFFER_PREVIEW_CHARS)
                  : undefined;
              self.broadcastTrace({
                id: self.nextTraceId(),
                timestamp: new Date().toISOString(),
                transport: 'xhr',
                method,
                url: absoluteUrl,
                status: this.status,
                requestHeaders: headers,
                requestBody: safeTraceBody,
                responsePreview,
                rpcMethod,
              });
            } catch {
              // Ignore non-text XHR response types (e.g. blob/arraybuffer)
            }
          };

          this.addEventListener('loadend', onLoadEnd, { once: true });
        }
      }
      return originalSend.call(this, body ?? null);
    };
  }
}

if (typeof window !== 'undefined') {
  new CronometerPageRpcSniffer().install();
}
