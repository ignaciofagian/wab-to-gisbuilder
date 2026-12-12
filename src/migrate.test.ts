import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveInput } from './input/resolve-input.ts';
import { migrate } from './migrate.ts';
import { FakeArcGisClient, validateStyleLayers } from './test-utils.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/sample-app/', import.meta.url));
const SAMPLE = 'https://sampleserver6.arcgisonline.com/arcgis/rest/services';
const WEB_MERCATOR = { wkid: 102100, latestWkid: 3857 };

/** Canned service metadata for the services referenced by the fixture web map. */
const responses = {
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer': {
    copyrightText: 'Esri',
    spatialReference: WEB_MERCATOR,
    tileInfo: {
      spatialReference: WEB_MERCATOR,
      rows: 256,
      lods: Array.from({ length: 20 }, (_, level) => ({ level, scale: 1 })),
    },
  },
  [`${SAMPLE}/Census/MapServer`]: { capabilities: 'Map,Query,Data', spatialReference: WEB_MERCATOR },
  [`${SAMPLE}/Census/MapServer/legend`]: {
    layers: [
      {
        layerId: 2,
        layerName: 'counties',
        legend: [{ label: '', imageData: 'iVBORw0KGgo=', contentType: 'image/png' }],
      },
    ],
  },
  [`${SAMPLE}/Census/MapServer/2`]: {
    fields: [{ name: 'NAME' }, { name: 'POP2007', type: 'esriFieldTypeInteger' }],
  },
  [`${SAMPLE}/Census/MapServer/3`]: {
    type: 'Feature Layer',
    geometryType: 'esriGeometryPolygon',
    supportedQueryFormats: 'JSON, geoJSON',
    fields: [
      { name: 'STATE_NAME', type: 'esriFieldTypeString', alias: 'State' },
      { name: 'POP2007', type: 'esriFieldTypeInteger' },
      { name: 'MED_AGE', type: 'esriFieldTypeDouble' },
    ],
  },
  [`${SAMPLE}/Census/MapServer/3/query`]: { count: 51 },
  [`${SAMPLE}/USA/MapServer/0`]: {
    type: 'Feature Layer',
    geometryType: 'esriGeometryPoint',
    supportedQueryFormats: 'JSON, geoJSON',
    drawingInfo: {
      renderer: {
        type: 'simple',
        symbol: {
          type: 'esriSMS',
          style: 'esriSMSCircle',
          color: [255, 255, 115, 255],
          size: 4,
          outline: { color: [0, 0, 0, 255], width: 1 },
        },
      },
    },
    fields: [{ name: 'areaname' }, { name: 'st' }, { name: 'pop2000', type: 'esriFieldTypeInteger' }],
  },
  [`${SAMPLE}/USA/MapServer/0/query`]: { count: 3557 },
};

async function migrateFixture() {
  const client = new FakeArcGisClient(responses);
  const input = await resolveInput(FIXTURE, { client, webMap: `${FIXTURE}webmap.json` });
  return migrate(input, { client, now: new Date('2026-01-01T00:00:00Z') });
}

