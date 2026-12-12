import { bboxOf } from './polygon.js';

const EDGES_PER_STRIP_TARGET = 4;
const MAX_STRIPS = 4096;

const polygonsOf = (geom) => {
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  throw new Error(`AOI: 지원하지 않는 형식 ${geom.type}`);
};

function indexPolygonByLatitudeStrips(rings) {
  const bbox = bboxOf(rings);
  const [, south, , north] = bbox;
  const edgeCount = rings.reduce((n, r) => n + r.length, 0);
  const stripCount = Math.max(1, Math.min(MAX_STRIPS, Math.ceil(edgeCount / EDGES_PER_STRIP_TARGET)));
  const stripHeight = (north - south) / stripCount || 1;
  const stripOf = (y) => Math.min(stripCount - 1, Math.max(0, Math.floor((y - south) / stripHeight)));
  const strips = Array.from({ length: stripCount }, () => []);
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi === yj) continue;
      for (let k = stripOf(Math.min(yi, yj)); k <= stripOf(Math.max(yi, yj)); k++) strips[k].push(xi, yi, xj, yj);
    }
  }
  const [west, , east] = bbox;
  return function contains([x, y]) {
    if (x < west || x > east || y < south || y > north) return false;
    const edges = strips[stripOf(y)];
    let inside = false;
    for (let e = 0; e < edges.length; e += 4) {
      const xi = edges[e], yi = edges[e + 1], xj = edges[e + 2], yj = edges[e + 3];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
}

const polygonTests = (geoms) => geoms.flatMap(polygonsOf).map(indexPolygonByLatitudeStrips);

export function createAoi({ include, exclude = [] }) {
  if (!include?.length) throw new Error('AOI: 포함 경계가 하나 이상 있어야 합니다');
  const inIncluded = polygonTests(include);
  const inExcluded = polygonTests(exclude);
  const bbox = include.map(bboxOf).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  return {
    bbox,
    contains: (pt) => inIncluded.some((test) => test(pt)) && !inExcluded.some((test) => test(pt)),
  };
}

export function aoiFromBoundary(boundary) {
  return createAoi({ include: [boundary.geometry], exclude: (boundary.exclude ?? []).map((e) => e.geometry) });
}
