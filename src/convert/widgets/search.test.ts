import type { LayerInput } from '@ignaciofagian/gisbuilder-config';
import { describe, expect, it } from 'vitest';
import type { WabConfig, WebMap } from '../../arcgis/types.ts';
import { MigrationReport } from '../../report/report.ts';
import { FakeArcGisClient } from '../../test-utils.ts';
import { MigrationContext } from '../context.ts';
import { convertWidgets } from './index.ts';

const WEB_MAP = { operationalLayers: [] } as unknown as WebMap;
const PARCELS_URL = 'https://example.com/arcgis/rest/services/Cadastre/FeatureServer/0';

const LAYERS = [
  { id: 'parcels', title: 'Parcels', source: { type: 'arcgis-feature', url: PARCELS_URL } },
] as LayerInput[];

interface ConvertOptions {
  widget?: string;
  webMap?: WebMap;
  /** Canned ArcGIS responses, by URL. */
  responses?: Record<string, unknown>;
}

async function convertSearch(config: Record<string, unknown>, options: ConvertOptions = {}) {
  const report = new MigrationReport();
  const client = new FakeArcGisClient(options.responses);
  const context = new MigrationContext(client, report);
  const { widgets } = await convertWidgets(
    {
      portalUrl: 'https://gis.example.com/portal/',
      widgetPool: {
        widgets: [{ uri: `widgets/${options.widget ?? 'Search'}/Widget`, label: 'Search', config }],
      },
    } as WabConfig,
    options.webMap ?? WEB_MAP,
    LAYERS,
    new Map([['parcels-webmap-id', 'parcels']]),
    undefined,
    context,
  );
  return { config: widgets.find((widget) => widget.type === 'search')?.config, report, client };
}

describe('Search widget conversion', () => {
  it('keeps every option of locator and layer sources', async () => {
    const { config } = await convertSearch({
      allPlaceholder: 'Address or parcel',
      showInfoWindowOnSelect: false,
      sources: [
        {
          type: 'locator',
          name: 'Addresses',
          url: 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer',
          placeholder: 'Street and number',
          countryCode: 'UY',
          maxSuggestions: 6,
          maxResults: 8,
          zoomScale: 4514,
          searchInCurrentMapExtent: true,
        },
        {
          type: 'query',
          name: 'Parcels',
          layerId: 'parcels-webmap-id',
          url: PARCELS_URL,
          searchFields: ['PADRON', 'OWNER'],
          displayField: 'OWNER',
          exactMatch: true,
          maxResults: 5,
        },
      ],
    });

    expect(config).toEqual({
      placeholder: 'Address or parcel',
      showPopup: false,
      sources: [
        {
          type: 'arcgis-geocoder',
          title: 'Addresses',
          url: 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer',
          countryCode: 'UY',
          placeholder: 'Street and number',
          maxResults: 8,
          searchInMapExtent: true,
          // Esri level 17 (1:4514) is MapLibre zoom 16, as MapLibre tiles are 512 px.
          zoom: 16,
        },
        {
          type: 'layer',
          title: 'Parcels',
          layerId: 'parcels',
          searchFields: ['PADRON', 'OWNER'],
          displayField: 'OWNER',
          exactMatch: true,
          maxResults: 5,
        },
      ],
    });
  });

  it('matches a layer by URL and keeps sources of layers not in the app', async () => {
    const { config, report } = await convertSearch({
      sources: [
        { type: 'query', name: 'By URL', url: `${PARCELS_URL}/`, searchFields: ['PADRON'] },
        {
          type: 'query',
          name: 'Streets',
          url: 'https://example.com/arcgis/rest/services/Streets/MapServer/2',
          displayField: 'NAME',
        },
      ],
    });

    expect((config as { sources: unknown[] }).sources).toEqual([
      { type: 'layer', title: 'By URL', layerId: 'parcels', searchFields: ['PADRON'] },
      {
        type: 'layer',
        title: 'Streets',
        url: 'https://example.com/arcgis/rest/services/Streets/MapServer/2',
        searchFields: ['NAME'],
      },
    ]);
    expect(
      report.issues.some((issue) => issue.message.includes('"Streets" searches its service directly')),
    ).toBe(true);
  });

  it('falls back to the World Geocoder, and says so, when no source can be migrated', async () => {
    const { config, report } = await convertSearch({ sources: [{ type: 'query', name: 'Broken' }] });
    expect(config).toEqual({ sources: [{ type: 'arcgis-geocoder' }] });
    expect(report.issues.map((issue) => issue.level)).toEqual(['warning', 'warning']);
  });
});

