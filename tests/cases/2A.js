// 2A: Cal.recurrence (P1-3 qua đêm/nhiều ngày, DST nửa đêm, doneDates, lunar guard),
// Cal.store.batch, calendar.v1.prefs + notify("pref"), getSyncRevision, read-ahead schemaVersion 2.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const runMod = t.runModule || (t.helpers && t.helpers.runModule);
  const T0 = 1700000000000;

  function boot(seed, opts) {
    const env = fresh(seed, opts);
    if (!env.Cal.recurrence && typeof runMod === "function") {
      runMod(env.sandbox, "recurrence.js");
    }
    return env;
  }

  function eq(a, b, msg) { assertEqual(JSON.stringify(a), JSON.stringify(b), msg); }

  function mkEv(over) {
    return Object.assign({
      id: "e1",
      title: "Ca đêm",
      date: "2026-01-12",
      endDate: "2026-01-13",
      start: "22:00",
      end: "06:00",
      categoryId: "work",
      description: "",
      recurrence: { freq: "weekly", interval: 1 },
      createdAt: T0,
      updatedAt: T0
    }, over);
  }

  // ==================== 1. P1-3: Chuỗi lặp qua đêm / nhiều ngày ====================

  test("2A: P1-3 chuỗi lặp qua đêm 22:00–06:00 sinh đoạn sáng hôm sau và occDate đúng", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    assert(Cal.recurrence && typeof Cal.recurrence.expandEventInRange === "function", "có Cal.recurrence");
    const master = Cal.store.createEvent({
      title: "Ca đêm",
      date: "2026-01-12",
      endDate: "2026-01-13",
      start: "22:00",
      end: "06:00",
      categoryId: "work",
      recurrence: { freq: "weekly", interval: 1 }
    });
    assert(master !== null, "tạo được chuỗi qua đêm");

    const mon = Cal.store.eventsForDate("2026-01-12");
    assertEqual(mon.length, 1, "thứ 2 có 1 đoạn");
    eq([mon[0].date, mon[0].start, mon[0].end, mon[0].occDate, mon[0].endDate, mon[0].isOccurrence, mon[0].isMultiDaySegment],
      ["2026-01-12", "22:00", "23:59", "2026-01-12", "2026-01-13", true, true], "đoạn tối thứ 2");

    const tue = Cal.store.eventsForDate("2026-01-13");
    assertEqual(tue.length, 1, "thứ 3 phải có đoạn sáng hôm sau");
    eq([tue[0].date, tue[0].start, tue[0].end, tue[0].occDate, tue[0].endDate, tue[0].isOccurrence, tue[0].isMultiDaySegment],
      ["2026-01-13", "00:00", "06:00", "2026-01-12", "2026-01-13", true, true], "đoạn sáng thứ 3");

    const nextTue = Cal.store.eventsForDate("2026-01-20");
    assertEqual(nextTue.length, 1, "thứ 3 tuần sau có đoạn sáng của thứ 2 tuần sau");
    eq([nextTue[0].date, nextTue[0].start, nextTue[0].end, nextTue[0].occDate, nextTue[0].endDate],
      ["2026-01-20", "00:00", "06:00", "2026-01-19", "2026-01-20"], "tuần sau");

    // Khoảng hỏi bắt đầu sau ngày bắt đầu buổi (từ thứ 3 đến thứ 5) vẫn không rơi đoạn sáng thứ 3
    const midRange = Cal.store.eventsInRange("2026-01-13", "2026-01-15");
    assertEqual(midRange.length, 1, "không rơi đoạn bắt đầu trước startISO");
    assertEqual(midRange[0].occDate, "2026-01-12", "occDate giữ ngày bắt đầu buổi");

    // AI findConflicts phải phát hiện trùng 01:00–03:00 sáng thứ 3
    const conflicts = Cal.ai.findConflicts([{
      title: "Họp khẩn",
      date: "2026-01-13",
      start: "01:00",
      end: "03:00",
      categoryId: "work",
      recurrence: null
    }]);
    assertEqual(conflicts[0].length, 1, "AI phát hiện trùng với ca đêm kéo sang sáng");
    eq([conflicts[0][0].date, conflicts[0][0].title], ["2026-01-13", "Ca đêm"], "chi tiết trùng");
  });

  test("2A: P1-3 chuỗi lặp 3 ngày, exdates và until hoạt động đúng trên mọi đoạn", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    const master = Cal.store.createEvent({
      title: "Hội thảo",
      date: "2026-01-05",
      endDate: "2026-01-07",
      start: "10:00",
      end: "14:00",
      categoryId: "work",
      recurrence: { freq: "weekly", interval: 1, until: "2026-01-19", exdates: ["2026-01-12"] }
    });
    assert(master !== null, "tạo chuỗi 3 ngày");

    // Tuần 1 (05..07): ngày giữa allDay, hỏi riêng ngày cuối vẫn thấy 00:00–14:00
    const d1 = Cal.store.eventsForDate("2026-01-06");
    eq([d1.length, d1[0].allDay, d1[0].start, d1[0].end, d1[0].occDate], [1, true, "00:00", "23:59", "2026-01-05"], "ngày giữa");
    const d2 = Cal.store.eventsForDate("2026-01-07");
    eq([d2.length, d2[0].allDay, d2[0].start, d2[0].end, d2[0].occDate], [1, false, "00:00", "14:00", "2026-01-05"], "ngày cuối");

    // Tuần 2 (12..14) bị exdate → cả 3 ngày đều không có đoạn nào
    assertEqual(Cal.store.eventsInRange("2026-01-12", "2026-01-14").length, 0, "exdate loại đủ 3 đoạn");

    // Tuần 3 (19..21): bắt đầu đúng ngày until (19) → vẫn có đoạn 20 và 21; tuần 4 (26) không có
    const tail = Cal.store.eventsInRange("2026-01-20", "2026-01-30");
    eq(tail.map(function (e) { return e.date + ":" + e.occDate; }), ["2026-01-20:2026-01-19", "2026-01-21:2026-01-19"], "đoạn tiếp sau until");
  });

  // ==================== 2. 6.000 trường hợp ngẫu nhiên vs brute-force ====================

  function makeRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  function randInt(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }

  function utcDayFromISO(iso) {
    const p = iso.split("-");
    return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
  }
  function isoFromUTCDay(day) {
    const d = new Date(day * 86400000);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  }
  function weekdayOfDay(day) { return ((day + 4) % 7 + 7) % 7; }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function addMonthsISO(baseISO, n) {
    const p = baseISO.split("-");
    const y = +p[0], m = +p[1] - 1, da = +p[2];
    const total = y * 12 + m + n;
    const ny = Math.floor(total / 12);
    const nm = ((total % 12) + 12) % 12 + 1;
    const nd = Math.min(da, daysInMonth(ny, nm));
    return ny + "-" + String(nm).padStart(2, "0") + "-" + String(nd).padStart(2, "0");
  }
  function addYearsISO(baseISO, n) {
    const p = baseISO.split("-");
    const y = +p[0] + n, m = +p[1], da = +p[2];
    const nd = (m === 2 && da === 29 && daysInMonth(y, 2) === 28) ? 28 : da;
    return y + "-" + String(m).padStart(2, "0") + "-" + String(nd).padStart(2, "0");
  }

  // Tham chiếu brute-force từng bước từ ngày gốc, thuần UTC không lệ thuộc TZ
  function bruteForceExpand(ev, startISO, endISO) {
    const r = ev.recurrence;
    const baseDay = utcDayFromISO(ev.date);
    const span = (ev.endDate && ev.endDate > ev.date) ? (utcDayFromISO(ev.endDate) - baseDay) : 0;
    const startDay = utcDayFromISO(startISO);
    const endDay = utcDayFromISO(endISO);
    const untilDay = r.until ? utcDayFromISO(r.until) : null;
    const maxCount = (Number.isInteger(r.count) && r.count > 0) ? r.count : null;
    const ex = Object.create(null);
    (r.exdates || []).forEach(function (d) { ex[d] = true; });
    const done = Object.create(null);
    (r.doneDates || []).forEach(function (d) { done[d] = true; });

    const occDays = [];
    if (r.freq === "weekly" && Array.isArray(r.byWeekdays) && r.byWeekdays.length > 0) {
      const seen = Object.create(null);
      const posList = [];
      r.byWeekdays.forEach(function (wd) {
        const pos = wd === 0 ? 6 : wd - 1;
        if (!seen[pos]) { seen[pos] = true; posList.push(pos); }
      });
      posList.sort(function (a, b) { return a - b; });
      const baseWd = weekdayOfDay(baseDay);
      const baseWS = baseDay - (baseWd === 0 ? 6 : baseWd - 1);
      let gen = 0;
      for (let w = 0; w < 5000; w++) {
        const ws = baseWS + w * r.interval * 7;
        if (ws > endDay || (untilDay !== null && ws > untilDay)) break;
        for (let i = 0; i < posList.length; i++) {
          const cand = ws + posList[i];
          if (cand < baseDay) continue;
          if (untilDay !== null && cand > untilDay) break;
          if (maxCount !== null && gen >= maxCount) break;
          if (cand > endDay) break;
          gen++;
          occDays.push(cand);
        }
        if (maxCount !== null && gen >= maxCount) break;
      }
    } else {
      let gen = 0;
      for (let k = 0; k < 5000; k++) {
        if (maxCount !== null && gen >= maxCount) break;
        let cand;
        if (r.freq === "daily") cand = baseDay + k * r.interval;
        else if (r.freq === "weekly") cand = baseDay + k * r.interval * 7;
        else if (r.freq === "monthly") cand = utcDayFromISO(addMonthsISO(ev.date, k * r.interval));
        else cand = utcDayFromISO(addYearsISO(ev.date, k * r.interval));
        if (untilDay !== null && cand > untilDay) break;
        if (cand > endDay) break;
        gen++;
        occDays.push(cand);
      }
    }

    const out = [];
    for (let i = 0; i < occDays.length; i++) {
      const od = occDays[i];
      const occISO = isoFromUTCDay(od);
      if (ex[occISO]) continue;
      if (od + span < startDay || od > endDay) continue;
      const comp = !!done[occISO];
      if (span === 0) {
        out.push(occISO + "|" + occISO + "|" + ev.start + "-" + ev.end + "|" + comp);
      } else {
        for (let j = 0; j <= span; j++) {
          const cur = od + j;
          if (cur < startDay || cur > endDay) continue;
          const isFirst = j === 0, isLast = j === span;
          const allDay = ev.allDay === true || (!isFirst && !isLast);
          const s = allDay ? "00:00" : (isFirst ? ev.start : "00:00");
          const e = allDay ? "23:59" : (isLast ? ev.end : "23:59");
          out.push(isoFromUTCDay(cur) + "|" + occISO + "|" + s + "-" + e + "|" + comp);
        }
      }
    }
    return { sig: out, occDays: occDays };
  }

  test("2A: 6.000 trường hợp recurrence ngẫu nhiên khớp tuyệt đối brute-force", function () {
    const env = boot(EMPTY);
    const R = env.Cal.recurrence;
    const rng = makeRng(20260201);
    const freqs = ["daily", "weekly", "monthly", "yearly"];
    const anchorDay = utcDayFromISO("2026-06-15");

    for (let tIdx = 0; tIdx < 6000; tIdx++) {
      const freq = freqs[tIdx % 4];
      const baseDay = anchorDay + randInt(rng, -500, 200);
      const baseISO = isoFromUTCDay(baseDay);
      const span = rng() < 0.35 ? randInt(rng, 1, 3) : 0;
      const interval = freq === "yearly" ? randInt(rng, 1, 4)
        : (freq === "monthly" ? randInt(rng, 1, 8) : randInt(rng, 1, 10));
      const rec = { freq: freq, interval: interval };
      if (freq === "weekly" && rng() < 0.65) {
        const wds = [];
        const cnt = randInt(rng, 1, 4);
        for (let j = 0; j < cnt; j++) wds.push(randInt(rng, 0, 6));
        rec.byWeekdays = wds;
      }
      if (rng() < 0.4) rec.count = randInt(rng, 1, 25);
      if (rng() < 0.4) rec.until = isoFromUTCDay(baseDay + randInt(rng, 0, 400));
      if (rng() < 0.3) {
        rec.exdates = [isoFromUTCDay(baseDay + randInt(rng, 0, 60)), isoFromUTCDay(anchorDay + randInt(rng, -30, 30))];
      }
      if (rng() < 0.3) {
        rec.doneDates = [isoFromUTCDay(baseDay + randInt(rng, 0, 60)), isoFromUTCDay(anchorDay + randInt(rng, -30, 30))];
      }
      const ev = {
        id: "r" + tIdx,
        title: "Case " + tIdx,
        date: baseISO,
        start: span > 0 ? "22:00" : "09:00",
        end: span > 0 ? "06:00" : "10:00",
        categoryId: "work",
        description: "",
        recurrence: rec
      };
      if (span > 0) ev.endDate = isoFromUTCDay(baseDay + span);
      if (rng() < 0.15) ev.allDay = true;

      const startDay = anchorDay + randInt(rng, -120, 120);
      const startISO = isoFromUTCDay(startDay);
      const endISO = isoFromUTCDay(startDay + randInt(rng, 0, 90));

      const got = R.expandEventInRange(ev, startISO, endISO).map(function (o) {
        return o.date + "|" + o.occDate + "|" + o.start + "-" + o.end + "|" + (o.completed === true);
      });
      const want = bruteForceExpand(ev, startISO, endISO);
      if (got.join(",") !== want.sig.join(",")) {
        throw new Error("Mismatch at case " + tIdx + " ev=" + JSON.stringify(ev) + " range=" + startISO + ".." + endISO + "\n got=" + got.join(",") + "\nwant=" + want.sig.join(","));
      }
      // Kiểm tra isOccurrence & countOccurrencesBefore trên một mẫu buổi sinh ra
      if (want.occDays.length > 0 && tIdx % 10 === 0) {
        const idx = randInt(rng, 0, want.occDays.length - 1);
        const probeISO = isoFromUTCDay(want.occDays[idx]);
        const isEx = Array.isArray(rec.exdates) && rec.exdates.indexOf(probeISO) !== -1;
        assertEqual(R.isOccurrence(ev, probeISO), !isEx, "isOccurrence case " + tIdx);
        assertEqual(R.countOccurrencesBefore(ev, probeISO), idx, "countOccurrencesBefore case " + tIdx);
      }
    }
  });

  // ==================== 3. DST nửa đêm (America/Santiago) & hiệu năng ====================

  test("2A: DST nửa đêm (2026-09-06 & 2026-04-05) không làm rớt buổi lặp hay đoạn qua đêm", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    // Spring-forward tại America/Santiago: 2026-09-06 (00:00 nhảy 01:00)
    // Fall-back tại America/Santiago: 2026-04-05 (00:00 lặp hai lần)
    ["2026-09-06", "2026-04-05"].forEach(function (dstDate) {
      ["daily", "weekly", "monthly", "yearly"].forEach(function (freq) {
        const ev = {
          id: "dst-" + dstDate + "-" + freq,
          title: "DST",
          date: dstDate,
          start: "09:00",
          end: "10:00",
          categoryId: "work",
          recurrence: freq === "weekly" ? { freq: "weekly", interval: 1, byWeekdays: [0, 3] } : { freq: freq, interval: 1 }
        };
        const same = Cal.recurrence.expandEventInRange(ev, dstDate, dstDate);
        assertEqual(same.length, 1, dstDate + " " + freq + ": không rớt buổi đầu đúng ngày DST");
        assertEqual(same[0].date, dstDate, "ngày khớp");
        assertEqual(Cal.recurrence.isOccurrence(ev, dstDate), true, "isOccurrence đúng ngày DST");
      });
    });

    // Chuỗi qua đêm vắt qua nửa đêm DST 2026-09-05 22:00 → 2026-09-06 06:00
    const night = {
      id: "dst-night",
      title: "Ca đêm DST",
      date: "2026-08-29",
      endDate: "2026-08-30",
      start: "22:00",
      end: "06:00",
      categoryId: "work",
      recurrence: { freq: "weekly", interval: 1 }
    };
    const segs = Cal.recurrence.expandEventInRange(night, "2026-09-05", "2026-09-06");
    eq(segs.map(function (s) { return s.date + " " + s.start + "-" + s.end + " (" + s.occDate + ")"; }),
      ["2026-09-05 22:00-23:59 (2026-09-05)", "2026-09-06 00:00-06:00 (2026-09-05)"], "qua đêm vắt qua DST");
  });

  test("2A: hiệu năng mở rộng 1 tháng với 3.000 sự kiện / 120 chuỗi nhanh", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    const events = [];
    for (let i = 0; i < 2880; i++) {
      const day = 1 + (i % 28);
      const m = 1 + (i % 12);
      const hr = 7 + (i % 14);
      events.push({
        id: "s" + i, title: "Ev " + i,
        date: "2026-" + String(m).padStart(2, "0") + "-" + String(day).padStart(2, "0"),
        start: String(hr).padStart(2, "0") + ":00", end: String(hr + 1).padStart(2, "0") + ":00",
        categoryId: "work", description: "", createdAt: T0, updatedAt: T0
      });
    }
    const freqs = ["daily", "weekly", "monthly", "yearly"];
    for (let j = 0; j < 120; j++) {
      const f = freqs[j % 4];
      const hr = 7 + (j % 14);
      events.push({
        id: "r" + j, title: "Rec " + j,
        date: "2025-01-" + String(1 + (j % 28)).padStart(2, "0"),
        start: String(hr).padStart(2, "0") + ":00", end: String(hr + 1).padStart(2, "0") + ":00",
        categoryId: "work", description: "",
        recurrence: f === "weekly" ? { freq: "weekly", interval: 1, byWeekdays: [1, 3, 5] } : { freq: f, interval: 1 },
        createdAt: T0, updatedAt: T0
      });
    }
    Cal.store.applyRemoteState({ schemaVersion: 1, events: events, settings: {} });
    // Warm up JIT, then take median of 5 runs
    Cal.store.eventsInRange("2026-06-01", "2026-06-30");
    Cal.store.eventsInRange("2026-06-01", "2026-06-30");
    const samples = [];
    let res = null;
    for (let s = 0; s < 5; s++) {
      const t0 = Date.now();
      res = Cal.store.eventsInRange("2026-06-01", "2026-06-30");
      samples.push(Date.now() - t0);
    }
    samples.sort(function (a, b) { return a - b; });
    const medianMs = samples[2];
    assert(res.length > 500, "đã mở rộng đủ sự kiện (" + res.length + ")");
    assert(medianMs <= 15, "mở rộng 3000 sự kiện / 120 chuỗi quá chậm: median=" + medianMs + "ms samples=" + samples.join(","));
  });

  // ==================== 4. Cal.store.batch(fn) ====================

  test("2A: batch() gộp 30 thao tác thành 1 lần ghi calendar.v1, 1 notify, 1 bumpSyncRevision", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    let writes = 0;
    const origSet = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) {
      if (k === "calendar.v1") writes++;
      return origSet.call(this, k, v);
    };
    let notifies = 0;
    Cal.store.subscribe(function () { notifies++; });
    const revBefore = Cal.store.getSyncRevision();

    const ret = Cal.store.batch(function () {
      for (let i = 0; i < 20; i++) {
        Cal.store.createEvent({
          title: "Batch " + i,
          date: "2026-03-" + String(1 + (i % 28)).padStart(2, "0"),
          start: "09:00", end: "10:00", categoryId: "work"
        });
      }
      for (let j = 0; j < 5; j++) Cal.store.addTask({ title: "Task " + j });
      for (let k = 0; k < 5; k++) Cal.store.addHabit({ title: "Habit " + k });
      return "ok-30";
    });

    assertEqual(ret, "ok-30", "trả về kết quả của fn");
    assertEqual(writes, 1, "đúng 1 lần setItem calendar.v1");
    assertEqual(notifies, 1, "đúng 1 lần notify");
    assertEqual(Cal.store.getSyncRevision(), revBefore + 1, "syncRevision tăng đúng 1");
    assertEqual(Cal.store.allEvents().length, 20, "đủ 20 sự kiện");
    assertEqual(Cal.store.getTasks().length, 5, "đủ 5 việc");
    assertEqual(Cal.store.getHabits().length, 5, "đủ 5 thói quen");
  });

  test("2A: batch() lồng nhau commit 1 lần; ném lỗi hoặc quota đầy rollback sạch với 0 notify", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    let writes = 0;
    const origSet = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) {
      if (k === "calendar.v1") writes++;
      return origSet.call(this, k, v);
    };
    let notifies = 0;
    Cal.store.subscribe(function () { notifies++; });

    // 1. Nested batch commits once
    Cal.store.batch(function () {
      Cal.store.createEvent({ title: "A", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work" });
      Cal.store.batch(function () {
        Cal.store.createEvent({ title: "B", date: "2026-03-02", start: "09:00", end: "10:00", categoryId: "work" });
      });
      assertEqual(writes, 0, "chưa ghi trước khi batch ngoài thoát");
      assertEqual(notifies, 0, "chưa notify trước khi batch ngoài thoát");
    });
    eq([writes, notifies, Cal.store.allEvents().length], [1, 1, 2], "nested batch ghi 1 lần");

    // 2. Throw midway rolls back cleanly & rethrows
    writes = 0; notifies = 0;
    const revBeforeThrow = Cal.store.getSyncRevision();
    const stateBeforeThrow = JSON.stringify(Cal.store.getState());
    let caught = null;
    try {
      Cal.store.batch(function () {
        Cal.store.createEvent({ title: "C", date: "2026-03-03", start: "09:00", end: "10:00", categoryId: "work" });
        Cal.store.addTask({ title: "T" });
        throw new Error("boom-batch");
      });
    } catch (e) { caught = e; }
    assert(caught && caught.message === "boom-batch", "ném lại đúng lỗi");
    eq([writes, notifies, Cal.store.getSyncRevision()], [0, 0, revBeforeThrow], "không ghi, không notify, không tăng revision");
    assertEqual(JSON.stringify(Cal.store.getState()), stateBeforeThrow, "state trả về nguyên trạng");

    // 3. Quota exceeded on final save rolls back cleanly & returns null
    writes = 0; notifies = 0;
    const revBeforeQuota = Cal.store.getSyncRevision();
    env.localStorage.quotaExceeded = true;
    const res = Cal.store.batch(function () {
      Cal.store.createEvent({ title: "D", date: "2026-03-04", start: "09:00", end: "10:00", categoryId: "work" });
      return "should-fail";
    });
    env.localStorage.quotaExceeded = false;
    assertEqual(res, null, "quota đầy trả null");
    assertEqual(notifies, 0, "không notify khi lưu hỏng");
    assertEqual(Cal.store.getSyncRevision(), revBeforeQuota, "không tăng revision khi lưu hỏng");
    assertEqual(Cal.store.lastSaveReason(), "quota", "ghi nhận lý do quota");
    assertEqual(JSON.stringify(Cal.store.getState()), stateBeforeThrow, "rollback sạch");
  });

  // ==================== 5. calendar.v1.prefs & notify("pref") ====================

  test("2A: đổi pref chỉ ghi calendar.v1.prefs, không đụng calendar.v1, không tăng syncRevision, phát notify('pref')", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    const keysWritten = [];
    const origSet = env.localStorage.setItem;
    env.localStorage.setItem = function (k, v) {
      keysWritten.push(k);
      return origSet.call(this, k, v);
    };
    const sources = [];
    Cal.store.subscribe(function (_st, src) { sources.push(src); });
    const rev0 = Cal.store.getSyncRevision();

    Cal.store.setSettings({ theme: "light", view: "week", hourHeight: 60, pixelScene: "rain" });
    Cal.store.setSidebarCollapsed(true);

    assert(keysWritten.length >= 2, "đã ghi prefs");
    assert(keysWritten.every(function (k) { return k === "calendar.v1.prefs"; }), "chỉ ghi calendar.v1.prefs, nhận: " + keysWritten.join(","));
    assertEqual(Cal.store.getSyncRevision(), rev0, "không tăng syncRevision");
    eq(sources, ["pref", "pref"], "phát notify('pref')");

    // Tải lại vẫn giữ prefs từ calendar.v1.prefs
    const again = boot(undefined, { data: env.data });
    const s = again.Cal.store.getSettings();
    eq([s.theme, s.view, s.hourHeight, s.pixelScene, s.sidebarCollapsed], ["light", "week", 60, "rain", true], "tải lại giữ prefs");

    // Dự phòng fallback từ calendar.v1 khi calendar.v1.prefs thiếu khóa
    delete env.data["calendar.v1.prefs"];
    env.data["calendar.v1"] = JSON.stringify({ schemaVersion: 1, events: [], settings: { theme: "light", view: "agenda", hourHeight: 72 } });
    const legacy = boot(undefined, { data: env.data });
    eq([legacy.Cal.store.getSettings().theme, legacy.Cal.store.getSettings().view, legacy.Cal.store.getSettings().hourHeight],
      ["light", "agenda", 72], "fallback calendar.v1 cho dữ liệu cũ");

    // Khi đổi trường đồng bộ: ghi calendar.v1, tăng syncRevision, notify(undefined)
    keysWritten.length = 0;
    sources.length = 0;
    Cal.store.setSettings({ hiddenCategories: ["study"], theme: "dark" });
    assert(keysWritten.indexOf("calendar.v1") !== -1, "ghi calendar.v1 khi đổi trường đồng bộ");
    assertEqual(Cal.store.getSyncRevision(), rev0 + 1, "tăng syncRevision");
    eq(sources, [undefined], "notify source là undefined");
  });

  test("2A: P1-8 đổi pref khi chỉ đọc hoặc quota đầy vẫn cập nhật RAM và gọi notify('pref')", function () {
    [true, false].forEach(function (ro) {
      const env = boot(JSON.stringify({ schemaVersion: ro ? 3 : 1, events: [], settings: {} }));
      const { Cal } = env;
      if (!ro) env.localStorage.quotaExceeded = true;
      const beforeV1 = env.data["calendar.v1"];
      const sources = [];
      Cal.store.subscribe(function (_st, src) { sources.push(src); });
      Cal.store.setSettings({ view: "week", theme: "light" });
      Cal.store.setSidebarCollapsed(true);
      eq([Cal.store.getSettings().view, Cal.store.getSettings().theme, Cal.store.getSettings().sidebarCollapsed],
        ["week", "light", true], (ro ? "ro" : "quota") + ": cập nhật RAM");
      eq(sources, ["pref", "pref"], "gọi notify('pref')");
      assertEqual(Cal.store.saveError(), true, "vẫn báo saveError");
      assertEqual(Cal.store.lastSaveReason(), ro ? "readonly" : "quota", "đúng lý do");
      assertEqual(env.data["calendar.v1"], beforeV1, "không ghi calendar.v1");
    });
  });

  // ==================== 6. Read-ahead schemaVersion 2, reminderMin, calendar: "lunar" ====================

  test("2A: read-ahead schemaVersion 2 không chỉ đọc, không hạ về 1, không tự nâng v1 lên 2, v3 chỉ đọc", function () {
    // 1. v1 stays v1
    const env1 = boot(EMPTY);
    env1.Cal.store.createEvent({ title: "A", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", reminderMin: 15 });
    assertEqual(JSON.parse(env1.data["calendar.v1"]).schemaVersion, 1, "v1 không tự nâng lên 2");
    assertEqual(env1.Cal.store.getSyncPayload().schemaVersion, 1, "payload giữ v1");

    // 2. Load v2 with reminderMin, calendar: "lunar", doneDates
    const lunarEv = mkEv({
      id: "lun1", title: "Giỗ tổ", date: "2026-04-26", endDate: undefined, start: "08:00", end: "10:00",
      reminderMin: 30,
      recurrence: { freq: "yearly", interval: 1, calendar: "lunar", doneDates: ["2026-04-26", "2025-04-07", "2026-04-26"] }
    });
    delete lunarEv.endDate;
    const env2 = boot(JSON.stringify({ schemaVersion: 2, events: [lunarEv], settings: {} }));
    assertEqual(env2.Cal.store.isReadOnly(), false, "v2 không chỉ đọc");
    assertEqual(env2.Cal.store.allEvents().length, 1, "calendar:'lunar' là sự kiện hợp lệ, không bị đẩy vào unknownEvents");
    const got = env2.Cal.store.allEvents()[0];
    assertEqual(got.reminderMin, 30, "giữ reminderMin");
    assertEqual(got.recurrence.calendar, "lunar", "giữ calendar:'lunar'");
    eq(got.recurrence.doneDates, ["2025-04-07", "2026-04-26"], "doneDates khử trùng & sắp xếp");
    // Không mở rộng bằng toán dương lịch
    assertEqual(env2.Cal.store.eventsInRange("2026-01-01", "2027-12-31").length, 0, "lunar chưa mở rộng");

    // Lưu thêm sự kiện vẫn giữ schemaVersion 2 (không hạ về 1)
    env2.Cal.store.createEvent({ title: "B", date: "2026-05-01", start: "09:00", end: "10:00", categoryId: "work" });
    assertEqual(JSON.parse(env2.data["calendar.v1"]).schemaVersion, 2, "không hạ schemaVersion 2 về 1");
    assertEqual(env2.Cal.store.getSyncPayload().schemaVersion, 2, "payload giữ v2");

    // applyRemoteState với schemaVersion 1 sau khi đã thấy v2 cũng KHÔNG hạ về 1
    assertEqual(env2.Cal.store.applyRemoteState({ schemaVersion: 1, events: [lunarEv], settings: {} }).applied, true, "áp remote v1");
    assertEqual(JSON.parse(env2.data["calendar.v1"]).schemaVersion, 2, "không bao giờ hạ v2 về v1");

    // applyRemoteState v2 nâng highestSeen lên 2
    assertEqual(env1.Cal.store.applyRemoteState({ schemaVersion: 2, events: [lunarEv], settings: {} }).applied, true, "áp remote v2");
    assertEqual(JSON.parse(env1.data["calendar.v1"]).schemaVersion, 2, "ghi lại v2 sau khi nhận từ đám mây");
    assertEqual(env1.Cal.store.getSyncPayload().schemaVersion, 2, "payload giữ v2");

    // importBackup v2 nâng highestSeen lên 2
    const envImp = boot(EMPTY);
    assertEqual(envImp.Cal.store.importBackup({ schemaVersion: 2, events: [lunarEv], settings: {} }, { mode: "merge" }).saved, true, "import v2");
    assertEqual(JSON.parse(envImp.data["calendar.v1"]).schemaVersion, 2, "import v2 không hạ về 1");

    // schemaVersion 3 vẫn kích hoạt chỉ đọc & too_new
    const env3 = boot(JSON.stringify({ schemaVersion: 3, events: [], settings: {} }));
    assertEqual(env3.Cal.store.isReadOnly(), true, "v3 chỉ đọc");
    assertEqual(env1.Cal.store.applyRemoteState({ schemaVersion: 3, events: [], settings: {} }).reason, "too_new", "remote v3 too_new");
    assertEqual(env1.Cal.store.importBackup({ schemaVersion: 3, events: [] }).reason, "too_new", "import v3 too_new");
    assertEqual(env1.Cal.store.previewBackup({ schemaVersion: 3, events: [] }).reason, "too_new", "preview v3 too_new");

    // Kiểm tra validate reminderMin & calendar & doneDates
    assert(env1.Cal.store.createEvent({ title: "OK0", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", reminderMin: 0 }) !== null, "0 phút hợp lệ");
    assert(env1.Cal.store.createEvent({ title: "OKmax", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", reminderMin: 10080 }) !== null, "10080 phút hợp lệ");
    assert(env1.Cal.store.createEvent({ title: "OKnull", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", reminderMin: null }) !== null, "null hợp lệ");
    assertEqual(env1.Cal.store.createEvent({ title: "Bad1", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", reminderMin: -1 }), null, "âm bị từ chối");
    assertEqual(env1.Cal.store.createEvent({ title: "Bad2", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", reminderMin: 10081 }), null, ">10080 bị từ chối");
    assertEqual(env1.Cal.store.createEvent({ title: "Bad3", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", reminderMin: 1.5 }), null, "số lẻ bị từ chối");
    assertEqual(env1.Cal.store.createEvent({ title: "BadCal", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", recurrence: { freq: "daily", interval: 1, calendar: "mars" } }), null, "calendar lạ bị từ chối");
    assertEqual(env1.Cal.store.createEvent({ title: "BadDone", date: "2026-03-01", start: "09:00", end: "10:00", categoryId: "work", recurrence: { freq: "daily", interval: 1, doneDates: ["bad"] } }), null, "doneDates sai ngày bị từ chối");
  });

  // ==================== 7. toggleEventCompleted(id, occDate) ====================

  test("2A: toggleEventCompleted(id, occDate) chỉ bật/tắt đúng 1 buổi trong recurrence.doneDates", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    const ev = Cal.store.createEvent({
      title: "Ca đêm",
      date: "2026-01-12",
      endDate: "2026-01-13",
      start: "22:00",
      end: "06:00",
      categoryId: "work",
      recurrence: { freq: "weekly", interval: 1 }
    });

    // Bật hoàn thành cho buổi 2026-01-12
    const after1 = Cal.store.toggleEventCompleted(ev.id, "2026-01-12");
    assert(after1 !== null, "toggle thành công");
    eq(after1.recurrence.doneDates, ["2026-01-12"], "doneDates chứa 2026-01-12");
    assert(after1.completed !== true, "không lật completed của cả chuỗi");

    // Cả hai đoạn (tối 12 & sáng 13) đều completed=true; tuần sau (19 & 20) vẫn false
    assertEqual(Cal.store.eventsForDate("2026-01-12")[0].completed, true, "tối 12 xong");
    assertEqual(Cal.store.eventsForDate("2026-01-13")[0].completed, true, "sáng 13 xong");
    assertEqual(Cal.store.eventsForDate("2026-01-19")[0].completed, false, "tối 19 chưa xong");
    assertEqual(Cal.store.eventsForDate("2026-01-20")[0].completed, false, "sáng 20 chưa xong");

    // Thêm buổi 2026-01-26 rồi tách buổi 2026-01-12 bằng detachOccurrence
    Cal.store.toggleEventCompleted(ev.id, "2026-01-26");
    const detached = Cal.store.detachOccurrence(ev.id, "2026-01-12", { title: "Ca riêng" });
    assertEqual(detached.completed, true, "detachOccurrence giữ trạng thái hoàn thành của buổi đó");
    const masterAfterDetach = Cal.store.allEvents().find(function (e) { return e.id === ev.id; });
    eq(masterAfterDetach.recurrence.doneDates, ["2026-01-26"], "master bỏ occDate đã tách khỏi doneDates");

    // splitSeries tách doneDates đúng 2 nửa
    Cal.store.toggleEventCompleted(ev.id, "2026-01-19");
    const split = Cal.store.splitSeries(ev.id, "2026-01-26", { title: "Ca mới" });
    eq(split.before.recurrence.doneDates, ["2026-01-19"], "before giữ doneDates < occDate");
    eq(split.after.recurrence.doneDates, ["2026-01-26"], "after giữ doneDates >= occDate");

    // Tắt lại buổi 2026-01-26 trên phần sau
    const afterOff = Cal.store.toggleEventCompleted(split.after.id, "2026-01-26");
    eq(afterOff.recurrence.doneDates, [], "tắt hoàn thành xóa khỏi doneDates");
    assertEqual(Cal.store.eventsForDate("2026-01-26")[0].completed, false, "buổi 26 trở về chưa xong");

    // Ngày sai bị từ chối
    assertEqual(Cal.store.toggleEventCompleted(split.after.id, "2026-02-30"), null, "occDate không hợp lệ trả null");

    // Không truyền occDate trên sự kiện đơn vẫn giữ hành vi cũ (đồng bộ task)
    const task = Cal.store.addTask({ title: "Việc đơn" });
    const sched = Cal.store.scheduleTask(task.id, { date: "2026-02-01", start: "10:00", end: "11:00" });
    const doneSingle = Cal.store.toggleEventCompleted(sched.event.id);
    assertEqual(doneSingle.completed, true, "sự kiện đơn bật completed");
    assertEqual(Cal.store.getTasks()[0].completed, true, "task liên kết bật theo");
  });
};
