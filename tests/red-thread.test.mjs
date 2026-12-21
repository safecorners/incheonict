import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { setOrigin, toLocal } from '../src/geo/project.js';
import { THEME } from '../src/theme.js';

const { NEAREST_NOTICE, createNearest, createRedThread, distanceText, nearestRows } = await import('../src/layers/red-thread.js');
const { SELECTION_LAYER } = await import('../src/render/view-layers.js');

const ORIGIN = { lon: 126.66, lat: 37.485 };
setOrigin(ORIGIN);

const readProcessed = (name) => JSON.parse(readFileSync(new URL(`../maps/processed/incheon/${name}.json`, import.meta.url), 'utf8'));
const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

const hydrant = (coord, extra) => ({ id: 'h', type: '소화전', subtype: '지상식', coord, ...extra });
const station = (coord, extra) => ({ id: 's', kind: '안전센터', name: '구월119안전센터', coord, ...extra });
const NEAR = [126.7, 37.45];
const FAR = [126.71, 37.46];

function bruteForce(items, [x, z]) {
  return items
    .map((item) => {
      const at = toLocal(item.coord);
      return { at, distance_m: Math.hypot(at[0] - x, at[1] - z) };
    })
    .sort((a, b) => a.distance_m - b.distance_m)[0];
}

describe('createNearest (가장 가까운 소화전과 119안전센터)', () => {
  test('실제 자료에서 전수 비교와 같은 대상과 거리를 고른다', () => {
    const { hydrants } = readProcessed('hydrants');
    const { stations } = readProcessed('stations');
    const nearestTo = createNearest({ hydrants, stations });
    const onlyHydrants = hydrants.filter((h) => h.type === '소화전');
    const onlyCenters = stations.filter((s) => s.kind === '안전센터');
    for (let i = 0; i < 40; i++) {
      const from = toLocal([126.6 + 0.004 * i, 37.36 + 0.005 * i]);
      const nearest = nearestTo(from);
      for (const [found, items] of [[nearest.hydrant, onlyHydrants], [nearest.station, onlyCenters]]) {
        const expected = bruteForce(items, from);
        assert.ok(Math.abs(found.distance_m - expected.distance_m) < 1e-6);
        assert.deepEqual(found.at, expected.at);
      }
    }
  });

  test('급수탑·저수조·비상소화장치는 소화전으로 치지 않고, 소방서는 119안전센터로 치지 않는다', () => {
    const nearestTo = createNearest({
      hydrants: [hydrant(NEAR, { type: '급수탑' }), hydrant(NEAR, { type: '저수조' }), hydrant(NEAR, { type: '비상소화장치' }), hydrant(FAR)],
      stations: [station(NEAR, { kind: '소방서' }), station(FAR)],
    });
    const { hydrant: h, station: s } = nearestTo(toLocal(NEAR));
    assert.deepEqual(h.at, toLocal(FAR));
    assert.deepEqual(s.at, toLocal(FAR));
  });

  test('이름은 소화전의 형식과 안전센터의 이름이다', () => {
    const nearest = createNearest({ hydrants: [hydrant(NEAR)], stations: [station(FAR)] })(toLocal(NEAR));
    assert.equal(nearest.hydrant.name, '지상식');
    assert.equal(nearest.station.name, '구월119안전센터');
  });

  test('대상이 하나도 없으면 null이다', () => {
    assert.deepEqual(createNearest({ hydrants: [], stations: [] })([0, 0]), { hydrant: null, station: null });
  });
});

describe('nearestRows (카드에 적는 직선거리)', () => {
  test('1 km 아래는 m, 그 위는 소수 한 자리 km로 적는다', () => {
    assert.equal(distanceText(41.6), '42 m');
    assert.equal(distanceText(999.4), '999 m');
    assert.equal(distanceText(999.6), '1.0 km');
    assert.equal(distanceText(1249), '1.2 km');
  });

  test('두 거리와 함께 직선거리(도로 거리·출동 시간 아님)라고 밝힌다', () => {
    assert.equal(NEAREST_NOTICE, '직선거리(도로 거리·출동 시간 아님)');
    assert.deepEqual(nearestRows({ hydrant: { name: '지상식', distance_m: 42 }, station: { name: '구월119안전센터', distance_m: 1200 } }), [
      ['가까운 소화전', '42 m · 지상식'],
      ['가까운 119안전센터', '1.2 km · 구월119안전센터'],
      ['거리 기준', NEAREST_NOTICE],
    ]);
  });

  test('대상이 없으면 그 줄을 빼고, 둘 다 없으면 고지도 뺀다', () => {
    assert.deepEqual(nearestRows({ hydrant: null, station: { name: '가', distance_m: 5 } }).map(([label]) => label), ['가까운 119안전센터', '거리 기준']);
    assert.deepEqual(nearestRows({ hydrant: null, station: null }), []);
  });
});

