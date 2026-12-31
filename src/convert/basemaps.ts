import type { BasemapInput, LayerInput } from '@ignaciofagian/gisbuilder-config';
import type { MapServiceInfo, OperationalLayer, WebMap } from '../arcgis/types.ts';
import type { MigrationContext } from './context.ts';
import { isWebMercator, wkidOf } from './geometry.ts';

const ESRI_SERVICES = 'https://services.arcgisonline.com/ArcGIS/rest/services';

function esriRaster(id: string, title: string, service: string, attribution: string): BasemapInput {
  return {
    id,
    title,
    thumbnail: `${ESRI_SERVICES}/${service}/MapServer/tile/2/1/1`,
    source: {
      type: 'raster',
      tiles: [`${ESRI_SERVICES}/${service}/MapServer/tile/{z}/{y}/{x}`],
      attribution,
    },
  };
}

/** Basemaps that can be offered in the gallery in addition to the web map's own basemap. */
export const BASEMAP_PRESETS: Record<string, BasemapInput> = {
  'esri-topo': esriRaster('esri-topo', 'Topographic', 'World_Topo_Map', 'Esri, HERE, Garmin, USGS, NGA'),
  'esri-imagery': esriRaster(
    'esri-imagery',
    'Imagery',
    'World_Imagery',
    'Esri, Maxar, Earthstar Geographics',
  ),
  'esri-streets': esriRaster('esri-streets', 'Streets', 'World_Street_Map', 'Esri, HERE, Garmin, USGS'),
  'esri-gray': esriRaster(
    'esri-gray',
    'Light Gray Canvas',
    'Canvas/World_Light_Gray_Base',
    'Esri, HERE, Garmin',
  ),
  'esri-dark-gray': esriRaster(
    'esri-dark-gray',
    'Dark Gray Canvas',
    'Canvas/World_Dark_Gray_Base',
    'Esri, HERE, Garmin',
  ),
  'esri-oceans': esriRaster('esri-oceans', 'Oceans', 'Ocean/World_Ocean_Base', 'Esri, GEBCO, NOAA'),
  'esri-natgeo': esriRaster(
    'esri-natgeo',
    'National Geographic',
    'NatGeo_World_Map',
    'National Geographic, Esri',
  ),
  osm: {
    id: 'osm',
    title: 'OpenStreetMap',
    thumbnail: 'https://tile.openstreetmap.org/2/1/1.png',
    source: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
    },
  },
  'openfreemap-liberty': {
    id: 'openfreemap-liberty',
    title: 'Liberty (vector)',
    source: { type: 'style', url: 'https://tiles.openfreemap.org/styles/liberty' },
  },
};

export const DEFAULT_GALLERY_PRESETS = ['esri-topo', 'esri-imagery', 'esri-streets', 'esri-gray', 'osm'];

export interface BasemapResult {
  basemaps: BasemapInput[];
  activeBasemapId: string;
  /** Extra base layers that must be drawn below operational layers. */
  baseLayers: LayerInput[];
  /** Reference layers (e.g. labels) drawn on top of operational layers. */
  referenceLayers: LayerInput[];
}

function tileTemplate(serviceUrl: string): string {
  return `${serviceUrl.replace(/\/+$/, '')}/tile/{z}/{y}/{x}`;
}

/** Expands `{subDomain}`/`{level}`/`{col}`/`{row}` web tiled layer templates. */
export function expandWebTiledTemplate(template: string, subDomains: readonly string[] = []): string[] {
  const normalized = template
    .replace(/\{level\}/g, '{z}')
    .replace(/\{col\}/g, '{x}')
    .replace(/\{row\}/g, '{y}');
  if (!normalized.includes('{subDomain}')) return [normalized];
  const domains = subDomains.length > 0 ? subDomains : ['a', 'b', 'c'];
  return domains.map((domain) => normalized.replace(/\{subDomain\}/g, domain));
}

/** Converts one web map base layer into a raster/style source, or null when unsupported. */
export async function convertBaseLayerSource(
  layer: OperationalLayer,
  context: MigrationContext,
): Promise<BasemapInput['source'] | null> {
  const subject = layer.title ?? layer.layerType ?? 'Basemap layer';
  switch (layer.layerType) {
    case 'ArcGISTiledMapServiceLayer':
    case 'ArcGISTiledImageServiceLayer': {
      if (!layer.url) return null;
      try {
        const info = await context.client.getJson<MapServiceInfo>(layer.url);
        if (!isWebMercator(info.tileInfo?.spatialReference ?? info.spatialReference)) {
          context.report.unsupported(
            'basemap',
            subject,
            'The tile cache is not in Web Mercator, which MapLibre requires; a default basemap is used instead.',
          );
          return null;
        }
        return {
          type: 'raster',
          tiles: [tileTemplate(layer.url)],
          tileSize: info.tileInfo?.rows ?? 256,
          ...(info.copyrightText ? { attribution: info.copyrightText } : {}),
          // Caches may leave out the first levels, so the count of levels is not the last one.
          ...(info.tileInfo?.lods?.length
            ? { maxZoom: Math.min(24, Math.max(...info.tileInfo.lods.map((lod) => lod.level))) }
            : {}),
        };
      } catch (error) {
        context.reportRequestError('basemap', subject, layer.url, error, 'A Web Mercator cache is assumed.');
        return { type: 'raster', tiles: [tileTemplate(layer.url)], tileSize: 256 };
      }
    }
    case 'VectorTileLayer': {
      const styleUrl =
        layer.styleUrl ??
        (layer.url ? `${layer.url.replace(/\/+$/, '')}/resources/styles/root.json` : undefined);
      return styleUrl ? { type: 'style', url: styleUrl } : null;
    }
    case 'WebTiledLayer':
      return layer.templateUrl
        ? {
            type: 'raster',
            tiles: expandWebTiledTemplate(layer.templateUrl, layer.subDomains),
            tileSize: 256,
            ...(layer.copyright ? { attribution: layer.copyright } : {}),
          }
        : null;
    case 'OpenStreetMap':
      return BASEMAP_PRESETS.osm!.source;
    default:
      context.report.unsupported(
        'basemap',
        subject,
        `Basemap layer type "${layer.layerType}" is not supported.`,
      );
      return null;
  }
}

