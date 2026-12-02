'use strict';

// A deliberately small DOM: enough element, shadow-root, template and event
// behaviour to boot the widget, and nothing else. Selectors are answered by the
// handful of patterns the widget and gate module actually ask for.

const ENTITIES = { '&#215;': '\u00d7', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };

function decode(text) {
  return text.replace(/&#\d+;|&[a-z]+;/gi, (m) => {
    if (ENTITIES[m]) return ENTITIES[m];
    const num = /^&#(\d+);$/.exec(m);
    return num ? String.fromCharCode(Number(num[1])) : m;
  });
}

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.attrs = {};
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.id = '';
    this.title = '';
    this.alt = '';
    this.type = '';
    this.href = '';
    this.value = '';
    this.src = '';
    this.files = [];
    this.hidden = false;
    this.isConnected = true;
    this.shadowRoot = null;
    this._text = '';
    this._listeners = {};
  }

  get textContent() {
    return this._text;
  }

  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }

  set innerHTML(html) {
    this.children = [];
    this._text = '';
    parseInto(this, String(html));
  }

  get innerHTML() {
    return '';
  }

  get firstChild() {
    return this.children[0] || null;
  }

  appendChild(child) {
    // Real DOM semantics: appending moves the node, which is what lets
    // `while (wrap.firstChild) shadow.appendChild(wrap.firstChild)` terminate.
    if (child.parentElement && child.parentElement !== this) {
      const i = child.parentElement.children.indexOf(child);
      if (i >= 0) child.parentElement.children.splice(i, 1);
    }
    child.parentElement = this;
    if (!this.children.includes(child)) this.children.push(child);
    return child;
  }

  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parentElement = null;
    return child;
  }

  remove() {
    if (this.parentElement) this.parentElement.removeChild(this);
    this.isConnected = false;
  }

  contains(node) {
    if (node === this) return true;
    return this.children.some((child) => child.contains && child.contains(node));
  }

  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  }

  removeEventListener() {}

  dispatch(type, extra) {
    const event = Object.assign(
      {
        type,
        target: this,
        key: '',
        relatedTarget: null,
        dataTransfer: null,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {},
      },
      extra || {},
    );
    for (const fn of (this._listeners[type] || []).slice()) fn(event);
  }

  click() {
    this.dispatch('click');
  }

  attachShadow() {
    this.shadowRoot = new El('#shadow');
    return this.shadowRoot;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'class') this.className = String(value);
    if (name === 'id') this.id = String(value);
    if (name === 'title') this.title = String(value);
    if (name === 'alt') this.alt = String(value);
    if (name === 'type') this.type = String(value);
    if (name === 'src') this.src = String(value);
  }

  removeAttribute(name) {
    delete this.attrs[name];
  }

  querySelectorAll(selector) {
    const sel = String(selector || '');
    const wantClass = /^\.([\w-]+)$/.exec(sel);
    const wantTag = /^[a-z]+$/i.exec(sel);
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (wantClass && child.className.split(/\s+/).includes(wantClass[1])) out.push(child);
        if (wantTag && child.tagName === wantTag[0].toUpperCase()) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  getElementById(id) {
    if (this.id === id) return this;
    for (const child of this.children) {
      const found = child.getElementById ? child.getElementById(id) : null;
      if (found) return found;
    }
    return null;
  }

  getBoundingClientRect() {
    return { top: 0, left: 0, right: 120, bottom: 120, width: 120, height: 120 };
  }
}

const TAG_RE = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
const ATTR_RE = /([a-zA-Z_:][-\w:.]*)(?:\s*=\s*"([^"]*)")?/g;

function parseInto(root, html) {
  const stack = [root];
  let match;
  TAG_RE.lastIndex = 0;
  while ((match = TAG_RE.exec(html))) {
    const [, closing, tag, attrText, selfClosing, text] = match;
    const current = stack[stack.length - 1];

    if (text !== undefined) {
      const value = decode(text).replace(/\s+/g, ' ').trim();
      if (value) current._text = current._text ? `${current._text} ${value}` : value;
      continue;
    }
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const node = new El(tag);
    ATTR_RE.lastIndex = 0;
    let attr;
    while ((attr = ATTR_RE.exec(attrText || ''))) {
      node.setAttribute(attr[1], attr[2] === undefined ? '' : attr[2]);
    }
    if (Object.prototype.hasOwnProperty.call(node.attrs, 'hidden')) node.hidden = true;
    current.appendChild(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function makeWindow(options) {
  const o = options || {};
  const store = new Map();
  const listeners = {};

  const win = {
    innerWidth: o.innerWidth || 1440,
    innerHeight: o.innerHeight || 900,
    sessionStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
    addEventListener: (type, fn) => {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    removeEventListener: () => {},
    dispatch: (type) => {
      for (const fn of listeners[type] || []) fn({ type });
    },
    __ltryon: {},
  };
  win.top = win;
  win.window = win;
  return win;
}

function makeDocument(options) {
  const o = options || {};
  const doc = new El('#document');
  doc.title = o.title || '';
  doc.body = new El('body');
  doc.body.innerText = o.bodyText || '';
  doc.body.classList = { contains: () => false };
  doc.documentElement = new El('html');
  doc.documentElement.innerHTML = o.html || '';
  doc.head = new El('head');
  doc.createElement = (tag) => new El(tag);

  const jsonLd = o.jsonLd || [];
  const ogImage = o.ogImage === undefined ? null : o.ogImage;

  doc.querySelectorAll = (selector) => {
    if (selector === 'img' || selector === '*') return [];
    if (selector.includes('ld+json')) return jsonLd.map((text) => ({ textContent: text }));
    return [];
  };

  doc.querySelector = (selector) => {
    if (!selector) return null;
    if (ogImage && selector.includes('og:image')) {
      return { content: ogImage, getAttribute: () => ogImage };
    }
    if (selector.includes('twitter:image') && o.twitterImage) {
      return { content: o.twitterImage, getAttribute: () => o.twitterImage };
    }
    return null;
  };

  doc.addEventListener = () => {};
  doc.removeEventListener = () => {};
  return doc;
}

module.exports = { El, makeWindow, makeDocument, parseInto };
