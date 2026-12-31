import type { LegendSymbolInput } from '@ignaciofagian/gisbuilder-config';
import type {
  ClassBreaksRenderer,
  EsriSymbol,
  PictureFillSymbol,
  PictureMarkerSymbol,
  Renderer,
  SimpleFillSymbol,
  SimpleLineSymbol,
  SimpleMarkerSymbol,
  SimpleRenderer,
  UniqueValueRenderer,
} from '../arcgis/types.ts';
import { esriColorToCss, pointsToPixels } from './color.ts';
import type { MigrationContext } from './context.ts';
import { svgDataUri } from './images.ts';

export type GeometryKind = 'point' | 'line' | 'polygon';

export type PartRole = 'circle' | 'icon' | 'line' | 'fill' | 'outline';

/** One MapLibre style layer slot produced by a symbol. */
export interface LayerPart {
  role: PartRole;
  type: 'circle' | 'symbol' | 'line' | 'fill';
  paint: Record<string, unknown>;
  layout: Record<string, unknown>;
}

export interface ConvertedSymbol {
  parts: LayerPart[];
  legend: LegendSymbolInput | null;
}

export interface SymbolContext {
  migration: MigrationContext;
  /** Used to report problems. */
  subject: string;
  /** Base URL to resolve relative picture symbol URLs (the layer URL). */
  baseUrl?: string;
}

const TRANSPARENT = 'rgba(0, 0, 0, 0)';
/** Images are rasterized at twice their size so they stay sharp on high-DPI screens. */
const IMAGE_PIXEL_RATIO = 2;

export function geometryKindOf(esriGeometryType: string | undefined): GeometryKind | null {
  switch (esriGeometryType) {
    case 'esriGeometryPoint':
    case 'esriGeometryMultipoint':
      return 'point';
    case 'esriGeometryPolyline':
      return 'line';
    case 'esriGeometryPolygon':
    case 'esriGeometryEnvelope':
      return 'polygon';
    default:
      return null;
  }
}

/** Geometry a renderer draws, from its symbols. Null when they do not tell. */
export function geometryKindOfRenderer(renderer: Renderer | undefined): GeometryKind | null {
  if (!renderer) return null;
  const { symbol, defaultSymbol, uniqueValueInfos, classBreakInfos } = renderer as Partial<SimpleRenderer> &
    Pick<UniqueValueRenderer, 'defaultSymbol' | 'uniqueValueInfos'> &
    Pick<ClassBreaksRenderer, 'classBreakInfos'>;
  const symbols = [
    symbol,
    ...(uniqueValueInfos ?? []).map((info) => info.symbol),
    ...(classBreakInfos ?? []).map((info) => info.symbol),
    defaultSymbol,
  ];
  for (const candidate of symbols) {
    switch (candidate?.type) {
      case 'esriSMS':
      case 'esriPMS':
        return 'point';
      case 'esriSLS':
        return 'line';
      case 'esriSFS':
      case 'esriPFS':
        return 'polygon';
    }
  }
  return null;
}

/** Style used when a symbol cannot be converted. */
export function fallbackSymbol(geometry: GeometryKind): ConvertedSymbol {
  const color = '#7c8aa5';
  if (geometry === 'point') {
    return {
      parts: [
        {
          role: 'circle',
          type: 'circle',
          paint: {
            'circle-color': color,
            'circle-radius': 5,
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 1,
          },
          layout: {},
        },
      ],
      legend: { type: 'circle', color, radius: 5, outlineColor: '#ffffff', outlineWidth: 1 },
    };
  }
  if (geometry === 'line') {
    return {
      parts: [{ role: 'line', type: 'line', paint: { 'line-color': color, 'line-width': 2 }, layout: {} }],
      legend: { type: 'line', color, width: 2 },
    };
  }
  return {
    parts: [
      { role: 'fill', type: 'fill', paint: { 'fill-color': 'rgba(124, 138, 165, 0.4)' }, layout: {} },
      { role: 'outline', type: 'line', paint: { 'line-color': color, 'line-width': 1 }, layout: {} },
    ],
    legend: { type: 'fill', color: 'rgba(124, 138, 165, 0.4)', outlineColor: color, outlineWidth: 1 },
  };
}

