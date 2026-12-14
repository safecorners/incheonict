import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { parseSmokeArgs, firstScreenProblems, menuProblems, overlappingPairs, opensUpwardProblems, infoWithPanelProblems, layerListProblems, markerPxProblems, smokeRoute, compareShotName, compareShotPlan, topViewCamera, roofModeProblems, compareViewProblems, groundColorProblems, COMPARE_VIEW_SETUP, ISO_COMPARE_BEARING_DEG, FIRST_SCREEN, LAYER_LIST, NEAR_VIEW_M, COMPARE_VIEWS, ROOF_MODE_ORDER, TOP_VIEW } from '../scripts/lib/smoke-ui.mjs';
import { LAYER_ORDER } from '../src/layers/order.js';
import { ROOF_MODES } from '../src/layers/roof-color.js';

const box = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });

describe('parseSmokeArgs', () => {
  test('기본은 데스크톱 1440×813, 인천 빌드 결과다', () => {
    const o = parseSmokeArgs([]);
    assert.deepEqual(o.viewport, [1440, 813]);
    assert.match(o.url, /^file:\/\/.*dist\/incheon-map\.html$/);
  });

  test('--viewport 375x812와 --url을 받는다', () => {
    const o = parseSmokeArgs(['--viewport', '375x812', '--url', 'http://localhost:8765/']);
    assert.deepEqual(o.viewport, [375, 812]);
    assert.equal(o.url, 'http://localhost:8765/');
  });

  test('잘못된 크기와 모르는 옵션은 멈춘다', () => {
    assert.throws(() => parseSmokeArgs(['--viewport', 'big']), /--viewport/);
    assert.throws(() => parseSmokeArgs(['--zoom', '2']), /--zoom/);
  });
});

describe('firstScreenProblems (처음 화면에 보이는 요소)', () => {
  const ok = { title: box(20, 16, 200, 90), menu: box(1270, 16, 1424, 60), source: box(500, 780, 940, 800), panels: null, info: null };

  test('처음 화면은 제목, 버튼 줄, 출처뿐이다', () => {
    assert.deepEqual(FIRST_SCREEN, ['title', 'menu', 'source']);
    assert.deepEqual(firstScreenProblems(ok), []);
  });

  test('그 밖의 요소가 보이면 이름을 대고 실패한다', () => {
    assert.deepEqual(firstScreenProblems({ ...ok, panels: box(1100, 72, 1424, 300) }), ['처음 화면에 panels가 보입니다']);
  });

  test('있어야 할 요소가 보이지 않으면 실패한다', () => {
    assert.deepEqual(firstScreenProblems({ ...ok, menu: null }), ['처음 화면에 menu가 보이지 않습니다']);
  });
});

describe('menuProblems (패널 여닫기 한 단계의 기대와 실제)', () => {
  const seen = { expanded: { 'menu-layers': 'true', 'menu-techniques': 'false' }, open: ['layers'], focus: 'menu-layers' };

  test('열린 패널, aria-expanded, 포커스가 기대와 같으면 문제 없음', () => {
    assert.deepEqual(menuProblems('레이어 누름', seen, { open: 'layers', focus: 'menu-layers' }), []);
  });

  test('패널이 둘 열리거나 aria-expanded가 다르면 단계 이름과 함께 알린다', () => {
    const wrong = { ...seen, open: ['layers', 'techniques'], expanded: { 'menu-layers': 'true', 'menu-techniques': 'true' } };
    const problems = menuProblems('기법 누름', wrong, { open: 'techniques', focus: 'menu-techniques' });
    assert.ok(problems.some((p) => /^기법 누름: 열린 패널 layers,techniques \(기대 techniques\)$/.test(p)), problems.join());
    assert.ok(problems.some((p) => /^기법 누름: menu-layers aria-expanded true \(기대 false\)$/.test(p)), problems.join());
  });

  test('포커스가 버튼으로 돌아오지 않으면 실패한다', () => {
    assert.deepEqual(menuProblems('Esc', { expanded: { 'menu-layers': 'false', 'menu-techniques': 'false' }, open: [], focus: 'map' }, { open: null, focus: 'menu-techniques' }), ['Esc: 포커스 map (기대 menu-techniques)']);
  });
});

describe('overlappingPairs (보이는 요소끼리 겹침)', () => {
  test('겹치는 쌍만 이름으로 돌려준다 (닿기만 한 것은 겹침이 아니다)', () => {
    const pairs = overlappingPairs({ a: box(0, 0, 10, 10), b: box(5, 5, 15, 15), c: box(10, 0, 20, 5), d: null });
    assert.deepEqual(pairs, ['a↔b']);
  });
});

