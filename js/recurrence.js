(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const MS_PER_DAY = 86400000;
  const SAFE_STEPS = 5000;
  const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const ISO_PARTS_CACHE = new Map();
  const DAY_ISO_CACHE = new Map();
  const CACHE_MAX = 2048;

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function isLeapYear(y) {
    return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  }

  function daysInMonth(y, m) {
    return m === 2 && isLeapYear(y) ? 29 : DAYS_IN_MONTH[m];
  }

  // Phân tích "YYYY-MM-DD" sang ngày UTC nguyên: tránh mọi lệch nửa đêm DST (America/Santiago, Cairo, Beirut).
  function parseISOParts(iso) {
    if (typeof iso !== "string") return null;
    const hit = ISO_PARTS_CACHE.get(iso);
    if (hit !== undefined) return hit;
    const m = ISO_RE.exec(iso);
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    const res = { y: y, m: mo, d: d, day: Math.floor(Date.UTC(y, mo - 1, d) / MS_PER_DAY) };
    if (ISO_PARTS_CACHE.size >= CACHE_MAX) ISO_PARTS_CACHE.clear();
    ISO_PARTS_CACHE.set(iso, res);
    return res;
  }

  function dayToParts(day) {
    const dt = new Date(day * MS_PER_DAY);
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), day: day };
  }

  function dayToISO(day) {
    const hit = DAY_ISO_CACHE.get(day);
    if (hit !== undefined) return hit;
    const dt = new Date(day * MS_PER_DAY);
    const iso = dt.getUTCFullYear() + "-" + pad2(dt.getUTCMonth() + 1) + "-" + pad2(dt.getUTCDate());
    if (DAY_ISO_CACHE.size >= CACHE_MAX) DAY_ISO_CACHE.clear();
    DAY_ISO_CACHE.set(day, iso);
    return iso;
  }

  // 1970-01-01 là Thứ 5 (JS weekday 4). Trả 0=CN..6=T7.
  function weekdayOfDay(day) {
    return ((day + 4) % 7 + 7) % 7;
  }

  // Vị trí trong tuần bắt đầu từ Thứ 2: 0=T2..6=CN.
  function weekdayPos(day) {
    const wd = weekdayOfDay(day);
    return wd === 0 ? 6 : wd - 1;
  }

  function startOfWeekDay(day) {
    return day - weekdayPos(day);
  }

  function addMonthsDay(baseParts, deltaMonths) {
    const total = baseParts.y * 12 + (baseParts.m - 1) + deltaMonths;
    const ny = Math.floor(total / 12);
    const nm = ((total % 12) + 12) % 12 + 1;
    const nd = Math.min(baseParts.d, daysInMonth(ny, nm));
    return Math.floor(Date.UTC(ny, nm - 1, nd) / MS_PER_DAY);
  }

  function addYearsDay(baseParts, deltaYears) {
    const ny = baseParts.y + deltaYears;
    const nd = (baseParts.m === 2 && baseParts.d === 29 && !isLeapYear(ny)) ? 28 : baseParts.d;
    return Math.floor(Date.UTC(ny, baseParts.m - 1, nd) / MS_PER_DAY);
  }

  function usesWeekdays(r) {
    return !!r && r.freq === "weekly" && Array.isArray(r.byWeekdays) && r.byWeekdays.length > 0;
  }

  function uniqueSortedPositions(byWeekdays) {
    const seen = Object.create(null);
    const out = [];
    for (let i = 0; i < byWeekdays.length; i++) {
      const wd = byWeekdays[i];
      if (!Number.isInteger(wd) || wd < 0 || wd > 6) continue;
      const pos = wd === 0 ? 6 : wd - 1;
      if (!seen[pos]) {
        seen[pos] = true;
        out.push(pos);
      }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function toStringSet(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const map = Object.create(null);
    let any = false;
    for (let i = 0; i < arr.length; i++) {
      const s = arr[i];
      if (typeof s === "string") {
        map[s] = true;
        any = true;
      }
    }
    return any ? map : null;
  }

  function expandEventInRange(ev, startISO, endISO, target) {
    const out = target || [];
    if (!ev || typeof ev !== "object") return out;
    if (typeof startISO !== "string" || typeof endISO !== "string" || startISO > endISO) return out;

    if (!ev.recurrence) {
      if (ev.endDate && ev.endDate > ev.date) {
        if (ev.endDate < startISO || ev.date > endISO) return out;
        const baseP = parseISOParts(ev.date);
        const endDateP = parseISOParts(ev.endDate);
        const rangeStartP = parseISOParts(startISO);
        const rangeEndP = parseISOParts(endISO);
        if (!baseP || !endDateP || !rangeStartP || !rangeEndP) return out;
        const spanDays = Math.min(366, endDateP.day - baseP.day);
        const fromI = Math.max(0, rangeStartP.day - baseP.day);
        const toI = Math.min(spanDays, rangeEndP.day - baseP.day);
        for (let i = fromI; i <= toI; i++) {
          const iso = dayToISO(baseP.day + i);
          const isFirst = i === 0;
          const isLast = i === spanDays;
          const segAllDay = ev.allDay === true || (!isFirst && !isLast);
          const segStart = segAllDay ? "00:00" : (isFirst ? ev.start : "00:00");
          const segEnd = segAllDay ? "23:59" : (isLast ? ev.end : "23:59");
          out.push({
            ...ev,
            date: iso,
            start: segStart,
            end: segEnd,
            allDay: segAllDay,
            masterId: ev.id,
            origDate: ev.date,
            origEndDate: ev.endDate,
            isMultiDaySegment: true
          });
        }
        return out;
      }
      if (ev.date >= startISO && ev.date <= endISO) out.push(ev);
      return out;
    }

    const r = ev.recurrence;
    if (!r || typeof r !== "object") return out;
    // Âm lịch sẽ được mở rộng ở Wave 3 (3D); không dùng toán dương lịch.
    if (r.calendar === "lunar") return out;
    if (r.freq !== "daily" && r.freq !== "weekly" && r.freq !== "monthly" && r.freq !== "yearly") return out;
    if (!Number.isInteger(r.interval) || r.interval < 1) return out;
    if (typeof ev.date !== "string" || ev.date > endISO) return out;

    const baseP = parseISOParts(ev.date);
    const startP = parseISOParts(startISO);
    const endP = parseISOParts(endISO);
    if (!baseP || !startP || !endP) return out;

    let spanDays = 0;
    if (ev.endDate && ev.endDate > ev.date) {
      const evEndP = parseISOParts(ev.endDate);
      if (evEndP && evEndP.day > baseP.day) spanDays = Math.min(366, evEndP.day - baseP.day);
    }

    const baseDay = baseP.day;
    const startDay = startP.day;
    const endDay = endP.day;
    const effStartDay = startDay - spanDays;

    let untilDay = null;
    if (r.until) {
      const untilP = parseISOParts(r.until);
      if (!untilP) return out;
      untilDay = untilP.day;
      if (untilDay < baseDay || untilDay < effStartDay) return out;
    }

    const maxCount = (Number.isInteger(r.count) && r.count > 0) ? r.count : null;
    const exdates = toStringSet(r.exdates);
    const doneDates = toStringSet(r.doneDates);
    let totalGenerated = 0;

    function emitDay(occDay) {
      totalGenerated++;
      if (occDay < effStartDay || occDay > endDay) return;
      const occISO = dayToISO(occDay);
      if (exdates && exdates[occISO]) return;
      const occCompleted = doneDates ? Boolean(doneDates[occISO]) : false;
      if (spanDays === 0) {
        out.push({
          ...ev,
          date: occISO,
          occDate: occISO,
          masterId: ev.id,
          isOccurrence: true,
          completed: occCompleted
        });
        return;
      }
      const shiftedEndISO = dayToISO(occDay + spanDays);
      const fromI = Math.max(0, startDay - occDay);
      const toI = Math.min(spanDays, endDay - occDay);
      for (let i = fromI; i <= toI; i++) {
        const curISO = dayToISO(occDay + i);
        const isFirst = i === 0;
        const isLast = i === spanDays;
        const segAllDay = ev.allDay === true || (!isFirst && !isLast);
        const segStart = segAllDay ? "00:00" : (isFirst ? ev.start : "00:00");
        const segEnd = segAllDay ? "23:59" : (isLast ? ev.end : "23:59");
        out.push({
          ...ev,
          date: curISO,
          endDate: shiftedEndISO,
          start: segStart,
          end: segEnd,
          allDay: segAllDay,
          occDate: occISO,
          masterId: ev.id,
          origDate: occISO,
          origEndDate: shiftedEndISO,
          isOccurrence: true,
          isMultiDaySegment: true,
          completed: occCompleted
        });
      }
    }

    if (usesWeekdays(r)) {
      const positions = uniqueSortedPositions(r.byWeekdays);
      if (positions.length === 0) return out;
      const baseWS = startOfWeekDay(baseDay);
      const effWS = startOfWeekDay(effStartDay);
      const weeksBetween = (effWS - baseWS) / 7;
      let w = maxCount ? 0 : Math.max(0, Math.floor(weeksBetween / r.interval) - 1);
      let steps = 0;
      for (;; w++) {
        if (steps++ > SAFE_STEPS) break;
        const ws = baseWS + w * r.interval * 7;
        if (ws > endDay || (untilDay !== null && ws > untilDay)) break;
        for (let i = 0; i < positions.length; i++) {
          const cand = ws + positions[i];
          if (cand < baseDay) continue;
          if (untilDay !== null && cand > untilDay) return out;
          if (maxCount && totalGenerated >= maxCount) return out;
          if (cand > endDay) return out;
          emitDay(cand);
        }
      }
    } else {
      let k;
      if (maxCount) {
        k = 0;
      } else if (r.freq === "yearly") {
        const effP = dayToParts(effStartDay);
        k = Math.max(0, Math.floor((effP.y - baseP.y) / r.interval) - 1);
      } else if (r.freq === "monthly") {
        const effP = dayToParts(effStartDay);
        const monthsBetween = (effP.y - baseP.y) * 12 + (effP.m - baseP.m);
        k = Math.max(0, Math.floor(monthsBetween / r.interval) - 1);
      } else {
        const stepDays = r.freq === "daily" ? r.interval : r.interval * 7;
        k = Math.max(0, Math.floor((effStartDay - baseDay) / stepDays) - 1);
      }
      let steps = 0;
      for (;; k++) {
        if (steps++ > SAFE_STEPS) break;
        if (maxCount && totalGenerated >= maxCount) break;
        let curDay;
        if (r.freq === "daily") curDay = baseDay + k * r.interval;
        else if (r.freq === "monthly") curDay = addMonthsDay(baseP, k * r.interval);
        else if (r.freq === "yearly") curDay = addYearsDay(baseP, k * r.interval);
        else curDay = baseDay + k * r.interval * 7;
        if (untilDay !== null && curDay > untilDay) break;
        if (curDay > endDay) break;
        emitDay(curDay);
      }
    }
    return out;
  }

  // Chỉ số 0-based của buổi occDate (tính cả buổi bị exdates); -1 nếu occDate không phải buổi hợp lệ.
  function occurrenceIndex(master, occDate) {
    const r = master && master.recurrence;
    if (!r || typeof r !== "object" || r.calendar === "lunar") return -1;
    if (!Number.isInteger(r.interval) || r.interval < 1) return -1;
    const baseP = parseISOParts(master.date);
    const occP = parseISOParts(occDate);
    if (!baseP || !occP || occDate < master.date) return -1;
    if (r.until && occDate > r.until) return -1;
    if (Array.isArray(r.exdates) && r.exdates.indexOf(occDate) !== -1) return -1;
    let index;
    if (usesWeekdays(r)) {
      const weeks = (startOfWeekDay(occP.day) - startOfWeekDay(baseP.day)) / 7;
      if (weeks % r.interval !== 0) return -1;
      const positions = uniqueSortedPositions(r.byWeekdays);
      const occPos = weekdayPos(occP.day);
      const basePos = weekdayPos(baseP.day);
      if (positions.indexOf(occPos) === -1) return -1;
      let beforeOcc = 0, beforeBase = 0;
      for (let i = 0; i < positions.length; i++) {
        if (positions[i] < occPos) beforeOcc++;
        if (positions[i] < basePos) beforeBase++;
      }
      index = (weeks / r.interval) * positions.length + beforeOcc - beforeBase;
    } else if (r.freq === "monthly" || r.freq === "yearly") {
      const years = occP.y - baseP.y;
      const units = r.freq === "yearly" ? years : years * 12 + (occP.m - baseP.m);
      if (units < 0 || units % r.interval !== 0) return -1;
      const expectedDay = r.freq === "yearly" ? addYearsDay(baseP, units) : addMonthsDay(baseP, units);
      if (expectedDay !== occP.day) return -1;
      index = units / r.interval;
    } else if (r.freq === "daily" || r.freq === "weekly") {
      const stepDays = r.freq === "daily" ? r.interval : r.interval * 7;
      const diff = occP.day - baseP.day;
      if (diff % stepDays !== 0) return -1;
      index = diff / stepDays;
    } else {
      return -1;
    }
    if (Number.isInteger(r.count) && r.count > 0 && index >= r.count) return -1;
    return index;
  }

  function isOccurrence(master, occDate) {
    return occurrenceIndex(master, occDate) !== -1;
  }

  // Số buổi chuỗi sinh ra TRƯỚC isoDate (tính cả buổi bị exdates, bị giới hạn bởi until và count).
  function countOccurrencesBefore(master, isoDate) {
    const r = master && master.recurrence;
    if (!r || typeof r !== "object" || r.calendar === "lunar") return 0;
    if (!Number.isInteger(r.interval) || r.interval < 1) return 0;
    const baseP = parseISOParts(master.date);
    const isoP = parseISOParts(isoDate);
    if (!baseP || !isoP || isoDate <= master.date) return 0;

    let limitDay = isoP.day - 1;
    if (r.until) {
      const untilP = parseISOParts(r.until);
      if (!untilP) return 0;
      if (untilP.day < limitDay) limitDay = untilP.day;
    }
    if (limitDay < baseP.day) return 0;

    let cnt = 0;
    if (usesWeekdays(r)) {
      const positions = uniqueSortedPositions(r.byWeekdays);
      if (positions.length === 0) return 0;
      const baseWS = startOfWeekDay(baseP.day);
      const limWS = startOfWeekDay(limitDay);
      const weeksDiff = (limWS - baseWS) / 7;
      const fullCycles = Math.floor(weeksDiff / r.interval);
      const basePos = weekdayPos(baseP.day);
      let beforeBase = 0;
      for (let i = 0; i < positions.length; i++) {
        if (positions[i] < basePos) beforeBase++;
      }
      if (weeksDiff % r.interval === 0) {
        const limPos = weekdayPos(limitDay);
        let leLim = 0;
        for (let i = 0; i < positions.length; i++) {
          if (positions[i] <= limPos) leLim++;
        }
        cnt = fullCycles * positions.length + leLim - beforeBase;
      } else {
        cnt = (fullCycles + 1) * positions.length - beforeBase;
      }
    } else if (r.freq === "monthly") {
      const limP = dayToParts(limitDay);
      const monthsDiff = (limP.y - baseP.y) * 12 + (limP.m - baseP.m);
      let k = Math.floor(monthsDiff / r.interval);
      while (k >= 0 && addMonthsDay(baseP, k * r.interval) > limitDay) k--;
      cnt = k >= 0 ? k + 1 : 0;
    } else if (r.freq === "yearly") {
      const limP = dayToParts(limitDay);
      let k = Math.floor((limP.y - baseP.y) / r.interval);
      while (k >= 0 && addYearsDay(baseP, k * r.interval) > limitDay) k--;
      cnt = k >= 0 ? k + 1 : 0;
    } else if (r.freq === "daily" || r.freq === "weekly") {
      const stepDays = r.freq === "daily" ? r.interval : r.interval * 7;
      cnt = Math.floor((limitDay - baseP.day) / stepDays) + 1;
    } else {
      return 0;
    }

    if (cnt < 0) cnt = 0;
    if (Number.isInteger(r.count) && r.count > 0 && cnt > r.count) cnt = r.count;
    return cnt;
  }

  Cal.recurrence = {
    expandEventInRange: expandEventInRange,
    occurrenceIndex: occurrenceIndex,
    isOccurrence: isOccurrence,
    countOccurrencesBefore: countOccurrencesBefore,
    usesWeekdays: usesWeekdays
  };
})();
