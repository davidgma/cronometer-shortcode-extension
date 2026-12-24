// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Downloads cross-origin product images using direct CORS fetch first,
 * falling back to the MV3 background service worker via MessageBus on CORS blocks.
 */

import { NetworkError, ValidationError } from '../shared/errors.ts';
import { normalizeOriginUrl } from '../shared/validation.ts';
import { FetchImageResponse, MessageBusPort } from './messageBus.ts';

export interface ImageFetcherPort {
  downloadImageBlob(rawUrl: string): Promise<Blob>;
}

/** Converts a base64 Data URL returned by the background worker back into a Blob. */
function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new ValidationError('Invalid data URL returned from background image fetch.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const mime = header.match(/:(.*?);/)?.[1] || 'image/jpeg';
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export class ExtensionImageFetcher implements ImageFetcherPort {
  private readonly defaultOrigin: string;
  private readonly messageBus: MessageBusPort;

  constructor(defaultOrigin: string, messageBus: MessageBusPort) {
    this.defaultOrigin = defaultOrigin;
    this.messageBus = messageBus;
  }

  public async downloadImageBlob(rawUrl: string): Promise<Blob> {
    const fullUrl = normalizeOriginUrl(rawUrl, this.defaultOrigin);
    if (!fullUrl) {
      throw new ValidationError('Empty or invalid image URL.', 'imageUrl');
    }

    // Attempt direct browser fetch first to avoid base64 serialization when CDN allows CORS
    try {
      const response = await fetch(fullUrl, { mode: 'cors' });
      if (response.ok) {
        return await response.blob();
      }
    } catch {
      // Expected on strict CDN origins; fall through to service-worker proxy
    }

    const response = await this.messageBus.sendRuntimeMessage<FetchImageResponse>({
      action: 'fetch_image_blob',
      url: fullUrl,
    });

    if (!response || !response.success || !response.dataUrl) {
      throw new NetworkError(
        response?.error || 'Background image fetch failed.',
        fullUrl
      );
    }

    return dataUrlToBlob(response.dataUrl);
  }
}
