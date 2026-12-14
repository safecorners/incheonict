import { getOrigin, toLocal } from './project.js';

export const QUANTUM_M = 0.1;
export const POINT_QUANTUM_M = 0.05;
export const TEXT_SEP = '|';

function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ToBytes(b64) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(b64);
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function encodeInts(values) {
  const bytes = [];
  for (const v of values) {
    if (!Number.isSafeInteger(v)) throw new Error(`정수만 인코딩할 수 있습니다: ${v}`);
    let u = v >= 0 ? 2 * v : -2 * v - 1;
    while (u >= 128) { bytes.push((u % 128) + 128); u = Math.floor(u / 128); }
    bytes.push(u);
  }
  return bytesToBase64(Uint8Array.from(bytes));
}

export function decodeInts(b64) {
  const bytes = base64ToBytes(b64);
  const maxValueCount = bytes.length;
  const out = new Float64Array(maxValueCount);
  let n = 0;
  for (let i = 0; i < bytes.length;) {
    let u = 0;
    let mul = 1;
    let b;
    do { b = bytes[i++]; u += (b & 127) * mul; mul *= 128; } while (b >= 128);
    out[n++] = u % 2 ? -(u + 1) / 2 : u / 2;
  }
  return out.subarray(0, n);
}

export function encodeDict(values) {
  const freq = new Map();
  for (const v of values) if (v != null && v !== '') freq.set(v, (freq.get(v) ?? 0) + 1);
  const dict = [...freq.keys()].sort((a, b) => freq.get(b) - freq.get(a) || (a < b ? -1 : 1));
  const index = new Map(dict.map((v, i) => [v, i + 1]));
  return { dict, idx: encodeInts(values.map((v) => (v == null || v === '' ? 0 : index.get(v)))) };
}

export function encodeText(values) {
  for (const v of values) if (v && v.includes(TEXT_SEP)) throw new Error(`문자열 열 구분자 ${TEXT_SEP}가 값에 있습니다: ${v}`);
  return values.map((v) => v ?? '').join(TEXT_SEP);
}

export const openRing = (ring) => {
  const [a, b] = [ring[0], ring.at(-1)];
  return ring.length > 1 && a[0] === b[0] && a[1] === b[1] ? ring.slice(0, -1) : ring;
};

function coordWriter(origin, quantum_m = QUANTUM_M) {
  const out = [];
  let px = 0;
  let pz = 0;
  return {
    out,
    push(lonLat) {
      const [x, z] = toLocal(lonLat, origin);
      const qx = Math.round(x / quantum_m);
      const qz = Math.round(z / quantum_m);
      out.push(qx - px, qz - pz);
      px = qx;
      pz = qz;
    },
  };
}

const r2 = (v) => Math.round(v * 100);
const SPACE_BEFORE_LAST_WORD = / (?=[^ ]+$)/;

export function encodeBuildings(buildings, origin = getOrigin()) {
  const shape = [];
  const coords = coordWriter(origin);
  const pnuHead = [];
  const pnuTail = [];
  const addrPrefix = [];
  const addrTail = [];
  for (const b of buildings) {
    const outer = openRing(b.ring);
    const holes = (b.holes ?? []).map(openRing);
    const parts = (b.parts ?? []).map((p) => p.map(openRing));
    const complex = holes.length > 0 || parts.length > 0;
    shape.push(outer.length * 2 + (complex ? 1 : 0));
    if (complex) {
      shape.push(holes.length, parts.length);
      for (const h of holes) shape.push(h.length);
      for (const p of parts) { shape.push(p.length); for (const r of p) shape.push(r.length); }
    }
    for (const ring of [outer, ...holes, ...parts.flat()]) for (const p of ring) coords.push(p);

    if (!/^\d{19}$/.test(b.pnu)) throw new Error(`PNU 형식(19자리)이 아닙니다: ${b.id} ${b.pnu}`);
    pnuHead.push(b.pnu.slice(0, 11));
    pnuTail.push(Number(b.pnu.slice(11)));
    const [prefix, tail] = b.address ? b.address.split(SPACE_BEFORE_LAST_WORD) : [null, ''];
    addrPrefix.push(prefix);
    addrTail.push(tail ?? '');
  }
  return {
    v: 1,
    count: buildings.length,
    origin: [origin.lon, origin.lat],
    quantum_m: QUANTUM_M,
    shape: encodeInts(shape),
    coords: encodeInts(coords.out),
    height_cm: encodeInts(buildings.map((b) => r2(b.height_m))),
    floors: encodeInts(buildings.map((b) => b.floors ?? 0)),
    area_cm2: encodeInts(buildings.map((b) => r2(b.area_m2))),
    heightSource: encodeDict(buildings.map((b) => b.heightSource)),
    use: encodeDict(buildings.map((b) => b.use)),
    name: encodeDict(buildings.map((b) => b.name)),
    addrPrefix: encodeDict(addrPrefix),
    addrTail: encodeText(addrTail),
    pnuHead: encodeDict(pnuHead),
    pnuTail: encodeInts(pnuTail),
  };
}

