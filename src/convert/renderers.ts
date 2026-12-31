import type { LegendInput, StyleLayer } from '@ignaciofagian/gisbuilder-config';
import type {
  ClassBreaksRenderer,
  EsriSymbol,
  Renderer,
  SimpleRenderer,
  UniqueValueRenderer,
  VisualVariable,
} from '../arcgis/types.ts';
import { esriColorToCss, pointsToPixels } from './color.ts';
import {
  convertSymbol,
  fallbackSymbol,
  type ConvertedSymbol,
  type GeometryKind,
  type LayerPart,
  type SymbolContext,
} from './symbols.ts';

type Expression = unknown[];

interface StyleClass {
  label: string;
  symbol: ConvertedSymbol;
}

/**
 * How features are assigned to classes. `match` compares a string input with
 * per-class keys (unique values); `step` compares a number with class breaks.
 */
type Selector =
  | { type: 'match'; input: Expression; keys: string[] }
  | { type: 'step'; input: Expression; field: string; lowerBounds: number[]; max: number };

export interface RendererResult {
  style: StyleLayer[];
  legend?: LegendInput;
}

/** Properties MapLibre does not allow to be data-driven. */
const NON_DATA_DRIVEN = new Set([
  'circle-translate',
  'fill-translate',
  'line-translate',
  'line-dasharray',
  'icon-allow-overlap',
  'icon-ignore-placement',
  'line-cap',
  'line-join',
]);

export function convertRenderer(
  renderer: Renderer | undefined,
  geometry: GeometryKind,
  context: SymbolContext,
): RendererResult {
  switch (renderer?.type) {
    case 'simple':
      return simpleRenderer(renderer as SimpleRenderer, geometry, context);
    case 'uniqueValue':
      return uniqueValueRenderer(renderer as UniqueValueRenderer, geometry, context);
    case 'classBreaks':
      return classBreaksRenderer(renderer as ClassBreaksRenderer, geometry, context);
    case undefined:
      context.migration.report.warn(
        'renderer',
        context.subject,
        'No renderer found; a default symbol was used.',
      );
      return fromSingleSymbol(fallbackSymbol(geometry), '');
    default:
      context.migration.report.unsupported(
        'renderer',
        context.subject,
        `Renderer type "${renderer?.type}" is not supported; a default symbol was used.`,
      );
      return fromSingleSymbol(fallbackSymbol(geometry), '');
  }
}

function symbolOrFallback(
  symbol: EsriSymbol | null | undefined,
  geometry: GeometryKind,
  context: SymbolContext,
): ConvertedSymbol {
  const converted = convertSymbol(symbol, geometry, context);
  return converted.parts.length > 0 || symbol ? converted : fallbackSymbol(geometry);
}

function partsToLayers(parts: LayerPart[], suffix = ''): StyleLayer[] {
  return parts.map((part) => ({
    id: `${part.role}${suffix}`,
    type: part.type,
    ...(Object.keys(part.paint).length > 0 ? { paint: part.paint } : {}),
    ...(Object.keys(part.layout).length > 0 ? { layout: part.layout } : {}),
  }));
}

function fromSingleSymbol(symbol: ConvertedSymbol, label: string): RendererResult {
  return {
    style: partsToLayers(symbol.parts),
    ...(symbol.legend ? { legend: { items: [{ label, symbol: symbol.legend }] } } : {}),
  };
}

// ---------------------------------------------------------------------------
// Simple renderer (+ visual variables)
// ---------------------------------------------------------------------------

function simpleRenderer(
  renderer: SimpleRenderer,
  geometry: GeometryKind,
  context: SymbolContext,
): RendererResult {
  const symbol = symbolOrFallback(renderer.symbol, geometry, context);
  const result = fromSingleSymbol(symbol, renderer.label ?? '');
  for (const variable of renderer.visualVariables ?? []) applyVisualVariable(result, variable, context);
  return result;
}

const COLOR_PROPERTIES = ['circle-color', 'fill-color', 'line-color'];

