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

async function convertSearch(config: Record<string, unknown>) {
  const report = new MigrationReport();
  const context = new MigrationContext(new FakeArcGisClient(), report);
  const { widgets } = await convertWidgets(
    { widgetPool: { widgets: [{ uri: 'widgets/Search/Widget', label: 'Search', config }] } } as WabConfig,
    WEB_MAP,
    LAYERS,
    new Map([['parcels-webmap-id', 'parcels']]),
    undefined,
    context,
  );
  return { config: widgets.find((widget) => widget.type === 'search')?.config, report };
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
