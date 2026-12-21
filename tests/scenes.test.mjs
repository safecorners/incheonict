import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT } from '../scripts/lib/common.mjs';
import { toLocal } from '../src/geo/project.js';
import { SCENES, SCENE_FLAG, bearingOf, isAtScene, nearestIsoBearing, sceneCamera, tiltOf } from '../src/camera-fit.js';
import { PAGE_FLAGS, pageFlagsFor } from '../src/techniques/registry.js';
import { parseFlags, reloadHref } from '../src/techniques/flags.js';

const ORIGIN = { lon: 126.66, lat: 37.485 };
const FIT = { target: [1000, 0, -700], position: [1000, 34000, 40000] };
const NEAR_SCENES = SCENES.filter((s) => s.camera);
const minus = (a, b) => a.map((v, i) => v - b[i]);

describe('장면 (?scene=)', () => {
  test('구월동 · 제물포 · 남동공단 · 송도 · 인천 전체 순서이고 기본은 구월동이다', () => {
    assert.deepEqual(SCENES.map((s) => [s.value, s.label]), [
      ['guwol', '구월동'], ['jemulpo', '제물포'], ['namdong', '남동공단'], ['songdo', '송도'], ['incheon', '인천 전체'],
    ]);
    assert.equal(SCENE_FLAG.default, 'guwol');
    assert.equal(parseFlags('', PAGE_FLAGS).state.scene, 'guwol');
  });

  test('?scene=으로 고르고, 모르는 장면은 무시하고 목록에 남긴다', () => {
    for (const { value } of SCENES) assert.equal(parseFlags(`?scene=${value}`, PAGE_FLAGS).state.scene, value);
    const { state, unknown } = parseFlags('?scene=seoul&songdo', PAGE_FLAGS);
    assert.deepEqual([state.scene, unknown], ['guwol', ['scene=seoul', 'songdo']]);
  });

  test('성능 측정(#perf)은 적지 않으면 인천 전체에서 재고, 적으면 그 장면에서 잰다', () => {
    const measuring = pageFlagsFor({ view: 'fit' });
    assert.equal(parseFlags('', measuring).state.scene, 'incheon');
    assert.equal(parseFlags('?scene=songdo', measuring).state.scene, 'songdo');
    assert.equal(pageFlagsFor(null), PAGE_FLAGS);
    assert.equal(reloadHref('https://example.test/#perf', parseFlags('?worker=off', measuring).state, measuring), 'https://example.test/?worker=off#perf');
  });

  test('인천 전체는 화면에 맞춘 처음 자리 그대로다', () => {
    assert.equal(sceneCamera('incheon', FIT, ORIGIN), FIT);
  });

  test('가까운 장면은 남서쪽에서 내려다봐, 원근과 아이소메트릭이 같은 쪽을 본다', () => {
    assert.equal(NEAR_SCENES.length, 4);
    for (const { value, camera } of NEAR_SCENES) {
      const { target, position } = sceneCamera(value, FIT, ORIGIN);
      const offset = minus(position, target);
      const [x, z] = toLocal(camera.center, ORIGIN);
      assert.deepEqual(target, [x, 0, z]);
      assert.ok(Math.abs(Math.hypot(...offset) - camera.distance_m) < 1e-6);
      assert.ok(Math.abs(bearingOf(offset) - 225) < 1e-6);
      assert.equal(nearestIsoBearing(bearingOf(offset)), 225);
      assert.ok(tiltOf(offset) > 40 && tiltOf(offset) < 60);
      assert.ok(camera.distance_m >= 700 && camera.distance_m <= 2500, value);
    }
  });
});

describe('isAtScene (장면 라디오를 켜 둘지)', () => {
  const scene = sceneCamera('guwol', FIT, ORIGIN);
  const distance_m = Math.hypot(...minus(scene.position, scene.target));

  test('막 옮겨 온 자리는 그 장면이고, 제자리에서 돌려도 그 장면이다', () => {
    assert.equal(isAtScene(scene, { target: scene.target, distance_m }), true);
  });

  test('멀리 옮기거나 크게 확대하면 그 장면이 아니다', () => {
    const [x, y, z] = scene.target;
    assert.equal(isAtScene(scene, { target: [x + distance_m * 0.02, y, z], distance_m }), true);
    assert.equal(isAtScene(scene, { target: [x + distance_m * 0.2, y, z], distance_m }), false);
    assert.equal(isAtScene(scene, { target: scene.target, distance_m: distance_m * 0.7 }), false);
    assert.equal(isAtScene(scene, { target: scene.target, distance_m: distance_m * 1.4 }), false);
  });
});

const PROCESSED = join(ROOT, 'maps', 'processed', 'incheon', 'buildings.json');
describe('장면의 초점과 건물 (maps/processed/incheon)', { skip: !existsSync(PROCESSED) && '정제 결과 없음' }, () => {
  const { buildings } = JSON.parse(readFileSync(PROCESSED, 'utf8'));
  const corners = buildings.map((b) => ({ at: toLocal(b.ring[0], ORIGIN), address: b.address ?? '' }));
  const within = ([x, z], radius_m) => corners.filter(({ at }) => Math.hypot(at[0] - x, at[1] - z) <= radius_m);

  test('가까운 장면 네 곳 모두 초점에서 450 m 안에 건물이 있다', () => {
    for (const { value, camera } of NEAR_SCENES) assert.ok(within(toLocal(camera.center, ORIGIN), 450).length >= 20, value);
  });

  test('구월동 장면의 건물은 거의 모두 구월동이다', () => {
    const near = within(toLocal(SCENES[0].camera.center, ORIGIN), 450);
    assert.ok(near.filter(({ address }) => address.includes('구월동')).length > near.length * 0.9);
  });
});
