import {
  ChartWidgetConfigSchema,
  TimeSliderWidgetConfigSchema,
  type LayerInput,
} from '@ignaciofagian/gisbuilder-config';
import { describe, expect, it } from 'vitest';
import type { WabConfig, WabWidget, WebMap } from '../../arcgis/types.ts';
import { MigrationReport } from '../../report/report.ts';
import { FakeArcGisClient } from '../../test-utils.ts';
import { MigrationContext } from '../context.ts';
import { convertWidgets } from './index.ts';

const STATES_URL = 'https://sampleserver6.arcgisonline.com/arcgis/rest/services/Census/MapServer';
const QUAKES_URL =
  'https://sampleserver6.arcgisonline.com/arcgis/rest/services/Earthquakes_Since1970/MapServer/0';

const LAYERS = [
  { id: 'census', title: 'Census', source: { type: 'arcgis-map-image', url: STATES_URL, sublayers: [3] } },
  { id: 'quakes', title: 'Earthquakes', source: { type: 'arcgis-feature', url: QUAKES_URL } },
] as LayerInput[];

async function convert(
  widget: WabWidget,
  webMap: Partial<WebMap> = {},
  location: 'pool' | 'screen' = 'pool',
) {
  const report = new MigrationReport();
  const context = new MigrationContext(new FakeArcGisClient(), report);
  const { widgets } = await convertWidgets(
    {
      portalUrl: 'https://gis.example.com/portal/',
      ...(location === 'pool'
        ? { widgetPool: { widgets: [widget] } }
        : { widgetOnScreen: { widgets: [{ ...widget, position: { left: 10, bottom: 40 } }] } }),
    } as WabConfig,
    { operationalLayers: [], ...webMap } as WebMap,
    LAYERS,
    new Map([
      ['Census_5612', 'census'],
      ['Earthquakes_1234', 'quakes'],
    ]),
    undefined,
    context,
  );
  return { widgets, messages: report.issues.map((issue) => issue.message) };
}

describe('Chart widget conversion', () => {
  it('converts each chart task of the WAB Chart widget', async () => {
    const { widgets, messages } = await convert({
      uri: 'widgets/Chart/Widget',
      label: 'Charts',
      config: {
        charts: [
          {
            name: 'Population by region',
            webMapLayerId: 'Census_5612_3',
            filter: { logicalOperator: 'AND', parts: [], expr: "SUB_REGION <> 'Pacific'" },
            mode: 'category',
            categoryField: 'SUB_REGION',
            valueFields: ['POP2000', 'POP2007'],
            operation: 'average',
            sortOrder: { isLabelAxis: true, isAsc: true },
            types: [
              { type: 'column', display: { colors: ['#5d9cd3', '#eb7b3a'], showHorizontalAxis: true } },
              { type: 'pie', display: { showDataLabel: true } },
            ],
          },
          {
            name: 'Quakes per year',
            url: QUAKES_URL,
            mode: 'count',
            categoryField: 'year_',
            types: [{ type: 'radar', display: {} }],
          },
          {
            name: 'Lost',
            url: 'https://example.com/arcgis/rest/services/Other/FeatureServer/0',
            mode: 'feature',
          },
        ],
      },
    });

    const chart = widgets.find((widget) => widget.type === 'chart');
    const config = ChartWidgetConfigSchema.parse(chart?.config);
    expect(chart?.title).toBe('Charts');
    expect(config.charts).toHaveLength(2);
    expect(config.charts[0]).toMatchObject({
      title: 'Population by region',
      layerId: 'census',
      sublayer: 3,
      where: "SUB_REGION <> 'Pacific'",
      mode: 'category',
      categoryField: 'SUB_REGION',
      valueFields: ['POP2000', 'POP2007'],
      statistic: 'avg',
      sortBy: 'label',
      sortOrder: 'asc',
      type: 'column',
      colors: ['#5d9cd3', '#eb7b3a'],
    });
    expect(config.charts[1]).toMatchObject({
      layerId: 'quakes',
      mode: 'category',
      statistic: 'count',
      valueFields: [],
      type: 'column',
      sortBy: 'none',
    });
    expect(messages.join('\n')).toMatch(/first of its 2 chart types/);
    expect(messages.join('\n')).toMatch(/"radar" charts are not available/);
    expect(messages.join('\n')).toMatch(/not in the migrated map/);
  });

  it('converts the charts of an Infographic and reports its other elements', async () => {
    const { widgets, messages } = await convert({
      uri: 'widgets/Infographic/Widget',
      label: 'Top states',
      config: {
        dataSource: {
          dataSourceType: 'DATA_SOURCE_FEATURE_LAYER_FROM_MAP',
          name: 'States',
          layerId: 'Census_5612_3',
          filterByExtent: true,
        },
        dijits: [
          { id: 'a', type: 'text', visible: true, config: { text: 'Population' } },
          { id: 'b', type: 'number', visible: true, config: {} },
          {
            id: 'c',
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
    });

    const config = ChartWidgetConfigSchema.parse(widgets.find((widget) => widget.type === 'chart')?.config);
    expect(config.scope).toBe('extent');
    expect(config.charts).toEqual([
      expect.objectContaining({
        title: 'Top states',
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
    expect(messages.join('\n')).toMatch(/text, number elements have no counterpart/);
  });

  it('drops an Infographic that charts another widget', async () => {
    const { widgets, messages } = await convert({
      uri: 'widgets/Infographic/Widget',
      config: {
        dataSource: { dataSourceType: 'DATA_SOURCE_FROM_FRAMEWORK' },
        dijits: [{ type: 'chart', config: {} }],
      },
    });
    expect(widgets.some((widget) => widget.type === 'chart')).toBe(false);
    expect(messages.join('\n')).toMatch(/results of another widget/);
  });
});

describe('Time Slider widget conversion', () => {
  it('takes the extent, step, thumbs and play rate from the web map', async () => {
    const { widgets } = await convert(
      { uri: 'widgets/TimeSlider/Widget', label: 'Time', config: { showLabels: true, timeFormat: 'auto' } },
      {
        widgets: {
          timeSlider: {
            properties: {
              startTime: Date.UTC(1970, 0, 1),
              endTime: Date.UTC(2010, 0, 1),
              thumbCount: 1,
              thumbMovingRate: 1500,
              loop: false,
              timeStopInterval: { interval: 1, units: 'esriTimeUnitsDecades' },
            },
          },
        },
      },
    );
    const slider = widgets.find((widget) => widget.type === 'time-slider');
    expect(slider?.placement).toMatchObject({ type: 'map-control', position: 'bottom-left' });
    expect(TimeSliderWidgetConfigSchema.parse(slider?.config)).toEqual({
      start: '1970-01-01T00:00:00.000Z',
      end: '2010-01-01T00:00:00.000Z',
      interval: { value: 10, unit: 'years' },
      mode: 'cumulative',
      playSpeed: 1500,
      loop: false,
      autoPlay: false,
    });
  });

  it('plays every time-aware layer when the web map has no slider settings', async () => {
    const { widgets, messages } = await convert(
      { uri: 'widgets/TimeSlider/Widget', config: {} },
      { operationalLayers: [{ id: 'Census_5612', title: 'Census', timeAnimation: false } as never] },
      'screen',
    );
    const slider = widgets.find((widget) => widget.type === 'time-slider');
    expect(slider?.placement).toMatchObject({ type: 'map-control', position: 'bottom-left' });
    expect(slider?.config).toEqual({});
    expect(messages.join('\n')).toMatch(/Time animation is off in the web map for "Census"/);
  });
});
