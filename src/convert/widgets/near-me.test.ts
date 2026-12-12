import { NearMeWidgetConfigSchema, type LayerInput } from '@ignaciofagian/gisbuilder-config';
import { describe, expect, it } from 'vitest';
import type { WabConfig, WebMap } from '../../arcgis/types.ts';
import { MigrationReport } from '../../report/report.ts';
import { FakeArcGisClient } from '../../test-utils.ts';
import { MigrationContext } from '../context.ts';
import { convertWidgets } from './index.ts';

const WEB_MAP = { operationalLayers: [] } as unknown as WebMap;
const POINTS_URL =
  'https://mapas.supersalud.gov.co/arcgisserver/rest/services/Hosted/Puntos_Atencion/FeatureServer/0';
const EVACUATION_URL =
  'https://services3.arcgis.com/0jWpHMuhmHsukKE3/arcgis/rest/services/EOC_Emergency_Evacuation_Polygons/FeatureServer/0';
const WORLD_GEOCODER = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';

const LAYERS = [
  { id: 'puntos', title: 'Sedes y Puntos de Atención', source: { type: 'arcgis-feature', url: POINTS_URL } },
  { id: 'evacuation', title: 'Evacuation areas', source: { type: 'arcgis-feature', url: EVACUATION_URL } },
] as LayerInput[];

/** A real WAB Near Me configuration (an app of a Colombian agency), without symbols and renderers. */
const CERCA_DE_MI = {
  fontColor: '#000000',
  highlightColor: '#00ffff',
  showSelectionColor: true,
  searchLayers: [
    {
      url: POINTS_URL,
      geometryType: 'esriGeometryPoint',
      id: 'Puntos_Atencion_1696',
      layerId: '0',
      isMapServer: false,
      title: 'Sedes y Puntos de Atención',
      visibility: true,
      popupInfo: { title: '{tipo} {city} {region}' },
    },
  ],
  bufferInfo: { isVisible: true },
  defaultBufferDistance: 25,
  maxBufferDistance: 75,
  bufferDistanceUnit: { bufferUnit: 'UNIT_KILOMETER', distanceUnit: 'kilometers', value: 'kilometers' },
  zoomToFeature: false,
  intersectSearchedLocation: false,
  enableProximitySearch: true,
  routeService: 'https://utility.arcgis.com/usrsvcs/servers/x/rest/services/World/Route/NAServer/Route_World',
  selectedSearchLayerOnly: true,
  isGeodesic: false,
  showLocationTool: true,
  maxResultCount: null,
  searchSourceSettings: {
    allPlaceholder: '',
    showInfoWindowOnSelect: true,
    sources: [
      {
        url: WORLD_GEOCODER,
        name: 'Esri World Geocoder',
        singleLineFieldName: 'SingleLine',
        placeholder: 'Buscar dirección o lugar',
        countryCode: 'COL,CO',
        zoomScale: 50000,
        maxSuggestions: 6,
        maxResults: 6,
        searchInCurrentMapExtent: false,
        type: 'locator',
      },
    ],
  },
  attributeSymbology: [],
  filterSettings: { collapse: false, filters: [] },
  showImageGallery: true,
  showFeaturesCount: true,
  showAllLayers: false,
  editorDescription: 'Buscar una dirección o localizar en el mapa',
  noFeatureFoundMessage: 'No se ha encontrado ningún resultado',
  showCurrentLocationTool: true,
  enableDirection: true,
  bufferInputOption: 'slider',
};

async function convertNearMe(config: Record<string, unknown>) {
  const report = new MigrationReport();
  const context = new MigrationContext(new FakeArcGisClient(), report);
  const { widgets } = await convertWidgets(
    {
      portalUrl: 'https://gis.example.com/portal/',
      widgetPool: { widgets: [{ uri: 'widgets/NearMe/Widget', label: 'Cerca de mí', config }] },
    } as WabConfig,
    WEB_MAP,
    LAYERS,
    new Map([
      ['Puntos_Atencion_1696', 'puntos'],
      ['EOC_Emergency_Evacuation_Polygons_135', 'evacuation'],
    ]),
    undefined,
    context,
  );
  const widget = widgets.find((candidate) => candidate.type === 'near-me');
  return { widget, config: widget?.config, report };
}

function messages(report: MigrationReport): string[] {
  return report.issues.map((issue) => issue.message);
}

