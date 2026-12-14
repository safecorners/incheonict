import './fixtures/use-fake-three.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, FakeElement } from './fixtures/fake-dom.mjs';
import { ROOF_FLAG } from '../src/layers/roof-color.js';
import { VIEW_FLAG } from '../src/camera-fit.js';

installFakeDocument();
const { createLayerPanel } = await import('../src/ui/panel.js');
const { createBuildingLayer } = await import('../src/layers/buildings.js');
const { PerspectiveCamera, Vector3 } = await import('three');

const roads = () => ({ id: 'roads', label: '도로', color: '#9aa0a8', object3d: { visible: true }, count: 15117 });
const buildings = () => ({ id: 'buildings', label: '건물', color: '#b9bec6', object3d: { visible: false }, count: 214581 });

const PANEL_BEFORE_ROOF_COLOR = '<section><h2>레이어</h2><ul>'
  + '<li><label><input type="checkbox" checked data-layer="roads" aria-label="도로 (15,117개)"><span class="swatch" style="--c: #9aa0a8;" aria-hidden="true"></span><span class="name">도로</span><span class="count" aria-hidden="true">15,117</span></label></li>'
  + '<li><label><input type="checkbox" data-layer="buildings" aria-label="건물 (214,581개)"><span class="swatch" style="--c: #b9bec6;" aria-hidden="true"></span><span class="name">건물</span><span class="count" aria-hidden="true">214,581</span></label></li>'
  + '</ul></section>';

const ROOF_GROUP = '<fieldset class="roof-color"><legend>건물 색</legend>'
  + '<label><input type="radio" name="roof" value="white" data-roof="white"><span class="name">흰 모형</span></label>'
  + '<label><input type="radio" name="roof" value="photo" checked data-roof="photo"><span class="name">사진 색</span></label>'
  + '<label><input type="radio" name="roof" value="palette" data-roof="palette"><span class="name">팔레트</span></label>'
  + '</fieldset>';

const panelWith = (layers, options) => {
  const root = new FakeElement('section');
  createLayerPanel(root, layers, options);
  return root;
};
const roofColorOption = (overrides = {}) => ({ options: ROOF_FLAG.choices, value: 'photo', onChange: () => {}, ...overrides });
const byTag = (root, tag) => root.descendants().filter((n) => n.tagName === tag.toUpperCase());
const radios = (root) => byTag(root, 'input').filter((n) => n.type === 'radio');
const radioFor = (root, mode) => radios(root).find((n) => n.value === mode);

describe('레이어 패널 (기본 빌드)', () => {
  test('건물 색·보기 설정이 없으면 DOM이 지붕 색 작업 전과 같다', () => {
    assert.equal(panelWith([roads(), buildings()]).outerHTML, PANEL_BEFORE_ROOF_COLOR);
    assert.equal(panelWith([roads(), buildings()], { roofColor: null }).outerHTML, PANEL_BEFORE_ROOF_COLOR);
    assert.equal(panelWith([roads(), buildings()], { roofColor: null, view: null }).outerHTML, PANEL_BEFORE_ROOF_COLOR);
  });

  test('보기 설정이 없으면 회전 버튼도 보기 라디오도 없다', () => {
    const root = panelWith([roads(), buildings()]);
    assert.equal(byTag(root, 'button').length, 0);
    assert.equal(radios(root).length, 0);
  });
});

