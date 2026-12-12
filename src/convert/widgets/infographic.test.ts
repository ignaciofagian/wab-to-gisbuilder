import {
  ChartWidgetConfigSchema,
  IndicatorWidgetConfigSchema,
  type LayerInput,
} from '@ignaciofagian/gisbuilder-config';
import { describe, expect, it } from 'vitest';
import type { WabConfig, WabWidget, WebMap } from '../../arcgis/types.ts';
import { MigrationReport } from '../../report/report.ts';
import { FakeArcGisClient } from '../../test-utils.ts';
import { MigrationContext } from '../context.ts';
import { convertWidgets } from './index.ts';

const LAYERS = [
  {
    id: 'census',
    title: 'Census',
    source: {
      type: 'arcgis-map-image',
      url: 'https://sampleserver6.arcgisonline.com/arcgis/rest/services/Census/MapServer',
      sublayers: [3],
    },
  },
  {
    id: 'countries',
    title: 'Countries',
    source: {
      type: 'arcgis-feature',
      url: 'https://example.com/arcgis/rest/services/Countries/FeatureServer/0',
    },
  },
] as LayerInput[];

async function convert(config: Record<string, unknown>, label = 'Card') {
  const report = new MigrationReport();
  const context = new MigrationContext(new FakeArcGisClient(), report);
  const widget: WabWidget = { uri: 'widgets/Infographic/Widget', label, config };
  const { widgets } = await convertWidgets(
    { portalUrl: 'https://gis.example.com/portal/', widgetPool: { widgets: [widget] } } as WabConfig,
    { operationalLayers: [] } as unknown as WebMap,
    LAYERS,
    new Map([
      ['Census_5612', 'census'],
      ['Countries_9359', 'countries'],
    ]),
    undefined,
    context,
  );
  return { widgets, messages: report.issues.map((issue) => issue.message).join('\n') };
}

const countries = {
  dataSourceType: 'DATA_SOURCE_FEATURE_LAYER_FROM_MAP',
  layerId: 'Countries_9359',
  useSelection: true,
  filterByExtent: false,
};
const text = (value: string) => ({ type: 'text', visible: true, config: { text: value } });

