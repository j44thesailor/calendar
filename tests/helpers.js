const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

function makeStyle(initial) {
  const st = Object.assign({}, initial || {});
  Object.defineProperty(st, "setProperty", {
    enumerable: false,
    configurable: true,
    value: function (k, v) { st[k] = String(v); }
  });
  Object.defineProperty(st, "getPropertyValue", {
    enumerable: false,
    configurable: true,
    value: function (k) { return st[k] !== undefined ? String(st[k]) : ""; }
  });
  Object.defineProperty(st, "removeProperty", {
    enumerable: false,
    configurable: true,
    value: function (k) { delete st[k]; }
  });
  return st;
}

function makeCanvas2DContext() {
  return {
    imageSmoothingEnabled: true,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    globalAlpha: 1,
    lineWidth: 1,
    fillRect: function () {},
    clearRect: function () {},
    strokeRect: function () {},
    beginPath: function () {},
    closePath: function () {},
    moveTo: function () {},
    lineTo: function () {},
    stroke: function () {},
    fill: function () {},
    save: function () {},
    restore: function () {},
    createImageData: function (w, h) {
      const width = Math.max(1, Number(w) || 1);
      const height = Math.max(1, Number(h) || 1);
      return { width: width, height: height, data: new Uint8ClampedArray(width * height * 4) };
    },
    putImageData: function () {}
  };
}

