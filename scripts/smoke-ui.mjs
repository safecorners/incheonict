import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runMain } from './lib/common.mjs';
import { DEFAULT_CHROME, connectCdp, launchChrome } from './lib/cdp.mjs';
import { parseSmokeArgs, firstScreenProblems, menuProblems, overlappingPairs, opensUpwardProblems, infoWithPanelProblems, layerListProblems, markerPxProblems, smokeRoute, compareShotPlan, topViewCamera, roofModeProblems, compareViewProblems, groundColorProblems, COMPARE_VIEWS, COMPARE_VIEW_SETUP, MENU_STEPS, NEAR_VIEW_M, TOP_LEVEL, TOP_VIEW } from './lib/smoke-ui.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BOXES_EXPRESSION = `JSON.stringify(Object.fromEntries(${JSON.stringify(TOP_LEVEL)}.map((id) => {
  const el = document.getElementById(id);
  const r = el?.getBoundingClientRect();
  const style = el && getComputedStyle(el);
  const shown = r && r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0;
  return [id, shown ? { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom } : null];
})))`;

const MENU_EXPRESSION = `JSON.stringify({
  expanded: Object.fromEntries(['menu-layers', 'menu-techniques'].map((id) => [id, document.getElementById(id).getAttribute('aria-expanded')])),
  open: ['layers', 'techniques'].filter((id) => !document.getElementById(id).hidden),
  focus: document.activeElement?.id || document.activeElement?.tagName.toLowerCase(),
})`;

const LAYER_LIST_EXPRESSION = `JSON.stringify([...document.querySelectorAll('#layers li')].map((li) => ({
  id: li.querySelector('input[data-layer]')?.dataset.layer,
  name: li.querySelector('.name')?.textContent,
})))`;

const FACILITY_POINT_EXPRESSION = `(() => {
  const m = window.__incheonMap;
  const mesh = m.layers.stations.object3d.children.find((c) => c.isInstancedMesh && c.count > 0);
  const matrix = new m.camera.matrix.constructor();
  const p = new m.camera.position.constructor();
  const blocked = ['title', 'menu', 'panels', 'source'].map((id) => document.getElementById(id).getBoundingClientRect());
  const free = (x, y) => blocked.every((r) => x < r.left - 8 || x > r.right + 8 || y < r.top - 8 || y > r.bottom + 8);
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    p.setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld).project(m.camera);
    const x = ((p.x + 1) / 2) * innerWidth;
    const y = ((1 - p.y) / 2) * innerHeight;
    if (x > 40 && x < innerWidth - 40 && y > 40 && y < innerHeight - 40 && free(x, y)) return [x, y];
  }
  return null;
})()`;

const MARKER_PX_EXPRESSION = 'window.__incheonMap.markerPx()';

const NEAR_VIEW_EXPRESSION = `(() => {
  const m = window.__incheonMap;
  const matrix = new m.camera.matrix.constructor();
  const positionsOf = (mesh) => Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    return new m.camera.position.constructor().setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
  });
  const stations = m.layers.stations.object3d.children.filter((c) => c.isInstancedMesh).flatMap(positionsOf);
  const hydrants = positionsOf(m.layers.hydrants.object3d);
  const neighbours = (s) => hydrants.filter((h) => Math.hypot(h.x - s.x, h.z - s.z) < ${NEAR_VIEW_M / 2}).length;
  const busiest = stations.reduce((best, s) => (neighbours(s) > neighbours(best) ? s : best));
  const offset = m.camera.position.clone().sub(m.controls.target).setLength(${NEAR_VIEW_M});
  m.controls.target.set(busiest.x, 0, busiest.z);
  m.camera.position.copy(m.controls.target).add(offset);
  m.controls.update();
})()`;

const describePx = (px) => `소화전 ${px.hydrant.toFixed(2)} px, 공유 ${px.shared.toFixed(2)} px (거리 ${Math.round(px.distance_m)} m, 첫 화면 ${Math.round(px.fit_m)} m)`;

const SOURCE_EXPRESSION = `JSON.stringify(Object.fromEntries(['source-list', 'source-toggle'].map((id) => {
  const el = document.getElementById(id);
  const r = el.getBoundingClientRect();
  return [id === 'source-list' ? 'list' : 'toggle', el.hidden || r.height === 0 ? null : { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }];
})))`;

const BUILD_EXPRESSION = `document.querySelector('meta[name="build"]')?.content ?? 'null'`;

const ACTIVE_CAMERA = 'const m = window.__incheonMap; const camera = m.view?.camera() ?? m.camera; const controls = m.view?.controls() ?? m.controls;';

const CAMERA_EXPRESSION = `(() => { ${ACTIVE_CAMERA} return JSON.stringify({ position: camera.position.toArray(), target: controls.target.toArray() }); })()`;

const setCameraExpression = ({ position, target }) => `(() => {
  const m = window.__incheonMap;
  m.camera.position.set(...${JSON.stringify(position)});
  m.controls.target.set(...${JSON.stringify(target)});
  m.controls.update();
})()`;

const SETTLE_FRAMES = 6;
const MODE_SETTLE_MS = 400;
const VIEW_SETTLE_MS = 1500;

const ROOF_SAMPLE_EXPRESSION = `(async () => {
  for (let i = 0; i < ${SETTLE_FRAMES}; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  ${ACTIVE_CAMERA}
  const info = m.renderer.info.render;
  return JSON.stringify({
    mode: m.buildings.roofMode(),
    checked: document.querySelector('input[name="roof"]:checked')?.value ?? null,
    calls: info.calls,
    triangles: info.triangles,
    position: camera.position.toArray(),
    target: controls.target.toArray(),
    viewMode: m.view?.mode() ?? 'perspective',
    projection: camera.isOrthographicCamera ? 'orthographic' : 'perspective',
    bearing: m.view?.bearing() ?? null,
    distance_m: m.view?.distance_m() ?? camera.position.distanceTo(controls.target),
    ground: m.groundColor?.shown() ?? null,
  });
})()`;

const MENU_GAP_EXPRESSION = `(() => {
  const a = document.getElementById('menu-layers').getBoundingClientRect();
  const b = document.getElementById('menu-techniques').getBoundingClientRect();
  return [(a.right + b.left) / 2, (a.top + a.bottom) / 2];
})()`;

const roofLabelSelector = (mode) => `label:has(> input[data-roof="${mode}"])`;
const viewLabelSelector = (mode) => `label:has(> input[data-view="${mode}"])`;
const VIEW_MODE_EXPRESSION = "window.__incheonMap.view?.mode() ?? 'perspective'";

function chromeArgs(userDataDir, [w, h]) {
  return [
    `--user-data-dir=${userDataDir}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-position=0,0',
    `--window-size=${w},${h + 160}`,
  ];
}

