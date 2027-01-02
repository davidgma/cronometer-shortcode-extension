// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure domain engine for the two-layer Day View icon system, providing
 * canonical entry-type defaults (Lucide apple, person-walking, square-pen), strict
 * boundary sanitization (hex colours, regexes, https/data image URLs, Lucide SVG
 * geometry primitives), first-match-wins rule resolution, and safe inline HTML rendering.
 * Docs:
 * - Lucide Icons: https://lucide.dev/icons/
 * - MDN RegExp: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/RegExp
 * - MDN SVG Elements: https://developer.mozilla.org/en-US/docs/Web/SVG/Element
 */

import { escapeHtml } from '../shared/validation.ts';
import {
  DayViewIconPreferences,
  EntryIconRule,
  EntryTypeDefaultIcons,
  IconKind,
  IconRuleTarget,
  IconSpec,
  ThemeMode,
} from './types.ts';

export type DayEntryIconKind = 'food' | 'exercise' | 'biometric' | 'note';

export interface LucideColorPreset {
  label: string;
  light: string;
  dark: string;
}

/** Curated palette favouring blue, green, red, and crisp neutral/amber shades for light & dark themes. */
export const LUCIDE_COLOR_PRESETS: readonly LucideColorPreset[] = [
  { label: 'Green', light: '#16a34a', dark: '#4ade80' },
  { label: 'Forest Green', light: '#15803d', dark: '#4ade80' },
  { label: 'Blue', light: '#2563eb', dark: '#60a5fa' },
  { label: 'Navy Blue', light: '#1d4ed8', dark: '#93c5fd' },
  { label: 'Red', light: '#dc2626', dark: '#f87171' },
  { label: 'Crimson', light: '#b91c1c', dark: '#fca5a5' },
  { label: 'Amber', light: '#a16207', dark: '#facc15' },
  { label: 'Teal', light: '#0f766e', dark: '#2dd4bf' },
  { label: 'Orange', light: '#c2410c', dark: '#fb923c' },
  { label: 'Slate', light: '#475569', dark: '#cbd5e1' },
] as const;

/** Instant offline inner SVG geometry for the 4 built-in entry-type defaults (from lucide-static v1.96.0). */
export const BUILTIN_LUCIDE_INNER_SVGS: Readonly<Record<string, string>> = {
  apple:
    '<path d="M12 6.528V3a1 1 0 0 1 1-1" /><path d="M18.237 21A15 15 0 0 0 22 11a6 6 0 0 0-10-4.472A6 6 0 0 0 2 11a15.1 15.1 0 0 0 3.763 10 3 3 0 0 0 3.648.648 5.5 5.5 0 0 1 5.178 0A3 3 0 0 0 18.237 21" />',
  'person-walking':
    '<path d="m17 21-1.774-4.119a2 2 0 0 0-.694-.85l-2.275-1.584a2 2 0 0 1-.74-2.317L13 8" /><path d="m6 21 2.429-1.62a2 2 0 0 0 .788-1.031l.442-1.325" /><path d="m7 12 1.16-2.32a2 2 0 0 1 1.046-.962l1.436-.575A2 2 0 0 1 11.385 8h2.174a2 2 0 0 1 1.897 1.367l.282.847a2 2 0 0 0 1.003 1.156L18 12" /><circle cx="14" cy="4" r="1" fill="currentColor" />',
  activity:
    '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />',
  'square-pen':
    '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />',
};

export const DEFAULT_ENTRY_TYPE_ICONS: EntryTypeDefaultIcons = {
  food: {
    kind: 'lucide',
    value: 'apple',
    lightColor: '#16a34a',
    darkColor: '#4ade80',
  },
  exercise: {
    kind: 'lucide',
    value: 'person-walking',
    lightColor: '#15803d',
    darkColor: '#4ade80',
  },
  biometric: {
    kind: 'lucide',
    value: 'activity',
    lightColor: '#2563eb',
    darkColor: '#60a5fa',
  },
  note: {
    kind: 'lucide',
    value: 'square-pen',
    lightColor: '#a16207',
    darkColor: '#facc15',
  },
};

const LUCIDE_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const SAFE_SVG_TAGS = new Set([
  'path',
  'circle',
  'rect',
  'line',
  'polyline',
  'polygon',
  'ellipse',
]);
const SAFE_SVG_ATTRS = new Set([
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'width',
  'height',
  'points',
  'fill',
]);