/**
 * Builds the basemap list: the web map's basemap first (active), then the
 * requested gallery presets. Additional base layers and reference layers are
 * returned as operational layers so they keep their drawing order.
 */
export async function convertBasemaps(
  webMap: WebMap,
  galleryPresets: readonly string[],
  context: MigrationContext,
): Promise<BasemapResult> {
  const baseMapLayers = webMap.baseMap?.baseMapLayers ?? [];
  const title = webMap.baseMap?.title ?? 'Basemap';
  const basemaps: BasemapInput[] = [];
  const baseLayers: LayerInput[] = [];
  const referenceLayers: LayerInput[] = [];

  if (!isWebMercator(webMap.spatialReference)) {
    const wkid = wkidOf(webMap.spatialReference);
    context.report.warn(
      'map',
      'Spatial reference',
      `The web map uses ${wkid ? `WKID ${wkid}` : 'a custom projection'}; MapLibre always displays Web Mercator.`,
    );
  }

  const converted: Array<{ layer: (typeof baseMapLayers)[number]; source: BasemapInput['source'] }> = [];
  for (const layer of baseMapLayers) {
    const source = await convertBaseLayerSource(layer, context);
    if (source) converted.push({ layer, source });
  }
  const bases = converted.filter(({ layer }) => !layer.isReference);
  // A vector style is the real basemap; rasters listed before it (hillshades) go beneath it.
  const styleIndex = bases.findIndex(({ source }) => source.type === 'style');
  const primaryIndex = styleIndex >= 0 ? styleIndex : 0;
  const primaryEntry = bases[primaryIndex];
  let primary: BasemapInput | null = null;
  if (primaryEntry) {
    const underlays =
      primaryEntry.source.type === 'style'
        ? bases.slice(0, primaryIndex).flatMap(({ layer, source }) =>
            source.type === 'raster'
              ? [
                  {
                    tiles: source.tiles,
                    tileSize: source.tileSize ?? 256,
                    ...(source.attribution ? { attribution: source.attribution } : {}),
                    ...(source.maxZoom !== undefined ? { maxZoom: source.maxZoom } : {}),
                    opacity: layer.opacity ?? 1,
                  },
                ]
              : [],
          )
        : [];
    primary = {
      id: context.uniqueId(`basemap-${title}`),
      title,
      source:
        primaryEntry.source.type === 'style' && underlays.length > 0
          ? { ...primaryEntry.source, underlays }
          : primaryEntry.source,
    };
  }

  const extras = [
    ...bases.filter((_, index) => index > primaryIndex || (styleIndex < 0 && index !== primaryIndex)),
    ...converted.filter(({ layer }) => layer.isReference),
  ];
  for (const { layer, source } of extras) {
    if (source.type !== 'raster') {
      context.report.warn(
        'basemap',
        layer.title ?? title,
        layer.isReference
          ? 'Vector reference layers (labels on top of the basemap) are not supported yet and were skipped.'
          : 'A second vector basemap layer is not supported and was skipped.',
      );
      continue;
    }
    const layerInput: LayerInput = {
      id: context.uniqueId(layer.title ?? (layer.isReference ? 'basemap-reference' : 'basemap-layer')),
      title: layer.title ?? (layer.isReference ? 'Basemap labels' : 'Basemap layer'),
      listed: false,
      opacity: layer.opacity ?? 1,
      visible: layer.visibility !== false,
      source: { type: 'raster-tiles', tiles: source.tiles, tileSize: source.tileSize ?? 256 },
      ...(source.attribution ? { attribution: source.attribution } : {}),
    };
    (layer.isReference ? referenceLayers : baseLayers).push(layerInput);
  }

  if (primary) basemaps.push(primary);
  else if (baseMapLayers.length > 0)
    context.report.warn(
      'basemap',
      title,
      'The web map basemap could not be migrated; a default basemap is used.',
    );

  const primaryUrl = primary?.source.type === 'raster' ? primary.source.tiles[0] : undefined;
  for (const presetId of galleryPresets) {
    const preset = BASEMAP_PRESETS[presetId];
    if (!preset) {
      context.report.warn('basemap', presetId, 'Unknown basemap preset; skipped.');
      continue;
    }
    // Skip presets that duplicate the web map's own basemap.
    if (preset.source.type === 'raster' && preset.source.tiles[0] === primaryUrl) continue;
    basemaps.push({ ...preset, id: context.uniqueId(preset.id) });
  }
  if (basemaps.length === 0) basemaps.push({ ...BASEMAP_PRESETS.osm!, id: context.uniqueId('osm') });

  return { basemaps, activeBasemapId: basemaps[0]!.id, baseLayers, referenceLayers };
}