export function convertSymbol(
  symbol: EsriSymbol | null | undefined,
  geometry: GeometryKind,
  context: SymbolContext,
): ConvertedSymbol {
  if (!symbol) return { parts: [], legend: null };

  switch (symbol.type) {
    case 'esriSMS':
      if (geometry === 'point') return simpleMarker(symbol as SimpleMarkerSymbol, context);
      break;
    case 'esriPMS':
      if (geometry === 'point') return pictureMarker(symbol as PictureMarkerSymbol, context);
      break;
    case 'esriSLS':
      if (geometry === 'line') return simpleLine(symbol as SimpleLineSymbol);
      break;
    case 'esriSFS':
      if (geometry === 'polygon') return simpleFill(symbol as SimpleFillSymbol, context);
      break;
    case 'esriPFS':
      if (geometry === 'polygon') return pictureFill(symbol as PictureFillSymbol, context);
      break;
    default:
      context.migration.report.warn(
        'renderer',
        context.subject,
        `Symbol type "${symbol.type}" is not supported (CIM symbols included); a default symbol was used.`,
      );
      return fallbackSymbol(geometry);
  }

  context.migration.report.warn(
    'renderer',
    context.subject,
    `Symbol type "${symbol.type}" does not match ${geometry} geometries; a default symbol was used.`,
  );
  return fallbackSymbol(geometry);
}

// ---------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------

function simpleMarker(symbol: SimpleMarkerSymbol, context: SymbolContext): ConvertedSymbol {
  const size = pointsToPixels(symbol.size, 8);
  const fill = esriColorToCss(symbol.color);
  const outlineColor = esriColorToCss(symbol.outline?.color);
  const outlineWidth = outlineColor ? pointsToPixels(symbol.outline?.width, 0) : 0;
  const offset = offsetOf(symbol);
  const style = symbol.style ?? 'esriSMSCircle';

  if (style === 'esriSMSCircle') {
    return {
      parts: [
        {
          role: 'circle',
          type: 'circle',
          paint: {
            'circle-color': fill ?? TRANSPARENT,
            'circle-radius': size / 2,
            'circle-stroke-color': outlineColor ?? TRANSPARENT,
            'circle-stroke-width': outlineWidth,
            ...(offset ? { 'circle-translate': offset } : {}),
          },
          layout: {},
        },
      ],
      legend: {
        type: 'circle',
        color: fill ?? TRANSPARENT,
        radius: size / 2,
        ...(outlineColor ? { outlineColor, outlineWidth } : {}),
      },
    };
  }

  const svg = markerSvg(style, size, fill, outlineColor, outlineWidth);
  if (!svg) {
    context.migration.report.warn(
      'renderer',
      context.subject,
      `Marker style "${style}" was drawn as a circle.`,
    );
    return simpleMarker({ ...symbol, style: 'esriSMSCircle' }, context);
  }
  const url = svgDataUri(svg.markup);
  return iconSymbol(context, url, svg.size, svg.size, symbol.angle, offset);
}

function offsetOf(symbol: { xoffset?: number; yoffset?: number }): [number, number] | null {
  const x = pointsToPixels(symbol.xoffset, 0);
  const y = pointsToPixels(symbol.yoffset, 0);
  // ArcGIS y offsets point up; MapLibre's point down.
  return x !== 0 || y !== 0 ? [x, -y] : null;
}

function iconSymbol(
  context: SymbolContext,
  url: string,
  width: number,
  height: number,
  angle: number | undefined,
  offset: [number, number] | null,
): ConvertedSymbol {
  const imageId = context.migration.images.add(url, {
    width: Math.max(1, Math.round(width * IMAGE_PIXEL_RATIO)),
    height: Math.max(1, Math.round(height * IMAGE_PIXEL_RATIO)),
    pixelRatio: IMAGE_PIXEL_RATIO,
  });
  return {
    parts: [
      {
        role: 'icon',
        type: 'symbol',
        paint: {},
        layout: {
          'icon-image': imageId,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          // ArcGIS angles are counter-clockwise; MapLibre rotates clockwise.
          ...(angle ? { 'icon-rotate': -angle } : {}),
          ...(offset ? { 'icon-offset': offset } : {}),
        },
      },
    ],
    legend: { type: 'image', url, width, height },
  };
}

