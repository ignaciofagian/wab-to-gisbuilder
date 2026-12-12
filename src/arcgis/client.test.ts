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
});
