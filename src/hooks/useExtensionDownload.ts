// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Thin React lifecycle glue hook bridging manifest domain metadata
 * and the injected ExtensionPackagerPort into declarative UI state.
 */

import { useCallback, useMemo, useState } from 'react';
import { DEFAULT_FILE_CONTENTS } from '../data/defaultFiles';
import {
  ExtensionManifestMetadata,
  parseManifestMetadata,
} from '../domain/extensionManifest';
import { useAppServices } from '../services/appServices';

export interface UseExtensionDownloadResult {
  metadata: ExtensionManifestMetadata;
  deployScriptFileName: string;
  deployScriptVersion: string;
  isDownloading: boolean;
  errorMessage: string | null;
  downloadExtensionZip: () => Promise<void>;
  downloadDeployScript: () => void;
}

export function useExtensionDownload(): UseExtensionDownloadResult {
  const { extensionPackager, deployScriptDownloader } = useAppServices();
  const [isDownloading, setIsDownloading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const metadata = useMemo(
    () => parseManifestMetadata(DEFAULT_FILE_CONTENTS['manifest.json']),
    []
  );

  const deployScriptFileName = useMemo(
    () => deployScriptDownloader.getFileName(),
    [deployScriptDownloader]
  );

  const deployScriptVersion = useMemo(
    () => deployScriptDownloader.getScriptVersion(),
    [deployScriptDownloader]
  );

  const downloadExtensionZip = useCallback(async () => {
    try {
      setErrorMessage(null);
      setIsDownloading(true);
      await extensionPackager.packageAndDownload(
        DEFAULT_FILE_CONTENTS,
        metadata.zipFileName
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error creating extension ZIP file.';
      console.error('[useExtensionDownload] Failed to package extension:', err);
      setErrorMessage(message);
    } finally {
      setIsDownloading(false);
    }
  }, [extensionPackager, metadata.zipFileName]);

  const downloadDeployScript = useCallback(() => {
    try {
      setErrorMessage(null);
      deployScriptDownloader.downloadScript();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error downloading deployment script.';
      console.error('[useExtensionDownload] Failed to download deploy script:', err);
      setErrorMessage(message);
    }
  }, [deployScriptDownloader]);

  return {
    metadata,
    deployScriptFileName,
    deployScriptVersion,
    isDownloading,
    errorMessage,
    downloadExtensionZip,
    downloadDeployScript,
  };
}