function markerSvg(
  style: string,
  size: number,
  fill: string | null,
  stroke: string | null,
  strokeWidth: number,
): { markup: string; size: number } | null {
  const half = size / 2;
  const canvas = size + strokeWidth * 2;
  const center = canvas / 2;
  const points = (coordinates: Array<[number, number]>): string =>
    coordinates.map(([x, y]) => `${center + x},${center + y}`).join(' ');

  let shape: string;
  switch (style) {
    case 'esriSMSSquare':
      shape = `<rect x="${center - half}" y="${center - half}" width="${size}" height="${size}"/>`;
      break;
    case 'esriSMSDiamond':
      shape = `<polygon points="${points([
        [0, -half],
        [half, 0],
        [0, half],
        [-half, 0],
      ])}"/>`;
      break;
    case 'esriSMSTriangle':
      shape = `<polygon points="${points([
        [0, -half],
        [half, half],
        [-half, half],
      ])}"/>`;
      break;
    case 'esriSMSCross':
      shape = `<path d="M${center} ${center - half}V${center + half}M${center - half} ${center}H${center + half}"/>`;
      break;
    case 'esriSMSX':
      shape = `<path d="M${center - half} ${center - half}L${center + half} ${center + half}M${center + half} ${center - half}L${center - half} ${center + half}"/>`;
      break;
    default:
      return null;
  }

  const isLineShape = style === 'esriSMSCross' || style === 'esriSMSX';
  // Cross and X have no area: draw them with the fill color as stroke when there is no outline.
  const strokeColor = isLineShape ? (stroke ?? fill ?? '#000') : (stroke ?? 'none');
  const effectiveStroke = isLineShape ? Math.max(strokeWidth, 1.5) : strokeWidth;
  const markup =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">` +
    `<g fill="${isLineShape ? 'none' : (fill ?? 'none')}" stroke="${strokeColor}" stroke-width="${effectiveStroke}">${shape}</g></svg>`;
  return { markup, size: canvas };
}

function pictureUrl(
  symbol: { imageData?: string; contentType?: string; url?: string },
  context: SymbolContext,
): string | null {
  if (symbol.imageData) return `data:${symbol.contentType ?? 'image/png'};base64,${symbol.imageData}`;
  if (!symbol.url) return null;
  if (/^(https?:|data:)/.test(symbol.url)) return symbol.url;
  return context.baseUrl ? `${context.baseUrl.replace(/\/+$/, '')}/images/${symbol.url}` : null;
}

