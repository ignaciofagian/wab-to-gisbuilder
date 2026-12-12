import { createHash } from 'node:crypto';
import type { MapImage } from '@ignaciofagian/gisbuilder-config';

/** Collects the images referenced by generated styles (deduplicated by content). */
export class ImageCollector {
  private readonly images = new Map<string, MapImage>();

  /** Registers an image and returns its id. */
  add(url: string, options: { pixelRatio?: number; width?: number; height?: number } = {}): string {
    const id = `img-${createHash('sha1')
      .update(url)
      .update(String(options.pixelRatio ?? 1))
      .digest('hex')
      .slice(0, 12)}`;
    if (!this.images.has(id)) {
      this.images.set(id, {
        id,
        url,
        pixelRatio: options.pixelRatio ?? 1,
        sdf: false,
        ...(options.width ? { width: options.width } : {}),
        ...(options.height ? { height: options.height } : {}),
      });
    }
    return id;
  }

  list(): MapImage[] {
    return [...this.images.values()];
  }
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
