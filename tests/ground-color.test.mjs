import './fixtures/use-fake-three.mjs';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

import { THEME } from '../src/theme.js';
import { epsg5186ToWgs84, wgs84ToEpsg5186 } from '../src/geo/tm.js';
import { fromLocal, toLocal } from '../src/geo/project.js';
import { FLAT_ORDER } from '../src/layers/flat-order.js';

const {
  GROUND_COLOR_CRS,
  GROUND_GRID_SEGMENTS,
  groundColorTable,
  groundTexels,
  decodeGroundColorBlock,
  groundGridGeometryData,
  groundColorShown,
  createGroundColorLayer,
} = await import('../src/layers/ground-color.js');
const THREE = await import('three');

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const INCHEON_META = readJson('../maps/processed/incheon/ground-colors.json').meta;
const INCHEON_ORIGIN = readJson('../maps/processed/incheon/window.json').origin;

const hexBytes = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const TRANSPARENT = [0, 0, 0, 0];
const opaque = (hex) => [...hexBytes(hex), 255];
const CLASSES = ['paved', 'green', 'tree', 'bare'];
const NO_DATA = 255;

const smallMeta = (over = {}) => ({ crs: 'EPSG:5186', cell_m: 2, origin: { e: 164606, n: 544580 }, width: 2, height: 3, classes: CLASSES, noData: NO_DATA, ...over });
const blockOf = (meta, classes) => ({ meta, data: deflateSync(Uint8Array.from(classes)).toString('base64') });
const texelAt = (texels, i) => [...texels.subarray(4 * i, 4 * i + 4)];

describe('THEME.groundColor (바닥 분류 색)', () => {
  test('녹지·숲·흙은 시안에서 고른 색이고, 포장은 색이 없다(지금 바닥이 비친다)', () => {
    assert.deepEqual(THEME.groundColor, { green: '#b5d69a', tree: '#8fbf7f', bare: '#eadbb8' });
  });
});

describe('groundColorTable (분류 번호 → RGBA)', () => {
  test('이름으로 테마 색을 찾아 불투명하게 넣고, 포장과 자료 없음은 투명이다', () => {
    const table = groundColorTable(CLASSES, THEME.groundColor);
    const at = (i) => [...table.subarray(4 * i, 4 * i + 4)];
    assert.deepEqual(at(0), TRANSPARENT);
    assert.deepEqual(at(1), opaque(THEME.groundColor.green));
    assert.deepEqual(at(2), opaque(THEME.groundColor.tree));
    assert.deepEqual(at(3), opaque(THEME.groundColor.bare));
    assert.deepEqual(at(NO_DATA), TRANSPARENT);
    assert.equal(table.length, 256 * 4);
  });

  test('분류 번호 순서가 달라도 이름을 따른다', () => {
    const table = groundColorTable(['bare', 'paved', 'green'], THEME.groundColor);
    assert.deepEqual([...table.subarray(0, 4)], opaque(THEME.groundColor.bare));
    assert.deepEqual([...table.subarray(4, 8)], TRANSPARENT);
    assert.deepEqual([...table.subarray(8, 12)], opaque(THEME.groundColor.green));
  });
});

describe('groundTexels (칸마다 RGBA 4바이트)', () => {
  test('칸 순서(북 → 남, 서 → 동)를 그대로 지켜 표에서 색을 옮긴다', () => {
    const texels = groundTexels(Uint8Array.from([0, 1, 2, 3, NO_DATA, 1]), groundColorTable(CLASSES, THEME.groundColor));
    assert.equal(texels.length, 6 * 4);
    assert.deepEqual(texelAt(texels, 0), TRANSPARENT);
    assert.deepEqual(texelAt(texels, 1), opaque(THEME.groundColor.green));
    assert.deepEqual(texelAt(texels, 2), opaque(THEME.groundColor.tree));
    assert.deepEqual(texelAt(texels, 3), opaque(THEME.groundColor.bare));
    assert.deepEqual(texelAt(texels, 4), TRANSPARENT);
    assert.deepEqual(texelAt(texels, 5), opaque(THEME.groundColor.green));
  });

  test('투명 칸은 RGB도 0이라 선형 보간에서 어두운 테두리가 생기지 않는다(미리 곱한 알파)', () => {
    const texels = groundTexels(Uint8Array.from([0, NO_DATA]), groundColorTable(CLASSES, THEME.groundColor));
    for (let i = 0; i < texels.length; i += 4) {
      const [r, g, b, a] = texels.subarray(i, i + 4);
      assert.ok(r <= a && g <= a && b <= a);
    }
  });
});

