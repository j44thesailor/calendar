(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const MAX_TITLE_LENGTH = 120;
  const MAX_DESC_LENGTH = 2000;
  const WEEKDAY_NAMES = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
  const VALID_FREQS = ["daily", "weekly", "monthly", "yearly"];

  function daysBetweenISO(a, b) {
    const da = Cal.date.parseISODate(a);
    const db = Cal.date.parseISODate(b);
    return da && db ? Cal.date.daysBetween(da, db) : 0;
  }

  function shiftISO(iso, days) {
    const d = Cal.date.parseISODate(iso);
    return d ? Cal.date.toISODate(Cal.date.addDays(d, days)) : iso;
  }

  function formatDateShort(isoDate) {
    const d = Cal.date.parseISODate(isoDate);
    if (!d) return isoDate;
    return Cal.date.pad(d.getDate()) + "/" + Cal.date.pad(d.getMonth() + 1) + "/" + d.getFullYear();
  }

  function formatDuration(start, end) {
    const s = Cal.date.parseTime(start);
    const e = Cal.date.parseTime(end);
    if (s === null || e === null) return "";
    const diff = e - s;
    if (diff <= 0) return "";
    const hours = Math.floor(diff / 60);
    const mins = diff % 60;
    if (hours > 0 && mins > 0) return hours + " giờ " + mins + " phút";
    if (hours > 0) return hours + " giờ";
    return mins + " phút";
  }

  function describeRecurrence(r) {
    if (!r) return "";
    const unit = r.freq === "daily" ? "ngày" : r.freq === "weekly" ? "tuần" : r.freq === "yearly" ? "năm" : "tháng";
    let text;
    if (r.freq === "weekly" && Array.isArray(r.byWeekdays) && r.byWeekdays.length > 0) {
      const days = WEEKDAY_ORDER.filter(function (d) { return r.byWeekdays.indexOf(d) !== -1; })
        .map(function (d) { return WEEKDAY_NAMES[d]; });
      const head = r.interval === 1 ? "hàng tuần" : "mỗi " + r.interval + " tuần";
      text = "↻ Lặp " + head + " (" + days.join(", ") + ")";
    } else if (r.interval === 1 && r.freq === "yearly") {
      text = "↻ Lặp hàng năm";
    } else {
      text = "↻ Lặp mỗi " + r.interval + " " + unit;
    }
    if (r.until) text += ", đến " + formatDateShort(r.until);
    else if (r.count) text += ", " + r.count + " lần";
    return text;
  }

  function defaultUntilDate(baseISO) {
    const d = Cal.date.parseISODate(baseISO);
    return d ? Cal.date.toISODate(Cal.date.addMonths(d, 1)) : "";
  }

  function normalizeScope(scope) {
    if (scope === "single" || scope === "occurrence") return "single";
    if (scope === "future" || scope === "following") return "future";
    if (scope === "series") return "series";
    return null;
  }

  function computeSpanDays(date, endDate) {
    if (!date || !endDate) return 0;
    return Math.max(0, daysBetweenISO(date, endDate));
  }

  function computeDurationBase(start, end, spanDays) {
    const s = Cal.date.parseTime(start);
    const e = Cal.date.parseTime(end);
    if (s === null || e === null) return null;
    const span = Math.max(0, Number(spanDays) || 0);
    return { spanDays: span, minutes: span * 1440 + e - s };
  }

  function scopeDateDefaults(scope, masterDate, occDate, spanDays) {
    const norm = normalizeScope(scope);
    const span = Math.max(0, Number(spanDays) || 0);
    const date = (norm === "single" || norm === "future") ? (occDate || masterDate || "") : (masterDate || "");
    const endDate = date ? shiftISO(date, span) : "";
    return {
      scope: norm,
      date: date,
      endDate: endDate,
      showRecurrence: norm !== "single"
    };
  }

  function shiftEndTimeOnStartChange(start, oldStart, oldEnd, date, endDate, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (o.userEditedEnd || o.allDay || o.pointInTime) return null;
    const sMin = Cal.date.parseTime(start);
    if (sMin === null) return null;
    const origSpan = computeSpanDays(date, endDate);
    const base = o.base || computeDurationBase(oldStart, oldEnd, origSpan);
    if (!base || base.minutes <= 0) return null;

    let curSpan = typeof o.spanDays === "number" ? Math.max(0, o.spanDays) : base.spanDays;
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

    const nextEndDate = date ? shiftISO(date, curSpan) : (endDate || null);
    return {
      end: Cal.date.toTime(endMin),
      endDate: nextEndDate,
      spanDays: curSpan,
      endDateChanged: endDateChanged
    };
  }

  function parsePositiveInt(val) {
    if (typeof val === "number") return Number.isInteger(val) ? val : NaN;
    if (typeof val === "string") {
      const s = val.trim();
      if (!/^\d+$/.test(s)) return NaN;
      return parseInt(s, 10);
    }
    return NaN;
  }

  function buildRecurrencePatch(recIn, master, effectiveScope, occDate, baseDateObj, errors) {
    if (effectiveScope === "single") return null;
    if (!recIn || typeof recIn !== "object") return null;
    const freq = recIn.freq || "none";
    if (freq === "none") return null;

    if (VALID_FREQS.indexOf(freq) === -1) {
      errors.push({ field: "recurrence", message: "Tần suất lặp không hợp lệ" });
      return null;
    }

    const rawInterval = (recIn.interval === undefined || recIn.interval === null) ? 1 : recIn.interval;
    const interval = parsePositiveInt(rawInterval);
    const intervalValid = Number.isInteger(interval) && interval >= 1 && interval <= 365;
    if (!intervalValid) {
      errors.push({ field: "recurrenceInterval", message: "Lặp mỗi phải là số nguyên từ 1 đến 365" });
    }

    const recurrence = { freq: freq, interval: intervalValid ? interval : 1 };

    if (freq === "weekly") {
      const days = [];
      if (Array.isArray(recIn.byWeekdays)) {
        recIn.byWeekdays.forEach(function (wd) {
          const d = parsePositiveInt(wd);
          if (Number.isInteger(d) && d >= 0 && d <= 6 && days.indexOf(d) === -1) days.push(d);
        });
      }
      recurrence.byWeekdays = days;
    }

    const hasUntil = recIn.until !== undefined && recIn.until !== null && recIn.until !== "";
    const hasCount = recIn.count !== undefined && recIn.count !== null && recIn.count !== "";
    const endMode = recIn.endMode || (hasUntil ? "until" : (hasCount ? "count" : "never"));

    if (endMode === "until") {
      const ud = recIn.until;
      const udDate = Cal.date.parseISODate(ud);
      if (!udDate) {
        errors.push({ field: "recurrenceUntil", message: "Ngày kết thúc không hợp lệ" });
      } else if (baseDateObj && udDate.getTime() < baseDateObj.getTime()) {
        errors.push({ field: "recurrenceUntil", message: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu" });
      } else {
        recurrence.until = ud;
      }
    } else if (endMode === "count") {
      const cnt = parsePositiveInt(recIn.count);
      if (!Number.isInteger(cnt) || cnt < 1 || cnt > 999) {
        errors.push({ field: "recurrenceCount", message: "Số lần lặp phải từ 1 đến 999" });
      } else {
        recurrence.count = cnt;
        recurrence.until = null;
      }
    } else {
      recurrence.until = null;
    }

    if (master && master.recurrence && Array.isArray(master.recurrence.exdates) && master.recurrence.exdates.length > 0) {
      if (effectiveScope === "future" && occDate) {
        const kept = master.recurrence.exdates.filter(function (d) { return d >= occDate; });
        if (kept.length > 0) recurrence.exdates = kept;
      } else {
        recurrence.exdates = master.recurrence.exdates.slice();
      }
    }

    return recurrence;
  }

  function resolveDates(state, master, effectiveScope, occDate, errors) {
    const date = state.date !== undefined
      ? state.date
      : (effectiveScope === "series" && master
        ? master.date
        : (occDate || (master ? master.date : "")));
    const baseDateObj = Cal.date.parseISODate(date);
    if (!baseDateObj) {
      errors.push({ field: "date", message: "Ngày không hợp lệ" });
    }

    let endDateRaw;
    if (state.endDate !== undefined) {
      endDateRaw = state.endDate;
    } else if (master && master.endDate && master.endDate > master.date && baseDateObj) {
      endDateRaw = shiftISO(date, daysBetweenISO(master.date, master.endDate));
    } else {
      endDateRaw = null;
    }

    const endDate = (endDateRaw && endDateRaw !== date) ? endDateRaw : null;
    let isMultiDay = false;
    if (endDate) {
      const endDateObj = Cal.date.parseISODate(endDate);
      if (!endDateObj || (baseDateObj && endDateObj.getTime() < baseDateObj.getTime())) {
        errors.push({ field: "endDate", message: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu" });
      } else {
        isMultiDay = true;
      }
    }

    return { date: date, baseDateObj: baseDateObj, endDate: endDate, isMultiDay: isMultiDay };
  }

  function buildEventPatch(formState) {
    const state = formState && typeof formState === "object" ? formState : {};
    const isEdit = state.mode === "edit";
    const master = state.masterEvent && typeof state.masterEvent === "object" ? state.masterEvent : null;
    const hasMasterRec = !!(master && master.recurrence);
    const normScope = normalizeScope(state.scope);
    const occDate = (typeof state.occDate === "string" && state.occDate) ? state.occDate : null;

    let effectiveScope = null;
    if (isEdit && hasMasterRec) {
      if (occDate) effectiveScope = normScope || "series";
      else if (normScope === "series") effectiveScope = "series";
      else if (normScope === "single" || normScope === "future") effectiveScope = normScope;
    }

    const errors = [];
    const title = typeof state.title === "string" ? state.title.trim() : "";
    if (!title) {
      errors.push({ field: "title", message: "Tiêu đề không được để trống" });
    } else if (title.length > MAX_TITLE_LENGTH) {
      errors.push({ field: "title", message: "Tiêu đề tối đa " + MAX_TITLE_LENGTH + " ký tự" });
    }

    const isPoint = state.pointInTime === true;
    const isAllDay = !isPoint && state.allDay === true;
    const dates = resolveDates(isPoint ? Object.assign({}, state, { endDate: null }) : state, master, effectiveScope, occDate, errors);
    const start = isAllDay ? "00:00" : (typeof state.start === "string" ? state.start : "");
    const end = isAllDay ? "23:59" : (isPoint ? start : (typeof state.end === "string" ? state.end : ""));

    if (!isAllDay) {
      const sMin = Cal.date.parseTime(start);
      const eMin = Cal.date.parseTime(end);
      if (sMin === null) {
        errors.push({ field: "start", message: isPoint ? "Giờ nhắc không hợp lệ" : "Giờ bắt đầu không hợp lệ" });
      }
      if (!isPoint) {
        if (eMin === null) {
          errors.push({ field: "end", message: "Giờ kết thúc không hợp lệ" });
        }
        if (sMin !== null && eMin !== null && !dates.isMultiDay && eMin <= sMin) {
          errors.push({ field: "end", message: "Giờ kết thúc phải sau giờ bắt đầu" });
        }
      }
    }

    let reminderMin;
    if (state.reminderMin !== undefined) {
      if (state.reminderMin === null || state.reminderMin === "") {
        reminderMin = null;
      } else {
        const rm = parsePositiveInt(state.reminderMin);
        if (!Number.isInteger(rm) || rm < 0 || rm > 10080) {
          errors.push({ field: "reminderMin", message: "Thời gian nhắc không hợp lệ" });
        } else {
          reminderMin = rm;
        }
      }
    }

    const description = typeof state.description === "string" ? state.description : "";
    if (description.length > MAX_DESC_LENGTH) {
      errors.push({ field: "description", message: "Mô tả tối đa " + MAX_DESC_LENGTH + " ký tự" });
    }

    const recSource = (state.recurrence === undefined && (effectiveScope === "series" || effectiveScope === "future") && master && master.recurrence)
      ? master.recurrence
      : state.recurrence;
    const recurrence = buildRecurrencePatch(recSource, master, effectiveScope, occDate, dates.baseDateObj, errors);

    if (errors.length > 0) {
      return { ok: false, error: errors[0].message, field: errors[0].field, errors: errors };
    }

    let action;
    if (!isEdit) action = state.taskId ? "scheduleTask" : "create";
    else if (effectiveScope === "single") action = "detachOccurrence";
    else if (effectiveScope === "future") action = "splitSeries";
    else action = "update";

    const categoryId = state.categoryId || (master && master.categoryId) || "work";
    const patch = {
      title: title,
      date: dates.date,
      endDate: isPoint ? null : dates.endDate,
      allDay: isAllDay,
      start: start,
      end: end,
      categoryId: categoryId,
      description: description,
      recurrence: recurrence
    };
    if (state.pointInTime !== undefined || (master && master.pointInTime === true)) {
      patch.pointInTime = isPoint;
    }
    if (reminderMin !== undefined) {
      patch.reminderMin = reminderMin;
    }

    return {
      ok: true,
      action: action,
      scope: effectiveScope,
      occDate: occDate || (effectiveScope === "single" || effectiveScope === "future" ? dates.date : null),
      patch: patch
    };
  }

  Cal.eventForm = {
    MAX_TITLE_LENGTH: MAX_TITLE_LENGTH,
    MAX_DESC_LENGTH: MAX_DESC_LENGTH,
    WEEKDAY_NAMES: WEEKDAY_NAMES,
    WEEKDAY_ORDER: WEEKDAY_ORDER,
    daysBetweenISO: daysBetweenISO,
    shiftISO: shiftISO,
    formatDateShort: formatDateShort,
    formatDuration: formatDuration,
    describeRecurrence: describeRecurrence,
    defaultUntilDate: defaultUntilDate,
    normalizeScope: normalizeScope,
    computeSpanDays: computeSpanDays,
    computeDurationBase: computeDurationBase,
    scopeDateDefaults: scopeDateDefaults,
    shiftEndTimeOnStartChange: shiftEndTimeOnStartChange,
    buildEventPatch: buildEventPatch
  };
})();
