export const UPLOAD_BUDGET_BYTES = 4 * 1024 * 1024;

const reportLater = (error) => queueMicrotask(() => { throw error; });

export function createUploadQueue({ budgetBytes, nextFrame, onError = reportLater }) {
  const tasks = [];
  let frameRequested = false;
  let waiters = [];

  function releaseWaiters() {
    const done = waiters;
    waiters = [];
    for (const resolve of done) resolve();
  }

  function requestFrame() {
    if (frameRequested) return;
    frameRequested = true;
    nextFrame(runFrame);
  }

  function runFrame() {
    frameRequested = false;
    const due = [];
    let spent = 0;
    while (tasks.length && (due.length === 0 || spent + tasks[0].bytes <= budgetBytes)) {
      const task = tasks.shift();
      spent += task.bytes;
      due.push(task);
    }
    const errors = [];
    for (const task of due) {
      try {
        task.run();
      } catch (error) {
        errors.push(error);
      }
    }
    if (tasks.length) requestFrame();
    else releaseWaiters();
    errors.forEach(onError);
  }

  return {
    push(task) {
      tasks.push(task);
      requestFrame();
    },
    drained() {
      if (!tasks.length && !frameRequested) return Promise.resolve();
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}
