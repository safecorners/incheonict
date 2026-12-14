import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  SHEET_MARGIN_WEST_M, SHEET_MARGIN_NORTH_M, ORTHO_PIXEL_SIZE_M,
  sheetLonLatBounds, sheetEpsg5186Bounds, sheetImageOrigin,
  pixelToEpsg5186, pixelCenterToEpsg5186, epsg5186ToPixel, epsg5186ToPixelIndex,
} from '../scripts/lib/ngii-sheet.mjs';
import { wgs84ToEpsg5186 } from '../src/geo/tm.js';

const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} ≠ ${expected} ± ${tolerance}`);

function assertBounds(actual, expected) {
  for (const key of ['west', 'south', 'east', 'north']) near(actual[key], expected[key], 1e-12, key);
}

describe('sheetLonLatBounds: 도엽 번호 → 위경도 범위', () => {
  test('1:50,000 도엽 37611은 37°15′~37°30′N, 126°30′~126°45′E', () => {
    assertBounds(sheetLonLatBounds('37611'), { west: 126.5, south: 37.25, east: 126.75, north: 37.5 });
  });

  test('1:50,000 도엽 번호 01은 1°×1° 칸의 북서쪽, 16은 남동쪽 15′×15′', () => {
    assertBounds(sheetLonLatBounds('37601'), { west: 126, south: 37.75, east: 126.25, north: 38 });
    assertBounds(sheetLonLatBounds('37616'), { west: 126.75, south: 37, east: 127, north: 37.25 });
    assertBounds(sheetLonLatBounds('37604'), { west: 126.75, south: 37.75, east: 127, north: 38 });
  });

  test('1:5,000 도엽 37611005는 37.475~37.5°N, 126.6~126.625°E', () => {
    assertBounds(sheetLonLatBounds('37611005'), { west: 126.6, south: 37.475, east: 126.625, north: 37.5 });
  });

  test('1:5,000 도엽 37611015는 37611005 바로 남쪽', () => {
    assertBounds(sheetLonLatBounds('37611015'), { west: 126.6, south: 37.45, east: 126.625, north: 37.475 });
  });

  test('1:5,000 도엽 001은 1:50,000 도엽의 북서쪽, 100은 남동쪽 1.5′×1.5′', () => {
    assertBounds(sheetLonLatBounds('37611001'), { west: 126.5, south: 37.475, east: 126.525, north: 37.5 });
    assertBounds(sheetLonLatBounds('37611100'), { west: 126.725, south: 37.25, east: 126.75, north: 37.275 });
  });

  test('숫자로 줘도 같은 범위다', () => {
    assert.deepEqual(sheetLonLatBounds(37611005), sheetLonLatBounds('37611005'));
  });

  test('잘못된 번호는 오류를 낸다', () => {
    for (const bad of ['', '3761', '376110', '3761100', '376110050', '37611a05', ' 37611005', '37600', '37617', '37611000', '37611101', '32611', '39611', '37311', null, undefined, 37611.5]) {
      assert.throws(() => sheetLonLatBounds(bad), /도엽 번호/, String(bad));
    }
  });
});

describe('sheetEpsg5186Bounds: 네 꼭짓점을 EPSG:5186으로 바꾼 경계 상자', () => {
  test('37611005의 최소 E와 최대 N은 process-log에 잰 값이다', () => {
    const box = sheetEpsg5186Bounds('37611005');
    near(box.minE, 164617.96, 0.01, 'minE');
    near(box.maxN, 544579.29, 0.01, 'maxN');
  });

  test('37611015의 최소 E와 최대 N', () => {
    const box = sheetEpsg5186Bounds('37611015');
    near(box.minE, 164606.18, 0.01, 'minE');
    near(box.maxN, 541804.60, 0.01, 'maxN');
  });

  test('네 꼭짓점의 최소·최대이고, 크기는 약 2,222 × 2,784 m', () => {
    const { west, south, east, north } = sheetLonLatBounds('37611005');
    const corners = [[west, south], [west, north], [east, south], [east, north]].map(wgs84ToEpsg5186);
    const box = sheetEpsg5186Bounds('37611005');
    assert.equal(box.minE, Math.min(...corners.map(([e]) => e)));
    assert.equal(box.maxE, Math.max(...corners.map(([e]) => e)));
    assert.equal(box.minN, Math.min(...corners.map(([, n]) => n)));
    assert.equal(box.maxN, Math.max(...corners.map(([, n]) => n)));
    near(box.maxE - box.minE, 2222, 1, '폭');
    near(box.maxN - box.minN, 2784, 1, '높이');
  });
});

describe('sheetImageOrigin: 이미지 왼쪽 위 모서리', () => {
  test('여백과 픽셀 크기는 이름 붙은 상수다', () => {
    assert.equal(SHEET_MARGIN_WEST_M, 50);
    assert.equal(SHEET_MARGIN_NORTH_M, 49);
    assert.equal(ORTHO_PIXEL_SIZE_M, 0.25);
  });

  test('원점은 (최소 E − 50, 최대 N + 49)', () => {
    for (const sheet of ['37611005', '37611015']) {
      const box = sheetEpsg5186Bounds(sheet);
      assert.deepEqual(sheetImageOrigin(sheet), { e: box.minE - 50, n: box.maxN + 49 });
    }
  });

  test('37611005 원점은 164,567.96 / 544,628.29 (± 0.01 m)', () => {
    const origin = sheetImageOrigin('37611005');
    near(origin.e, 164567.96, 0.01, 'E');
    near(origin.n, 544628.29, 0.01, 'N');
  });

  test('37611015 원점은 164,556.18 / 541,853.60 (± 0.01 m)', () => {
    const origin = sheetImageOrigin('37611015');
    near(origin.e, 164556.18, 0.01, 'E');
    near(origin.n, 541853.60, 0.01, 'N');
  });
});

describe('픽셀 ↔ EPSG:5186 (픽셀 모서리 기준, 0.25 m)', () => {
  const origin = sheetImageOrigin('37611005');

  test('픽셀 (0, 0)의 왼쪽 위 모서리가 원점이고, 열은 동쪽, 행은 남쪽으로 0.25 m씩', () => {
    assert.deepEqual(pixelToEpsg5186(origin, [0, 0]), [origin.e, origin.n]);
    const [e, n] = pixelToEpsg5186(origin, [4, 8]);
    near(e - origin.e, 1, 1e-9, '열 4');
    near(origin.n - n, 2, 1e-9, '행 8');
  });

  test('픽셀 중심은 모서리에서 동쪽·남쪽으로 0.125 m', () => {
    const [e, n] = pixelCenterToEpsg5186(origin, [0, 0]);
    near(e - origin.e, 0.125, 1e-9, 'E');
    near(origin.n - n, 0.125, 1e-9, 'N');
  });

  test('epsg5186ToPixel은 모서리 기준 연속 픽셀 좌표를 돌려준다', () => {
    const [col, row] = epsg5186ToPixel(origin, [origin.e + 10.1, origin.n - 3.3]);
    near(col, 40.4, 1e-6, 'col');
    near(row, 13.2, 1e-6, 'row');
  });

  test('epsg5186ToPixelIndex는 그 좌표가 든 픽셀 번호(내림)다', () => {
    assert.deepEqual(epsg5186ToPixelIndex(origin, [origin.e + 10.1, origin.n - 3.3]), [40, 13]);
    assert.deepEqual(epsg5186ToPixelIndex(origin, [origin.e - 0.01, origin.n + 0.01]), [-1, -1]);
  });

  test('픽셀 중심 → 좌표 → 픽셀 번호 왕복이 같은 픽셀이다 (이미지 전체 범위)', () => {
    for (const col of [0, 1, 37, 4643, 9286, 9287]) {
      for (const row of [0, 1, 59, 5765, 11530, 11531]) {
        assert.deepEqual(epsg5186ToPixelIndex(origin, pixelCenterToEpsg5186(origin, [col, row])), [col, row]);
      }
    }
  });

  test('좌표 → 연속 픽셀 → 좌표 왕복 오차가 1e-6 m 미만', () => {
    for (const point of [[165000.123, 543000.456], [166800.5, 541800.25], [origin.e, origin.n]]) {
      const [e, n] = pixelToEpsg5186(origin, epsg5186ToPixel(origin, point));
      near(e, point[0], 1e-6, 'E');
      near(n, point[1], 1e-6, 'N');
    }
  });

  test('이미지 오른쪽 아래 모서리는 원점에서 2,322 × 2,883 m', () => {
    const [e, n] = pixelToEpsg5186(origin, [9288, 11532]);
    near(e - origin.e, 2322, 1e-6, '폭');
    near(origin.n - n, 2883, 1e-6, '높이');
  });
});
