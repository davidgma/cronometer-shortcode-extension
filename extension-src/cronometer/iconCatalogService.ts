// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP icon catalog service that lazily loads bundled offline Lucide SVG
 * and Unicode emoji catalogs from extension/data/, merges optional jsDelivr CDN
 * refreshes cached in chrome.storage.local, and provides ranked multi-token search.
 * Docs:
 * - Chrome runtime.getURL: https://developer.chrome.com/docs/extensions/reference/api/runtime#method-getURL
 * - Lucide Static CDN: https://cdn.jsdelivr.net/npm/lucide-static@latest/tags.json
 */

import {
  FetchLucideSvgResponse,
  FetchLucideTagsResponse,
  MessageBusPort,
} from '../infrastructure/messageBus.ts';
import { StorageRepositoryPort } from '../infrastructure/storageRepository.ts';
import { getChromeApi } from '../shared/chromeEnv.ts';
import {
  BUILTIN_LUCIDE_INNER_SVGS,
  isValidLucideIconName,
  sanitizeLucideInnerSvg,
} from './iconEngine.ts';

const LUCIDE_CDN_CACHE_KEY = 'sc_lucide_cdn_cache';

export interface LucideCatalogEntry {
  name: string;
  tags: string;
  searchText: string;
  fromCdnOnly: boolean;
}

export interface EmojiCatalogEntry {
  unicode: string;
  label: string;
  tags: string;
  searchText: string;
}

export interface IconCatalogStatus {
  lucideLoaded: boolean;
  emojiLoaded: boolean;
  lucideError: string | null;
  emojiError: string | null;
  bundledVersion: string;
  totalLucideCount: number;
  totalEmojiCount: number;
  cdnRefreshedAt: string | null;
  extraCdnCount: number;
  refreshingCdn: boolean;
}

interface StoredLucideCdnCache {
  fetchedAt?: string;
  tags?: Record<string, string[]>;
  svgs?: Record<string, string>;
}

interface RawLucideCatalogFile {
  version?: string;
  icons?: Array<[string, string, string]>;
}

interface RawEmojiCatalogFile {
  emojis?: Array<[string, string, string]>;
}

export interface IconCatalogServicePort {
  ensureLucideLoaded(): Promise<void>;
  ensureEmojiLoaded(): Promise<void>;
  getLucideInnerSvg(name: string): string | null;
  ensureLucideSvg(name: string): Promise<string | null>;
  searchLucide(
    query: string,
    limit?: number
  ): { items: LucideCatalogEntry[]; totalMatches: number };
  searchEmoji(
    query: string,
    limit?: number
  ): { items: EmojiCatalogEntry[]; totalMatches: number };
  refreshLucideFromCdn(): Promise<{ totalCount: number; addedCount: number; fetchedAt: string }>;
  getStatus(): IconCatalogStatus;
  onChange(listener: () => void): () => void;
  dispose(): void;
}

