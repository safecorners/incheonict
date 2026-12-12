// HTML에 넣는 데이터의 압축 형식 (SPEC «용량 예산» 1단계). 빌드(Node)와 앱(브라우저)이 함께 쓴다.
// - 좌표: 로컬 평면(m)을 0.1 m 정수로 양자화한 뒤, 앞 점과의 차이만 저장한다. 절대값을 먼저 양자화하므로 오차가 쌓이지 않는다.
// - 정수 열: zigzag varint 바이트를 base64 문자열 하나로 묶는다.
// - 문자열 열: 사전(빈도순) + 번호 열. 번호 0은 값 없음.
import { getOrigin, toLocal } from './project.js';

export const QUANTUM_M = 0.1;
export const TEXT_SEP = '|';

// ── base64 ───────────────────────────────────────────────────────────
function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function base64ToBytes(b64) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(b64);
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ── 정수 열 (부호 있는 값: zigzag 후 7비트씩 varint) ─────────────────────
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
  const out = new Float64Array(bytes.length); // 값 개수 ≤ 바이트 수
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

// ── 문자열 열 ─────────────────────────────────────────────────────────
// 자주 나오는 값일수록 작은 번호(1바이트)를 받도록 빈도순으로 사전을 만든다.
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

// ── 좌표 ──────────────────────────────────────────────────────────────
// 닫는 점(첫 점과 같은 마지막 점)은 저장하지 않는다. 앱은 링을 닫힌 것으로 다룬다.
const openRing = (ring) => {
  const [a, b] = [ring[0], ring.at(-1)];
  return ring.length > 1 && a[0] === b[0] && a[1] === b[1] ? ring.slice(0, -1) : ring;
};

function coordWriter(origin) {
  const out = [];
  let px = 0;
  let pz = 0;
  return {
    out,
    push(lonLat) {
      const [x, z] = toLocal(lonLat, origin);
      const qx = Math.round(x / QUANTUM_M);
      const qz = Math.round(z / QUANTUM_M);
      out.push(qx - px, qz - pz);
      px = qx;
      pz = qz;
    },
  };
}

const r2 = (v) => Math.round(v * 100);
const ADDRESS_TAIL = / (?=[^ ]+$)/; // 마지막 공백에서 나눈다: "인천광역시 남동구 구월동" + "123-1"

// 건물: shape 열에 건물마다 바깥 링 꼭짓점 수 × 2 + (구멍·부분 있음). 복잡한 건물만 구멍 수, 부분 수, 링별 꼭짓점 수를 덧붙인다.
// 계약 필드 가운데 id(28자리 GIS건물통합식별번호)와 srcIndex는 HTML에 넣지 않는다(정제 JSON에는 있다).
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
    const [prefix, tail] = b.address ? b.address.split(ADDRESS_TAIL) : [null, ''];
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

// 도로: way마다 (노드 수 × 2 + 일방통행), 노드 참조는 앞 참조와의 차이. 처음 나온 노드만 좌표 열에 순서대로 넣는다.
// 노드 번호는 처음 나온 순서라, 이어진 노드끼리 번호 차이 +1이 대부분이다. OSM id는 HTML에 넣지 않는다.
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
