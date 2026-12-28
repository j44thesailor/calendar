(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  let hooks = {};
  let overlayEl = null;
  let inputEl = null;
  let listEl = null;

  let opened = false;
  let releaseTrap = null;
  let renderedItems = [];
  let activeIndex = 0;
  let ignoreHoverUntilMove = true;
  let lastPointerX = null;
  let lastPointerY = null;
  let globalShortcutBound = false;
  let overlayKeydownBound = false;

  const NORM_CACHE_MAX = 5000;
  const normCache = new Map();
  let lastEventCount = 0;
  const TITLE_COLLATOR = (typeof Intl !== "undefined" && typeof Intl.Collator === "function") ? new Intl.Collator() : null;

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function stripDiacritics(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D");
  }

  function normalizeQuery(str) {
    return stripDiacritics(String(str || "").trim().toLowerCase());
  }

  function formatVNShort(d) {
    if (!d) return "";
    return pad2(d.getDate()) + "/" + pad2(d.getMonth() + 1) + "/" + d.getFullYear();
  }

  function toISO(d) {
    if (Cal.date && typeof Cal.date.toISODate === "function") {
      return Cal.date.toISODate(d);
    }
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function parseISO(iso) {
    if (Cal.date && typeof Cal.date.parseISODate === "function") {
      return Cal.date.parseISODate(iso);
    }
    if (typeof iso !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return null;
    const y = +m[1], mo = +m[2] - 1, da = +m[3];
    const d = new Date(y, mo, da);
    if (d.getFullYear() !== y || d.getMonth() !== mo || d.getDate() !== da) return null;
    return d;
  }

  function addDays(d, n) {
    if (Cal.date && typeof Cal.date.addDays === "function") {
      return Cal.date.addDays(d, n);
    }
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }

  function parseQuickDate(query, todayISO) {
    const raw = String(query || "").trim();
    if (!raw) return null;

    const baseDate = (todayISO && parseISO(todayISO)) || (function () {
      const now = new Date();
      now.setHours(0, 0, 0, 0);
      return now;
    })();

    const lower = raw.toLowerCase();
    const norm = normalizeQuery(raw);

    if (norm === "hom nay" || lower === "today") {
      return {
        iso: toISO(baseDate),
        label: "Hôm nay (" + formatVNShort(baseDate) + ")"
      };
    }

    if (norm === "mai" || norm === "ngay mai" || lower === "tomorrow") {
      const d = addDays(baseDate, 1);
      return {
        iso: toISO(d),
        label: "Ngày mai (" + formatVNShort(d) + ")"
      };
    }

    if (norm === "hom qua" || lower === "yesterday") {
      const d = addDays(baseDate, -1);
      return {
        iso: toISO(d),
        label: "Hôm qua (" + formatVNShort(d) + ")"
      };
    }

    // "tháng N" or "tháng N YYYY" / "tháng N/YYYY"
    const monthMatch = /^thang\s+(\d{1,2})(?:\s*[,/\-]?\s*(\d{4}))?$/.exec(norm);
    if (monthMatch) {
      const m = parseInt(monthMatch[1], 10);
      if (m < 1 || m > 12) return null;
      const y = monthMatch[2] ? parseInt(monthMatch[2], 10) : baseDate.getFullYear();
      if (!isFinite(y) || y < 1900 || y > 2999) return null;
      const d = new Date(y, m - 1, 1);
      return {
        iso: toISO(d),
        label: "Tháng " + m + ", " + y
      };
    }

    // "YYYY-MM-DD"
    const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
    if (isoMatch) {
      const y = isoMatch[1];
      const m = pad2(parseInt(isoMatch[2], 10));
      const day = pad2(parseInt(isoMatch[3], 10));
      const iso = y + "-" + m + "-" + day;
      const d = parseISO(iso);
      if (!d) return null;
      return {
        iso: iso,
        label: formatVNShort(d)
      };
    }

    // "DD/MM" or "DD/MM/YYYY" (also supports DD-MM or DD-MM-YYYY)
    const dmyMatch = /^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{4}))?$/.exec(raw);
    if (dmyMatch) {
      const dayNum = parseInt(dmyMatch[1], 10);
      const monNum = parseInt(dmyMatch[2], 10);
      const yearNum = dmyMatch[3] ? parseInt(dmyMatch[3], 10) : baseDate.getFullYear();
      if (monNum < 1 || monNum > 12 || dayNum < 1 || dayNum > 31) return null;
      const iso = String(yearNum).padStart(4, "0") + "-" + pad2(monNum) + "-" + pad2(dayNum);
      const d = parseISO(iso);
      if (!d) return null;
      return {
        iso: iso,
        label: formatVNShort(d)
      };
    }

    return null;
  }

  function clearChildren(el) {
    if (!el) return;
    el.textContent = "";
    if (el.firstChild !== undefined) {
      while (el.firstChild) {
        if (typeof el.removeChild === "function") el.removeChild(el.firstChild);
        else break;
      }
    } else if (Array.isArray(el.children) && typeof el.removeChild === "function") {
      while (el.children.length > 0) {
        el.removeChild(el.children[0]);
      }
    }
  }

  function createEl(tag, className, id) {
    const el = document.createElement(tag);
    if (className) {
      el.className = className;
      if (el.classList && typeof el.classList.add === "function") {
        className.split(/\s+/).forEach(function (c) {
          if (c) el.classList.add(c);
        });
      }
    }
    if (id) el.id = id;
    return el;
  }

  function setHiddenState(el, hidden) {
    if (!el) return;
    if (el.classList) {
      if (hidden) el.classList.add("hidden");
      else el.classList.remove("hidden");
    }
    if (typeof el.setAttribute === "function") {
      el.setAttribute("aria-hidden", hidden ? "true" : "false");
    }
  }

  function renderIcon(el, name, fallback) {
    if (!el) return;
    if (Cal.icons && typeof Cal.icons.renderInto === "function") {
      Cal.icons.renderInto(el, name, { size: 16 });
    } else {
      el.textContent = fallback || "";
    }
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;

    const existing = typeof document.getElementById === "function" ? document.getElementById("cmdk-overlay") : null;
    const hasRealShell = Boolean(existing && existing.parentNode);

    if (hasRealShell && typeof existing.querySelector === "function" && existing.querySelector("#cmdk-input") && existing.querySelector("#cmdk-list")) {
      overlayEl = existing;
      inputEl = existing.querySelector("#cmdk-input");
      listEl = existing.querySelector("#cmdk-list");
      bindOverlayEvents();
      return overlayEl;
    }

    overlayEl = hasRealShell ? existing : createEl("div", "cmdk-overlay hidden", "cmdk-overlay");
    if (hasRealShell) {
      clearChildren(overlayEl);
      if (overlayEl.classList) {
        overlayEl.classList.add("cmdk-overlay");
        overlayEl.classList.add("hidden");
      }
    }
    overlayEl.setAttribute("role", "dialog");
    overlayEl.setAttribute("aria-modal", "true");
    overlayEl.setAttribute("aria-label", "Bảng lệnh nhanh");
    overlayEl.setAttribute("aria-hidden", "true");

    const backdrop = createEl("div", "cmdk-backdrop");
    backdrop.addEventListener("click", function () { close(); });

    const box = createEl("div", "cmdk-box");

    const searchWrap = createEl("div", "cmdk-search-row");
    const searchIcon = createEl("span", "cmdk-search-icon");
    renderIcon(searchIcon, "search", "⌘");

    inputEl = createEl("input", "cmdk-input", "cmdk-input");
    inputEl.type = "text";
    inputEl.placeholder = "Tìm sự kiện, nhảy tới ngày, hoặc gõ lệnh...";
    inputEl.autocomplete = "off";
    inputEl.setAttribute("role", "combobox");
    inputEl.setAttribute("aria-autocomplete", "list");
    inputEl.setAttribute("aria-expanded", "true");
    inputEl.setAttribute("aria-controls", "cmdk-list");
    inputEl.setAttribute("aria-label", "Tìm kiếm hoặc nhập lệnh");

    searchWrap.appendChild(searchIcon);
    searchWrap.appendChild(inputEl);

    listEl = createEl("div", "cmdk-list", "cmdk-list");
    listEl.setAttribute("role", "listbox");

    const footer = createEl("div", "cmdk-footer");
    footer.textContent = "↑↓ Chọn · Enter Thực thi · Esc Đóng";

    box.appendChild(searchWrap);
    box.appendChild(listEl);
    box.appendChild(footer);

    overlayEl.appendChild(backdrop);
    overlayEl.appendChild(box);

    if (!hasRealShell && document.body && typeof document.body.appendChild === "function") {
      document.body.appendChild(overlayEl);
    }

    bindOverlayEvents();
    return overlayEl;
  }

  function bindOverlayEvents() {
    if (inputEl && !inputEl._cmdkBound) {
      inputEl._cmdkBound = true;
      inputEl.addEventListener("input", function () {
        activeIndex = 0;
        renderResults();
      });
    }

    if (overlayEl && !overlayKeydownBound) {
      overlayKeydownBound = true;
      overlayEl.addEventListener("keydown", function (e) {
        if (!opened) return;
        if (e.key === "ArrowDown") {
          if (typeof e.preventDefault === "function") e.preventDefault();
          ignoreHoverUntilMove = true;
          if (renderedItems.length > 0) {
            activeIndex = (activeIndex + 1) % renderedItems.length;
            updateActiveHighlight();
          }
        } else if (e.key === "ArrowUp") {
          if (typeof e.preventDefault === "function") e.preventDefault();
          ignoreHoverUntilMove = true;
          if (renderedItems.length > 0) {
            activeIndex = (activeIndex - 1 + renderedItems.length) % renderedItems.length;
            updateActiveHighlight();
          }
        } else if (e.key === "Enter") {
          if (typeof e.preventDefault === "function") e.preventDefault();
          if (renderedItems.length > 0 && renderedItems[activeIndex]) {
            executeItem(renderedItems[activeIndex]);
          }
        } else if (e.key === "Escape") {
          if (typeof e.preventDefault === "function") e.preventDefault();
          if (typeof e.stopPropagation === "function") e.stopPropagation();
          close();
        }
      });
    }
  }

  function getCategoryMap() {
    const map = {};
    if (!Cal.store) return map;
    const cats = typeof Cal.store.getCategories === "function"
      ? Cal.store.getCategories()
      : (Array.isArray(Cal.store.CATEGORIES) ? Cal.store.CATEGORIES : []);
    for (let i = 0; i < cats.length; i++) {
      map[cats[i].id] = cats[i];
    }
    return map;
  }

  function isReadOnly() {
    return Boolean(Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly());
  }

  function getBuiltInCommands() {
    const settings = (Cal.store && typeof Cal.store.getSettings === "function") ? (Cal.store.getSettings() || {}) : {};
    const state = (hooks && typeof hooks.getState === "function") ? (hooks.getState() || {}) : {};
    const readOnly = isReadOnly();

    const commands = [
      // Views
      {
        id: "view-month",
        group: "Chuyển chế độ xem",
        icon: "calendar",
        label: "Xem theo Tháng",
        hint: "M",
        keywords: "thang month view",
        action: function () { if (typeof hooks.onSwitchView === "function") hooks.onSwitchView("month"); }
      },
      {
        id: "view-week",
        group: "Chuyển chế độ xem",
        icon: "calendar",
        label: "Xem theo Tuần",
        hint: "W",
        keywords: "tuan week view",
        action: function () { if (typeof hooks.onSwitchView === "function") hooks.onSwitchView("week"); }
      },
      {
        id: "view-day",
        group: "Chuyển chế độ xem",
        icon: "clock",
        label: "Xem theo Ngày",
        hint: "D",
        keywords: "ngay day view",
        action: function () { if (typeof hooks.onSwitchView === "function") hooks.onSwitchView("day"); }
      },
      {
        id: "view-agenda",
        group: "Chuyển chế độ xem",
        icon: "calendar",
        label: "Xem Lịch trình",
        hint: "A",
        keywords: "lich trinh agenda view",
        action: function () { if (typeof hooks.onSwitchView === "function") hooks.onSwitchView("agenda"); }
      },
      {
        id: "view-analytics",
        group: "Chuyển chế độ xem",
        icon: "chart",
        label: "Xem Thống kê năm",
        hint: "",
        keywords: "thong ke analytics heatmap nam",
        action: function () { if (typeof hooks.onSwitchView === "function") hooks.onSwitchView("analytics"); }
      },

      // Actions
      {
        id: "act-theme",
        group: "Thao tác",
        icon: (state.theme === "light" || settings.theme === "light") ? "moon" : "sun",
        label: "Chuyển Sáng / Tối",
        hint: "",
        keywords: "chuyen sang toi theme dark light",
        keepFocusOpen: true,
        action: function () { if (typeof hooks.onToggleTheme === "function") hooks.onToggleTheme(); }
      },
      {
        id: "act-focus",
        group: "Thao tác",
        icon: "focus",
        label: "Mở Zen Focus Mode",
        hint: "F",
        keywords: "mo zen focus mode tap trung pomodoro",
        keepFocusOpen: true,
        action: function () {
          if (typeof hooks.onOpenFocus === "function") hooks.onOpenFocus();
        }
      },
      {
        id: "act-new-event",
        group: "Thao tác",
        icon: "plus",
        label: "Tạo sự kiện mới",
        hint: "C",
        keywords: "tao su kien moi new event",
        disabled: readOnly,
        action: function () {
          if (isReadOnly()) return;
          if (typeof hooks.onNewEvent === "function") hooks.onNewEvent();
        }
      },
      {
        id: "act-add-task",
        group: "Thao tác",
        icon: "inbox",
        label: "Thêm việc cần làm",
        hint: "",
        keywords: "them viec can lam task inbox",
        disabled: readOnly,
        action: function () {
          if (isReadOnly()) return;
          if (typeof hooks.onAddTask === "function") hooks.onAddTask();
        }
      },
      {
        id: "act-lunar",
        group: "Thao tác",
        icon: "moon",
        label: (settings.showLunar === false ? "Bật" : "Tắt") + " Lịch Âm",
        hint: "",
        keywords: "bat tat lich am lunar",
        disabled: readOnly,
        action: function () {
          if (isReadOnly()) return;
          if (Cal.store && typeof Cal.store.setSettings === "function") {
            const cur = Cal.store.getSettings ? Cal.store.getSettings() : {};
            Cal.store.setSettings({ showLunar: cur.showLunar === false });
          }
        }
      },

      // Pixel Sanctuary Scenes
      {
        id: "scene-lakeside",
        group: "Khung cảnh Pixel Sanctuary",
        icon: "spark",
        label: "Nền: Hồ 4 mùa",
        hint: "",
        keywords: "nen canh ho rung 4 mua lakeside cabin scene wallpaper",
        keepFocusOpen: true,
        action: function () { setScene("lakeside"); }
      },
      {
        id: "scene-lighthouse",
        group: "Khung cảnh Pixel Sanctuary",
        icon: "sun",
        label: "Nền: Hải đăng gió biển",
        hint: "",
        keywords: "nen canh hai dang gio bien lighthouse sea scene wallpaper",
        keepFocusOpen: true,
        action: function () { setScene("lighthouse"); }
      },
      {
        id: "scene-rain",
        group: "Khung cảnh Pixel Sanctuary",
        icon: "flower",
        label: "Nền: Trạm chờ mưa",
        hint: "",
        keywords: "nen canh tram cho mua meo xe buyt rain bus cat scene wallpaper",
        keepFocusOpen: true,
        action: function () { setScene("rain"); }
      },
      {
        id: "scene-island",
        group: "Khung cảnh Pixel Sanctuary",
        icon: "moon",
        label: "Nền: Đảo nổi thiên văn",
        hint: "",
        keywords: "nen canh dao noi thien van island observatory aurora scene wallpaper",
        keepFocusOpen: true,
        action: function () { setScene("island"); }
      },
      {
        id: "scene-temple",
        group: "Khung cảnh Pixel Sanctuary",
        icon: "flower",
        label: "Nền: Chùa Nhật 4 mùa",
        hint: "",
        keywords: "nen canh chua nhat ban thap ngu trong anh dao temple pagoda japan sakura scene wallpaper",
        keepFocusOpen: true,
        action: function () { setScene("temple"); }
      },
      {
        id: "scene-teahouse",
        group: "Khung cảnh Pixel Sanctuary",
        icon: "flame",
        label: "Nền: Nhà trà bên sông",
        hint: "",
        keywords: "nen canh nha tra ben song cau go den long kawadoko teahouse river japan scene wallpaper",
        keepFocusOpen: true,
        action: function () { setScene("teahouse"); }
      },

      // Seasons
      {
        id: "season-auto",
        group: "Mùa Pixel Sanctuary",
        icon: "spark",
        label: "Mùa Tự động",
        hint: "",
        keywords: "mua tu dong auto season",
        action: function () { setSeason("auto"); }
      },
      {
        id: "season-spring",
        group: "Mùa Pixel Sanctuary",
        icon: "flower",
        label: "Mùa Xuân",
        hint: "",
        keywords: "mua xuan spring season",
        action: function () { setSeason("spring"); }
      },
      {
        id: "season-summer",
        group: "Mùa Pixel Sanctuary",
        icon: "sun-season",
        label: "Mùa Hạ",
        hint: "",
        keywords: "mua ha summer season",
        action: function () { setSeason("summer"); }
      },
      {
        id: "season-autumn",
        group: "Mùa Pixel Sanctuary",
        icon: "leaf",
        label: "Mùa Thu",
        hint: "",
        keywords: "mua thu autumn season",
        action: function () { setSeason("autumn"); }
      },
      {
        id: "season-winter",
        group: "Mùa Pixel Sanctuary",
        icon: "snowflake",
        label: "Mùa Đông",
        hint: "",
        keywords: "mua dong winter season",
        action: function () { setSeason("winter"); }
      }
    ];

    return commands.filter(function (c) { return !c.disabled; });
  }

  function setSeason(mode) {
    if (typeof hooks.onSetSeason === "function") {
      hooks.onSetSeason(mode);
      return;
    }
    if (Cal.store && typeof Cal.store.setSettings === "function" && !isReadOnly()) {
      Cal.store.setSettings({ seasonMode: mode });
    }
  }

  function setScene(sceneId) {
    if (typeof hooks.onSetScene === "function") {
      hooks.onSetScene(sceneId);
      return;
    }
    if (Cal.store && typeof Cal.store.setSettings === "function" && !isReadOnly()) {
      Cal.store.setSettings({ pixelScene: sceneId });
    }
  }

  function getNormEntry(ev) {
    const id = ev.id;
    const title = ev.title || "";
    const desc = ev.description || "";
    const updatedAt = ev.updatedAt;
    if (id) {
      const hit = normCache.get(id);
      if (hit && hit.updatedAt === updatedAt && hit.title === title && hit.desc === desc) {
        return hit;
      }
    }
    const titleRaw = title.toLowerCase();
    const descRaw = desc.toLowerCase();
    const titleNorm = normalizeQuery(title);
    const descNorm = normalizeQuery(desc);
    const entry = {
      updatedAt: updatedAt,
      title: title,
      desc: desc,
      titleRaw: titleRaw,
      descRaw: descRaw,
      titleNorm: titleNorm,
      descNorm: descNorm,
      hayRaw: descRaw ? (titleRaw + "\n" + descRaw) : titleRaw,
      hayNorm: descNorm ? (titleNorm + "\n" + descNorm) : titleNorm
    };
    if (id && (normCache.size < NORM_CACHE_MAX || normCache.has(id))) {
      normCache.set(id, entry);
    }
    return entry;
  }

  function pruneNormCache(masters) {
    if (normCache.size === 0) return;
    if (!masters || masters.length === 0) {
      normCache.clear();
      return;
    }
    const needPrune = normCache.size > NORM_CACHE_MAX || (masters.length < lastEventCount && normCache.size > masters.length);
    if (!needPrune) return;
    const liveIds = new Set();
    for (let i = 0; i < masters.length; i++) {
      const ev = masters[i];
      if (ev && ev.id) liveIds.add(ev.id);
    }
    normCache.forEach(function (_val, key) {
      if (!liveIds.has(key)) normCache.delete(key);
    });
    if (normCache.size > NORM_CACHE_MAX) {
      const excess = normCache.size - NORM_CACHE_MAX;
      let removed = 0;
      const iter = normCache.keys();
      while (removed < excess) {
        const next = iter.next();
        if (next.done) break;
        normCache.delete(next.value);
        removed++;
      }
    }
  }

  function compareExpandedEvents(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    if (a.end !== b.end) return a.end < b.end ? -1 : 1;
    if (a.title === b.title) return 0;
    return TITLE_COLLATOR ? TITLE_COLLATOR.compare(a.title, b.title) : (a.title < b.title ? -1 : 1);
  }

  let cachedSearchIndex = null;

  function getSearchIndex(startISO, endISO) {
    const rev = (Cal.store && typeof Cal.store.getSyncRevision === "function") ? Cal.store.getSyncRevision() : null;
    if (
      rev !== null &&
      cachedSearchIndex &&
      cachedSearchIndex.rev === rev &&
      cachedSearchIndex.startISO === startISO &&
      cachedSearchIndex.endISO === endISO
    ) {
      return cachedSearchIndex.items;
    }
    const masters = Cal.store.allEvents() || [];
    pruneNormCache(masters);
    lastEventCount = masters.length;
    const items = [];
    for (let i = 0; i < masters.length; i++) {
      const ev = masters[i];
      if (!ev) continue;
      if (!ev.recurrence) {
        if (ev.endDate && ev.endDate > ev.date) {
          if (ev.endDate < startISO || ev.date > endISO) continue;
        } else if (ev.date < startISO || ev.date > endISO) {
          continue;
        }
      } else if (ev.date > endISO) {
        continue;
      }
      const entry = getNormEntry(ev);
      items.push({ ev: ev, hayRaw: entry.hayRaw, hayNorm: entry.hayNorm });
    }
    cachedSearchIndex = rev !== null ? { rev: rev, startISO: startISO, endISO: endISO, items: items } : null;
    return items;
  }

  function searchEvents(rawQuery) {
    if (!Cal.store) return [];
    const canPreFilter = typeof Cal.store.allEvents === "function" && typeof Cal.store.expandEventInRange === "function";
    if (!canPreFilter && typeof Cal.store.eventsInRange !== "function") return [];
    const qLower = rawQuery.trim().toLowerCase();
    const qNorm = normalizeQuery(rawQuery);
    if (!qNorm) return [];

    const now = new Date();
    const startISO = toISO(addDays(now, -90));
    const endISO = toISO(addDays(now, 365));

    let expanded;
    if (canPreFilter) {
      const items = getSearchIndex(startISO, endISO);
      const sameQuery = qLower === qNorm;
      const matched = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.hayNorm.indexOf(qNorm) !== -1 || (!sameQuery && it.hayRaw.indexOf(qLower) !== -1)) {
          matched.push(it.ev);
        }
      }

      if (matched.length === 0) return [];

      expanded = [];
      for (let i = 0; i < matched.length; i++) {
        const ev = matched[i];
        if (!ev.recurrence && !(ev.endDate && ev.endDate > ev.date)) {
          expanded.push(ev);
        } else {
          const occs = Cal.store.expandEventInRange(ev, startISO, endISO) || [];
          for (let j = 0; j < occs.length; j++) expanded.push(occs[j]);
        }
      }
      expanded.sort(compareExpandedEvents);
    } else {
      const all = Cal.store.eventsInRange(startISO, endISO) || [];
      expanded = [];
      for (let i = 0; i < all.length; i++) {
        const ev = all[i];
        if (!ev) continue;
        const entry = getNormEntry(ev);
        const matchRaw = entry.titleRaw.indexOf(qLower) !== -1 || entry.descRaw.indexOf(qLower) !== -1;
        const matchNorm = !matchRaw && (entry.titleNorm.indexOf(qNorm) !== -1 || entry.descNorm.indexOf(qNorm) !== -1);
        if (matchRaw || matchNorm) expanded.push(ev);
      }
    }

    const catMap = getCategoryMap();
    const seen = {};
    const out = [];

    for (let i = 0; i < expanded.length; i++) {
      const ev = expanded[i];
      if (!ev) continue;
      const title = ev.title || "";

      const key = (ev.masterId || ev.id) + "|" + ev.date;
      if (seen[key]) continue;
      seen[key] = true;

      const cat = catMap[ev.categoryId];
      const d = parseISO(ev.date);
      const dateStr = d ? formatVNShort(d) : ev.date;
      const timeStr = ev.allDay ? "Cả ngày" : ((ev.start || "") + (ev.end ? "–" + ev.end : ""));

      out.push({
        id: "ev-" + key,
        group: "Sự kiện",
        type: "event",
        label: title,
        meta: dateStr + (timeStr ? " · " + timeStr : ""),
        color: cat ? cat.color : "#8b7bff",
        event: ev,
        action: function () {
          const targetDate = parseISO(ev.date);
          if (targetDate && typeof hooks.onNavigate === "function") {
            hooks.onNavigate(targetDate);
          }
          if (typeof hooks.onOpenEvent === "function") {
            hooks.onOpenEvent(ev.masterId || ev.id, ev.date);
          }
        }
      });
      if (out.length >= 10) break;
    }

    return out;
  }

  function buildResults(rawQuery) {
    const trimmed = String(rawQuery || "").trim();
    const qNorm = normalizeQuery(trimmed);
    const results = [];

    const state = (hooks && typeof hooks.getState === "function") ? (hooks.getState() || {}) : {};
    const activeDate = (state.currentDate instanceof Date) ? state.currentDate : new Date();
    const activeYearISO = toISO(activeDate);
    const todayISO = toISO(new Date());

    // 1. Date Jump
    if (trimmed) {
      let jump = parseQuickDate(trimmed, todayISO);
      // For "tháng N" without explicit year, anchor to active calendar year if available
      if (jump && /^thang\s+\d{1,2}$/.test(qNorm) && activeDate.getFullYear() !== new Date().getFullYear()) {
        jump = parseQuickDate(trimmed, activeYearISO);
      }
      if (jump) {
        results.push({
          id: "jump-" + jump.iso,
          group: "Nhảy tới ngày",
          icon: "calendar",
          label: "Đi tới " + jump.label,
          meta: jump.iso,
          action: function () {
            const d = parseISO(jump.iso);
            if (d && typeof hooks.onNavigate === "function") {
              hooks.onNavigate(d);
            }
          }
        });
      }
    }

    // 2. Matching Calendar Events (-90..+365 days)
    if (trimmed) {
      const eventItems = searchEvents(trimmed);
      for (let i = 0; i < eventItems.length; i++) {
        results.push(eventItems[i]);
      }
    }

    // 3. Built-in Commands
    const cmds = getBuiltInCommands();
    let matchedCommandCount = 0;
    for (let i = 0; i < cmds.length; i++) {
      const c = cmds[i];
      if (!qNorm) {
        results.push(c);
      } else {
        const hay = normalizeQuery(c.label + " " + (c.keywords || "") + " " + (c.group || ""));
        if (hay.indexOf(qNorm) !== -1) {
          results.push(c);
          matchedCommandCount++;
        }
      }
    }

    // 4. Quick Create Actions when query has non-command text
    const isDateJumpOnly = results.some(function (r) { return r.group === "Nhảy tới ngày"; });
    if (trimmed && !isReadOnly() && (matchedCommandCount === 0 || !isDateJumpOnly)) {
      results.push({
        id: "quick-create-event",
        group: "Tạo nhanh",
        icon: "plus",
        label: "Tạo sự kiện: " + trimmed,
        action: function () {
          if (isReadOnly()) return;
          if (typeof hooks.onNewEvent === "function") {
            hooks.onNewEvent({ title: trimmed, date: activeYearISO, start: "09:00", end: "10:00" });
          }
        }
      });
      results.push({
        id: "quick-create-task",
        group: "Tạo nhanh",
        icon: "inbox",
        label: "Thêm việc: " + trimmed,
        action: function () {
          if (isReadOnly()) return;
          if (typeof hooks.onAddTask === "function") {
            hooks.onAddTask(trimmed);
          } else if (Cal.store && typeof Cal.store.addTask === "function") {
            Cal.store.addTask({ title: trimmed });
          }
        }
      });
    }

    return results;
  }

  function updateActiveHighlight() {
    if (!listEl) return;
    const optionEls = listEl.querySelectorAll ? listEl.querySelectorAll(".cmdk-item") : [];
    for (let i = 0; i < optionEls.length; i++) {
      const el = optionEls[i];
      const isSelected = i === activeIndex;
      if (el.classList) el.classList.toggle("active", isSelected);
      if (typeof el.setAttribute === "function") {
        el.setAttribute("aria-selected", isSelected ? "true" : "false");
      }
      if (isSelected && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest" });
      }
    }
    if (inputEl && typeof inputEl.setAttribute === "function") {
      const activeItem = renderedItems[activeIndex];
      if (activeItem) {
        inputEl.setAttribute("aria-activedescendant", "cmdk-opt-" + activeIndex);
      } else if (typeof inputEl.removeAttribute === "function") {
        inputEl.removeAttribute("aria-activedescendant");
      }
    }
  }

  function executeItem(item) {
    if (!item || typeof item.action !== "function") return;
    close(); // nhả bẫy và trả focus trước: lệnh mở modal sẽ ghi nhớ đúng nút gốc
    if (!item.keepFocusOpen) {
      if (hooks && typeof hooks.onCloseFocus === "function") {
        hooks.onCloseFocus();
      } else if (typeof document !== "undefined" && typeof document.getElementById === "function") {
        const focusOverlay = document.getElementById("focus-overlay");
        if (focusOverlay && focusOverlay.parentNode && (!focusOverlay.classList || !focusOverlay.classList.contains("hidden"))) {
          const closeBtn = typeof focusOverlay.querySelector === "function" ? focusOverlay.querySelector("#focus-close-btn") : document.getElementById("focus-close-btn");
          if (closeBtn) {
            if (typeof closeBtn.click === "function") closeBtn.click();
            else if (typeof closeBtn.dispatchEvent === "function") closeBtn.dispatchEvent({ type: "click" });
          }
        }
      }
    }
    item.action();
  }

  function renderResults() {
    if (!listEl) return;
    ignoreHoverUntilMove = true;
    const query = inputEl ? inputEl.value : "";
    renderedItems = buildResults(query);
    if (activeIndex >= renderedItems.length) {
      activeIndex = Math.max(0, renderedItems.length - 1);
    }

    clearChildren(listEl);
    if (renderedItems.length === 0) {
      const empty = createEl("div", "cmdk-empty");
      empty.textContent = "Không tìm thấy kết quả phù hợp.";
      listEl.appendChild(empty);
      updateActiveHighlight();
      return;
    }

    let lastGroup = "";
    for (let i = 0; i < renderedItems.length; i++) {
      const item = renderedItems[i];
      if (item.group && item.group !== lastGroup) {
        lastGroup = item.group;
        const grp = createEl("div", "cmdk-group");
        grp.textContent = item.group;
        listEl.appendChild(grp);
      }

      const row = createEl("button", "cmdk-item", "cmdk-opt-" + i);
      row.type = "button";
      row.setAttribute("tabindex", "-1"); // đi bằng mũi tên; focus ở lại ô gõ để Enter chạy đúng dòng đang sáng
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", i === activeIndex ? "true" : "false");
      row.dataset.cmdkIndex = String(i);
      if (i === activeIndex && row.classList) row.classList.add("active");

      if (item.type === "event") {
        const dot = createEl("span", "cmdk-cat-dot");
        dot.style.background = item.color || "#8b7bff";
        row.appendChild(dot);
      } else {
        const iconWrap = createEl("span", "cmdk-item-icon");
        renderIcon(iconWrap, item.icon || "cmdk", "•");
        row.appendChild(iconWrap);
      }

      const labelEl = createEl("span", "cmdk-item-label");
      labelEl.textContent = item.label || "";
      row.appendChild(labelEl);

      if (item.meta) {
        const metaEl = createEl("span", "cmdk-item-meta");
        metaEl.textContent = item.meta;
        row.appendChild(metaEl);
      } else if (item.hint) {
        const hintEl = createEl("span", "cmdk-item-hint");
        hintEl.textContent = item.hint;
        row.appendChild(hintEl);
      }

      row.addEventListener("click", function () {
        executeItem(item);
      });
      row.addEventListener("mousemove", function (e) {
        const x = e && typeof e.clientX === "number" ? e.clientX : null;
        const y = e && typeof e.clientY === "number" ? e.clientY : null;
        if (x === null || y === null) return;
        if (x !== lastPointerX || y !== lastPointerY) {
          lastPointerX = x;
          lastPointerY = y;
          ignoreHoverUntilMove = false;
        }
        if (ignoreHoverUntilMove) return;
        if (activeIndex !== i) {
          activeIndex = i;
          updateActiveHighlight();
        }
      });

      listEl.appendChild(row);
    }

    updateActiveHighlight();
  }

  function init(nextHooks) {
    hooks = Object.assign({}, hooks, nextHooks || {});

    if (!globalShortcutBound && typeof document !== "undefined" && typeof document.addEventListener === "function") {
      globalShortcutBound = true;
      document.addEventListener("keydown", function (e) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key && e.key.toLowerCase() === "k") {
          if (typeof e.preventDefault === "function") e.preventDefault();
          toggle();
        }
      });
    }

    const triggerBtn = (typeof document !== "undefined" && typeof document.getElementById === "function")
      ? document.getElementById("btn-cmdk")
      : null;
    if (triggerBtn && triggerBtn.parentNode && !triggerBtn._cmdkTriggerBound && typeof triggerBtn.addEventListener === "function") {
      triggerBtn._cmdkTriggerBound = true;
      triggerBtn.addEventListener("click", function () {
        open();
      });
    }
  }

  function open() {
    ensureOverlay();
    setHiddenState(overlayEl, false);
    if (!opened) releaseTrap = Cal.dialog.trap(overlayEl);
    opened = true;
    if (inputEl) {
      inputEl.value = "";
    }
    activeIndex = 0;
    ignoreHoverUntilMove = true;
    renderResults();

    if (inputEl && typeof inputEl.focus === "function") {
      inputEl.focus();
    }
  }

  function close() {
    if (!opened && (!overlayEl || (overlayEl.classList && overlayEl.classList.contains("hidden")))) {
      return;
    }
    opened = false;
    if (overlayEl) {
      setHiddenState(overlayEl, true);
    }
    if (releaseTrap) releaseTrap();
    releaseTrap = null;
  }

  function toggle() {
    if (opened) close();
    else open();
  }

  function isOpen() {
    return opened;
  }

  Cal.cmdk = {
    init: init,
    open: open,
    close: close,
    toggle: toggle,
    isOpen: isOpen,
    parseQuickDate: parseQuickDate
  };
})();
