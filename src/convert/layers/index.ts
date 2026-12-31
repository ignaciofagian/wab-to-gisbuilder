import type { LayerGroupInput, LayerInput } from '@ignaciofagian/gisbuilder-config';
import type { OperationalLayer } from '../../arcgis/types.ts';
import type { MigrationContext } from '../context.ts';
import { featureLayerConverter, geoJsonLayerConverter } from './feature-layer.ts';
import {
  imageServiceLayerConverter,
  mapServiceLayerConverter,
  tiledMapServiceLayerConverter,
  vectorTileLayerConverter,
  webTiledLayerConverter,
  wmsLayerConverter,
} from './raster-layers.ts';
import type { LayerConverter, LayerConverterContext } from './types.ts';
import { layerTitle } from './common.ts';

/** Converters keyed by web map `layerType`. Add entries to support more layer types. */
export const layerConverters: Record<string, LayerConverter> = {
  ArcGISFeatureLayer: featureLayerConverter,
  ArcGISMapServiceLayer: mapServiceLayerConverter,
  ArcGISTiledMapServiceLayer: tiledMapServiceLayerConverter,
  ArcGISImageServiceLayer: imageServiceLayerConverter,
  ArcGISTiledImageServiceLayer: tiledMapServiceLayerConverter,
  VectorTileLayer: vectorTileLayerConverter,
  WMS: wmsLayerConverter,
  WebTiledLayer: webTiledLayerConverter,
  GeoJSON: geoJsonLayerConverter,
  GroupLayer: async (layer, context) => {
    const groupId = context.migration.uniqueId(`group-${layerTitle(layer, 'group')}`);
    context.addGroup({
      id: groupId,
      title: layerTitle(layer, 'Group'),
      ...(context.groupId ? { parentId: context.groupId } : {}),
      ...(layer.visibility === false ? { visible: false } : {}),
    });
    return context.convertChildren(layer.layers ?? [], groupId);
  },
};

export interface OperationalLayersResult {
  layers: LayerInput[];
  groups: LayerGroupInput[];
  /** Web map layer id → id of the first converted layer (used to remap widget references). */
  layerIdMap: Map<string, string>;
}

/** Converts web map operational layers (bottom to top), recursing into group layers. */
export async function convertOperationalLayers(
  operationalLayers: readonly OperationalLayer[],
  migration: MigrationContext,
  portalUrl?: string,
): Promise<OperationalLayersResult> {
  const groups: LayerGroupInput[] = [];
  const layerIdMap = new Map<string, string>();

  const convertAll = async (layers: readonly OperationalLayer[], groupId?: string): Promise<LayerInput[]> => {
    const context: LayerConverterContext = {
      migration,
      ...(portalUrl ? { portalUrl } : {}),
      ...(groupId ? { groupId } : {}),
      addGroup: (group) => groups.push(group),
      convertChildren: (children, childGroupId) => convertAll(children, childGroupId),
    };
    // Layers are converted one at a time so generated ids follow the web map order.
    const results: LayerInput[] = [];
    for (const layer of layers) {
      // Feature collections in older web maps have no layerType.
      const layerType = layer.layerType ?? (layer.featureCollection ? 'ArcGISFeatureLayer' : undefined);
      const converter = layerType ? layerConverters[layerType] : undefined;
      if (!converter) {
        migration.report.unsupported(
          'layer',
          layerTitle(layer),
          `Layer type "${layer.layerType ?? 'unknown'}" is not supported yet.`,
        );
        continue;
      }
      try {
        const converted = await converter(layer, context);
        if (layer.id && converted[0]) layerIdMap.set(layer.id, converted[0].id);
        results.push(...converted);
      } catch (error) {
        migration.report.unsupported(
          'layer',
          layerTitle(layer),
          `Conversion failed: ${(error as Error).message}`,
        );
      }
    }
    return results;
  };

  const layers = await convertAll(operationalLayers);
  return { layers, groups, layerIdMap };
}
