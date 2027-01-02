// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Builds Chrome MV3 extension bundles from extension-src/ using esbuild,
 * syncs the single-source version (with 4-part MV3 manifest mapping) into
 * extension/manifest.json and popup.html, validates build-time Lucide SVG fragments,
 * mirrors extension/ cleanly to public/extension/, creates a DEFLATE-compressed ZIP,
 * and generates the lightweight src/data/extensionManifest.ts descriptor.
 * Docs:
 * - esbuild Build API: https://esbuild.github.io/api/#build
 * - JSZip API: https://stuk.github.io/jszip/documentation/api_jszip.html
 * - Node.js fs API: https://nodejs.org/api/fs.html
 */

import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';
import JSZip from 'jszip';

const EXTENSION_DIR = path.resolve('extension');
const EXTENSION_SRC_DIR = path.resolve('extension-src');
const PUBLIC_EXTENSION_DIR = path.resolve('public/extension');
const ZIP_PATH = path.resolve('public/assets/aistudio/cronometer_shortcode_companion_0f67f9f1.zip');
const EXTENSION_MANIFEST_MODULE_PATH = path.resolve('src/data/extensionManifest.ts');

const ALLOWED_SVG_TAGS = new Set([
  'path',
  'circle',
  'rect',
  'line',
  'polyline',
  'polygon',
  'ellipse',
  'g',
]);

const UNSAFE_SVG_PATTERN = /<\s*(?:script|foreignObject|iframe|object|embed)\b|\bon[a-z]+\s*=|javascript\s*:/i;

/** Validates that extracted Lucide inner SVG markup contains only safe static geometry elements. */
export function assertSafeLucideInnerSvg(iconName, innerSvg) {
  if (UNSAFE_SVG_PATTERN.test(innerSvg)) {
    throw new Error(`Unsafe SVG markup detected in Lucide icon "${iconName}".`);
  }
  const tagMatches = innerSvg.matchAll(/<\/?\s*([a-zA-Z0-9:_-]+)/g);
  for (const match of tagMatches) {
    const tag = match[1].toLowerCase();
    if (!ALLOWED_SVG_TAGS.has(tag)) {
      throw new Error(`Disallowed SVG tag <${tag}> detected in Lucide icon "${iconName}".`);
    }
  }
}