/** Normalizes a 3- or 6-digit hex color string to lowercase `#rrggbb`, returning `fallback` if invalid. */
export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
  const short = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) {
    const [, r, g, b] = short;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function normalizeHex(value: unknown, fallback: string): string {
  return normalizeHexColor(value, fallback);
}

/** Validates that a Lucide icon name is strictly lowercase kebab-case alphanumeric. */
export function isValidLucideIconName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 80 && LUCIDE_NAME_RE.test(name);
}

/**
 * Validates and normalizes an external icon URL.
 * Allows only https:// URLs or safe raster base64 data:image/* URIs (blocking scripts and raw SVG data URIs).
 */
export function sanitizeIconUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200_000) return null;
  if (trimmed.toLowerCase().startsWith('data:')) {
    return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Strictly sanitizes Lucide SVG markup into self-closing primitive elements only
 * (`path`, `circle`, `rect`, `line`, `polyline`, `polygon`, `ellipse`) with allowlisted
 * geometry attributes, preventing script injection from remote CDN payloads.
 */
export function sanitizeLucideInnerSvg(rawSvg: unknown): string | null {
  if (typeof rawSvg !== 'string') return null;
  const stripped = rawSvg
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const innerMatch = stripped.match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/i);
  const body = (innerMatch ? innerMatch[1] : stripped).trim();
  if (!body || /<script|on[a-z]+\s*=|javascript:|href\s*=/i.test(body)) {
    return null;
  }

  const tagRegex = /<([a-z]+)\b([^>]*?)\s*\/?>/gi;
  const sanitizedParts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(body)) !== null) {
    const tag = match[1].toLowerCase();
    if (!SAFE_SVG_TAGS.has(tag)) return null;
    const rawAttrs = match[2];
    const attrRegex = /([a-z][a-z0-9-]*)\s*=\s*"([^"]*)"/gi;
    const cleanAttrs: string[] = [];
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
      const attrName = attrMatch[1].toLowerCase();
      const attrVal = attrMatch[2].trim();
      if (!SAFE_SVG_ATTRS.has(attrName)) continue;
      if (attrName === 'fill') {
        if (attrVal !== 'none' && attrVal !== 'currentColor') continue;
      } else if (!/^[0-9a-zA-Z.,\s+\-]+$/.test(attrVal)) {
        return null;
      }
      cleanAttrs.push(`${attrName}="${attrVal}"`);
    }
    if (cleanAttrs.length === 0) return null;
    sanitizedParts.push(`<${tag} ${cleanAttrs.join(' ')} />`);
  }

  if (sanitizedParts.length === 0) return null;
  return sanitizedParts.join('');
}

/** Validates a user-entered JavaScript RegExp pattern for icon matching. */
export function validateIconRegexPattern(pattern: string): { valid: boolean; error: string | null } {
  const trimmed = String(pattern ?? '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Regular expression pattern is required.' };
  }
  if (trimmed.length > 500) {
    return { valid: false, error: 'Regular expression pattern must be 500 characters or fewer.' };
  }
  try {
    // Compile case-insensitively exactly as resolveEntryIcon evaluates it
    new RegExp(trimmed, 'i');
    return { valid: true, error: null };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid regular expression.',
    };
  }
}

