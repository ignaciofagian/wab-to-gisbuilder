import { ArcGisRequestError, defaultTokenHosts, HttpArcGisClient } from '../arcgis/client.ts';
import { DEFAULT_PORTAL_URL, describeInput, resolveInput } from '../input/resolve-input.ts';
import { migrate } from '../migrate.ts';
import type { BrowserConvertRequest, BrowserConvertResponse } from './protocol.ts';

/** Request timeout, in milliseconds, for each ArcGIS request made from the browser. */
const FETCH_TIMEOUT_MS = 30_000;

/**
 * A request that never got an HTTP answer. In browsers `fetch` rejects with a
 * TypeError both for network failures and for responses blocked by CORS.
 */
export function isNetworkError(error: unknown): boolean {
  return error instanceof ArcGisRequestError && error.code === undefined && error.cause instanceof TypeError;
}

/** Runs one conversion with the browser's `fetch`. Only links and item ids are accepted. */
export async function convertInBrowser(request: BrowserConvertRequest): Promise<BrowserConvertResponse> {
  const { id } = request;
  try {
    const portal = request.portalUrl ?? DEFAULT_PORTAL_URL;
    const descriptor = describeInput(request.input, portal);
    if (descriptor.kind === 'local') {
      return {
        type: 'error',
        id,
        network: false,
        message: 'Enter an item id or a link that starts with https://.',
      };
    }
    const { token } = request;
    const portalForToken = descriptor.kind === 'item' ? descriptor.portalUrl : portal;
    const client = new HttpArcGisClient({
      ...(token ? { token, tokenHosts: defaultTokenHosts(portalForToken) } : {}),
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const resolved = await resolveInput(request.input, { client, portalUrl: portal });
    const result = await migrate(resolved, {
      client,
      ...(request.basemaps ? { basemaps: request.basemaps } : {}),
      ...(request.layoutTheme ? { layoutTheme: request.layoutTheme } : {}),
      authenticated: Boolean(token),
    });
    return { type: 'result', id, config: result.config, report: { issues: result.report.issues } };
  } catch (error) {
    return {
      type: 'error',
      id,
      network: isNetworkError(error),
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
