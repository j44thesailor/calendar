(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  // Logic đồng bộ THUẦN (không import Firebase) → test được bằng backend giả.
  // `js/sync.js` (ES module) nạp Firebase từ CDN rồi gọi Cal.sync.attachBackend(...).
  //
  // Chiến lược: local-first, gộp 3 chiều. MỐC (calendar.v1.sync.base) là trạng thái mà máy này và đám mây
  // đồng ý với nhau lần cuối: khác mốc ở bên nào thì bên đó đã thêm/sửa/xóa. Mọi lần ghi đi qua giao dịch
  // đọc → gộp → ghi (backend.transactDoc), không bao giờ ghi đè mù.
  //
  // Bất biến phải giữ: cặp (state trong RAM, mốc trong RAM) luôn khớp nhau, tức "state − mốc" đúng bằng phần chưa đẩy.
  // Ghép state cũ với mốc mới (hoặc ngược lại) sẽ hiểu nhầm thành "đã xóa" hay cộng đôi phút Focus.

  const DEBOUNCE_MS = 1000;
  const TAKEOVER_MS = 5000;    // chờ tab vừa sửa tự đẩy; quá hạn (tab đó đã đóng) thì tab này đẩy thay
  const WARN_BYTES = 800000;   // cảnh báo gần giới hạn 1 MiB/tài liệu của Firestore
  const MAX_BYTES = 950000;    // từ chối ghi (chừa biên cho overhead của Firestore)
  const RETRY_MS = [5000, 15000, 60000];

  function utf8Length(str) {
    let n = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  // JSON chuẩn hóa (khóa sắp xếp) để so sánh nội dung bất kể thứ tự khóa/thứ tự sự kiện.
  function canon(v) {
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
    if (v && typeof v === "object") {
      return "{" + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ":" + canon(v[k]); }).join(",") + "}";
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  function sortById(arr) {
    return (arr || []).filter(function (x) { return x && typeof x === "object"; }).slice().sort(function (a, b) {
      const x = String(a.id), y = String(b.id);
      return x < y ? -1 : (x > y ? 1 : 0);
    });
  }
  function normHabitLogs(obj) {
    const out = {};
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    Object.keys(obj).forEach(function (d) {
      const arr = obj[d];
      if (!Array.isArray(arr) || arr.length === 0) return;
      const clean = arr.filter(function (x) { return typeof x === "string"; }).slice().sort();
      if (clean.length > 0) out[d] = clean;
    });
    return out;
  }
  function normFocusMap(obj) {
    const out = {};
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    Object.keys(obj).forEach(function (d) {
      if (typeof obj[d] === "number" && isFinite(obj[d]) && obj[d] > 0) out[d] = obj[d];
    });
    return out;
  }
  function signature(payload) {
    const s = (payload && payload.settings && typeof payload.settings === "object") ? payload.settings : {};
    const events = sortById(payload && payload.events);
    const hidden = (Array.isArray(s.hiddenCategories) ? s.hiddenCategories : []).slice().sort();
    const customCategories = sortById(s.customCategories);
    const habits = sortById(s.habits);
    const habitLogs = normHabitLogs(s.habitLogs);
    const tasks = sortById(s.tasks);
    const countdowns = sortById(s.countdowns);
    const focusMinutesByDate = normFocusMap(s.focusMinutesByDate);
    return canon({
      events: events,
      hidden: hidden,
      customCategories: customCategories,
      habits: habits,
      habitLogs: habitLogs,
      tasks: tasks,
      countdowns: countdowns,
      focusMinutesByDate: focusMinutesByDate
    });
  }

  function hasLifeOSData(payload) {
    const s = payload && payload.settings;
    if (!s || typeof s !== "object") return false;
    if (Array.isArray(s.customCategories) && s.customCategories.length > 0) return true;
    if (Array.isArray(s.habits) && s.habits.length > 0) return true;
    if (s.habitLogs && typeof s.habitLogs === "object" && Object.keys(s.habitLogs).some(function (k) { return Array.isArray(s.habitLogs[k]) && s.habitLogs[k].length > 0; })) return true;
    if (Array.isArray(s.tasks) && s.tasks.length > 0) return true;
    if (Array.isArray(s.countdowns) && s.countdowns.length > 0) return true;
    if (s.focusMinutesByDate && typeof s.focusMinutesByDate === "object" && Object.keys(s.focusMinutesByDate).some(function (k) { return s.focusMinutesByDate[k] > 0; })) return true;
    return false;
  }

  // ==================== Gộp 3 chiều (thuần, không sửa đầu vào) ====================
  const STAMPED = ["habits", "tasks", "countdowns"];  // các danh sách trong settings có updatedAt
  const BASE_KEYS = ["events", "habits", "tasks", "countdowns", "customCategories", "habitLogs", "focusMinutesByDate", "hiddenCategories"];
  const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
  const MAX_FOCUS = 1440;

  function own(map, key) { return map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined; }
  function isMap(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function settingsOf(payload) { return payload && isMap(payload.settings) ? payload.settings : {}; }
  // Trường thiếu (app cũ ghi) hoặc sai kiểu = đám mây "không nói gì" về nó, khác với danh sách rỗng.
  function says(settings, key) { return (key === "habitLogs" || key === "focusMinutesByDate") ? isMap(settings[key]) : Array.isArray(settings[key]); }
  function listOf(payload, key) { return key === "events" ? payload.events : settingsOf(payload)[key]; }
  // "Phiên bản" của một bản ghi: khác với phiên bản trong mốc nghĩa là đã bị sửa. Danh mục không có updatedAt nên dùng cả nội dung.
  function stampOf(rec) { return (typeof rec.updatedAt === "number" && isFinite(rec.updatedAt)) ? rec.updatedAt : 0; }
  function versionFn(key) { return key === "customCategories" ? canon : stampOf; }
  function sameContent(a, b) { return canon(Object.assign({}, a, { updatedAt: 0 })) === canon(Object.assign({}, b, { updatedAt: 0 })); }
  function idList(arr) { return Array.isArray(arr) ? arr.filter(function (x) { return typeof x === "string"; }) : []; }
  function minutes(map, date) { const v = own(map, date); return (typeof v === "number" && isFinite(v) && v > 0) ? v : 0; }

  // Bản ghi thô theo id. Không kiểm tra hợp lệ: loại bản ghi app chưa hiểu cũng phải đi qua nguyên vẹn.
  function indexById(arr) {
    const map = Object.create(null);
    const ids = [];
    (Array.isArray(arr) ? arr : []).forEach(function (rec) {
      if (!rec || typeof rec.id !== "string" || !rec.id) return;
      if (!map[rec.id]) ids.push(rec.id);
      if (!map[rec.id] || stampOf(rec) >= stampOf(map[rec.id])) map[rec.id] = rec;
    });
    return { ids: ids, map: map };
  }
  // Các ngày hợp lệ có mặt ở ít nhất một bên.
  function unionDates(a, b) {
    const seen = Object.create(null);
    [a, b].forEach(function (m) { if (isMap(m)) Object.keys(m).forEach(function (d) { if (DATE_KEY.test(d)) seen[d] = true; }); });
    return Object.keys(seen);
  }

  // was = undefined: không có trong mốc (mới thêm, hoặc không có mốc) → không bao giờ suy ra là đã xóa.
  function mergeList(baseMap, localArr, remoteArr, version) {
    const L = indexById(localArr), R = indexById(remoteArr);
    const list = [];
    let conflicts = 0;
    R.ids.concat(L.ids.filter(function (id) { return !R.map[id]; })).forEach(function (id) {
      const l = L.map[id], r = R.map[id], was = own(baseMap, id);
      if (!l || !r) {
        const only = l || r;
        if (was === undefined || version(only) !== was) list.push(only); // bên kia đã xóa, nhưng bên này vừa thêm hoặc đã sửa → giữ
        return;
      }
      const lv = version(l), rv = version(r);
      if (lv === was) { list.push(r); return; }
      if (rv === was) { list.push(l); return; }
      if (!sameContent(l, r)) conflicts++;
      list.push(lv > rv ? l : r);                                        // bằng nhau → bản đám mây, để mọi máy hội tụ
    });
    return { list: list, conflicts: conflicts };
  }

  // Nhật ký thói quen: áp phần thêm và phần bỏ của từng bên. Một bên xóa thói quen mà bên kia sửa nó (thói quen sống lại)
  // thì các ngày đã tick cũng phải sống lại, nên phần "bỏ" do xóa thói quen không được tính.
  function mergeLogs(base, local, remote, habits, localHabits, remoteHabits) {
    const alive = indexById(habits).map;
    const inLocal = indexById(localHabits).map, inRemote = indexById(remoteHabits).map;
    const out = {};
    unionDates(local, remote).forEach(function (d) {
      const l = idList(own(local, d)), r = idList(own(remote, d)), was = idList(own(base, d));
      const kept = [];
      r.concat(l).forEach(function (id) {
        if (!alive[id] || kept.indexOf(id) !== -1) return;
        const removed = was.indexOf(id) !== -1 && ((l.indexOf(id) === -1 && inLocal[id]) || (r.indexOf(id) === -1 && inRemote[id]));
        if (!removed) kept.push(id);
      });
      if (kept.length > 0) out[d] = kept;
    });
    return out;
  }

  // Phút Focus: mốc + phần tăng của máy này + phần tăng của đám mây. Không có mốc thì lấy số lớn hơn (không biết phần nào trùng nhau).
  function mergeFocus(base, local, remote) {
    const out = {};
    unionDates(local, remote).forEach(function (d) {
      const l = minutes(local, d), r = minutes(remote, d);
      const sum = Math.min(MAX_FOCUS, base ? l + r - minutes(base, d) : Math.max(l, r));
      if (sum > 0) out[d] = sum;
    });
    return out;
  }

  function sameSet(a, b) { return canon(idList(a).slice().sort()) === canon(idList(b).slice().sort()); }

  // Danh mục bị xóa ở một bên nhưng còn sự kiện/việc dùng tới: giữ lại, nếu không sự kiện đó sẽ bị coi là không hợp lệ.
  function keepUsedCategories(categories, events, tasks, sources) {
    const have = indexById(categories).map;
    const used = Object.create(null);
    events.concat(tasks).forEach(function (rec) { if (typeof rec.categoryId === "string") used[rec.categoryId] = true; });
    const out = categories.slice();
    sources.forEach(function (src) {
      const S = indexById(src);
      S.ids.forEach(function (id) { if (used[id] && !have[id]) { have[id] = S.map[id]; out.push(S.map[id]); } });
    });
    return out;
  }

  // base: kết quả buildSyncBase() hoặc null (không có mốc → gộp hợp, không suy ra xóa).
  // Trường thiếu ở remote.settings nghĩa là app cũ không biết trường đó → giữ bản của máy này.
  function merge3(base, local, remote) {
    const ls = settingsOf(local);
    if (!remote) return { payload: { events: indexToList(local.events), settings: Object.assign({}, ls), schemaVersion: local.schemaVersion }, conflicts: 0 };
    const rs = settingsOf(remote);
    let conflicts = 0;
    function records(key) {
      if (key !== "events" && !says(rs, key)) return indexToList(ls[key]);
      const m = mergeList(base && base[key], listOf(local, key), listOf(remote, key), versionFn(key));
      conflicts += m.conflicts;
      return m.list;
    }
    const events = records("events");
    const s = Object.assign({}, rs);                 // khóa lạ do bản app mới hơn ghi được giữ nguyên
    STAMPED.forEach(function (key) { s[key] = records(key); });
    s.customCategories = keepUsedCategories(records("customCategories"), events, s.tasks, [rs.customCategories, ls.customCategories]);
    s.habitLogs = mergeLogs(base && base.habitLogs, ls.habitLogs, says(rs, "habitLogs") ? rs.habitLogs : ls.habitLogs,
      s.habits, ls.habits, says(rs, "habits") ? rs.habits : s.habits);
    s.focusMinutesByDate = !says(rs, "focusMinutesByDate")
      ? Object.assign({}, ls.focusMinutesByDate)
      : mergeFocus(base && base.focusMinutesByDate, ls.focusMinutesByDate, rs.focusMinutesByDate);
    const takeRemoteHidden = says(rs, "hiddenCategories") && base && base.hiddenCategories && sameSet(ls.hiddenCategories, base.hiddenCategories);
    s.hiddenCategories = idList(takeRemoteHidden ? rs.hiddenCategories : ls.hiddenCategories);
    return {
      payload: { events: events, settings: s, schemaVersion: Math.max(local.schemaVersion || 1, remote.schemaVersion || 1) },
      conflicts: conflicts
    };
  }
  function indexToList(arr) { const x = indexById(arr); return x.ids.map(function (id) { return x.map[id]; }); }

  function mergeEvents(localEvents, remoteEvents) { return mergeList(null, localEvents, remoteEvents, stampOf).list; }
  function mergeSettings(localSettings, remoteSettings) {
    return merge3(null, { events: [], settings: localSettings }, { events: [], settings: remoteSettings || {} }).payload.settings;
  }

  // ==================== Mốc ====================
  function buildSyncBase(uid, payload) {
    const s = settingsOf(payload);
    const base = { uid: uid, habitLogs: Object.create(null), focusMinutesByDate: Object.create(null) };
    ["events"].concat(STAMPED, "customCategories").forEach(function (key) {
      const list = indexById(listOf(payload, key)), version = versionFn(key);
      base[key] = Object.create(null);
      list.ids.forEach(function (id) { base[key][id] = version(list.map[id]); });
    });
    unionDates(s.habitLogs).forEach(function (d) { const ids = idList(s.habitLogs[d]).sort(); if (ids.length > 0) base.habitLogs[d] = ids; });
    unionDates(s.focusMinutesByDate).forEach(function (d) { const m = minutes(s.focusMinutesByDate, d); if (m > 0) base.focusMinutesByDate[d] = m; });
    base.hiddenCategories = Array.isArray(s.hiddenCategories) ? idList(s.hiddenCategories).sort() : undefined;
    return base;
  }

  // Mốc sau khi áp bản gộp. cloud = nội dung đang ở đám mây, next = bản gộp định áp, now = state thật sau khi áp.
  // store có thể chuẩn hóa hoặc bỏ bớt thứ nó không hiểu (next ≠ now); phần chênh đó không phải người dùng xóa/sửa
  // nên phải trừ khỏi mốc, nếu không lần đẩy sau sẽ xóa nó khỏi đám mây.
  function agreeBase(uid, cloud, next, now, prev) {
    const base = buildSyncBase(uid, cloud);
    const cs = settingsOf(cloud), ns = settingsOf(next), ws = settingsOf(now);
    ["events"].concat(STAMPED, "customCategories").forEach(function (key) {
      const wanted = indexById(listOf(next, key)).map, got = indexById(listOf(now, key)).map;
      Object.keys(base[key]).forEach(function (id) {
        if (!wanted[id]) return;
        if (!got[id]) delete base[key][id];
        else if (key === "customCategories" && canon(wanted[id]) === base[key][id]) base[key][id] = canon(got[id]);
      });
    });
    Object.keys(base.habitLogs).forEach(function (d) {
      const wanted = idList(own(ns.habitLogs, d)), got = idList(own(ws.habitLogs, d));
      base.habitLogs[d] = base.habitLogs[d].filter(function (id) { return wanted.indexOf(id) === -1 || got.indexOf(id) !== -1; });
      if (base.habitLogs[d].length === 0) delete base.habitLogs[d];
    });
    Object.keys(base.focusMinutesByDate).forEach(function (d) {
      const m = base.focusMinutesByDate[d] + minutes(ws.focusMinutesByDate, d) - minutes(ns.focusMinutesByDate, d);
      if (m > 0) base.focusMinutesByDate[d] = m; else delete base.focusMinutesByDate[d];
    });
    if (sameSet(cs.hiddenCategories, ns.hiddenCategories)) base.hiddenCategories = idList(ws.hiddenCategories).sort();
    // App cũ ghi thiếu trường: đám mây chưa nói gì về trường đó, mốc cũ vẫn còn đúng.
    if (prev) BASE_KEYS.forEach(function (key) { if (key !== "events" && !says(cs, key)) base[key] = prev[key]; });
    return base;
  }

  // Máy này có gì chưa đẩy so với mốc không? (không dựa vào cờ dirty: có thể là bản sửa của một tab đã đóng)
  function matchesBase(base, payload) {
    const mine = buildSyncBase(base.uid, payload);
    return BASE_KEYS.every(function (key) { return base[key] === undefined || canon(base[key]) === canon(mine[key]); });
  }

  // Chữ ký rút gọn (53 bit) để so và lưu, thay cho chuỗi signature dài bằng cả tài liệu.
  function hashString(str) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(36) + "." + (a >>> 0).toString(36);
  }
  function callSignature(payload) {
    return (Cal.sync && typeof Cal.sync.signature === "function" ? Cal.sync.signature : signature)(payload);
  }
  function hashOf(payload) {
    return hashString(callSignature(payload));
  }

  // Cloud do app cũ ghi có thể thiếu trường; khi đổi tài khoản phải điền rỗng, nếu không store giữ dữ liệu của người trước.
  function withAllFields(remote) {
    const s = { hiddenCategories: [], customCategories: [], habits: [], habitLogs: {}, tasks: [], countdowns: [], focusMinutesByDate: {} };
    const rs = settingsOf(remote);
    Object.keys(rs).forEach(function (k) { if (!own(s, k) || says(rs, k)) s[k] = rs[k]; });
    return { events: remote.events, settings: s, schemaVersion: remote.schemaVersion };
  }

  function makeErr(code, message) { const e = new Error(message || code); e.code = code; return e; }

  function describeError(err) {
    const code = err && err.code ? String(err.code) : "";
    if (code.indexOf("permission-denied") !== -1) return "Không có quyền ghi Firestore (hãy publish firestore.rules)";
    if (code.indexOf("unavailable") !== -1 || code.indexOf("network") !== -1) return "Không kết nối được máy chủ";
    return "Lỗi đồng bộ" + (code ? " (" + code + ")" : "");
  }

  function createController(deps) {
    const store = deps.store;
    const timers = deps.timers || { setTimeout: function (f, ms) { return setTimeout(f, ms); }, clearTimeout: function (t) { clearTimeout(t); } };
    function toastApi() { return deps.toast || Cal.toast || null; }
    function say(msg, opts) { const t = toastApi(); if (t && t.show) { try { return t.show(msg, opts); } catch (e) {} } return null; }

    let backend = null;
    let initRequested = false;
    let started = false;
    let storeUnsub = null;
    let unavailable = null;          // { reason } khi không nạp được Firebase / chưa cấu hình
    let user = null;
    let unsubDoc = null;
    let session = 0;                 // tăng mỗi lần đổi phiên đăng nhập → bỏ qua callback muộn
    let initialDone = false;
    let blocked = null;              // chuỗi lý do: KHÔNG ghi (vd dữ liệu đám mây từ phiên bản mới hơn)
    let listenErr = null;
    let writeErr = null;
    let online = deps.isOnline ? !!deps.isOnline() : true;

    let dirty = false;               // có thay đổi cục bộ chưa đẩy (cờ bền nằm ở meta trong store)
    let timer = null;
    let inFlight = null;             // lần đẩy đang chờ máy chủ, xem flush()
    let retryTimer = null;
    let retryIdx = 0;

    // Cặp (state trong RAM, mốc trong RAM). Tab khác cũng ghi mốc vào store, nhưng chỉ được dùng bản trong store
    // khi state mà nó đi kèm nằm trên đường state của tab này đã đi qua (chain).
    let base = null;                 // { maps: buildSyncBase(), at: hash của state đi kèm mốc, sent: lần ghi chưa rõ kết quả | null }
    let chain = [];                  // hash các state mà RAM đã đi qua kể từ mốc; phần tử cuối là state hiện tại
    let owner = null;                // uid mà state trong RAM thuộc về
    let syncedHash = null;           // hash của state không còn gì để đẩy
    let cloudHash = null;            // hash của nội dung đám mây đã gộp vào state
    let floorMs = 0;                 // snapshot cũ hơn mức này đã bị lần ghi của chính mình thay thế
    let deferred = null;             // snapshot tới giữa lúc đang đẩy
    let lastRemote = null;           // chỉ dùng cho backend không có transactDoc
    let warnedSize = false;
    let lastWarn = "";
    let schemaCache = null;
    let localCache = { rev: null, payload: null, sig: null, hash: null };
    const listeners = [];

    function currentRevision() {
      if (!store || typeof store.getSyncRevision !== "function") return null;
      const rev = store.getSyncRevision();
      return (rev === null || rev === undefined) ? null : rev;
    }
    function getLocalPayload() {
      const rev = currentRevision();
      if (rev !== null && localCache.rev === rev && localCache.payload !== null) {
        return localCache.payload;
      }
      const payload = store.getSyncPayload();
      if (rev !== null) {
        if (localCache.rev !== rev) localCache = { rev: rev, payload: payload, sig: null, hash: null };
        else localCache.payload = payload;
      } else {
        localCache = { rev: null, payload: null, sig: null, hash: null };
      }
      return payload;
    }
    function localSignature() {
      const rev = currentRevision();
      if (rev !== null && localCache.rev === rev && localCache.sig !== null) {
        return localCache.sig;
      }
      const payload = getLocalPayload();
      const sig = callSignature(payload);
      if (rev !== null) {
        const h = hashString(sig);
        if (localCache.rev !== rev) localCache = { rev: rev, payload: payload, sig: sig, hash: h };
        else { localCache.sig = sig; localCache.hash = h; }
      }
      return sig;
    }
    function localHash() {
      const rev = currentRevision();
      if (rev !== null && localCache.rev === rev && localCache.hash !== null) {
        return localCache.hash;
      }
      const sig = localSignature();
      return (rev !== null && localCache.rev === rev && localCache.hash !== null) ? localCache.hash : hashString(sig);
    }

    function currentSchema() {
      if (schemaCache === null) { try { schemaCache = getLocalPayload().schemaVersion; } catch (e) { schemaCache = 1; } }
      return schemaCache;
    }

    // ---------- trạng thái ----------
    function computeStatus() {
      if (!user) return "signed-out";
      if (store.isReadOnly()) return "error";
      if (blocked) return "error";
      if (!online) return "offline";
      if (listenErr || writeErr) return "error";
      if (!initialDone || inFlight || timer || dirty) return "syncing";
      return "synced";
    }
    function computeMessage() {
      if (!user) return "";
      if (store.isReadOnly()) return "Chế độ chỉ đọc: không đồng bộ";
      if (blocked) return blocked;
      if (!online) return "Đang offline: thay đổi sẽ được đồng bộ khi có mạng";
      if (writeErr) return writeErr.message;
      if (listenErr) return listenErr.message;
      return "";
    }
    function getInfo() {
      return {
        status: computeStatus(),
        message: computeMessage(),
        available: !!backend,
        configured: !(unavailable && unavailable.reason === "not_configured"),
        user: user ? { uid: user.uid, displayName: user.displayName || "", email: user.email || "", photoURL: user.photoURL || "" } : null
      };
    }
    function emit() {
      const info = getInfo();
      listeners.slice().forEach(function (fn) { try { fn(info.status, info); } catch (e) {} });
    }
    function subscribe(fn) {
      if (typeof fn === "function") listeners.push(fn);
      return function () { const i = listeners.indexOf(fn); if (i !== -1) listeners.splice(i, 1); };
    }

    function warnOnce(msg) {
      if (msg === lastWarn) return;
      lastWarn = msg;
      say(msg, { type: "error", timeout: 0 });
    }

    // ---------- mốc ----------
    function loadBase() {
      const maps = store.getSyncBase();
      if (!maps || !user || maps.uid !== user.uid) return null;
      let note = null;
      try { note = JSON.parse(maps.pending); } catch (e) {}
      const sent = note && note.sent;
      return {
        maps: maps,
        at: note && typeof note.at === "string" ? note.at : "",
        sent: sent && sent.maps && typeof sent.maps === "object" ? sent : null
      };
    }
    function saveBase(b) {
      store.setSyncBase(Object.assign({}, b.maps, { pending: JSON.stringify({ at: b.at, sent: b.sent }) }));
    }
    // Nạp cặp (state, mốc) từ store: lúc bắt đầu phiên, hoặc vừa nạp lại state do tab khác ghi.
    function loadPair(now) {
      const s = loadBase();
      chain = [now];
      if (!s) return;
      if (s.sent && s.sent.cloud === now && s.sent.at !== now) {
        // Tab bị đóng sau khi áp bản đã ghi nhưng trước khi lưu mốc mới: state này chính là bản trên đám mây.
        base = { maps: buildSyncBase(user.uid, getLocalPayload()), at: now, sent: null };
        return;
      }
      base = s;
      chain = [s.at, s.sent ? s.sent.at : "", now].filter(Boolean);
    }
    // Mốc đúng để gộp một state đã đi qua `path` với nội dung đám mây có hash `cloud`.
    function resolveBase(path, mine, cloud) {
      const s = loadBase();
      // Ghi thành công nhưng mất phản hồi: đám mây đang giữ đúng bản mình gửi, nên phần đã gửi không còn là "chưa đẩy".
      const hit = [s, mine].filter(function (b) { return b && b.sent && b.sent.cloud === cloud && path.indexOf(b.sent.at) !== -1; })[0];
      if (hit) return { maps: hit.sent.maps, at: hit.sent.at, sent: null };
      return s && path.indexOf(s.at) !== -1 ? s : mine;
    }
    // Tab khác có thể đã đẩy hộ: nhận mốc mới của nó rồi tính lại xem còn gì chưa đẩy.
    function refreshDirty() {
      base = resolveBase(chain, base, null);
      if (!base) return;
      dirty = !matchesBase(base.maps, getLocalPayload());
      if (!dirty) { syncedHash = chain[chain.length - 1]; store.setSyncMeta({ dirty: false }); }
    }

    // ---------- đẩy lên (debounce, gộp nhiều thay đổi thành 1 lần ghi) ----------
    // Tab khác vừa chuyển sang tài khoản khác thì state trong localStorage không còn là của user này.
    function ownsLocal() { const uid = store.getSyncMeta().uid; return !uid || uid === user.uid; }
    function canPush() { return !!(user && backend && initialDone && !blocked && !store.isReadOnly() && ownsLocal()); }

    function clearPush() { if (timer) { timers.clearTimeout(timer); timer = null; } }
    function schedulePush(delay) {
      if (!canPush()) return;
      clearPush();
      if (!delay) { flush(); return; }
      timer = timers.setTimeout(function () { timer = null; flush(); emit(); }, delay);
    }

    function scheduleRetry() {
      if (retryTimer) timers.clearTimeout(retryTimer);
      const delay = RETRY_MS[Math.min(retryIdx++, RETRY_MS.length - 1)];
      retryTimer = timers.setTimeout(function () { retryTimer = null; if (dirty) schedulePush(0); }, delay);
    }

    // Tab khác có bản sửa chưa đẩy mà RAM của tab này chưa thấy (sự kiện storage chưa tới): nạp lại trước khi ghi đè.
    function catchUp() { if (!dirty && store.getSyncMeta().dirty) store.reload(); }

    function warnSize(bytes) {
      if (!(bytes > WARN_BYTES) || bytes > MAX_BYTES || warnedSize) return;
      warnedSize = true;
      say("Lịch đang gần giới hạn dung lượng đồng bộ (" + Math.round(bytes / 1024) + " KB / ~1000 KB).", { type: "error", timeout: 0 });
    }

    // Đọc → gộp → ghi trong một giao dịch. Backend cũ chỉ có writeDoc: gộp với bản đám mây gần nhất đã biết.
    function writeMerged(uid, mergeFn) {
      if (backend.transactDoc) return Promise.resolve(backend.transactDoc(uid, mergeFn));
      const payload = mergeFn(lastRemote);
      if (!payload) return Promise.resolve({ data: lastRemote, wrote: false });
      return Promise.resolve(backend.writeDoc(uid, payload)).then(function () { return { data: payload, wrote: true }; });
    }

    // Hàm gộp cho giao dịch: cùng đầu vào thì cùng kết quả, gọi lại bao nhiêu lần cũng được.
    // Trước khi trả gói cần ghi, lưu dấu lần ghi vào mốc: nếu mất phản hồi, lần sau vẫn nhận ra bản mình đã ghi.
    function mergeForWrite(flight, local, remote) {
      if (flight.session !== session) throw makeErr("cancelled");
      if (remote) {
        const chk = checkRemote(remote);
        if (!chk.ok) throw makeErr(chk.reason, chk.message);
      }
      const cloud = remote ? hashOf(remote) : null;
      const from = flight.wrote[cloud] ? { maps: flight.maps, at: flight.at, sent: null } : resolveBase(flight.path, flight.from, cloud);
      const m = merge3(from && from.maps, local, remote);
      const next = hashOf(m.payload);
      flight.conflicts = m.conflicts;
      flight.bytes = 0;
      flight.lastCloudHash = next;
      if (next === cloud) return null;
      flight.bytes = utf8Length(JSON.stringify(m.payload));
      if (flight.bytes > MAX_BYTES) throw makeErr("too_large");
      flight.wrote[next] = true;
      const stored = loadBase();
      if (from && (!stored || flight.path.indexOf(stored.at) !== -1)) {
        const marked = { maps: from.maps, at: from.at, sent: { cloud: next, at: flight.at, maps: flight.maps } };
        if (!flight.reloaded) base = marked;
        saveBase(marked);
      }
      return m.payload;
    }

    function flush() {
      if (!canPush() || inFlight) return;             // đang đẩy dở: pushDone() tự đẩy tiếp phần còn thiếu
      catchUp();
      refreshDirty();
      if (!dirty) return;
      clearPush();
      const local = JSON.parse(JSON.stringify(getLocalPayload())); // bỏ khóa undefined: Firestore từ chối
      const flight = {
        session: session,
        at: chain[chain.length - 1], path: chain.slice(), from: base,
        maps: buildSyncBase(user.uid, local),         // mốc mới một khi phần gửi đi đã nằm trên đám mây
        wrote: {}, conflicts: 0, bytes: 0, reloaded: false, lastCloudHash: null
      };
      inFlight = flight;
      let p;
      try { p = writeMerged(user.uid, function (remote) { return mergeForWrite(flight, local, remote); }); }
      catch (err) { pushFailed(flight, err); return; }
      warnSize(flight.bytes);
      p.then(function (res) { if (flight.session === session) pushDone(flight, res); },
        function (err) { if (flight.session === session) pushFailed(flight, err); });
    }

    function pushDone(flight, res) {
      inFlight = null;
      writeErr = null;
      retryIdx = 0;
      warnSize(flight.bytes);
      if (typeof res.readMs === "number") floorMs = res.readMs + (res.wrote ? 1 : 0);
      const stored = flight.reloaded ? loadBase() : null;
      if (flight.reloaded && !(stored && stored.sent && flight.wrote[stored.sent.cloud])) {
        // Trong lúc chờ, tab khác đã gộp tiếp và lưu cặp (state, mốc) mới hơn; cặp đó đã nằm trong RAM.
        if (dirty) schedulePush(DEBOUNCE_MS);
      } else {
        // Phần đã gửi coi như đã đồng ý với đám mây; chỉ còn những gì sửa thêm trong lúc chờ.
        settle(res.data, { maps: flight.maps, at: flight.at, sent: null }, { conflicts: flight.conflicts, cloudHash: flight.lastCloudHash });
      }
      takeDeferred();
      emit();
    }

    function pushFailed(flight, err) {
      const code = err && err.code ? String(err.code) : "";
      inFlight = null;
      if (code === "too_new" || code === "invalid") rejectRemote(code, err.message);
      else if (code === "too_large") {
        writeErr = { code: code, message: "Dữ liệu quá lớn để đồng bộ (" + Math.round(flight.bytes / 1024) + " KB)" };
        warnOnce("Lịch quá lớn để đồng bộ lên đám mây (giới hạn ~1 MB). Hãy xóa bớt sự kiện cũ.");
      } else writeErr = { code: err && err.code, message: describeError(err) };
      // Lỗi do chính nội dung hoặc quyền: thử lại y nguyên cũng vô ích, chờ tới khi dữ liệu thay đổi.
      const hopeless = ["too_new", "invalid", "too_large"].indexOf(code) !== -1 || /permission-denied|invalid-argument/.test(code);
      if (!hopeless) scheduleRetry();
      else if (chain[chain.length - 1] !== flight.at) schedulePush(DEBOUNCE_MS);
      takeDeferred();
      emit();
    }

    function takeDeferred() {
      const snap = deferred;
      deferred = null;
      if (snap) handleSnapshot(snap);
    }

    // ---------- kiểm tra dữ liệu từ đám mây ----------
    function checkRemote(data) {
      if (!data || typeof data !== "object" || !Array.isArray(data.events)) return { ok: false, reason: "invalid", message: "Dữ liệu trên đám mây không hợp lệ — đã bỏ qua, dữ liệu trên máy được giữ nguyên." };
      if (data.schemaVersion !== undefined && !Number.isInteger(data.schemaVersion)) return { ok: false, reason: "invalid", message: "Dữ liệu trên đám mây không hợp lệ — đã bỏ qua, dữ liệu trên máy được giữ nguyên." };
      if (data.schemaVersion > currentSchema()) return { ok: false, reason: "too_new", message: "Dữ liệu trên đám mây từ phiên bản mới hơn — tạm dừng đồng bộ (hãy tải lại/cập nhật app)." };
      return { ok: true, data: data };
    }
    function rejectRemote(reason, message) {
      listenErr = { code: reason, message: message };
      if (reason === "too_new") blocked = message;
      warnOnce(message);
    }
    function acceptRemote(data) {
      const chk = checkRemote(data);
      if (!chk.ok) { rejectRemote(chk.reason, chk.message); return false; }
      listenErr = null; blocked = null; lastWarn = "";
      return true;
    }

    // ---------- gộp đám mây vào máy ----------
    // Gộp nội dung đám mây vào state hiện tại, chốt mốc mới, rồi đẩy phần còn thiếu (nếu có).
    // from: mốc khớp với state hiện tại, hoặc null. opts: { ms, conflicts, union, now }
    function settle(cloud, from, opts) {
      const uid = user.uid;
      const local = getLocalPayload();
      const m = merge3(from && from.maps, local, cloud);
      const nextHash = hashOf(m.payload), localH = localHash();
      const cHash = opts.cloudHash || hashOf(cloud);
      const conflicts = m.conflicts + (opts.conflicts || 0);
      const changed = nextHash !== localH;
      let now = local, undoKey = null;
      if (changed) {
        if (conflicts > 0 || opts.union) undoKey = store.backupState();
        const r = store.applyRemoteState({ events: m.payload.events, settings: m.payload.settings });
        if (!r.applied) {
          rejectApply(r.reason);
          if (from) { base = from; saveBase(from); }
          dirty = !from || !matchesBase(from.maps, local);
          if (dirty && !timer) schedulePush(DEBOUNCE_MS);
          return;
        }
        now = getLocalPayload();
        if (r.skipped > 0) warnOnce("Đã bỏ " + r.skipped + " bản ghi không hợp lệ từ đám mây.");
      }
      const at = changed ? localHash() : localH;
      cloudHash = cHash;
      if (!backend.transactDoc) lastRemote = cloud;
      markAgreed(agreeBase(uid, cloud, m.payload, now, from && from.maps), at, nextHash !== cHash, opts.ms);
      announceMerge(uid, conflicts, opts.union && changed ? m.payload.events.length : -1, undoKey);
      if (dirty && (opts.now || !timer)) schedulePush(opts.now ? 0 : DEBOUNCE_MS);
    }

    function rejectApply(reason) {
      rejectRemote("invalid", "Không áp dụng được dữ liệu từ đám mây (" + reason + ") — dữ liệu trên máy được giữ nguyên.");
    }

    // ahead: state còn thứ đám mây chưa có.
    function markAgreed(maps, at, ahead, ms) {
      base = { maps: maps, at: at, sent: null };
      chain = [at];
      saveBase(base);
      owner = user.uid;
      dirty = ahead;
      syncedHash = ahead ? cloudHash : at;
      const meta = { uid: user.uid, dirty: ahead };
      if (ms !== undefined) meta.lastRemoteMs = ms || store.getSyncMeta().lastRemoteMs;
      store.setSyncMeta(meta);
      if (!ahead) { clearPush(); writeErr = null; }
    }

    // Gộp êm thì không làm phiền; chỉ báo khi gộp lần đầu (không có mốc) hoặc có bản sửa bị bản khác thay thế.
    function announceMerge(uid, conflicts, unionCount, undoKey) {
      if (unionCount < 0 && conflicts === 0) return;
      const opts = { type: "success", timeout: 15000 };
      if (undoKey) {
        opts.actionLabel = "Hoàn tác";
        opts.onAction = function () {
          if ((!user || user.uid === uid) && store.restoreBackup(undoKey)) say("Đã hoàn tác: dữ liệu trên máy về như trước khi gộp (đám mây sẽ được cập nhật theo bản này).", { type: "success" });
          else say("Không hoàn tác được.", { type: "error" });
        };
      }
      const clash = conflicts > 0 ? conflicts + " mục bị sửa ở cả hai nơi, đã giữ bản mới hơn." : "";
      if (unionCount >= 0) say("Đã gộp dữ liệu trên máy với đám mây: " + unionCount + " sự kiện." + (clash ? " " + clash : ""), opts);
      else say("Đồng bộ: " + clash, opts);
    }

    // ---------- đối chiếu ban đầu sau khi đăng nhập ----------
    function reconcileInitial(snap) {
      const uid = user.uid;
      const local = getLocalPayload();
      const hasData = (local.events.length > 0 && !store.isPristineSeed()) || hasLifeOSData(local);
      if (snap.exists && !acceptRemote(snap.data)) return; // chưa đối chiếu được thì chưa được đẩy gì
      const from = owner || store.getSyncMeta().uid;
      if (from && from !== uid) { switchAccount(snap, hasData); return; }

      initialDone = true;
      const here = chain[chain.length - 1];
      if (!snap.exists) {
        if (!hasData && !dirty) { markAgreed(buildSyncBase(uid, local), here, false, 0); return; }
        base = null;                                  // tài liệu chưa có hoặc đã bị xóa: đẩy lại toàn bộ
        store.setSyncBase(null);
        dirty = true;
        store.setSyncMeta({ uid: uid, dirty: true });
        schedulePush(0);
        return;
      }
      // Chưa có mốc nhưng máy này chắc chắn không có gì riêng → state hiện tại chính là mốc, tức là nhận bản đám mây.
      if (!base && (from ? !dirty : !hasData)) base = { maps: buildSyncBase(uid, local), at: here, sent: null };
      const cHash = hashOf(snap.data);
      settle(snap.data, resolveBase(chain, base, cHash), { ms: snap.updatedAtMs || 0, union: !base, now: true, cloudHash: cHash });
    }

    // Máy này từng gắn với tài khoản khác: KHÔNG gộp (tránh rò dữ liệu giữa hai tài khoản) → thay bằng dữ liệu của tài khoản mới.
    function switchAccount(snap, hadData) {
      const next = withAllFields(snap.exists ? snap.data : { events: [], settings: {} });
      if (hadData) store.backupState();
      if (snap.exists || hadData) {
        const r = store.applyRemoteState({ events: next.events, settings: next.settings });
        if (!r.applied) { rejectApply(r.reason); return; } // initialDone vẫn false: dữ liệu của người trước không được đẩy lên
      }
      initialDone = true;
      const now = getLocalPayload();
      cloudHash = snap.exists ? hashOf(snap.data) : null;
      if (snap.exists && !backend.transactDoc) lastRemote = snap.data;
      markAgreed(snap.exists ? agreeBase(user.uid, next, next, now, null) : buildSyncBase(user.uid, now), localHash(), false, snap.updatedAtMs || 0);
      if (hadData) say("Đã đổi sang tài khoản khác: dữ liệu trên máy được thay bằng dữ liệu của tài khoản này.", { type: "success", timeout: 10000 });
    }

    // ---------- nhận thay đổi từ xa sau đối chiếu ban đầu ----------
    function applyLive(snap) {
      if (!snap.exists) { cloudHash = null; lastRemote = null; return; } // tài liệu bị xóa từ xa: giữ bản local, lần sửa tới sẽ ghi lại
      if (!acceptRemote(snap.data) || !ownsLocal()) return;
      const remoteMs = snap.updatedAtMs || 0;
      if (remoteMs && remoteMs < Math.max(store.getSyncMeta().lastRemoteMs, floorMs)) return; // cũ hơn trạng thái đã biết
      const hash = hashOf(snap.data);
      if (hash === cloudHash) {                       // chính là bản mình đẩy/nhận
        if (remoteMs) store.setSyncMeta({ lastRemoteMs: remoteMs });
        if (dirty && !timer) schedulePush(DEBOUNCE_MS);
        return;
      }
      catchUp();
      settle(snap.data, resolveBase(chain, base, hash), { ms: remoteMs, cloudHash: hash });
    }

    function handleSnapshot(snap) {
      if (!user || !snap) return;
      if (store.isReadOnly()) return;
      if (snap.hasPendingWrites) return;              // echo của chính lần ghi cục bộ (chưa được server xác nhận)
      if (snap.fromCache) return;                     // chưa phải dữ liệu máy chủ
      if (listenErr && listenErr.code !== "invalid" && listenErr.code !== "too_new") listenErr = null;
      if (inFlight) deferred = snap;                  // giao dịch đang chạy tự đọc bản mới nhất; gộp sau khi nó xong
      else if (!initialDone) reconcileInitial(snap);
      else applyLive(snap);
      emit();
    }

    function handleSnapError(err) {
      listenErr = { code: err && err.code, message: describeError(err) };
      emit();
    }

    // ---------- thay đổi từ store ----------
    function onStoreChange(_state, source) {
      if (source === "remote" || source === "pref") return; // áp từ đám mây hoặc chỉ tùy chọn máy
      if (source === "storage") { onOtherTab(); return; }
      if (!user) {
        if (!store.isReadOnly() && store.getSyncMeta().uid && localHash() !== syncedHash) store.setSyncMeta({ dirty: true });
        return;
      }
      if (store.isReadOnly()) return;
      const now = localHash();
      if (now === chain[chain.length - 1]) return;    // vd đổi view/sidebar: không phải dữ liệu đồng bộ
      chain.push(now);
      dirty = true;
      store.setSyncMeta({ dirty: true });
      schedulePush(DEBOUNCE_MS);
      emit();
    }

    // Tab khác vừa ghi và store đã nạp lại state: nạp luôn mốc đi kèm. Tab đó thường tự đẩy; nếu nó đã đóng thì tab này đẩy thay.
    function onOtherTab() {
      owner = store.getSyncMeta().uid;
      if (!user || store.isReadOnly()) return;
      const now = localHash();
      if (now === chain[chain.length - 1]) return;    // không có gì mới: cặp trong RAM vẫn khớp
      loadPair(now);
      cloudHash = null;
      if (inFlight) inFlight.reloaded = true;
      dirty = !base || !matchesBase(base.maps, getLocalPayload());
      syncedHash = dirty ? null : now;
      if (dirty) schedulePush(TAKEOVER_MS); else clearPush();
      emit();
    }

    // ---------- phiên đăng nhập ----------
    function endSession() {
      session++;
      if (timer) { timers.clearTimeout(timer); timer = null; }
      if (retryTimer) { timers.clearTimeout(retryTimer); retryTimer = null; }
      if (unsubDoc) { try { unsubDoc(); } catch (e) {} unsubDoc = null; }
      user = null; initialDone = false; inFlight = null;
      base = null; chain = []; cloudHash = null; deferred = null; lastRemote = null; floorMs = 0;
      blocked = null; listenErr = null; writeErr = null; retryIdx = 0; lastWarn = "";
    }

    function beginSession(u) {
      if (user && user.uid === u.uid) { user = u; emit(); return; }
      endSession();
      user = u;
      syncedHash = null;
      dirty = store.getSyncMeta().dirty === true;
      loadPair(localHash());
      if (store.isReadOnly()) { emit(); return; }    // chế độ chỉ đọc: không đăng ký lắng nghe, không ghi
      unsubDoc = backend.subscribeDoc(u.uid, handleSnapshot, handleSnapError);
      emit();
    }

    function onAuth(u) {
      if (u && u.uid) beginSession(u);
      else { endSession(); emit(); }
    }

    function subscribeStore() {
      if (storeUnsub) return;
      owner = store.getSyncMeta().uid;
      storeUnsub = store.subscribe(onStoreChange);
    }

    function start() {
      if (started || !backend) return;
      started = true;
      backend.onAuthChanged(onAuth);
    }

    function init() {
      initRequested = true;
      subscribeStore();
      if (backend) start();
      emit();
    }

    function attachBackend(b) {
      backend = b;
      unavailable = null;
      if (initRequested) start();
      emit();
    }

    function setUnavailable(reason, err) {
      unavailable = { reason: reason, error: err || null };
      emit();
    }

    function signIn() {
      if (!backend) return Promise.reject(makeErr(unavailable && unavailable.reason === "not_configured" ? "not_configured" : "unavailable", "Dịch vụ đồng bộ chưa sẵn sàng"));
      try { return Promise.resolve(backend.signIn()); } catch (e) { return Promise.reject(e); }
    }
    function signOut() {
      if (!backend) return Promise.resolve();
      try { return Promise.resolve(backend.signOut()); } catch (e) { return Promise.reject(e); }
    }

    function setOnline(v) {
      online = !!v;
      if (online && dirty && canPush() && !inFlight) schedulePush(0);
      emit();
    }

    return {
      init: init,
      attachBackend: attachBackend,
      setUnavailable: setUnavailable,
      signIn: signIn,
      signOut: signOut,
      getStatus: computeStatus,
      getInfo: getInfo,
      subscribe: subscribe,
      setOnline: setOnline
    };
  }

  const controller = createController({ store: Cal.store });
  Cal.sync = Object.assign(controller, {
    createController: createController,
    merge3: merge3,
    buildSyncBase: buildSyncBase,
    mergeEvents: mergeEvents,
    mergeSettings: mergeSettings,
    signature: signature,
    utf8Length: utf8Length,
    DEBOUNCE_MS: DEBOUNCE_MS,
    TAKEOVER_MS: TAKEOVER_MS,
    WARN_BYTES: WARN_BYTES,
    MAX_BYTES: MAX_BYTES
  });

  if (typeof window.addEventListener === "function") {
    window.addEventListener("online", function () { Cal.sync.setOnline(true); });
    window.addEventListener("offline", function () { Cal.sync.setOnline(false); });
    if (window.navigator && window.navigator.onLine === false) Cal.sync.setOnline(false);
  }
})();
