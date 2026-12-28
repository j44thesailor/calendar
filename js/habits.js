(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const PALETTE = ["#5fe3a1", "#6ea8ff", "#ffb86b", "#f472b6", "#8b7bff", "#f59e0b", "#ef4444"];

  let moduleHooks = {};
  let editingHabitId = null;
  let editingCountdownId = null;
  let addHabitOpen = false;
  let addCountdownOpen = false;
  let lastHabitsContainer = null;
  let lastCountdownsContainer = null;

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

  function showToast(msg, type) {
    if (Cal.toast && typeof Cal.toast.show === "function") {
      Cal.toast.show(msg, { type: type || "info" });
    }
  }

  function playSfx(name) {
    if (Cal.audio && typeof Cal.audio.playSfx === "function") {
      Cal.audio.playSfx(name);
    }
  }

  function isReadOnly() {
    return !!(Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly());
  }

  function todayStr() {
    return Cal.date.toISODate(new Date());
  }

  function formatDateDisplay(iso) {
    if (typeof iso !== "string") return "";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    return parts[2] + "/" + parts[1] + "/" + parts[0];
  }

  function computeStreak(habitId, habitLogs, todayISO) {
    if (!habitId || !habitLogs || typeof habitLogs !== "object") return 0;
    const baseDate = todayISO ? Cal.date.parseISODate(todayISO) : Cal.date.startOfDay(new Date());
    if (!baseDate) return 0;
    const baseISO = Cal.date.toISODate(baseDate);

    function isChecked(iso) {
      const arr = habitLogs[iso];
      return Array.isArray(arr) && arr.indexOf(habitId) !== -1;
    }

    let cursor = isChecked(baseISO) ? baseDate : Cal.date.addDays(baseDate, -1);
    let streak = 0;
    // Guard against infinite loops; 36500 days = 100 years
    for (let i = 0; i < 36500; i++) {
      const iso = Cal.date.toISODate(cursor);
      if (!isChecked(iso)) break;
      streak++;
      cursor = Cal.date.addDays(cursor, -1);
    }
    return streak;
  }

  function formatDaysLeft(targetDate, todayISO) {
    const targetD = Cal.date.parseISODate(targetDate);
    if (!targetD) return "";
    const todayD = todayISO ? Cal.date.parseISODate(todayISO) : Cal.date.startOfDay(new Date());
    if (!todayD) return "";
    const diff = Cal.date.daysBetween(todayD, targetD);
    if (diff === 0) return "Hôm nay!";
    if (diff > 0) return "Còn " + diff + " ngày";
    return "Đã qua " + Math.abs(diff) + " ngày";
  }

  function createColorPicker(initialColor, labelPrefix) {
    let selected = /^#[0-9a-fA-F]{6}$/.test(initialColor) ? initialColor : PALETTE[0];
    const wrap = document.createElement("div");
    wrap.className = "inline-color-row";

    const swatches = document.createElement("div");
    swatches.className = "inline-color-swatches";

    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.className = "inline-color-input";
    colorInput.value = selected;
    colorInput.setAttribute("aria-label", labelPrefix || "Chọn màu");

    function setSelected(hex) {
      selected = hex;
      colorInput.value = hex;
      const btns = swatches.querySelectorAll(".inline-color-swatch");
      for (let i = 0; i < btns.length; i++) {
        const active = btns[i].dataset.color.toLowerCase() === hex.toLowerCase();
        btns[i].classList.toggle("active", active);
        btns[i].setAttribute("aria-pressed", String(active));
      }
    }

    PALETTE.forEach(function (hex) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "inline-color-swatch";
      b.dataset.color = hex;
      b.style.backgroundColor = hex;
      b.setAttribute("aria-label", "Màu " + hex);
      b.setAttribute("aria-pressed", String(hex.toLowerCase() === selected.toLowerCase()));
      if (hex.toLowerCase() === selected.toLowerCase()) b.classList.add("active");
      b.addEventListener("click", function () { setSelected(hex); });
      swatches.appendChild(b);
    });

    colorInput.addEventListener("input", function () { setSelected(colorInput.value); });
    wrap.appendChild(swatches);
    wrap.appendChild(colorInput);

    return {
      el: wrap,
      getValue: function () { return selected; }
    };
  }

  function bindAddButtons(habitsEl, countdownsEl) {
    if (typeof document === "undefined") return;
    const ro = isReadOnly();

    const addHabitBtn = document.getElementById("btn-add-habit");
    if (addHabitBtn) {
      addHabitBtn.disabled = ro;
      addHabitBtn.setAttribute("aria-disabled", String(ro));
      addHabitBtn.setAttribute("aria-expanded", String(addHabitOpen && !ro));
      if (!addHabitBtn.dataset.calBound) {
        addHabitBtn.dataset.calBound = "1";
        addHabitBtn.addEventListener("click", function () {
          if (isReadOnly()) return;
          addHabitOpen = !addHabitOpen;
          if (addHabitOpen) editingHabitId = null;
          render(lastHabitsContainer, lastCountdownsContainer, moduleHooks);
          if (addHabitOpen) {
            const inp = document.getElementById("habit-add-title");
            if (inp && typeof inp.focus === "function") inp.focus();
          }
        });
      }
    }

    const addCountdownBtn = document.getElementById("btn-add-countdown");
    if (addCountdownBtn) {
      addCountdownBtn.disabled = ro;
      addCountdownBtn.setAttribute("aria-disabled", String(ro));
      addCountdownBtn.setAttribute("aria-expanded", String(addCountdownOpen && !ro));
      if (!addCountdownBtn.dataset.calBound) {
        addCountdownBtn.dataset.calBound = "1";
        addCountdownBtn.addEventListener("click", function () {
          if (isReadOnly()) return;
          addCountdownOpen = !addCountdownOpen;
          if (addCountdownOpen) editingCountdownId = null;
          render(lastHabitsContainer, lastCountdownsContainer, moduleHooks);
          if (addCountdownOpen) {
            const inp = document.getElementById("countdown-add-title");
            if (inp && typeof inp.focus === "function") inp.focus();
          }
        });
      }
    }
  }

  function hasClass(el, cls) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === "function" && el.classList.contains(cls)) return true;
    return typeof el.className === "string" && (" " + el.className + " ").indexOf(" " + cls + " ") !== -1;
  }

  function shouldSelfRender(hooks) {
    return !(hooks && hooks.deferRender);
  }

  function captureSelection(el) {
    if (!el || typeof el.selectionStart !== "number") return null;
    return {
      start: el.selectionStart,
      end: typeof el.selectionEnd === "number" ? el.selectionEnd : el.selectionStart
    };
  }

  function restoreFocus(el, sel) {
    if (!el || typeof el.focus !== "function") return;
    el.focus();
    if (sel && typeof el.setSelectionRange === "function") {
      try { el.setSelectionRange(sel.start, sel.end); } catch (e) {}
    }
  }

  function findItemByData(container, itemCls, dataKey, id) {
    if (!container || !id) return null;
    const items = container.querySelectorAll(itemCls);
    for (let i = 0; i < items.length; i++) {
      if (items[i].dataset && items[i].dataset[dataKey] === id) return items[i];
    }
    return null;
  }

  function captureHabitDraftAndFocus(habitsEl) {
    const out = { addDraft: null, editDraft: null, focus: null };
    if (!habitsEl) return out;
    if (addHabitOpen) {
      const addForm = habitsEl.querySelector("#habit-add-form");
      if (addForm) {
        const titleEl = addForm.querySelector("#habit-add-title");
        const colorEl = addForm.querySelector(".inline-color-input");
        out.addDraft = {
          title: titleEl ? titleEl.value : "",
          color: colorEl ? colorEl.value : "#5fe3a1"
        };
      }
    }
    if (editingHabitId) {
      const editForm = habitsEl.querySelector(".habit-edit-form");
      if (editForm) {
        const titleEl = editForm.querySelector("input[type='text']");
        const colorEl = editForm.querySelector(".inline-color-input");
        out.editDraft = {
          title: titleEl ? titleEl.value : null,
          color: colorEl ? colorEl.value : null
        };
      }
    }
    if (typeof document !== "undefined" && document.activeElement && habitsEl.contains(document.activeElement)) {
      const active = document.activeElement;
      const sel = captureSelection(active);
      if (active.id === "habit-add-title") {
        out.focus = { kind: "id", id: "habit-add-title", sel: sel };
      } else if (active.closest && active.closest("#habit-add-form")) {
        if (hasClass(active, "inline-color-input")) {
          out.focus = { kind: "addColor" };
        } else if (hasClass(active, "inline-color-swatch")) {
          out.focus = { kind: "addSwatch", color: active.dataset && active.dataset.color };
        }
      } else if (active.closest && active.closest(".habit-edit-form")) {
        if (active.type === "text") out.focus = { kind: "editTitle", sel: sel };
        else if (hasClass(active, "inline-color-input")) out.focus = { kind: "editColor" };
      } else if (active.closest) {
        const item = active.closest(".habit-item");
        if (item) {
          const allItems = habitsEl.querySelectorAll(".habit-item");
          let idx = -1;
          for (let i = 0; i < allItems.length; i++) {
            if (allItems[i] === item) { idx = i; break; }
          }
          let btnCls = ".habit-check-btn";
          if (hasClass(active, "habit-edit-btn")) btnCls = ".habit-edit-btn";
          else if (hasClass(active, "habit-del-btn")) btnCls = ".habit-del-btn";
          out.focus = { kind: "habitBtn", habitId: item.dataset && item.dataset.habitId, btnCls: btnCls, index: idx };
        }
      }
    }
    return out;
  }

  function restoreHabitFocus(habitsEl, focus) {
    if (!habitsEl || !focus) return;
    if (focus.kind === "id") {
      restoreFocus(habitsEl.querySelector("#" + focus.id), focus.sel);
    } else if (focus.kind === "addColor") {
      const f = habitsEl.querySelector("#habit-add-form");
      if (f) restoreFocus(f.querySelector(".inline-color-input"), null);
    } else if (focus.kind === "addSwatch") {
      const f = habitsEl.querySelector("#habit-add-form");
      if (f && focus.color) {
        const swatches = f.querySelectorAll(".inline-color-swatch");
        for (let i = 0; i < swatches.length; i++) {
          if (swatches[i].dataset && swatches[i].dataset.color === focus.color) {
            restoreFocus(swatches[i], null);
            break;
          }
        }
      }
    } else if (focus.kind === "editTitle" || focus.kind === "editColor") {
      const f = habitsEl.querySelector(".habit-edit-form");
      if (f) {
        const target = focus.kind === "editTitle" ? f.querySelector("input[type='text']") : f.querySelector(".inline-color-input");
        restoreFocus(target, focus.sel);
      }
    } else if (focus.kind === "habitBtn") {
      const item = findItemByData(habitsEl, ".habit-item", "habitId", focus.habitId);
      if (item) {
        restoreFocus(item.querySelector(focus.btnCls) || item.querySelector(".habit-check-btn"), null);
        return;
      }
      const items = habitsEl.querySelectorAll(".habit-item");
      if (items.length > 0) {
        const fallback = items[Math.max(0, Math.min(focus.index, items.length - 1))];
        restoreFocus(fallback.querySelector(".habit-check-btn"), null);
      } else if (typeof document !== "undefined") {
        restoreFocus(document.getElementById("btn-add-habit"), null);
      }
    }
  }

  function captureCountdownDraftAndFocus(countdownsEl) {
    const out = { addDraft: null, editDraft: null, focus: null };
    if (!countdownsEl) return out;
    if (addCountdownOpen) {
      const addForm = countdownsEl.querySelector("#countdown-add-form");
      if (addForm) {
        const titleEl = addForm.querySelector("#countdown-add-title");
        const dateEl = addForm.querySelector("#countdown-add-date");
        const colorEl = addForm.querySelector(".inline-color-input");
        out.addDraft = {
          title: titleEl ? titleEl.value : "",
          targetDate: dateEl ? dateEl.value : "",
          color: colorEl ? colorEl.value : "#8b7bff"
        };
      }
    }
    if (editingCountdownId) {
      const editForm = countdownsEl.querySelector(".countdown-edit-form");
      if (editForm) {
        const titleEl = editForm.querySelector("input[type='text']");
        const dateEl = editForm.querySelector("input[type='date']");
        const colorEl = editForm.querySelector(".inline-color-input");
        out.editDraft = {
          title: titleEl ? titleEl.value : null,
          targetDate: dateEl ? dateEl.value : null,
          color: colorEl ? colorEl.value : null
        };
      }
    }
    if (typeof document !== "undefined" && document.activeElement && countdownsEl.contains(document.activeElement)) {
      const active = document.activeElement;
      const sel = captureSelection(active);
      if (active.id === "countdown-add-title" || active.id === "countdown-add-date") {
        out.focus = { kind: "id", id: active.id, sel: sel };
      } else if (active.closest && active.closest("#countdown-add-form")) {
        if (hasClass(active, "inline-color-input")) out.focus = { kind: "addColor" };
      } else if (active.closest && active.closest(".countdown-edit-form")) {
        if (active.type === "text") out.focus = { kind: "editTitle", sel: sel };
        else if (active.type === "date") out.focus = { kind: "editDate" };
        else if (hasClass(active, "inline-color-input")) out.focus = { kind: "editColor" };
      } else if (active.closest) {
        const card = active.closest(".countdown-card");
        if (card) {
          const allCards = countdownsEl.querySelectorAll(".countdown-card");
          let idx = -1;
          for (let i = 0; i < allCards.length; i++) {
            if (allCards[i] === card) { idx = i; break; }
          }
          const btnCls = hasClass(active, "countdown-del-btn") ? ".countdown-del-btn" : ".countdown-edit-btn";
          out.focus = { kind: "cdBtn", countdownId: card.dataset && card.dataset.countdownId, btnCls: btnCls, index: idx };
        }
      }
    }
    return out;
  }

  function restoreCountdownFocus(countdownsEl, focus) {
    if (!countdownsEl || !focus) return;
    if (focus.kind === "id") {
      restoreFocus(countdownsEl.querySelector("#" + focus.id), focus.sel);
    } else if (focus.kind === "addColor") {
      const f = countdownsEl.querySelector("#countdown-add-form");
      if (f) restoreFocus(f.querySelector(".inline-color-input"), null);
    } else if (focus.kind === "editTitle" || focus.kind === "editDate" || focus.kind === "editColor") {
      const f = countdownsEl.querySelector(".countdown-edit-form");
      if (f) {
        const target = focus.kind === "editTitle"
          ? f.querySelector("input[type='text']")
          : (focus.kind === "editDate" ? f.querySelector("input[type='date']") : f.querySelector(".inline-color-input"));
        restoreFocus(target, focus.sel);
      }
    } else if (focus.kind === "cdBtn") {
      const card = findItemByData(countdownsEl, ".countdown-card", "countdownId", focus.countdownId);
      if (card) {
        restoreFocus(card.querySelector(focus.btnCls) || card.querySelector(".countdown-edit-btn"), null);
        return;
      }
      const cards = countdownsEl.querySelectorAll(".countdown-card");
      if (cards.length > 0) {
        const fallback = cards[Math.max(0, Math.min(focus.index, cards.length - 1))];
        restoreFocus(fallback.querySelector(".countdown-edit-btn"), null);
      } else if (typeof document !== "undefined") {
        restoreFocus(document.getElementById("btn-add-countdown"), null);
      }
    }
  }

  function buildHabitAddForm(hooks, draft) {
    const form = document.createElement("form");
    form.id = "habit-add-form";
    form.className = "inline-add-form";

    const titleInput = document.createElement("input");
    titleInput.id = "habit-add-title";
    titleInput.type = "text";
    titleInput.maxLength = 60;
    titleInput.required = true;
    titleInput.placeholder = "Tên thói quen mới…";
    titleInput.setAttribute("aria-label", "Tên thói quen mới");
    if (draft && typeof draft.title === "string") titleInput.value = draft.title;
    form.appendChild(titleInput);

    const picker = createColorPicker((draft && draft.color) || "#5fe3a1", "Màu thói quen");
    form.appendChild(picker.el);

    const actions = document.createElement("div");
    actions.className = "inline-form-actions";

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary btn-xs";
    saveBtn.textContent = "Thêm";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-xs";
    cancelBtn.textContent = "Hủy";
    cancelBtn.addEventListener("click", function () {
      addHabitOpen = false;
      render(lastHabitsContainer, lastCountdownsContainer, hooks);
    });

    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    form.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        addHabitOpen = false;
        render(lastHabitsContainer, lastCountdownsContainer, hooks);
      }
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (isReadOnly()) return;
      const title = titleInput.value.trim();
      if (!title) {
        if (typeof titleInput.focus === "function") titleInput.focus();
        return;
      }
      const created = Cal.store.addHabit({ title: title, icon: "flame", color: picker.getValue() });
      if (!created) {
        const reason = Cal.store.lastSaveReason && Cal.store.lastSaveReason();
        showToast(reason === "quota" ? "Bộ nhớ trình duyệt đã đầy" : "Không thể thêm thói quen", "error");
        return;
      }
      addHabitOpen = false;
      if (hooks && typeof hooks.onHabitChange === "function") hooks.onHabitChange(false, created);
      if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
    });

    return form;
  }

  function buildCountdownAddForm(hooks, draft) {
    const form = document.createElement("form");
    form.id = "countdown-add-form";
    form.className = "inline-add-form";

    const titleInput = document.createElement("input");
    titleInput.id = "countdown-add-title";
    titleInput.type = "text";
    titleInput.maxLength = 60;
    titleInput.required = true;
    titleInput.placeholder = "Tên sự kiện đếm ngược…";
    titleInput.setAttribute("aria-label", "Tên sự kiện đếm ngược");
    if (draft && typeof draft.title === "string") titleInput.value = draft.title;
    form.appendChild(titleInput);

    const dateInput = document.createElement("input");
    dateInput.id = "countdown-add-date";
    dateInput.type = "date";
    dateInput.required = true;
    dateInput.value = (draft && draft.targetDate) ? draft.targetDate : Cal.date.toISODate(Cal.date.addDays(new Date(), 7));
    dateInput.setAttribute("aria-label", "Ngày mục tiêu");
    form.appendChild(dateInput);

    const picker = createColorPicker((draft && draft.color) || "#8b7bff", "Màu đếm ngược");
    form.appendChild(picker.el);

    const actions = document.createElement("div");
    actions.className = "inline-form-actions";

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary btn-xs";
    saveBtn.textContent = "Thêm";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-xs";
    cancelBtn.textContent = "Hủy";
    cancelBtn.addEventListener("click", function () {
      addCountdownOpen = false;
      render(lastHabitsContainer, lastCountdownsContainer, hooks);
    });

    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    form.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        addCountdownOpen = false;
        render(lastHabitsContainer, lastCountdownsContainer, hooks);
      }
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (isReadOnly()) return;
      const title = titleInput.value.trim();
      const targetDate = dateInput.value;
      if (!title || !Cal.date.parseISODate(targetDate)) {
        if (!title && typeof titleInput.focus === "function") titleInput.focus();
        else if (typeof dateInput.focus === "function") dateInput.focus();
        return;
      }
      const created = Cal.store.addCountdown({ title: title, targetDate: targetDate, color: picker.getValue() });
      if (!created) {
        const reason = Cal.store.lastSaveReason && Cal.store.lastSaveReason();
        showToast(reason === "quota" ? "Bộ nhớ trình duyệt đã đầy" : "Không thể thêm mốc đếm ngược", "error");
        return;
      }
      addCountdownOpen = false;
      if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
    });

    return form;
  }

  function renderHabits(habitsEl, hooks) {
    if (!habitsEl) return;
    const preserved = captureHabitDraftAndFocus(habitsEl);
    clearEl(habitsEl);
    const ro = isReadOnly();
    if (ro) {
      addHabitOpen = false;
      editingHabitId = null;
    }

    if (addHabitOpen && !ro) {
      habitsEl.appendChild(buildHabitAddForm(hooks, preserved.addDraft));
    }

    const habits = Cal.store && typeof Cal.store.getHabits === "function" ? Cal.store.getHabits() : [];
    const logs = Cal.store && typeof Cal.store.getHabitLogs === "function" ? Cal.store.getHabitLogs() : {};
    const todayISO = todayStr();
    const todayCheckedList = Array.isArray(logs[todayISO]) ? logs[todayISO] : [];

    if (habits.length === 0 && !addHabitOpen) {
      const empty = document.createElement("div");
      empty.className = "sidebar-empty";
      empty.textContent = "Chưa có thói quen nào";
      habitsEl.appendChild(empty);
      restoreHabitFocus(habitsEl, preserved.focus);
      return;
    }

    habits.forEach(function (h) {
      const checked = todayCheckedList.indexOf(h.id) !== -1;
      const streak = computeStreak(h.id, logs, todayISO);

      const item = document.createElement("div");
      item.className = "habit-item" + (checked ? " checked" : "");
      item.dataset.habitId = h.id;
      setCssVar(item, "--habit-color", h.color);

      const row = document.createElement("div");
      row.className = "habit-row";

      const checkBtn = document.createElement("button");
      checkBtn.type = "button";
      checkBtn.className = "habit-check-btn";
      checkBtn.disabled = ro;
      checkBtn.setAttribute("aria-pressed", String(checked));
      checkBtn.setAttribute("aria-label", (checked ? "Bỏ đánh dấu " : "Đánh dấu ") + h.title);
      if (checked) {
        checkBtn.style.backgroundColor = h.color;
        checkBtn.style.borderColor = h.color;
        appendIcon(checkBtn, "check", "✓", { size: 12 });
      }
      checkBtn.addEventListener("click", function () {
        if (isReadOnly()) return;
        const nextChecked = Cal.store.toggleHabitLog(h.id, todayISO);
        if (nextChecked === null) return;
        playSfx("check");
        if (hooks && typeof hooks.onHabitChange === "function") {
          hooks.onHabitChange(nextChecked, h);
        }
        if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
      });

      const dot = document.createElement("span");
      dot.className = "habit-dot";
      dot.style.backgroundColor = h.color;
      dot.setAttribute("aria-hidden", "true");

      const titleEl = document.createElement("span");
      titleEl.className = "habit-title";
      titleEl.textContent = h.title;

      const streakEl = document.createElement("span");
      streakEl.className = "habit-streak" + (streak > 0 ? " active" : "");
      streakEl.title = "Chuỗi " + streak + " ngày liên tiếp";
      streakEl.setAttribute("aria-label", "Chuỗi " + streak + " ngày");
      appendIcon(streakEl, "flame", "🔥", { size: 12 });
      const streakNum = document.createElement("span");
      streakNum.className = "habit-streak-count";
      streakNum.textContent = String(streak);
      streakEl.appendChild(streakNum);

      const actions = document.createElement("div");
      actions.className = "habit-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "habit-edit-btn icon-btn-xs";
      editBtn.disabled = ro;
      editBtn.title = "Sửa thói quen";
      editBtn.setAttribute("aria-label", "Sửa " + h.title);
      appendIcon(editBtn, "edit", "✎", { size: 12 });
      editBtn.addEventListener("click", function () {
        if (isReadOnly()) return;
        editingHabitId = editingHabitId === h.id ? null : h.id;
        addHabitOpen = false;
        render(lastHabitsContainer, lastCountdownsContainer, hooks);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "habit-del-btn icon-btn-xs";
      delBtn.disabled = ro;
      delBtn.title = "Xóa thói quen";
      delBtn.setAttribute("aria-label", "Xóa " + h.title);
      appendIcon(delBtn, "trash", "×", { size: 12 });
      delBtn.addEventListener("click", function () {
        if (isReadOnly()) return;
        const undo = typeof Cal.store.undoPoint === "function" ? Cal.store.undoPoint() : null;
        if (Cal.store.deleteHabit(h.id)) {
          if (editingHabitId === h.id) editingHabitId = null;
          if (hooks && typeof hooks.onHabitChange === "function") {
            hooks.onHabitChange(false, h);
          }
          if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
          if (Cal.toast && typeof Cal.toast.show === "function") {
            Cal.toast.show("Đã xóa thói quen \"" + h.title + "\"", {
              type: "info",
              timeout: 10000,
              actionLabel: undo ? "Hoàn tác" : undefined,
              onAction: undo ? function () {
                if (undo()) {
                  if (hooks && typeof hooks.onHabitChange === "function") {
                    hooks.onHabitChange(false, h);
                  }
                  if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
                  Cal.toast.show("Đã hoàn tác xóa thói quen", { type: "success" });
                }
              } : undefined
            });
          }
        }
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);

      row.appendChild(checkBtn);
      row.appendChild(dot);
      row.appendChild(titleEl);
      row.appendChild(streakEl);
      row.appendChild(actions);
      item.appendChild(row);

      if (editingHabitId === h.id && !ro) {
        const editForm = document.createElement("form");
        editForm.className = "habit-edit-form inline-edit-form";

        const editInput = document.createElement("input");
        editInput.type = "text";
        editInput.maxLength = 60;
        editInput.required = true;
        editInput.value = (preserved.editDraft && preserved.editDraft.title !== null) ? preserved.editDraft.title : h.title;
        editInput.setAttribute("aria-label", "Sửa tên thói quen");
        editForm.appendChild(editInput);

        const picker = createColorPicker((preserved.editDraft && preserved.editDraft.color) || h.color, "Sửa màu thói quen");
        editForm.appendChild(picker.el);

        const editActions = document.createElement("div");
        editActions.className = "inline-form-actions";

        const saveBtn = document.createElement("button");
        saveBtn.type = "submit";
        saveBtn.className = "btn btn-primary btn-xs";
        saveBtn.textContent = "Lưu";

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-xs";
        cancelBtn.textContent = "Hủy";
        cancelBtn.addEventListener("click", function () {
          editingHabitId = null;
          render(lastHabitsContainer, lastCountdownsContainer, hooks);
        });

        editActions.appendChild(saveBtn);
        editActions.appendChild(cancelBtn);
        editForm.appendChild(editActions);

        editForm.addEventListener("keydown", function (e) {
          if (e.key === "Escape") {
            e.preventDefault();
            editingHabitId = null;
            render(lastHabitsContainer, lastCountdownsContainer, hooks);
          }
        });

        editForm.addEventListener("submit", function (e) {
          e.preventDefault();
          if (isReadOnly()) return;
          const nextTitle = editInput.value.trim();
          if (!nextTitle) {
            if (typeof editInput.focus === "function") editInput.focus();
            return;
          }
          const updated = Cal.store.updateHabit(h.id, { title: nextTitle, color: picker.getValue() });
          if (!updated) {
            showToast("Không thể cập nhật thói quen", "error");
            return;
          }
          editingHabitId = null;
          if (hooks && typeof hooks.onHabitChange === "function") hooks.onHabitChange(checked, updated);
          if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
        });

        item.appendChild(editForm);
      }

      habitsEl.appendChild(item);
    });

    restoreHabitFocus(habitsEl, preserved.focus);
  }

  function renderCountdowns(countdownsEl, hooks) {
    if (!countdownsEl) return;
    const preserved = captureCountdownDraftAndFocus(countdownsEl);
    clearEl(countdownsEl);
    const ro = isReadOnly();
    if (ro) {
      addCountdownOpen = false;
      editingCountdownId = null;
    }

    if (addCountdownOpen && !ro) {
      countdownsEl.appendChild(buildCountdownAddForm(hooks, preserved.addDraft));
    }

    const countdowns = Cal.store && typeof Cal.store.getCountdowns === "function" ? Cal.store.getCountdowns() : [];
    const todayISO = todayStr();

    if (countdowns.length === 0 && !addCountdownOpen) {
      const empty = document.createElement("div");
      empty.className = "sidebar-empty";
      empty.textContent = "Chưa có mốc đếm ngược";
      countdownsEl.appendChild(empty);
      restoreCountdownFocus(countdownsEl, preserved.focus);
      return;
    }

    countdowns.forEach(function (c) {
      const targetD = Cal.date.parseISODate(c.targetDate);
      const todayD = Cal.date.parseISODate(todayISO);
      const diff = (targetD && todayD) ? Cal.date.daysBetween(todayD, targetD) : 0;

      const card = document.createElement("div");
      card.className = "countdown-card";
      if (diff === 0) card.classList.add("is-today");
      else if (diff < 0) card.classList.add("is-past");
      card.dataset.countdownId = c.id;
      setCssVar(card, "--countdown-color", c.color);

      const mainRow = document.createElement("div");
      mainRow.className = "countdown-row";

      const accent = document.createElement("span");
      accent.className = "countdown-accent";
      accent.style.backgroundColor = c.color;
      accent.setAttribute("aria-hidden", "true");

      const info = document.createElement("div");
      info.className = "countdown-info";

      const titleEl = document.createElement("div");
      titleEl.className = "countdown-title";
      titleEl.textContent = c.title;

      const meta = document.createElement("div");
      meta.className = "countdown-meta";

      const dateEl = document.createElement("span");
      dateEl.className = "countdown-date";
      dateEl.textContent = formatDateDisplay(c.targetDate);

      const badge = document.createElement("span");
      badge.className = "countdown-badge";
      badge.textContent = formatDaysLeft(c.targetDate, todayISO);

      meta.appendChild(dateEl);
      meta.appendChild(badge);
      info.appendChild(titleEl);
      info.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "countdown-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "countdown-edit-btn icon-btn-xs";
      editBtn.disabled = ro;
      editBtn.title = "Sửa đếm ngược";
      editBtn.setAttribute("aria-label", "Sửa " + c.title);
      appendIcon(editBtn, "edit", "✎", { size: 12 });
      editBtn.addEventListener("click", function () {
        if (isReadOnly()) return;
        editingCountdownId = editingCountdownId === c.id ? null : c.id;
        addCountdownOpen = false;
        render(lastHabitsContainer, lastCountdownsContainer, hooks);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "countdown-del-btn icon-btn-xs";
      delBtn.disabled = ro;
      delBtn.title = "Xóa đếm ngược";
      delBtn.setAttribute("aria-label", "Xóa " + c.title);
      appendIcon(delBtn, "trash", "×", { size: 12 });
      delBtn.addEventListener("click", function () {
        if (isReadOnly()) return;
        const undo = typeof Cal.store.undoPoint === "function" ? Cal.store.undoPoint() : null;
        if (Cal.store.deleteCountdown(c.id)) {
          if (editingCountdownId === c.id) editingCountdownId = null;
          if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
          if (Cal.toast && typeof Cal.toast.show === "function") {
            Cal.toast.show("Đã xóa đếm ngược \"" + c.title + "\"", {
              type: "info",
              timeout: 10000,
              actionLabel: undo ? "Hoàn tác" : undefined,
              onAction: undo ? function () {
                if (undo()) {
                  if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
                  Cal.toast.show("Đã hoàn tác xóa đếm ngược", { type: "success" });
                }
              } : undefined
            });
          }
        }
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);

      mainRow.appendChild(accent);
      mainRow.appendChild(info);
      mainRow.appendChild(actions);
      card.appendChild(mainRow);

      if (editingCountdownId === c.id && !ro) {
        const editForm = document.createElement("form");
        editForm.className = "countdown-edit-form inline-edit-form";

        const editTitle = document.createElement("input");
        editTitle.type = "text";
        editTitle.maxLength = 60;
        editTitle.required = true;
        editTitle.value = (preserved.editDraft && preserved.editDraft.title !== null) ? preserved.editDraft.title : c.title;
        editTitle.setAttribute("aria-label", "Sửa tên đếm ngược");
        editForm.appendChild(editTitle);

        const editDate = document.createElement("input");
        editDate.type = "date";
        editDate.required = true;
        editDate.value = (preserved.editDraft && preserved.editDraft.targetDate !== null) ? preserved.editDraft.targetDate : c.targetDate;
        editDate.setAttribute("aria-label", "Sửa ngày mục tiêu");
        editForm.appendChild(editDate);

        const picker = createColorPicker((preserved.editDraft && preserved.editDraft.color) || c.color, "Sửa màu đếm ngược");
        editForm.appendChild(picker.el);

        const editActions = document.createElement("div");
        editActions.className = "inline-form-actions";

        const saveBtn = document.createElement("button");
        saveBtn.type = "submit";
        saveBtn.className = "btn btn-primary btn-xs";
        saveBtn.textContent = "Lưu";

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-xs";
        cancelBtn.textContent = "Hủy";
        cancelBtn.addEventListener("click", function () {
          editingCountdownId = null;
          render(lastHabitsContainer, lastCountdownsContainer, hooks);
        });

        editActions.appendChild(saveBtn);
        editActions.appendChild(cancelBtn);
        editForm.appendChild(editActions);

        editForm.addEventListener("keydown", function (e) {
          if (e.key === "Escape") {
            e.preventDefault();
            editingCountdownId = null;
            render(lastHabitsContainer, lastCountdownsContainer, hooks);
          }
        });

        editForm.addEventListener("submit", function (e) {
          e.preventDefault();
          if (isReadOnly()) return;
          const nextTitle = editTitle.value.trim();
          const nextDate = editDate.value;
          if (!nextTitle || !Cal.date.parseISODate(nextDate)) {
            if (!nextTitle && typeof editTitle.focus === "function") editTitle.focus();
            else if (typeof editDate.focus === "function") editDate.focus();
            return;
          }
          const updated = Cal.store.updateCountdown(c.id, {
            title: nextTitle,
            targetDate: nextDate,
            color: picker.getValue()
          });
          if (!updated) {
            showToast("Không thể cập nhật mốc đếm ngược", "error");
            return;
          }
          editingCountdownId = null;
          if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
        });

        card.appendChild(editForm);
      }

      countdownsEl.appendChild(card);
    });

    restoreCountdownFocus(countdownsEl, preserved.focus);
  }

  function render(habitsContainer, countdownsContainer, hooks) {
    const hEl = habitsContainer || (typeof document !== "undefined" ? document.getElementById("habits-list") : null);
    const cEl = countdownsContainer || (typeof document !== "undefined" ? document.getElementById("countdowns-list") : null);
    lastHabitsContainer = hEl;
    lastCountdownsContainer = cEl;
    const activeHooks = hooks || moduleHooks;
    bindAddButtons(hEl, cEl);
    renderHabits(hEl, activeHooks);
    renderCountdowns(cEl, activeHooks);
  }

  function init(hooks) {
    moduleHooks = hooks && typeof hooks === "object" ? hooks : {};
    bindAddButtons(lastHabitsContainer, lastCountdownsContainer);
  }

  Cal.habits = {
    init: init,
    render: render,
    computeStreak: computeStreak,
    formatDaysLeft: formatDaysLeft
  };
})();
