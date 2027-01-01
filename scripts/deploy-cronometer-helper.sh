#!/usr/bin/env bash
# Purpose: Standalone local deployment script for Cronometer Shortcode Extension.
# Finds the highest-versioned ZIP in downloads (leaving the original ZIP untouched),
# verifies archive integrity, extracts into a temporary staging folder, and syncs
# cleanly to both the local Chrome unpacked folder and pCloud mirror.
set -euo pipefail

# Script & extension identifiers (kept in sync with extension-src/shared/version.ts)
scriptVersion="1.002"
targetDirectory="cronometer-helper"
zipBaseName="cronometer-shortcodes"
currentYear="$(date +%Y)"

# Base directories
targetBaseDirectory="$HOME/local/setup/chrome"
sourceDirectory="$HOME/pCloudDrive/${currentYear}/downloads"
pcloudBaseDirectory="$HOME/pCloudDrive/${currentYear}/subjects/computers/setup/chrome"

if [[ -z "$scriptVersion" || -z "$targetDirectory" || -z "$zipBaseName" ]]; then
  echo "Error: scriptVersion, targetDirectory, and zipBaseName must be non-empty." >&2
  exit 1
fi

if [[ ! "$currentYear" =~ ^[0-9]{4}$ ]]; then
  echo "Error: Could not determine valid 4-digit current year (got '${currentYear}')." >&2
  exit 1
fi

# Verify required tools before inspecting or touching files
if ! command -v unzip >/dev/null 2>&1; then
  echo "Error: Required command 'unzip' is not installed or not in PATH." >&2
  exit 1
fi

# Verify source and mounted pCloud base directories exist before modifying anything
if [[ ! -d "$sourceDirectory" ]]; then
  echo "Error: Source downloads directory not found (is pCloud Drive mounted?): $sourceDirectory" >&2
  exit 1
fi

if [[ ! -d "$pcloudBaseDirectory" ]]; then
  echo "Error: pCloud destination base directory not found (is pCloud Drive mounted?): $pcloudBaseDirectory" >&2
  exit 1
fi

targetPath="${targetBaseDirectory%/}/${targetDirectory}"
pcloudPath="${pcloudBaseDirectory%/}/${targetDirectory}"

# Discover matching versioned ZIP archives, including Chrome duplicate suffixes like ' (1).zip'
shopt -s nullglob
candidates=("${sourceDirectory%/}/${zipBaseName}"_v*.zip)
shopt -u nullglob

if (( ${#candidates[@]} == 0 )); then
  echo "Error: No ZIP files matching '${zipBaseName}_v*.zip' found in $sourceDirectory" >&2
  exit 1
fi

zipPattern="^${zipBaseName}_v([0-9]+(\.[0-9]+)*)( \([0-9]+\))?\.zip$"

# Sort by parsed version number first (sort -V) and tie-break by newest modification time
latestZip="$(
  for file in "${candidates[@]}"; do
    base="$(basename "$file")"
    if [[ "$base" =~ $zipPattern ]]; then
      ver="${BASH_REMATCH[1]}"
      mtime="$(stat -c '%Y' "$file" 2>/dev/null || stat -f '%m' "$file")"
      printf '%s\t%s\t%s\n' "$ver" "$mtime" "$file"
    fi
  done | sort -t $'\t' -k1,1V -k2,2n | tail -n 1 | cut -f3-
)"

if [[ -z "$latestZip" || ! -f "$latestZip" ]]; then
  echo "Error: No valid versioned ZIP matching '${zipBaseName}_v<version>.zip' found in $sourceDirectory" >&2
  exit 1
fi

echo "Deploy script version: ${scriptVersion}"
echo "Selected latest ZIP:   $(basename "$latestZip")"
echo "Local destination:     ${targetPath}"
echo "pCloud destination:    ${pcloudPath}"

# Verify archive integrity before modifying any existing files
unzip -tq "$latestZip"

# Extract into an isolated staging directory with automatic cleanup on exit
stagingDir="$(mktemp -d)"
cleanup() {
  rm -rf "$stagingDir"
}
trap cleanup EXIT

unzip -oq "$latestZip" -d "$stagingDir"

# Sync helper: prefer rsync -a --delete with a safe find + cp -a fallback
sync_directory() {
  local srcDir="$1"
  local destDir="$2"

  mkdir -p "$destDir"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete "${srcDir}/" "${destDir}/"
  else
    find "$destDir" -mindepth 1 -delete
    cp -a "${srcDir}/." "${destDir}/"
  fi
}

sync_directory "$stagingDir" "$targetPath"
sync_directory "$stagingDir" "$pcloudPath"

echo
echo "Unpacked files in ${targetPath}:"
ls -la "$targetPath"
