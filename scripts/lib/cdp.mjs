// Chrome DevTools Protocol: Node 내장 WebSocket만 쓴다(npm 의존성 없음).
// Chrome을 임시 프로필로 띄우고, DevToolsActivePort 파일에서 포트를 읽어 페이지 대상에 붙는다.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// 소켓 하나 위의 요청·응답(id)과 이벤트(method) 처리. ws는 send(text)와 addEventListener('message')만 있으면 된다.
export function createCdpClient(ws) {
  let nextId = 1;
  const pending = new Map();
  const handlers = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
      else p.resolve(msg.result);
    } else if (msg.method) {
      for (const fn of handlers.get(msg.method) ?? []) fn(msg.params);
    }
  });
  return {
    send(method, params = {}) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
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
