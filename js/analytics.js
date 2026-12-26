(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const WEEKDAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  const MONTH_LABELS = ["Th1", "Th2", "Th3", "Th4", "Th5", "Th6", "Th7", "Th8", "Th9", "Th10", "Th11", "Th12"];

  function clearEl(el) {
    if (!el) return;
    el.textContent = "";
    if (el.firstChild !== undefined && typeof el.removeChild === "function") {
      while (el.firstChild) el.removeChild(el.firstChild);
    } else if (Array.isArray(el.children) && typeof el.removeChild === "function") {
      while (el.children.length > 0) el.removeChild(el.children[0]);
    }
  }

  function setCssVar(el, prop, val) {
    if (el && el.style && typeof el.style.setProperty === "function") {
      el.style.setProperty(prop, val);
    } else if (el && el.style) {
      el.style[prop] = val;
    }
  }

  function formatDateVN(iso) {
    if (typeof iso !== "string") return "";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    return parts[2] + "/" + parts[1] + "/" + parts[0];
  }

  function formatMinutesCompact(mins) {
    const m = Math.max(0, Math.round(mins || 0));
    const h = Math.floor(m / 60);
    const rem = m % 60;
    if (h === 0) return rem + " phút";
    if (rem === 0) return h + " giờ";
    return h + " giờ " + rem + " phút";
  }

  function scoreToLevel(score) {
    if (score <= 0) return 0;
    if (score <= 2) return 1;
    if (score <= 5) return 2;
    if (score <= 9) return 3;
    return 4;
  }

  function computeYearHeatmapData(year, events, habits, habitLogs, focusMinutesByDate, todayISO) {
    const y = Number.isInteger(year) ? year : new Date().getFullYear();
    const startD = new Date(y, 0, 1);
    const endD = new Date(y, 11, 31);
    const startISO = Cal.date.toISODate(startD);
    const endISO = Cal.date.toISODate(endD);

    const eventCountByDate = {};
    const canExpand = !!(Cal.store && typeof Cal.store.expandEventInRange === "function");
    (Array.isArray(events) ? events : []).forEach(function (ev) {
      if (!ev || typeof ev !== "object") return;
      if (ev.isOccurrence || ev.isMultiDaySegment) {
        if (typeof ev.date === "string" && ev.date >= startISO && ev.date <= endISO) {
          eventCountByDate[ev.date] = (eventCountByDate[ev.date] || 0) + 1;
        }
        return;
      }
      if (canExpand) {
        const expanded = Cal.store.expandEventInRange(ev, startISO, endISO);
        for (let i = 0; i < expanded.length; i++) {
          const d = expanded[i].date;
          eventCountByDate[d] = (eventCountByDate[d] || 0) + 1;
        }
      } else if (typeof ev.date === "string" && ev.date >= startISO && ev.date <= endISO) {
        eventCountByDate[ev.date] = (eventCountByDate[ev.date] || 0) + 1;
      }
    });

    let validHabitIds = null;
    if (Array.isArray(habits) && habits.length > 0) {
      validHabitIds = {};
      habits.forEach(function (h) {
        if (h && typeof h.id === "string") validHabitIds[h.id] = true;
      });
    }

    const logs = (habitLogs && typeof habitLogs === "object") ? habitLogs : {};
    const focusMap = (focusMinutesByDate && typeof focusMinutesByDate === "object") ? focusMinutesByDate : {};

    const totalDays = Cal.date.daysBetween(startD, endD) + 1;
    const out = [];
    for (let i = 0; i < totalDays; i++) {
      const cur = Cal.date.addDays(startD, i);
      const iso = Cal.date.toISODate(cur);
      const eventCount = eventCountByDate[iso] || 0;

      let habitCount = 0;
      const dayLogs = logs[iso];
      if (Array.isArray(dayLogs) && dayLogs.length > 0) {
        const seen = {};
        for (let j = 0; j < dayLogs.length; j++) {
          const hid = dayLogs[j];
          if (typeof hid === "string" && !seen[hid] && (!validHabitIds || validHabitIds[hid])) {
            seen[hid] = true;
            habitCount++;
          }
        }
      }

      const rawFocus = focusMap[iso];
      const focusMinutes = (typeof rawFocus === "number" && isFinite(rawFocus) && rawFocus > 0)
        ? Math.round(rawFocus)
        : 0;

      const score = eventCount * 2 + habitCount * 2 + Math.floor(focusMinutes / 25);
      const level = scoreToLevel(score);

      out.push({
        iso: iso,
        eventCount: eventCount,
        habitCount: habitCount,
        focusMinutes: focusMinutes,
        score: score,
        level: level
      });
    }
    return out;
  }

  function eventDurationMinutes(ev) {
    if (!ev || typeof ev !== "object") return 0;
    const startMin = Cal.date.parseTime(ev.start);
    const endMin = Cal.date.parseTime(ev.end);

    if (ev.isMultiDaySegment) {
      if (ev.allDay === true) return 480;
      if (startMin !== null && endMin !== null) {
        return Math.max(0, endMin - startMin);
      }
      return 0;
    }

    if (ev.endDate && ev.endDate > ev.date) {
      const sD = Cal.date.parseISODate(ev.date);
      const eD = Cal.date.parseISODate(ev.endDate);
      if (sD && eD) {
        const spanDays = Cal.date.daysBetween(sD, eD);
        if (ev.allDay === true) {
          return (spanDays + 1) * 480;
        }
        if (startMin !== null && endMin !== null) {
          const firstDay = 24 * 60 - startMin;
          const middleDays = Math.max(0, spanDays - 1) * 480;
          const lastDay = endMin;
          return Math.max(0, firstDay + middleDays + lastDay);
        }
      }
    }

    if (ev.allDay === true) return 480;
    if (startMin === null || endMin === null) return 0;
    if (endMin > startMin) return endMin - startMin;
    if (endMin < startMin) return (24 * 60 - startMin) + endMin;
    return 0;
  }

  function computeCategoryBreakdown(events, categories, hiddenCategories) {
    const cats = Array.isArray(categories)
      ? categories
      : (Cal.store && typeof Cal.store.getCategories === "function" ? Cal.store.getCategories() : []);
    const hiddenMap = {};
    (Array.isArray(hiddenCategories) ? hiddenCategories : []).forEach(function (id) {
      hiddenMap[id] = true;
    });

    const catById = {};
    const minutesByCat = {};
    cats.forEach(function (c) {
      if (!c || !c.id || hiddenMap[c.id]) return;
      catById[c.id] = c;
      minutesByCat[c.id] = 0;
    });

    (Array.isArray(events) ? events : []).forEach(function (ev) {
      if (!ev || typeof ev !== "object") return;
      if (hiddenMap[ev.categoryId] || !catById[ev.categoryId]) return;
      const mins = eventDurationMinutes(ev);
      if (mins > 0) {
        minutesByCat[ev.categoryId] += mins;
      }
    });

    let totalMinutes = 0;
    Object.keys(minutesByCat).forEach(function (id) {
      totalMinutes += minutesByCat[id];
    });

    const out = [];
    Object.keys(minutesByCat).forEach(function (id) {
      const mins = minutesByCat[id];
      if (mins <= 0) return;
      const c = catById[id];
      out.push({
        id: c.id,
        name: c.name,
        color: c.color,
        minutes: mins,
        percent: totalMinutes > 0 ? Math.round((mins / totalMinutes) * 100) : 0
      });
    });

    out.sort(function (a, b) {
      if (b.minutes !== a.minutes) return b.minutes - a.minutes;
      return a.name.localeCompare(b.name);
    });

    return out;
  }

  function appendIcon(el, name, fallback, opts) {
    if (Cal.icons && typeof Cal.icons.svg === "function") {
      const node = Cal.icons.svg(name, opts || { size: 14 });
      if (node) {
        el.appendChild(node);
        return;
      }
    }
    if (fallback) {
      el.appendChild(document.createTextNode(fallback));
    }
  }

  function render(container, state) {
    const el = container || (typeof document !== "undefined" ? document.getElementById("view-container") : null);
    if (!el) return;
    clearEl(el);

    const st = state && typeof state === "object" ? state : {};
    const currentDate = st.currentDate instanceof Date ? st.currentDate : new Date();
    const year = currentDate.getFullYear();
    const hiddenCategories = Array.isArray(st.hiddenCategories) ? st.hiddenCategories : [];
    const hiddenMap = {};
    hiddenCategories.forEach(function (id) { hiddenMap[id] = true; });

    const todayISO = Cal.date.toISODate(new Date());
    const startISO = year + "-01-01";
    const endISO = year + "-12-31";

    const expandedEvents = Cal.store && typeof Cal.store.eventsInRange === "function"
      ? Cal.store.eventsInRange(startISO, endISO)
      : [];
    const visibleEvents = expandedEvents.filter(function (ev) { return !hiddenMap[ev.categoryId]; });

    const habits = Cal.store && typeof Cal.store.getHabits === "function" ? Cal.store.getHabits() : [];
    const habitLogs = Cal.store && typeof Cal.store.getHabitLogs === "function" ? Cal.store.getHabitLogs() : {};
    const focusMinutesByDate = Cal.store && typeof Cal.store.getFocusMinutesByDate === "function"
      ? Cal.store.getFocusMinutesByDate()
      : {};
    const categories = Cal.store && typeof Cal.store.getCategories === "function" ? Cal.store.getCategories() : [];

    const heatmapDays = computeYearHeatmapData(year, visibleEvents, habits, habitLogs, focusMinutesByDate, todayISO);
    const breakdown = computeCategoryBreakdown(expandedEvents, categories, hiddenCategories);

    let totalFocusMinutes = 0;
    let totalEvents = 0;
    let activeDays = 0;
    let totalHabits = 0;
    heatmapDays.forEach(function (d) {
      totalFocusMinutes += d.focusMinutes;
      totalEvents += d.eventCount;
      totalHabits += d.habitCount;
      if (d.score > 0) activeDays++;
    });

    const view = document.createElement("div");
    view.className = "analytics-view";

    // KPI strip
    const kpis = document.createElement("div");
    kpis.className = "analytics-kpis";

    const focusHoursVal = totalFocusMinutes < 60
      ? (totalFocusMinutes + " phút")
      : ((Math.round((totalFocusMinutes / 60) * 10) / 10) + " giờ");

    const kpiDefs = [
      { label: "Tổng giờ tập trung", value: focusHoursVal, icon: "clock" },
      { label: "Tổng sự kiện trong năm", value: String(totalEvents), icon: "calendar" },
      { label: "Ngày có hoạt động", value: activeDays + " / " + heatmapDays.length, icon: "chart" },
      { label: "Tổng lượt thói quen", value: String(totalHabits), icon: "flame" }
    ];

    kpiDefs.forEach(function (k) {
      const card = document.createElement("div");
      card.className = "analytics-kpi-card";

      const head = document.createElement("div");
      head.className = "analytics-kpi-head";
      appendIcon(head, k.icon, "", { size: 14 });
      const lbl = document.createElement("span");
      lbl.className = "analytics-kpi-label";
      lbl.textContent = k.label;
      head.appendChild(lbl);

      const val = document.createElement("div");
      val.className = "analytics-kpi-value";
      val.textContent = k.value;

      card.appendChild(head);
      card.appendChild(val);
      kpis.appendChild(card);
    });
    view.appendChild(kpis);

    // Heatmap card
    const heatmapCard = document.createElement("section");
    heatmapCard.className = "heatmap-card";
    heatmapCard.setAttribute("aria-label", "Biểu đồ nhiệt hoạt động năm " + year);

    const hmHeader = document.createElement("div");
    hmHeader.className = "heatmap-header";

    const hmTitle = document.createElement("h2");
    hmTitle.className = "heatmap-title";
    hmTitle.textContent = "Hoạt động năm " + year;

    const legend = document.createElement("div");
    legend.className = "heatmap-legend";
    const lessLbl = document.createElement("span");
    lessLbl.textContent = "Ít";
    legend.appendChild(lessLbl);
    for (let lv = 0; lv <= 4; lv++) {
      const box = document.createElement("span");
      box.className = "heatmap-legend-cell";
      box.dataset.level = String(lv);
      box.setAttribute("aria-hidden", "true");
      legend.appendChild(box);
    }
    const moreLbl = document.createElement("span");
    moreLbl.textContent = "Nhiều";
    legend.appendChild(moreLbl);

    hmHeader.appendChild(hmTitle);
    hmHeader.appendChild(legend);
    heatmapCard.appendChild(hmHeader);

    const jan1 = new Date(year, 0, 1);
    const monOffset = (jan1.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
    const totalCols = Math.max(53, Math.ceil((monOffset + heatmapDays.length) / 7));

    // Month labels row aligned by week column
    const monthRow = document.createElement("div");
    monthRow.className = "heatmap-months";
    setCssVar(monthRow, "--hm-cols", String(totalCols));

    const monthStartCols = {};
    for (let m = 0; m < 12; m++) {
      const firstOfMonth = new Date(year, m, 1);
      const dayIndex = Cal.date.daysBetween(jan1, firstOfMonth);
      const colIdx = Math.floor((monOffset + dayIndex) / 7);
      if (monthStartCols[colIdx] === undefined) {
        monthStartCols[colIdx] = MONTH_LABELS[m];
      }
    }
    for (let col = 0; col < totalCols; col++) {
      const mCell = document.createElement("span");
      mCell.className = "heatmap-month-label";
      mCell.textContent = monthStartCols[col] || "";
      monthRow.appendChild(mCell);
    }
    heatmapCard.appendChild(monthRow);

    const hmBody = document.createElement("div");
    hmBody.className = "heatmap-body";

    const weekdaysCol = document.createElement("div");
    weekdaysCol.className = "heatmap-weekdays";
    WEEKDAY_LABELS.forEach(function (w, idx) {
      const wEl = document.createElement("span");
      wEl.className = "heatmap-weekday-label";
      wEl.textContent = (idx % 2 === 0) ? w : "";
      weekdaysCol.appendChild(wEl);
    });
    hmBody.appendChild(weekdaysCol);

    const grid = document.createElement("div");
    grid.className = "heatmap-grid";
    setCssVar(grid, "--hm-cols", String(totalCols));

    for (let pad = 0; pad < monOffset; pad++) {
      const emptyBefore = document.createElement("span");
      emptyBefore.className = "heatmap-cell heatmap-pad";
      emptyBefore.setAttribute("aria-hidden", "true");
      grid.appendChild(emptyBefore);
    }

    heatmapDays.forEach(function (d) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "heatmap-cell";
      cell.dataset.level = String(d.level);
      cell.dataset.iso = d.iso;
      cell.dataset.events = String(d.eventCount);
      cell.dataset.habits = String(d.habitCount);
      cell.dataset.focus = String(d.focusMinutes);
      cell.dataset.score = String(d.score);

      const summary = formatDateVN(d.iso) + ": " +
        d.eventCount + " sự kiện, " +
        d.habitCount + " thói quen, " +
        d.focusMinutes + " phút tập trung";
      cell.title = summary;
      cell.setAttribute("aria-label", summary);
      grid.appendChild(cell);
    });

    const trailing = totalCols * 7 - (monOffset + heatmapDays.length);
    for (let padAfter = 0; padAfter < trailing; padAfter++) {
      const emptyAfter = document.createElement("span");
      emptyAfter.className = "heatmap-cell heatmap-pad";
      emptyAfter.setAttribute("aria-hidden", "true");
      grid.appendChild(emptyAfter);
    }

    hmBody.appendChild(grid);
    heatmapCard.appendChild(hmBody);

    const hoverDetail = document.createElement("div");
    hoverDetail.id = "analytics-hover-detail";
    hoverDetail.className = "analytics-hover-detail";
    hoverDetail.setAttribute("aria-live", "polite");
    hoverDetail.textContent = "Di chuột hoặc chọn một ô ngày để xem chi tiết";
    heatmapCard.appendChild(hoverDetail);

    function showCellDetail(target) {
      if (!target || !target.dataset || !target.dataset.iso) return;
      hoverDetail.textContent = formatDateVN(target.dataset.iso) +
        " — " + target.dataset.events + " sự kiện · " +
        target.dataset.habits + " thói quen · " +
        target.dataset.focus + " phút tập trung (điểm " + target.dataset.score + ")";
    }

    grid.addEventListener("mouseover", function (e) {
      const cell = e.target && typeof e.target.closest === "function"
        ? e.target.closest(".heatmap-cell[data-iso]")
        : (e.target && e.target.dataset && e.target.dataset.iso ? e.target : null);
      if (cell) showCellDetail(cell);
    });

    grid.addEventListener("focusin", function (e) {
      const cell = e.target && typeof e.target.closest === "function"
        ? e.target.closest(".heatmap-cell[data-iso]")
        : (e.target && e.target.dataset && e.target.dataset.iso ? e.target : null);
      if (cell) showCellDetail(cell);
    });

    view.appendChild(heatmapCard);

    // Category breakdown card
    const catCard = document.createElement("section");
    catCard.className = "category-stats-card";
    catCard.setAttribute("aria-label", "Phân bổ theo danh mục");

    const catTitle = document.createElement("h2");
    catTitle.className = "category-stats-title";
    catTitle.textContent = "Phân bổ thời gian theo danh mục (" + year + ")";
    catCard.appendChild(catTitle);

    if (breakdown.length === 0) {
      const empty = document.createElement("div");
      empty.className = "analytics-empty";
      empty.textContent = "Chưa có dữ liệu sự kiện trong năm " + year;
      catCard.appendChild(empty);
    } else {
      const list = document.createElement("div");
      list.className = "category-stats-list";

      breakdown.forEach(function (item) {
        const row = document.createElement("div");
        row.className = "cat-stat-row";
        row.dataset.categoryId = item.id;

        const rowHead = document.createElement("div");
        rowHead.className = "cat-stat-header";

        const left = document.createElement("div");
        left.className = "cat-stat-name-wrap";

        const dot = document.createElement("span");
        dot.className = "cat-stat-dot";
        dot.style.backgroundColor = item.color;
        dot.setAttribute("aria-hidden", "true");

        const nameEl = document.createElement("span");
        nameEl.className = "cat-stat-name";
        nameEl.textContent = item.name;

        left.appendChild(dot);
        left.appendChild(nameEl);

        const right = document.createElement("div");
        right.className = "cat-stat-meta";
        right.textContent = formatMinutesCompact(item.minutes) + " (" + item.percent + "%)";

        rowHead.appendChild(left);
        rowHead.appendChild(right);

        const track = document.createElement("div");
        track.className = "cat-stat-track";

        const bar = document.createElement("div");
        bar.className = "cat-stat-bar";
        bar.style.width = item.percent + "%";
        bar.style.backgroundColor = item.color;
        track.appendChild(bar);

        row.appendChild(rowHead);
        row.appendChild(track);
        list.appendChild(row);
      });

      catCard.appendChild(list);
    }

    view.appendChild(catCard);
    el.appendChild(view);
  }

  Cal.analytics = {
    render: render,
    computeYearHeatmapData: computeYearHeatmapData,
    computeCategoryBreakdown: computeCategoryBreakdown
  };
})();
