// 2F: Tìm nhanh Ctrl+K (pre-filter + norm cache), batch applyOps AI & gỡ L04 chéo.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const ROOT = path.join(__dirname, "..", "..");

  function pad2(n) { return String(n).padStart(2, "0"); }
  function stripDiacritics(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D");
  }
  function normQuery(str) {
    return stripDiacritics(String(str || "").trim().toLowerCase());
  }
  function fmtVN(iso) {
    const p = iso.split("-");
    return p[2] + "/" + p[1] + "/" + p[0];
  }

  // Tham chiếu quét thô (thuật toán cũ của cmdk.js trước 2F) để đối chiếu kết quả từng mục.
  function bruteForceSearchEvents(env, rawQuery) {
    const Cal = env.Cal;
    const qLower = rawQuery.trim().toLowerCase();
    const qNorm = normQuery(rawQuery);
    if (!qNorm) return [];
    const now = new Date();
    const startISO = Cal.date.toISODate(Cal.date.addDays(now, -90));
    const endISO = Cal.date.toISODate(Cal.date.addDays(now, 365));
    const expanded = Cal.store.eventsInRange(startISO, endISO) || [];
    const cats = Cal.store.getCategories();
    const catMap = {};
    cats.forEach(function (c) { catMap[c.id] = c; });
    const seen = {};
    const out = [];
    for (let i = 0; i < expanded.length; i++) {
      const ev = expanded[i];
      if (!ev) continue;
      const title = ev.title || "";
      const desc = ev.description || "";
      const matchRaw = title.toLowerCase().indexOf(qLower) !== -1 || desc.toLowerCase().indexOf(qLower) !== -1;
      const matchNorm = normQuery(title).indexOf(qNorm) !== -1 || normQuery(desc).indexOf(qNorm) !== -1;
      if (!matchRaw && !matchNorm) continue;
      const key = (ev.masterId || ev.id) + "|" + ev.date;
      if (seen[key]) continue;
      seen[key] = true;
      const cat = catMap[ev.categoryId];
      const timeStr = ev.allDay ? "Cả ngày" : ((ev.start || "") + (ev.end ? "–" + ev.end : ""));
      out.push({
        label: title,
        meta: fmtVN(ev.date) + (timeStr ? " · " + timeStr : ""),
        color: cat ? cat.color : "#8b7bff",
        masterId: ev.masterId || ev.id,
        date: ev.date
      });
      if (out.length >= 10) break;
    }
    return out;
  }

  function queryCmdkEvents(env, query) {
    const opened = [];
    env.Cal.cmdk.init({
      onNavigate: function () {},
      onOpenEvent: function (id, date) { opened.push({ id: id, date: date }); }
    });
    env.Cal.cmdk.open();
    const input = env.document.getElementById("cmdk-input");
    const list = env.document.getElementById("cmdk-list");
    input.value = query;
    input.dispatchEvent({ type: "input" });

    // Gom đúng các nút nằm trong nhóm "Sự kiện"
    const items = [];
    let inEventsGroup = false;
    for (let i = 0; i < list.children.length; i++) {
      const child = list.children[i];
      if (child.classList && child.classList.contains("cmdk-group")) {
        inEventsGroup = child.textContent === "Sự kiện";
        continue;
      }
      if (!inEventsGroup) continue;
      if (child.classList && child.classList.contains("cmdk-item")) {
        const labelEl = child.querySelector(".cmdk-item-label");
        const metaEl = child.querySelector(".cmdk-item-meta");
        const dotEl = child.querySelector(".cmdk-cat-dot");
        items.push({
          row: child,
          label: labelEl ? labelEl.textContent : "",
          meta: metaEl ? metaEl.textContent : "",
          color: dotEl && dotEl.style ? dotEl.style.background : ""
        });
      }
    }

    // Kiểm tra thêm id + date khi bấm từng mục
    const out = items.map(function (it) {
      opened.length = 0;
      it.row.dispatchEvent({ type: "click" });
      return {
        label: it.label,
        meta: it.meta,
        color: it.color,
        masterId: opened[0] ? opened[0].id : null,
        date: opened[0] ? opened[0].date : null
      };
    });
    env.Cal.cmdk.close();
    return out;
  }

  function buildBenchDataset(count, Cal) {
    let seed = 20261227;
    function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    const now = new Date();
    const weekStart = Cal.date.startOfWeek(now);
    function iso(off) { return Cal.date.toISODate(Cal.date.addDays(weekStart, off)); }
    const cats = ["work", "personal", "study"];
    const events = [];
    for (let i = 0; i < count; i++) {
      const series = i % 25 === 0;
      const h = 6 + Math.floor(rand() * 15);
      const off = Math.floor(rand() * 360) - 180;
      const freq = ["daily", "weekly", "monthly"][Math.floor(rand() * 3)];
      events.push({
        id: "bench-" + i,
        title: "Sự kiện mẫu số " + i,
        date: iso(off),
        start: pad2(h) + ":00",
        end: pad2(h + 1) + ":30",
        categoryId: cats[i % 3],
        description: "Ghi chú mẫu để có kích thước giống dữ liệu thật " + i,
        createdAt: 1,
        updatedAt: 1 + i,
        recurrence: series ? { freq: freq, interval: 1 + Math.floor(rand() * 2), until: null } : null
      });
    }
    return JSON.stringify({
      schemaVersion: 1,
      events: events,
      settings: { hiddenCategories: [], sidebarCollapsed: false, view: "month", habits: [], habitLogs: {}, tasks: [], countdowns: [] }
    });
  }

  // ==================== 1. L04 & Decoupling ====================

  test("2F L04: js/cmdk.js không gọi trực tiếp Cal.focus hay Cal.modal", function () {
    const src = fs.readFileSync(path.join(ROOT, "js", "cmdk.js"), "utf8");
    assert(!/\bCal\s*\??\.\s*focus\b/.test(src), "js/cmdk.js không được tham chiếu Cal.focus");
    assert(!/\bCal\s*\??\.\s*modal\b/.test(src), "js/cmdk.js không được tham chiếu Cal.modal");
  });

  test("2F L04: js/ai-ui.js không gọi trực tiếp Cal.cmdk hay Cal.focus và dùng Cal.dialog.isOpen()", function () {
    const src = fs.readFileSync(path.join(ROOT, "js", "ai-ui.js"), "utf8");
    assert(!/\bCal\s*\??\.\s*cmdk\b/.test(src), "js/ai-ui.js không được tham chiếu Cal.cmdk");
    assert(!/\bCal\s*\??\.\s*focus\b/.test(src), "js/ai-ui.js không được tham chiếu Cal.focus");
    assert(/\bCal\s*\.\s*dialog\b/.test(src) && /\.isOpen\s*\(/.test(src), "js/ai-ui.js phải hỏi Cal.dialog.isOpen()");
  });

  test("2F cmdk hooks: onOpenFocus, onOpenEvent, onNewEvent và onCloseFocus chạy đúng, không rò sang Cal.focus/Cal.modal", function () {
    const env = fresh(EMPTY);
    const todayISO = env.Cal.date.toISODate(new Date());
    const ev = env.Cal.store.createEvent({
      title: "Họp thiết kế 2F",
      date: todayISO,
      start: "10:00",
      end: "11:00",
      categoryId: "work",
      description: ""
    });

    let focusOpenCalled = 0;
    let focusCloseCalled = 0;
    let modalViewCalled = 0;
    let modalNewCalled = 0;
    env.Cal.focus.open = function () { focusOpenCalled++; };
    env.Cal.focus.isOpen = function () { return true; };
    env.Cal.focus.close = function () { focusCloseCalled++; };
    env.Cal.modal.openView = function () { modalViewCalled++; };
    env.Cal.modal.openNew = function () { modalNewCalled++; };

    const calls = { openFocus: 0, closeFocus: 0, openEvent: [], newEvent: [], navigate: [], toggleTheme: 0 };
    env.Cal.cmdk.init({
      onOpenFocus: function () { calls.openFocus++; },
      onCloseFocus: function () { calls.closeFocus++; },
      onOpenEvent: function (id, date) { calls.openEvent.push([id, date]); },
      onNewEvent: function (prefill) { calls.newEvent.push(prefill); },
      onNavigate: function (d) { calls.navigate.push(env.Cal.date.toISODate(d)); },
      onToggleTheme: function () { calls.toggleTheme++; }
    });

    const itemLabel = function (b) {
      const l = b && typeof b.querySelector === "function" ? b.querySelector(".cmdk-item-label") : null;
      return l ? l.textContent : "";
    };

    // 1. Mở Zen Focus Mode -> gọi hooks.onOpenFocus, giữ Focus mở (keepFocusOpen)
    env.Cal.cmdk.open();
    const input = env.document.getElementById("cmdk-input");
    const list = env.document.getElementById("cmdk-list");
    input.value = "zen focus";
    input.dispatchEvent({ type: "input" });
    const focusOpt = list.querySelectorAll(".cmdk-item").find(function (b) { return itemLabel(b).indexOf("Zen Focus") !== -1; });
    assert(focusOpt, "tìm thấy lệnh Zen Focus");
    focusOpt.dispatchEvent({ type: "click" });
    assertEqual(calls.openFocus, 1, "gọi hooks.onOpenFocus()");
    assertEqual(calls.closeFocus, 0, "keepFocusOpen không gọi onCloseFocus()");
    assertEqual(focusOpenCalled, 0, "không gọi trực tiếp Cal.focus.open()");

    // 2. Chọn sự kiện -> gọi onCloseFocus + onNavigate + onOpenEvent
    env.Cal.cmdk.open();
    input.value = "thiet ke 2f";
    input.dispatchEvent({ type: "input" });
    const evOpt = list.querySelector(".cmdk-item");
    assert(evOpt, "tìm thấy sự kiện");
    evOpt.dispatchEvent({ type: "click" });
    assertEqual(calls.closeFocus, 1, "đóng Focus qua hooks.onCloseFocus()");
    assertEqual(JSON.stringify(calls.openEvent), JSON.stringify([[ev.id, todayISO]]), "gọi hooks.onOpenEvent(id, date)");
    assertEqual(calls.navigate[0], todayISO, "gọi hooks.onNavigate(date)");
    assertEqual(modalViewCalled, 0, "không gọi trực tiếp Cal.modal.openView()");
    assertEqual(focusCloseCalled, 0, "không gọi trực tiếp Cal.focus.close()");

    // 3. Tạo nhanh sự kiện -> gọi hooks.onNewEvent({ title, date, start: '09:00', end: '10:00' })
    env.Cal.cmdk.open();
    input.value = "Đi khám răng";
    input.dispatchEvent({ type: "input" });
    const createOpt = list.querySelectorAll(".cmdk-item").find(function (b) { return itemLabel(b).indexOf("Tạo sự kiện:") !== -1; });
    assert(createOpt, "tìm thấy mục Tạo sự kiện");
    createOpt.dispatchEvent({ type: "click" });
    assertEqual(calls.newEvent.length, 1, "gọi hooks.onNewEvent()");
    assertEqual(calls.newEvent[0].title, "Đi khám răng", "title đúng");
    assertEqual(calls.newEvent[0].start, "09:00", "start mặc định 09:00");
    assertEqual(calls.newEvent[0].end, "10:00", "end mặc định 10:00");
    assertEqual(modalNewCalled, 0, "không gọi trực tiếp Cal.modal.openNew()");
  });

  test("2F ai-ui: bỏ qua phím tắt Esc/Enter khi Cal.dialog.isOpen() là true", function () {
    const env = fresh(EMPTY);
    const doc = env.document;
    const keyListeners = [];
    const origAdd = doc.addEventListener;
    doc.addEventListener = function (type, fn, cap) {
      if (type === "keydown") keyListeners.push({ fn: fn, cap: !!cap });
      if (origAdd) origAdd.call(doc, type, fn, cap);
    };
    const origRemove = doc.removeEventListener;
    doc.removeEventListener = function (type, fn, cap) {
      if (type === "keydown") {
        for (let i = keyListeners.length - 1; i >= 0; i--) {
          if (keyListeners[i].fn === fn && keyListeners[i].cap === !!cap) keyListeners.splice(i, 1);
        }
      }
      if (origRemove) origRemove.call(doc, type, fn, cap);
    };

    const dock = doc.createElement("div");
    const panel = doc.createElement("div"); panel.id = "ai-panel"; panel.classList.add("hidden");
    const form = doc.createElement("form"); form.id = "ai-form";
    const input = doc.createElement("input"); input.id = "ai-input";
    const sendBtn = doc.createElement("button"); sendBtn.id = "ai-send";
    form.appendChild(input); form.appendChild(sendBtn);
    dock.appendChild(panel); dock.appendChild(form);
    doc.body.appendChild(dock);

    // Xóa Cal.cmdk / Cal.focus khỏi sandbox để chắc chắn ai-ui không cần chúng
    env.Cal.cmdk = { isOpen: function () { throw new Error("ai-ui không được gọi Cal.cmdk"); } };
    env.Cal.focus = { isOpen: function () { throw new Error("ai-ui không được gọi Cal.focus"); } };
    env.Cal.store.setAISettings({ provider: "gemini", apiKey: "test-key" });

    const todayISO = env.Cal.date.toISODate(new Date());
    env.Cal.ai.plan = function () {
      return Promise.resolve({
        events: [{ title: "Test AI", date: todayISO, start: "09:00", end: "10:00", categoryId: "work", description: "", recurrence: null }],
        updates: [], deletes: [], tasks: [], countdowns: [],
        conflicts: [[]], updateConflicts: [], total: 1, dropped: 0, reply: "", assistantRaw: "{}"
      });
    };

    env.Cal.aiUI.init({});
    input.value = "test";
    form.dispatchEvent({ type: "submit", preventDefault: function () {} });

    return Promise.resolve().then(function () { return Promise.resolve(); }).then(function () {
      assert(!panel.classList.contains("hidden"), "panel xem trước đang mở");
      // Mở một hộp thoại bất kỳ qua Cal.dialog.trap
      const box = doc.createElement("div");
      doc.body.appendChild(box);
      const release = env.Cal.dialog.trap(box);
      assertEqual(env.Cal.dialog.isOpen(), true, "dialog đang mở");

      // Bắn Escape lên document -> ai-ui phải bỏ qua vì Cal.dialog.isOpen() === true
      keyListeners.forEach(function (l) {
        if (!l.cap) l.fn({ key: "Escape", target: doc.body, preventDefault: function () {}, stopPropagation: function () {} });
      });
      assert(!panel.classList.contains("hidden"), "panel AI vẫn giữ nguyên khi dialog khác đang mở");

      // Nhả bẫy -> Escape đóng panel AI
      release();
      assertEqual(env.Cal.dialog.isOpen(), false, "dialog đã đóng");
      keyListeners.forEach(function (l) {
        if (!l.cap) l.fn({ key: "Escape", target: doc.body, preventDefault: function () {}, stopPropagation: function () {} });
      });
      assert(panel.classList.contains("hidden"), "Esc đóng panel AI khi không còn dialog mở");
    });
  });

  // ==================== 2. cmdk searchEvents Equivalence ====================

  test("2F cmdk search: kết quả và thứ tự khớp tuyệt đối với thuật toán quét gốc trên bộ dữ liệu đa dạng", function () {
    const env = fresh(EMPTY);
    const Cal = env.Cal;
    const now = new Date();
    const iso = function (off) { return Cal.date.toISODate(Cal.date.addDays(now, off)); };

    const customCat = Cal.store.addCategory({ name: "Dự án", color: "#ff5599" });
    Cal.store.setHiddenCategories(["study"]); // danh mục ẩn vẫn phải khớp y như eventsInRange

    const seedEvents = [
      // Bình thường, dấu tiếng Việt, đ/Đ
      { title: "Họp kế hoạch quý", date: iso(2), start: "09:00", end: "10:00", categoryId: "work", description: "Báo cáo chi tiết tiến độ" },
      { title: "Họp nhóm sáng", date: iso(-5), start: "08:30", end: "09:30", categoryId: "work", description: "" },
      { title: "Đồ án tốt nghiệp", date: iso(10), start: "14:00", end: "16:00", categoryId: customCat.id, description: "Nộp bản chi tiết" },
      { title: "Đi siêu thị cuối tuần", date: iso(3), start: "18:00", end: "19:30", categoryId: "personal", description: "Mua rau" },
      // Ngoài khoảng -90..+365 ngày (phải bị loại)
      { title: "Họp quá khứ xa", date: iso(-120), start: "09:00", end: "10:00", categoryId: "work", description: "" },
      { title: "Họp tương lai xa", date: iso(400), start: "09:00", end: "10:00", categoryId: "work", description: "" },
      // Danh mục đang ẩn
      { title: "Học tiếng Anh", date: iso(1), start: "19:00", end: "20:30", categoryId: "study", description: "Luyện nghe" },
      // Chuỗi lặp ngày, tuần (byWeekdays + exdates), tháng, count
      { title: "Học từ vựng mỗi ngày", date: iso(0), start: "07:00", end: "07:30", categoryId: "study", description: "", recurrence: { freq: "daily", interval: 1, count: 15 } },
      { title: "Họp đồng bộ tuần", date: iso(-14), start: "09:00", end: "09:30", categoryId: "work", description: "", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1, 3, 5], exdates: [iso(0)], until: iso(40) } },
      { title: "Đóng tiền điện", date: iso(-30), start: "10:00", end: "10:30", categoryId: "personal", description: "Ghi chú chi tiết", recurrence: { freq: "monthly", interval: 1, until: iso(120) } },
      // Đa ngày & cả ngày & qua đêm
      { title: "Multi-day Hội thảo", date: iso(5), endDate: iso(7), allDay: true, start: "00:00", end: "23:59", categoryId: customCat.id, description: "Sự kiện đa ngày" },
      { title: "Multi-day Trực đêm", date: iso(12), endDate: iso(13), start: "22:00", end: "02:00", categoryId: "work", description: "" },
      // Trùng ngày giờ để kiểm tra thứ tự theo tiêu đề
      { title: "Họp Beta", date: iso(2), start: "09:00", end: "10:00", categoryId: "work", description: "" },
      { title: "Họp Alpha", date: iso(2), start: "09:00", end: "10:00", categoryId: "work", description: "" }
    ];
    seedEvents.forEach(function (ev) { assert(Cal.store.createEvent(ev), "tạo được: " + ev.title); });

    const queries = ["hop", "họp", "do an", "đồ án", "chi tiết", "chi tiet", "hoc", "multi", "đi siêu thị", "zzqx0"];
    queries.forEach(function (q) {
      const expected = bruteForceSearchEvents(env, q);
      const actual = queryCmdkEvents(env, q);
      assertEqual(JSON.stringify(actual), JSON.stringify(expected), "khớp tuyệt đối cho truy vấn '" + q + "'");
    });
  });

  // ==================== 3. cmdk Performance & Cache Invalidation ====================

  test("2F cmdk perf: 3.000 sự kiện / 120 chuỗi -> truy vấn không khớp mất < 10ms, 0 lần expand, cache không normalize lại", function () {
    const env = fresh(EMPTY);
    const seedJson = buildBenchDataset(3000, env.Cal);
    const env3k = fresh(seedJson);

    let eventsInRangeCalls = 0;
    let expandCalls = 0;
    const origRange = env3k.Cal.store.eventsInRange;
    const origExpand = env3k.Cal.store.expandEventInRange;
    env3k.Cal.store.eventsInRange = function () { eventsInRangeCalls++; return origRange.apply(this, arguments); };
    env3k.Cal.store.expandEventInRange = function () { expandCalls++; return origExpand.apply(this, arguments); };

    env3k.Cal.cmdk.init({});
    env3k.Cal.cmdk.open();
    const input = env3k.document.getElementById("cmdk-input");

    // Gõ lần đầu làm ấm cache
    input.value = "zzqx0";
    input.dispatchEvent({ type: "input" });
    assertEqual(eventsInRangeCalls, 0, "không gọi eventsInRange khi không có sự kiện khớp");
    assertEqual(expandCalls, 0, "không gọi expandEventInRange khi không có sự kiện khớp");

    // Đo 5 lần gõ liên tiếp trên cache ấm + đếm số lần gọi String.prototype.normalize trong sandbox
    const times = [];
    let normCallsWarm = 0;
    const strProto = vm.runInContext("String.prototype", env3k.sandbox);
    const origNormalize = strProto.normalize;
    for (let i = 1; i <= 5; i++) {
      let nCalls = 0;
      strProto.normalize = function () { nCalls++; return origNormalize.apply(this, arguments); };
      const t0 = performance.now();
      input.value = "zzqx" + i;
      input.dispatchEvent({ type: "input" });
      const dt = performance.now() - t0;
      strProto.normalize = origNormalize;
      times.push(dt);
      if (i === 1) normCallsWarm = nCalls;
    }
    times.sort(function (a, b) { return a - b; });
    const medianMs = times[2];

    assertEqual(eventsInRangeCalls, 0, "0 lần eventsInRange ở 5 phím gõ");
    assertEqual(expandCalls, 0, "0 lần expandEventInRange ở 5 phím gõ");
    assert(normCallsWarm < 100, "cache ấm không normalize lại 3.000 sự kiện (đã gọi " + normCallsWarm + " lần)");
    assert(medianMs < 10, "trung vị gõ phím không kết quả ở 3.000 sự kiện phải < 10ms (đo được " + medianMs.toFixed(2) + "ms)");

    // Kiểm tra vô hiệu cache khi sửa hoặc xóa sự kiện
    const target = env3k.Cal.store.allEvents()[1];
    const todayISO = env3k.Cal.date.toISODate(new Date());
    env3k.Cal.store.updateEvent(target.id, { title: "Tiêu đề đặc biệt Đã Đổi", date: todayISO });
    input.value = "dac biet da doi";
    input.dispatchEvent({ type: "input" });
    const list = env3k.document.getElementById("cmdk-list");
    const hasLabel = function (text) {
      return list.querySelectorAll(".cmdk-item").some(function (b) {
        const l = b.querySelector(".cmdk-item-label");
        return l && l.textContent.indexOf(text) !== -1;
      });
    };
    assert(hasLabel("Tiêu đề đặc biệt Đã Đổi"), "cache cập nhật ngay sau updateEvent");

    env3k.Cal.store.deleteEvent(target.id);
    input.value = "dac biet da doi";
    input.dispatchEvent({ type: "input" });
    assert(!hasLabel("Tiêu đề đặc biệt Đã Đổi"), "sự kiện đã xóa không còn xuất hiện");
    env3k.Cal.cmdk.close();
  });

  // ==================== 4. AI applyOps Batching & Rollback ====================

  test("2F AI applyOps: 30 thao tác chỉ ghi calendar.v1 1 lần, notify 1 lần, syncRevision tăng 1 và hoàn tác được", function () {
    const env = fresh(EMPTY);
    const Cal = env.Cal;
    const todayISO = Cal.date.toISODate(new Date());
    const existing1 = Cal.store.createEvent({ title: "Cũ 1", date: todayISO, start: "08:00", end: "09:00", categoryId: "work", description: "" });
    const existing2 = Cal.store.createEvent({ title: "Cũ 2", date: todayISO, start: "10:00", end: "11:00", categoryId: "work", description: "" });
    const beforeCount = Cal.store.allEvents().length;

    const setItemByKey = {};
    const origSetItem = env.localStorage.setItem.bind(env.localStorage);
    env.localStorage.setItem = function (k, v) {
      setItemByKey[k] = (setItemByKey[k] || 0) + 1;
      return origSetItem(k, v);
    };

    let notifyCount = 0;
    Cal.store.subscribe(function () { notifyCount++; });
    const revBefore = Cal.store.getSyncRevision();

    const newEvents = [];
    for (let i = 0; i < 30; i++) {
      newEvents.push({
        title: "AI Sự kiện " + i,
        date: Cal.date.toISODate(Cal.date.addDays(new Date(), i % 7)),
        start: "09:00",
        end: "10:00",
        categoryId: "work",
        description: "",
        recurrence: null
      });
    }
    const ctx = Cal.ai.buildContext(new Date());
    const ref1 = Object.keys(ctx.refs).find(function (r) { return ctx.refs[r].id === existing1.id; });
    const ref2 = Object.keys(ctx.refs).find(function (r) { return ctx.refs[r].id === existing2.id; });
    const parsed = Cal.ai.normalizeResponse(JSON.stringify({
      events: newEvents,
      updates: [{ ref: ref1, scope: "series", changes: { title: "Đã sửa 1" } }],
      deletes: [{ ref: ref2, scope: "series" }],
      tasks: [{ title: "Việc AI 1", durationMin: 30, categoryId: "study" }],
      countdowns: [{ title: "Thi cuối kỳ", targetDate: Cal.date.toISODate(Cal.date.addDays(new Date(), 20)), color: "#8b7bff" }]
    }), ctx.refs);

    const out = Cal.ai.applyOps(parsed);

    assertEqual(out.created, 30, "tạo đủ 30 sự kiện");
    assertEqual(out.updated, 1, "sửa 1 sự kiện");
    assertEqual(out.deleted, 1, "xóa 1 sự kiện");
    assertEqual(out.tasksCreated, 1, "tạo 1 việc");
    assertEqual(out.countdownsCreated, 1, "tạo 1 đếm ngược");
    assertEqual(out.failed, 0, "không có lỗi");
    assert(out.backupKey, "có backupKey để Hoàn tác");
    assertEqual(setItemByKey["calendar.v1"] || 0, 1, "chỉ ghi calendar.v1 đúng 1 lần");
    assertEqual(notifyCount, 1, "chỉ gọi notify đúng 1 lần");
    assertEqual(Cal.store.getSyncRevision(), revBefore + 1, "syncRevision chỉ tăng đúng 1");

    // Hoàn tác bằng backupKey
    assertEqual(Cal.store.restoreBackup(out.backupKey), true, "restoreBackup thành công");
    assertEqual(Cal.store.allEvents().length, beforeCount, "số sự kiện trở về như cũ");
    assertEqual(Cal.store.getTasks().length, 0, "task đã hoàn tác");
    assertEqual(Cal.store.getCountdowns().length, 0, "countdown đã hoàn tác");
  });

  test("2F AI applyOps rollback: gặp QuotaExceededError không để lọt thay đổi dở dang và báo failed đầy đủ", function () {
    const env = fresh(EMPTY);
    const Cal = env.Cal;
    const todayISO = Cal.date.toISODate(new Date());
    Cal.store.createEvent({ title: "Gốc", date: todayISO, start: "08:00", end: "09:00", categoryId: "work", description: "" });
    const snapshotBefore = JSON.stringify(Cal.store.getSyncPayload());

    let notifyCount = 0;
    Cal.store.subscribe(function () { notifyCount++; });
    const revBefore = Cal.store.getSyncRevision();

    // Cho phép backup (nếu ghi) nhưng làm calendar.v1 dính QuotaExceededError
    const origSetItem = env.localStorage.setItem.bind(env.localStorage);
    env.localStorage.setItem = function (k, v) {
      if (k === "calendar.v1") {
        const err = new Error("Quota exceeded");
        err.name = "QuotaExceededError";
        throw err;
      }
      return origSetItem(k, v);
    };

    const batchEvents = [];
    for (let i = 0; i < 10; i++) {
      batchEvents.push({ title: "Tràn " + i, date: todayISO, start: "09:00", end: "10:00", categoryId: "work", description: "", recurrence: null });
    }
    const out = Cal.ai.applyOps({
      events: batchEvents,
      tasks: [{ title: "Task tràn", durationMin: 30, categoryId: "personal" }],
      countdowns: [{ title: "CD tràn", targetDate: todayISO, color: "#8b7bff" }]
    });

    assertEqual(out.created, 0, "created = 0 khi rollback");
    assertEqual(out.tasksCreated, 0, "tasksCreated = 0 khi rollback");
    assertEqual(out.countdownsCreated, 0, "countdownsCreated = 0 khi rollback");
    assertEqual(out.failed, 12, "báo đủ 12 thao tác thất bại");
    assertEqual(Cal.store.lastSaveReason(), "quota", "lastSaveReason là quota");
    assertEqual(notifyCount, 0, "không gọi notify khi rollback");
    assertEqual(Cal.store.getSyncRevision(), revBefore, "không tăng syncRevision khi rollback");
    assertEqual(JSON.stringify(Cal.store.getSyncPayload()), snapshotBefore, "trạng thái store nguyên vẹn, không rò dữ liệu dở dang");
  });
};