/** Escapes RegExp metacharacters so a literal food/exercise/note name matches itself safely. */
export function escapeRegexLiteral(text: string): string {
  return String(text ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Tests whether a pattern matches a sample entry name case-insensitively. */
export function testIconRegexMatch(pattern: string, sampleName: string): boolean {
  const check = validateIconRegexPattern(pattern);
  if (!check.valid) return false;
  try {
    return new RegExp(pattern.trim(), 'i').test(sampleName);
  } catch {
    return false;
  }
}

/** Returns a fresh deep copy of the canonical Day View icon preferences. */
export function createDefaultDayViewIcons(): DayViewIconPreferences {
  return {
    defaults: {
      food: { ...DEFAULT_ENTRY_TYPE_ICONS.food },
      exercise: { ...DEFAULT_ENTRY_TYPE_ICONS.exercise },
      biometric: { ...DEFAULT_ENTRY_TYPE_ICONS.biometric },
      note: { ...DEFAULT_ENTRY_TYPE_ICONS.note },
    },
    rules: [],
  };
}

/** Deep-clones a DayViewIconPreferences object. */
export function cloneDayViewIcons(icons: DayViewIconPreferences): DayViewIconPreferences {
  return {
    defaults: {
      food: { ...icons.defaults.food },
      exercise: { ...icons.defaults.exercise },
      biometric: { ...(icons.defaults.biometric ?? DEFAULT_ENTRY_TYPE_ICONS.biometric) },
      note: { ...icons.defaults.note },
    },
    rules: icons.rules.map((rule) => ({
      ...rule,
      icon: { ...rule.icon },
    })),
  };
}

/** Normalizes a single IconSpec against a valid fallback. */
export function normalizeIconSpec(raw: unknown, fallback: IconSpec): IconSpec {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...fallback };
  }
  const obj = raw as Record<string, unknown>;
  const kind: IconKind =
    obj.kind === 'lucide' || obj.kind === 'emoji' || obj.kind === 'url'
      ? obj.kind
      : fallback.kind;

  if (kind === 'lucide') {
    const rawName = typeof obj.value === 'string' ? obj.value.trim().toLowerCase() : '';
    const value = isValidLucideIconName(rawName)
      ? rawName
      : fallback.kind === 'lucide'
        ? fallback.value
        : 'apple';
    const fallbackLight = fallback.lightColor ?? '#16a34a';
    const fallbackDark = fallback.darkColor ?? '#4ade80';
    return {
      kind: 'lucide',
      value,
      lightColor: normalizeHex(obj.lightColor, fallbackLight),
      darkColor: normalizeHex(obj.darkColor, fallbackDark),
    };
  }

  if (kind === 'emoji') {
    const rawEmoji = typeof obj.value === 'string' ? obj.value.trim() : '';
    if (!rawEmoji || rawEmoji.length > 32) {
      return { ...fallback };
    }
    return { kind: 'emoji', value: rawEmoji };
  }

  const safeUrl = sanitizeIconUrl(obj.value);
  if (!safeUrl) {
    return { ...fallback };
  }
  return { kind: 'url', value: safeUrl };
}

function normalizeRuleTarget(raw: unknown): IconRuleTarget {
  return raw === 'food' ||
    raw === 'exercise' ||
    raw === 'biometric' ||
    raw === 'note' ||
    raw === 'any'
    ? raw
    : 'any';
}

/** Normalizes stored or imported Day View icon preferences, preserving valid rules and defaults. */
export function normalizeDayViewIcons(
  raw: unknown,
  fallback: DayViewIconPreferences = createDefaultDayViewIcons()
): DayViewIconPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return cloneDayViewIcons(fallback);
  }
  const obj = raw as Record<string, unknown>;
  const rawDefaults =
    obj.defaults && typeof obj.defaults === 'object' && !Array.isArray(obj.defaults)
      ? (obj.defaults as Record<string, unknown>)
      : null;

  const defaults: EntryTypeDefaultIcons = {
    food: normalizeIconSpec(rawDefaults?.food, fallback.defaults.food),
    exercise: normalizeIconSpec(rawDefaults?.exercise, fallback.defaults.exercise),
    biometric: normalizeIconSpec(
      rawDefaults?.biometric,
      fallback.defaults.biometric ?? DEFAULT_ENTRY_TYPE_ICONS.biometric
    ),
    note: normalizeIconSpec(rawDefaults?.note, fallback.defaults.note),
  };

  let rules: EntryIconRule[] = fallback.rules.map((r) => ({ ...r, icon: { ...r.icon } }));
  if (Array.isArray(obj.rules)) {
    const seenIds = new Set<string>();
    rules = [];
    for (let i = 0; i < obj.rules.length; i++) {
      const entry = obj.rules[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const rObj = entry as Record<string, unknown>;
      const name = typeof rObj.name === 'string' ? rObj.name.trim() : '';
      const pattern = typeof rObj.pattern === 'string' ? rObj.pattern.trim() : '';
      if (!name || !validateIconRegexPattern(pattern).valid) continue;

      const target = normalizeRuleTarget(rObj.target);
      const fallbackIcon = target === 'any' ? defaults.food : defaults[target];
      const icon = normalizeIconSpec(rObj.icon, fallbackIcon);

      let id =
        typeof rObj.id === 'string' && rObj.id.trim()
          ? rObj.id.trim()
          : `icon-rule-${i + 1}`;
      while (seenIds.has(id)) {
        id = `${id}-${i + 1}`;
      }
      seenIds.add(id);

      rules.push({
        id,
        name: name.slice(0, 120),
        target,
        pattern,
        icon,
      });
    }
  }

  return { defaults, rules };
}

