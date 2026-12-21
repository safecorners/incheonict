export function createNotices(root) {
  const box = document.createElement('p');
  box.className = 'notices';
  box.hidden = true;
  root.prepend(box);
  const shown = new Map();

  function set(kind, text) {
    const line = shown.get(kind);
    if ((line?.textContent ?? null) === text) return;
    if (text === null) {
      shown.delete(kind);
    } else if (line) {
      line.textContent = text;
    } else {
      const added = document.createElement('span');
      added.textContent = text;
      shown.set(kind, added);
    }
    box.replaceChildren(...shown.values());
    box.hidden = shown.size === 0;
  }

  return { set, lines: () => [...shown.values()].map((line) => line.textContent) };
}
