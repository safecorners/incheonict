import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  roadLabelCandidates, stationLabelCandidates, labelVisibleAt, labelBudget, declutter, estimateLabelWidth,
  MID_ROAD_MAX_DISTANCE_M, MINOR_ROAD_MAX_DISTANCE_M, QUIET_LABEL_LIMIT, NEAR_LABEL_DISTANCE_M, labelPlan,
} from '../src/layers/label-data.js';
import { toLocal, setOrigin } from '../src/geo/project.js';
import { projectToView } from '../src/camera-fit.js';

const ORIGIN = { lon: 126.7317, lat: 37.447 };
setOrigin(ORIGIN);

const east = (x_m, north_m = 0) => [ORIGIN.lon + x_m / (111320 * Math.cos((ORIGIN.lat * Math.PI) / 180)), ORIGIN.lat + north_m / 111320];

describe('roadLabelCandidates', () => {
  const nodes = {
    1: east(0), 2: east(1000), 3: east(2000), 4: east(4000), 5: east(4100),
    6: east(0, 500), 7: east(600, 500), 8: east(0, 900), 9: east(300, 900), 10: east(0, 1200), 11: east(900, 1200),
  };
  const roads = [
    { id: 'a', highway: 'primary', name: '남동대로', nodes: [1, 2, 3] },
    { id: 'b', highway: 'primary', name: '남동대로', nodes: [3, 4] },
    { id: 'c', highway: 'primary', name: '남동대로', nodes: [4, 5] },
    { id: 'd', highway: 'tertiary', name: '인하로', nodes: [6, 7] },
    { id: 'e', highway: 'residential', name: '골목길', nodes: [8, 9] },
    { id: 'f', highway: 'secondary', nodes: [10, 11] },
    { id: 'g', highway: 'tertiary', name: '길이긴보조로', nodes: [10, 11] },
  ];

  test('이름 있는 도로만 후보가 되고, 골목길은 minor 등급으로 들어간다', () => {
    const list = roadLabelCandidates(roads, nodes);
    assert.deepEqual([...new Set(list.map((c) => c.text))].sort(), ['골목길', '길이긴보조로', '남동대로', '인하로']);
    assert.ok(list.filter((c) => c.text === '골목길').every((c) => c.tier === 'minor'));
    assert.equal(list.at(-1).tier, 'minor');
  });

  test('같은 이름의 앵커는 spacing_m 이상 떨어져 있고, 짧은 조각은 앵커가 되지 않는다', () => {
    const anchors = roadLabelCandidates(roads, nodes, { spacing_m: 1500 }).filter((c) => c.text === '남동대로');
    assert.equal(anchors.length, 2);
    const xs = anchors.map((c) => c.anchor[0]).sort((p, q) => p - q);
    assert.ok(Math.abs(xs[0] - 1000) < 5 && Math.abs(xs[1] - 3000) < 5, `앵커 x = ${xs}`);
  });

  test('긴 way에는 spacing_m 간격으로 앵커가 여러 개 놓인다', () => {
    const anchors = roadLabelCandidates(roads, nodes, { spacing_m: 500 }).filter((c) => c.text === '남동대로');
    assert.equal(anchors.length, 8);
  });

  test('앵커는 way의 길이 중점(꺾인 선이어도 선 위)에 놓인다', () => {
    const bent = { 1: east(0), 2: east(1000), 3: east(1000, 1000) };
    const [c] = roadLabelCandidates([{ id: 'x', highway: 'primary', name: 'ㄱ로', nodes: [1, 2, 3] }], bent, { spacing_m: 5000 });
    const [ex, ez] = toLocal(east(1000));
    assert.ok(Math.hypot(c.anchor[0] - ex, c.anchor[1] - ez) < 5);
  });

  test('간선이 보조간선보다, 같은 등급에선 전체 길이가 긴 이름이 앞선다', () => {
    const list = roadLabelCandidates(roads, nodes, { spacing_m: 5000 });
    assert.equal(list[0].text, '남동대로');
    const mid = list.filter((c) => c.tier === 'mid').map((c) => c.text);
    assert.deepEqual(mid, ['길이긴보조로', '인하로']);
    for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].priority <= list[i].priority);
  });
});