describe('opensUpwardProblems (출처 펼침 방향)', () => {
  test('펼친 목록이 접힌 줄 위에 있으면 문제 없음', () => {
    assert.deepEqual(opensUpwardProblems({ list: box(500, 500, 900, 770), toggle: box(500, 772, 900, 796) }), []);
  });

  test('목록이 접힌 줄 아래에 있거나 없으면 실패한다', () => {
    assert.deepEqual(opensUpwardProblems({ list: box(500, 800, 900, 900), toggle: box(500, 772, 900, 796) }), ['출처 목록이 접힌 줄 위로 펼쳐지지 않습니다']);
    assert.deepEqual(opensUpwardProblems({ list: null, toggle: box(500, 772, 900, 796) }), ['출처 목록이 펼쳐지지 않습니다']);
  });
});

describe('infoWithPanelProblems (패널을 열었을 때 정보 카드)', () => {
  const info = box(16, 112, 316, 380);
  test('넓은 화면에서는 정보 카드가 패널과 함께 남는다', () => {
    assert.deepEqual(infoWithPanelProblems([1440, 813], info), []);
    assert.deepEqual(infoWithPanelProblems([1440, 813], null), ['넓은 화면에서 패널을 열자 정보 카드가 사라졌습니다']);
  });

  test('좁은 화면(600 px 미만)에서는 정보 카드가 먼저 숨는다', () => {
    assert.deepEqual(infoWithPanelProblems([375, 812], null), []);
    assert.deepEqual(infoWithPanelProblems([375, 812], info), ['좁은 화면에서 패널을 열었는데 정보 카드가 숨지 않았습니다']);
  });
});

describe('layerListProblems (레이어 패널 목록 순서)', () => {
  const shown = LAYER_LIST.map(([id, name]) => ({ id, name }));

  test('기대 목록은 도로, 건물, 소화전·급수탑, 소방서·안전센터, 어린이보호구역이고 id 순서는 LAYER_ORDER와 같다', () => {
    assert.deepEqual(LAYER_LIST.map(([, name]) => name), ['도로', '건물', '소화전·급수탑', '소방서·안전센터', '어린이보호구역']);
    assert.deepEqual(LAYER_LIST.map(([id]) => id), LAYER_ORDER);
  });

  test('패널 목록이 기대와 같으면 문제 없음', () => {
    assert.deepEqual(layerListProblems(shown), []);
  });

  test('V2 순서(도로, 시설 셋, 건물)면 실제와 기대 순서를 함께 알린다', () => {
    const v2 = [shown[0], shown[2], shown[3], shown[4], shown[1]];
    assert.deepEqual(layerListProblems(v2), ['레이어 목록 순서: 도로, 소화전·급수탑, 소방서·안전센터, 어린이보호구역, 건물 (기대 도로, 건물, 소화전·급수탑, 소방서·안전센터, 어린이보호구역)']);
  });

  test('이름이 id와 짝이 맞지 않으면 실패한다', () => {
    const swapped = [{ id: 'roads', name: '건물' }, { id: 'buildings', name: '도로' }, ...shown.slice(2)];
    assert.equal(layerListProblems(swapped).length, 1);
  });

  test('목록이 비어 있으면 실패한다', () => {
    assert.deepEqual(layerListProblems([]), ['레이어 목록 순서: 없음 (기대 도로, 건물, 소화전·급수탑, 소방서·안전센터, 어린이보호구역)']);
  });
});

describe('markerPxProblems (소화전·공유 마커의 화면 반지름)', () => {
  test('가까운 화면은 near_m 1,500 m보다 가깝다', () => {
    assert.ok(NEAR_VIEW_M < 1500);
  });

  test('첫 화면에서 소화전 1 px, 공유 2.5 px이면 문제 없음(10% 계단 반올림 허용)', () => {
    assert.deepEqual(markerPxProblems('첫 화면', { hydrant: 1.04, shared: 2.41 }, { hydrant: 1 }), []);
  });

  test('가까운 화면에서 소화전이 2.5 px이 아니면 단계 이름과 함께 알린다', () => {
    assert.deepEqual(markerPxProblems('가까운 화면', { hydrant: 1.2, shared: 2.5 }, { hydrant: 2.5 }), ['가까운 화면: 소화전 반지름 1.20 px (기대 2.5 px)']);
  });

  test('공유 반지름이 2.5 px에서 벗어나면 알린다', () => {
    assert.deepEqual(markerPxProblems('첫 화면', { hydrant: 1, shared: 1 }, { hydrant: 1 }), ['첫 화면: 공유 반지름 1.00 px (기대 2.5 px)']);
  });
});

