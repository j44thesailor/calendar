(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  let hourHeight = 48;
  let aiPreview = null;
  let viewHooks = {};

  function hasClass(el, cls) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === "function" && el.classList.contains(cls)) return true;
    return typeof el.className === "string" && (" " + el.className + " ").indexOf(" " + cls + " ") !== -1;
  }

  function setCssVar(el, name, value) {
    if (!el || !el.style) return;
    if (typeof el.style.setProperty === "function") {
      el.style.setProperty(name, value);
    } else {
      el.style[name] = value;
    }
  }

  function hhCalc(hours) {
    const h = Math.round(hours * 1000000) / 1000000;
    return "calc(var(--hh, 48px) * " + h + ")";
  }

  function getHourHeight() {
    return hourHeight;
  }

  function applyHourHeight(px, root) {
    const n = Number(px);
    const h = Number.isFinite(n) ? Math.max(36, Math.min(84, Math.round(n))) : hourHeight;
    const val = h + "px";
    const scope = root || (typeof document !== "undefined" ? document : null);
    if (!scope) return;
    if (hasClass(scope, "timegrid") || hasClass(scope, "tg-body")) {
      setCssVar(scope, "--hh", val);
    }
    if (typeof scope.querySelectorAll === "function") {
      const targets = scope.querySelectorAll(".timegrid, .tg-body");
      for (let i = 0; i < targets.length; i++) {
        setCssVar(targets[i], "--hh", val);
      }
      const labels = scope.querySelectorAll(".tg-zoom-label");
      for (let i = 0; i < labels.length; i++) {
        labels[i].textContent = val;
      }
    }
  }

  function setHourHeight(px) {
    const n = Number(px);
    if (!Number.isFinite(n)) return hourHeight;
    hourHeight = Math.max(36, Math.min(84, Math.round(n)));
    applyHourHeight(hourHeight);
    return hourHeight;
  }

  function setHooks(hooks) {
    viewHooks = hooks && typeof hooks === "object" ? Object.assign({}, hooks) : {};
  }

  function triggerSfx(name, state) {
    const fn = (state && typeof state.onSfx === "function")
      ? state.onSfx
      : (viewHooks && typeof viewHooks.onSfx === "function" ? viewHooks.onSfx : null);
    if (fn) fn(name);
  }

  function setAiPreview(previewResult) {
    aiPreview = previewResult && typeof previewResult === "object" ? previewResult : null;
  }

  function getAiPreview() {
    return aiPreview;
  }

  function isLunarEnabled(state) {
    if (!Cal.lunar) return false;
    if (state && state.showLunar !== undefined) return state.showLunar !== false;
    if (Cal.store && typeof Cal.store.getSettings === "function") {
      return Cal.store.getSettings().showLunar !== false;
    }
    return true;
  }

  function createEventCheckBtn(evObj, state) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ev-check-btn";
    const done = evObj.completed === true;
    btn.setAttribute("aria-pressed", done ? "true" : "false");
    btn.setAttribute("aria-label", done ? "Đánh dấu chưa hoàn thành" : "Đánh dấu hoàn thành");
    if (Cal.icons && typeof Cal.icons.svg === "function") {
      const icon = Cal.icons.svg("check", { size: 11 });
      if (icon) btn.appendChild(icon);
      else btn.textContent = "✓";
    } else {
      btn.textContent = "✓";
    }
    btn.addEventListener("pointerdown", function (e) {
      e.stopPropagation();
    });
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      e.preventDefault();
      if (Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly()) return;
      if (Cal.store && typeof Cal.store.toggleEventCompleted === "function") {
        const masterId = evObj.masterId || evObj.id;
        if (evObj.recurrence || evObj.recurring || evObj.isOccurrence === true || evObj.occDate) {
          Cal.store.toggleEventCompleted(masterId, evObj.occDate || evObj.date);
        } else {
          Cal.store.toggleEventCompleted(masterId);
        }
      }
      triggerSfx("check", state);
    });
    return btn;
  }

  const FMT_DATE_LONG = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const FMT_MONTH_YEAR = new Intl.DateTimeFormat("vi-VN", { month: "long", year: "numeric" });
  const FMT_DAYHEAD = new Intl.DateTimeFormat("vi-VN", { weekday: "short", day: "numeric", month: "numeric" });
  const FMT_DATE_SHORT = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });

  let activeCatMap = null;
  function buildCatMap() {
    const list = getCats();
    const map = Object.create(null);
    for (let i = 0; i < list.length; i++) map[list[i].id] = list[i];
    return map;
  }

  function getCats() {
    return (Cal.store && typeof Cal.store.getCategories === "function") ? Cal.store.getCategories() : Cal.store.CATEGORIES;
  }

  function catColor(id) {
    const c = activeCatMap ? activeCatMap[id] : getCats().find(function (x) { return x.id === id; });
    return c ? c.color : "#999";
  }

  function catName(id) {
    const c = activeCatMap ? activeCatMap[id] : getCats().find(function (x) { return x.id === id; });
    return c ? c.name : id;
  }

  function formatDateVN(d) {
    return FMT_DATE_LONG.format(d);
  }

  function eventAriaLabel(ev, occDate) {
    const date = occDate || ev.date;
    const d = Cal.date.parseISODate(date);
    const timePart = ev.allDay ? "cả ngày" : (ev.pointInTime ? ("nhắc hẹn lúc " + ev.start) : (ev.start + " đến " + ev.end));
    const label = ev.title + ", " + timePart + ", " + formatDateVN(d);
    return ev.recurrence ? label + ", lặp lại" : label;
  }

  function renderMiniCal(container, state, events) {
    container.innerHTML = "";
    const now = new Date();
    const year = state.currentDate.getFullYear();
    const month = state.currentDate.getMonth();
    const first = new Date(year, month, 1);
    const start = Cal.date.startOfWeek(first);
    const hidden = state.hiddenCategories || [];
    const withEvents = {};
    (events || []).forEach(function (e) {
      if (hidden.indexOf(e.categoryId) === -1) withEvents[e.date] = true;
    });
    const wrap = document.createElement("div");
    wrap.className = "mini-cal";
    const head = document.createElement("div");
    head.className = "mini-cal-head";
    const prev = document.createElement("button");
    prev.type = "button";
    prev.dataset.act = "prev";
    prev.setAttribute("aria-label", "Tháng trước");
    if (Cal.icons && typeof Cal.icons.svg === "function") prev.appendChild(Cal.icons.svg("chevron-left", { size: 12 }));
    else prev.textContent = "‹";
    const next = document.createElement("button");
    next.type = "button";
    next.dataset.act = "next";
    next.setAttribute("aria-label", "Tháng sau");
    if (Cal.icons && typeof Cal.icons.svg === "function") next.appendChild(Cal.icons.svg("chevron-right", { size: 12 }));
    else next.textContent = "›";
    const t = document.createElement("span"); t.textContent = FMT_MONTH_YEAR.format(state.currentDate);
    head.appendChild(prev); head.appendChild(t); head.appendChild(next);
    wrap.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "mini-grid";
    const weekdays = ["T2","T3","T4","T5","T6","T7","CN"];
    weekdays.forEach(function (w) {
      const h = document.createElement("div"); h.className = "mini-wd"; h.textContent = w; grid.appendChild(h);
    });
    for (let i = 0; i < 42; i++) {
      const d = Cal.date.addDays(start, i);
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "mini-day";
      if (d.getMonth() !== month) cell.classList.add("other");
      if (Cal.date.isSameDay(d, now)) {
        cell.classList.add("today");
        cell.setAttribute("aria-current", "date");
      }
      if (Cal.date.isSameDay(d, state.currentDate)) cell.classList.add("selected");
      cell.textContent = d.getDate();
      cell.dataset.iso = Cal.date.toISODate(d);
      cell.setAttribute("aria-label", formatDateVN(d));
      if (withEvents[cell.dataset.iso]) {
        const dot = document.createElement("span");
        dot.className = "mini-dot";
        cell.appendChild(dot);
      }
      grid.appendChild(cell);
    }
    wrap.appendChild(grid);
    container.appendChild(wrap);
  }

  function groupEventsByDate(events) {
    const map = Object.create(null);
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (!map[e.date]) map[e.date] = [];
      map[e.date].push(e);
    }
    return map;
  }

  function renderEmptyHint(container, state, visibleEvents) {
    if (visibleEvents.length > 0) return;
    const allHidden = (state.hiddenCategories || []).length >= getCats().length;
    const hint = document.createElement("div");
    hint.className = "empty-state-bar";
    hint.setAttribute("role", "status");
    hint.textContent = allHidden
      ? "Đang ẩn tất cả danh mục — bấm vào danh mục ở thanh bên để hiện lại lịch."
      : "Chưa có lịch hẹn nào trong khoảng này — bấm “+ Tạo lịch” hoặc nhắn cho trợ lý AI bên dưới.";
    container.appendChild(hint);
  }

  function isMultiDayEvent(e) {
    if (!e) return false;
    if (e.isMultiDaySegment === true) return true;
    const spanStart = e.occDate || e.origDate || e.date;
    const spanEnd = e.origEndDate || e.endDate;
    return !!(spanEnd && spanStart && spanEnd > spanStart);
  }

  function renderMonthEventNode(e, spanCount, state) {
    const ev = document.createElement("div");
    let cls = "month-event" + (e.allDay ? " month-event-allday" : "");
    if (e.pointInTime) cls += " month-event-point";
    if (spanCount) cls += " month-event-span";
    if (e.completed === true) cls += " ev-completed";
    ev.className = cls;
    const col = catColor(e.categoryId);
    ev.style.background = (e.allDay || spanCount) ? (col + "40") : (col + "24");
    ev.style.borderLeftColor = col;
    if (spanCount) {
      setCssVar(ev, "--span-days", String(spanCount));
      ev.style.width = "calc(" + spanCount + " * 100% + " + (spanCount - 1) + " * (2 * var(--month-cell-pad, 6px) + 1px))";
      ev.style.position = "relative";
      ev.style.zIndex = "3";
    }
    if (e.taskId || e.pointInTime) {
      ev.appendChild(createEventCheckBtn(e, state));
    }
    if (!e.allDay) {
      const timeSpan = document.createElement("span");
      timeSpan.className = "month-event-time";
      timeSpan.textContent = e.start;
      ev.appendChild(timeSpan);
    }
    const titleSpan = document.createElement("span");
    titleSpan.className = "month-event-title";
    titleSpan.textContent = (e.recurrence ? "↻ " : "") + e.title;
    ev.appendChild(titleSpan);
    const occDate = (e.isOccurrence === true || e.occDate) ? (e.occDate || e.date) : null;
    ev.setAttribute("role", "button");
    ev.setAttribute("tabindex", "0");
    ev.setAttribute("aria-label", eventAriaLabel(e, occDate));
    ev.dataset.eventId = e.masterId || e.id;
    ev.dataset.date = e.occDate || e.origDate || e.date;
    if (occDate) ev.dataset.occDate = occDate;
    if (!(Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly())) {
      ev.setAttribute("draggable", "true");
    }
    return ev;
  }

  function isMobileLayout(state) {
    if (state && typeof state.isMobile === "boolean") return state.isMobile;
    return typeof window !== "undefined" && Number(window.innerWidth) > 0 && window.innerWidth <= 768;
  }

  function buildMobileDayEventsMap(visibleEvents) {
    const map = Object.create(null);
    const seen = Object.create(null);
    for (let i = 0; i < visibleEvents.length; i++) {
      const e = visibleEvents[i];
      if (!e) continue;
      const iso = e.date;
      if (!iso) continue;
      const key = iso + "|" + (e.masterId || e.id) + "|" + (e.occDate || iso);
      if (seen[key]) continue;
      seen[key] = true;
      if (!map[iso]) map[iso] = [];
      map[iso].push(e);
    }
    return map;
  }

  function renderMobileDayPanelContent(panel, selectedISO, state, mobileByDate, showLunar) {
    panel.innerHTML = "";
    panel.dataset.iso = selectedISO;
    const selDate = Cal.date.parseISODate(selectedISO) || state.currentDate;

    const head = document.createElement("div");
    head.className = "mobile-day-panel-head";
    const titles = document.createElement("div");
    titles.className = "mobile-day-panel-titles";

    const solarEl = document.createElement("div");
    solarEl.className = "mobile-day-solar";
    solarEl.textContent = formatDateVN(selDate);
    titles.appendChild(solarEl);

    if (showLunar && Cal.lunar) {
      const lunar = Cal.lunar.fromISODate(selectedISO);
      if (lunar) {
        const lunarRow = document.createElement("div");
        lunarRow.className = "mobile-day-lunar";
        const fullTxt = typeof Cal.lunar.formatFull === "function"
          ? Cal.lunar.formatFull(lunar)
          : (lunar.day + "/" + lunar.month + (lunar.leap ? " (nhuận)" : "") + " Âm lịch");
        const lText = document.createElement("span");
        lText.textContent = fullTxt;
        lunarRow.appendChild(lText);
        const hol = typeof Cal.lunar.getHoliday === "function" ? Cal.lunar.getHoliday(lunar) : null;
        if (hol && hol.name) {
          const badge = document.createElement("span");
          badge.className = "mobile-lunar-holiday" + (hol.major ? " major" : "");
          badge.textContent = hol.name;
          lunarRow.appendChild(badge);
        }
        titles.appendChild(lunarRow);
      }
    }
    head.appendChild(titles);

    const isRO = Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly();
    if (!isRO) {
      const quickAdd = document.createElement("button");
      quickAdd.type = "button";
      quickAdd.className = "btn btn-xs mobile-day-add-btn";
      quickAdd.dataset.addIso = selectedISO;
      quickAdd.setAttribute("aria-label", "Thêm sự kiện ngày " + formatDateVN(selDate));
      if (Cal.icons && typeof Cal.icons.svg === "function") quickAdd.appendChild(Cal.icons.svg("plus", { size: 12 }));
      else quickAdd.textContent = "+";
      head.appendChild(quickAdd);
    }
    panel.appendChild(head);

    const listEl = document.createElement("div");
    listEl.className = "mobile-day-panel-list";
    const dayItems = (mobileByDate[selectedISO] || []).slice().sort(function (a, b) {
      if (!!a.allDay !== !!b.allDay) return a.allDay ? -1 : 1;
      const sa = a.start || "", sb = b.start || "";
      if (sa !== sb) return sa < sb ? -1 : 1;
      return String(a.title || "").localeCompare(String(b.title || ""));
    });

    if (dayItems.length === 0) {
      const empty = document.createElement("div");
      empty.className = "mobile-day-empty";
      const msg = document.createElement("p");
      msg.className = "mobile-day-empty-text";
      msg.textContent = "Không có lịch hẹn nào trong ngày này.";
      empty.appendChild(msg);
      if (!isRO) {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn btn-primary mobile-day-empty-add";
        addBtn.dataset.addIso = selectedISO;
        addBtn.textContent = "+ Thêm lịch ngày này";
        empty.appendChild(addBtn);
      }
      listEl.appendChild(empty);
    } else {
      for (let i = 0; i < dayItems.length; i++) {
        const e = dayItems[i];
        const row = document.createElement("div");
        row.className = "mobile-day-event" + (e.pointInTime ? " is-point" : "") + (e.completed === true ? " ev-completed" : "");
        const col = catColor(e.categoryId);
        row.style.borderLeftColor = col;
        const occDate = (e.isOccurrence === true || e.occDate) ? (e.occDate || e.date) : null;
        row.setAttribute("role", "button");
        row.setAttribute("tabindex", "0");
        row.setAttribute("aria-label", eventAriaLabel(e, occDate));
        row.dataset.eventId = e.masterId || e.id;
        row.dataset.date = e.occDate || e.origDate || e.date;
        if (occDate) row.dataset.occDate = occDate;

        if (e.taskId || e.pointInTime) row.appendChild(createEventCheckBtn(e, state));
        const timeEl = document.createElement("span");
        timeEl.className = "mobile-day-event-time";
        timeEl.textContent = e.allDay ? "Cả ngày" : (e.pointInTime ? (e.start || "") : ((e.start || "") + (e.end ? " – " + e.end : "")));
        row.appendChild(timeEl);

        const bodyEl = document.createElement("div");
        bodyEl.className = "mobile-day-event-body";
        const titleEl = document.createElement("div");
        titleEl.className = "mobile-day-event-title";
        titleEl.textContent = (e.recurrence ? "↻ " : "") + e.title;
        bodyEl.appendChild(titleEl);
        const catEl = document.createElement("div");
        catEl.className = "mobile-day-event-cat";
        catEl.textContent = (e.pointInTime ? "Nhắc hẹn · " : "") + catName(e.categoryId);
        catEl.style.color = col;
        bodyEl.appendChild(catEl);
        row.appendChild(bodyEl);

        listEl.appendChild(row);
      }
    }
    panel.appendChild(listEl);
  }

  function renderMonth(container, state, events) {
    container.innerHTML = "";
    activeCatMap = buildCatMap();
    const mobile = isMobileLayout(state);
    const year = state.currentDate.getFullYear();
    const month = state.currentDate.getMonth();
    const first = new Date(year, month, 1);
    const start = Cal.date.startOfWeek(first);
    const hidden = state.hiddenCategories || [];
    const visibleEvents = (events || []).filter(function (e) { return hidden.indexOf(e.categoryId) === -1; });
    const singleDayEvents = [];
    const multiDayMasters = Object.create(null);
    const mobileByDate = mobile ? buildMobileDayEventsMap(visibleEvents) : null;
    const selectedISO = (state && typeof state.selectedDate === "string" && Cal.date.parseISODate(state.selectedDate))
      ? state.selectedDate
      : Cal.date.toISODate(state.currentDate);

    visibleEvents.forEach(function (e) {
      if (isMultiDayEvent(e)) {
        const spanStart = e.occDate || e.origDate || e.date;
        const spanEnd = (e.origEndDate && e.origEndDate >= spanStart)
          ? e.origEndDate
          : ((e.endDate && e.endDate >= spanStart) ? e.endDate : spanStart);
        const key = (e.masterId || e.id) + "|" + spanStart;
        if (!multiDayMasters[key]) {
          const masterCopy = Object.assign({}, e, { date: spanStart, endDate: spanEnd });
          if (e.isOccurrence === true || e.occDate) {
            masterCopy.occDate = e.occDate || spanStart;
          }
          multiDayMasters[key] = {
            event: masterCopy,
            spanStart: spanStart,
            spanEnd: spanEnd
          };
        }
      } else {
        singleDayEvents.push(e);
      }
    });

    const byDate = groupEventsByDate(singleDayEvents);
    const today = new Date();
    const showLunar = isLunarEnabled(state);
    const grid = document.createElement("div");
    grid.className = "month-grid";
    const weekdays = [
      { full: "Thứ 2", short: "T2", weekend: false },
      { full: "Thứ 3", short: "T3", weekend: false },
      { full: "Thứ 4", short: "T4", weekend: false },
      { full: "Thứ 5", short: "T5", weekend: false },
      { full: "Thứ 6", short: "T6", weekend: false },
      { full: "Thứ 7", short: "T7", weekend: true },
      { full: "Chủ nhật", short: "CN", weekend: true }
    ];
    weekdays.forEach(function (w) {
      const h = document.createElement("div");
      h.className = "month-wd" + (w.weekend ? " weekend" : "");
      const fullSpan = document.createElement("span");
      fullSpan.className = "month-wd-full";
      fullSpan.textContent = w.full;
      const shortSpan = document.createElement("span");
      shortSpan.className = "month-wd-short";
      shortSpan.textContent = w.short;
      h.appendChild(fullSpan);
      h.appendChild(shortSpan);
      grid.appendChild(h);
    });

    const gridDates = [];
    const gridIsos = [];
    for (let i = 0; i < 42; i++) {
      const d = Cal.date.addDays(start, i);
      gridDates.push(d);
      gridIsos.push(Cal.date.toISODate(d));
    }

    const masterList = Object.keys(multiDayMasters).map(function (k) { return multiDayMasters[k]; });
    const weekSlices = [[], [], [], [], [], []];
    for (let row = 0; row < 6; row++) {
      const rowBase = row * 7;
      const weekStartISO = gridIsos[rowBase];
      const weekEndISO = gridIsos[rowBase + 6];
      const slices = [];
      masterList.forEach(function (m) {
        if (m.spanStart <= weekEndISO && m.spanEnd >= weekStartISO) {
          const sIso = m.spanStart > weekStartISO ? m.spanStart : weekStartISO;
          const eIso = m.spanEnd < weekEndISO ? m.spanEnd : weekEndISO;
          const startCol = gridIsos.indexOf(sIso, rowBase) - rowBase;
          const endCol = gridIsos.indexOf(eIso, rowBase) - rowBase;
          if (startCol >= 0 && endCol >= startCol) {
            slices.push({
              event: m.event,
              startCol: startCol,
              endCol: endCol,
              spanCount: endCol - startCol + 1,
              lane: 0
            });
          }
        }
      });
      slices.sort(function (a, b) {
        if (a.startCol !== b.startCol) return a.startCol - b.startCol;
        if (a.spanCount !== b.spanCount) return b.spanCount - a.spanCount;
        const sa = a.event.start || "", sb = b.event.start || "";
        if (sa !== sb) return sa < sb ? -1 : 1;
        return String(a.event.title || "").localeCompare(String(b.event.title || ""));
      });
      const laneEndCols = [];
      slices.forEach(function (sl) {
        let lane = 0;
        while (lane < laneEndCols.length && laneEndCols[lane] >= sl.startCol) {
          lane++;
        }
        sl.lane = lane;
        laneEndCols[lane] = sl.endCol;
      });
      weekSlices[row] = slices;
    }

    const max = 3;
    for (let i = 0; i < 42; i++) {
      const row = Math.floor(i / 7);
      const col = i % 7;
      const d = gridDates[i];
      const iso = gridIsos[i];
      const cell = document.createElement("div");
      cell.className = "month-cell";
      if (d.getMonth() !== month) cell.classList.add("other-month");
      if (d.getDay() === 0 || d.getDay() === 6) cell.classList.add("weekend");
      if (Cal.date.isSameDay(d, today)) cell.classList.add("today");
      if (mobile && iso === selectedISO) {
        cell.classList.add("selected");
        cell.setAttribute("aria-selected", "true");
      }

      const num = document.createElement("div");
      num.className = "month-daynum";
      num.textContent = d.getDate();

      if (showLunar) {
        const dayRow = document.createElement("div");
        dayRow.className = "month-day-row";
        dayRow.appendChild(num);
        const lunar = Cal.lunar.fromISODate(iso);
        if (lunar) {
          const lunarEl = document.createElement("span");
          lunarEl.className = "month-lunar";
          lunarEl.textContent = Cal.lunar.formatShort(lunar);
          const holiday = Cal.lunar.getHoliday(lunar);
          if (holiday) {
            lunarEl.title = holiday.name;
            if (lunar.day === 1 || lunar.day === 15 || holiday.major) {
              lunarEl.classList.add("lunar-special");
            }
          }
          dayRow.appendChild(lunarEl);
        }
        cell.appendChild(dayRow);
      } else {
        cell.appendChild(num);
      }

      const daySingles = byDate[iso] || [];
      const coveringSlices = weekSlices[row].filter(function (sl) {
        return sl.startCol <= col && col <= sl.endCol;
      });

      const slots = [null, null, null];
      let overflowSlices = 0;
      coveringSlices.forEach(function (sl) {
        if (sl.lane < max) {
          slots[sl.lane] = { type: sl.startCol === col ? "span" : "spacer-slice", slice: sl };
        } else {
          overflowSlices++;
        }
      });

      let singleIdx = 0;
      for (let s = 0; s < max; s++) {
        if (!slots[s] && singleIdx < daySingles.length) {
          slots[s] = { type: "single", event: daySingles[singleIdx++] };
        }
      }

      let lastNonNull = -1;
      for (let s = max - 1; s >= 0; s--) {
        if (slots[s]) { lastNonNull = s; break; }
      }

      const list = document.createElement("div");
      list.className = "month-events";
      for (let s = 0; s <= lastNonNull; s++) {
        const slot = slots[s];
        if (!slot || slot.type === "spacer-slice") {
          const spacer = document.createElement("div");
          spacer.className = "month-event-spacer";
          spacer.setAttribute("aria-hidden", "true");
          list.appendChild(spacer);
        } else if (slot.type === "span") {
          list.appendChild(renderMonthEventNode(slot.slice.event, slot.slice.spanCount, state));
        } else if (slot.type === "single") {
          list.appendChild(renderMonthEventNode(slot.event, 0, state));
        }
      }

      const overflowCount = overflowSlices + (daySingles.length - singleIdx);
      if (overflowCount > 0) {
        const more = document.createElement("div");
        more.className = "month-more";
        more.textContent = "+" + overflowCount + " khác";
        more.setAttribute("role", "button");
        more.setAttribute("tabindex", "0");
        more.setAttribute("aria-label", "Xem thêm " + overflowCount + " sự kiện ngày " + formatDateVN(d));
        more.dataset.iso = iso;
        list.appendChild(more);
      }

      const totalCount = coveringSlices.length + daySingles.length;
      if (mobile) {
        const dayAll = mobileByDate[iso] || [];
        const dotsWrap = document.createElement("div");
        dotsWrap.className = "month-mobile-dots";
        const dotCount = Math.min(3, dayAll.length);
        for (let di = 0; di < dotCount; di++) {
          const dot = document.createElement("span");
          dot.className = "month-dot";
          dot.style.background = catColor(dayAll[di].categoryId);
          dotsWrap.appendChild(dot);
        }
        if (dayAll.length > 3) {
          const plusEl = document.createElement("span");
          plusEl.className = "month-dot-more";
          plusEl.textContent = "+" + (dayAll.length - 3);
          dotsWrap.appendChild(plusEl);
        }
        cell.appendChild(dotsWrap);
      }
      cell.appendChild(list);
      cell.setAttribute("tabindex", "0");
      cell.setAttribute("aria-label", formatDateVN(d) + (totalCount ? ", " + totalCount + " sự kiện" : ""));
      cell.dataset.iso = iso;
      grid.appendChild(cell);
    }
    if (!mobile) {
      renderEmptyHint(container, state, visibleEvents);
      container.appendChild(grid);
    } else {
      const splitWrap = document.createElement("div");
      splitWrap.className = "month-split";
      grid.classList.add("month-grid-mobile");
      splitWrap.appendChild(grid);

      const panel = document.createElement("section");
      panel.className = "mobile-day-panel";
      panel.setAttribute("aria-label", "Sự kiện trong ngày đã chọn");
      renderMobileDayPanelContent(panel, selectedISO, state, mobileByDate, showLunar);
      splitWrap.appendChild(panel);

      grid.addEventListener("click", function (ev) {
        const cellEl = ev.target && typeof ev.target.closest === "function" ? ev.target.closest(".month-cell") : null;
        if (!cellEl || !cellEl.dataset || !cellEl.dataset.iso) return;
        const nextIso = cellEl.dataset.iso;
        const allCells = grid.querySelectorAll(".month-cell");
        for (let ci = 0; ci < allCells.length; ci++) {
          const isSel = allCells[ci].dataset && allCells[ci].dataset.iso === nextIso;
          allCells[ci].classList.toggle("selected", isSel);
          if (isSel) allCells[ci].setAttribute("aria-selected", "true");
          else allCells[ci].removeAttribute("aria-selected");
        }
        activeCatMap = buildCatMap();
        renderMobileDayPanelContent(panel, nextIso, state, mobileByDate, showLunar);
        activeCatMap = null;
        const onSel = (state && typeof state.onSelectDate === "function")
          ? state.onSelectDate
          : (viewHooks && typeof viewHooks.onSelectDate === "function" ? viewHooks.onSelectDate : null);
        if (onSel) onSel(nextIso);
      });

      container.appendChild(splitWrap);
    }
    activeCatMap = null;
  }

  function layoutOverlaps(items) {
    // items: array {ev, startMin, endMin}
    // returns { itemCol: Map<item, colIndex>, itemTotalCols: Map<item, totalCols> }
    if (items.length === 0) return { itemCol: new Map(), itemTotalCols: new Map() };

    // Build overlap graph
    const n = items.length;
    const adj = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = items[i], b = items[j];
        if (a.startMin < b.endMin && b.startMin < a.endMin) {
          adj[i].push(j);
          adj[j].push(i);
        }
      }
    }

    // Find connected components (clusters of transitively overlapping events)
    const visited = new Array(n).fill(false);
    const clusters = [];
    for (let i = 0; i < n; i++) {
      if (!visited[i]) {
        const cluster = [];
        const stack = [i];
        visited[i] = true;
        while (stack.length) {
          const u = stack.pop();
          cluster.push(u);
          for (const v of adj[u]) {
            if (!visited[v]) {
              visited[v] = true;
              stack.push(v);
            }
          }
        }
        clusters.push(cluster);
      }
    }

    // Layout each cluster independently
    const itemCol = new Map();
    const itemTotalCols = new Map();

    clusters.forEach(function (clusterIndices) {
      const clusterItems = clusterIndices.map(function (idx) { return items[idx]; });
      // Sort by start time
      clusterItems.sort(function (a, b) { return a.startMin - b.startMin || a.endMin - b.endMin; });

      // Greedy column packing within cluster
      const columns = [];
      clusterItems.forEach(function (it) {
        let placed = false;
        for (let c = 0; c < columns.length; c++) {
          const col = columns[c];
          const last = col[col.length - 1];
          if (!last || last.endMin <= it.startMin) {
            col.push(it);
            itemCol.set(it, c);
            placed = true;
            break;
          }
        }
        if (!placed) {
          columns.push([it]);
          itemCol.set(it, columns.length - 1);
        }
      });

      const totalCols = columns.length;
      clusterItems.forEach(function (it) {
        itemTotalCols.set(it, totalCols);
      });
    });

    return { itemCol: itemCol, itemTotalCols: itemTotalCols };
  }

  function renderAiGhostsForDay(col, iso) {
    if (!aiPreview) return;

    function createGhostBlock(cls, startMin, endMin, titleText, timeText, badgeText) {
      const g = document.createElement("div");
      g.className = "tg-ghost-ai " + cls;
      g.style.top = hhCalc(startMin / 60);
      g.style.height = "max(20px, " + hhCalc((endMin - startMin) / 60) + ")";
      const t = document.createElement("div");
      t.className = "tg-ghost-ai-title";
      t.textContent = titleText;
      g.appendChild(t);
      if (badgeText) {
        const b = document.createElement("div");
        b.className = "tg-ghost-ai-badge";
        b.textContent = badgeText;
        g.appendChild(b);
      }
      if (timeText) {
        const tm = document.createElement("div");
        tm.className = "tg-ghost-ai-time";
        tm.textContent = timeText;
        g.appendChild(tm);
      }
      col.appendChild(g);
    }

    function resolveDayRange(obj, targetIso) {
      if (!obj) return null;
      if (obj.allDay === true) {
        return { startMin: 0, endMin: 60, timeText: "Cả ngày" };
      }
      if (obj.pointInTime === true) {
        const ps = Cal.date.parseTime(obj.start);
        if (ps === null) return null;
        return { startMin: ps, endMin: Math.min(24 * 60, ps + 30), timeText: obj.start + " · Nhắc hẹn", isPoint: true };
      }
      const hasSpan = obj.endDate && obj.endDate > obj.date;
      const startStr = hasSpan ? (targetIso === obj.date ? obj.start : "00:00") : obj.start;
      const endStr = hasSpan ? (targetIso === obj.endDate ? obj.end : "23:59") : obj.end;
      const s = Cal.date.parseTime(startStr);
      const e = Cal.date.parseTime(endStr);
      if (s === null || e === null) return null;
      return { startMin: s, endMin: Math.max(s + 15, e), timeText: startStr + " \u2013 " + endStr };
    }

    if (Array.isArray(aiPreview.events)) {
      aiPreview.events.forEach(function (evObj) {
        if (!evObj) return;
        const matches = evObj.date === iso || (evObj.endDate && evObj.date <= iso && evObj.endDate >= iso);
        if (!matches) return;
        const r = resolveDayRange(evObj, iso);
        if (!r) return;
        createGhostBlock("tg-ghost-ai-new" + (r.isPoint ? " tg-ghost-ai-point" : ""), r.startMin, r.endMin, "+ " + (evObj.title || "Lịch hẹn mới"), r.timeText, null);
      });
    }

    if (Array.isArray(aiPreview.updates)) {
      aiPreview.updates.forEach(function (op) {
        if (!op) return;
        const before = op.before;
        const after = op.after;
        if (before && before.date === iso) {
          const rb = resolveDayRange(before, iso);
          if (rb) {
            createGhostBlock("tg-ghost-ai-before", rb.startMin, rb.endMin, before.title || op.title || "", rb.timeText, null);
          }
        }
        if (after && after.date === iso) {
          const ra = resolveDayRange(after, iso);
          if (ra) {
            const badge = before ? ((before.date !== after.date ? (before.date + " ") : "") + before.start + " \u2192 " + after.start) : null;
            createGhostBlock("tg-ghost-ai-after", ra.startMin, ra.endMin, after.title || op.title || "", ra.timeText, badge);
          }
        }
      });
    }

    if (Array.isArray(aiPreview.deletes)) {
      aiPreview.deletes.forEach(function (op) {
        if (!op) return;
        const before = op.before;
        const delDate = op.occDate || (before && before.date);
        if (delDate !== iso || !before) return;
        const rd = resolveDayRange(before, iso);
        if (rd) {
          createGhostBlock("tg-ghost-ai-del", rd.startMin, rd.endMin, before.title || op.title || "", rd.timeText, "Xóa");
        }
      });
    }
  }

  function renderTimeGrid(container, state, events, mode) {
    container.innerHTML = "";
    activeCatMap = buildCatMap();
    const hh = getHourHeight();
    const showLunar = isLunarEnabled(state);
    const hidden = state.hiddenCategories || [];
    const visibleEvents = (events || []).filter(function (e) { return hidden.indexOf(e.categoryId) === -1; });
    const allDayEvents = visibleEvents.filter(function (e) { return e.allDay === true; });
    const timedEvents = visibleEvents.filter(function (e) { return e.allDay !== true; });
    const allDayByDate = groupEventsByDate(allDayEvents);
    const byDate = groupEventsByDate(timedEvents);
    const today = new Date();
    const dates = [];
    if (mode === "day") {
      dates.push(state.currentDate);
    } else if (mode === "3day") {
      const baseD = Cal.date.startOfDay(state.currentDate);
      for (let i = 0; i < 3; i++) dates.push(Cal.date.addDays(baseD, i));
    } else {
      const s = Cal.date.startOfWeek(state.currentDate);
      for (let i = 0; i < 7; i++) dates.push(Cal.date.addDays(s, i));
    }

    const wrap = document.createElement("div");
    wrap.className = "timegrid timegrid-" + mode;
    setCssVar(wrap, "--hh", hh + "px");
    renderEmptyHint(wrap, state, visibleEvents);

    // Zoom toolbar
    const zoomBar = document.createElement("div");
    zoomBar.className = "tg-zoom-bar";
    const zoomOutBtn = document.createElement("button");
    zoomOutBtn.type = "button";
    zoomOutBtn.id = "btn-zoom-out";
    zoomOutBtn.className = "tg-zoom-btn";
    zoomOutBtn.setAttribute("aria-label", "Thu nhỏ khung giờ");
    zoomOutBtn.title = "Thu nhỏ khung giờ";
    if (Cal.icons && typeof Cal.icons.svg === "function") zoomOutBtn.appendChild(Cal.icons.svg("minus", { size: 12 }));
    else zoomOutBtn.textContent = "−";

    const zoomLabel = document.createElement("span");
    zoomLabel.className = "tg-zoom-label";
    zoomLabel.textContent = hh + "px";

    const zoomInBtn = document.createElement("button");
    zoomInBtn.type = "button";
    zoomInBtn.id = "btn-zoom-in";
    zoomInBtn.className = "tg-zoom-btn";
    zoomInBtn.setAttribute("aria-label", "Phóng to khung giờ");
    zoomInBtn.title = "Phóng to khung giờ";
    if (Cal.icons && typeof Cal.icons.svg === "function") zoomInBtn.appendChild(Cal.icons.svg("plus", { size: 12 }));
    else zoomInBtn.textContent = "+";

    zoomBar.appendChild(zoomOutBtn);
    zoomBar.appendChild(zoomLabel);
    zoomBar.appendChild(zoomInBtn);
    wrap.appendChild(zoomBar);

    // scrollable body
    const body = document.createElement("div");
    body.className = "tg-body";
    setCssVar(body, "--hh", hh + "px");

    function applyZoom(delta) {
      const oldHH = getHourHeight();
      const nextHH = setHourHeight(oldHH + delta);
      if (nextHH === oldHH) return;
      const anchorHour = (Number(body.scrollTop) || 0) / oldHH;
      applyHourHeight(nextHH, wrap);
      body.scrollTop = Math.max(0, Math.round(anchorHour * nextHH));
      if (Cal.store && typeof Cal.store.setSettings === "function" && !(Cal.store.isReadOnly && Cal.store.isReadOnly())) {
        Cal.store.setSettings({ hourHeight: nextHH });
      }
    }
    zoomOutBtn.addEventListener("click", function () { applyZoom(-6); });
    zoomInBtn.addEventListener("click", function () { applyZoom(6); });

    // nhóm tiêu đề ngày + hàng Cả ngày trong 1 khối sticky duy nhất để không bao giờ che cắt nhau
    const stickyHead = document.createElement("div");
    stickyHead.className = "tg-sticky-head";

    const header = document.createElement("div");
    header.className = "tg-header";
    const corner = document.createElement("div"); corner.className = "tg-corner"; header.appendChild(corner);
    dates.forEach(function (d) {
      const h = document.createElement("div");
      h.className = "tg-dayhead";
      if (d.getDay() === 0 || d.getDay() === 6) h.classList.add("weekend");
      if (Cal.date.isSameDay(d, today)) h.classList.add("today");
      const baseLabel = FMT_DAYHEAD.format(d);
      if (mode === "day" && showLunar) {
        const lunar = Cal.lunar.fromISODate(Cal.date.toISODate(d));
        if (lunar) {
          h.appendChild(document.createTextNode(baseLabel));
          const lSpan = document.createElement("span");
          lSpan.className = "tg-dayhead-lunar";
          lSpan.textContent = " \u00b7 " + lunar.day + "/" + lunar.month + (lunar.leap ? "N" : "") + " \u00c2L";
          const hol = Cal.lunar.getHoliday(lunar);
          if (hol && hol.name !== "Mùng 1" && hol.name !== "Rằm") lSpan.title = hol.name;
          h.appendChild(lSpan);
        } else {
          h.textContent = baseLabel;
        }
      } else {
        h.textContent = baseLabel;
      }
      header.appendChild(h);
    });
    stickyHead.appendChild(header);

    // hàng sự kiện Cả ngày (All-day) gắn ngay dưới header trong cùng khối sticky
    if (allDayEvents.length > 0) {
      const adRow = document.createElement("div");
      adRow.className = "tg-allday-row";
      const adCorner = document.createElement("div");
      adCorner.className = "tg-allday-corner";
      adCorner.textContent = "Cả ngày";
      adRow.appendChild(adCorner);
      dates.forEach(function (d) {
        const iso = Cal.date.toISODate(d);
        const cell = document.createElement("div");
        cell.className = "tg-allday-col";
        (allDayByDate[iso] || []).forEach(function (e) {
          const pill = document.createElement("div");
          pill.className = "tg-allday-event" + (e.completed === true ? " ev-completed" : "");
          const col = catColor(e.categoryId);
          pill.style.background = col + "38";
          pill.style.borderLeftColor = col;
          if (e.taskId) pill.appendChild(createEventCheckBtn(e, state));
          const pillText = document.createElement("span");
          pillText.textContent = (e.recurrence ? "↻ " : "") + e.title;
          pill.appendChild(pillText);
          const occDate = (e.isOccurrence === true || e.occDate) ? (e.occDate || e.date) : null;
          pill.setAttribute("role", "button");
          pill.setAttribute("tabindex", "0");
          pill.setAttribute("aria-label", eventAriaLabel(e, occDate));
          pill.dataset.eventId = e.masterId || e.id;
          if (occDate) pill.dataset.occDate = occDate;
          cell.appendChild(pill);
        });
        adRow.appendChild(cell);
      });
      stickyHead.appendChild(adRow);
    }
    body.appendChild(stickyHead);

    // hàng lưới: cột giờ + các cột ngày
    const grid = document.createElement("div");
    grid.className = "tg-grid";
    const gridHeightCss = hhCalc(24);

    // cột giờ
    const timeCol = document.createElement("div");
    timeCol.className = "tg-timecol";
    timeCol.style.height = gridHeightCss;
    for (let h = 0; h <= 24; h++) {
      const t = document.createElement("div");
      t.className = "tg-tick" + (h === 24 ? " tg-tick-end" : "");
      // nhãn 00:00 bắt đầu bên trong khung nhìn, 24:00 nằm gọn phía trên đáy
      t.style.top = h === 0 ? "8px" : hhCalc(h);
      t.textContent = String(h).padStart(2, "0") + ":00";
      timeCol.appendChild(t);
    }
    grid.appendChild(timeCol);

    // cột ngày
    dates.forEach(function (d) {
      const col = document.createElement("div");
      col.className = "tg-daycol";
      if (d.getDay() === 0 || d.getDay() === 6) col.classList.add("weekend");
      const iso = Cal.date.toISODate(d);
      col.dataset.iso = iso;
      col.style.height = gridHeightCss;
      // hour lines
      for (let h = 0; h <= 24; h++) {
        const line = document.createElement("div");
        line.className = "tg-hourline";
        line.style.top = hhCalc(h);
        col.appendChild(line);
      }
      // events
      const dayEvents = byDate[iso] || [];
      const items = dayEvents.map(function (e) {
        const s = Cal.date.parseTime(e.start);
        const en = e.pointInTime ? Math.min(24 * 60, s + 30) : Cal.date.parseTime(e.end);
        return { ev: e, startMin: s, endMin: en };
      });
      const info = layoutOverlaps(items);
      items.forEach(function (it) {
        const colIdx = info.itemCol.get(it);
        const total = info.itemTotalCols.get(it) || 1;
        const isPoint = it.ev.pointInTime === true;
        const ev = document.createElement("div");
        ev.className = "tg-event" + (isPoint ? " tg-event-point" : "") + (it.ev.completed === true ? " ev-completed" : "");
        ev.style.background = catColor(it.ev.categoryId) + (isPoint ? "1c" : "24");
        ev.style.borderLeftColor = catColor(it.ev.categoryId);
        ev.style.top = hhCalc(it.startMin / 60);
        const durMin = it.endMin - it.startMin;
        const durHours = durMin / 60;
        const hPx = durHours * hh;
        ev.style.height = isPoint
          ? "24px"
          : ((durMin <= 15 && hPx < 20) ? "20px" : ("max(20px, " + hhCalc(durHours) + ")"));
        ev.style.left = "calc(" + (colIdx / total * 100) + "% + 1px)";
        ev.style.width = "calc(" + (100 / total) + "% - 3px)";
        const titleRow = document.createElement("div");
        titleRow.className = "tg-event-title";
        if (it.ev.taskId || isPoint) {
          titleRow.appendChild(createEventCheckBtn(it.ev, state));
        }
        if (isPoint) {
          const pTime = document.createElement("span");
          pTime.className = "tg-event-time tg-point-time";
          pTime.textContent = it.ev.start;
          titleRow.appendChild(pTime);
          titleRow.appendChild(document.createTextNode((it.ev.recurrence ? "↻ " : "") + it.ev.title));
          ev.appendChild(titleRow);
          ev.setAttribute("title", it.ev.start + " · Nhắc hẹn · " + it.ev.title);
        } else {
          titleRow.appendChild(document.createTextNode((it.ev.recurrence ? "↻ " : "") + it.ev.title));
          ev.appendChild(titleRow);
          if (hPx < 30) {
            ev.classList.add("tg-event-short");
            ev.setAttribute("title", it.ev.start + " \u2013 " + it.ev.end + " \u00b7 " + it.ev.title);
          } else {
            const time = document.createElement("div"); time.className = "tg-event-time"; time.textContent = it.ev.start + " \u2013 " + it.ev.end;
            ev.appendChild(time);
          }
          const resizeHandle = document.createElement("div");
          resizeHandle.className = "tg-resize-handle";
          ev.appendChild(resizeHandle);
        }
        const occDate = (it.ev.isOccurrence === true || it.ev.occDate) ? (it.ev.occDate || it.ev.date) : null;
        ev.setAttribute("role", "button");
        ev.setAttribute("tabindex", "0");
        ev.setAttribute("aria-label", eventAriaLabel(it.ev, occDate));
        ev.dataset.eventId = it.ev.masterId || it.ev.id;
        ev.dataset.start = it.ev.start;
        ev.dataset.end = it.ev.end;
        if (occDate) ev.dataset.occDate = occDate;
        col.appendChild(ev);
      });
      renderAiGhostsForDay(col, iso);
      grid.appendChild(col);
    });

    body.appendChild(grid);

    // current time line - append inside today's day column
    const now = new Date();
    const todayIso = Cal.date.toISODate(now);
    const idxToday = dates.findIndex(function (d) { return Cal.date.toISODate(d) === todayIso; });
    if (idxToday !== -1) {
      const dayCols = body.querySelectorAll(".tg-daycol");
      const todayCol = dayCols[idxToday];
      if (todayCol) {
        const line = document.createElement("div");
        line.className = "tg-nowline";
        const mins = now.getHours() * 60 + now.getMinutes();
        line.style.top = hhCalc(mins / 60);
        line.style.left = "0";
        line.style.right = "0";
        const badge = document.createElement("span");
        badge.className = "tg-nowline-label";
        badge.textContent = Cal.date.minutesToHHmm(mins);
        line.appendChild(badge);
        todayCol.appendChild(line);
      }
    }

    wrap.appendChild(body);
    container.appendChild(wrap);
    activeCatMap = null;
  }

  function renderAgenda(container, state, events) {
    container.innerHTML = "";
    activeCatMap = buildCatMap();
    const hidden = state.hiddenCategories || [];
    const visibleEvents = events.filter(function (e) { return hidden.indexOf(e.categoryId) === -1; });
    const wrap = document.createElement("div");
    wrap.className = "agenda-view";
    renderEmptyHint(wrap, state, visibleEvents);
    if (visibleEvents.length === 0) {
      container.appendChild(wrap);
      activeCatMap = null;
      return;
    }
    const byDate = groupEventsByDate(visibleEvents);
    const sortedDates = Object.keys(byDate).sort();
    const todayIso = Cal.date.toISODate(new Date());

    sortedDates.forEach(function (iso) {
      const d = Cal.date.parseISODate(iso);
      const group = document.createElement("div");
      group.className = "agenda-day" + (iso === todayIso ? " today" : "");
      const head = document.createElement("div");
      head.className = "agenda-day-head";
      const label = (iso === todayIso ? "Hôm nay · " : "") + formatDateVN(d);
      head.textContent = label;
      group.appendChild(head);

      const list = document.createElement("div");
      list.className = "agenda-list";
      byDate[iso].forEach(function (e) {
        const item = document.createElement("div");
        item.className = "agenda-item" + (e.pointInTime ? " agenda-item-point" : "") + (e.completed === true ? " ev-completed" : "");
        item.setAttribute("role", "button");
        item.setAttribute("tabindex", "0");
        const occDate = (e.isOccurrence === true || e.occDate) ? (e.occDate || e.date) : null;
        item.dataset.eventId = e.masterId || e.id;
        if (occDate) item.dataset.occDate = occDate;
        item.setAttribute("aria-label", eventAriaLabel(e, occDate));

        const dot = document.createElement("span");
        dot.className = "agenda-dot";
        dot.style.background = catColor(e.categoryId);

        const time = document.createElement("span");
        time.className = "agenda-time";
        time.textContent = e.allDay ? "Cả ngày" : (e.pointInTime ? (e.start + " · Nhắc hẹn") : (e.start + " – " + e.end));

        const main = document.createElement("div");
        main.className = "agenda-main";
        const title = document.createElement("div");
        title.className = "agenda-title";
        title.textContent = (e.recurrence ? "↻ " : "") + e.title;
        main.appendChild(title);
        if (e.description) {
          const desc = document.createElement("div");
          desc.className = "agenda-desc";
          desc.textContent = e.description;
          main.appendChild(desc);
        }

        const badge = document.createElement("span");
        badge.className = "agenda-cat";
        badge.textContent = catName(e.categoryId);
        badge.style.color = catColor(e.categoryId);

        if (e.taskId || e.pointInTime) item.appendChild(createEventCheckBtn(e, state));
        item.appendChild(dot);
        item.appendChild(time);
        item.appendChild(main);
        item.appendChild(badge);
        list.appendChild(item);
      });
      group.appendChild(list);
      wrap.appendChild(group);
    });
    container.appendChild(wrap);
    activeCatMap = null;
  }

  function renderSearchResults(container, query, events) {
    container.innerHTML = "";
    activeCatMap = buildCatMap();
    const wrap = document.createElement("div");
    wrap.className = "agenda-view search-results";
    const bar = document.createElement("div");
    bar.className = "search-results-bar";
    bar.textContent = "Kết quả tìm kiếm cho “" + query + "”: " + events.length + " sự kiện";
    wrap.appendChild(bar);
    if (events.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state-bar";
      empty.textContent = "Không tìm thấy sự kiện nào khớp với từ khóa của bạn.";
      wrap.appendChild(empty);
      container.appendChild(wrap);
      activeCatMap = null;
      return;
    }
    const list = document.createElement("div");
    list.className = "agenda-list";
    events.forEach(function (e) {
      const item = document.createElement("div");
      item.className = "agenda-item" + (e.completed === true ? " ev-completed" : "");
      item.setAttribute("role", "button");
      item.setAttribute("tabindex", "0");
      const occDate = (e.isOccurrence === true || e.occDate) ? (e.occDate || e.date) : null;
      item.dataset.eventId = e.masterId || e.id;
      if (occDate) item.dataset.occDate = occDate;
      const dot = document.createElement("span");
      dot.className = "agenda-dot";
      dot.style.background = catColor(e.categoryId);
      const time = document.createElement("span");
      time.className = "agenda-time";
      const d = Cal.date.parseISODate(e.date);
      const dateStr = d ? FMT_DATE_SHORT.format(d) : e.date;
      time.textContent = dateStr + " · " + (e.allDay ? "Cả ngày" : (e.pointInTime ? (e.start + " · Nhắc hẹn") : (e.start + " – " + e.end)));
      const main = document.createElement("div");
      main.className = "agenda-main";
      const title = document.createElement("div");
      title.className = "agenda-title";
      title.textContent = (e.recurrence ? "↻ " : "") + e.title;
      main.appendChild(title);
      if (e.description) {
        const desc = document.createElement("div");
        desc.className = "agenda-desc";
        desc.textContent = e.description;
        main.appendChild(desc);
      }
      const badge = document.createElement("span");
      badge.className = "agenda-cat";
      badge.textContent = catName(e.categoryId);
      badge.style.color = catColor(e.categoryId);
      if (e.taskId || e.pointInTime) item.appendChild(createEventCheckBtn(e));
      item.appendChild(dot);
      item.appendChild(time);
      item.appendChild(main);
      item.appendChild(badge);
      list.appendChild(item);
    });
    wrap.appendChild(list);
    container.appendChild(wrap);
    activeCatMap = null;
  }

  function renderWeek(container, state, events) { renderTimeGrid(container, state, events, "week"); }
  function renderThreeDay(container, state, events) { renderTimeGrid(container, state, events, "3day"); }
  function renderDay(container, state, events) { renderTimeGrid(container, state, events, "day"); }

  Cal.views = {
    renderMonth: renderMonth,
    renderWeek: renderWeek,
    renderThreeDay: renderThreeDay,
    renderDay: renderDay,
    renderAgenda: renderAgenda,
    renderSearchResults: renderSearchResults,
    renderMiniCal: renderMiniCal,
    layoutOverlaps: layoutOverlaps,
    getHourHeight: getHourHeight,
    setHourHeight: setHourHeight,
    applyHourHeight: applyHourHeight,
    setHooks: setHooks,
    setAiPreview: setAiPreview,
    getAiPreview: getAiPreview
  };
  Object.defineProperty(Cal.views, "HOUR_HEIGHT", {
    enumerable: true,
    get: getHourHeight
  });
})();
