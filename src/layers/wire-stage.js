import { farChunks } from '../techniques/lod.js';

export function createWireStage({ attach, detach }) {
  const shown = new Map();
  let closed = false;

  function drop(k) {
    if (!shown.has(k)) return;
    detach(shown.get(k));
    shown.delete(k);
  }

  return {
    show(k, chunk) {
      if (closed || shown.has(k)) return false;
      shown.set(k, attach(k, chunk));
      return true;
    },
    drop,
    close() {
      closed = true;
      for (const k of [...shown.keys()]) drop(k);
    },
  };
}

export function createPencilLines({ reach_m, attach, detach }) {
  const drawn = new Map();
  return {
    update(boxes, eye, isDrawable) {
      const far = farChunks(boxes, eye, reach_m);
      boxes.forEach((_, k) => {
        const wanted = far[k] === 0 && isDrawable(k);
        if (wanted === drawn.has(k)) return;
        if (wanted) {
          drawn.set(k, attach(k));
          return;
        }
        detach(drawn.get(k));
        drawn.delete(k);
      });
    },
  };
}