describe('smokeRoute (빌드 정보로 스모크 경로 고르기)', () => {
  test('roof-color 변형이면 비교 경로다', () => {
    assert.equal(smokeRoute({ region: 'incheon', variant: 'roof-color' }), 'roof-compare');
  });

  test('본 빌드, codec-json 변형, 빌드 정보 없음은 기본 경로다', () => {
    assert.equal(smokeRoute({ region: 'incheon' }), 'default');
    assert.equal(smokeRoute({ region: 'incheon', variant: 'codec-json' }), 'default');
    assert.equal(smokeRoute(null), 'default');
  });
});

describe('compareShotName, compareShotPlan (비교 스크린샷 이름 규칙)', () => {
  test('이름은 roof-<시점>-<모드>다', () => {
    assert.equal(compareShotName('oblique', 'white'), 'roof-oblique-white');
    assert.equal(compareShotName('top', 'palette'), 'roof-top-palette');
  });

  test('모르는 시점이나 모드는 멈춘다', () => {
    assert.throws(() => compareShotName('side', 'white'), /시점/);
    assert.throws(() => compareShotName('top', 'pink'), /모드/);
  });

  test('아이소메트릭 시점 이름은 roof-iso-<모드>다', () => {
    assert.equal(compareShotName('iso', 'white'), 'roof-iso-white');
    assert.equal(compareShotName('iso', 'palette'), 'roof-iso-palette');
  });

  test('시점 셋 × 모드 셋 = 아홉 장이고, 시점마다 흰 모형 → 사진 색 → 팔레트 순서다', () => {
    assert.deepEqual(COMPARE_VIEWS, ['oblique', 'top', 'iso']);
    assert.deepEqual(ROOF_MODE_ORDER, ['white', 'photo', 'palette']);
    assert.deepEqual(compareShotPlan().map((s) => s.name), [
      'roof-oblique-white', 'roof-oblique-photo', 'roof-oblique-palette',
      'roof-top-white', 'roof-top-photo', 'roof-top-palette',
      'roof-iso-white', 'roof-iso-photo', 'roof-iso-palette',
    ]);
    assert.deepEqual(compareShotPlan()[4], { view: 'top', mode: 'photo', name: 'roof-top-photo' });
    assert.deepEqual(compareShotPlan()[8], { view: 'iso', mode: 'palette', name: 'roof-iso-palette' });
  });

  test('모드 순서는 앱의 ROOF_MODES와 같다', () => {
    assert.deepEqual(ROOF_MODE_ORDER, Object.keys(ROOF_MODES));
  });
});

describe('topViewCamera (같은 초점을 위에서 본 시점)', () => {
  const oblique = { position: [-3917.11, 497.93, 1308.45], target: [-3621.67, 0, 1013.01] };
  const length = (v) => Math.hypot(...v);
  const sub = (a, b) => a.map((x, i) => x - b[i]);

  test('초점은 그대로이고 거리와 기울기는 TOP_VIEW 값이다', () => {
    const top = topViewCamera(oblique, TOP_VIEW);
    assert.deepEqual(top.target, oblique.target);
    const offset = sub(top.position, top.target);
    assert.ok(Math.abs(length(offset) - TOP_VIEW.distance_m) < 1e-9);
    assert.ok(Math.abs(Math.acos(offset[1] / length(offset)) * 180 / Math.PI - TOP_VIEW.tilt_deg) < 1e-9);
  });

  test('거의 바로 위(기울기 2° 이하)에서 700~800 m로 본다', () => {
    assert.ok(TOP_VIEW.tilt_deg > 0 && TOP_VIEW.tilt_deg <= 2);
    assert.ok(TOP_VIEW.distance_m >= 700 && TOP_VIEW.distance_m <= 800);
  });

  test('비스듬한 시점의 방위(남서쪽에서 북동쪽을 봄)를 그대로 둔다', () => {
    const top = topViewCamera(oblique, { distance_m: 750, tilt_deg: 1 });
    const [dx, , dz] = sub(top.position, top.target);
    assert.ok(dx < 0 && dz > 0);
    assert.ok(Math.abs(dx - dz * -1) < 1e-6);
  });

  test('카메라가 초점 바로 위에 있으면 남쪽(+z)에서 본다', () => {
    const top = topViewCamera({ position: [10, 500, 20], target: [10, 0, 20] }, { distance_m: 750, tilt_deg: 1 });
    const [dx, , dz] = sub(top.position, top.target);
    assert.equal(dx, 0);
    assert.ok(dz > 0);
  });
});

