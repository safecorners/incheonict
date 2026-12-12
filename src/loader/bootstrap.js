// 부트스트랩: 문서 맨 앞(<head>)의 classic 스크립트. 빌드가 feed.js(export를 뗀 것) 뒤에 이 파일을 붙이고
// __boot.init(블록 바이트 표)를 부른다. 앱 본체를 <script type="module">로 두면 문서 파싱이 끝날 때까지 미뤄지므로,
// 앱 소스는 실행되지 않는 블록(#app-src)으로 두고 여기서 Blob URL 모듈로 import()한다. import()는 파싱 끝을 기다리지 않는다.
// 0단계(모눈종이·제목·로딩 %)는 HTML/CSS로 이미 그려진다. 여기서는 진행률을 적고 단계 표시(performance.mark)를 남긴다.
(function () {
  const mark = (name) => performance.mark(name);
  const setProgressText = (text) => {
    const el = document.getElementById('progress');
    if (el) el.textContent = text;
  };
  // 한 번 실패하면 그 문구를 남긴다. 뒤이어 오는 도착 신호가 %로 덮어쓰면 실패가 보이지 않는다.
  let failed = false;
  const showProgress = (p) => {
    if (!failed) setProgressText(`${Math.floor(p * 100)}%`);
  };
  const fail = (error) => {
    console.error(error);
    if (failed) return;
    failed = true;
    setProgressText('불러오기 실패');
  };
  // 50 ms 넘는 메인 스레드 작업(Long Tasks). 문서 맨 앞에서 관측을 시작한다. 지원하지 않으면 null.
  let longTasks = null;
  try {
    const list = [];
    new PerformanceObserver((entries) => {
      for (const e of entries.getEntries()) list.push({ startTime: e.startTime, duration: e.duration });
    }).observe({ type: 'longtask', buffered: true });
    longTasks = list;
  } catch { /* 관측 불가 */ }

  window.__boot = {
    longTasks,
    init(expect) {
      const feed = createFeed({ expect, mark, onProgress: showProgress });
      window.__feed = feed;
      // 문서 파싱이 끝났는데 안 온 블록이 있으면(전송이 중간에 끊김) 그 블록을 기다리는 앱을 거부하고 실패를 보인다.
      document.addEventListener('DOMContentLoaded', () => {
        const missing = feed.missing();
        if (!missing.length) return;
        const error = new Error(`데이터가 끝까지 오지 않았습니다: ${missing.join(', ')}`);
        feed.fail(error);
        fail(error);
      });
    },
    // #app-src 바로 뒤에서 부른다. 그 앞의 0단계 화면은 이미 문서에 들어와 있다.
    start() {
      mark('stage-0');
      const src = document.getElementById('app-src').textContent;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      import(url).catch(fail);
    },
  };
})();
