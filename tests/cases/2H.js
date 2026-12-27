// 2H: Cal.eventForm thuần (buildEventPatch + shiftEndTimeOnStartChange + scopeDateDefaults),
// tách nhỏ js/modal.js <= 200 dòng/hàm và gỡ phụ thuộc trực tiếp Cal.audio / Cal.interactions.
const fs = require("fs");
const path = require("path");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY, runModule } = t;
  const ROOT = path.resolve(__dirname, "..", "..");

  function boot(options) {
    const env = fresh(EMPTY, options);
    if (!env.Cal.eventForm) runModule(env.sandbox, "event-form.js");
    return env;
  }

  function modalPage(options) {
    const env = boot(options);
    const { Cal, document: doc } = env;
    env.root = doc.createElement("div");
    env.root.id = "modal-root";
    env.root.classList.add("hidden");
    doc.body.appendChild(env.root);
    env.opener = doc.createElement("button");
    env.opener.id = "opener-2h";
    doc.body.appendChild(env.opener);
    env.opener.focus();

    env.toasts = [];
    Cal.toast.show = function (msg, o) { env.toasts.push({ msg: msg, o: o || {} }); return { dismiss: function () {} }; };

    env.pickers = {};
    ["createDatePicker", "createTimePicker", "createSelect"].forEach(function (name) {
      const real = Cal.pickers[name];
      Cal.pickers[name] = function (o) { const p = real(o); env.pickers[o.id] = p; return p; };
    });

    env.btn = function (text) { return env.root.querySelectorAll("button").find(function (b) { return b.textContent === text; }); };
    env.click = function (text) { const b = env.btn(text); assert(b, "có nút " + text); b.dispatchEvent({ type: "click", preventDefault: function () {} }); };
    env.pick = function (id, value) {
      const p = env.pickers[id];
      p.value = value;
      if (/start|end-input/.test(id)) p.dispatchEvent({ type: "input" });
      p.dispatchEvent({ type: "change" });
    };
    env.scope = function (value) {
      const radios = env.root.querySelectorAll("input").filter(function (r) { return r.name === "editScope"; });
      radios.forEach(function (r) { r.checked = r.value === value; });
      radios.find(function (r) { return r.checked; }).dispatchEvent({ type: "change" });
    };
    env.submit = function () { env.root.querySelector(".modal-form").dispatchEvent({ type: "submit", preventDefault: function () {} }); };
    env.clean = function () { assertEqual(doc._listenerErrors.map(String).join("; "), "", "không có lỗi trong listener"); };
    return env;
  }

  // ==================== Table-driven: buildEventPatch (3 scopes × 7 variants) ====================
  test("2H: buildEventPatch ma trận 3 phạm vi × 7 biến thể (normal, allDay, overnight, multi-day, count, until, byWeekdays)", function () {
    const { Cal } = boot();
    const ef = Cal.eventForm;

    const scopes = [
      { scope: "single", expectedAction: "detachOccurrence", expectedScope: "single", occDate: "2026-02-09", anchorDate: "2026-02-09" },
      { scope: "future", expectedAction: "splitSeries", expectedScope: "future", occDate: "2026-02-09", anchorDate: "2026-02-09" },
      { scope: "series", expectedAction: "update", expectedScope: "series", occDate: "2026-02-09", anchorDate: "2026-01-05" }
    ];

    const variants = [
      {
        name: "normal",
        masterExtra: { start: "09:00", end: "10:00", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], until: null } },
        form: function (s) {
          return { date: s.anchorDate, endDate: s.anchorDate, allDay: false, start: "10:00", end: "11:30", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], endMode: "never" } };
        },
        check: function (res, s) {
          assertEqual(res.patch.date, s.anchorDate);
          assertEqual(res.patch.endDate, null);
          assertEqual(res.patch.allDay, false);
          assertEqual(res.patch.start, "10:00");
          assertEqual(res.patch.end, "11:30");
          if (s.scope === "single") assertEqual(res.patch.recurrence, null);
          else assertEqual(res.patch.recurrence.freq, "weekly");
        }
      },
      {
        name: "allDay",
        masterExtra: { allDay: true, start: "00:00", end: "23:59", recurrence: { freq: "daily", interval: 1, until: null } },
        form: function (s) {
          return { date: s.anchorDate, endDate: null, allDay: true, start: "09:00", end: "09:00", recurrence: { freq: "daily", interval: 1, endMode: "never" } };
        },
        check: function (res) {
          assertEqual(res.patch.allDay, true);
          assertEqual(res.patch.start, "00:00");
          assertEqual(res.patch.end, "23:59");
          assertEqual(res.patch.endDate, null);
        }
      },
      {
        name: "overnight 22:00-06:00",
        masterExtra: { start: "22:00", end: "06:00", endDate: "2026-01-06", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], until: null } },
        form: function (s) {
          return { date: s.anchorDate, endDate: ef.shiftISO(s.anchorDate, 1), allDay: false, start: "22:00", end: "06:00", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], endMode: "never" } };
        },
        check: function (res, s) {
          assertEqual(res.patch.date, s.anchorDate);
          assertEqual(res.patch.endDate, ef.shiftISO(s.anchorDate, 1));
          assertEqual(res.patch.start, "22:00");
          assertEqual(res.patch.end, "06:00");
        }
      },
      {
        name: "multi-day",
        masterExtra: { allDay: true, start: "00:00", end: "23:59", endDate: "2026-01-07", recurrence: { freq: "monthly", interval: 1, until: null } },
        form: function (s) {
          // Bỏ trống endDate (undefined) -> tự giữ đúng khoảng 2 ngày của master theo phạm vi
          return { date: s.anchorDate, allDay: true, start: "00:00", end: "23:59", recurrence: { freq: "monthly", interval: 1, endMode: "never" } };
        },
        check: function (res, s) {
          assertEqual(res.patch.date, s.anchorDate);
          assertEqual(res.patch.endDate, ef.shiftISO(s.anchorDate, 2));
        }
      },
      {
        name: "with count",
        masterExtra: { start: "09:00", end: "10:00", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], count: 10, exdates: ["2026-01-19", "2026-02-23"] } },
        form: function (s) {
          return { date: s.anchorDate, endDate: s.anchorDate, allDay: false, start: "09:00", end: "10:00", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], endMode: "count", count: 10 } };
        },
        check: function (res, s) {
          if (s.scope === "single") {
            assertEqual(res.patch.recurrence, null);
          } else {
            assertEqual(res.patch.recurrence.count, 10);
            assertEqual(res.patch.recurrence.until, null);
            if (s.scope === "series") assertEqual(res.patch.recurrence.exdates.join(","), "2026-01-19,2026-02-23");
            if (s.scope === "future") assertEqual(res.patch.recurrence.exdates.join(","), "2026-02-23");
          }
        }
      },
      {
        name: "with until",
        masterExtra: { start: "09:00", end: "10:00", recurrence: { freq: "daily", interval: 2, until: "2026-03-31" } },
        form: function (s) {
          return { date: s.anchorDate, endDate: s.anchorDate, allDay: false, start: "09:00", end: "10:00", recurrence: { freq: "daily", interval: 2, endMode: "until", until: "2026-04-30" } };
        },
        check: function (res, s) {
          if (s.scope === "single") assertEqual(res.patch.recurrence, null);
          else {
            assertEqual(res.patch.recurrence.freq, "daily");
            assertEqual(res.patch.recurrence.interval, 2);
            assertEqual(res.patch.recurrence.until, "2026-04-30");
          }
        }
      },
      {
        name: "with byWeekdays",
        masterExtra: { start: "14:00", end: "15:00", recurrence: { freq: "weekly", interval: 2, byWeekdays: [1, 3, 5], until: null } },
        form: function (s) {
          return { date: s.anchorDate, endDate: s.anchorDate, allDay: false, start: "14:00", end: "15:00", recurrence: { freq: "weekly", interval: 2, byWeekdays: [1, 3, 5, 3], endMode: "never" } };
        },
        check: function (res, s) {
          if (s.scope === "single") assertEqual(res.patch.recurrence, null);
          else {
            assertEqual(res.patch.recurrence.interval, 2);
            assertEqual(res.patch.recurrence.byWeekdays.join(","), "1,3,5");
          }
        }
      }
    ];

    scopes.forEach(function (sc) {
      variants.forEach(function (v) {
        const master = Object.assign({ id: "ev-1", title: "Gốc", date: "2026-01-05", categoryId: "work", description: "" }, v.masterExtra);
        const input = Object.assign({
          mode: "edit",
          scope: sc.scope,
          masterEvent: master,
          occDate: sc.occDate,
          title: "  " + v.name + "  ",
          categoryId: "study",
          description: "Ghi chú"
        }, v.form(sc));
        const res = ef.buildEventPatch(input);
        assertEqual(res.ok, true, sc.scope + " × " + v.name + " phải hợp lệ: " + (res.error || ""));
        assertEqual(res.action, sc.expectedAction, sc.scope + " × " + v.name + " action");
        assertEqual(res.scope, sc.expectedScope, sc.scope + " × " + v.name + " scope");
        assertEqual(res.patch.title, v.name, sc.scope + " × " + v.name + " trim title");
        assertEqual(res.patch.categoryId, "study", sc.scope + " × " + v.name + " categoryId");
        v.check(res, sc);
      });
    });
  });

  test("2H: buildEventPatch cho chế độ create, scheduleTask, yearly và alias scope", function () {
    const { Cal } = boot();
    const ef = Cal.eventForm;

    const c1 = ef.buildEventPatch({ mode: "create", title: "Sinh nhật", date: "2026-05-10", allDay: true, categoryId: "personal", recurrence: { freq: "yearly", interval: 1 } });
    assertEqual(c1.ok, true);
    assertEqual(c1.action, "create");
    assertEqual(c1.patch.recurrence.freq, "yearly");
    assertEqual(c1.patch.start, "00:00");
    assertEqual(c1.patch.end, "23:59");

    const c2 = ef.buildEventPatch({ mode: "new", taskId: "task-9", title: "Làm báo cáo", date: "2026-05-10", start: "09:00", end: "10:00", categoryId: "work" });
    assertEqual(c2.ok, true);
    assertEqual(c2.action, "scheduleTask");

    // Alias "occurrence" / "following" tương đương "single" / "future"
    const master = { id: "m1", title: "Họp", date: "2026-01-05", start: "09:00", end: "10:00", recurrence: { freq: "weekly", interval: 1, until: "2026-02-09" } };
    const single = ef.buildEventPatch({
      mode: "edit", scope: "occurrence", masterEvent: master, occDate: "2026-02-09",
      title: "Họp dời", date: "2026-02-12", start: "09:00", end: "10:00",
      // until ẩn nhỏ hơn ngày mới nhưng scope single không được chặn
      recurrence: { freq: "weekly", interval: 1, endMode: "until", until: "2026-02-09" }
    });
    assertEqual(single.ok, true, "single bỏ qua lỗi ô lặp ẩn");
    assertEqual(single.action, "detachOccurrence");
    assertEqual(single.patch.recurrence, null);

    const future = ef.buildEventPatch({
      mode: "edit", scope: "following", masterEvent: master, occDate: "2026-02-09",
      title: "Họp mới", date: "2026-02-09", start: "09:00", end: "10:00",
      recurrence: { freq: "weekly", interval: 1, endMode: "never" }
    });
    assertEqual(future.ok, true);
    assertEqual(future.action, "splitSeries");
  });

  test("2H: buildEventPatch các trường hợp lỗi validation", function () {
    const { Cal } = boot();
    const ef = Cal.eventForm;
    const base = { mode: "create", title: "Hợp lệ", date: "2026-06-10", start: "09:00", end: "10:00", categoryId: "work", description: "" };

    const cases = [
      { name: "tiêu đề rỗng", patch: { title: "   " }, field: "title" },
      { name: "tiêu đề quá 120 ký tự", patch: { title: "a".repeat(121) }, field: "title" },
      { name: "ngày sai định dạng", patch: { date: "2026-02-30" }, field: "date" },
      { name: "ngày kết thúc < ngày bắt đầu", patch: { endDate: "2026-06-09" }, field: "endDate" },
      { name: "giờ bắt đầu sai", patch: { start: "25:00" }, field: "start" },
      { name: "giờ kết thúc sai", patch: { end: "xx:yy" }, field: "end" },
      { name: "giờ kết thúc <= bắt đầu cùng ngày", patch: { start: "10:00", end: "10:00" }, field: "end" },
      { name: "mô tả quá 2000 ký tự", patch: { description: "x".repeat(2001) }, field: "description" },
      { name: "interval ngoài 1..365", patch: { recurrence: { freq: "daily", interval: 0 } }, field: "recurrenceInterval" },
      { name: "interval > 365", patch: { recurrence: { freq: "daily", interval: 366 } }, field: "recurrenceInterval" },
      { name: "until sai ngày", patch: { recurrence: { freq: "daily", interval: 1, endMode: "until", until: "bad" } }, field: "recurrenceUntil" },
      { name: "until < date", patch: { recurrence: { freq: "daily", interval: 1, endMode: "until", until: "2026-06-09" } }, field: "recurrenceUntil" },
      { name: "count ngoài 1..999", patch: { recurrence: { freq: "daily", interval: 1, endMode: "count", count: 1000 } }, field: "recurrenceCount" }
    ];

    cases.forEach(function (c) {
      const res = ef.buildEventPatch(Object.assign({}, base, c.patch));
      assertEqual(res.ok, false, c.name + " phải thất bại");
      assertEqual(res.field, c.field, c.name + " đúng field");
      assert(typeof res.error === "string" && res.error.length > 0, c.name + " có thông báo lỗi");
    });
  });

  test("2H: shiftEndTimeOnStartChange giữ thời lượng qua đêm và không bao giờ sinh giờ âm", function () {
    const { Cal } = boot();
    const ef = Cal.eventForm;

    // 22:00-02:00 (qua đêm) đổi sang 10:00 → 14:00 cùng ngày, không ra "-10:00"
    const r1 = ef.shiftEndTimeOnStartChange("10:00", "22:00", "02:00", "2026-01-05", "2026-01-06");
    assertEqual(r1.end, "14:00");
    assertEqual(r1.endDate, "2026-01-05");
    assertEqual(r1.spanDays, 0);
    assertEqual(r1.endDateChanged, true);

    // Đổi sang 20:00 giữ 4 tiếng → 00:00 ngày hôm sau
    const r2 = ef.shiftEndTimeOnStartChange("20:00", "22:00", "02:00", "2026-01-05", "2026-01-06");
    assertEqual(r2.end, "00:00");
    assertEqual(r2.endDate, "2026-01-06");
    assertEqual(r2.spanDays, 1);

    // Sự kiện cùng ngày 09:00-10:00 đổi sang 23:30 → chặn ở 23:59
    const r3 = ef.shiftEndTimeOnStartChange("23:30", "09:00", "10:00", "2026-01-05", "2026-01-05");
    assertEqual(r3.end, "23:59");
    assertEqual(r3.endDate, "2026-01-05");

    // Khoảng âm (22:00-02:00 nhưng cùng ngày) → trả null, không sinh giờ âm
    assertEqual(ef.shiftEndTimeOnStartChange("10:00", "22:00", "02:00", "2026-01-05", "2026-01-05"), null);
    // Đã chốt endDate hoặc end hoặc allDay → trả null
    assertEqual(ef.shiftEndTimeOnStartChange("10:00", "22:00", "02:00", "2026-01-05", "2026-01-06", { userEditedEndDate: true }), null);
    assertEqual(ef.shiftEndTimeOnStartChange("10:00", "09:00", "10:00", "2026-01-05", "2026-01-05", { userEditedEnd: true }), null);
    assertEqual(ef.shiftEndTimeOnStartChange("10:00", "09:00", "10:00", "2026-01-05", "2026-01-05", { allDay: true }), null);
  });

  // ==================== Static checks ====================
  test("2H: static — longestFunction(js/modal.js) <= 200 dòng, không có Cal.audio / Cal.interactions, event-form.js thuần", function () {
    const modalSrc = fs.readFileSync(path.join(ROOT, "js", "modal.js"), "utf8");
    const lines = modalSrc.split(/\r?\n/);
    let best = { name: "", lines: 0 };
    lines.forEach(function (l, i) {
      const m = /^( *)(?:async )?function (\w+)\(/.exec(l);
      if (!m || /\}\s*$/.test(l)) return;
      const end = lines.findIndex(function (x, j) { return j > i && x.indexOf(m[1] + "}") === 0; });
      if (end - i + 1 > best.lines) best = { name: m[2], lines: end - i + 1 };
    });
    assert(best.lines > 0 && best.lines <= 200, "hàm dài nhất trong js/modal.js là " + best.name + " (" + best.lines + " dòng), phải <= 200");
    assert(!/\bCal\s*\.\s*audio\b/.test(modalSrc), "js/modal.js không được gọi trực tiếp Cal.audio");
    assert(!/\bCal\s*\.\s*interactions\b/.test(modalSrc), "js/modal.js không được gọi trực tiếp Cal.interactions");

    const efSrc = fs.readFileSync(path.join(ROOT, "js", "event-form.js"), "utf8");
    assert(!/\bdocument\b/.test(efSrc), "js/event-form.js không được chạm DOM");
    assert(!/\bCal\s*\.\s*store\b/.test(efSrc), "js/event-form.js không được phụ thuộc Cal.store");
    assert(!/\blocalStorage\b/.test(efSrc), "js/event-form.js không được chạm localStorage");
  });

  // ==================== Integration: Cal.modal hooks + Cal.eventForm delegation ====================
  test("2H: integration — Cal.modal.setHooks kích hoạt onSfx và onCancelGhost đúng lúc", function () {
    const env = modalPage();
    const { Cal, document: doc } = env;
    const sfxCalls = [];
    let cancelGhostCalls = 0;
    Cal.modal.setHooks({
      onSfx: function (name) { sfxCalls.push(name); },
      onCancelGhost: function () { cancelGhostCalls++; }
    });

    // 1. scheduleTask qua openNew → onSfx("drop")
    const task = Cal.store.addTask({ title: "Viết tài liệu", durationMin: 60, categoryId: "work" });
    Cal.modal.openNew({ date: "2026-03-10", start: "09:00", end: "10:00", title: task.title, taskId: task.id });
    env.submit();
    env.clean();
    assertEqual(sfxCalls.join(","), "drop", "lên lịch task gọi onSfx('drop')");

    // 2. toggleEventCompleted trong openView → onSfx("check")
    const scheduledEv = Cal.store.allEvents()[0];
    Cal.modal.openView(scheduledEv.id, scheduledEv.date);
    env.click("Đánh dấu hoàn thành");
    env.clean();
    assertEqual(sfxCalls.join(","), "drop,check", "đánh dấu hoàn thành gọi onSfx('check')");
    Cal.modal.close();

    // 3. openQuick: Hủy, Esc, nền, Tùy chọn khác và Lưu đều gọi onCancelGhost
    const rect = { left: 0, right: 10, top: 0, bottom: 10 };
    Cal.modal.openQuick({ date: "2026-03-10", start: "11:00", end: "12:00", anchorRect: rect, dateLabel: "10/03" });
    env.click("Hủy");
    assertEqual(cancelGhostCalls, 1, "Hủy gọi onCancelGhost");

    Cal.modal.openQuick({ date: "2026-03-10", start: "11:00", end: "12:00", anchorRect: rect, dateLabel: "10/03" });
    env.root.dispatchEvent({ type: "keydown", key: "Escape" });
    assertEqual(cancelGhostCalls, 2, "Esc gọi onCancelGhost");

    Cal.modal.openQuick({ date: "2026-03-10", start: "11:00", end: "12:00", anchorRect: rect, dateLabel: "10/03" });
    env.root.querySelector(".modal-backdrop").dispatchEvent({ type: "click" });
    assertEqual(cancelGhostCalls, 3, "bấm nền gọi onCancelGhost");

    Cal.modal.openQuick({ date: "2026-03-10", start: "11:00", end: "12:00", anchorRect: rect, dateLabel: "10/03" });
    doc.getElementById("modal-quick-title-input").value = "Nhanh";
    env.submit();
    assertEqual(cancelGhostCalls, 4, "Lưu nhanh gọi onCancelGhost");
    assert(Cal.store.allEvents().some(function (e) { return e.title === "Nhanh"; }), "đã lưu sự kiện nhanh");
    env.clean();
  });

  test("2H: integration — modal.js ủy quyền cho Cal.eventForm.buildEventPatch và shiftEndTimeOnStartChange", function () {
    const env = modalPage();
    const { Cal, document: doc } = env;
    let buildCalls = 0;
    let shiftCalls = 0;
    const origBuild = Cal.eventForm.buildEventPatch;
    const origShift = Cal.eventForm.shiftEndTimeOnStartChange;
    Cal.eventForm.buildEventPatch = function (s) { buildCalls++; return origBuild(s); };
    Cal.eventForm.shiftEndTimeOnStartChange = function () { shiftCalls++; return origShift.apply(null, arguments); };

    const ev = Cal.store.createEvent({
      title: "Họp đêm", date: "2026-01-05", endDate: "2026-01-06", start: "22:00", end: "02:00",
      categoryId: "work", description: "", recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], until: null }
    });
    Cal.modal.openView(ev.id, "2026-02-09");
    env.click("Sửa");
    env.scope("occurrence");
    env.pick("modal-start-input", "10:00");
    assertEqual(env.pickers["modal-end-input"].value, "14:00");
    assertEqual(env.pickers["modal-enddate-input"].value, "2026-02-09");
    doc.getElementById("modal-title-input").value = "Họp sáng";
    env.submit();
    env.clean();

    assert(shiftCalls >= 1, "đã gọi Cal.eventForm.shiftEndTimeOnStartChange");
    assert(buildCalls >= 1, "đã gọi Cal.eventForm.buildEventPatch");
    const detached = Cal.store.eventsForDate("2026-02-09");
    assertEqual(detached.length, 1);
    assertEqual(detached[0].title, "Họp sáng");
    assertEqual(detached[0].start, "10:00");
    assertEqual(detached[0].end, "14:00");
    assertEqual(detached[0].endDate, undefined);
  });
};
