import type { StyleLayer } from '@ignaciofagian/gisbuilder-config';
import type { FieldFormat, LabelingInfo } from '../arcgis/types.ts';
import { esriColorToCss, pointsToPixels } from './color.ts';
import type { MigrationContext } from './context.ts';
import { scaleRangeToZoom } from './geometry.ts';
import type { GeometryKind } from './symbols.ts';

type Expression = unknown;

/** Number formats of the label's fields, keyed by lower-case field name. */
export type FieldFormats = ReadonlyMap<string, FieldFormat>;

const NO_FORMATS: FieldFormats = new Map();

/**
 * A field's value as label text. Numbers with a format are rounded to its
 * decimal places and, with `digitSeparator`, grouped by thousands in the
 * reader's locale (`number-format`); other values are shown as they are.
 */
export function fieldText(field: string, formats: FieldFormats = NO_FORMATS): Expression {
  const value = ['get', field];
  const format = formats.get(field.toLowerCase());
  if (!format || (format.places === undefined && format.digitSeparator !== true)) return ['to-string', value];
  const places = Math.min(20, Math.max(0, Math.floor(format.places ?? 0)));
  const scale = 10 ** places;
  const number =
    format.digitSeparator === true
      ? [
          'number-format',
          value,
          format.places === undefined ? {} : { 'min-fraction-digits': places, 'max-fraction-digits': places },
        ]
      : ['to-string', ['/', ['round', ['*', value, scale]], scale]];
  return ['case', ['==', ['typeof', value], 'number'], number, ['to-string', value]];
}

function fieldFormats(info: LabelingInfo): FieldFormats {
  return new Map(
    (info.fieldInfos ?? []).flatMap((fieldInfo) =>
      fieldInfo.fieldName && fieldInfo.format ? [[fieldInfo.fieldName.toLowerCase(), fieldInfo.format]] : [],
    ),
  );
}

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' };

function unescapeArcade(text: string): string {
  return text.replace(/\\(.)/g, (_, char: string) => ESCAPES[char] ?? char);
}

/**
 * Translates simple Arcade label expressions: `$feature.NAME`,
 * `$feature["NAME"]`, string literals, `TextFormatting.NewLine` and `+`
 * concatenation. Returns null for anything more complex.
 */
export function arcadeToExpression(arcade: string, formats: FieldFormats = NO_FORMATS): Expression | null {
  const tokens: Expression[] = [];
  const pattern =
    /\s*(?:\$feature\.([A-Za-z_][\w]*)|\$feature\[\s*["']([^"']+)["']\s*\]|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(TextFormatting\.NewLine))\s*(\+|$)/y;
  let index = 0;
  const source = arcade
    .trim()
    .replace(/;$/, '')
    .replace(/^return\s+/, '');
  pattern.lastIndex = 0;

  while (index < source.length) {
    pattern.lastIndex = index;
    const match = pattern.exec(source);
    if (!match) return null;
    const [whole, dotField, bracketField, doubleQuoted, singleQuoted, newLine] = match;
    if (dotField ?? bracketField) tokens.push(fieldText((dotField ?? bracketField)!, formats));
    else if (doubleQuoted !== undefined) tokens.push(unescapeArcade(doubleQuoted));
    else if (singleQuoted !== undefined) tokens.push(unescapeArcade(singleQuoted));
    else if (newLine) tokens.push('\n');
    index += whole.length;
    if (whole.length === 0) return null;
  }
  if (tokens.length === 0) return null;
  return tokens.length === 1 ? tokens[0] : ['concat', ...tokens];
}

