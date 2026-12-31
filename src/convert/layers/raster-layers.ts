import type { PopupInput } from '@ignaciofagian/gisbuilder-config';
import type { FeatureLayerInfo, MapServiceInfo, OperationalLayer } from '../../arcgis/types.ts';
import { expandWebTiledTemplate } from '../basemaps.ts';
import { isWebMercator } from '../geometry.ts';
import { convertPopup } from '../popups.ts';
import { baseLayerProps, layerTitle, resolveLayerUrl, serviceLegend } from './common.ts';
import type { LayerConverter, LayerConverterContext } from './types.ts';

async function mapServiceInfo(
  url: string,
  layer: OperationalLayer,
  context: LayerConverterContext,
): Promise<MapServiceInfo> {
  try {
    return await context.migration.client.getJson<MapServiceInfo>(url);
  } catch (error) {
    context.migration.reportRequestError(
      'layer',
      layerTitle(layer),
      url,
      error,
      'Defaults are assumed for the service.',
    );
    return {};
  }
}

async function requireUrl(
  layer: OperationalLayer,
  context: LayerConverterContext,
): Promise<string | undefined> {
  const url = await resolveLayerUrl(layer, context.migration, context.portalUrl);
  if (!url) context.migration.report.unsupported('layer', layerTitle(layer), 'The layer has no service URL.');
  return url?.replace(/\/+$/, '');
}

/** Dynamic map services are drawn with the `export` operation, which reprojects on the server. */
export const mapServiceLayerConverter: LayerConverter = async (layer, context) => {
  const url = await requireUrl(layer, context);
  if (!url) return [];
  const subject = layerTitle(layer);
  const info = await mapServiceInfo(url, layer, context);

  const sublayers = layer.visibleLayers
    ?.map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id >= 0);
  const layerDefs: Record<string, string> = {};
  const sublayerPopups: Record<string, PopupInput> = {};
  // Esri JSON drawingInfo passed through: the server renders it (export dynamicLayers).
  const sublayerDrawingInfo: Record<string, Record<string, unknown>> = {};

  for (const sublayer of layer.layers ?? []) {
    const id = String(sublayer.id);
    const expression = sublayer.layerDefinition?.definitionExpression;
    if (expression) layerDefs[id] = expression;
    const drawingInfo = sublayer.layerDefinition?.drawingInfo;
    if (drawingInfo) sublayerDrawingInfo[id] = drawingInfo as Record<string, unknown>;
    if (sublayer.popupInfo && !sublayer.disablePopup) {
      let fields: FeatureLayerInfo['fields'];
      try {
        fields = (await context.migration.client.getJson<FeatureLayerInfo>(`${url}/${id}`)).fields;
      } catch {
        fields = undefined;
      }
      const popup = convertPopup(
        sublayer.popupInfo,
        fields,
        context.migration,
        `${subject} / ${sublayer.name ?? id}`,
      );
      if (popup) sublayerPopups[id] = popup;
    }
  }

  const legend = await serviceLegend(url, sublayers, context.migration);
  return [
    {
      ...baseLayerProps(layer, context),
      source: {
        type: 'arcgis-map-image',
        url,
        // An empty list (`[-1]` in web maps) means that every sub-layer is turned off.
        ...(sublayers ? { sublayers } : {}),
        ...(Object.keys(layerDefs).length > 0 ? { layerDefs } : {}),
        ...(Object.keys(sublayerPopups).length > 0 ? { sublayerPopups } : {}),
        ...(Object.keys(sublayerDrawingInfo).length > 0 ? { sublayerDrawingInfo } : {}),
        identify: layer.disablePopup !== true,
      },
      ...(legend ? { legend } : {}),
      ...(info.copyrightText ? { attribution: info.copyrightText } : {}),
    },
  ];
};

