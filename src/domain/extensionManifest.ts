// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure domain helper parsing and validating bundled Chrome extension
 * manifest metadata for display and ZIP archive naming.
 */

import {
  APP_LICENSE_SUMMARY,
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

/**
 * Parses `manifest.json` text into normalized display metadata, preferring
 * `version_name` (major.XYZ) while falling back to the single source of truth.
 */
export function parseManifestMetadata(rawManifestJson?: string): ExtensionManifestMetadata {
  const fallbackName = 'Cronometer Shortcode Companion';
  let name = fallbackName;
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
      if (typeof parsed.version_name === 'string' && parsed.version_name.trim()) {
        version = parsed.version_name.trim();
      } else if (typeof parsed.version === 'string' && parsed.version.trim()) {
        version = parsed.version.trim();
      }
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        manifestVersion = parsed.version.trim();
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