describe('stationLabelCandidates', () => {
  test('소방서가 안전센터보다 앞서고, 글자는 이름 그대로다', () => {
    const list = stationLabelCandidates([
      { id: '1', name: '간석119안전센터', kind: '안전센터', coord: east(0) },
      { id: '2', name: '남동소방서', kind: '소방서', coord: east(100) },
    ]);
    assert.deepEqual(list.map((c) => c.text), ['남동소방서', '간석119안전센터']);
    assert.ok(list.every((c) => c.kind === 'station'));
    assert.ok(list[0].priority < list[1].priority);
  });
});

describe('labelVisibleAt', () => {
  test('센터와 간선 이름은 늘 후보, 보조간선과 골목길은 가까이 갔을 때만', () => {
    const far = MID_ROAD_MAX_DISTANCE_M * 2;
    const near = MID_ROAD_MAX_DISTANCE_M / 2;
    assert.ok(MINOR_ROAD_MAX_DISTANCE_M < MID_ROAD_MAX_DISTANCE_M);
    assert.equal(labelVisibleAt({ kind: 'station' }, far), true);
    assert.equal(labelVisibleAt({ kind: 'road', tier: 'major' }, far), true);
    assert.equal(labelVisibleAt({ kind: 'road', tier: 'mid' }, far), false);
    assert.equal(labelVisibleAt({ kind: 'road', tier: 'mid' }, near), true);
    assert.equal(labelVisibleAt({ kind: 'road', tier: 'minor' }, near), false);
    assert.equal(labelVisibleAt({ kind: 'road', tier: 'minor' }, MINOR_ROAD_MAX_DISTANCE_M / 2), true);
  });
});

describe('labelBudget', () => {
  test('가까울수록 많이 놓고, 위아래 한도가 있다', () => {
    const b = [40000, 24000, 8000, 2000, 500, 50].map(labelBudget);
    for (let i = 1; i < b.length; i++) assert.ok(b[i] >= b[i - 1], `예산 ${b.join(', ')}`);
    assert.ok(b[1] < b[2] && b[2] < b[3]);
    assert.ok(b[0] >= 10 && b.at(-1) <= 150);
    assert.ok(b.every(Number.isInteger));
  });
});

describe('labelPlan (보기와 거리에 따른 라벨 절제)', () => {
  const station = { kind: 'station' };
  const road = (tier) => ({ kind: 'road', tier });

  test('모형 보기, 1 km에서는 큰 길만 10개까지 쓴다', () => {
    const plan = labelPlan('model', 1000);
    assert.equal(QUIET_LABEL_LIMIT, 10);
    assert.equal(plan.max, 10);
    assert.deepEqual([station, road('major'), road('mid'), road('minor')].map(plan.allows), [false, true, false, false]);
  });

  test('700 m 안으로 다가가면 소방서 이름과 작은 길까지 전처럼 쓴다', () => {
    assert.equal(NEAR_LABEL_DISTANCE_M, 700);
    const plan = labelPlan('model', 700);
    assert.equal(plan.max, labelBudget(700));
    assert.deepEqual([station, road('major'), road('mid'), road('minor')].map(plan.allows), [true, true, true, true]);
  });

  test('«소방» 보기는 멀리서도 소방서 이름을 쓰고, 도로는 거리에 맞게 쓴다', () => {
    const plan = labelPlan('fire', 5000);
    assert.equal(plan.max, labelBudget(5000));
    assert.deepEqual([station, road('major'), road('mid'), road('minor')].map(plan.allows), [true, true, true, false]);
  });

  test('«어린이» 보기는 길 이름을 늘리고 소방서 이름은 쓰지 않는다', () => {
    const plan = labelPlan('children', 1000);
    assert.equal(plan.max, labelBudget(1000));
    assert.deepEqual([station, road('major'), road('mid'), road('minor')].map(plan.allows), [false, true, true, true]);
  });
});

describe('estimateLabelWidth', () => {
  test('한글은 영문·숫자보다 넓게 잡는다', () => {
    assert.ok(estimateLabelWidth('가나', 12) > estimateLabelWidth('ab', 12));
    assert.ok(estimateLabelWidth('남동소방서', 12) >= 5 * 12 * 0.9);
  });
});

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

