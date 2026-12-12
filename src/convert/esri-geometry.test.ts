import { describe, expect, it } from 'vitest';
import { esriGeometryToGeoJson } from './esri-geometry.ts';

const identity = (x: number, y: number): [number, number] => [x, y];

describe('esriGeometryToGeoJson', () => {
  it('converts points and paths', () => {
    expect(esriGeometryToGeoJson({ x: 1, y: 2 }, identity)).toEqual({ type: 'Point', coordinates: [1, 2] });
    expect(
      esriGeometryToGeoJson(
        {
          paths: [
            [
              [0, 0],
              [1, 1],
            ],
          ],
        },
        identity,
      )?.type,
    ).toBe('LineString');
    expect(
      esriGeometryToGeoJson(
        {
          paths: [
            [
              [0, 0],
              [1, 1],
            ],
            [
              [2, 2],
              [3, 3],
            ],
          ],
        },
        identity,
      )?.type,
    ).toBe('MultiLineString');
  });

  it('groups counter-clockwise rings as holes of the preceding clockwise ring', () => {
    const outer = [
      [0, 0],
      [0, 10],
      [10, 10],
      [10, 0],
      [0, 0],
    ]; // clockwise
    const hole = [
      [2, 2],
      [4, 2],
      [4, 4],
      [2, 4],
      [2, 2],
    ]; // counter-clockwise
    const second = [
      [20, 0],
      [20, 5],
      [25, 5],
      [25, 0],
      [20, 0],
    ]; // clockwise
    const polygon = esriGeometryToGeoJson({ rings: [outer, hole] }, identity);
    expect(polygon?.type).toBe('Polygon');
    expect((polygon?.coordinates as unknown[]).length).toBe(2);

    const multi = esriGeometryToGeoJson({ rings: [outer, hole, second] }, identity);
    expect(multi?.type).toBe('MultiPolygon');
    expect((multi?.coordinates as unknown[][]).map((rings) => rings.length)).toEqual([2, 1]);
  });

  it('returns null for empty geometries', () => {
    expect(esriGeometryToGeoJson(null, identity)).toBeNull();
    expect(esriGeometryToGeoJson({}, identity)).toBeNull();
  });
});
