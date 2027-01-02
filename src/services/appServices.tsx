// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Composition root factory and React Context provider injecting
 * concrete infrastructure service instances into the downloader SPA and
 * disposing all owned services on unmount.
 * Docs:
 * - React createContext: https://react.dev/reference/react/createContext
 * - React useEffect Cleanup: https://react.dev/reference/react/useEffect
 */

import React, { createContext, useContext, useEffect, useMemo } from 'react';
import deployScriptRaw from '../../scripts/deploy-cronometer-helper.sh?raw';
import {
  BrowserDeployScriptDownloader,
  DeployScriptDownloaderPort,
} from './deployScriptService';
import {
  BrowserExtensionPackager,
  ExtensionPackagerPort,
} from './extensionPackager';

export interface AppServices {
  extensionPackager: ExtensionPackagerPort;
  deployScriptDownloader: DeployScriptDownloaderPort;
}

/** Wires concrete OOP infrastructure instances once at the application boundary. */
export function createAppServices(): AppServices {
  return {
    extensionPackager: new BrowserExtensionPackager(),
    deployScriptDownloader: new BrowserDeployScriptDownloader(deployScriptRaw),
  };
}

const AppServicesContext = createContext<AppServices | null>(null);

export function AppServicesProvider({
  children,
  services,
}: {
  children: React.ReactNode;
  services?: AppServices;
}) {
  const value = useMemo(() => services ?? createAppServices(), [services]);

  useEffect(() => {
    // Only dispose services created by this provider (caller-injected mocks manage their own lifecycle)
    if (services) return undefined;
    return () => {
      value.extensionPackager.dispose();
      value.deployScriptDownloader.dispose();
    };
  }, [services, value]);

  return (
    <AppServicesContext.Provider value={value}>
      {children}
    </AppServicesContext.Provider>
  );
}

export function useAppServices(): AppServices {
  const ctx = useContext(AppServicesContext);
  if (!ctx) {
    throw new Error('useAppServices must be used within an AppServicesProvider.');
  }
  return ctx;
}
