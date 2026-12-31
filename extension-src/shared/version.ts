// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Single source of truth for the extension version constant and
 * automatic Chrome MV3 4-part manifest version derivation (major.XYZ -> major.X.Y.Z).
 */

import { ValidationError } from './errors.ts';

/** Canonical extension display name (single source of truth). */
export const APP_NAME = 'Cronometer Shortcode Extension';

/** Canonical display version bumped by +0.001 on every code-changing turn. */
export const APP_VERSION = '1.358';

/** Single source of truth for copyright and GPLv3 licensing metadata. */
export const APP_AUTHOR = 'David Ma';
export const APP_COPYRIGHT_YEAR = '2026';
export const APP_LICENSE_SPDX = 'GPL-3.0-or-later';
export const APP_LICENSE_SUMMARY = `${APP_LICENSE_SPDX} · © ${APP_COPYRIGHT_YEAR} ${APP_AUTHOR}`;

/** Single source of truth for ZIP archive base name, config export prefix, target folder, and deploy script version. */
export const ZIP_BASE_NAME = 'cronometer-shortcodes';
export const CONFIG_EXPORT_BASE_NAME = 'cronometer-shortcodes-config';
export const TARGET_DIRECTORY = 'cronometer-helper';
export const DEPLOY_SCRIPT_VERSION = '1.001';

/**
 * Converts a major.XYZ version string (e.g. "1.301") into Chrome MV3's numeric
 * 4-part manifest version (e.g. "1.3.0.1").
 */
export function toManifestVersion(displayVersion: string): string {
  const match = String(displayVersion).trim().match(/^(\d+)\.(\d)(\d)(\d)$/);
  if (!match) {
    throw new ValidationError(
      `Version "${displayVersion}" must follow major.XYZ format (e.g. "1.301").`
    );
  }
  const [, major, d1, d2, d3] = match;
  return `${Number(major)}.${Number(d1)}.${Number(d2)}.${Number(d3)}`;
}

/** Derives the versioned extension ZIP filename from the canonical version constant. */
export function getExtensionZipFileName(version: string = APP_VERSION): string {
  toManifestVersion(version);
  return `${ZIP_BASE_NAME}_v${version}.zip`;
}

/**
 * Formats the standardized local/cloud config export filename using local time:
 * `cronometer-shortcodes-config yyyymmdd hhmm.json` (e.g. `cronometer-shortcodes-config 20261224 1512.json`).
 */
export function formatConfigExportFileName(date: Date = new Date()): string {
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  const yyyy = String(date.getFullYear());
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `${CONFIG_EXPORT_BASE_NAME} ${yyyy}${mm}${dd} ${hh}${min}.json`;
}

/** Derives the versioned Bash deployment script filename from TARGET_DIRECTORY and DEPLOY_SCRIPT_VERSION. */
export function getDeployScriptFileName(
  targetDirectory: string = TARGET_DIRECTORY,
  scriptVersion: string = DEPLOY_SCRIPT_VERSION
): string {
  toManifestVersion(scriptVersion);
  return `deploy-${targetDirectory}_v${scriptVersion}.sh`;
}

export const MANIFEST_VERSION = toManifestVersion(APP_VERSION);
export const DEPLOY_SCRIPT_FILE_NAME = getDeployScriptFileName();
