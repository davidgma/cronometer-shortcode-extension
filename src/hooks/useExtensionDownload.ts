// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Thin React lifecycle glue hook bridging manifest domain metadata
 * and injected downloader services into declarative UI state with re-entry guards.
 * Docs:
 * - React Hooks Reference: https://react.dev/reference/react/hooks
 * - React useRef: https://react.dev/reference/react/useRef
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  EXTENSION_MANIFEST_JSON,
  EXTENSION_PACKAGE_ASSETS,
} from '../data/extensionManifest';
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
  statusMessage: string | null;
  errorMessage: string | null;
  downloadExtensionZip: () => Promise<void>;
  downloadDeployScript: () => void;
}

export function useExtensionDownload(): UseExtensionDownloadResult {
  const { extensionPackager, deployScriptDownloader } = useAppServices();
  const [isDownloading, setIsDownloading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isDownloadingRef = useRef(false);

  const metadata = useMemo(
    () => parseManifestMetadata(EXTENSION_MANIFEST_JSON),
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
    if (isDownloadingRef.current) return;
    isDownloadingRef.current = true;
    try {
      setErrorMessage(null);
      setStatusMessage(null);
      setIsDownloading(true);
      const savedName = await extensionPackager.packageAssetsAndDownload(
        EXTENSION_PACKAGE_ASSETS,
        metadata.zipFileName
      );
      setStatusMessage(`Started download of ${savedName}.`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error creating extension ZIP file.';
      console.error('[useExtensionDownload] Failed to package extension:', err);
      setErrorMessage(message);
    } finally {
      isDownloadingRef.current = false;
      setIsDownloading(false);
    }
  }, [extensionPackager, metadata.zipFileName]);

  const downloadDeployScript = useCallback(() => {
    try {
      setErrorMessage(null);
      const savedName = deployScriptDownloader.downloadScript();
      setStatusMessage(`Started download of ${savedName}.`);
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
    statusMessage,
    errorMessage,
    downloadExtensionZip,
    downloadDeployScript,
  };
}
