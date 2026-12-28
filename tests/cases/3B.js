// 3B: PWA offline (manifest.webmanifest, assets/icons/*, sw.js, js/pwa.js)
const fs = require("fs");
const path = require("path");
const vm = require("vm");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY, runModule } = t;
  const ROOT = path.resolve(__dirname, "..", "..");

  function bootPwa() {
    const env = fresh(EMPTY);
    if (!env.Cal.pwa) runModule(env.sandbox, "pwa.js");
    return env;
  }

  function createSwEnv(opts) {
    opts = opts || {};
    const origin = opts.origin || "https://sanctuary.example";
    const swHref = origin + "/sw.js";
    const listeners = {};
    const store = new Map();
    let skipWaitingCount = 0;
    let claimCount = 0;
    let fetchHandler = opts.fetch || function (req) {
      const url = typeof req === "string" ? req : req.url;
      return Promise.resolve({
        ok: true,
        status: 200,
        type: "basic",
        url: url,
        body: "net:" + url,
        clone: function () { return Object.assign({}, this); }
      });
    };

    function resolveUrl(input) {
      const raw = typeof input === "string" ? input : (input && input.url ? input.url : "");
      return new URL(raw, swHref).href;
    }

    function openCache(name) {
      if (!store.has(name)) store.set(name, new Map());
      const map = store.get(name);
      return {
        addAll: function (urls) {
          return Promise.all(urls.map(function (u) {
            const resolved = resolveUrl(u);
            return Promise.resolve(fetchHandler({ url: resolved, method: "GET" })).then(function (res) {
              map.set(resolved, res);
            });
          }));
        },
        match: function (req) {
          const resolved = resolveUrl(req);
          return Promise.resolve(map.has(resolved) ? map.get(resolved) : undefined);
        },
        put: function (req, res) {
          map.set(resolveUrl(req), res);
          return Promise.resolve();
        }
      };
    }

    const caches = {
      open: function (name) { return Promise.resolve(openCache(name)); },
      keys: function () { return Promise.resolve(Array.from(store.keys())); },
      delete: function (name) { return Promise.resolve(store.delete(name)); }
    };

    const selfObj = {
      location: { origin: origin, href: swHref },
      addEventListener: function (type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      skipWaiting: function () { skipWaitingCount++; return Promise.resolve(); },
      clients: {
        claim: function () { claimCount++; return Promise.resolve(); }
      }
    };

    const sandbox = {
      self: selfObj,
      caches: caches,
      URL: URL,
      Promise: Promise,
      fetch: function (req) { return fetchHandler(req); },
      console: console
    };
    vm.createContext(sandbox);
    const swPath = path.join(ROOT, "sw.js");
    const code = fs.readFileSync(swPath, "utf8");
    new vm.Script(code, { filename: swPath }).runInContext(sandbox);

    function dispatchLifecycle(type, extra) {
      const waits = [];
      const ev = Object.assign({
        waitUntil: function (p) { waits.push(Promise.resolve(p)); }
      }, extra || {});
      (listeners[type] || []).forEach(function (fn) { fn(ev); });
      return Promise.all(waits);
    }

    function dispatchFetch(request) {
      let responded = false;
      let responsePromise = null;
      const ev = {
        request: request,
        respondWith: function (p) {
          responded = true;
          responsePromise = Promise.resolve(p);
        }
      };
      (listeners.fetch || []).forEach(function (fn) { fn(ev); });
      return { responded: responded, response: responsePromise };
    }

    return {
      self: selfObj,
      meta: selfObj.__SANCTUARY_SW__,
      store: store,
      caches: caches,
      setFetch: function (fn) { fetchHandler = fn; },
      dispatchLifecycle: dispatchLifecycle,
      dispatchFetch: dispatchFetch,
      getSkipWaitingCount: function () { return skipWaitingCount; },
      getClaimCount: function () { return claimCount; }
    };
  }

  function createMockWorker(initialState) {
    const ls = {};
    const messages = [];
    const w = {
      state: initialState || "installing",
      messages: messages,
      postMessage: function (msg) { messages.push(msg); },
      addEventListener: function (type, fn) { (ls[type] = ls[type] || []).push(fn); },
      removeEventListener: function (type, fn) { if (ls[type]) ls[type] = ls[type].filter(function (f) { return f !== fn; }); },
      listenerCount: function (type) { return (ls[type] || []).length; },
      setState: function (next) {
        w.state = next;
        (ls.statechange || []).slice().forEach(function (fn) { fn(); });
      }
    };
    return w;
  }

  function createMockSWContainer(opts) {
    opts = opts || {};
    const ls = {};
    const regLs = {};
    const registerCalls = [];
    const reg = {
      waiting: opts.waiting || null,
      installing: opts.installing || null,
      addEventListener: function (type, fn) { (regLs[type] = regLs[type] || []).push(fn); },
      removeEventListener: function (type, fn) { if (regLs[type]) regLs[type] = regLs[type].filter(function (f) { return f !== fn; }); },
      listenerCount: function (type) { return (regLs[type] || []).length; },
      triggerUpdateFound: function (worker) {
        reg.installing = worker;
        (regLs.updatefound || []).slice().forEach(function (fn) { fn(); });
      }
    };
    const sw = {
      controller: opts.controller !== undefined ? opts.controller : null,
      registerCalls: registerCalls,
      registration: reg,
      register: function (url) {
        registerCalls.push(url);
        return Promise.resolve(reg);
      },
      addEventListener: function (type, fn) { (ls[type] = ls[type] || []).push(fn); },
      removeEventListener: function (type, fn) { if (ls[type]) ls[type] = ls[type].filter(function (f) { return f !== fn; }); },
      listenerCount: function (type) { return (ls[type] || []).length; },
      triggerControllerChange: function () {
        (ls.controllerchange || []).slice().forEach(function (fn) { fn(); });
      }
    };
    return sw;
  }

  // ==================== Manifest & Icons ====================
  test("3B: manifest.webmanifest hợp lệ và mọi icon tồn tại đúng định dạng & kích thước", function () {
    const manifestPath = path.join(ROOT, "manifest.webmanifest");
    assert(fs.existsSync(manifestPath), "manifest.webmanifest phải tồn tại");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    assertEqual(manifest.name, "Lịch Cá Nhân — Sanctuary", "manifest.name");
    assertEqual(manifest.short_name, "Sanctuary", "manifest.short_name");
    assertEqual(manifest.start_url, "./", "manifest.start_url");
    assertEqual(manifest.scope, "./", "manifest.scope");
    assertEqual(manifest.display, "standalone", "manifest.display");
    assertEqual(manifest.background_color, "#0b0e17", "manifest.background_color");
    assertEqual(manifest.theme_color, "#0b0e17", "manifest.theme_color");
    assertEqual(manifest.lang, "vi", "manifest.lang");
    assert(Array.isArray(manifest.icons) && manifest.icons.length >= 4, "manifest.icons phải có ít nhất 4 icon");

    const pngSig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    let has192 = false, has512 = false, hasMaskable = false, hasSvg = false;

    manifest.icons.forEach(function (icon) {
      const rel = String(icon.src || "").replace(/^\.\//, "");
      const full = path.join(ROOT, rel);
      assert(fs.existsSync(full), "file icon phải tồn tại: " + rel);

      if (icon.type === "image/png") {
        const buf = fs.readFileSync(full);
        assert(buf.length > 24, "PNG phải đủ header IHDR: " + rel);
        assert(buf.subarray(0, 8).equals(pngSig), "chữ ký PNG hợp lệ: " + rel);
        const w = buf.readUInt32BE(16);
        const h = buf.readUInt32BE(20);
        assertEqual(w + "x" + h, icon.sizes, "kích thước PNG khớp manifest: " + rel);
        if (icon.sizes === "192x192" && icon.purpose === "any") has192 = true;
        if (icon.sizes === "512x512" && icon.purpose === "any") has512 = true;
        if (icon.sizes === "512x512" && icon.purpose === "maskable") hasMaskable = true;
      } else if (icon.type === "image/svg+xml") {
        const svg = fs.readFileSync(full, "utf8");
        assert(svg.indexOf("<svg") !== -1, "icon.svg có thẻ <svg");
        assert(svg.indexOf("#4ade80") !== -1, "icon.svg dùng màu mint #4ade80");
        hasSvg = true;
      }
    });

    assert(has192, "có icon 192x192 any");
    assert(has512, "có icon 512x512 any");
    assert(hasMaskable, "có icon 512x512 maskable");
    assert(hasSvg, "có icon SVG");
  });

  // ==================== sw.js precache list vs index.html ====================
  test("3B: sw.js CACHE_VERSION khớp index.html ?v= và precache đủ mọi CSS/JS cục bộ", function () {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const refs = [];
    const re = /<(script|link)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
    let m;
    while ((m = re.exec(html))) {
      const attr = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
      const url = attr && (attr[1] !== undefined ? attr[1] : attr[2]);
      if (!url || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) continue;
      if (!/\.(js|css)(?:[?#]|$)/i.test(url)) continue;
      refs.push(url);
    }
    assert(refs.length > 20, "index.html phải có danh sách CSS/JS cục bộ");

    const versions = new Set(refs.map(function (u) {
      const vm2 = /[?&]v=([^&#]+)/.exec(u);
      return vm2 ? vm2[1] : "";
    }));
    assertEqual(versions.size, 1, "index.html phải dùng chung 1 ?v=");
    const htmlVersion = Array.from(versions)[0];
    assert(htmlVersion.length > 0, "index.html ?v= không rỗng");

    const sw = createSwEnv();
    assertEqual(sw.meta.CACHE_VERSION, htmlVersion, "sw.js CACHE_VERSION khớp index.html ?v=");
    assertEqual(sw.meta.CACHE_NAME, "sanctuary-cache-" + htmlVersion, "sw.js CACHE_NAME đúng định dạng");

    const precacheSet = new Set(sw.meta.PRECACHE_URLS);
    assert(precacheSet.has("./"), "precache có ./");
    assert(precacheSet.has("./index.html"), "precache có ./index.html");
    assert(precacheSet.has("./manifest.webmanifest"), "precache có ./manifest.webmanifest");

    refs.forEach(function (u) {
      const normalized = u.startsWith("./") ? u : "./" + u;
      assert(precacheSet.has(normalized), "sw.js PRECACHE_URLS phải chứa " + normalized);
    });

    sw.meta.PRECACHE_URLS.forEach(function (u) {
      const clean = u.replace(/[?#].*$/, "").replace(/^\.\//, "");
      const target = clean === "" ? "index.html" : clean;
      assert(fs.existsSync(path.join(ROOT, target)), "file trong PRECACHE_URLS phải tồn tại: " + target);
    });
  });

  // ==================== sw.js lifecycle (install / message / activate) ====================
  test("3B: sw.js install precache không tự skipWaiting, chỉ skipWaiting khi nhận SKIP_WAITING và activate dọn cache cũ", async function () {
    const sw = createSwEnv();

    await sw.dispatchLifecycle("install");
    assertEqual(sw.getSkipWaitingCount(), 0, "install tuyệt đối không gọi skipWaiting()");
    assert(sw.store.has(sw.meta.CACHE_NAME), "install tạo cache " + sw.meta.CACHE_NAME);
    const cached = sw.store.get(sw.meta.CACHE_NAME);
    assert(cached.size >= sw.meta.PRECACHE_URLS.length, "precache đã nạp toàn bộ PRECACHE_URLS");

    await sw.dispatchLifecycle("message", { data: { type: "OTHER" } });
    assertEqual(sw.getSkipWaitingCount(), 0, "message lạ không gọi skipWaiting()");

    await sw.dispatchLifecycle("message", { data: { type: "SKIP_WAITING" } });
    assertEqual(sw.getSkipWaitingCount(), 1, "message SKIP_WAITING phải gọi skipWaiting()");

    // Tạo thêm cache cũ của Sanctuary và cache lạ ngoài app
    sw.store.set("sanctuary-cache-20260101", new Map());
    sw.store.set("sanctuary-cache-old", new Map());
    sw.store.set("other-app-cache", new Map());

    await sw.dispatchLifecycle("activate");
    assert(!sw.store.has("sanctuary-cache-20260101"), "activate xóa sanctuary-cache-20260101");
    assert(!sw.store.has("sanctuary-cache-old"), "activate xóa sanctuary-cache-old");
    assert(sw.store.has(sw.meta.CACHE_NAME), "activate giữ lại cache hiện tại");
    assert(sw.store.has("other-app-cache"), "activate không đụng cache ngoài prefix");
    assertEqual(sw.getClaimCount(), 1, "activate gọi clients.claim()");
  });

  // ==================== sw.js fetch filtering & offline fallback ====================
  test("3B: sw.js không chặn/cache Firebase, AI endpoints, POST hoặc cross-origin; mở được khi mất mạng", async function () {
    const sw = createSwEnv({ origin: "https://sanctuary.example" });
    await sw.dispatchLifecycle("install");

    const bypassed = [
      { url: "https://www.gstatic.com/firebasejs/12.11.0/firebase-app.js", method: "GET", mode: "cors" },
      { url: "https://firestore.googleapis.com/v1/projects/cal/databases/(default)/documents", method: "GET", mode: "cors" },
      { url: "https://identitytoolkit.googleapis.com/v1/accounts:lookup", method: "POST", mode: "cors" },
      { url: "https://demo.firebaseapp.com/__/auth/handler", method: "GET", mode: "navigate" },
      { url: "https://api.openai.com/v1/chat/completions", method: "POST", mode: "cors" },
      { url: "https://api.openai.com/v1/models", method: "GET", mode: "cors" },
      { url: "https://openrouter.ai/api/v1/chat/completions", method: "POST", mode: "cors" },
      { url: "https://api.anthropic.com/v1/messages", method: "POST", mode: "cors" },
      { url: "https://generativelanguage.googleapis.com/v1beta/models", method: "GET", mode: "cors" },
      { url: "http://localhost:11434/v1/chat/completions", method: "GET", mode: "cors" },
      { url: "https://sanctuary.example/v1/chat/completions", method: "GET", mode: "cors" },
      { url: "https://sanctuary.example/api/sync", method: "GET", mode: "cors" },
      { url: "https://sanctuary.example/index.html", method: "POST", mode: "same-origin" },
      { url: "https://sanctuary.example/sw.js", method: "GET", mode: "same-origin" }
    ];

    bypassed.forEach(function (req) {
      const res = sw.dispatchFetch(req);
      assertEqual(res.responded, false, "không được chặn request: " + req.method + " " + req.url);
    });

    // Giả lập mất mạng: fetch luôn reject
    sw.setFetch(function () { return Promise.reject(new Error("offline")); });

    // 1. Offline navigation -> trả về ./index.html từ cache
    const navOffline = sw.dispatchFetch({
      url: "https://sanctuary.example/",
      method: "GET",
      mode: "navigate"
    });
    assertEqual(navOffline.responded, true, "navigation cùng origin phải được xử lý");
    const navRes = await navOffline.response;
    assert(navRes && navRes.status === 200, "offline navigation trả về response 200 từ cache");
    assert(navRes.url.endsWith("/index.html"), "fallback navigation là index.html");

    // 2. Offline static JS/CSS -> trả về từ cache
    const cssUrl = "https://sanctuary.example/css/styles.css?v=" + sw.meta.CACHE_VERSION;
    const jsUrl = "https://sanctuary.example/js/app.js?v=" + sw.meta.CACHE_VERSION;
    const cssOffline = sw.dispatchFetch({ url: cssUrl, method: "GET", mode: "no-cors" });
    const jsOffline = sw.dispatchFetch({ url: jsUrl, method: "GET", mode: "no-cors" });
    assertEqual(cssOffline.responded, true, "CSS cùng origin được phục vụ từ SW");
    assertEqual(jsOffline.responded, true, "JS cùng origin được phục vụ từ SW");
    const cssRes = await cssOffline.response;
    const jsRes = await jsOffline.response;
    assertEqual(cssRes.url, cssUrl, "CSS offline khớp cache");
    assertEqual(jsRes.url, jsUrl, "JS offline khớp cache");

    // 3. Online: asset chưa precache được fetch rồi lưu cache; sau đó offline vẫn đọc được
    const audioUrl = "https://sanctuary.example/assets/audio/rain.mp3";
    sw.setFetch(function (req) {
      return Promise.resolve({
        ok: true,
        status: 200,
        type: "basic",
        url: req.url,
        body: "audio-bytes",
        clone: function () { return Object.assign({}, this); }
      });
    });
    const firstAudio = sw.dispatchFetch({ url: audioUrl, method: "GET", mode: "cors" });
    const firstAudioRes = await firstAudio.response;
    assertEqual(firstAudioRes.body, "audio-bytes", "online fetch trả về dữ liệu mới");

    sw.setFetch(function () { return Promise.reject(new Error("offline again")); });
    const secondAudio = sw.dispatchFetch({ url: audioUrl, method: "GET", mode: "cors" });
    const secondAudioRes = await secondAudio.response;
    assertEqual(secondAudioRes.body, "audio-bytes", "asset sau khi tải online mở được khi offline");
  });

  // ==================== Cal.pwa safe no-op ====================
  test("3B: Cal.pwa.init an toàn khi thiếu navigator.serviceWorker hoặc chạy qua file:", function () {
    const env = bootPwa();
    const { Cal } = env;

    const r1 = Cal.pwa.init({ navigator: {}, location: { protocol: "https:" } });
    assertEqual(r1.supported, false, "thiếu serviceWorker -> supported: false");

    const sw = createMockSWContainer();
    const r2 = Cal.pwa.init({ navigator: { serviceWorker: sw }, location: { protocol: "file:" } });
    assertEqual(r2.supported, false, "file: protocol -> supported: false");
    assertEqual(sw.registerCalls.length, 0, "file: protocol không gọi register()");
  });

  // ==================== Cal.pwa waiting worker & controlled reload ====================
  test("3B: Cal.pwa phát hiện bản mới đang chờ, hiện toast Tải lại và chỉ reload sau khi người dùng bấm", async function () {
    const env = bootPwa();
    const { Cal } = env;
    const waiting = createMockWorker("installed");
    const sw = createMockSWContainer({ waiting: waiting, controller: { state: "activated" } });
    const toasts = [];
    let reloadCount = 0;

    const res = Cal.pwa.init({
      navigator: { serviceWorker: sw },
      location: { protocol: "https:" },
      toast: {
        show: function (msg, opts) {
          toasts.push({ msg: msg, opts: opts || {} });
          return { dismiss: function () {} };
        }
      },
      onReload: function () { reloadCount++; }
    });
    assertEqual(res.supported, true, "hỗ trợ SW trên https:");
    await res.ready;

    assertEqual(sw.registerCalls.length, 1, "đã gọi register()");
    assertEqual(sw.registerCalls[0], "./sw.js", "mặc định đăng ký ./sw.js");
    assertEqual(toasts.length, 1, "hiện đúng 1 toast bản mới");
    assertEqual(toasts[0].opts.actionLabel, "Tải lại", "nút hành động là Tải lại");
    assertEqual(toasts[0].opts.timeout, 0, "toast bản mới không tự tắt");
    assertEqual(waiting.messages.length, 0, "chưa gửi SKIP_WAITING trước khi người dùng bấm");
    assertEqual(reloadCount, 0, "không tự reload trước khi người dùng bấm");

    // controllerchange ngoài ý muốn trước khi bấm Tải lại -> không reload
    sw.triggerControllerChange();
    assertEqual(reloadCount, 0, "controllerchange khi chưa bấm Tải lại không được reload");

    // Người dùng bấm nút "Tải lại" trên toast
    toasts[0].opts.onAction();
    assertEqual(waiting.messages.length, 1, "đã gửi 1 message cho waiting worker");
    assertEqual(waiting.messages[0].type, "SKIP_WAITING", "message là SKIP_WAITING");
    assertEqual(reloadCount, 0, "chờ controllerchange mới reload");

    // SW mới nắm quyền -> reload đúng 1 lần
    sw.triggerControllerChange();
    assertEqual(reloadCount, 1, "reload đúng 1 lần sau controllerchange");
    sw.triggerControllerChange();
    assertEqual(reloadCount, 1, "controllerchange lần 2 không reload thêm");

    Cal.pwa.destroy();
    assertEqual(sw.listenerCount("controllerchange"), 0, "destroy gỡ controllerchange");
    assertEqual(sw.registration.listenerCount("updatefound"), 0, "destroy gỡ updatefound");
  });

  // ==================== Cal.pwa updatefound lifecycle ====================
  test("3B: Cal.pwa updatefound chỉ hiện toast khi đã có controller (không hiện ở lần cài đầu) và chống lặp toast", async function () {
    const env = bootPwa();
    const { Cal } = env;
    const sw = createMockSWContainer({ controller: null });
    const toasts = [];
    let reloadCount = 0;

    const res = Cal.pwa.init({
      navigator: { serviceWorker: sw },
      location: { protocol: "http:" },
      toast: {
        show: function (msg, opts) {
          toasts.push({ msg: msg, opts: opts || {} });
          return { dismiss: function () {} };
        }
      },
      onReload: function () { reloadCount++; }
    });
    await res.ready;

    // Lần cài đầu tiên (chưa có controller): cài xong không báo "phiên bản mới"
    const firstWorker = createMockWorker("installing");
    sw.registration.triggerUpdateFound(firstWorker);
    firstWorker.setState("installed");
    assertEqual(toasts.length, 0, "lần cài đầu tiên không hiện toast cập nhật");

    // Đã có controller, có bản mới cài xong
    sw.controller = firstWorker;
    const nextWorker = createMockWorker("installing");
    sw.registration.triggerUpdateFound(nextWorker);
    nextWorker.setState("installed");
    nextWorker.setState("installed"); // bắn trùng -> chỉ 1 toast
    assertEqual(toasts.length, 1, "bản mới hiện đúng 1 toast (chống lặp)");

    assertEqual(Cal.pwa.getState().updateAvailable, true, "getState().updateAvailable === true");
    assertEqual(Cal.pwa.applyUpdate(), true, "applyUpdate() trả true");
    assertEqual(nextWorker.messages.length, 1, "gửi SKIP_WAITING cho bản mới");
    assertEqual(nextWorker.messages[0].type, "SKIP_WAITING", "type SKIP_WAITING");
    sw.triggerControllerChange();
    assertEqual(reloadCount, 1, "reload sau khi SW mới nắm quyền");

    Cal.pwa.destroy();
    assertEqual(nextWorker.listenerCount("statechange"), 0, "destroy gỡ statechange trên worker");
  });
};
