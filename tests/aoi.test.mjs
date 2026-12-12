import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createAoi, aoiFromBoundary } from '../src/geo/aoi.js';
import { pointInGeometry } from '../src/geo/polygon.js';

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const polygon = (...rings) => ({ type: 'Polygon', coordinates: rings });
const multi = (...polys) => ({ type: 'MultiPolygon', coordinates: polys });

describe('createAoi (포함 중 하나 안 + 제외 어디에도 없음)', () => {
  test('포함 폴리곤 안의 점은 안, 밖의 점은 밖이다', () => {
    const aoi = createAoi({ include: [polygon(square(0, 0, 10, 10))] });
    assert.equal(aoi.contains([5, 5]), true);
    assert.equal(aoi.contains([15, 5]), false);
    assert.equal(aoi.contains([5, -1]), false);
  });

  test('구멍 안의 점은 밖이다', () => {
    const aoi = createAoi({ include: [polygon(square(0, 0, 10, 10), square(4, 4, 6, 6))] });
    assert.equal(aoi.contains([5, 5]), false);
    assert.equal(aoi.contains([2, 5]), true);
  });

  test('여러 조각(MultiPolygon)과 여러 포함 경계 중 하나에만 들어도 안이다', () => {
    const aoi = createAoi({
      include: [multi([square(0, 0, 1, 1)], [square(5, 5, 6, 6)]), polygon(square(1, 0, 2, 1))],
    });
    assert.equal(aoi.contains([0.5, 0.5]), true);
    assert.equal(aoi.contains([5.5, 5.5]), true);
    assert.equal(aoi.contains([1.5, 0.5]), true);
    assert.equal(aoi.contains([3, 3]), false);
  });

  test('제외 경계 안의 점은 포함 경계 안에 있어도 밖이다', () => {
    const aoi = createAoi({
      include: [polygon(square(0, 0, 10, 10))],
      exclude: [polygon(square(0, 0, 3, 3))],
    });
    assert.equal(aoi.contains([1, 1]), false);
    assert.equal(aoi.contains([5, 5]), true);
  });

  test('aoiFromBoundary: 경계 파일의 geometry를 포함, exclude를 제외로 쓴다', () => {
    const aoi = aoiFromBoundary({ geometry: polygon(square(0, 0, 10, 10)), exclude: [{ name: 'x', geometry: polygon(square(0, 0, 3, 3)) }] });
    assert.equal(aoi.contains([1, 1]), false);
    assert.equal(aoi.contains([5, 5]), true);
    assert.equal(aoiFromBoundary({ geometry: polygon(square(0, 0, 10, 10)) }).contains([1, 1]), true);
  });

  test('포함 경계가 없으면 실패한다', () => {
    assert.throws(() => createAoi({ include: [] }), /포함 경계/);
  });

  test('bbox는 포함 경계들의 범위다 (제외는 넓히지 않는다)', () => {
    const aoi = createAoi({
      include: [polygon(square(0, 0, 2, 1)), polygon(square(3, -1, 4, 0))],
      exclude: [polygon(square(-5, -5, 5, 5))],
    });
    assert.deepEqual(aoi.bbox, [0, -1, 4, 1]);
  });

  test('들쭉날쭉한 폴리곤에서 pointInGeometry와 같은 답을 낸다 (띠 색인이 판정을 바꾸지 않는다)', () => {
    const ring = [];
    for (let i = 0; i < 360; i++) {
      const t = (i / 360) * 2 * Math.PI;
      const r = 1 + 0.35 * Math.sin(7 * t) + 0.15 * Math.cos(23 * t);
      ring.push([r * Math.cos(t), r * Math.sin(t)]);
    }
    ring.push(ring[0]);
    const hole = square(-0.2, -0.2, 0.2, 0.2);
    const geom = polygon(ring, hole);
    const aoi = createAoi({ include: [geom] });
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 3.2 - 1.6;
    for (let i = 0; i < 5000; i++) {
      const p = [rand(), rand()];
      assert.equal(aoi.contains(p), pointInGeometry(p, geom), `${p}`);
    }
  });

  test('띠 경계와 bbox 끝에 놓인 점도 pointInGeometry와 같다', () => {
    const geom = polygon([[0, 0], [4, 0], [4, 4], [2, 2], [0, 4], [0, 0]]);
    const aoi = createAoi({ include: [geom] });
    for (const y of [0, 1, 2, 3, 4]) {
      for (const x of [0.5, 1, 1.5, 2, 2.5, 3.5]) {
        assert.equal(aoi.contains([x, y]), pointInGeometry([x, y], geom), `${[x, y]}`);
      }
    }
  });
});

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../scripts/lib/common.mjs';

const INCHEON_BOUNDARY = join(ROOT, 'maps', 'processed', 'incheon', 'boundary.json');

describe('인천 내륙 AOI (maps/processed/incheon/boundary.json)', { skip: !existsSync(INCHEON_BOUNDARY) && '정제 결과 없음' }, () => {
  const boundary = () => JSON.parse(readFileSync(INCHEON_BOUNDARY, 'utf8'));
  const aoiOf = (b) => createAoi({ include: [b.geometry], exclude: b.exclude.map((e) => e.geometry) });

  test('남동구청·부평역·인천시청·송도는 안이다', () => {
    const aoi = aoiOf(boundary());
    for (const [name, p] of Object.entries({ 남동구청: [126.7313, 37.4475], 부평역: [126.7236, 37.4895], 인천시청: [126.7052, 37.4563], 송도: [126.6563, 37.3925] })) {
      assert.equal(aoi.contains(p), true, name);
    }
  });

  test('영종도 공항·강화읍·서울시청·부천시청은 밖이다', () => {
    const aoi = aoiOf(boundary());
    for (const [name, p] of Object.entries({ 인천공항: [126.4407, 37.4602], 강화읍: [126.4880, 37.7470], 서울시청: [126.9780, 37.5665], 부천시청: [126.7660, 37.5035] })) {
      assert.equal(aoi.contains(p), false, name);
    }
  });

  test('포함은 강화·옹진·영종을 뺀 8개 구, 제외는 영종구다', () => {
    const b = boundary();
    assert.deepEqual(b.districts.map((d) => d.name).sort(), ['검단구', '계양구', '남동구', '미추홀구', '부평구', '서해구', '연수구', '제물포구'].sort());
    assert.deepEqual(b.exclude.map((d) => d.name), ['영종구']);
  });
});
