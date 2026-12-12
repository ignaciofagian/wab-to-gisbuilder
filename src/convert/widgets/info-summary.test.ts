import { InfoSummaryWidgetConfigSchema, type LayerInput } from '@ignaciofagian/gisbuilder-config';
import { describe, expect, it } from 'vitest';
import type { WabConfig, WebMap } from '../../arcgis/types.ts';
import { MigrationReport } from '../../report/report.ts';
import { FakeArcGisClient } from '../../test-utils.ts';
import { MigrationContext } from '../context.ts';
import { convertWidgets } from './index.ts';

const WEB_MAP = { operationalLayers: [] } as unknown as WebMap;

const REPORTS_URL =
  'https://services5.arcgis.com/ZY2TU3F6m1lSbSrn/arcgis/rest/services/Initial_Attack_Form_v1_0_verified/FeatureServer/0';
const WILDFIRES_URL =
  'https://livefeeds.arcgis.com/arcgis/rest/services/LiveFeeds/Wildfire_Activity/MapServer';
const WARNINGS_URL =
  'https://services9.arcgis.com/RHVPKKiFTONKtxq3/ArcGIS/rest/services/NWS_Watches_Warnings_v1/FeatureServer/6';

const LAYERS = [
  { id: 'fire-reports', title: 'Fire reports', source: { type: 'arcgis-feature', url: REPORTS_URL } },
  { id: 'wildfires', title: 'Wildfire activity', source: { type: 'arcgis-map-image', url: WILDFIRES_URL } },
  { id: 'warnings', title: 'Warnings', source: { type: 'arcgis-feature', url: WARNINGS_URL } },
] as LayerInput[];

const LAYER_ID_MAP = new Map([
  ['Initial_Attack_Form_v1_0_verified_6987', 'fire-reports'],
  ['Wildfire_Activity_926', 'wildfires'],
  ['NWS_Watches_Warnings_v1_8363', 'warnings'],
]);

function displayOptions(fields: { name: string; label?: string }[], groupEnabled = false) {
  return {
    groupEnabled,
    listDisabled: false,
    groupByRenderer: false,
    groupByField: true,
    fields,
    groupField: { name: 'OBJECTID', label: '' },
    groupByRendererOptions: { fields: [] },
  };
}

/** The "Fire Information and Warnings" app of the survey, without its renderers and popups. */
const FIRE_INFORMATION = {
  mainPanelIcon: '',
  layerInfos: [
    {
      layer: 'Initial_Attack_Form_v1_0_verified_6987',
      label: 'New Fire Reports (Last 48 hours)',
      refresh: false,
      url: REPORTS_URL,
      id: 'Initial_Attack_Form_v1_0_verified_6987',
      symbolData: {
        symbolType: 'LayerSymbol',
        clusteringEnabled: false,
        displayFeatureCount: false,
        featureDisplayOptions: displayOptions([
          { name: 'iaName', label: '' },
          { name: 'CreationDate', label: 'Time of Report' },
          { name: 'iaComments', label: '' },
        ]),
      },
      geometryType: 'esriGeometryPoint',
      parentLayerID: 'Initial_Attack_Form_v1_0_verified_6987',
      oidFieldName: 'objectid',
      subLayerId: 0,
    },
    {
      layer: 'Wildfire_Activity_926_0',
      label: 'Ongoing Fires (Lasting more than 48 hours)',
      refresh: false,
      url: `${WILDFIRES_URL}/0`,
      id: 'Wildfire_Activity_926_0',
      symbolData: {
        symbolType: 'LayerSymbol',
        clusteringEnabled: false,
        displayFeatureCount: false,
        featureDisplayOptions: displayOptions([
          { name: 'FIRE_NAME' },
          { name: 'PER_CONT', label: '% Contained' },
          { name: 'AREA_', label: 'Acres' },
        ]),
      },
      geometryType: 'esriGeometryPoint',
      parentLayerID: 'Wildfire_Activity_926',
      oidFieldName: 'OBJECTID',
      subLayerId: 0,
    },
    {
      layer: 'NWS_Watches_Warnings_v1_8363',
      label: 'Fire Warnings',
      refresh: false,
      url: WARNINGS_URL,
      id: 'NWS_Watches_Warnings_v1_8363',
      symbolData: {
        symbolType: 'LayerSymbol',
        clusteringEnabled: false,
        displayFeatureCount: false,
        featureDisplayOptions: displayOptions([
          { name: 'Event', label: 'Type' },
          { name: 'Summary', label: 'Summary' },
          { name: 'Affected', label: 'Areas' },
        ]),
      },
      geometryType: 'esriGeometryPolygon',
      parentLayerID: 'NWS_Watches_Warnings_v1_8363',
      oidFieldName: 'OBJECTID',
      subLayerId: 6,
    },
  ],
  mainPanelText: '',
  refreshInterval: '',
  refreshEnabled: false,
  countEnabled: true,
  displayPanelIcon: false,
  hidePanel: false,
  continuousRefreshEnabled: false,
  expandList: true,
  showAllFeatures: false,
  upgradeFields: false,
  displayClusterLayer: false,
};

