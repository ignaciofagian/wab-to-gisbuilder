import type { MapImage } from '@ignaciofagian/gisbuilder-config';

/**
 * Short, stable hash of a text (two 32-bit FNV-1a variants, 12 hex digits).
 * Pure JavaScript so the converter also runs in browsers.
 */
export function hashText(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995) ^ (b >>> 15);
  }
  const hex = (value: number): string => (value >>> 0).toString(16).padStart(8, '0');
  return `${hex(a)}${hex(b)}`.slice(0, 12);
}

/** Collects the images referenced by generated styles (deduplicated by content). */
export class ImageCollector {
  private readonly images = new Map<string, MapImage>();

  /** Registers an image and returns its id. */
  add(url: string, options: { pixelRatio?: number; width?: number; height?: number } = {}): string {
    const id = `img-${hashText(`${url}\n${options.pixelRatio ?? 1}`)}`;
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
