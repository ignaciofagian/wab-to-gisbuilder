import type { LayerInput, StyleLayer } from '@ignaciofagian/gisbuilder-config';
import type {
  DrawingInfo,
  FeatureLayerInfo,
  FieldInfo,
  OperationalLayer,
  PopupInfo,
  SpatialReference,
} from '../../arcgis/types.ts';
import { esriGeometryToGeoJson } from '../esri-geometry.ts';
import { convertLabels } from '../labels.ts';
import { convertPopup } from '../popups.ts';
import { convertRenderer } from '../renderers.ts';
import { geometryKindOf, geometryKindOfRenderer, type GeometryKind } from '../symbols.ts';
import { baseLayerProps, layerTitle, resolveLayerUrl } from './common.ts';
import type { LayerConverter, LayerConverterContext } from './types.ts';

/** Above this many features, layers load per visible extent instead of all at once. */
const BBOX_STRATEGY_THRESHOLD = 20_000;

interface Presentation {
  style: StyleLayer[];
  legend?: LayerInput['legend'];
  popup?: LayerInput['popup'];
}

function presentation(
  layer: OperationalLayer,
  geometry: GeometryKind,
  drawingInfo: DrawingInfo | undefined,
  popupInfo: PopupInfo | undefined,
  fields: FieldInfo[] | undefined,
  context: LayerConverterContext,
  baseUrl?: string,
): Presentation {
  const subject = layerTitle(layer);
  const { style, legend } = convertRenderer(drawingInfo?.renderer, geometry, {
    migration: context.migration,
    subject,
    ...(baseUrl ? { baseUrl } : {}),
  });
  if (style.length === 0) {
    context.migration.report.info(
      'renderer',
      subject,
      'The symbology is invisible (used for clicks, popups or search); a transparent, clickable style was used.',
    );
    style.push(...invisibleStyle(geometry));
  }
  const showLabels = layer.showLabels ?? drawingInfo?.showLabels ?? false;
  const labels = showLabels
    ? convertLabels(drawingInfo?.labelingInfo, geometry, context.migration, subject)
    : [];
  const popup = layer.disablePopup ? undefined : convertPopup(popupInfo, fields, context.migration, subject);
  return { style: [...style, ...labels], ...(legend ? { legend } : {}), ...(popup ? { popup } : {}) };
}

/** Transparent layers that keep features clickable when the original symbology draws nothing. */
function invisibleStyle(geometry: GeometryKind): StyleLayer[] {
  switch (geometry) {
    case 'polygon':
      return [{ id: 'hit-area', type: 'fill', paint: { 'fill-color': '#000000', 'fill-opacity': 0 } }];
    case 'line':
      return [
        {
          id: 'hit-area',
          type: 'line',
          paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': 8 },
        },
      ];
    default:
      return [
        {
          id: 'hit-area',
          type: 'circle',
          paint: { 'circle-color': '#000000', 'circle-opacity': 0, 'circle-radius': 8 },
        },
      ];
  }
}

async function featureCount(
  url: string,
  where: string,
  context: LayerConverterContext,
): Promise<number | undefined> {
  try {
    const result = await context.migration.client.getJson<{ count?: number }>(`${url}/query`, {
      where,
      returnCountOnly: true,
    });
    return result.count;
  } catch {
    return undefined;
  }
}

