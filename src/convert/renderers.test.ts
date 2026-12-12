import { describe, expect, it } from 'vitest';
import type { EsriColor } from '../arcgis/types.ts';
import { createTestContext, validateStyleLayers } from '../test-utils.ts';
import { convertRenderer } from './renderers.ts';

const fill = (color: EsriColor) => ({
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color,
  outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [0, 0, 0, 255] as EsriColor, width: 0.75 },
});

function symbolContext() {
  return { migration: createTestContext(), subject: 'Test layer' };
}

describe('convertRenderer', () => {
  it('converts a simple fill renderer into fill + outline layers', () => {
    const result = convertRenderer(
      { type: 'simple', symbol: fill([255, 0, 0, 255]), label: 'Parcels' } as never,
      'polygon',
      symbolContext(),
    );
    expect(result.style.map((layer) => layer.id)).toEqual(['fill', 'outline']);
    expect(result.style[0]?.paint?.['fill-color']).toBe('#ff0000');
    expect(result.legend?.items ?? []).toHaveLength(1);
    expect(validateStyleLayers(result.style)).toEqual([]);
  });

  it('merges unique values into one data-driven layer per role', () => {
    const result = convertRenderer(
      {
        type: 'uniqueValue',
        field1: 'ZONE',
        defaultSymbol: fill([200, 200, 200, 255]),
        defaultLabel: 'Other',
        uniqueValueInfos: [
          { value: 'A', label: 'Zone A', symbol: fill([255, 0, 0, 255]) },
          { value: 'B', label: 'Zone B', symbol: fill([0, 0, 255, 255]) },
        ],
      } as never,
      'polygon',
      symbolContext(),
    );
    expect(result.style.map((layer) => layer.id)).toEqual(['fill', 'outline']);
    expect(result.style[0]?.paint?.['fill-color']).toEqual([
      'match',
      ['to-string', ['get', 'ZONE']],
      'A',
      '#ff0000',
      'B',
      '#0000ff',
      '#c8c8c8',
    ]);
    // Outline is identical for every class, so it stays a constant.
    expect(result.style[1]?.paint?.['line-color']).toBe('#000000');
    expect((result.legend?.items ?? []).map((item) => item.label)).toEqual(['Zone A', 'Zone B', 'Other']);
    expect(validateStyleLayers(result.style)).toEqual([]);
  });

  it('filters out unmatched features when there is no default symbol', () => {
    const result = convertRenderer(
      {
        type: 'uniqueValue',
        field1: 'ZONE',
        uniqueValueInfos: [{ value: 1, symbol: fill([255, 0, 0, 255]) }],
      } as never,
      'polygon',
      symbolContext(),
    );
    expect(result.style[0]?.filter).toEqual(['match', ['to-string', ['get', 'ZONE']], ['1'], true, false]);
    expect(validateStyleLayers(result.style)).toEqual([]);
  });

  it('converts class breaks into a step expression', () => {
    const result = convertRenderer(
      {
        type: 'classBreaks',
        field: 'POP',
        minValue: 0,
        classBreakInfos: [
          { classMaxValue: 100, symbol: fill([255, 255, 0, 255]) },
          { classMaxValue: 1000, symbol: fill([255, 0, 0, 255]) },
        ],
      } as never,
      'polygon',
      symbolContext(),
    );
    const color = result.style[0]?.paint?.['fill-color'] as unknown[];
    expect(color[0]).toBe('step');
    expect(color[2]).toBe('#ffff00');
    expect(color[3]).toBeGreaterThan(100);
    expect(color[4]).toBe('#ff0000');
    expect(result.style[0]?.filter).toBeDefined();
    expect(validateStyleLayers(result.style)).toEqual([]);
  });

  it('skips an empty class whose bounds repeat', () => {
    const result = convertRenderer(
      {
        type: 'classBreaks',
        field: 'POP',
        minValue: 0,
        classBreakInfos: [
          { classMaxValue: 100, symbol: fill([255, 255, 0, 255]) },
          { classMaxValue: 100, symbol: fill([0, 255, 0, 255]) },
          { classMaxValue: 1000, symbol: fill([255, 0, 0, 255]) },
        ],
      } as never,
      'polygon',
      symbolContext(),
    );
    const color = result.style[0]?.paint?.['fill-color'] as unknown[];
    expect(color.slice(2)).toEqual(['#ffff00', color[3], '#ff0000']);
    expect(validateStyleLayers(result.style)).toEqual([]);
  });

  it('applies a color visual variable as an interpolation', () => {
    const result = convertRenderer(
      {
        type: 'simple',
        symbol: fill([0, 0, 0, 255]),
        visualVariables: [
          {
            type: 'colorInfo',
            field: 'DENSITY',
            stops: [
              { value: 0, color: [255, 255, 255, 255] },
              { value: 50, color: [0, 0, 128, 255] },
            ],
          },
        ],
      } as never,
      'polygon',
      symbolContext(),
    );
    expect(result.style[0]?.paint?.['fill-color']).toEqual([
      'interpolate',
      ['linear'],
      ['to-number', ['get', 'DENSITY']],
      0,
      '#ffffff',
      50,
      '#000080',
    ]);
    expect(validateStyleLayers(result.style)).toEqual([]);
  });

  it('reports unsupported renderers and falls back to a default symbol', () => {
    const context = symbolContext();
    const result = convertRenderer({ type: 'heatmap' }, 'point', context);
    expect(result.style.length).toBeGreaterThan(0);
    expect(context.migration.report.count('unsupported')).toBe(1);
  });
});
