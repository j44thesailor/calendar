(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  let moduleHooks = {};
  let activeDragPayload = null;
  let suppressClickForTask = null;
  let selectedDuration = 60;
  let lastContainer = null;
  let lastCatSelectEl = null;
  let lastCatSelectSig = null;
  const expandedTaskIds = new Set();

  function toggleTaskExpanded(taskId, itemEl, bodyEl, fullTitle) {
    const next = !expandedTaskIds.has(taskId);
    if (next) expandedTaskIds.add(taskId);
    else expandedTaskIds.delete(taskId);
    if (itemEl && itemEl.classList) itemEl.classList.toggle("expanded", next);
    if (bodyEl) {
      bodyEl.setAttribute("aria-expanded", String(next));
      bodyEl.setAttribute("aria-label", (next ? "Thu gọn: " : "Xem đầy đủ: ") + fullTitle);
    }
    return next;
  }

  function hasClass(el, cls) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === "function" && el.classList.contains(cls)) return true;
    return typeof el.className === "string" && (" " + el.className + " ").indexOf(" " + cls + " ") !== -1;
  }

  function shouldSelfRender() {
    return !(moduleHooks && moduleHooks.deferRender);
  }

  function captureTaskFocus(el) {
    if (!el || typeof document === "undefined" || !document.activeElement || !el.contains(document.activeElement)) {
      return null;
    }
    const active = document.activeElement;
    const item = active.closest ? active.closest(".task-item") : null;
    if (!item) return null;
    const allItems = el.querySelectorAll(".task-item");
    let idx = -1;
    for (let i = 0; i < allItems.length; i++) {
      if (allItems[i] === item) { idx = i; break; }
    }
    let btnCls = ".task-check-btn";
    if (hasClass(active, "task-body")) btnCls = ".task-body";
    else if (hasClass(active, "task-schedule-btn")) btnCls = ".task-schedule-btn";
    else if (hasClass(active, "task-del-btn")) btnCls = ".task-del-btn";
    return { taskId: item.dataset && item.dataset.taskId, btnCls: btnCls, index: idx };
  }

  function restoreTaskFocus(el, focus) {
    if (!el || !focus) return;
    const items = el.querySelectorAll(".task-item");
    for (let i = 0; i < items.length; i++) {
      if (items[i].dataset && items[i].dataset.taskId === focus.taskId) {
        const btn = items[i].querySelector(focus.btnCls) || items[i].querySelector(".task-check-btn");
        if (btn && typeof btn.focus === "function") btn.focus();
        return;
      }
    }
    if (items.length > 0) {
      const fallback = items[Math.max(0, Math.min(focus.index, items.length - 1))];
      const btn = fallback.querySelector(".task-check-btn");
      if (btn && typeof btn.focus === "function") btn.focus();
    } else if (typeof document !== "undefined") {
      const inp = document.getElementById("task-quick-input");
      if (inp && typeof inp.focus === "function") inp.focus();
    }
  }

  function clearEl(el) {
    if (!el) return;
    el.textContent = "";
    if (el.firstChild !== undefined && typeof el.removeChild === "function") {
      while (el.firstChild) el.removeChild(el.firstChild);
    } else if (Array.isArray(el.children) && typeof el.removeChild === "function") {
      while (el.children.length > 0) el.removeChild(el.children[0]);
    }
  }

  function isReadOnly() {
    return !!(Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly());
  }

  function appendIcon(el, name, fallback, opts) {
    if (Cal.icons && typeof Cal.icons.svg === "function") {
      const node = Cal.icons.svg(name, opts || { size: 12 });
      if (node) {
        el.appendChild(node);
        return;
      }
    }
    if (fallback) {
      el.appendChild(document.createTextNode(fallback));
    }
  }

  function playSfx(name) {
    if (Cal.audio && typeof Cal.audio.playSfx === "function") {
      Cal.audio.playSfx(name);
    }
  }

  function showToast(msg, type) {
    if (Cal.toast && typeof Cal.toast.show === "function") {
      Cal.toast.show(msg, { type: type || "info" });
    }
  }

  function formatShortDate(iso) {
    if (typeof iso !== "string") return "";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    return parts[2] + "/" + parts[1];
  }

  function getActiveDragPayload() {
    return activeDragPayload ? Object.assign({}, activeDragPayload) : null;
  }

  function clearActiveDragPayload() {
    activeDragPayload = null;
  }

  function syncCategorySelect() {
    if (typeof document === "undefined") return;
    const sel = document.getElementById("task-category-select");
    if (!sel) return;
    const cats = Cal.store && typeof Cal.store.getCategories === "function" ? Cal.store.getCategories() : [];
    const sig = cats.map(function (c) { return c.id + "\u0000" + c.name; }).join("\u0001");
    if (sel === lastCatSelectEl && sig === lastCatSelectSig && sel.children && sel.children.length === cats.length) {
      if (!cats.some(function (c) { return c.id === sel.value; }) && cats.some(function (c) { return c.id === "personal"; })) {
        sel.value = "personal";
      }
      return;
    }
    lastCatSelectEl = sel;
    lastCatSelectSig = sig;
    const prevVal = sel.value;
    clearEl(sel);
    cats.forEach(function (c) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name;
      sel.appendChild(opt);
    });
    if (cats.some(function (c) { return c.id === prevVal; })) {
      sel.value = prevVal;
    } else if (cats.some(function (c) { return c.id === "personal"; })) {
      sel.value = "personal";
    }
  }

  function handleQuickAdd(formData) {
    if (isReadOnly()) {
      showToast("Đang ở chế độ chỉ đọc", "error");
      return null;
    }
    let title = "";
    let durationMin = selectedDuration;
    let categoryId = "personal";

    if (formData && typeof formData.get === "function") {
      title = String(formData.get("title") || "").trim();
      const d = Number(formData.get("durationMin"));
      if (isFinite(d) && d > 0) durationMin = d;
      const cat = formData.get("categoryId");
      if (typeof cat === "string" && cat) categoryId = cat;
    } else if (formData && typeof formData === "object") {
      title = String(formData.title || "").trim();
      const d = Number(formData.durationMin);
      if (isFinite(d) && d > 0) durationMin = d;
      if (typeof formData.categoryId === "string" && formData.categoryId) categoryId = formData.categoryId;
    }

    if (!title) return null;
    const created = Cal.store.addTask({
      title: title,
      durationMin: durationMin,
      categoryId: categoryId
    });
    if (!created) {
      const reason = Cal.store.lastSaveReason && Cal.store.lastSaveReason();
      showToast(reason === "quota" ? "Bộ nhớ trình duyệt đã đầy" : "Không thể thêm công việc", "error");
      return null;
    }
    if (shouldSelfRender()) render(lastContainer);
    return created;
  }

  function bindQuickForm() {
    if (typeof document === "undefined") return;
    const form = document.getElementById("task-quick-form");
    if (!form) return;

    const ro = isReadOnly();
    const input = document.getElementById("task-quick-input");
    const catSel = document.getElementById("task-category-select");
    const submitBtn = form.querySelector("button[type='submit']");
    const durPills = form.querySelectorAll("[data-duration]");

    if (input) input.disabled = ro;
    if (catSel) catSel.disabled = ro;
    if (submitBtn) submitBtn.disabled = ro;
    for (let i = 0; i < durPills.length; i++) {
      durPills[i].disabled = ro;
    }

    if (form.dataset.calBound) return;
    form.dataset.calBound = "1";

    for (let i = 0; i < durPills.length; i++) {
      (function (pill) {
        const val = Number(pill.dataset.duration);
        if (val === selectedDuration) {
          pill.classList.add("active");
          pill.setAttribute("aria-pressed", "true");
        }
        pill.addEventListener("click", function () {
          if (isReadOnly()) return;
          if (isFinite(val) && val > 0) selectedDuration = val;
          const allPills = form.querySelectorAll("[data-duration]");
          for (let j = 0; j < allPills.length; j++) {
            const active = Number(allPills[j].dataset.duration) === selectedDuration;
            allPills[j].classList.toggle("active", active);
            allPills[j].setAttribute("aria-pressed", String(active));
          }
        });
      })(durPills[i]);
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (isReadOnly()) return;
      const titleInput = document.getElementById("task-quick-input");
      const categorySelect = document.getElementById("task-category-select");
      const durSelect = document.getElementById("task-duration-select");
      const durVal = durSelect ? Number(durSelect.value) : selectedDuration;
      const title = titleInput ? titleInput.value.trim() : "";
      if (!title) {
        if (titleInput && typeof titleInput.focus === "function") titleInput.focus();
        return;
      }
      const created = handleQuickAdd({
        title: title,
        durationMin: isFinite(durVal) && durVal > 0 ? durVal : selectedDuration,
        categoryId: categorySelect ? categorySelect.value : "personal"
      });
      if (created && titleInput) {
        titleInput.value = "";
      }
    });
  }

  function render(container) {
    const el = container || (typeof document !== "undefined" ? document.getElementById("tasks-list") : null);
    lastContainer = el;
    syncCategorySelect();
    bindQuickForm();
    if (!el) return;

    const focusState = captureTaskFocus(el);
    clearEl(el);
    const ro = isReadOnly();
    const tasks = Cal.store && typeof Cal.store.getTasks === "function" ? Cal.store.getTasks() : [];
    const categories = Cal.store && typeof Cal.store.getCategories === "function" ? Cal.store.getCategories() : [];
    const events = Cal.store && typeof Cal.store.allEvents === "function" ? Cal.store.allEvents() : [];

    const catMap = {};
    categories.forEach(function (c) { catMap[c.id] = c; });
    const evMap = {};
    events.forEach(function (ev) { evMap[ev.id] = ev; });

    if (tasks.length === 0) {
      const empty = document.createElement("div");
      empty.className = "sidebar-empty";
      empty.textContent = "Chưa có việc nào trong To-Do List";
      el.appendChild(empty);
      restoreTaskFocus(el, focusState);
      return;
    }

    tasks.forEach(function (t) {
      const cat = catMap[t.categoryId] || { id: t.categoryId, name: "Cá nhân", color: "#5fe3a1" };
      const isExpanded = expandedTaskIds.has(t.id);
      const item = document.createElement("div");
      item.setAttribute("class", "task-item");
      if (t.completed) item.classList.add("completed");
      if (t.scheduledEventId) item.classList.add("scheduled");
      if (isExpanded) item.classList.add("expanded");
      item.setAttribute("draggable", ro ? "false" : "true");
      item.dataset.taskId = t.id;
      item.dataset.duration = String(t.durationMin);
      item.dataset.categoryId = t.categoryId;

      const checkBtn = document.createElement("button");
      checkBtn.type = "button";
      checkBtn.className = "task-check-btn";
      checkBtn.disabled = ro;
      checkBtn.setAttribute("aria-pressed", String(!!t.completed));
      checkBtn.setAttribute("aria-label", (t.completed ? "Bỏ hoàn thành " : "Hoàn thành ") + t.title);
      if (t.completed) {
        appendIcon(checkBtn, "check", "✓", { size: 12 });
      }
      checkBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (isReadOnly()) return;
        const updated = Cal.store.toggleTaskCompleted(t.id);
        if (!updated) return;
        playSfx("check");
        if (shouldSelfRender()) render(lastContainer);
      });

      const body = document.createElement("div");
      body.className = "task-body";
      body.setAttribute("role", "button");
      body.setAttribute("tabindex", "0");
      body.setAttribute("aria-expanded", String(isExpanded));
      body.setAttribute("aria-label", (isExpanded ? "Thu gọn: " : "Xem đầy đủ: ") + t.title);
      body.addEventListener("click", function (e) {
        if (suppressClickForTask === t.id) {
          suppressClickForTask = null;
          return;
        }
        if (typeof e.stopPropagation === "function") e.stopPropagation();
        toggleTaskExpanded(t.id, item, body, t.title);
      });
      body.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          if (typeof e.preventDefault === "function") e.preventDefault();
          if (typeof e.stopPropagation === "function") e.stopPropagation();
          toggleTaskExpanded(t.id, item, body, t.title);
        }
      });

      const titleEl = document.createElement("div");
      titleEl.className = "task-title";
      titleEl.textContent = t.title;
      titleEl.title = t.title;
      titleEl.setAttribute("data-full-text", t.title);

      const meta = document.createElement("div");
      meta.className = "task-meta";

      const catDot = document.createElement("span");
      catDot.className = "task-cat-dot";
      catDot.style.backgroundColor = cat.color;
      catDot.title = cat.name;
      catDot.setAttribute("aria-hidden", "true");

      const catLabel = document.createElement("span");
      catLabel.className = "task-cat-label";
      catLabel.textContent = cat.name;
      catLabel.title = cat.name;
      catLabel.setAttribute("data-full-text", cat.name);

      meta.appendChild(catDot);
      meta.appendChild(catLabel);

      if (t.scheduledEventId) {
        const linkedEv = evMap[t.scheduledEventId];
        const schedBadge = document.createElement("span");
        schedBadge.className = "task-scheduled-badge";
        schedBadge.textContent = linkedEv ? (formatShortDate(linkedEv.date) + " " + linkedEv.start) : "Đã xếp";
        meta.appendChild(schedBadge);
      }

      body.appendChild(titleEl);
      body.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "task-actions";

      const schedBtn = document.createElement("button");
      schedBtn.type = "button";
      schedBtn.className = "task-schedule-btn icon-btn-xs";
      schedBtn.disabled = ro;
      schedBtn.title = "Xếp vào lịch";
      schedBtn.setAttribute("aria-label", "Xếp lịch cho " + t.title);
      appendIcon(schedBtn, "calendar", "📅", { size: 12 });
      schedBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (isReadOnly()) return;
        if (moduleHooks && typeof moduleHooks.onScheduleTask === "function") {
          moduleHooks.onScheduleTask(Object.assign({}, t));
        }
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "task-del-btn icon-btn-xs";
      delBtn.disabled = ro;
      delBtn.title = "Xóa việc";
      delBtn.setAttribute("aria-label", "Xóa " + t.title);
      appendIcon(delBtn, "trash", "×", { size: 12 });
      delBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (isReadOnly()) return;
        const undo = typeof Cal.store.undoPoint === "function" ? Cal.store.undoPoint() : null;
        if (Cal.store.deleteTask(t.id)) {
          expandedTaskIds.delete(t.id);
          if (shouldSelfRender()) render(lastContainer);
          if (Cal.toast && typeof Cal.toast.show === "function") {
            Cal.toast.show("Đã xóa việc \"" + t.title + "\"", {
              type: "info",
              timeout: 10000,
              actionLabel: undo ? "Hoàn tác" : undefined,
              onAction: undo ? function () {
                if (undo()) {
                  if (shouldSelfRender()) render(lastContainer);
                  Cal.toast.show("Đã hoàn tác xóa việc", { type: "success" });
                }
              } : undefined
            });
          }
        }
      });

      actions.appendChild(schedBtn);
      actions.appendChild(delBtn);

      item.appendChild(checkBtn);
      item.appendChild(body);
      item.appendChild(actions);

      item.addEventListener("pointerdown", function () {
        suppressClickForTask = null;
      });

      item.addEventListener("dragstart", function (e) {
        if (isReadOnly()) {
          e.preventDefault();
          return;
        }
        suppressClickForTask = t.id;
        const payload = {
          taskId: t.id,
          durationMin: t.durationMin,
          title: t.title,
          categoryId: t.categoryId
        };
        activeDragPayload = payload;
        item.classList.add("dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "copyMove";
          try {
            e.dataTransfer.setData("application/x-cal-task", JSON.stringify(payload));
            e.dataTransfer.setData("text/plain", t.title);
          } catch (err) {}
        }
      });

      item.addEventListener("dragend", function () {
        item.classList.remove("dragging");
        suppressClickForTask = null;
        clearActiveDragPayload();
      });

      el.appendChild(item);
    });

    restoreTaskFocus(el, focusState);
  }

  function init(hooks) {
    moduleHooks = hooks && typeof hooks === "object" ? hooks : {};
    syncCategorySelect();
    bindQuickForm();
  }

  Cal.tasks = {
    init: init,
    render: render,
    getActiveDragPayload: getActiveDragPayload,
    clearActiveDragPayload: clearActiveDragPayload,
    handleQuickAdd: handleQuickAdd
  };
})();
