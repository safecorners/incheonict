export function documentFullscreenApi(doc) {
  const root = doc.documentElement;
  return {
    supported: typeof root.requestFullscreen === 'function' && typeof doc.exitFullscreen === 'function',
    fullscreenElement: () => doc.fullscreenElement ?? null,
    requestFullscreen: () => root.requestFullscreen(),
    exitFullscreen: () => doc.exitFullscreen(),
    onFullscreenChange: (fn) => doc.addEventListener('fullscreenchange', fn),
  };
}

export function createFullscreenToggle(api, { onTextHidden = () => {} } = {}) {
  let textHidden = false;
  const setTextHidden = (on) => {
    if (textHidden === on) return;
    textHidden = on;
    onTextHidden(on);
  };

  api.onFullscreenChange(() => {
    if (!api.fullscreenElement()) setTextHidden(false);
  });

  async function enter() {
    setTextHidden(true);
    if (api.supported) await api.requestFullscreen().catch(() => {});
  }

  async function leave() {
    const wasFullscreen = Boolean(api.fullscreenElement());
    setTextHidden(false);
    if (wasFullscreen) await api.exitFullscreen();
  }

  return {
    press: () => (textHidden ? leave() : enter()),
    textHidden: () => textHidden,
  };
}
