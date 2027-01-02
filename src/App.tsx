// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure declarative React UI rendering the extension name, version,
 * ZIP download button, and versioned deployment script download button with
 * visible target filenames and accessible status/busy feedback.
 * Docs:
 * - React Components: https://react.dev/learn/your-first-component
 * - Lucide React Icons: https://lucide.dev/guide/packages/lucide-react
 * - ARIA Live Regions: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/ARIA_Live_Regions
 */

import React from 'react';
import { Download, Terminal } from 'lucide-react';
import { useExtensionDownload } from './hooks/useExtensionDownload';

export default function App() {
  const {
    metadata,
    deployScriptFileName,
    deployScriptVersion,
    isDownloading,
    statusMessage,
    errorMessage,
    downloadExtensionZip,
    downloadDeployScript,
  } = useExtensionDownload();

  return (
    <main className="min-h-screen bg-white text-slate-900 flex items-center justify-center p-6 font-sans">
      <div className="w-full max-w-md border border-slate-200 rounded-xl bg-white p-8 shadow-sm text-center">
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
          {metadata.name}
        </h1>

        <p className="mt-2 text-sm font-medium text-blue-700">
          Version {metadata.version}
        </p>

        <div className="mt-6 flex flex-col gap-4">
          <div>
            <button
              type="button"
              onClick={() => void downloadExtensionZip()}
              disabled={isDownloading}
              aria-busy={isDownloading}
              title={metadata.zipFileName}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-wait disabled:opacity-60 cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{isDownloading ? 'Creating .zip...' : 'Download .zip'}</span>
            </button>
            <p className="mt-1.5 text-xs font-mono text-slate-500 break-all">
              {metadata.zipFileName}
            </p>
          </div>

          <div>
            <button
              type="button"
              onClick={downloadDeployScript}
              title={deployScriptFileName}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 cursor-pointer"
            >
              <Terminal className="h-4 w-4" aria-hidden="true" />
              <span>Download deploy script (v{deployScriptVersion})</span>
            </button>
            <p className="mt-1.5 text-xs font-mono text-slate-500 break-all">
              {deployScriptFileName}
            </p>
          </div>
        </div>

        {statusMessage && !errorMessage && (
          <p role="status" aria-live="polite" className="mt-4 text-sm text-green-700">
            {statusMessage}
          </p>
        )}

        {errorMessage && (
          <p role="alert" className="mt-4 text-sm text-red-600">
            {errorMessage}
          </p>
        )}

        <p className="mt-6 text-xs text-slate-500">
          {metadata.licenseSummary}
        </p>
      </div>
    </main>
  );
}
