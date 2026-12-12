type Position = [number, number];
type Project = (x: number, y: number) => Position;

export interface GeoJsonGeometry {
  type: 'Point' | 'MultiPoint' | 'LineString' | 'MultiLineString' | 'Polygon' | 'MultiPolygon';
  coordinates: unknown;
}

function round(position: Position): Position {
  return [Math.round(position[0] * 1e7) / 1e7, Math.round(position[1] * 1e7) / 1e7];
}

/** Shoelace sum; positive for clockwise rings (ArcGIS outer rings). */
function ringArea(ring: Position[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const [x1, y1] = ring[index]!;
    const [x2, y2] = ring[index + 1]!;
    sum += (x2 - x1) * (y2 + y1);
  }
  return sum / 2;
}

/**
 * Converts an ArcGIS JSON geometry into GeoJSON, projecting coordinates with
 * `project`. Polygon rings are grouped using ArcGIS ring orientation:
 * clockwise rings start a new polygon, counter-clockwise ones are holes.
 */
export function esriGeometryToGeoJson(
  geometry: Record<string, unknown> | null | undefined,
  project: Project,
): GeoJsonGeometry | null {
  if (!geometry) return null;
  const convert = (points: unknown): Position[] =>
    (points as number[][]).map((point) => round(project(point[0]!, point[1]!)));

  if (typeof geometry.x === 'number' && typeof geometry.y === 'number') {
    return { type: 'Point', coordinates: round(project(geometry.x, geometry.y)) };
  }
  if (Array.isArray(geometry.points)) {
    return { type: 'MultiPoint', coordinates: convert(geometry.points) };
  }
  if (Array.isArray(geometry.paths)) {
    const paths = (geometry.paths as unknown[]).map(convert);
    return paths.length === 1
      ? { type: 'LineString', coordinates: paths[0] }
      : { type: 'MultiLineString', coordinates: paths };
  }
  if (Array.isArray(geometry.rings)) {
    const polygons: Position[][][] = [];
    for (const rawRing of geometry.rings as unknown[]) {
      // Orientation is evaluated on source coordinates, before projection.
      const sourceRing = (rawRing as number[][]).map((point) => [point[0]!, point[1]!] as Position);
      const ring = convert(rawRing);
      if (ringArea(sourceRing) >= 0 || polygons.length === 0) polygons.push([ring]);
      else polygons.at(-1)!.push(ring);
    }
    return polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] }
      : { type: 'MultiPolygon', coordinates: polygons };
  }
  return null;
}