function createPage(cdp) {
  const evaluate = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`페이지 평가 실패: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result?.value;
  };
  return {
    evaluate,
    json: async (expression) => JSON.parse(await evaluate(expression)),
    async centerOf(selector) {
      const center = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
      if (!center) throw new Error(`화면에 ${selector}가 없습니다`);
      return center;
    },
    async click(id) {
      await this.clickAt(await this.centerOf(`#${id}`));
    },
    async clickSelector(selector) {
      await this.clickAt(await this.centerOf(selector));
    },
    async moveTo([x, y]) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await sleep(50);
    },
    async clickAt([x, y]) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(150);
    },
    async press(key) {
      const codes = { Escape: 27 };
      for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: codes[key] });
      await sleep(150);
    },
    async shot(dir, name) {
      if (!dir) return;
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(dir, `${name}.png`), Buffer.from(data, 'base64'));
    },
  };
}

async function waitForReady(page, timeout_s, errors) {
  const deadline = Date.now() + timeout_s * 1000;
  while (!(await page.evaluate("performance.getEntriesByName('ready').length > 0"))) {
    if (Date.now() > deadline) throw new Error(`${timeout_s}초 안에 ready가 오지 않았습니다 (오류 ${errors.length}건: ${errors.slice(0, 3).join(' | ')})`);
    await sleep(300);
  }
}

