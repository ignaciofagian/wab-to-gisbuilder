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
  return spatialReference?.latestWkid || spatialReference?.wkid || undefined;
}

export function isWebMercator(spatialReference: SpatialReference | undefined): boolean {
  const wkid = wkidOf(spatialReference);
  if (wkid !== undefined) return WEB_MERCATOR_WKIDS.has(wkid);
  // Custom projections have no id, only their definition.
  return !spatialReference?.wkt || /Mercator_Auxiliary_Sphere|Pseudo-Mercator/i.test(spatialReference.wkt);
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

/**
 * Limits latitudes to what the map can show. Longitudes past the antimeridian
 * are kept, around a center between -180 and 180: maps saved after panning
 * across it have extents that reach or lie beyond 180 degrees.
 */
function normalizeBounds([west, south, east, north]: Bounds): Bounds {
  const world = east - west >= 360;
  const shift = 360 * Math.floor(((west + east) / 2 + 180) / 360);
  const clampLat = (value: number): number => Math.min(MAX_LATITUDE, Math.max(-MAX_LATITUDE, value));
  return [world ? -180 : west - shift, clampLat(south), world ? 180 : east - shift, clampLat(north)].map(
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
    if (isWebMercator(spatialReference)) return webMercatorToLngLat;
    const wkid = wkidOf(spatialReference);
    if (wkid !== undefined && WGS84_WKIDS.has(wkid)) return (x, y) => [x, y];

    const definition = wkid === undefined ? spatialReference?.wkt : await this.definition(wkid);
    if (!definition) return null;
    // proj4 throws on projections it does not implement: treat them as unknown.
    let converter: proj4.Converter;
    try {
      converter = proj4(definition, 'EPSG:4326');
    } catch {
      return null;
    }
    return (x, y) => {
      try {
        return converter.forward([x, y]) as [number, number];
      } catch {
        return [Number.NaN, Number.NaN];
      }
    };
  }

  async extentToBounds(extent: Extent | undefined, fallbackSr?: SpatialReference): Promise<Bounds | null> {
    if (!extent || ![extent.xmin, extent.ymin, extent.xmax, extent.ymax].every(Number.isFinite)) return null;
    const project = await this.toLngLat(extent.spatialReference ?? fallbackSr);
    if (!project) return null;
    // Sample a grid, not only the corners: extents that reach outside a
    // projection's valid area project to NaN at the corners, and curved
    // graticules put the extremes along the edges.
    const steps = 8;
    const points: Array<[number, number]> = [];
    for (let i = 0; i <= steps; i += 1) {
      for (let j = 0; j <= steps; j += 1) {
        const [lng, lat] = project(
          extent.xmin + ((extent.xmax - extent.xmin) * i) / steps,
          extent.ymin + ((extent.ymax - extent.ymin) * j) / steps,
        );
        if (Number.isFinite(lng) && Number.isFinite(lat)) points.push([lng, lat]);
      }
    }
    if (points.length < 2) return null;
    const lngs = points.map(([lng]) => lng);
    const lats = points.map(([, lat]) => lat);
    const bounds: Bounds = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
    return bounds[0] < bounds[2] && bounds[1] < bounds[3] ? normalizeBounds(bounds) : null;
  }

  /** Looks up a projection definition on epsg.io (spatial reference ids are public data). */
  private definition(wkid: number): Promise<string | null> {
    let pending = this.definitions.get(wkid);
    if (!pending) {
      pending = this.client
        .getText(`https://epsg.io/${wkid}.proj4`)
        .then((text) => (text.trim().startsWith('+proj') ? withoutGridShifts(text.trim()) : null))
        .catch(() => null);
      this.definitions.set(wkid, pending);
    }
    return pending;
  }
}

/**
 * Removes `+nadgrids` datum grids, which proj4js cannot load here (e.g. the
 * OSTN15 grid of EPSG:27700). The result is off by up to a few hundred meters,
 * which is fine for extents and overview geometry.
 */
function withoutGridShifts(definition: string): string {
  return definition.replace(/\s*\+nadgrids=\S+/g, '');
}
