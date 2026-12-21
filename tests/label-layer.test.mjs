import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { FakeElement } from './fixtures/fake-dom.mjs';
import { LABEL_FADE_MS } from '../src/layers/label-data.js';

const { createLabelLayer } = await import('../src/layers/labels.js');

const TEXT = { measureText: (text) => ({ width: text.length * 10 }) };
globalThis.document = {
  createElement(tag) {
    const element = new FakeElement(tag);
    element.getContext = () => TEXT;
    element.classes = new Set();
    element.classList = { toggle: (name, on) => (on ? element.classes.add(name) : element.classes.delete(name)) };
    return element;
  },
};
globalThis.getComputedStyle = () => ({ fontFamily: 'sans-serif' });

const SIZE = { width: 1000, height: 800 };
const road = (text, x, y, tier = 'major') => ({ kind: 'road', tier, text, anchor: [x, y] });
const station = (text, x, y) => ({ kind: 'station', text, anchor: [x, y] });

function setup(candidates, { mode = 'model' } = {}) {
  const root = document.createElement('div');
  const labels = createLabelLayer(root, candidates, { isShown: () => true });
  labels.setMode(mode);
  const camera = { matrixWorld: { version: 0 }, projectionMatrix: { version: 0 } };
  const at = (distance_m, over = {}) => labels.update(camera, distance_m, { ...SIZE, moving: false, now_ms: 0, ...over });
  return { root, labels, camera, at, texts: () => labels.placed().map((p) => p.text) };
}
const moveCamera = (camera) => { camera.matrixWorld = { version: camera.matrixWorld.version + 1 }; };

describe('createLabelLayer (라벨 절제)', () => {
  test('모형 보기에서는 큰 길만, 10개까지 놓는다', () => {
    const majors = Array.from({ length: 14 }, (_, i) => road(`큰길${i}`, -0.8 + (i % 7) * 0.26, i < 7 ? 0.4 : -0.4));
    const { at, texts } = setup([station('남동소방서', 0, 0.7), ...majors, road('골목', 0, -0.8, 'minor')]);
    at(1000);
    assert.equal(texts().length, 10);
    assert.ok(texts().every((t) => t.startsWith('큰길')));
  });

  test('보기를 «소방»으로 바꾸면 다음 갱신에서 소방서 이름이 나온다', () => {
    const { labels, at, texts } = setup([station('남동소방서', 0, 0.7), road('남동대로', 0, 0)]);
    at(1000);
    assert.deepEqual(texts(), ['남동대로']);
    labels.setMode('fire');
    at(1000);
    assert.deepEqual(texts(), ['남동소방서', '남동대로']);
  });

  test('움직이면 흐려지고, 160 ms가 지나면 자리를 계산하지 않는다', () => {
    const { root, camera, at } = setup([road('남동대로', 0, 0)]);
    at(1000);
    assert.equal(LABEL_FADE_MS, 160);
    moveCamera(camera);
    assert.equal(at(1000, { moving: true, now_ms: 1000 }), true);
    assert.ok(root.classes.has('moving'));
    moveCamera(camera);
    assert.equal(at(1000, { moving: true, now_ms: 1160 }), true);
    moveCamera(camera);
    assert.equal(at(1000, { moving: true, now_ms: 1161 }), false);
  });

  test('멈추면 그 프레임에 자리를 다시 잡고 돌아온다', () => {
    const { root, camera, at } = setup([road('남동대로', 0, 0)]);
    at(1000, { moving: true, now_ms: 0 });
    moveCamera(camera);
    at(1000, { moving: true, now_ms: 5000 });
    assert.equal(at(1000, { moving: false, now_ms: 5016 }), true);
    assert.equal(root.classes.has('moving'), false);
  });
});