describe('roofModeProblems (건물 색 모드 전환 판정)', () => {
  const before = { position: [-3917.11, 497.93, 1308.45], target: [-3621.67, 0, 1013.01] };
  const sample = (mode, extra = {}) => ({ requested: mode, mode, checked: mode, calls: 47, triangles: 2564515, ...before, ...extra });
  const ok = ROOF_MODE_ORDER.map((m) => sample(m));

  test('세 모드로 바뀌고 draw call·삼각형·카메라가 같으면 문제 없음', () => {
    assert.deepEqual(roofModeProblems('oblique', ok, before), []);
  });

  test('draw call이나 삼각형 수가 모드마다 다르면 모드별 값을 함께 알린다', () => {
    const calls = [ok[0], sample('photo', { calls: 48 }), ok[2]];
    assert.deepEqual(roofModeProblems('top', calls, before), ['top: draw call이 모드마다 다릅니다 (white 47, photo 48, palette 47)']);
    const triangles = [ok[0], ok[1], sample('palette', { triangles: 2564516 })];
    assert.deepEqual(roofModeProblems('top', triangles, before), ['top: 삼각형 수가 모드마다 다릅니다 (white 2,564,515, photo 2,564,515, palette 2,564,516)']);
  });

  test('roofMode()나 체크된 라디오가 고른 값과 다르면 실패한다', () => {
    const stuck = [ok[0], sample('photo', { mode: 'white' }), ok[2]];
    assert.deepEqual(roofModeProblems('oblique', stuck, before), ['oblique: photo를 골랐는데 roofMode()가 white입니다']);
    const radio = [ok[0], ok[1], sample('palette', { checked: 'photo' })];
    assert.deepEqual(roofModeProblems('oblique', radio, before), ['oblique: palette를 골랐는데 체크된 라디오가 photo입니다']);
  });

  test('세 모드를 다 고르지 않았으면 실패한다', () => {
    assert.deepEqual(roofModeProblems('oblique', ok.slice(0, 2), before), ['oblique: 고른 모드 white,photo (기대 white,photo,palette)']);
    assert.deepEqual(roofModeProblems('oblique', [], before), ['oblique: 고른 모드 없음 (기대 white,photo,palette)']);
  });

  test('모드를 바꾸는 사이 카메라 위치나 초점이 움직이면 실패한다', () => {
    const moved = [ok[0], sample('photo', { position: [-3917.11, 497.93, 1309.45] }), sample('palette', { target: [-3621.67, 0.5, 1013.01] })];
    assert.deepEqual(roofModeProblems('oblique', moved, before), [
      'oblique: photo를 고른 뒤 카메라 위치가 1.000 m 움직였습니다',
      'oblique: palette를 고른 뒤 카메라 초점이 0.500 m 움직였습니다',
    ]);
  });

  test('1 mm보다 작은 차이는 움직임으로 보지 않는다', () => {
    const jitter = [ok[0], sample('photo', { position: [-3917.1104, 497.93, 1308.45] }), ok[2]];
    assert.deepEqual(roofModeProblems('oblique', jitter, before), []);
  });
});

describe('COMPARE_VIEW_SETUP (비교 시점마다 앱 보기와 카메라)', () => {
  test('oblique·top은 원근 보기, iso는 아이소메트릭 보기(직교 카메라)다', () => {
    assert.deepEqual(Object.keys(COMPARE_VIEW_SETUP), COMPARE_VIEWS);
    assert.equal(COMPARE_VIEW_SETUP.oblique.mode, 'perspective');
    assert.equal(COMPARE_VIEW_SETUP.top.mode, 'perspective');
    assert.equal(COMPARE_VIEW_SETUP.iso.mode, 'iso');
    assert.equal(COMPARE_VIEW_SETUP.oblique.projection, 'perspective');
    assert.equal(COMPARE_VIEW_SETUP.iso.projection, 'orthographic');
  });

  test('iso는 처음 시점(남서쪽에서 봄)에서 들어가 방위 225°다', () => {
    assert.equal(ISO_COMPARE_BEARING_DEG, 225);
    assert.equal((ISO_COMPARE_BEARING_DEG - 45) % 90, 0);
    assert.equal(COMPARE_VIEW_SETUP.iso.bearing_deg, ISO_COMPARE_BEARING_DEG);
    assert.equal(COMPARE_VIEW_SETUP.iso.camera, 'oblique');
  });
});

