import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { parseSmokeArgs, firstScreenProblems, menuProblems, overlappingPairs, opensUpwardProblems, infoWithPanelProblems, layerListProblems, markerPxProblems, FIRST_SCREEN, LAYER_LIST, MENU_STEPS, NEAR_VIEW_M } from '../scripts/lib/smoke-ui.mjs';
import { MENU_PANELS } from '../src/ui/menu.js';
import { LAYER_ORDER } from '../src/layers/order.js';

const box = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });

describe('parseSmokeArgs', () => {
  test('기본은 데스크톱 1440×813, 인천 빌드 결과를 «인천 전체» 장면으로 연다 (핀 크기를 맞춤 거리에서 잰다)', () => {
    const o = parseSmokeArgs([]);
    assert.deepEqual(o.viewport, [1440, 813]);
    assert.match(o.url, /^file:\/\/.*dist\/incheon-map\.html\?scene=incheon$/);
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

describe('MENU_STEPS (차례로 눌러 볼 버튼)', () => {
  test('메뉴의 패널을 하나씩 다 눌러 본 뒤 Esc로 닫는다', () => {
    assert.deepEqual(MENU_STEPS.filter((s) => s.click).map((s) => s.click), MENU_PANELS.map((p) => p.button));
    assert.deepEqual(MENU_STEPS.at(-1), { name: 'Esc', key: 'Escape', expect: { open: null, focus: MENU_PANELS.at(-1).button } });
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
