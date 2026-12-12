import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import type { WebMap } from '../arcgis/types.ts';
import { LocalAppLocation } from './local-app-location.ts';
import {
  isWabConfig,
  isWebMap,
  loadWebMap,
  portalOf,
  type ResolveInputOptions,
  type ResolvedInput,
} from './resolve-input.ts';

/** Reads a web map JSON file (the `--web-map` override). */
export async function readLocalWebMap(path: string): Promise<WebMap> {
  return JSON.parse(await readFile(resolve(path), 'utf8')) as WebMap;
}

/** A Developer Edition app folder (or its config.json), or a web map JSON file, on disk. */
export async function fromLocal(path: string, options: ResolveInputOptions): Promise<ResolvedInput> {
  path = resolve(path);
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
