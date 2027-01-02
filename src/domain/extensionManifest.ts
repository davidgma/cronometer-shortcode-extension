// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure domain helper parsing and validating bundled Chrome extension
 * manifest metadata for display and ZIP archive naming, falling back safely to
 * canonical constants if manifest JSON or version fields are malformed.
 * Docs:
 * - Chrome MV3 Manifest Format: https://developer.chrome.com/docs/extensions/reference/manifest
 * - JSON.parse(): https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/parse
 */

import {
  APP_LICENSE_SUMMARY,
  APP_NAME,
  APP_VERSION,
  getExtensionZipFileName,
  MANIFEST_VERSION,
} from '../../extension-src/shared/version';

export interface ExtensionManifestMetadata {
  name: string;
  version: string;
  manifestVersion: string;
  zipFileName: string;
  licenseSummary: string;
}

const DISPLAY_VERSION_PATTERN = /^\d+\.\d{3}$/;

/**
 * Parses `manifest.json` text into normalized display metadata, preferring a
 * valid `version_name` (major.XYZ) while falling back safely to the canonical version.
 */
export function parseManifestMetadata(rawManifestJson?: string): ExtensionManifestMetadata {
  let name = APP_NAME;
  let version = APP_VERSION;
  let manifestVersion = MANIFEST_VERSION;

  if (rawManifestJson) {
    try {
      const parsed = JSON.parse(rawManifestJson) as {
        name?: unknown;
        version?: unknown;
        version_name?: unknown;
      };
      if (typeof parsed.name === 'string' && parsed.name.trim()) {
        name = parsed.name.trim();
      }

      const rawVersionName =
        typeof parsed.version_name === 'string' ? parsed.version_name.trim() : '';
      const rawVersion = typeof parsed.version === 'string' ? parsed.version.trim() : '';

      if (rawVersionName && DISPLAY_VERSION_PATTERN.test(rawVersionName)) {
        version = rawVersionName;
      } else if (rawVersion && DISPLAY_VERSION_PATTERN.test(rawVersion)) {
        version = rawVersion;
      } else if (rawVersionName || rawVersion) {
        console.warn(
          `[ManifestDomain] Manifest version ("${rawVersionName || rawVersion}") does not match major.XYZ; falling back to ${APP_VERSION}.`
        );
      }

      if (rawVersion) {
        manifestVersion = rawVersion;
      }
    } catch (err) {
      console.warn('[ManifestDomain] Could not parse manifest.json metadata:', err);
    }
  }

  return {
    name,
    version,
    manifestVersion,
    zipFileName: getExtensionZipFileName(version),
    licenseSummary: APP_LICENSE_SUMMARY,
  };
}
