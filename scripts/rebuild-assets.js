/**
 * Purpose: Builds Chrome MV3 extension bundles from extension-src/ using esbuild,
 * syncs the single-source version (with 4-part MV3 manifest mapping) into
 * extension/manifest.json and popup.html, and regenerates the downloadable ZIP
 * and src/data/defaultFiles.ts bundle.
 */

import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';
import JSZip from 'jszip';

const EXTENSION_DIR = path.resolve('extension');
const EXTENSION_SRC_DIR = path.resolve('extension-src');
const PUBLIC_EXTENSION_DIR = path.resolve('public/extension');
const ZIP_PATH = path.resolve('public/assets/aistudio/cronometer_shortcode_companion_0f67f9f1.zip');
const DEFAULT_FILES_PATH = path.resolve('src/data/defaultFiles.ts');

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

/** Updates the version badge in extension/popup.html if present. */
function syncPopupVersion(displayVersion) {
  const popupPath = path.join(EXTENSION_DIR, 'popup.html');
  if (!fs.existsSync(popupPath)) return;
  const html = fs.readFileSync(popupPath, 'utf-8');
  const updated = html.replace(
    /(<span[^>]*id="popup-version"[^>]*>)[^<]*(<\/span>)/,
    `$1v${displayVersion}$2`
  );
  if (updated !== html) {
    fs.writeFileSync(popupPath, updated, 'utf-8');
  }
}

/** Bundles any existing TypeScript entry points under extension-src/ into extension/. */
async function bundleExtensionEntries() {
  const entries = [
    { src: 'background/index.ts', out: 'background.js', format: 'esm' },
    { src: 'popup/index.ts', out: 'popup.js', format: 'esm' },
    { src: 'grocery/waitroseEntry.ts', out: 'waitrose_content.js', format: 'iife' },
    { src: 'grocery/ocadoEntry.ts', out: 'ocado_content.js', format: 'iife' },
    { src: 'cronometer/entry.ts', out: 'content.js', format: 'iife' },
    { src: 'cronometer/pageRpcSniffer.ts', out: 'cronometer_rpc_sniffer.js', format: 'iife' },
  ];

  const activeEntries = entries.filter((entry) =>
    fs.existsSync(path.join(EXTENSION_SRC_DIR, entry.src))
  );

  await Promise.all(
    activeEntries.map((entry) =>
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

  if (activeEntries.length > 0) {
    console.log(
      `[Rebuild] Bundled ${activeEntries.length} extension entry point(s): ${activeEntries
        .map((e) => e.out)
        .join(', ')}`
    );
  }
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

  // 1. Lucide catalog from installed lucide-static package (names, tags, and inner SVG primitives)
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

async function rebuild() {
  const { displayVersion, manifestVersion } = readVersionInfo();
  syncManifestVersion(displayVersion, manifestVersion);
  syncPopupVersion(displayVersion);
  syncLicenseFiles();
  generateIconCatalogAssets();
  await bundleExtensionEntries();

  // 1. Copy compiled extension files to public/extension
  copyDir(EXTENSION_DIR, PUBLIC_EXTENSION_DIR);

  // 2. Build ZIP archive
  const zip = new JSZip();
  addDirToZip(zip, EXTENSION_DIR);
  const zipDir = path.dirname(ZIP_PATH);
  if (!fs.existsSync(zipDir)) fs.mkdirSync(zipDir, { recursive: true });
  fs.writeFileSync(ZIP_PATH, await zip.generateAsync({ type: 'nodebuffer' }));
  console.log(`[Rebuild] Updated ZIP at ${ZIP_PATH}`);

  // 3. Generate src/data/defaultFiles.ts
  const shortcodesRaw = fs.readFileSync(path.join(EXTENSION_DIR, 'shortcodes.json'), 'utf-8');
  const mappingsRaw = fs.readFileSync(path.join(EXTENSION_DIR, 'mappings.json'), 'utf-8');
  const drinksRaw = fs.readFileSync(path.join(EXTENSION_DIR, 'drinks.json'), 'utf-8');
  const endingsRaw = fs.readFileSync(path.join(EXTENSION_DIR, 'endings.json'), 'utf-8');
  const exclusionsRaw = fs.readFileSync(path.join(EXTENSION_DIR, 'exclusions.json'), 'utf-8');

  const filesToInclude = [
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
  ];

  let tsContent = `// Copyright (C) 2026 David Ma\n// SPDX-License-Identifier: GPL-3.0-or-later\n\nimport { ShortcodeItem } from '../types/extension';\nexport type { ShortcodeItem };\n\n`;
  tsContent += `export const DEFAULT_SHORTCODES: Record<string, ShortcodeItem> = ${shortcodesRaw};\n\n`;
  tsContent += `export const DEFAULT_MAPPINGS: Record<string, string> = ${mappingsRaw};\n\n`;
  tsContent += `export const DEFAULT_DRINKS: string[] = ${drinksRaw};\n\n`;
  tsContent += `export const DEFAULT_ENDINGS: string[] = ${endingsRaw};\n\n`;
  tsContent += `export const DEFAULT_EXCLUSIONS: string[] = ${exclusionsRaw};\n\n`;
  tsContent += `export const DEFAULT_FILES: Record<string, string> = {\n`;

  filesToInclude.forEach((fileName, idx) => {
    const filePath = path.join(EXTENSION_DIR, fileName);
    if (fs.existsSync(filePath)) {
      const fileCode = fs.readFileSync(filePath, 'utf-8');
      const isLast = idx === filesToInclude.length - 1;
      tsContent += `  ${JSON.stringify(fileName)}: ${JSON.stringify(fileCode)}${isLast ? '' : ','}\n`;
    }
  });

  tsContent += `};\n\nexport const DEFAULT_FILE_CONTENTS = DEFAULT_FILES;\n`;
  fs.writeFileSync(DEFAULT_FILES_PATH, tsContent, 'utf-8');
  console.log('[Rebuild] Generated clean defaultFiles.ts successfully.');
}

rebuild().catch((err) => {
  console.error('[Rebuild] Failed:', err);
  process.exit(1);
});