describe('decodeGroundColorBlock (빌드 블록 풀기)', () => {
  test('zlib + base64 분류 바이트를 풀어 너비 × 높이 바이트로 돌려준다', async () => {
    const classes = [0, 1, 2, 3, NO_DATA, 1];
    const decoded = await decodeGroundColorBlock(blockOf(smallMeta(), classes));
    assert.deepEqual([...decoded.classes], classes);
    assert.deepEqual(decoded.meta, smallMeta());
  });

  test('좌표계가 EPSG:5186이 아니면 실패한다', async () => {
    assert.equal(GROUND_COLOR_CRS, 'EPSG:5186');
    await assert.rejects(decodeGroundColorBlock(blockOf(smallMeta({ crs: 'EPSG:4326' }), [0, 0, 0, 0, 0, 0])), /EPSG:5186/);
  });

  test('푼 바이트 수가 너비 × 높이와 다르면 실패한다', async () => {
    await assert.rejects(decodeGroundColorBlock(blockOf(smallMeta(), [0, 0, 0])), /너비 × 높이/);
  });
});

function vertexAt(grid, i) {
  return [grid.positions[3 * i], grid.positions[3 * i + 1], grid.positions[3 * i + 2]];
}

function exactLocal(meta, u, v, origin) {
  const e = meta.origin.e + u * meta.width * meta.cell_m;
  const n = meta.origin.n - v * meta.height * meta.cell_m;
  return toLocal(epsg5186ToWgs84([e, n]), origin);
}

function interpolatedLocal(grid, u, v) {
  for (let t = 0; t < grid.index.length; t += 3) {
    const ids = [grid.index[t], grid.index[t + 1], grid.index[t + 2]];
    const uv = ids.map((i) => [grid.uvs[2 * i], grid.uvs[2 * i + 1]]);
    const [[u0, v0], [u1, v1], [u2, v2]] = uv;
    const det = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2);
    const w0 = ((v1 - v2) * (u - u2) + (u2 - u1) * (v - v2)) / det;
    const w1 = ((v2 - v0) * (u - u2) + (u0 - u2) * (v - v2)) / det;
    const w2 = 1 - w0 - w1;
    const eps = 1e-9;
    if (w0 < -eps || w1 < -eps || w2 < -eps) continue;
    const [p0, p1, p2] = ids.map((i) => vertexAt(grid, i));
    return [w0 * p0[0] + w1 * p1[0] + w2 * p2[0], w0 * p0[2] + w1 * p1[2] + w2 * p2[2]];
  }
  throw new Error(`uv (${u}, ${v})가 어느 삼각형에도 없습니다`);
}

function placementError_m(meta, segments, origin, samples = 80) {
  const grid = groundGridGeometryData(meta, segments, origin);
  let worst = 0;
  for (let i = 0; i <= samples; i++) {
    for (let j = 0; j <= samples; j++) {
      const [u, v] = [i / samples, j / samples];
      const [ax, az] = interpolatedLocal(grid, u, v);
      const [bx, bz] = exactLocal(meta, u, v, origin);
      worst = Math.max(worst, Math.hypot(ax - bx, az - bz));
    }
  }
  return worst;
}

