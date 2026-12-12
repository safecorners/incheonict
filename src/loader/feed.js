// 데이터 블록 도착 신호. 빌드가 블록마다 바로 뒤에 classic 스크립트 `__feed.push(id)`를 붙인다.
// 이 파일은 빌드가 `export`를 떼고 부트스트랩(classic 스크립트)에 그대로 넣으므로 import 없이 쓴다.
// expect: { 블록 id: 바이트 } — 빌드가 넣은 블록과 그 크기. 진행률은 받은 블록 바이트 / 합이다.
export function createFeed({ expect, mark = () => {}, onProgress = () => {} }) {
  const total = Object.values(expect).reduce((s, b) => s + b, 0);
  const order = [];
  const waiters = new Map();
  let received = 0;
  let failure = null;

  const check = (id) => {
    if (!(id in expect)) throw new Error(`예상하지 않은 데이터 블록: ${id}`);
  };

  return {
    push(id) {
      check(id);
      if (order.includes(id)) return;
      order.push(id);
      received += expect[id];
      mark(`block:${id}`);
      onProgress(total ? received / total : 1);
      for (const { resolve } of waiters.get(id) ?? []) resolve();
      waiters.delete(id);
    },
    wait(id) {
      check(id);
      if (order.includes(id)) return Promise.resolve();
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        if (!waiters.has(id)) waiters.set(id, []);
        waiters.get(id).push({ resolve, reject });
      });
    },
    // 더 오지 않을 블록(문서가 끝남)을 기다리는 쪽을 모두 거부한다. 이미 온 블록은 그대로 읽힌다.
    fail(error) {
      failure = error;
      for (const list of waiters.values()) for (const { reject } of list) reject(error);
      waiters.clear();
    },
    has: (id) => order.includes(id),
    arrived: () => [...order],
    missing: () => Object.keys(expect).filter((id) => !order.includes(id)),
    progress: () => (total ? received / total : 1),
  };
}
