import { describe, expect, it } from 'vitest';
import type { WabConfig, WebMap } from '../../arcgis/types.ts';
import { MigrationReport } from '../../report/report.ts';
import { FakeArcGisClient } from '../../test-utils.ts';
import { MigrationContext } from '../context.ts';
import { convertWidgets } from './index.ts';

const WEB_MAP = { operationalLayers: [] } as unknown as WebMap;

async function placements(config: WabConfig) {
  const context = new MigrationContext(new FakeArcGisClient(), new MigrationReport());
  const { widgets } = await convertWidgets(config, WEB_MAP, [], new Map(), undefined, context);
  return Object.fromEntries(widgets.map((widget) => [widget.type, widget.placement]));
}

describe('widget placement', () => {
  it('turns on-screen panel widgets into map buttons and keeps pool widgets in the theme panel', async () => {
    const result = await placements({
      widgetOnScreen: {
        widgets: [
          { uri: 'widgets/HomeButton/Widget', position: { left: 7, top: 75 } },
          { uri: 'widgets/Print/Widget', position: { left: 105, top: 45 }, config: {} },
          { uri: 'widgets/Measurement/Widget', position: { left: 55, top: 45 }, config: {} },
          { uri: 'widgets/ZoomSlider/Widget', position: { left: 7, top: 5 } },
        ],
      },
      widgetPool: { widgets: [{ uri: 'widgets/Legend/Widget' }] },
    } as WabConfig);

    expect(result.zoom).toEqual({ type: 'map-control', position: 'top-left', order: 0 });
    expect(result.measure).toEqual({ type: 'map-button', position: 'top-left', order: 1 });
    expect(result.print).toEqual({ type: 'map-button', position: 'top-left', order: 2 });
    expect(result.home).toEqual({ type: 'map-control', position: 'top-left', order: 3 });
    expect(result.legend).toMatchObject({ type: 'panel' });
  });
});