describe('groundGridGeometryData (EPSG:5186 격자를 앱 좌표에 놓기)', () => {
  test('격자는 가로 2 × 세로 5 칸 메시다 (정점 18개, 삼각형 20개)', () => {
    assert.deepEqual(GROUND_GRID_SEGMENTS, { cols: 2, rows: 5 });
    const grid = groundGridGeometryData(INCHEON_META, GROUND_GRID_SEGMENTS, INCHEON_ORIGIN);
    assert.equal(grid.positions.length, 18 * 3);
    assert.equal(grid.uvs.length, 18 * 2);
    assert.equal(grid.index.length, 20 * 3);
  });

  test('네 모서리는 격자 모서리를 EPSG:5186 → WGS84 → 앱 좌표로 바꾼 자리이고, uv는 북서 (0, 0)·남동 (1, 1)이다', () => {
    const grid = groundGridGeometryData(INCHEON_META, GROUND_GRID_SEGMENTS, INCHEON_ORIGIN);
    const { cols, rows } = GROUND_GRID_SEGMENTS;
    const corners = { nw: 0, ne: cols, sw: rows * (cols + 1), se: rows * (cols + 1) + cols };
    const expected = { nw: [0, 0], ne: [1, 0], sw: [0, 1], se: [1, 1] };
    for (const [name, i] of Object.entries(corners)) {
      const [u, v] = expected[name];
      assert.deepEqual([grid.uvs[2 * i], grid.uvs[2 * i + 1]], [u, v], name);
      const [x, y, z] = vertexAt(grid, i);
      const [ex, ez] = exactLocal(INCHEON_META, u, v, INCHEON_ORIGIN);
      assert.equal(y, 0);
      assert.ok(Math.hypot(x - ex, z - ez) < 0.01, `${name}: ${x}, ${z} vs ${ex}, ${ez}`);
    }
  });

  test('모든 정점을 되돌리면 EPSG:5186 격자선 위에 1 cm 안으로 떨어진다', () => {
    const grid = groundGridGeometryData(INCHEON_META, GROUND_GRID_SEGMENTS, INCHEON_ORIGIN);
    const width_m = INCHEON_META.width * INCHEON_META.cell_m;
    const height_m = INCHEON_META.height * INCHEON_META.cell_m;
    for (let i = 0; i < grid.positions.length / 3; i++) {
      const [x, , z] = vertexAt(grid, i);
      const [e, n] = wgs84ToEpsg5186(fromLocal([x, z], INCHEON_ORIGIN));
      const u = grid.uvs[2 * i];
      const v = grid.uvs[2 * i + 1];
      assert.ok(Math.abs(e - (INCHEON_META.origin.e + u * width_m)) < 0.01, `E ${e}`);
      assert.ok(Math.abs(n - (INCHEON_META.origin.n - v * height_m)) < 0.01, `N ${n}`);
    }
  });

  test('삼각형은 모두 위(+y)를 본다', () => {
    const grid = groundGridGeometryData(INCHEON_META, GROUND_GRID_SEGMENTS, INCHEON_ORIGIN);
    for (let t = 0; t < grid.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => vertexAt(grid, grid.index[t + k]));
      const ab = [b[0] - a[0], b[2] - a[2]];
      const ac = [c[0] - a[0], c[2] - a[2]];
      const normalY = ab[1] * ac[0] - ab[0] * ac[1];
      assert.ok(normalY > 0, `삼각형 ${t / 3}`);
    }
  });

  test('메시 안 어디서나 정확한 변환과의 차이가 0.1 m 미만이다 (사각형 한 장이면 가운데에서 0.3 m 넘게 어긋난다)', () => {
    const quad = placementError_m(INCHEON_META, { cols: 1, rows: 1 }, INCHEON_ORIGIN);
    const grid = placementError_m(INCHEON_META, GROUND_GRID_SEGMENTS, INCHEON_ORIGIN);
    assert.ok(quad > 0.3 && quad < 0.5, `사각형 ${quad} m`);
    assert.ok(grid < 0.1, `격자 ${grid} m`);
  });
});

describe('FLAT_ORDER (깊이 검사 없는 평면 층의 그리는 순서)', () => {
  test('바닥 색은 바닥 위, 물·도로·경계선 아래다', () => {
    const { ground, groundColor, water, waterLine, roadMinor, roadMid, roadMajor, boundary } = FLAT_ORDER;
    assert.ok(ground < groundColor && groundColor < water);
    for (const above of [waterLine, roadMinor, roadMid, roadMajor, boundary]) assert.ok(groundColor < above);
  });
});

describe('groundColorShown (건물 색 모드와 바닥 색)', () => {
  test('사진 색·팔레트에서만 보이고, 흰 모형은 예전 바닥 그대로다', () => {
    assert.equal(groundColorShown('photo'), true);
    assert.equal(groundColorShown('palette'), true);
    assert.equal(groundColorShown('white'), false);
  });
});

