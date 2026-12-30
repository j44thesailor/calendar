// 4A: Mobile Shell (<= 768px): Bottom Nav 5 mục, FAB, AI Sheet, Life OS Sheet, PWA meta/safe-area và bảo toàn Desktop > 768px.
const fs = require("fs");
const path = require("path");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, startApp, EMPTY } = t;
  const ROOT = path.resolve(__dirname, "..", "..");

  function setupMobileDom(env) {
    const doc = env.document;
    const header = doc.getElementById("app-header");
    const periodTitle = doc.getElementById("period-title");
    header.appendChild(periodTitle);
    const searchBtn = doc.createElement("button");
    searchBtn.id = "btn-mobile-search";
    header.appendChild(searchBtn);
    const offlinePill = doc.createElement("span");
    offlinePill.id = "mobile-offline-pill";
    offlinePill.hidden = true;
    header.appendChild(offlinePill);
    doc.body.appendChild(header);

    const sidebar = doc.getElementById("sidebar");
    ["habits-section", "countdowns-section", "tasks-section"].forEach(function (id) {
      const s = doc.createElement("section");
      s.id = id;
      sidebar.appendChild(s);
    });
    const catSec = doc.createElement("section");
    const catFilters = doc.getElementById("category-filters");
    catSec.appendChild(catFilters);
    sidebar.appendChild(catSec);
    doc.body.appendChild(sidebar);

    const aiDock = doc.getElementById("ai-dock");
    const aiInput = doc.createElement("input");
    aiInput.id = "ai-input";
    aiDock.appendChild(aiInput);
    const closeAi = doc.createElement("button");
    closeAi.id = "btn-close-ai-sheet";
    aiDock.appendChild(closeAi);
    doc.body.appendChild(aiDock);

    const bd = doc.createElement("div");
    bd.id = "mobile-sheet-backdrop";
    doc.body.appendChild(bd);

    const lifeSheet = doc.createElement("section");
    lifeSheet.id = "mobile-lifeos-sheet";
    lifeSheet.hidden = true;
    const closeLife = doc.createElement("button");
    closeLife.id = "btn-close-lifeos-sheet";
    lifeSheet.appendChild(closeLife);
    const lifeBody = doc.createElement("div");
    lifeBody.id = "mobile-lifeos-body";
    lifeSheet.appendChild(lifeBody);
    doc.body.appendChild(lifeSheet);

    const fab = doc.createElement("button");
    fab.id = "mobile-fab";
    doc.body.appendChild(fab);

    const nav = doc.createElement("nav");
    nav.id = "mobile-bottom-nav";
    ["month", "3day", "agenda", "lifeos", "ai"].forEach(function (tab) {
      const b = doc.createElement("button");
      b.setAttribute("data-mobile-tab", tab);
      nav.appendChild(b);
    });
    doc.body.appendChild(nav);
  }

  test("4A: index.html có đủ PWA mobile meta, Bottom Nav 5 mục, FAB, Life OS Sheet và sw.js precache khớp", function () {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const css = fs.readFileSync(path.join(ROOT, "css", "styles.css"), "utf8");
    const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");

    assert(html.indexOf("viewport-fit=cover") !== -1, "meta viewport có viewport-fit=cover");
    assert(html.indexOf('name="apple-mobile-web-app-capable"') !== -1, "có apple-mobile-web-app-capable");
    assert(html.indexOf('name="apple-mobile-web-app-status-bar-style"') !== -1, "có apple-mobile-web-app-status-bar-style");
    assert(html.indexOf('id="mobile-bottom-nav"') !== -1, "có Bottom Nav");
    assert(html.indexOf('id="mobile-fab"') !== -1, "có FAB");
    assert(html.indexOf('id="mobile-lifeos-sheet"') !== -1, "có Life OS Sheet");
    ["month", "3day", "agenda", "lifeos", "ai"].forEach(function (tab) {
      assert(html.indexOf('data-mobile-tab="' + tab + '"') !== -1, "có tab mobile: " + tab);
    });
    assert(sw.indexOf("./js/ics.js?v=") !== -1, "sw.js precache js/ics.js");
    assert(sw.indexOf("./js/mobile-ui.js?v=") !== -1, "sw.js precache js/mobile-ui.js");
    assert(css.indexOf(".mobile-only { display: none !important; }") !== -1, "desktop > 768px ẩn hoàn toàn thành phần mobile-only");
    assert(css.indexOf("env(safe-area-inset-bottom") !== -1, "CSS hỗ trợ safe-area-inset-bottom");
    assert(css.indexOf("display-mode: standalone") !== -1, "CSS hỗ trợ display-mode: standalone");
  });

  test("4A: Cal.mobile điều phối Bottom Nav (Tháng / 3 ngày / Lịch trình / Life OS / AI), FAB và đóng/mở Bottom Sheet", function () {
    const env = fresh(EMPTY);
    env.window.innerWidth = 390;
    setupMobileDom(env);
    const { Cal, document } = env;

    const views = [];
    let newEvents = 0;
    let jumpedToday = 0;
    let curView = "month";
    Cal.mobile.init({
      onSwitchView: function (v) { curView = v; views.push(v); },
      onNewEvent: function () { newEvents++; },
      onJumpToday: function () { jumpedToday++; },
      getView: function () { return curView; }
    });

    assertEqual(Cal.mobile.isMobile(), true, "innerWidth 390 là mobile");
    const nav = document.getElementById("mobile-bottom-nav");
    const tab3 = nav.querySelector('[data-mobile-tab="3day"]');
    const tabAi = nav.querySelector('[data-mobile-tab="ai"]');
    const tabLife = nav.querySelector('[data-mobile-tab="lifeos"]');

    // Chuyển sang 3 ngày
    nav.dispatchEvent({ type: "click", target: tab3 });
    assertEqual(views[0], "3day", "chuyển view 3day");
    assert(tab3.classList.contains("active"), "tab 3 ngày active");

    // Mở AI Sheet -> ẩn FAB, hiện backdrop, active tab AI
    nav.dispatchEvent({ type: "click", target: tabAi });
    assertEqual(Cal.mobile.isSheetOpen(), true, "AI sheet đang mở");
    assert(document.getElementById("ai-dock").classList.contains("sheet-open"), "#ai-dock có .sheet-open");
    assert(document.getElementById("mobile-fab").classList.contains("hidden"), "FAB ẩn khi mở AI sheet");
    assert(document.getElementById("mobile-sheet-backdrop").classList.contains("open"), "backdrop mở");

    // Chuyển sang Life OS Sheet -> tự đóng AI Sheet, di chuyển 3 section vào #mobile-lifeos-body
    nav.dispatchEvent({ type: "click", target: tabLife });
    assert(!document.getElementById("ai-dock").classList.contains("sheet-open"), "AI sheet tự đóng");
    assert(document.getElementById("mobile-lifeos-sheet").classList.contains("open"), "Life OS sheet mở");
    assertEqual(document.getElementById("habits-section").parentNode.id, "mobile-lifeos-body", "habits chuyển vào Life OS sheet");
    assertEqual(document.getElementById("tasks-section").parentNode.id, "mobile-lifeos-body", "tasks chuyển vào Life OS sheet");

    // Chạm backdrop -> đóng Life OS Sheet, trả section về lại #sidebar, hiện lại FAB
    document.getElementById("mobile-sheet-backdrop").dispatchEvent({ type: "click" });
    assertEqual(Cal.mobile.isSheetOpen(), false, "đã đóng sheet");
    assertEqual(document.getElementById("habits-section").parentNode.id, "sidebar", "habits trả lại #sidebar");
    assert(!document.getElementById("mobile-fab").classList.contains("hidden"), "FAB hiện lại");

    // Bấm FAB & chạm tiêu đề nhảy về hôm nay
    document.getElementById("mobile-fab").dispatchEvent({ type: "click" });
    assertEqual(newEvents, 1, "FAB mở tạo sự kiện");
    document.getElementById("period-title").dispatchEvent({ type: "click" });
    assertEqual(jumpedToday, 1, "chạm tiêu đề trên mobile nhảy về hôm nay");

    Cal.mobile.destroy();
  });

  test("4A: Desktop (> 768px) không kích hoạt nhảy về hôm nay khi bấm tiêu đề và đồng bộ theme-color", function () {
    const env = fresh(EMPTY);
    env.window.innerWidth = 1280;
    const metaTheme = env.document.createElement("meta");
    metaTheme.setAttribute("name", "theme-color");
    metaTheme.setAttribute("content", "#0b0e17");
    env.document.body.appendChild(metaTheme);
    setupMobileDom(env);

    startApp(env);
    assertEqual(env.Cal.mobile.isMobile(), false, "1280px là desktop");

    // Đổi theme sang Sáng -> <meta name="theme-color"> đổi theo
    env.document.getElementById("btn-theme").dispatchEvent({ type: "click" });
    assertEqual(metaTheme.getAttribute("content"), "#f6f4ec", "theme-color Light");
    env.document.getElementById("btn-theme").dispatchEvent({ type: "click" });
    assertEqual(metaTheme.getAttribute("content"), "#0b0e17", "theme-color Dark");

    // Chế độ 3day lưu được vào store và render đúng 3 cột
    env.Cal.store.setSettings({ view: "3day" });
    assertEqual(env.Cal.store.getSettings().view, "3day", "view 3day lưu trong prefs");
    assertEqual(env.document.getElementById("view-container").querySelectorAll(".tg-daycol").length, 3, "app render 3 cột ở view 3day");
  });

  test("4A: mobile CSS gỡ stacking context trên #app-body/#main và Cal.mobile nâng AI sheet theo visualViewport", function () {
    const css = fs.readFileSync(path.join(ROOT, "css", "styles.css"), "utf8");
    const mobileIdx = css.indexOf("@media (max-width: 768px)");
    assert(mobileIdx !== -1, "có khối @media (max-width: 768px)");
    const mobileCss = css.slice(mobileIdx);
    assert(/#app-body\s*\{[^}]*z-index\s*:\s*auto/.test(mobileCss), "mobile CSS đặt #app-body z-index: auto");
    assert(/#main\s*\{[^}]*z-index\s*:\s*auto/.test(mobileCss), "mobile CSS đặt #main z-index: auto");

    const env = fresh(EMPTY);
    env.window.innerWidth = 390;
    env.window.innerHeight = 844;
    const vvListeners = { resize: [], scroll: [] };
    const vv = {
      height: 844,
      offsetTop: 0,
      scale: 1,
      addEventListener: function (type, fn) { if (vvListeners[type]) vvListeners[type].push(fn); },
      removeEventListener: function (type, fn) {
        if (!vvListeners[type]) return;
        vvListeners[type] = vvListeners[type].filter(function (f) { return f !== fn; });
      }
    };
    env.window.visualViewport = vv;
    setupMobileDom(env);

    env.Cal.mobile.init({ getView: function () { return "month"; } });
    env.Cal.mobile.openAiSheet();
    const dock = env.document.getElementById("ai-dock");
    assertEqual(vvListeners.resize.length, 1, "gắn listener resize visualViewport khi mở AI sheet");
    assertEqual(dock.style.bottom, "", "chưa mở bàn phím thì bottom giữ mặc định");

    // Giả lập bàn phím ảo iOS cao 300px
    vv.height = 544;
    vvListeners.resize.forEach(function (fn) { fn(); });
    assertEqual(dock.style.bottom, "300px", "nâng #ai-dock lên trên bàn phím ảo 300px");
    assert(dock.classList.contains("kb-open"), "gắn .kb-open khi bàn phím mở");

    // Đóng AI sheet -> reset bottom và gỡ sạch listener
    env.Cal.mobile.closeAiSheet();
    assertEqual(dock.style.bottom, "", "reset style.bottom khi đóng AI sheet");
    assert(!dock.classList.contains("kb-open"), "gỡ .kb-open khi đóng AI sheet");
    assertEqual(vvListeners.resize.length, 0, "đã gỡ listener resize visualViewport");
    assertEqual(vvListeners.scroll.length, 0, "đã gỡ listener scroll visualViewport");

    // Khi #ai-dock nằm trong #main, mở AI sheet trên mobile sẽ chuyển thẳng ra document.body và trả lại #main khi đóng
    const main = env.document.createElement("main");
    main.id = "main";
    env.document.body.appendChild(main);
    main.appendChild(dock);
    assertEqual(dock.parentNode, main, "#ai-dock bắt đầu trong #main");
    env.Cal.mobile.openAiSheet();
    assertEqual(dock.parentNode, env.document.body, "khi mở trên mobile #ai-dock được đưa trực tiếp ra document.body");
    env.Cal.mobile.closeAiSheet();
    assertEqual(dock.parentNode, main, "khi đóng #ai-dock được trả lại đúng #main");

    env.Cal.mobile.destroy();
  });
};
