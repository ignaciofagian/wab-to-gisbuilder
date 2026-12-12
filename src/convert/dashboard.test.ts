import { describe, expect, it } from 'vitest';
import type { WabConfig } from '../arcgis/types.ts';
import { createTestContext } from '../test-utils.ts';
import { convertDashboardGrid, removeDashboardWidgets } from './dashboard.ts';

/** Shape of a real Dashboard theme app: cards on both sides of the map. */
const DASHBOARD_APP: WabConfig = {
  theme: { name: 'DashboardTheme' },
  layoutDefinition: {
    layout: {
      config: {
        content: [
          {
            type: 'row',
            content: [
              {
                type: 'column',
                width: 25,
                content: [
                  { type: 'stack', id: 'dd_group_1', height: 40, content: [] },
                  { type: 'stack', id: 'dd_group_2', height: 60, content: [] },
                ],
              },
              { type: 'stack', id: 'map', width: 50, content: [{ type: 'component', componentName: 'map' }] },
              {
                type: 'column',
                width: 25,
                content: [
                  { type: 'stack', id: 'dd_group_3', height: 50, content: [] },
                  { type: 'stack', id: 'dd_group_unsupported', height: 50, content: [] },
                ],
              },
            ],
          },
        ],
      },
    },
  },
};

describe('convertDashboardGrid', () => {
  it('turns the GoldenLayout grid into cards around the map', () => {
    const groups = new Map([
      ['dd_group_1', ['legend']],
      ['dd_group_2', ['layer-list', 'about']],
      ['dd_group_3', ['filter']],
    ]);
    expect(convertDashboardGrid(DASHBOARD_APP, groups, createTestContext({}))).toEqual({
      type: 'row',
      children: [
        {
          type: 'column',
          size: 25,
          children: [
            { type: 'widgets', size: 40, widgetIds: ['legend'] },
            { type: 'widgets', size: 60, widgetIds: ['layer-list', 'about'] },
          ],
        },
        { type: 'map', size: 50 },
        // The card whose widget could not be migrated is gone; its column keeps its width.
        { type: 'widgets', size: 25, widgetIds: ['filter'] },
      ],
    });
  });

  it('fills only the first stack that shows a group', () => {
    const app: WabConfig = {
      layoutDefinition: {
        layout: {
          config: {
            content: [
              {
                type: 'row',
                content: [
                  { type: 'stack', id: 'dd_group_1', width: 30, content: [] },
                  { type: 'stack', id: 'map', width: 40, content: [] },
                  { type: 'stack', id: 'dd_group_1', width: 30, content: [] },
                ],
              },
            ],
          },
        },
      },
    };
    expect(convertDashboardGrid(app, new Map([['dd_group_1', ['legend']]]), createTestContext({}))).toEqual({
      type: 'row',
      children: [
        { type: 'widgets', size: 30, widgetIds: ['legend'] },
        { type: 'map', size: 40 },
      ],
    });
  });

  it('falls back to the default grid when there is no map', () => {
    const context = createTestContext({});
    expect(convertDashboardGrid({ layoutDefinition: {} }, new Map(), context)).toBeUndefined();
    expect(context.report.issues.some((issue) => issue.subject === 'Dashboard')).toBe(true);
  });
});

describe('removeDashboardWidgets', () => {
  it('drops removed widgets and the cards left empty', () => {
    expect(
      removeDashboardWidgets(
        {
          type: 'row',
          children: [{ type: 'widgets', widgetIds: ['legend'] }, { type: 'map' }],
        },
        new Set(['legend']),
      ),
    ).toEqual({ type: 'row', children: [{ type: 'map' }] });
  });
});
