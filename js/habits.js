(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const PALETTE = ["#5fe3a1", "#6ea8ff", "#ffb86b", "#f472b6", "#8b7bff", "#f59e0b", "#ef4444"];

  const DEFAULT_GROUP = "Misc";
  let moduleHooks = {};
  let editingHabitId = null;
  let editingCountdownId = null;
  let addHabitOpen = false;
  let addCountdownOpen = false;
  let addCountdownGroup = "";
  let addGroupOpen = false;
  let customGroups = [];
  let collapsedGroups = Object.create(null);
  const expandedHabitIds = new Set();
  const expandedCountdownIds = new Set();
  let lastHabitsContainer = null;
  let lastCountdownsContainer = null;

  function toggleExpandedSet(set, id, cardEl, triggerEl, fullTitle) {
    const next = !set.has(id);
    if (next) set.add(id);
    else set.delete(id);
    if (cardEl && cardEl.classList) cardEl.classList.toggle("expanded", next);
    if (triggerEl) {
      triggerEl.setAttribute("aria-expanded", String(next));
      triggerEl.setAttribute("aria-label", (next ? "Thu gọn: " : "Xem đầy đủ: ") + fullTitle);
    }
    return next;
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

  function formatDateShortYY(iso) {
    if (typeof iso !== "string") return "";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    return parts[2] + "/" + parts[1] + "/" + parts[0].slice(-2);
  }

  function isLeapYear(y) {
    return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  }

  function nextYearlyDate(targetDate, todayISO) {
    const targetD = Cal.date.parseISODate(targetDate);
    if (!targetD) return targetDate;
    const todayD = todayISO ? Cal.date.parseISODate(todayISO) : Cal.date.startOfDay(new Date());
    if (!todayD) return targetDate;
    const month = targetD.getMonth() + 1;
    const day = targetD.getDate();
    const baseISO = Cal.date.toISODate(todayD);
    function buildForYear(y) {
      const clampedDay = (month === 2 && day === 29 && !isLeapYear(y)) ? 28 : day;
      return y + "-" + Cal.date.pad(month) + "-" + Cal.date.pad(clampedDay);
    }
    const thisYear = buildForYear(todayD.getFullYear());
    return thisYear >= baseISO ? thisYear : buildForYear(todayD.getFullYear() + 1);
  }

  function normalizeGroupName(raw) {
    if (typeof raw !== "string") return "";
    return raw.replace(/\s+/g, " ").trim().slice(0, 32);
  }

  function effectiveGroupName(c) {
    const g = c && normalizeGroupName(c.group);
    return g || DEFAULT_GROUP;
  }

  function collectGroupNames(countdowns) {
    const seen = Object.create(null);
    const out = [];
    function push(name) {
      const clean = normalizeGroupName(name);
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen[key]) return;
      seen[key] = clean;
      out.push(clean);
    }
    (countdowns || []).forEach(function (c) { push(effectiveGroupName(c)); });
    customGroups.forEach(push);
    out.sort(function (a, b) {
      const aMisc = a.toLowerCase() === DEFAULT_GROUP.toLowerCase();
      const bMisc = b.toLowerCase() === DEFAULT_GROUP.toLowerCase();
      if (aMisc !== bMisc) return aMisc ? 1 : -1;
      return a.localeCompare(b, "vi");
    });
    return out;
  }

  function looksLikeBirthdayGroup(name) {
    return /sinh\s*nh[aậ]t|birthday|bday/i.test(String(name || ""));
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

  function formatDaysLeft(targetDate, todayISO, opts) {
    const effectiveISO = (opts && opts.repeatYearly === true) ? nextYearlyDate(targetDate, todayISO) : targetDate;
    const targetD = Cal.date.parseISODate(effectiveISO);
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
          if (addCountdownOpen) {
            editingCountdownId = null;
            addGroupOpen = false;
            addCountdownGroup = "";
          }
          render(lastHabitsContainer, lastCountdownsContainer, moduleHooks);
          if (addCountdownOpen) {
            const inp = document.getElementById("countdown-add-title");
            if (inp && typeof inp.focus === "function") inp.focus();
          }
        });
      }
    }

    const addGroupBtn = document.getElementById("btn-add-countdown-group");
    if (addGroupBtn) {
      addGroupBtn.disabled = ro;
      addGroupBtn.setAttribute("aria-disabled", String(ro));
      addGroupBtn.setAttribute("aria-expanded", String(addGroupOpen && !ro));
      if (!addGroupBtn.dataset.calBound) {
        addGroupBtn.dataset.calBound = "1";
        addGroupBtn.addEventListener("click", function () {
          if (isReadOnly()) return;
          addGroupOpen = !addGroupOpen;
          if (addGroupOpen) {
            addCountdownOpen = false;
            editingCountdownId = null;
          }
          render(lastHabitsContainer, lastCountdownsContainer, moduleHooks);
          if (addGroupOpen) {
            const inp = document.getElementById("countdown-group-add-input");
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
          if (hasClass(active, "habit-title")) btnCls = ".habit-title";
          else if (hasClass(active, "habit-edit-btn")) btnCls = ".habit-edit-btn";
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
    const out = { addDraft: null, editDraft: null, groupDraft: null, focus: null };
    if (!countdownsEl) return out;
    if (addGroupOpen) {
      const grpForm = countdownsEl.querySelector("#countdown-group-add-form");
      if (grpForm) {
        const grpInp = grpForm.querySelector("#countdown-group-add-input");
        out.groupDraft = grpInp ? grpInp.value : "";
      }
    }
    if (addCountdownOpen) {
      const addForm = countdownsEl.querySelector("#countdown-add-form");
      if (addForm) {
        const titleEl = addForm.querySelector("#countdown-add-title");
        const dateEl = addForm.querySelector("#countdown-add-date");
        const groupEl = addForm.querySelector("#countdown-add-group");
        const yearlyEl = addForm.querySelector("#countdown-add-yearly");
        const colorEl = addForm.querySelector(".inline-color-input");
        out.addDraft = {
          title: titleEl ? titleEl.value : "",
          targetDate: dateEl ? dateEl.value : "",
          group: groupEl ? groupEl.value : "",
          repeatYearly: yearlyEl ? !!yearlyEl.checked : false,
          color: colorEl ? colorEl.value : "#8b7bff"
        };
      }
    }
    if (editingCountdownId) {
      const editForm = countdownsEl.querySelector(".countdown-edit-form");
      if (editForm) {
        const titleEl = editForm.querySelector("input[data-field='title']");
        const dateEl = editForm.querySelector("input[type='date']");
        const groupEl = editForm.querySelector("input[data-field='group']");
        const yearlyEl = editForm.querySelector("input[type='checkbox']");
        const colorEl = editForm.querySelector(".inline-color-input");
        out.editDraft = {
          title: titleEl ? titleEl.value : null,
          targetDate: dateEl ? dateEl.value : null,
          group: groupEl ? groupEl.value : null,
          repeatYearly: yearlyEl ? !!yearlyEl.checked : null,
          color: colorEl ? colorEl.value : null
        };
      }
    }
    if (typeof document !== "undefined" && document.activeElement && countdownsEl.contains(document.activeElement)) {
      const active = document.activeElement;
      const sel = captureSelection(active);
      if (active.id === "countdown-add-title" || active.id === "countdown-add-date" || active.id === "countdown-add-group" || active.id === "countdown-group-add-input") {
        out.focus = { kind: "id", id: active.id, sel: sel };
      } else if (active.closest && active.closest("#countdown-add-form")) {
        if (hasClass(active, "inline-color-input")) out.focus = { kind: "addColor" };
      } else if (active.closest && active.closest(".countdown-edit-form")) {
        if (active.dataset && active.dataset.field === "title") out.focus = { kind: "editTitle", sel: sel };
        else if (active.dataset && active.dataset.field === "group") out.focus = { kind: "editGroup", sel: sel };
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
          let btnCls = ".countdown-edit-btn";
          if (hasClass(active, "countdown-info")) btnCls = ".countdown-info";
          else if (hasClass(active, "countdown-del-btn")) btnCls = ".countdown-del-btn";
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
    } else if (focus.kind === "editTitle" || focus.kind === "editGroup" || focus.kind === "editDate" || focus.kind === "editColor") {
      const f = countdownsEl.querySelector(".countdown-edit-form");
      if (f) {
        const target = focus.kind === "editTitle"
          ? f.querySelector("input[data-field='title']")
          : (focus.kind === "editGroup"
            ? f.querySelector("input[data-field='group']")
            : (focus.kind === "editDate" ? f.querySelector("input[type='date']") : f.querySelector(".inline-color-input")));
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

  function buildGroupAddForm(hooks, draftValue) {
    const form = document.createElement("form");
    form.id = "countdown-group-add-form";
    form.className = "inline-add-form";

    const nameInput = document.createElement("input");
    nameInput.id = "countdown-group-add-input";
    nameInput.type = "text";
    nameInput.maxLength = 32;
    nameInput.required = true;
    nameInput.placeholder = "Tên mục mới (vd: Sinh nhật, Misc)…";
    nameInput.setAttribute("aria-label", "Tên mục sự kiện mới");
    if (typeof draftValue === "string") nameInput.value = draftValue;
    form.appendChild(nameInput);

    const actions = document.createElement("div");
    actions.className = "inline-form-actions";

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary btn-xs";
    saveBtn.textContent = "Tạo mục";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-xs";
    cancelBtn.textContent = "Hủy";
    cancelBtn.addEventListener("click", function () {
      addGroupOpen = false;
      render(lastHabitsContainer, lastCountdownsContainer, hooks);
    });

    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    form.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        addGroupOpen = false;
        render(lastHabitsContainer, lastCountdownsContainer, hooks);
      }
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (isReadOnly()) return;
      const name = normalizeGroupName(nameInput.value);
      if (!name) {
        if (typeof nameInput.focus === "function") nameInput.focus();
        return;
      }
      const exists = customGroups.some(function (g) { return g.toLowerCase() === name.toLowerCase(); });
      if (!exists) customGroups.push(name);
      delete collapsedGroups[name.toLowerCase()];
      addGroupOpen = false;
      addCountdownGroup = name;
      addCountdownOpen = true;
      render(lastHabitsContainer, lastCountdownsContainer, hooks);
      const inp = document.getElementById("countdown-add-title");
      if (inp && typeof inp.focus === "function") inp.focus();
    });

    return form;
  }

  function buildGroupSuggestions(targetInput, existingGroups, onPick) {
    const defaults = ["Sinh nhật", "Misc"];
    const list = [];
    const seen = Object.create(null);
    defaults.concat(existingGroups || []).forEach(function (g) {
      const clean = normalizeGroupName(g);
      if (!clean) return;
      const k = clean.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      list.push(clean);
    });
    const row = document.createElement("div");
    row.className = "countdown-group-chips";
    list.forEach(function (g) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "countdown-group-chip";
      if (normalizeGroupName(targetInput.value).toLowerCase() === g.toLowerCase()) {
        chip.classList.add("active");
      }
      chip.textContent = g;
      chip.addEventListener("click", function () {
        targetInput.value = g;
        const all = row.querySelectorAll(".countdown-group-chip");
        for (let i = 0; i < all.length; i++) {
          all[i].classList.toggle("active", all[i] === chip);
        }
        if (typeof onPick === "function") onPick(g);
      });
      row.appendChild(chip);
    });
    return row;
  }

  function buildCountdownAddForm(hooks, draft, existingGroups) {
    const form = document.createElement("form");
    form.id = "countdown-add-form";
    form.className = "inline-add-form";

    const titleInput = document.createElement("input");
    titleInput.id = "countdown-add-title";
    titleInput.type = "text";
    titleInput.maxLength = 60;
    titleInput.required = true;
    titleInput.placeholder = "Tên sự kiện (vd: Sinh nhật An, Thi giữa kỳ)…";
    titleInput.setAttribute("aria-label", "Tên sự kiện");
    if (draft && typeof draft.title === "string") titleInput.value = draft.title;
    form.appendChild(titleInput);

    const dateInput = document.createElement("input");
    dateInput.id = "countdown-add-date";
    dateInput.type = "date";
    dateInput.required = true;
    dateInput.value = (draft && draft.targetDate) ? draft.targetDate : Cal.date.toISODate(Cal.date.addDays(new Date(), 7));
    dateInput.setAttribute("aria-label", "Ngày sự kiện");
    form.appendChild(dateInput);

    const initialGroup = (draft && typeof draft.group === "string") ? draft.group : addCountdownGroup;
    const groupInput = document.createElement("input");
    groupInput.id = "countdown-add-group";
    groupInput.type = "text";
    groupInput.maxLength = 32;
    groupInput.placeholder = "Mục (vd: Sinh nhật, Misc)";
    groupInput.setAttribute("aria-label", "Mục sự kiện");
    groupInput.value = initialGroup || "";
    form.appendChild(groupInput);

    let yearlyTouched = !!(draft && draft.repeatYearly !== undefined);
    const yearlyLabel = document.createElement("label");
    yearlyLabel.className = "countdown-yearly-toggle";
    const yearlyCb = document.createElement("input");
    yearlyCb.id = "countdown-add-yearly";
    yearlyCb.type = "checkbox";
    yearlyCb.checked = (draft && typeof draft.repeatYearly === "boolean")
      ? draft.repeatYearly
      : looksLikeBirthdayGroup(initialGroup);
    yearlyCb.addEventListener("change", function () { yearlyTouched = true; });
    const yearlyTxt = document.createElement("span");
    yearlyTxt.textContent = "Lặp hằng năm (vd: Sinh nhật)";
    yearlyLabel.appendChild(yearlyCb);
    yearlyLabel.appendChild(yearlyTxt);

    form.appendChild(buildGroupSuggestions(groupInput, existingGroups, function (picked) {
      if (!yearlyTouched) yearlyCb.checked = looksLikeBirthdayGroup(picked);
    }));
    groupInput.addEventListener("input", function () {
      if (!yearlyTouched) yearlyCb.checked = looksLikeBirthdayGroup(groupInput.value);
    });
    form.appendChild(yearlyLabel);

    const picker = createColorPicker((draft && draft.color) || "#8b7bff", "Màu sự kiện");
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
      addCountdownGroup = "";
      render(lastHabitsContainer, lastCountdownsContainer, hooks);
    });

    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    form.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        addCountdownOpen = false;
        addCountdownGroup = "";
        render(lastHabitsContainer, lastCountdownsContainer, hooks);
      }
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (isReadOnly()) return;
      const title = titleInput.value.trim();
      const targetDate = dateInput.value;
      const group = normalizeGroupName(groupInput.value);
      if (!title || !Cal.date.parseISODate(targetDate)) {
        if (!title && typeof titleInput.focus === "function") titleInput.focus();
        else if (typeof dateInput.focus === "function") dateInput.focus();
        return;
      }
      const payload = {
        title: title,
        targetDate: targetDate,
        color: picker.getValue()
      };
      if (group && group.toLowerCase() !== DEFAULT_GROUP.toLowerCase()) payload.group = group;
      if (yearlyCb.checked) payload.repeatYearly = true;
      const created = Cal.store.addCountdown(payload);
      if (!created) {
        const reason = Cal.store.lastSaveReason && Cal.store.lastSaveReason();
        showToast(reason === "quota" ? "Bộ nhớ trình duyệt đã đầy" : "Không thể thêm sự kiện", "error");
        return;
      }
      if (group) delete collapsedGroups[group.toLowerCase()];
      addCountdownOpen = false;
      addCountdownGroup = "";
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
      const isExpanded = expandedHabitIds.has(h.id);

      const item = document.createElement("div");
      item.setAttribute("class", "habit-item");
      if (checked) item.classList.add("checked");
      if (isExpanded) item.classList.add("expanded");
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
      titleEl.title = h.title;
      titleEl.setAttribute("data-full-text", h.title);
      titleEl.setAttribute("role", "button");
      titleEl.setAttribute("tabindex", "0");
      titleEl.setAttribute("aria-expanded", String(isExpanded));
      titleEl.setAttribute("aria-label", (isExpanded ? "Thu gọn: " : "Xem đầy đủ: ") + h.title);
      titleEl.addEventListener("click", function (e) {
        if (typeof e.stopPropagation === "function") e.stopPropagation();
        toggleExpandedSet(expandedHabitIds, h.id, item, titleEl, h.title);
      });
      titleEl.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          if (typeof e.preventDefault === "function") e.preventDefault();
          if (typeof e.stopPropagation === "function") e.stopPropagation();
          toggleExpandedSet(expandedHabitIds, h.id, item, titleEl, h.title);
        }
      });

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
          expandedHabitIds.delete(h.id);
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

  function renderCountdownCard(c, todayISO, ro, preserved, hooks, existingGroups) {
    const isYearly = c.repeatYearly === true;
    const effectiveISO = isYearly ? nextYearlyDate(c.targetDate, todayISO) : c.targetDate;
    const targetD = Cal.date.parseISODate(effectiveISO);
    const todayD = Cal.date.parseISODate(todayISO);
    const diff = (targetD && todayD) ? Cal.date.daysBetween(todayD, targetD) : 0;

    const isExpanded = expandedCountdownIds.has(c.id);
    const card = document.createElement("div");
    card.setAttribute("class", "countdown-card");
    if (diff === 0) card.classList.add("is-today");
    else if (diff < 0) card.classList.add("is-past");
    if (isExpanded) card.classList.add("expanded");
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
    info.setAttribute("role", "button");
    info.setAttribute("tabindex", "0");
    info.setAttribute("aria-expanded", String(isExpanded));
    info.setAttribute("aria-label", (isExpanded ? "Thu gọn: " : "Xem đầy đủ: ") + c.title);
    info.addEventListener("click", function (e) {
      if (typeof e.stopPropagation === "function") e.stopPropagation();
      toggleExpandedSet(expandedCountdownIds, c.id, card, info, c.title);
    });
    info.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        if (typeof e.preventDefault === "function") e.preventDefault();
        if (typeof e.stopPropagation === "function") e.stopPropagation();
        toggleExpandedSet(expandedCountdownIds, c.id, card, info, c.title);
      }
    });

    const line = document.createElement("div");
    line.className = "countdown-line";

    const dateEl = document.createElement("span");
    dateEl.className = "countdown-date";
    dateEl.textContent = formatDateShortYY(c.targetDate);
    dateEl.title = formatDateDisplay(c.targetDate);

    const sepEl = document.createElement("span");
    sepEl.className = "countdown-sep";
    sepEl.textContent = " - ";
    sepEl.setAttribute("aria-hidden", "true");

    const titleEl = document.createElement("span");
    titleEl.className = "countdown-title";
    titleEl.textContent = c.title;
    titleEl.title = c.title;
    titleEl.setAttribute("data-full-text", c.title);

    line.appendChild(dateEl);
    line.appendChild(sepEl);
    line.appendChild(titleEl);

    const meta = document.createElement("div");
    meta.className = "countdown-meta";

    const badge = document.createElement("span");
    badge.className = "countdown-badge";
    badge.textContent = formatDaysLeft(c.targetDate, todayISO, isYearly ? { repeatYearly: true } : null);
    meta.appendChild(badge);

    if (isYearly) {
      const yearlyTag = document.createElement("span");
      yearlyTag.className = "countdown-yearly-tag";
      yearlyTag.textContent = "↻ Hằng năm";
      yearlyTag.title = "Tự động đếm tới ngày này hằng năm";
      meta.appendChild(yearlyTag);
    }

    info.appendChild(line);
    info.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "countdown-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "countdown-edit-btn icon-btn-xs";
    editBtn.disabled = ro;
    editBtn.title = "Sửa sự kiện";
    editBtn.setAttribute("aria-label", "Sửa " + c.title);
    appendIcon(editBtn, "edit", "✎", { size: 12 });
    editBtn.addEventListener("click", function () {
      if (isReadOnly()) return;
      editingCountdownId = editingCountdownId === c.id ? null : c.id;
      addCountdownOpen = false;
      addGroupOpen = false;
      render(lastHabitsContainer, lastCountdownsContainer, hooks);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "countdown-del-btn icon-btn-xs";
    delBtn.disabled = ro;
    delBtn.title = "Xóa sự kiện";
    delBtn.setAttribute("aria-label", "Xóa " + c.title);
    appendIcon(delBtn, "trash", "×", { size: 12 });
    delBtn.addEventListener("click", function () {
      if (isReadOnly()) return;
      const undo = typeof Cal.store.undoPoint === "function" ? Cal.store.undoPoint() : null;
      if (Cal.store.deleteCountdown(c.id)) {
        expandedCountdownIds.delete(c.id);
        if (editingCountdownId === c.id) editingCountdownId = null;
        if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
        if (Cal.toast && typeof Cal.toast.show === "function") {
          Cal.toast.show("Đã xóa sự kiện \"" + c.title + "\"", {
            type: "info",
            timeout: 10000,
            actionLabel: undo ? "Hoàn tác" : undefined,
            onAction: undo ? function () {
              if (undo()) {
                if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
                Cal.toast.show("Đã hoàn tác xóa sự kiện", { type: "success" });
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
      editTitle.dataset.field = "title";
      editTitle.maxLength = 60;
      editTitle.required = true;
      editTitle.value = (preserved.editDraft && preserved.editDraft.title !== null) ? preserved.editDraft.title : c.title;
      editTitle.setAttribute("aria-label", "Sửa tên sự kiện");
      editForm.appendChild(editTitle);

      const editDate = document.createElement("input");
      editDate.type = "date";
      editDate.required = true;
      editDate.value = (preserved.editDraft && preserved.editDraft.targetDate !== null) ? preserved.editDraft.targetDate : c.targetDate;
      editDate.setAttribute("aria-label", "Sửa ngày sự kiện");
      editForm.appendChild(editDate);

      const editGroup = document.createElement("input");
      editGroup.type = "text";
      editGroup.dataset.field = "group";
      editGroup.maxLength = 32;
      editGroup.placeholder = "Mục (vd: Sinh nhật, Misc)";
      editGroup.setAttribute("aria-label", "Sửa mục sự kiện");
      editGroup.value = (preserved.editDraft && preserved.editDraft.group !== null) ? preserved.editDraft.group : (c.group || "");
      editForm.appendChild(editGroup);
      editForm.appendChild(buildGroupSuggestions(editGroup, existingGroups));

      const editYearlyLabel = document.createElement("label");
      editYearlyLabel.className = "countdown-yearly-toggle";
      const editYearlyCb = document.createElement("input");
      editYearlyCb.type = "checkbox";
      editYearlyCb.checked = (preserved.editDraft && preserved.editDraft.repeatYearly !== null)
        ? preserved.editDraft.repeatYearly
        : isYearly;
      const editYearlyTxt = document.createElement("span");
      editYearlyTxt.textContent = "Lặp hằng năm";
      editYearlyLabel.appendChild(editYearlyCb);
      editYearlyLabel.appendChild(editYearlyTxt);
      editForm.appendChild(editYearlyLabel);

      const picker = createColorPicker((preserved.editDraft && preserved.editDraft.color) || c.color, "Sửa màu sự kiện");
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
        const nextGroup = normalizeGroupName(editGroup.value);
        if (!nextTitle || !Cal.date.parseISODate(nextDate)) {
          if (!nextTitle && typeof editTitle.focus === "function") editTitle.focus();
          else if (typeof editDate.focus === "function") editDate.focus();
          return;
        }
        const updated = Cal.store.updateCountdown(c.id, {
          title: nextTitle,
          targetDate: nextDate,
          group: (nextGroup && nextGroup.toLowerCase() !== DEFAULT_GROUP.toLowerCase()) ? nextGroup : "",
          repeatYearly: !!editYearlyCb.checked,
          color: picker.getValue()
        });
        if (!updated) {
          showToast("Không thể cập nhật sự kiện", "error");
          return;
        }
        editingCountdownId = null;
        if (shouldSelfRender(hooks)) render(lastHabitsContainer, lastCountdownsContainer, hooks);
      });

      card.appendChild(editForm);
    }

    return card;
  }

  function renderCountdowns(countdownsEl, hooks) {
    if (!countdownsEl) return;
    const preserved = captureCountdownDraftAndFocus(countdownsEl);
    clearEl(countdownsEl);
    const ro = isReadOnly();
    if (ro) {
      addCountdownOpen = false;
      addGroupOpen = false;
      editingCountdownId = null;
    }

    const countdowns = Cal.store && typeof Cal.store.getCountdowns === "function" ? Cal.store.getCountdowns() : [];
    const todayISO = todayStr();
    const groups = collectGroupNames(countdowns);

    if (addGroupOpen && !ro) {
      countdownsEl.appendChild(buildGroupAddForm(hooks, preserved.groupDraft));
    }
    if (addCountdownOpen && !ro) {
      countdownsEl.appendChild(buildCountdownAddForm(hooks, preserved.addDraft, groups));
    }

    if (countdowns.length === 0 && customGroups.length === 0 && !addCountdownOpen && !addGroupOpen) {
      const empty = document.createElement("div");
      empty.className = "sidebar-empty";
      empty.textContent = "Chưa có sự kiện nào";
      countdownsEl.appendChild(empty);
      restoreCountdownFocus(countdownsEl, preserved.focus);
      return;
    }

    const byGroup = Object.create(null);
    groups.forEach(function (g) { byGroup[g.toLowerCase()] = { name: g, items: [] }; });
    countdowns.forEach(function (c) {
      const g = effectiveGroupName(c);
      const key = g.toLowerCase();
      if (!byGroup[key]) byGroup[key] = { name: g, items: [] };
      byGroup[key].items.push(c);
    });

    const todayD = Cal.date.parseISODate(todayISO);
    function sortWeight(c) {
      const eff = c.repeatYearly === true ? nextYearlyDate(c.targetDate, todayISO) : c.targetDate;
      const d = Cal.date.parseISODate(eff);
      const diff = (d && todayD) ? Cal.date.daysBetween(todayD, d) : 0;
      return diff >= 0 ? diff : (1000000 - diff);
    }

    groups.forEach(function (gName) {
      const key = gName.toLowerCase();
      const bucket = byGroup[key];
      if (!bucket) return;
      bucket.items.sort(function (a, b) { return sortWeight(a) - sortWeight(b); });

      const groupWrap = document.createElement("div");
      const isCollapsed = collapsedGroups[key] === true;
      groupWrap.className = "countdown-group";
      if (isCollapsed) groupWrap.classList.add("collapsed");
      groupWrap.dataset.group = bucket.name;

      const head = document.createElement("div");
      head.className = "countdown-group-head";

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "countdown-group-toggle";
      toggleBtn.setAttribute("aria-expanded", String(!isCollapsed));

      const caret = document.createElement("span");
      caret.className = "countdown-group-caret";
      caret.textContent = isCollapsed ? "▸" : "▾";
      caret.setAttribute("aria-hidden", "true");

      const nameEl = document.createElement("span");
      nameEl.className = "countdown-group-name";
      nameEl.textContent = bucket.name;
      nameEl.title = bucket.name;
      nameEl.setAttribute("data-full-text", bucket.name);

      const countEl = document.createElement("span");
      countEl.className = "countdown-group-count";
      countEl.textContent = String(bucket.items.length);

      toggleBtn.appendChild(caret);
      toggleBtn.appendChild(nameEl);
      toggleBtn.appendChild(countEl);
      toggleBtn.addEventListener("click", function () {
        collapsedGroups[key] = !collapsedGroups[key];
        render(lastHabitsContainer, lastCountdownsContainer, hooks);
      });
      head.appendChild(toggleBtn);

      if (!ro) {
        const groupAddBtn = document.createElement("button");
        groupAddBtn.type = "button";
        groupAddBtn.className = "countdown-group-add icon-btn-xs";
        groupAddBtn.title = "Thêm vào mục " + bucket.name;
        groupAddBtn.setAttribute("aria-label", "Thêm vào mục " + bucket.name);
        appendIcon(groupAddBtn, "plus", "+", { size: 11 });
        groupAddBtn.addEventListener("click", function (e) {
          e.stopPropagation();
          delete collapsedGroups[key];
          addGroupOpen = false;
          editingCountdownId = null;
          addCountdownGroup = bucket.name;
          addCountdownOpen = true;
          render(lastHabitsContainer, lastCountdownsContainer, hooks);
          const inp = document.getElementById("countdown-add-title");
          if (inp && typeof inp.focus === "function") inp.focus();
        });
        head.appendChild(groupAddBtn);
      }

      groupWrap.appendChild(head);

      if (!isCollapsed) {
        const itemsWrap = document.createElement("div");
        itemsWrap.className = "countdown-group-items";
        if (bucket.items.length === 0) {
          const emptyGrp = document.createElement("div");
          emptyGrp.className = "countdown-group-empty";
          emptyGrp.textContent = "Chưa có mục nào — bấm + để thêm";
          itemsWrap.appendChild(emptyGrp);
        } else {
          bucket.items.forEach(function (c) {
            itemsWrap.appendChild(renderCountdownCard(c, todayISO, ro, preserved, hooks, groups));
          });
        }
        groupWrap.appendChild(itemsWrap);
      }

      countdownsEl.appendChild(groupWrap);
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
    formatDaysLeft: formatDaysLeft,
    nextYearlyDate: nextYearlyDate,
    formatDateShortYY: formatDateShortYY
  };
})();