describe('Near Me widget conversion', () => {
  it('keeps the layers, distances, inputs, tools and search sources', async () => {
    const { widget, config, report } = await convertNearMe(CERCA_DE_MI);

    expect(widget).toMatchObject({ type: 'near-me', title: 'Cerca de mí', placement: { type: 'panel' } });
    expect(config).toEqual({
      layers: [{ layerId: 'puntos', resultTitle: '{tipo} {city} {region}' }],
      unit: 'kilometers',
      defaultDistance: 25,
      maxDistance: 75,
      distanceInput: 'slider',
      showBuffer: true,
      sources: [
        {
          type: 'arcgis-geocoder',
          title: 'Esri World Geocoder',
          url: WORLD_GEOCODER,
          countryCode: 'COL,CO',
          placeholder: 'Buscar dirección o lugar',
          maxResults: 6,
          zoom: expect.any(Number),
        },
      ],
      locate: true,
      mapClick: true,
      description: 'Buscar una dirección o localizar en el mapa',
      noResultsMessage: 'No se ha encontrado ningún resultado',
      directions: true,
      highlightColor: '#00ffff',
    });
    expect(NearMeWidgetConfigSchema.safeParse(config).success).toBe(true);
    expect(messages(report)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('OpenStreetMap'),
        expect.stringContaining('image gallery'),
        expect.stringContaining('not only the layer'),
      ]),
    );
  });

  it('turns HTML messages into text and reads every input option', async () => {
    const { config } = await convertNearMe({
      searchLayers: [
        {
          id: 'EOC_Emergency_Evacuation_Polygons_135',
          url: EVACUATION_URL,
          title: 'Emergency Notification Areas',
          geometryType: 'esriGeometryPolygon',
          popupInfo: { title: '<b>{EvacStatus}</b> Area' },
        },
      ],
      bufferInfo: { isVisible: false },
      defaultBufferDistance: 1,
      maxBufferDistance: 10,
      bufferDistanceUnit: { value: 'miles' },
      enableProximitySearch: false,
      maxResultCount: 1,
      showFeaturesCount: false,
      showCurrentLocationTool: false,
      noFeatureFoundMessage:
        'At this time, an evacuation notice&nbsp;<span style="color: rgb(255, 0, 0);"><b>HAS NOT</b></span>&nbsp;been issued.',
      bufferInputOption: 'sliderAndTextbox',
      showSelectionColor: false,
      highlightColor: '#ff0000',
      searchSourceSettings: { sources: [] },
    });

    expect(config).toMatchObject({
      layers: [
        { layerId: 'evacuation', title: 'Emergency Notification Areas', resultTitle: '{EvacStatus} Area' },
      ],
      unit: 'miles',
      distanceInput: 'slider-and-number',
      proximitySearch: false,
      showBuffer: false,
      maxResults: 1,
      showCounts: false,
      locate: false,
      sources: [{ type: 'arcgis-geocoder' }],
      noResultsMessage: 'At this time, an evacuation notice HAS NOT been issued.',
    });
    expect(config).not.toHaveProperty('highlightColor');
    expect(NearMeWidgetConfigSchema.safeParse(config).success).toBe(true);
  });

  it('keeps the maximum distance at least the default one and drops Arcade titles', async () => {
    const { config } = await convertNearMe({
      searchLayers: [
        { id: 'Puntos_Atencion_1696', url: POINTS_URL, popupInfo: { title: '{expression/expr0}' } },
      ],
      defaultBufferDistance: 100,
      maxBufferDistance: null,
      bufferDistanceUnit: { value: 'meters' },
      bufferInputOption: 'textbox',
    });
    expect(config).toMatchObject({
      layers: [{ layerId: 'puntos' }],
      unit: 'meters',
      defaultDistance: 100,
      maxDistance: 100,
      distanceInput: 'number',
    });
    expect((config as { layers: object[] }).layers[0]).not.toHaveProperty('resultTitle');
  });

  it('reports filters and symbology that are dropped', async () => {
    const { report } = await convertNearMe({
      ...CERCA_DE_MI,
      filterSettings: { filters: [{ layerId: 'x', expression: {} }] },
      attributeSymbology: [{ layerId: 'x' }],
    });
    expect(messages(report)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('attribute filters'),
        expect.stringContaining('symbols by attribute'),
      ]),
    );
  });

  it('drops the widget when none of its layers was migrated', async () => {
    const { widget, report } = await convertNearMe({
      searchLayers: [
        { id: 'unknown', url: 'https://example.com/arcgis/rest/services/Other/FeatureServer/0' },
      ],
    });
    expect(widget).toBeUndefined();
    expect(messages(report)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('was skipped'),
        expect.stringContaining('was dropped'),
      ]),
    );
  });
});
