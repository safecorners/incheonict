// Chrome DevTools Protocol: Node 내장 WebSocket만 쓴다(npm 의존성 없음).
// Chrome을 임시 프로필로 띄우고, DevToolsActivePort 파일에서 포트를 읽어 페이지 대상에 붙는다.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// 소켓 하나 위의 요청·응답(id)과 이벤트(method) 처리. ws는 send(text)와 addEventListener('message'|'close'|'error')만 있으면 된다.
// 응답이 timeout_ms 안에 오지 않거나 소켓이 닫히면 요청을 거부한다. 그렇지 않으면 Chrome이 죽거나 멈췄을 때
// 기다리는 쪽(measure.mjs의 측정 대기 등)이 마감 시각을 확인할 기회도 없이 영원히 멈춘다.
export const CDP_TIMEOUT_MS = 30_000;

export function createCdpClient(ws, { timeout_ms = CDP_TIMEOUT_MS } = {}) {
  let nextId = 1;
  let closed = null;
  const pending = new Map();
  const handlers = new Map();
  const settle = (id) => {
    const p = pending.get(id);
    if (!p) return null;
    pending.delete(id);
    clearTimeout(p.timer);
    return p;
  };
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id !== undefined) {
      const p = settle(msg.id);
      if (!p) return;
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
      else p.resolve(msg.result);
    } else if (msg.method) {
      for (const fn of handlers.get(msg.method) ?? []) fn(msg.params);
    }
  });
  const shutDown = (why) => {
    closed ??= why;
    for (const id of [...pending.keys()]) {
      const p = settle(id);
      p.reject(new Error(`${p.method}: CDP 연결이 닫혔습니다 (${closed})`));
    }
  };
  ws.addEventListener('close', () => shutDown('소켓 닫힘'));
  ws.addEventListener('error', () => shutDown('소켓 오류'));
  return {
    send(method, params = {}) {
      if (closed) return Promise.reject(new Error(`${method}: CDP 연결이 닫혔습니다 (${closed})`));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          settle(id);
          reject(new Error(`${method}: ${timeout_ms} ms 안에 응답이 없습니다`));
        }, timeout_ms);
        pending.set(id, { resolve, reject, method, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, fn) {
      if (!handlers.has(method)) handlers.set(method, []);
      handlers.get(method).push(fn);
    },
    close: () => ws.close?.(),
  };
}

export async function connectCdp(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error(`CDP 연결 실패: ${url}`)), { once: true });
  });
  return createCdpClient(ws);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chrome을 띄우고 디버깅 포트가 열릴 때까지 기다린다. args에 --user-data-dir와 --remote-debugging-port=0이 있어야 한다.
export async function launchChrome({ chromePath = DEFAULT_CHROME, args, userDataDir, timeout_ms = 20_000 }) {
  const proc = spawn(chromePath, [...args, 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise((resolve) => proc.once('exit', resolve));
  const started = Date.now();
  while (Date.now() - started < timeout_ms) {
    try {
      const [port] = (await readFile(join(userDataDir, 'DevToolsActivePort'), 'utf8')).split('\n');
      if (port) {
        const base = `http://127.0.0.1:${port}`;
        return {
          base,
          version: await (await fetch(`${base}/json/version`)).json(),
          async pageTarget() {
            const list = await (await fetch(`${base}/json/list`)).json();
            const page = list.find((t) => t.type === 'page');
            if (!page) throw new Error('Chrome에 페이지 대상이 없습니다');
            return page.webSocketDebuggerUrl;
          },
          async close() {
            proc.kill();
            await Promise.race([exited, sleep(5000)]);
          },
        };
      }
    } catch { /* 아직 파일이 없음 */ }
    await sleep(100);
  }
  proc.kill();
  throw new Error(`Chrome 디버깅 포트가 ${timeout_ms / 1000}초 안에 열리지 않았습니다 (${chromePath})`);
}
