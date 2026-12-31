// Kiểm tra các phương thức xem đầy đủ chữ bị rút gọn trên thanh bên trái:
// mở rộng tại chỗ (click/phím), tooltip nổi khi tràn chữ, và kéo chỉnh độ rộng thanh bên.
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, startApp, EMPTY } = t;

  function hasCls(el, cls) {
    if (!el) return false;
    if (el.classList && el.classList.contains(cls)) return true;
    return typeof el.className === "string" && (" " + el.className + " ").indexOf(" " + cls + " ") !== -1;
  }

  function makeSidebarAppEnv(seedObj) {
    const seed = seedObj ? JSON.stringify(seedObj) : EMPTY;
    const env = fresh(seed);
    const doc = env.document;

    let activeEl = doc.body;
    Object.defineProperty(doc, "activeElement", {
      configurable: true,
      get: function () { return activeEl && activeEl.isConnected ? activeEl : doc.body; },
      set: function (v) { activeEl = v; }
    });

    const sidebar = doc.createElement("aside");
    sidebar.id = "sidebar";
    doc.body.appendChild(sidebar);

    const resizer = doc.createElement("div");
    resizer.id = "sidebar-resizer";
    resizer.setAttribute("class", "sidebar-resizer");
    resizer.setAttribute("role", "separator");
    resizer.setAttribute("aria-valuemin", "240");
    resizer.setAttribute("aria-valuemax", "480");
    resizer.setAttribute("aria-valuenow", "272");
    doc.body.appendChild(resizer);

    const backdrop = doc.createElement("div");
    backdrop.id = "sidebar-backdrop";
    doc.body.appendChild(backdrop);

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

    const counters = { miniCal: 0 };
    const origMini = env.Cal.views.renderMiniCal;
    env.Cal.views.renderMiniCal = function () {
      counters.miniCal++;
      return origMini.apply(this, arguments);
    };

    const windowListeners = Object.create(null);
    env.window.innerWidth = 1280;
    env.window.innerHeight = 800;
    env.window.addEventListener = function (type, cb) {
      if (!windowListeners[type]) windowListeners[type] = [];
      windowListeners[type].push(cb);
    };
    env.window.removeEventListener = function (type, cb) {
      if (!windowListeners[type]) return;
      windowListeners[type] = windowListeners[type].filter(function (f) { return f !== cb; });
    };
    env.window.dispatchEvent = function (ev) {
      const list = windowListeners[ev.type] ? windowListeners[ev.type].slice() : [];
      list.forEach(function (cb) { cb(ev); });
    };

    startApp(env);
    counters.miniCal = 0;

    return { env: env, doc: doc, sidebar: sidebar, resizer: resizer, counters: counters, windowListeners: windowListeners };
  }

  test("Sidebar Fulltext: sidebarWidth là pref cục bộ (240..480, mặc định 272), không đồng bộ và không tăng syncRevision", function () {
    const env = fresh(EMPTY);
    const { Cal } = env;
    assertEqual(Cal.store.getSettings().sidebarWidth, 272, "mặc định 272px");

    const written = [];
    const origSet = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) {
      written.push(k);
      return origSet.call(this, k, v);
    };
    const sources = [];
    Cal.store.subscribe(function (_s, src) { sources.push(src); });
    const rev0 = Cal.store.getSyncRevision();

    Cal.store.setSidebarWidth(360);
    assertEqual(Cal.store.getSettings().sidebarWidth, 360, "cập nhật 360px");
    assertEqual(Cal.store.getSyncRevision(), rev0, "không tăng syncRevision");
    assertEqual(sources[0], "pref", "phát notify('pref')");
    assert(written.every(function (k) { return k === "calendar.v1.prefs"; }), "chỉ ghi calendar.v1.prefs");
    assertEqual("sidebarWidth" in Cal.store.getSyncPayload().settings, false, "không có trong sync payload");

    Cal.store.setSettings({ sidebarWidth: 100 });
    assertEqual(Cal.store.getSettings().sidebarWidth, 240, "kẹp ngưỡng dưới 240px");
    Cal.store.setSettings({ sidebarWidth: 900 });
    assertEqual(Cal.store.getSettings().sidebarWidth, 480, "kẹp ngưỡng trên 480px");

    const reloaded = fresh(undefined, { data: env.data });
    assertEqual(reloaded.Cal.store.getSettings().sidebarWidth, 480, "giữ sidebarWidth sau khi tải lại");
  });

  test("Sidebar Fulltext: To-Do List click/phím để mở rộng tại chỗ, gắn title/data-full-text, giữ trạng thái qua render và không mở rộng khi kéo", function () {
    const longTitle = "Báo Cáo Thực Tập Phần Mềm Doanh Nghiệp Quý 4 Năm 2026";
    const env = fresh(JSON.stringify({
      schemaVersion: 1,
      events: [],
      settings: {
        hiddenCategories: [],
        sidebarCollapsed: false,
        tasks: [
          { id: "t-long", title: longTitle, durationMin: 60, categoryId: "study", completed: false, scheduledEventId: null, createdAt: 1, updatedAt: 1 }
        ]
      }
    }));
    const { Cal, document } = env;
    const listEl = document.createElement("div");
    listEl.id = "tasks-list";
    document.body.appendChild(listEl);

    Cal.tasks.render(listEl);
    const item = listEl.querySelector(".task-item");
    const body = item.querySelector(".task-body");
    const titleEl = item.querySelector(".task-title");
    const catLabel = item.querySelector(".task-cat-label");

    assertEqual(titleEl.title, longTitle, "titleEl có title đầy đủ");
    assertEqual(titleEl.getAttribute("data-full-text"), longTitle, "titleEl có data-full-text đầy đủ");
    assertEqual(catLabel.title, "Học tập", "catLabel có title đầy đủ");
    assertEqual(body.getAttribute("role"), "button", "task-body là nút tương tác");
    assertEqual(body.getAttribute("aria-expanded"), "false", "mặc định chưa mở rộng");
    assertEqual(hasCls(item, "expanded"), false, "chưa có class expanded");

    // Click mở rộng
    body.dispatchEvent({ type: "click", stopPropagation: function () {} });
    assertEqual(hasCls(item, "expanded"), true, "click mở rộng .task-item");
    assertEqual(body.getAttribute("aria-expanded"), "true", "aria-expanded cập nhật true");

    // Render lại vẫn giữ trạng thái mở rộng & focus trên .task-body
    body.focus();
    Cal.tasks.render(listEl);
    const item2 = listEl.querySelector(".task-item");
    const body2 = item2.querySelector(".task-body");
    assertEqual(hasCls(item2, "expanded"), true, "giữ trạng thái mở rộng sau re-render");
    assertEqual(body2.getAttribute("aria-expanded"), "true", "giữ aria-expanded sau re-render");
    assertEqual(document.activeElement, body2, "giữ focus trên .task-body sau re-render");

    // Nhấn Enter để thu gọn, nhấn Space để mở lại
    body2.dispatchEvent({ type: "keydown", key: "Enter", preventDefault: function () {}, stopPropagation: function () {} });
    assertEqual(hasCls(item2, "expanded"), false, "Enter thu gọn .task-item");
    body2.dispatchEvent({ type: "keydown", key: " ", preventDefault: function () {}, stopPropagation: function () {} });
    assertEqual(hasCls(item2, "expanded"), true, "Space mở rộng lại .task-item");

    // Kéo thả không tự lật trạng thái mở rộng
    item2.dispatchEvent({ type: "dragstart", dataTransfer: { setData: function () {} } });
    body2.dispatchEvent({ type: "click", stopPropagation: function () {} });
    assertEqual(hasCls(item2, "expanded"), true, "click lạc trong dragstart không lật trạng thái");
    item2.dispatchEvent({ type: "dragend" });
  });

  test("Sidebar Fulltext: Thói quen, Sự Kiện, nhóm Sự Kiện và Danh mục hỗ trợ mở rộng tại chỗ & data-full-text", function () {
    const longHabit = "Đọc sách chuyên ngành kiến trúc hệ thống phân tán mỗi tối";
    const longEvent = "Bảo vệ đồ án tốt nghiệp đại học trước hội đồng khoa";
    const longGroup = "Mốc học thuật quan trọng năm nay";
    const longCat = "Dự án nghiên cứu khoa học cơ bản";

    const ctx = makeSidebarAppEnv({
      schemaVersion: 1,
      events: [],
      settings: {
        hiddenCategories: [],
        sidebarCollapsed: false,
        customCategories: [{ id: "cat-long", name: longCat, color: "#f472b6", custom: true }],
        habits: [{ id: "h-long", title: longHabit, icon: "flame", color: "#5fe3a1", createdAt: 1, updatedAt: 1 }],
        habitLogs: {},
        tasks: [],
        countdowns: [{ id: "c-long", title: longEvent, targetDate: "2027-01-15", group: longGroup, color: "#6ea8ff", createdAt: 1, updatedAt: 1 }]
      }
    });
    const doc = ctx.doc;

    // Habit
    const habitItem = doc.getElementById("habits-list").querySelector(".habit-item");
    const habitTitle = habitItem.querySelector(".habit-title");
    assertEqual(habitTitle.title, longHabit, "habit title có tooltip mặc định");
    assertEqual(habitTitle.getAttribute("data-full-text"), longHabit, "habit có data-full-text");
    assertEqual(habitTitle.getAttribute("aria-expanded"), "false", "habit mặc định thu gọn");
    habitTitle.dispatchEvent({ type: "click", stopPropagation: function () {} });
    assertEqual(hasCls(habitItem, "expanded"), true, "click habit-title mở rộng");
    assertEqual(habitTitle.getAttribute("aria-expanded"), "true", "habit aria-expanded=true");

    // Countdown & group
    const groupName = doc.getElementById("countdowns-list").querySelector(".countdown-group-name");
    assertEqual(groupName.title, longGroup, "tên nhóm Sự Kiện có title");
    assertEqual(groupName.getAttribute("data-full-text"), longGroup, "tên nhóm Sự Kiện có data-full-text");

    const cdCard = doc.getElementById("countdowns-list").querySelector(".countdown-card");
    const cdInfo = cdCard.querySelector(".countdown-info");
    const cdTitle = cdCard.querySelector(".countdown-title");
    assertEqual(cdTitle.title, longEvent, "tên Sự Kiện có title");
    assertEqual(cdTitle.getAttribute("data-full-text"), longEvent, "tên Sự Kiện có data-full-text");
    cdInfo.dispatchEvent({ type: "keydown", key: "Enter", preventDefault: function () {}, stopPropagation: function () {} });
    assertEqual(hasCls(cdCard, "expanded"), true, "Enter trên countdown-info mở rộng");
    assertEqual(cdInfo.getAttribute("aria-expanded"), "true", "countdown aria-expanded=true");

    // Category filter label
    const catNames = doc.getElementById("category-filters").querySelectorAll(".cat-name");
    const customCatEl = catNames.find(function (n) { return n.textContent === longCat; });
    assert(customCatEl, "tìm thấy danh mục dài");
    assertEqual(customCatEl.title, longCat, "cat-name có title đầy đủ");
    assertEqual(customCatEl.getAttribute("data-full-text"), longCat, "cat-name có data-full-text đầy đủ");
  });

  test("Sidebar Fulltext: kéo #sidebar-resizer, nháy đúp đặt lại và dùng bàn phím chỉnh độ rộng với 0 renderAll", function () {
    const ctx = makeSidebarAppEnv();
    const { env, sidebar, resizer, counters, windowListeners } = ctx;

    assertEqual(sidebar.style.getPropertyValue("--sidebar-w"), "272px", "khởi tạo --sidebar-w = 272px");
    sidebar.getBoundingClientRect = function () { return { left: 0, top: 0, right: 272, bottom: 700, width: 272, height: 700 }; };

    // Kéo từ 272 -> 372
    resizer.dispatchEvent({ type: "pointerdown", button: 0, clientX: 272, preventDefault: function () {} });
    assertEqual(hasCls(sidebar, "resizing"), true, "thêm class resizing khi đang kéo");
    assertEqual((windowListeners.pointermove || []).length, 1, "gắn listener pointermove khi kéo");

    env.window.dispatchEvent({ type: "pointermove", clientX: 372 });
    assertEqual(sidebar.style.getPropertyValue("--sidebar-w"), "372px", "cập nhật --sidebar-w trực tiếp theo chuột");
    assertEqual(resizer.getAttribute("aria-valuenow"), "372", "cập nhật aria-valuenow");

    env.window.dispatchEvent({ type: "pointerup", clientX: 372 });
    assertEqual(hasCls(sidebar, "resizing"), false, "gỡ class resizing sau khi thả");
    assertEqual((windowListeners.pointermove || []).length, 0, "gỡ sạch window pointermove sau khi thả");
    assertEqual(env.Cal.store.getSettings().sidebarWidth, 372, "lưu sidebarWidth vào store");
    assertEqual(counters.miniCal, 0, "chỉnh độ rộng thanh bên không gọi renderAll");

    // Bàn phím ArrowRight / ArrowLeft / Home / End / Enter
    resizer.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault: function () {} });
    assertEqual(env.Cal.store.getSettings().sidebarWidth, 388, "ArrowRight tăng 16px");
    resizer.dispatchEvent({ type: "keydown", key: "Home", preventDefault: function () {} });
    assertEqual(env.Cal.store.getSettings().sidebarWidth, 240, "Home về tối thiểu 240px");
    resizer.dispatchEvent({ type: "keydown", key: "End", preventDefault: function () {} });
    assertEqual(env.Cal.store.getSettings().sidebarWidth, 480, "End lên tối đa 480px");
    resizer.dispatchEvent({ type: "keydown", key: "Enter", preventDefault: function () {} });
    assertEqual(env.Cal.store.getSettings().sidebarWidth, 272, "Enter đặt lại mặc định 272px");

    // Nháy đúp đặt lại mặc định
    env.Cal.store.setSidebarWidth(400);
    assertEqual(sidebar.style.getPropertyValue("--sidebar-w"), "400px", "pref update cập nhật ngay --sidebar-w");
    resizer.dispatchEvent({ type: "dblclick", preventDefault: function () {} });
    assertEqual(env.Cal.store.getSettings().sidebarWidth, 272, "nháy đúp đặt lại 272px");
    assertEqual(counters.miniCal, 0, "vẫn 0 lần renderAll");
  });

  test("Sidebar Fulltext: tooltip nổi chỉ hiện khi chữ bị tràn, không chèn HTML, tạm ẩn title gốc và tắt khi đã mở rộng", function () {
    const xssTitle = "<img src=x onerror=alert(1)> Báo cáo thực tập dài vượt thanh bên";
    const ctx = makeSidebarAppEnv({
      schemaVersion: 1,
      events: [],
      settings: {
        hiddenCategories: [],
        sidebarCollapsed: false,
        tasks: [
          { id: "t-xss", title: xssTitle, durationMin: 60, categoryId: "study", completed: false, scheduledEventId: null, createdAt: 1, updatedAt: 1 }
        ]
      }
    });
    const { doc, sidebar } = ctx;
    const item = doc.getElementById("tasks-list").querySelector(".task-item");
    const body = item.querySelector(".task-body");
    const titleEl = item.querySelector(".task-title");

    // 1. Khi chữ KHÔNG tràn (scrollWidth <= clientWidth): không hiện tooltip
    titleEl.clientWidth = 180;
    titleEl.scrollWidth = 140;
    sidebar.dispatchEvent({ type: "focusin", target: body });
    const tipNone = doc.getElementById("sidebar-fulltext-tip");
    assert(!tipNone || hasCls(tipNone, "hidden"), "không hiện tooltip khi chữ không bị rút gọn");

    // 2. Khi chữ BỊ tràn (scrollWidth > clientWidth): hiện tooltip với textContent an toàn & tạm ẩn title gốc
    titleEl.scrollWidth = 340;
    sidebar.dispatchEvent({ type: "focusin", target: body });
    const tip = doc.getElementById("sidebar-fulltext-tip");
    assert(tip && !hasCls(tip, "hidden"), "hiện tooltip nổi khi chữ bị tràn");
    assertEqual(tip.textContent, xssTitle, "tooltip hiển thị đúng toàn văn qua textContent");
    assertEqual(tip.children.length, 0, "không tạo phần tử HTML con từ tiêu đề người dùng");
    assertEqual(titleEl.title, "", "tạm ẩn title gốc tránh chồng 2 tooltip");

    // 3. Cuộn thanh bên -> ẩn tooltip & khôi phục title gốc
    sidebar.dispatchEvent({ type: "scroll" });
    assertEqual(hasCls(tip, "hidden"), true, "cuộn thanh bên ẩn tooltip");
    assertEqual(titleEl.title, xssTitle, "khôi phục title gốc sau khi ẩn tooltip");

    // 4. Khi item đã mở rộng (.expanded): focus/hover không hiện tooltip thừa
    body.dispatchEvent({ type: "click", stopPropagation: function () {} });
    assertEqual(hasCls(item, "expanded"), true, "item đã mở rộng");
    sidebar.dispatchEvent({ type: "focusin", target: body });
    assertEqual(hasCls(tip, "hidden"), true, "không hiện tooltip khi mục đã mở rộng");
  });

  test("Sidebar Fulltext: index.html và css/styles.css khai báo đầy đủ resizer, expanded và tooltip", function () {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const css = fs.readFileSync(path.join(ROOT, "css", "styles.css"), "utf8");

    assert(html.indexOf('id="sidebar-resizer"') !== -1, "index.html có #sidebar-resizer");
    assert(css.indexOf("width: var(--sidebar-w, 272px)") !== -1, "CSS dùng biến --sidebar-w cho #sidebar");
    assert(css.indexOf(".sidebar-resizer") !== -1, "CSS định nghĩa .sidebar-resizer");
    assert(css.indexOf(".sidebar-fulltext-tip") !== -1, "CSS định nghĩa .sidebar-fulltext-tip");
    assert(css.indexOf(".task-item.expanded .task-title") !== -1, "CSS mở rộng .task-title");
    assert(css.indexOf(".habit-item.expanded .habit-title") !== -1, "CSS mở rộng .habit-title");
    assert(css.indexOf(".countdown-card.expanded .countdown-title") !== -1, "CSS mở rộng .countdown-title");
  });
};