/** Cached map services: tiles when cached in Web Mercator, otherwise dynamic export when allowed. */
export const tiledMapServiceLayerConverter: LayerConverter = async (layer, context) => {
  const url = await requireUrl(layer, context);
  if (!url) return [];
  const subject = layerTitle(layer);
  const info = await mapServiceInfo(url, layer, context);
  const legend = await serviceLegend(url, undefined, context.migration);
  const common = {
    ...baseLayerProps(layer, context),
    ...(legend ? { legend } : {}),
    ...(info.copyrightText ? { attribution: info.copyrightText } : {}),
  };

  if (isWebMercator(info.tileInfo?.spatialReference ?? info.spatialReference)) {
    return [
      {
        ...common,
        source: {
          type: 'raster-tiles',
          tiles: [`${url}/tile/{z}/{y}/{x}`],
          tileSize: info.tileInfo?.rows ?? 256,
        },
      },
    ];
  }
  if (info.capabilities?.includes('Map')) {
    context.migration.report.warn(
      'layer',
      subject,
      'The tile cache is not in Web Mercator; the layer is drawn dynamically instead (slower).',
    );
    return [{ ...common, source: { type: 'arcgis-map-image', url, identify: false } }];
  }
  context.migration.report.unsupported(
    'layer',
    subject,
    'The tile cache is not in Web Mercator and the service cannot draw dynamically.',
  );
  return [];
};

/** Image services are requested through `exportImage` per Web Mercator tile. */
export const imageServiceLayerConverter: LayerConverter = async (layer, context) => {
  const url = await requireUrl(layer, context);
  if (!url) return [];
  if ((layer as { renderingRule?: unknown }).renderingRule) {
    context.migration.report.warn(
      'layer',
      layerTitle(layer),
      'Rendering rules are not migrated; the service default is used.',
    );
  }
  const params = 'bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image';
  return [
    {
      ...baseLayerProps(layer, context),
      source: {
        type: 'raster-tiles',
        tiles: [`${url}/exportImage?${params}&bbox={bbox-epsg-3857}`],
        tileSize: 256,
      },
    },
  ];
};

export const vectorTileLayerConverter: LayerConverter = async (layer, context) => {
  const url = layer.url?.replace(/\/+$/, '');
  const styleUrl = layer.styleUrl ?? (url ? `${url}/resources/styles/root.json` : undefined);
  if (!styleUrl) {
    context.migration.report.unsupported('layer', layerTitle(layer), 'Vector tile layer without style URL.');
    return [];
  }
  return [{ ...baseLayerProps(layer, context), source: { type: 'vector-style', styleUrl } }];
};

export const wmsLayerConverter: LayerConverter = async (layer, context) => {
  const subject = layerTitle(layer);
  const names = (layer.visibleLayers?.map(String) ?? []).concat(
    layer.visibleLayers
      ? []
      : (layer.layers ?? []).flatMap((sublayer) => (sublayer.name ? [sublayer.name] : [])),
  );
  if (!layer.url || names.length === 0) {
    context.migration.report.unsupported('layer', subject, 'WMS layer without URL or layer names.');
    return [];
  }
  return [
    {
      ...baseLayerProps(layer, context),
      source: {
        type: 'wms',
        url: layer.url,
        layers: names,
        version: layer.version === '1.1.1' ? '1.1.1' : '1.3.0',
      },
      ...(layer.copyright ? { attribution: layer.copyright } : {}),
    },
  ];
};

export const webTiledLayerConverter: LayerConverter = async (layer, context) => {
  if (!layer.templateUrl) {
    context.migration.report.unsupported('layer', layerTitle(layer), 'Web tiled layer without template URL.');
    return [];
  }
  return [
    {
      ...baseLayerProps(layer, context),
      source: {
        type: 'raster-tiles',
        tiles: expandWebTiledTemplate(layer.templateUrl, layer.subDomains),
        tileSize: 256,
      },
      ...(layer.copyright ? { attribution: layer.copyright } : {}),
    },
  ];
};