async function checkFirstScreen(page, shots, problems) {
  const first = await page.json(BOXES_EXPRESSION);
  problems.push(...firstScreenProblems(first));
  problems.push(...overlappingPairs(first).map((pair) => `처음 화면: ${pair} 겹침`));
  await page.shot(shots, '0-first');
  console.log(`✓ 처음 화면: ${Object.keys(first).filter((id) => first[id]).join(', ')}`);
}

async function checkMenuSteps(page, shots, problems) {
  for (const [k, step] of MENU_STEPS.entries()) {
    if (step.click) await page.click(step.click);
    else await page.press(step.key);
    const seen = await page.json(MENU_EXPRESSION);
    const boxes = await page.json(BOXES_EXPRESSION);
    const found = [...menuProblems(step.name, seen, step.expect), ...overlappingPairs(boxes).map((pair) => `${step.name}: ${pair} 겹침`)];
    problems.push(...found);
    await page.shot(shots, `${k + 1}-${step.click ?? step.key}`);
    console.log(`${found.length ? '✖' : '✓'} ${step.name}: 열림 ${seen.open.join(',') || '없음'}, 포커스 ${seen.focus}`);
    if (seen.open.includes('layers')) {
      const list = await page.json(LAYER_LIST_EXPRESSION);
      const listFound = layerListProblems(list);
      problems.push(...listFound);
      console.log(`${listFound.length ? '✖' : '✓'} 레이어 목록: ${list.map((l) => l.name).join(', ')}`);
    }
  }
}

async function checkSourceToggle(page, shots, problems) {
  await page.click('source-toggle');
  const source = await page.json(SOURCE_EXPRESSION);
  const expanded = await page.json(BOXES_EXPRESSION);
  const sourceFound = [...opensUpwardProblems(source), ...overlappingPairs(expanded).map((pair) => `출처 펼침: ${pair} 겹침`)];
  problems.push(...sourceFound);
  await page.shot(shots, '6-source');
  console.log(`${sourceFound.length ? '✖' : '✓'} 출처 펼침: 목록 ${source.list ? `${Math.round(source.list.y0)}~${Math.round(source.list.y1)}` : '없음'}, 접힌 줄 ${Math.round(source.toggle.y0)}`);
}

