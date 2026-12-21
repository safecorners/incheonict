import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, FakeElement } from './fixtures/fake-dom.mjs';
import { SCENE_FLAG, VIEW_FLAG } from '../src/camera-fit.js';
import { DEFAULT_LAYER_MODE, LAYER_MODES } from '../src/layers/layer-mode.js';

installFakeDocument();
const { createLayerPanel } = await import('../src/ui/panel.js');

const roads = () => ({ id: 'roads', label: '도로', color: '#9aa0a8', object3d: { visible: true }, count: 15117 });
const buildings = () => ({ id: 'buildings', label: '건물', color: '#b9bec6', object3d: { visible: false }, count: 214581 });

const BASE_PANEL = '<section><h2>레이어</h2><ul>'
  + '<li><label><input type="checkbox" checked data-layer="roads" aria-label="도로 (15,117개)"><span class="swatch" style="--c: #9aa0a8;" aria-hidden="true"></span><span class="name">도로</span><span class="count" aria-hidden="true">15,117</span></label></li>'
  + '<li><label><input type="checkbox" data-layer="buildings" aria-label="건물 (214,581개)"><span class="swatch" style="--c: #b9bec6;" aria-hidden="true"></span><span class="name">건물</span><span class="count" aria-hidden="true">214,581</span></label></li>'
  + '</ul></section>';

const panelWith = (layers, options) => {
  const root = new FakeElement('section');
  createLayerPanel(root, layers, options);
  return root;
};
const byTag = (root, tag) => root.descendants().filter((n) => n.tagName === tag.toUpperCase());
const radios = (root) => byTag(root, 'input').filter((n) => n.type === 'radio');
const radioFor = (root, mode) => radios(root).find((n) => n.value === mode);