/** Returns true when two IconSpec records are structurally equal. */
export function areIconSpecsEqual(a: IconSpec, b: IconSpec): boolean {
  return (
    a.kind === b.kind &&
    a.value === b.value &&
    (a.lightColor ?? '') === (b.lightColor ?? '') &&
    (a.darkColor ?? '') === (b.darkColor ?? '')
  );
}

/** Returns true when two DayViewIconPreferences records are deeply equal. */
export function areDayViewIconsEqual(
  a: DayViewIconPreferences,
  b: DayViewIconPreferences
): boolean {
  if (
    !areIconSpecsEqual(a.defaults.food, b.defaults.food) ||
    !areIconSpecsEqual(a.defaults.exercise, b.defaults.exercise) ||
    !areIconSpecsEqual(
      a.defaults.biometric ?? DEFAULT_ENTRY_TYPE_ICONS.biometric,
      b.defaults.biometric ?? DEFAULT_ENTRY_TYPE_ICONS.biometric
    ) ||
    !areIconSpecsEqual(a.defaults.note, b.defaults.note) ||
    a.rules.length !== b.rules.length
  ) {
    return false;
  }
  for (let i = 0; i < a.rules.length; i++) {
    const ra = a.rules[i];
    const rb = b.rules[i];
    if (
      ra.id !== rb.id ||
      ra.name !== rb.name ||
      ra.target !== rb.target ||
      ra.pattern !== rb.pattern ||
      !areIconSpecsEqual(ra.icon, rb.icon)
    ) {
      return false;
    }
  }
  return true;
}

/** Generates a compact unique ID for newly created specific icon rules. */
export function createIconRuleId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `rule-${Date.now().toString(36)}-${rand}`;
}

const COMPILED_ICON_RULE_CACHE = new WeakMap<
  EntryIconRule,
  { pattern: string; regex: RegExp | null }
>();

/** Returns a cached case-insensitive RegExp for `rule`, or `null` if the pattern is invalid. */
function getCompiledRuleRegex(rule: EntryIconRule): RegExp | null {
  const cached = COMPILED_ICON_RULE_CACHE.get(rule);
  if (cached && cached.pattern === rule.pattern) {
    return cached.regex;
  }
  let regex: RegExp | null = null;
  try {
    regex = new RegExp(rule.pattern, 'i');
  } catch {
    regex = null;
  }
  COMPILED_ICON_RULE_CACHE.set(rule, { pattern: rule.pattern, regex });
  return regex;
}

/**
 * Resolves the effective icon for a single diary entry using two-layer priority:
 * Layer 2 (first matching specific regex rule in list order) -> Layer 1 (entry-type default).
 */
export function resolveEntryIcon(
  entry: { kind: DayEntryIconKind; name: string },
  config: DayViewIconPreferences
): IconSpec {
  for (const rule of config.rules) {
    if (rule.target !== 'any' && rule.target !== entry.kind) {
      continue;
    }
    const regex = getCompiledRuleRegex(rule);
    if (regex && regex.test(entry.name)) {
      return rule.icon;
    }
  }
  return config.defaults[entry.kind];
}

/** Resolves the theme-appropriate stroke colour for a Lucide IconSpec. */
export function getLucideSpecColor(spec: IconSpec, theme: ThemeMode): string {
  if (theme === 'dark') {
    return normalizeHex(spec.darkColor, normalizeHex(spec.lightColor, '#4ade80'));
  }
  return normalizeHex(spec.lightColor, '#16a34a');
}

export interface RenderIconOptions {
  theme: ThemeMode;
  size?: number;
  resolveLucideSvg: (name: string) => string | null;
  fallbackSpec?: IconSpec;
  className?: string;
}

/**
 * Renders an IconSpec into safe inline HTML (`<svg>`, emoji `<span>`, or `<img>` with
 * referrerpolicy="no-referrer"). Falls back cleanly if a Lucide SVG is not yet loaded.
 */
