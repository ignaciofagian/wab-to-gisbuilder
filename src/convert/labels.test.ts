import { describe, expect, it } from 'vitest';
import { createTestContext, validateStyleLayers } from '../test-utils.ts';
import { arcadeToExpression, convertLabels, templateToExpression } from './labels.ts';

describe('arcadeToExpression', () => {
  it('translates field access and concatenation', () => {
    expect(arcadeToExpression('$feature.NAME')).toEqual(['to-string', ['get', 'NAME']]);
    expect(arcadeToExpression('$feature["NAME"] + " (" + $feature.CODE + ")"')).toEqual([
      'concat',
      ['to-string', ['get', 'NAME']],
      ' (',
      ['to-string', ['get', 'CODE']],
      ')',
    ]);
    expect(arcadeToExpression('return $feature.A + TextFormatting.NewLine + $feature.B;')).toEqual([
      'concat',
      ['to-string', ['get', 'A']],
      '\n',
      ['to-string', ['get', 'B']],
    ]);
  });

  it('returns null for expressions it cannot translate', () => {
    expect(arcadeToExpression('Upper($feature.NAME)')).toBeNull();
    expect(arcadeToExpression('IIf($feature.A > 1, "x", "y")')).toBeNull();
  });
});

describe('templateToExpression', () => {
  it('translates legacy and template field references', () => {
    expect(templateToExpression('[NAME]', '[')).toEqual(['to-string', ['get', 'NAME']]);
    expect(templateToExpression('{CITY}, {STATE}', '{')).toEqual([
      'concat',
      ['to-string', ['get', 'CITY']],
      ', ',
      ['to-string', ['get', 'STATE']],
    ]);
  });

  it('joins legacy fields and quoted text', () => {
    expect(templateToExpression('[NAME] & " (" & [POP] & ")"', '[')).toEqual([
      'concat',
      ['to-string', ['get', 'NAME']],
      ' (',
      ['to-string', ['get', 'POP']],
      ')',
    ]);
    expect(templateToExpression('[NAME] & UCase([TYPE])', '[')).toBeNull();
  });
});

describe('convertLabels', () => {
  it('formats numbers as the web map says: decimals and thousands separator', () => {
    const layers = convertLabels(
      [
        {
          labelExpressionInfo: { expression: '$feature["TOTAL_CASES"] + " / " + $feature.RATE' },
          fieldInfos: [
            { fieldName: 'TOTAL_CASES', format: { places: 0, digitSeparator: true } },
            { fieldName: 'rate', format: { places: 2, digitSeparator: false } },
          ],
        },
      ],
      'polygon',
      createTestContext(),
      'Countries',
    );
    const cases = ['get', 'TOTAL_CASES'];
    const rate = ['get', 'RATE'];
    expect(layers[0]?.layout?.['text-field']).toEqual([
      'concat',
      [
        'case',
        ['==', ['typeof', cases], 'number'],
        ['number-format', cases, { 'min-fraction-digits': 0, 'max-fraction-digits': 0 }],
        ['to-string', cases],
      ],
      ' / ',
      [
        'case',
        ['==', ['typeof', rate], 'number'],
        ['to-string', ['/', ['round', ['*', rate, 100]], 100]],
        ['to-string', rate],
      ],
    ]);
    expect(validateStyleLayers(layers)).toEqual([]);
  });

  it('builds a valid symbol layer with font, size, halo and zoom range', () => {
    const context = createTestContext();
    const layers = convertLabels(
      [
        {
          labelExpressionInfo: { expression: '$feature.NAME' },
          labelPlacement: 'esriServerPointLabelPlacementAboveCenter',
          minScale: 1_000_000,
          symbol: {
            type: 'esriTS',
            color: [10, 20, 30, 255],
            haloColor: [255, 255, 255, 255],
            haloSize: 1,
            font: { size: 9, weight: 'bold' },
          },
        },
      ],
      'point',
      context,
      'Cities',
    );
    expect(layers).toHaveLength(1);
    expect(layers[0]?.layout?.['text-font']).toEqual(['Noto Sans Bold']);
    expect(layers[0]?.layout?.['text-size']).toBe(12);
    expect(layers[0]?.layout?.['text-anchor']).toBe('bottom');
    expect(layers[0]?.minzoom).toBeGreaterThan(8);
    expect(validateStyleLayers(layers)).toEqual([]);
  });

  it('skips and reports label classes that cannot be translated', () => {
    const context = createTestContext();
    expect(
      convertLabels([{ labelExpressionInfo: { expression: 'Upper($feature.X)' } }], 'polygon', context, 'L'),
    ).toEqual([]);
    expect(context.report.count('warning')).toBe(1);
  });
});

describe('line breaks and joins in labels', () => {
  const text = (field: string) => ['to-string', ['get', field]];

  it('keeps Arcade escape sequences', () => {
    expect(arcadeToExpression('$feature.A + "\\n" + $feature.B')).toEqual([
      'concat',
      text('A'),
      '\n',
      text('B'),
    ]);
    expect(arcadeToExpression('$feature.A + " \\"x\\""')).toEqual(['concat', text('A'), ' "x"']);
  });

  it('translates the CONCAT and NEWLINE keywords of map services', () => {
    expect(templateToExpression('"State: " CONCAT NEWLINE CONCAT [NAME]', '[')).toEqual([
      'concat',
      'State: ',
      '\n',
      text('NAME'),
    ]);
    expect(templateToExpression('[A] & vbNewLine & [B]', '[')).toEqual([
      'concat',
      text('A'),
      '\n',
      text('B'),
    ]);
    expect(templateToExpression('[A] + [B]', '[')).toEqual(['concat', text('A'), text('B')]);
  });
});
