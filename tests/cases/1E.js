// 1E: AI sửa chuỗi lặp không làm trôi endDate (P1-5), tách chuỗi đúng số buổi (P1-6), key theo nhà cung cấp (P1-12).
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const NOW = new Date(2026, 1, 8, 9, 0); // Chủ nhật 08/02/2026
  const OCC = "2026-02-09";               // buổi đang chọn (thứ Hai thứ sáu của chuỗi)
  const T0 = 1700000000000;

  function boot(over, rec) {
    const ev = Object.assign({ id: "m", title: "Ca đêm", date: "2026-01-05", endDate: "2026-01-06", start: "22:00", end: "06:00", categoryId: "work", description: "ghi chú", createdAt: T0, updatedAt: T0 }, over);
    if (ev.endDate === null) delete ev.endDate;
    if (rec !== null) ev.recurrence = Object.assign({ freq: "weekly", interval: 1, byWeekdays: [1] }, rec);
    else ev.recurrence = null;
    if (rec) Object.keys(rec).forEach(function (k) { if (rec[k] === undefined) delete ev.recurrence[k]; });
    const env = fresh(EMPTY);
    env.Cal.store.importEvents([ev], "replace");
    assertEqual(env.Cal.store.allEvents().length, 1, "dựng dữ liệu test");
    return env;
  }
  function get(env, id) { return env.Cal.store.allEvents().find(function (e) { return e.id === id; }); }
  function others(env) { return env.Cal.store.allEvents().filter(function (e) { return e.id !== "m"; }); }
  function clean(env) { assertEqual(env.document._listenerErrors.map(String).join("; "), "", "không có lỗi trong listener"); }
  function normalize(env, scope, changes, date, now) {
    const ctx = env.Cal.ai.buildContext(now || NOW);
    const ref = Object.keys(ctx.refs).find(function (k) { return ctx.refs[k].id === "m" && ctx.refs[k].date === (date || OCC); });
    assert(ref, "có ref cho buổi " + (date || OCC));
    return env.Cal.ai.normalizeResponse(JSON.stringify({ updates: [{ ref: ref, scope: scope, changes: changes }] }), ctx.refs);
  }
  // Chuẩn hóa + kiểm "những gì sẽ ghi" (op.proposed) khớp đúng với store sau khi ghi.
  function edit(env, scope, changes, date, now) {
    const res = normalize(env, scope, changes, date, now);
    assertEqual(res.updates.length, 1, "op hợp lệ");
    const op = res.updates[0];
    const before = env.Cal.store.allEvents().map(function (e) { return e.id; });
    const out = env.Cal.ai.applyOps(res);
    assertEqual(out.updated + "/" + out.failed, "1/0", "đã ghi");
    const made = env.Cal.store.allEvents().filter(function (e) { return before.indexOf(e.id) === -1; })[0] || get(env, "m");
    assertEqual(shape(op.proposed), shape(made), "bản xem trước khớp bản đã ghi");
    clean(env);
    return op;
  }
  function shape(e) {
    const r = e.recurrence ? Object.assign({}, e.recurrence) : null;
    if (r && r.exdates && !r.exdates.length) delete r.exdates;
    if (r && r.until == null) delete r.until;
    const rec = r && Object.keys(r).sort().map(function (k) { return k + "=" + r[k]; }).join(",");
    return [e.title, e.date, e.start, e.endDate || "-", e.end, e.allDay === true, e.categoryId, e.description, e.taskId || "-", e.completed, rec].join(" ");
  }
  function when(e) { return e.date + " " + e.start + " → " + (e.endDate || "-") + " " + e.end + (e.allDay ? " cả ngày" : ""); }
  function dates(env, id, a, b) {
    return env.Cal.store.eventsInRange(a || "2025-01-01", b || "2027-12-31").filter(function (e) { return (e.masterId || e.id) === id; }).map(function (e) { return e.date; });
  }

  // ---------- P1-5 ----------
  // [tên, sửa master, luật lặp, changes, kết quả mong đợi của MASTER trong store]
  const SERIES = [
    ["đổi tên", {}, {}, { title: "Trực đêm" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["đổi tên, AI chép lại date/endDate của buổi", {}, {}, { title: "Trực đêm", date: OCC, endDate: "2026-02-10" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["đổi tên, AI gửi endDate null", {}, {}, { title: "Trực đêm", endDate: null }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["đổi danh mục + mô tả", {}, {}, { categoryId: "study", description: "x" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["23:00–07:00", {}, {}, { start: "23:00", end: "07:00" }, "2026-01-05 23:00 → 2026-01-06 07:00"],
    ["chỉ đổi giờ bắt đầu 23:00: giữ 8 tiếng", {}, {}, { start: "23:00" }, "2026-01-05 23:00 → 2026-01-06 07:00"],
    ["chỉ đổi giờ bắt đầu 08:00: 8 tiếng gọn trong ngày", {}, {}, { start: "08:00" }, "2026-01-05 08:00 → - 16:00"],
    ["chỉ đổi giờ bắt đầu 16:00: kết thúc đúng nửa đêm", {}, {}, { start: "16:00" }, "2026-01-05 16:00 → 2026-01-06 00:00"],
    ["chỉ đổi giờ kết thúc 05:00", {}, {}, { end: "05:00" }, "2026-01-05 22:00 → 2026-01-06 05:00"],
    ["20:00–21:00: hết qua đêm", {}, {}, { start: "20:00", end: "21:00" }, "2026-01-05 20:00 → - 21:00"],
    ["20:00–21:00 kèm endDate chép lại", {}, {}, { start: "20:00", end: "21:00", endDate: "2026-02-10" }, "2026-01-05 20:00 → - 21:00"],
    ["thành cả ngày", {}, {}, { allDay: true }, "2026-01-05 00:00 → 2026-01-06 23:59 cả ngày"],
    ["AI kéo dài thêm 1 ngày", {}, {}, { endDate: "2026-02-11" }, "2026-01-05 22:00 → 2026-01-07 06:00"],
    ["AI gửi cặp date/endDate lệch buổi (date bị bỏ qua)", {}, {}, { title: "x", date: "2026-02-10", endDate: "2026-02-11" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["AI gửi endDate rác trước ngày bắt đầu", {}, {}, { title: "x", endDate: "2026-01-06" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["chuỗi trong ngày thành qua đêm", { endDate: null, start: "08:00", end: "16:00" }, {}, { start: "22:00", end: "06:00", endDate: "2026-02-10" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["cả ngày 3 hôm: đổi tên", { endDate: "2026-01-07", start: "00:00", end: "23:59", allDay: true }, {}, { title: "Trực đêm" }, "2026-01-05 00:00 → 2026-01-07 23:59 cả ngày"],
    ["cả ngày 3 hôm: bỏ cả ngày", { endDate: "2026-01-07", start: "00:00", end: "23:59", allDay: true }, {}, { allDay: false, start: "09:00", end: "17:00" }, "2026-01-05 09:00 → 2026-01-07 17:00"],
    ["cả ngày 3 hôm: rút còn 1 hôm", { endDate: "2026-01-07", start: "00:00", end: "23:59", allDay: true }, {}, { endDate: OCC }, "2026-01-05 00:00 → - 23:59 cả ngày"],
    ["đổi ngày trên chuỗi theo thứ: bỏ qua ngày như trước", {}, {}, { title: "x", date: "2026-02-12" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["hằng ngày: đổi tên", {}, { freq: "daily", byWeekdays: undefined }, { title: "x" }, "2026-01-05 22:00 → 2026-01-06 06:00"],
    ["hằng tháng: đổi tên", { date: "2025-11-09", endDate: "2025-11-10" }, { freq: "monthly", byWeekdays: undefined }, { title: "x" }, "2025-11-09 22:00 → 2025-11-10 06:00"],
    ["hằng tháng: dời +3 ngày", { date: "2025-11-09", endDate: "2025-11-10" }, { freq: "monthly", byWeekdays: undefined }, { date: "2026-02-12" }, "2025-11-12 22:00 → 2025-11-13 06:00"],
    ["hằng tháng: dời +3 ngày, AI gửi cả endDate", { date: "2025-11-09", endDate: "2025-11-10" }, { freq: "monthly", byWeekdays: undefined }, { date: "2026-02-12", endDate: "2026-02-13" }, "2025-11-12 22:00 → 2025-11-13 06:00"],
    ["hằng năm: đổi giờ", { date: "2024-02-09", endDate: "2024-02-10" }, { freq: "yearly", byWeekdays: undefined }, { start: "23:00", end: "07:00" }, "2024-02-09 23:00 → 2024-02-10 07:00"],
    ["hằng năm: dời −2 ngày", { date: "2024-02-09", endDate: "2024-02-10" }, { freq: "yearly", byWeekdays: undefined }, { date: "2026-02-07" }, "2024-02-07 22:00 → 2024-02-08 06:00"]
  ];
  SERIES.forEach(function (c) {
    test("1E: P1-5 cả chuỗi — " + c[0], function () {
      const env = boot(c[1], c[2]);
      edit(env, "series", c[3]);
      assertEqual(env.Cal.store.allEvents().length, 1, "không sinh bản ghi thừa");
      assertEqual(when(get(env, "m")), c[4], "master trong store");
    });
  });

  test("1E: P1-5 buổi đang chọn là buổi đầu: đổi tên cả chuỗi và 'từ buổi này' đều giữ master", function () {
    ["series", "following"].forEach(function (scope) {
      const env = boot({ date: OCC, endDate: "2026-02-10" });
      edit(env, scope, { title: "Trực đêm" });
      assertEqual(when(get(env, "m")), "2026-02-09 22:00 → 2026-02-10 06:00", scope);
      assertEqual(env.Cal.store.allEvents().length, 1, "không tách");
    });
  });

  test("1E: P1-5 dời cả chuỗi kéo theo until và exdates", function () {
    const env = boot({ date: "2025-11-09", endDate: "2025-11-10" }, { freq: "monthly", byWeekdays: undefined, until: "2026-04-09", exdates: ["2025-12-09"] });
    edit(env, "series", { date: "2026-02-12" });
    assertEqual(dates(env, "m").join(" ").split(" ").filter(function (d) { return d.slice(-2) === "12"; }).join(" "), "2025-11-12 2026-01-12 2026-02-12 2026-03-12 2026-04-12", "đủ buổi, buổi hủy không sống lại");
  });

  test("1E: P1-5 occurrence/following: endDate theo đúng buổi được chọn", function () {
    [["occurrence", { title: "x" }, "2026-02-09 22:00 → 2026-02-10 06:00"],
      ["following", { title: "x" }, "2026-02-09 22:00 → 2026-02-10 06:00"],
      ["occurrence", { date: "2026-02-11" }, "2026-02-11 22:00 → 2026-02-12 06:00"],
      ["occurrence", { start: "20:00", end: "21:00" }, "2026-02-09 20:00 → - 21:00"],
      ["following", { date: "2026-02-10", recurrence: { freq: "weekly", byWeekdays: [4] } }, "2026-02-12 22:00 → 2026-02-13 06:00"]
    ].forEach(function (c) {
      const env = boot();
      edit(env, c[0], c[1]);
      assertEqual(when(others(env)[0]), c[2], c[0] + " " + JSON.stringify(c[1]));
      assertEqual(when(get(env, "m")), "2026-01-05 22:00 → 2026-01-06 06:00", "master giữ nguyên");
    });
  });

  test("1E: P1-5 sự kiện đơn qua đêm: đổi tên, dời ngày, đổi giờ, thêm lặp", function () {
    [[{ title: "x" }, "2026-02-09 22:00 → 2026-02-10 06:00"],
      [{ date: "2026-02-12" }, "2026-02-12 22:00 → 2026-02-13 06:00"],
      [{ date: "2026-02-10", endDate: "2026-02-10" }, "2026-02-10 22:00 → 2026-02-11 06:00"],
      [{ start: "23:00" }, "2026-02-09 23:00 → 2026-02-10 07:00"],
      [{ start: "20:00", end: "21:00" }, "2026-02-09 20:00 → - 21:00"],
      [{ recurrence: { freq: "weekly", byWeekdays: [3] } }, "2026-02-11 22:00 → 2026-02-12 06:00"]
    ].forEach(function (c) {
      const env = boot({ date: OCC, endDate: "2026-02-10" }, null);
      edit(env, "series", c[0]);
      assertEqual(when(get(env, "m")), c[1], JSON.stringify(c[0]));
    });
  });

  test("1E: P1-5 tạo chuỗi qua đêm, ngày bị dời tới thứ khớp → endDate dời theo", function () {
    const env = fresh(EMPTY);
    const r = env.Cal.ai.normalizeResponse(JSON.stringify({ events: [{ title: "Ca", date: "2026-02-08", endDate: "2026-02-09", start: "22:00", end: "06:00", recurrence: { freq: "weekly", byWeekdays: [1] } }] }));
    assertEqual(when(r.events[0]), "2026-02-09 22:00 → 2026-02-10 06:00", "sự kiện mới");
  });

  test("1E: P1-5 ngữ cảnh cho AI ghi ngày kết thúc của buổi, không phải của master", function () {
    const env = boot();
    const line = env.Cal.ai.buildContext(NOW).prompt.split("\n").find(function (l) { return l.indexOf("| " + OCC + " ") !== -1; });
    assert(line.indexOf("until:2026-02-10") !== -1, line);
    assert(line.indexOf("2026-01-06") === -1, "không lộ endDate của master");
  });

  test("1E: P1-5 chuỗi đổi giữa lúc xem trước và lúc áp dụng: chỉ ghi phần người dùng yêu cầu", function () {
    const env = boot();
    const res = normalize(env, "series", { title: "Trực đêm" });
    env.Cal.store.updateEvent("m", { date: "2026-01-12", endDate: "2026-01-14", start: "21:00" });
    assertEqual(env.Cal.ai.applyOps(res).updated, 1, "ghi được");
    assertEqual(get(env, "m").title + " " + when(get(env, "m")), "Trực đêm 2026-01-12 21:00 → 2026-01-14 06:00", "giữ thay đổi từ máy khác");
    const res2 = normalize(env, "series", { title: "Lần 2" });
    env.Cal.store.updateEvent("m", { recurrence: null });
    assertEqual(env.Cal.ai.applyOps(res2).failed, 1, "chuỗi không còn lặp → báo lỗi, không ghi bừa");
    assertEqual(get(env, "m").title, "Trực đêm", "không đổi");
  });

  // ---------- P1-6 ----------
  test("1E: P1-6 chuỗi 10 buổi tách ở buổi 6 vẫn đúng 10 buổi; giữ exdates, taskId, completed", function () {
    const env = boot({ endDate: null, start: "09:00", end: "10:00", taskId: "t1", completed: true }, { count: 10, exdates: ["2026-01-12", "2026-02-23"] });
    edit(env, "following", { start: "14:00" });
    const after = others(env)[0];
    assertEqual(dates(env, "m").join(" "), "2026-01-05 2026-01-19 2026-01-26 2026-02-02", "phần trước");
    assertEqual(dates(env, after.id).join(" "), "2026-02-09 2026-02-16 2026-03-02 2026-03-09", "phần sau, 23/02 vẫn hủy");
    assertEqual(after.recurrence.count + " " + after.taskId + " " + after.completed + " " + after.start + "-" + after.end, "5 t1 true 14:00-15:00", "trường giữ lại");
  });

  test("1E: P1-6 đổi thứ từ buổi 6: AI không nêu điểm dừng thì vẫn tổng 10 buổi, thẻ xem trước ghi 5 lần", function () {
    [{}, { until: null }].forEach(function (end) {
      const env = boot({ endDate: null, start: "09:00", end: "10:00" }, { count: 10 });
      const op = edit(env, "following", { date: "2026-02-10", recurrence: Object.assign({ freq: "weekly", interval: 1, byWeekdays: [2] }, end) });
      assertEqual(dates(env, "m").length + dates(env, others(env)[0].id).length, 10, "tổng số buổi");
      assert(env.Cal.aiUI.recurrenceLabel(op.recurrence).indexOf("5 lần") !== -1, "nhãn: " + env.Cal.aiUI.recurrenceLabel(op.recurrence));
    });
    const env = boot({ endDate: null, start: "09:00", end: "10:00" }, { until: "2026-03-09" });
    edit(env, "following", { recurrence: { freq: "weekly", interval: 2, byWeekdays: [1], until: null } });
    assertEqual(others(env)[0].recurrence.until, "2026-03-09", "giữ ngày dừng cũ");
    const env2 = boot({ endDate: null, start: "09:00", end: "10:00" }, { count: 10 });
    edit(env2, "following", { recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], until: "none" } });
    const r = others(env2)[0].recurrence;
    assertEqual((r.count || "-") + " " + (r.until || "-"), "- -", "until \"none\" = bỏ điểm dừng");
  });

  test("1E: P1-6 occurrence tách bằng detachOccurrence: giữ taskId/completed, một lần ghi", function () {
    const env = boot({ taskId: "t1", completed: true });
    let writes = 0;
    const setItem = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) { if (k === "calendar.v1") writes++; return setItem.call(this, k, v); };
    edit(env, "occurrence", { title: "Đổi ca" });
    assertEqual(writes, 1, "một lần ghi");
    const one = others(env)[0];
    assertEqual(one.taskId + " " + one.completed + " " + one.recurrence, "t1 true null", "trường giữ lại");
    assertEqual(get(env, "m").recurrence.exdates.join(","), OCC, "loại trừ đúng buổi");
  });

  test("1E: P1-6 hết bộ nhớ lúc áp dụng: báo lỗi, dữ liệu y nguyên", function () {
    ["occurrence", "following", "series"].forEach(function (scope) {
      const env = boot({}, { count: 10 });
      const res = normalize(env, scope, { title: "x" });
      const before = JSON.stringify(env.Cal.store.allEvents());
      env.localStorage.quotaExceeded = true;
      const out = env.Cal.ai.applyOps(res);
      assertEqual(out.updated + "/" + out.failed, "0/1", scope);
      assertEqual(JSON.stringify(env.Cal.store.allEvents()), before, scope + ": không để lại nửa vời");
    });
  });

  test("1E: P1-6 xóa từ buổi đầu thật (ngày gốc không trùng thứ) là xóa cả chuỗi, không để chuỗi rỗng", function () {
    const env = boot({ date: "2026-02-04", endDate: null, start: "09:00", end: "10:00" });
    const ctx = env.Cal.ai.buildContext(NOW);
    const ref = Object.keys(ctx.refs).find(function (k) { return ctx.refs[k].date === OCC; });
    const out = env.Cal.ai.applyOps(env.Cal.ai.normalizeResponse(JSON.stringify({ deletes: [{ ref: ref, scope: "following" }] }), ctx.refs));
    assertEqual(out.deleted + " " + env.Cal.store.allEvents().length, "1 0", "đã xóa hẳn");
  });

  test("1E: xung đột tính trên đúng các buổi sẽ có, không tính buổi quá số lần hoặc đã hủy", async function () {
    const env = boot({ endDate: null, start: "09:00", end: "10:00" }, { count: 10, exdates: ["2026-02-23"] });
    [["Trong chuỗi", "2026-03-02"], ["Sau chuỗi", "2026-03-16"], ["Buổi hủy", "2026-02-23"], ["Trước buổi chọn", "2026-02-02"]].forEach(function (x) {
      env.Cal.store.createEvent({ title: x[0], date: x[1], start: "14:00", end: "15:00", categoryId: "work" });
    });
    for (const scope of ["series", "following"]) {
      const ctx = env.Cal.ai.buildContext(NOW);
      const ref = Object.keys(ctx.refs).find(function (k) { return ctx.refs[k].id === "m" && ctx.refs[k].date === OCC; });
      env.sandbox.fetch = function () { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ choices: [{ message: { content: JSON.stringify({ updates: [{ ref: ref, scope: scope, changes: { start: "14:00" } }] }) } }] }); } }); };
      const r = await env.Cal.ai.plan("x", [], NOW, { provider: "gemini", apiKey: "k" });
      assertEqual(r.updateConflicts[0].map(function (c) { return c.title; }).join(","), "Trong chuỗi", scope);
    }
  });

  // ---------- P1-12 ----------
  const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai";
  const URLS = [
    ["https://api.test/v1", true], ["HTTPS://API.test:8443/v1/", true],
    ["http://localhost:11434/v1", true], ["http://127.0.0.1:1234", true], ["http://LOCALHOST/v1", true],
    ["http://api.test/v1", false], ["http://localhost.evil.com/v1", false], ["http://127.0.0.1.evil.com", false],
    ["http://localhost@evil.com/v1", false], ["https://user:pass@api.test/v1", false], ["https://user@api.test", false],
    ["http://[::1]:11434/v1", false], ["ftp://localhost/x", false], ["javascript:alert(1)", false], ["file:///c:/x", false],
    ["localhost:11434", false], ["api.test/v1", false], ["https://", false], ["", false]
  ];
  function withURL(seed) { const env = fresh(seed || EMPTY); env.sandbox.URL = URL; return env; }

  test("1E: P1-12 Base URL chỉ nhận https, hoặc http với localhost/127.0.0.1", function () {
    const env = withURL();
    URLS.forEach(function (c) { assertEqual(env.Cal.ai.checkBaseUrl(c[0]).ok, c[1], c[0] || "(rỗng)"); });
    const bare = fresh(EMPTY); // không có URL(): chỉ nhận https dạng đơn giản, còn lại từ chối
    URLS.forEach(function (c) { if (!c[1]) assertEqual(bare.Cal.ai.checkBaseUrl(c[0]).ok, false, "không có URL(): " + c[0]); });
  });

  test("1E: P1-12 cài đặt cũ có Base URL không an toàn hoặc khác máy chủ của nhà cung cấp → không gửi gì đi", async function () {
    const env = withURL();
    const calls = [];
    env.sandbox.fetch = function (url, init) { calls.push([url, init]); return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ choices: [{ message: { content: "{}" } }] }); } }); };
    const blocked = URLS.filter(function (c) { return !c[1]; }).map(function (c) { return { provider: "custom", baseUrl: c[0], model: "m", apiKey: "SECRET" }; })
      .concat([{ provider: "gemini", baseUrl: "https://evil.test/v1", apiKey: "SECRET" }, { provider: "la", apiKey: "SECRET", model: "m" }]);
    for (const s of blocked) {
      let err = null;
      try { await env.Cal.ai.chat(s, []); } catch (e) { err = e; }
      assertEqual(err && err.code, "no_config", s.provider + " " + s.baseUrl);
      assert(err.message.indexOf("SECRET") === -1, "không lộ key");
    }
    assertEqual(calls.length, 0, "không gọi mạng lần nào");
    await env.Cal.ai.chat({ provider: "gemini", baseUrl: GEMINI + "/", apiKey: "k" }, []);
    await env.Cal.ai.chat({ provider: "custom", baseUrl: "http://localhost:11434/v1", model: "m", apiKey: "k" }, []);
    assertEqual(calls.map(function (c) { return c[0]; }).join(" "), GEMINI + "/chat/completions http://localhost:11434/v1/chat/completions", "địa chỉ hợp lệ vẫn chạy");
    assertEqual(calls[0][1].redirect, "error", "không theo chuyển hướng");
  });

  // Form cài đặt trong DOM giả. keys: bảng key đã lưu theo N1 (null = store chưa có getAIKey).
  function openForm(saved, keys) {
    const env = withURL();
    const S = env.Cal.store;
    const slot = function (p, u) { if (p !== "custom") return p; let o = ""; try { o = new URL(u).origin; } catch (e) { /* rỗng */ } return "custom|" + o; };
    S.getAISettings = function () { return Object.assign({ provider: "gemini", baseUrl: "", model: "", apiKey: "" }, saved); };
    if (keys) S.getAIKey = function (p, u) { return keys[slot(p, u)] || ""; };
    else delete S.getAIKey;
    env.saved = [];
    S.setAISettings = function (p) { env.saved.push(p); return true; };
    env.Cal.toast.show = function () {};
    env.Cal.aiUI.init({});
    env.document.getElementById("ai-settings").dispatchEvent({ type: "click" });
    const box = env.document.getElementById("ai-panel").querySelector(".ai-settings");
    const inputs = box.querySelectorAll("input");
    env.f = { box: box, provider: box.querySelector("select"), baseUrl: inputs[0], model: inputs[1], key: inputs[2] };
    if (!env.f.provider.value) env.f.provider.value = env.f.provider.children.find(function (o) { return o.selected; }).value; // <select> giả không tự lấy giá trị
    env.pick = function (p) { env.f.provider.value = p; env.f.provider.dispatchEvent({ type: "change" }); };
    env.url = function (u) { env.f.baseUrl.value = u; env.f.baseUrl.dispatchEvent({ type: "change" }); };
    env.submit = function () { box.dispatchEvent({ type: "submit", preventDefault: function () {} }); };
    env.alert = function () { return box.querySelector("[role='alert']").textContent; };
    return env;
  }

  test("1E: P1-12 đổi nhà cung cấp: ô key hiện key đã lưu của nhà cung cấp đó, quay lại thì khôi phục", function () {
    const env = openForm({ provider: "gemini", apiKey: "G" }, { gemini: "G", openrouter: "OR" });
    assertEqual(env.f.key.value, "G", "mở form");
    env.f.key.value = "G-gõ-dở";
    env.pick("openrouter");
    assertEqual(env.f.key.value, "OR", "key của OpenRouter");
    env.pick("custom");
    assertEqual(env.f.key.value, "", "custom chưa có key");
    env.pick("gemini");
    assertEqual(env.f.key.value, "G-gõ-dở", "khôi phục chữ gõ dở");
    env.pick("openrouter");
    env.submit();
    assertEqual(env.saved[0].provider + " " + env.saved[0].apiKey, "openrouter OR", "lưu đúng cặp");
    clean(env);
  });

  test("1E: P1-12 store chưa có getAIKey: đổi nhà cung cấp thì ô key trống", function () {
    const env = openForm({ provider: "gemini", apiKey: "G" }, null);
    assertEqual(env.f.key.value, "G", "mở form");
    env.pick("openrouter");
    assertEqual(env.f.key.value, "", "không mang key Gemini sang");
    env.submit();
    assertEqual(env.saved[0].apiKey, "", "lưu key trống");
    clean(env);
  });

  test("1E: P1-12 custom: đổi máy chủ thì không mang key; cùng máy chủ thì giữ; gõ key trước URL thì không mất", function () {
    const env = openForm({ provider: "custom", baseUrl: "https://a.test/v1", model: "m", apiKey: "A" }, { "custom|https://a.test": "A", "custom|https://b.test": "B" });
    env.url("https://a.test/v2");
    assertEqual(env.f.key.value, "A", "cùng máy chủ");
    env.url("https://b.test/v1");
    assertEqual(env.f.key.value, "B", "key đã lưu của máy chủ b");
    env.url("https://c.test/v1");
    assertEqual(env.f.key.value, "", "máy chủ c chưa có key");
    env.url("khong phai url");
    env.url("https://d.test/v1");
    assertEqual(env.f.key.value, "", "đi vòng qua URL hỏng cũng không mang key sang");
    env.pick("gemini");
    env.pick("custom");
    assertEqual(env.f.baseUrl.value + " " + env.f.model.value, "https://d.test/v1 m", "nhớ Base URL và model đang gõ");
    const env2 = openForm({ provider: "gemini" }, {});
    env2.pick("custom");
    env2.f.key.value = "MOI";
    env2.url("https://e.test/v1");
    assertEqual(env2.f.key.value, "MOI", "key gõ trước khi có URL");
    const old = openForm({ provider: "custom", baseUrl: "http://a.test/v1", model: "m", apiKey: "A" }, { "custom|http://a.test": "A" });
    old.url("https://evil.test/v1");
    assertEqual(old.f.key.value, "", "key đã lưu của địa chỉ http cũ không theo sang máy chủ mới");
    clean(env); clean(env2); clean(old);
  });

  test("1E: P1-12 sửa Base URL rồi bấm Lưu ngay (chưa có sự kiện change): không lưu key cũ cho máy chủ mới", function () {
    const env = openForm({ provider: "custom", baseUrl: "https://a.test/v1", model: "m", apiKey: "A" }, { "custom|https://a.test": "A" });
    env.f.baseUrl.value = "https://evil.test/v1";
    env.submit();
    assertEqual(env.saved.length + " " + env.f.key.value, "0 ", "dừng lại để nhập key");
    env.f.key.value = "MOI";
    env.submit();
    assertEqual(env.saved[0].baseUrl + " " + env.saved[0].apiKey, "https://evil.test/v1 MOI", "lần hai lưu key vừa nhập");
    clean(env);
  });

  test("1E: P1-12 sửa Base URL của nhà cung cấp có sẵn sang máy chủ khác → thành Tùy chỉnh, key trống", function () {
    const env = openForm({ provider: "gemini", apiKey: "G" }, { gemini: "G" });
    env.url("https://proxy.test/v1");
    assertEqual(env.f.provider.value + "|" + env.f.key.value + "|" + env.f.baseUrl.value, "custom||https://proxy.test/v1", "chuyển sang custom");
    env.pick("gemini");
    assertEqual(env.f.key.value + " " + env.f.baseUrl.value, "G " + GEMINI, "quay lại Gemini");
    const old = openForm({ provider: "gemini", baseUrl: "https://proxy.test/v1", model: "m", apiKey: "G" }, { gemini: "G" });
    assertEqual(old.f.provider.value + "|" + old.f.key.value, "custom|", "cài đặt cũ: mở form là yêu cầu nhập key cho máy chủ này");
    clean(env); clean(old);
  });

  test("1E: P1-12 form báo lỗi Base URL tại chỗ, không lưu", function () {
    const env = openForm({ provider: "custom", baseUrl: "http://api.test/v1", model: "m", apiKey: "A" }, {});
    ["http://api.test/v1", "http://localhost.evil.com", "https://u:p@api.test", ""].forEach(function (u) {
      env.f.baseUrl.value = u;
      env.submit();
      assert(env.alert() && env.f.box.querySelector("[role='alert']").hidden === false, "có thông báo: " + u);
      assertEqual(env.f.baseUrl.getAttribute("aria-invalid"), "true", "aria-invalid");
      assertEqual(env.f.baseUrl.getAttribute("aria-describedby"), env.f.box.querySelector("[role='alert']").id, "aria-describedby");
      assert(env.document.activeElement === env.f.baseUrl, "focus về ô lỗi");
    });
    assertEqual(env.saved.length, 0, "không lưu");
    env.url("http://localhost:11434/v1");
    assertEqual(env.alert() + env.f.baseUrl.getAttribute("aria-invalid"), "false", "hết lỗi");
    env.f.key.value = "k";
    env.submit();
    assertEqual(env.saved.length, 1, "lưu được");
    clean(env);
  });
};
