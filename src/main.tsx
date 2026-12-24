// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * ============================================================================
 * Cronometer Shortcode Companion — Extension Downloader SPA Entry Point
 * ============================================================================
 *
 * Main Use Cases:
 *   1. Displays the Chrome extension's name and current version read from its
 *      bundled manifest.json.
 *   2. Packages all compiled extension scripts, default JSON configuration files,
 *      and icons into a single downloadable .zip archive for local Chrome loading.
 *
 * Official Documentation for Core Project Technologies:
 *   - React 19 (UI & Context): https://react.dev/reference/react
 *   - TypeScript: https://www.typescriptlang.org/docs/
 *   - Vite: https://vite.dev/guide/
 *   - Tailwind CSS v4: https://tailwindcss.com/docs
 *   - JSZip: https://stuk.github.io/jszip/
 *   - Lucide React Icons: https://lucide.dev/guide/packages/lucide-react
 * ============================================================================
 */

import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AppServicesProvider } from './services/appServices.tsx';

createRoot(document.getElementById('root')!).render(
  <AppServicesProvider>
    <App />
  </AppServicesProvider>
);