function makeElement(tag, doc) {
  const el = {
    innerHTML: "",
    textContent: "",
    style: makeStyle(),
    dataset: {},
    children: [],
    attributes: {},
    parentNode: null,
    _listeners: {},
    id: "",
    value: "",
    type: "",
    name: "",
    placeholder: "",
    maxLength: 0,
    rows: 0,
    disabled: false,
    offsetParent: null,
    tagName: String(tag || "div").toUpperCase(),
    get firstChild() { return this.children.length ? this.children[0] : null; },
    appendChild: function (child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild: function (child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      if (child) child.parentNode = null;
      return child;
    },
    remove: function () { if (this.parentNode) this.parentNode.removeChild(this); },
    getBoundingClientRect: function () { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; },
    classList: null,
    setAttribute: function (name, value) {
      const s = String(value);
      this.attributes[name] = s;
      if (name === "id") this.id = s;
      if (name === "class") {
        this.className = s;
        if (this.classList) {
          this.classList._classes = s.trim() ? s.trim().split(/\s+/) : [];
        }
      }
      if (name.startsWith("data-")) this.dataset[name.slice(5)] = s;
    },
    getAttribute: function (name) {
      if (this.attributes[name] !== undefined) return this.attributes[name];
      if (name === "id") return this.id;
      if (name === "class") return this.className;
      if (name.startsWith("data-") && this.dataset[name.slice(5)] !== undefined) return this.dataset[name.slice(5)];
      return undefined;
    },
    removeAttribute: function (name) {
      delete this.attributes[name];
      if (name === "id") {
        if (doc && this._id) delete doc._byId[this._id];
        this._id = "";
      }
      if (name.startsWith("data-")) delete this.dataset[name.slice(5)];
    },
    addEventListener: function (type, cb) { if (!this._listeners[type]) this._listeners[type] = []; this._listeners[type].push(cb); },
    removeEventListener: function (type, cb) { if (!this._listeners[type]) return; this._listeners[type] = this._listeners[type].filter(function (f) { return f !== cb; }); },
    dispatchEvent: function (ev) {
      const t = ev && ev.type;
      if (ev && typeof ev === "object" && !ev.target) ev.target = this;
      if (t && this._listeners[t]) this._listeners[t].slice().forEach(function (cb) { try { cb(ev); } catch (e) {} });
      if (typeof this.onkeydown === "function" && t === "keydown") this.onkeydown(ev);
      if (typeof this.onclick === "function" && t === "click") this.onclick(ev);
      if (typeof this.onsubmit === "function" && t === "submit") this.onsubmit(ev);
      return true;
    },
    focus: function () { if (doc) doc.activeElement = this; },
    closest: function (sel) {
      if (!sel || typeof sel !== "string") return null;
      let cur = this;
      while (cur) {
        if (matches(cur, sel)) return cur;
        cur = cur.parentNode || null;
      }
      return null;
    },
    querySelector: function (sel) { if (sel.indexOf(":last-child") !== -1) { const base = sel.replace(":last-child","").trim(); const kids = this.children.filter(function(n){return matches(n,base);}); return kids.length ? kids[kids.length-1] : null; } const all = collect(this); return matchSelector(all, sel)[0] || null; },
    querySelectorAll: function (sel) { const all = collect(this); return matchSelector(all, sel); }
  };
  el.classList = {
    _classes: [],
    add: function () {
      for (let i = 0; i < arguments.length; i++) {
        const c = arguments[i];
        if (c && !this._classes.includes(c)) this._classes.push(c);
      }
    },
    remove: function () {
      for (let i = 0; i < arguments.length; i++) {
        const c = arguments[i];
        const idx = this._classes.indexOf(c);
        if (idx !== -1) this._classes.splice(idx, 1);
      }
    },
    contains: function (c) { return this._classes.includes(c); },
    toggle: function (c, force) { if (force === undefined) force = !this.contains(c); if (force) this.add(c); else this.remove(c); return force; }
  };
  // id setter registration
  Object.defineProperty(el, "id", {
    get: function () { return this._id || ""; },
    set: function (v) {
      this._id = v;
      if (doc && v) doc._byId[v] = this;
      this.attributes.id = v;
    }
  });
  el._id = "";
  if (tag === "input" || tag === "select" || tag === "textarea") {
    el.value = "";
    el.type = "";
    el.name = "";
    el.placeholder = "";
    el.maxLength = 0;
    el.rows = 0;
    el.disabled = false;
    el.offsetParent = el;
  }
  if (tag === "option") {
    el.value = "";
    el.textContent = "";
    el.selected = false;
  }
  if (String(tag).toLowerCase() === "canvas") {
    el.width = 208;
    el.height = 104;
    el._ctx2d = null;
    el.getContext = function (type) {
      if (type === "2d") {
        if (!this._ctx2d) this._ctx2d = makeCanvas2DContext();
        return this._ctx2d;
      }
      return null;
    };
  }
  // sync initial id if passed? none
  return el;
}

function collect(root) {
  const out = [];
  function walk(node) {
    if (!node || !node.children) return;
    for (const c of node.children) { out.push(c); walk(c); }
  }
  walk(root);
  return out;
}

function matchSelector(nodes, sel) {
  sel = sel.trim();
  const res = [];
  for (const node of nodes) {
    if (matches(node, sel)) res.push(node);
  }
  return res;
}

function matchesSingle(node, sel) {
  if (!node || !sel) return false;
  let rest = sel.trim();
  if (!rest) return false;

  // Handle :not([tabindex="-1"])
  const notMatch = rest.match(/:not\(([^)]+)\)/);
  if (notMatch) {
    if (matchesSingle(node, notMatch[1])) return false;
    rest = rest.replace(notMatch[0], "");
  }

  // Extract attribute selectors: [attr] or [attr='val'] or [attr="val"] or [attr=val]
  const attrRegex = /\[([^\]=~|^$*]+)(?:([~|^$*]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
  let am;
  while ((am = attrRegex.exec(rest)) !== null) {
    const attr = am[1].trim();
    const op = am[2];
    const expected = am[3] !== undefined ? am[3] : (am[4] !== undefined ? am[4] : am[5]);
    const actual = node.getAttribute ? node.getAttribute(attr) : undefined;
    if (op) {
      if (actual === undefined || actual === null) return false;
      const actStr = String(actual);
      const expStr = String(expected || "");
      if (op === "=" && actStr !== expStr) return false;
      if (op === "*=" && actStr.indexOf(expStr) === -1) return false;
      if (op === "^=" && !actStr.startsWith(expStr)) return false;
      if (op === "$=" && !actStr.endsWith(expStr)) return false;
      if (op === "~=" && (" " + actStr + " ").indexOf(" " + expStr + " ") === -1) return false;
      if (op === "|=" && actStr !== expStr && !actStr.startsWith(expStr + "-")) return false;
    } else {
      if (actual === undefined || actual === null) return false;
    }
  }
  rest = rest.replace(/\[[^\]]+\]/g, "");

  // Extract #id tokens
  const idRegex = /#([a-zA-Z0-9_-]+)/g;
  let im;
  while ((im = idRegex.exec(rest)) !== null) {
    if (node.id !== im[1]) return false;
  }
  rest = rest.replace(/#[a-zA-Z0-9_-]+/g, "");

  // Extract .class tokens
  const clsRegex = /\.([a-zA-Z0-9_-]+)/g;
  let cm;
  while ((cm = clsRegex.exec(rest)) !== null) {
    const cls = cm[1];
    const hasCls = (node.classList && node.classList.contains(cls)) ||
      ((" " + (node.className || "") + " ").indexOf(" " + cls + " ") !== -1);
    if (!hasCls) return false;
  }
  rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, "").trim();

  // Remaining tag name (if any)
  if (rest) {
    if (rest === "*") return true;
    const tagMatch = rest.match(/^([a-zA-Z0-9_-]+)$/);
    if (!tagMatch) return false;
    if (!node.tagName || node.tagName.toUpperCase() !== tagMatch[1].toUpperCase()) return false;
  }
  return true;
}

function matches(node, sel) {
  if (!node || !sel) return false;
  if (sel.indexOf(",") !== -1) {
    return sel.split(",").some(function (s) { return matches(node, s.trim()); });
  }
  return matchesSingle(node, sel);
}

function fresh(seed, options) {
  const opts = options && typeof options === "object" ? options : {};
  const data = {};
  if (typeof seed === "string") data["calendar.v1"] = seed;
  else if (seed && typeof seed === "object") Object.assign(data, seed);

  const localStorage = {
    quotaExceeded: false,
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem: function (k, v) {
      if (this.quotaExceeded) { const err = new Error("Quota exceeded"); err.name = "QuotaExceededError"; throw err; }
      data[k] = String(v);
    },
    removeItem: function (k) { delete data[k]; },
    clear: function () { for (const k in data) delete data[k]; },
    key: function (i) { return Object.keys(data)[i] || null; },
    get length() { return Object.keys(data).length; },
    _data: data
  };

  const doc = {
    _byId: {},
    activeElement: null,
    createElement: function (tag) { return makeElement(tag, this); },
    createElementNS: function (ns, tag) { 
      const el = makeElement(tag, this);
      el.namespaceURI = ns;
      return el; 
    },
    createTextNode: function (text) {
      return {
        textContent: text,
        nodeType: 3,
        parentNode: null
      };
    },
    getElementById: function (id) {
      if (this._byId[id]) return this._byId[id];
      const el = this.createElement("div");
      el.id = id;
      return el;
    },
    querySelector: function (sel) {
      return this.body && this.body.querySelector ? this.body.querySelector(sel) : null;
    },
    querySelectorAll: function (sel) {
      return this.body && this.body.querySelectorAll ? this.body.querySelectorAll(sel) : [];
    },
    removeEventListener: function () {},
    body: null,
    documentElement: null,
    addEventListener: function () {}
  };
  doc.body = makeElement("body", doc);
  doc.body.style = makeStyle({ userSelect: "" });
  doc.documentElement = makeElement("html", doc);

  function HTMLCanvasElementCtor() {}

  const window = {
    document: doc,
    localStorage: localStorage,
    crypto: crypto.webcrypto,
    innerWidth: 1024,
    innerHeight: 768,
    Intl: Intl,
    Date: Date,
    HTMLCanvasElement: HTMLCanvasElementCtor,
    matchMedia: opts.matchMedia || function (query) {
      const reduced = Boolean(opts.reducedMotion) && String(query).indexOf("prefers-reduced-motion") !== -1;
      return {
        matches: reduced,
        media: query,
        addEventListener: function () {},
        removeEventListener: function () {},
        addListener: function () {},
        removeListener: function () {}
      };
    },
    Event: (typeof Event !== "undefined") ? Event : function (type) { this.type = type; },
    KeyboardEvent: function (type, init) { this.type = type; Object.assign(this, init || {}); },
    addEventListener: function () {},
    removeEventListener: function () {},
    dispatchEvent: function () { return true; },
    navigator: { vibrate: function () {} },
    requestAnimationFrame: function (cb) {
      const t = setTimeout(function () { cb(Date.now()); }, 16);
      if (t && typeof t.unref === "function") t.unref();
      return t;
    },
    cancelAnimationFrame: function (id) { clearTimeout(id); },
    setTimeout: setTimeout,
    clearTimeout: clearTimeout
  };
  doc.defaultView = window;

  const sandbox = Object.assign({}, global, {
    window: window,
    localStorage: localStorage,
    crypto: crypto.webcrypto,
    console: console,
    document: doc,
    Intl: Intl,
    Date: Date,
    HTMLCanvasElement: HTMLCanvasElementCtor,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    navigator: window.navigator,
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: window.cancelAnimationFrame,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    AbortController: AbortController
  });
  vm.createContext(sandbox);

  const moduleFiles = [
    "date.js",
    "lunar.js",
    "icons.js",
    "store.js",
    "audio.js",
    "pixel-world.js",
    "calendar-views.js",
    "pickers.js",
    "modal.js",
    "interactions.js",
    "toast.js",
    "habits.js",
    "tasks.js",
    "analytics.js",
    "focus.js",
    "ai.js",
    "ai-ui.js",
    "cmdk.js",
    "sync-core.js"
  ];
  for (let i = 0; i < moduleFiles.length; i++) {
    const code = fs.readFileSync(path.join(__dirname, "..", "js", moduleFiles[i]), "utf8");
    vm.runInContext(code, sandbox);
  }

  return { sandbox: sandbox, data: data, localStorage: localStorage, Cal: sandbox.window.Cal, document: doc, window: window };
}

module.exports = { fresh };

// fix localStorage.length getter issue: define as property already
// helper collect for doc-level search not needed
function collectWrapper() {}
