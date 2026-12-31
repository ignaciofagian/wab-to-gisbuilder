import { describe, expect, it } from 'vitest';
import { MigrationReport } from '../report/report.ts';
import { createTestContext } from '../test-utils.ts';
import { convertInitialView } from './app.ts';
import { convertOperationalLayers, layerConverters } from './layers/index.ts';
import type { LayerConverterContext } from './layers/types.ts';
import { convertBasemaps } from './basemaps.ts';
import { convertPopup } from './popups.ts';
import { stripLayerTokens, stripTokens } from './auth.ts';
import { upgradeInsecureUrls } from './urls.ts';

describe('upgradeInsecureUrls', () => {
  it('upgrades Esri hosts and reports other http hosts', () => {
    const report = new MigrationReport();
    const result = upgradeInsecureUrls(
      {
        a: 'http://services.arcgisonline.com/x/{z}/{y}/{x}',
        b: ['http://gis.example.com/x'],
        c: 'text with http://x.com inside',
      },
      report,
    );
    expect(result).toEqual({
      a: 'https://services.arcgisonline.com/x/{z}/{y}/{x}',
      b: ['http://gis.example.com/x'],
      c: 'text with http://x.com inside',
    });
    expect(report.issues.map((issue) => issue.subject)).toEqual(['gis.example.com']);
  });
});

describe('extentToBounds', () => {
  it('ignores the parts of an extent outside the projection', async () => {
    const context = createTestContext({
      'https://epsg.io/27700.proj4':
        '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +nadgrids=uk_os_OSTN15_NTv2_OSGBtoETRS.tif +units=m +no_defs +type=crs',
    });
    const bounds = await context.projector.extentToBounds({
      xmin: -1389275,
      ymin: -892257,
      xmax: 2235523,
      ymax: 1970539,
      spatialReference: { wkid: 27700 },
    });
    expect(bounds?.every(Number.isFinite)).toBe(true);
  });
});

describe('invisible symbology', () => {
  it('keeps the layer with a transparent, clickable style', async () => {
    const migration = createTestContext();
    const context: LayerConverterContext = {
      migration,
      addGroup: () => 'group',
      convertChildren: async () => [],
    };
    const converter = layerConverters.ArcGISFeatureLayer;
    const layers = await converter!(
      {
        id: 'zones',
        title: 'Zones',
        layerType: 'ArcGISFeatureLayer',
        featureCollection: {
          layers: [
            {
              layerDefinition: {
                geometryType: 'esriGeometryPolygon',
                drawingInfo: {
                  renderer: {
                    type: 'simple',
                    symbol: {
                      type: 'esriSFS',
                      style: 'esriSFSSolid',
                      color: null,
                      outline: { type: 'esriSLS', style: 'esriSLSNull', color: null, width: 1 },
                    },
                  },
                },
              },
              featureSet: {
                geometryType: 'esriGeometryPolygon',
                features: [
                  {
                    attributes: {},
                    geometry: {
                      rings: [
                        [
                          [0, 0],
                          [0, 1],
                          [1, 1],
                          [0, 0],
                        ],
                      ],
                      spatialReference: { wkid: 4326 },
                    },
                  },
                ],
              },
            },
          ],
        },
      } as never,
      context,
    );
    expect(layers[0]?.style).toEqual([
      { id: 'hit-area', type: 'fill', paint: { 'fill-color': '#000000', 'fill-opacity': 0 } },
    ]);
  });
});

