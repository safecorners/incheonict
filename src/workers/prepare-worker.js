import { prepareChunk, triangulatorFrom, chunkTransferables } from '../data/building-chunk.js';

const reportedByEachJob = () => {};
let triangulatorReady = null;
let options = {};

function loadTriangulator(threeCoreUrl) {
  const ready = import(threeCoreUrl).then(triangulatorFrom);
  ready.catch(reportedByEachJob);
  return ready;
}

async function prepareJob({ id, text }) {
  try {
    const triangulate = await triangulatorReady;
    const chunk = prepareChunk(JSON.parse(text), triangulate, options);
    self.postMessage({ type: 'chunk', id, chunk }, chunkTransferables(chunk));
  } catch (error) {
    self.postMessage({ type: 'failed', id, message: `${id} 준비 실패: ${error?.message ?? error}` });
  }
}

self.onmessage = ({ data }) => {
  if (data.type !== 'init') {
    prepareJob(data);
    return;
  }
  options = { wire: data.wire };
  triangulatorReady = loadTriangulator(data.threeCoreUrl);
};
