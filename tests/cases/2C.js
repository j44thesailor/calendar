// Task 2C: CSS --hh zoom không vẽ lại lưới giờ, thanh nhiều ngày lặp lại, và tách Cal.audio khỏi calendar-views.
const fs = require("fs");
const path = require("path");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function setupTimegrid(events, opts) {
    const o = opts || {};
    const env = fresh(EMPTY);
    const { Cal, document: doc } = env;
    const vc = doc.createElement("div");
    vc.id = "view-container";
    doc.body.appendChild(vc);
    const state = {
      currentDate: Cal.date.parseISODate(o.date || "2026-01-06"),
      view: o.view || "week",
      hiddenCategories: [],
      showLunar: false
    };
    if (o.view === "day") Cal.views.renderDay(vc, state, events || []);
    else Cal.views.renderWeek(vc, state, events || []);
    return Object.assign(env, { vc: vc, state: state });
  }

  test("2C: timegrid positions timecol, ticks, daycols, hourlines, events, nowline, and AI ghosts with var(--hh)", function () {
    const env = fresh(EMPTY);
    const { Cal, document: doc } = env;
    const todayIso = Cal.date.toISODate(new Date());
    const vc = doc.createElement("div");
    vc.id = "view-container";
    doc.body.appendChild(vc);

    Cal.views.setAiPreview({
      events: [{ title: "AI Mới", date: todayIso, start: "14:00", end: "15:30" }],
      updates: [{
        before: { title: "Đổi giờ", date: todayIso, start: "10:00", end: "11:00" },
        after: { title: "Đổi giờ", date: todayIso, start: "11:00", end: "12:30" }
      }],
      deletes: [{ occDate: todayIso, before: { title: "Xóa", date: todayIso, start: "16:00", end: "17:00" } }]
    });

    const events = [
      { id: "e1", title: "Họp 1 giờ", date: todayIso, start: "09:00", end: "10:00", categoryId: "work", description: "", recurrence: null },
      { id: "e2", title: "Nhanh 15p", date: todayIso, start: "13:00", end: "13:15", categoryId: "work", description: "", recurrence: null }
    ];
    Cal.views.renderWeek(vc, { currentDate: new Date(), view: "week", hiddenCategories: [], showLunar: false }, events);

    const wrap = vc.querySelector(".timegrid");
    const body = vc.querySelector(".tg-body");
    assertEqual(wrap.style.getPropertyValue("--hh"), "48px", ".timegrid sets --hh");
    assertEqual(body.style.getPropertyValue("--hh"), "48px", ".tg-body sets --hh");

    const timeCol = vc.querySelector(".tg-timecol");
    assert(timeCol.style.height.indexOf("var(--hh") !== -1, ".tg-timecol height uses var(--hh)");

    const ticks = vc.querySelectorAll(".tg-tick");
    assertEqual(ticks.length, 25, "25 hour ticks");
    assertEqual(ticks[0].style.top, "8px", "00:00 tick stays inside top viewport");
    assert(ticks[1].style.top.indexOf("var(--hh") !== -1, "01:00 tick uses var(--hh)");
    assert(ticks[24].style.top.indexOf("var(--hh") !== -1, "24:00 tick uses var(--hh)");

    const dayCols = vc.querySelectorAll(".tg-daycol");
    assertEqual(dayCols.length, 7, "7 day columns");
    dayCols.forEach(function (c) {
      assert(c.style.height.indexOf("var(--hh") !== -1, ".tg-daycol height uses var(--hh)");
    });

    const hourLines = dayCols[0].querySelectorAll(".tg-hourline");
    assertEqual(hourLines.length, 25, "25 hour lines per daycol");
    assert(hourLines[9].style.top.indexOf("var(--hh") !== -1, ".tg-hourline top uses var(--hh)");

    const evNodes = vc.querySelectorAll(".tg-event");
    const longEv = evNodes.find(function (n) { return n.dataset.eventId === "e1"; });
    const shortEv = evNodes.find(function (n) { return n.dataset.eventId === "e2"; });
    assert(longEv.style.top.indexOf("var(--hh") !== -1, "long .tg-event top uses var(--hh)");
    assert(longEv.style.height.indexOf("var(--hh") !== -1, "long .tg-event height uses var(--hh)");
    assert(shortEv.style.top.indexOf("var(--hh") !== -1, "short .tg-event top uses var(--hh)");
    assert(parseFloat(shortEv.style.height) >= 20, "short 15m event keeps >= 20px clamp");

    const nowLine = vc.querySelector(".tg-nowline");
    assert(nowLine !== null, ".tg-nowline rendered on today column");
    assert(nowLine.style.top.indexOf("var(--hh") !== -1, ".tg-nowline top uses var(--hh)");

    const ghosts = vc.querySelectorAll(".tg-ghost-ai");
    assertEqual(ghosts.length, 4, "all 4 AI ghosts rendered on matching daycol");
    ghosts.forEach(function (g) {
      assert(g.style.top.indexOf("var(--hh") !== -1, ".tg-ghost-ai top uses var(--hh)");
      assert(g.style.height.indexOf("var(--hh") !== -1, ".tg-ghost-ai height uses var(--hh)");
    });

    // setHourHeight updates live --hh and zoom badge in DOM
    assertEqual(Cal.views.setHourHeight(66), 66, "setHourHeight clamps & returns 66");
    assertEqual(Cal.views.HOUR_HEIGHT, 66, "live HOUR_HEIGHT getter reflects 66");
    assertEqual(wrap.style.getPropertyValue("--hh"), "66px", ".timegrid --hh updated live");
    assertEqual(body.style.getPropertyValue("--hh"), "66px", ".tg-body --hh updated live");
    assertEqual(vc.querySelector(".tg-zoom-label").textContent, "66px", "zoom badge updated live");
    Cal.views.setAiPreview(null);
  });

  test("2C: Ctrl+Wheel zooms via --hh with 0 renderAll, 0 sync setItem, anchored scrollTop, and 200ms debounced persist", async function () {
    const env = setupTimegrid([
      { id: "e1", title: "Block", date: "2026-01-06", start: "09:00", end: "11:00", categoryId: "work", description: "", recurrence: null }
    ]);
    const { Cal, vc, localStorage } = env;
    const wrap = vc.querySelector(".timegrid");
    const body = vc.querySelector(".tg-body");
    const grid = vc.querySelector(".tg-grid");
    body.scrollTop = 480; // scrolled to 10:00 at 48px/hr (with header offset 40px)
    grid.getBoundingClientRect = function () {
      return { left: 0, top: 40 - body.scrollTop, right: 700, bottom: 40 - body.scrollTop + 24 * Cal.views.getHourHeight(), width: 700, height: 24 * Cal.views.getHourHeight() };
    };

    let zoomHookCalls = 0;
    let notifyCalls = 0;
    let setItemCalls = 0;
    const origSetItem = localStorage.setItem;
    localStorage.setItem = function () {
      setItemCalls++;
      return origSetItem.apply(this, arguments);
    };

    Cal.store.subscribe(function () { notifyCalls++; });
    Cal.interactions.init({
      onZoomChange: function () { zoomHookCalls++; }
    });

    function wheel(deltaY, clientY, useMeta) {
      const ev = {
        type: "wheel",
        target: body,
        ctrlKey: !useMeta,
        metaKey: !!useMeta,
        deltaY: deltaY,
        clientX: 200,
        clientY: clientY,
        preventDefault: function () { ev.prevented = true; }
      };
      vc.dispatchEvent(ev);
      return ev;
    }

    // Cursor at clientY = 280 -> gridY = 280 - (40 - 480) = 720px -> hour 15.0 at 48px/hr
    const w1 = wheel(-100, 280, false);
    assert(w1.prevented === true, "wheel default prevented");
    assertEqual(Cal.views.getHourHeight(), 54, "zoomed 48 -> 54");
    assertEqual(wrap.style.getPropertyValue("--hh"), "54px", ".timegrid --hh updated immediately");
    assertEqual(body.style.getPropertyValue("--hh"), "54px", ".tg-body --hh updated immediately");
    assertEqual(vc.querySelector(".tg-zoom-label").textContent, "54px", "zoom badge updated immediately");
    // Hour 15.0 moved by +15 * 6 = +90px -> scrollTop = 480 + 90 = 570
    assertEqual(body.scrollTop, 570, "scrollTop anchored to cursor timestamp (15:00)");
    assertEqual(zoomHookCalls, 0, "onZoomChange called 0 times synchronously");
    assertEqual(setItemCalls, 0, "localStorage.setItem called 0 times synchronously");
    assertEqual(notifyCalls, 0, "store.notify called 0 times synchronously");

    // Rapid second & third notches via Cmd+Wheel (54 -> 60 -> 66) within debounce window
    wheel(-100, 280, true);
    wheel(-100, 280, false);
    assertEqual(Cal.views.getHourHeight(), 66, "zoomed to 66 across rapid notches");
    assertEqual(body.style.getPropertyValue("--hh"), "66px", "--hh at 66px");
    // Hour 15.0 still anchored at clientY = 280: 480 + 15 * (66 - 48) = 750
    assertEqual(body.scrollTop, 750, "scrollTop stays anchored across rapid notches");
    assertEqual(zoomHookCalls, 0, "still 0 onZoomChange calls");
    assertEqual(setItemCalls, 0, "still 0 sync localStorage.setItem calls");
    assertEqual(notifyCalls, 0, "still 0 sync notify calls");
    // Same DOM element (zero re-render)
    assertEqual(vc.querySelector(".tg-body"), body, ".tg-body DOM node was not re-created");

    // Wait past 200ms debounce: persists once
    await sleep(240);
    assertEqual(Cal.store.getSettings().hourHeight, 66, "hourHeight persisted to store after 200ms debounce");
    assertEqual(setItemCalls, 1, "exactly 1 debounced localStorage.setItem write");
    assertEqual(notifyCalls, 1, "exactly 1 debounced store notify");

    // Verify destroy() cancels pending debounce timer
    wheel(100, 280, false); // 66 -> 60
    assertEqual(Cal.views.getHourHeight(), 60, "zoomed down to 60");
    Cal.interactions.destroy();
    await sleep(240);
    assertEqual(Cal.store.getSettings().hourHeight, 66, "destroy() cancelled pending debounced save");
    assertEqual(setItemCalls, 1, "no extra localStorage.setItem after destroy()");
  });

  test("2C: Month view preserves 42 direct .month-cell elements and renders multi-day recurring occurrences as spanning bars", function () {
    const env = fresh(EMPTY);
    const { Cal, document: doc } = env;
    const vc = doc.createElement("div");

    // Multi-day recurring occurrences in both per-occurrence and 2A multi-day-segment shapes
    const events = [
      // Week 1 occurrence: Tue 2026-01-06 -> Thu 2026-01-08 (3 days, per-occurrence shape)
      {
        id: "rec-multi",
        masterId: "rec-multi",
        isOccurrence: true,
        occDate: "2026-01-06",
        title: "Hội thảo lặp",
        date: "2026-01-06",
        endDate: "2026-01-08",
        start: "09:00",
        end: "17:00",
        categoryId: "work",
        recurrence: { freq: "weekly", interval: 1 }
      },
      // Week 2 occurrence: Tue 2026-01-13 -> Thu 2026-01-15 (3 days, 2A per-day segment shape)
      {
        id: "rec-multi",
        masterId: "rec-multi",
        isOccurrence: true,
        isMultiDaySegment: true,
        occDate: "2026-01-13",
        origDate: "2026-01-13",
        origEndDate: "2026-01-15",
        title: "Hội thảo lặp",
        date: "2026-01-13",
        endDate: "2026-01-15",
        start: "09:00",
        end: "23:59",
        categoryId: "work",
        recurrence: { freq: "weekly", interval: 1 }
      },
      {
        id: "rec-multi",
        masterId: "rec-multi",
        isOccurrence: true,
        isMultiDaySegment: true,
        occDate: "2026-01-13",
        origDate: "2026-01-13",
        origEndDate: "2026-01-15",
        title: "Hội thảo lặp",
        date: "2026-01-14",
        endDate: "2026-01-15",
        start: "00:00",
        end: "23:59",
        allDay: true,
        categoryId: "work",
        recurrence: { freq: "weekly", interval: 1 }
      },
      {
        id: "rec-multi",
        masterId: "rec-multi",
        isOccurrence: true,
        isMultiDaySegment: true,
        occDate: "2026-01-13",
        origDate: "2026-01-13",
        origEndDate: "2026-01-15",
        title: "Hội thảo lặp",
        date: "2026-01-15",
        endDate: "2026-01-15",
        start: "00:00",
        end: "17:00",
        categoryId: "work",
        recurrence: { freq: "weekly", interval: 1 }
      }
    ];

    Cal.views.renderMonth(vc, { currentDate: Cal.date.parseISODate("2026-01-10"), view: "month", hiddenCategories: [], showLunar: false }, events);

    const grid = vc.querySelector(".month-grid");
    const directCells = grid.children.filter(function (c) {
      return (" " + (c.className || "") + " ").indexOf(" month-cell ") !== -1;
    });
    assertEqual(directCells.length, 42, "exactly 42 direct .month-cell elements");

    const spans = vc.querySelectorAll(".month-event-span");
    assertEqual(spans.length, 2, "2 spanning bars for the 2 weekly recurring occurrences");
    assertEqual(spans[0].style.getPropertyValue("--span-days"), "3", "first occurrence spans 3 days");
    assertEqual(spans[0].dataset.eventId, "rec-multi", "first bar eventId");
    assertEqual(spans[0].dataset.occDate, "2026-01-06", "first bar occDate");
    assertEqual(spans[1].style.getPropertyValue("--span-days"), "3", "second occurrence spans 3 days");
    assertEqual(spans[1].dataset.eventId, "rec-multi", "second bar eventId");
    assertEqual(spans[1].dataset.occDate, "2026-01-13", "second bar occDate");

    const spacers = vc.querySelectorAll(".month-event-spacer");
    assertEqual(spacers.length, 4, "4 spacers for the 2 covered days in each 3-day occurrence");
  });

  test("2C: calendar-views.js has 0 Cal.audio references, invokes setHooks({ onSfx }), and passes occDate to toggleEventCompleted", function () {
    const viewsSrc = fs.readFileSync(path.join(__dirname, "..", "..", "js", "calendar-views.js"), "utf8");
    assertEqual(/Cal\s*\.\s*audio/.test(viewsSrc), false, "js/calendar-views.js must not reference Cal.audio");

    const env = fresh(EMPTY);
    const { Cal, document: doc } = env;
    const sfxCalls = [];
    const toggleCalls = [];
    let audioDirectCalls = 0;

    Cal.audio.playSfx = function () { audioDirectCalls++; };
    Cal.store.toggleEventCompleted = function () {
      toggleCalls.push(Array.prototype.slice.call(arguments));
    };
    Cal.views.setHooks({
      onSfx: function (name) { sfxCalls.push(name); }
    });

    const vc = doc.createElement("div");
    const events = [
      { id: "single-ev", title: "Single Task", date: "2026-01-06", start: "09:00", end: "10:00", categoryId: "work", taskId: "t1", completed: false },
      { id: "rec-ev", masterId: "rec-ev", isOccurrence: true, occDate: "2026-01-07", title: "Recurring Task", date: "2026-01-07", start: "10:00", end: "11:00", categoryId: "work", taskId: "t2", completed: false, recurrence: { freq: "daily", interval: 1 } }
    ];
    Cal.views.renderWeek(vc, { currentDate: Cal.date.parseISODate("2026-01-06"), view: "week", hiddenCategories: [], showLunar: false }, events);

    const btns = vc.querySelectorAll(".ev-check-btn");
    assertEqual(btns.length, 2, "2 task check buttons rendered");

    function clickBtn(b) {
      b.dispatchEvent({ type: "click", stopPropagation: function () {}, preventDefault: function () {} });
    }
    clickBtn(btns[0]);
    clickBtn(btns[1]);

    assertEqual(audioDirectCalls, 0, "Cal.audio.playSfx is NOT called directly by calendar-views.js");
    assertEqual(sfxCalls.join(","), "check,check", "setHooks({ onSfx }) receives 'check' on each toggle");
    assertEqual(toggleCalls.length, 2, "toggleEventCompleted called twice");
    assertEqual(toggleCalls[0].length, 1, "non-recurring passes 1 arg");
    assertEqual(toggleCalls[0][0], "single-ev", "non-recurring id");
    assertEqual(toggleCalls[1].length, 2, "recurring occurrence passes 2 args");
    assertEqual(toggleCalls[1][0], "rec-ev", "recurring masterId");
    assertEqual(toggleCalls[1][1], "2026-01-07", "recurring occDate");
  });
};