describe('vector basemaps with a hillshade', () => {
  it('draws the hillshade beneath the vector style', async () => {
    const { convertBasemaps } = await import('./basemaps.ts');
    const hillshade =
      'https://services.arcgisonline.com/arcgis/rest/services/Elevation/World_Hillshade/MapServer';
    const mercator = { wkid: 102100, latestWkid: 3857 };
    const context = createTestContext({
      [hillshade]: {
        spatialReference: mercator,
        tileInfo: { spatialReference: mercator, rows: 256, lods: [{ level: 0 }] },
      },
    });
    const result = await convertBasemaps(
      {
        spatialReference: mercator,
        baseMap: {
          title: 'Topographic',
          baseMapLayers: [
            {
              id: 'hs',
              layerType: 'ArcGISTiledMapServiceLayer',
              url: hillshade,
              title: 'Hillshade',
              opacity: 0.4,
            },
            {
              id: 'vt',
              layerType: 'VectorTileLayer',
              styleUrl: 'https://cdn.arcgis.com/styles/topo/root.json',
              title: 'Topo',
            },
          ],
        },
      } as never,
      [],
      context,
    );
    expect(result.basemaps[0]?.source).toMatchObject({
      type: 'style',
      url: 'https://cdn.arcgis.com/styles/topo/root.json',
      underlays: [{ opacity: 0.4 }],
    });
    expect(result.baseLayers).toEqual([]);
    expect(context.report.issues.filter((issue) => issue.scope === 'basemap')).toEqual([]);
  });
});

describe('map service sub-layer symbology', () => {
  it('passes web map drawingInfo overrides through, keyed by sub-layer id', async () => {
    const url = 'https://h/arcgis/rest/services/Census/MapServer';
    const migration = createTestContext({
      [url]: { spatialReference: { wkid: 102100 } },
      [`${url}/legend`]: { layers: [] },
    });
    const context: LayerConverterContext = {
      migration,
      addGroup: () => 'group',
      convertChildren: async () => [],
    };
    const drawingInfo = {
      renderer: { type: 'simple', symbol: { type: 'esriSFS', color: [1, 2, 3, 255] } },
      transparency: 0,
    };
    const layers = await layerConverters.ArcGISMapServiceLayer!(
      {
        id: 'census',
        title: 'Census',
        layerType: 'ArcGISMapServiceLayer',
        url,
        layers: [{ id: 2, layerDefinition: { drawingInfo, definitionExpression: 'POP > 0' } }, { id: 3 }],
      } as never,
      context,
    );
    expect(layers[0]?.source).toMatchObject({
      sublayerDrawingInfo: { '2': drawingInfo },
      layerDefs: { '2': 'POP > 0' },
    });
    expect(migration.report.issues.filter((issue) => /symbology/i.test(issue.message))).toEqual([]);
  });
});

describe('rich-text titles', () => {
  it('turns HTML into plain text', async () => {
    const { htmlToPlainText } = await import('./text.ts');
    expect(
      htmlToPlainText(
        '<div class="attribute-custom-style"><font color="#ffffff" size="5"><b>RTD&nbsp;System &amp; Map</b></font><br></div>',
      ),
    ).toBe('RTD System & Map');
    expect(htmlToPlainText('Plain title')).toBe('Plain title');
    expect(htmlToPlainText('<script>alert(1)</script>Safe')).toBe('Safe');
  });
});

describe('stripLayerTokens', () => {
  it('removes tokens from layer URLs before paths are appended to them', () => {
    const report = new MigrationReport();
    const webMap = stripLayerTokens(
      {
        operationalLayers: [
          { title: 'Secured', url: 'https://h/arcgis/rest/services/X/MapServer?token=abc' },
          {
            title: 'Group',
            layers: [{ url: 'https://h/arcgis/rest/services/Y/FeatureServer/0?token=abc&f=json' }],
          },
        ],
        baseMap: { baseMapLayers: [{ url: 'https://h/arcgis/rest/services/Base/MapServer?token=abc' }] },
      },
      report,
    );
    expect(webMap.operationalLayers?.[0]?.url).toBe('https://h/arcgis/rest/services/X/MapServer');
    expect(webMap.operationalLayers?.[1]?.layers?.[0]?.url).toBe(
      'https://h/arcgis/rest/services/Y/FeatureServer/0?f=json',
    );
    expect(webMap.baseMap?.baseMapLayers?.[0]?.url).toBe('https://h/arcgis/rest/services/Base/MapServer');
    expect(report.issues.filter((issue) => issue.scope === 'layer')).toHaveLength(3);
  });
});

