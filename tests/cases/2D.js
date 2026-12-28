// Wave 2.2 Task 2D: Gộp render theo khung hình, bỏ render lặp, giữ focus / chữ đang gõ / vị trí cuộn, tối ưu pref.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, startApp, EMPTY } = t;

  function hasCls(el, cls) {
    if (!el) return false;
    if (el.classList && el.classList.contains(cls)) return true;
    return typeof el.className === "string" && (" " + el.className + " ").indexOf(" " + cls + " ") !== -1;
  }

  function makeAppEnv(seedObj, opts) {
    const o = opts || {};
    const seed = seedObj ? JSON.stringify(seedObj) : EMPTY;
    const env = fresh(seed);
    const doc = env.document;

    // Mô phỏng hành vi trình duyệt: nếu phần tử đang focus bị gỡ khỏi DOM thì activeElement rơi về document.body.
    let activeEl = doc.body;
    Object.defineProperty(doc, "activeElement", {
      configurable: true,
      get: function () { return activeEl && activeEl.isConnected ? activeEl : doc.body; },
      set: function (v) { activeEl = v; }
    });

    // Hỗ trợ selectionStart/selectionEnd/setSelectionRange trên input để kiểm tra giữ con trỏ khi gõ.
    const origCreate = doc.createElement;
    doc.createElement = function (tag) {
      const el = origCreate.call(doc, tag);
      if (tag === "input" || tag === "textarea") {
        el.selectionStart = 0;
        el.selectionEnd = 0;
        el.setSelectionRange = function (s, e) {
          this.selectionStart = s;
          this.selectionEnd = e;
        };
      }
      return el;
    };

    // Dựng cây DOM chính gắn vào document.body để isConnected/contains/querySelector hoạt động đúng như trình duyệt.
    const sidebar = doc.createElement("aside");
    sidebar.id = "sidebar";
    doc.body.appendChild(sidebar);

    const miniCal = doc.createElement("div");
    miniCal.id = "mini-cal";
    sidebar.appendChild(miniCal);

    const catFilters = doc.createElement("div");
    catFilters.id = "category-filters";
    sidebar.appendChild(catFilters);

    const btnAddHabit = doc.createElement("button");
    btnAddHabit.id = "btn-add-habit";
    btnAddHabit.type = "button";
    sidebar.appendChild(btnAddHabit);

    const habitsList = doc.createElement("div");
    habitsList.id = "habits-list";
    sidebar.appendChild(habitsList);

    const btnAddCountdown = doc.createElement("button");
    btnAddCountdown.id = "btn-add-countdown";
    btnAddCountdown.type = "button";
    sidebar.appendChild(btnAddCountdown);

    const countdownsList = doc.createElement("div");
    countdownsList.id = "countdowns-list";
    sidebar.appendChild(countdownsList);

    const taskForm = doc.createElement("form");
    taskForm.id = "task-quick-form";
    const taskInput = doc.createElement("input");
    taskInput.id = "task-quick-input";
    taskInput.type = "text";
    const taskCat = doc.createElement("select");
    taskCat.id = "task-category-select";
    const taskSubmit = doc.createElement("button");
    taskSubmit.type = "submit";
    taskForm.appendChild(taskInput);
    taskForm.appendChild(taskCat);
    taskForm.appendChild(taskSubmit);
    sidebar.appendChild(taskForm);

    const tasksList = doc.createElement("div");
    tasksList.id = "tasks-list";
    sidebar.appendChild(tasksList);

    const vc = doc.createElement("main");
    vc.id = "view-container";
    doc.body.appendChild(vc);

    const periodTitle = doc.createElement("h2");
    periodTitle.id = "period-title";
    doc.body.appendChild(periodTitle);

    const btnLunar = doc.createElement("button");
    btnLunar.id = "btn-lunar-toggle";
    btnLunar.type = "button";
    doc.body.appendChild(btnLunar);

    const btnTheme = doc.createElement("button");
    btnTheme.id = "btn-theme";
    btnTheme.type = "button";
    doc.body.appendChild(btnTheme);

    // Hàng đợi requestAnimationFrame điều khiển được để test gộp khung hình chính xác.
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
    if (o.manualRaf !== false) {
      env.window.requestAnimationFrame = fakeRaf;
      env.window.cancelAnimationFrame = fakeCancelRaf;
      env.sandbox.requestAnimationFrame = fakeRaf;
      env.sandbox.cancelAnimationFrame = fakeCancelRaf;
    }

    function flushRaf() {
      let guard = 0;
      while (rafQueue.length > 0 && guard++ < 50) {
        const batch = rafQueue.splice(0, rafQueue.length);
        for (let i = 0; i < batch.length; i++) {
          if (!batch[i].cancelled) batch[i].cb(Date.now());
        }
      }
    }

    const counters = { miniCal: 0, habits: 0, tasks: 0 };
    const origMini = env.Cal.views.renderMiniCal;
    env.Cal.views.renderMiniCal = function () {
      counters.miniCal++;
      return origMini.apply(this, arguments);
    };
    const origHabitsRender = env.Cal.habits.render;
    env.Cal.habits.render = function () {
      counters.habits++;
      return origHabitsRender.apply(this, arguments);
    };
    const origTasksRender = env.Cal.tasks.render;
    env.Cal.tasks.render = function () {
      counters.tasks++;
      return origTasksRender.apply(this, arguments);
    };

    startApp(env);
    counters.miniCal = 0;
    counters.habits = 0;
    counters.tasks = 0;

    return Object.assign(env, {
      counters: counters,
      flushRaf: flushRaf,
      rafQueue: rafQueue,
      resetCounters: function () {
        counters.miniCal = 0;
        counters.habits = 0;
        counters.tasks = 0;
      },
      noErrors: function () {
        assertEqual(doc._listenerErrors.map(String).join("\n"), "", "không có lỗi trong listener");
      }
    });
  }

  test("2D: tick thói quen chỉ render 1 lần (không double render) và giữ focus bàn phím trên .habit-check-btn", function () {
    const env = makeAppEnv({
      schemaVersion: 1,
      events: [],
      settings: {
        hiddenCategories: [],
        sidebarCollapsed: false,
        view: "month",
        habits: [
          { id: "h1", title: "Uống nước", icon: "flame", color: "#5fe3a1", createdAt: 1, updatedAt: 1 },
          { id: "h2", title: "Đọc sách", icon: "flame", color: "#6ea8ff", createdAt: 2, updatedAt: 2 }
        ],
        habitLogs: {},
        tasks: [],
        countdowns: []
      }
    });
    const doc = env.document;
    const btnBefore = doc.getElementById("habits-list").querySelector(".habit-check-btn");
    assert(btnBefore !== null, "có nút .habit-check-btn");
    btnBefore.focus();
    assertEqual(doc.activeElement, btnBefore, "đang focus vào .habit-check-btn");

    btnBefore.dispatchEvent({ type: "click" });
    env.flushRaf();
    env.noErrors();

    assertEqual(env.counters.miniCal, 1, "tick thói quen chỉ renderAll/renderMiniCal đúng 1 lần");
    assertEqual(env.counters.habits, 1, "Cal.habits.render chỉ chạy đúng 1 lần");
    assert(doc.activeElement !== doc.body, "focus không rơi về document.body");
    assertEqual(doc.activeElement.isConnected, true, "phần tử đang focus vẫn gắn trong DOM");
    assert(hasCls(doc.activeElement, "habit-check-btn"), "focus vẫn ở trên .habit-check-btn");
    assertEqual(doc.activeElement.closest(".habit-item").dataset.habitId, "h1", "focus vẫn ở đúng thói quen h1");
    assertEqual(doc.activeElement.getAttribute("aria-pressed"), "true", "trạng thái đã tick được cập nhật");
  });

  test("2D: tick công việc chỉ render 1 lần và giữ focus trên .task-check-btn", function () {
    const env = makeAppEnv({
      schemaVersion: 1,
      events: [],
      settings: {
        hiddenCategories: [],
        sidebarCollapsed: false,
        view: "month",
        habits: [],
        habitLogs: {},
        tasks: [
          { id: "t1", title: "Viết báo cáo", durationMin: 60, categoryId: "work", completed: false, scheduledEventId: null, createdAt: 1, updatedAt: 1 }
        ],
        countdowns: []
      }
    });
    const doc = env.document;
    const btnBefore = doc.getElementById("tasks-list").querySelector(".task-check-btn");
    assert(btnBefore !== null, "có nút .task-check-btn");
    btnBefore.focus();
    btnBefore.dispatchEvent({ type: "click", stopPropagation: function () {} });
    env.flushRaf();
    env.noErrors();

    assertEqual(env.counters.miniCal, 1, "tick task chỉ renderAll đúng 1 lần");
    assertEqual(env.counters.tasks, 1, "Cal.tasks.render chỉ chạy đúng 1 lần");
    assert(doc.activeElement !== doc.body, "focus không rơi về document.body");
    assertEqual(doc.activeElement.isConnected, true, "nút focus vẫn gắn trong DOM");
    assert(hasCls(doc.activeElement, "task-check-btn"), "focus vẫn ở .task-check-btn");
    assertEqual(doc.activeElement.closest(".task-item").dataset.taskId, "t1", "focus đúng task t1");
    assertEqual(doc.activeElement.getAttribute("aria-pressed"), "true", "task đã được đánh dấu hoàn thành");
  });

  test("2D: nhiều notify() trong cùng một khung hình gộp thành 1 lần renderAll()", function () {
    const env = makeAppEnv();
    const S = env.Cal.store;

    for (let i = 0; i < 5; i++) {
      S.createEvent({
        title: "Sự kiện " + i,
        date: "2026-06-10",
        start: "09:00",
        end: "10:00",
        categoryId: "work",
        description: ""
      });
    }
    assertEqual(env.counters.miniCal, 0, "chưa render đồng bộ 5 lần trong cùng frame");
    env.flushRaf();
    assertEqual(env.counters.miniCal, 1, "5 notify trong cùng frame gộp còn đúng 1 lần renderAll()");
    assertEqual(S.allEvents().length, 5, "đủ 5 sự kiện trong store");
  });

  test("2D: 30 thay đổi trong Cal.store.batch() chỉ kích hoạt 1 lần renderAll()", function () {
    const env = makeAppEnv();
    const S = env.Cal.store;
    let notifyCount = 0;
    S.subscribe(function () { notifyCount++; });

    S.batch(function () {
      for (let i = 0; i < 30; i++) {
        S.createEvent({
          title: "Batch " + i,
          date: "2026-06-12",
          start: "10:00",
          end: "11:00",
          categoryId: "personal",
          description: ""
        });
      }
    });
    env.flushRaf();

    assertEqual(notifyCount, 1, "batch() chỉ phát 1 notify");
    assertEqual(env.counters.miniCal, 1, "30 mutation trong batch() chỉ renderAll đúng 1 lần");
    assertEqual(S.allEvents().length, 30, "đủ 30 sự kiện đã lưu");
  });

  test("2D: remote snapshot đến khi đang gõ ở #task-quick-input và form thêm thói quen/đếm ngược không làm mất chữ hay focus", function () {
    const env = makeAppEnv();
    const doc = env.document;
    const S = env.Cal.store;

    // 1. Đang gõ trong #task-quick-input
    const taskInput = doc.getElementById("task-quick-input");
    taskInput.focus();
    taskInput.value = "Mua cà phê sáng";
    taskInput.setSelectionRange(10, 10);

    S.applyRemoteState({
      schemaVersion: 1,
      events: [{ id: "r1", title: "Họp từ cloud", date: "2026-06-15", start: "09:00", end: "10:00", categoryId: "work", description: "", recurrence: null, createdAt: 10, updatedAt: 10 }],
      settings: {
        hiddenCategories: [],
        customCategories: [],
        habits: [{ id: "hr1", title: "Chạy bộ", icon: "flame", color: "#5fe3a1", createdAt: 10, updatedAt: 10 }],
        habitLogs: {},
        tasks: [{ id: "tr1", title: "Task cloud", durationMin: 30, categoryId: "personal", completed: false, scheduledEventId: null, createdAt: 10, updatedAt: 10 }],
        countdowns: []
      }
    });
    env.flushRaf();
    env.noErrors();

    assertEqual(taskInput.value, "Mua cà phê sáng", "không mất chữ đang gõ trong #task-quick-input");
    assertEqual(doc.activeElement, taskInput, "không mất focus khỏi #task-quick-input");

    // 2. Đang mở form thêm thói quen và gõ dở
    doc.getElementById("btn-add-habit").dispatchEvent({ type: "click" });
    const habitInput = doc.getElementById("habit-add-title");
    assert(habitInput !== null, "form thêm thói quen đã mở");
    habitInput.focus();
    habitInput.value = "Thiền 15 phút";
    habitInput.setSelectionRange(5, 5);

    S.applyRemoteState({
      schemaVersion: 1,
      events: [],
      settings: {
        hiddenCategories: [],
        customCategories: [],
        habits: [
          { id: "hr1", title: "Chạy bộ", icon: "flame", color: "#5fe3a1", createdAt: 10, updatedAt: 10 },
          { id: "hr2", title: "Viết nhật ký", icon: "flame", color: "#6ea8ff", createdAt: 20, updatedAt: 20 }
        ],
        habitLogs: {},
        tasks: [],
        countdowns: []
      }
    });
    env.flushRaf();
    env.noErrors();

    const habitInputAfter = doc.getElementById("habit-add-title");
    assertEqual(habitInputAfter.value, "Thiền 15 phút", "không mất chữ đang gõ trong #habit-add-title khi snapshot đến");
    assertEqual(doc.activeElement, habitInputAfter, "giữ focus trên #habit-add-title sau khi snapshot đến");
    assertEqual(habitInputAfter.selectionStart, 5, "giữ vị trí con trỏ trong #habit-add-title");
    assertEqual(doc.getElementById("habits-list").querySelectorAll(".habit-item").length, 2, "danh sách thói quen từ cloud vẫn được cập nhật");

    // 3. Đang mở form thêm đếm ngược và gõ dở
    doc.getElementById("btn-add-countdown").dispatchEvent({ type: "click" });
    const cdInput = doc.getElementById("countdown-add-title");
    const cdDate = doc.getElementById("countdown-add-date");
    cdInput.focus();
    cdInput.value = "Thi cuối kỳ";
    cdDate.value = "2026-09-01";
    cdInput.setSelectionRange(11, 11);

    S.applyRemoteState({
      schemaVersion: 1,
      events: [],
      settings: {
        hiddenCategories: [],
        customCategories: [],
        habits: [],
        habitLogs: {},
        tasks: [],
        countdowns: [{ id: "cd1", title: "Tết", targetDate: "2027-02-06", color: "#f472b6", createdAt: 30, updatedAt: 30 }]
      }
    });
    env.flushRaf();
    env.noErrors();

    const cdInputAfter = doc.getElementById("countdown-add-title");
    const cdDateAfter = doc.getElementById("countdown-add-date");
    assertEqual(cdInputAfter.value, "Thi cuối kỳ", "không mất tên đang gõ trong #countdown-add-title");
    assertEqual(cdDateAfter.value, "2026-09-01", "không mất ngày đang chọn trong #countdown-add-date");
    assertEqual(doc.activeElement, cdInputAfter, "giữ focus trên #countdown-add-title");
  });

  test("2D: vẽ lại view Tuần và Ngày giữ nguyên .tg-body.scrollTop và #sidebar.scrollTop", function () {
    const env = makeAppEnv({
      schemaVersion: 1,
      events: [],
      settings: { hiddenCategories: [], sidebarCollapsed: false, view: "week" }
    });
    const doc = env.document;
    const S = env.Cal.store;

    const sidebar = doc.getElementById("sidebar");
    const bodyWeek = doc.getElementById("view-container").querySelector(".tg-body");
    assert(bodyWeek !== null, "đang ở view Tuần có .tg-body");
    bodyWeek.scrollTop = 420;
    sidebar.scrollTop = 175;

    S.createEvent({ title: "Sự kiện mới", date: "2026-06-15", start: "09:00", end: "10:00", categoryId: "work", description: "" });
    env.flushRaf();
    env.noErrors();

    const bodyWeekAfter = doc.getElementById("view-container").querySelector(".tg-body");
    assertEqual(bodyWeekAfter.scrollTop, 420, "view Tuần giữ nguyên .tg-body.scrollTop");
    assertEqual(sidebar.scrollTop, 175, "giữ nguyên #sidebar.scrollTop");

    // Chuyển sang view Ngày
    S.setSettings({ view: "day" });
    const bodyDay = doc.getElementById("view-container").querySelector(".tg-body");
    assert(bodyDay !== null, "đang ở view Ngày có .tg-body");
    bodyDay.scrollTop = 310;

    S.createEvent({ title: "Sự kiện ngày", date: "2026-06-15", start: "14:00", end: "15:00", categoryId: "work", description: "" });
    env.flushRaf();
    env.noErrors();

    const bodyDayAfter = doc.getElementById("view-container").querySelector(".tg-body");
    assertEqual(bodyDayAfter.scrollTop, 310, "view Ngày giữ nguyên .tg-body.scrollTop");
  });

  test("2D: pref cục bộ (sidebarCollapsed, theme, hourHeight, seasonMode, soundSfx) cập nhật DOM tức thì với 0 lần renderAll", function () {
    const env = makeAppEnv({
      schemaVersion: 1,
      events: [],
      settings: { hiddenCategories: [], sidebarCollapsed: false, view: "month", theme: "dark", showLunar: true, hourHeight: 48 }
    });
    const doc = env.document;
    const S = env.Cal.store;

    // 1. sidebarCollapsed -> 0 full render
    S.setSettings({ sidebarCollapsed: true });
    assertEqual(doc.getElementById("sidebar").classList.contains("collapsed"), true, "sidebar thu gọn đồng bộ");
    env.flushRaf();
    assertEqual(env.counters.miniCal, 0, "đổi sidebarCollapsed không gọi renderMiniCal/renderAll");

    // 2. theme -> 0 full render
    S.setSettings({ theme: "light" });
    assertEqual(doc.documentElement.dataset.theme, "light", "data-theme đổi đồng bộ");
    env.flushRaf();
    assertEqual(env.counters.miniCal, 0, "đổi theme không gọi renderMiniCal/renderAll");

    // 3. hourHeight -> 0 full render
    S.setSettings({ hourHeight: 60 });
    assertEqual(env.Cal.views.getHourHeight(), 60, "hourHeight cập nhật đồng bộ");
    env.flushRaf();
    assertEqual(env.counters.miniCal, 0, "đổi hourHeight không gọi renderMiniCal/renderAll");

    // 4. seasonMode & soundSfx -> 0 full render
    S.setSettings({ seasonMode: "winter" });
    assertEqual(doc.documentElement.dataset.season, "winter", "data-season cập nhật đồng bộ");
    S.setSettings({ soundSfx: false });
    env.flushRaf();
    assertEqual(env.counters.miniCal, 0, "đổi seasonMode/soundSfx không gọi renderMiniCal/renderAll");

    // 5. view đổi -> render đồng bộ 1 lần
    const monthTitle = doc.getElementById("period-title").textContent;
    S.setSettings({ view: "week" });
    assert(doc.getElementById("period-title").textContent !== monthTitle, "đổi view cập nhật #period-title đồng bộ");
    assertEqual(env.counters.miniCal, 1, "đổi view gọi renderAll đúng 1 lần");
    env.flushRaf();
    assertEqual(env.counters.miniCal, 1, "không gọi thừa thêm lần nào ở rAF");

    // 6. showLunar đổi -> render đồng bộ 1 lần
    S.setSettings({ showLunar: false });
    assertEqual(doc.getElementById("btn-lunar-toggle").getAttribute("aria-pressed"), "false", "nút lịch âm cập nhật đồng bộ");
    assertEqual(env.counters.miniCal, 2, "đổi showLunar gọi renderAll đúng 1 lần");
  });

  test("2D: nối hook Command Palette (onOpenEvent, onCloseFocus) và Focus Mode (isCommandPaletteOpen) trong app.js", function () {
    const env = fresh(EMPTY);
    let capturedCmdkHooks = null;
    let capturedFocusHooks = null;
    const origCmdkInit = env.Cal.cmdk.init;
    const origFocusInit = env.Cal.focus.init;
    env.Cal.cmdk.init = function (h) {
      capturedCmdkHooks = h;
      return origCmdkInit.apply(this, arguments);
    };
    env.Cal.focus.init = function (h) {
      capturedFocusHooks = h;
      return origFocusInit.apply(this, arguments);
    };

    startApp(env);

    assert(capturedCmdkHooks && typeof capturedCmdkHooks.onOpenEvent === "function", "cmdk nhận hook onOpenEvent");
    assert(capturedCmdkHooks && typeof capturedCmdkHooks.onCloseFocus === "function", "cmdk nhận hook onCloseFocus");
    assert(capturedFocusHooks && typeof capturedFocusHooks.isCommandPaletteOpen === "function", "focus nhận hook isCommandPaletteOpen");

    // Kiểm tra onOpenEvent ủy quyền sang Cal.modal.openView
    const openCalls = [];
    env.Cal.modal.openView = function (id, occ) { openCalls.push([id, occ]); };
    capturedCmdkHooks.onOpenEvent("ev-1", "2026-06-20");
    assertEqual(openCalls.length, 1, "onOpenEvent gọi modal.openView");
    assertEqual(openCalls[0][0], "ev-1", "truyền đúng event id");
    assertEqual(openCalls[0][1], "2026-06-20", "truyền đúng occDate");

    // Kiểm tra onCloseFocus đóng Focus khi đang mở
    let focusClosed = 0;
    env.Cal.focus.isOpen = function () { return true; };
    env.Cal.focus.close = function () { focusClosed++; };
    capturedCmdkHooks.onCloseFocus();
    assertEqual(focusClosed, 1, "onCloseFocus gọi Cal.focus.close khi đang mở");

    // Kiểm tra isCommandPaletteOpen phản ánh Cal.cmdk.isOpen()
    env.Cal.cmdk.isOpen = function () { return false; };
    assertEqual(capturedFocusHooks.isCommandPaletteOpen(), false, "isCommandPaletteOpen = false khi cmdk đóng");
    env.Cal.cmdk.isOpen = function () { return true; };
    assertEqual(capturedFocusHooks.isCommandPaletteOpen(), true, "isCommandPaletteOpen = true khi cmdk mở");
  });

  test("2D: bộ cập nhật .tg-nowline mỗi 60s dùng calc(var(--hh, 48px) * hours)", function () {
    const env = fresh(JSON.stringify({
      schemaVersion: 1,
      events: [],
      settings: { hiddenCategories: [], sidebarCollapsed: false, view: "week" }
    }));
    const doc = env.document;
    const vc = doc.createElement("main");
    vc.id = "view-container";
    doc.body.appendChild(vc);
    const intervalCbs = [];
    env.sandbox.setInterval = function (fn) { intervalCbs.push(fn); return intervalCbs.length; };

    startApp(env);
    assert(intervalCbs.length >= 1, "đã đăng ký bộ đếm 60s");
    const line = vc.querySelector(".tg-nowline");
    assert(line !== null, "có .tg-nowline ở view Tuần");
    line.style.top = "0px";

    intervalCbs[0]();
    assert(line.style.top.indexOf("calc(var(--hh, 48px) * ") === 0, "60s updater dùng var(--hh): " + line.style.top);
  });
};