describe('Infographic widget conversion', () => {
  it('converts flat chart settings (before WAB 2.5) and reports its other elements', async () => {
    const { widgets, messages } = await convert(
      {
        dataSource: { ...countries, layerId: 'Census_5612_3', filterByExtent: true },
        dijits: [
          text('Population'),
          { type: 'image', visible: true, config: {} },
          {
            type: 'chart',
            visible: true,
            config: {
              mode: 'feature',
              type: 'bar',
              labelField: 'STATE_NAME',
              valueFields: ['POP2007'],
              sortOrder: { isLabelAxis: false, isAsc: false, field: 'POP2007' },
              maxLabels: 10,
              showDataLabel: true,
            },
          },
        ],
      },
      'Top states',
    );
    const config = ChartWidgetConfigSchema.parse(widgets.find((widget) => widget.type === 'chart')?.config);
    expect(config.scope).toBe('extent');
    expect(config.charts).toEqual([
      expect.objectContaining({
        title: 'Top states',
        description: 'Population',
        layerId: 'census',
        sublayer: 3,
        mode: 'feature',
        labelField: 'STATE_NAME',
        valueFields: ['POP2007'],
        type: 'bar',
        sortBy: 'value',
        sortOrder: 'desc',
        maxEntries: 10,
        showValues: true,
      }),
    ]);
    expect(messages).toMatch(/image elements have no counterpart/);
  });

  it('converts charts grouped by a cluster field, with their colors', async () => {
    const { widgets } = await convert({
      dataSource: countries,
      dijits: [
        text('New cases by date'),
        {
          type: 'chart',
          visible: true,
          config: {
            data: {
              mode: 'category',
              type: 'column',
              clusterField: 'DATA_DATE',
              valueFields: ['NEW_CASES'],
              operation: 'sum',
              sortOrder: { isAsc: true, field: 'NEW_CASES', isLabelAxis: 'on' },
            },
            display: { seriesStyle: { styles: [{ style: { color: ['#f4a460'] }, name: 'NEW_CASES' }] } },
          },
        },
      ],
    });
    const config = ChartWidgetConfigSchema.parse(widgets.find((widget) => widget.type === 'chart')?.config);
    expect(config.scope).toBe('all');
    expect(config.charts[0]).toMatchObject({
      layerId: 'countries',
      mode: 'category',
      categoryField: 'DATA_DATE',
      valueFields: ['NEW_CASES'],
      statistic: 'sum',
      sortBy: 'label',
      sortOrder: 'asc',
      colors: ['#f4a460'],
      maxEntries: 2000,
    });
  });

  it('converts a number into an indicator, captioned by its text', async () => {
    const { widgets } = await convert({
      dataSource: { ...countries, filterByExtent: 'on' },
      dijits: [
        text('Countries and territories'),
        {
          type: 'number',
          visible: true,
          config: {
            font: { textColor: '#f4a460' },
            dataFormat: { unit: 'none', decimalPlaces: '1', digitSeparator: true, prefix: '', suffix: ' %' },
            statistics: [{ type: 'value', config: { type: 'stat', value: { type: 'max', field: 'RATE' } } }],
          },
        },
        { type: 'text', visible: false, config: { text: 'Hidden description' } },
      ],
    });
    const indicator = widgets.find((widget) => widget.type === 'indicator');
    expect(indicator?.title).toBe('Card');
    expect(IndicatorWidgetConfigSchema.parse(indicator?.config)).toMatchObject({
      label: 'Countries and territories',
      layerId: 'countries',
      statistic: 'max',
      field: 'RATE',
      style: 'number',
      format: { decimals: 1, digitSeparator: true, suffix: ' %' },
      color: '#f4a460',
      scope: 'extent',
    });
  });

  it('converts gauges into gauge and bar indicators with their fixed scale', async () => {
    const gauge = (shape: string) => ({
      dataSource: countries,
      dijits: [
        text('Total cumulative deaths'),
        {
          type: 'gauge',
          visible: true,
          config: {
            shape,
            statistics: [
              { type: 'value', config: { type: 'stat', value: { type: 'sum', field: 'TOTAL_DEATHS' } } },
              { type: 'range', name: 'range1', config: { type: 'fixed', value: 0 } },
              { type: 'range', name: 'range2', config: { type: 'fixed', value: 3000000 } },
            ],
            display: {
              gaugeColor: '#f4a460',
              currentValue: { dataFormat: { decimalPlaces: 0, digitSeparator: true } },
            },
          },
        },
      ],
    });
    const curved = await convert(gauge('curved'));
    expect(curved.widgets.find((widget) => widget.type === 'indicator')?.config).toMatchObject({
      statistic: 'sum',
      field: 'TOTAL_DEATHS',
      style: 'gauge',
      min: 0,
      max: 3000000,
      color: '#f4a460',
      scope: 'all',
    });
    const horizontal = await convert(gauge('horizontal'));
    expect(horizontal.widgets.find((widget) => widget.type === 'indicator')?.config).toMatchObject({
      style: 'bar',
    });
  });

  it('counts features when the statistic is a count', async () => {
    const { widgets } = await convert({
      dataSource: countries,
      dijits: [
        {
          type: 'number',
          visible: true,
          config: { statistics: [{ type: 'value', config: { type: 'stat', value: { type: 'count' } } }] },
        },
      ],
    });
    const config = widgets.find((widget) => widget.type === 'indicator')?.config;
    expect(config).toMatchObject({ statistic: 'count', style: 'number' });
    expect(config).not.toHaveProperty('field');
  });

  it('shows a gauge whose scale comes from the data as a number', async () => {
    const { widgets, messages } = await convert({
      dataSource: countries,
      dijits: [
        {
          type: 'gauge',
          visible: true,
          config: {
            statistics: [
              { type: 'value', config: { type: 'stat', value: { type: 'sum', field: 'CASES' } } },
              {
                type: 'range',
                name: 'range2',
                config: { type: 'stat', value: { type: 'max', field: 'CASES' } },
              },
            ],
          },
        },
      ],
    });
    expect(widgets.find((widget) => widget.type === 'indicator')?.config).toMatchObject({ style: 'number' });
    expect(messages).toMatch(/scale comes from the data/);
  });

  it('drops an Infographic that charts another widget', async () => {
    const { widgets, messages } = await convert({
      dataSource: { dataSourceType: 'DATA_SOURCE_FROM_FRAMEWORK' },
      dijits: [{ type: 'chart', config: {} }],
    });
    expect(widgets.some((widget) => widget.type === 'chart')).toBe(false);
    expect(messages).toMatch(/results of another widget/);
  });
});
