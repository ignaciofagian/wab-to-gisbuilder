import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import type { ArcGisClient } from '../arcgis/client.ts';
import type { PortalItem, WabConfig, WebMap } from '../arcgis/types.ts';
import { LocalAppLocation, RemoteAppLocation, type AppLocation } from './app-location.ts';

export const DEFAULT_PORTAL_URL = 'https://www.arcgis.com';

/** What the user pointed the migrator at, before anything is downloaded. */
export type InputDescriptor =
  | { kind: 'item'; itemId: string; portalUrl: string }
  | { kind: 'config-url'; url: string }
  | { kind: 'local'; path: string };

export interface ResolvedInput {
  /** Human readable origin, stored in the report and metadata. */
  source: string;
  /** Present when the input is a Web AppBuilder app (absent for bare web maps). */
  wabConfig?: WabConfig;
  webMap: WebMap;
  webMapItem?: PortalItem;
  portalUrl?: string;
  location?: AppLocation;
}

export interface ResolveInputOptions {
  client: ArcGisClient;
  /** Portal for bare item ids. */
  portalUrl?: string;
  /** Web map override: a local JSON file or an item id (useful for offline migrations). */
  webMap?: string;
}

const ITEM_ID = /^[0-9a-f]{32}$/i;

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Parses the CLI input: app URL, item page URL, config URL, item id, or local path. */
export function describeInput(input: string, portalUrl = DEFAULT_PORTAL_URL): InputDescriptor {
  const trimmed = input.trim();
  if (ITEM_ID.test(trimmed)) return { kind: 'item', itemId: trimmed, portalUrl: trimSlash(portalUrl) };

  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    const id = url.searchParams.get('id') ?? url.searchParams.get('appid') ?? url.searchParams.get('webmap');
    if (id && ITEM_ID.test(id)) {
      // https://<org>.maps.arcgis.com/apps/webappviewer/index.html?id=... or
      // https://host/portal/apps/webappviewer/index.html?id=... or .../home/item.html?id=...
      const marker = url.pathname.search(/\/(apps|home)\//);
      const root = marker >= 0 ? url.pathname.slice(0, marker) : '';
      return { kind: 'item', itemId: id, portalUrl: trimSlash(`${url.origin}${root}`) };
    }
    if (/\.json$/i.test(url.pathname)) return { kind: 'config-url', url: url.href };
    // A Developer Edition app folder: its configuration is config.json.
    const folder = url.pathname.replace(/\/(index\.html?)?$/i, '/');
    return { kind: 'config-url', url: new URL(`${folder}config.json`, url.origin).href };
  }
  return { kind: 'local', path: resolve(trimmed) };
}

function portalOf(config: WabConfig, fallback?: string): string | undefined {
  const portal = config.map?.portalUrl ?? config.portalUrl ?? fallback;
  return portal ? trimSlash(portal.startsWith('//') ? `https:${portal}` : portal) : undefined;
}

async function loadWebMap(
  config: WabConfig,
  options: ResolveInputOptions,
  portalUrl: string | undefined,
): Promise<{ webMap: WebMap; webMapItem?: PortalItem }> {
  if (options.webMap) return loadWebMapOverride(options.webMap, options, portalUrl);
  const itemId = config.map?.itemId;
  if (!itemId) throw new Error('The app config does not reference a web map (map.itemId).');
  if (!portalUrl) throw new Error('The app config does not specify a portal; pass --portal.');
  return loadWebMapItem(itemId, portalUrl, options.client);
}

async function loadWebMapOverride(value: string, options: ResolveInputOptions, portalUrl?: string) {
  if (ITEM_ID.test(value))
    return loadWebMapItem(value, portalUrl ?? options.portalUrl ?? DEFAULT_PORTAL_URL, options.client);
  return { webMap: JSON.parse(await readFile(resolve(value), 'utf8')) as WebMap };
}

async function loadWebMapItem(itemId: string, portalUrl: string, client: ArcGisClient) {
  const itemUrl = `${portalUrl}/sharing/rest/content/items/${itemId}`;
  const [webMapItem, webMap] = await Promise.all([
    client.getJson<PortalItem>(itemUrl),
    client.getJson<WebMap>(`${itemUrl}/data`),
  ]);
  return { webMap, webMapItem };
}

