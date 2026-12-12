import type { LayerInput, LegendInput } from '@ignaciofagian/gisbuilder-config';
import type { LegendResponse, OperationalLayer, PortalItem } from '../../arcgis/types.ts';
import type { MigrationContext } from '../context.ts';
import { scaleRangeToZoom } from '../geometry.ts';
import type { LayerConverterContext } from './types.ts';

export function layerTitle(layer: OperationalLayer, fallback = 'Layer'): string {
  return layer.title?.trim() || fallback;
}

/** Properties shared by every converted layer (visibility, opacity, scale range, group). */
export function baseLayerProps(
  layer: OperationalLayer,
  context: LayerConverterContext,
  service: { minScale?: number; maxScale?: number } = {},
): Pick<LayerInput, 'id' | 'title' | 'visible' | 'opacity' | 'minZoom' | 'maxZoom' | 'groupId' | 'listed'> {
  const title = layerTitle(layer);
  const transparency = layer.layerDefinition?.drawingInfo?.transparency ?? 0;
  const opacity = Math.min(1, Math.max(0, (layer.opacity ?? 1) * (1 - transparency / 100)));
  const zoom = scaleRangeToZoom(
    layer.minScale ?? layer.layerDefinition?.minScale ?? service.minScale,
    layer.maxScale ?? layer.layerDefinition?.maxScale ?? service.maxScale,
  );
  return {
    id: context.migration.uniqueId(title, 'layer'),
    title,
    visible: layer.visibility !== false,
    opacity: Math.round(opacity * 100) / 100,
    ...zoom,
    ...(context.groupId ? { groupId: context.groupId } : {}),
    ...(layer.listMode === 'hide' ? { listed: false } : {}),
  };
}

/** Resolves the service URL of a layer that only references a portal item. */
export async function resolveLayerUrl(
  layer: OperationalLayer,
  context: MigrationContext,
  portalUrl?: string,
): Promise<string | undefined> {
  if (layer.url) return layer.url;
  if (!layer.itemId || !portalUrl) return undefined;
  try {
    const item = await context.client.getJson<PortalItem>(
      `${portalUrl}/sharing/rest/content/items/${layer.itemId}`,
    );
    return item.url ?? undefined;
  } catch {
    return undefined;
  }
}

/** Builds a legend from a map service `legend` endpoint (swatches as data URIs). */
export async function serviceLegend(
  serviceUrl: string,
  sublayerIds: readonly number[] | undefined,
  context: MigrationContext,
): Promise<LegendInput | undefined> {
  try {
    const response = await context.client.getJson<LegendResponse>(`${serviceUrl.replace(/\/+$/, '')}/legend`);
    const layers = (response.layers ?? []).filter(
      (layer) => !sublayerIds || sublayerIds.includes(layer.layerId),
    );
    const items = layers.flatMap((layer) =>
      (layer.legend ?? []).flatMap((entry) => {
        if (!entry.imageData) return [];
        const label =
          layers.length > 1
            ? [layer.layerName, entry.label].filter(Boolean).join(': ')
            : entry.label || layer.layerName;
        return [
          {
            label,
            symbol: {
              type: 'image' as const,
              url: `data:${entry.contentType ?? 'image/png'};base64,${entry.imageData}`,
              ...(entry.width ? { width: entry.width } : {}),
              ...(entry.height ? { height: entry.height } : {}),
            },
          },
        ];
      }),
    );
    return items.length > 0 ? { items } : undefined;
  } catch {
    return undefined;
  }
}
