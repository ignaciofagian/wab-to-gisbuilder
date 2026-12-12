import { lookup, type LookupAddress, type LookupAllOptions, type LookupOneOptions } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { hostMatches } from '../arcgis/client.ts';

/**
 * Outbound request guard for the import service. The service fetches URLs
 * chosen by its callers, so it refuses what could reach the host's own
 * network (SSRF): non-HTTP protocols, hosts outside an optional allowlist and
 * private, loopback, link-local or otherwise special addresses.
 *
 * Addresses are checked when the connection is made (in the DNS lookup used by
 * the HTTP agent), so DNS rebinding cannot swap a public address for a private
 * one after the check. Redirects are followed by hand and each hop is checked.
 */

export class BlockedRequestError extends Error {
  override name = 'BlockedRequestError';
}

const blockList = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (cloud metadata endpoints)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
] as const) {
  blockList.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  // IPv4-mapped addresses (::ffff:0:0/96) are handled in isBlockedAddress: a BlockList
  // subnet for them would also match every plain IPv4 address.
  ['64:ff9b::', 96], // NAT64
  ['2001:db8::', 32], // documentation
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blockList.addSubnet(network, prefix, 'ipv6');
}

/** True for addresses the import service must never connect to by default. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  if (family === 4) return blockList.check(address, 'ipv4');
  // IPv4-mapped IPv6 (::ffff:a.b.c.d): judge the embedded IPv4 address. Hex forms
  // (::ffff:7f00:1) are refused outright, they never come from DNS.
  const mapped = /^::ffff:(?:0:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return blockList.check(mapped[1]!, 'ipv4');
  if (/^::ffff:/i.test(address)) return true;
  return blockList.check(address, 'ipv6');
}

export interface NetworkGuardOptions {
  /** Host names or `*.domain` wildcards the service may fetch from. Empty or absent: any public host. */
  allowedHosts?: readonly string[];
  /** Allow private and loopback addresses (only for trusted, internal deployments). */
  allowPrivateNetwork?: boolean;
  /** Most redirects followed per request. */
  maxRedirects?: number;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

/** Checks a URL before any connection: protocol, allowlist and literal IP addresses. */
export function assertAllowedUrl(url: URL, options: NetworkGuardOptions = {}): void {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new BlockedRequestError(`Only http and https links are allowed (${url.protocol}).`);
  }
  const host = hostnameOf(url);
  const { allowedHosts = [] } = options;
  if (allowedHosts.length > 0 && !allowedHosts.some((pattern) => hostMatches(host, pattern.toLowerCase()))) {
    throw new BlockedRequestError(`The host ${host} is not in the list of allowed portals.`);
  }
  if (!options.allowPrivateNetwork && isIP(host) !== 0 && isBlockedAddress(host)) {
    throw new BlockedRequestError(`Requests to private or local addresses are not allowed (${host}).`);
  }
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** DNS lookup for the HTTP agent that refuses blocked addresses at connection time. */
function guardedLookup(
  hostname: string,
  options: LookupOneOptions | LookupAllOptions,
  callback: LookupCallback,
) {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    const blocked = addresses.find((entry) => isBlockedAddress(entry.address));
    if (blocked || addresses.length === 0) {
      return callback(
        Object.assign(
          new BlockedRequestError(`Requests to private or local addresses are not allowed (${hostname}).`),
          {
            code: 'EBLOCKED',
          },
        ),
        [],
      );
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses as [LookupAddress];
    return callback(null, first.address, first.family);
  });
}

/**
 * A `fetch` for `HttpArcGisClient` that enforces the guard on every request
 * and redirect. Only GET requests are expected.
 */
export function createGuardedFetch(options: NetworkGuardOptions = {}): typeof fetch {
  const agent = new Agent(options.allowPrivateNetwork ? {} : { connect: { lookup: guardedLookup } });
  const maxRedirects = options.maxRedirects ?? 5;

  const guardedFetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    let url = new URL(input instanceof Request ? input.url : input);
    for (let hop = 0; ; hop += 1) {
      assertAllowedUrl(url, options);
      let response;
      try {
        response = await undiciFetch(url, {
          ...(init.signal ? { signal: init.signal } : {}),
          redirect: 'manual',
          dispatcher: agent,
        });
      } catch (error) {
        const cause = (error as { cause?: unknown }).cause;
        if (cause instanceof BlockedRequestError) throw cause;
        throw error;
      }
      const location = response.headers.get('location');
      if (!REDIRECT_STATUSES.has(response.status) || !location) return response as unknown as Response;
      if (hop >= maxRedirects) throw new BlockedRequestError('Too many redirects.');
      await response.body?.cancel();
      url = new URL(location, url);
    }
  };
  return guardedFetch as typeof fetch;
}
