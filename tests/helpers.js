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
  let html = "";
  const el = {
    // Như trình duyệt: gán innerHTML là bỏ hết phần tử con cũ.
    get innerHTML() { return html; },
    set innerHTML(v) {
      html = String(v);
      this.children.forEach(function (c) { if (c) c.parentNode = null; });
      this.children = [];
    },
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
    contains: function (other) { for (let n = other; n; n = n.parentNode) if (n === this) return true; return false; },
    get isConnected() { for (let n = this; n; n = n.parentNode) if (doc && (n === doc.body || n === doc.documentElement)) return true; return false; },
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
      if (t && this._listeners[t]) this._listeners[t].slice().forEach(function (cb) { try { cb(ev); } catch (e) { if (doc) doc._listenerErrors.push(e); } });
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

// Mỗi file js/ chỉ đọc và biên dịch một lần cho cả tiến trình; mỗi fresh() vẫn chạy lại mã trong context riêng.
const scriptCache = {};
function runModule(sandbox, file) {
  if (!scriptCache[file]) {
    const full = path.join(__dirname, "..", "js", file);
    scriptCache[file] = new vm.Script(fs.readFileSync(full, "utf8"), { filename: full });
  }
  scriptCache[file].runInContext(sandbox);
}

// options:
//   matchMedia, reducedMotion   như cũ
//   data                        object lưu trữ dùng chung (hai tab cùng trình duyệt), xem freshTabs()
//   quotaChars                  giới hạn tổng số ký tự (khóa + giá trị) của localStorage, giống trình duyệt thật
//   Date                        lớp Date giả, xem fakeDate()
function fresh(seed, options) {
  const opts = options && typeof options === "object" ? options : {};
  const DateCtor = opts.Date || Date;
  const data = opts.data || {};
  if (typeof seed === "string") data["calendar.v1"] = seed;
  else if (seed && typeof seed === "object") Object.assign(data, seed);

  const localStorage = {
    quotaExceeded: false,
    quotaChars: typeof opts.quotaChars === "number" ? opts.quotaChars : Infinity,
    onChange: null, // freshTabs() gắn vào để phát sự kiện "storage" cho tab khác
    usedChars: function () { let n = 0; for (const k in data) n += k.length + data[k].length; return n; },
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem: function (k, v) {
      if (this.quotaExceeded) { const err = new Error("Quota exceeded"); err.name = "QuotaExceededError"; throw err; }
      const next = String(v);
      const old = Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
      if (this.quotaChars !== Infinity) {
        const after = this.usedChars() - (old === null ? 0 : k.length + old.length) + k.length + next.length;
        if (after > this.quotaChars) { const err = new Error("Quota exceeded"); err.name = "QuotaExceededError"; throw err; }
      }
      data[k] = next;
      if (this.onChange && old !== next) this.onChange(k, next);
    },
    removeItem: function (k) {
      const had = Object.prototype.hasOwnProperty.call(data, k);
      delete data[k];
      if (this.onChange && had) this.onChange(k, null);
    },
    clear: function () { for (const k in data) delete data[k]; },
    key: function (i) { return Object.keys(data)[i] || null; },
    get length() { return Object.keys(data).length; },
    _data: data
  };

  const doc = {
    _byId: {},
    _listenerErrors: [], // lỗi ném ra trong listener: trình duyệt chỉ ghi console, test phải kiểm tra danh sách này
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
    Date: DateCtor,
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
    Date: DateCtor,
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
    "recurrence.js",
    "store.js",
    "audio.js",
    "pixel-world.js",
    "calendar-views.js",
    "dialog.js",
    "pickers.js",
    "event-form.js",
    "ics.js",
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
    "sync-core.js",
    "pwa.js",
    "reminders.js",
    "rollover.js",
    "mobile-ui.js"
  ];
  for (let i = 0; i < moduleFiles.length; i++) {
    runModule(sandbox, moduleFiles[i]);
  }

  return { sandbox: sandbox, data: data, localStorage: localStorage, Cal: sandbox.window.Cal, document: doc, window: window };
}

// ==================== Đồng hồ giả ====================
function mkClock() {
  let now = 0, seq = 0;
  const q = [];
  return {
    now: function () { return now; },
    setTimeout: function (fn, ms) { const id = ++seq; q.push({ id: id, at: now + ms, fn: fn }); return id; },
    clearTimeout: function (id) { const i = q.findIndex(function (t) { return t.id === id; }); if (i !== -1) q.splice(i, 1); },
    advance: function (ms) {
      const target = now + ms;
      for (;;) {
        q.sort(function (a, b) { return a.at - b.at || a.id - b.id; });
        const t = q[0];
        if (!t || t.at > target) break;
        q.shift(); now = t.at; t.fn();
      }
      now = target;
    },
    pending: function () { return q.length; }
  };
}

// Lớp Date có Date.now() điều khiển được: const D = fakeDate(ms); D.tick(1000); fresh(seed, { Date: D }).
function fakeDate(startMs) {
  let now = startMs;
  class FakeDate extends Date {
    constructor(...args) { if (args.length === 0) super(now); else super(...args); }
    static now() { return now; }
    static tick(ms) { now += ms; }
    static set(ms) { now = ms; }
  }
  return FakeDate;
}

const tick = function () { return new Promise(function (r) { setImmediate(r); }); };
const clone = function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };

