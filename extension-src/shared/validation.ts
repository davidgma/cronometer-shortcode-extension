// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: System-boundary validators and sanitizers for external URLs,
 * filenames, JSON config imports, and IPC message payloads.
 */

import { ValidationError } from './errors.ts';

/** Allowed image host suffixes for background service worker CORS proxy fetches. */
const ALLOWED_IMAGE_HOST_SUFFIXES = [
  'waitrose.com',
  'wtrecom.com',
  'scene7.com',
  'ocado.com',
  'filedn.com',
  'cronometer.com',
] as const;

/**
 * Validates that a URL uses HTTPS (or HTTP only when explicitly permitted)
 * and optionally belongs to an allowlisted host suffix.
 */
export function validateSafeUrl(
  rawUrl: unknown,
  options: { allowlistHosts?: boolean } = {}
): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ValidationError('URL must be a non-empty string.', 'url');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError(`Invalid URL format: "${rawUrl}"`, 'url');
  }

  if (parsed.protocol !== 'https:') {
    throw new ValidationError(`Only HTTPS URLs are permitted (got "${parsed.protocol}").`, 'url');
  }

  if (options.allowlistHosts) {
    const hostname = parsed.hostname.toLowerCase();
    const isAllowed = ALLOWED_IMAGE_HOST_SUFFIXES.some(
      (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
    );
    if (!isAllowed) {
      throw new ValidationError(`Host "${hostname}" is not in the allowed image domain list.`, 'url');
    }
  }

  return parsed.toString();
}

/** Allowlisted raster image MIME types permitted in background proxy data: URLs. */
const ALLOWED_RASTER_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

/**
 * Extracts and validates a safe raster `image/*` MIME type from a Content-Type header,
 * stripping parameters (`; charset=...`) and rejecting non-image or script-capable types.
 */
export function sanitizeImageContentType(rawHeader: string | null | undefined): string | null {
  if (typeof rawHeader !== 'string') return null;
  const mediaType = rawHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_RASTER_IMAGE_MIMES.has(mediaType)) return null;
  return mediaType === 'image/jpg' ? 'image/jpeg' : mediaType;
}

export type SupportedToggleAction =
  | 'toggle_sidebar'
  | 'toggle_waitrose_panel'
  | 'toggle_ocado_panel';

/**
 * Determines which extension panel toggle action matches a tab URL using strict
 * HTTPS protocol and exact hostname/subdomain verification.
 */
export function resolveToggleActionForUrl(rawUrl: string | undefined): SupportedToggleAction | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (host === 'cronometer.com' || host.endsWith('.cronometer.com')) {
    return 'toggle_sidebar';
  }
  if (host === 'waitrose.com' || host.endsWith('.waitrose.com')) {
    return 'toggle_waitrose_panel';
  }
  if (host === 'ocado.com' || host.endsWith('.ocado.com')) {
    return 'toggle_ocado_panel';
  }
  return null;
}

/**
 * Normalizes a potentially relative URL against a known base origin.
 * Returns an empty string if the resulting URL is invalid or uses a dangerous scheme.
 */
export function normalizeOriginUrl(rawUrl: string, origin: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  try {
    const resolved = trimmed.startsWith('//')
      ? new URL(`https:${trimmed}`)
      : new URL(trimmed, origin);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') {
      return '';
    }
    return resolved.toString();
  } catch {
    return '';
  }
}

/** Sanitizes a filename so it cannot escape directories or fail on Windows/macOS/Linux. */
export function sanitizeFileName(rawName: string, fallback = 'file.dat'): string {
  const base = String(rawName || '')
    .split(/[\\/]/)
    .pop()
    ?.trim() ?? '';
  const cleaned = base.replace(/[\/\\?%*:|"<>]/g, '_').replace(/^\.+/, '');
  return cleaned || fallback;
}

/** Escapes HTML special characters for safe interpolation inside templates. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Validates that parsed JSON is an array of strings (used for drinks, endings, exclusions). */
export function validateStringArray(
  raw: unknown,
  label: string,
  options: { preserveWhitespace?: boolean } = {}
): string[] {
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === 'string')) {
    throw new ValidationError(`${label} must be a JSON array of strings.`, label);
  }
  if (options.preserveWhitespace) {
    return raw.filter((item) => item.length > 0);
  }
  return raw.map((item) => item.trim()).filter(Boolean);
}

/** Validates a flat string-to-string dictionary (used for mappings.json). */
export function validateStringMap(raw: unknown, label: string): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError(`${label} must be a JSON object.`, label);
  }
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'string') {
      throw new ValidationError(`${label}["${k}"] must be a string.`, label);
    }
    result[k] = v;
  }
  return result;
}

/** Validates and normalizes a 3- or 6-digit CSS hex colour string to lowercase `#rrggbb`. */
export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const shortMatch = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (shortMatch) {
    const [, r, g, b] = shortMatch;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}
