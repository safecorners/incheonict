// 다각형 판정과 bbox. 좌표는 [lon, lat] (또는 같은 순서의 평면 좌표).
const R = 6378137;
const DEG = Math.PI / 180;

// 반직선 교차 판정. 링은 닫혀 있든 열려 있든 된다.
export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// polygon = [외곽링, 구멍링…]. 구멍 안의 점은 밖이다.
export function pointInPolygon(pt, polygon) {
  if (!pointInRing(pt, polygon[0])) return false;
  for (let k = 1; k < polygon.length; k++) if (pointInRing(pt, polygon[k])) return false;
  return true;
}

// GeoJSON Polygon / MultiPolygon 지오메트리
export function pointInGeometry(pt, geom) {
  if (geom.type === 'Polygon') return pointInPolygon(pt, geom.coordinates);
  if (geom.type === 'MultiPolygon') return geom.coordinates.some((poly) => pointInPolygon(pt, poly));
  throw new Error(`pointInGeometry: 지원하지 않는 형식 ${geom.type}`);
}

// 지오메트리 또는 중첩 좌표 배열의 [minLon, minLat, maxLon, maxLat]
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

// bbox를 네 방향으로 buffer_m만큼 넓힌다. 경도 폭은 bbox 중앙 위도 기준.
export function bufferBbox([minLon, minLat, maxLon, maxLat], buffer_m) {
  const dLat = buffer_m / (R * DEG);
  const midLat = (minLat + maxLat) / 2;
  const dLon = buffer_m / (R * DEG * Math.cos(midLat * DEG));
  return [minLon - dLon, minLat - dLat, maxLon + dLon, maxLat + dLat];
}