/** Reads APP_VERSION from extension-src/shared/version.ts and derives the 4-part MV3 manifest version. */
function readVersionInfo() {
  const versionFile = fs.readFileSync(
    path.join(EXTENSION_SRC_DIR, 'shared', 'version.ts'),
    'utf-8'
  );
  const match = versionFile.match(/export const APP_VERSION\s*=\s*['"](\d+\.\d{3})['"]/);
  if (!match) {
    throw new Error('Could not parse APP_VERSION from extension-src/shared/version.ts');
  }
  const displayVersion = match[1];
  const parts = displayVersion.match(/^(\d+)\.(\d)(\d)(\d)$/);
  if (!parts) {
    throw new Error(`Invalid APP_VERSION format: ${displayVersion}`);
  }
  const manifestVersion = `${Number(parts[1])}.${Number(parts[2])}.${Number(parts[3])}.${Number(parts[4])}`;
  return { displayVersion, manifestVersion };
}

/** Updates extension/manifest.json version fields while preserving the pinned RSA-2048 key. */
function syncManifestVersion(displayVersion, manifestVersion) {
  const manifestPath = path.join(EXTENSION_DIR, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  manifest.version = manifestVersion;
  manifest.version_name = displayVersion;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
  console.log(`[Rebuild] Synced manifest.json -> version ${manifestVersion} (version_name ${displayVersion})`);
}

/** Copies root LICENSE and THIRD_PARTY_NOTICES.txt into extension/ so all packages stay synced. */
function syncLicenseFiles() {
  for (const fileName of ['LICENSE', 'THIRD_PARTY_NOTICES.txt']) {
    const srcPath = path.resolve(fileName);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Required license file missing at repository root: ${fileName}`);
    }
    fs.copyFileSync(srcPath, path.join(EXTENSION_DIR, fileName));
  }
}

/** Updates the version badge in extension/popup.html and fails loudly if the badge marker drifts. */
function syncPopupVersion(displayVersion) {
  const popupPath = path.join(EXTENSION_DIR, 'popup.html');
  if (!fs.existsSync(popupPath)) {
    throw new Error(`Required extension popup file missing: ${popupPath}`);
  }
  const html = fs.readFileSync(popupPath, 'utf-8');
  const badgeRegex = /(<span[^>]*id="popup-version"[^>]*>)[^<]*(<\/span>)/;
  if (!badgeRegex.test(html)) {
    throw new Error('Could not locate <span id="popup-version"> badge in extension/popup.html');
  }
  const updated = html.replace(badgeRegex, `$1v${displayVersion}$2`);
  if (updated !== html) {
    fs.writeFileSync(popupPath, updated, 'utf-8');
  }
}

/** Bundles all TypeScript entry points under extension-src/ into extension/. */
async function bundleExtensionEntries() {
  const entries = [
    { src: 'background/index.ts', out: 'background.js', format: 'esm' },
    { src: 'popup/index.ts', out: 'popup.js', format: 'esm' },
    { src: 'grocery/waitroseEntry.ts', out: 'waitrose_content.js', format: 'iife' },
    { src: 'grocery/ocadoEntry.ts', out: 'ocado_content.js', format: 'iife' },
    { src: 'cronometer/entry.ts', out: 'content.js', format: 'iife' },
    { src: 'cronometer/pageRpcSniffer.ts', out: 'cronometer_rpc_sniffer.js', format: 'iife' },
  ];

  for (const entry of entries) {
    const entryPath = path.join(EXTENSION_SRC_DIR, entry.src);
    if (!fs.existsSync(entryPath)) {
      throw new Error(`Required extension entry point missing: ${entryPath}`);
    }
  }

  await Promise.all(
    entries.map((entry) =>
      build({
        entryPoints: [path.join(EXTENSION_SRC_DIR, entry.src)],
        outfile: path.join(EXTENSION_DIR, entry.out),
        bundle: true,
        format: entry.format,
        target: ['chrome120'],
        platform: 'browser',
        charset: 'ascii',
        minify: false,
        legalComments: 'inline',
      })
    )
  );

  console.log(
    `[Rebuild] Bundled ${entries.length} extension entry point(s): ${entries
      .map((e) => e.out)
      .join(', ')}`
  );
}

function copyDir(src, dest) {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/** Collects deterministic, POSIX-normalized relative file paths beneath a directory. */
function listRelativeFiles(rootDir, currentDir = rootDir) {
  const results = [];
  const entries = fs
    .readdirSync(currentDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listRelativeFiles(rootDir, fullPath));
    } else {
      results.push(path.relative(rootDir, fullPath).split(path.sep).join('/'));
    }
  }
  return results;
}

function addDirToZip(zipFolder, folderPath) {
  for (const entry of fs.readdirSync(folderPath, { withFileTypes: true })) {
    const fullPath = path.join(folderPath, entry.name);
    if (entry.isDirectory()) {
      addDirToZip(zipFolder.folder(entry.name), fullPath);
    } else {
      zipFolder.file(entry.name, fs.readFileSync(fullPath));
    }
  }
}

/** Generates compact offline Lucide and Unicode emoji catalog JSON files under extension/data/. */
function generateIconCatalogAssets() {
  const dataDir = path.join(EXTENSION_DIR, 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  // 1. Lucide catalog from installed lucide-static package (names, tags, and validated inner SVG primitives)
  const lucideDir = path.resolve('node_modules/lucide-static');
  const lucidePkg = JSON.parse(fs.readFileSync(path.join(lucideDir, 'package.json'), 'utf-8'));
  const lucideTags = JSON.parse(fs.readFileSync(path.join(lucideDir, 'tags.json'), 'utf-8'));
  const iconsDir = path.join(lucideDir, 'icons');
  const svgFiles = fs
    .readdirSync(iconsDir)
    .filter((f) => f.endsWith('.svg'))
    .sort((a, b) => a.localeCompare(b));

  const lucideRows = [];
  for (const fileName of svgFiles) {
    const iconName = fileName.slice(0, -4);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(iconName)) continue;
    const rawSvg = fs.readFileSync(path.join(iconsDir, fileName), 'utf-8');
    const match = rawSvg.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
    if (!match) continue;
    const innerSvg = match[1].replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();
    assertSafeLucideInnerSvg(iconName, innerSvg);
    const tagsList = Array.isArray(lucideTags[iconName])
      ? lucideTags[iconName].filter((t) => typeof t === 'string').join(' ')
      : '';
    lucideRows.push([iconName, tagsList, innerSvg]);
  }

  const lucideCatalog = {
    version: String(lucidePkg.version || 'latest'),
    icons: lucideRows,
  };
  fs.writeFileSync(
    path.join(dataDir, 'lucide-catalog.json'),
    JSON.stringify(lucideCatalog),
    'utf-8'
  );

  // 2. Unicode emoji catalog from emojibase-data (filtering out non-group regional/component codepoints)
  const emojiRaw = JSON.parse(
    fs.readFileSync(path.resolve('node_modules/emojibase-data/en/compact.json'), 'utf-8')
  );
  const emojiRows = [];
  for (const entry of emojiRaw) {
    if (!entry || typeof entry.unicode !== 'string' || typeof entry.label !== 'string') continue;
    if (typeof entry.group !== 'number' || entry.group === 2) continue;
    const tagsStr = Array.isArray(entry.tags)
      ? entry.tags.filter((t) => typeof t === 'string').join(' ')
      : '';
    emojiRows.push([entry.unicode, entry.label, tagsStr]);
  }
  fs.writeFileSync(
    path.join(dataDir, 'emoji-catalog.json'),
    JSON.stringify({ emojis: emojiRows }),
    'utf-8'
  );

  console.log(
    `[Rebuild] Generated icon catalogs: ${lucideRows.length} Lucide icons (v${lucideCatalog.version}), ${emojiRows.length} Unicode emojis`
  );
}

const REQUIRED_EXTENSION_FILES = [
  'manifest.json',
  'LICENSE',
  'THIRD_PARTY_NOTICES.txt',
  'content.js',
  'cronometer_rpc_sniffer.js',
  'content.css',
  'waitrose_content.js',
  'ocado_content.js',
  'background.js',
  'popup.html',
  'popup.js',
  'shortcodes.json',
  'mappings.json',
  'drinks.json',
  'endings.json',
  'exclusions.json',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
  'data/lucide-catalog.json',
  'data/emoji-catalog.json',
];

async function rebuild() {
  const { displayVersion, manifestVersion } = readVersionInfo();
  syncManifestVersion(displayVersion, manifestVersion);
  syncPopupVersion(displayVersion);
  syncLicenseFiles();
  generateIconCatalogAssets();
  await bundleExtensionEntries();

  for (const relPath of REQUIRED_EXTENSION_FILES) {
    const absPath = path.join(EXTENSION_DIR, relPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Required compiled extension asset missing: ${relPath}`);
    }
  }

  // 1. Cleanly mirror compiled extension files to public/extension (removing stale artefacts)
  fs.rmSync(PUBLIC_EXTENSION_DIR, { recursive: true, force: true });
  copyDir(EXTENSION_DIR, PUBLIC_EXTENSION_DIR);

  // 2. Build DEFLATE-compressed ZIP archive
  const zip = new JSZip();
  addDirToZip(zip, EXTENSION_DIR);
  const zipDir = path.dirname(ZIP_PATH);
  if (!fs.existsSync(zipDir)) fs.mkdirSync(zipDir, { recursive: true });
  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  fs.writeFileSync(ZIP_PATH, zipBuffer);
  console.log(`[Rebuild] Updated compressed ZIP at ${ZIP_PATH} (${zipBuffer.length} bytes)`);

  // 3. Generate lightweight src/data/extensionManifest.ts (avoids inlining multi-MB scripts into the SPA bundle)
  const manifestRaw = fs.readFileSync(path.join(EXTENSION_DIR, 'manifest.json'), 'utf-8');
  const assetList = listRelativeFiles(EXTENSION_DIR);
  const moduleContent = [
    '// Copyright (C) 2026 David Ma',
    '// SPDX-License-Identifier: GPL-3.0-or-later',
    '',
    '/**',
    ' * Auto-generated by scripts/rebuild-assets.js — do not edit manually.',
    ' * Holds manifest metadata for initial render and the exact list of compiled',
    ' * extension assets fetched on demand from /extension/* when creating a ZIP.',
    ' * Docs:',
    ' * - Vite Static Assets (public/): https://vite.dev/guide/assets.html#the-public-directory',
    ' */',
    '',
    `export const EXTENSION_MANIFEST_JSON: string = ${JSON.stringify(manifestRaw)};`,
    '',
    `export const EXTENSION_PACKAGE_ASSETS: readonly string[] = ${JSON.stringify(assetList, null, 2)};`,
    '',
  ].join('\n');

  fs.writeFileSync(EXTENSION_MANIFEST_MODULE_PATH, moduleContent, 'utf-8');
  console.log(
    `[Rebuild] Generated lightweight src/data/extensionManifest.ts (${assetList.length} assets).`
  );
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  rebuild().catch((err) => {
    console.error('[Rebuild] Failed:', err);
    process.exit(1);
  });
}