function applyVisualVariable(result: RendererResult, variable: VisualVariable, context: SymbolContext): void {
  if (!variable.field) {
    context.migration.report.warn(
      'renderer',
      context.subject,
      `The "${variable.type}" visual variable uses an Arcade expression and was ignored.`,
    );
    return;
  }
  const value = ['to-number', ['get', variable.field]];
  const input = variable.normalizationField
    ? ['/', value, ['to-number', ['get', variable.normalizationField]]]
    : value;
  const reportUnused = (): void =>
    context.migration.report.warn(
      'renderer',
      context.subject,
      `The "${variable.type}" visual variable is not supported for this symbol and was ignored.`,
    );
  // Interpolation needs strictly ascending inputs: a repeated value keeps its last stop.
  const stops = [...(variable.stops ?? [])]
    .sort((a, b) => a.value - b.value)
    .filter((stop, index, sorted) => sorted[index + 1]?.value !== stop.value);

  if (variable.type === 'colorInfo' && stops.length > 0) {
    const ramp = stops.flatMap((stop) => [stop.value, esriColorToCss(stop.color) ?? 'rgba(0, 0, 0, 0)']);
    const expression = stops.length === 1 ? ramp[1] : ['interpolate', ['linear'], input, ...ramp];
    let used = false;
    for (const layer of result.style) {
      for (const property of COLOR_PROPERTIES) {
        if (layer.paint?.[property] !== undefined && layer.id !== 'outline') {
          layer.paint[property] = expression;
          used = true;
        }
      }
    }
    if (!used) reportUnused();
    return;
  }

  if (
    variable.type === 'sizeInfo' &&
    typeof variable.minSize === 'number' &&
    typeof variable.maxSize === 'number'
  ) {
    const min = variable.minDataValue ?? 0;
    const max =
      variable.maxDataValue !== undefined && variable.maxDataValue > min ? variable.maxDataValue : min + 1;
    let used = false;
    for (const layer of result.style) {
      if (layer.type === 'circle' && layer.paint) {
        used = true;
        layer.paint['circle-radius'] = [
          'interpolate',
          ['linear'],
          input,
          min,
          pointsToPixels(variable.minSize) / 2,
          max,
          pointsToPixels(variable.maxSize) / 2,
        ];
      } else if (layer.type === 'line' && layer.id === 'line' && layer.paint) {
        used = true;
        layer.paint['line-width'] = [
          'interpolate',
          ['linear'],
          input,
          min,
          pointsToPixels(variable.minSize),
          max,
          pointsToPixels(variable.maxSize),
        ];
      }
    }
    if (!used) reportUnused();
    return;
  }

  if (variable.type === 'rotationInfo') {
    const rotation = variable.rotationType === 'arithmetic' ? ['-', 90, input] : input;
    for (const layer of result.style) {
      if (layer.type === 'symbol')
        layer.layout = { ...layer.layout, 'icon-rotate': rotation, 'icon-rotation-alignment': 'map' };
    }
    return;
  }

  context.migration.report.warn(
    'renderer',
    context.subject,
    `The "${variable.type}" visual variable is not supported.`,
  );
}

// ---------------------------------------------------------------------------
// Unique value renderer
// ---------------------------------------------------------------------------

function uniqueValueRenderer(
  renderer: UniqueValueRenderer,
  geometry: GeometryKind,
  context: SymbolContext,
): RendererResult {
  const fields = [renderer.field1, renderer.field2, renderer.field3].filter((field): field is string =>
    Boolean(field),
  );
  const infos = renderer.uniqueValueInfos ?? [];
  if (fields.length === 0 || infos.length === 0) {
    context.migration.report.warn(
      'renderer',
      context.subject,
      renderer.valueExpression
        ? 'Unique values based on an Arcade expression are not supported; the default symbol was used.'
        : 'Unique value renderer without fields or values; the default symbol was used.',
    );
    return fromSingleSymbol(
      symbolOrFallback(renderer.defaultSymbol ?? infos[0]?.symbol, geometry, context),
      renderer.defaultLabel ?? '',
    );
  }
  warnIgnoredVisualVariables(renderer.visualVariables, context);

  const delimiter = renderer.fieldDelimiter ?? ',';
  const input: Expression =
    fields.length === 1
      ? ['to-string', ['get', fields[0]]]
      : [
          'concat',
          ...fields.flatMap((field, index) => [
            ...(index > 0 ? [delimiter] : []),
            ['to-string', ['get', field]],
          ]),
        ];

  const seen = new Set<string>();
  const classes: StyleClass[] = [];
  const keys: string[] = [];
  for (const info of infos) {
    const key = String(info.value);
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
    classes.push({ label: info.label ?? key, symbol: symbolOrFallback(info.symbol, geometry, context) });
  }
  const defaultClass = renderer.defaultSymbol
    ? {
        label: renderer.defaultLabel ?? 'Other',
        symbol: symbolOrFallback(renderer.defaultSymbol, geometry, context),
      }
    : null;

  return {
    style: buildClassifiedLayers(classes, defaultClass, { type: 'match', input, keys }),
    legend: legendOf(classes, defaultClass, fields.join(delimiter)),
  };
}

// ---------------------------------------------------------------------------
// Class breaks renderer
// ---------------------------------------------------------------------------

