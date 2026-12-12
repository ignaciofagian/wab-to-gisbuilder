import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeArcGisClient } from '../test-utils.ts';
import { createImportServer, ImportRequestError, parseImportRequest, runImport } from './import-server.ts';

const PORTAL = 'https://www.arcgis.com';
const ITEM_ID = '0123456789abcdef0123456789abcdef';
const ITEM_URL = `${PORTAL}/sharing/rest/content/items/${ITEM_ID}`;

const webMapResponses = {
  [ITEM_URL]: { id: ITEM_ID, type: 'Web Map', title: 'Parks' },
  [`${ITEM_URL}/data`]: {
    operationalLayers: [],
    baseMap: {
      title: 'OpenStreetMap',
      baseMapLayers: [{ id: 'osm', layerType: 'OpenStreetMap', title: 'OpenStreetMap' }],
    },
  },
};

describe('parseImportRequest', () => {
  it('accepts item ids and http(s) links with known options', () => {
    expect(
      parseImportRequest({
        input: ` ${ITEM_ID} `,
        token: 'abc',
        options: { portalUrl: 'https://gis.example.com/portal/', layoutTheme: 'dart', basemaps: ['osm'] },
      }),
    ).toEqual({
      input: ITEM_ID,
      token: 'abc',
      portalUrl: 'https://gis.example.com/portal',
      layoutTheme: 'dart',
      basemaps: ['osm'],
    });
    expect(parseImportRequest({ input: 'https://example.com/apps/myapp/' }).input).toBe(
      'https://example.com/apps/myapp/',
    );
  });

  it.each([
    ['a local path', { input: './downloads/myapp' }],
    ['an absolute path', { input: 'C:\\apps\\myapp\\config.json' }],
    ['a file URL', { input: 'file:///etc/passwd' }],
    ['an empty input', { input: '  ' }],
    ['the output folder option', { input: ITEM_ID, options: { out: '/tmp/x' } }],
    ['the viewer dist option', { input: ITEM_ID, options: { viewerDist: '/srv/www' } }],
    ['a web map override', { input: ITEM_ID, options: { webMap: './webmap.json' } }],
    ['unknown fields', { input: ITEM_ID, out: '/tmp/x' }],
    ['a non-http portal', { input: ITEM_ID, options: { portalUrl: 'ftp://example.com' } }],
    ['an unknown layout theme', { input: ITEM_ID, options: { layoutTheme: 'billboard' } }],
  ])('rejects %s', (_, body) => {
    expect(() => parseImportRequest(body)).toThrow(ImportRequestError);
  });
});

describe('runImport', () => {
  it('converts a web map item', async () => {
    const client = new FakeArcGisClient(webMapResponses);
    const result = await runImport({ input: ITEM_ID }, { createClient: () => client });
    expect(result.config).toMatchObject({ schemaVersion: 1, app: { title: 'Parks' } });
    expect(Array.isArray(result.report.issues)).toBe(true);
  });

  it('sends the token only to the portal hosts and never returns it', async () => {
    let tokenHosts: string[] | undefined;
    const client = new FakeArcGisClient(webMapResponses);
    const result = await runImport(
      { input: ITEM_ID, token: 'secret-token-value' },
      {
        createClient: (options) => {
          tokenHosts = options.tokenHosts;
          return client;
        },
      },
    );
    expect(tokenHosts).toEqual(['www.arcgis.com', '*.arcgis.com']);
    expect(JSON.stringify(result)).not.toContain('secret-token-value');
    expect(JSON.stringify(result)).not.toMatch(/token=/);
  });
});

describe('createImportServer', () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function start(options: Parameters<typeof createImportServer>[0] = {}): Promise<string> {
    server = createImportServer({ createClient: () => new FakeArcGisClient(webMapResponses), ...options });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  it('answers health checks', async () => {
    const base = await start();
    const response = await fetch(`${base}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('converts on POST /import', async () => {
    const base = await start();
    const response = await post(`${base}/import`, { input: ITEM_ID });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      config: { app: { title: string } };
      report: { issues: unknown[] };
    };
    expect(body.config.app.title).toBe('Parks');
    expect(body.report.issues).toBeInstanceOf(Array);
  });

  it('refuses local paths and file options with 400', async () => {
    const base = await start();
    expect((await post(`${base}/import`, { input: '/etc/passwd' })).status).toBe(400);
    expect((await post(`${base}/import`, { input: ITEM_ID, options: { viewerDist: '/srv' } })).status).toBe(
      400,
    );
  });

  it('refuses non-JSON bodies, oversized bodies and other methods', async () => {
    const base = await start({ maxBodyBytes: 64 });
    const text = await fetch(`${base}/import`, { method: 'POST', body: 'input=x' });
    expect(text.status).toBe(415);
    expect((await post(`${base}/import`, { input: 'x'.repeat(200) })).status).toBe(413);
    expect((await fetch(`${base}/import`)).status).toBe(405);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it('reports conversion failures as 500 without crashing', async () => {
    const base = await start({ createClient: () => new FakeArcGisClient({}) });
    const response = await post(`${base}/import`, { input: ITEM_ID });
    expect(response.status).toBe(500);
    expect(((await response.json()) as { error: string }).error).toMatch(/conversion failed/i);
  });

  it('allows CORS only for the configured origin', async () => {
    const base = await start({ corsOrigin: 'http://localhost:5180' });
    const allowed = await post(`${base}/import`, { input: ITEM_ID }, { Origin: 'http://localhost:5180' });
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:5180');
    const other = await post(`${base}/import`, { input: ITEM_ID }, { Origin: 'https://evil.example.com' });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await fetch(`${base}/import`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5180', 'Access-Control-Request-Method': 'POST' },
    });
    expect(preflight.status).toBe(204);
  });
});

describe('runImport network guard', () => {
  it('refuses links to private addresses with a request error', async () => {
    await expect(runImport({ input: 'http://127.0.0.1:22/' })).rejects.toThrow(/private or local/);
  });
});