function isWabConfig(value: unknown): value is WabConfig {
  return Boolean(
    value &&
    typeof value === 'object' &&
    ('widgetOnScreen' in value || 'widgetPool' in value || ('map' in value && 'theme' in value)),
  );
}

function isWebMap(value: unknown): value is WebMap {
  return Boolean(value && typeof value === 'object' && ('operationalLayers' in value || 'baseMap' in value));
}

async function fromLocal(path: string, options: ResolveInputOptions): Promise<ResolvedInput> {
  if (!existsSync(path)) throw new Error(`File or folder not found: ${path}`);
  const file = statSync(path).isDirectory() ? join(path, 'config.json') : path;
  const json: unknown = JSON.parse(await readFile(file, 'utf8'));

  const source = relative(process.cwd(), file) || file;
  if (isWebMap(json) && !isWabConfig(json))
    return { source, webMap: json, ...(options.portalUrl ? { portalUrl: options.portalUrl } : {}) };
  if (!isWabConfig(json)) throw new Error(`${file} is neither a Web AppBuilder config nor a web map.`);

  const portalUrl = portalOf(json, options.portalUrl);
  return {
    source,
    wabConfig: json,
    ...(await loadWebMap(json, options, portalUrl)),
    ...(portalUrl ? { portalUrl } : {}),
    location: new LocalAppLocation(dirname(file)),
  };
}

async function fromConfigUrl(url: string, options: ResolveInputOptions): Promise<ResolvedInput> {
  const json = await options.client.getJson<unknown>(url);
  if (isWebMap(json) && !isWabConfig(json)) return { source: url, webMap: json };
  if (!isWabConfig(json)) throw new Error(`${url} is neither a Web AppBuilder config nor a web map.`);
  const portalUrl = portalOf(json, options.portalUrl);
  return {
    source: url,
    wabConfig: json,
    ...(await loadWebMap(json, options, portalUrl)),
    ...(portalUrl ? { portalUrl } : {}),
    location: new RemoteAppLocation(new URL('.', url).href, options.client),
  };
}

async function fromItem(
  itemId: string,
  portalUrl: string,
  options: ResolveInputOptions,
): Promise<ResolvedInput> {
  const itemUrl = `${portalUrl}/sharing/rest/content/items/${itemId}`;
  const item = await options.client.getJson<PortalItem>(itemUrl);
  const source = `${portalUrl}/home/item.html?id=${itemId}`;

  if (item.type === 'Web Map') {
    const webMap = await options.client.getJson<WebMap>(`${itemUrl}/data`);
    return { source, webMap, webMapItem: item, portalUrl };
  }
  if (item.type !== 'Web Mapping Application') {
    throw new Error(`Item ${itemId} is a "${item.type}", not a Web AppBuilder app or web map.`);
  }
  const config = await options.client.getJson<unknown>(`${itemUrl}/data`);
  if (!isWabConfig(config)) {
    throw new Error(
      `Item ${itemId} is not a Web AppBuilder app (it may be a configurable app template or Experience Builder app).`,
    );
  }
  const appPortal = portalOf(config, portalUrl) ?? portalUrl;
  return {
    source,
    wabConfig: config,
    ...(await loadWebMap(config, options, appPortal)),
    portalUrl: appPortal,
    // Hosted apps resolve relative assets against the portal's Web AppBuilder viewer.
    location: new RemoteAppLocation(`${portalUrl}/apps/webappviewer/`, options.client, { itemId }),
  };
}

/** Downloads (or reads) the app config and its web map. */
export async function resolveInput(input: string, options: ResolveInputOptions): Promise<ResolvedInput> {
  const descriptor = describeInput(input, options.portalUrl);
  switch (descriptor.kind) {
    case 'item':
      return fromItem(descriptor.itemId, descriptor.portalUrl, options);
    case 'config-url':
      return fromConfigUrl(descriptor.url, options);
    case 'local':
      return fromLocal(descriptor.path, options);
  }
}