const SELF_URL = 'https://gis.example.com/portal/sharing/rest/portals/self';
const WORLD = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';

describe('Search widget never set up in the builder', () => {
  it("searches the organization's geocoders, as WAB does", async () => {
    const { config, client } = await convertSearch(
      {},
      {
        responses: {
          [SELF_URL]: {
            helperServices: {
              geocode: [
                { url: WORLD, name: 'ArcGIS World Geocoding Service', placefinding: true },
                {
                  url: 'https://gis.example.com/server/rest/services/Streets/GeocodeServer',
                  name: 'Streets',
                },
                {
                  url: 'https://gis.example.com/server/rest/services/Batch/GeocodeServer',
                  placefinding: false,
                },
              ],
            },
          },
        },
      },
    );
    expect(client.requests).toContain(`${SELF_URL}?f=json`);
    expect(config).toEqual({
      sources: [
        { type: 'arcgis-geocoder' },
        {
          type: 'arcgis-geocoder',
          url: 'https://gis.example.com/server/rest/services/Streets/GeocodeServer',
          title: 'Streets',
        },
      ],
    });
  });

  it('adds the search layers of the web map, and drops places when the web map turns them off', async () => {
    const webMap = {
      operationalLayers: [
        { id: 'parcels-webmap-id', title: 'Parcels', url: PARCELS_URL },
        { id: 'roads', title: 'Roads', url: 'https://example.com/arcgis/rest/services/Roads/MapServer' },
      ],
      applicationProperties: {
        viewing: {
          search: {
            enabled: true,
            disablePlaceFinder: true,
            hintText: 'Parcel or road',
            layers: [
              { id: 'parcels-webmap-id', field: { name: 'PADRON', exactMatch: true } },
              { id: 'roads', subLayer: 2, field: { name: 'NAME' } },
            ],
          },
        },
      },
    } as unknown as WebMap;
    const { config, client } = await convertSearch({}, { webMap });
    expect(client.requests).toEqual([]);
    expect(config).toEqual({
      placeholder: 'Parcel or road',
      sources: [
        { type: 'layer', title: 'Parcels', layerId: 'parcels', searchFields: ['PADRON'], exactMatch: true },
        {
          type: 'layer',
          title: 'Roads',
          url: 'https://example.com/arcgis/rest/services/Roads/MapServer/2',
          searchFields: ['NAME'],
        },
      ],
    });
  });

  it('uses the World Geocoder, and says so, when the organization cannot be read', async () => {
    const { config, report } = await convertSearch({});
    expect(config).toEqual({ sources: [{ type: 'arcgis-geocoder' }] });
    expect(report.issues.some((issue) => issue.message.includes('could not be read'))).toBe(true);
  });
});

describe('legacy Geocoder widget conversion', () => {
  it('becomes a Search widget with the World Geocoder and its locators', async () => {
    const { config } = await convertSearch(
      {
        geocoder: {
          minCharacters: 2,
          arcgisGeocoder: { placeholder: 'Find an address' },
          geocoders: [
            { url: 'https://gis.example.com/server/rest/services/Streets/GeocodeServer', name: 'Streets' },
          ],
        },
      },
      { widget: 'Geocoder' },
    );
    expect(config).toEqual({
      minChars: 2,
      sources: [
        { type: 'arcgis-geocoder', placeholder: 'Find an address' },
        {
          type: 'arcgis-geocoder',
          url: 'https://gis.example.com/server/rest/services/Streets/GeocodeServer',
          title: 'Streets',
        },
      ],
    });
  });
});
