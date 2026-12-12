// 무의존성 ESRI Shapefile(.shp) Polygon 스트리밍 파서와 .prj(WKT) TM 파라미터 추출.
// 파일 전체를 메모리에 올리지 않는다. 고정 크기 청크로 읽으며 레코드 경계를 넘는 부분만 이어 붙인다.
import { open } from 'node:fs/promises';

const HEADER_BYTES = 100;
const SHAPE_NULL = 0;
const SHAPE_POLYGON = 5;

const overlaps = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

// 레코드 내용(record header 8바이트 뒤)에서 bbox와 링을 읽는다.
function parsePolygon(buf, p) {
  const bbox = [buf.readDoubleLE(p + 4), buf.readDoubleLE(p + 12), buf.readDoubleLE(p + 20), buf.readDoubleLE(p + 28)];
  const nParts = buf.readInt32LE(p + 36);
  const nPoints = buf.readInt32LE(p + 40);
  const starts = [];
  for (let i = 0; i < nParts; i++) starts.push(buf.readInt32LE(p + 44 + 4 * i));
  starts.push(nPoints);
  const pts = p + 44 + 4 * nParts;
  const rings = [];
  for (let i = 0; i < nParts; i++) {
    const ring = [];
    for (let k = starts[i]; k < starts[i + 1]; k++) ring.push([buf.readDoubleLE(pts + 16 * k), buf.readDoubleLE(pts + 16 * k + 8)]);
    rings.push(ring);
  }
  return { bbox, rings };
}

// { index(0부터, 원본 순서 = DBF 레코드 순서), bbox, rings: [[[x, y]…]…] }를 차례로 낸다.
// filterBbox를 주면 레코드 bbox가 겹치지 않는 것은 좌표를 풀지 않고 건너뛴다.
export async function* readShpRecords(path, { chunkBytes = 1 << 20, filterBbox = null } = {}) {
  const fh = await open(path, 'r');
  try {
    const header = Buffer.alloc(HEADER_BYTES);
    await fh.read(header, 0, HEADER_BYTES, 0);
    if (header.readInt32BE(0) !== 9994) throw new Error(`${path}: Shapefile이 아닙니다 (file code ${header.readInt32BE(0)})`);
    const shapeType = header.readInt32LE(32);
    if (shapeType !== SHAPE_POLYGON) throw new Error(`${path}: Polygon(5)만 지원합니다 (shape type ${shapeType})`);
    const fileBytes = header.readInt32BE(24) * 2;

    let buf = Buffer.alloc(0);
    let filePos = HEADER_BYTES;
    let index = 0;
    const chunk = Buffer.alloc(chunkBytes);
    for (;;) {
      // 레코드 헤더(8바이트)와 내용이 다 들어올 때까지 채운다.
      let need = 8;
      if (buf.length >= 8) need = 8 + buf.readInt32BE(4) * 2;
      if (buf.length < need) {
        if (filePos >= fileBytes) break;
        const { bytesRead } = await fh.read(chunk, 0, chunkBytes, filePos);
        if (bytesRead === 0) break;
        filePos += bytesRead;
        buf = buf.length ? Buffer.concat([buf, chunk.subarray(0, bytesRead)]) : Buffer.from(chunk.subarray(0, bytesRead));
        continue;
      }
      const type = buf.readInt32LE(8);
      if (type === SHAPE_POLYGON) {
        const quick = [buf.readDoubleLE(12), buf.readDoubleLE(20), buf.readDoubleLE(28), buf.readDoubleLE(36)];
        if (!filterBbox || overlaps(quick, filterBbox)) yield { index, ...parsePolygon(buf, 8) };
      } else if (type !== SHAPE_NULL) {
        throw new Error(`${path}: 레코드 ${index}의 도형 형식 ${type}은 지원하지 않습니다`);
      }
      index++;
      buf = buf.subarray(need);
    }
  } finally {
    await fh.close();
  }
}

// 링의 부호 있는 면적(신발끈). y가 위(북)인 좌표계에서 반시계 방향이 양수다.
export function signedArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return s / 2;
}

function containsPoint(ring, [x, y]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ESRI 규칙: 바깥 링은 시계 방향, 구멍은 반시계 방향. [[바깥, 구멍…]…]으로 묶는다.
// 구멍은 그 첫 점을 품는 바깥 링에 붙이고, 품는 것이 없으면 마지막 바깥 링에 붙인다.
export function groupRings(rings) {
  const polys = [];
  const holes = [];
  for (const ring of rings) (signedArea(ring) < 0 ? polys.push([ring]) : holes.push(ring));
  if (!polys.length) return holes.map((h) => [h.slice().reverse()]); // 방향이 뒤집힌 데이터: 모두 바깥으로 본다
  for (const hole of holes) {
    const owner = polys.find((p) => containsPoint(p[0], hole[0])) ?? polys.at(-1);
    owner.push(hole);
  }
  return polys;
}

// .prj WKT에서 횡메르카토르 파라미터를 뽑는다. 결과는 src/geo/tm.js의 매개변수 형태와 같다.
export function parsePrj(wkt) {
  const projection = /PROJECTION\["([^"]+)"\]/.exec(wkt)?.[1];
  if (projection !== 'Transverse_Mercator') throw new Error(`Transverse_Mercator 투영만 지원합니다 (받은 값: ${projection ?? '없음'})`);
  const param = (name) => {
    const m = new RegExp(`PARAMETER\\["${name}",\\s*(-?[\\d.]+)\\]`, 'i').exec(wkt);
    if (!m) throw new Error(`.prj에 ${name} 파라미터가 없습니다`);
    return Number(m[1]);
  };
  const sph = /SPHEROID\["[^"]*",\s*([\d.]+),\s*([\d.]+)\]/.exec(wkt);
  if (!sph) throw new Error('.prj에 SPHEROID가 없습니다');
  const epsg = /AUTHORITY\["EPSG",\s*"?(\d+)"?\]\]\s*$/.exec(wkt.trim())?.[1];
  return {
    projection,
    epsg: epsg ? Number(epsg) : null,
    a: Number(sph[1]),
    invF: Number(sph[2]),
    lat0: param('latitude_of_origin'),
    lon0: param('central_meridian'),
    k0: param('scale_factor'),
    fe: param('false_easting'),
    fn: param('false_northing'),
  };
}
