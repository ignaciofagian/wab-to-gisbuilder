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

describe('classified renderers and visual variables', () => {
  it('keeps a first class that holds a single value (0 - 0)', () => {
    const { style } = convertRenderer(
      {
        type: 'classBreaks',
        field: 'POP',
        minValue: 0,
        classBreakInfos: [
          { classMaxValue: 0, symbol: fill([255, 255, 255, 255]) },
          { classMaxValue: 10, symbol: fill([255, 255, 0, 255]) },
          { classMaxValue: 20, symbol: fill([255, 0, 0, 255]) },
        ],
      } as never,
      'polygon',
      symbolContext(),
    );
    const color = style[0]?.paint?.['fill-color'] as unknown[];
    expect([color[2], color[4], color[6]]).toEqual(['#ffffff', '#ffff00', '#ff0000']);
    expect(color[3]).toBeGreaterThan(0);
    expect(color[3]).toBeLessThan(0.001);
    expect(validateStyleLayers(style)).toEqual([]);
  });

  it('writes a valid style when the icon offset changes by class', () => {
    const picture = (yoffset: number) => ({
      type: 'esriPMS',
      url: 'https://example.com/pin.png',
      width: 10,
      height: 10,
      yoffset,
    });
    const { style } = convertRenderer(
      {
        type: 'uniqueValue',
        field1: 'KIND',
        uniqueValueInfos: [
          { value: 'A', symbol: picture(3) },
          { value: 'B', symbol: picture(6) },
        ],
      } as never,
      'point',
      symbolContext(),
    );
    expect(style).toHaveLength(1);
    expect(validateStyleLayers(style)).toEqual([]);
  });

  it('divides a visual variable by its normalization field', () => {
    const { style } = convertRenderer(
      {
        type: 'simple',
        symbol: fill([0, 0, 0, 255]),
        visualVariables: [
          {
            type: 'colorInfo',
            field: 'VOTES',
            normalizationField: 'TOTAL',
            stops: [
              { value: 0, color: [255, 255, 255, 255] },
              { value: 1, color: [0, 0, 128, 255] },
            ],
          },
        ],
      } as never,
      'polygon',
      symbolContext(),
    );
    expect((style[0]?.paint?.['fill-color'] as unknown[])[2]).toEqual([
      '/',
      ['to-number', ['get', 'VOTES']],
      ['to-number', ['get', 'TOTAL']],
    ]);
    expect(validateStyleLayers(style)).toEqual([]);
  });

  it('reports a size variable the symbol cannot show', () => {
    const context = symbolContext();
    convertRenderer(
      {
        type: 'simple',
        symbol: { type: 'esriPMS', url: 'https://example.com/pin.png', width: 10, height: 10 },
        visualVariables: [{ type: 'sizeInfo', field: 'POP', minSize: 5, maxSize: 20 }],
      } as never,
      'point',
      context,
    );
    expect(context.migration.report.count('warning')).toBe(1);
  });

  it('draws forward diagonals falling to the right and backward ones rising', () => {
    const hatch = (style: string) => {
      const context = symbolContext();
      const symbol = { type: 'esriSFS', style, color: [0, 0, 0, 255] };
      convertRenderer({ type: 'simple', symbol } as never, 'polygon', context);
      return decodeURIComponent(context.migration.images.list()[0]!.url);
    };
    expect(hatch('esriSFSForwardDiagonal')).toContain('M0 0L16 16');
    expect(hatch('esriSFSBackwardDiagonal')).toContain('M0 16L16 0');
  });
});
