(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const FREQ_MAP = {
    daily: "DAILY",
    weekly: "WEEKLY",
    monthly: "MONTHLY",
    yearly: "YEARLY"
  };

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function escapeText(str) {
    return String(str == null ? "" : str)
      .replace(/\\/g, "\\\\")
      .replace(/\r\n|\r|\n/g, "\\n")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,");
  }

  // RFC 5545 §3.1: fold lines longer than 75 UTF-8 octets with CRLF + single space.
  function foldLine(line) {
    const s = String(line || "");
    if (s.length <= 75) return s;
    const out = [];
    let cur = "";
    let curBytes = 0;
    for (let i = 0; i < s.length; i++) {
      const cp = s.codePointAt(i);
      const ch = cp > 0xffff ? s.slice(i, i + 2) : s[i];
      if (cp > 0xffff) i++;
      const bytes = cp <= 0x7f ? 1 : (cp <= 0x7ff ? 2 : (cp <= 0xffff ? 3 : 4));
      const limit = out.length === 0 ? 75 : 74;
      if (curBytes + bytes > limit && cur.length > 0) {
        out.push(cur);
        cur = " " + ch;
        curBytes = 1 + bytes;
      } else {
        cur += ch;
        curBytes += bytes;
      }
    }
    if (cur.length > 0) out.push(cur);
    return out.join("\r\n");
  }

  function isoToBasicDate(iso) {
    return String(iso || "").replace(/-/g, "");
  }

  function hhmmToBasicTime(hhmm) {
    const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ""));
    if (!m) return "000000";
    return m[1] + m[2] + "00";
  }

  function formatUtcStamp(dateObj) {
    const d = dateObj instanceof Date && !isNaN(dateObj.getTime()) ? dateObj : new Date();
    return (
      d.getUTCFullYear() +
      pad2(d.getUTCMonth() + 1) +
      pad2(d.getUTCDate()) +
      "T" +
      pad2(d.getUTCHours()) +
      pad2(d.getUTCMinutes()) +
      pad2(d.getUTCSeconds()) +
      "Z"
    );
  }

  function buildRRule(rec, isAllDay) {
    if (!rec || typeof rec !== "object") return null;
    if (rec.calendar === "lunar") return null;
    const freq = FREQ_MAP[rec.freq];
    if (!freq) return null;
    const parts = ["FREQ=" + freq];
    const interval = parseInt(rec.interval, 10);
    if (Number.isInteger(interval) && interval > 1) {
      parts.push("INTERVAL=" + interval);
    }
    if (freq === "WEEKLY" && Array.isArray(rec.byWeekdays) && rec.byWeekdays.length > 0) {
      const seen = {};
      const days = [];
      for (let i = 0; i < rec.byWeekdays.length; i++) {
        const idx = rec.byWeekdays[i];
        if (Number.isInteger(idx) && idx >= 0 && idx <= 6 && !seen[idx]) {
          seen[idx] = true;
          days.push(DAY_CODES[idx]);
        }
      }
      if (days.length > 0) parts.push("BYDAY=" + days.join(","));
    }
    if (typeof rec.until === "string" && Cal.date.parseISODate(rec.until)) {
      parts.push("UNTIL=" + isoToBasicDate(rec.until) + (isAllDay ? "" : "T235959"));
    } else if (Number.isInteger(rec.count) && rec.count >= 1) {
      parts.push("COUNT=" + rec.count);
    }
    return "RRULE:" + parts.join(";");
  }

  function buildExDates(rec, isAllDay, startTimeBasic) {
    if (!rec || !Array.isArray(rec.exdates) || rec.exdates.length === 0) return null;
    const seen = {};
    const vals = [];
    for (let i = 0; i < rec.exdates.length; i++) {
      const iso = rec.exdates[i];
      if (typeof iso !== "string" || seen[iso] || !Cal.date.parseISODate(iso)) continue;
      seen[iso] = true;
      vals.push(isAllDay ? isoToBasicDate(iso) : (isoToBasicDate(iso) + "T" + startTimeBasic));
    }
    if (vals.length === 0) return null;
    vals.sort();
    return (isAllDay ? "EXDATE;VALUE=DATE:" : "EXDATE:") + vals.join(",");
  }

  function buildEventICS(ev, opts) {
    if (!ev || typeof ev !== "object") return null;
    const options = opts && typeof opts === "object" ? opts : {};
    const startISO = typeof ev.date === "string" ? ev.date : "";
    const startD = Cal.date.parseISODate(startISO);
    if (!startD) return null;

    const isAllDay = ev.allDay === true;
    const isPoint = ev.pointInTime === true && !isAllDay;
    const hasEndDate = !isPoint && typeof ev.endDate === "string" && ev.endDate > startISO && !!Cal.date.parseISODate(ev.endDate);
    let endISO = hasEndDate ? ev.endDate : startISO;

    const startTimeBasic = hhmmToBasicTime(ev.start || "00:00");
    const endTimeBasic = isPoint ? startTimeBasic : hhmmToBasicTime(ev.end || "23:59");

    if (!isAllDay && !isPoint && !hasEndDate) {
      const sMin = Cal.date.parseTime(ev.start || "");
      const eMin = Cal.date.parseTime(ev.end || "");
      if (sMin !== null && eMin !== null && eMin <= sMin) {
        endISO = Cal.date.toISODate(Cal.date.addDays(startD, 1));
      }
    }

    const uidBase = String(ev.id || "event").replace(/[^A-Za-z0-9._-]/g, "_");
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Sanctuary Calendar//Life OS//VI",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      "UID:" + uidBase + "@sanctuary.local",
      "DTSTAMP:" + formatUtcStamp(options.now)
    ];

    if (isAllDay) {
      const endD = Cal.date.parseISODate(endISO) || startD;
      const exclusiveEnd = Cal.date.toISODate(Cal.date.addDays(endD, 1));
      lines.push("DTSTART;VALUE=DATE:" + isoToBasicDate(startISO));
      lines.push("DTEND;VALUE=DATE:" + isoToBasicDate(exclusiveEnd));
    } else {
      lines.push("DTSTART:" + isoToBasicDate(startISO) + "T" + startTimeBasic);
      lines.push("DTEND:" + isoToBasicDate(endISO) + "T" + endTimeBasic);
    }

    lines.push("SUMMARY:" + escapeText(ev.title || "Sự kiện"));
    if (ev.description && String(ev.description).trim()) {
      lines.push("DESCRIPTION:" + escapeText(ev.description));
    }

    if (ev.recurrence && !options.singleOccurrence) {
      const rrule = buildRRule(ev.recurrence, isAllDay);
      if (rrule) lines.push(rrule);
      const exdate = buildExDates(ev.recurrence, isAllDay, startTimeBasic);
      if (exdate) lines.push(exdate);
    }

    if (typeof ev.reminderMin === "number" && Number.isFinite(ev.reminderMin) && ev.reminderMin >= 0) {
      const mins = Math.floor(ev.reminderMin);
      lines.push("BEGIN:VALARM");
      lines.push("ACTION:DISPLAY");
      lines.push("TRIGGER:-PT" + mins + "M");
      lines.push("DESCRIPTION:" + escapeText(ev.title || "Nhắc lịch"));
      lines.push("END:VALARM");
    }

    lines.push("END:VEVENT");
    lines.push("END:VCALENDAR");

    return lines.map(foldLine).join("\r\n") + "\r\n";
  }

  function buildFilename(ev) {
    const raw = String((ev && ev.title) || "su-kien")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
    const datePart = ev && typeof ev.date === "string" ? ev.date : "";
    return (raw || "su-kien") + (datePart ? ("-" + datePart) : "") + ".ics";
  }

  function downloadEventICS(ev, opts) {
    const content = buildEventICS(ev, opts);
    if (!content) return { ok: false, filename: null, content: null };
    const filename = buildFilename(ev);
    if (typeof Blob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof document !== "undefined") {
      const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      if (typeof a.click === "function") a.click();
      document.body.removeChild(a);
      if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
    }
    return { ok: true, filename: filename, content: content };
  }

  Cal.ics = {
    buildEventICS: buildEventICS,
    downloadEventICS: downloadEventICS,
    escapeText: escapeText,
    foldLine: foldLine
  };
})();
