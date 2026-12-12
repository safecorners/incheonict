// 앱 쪽 디코더: src/geo/codec.js가 만든 압축 형식을 되살린다.
import { decodeInts, TEXT_SEP } from '../geo/codec.js';
import { fromLocal } from '../geo/project.js';

function decodeDict({ dict, idx }) {
  const ids = decodeInts(idx);
  return (i) => (ids[i] ? dict[ids[i] - 1] : undefined);
}

// 좌표 차분 열 → 로컬 [x0, z0, x1, z1, …] (m)
function decodeCoords(b64, quantum_m) {
  const d = decodeInts(b64);
  const out = new Float64Array(d.length);
  let qx = 0;
  let qz = 0;
  for (let i = 0; i < d.length; i += 2) {
    qx += d[i];
    qz += d[i + 1];
    out[i] = qx * quantum_m;
    out[i + 1] = qz * quantum_m;
  }
  return out;
}

// 반환: count, heights(Float32Array), polygons(i) → [[링 xz…]…] (첫 링이 바깥, 나머지는 구멍), attributes(i) → 카드용 속성
export function decodeBuildings(p) {
  const { count } = p;
  const xz = decodeCoords(p.coords, p.quantum_m);
  const shape = decodeInts(p.shape);
  // 건물 i → 폴리곤 [buildingPoly[i], buildingPoly[i+1]), 폴리곤 k → 링 [polyRing[k], polyRing[k+1]), 링 r → 꼭짓점 [ringVert[r], ringVert[r+1])
  const buildingPoly = new Uint32Array(count + 1);
  const polyRing = [0];
  const ringVert = [0];
  let s = 0;
  let v = 0;
  const addRing = (n) => { v += n; ringVert.push(v); };
  for (let i = 0; i < count; i++) {
    const h = shape[s++];
    const outerN = Math.floor(h / 2);
    addRing(outerN);
    if (h % 2) {
      const nHoles = shape[s++];
      const nParts = shape[s++];
      for (let k = 0; k < nHoles; k++) addRing(shape[s++]);
      polyRing.push(ringVert.length - 1);
      for (let k = 0; k < nParts; k++) {
        const nRings = shape[s++];
        for (let r = 0; r < nRings; r++) addRing(shape[s++]);
        polyRing.push(ringVert.length - 1);
      }
    } else {
      polyRing.push(ringVert.length - 1);
    }
    buildingPoly[i + 1] = polyRing.length - 1;
  }
  if (v * 2 !== xz.length) throw new Error(`건물 좌표 수(${xz.length / 2})가 링 구조(${v})와 맞지 않습니다`);

  const height = decodeInts(p.height_cm);
  const floors = decodeInts(p.floors);
  const area = decodeInts(p.area_cm2);
  const heightSource = decodeDict(p.heightSource);
  const use = decodeDict(p.use);
  const name = decodeDict(p.name);
  const addrPrefix = decodeDict(p.addrPrefix);
  const addrTail = p.addrTail.split(TEXT_SEP);
  const pnuHead = decodeDict(p.pnuHead);
  const pnuTail = decodeInts(p.pnuTail);

  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) heights[i] = height[i] / 100;

  return {
    count,
    xz,
    heights,
    buildingPoly,
    polyRing,
    ringVert,
    polygons(i) {
      const out = [];
      for (let k = buildingPoly[i]; k < buildingPoly[i + 1]; k++) {
        const rings = [];
        for (let r = polyRing[k]; r < polyRing[k + 1]; r++) rings.push(xz.subarray(ringVert[r] * 2, ringVert[r + 1] * 2));
        out.push(rings);
      }
      return out;
    },
    attributes(i) {
      const a = { height_m: height[i] / 100, heightSource: heightSource(i) };
      if (floors[i]) a.floors = floors[i];
      const u = use(i);
      if (u) a.use = u;
      const prefix = addrPrefix(i);
      if (prefix) a.address = `${prefix} ${addrTail[i]}`;
      const n = name(i);
      if (n) a.name = n;
      a.area_m2 = area[i] / 100;
      a.pnu = pnuHead(i) + String(pnuTail[i]).padStart(8, '0');
      return a;
    },
  };
}

// 반환: { roads: [{ highway, name?, oneway, nodes: [노드 번호] }], nodes: [[lon, lat]…] } — base-data.js의 roadSegments가 그대로 받는 형태
export function decodeRoads(p) {
  const head = decodeInts(p.head);
  const refs = decodeInts(p.refs);
  const xz = decodeCoords(p.coords, p.quantum_m);
  const origin = { lon: p.origin[0], lat: p.origin[1] };
  const nodes = new Array(p.nodeCount);
  for (let i = 0; i < p.nodeCount; i++) nodes[i] = fromLocal([xz[2 * i], xz[2 * i + 1]], origin);
  const highway = decodeDict(p.highway);
  const name = decodeDict(p.name);
  const roads = new Array(p.count);
  let k = 0;
  let prev = 0;
  for (let i = 0; i < p.count; i++) {
    const n = Math.floor(head[i] / 2);
    const ids = new Array(n);
    for (let j = 0; j < n; j++) { prev += refs[k++]; ids[j] = prev; }
    const road = { highway: highway(i), oneway: head[i] % 2 === 1, nodes: ids };
    const nm = name(i);
    if (nm) road.name = nm;
    roads[i] = road;
  }
  return { roads, nodes };
}
