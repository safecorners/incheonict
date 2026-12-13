import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { LAYER_ORDER, sortLayers } from '../src/layers/order.js';

const layer = (id) => ({ id });

describe('LAYER_ORDER (레이어 패널 목록 순서)', () => {
  test('도로, 건물, 소화전·급수탑, 소방서·안전센터, 어린이보호구역 순이다', () => {
    assert.deepEqual(LAYER_ORDER, ['roads', 'buildings', 'hydrants', 'stations', 'schoolzones']);
  });
});

describe('sortLayers', () => {
  test('app.js가 만드는 순서(도로, 시설 셋, 건물)를 LAYER_ORDER 순으로 돌려준다', () => {
    const made = ['roads', 'hydrants', 'stations', 'schoolzones', 'buildings'].map(layer);
    assert.deepEqual(sortLayers(made).map((l) => l.id), LAYER_ORDER);
  });

  test('받은 배열은 바꾸지 않고 같은 레이어 객체를 담은 새 배열을 돌려준다', () => {
    const made = ['schoolzones', 'stations', 'hydrants', 'buildings', 'roads'].map(layer);
    const before = made.map((l) => l.id);
    const sorted = sortLayers(made);
    assert.notEqual(sorted, made);
    assert.deepEqual(made.map((l) => l.id), before);
    assert.ok(sorted.every((l) => made.includes(l)));
  });

  test('목록에 없는 id가 있으면 그 id를 대고 멈춘다', () => {
    const made = [...LAYER_ORDER, 'rivers'].map(layer);
    assert.throws(() => sortLayers(made), /rivers/);
  });

  test('빠진 id가 있으면 그 id를 대고 멈춘다', () => {
    const made = LAYER_ORDER.filter((id) => id !== 'buildings').map(layer);
    assert.throws(() => sortLayers(made), /buildings/);
  });

  test('같은 id가 두 번 있으면 멈춘다', () => {
    const made = [...LAYER_ORDER, 'roads'].map(layer);
    assert.throws(() => sortLayers(made), /roads/);
  });
});
