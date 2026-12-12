import type { StyleLayer } from '@ignaciofagian/gisbuilder-config';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { ArcGisClient, QueryParams } from './arcgis/client.ts';
import { MigrationContext } from './convert/context.ts';
import { MigrationReport } from './report/report.ts';

/** ArcGIS client answering from canned responses keyed by URL (query params ignored). */
export class FakeArcGisClient implements ArcGisClient {
  readonly requests: string[] = [];
  private readonly responses: Record<string, unknown>;

  constructor(responses: Record<string, unknown> = {}) {
    this.responses = responses;
  }

  async getJson<T>(url: string, params?: QueryParams): Promise<T> {
    this.requests.push(params ? `${url}?${new URLSearchParams(params as Record<string, string>)}` : url);
    if (!(url in this.responses)) throw new Error(`No canned response for ${url}`);
    return structuredClone(this.responses[url]) as T;
  }

  async getText(url: string): Promise<string> {
    const response = this.responses[url];
    if (typeof response !== 'string') throw new Error(`No canned response for ${url}`);
    return response;
  }
}

export function createTestContext(responses: Record<string, unknown> = {}): MigrationContext {
  return new MigrationContext(new FakeArcGisClient(responses), new MigrationReport());
}

/** Validates style layers against the MapLibre style spec; returns the error messages. */
export function validateStyleLayers(layers: readonly StyleLayer[]): string[] {
  const style = {
    version: 8 as const,
    glyphs: 'https://example.com/{fontstack}/{range}.pbf',
    sources: { data: { type: 'geojson' as const, data: { type: 'FeatureCollection', features: [] } } },
    layers: layers.map((layer) => ({ ...layer, source: 'data' })),
  };
  return validateStyleMin(style as never).map((error) => error.message);
}
