export function spawnBlobWorker(source) {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  return new Worker(url);
}

export function createChunkPreparer({ source, threeCoreUrl, wire = false, spawn = spawnBlobWorker }) {
  const worker = spawn(source);
  const pending = new Map();
  let broken = null;

  worker.onmessage = ({ data }) => {
    const job = pending.get(data.id);
    if (!job) return;
    pending.delete(data.id);
    if (data.type === 'chunk') job.resolve(data.chunk);
    else job.reject(new Error(data.message));
  };
  worker.onerror = (event) => {
    broken = new Error(`조각 준비 워커 오류: ${event?.message || '워커를 띄우지 못함'}`);
    for (const job of pending.values()) job.reject(broken);
    pending.clear();
  };
  worker.postMessage({ type: 'init', threeCoreUrl, wire });

  return {
    prepare(id, text) {
      if (broken) return Promise.reject(broken);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ type: 'prepare', id, text });
      });
    },
    close() {
      worker.terminate();
    },
  };
}

export async function prepareAllChunks(ids, { readText, preparer, prepareOnMain, onFallback = () => {}, onPrepared = () => {} }) {
  const preparedIn = { worker: 0, main: 0 };
  const timing = { parse_ms: 0, prepare_ms: 0 };
  const prepared = (k, chunk) => {
    timing.parse_ms += chunk.timing?.parse_ms ?? 0;
    timing.prepare_ms += chunk.timing?.prepare_ms ?? 0;
    onPrepared(k, chunk);
    return chunk;
  };
  const onMain = (k, text) => {
    preparedIn.main++;
    return prepared(k, prepareOnMain(text));
  };
  const jobs = [];
  for (const [k, id] of ids.entries()) {
    const text = await readText(id);
    if (!preparer) {
      jobs.push(onMain(k, text));
      continue;
    }
    jobs.push(preparer.prepare(id, text).then(
      (chunk) => { preparedIn.worker++; return prepared(k, chunk); },
      (error) => { onFallback(error); return onMain(k, text); },
    ));
  }
  return { chunks: await Promise.all(jobs), preparedIn, timing };
}
