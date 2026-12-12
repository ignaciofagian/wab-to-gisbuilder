/**
 * A `fetch` for browsers that reads public ArcGIS REST resources with JSONP
 * when a server blocks cross-origin requests (CORS). Some ArcGIS Enterprise
 * portals restrict their allowed origins for `/sharing/rest`, yet still
 * answer `f=json&callback=...`.
 *
 * Only token-less GET requests for `f=json` qualify: a token must never end up
 * in a script URL. The JSONP request itself is done by `loadJsonp`, which the
 * page provides (scripts must run in an isolated, sandboxed frame, never in the
 * page or the worker).
 */
export type JsonpLoader = (url: string) => Promise<unknown>;

export interface JsonpFetch {
  fetch: typeof fetch;
  /** Hosts read with JSONP so far. */
  readonly hosts: ReadonlySet<string>;
}

/** True when a failed request may be retried with JSONP. */
export function jsonpEligible(url: URL): boolean {
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.searchParams.get('f') === 'json' &&
    !url.searchParams.has('token') &&
    !url.searchParams.has('callback') &&
    url.username === '' &&
    url.password === ''
  );
}

export function createJsonpFetch(
  loadJsonp: JsonpLoader,
  base: typeof fetch = (i, o) => fetch(i, o),
): JsonpFetch {
  const hosts = new Set<string>();
  const jsonpFetch: typeof fetch = async (input, init) => {
    try {
      return await base(input, init);
    } catch (error) {
      // fetch rejects with a TypeError for network failures and CORS blocks alike.
      if (!(error instanceof TypeError) || (init?.method && init.method !== 'GET')) throw error;
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (!jsonpEligible(url)) throw error;
      let json: unknown;
      try {
        json = await loadJsonp(url.href);
      } catch {
        throw error;
      }
      hosts.add(url.host);
      return new Response(JSON.stringify(json), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  };
  return { fetch: jsonpFetch, hosts };
}
