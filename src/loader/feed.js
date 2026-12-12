export function createFeed({ expect, mark = () => {}, onProgress = () => {} }) {
  const total = Object.values(expect).reduce((s, b) => s + b, 0);
  const order = [];
  const waiters = new Map();
  let received = 0;
  let processedBytes = 0;
  const processedIds = new Set();
  let failure = null;
  const fractions = () => (total ? { received: received / total, processed: processedBytes / total } : { received: 1, processed: 1 });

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
      onProgress(fractions());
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
    fail(error) {
      failure = error;
      for (const list of waiters.values()) for (const { reject } of list) reject(error);
      waiters.clear();
    },
    processed(id) {
      check(id);
      if (!order.includes(id)) throw new Error(`도착하지 않은 블록을 처리: ${id}`);
      if (processedIds.has(id)) return;
      processedIds.add(id);
      processedBytes += expect[id];
      onProgress(fractions());
    },
    has: (id) => order.includes(id),
    arrived: () => [...order],
    missing: () => Object.keys(expect).filter((id) => !order.includes(id)),
    progress: fractions,
  };
}

export function loadingProgress({ received, processed }) {
  const percent = Math.floor(((received + processed) / 2) * 100);
  return { percent, text: `${received < 1 ? '데이터 받는 중' : '그리는 중'} ${percent}%` };
}
