(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  let bannerEl = null;
  let activeTodayISO = null;
  let defaultTodayISO = null;
  let dismissedDate = null;
  let keydownBound = false;

  function resolveTodayISO(todayISO) {
    if (typeof todayISO === "string" && Cal.date && Cal.date.parseISODate(todayISO)) {
      return todayISO;
    }
    if (typeof defaultTodayISO === "string" && Cal.date && Cal.date.parseISODate(defaultTodayISO)) {
      return defaultTodayISO;
    }
    return Cal.date.toISODate(new Date());
  }

  function shiftISO(iso, days) {
    const d = Cal.date.parseISODate(iso);
    return d ? Cal.date.toISODate(Cal.date.addDays(d, days)) : iso;
  }

  function isDismissedFor(todayISO) {
    if (dismissedDate === todayISO) return true;
    if (Cal.store && typeof Cal.store.getSettings === "function") {
      const s = Cal.store.getSettings();
      if (s && s.rolloverDismissedDate === todayISO) return true;
    }
    return false;
  }

  function hasOpenOverlay() {
    if (typeof document === "undefined" || typeof document.querySelector !== "function") return false;
    const selectors = ["#modal-root", "#cmdk-overlay", "#focus-overlay"];
    for (let i = 0; i < selectors.length; i++) {
      const el = document.querySelector(selectors[i]);
      if (el && !el.classList.contains("hidden") && el.hidden !== true) return true;
    }
    return false;
  }

  function onDocumentKeydown(e) {
    if (!bannerEl || !e || e.key !== "Escape" || e.defaultPrevented) return;
    if (hasOpenOverlay()) return;
    if (typeof e.preventDefault === "function") e.preventDefault();
    dismiss(activeTodayISO);
  }

  function detachKeydown() {
    if (!keydownBound) return;
    document.removeEventListener("keydown", onDocumentKeydown);
    keydownBound = false;
  }

  function closeBanner() {
    detachKeydown();
    if (bannerEl) {
      if (typeof bannerEl.removeAttribute === "function") bannerEl.removeAttribute("id");
      if (typeof bannerEl.remove === "function") bannerEl.remove();
      else if (bannerEl.parentNode) bannerEl.parentNode.removeChild(bannerEl);
      bannerEl = null;
    }
    activeTodayISO = null;
  }

  function findUnfinishedTasks(todayISO) {
    if (!Cal.store || !Cal.date) return [];
    const today = resolveTodayISO(todayISO);
    const todayDate = Cal.date.parseISODate(today);
    if (!todayDate) return [];
    const yesterdayISO = Cal.date.toISODate(Cal.date.addDays(todayDate, -1));

    const tasks = typeof Cal.store.getTasks === "function" ? Cal.store.getTasks() : [];
    const events = typeof Cal.store.allEvents === "function" ? Cal.store.allEvents() : [];
    const eventsById = Object.create(null);
    for (let i = 0; i < events.length; i++) {
      eventsById[events[i].id] = events[i];
    }

    const items = [];
    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      if (!task || task.completed === true || !task.scheduledEventId) continue;
      const ev = eventsById[task.scheduledEventId];
      if (!ev || ev.recurrence || ev.completed === true) continue;
      const endISO = (ev.endDate && ev.endDate > ev.date) ? ev.endDate : ev.date;
      if (endISO >= today) continue;
      items.push({
        task: task,
        event: ev,
        isYesterday: ev.date === yesterdayISO && endISO === yesterdayISO
      });
    }

    items.sort(function (a, b) {
      if (a.event.date !== b.event.date) return a.event.date < b.event.date ? -1 : 1;
      return String(a.event.start || "").localeCompare(String(b.event.start || ""));
    });
    return items;
  }

  function resolveMountTarget() {
    const main = typeof document.querySelector === "function" ? document.querySelector("#main") : null;
    const vc = typeof document.querySelector === "function" ? document.querySelector("#view-container") : null;
    if (main && vc && vc.parentNode === main) {
      return { parent: main, before: vc };
    }
    if (vc && vc.parentNode) {
      return { parent: vc.parentNode, before: vc };
    }
    if (main) {
      return { parent: main, before: main.firstChild || null };
    }
    return { parent: document.body, before: document.body ? document.body.firstChild : null };
  }

  function buildLabel(items) {
    const allYesterday = items.every(function (item) { return item.isYesterday; });
    return items.length + (allYesterday ? " việc hôm qua chưa xong" : " việc dở dang chưa xong");
  }

  function renderBanner(items, today) {
    closeBanner();
    const target = resolveMountTarget();
    if (!target.parent) return false;

    const banner = document.createElement("div");
    banner.id = "rollover-banner";
    banner.className = "rollover-banner";
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", "Dời việc dở dang");

    banner.style.display = "flex";
    banner.style.alignItems = "center";
    banner.style.justifyContent = "space-between";
    banner.style.flexWrap = "wrap";
    banner.style.gap = "8px";
    banner.style.padding = "6px 12px";
    banner.style.margin = "8px 10px 0 10px";
    banner.style.background = "var(--glass-item)";
    banner.style.border = "1px solid var(--border-strong)";
    banner.style.borderRadius = "var(--radius)";
    banner.style.boxShadow = "var(--glass-sheen)";
    banner.style.color = "var(--text)";
    banner.style.fontSize = "13px";
    banner.style.lineHeight = "1.35";
    banner.style.maxHeight = "72px";
    banner.style.overflow = "hidden";
    banner.style.flexShrink = "0";

    const info = document.createElement("div");
    info.className = "rollover-info";
    info.style.display = "flex";
    info.style.alignItems = "center";
    info.style.gap = "8px";
    info.style.minWidth = "0";

    if (Cal.icons && typeof Cal.icons.svg === "function") {
      const iconName = (typeof Cal.icons.has === "function" && Cal.icons.has("clock")) ? "clock" : "spark";
      if (typeof Cal.icons.has !== "function" || Cal.icons.has(iconName)) {
        const iconNode = Cal.icons.svg(iconName, { size: 14, className: "rollover-icon" });
        if (iconNode) info.appendChild(iconNode);
      }
    }

    const text = document.createElement("span");
    text.className = "rollover-text";
    text.textContent = buildLabel(items);
    text.style.fontWeight = "500";
    text.style.whiteSpace = "nowrap";
    text.style.overflow = "hidden";
    text.style.textOverflow = "ellipsis";
    info.appendChild(text);

    const actions = document.createElement("div");
    actions.className = "rollover-actions";
    actions.style.display = "flex";
    actions.style.alignItems = "center";
    actions.style.gap = "6px";
    actions.style.flexShrink = "0";

    const moveBtn = document.createElement("button");
    moveBtn.type = "button";
    moveBtn.className = "btn btn-primary btn-xs";
    moveBtn.setAttribute("data-rollover-action", "move");
    moveBtn.textContent = "Dời sang hôm nay";
    moveBtn.addEventListener("click", function () {
      moveToToday(today);
    });

    const keepBtn = document.createElement("button");
    keepBtn.type = "button";
    keepBtn.className = "btn btn-xs";
    keepBtn.setAttribute("data-rollover-action", "keep");
    keepBtn.textContent = "Để lại";
    keepBtn.addEventListener("click", function () {
      dismiss(today);
    });

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "btn btn-xs";
    dismissBtn.setAttribute("data-rollover-action", "dismiss");
    dismissBtn.textContent = "Bỏ";
    dismissBtn.addEventListener("click", function () {
      dismiss(today);
    });

    actions.appendChild(moveBtn);
    actions.appendChild(keepBtn);
    actions.appendChild(dismissBtn);

    banner.appendChild(info);
    banner.appendChild(actions);

    if (target.before && typeof target.parent.insertBefore === "function") {
      target.parent.insertBefore(banner, target.before);
    } else {
      target.parent.appendChild(banner);
    }

    bannerEl = banner;
    activeTodayISO = today;
    if (!keydownBound) {
      document.addEventListener("keydown", onDocumentKeydown);
      keydownBound = true;
    }
    return true;
  }

  function dismiss(todayISO) {
    const today = resolveTodayISO(todayISO || activeTodayISO);
    dismissedDate = today;
    if (Cal.store && typeof Cal.store.getSettings === "function" && typeof Cal.store.setSettings === "function") {
      const s = Cal.store.getSettings();
      if (s && Object.prototype.hasOwnProperty.call(s, "rolloverDismissedDate") && s.rolloverDismissedDate !== today) {
        Cal.store.setSettings({ rolloverDismissedDate: today });
      }
    }
    closeBanner();
    return true;
  }

  function moveToToday(todayISO) {
    const today = resolveTodayISO(todayISO || activeTodayISO);
    if (!Cal.store || (typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly())) {
      return { moved: 0, undo: null };
    }
    const items = findUnfinishedTasks(today);
    if (items.length === 0) {
      dismiss(today);
      return { moved: 0, undo: null };
    }
    const undo = typeof Cal.store.undoPoint === "function" ? Cal.store.undoPoint() : null;
    let moved = 0;
    const ok = Cal.store.batch(function () {
      for (let i = 0; i < items.length; i++) {
        const task = items[i].task;
        const ev = items[i].event;
        const opts = {
          date: today,
          start: ev.start,
          end: ev.end,
          allDay: ev.allDay === true,
          description: ev.description || ""
        };
        if (ev.endDate && ev.endDate > ev.date) {
          const startD = Cal.date.parseISODate(ev.date);
          const endD = Cal.date.parseISODate(ev.endDate);
          const spanDays = (startD && endD) ? Cal.date.daysBetween(startD, endD) : 0;
          if (spanDays > 0) opts.endDate = shiftISO(today, spanDays);
        }
        if (ev.reminderMin !== undefined && ev.reminderMin !== null) {
          opts.reminderMin = ev.reminderMin;
        }
        const res = Cal.store.scheduleTask(task.id, opts);
        if (res && res.event) {
          Cal.store.deleteEvent(ev.id);
          moved++;
        }
      }
      if (moved > 0 && typeof Cal.store.getSettings === "function" && typeof Cal.store.setSettings === "function") {
        const s = Cal.store.getSettings();
        if (s && Object.prototype.hasOwnProperty.call(s, "rolloverDismissedDate") && s.rolloverDismissedDate !== today) {
          Cal.store.setSettings({ rolloverDismissedDate: today });
        }
      }
      return moved > 0;
    });

    if (ok === null || moved === 0) {
      return { moved: 0, undo: null };
    }

    dismissedDate = today;
    closeBanner();

    if (Cal.toast && typeof Cal.toast.show === "function") {
      Cal.toast.show("Đã dời " + moved + " việc sang hôm nay", {
        type: "success",
        timeout: 12000,
        actionLabel: "Hoàn tác",
        onAction: function () {
          if (undo && undo()) {
            Cal.toast.show("Đã hoàn tác dời việc về giờ cũ", { type: "info" });
          }
        }
      });
    }
    return { moved: moved, undo: undo };
  }

  function check(todayISO) {
    const today = resolveTodayISO(todayISO);
    if (!Cal.store || (typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly())) {
      closeBanner();
      return false;
    }
    if (isDismissedFor(today)) {
      closeBanner();
      return false;
    }
    const items = findUnfinishedTasks(today);
    if (items.length === 0) {
      closeBanner();
      return false;
    }
    return renderBanner(items, today);
  }

  function init(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (typeof o.todayISO === "string" && Cal.date && Cal.date.parseISODate(o.todayISO)) {
      defaultTodayISO = o.todayISO;
    } else if (o.todayISO === null || o.todayISO === undefined) {
      defaultTodayISO = null;
    }
    return check(o.todayISO);
  }

  function isOpen() {
    return Boolean(bannerEl && bannerEl.parentNode);
  }

  function destroy() {
    closeBanner();
    dismissedDate = null;
    defaultTodayISO = null;
  }

  Cal.rollover = {
    init: init,
    check: check,
    moveToToday: moveToToday,
    dismiss: dismiss,
    isOpen: isOpen,
    findUnfinishedTasks: findUnfinishedTasks,
    destroy: destroy
  };
})();
