import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { LAYOUT_THEME_IDS, type LayoutThemeId } from '@ignaciofagian/gisbuilder-config';
import {
  ArcGisRequestError,
  defaultTokenHosts,
  HttpArcGisClient,
  type ArcGisClient,
} from '../arcgis/client.ts';
import { BASEMAP_PRESETS } from '../convert/basemaps.ts';
import { DEFAULT_PORTAL_URL, describeInput, resolveInput } from '../input/resolve-input.ts';
import { migrate, MigrationValidationError } from '../migrate.ts';
import { BlockedRequestError, createGuardedFetch, type NetworkGuardOptions } from './network-guard.ts';

/**
 * HTTP service that converts a Web AppBuilder app or web map into a GisBuilder
 * `app.json`. It is what the GisBuilder builder calls to import
 * (`GISBUILDER_WAB_IMPORT_URL`).
 *
 *   POST /import   { input, token?, options?: { portalUrl?, basemaps?, layoutTheme? } }
 *                  → 200 { config, report: { issues } }
 *   GET  /health   → 200 { ok: true }
 *
 * Only remote inputs are accepted (item ids and http(s) links): the converter
 * reads any other string as a local path. Tokens are only sent to the portal
 * hosts, never logged and never returned.
 */

export interface ImportServerOptions extends NetworkGuardOptions {
  /** Portal for bare item ids. */
  portalUrl?: string;
  /** Origin allowed to call the service from a browser (CORS). */
  corsOrigin?: string;
  /** Conversions running at the same time; more get 429. */
  maxConcurrency?: number;
  /** Time limit for a whole conversion. */
  requestTimeoutMs?: number;
  /** Time limit for each ArcGIS request. */
  fetchTimeoutMs?: number;
  /** Largest accepted request body. */
  maxBodyBytes?: number;
  /** Creates the ArcGIS client for a request (tests inject a fake one). */
  createClient?: (options: { token?: string; tokenHosts?: string[] }) => ArcGisClient;
  /** Access log; receives method, path, status and duration only. */
  log?: (line: string) => void;
}

export interface ImportRequest {
  input: string;
  token?: string;
  portalUrl?: string;
  basemaps?: string[];
  layoutTheme?: LayoutThemeId;
}

/** A problem with the request itself (400). */
export class ImportRequestError extends Error {
  override name = 'ImportRequestError';
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

class TimeoutError extends Error {
  override name = 'TimeoutError';
}

const ITEM_ID = /^[0-9a-f]{32}$/i;
const HTTP_URL = /^https?:\/\//i;
const REQUEST_KEYS = new Set(['input', 'token', 'options']);
const OPTION_KEYS = new Set(['portalUrl', 'basemaps', 'layoutTheme']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertHttpUrl(value: string, what: string): void {
  if (!HTTP_URL.test(value))
    throw new ImportRequestError(`${what} must be a link that starts with https://.`);
  try {
    new URL(value);
  } catch {
    throw new ImportRequestError(`${what} is not a valid link.`);
  }
}

/** Validates the JSON body. Anything that could make the converter read or write local files is refused. */
export function parseImportRequest(body: unknown): ImportRequest {
  if (!isObject(body)) throw new ImportRequestError('The request must be a JSON object.');
  for (const key of Object.keys(body)) {
    if (!REQUEST_KEYS.has(key)) throw new ImportRequestError(`Unsupported field: ${key}.`);
  }

  const { input, token, options = {} } = body;
  if (typeof input !== 'string' || input.trim() === '') {
    throw new ImportRequestError('Enter an item id or a link to a Web AppBuilder app or web map.');
  }
  const trimmed = input.trim();
  if (trimmed.length > 2048) throw new ImportRequestError('The link is too long.');
  if (!ITEM_ID.test(trimmed)) assertHttpUrl(trimmed, 'The input');

  const request: ImportRequest = { input: trimmed };
  if (token !== undefined) {
    if (typeof token !== 'string' || token.length > 4096)
      throw new ImportRequestError('The token is not valid.');
    if (token !== '') request.token = token;
  }

  if (!isObject(options)) throw new ImportRequestError('`options` must be an object.');
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) throw new ImportRequestError(`Unsupported option: ${key}.`);
  }
  if (options.portalUrl !== undefined) {
    if (typeof options.portalUrl !== 'string') throw new ImportRequestError('The portal must be a link.');
    assertHttpUrl(options.portalUrl, 'The portal');
    request.portalUrl = options.portalUrl.replace(/\/+$/, '');
  }
  if (options.basemaps !== undefined) {
    const ids = options.basemaps;
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !(id in BASEMAP_PRESETS))) {
      throw new ImportRequestError(`Unknown basemap. Available: ${Object.keys(BASEMAP_PRESETS).join(', ')}.`);
    }
    request.basemaps = ids as string[];
  }
  if (options.layoutTheme !== undefined) {
    if (!LAYOUT_THEME_IDS.includes(options.layoutTheme as LayoutThemeId)) {
      throw new ImportRequestError(`Unknown layout theme. Available: ${LAYOUT_THEME_IDS.join(', ')}.`);
    }
    request.layoutTheme = options.layoutTheme as LayoutThemeId;
  }
  return request;
}

