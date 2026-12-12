// tests/fixtures/mini.shp|shx|dbf를 만든다. 파서와 독립적으로, ESRI Shapefile·dBASE III 명세의 바이트 배치를 손으로 적는다.
//   node tests/fixtures/make-mini-shp.mjs
// 한글은 CP949 바이트를 그대로 적는다(iconv -f utf-8 -t cp949로 뽑은 값).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));

// ── 도형 (EPSG:5186 m 좌표, 남동구 부근) ──────────────────────────────
// 1) 사각형 하나: 바깥 링은 시계 방향(ESRI 규칙)
const square = [[[180000, 543000], [180000, 543010], [180010, 543010], [180010, 543000], [180000, 543000]]];
// 2) 구멍 있는 사각형: 바깥 링 시계 방향, 구멍 반시계 방향
const withHole = [
  [[180100, 543100], [180100, 543120], [180120, 543120], [180120, 543100], [180100, 543100]],
  [[180105, 543105], [180115, 543105], [180115, 543115], [180105, 543115], [180105, 543105]],
];
// 3) 떨어진 바깥 링 두 개(다중 부분)
const twoParts = [
  [[181000, 544000], [181000, 544005], [181005, 544005], [181005, 544000], [181000, 544000]],
  [[181020, 544000], [181020, 544004], [181024, 544004], [181024, 544000], [181020, 544000]],
];
const shapes = [square, withHole, twoParts];

function bboxOf(rings) {
  const pts = rings.flat();
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function polygonRecord(num, rings) {
  const nPts = rings.reduce((s, r) => s + r.length, 0);
  const content = 44 + 4 * rings.length + 16 * nPts;
  const b = Buffer.alloc(8 + content);
  b.writeInt32BE(num, 0);
  b.writeInt32BE(content / 2, 4); // 16비트 워드 단위
  b.writeInt32LE(5, 8); // Polygon
  bboxOf(rings).forEach((v, i) => b.writeDoubleLE(v, 12 + 8 * i));
  b.writeInt32LE(rings.length, 44);
  b.writeInt32LE(nPts, 48);
  let start = 0;
  rings.forEach((r, i) => { b.writeInt32LE(start, 52 + 4 * i); start += r.length; });
  let p = 52 + 4 * rings.length;
  for (const [x, y] of rings.flat()) { b.writeDoubleLE(x, p); b.writeDoubleLE(y, p + 8); p += 16; }
  return b;
}

function fileHeader(lengthBytes, bbox) {
  const h = Buffer.alloc(100);
  h.writeInt32BE(9994, 0);
  h.writeInt32BE(lengthBytes / 2, 24);
  h.writeInt32LE(1000, 28);
  h.writeInt32LE(5, 32);
  bbox.forEach((v, i) => h.writeDoubleLE(v, 36 + 8 * i));
  return h;
}

const records = shapes.map((rings, i) => polygonRecord(i + 1, rings));
const all = bboxOf(shapes.flat());
const shpLen = 100 + records.reduce((s, r) => s + r.length, 0);
writeFileSync(join(OUT, 'mini.shp'), Buffer.concat([fileHeader(shpLen, all), ...records]));

const index = Buffer.alloc(8 * records.length);
let offset = 100;
records.forEach((r, i) => { index.writeInt32BE(offset / 2, 8 * i); index.writeInt32BE((r.length - 8) / 2, 8 * i + 4); offset += r.length; });
writeFileSync(join(OUT, 'mini.shx'), Buffer.concat([fileHeader(100 + index.length, all), index]));

// ── 속성 (dBASE III) ─────────────────────────────────────────────────
const FIELDS = [
  ['A1', 'C', 28, 0], ['A4', 'C', 40, 0], ['A5', 'C', 10, 0], ['A9', 'C', 30, 0], ['A12', 'N', 18, 15],
  ['A16', 'N', 18, 15], ['A22', 'D', 8, 0], ['A24', 'C', 20, 0], ['A25', 'C', 20, 0], ['A26', 'N', 9, 0],
];
const hex = (h) => Buffer.from(h, 'hex');
const GUWOL = hex('c0cec3b5b1a4bfaabdc320b3b2b5bfb1b820b1b8bff9b5bf'); // 인천광역시 남동구 구월동
const NEAR = hex('c1a632c1beb1d9b8b0bbfdc8b0bdc3bcb3'); // 제2종근린생활시설
const TOWER = hex('b3b2b5bfc5b8bff6'); // 남동타워
const DONG101 = hex('313031b5bf'); // 101동

// 값: Buffer(문자 바이트), string(ASCII), null(NUL로 채움). C는 왼쪽 정렬 공백 채움, N은 오른쪽 정렬.
const ROWS = [
  { deleted: false, A1: 'B0001', A4: GUWOL, A5: '1-1', A9: NEAR, A12: '120.50000000000000', A16: '12.300000000000000', A22: '20261206', A24: TOWER, A25: DONG101, A26: '4' },
  { deleted: false, A1: 'B0002', A4: GUWOL, A5: '2', A9: NEAR, A12: '400.00000000000000', A16: '******************', A22: '20261206', A24: null, A25: null, A26: '' },
  { deleted: true, A1: 'B0003', A4: GUWOL, A5: '3', A9: NEAR, A12: '0.0000000000000000', A16: '0.0000000000000000', A22: '20261206', A24: null, A25: null, A26: '1' },
];

const recLen = 1 + FIELDS.reduce((s, f) => s + f[2], 0);
const headerLen = 32 + 32 * FIELDS.length + 1;
const dbfHeader = Buffer.alloc(headerLen);
dbfHeader[0] = 0x03;
dbfHeader[1] = 126; dbfHeader[2] = 12; dbfHeader[3] = 12; // 2026-12-12
dbfHeader.writeUInt32LE(ROWS.length, 4);
dbfHeader.writeUInt16LE(headerLen, 8);
dbfHeader.writeUInt16LE(recLen, 10);
FIELDS.forEach(([name, type, len, dec], i) => {
  const p = 32 + 32 * i;
  dbfHeader.write(name, p, 'latin1');
  dbfHeader[p + 11] = type.charCodeAt(0);
  dbfHeader[p + 16] = len;
  dbfHeader[p + 17] = dec;
});
dbfHeader[headerLen - 1] = 0x0d;

const body = Buffer.alloc(recLen * ROWS.length + 1, 0x20);
ROWS.forEach((row, r) => {
  let p = r * recLen;
  body[p++] = row.deleted ? 0x2a : 0x20;
  for (const [name, type, len] of FIELDS) {
    const v = row[name];
    if (v === null) body.fill(0, p, p + len);
    else {
      const bytes = Buffer.isBuffer(v) ? v : Buffer.from(v, 'latin1');
      if (type === 'N') bytes.copy(body, p + len - bytes.length);
      else bytes.copy(body, p);
    }
    p += len;
  }
});
body[body.length - 1] = 0x1a;
writeFileSync(join(OUT, 'mini.dbf'), Buffer.concat([dbfHeader, body]));
console.log('mini.shp/shx/dbf 작성');
