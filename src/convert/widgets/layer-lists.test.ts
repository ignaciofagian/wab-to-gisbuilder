import type { LayerInput } from '@ignaciofagian/gisbuilder-config';
import { describe, expect, it } from 'vitest';
import type { WabWidget } from '../../arcgis/types.ts';
import { migrate } from '../../migrate.ts';
import { createTestContext, FakeArcGisClient } from '../../test-utils.ts';
import { convertWidgets } from './index.ts';

const LAYERS: LayerInput[] = [
  { id: 'roads', title: 'Roads', source: { type: 'arcgis-feature', url: 'https://h/F/FeatureServer/0' } },
  { id: 'census', title: 'Census', source: { type: 'arcgis-map-image', url: 'https://h/M/MapServer' } },
];
const IDS = new Map([
  ['Roads', 'roads'],
  ['Census', 'census'],
]);

async function convert(widget: WabWidget) {
  const context = createTestContext();
  const { widgets } = await convertWidgets(
    { widgetPool: { widgets: [widget] } },
    {},
    LAYERS,
    IDS,
    undefined,
    context,
  );
  return { widgets, issues: context.report.issues };
}

describe('Edit', () => {
  const edit = (...layerInfos: object[]) => ({ name: 'Edit', config: { editor: { layerInfos } } });

  it('leaves out the layers that are not checked as editable', async () => {
    const { widgets } = await convert(edit({ _editFlag: false, featureLayer: { id: 'Roads' } }));
    expect(widgets).toEqual([]);
  });

  it('does not open every layer when none of the configured ones was migrated', async () => {
    const { widgets, issues } = await convert(edit({ featureLayer: { id: 'Gone' } }));
    expect(widgets).toEqual([]);
    expect(issues.some((issue) => issue.level === 'unsupported')).toBe(true);
  });

  it('keeps read-only fields read-only', async () => {
    const { widgets } = await convert(
      edit({ featureLayer: { id: 'Roads' }, fieldInfos: [{ fieldName: 'NAME', isEditable: false }] }),
    );
    expect(widgets[0]?.config).toMatchObject({ layers: [{ layerId: 'roads', fields: [] }] });
  });
});

describe('Attribute Table', () => {
  it('does not show the tables of layers hidden in the original app', async () => {
    const { widgets } = await convert({
      name: 'AttributeTable',
      config: { layerInfos: [{ id: 'Roads', show: false }] },
    });
    expect(widgets).toEqual([]);
  });
});

describe('layer references', () => {
  const query = (webMapLayerId: string) => ({
    name: 'Query',
    config: { queries: [{ name: 'Q', webMapLayerId, filter: {} }] },
  });

  it('does not take a missing layer for a sub-layer of another feature layer', async () => {
    expect((await convert(query('Roads_12'))).widgets).toEqual([]);
  });

  it('still finds the sub-layers of map services', async () => {
    expect((await convert(query('Census_2'))).widgets[0]?.config).toMatchObject({
      queries: [{ layerId: 'census', sublayer: 2 }],
    });
  });
});

describe('widget groups', () => {
  it('offers the default basemaps when the gallery is inside a group', async () => {
    const wabConfig = { widgetPool: { groups: [{ widgets: [{ name: 'BasemapGallery' }] }] } };
    const { config } = await migrate(
      { source: 'test', webMap: {}, wabConfig },
      { client: new FakeArcGisClient() },
    );
    expect(config.map.basemaps.length).toBeGreaterThan(1);
  });
});

describe('Search', () => {
  it('reads the geocoders of a portal saved without protocol', async () => {
    const context = createTestContext({
      'https://gis.example.com/portal/sharing/rest/portals/self': {
        helperServices: { geocode: [{ url: 'https://gis.example.com/L/GeocodeServer', name: 'Streets' }] },
      },
    });
    const { widgets } = await convertWidgets(
      { portalUrl: '//gis.example.com/portal/', widgetPool: { widgets: [{ name: 'Search', config: {} }] } },
      {},
      [],
      new Map(),
      undefined,
      context,
    );
    expect(widgets[0]?.config).toMatchObject({
      sources: [{ url: 'https://gis.example.com/L/GeocodeServer' }],
    });
  });
});