function classBreaksRenderer(
  renderer: ClassBreaksRenderer,
  geometry: GeometryKind,
  context: SymbolContext,
): RendererResult {
  const infos = [...(renderer.classBreakInfos ?? [])].sort((a, b) => a.classMaxValue - b.classMaxValue);
  if (!renderer.field || infos.length === 0) {
    context.migration.report.warn(
      'renderer',
      context.subject,
      renderer.valueExpression
        ? 'Class breaks based on an Arcade expression are not supported; the default symbol was used.'
        : 'Class breaks renderer without field or breaks; the default symbol was used.',
    );
    return fromSingleSymbol(
      symbolOrFallback(renderer.defaultSymbol ?? infos[0]?.symbol, geometry, context),
      renderer.defaultLabel ?? '',
    );
  }
  warnIgnoredVisualVariables(renderer.visualVariables, context);

  let input: Expression = ['to-number', ['get', renderer.field]];
  if (renderer.normalizationType === 'esriNormalizeByField' && renderer.normalizationField) {
    input = ['/', input, ['to-number', ['get', renderer.normalizationField]]];
  } else if (renderer.normalizationType === 'esriNormalizeByLog') {
    input = ['log10', input];
  } else if (renderer.normalizationType && renderer.normalizationType !== 'esriNormalizeNone') {
    context.migration.report.warn(
      'renderer',
      context.subject,
      `Normalization "${renderer.normalizationType}" is not supported; raw values are classified.`,
    );
  }

  // Finite sentinels: infinities do not survive JSON serialization.
  const minValue = renderer.minValue ?? infos[0]?.classMinValue ?? -Number.MAX_VALUE;
  const lowerBounds = infos.map((_info, index) =>
    index === 0 ? minValue : (infos[index - 1]?.classMaxValue ?? minValue),
  );
  const classes = infos.map((info) => ({
    label: info.label ?? `≤ ${info.classMaxValue}`,
    symbol: symbolOrFallback(info.symbol, geometry, context),
  }));
  const defaultClass = renderer.defaultSymbol
    ? {
        label: renderer.defaultLabel ?? 'Other',
        symbol: symbolOrFallback(renderer.defaultSymbol, geometry, context),
      }
    : null;

  return {
    style: buildClassifiedLayers(classes, defaultClass, {
      type: 'step',
      input,
      field: renderer.field,
      lowerBounds,
      max: infos.at(-1)?.classMaxValue ?? Number.MAX_VALUE,
    }),
    legend: legendOf(classes, defaultClass, renderer.field),
  };
}

function warnIgnoredVisualVariables(variables: VisualVariable[] | undefined, context: SymbolContext): void {
  if (variables && variables.length > 0) {
    context.migration.report.warn(
      'renderer',
      context.subject,
      'Visual variables combined with classified renderers are not supported and were ignored.',
    );
  }
}

function legendOf(classes: StyleClass[], defaultClass: StyleClass | null, title: string): LegendInput {
  return {
    title,
    items: [...classes, ...(defaultClass ? [defaultClass] : [])].flatMap((styleClass) =>
      styleClass.symbol.legend ? [{ label: styleClass.label, symbol: styleClass.symbol.legend }] : [],
    ),
  };
}

// ---------------------------------------------------------------------------
// Classified layers
// ---------------------------------------------------------------------------

/** Smallest representable step above `value`, so class lower bounds are exclusive like in ArcGIS. */
function exclusive(value: number): number {
  return value + Math.max(Math.abs(value) * Number.EPSILON * 4, Number.MIN_VALUE);
}

function classFilter(selector: Selector, index: number): Expression {
  if (selector.type === 'match') return ['match', selector.input, [selector.keys[index]], true, false];
  const lower = selector.lowerBounds[index] ?? -Number.MAX_VALUE;
  const upper =
    index === selector.lowerBounds.length - 1
      ? selector.max
      : (selector.lowerBounds[index + 1] ?? selector.max);
  return [
    'all',
    ['!=', ['get', selector.field], null],
    [index === 0 ? '>=' : '>', selector.input, lower],
    ['<=', selector.input, upper],
  ];
}

function anyClassFilter(selector: Selector): Expression {
  if (selector.type === 'match') return ['match', selector.input, selector.keys, true, false];
  return [
    'all',
    ['!=', ['get', selector.field], null],
    ['>=', selector.input, selector.lowerBounds[0] ?? -Number.MAX_VALUE],
    ['<=', selector.input, selector.max],
  ];
}

/** Arrays (icon offsets) must be marked as literals inside an expression. */
function literal(value: unknown): unknown {
  return Array.isArray(value) ? ['literal', value] : value;
}