/** Translates `[FIELD]` (legacy labelExpression) or `{FIELD}` (value template) strings. */
export function templateToExpression(
  template: string,
  open: '[' | '{',
  formats: FieldFormats = NO_FORMATS,
): Expression | null {
  if (open === '[' && /[&"+]|\bCONCAT\b/i.test(template)) {
    const joined = legacyConcatenation(template, formats);
    if (joined || /[&"]|\bCONCAT\b/i.test(template)) return joined;
  }
  const close = open === '[' ? ']' : '}';
  const escapedOpen = `\\${open}`;
  const escapedClose = `\\${close}`;
  const pattern = new RegExp(`${escapedOpen}([^${escapedOpen}${escapedClose}]+)${escapedClose}`, 'g');
  const parts: Expression[] = [];
  let lastIndex = 0;
  for (const match of template.matchAll(pattern)) {
    if (match.index > lastIndex) parts.push(template.slice(lastIndex, match.index));
    parts.push(fieldText(match[1]!.trim(), formats));
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < template.length) parts.push(template.slice(lastIndex));
  if (parts.length === 0 || parts.every((part) => typeof part === 'string')) return null;
  return parts.length === 1 ? parts[0] : ['concat', ...parts];
}

/**
 * A legacy label expression joining fields, quoted text and line breaks with
 * `CONCAT` (ArcGIS REST), `&` or `+` (VBScript, JScript), e.g.
 * `[NAME] & " (" & [POP] & ")"`. Null for anything else.
 */
function legacyConcatenation(expression: string, formats: FieldFormats): Expression | null {
  const token = /\s*(?:\[([^[\]]+)\]|"((?:[^"]|"")*)"|(NEWLINE|vbNewLine|vbCrLf|vbLf)\b)\s*/iy;
  const operator = /[&+]|CONCAT\b/iy;
  const parts: Expression[] = [];
  let index = 0;
  for (;;) {
    token.lastIndex = index;
    const match = token.exec(expression);
    if (!match) return null;
    if (match[1] !== undefined) parts.push(fieldText(match[1].trim(), formats));
    else parts.push(match[3] ? '\n' : match[2]!.replaceAll('""', '"'));
    index = token.lastIndex;
    if (index === expression.length) break;
    operator.lastIndex = index;
    if (!operator.exec(expression)) return null;
    index = operator.lastIndex;
  }
  if (parts.every((part) => typeof part === 'string')) return null;
  return parts.length === 1 ? parts[0]! : ['concat', ...parts];
}

function labelText(info: LabelingInfo): Expression | null {
  const formats = fieldFormats(info);
  if (info.labelExpressionInfo?.expression)
    return arcadeToExpression(info.labelExpressionInfo.expression, formats);
  if (info.labelExpressionInfo?.value)
    return templateToExpression(info.labelExpressionInfo.value, '{', formats);
  if (info.labelExpression) return templateToExpression(info.labelExpression, '[', formats);
  return null;
}

const POINT_PLACEMENTS: Record<string, { anchor: string; offset: [number, number] }> = {
  esriServerPointLabelPlacementAboveCenter: { anchor: 'bottom', offset: [0, -0.6] },
  esriServerPointLabelPlacementBelowCenter: { anchor: 'top', offset: [0, 0.6] },
  esriServerPointLabelPlacementCenterCenter: { anchor: 'center', offset: [0, 0] },
  esriServerPointLabelPlacementAboveLeft: { anchor: 'bottom-right', offset: [-0.4, -0.4] },
  esriServerPointLabelPlacementAboveRight: { anchor: 'bottom-left', offset: [0.4, -0.4] },
  esriServerPointLabelPlacementBelowLeft: { anchor: 'top-right', offset: [-0.4, 0.4] },
  esriServerPointLabelPlacementBelowRight: { anchor: 'top-left', offset: [0.4, 0.4] },
  esriServerPointLabelPlacementCenterLeft: { anchor: 'right', offset: [-0.6, 0] },
  esriServerPointLabelPlacementCenterRight: { anchor: 'left', offset: [0.6, 0] },
};

function fontStack(weight: string | undefined, style: string | undefined): string[] {
  if (weight === 'bold' || weight === 'bolder') return ['Noto Sans Bold'];
  if (style === 'italic' || style === 'oblique') return ['Noto Sans Italic'];
  return ['Noto Sans Regular'];
}

/** Builds symbol layers for a layer's labeling info. */
export function convertLabels(
  labelingInfo: LabelingInfo[] | null | undefined,
  geometry: GeometryKind,
  context: MigrationContext,
  subject: string,
): StyleLayer[] {
  const layers: StyleLayer[] = [];
  (labelingInfo ?? []).forEach((info, index) => {
    const text = labelText(info);
    if (text === null) {
      context.report.warn(
        'label',
        subject,
        'A label class uses an expression that could not be translated; it was skipped.',
      );
      return;
    }
    if (info.where) {
      context.report.warn(
        'label',
        subject,
        `The label class filter "${info.where}" is not supported; labels apply to all features.`,
      );
    }

    const symbol = info.symbol;
    const placement = info.labelPlacement ? POINT_PLACEMENTS[info.labelPlacement] : undefined;
    const isLinePlacement = geometry === 'line' && (info.labelPlacement ?? '').includes('Line');
    const { minZoom, maxZoom } = scaleRangeToZoom(info.minScale, info.maxScale);

    layers.push({
      id: `label-${index}`,
      type: 'symbol',
      ...(minZoom !== undefined ? { minzoom: minZoom } : {}),
      ...(maxZoom !== undefined ? { maxzoom: maxZoom } : {}),
      layout: {
        'text-field': text,
        'text-font': fontStack(symbol?.font?.weight, symbol?.font?.style),
        'text-size': pointsToPixels(symbol?.font?.size, 13),
        ...(isLinePlacement ? { 'symbol-placement': 'line' } : {}),
        ...(geometry === 'point' && placement
          ? { 'text-anchor': placement.anchor, 'text-offset': placement.offset }
          : {}),
        'text-max-width': 10,
      },
      paint: {
        'text-color': esriColorToCss(symbol?.color) ?? '#1f2937',
        ...(symbol?.haloColor && symbol.haloSize
          ? {
              'text-halo-color': esriColorToCss(symbol.haloColor) ?? '#ffffff',
              'text-halo-width': pointsToPixels(symbol.haloSize),
            }
          : {}),
      },
    });
  });
  return layers;
}
