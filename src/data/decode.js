import { decodeInts, decodeYear, openRing, TEXT_SEP } from '../geo/codec.js';
import { fromLocal, toLocal } from '../geo/project.js';

const isJsonBlock = (p) => p.format === 'json';
const originOf = (p) => ({ lon: p.origin[0], lat: p.origin[1] });

function decodeDict({ dict, idx }) {
  const ids = decodeInts(idx);
  return (i) => (ids[i] ? dict[ids[i] - 1] : undefined);
}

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

function polygonsOfRecord(b) {
  return [[b.ring, ...(b.holes ?? [])], ...(b.parts ?? [])];
}

function geometryFromJson(p) {
  const origin = originOf(p);
  const count = p.buildings.length;
  const xz = [];
  const ringVert = [0];
  const polyRing = [0];
  const buildingPoly = new Uint32Array(count + 1);
  p.buildings.forEach((b, i) => {
    for (const rings of polygonsOfRecord(b)) {
      for (const ring of rings) {
        for (const lonLat of openRing(ring)) xz.push(...toLocal(lonLat, origin));
        ringVert.push(xz.length / 2);
      }
      polyRing.push(ringVert.length - 1);
    }
    buildingPoly[i + 1] = polyRing.length - 1;
  });
  return withPolygons({ count, xz: Float64Array.from(xz), heights: Float32Array.from(p.buildings, (b) => b.height_m), floors: Uint16Array.from(p.buildings, (b) => b.floors ?? 0), years: Uint16Array.from(p.buildings, (b) => b.year ?? 0), buildingPoly, polyRing, ringVert });
}

function withPolygons(g) {
  const { xz, buildingPoly, polyRing, ringVert } = g;
  return {
    ...g,
    polygons(i) {
      const out = [];
      for (let k = buildingPoly[i]; k < buildingPoly[i + 1]; k++) {
        const rings = [];
        for (let r = polyRing[k]; r < polyRing[k + 1]; r++) rings.push(xz.subarray(ringVert[r] * 2, ringVert[r + 1] * 2));
        out.push(rings);
      }
      return out;
    },
  };
}

export function decodeBuildingGeometry(p) {
  if (isJsonBlock(p)) return geometryFromJson(p);
  const { count } = p;
  const xz = decodeCoords(p.coords, p.quantum_m);
  const shape = decodeInts(p.shape);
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
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) heights[i] = height[i] / 100;

  return withPolygons({ count, xz, heights, floors: Uint16Array.from(decodeInts(p.floors)), years: Uint16Array.from(decodeInts(p.year), decodeYear), buildingPoly, polyRing, ringVert });
}

function attributesOfRecord(b) {
  const a = { height_m: b.height_m, heightSource: b.heightSource };
  if (b.rawHeight_m) a.rawHeight_m = b.rawHeight_m;
  if (b.floors) a.floors = b.floors;
  if (b.year) a.year = b.year;
  if (b.use) a.use = b.use;
  if (b.address) a.address = b.address;
  if (b.name) a.name = b.name;
  a.area_m2 = b.area_m2;
  a.pnu = b.pnu;
  return a;
}

function decodeRawHeights(b64) {
  const pairs = decodeInts(b64);
  const rawHeights = new Map();
  for (let k = 0; k < pairs.length; k += 2) rawHeights.set(pairs[k], pairs[k + 1] / 100);
  return rawHeights;
}

export function decodeBuildingAttributes(p) {
  if (isJsonBlock(p)) return (i) => attributesOfRecord(p.buildings[i]);
  const height = decodeInts(p.height_cm);
  const floors = decodeInts(p.floors);
  const area = decodeInts(p.area_cm2);
  const years = decodeInts(p.year);
  const heightSource = decodeDict(p.heightSource);
  const rawHeights = decodeRawHeights(p.rawHeight_cm);
  const use = decodeDict(p.use);
  const name = decodeDict(p.name);
  const addrPrefix = decodeDict(p.addrPrefix);
  const addrTail = p.addrTail.split(TEXT_SEP);
  const pnuHead = decodeDict(p.pnuHead);
  const pnuTail = decodeInts(p.pnuTail);

  return function attributes(i) {
    const a = { height_m: height[i] / 100, heightSource: heightSource(i) };
    if (rawHeights.has(i)) a.rawHeight_m = rawHeights.get(i);
    if (floors[i]) a.floors = floors[i];
    if (years[i]) a.year = decodeYear(years[i]);
    const u = use(i);
    if (u) a.use = u;
    const prefix = addrPrefix(i);
    if (prefix) a.address = `${prefix} ${addrTail[i]}`;
    const n = name(i);
    if (n) a.name = n;
    a.area_m2 = area[i] / 100;
    a.pnu = pnuHead(i) + String(pnuTail[i]).padStart(8, '0');
    return a;
  };
}

export function decodeBuildings(p) {
  return { ...decodeBuildingGeometry(p), attributes: decodeBuildingAttributes(p) };
}

export function decodeRoads(p) {
  if (isJsonBlock(p)) return { roads: p.roads, nodes: p.nodes };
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

export function decodePoints(p) {
  const xz = decodeCoords(p.coords, p.quantum_m);
  const origin = originOf(p);
  const columns = Object.entries(p.columns).map(([key, { dict, idx }]) => [key, dict, decodeInts(idx)]);
  return Array.from({ length: p.count }, (_, i) => {
    const item = {};
    for (const [key, dict, ids] of columns) if (ids[i]) item[key] = dict[ids[i] - 1];
    item.coord = fromLocal([xz[2 * i], xz[2 * i + 1]], origin);
    return item;
  });
}

const isEncodedPoints = (v) => v !== null && typeof v === 'object' && v.codec === 'points';

export function decodeFacilityBlock(block) {
  if (!Object.values(block).some(isEncodedPoints)) return block;
  return Object.fromEntries(Object.entries(block).map(([key, v]) => [key, isEncodedPoints(v) ? decodePoints(v) : v]));
}