async function runDefaultSteps(page, cdp, viewport, shots, problems) {
  const firstPx = await page.evaluate(MARKER_PX_EXPRESSION);
  const firstPxFound = markerPxProblems('첫 화면 마커', firstPx, { hydrant: 1 });
  problems.push(...firstPxFound);
  console.log(`${firstPxFound.length ? '✖' : '✓'} 첫 화면 마커: ${describePx(firstPx)}`);

  await checkMenuSteps(page, shots, problems);

  const point = await page.evaluate(FACILITY_POINT_EXPRESSION);
  if (point) await page.clickAt(point);
  await sleep(300);
  const withCard = await page.json(BOXES_EXPRESSION);
  const cardFound = [
    ...(withCard.info ? [] : [`정보 카드: 소방서를 눌러도 뜨지 않습니다 (${point ? point.map(Math.round).join(',') : '화면 안 소방서 없음'})`]),
    ...overlappingPairs(withCard).map((pair) => `정보 카드: ${pair} 겹침`),
  ];
  problems.push(...cardFound);
  await page.shot(shots, '4-info');
  console.log(`${cardFound.length ? '✖' : '✓'} 정보 카드: ${Object.keys(withCard).filter((id) => withCard[id]).join(', ')}`);

  await page.click('menu-layers');
  const withPanel = await page.json(BOXES_EXPRESSION);
  const panelFound = [
    ...infoWithPanelProblems(viewport, withPanel.info),
    ...overlappingPairs(withPanel).map((pair) => `정보 카드 + 레이어 패널: ${pair} 겹침`),
  ];
  problems.push(...panelFound);
  await page.shot(shots, '5-info-layers');
  console.log(`${panelFound.length ? '✖' : '✓'} 정보 카드 + 레이어 패널: ${Object.keys(withPanel).filter((id) => withPanel[id]).join(', ')}`);

  await checkSourceToggle(page, shots, problems);

  await page.click('source-toggle');
  const FULLSCREEN_EXPRESSION = "JSON.stringify({ element: Boolean(document.fullscreenElement), textHidden: document.body.classList.contains('text-hidden'), pressed: document.getElementById('menu-fullscreen').getAttribute('aria-pressed') })";
  await cdp.send('Page.bringToFront');
  await page.click('menu-fullscreen');
  await sleep(800);
  const entered = await page.json(FULLSCREEN_EXPRESSION);
  const hiddenBoxes = await page.json(BOXES_EXPRESSION);
  if (point) await page.clickAt(point);
  await sleep(300);
  const afterPick = await page.json(BOXES_EXPRESSION);
  await page.shot(shots, '7-fullscreen');
  await page.click('menu-fullscreen');
  await sleep(800);
  const left = await page.json(FULLSCREEN_EXPRESSION);
  const fullscreenFound = [
    ...(entered.element ? [] : ['전체 화면: document.fullscreenElement가 비어 있습니다']),
    ...(entered.textHidden && entered.pressed === 'true' ? [] : [`전체 화면: 글자 숨김 ${entered.textHidden}, aria-pressed ${entered.pressed}`]),
    ...['title', 'panels', 'info'].filter((id) => hiddenBoxes[id]).map((id) => `전체 화면: ${id}가 숨지 않았습니다`),
    ...['menu', 'source'].filter((id) => !hiddenBoxes[id]).map((id) => `전체 화면: ${id}가 사라졌습니다`),
    ...(afterPick.info ? ['전체 화면: 글자 숨김 중에 정보 카드가 떴습니다'] : []),
    ...(!left.element && !left.textHidden && left.pressed === 'false' ? [] : [`전체 화면 나가기: 전체 화면 ${left.element}, 글자 숨김 ${left.textHidden}, aria-pressed ${left.pressed}`]),
  ];
  problems.push(...fullscreenFound);
  console.log(`${fullscreenFound.length ? '✖' : '✓'} 전체 화면: 들어감 ${entered.element}/글자 숨김 ${entered.textHidden} → 나옴 ${left.element}/글자 숨김 ${left.textHidden}`);

  await page.evaluate("document.querySelector('#info .close')?.click()");
  await page.press('Escape');
  await page.evaluate(NEAR_VIEW_EXPRESSION);
  await sleep(1500);
  const nearPx = await page.evaluate(MARKER_PX_EXPRESSION);
  const nearPxFound = markerPxProblems('가까운 화면 마커', nearPx, { hydrant: 2.5 });
  problems.push(...nearPxFound);
  await page.shot(shots, '8-near');
  console.log(`${nearPxFound.length ? '✖' : '✓'} 가까운 화면 마커: ${describePx(nearPx)}`);
}

async function chooseInLayerPanel(page, selector, step) {
  const { open } = await page.json(MENU_EXPRESSION);
  if (!open.includes('layers')) await page.click('menu-layers');
  await page.clickSelector(selector);
  await page.click('menu-layers');
  await page.moveTo(await page.evaluate(MENU_GAP_EXPRESSION));
  const after = await page.json(BOXES_EXPRESSION);
  return ['panels', 'info'].filter((id) => after[id]).map((id) => `${step}: 찍기 전에 ${id}가 지도를 가립니다`);
}

const selectRoofMode = (page, mode) => chooseInLayerPanel(page, roofLabelSelector(mode), `건물 색 ${mode}`);

async function selectViewMode(page, mode) {
  if ((await page.evaluate(VIEW_MODE_EXPRESSION)) === mode) return [];
  return chooseInLayerPanel(page, viewLabelSelector(mode), `보기 ${mode}`);
}

async function prepareCompareView(page, view, cameras) {
  const setup = COMPARE_VIEW_SETUP[view];
  const problems = await selectViewMode(page, 'perspective');
  await page.evaluate(setCameraExpression(cameras[setup.camera]));
  await sleep(VIEW_SETTLE_MS);
  if (setup.mode !== 'perspective') {
    problems.push(...(await selectViewMode(page, setup.mode)));
    await sleep(VIEW_SETTLE_MS);
  }
  return problems;
}