// ==================== Hai tab chung localStorage ====================
// Ghi ở một tab → sự kiện "storage" xếp hàng cho các tab khác; deliver() mới giao (giống trình duyệt: không đồng bộ).
// app.js xử lý sự kiện này bằng Cal.store.reload() khi key là "calendar.v1"; ở đây làm đúng như vậy.
function freshTabs(count, seed, options) {
  const data = {};
  const tabs = [];
  const queue = [];
  for (let i = 0; i < count; i++) {
    const env = fresh(i === 0 ? seed : undefined, Object.assign({}, options, { data: data }));
    env.closed = false;
    env.closeTab = function () { env.closed = true; env.localStorage.onChange = null; };
    env.localStorage.onChange = function (key, value) {
      tabs.forEach(function (t) { if (t !== env && !t.closed) queue.push({ tab: t, key: key, newValue: value }); });
    };
    tabs.push(env);
  }
  return {
    tabs: tabs,
    data: data,
    pending: function () { return queue.length; },
    deliver: function () {
      while (queue.length) {
        const m = queue.shift();
        if (!m.tab.closed && m.key === "calendar.v1") m.tab.Cal.store.reload();
      }
    }
  };
}

// ==================== Cloud giả nhiều máy ====================
// Hợp đồng backend mà js/sync.js và cloud giả cùng theo:
//   transactDoc(uid, mergeFn) → Promise<{ data, wrote }>
//     mergeFn(remote) nhận { events, settings, schemaVersion } hoặc null (chưa có tài liệu), trả gói cần ghi, hoặc null để không ghi.
//     mergeFn PHẢI thuần: có thể bị gọi lại nhiều lần khi tài liệu đổi giữa chừng. Ném lỗi → promise reject, không ghi gì.
//     data là nội dung đang nằm trên cloud sau giao dịch (bản vừa ghi, hoặc bản đọc được nếu không ghi).
//     Mất mạng → reject { code: "unavailable" }. Quá 5 lần xung đột → reject { code: "aborted" }.
//   subscribeDoc(uid, onSnap, onErr) → unsubscribe; writeDoc(uid, payload) là setDoc mù (kiểu cũ).
//
// createCloud({ manual: true }): mọi bước mạng nằm trong hàng đợi cloud.jobs, test tự chọn thứ tự bằng cloud.run(i).
// Mặc định: mỗi bước tự chạy ở setImmediate. await cloud.settle() chờ tới khi hết việc.
const MAX_ATTEMPTS = 5;
function backendError(code) { return Object.assign(new Error(code), { code: code }); }
function createCloud(options) {
  const opts = options || {};
  let serverMs = 1000;
  const conflicts = [];
  const cloud = {
    docs: {},
    jobs: [],
    backends: [],
    stats: { transactions: 0, attempts: 0, commits: 0, blindWrites: 0 },
    get: function (uid) { const d = cloud.docs[uid]; return d ? clone(d.data) : null; },
    // Ghi thẳng lên cloud như một máy khác vừa ghi (vd app bản cũ).
    put: function (uid, payload) {
      const prev = cloud.docs[uid];
      serverMs += 10;
      cloud.docs[uid] = { data: checkPayload(payload), version: (prev ? prev.version : 0) + 1, updatedAtMs: serverMs };
      cloud.backends.forEach(function (b) { b._notify(uid); });
    },
    // Chen fn() vào giữa lúc đọc và lúc ghi của giao dịch kế tiếp → ép xung đột thật. times lần liên tiếp.
    conflictNext: function (fn, times) { for (let i = 0; i < (times || 1); i++) conflicts.push(fn); },
    run: function (i) { const j = cloud.jobs.splice(i || 0, 1)[0]; if (j) j(); return !!j; },
    settle: async function () {
      for (let idle = 0, guard = 0; idle < 3; guard++) {
        if (guard > 10000) throw new Error("cloud giả không lắng xuống");
        if (cloud.jobs.length) { idle = 0; if (opts.manual) cloud.run(0); } else idle++;
        await tick();
      }
    },
    backend: makeBackend
  };
  function later(fn) {
    cloud.jobs.push(fn);
    if (!opts.manual) setImmediate(function () { const i = cloud.jobs.indexOf(fn); if (i !== -1) cloud.run(i); });
  }
  // Mô phỏng Firestore + firestore.rules: từ chối khóa lạ ở cấp cao, undefined, mảng lồng mảng.
  function checkPayload(payload) {
    const bad = function (why) { return Object.assign(backendError("invalid-argument"), { message: "invalid-argument: " + why }); };
    if (!payload || !Array.isArray(payload.events)) throw bad("events phải là mảng");
    Object.keys(payload).forEach(function (k) { if (["events", "settings", "schemaVersion"].indexOf(k) === -1) throw backendError("permission-denied"); });
    (function walk(v, inArray, at) {
      if (v === undefined) throw bad("undefined ở " + at);
      if (Array.isArray(v)) { if (inArray) throw bad("mảng lồng mảng ở " + at); v.forEach(function (x, i) { walk(x, true, at + "[" + i + "]"); }); }
      else if (v && typeof v === "object") Object.keys(v).forEach(function (k) { walk(v[k], false, at + "." + k); });
    })(payload, false, "payload");
    return clone(payload);
  }
  function makeBackend() {
    const subs = [];
    const b = {
      online: true, authCb: null, writes: [], errors: [],
      onAuthChanged: function (cb) { b.authCb = cb; return function () {}; },
      signIn: function () { return Promise.resolve(); },
      signOut: function () { if (b.authCb) b.authCb(null); return Promise.resolve(); },
      login: function (user) { b.authCb(user); },
      setOnline: function (v) { b.online = v; if (v) subs.forEach(function (s) { queueSnap(s); }); },
      subscribeDoc: function (uid, onSnap, onErr) {
        const s = { uid: uid, onSnap: onSnap, onErr: onErr, active: true, seen: -1 };
        subs.push(s);
        queueSnap(s);
        return function () { s.active = false; const i = subs.indexOf(s); if (i !== -1) subs.splice(i, 1); };
      },
      writeDoc: function (uid, payload) {
        cloud.stats.blindWrites++;
        return new Promise(function (resolve, reject) {
          later(function () {
            if (!b.online) { reject(backendError("unavailable")); return; }
            try { commit(uid, payload); resolve(); } catch (e) { b.errors.push(e); reject(e); }
          });
        });
      },
      transactDoc: function (uid, mergeFn) {
        cloud.stats.transactions++;
        return new Promise(function (resolve, reject) {
          let attempt = 0;
          (function read() {
            later(function () {
              if (!b.online) { reject(backendError("unavailable")); return; }
              if (++attempt > MAX_ATTEMPTS) { reject(backendError("aborted")); return; }
              cloud.stats.attempts++;
              const doc = cloud.docs[uid];
              const version = doc ? doc.version : 0;
              let payload;
              try { payload = mergeFn(doc ? clone(doc.data) : null); if (payload) payload = checkPayload(payload); }
              catch (e) { b.errors.push(e); reject(e); return; }
              later(function () {
                if (!b.online) { reject(backendError("unavailable")); return; }
                const inject = conflicts.shift();
                if (inject) inject();
                const cur = cloud.docs[uid];
                if ((cur ? cur.version : 0) !== version) { read(); return; }
                if (!payload) { resolve({ data: doc ? clone(doc.data) : null, wrote: false }); return; }
                commit(uid, payload);
                resolve({ data: clone(payload), wrote: true });
              });
            });
          })();
        });
      },
      _notify: function (uid) { subs.forEach(function (s) { if (s.uid === uid) queueSnap(s); }); }
    };
    function commit(uid, payload) {
      cloud.stats.commits++;
      b.writes.push({ uid: uid, payload: clone(payload) });
      cloud.put(uid, payload);
    }
    function queueSnap(s) {
      later(function () {
        if (!s.active || !b.online) return;
        const doc = cloud.docs[s.uid];
        const version = doc ? doc.version : 0;
        if (version === s.seen) return; // Firestore gộp các bản trung gian, chỉ giao bản mới nhất
        s.seen = version;
        s.onSnap({ exists: !!doc, data: doc ? clone(doc.data) : null, updatedAtMs: doc ? doc.updatedAtMs : null, hasPendingWrites: false, fromCache: false });
      });
    }
    cloud.backends.push(b);
    return b;
  }
  return cloud;
}