describe('declutter', () => {
  const box = (cx, cy, w = 40, h = 16, text = `t${cx},${cy}`) => ({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2, text });

  test('앞선(우선순위 높은) 라벨을 두고 겹치는 뒤 라벨을 뺀다', () => {
    const placed = declutter([box(100, 100), box(110, 105), box(300, 100)], { width: 800, height: 600 });
    assert.deepEqual(placed, [0, 2]);
  });

  test('화면 밖으로 삐져나가는 라벨과 장애물(UI 패널)에 걸치는 라벨은 뺀다', () => {
    const placed = declutter([box(10, 100), box(400, 300), box(700, 595), box(100, 300)], {
      width: 800, height: 600, obstacles: [{ x0: 0, y0: 250, x1: 200, y1: 400 }],
    });
    assert.deepEqual(placed, [1]);
  });

  test('같은 글자는 sameTextGap_px보다 가까이 두 번 놓지 않는다', () => {
    const placed = declutter([box(100, 100, 40, 16, '부일로'), box(200, 100, 40, 16, '부일로'), box(400, 100, 40, 16, '부일로')], {
      width: 800, height: 600, sameTextGap_px: 200,
    });
    assert.deepEqual(placed, [0, 2]);
  });

  test('max개를 놓으면 멈춘다', () => {
    const placed = declutter([box(100, 100), box(300, 100), box(500, 100)], { width: 800, height: 600, max: 2 });
    assert.deepEqual(placed, [0, 1]);
  });

  test('padding_px만큼 띄워서 붙은 라벨도 겹친 것으로 본다', () => {
    const placed = declutter([box(100, 100), box(142, 100)], { width: 800, height: 600, padding_px: 4 });
    assert.deepEqual(placed, [0]);
  });
});

describe('실제 데이터 라벨 배치', () => {
  const read = (f) => JSON.parse(readFileSync(new URL(`../maps/processed/incheon/${f}`, import.meta.url), 'utf8'));
  const roads = read('roads.json');
  const nodes = read('nodes.json');
  const stations = read('stations.json');
  const win = read('window.json');
  const candidates = [...stationLabelCandidates(stations.stations), ...roadLabelCandidates(roads.roads, nodes.nodes)];
  const [fx, fz] = toLocal(win.focus.center);
  const W = 1440;
  const H = 900;
  const view = { fov_deg: 35, aspect: W / H, tilt_deg: 50 };

  function place(distance_m) {
    const rects = [];
    const order = [];
    candidates.forEach((c, i) => {
      if (!labelVisibleAt(c, distance_m)) return;
      const [nx, ny] = projectToView([c.anchor[0], 0, c.anchor[1]], [fx, 0, fz], distance_m, view);
      if (!Number.isFinite(nx)) return;
      const cx = ((nx + 1) / 2) * W;
      const cy = ((1 - ny) / 2) * H;
      const w = estimateLabelWidth(c.text, 12) + 10;
      rects.push({ x0: cx - w / 2, y0: cy - 10, x1: cx + w / 2, y1: cy + 10, text: c.text });
      order.push(i);
    });
    return declutter(rects, { width: W, height: H, padding_px: 2, sameTextGap_px: 240, max: labelBudget(distance_m) }).map((k) => rects[k]);
  }

  const levels = [24000, 8000, 2000].map(place);

  test('후보에 소방서·안전센터가 모두 있고 도로 이름 후보가 있다', () => {
    assert.equal(candidates.filter((c) => c.kind === 'station').length, stations.stations.length);
    assert.ok(candidates.filter((c) => c.kind === 'road').length > 50);
  });

  test('세 단계 모두 놓인 라벨끼리 겹치지 않는다', () => {
    for (const placed of levels) {
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!overlaps(placed[i], placed[j]));
    }
  });

  test('확대할수록 라벨이 늘어난다', () => {
    const n = levels.map((p) => p.length);
    assert.ok(n[0] > 0 && n[0] < n[1] && n[1] < n[2], `라벨 수 ${n.join(' → ')}`);
  });
});
