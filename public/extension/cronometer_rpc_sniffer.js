(() => {
  // extension-src/cronometer/rpc/rpcCore.ts
  var CRONOMETER_RPC_SERVICE = "com.cronometer.shared.rpc.CronometerService";
  function unpackGroupOrder(packed) {
    const normalized = Math.trunc(packed) >>> 0;
    return {
      group: normalized >>> 16 & 65535,
      order: normalized & 65535
    };
  }
  function extractUserIdFromApiUrl(url) {
    const match = String(url || "").match(/\/api\/v\d+\/user\/(\d+)(?:\/|\?|$)/i);
    if (!match) return void 0;
    const parsed = Number.parseInt(match[1], 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : void 0;
  }
  function parseGwtRpcContextFromBody(body) {
    if (typeof body !== "string" || !body.startsWith("7|0|")) return {};
    const parts = body.split("|");
    const strCount = Number.parseInt(parts[2] ?? "", 10);
    if (!Number.isInteger(strCount) || strCount < 4 || parts.length < 3 + strCount + 5) {
      return {};
    }
    const table = parts.slice(3, 3 + strCount);
    if (table[2] !== CRONOMETER_RPC_SERVICE) {
      return {};
    }
    const result = {};
    if (table[0] && /^https:\/\/cronometer\.com\/cronometer\/$/i.test(table[0])) {
      result.moduleBase = table[0];
    }
    if (table[1] && /^[0-9A-Fa-f]{32}$/.test(table[1])) {
      result.gwtStrongName = table[1];
    }
    for (const entry of table) {
      if (entry.startsWith("com.cronometer.shared.entries.changes.AddEntryChange/")) {
        result.addEntryChangeType = entry;
      } else if (entry.startsWith("com.cronometer.shared.entries.models.Serving/")) {
        result.servingType = entry;
      } else if (entry.startsWith("com.cronometer.shared.exercise.Exercise/")) {
        result.exerciseType = entry;
      } else if (entry.startsWith("com.cronometer.shared.biometrics.Biometric/")) {
        result.biometricType = entry;
      } else if (entry.startsWith("com.cronometer.shared.notes.Note/")) {
        result.noteType = entry;
      } else if (entry.startsWith("com.cronometer.shared.entries.models.Day/")) {
        result.dayType = entry;
      } else if (entry.startsWith("com.cronometer.shared.entries.models.Time/")) {
        result.timeType = entry;
      } else if (entry.startsWith("java.lang.Short/")) {
        result.shortType = entry;
      }
    }
    const data = parts.slice(3 + strCount);
    const paramCount = Number.parseInt(data[4] ?? "", 10);
    if (Number.isInteger(paramCount) && paramCount >= 1 && data.length >= 5 + paramCount * 2) {
      const typeIndices = data.slice(5, 5 + paramCount).map((n) => Number.parseInt(n, 10));
      const argStart = 5 + paramCount;
      const firstType = table[typeIndices[0] - 1] ?? "";
      if (firstType.startsWith("java.lang.String/")) {
        const tokenIdx = Number.parseInt(data[argStart] ?? "", 10);
        const candidateToken = table[tokenIdx - 1] ?? "";
        if (/^[0-9a-f]{24,64}$/i.test(candidateToken)) {
          result.authToken = candidateToken;
        }
      }
      if (paramCount >= 2 && table[typeIndices[1] - 1] === "I") {
        const candidateUserId = Number.parseInt(data[argStart + 1] ?? "", 10);
        if (Number.isInteger(candidateUserId) && candidateUserId > 0) {
          result.userId = candidateUserId;
        }
      }
      if (table[3] === "updateDiary" && result.servingType && result.dayType) {
        const servingIdx = table.indexOf(result.servingType) + 1;
        const dayIdx = table.indexOf(result.dayType) + 1;
        const searchStart = argStart + 2;
        for (let i = searchStart; i + 8 < data.length; i++) {
          if (Number.parseInt(data[i], 10) === servingIdx && Number.parseInt(data[i + 1], 10) === dayIdx) {
            const packed = Number.parseInt(data[i + 8] ?? "", 10);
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

  // extension-src/cronometer/apiProfiles.ts
  function extractGwtRpcMethodName(body) {
    if (typeof body !== "string" || !body.startsWith("7|0|")) return void 0;
    const parts = body.split("|");
    const method = parts[6]?.trim();
    return method && /^[A-Za-z_][A-Za-z0-9_]*$/.test(method) ? method : void 0;
  }
  var STATIC_ASSET_PATH_RE = /\.(?:js|mjs|cjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|map|html?|xml|txt|webmanifest)$/i;
  var STATIC_DIR_PREFIXES = ["/assets/", "/images/", "/img/", "/static/", "/fonts/", "/icons/"];
  function isCronometerApiUrl(url) {
    try {
      const parsed = new URL(url, "https://cronometer.com");
      if (!/(^|\.)cronometer\.com$/i.test(parsed.hostname)) return false;
      const pathname = parsed.pathname || "/";
      if (pathname.startsWith("/api/") || pathname.includes("/cronometer/app") || pathname.includes("/photoupload")) {
        return true;
      }
      if (pathname === "/" || STATIC_ASSET_PATH_RE.test(pathname)) {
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

  // extension-src/cronometer/pageRpcSniffer.ts
  var SNIFFER_SOURCE = "cronometer-sc-sniffer";
  var EXT_SOURCE = "cronometer-sc-ext";
  var MAX_SNIFFER_PREVIEW_CHARS = 4e3;
  var CAPTURED_HEADER_WHITELIST = /* @__PURE__ */ new Set([
    "accept",
    "content-type",
    "x-gwt-module-base",
    "x-gwt-permutation"
  ]);
  var MAX_DAY_INFO_CACHE_ENTRIES = 20;
  var MAX_DAY_INFO_CACHE_ENTRY_CHARS = 512 * 1024;
  var SENSITIVE_FORM_FIELD_RE = /((?:^|[&\n\r])\s*(?:nonce|auth|authtoken|auth_token|token|session|sessionid|csrf|xsrf)\s*=)([^&\n\r]*)/gi;
  function redactTraceRequestBody(rawBody) {
    if (typeof rawBody !== "string" || rawBody.length === 0) return rawBody;
    let sanitized = rawBody;
    if (/^7\|0\|\d+\|/.test(sanitized)) {
      const parts = sanitized.split("|");
      const tableLen = Number.parseInt(parts[2] ?? "", 10);
      if (Number.isInteger(tableLen) && tableLen > 0 && parts.length >= 3 + tableLen) {
        const endIdx = Math.min(parts.length, 3 + tableLen);
        for (let i = 5; i < endIdx; i += 1) {
          if (/^[0-9a-f]{24,64}$/i.test(parts[i])) {
            parts[i] = "[REDACTED]";
          }
        }
        sanitized = parts.join("|");
      }
    }
    sanitized = sanitized.replace(SENSITIVE_FORM_FIELD_RE, "$1[REDACTED]");
    return sanitized;
  }
  var CronometerPageRpcSniffer = class {
    constructor() {
      this.context = {};
      this.watchActive = false;
      this.traceCounter = 0;
      this.dayInfoCache = /* @__PURE__ */ new Map();
      this.patchedWindows = /* @__PURE__ */ new WeakSet();
      this.boundIframes = /* @__PURE__ */ new WeakSet();
    }
    install() {
      if (window.__cronometerRpcSnifferInstalled) return;
      window.__cronometerRpcSnifferInstalled = true;
      this.patchWindow(window);
      this.observeSameOriginIframes();
      window.addEventListener("message", (event) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const data = event.data;
        if (data?.source !== EXT_SOURCE) return;
        if (data.type === "request-rpc-context") {
          this.broadcastContext();
        } else if (data.type === "request-day-info-cache") {
          this.replayDayInfoCache();
        } else if (data.type === "set-watch-mode") {
          this.watchActive = Boolean(data.active);
        }
      });
    }
    patchWindow(targetWin) {
      if (this.patchedWindows.has(targetWin)) return;
      try {
        if (targetWin.location.origin !== window.location.origin && targetWin.location.href !== "about:blank") {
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
    tryPatchIframe(iframe) {
      if (!this.boundIframes.has(iframe)) {
        this.boundIframes.add(iframe);
        iframe.addEventListener("load", () => {
          try {
            if (iframe.contentWindow) {
              this.patchWindow(iframe.contentWindow);
            }
          } catch {
          }
        });
      }
      try {
        if (iframe.contentWindow) {
          this.patchWindow(iframe.contentWindow);
        }
      } catch {
      }
    }
    /**
     * GWT's xsiframe linker runs compiled Cronometer RPC code inside a hidden
     * same-origin iframe, so its XHR calls use that iframe's XMLHttpRequest.prototype.
     */
    observeSameOriginIframes() {
      const scanAll = () => {
        try {
          const frames = document.querySelectorAll("iframe");
          for (const frame of Array.from(frames)) {
            this.tryPatchIframe(frame);
          }
        } catch {
        }
      };
      const startObserver = () => {
        scanAll();
        const root = document.documentElement;
        if (!root || typeof MutationObserver === "undefined") return;
        const observer = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            for (const node of Array.from(mutation.addedNodes)) {
              if (node instanceof HTMLIFrameElement) {
                this.tryPatchIframe(node);
              } else if (node instanceof Element && node.childElementCount > 0) {
                const id = node.id || "";
                if (id.startsWith("cronometer-sc-") || id.startsWith("cronometer-wb-")) {
                  continue;
                }
                if (node.closest('[id^="cronometer-sc-"], [id^="cronometer-wb-"]')) {
                  continue;
                }
                const nested = node.querySelectorAll("iframe");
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
        window.addEventListener("DOMContentLoaded", startObserver, { once: true });
      }
    }
    mergeContext(patch) {
      let changed = false;
      const next = { ...this.context };
      for (const key of Object.keys(patch)) {
        const value = patch[key];
        if (value !== void 0 && next[key] !== value) {
          next[key] = value;
          changed = true;
        }
      }
      if (changed) {
        this.context = next;
        this.broadcastContext();
      }
    }
    broadcastContext() {
      try {
        window.postMessage(
          {
            source: SNIFFER_SOURCE,
            type: "rpc-context",
            context: { ...this.context }
          },
          window.location.origin
        );
      } catch {
      }
    }
    broadcastTrace(trace) {
      try {
        window.postMessage(
          {
            source: SNIFFER_SOURCE,
            type: "network-trace",
            trace
          },
          window.location.origin
        );
      } catch {
      }
    }
    deriveDayInfoCacheKey(rpcBody) {
      if (!rpcBody) return "latest";
      const tail = rpcBody.slice(-120);
      return tail || "latest";
    }
    rememberDayInfoResponse(rpcBody, responseText) {
      if (responseText.length > MAX_DAY_INFO_CACHE_ENTRY_CHARS) {
        return;
      }
      const key = this.deriveDayInfoCacheKey(rpcBody);
      if (this.dayInfoCache.has(key)) {
        this.dayInfoCache.delete(key);
      }
      this.dayInfoCache.set(key, {
        requestBody: rpcBody ? rpcBody.slice(0, 600) : void 0,
        responseText,
        timestamp: Date.now()
      });
      while (this.dayInfoCache.size > MAX_DAY_INFO_CACHE_ENTRIES) {
        const oldestKey = this.dayInfoCache.keys().next().value;
        if (oldestKey === void 0) break;
        this.dayInfoCache.delete(oldestKey);
      }
    }
    replayDayInfoCache() {
      for (const entry of this.dayInfoCache.values()) {
        try {
          window.postMessage(
            {
              source: SNIFFER_SOURCE,
              type: "day-info-loaded",
              timestamp: entry.timestamp,
              requestBody: entry.requestBody,
              responseText: entry.responseText,
              replayed: true
            },
            window.location.origin
          );
        } catch {
        }
      }
    }
    broadcastDayInfoEvent(type, rpcBody, responseText) {
      if (type === "day-info-loaded" && typeof responseText === "string" && responseText.length > 0) {
        this.rememberDayInfoResponse(rpcBody, responseText);
      }
      try {
        window.postMessage(
          {
            source: SNIFFER_SOURCE,
            type,
            timestamp: Date.now(),
            requestBody: rpcBody ? rpcBody.slice(0, 600) : void 0,
            responseText: type === "day-info-loaded" && typeof responseText === "string" && responseText.length > 0 ? responseText : void 0
          },
          window.location.origin
        );
      } catch {
      }
    }
    broadcastDayCompleteEvent(rpcBody, responseText) {
      try {
        window.postMessage(
          {
            source: SNIFFER_SOURCE,
            type: "day-complete-updated",
            timestamp: Date.now(),
            requestBody: rpcBody ? rpcBody.slice(0, 600) : void 0,
            responseText: typeof responseText === "string" && responseText.length > 0 ? responseText : void 0
          },
          window.location.origin
        );
      } catch {
      }
    }
    inspectRequest(url, body, gwtPermutation) {
      try {
        const patch = {};
        const userId = extractUserIdFromApiUrl(url);
        if (userId !== void 0) {
          patch.userId = userId;
        }
        if (gwtPermutation && /^[0-9A-Fa-f]{32}$/.test(gwtPermutation.trim())) {
          patch.gwtPermutation = gwtPermutation.trim();
        }
        if (typeof body === "string" && url.includes("/cronometer/app")) {
          Object.assign(patch, parseGwtRpcContextFromBody(body));
        }
        if (Object.keys(patch).length > 0) {
          this.mergeContext(patch);
        }
      } catch {
      }
    }
    extractSafeHeaders(headers, requestObj) {
      const out = {};
      const collect = (key, val) => {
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
      } else if (headers && typeof headers === "object") {
        for (const [k, v] of Object.entries(headers)) collect(k, v);
      }
      return out;
    }
    readHeader(headers, name) {
      if (!headers) return void 0;
      const target = name.toLowerCase();
      if (headers instanceof Headers) {
        return headers.get(name) ?? void 0;
      }
      if (Array.isArray(headers)) {
        const found = headers.find(([k]) => k.toLowerCase() === target);
        return found ? found[1] : void 0;
      }
      for (const [key, val] of Object.entries(headers)) {
        if (key.toLowerCase() === target) return val;
      }
      return void 0;
    }
    nextTraceId() {
      this.traceCounter += 1;
      return `trace-${Date.now()}-${this.traceCounter}`;
    }
    serializeRequestBody(body) {
      if (typeof body === "string") return body;
      if (body instanceof URLSearchParams) return body.toString();
      if (typeof FormData !== "undefined" && body instanceof FormData) {
        const lines = [];
        body.forEach((value, key) => {
          if (typeof value === "string") {
            lines.push(`${key}=${value}`);
          } else if (value && typeof value === "object" && "size" in value) {
            const fileLike = value;
            lines.push(`${key}=[File: ${fileLike.name || "empty"} (${fileLike.size} B)]`);
          }
        });
        return lines.join("\n");
      }
      return void 0;
    }
    patchFormSubmissions(targetWin) {
      const winWithForm = targetWin;
      const formProto = winWithForm.HTMLFormElement?.prototype;
      const self = this;
      const emitFormTrace = (form) => {
        if (!self.watchActive) return;
        try {
          const rawAction = form.getAttribute("action") || form.action || "";
          if (!rawAction) return;
          const absoluteUrl = new URL(rawAction, window.location.origin).toString();
          if (!isCronometerApiUrl(absoluteUrl)) return;
          const method = (form.method || "POST").toUpperCase();
          const requestBody = redactTraceRequestBody(
            self.serializeRequestBody(new FormData(form))
          );
          self.broadcastTrace({
            id: self.nextTraceId(),
            timestamp: (/* @__PURE__ */ new Date()).toISOString(),
            transport: "form",
            method,
            url: absoluteUrl,
            requestHeaders: form.enctype ? { "content-type": form.enctype } : {},
            requestBody: requestBody?.slice(0, MAX_SNIFFER_PREVIEW_CHARS)
          });
        } catch {
        }
      };
      if (formProto && typeof formProto.submit === "function") {
        const originalSubmit = formProto.submit;
        formProto.submit = function patchedFormSubmit() {
          emitFormTrace(this);
          return originalSubmit.call(this);
        };
      }
      try {
        targetWin.document?.addEventListener(
          "submit",
          (ev) => {
            if (ev.target instanceof HTMLFormElement) {
              emitFormTrace(ev.target);
            }
          },
          true
        );
      } catch {
      }
    }
    patchFetch(targetWin) {
      if (typeof targetWin.fetch !== "function") return;
      const originalFetch = targetWin.fetch.bind(targetWin);
      const self = this;
      targetWin.fetch = function patchedFetch(input, init) {
        let url = "";
        let method = "GET";
        let requestBody;
        let capturedHeaders = {};
        const shouldTrace = self.watchActive;
        try {
          const isReqLike = typeof input === "object" && input !== null && "url" in input && typeof input.url === "string";
          url = typeof input === "string" ? input : isReqLike ? input.url : String(input?.href ?? "");
          method = (init?.method || (isReqLike ? input.method : "GET")).toUpperCase();
          requestBody = self.serializeRequestBody(init?.body);
          const reqHeaders = isReqLike ? input.headers : void 0;
          const perm = self.readHeader(init?.headers, "x-gwt-permutation") ?? (reqHeaders && typeof reqHeaders.get === "function" ? reqHeaders.get("x-gwt-permutation") ?? void 0 : void 0);
          self.inspectRequest(url, init?.body, perm);
          if (shouldTrace && isCronometerApiUrl(url)) {
            capturedHeaders = self.extractSafeHeaders(
              init?.headers,
              isReqLike ? input : void 0
            );
          }
        } catch {
        }
        const rpcMethodForDay = url.includes("/cronometer/app") && requestBody ? extractGwtRpcMethodName(requestBody) : void 0;
        if (rpcMethodForDay === "getDayInfo") {
          self.broadcastDayInfoEvent("day-info-started", requestBody);
        }
        const promise = originalFetch(input, init);
        if (rpcMethodForDay === "getDayInfo") {
          promise.then(
            (res) => res.clone().text().then((text) => self.broadcastDayInfoEvent("day-info-loaded", requestBody, text)).catch(() => self.broadcastDayInfoEvent("day-info-loaded", requestBody))
          ).catch(() => {
          });
        } else if (rpcMethodForDay === "setDayComplete") {
          promise.then(
            (res) => res.clone().text().then((text) => self.broadcastDayCompleteEvent(requestBody, text)).catch(() => self.broadcastDayCompleteEvent(requestBody))
          ).catch(() => {
          });
        }
        if (shouldTrace && url && isCronometerApiUrl(url)) {
          let absoluteUrl = url;
          try {
            absoluteUrl = new URL(url, window.location.origin).toString();
          } catch {
          }
          const rpcMethod = requestBody ? extractGwtRpcMethodName(requestBody) : void 0;
          const safeTraceBody = redactTraceRequestBody(requestBody)?.slice(
            0,
            MAX_SNIFFER_PREVIEW_CHARS
          );
          promise.then((res) => {
            const status = res.status;
            return res.clone().text().then((text) => {
              self.broadcastTrace({
                id: self.nextTraceId(),
                timestamp: (/* @__PURE__ */ new Date()).toISOString(),
                transport: "fetch",
                method,
                url: absoluteUrl,
                status,
                requestHeaders: capturedHeaders,
                requestBody: safeTraceBody,
                responsePreview: text.slice(0, MAX_SNIFFER_PREVIEW_CHARS),
                rpcMethod
              });
            }).catch(() => {
              self.broadcastTrace({
                id: self.nextTraceId(),
                timestamp: (/* @__PURE__ */ new Date()).toISOString(),
                transport: "fetch",
                method,
                url: absoluteUrl,
                status,
                requestHeaders: capturedHeaders,
                requestBody: safeTraceBody,
                rpcMethod
              });
            });
          }).catch(() => {
          });
        }
        return promise;
      };
    }
    patchXmlHttpRequest(targetWin) {
      const winWithXhr = targetWin;
      const proto = winWithXhr.XMLHttpRequest?.prototype;
      if (!proto) return;
      const originalOpen = proto.open;
      const originalSetHeader = proto.setRequestHeader;
      const originalSend = proto.send;
      const self = this;
      proto.open = function patchedOpen(method, url, async, username, password) {
        this.__scMethod = String(method || "GET").toUpperCase();
        this.__scUrl = typeof url === "string" ? url : String(url?.href ?? "");
        this.__scHeaders = {};
        this.__scPermutation = void 0;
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
      proto.setRequestHeader = function patchedSetHeader(name, value) {
        const lower = name.toLowerCase();
        if (lower === "x-gwt-permutation") {
          this.__scPermutation = value;
        }
        if (this.__scHeaders && CAPTURED_HEADER_WHITELIST.has(lower)) {
          this.__scHeaders[lower] = value;
        }
        return originalSetHeader.call(this, name, value);
      };
      proto.send = function patchedSend(body) {
        if (this.__scUrl) {
          self.inspectRequest(this.__scUrl, body, this.__scPermutation);
          const rawBody = self.serializeRequestBody(body);
          const xhrRpcMethod = this.__scUrl.includes("/cronometer/app") && rawBody ? extractGwtRpcMethodName(rawBody) : void 0;
          if (xhrRpcMethod === "getDayInfo") {
            self.broadcastDayInfoEvent("day-info-started", rawBody);
            this.addEventListener(
              "loadend",
              () => {
                let responseText;
                try {
                  if (typeof this.responseText === "string") {
                    responseText = this.responseText;
                  }
                } catch {
                }
                self.broadcastDayInfoEvent("day-info-loaded", rawBody, responseText);
              },
              { once: true }
            );
          } else if (xhrRpcMethod === "setDayComplete") {
            this.addEventListener(
              "loadend",
              () => {
                let responseText;
                try {
                  if (typeof this.responseText === "string") {
                    responseText = this.responseText;
                  }
                } catch {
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
            }
            const method = this.__scMethod || "GET";
            const headers = { ...this.__scHeaders || {} };
            const requestBody = rawBody;
            const rpcMethod = xhrRpcMethod ?? (requestBody ? extractGwtRpcMethodName(requestBody) : void 0);
            const safeTraceBody = redactTraceRequestBody(requestBody)?.slice(
              0,
              MAX_SNIFFER_PREVIEW_CHARS
            );
            const onLoadEnd = () => {
              try {
                const responsePreview = typeof this.responseText === "string" ? this.responseText.slice(0, MAX_SNIFFER_PREVIEW_CHARS) : void 0;
                self.broadcastTrace({
                  id: self.nextTraceId(),
                  timestamp: (/* @__PURE__ */ new Date()).toISOString(),
                  transport: "xhr",
                  method,
                  url: absoluteUrl,
                  status: this.status,
                  requestHeaders: headers,
                  requestBody: safeTraceBody,
                  responsePreview,
                  rpcMethod
                });
              } catch {
              }
            };
            this.addEventListener("loadend", onLoadEnd, { once: true });
          }
        }
        return originalSend.call(this, body ?? null);
      };
    }
  };
  if (typeof window !== "undefined") {
    new CronometerPageRpcSniffer().install();
  }
})();