function selectExpression(
  selector: Selector,
  values: unknown[],
  fallbackValue: unknown,
  hasFallback: boolean,
): unknown {
  const outputs = values.map(literal);
  const fallback = literal(fallbackValue);
  if (selector.type === 'match') {
    return [
      'match',
      selector.input,
      ...selector.keys.flatMap((key, index) => [key, outputs[index]]),
      fallback,
    ];
  }
  // A step needs strictly ascending inputs. When two bounds are equal the class
  // between them is empty, so the next class takes its place. The first class
  // includes its lower bound: it is not empty when both are equal (0 - 0).
  const stops: unknown[] = [];
  let previous: number | undefined;
  selector.lowerBounds.slice(1).forEach((bound, index) => {
    if (previous !== undefined && bound <= previous) {
      if (stops.length > 0) stops[stops.length - 1] = outputs[index + 1];
      return;
    }
    previous = bound;
    stops.push(exclusive(bound), outputs[index + 1]);
  });
  const stepped = stops.length > 0 ? ['step', selector.input, outputs[0], ...stops] : outputs[0];
  // Values outside every class range use the default symbol.
  return hasFallback ? ['case', anyClassFilter(selector), stepped, fallback] : stepped;
}

/** A class with no outline gets an invisible one so classes can share one layer. */
function normalizeOutline(classes: StyleClass[]): StyleClass[] {
  const anyOutline = classes.some((styleClass) =>
    styleClass.symbol.parts.some((part) => part.role === 'outline'),
  );
  if (!anyOutline) return classes;
  return classes.map((styleClass) =>
    styleClass.symbol.parts.some((part) => part.role === 'outline')
      ? styleClass
      : {
          ...styleClass,
          symbol: {
            ...styleClass.symbol,
            parts: [
              ...styleClass.symbol.parts,
              {
                role: 'outline',
                type: 'line',
                paint: { 'line-color': 'rgba(0, 0, 0, 0)', 'line-width': 0 },
                layout: {},
              },
            ],
          },
        },
  );
}

function signature(styleClass: StyleClass): string {
  return styleClass.symbol.parts
    .map(
      (part) =>
        `${part.role}:${Object.keys(part.paint).sort().join(',')}|${Object.keys(part.layout).sort().join(',')}`,
    )
    .sort()
    .join(';');
}

/**
 * Builds style layers for classified renderers. When every class shares the
 * same layer structure, one layer per role with data-driven expressions is
 * produced; otherwise one set of filtered layers per class.
 */
function buildClassifiedLayers(
  classes: StyleClass[],
  defaultClass: StyleClass | null,
  selector: Selector,
): StyleLayer[] {
  const normalized = normalizeOutline([...classes, ...(defaultClass ? [defaultClass] : [])]);
  const regular = normalized.slice(0, classes.length);
  const fallback = defaultClass ? normalized.at(-1)! : null;

  const merged = mergeClasses(regular, fallback, selector);
  if (merged) return merged;

  const layers = regular.flatMap((styleClass, index) =>
    partsToLayers(styleClass.symbol.parts, `-${index}`).map((layer) => ({
      ...layer,
      filter: classFilter(selector, index),
    })),
  );
  if (fallback) {
    layers.push(
      ...partsToLayers(fallback.symbol.parts, '-default').map((layer) => ({
        ...layer,
        filter: ['!', anyClassFilter(selector)],
      })),
    );
  }
  return layers;
}

function mergeClasses(
  classes: StyleClass[],
  fallback: StyleClass | null,
  selector: Selector,
): StyleLayer[] | null {
  const all = [...classes, ...(fallback ? [fallback] : [])];
  const first = all[0];
  if (!first || all.some((styleClass) => signature(styleClass) !== signature(first))) return null;

  const layers: StyleLayer[] = [];
  for (const templatePart of first.symbol.parts) {
    const partsPerClass = classes.map((styleClass) =>
      styleClass.symbol.parts.find((part) => part.role === templatePart.role)!,
    );
    const fallbackPart = fallback?.symbol.parts.find((part) => part.role === templatePart.role);

    const mergeGroup = (group: 'paint' | 'layout'): Record<string, unknown> | null => {
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(templatePart[group])) {
        const values = partsPerClass.map((part) => part[group][key]);
        const fallbackValue = fallbackPart ? fallbackPart[group][key] : values[0];
        const allEqual = [...values, fallbackValue].every(
          (value) => JSON.stringify(value) === JSON.stringify(values[0]),
        );
        if (allEqual) {
          result[key] = values[0];
        } else if (NON_DATA_DRIVEN.has(key)) {
          return null;
        } else {
          result[key] = selectExpression(selector, values, fallbackValue, fallbackPart !== undefined);
        }
      }
      return result;
    };

    const paint = mergeGroup('paint');
    const layout = mergeGroup('layout');
    if (!paint || !layout) return null;
    layers.push({
      id: templatePart.role,
      type: templatePart.type,
      ...(fallback ? {} : { filter: anyClassFilter(selector) }),
      ...(Object.keys(paint).length > 0 ? { paint } : {}),
      ...(Object.keys(layout).length > 0 ? { layout } : {}),
    });
  }
  return layers;
}