/** Pure multi-token ranked search for Lucide icon catalog entries. */
export function filterLucideEntries(
  entries: readonly LucideCatalogEntry[],
  query: string,
  limit = 120
): { items: LucideCatalogEntry[]; totalMatches: number } {
  const tokens = String(query ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return {
      items: entries.slice(0, limit),
      totalMatches: entries.length,
    };
  }

  const exact: LucideCatalogEntry[] = [];
  const prefix: LucideCatalogEntry[] = [];
  const nameHit: LucideCatalogEntry[] = [];
  const tagHit: LucideCatalogEntry[] = [];
  const joined = tokens.join('-');

  for (const entry of entries) {
    let matchesAll = true;
    for (const token of tokens) {
      if (!entry.searchText.includes(token)) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;

    if (entry.name === joined || entry.name === tokens[0]) {
      exact.push(entry);
    } else if (entry.name.startsWith(joined) || entry.name.startsWith(tokens[0])) {
      prefix.push(entry);
    } else if (tokens.every((t) => entry.name.includes(t))) {
      nameHit.push(entry);
    } else {
      tagHit.push(entry);
    }
  }

  const combined = [...exact, ...prefix, ...nameHit, ...tagHit];
  return {
    items: combined.slice(0, limit),
    totalMatches: combined.length,
  };
}

/** Pure multi-token ranked search for Unicode emoji catalog entries. */
export function filterEmojiEntries(
  entries: readonly EmojiCatalogEntry[],
  query: string,
  limit = 160
): { items: EmojiCatalogEntry[]; totalMatches: number } {
  const tokens = String(query ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return {
      items: entries.slice(0, limit),
      totalMatches: entries.length,
    };
  }

  const labelHit: EmojiCatalogEntry[] = [];
  const tagHit: EmojiCatalogEntry[] = [];

  for (const entry of entries) {
    let matchesAll = true;
    for (const token of tokens) {
      if (!entry.searchText.includes(token)) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;
    if (tokens.every((t) => entry.label.includes(t))) {
      labelHit.push(entry);
    } else {
      tagHit.push(entry);
    }
  }

  const combined = [...labelHit, ...tagHit];
  return {
    items: combined.slice(0, limit),
    totalMatches: combined.length,
  };
}

export class IconCatalogService implements IconCatalogServicePort {
  private readonly storage: StorageRepositoryPort;
  private readonly messageBus: MessageBusPort;

  private lucideLoaded = false;
  private lucideLoadPromise: Promise<void> | null = null;
  private lucideError: string | null = null;
  private emojiLoaded = false;
  private emojiLoadPromise: Promise<void> | null = null;
  private emojiError: string | null = null;
  private refreshingCdn = false;

  private bundledVersion = '1.96.0';
  private bundledLucideEntries: LucideCatalogEntry[] = [];
  private mergedLucideEntries: LucideCatalogEntry[] = [];
  private readonly bundledSvgMap = new Map<string, string>();
  private readonly cdnSvgMap = new Map<string, string>();
  private readonly pendingSvgFetches = new Map<string, Promise<string | null>>();
  private cdnTagsMap: Record<string, string[]> = {};
  private cdnRefreshedAt: string | null = null;
  private extraCdnCount = 0;

  private emojiEntries: EmojiCatalogEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  constructor(storage: StorageRepositoryPort, messageBus: MessageBusPort) {
    this.storage = storage;
    this.messageBus = messageBus;
  }

  public onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getStatus(): IconCatalogStatus {
    return {
      lucideLoaded: this.lucideLoaded,
      emojiLoaded: this.emojiLoaded,
      lucideError: this.lucideError,
      emojiError: this.emojiError,
      bundledVersion: this.bundledVersion,
      totalLucideCount: this.mergedLucideEntries.length,
      totalEmojiCount: this.emojiEntries.length,
      cdnRefreshedAt: this.cdnRefreshedAt,
      extraCdnCount: this.extraCdnCount,
      refreshingCdn: this.refreshingCdn,
    };
  }

  public getLucideInnerSvg(name: string): string | null {
    return (
      this.bundledSvgMap.get(name) ??
      this.cdnSvgMap.get(name) ??
      BUILTIN_LUCIDE_INNER_SVGS[name] ??
      null
    );
  }

  public async ensureLucideLoaded(): Promise<void> {
    if (this.disposed || this.lucideLoaded) return;
    if (this.lucideLoadPromise) return this.lucideLoadPromise;

    this.lucideError = null;
    this.lucideLoadPromise = (async () => {
      try {
        const [bundledFile, stored] = await Promise.all([
          this.fetchBundledAsset<RawLucideCatalogFile>('data/lucide-catalog.json'),
          this.storage.get<{ [LUCIDE_CDN_CACHE_KEY]?: StoredLucideCdnCache }>([
            LUCIDE_CDN_CACHE_KEY,
          ]),
        ]);
        if (this.disposed) return;

        if (!bundledFile || !Array.isArray(bundledFile.icons) || bundledFile.icons.length === 0) {
          throw new Error('Bundled data/lucide-catalog.json is missing or empty.');
        }

        if (bundledFile.version) {
          this.bundledVersion = String(bundledFile.version);
        }

        const bundledList: LucideCatalogEntry[] = [];
        this.bundledSvgMap.clear();
        for (const row of bundledFile.icons) {
          if (!Array.isArray(row) || row.length < 3) continue;
          const [name, tags, innerSvg] = row;
          if (!isValidLucideIconName(name) || typeof innerSvg !== 'string') continue;
          const tagsStr = typeof tags === 'string' ? tags : '';
          this.bundledSvgMap.set(name, innerSvg);
          bundledList.push({
            name,
            tags: tagsStr,
            searchText: `${name} ${tagsStr}`.toLowerCase(),
            fromCdnOnly: false,
          });
        }
        this.bundledLucideEntries = bundledList;

        const cache = stored[LUCIDE_CDN_CACHE_KEY];
        if (cache && typeof cache === 'object') {
          this.cdnRefreshedAt = typeof cache.fetchedAt === 'string' ? cache.fetchedAt : null;
          if (cache.tags && typeof cache.tags === 'object') {
            this.cdnTagsMap = cache.tags;
          }
          if (cache.svgs && typeof cache.svgs === 'object') {
            for (const [k, v] of Object.entries(cache.svgs)) {
              const safe = sanitizeLucideInnerSvg(v);
              if (isValidLucideIconName(k) && safe) {
                this.cdnSvgMap.set(k, safe);
              }
            }
          }
        }

        this.rebuildMergedLucideList();
        this.lucideLoaded = true;
        this.lucideError = null;
        this.emitChange();
      } catch (err) {
        if (this.disposed) return;
        const message = err instanceof Error ? err.message : String(err);
        this.lucideError = `Could not load bundled Lucide catalog (${message}).`;
        console.warn('[IconCatalog] Failed to load bundled Lucide catalog:', err);
        this.emitChange();
      } finally {
        this.lucideLoadPromise = null;
      }
    })();

    return this.lucideLoadPromise;
  }

  public async ensureEmojiLoaded(): Promise<void> {
    if (this.disposed || this.emojiLoaded) return;
    if (this.emojiLoadPromise) return this.emojiLoadPromise;

    this.emojiError = null;
    this.emojiLoadPromise = (async () => {
      try {
        const bundledFile = await this.fetchBundledAsset<RawEmojiCatalogFile>(
          'data/emoji-catalog.json'
        );
        if (this.disposed) return;
        if (!bundledFile || !Array.isArray(bundledFile.emojis) || bundledFile.emojis.length === 0) {
          throw new Error('Bundled data/emoji-catalog.json is missing or empty.');
        }
        const list: EmojiCatalogEntry[] = [];
        for (const row of bundledFile.emojis) {
          if (!Array.isArray(row) || row.length < 2) continue;
          const [unicode, label, tags] = row;
          if (typeof unicode !== 'string' || typeof label !== 'string') continue;
          const cleanLabel = label.toLowerCase();
          const cleanTags = typeof tags === 'string' ? tags.toLowerCase() : '';
          list.push({
            unicode,
            label: cleanLabel,
            tags: cleanTags,
            searchText: `${unicode} ${cleanLabel} ${cleanTags}`,
          });
        }
        this.emojiEntries = list;
        this.emojiLoaded = true;
        this.emojiError = null;
        this.emitChange();
      } catch (err) {
        if (this.disposed) return;
        const message = err instanceof Error ? err.message : String(err);
        this.emojiError = `Could not load bundled emoji catalog (${message}).`;
        console.warn('[IconCatalog] Failed to load bundled emoji catalog:', err);
        this.emitChange();
      } finally {
        this.emojiLoadPromise = null;
      }
    })();

    return this.emojiLoadPromise;
  }

  public async ensureLucideSvg(name: string): Promise<string | null> {
    if (this.disposed || !isValidLucideIconName(name)) return null;
    const immediate = this.getLucideInnerSvg(name);
    if (immediate) return immediate;

    if (!this.lucideLoaded) {
      await this.ensureLucideLoaded();
      if (this.disposed) return null;
      const afterLoad = this.getLucideInnerSvg(name);
      if (afterLoad) return afterLoad;
    }

    const inflight = this.pendingSvgFetches.get(name);
    if (inflight) return inflight;

    const req = (async () => {
      try {
        const res = await this.messageBus.sendRuntimeMessage<FetchLucideSvgResponse>({
          action: 'fetch_lucide_svg',
          name,
        });
        if (this.disposed) return null;
        const safeInner = res?.success ? sanitizeLucideInnerSvg(res.innerSvg) : null;
        if (!safeInner) return null;
        this.cdnSvgMap.set(name, safeInner);
        await this.persistCdnCache();
        if (this.disposed) return safeInner;
        this.emitChange();
        return safeInner;
      } catch (err) {
        if (!this.disposed) {
          console.warn(`[IconCatalog] Failed to fetch Lucide SVG "${name}" from CDN:`, err);
        }
        return null;
      } finally {
        this.pendingSvgFetches.delete(name);
      }
    })();

    this.pendingSvgFetches.set(name, req);
    return req;
  }

  public async refreshLucideFromCdn(): Promise<{
    totalCount: number;
    addedCount: number;
    fetchedAt: string;
  }> {
    if (this.disposed) {
      throw new Error('Icon catalog service has been disposed.');
    }
    await this.ensureLucideLoaded();
    if (this.disposed) {
      throw new Error('Icon catalog service has been disposed.');
    }
    this.refreshingCdn = true;
    this.emitChange();
    try {
      const res = await this.messageBus.sendRuntimeMessage<FetchLucideTagsResponse>({
        action: 'fetch_lucide_tags',
      });
      if (this.disposed) {
        throw new Error('Icon catalog service has been disposed.');
      }
      if (!res?.success || !res.tags) {
        throw new Error(res?.error || 'Could not fetch latest Lucide tags from jsDelivr.');
      }

      this.cdnTagsMap = res.tags;
      this.cdnRefreshedAt = res.fetchedAt || new Date().toISOString();
      this.rebuildMergedLucideList();
      await this.persistCdnCache();
      return {
        totalCount: this.mergedLucideEntries.length,
        addedCount: this.extraCdnCount,
        fetchedAt: this.cdnRefreshedAt,
      };
    } finally {
      this.refreshingCdn = false;
      if (!this.disposed) {
        this.emitChange();
      }
    }
  }

  public searchLucide(
    query: string,
    limit = 120
  ): { items: LucideCatalogEntry[]; totalMatches: number } {
    return filterLucideEntries(this.mergedLucideEntries, query, limit);
  }

  public searchEmoji(
    query: string,
    limit = 160
  ): { items: EmojiCatalogEntry[]; totalMatches: number } {
    return filterEmojiEntries(this.emojiEntries, query, limit);
  }

  public dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.pendingSvgFetches.clear();
  }

  private rebuildMergedLucideList(): void {
    const byName = new Map<string, LucideCatalogEntry>();
    for (const entry of this.bundledLucideEntries) {
      const cdnTags = this.cdnTagsMap[entry.name];
      if (Array.isArray(cdnTags) && cdnTags.length > 0) {
        const mergedTags = cdnTags.join(' ');
        byName.set(entry.name, {
          name: entry.name,
          tags: mergedTags,
          searchText: `${entry.name} ${mergedTags}`.toLowerCase(),
          fromCdnOnly: false,
        });
      } else {
        byName.set(entry.name, entry);
      }
    }

    let extra = 0;
    for (const [name, tags] of Object.entries(this.cdnTagsMap)) {
      if (!isValidLucideIconName(name) || byName.has(name)) continue;
      const tagsStr = Array.isArray(tags) ? tags.join(' ') : '';
      byName.set(name, {
        name,
        tags: tagsStr,
        searchText: `${name} ${tagsStr}`.toLowerCase(),
        fromCdnOnly: true,
      });
      extra += 1;
    }

    this.extraCdnCount = extra;
    this.mergedLucideEntries = Array.from(byName.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  private async persistCdnCache(): Promise<void> {
    const svgsObj: Record<string, string> = {};
    for (const [k, v] of this.cdnSvgMap.entries()) {
      svgsObj[k] = v;
    }
    const payload: StoredLucideCdnCache = {
      fetchedAt: this.cdnRefreshedAt ?? undefined,
      tags: this.cdnTagsMap,
      svgs: svgsObj,
    };
    await this.storage.set({ [LUCIDE_CDN_CACHE_KEY]: payload });
  }

  private async fetchBundledAsset<T>(assetPath: string): Promise<T | null> {
    const url = getChromeApi()?.runtime?.getURL(assetPath);
    if (!url) return null;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} loading ${assetPath}`);
    }
    return (await response.json()) as T;
  }

  private emitChange(): void {
    if (this.disposed) return;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch (err) {
        console.warn('[IconCatalog] Listener error:', err);
      }
    }
  }
}