async function readJsonBody(request: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new ImportRequestError('The request is too large.', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new ImportRequestError('The request is not valid JSON.');
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError('The conversion took too long.')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Runs one conversion. Exported for tests and for embedding the converter in other servers. */
export async function runImport(
  request: ImportRequest,
  options: ImportServerOptions = {},
): Promise<{ config: unknown; report: { issues: unknown[] } }> {
  const portal = request.portalUrl ?? options.portalUrl ?? DEFAULT_PORTAL_URL;
  const descriptor = describeInput(request.input, portal);
  if (descriptor.kind === 'local') throw new ImportRequestError('Local paths are not accepted.');

  const { token } = request;
  const portalForToken = descriptor.kind === 'item' ? descriptor.portalUrl : portal;
  const tokenOptions = token ? { token, tokenHosts: defaultTokenHosts(portalForToken) } : {};
  const client =
    options.createClient?.(tokenOptions) ??
    new HttpArcGisClient({
      ...tokenOptions,
      timeoutMs: options.fetchTimeoutMs ?? 30_000,
      fetch: createGuardedFetch(options),
    });

  const resolved = await resolveInput(request.input, { client, portalUrl: portal });
  const result = await migrate(resolved, {
    client,
    ...(request.basemaps ? { basemaps: request.basemaps } : {}),
    ...(request.layoutTheme ? { layoutTheme: request.layoutTheme } : {}),
    authenticated: Boolean(token),
  });
  const payload = { config: result.config, report: { issues: result.report.issues } };
  // migrate() strips tokens from the output; never let one through if that ever regresses.
  if (token && JSON.stringify(payload).includes(token)) {
    throw new Error('The converted configuration still contains the token; it was not returned.');
  }
  return payload;
}

function errorResponse(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof ImportRequestError) return { status: error.status, body: { error: error.message } };
  if (error instanceof MigrationValidationError) {
    return { status: 422, body: { error: 'The converted configuration is invalid.', issues: error.issues } };
  }
  if (error instanceof BlockedRequestError) return { status: 400, body: { error: error.message } };
  if (error instanceof ArcGisRequestError && error.cause instanceof BlockedRequestError) {
    return { status: 400, body: { error: error.cause.message } };
  }
  if (error instanceof TimeoutError) return { status: 504, body: { error: error.message } };
  if (error instanceof ArcGisRequestError) {
    return { status: 502, body: { error: `ArcGIS request failed: ${error.message}`, url: error.url } };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { status: 500, body: { error: `The conversion failed: ${message}` } };
}

/** Creates (but does not start) the import service. */
export function createImportServer(options: ImportServerOptions = {}): Server {
  const maxConcurrency = options.maxConcurrency ?? 2;
  const requestTimeoutMs = options.requestTimeoutMs ?? 120_000;
  const maxBodyBytes = options.maxBodyBytes ?? 16 * 1024;
  let active = 0;

  function send(request: IncomingMessage, response: ServerResponse, status: number, body: unknown) {
    const origin = request.headers.origin;
    if (options.corsOrigin && origin === options.corsOrigin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
    }
    response.statusCode = status;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(JSON.stringify(body));
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<number> {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '') || '/';
    const reply = (status: number, body: unknown): number => {
      send(request, response, status, body);
      return status;
    };

    if (request.method === 'OPTIONS' && options.corsOrigin && request.headers.origin === options.corsOrigin) {
      response.setHeader('Access-Control-Allow-Origin', options.corsOrigin);
      response.setHeader('Access-Control-Allow-Methods', 'POST, GET');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      response.setHeader('Access-Control-Max-Age', '600');
      response.setHeader('Vary', 'Origin');
      response.statusCode = 204;
      response.end();
      return 204;
    }
    if (path === '/health') {
      if (request.method !== 'GET') return reply(405, { error: 'Use GET.' });
      return reply(200, { ok: true });
    }
    if (path !== '/import' && path !== '/') return reply(404, { error: 'Not found.' });
    if (request.method !== 'POST') return reply(405, { error: 'Use POST.' });
    if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
      return reply(415, { error: 'Send the request as application/json.' });
    }
    if (active >= maxConcurrency) {
      response.setHeader('Retry-After', '5');
      return reply(429, { error: 'Too many conversions at the same time. Try again shortly.' });
    }

    active += 1;
    try {
      const body = parseImportRequest(await readJsonBody(request, maxBodyBytes));
      return reply(200, await withTimeout(runImport(body, options), requestTimeoutMs));
    } catch (error) {
      const { status, body } = errorResponse(error);
      return reply(status, body);
    } finally {
      active -= 1;
    }
  }

  return createServer((request, response) => {
    const started = Date.now();
    const path = (request.url ?? '/').split('?')[0];
    void handle(request, response).then(
      (status) => options.log?.(`${request.method} ${path} ${status} ${Date.now() - started}ms`),
      () => {
        if (!response.headersSent) {
          response.statusCode = 500;
          response.end();
        }
      },
    );
  });
}
