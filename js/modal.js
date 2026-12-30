(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  let root = null;
  let currentEventId = null;
  let currentOccDate = null;
  let mode = "view";
  let draft = null;
  let releaseTrap = null; // nhả bẫy focus của phiên hộp thoại đang mở

  const hooks = { onSfx: null, onCancelGhost: null };

  const MAX_TITLE_LENGTH = 120;
  const MAX_DESC_LENGTH = 2000;
  const WEEKDAY_NAMES = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

  const FMT_MODAL_DATE_VN = new Intl.DateTimeFormat("vi-VN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });

  function setHooks(nextHooks) {
    if (!nextHooks || typeof nextHooks !== "object") return;
    if ("onSfx" in nextHooks) hooks.onSfx = typeof nextHooks.onSfx === "function" ? nextHooks.onSfx : null;
    if ("onCancelGhost" in nextHooks) hooks.onCancelGhost = typeof nextHooks.onCancelGhost === "function" ? nextHooks.onCancelGhost : null;
  }

  function playSfx(name) {
    if (typeof hooks.onSfx === "function") hooks.onSfx(name);
  }

  function cancelGhost() {
    if (typeof hooks.onCancelGhost === "function") hooks.onCancelGhost();
  }

  // Fallback phòng vệ khi modal.js chạy cô lập trong test chưa nạp js/event-form.js.
  function fallbackDaysBetween(a, b) {
    const da = Cal.date.parseISODate(a), db = Cal.date.parseISODate(b);
    return da && db ? Cal.date.daysBetween(da, db) : 0;
  }

  function fallbackShiftISO(iso, days) {
    const d = Cal.date.parseISODate(iso);
    return d ? Cal.date.toISODate(Cal.date.addDays(d, days)) : iso;
  }

  function fallbackFormatDateShort(isoDate) {
    const d = Cal.date.parseISODate(isoDate);
    if (!d) return isoDate;
    return Cal.date.pad(d.getDate()) + "/" + Cal.date.pad(d.getMonth() + 1) + "/" + d.getFullYear();
  }

  function fallbackShiftEnd(start, oldStart, oldEnd, date, endDate, opts) {
    const o = opts || {};
    if (o.userEditedEnd || o.allDay) return null;
    const sMin = Cal.date.parseTime(start);
    const base = o.base;
    if (sMin === null || !base || base.minutes <= 0) return null;
    let curSpan = typeof o.spanDays === "number" ? o.spanDays : base.spanDays;
    let endMin = sMin + base.minutes;
    let endDateChanged = false;
    if (base.spanDays === 0) {
      endMin = Math.min(endMin, 23 * 60 + 59);
    } else {
      const days = Math.floor(endMin / 1440);
      if (days !== curSpan) {
        if (o.userEditedEndDate) return null;
        curSpan = days;
        endDateChanged = true;
      }
      endMin = ((endMin % 1440) + 1440) % 1440;
    }
    return { end: Cal.date.toTime(endMin), endDate: fallbackShiftISO(date, curSpan), spanDays: curSpan, endDateChanged: endDateChanged };
  }

  function fallbackBuildRecurrence(recIn, master, effScope, baseDateObj, errors) {
    if (effScope === "single" || !recIn || !recIn.freq || recIn.freq === "none") return null;
    const interval = parseInt(recIn.interval, 10);
    const intervalValid = Number.isInteger(interval) && interval >= 1 && interval <= 365;
    if (!intervalValid) errors.push({ field: "recurrenceInterval", message: "Lặp mỗi phải là số nguyên từ 1 đến 365" });
    const rec = { freq: recIn.freq, interval: intervalValid ? interval : 1 };
    if (recIn.freq === "weekly") rec.byWeekdays = Array.isArray(recIn.byWeekdays) ? recIn.byWeekdays.slice() : [];
    const endMode = recIn.endMode || (recIn.until ? "until" : (recIn.count ? "count" : "never"));
    if (endMode === "until") {
      const udDate = Cal.date.parseISODate(recIn.until);
      if (!udDate) errors.push({ field: "recurrenceUntil", message: "Ngày kết thúc không hợp lệ" });
      else if (baseDateObj && udDate.getTime() < baseDateObj.getTime()) errors.push({ field: "recurrenceUntil", message: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu" });
      else rec.until = recIn.until;
    } else if (endMode === "count") {
      const cnt = parseInt(recIn.count, 10);
      if (!Number.isInteger(cnt) || cnt < 1 || cnt > 999) errors.push({ field: "recurrenceCount", message: "Số lần lặp phải từ 1 đến 999" });
      else { rec.count = cnt; rec.until = null; }
    } else {
      rec.until = null;
    }
    if (master && master.recurrence && Array.isArray(master.recurrence.exdates) && master.recurrence.exdates.length > 0) {
      rec.exdates = master.recurrence.exdates.slice();
    }
    return rec;
  }

  function fallbackBuildPatch(state) {
    const isEdit = state.mode === "edit";
    const master = state.masterEvent || null;
    const norm = state.scope === "occurrence" || state.scope === "single" ? "single"
      : (state.scope === "following" || state.scope === "future" ? "future" : (state.scope === "series" ? "series" : null));
    const effScope = (isEdit && master && master.recurrence && state.occDate) ? (norm || "series") : null;
    const errors = [];
    const title = typeof state.title === "string" ? state.title.trim() : "";
    if (!title) errors.push({ field: "title", message: "Tiêu đề không được để trống" });
    else if (title.length > MAX_TITLE_LENGTH) errors.push({ field: "title", message: "Tiêu đề tối đa " + MAX_TITLE_LENGTH + " ký tự" });

    const date = state.date;
    const baseDateObj = Cal.date.parseISODate(date);
    if (!baseDateObj) errors.push({ field: "date", message: "Ngày không hợp lệ" });
    const endDate = (state.endDate && state.endDate !== date) ? state.endDate : null;
    let isMultiDay = false;
    if (endDate) {
      const endDateObj = Cal.date.parseISODate(endDate);
      if (!endDateObj || (baseDateObj && endDateObj.getTime() < baseDateObj.getTime())) {
        errors.push({ field: "endDate", message: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu" });
      } else isMultiDay = true;
    }
    const isPoint = state.pointInTime === true;
    const isAllDay = !isPoint && state.allDay === true;
    const start = isAllDay ? "00:00" : state.start;
    const end = isAllDay ? "23:59" : (isPoint ? start : state.end);
    if (!isAllDay) {
      const sMin = Cal.date.parseTime(start), eMin = Cal.date.parseTime(end);
      if (sMin === null) errors.push({ field: "start", message: isPoint ? "Giờ nhắc không hợp lệ" : "Giờ bắt đầu không hợp lệ" });
      if (!isPoint) {
        if (eMin === null) errors.push({ field: "end", message: "Giờ kết thúc không hợp lệ" });
        if (sMin !== null && eMin !== null && !isMultiDay && eMin <= sMin) {
          errors.push({ field: "end", message: "Giờ kết thúc phải sau giờ bắt đầu" });
        }
      }
    }
    const description = typeof state.description === "string" ? state.description : "";
    if (description.length > MAX_DESC_LENGTH) errors.push({ field: "description", message: "Mô tả tối đa " + MAX_DESC_LENGTH + " ký tự" });
    const recurrence = fallbackBuildRecurrence(state.recurrence, master, effScope, baseDateObj, errors);
    if (errors.length > 0) return { ok: false, error: errors[0].message, field: errors[0].field, errors: errors };
    const action = !isEdit ? (state.taskId ? "scheduleTask" : "create")
      : (effScope === "single" ? "detachOccurrence" : (effScope === "future" ? "splitSeries" : "update"));
    const patch = { title: title, date: date, endDate: isPoint ? null : endDate, allDay: isAllDay, start: start, end: end, categoryId: state.categoryId, description: description, recurrence: recurrence };
    if (state.pointInTime !== undefined || (master && master.pointInTime === true)) patch.pointInTime = isPoint;
    if (state.reminderMin !== undefined) patch.reminderMin = state.reminderMin === "" ? null : state.reminderMin;
    return { ok: true, action: action, scope: effScope, occDate: state.occDate || null, patch: patch };
  }

  function getEventForm() {
    if (Cal.eventForm) return Cal.eventForm;
    return {
      MAX_TITLE_LENGTH: MAX_TITLE_LENGTH,
      MAX_DESC_LENGTH: MAX_DESC_LENGTH,
      WEEKDAY_NAMES: WEEKDAY_NAMES,
      WEEKDAY_ORDER: WEEKDAY_ORDER,
      daysBetweenISO: fallbackDaysBetween,
      shiftISO: fallbackShiftISO,
      formatDateShort: fallbackFormatDateShort,
      formatDuration: function (s, e) {
        const sm = Cal.date.parseTime(s), em = Cal.date.parseTime(e);
        if (sm === null || em === null || em <= sm) return "";
        const h = Math.floor((em - sm) / 60), m = (em - sm) % 60;
        if (h > 0 && m > 0) return h + " giờ " + m + " phút";
        return h > 0 ? h + " giờ" : m + " phút";
      },
      describeRecurrence: function (r) {
        if (!r) return "";
        const unit = r.freq === "daily" ? "ngày" : r.freq === "weekly" ? "tuần" : r.freq === "yearly" ? "năm" : "tháng";
        let text = (r.freq === "weekly" && Array.isArray(r.byWeekdays) && r.byWeekdays.length > 0)
          ? ("↻ Lặp " + (r.interval === 1 ? "hàng tuần" : "mỗi " + r.interval + " tuần") + " (" + WEEKDAY_ORDER.filter(function (d) { return r.byWeekdays.indexOf(d) !== -1; }).map(function (d) { return WEEKDAY_NAMES[d]; }).join(", ") + ")")
          : ((r.interval === 1 && r.freq === "yearly") ? "↻ Lặp hàng năm" : "↻ Lặp mỗi " + r.interval + " " + unit);
        if (r.until) text += ", đến " + fallbackFormatDateShort(r.until);
        else if (r.count) text += ", " + r.count + " lần";
        return text;
      },
      defaultUntilDate: function (baseISO) {
        const d = Cal.date.parseISODate(baseISO);
        return d ? Cal.date.toISODate(Cal.date.addMonths(d, 1)) : "";
      },
      computeSpanDays: function (a, b) { return b ? Math.max(0, fallbackDaysBetween(a, b)) : 0; },
      computeDurationBase: function (s, e, span) {
        const sm = Cal.date.parseTime(s), em = Cal.date.parseTime(e);
        return (sm === null || em === null) ? null : { spanDays: span, minutes: span * 1440 + em - sm };
      },
      scopeDateDefaults: function (scope, masterDate, occDate, span) {
        const isSingle = scope === "occurrence" || scope === "single";
        const isFuture = scope === "following" || scope === "future";
        const date = (isSingle || isFuture) ? (occDate || masterDate) : masterDate;
        return { date: date, endDate: fallbackShiftISO(date, span), showRecurrence: !isSingle };
      },
      shiftEndTimeOnStartChange: fallbackShiftEnd,
      buildEventPatch: fallbackBuildPatch
    };
  }

  function ensureRoot() {
    if (root) return root;
    root = document.getElementById("modal-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "modal-root";
      root.className = "modal-root hidden";
      document.body.appendChild(root);
    }
    return root;
  }

  // Dọn khung để vẽ hộp mới. Bẫy focus đặt trên khung (không đổi khi vẽ lại), mỗi phiên một lần,
  // nên chuyển hộp xem → form vẫn nhớ đúng phần tử đã mở hộp đầu tiên.
  function beginBox() {
    ensureRoot();
    if (!releaseTrap) releaseTrap = Cal.dialog.trap(root);
    root.classList.remove("hidden");
    root.innerHTML = "";
  }

  function close() {
    if (!root) return;
    root.classList.add("hidden");
    root.innerHTML = "";
    currentEventId = null;
    currentOccDate = null;
    mode = "view";
    draft = null;
    // Trả focus sau cùng, khi hộp đã ẩn.
    const release = releaseTrap;
    releaseTrap = null;
    if (release) release();
  }

  function findEvent(id) {
    return Cal.store.allEvents().find(function (e) { return e.id === id; }) || null;
  }

  // Sự kiện (hoặc buổi) đang mở đã bị xóa từ máy khác hay tab khác: đóng gọn và nói đúng nguyên nhân.
  function closeGone(message) {
    close();
    Cal.toast.show(message || "Sự kiện này đã bị xóa ở nơi khác.", { type: "error" });
  }

  function createModalShell(labelledBy, extraBoxClass, onBackdrop) {
    beginBox();
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.addEventListener("click", onBackdrop || close);
    const box = document.createElement("div");
    box.className = extraBoxClass ? ("modal-box " + extraBoxClass) : "modal-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", labelledBy);
    return { backdrop: backdrop, box: box };
  }

  function openNew(prefill) {
    prefill = prefill || {};
    mode = "new";
    currentEventId = null;
    currentOccDate = null;
    draft = {
      title: prefill.title || "",
      date: prefill.date,
      start: prefill.start,
      end: prefill.end,
      allDay: prefill.allDay === true,
      pointInTime: prefill.pointInTime === true,
      reminderMin: prefill.reminderMin !== undefined ? prefill.reminderMin : (prefill.pointInTime === true ? 0 : undefined),
      categoryId: prefill.categoryId || "work",
      description: prefill.description || "",
      taskId: prefill.taskId || null
    };
    renderForm();
  }

  function openView(id, occDate) {
    const ev = findEvent(id);
    if (!ev) return;
    mode = "view";
    currentEventId = id;
    currentOccDate = occDate || null;
    draft = Object.assign({}, ev);
    renderView(ev);
  }

  function formatDateVN(isoDate) {
    const d = Cal.date.parseISODate(isoDate);
    if (!d) return isoDate;
    return FMT_MODAL_DATE_VN.format(d);
  }

  function showSaveFailure() {
    const reason = typeof Cal.store.lastSaveReason === "function" ? Cal.store.lastSaveReason() : null;
    if (typeof Cal.toast === "undefined") return;
    if (reason === "quota") {
      Cal.toast.show("Không lưu được: bộ nhớ trình duyệt đã đầy.", { type: "error" });
    } else if (reason === "readonly") {
      Cal.toast.show("Không lưu: chế độ chỉ đọc.", { type: "error" });
    } else if (reason === "backup") {
      Cal.toast.show("Không tạo được bản sao lưu nên chưa xóa gì. Hãy xuất JSON hoặc giải phóng bộ nhớ trình duyệt rồi thử lại.", { type: "error" });
    } else {
      Cal.toast.show("Không lưu được sự kiện (dữ liệu lỗi).", { type: "error" });
    }
  }

  function getCats() {
    return (Cal.store && typeof Cal.store.getCategories === "function") ? Cal.store.getCategories() : Cal.store.CATEGORIES;
  }

  function formatReminderLabel(mins) {
    if (mins === null || mins === undefined) return "";
    if (mins === 0) return "Nhắc đúng giờ";
    if (mins >= 60 && mins % 60 === 0) return "Nhắc trước " + (mins / 60) + " giờ";
    return "Nhắc trước " + mins + " phút";
  }

  function formatEventMeta(ev, shownDate, ef) {
    if (ev.pointInTime) {
      return formatDateVN(shownDate) + " · " + ev.start + " · Nhắc hẹn";
    }
    const hasEndDate = ev.endDate && ev.endDate > ev.date;
    const shownEndDate = hasEndDate ? ef.shiftISO(shownDate, ef.daysBetweenISO(ev.date, ev.endDate)) : null;
    if (ev.allDay) {
      return hasEndDate
        ? (formatDateVN(shownDate) + " → " + formatDateVN(shownEndDate) + " · Cả ngày")
        : (formatDateVN(shownDate) + " · Cả ngày");
    }
    if (hasEndDate) {
      return formatDateVN(shownDate) + " " + ev.start + " → " + formatDateVN(shownEndDate) + " " + ev.end;
    }
    return formatDateVN(shownDate) + "  " + ev.start + " – " + ev.end + " (" + ef.formatDuration(ev.start, ev.end) + ")";
  }

  function buildViewActions(ev, actions, ef) {
    function deleteWhole() {
      const snapEv = Object.assign({}, ev);
      const id = currentEventId;
      if (!findEvent(id)) { closeGone(); return; }
      const ok = Cal.store.deleteEvent(id);
      close();
      if (ok) {
        Cal.toast.show("Đã xóa sự kiện", {
          type: "info",
          timeout: 8000,
          actionLabel: "Hoàn tác",
          onAction: function () { Cal.store.restoreEvent(snapEv); }
        });
      }
    }

    function buildDefaultActions() {
      actions.innerHTML = "";
      const readOnly = typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly();
      if (!readOnly) {
        if ((ev.taskId || ev.pointInTime) && typeof Cal.store.toggleEventCompleted === "function") {
          const isOccDone = ev.recurrence && currentOccDate && Array.isArray(ev.recurrence.doneDates)
            ? ev.recurrence.doneDates.indexOf(currentOccDate) !== -1
            : ev.completed === true;
          const toggleBtn = document.createElement("button");
          toggleBtn.type = "button";
          toggleBtn.className = "btn modal-task-toggle-btn" + (isOccDone ? " completed" : "");
          toggleBtn.setAttribute("aria-pressed", isOccDone ? "true" : "false");
          toggleBtn.textContent = isOccDone ? "Đã hoàn thành (Bỏ đánh dấu)" : "Đánh dấu hoàn thành";
          toggleBtn.addEventListener("click", function () {
            if (!findEvent(ev.id)) { closeGone(); return; }
            const updated = ev.recurrence && currentOccDate
              ? Cal.store.toggleEventCompleted(ev.id, currentOccDate)
              : Cal.store.toggleEventCompleted(ev.id);
            if (!updated) { showSaveFailure(); return; }
            playSfx("check");
            ev = updated;
            draft = Object.assign({}, updated);
            renderView(updated);
          });
          actions.appendChild(toggleBtn);
        }
        const editBtn = document.createElement("button");
        editBtn.textContent = "Sửa";
        editBtn.className = "btn";
        editBtn.addEventListener("click", function () {
          const live = findEvent(currentEventId);
          if (!live) { closeGone(); return; }
          draft = Object.assign({}, live);
          mode = "edit";
          renderForm();
        });
        const delBtn = document.createElement("button");
        delBtn.textContent = "Xóa";
        delBtn.className = "btn btn-danger";
        delBtn.addEventListener("click", function () {
          if (ev.recurrence) buildDeleteOptions();
          else deleteWhole();
        });
        actions.appendChild(editBtn);
        actions.appendChild(delBtn);
      }
      if (Cal.ics && typeof Cal.ics.downloadEventICS === "function") {
        const icsBtn = document.createElement("button");
        icsBtn.type = "button";
        icsBtn.className = "btn modal-ics-btn";
        icsBtn.textContent = "Lưu vào lịch máy (.ics)";
        icsBtn.addEventListener("click", function () {
          const res = Cal.ics.downloadEventICS(ev);
          if (Cal.toast && res && res.ok) {
            Cal.toast.show("Đã tải file lịch " + res.filename, { type: "success" });
          }
        });
        actions.appendChild(icsBtn);
      }
      const closeBtn = document.createElement("button");
      closeBtn.textContent = "Đóng";
      closeBtn.className = "btn";
      closeBtn.addEventListener("click", close);
      actions.appendChild(closeBtn);
      const firstBtn = actions.querySelector("button");
      if (firstBtn) firstBtn.focus();
    }

    function buildDeleteOptions() {
      actions.innerHTML = "";
      const iso = currentOccDate || ev.date;
      const id = currentEventId;

      const onlyBtn = document.createElement("button");
      onlyBtn.textContent = "Xóa chỉ ngày này";
      onlyBtn.className = "btn btn-danger";
      onlyBtn.addEventListener("click", function () {
        if (!findEvent(id)) { closeGone(); return; }
        const ok = Cal.store.excludeOccurrence(id, iso);
        close();
        if (ok) {
          Cal.toast.show("Đã xóa sự kiện ngày " + ef.formatDateShort(iso), {
            type: "info",
            timeout: 8000,
            actionLabel: "Hoàn tác",
            onAction: function () { Cal.store.unexcludeOccurrence(id, iso); }
          });
        }
      });
      const allBtn = document.createElement("button");
      allBtn.textContent = "Xóa toàn bộ chuỗi";
      allBtn.className = "btn btn-danger";
      allBtn.addEventListener("click", deleteWhole);
      const cancelBtn = document.createElement("button");
      cancelBtn.textContent = "Hủy";
      cancelBtn.className = "btn";
      cancelBtn.addEventListener("click", buildDefaultActions);
      actions.appendChild(onlyBtn);
      actions.appendChild(allBtn);
      actions.appendChild(cancelBtn);
      onlyBtn.focus();
    }

    buildDefaultActions();
  }

  function renderView(ev) {
    const ef = getEventForm();
    const shell = createModalShell("modal-view-title", "", close);
    const box = shell.box;

    const title = document.createElement("h3");
    title.id = "modal-view-title";
    title.textContent = ev.title;
    box.appendChild(title);

    const shownDate = currentOccDate || ev.date;
    const meta = document.createElement("div");
    meta.className = "modal-meta";
    meta.textContent = formatEventMeta(ev, shownDate, ef);
    box.appendChild(meta);

    const showLunar = Cal.lunar && (!(Cal.store && typeof Cal.store.getSettings === "function") || Cal.store.getSettings().showLunar !== false);
    if (showLunar) {
      const lunar = Cal.lunar.fromISODate(shownDate);
      if (lunar) {
        const lunarEl = document.createElement("div");
        lunarEl.className = "modal-lunar";
        lunarEl.textContent = "Âm lịch: " + Cal.lunar.formatFull(lunar);
        box.appendChild(lunarEl);
      }
    }

    if (ev.recurrence) {
      const rec = document.createElement("div");
      rec.className = "modal-recurrence";
      rec.textContent = ef.describeRecurrence(ev.recurrence);
      box.appendChild(rec);
    }

    if (typeof ev.reminderMin === "number" && ev.reminderMin >= 0) {
      const remEl = document.createElement("div");
      remEl.className = "modal-reminder";
      remEl.textContent = "🔔 " + formatReminderLabel(ev.reminderMin);
      box.appendChild(remEl);
    }

    const cat = document.createElement("div");
    cat.className = "modal-cat";
    const c = getCats().find(function (x) { return x.id === ev.categoryId; });
    const dot = document.createElement("span");
    dot.className = "cat-dot";
    if (c) {
      dot.style.background = c.color;
      dot.style.borderColor = c.color;
      cat.appendChild(dot);
      cat.appendChild(document.createTextNode(" " + c.name));
    } else {
      cat.textContent = ev.categoryId;
    }
    box.appendChild(cat);

    if (ev.description) {
      const desc = document.createElement("div");
      desc.className = "modal-desc";
      desc.textContent = ev.description;
      box.appendChild(desc);
    }

    const actions = document.createElement("div");
    actions.className = "modal-actions";
    buildViewActions(ev, actions, ef);
    box.appendChild(actions);

    root.appendChild(shell.backdrop);
    root.appendChild(box);
    root.onkeydown = function (e) { if (e.key === "Escape") close(); };
  }

  function createField(labelText, input, errorId) {
    const wrap = document.createElement("div");
    wrap.className = "form-field";
    const lab = document.createElement("label");
    lab.textContent = labelText;
    const targetId = input.id || (input.hiddenInput && input.hiddenInput.id) || (input.trigger && input.trigger.id);
    if (targetId) lab.setAttribute("for", targetId);
    wrap.appendChild(lab);
    wrap.appendChild(input.element || input);
    const err = document.createElement("div");
    err.className = "form-error";
    err.id = errorId;
    err.setAttribute("aria-live", "polite");
    wrap.appendChild(err);
    return wrap;
  }

  function createPickerField(labelText, picker, errorId) {
    const wrap = document.createElement("div");
    wrap.className = "form-field";
    const lab = document.createElement("label");
    lab.textContent = labelText;
    const targetId = picker.id || (picker.hiddenInput && picker.hiddenInput.id) || (picker.trigger && picker.trigger.id);
    if (targetId) lab.setAttribute("for", targetId);
    wrap.appendChild(lab);
    wrap.appendChild(picker.element);
    const err = document.createElement("div");
    err.className = "form-error";
    err.id = errorId;
    err.setAttribute("aria-live", "polite");
    wrap.appendChild(err);
    return wrap;
  }

  function createCharCounter(id) {
    const counter = document.createElement("div");
    counter.id = id;
    counter.className = "char-counter";
    counter.style.display = "none";
    counter.style.fontSize = "11px";
    counter.style.marginTop = "2px";
    return counter;
  }

  function updateCharCounter(input, counterId, maxLength) {
    const counter = document.getElementById(counterId);
    if (!counter) return;
    const remaining = maxLength - input.value.length;
    counter.textContent = remaining + "/" + maxLength;
    counter.style.display = remaining < 20 ? "block" : "none";
    counter.style.color = remaining < 0 ? "#ff6b6b" : "var(--muted)";
  }

  function buildFormModeSwitch(form, initialPoint, onModeChange) {
    let isPoint = initialPoint === true;
    const wrap = document.createElement("div");
    wrap.className = "modal-type-switch";
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", "Loại mục lịch");

    const btns = [
      { point: false, label: "Lịch hẹn", hint: "Có khung giờ / cả ngày" },
      { point: true, label: "Nhắc hẹn", hint: "1 mốc giờ (vd 08:00)" }
    ].map(function (opt) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "modal-type-btn" + (opt.point === isPoint ? " active" : "");
      b.dataset.eventKind = opt.point ? "point" : "range";
      b.setAttribute("aria-pressed", String(opt.point === isPoint));
      b.title = opt.hint;
      b.textContent = opt.label;
      b.addEventListener("click", function () {
        if (isPoint === opt.point) return;
        isPoint = opt.point;
        btns.forEach(function (x) {
          const active = (x.dataset.eventKind === "point") === isPoint;
          x.classList.toggle("active", active);
          x.setAttribute("aria-pressed", String(active));
        });
        if (typeof onModeChange === "function") onModeChange(isPoint);
      });
      wrap.appendChild(b);
      return b;
    });

    form.appendChild(wrap);
    return {
      isPoint: function () { return isPoint; }
    };
  }

  function buildFormReminderSelect(form, formDraft) {
    const initialVal = (typeof formDraft.reminderMin === "number" && formDraft.reminderMin >= 0)
      ? String(formDraft.reminderMin)
      : (formDraft.pointInTime === true ? "0" : "");
    const picker = Cal.pickers.createSelect({
      id: "modal-reminder-input",
      name: "reminderMin",
      options: [
        { value: "", label: "Không nhắc" },
        { value: "0", label: "Đúng giờ" },
        { value: "5", label: "Trước 5 phút" },
        { value: "15", label: "Trước 15 phút" },
        { value: "30", label: "Trước 30 phút" },
        { value: "60", label: "Trước 1 giờ" }
      ],
      value: initialVal,
      ariaDescribedBy: "modal-reminder-error",
      ariaRequired: false
    });
    let touched = false;
    picker.addEventListener("change", function () { touched = true; });
    form.appendChild(createPickerField("Nhắc nhở", picker, "modal-reminder-error"));
    return {
      picker: picker,
      isTouched: function () { return touched; },
      setDefaultForPoint: function (isPoint) {
        if (touched) return;
        picker.value = isPoint ? "0" : "";
      },
      readValue: function () {
        if (picker.value === "") return null;
        const n = parseInt(picker.value, 10);
        return Number.isInteger(n) && n >= 0 ? n : null;
      }
    };
  }

  function buildFormDateTimeSection(form, formDraft, ef, isPointFn) {
    const getPoint = typeof isPointFn === "function" ? isPointFn : function () { return false; };
    const allDayRow = document.createElement("label");
    allDayRow.className = "allday-toggle";
    const allDayCb = document.createElement("input");
    allDayCb.type = "checkbox";
    allDayCb.id = "modal-allday-input";
    allDayCb.checked = !getPoint() && formDraft.allDay === true;
    const allDayTxt = document.createElement("span");
    allDayTxt.textContent = "Lịch cả ngày";
    allDayRow.appendChild(allDayCb);
    allDayRow.appendChild(allDayTxt);
    form.appendChild(allDayRow);

    const dateTimeRow = document.createElement("div");
    dateTimeRow.className = "form-row-datetime";

    const datePicker = Cal.pickers.createDatePicker({
      id: "modal-date-input", name: "date", value: formDraft.date,
      ariaDescribedBy: "modal-date-error", ariaRequired: true
    });
    const dateRow = createPickerField("Ngày", datePicker, "modal-date-error");
    dateRow.classList.add("form-row-datetime-item");
    dateTimeRow.appendChild(dateRow);

    const startPicker = Cal.pickers.createTimePicker({
      id: "modal-start-input", name: "start", value: formDraft.start || "09:00",
      ariaDescribedBy: "modal-start-error", ariaRequired: true
    });
    const startRow = createPickerField("Bắt đầu", startPicker, "modal-start-error");
    const startLab = startRow.querySelector("label");
    startRow.classList.add("form-row-datetime-item");
    dateTimeRow.appendChild(startRow);

    const endPicker = Cal.pickers.createTimePicker({
      id: "modal-end-input", name: "end", value: formDraft.end || "10:00",
      ariaDescribedBy: "modal-end-error", ariaRequired: true
    });
    const endRow = createPickerField("Kết thúc", endPicker, "modal-end-error");
    endRow.classList.add("form-row-datetime-item");
    dateTimeRow.appendChild(endRow);
    form.appendChild(dateTimeRow);

    const endDatePicker = Cal.pickers.createDatePicker({
      id: "modal-enddate-input", name: "endDate", value: formDraft.endDate || formDraft.date,
      ariaDescribedBy: "modal-enddate-error", ariaRequired: false
    });
    const endDateRow = createPickerField("Ngày kết thúc (nếu nhiều ngày / qua đêm)", endDatePicker, "modal-enddate-error");
    form.appendChild(endDateRow);

    // Ngày kết thúc luôn cách Ngày bắt đầu spanDays ngày, trừ khi người dùng tự chọn ngày khác.
    let spanDays = ef.computeSpanDays(formDraft.date, formDraft.endDate);
    let userEditedEndDate = false;
    let userEditedEnd = false;
    let knownEndDate = endDatePicker.value;
    let knownEnd = endPicker.value;
    let base = null;

    function rebaseDuration() {
      base = ef.computeDurationBase(startPicker.value, endPicker.value, spanDays);
    }
    function placeEndDate() {
      knownEndDate = ef.shiftISO(datePicker.value, spanDays);
      endDatePicker.value = knownEndDate;
    }
    function moveToDate(iso) {
      datePicker.value = iso;
      placeEndDate();
    }
    rebaseDuration();

    datePicker.addEventListener("change", function () {
      if (userEditedEndDate && endDatePicker.value >= datePicker.value) {
        spanDays = ef.daysBetweenISO(datePicker.value, endDatePicker.value);
        rebaseDuration();
      } else {
        placeEndDate();
      }
    });
    endDatePicker.addEventListener("change", function () {
      if (endDatePicker.value === knownEndDate) return;
      knownEndDate = endDatePicker.value;
      userEditedEndDate = knownEndDate !== datePicker.value;
      spanDays = ef.computeSpanDays(datePicker.value, knownEndDate);
      rebaseDuration();
    });

    function syncTimeModeUI() {
      const point = getPoint();
      const isAll = !point && allDayCb.checked;
      allDayRow.style.display = point ? "none" : "";
      startRow.style.display = isAll ? "none" : "";
      endRow.style.display = (isAll || point) ? "none" : "";
      endDateRow.style.display = point ? "none" : "";
      dateTimeRow.classList.toggle("is-point", point);
      if (startLab) startLab.textContent = point ? "Giờ nhắc" : "Bắt đầu";
      if (!point) {
        const sMin = Cal.date.parseTime(startPicker.value);
        const eMin = Cal.date.parseTime(endPicker.value);
        if (sMin !== null && (eMin === null || eMin <= sMin) && spanDays === 0) {
          knownEnd = Cal.date.toTime(Math.min(sMin + 60, 23 * 60 + 59));
          endPicker.value = knownEnd;
          rebaseDuration();
        }
      }
    }
    allDayCb.addEventListener("change", syncTimeModeUI);
    syncTimeModeUI();

    startPicker.addEventListener("change", function () {
      const shifted = ef.shiftEndTimeOnStartChange(startPicker.value, null, null, datePicker.value, endDatePicker.value, {
        base: base,
        spanDays: spanDays,
        userEditedEnd: userEditedEnd,
        userEditedEndDate: userEditedEndDate,
        allDay: allDayCb.checked,
        pointInTime: getPoint()
      });
      if (!shifted) return;
      if (shifted.endDateChanged) {
        spanDays = shifted.spanDays;
        placeEndDate();
      }
      knownEnd = shifted.end;
      endPicker.value = knownEnd;
    });

    function noteEndEdited() { if (endPicker.value !== knownEnd) userEditedEnd = true; }
    endPicker.addEventListener("input", noteEndEdited);
    endPicker.addEventListener("change", noteEndEdited);

    return {
      allDayCb: allDayCb,
      datePicker: datePicker,
      startPicker: startPicker,
      endPicker: endPicker,
      endDatePicker: endDatePicker,
      moveToDate: moveToDate,
      syncTimeModeUI: syncTimeModeUI,
      getSpanDays: function () { return spanDays; }
    };
  }

  function buildFormScopeSection(form, occDate, initialScope, ef, onScopeChange) {
    const scopeWrap = document.createElement("div");
    scopeWrap.className = "form-field edit-scope-box";
    const scopeLab = document.createElement("label");
    scopeLab.textContent = "Phạm vi áp dụng";
    scopeWrap.appendChild(scopeLab);
    const pills = document.createElement("div");
    pills.className = "edit-scope-pills";
    const scopeOptions = [
      { value: "occurrence", label: "Chỉ buổi " + ef.formatDateShort(occDate) },
      { value: "following", label: "Từ buổi này trở đi" },
      { value: "series", label: "Toàn bộ chuỗi" }
    ];
    scopeOptions.forEach(function (opt) {
      const pill = document.createElement("label");
      pill.className = "weekday-pill";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "editScope";
      radio.value = opt.value;
      if (opt.value === initialScope) radio.checked = true;
      radio.addEventListener("change", function () {
        if (radio.checked) onScopeChange(opt.value);
      });
      const sp = document.createElement("span");
      sp.textContent = opt.label;
      pill.appendChild(radio);
      pill.appendChild(sp);
      pills.appendChild(pill);
    });
    scopeWrap.appendChild(pills);
    form.appendChild(scopeWrap);
  }

  function buildRecurrenceEndControls(recBox, existingRec, draftDate, ef) {
    const untilPicker = Cal.pickers.createSelect({
      id: "modal-recurrence-until", name: "recurrenceUntil",
      options: [
        { value: "never", label: "Không bao giờ" },
        { value: "until", label: "Vào ngày" },
        { value: "count", label: "Sau số lần" }
      ],
      value: (existingRec && existingRec.until) ? "until" : ((existingRec && existingRec.count) ? "count" : "never"),
      ariaDescribedBy: "", ariaRequired: false
    });
    const untilRow = document.createElement("div");
    untilRow.className = "recurrence-row";
    const untilLabel = document.createElement("label");
    untilLabel.textContent = "Kết thúc";
    untilLabel.setAttribute("for", untilPicker.id);
    untilRow.appendChild(untilLabel);
    untilRow.appendChild(untilPicker.element);
    recBox.appendChild(untilRow);

    const untilDatePicker = Cal.pickers.createDatePicker({
      id: "modal-recurrence-until-date", name: "recurrenceUntilDate",
      value: (existingRec && existingRec.until) ? existingRec.until : ef.defaultUntilDate(draftDate),
      ariaDescribedBy: "modal-recurrence-until-error", ariaRequired: false
    });
    const untilDateRow = document.createElement("div");
    untilDateRow.className = "recurrence-row";
    untilDateRow.appendChild(untilDatePicker.element);
    recBox.appendChild(untilDateRow);

    const countRow = document.createElement("div");
    countRow.className = "recurrence-row";
    const countInput = document.createElement("input");
    countInput.type = "number";
    countInput.id = "modal-recurrence-count";
    countInput.name = "recurrenceCount";
    countInput.min = "1";
    countInput.max = "999";
    countInput.value = String((existingRec && existingRec.count) || 10);
    countInput.className = "recurrence-interval";
    const countUnit = document.createElement("span");
    countUnit.className = "recurrence-unit";
    countUnit.textContent = "lần";
    countRow.appendChild(countInput);
    countRow.appendChild(countUnit);
    recBox.appendChild(countRow);

    const untilErr = document.createElement("div");
    untilErr.className = "form-error";
    untilErr.id = "modal-recurrence-until-error";
    untilErr.setAttribute("aria-live", "polite");
    recBox.appendChild(untilErr);

    return {
      untilPicker: untilPicker,
      untilDatePicker: untilDatePicker,
      untilDateRow: untilDateRow,
      countInput: countInput,
      countRow: countRow,
      untilErr: untilErr
    };
  }

  function buildFormRecurrenceSection(form, formDraft, ef, isSingleScope) {
    const existingRec = formDraft.recurrence || null;
    const recPicker = Cal.pickers.createSelect({
      id: "modal-recurrence-input", name: "recurrence",
      options: [
        { value: "none", label: "Không lặp" },
        { value: "daily", label: "Hàng ngày" },
        { value: "weekly", label: "Hàng tuần" },
        { value: "monthly", label: "Hàng tháng" },
        { value: "yearly", label: "Hàng năm" }
      ],
      value: existingRec ? existingRec.freq : "none",
      ariaDescribedBy: "", ariaRequired: false
    });
    const recField = document.createElement("div");
    recField.className = "form-field";
    const recLab = document.createElement("label");
    recLab.textContent = "Lặp lại";
    recLab.setAttribute("for", recPicker.id);
    recField.appendChild(recLab);
    recField.appendChild(recPicker.element);
    form.appendChild(recField);

    const recBox = document.createElement("div");
    recBox.className = "recurrence-box";

    const recRow = document.createElement("div");
    recRow.className = "recurrence-row";
    const intervalLabel = document.createElement("label");
    intervalLabel.textContent = "Lặp mỗi";
    intervalLabel.setAttribute("for", "modal-recurrence-interval");
    const intervalInput = document.createElement("input");
    intervalInput.type = "number";
    intervalInput.id = "modal-recurrence-interval";
    intervalInput.name = "recurrenceInterval";
    intervalInput.min = "1";
    intervalInput.max = "365";
    intervalInput.value = String((existingRec && existingRec.interval) || 1);
    intervalInput.className = "recurrence-interval";
    intervalInput.setAttribute("aria-describedby", "modal-recurrence-interval-error");
    const unitLabel = document.createElement("span");
    unitLabel.className = "recurrence-unit";
    recRow.appendChild(intervalLabel);
    recRow.appendChild(intervalInput);
    recRow.appendChild(unitLabel);
    recBox.appendChild(recRow);

    const intervalErr = document.createElement("div");
    intervalErr.className = "form-error";
    intervalErr.id = "modal-recurrence-interval-error";
    intervalErr.setAttribute("aria-live", "polite");
    recBox.appendChild(intervalErr);

    const weekdayWrap = document.createElement("div");
    weekdayWrap.className = "weekday-pills";
    const baseD = Cal.date.parseISODate(formDraft.date);
    const startDow = baseD ? baseD.getDay() : 1;
    const selectedDays = (existingRec && Array.isArray(existingRec.byWeekdays)) ? existingRec.byWeekdays.slice() : [startDow];
    ef.WEEKDAY_ORDER.forEach(function (wd) {
      const lab = document.createElement("label");
      lab.className = "weekday-pill";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = String(wd);
      cb.id = "modal-recurrence-wd-" + wd;
      if (selectedDays.indexOf(wd) !== -1) cb.checked = true;
      const span = document.createElement("span");
      span.textContent = ef.WEEKDAY_NAMES[wd];
      lab.appendChild(cb);
      lab.appendChild(span);
      weekdayWrap.appendChild(lab);
    });
    recBox.appendChild(weekdayWrap);

    const endCtl = buildRecurrenceEndControls(recBox, existingRec, formDraft.date, ef);
    form.appendChild(recBox);

    function updateRecurrenceUI() {
      const freq = recPicker.value;
      if (freq === "none" || isSingleScope()) {
        recBox.style.display = "none";
        return;
      }
      recBox.style.display = "block";
      unitLabel.textContent = freq === "daily" ? "ngày" : freq === "weekly" ? "tuần" : freq === "yearly" ? "năm" : "tháng";
      weekdayWrap.style.display = freq === "weekly" ? "flex" : "none";
      const showUntilDate = endCtl.untilPicker.value === "until";
      const showCount = endCtl.untilPicker.value === "count";
      endCtl.untilDateRow.style.display = showUntilDate ? "flex" : "none";
      endCtl.countRow.style.display = showCount ? "flex" : "none";
      if (!showUntilDate && !showCount) endCtl.untilErr.textContent = "";
    }
    recPicker.addEventListener("change", updateRecurrenceUI);
    endCtl.untilPicker.addEventListener("change", updateRecurrenceUI);
    updateRecurrenceUI();

    function readRecurrence() {
      const days = [];
      weekdayWrap.querySelectorAll("input[type=checkbox]").forEach(function (cb) {
        if (cb.checked) days.push(parseInt(cb.value, 10));
      });
      return {
        freq: recPicker.value,
        interval: intervalInput.value,
        byWeekdays: days,
        endMode: endCtl.untilPicker.value,
        until: endCtl.untilDatePicker.value,
        count: endCtl.countInput.value
      };
    }

    return {
      recField: recField, recBox: recBox, intervalInput: intervalInput,
      intervalErr: intervalErr, untilDatePicker: endCtl.untilDatePicker,
      countInput: endCtl.countInput, untilErr: endCtl.untilErr,
      updateRecurrenceUI: updateRecurrenceUI, readRecurrence: readRecurrence
    };
  }

  function applyFormErrors(fieldMap, errors) {
    let firstTarget = null;
    (errors || []).forEach(function (err) {
      const entry = fieldMap[err.field];
      if (!entry) return;
      const errEl = entry.errEl || (entry.errId ? document.getElementById(entry.errId) : null);
      if (errEl) errEl.textContent = err.message;
      if (entry.target) {
        entry.target.setAttribute("aria-invalid", "true");
        if (entry.describedBy) entry.target.setAttribute("aria-describedby", entry.describedBy);
        if (!firstTarget) firstTarget = entry.target;
      }
    });
    if (firstTarget) firstTarget.focus();
  }

  function commitFormPatch(result, taskId) {
    const data = result.patch;
    if (result.action === "scheduleTask" && taskId && typeof Cal.store.scheduleTask === "function") {
      const scheduled = Cal.store.scheduleTask(taskId, Object.assign({}, data));
      if (!scheduled) { showSaveFailure(); return false; }
      playSfx("drop");
      return true;
    }
    if (result.action === "create") {
      const created = Cal.store.createEvent(data);
      if (!created) { showSaveFailure(); return false; }
      return true;
    }
    if (result.action === "detachOccurrence" || result.action === "splitSeries") {
      const saved = result.action === "detachOccurrence"
        ? Cal.store.detachOccurrence(currentEventId, currentOccDate, data)
        : Cal.store.splitSeries(currentEventId, currentOccDate, data);
      if (!saved) {
        const stillThere = Cal.store.eventsForDate(currentOccDate).some(function (e) { return (e.masterId || e.id) === currentEventId; });
        if (stillThere) showSaveFailure();
        else closeGone("Buổi này không còn trong chuỗi (đã bị xóa hoặc dời ở nơi khác).");
        return false;
      }
      return true;
    }
    const res = Cal.store.updateEvent(currentEventId, data);
    if (res === null) { showSaveFailure(); return false; }
    return true;
  }

  function renderForm() {
    const ef = getEventForm();
    const shell = createModalShell("modal-form-title", "", close);
    const box = shell.box;

    const h = document.createElement("h3");
    h.id = "modal-form-title";
    function formTitleText(isPoint) {
      if (mode === "new") return isPoint ? "Nhắc hẹn mới" : "Lịch hẹn mới";
      return isPoint ? "Sửa nhắc hẹn" : "Sửa lịch hẹn";
    }
    h.textContent = formTitleText(draft.pointInTime === true);
    box.appendChild(h);

    const form = document.createElement("form");
    form.className = "modal-form";
    form.noValidate = true;

    let dt = null;
    let remCtl = null;
    const modeSwitch = buildFormModeSwitch(form, draft.pointInTime === true, function (nextPoint) {
      h.textContent = formTitleText(nextPoint);
      if (dt) dt.syncTimeModeUI();
      if (remCtl && mode === "new") remCtl.setDefaultForPoint(nextPoint);
    });

    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.id = "modal-title-input";
    titleInput.name = "title";
    titleInput.value = draft.title || "";
    titleInput.placeholder = "Thêm tiêu đề lịch hẹn hoặc nhắc hẹn...";
    titleInput.maxLength = ef.MAX_TITLE_LENGTH;
    titleInput.setAttribute("aria-describedby", "modal-title-error modal-title-counter");
    titleInput.setAttribute("aria-required", "true");
    form.appendChild(createField("Tiêu đề", titleInput, "modal-title-error"));
    form.querySelector(".form-field:last-child").appendChild(createCharCounter("modal-title-counter"));
    titleInput.addEventListener("input", function () { updateCharCounter(titleInput, "modal-title-counter", ef.MAX_TITLE_LENGTH); });

    dt = buildFormDateTimeSection(form, draft, ef, modeSwitch.isPoint);
    remCtl = buildFormReminderSelect(form, draft);

    const catPicker = Cal.pickers.createSelect({
      id: "modal-category-input", name: "categoryId",
      options: getCats().map(function (c) { return { value: c.id, label: c.name, color: c.color }; }),
      value: draft.categoryId, ariaDescribedBy: "modal-category-error", ariaRequired: true
    });
    form.appendChild(createPickerField("Danh mục", catPicker, "modal-category-error"));

    let editScope = "series";
    const showEditScope = mode === "edit" && !!draft.recurrence && !!currentOccDate;
    let rec = null;
    if (showEditScope) {
      buildFormScopeSection(form, currentOccDate, editScope, ef, function (nextScope) {
        editScope = nextScope;
        const defaults = ef.scopeDateDefaults(editScope, draft.date, currentOccDate, dt.getSpanDays());
        dt.moveToDate(defaults.date);
        if (!defaults.showRecurrence) {
          rec.recField.style.display = "none";
          rec.recBox.style.display = "none";
        } else {
          rec.recField.style.display = "";
          rec.updateRecurrenceUI();
        }
      });
    }

    rec = buildFormRecurrenceSection(form, draft, ef, function () { return showEditScope && editScope === "occurrence"; });

    const descInput = document.createElement("textarea");
    descInput.id = "modal-desc-input";
    descInput.name = "description";
    descInput.value = draft.description || "";
    descInput.placeholder = "Ghi chú, địa điểm hoặc đường dẫn họp...";
    descInput.maxLength = ef.MAX_DESC_LENGTH;
    descInput.setAttribute("aria-describedby", "modal-desc-error modal-desc-counter");
    descInput.rows = 4;
    form.appendChild(createField("Mô tả", descInput, "modal-desc-error"));
    form.querySelector(".form-field:last-child").appendChild(createCharCounter("modal-desc-counter"));
    descInput.addEventListener("input", function () { updateCharCounter(descInput, "modal-desc-counter", ef.MAX_DESC_LENGTH); });

    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.textContent = "Lưu";
    saveBtn.className = "btn btn-primary";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "Hủy";
    cancelBtn.className = "btn";
    cancelBtn.addEventListener("click", function () {
      if (mode === "edit") {
        const live = findEvent(currentEventId);
        if (!live) { closeGone(); return; }
        mode = "view";
        renderView(live);
      } else {
        close();
      }
    });
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    const fieldMap = {
      title: { errId: "modal-title-error", target: titleInput, describedBy: "modal-title-error modal-title-counter" },
      date: { errId: "modal-date-error", target: dt.datePicker.trigger },
      endDate: { errId: "modal-enddate-error", target: dt.endDatePicker.trigger },
      start: { errId: "modal-start-error", target: dt.startPicker.trigger },
      end: { errId: "modal-end-error", target: dt.endPicker.trigger },
      description: { errId: "modal-desc-error", target: descInput },
      recurrenceInterval: { errEl: rec.intervalErr, target: rec.intervalInput },
      recurrenceUntil: { errEl: rec.untilErr, target: rec.untilDatePicker.trigger },
      recurrenceCount: { errEl: rec.untilErr, target: rec.countInput }
    };

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      form.querySelectorAll(".form-error").forEach(function (el) { el.textContent = ""; });
      form.querySelectorAll("[aria-invalid]").forEach(function (el) { el.removeAttribute("aria-invalid"); });

      const live = mode === "edit" ? findEvent(currentEventId) : null;
      if (mode === "edit" && !live) { closeGone(); return; }

      const isPoint = modeSwitch.isPoint();
      const remVal = remCtl.readValue();
      const patchInput = {
        mode: mode === "edit" ? "edit" : "create",
        scope: showEditScope ? editScope : null,
        masterEvent: live,
        occDate: currentOccDate,
        taskId: mode === "new" ? draft.taskId : null,
        title: titleInput.value,
        date: dt.datePicker.value,
        endDate: isPoint ? null : dt.endDatePicker.value,
        allDay: isPoint ? false : dt.allDayCb.checked,
        pointInTime: isPoint,
        start: dt.startPicker.value,
        end: isPoint ? dt.startPicker.value : dt.endPicker.value,
        categoryId: catPicker.value,
        description: descInput.value,
        recurrence: rec.readRecurrence()
      };
      if (remVal !== null || (live && live.reminderMin !== undefined && live.reminderMin !== null)) {
        patchInput.reminderMin = remVal;
      }
      const result = ef.buildEventPatch(patchInput);

      if (!result.ok) {
        applyFormErrors(fieldMap, result.errors || [{ field: result.field, message: result.error }]);
        return;
      }
      if (commitFormPatch(result, draft.taskId)) close();
    });

    box.appendChild(form);
    box.appendChild(buildRestoreStationSection());
    root.appendChild(shell.backdrop);
    root.appendChild(box);
    titleInput.focus();
    updateCharCounter(titleInput, "modal-title-counter", ef.MAX_TITLE_LENGTH);
    updateCharCounter(descInput, "modal-desc-counter", ef.MAX_DESC_LENGTH);
    root.onkeydown = function (e) { if (e.key === "Escape") close(); };
  }

  function openQuick(options) {
    const ef = getEventForm();
    const { date, start, end, anchorRect, dateLabel } = options;
    mode = "quick";
    currentEventId = null;
    currentOccDate = null;
    draft = { title: "", date: date, start: start, end: end, categoryId: "work", description: "" };

    function closeQuick() {
      close();
      cancelGhost();
    }

    const shell = createModalShell("modal-quick-title", "modal-quick", function (e) {
      if (e.target === shell.backdrop) closeQuick();
    });
    const box = shell.box;

    const h = document.createElement("h3");
    h.id = "modal-quick-title";
    h.textContent = "Lịch hẹn mới";
    box.appendChild(h);

    const meta = document.createElement("div");
    meta.className = "modal-meta";
    meta.textContent = dateLabel;
    box.appendChild(meta);

    const form = document.createElement("form");
    form.className = "modal-form";
    form.noValidate = true;

    const titleErrId = "modal-quick-title-error";
    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.id = "modal-quick-title-input";
    titleInput.name = "title";
    titleInput.placeholder = "Thêm tiêu đề";
    titleInput.value = "";
    titleInput.maxLength = ef.MAX_TITLE_LENGTH;
    titleInput.setAttribute("aria-describedby", titleErrId + " modal-quick-title-counter");
    titleInput.setAttribute("aria-required", "true");
    form.appendChild(createField("Tiêu đề", titleInput, titleErrId));
    form.querySelector(".form-field:last-child").appendChild(createCharCounter("modal-quick-title-counter"));
    titleInput.addEventListener("input", function () { updateCharCounter(titleInput, "modal-quick-title-counter", ef.MAX_TITLE_LENGTH); });

    const catPicker = Cal.pickers.createSelect({
      id: "modal-quick-category-input", name: "categoryId",
      options: getCats().map(function (c) { return { value: c.id, label: c.name, color: c.color }; }),
      value: "work", ariaDescribedBy: "modal-quick-category-error", ariaRequired: true
    });
    form.appendChild(createPickerField("Danh mục", catPicker, "modal-quick-category-error"));

    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.textContent = "Lưu";
    saveBtn.className = "btn btn-primary";

    const otherLink = document.createElement("a");
    otherLink.href = "#";
    otherLink.className = "btn btn-link";
    otherLink.textContent = "Tùy chọn khác";
    otherLink.addEventListener("click", function (e) {
      e.preventDefault();
      const typedTitle = titleInput.value;
      const chosenCat = catPicker.value;
      closeQuick();
      Cal.modal.openNew({ date: date, start: start, end: end, title: typedTitle, categoryId: chosenCat });
    });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "Hủy";
    cancelBtn.className = "btn";
    cancelBtn.addEventListener("click", closeQuick);

    actions.appendChild(saveBtn);
    actions.appendChild(otherLink);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      form.querySelectorAll(".form-error").forEach(function (el) { el.textContent = ""; });
      form.querySelectorAll("[aria-invalid]").forEach(function (el) { el.removeAttribute("aria-invalid"); });

      const result = ef.buildEventPatch({
        mode: "create",
        title: titleInput.value,
        date: date,
        start: start,
        end: end,
        categoryId: catPicker.value,
        description: ""
      });
      if (!result.ok) {
        const errEl = document.getElementById(titleErrId);
        if (errEl) errEl.textContent = result.error;
        titleInput.setAttribute("aria-invalid", "true");
        titleInput.focus();
        return;
      }
      const created = Cal.store.createEvent(result.patch);
      if (!created) { showSaveFailure(); return; }
      closeQuick();
    });

    box.appendChild(form);
    box.appendChild(buildRestoreStationSection());
    root.appendChild(shell.backdrop);
    root.appendChild(box);
    positionQuickPopover(box, anchorRect);
    titleInput.focus();
    updateCharCounter(titleInput, "modal-quick-title-counter", ef.MAX_TITLE_LENGTH);
    root.onkeydown = function (e) { if (e.key === "Escape") closeQuick(); };
  }

  function positionQuickPopover(box, anchorRect) {
    if (window.matchMedia && window.matchMedia("(max-width: 768px)").matches) {
      box.style.left = "";
      box.style.top = "";
      box.style.position = "";
      box.style.margin = "";
      return;
    }
    const gap = 8;
    const boxRect = box.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let left = anchorRect.right + gap;
    let top = anchorRect.top;

    if (left + boxRect.width > viewportWidth - gap) {
      left = anchorRect.left - boxRect.width - gap;
    }
    if (left < gap) left = gap;
    if (left + boxRect.width > viewportWidth - gap) {
      left = Math.max(gap, viewportWidth - boxRect.width - gap);
    }
    if (top + boxRect.height > viewportHeight - gap) {
      top = viewportHeight - boxRect.height - gap;
    }
    if (top < gap) top = gap;

    box.style.left = left + "px";
    box.style.top = top + "px";
    box.style.position = "fixed";
    box.style.margin = "0";
  }

  function openImport(info) {
    info = info || {};
    function cancelImport() { close(); if (typeof info.onCancel === "function") info.onCancel(); }
    const shell = createModalShell("modal-import-title", "", cancelImport);
    const box = shell.box;

    const h = document.createElement("h3");
    h.id = "modal-import-title";
    h.textContent = "Nhập JSON";
    box.appendChild(h);
    const stats = document.createElement("div");
    stats.className = "modal-meta";
    stats.textContent = (info.fileName || "") + " — tổng: " + (info.total || 0) + ", hợp lệ: " + (info.valid || 0) + ", sai: " + (info.invalid || 0) + ", trùng id: " + (info.duplicates || 0);
    box.appendChild(stats);
    if (typeof info.extras === "string" && info.extras) {
      const extras = document.createElement("div");
      extras.className = "modal-meta modal-import-extras";
      extras.textContent = info.extras;
      box.appendChild(extras);
    }
    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const mergeBtn = document.createElement("button");
    mergeBtn.textContent = "Gộp";
    mergeBtn.className = "btn btn-primary";
    mergeBtn.addEventListener("click", function () { close(); if (typeof info.onMerge === "function") info.onMerge(); });
    const replaceBtn = document.createElement("button");
    replaceBtn.textContent = "Thay thế (xóa " + (info.existingCount || 0) + " sự kiện hiện có)";
    replaceBtn.className = "btn btn-danger";
    if ((info.valid || 0) === 0) replaceBtn.disabled = true;
    replaceBtn.addEventListener("click", function () { close(); if (typeof info.onReplace === "function") info.onReplace(); });
    const cancelBtn = document.createElement("button");
    cancelBtn.textContent = "Hủy";
    cancelBtn.className = "btn";
    cancelBtn.addEventListener("click", cancelImport);
    actions.appendChild(mergeBtn);
    actions.appendChild(replaceBtn);
    actions.appendChild(cancelBtn);
    box.appendChild(actions);
    root.appendChild(shell.backdrop);
    root.appendChild(box);
    mergeBtn.focus();
    root.onkeydown = function (e) { if (e.key === "Escape") cancelImport(); };
  }

  function openShortcuts() {
    const shell = createModalShell("modal-shortcuts-title", "", close);
    const box = shell.box;

    const h = document.createElement("h3");
    h.id = "modal-shortcuts-title";
    h.textContent = "Phím tắt nhanh";
    box.appendChild(h);

    const list = document.createElement("div");
    list.className = "shortcuts-list";
    const items = [
      ["T", "Về Hôm nay"],
      ["M", "Chế độ Tháng"],
      ["W", "Chế độ Tuần"],
      ["D", "Chế độ Ngày"],
      ["A", "Chế độ Lịch trình (Agenda)"],
      ["F", "Chế độ Tập trung (Zen Focus)"],
      ["Ctrl + K", "Bảng lệnh nhanh (Command Palette)"],
      ["Ctrl + Cuộn", "Phóng to / thu nhỏ khung giờ"],
      ["Enter / Esc", "Xác nhận / Hủy gợi ý AI"],
      ["← / K", "Lùi kỳ xem"],
      ["→ / J", "Tiến kỳ xem"],
      ["C", "Tạo sự kiện mới"],
      ["/", "Tìm kiếm sự kiện"],
      ["?", "Mở bảng phím tắt"]
    ];
    items.forEach(function (pair) {
      const row = document.createElement("div");
      row.className = "shortcut-row";
      const k = document.createElement("kbd");
      k.textContent = pair[0];
      const lbl = document.createElement("span");
      lbl.textContent = pair[1];
      row.appendChild(k);
      row.appendChild(lbl);
      list.appendChild(row);
    });
    box.appendChild(list);

    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn btn-primary";
    closeBtn.textContent = "Đóng";
    closeBtn.addEventListener("click", close);
    actions.appendChild(closeBtn);
    box.appendChild(actions);

    root.appendChild(shell.backdrop);
    root.appendChild(box);
    closeBtn.focus();
    root.onkeydown = function (e) { if (e.key === "Escape") close(); };
  }

  function openAddCategory() {
    const shell = createModalShell("modal-cat-title", "modal-quick", close);
    const box = shell.box;

    const h = document.createElement("h3");
    h.id = "modal-cat-title";
    h.textContent = "Thêm danh mục mới";
    box.appendChild(h);

    const form = document.createElement("form");
    form.className = "modal-form";
    form.noValidate = true;

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.id = "modal-new-cat-name";
    nameInput.maxLength = 32;
    nameInput.placeholder = "Vd: Gia đình, Thể thao, Dự án...";
    form.appendChild(createField("Tên danh mục", nameInput, "modal-new-cat-error"));

    const colors = ["#c084fc", "#f472b6", "#fb7185", "#38bdf8", "#34d399", "#facc15", "#fb923c", "#a78bfa"];
    let chosenColor = colors[0];
    const colorWrap = document.createElement("div");
    colorWrap.className = "form-field";
    const colorLab = document.createElement("label");
    colorLab.textContent = "Màu sắc";
    colorWrap.appendChild(colorLab);
    const swatches = document.createElement("div");
    swatches.className = "color-swatches";
    colors.forEach(function (hex, idx) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "color-swatch" + (idx === 0 ? " selected" : "");
      btn.style.background = hex;
      btn.setAttribute("aria-label", "Màu " + hex);
      btn.addEventListener("click", function () {
        chosenColor = hex;
        swatches.querySelectorAll(".color-swatch").forEach(function (s) { s.classList.remove("selected"); });
        btn.classList.add("selected");
      });
      swatches.appendChild(btn);
    });
    colorWrap.appendChild(swatches);
    form.appendChild(colorWrap);

    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = "Thêm";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn";
    cancelBtn.textContent = "Hủy";
    cancelBtn.addEventListener("click", close);
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        document.getElementById("modal-new-cat-error").textContent = "Tên danh mục không được để trống";
        nameInput.focus();
        return;
      }
      const created = Cal.store.addCategory({ name: name, color: chosenColor });
      if (!created) { showSaveFailure(); return; }
      close();
      if (Cal.toast) Cal.toast.show("Đã thêm danh mục “" + created.name + "”", { type: "success" });
    });

    box.appendChild(form);
    box.appendChild(buildRestoreStationSection());
    root.appendChild(shell.backdrop);
    root.appendChild(box);
    nameInput.focus();
    root.onkeydown = function (e) { if (e.key === "Escape") close(); };
  }

  function formatBytesShort(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return b + " B";
    const kb = b / 1024;
    if (kb < 100) return kb.toFixed(1) + " KB";
    return Math.round(kb) + " KB";
  }

  function buildStorageMeterCard(info, maxKb) {
    const meter = document.createElement("div");
    meter.className = "storage-meter-card";
    meter.style.setProperty("--led-color", info.color);

    const meterHead = document.createElement("div");
    meterHead.className = "storage-meter-head";
    const meterStatus = document.createElement("span");
    meterStatus.className = "storage-meter-status";
    const ledDot = document.createElement("span");
    ledDot.className = "storage-led-dot";
    const statusTxt = document.createElement("span");
    statusTxt.textContent = info.level === "red"
      ? "Gần đầy giới hạn đồng bộ!"
      : (info.level === "yellow" ? "Dung lượng ở mức trung bình" : "Dung lượng an toàn");
    meterStatus.appendChild(ledDot);
    meterStatus.appendChild(statusTxt);

    const meterNums = document.createElement("span");
    meterNums.className = "storage-meter-nums";
    meterNums.textContent = formatBytesShort(info.bytes) + " / " + maxKb + " KB (" + info.percent + "%)";
    meterHead.appendChild(meterStatus);
    meterHead.appendChild(meterNums);

    const track = document.createElement("div");
    track.className = "storage-meter-track";
    const fill = document.createElement("div");
    fill.className = "storage-meter-fill";
    fill.style.width = Math.max(1.5, Math.min(100, info.percent)) + "%";
    fill.style.background = info.color;
    track.appendChild(fill);

    const note = document.createElement("div");
    note.className = "storage-meter-note";
    note.textContent = "Firestore giới hạn 1 MiB (ngưỡng an toàn " + maxKb + " KB dữ liệu) mỗi tài khoản. Ảnh/video nền và file nhạc lưu riêng trên máy nên không tính vào đây.";

    meter.appendChild(meterHead);
    meter.appendChild(track);
    meter.appendChild(note);
    return meter;
  }

  function renderPurgePreview(previewBox, prev, cutoff, ef) {
    previewBox.textContent = "";
    if (!prev) {
      previewBox.textContent = "Vui lòng chọn ngày hợp lệ.";
      return false;
    }
    if (prev.totalRemoved === 0) {
      previewBox.textContent = "Không có dữ liệu nào từ " + ef.formatDateShort(cutoff) + " trở về trước phù hợp mục đã chọn.";
      return false;
    }
    const parts = [];
    if (prev.removedEvents > 0) parts.push(prev.removedEvents + " sự kiện");
    if (prev.trimmedExdates > 0) parts.push(prev.trimmedExdates + " ngoại lệ lặp cũ");
    if (prev.removedHabitDays > 0) parts.push(prev.removedHabitDays + " ngày lịch sử thói quen");
    if (prev.removedFocusDays > 0) parts.push(prev.removedFocusDays + " ngày nhật ký Focus");
    if (prev.removedCountdowns > 0) parts.push(prev.removedCountdowns + " mốc đếm ngược");
    if (prev.removedTasks > 0) parts.push(prev.removedTasks + " việc đã xong");

    const line1 = document.createElement("div");
    line1.textContent = "Từ " + ef.formatDateShort(cutoff) + " trở về trước sẽ xóa: " + parts.join(", ") + ".";
    const line2 = document.createElement("div");
    line2.className = "storage-preview-savings";
    line2.textContent = "Giảm ~" + formatBytesShort(prev.bytesSaved) + " (" + formatBytesShort(prev.bytesBefore) + " → " + formatBytesShort(prev.bytesAfter) + ")";
    previewBox.appendChild(line1);
    previewBox.appendChild(line2);
    return true;
  }

  function formatBackupTimestamp(ts) {
    if (typeof ts !== "number" || !isFinite(ts) || ts <= 0) return "Không rõ thời gian";
    const d = new Date(ts);
    const pad = Cal.date.pad;
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + " · " + pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear();
  }

  function formatBackupSummary(entry) {
    const parts = [(entry.eventCount || 0) + " sự kiện"];
    const lifeCount = (entry.habitCount || 0) + (entry.taskCount || 0) + (entry.countdownCount || 0);
    if (lifeCount > 0) parts.push(lifeCount + " mục Life OS");
    if (entry.sizeBytes > 0) parts.push(formatBytesShort(entry.sizeBytes));
    return parts.join(" · ");
  }

  function buildRestoreStationSection() {
    const section = document.createElement("div");
    section.className = "restore-station";

    const heading = document.createElement("h4");
    heading.className = "restore-station-title";
    heading.textContent = "Trạm khôi phục (3 bản sao lưu gần nhất)";
    section.appendChild(heading);

    const backups = (Cal.store && typeof Cal.store.listBackups === "function") ? Cal.store.listBackups() : [];
    if (backups.length === 0) {
      const empty = document.createElement("div");
      empty.className = "restore-station-empty";
      empty.textContent = "Chưa có bản sao lưu tự động nào";
      section.appendChild(empty);
      return section;
    }

    const ro = Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly();
    const list = document.createElement("div");
    list.className = "restore-station-list";

    backups.forEach(function (entry) {
      const row = document.createElement("div");
      row.className = "restore-station-item";

      const info = document.createElement("div");
      info.className = "restore-station-info";

      const timeEl = document.createElement("div");
      timeEl.className = "restore-station-time";
      timeEl.textContent = formatBackupTimestamp(entry.timestamp);

      const metaEl = document.createElement("div");
      metaEl.className = "restore-station-meta";
      metaEl.textContent = formatBackupSummary(entry);

      info.appendChild(timeEl);
      info.appendChild(metaEl);

      const restoreBtn = document.createElement("button");
      restoreBtn.type = "button";
      restoreBtn.className = "btn btn-xs restore-station-btn";
      restoreBtn.textContent = "Khôi phục";
      restoreBtn.setAttribute("data-backup-key", entry.key);
      restoreBtn.dataset.backupKey = entry.key;
      restoreBtn.disabled = ro;
      restoreBtn.addEventListener("click", function () {
        if (Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly()) {
          showSaveFailure();
          return;
        }
        const undo = (Cal.store && typeof Cal.store.undoPoint === "function") ? Cal.store.undoPoint() : null;
        const ok = Cal.store.restoreBackup(entry.key, { freshTimestamps: true });
        if (!ok) {
          const reason = typeof Cal.store.lastSaveReason === "function" ? Cal.store.lastSaveReason() : null;
          if (reason === "quota" || reason === "readonly") showSaveFailure();
          else if (Cal.toast) Cal.toast.show("Không thể khôi phục bản sao lưu này.", { type: "error" });
          return;
        }
        close();
        if (Cal.toast) {
          Cal.toast.show("Đã khôi phục bản sao lưu (" + formatBackupTimestamp(entry.timestamp) + ")", {
            type: "success",
            timeout: 15000,
            actionLabel: undo ? "Hoàn tác" : undefined,
            onAction: undo ? function () {
              const reverted = undo();
              if (reverted && Cal.toast) Cal.toast.show("Đã hoàn tác khôi phục", { type: "info" });
              return reverted;
            } : undefined
          });
        }
      });

      row.appendChild(info);
      row.appendChild(restoreBtn);
      list.appendChild(row);
    });

    section.appendChild(list);
    return section;
  }

  function openStorageCleanup() {
    const ef = getEventForm();
    const shell = createModalShell("modal-storage-title", "modal-storage", close);
    const box = shell.box;

    const h = document.createElement("h3");
    h.id = "modal-storage-title";
    h.textContent = "Dung lượng Firestore & Dọn dữ liệu cũ";
    box.appendChild(h);

    const info = (Cal.store && typeof Cal.store.getSyncPayloadSize === "function")
      ? Cal.store.getSyncPayloadSize()
      : { bytes: 0, maxBytes: 950000, warnBytes: 800000, ratio: 0, percent: 0, level: "green", color: "hsl(142, 82%, 52%)" };
    box.appendChild(buildStorageMeterCard(info, Math.round(info.maxBytes / 1024)));

    const form = document.createElement("form");
    form.className = "modal-form";
    form.noValidate = true;

    const cutoffPicker = Cal.pickers.createDatePicker({
      id: "modal-purge-date", name: "purgeDate",
      value: Cal.date.toISODate(Cal.date.addMonths(new Date(), -1)),
      ariaDescribedBy: "modal-purge-error", ariaRequired: true
    });
    const dateField = createPickerField("Xóa dữ liệu từ ngày này trở về trước", cutoffPicker, "modal-purge-error");

    const presetRow = document.createElement("div");
    presetRow.className = "storage-preset-row";
    const presetButtons = [
      { label: "1 tháng trước", months: -1 },
      { label: "3 tháng trước", months: -3 },
      { label: "6 tháng trước", months: -6 },
      { label: "1 năm trước", months: -12 }
    ].map(function (pr) {
      const targetIso = Cal.date.toISODate(Cal.date.addMonths(new Date(), pr.months));
      const b = document.createElement("button");
      b.type = "button";
      b.className = "storage-preset-btn";
      b.dataset.iso = targetIso;
      b.textContent = pr.label;
      b.addEventListener("click", function () { cutoffPicker.value = targetIso; refreshPreview(); });
      presetRow.appendChild(b);
      return b;
    });
    dateField.appendChild(presetRow);
    form.appendChild(dateField);

    const checksWrap = document.createElement("div");
    checksWrap.className = "storage-checks";
    function makeCheck(id, text, checked) {
      const lab = document.createElement("label");
      lab.className = "storage-check-row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.id = id;
      cb.checked = checked;
      cb.addEventListener("change", refreshPreview);
      const sp = document.createElement("span");
      sp.textContent = text;
      lab.appendChild(cb);
      lab.appendChild(sp);
      checksWrap.appendChild(lab);
      return cb;
    }
    const cbEvents = makeCheck("purge-cb-events", "Sự kiện cũ (giữ nguyên các chuỗi lặp còn chạy sau ngày này)", true);
    const cbLogs = makeCheck("purge-cb-logs", "Lịch sử tick thói quen & phút Focus cũ", true);
    const cbCountdowns = makeCheck("purge-cb-countdowns", "Mốc đếm ngược đã qua", true);
    const cbTasks = makeCheck("purge-cb-tasks", "Việc cần làm đã đánh dấu hoàn thành", false);
    form.appendChild(checksWrap);

    const previewBox = document.createElement("div");
    previewBox.id = "storage-purge-preview";
    previewBox.className = "storage-preview-box";
    form.appendChild(previewBox);

    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const purgeBtn = document.createElement("button");
    purgeBtn.type = "submit";
    purgeBtn.id = "btn-confirm-purge";
    purgeBtn.className = "btn btn-danger";
    purgeBtn.textContent = "Xóa dữ liệu cũ";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn";
    cancelBtn.textContent = "Đóng";
    cancelBtn.addEventListener("click", close);
    actions.appendChild(purgeBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    function currentOpts() {
      return { includeEvents: cbEvents.checked, includeLogs: cbLogs.checked, includeCountdowns: cbCountdowns.checked, includeCompletedTasks: cbTasks.checked };
    }
    function refreshPreview() {
      const errEl = document.getElementById("modal-purge-error");
      if (errEl) errEl.textContent = "";
      const cutoff = cutoffPicker.value;
      presetButtons.forEach(function (b) { b.classList.toggle("active", b.dataset.iso === cutoff); });
      const ro = Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly();
      const prev = (Cal.store && typeof Cal.store.previewPurgeBefore === "function") ? Cal.store.previewPurgeBefore(cutoff, currentOpts()) : null;
      if (!prev && errEl) errEl.textContent = "Ngày không hợp lệ";
      const hasRemovable = renderPurgePreview(previewBox, prev, cutoff, ef);
      purgeBtn.disabled = !hasRemovable || ro;
    }

    cutoffPicker.addEventListener("change", refreshPreview);
    refreshPreview();

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (Cal.store.isReadOnly()) { showSaveFailure(); return; }
      const res = Cal.store.purgeBefore(cutoffPicker.value, currentOpts());
      if (!res) { showSaveFailure(); return; }
      close();
      if (res.totalRemoved > 0 && Cal.toast) {
        Cal.toast.show(
          "Đã xóa " + res.totalRemoved + " mục cũ (giảm " + formatBytesShort(res.bytesSaved) + ")",
          {
            type: "success",
            timeout: 15000,
            actionLabel: res.backupKey ? "Hoàn tác" : undefined,
            onAction: res.backupKey ? function () {
              if (Cal.store.restoreBackup(res.backupKey)) {
                Cal.toast.show("Đã khôi phục dữ liệu vừa xóa", { type: "info" });
              }
            } : undefined
          }
        );
      }
    });

    box.appendChild(form);
    box.appendChild(buildRestoreStationSection());
    root.appendChild(shell.backdrop);
    root.appendChild(box);
    cancelBtn.focus();
    root.onkeydown = function (e) { if (e.key === "Escape") close(); };
  }

  Cal.modal = {
    openNew: openNew,
    openView: openView,
    close: close,
    openQuick: openQuick,
    openImport: openImport,
    openShortcuts: openShortcuts,
    openAddCategory: openAddCategory,
    openStorageCleanup: openStorageCleanup,
    setHooks: setHooks,
    init: setHooks
  };
})();