async function convert(config: Record<string, unknown>, layers: LayerInput[] = LAYERS) {
  const report = new MigrationReport();
  const context = new MigrationContext(new FakeArcGisClient(), report);
  const { widgets } = await convertWidgets(
    {
      widgetPool: {
        widgets: [{ uri: 'widgets/InfoSummary/Widget', label: 'Fire Information and Warnings', config }],
      },
    } as WabConfig,
    WEB_MAP,
    layers,
    // Only migrated layers are in the id map.
    new Map([...LAYER_ID_MAP].filter(([, id]) => layers.some((layer) => layer.id === id))),
    undefined,
    context,
  );
  return { widget: widgets.find((candidate) => candidate.type === 'info-summary'), report };
}

describe('Info Summary widget conversion', () => {
  it('converts a real Info Summary configuration', async () => {
    const { widget, report } = await convert(FIRE_INFORMATION);
    expect(widget?.placement).toEqual({ type: 'panel', order: 0 });
    expect(widget?.config).toEqual({
      layers: [
        {
          layerId: 'fire-reports',
          title: 'New Fire Reports (Last 48 hours)',
          featureTitle: '{iaName}',
          fields: ['CreationDate', 'iaComments'],
        },
        {
          layerId: 'wildfires',
          sublayer: 0,
          title: 'Ongoing Fires (Lasting more than 48 hours)',
          featureTitle: '{FIRE_NAME}',
          fields: ['PER_CONT', 'AREA_'],
        },
        {
          layerId: 'warnings',
          title: 'Fire Warnings',
          featureTitle: '{Event}',
          fields: ['Summary', 'Affected'],
        },
      ],
      scope: 'extent',
      expanded: true,
    });
    expect(InfoSummaryWidgetConfigSchema.safeParse(widget?.config).success).toBe(true);
    expect(report.issues.filter((issue) => issue.subject === 'Fire Information and Warnings')).toEqual([]);
  });

  it('lists every feature when WAB shows all features, and refreshes in seconds', async () => {
    const { widget } = await convert({
      ...FIRE_INFORMATION,
      showAllFeatures: true,
      countEnabled: false,
      expandList: false,
      refreshEnabled: true,
      refreshInterval: '2',
    });
    expect(widget?.config).toMatchObject({ scope: 'all', showCount: false, refreshInterval: 120 });
    expect(widget?.config).not.toHaveProperty('expanded');
  });

  it('reports clustering, grouping, custom symbols and panel icons', async () => {
    const [first] = FIRE_INFORMATION.layerInfos;
    const { report } = await convert({
      ...FIRE_INFORMATION,
      displayClusterLayer: true,
      mainPanelIcon: '<div class="innerMainPanelIcon"></div>',
      layerInfos: [
        {
          ...first,
          symbolData: {
            ...first?.symbolData,
            symbolType: 'CustomSymbol',
            featureDisplayOptions: displayOptions([{ name: 'iaName' }], true),
          },
        },
      ],
    });
    const messages = report.issues.map((issue) => issue.message).join('\n');
    expect(messages).toContain('point clustering');
    expect(messages).toContain('grouping features by field');
    expect(messages).toContain('custom layer symbols');
    expect(messages).toContain('panel icon');
  });

  it('does not read a copied feature layer id as a map image sub-layer', async () => {
    const copiedId = 'Initial_Attack_Form_v1_0_verified_6987_5081';
    const [first] = FIRE_INFORMATION.layerInfos;
    const { widget } = await convert({ ...FIRE_INFORMATION, layerInfos: [{ ...first, id: copiedId }] });
    expect(widget?.config).toMatchObject({ layers: [{ layerId: 'fire-reports' }] });
    expect((widget?.config as { layers: object[] }).layers[0]).not.toHaveProperty('sublayer');
  });

  it('leaves out layers missing from the map, and the widget when none is left', async () => {
    const partial = await convert(FIRE_INFORMATION, [LAYERS[0] as LayerInput]);
    expect((partial.widget?.config as { layers: object[] }).layers).toHaveLength(1);
    expect(partial.report.count('warning')).toBe(2);

    const none = await convert({});
    expect(none.widget).toBeUndefined();
    expect(none.report.issues.map((issue) => issue.message).join('\n')).toContain('was not migrated');
  });
});
