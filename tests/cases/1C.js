// 1C: store an toàn. Mất sự kiện khi tải lại, bản ghi app chưa hiểu, giới hạn dữ liệu nhập, Xuất/Nhập, đổi view khi không lưu được, sao lưu khi đầy, key AI.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, freshTabs, fakeDate, createCloud, syncDevice, startApp, EMPTY } = t;
  const T0 = 1700000000000;
  const DAY = 86400000;
  const FAM = { id: "fam", name: "Gia đình", color: "#112233", custom: true };

  function ev(over) {
    return Object.assign({ id: "e1", title: "Họp", date: "2026-03-02", start: "09:00", end: "10:00", categoryId: "work", description: "", createdAt: T0, updatedAt: T0 }, over);
  }
  // Bản ghi của một phiên bản app tương lai: khóa lạ có mảng, freq chưa biết, tiêu đề dài, thiếu description.
  function odd(over) {
    return Object.assign({ zeta: { a: [1, { b: [2] }] }, id: "la", title: "Giỗ " + "x".repeat(200), date: "2026-03-05", recurrence: { freq: "lunar", interval: 1 }, taskId: null, updatedAt: T0 }, over);
  }
  function raw(events, settings, extra) { return JSON.stringify(Object.assign({ schemaVersion: 1, events: events, settings: settings || {} }, extra)); }
  function ids(env) { return env.Cal.store.allEvents().map(function (e) { return e.id; }).sort().join(); }
  function payloadIds(env) { return env.Cal.store.getSyncPayload().events.map(function (e) { return e.id; }).sort().join(); }
  function find(env, id) { return env.Cal.store.getSyncPayload().events.find(function (e) { return e.id === id; }); }
  function eq(a, b, msg) { assertEqual(JSON.stringify(a), JSON.stringify(b), msg); }
  function sig(env) { return env.Cal.sync.signature(env.Cal.store.getSyncPayload()); }
  function backups(env) { return Object.keys(env.data).filter(function (k) { return k.indexOf("calendar.v1.backup.") === 0; }).sort(); }
  function noErrors(env) { assertEqual(env.document._listenerErrors.map(String).join(), "", "không có lỗi trong listener"); }
  function reboot(env) { return fresh(undefined, { data: env.data }); }
  function lifeSettings() {
    return {
      hiddenCategories: ["study"], customCategories: [FAM],
      habits: [{ id: "h1", title: "Đọc", icon: "flame", color: "#5fe3a1", createdAt: T0, updatedAt: T0 }],
      habitLogs: { "2026-03-01": ["h1"] },
      tasks: [{ id: "t1", title: "Quà", durationMin: 30, categoryId: "fam", completed: false, scheduledEventId: null, createdAt: T0, updatedAt: T0 }],
      countdowns: [{ id: "c1", title: "Lễ", targetDate: "2026-04-30", color: "#8b7bff", createdAt: T0, updatedAt: T0 }],
      focusMinutesByDate: { "2026-03-01": 50 }
    };
  }

  // ==================== 1. Sự kiện thuộc danh mục tùy chỉnh ====================

  test("1C: tải lại trang giữ sự kiện thuộc danh mục tùy chỉnh", function () {
    const env = fresh(EMPTY);
    const cat = env.Cal.store.addCategory({ name: "Gia đình", color: "#ff8800" });
    const e = env.Cal.store.createEvent(ev({ categoryId: cat.id }));
    const again = reboot(env);
    assertEqual(ids(again), e.id, "sự kiện còn");
    assertEqual(again.Cal.store.getBanner(), null, "không banner");
    assertEqual(backups(again).length, 0, "không sao lưu thừa");
    again.Cal.store.addTask({ title: "ghi lại" });
    assertEqual(ids(reboot(again)), e.id, "còn sau lần ghi kế tiếp");
  });

  test("1C: tab khác reload() dùng danh mục trong file, không dùng danh mục cũ trong RAM", function () {
    const tabs = freshTabs(2, EMPTY);
    const [a, b] = tabs.tabs;
    const cat = a.Cal.store.addCategory({ name: "Gia đình", color: "#ff8800" });
    const e = a.Cal.store.createEvent(ev({ categoryId: cat.id }));
    tabs.deliver();
    assertEqual(ids(b), e.id, "tab 2 thấy sự kiện");
    a.Cal.store.deleteCategory(cat.id);
    tabs.deliver();
    assertEqual(b.Cal.store.allEvents()[0].categoryId, "personal", "danh mục đã xóa");
    // File bên ngoài thiếu danh mục mà RAM còn: phải cất riêng chứ không coi là hợp lệ.
    b.data["calendar.v1"] = raw([ev({ categoryId: "fam" })], { customCategories: [FAM] });
    b.Cal.store.reload();
    b.data["calendar.v1"] = raw([ev({ categoryId: "fam" })], {});
    b.Cal.store.reload();
    assertEqual(ids(b) + "|" + payloadIds(b), "|e1", "không hiện, vẫn giữ");
  });

  test("1C: schemaVersion cũ, thiếu, hoặc mới hơn đều giữ sự kiện thuộc danh mục tùy chỉnh", function () {
    [0, undefined, 1, 99].forEach(function (v) {
      const env = fresh(JSON.stringify({ schemaVersion: v, events: [ev({ categoryId: "fam" })], settings: { customCategories: [FAM] } }));
      assertEqual(ids(env), "e1", "schemaVersion " + v);
      assertEqual(env.Cal.store.isReadOnly(), v === 99, "chỉ đọc");
      const m = fresh(EMPTY).Cal.store.migrate({ schemaVersion: v === 99 ? 0 : v, events: [ev({ categoryId: "fam" })], settings: { customCategories: [FAM] } });
      assertEqual(m.events.length, 1, "migrate() " + v);
    });
  });

  test("1C: backup, đám mây và importBackup đều nạp danh mục trước sự kiện", function () {
    const src = fresh(raw([ev({ categoryId: "fam" })], { customCategories: [FAM] }));
    const key = src.Cal.store.backupState();
    src.Cal.store.deleteCategory("fam");
    assertEqual(src.Cal.store.restoreBackup(key), true, "khôi phục");
    assertEqual(src.Cal.store.allEvents()[0].categoryId, "fam", "danh mục về");
    const remote = fresh(EMPTY);
    assertEqual(remote.Cal.store.applyRemoteState(src.Cal.store.getSyncPayload()).applied, true, "áp");
    assertEqual(ids(remote), "e1", "từ đám mây");
    const file = fresh(EMPTY);
    file.Cal.store.importBackup(JSON.parse(src.Cal.store.exportJSON()));
    assertEqual(ids(file), "e1", "từ file");
  });

  // ==================== 2. Bản ghi chưa hiểu được ====================

  test("1C: bản ghi lạ được cất nguyên bản, không hiện, có trong payload, file, sao lưu, sau tải lại", function () {
    const rec = odd();
    const env = fresh(EMPTY);
    const r = env.Cal.store.applyRemoteState({ schemaVersion: 1, events: [ev(), rec, null, 5, { id: "x" }, { id: "y", title: "  " }, { title: "không id" }], settings: {} });
    eq([r.applied, r.skipped], [true, 5], "chỉ đếm rác");
    assertEqual(ids(env), "e1", "không hiện");
    assertEqual(env.Cal.store.eventsInRange("2026-01-01", "2027-12-31").length, 1, "không hiện trong khoảng");
    eq(find(env, "la"), rec, "payload nguyên từng byte");
    assertEqual(env.Cal.store.getSyncPayloadSize().bytes, env.Cal.sync.utf8Length(JSON.stringify(env.Cal.store.getSyncPayload())), "kích thước tính đủ");
    assertEqual(Object.keys(env.Cal.store.getSyncPayload()).sort().join(), "events,schemaVersion,settings", "không thêm khóa cấp cao");
    const again = reboot(env);
    eq([find(again, "la"), again.Cal.store.getBanner()], [rec, null], "còn sau tải lại, không banner");
    assert(again.Cal.store.exportJSON().indexOf('"lunar"') !== -1, "có trong file xuất");
    const key = again.Cal.store.backupState();
    again.Cal.store.applyRemoteState({ events: [], settings: {} });
    assertEqual(payloadIds(again), "", "bản đám mây rỗng thay hết");
    again.Cal.store.restoreBackup(key);
    eq(find(again, "la"), rec, "khôi phục nguyên bản");
  });

  test("1C: bản ghi lạ sống qua rollback, sửa sự kiện khác, xóa danh mục, dọn dữ liệu, hoàn tác", function () {
    const rec = odd();
    const env = fresh(raw([ev({ date: "2020-01-01" }), rec], { customCategories: [FAM] }));
    const S = env.Cal.store;
    eq(find(env, "la"), rec, "load cất riêng");
    assert(String(S.getBanner()).indexOf("Đã bỏ") === -1, "không nói là đã bỏ");
    assertEqual(backups(env).length, 0, "không mất gì nên không cần sao lưu");
    env.localStorage.quotaExceeded = true;
    assertEqual(S.updateEvent("e1", { title: "Đổi" }), null, "đầy bộ nhớ");
    env.localStorage.quotaExceeded = false;
    eq(find(env, "la"), rec, "sau rollback");
    const undo = S.undoPoint();
    S.updateEvent("e1", { title: "Đổi" });
    S.deleteCategory("fam");
    undo();
    const plan = S.previewPurgeBefore("2026-12-31");
    assertEqual(plan.bytesAfter, env.Cal.sync.utf8Length(JSON.stringify(Object.assign(S.getSyncPayload(), { events: [rec] }))), "ước tính dọn dẹp tính cả bản ghi lạ");
    assertEqual(S.purgeBefore("2026-12-31").removedEvents, 1, "chỉ dọn sự kiện hiểu được");
    eq(find(reboot(env), "la"), rec, "vẫn nguyên bản");
  });

  test("1C: đám mây chỉ gồm bản ghi lạ vẫn được nhận; toàn rác thì từ chối", function () {
    const env = fresh(raw([ev()]));
    assertEqual(env.Cal.store.applyRemoteState({ events: [{ id: "bad", title: "" }, null] }).reason, "invalid", "toàn rác");
    assertEqual(ids(env), "e1", "giữ nguyên");
    assertEqual(env.Cal.store.applyRemoteState({ events: [odd()] }).applied, true, "bản ghi lạ");
    assertEqual(ids(env) + "|" + payloadIds(env), "|la", "đã thay");
  });

  test("1C: danh mục xuất hiện thì bản ghi lạ trở lại thành sự kiện thường", function () {
    const env = fresh(EMPTY);
    env.Cal.store.applyRemoteState({ events: [ev({ categoryId: "fam" })], settings: {} });
    assertEqual(ids(env) + "|" + payloadIds(env), "|e1", "chưa có danh mục");
    const data = JSON.parse(env.data["calendar.v1"]);
    data.settings.customCategories = [FAM];
    assertEqual(ids(fresh(JSON.stringify(data))), "e1", "tải lại với danh mục");
    const merged = env.Cal.store.importBackup({ events: [], settings: { customCategories: [FAM] } }, { mode: "merge" });
    assertEqual(merged.saved, true, "nhập danh mục");
    assertEqual(ids(env) + "|" + payloadIds(env), "e1|e1", "hiện lại, một bản");
  });

  test("1C: trùng id giữa hai nhóm: bản updatedAt mới hơn thắng, chỉ một bản tồn tại", function () {
    const cases = [[ev({ id: "k", updatedAt: T0 + 5 }), odd({ id: "k" }), "k|k"], [ev({ id: "k" }), odd({ id: "k", updatedAt: T0 + 5 }), "|k"]];
    cases.forEach(function (c, i) {
      [[c[0], c[1]], [c[1], c[0]]].forEach(function (list) {
        const cloud = fresh(EMPTY);
        cloud.Cal.store.applyRemoteState({ events: list });
        assertEqual(ids(cloud) + "|" + payloadIds(cloud), c[2], "đám mây " + i);
        const disk = fresh(raw(list));
        assertEqual(ids(disk) + "|" + payloadIds(disk), c[2], "load " + i);
        const file = fresh(raw([list[0]]));
        file.Cal.store.importBackup({ events: [list[1]] }, { mode: "merge" });
        assertEqual(ids(file) + "|" + payloadIds(file), c[2], "nhập file " + i);
      });
    });
  });

  test("1C: bản ghi lạ còn trên cloud sau khi sửa một sự kiện khác", async function () {
    const user = { uid: "u1", displayName: "An", email: "a@x.test", photoURL: "" };
    const cloud = createCloud();
    const rec = odd();
    cloud.put("u1", { schemaVersion: 1, events: [ev(), rec], settings: { hiddenCategories: [] } });
    const d = syncDevice(cloud, EMPTY);
    d.login(user);
    await cloud.settle();
    assertEqual(ids(d), "e1", "chỉ hiện bản hiểu được");
    d.Cal.store.updateEvent("e1", { title: "Đã sửa" });
    d.clock.advance(1000);
    await cloud.settle();
    const events = cloud.get("u1").events;
    assertEqual(events.find(function (e) { return e.id === "e1"; }).title, "Đã sửa", "bản sửa đã lên");
    eq(events.find(function (e) { return e.id === "la"; }), rec, "bản ghi lạ nguyên vẹn trên cloud");
  });

  test("1C: mảng lồng mảng và tên khóa Firestore cấm bị coi là rác", function () {
    const env = fresh(EMPTY);
    const bad = [odd({ id: "a", zeta: [[1]] }), odd({ id: "b", zeta: { "": 1 } }), odd({ id: "c", zeta: { __x__: 1 } })];
    const r = env.Cal.store.importBackup({ events: [ev()].concat(bad) }, { mode: "merge" });
    eq([r.events, r.skipped, payloadIds(env)], [1, 3, "e1"], "không cất");
  });

  // ==================== 3. Giới hạn dữ liệu nhập ====================

  test("1C: khóa lạ trên sự kiện hợp lệ chỉ nhận giá trị đơn, tổng tối đa 1 KB", function () {
    const input = ev({ mau: "đỏ", so: 5, co: true, rong: null, mang: [[1]], obj: { a: 1 }, to: "đ".repeat(600), nho: "ok", allDay: [[1]], recurrence: { freq: "daily", interval: 1, calendar: "solar", x: [[1]] } });
    const run = {
      applyRemoteState: function (S) { S.applyRemoteState({ events: [input] }); },
      importEvents: function (S) { S.importEvents([input], "merge"); },
      importBackup: function (S) { S.importBackup([input]); }
    };
    Object.keys(run).forEach(function (name) {
      const env = fresh(EMPTY);
      run[name](env.Cal.store);
      const e = env.Cal.store.allEvents()[0];
      eq([e.mau, e.so, e.co, e.rong, e.nho, e.recurrence.calendar], ["đỏ", 5, true, null, "ok", "solar"], name + ": giữ giá trị đơn");
      // importEvents (app không còn gọi) vẫn nhận object nhỏ Firestore lưu được: test 0C dựa vào đó.
      ["mang", "to", "allDay"].concat(name === "importEvents" ? [] : "obj").forEach(function (k) { assert(!(k in e), name + ": bỏ " + k); });
      assert(!("x" in e.recurrence), name + ": bỏ khóa lạ trong recurrence");
      const before = sig(env);
      run[name](env.Cal.store);
      assertEqual(sig(env), before, name + ": áp lại cho cùng kết quả");
    });
  });

  test("1C: updatedAt và createdAt quá 24 giờ tương lai bị kẹp về hiện tại, áp lại vẫn cùng kết quả", function () {
    const now = 1800000000000;
    const D = fakeDate(now);
    const far = now + 400 * DAY;
    const env = fresh(EMPTY, { Date: D });
    const s = lifeSettings();
    [s.habits, s.tasks, s.countdowns].forEach(function (l) { l[0].updatedAt = far; });
    const remote = { schemaVersion: 1, events: [ev({ updatedAt: far, createdAt: far }), ev({ id: "gan", updatedAt: now + DAY - 1 })], settings: s };
    env.Cal.store.applyRemoteState(remote);
    const byId = function (id) { return env.Cal.store.allEvents().find(function (e) { return e.id === id; }); };
    eq([byId("e1").updatedAt, byId("e1").createdAt, byId("gan").updatedAt], [now, now, now + DAY - 1], "sự kiện");
    const st = env.Cal.store.getSettings();
    eq([st.habits[0].updatedAt, st.tasks[0].updatedAt, st.countdowns[0].updatedAt], [now, now, now], "Life OS");
    const first = sig(env);
    D.tick(90000);
    env.Cal.store.applyRemoteState(remote);
    assertEqual(sig(env), first, "nhận lại cùng bản đám mây không sinh thay đổi mới");
    env.Cal.store.applyRemoteState(env.Cal.store.getSyncPayload());
    assertEqual(sig(env), first, "áp lên chính kết quả");
    const imp = fresh(EMPTY, { Date: D });
    imp.Cal.store.importEvents([ev({ updatedAt: far })], "merge");
    assertEqual(imp.Cal.store.allEvents()[0].updatedAt, now + 90000, "importEvents");
  });

  // ==================== 4. Xuất, nhập ====================

  function choose(env, data) {
    const text = typeof data === "string" ? data : JSON.stringify(data);
    const input = env.document.getElementById("btn-import");
    input.files = [{ name: "f.json", size: text.length, text: text }];
    let info = null;
    const open = env.Cal.modal.openImport;
    env.Cal.modal.openImport = function (i) { info = i; return open(i); };
    input.dispatchEvent({ type: "change" });
    env.Cal.modal.openImport = open;
    noErrors(env);
    return info;
  }
  function press(env, prefix) {
    const btn = env.document.getElementById("modal-root").querySelectorAll("button").find(function (b) { return b.textContent.indexOf(prefix) === 0; });
    assert(btn, "có nút " + prefix);
    btn.dispatchEvent({ type: "click" });
    noErrors(env);
    return env.toasts[env.toasts.length - 1];
  }

  test("1C: xuất rồi nhập trên máy trắng giống hệt, kể cả bản ghi lạ; toast Xuất nói rõ toàn bộ", function () {
    ["Gộp", "Thay thế"].forEach(function (button) {
      const src = startApp(fresh(raw([ev({ categoryId: "fam", mau: "đỏ" }), odd()], lifeSettings())));
      const create = src.document.createElement;
      src.document.createElement = function (tag) { const el = create.call(this, tag); if (tag === "a") el.click = function () {}; return el; }; // DOM giả không có a.click()
      src.document.getElementById("btn-export").dispatchEvent({ type: "click" });
      const msg = src.toasts[src.toasts.length - 1].msg;
      assert(msg.indexOf("toàn bộ") !== -1 && msg.indexOf("1 thói quen") !== -1, "toast Xuất: " + msg);
      const dst = startApp(fresh(EMPTY));
      choose(dst, src.exported[0]);
      press(dst, button);
      if (button === "Gộp") dst.Cal.store.setHiddenCategories(["study"]); // Gộp giữ lựa chọn ẩn/hiện của máy
      assertEqual(sig(dst), sig(src), button + ": chữ ký giống hệt");
      noErrors(src);
    });
  });

  test("1C: thống kê trước khi nhập tính đúng danh mục trong file, extras theo loại dữ liệu", function () {
    const env = startApp(fresh(EMPTY));
    let info = choose(env, { events: [ev({ categoryId: "fam" }), ev({ categoryId: "fam", title: "trùng" }), null, ev({ id: "r", title: "" }), odd()], settings: lifeSettings() });
    eq([info.total, info.valid, info.invalid, info.duplicates], [5, 2, 2, 1], "số đếm");
    assertEqual(info.extras.indexOf("Kèm 1 danh mục, 1 thói quen, 1 việc, 1 đếm ngược"), 0, info.extras);
    info = choose(env, { events: [ev()], settings: { habits: lifeSettings().habits, tasks: [] } });
    assertEqual(info.extras, "Kèm 1 thói quen", "bỏ mục bằng 0");
    [[ev()], { events: [ev()] }].forEach(function (old) {
      info = choose(env, old);
      eq([info.valid, info.extras], [1, ""], "file cũ");
    });
    press(env, "Gộp");
    assertEqual(ids(env), "e1", "file cũ nhập được");
  });

  test("1C: file chỉ có Life OS vẫn gộp được", function () {
    const env = startApp(fresh(raw([ev({ id: "cu" })])));
    choose(env, { events: [], settings: lifeSettings() });
    press(env, "Gộp");
    eq([ids(env), env.Cal.store.getHabits().length, env.Cal.store.getTasks()[0].categoryId], ["cu", 1, "fam"], "đủ dữ liệu, sự kiện cũ còn");
  });

  test("1C: hoàn tác Gộp và Thay thế trả lại đủ mọi loại dữ liệu", function () {
    ["Gộp", "Thay thế"].forEach(function (button) {
      const env = startApp(fresh(raw([ev({ categoryId: "fam" }), odd({ id: "la1" })], lifeSettings())));
      const strip = function (p) {
        const out = JSON.parse(JSON.stringify(p));
        out.events.concat(out.settings.habits, out.settings.tasks, out.settings.countdowns).forEach(function (x) { delete x.updatedAt; });
        return env.Cal.sync.signature(out);
      };
      const before = env.Cal.store.getSyncPayload();
      const file = { events: [ev({ title: "Đè", updatedAt: T0 + 9 }), ev({ id: "moi" }), odd({ id: "la2" })], settings: lifeSettings() };
      file.settings.hiddenCategories = [];
      file.settings.customCategories = [{ id: "c9", name: "Khác", color: "#445566" }];
      file.settings.habits = [{ id: "h9", title: "Chạy", updatedAt: T0 }];
      file.settings.habitLogs = { "2026-03-01": ["h9"] };
      file.settings.tasks = [{ id: "t9", title: "Việc", updatedAt: T0 }];
      file.settings.countdowns = [{ id: "c1", title: "Đổi tên", targetDate: "2026-05-01", updatedAt: T0 + 9 }];
      file.settings.focusMinutesByDate = { "2026-03-01": 70, "2026-03-02": 5 };
      choose(env, file);
      const toast = press(env, button);
      assert(strip(env.Cal.store.getSyncPayload()) !== strip(before), "đã đổi");
      assertEqual(toast.o.actionLabel, "Hoàn tác", button + ": có nút Hoàn tác");
      toast.o.onAction();
      assertEqual(strip(env.Cal.store.getSyncPayload()), strip(before), button + ": về như cũ");
      assertEqual(strip(reboot(env).Cal.store.getSyncPayload()), strip(before), button + ": đã lưu");
    });
  });

  test("1C: mỗi nguyên nhân nhập thất bại có thông báo riêng", function () {
    const good = { events: [ev({ id: "moi" })] };
    const seen = {};
    let env = startApp(fresh(raw([ev()])));
    assertEqual(choose(env, { schemaVersion: 2, events: [ev()] }), null, "không mở hộp Nhập");
    seen.too_new = env.toasts.pop().msg;
    env = startApp(fresh(raw([], {}, { schemaVersion: 99 })));
    assertEqual(choose(env, good), null, "không mở hộp Nhập");
    seen.readonly = env.toasts.pop().msg;
    ["backup", "quota", "invalid"].forEach(function (reason) {
      env = startApp(fresh(raw([ev()])));
      choose(env, good);
      env.Cal.store.importBackup = function () { return { saved: false, reason: reason }; };
      seen[reason] = press(env, "Thay thế").msg;
    });
    const texts = Object.keys(seen).map(function (k) { return seen[k]; });
    assert(texts.every(function (m) { return typeof m === "string" && m.length > 10; }), "đều có chữ");
    assertEqual(new Set(texts).size, 5, "khác nhau: " + texts.join(" / "));
    env = startApp(fresh(raw([ev()])));
    choose(env, good);
    env.localStorage.quotaExceeded = true;
    const real = press(env, "Gộp");
    eq([real.o.type, real.msg, ids(env)], ["error", seen.quota, "e1"], "đầy bộ nhớ thật");
  });

  // ==================== 5. Đổi view khi không lưu được ====================

  function appWithButtons(env) {
    ["month", "week"].forEach(function (v) {
      const b = env.document.createElement("button");
      b.className = "view-switch"; b.dataset.view = v; // DOM giả chỉ so khớp trên chính phần tử
      env.document.body.appendChild(b);
    });
    startApp(env);
    env.title = function () { return env.document.getElementById("period-title").textContent; };
    env.click = function (v) {
      const el = v === "month" || v === "week" ? env.document.body.querySelectorAll("button").find(function (b) { return b.dataset.view === v; }) : env.document.getElementById(v);
      el.dispatchEvent({ type: "click" });
      noErrors(env);
    };
    return env;
  }

  test("1C: bấm Tuần thì lịch thành Tuần, kể cả khi chỉ đọc hoặc bộ nhớ đầy", function () {
    [true, false].forEach(function (ro) {
      const env = appWithButtons(fresh(raw([ev()], {}, { schemaVersion: ro ? 99 : 1 })));
      if (!ro) env.localStorage.quotaExceeded = true;
      const stored = env.data["calendar.v1"];
      const month = env.title();
      env.click("week");
      const week = env.title();
      assert(week !== month, "tiêu đề đổi: " + week);
      const btn = env.document.body.querySelectorAll("button").find(function (b) { return b.dataset.view === "week"; });
      assert(btn.classList.contains("active"), "nút Tuần sáng");
      eq([env.Cal.store.saveError(), env.Cal.store.lastSaveReason()], [true, ro ? "readonly" : "quota"], "vẫn báo không lưu được");
      env.click("btn-theme");
      env.click("btn-sidebar");
      env.click("btn-lunar-toggle");
      assertEqual(env.document.documentElement.dataset.theme, "light", "theme đổi");
      assert(env.document.getElementById("sidebar").classList.contains("collapsed"), "sidebar thu gọn");
      assertEqual(env.document.getElementById("btn-lunar-toggle").getAttribute("aria-pressed"), "false", "lịch âm tắt");
      assertEqual(env.title(), week, "vẫn là Tuần");
      assertEqual(env.data["calendar.v1"], stored, "không ghi gì");
      env.click("month");
      assertEqual(env.title(), month, "về Tháng được");
    });
  });

  test("1C: trường đồng bộ vẫn bị từ chối khi đầy; hết đầy thì lựa chọn của phiên được lưu", function () {
    const env = appWithButtons(fresh(raw([ev()])));
    env.localStorage.quotaExceeded = true;
    const cb = env.document.getElementById("category-filters").querySelectorAll("input")[0];
    cb.checked = false;
    cb.dispatchEvent({ type: "change" });
    noErrors(env);
    assertEqual(env.Cal.store.getSettings().hiddenCategories.length, 0, "không đổi dữ liệu đồng bộ");
    assertEqual(env.document.getElementById("category-filters").querySelectorAll("input")[0].checked, true, "ô tick trở lại");
    env.click("week");
    const week = env.title();
    env.localStorage.quotaExceeded = false;
    env.Cal.store.updateEvent("e1", { title: "Sửa" });
    assertEqual(env.title(), week, "lưu việc khác không làm mất view");
    env.click("btn-theme");
    const s = JSON.parse(env.data["calendar.v1"]).settings;
    eq([s.view, s.theme], ["week", "light"], "đã lưu cả hai");
    env.Cal.store.setSettings({ view: "month" });
    assert(env.title() !== week, "thay đổi đã lưu ở nơi khác có hiệu lực");
  });

  // ==================== 6. Sao lưu và dọn dữ liệu ====================

  test("1C: purgeBefore dừng khi không sao lưu được", function () {
    const env = fresh(raw([ev({ date: "2020-01-01" })], lifeSettings()));
    const setItem = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) {
      if (k.indexOf("calendar.v1.backup.") === 0) { const e = new Error("đầy"); e.name = "QuotaExceededError"; throw e; }
      return setItem.call(this, k, v);
    };
    let notified = 0;
    env.Cal.store.subscribe(function () { notified++; });
    const before = JSON.stringify(env.Cal.store.getState());
    assertEqual(env.Cal.store.purgeBefore("2025-01-01"), null, "dừng");
    assertEqual(env.Cal.store.lastSaveReason(), "backup", "lý do");
    eq([JSON.stringify(env.Cal.store.getState()) === before, notified], [true, 0], "không đổi gì");
    env.localStorage.setItem = setItem;
    assertEqual(env.Cal.store.purgeBefore("2025-01-01").removedEvents, 1, "có chỗ thì dọn được");
    assertEqual(env.Cal.store.lastSaveReason(), null, "hết lỗi");
  });

  test("1C: sao lưu khi gần đầy bỏ bản cũ nhất vừa đủ; vẫn không vừa thì giữ nguyên các bản cũ", function () {
    const env = fresh(raw([ev({ description: "x".repeat(1500) })]));
    const S = env.Cal.store;
    const k1 = S.backupState(), k2 = S.backupState();
    const size = env.data[k1].length + k1.length;
    env.localStorage.quotaChars = env.localStorage.usedChars() + 10;
    const k3 = S.backupState();
    assert(k3 && env.data[k3], "ghi được bản mới");
    eq([k1 in env.data, k2 in env.data], [false, true], "chỉ bỏ bản cũ nhất");
    const kept = JSON.stringify(backups(env).map(function (k) { return [k, env.data[k]]; }));
    S.getState().events[0].description = "y".repeat(1500 + size * 3); // bản mới lớn hơn mọi chỗ có thể giải phóng
    assertEqual(S.backupState(), null, "không vừa");
    assertEqual(JSON.stringify(backups(env).map(function (k) { return [k, env.data[k]]; })), kept, "các bản cũ còn nguyên");
    env.localStorage.quotaChars = Infinity;
    env.localStorage.quotaExceeded = true;
    assertEqual(S.backupState(), null, "mọi lần ghi đều hỏng");
    env.localStorage.quotaExceeded = false;
    assertEqual(backups(env).length, 2, "không mất bản cũ");
    for (let i = 0; i < 12; i++) assert(env.data[S.backupState()], "bản vừa tạo luôn còn");
    assertEqual(backups(env).length, 3, "tối đa 3 bản");
  });

  test("1C: nhập hoặc dọn hỏng ở bước lưu thì trả lại bản sao lưu cũ đã nhường chỗ", function () {
    const env = fresh(raw([ev({ description: "x".repeat(1500) })]));
    const S = env.Cal.store;
    S.backupState(); S.backupState(); S.backupState();
    const kept = backups(env).join();
    const big = { events: [ev({ id: "to", description: "z".repeat(1900) })] };
    env.localStorage.quotaChars = env.localStorage.usedChars() + 10;
    assertEqual(S.importBackup(big, { mode: "merge" }).reason, "quota", "không đủ chỗ");
    assertEqual(backups(env).join(), kept, "đủ 3 bản cũ");
  });

  // ==================== 7. Key AI theo nhà cung cấp ====================

  test("1C: mỗi nhà cung cấp giữ key riêng, đổi nhà cung cấp không mang key theo", function () {
    const env = fresh({ "calendar.v1": EMPTY, "calendar.v1.ai": JSON.stringify({ provider: "gemini", baseUrl: "", model: "m", apiKey: "G" }) });
    const S = env.Cal.store;
    eq([S.getAIKey("gemini"), S.getAIKey("openrouter"), S.getAISettings().apiKey], ["G", "", "G"], "dữ liệu cũ thuộc provider đang lưu");
    S.setAISettings({ provider: "openrouter" });
    assertEqual(S.getAISettings().apiKey, "", "không mang key Gemini sang");
    S.setAISettings({ apiKey: " O " });
    S.setAISettings({ provider: "custom", baseUrl: "https://A.test/v1", apiKey: "A" });
    S.setAISettings({ baseUrl: "https://a.test:443/v2" });
    assertEqual(S.getAISettings().apiKey, "A", "cùng origin giữ key");
    S.setAISettings({ baseUrl: "https://b.test/v1" });
    assertEqual(S.getAISettings().apiKey, "", "khác origin thì trống");
    eq([S.getAIKey("gemini"), S.getAIKey("openrouter"), S.getAIKey("custom", "https://a.test"), S.getAIKey("custom", "http://a.test"), S.getAIKey("custom")], ["G", "O", "A", "", ""], "từng key");
    assertEqual(S.getAIKey("custom", "https://a.test\\@evil.test"), "A", "trình duyệt coi \\ là /, máy chủ vẫn là a.test");
    assertEqual(S.getAIKey("custom", "https://a.test@evil.test/v1"), "", "phần trước @ không phải máy chủ");
    S.setAISettings({ provider: "gemini", apiKey: "" });
    eq([S.getAISettings().apiKey, S.getAIKey("gemini"), S.getAIKey("openrouter")], ["", "", "O"], "chuỗi rỗng xóa đúng key đó");
    assertEqual(reboot(env).Cal.store.getAIKey("openrouter"), "O", "đã lưu");
    const out = S.exportJSON() + JSON.stringify(S.getSyncPayload());
    assert(out.indexOf("openrouter") === -1 && out.indexOf("a.test") === -1, "không xuất, không đồng bộ");
  });
};
