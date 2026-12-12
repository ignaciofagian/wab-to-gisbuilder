import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import type { ArcGisClient } from '../arcgis/client.ts';

/**
 * Where the original Web AppBuilder app lives. Used to read widget config
 * files and to resolve app-relative assets (logos, thumbnails).
 */
export interface AppLocation {
  readonly description: string;
  readJson(path: string): Promise<unknown>;
  /** Absolute URL (or data URI for local files) of an app-relative asset, if it can be resolved. */
  resolveUrl(path: string): string | undefined;
}

const ABSOLUTE = /^(?:[a-z]+:)?\/\//i;
const MAX_INLINE_BYTES = 256 * 1024;
const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

function stripPrefix(path: string): string {
  return path.replace(/^\.\//, '').replace(/^\$\{appPath\}\/?/, '');
}

export class RemoteAppLocation implements AppLocation {
  readonly description: string;
  private readonly baseUrl: string;
  private readonly client: ArcGisClient;

  constructor(baseUrl: string, client: ArcGisClient) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    this.description = this.baseUrl;
    this.client = client;
  }

  readJson(path: string): Promise<unknown> {
    return this.client.getJson(new URL(stripPrefix(path), this.baseUrl).href);
  }

  resolveUrl(path: string): string | undefined {
    if (path.startsWith('data:') || ABSOLUTE.test(path))
      return path.startsWith('//') ? `https:${path}` : path;
    return new URL(stripPrefix(path), this.baseUrl).href;
  }
}

/** A Web AppBuilder Developer Edition app folder on disk. Assets are inlined as data URIs. */
export class LocalAppLocation implements AppLocation {
  readonly description: string;
  private readonly folder: string;

  constructor(folder: string) {
    this.folder = resolve(folder);
    this.description = this.folder;
  }

  async readJson(path: string): Promise<unknown> {
    return JSON.parse(await readFile(resolve(this.folder, stripPrefix(path)), 'utf8'));
  }

  resolveUrl(path: string): string | undefined {
    if (path.startsWith('data:') || ABSOLUTE.test(path))
      return path.startsWith('//') ? `https:${path}` : path;
    const file = resolve(this.folder, stripPrefix(path));
    const mime = MIME_TYPES[extname(file).toLowerCase()];
    if (!mime || !existsSync(file) || statSync(file).size > MAX_INLINE_BYTES) return undefined;
    return `data:${mime};base64,${readFileSync(file).toString('base64')}`;
  }
}
