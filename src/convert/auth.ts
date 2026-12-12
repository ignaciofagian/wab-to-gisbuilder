import type { AuthInput } from '@ignaciofagian/gisbuilder-config';
import type { PortalItem, WabConfig } from '../arcgis/types.ts';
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
    return (
      /[?&]token=/i.test(value)
        ? value
            .replace(/([?&])token=[^&#]*(&?)/gi, (_, separator: string, next: string) =>
              next ? separator : '',
            )
            .replace(/[?&]$/, '')
        : value
    ) as T;
  }
  if (Array.isArray(value)) return value.map((item) => stripTokens(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stripTokens(item)])) as T;
  }
  return value;
}