async function incheonLikeLayer(over = {}) {
  const meta = smallMeta();
  const { classes } = await decodeGroundColorBlock(blockOf(meta, [0, 1, 2, 3, NO_DATA, 1]));
  return createGroundColorLayer({ meta, classes, origin: INCHEON_ORIGIN, ...over });
}

describe('createGroundColorLayer (바닥 색 층)', () => {
  test('텍스처는 격자 크기의 RGBA DataTexture 한 장이고, 색은 테마 값이다', async () => {
    const layer = await incheonLikeLayer();
    const { map } = layer.object3d.material;
    assert.ok(map instanceof THREE.DataTexture);
    assert.equal(map, layer.texture);
    assert.deepEqual([map.image.width, map.image.height], [2, 3]);
    assert.equal(map.format, THREE.RGBAFormat);
    assert.equal(map.type, THREE.UnsignedByteType);
    assert.deepEqual(texelAt(map.image.data, 1), opaque(THEME.groundColor.green));
    assert.deepEqual(texelAt(map.image.data, 0), TRANSPARENT);
    assert.deepEqual(texelAt(map.image.data, 4), TRANSPARENT);
  });

  test('텍스처는 sRGB이고, 확대는 선형, 축소는 밉맵 선형이다', async () => {
    const { texture } = await incheonLikeLayer({ anisotropy: 8 });
    assert.equal(texture.colorSpace, THREE.SRGBColorSpace);
    assert.equal(texture.magFilter, THREE.LinearFilter);
    assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(texture.generateMipmaps, true);
    assert.equal(texture.anisotropy, 8);
    assert.equal(texture.needsUpdate, true);
  });

  test('메시 하나(draw call 1)이고, 바닥 색 순서에 깊이를 쓰지도 보지도 않는다', async () => {
    const layer = await incheonLikeLayer();
    const mesh = layer.object3d;
    assert.ok(mesh instanceof THREE.Mesh);
    assert.equal(mesh.children.length, 0);
    assert.equal(mesh.name, 'ground-color');
    assert.equal(mesh.renderOrder, FLAT_ORDER.groundColor);
    assert.equal(mesh.material.depthTest, false);
    assert.equal(mesh.material.depthWrite, false);
    assert.equal(mesh.geometry.index.length, 20 * 3);
    assert.equal(mesh.geometry.attributes.position.itemSize, 3);
    assert.equal(mesh.geometry.attributes.uv.itemSize, 2);
  });

  test('불투명 목록에 남아(도로·건물보다 먼저) 미리 곱한 알파로 섞는다', async () => {
    const { material } = (await incheonLikeLayer()).object3d;
    assert.ok(!material.transparent);
    assert.equal(material.blending, THREE.CustomBlending);
    assert.equal(material.blendSrc, THREE.OneFactor);
    assert.equal(material.blendDst, THREE.OneMinusSrcAlphaFactor);
    assert.ok(!material.premultipliedAlpha);
    assert.ok(material instanceof THREE.MeshBasicMaterial);
  });

  test('고르기(raycast)에서 빠진다', async () => {
    const mesh = (await incheonLikeLayer()).object3d;
    const hits = [];
    mesh.raycast({}, hits);
    assert.deepEqual(hits, []);
  });

  test('흰 모형에서는 색과 알파를 0으로 해 지금 바닥만 보이고, draw call은 그대로다', async () => {
    const layer = await incheonLikeLayer({ roofMode: 'white' });
    const { material } = layer.object3d;
    assert.equal(layer.shown(), false);
    assert.deepEqual([material.color.r, material.color.g, material.color.b, material.opacity], [0, 0, 0, 0]);
    assert.equal(layer.object3d.visible, true);
  });

  test('모드를 바꾸면 사진 색·팔레트에서 켜지고 흰 모형에서 꺼진다', async () => {
    const layer = await incheonLikeLayer();
    const { material } = layer.object3d;
    const look = () => [layer.shown(), material.color.r, material.opacity, layer.object3d.visible];
    assert.deepEqual(look(), [true, 1, 1, true]);
    layer.setRoofMode('white');
    assert.deepEqual(look(), [false, 0, 0, true]);
    layer.setRoofMode('palette');
    assert.deepEqual(look(), [true, 1, 1, true]);
    layer.setRoofMode('photo');
    assert.deepEqual(look(), [true, 1, 1, true]);
  });
});