function pictureMarker(symbol: PictureMarkerSymbol, context: SymbolContext): ConvertedSymbol {
  const url = pictureUrl(symbol, context);
  if (!url) {
    context.migration.report.warn(
      'renderer',
      context.subject,
      'A picture marker has no image; a default symbol was used.',
    );
    return fallbackSymbol('point');
  }
  return iconSymbol(
    context,
    url,
    pointsToPixels(symbol.width, 16),
    pointsToPixels(symbol.height, 16),
    symbol.angle,
    offsetOf(symbol),
  );
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

/** Dash patterns in multiples of the line width, as MapLibre expects. */
const DASH_PATTERNS: Record<string, number[]> = {
  esriSLSDash: [4, 3],
  esriSLSDot: [1, 3],
  esriSLSDashDot: [4, 3, 1, 3],
  esriSLSDashDotDot: [4, 3, 1, 3, 1, 3],
  esriSLSShortDash: [2, 2],
  esriSLSShortDot: [1, 1],
  esriSLSShortDashDot: [2, 2, 1, 2],
  esriSLSShortDashDotDot: [2, 2, 1, 2, 1, 2],
  esriSLSLongDash: [8, 3],
  esriSLSLongDashDot: [8, 3, 1, 3],
};

function lineStyle(
  symbol: SimpleLineSymbol | null | undefined,
): { paint: Record<string, unknown>; color: string; width: number; dash?: number[] } | null {
  if (!symbol || symbol.style === 'esriSLSNull') return null;
  const color = esriColorToCss(symbol.color);
  const width = pointsToPixels(symbol.width, 1);
  if (!color || width <= 0) return null;
  const dash = symbol.style ? DASH_PATTERNS[symbol.style] : undefined;
  return {
    paint: { 'line-color': color, 'line-width': width, ...(dash ? { 'line-dasharray': dash } : {}) },
    color,
    width,
    ...(dash ? { dash } : {}),
  };
}

function simpleLine(symbol: SimpleLineSymbol): ConvertedSymbol {
  const style = lineStyle(symbol);
  if (!style) return { parts: [], legend: null };
  return {
    parts: [
      {
        role: 'line',
        type: 'line',
        paint: style.paint,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      },
    ],
    legend: {
      type: 'line',
      color: style.color,
      width: style.width,
      ...(style.dash ? { dashArray: style.dash } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Fills
// ---------------------------------------------------------------------------

function outlinePart(outline: SimpleLineSymbol | null | undefined): {
  part: LayerPart | null;
  color?: string;
  width?: number;
} {
  const style = lineStyle(outline);
  if (!style) return { part: null };
  return {
    part: { role: 'outline', type: 'line', paint: style.paint, layout: { 'line-join': 'round' } },
    color: style.color,
    width: style.width,
  };
}

const HATCH_PATHS: Record<string, string> = {
  esriSFSHorizontal: 'M0 8H16',
  esriSFSVertical: 'M8 0V16',
  esriSFSForwardDiagonal: 'M-4 12L4 20M0 0L16 16M12 -4L20 4',
  esriSFSBackwardDiagonal: 'M-4 4L4 -4M0 16L16 0M12 20L20 12',
  esriSFSCross: 'M0 8H16M8 0V16',
  esriSFSDiagonalCross: 'M0 0L16 16M16 0L0 16',
};

function simpleFill(symbol: SimpleFillSymbol, context: SymbolContext): ConvertedSymbol {
  const color = esriColorToCss(symbol.color);
  const outline = outlinePart(symbol.outline);
  const style = symbol.style ?? 'esriSFSSolid';
  const parts: LayerPart[] = [];
  let legendColor = TRANSPARENT;

  if (style === 'esriSFSSolid' && color) {
    parts.push({ role: 'fill', type: 'fill', paint: { 'fill-color': color }, layout: {} });
    legendColor = color;
  } else if (HATCH_PATHS[style] && color) {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">` +
      `<path d="${HATCH_PATHS[style]}" stroke="${color}" stroke-width="1.5" fill="none"/></svg>`;
    const imageId = context.migration.images.add(svgDataUri(svg), {
      width: 32,
      height: 32,
      pixelRatio: IMAGE_PIXEL_RATIO,
    });
    parts.push({ role: 'fill', type: 'fill', paint: { 'fill-pattern': imageId }, layout: {} });
    legendColor = color;
  } else if (style !== 'esriSFSNull' && style !== 'esriSFSSolid') {
    context.migration.report.warn(
      'renderer',
      context.subject,
      `Fill style "${style}" is not supported; drawn as solid.`,
    );
    if (color) parts.push({ role: 'fill', type: 'fill', paint: { 'fill-color': color }, layout: {} });
  }

  if (outline.part) parts.push(outline.part);
  return {
    parts,
    legend: {
      type: 'fill',
      color: legendColor,
      ...(outline.color ? { outlineColor: outline.color, outlineWidth: outline.width } : {}),
    },
  };
}

function pictureFill(symbol: PictureFillSymbol, context: SymbolContext): ConvertedSymbol {
  const url = pictureUrl(symbol, context);
  const outline = outlinePart(symbol.outline);
  const parts: LayerPart[] = [];
  if (url) {
    const width = pointsToPixels(symbol.width, 16);
    const height = pointsToPixels(symbol.height, 16);
    const imageId = context.migration.images.add(url, {
      width: Math.round(width * IMAGE_PIXEL_RATIO),
      height: Math.round(height * IMAGE_PIXEL_RATIO),
      pixelRatio: IMAGE_PIXEL_RATIO,
    });
    parts.push({ role: 'fill', type: 'fill', paint: { 'fill-pattern': imageId }, layout: {} });
  }
  if (outline.part) parts.push(outline.part);
  return {
    parts,
    legend: url ? { type: 'image', url, width: 20, height: 20 } : { type: 'fill', color: TRANSPARENT },
  };
}
