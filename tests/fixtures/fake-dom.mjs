const VOID_TAGS = new Set(['input']);
const BOOLEAN_PROPS = new Set(['checked', 'disabled', 'hidden']);
const REFLECTED_PROPS = { type: 'type', name: 'name', value: 'value', className: 'class', title: 'title', href: 'href', min: 'min', max: 'max', step: 'step' };

const escapeText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s) => escapeText(s).replace(/"/g, '&quot;');
const dataAttr = (key) => `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

export class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.text = null;
    this.dataset = new Proxy({}, {
      set: (target, key, value) => {
        target[key] = String(value);
        this.attributes.set(dataAttr(key), String(value));
        return true;
      },
    });
    const styleProps = new Map();
    this.style = {
      setProperty: (name, value) => {
        styleProps.set(name, value);
        this.attributes.set('style', [...styleProps].map(([k, v]) => `${k}: ${v};`).join(' '));
      },
    };
  }

  get classList() {
    const names = new Set(this.className.split(' ').filter(Boolean));
    const write = () => { this.className = [...names].join(' '); };
    return {
      add: (name) => { names.add(name); write(); },
      remove: (name) => { names.delete(name); write(); },
      toggle: (name, on = !names.has(name)) => { names[on ? 'add' : 'delete'](name); write(); },
      contains: (name) => names.has(name),
    };
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }

  get textContent() { return this.text ?? this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  set textContent(value) {
    this.children = [];
    this.text = String(value);
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node === '' || node === null || node === undefined) continue;
      if (typeof node !== 'string') node.parentNode = this;
      this.text = null;
      this.children.push(node);
    }
  }

  prepend(...nodes) {
    const rest = this.children;
    this.children = [];
    this.append(...nodes, ...rest);
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.text = null;
    this.append(...nodes);
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }

  dispatch(type) {
    for (const fn of this.listeners.get(type) ?? []) fn({ type, target: this });
  }

  root() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node;
  }

  descendants() {
    return this.children.filter((c) => typeof c !== 'string').flatMap((c) => [c, ...c.descendants()]);
  }

  click() {
    if (this.tagName === 'BUTTON') {
      this.dispatch('click');
      return;
    }
    if (this.type === 'checkbox') this.checked = !this.checked;
    if (this.type === 'radio') {
      if (this.checked) return;
      for (const other of this.root().descendants()) {
        if (other.type === 'radio' && other.name === this.name) other.checked = false;
      }
      this.checked = true;
    }
    this.dispatch('change');
  }

  get outerHTML() {
    const tag = this.tagName.toLowerCase();
    const attrs = [...this.attributes].map(([k, v]) => (v === '' && BOOLEAN_PROPS.has(k) ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`)).join('');
    if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
    const inner = this.text !== null ? escapeText(this.text) : this.children.map((c) => (typeof c === 'string' ? escapeText(c) : c.outerHTML)).join('');
    return `<${tag}${attrs}>${inner}</${tag}>`;
  }
}

for (const [prop, attr] of Object.entries(REFLECTED_PROPS)) {
  Object.defineProperty(FakeElement.prototype, prop, {
    get() { return this.attributes.get(attr) ?? ''; },
    set(value) { this.attributes.set(attr, String(value)); },
  });
}

for (const prop of BOOLEAN_PROPS) {
  Object.defineProperty(FakeElement.prototype, prop, {
    get() { return this.attributes.has(prop); },
    set(value) {
      if (value) this.attributes.set(prop, '');
      else this.attributes.delete(prop);
    },
  });
}

export function installFakeDocument() {
  const keyListeners = [];
  globalThis.document = {
    createElement: (tag) => new FakeElement(tag),
    addEventListener: (type, fn) => { if (type === 'keydown') keyListeners.push(fn); },
    press: (key) => { for (const fn of keyListeners) fn({ key }); },
  };
  return globalThis.document;
}
