// Kéo thả sự kiện qua đêm, một buổi của chuỗi lặp, và snapshot tới giữa lúc kéo (P1-4).
// Phần lớn test đi qua pointerdown/move/up thật trên lưới do calendar-views vẽ, với tọa độ giả.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const T0 = 1700000000000;
  const HH = 48, COL = 100, CELL = 100;
  const MON = "2026-01-05", TUE = "2026-01-06", WED = "2026-01-07", THU = "2026-01-08";

  function eq(actual, expected, msg) { assertEqual(JSON.stringify(actual), JSON.stringify(expected), msg); }
  function ev(over) {
    return Object.assign({ id: "e", title: "Ca trực", date: TUE, start: "22:00", end: "02:00", endDate: WED, categoryId: "work", description: "", createdAt: T0, updatedAt: T0 }, over);
  }
  function single(over) { const e = ev(Object.assign({ start: "09:00", end: "10:00" }, over)); if (!over || !over.endDate) delete e.endDate; return e; }
  function weekly(over) { return Object.assign({ recurrence: { freq: "weekly", interval: 1 } }, over); }
  function minutes(Cal, e) {
    const d = function (iso) { return Cal.date.parseISODate(iso); };
    return Cal.date.daysBetween(d(e.date), d(e.endDate || e.date)) * 1440 + Cal.date.parseTime(e.end) - Cal.date.parseTime(e.start);
  }
  function pick(e) { return e ? [e.date, e.start, e.endDate || null, e.end] : null; }

  // ---------- Lưới giả có tọa độ ----------
  function rectOf(el) {
    const cls = " " + (el.className || "") + " ";
    const box = function (x, y, w, h) { return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h }; };
    const has = function (c) { return cls.indexOf(" " + c + " ") !== -1; };
    const index = function (n, c) { return n.parentNode.children.filter(function (k) { return (" " + k.className + " ").indexOf(" " + c + " ") !== -1; }).indexOf(n); };
    if (has("tg-body")) return box(0, 0, 7 * COL, 24 * HH);
    if (has("tg-daycol")) return box(index(el, "tg-daycol") * COL, 0, COL, 24 * HH);
    if (has("tg-event") || has("tg-ghost")) return box(rectOf(el.parentNode).left, parseFloat(el.style.top), COL, parseFloat(el.style.height));
    if (has("month-cell")) { const i = index(el, "month-cell"); return box((i % 7) * CELL, Math.floor(i / 7) * CELL, CELL, CELL); }
    if (has("month-event")) {
      const c = rectOf(el.closest(".month-cell"));
      return box(c.left, c.top, CELL * (parseInt(el.style.getPropertyValue("--span-days"), 10) || 1), 20);
    }
    return box(0, 0, 0, 0);
  }
  // Như trình duyệt: appendChild dời phần tử khỏi cha cũ, listener của document gỡ được, pointer capture có thật.
  function boot(events, opts) {
    const o = opts || {};
    const env = fresh(EMPTY);
    const { Cal, document: doc } = env;
    const make = doc.createElement;
    doc.createElement = function (tag) {
      const el = make.call(doc, tag);
      const append = el.appendChild;
      el.appendChild = function (c) { if (c && c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c); return append.call(this, c); };
      el.getBoundingClientRect = function () { return rectOf(this); };
      el.setPointerCapture = function () { env.captured = this; };
      el.releasePointerCapture = function () { if (env.captured === this) env.captured = null; };
      Object.defineProperty(el, "parentElement", { get: function () { return this.parentNode; } });
      return el;
    };
    env.docL = {};
    doc.addEventListener = function (type, fn) { (env.docL[type] = env.docL[type] || []).push(fn); };
    doc.removeEventListener = function (type, fn) { env.docL[type] = (env.docL[type] || []).filter(function (f) { return f !== fn; }); };
    env.fire = function (type, e) {
      (env.docL[type] || []).slice().forEach(function (fn) { try { fn(Object.assign({ type: type }, e)); } catch (err) { doc._listenerErrors.push(err); } });
    };
    env.toasts = [];
    Cal.toast.show = function (msg, x) { env.toasts.push({ msg: msg, o: x || {} }); return { dismiss: function () {} }; };
    env.undo = function () { return env.toasts[env.toasts.length - 1].o.onAction(); };

    if (o.settings) Cal.store.setSettings(o.settings);
    if (events.length) assertEqual(Cal.store.importEvents(events, "replace").added, events.length, "dựng dữ liệu");
    const vc = env.vc = doc.createElement("div");
    vc.id = "view-container";
    doc.body.appendChild(vc);
    env.view = o.view || "week";
    env.render = function () {
      const cur = Cal.date.parseISODate(MON);
      const state = { currentDate: cur, view: env.view, hiddenCategories: [], showLunar: false };
      if (env.view === "month") Cal.views.renderMonth(vc, state, Cal.store.eventsInRange("2025-12-29", "2026-02-08"));
      else Cal.views.renderWeek(vc, state, Cal.store.eventsInRange(MON, "2026-01-11"));
    };
    env.render();
    env.writes = 0;
    Cal.store.subscribe(function () { env.writes++; env.render(); }); // app.js: đăng ký trước interactions.init
    Cal.interactions.init({});

    env.get = function (id) { return Cal.store.allEvents().find(function (e) { return e.id === (id || "e"); }); };
    env.blocks = function (iso) {
      return vc.querySelectorAll(".tg-event").filter(function (b) { return !iso || b.closest(".tg-daycol").dataset.iso === iso; });
    };
    env.bars = function () { return vc.querySelectorAll(".month-event"); };
    env.cell = function (iso) { return vc.querySelectorAll(".month-cell").find(function (c) { return c.dataset.iso === iso; }); };
    const x = env.x = function (iso) { return Cal.date.daysBetween(Cal.date.parseISODate(MON), Cal.date.parseISODate(iso)) * COL + 50; };
    const y = env.y = function (hhmm) { const p = hhmm.split(":"); return (+p[0] + p[1] / 60) * HH; };
    env.down = function (el, iso, at) {
      vc.dispatchEvent({ type: "pointerdown", target: el, button: 0, pointerId: 1, pointerType: "mouse", clientX: x(iso), clientY: y(at), stopPropagation: function () {} });
      env.from = el;
    };
    env.move = function (iso, at) { env.fire("pointermove", { target: env.from, pointerId: 1, clientX: x(iso), clientY: y(at) }); };
    env.up = function () { env.fire("pointerup", { target: env.from, pointerId: 1 }); };
    // grab/drop: [ngày, giờ con trỏ]
    env.drag = function (el, grab, drop) { env.down(el, grab[0], grab[1]); env.move(drop[0], "12:07"); env.move(drop[0], drop[1]); env.up(); };
    env.handle = function (el) { return el.querySelector(".tg-resize-handle"); };
    env.ok = function (msg) {
      eq(doc._listenerErrors.map(String), [], (msg || "") + " listener không ném lỗi");
      ["pointermove", "pointerup", "pointercancel", "keydown", "touchmove"].forEach(function (k) { assertEqual((env.docL[k] || []).length, 0, (msg || "") + " đã gỡ " + k); });
      assert(!env.captured, (msg || "") + " đã nhả con trỏ");
      assertEqual(doc.body.style.userSelect, "", (msg || "") + " chọn chữ lại được");
      assertEqual(vc.querySelectorAll(".tg-ghost").length, 0, (msg || "") + " không còn khối tạm");
    };
    return env;
  }

  // ==================== Dời sự kiện qua đêm ====================

  test("1D: kéo đoạn đầu ca 22:00–02:00 lên 20:00 ra 20:00–00:00, vẫn 4 giờ", function () {
    const env = boot([ev()]);
    env.drag(env.blocks(TUE)[0], [TUE, "23:00"], [TUE, "21:00"]);
    eq(pick(env.get()), [TUE, "20:00", WED, "00:00"], "kết thúc đúng nửa đêm là 00:00 hôm sau");
    assertEqual(minutes(env.Cal, env.get()), 240, "240 phút");
    assert(env.Cal.store.validateEvent(env.get()), "hợp lệ");
    env.undo();
    eq(pick(env.get()), [TUE, "22:00", WED, "02:00"], "hoàn tác trả đủ 4 trường");
    env.ok();
  });

  test("1D: kéo đoạn sau thì cả sự kiện dời theo, không mất ngày đầu", function () {
    let env = boot([ev()]);
    env.drag(env.blocks(WED)[0], [WED, "01:00"], [WED, "02:30"]);
    eq(pick(env.get()), [TUE, "23:30", WED, "03:30"], "xuống 1 giờ 30");
    env = boot([ev()]);
    env.drag(env.blocks(WED)[0], [WED, "01:00"], [THU, "01:00"]);
    eq(pick(env.get()), [WED, "22:00", THU, "02:00"], "sang ngày sau");
    env = boot([ev()]);
    env.drag(env.blocks(WED)[0], [WED, "01:00"], [WED, "11:00"]);
    eq(pick(env.get()), [WED, "08:00", null, "12:00"], "gọn trong một ngày thì bỏ endDate");
    env.undo();
    eq(pick(env.get()), [TUE, "22:00", WED, "02:00"], "hoàn tác trả lại endDate");
    env.ok();
  });

  test("1D: kéo đoạn đầu sang ngày khác, và sự kiện dài nhiều ngày", function () {
    let env = boot([ev()]);
    env.drag(env.blocks(TUE)[0], [TUE, "22:30"], [THU, "21:30"]);
    eq(pick(env.get()), [THU, "21:00", "2026-01-09", "01:00"], "đổi cả ngày lẫn giờ");
    env = boot([ev({ date: MON, start: "10:00", endDate: WED, end: "12:00" })]);
    env.drag(env.blocks(WED)[0], [WED, "11:00"], [WED, "10:00"]);
    eq(pick(env.get()), [MON, "09:00", WED, "11:00"], "3 ngày, kéo đoạn cuối");
    env.drag(env.blocks(MON)[0], [MON, "12:00"], [TUE, "12:00"]);
    eq(pick(env.get()), [TUE, "09:00", THU, "11:00"], "3 ngày, kéo đoạn đầu");
    env.ok();
  });

  test("1D: bất biến — ca 4 giờ kéo kiểu gì cũng còn 240 phút", function () {
    let runs = 0;
    [TUE, WED].forEach(function (seg) {
      [MON, TUE, WED, THU, "2026-01-11"].forEach(function (day) {
        for (let q = 0; q <= 24 * 60; q += 45) {
          const env = boot([ev()]);
          const grab = seg === TUE ? "23:10" : "00:50";
          env.drag(env.blocks(seg)[0], [seg, grab], [day, env.Cal.date.minutesToHHmm(q)]);
          const msg = seg + " → " + day + " " + q;
          assertEqual(minutes(env.Cal, env.get()), 240, msg);
          assert(env.Cal.store.validateEvent(env.get()), msg + " hợp lệ");
          env.ok(msg);
          runs++;
        }
      });
    });
    assert(runs > 300, "đủ lượt");
    // Gọi thẳng commitMove, có và không có ngày của đoạn đang kéo.
    for (let s = -120; s < 1440; s += 15) {
      [undefined, TUE, WED].forEach(function (segDate) {
        const env = boot([ev()]);
        env.Cal.interactions.commitMove({ eventId: "e", date: THU, startMin: s, endMin: s + 120, segDate: segDate });
        assertEqual(minutes(env.Cal, env.get()), 240, "commitMove " + s + " " + segDate);
      });
    }
  });

  test("1D: sự kiện một ngày kéo sát nửa đêm giữ hành vi cũ", function () {
    const env = boot([single()]);
    env.drag(env.blocks(TUE)[0], [TUE, "09:30"], [WED, "24:00"]);
    eq(pick(env.get()), [WED, "23:00", null, "23:59"], "chặn ở cuối ngày");
    env.drag(env.blocks(WED)[0], [WED, "23:30"], [WED, "00:00"]);
    eq(pick(env.get()), [WED, "00:00", null, "00:59"], "chặn ở đầu ngày");
    env.ok();
  });

  test("1D: thả lại đúng chỗ cũ hoặc bấm Esc thì không ghi gì", function () {
    const env = boot([ev(), single(weekly({ id: "m", date: MON }))]);
    env.drag(env.blocks(TUE)[0], [TUE, "23:00"], [TUE, "23:00"]);
    env.drag(env.blocks(MON)[0], [MON, "09:30"], [MON, "09:30"]);
    const b = env.blocks(TUE)[0];
    const before = [b.style.top, b.style.height, b.querySelector(".tg-event-time").textContent];
    env.down(b, TUE, "23:00"); env.move(THU, "20:00");
    assert(b.closest(".tg-daycol").dataset.iso === THU && b.style.height !== before[1], "đang kéo thì khối đi theo");
    env.fire("keydown", { key: "Escape" });
    eq([b.closest(".tg-daycol").dataset.iso, b.style.top, b.style.height, b.querySelector(".tg-event-time").textContent], [TUE].concat(before), "khối về chỗ cũ");
    eq([env.writes, env.toasts.length, env.get("m").recurrence.exdates], [0, 0, undefined], "không ghi, không toast");
    env.ok();
  });

  // ==================== Đổi độ dài ====================

  test("1D: chỉ đoạn cuối đổi được giờ kết thúc", function () {
    const env = boot([ev({ taskId: "t1" })]);
    env.drag(env.handle(env.blocks(WED)[0]), [WED, "02:00"], [WED, "05:00"]);
    eq(pick(env.get()), [TUE, "22:00", WED, "05:00"], "chỉ giờ kết thúc đổi");
    env.undo();
    eq(pick(env.get()), [TUE, "22:00", WED, "02:00"], "hoàn tác");
    env.drag(env.handle(env.blocks(WED)[0]), [WED, "02:00"], [WED, "00:00"]);
    eq(pick(env.get()), [TUE, "22:00", WED, "00:15"], "không kéo lùi qua nửa đêm");
    env.ok();
  });

  test("1D: tay nắm ở đoạn không phải cuối bị ẩn và không đổi độ dài", function () {
    const env = boot([ev()]);
    const first = env.blocks(TUE)[0], last = env.blocks(WED)[0];
    [first, last].forEach(function (b) { env.vc.dispatchEvent({ type: "pointerover", target: b }); });
    eq([env.handle(first).style.display, env.handle(last).style.display], ["none", undefined], "ẩn đúng đoạn");
    env.drag(env.handle(first), [TUE, "23:30"], [TUE, "22:30"]);
    eq(pick(env.get()), [TUE, "21:00", WED, "01:00"], "coi như kéo cả khối");
    assertEqual(env.Cal.interactions.commitResize({ eventId: "e", startMin: 1260, endMin: 1380, segDate: TUE }), false, "gọi thẳng cũng bị từ chối");
    eq(pick(env.get()), [TUE, "21:00", WED, "01:00"], "không đổi");
    env.ok();
  });

  // ==================== Một buổi của chuỗi lặp ====================

  test("1D: kéo một buổi của chuỗi giữ taskId, completed; hoàn tác trả nguyên chuỗi", function () {
    const task = { id: "t1", title: "Việc", durationMin: 60, categoryId: "work", completed: true, scheduledEventId: "e", createdAt: T0, updatedAt: T0 };
    const env = boot([single(weekly({ taskId: "t1", completed: true, la: 1 }))], { settings: { tasks: [task] } });
    const { Cal } = env;
    env.writes = 0;
    env.drag(env.blocks(TUE)[0], [TUE, "09:30"], [THU, "14:30"]);
    const out = Cal.store.eventsForDate(THU)[0];
    eq([pick(out), out.taskId, out.completed, out.la, out.recurrence], [[THU, "14:00", null, "15:00"], "t1", true, 1, null], "bản tách");
    eq([env.writes, env.get().recurrence.exdates], [1, [TUE]], "một lần ghi, thêm exdate");
    env.undo();
    eq([Cal.store.allEvents().length, env.get().recurrence.exdates || [], pick(env.get())], [1, [], [TUE, "09:00", null, "10:00"]], "chuỗi như cũ");
    assertEqual(Cal.store.getTasks()[0].scheduledEventId, "e", "việc vẫn gắn với chuỗi");
    env.drag(env.handle(env.blocks(TUE)[0]), [TUE, "10:00"], [TUE, "11:30"]);
    const longer = Cal.store.eventsForDate(TUE)[0];
    eq([pick(longer), longer.taskId], [[TUE, "09:00", null, "11:30"], "t1"], "đổi độ dài một buổi");
    env.undo();
    eq([Cal.store.allEvents().length, Cal.store.getTasks()[0].scheduledEventId], [1, "e"], "hoàn tác đổi độ dài");
    env.ok();
  });

  test("1D: một buổi qua đêm của chuỗi, kéo theo đoạn nào cũng đúng (sẵn cho 2A)", function () {
    const seed = ev(weekly({ taskId: "t1" }));
    const occ = "2026-01-13", next = "2026-01-14";
    [[occ, 20 * 60], [next, -120]].forEach(function (c) {
      const env = boot([seed]);
      assert(env.Cal.interactions.commitMove({ eventId: "e", occDate: occ, date: c[0], startMin: c[1], endMin: c[1] + 120, segDate: c[0] }), "ghi được");
      const out = env.Cal.store.allEvents().find(function (e) { return e.id !== "e"; });
      eq([pick(out), out.taskId, env.get().recurrence.exdates], [[occ, "20:00", next, "00:00"], "t1", [occ]], "đoạn " + c[0]);
    });
    const env = boot([seed]);
    env.Cal.interactions.commitResize({ eventId: "e", occDate: occ, startMin: 0, endMin: 300, segDate: next });
    eq(pick(env.Cal.store.allEvents().find(function (e) { return e.id !== "e"; })), [occ, "22:00", next, "05:00"], "đổi giờ kết thúc");
    // Bản hiện tại chỉ vẽ một khối ở ngày đầu: kéo khối đó vẫn phải đủ 4 giờ.
    const now = boot([seed]);
    now.drag(now.blocks(TUE)[0], [TUE, "22:00"], [THU, "20:00"]);
    eq(pick(now.Cal.store.allEvents().find(function (e) { return e.id !== "e"; })), [THU, "20:00", "2026-01-09", "00:00"], "kéo khối đang vẽ");
    now.ok();
  });

  // ==================== View tháng ====================

  function dt() { const d = { data: {}, types: [] }; d.setData = function (k, v) { d.data[k] = v; d.types.push(k); }; d.getData = function (k) { return d.data[k] || ""; }; return d; }
  function monthEvent(env, type, target, iso, extra) {
    const r = rectOf(env.cell(iso));
    const e = Object.assign({ type: type, target: target, clientX: r.left + 50, clientY: r.top + 10, dataTransfer: env.dt = env.dt || dt(), preventDefault: function () { e.prevented = true; } }, extra);
    env.vc.dispatchEvent(e);
    return e;
  }

  test("1D: view tháng — nắm ngày nào của thanh nhiều ngày thì độ dời tính từ ngày đó", function () {
    const env = boot([ev()], { view: "month" });
    const bar = env.bars()[0];
    monthEvent(env, "dragstart", bar, WED); // nắm ngày thứ hai của thanh
    monthEvent(env, "dragover", env.cell("2026-01-09"), "2026-01-09");
    monthEvent(env, "drop", env.cell("2026-01-09"), "2026-01-09");
    eq(pick(env.get()), [THU, "22:00", "2026-01-09", "02:00"], "dời 2 ngày");
    env.undo();
    eq(pick(env.get()), [TUE, "22:00", WED, "02:00"], "hoàn tác");
    // Thả lên chính thanh đó: ngày lấy theo con trỏ, không theo ô chứa đầu thanh.
    const again = env.bars()[0];
    monthEvent(env, "dragstart", again, TUE);
    monthEvent(env, "drop", again, WED);
    eq(pick(env.get()), [WED, "22:00", THU, "02:00"], "dời 1 ngày");
    env.ok();
  });

  test("1D: view tháng — một buổi của chuỗi giữ taskId, allDay và số ngày", function () {
    const env = boot([ev(weekly({ taskId: "t1", allDay: true, start: "00:00", end: "23:59" }))], { view: "month" });
    monthEvent(env, "dragstart", env.bars()[0], TUE);
    monthEvent(env, "drop", env.cell(THU), THU);
    const out = env.Cal.store.allEvents().find(function (e) { return e.id !== "e"; });
    eq([pick(out), out.taskId, out.allDay, env.get().recurrence.exdates], [[THU, "00:00", "2026-01-09", "23:59"], "t1", true, [TUE]], "bản tách");
    env.undo();
    eq([env.Cal.store.allEvents().length, env.get().recurrence.exdates || []], [1, []], "hoàn tác");
    env.ok();
  });

  // ==================== Vẽ lại giữa lúc kéo ====================

  function remote(env, change) {
    const p = JSON.parse(JSON.stringify(env.Cal.store.getSyncPayload()));
    if (change) change(p);
    env.Cal.store.applyRemoteState(p);
  }

  test("1D: snapshot tới giữa lúc kéo hoặc đổi độ dài → hủy gọn, thả ra không ghi", function () {
    const rename = function (p) { p.events[0].title = "Tên từ máy khác"; p.events[0].updatedAt += 1000; };
    [
      ["remote", function (env) { remote(env, rename); }],
      ["storage", function (env) { env.Cal.store.reload(); }],
      ["cục bộ", function (env) { env.Cal.store.createEvent({ title: "Khác", date: MON, start: "01:00", end: "02:00", categoryId: "work" }); }],
      ["vẽ lại không qua store", function (env) { env.render(); }]
    ].forEach(function (c) {
      [false, true].forEach(function (resize) {
        const env = boot([ev()]);
        const el = env.blocks(WED)[0];
        env.down(resize ? env.handle(el) : el, WED, resize ? "02:00" : "01:00");
        env.move(THU, "05:00");
        c[1](env);
        const writes = env.writes;
        env.move(THU, "06:00");
        const mine = env.blocks().filter(function (b) { return b.dataset.eventId === "e"; });
        eq(mine.map(function (b) { return b.closest(".tg-daycol").dataset.iso; }), [TUE, WED], c[0] + ": mỗi đoạn đúng một khối");
        env.up();
        eq([pick(env.get()), env.writes, env.toasts.length], [[TUE, "22:00", WED, "02:00"], writes, 0], c[0] + ": không ghi");
        env.ok(c[0]);
      });
    });
  });

  test("1D: snapshot giữa lúc kéo tạo mới hoặc đang nhấn giữ trên cảm ứng", async function () {
    const env = boot([ev()]);
    let opened = 0;
    env.Cal.modal.openQuick = function () { opened++; };
    env.down(env.vc.querySelectorAll(".tg-daycol")[4], "2026-01-09", "08:00");
    env.move("2026-01-09", "10:00");
    assertEqual(env.vc.querySelectorAll(".tg-ghost").length, 1, "đang kéo thì có khối tạm");
    remote(env, function (p) { p.events[0].title = "B"; });
    env.up();
    assertEqual(opened, 0, "không mở form tạo nhanh");
    env.ok("tạo mới");
    [env.blocks(WED)[0], env.vc.querySelectorAll(".tg-daycol")[4]].forEach(function (el, i) {
      const iso = i ? "2026-01-09" : WED;
      env.vc.dispatchEvent({ type: "pointerdown", target: el, button: 0, pointerId: 1, pointerType: "touch", clientX: env.x(iso), clientY: env.y("01:00"), stopPropagation: function () {} });
      assertEqual(env.docL.pointermove.length, 1, "đang chờ nhấn giữ");
      remote(env, function (p) { p.events[0].title = "C" + i; });
      env.ok("nhấn giữ " + i);
    });
    await new Promise(function (r) { setTimeout(r, 340); });
    env.ok("hết giờ nhấn giữ");
  });

  test("1D: snapshot giữa lúc kéo ở view tháng", function () {
    const env = boot([ev()], { view: "month" });
    monthEvent(env, "dragstart", env.bars()[0], TUE);
    monthEvent(env, "dragover", env.cell(THU), THU);
    assertEqual(env.vc.querySelectorAll(".drag-over").length, 1, "ô đích sáng");
    remote(env, function (p) { p.events[0].title = "B"; });
    assert(!monthEvent(env, "dragover", env.cell(THU), THU).prevented, "không nhận thả nữa");
    const writes = env.writes;
    monthEvent(env, "drop", env.cell(THU), THU);
    eq([pick(env.get()), env.writes, env.vc.querySelectorAll(".drag-over").length, env.vc.querySelectorAll(".dragging").length], [[TUE, "22:00", WED, "02:00"], writes, 0, 0], "không ghi");
    env.ok();
  });

  test("1D: snapshot giữa lúc kéo việc từ inbox; lần kéo sau vẫn chạy", function () {
    const task = { id: "t1", title: "Việc", durationMin: 60, categoryId: "work", completed: false, scheduledEventId: null, createdAt: T0, updatedAt: T0 };
    const env = boot([single()], { settings: { tasks: [task] } });
    const { Cal } = env;
    let active = null;
    Cal.tasks.getActiveDragPayload = function () { return active; };
    Cal.tasks.clearActiveDragPayload = function () { active = null; };
    const start = function () { active = { taskId: "t1", durationMin: 60, title: "Việc" }; env.dt = dt(); env.dt.setData("application/x-cal-task", JSON.stringify(active)); };
    const fire = function (type) {
      const e = { type: type, target: env.vc.querySelectorAll(".tg-daycol")[3], clientX: env.x(THU), clientY: env.y("10:00"), dataTransfer: env.dt, preventDefault: function () { e.prevented = true; } };
      env.vc.dispatchEvent(e);
      return e;
    };
    start();
    fire("dragover");
    assertEqual(env.vc.querySelectorAll(".tg-ghost").length, 1, "có khối tạm");
    remote(env, function (p) { p.events[0].title = "B"; });
    assert(!fire("dragover").prevented, "không nhận thả nữa");
    env.ok("sau snapshot");
    fire("drop");
    assertEqual(Cal.store.allEvents().length, 1, "không xếp lịch");
    start();
    assert(fire("dragover").prevented, "lần kéo mới chạy bình thường");
    fire("drop");
    eq([Cal.store.allEvents().length, Cal.store.getTasks()[0].scheduledEventId !== null], [2, true], "xếp được lịch");
    env.ok("lần sau");
    env.dt = dt(); env.dt.setData("application/x-cal-task", "{}"); // kéo từ cửa sổ khác: chỉ có dataTransfer
    assert(fire("dragover").prevented, "thả thành công không để lại trạng thái hủy");
    fire("drop");
    env.ok("cuối");
  });

  // ==================== Store từ chối ====================

  test("1D: store từ chối → toast nói lý do, khối về đúng chỗ", function () {
    [false, true].forEach(function (resize) {
      const env = boot([ev()]);
      const el = env.blocks(WED)[0];
      const look = function () { return env.blocks().map(function (b) { return [b.closest(".tg-daycol").dataset.iso, b.style.top, b.style.height, b.querySelector(".tg-event-time").textContent]; }); };
      const before = look();
      env.localStorage.quotaExceeded = true;
      env.drag(resize ? env.handle(el) : el, [WED, resize ? "02:00" : "01:00"], [WED, "06:00"]);
      env.localStorage.quotaExceeded = false;
      eq(look(), before, "khối về chỗ cũ");
      eq([env.toasts.length, env.toasts[0].o.type], [1, "error"], "một toast lỗi");
      assert(/bộ nhớ/i.test(env.toasts[0].msg), "nói rõ đầy bộ nhớ: " + env.toasts[0].msg);
      eq(pick(env.get()), [TUE, "22:00", WED, "02:00"], "dữ liệu nguyên vẹn");
      env.ok();
    });
  });

  test("1D: sự kiện hoặc buổi không còn → toast, không tạo bản mồ côi", function () {
    const env = boot([single(weekly({ recurrence: { freq: "weekly", interval: 1, exdates: ["2026-01-13"] } }))]);
    const { Cal } = env;
    [
      function () { return Cal.interactions.commitMove({ eventId: "mat", date: TUE, startMin: 60, endMin: 120 }); },
      function () { return Cal.interactions.commitResize({ eventId: "mat", startMin: 60, endMin: 120 }); },
      function () { return Cal.interactions.commitMove({ eventId: "e", occDate: "2026-01-13", date: TUE, startMin: 60, endMin: 120 }); },
      function () { return Cal.interactions.commitResize({ eventId: "e", occDate: "2026-01-13", startMin: 540, endMin: 660 }); }
    ].forEach(function (go, i) {
      assertEqual(go(), false, "trả false " + i);
      const last = env.toasts[env.toasts.length - 1];
      assert(env.toasts.length === i + 1 && last.o.type === "error" && /không còn/.test(last.msg), "toast " + i + ": " + last.msg);
    });
    eq([Cal.store.allEvents().length, env.writes], [1, 0], "không ghi gì");
  });
};
