// 1A: form chuỗi lặp (P0-1, P1-6), sự kiện mất giữa lúc sửa (P1-7), giờ qua đêm, focus của mọi hộp thoại.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const GONE = "Sự kiện này đã bị xóa ở nơi khác";

  // Trang giả: nút trước, #modal-root, nút mở hộp, nút sau. Ghi lại picker, toast và listener của document.
  function page(options) {
    const env = fresh(EMPTY, options);
    const { Cal, document: doc } = env;
    const add = function (tag, id) { const el = doc.createElement(tag); if (id) el.id = id; doc.body.appendChild(el); return el; };
    add("button", "before");
    env.root = add("div", "modal-root");
    env.root.classList.add("hidden");
    env.opener = add("button", "opener");
    add("button", "after");
    env.opener.focus();
    env.toasts = [];
    Cal.toast.show = function (msg, o) { env.toasts.push({ msg: msg, o: o || {} }); return { dismiss: function () {} }; };
    env.pickers = {};
    ["createDatePicker", "createTimePicker", "createSelect"].forEach(function (name) {
      const real = Cal.pickers[name];
      Cal.pickers[name] = function (o) { const p = real(o); env.pickers[o.id] = p; return p; };
    });
    env.docKeys = [];
    doc.addEventListener = function (type, fn) { if (type === "keydown") env.docKeys.push(fn); };
    doc.removeEventListener = function (type, fn) { if (type === "keydown") env.docKeys = env.docKeys.filter(function (f) { return f !== fn; }); };
    env.btn = function (text) { return env.root.querySelectorAll("button").find(function (b) { return b.textContent === text; }); };
    env.click = function (text) { const b = env.btn(text); assert(b, "có nút " + text); b.dispatchEvent({ type: "click", preventDefault: function () {} }); };
    // Người dùng chọn trong popover: gán giá trị rồi phát sự kiện, đóng popover phát change thêm lần nữa.
    env.pick = function (id, value) {
      const p = env.pickers[id];
      p.value = value;
      if (/start|end-input/.test(id)) p.dispatchEvent({ type: "input" });
      p.dispatchEvent({ type: "change" });
      p.dispatchEvent({ type: "change" });
    };
    env.val = function (id) { return env.pickers[id].value; };
    env.scope = function (value) {
      const radios = env.root.querySelectorAll("input").filter(function (r) { return r.name === "editScope"; });
      radios.forEach(function (r) { r.checked = r.value === value; });
      radios.find(function (r) { return r.checked; }).dispatchEvent({ type: "change" });
    };
    env.title = function (text) { doc.getElementById("modal-title-input").value = text; };
    env.submit = function () { env.root.querySelector(".modal-form").dispatchEvent({ type: "submit", preventDefault: function () {} }); };
    env.edit = function (ev, occ) { Cal.modal.openView(ev.id, occ || ev.date); env.click("Sửa"); };
    env.hidden = function () { return env.root.classList.contains("hidden"); };
    env.clean = function () { assertEqual(doc._listenerErrors.map(String).join("; "), "", "không có lỗi trong listener"); };
    env.titles = function (iso) { return Cal.store.eventsForDate(iso).map(function (e) { return e.title; }).join("|"); };
    return env;
  }
  function make(env, extra) {
    const ev = env.Cal.store.createEvent(Object.assign({ title: "Gốc", date: "2026-01-05", start: "09:00", end: "10:00", categoryId: "work", description: "" }, extra));
    assert(ev, "tạo được sự kiện mẫu");
    return ev;
  }
  const weekly = function (extra) { return Object.assign({ freq: "weekly", interval: 1, byWeekdays: [1], until: null }, extra); };

  // ==================== P0-1: phạm vi sửa ====================
  test("1A: đổi phạm vi dời cả Ngày kết thúc, giữ đúng số ngày của sự kiện gốc", function () {
    const env = page();
    const ev = make(env, { start: "22:00", end: "02:00", endDate: "2026-01-06", recurrence: weekly() });
    env.edit(ev, "2026-02-09");
    const dates = function () { return env.val("modal-date-input") + "→" + env.val("modal-enddate-input"); };
    assertEqual(dates(), "2026-01-05→2026-01-06", "mở form: cả chuỗi");
    env.scope("occurrence");
    assertEqual(dates(), "2026-02-09→2026-02-10", "chỉ buổi này");
    env.scope("series");
    assertEqual(dates(), "2026-01-05→2026-01-06", "quay lại cả chuỗi");
    env.scope("following");
    assertEqual(dates(), "2026-02-09→2026-02-10", "từ buổi này");
    env.clean();
  });

  test("1A: sửa một buổi qua đêm giữ taskId, completed, một lần ghi", function () {
    const env = page();
    const ev = make(env, { start: "22:00", end: "02:00", endDate: "2026-01-06", recurrence: weekly(), taskId: "task-1", completed: true });
    env.edit(ev, "2026-02-09");
    env.scope("occurrence");
    env.title("Đã sửa");
    let writes = 0;
    env.localStorage.onChange = function (k) { if (k === "calendar.v1") writes++; };
    env.submit();
    env.clean();
    assertEqual(writes, 1, "ghi đúng một lần");
    assert(env.hidden(), "hộp đã đóng");
    const single = env.Cal.store.allEvents().find(function (e) { return e.id !== ev.id; });
    assertEqual([single.title, single.date, single.endDate, single.start, single.end, single.taskId, single.completed, single.recurrence].join(),
      "Đã sửa,2026-02-09,2026-02-10,22:00,02:00,task-1,true,", "buổi tách ra");
    assertEqual(env.Cal.store.allEvents().find(function (e) { return e.id === ev.id; }).recurrence.exdates.join(), "2026-02-09", "chuỗi gốc loại đúng buổi đó");
  });

  test("1A: dời một buổi ra sau ngày hết chuỗi không bị ô lặp đang ẩn chặn lại", function () {
    const env = page();
    const ev = make(env, { recurrence: weekly({ until: "2026-02-09" }) });
    env.edit(ev, "2026-02-09");
    env.scope("occurrence");
    env.pick("modal-date-input", "2026-02-11");
    env.submit();
    env.clean();
    assert(env.hidden(), "lưu được");
    assertEqual(env.titles("2026-02-09") + "/" + env.titles("2026-02-11"), "/Gốc", "đã dời sang 11/02");
  });

  test("1A: đổi ô Ngày bằng tay kéo Ngày kết thúc theo cùng độ dài", function () {
    const env = page();
    const ev = make(env, { allDay: true, start: "00:00", end: "23:59", endDate: "2026-01-07" });
    env.edit(ev);
    env.pick("modal-date-input", "2026-03-30");
    assertEqual(env.val("modal-enddate-input"), "2026-04-01", "vẫn 3 ngày");
    env.pick("modal-enddate-input", "2026-04-05");
    env.pick("modal-date-input", "2026-03-31");
    assertEqual(env.val("modal-enddate-input"), "2026-04-05", "đã tự sửa thì không đè");
    env.pick("modal-date-input", "2026-05-01");
    assert(env.val("modal-enddate-input") >= "2026-05-01", "nhỏ hơn ngày bắt đầu thì phải dời");
    env.submit();
    env.clean();
    assert(env.hidden(), "lưu được");
  });

  test("1A: đã tự sửa Ngày kết thúc rồi đổi phạm vi thì giữ số ngày người dùng chọn", function () {
    const env = page();
    const ev = make(env, { recurrence: weekly() });
    env.edit(ev, "2026-02-09");
    env.pick("modal-enddate-input", "2026-01-06");
    env.scope("occurrence");
    assertEqual(env.val("modal-enddate-input"), "2026-02-10", "vẫn dài thêm 1 ngày");
    env.scope("series");
    assertEqual(env.val("modal-enddate-input"), "2026-01-06", "không kéo cả chuỗi dài thêm một tháng");
  });

  // ==================== P1-6: tách chuỗi ====================
  test("1A: chuỗi 10 buổi tách ở buổi 6 vẫn còn đúng 10 buổi", function () {
    const env = page();
    const ev = make(env, { recurrence: weekly({ count: 10 }) });
    env.edit(ev, "2026-02-09");
    env.scope("following");
    env.title("Phần sau");
    env.submit();
    env.clean();
    assert(env.hidden(), "lưu được");
    const all = env.Cal.store.eventsInRange("2026-01-01", "2026-12-31");
    assertEqual(all.length, 10, "tổng số buổi");
    assertEqual(all.filter(function (e) { return e.title === "Phần sau"; }).length, 5, "5 buổi sau");
    assertEqual(all[9].date, "2026-03-09", "buổi cuối như cũ");
  });

  test("1A: buổi đã hủy không sống lại khi sửa 'từ buổi này trở đi'", function () {
    const env = page();
    const ev = make(env, { recurrence: weekly({ count: 10, exdates: ["2026-01-19", "2026-02-23"] }) });
    env.edit(ev, "2026-02-09");
    env.scope("following");
    env.title("Phần sau");
    env.submit();
    env.clean();
    assertEqual(env.titles("2026-02-16"), "Phần sau", "đã lưu");
    assertEqual(env.titles("2026-02-23"), "", "buổi 23/02 vẫn hủy");
    assertEqual(env.titles("2026-01-19"), "", "buổi 19/01 vẫn hủy");
    assertEqual(env.Cal.store.eventsInRange("2026-01-01", "2026-12-31").length, 8, "10 buổi trừ 2 buổi đã hủy");
  });

  test("1A: 'từ buổi này trở đi' ở buổi đầu sửa thẳng chuỗi gốc", function () {
    const env = page();
    const ev = make(env, { recurrence: weekly({ count: 10 }) });
    env.edit(ev, "2026-01-05");
    env.scope("following");
    env.title("Mới");
    env.submit();
    env.clean();
    const all = env.Cal.store.allEvents();
    assertEqual(all.length, 1, "không sinh chuỗi thứ hai");
    assertEqual([all[0].id === ev.id, all[0].title, all[0].recurrence.count].join(), "true,Mới,10", "giữ id và số buổi");
  });

  test("1A: phạm vi 'toàn bộ chuỗi' giữ count và buổi đã hủy, kể cả buổi vừa hủy từ máy khác", function () {
    const env = page();
    const ev = make(env, { recurrence: weekly({ count: 10, exdates: ["2026-02-23"] }) });
    env.edit(ev, "2026-02-09");
    env.Cal.store.excludeOccurrence(ev.id, "2026-03-02");
    env.title("Cả chuỗi");
    env.submit();
    env.clean();
    const r = env.Cal.store.allEvents()[0].recurrence;
    assertEqual(r.count + "/" + r.exdates.join(), "10/2026-02-23,2026-03-02");
  });

  // ==================== P1-7: sự kiện mất giữa lúc sửa ====================
  function assertClosedGone(env, msg) {
    env.clean();
    assert(env.hidden(), "không để lớp phủ rỗng");
    assertEqual(env.root.children.length, 0, "hộp đã dọn");
    assertEqual(env.toasts.length, 1, "một toast");
    assert(env.toasts[0].msg.indexOf(msg || GONE) === 0, "đúng nguyên nhân: " + env.toasts[0].msg);
    assert(env.document.activeElement === env.opener, "trả focus");
  }

  test("1A: sự kiện bị xóa từ máy khác: Hủy, Lưu, Sửa, Xóa, Đánh dấu đều đóng gọn và báo đúng", function () {
    const run = function (extra, before, act) {
      const env = page();
      const ev = make(env, extra);
      env.Cal.modal.openView(ev.id, ev.date);
      before(env);
      assert(env.Cal.store.applyRemoteState({ events: [], settings: {} }) !== false, "áp bản từ đám mây");
      assertEqual(env.Cal.store.allEvents().length, 0, "sự kiện đã mất");
      act(env);
      assertClosedGone(env);
      assertEqual(env.Cal.store.allEvents().length, 0, "không tạo lại sự kiện");
    };
    const toForm = function (env) { env.click("Sửa"); };
    const none = function () {};
    run({}, toForm, function (env) { env.click("Hủy"); });
    run({}, toForm, function (env) { env.title("X"); env.submit(); });
    ["occurrence", "following", "series"].forEach(function (s) {
      run({ recurrence: weekly() }, function (env) { env.click("Sửa"); env.scope(s); }, function (env) { env.submit(); });
    });
    run({}, none, function (env) { env.click("Sửa"); });
    run({}, none, function (env) { env.click("Xóa"); });
    run({ recurrence: weekly() }, function (env) { env.click("Xóa"); }, function (env) { env.click("Xóa chỉ ngày này"); });
    run({ recurrence: weekly() }, function (env) { env.click("Xóa"); }, function (env) { env.click("Xóa toàn bộ chuỗi"); });
    run({ taskId: "t1" }, none, function (env) { env.click("Đánh dấu hoàn thành"); });
  });

  test("1A: buổi đang sửa vừa bị hủy ở máy khác thì báo đúng, không nói bộ nhớ đầy", function () {
    ["occurrence", "following"].forEach(function (s) {
      const env = page();
      const ev = make(env, { recurrence: weekly() });
      env.edit(ev, "2026-02-09");
      env.scope(s);
      env.Cal.store.excludeOccurrence(ev.id, "2026-02-09");
      env.submit();
      assertClosedGone(env, "Buổi này không còn trong chuỗi");
      assertEqual(env.Cal.store.allEvents().length, 1, "không tạo thêm gì");
    });
  });

  test("1A: lưu một buổi khi đầy bộ nhớ: báo đầy, giữ form, dữ liệu nguyên vẹn", function () {
    ["occurrence", "following", "series"].forEach(function (s) {
      const env = page();
      const ev = make(env, { recurrence: weekly({ count: 10 }) });
      env.edit(ev, "2026-02-09");
      env.scope(s);
      env.title("X");
      const before = JSON.stringify(env.Cal.store.allEvents());
      env.localStorage.quotaExceeded = true;
      env.submit();
      env.clean();
      assert(!env.hidden(), "form còn mở để thử lại");
      assert(/đã đầy/.test(env.toasts[0].msg), env.toasts[0].msg);
      assertEqual(JSON.stringify(env.Cal.store.allEvents()), before, "không đổi gì");
    });
  });

  test("1A: mở form lấy bản mới nhất của sự kiện, không đè bản vừa sửa ở máy khác", function () {
    const env = page();
    const ev = make(env);
    env.Cal.modal.openView(ev.id, ev.date);
    env.Cal.store.updateEvent(ev.id, { title: "Máy khác sửa" });
    env.click("Sửa");
    assertEqual(env.document.getElementById("modal-title-input").value, "Máy khác sửa");
  });

  // ==================== Giờ qua đêm ====================
  test("1A: sự kiện 22:00–02:00 đổi giờ bắt đầu giữ 4 tiếng, Ngày kết thúc đi theo", function () {
    const env = page();
    const ev = make(env, { start: "22:00", end: "02:00", endDate: "2026-01-06" });
    env.edit(ev);
    const now = function () { return env.val("modal-end-input") + " " + env.val("modal-enddate-input"); };
    env.pick("modal-start-input", "10:00");
    assertEqual(now(), "14:00 2026-01-05", "thành sự kiện trong ngày");
    env.pick("modal-date-input", "2026-01-08");
    assertEqual(now(), "14:00 2026-01-08", "dời ngày sau khi đổi giờ");
    env.pick("modal-start-input", "23:30");
    assertEqual(now(), "03:30 2026-01-09", "lại qua nửa đêm");
    env.pick("modal-start-input", "20:00");
    assertEqual(now(), "00:00 2026-01-09", "kết thúc đúng nửa đêm");
    env.pick("modal-start-input", "10:00");
    env.submit();
    env.clean();
    const saved = env.Cal.store.allEvents()[0];
    assertEqual([env.hidden(), saved.date, saved.start, saved.end, saved.endDate === undefined].join(), "true,2026-01-08,10:00,14:00,true", "lưu được");
  });

  test("1A: đổi giờ bắt đầu: trong ngày thì chặn ở 23:59, đã tự sửa giờ kết thúc thì giữ, thiếu giờ thì lấy theo ô", function () {
    let env = page();
    env.edit(make(env));
    env.pick("modal-start-input", "23:30");
    assertEqual(env.val("modal-end-input") + " " + env.val("modal-enddate-input"), "23:59 2026-01-05", "không tự thành qua đêm");
    env.pick("modal-start-input", "11:00");
    assertEqual(env.val("modal-end-input"), "12:00", "vẫn nhớ 1 tiếng");
    env.pick("modal-end-input", "15:00");
    env.pick("modal-start-input", "13:00");
    assertEqual(env.val("modal-end-input"), "15:00", "không đè giờ người dùng chọn");
    env = page();
    env.Cal.modal.openNew({ date: "2026-01-05" });
    env.pick("modal-start-input", "13:00");
    assertEqual(env.val("modal-end-input"), "14:00", "openNew không kèm giờ: mặc định 1 tiếng");
    env.clean();
  });

  test("1A: đã tự đặt Ngày kết thúc thì đổi giờ bắt đầu không dời ngày đó", function () {
    const env = page();
    env.edit(make(env, { start: "22:00", end: "02:00", endDate: "2026-01-06" }));
    env.pick("modal-enddate-input", "2026-01-07");
    env.pick("modal-start-input", "10:00");
    assertEqual(env.val("modal-enddate-input"), "2026-01-07");
    assert(env.Cal.date.parseTime(env.val("modal-end-input")) !== null, "giờ kết thúc hợp lệ");
    env.pick("modal-enddate-input", "2026-01-05");
    env.pick("modal-start-input", "11:00");
    assert(env.Cal.date.parseTime(env.val("modal-end-input")) !== null, "giờ kết thúc vẫn hợp lệ: " + env.val("modal-end-input"));
    env.clean();
  });

  test("1A: hộp xem của một buổi qua đêm hiện đúng ngày kết thúc của buổi đó", function () {
    const env = page();
    const ev = make(env, { start: "22:00", end: "02:00", endDate: "2026-01-06", recurrence: weekly() });
    env.Cal.modal.openView(ev.id, "2026-02-09");
    const text = env.root.querySelector(".modal-meta").textContent;
    assert(/10 tháng 2, 2026/.test(text) && !/tháng 1, 2026/.test(text), text);
  });

  // ==================== P1-11: focus của mọi hộp ====================
  const rect = { left: 0, right: 10, top: 0, bottom: 10 };
  const BOXES = [
    ["openNew", function (env) { env.Cal.modal.openNew({ date: "2026-01-05", start: "09:00", end: "10:00" }); }, ["Hủy"]],
    ["openView", function (env, ev) { env.Cal.modal.openView(ev.id, ev.date); }, ["Đóng"]],
    ["openView → Sửa", function (env, ev) { env.edit(ev); }, ["Hủy", "Đóng"]],
    ["openView → Xóa", function (env, ev) { env.Cal.modal.openView(ev.id, ev.date); env.click("Xóa"); }, ["Hủy", "Đóng"]],
    ["openQuick", function (env) { env.Cal.modal.openQuick({ date: "2026-01-05", start: "09:00", end: "10:00", anchorRect: rect, dateLabel: "x" }); }, ["Hủy"]],
    ["openImport", function (env) { env.Cal.modal.openImport({ total: 1, valid: 1 }); }, ["Hủy"]],
    ["openShortcuts", function (env) { env.Cal.modal.openShortcuts(); }, ["Đóng"]],
    ["openAddCategory", function (env) { env.Cal.modal.openAddCategory(); }, ["Hủy"]],
    ["openStorageCleanup", function (env) { env.Cal.modal.openStorageCleanup(); }, ["Đóng"]]
  ];
  const CLOSERS = {
    "nút": function (env, names) { names.forEach(function (n) { env.click(n); }); },
    "Esc": function (env) { env.root.dispatchEvent({ type: "keydown", key: "Escape" }); },
    "nền": function (env) { env.root.querySelector(".modal-backdrop").dispatchEvent({ type: "click" }); }
  };

  test("1A: đóng hộp nào, bằng cách nào cũng trả focus về nút mở, sau khi hộp đã ẩn", function () {
    BOXES.forEach(function (b) {
      Object.keys(CLOSERS).forEach(function (how) {
        const name = b[0] + " / " + how;
        const env = page();
        const ev = make(env, { recurrence: weekly() });
        b[1](env, ev);
        assert(!env.hidden() && env.root.contains(env.document.activeElement), name + ": focus vào trong hộp");
        assertEqual(env.Cal.dialog.isOpen(), true, name + ": đang giữ focus");
        const realFocus = env.opener.focus;
        let hiddenAtFocus = null;
        env.opener.focus = function () { hiddenAtFocus = env.hidden(); realFocus.call(env.opener); };
        CLOSERS[how](env, b[2]);
        env.clean();
        assert(env.document.activeElement === env.opener, name + ": trả focus về nút mở");
        assertEqual(hiddenAtFocus, true, name + ": trả focus sau khi hộp đã ẩn");
        assertEqual(env.Cal.dialog.isOpen() + "/" + env.docKeys.length, "false/0", name + ": đã nhả bẫy");
      });
    });
  });

  // Tab như trình duyệt: phần tử kế tiếp trong toàn trang, trừ khi có ai preventDefault.
  function pressTab(env, shift) {
    const doc = env.document;
    const visible = function (el) {
      for (let n = el; n; n = n.parentNode) if ((n.style && n.style.display === "none") || (n.classList && n.classList.contains("hidden"))) return false;
      return true;
    };
    let stops = doc.body.querySelectorAll("button, input, textarea, a").filter(function (el) { return !el.disabled && el.type !== "hidden" && visible(el); });
    stops = stops.filter(function (el) { return el.type !== "radio" || el.checked || !stops.some(function (o) { return o.name === el.name && o.checked; }); });
    let prevented = false;
    const e = { type: "keydown", key: "Tab", shiftKey: shift, preventDefault: function () { prevented = true; } };
    env.docKeys.slice().forEach(function (fn) { fn(e); });
    for (let el = doc.activeElement; el; el = el.parentNode) el.dispatchEvent(e);
    if (prevented) return;
    const i = stops.indexOf(doc.activeElement);
    stops[(i + (shift ? -1 : 1) + stops.length) % stops.length].focus();
  }

  test("1A: Tab và Shift+Tab 60 lần không rời khỏi hộp nào", function () {
    BOXES.forEach(function (b) {
      [false, true].forEach(function (shift) {
        const env = page();
        const ev = make(env, { recurrence: weekly() });
        b[1](env, ev);
        const seen = [];
        for (let i = 0; i < 60; i++) {
          pressTab(env, shift);
          const at = env.document.activeElement;
          assert(env.root.contains(at), b[0] + (shift ? " Shift+Tab" : " Tab") + " lần " + (i + 1) + ": lọt ra ngoài");
          if (seen.indexOf(at) === -1) seen.push(at);
        }
        assert(seen.length >= (b[0] === "openShortcuts" ? 1 : 2), b[0] + ": đi được qua các ô");
        env.clean();
      });
    });
  });

  test("1A: lưu xong, 'Tùy chọn khác' và mở hộp chồng hộp vẫn trả focus về nút mở ban đầu", function () {
    const env = page();
    const back = function (name) {
      env.clean();
      assert(env.hidden() && env.document.activeElement === env.opener && !env.Cal.dialog.isOpen(), name);
    };
    BOXES[4][1](env);
    env.root.querySelector(".btn-link").dispatchEvent({ type: "click", preventDefault: function () {} });
    env.title("Từ hộp nhanh");
    env.submit();
    back("Tùy chọn khác → Lưu");
    env.edit(env.Cal.store.allEvents()[0]);
    env.submit();
    back("Sửa → Lưu");
    env.Cal.modal.openShortcuts();
    env.Cal.modal.openAddCategory();
    env.document.getElementById("modal-new-cat-name").value = "Gia đình";
    env.submit();
    back("hộp mở đè lên hộp");
    env.Cal.modal.close();
    back("close() khi không mở gì");
  });

  // ==================== Hộp nhập JSON, hộp dọn dung lượng ====================
  test("1A: openImport hiện info.extras bằng chữ thuần, không có thì không thêm dòng", function () {
    const env = page();
    const metas = function () { return env.root.querySelectorAll(".modal-meta"); };
    env.Cal.modal.openImport({ fileName: "a.json", total: 2, valid: 2, extras: "Kèm <b>1</b> thói quen, 1 việc" });
    assertEqual(metas().length, 2);
    assertEqual(metas()[1].textContent, "Kèm <b>1</b> thói quen, 1 việc");
    assertEqual(metas()[1].innerHTML, "", "không qua innerHTML");
    env.Cal.modal.close();
    ["", undefined, null, { a: 1 }].forEach(function (extras) {
      env.Cal.modal.openImport({ fileName: "a.json", total: 2, valid: 2, extras: extras });
      assertEqual(metas().length, 1);
      env.Cal.modal.close();
    });
    env.clean();
  });

  test("1A: dọn dữ liệu cũ khi không sao lưu được: báo chưa xóa gì, hộp còn mở", function () {
    const env = page();
    make(env, { date: "2020-01-01" });
    env.Cal.modal.openStorageCleanup();
    env.Cal.store.purgeBefore = function () { return null; };
    env.Cal.store.lastSaveReason = function () { return "backup"; };
    env.submit();
    env.clean();
    assertEqual(env.toasts.length, 1);
    assert(/bản sao lưu/.test(env.toasts[0].msg) && /chưa xóa gì/.test(env.toasts[0].msg), env.toasts[0].msg);
    assertEqual(env.toasts[0].o.type, "error");
    assert(!env.hidden(), "còn mở");
  });
};