// Một "máy" hoàn chỉnh: store + controller riêng nối vào cloud. opts.env để dùng lại một tab của freshTabs().
function syncDevice(cloud, seed, options) {
  const opts = options || {};
  const env = opts.env || fresh(seed, opts);
  const clock = mkClock();
  const toasts = [];
  const toast = { show: function (msg, o) { toasts.push({ msg: msg, o: o || {} }); return { dismiss: function () {} }; } };
  const ctl = env.Cal.sync.createController({ store: env.Cal.store, toast: toast, timers: clock });
  const backend = cloud.backend();
  ctl.attachBackend(backend);
  ctl.init();
  return Object.assign(env, {
    ctl: ctl, backend: backend, clock: clock, toasts: toasts,
    login: function (user) { backend.login(user); },
    offline: function () { backend.setOnline(false); ctl.setOnline(false); },
    online: function () { backend.setOnline(true); ctl.setOnline(true); }
  });
}

// ==================== Nạp js/app.js vào DOM giả ====================
// app.js không nằm trong danh sách module của fresh() vì nó tự khởi động ở DOMContentLoaded.
// startApp(env) chạy đúng luồng đó, kèm FileReader/Blob giả → test được Xuất/Nhập JSON như người dùng bấm.
function startApp(env) {
  const handlers = {};
  const doc = env.document;
  doc.addEventListener = function (t, fn) { (handlers[t] = handlers[t] || []).push(fn); };
  env.toasts = [];
  env.Cal.toast.show = function (msg, o) { env.toasts.push({ msg: msg, o: o || {} }); return { dismiss: function () {} }; };
  env.exported = [];
  env.sandbox.Blob = function (parts) { this.text = parts.join(""); };
  env.sandbox.URL = { createObjectURL: function (b) { env.exported.push(b.text); return "blob:test"; }, revokeObjectURL: function () {} };
  env.sandbox.FileReader = function () { this.readAsText = function (file) { this.result = file.text; this.onload(); }; };
  runModule(env.sandbox, "app.js");
  (handlers.DOMContentLoaded || []).forEach(function (fn) { fn(); });
  env.docHandlers = handlers;
  return env;
}

module.exports = {
  fresh: fresh, freshTabs: freshTabs, fakeDate: fakeDate, mkClock: mkClock, tick: tick,
  createCloud: createCloud, syncDevice: syncDevice, startApp: startApp, runModule: runModule
};
