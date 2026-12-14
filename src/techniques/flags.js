const isChoice = (t) => Array.isArray(t.choices);
const isRange = (t) => Array.isArray(t.range);
const isBuild = (t) => t.apply === 'build';
const takesShorthand = (t) => isChoice(t) && t.shorthand !== false;

export function defaultState(techniques, fromBuild = {}) {
  const state = {};
  for (const t of techniques) state[t.id] = isBuild(t) && t.id in fromBuild ? fromBuild[t.id] : t.default;
  return state;
}

function readRange(t, value) {
  if (value === undefined) return t.default;
  if (value === 'off') return false;
  const n = Number(value);
  const [min, max] = t.range;
  return value.trim() !== '' && Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

function readToggle(value) {
  if (value === undefined || value === 'on') return true;
  if (value === 'off') return false;
  return undefined;
}

function readValue(t, value) {
  if (isChoice(t)) return t.choices.some((c) => c.value === value) ? value : undefined;
  if (isRange(t)) return readRange(t, value);
  return readToggle(value);
}

function decodedOrRaw(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function splitFlag(text) {
  const at = text.indexOf('=');
  return at < 0 ? [text, undefined] : [text.slice(0, at), text.slice(at + 1)];
}

export function parseFlags(search, techniques, fromBuild = {}) {
  const state = defaultState(techniques, fromBuild);
  const unknown = [];
  const byId = new Map(techniques.map((t) => [t.id, t]));
  const choiceOwner = new Map(techniques.filter(takesShorthand).flatMap((t) => t.choices.map((c) => [c.value, t])));
  for (const raw of search.replace(/^\?/, '').split('&').filter(Boolean)) {
    const text = decodedOrRaw(raw);
    const [name, value] = splitFlag(text);
    const owner = value === undefined ? choiceOwner.get(name) : undefined;
    const t = owner ?? byId.get(name);
    const read = t && !isBuild(t) ? readValue(t, owner ? name : value) : undefined;
    if (read === undefined) unknown.push(text);
    else state[t.id] = read;
  }
  return { state, unknown };
}

const startsWithLetter = (value) => /^[a-z]/i.test(value);

function flagFor(t, value) {
  if (isChoice(t)) return takesShorthand(t) && startsWithLetter(value) ? value : `${t.id}=${value}`;
  if (value === false) return `${t.id}=off`;
  if (isRange(t)) return `${t.id}=${value}`;
  return t.id;
}

export function toFlags(state, techniques) {
  const parts = techniques.filter((t) => !isBuild(t) && state[t.id] !== t.default).map((t) => flagFor(t, state[t.id]));
  return parts.length ? `?${parts.join('&')}` : '';
}

const shownInPanel = (choice, value) => choice.inPanel !== false || choice.value === value;

function panelRow(t, value) {
  const row = { id: t.id, label: t.label, apply: t.apply };
  if (isChoice(t)) {
    const options = t.choices.filter((c) => shownInPanel(c, value)).map(({ value: v, label }) => ({ value: v, label, checked: v === value }));
    return { ...row, control: 'choice', options };
  }
  if (isRange(t)) {
    const [min, max] = t.range;
    return { ...row, control: 'range', checked: value !== false, value: value === false ? t.default : value, min, max, step: t.step, unit: t.unit };
  }
  if (isBuild(t)) return { ...row, control: 'link', checked: value, variant: t.variant };
  return { ...row, control: 'toggle', checked: value };
}

export function panelRows(techniques, state) {
  return techniques.map((t) => panelRow(t, state[t.id]));
}

export function reloadHref(href, state, techniques) {
  const url = new URL(href);
  url.search = toFlags(state, techniques);
  return url.href;
}
