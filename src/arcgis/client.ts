export type QueryParams = Record<string, string | number | boolean | undefined>;

/** Abstraction over HTTP so converters can be tested with canned responses. */
export interface ArcGisClient {
  /** GETs a JSON document. ArcGIS REST endpoints get `f=json` added automatically. */
  getJson<T>(url: string, params?: QueryParams): Promise<T>;
  getText(url: string): Promise<string>;
}

export class ArcGisRequestError extends Error {
  readonly url: string;
  readonly code: number | undefined;

  constructor(message: string, url: string, code?: number, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ArcGisRequestError';
    this.url = url;
    this.code = code;
  }
}

export interface HttpArcGisClientOptions {
  /** Token appended to requests sent to `tokenHosts`. */
  token?: string;
  /**
   * Host names (or `*.domain` wildcards) the token may be sent to. The token
   * is never sent anywhere else, so third-party services cannot capture it.
   */
  tokenHosts?: readonly string[];
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** True when `host` matches `pattern`, a host name or a `*.domain` wildcard. */
export function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith('*.')) return host === pattern.slice(2) || host.endsWith(pattern.slice(1));
  return host === pattern;
}

export class HttpArcGisClient implements ArcGisClient {
  private readonly options: HttpArcGisClientOptions;
  private readonly cache = new Map<string, Promise<unknown>>();
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpArcGisClientOptions = {}) {
    this.options = options;
    // Wrapped: browsers throw "Illegal invocation" when fetch is called as a method of another object.
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  }

  getJson<T>(url: string, params: QueryParams = {}): Promise<T> {
    const target = this.buildUrl(url, { f: 'json', ...params });
    const key = target.href;
    let pending = this.cache.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = this.requestJson<T>(target, url);
      pending.catch(() => this.cache.delete(key));
      this.cache.set(key, pending);
    }
    return pending;
  }

  async getText(url: string): Promise<string> {
    const response = await this.request(new URL(url), url);
    return response.text();
  }

  private buildUrl(url: string, params: QueryParams): URL {
    const target = new URL(url);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) target.searchParams.set(key, String(value));
    }
    const { token, tokenHosts = [] } = this.options;
    if (token && tokenHosts.some((pattern) => hostMatches(target.hostname, pattern))) {
      // ArcGIS Online serves everything over HTTPS: never send its token in clear text.
      if (target.protocol === 'http:' && hostMatches(target.hostname, '*.arcgis.com'))
        target.protocol = 'https:';
      target.searchParams.set('token', token);
    }
    return target;
  }

  private async request(target: URL, displayUrl: string): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(target, {
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
      });
    } catch (error) {
      throw new ArcGisRequestError(`Request failed: ${(error as Error).message}`, displayUrl, undefined, {
        cause: error,
      });
    }
    if (!response.ok) throw new ArcGisRequestError(`HTTP ${response.status}`, displayUrl, response.status);
    return response;
  }

  private async requestJson<T>(target: URL, displayUrl: string): Promise<T> {
    const response = await this.request(target, displayUrl);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ArcGisRequestError('Response is not JSON', displayUrl);
    }
    if (body && typeof body === 'object' && 'error' in body) {
      const error = (body as { error: { message?: string; code?: number } }).error;
      throw new ArcGisRequestError(error.message ?? 'ArcGIS error', displayUrl, error.code);
    }
    return body as T;
  }
}

/** Default token hosts for a portal: the portal itself and, for ArcGIS Online, its hosted services. */
export function defaultTokenHosts(portalUrl: string): string[] {
  const host = new URL(portalUrl).hostname;
  return host === 'arcgis.com' || host.endsWith('.arcgis.com') ? [host, '*.arcgis.com'] : [host];
}