describe('레이어 패널의 «건물 색» 라디오 (roof-color 변형)', () => {
  test('건물 항목 아래에만 fieldset·legend로 묶은 라디오 세 개가 있다', () => {
    const root = panelWith([roads(), buildings()], { roofColor: roofColorOption() });
    const [roadItem, buildingItem] = byTag(root, 'li');
    assert.equal(byTag(roadItem, 'fieldset').length, 0);
    assert.equal(buildingItem.children.at(-1).outerHTML, ROOF_GROUP);
  });

  test('나머지 DOM은 기본 빌드와 같다 (건물 항목에 fieldset만 더해진다)', () => {
    const html = panelWith([roads(), buildings()], { roofColor: roofColorOption() }).outerHTML;
    assert.equal(html.replace(ROOF_GROUP, ''), PANEL_BEFORE_ROOF_COLOR);
  });

  test('라디오는 이름이 같은 한 묶음이라 방향키로 고를 수 있고, tabindex를 따로 두지 않는다', () => {
    const root = panelWith([buildings()], { roofColor: roofColorOption() });
    assert.deepEqual(radios(root).map((r) => r.name), ['roof', 'roof', 'roof']);
    assert.ok(radios(root).every((r) => r.getAttribute('tabindex') === null));
    assert.equal(byTag(root, 'legend')[0].textContent, '건물 색');
  });

  test('처음 값이 체크된다', () => {
    for (const mode of ['white', 'photo', 'palette']) {
      const root = panelWith([buildings()], { roofColor: roofColorOption({ value: mode }) });
      assert.deepEqual(radios(root).filter((r) => r.checked).map((r) => r.value), [mode]);
    }
  });

  test('고르면 그 모드로 onChange를 한 번 부르고, 건물 체크박스는 그대로다', () => {
    const calls = [];
    const layer = buildings();
    const root = panelWith([layer], { roofColor: roofColorOption({ onChange: (mode) => calls.push(mode) }) });
    radioFor(root, 'palette').click();
    radioFor(root, 'white').click();
    assert.deepEqual(calls, ['palette', 'white']);
    assert.equal(layer.object3d.visible, false);
    assert.deepEqual(radios(root).filter((r) => r.checked).map((r) => r.value), ['white']);
  });

  test('건물 레이어가 없으면 라디오를 만들지 않는다', () => {
    const root = panelWith([roads()], { roofColor: roofColorOption() });
    assert.equal(byTag(root, 'fieldset').length, 0);
  });
});

describe('라디오 → 건물 재질 모드 (새로고침·카메라 이동 없음)', () => {
  test('setRoofMode만 불러 모드가 바뀌고, 카메라 위치·대상과 주소는 그대로다', () => {
    const layer = createBuildingLayer({ attributesOf: () => () => ({}), count: 0, chunkCount: 0 });
    const camera = new PerspectiveCamera();
    camera.position.set(-3880, 418, 1240);
    const target = new Vector3(-3621, 0, 1010);
    const before = { position: { ...camera.position }, target: { ...target } };
    const assigned = [];
    const location = { href: 'http://localhost:8765/variants/incheon-map-roof-color.html', assign: (href) => assigned.push(href) };
    const root = panelWith([layer], {
      roofColor: roofColorOption({ value: layer.roofMode(), onChange: (mode) => layer.setRoofMode(mode) }),
    });
    for (const mode of ['palette', 'white', 'photo']) {
      radioFor(root, mode).click();
      assert.equal(layer.roofMode(), mode);
      assert.deepEqual({ position: { ...camera.position }, target: { ...target } }, before);
    }
    assert.deepEqual(assigned, []);
    assert.equal(location.href, 'http://localhost:8765/variants/incheon-map-roof-color.html');
  });
});

const VIEW_GROUP = (mode = 'perspective') => '<fieldset class="view-mode"><legend>보기</legend>'
  + `<label><input type="radio" name="view" value="perspective"${mode === 'perspective' ? ' checked' : ''} data-view="perspective"><span class="name">원근</span></label>`
  + `<label><input type="radio" name="view" value="iso"${mode === 'iso' ? ' checked' : ''} data-view="iso"><span class="name">아이소메트릭</span></label>`
  + `<div class="turn"${mode === 'iso' ? '' : ' hidden'}>`
  + '<button type="button" data-turn="ccw" aria-label="시계 반대 방향으로 90° 돌리기" aria-keyshortcuts="Q" title="시계 반대 방향으로 90° 돌리기 (Q)">⟲ 90°</button>'
  + '<button type="button" data-turn="cw" aria-label="시계 방향으로 90° 돌리기" aria-keyshortcuts="E" title="시계 방향으로 90° 돌리기 (E)">⟳ 90°</button>'
  + '</div></fieldset>';
const viewOption = (overrides = {}) => ({ options: VIEW_FLAG.choices, value: 'perspective', onChange: () => {}, onTurn: () => {}, ...overrides });
const turnGroup = (root) => byTag(root, 'div').find((n) => n.className === 'turn');
const buttonFor = (root, turn) => byTag(root, 'button').find((n) => n.dataset.turn === turn);

