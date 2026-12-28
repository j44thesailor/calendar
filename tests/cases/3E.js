// Wave 3 Task 3E: Dời việc dở dang (rollover) & Hoàn tác xóa danh mục (P1-10 phần danh mục).
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, startApp, runModule, EMPTY } = t;

  function ensureRollover(env) {
    if (!env.Cal.rollover) runModule(env.sandbox, "rollover.js");
    return env.Cal.rollover;
  }

  function setupDocWithListeners(env) {
    const doc = env.document;
    const listeners = {};
    doc.addEventListener = function (type, fn) {
      if (!listeners[type]) listeners[type] = [];
      if (listeners[type].indexOf(fn) === -1) listeners[type].push(fn);
    };
    doc.removeEventListener = function (type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter(function (f) { return f !== fn; });
    };
    doc.dispatchDocEvent = function (ev) {
      const list = (listeners[ev.type] || []).slice();
      for (let i = 0; i < list.length; i++) list[i](ev);
    };
    doc._docListeners = listeners;

    const main = doc.createElement("main");
    main.id = "main";
    const vc = doc.createElement("div");
    vc.id = "view-container";
    main.appendChild(vc);
    doc.body.appendChild(main);

    // Cho phép insertBefore trên mock DOM để kiểm tra đúng vị trí đầu #main trước #view-container.
    main.insertBefore = function (node, ref) {
      if (!node) return node;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx === -1) this.children.push(node);
      else this.children.splice(idx, 0, node);
      return node;
    };

    const toasts = [];
    env.Cal.toast.show = function (msg, opts) {
      toasts.push({ msg: msg, o: opts || {} });
      return { dismiss: function () {} };
    };

    return { doc: doc, main: main, vc: vc, toasts: toasts, listeners: listeners };
  }

  function seedRolloverTasks(store, yesterdayISO, todayISO) {
    const t1 = store.addTask({ title: "Viết đặc tả", durationMin: 60, categoryId: "work" });
    const s1 = store.scheduleTask(t1.id, { date: yesterdayISO, start: "09:00", end: "10:00" });

    const t2 = store.addTask({ title: "Ôn thuật toán", durationMin: 90, categoryId: "study" });
    const s2 = store.scheduleTask(t2.id, { date: yesterdayISO, start: "14:00", end: "15:30" });

    const t3 = store.addTask({ title: "Dọn bàn làm việc", durationMin: 60, categoryId: "personal" });
    const s3 = store.scheduleTask(t3.id, { date: yesterdayISO, start: "18:00", end: "19:00" });

    const tDone = store.addTask({ title: "Chạy bộ sáng", durationMin: 60, categoryId: "personal" });
    const sDone = store.scheduleTask(tDone.id, { date: yesterdayISO, start: "07:00", end: "08:00" });
    store.toggleTaskCompleted(tDone.id);

    const tToday = store.addTask({ title: "Họp hôm nay", durationMin: 60, categoryId: "work" });
    const sToday = store.scheduleTask(tToday.id, { date: todayISO, start: "11:00", end: "12:00" });

    return {
      unfinished: [
        { taskId: t1.id, origEventId: s1.event.id, start: "09:00", end: "10:00" },
        { taskId: t2.id, origEventId: s2.event.id, start: "14:00", end: "15:30" },
        { taskId: t3.id, origEventId: s3.event.id, start: "18:00", end: "19:00" }
      ],
      done: { taskId: tDone.id, eventId: sDone.event.id },
      today: { taskId: tToday.id, eventId: sToday.event.id }
    };
  }

  test("3E: Dời 3 việc hôm qua sang hôm nay ghi đúng 1 lần, notify 1 lần và Hoàn tác trả về đúng ngày/giờ cũ", function () {
    const env = fresh(EMPTY);
    const { doc, main, vc, toasts } = setupDocWithListeners(env);
    const rollover = ensureRollover(env);
    const S = env.Cal.store;
    const yesterdayISO = "2026-06-09";
    const todayISO = "2026-06-10";
    const seeded = seedRolloverTasks(S, yesterdayISO, todayISO);

    rollover.init({ todayISO: todayISO });

    assertEqual(rollover.isOpen(), true, "thẻ dời việc đang mở");
    const banner = doc.querySelector("#rollover-banner");
    assert(banner !== null, "đã render #rollover-banner");
    assertEqual(banner.getAttribute("role"), "region", "role=region");
    assertEqual(main.children[0], banner, "banner nằm đầu #main trước #view-container");
    assertEqual(main.children[1], vc, "#view-container đứng ngay sau banner");
    const textEl = banner.querySelector(".rollover-text");
    assert(textEl !== null && textEl.textContent.indexOf("3 việc hôm qua chưa xong") !== -1, "hiện đúng số lượng '3 việc hôm qua chưa xong'");

    const moveBtn = banner.querySelector('[data-rollover-action="move"]');
    const keepBtn = banner.querySelector('[data-rollover-action="keep"]');
    const dismissBtn = banner.querySelector('[data-rollover-action="dismiss"]');
    assert(moveBtn !== null && keepBtn !== null && dismissBtn !== null, "có đủ 3 nút Dời sang hôm nay / Để lại / Bỏ");

    // Đếm số lần ghi calendar.v1 và số lần notify khi bấm "Dời sang hôm nay"
    let storageWrites = 0;
    const origSetItem = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) {
      if (k === "calendar.v1") storageWrites++;
      return origSetItem.call(this, k, v);
    };
    let notifyCount = 0;
    const unsub = S.subscribe(function () { notifyCount++; });

    moveBtn.dispatchEvent({ type: "click" });

    unsub();
    env.localStorage.setItem = origSetItem;

    assertEqual(storageWrites, 1, "dời 3 việc chỉ ghi localStorage calendar.v1 đúng 1 lần");
    assertEqual(notifyCount, 1, "dời 3 việc chỉ notify đúng 1 lần");
    assertEqual(rollover.isOpen(), false, "đóng thẻ sau khi dời");
    assertEqual(doc.querySelector("#rollover-banner"), null, "gỡ #rollover-banner khỏi DOM");

    // Kiểm tra 3 việc đã sang todayISO và giữ nguyên khung giờ
    const tasksAfter = S.getTasks();
    const eventsAfter = S.allEvents();
    const evById = {};
    eventsAfter.forEach(function (e) { evById[e.id] = e; });

    seeded.unfinished.forEach(function (item) {
      const task = tasksAfter.find(function (x) { return x.id === item.taskId; });
      assert(task && task.scheduledEventId, "task vẫn có scheduledEventId");
      const ev = evById[task.scheduledEventId];
      assert(ev !== undefined, "sự kiện mới tồn tại");
      assertEqual(ev.date, todayISO, "đã dời sang hôm nay");
      assertEqual(ev.start, item.start, "giữ nguyên giờ bắt đầu " + item.start);
      assertEqual(ev.end, item.end, "giữ nguyên giờ kết thúc " + item.end);
    });

    // Việc đã xong hôm qua và việc hôm nay không bị đụng tới
    const yestEvs = S.eventsForDate(yesterdayISO);
    assertEqual(yestEvs.length, 1, "hôm qua chỉ còn 1 việc đã hoàn thành");
    assertEqual(yestEvs[0].id, seeded.done.eventId, "đúng sự kiện đã hoàn thành hôm qua");
    assert(evById[seeded.today.eventId] && evById[seeded.today.eventId].date === todayISO, "việc hôm nay giữ nguyên");

    // Kiểm tra toast có Hoàn tác
    assertEqual(toasts.length, 1, "hiện 1 toast sau khi dời");
    assertEqual(toasts[0].o.actionLabel, "Hoàn tác", "toast có nút Hoàn tác");
    assertEqual(typeof toasts[0].o.onAction, "function", "toast có callback onAction");

    // Bấm Hoàn tác → trả cả 3 việc về đúng ngày hôm qua và khung giờ cũ
    toasts[0].o.onAction();

    const tasksUndone = S.getTasks();
    const evUndoneById = {};
    S.allEvents().forEach(function (e) { evUndoneById[e.id] = e; });

    seeded.unfinished.forEach(function (item) {
      const task = tasksUndone.find(function (x) { return x.id === item.taskId; });
      assertEqual(task.scheduledEventId, item.origEventId, "Hoàn tác khôi phục scheduledEventId cũ");
      const ev = evUndoneById[task.scheduledEventId];
      assert(ev !== undefined, "Hoàn tác khôi phục sự kiện cũ");
      assertEqual(ev.date, yesterdayISO, "Hoàn tác trả về đúng ngày hôm qua");
      assertEqual(ev.start, item.start, "Hoàn tác giữ giờ bắt đầu cũ");
      assertEqual(ev.end, item.end, "Hoàn tác giữ giờ kết thúc cũ");
    });

    const todayEvsAfterUndo = S.eventsForDate(todayISO);
    assertEqual(todayEvsAfterUndo.length, 1, "hôm nay chỉ còn 1 việc vốn có sau Hoàn tác");
    assertEqual(todayEvsAfterUndo[0].id, seeded.today.eventId, "đúng việc vốn có hôm nay");
    assertEqual(toasts.length, 2, "hiện toast xác nhận đã hoàn tác");
  });

  test("3E: Việc dở dang nhiều ngày giữ nguyên độ dài ngày khi dời và hiện nhãn chung khi cũ hơn hôm qua", function () {
    const env = fresh(EMPTY);
    const { doc, toasts } = setupDocWithListeners(env);
    const rollover = ensureRollover(env);
    const S = env.Cal.store;

    const tSpan = S.addTask({ title: "Sprint 2 ngày", durationMin: 120, categoryId: "work" });
    S.scheduleTask(tSpan.id, { date: "2026-06-07", endDate: "2026-06-08", start: "00:00", end: "23:59", allDay: true });

    rollover.init({ todayISO: "2026-06-10" });
    const banner = doc.querySelector("#rollover-banner");
    assert(banner !== null, "hiện thẻ cho việc dở dang trước hôm nay");
    const textEl = banner.querySelector(".rollover-text");
    assert(textEl !== null && textEl.textContent.indexOf("1 việc dở dang chưa xong") !== -1, "nhãn phản ánh việc cũ hơn hôm qua");

    const res = rollover.moveToToday("2026-06-10");
    assertEqual(res.moved, 1, "đã dời 1 việc");

    const taskAfter = S.getTasks().find(function (x) { return x.id === tSpan.id; });
    const evAfter = S.allEvents().find(function (e) { return e.id === taskAfter.scheduledEventId; });
    assertEqual(evAfter.date, "2026-06-10", "ngày bắt đầu là hôm nay");
    assertEqual(evAfter.endDate, "2026-06-11", "giữ nguyên khoảng 2 ngày (endDate dịch theo)");
    assertEqual(evAfter.allDay, true, "giữ nguyên allDay");

    toasts[0].o.onAction();
    const taskUndo = S.getTasks().find(function (x) { return x.id === tSpan.id; });
    const evUndo = S.allEvents().find(function (e) { return e.id === taskUndo.scheduledEventId; });
    assertEqual(evUndo.date, "2026-06-07", "Hoàn tác trả về ngày gốc");
    assertEqual(evUndo.endDate, "2026-06-08", "Hoàn tác trả về endDate gốc");
  });

  test("3E: Mỗi ngày hỏi 1 lần; Để lại / Bỏ / Esc đóng thẻ, gỡ keydown listener và chỉ hỏi lại ngày hôm sau", function () {
    const env = fresh(EMPTY);
    const { doc, listeners } = setupDocWithListeners(env);
    const rollover = ensureRollover(env);
    const S = env.Cal.store;

    const task = S.addTask({ title: "Đọc tài liệu", durationMin: 60, categoryId: "study" });
    const scheduled = S.scheduleTask(task.id, { date: "2026-06-09", start: "10:00", end: "11:00" });

    // Ngày 10/06: bấm "Để lại"
    rollover.init({ todayISO: "2026-06-10" });
    assertEqual(rollover.isOpen(), true, "mở thẻ ngày 10/06");
    assertEqual((listeners.keydown || []).length, 1, "đã gắn 1 keydown listener");

    doc.querySelector('[data-rollover-action="keep"]').dispatchEvent({ type: "click" });
    assertEqual(rollover.isOpen(), false, "đóng thẻ sau khi bấm Để lại");
    assertEqual((listeners.keydown || []).length, 0, "đã gỡ keydown listener khi đóng");
    assertEqual(S.allEvents().find(function (e) { return e.id === scheduled.event.id; }).date, "2026-06-09", "Để lại không đổi ngày sự kiện");

    // Gọi lại check cùng ngày 10/06 → không mở lại
    assertEqual(rollover.check("2026-06-10"), false, "cùng ngày bỏ qua là thôi");
    assertEqual(rollover.isOpen(), false, "không mở lại trong ngày 10/06");

    // Sang ngày mới 11/06 → hỏi lại; bấm "Bỏ"
    assertEqual(rollover.check("2026-06-11"), true, "sang ngày mới 11/06 hỏi lại");
    assertEqual(rollover.isOpen(), true, "thẻ mở lại ngày 11/06");
    assertEqual((listeners.keydown || []).length, 1, "gắn lại 1 keydown listener");

    doc.querySelector('[data-rollover-action="dismiss"]').dispatchEvent({ type: "click" });
    assertEqual(rollover.isOpen(), false, "đóng thẻ sau khi bấm Bỏ");
    assertEqual((listeners.keydown || []).length, 0, "đã gỡ keydown listener sau Bỏ");
    assertEqual(rollover.check("2026-06-11"), false, "không mở lại trong ngày 11/06");

    // Sang ngày 12/06 → kiểm tra Esc (không đóng khi modal mở; đóng khi không có modal)
    assertEqual(rollover.check("2026-06-12"), true, "mở lại ngày 12/06");
    const modalRoot = doc.createElement("div");
    modalRoot.id = "modal-root";
    doc.body.appendChild(modalRoot);

    let prevented = false;
    doc.dispatchDocEvent({ type: "keydown", key: "Escape", preventDefault: function () { prevented = true; } });
    assertEqual(rollover.isOpen(), true, "Esc không đóng thẻ dời việc khi modal đang mở");
    assertEqual(prevented, false, "không chặn Esc khi modal đang mở");

    modalRoot.classList.add("hidden");
    doc.dispatchDocEvent({ type: "keydown", key: "Escape", preventDefault: function () { prevented = true; } });
    assertEqual(rollover.isOpen(), false, "Esc đóng thẻ dời việc khi không có modal");
    assertEqual(prevented, true, "đã preventDefault khi đóng bằng Esc");
    assertEqual((listeners.keydown || []).length, 0, "gỡ sạch keydown listener sau khi đóng bằng Esc");
    assertEqual(rollover.check("2026-06-12"), false, "đóng bằng Esc cũng giữ nguyên bỏ qua trong ngày 12/06");
  });

  test("3E: Xóa danh mục tùy chỉnh trong app.js có Hoàn tác khôi phục danh mục + sự kiện + việc", function () {
    const env = fresh(EMPTY);
    const doc = env.document;

    // Dựng khung DOM tối thiểu cho startApp
    const sidebar = doc.createElement("aside");
    sidebar.id = "sidebar";
    doc.body.appendChild(sidebar);
    ["mini-cal", "category-filters", "habits-list", "countdowns-list", "tasks-list"].forEach(function (id) {
      const d = doc.createElement("div");
      d.id = id;
      sidebar.appendChild(d);
    });
    const main = doc.createElement("main");
    main.id = "main";
    const vc = doc.createElement("div");
    vc.id = "view-container";
    main.appendChild(vc);
    doc.body.appendChild(main);
    const periodTitle = doc.createElement("h2");
    periodTitle.id = "period-title";
    doc.body.appendChild(periodTitle);

    // Hàng đợi rAF điều khiển tay (tránh vòng lặp vô hạn từ animation loop)
    const rafQueue = [];
    let rafSeq = 0;
    const fakeRaf = function (cb) {
      const id = ++rafSeq;
      rafQueue.push({ id: id, cb: cb, cancelled: false });
      return id;
    };
    const fakeCancelRaf = function (id) {
      for (let i = 0; i < rafQueue.length; i++) {
        if (rafQueue[i].id === id) rafQueue[i].cancelled = true;
      }
    };
    env.window.requestAnimationFrame = fakeRaf;
    env.window.cancelAnimationFrame = fakeCancelRaf;
    env.sandbox.requestAnimationFrame = fakeRaf;
    env.sandbox.cancelAnimationFrame = fakeCancelRaf;
    function flushOneFrame() {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (let i = 0; i < batch.length; i++) {
        if (!batch[i].cancelled) batch[i].cb(Date.now());
      }
    }

    ensureRollover(env);
    startApp(env);

    const S = env.Cal.store;
    const cat = S.addCategory({ name: "Sức khỏe", color: "#ec4899" });
    assert(cat !== null, "đã thêm danh mục tùy chỉnh");

    const ev = S.createEvent({
      title: "Khám định kỳ",
      date: "2026-06-15",
      start: "09:00",
      end: "10:00",
      categoryId: cat.id,
      description: ""
    });
    const task = S.addTask({ title: "Mua vitamin", durationMin: 30, categoryId: cat.id });
    assert(ev && task, "đã tạo sự kiện và công việc thuộc danh mục tùy chỉnh");
    flushOneFrame();

    const catFilters = doc.getElementById("category-filters");
    const delBtn = catFilters.querySelector(".cat-del-btn");
    assert(delBtn !== null, "hiện nút xóa .cat-del-btn cho danh mục tùy chỉnh");

    env.toasts.length = 0;
    delBtn.dispatchEvent({
      type: "click",
      preventDefault: function () {},
      stopPropagation: function () {}
    });

    assertEqual(S.getCategories().some(function (c) { return c.id === cat.id; }), false, "danh mục đã bị xóa");
    assertEqual(S.allEvents().find(function (e) { return e.id === ev.id; }).categoryId, "personal", "sự kiện chuyển sang personal");
    assertEqual(S.getTasks().find(function (x) { return x.id === task.id; }).categoryId, "personal", "công việc chuyển sang personal");

    assertEqual(env.toasts.length, 1, "hiện 1 toast xóa danh mục");
    assertEqual(env.toasts[0].o.actionLabel, "Hoàn tác", "toast xóa danh mục có nút Hoàn tác");
    assertEqual(typeof env.toasts[0].o.onAction, "function", "toast xóa danh mục có callback onAction");

    // Bấm Hoàn tác → khôi phục cả danh mục, sự kiện và công việc
    env.toasts[0].o.onAction();

    const restoredCat = S.getCategories().find(function (c) { return c.id === cat.id; });
    assert(restoredCat !== undefined, "Hoàn tác khôi phục danh mục tùy chỉnh");
    assertEqual(restoredCat.name, "Sức khỏe", "khôi phục đúng tên danh mục");
    assertEqual(restoredCat.color, "#ec4899", "khôi phục đúng màu danh mục");
    assertEqual(S.allEvents().find(function (e) { return e.id === ev.id; }).categoryId, cat.id, "Hoàn tác khôi phục categoryId của sự kiện");
    assertEqual(S.getTasks().find(function (x) { return x.id === task.id; }).categoryId, cat.id, "Hoàn tác khôi phục categoryId của công việc");
    assertEqual(env.toasts.length, 2, "hiện toast xác nhận hoàn tác xóa danh mục");
  });
};