const describeView = (s) => `${s.projection === 'orthographic' ? '직교' : '원근'}, 방위 ${Math.round(s.bearing ?? NaN)}°, 거리 ${Math.round(s.distance_m)} m`;
const describeSamples = (samples) => samples.map((s) => `${s.requested} ${s.calls}/${s.triangles.toLocaleString('en-US')}`).join(' · ');

async function runRoofCompare(page, dir, problems) {
  if (dir) await mkdir(dir, { recursive: true });
  const oblique = await page.json(CAMERA_EXPRESSION);
  const cameras = { oblique, top: topViewCamera(oblique, TOP_VIEW) };
  const plan = compareShotPlan();
  for (const view of COMPARE_VIEWS) {
    problems.push(...(await prepareCompareView(page, view, cameras)));
    const before = await page.json(CAMERA_EXPRESSION);
    const samples = [];
    for (const { mode, name } of plan.filter((p) => p.view === view)) {
      problems.push(...(await selectRoofMode(page, mode)));
      await sleep(MODE_SETTLE_MS);
      samples.push({ requested: mode, ...(await page.json(ROOF_SAMPLE_EXPRESSION)) });
      await page.shot(dir, name);
    }
    const found = [...roofModeProblems(view, samples, before), ...compareViewProblems(view, samples), ...groundColorProblems(view, samples)];
    problems.push(...found);
    console.log(`${found.length ? '✖' : '✓'} 건물 색 ${view} (${describeView(samples[0])}): draw call/삼각형 ${describeSamples(samples)}, 바닥 색 ${samples.map((s) => (s.ground ? '켬' : '끔')).join('/')}`);
  }
  if (dir) console.log(`✓ 비교 스크린샷 ${plan.length}장 (${dir}): ${plan.map((p) => `${p.name}.png`).join(', ')}`);
}

async function runRoofVariantSteps(page, compareDir, problems) {
  await checkMenuSteps(page, null, problems);
  await checkSourceToggle(page, null, problems);
  await page.click('source-toggle');
  await runRoofCompare(page, compareDir, problems);
}

async function main(args) {
  const o = parseSmokeArgs(args);
  const label = o.viewport.join('x');
  const userDataDir = await mkdtemp(join(tmpdir(), 'smoke-ui-chrome-'));
  const chrome = await launchChrome({ chromePath: o.chrome ?? DEFAULT_CHROME, args: chromeArgs(userDataDir, o.viewport), userDataDir });
  const problems = [];
  try {
    const cdp = await connectCdp(await chrome.pageTarget());
    const errors = [];
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
    cdp.on('Log.entryAdded', (p) => { if (p.entry.level === 'error') errors.push(p.entry.text); });
    await Promise.all(['Runtime.enable', 'Log.enable', 'Page.enable'].map((m) => cdp.send(m)));
    const [width, height] = o.viewport;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await cdp.send('Page.bringToFront');
    await cdp.send('Page.navigate', { url: o.url });
    const page = createPage(cdp);
    await waitForReady(page, o.timeout_s, errors);
    await sleep(500);

    const route = smokeRoute(await page.json(BUILD_EXPRESSION));
    const shots = route === 'default' && o.shots ? join(o.shots, label) : null;
    if (shots) await mkdir(shots, { recursive: true });
    if (route === 'roof-compare') console.log('✓ 빌드: roof-color 변형 → 건물 색 비교 경로');
    await checkFirstScreen(page, shots, problems);
    if (route === 'roof-compare') await runRoofVariantSteps(page, o.shots, problems);
    else await runDefaultSteps(page, cdp, o.viewport, shots, problems);

    problems.push(...errors.map((e) => `콘솔 에러: ${e}`));
    console.log(`${errors.length ? '✖' : '✓'} 콘솔 에러 ${errors.length}건`);
    cdp.close();
  } finally {
    await chrome.close();
    await rm(userDataDir, { recursive: true, force: true });
  }
  if (problems.length) throw new Error(`UI 스모크 실패 (${label}): ${problems.join(' / ')}`);
  console.log(`✓ UI 스모크 통과 (${label})`);
}

if (import.meta.main) runMain(main);