describe('레이어 패널의 «보기» 라디오와 회전 버튼 (roof-color 변형)', () => {
  test('레이어 목록 뒤에 fieldset·legend로 묶은 라디오 둘과 회전 버튼 둘이 있다', () => {
    const root = panelWith([roads(), buildings()], { view: viewOption() });
    assert.equal(root.children.at(-1).outerHTML, VIEW_GROUP());
  });

  test('나머지 DOM은 기본 빌드와 같다 (패널 끝에 fieldset만 더해진다)', () => {
    const html = panelWith([roads(), buildings()], { view: viewOption() }).outerHTML;
    assert.equal(html.replace(VIEW_GROUP(), ''), PANEL_BEFORE_ROOF_COLOR);
  });

  test('건물 색과 함께 쓰면 둘 다 있고 라디오 묶음 이름이 다르다', () => {
    const root = panelWith([roads(), buildings()], { roofColor: roofColorOption(), view: viewOption() });
    assert.equal(root.outerHTML.replace(VIEW_GROUP(), '').replace(ROOF_GROUP, ''), PANEL_BEFORE_ROOF_COLOR);
    assert.deepEqual([...new Set(radios(root).map((r) => r.name))], ['roof', 'view']);
  });

  test('라디오는 이름이 같은 한 묶음이고, 버튼은 type=button이며 tabindex를 따로 두지 않는다', () => {
    const root = panelWith([buildings()], { view: viewOption() });
    assert.deepEqual(radios(root).map((r) => r.name), ['view', 'view']);
    assert.ok(byTag(root, 'button').every((b) => b.type === 'button' && b.getAttribute('tabindex') === null));
    assert.ok(byTag(root, 'button').every((b) => b.getAttribute('aria-label')));
  });

  test('회전 버튼은 아이소메트릭일 때만 보인다', () => {
    assert.equal(turnGroup(panelWith([buildings()], { view: viewOption() })).hidden, true);
    const iso = panelWith([buildings()], { view: viewOption({ value: 'iso' }) });
    assert.equal(turnGroup(iso).hidden, false);
    assert.equal(iso.children.at(-1).outerHTML, VIEW_GROUP('iso'));
  });

  test('고르면 onChange를 부르고 회전 버튼을 보이거나 숨긴다', () => {
    const calls = [];
    const root = panelWith([buildings()], { view: viewOption({ onChange: (mode) => calls.push(mode) }) });
    radioFor(root, 'iso').click();
    assert.equal(turnGroup(root).hidden, false);
    radioFor(root, 'perspective').click();
    assert.equal(turnGroup(root).hidden, true);
    assert.deepEqual(calls, ['iso', 'perspective']);
  });

  test('⟲는 ccw, ⟳는 cw로 onTurn을 부른다', () => {
    const turns = [];
    const root = panelWith([buildings()], { view: viewOption({ value: 'iso', onTurn: (turn) => turns.push(turn) }) });
    buttonFor(root, 'ccw').click();
    buttonFor(root, 'cw').click();
    assert.deepEqual(turns, ['ccw', 'cw']);
  });

  test('showView는 라디오와 버튼만 맞추고 onChange를 부르지 않는다 (?view=iso, 스크립트)', () => {
    const calls = [];
    const root = new FakeElement('section');
    const panel = createLayerPanel(root, [buildings()], { view: viewOption({ onChange: (mode) => calls.push(mode) }) });
    panel.showView('iso');
    assert.deepEqual(radios(root).filter((r) => r.checked).map((r) => r.value), ['iso']);
    assert.equal(turnGroup(root).hidden, false);
    panel.showView('perspective');
    assert.deepEqual(radios(root).filter((r) => r.checked).map((r) => r.value), ['perspective']);
    assert.equal(turnGroup(root).hidden, true);
    assert.deepEqual(calls, []);
  });

  test('보기 설정이 없어도 showView는 아무것도 하지 않고 넘어간다', () => {
    const root = new FakeElement('section');
    const panel = createLayerPanel(root, [roads(), buildings()]);
    panel.showView('iso');
    assert.equal(root.outerHTML, PANEL_BEFORE_ROOF_COLOR);
  });
});