describe('createRedThread (붉은 실)', () => {
  const RADII = { shared: 10, hydrant: 4 };
  const tied = () => {
    const thread = createRedThread();
    thread.setMarkerScale(RADII);
    thread.show({ from: [0, 30, 0], to: [[300, 400], [0, -1000]] });
    return thread;
  };
  const shown = (thread) => thread.object3d.children.filter((o) => o.visible);

  test('보여 주기 전에는 숨어 있고, 고른 것이 없으면 다시 숨는다', () => {
    const thread = createRedThread();
    assert.equal(thread.object3d.visible, false);
    thread.show({ from: [0, 30, 0], to: [[300, 400]] });
    assert.equal(thread.object3d.visible, true);
    thread.show(null);
    assert.equal(thread.object3d.visible, false);
  });

  test('실은 두 끝의 한가운데에 놓이고, 길이는 두 끝의 거리와 같다', () => {
    const [toHydrant, toStation] = shown(tied()).filter((o) => o.name === 'red-thread');
    assert.ok(Math.abs(toHydrant.scale.y - Math.hypot(300, 30, 400)) < 1e-9);
    assert.ok(Math.abs(toStation.scale.y - Math.hypot(30, 1000)) < 1e-9);
    assert.deepEqual(toHydrant.position.toArray(), [150, 15, 200]);
    const { x, y, z } = toHydrant.quaternion.turnedTo;
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-9);
    assert.ok(Math.abs(x / z - 0.75) < 1e-9);
  });

  test('두 끝이 한 점에 겹쳐도 방향과 크기가 유한하다', () => {
    const thread = tied();
    thread.show({ from: [300, 0, 400], to: [[300, 400]] });
    const [line] = shown(thread).filter((o) => o.name === 'red-thread');
    const { x, y, z } = line.quaternion.turnedTo;
    assert.deepEqual([x, y, z, line.scale.y], [0, 0, 0, 0]);
  });

  test('매듭은 건물 하나와 대상 수만큼 있고, 대상이 줄면 남는 실과 매듭을 숨긴다', () => {
    const thread = tied();
    assert.equal(shown(thread).filter((o) => o.name === 'red-knot').length, 3);
    thread.show({ from: [0, 30, 0], to: [[300, 400]] });
    assert.equal(shown(thread).filter((o) => o.name === 'red-thread').length, 1);
    assert.equal(shown(thread).filter((o) => o.name === 'red-knot').length, 2);
  });

  test('화면 배율에 따라 굵기가 바뀌고 길이 방향은 그대로다', () => {
    const thread = tied();
    const [line] = shown(thread).filter((o) => o.name === 'red-thread');
    const thin = line.scale.x;
    thread.setMarkerScale({ shared: 20, hydrant: 8 });
    assert.ok(Math.abs(line.scale.x / thin - 2) < 1e-9);
    assert.equal(line.scale.x, line.scale.z);
    assert.ok(line.scale.x < 20, '핀보다 가늘다');
  });

  test('선택 덧칠 레이어에만 있어 현상 표본에 들어가지 않고, 클릭을 가로채지 않는다', () => {
    const thread = tied();
    for (const mesh of thread.object3d.children) {
      assert.equal(mesh.layers.mask, 1 << SELECTION_LAYER);
      const hits = [];
      mesh.raycast({}, hits);
      assert.deepEqual(hits, []);
      assert.equal(mesh.material.depthTest, false);
    }
  });

  test('색은 테마의 소방 빨강이다', () => {
    assert.equal(tied().object3d.children[0].material.color, THEME.scene.redThread);
    assert.equal(THEME.scene.redThread, THEME.scene.facilities.station);
  });
});

describe('app.js 연결 (붉은 실)', () => {
  test('눌러서 고른 카드에만 실을 잇고, 마우스를 올렸을 때는 잇지 않는다', () => {
    assert.match(appSource, /redThread\.show\(pinned \? c\?\.thread \?\? null : null\)/);
    assert.match(appSource, /showSelection\(hitInfo, \{ pinned: pin \}\)/);
  });

  test('실이 바뀌어도 현상을 되돌리지 않고 선택 덧칠만 다시 그린다', () => {
    const body = appSource.match(/function showSelection\([\s\S]*?\n\}/)[0];
    assert.match(body, /selectionChanged\(/);
    assert.doesNotMatch(body, /redevelop/);
  });
});