describe('migrate (sample Web AppBuilder app)', () => {
  it('produces a valid configuration', async () => {
    const { config } = await migrateFixture();
    expect(config.app.title).toBe('US Census Explorer');
    expect(config.layout.theme).toBe('launchpad');
    expect(config.theme.colors.header).toBe('#2b5797');
    expect(config.metadata?.generatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(config.map.initialView.bounds?.[0]).toBeCloseTo(-125.76, 1);
  });

  it('converts the basemap and gallery presets', async () => {
    const { config } = await migrateFixture();
    const [active] = config.map.basemaps;
    expect(active?.id).toBe(config.map.activeBasemapId);
    expect(active?.source.type === 'raster' && active.source.tiles[0]).toContain(
      'World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    );
    // The esri-topo preset duplicates the web map basemap and is skipped.
    expect(config.map.basemaps.map((basemap) => basemap.id)).not.toContain('esri-topo');
  });

  it('converts operational layers with valid styles', async () => {
    const { config } = await migrateFixture();
    expect(config.layers.map((layer) => [layer.id, layer.source.type])).toEqual([
      ['counties', 'arcgis-map-image'],
      ['states-by-population', 'arcgis-feature'],
      ['cities', 'arcgis-feature'],
      ['field-notes', 'geojson'],
    ]);
    const states = config.layers[1]!;
    expect(states.opacity).toBe(0.85);
    expect(states.style.map((layer) => layer.id)).toEqual(['fill', 'outline', 'label-0']);
    expect(states.popup?.fields.map((field) => field.field)).toEqual(['STATE_NAME', 'POP2007', 'MED_AGE']);
    expect(states.legend?.items).toHaveLength(4);

    const counties = config.layers[0]!;
    expect(counties.source.type === 'arcgis-map-image' && counties.source.sublayerPopups?.['2']?.title).toBe(
      '{NAME} County',
    );

    for (const layer of config.layers) expect(validateStyleLayers(layer.style), layer.id).toEqual([]);
  });

  it('converts widgets and remaps layer references', async () => {
    const { config } = await migrateFixture();
    const byType = new Map(config.widgets.map((widget) => [widget.type, widget]));
    expect([...byType.keys()].sort()).toEqual(
      [
        'about',
        'add-data',
        'attribute-table',
        'basemap-gallery',
        'bookmarks',
        'coordinates',
        'draw',
        'edit',
        'extent-navigate',
        'filter',
        'fullscreen',
        'home',
        'layer-list',
        'legend',
        'locate',
        'measure',
        'overview-map',
        'print',
        'query',
        'scale-bar',
        'search',
        'select',
        'share',
        'splash',
        'swipe',
        'zoom',
      ].sort(),
    );
    expect(byType.get('zoom')?.placement).toEqual({ type: 'map-control', position: 'top-right', order: 0 });
    expect(byType.get('fullscreen')?.placement).toMatchObject({ type: 'map-control', position: 'top-right' });
    expect(byType.get('share')?.placement.type).toBe('panel');
    expect(byType.get('scale-bar')?.config).toMatchObject({ unit: 'imperial' });
    expect(byType.get('layer-list')?.placement).toMatchObject({ type: 'panel', openOnStart: true });
    expect(byType.get('attribute-table')?.placement.type).toBe('dock');
    expect(byType.get('splash')?.config).toMatchObject({
      showOnce: true,
      confirmationText: expect.any(String),
    });

    const sources = (byType.get('search')?.config as { sources: Array<{ type: string; layerId?: string }> })
      .sources;
    expect(sources.map((source) => source.type)).toEqual(['arcgis-geocoder', 'layer']);
    expect(sources[1]?.layerId).toBe('states-by-population');

    const bookmarks = (byType.get('bookmarks')?.config as { bookmarks: Array<{ title: string }> }).bookmarks;
    expect(bookmarks.map((bookmark) => bookmark.title)).toEqual(['California', 'Northeast', 'Texas']);
  });

  it('reports what could not be migrated', async () => {
    const { report } = await migrateFixture();
    const unsupported = report.issues
      .filter((issue) => issue.level === 'unsupported')
      .map((issue) => issue.subject);
    expect(unsupported).toEqual(['3D buildings']);
  });
});

describe('migrate (query, filter and other analysis widgets)', () => {
  it('converts queries with asked-for values into where templates', async () => {
    const { config, report } = await migrateFixture();
    const query = config.widgets.find((widget) => widget.type === 'query');
    const states = config.layers.find((layer) =>
      (layer.source as { url?: string }).url?.endsWith('Census/MapServer/3'),
    )?.id;
    expect(query?.config).toMatchObject({
      keepResultsOnClose: false,
      queries: [
        {
          title: 'States by name',
          layerId: states,
          where: '{state_name} AND (POP2007 > 1000000)',
          parameters: [
            {
              name: 'state_name',
              type: 'string',
              label: 'State name',
              field: 'STATE_NAME',
              operators: ['contains'],
              hint: 'Part of a state name',
            },
          ],
          spatialFilters: ['extent', 'shape'],
          resultTitle: '{STATE_NAME}',
          resultFields: ['STATE_NAME', 'POP2007'],
        },
      ],
    });
    expect(report.issues.some((issue) => issue.subject === 'Query › Lost layer')).toBe(true);
  });

  it('converts filters, including map service sublayers', async () => {
    const { config } = await migrateFixture();
    const filters = (
      config.widgets.find((widget) => widget.type === 'filter')?.config as { filters: unknown[] }
    ).filters;
    const counties = config.layers.find((layer) => layer.source.type === 'arcgis-map-image')?.id;
    expect(filters).toMatchObject([
      { title: 'Large cities', where: 'pop2000 > 1000000', parameters: [], activeOnStart: true },
      {
        title: 'Counties of a state',
        layerId: counties,
        sublayer: 2,
        where: '{state_name}',
        parameters: [{ type: 'list', source: 'unique', field: 'STATE_NAME' }],
      },
    ]);
  });

  it('converts swipe, select, draw and overview map settings', async () => {
    const { config } = await migrateFixture();
    const byType = new Map(config.widgets.map((widget) => [widget.type, widget]));
    const states = config.layers.find((layer) =>
      (layer.source as { url?: string }).url?.endsWith('Census/MapServer/3'),
    )?.id;
    expect(byType.get('swipe')?.config).toMatchObject({
      orientation: 'horizontal',
      layerIds: [states],
      defaultLayerIds: [states],
    });
    expect(byType.get('select')?.config).toMatchObject({ highlightColor: '#00FFFF' });
    expect(byType.get('draw')?.config).toMatchObject({
      showMeasurements: true,
      defaultUnitSystem: 'imperial',
    });
    expect(byType.get('overview-map')).toMatchObject({
      placement: { type: 'map-control', position: 'bottom-right' },
      config: { width: 220, height: 150, expandedOnStart: false },
    });
  });
});

describe('migrate (edit widget)', () => {
  it('maps editable layers to migrated layer ids', async () => {
    const { config } = await migrateFixture();
    const edit = config.widgets.find((widget) => widget.type === 'edit');
    expect(edit?.config).toEqual({
      toolbarVisible: true,
      layers: [
        {
          layerId: 'field-notes',
          allowCreate: true,
          allowUpdate: true,
          allowDelete: true,
          fields: ['NOTE', 'KIND'],
        },
      ],
    });
  });
});

describe('migrate (bare web map item)', () => {
  it('links the migrated app to its source web map', async () => {
    const { readFile } = await import('node:fs/promises');
    const itemId = '0123456789abcdef0123456789abcdef';
    const itemUrl = `https://www.arcgis.com/sharing/rest/content/items/${itemId}`;
    const webMap = JSON.parse(await readFile(`${FIXTURE}webmap.json`, 'utf8')) as unknown;
    const client = new FakeArcGisClient({
      ...responses,
      [itemUrl]: { id: itemId, type: 'Web Map', title: 'Census web map', access: 'public' },
      [`${itemUrl}/data`]: webMap,
    });
    const input = await resolveInput(itemId, { client });
    const { config } = await migrate(input, { client, now: new Date('2026-01-01T00:00:00Z') });
    expect(config.map.webMap).toEqual({
      itemId,
      portalUrl: 'https://www.arcgis.com',
      title: 'Census web map',
      importedAt: '2026-01-01T00:00:00.000Z',
    });
  });
});
