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

export const ABSOLUTE = /^(?:[a-z]+:)?\/\//i;

export function stripPrefix(path: string): string {
  return path.replace(/^\.\//, '').replace(/^\$\{appPath\}\/?/, '');
}

export interface RemoteAppLocationOptions {
  /**
   * Item id of a hosted app. Web AppBuilder writes it as `${itemId}` in the
   * paths of resources uploaded with the app (logos, images) and replaces it
   * at runtime.
   */
  itemId?: string;
}

export class RemoteAppLocation implements AppLocation {
  readonly description: string;
  private readonly baseUrl: string;
  private readonly client: ArcGisClient;
  private readonly itemId: string | undefined;

  constructor(baseUrl: string, client: ArcGisClient, options: RemoteAppLocationOptions = {}) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    this.description = this.baseUrl;
    this.client = client;
    this.itemId = options.itemId;
  }

  readJson(path: string): Promise<unknown> {
    return this.client.getJson(new URL(stripPrefix(this.expand(path)), this.baseUrl).href);
  }

  resolveUrl(path: string): string | undefined {
    const expanded = stripPrefix(this.expand(path));
    if (expanded.includes('${')) return undefined;
    if (expanded.startsWith('data:') || ABSOLUTE.test(expanded))
      return expanded.startsWith('//') ? `https:${expanded}` : expanded;
    return new URL(expanded, this.baseUrl).href;
  }

  private expand(path: string): string {
    return this.itemId ? path.replaceAll('${itemId}', this.itemId) : path;
  }
}
