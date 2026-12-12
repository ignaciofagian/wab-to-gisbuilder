import type { MigrationReport } from '../report/report.ts';

/** Hosts known to serve everything over HTTPS. */
const HTTPS_HOSTS = /(^|\.)(arcgis\.com|arcgisonline\.com|esri\.com|openstreetmap\.org|openfreemap\.org)$/i;

/**
 * Upgrades `http://` URLs of hosts known to support HTTPS: browsers block
 * http resources on https sites (mixed content). URLs of other hosts are kept
 * and reported, since their servers may not offer HTTPS.
 */
export function upgradeInsecureUrls<T>(value: T, report: MigrationReport): T {
  const insecureHosts = new Set<string>();
  const visit = (item: unknown): unknown => {
    if (typeof item === 'string') {
      if (!/^http:\/\//i.test(item)) return item;
      let host: string;
      try {
        host = new URL(item.replace(/\{[^}]*\}/g, '0')).hostname;
      } catch {
        return item;
      }
      if (HTTPS_HOSTS.test(host)) return item.replace(/^http:/i, 'https:');
      insecureHosts.add(host);
      return item;
    }
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === 'object')
      return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, visit(entry)]));
    return item;
  };
  const result = visit(value) as T;
  for (const host of insecureHosts) {
    report.warn(
      'app',
      host,
      'Resources from this host use http://. Browsers block them when the app is served over https; switch the server to https if it supports it.',
    );
  }
  return result;
}