const isByte = (v) => Number.isInteger(v) && v >= 0 && v <= 255;
const ROOF_BYTES_PER_BUILDING = 4;

export function encodeRoof(colors) {
  const at = [];
  const rgb = [];
  let prev = 0;
  colors.forEach((c, i) => {
    if (c == null) return;
    if (!Array.isArray(c) || c.length !== 3 || !c.every(isByte)) throw new Error(`지붕 색은 0~255 정수 세 개여야 합니다: ${JSON.stringify(c)}`);
    at.push(i - prev);
    prev = i;
    rgb.push(...c);
  });
  return { v: 1, at: encodeInts(at), rgb: bytesToBase64(Uint8Array.from(rgb)) };
}

export function decodeRoof(roof, count) {
  const steps = decodeInts(roof.at);
  const rgb = base64ToBytes(roof.rgb);
  if (rgb.length !== steps.length * 3) throw new Error(`지붕 색 바이트 수(${rgb.length})가 색 있는 건물 수(${steps.length})의 3배가 아닙니다`);
  const out = new Uint8Array(count * ROOF_BYTES_PER_BUILDING);
  let i = 0;
  steps.forEach((step, k) => {
    i += step;
    if (i < 0 || i >= count) throw new Error(`지붕 색 순번 ${i}가 건물 수(${count}) 밖입니다`);
    out.set(rgb.subarray(3 * k, 3 * k + 3), ROOF_BYTES_PER_BUILDING * i);
    out[ROOF_BYTES_PER_BUILDING * i + 3] = 1;
  });
  return out;
}

export function encodeRoads(roads, nodes, origin = getOrigin()) {
  const head = [];
  const refs = [];
  const coords = coordWriter(origin);
  const index = new Map();
  let prev = 0;
  for (const r of roads) {
    head.push(r.nodes.length * 2 + (r.oneway ? 1 : 0));
    for (const id of r.nodes) {
      let i = index.get(id);
      if (i === undefined) {
        i = index.size;
        index.set(id, i);
        const c = nodes[id];
        if (!c) throw new Error(`도로 ${r.id}의 노드 ${id} 좌표가 없습니다`);
        coords.push(c);
      }
      refs.push(i - prev);
      prev = i;
    }
  }
  return {
    v: 1,
    count: roads.length,
    nodeCount: index.size,
    origin: [origin.lon, origin.lat],
    quantum_m: QUANTUM_M,
    head: encodeInts(head),
    refs: encodeInts(refs),
    coords: encodeInts(coords.out),
    highway: encodeDict(roads.map((r) => r.highway)),
    name: encodeDict(roads.map((r) => r.name)),
  };
}

function encodeColumn(items, key) {
  const dict = [];
  const slot = new Map();
  const idx = items.map((item) => {
    if (!(key in item)) return 0;
    const text = JSON.stringify(item[key]);
    if (!slot.has(text)) {
      dict.push(item[key]);
      slot.set(text, dict.length);
    }
    return slot.get(text);
  });
  return { dict, idx: encodeInts(idx) };
}

export function encodePoints(items, origin = getOrigin()) {
  const coords = coordWriter(origin, POINT_QUANTUM_M);
  for (const item of items) coords.push(item.coord);
  const keys = [...new Set(items.flatMap(Object.keys))].filter((key) => key !== 'coord');
  return {
    codec: 'points',
    v: 1,
    count: items.length,
    origin: [origin.lon, origin.lat],
    quantum_m: POINT_QUANTUM_M,
    coords: encodeInts(coords.out),
    columns: Object.fromEntries(keys.map((key) => [key, encodeColumn(items, key)])),
  };
}
