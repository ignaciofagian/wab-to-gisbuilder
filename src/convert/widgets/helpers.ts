import type {
  BuiltinWidgetConfigInput,
  BuiltinWidgetType,
  WidgetInstanceInput,
  WidgetPlacement,
} from '@ignaciofagian/gisbuilder-config';
import type { WabWidget } from '../../arcgis/types.ts';
import type { WidgetConverterContext } from './types.ts';

export type PlacementInput =
  | {
      type: 'map-control';
      position: Extract<WidgetPlacement, { type: 'map-control' }>['position'];
      order?: number;
    }
  | {
      type: 'map-button';
      position: Extract<WidgetPlacement, { type: 'map-button' }>['position'];
      order?: number;
      openOnStart?: boolean;
    }
  | { type: 'panel'; order?: number; openOnStart?: boolean }
  | { type: 'dock'; order?: number; openOnStart?: boolean }
  | { type: 'overlay' };

export function instance<T extends BuiltinWidgetType>(
  type: T,
  widget: WabWidget,
  context: WidgetConverterContext,
  placement: PlacementInput,
  config: BuiltinWidgetConfigInput<T>,
): WidgetInstanceInput {
  return {
    id: context.migration.uniqueId(widget.label ?? type, type),
    type,
    ...(widget.label ? { title: widget.label } : {}),
    placement,
    config: config as Record<string, unknown>,
  };
}

/** On-screen widgets become map controls; pool widgets become panels. */
export function defaultPlacement(widget: WabWidget, context: WidgetConverterContext): PlacementInput {
  return context.location === 'on-screen'
    ? { type: 'map-control', position: context.corner }
    : { type: 'panel', ...(widget.openAtStart ? { openOnStart: true } : {}) };
}

/** Widgets that only render in a panel. On screen, the widget conversion turns them into map buttons. */
export function panelPlacement(widget: WabWidget): PlacementInput {
  return { type: 'panel', ...(widget.openAtStart ? { openOnStart: true } : {}) };
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Maps a web map layer id (or a WAB `<mapServiceId>_<sublayer>` id) or a service URL to a converted layer. */
export function resolveLayerRef(
  layerId: string | undefined,
  url: string | undefined,
  context: WidgetConverterContext,
): { layerId: string; sublayer?: number } | undefined {
  if (layerId) {
    const direct = context.layerIdMap.get(layerId);
    if (direct) return { layerId: direct };
    const match = /^(.*)_(\d+)$/.exec(layerId);
    const parent = match?.[1] ? context.layerIdMap.get(match[1]) : undefined;
    const type = context.layers.find((layer) => layer.id === parent)?.source.type;
    if (parent && match?.[2] && type === 'arcgis-map-image')
      return { layerId: parent, sublayer: Number(match[2]) };
    // Feature collections are numbered too: `<id>_0` is their first layer.
    if (parent && match?.[2] === '0' && type === 'geojson') return { layerId: parent };
  }
  if (!url) return undefined;
  const target = url.replace(/\/+$/, '').toLowerCase();
  for (const layer of context.layers) {
    const source = layer.source as { type: string; url?: string };
    const layerUrl = source.url?.replace(/\/+$/, '').toLowerCase();
    if (!layerUrl) continue;
    if (layerUrl === target && source.type !== 'arcgis-map-image') return { layerId: layer.id };
    const sub = target.startsWith(`${layerUrl}/`) ? /^\/(\d+)$/.exec(target.slice(layerUrl.length)) : null;
    if (sub?.[1] && source.type === 'arcgis-map-image')
      return { layerId: layer.id, sublayer: Number(sub[1]) };
  }
  return undefined;
}
