(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const VALID_VIEWS = ["month", "week", "3day", "day", "agenda", "analytics"];
  const VALID_SEASONS = ["auto", "spring", "summer", "autumn", "winter"];
  const VALID_TIMES = ["auto", "dawn", "day", "dusk", "night"];
  const VALID_PIXEL_SCENES = ["lakeside", "lighthouse", "rain", "island", "temple", "teahouse", "custom"];
  const SEASON_LABELS = {
    spring: "Xuân",
    summer: "Hạ",
    autumn: "Thu",
    winter: "Đông"
  };
  const SCENE_LABELS = {
    lakeside: "Hồ 4 mùa",
    lighthouse: "Hải đăng",
    rain: "Trạm mưa",
    island: "Đảo nổi",
    temple: "Chùa Nhật",
    teahouse: "Nhà trà",
    custom: "Nền riêng"
  };
  const SCENE_FULL_LABELS = {
    lakeside: "Hồ 4 mùa",
    lighthouse: "Hải đăng gió biển",
    rain: "Trạm chờ mưa",
    island: "Đảo nổi thiên văn",
    temple: "Chùa Nhật 4 mùa",
    teahouse: "Nhà trà bên sông",
    custom: "Nền tùy chỉnh"
  };

  const SIDEBAR_MIN_W = 240;
  const SIDEBAR_DEFAULT_W = 272;
  const SIDEBAR_MAX_W = 480;

  const state = {
    currentDate: new Date(),
    selectedDate: null,
    view: "month", // month|week|3day|day|agenda|analytics
    hiddenCategories: [],
    sidebarCollapsed: false,
    sidebarWidth: SIDEBAR_DEFAULT_W,
    theme: "dark",
    showLunar: true,
    seasonMode: "auto",
    pixelScene: "lakeside",
    pixelCustomBgId: null,
    timeMode: "auto",
    searchQuery: "",
    sanctuaryCollapsed: false,
    focusActive: false,
    peekWorld: false
  };

  // Lựa chọn hiển thị riêng của máy. Khi không lưu được (chỉ đọc, đầy bộ nhớ) vẫn phải có hiệu lực trong phiên này:
  // sessionPrefs[key] = { value: đang dùng, stored: giá trị trong store lúc đó }. Store đổi sang giá trị khác thì theo store.
  const DEVICE_KEYS = ["sidebarCollapsed", "sidebarWidth", "view", "theme", "showLunar", "seasonMode", "pixelScene", "pixelCustomBgId"];
  let sessionPrefs = {};
  let storedHourHeight = null;

  let updateHeaderAria = null; // gán trong init() (cần các phần tử header); renderAll gọi lại mỗi lần render
  let sanctuaryController = null;
  let customBgs = [];
  let activeCustomBgUrl = null;
  let activeCustomBgIdRendered = null;
  let renderedView = null;
  let renderedShowLunar = null;
  let renderedTheme = null;
  let renderedSeasonMode = null;
  let renderedPixelScene = null;
  let renderedPixelCustomBgId = null;
  let pendingRender = false;
  let pendingRenderRafId = null;

  // Device-local IndexedDB store for custom uploaded backgrounds (images, animated GIFs, looping MP4/WebM)
  const BG_DB_NAME = "sanctuary.media.v1";
  const BG_STORE_NAME = "backgrounds";
  const BG_MAX_BYTES = 50 * 1024 * 1024;

  let bgDbPromise = null;

  function openBgDb() {
    if (bgDbPromise) return bgDbPromise;
    bgDbPromise = new Promise(function (resolve, reject) {
      if (typeof indexedDB === "undefined") {
        bgDbPromise = null;
        reject(new Error("no-idb"));
        return;
      }
      try {
        const req = indexedDB.open(BG_DB_NAME, 1);
        req.onupgradeneeded = function () {
          const db = req.result;
          if (!db.objectStoreNames.contains(BG_STORE_NAME)) {
            db.createObjectStore(BG_STORE_NAME, { keyPath: "id" });
          }
        };
        req.onsuccess = function () {
          const db = req.result;
          db.onversionchange = function () {
            try { db.close(); } catch (e) {}
            bgDbPromise = null;
          };
          db.onclose = function () {
            bgDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = function () {
          bgDbPromise = null;
          reject(req.error || new Error("idb-open-failed"));
        };
      } catch (e) {
        bgDbPromise = null;
        reject(e);
      }
    });
    return bgDbPromise;
  }

  function idbListBackgrounds() {
    return openBgDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          const tx = db.transaction(BG_STORE_NAME, "readonly");
          const req = tx.objectStore(BG_STORE_NAME).getAll();
          req.onsuccess = function () {
            const list = Array.isArray(req.result) ? req.result : [];
            list.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
            resolve(list);
          };
          req.onerror = function () { resolve([]); };
        } catch (e) {
          resolve([]);
        }
      });
    }).catch(function () { return []; });
  }

  function idbSaveBackground(record) {
    return openBgDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(BG_STORE_NAME, "readwrite");
        tx.objectStore(BG_STORE_NAME).put(record);
        tx.oncomplete = function () { resolve(record); };
        tx.onerror = function () { reject(tx.error || new Error("idb-put-failed")); };
      });
    });
  }

  function idbDeleteBackground(id) {
    return openBgDb().then(function (db) {
      return new Promise(function (resolve) {
        const tx = db.transaction(BG_STORE_NAME, "readwrite");
        tx.objectStore(BG_STORE_NAME).delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    }).catch(function () { return false; });
  }

  function getActiveCustomBg() {
    if (!customBgs.length) return null;
    if (state.pixelCustomBgId) {
      for (let i = 0; i < customBgs.length; i++) {
        if (customBgs[i].id === state.pixelCustomBgId) return customBgs[i];
      }
    }
    return customBgs[customBgs.length - 1] || null;
  }

  let lastPeekCustomSig = null;

  function renderPeekCustomList() {
    const host = document.getElementById("peek-custom-list");
    if (!host) return;
    const activeCustom = state.pixelScene === "custom" ? getActiveCustomBg() : null;
    const sig = (activeCustom ? activeCustom.id : "") + "|" + customBgs.map(function (b) { return b.id + ":" + (b.name || ""); }).join(",");
    if (sig === lastPeekCustomSig) return;
    lastPeekCustomSig = sig;
    host.textContent = "";
    customBgs.forEach(function (bg) {
      const chip = document.createElement("span");
      chip.className = "peek-custom-chip";
      const isActive = Boolean(activeCustom && activeCustom.id === bg.id);
      if (isActive) chip.classList.add("active");

      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "peek-custom-pick";
      pickBtn.textContent = bg.name || "Nền riêng";
      pickBtn.title = "Dùng nền: " + (bg.name || "Nền riêng");
      pickBtn.setAttribute("aria-pressed", isActive ? "true" : "false");
      pickBtn.addEventListener("click", function () {
        state.pixelScene = "custom";
        state.pixelCustomBgId = bg.id;
        syncSanctuaryWorld();
        saveSettings();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "peek-custom-del";
      delBtn.textContent = "×";
      delBtn.title = "Xóa nền " + (bg.name || "riêng");
      delBtn.setAttribute("aria-label", delBtn.title);
      delBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        const removedId = bg.id;
        customBgs = customBgs.filter(function (x) { return x.id !== removedId; });
        idbDeleteBackground(removedId);
        if (state.pixelCustomBgId === removedId) {
          const fallback = customBgs.length ? customBgs[customBgs.length - 1] : null;
          if (fallback) {
            state.pixelCustomBgId = fallback.id;
          } else {
            state.pixelCustomBgId = null;
            if (state.pixelScene === "custom") state.pixelScene = "lakeside";
          }
          saveSettings();
        }
        syncSanctuaryWorld();
        if (Cal.toast) Cal.toast.show("Đã xóa nền tùy chỉnh", { type: "info" });
      });

      chip.appendChild(pickBtn);
      chip.appendChild(delBtn);
      host.appendChild(chip);
    });
  }

  function applyCustomBackgroundLayer() {
    const canvasEl = document.getElementById("pixel-bg-canvas");
    const layerEl = document.getElementById("custom-bg-layer");
    const imgEl = document.getElementById("custom-bg-img");
    const vidEl = document.getElementById("custom-bg-video");
    const useCustom = state.pixelScene === "custom";
    const bg = useCustom ? getActiveCustomBg() : null;

    if (!bg) {
      if (layerEl) layerEl.classList.add("hidden");
      if (vidEl) {
        try { vidEl.pause(); } catch (e) {}
        vidEl.classList.add("hidden");
      }
      if (imgEl) imgEl.classList.add("hidden");
      if (canvasEl) canvasEl.classList.remove("hidden");
      if (activeCustomBgUrl && typeof URL !== "undefined" && URL.revokeObjectURL) {
        URL.revokeObjectURL(activeCustomBgUrl);
        activeCustomBgUrl = null;
        activeCustomBgIdRendered = null;
      }
      return false;
    }

    if (canvasEl) canvasEl.classList.add("hidden");
    if (layerEl) layerEl.classList.remove("hidden");
    if (activeCustomBgIdRendered !== bg.id) {
      if (activeCustomBgUrl && typeof URL !== "undefined" && URL.revokeObjectURL) {
        URL.revokeObjectURL(activeCustomBgUrl);
      }
      activeCustomBgUrl = (typeof URL !== "undefined" && URL.createObjectURL && bg.blob)
        ? URL.createObjectURL(bg.blob)
        : (bg.dataUrl || null);
      activeCustomBgIdRendered = bg.id;
      if (bg.kind === "video" && vidEl) {
        if (imgEl) imgEl.classList.add("hidden");
        vidEl.src = activeCustomBgUrl || "";
        vidEl.muted = true;
        vidEl.loop = true;
        vidEl.classList.remove("hidden");
        try {
          const p = vidEl.play();
          if (p && typeof p.catch === "function") p.catch(function () {});
        } catch (e) {}
      } else if (imgEl) {
        if (vidEl) {
          try { vidEl.pause(); } catch (e) {}
          vidEl.classList.add("hidden");
        }
        imgEl.src = activeCustomBgUrl || "";
        imgEl.classList.remove("hidden");
      }
    } else if (bg.kind === "video" && vidEl && vidEl.paused) {
      try {
        const p = vidEl.play();
        if (p && typeof p.catch === "function") p.catch(function () {});
      } catch (e) {}
    }
    return true;
  }

  function renderIconSlots() {
    if (!Cal.icons || typeof Cal.icons.renderInto !== "function") return;
    document.querySelectorAll("[data-icon]").forEach(function (el) {
      const name = el.getAttribute("data-icon");
      if (!name || !Cal.icons.has(name)) return;
      const rawSize = Number(el.getAttribute("data-icon-size"));
      const size = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 16;
      Cal.icons.renderInto(el, name, { size: size });
    });
  }

  function getEffectiveSeason() {
    const month1to12 = state.currentDate.getMonth() + 1;
    if (Cal.pixelWorld && typeof Cal.pixelWorld.getSeasonForMonth === "function") {
      return Cal.pixelWorld.getSeasonForMonth(month1to12, state.seasonMode);
    }
    if (state.seasonMode !== "auto") return state.seasonMode;
    if (month1to12 <= 3) return "spring";
    if (month1to12 <= 6) return "summer";
    if (month1to12 <= 9) return "autumn";
    return "winter";
  }

  function applyTheme() {
    const isLight = state.theme === "light";
    document.documentElement.dataset.theme = isLight ? "light" : "dark";
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", isLight ? "#f6f4ec" : "#0b0e17");
    const btn = document.getElementById("btn-theme");
    if (btn) {
      if (Cal.icons && typeof Cal.icons.renderInto === "function") {
        Cal.icons.renderInto(btn, isLight ? "moon" : "sun", { size: 16 });
      } else {
        btn.textContent = isLight ? "Tối" : "Sáng";
      }
      btn.title = isLight ? "Chuyển sang chế độ Tối" : "Chuyển sang chế độ Sáng";
      btn.setAttribute("aria-label", btn.title);
    }
  }

  function syncLunarToggleBtn() {
    const btn = document.getElementById("btn-lunar-toggle");
    if (!btn) return;
    const enabled = state.showLunar !== false;
    btn.classList.toggle("active", enabled);
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    btn.title = enabled ? "Đang bật Lịch Âm (bấm để tắt)" : "Đang tắt Lịch Âm (bấm để bật)";
    btn.setAttribute("aria-label", btn.title);
  }

  function applySeasonState() {
    const effective = getEffectiveSeason();
    document.documentElement.dataset.season = effective;
    const rawScene = VALID_PIXEL_SCENES.indexOf(state.pixelScene) !== -1 ? state.pixelScene : "lakeside";
    const activeCustom = rawScene === "custom" ? getActiveCustomBg() : null;
    const sceneId = (rawScene === "custom" && !activeCustom) ? "lakeside" : rawScene;
    const sceneShort = activeCustom ? activeCustom.name : (SCENE_LABELS[sceneId] || "Hồ 4 mùa");
    const sceneFull = activeCustom ? activeCustom.name : (SCENE_FULL_LABELS[sceneId] || "Hồ 4 mùa");
    const isDarkVariant = (state.timeMode === "night" || state.timeMode === "dusk")
      ? true
      : ((state.timeMode === "day" || state.timeMode === "dawn") ? false : state.theme === "dark");
    const labelEl = document.getElementById("sanctuary-season-label");
    const seasonName = SEASON_LABELS[effective] || effective;
    if (labelEl) {
      if (sceneId === "custom") {
        labelEl.textContent = "Nền riêng";
      } else {
        labelEl.textContent = sceneShort + " · " + seasonName;
      }
    }
    const peekLabel = document.getElementById("peek-scene-label");
    if (peekLabel) {
      if (sceneId === "lakeside") {
        peekLabel.textContent = sceneShort + " · Mùa " + seasonName;
      } else if (sceneId === "custom") {
        peekLabel.textContent = "Nền riêng · " + sceneFull;
      } else {
        peekLabel.textContent = sceneShort + " · " + seasonName + " · " + (isDarkVariant ? "Đêm" : "Ngày");
      }
    }
    const peekBar = document.getElementById("peek-scene-bar");
    if (peekBar) {
      peekBar.querySelectorAll("[data-scene-btn]").forEach(function (btn) {
        const active = btn.getAttribute("data-scene-btn") === sceneId;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }
    renderPeekCustomList();
    const bar = document.getElementById("sanctuary-season-bar");
    if (bar) {
      bar.querySelectorAll("[data-season-btn]").forEach(function (btn) {
        const active = btn.getAttribute("data-season-btn") === state.seasonMode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }
    const timeBar = document.getElementById("sanctuary-time-bar");
    if (timeBar) {
      timeBar.querySelectorAll("[data-time-btn]").forEach(function (btn) {
        const active = btn.getAttribute("data-time-btn") === state.timeMode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }
  }

  function setPeekWorld(next) {
    state.peekWorld = Boolean(next);
    if (document.body) {
      document.body.classList.toggle("peek-world", state.peekWorld);
    }
    const peekBar = document.getElementById("pixel-peek-bar");
    if (peekBar) {
      peekBar.classList.toggle("hidden", !state.peekWorld);
      peekBar.setAttribute("aria-hidden", state.peekWorld ? "false" : "true");
    }
  }

  function getTodayHabitStats() {
    if (!Cal.store) return { habitDoneCount: 0, habitTotalCount: 0 };
    const habits = typeof Cal.store.getHabits === "function" ? Cal.store.getHabits() : [];
    const logs = typeof Cal.store.getHabitLogs === "function" ? Cal.store.getHabitLogs() : {};
    const todayISO = Cal.date.toISODate(new Date());
    const doneIds = Array.isArray(logs[todayISO]) ? logs[todayISO] : [];
    let doneCount = 0;
    for (let i = 0; i < habits.length; i++) {
      if (doneIds.indexOf(habits[i].id) !== -1) doneCount++;
    }
    return { habitDoneCount: doneCount, habitTotalCount: habits.length };
  }

  function syncSanctuaryWorld() {
    applySeasonState();
    renderedTheme = state.theme;
    renderedSeasonMode = state.seasonMode;
    renderedPixelScene = state.pixelScene;
    renderedPixelCustomBgId = state.pixelCustomBgId;
    const showingCustom = applyCustomBackgroundLayer();
    if (!sanctuaryController || typeof sanctuaryController.setState !== "function") return;
    const now = new Date();
    const stats = getTodayHabitStats();
    sanctuaryController.setState({
      scene: showingCustom ? "lakeside" : state.pixelScene,
      animate: !showingCustom,
      month: state.currentDate.getMonth() + 1,
      seasonMode: state.seasonMode,
      timeMode: state.timeMode,
      theme: state.theme,
      hourFloat: now.getHours() + now.getMinutes() / 60,
      habitDoneCount: stats.habitDoneCount,
      habitTotalCount: stats.habitTotalCount,
      focusActive: state.focusActive
    });
  }

  function getMaxSidebarWidth() {
    if (typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth > 768) {
      return Math.max(SIDEBAR_MIN_W, Math.min(SIDEBAR_MAX_W, Math.floor(window.innerWidth * 0.45)));
    }
    return SIDEBAR_MAX_W;
  }

  function clampSidebarWidth(raw) {
    const num = typeof raw === "number" && isFinite(raw) ? Math.round(raw) : SIDEBAR_DEFAULT_W;
    return Math.max(SIDEBAR_MIN_W, Math.min(getMaxSidebarWidth(), num));
  }

  function applySidebarWidth() {
    const w = clampSidebarWidth(state.sidebarWidth);
    const sidebar = document.getElementById("sidebar");
    if (sidebar && sidebar.style && typeof sidebar.style.setProperty === "function") {
      sidebar.style.setProperty("--sidebar-w", w + "px");
    }
    const resizer = document.getElementById("sidebar-resizer");
    if (resizer) {
      resizer.setAttribute("aria-valuenow", String(w));
      resizer.setAttribute("aria-valuemax", String(getMaxSidebarWidth()));
    }
  }

  function applySidebarCollapsed() {
    const sidebar = document.getElementById("sidebar");
    if (sidebar) {
      if (state.sidebarCollapsed) sidebar.classList.add("collapsed");
      else sidebar.classList.remove("collapsed");
    }
    applySidebarWidth();
    if (updateHeaderAria) updateHeaderAria();
  }

  function cancelScheduledRender() {
    if (pendingRenderRafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(pendingRenderRafId);
      } else {
        clearTimeout(pendingRenderRafId);
      }
      pendingRenderRafId = null;
    }
    pendingRender = false;
  }

  function flushScheduledRender() {
    pendingRenderRafId = null;
    if (!pendingRender) return;
    pendingRender = false;
    syncFromStore();
    setActiveViewButton();
    renderAll();
  }

  function scheduleRender() {
    if (pendingRender) return;
    pendingRender = true;
    if (typeof requestAnimationFrame === "function") {
      pendingRenderRafId = requestAnimationFrame(flushScheduledRender);
    } else {
      pendingRenderRafId = setTimeout(flushScheduledRender, 0);
    }
  }

  function onStoreNotify(_nextState, source) {
    if (source === "pref") {
      syncFromStore();
      setActiveViewButton();
      applySidebarCollapsed();
      if (
        state.theme !== renderedTheme ||
        state.seasonMode !== renderedSeasonMode ||
        state.pixelScene !== renderedPixelScene ||
        state.pixelCustomBgId !== renderedPixelCustomBgId
      ) {
        syncSanctuaryWorld();
      }
      if (state.view !== renderedView || state.showLunar !== renderedShowLunar) {
        renderAll();
      }
      return;
    }
    scheduleRender();
  }

  function syncFromStore() {
    const s = Cal.store.getSettings();
    state.hiddenCategories = (s.hiddenCategories || []).slice();
    state.sidebarCollapsed = !!s.sidebarCollapsed;
    state.sidebarWidth = (typeof s.sidebarWidth === "number" && isFinite(s.sidebarWidth))
      ? Math.max(SIDEBAR_MIN_W, Math.min(SIDEBAR_MAX_W, Math.round(s.sidebarWidth)))
      : SIDEBAR_DEFAULT_W;
    state.view = VALID_VIEWS.indexOf(s.view) !== -1 ? s.view : "month";
    state.theme = s.theme === "light" ? "light" : "dark";
    state.showLunar = s.showLunar !== false;
    state.seasonMode = VALID_SEASONS.indexOf(s.seasonMode) !== -1 ? s.seasonMode : "auto";
    state.pixelScene = VALID_PIXEL_SCENES.indexOf(s.pixelScene) !== -1 ? s.pixelScene : "lakeside";
    state.pixelCustomBgId = typeof s.pixelCustomBgId === "string" ? s.pixelCustomBgId : null;
    DEVICE_KEYS.forEach(function (k) {
      const pref = sessionPrefs[k];
      if (!pref) return;
      if (pref.stored === s[k]) state[k] = pref.value;
      else delete sessionPrefs[k];
    });
    // Chỉ theo store khi store đổi: mức phóng to chưa lưu được không bị trả về giữa chừng.
    if (Cal.views && typeof Cal.views.setHourHeight === "function" && typeof s.hourHeight === "number" && s.hourHeight !== storedHourHeight) {
      storedHourHeight = s.hourHeight;
      Cal.views.setHourHeight(s.hourHeight);
    }
    applyTheme();
    syncLunarToggleBtn();
    applySeasonState();
    applySidebarWidth();
  }

  function refreshFromStore() { syncFromStore(); setActiveViewButton(); renderAll(); }

  function saveSettings() {
    const stored = Cal.store.getSettings();
    sessionPrefs = {};
    DEVICE_KEYS.forEach(function (k) {
      if (state[k] !== stored[k]) sessionPrefs[k] = { value: state[k], stored: stored[k] };
    });
    Cal.store.setSettings({
      hiddenCategories: state.hiddenCategories,
      sidebarCollapsed: state.sidebarCollapsed,
      sidebarWidth: state.sidebarWidth,
      view: state.view,
      theme: state.theme,
      showLunar: state.showLunar,
      seasonMode: state.seasonMode,
      pixelScene: state.pixelScene,
      pixelCustomBgId: state.pixelCustomBgId
    });
    if (Cal.store.saveError()) refreshFromStore(); // store không notify khi lưu hỏng, phải tự vẽ lại
  }

  function setActiveViewButton() {
    document.querySelectorAll(".view-switch button").forEach(function (x) {
      x.classList.toggle("active", x.dataset.view === state.view);
    });
    if (Cal.mobile && typeof Cal.mobile.setActiveTab === "function" && !(Cal.mobile.isSheetOpen && Cal.mobile.isSheetOpen())) {
      Cal.mobile.setActiveTab(state.view);
    }
  }

  function titleForView() {
    if (state.view === "month") return Cal.date.monthTitle(state.currentDate);
    if (state.view === "week") return Cal.date.weekRangeTitle(state.currentDate);
    if (state.view === "3day") {
      const s = Cal.date.startOfDay(state.currentDate);
      const e = Cal.date.addDays(s, 2);
      const fm = new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "numeric" });
      return fm.format(s) + " – " + fm.format(e) + "/" + e.getFullYear();
    }
    if (state.view === "agenda") return "Lịch trình · " + Cal.date.monthTitle(state.currentDate);
    if (state.view === "analytics") return "Thống kê · Năm " + state.currentDate.getFullYear();
    return Cal.date.dayTitle(state.currentDate);
  }

  function searchEvents(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const now = new Date();
    const startISO = Cal.date.toISODate(Cal.date.addDays(now, -90));
    const endISO = Cal.date.toISODate(Cal.date.addDays(now, 365));
    const expanded = Cal.store.eventsInRange(startISO, endISO);
    const seen = {};
    const out = [];
    expanded.forEach(function (ev) {
      if ((ev.title && ev.title.toLowerCase().indexOf(q) !== -1) ||
          (ev.description && ev.description.toLowerCase().indexOf(q) !== -1)) {
        const key = (ev.masterId || ev.id) + "|" + ev.date;
        if (!seen[key]) { seen[key] = true; out.push(ev); }
      }
    });
    Cal.store.allEvents().forEach(function (ev) {
      if ((ev.title && ev.title.toLowerCase().indexOf(q) !== -1) ||
          (ev.description && ev.description.toLowerCase().indexOf(q) !== -1)) {
        const key = ev.id + "|" + ev.date;
        if (!seen[key]) { seen[key] = true; out.push(ev); }
      }
    });
    out.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.start || "").localeCompare(b.start || "");
    });
    return out;
  }

  function renderStatusIconText(el, iconName, text, fallbackPrefix) {
    el.textContent = "";
    if (Cal.icons && typeof Cal.icons.svg === "function") {
      const iconNode = Cal.icons.svg(iconName, { size: 12, className: "status-icon" });
      if (iconNode) el.appendChild(iconNode);
      else if (fallbackPrefix) el.appendChild(document.createTextNode(fallbackPrefix + " "));
    } else if (fallbackPrefix) {
      el.appendChild(document.createTextNode(fallbackPrefix + " "));
    }
    const span = document.createElement("span");
    span.textContent = text;
    el.appendChild(span);
  }

  function formatStorageBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return b + " B";
    const kb = b / 1024;
    if (kb < 100) return kb.toFixed(1) + " KB";
    return Math.round(kb) + " KB";
  }

  let lastStorageLedSig = null;

  function updateStorageLed() {
    const btn = document.getElementById("btn-storage-led");
    if (!btn || !Cal.store || typeof Cal.store.getSyncPayloadSize !== "function") return;
    const info = Cal.store.getSyncPayloadSize();
    const sig = info.bytes + "|" + info.level + "|" + info.color;
    if (sig === lastStorageLedSig) return;
    lastStorageLedSig = sig;
    btn.style.setProperty("--led-color", info.color);
    btn.setAttribute("data-level", info.level);
    const label = document.getElementById("storage-led-label");
    const sizeText = formatStorageBytes(info.bytes);
    const maxKb = Math.round(info.maxBytes / 1024);
    if (label) label.textContent = sizeText + " / " + maxKb + " KB";
    const statusWord = info.level === "red" ? "Gần đầy" : (info.level === "yellow" ? "Trung bình" : "Ổn định");
    const tip = "Dung lượng Firestore: " + sizeText + " / " + maxKb + " KB (" + info.percent + "% · " + statusWord + ") — Bấm để xóa bớt dữ liệu cũ";
    btn.title = tip;
    btn.setAttribute("aria-label", tip);
  }

  function hasClass(el, cls) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === "function" && el.classList.contains(cls)) return true;
    return typeof el.className === "string" && (" " + el.className + " ").indexOf(" " + cls + " ") !== -1;
  }

  function captureViewFocus(container) {
    if (!container || typeof document === "undefined" || !document.activeElement || !container.contains(document.activeElement)) {
      return null;
    }
    const active = document.activeElement;
    if (hasClass(active, "ev-check-btn")) {
      const evEl = active.closest ? active.closest("[data-event-id]") : null;
      if (evEl && evEl.dataset) {
        return { kind: "evCheck", eventId: evEl.dataset.eventId, occDate: evEl.dataset.occDate || "" };
      }
    }
    if (active.dataset && active.dataset.eventId) {
      return { kind: "ev", eventId: active.dataset.eventId, occDate: active.dataset.occDate || "" };
    }
    if (hasClass(active, "month-cell") && active.dataset && active.dataset.iso) {
      return { kind: "cell", iso: active.dataset.iso };
    }
    return null;
  }

  function restoreViewFocus(container, focus) {
    if (!container || !focus) return;
    if (focus.kind === "ev" || focus.kind === "evCheck") {
      const nodes = container.querySelectorAll("[data-event-id]");
      for (let i = 0; i < nodes.length; i++) {
        const d = nodes[i].dataset;
        if (d && d.eventId === focus.eventId && (d.occDate || "") === focus.occDate) {
          const target = focus.kind === "evCheck" ? (nodes[i].querySelector(".ev-check-btn") || nodes[i]) : nodes[i];
          if (target && typeof target.focus === "function") target.focus();
          return;
        }
      }
    } else if (focus.kind === "cell") {
      const cells = container.querySelectorAll(".month-cell");
      for (let i = 0; i < cells.length; i++) {
        if (cells[i].dataset && cells[i].dataset.iso === focus.iso) {
          if (typeof cells[i].focus === "function") cells[i].focus();
          return;
        }
      }
    }
  }

  function captureCategoryFocus(cbContainer) {
    if (!cbContainer || typeof document === "undefined" || !document.activeElement || !cbContainer.contains(document.activeElement)) {
      return null;
    }
    const active = document.activeElement;
    if (active.dataset && active.dataset.cat) {
      return { kind: "catCheck", cat: active.dataset.cat };
    }
    if (hasClass(active, "cat-del-btn")) {
      const wrap = active.closest ? active.closest(".cat-filter") : null;
      const cb = wrap ? wrap.querySelector("input") : null;
      if (cb && cb.dataset && cb.dataset.cat) {
        return { kind: "catDel", cat: cb.dataset.cat };
      }
    }
    return null;
  }

  function restoreCategoryFocus(cbContainer, focus) {
    if (!cbContainer || !focus) return;
    const inputs = cbContainer.querySelectorAll("input");
    for (let i = 0; i < inputs.length; i++) {
      if (inputs[i].dataset && inputs[i].dataset.cat === focus.cat) {
        if (focus.kind === "catDel") {
          const wrap = inputs[i].closest ? inputs[i].closest(".cat-filter") : null;
          const del = wrap ? wrap.querySelector(".cat-del-btn") : null;
          if (del && typeof del.focus === "function") del.focus();
          else if (typeof inputs[i].focus === "function") inputs[i].focus();
        } else if (typeof inputs[i].focus === "function") {
          inputs[i].focus();
        }
        return;
      }
    }
  }

  function renderAll() {
    cancelScheduledRender();
    const container = document.getElementById("view-container");
    const sameView = renderedView === state.view;
    const keepScroll = !state.searchQuery && (state.view === "week" || state.view === "3day" || state.view === "day");
    const bodyOld = keepScroll ? document.querySelector(".tg-body") : null;
    const savedScrollTop = (bodyOld && typeof bodyOld.scrollTop === "number") ? bodyOld.scrollTop : null;
    const savedScrollLeft = (bodyOld && typeof bodyOld.scrollLeft === "number") ? bodyOld.scrollLeft : null;
    const agendaOld = (!state.searchQuery && sameView && state.view === "agenda") ? document.querySelector(".agenda-view") : null;
    const savedAgendaScrollTop = (agendaOld && typeof agendaOld.scrollTop === "number") ? agendaOld.scrollTop : null;
    const savedContainerScrollTop = (sameView && container && typeof container.scrollTop === "number") ? container.scrollTop : null;
    const sidebar = document.getElementById("sidebar");
    const savedSidebarScrollTop = (sidebar && typeof sidebar.scrollTop === "number") ? sidebar.scrollTop : null;
    const savedViewFocus = captureViewFocus(container);
    let monthRangeStartISO = null;
    let monthRangeEndISO = null;
    let monthRangeEvents = null;

    if (state.searchQuery && state.searchQuery.trim()) {
      Cal.views.renderSearchResults(container, state.searchQuery.trim(), searchEvents(state.searchQuery));
    } else if (state.view === "analytics") {
      if (Cal.analytics && typeof Cal.analytics.render === "function") {
        Cal.analytics.render(container, state);
      }
    } else {
      let rangeStartISO, rangeEndISO;
      if (state.view === "month") {
        const year = state.currentDate.getFullYear();
        const month = state.currentDate.getMonth();
        const first = new Date(year, month, 1);
        const start = Cal.date.startOfWeek(first);
        rangeStartISO = Cal.date.toISODate(start);
        rangeEndISO = Cal.date.toISODate(Cal.date.addDays(start, 41));
      } else if (state.view === "week") {
        const start = Cal.date.startOfWeek(state.currentDate);
        rangeStartISO = Cal.date.toISODate(start);
        rangeEndISO = Cal.date.toISODate(Cal.date.addDays(start, 6));
      } else if (state.view === "3day") {
        const start = Cal.date.startOfDay(state.currentDate);
        rangeStartISO = Cal.date.toISODate(start);
        rangeEndISO = Cal.date.toISODate(Cal.date.addDays(start, 2));
      } else if (state.view === "agenda") {
        rangeStartISO = Cal.date.toISODate(state.currentDate);
        rangeEndISO = Cal.date.toISODate(Cal.date.addDays(state.currentDate, 60));
      } else {
        rangeStartISO = Cal.date.toISODate(state.currentDate);
        rangeEndISO = rangeStartISO;
      }
      const events = Cal.store.eventsInRange(rangeStartISO, rangeEndISO);
      if (state.view === "month") {
        monthRangeStartISO = rangeStartISO;
        monthRangeEndISO = rangeEndISO;
        monthRangeEvents = events;
      }

      if (state.view === "month") Cal.views.renderMonth(container, state, events);
      else if (state.view === "week") Cal.views.renderWeek(container, state, events);
      else if (state.view === "3day") Cal.views.renderThreeDay(container, state, events);
      else if (state.view === "agenda") Cal.views.renderAgenda(container, state, events);
      else Cal.views.renderDay(container, state, events);
    }

    const mini = document.getElementById("mini-cal");
    const miniFirst = new Date(state.currentDate.getFullYear(), state.currentDate.getMonth(), 1);
    const miniStart = Cal.date.startOfWeek(miniFirst);
    const miniStartISO = Cal.date.toISODate(miniStart);
    const miniEndISO = Cal.date.toISODate(Cal.date.addDays(miniStart, 41));
    const miniEvents = (monthRangeEvents && miniStartISO === monthRangeStartISO && miniEndISO === monthRangeEndISO)
      ? monthRangeEvents
      : Cal.store.eventsInRange(miniStartISO, miniEndISO);
    Cal.views.renderMiniCal(mini, state, miniEvents);

    if (Cal.habits && typeof Cal.habits.render === "function") {
      Cal.habits.render(
        document.getElementById("habits-list"),
        document.getElementById("countdowns-list")
      );
    }
    if (Cal.tasks && typeof Cal.tasks.render === "function") {
      Cal.tasks.render(document.getElementById("tasks-list"));
    }

    syncSanctuaryWorld();

    // sidebar collapsed & width
    if (sidebar) {
      if (state.sidebarCollapsed) sidebar.classList.add("collapsed");
      else sidebar.classList.remove("collapsed");
    }
    applySidebarWidth();

    // category checkboxes
    const cbContainer = document.getElementById("category-filters");
    const savedCatFocus = captureCategoryFocus(cbContainer);
    cbContainer.innerHTML = "";
    const allCats = (typeof Cal.store.getCategories === "function") ? Cal.store.getCategories() : Cal.store.CATEGORIES;
    const allEvs = Cal.store.allEvents();
    const catCounts = Object.create(null);
    for (let i = 0; i < allEvs.length; i++) {
      const cid = allEvs[i].categoryId;
      catCounts[cid] = (catCounts[cid] || 0) + 1;
    }
    const ro = Cal.store.isReadOnly();
    allCats.forEach(function (c) {
      const count = catCounts[c.id] || 0;
      const wrap = document.createElement("label");
      wrap.className = "cat-filter";
      if (state.hiddenCategories.indexOf(c.id) !== -1) wrap.classList.add("dimmed");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = state.hiddenCategories.indexOf(c.id) === -1;
      cb.dataset.cat = c.id;
      cb.className = "sr-only";
      cb.addEventListener("change", function () {
        if (cb.checked) state.hiddenCategories = state.hiddenCategories.filter(function (x) { return x !== c.id; });
        else if (state.hiddenCategories.indexOf(c.id) === -1) state.hiddenCategories.push(c.id);
        saveSettings();
      });
      const dot = document.createElement("span");
      dot.className = "cat-dot";
      if (state.hiddenCategories.indexOf(c.id) !== -1) dot.classList.add("hollow");
      dot.style.setProperty("--cat", c.color);
      const name = document.createElement("span");
      name.className = "cat-name";
      name.textContent = c.name;
      name.title = c.name;
      name.setAttribute("data-full-text", c.name);
      const cnt = document.createElement("span");
      cnt.className = "cat-count";
      cnt.textContent = count;
      wrap.appendChild(cb); wrap.appendChild(dot); wrap.appendChild(name); wrap.appendChild(cnt);
      if (c.custom && !ro) {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "cat-del-btn";
        if (Cal.icons && typeof Cal.icons.renderInto === "function") {
          Cal.icons.renderInto(del, "close", { size: 12 });
        } else {
          del.textContent = "×";
        }
        del.title = "Xóa danh mục " + c.name;
        del.setAttribute("aria-label", "Xóa danh mục " + c.name);
        del.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          const undo = Cal.store.undoPoint();
          if (Cal.store.deleteCategory(c.id)) {
            if (Cal.toast) {
              Cal.toast.show("Đã xóa danh mục “" + c.name + "”", {
                type: "info",
                timeout: 12000,
                actionLabel: "Hoàn tác",
                onAction: function () {
                  if (undo()) Cal.toast.show("Đã hoàn tác xóa danh mục \"" + c.name + "\"", { type: "success" });
                }
              });
            }
          }
        });
        wrap.appendChild(del);
      }
      cbContainer.appendChild(wrap);
    });
    restoreCategoryFocus(cbContainer, savedCatFocus);

    const viewTitle = titleForView();
    document.getElementById("period-title").textContent = viewTitle;
    const sl = document.getElementById("status-left");
    const sr = document.getElementById("status-right");
    updateStorageLed();
    if (sl) sl.textContent = "đang xem: " + viewTitle;
    if (sr) {
      if (ro) {
        renderStatusIconText(sr, "lock", "chỉ đọc (dữ liệu từ phiên bản mới hơn)", "[chỉ đọc]");
        sr.style.color = "";
      } else if (Cal.store.saveError()) {
        renderStatusIconText(sr, "close", "chưa lưu được (bộ nhớ đầy hoặc chế độ riêng tư)", "!");
        sr.style.color = "#ff6b6b";
      } else {
        sr.textContent = "đã lưu: " + allEvs.length + " sự kiện";
        sr.style.color = "";
      }
    }

    const btnNew = document.getElementById("btn-new-event");
    if (btnNew) {
      btnNew.disabled = ro;
      btnNew.setAttribute("aria-disabled", String(ro));
    }
    const btnAddCat = document.getElementById("btn-add-category");
    if (btnAddCat) {
      btnAddCat.disabled = ro;
      btnAddCat.setAttribute("aria-disabled", String(ro));
    }

    // Update header aria attributes (hàm được gán trong init)
    if (updateHeaderAria) updateHeaderAria();

    // Announce view change via aria-live region
    const liveRegion = document.getElementById("aria-live-announcer");
    if (liveRegion) {
      liveRegion.textContent = "Đang xem " + viewTitle;
    }

    // giữ vị trí cuộn qua mỗi lần render (Tuần/Ngày, Lịch trình, thanh bên) và khôi phục focus
    if (keepScroll) {
      const bodyNew = document.querySelector(".tg-body");
      if (bodyNew) {
        bodyNew.scrollTop = savedScrollTop !== null ? savedScrollTop : 0;
        if (savedScrollLeft !== null) bodyNew.scrollLeft = savedScrollLeft;
      }
    } else if (savedAgendaScrollTop !== null) {
      const agendaNew = document.querySelector(".agenda-view");
      if (agendaNew) agendaNew.scrollTop = savedAgendaScrollTop;
    }
    if (savedContainerScrollTop !== null && container) {
      container.scrollTop = savedContainerScrollTop;
    }
    if (savedSidebarScrollTop !== null && sidebar) {
      sidebar.scrollTop = savedSidebarScrollTop;
    }
    restoreViewFocus(container, savedViewFocus);

    if (Cal.mobile && typeof Cal.mobile.syncFabVisibility === "function") {
      Cal.mobile.syncFabVisibility(ro || state.focusActive || state.peekWorld);
    }

    renderedView = state.view;
    renderedShowLunar = state.showLunar;
  }

  function monthStepDate(from, delta) {
    const target = Cal.date.addMonths(from, delta);
    const now = new Date();
    if (target.getFullYear() === now.getFullYear() && target.getMonth() === now.getMonth()) return now;
    return new Date(target.getFullYear(), target.getMonth(), 1);
  }

  function stepView(delta) {
    if (state.view === "month") {
      state.currentDate = monthStepDate(state.currentDate, delta);
      state.selectedDate = Cal.date.toISODate(state.currentDate);
    } else if (state.view === "week") {
      state.currentDate = Cal.date.addDays(state.currentDate, delta * 7);
    } else if (state.view === "3day") {
      state.currentDate = Cal.date.addDays(state.currentDate, delta * 3);
    } else if (state.view === "agenda") {
      state.currentDate = Cal.date.addDays(state.currentDate, delta * 14);
    } else if (state.view === "analytics") {
      state.currentDate = Cal.date.addYears(state.currentDate, delta);
    } else {
      state.currentDate = Cal.date.addDays(state.currentDate, delta);
    }
    renderAll();
  }

  function isAnyOverlayOpen() {
    const modalRoot = document.getElementById("modal-root");
    if (modalRoot && !modalRoot.classList.contains("hidden")) return true;
    if (Cal.focus && typeof Cal.focus.isOpen === "function" && Cal.focus.isOpen()) return true;
    const focusOverlay = document.getElementById("focus-overlay");
    if (focusOverlay && !focusOverlay.classList.contains("hidden") && focusOverlay.hidden !== true) return true;
    if (Cal.cmdk && typeof Cal.cmdk.isOpen === "function" && Cal.cmdk.isOpen()) return true;
    const cmdkOverlay = document.getElementById("cmdk-overlay");
    if (cmdkOverlay && !cmdkOverlay.classList.contains("hidden") && cmdkOverlay.hidden !== true) return true;
    return false;
  }

  function findFirstPreviewMinutes(pending) {
    if (!pending) return null;
    let min = null;
    function touchTime(obj) {
      if (!obj || obj.allDay) return;
      const m = Cal.date.parseTime(obj.start);
      if (m !== null && (min === null || m < min)) min = m;
    }
    if (Array.isArray(pending.events)) pending.events.forEach(touchTime);
    if (Array.isArray(pending.updates)) pending.updates.forEach(function (op) { touchTime(op && op.after); });
    if (Array.isArray(pending.deletes)) pending.deletes.forEach(function (op) { touchTime(op && op.before); });
    return min;
  }

  function initSidebarResizer(sidebarEl, narrowMedia) {
    const resizer = document.getElementById("sidebar-resizer");
    if (!resizer || !sidebarEl) return;

    let dragging = false;
    let startX = 0;
    let startW = SIDEBAR_DEFAULT_W;

    function onPointerMove(e) {
      if (!dragging) return;
      const clientX = typeof e.clientX === "number" ? e.clientX : startX;
      state.sidebarWidth = clampSidebarWidth(startW + (clientX - startX));
      applySidebarWidth();
    }

    function stopResize() {
      if (!dragging) return;
      dragging = false;
      sidebarEl.classList.remove("resizing");
      resizer.classList.remove("active");
      if (document.body) document.body.classList.remove("sidebar-resizing");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
      saveSettings();
    }

    resizer.addEventListener("pointerdown", function (e) {
      if (narrowMedia && narrowMedia.matches) return;
      if (state.sidebarCollapsed) return;
      if (typeof e.button === "number" && e.button !== 0) return;
      if (typeof e.preventDefault === "function") e.preventDefault();
      dragging = true;
      startX = typeof e.clientX === "number" ? e.clientX : 0;
      const rect = typeof sidebarEl.getBoundingClientRect === "function" ? sidebarEl.getBoundingClientRect() : null;
      startW = (rect && rect.width >= SIDEBAR_MIN_W) ? rect.width : clampSidebarWidth(state.sidebarWidth);
      sidebarEl.classList.add("resizing");
      resizer.classList.add("active");
      if (document.body) document.body.classList.add("sidebar-resizing");
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", stopResize);
      window.addEventListener("pointercancel", stopResize);
    });

    resizer.addEventListener("dblclick", function (e) {
      if (narrowMedia && narrowMedia.matches) return;
      if (typeof e.preventDefault === "function") e.preventDefault();
      state.sidebarWidth = SIDEBAR_DEFAULT_W;
      applySidebarWidth();
      saveSettings();
    });

    resizer.addEventListener("keydown", function (e) {
      if (narrowMedia && narrowMedia.matches) return;
      if (state.sidebarCollapsed) return;
      let next = null;
      if (e.key === "ArrowLeft") next = clampSidebarWidth(state.sidebarWidth - 16);
      else if (e.key === "ArrowRight") next = clampSidebarWidth(state.sidebarWidth + 16);
      else if (e.key === "Home") next = SIDEBAR_MIN_W;
      else if (e.key === "End") next = getMaxSidebarWidth();
      else if (e.key === "Enter" || e.key === "0") next = SIDEBAR_DEFAULT_W;
      if (next === null) return;
      if (typeof e.preventDefault === "function") e.preventDefault();
      state.sidebarWidth = next;
      applySidebarWidth();
      saveSettings();
    });
  }

  function initSidebarFullTextTooltip() {
    if (typeof document === "undefined" || !document.body) return;
    const hosts = [
      document.getElementById("sidebar"),
      document.getElementById("mobile-lifeos-body")
    ].filter(Boolean);
    if (!hosts.length) return;

    let tipEl = document.getElementById("sidebar-fulltext-tip");
    let activeEl = null;
    let activeScope = null;
    let suppressedEl = null;
    let suppressedTitle = "";
    let showTimer = null;

    function ensureTip() {
      if (!tipEl) {
        tipEl = document.createElement("div");
        tipEl.id = "sidebar-fulltext-tip";
        tipEl.setAttribute("class", "sidebar-fulltext-tip hidden");
        tipEl.setAttribute("role", "tooltip");
        document.body.appendChild(tipEl);
      }
      return tipEl;
    }

    function restoreSuppressedTitle() {
      if (!suppressedEl) return;
      if (suppressedTitle) {
        suppressedEl.title = suppressedTitle;
        if (typeof suppressedEl.setAttribute === "function") {
          suppressedEl.setAttribute("title", suppressedTitle);
        }
      }
      suppressedEl = null;
      suppressedTitle = "";
    }

    function hideTip() {
      if (showTimer !== null) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      activeEl = null;
      activeScope = null;
      restoreSuppressedTitle();
      if (tipEl) tipEl.classList.add("hidden");
    }

    function isTruncated(el) {
      if (!el || el.isConnected === false) return false;
      if (el.closest && el.closest(".expanded")) return false;
      return typeof el.scrollWidth === "number" && typeof el.clientWidth === "number" && el.scrollWidth > el.clientWidth + 1;
    }

    function resolveTarget(rawTarget) {
      if (!rawTarget || typeof rawTarget.closest !== "function") return null;
      const direct = rawTarget.closest("[data-full-text]");
      if (direct) {
        return { el: direct, scope: direct };
      }
      const cardTrigger = rawTarget.closest(".task-body, .countdown-info");
      if (cardTrigger && typeof cardTrigger.querySelector === "function") {
        const inner = cardTrigger.querySelector("[data-full-text]");
        if (inner) return { el: inner, scope: cardTrigger };
      }
      return null;
    }

    function showTip(el, scope) {
      if (showTimer !== null) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      if (document.body && (document.body.classList.contains("peek-world") || document.body.classList.contains("focus-mode-open"))) {
        hideTip();
        return;
      }
      if (!isTruncated(el)) {
        hideTip();
        return;
      }
      const fullText = typeof el.getAttribute === "function" ? el.getAttribute("data-full-text") : "";
      if (!fullText) {
        hideTip();
        return;
      }
      if (suppressedEl && suppressedEl !== el) restoreSuppressedTitle();
      if (suppressedEl !== el) {
        suppressedTitle = el.title || (typeof el.getAttribute === "function" ? el.getAttribute("title") : "") || "";
        suppressedEl = el;
        el.title = "";
        if (typeof el.removeAttribute === "function") el.removeAttribute("title");
      }
      activeEl = el;
      activeScope = scope || el;

      const tip = ensureTip();
      tip.textContent = fullText;
      tip.classList.remove("hidden");

      const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : { left: 12, top: 12, right: 200, bottom: 30, width: 188, height: 18 };
      const tipRect = typeof tip.getBoundingClientRect === "function" ? tip.getBoundingClientRect() : { width: 240, height: 32 };
      const vw = (typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth > 0) ? window.innerWidth : 1024;
      const vh = (typeof window !== "undefined" && typeof window.innerHeight === "number" && window.innerHeight > 0) ? window.innerHeight : 768;
      const tipW = Math.max(tipRect.width || 0, 120);
      const tipH = Math.max(tipRect.height || 0, 28);
      const margin = 8;

      let left = Math.round(rect.left);
      if (left + tipW > vw - margin) left = Math.max(margin, Math.round(vw - tipW - margin));
      if (left < margin) left = margin;

      let top = Math.round(rect.bottom + 6);
      if (top + tipH > vh - margin) {
        const above = Math.round(rect.top - tipH - 6);
        top = above >= margin ? above : Math.max(margin, Math.round(vh - tipH - margin));
      }
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    }

    hosts.forEach(function (host) {
      host.addEventListener("pointerover", function (e) {
        if (e && e.pointerType === "touch") return;
        const found = resolveTarget(e && e.target);
        if (!found || !isTruncated(found.el)) {
          if (activeScope && (!e || !e.target || !activeScope.contains(e.target))) hideTip();
          return;
        }
        if (found.el === activeEl && tipEl && !tipEl.classList.contains("hidden")) return;
        const immediate = Boolean(tipEl && !tipEl.classList.contains("hidden"));
        if (showTimer !== null) {
          clearTimeout(showTimer);
          showTimer = null;
        }
        activeEl = found.el;
        activeScope = found.scope;
        if (immediate) {
          showTip(found.el, found.scope);
        } else {
          showTimer = setTimeout(function () {
            showTimer = null;
            showTip(found.el, found.scope);
          }, 160);
        }
      });

      host.addEventListener("pointerout", function (e) {
        if (!activeScope) return;
        const rel = e && e.relatedTarget;
        if (rel && activeScope.contains(rel)) return;
        hideTip();
      });

      host.addEventListener("focusin", function (e) {
        const found = resolveTarget(e && e.target);
        if (found && isTruncated(found.el)) showTip(found.el, found.scope);
        else hideTip();
      });

      host.addEventListener("focusout", hideTip);
      host.addEventListener("pointerdown", hideTip);
      host.addEventListener("click", hideTip);
      host.addEventListener("dragstart", hideTip);
      host.addEventListener("scroll", hideTip);
    });
  }

  function init() {
    renderIconSlots();
    syncFromStore();
    state.currentDate = new Date();
    setActiveViewButton();

    const sidebarEl = document.getElementById("sidebar");
    const backdropEl = document.getElementById("sidebar-backdrop");
    const narrowMedia = window.matchMedia("(max-width: 768px)");

    initSidebarResizer(sidebarEl, narrowMedia);
    initSidebarFullTextTooltip();

    function closeSidebarDrawer() {
      sidebarEl.classList.remove("open");
      backdropEl.classList.remove("open");
      if (updateHeaderAria) updateHeaderAria();
    }

    backdropEl.addEventListener("click", closeSidebarDrawer);
    narrowMedia.addEventListener("change", function () {
      if (!narrowMedia.matches) closeSidebarDrawer();
    });

    // Mount Full-Screen Pixel Sanctuary Background
    const sanctuaryCanvas = document.getElementById("pixel-bg-canvas") || document.getElementById("sanctuary-canvas");
    if (sanctuaryCanvas && Cal.pixelWorld && typeof Cal.pixelWorld.mount === "function") {
      const now = new Date();
      const stats = getTodayHabitStats();
      sanctuaryController = Cal.pixelWorld.mount(sanctuaryCanvas, {
        scene: state.pixelScene,
        month: state.currentDate.getMonth() + 1,
        seasonMode: state.seasonMode,
        timeMode: state.timeMode,
        theme: state.theme,
        hourFloat: now.getHours() + now.getMinutes() / 60,
        habitDoneCount: stats.habitDoneCount,
        habitTotalCount: stats.habitTotalCount,
        focusActive: false
      });
    }

    // Sanctuary collapse toggle, peek world, season & time bars
    const sanctuaryCard = document.getElementById("sanctuary-card");
    const btnSanctuaryToggle = document.getElementById("btn-sanctuary-toggle");
    if (sanctuaryCard && btnSanctuaryToggle) {
      btnSanctuaryToggle.addEventListener("click", function () {
        state.sanctuaryCollapsed = !state.sanctuaryCollapsed;
        sanctuaryCard.classList.toggle("collapsed", state.sanctuaryCollapsed);
        btnSanctuaryToggle.setAttribute("aria-expanded", state.sanctuaryCollapsed ? "false" : "true");
      });
    }
    const btnPeekWorld = document.getElementById("btn-peek-world");
    if (btnPeekWorld) {
      btnPeekWorld.addEventListener("click", function () {
        setPeekWorld(!state.peekWorld);
      });
    }
    const btnPeekExit = document.getElementById("btn-peek-exit");
    if (btnPeekExit) {
      btnPeekExit.addEventListener("click", function () {
        setPeekWorld(false);
      });
    }
    // Peek World scene switcher & Add Custom Background (ONLY inside Ngắm cảnh)
    const peekSceneBar = document.getElementById("peek-scene-bar");
    if (peekSceneBar) {
      peekSceneBar.addEventListener("click", function (e) {
        const btn = e.target.closest("[data-scene-btn]");
        if (!btn) return;
        const nextScene = btn.getAttribute("data-scene-btn");
        if (VALID_PIXEL_SCENES.indexOf(nextScene) === -1 || nextScene === "custom") return;
        state.pixelScene = nextScene;
        syncSanctuaryWorld();
        saveSettings();
      });
    }
    const btnAddBg = document.getElementById("btn-peek-add-bg");
    const fileAddBg = document.getElementById("peek-bg-file-input");
    if (btnAddBg && fileAddBg) {
      btnAddBg.addEventListener("click", function () {
        fileAddBg.value = "";
        fileAddBg.click();
      });
      fileAddBg.addEventListener("change", function () {
        const file = fileAddBg.files && fileAddBg.files[0];
        if (!file) return;
        const mime = String(file.type || "").toLowerCase();
        const isImg = mime.indexOf("image/") === 0;
        const isVid = mime === "video/mp4" || mime === "video/webm";
        if (!isImg && !isVid) {
          if (Cal.toast) Cal.toast.show("Chỉ hỗ trợ ảnh (PNG/JPG/WebP/GIF) hoặc video MP4/WebM.", { type: "error" });
          return;
        }
        if (file.size > BG_MAX_BYTES) {
          if (Cal.toast) Cal.toast.show("File quá lớn (tối đa 50MB).", { type: "error" });
          return;
        }
        const rawName = String(file.name || "Nền riêng").replace(/\.[^.]+$/, "").trim();
        const shortName = (rawName || "Nền riêng").slice(0, 28);
        const rec = {
          id: "bg-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
          name: shortName,
          kind: isVid ? "video" : "image",
          mimeType: mime,
          blob: file,
          createdAt: Date.now()
        };
        idbSaveBackground(rec).then(function () {
          customBgs.push(rec);
          state.pixelScene = "custom";
          state.pixelCustomBgId = rec.id;
          syncSanctuaryWorld();
          saveSettings();
          if (Cal.toast) Cal.toast.show("Đã thêm nền “" + shortName + "”", { type: "success" });
        }).catch(function () {
          // Fallback in-memory session wallpaper if IndexedDB is restricted (e.g. private browsing)
          customBgs.push(rec);
          state.pixelScene = "custom";
          state.pixelCustomBgId = rec.id;
          syncSanctuaryWorld();
          if (Cal.toast) Cal.toast.show("Đã áp dụng nền tạm trong phiên này.", { type: "info" });
        });
      });
    }
    idbListBackgrounds().then(function (list) {
      customBgs = list;
      if (state.pixelScene === "custom" && !getActiveCustomBg()) {
        state.pixelScene = "lakeside";
      }
      syncSanctuaryWorld();
    });
    const seasonBar = document.getElementById("sanctuary-season-bar");
    if (seasonBar) {
      seasonBar.addEventListener("click", function (e) {
        const btn = e.target.closest("[data-season-btn]");
        if (!btn) return;
        const mode = btn.getAttribute("data-season-btn");
        if (VALID_SEASONS.indexOf(mode) === -1) return;
        state.seasonMode = mode;
        syncSanctuaryWorld();
        saveSettings();
      });
    }
    const timeBar = document.getElementById("sanctuary-time-bar");
    if (timeBar) {
      timeBar.addEventListener("click", function (e) {
        const btn = e.target.closest("[data-time-btn]");
        if (!btn) return;
        const mode = btn.getAttribute("data-time-btn");
        if (VALID_TIMES.indexOf(mode) === -1) return;
        state.timeMode = mode;
        syncSanctuaryWorld();
      });
    }

    // header buttons
    document.getElementById("btn-today").addEventListener("click", function () {
      state.currentDate = new Date();
      renderAll();
    });
    document.getElementById("btn-prev").addEventListener("click", function () { stepView(-1); });
    document.getElementById("btn-next").addEventListener("click", function () { stepView(1); });
    document.getElementById("btn-new-event").addEventListener("click", function () {
      Cal.modal.openNew({ date: Cal.date.toISODate(state.currentDate), start: "09:00", end: "10:00" });
    });

    // Set initial aria attributes for header buttons
    const btnSidebar = document.getElementById("btn-sidebar");
    btnSidebar.setAttribute("aria-label", "Thu gọn thanh bên");
    btnSidebar.setAttribute("aria-expanded", "false");
    const btnPrev = document.getElementById("btn-prev");
    const btnNext = document.getElementById("btn-next");
    const viewSwitchButtons = document.querySelectorAll(".view-switch button");

    updateHeaderAria = function () {
      // Update prev/next aria-label based on current view
      const viewLabels = {
        month: { prev: "Tháng trước", next: "Tháng sau" },
        week: { prev: "Tuần trước", next: "Tuần sau" },
        "3day": { prev: "3 ngày trước", next: "3 ngày sau" },
        day: { prev: "Ngày trước", next: "Ngày sau" },
        agenda: { prev: "14 ngày trước", next: "14 ngày sau" },
        analytics: { prev: "Năm trước", next: "Năm sau" }
      };
      const labels = viewLabels[state.view] || viewLabels.month;
      btnPrev.setAttribute("aria-label", labels.prev);
      btnNext.setAttribute("aria-label", labels.next);
      // Update view switch buttons aria-pressed
      viewSwitchButtons.forEach(function (b) {
        b.setAttribute("aria-pressed", b.dataset.view === state.view ? "true" : "false");
      });
      // Update sidebar toggle aria-expanded (true = thanh bên đang mở)
      const isExpanded = narrowMedia.matches ? sidebarEl.classList.contains("open") : !state.sidebarCollapsed;
      btnSidebar.setAttribute("aria-expanded", isExpanded ? "true" : "false");
      btnSidebar.setAttribute("aria-label", isExpanded ? "Thu gọn thanh bên" : "Mở thanh bên");
      btnSidebar.title = isExpanded ? "Thu gọn thanh bên" : "Mở thanh bên";
    };
    updateHeaderAria();

    document.querySelectorAll(".view-switch button").forEach(function (b) {
      b.addEventListener("click", function () {
        const prevView = state.view;
        state.view = b.dataset.view;
        saveSettings();
        if (prevView !== state.view && (state.view === "week" || state.view === "day")) scrollTo8();
      });
    });

    document.getElementById("btn-sidebar").addEventListener("click", function () {
      if (narrowMedia.matches) {
        // ngăn kéo màn hình hẹp: chỉ toggle class tạm trong DOM, KHÔNG lưu settings.sidebarCollapsed
        sidebarEl.classList.toggle("open");
        backdropEl.classList.toggle("open");
        if (updateHeaderAria) updateHeaderAria();
      } else {
        state.sidebarCollapsed = !state.sidebarCollapsed;
        saveSettings();
      }
    });

    // export/import
    document.getElementById("btn-export").addEventListener("click", exportData);
    document.getElementById("btn-import").addEventListener("change", importData);

    // Search input (debounced 150ms when typing, immediate clear on empty/Escape)
    const searchInput = document.getElementById("search-input");
    if (searchInput) {
      let searchDebounce = null;
      searchInput.addEventListener("input", function () {
        if (searchDebounce !== null) {
          clearTimeout(searchDebounce);
          searchDebounce = null;
        }
        const nextQuery = searchInput.value;
        if (!nextQuery.trim()) {
          state.searchQuery = "";
          renderAll();
          return;
        }
        searchDebounce = setTimeout(function () {
          searchDebounce = null;
          state.searchQuery = nextQuery;
          renderAll();
        }, 150);
      });
      searchInput.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
          if (searchDebounce !== null) {
            clearTimeout(searchDebounce);
            searchDebounce = null;
          }
          searchInput.value = "";
          state.searchQuery = "";
          searchInput.blur();
          renderAll();
        }
      });
    }

    // Lunar toggle button
    const btnLunar = document.getElementById("btn-lunar-toggle");
    if (btnLunar) {
      btnLunar.addEventListener("click", function () {
        state.showLunar = state.showLunar === false;
        syncLunarToggleBtn();
        saveSettings();
      });
    }

    // Theme toggle (Light / Dark)
    const btnTheme = document.getElementById("btn-theme");
    if (btnTheme) {
      btnTheme.addEventListener("click", function () {
        state.theme = state.theme === "light" ? "dark" : "light";
        applyTheme();
        syncSanctuaryWorld();
        saveSettings();
      });
    }

    // Keyboard shortcuts modal
    const btnShortcuts = document.getElementById("btn-shortcuts");
    if (btnShortcuts) {
      btnShortcuts.addEventListener("click", function () {
        if (Cal.modal && Cal.modal.openShortcuts) Cal.modal.openShortcuts();
      });
    }

    // Storage LED cleanup modal trigger (bottom-left)
    const btnStorageLed = document.getElementById("btn-storage-led");
    if (btnStorageLed) {
      btnStorageLed.addEventListener("click", function () {
        if (Cal.modal && typeof Cal.modal.openStorageCleanup === "function") {
          Cal.modal.openStorageCleanup();
        }
      });
    }

    // Add custom category button
    const btnAddCat = document.getElementById("btn-add-category");
    if (btnAddCat) {
      btnAddCat.addEventListener("click", function () {
        if (Cal.store.isReadOnly()) return;
        if (Cal.modal && Cal.modal.openAddCategory) Cal.modal.openAddCategory();
      });
    }

    // Focus Mode button & init
    if (Cal.focus && typeof Cal.focus.init === "function") {
      Cal.focus.init({
        getContext: function () {
          return {
            month: state.currentDate.getMonth() + 1,
            seasonMode: state.seasonMode,
            pixelScene: state.pixelScene,
            timeMode: state.timeMode,
            theme: state.theme
          };
        },
        isCommandPaletteOpen: function () {
          return !!(Cal.cmdk && typeof Cal.cmdk.isOpen === "function" && Cal.cmdk.isOpen());
        },
        onFocusChange: function (isOpen) {
          state.focusActive = Boolean(isOpen);
          if (state.focusActive && state.peekWorld) setPeekWorld(false);
          if (document.body) {
            document.body.classList.toggle("focus-mode-open", state.focusActive);
          }
          syncSanctuaryWorld();
        }
      });
    }
    const btnFocus = document.getElementById("btn-focus");
    if (btnFocus) {
      btnFocus.addEventListener("click", function () {
        if (Cal.focus && typeof Cal.focus.open === "function") Cal.focus.open();
      });
    }

    // Command Palette init
    if (Cal.cmdk && typeof Cal.cmdk.init === "function") {
      Cal.cmdk.init({
        onNavigate: function (dateObj) {
          if (dateObj instanceof Date && !isNaN(dateObj.getTime())) {
            state.currentDate = dateObj;
            renderAll();
          }
        },
        onSwitchView: function (nextView) {
          if (VALID_VIEWS.indexOf(nextView) === -1) return;
          const prev = state.view;
          state.view = nextView;
          saveSettings();
          if (prev !== state.view && (state.view === "week" || state.view === "day")) scrollTo8();
        },
        onToggleTheme: function () {
          state.theme = state.theme === "light" ? "dark" : "light";
          applyTheme();
          syncSanctuaryWorld();
          saveSettings();
        },
        onToggleLunar: function () {
          state.showLunar = state.showLunar === false;
          syncLunarToggleBtn();
          saveSettings();
        },
        onNewEvent: function (prefill) {
          if (Cal.store.isReadOnly()) return;
          const p = prefill && typeof prefill === "object" ? prefill : {};
          Cal.modal.openNew({
            title: p.title || "",
            date: p.date || Cal.date.toISODate(state.currentDate),
            start: p.start || "09:00",
            end: p.end || "10:00",
            categoryId: p.categoryId || "work"
          });
        },
        onAddTask: function (title) {
          if (Cal.store.isReadOnly()) return;
          if (typeof title === "string" && title.trim()) {
            Cal.store.addTask({ title: title.trim() });
          } else {
            if (narrowMedia.matches) {
              sidebarEl.classList.add("open");
              backdropEl.classList.add("open");
              if (updateHeaderAria) updateHeaderAria();
            } else if (state.sidebarCollapsed) {
              state.sidebarCollapsed = false;
              saveSettings();
            }
            const taskInput = document.getElementById("task-quick-input");
            if (taskInput) {
              setTimeout(function () { taskInput.focus(); }, 0);
            }
          }
        },
        onOpenEvent: function (id, occDate) {
          if (Cal.modal && typeof Cal.modal.openView === "function") {
            Cal.modal.openView(id, occDate);
          }
        },
        onOpenFocus: function () {
          if (Cal.focus && typeof Cal.focus.open === "function") Cal.focus.open();
        },
        onCloseFocus: function () {
          if (Cal.focus && typeof Cal.focus.isOpen === "function" && Cal.focus.isOpen()) {
            Cal.focus.close();
          }
        },
        onSetSeason: function (mode) {
          if (VALID_SEASONS.indexOf(mode) === -1) return;
          state.seasonMode = mode;
          syncSanctuaryWorld();
          saveSettings();
        },
        onSetScene: function (sceneId) {
          if (VALID_PIXEL_SCENES.indexOf(sceneId) === -1) return;
          state.pixelScene = sceneId;
          syncSanctuaryWorld();
          saveSettings();
        },
        getState: function () {
          return {
            currentDate: new Date(state.currentDate),
            view: state.view,
            theme: state.theme,
            showLunar: state.showLunar,
            seasonMode: state.seasonMode,
            pixelScene: state.pixelScene
          };
        }
      });
    }

    // Global keyboard shortcuts (T, M, W, D, A, F, P, ArrowLeft/K, ArrowRight/J, C, /, ?)
    document.addEventListener("keydown", function (e) {
      if (state.peekWorld && (e.key === "Escape" || e.key.toLowerCase() === "p")) {
        e.preventDefault();
        setPeekWorld(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isAnyOverlayOpen()) return;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) return;
      const key = e.key;
      const lower = key.toLowerCase();
      if (lower === "p") {
        e.preventDefault();
        setPeekWorld(!state.peekWorld);
      } else if (lower === "t") {
        e.preventDefault();
        state.currentDate = new Date();
        renderAll();
      } else if (lower === "m" || lower === "w" || lower === "d" || lower === "a") {
        e.preventDefault();
        const map = { m: "month", w: "week", d: "day", a: "agenda" };
        const prev = state.view;
        state.view = map[lower];
        saveSettings();
        if (prev !== state.view && (state.view === "week" || state.view === "day")) scrollTo8();
      } else if (lower === "f") {
        e.preventDefault();
        if (Cal.focus && typeof Cal.focus.open === "function") Cal.focus.open();
      } else if (key === "ArrowLeft" || lower === "k") {
        e.preventDefault();
        stepView(-1);
      } else if (key === "ArrowRight" || lower === "j") {
        e.preventDefault();
        stepView(1);
      } else if (lower === "c") {
        if (Cal.store.isReadOnly()) return;
        e.preventDefault();
        Cal.modal.openNew({ date: Cal.date.toISODate(state.currentDate), start: "09:00", end: "10:00" });
      } else if (key === "/") {
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
      } else if (key === "?") {
        e.preventDefault();
        if (Cal.modal && Cal.modal.openShortcuts) Cal.modal.openShortcuts();
      }
    });

    // view container clicks (delegation)
    const vc = document.getElementById("view-container");
    vc.addEventListener("click", function (e) {
      if (e.target.closest(".ev-check-btn")) return;
      const evEl = e.target.closest("[data-event-id]");
      if (evEl) { Cal.modal.openView(evEl.dataset.eventId, evEl.dataset.occDate); return; }
      const more = e.target.closest(".month-more");
      if (more) {
        state.currentDate = Cal.date.parseISODate(more.dataset.iso);
        state.view = "day";
        saveSettings();
        scrollTo8();
        return;
      }
      const addIsoBtn = e.target.closest("[data-add-iso]");
      if (addIsoBtn) {
        if (Cal.store.isReadOnly()) return;
        Cal.modal.openNew({ date: addIsoBtn.dataset.addIso, start: "09:00", end: "10:00" });
        return;
      }
      const cell = e.target.closest(".month-cell");
      if (cell && state.view === "month") {
        if (Cal.mobile && typeof Cal.mobile.isMobile === "function" && Cal.mobile.isMobile()) {
          return;
        }
        if (Cal.store.isReadOnly()) return;
        const iso = cell.dataset.iso;
        Cal.modal.openNew({ date: iso, start: "09:00", end: "10:00" });
        return;
      }
    });

    // view container keydown (delegation) for keyboard accessibility
    vc.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target.closest(".ev-check-btn")) return;
      const evEl = e.target.closest("[data-event-id]");
      if (evEl) {
        e.preventDefault();
        e.stopPropagation();
        Cal.modal.openView(evEl.dataset.eventId, evEl.dataset.occDate);
        return;
      }
      const more = e.target.closest(".month-more");
      if (more) {
        e.preventDefault();
        e.stopPropagation();
        state.currentDate = Cal.date.parseISODate(more.dataset.iso);
        state.view = "day";
        saveSettings();
        scrollTo8();
        return;
      }
      if (state.view === "month") {
        const cell = e.target.closest(".month-cell");
        if (cell && e.target === cell) {
          if (Cal.store.isReadOnly()) return;
          e.preventDefault();
          const iso = cell.dataset.iso;
          Cal.modal.openNew({ date: iso, start: "09:00", end: "10:00" });
          return;
        }
      }
    });

    // mini cal clicks
    const mini = document.getElementById("mini-cal");
    mini.addEventListener("click", function (e) {
      const btn = e.target.closest("button[data-act]");
      if (btn) {
        if (btn.dataset.act === "prev") state.currentDate = monthStepDate(state.currentDate, -1);
        else state.currentDate = monthStepDate(state.currentDate, 1);
        renderAll();
        return;
      }
      const day = e.target.closest(".mini-day");
      if (day) {
        state.currentDate = Cal.date.parseISODate(day.dataset.iso);
        renderAll();
        if (narrowMedia.matches) closeSidebarDrawer();
      }
    });

    window.addEventListener("storage", function (e) {
      if (e.key === "calendar.v1") {
        Cal.store.reload();
      }
    });

    Cal.store.subscribe(onStoreNotify);

    if (Cal.habits && typeof Cal.habits.init === "function") {
      Cal.habits.init({
        deferRender: true,
        onHabitChange: function () { syncSanctuaryWorld(); }
      });
    }

    if (Cal.tasks && typeof Cal.tasks.init === "function") {
      Cal.tasks.init({
        deferRender: true,
        onScheduleTask: function (task) {
          if (Cal.store.isReadOnly() || !task) return;
          const startMin = 9 * 60;
          const dur = (typeof task.durationMin === "number" && isFinite(task.durationMin)) ? task.durationMin : 60;
          const endMin = Math.min(24 * 60 - 1, startMin + dur);
          Cal.modal.openNew({
            title: task.title,
            categoryId: task.categoryId,
            date: Cal.date.toISODate(state.currentDate),
            start: "09:00",
            end: Cal.date.minutesToHHmm(endMin),
            taskId: task.id
          });
        }
      });
    }

    if (Cal.views && typeof Cal.views.setHooks === "function") {
      Cal.views.setHooks({
        onSfx: function (name) {
          if (Cal.audio && typeof Cal.audio.playSfx === "function") Cal.audio.playSfx(name);
        },
        onSelectDate: function (iso) {
          state.selectedDate = iso;
          const d = Cal.date.parseISODate(iso);
          if (d) state.currentDate = d;
        }
      });
    }
    if (Cal.modal && typeof Cal.modal.setHooks === "function") {
      Cal.modal.setHooks({
        onSfx: function (name) {
          if (Cal.audio && typeof Cal.audio.playSfx === "function") Cal.audio.playSfx(name);
        },
        onCancelGhost: function () {
          if (Cal.interactions && typeof Cal.interactions.cancelGhost === "function") Cal.interactions.cancelGhost();
        }
      });
    }

    Cal.interactions.init({
      onZoomChange: function () {
        renderAll();
      },
      onSwipeNavigate: function (dir) {
        if (state.view === "month" || state.view === "3day" || state.view === "day" || state.view === "week") {
          stepView(dir);
        }
      },
      onTaskScheduled: function (res) {
        if (Cal.toast && res && res.event) {
          Cal.toast.show("Đã lên lịch: " + res.event.title + " (" + res.event.start + " – " + res.event.end + ")", {
            type: "success",
            timeout: 7000,
            actionLabel: "Hoàn tác",
            onAction: function () {
              Cal.store.deleteEvent(res.event.id);
            }
          });
        }
      }
    });

    if (Cal.aiUI) {
      Cal.aiUI.init({
        onNavigate: function (iso) {
          const d = Cal.date.parseISODate(iso);
          if (d) { state.currentDate = d; renderAll(); }
        },
        onPreviewChange: function (pending, firstDate) {
          if (Cal.views && typeof Cal.views.setAiPreview === "function") {
            Cal.views.setAiPreview(pending || null);
          }
          if (pending) {
            if (firstDate) {
              const d = Cal.date.parseISODate(firstDate);
              if (d) state.currentDate = d;
            }
            let renderedBySwitch = false;
            if (state.view === "month" || state.view === "agenda" || state.view === "analytics") {
              state.view = "week";
              setActiveViewButton();
              saveSettings();
              renderedBySwitch = renderedView === "week";
            }
            if (!renderedBySwitch) renderAll();
            const targetMins = findFirstPreviewMinutes(pending);
            setTimeout(function () {
              const body = document.querySelector(".tg-body");
              if (body) {
                const hh = (Cal.views && typeof Cal.views.getHourHeight === "function") ? Cal.views.getHourHeight() : Cal.views.HOUR_HEIGHT;
                const topPx = targetMins !== null ? Math.max(0, (targetMins / 60 * hh) - 48) : (8 * hh - 40);
                if (typeof body.scrollTo === "function") {
                  body.scrollTo({ top: topPx, behavior: "smooth" });
                } else {
                  body.scrollTop = topPx;
                }
              }
            }, 0);
          } else {
            renderAll();
          }
        }
      });
    }

    if (Cal.syncUI) Cal.syncUI.init(); // đồng bộ đám mây (tùy chọn): lỗi/thiếu module không ảnh hưởng app

    const bannerMsg = Cal.store.getBanner();
    if (bannerMsg !== null) {
      Cal.toast.show(bannerMsg, { type: "error", timeout: 0 });
    }

    renderAll();
    if (Cal.mobile && typeof Cal.mobile.init === "function") {
      Cal.mobile.init({
        onSwitchView: function (nextView) {
          if (VALID_VIEWS.indexOf(nextView) === -1) return;
          const prevView = state.view;
          state.view = nextView;
          saveSettings();
          if (prevView !== state.view && (state.view === "week" || state.view === "3day" || state.view === "day")) scrollTo8();
        },
        onNewEvent: function () {
          if (Cal.store.isReadOnly()) return;
          const targetISO = (state.view === "month" && state.selectedDate)
            ? state.selectedDate
            : Cal.date.toISODate(state.currentDate);
          Cal.modal.openNew({ date: targetISO, start: "09:00", end: "10:00" });
        },
        onJumpToday: function () {
          state.currentDate = new Date();
          state.selectedDate = Cal.date.toISODate(state.currentDate);
          renderAll();
        },
        onCloseModal: function () {
          if (Cal.modal && typeof Cal.modal.close === "function") Cal.modal.close();
        },
        onViewportChange: function () {
          renderAll();
        },
        getView: function () { return state.view; },
        isOverlayOpen: function () {
          return isAnyOverlayOpen() || state.peekWorld || Cal.store.isReadOnly();
        }
      });
    }
    if (Cal.pwa && typeof Cal.pwa.init === "function") Cal.pwa.init();
    if (Cal.reminders && typeof Cal.reminders.init === "function") Cal.reminders.init();
    if (Cal.rollover && typeof Cal.rollover.init === "function") Cal.rollover.init();
    scrollTo8();
    // current time line update (60s): chỉ di chuyển .tg-nowline, không render lại toàn bộ.
    // qua nửa đêm thì renderAll 1 lần để cập nhật "hôm nay" ở mọi view.
    let lastDayIso = Cal.date.toISODate(new Date());
    setInterval(function () {
      const now = new Date();
      const nowIso = Cal.date.toISODate(now);
      const mins = now.getHours() * 60 + now.getMinutes();
      if (state.view === "week" || state.view === "3day" || state.view === "day") {
        const line = document.querySelector(".tg-nowline");
        if (line) {
          const hours = Math.round((mins / 60) * 1000000) / 1000000;
          line.style.top = "calc(var(--hh, 48px) * " + hours + ")";
          const lbl = line.querySelector(".tg-nowline-label");
          if (lbl) lbl.textContent = Cal.date.minutesToHHmm(mins);
        }
      }
      if (sanctuaryController && typeof sanctuaryController.setState === "function") {
        sanctuaryController.setState({ hourFloat: now.getHours() + now.getMinutes() / 60 });
      }
      if (nowIso !== lastDayIso) {
        lastDayIso = nowIso;
        renderAll();
        if (Cal.rollover && typeof Cal.rollover.check === "function") Cal.rollover.check(nowIso);
      }
    }, 60000);
  }

  function scrollTo8() {
    setTimeout(function () {
      const body = document.querySelector(".tg-body");
      if (body) body.scrollTop = 8 * Cal.views.HOUR_HEIGHT - 40;
    }, 0);
  }

  // { events: 2, habits: 1 } → "2 sự kiện, 1 thói quen"; mục bằng 0 thì bỏ.
  const COUNT_LABELS = [["events", "sự kiện"], ["categories", "danh mục"], ["habits", "thói quen"], ["tasks", "việc"], ["countdowns", "đếm ngược"], ["unknown", "bản ghi phiên bản này chưa đọc được"]];
  function countText(counts) {
    return COUNT_LABELS.filter(function (row) { return counts[row[0]] > 0; })
      .map(function (row) { return counts[row[0]] + " " + row[1]; }).join(", ");
  }
  const IMPORT_ERRORS = {
    readonly: "Lịch đang ở chế độ chỉ đọc nên không nhập được dữ liệu.",
    invalid: "File không có dữ liệu nào dùng được. Dữ liệu hiện tại vẫn được giữ nguyên.",
    too_new: "File được xuất từ phiên bản mới hơn. Hãy tải lại trang để cập nhật app rồi nhập lại.",
    backup: "Không đủ chỗ để sao lưu nên chưa thay thế gì. Hãy xóa bớt dữ liệu cũ hoặc chọn Gộp.",
    quota: "Không lưu được: bộ nhớ trình duyệt đã đầy. Dữ liệu cũ vẫn được giữ.",
    other: "Không lưu được dữ liệu nhập. Dữ liệu cũ vẫn được giữ."
  };
  function importError(reason) {
    if (Cal.toast) Cal.toast.show(IMPORT_ERRORS[reason] || IMPORT_ERRORS.other, { type: "error" });
  }

  function exportData() {
    const json = Cal.store.exportJSON();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const iso = Cal.date.toISODate(new Date());
    a.href = url;
    a.download = "calendar-backup-" + iso + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    const s = Cal.store.getSettings();
    const summary = countText({
      events: Cal.store.allEvents().length, categories: s.customCategories.length, habits: s.habits.length, tasks: s.tasks.length, countdowns: s.countdowns.length
    });
    if (Cal.toast) Cal.toast.show("Đã xuất toàn bộ dữ liệu" + (summary ? ": " + summary : ""), { type: "success" });
  }

  function importData(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { if (Cal.toast) Cal.toast.show("File quá lớn (tối đa 5MB)", { type: "error" }); e.target.value = ""; return; }
    const reader = new FileReader();
    reader.onerror = function () { if (Cal.toast) Cal.toast.show("Không đọc được file", { type: "error" }); e.target.value = ""; };
    reader.onload = function () {
      let data;
      try { data = JSON.parse(reader.result); } catch (err) { if (Cal.toast) Cal.toast.show("File không hợp lệ", { type: "error" }); e.target.value = ""; return; }
      const records = Array.isArray(data) ? data : (data && Array.isArray(data.events) ? data.events : null);
      if (!records) { if (Cal.toast) Cal.toast.show("Không tìm thấy danh sách sự kiện", { type: "error" }); e.target.value = ""; return; }
      // Ước lượng dung lượng cần lưu (UTF-16: 2 bytes/ký tự), từ chối sớm nếu vượt ~4.5MB
      const estimatedBytes = JSON.stringify(data).length * 2;
      if (estimatedBytes > 4.5 * 1024 * 1024) {
        if (Cal.toast) Cal.toast.show("Dữ liệu nhập quá lớn (dự kiến trên 4.5MB). Vui lòng chia thành các file nhỏ hơn.", { type: "error" });
        e.target.value = "";
        return;
      }
      const preview = Cal.store.previewBackup(data);
      if (preview.reason) { importError(preview.reason); e.target.value = ""; return; }
      const others = countText({ categories: preview.categories, habits: preview.habits, tasks: preview.tasks, countdowns: preview.countdowns, unknown: preview.unknown });
      const run = function (mode, doneText) {
        const undo = Cal.store.undoPoint();
        const res = Cal.store.importBackup(data, { mode: mode });
        e.target.value = "";
        if (!res.saved) { importError(res.reason); return; }
        if (!Cal.toast) return;
        const got = countText(res);
        Cal.toast.show(doneText + (got ? ": " + got : "") + (res.skipped > 0 ? ". Bỏ qua " + res.skipped + " mục trùng, cũ hơn hoặc hỏng" : ""), {
          type: "success", timeout: 15000, actionLabel: "Hoàn tác", onAction: function () {
            if (undo()) Cal.toast.show("Đã trả lại dữ liệu trước khi nhập", { type: "info" });
            else Cal.toast.show("Không hoàn tác được", { type: "error" });
          }
        });
      };
      Cal.modal.openImport({
        fileName: file.name,
        total: preview.total,
        valid: preview.valid,
        invalid: preview.invalid,
        duplicates: preview.duplicates,
        extras: others ? "Kèm " + others : "",
        existingCount: Cal.store.allEvents().length,
        onMerge: function () { run("merge", "Đã gộp"); },
        onReplace: function () { run("replace", "Đã thay thế bằng dữ liệu trong file"); },
        onCancel: function () { e.target.value = ""; }
      });
    };
    reader.readAsText(file);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