export const featureLayerConverter: LayerConverter = async (layer, context) => {
  if (layer.featureCollection) return featureCollectionConverter(layer, context);

  const subject = layerTitle(layer);
  const url = await resolveLayerUrl(layer, context.migration, context.portalUrl);
  if (!url) {
    context.migration.report.unsupported('layer', subject, 'The layer has no service URL.');
    return [];
  }
  const serviceUrl = url.replace(/\/+$/, '');

  let info: FeatureLayerInfo = {};
  try {
    info = await context.migration.client.getJson<FeatureLayerInfo>(serviceUrl);
  } catch (error) {
    context.migration.reportRequestError(
      'layer',
      subject,
      serviceUrl,
      error,
      'Symbology and fields come from the web map only.',
    );
  }

  if (info.type === 'Table') {
    context.migration.report.info('layer', subject, 'Non-spatial tables are not shown on the map.');
    return [];
  }
  // Web maps rarely store the geometry type: when the service cannot be read, the symbols tell it.
  const geometry =
    geometryKindOf(layer.layerDefinition?.geometryType ?? info.geometryType) ??
    geometryKindOfRenderer(layer.layerDefinition?.drawingInfo?.renderer);
  if (!geometry) {
    context.migration.report.unsupported('layer', subject, 'Unknown geometry type; the layer was skipped.');
    return [];
  }
  if (info.supportedQueryFormats && !/geojson/i.test(info.supportedQueryFormats)) {
    context.migration.report.warn(
      'layer',
      subject,
      'The service does not support GeoJSON queries (ArcGIS Server < 10.4); it may fail to load.',
    );
  }

  const where = layer.layerDefinition?.definitionExpression || '1=1';
  const count = await featureCount(serviceUrl, where, context);
  const loadStrategy = count !== undefined && count > BBOX_STRATEGY_THRESHOLD ? 'bbox' : 'all';
  if (loadStrategy === 'bbox') {
    context.migration.report.info('layer', subject, `${count} features: data is loaded per visible extent.`);
  }

  // Web maps may override only a part, such as the labels: the service provides the rest.
  const drawingInfo = { ...info.drawingInfo, ...layer.layerDefinition?.drawingInfo };
  return [
    {
      ...baseLayerProps(layer, context, info),
      source: { type: 'arcgis-feature', url: serviceUrl, where, loadStrategy },
      ...presentation(
        layer,
        geometry,
        drawingInfo,
        layer.popupInfo,
        layer.layerDefinition?.fields ?? info.fields,
        context,
        serviceUrl,
      ),
      ...(info.copyrightText ? { attribution: info.copyrightText } : {}),
    },
  ];
};

/** Feature collections embed their features in the web map; they become inline GeoJSON. */
const featureCollectionConverter: LayerConverter = async (layer, context) => {
  const results: LayerInput[] = [];
  const collectionLayers = layer.featureCollection?.layers ?? [];

  for (const [index, collectionLayer] of collectionLayers.entries()) {
    const featureSet = collectionLayer.featureSet;
    const geometry = geometryKindOf(
      featureSet?.geometryType ?? collectionLayer.layerDefinition?.geometryType,
    );
    const title = collectionLayers.length > 1 ? `${layerTitle(layer)} (${index + 1})` : layerTitle(layer);
    if (!featureSet?.features?.length) continue;
    if (!geometry) {
      context.migration.report.unsupported('layer', title, 'Unknown geometry type; the layer was skipped.');
      continue;
    }

    // Many web maps store the spatial reference in each geometry only.
    const spatialReference =
      featureSet.spatialReference ??
      (featureSet.features.find((feature) => feature.geometry?.spatialReference)?.geometry
        ?.spatialReference as SpatialReference | undefined) ??
      collectionLayer.layerDefinition?.spatialReference;
    const project = await context.migration.projector.toLngLat(spatialReference);
    if (!project) {
      context.migration.report.unsupported(
        'layer',
        title,
        'Features use an unknown spatial reference and were skipped.',
      );
      continue;
    }
    const features = featureSet.features.flatMap((feature) => {
      const converted = esriGeometryToGeoJson(feature.geometry, project);
      return converted
        ? [{ type: 'Feature', properties: feature.attributes ?? {}, geometry: converted }]
        : [];
    });

    const subLayer: OperationalLayer = {
      ...layer,
      title,
      layerDefinition: collectionLayer.layerDefinition ?? {},
    };
    results.push({
      ...baseLayerProps(subLayer, context),
      source: { type: 'geojson', data: { type: 'FeatureCollection', features } },
      ...presentation(
        subLayer,
        geometry,
        collectionLayer.layerDefinition?.drawingInfo,
        collectionLayer.popupInfo ?? layer.popupInfo,
        collectionLayer.layerDefinition?.fields,
        context,
      ),
    });
  }
  if (!collectionLayers.some((collectionLayer) => collectionLayer.featureSet?.features?.length))
    context.migration.report.info('layer', layerTitle(layer), 'The layer has no features; it was skipped.');
  return results;
};

/** `GeoJSON` layers added from a URL in newer web maps. */
export const geoJsonLayerConverter: LayerConverter = async (layer, context) => {
  const subject = layerTitle(layer);
  const geometry = geometryKindOf(layer.layerDefinition?.geometryType);
  if (!layer.url || !geometry) {
    context.migration.report.unsupported('layer', subject, 'GeoJSON layer without URL or geometry type.');
    return [];
  }
  return [
    {
      ...baseLayerProps(layer, context),
      source: { type: 'geojson', data: layer.url },
      ...presentation(
        layer,
        geometry,
        layer.layerDefinition?.drawingInfo,
        layer.popupInfo,
        layer.layerDefinition?.fields,
        context,
      ),
    },
  ];
};