describe('compareViewProblems (비교 시점의 보기·카메라·방위 판정)', () => {
  const sample = (mode, extra = {}) => ({ requested: mode, viewMode: 'iso', projection: 'orthographic', bearing: 225, ...extra });
  const iso = ROOF_MODE_ORDER.map((m) => sample(m));
  const perspective = ROOF_MODE_ORDER.map((m) => sample(m, { viewMode: 'perspective', projection: 'perspective', bearing: 225.0000001 }));

  test('iso에서 세 모드 모두 직교 카메라, 방위 225°면 문제 없음', () => {
    assert.deepEqual(compareViewProblems('iso', iso), []);
  });

  test('oblique·top은 원근 보기·원근 카메라면 방위와 상관없이 통과한다', () => {
    assert.deepEqual(compareViewProblems('oblique', perspective), []);
    assert.deepEqual(compareViewProblems('top', perspective.map((s) => ({ ...s, bearing: 10 }))), []);
  });

  test('iso인데 보기나 카메라가 원근이면 실패한다', () => {
    const stuck = [sample('white', { viewMode: 'perspective', projection: 'perspective' }), iso[1], iso[2]];
    assert.deepEqual(compareViewProblems('iso', stuck), [
      'iso: white에서 보기가 perspective입니다 (기대 iso)',
      'iso: white에서 카메라가 perspective입니다 (기대 orthographic)',
    ]);
  });

  test('oblique인데 직교 카메라면 실패한다', () => {
    const ortho = [perspective[0], { ...perspective[1], viewMode: 'iso', projection: 'orthographic' }, perspective[2]];
    assert.deepEqual(compareViewProblems('oblique', ortho), [
      'oblique: photo에서 보기가 iso입니다 (기대 perspective)',
      'oblique: photo에서 카메라가 orthographic입니다 (기대 perspective)',
    ]);
  });

  test('iso 방위가 225°가 아니면(다른 45° + 90k여도) 실패한다', () => {
    const turned = [iso[0], sample('photo', { bearing: 135 }), sample('palette', { bearing: 225.4 })];
    assert.deepEqual(compareViewProblems('iso', turned), [
      'iso: photo에서 방위가 135.00°입니다 (기대 225°)',
      'iso: palette에서 방위가 225.40°입니다 (기대 225°)',
    ]);
  });

  test('방위는 360°를 돌아도 같은 각으로 본다', () => {
    assert.deepEqual(compareViewProblems('iso', iso.map((s) => ({ ...s, bearing: 225 - 360 }))), []);
    assert.deepEqual(compareViewProblems('iso', iso.map((s) => ({ ...s, bearing: 224.999 }))), []);
  });
});

describe('groundColorProblems (모드별 바닥 색 층 판정)', () => {
  const sample = (mode, ground) => ({ requested: mode, ground });
  const ok = [sample('white', false), sample('photo', true), sample('palette', true)];

  test('흰 모형에서 꺼지고 사진 색·팔레트에서 켜지면 문제 없음', () => {
    assert.deepEqual(groundColorProblems('iso', ok), []);
  });

  test('흰 모형에서 켜져 있으면 실패한다', () => {
    assert.deepEqual(groundColorProblems('oblique', [sample('white', true), ok[1], ok[2]]), ['oblique: white에서 바닥 색이 켜져 있습니다 (기대 꺼짐)']);
  });

  test('사진 색·팔레트에서 꺼져 있으면 실패한다', () => {
    assert.deepEqual(groundColorProblems('top', [ok[0], sample('photo', false), sample('palette', false)]), [
      'top: photo에서 바닥 색이 꺼져 있습니다 (기대 켜짐)',
      'top: palette에서 바닥 색이 꺼져 있습니다 (기대 켜짐)',
    ]);
  });

  test('바닥 색 층이 없으면(null) 한 줄로 알린다', () => {
    assert.deepEqual(groundColorProblems('iso', ROOF_MODE_ORDER.map((m) => sample(m, null))), ['iso: 바닥 색 층이 없습니다']);
  });
});
