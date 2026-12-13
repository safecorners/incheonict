import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runMain } from './lib/common.mjs';
import { DEFAULT_CHROME, connectCdp, launchChrome } from './lib/cdp.mjs';
import { parseSmokeArgs, firstScreenProblems, menuProblems, overlappingPairs, MENU_STEPS, TOP_LEVEL } from './lib/smoke-ui.mjs';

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
    async click(id) {
      const center = await evaluate(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      const [x, y] = center;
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

async function main(args) {
  const o = parseSmokeArgs(args);
  const label = o.viewport.join('x');
  const shots = o.shots && join(o.shots, label);
  if (shots) await mkdir(shots, { recursive: true });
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

    const first = await page.json(BOXES_EXPRESSION);
    problems.push(...firstScreenProblems(first));
    problems.push(...overlappingPairs(first).map((pair) => `처음 화면: ${pair} 겹침`));
    await page.shot(shots, '0-first');
    console.log(`✓ 처음 화면: ${Object.keys(first).filter((id) => first[id]).join(', ')}`);

    for (const [k, step] of MENU_STEPS.entries()) {
      if (step.click) await page.click(step.click);
      else await page.press(step.key);
      const seen = await page.json(MENU_EXPRESSION);
      const boxes = await page.json(BOXES_EXPRESSION);
      const found = [...menuProblems(step.name, seen, step.expect), ...overlappingPairs(boxes).map((pair) => `${step.name}: ${pair} 겹침`)];
      problems.push(...found);
      await page.shot(shots, `${k + 1}-${step.click ?? step.key}`);
      console.log(`${found.length ? '✖' : '✓'} ${step.name}: 열림 ${seen.open.join(',') || '없음'}, 포커스 ${seen.focus}`);
    }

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
