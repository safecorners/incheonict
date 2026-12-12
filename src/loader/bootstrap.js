(function () {
  const mark = (name) => performance.mark(name);
  const setProgressText = (text) => {
    const el = document.getElementById('progress');
    if (el) el.textContent = text;
  };
  const setProgressBar = (percent) => {
    const el = document.getElementById('progress-bar');
    if (el) el.style.width = `${percent}%`;
  };
  let failed = false;
  const showProgress = (fractions) => {
    if (failed) return;
    const { percent, text } = loadingProgress(fractions);
    setProgressText(text);
    setProgressBar(percent);
  };
  const fail = (error) => {
    console.error(error);
    if (failed) return;
    failed = true;
    setProgressText('불러오기 실패');
  };
  const observeLongTasksOrNull = () => {
    try {
      const list = [];
      new PerformanceObserver((entries) => {
        for (const e of entries.getEntries()) list.push({ startTime: e.startTime, duration: e.duration });
      }).observe({ type: 'longtask', buffered: true });
      return list;
    } catch {
      return null;
    }
  };
  const longTasks = observeLongTasksOrNull();

  window.__boot = {
    longTasks,
    init(expect) {
      const feed = createFeed({ expect, mark, onProgress: showProgress });
      window.__feed = feed;
      document.addEventListener('DOMContentLoaded', () => {
        const missing = feed.missing();
        if (!missing.length) return;
        const error = new Error(`데이터가 끝까지 오지 않았습니다: ${missing.join(', ')}`);
        feed.fail(error);
        fail(error);
      });
    },
    start() {
      mark('stage-0');
      const src = document.getElementById('app-src').textContent;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      import(url).catch(fail);
    },
  };
})();