describe('convertInitialView', () => {
  const item = {
    id: 'a',
    extent: [
      [-9.02, 53.27],
      [-8.89, 53.32],
    ],
  };

  it('uses the extent of the web map item when nothing else tells where to start', async () => {
    const context = createTestContext();
    const webMap = { spatialReference: { wkid: 102100 } };
    expect(await convertInitialView(undefined, webMap, item, context)).toEqual({
      bounds: [-9.02, 53.27, -8.89, 53.32],
    });
    expect(context.report.issues).toEqual([]);
  });

  it('starts with the whole world, with a warning, when the item has no extent', async () => {
    const context = createTestContext();
    expect(await convertInitialView(undefined, {}, { id: 'a', extent: [] }, context)).toEqual({
      center: [0, 20],
      zoom: 1.5,
    });
    expect(context.report.issues).toHaveLength(1);
  });
});

describe('convertOperationalLayers', () => {
  it('keeps layer groups that are turned off turned off', async () => {
    const { groups } = await convertOperationalLayers(
      [
        { id: 'off', title: 'Off', layerType: 'GroupLayer', visibility: false, layers: [] },
        { id: 'on', title: 'On', layerType: 'GroupLayer', layers: [] },
      ],
      createTestContext(),
    );
    expect(groups.map(({ title, visible }) => [title, visible])).toEqual([
      ['Off', false],
      ['On', undefined],
    ]);
  });

  it('takes the geometry from the symbols when the service cannot be read', async () => {
    const { layers } = await convertOperationalLayers(
      [
        {
          id: 'parcels',
          title: 'Parcels',
          layerType: 'ArcGISFeatureLayer',
          url: 'https://example.com/arcgis/rest/services/Parcels/FeatureServer/0',
          layerDefinition: {
            drawingInfo: {
              renderer: {
                type: 'uniqueValue',
                field1: 'zone',
                uniqueValueInfos: [
                  { value: 'R', symbol: { type: 'esriSFS', color: [255, 0, 0, 255], style: 'esriSFSSolid' } },
                ],
              },
            },
          },
        },
      ],
      createTestContext(),
    );
    expect(layers).toHaveLength(1);
    expect(layers[0]?.style?.some((style) => style.type === 'fill')).toBe(true);
  });
});

describe('stripTokens', () => {
  it('keeps the text around a link with a token', () => {
    expect(stripTokens('<a href="https://h/doc?token=abc">Guide</a> and more')).toBe(
      '<a href="https://h/doc">Guide</a> and more',
    );
  });

  it('removes repeated tokens and tokens after an HTML ampersand', () => {
    expect(stripTokens('https://h/x?token=a&token=b&f=json')).toBe('https://h/x?f=json');
    expect(stripTokens('<a href="https://h/x?f=json&amp;token=abc">x</a>')).toBe(
      '<a href="https://h/x?f=json">x</a>',
    );
  });
});

describe('spatial references', () => {
  it('keeps extents that reach or lie beyond the antimeridian', async () => {
    const { projector } = createTestContext();
    const wgs84 = { wkid: 4326 };
    expect(
      await projector.extentToBounds({ xmin: 185, ymin: -20, xmax: 190, ymax: -10, spatialReference: wgs84 }),
    ).toEqual([-175, -20, -170, -10]);
    expect(
      await projector.extentToBounds({ xmin: 170, ymin: -20, xmax: 184, ymax: -10, spatialReference: wgs84 }),
    ).toEqual([170, -20, 184, -10]);
    expect(
      await projector.extentToBounds({ xmin: -300, ymin: -20, xmax: 300, ymax: 20, spatialReference: wgs84 }),
    ).toEqual([-180, -20, 180, 20]);
  });

  it('reads projections defined only by their text', async () => {
    const wkt =
      'PROJCS["Local",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-57.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
    const project = await createTestContext().projector.toLngLat({ wkt });
    const [lng, lat] = project!(500000, 6000000);
    expect(lng).toBeCloseTo(-57, 5);
    expect(lat).toBeCloseTo(-36.14, 1);
  });
});

