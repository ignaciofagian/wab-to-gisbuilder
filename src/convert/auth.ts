import type { AuthInput } from '@ignaciofagian/gisbuilder-config';
import type { OperationalLayer, PortalItem, WabConfig, WebMap } from '../arcgis/types.ts';
import type { MigrationReport } from '../report/report.ts';
import type { MigrationContext } from './context.ts';

function httpsPortal(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const normalized = (url.startsWith('//') ? `https:${url}` : url)
    .replace(/^http:/i, 'https:')
    .replace(/\/+$/, '');
  try {
    const parsed = new URL(normalized);
    return parsed.hostname.toLowerCase() === 'arcgis.com' ? 'https://www.arcgis.com' : normalized;
  } catch {
    return undefined;
  }
}

/**
 * Builds the viewer `auth` section from the WAB app (OAuth `appId`, `httpProxy`)
 * and from what was found while reading services. Returns undefined when the
 * app needs no access control at all.
 */
export function convertAuth(
  config: WabConfig | undefined,
  portalUrl: string | undefined,
  items: readonly (PortalItem | undefined)[],
  context: MigrationContext,
  authenticated = false,
): AuthInput | undefined {
  const portal = httpsPortal(config?.map?.portalUrl ?? config?.portalUrl ?? portalUrl);
  const clientId = config?.appId?.trim() || undefined;
  const proxy = convertProxy(config, context);
  const securedItems = items.filter((item) => item?.access && item.access !== 'public');
  const secured = authenticated || context.securedServices.size > 0 || securedItems.length > 0;

  for (const item of securedItems) {
    context.report.warn(
      'app',
      item?.title ?? 'Item',
      `The item is shared as "${item?.access}"; viewers must sign in to see it.`,
    );
  }
  if (secured && !clientId) {
    context.report.warn(
      'app',
      'Sign-in',
      "The app uses secured content but has no OAuth app id: users will get a username/password form, which does not work with SAML or social logins. Register an OAuth app in the portal, add the viewer's oauth-callback.html as a redirect URI and set auth.portals[].clientId.",
    );
  }
  if (clientId) {
    context.report.info(
      'app',
      'Sign-in',
      "Add the viewer's oauth-callback.html URL to the redirect URIs of the portal app " + clientId + '.',
    );
  }

  if (!secured && !clientId && !proxy) return undefined;
  return {
    ...(portal ? { portals: [{ url: portal, ...(clientId ? { clientId } : {}) }] } : {}),
    ...(proxy ? { proxy } : {}),
  };
}

function convertProxy(
  config: WabConfig | undefined,
  context: MigrationContext,
): AuthInput['proxy'] | undefined {
  const httpProxy = config?.httpProxy;
  if (!httpProxy || httpProxy.useProxy === false) return undefined;
  const rules = (httpProxy.rules ?? []).flatMap((rule) =>
    rule.urlPrefix
      ? [{ urlPrefix: rule.urlPrefix, ...(rule.proxyUrl ? { proxyUrl: rule.proxyUrl } : {}) }]
      : [],
  );
  const url = httpProxy.url?.trim() || rules.find((rule) => rule.proxyUrl)?.proxyUrl;
  if (!url || (rules.length === 0 && !httpProxy.alwaysUseProxy)) return undefined;
  context.report.warn(
    'app',
    'Proxy',
    `The app uses the proxy "${url}". Deploy a resource-proxy at that address next to the viewer, or update auth.proxy.`,
  );
  return { url, alwaysUseProxy: httpProxy.alwaysUseProxy === true, rules };
}

/** Removes `token` parameters from every URL in the generated config: tokens must never be written out. */
export function stripTokens<T>(value: T): T {
  if (typeof value === 'string') {
    // The value ends at a quote, a tag or a space too: rich text (About, Splash) has links inside HTML.
    return value
      .replace(/&(?:amp;)?token=[^&#\s"'<>]*/gi, '')
      .replace(/\?token=[^&#\s"'<>]*(&(?:amp;)?)?/gi, (_, next?: string) => (next ? '?' : '')) as T;
  }
  if (Array.isArray(value)) return value.map((item) => stripTokens(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stripTokens(item)])) as T;
  }
  return value;
}

/**
 * Removes tokens embedded in the service URLs of the web map's layers before
 * anything is built from them. A path appended after the query string
 * (`…/MapServer?token=x/tile/{z}/{y}/{x}`) would otherwise be cut off along
 * with the token when the output is cleaned, leaving a broken URL. Secured
 * services ask for sign-in in the viewer instead.
 */
export function stripLayerTokens(webMap: WebMap, report: MigrationReport): WebMap {
  const stripped = new Set<string>();
  const clean = (layer: OperationalLayer): OperationalLayer => {
    const next: OperationalLayer = { ...layer };
    for (const key of ['url', 'styleUrl'] as const) {
      const value = next[key];
      if (typeof value !== 'string') continue;
      const cleaned = stripTokens(value);
      if (cleaned !== value) {
        stripped.add(layer.title ?? layer.id ?? cleaned);
        next[key] = cleaned;
      }
    }
    if (next.layers) next.layers = next.layers.map((sublayer) => ({ ...sublayer, ...clean(sublayer) }));
    return next;
  };
  const result: WebMap = {
    ...webMap,
    ...(webMap.operationalLayers ? { operationalLayers: webMap.operationalLayers.map(clean) } : {}),
    ...(webMap.baseMap
      ? { baseMap: { ...webMap.baseMap, baseMapLayers: (webMap.baseMap.baseMapLayers ?? []).map(clean) } }
      : {}),
  };
  for (const subject of stripped) {
    report.info(
      'layer',
      subject,
      'The service URL carried a token, which is not kept; secured services ask for sign-in in the viewer.',
    );
  }
  return result;
}
