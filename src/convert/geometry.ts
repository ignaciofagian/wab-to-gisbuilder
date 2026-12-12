import type { Bounds } from '@ignaciofagian/gisbuilder-config';
import proj4 from 'proj4';
import type { ArcGisClient } from '../arcgis/client.ts';
import type { Extent, SpatialReference } from '../arcgis/types.ts';

const WEB_MERCATOR_WKIDS = new Set([102100, 102113, 900913, 3857]);
const WGS84_WKIDS = new Set([4326]);
const EARTH_RADIUS = 6378137;
const MAX_LATITUDE = 85.0511;

/** Scale of ArcGIS level 0 (256 px tiles, 96 dpi). MapLibre zoom 0 uses 512 px tiles, i.e. one level less. */
const LEVEL_ZERO_SCALE = 591_657_527.591555;

export function wkidOf(spatialReference: SpatialReference | undefined): number | undefined {
  return spatialReference?.latestWkid ?? spatialReference?.wkid;
}

export function isWebMercator(spatialReference: SpatialReference | undefined): boolean {
  const wkid = wkidOf(spatialReference);
  return wkid === undefined || WEB_MERCATOR_WKIDS.has(wkid);
}

/** Converts an ArcGIS map scale denominator into a MapLibre zoom level. */
export function scaleToZoom(scale: number): number {
  const zoom = Math.log2(LEVEL_ZERO_SCALE / scale) - 1;
  return Math.round(Math.min(24, Math.max(0, zoom)) * 100) / 100;
}

/** ArcGIS minScale/maxScale (0 = no limit) to MapLibre min/max zoom. */
export function scaleRangeToZoom(
  minScale?: number,
  maxScale?: number,
): { minZoom?: number; maxZoom?: number } {
  return {
    ...(minScale && minScale > 0 ? { minZoom: scaleToZoom(minScale) } : {}),
    ...(maxScale && maxScale > 0 ? { maxZoom: scaleToZoom(maxScale) } : {}),
  };
}

export function webMercatorToLngLat(x: number, y: number): [number, number] {
  const lng = (x / EARTH_RADIUS) * (180 / Math.PI);
  const lat = (Math.PI / 2 - 2 * Math.atan(Math.exp(-y / EARTH_RADIUS))) * (180 / Math.PI);
  return [lng, lat];
}

function clampBounds([west, south, east, north]: Bounds): Bounds {
  const clampLng = (value: number): number => Math.min(180, Math.max(-180, value));
  const clampLat = (value: number): number => Math.min(MAX_LATITUDE, Math.max(-MAX_LATITUDE, value));
  return [clampLng(west), clampLat(south), clampLng(east), clampLat(north)].map(
    (value) => Math.round(value * 1e6) / 1e6,
  ) as Bounds;
}

/** Converts points between ArcGIS spatial references and WGS84. */
export class Projector {
  private readonly client: ArcGisClient;
  private readonly definitions = new Map<number, Promise<string | null>>();

  constructor(client: ArcGisClient) {
    this.client = client;
  }

  /** Returns a function projecting `[x, y]` to `[lng, lat]`, or null when the spatial reference is unknown. */
  async toLngLat(
    spatialReference: SpatialReference | undefined,
  ): Promise<((x: number, y: number) => [number, number]) | null> {
    const wkid = wkidOf(spatialReference);
    if (wkid === undefined || WEB_MERCATOR_WKIDS.has(wkid)) return webMercatorToLngLat;
    if (WGS84_WKIDS.has(wkid)) return (x, y) => [x, y];

    const definition = await this.definition(wkid);
    if (!definition) return null;
    const converter = proj4(definition, 'EPSG:4326');
    return (x, y) => converter.forward([x, y]) as [number, number];
  }

  async extentToBounds(extent: Extent | undefined, fallbackSr?: SpatialReference): Promise<Bounds | null> {
    if (!extent || ![extent.xmin, extent.ymin, extent.xmax, extent.ymax].every(Number.isFinite)) return null;
    const project = await this.toLngLat(extent.spatialReference ?? fallbackSr);
    if (!project) return null;
    const corners = [
      project(extent.xmin, extent.ymin),
      project(extent.xmax, extent.ymin),
      project(extent.xmin, extent.ymax),
      project(extent.xmax, extent.ymax),
    ];
    const lngs = corners.map(([lng]) => lng);
    const lats = corners.map(([, lat]) => lat);
    return clampBounds([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]);
  }

  /** Looks up a projection definition on epsg.io (spatial reference ids are public data). */
  private definition(wkid: number): Promise<string | null> {
    let pending = this.definitions.get(wkid);
    if (!pending) {
      pending = this.client
        .getText(`https://epsg.io/${wkid}.proj4`)
        .then((text) => (text.trim().startsWith('+proj') ? text.trim() : null))
        .catch(() => null);
      this.definitions.set(wkid, pending);
    }
    return pending;
  }
}
