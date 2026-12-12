import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpArcGisClient } from './client.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HttpArcGisClient', () => {
  it('calls the global fetch without binding it to the client, as browsers require', async () => {
    vi.stubGlobal('fetch', function (this: unknown) {
      // Browsers throw "Illegal invocation" when fetch runs with another object as `this`.
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(
        new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }),
      );
    });
    await expect(new HttpArcGisClient().getJson('https://example.com/data')).resolves.toEqual({ ok: true });
  });

  it('sends an ArcGIS Online token over HTTPS only', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (input: URL | string) => {
      urls.push(String(input));
      return Promise.resolve(new Response('{}', { headers: { 'Content-Type': 'application/json' } }));
    });
    const client = new HttpArcGisClient({ token: 'secret', tokenHosts: ['*.arcgis.com'] });
    await client.getJson('http://services.arcgis.com/x/FeatureServer/0');
    await client.getJson('http://example.com/data');
    expect(urls[0]).toMatch(/^https:\/\/services\.arcgis\.com\/.*token=secret/);
    expect(urls[1]).not.toContain('token');
  });
});
