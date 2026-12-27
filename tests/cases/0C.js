// API nối của Wave 0: detachOccurrence, splitSeries, syncBase, importBackup, undoPoint, Cal.dialog.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const T0 = 1700000000000;
  const LIFE = ["hiddenCategories", "customCategories", "habits", "habitLogs", "tasks", "countdowns", "focusMinutesByDate"];

  function ev(over) {
    return Object.assign({ id: "m", title: "Chuỗi", date: "2026-01-05", start: "09:00", end: "10:00", categoryId: "work", description: "", createdAt: T0, updatedAt: T0 }, over);
  }
  function weekly(over, rec) { return ev(Object.assign({ recurrence: Object.assign({ freq: "weekly", interval: 1 }, rec) }, over)); }
  function stateOf(events, settings, version) { return JSON.stringify({ schemaVersion: version || 1, events: events, settings: settings || {} }); }
  function boot(events, settings, version) {
    // load() hiện bỏ mất sự kiện thuộc danh mục tùy chỉnh (kiểm tra sự kiện trước khi nạp danh mục),
    // nên state thường được dựng bằng importEvents sau khi danh mục đã có.
    const env = fresh(stateOf(version ? events : [], settings, version));
    if (!version) env.Cal.store.importEvents(events, "replace");
    assertEqual(env.Cal.store.allEvents().length, events.length, "dựng dữ liệu test");
    env.notified = [];
    env.writes = 0;
    env.Cal.store.subscribe(function (s, source) { env.notified.push(source); });
    const setItem = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) { if (k === "calendar.v1") env.writes++; return setItem.call(this, k, v); };
    return env;
  }
  function dates(Cal, id, from, to) {
    return Cal.store.eventsInRange(from || "2020-01-01", to || "2032-12-31").filter(function (e) { return (e.masterId || e.id) === id; }).map(function (e) { return e.date; });
  }
  function byId(Cal, id) { return Cal.store.allEvents().find(function (e) { return e.id === id; }); }
  function eq(actual, expected, msg) { assertEqual(JSON.stringify(actual), JSON.stringify(expected), msg); }
  function sig(Cal) { return Cal.sync.signature(Cal.store.getSyncPayload()); }
  function lifeSettings() {
    return {
      hiddenCategories: ["study"],
      customCategories: [{ id: "fam", name: "Gia đình", color: "#112233", custom: true }],
      habits: [{ id: "h1", title: "Đọc sách", icon: "flame", color: "#5fe3a1", createdAt: T0, updatedAt: T0 }, { id: "h2", title: "Chạy bộ", icon: "flame", color: "#5fe3a1", createdAt: T0, updatedAt: T0 }],
      habitLogs: { "2026-01-05": ["h1", "h2"], "2026-01-06": ["h1"] },
      tasks: [{ id: "t1", title: "Mua quà", durationMin: 30, categoryId: "fam", completed: false, scheduledEventId: "e2", createdAt: T0, updatedAt: T0 }],
      countdowns: [{ id: "c1", title: "Tết", targetDate: "2027-02-06", color: "#8b7bff", createdAt: T0, updatedAt: T0 }],
      focusMinutesByDate: { "2026-01-05": 50 }
    };
  }
  // Chạy thao tác khi bộ nhớ đầy: phải trả badValue, không đổi state, không notify.
  function expectRollback(env, run, isBad, msg) {
    const before = JSON.stringify(env.Cal.store.getState());
    const stored = env.data["calendar.v1"];
    env.notified.length = 0;
    env.localStorage.quotaExceeded = true;
    const out = run();
    env.localStorage.quotaExceeded = false;
    assert(isBad(out), msg + ": báo thất bại");
    assertEqual(JSON.stringify(env.Cal.store.getState()), before, msg + ": state giữ nguyên");
    assertEqual(env.data["calendar.v1"], stored, msg + ": localStorage giữ nguyên");
    assertEqual(env.notified.length, 0, msg + ": không notify");
  }
  function expectReadOnly(env, run, isBad, msg) {
    assert(env.Cal.store.isReadOnly(), "state schemaVersion 2 phải ở chế độ chỉ đọc");
    const before = JSON.stringify(env.Cal.store.getState());
    const keys = Object.keys(env.data).sort().join();
    assert(isBad(run()), msg + ": báo thất bại");
    assertEqual(env.Cal.store.lastSaveReason(), "readonly", msg + ": lý do");
    assertEqual(JSON.stringify(env.Cal.store.getState()), before, msg + ": state giữ nguyên");
    assertEqual(Object.keys(env.data).sort().join(), keys, msg + ": không ghi khóa nào");
    assertEqual(env.notified.length, 0, msg + ": không notify");
  }
  const isNull = function (x) { return x === null; };
  const isFalse = function (x) { return x === false; };

  // ==================== detachOccurrence ====================

  test("0C: detachOccurrence tách 1 buổi, giữ mọi trường, một lần ghi", function () {
    const env = boot([weekly({ taskId: "t9", completed: true, allDay: true, start: "00:00", end: "23:59", la: { x: 1 } })]);
    const { Cal } = env;
    const out = Cal.store.detachOccurrence("m", "2026-02-09", { title: "  Riêng  " });
    assert(out && out.id !== "m", "có id mới");
    eq([out.title, out.date, out.recurrence, out.taskId, out.completed, out.allDay, out.la.x], ["Riêng", "2026-02-09", null, "t9", true, true, 1], "trường được chép");
    assert(!("endDate" in out), "không tự sinh endDate");
    assert(out.createdAt > T0 && out.updatedAt > T0, "mốc thời gian mới");
    const m = byId(Cal, "m");
    eq(m.recurrence.exdates, ["2026-02-09"], "exdates");
    assert(m.updatedAt > T0, "master.updatedAt");
    eq([env.writes, env.notified.length], [1, 1], "một save, một notify");
    eq(Cal.store.eventsForDate("2026-02-09").map(function (e) { return e.id; }), [out.id], "ngày đó còn đúng bản tách");
    const env2 = fresh(env.data["calendar.v1"]);
    eq(env2.Cal.store.allEvents().length, 2, "nạp lại vẫn hợp lệ");
  });

  test("0C: detachOccurrence tịnh tiến endDate qua đêm và áp patch ngày", function () {
    const seed = weekly({ start: "22:00", end: "06:00", endDate: "2026-01-06" });
    let r = boot([seed]).Cal.store.detachOccurrence("m", "2026-02-09", {});
    eq([r.date, r.endDate], ["2026-02-09", "2026-02-10"], "theo buổi");
    r = boot([seed]).Cal.store.detachOccurrence("m", "2026-02-09", { date: "2026-02-28" });
    eq([r.date, r.endDate], ["2026-02-28", "2026-03-01"], "giữ độ dài ngày từ patch.date");
    r = boot([seed]).Cal.store.detachOccurrence("m", "2026-02-09", { date: "2026-02-11", endDate: "2026-02-13" });
    eq([r.date, r.endDate], ["2026-02-11", "2026-02-13"], "patch.endDate thắng");
    [null, "2026-02-09"].forEach(function (endDate) {
      r = boot([seed]).Cal.store.detachOccurrence("m", "2026-02-09", { date: "2026-02-09", endDate: endDate, start: "08:00", end: "09:00" });
      assert(r && !("endDate" in r), "endDate " + endDate + " → xóa");
    });
    const env = boot([seed]);
    assertEqual(env.Cal.store.detachOccurrence("m", "2026-02-09", { endDate: null }), null, "22:00–06:00 trong một ngày là không hợp lệ");
    assertEqual(env.writes, 0, "không ghi");
    r = boot([weekly({ allDay: true, start: "00:00", end: "23:59" })]).Cal.store.detachOccurrence("m", "2026-01-12", { allDay: false, start: "09:00", end: "10:00", taskId: null, categoryId: "study", completed: false, description: "x" });
    eq([("allDay" in r), r.start, r.categoryId, r.completed, r.description], [false, "09:00", "study", false, "x"], "bỏ allDay");
  });

  test("0C: detachOccurrence trả null khi không phải buổi thật", function () {
    const env = boot([weekly({}, { count: 3, exdates: ["2026-01-12"] }), ev({ id: "don" })]);
    const { Cal } = env;
    const before = JSON.stringify(Cal.store.getState());
    [["m", "2026-01-06"], ["m", "2026-01-12"], ["m", "2026-01-26"], ["m", "2025-12-29"], ["m", "bậy"], ["m", undefined], ["don", "2026-01-05"], ["khong-co", "2026-01-05"]].forEach(function (a) {
      assertEqual(Cal.store.detachOccurrence(a[0], a[1], {}), null, a.join(" "));
      assertEqual(Cal.store.splitSeries(a[0], a[1], {}), null, "split " + a.join(" "));
    });
    [{ title: " " }, { categoryId: "la" }, { date: "2026-02-30" }, { end: "08:00" }].forEach(function (p) {
      assertEqual(Cal.store.detachOccurrence("m", "2026-01-19", p), null, JSON.stringify(p));
      assertEqual(Cal.store.splitSeries("m", "2026-01-19", p), null, "split " + JSON.stringify(p));
    });
    assertEqual(JSON.stringify(Cal.store.getState()), before, "không đổi gì");
    eq([env.writes, env.notified.length], [0, 0], "không ghi, không notify");
    assert(Cal.store.detachOccurrence("m", "2026-01-19"), "thiếu patch vẫn chạy");
  });

  test("0C: detachOccurrence và splitSeries khi chỉ đọc hoặc đầy bộ nhớ", function () {
    ["detachOccurrence", "splitSeries"].forEach(function (fn) {
      const go = function (env, occ) { return function () { return env.Cal.store[fn]("m", occ, { title: "Mới" }); }; };
      const ro = boot([weekly()], {}, 2);
      expectReadOnly(ro, go(ro, "2026-01-12"), isNull, fn);
      const full = boot([weekly({}, { exdates: ["2026-01-19"], count: 8 })]);
      expectRollback(full, go(full, "2026-01-12"), isNull, fn);
      assertEqual(full.Cal.store.lastSaveReason(), "quota", fn + ": lý do");
      expectRollback(full, go(full, "2026-01-05"), isNull, fn + " buổi đầu");
      assert(go(full, "2026-01-12")(), fn + ": có chỗ trống thì chạy lại được");
    });
  });

  // ==================== splitSeries ====================

  test("0C: splitSeries chuỗi 10 buổi tách ở buổi 6 ra 5 + 5", function () {
    const env = boot([weekly({ taskId: "t9", la: 1 }, { count: 10 })]);
    const { Cal } = env;
    const all = dates(Cal, "m");
    const out = Cal.store.splitSeries("m", all[5], { title: "Sau" });
    eq([env.writes, env.notified.length], [1, 1], "một save, một notify");
    eq([out.before.id, out.before.recurrence.until, "count" in out.before.recurrence], ["m", "2026-02-08", false], "chuỗi cũ");
    eq([out.after.date, out.after.recurrence.count, out.after.title, out.after.taskId, out.after.la], ["2026-02-09", 5, "Sau", "t9", 1], "chuỗi mới");
    assert(out.after.id !== "m", "id mới");
    eq(dates(Cal, "m"), all.slice(0, 5), "5 buổi đầu");
    eq(dates(Cal, out.after.id), all.slice(5), "5 buổi sau");
  });

  test("0C: splitSeries chia exdates, buổi đã hủy không sống lại và vẫn tính vào count", function () {
    const rec = { count: 10, exdates: ["2026-01-12", "2026-02-23"] };
    // Form gửi lại nguyên quy tắc cũ kèm exdates rác: exdates phải lấy từ master, count coi như chưa đụng tới.
    [undefined, { freq: "weekly", interval: 1, count: 10, exdates: ["2026-03-02"] }].forEach(function (patchRec) {
      const { Cal } = boot([weekly({}, rec)]);
      const all = dates(Cal, "m");
      const out = Cal.store.splitSeries("m", "2026-02-09", patchRec ? { recurrence: patchRec } : {});
      eq([out.before.recurrence.exdates, out.after.recurrence.exdates, out.after.recurrence.count], [["2026-01-12"], ["2026-02-23"], 5], "chia exdates");
      eq(dates(Cal, "m").concat(dates(Cal, out.after.id)), all, "tổng các buổi không đổi");
    });
  });

  test("0C: splitSeries với patch.recurrence", function () {
    const go = function (rec, patch) { return boot([weekly({}, rec)]).Cal.store.splitSeries("m", "2026-02-09", patch); };
    assertEqual(go({ count: 10 }, { recurrence: { freq: "weekly", interval: 1, count: 3 } }).after.recurrence.count, 3, "count người dùng đổi thì dùng nguyên");
    let out = go({ count: 10 }, { recurrence: { freq: "daily", interval: 2, until: null } });
    eq([out.after.recurrence.freq, "count" in out.after.recurrence], ["daily", false], "bỏ count");
    out = go({ count: 10 }, { recurrence: null });
    eq([out.after.recurrence, out.after.date, out.before.recurrence.until], [null, "2026-02-09", "2026-02-08"], "phần sau thành sự kiện đơn");
    out = go({ until: "2026-03-30" }, {});
    eq([out.before.recurrence.until, out.after.recurrence.until], ["2026-02-08", "2026-03-30"], "until giữ như cũ");
    assertEqual(go({ until: "2026-03-30" }, { date: "2026-04-06" }), null, "dời quá until là không hợp lệ");
  });

  test("0C: splitSeries dời ngày thì exdates đi theo, trừ khi dùng byWeekdays; endDate qua đêm", function () {
    const night = { start: "22:00", end: "06:00", endDate: "2026-01-06" };
    let env = boot([weekly(night, { exdates: ["2026-01-12", "2026-02-16"] })]);
    let out = env.Cal.store.splitSeries("m", "2026-02-09", { date: "2026-02-11" });
    eq([out.after.date, out.after.endDate, out.after.recurrence.exdates], ["2026-02-11", "2026-02-12", ["2026-02-18"]], "dời 2 ngày");
    eq([out.before.date, out.before.endDate], ["2026-01-05", "2026-01-06"], "chuỗi cũ giữ endDate");
    env = boot([weekly({}, { byWeekdays: [1, 3], exdates: ["2026-02-16"] })]);
    out = env.Cal.store.splitSeries("m", "2026-02-09", { date: "2026-02-11" });
    eq([out.after.date, out.after.recurrence.exdates], ["2026-02-11", ["2026-02-16"]], "byWeekdays giữ nguyên exdates");
  });

  test("0C: splitSeries ở buổi đầu sửa thẳng chuỗi gốc", function () {
    let env = boot([weekly({}, { count: 10, exdates: ["2026-01-19"] })]);
    let out = env.Cal.store.splitSeries("m", "2026-01-05", { title: "Mới", recurrence: { freq: "weekly", interval: 1, count: 10 } });
    eq([out.before, out.after.id, out.after.title, out.after.createdAt, out.after.recurrence.count, out.after.recurrence.exdates], [null, "m", "Mới", T0, 10, ["2026-01-19"]], "giữ id và số buổi");
    assert(out.after.updatedAt > T0, "updatedAt mới");
    eq([env.Cal.store.allEvents().length, env.writes, env.notified.length], [1, 1, 1], "không thêm chuỗi");
    // Ngày gốc thứ Tư nhưng chỉ lặp thứ Hai: buổi thật đầu tiên là thứ Hai tuần sau.
    env = boot([weekly({ date: "2026-01-07" }, { byWeekdays: [1], count: 4 })]);
    const all = dates(env.Cal, "m");
    assertEqual(all[0], "2026-01-12", "buổi đầu");
    out = env.Cal.store.splitSeries("m", "2026-01-12", {});
    eq([out.before, dates(env.Cal, "m")], [null, all], "các buổi không đổi");
  });

  test("0C: splitSeries byWeekdays có count khi ngày gốc nằm giữa tuần", function () {
    const { Cal } = boot([weekly({ date: "2026-01-07" }, { byWeekdays: [1, 3, 5, 0], count: 11, interval: 2 })]);
    const all = dates(Cal, "m");
    assertEqual(all.length, 11, "đủ buổi");
    const out = Cal.store.splitSeries("m", all[4], {});
    assertEqual(out.after.recurrence.count, 7, "11 - 4");
    eq(dates(Cal, "m"), all.slice(0, 4), "phần trước");
    eq(dates(Cal, out.after.id), all.slice(4), "phần sau");
  });

  test("0C: tách ngẫu nhiên khớp với expandEventInRange", function () {
    let seed = 7;
    const rnd = function (n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const { Cal } = fresh(EMPTY);
    const add = function (iso, n) { return Cal.date.toISODate(Cal.date.addDays(Cal.date.parseISODate(iso), n)); };
    for (let i = 0; i < 150; i++) {
      const rec = { freq: ["daily", "weekly", "weekly", "monthly", "yearly"][rnd(5)], interval: 1 + rnd(3), count: 2 + rnd(12) };
      if (rec.freq === "weekly" && rnd(3)) rec.byWeekdays = [rnd(7), rnd(7), rnd(7)];
      const base = add("2023-12-25", rnd(400));
      Cal.store.importEvents([ev({ date: base, recurrence: rec })], "replace");
      const real = dates(Cal, "m", "2020-01-01", "2080-01-01");
      const label = JSON.stringify(rec) + " " + base;
      // Ngày bất kỳ: nhận khi và chỉ khi là buổi thật.
      const probe = add(base, rnd(60));
      const got = Cal.store.detachOccurrence("m", probe, {});
      assertEqual(got !== null, real.indexOf(probe) !== -1, label + " tại " + probe);
      Cal.store.importEvents([ev({ date: base, recurrence: rec })], "replace");
      const k = rnd(real.length);
      const out = Cal.store.splitSeries("m", real[k], {});
      assert(out, label + " tách ở " + real[k]);
      assertEqual(out.after.recurrence.count, rec.count - k, label + " count");
      eq(out.before ? dates(Cal, "m", "2020-01-01", "2080-01-01") : [], real.slice(0, k), label + " phần trước");
      // Tháng/năm bị kẹp ngày 29–31 thì chuỗi mới neo theo ngày đã kẹp, không so từng buổi được.
      if (Number(base.slice(8)) <= 28) eq(dates(Cal, out.after.id, "2020-01-01", "2080-01-01"), real.slice(k), label + " phần sau");
    }
  });

  // ==================== syncBase ====================

  test("0C: syncBase ghi, đọc, làm sạch, xóa", function () {
    const env = boot([]);
    const { Cal } = env;
    assertEqual(Cal.store.getSyncBase(), null, "chưa có");
    const raw = JSON.parse('{"uid":"u1","events":{"a":5,"__proto__":7,"constructor":8,"x":"9"},"habits":{"h":1},"tasks":[],"customCategories":{"c":"s1","d":2},"habitLogs":{"2026-01-05":["h","h",3],"bay":["h"],"2026-01-06":[]},"focusMinutesByDate":{"2026-01-05":25,"2026-01-06":"9"},"hiddenCategories":["work",1],"pending":"p","la":1}');
    assertEqual(Cal.store.setSyncBase(raw), true, "ghi được");
    const b = Cal.store.getSyncBase();
    assertEqual(b.uid, "u1", "uid");
    eq(Object.keys(b.events).sort(), ["__proto__", "a", "constructor"], "id lạ là khóa thường");
    assertEqual(b.events["__proto__"], 7, "giá trị của __proto__");
    assertEqual(b.habits["constructor"], undefined, "không dính prototype");
    eq([b.habits, b.tasks, b.countdowns, b.customCategories, b.habitLogs, b.focusMinutesByDate, b.hiddenCategories, b.pending, "la" in b], [{ h: 1 }, {}, {}, { c: "s1" }, { "2026-01-05": ["h"] }, { "2026-01-05": 25 }, ["work"], "p", false], "làm sạch");
    Cal.store.setSyncBase({ events: {} });
    const b2 = Cal.store.getSyncBase();
    eq([b2.uid, b2.hiddenCategories === undefined, b2.pending === undefined], [null, true, true], "trường thiếu");
    assertEqual(env.notified.length, 0, "không notify");
    for (let i = 0; i < 6; i++) Cal.store.backupState();
    assert(Cal.store.getSyncBase(), "dọn bản sao lưu không đụng mốc");
    assertEqual(Cal.store.setSyncBase(null), true, "xóa");
    eq([Cal.store.getSyncBase(), "calendar.v1.sync.base" in env.data], [null, false], "đã xóa khóa");
    ["{hong", "null", "[]", '"x"', "{}", '{"events":[]}'].forEach(function (s) {
      env.data["calendar.v1.sync.base"] = s;
      assertEqual(Cal.store.getSyncBase(), null, "hỏng: " + s);
    });
  });

  test("0C: syncBase khi đầy bộ nhớ thì bỏ mốc cũ, khi chỉ đọc thì không ghi", function () {
    const env = boot([]);
    env.Cal.store.setSyncBase({ events: { a: 1 } });
    env.localStorage.quotaExceeded = true;
    assertEqual(env.Cal.store.setSyncBase({ events: { a: 2 } }), false, "báo thất bại");
    assertEqual(env.Cal.store.getSyncBase(), null, "mốc cũ đã bị xóa");
    const ro = fresh({ "calendar.v1": stateOf([], {}, 2), "calendar.v1.sync.base": '{"uid":"u","events":{"a":1}}' });
    assertEqual(ro.Cal.store.getSyncBase().events.a, 1, "chỉ đọc vẫn đọc được");
    eq([ro.Cal.store.setSyncBase({ events: {} }), ro.Cal.store.setSyncBase(null), ro.Cal.store.getSyncBase().events.a], [false, false, 1], "không ghi, không xóa");
  });

  // ==================== importBackup ====================

  const BACKUP_EVENTS = [ev({ id: "e1" }), ev({ id: "e2", categoryId: "fam", taskId: "t1", completed: false }), weekly({ id: "e3", endDate: "2026-01-06", start: "22:00", end: "06:00" }, { exdates: ["2026-01-12"], count: 9 })];

  test("0C: xuất rồi importBackup replace trên máy trắng cho payload giống hệt", function () {
    const src = boot(BACKUP_EVENTS, Object.assign({ view: "week", theme: "light" }, lifeSettings()));
    const file = JSON.parse(src.Cal.store.exportJSON());
    const env = fresh(); // máy trắng: có 5 sự kiện mẫu
    const res = env.Cal.store.importBackup(file, { mode: "replace" });
    eq([res.events, res.habits, res.tasks, res.countdowns, res.categories, res.skipped, res.saved], [3, 2, 1, 1, 1, 0, true], "số đếm");
    assertEqual(sig(env.Cal), sig(src.Cal), "chữ ký giống hệt");
    assert(env.data[res.backupKey], "có bản sao lưu");
    eq([env.Cal.store.getSettings().view, env.Cal.store.getSettings().theme, env.Cal.store.isPristineSeed()], ["month", "dark", false], "không nạp trường riêng của máy");
    assertEqual(env.Cal.sync.signature(JSON.parse(env.data["calendar.v1"])), sig(src.Cal), "bản ghi xuống localStorage cũng giống");
    assertEqual(env.Cal.store.restoreBackup(res.backupKey), true, "khôi phục được bản sao lưu");
    assertEqual(env.Cal.store.allEvents().length, 5, "về dữ liệu cũ");
  });

  test("0C: importBackup merge gộp theo id, updatedAt và ngày", function () {
    const local = lifeSettings();
    local.habits[0] = Object.assign({}, local.habits[0], { title: "Máy mới hơn", updatedAt: T0 + 100 });
    local.habits.push(Object.assign({}, local.habits[1], { id: "h3" }));
    local.habitLogs = { "2026-01-05": ["h3"], "2026-01-07": ["h1"] };
    local.focusMinutesByDate = { "2026-01-05": 80, "2026-01-06": 5 };
    const env = boot([ev({ id: "e1", title: "Máy", updatedAt: T0 + 100 }), ev({ id: "rieng" })], local);
    const file = JSON.parse(stateOf(BACKUP_EVENTS, lifeSettings()));
    file.settings.hiddenCategories = ["work"];
    file.settings.habits[1].title = "Bằng giờ lấy file";
    file.settings.customCategories[0].name = "Nhà";
    const res = env.Cal.store.importBackup(file);
    const { Cal } = env;
    const s = Cal.store.getSettings();
    eq([res.events, res.habits, res.skipped, res.saved, env.writes, env.notified.length], [3, 1, 1, true, 1, 1], "số đếm, h1 cũ hơn nên bỏ qua");
    eq(Cal.store.allEvents().map(function (e) { return e.id + ":" + e.title; }), ["e1:Chuỗi", "rieng:Chuỗi", "e2:Chuỗi", "e3:Chuỗi"], "sự kiện: file thắng, giữ bản riêng");
    eq(s.habits.map(function (h) { return h.title; }), ["Máy mới hơn", "Bằng giờ lấy file", "Chạy bộ"], "thói quen");
    eq([s.habitLogs["2026-01-05"].slice().sort(), s.habitLogs["2026-01-06"], s.habitLogs["2026-01-07"]], [["h1", "h2", "h3"], ["h1"], ["h1"]], "nhật ký hợp lại");
    eq([s.focusMinutesByDate["2026-01-05"], s.focusMinutesByDate["2026-01-06"]], [80, 5], "phút tập trung lấy max");
    eq([s.hiddenCategories, s.customCategories.map(function (c) { return c.name; })], [["study"], ["Nhà"]], "ẩn/hiện giữ máy, danh mục lấy file");
  });

  test("0C: importBackup file cũ chỉ có events không xóa Life OS", function () {
    const old = [ev({ id: "cu" }), null, ev({ id: "hong", title: "" }), ev({ id: "cu", title: "Trùng", updatedAt: T0 + 1 })];
    [old, { events: old }].forEach(function (file) {
      const env = boot(BACKUP_EVENTS, lifeSettings());
      const res = env.Cal.store.importBackup(file, { mode: "replace" });
      eq([res.events, res.skipped, res.habits, res.saved], [1, 3, 0, true], "số đếm");
      eq(env.Cal.store.allEvents().map(function (e) { return e.title; }), ["Trùng"], "chỉ thay sự kiện");
      const want = lifeSettings(), got = env.Cal.store.getSettings();
      LIFE.forEach(function (k) { eq(got[k], want[k], k); });
    });
  });

  test("0C: importBackup từ chối file sai và khi chỉ đọc, đầy bộ nhớ", function () {
    const good = { events: [ev({ id: "moi" })], settings: lifeSettings() };
    const isBad = function (r) { return r.saved === false && r.events + r.habits + r.tasks + r.countdowns + r.categories + r.skipped === 0 && r.backupKey === null; };
    ["merge", "replace"].forEach(function (mode) {
      const env = boot(BACKUP_EVENTS, lifeSettings());
      const before = JSON.stringify(env.Cal.store.getState());
      [null, "x", {}, { events: {} }, { schemaVersion: 2, events: [] }].forEach(function (bad) {
        assert(isBad(env.Cal.store.importBackup(bad, { mode: mode })), mode + " " + JSON.stringify(bad));
      });
      assertEqual(JSON.stringify(env.Cal.store.getState()), before, "không đổi");
      expectRollback(env, function () { return env.Cal.store.importBackup(good, { mode: mode }); }, isBad, mode);
      const ro = boot([], {}, 2);
      expectReadOnly(ro, function () { return ro.Cal.store.importBackup(good, { mode: mode }); }, isBad, mode);
    });
    const env = boot(BACKUP_EVENTS, lifeSettings());
    const before = JSON.stringify(env.Cal.store.getState());
    assertEqual(env.Cal.store.importBackup({ events: [{ rac: 1 }] }, { mode: "replace" }).reason, "invalid", "toàn rác thì không thay thế");
    assertEqual(JSON.stringify(env.Cal.store.getState()), before, "dữ liệu còn nguyên");
    assert(!Object.keys(env.data).some(function (k) { return k.indexOf("calendar.v1.backup.") === 0; }), "không để lại bản sao lưu thừa");
  });

  test("0C: importBackup khi chỉ sao lưu hỏng: replace dừng, merge vẫn chạy", function () {
    ["replace", "merge"].forEach(function (mode) {
      const env = boot(BACKUP_EVENTS, lifeSettings());
      const setItem = env.localStorage.setItem;
      env.localStorage.setItem = function (k, v) { if (k.indexOf("calendar.v1.backup.") === 0) throw new Error("đầy"); return setItem.call(this, k, v); };
      const res = env.Cal.store.importBackup({ events: [ev({ id: "moi" })] }, { mode: mode });
      eq([res.saved, res.backupKey, env.Cal.store.allEvents().length], mode === "replace" ? [false, null, 3] : [true, null, 4], mode);
    });
  });

  // ==================== undoPoint ====================

  test("0C: undoPoint trả lại thói quen đã xóa kèm nhật ký, gọi lần hai trả false", function () {
    const env = boot(BACKUP_EVENTS, lifeSettings());
    const { Cal } = env;
    const undo = Cal.store.undoPoint();
    assertEqual(env.writes, 0, "tạo điểm không ghi");
    Cal.store.deleteHabit("h1");
    env.writes = 0; env.notified.length = 0;
    assertEqual(undo(), true, "hoàn tác được ngay, chưa cần microtask");
    eq([env.writes, env.notified], [1, [undefined]], "một save, một notify nguồn thường");
    const s = Cal.store.getSettings();
    eq(s.habits.map(function (h) { return h.id; }), ["h1", "h2"], "đúng chỗ cũ");
    assert(s.habits[0].updatedAt > T0 && s.habits[1].updatedAt === T0, "chỉ bản được trả lại có updatedAt mới");
    eq([s.habitLogs["2026-01-05"].slice().sort(), s.habitLogs["2026-01-06"]], [["h1", "h2"], ["h1"]], "nhật ký");
    assertEqual(undo(), false, "lần hai");
    assertEqual(env.writes, 1, "lần hai không ghi");
  });

  test("0C: undoPoint chỉ đảo phần chênh khi có applyRemoteState và sửa tay xen giữa", function () {
    const env = boot(BACKUP_EVENTS, lifeSettings());
    const { Cal } = env;
    const undo = Cal.store.undoPoint();
    Cal.store.deleteEvent("e2");
    return Promise.resolve().then(function () {}).then(function () {
      const remote = Cal.store.getSyncPayload();
      remote.events.push(ev({ id: "tu-xa" }));
      remote.events[0] = Object.assign({}, remote.events[0], { title: "Sửa từ xa", updatedAt: T0 + 5 });
      remote.settings.focusMinutesByDate = { "2026-01-05": 75 };
      assert(Cal.store.applyRemoteState(remote).applied, "áp từ xa");
      const mine = Cal.store.createEvent(ev({ title: "Thêm sau" }));
      assertEqual(undo(), true, "hoàn tác");
      assertEqual(byId(Cal, "e2").taskId, "t1", "sự kiện trở lại");
      assertEqual(Cal.store.getTasks()[0].scheduledEventId, "e2", "việc nối lại");
      eq([byId(Cal, "e1").title, byId(Cal, "e1").updatedAt], ["Sửa từ xa", T0 + 5], "bản từ xa giữ nguyên");
      assert(byId(Cal, "tu-xa") && byId(Cal, mine.id), "bản ghi thêm sau còn nguyên");
      assertEqual(Cal.store.getFocusMinutesByDate()["2026-01-05"], 75, "phút từ xa còn nguyên");
    });
  });

  test("0C: undoPoint đảo thêm, sửa, phút tập trung, tick thói quen và ẩn danh mục", function () {
    const env = boot(BACKUP_EVENTS, lifeSettings());
    const { Cal } = env;
    const before = Cal.store.getSyncPayload();
    const undo = Cal.store.undoPoint();
    Cal.store.createEvent(ev({ title: "Thừa" }));
    const edited = Cal.store.updateEvent("e1", { title: "Đổi" });
    Cal.store.logFocusMinutes("2026-01-05", 25);
    Cal.store.toggleHabitLog("h2", "2026-01-06");
    Cal.store.toggleHabitLog("h2", "2026-01-05");
    Cal.store.setHiddenCategories(["work"]);
    Cal.store.deleteCountdown("c1");
    return Promise.resolve().then(function () {}).then(function () {
      Cal.store.logFocusMinutes("2026-01-05", 10);
      assertEqual(undo(), true, "hoàn tác");
      assert(byId(Cal, "e1").updatedAt > edited.updatedAt, "updatedAt vượt bản đang có");
      const after = Cal.store.getSyncPayload();
      assertEqual(after.settings.focusMinutesByDate["2026-01-05"], 60, "chỉ trừ 25 phút của mình");
      after.settings.focusMinutesByDate["2026-01-05"] = 50;
      [before, after].forEach(function (p) { p.events.concat(p.settings.countdowns).forEach(function (x) { x.updatedAt = 0; }); });
      assertEqual(Cal.sync.signature(after), Cal.sync.signature(before), "phần còn lại như trước");
    });
  });

  test("0C: undoPoint với danh mục: xóa rồi trả lại; hoàn tác việc thêm không làm mồ côi sự kiện", function () {
    let env = boot(BACKUP_EVENTS, lifeSettings());
    let undo = env.Cal.store.undoPoint();
    env.Cal.store.deleteCategory("fam");
    assertEqual(byId(env.Cal, "e2").categoryId, "personal", "đã bị đổi");
    assertEqual(undo(), true, "hoàn tác");
    eq([byId(env.Cal, "e2").categoryId, env.Cal.store.getTasks()[0].categoryId, env.Cal.store.getCategories().length], ["fam", "fam", 4], "về như cũ");
    env = boot([], {});
    undo = env.Cal.store.undoPoint();
    const cat = env.Cal.store.addCategory({ name: "Tạm", color: "#abcdef" });
    return Promise.resolve().then(function () {}).then(function () {
      const e = env.Cal.store.createEvent(ev({ categoryId: cat.id }));
      assertEqual(undo(), true, "hoàn tác việc thêm");
      assertEqual(byId(env.Cal, e.id).categoryId, "personal", "sự kiện dùng danh mục đó về Cá nhân");
      assertEqual(fresh(env.data["calendar.v1"]).Cal.store.allEvents().length, 1, "nạp lại không mất");
    });
  });

  test("0C: undoPoint đảo được detachOccurrence và splitSeries", function () {
    ["detachOccurrence", "splitSeries"].forEach(function (fn) {
      const { Cal } = boot([weekly({}, { count: 10 })]);
      const all = dates(Cal, "m");
      const undo = Cal.store.undoPoint();
      assert(Cal.store[fn]("m", "2026-02-09", { title: "Mới" }), fn);
      assertEqual(undo(), true, "hoàn tác " + fn);
      eq([Cal.store.allEvents().length, dates(Cal, "m")], [1, all], fn + ": chuỗi như cũ");
    });
  });

  test("0C: undoPoint khi chỉ đọc, đầy bộ nhớ, hoặc không có gì để đảo", function () {
    const ro = boot([ev()], {}, 2);
    expectReadOnly(ro, ro.Cal.store.undoPoint(), isFalse, "undo");
    const env = boot([ev()]);
    assertEqual(env.Cal.store.undoPoint()(), false, "không có chênh lệch");
    assertEqual(env.writes, 0, "không ghi");
    const undo = env.Cal.store.undoPoint();
    env.Cal.store.deleteEvent("m");
    expectRollback(env, undo, isFalse, "undo");
    assertEqual(undo(), true, "có chỗ trống thì thử lại được");
    assertEqual(env.Cal.store.allEvents().length, 1, "đã trả lại");
  });

  // ==================== Cal.dialog ====================

  function dialogEnv() {
    const env = fresh(EMPTY);
    if (!env.Cal.dialog) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "..", "js", "dialog.js"), "utf8"), env.sandbox);
    const doc = env.document;
    env.listeners = {};
    doc.addEventListener = function (type, fn) { (env.listeners[type] = env.listeners[type] || []).push(fn); };
    doc.removeEventListener = function (type, fn) { env.listeners[type] = (env.listeners[type] || []).filter(function (f) { return f !== fn; }); };
    env.count = function () { return Object.keys(env.listeners).reduce(function (n, k) { return n + env.listeners[k].length; }, 0); };
    env.add = function (parent, tag) { const el = doc.createElement(tag || "button"); (parent || doc.body).appendChild(el); return el; };
    env.box = function (n, parent) {
      const box = env.add(parent, "div");
      box.btns = [];
      for (let i = 0; i < n; i++) box.btns.push(env.add(box));
      return box;
    };
    // Phím đi như DOM thật: document (capture) rồi tới phần tử và các cha của nó.
    env.tab = function (shift, viaDocument) {
      const e = { type: "keydown", key: "Tab", shiftKey: !!shift, prevented: 0, preventDefault: function () { this.prevented++; } };
      if (viaDocument !== false) (env.listeners.keydown || []).slice().forEach(function (fn) { fn(e); });
      const path = [];
      for (let el = doc.activeElement; el; el = el.parentNode) path.push(el);
      path.forEach(function (el) { ((el._listeners || {}).keydown || []).slice().forEach(function (fn) { fn(e); }); });
      return e;
    };
    env.focusIn = function (el) { el.focus(); (env.listeners.focusin || []).slice().forEach(function (fn) { fn({ type: "focusin", target: el }); }); };
    return env;
  }

  test("0C: dialog.trap quay vòng Tab, tính lại danh sách và bỏ phần tử không focus được", function () {
    [true, false].forEach(function (viaDocument) {
      const env = dialogEnv();
      const doc = env.document;
      const box = env.box(3);
      const release = env.Cal.dialog.trap(box);
      assertEqual(doc.activeElement, null, "không tự focus");
      box.btns[2].focus();
      assertEqual(env.tab(false, viaDocument).prevented, 1, "xử lý đúng một lần");
      assertEqual(doc.activeElement, box.btns[0], "cuối → đầu");
      assertEqual(env.tab(false, viaDocument).prevented, 0, "giữa hộp để trình duyệt lo");
      env.tab(true, viaDocument);
      assertEqual(doc.activeElement, box.btns[2], "đầu → cuối khi Shift");
      box.btns[2].disabled = true;
      const skip = env.add(box); skip.setAttribute("tabindex", "-1");
      const hidden = env.add(env.add(box, "div")); hidden.parentNode.classList.add("hidden");
      const late = env.add(box, "input");
      box.btns[0].focus();
      env.tab(true, viaDocument);
      assertEqual(doc.activeElement, late, "thấy phần tử mới, bỏ qua disabled, tabindex=-1, ẩn");
      release();
    });
  });

  test("0C: dialog.trap hộp rỗng giữ focus, focus lọt ra ngoài thì kéo về", function () {
    const env = dialogEnv();
    const doc = env.document;
    const outside = env.add();
    const empty = env.box(0);
    let release = env.Cal.dialog.trap(empty);
    empty.focus();
    assertEqual(env.tab().prevented, 1, "chặn Tab");
    assertEqual(doc.activeElement, empty, "ở lại hộp");
    release();
    assertEqual(empty.getAttribute("tabindex"), undefined, "gỡ tabindex tự thêm");
    const box = env.box(2);
    release = env.Cal.dialog.trap(box);
    env.focusIn(box.btns[1]);
    env.focusIn(outside);
    assertEqual(doc.activeElement, box.btns[1], "kéo về chỗ vừa đứng");
    outside.focus(); // vd bấm chuột lên nền: focus mất mà không có focusin
    env.tab();
    assertEqual(doc.activeElement, box.btns[0], "Tab từ ngoài vào phần tử đầu");
    release();
    env.focusIn(outside);
    assertEqual(doc.activeElement, outside, "gỡ bẫy rồi thì đi đâu cũng được");
  });

  test("0C: dialog stack: popover ngoài hộp dùng được, release trả focus và gỡ listener", function () {
    const env = dialogEnv();
    const doc = env.document;
    const { trap, isOpen } = env.Cal.dialog;
    const opener = env.add();
    opener.focus();
    assertEqual(isOpen(), false, "chưa mở");
    const modal = env.box(2), pop = env.box(2);
    const closeModal = trap(modal);
    env.focusIn(modal.btns[1]);
    const closePop = trap(pop);
    eq([isOpen(), env.count()], [true, 2], "một bộ listener dùng chung");
    env.focusIn(pop.btns[1]);
    assertEqual(doc.activeElement, pop.btns[1], "modal không giật focus khỏi popover");
    env.tab();
    assertEqual(doc.activeElement, pop.btns[0], "Tab quay trong popover");
    closePop();
    eq([doc.activeElement === modal.btns[1], isOpen()], [true, true], "về nút mở popover");
    closeModal();
    eq([doc.activeElement === opener, isOpen(), env.count()], [true, false, 0], "về nút mở modal, sạch listener");
    modal.btns[0].focus();
    closeModal(); closePop();
    eq([doc.activeElement === modal.btns[0], env.count()], [true, 0], "release lần hai không làm gì");
  });

  test("0C: dialog release sai thứ tự, không trả focus, phần tử cũ đã mất", function () {
    const env = dialogEnv();
    const doc = env.document;
    const { trap, isOpen } = env.Cal.dialog;
    const opener = env.add();
    opener.focus();
    const a = env.box(1), b = env.box(1);
    const closeA = trap(a);
    a.btns[0].focus();
    const closeB = trap(b);
    b.btns[0].focus();
    closeA(); a.remove();
    eq([doc.activeElement === b.btns[0], isOpen()], [true, true], "gỡ hộp dưới không giật focus");
    env.focusIn(opener);
    assertEqual(doc.activeElement, b.btns[0], "hộp trên vẫn giữ focus");
    closeB();
    eq([doc.activeElement === opener, isOpen(), env.count()], [true, false, 0], "trả về nơi hộp dưới định trả");

    let close = trap(a);
    b.btns[0].focus();
    close({ restoreFocus: false });
    assertEqual(doc.activeElement, b.btns[0], "restoreFocus: false");
    opener.focus();
    close = trap(b);
    b.btns[0].focus();
    opener.remove();
    close();
    assertEqual(doc.activeElement, b.btns[0], "phần tử cũ không còn trong trang");
    trap(null)();
    eq([isOpen(), env.count()], [false, 0], "trap(null) vô hại");
  });

  test("0C: dialog hộp bị gỡ khỏi trang mà quên release không khóa bàn phím", function () {
    const env = dialogEnv();
    const box = env.box(1), outside = env.add();
    box.isConnected = true;
    env.Cal.dialog.trap(box);
    box.isConnected = false;
    env.focusIn(outside);
    eq([env.document.activeElement === outside, env.tab().prevented, env.Cal.dialog.isOpen()], [true, 0, false], "coi như đã đóng");
  });
};
