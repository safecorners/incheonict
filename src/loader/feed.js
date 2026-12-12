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