export function renderIconSpecHtml(spec: IconSpec, options: RenderIconOptions): string {
  const size = options.size ?? 16;
  const extraClass = options.className ? ` ${escapeHtml(options.className)}` : '';

  if (spec.kind === 'emoji') {
    return `<span class="sc-entry-icon sc-entry-icon-emoji${extraClass}" style="width: ${size}px; height: ${size}px; font-size: ${Math.max(12, size - 1)}px; line-height: 1;" aria-hidden="true">${escapeHtml(spec.value)}</span>`;
  }

  if (spec.kind === 'url') {
    const safeUrl = sanitizeIconUrl(spec.value);
    if (safeUrl) {
      const fb =
        options.fallbackSpec && options.fallbackSpec.kind !== 'url'
          ? options.fallbackSpec
          : null;
      const fbAttrs = fb
        ? ` data-sc-icon-fallback-kind="${escapeHtml(fb.kind)}" data-sc-icon-fallback-value="${escapeHtml(fb.value)}" data-sc-icon-fallback-color="${escapeHtml(fb.kind === 'lucide' ? getLucideSpecColor(fb, options.theme) : '')}" data-sc-icon-fallback-size="${size}"`
        : '';
      return `<span class="sc-entry-icon sc-entry-icon-url-wrap${extraClass}" style="width: ${size}px; height: ${size}px;"${fbAttrs} aria-hidden="true"><img class="sc-entry-icon-img" src="${escapeHtml(safeUrl)}" width="${size}" height="${size}" alt="" referrerpolicy="no-referrer" loading="lazy" /></span>`;
    }
  }

  const lucideName = spec.kind === 'lucide' ? spec.value : 'apple';
  const color = getLucideSpecColor(spec, options.theme);
  const resolvedInner =
    options.resolveLucideSvg(lucideName) ??
    BUILTIN_LUCIDE_INNER_SVGS[lucideName] ??
    BUILTIN_LUCIDE_INNER_SVGS.apple;

  return `<span class="sc-entry-icon sc-entry-icon-lucide${extraClass}" style="width: ${size}px; height: ${size}px; color: ${escapeHtml(color)};" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${resolvedInner}</svg></span>`;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Builds a DOM-safe fallback icon element from typed `data-sc-icon-fallback-*`
 * attributes on a failed URL icon wrapper, avoiding raw HTML round-tripping.
 */
export function buildSafeFallbackIconElement(
  wrap: HTMLElement,
  resolveLucideSvg: (name: string) => string | null
): HTMLElement | null {
  const kind = wrap.dataset.scIconFallbackKind;
  const rawValue = wrap.dataset.scIconFallbackValue ?? '';
  if (kind !== 'emoji' && kind !== 'lucide') return null;

  const parsedSize = Number.parseInt(wrap.dataset.scIconFallbackSize ?? '16', 10);
  const size = Number.isFinite(parsedSize) && parsedSize >= 10 && parsedSize <= 64 ? parsedSize : 16;

  if (kind === 'emoji') {
    const emoji = rawValue.trim().slice(0, 16);
    if (!emoji) return null;
    const span = document.createElement('span');
    span.className = 'sc-entry-icon sc-entry-icon-emoji';
    span.style.width = `${size}px`;
    span.style.height = `${size}px`;
    span.style.fontSize = `${Math.max(12, size - 1)}px`;
    span.style.lineHeight = '1';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = emoji;
    return span;
  }

  const lucideName = isValidLucideIconName(rawValue) ? rawValue : 'apple';
  const color = normalizeHexColor(wrap.dataset.scIconFallbackColor, '#16a34a');
  const rawInner =
    resolveLucideSvg(lucideName) ??
    BUILTIN_LUCIDE_INNER_SVGS[lucideName] ??
    BUILTIN_LUCIDE_INNER_SVGS.apple;
  const sanitizedInner = sanitizeLucideInnerSvg(rawInner) ?? BUILTIN_LUCIDE_INNER_SVGS.apple;

  const span = document.createElement('span');
  span.className = 'sc-entry-icon sc-entry-icon-lucide';
  span.style.width = `${size}px`;
  span.style.height = `${size}px`;
  span.style.color = color;
  span.setAttribute('aria-hidden', 'true');

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('xmlns', SVG_NS);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const tagRegex = /<([a-z]+)\b([^>]*?)\s*\/>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRegex.exec(sanitizedInner)) !== null) {
    const tag = tagMatch[1].toLowerCase();
    if (!SAFE_SVG_TAGS.has(tag)) continue;
    const node = document.createElementNS(SVG_NS, tag);
    const attrRegex = /([a-z0-9-]+)="([^"]*)"/gi;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(tagMatch[2])) !== null) {
      const attrName = attrMatch[1].toLowerCase();
      if (SAFE_SVG_ATTRS.has(attrName)) {
        node.setAttribute(attrName, attrMatch[2]);
      }
    }
    svg.appendChild(node);
  }

  span.appendChild(svg);
  return span;
}
