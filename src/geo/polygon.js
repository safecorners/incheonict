const R = 6378137;
const DEG = Math.PI / 180;

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(pt, polygon) {
  if (!pointInRing(pt, polygon[0])) return false;
  for (let k = 1; k < polygon.length; k++) if (pointInRing(pt, polygon[k])) return false;
  return true;
}

export function pointInGeometry(pt, geom) {
  if (geom.type === 'Polygon') return pointInPolygon(pt, geom.coordinates);
  if (geom.type === 'MultiPolygon') return geom.coordinates.some((poly) => pointInPolygon(pt, poly));
  throw new Error(`pointInGeometry: 지원하지 않는 형식 ${geom.type}`);
}

export function bboxOf(input) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c) => {
    if (typeof c[0] === 'number') {
      if (c[0] < b[0]) b[0] = c[0];
      if (c[1] < b[1]) b[1] = c[1];
      if (c[0] > b[2]) b[2] = c[0];
      if (c[1] > b[3]) b[3] = c[1];
    } else for (const child of c) visit(child);
  };
  visit(input.coordinates ?? input);
  return b;
}

export function bufferBbox([minLon, minLat, maxLon, maxLat], buffer_m) {
  const dLat = buffer_m / (R * DEG);
  const midLat = (minLat + maxLat) / 2;
  const dLon = buffer_m / (R * DEG * Math.cos(midLat * DEG));
  return [minLon - dLon, minLat - dLat, maxLon + dLon, maxLat + dLat];
}