describe('tiled basemaps', () => {
  it('takes the last zoom and the tile size from the cache', async () => {
    const url = 'https://h/arcgis/rest/services/Base/MapServer';
    const spatialReference = { wkid: 102100 };
    const { basemaps } = await convertBasemaps(
      { spatialReference, baseMap: { baseMapLayers: [{ layerType: 'ArcGISTiledMapServiceLayer', url }] } },
      [],
      createTestContext({
        [url]: { tileInfo: { spatialReference, rows: 512, lods: [{ level: 5 }, { level: 18 }] } },
      }),
    );
    expect(basemaps[0]?.source).toMatchObject({ tileSize: 512, maxZoom: 18 });
  });
});

describe('popup elements', () => {
  it('joins every fields element and reports the content left out', () => {
    const context = createTestContext();
    const popup = convertPopup(
      {
        popupElements: [
          { type: 'fields', fieldInfos: [{ fieldName: 'A' }, { fieldName: 'relationships/0/B' }] },
          { type: 'media' },
          { type: 'fields', fieldInfos: [{ fieldName: 'C' }] },
        ],
      },
      [],
      context,
      'Popup',
    );
    expect(popup?.fields?.map((field) => field.field)).toEqual(['A', 'C']);
    expect(context.report.issues.map((issue) => issue.level).sort()).toEqual(['unsupported', 'warning']);
  });
});

describe('layers saved by web maps', () => {
  const marker = {
    type: 'simple',
    symbol: { type: 'esriSMS', style: 'esriSMSCircle', color: [1, 2, 3, 255], size: 6 },
  };

  it('uses the spatial reference stored in the geometries', async () => {
    const context = createTestContext();
    const { layers } = await convertOperationalLayers(
      [
        {
          id: 'notes',
          title: 'Notes',
          featureCollection: {
            layers: [
              {
                layerDefinition: {
                  geometryType: 'esriGeometryPoint',
                  drawingInfo: { renderer: marker as never },
                },
                featureSet: {
                  features: [{ geometry: { x: -56, y: -34, spatialReference: { wkid: 4326 } } }],
                },
              },
            ],
          },
        },
        { id: 'empty', title: 'Empty', featureCollection: { layers: [{ featureSet: { features: [] } }] } },
      ],
      context,
    );
    expect(layers[0]?.source).toMatchObject({
      data: { features: [{ geometry: { coordinates: [-56, -34] } }] },
    });
    expect(context.report.issues.map((issue) => issue.subject)).toEqual(['Empty']);
  });

  it('completes a partial symbology with the one of the service', async () => {
    const url = 'https://h/arcgis/rest/services/F/FeatureServer/0';
    const { layers } = await convertOperationalLayers(
      [
        {
          id: 'f',
          title: 'F',
          layerType: 'ArcGISFeatureLayer',
          url,
          layerDefinition: { drawingInfo: { showLabels: false } },
        },
      ],
      createTestContext({ [url]: { geometryType: 'esriGeometryPoint', drawingInfo: { renderer: marker } } }),
    );
    expect(layers[0]?.style?.[0]?.paint?.['circle-color']).toBe('#010203');
  });

  it('keeps every sub-layer turned off when the web map does', async () => {
    const url = 'https://h/arcgis/rest/services/M/MapServer';
    const { layers } = await convertOperationalLayers(
      [{ id: 'm', title: 'M', layerType: 'ArcGISMapServiceLayer', url, visibleLayers: [-1] }],
      createTestContext({ [url]: {}, [`${url}/legend`]: {} }),
    );
    expect(layers[0]?.source).toMatchObject({ sublayers: [] });
  });
});