describe('레이어 패널 (기본 빌드)', () => {
  test('보기 설정이 없으면 기본 DOM이다', () => {
    assert.equal(panelWith([roads(), buildings()]).outerHTML, BASE_PANEL);
    assert.equal(panelWith([roads(), buildings()], { view: null }).outerHTML, BASE_PANEL);
  });

  test('보기 설정이 없으면 회전 버튼도 보기 라디오도 없다', () => {
    const root = panelWith([roads(), buildings()]);
    assert.equal(byTag(root, 'button').length, 0);
    assert.equal(radios(root).length, 0);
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

describe('레이어 패널의 «보기» 라디오와 회전 버튼', () => {
  test('레이어 목록 뒤에 fieldset·legend로 묶은 라디오 둘과 회전 버튼 둘이 있다', () => {
    const root = panelWith([roads(), buildings()], { view: viewOption() });
    assert.equal(root.children.at(-1).outerHTML, VIEW_GROUP());
  });

  test('나머지 DOM은 기본 빌드와 같다 (패널 끝에 fieldset만 더해진다)', () => {
    const html = panelWith([roads(), buildings()], { view: viewOption() }).outerHTML;
    assert.equal(html.replace(VIEW_GROUP(), ''), BASE_PANEL);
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
    assert.equal(root.outerHTML, BASE_PANEL);
  });
});

const MODE_GROUP = '<fieldset class="layer-mode"><legend>주제</legend>'
  + '<label><input type="radio" name="layer-mode" value="model" checked data-mode="model"><span class="name">모형</span></label>'
  + '<label><input type="radio" name="layer-mode" value="fire" data-mode="fire"><span class="name">소방</span></label>'
  + '<label><input type="radio" name="layer-mode" value="children" data-mode="children"><span class="name">어린이</span></label>'
  + '</fieldset>';
const modeOption = (overrides = {}) => ({ options: LAYER_MODES, value: DEFAULT_LAYER_MODE, onChange: () => {}, ...overrides });

describe('레이어 패널의 «모형 / 소방 / 어린이» 보기', () => {
  test('제목 바로 아래, 레이어 목록 위에 있고 기본은 모형이다', () => {
    const root = panelWith([roads(), buildings()], { mode: modeOption() });
    assert.equal(DEFAULT_LAYER_MODE, 'model');
    assert.deepEqual(root.children.map((c) => c.tagName), ['H2', 'FIELDSET', 'UL']);
    assert.equal(root.children[1].outerHTML, MODE_GROUP);
  });

  test('나머지 DOM은 그대로다 (레이어 체크박스가 모두 남는다)', () => {
    const html = panelWith([roads(), buildings()], { mode: modeOption() }).outerHTML;
    assert.equal(html.replace(MODE_GROUP, ''), BASE_PANEL);
  });

  test('바꾸면 onChange를 한 번 부르고, 체크박스 상태는 바뀌지 않는다', () => {
    const calls = [];
    const root = panelWith([roads(), buildings()], { mode: modeOption({ onChange: (mode) => calls.push(mode) }) });
    const checks = () => byTag(root, 'input').filter((n) => n.type === 'checkbox').map((n) => n.checked);
    const before = checks();
    radioFor(root, 'fire').click();
    radioFor(root, 'children').click();
    radioFor(root, 'model').click();
    assert.deepEqual(calls, ['fire', 'children', 'model']);
    assert.deepEqual(checks(), before);
  });

  test('«보기» 라디오와 섞이지 않는다 (서로 다른 이름의 묶음)', () => {
    const calls = [];
    const root = panelWith([buildings()], { mode: modeOption({ onChange: (mode) => calls.push(mode) }), view: viewOption({ onChange: (view) => calls.push(view) }) });
    radioFor(root, 'fire').click();
    radioFor(root, 'iso').click();
    assert.deepEqual(radios(root).filter((r) => r.checked).map((r) => r.value), ['fire', 'iso']);
    assert.deepEqual(calls, ['fire', 'iso']);
  });
});

const sceneOption = (overrides = {}) => ({ options: SCENE_FLAG.choices, value: 'guwol', onChange: () => {}, ...overrides });
const checkedScenes = (root) => radios(root).filter((r) => r.name === 'scene' && r.checked).map((r) => r.value);

describe('레이어 패널의 «장면»', () => {
  const withScene = (scene = {}) => {
    const root = new FakeElement('section');
    const panel = createLayerPanel(root, [roads(), buildings()], { view: viewOption(), scene: sceneOption(scene) });
    return { root, panel };
  };

  test('«보기» 바로 아래에 장면 다섯 개가 라디오로 있고, 지금 장면이 골라져 있다', () => {
    const { root } = withScene();
    const [view, scene] = root.children.slice(-2);
    assert.equal(view.className, 'view-mode');
    assert.equal(scene.className, 'scene-choice');
    assert.equal(byTag(scene, 'legend')[0].textContent, '장면');
    assert.deepEqual(byTag(scene, 'span').map((n) => n.textContent), ['구월동', '제물포', '남동공단', '송도', '인천 전체']);
    assert.deepEqual(checkedScenes(root), ['guwol']);
  });

  test('고르면 onChange를 그 장면으로 한 번 부른다', () => {
    const calls = [];
    const { root } = withScene({ onChange: (id) => calls.push(id) });
    radios(root).find((r) => r.value === 'songdo').click();
    assert.deepEqual(calls, ['songdo']);
  });

  test('그 자리를 떠나면 아무것도 고르지 않은 채로 두어, 같은 장면을 다시 고를 수 있다', () => {
    const calls = [];
    const { root, panel } = withScene({ onChange: (id) => calls.push(id) });
    panel.showScene(null);
    assert.deepEqual(checkedScenes(root), []);
    radios(root).find((r) => r.value === 'guwol').click();
    assert.deepEqual(calls, ['guwol']);
    panel.showScene('jemulpo');
    assert.deepEqual(checkedScenes(root), ['jemulpo']);
    assert.deepEqual(calls, ['guwol']);
  });
});
