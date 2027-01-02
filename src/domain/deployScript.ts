// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure domain validator verifying that the bundled Bash deployment script
 * matches the single-source version, target directory, and ZIP base name constants.
 * Docs:
 * - GNU Bash Manual: https://www.gnu.org/software/bash/manual/
 * - RegExp Reference: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/RegExp
 */

import { ValidationError } from '../../extension-src/shared/errors';
import {
  DEPLOY_SCRIPT_VERSION,
  getDeployScriptFileName,
  TARGET_DIRECTORY,
  ZIP_BASE_NAME,
} from '../../extension-src/shared/version';

export interface DeployScriptExpectations {
  scriptVersion: string;
  targetDirectory: string;
  zipBaseName: string;
}

export interface ValidatedDeployScript {
  content: string;
  fileName: string;
  scriptVersion: string;
  targetDirectory: string;
  zipBaseName: string;
}

const DEFAULT_EXPECTATIONS: DeployScriptExpectations = {
  scriptVersion: DEPLOY_SCRIPT_VERSION,
  targetDirectory: TARGET_DIRECTORY,
  zipBaseName: ZIP_BASE_NAME,
};

function extractShellAssignment(script: string, variableName: string): string | null {
  const regex = new RegExp(`^${variableName}="([^"\\r\\n]+)"$`, 'm');
  const match = script.match(regex);
  return match ? match[1] : null;
}

/**
 * Validates that raw Bash script content starts with the expected shebang,
 * normalizes to Unix LF line endings, and matches the canonical constants.
 */
export function validateDeployScriptSource(
  rawScript: string,
  expected: DeployScriptExpectations = DEFAULT_EXPECTATIONS
): ValidatedDeployScript {
  if (typeof rawScript !== 'string' || !rawScript.trim()) {
    throw new ValidationError('Deployment script content is empty.');
  }

  const normalized = rawScript.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('#!/usr/bin/env bash\n')) {
    throw new ValidationError('Deployment script must start with #!/usr/bin/env bash.');
  }

  const scriptVersion = extractShellAssignment(normalized, 'scriptVersion');
  const targetDirectory = extractShellAssignment(normalized, 'targetDirectory');
  const zipBaseName = extractShellAssignment(normalized, 'zipBaseName');

  if (scriptVersion !== expected.scriptVersion) {
    throw new ValidationError(
      `Deploy script scriptVersion ("${scriptVersion ?? 'missing'}") does not match expected "${expected.scriptVersion}".`
    );
  }
  if (targetDirectory !== expected.targetDirectory) {
    throw new ValidationError(
      `Deploy script targetDirectory ("${targetDirectory ?? 'missing'}") does not match expected "${expected.targetDirectory}".`
    );
  }
  if (zipBaseName !== expected.zipBaseName) {
    throw new ValidationError(
      `Deploy script zipBaseName ("${zipBaseName ?? 'missing'}") does not match expected "${expected.zipBaseName}".`
    );
  }

  return {
    content: normalized,
    fileName: getDeployScriptFileName(targetDirectory, scriptVersion),
    scriptVersion,
    targetDirectory,
    zipBaseName,
  };
}
