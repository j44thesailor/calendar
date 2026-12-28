// 3C: Bộ máy nhắc trước giờ (js/reminders.js) — single setTimeout, sleep/wake, recurring, multi-tab dedup, permission gating, cleanup.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const runMod = t.runModule || (t.helpers && t.helpers.runModule);

  function boot(seed, opts) {
    const env = fresh(seed || EMPTY, opts);
    if (!env.Cal.reminders && typeof runMod === "function") {
      runMod(env.sandbox, "reminders.js");
    }
    return env;
  }

  function localMs(y, m1, d, hh, mm, ss) {
    return new Date(y, m1 - 1, d, hh || 0, mm || 0, ss || 0, 0).getTime();
  }

  // Fake clock supporting absolute epoch timestamps, jump (sleep), and timer inspection
  function createFakeClock(startMs) {
    let nowMs = startMs;
    let seq = 0;
    const active = [];
    let totalScheduled = 0;
    return {
      now: function () { return nowMs; },
      setTimeout: function (fn, ms) {
        const delay = Math.max(0, Number(ms) || 0);
        const id = ++seq;
        totalScheduled++;
        active.push({ id: id, at: nowMs + delay, delay: delay, fn: fn });
        return id;
      },
      clearTimeout: function (id) {
        const idx = active.findIndex(function (x) { return x.id === id; });
        if (idx !== -1) active.splice(idx, 1);
      },
      advance: function (ms) {
        const target = nowMs + ms;
        for (let guard = 0; guard < 10000; guard++) {
          active.sort(function (a, b) { return a.at - b.at || a.id - b.id; });
          const next = active[0];
          if (!next || next.at > target) break;
          active.shift();
          nowMs = next.at;
          next.fn();
        }
        nowMs = target;
      },
      advanceTo: function (targetMs) {
        if (targetMs > nowMs) this.advance(targetMs - nowMs);
      },
      // Simulate OS sleep: wall clock jumps forward without firing intermediate timers
      sleepTo: function (targetMs) {
        nowMs = targetMs;
      },
      pending: function () { return active.length; },
      nextAt: function () {
        if (active.length === 0) return null;
        active.sort(function (a, b) { return a.at - b.at || a.id - b.id; });
        return active[0].at;
      },
      totalScheduled: function () { return totalScheduled; }
    };
  }

  // Mock document supporting visibilitychange listener tracking
  function createMockDoc() {
    const listeners = {};
    return {
      hidden: false,
      addEventListener: function (type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      removeEventListener: function (type, fn) {
        if (!listeners[type]) return;
        listeners[type] = listeners[type].filter(function (f) { return f !== fn; });
      },
      emitVisibility: function (hidden) {
        this.hidden = !!hidden;
        const list = (listeners.visibilitychange || []).slice();
        for (let i = 0; i < list.length; i++) list[i]();
      },
      listenerCount: function (type) {
        return (listeners[type] || []).length;
      }
    };
  }

  // In-memory BroadcastChannel bus for deterministic multi-tab tests
  function createChannelBus() {
    const channels = [];
    function MockBroadcastChannel(name) {
      const self = this;
      this.name = name;
      this.onmessage = null;
      this.closed = false;
      this._listeners = [];
      channels.push(this);
      this.addEventListener = function (type, fn) {
        if (type === "message") self._listeners.push(fn);
      };
      this.removeEventListener = function (type, fn) {
        if (type === "message") self._listeners = self._listeners.filter(function (f) { return f !== fn; });
      };
      this.postMessage = function (data) {
        if (self.closed) return;
        const copy = JSON.parse(JSON.stringify(data));
        channels.slice().forEach(function (peer) {
          if (peer === self || peer.closed || peer.name !== self.name) return;
          const ev = { data: copy };
          if (typeof peer.onmessage === "function") peer.onmessage(ev);
          peer._listeners.slice().forEach(function (fn) { fn(ev); });
        });
      };
      this.close = function () {
        self.closed = true;
        const idx = channels.indexOf(self);
        if (idx !== -1) channels.splice(idx, 1);
      };
    }
    MockBroadcastChannel._openCount = function () { return channels.length; };
    return MockBroadcastChannel;
  }

  function createMockNotification(initialPerm) {
    const shown = [];
    let requestCalls = 0;
    function MockNotif(title, opts) {
      shown.push({ title: title, opts: opts || {} });
      this.title = title;
      this.opts = opts || {};
      this.close = function () {};
    }
    MockNotif.permission = initialPerm || "default";
    MockNotif.requestPermission = function () {
      requestCalls++;
      MockNotif.permission = "granted";
      return Promise.resolve("granted");
    };
    MockNotif._shown = shown;
    MockNotif._requestCalls = function () { return requestCalls; };
    return MockNotif;
  }

  function createRecorders() {
    const toasts = [];
    const sfx = [];
    return {
      toasts: toasts,
      sfx: sfx,
      toast: {
        show: function (msg, opts) {
          toasts.push({ msg: msg, opts: opts || {} });
          return { dismiss: function () {} };
        }
      },
      audio: {
        playSfx: function (kind) { sfx.push(kind); }
      }
    };
  }

  // ==================== 1. Single setTimeout invariant ====================

  test("3C: single setTimeout invariant across 5 events, rescheduling on fire and ignoring pref updates", function () {
    const env = boot(EMPTY);
    const { Cal } = env;
    assert(Cal.reminders && typeof Cal.reminders.createEngine === "function", "Cal.reminders.createEngine exists");

    // 5 events at different times & reminderMin:
    // E1: 09:00, rem 15 -> fires 08:45
    // E2: 09:10, rem 30 -> fires 08:40 (EARLIEST fireAt even though starts later!)
    // E3: 09:30, rem 5  -> fires 09:25
    // E4: 10:00, rem 0  -> fires 10:00
    // E5: 10:30, rem 10 -> fires 10:20
    Cal.store.createEvent({ title: "E1", date: "2026-03-10", start: "09:00", end: "09:30", categoryId: "work", reminderMin: 15 });
    Cal.store.createEvent({ title: "E2", date: "2026-03-10", start: "09:10", end: "09:40", categoryId: "work", reminderMin: 30 });
    Cal.store.createEvent({ title: "E3", date: "2026-03-10", start: "09:30", end: "10:00", categoryId: "work", reminderMin: 5 });
    Cal.store.createEvent({ title: "E4", date: "2026-03-10", start: "10:00", end: "10:30", categoryId: "work", reminderMin: 0 });
    Cal.store.createEvent({ title: "E5", date: "2026-03-10", start: "10:30", end: "11:00", categoryId: "work", reminderMin: 10 });

    const clock = createFakeClock(localMs(2026, 3, 10, 8, 0));
    const rec = createRecorders();
    const doc = createMockDoc();
    const engine = Cal.reminders.createEngine({
      store: Cal.store,
      date: Cal.date,
      toast: rec.toast,
      audio: rec.audio,
      timers: clock,
      now: clock.now,
      Notification: null,
      BroadcastChannel: null,
      document: doc,
      tabId: "single"
    });
    engine.init();

    assertEqual(clock.pending(), 1, "strictly 1 active setTimeout for 5 events");
    assertEqual(clock.nextAt(), localMs(2026, 3, 10, 8, 40), "scheduled for earliest fireAt (E2 @ 08:40)");
    assertEqual(engine.getNextReminder().title, "E2", "getNextReminder points to E2");

    // Pref-only store update must NOT churn timer
    const schedBefore = clock.totalScheduled();
    Cal.store.setSettings({ theme: "light", view: "week" });
    assertEqual(clock.totalScheduled(), schedBefore, "pref notification ignored");
    assertEqual(clock.pending(), 1, "still strictly 1 active timer");

    // Advance sequentially through all 5 fire times
    const expectedOrder = [
      { title: "E2", at: localMs(2026, 3, 10, 8, 40), nextAt: localMs(2026, 3, 10, 8, 45) },
      { title: "E1", at: localMs(2026, 3, 10, 8, 45), nextAt: localMs(2026, 3, 10, 9, 25) },
      { title: "E3", at: localMs(2026, 3, 10, 9, 25), nextAt: localMs(2026, 3, 10, 10, 0) },
      { title: "E4", at: localMs(2026, 3, 10, 10, 0), nextAt: localMs(2026, 3, 10, 10, 20) },
      { title: "E5", at: localMs(2026, 3, 10, 10, 20), nextAt: null }
    ];

    for (let i = 0; i < expectedOrder.length; i++) {
      const step = expectedOrder[i];
      clock.advanceTo(step.at);
      assertEqual(rec.toasts.length, i + 1, "fired count after " + step.title);
      assert(rec.toasts[i].msg.indexOf(step.title) !== -1, "toast mentions " + step.title);
      if (step.nextAt !== null) {
        assertEqual(clock.pending(), 1, "strictly 1 active timer after " + step.title);
        assertEqual(clock.nextAt(), step.nextAt, "next timer matches after " + step.title);
      } else {
        assertEqual(clock.pending(), 0, "0 active timers after last reminder fired");
      }
    }

    // Adding a new event dynamically reschedules immediately
    Cal.store.createEvent({ title: "E6", date: "2026-03-10", start: "11:00", end: "11:30", categoryId: "work", reminderMin: 15 });
    assertEqual(clock.pending(), 1, "store mutation schedules new reminder");
    assertEqual(clock.nextAt(), localMs(2026, 3, 10, 10, 45), "E6 scheduled at 10:45");

    engine.destroy();
  });

  // ==================== 2. On-time firing, toast/chime/Notification, allDay & skips ====================

  test("3C: on-time firing triggers toast + chime; Notification only when permission is granted", function () {
    const env = boot(EMPTY);
    const { Cal } = env;

    Cal.store.createEvent({ title: "Họp nhóm", date: "2026-03-10", start: "09:00", end: "10:00", categoryId: "work", reminderMin: 15 });
    Cal.store.createEvent({ title: "Bắt đầu ngay", date: "2026-03-10", start: "09:30", end: "10:00", categoryId: "work", reminderMin: 0 });
    Cal.store.createEvent({ title: "Không nhắc", date: "2026-03-10", start: "09:15", end: "09:45", categoryId: "work", reminderMin: null });
    Cal.store.createEvent({ title: "Đã xong", date: "2026-03-10", start: "09:20", end: "09:50", categoryId: "work", reminderMin: 5, completed: true });
    Cal.store.createEvent({ title: "Cả ngày", date: "2026-03-11", start: "00:00", end: "23:59", allDay: true, categoryId: "personal", reminderMin: 15 });

    const clock = createFakeClock(localMs(2026, 3, 10, 8, 30));
    const rec = createRecorders();
    const Notif = createMockNotification("default");
    const engine = Cal.reminders.createEngine({
      store: Cal.store,
      date: Cal.date,
      toast: rec.toast,
      audio: rec.audio,
      timers: clock,
      now: clock.now,
      Notification: Notif,
      BroadcastChannel: null,
      document: createMockDoc(),
      tabId: "t1"
    });
    engine.init();

    // 08:45: Họp nhóm (15 min before 09:00), permission is "default" -> NO native Notification
    clock.advanceTo(localMs(2026, 3, 10, 8, 45));
    assertEqual(rec.toasts.length, 1, "1 toast fired");
    assert(rec.toasts[0].msg.indexOf("Họp nhóm") !== -1, "toast includes title");
    assert(rec.toasts[0].msg.indexOf("09:00") !== -1, "toast includes start time");
    assert(rec.toasts[0].msg.indexOf("15 phút") !== -1, "toast includes lead time");
    assertEqual(rec.sfx.length, 1, "chime played");
    assertEqual(rec.sfx[0], "chime", "sfx type is chime");
    assertEqual(Notif._shown.length, 0, "no native Notification when permission=default");
    assertEqual(Notif._requestCalls(), 0, "never calls requestPermission automatically");

    // Grant permission -> next event at 09:30 (reminderMin: 0) SHOULD construct Notification
    Notif.permission = "granted";
    clock.advanceTo(localMs(2026, 3, 10, 9, 30));
    assertEqual(rec.toasts.length, 2, "2nd toast fired (skipped null & completed)");
    assert(rec.toasts[1].msg.indexOf("Bắt đầu ngay") !== -1, "2nd toast title");
    assert(rec.toasts[1].msg.indexOf("Đang bắt đầu") !== -1, "0-min reminder shows Đang bắt đầu");
    assertEqual(rec.sfx.length, 2, "2nd chime played");
    assertEqual(Notif._shown.length, 1, "native Notification shown when granted");
    assertEqual(Notif._shown[0].title, "Bắt đầu ngay", "Notification title matches");
    assert(typeof Notif._shown[0].opts.tag === "string" && Notif._shown[0].opts.tag.length > 0, "Notification sets occKey tag");

    // All-day event on 2026-03-11 anchored at 00:00 with reminderMin 15 -> fires 2026-03-10 23:45
    clock.advanceTo(localMs(2026, 3, 10, 23, 45));
    assertEqual(rec.toasts.length, 3, "allDay reminder fired at 23:45 previous day");
    assert(rec.toasts[2].msg.indexOf("Cả ngày") !== -1, "allDay toast title");

    engine.destroy();
  });

  // ==================== 3. Sleep / wake recovery ====================

  test("3C: sleep/wake fires overdue reminder within grace window or before event end, skips stale events", function () {
    const env = boot(EMPTY);
    const { Cal } = env;

    // Ev A: 10:00-10:10, rem 15 -> fireAt 09:45 (will wake at 09:55 -> 10m overdue <= 15m grace -> FIRE)
    Cal.store.createEvent({ title: "WakeGrace", date: "2026-03-10", start: "10:00", end: "10:10", categoryId: "work", reminderMin: 15 });
    // Ev B: 11:00-12:00, rem 15 -> fireAt 10:45 (will wake at 11:30 -> 45m overdue > 15m grace, but < 12:00 end -> FIRE)
    Cal.store.createEvent({ title: "WakeOngoing", date: "2026-03-10", start: "11:00", end: "12:00", categoryId: "work", reminderMin: 15 });
    // Ev C: 13:00-13:30, rem 15 -> fireAt 12:45 (will wake at 16:00 -> past grace AND past end -> SKIP)
    Cal.store.createEvent({ title: "StaleOld", date: "2026-03-10", start: "13:00", end: "13:30", categoryId: "work", reminderMin: 15 });

    const clock = createFakeClock(localMs(2026, 3, 10, 9, 0));
    const rec = createRecorders();
    const doc = createMockDoc();
    const engine = Cal.reminders.createEngine({
      store: Cal.store,
      date: Cal.date,
      toast: rec.toast,
      audio: rec.audio,
      timers: clock,
      now: clock.now,
      Notification: null,
      BroadcastChannel: null,
      document: doc,
      tabId: "sleep"
    });
    engine.init();

    // Sleep past 09:45 to 09:55, wake via visibilitychange
    doc.emitVisibility(true);
    clock.sleepTo(localMs(2026, 3, 10, 9, 55));
    doc.emitVisibility(false);
    assertEqual(rec.toasts.length, 1, "WakeGrace fired on wake");
    assert(rec.toasts[0].msg.indexOf("WakeGrace") !== -1, "WakeGrace message");

    // Second visibilitychange must NOT duplicate WakeGrace
    doc.emitVisibility(false);
    assertEqual(rec.toasts.length, 1, "no duplicate on repeated visibilitychange");

    // Sleep past 10:45 to 11:30 (during WakeOngoing 11:00-12:00)
    clock.sleepTo(localMs(2026, 3, 10, 11, 30));
    doc.emitVisibility(false);
    assertEqual(rec.toasts.length, 2, "WakeOngoing fired because now < eventEndMs");
    assert(rec.toasts[1].msg.indexOf("WakeOngoing") !== -1, "WakeOngoing message");

    // Sleep far past StaleOld (13:00-13:30) to 16:00
    clock.sleepTo(localMs(2026, 3, 10, 16, 0));
    doc.emitVisibility(false);
    assertEqual(rec.toasts.length, 2, "StaleOld skipped cleanly");
    assertEqual(clock.pending(), 0, "no further reminders scheduled");

    engine.destroy();
  });

  // ==================== 4. Recurring series + exdates + doneDates + overnight ====================

  test("3C: recurring series fires daily/weekly, skips exdates and doneDates, and reminds overnight series once", function () {
    const env = boot(EMPTY);
    const { Cal } = env;

    // Daily 09:00 with reminderMin 15, exdate on day 2 (Mar 11), doneDate on day 3 (Mar 12)
    Cal.store.createEvent({
      title: "Standup",
      date: "2026-03-10",
      start: "09:00",
      end: "09:15",
      categoryId: "work",
      reminderMin: 15,
      recurrence: {
        freq: "daily",
        interval: 1,
        until: "2026-03-13",
        exdates: ["2026-03-11"],
        doneDates: ["2026-03-12"]
      }
    });

    // Weekly on Tuesdays 14:00 (Mar 10 & Mar 17)
    Cal.store.createEvent({
      title: "WeeklySync",
      date: "2026-03-10",
      start: "14:00",
      end: "15:00",
      categoryId: "work",
      reminderMin: 15,
      recurrence: { freq: "weekly", interval: 1, count: 2 }
    });

    // Overnight 22:00 -> 06:00 next day on Mar 10: must fire ONLY at 21:45, NOT at 00:00 Mar 11
    Cal.store.createEvent({
      title: "NightShift",
      date: "2026-03-10",
      endDate: "2026-03-11",
      start: "22:00",
      end: "06:00",
      categoryId: "work",
      reminderMin: 15
    });

    const clock = createFakeClock(localMs(2026, 3, 10, 8, 0));
    const rec = createRecorders();
    const engine = Cal.reminders.createEngine({
      store: Cal.store,
      date: Cal.date,
      toast: rec.toast,
      audio: rec.audio,
      timers: clock,
      now: clock.now,
      Notification: null,
      BroadcastChannel: null,
      document: createMockDoc(),
      tabId: "rec"
    });
    engine.init();

    // Mar 10 08:45 -> Standup day 1
    clock.advanceTo(localMs(2026, 3, 10, 8, 45));
    assertEqual(rec.toasts.length, 1, "Standup Mar 10 fired");
    assert(rec.toasts[0].msg.indexOf("Standup") !== -1, "Standup title");

    // Mar 10 13:45 -> WeeklySync week 1
    clock.advanceTo(localMs(2026, 3, 10, 13, 45));
    assertEqual(rec.toasts.length, 2, "WeeklySync Mar 10 fired");
    assert(rec.toasts[1].msg.indexOf("WeeklySync") !== -1, "WeeklySync title");

    // Mar 10 21:45 -> NightShift fires once
    clock.advanceTo(localMs(2026, 3, 10, 21, 45));
    assertEqual(rec.toasts.length, 3, "NightShift fired at 21:45");
    assert(rec.toasts[2].msg.indexOf("NightShift") !== -1, "NightShift title");

    // Advance through Mar 11 & Mar 12 -> NightShift day-2 segment, exdate Mar 11, and doneDate Mar 12 must NOT fire!
    clock.advanceTo(localMs(2026, 3, 13, 8, 44));
    assertEqual(rec.toasts.length, 3, "no fire on Mar 11 (exdate/segment 2) or Mar 12 (doneDates)");
    assertEqual(clock.pending(), 1, "still 1 active timer (1h capped rollover) waiting for Mar 13 08:45");

    // Mar 13 08:45 -> Standup day 4 fires
    clock.advanceTo(localMs(2026, 3, 13, 8, 45));
    assertEqual(rec.toasts.length, 4, "Standup Mar 13 fired");
    assert(rec.toasts[3].msg.indexOf("Standup") !== -1, "Standup Mar 13 title");

    // Advance to Mar 17 13:45 -> WeeklySync week 2 fires across 1-hour rollover checkpoints
    clock.advanceTo(localMs(2026, 3, 17, 13, 45));
    assertEqual(rec.toasts.length, 5, "WeeklySync Mar 17 fired");
    assert(rec.toasts[4].msg.indexOf("WeeklySync") !== -1, "WeeklySync week 2 title");

    engine.destroy();
  });

  // ==================== 5. Multi-tab deduplication & failover ====================

  test("3C: two tabs share BroadcastChannel -> strictly 1 alert total, plus clean & silent failover", function () {
    const env = boot(EMPTY);
    const { Cal } = env;

    Cal.store.createEvent({ title: "DualTab1", date: "2026-03-10", start: "09:00", end: "09:30", categoryId: "work", reminderMin: 15 });
    Cal.store.createEvent({ title: "SleepBoth", date: "2026-03-10", start: "10:00", end: "10:30", categoryId: "work", reminderMin: 15 });
    Cal.store.createEvent({ title: "AfterClose", date: "2026-03-10", start: "11:00", end: "11:30", categoryId: "work", reminderMin: 15 });

    const clock = createFakeClock(localMs(2026, 3, 10, 8, 0));
    const Bus = createChannelBus();
    const recA = createRecorders();
    const recB = createRecorders();
    const docA = createMockDoc();
    const docB = createMockDoc();

    const tabA = Cal.reminders.createEngine({
      store: Cal.store, date: Cal.date, toast: recA.toast, audio: recA.audio,
      timers: clock, now: clock.now, Notification: null, BroadcastChannel: Bus, document: docA, tabId: "tab-a"
    });
    const tabB = Cal.reminders.createEngine({
      store: Cal.store, date: Cal.date, toast: recB.toast, audio: recB.audio,
      timers: clock, now: clock.now, Notification: null, BroadcastChannel: Bus, document: docB, tabId: "tab-b"
    });
    tabA.init();
    tabB.init();

    // 1. Normal on-time firing at 08:45 (advance to 08:46 to pass failover window too)
    clock.advanceTo(localMs(2026, 3, 10, 8, 46));
    assertEqual(recA.toasts.length + recB.toasts.length, 1, "strictly 1 toast across both tabs for DualTab1");
    assertEqual(recA.sfx.length + recB.sfx.length, 1, "strictly 1 chime across both tabs");
    assertEqual(recA.toasts.length, 1, "leader tab-a fired DualTab1");
    assertEqual(recB.toasts.length, 0, "follower tab-b deduplicated DualTab1");

    // 2. Simultaneous sleep/wake (follower wakes FIRST, then leader wakes)
    clock.sleepTo(localMs(2026, 3, 10, 9, 50));
    docB.emitVisibility(false);
    docA.emitVisibility(false);
    clock.advance(500);
    assertEqual(recA.toasts.length + recB.toasts.length, 2, "strictly 1 toast across both tabs on simultaneous sleep/wake");
    assertEqual(recA.toasts.length, 2, "leader tab-a fired SleepBoth");
    assertEqual(recB.toasts.length, 0, "follower tab-b did not duplicate SleepBoth");

    // 3. Close Tab A -> Tab B becomes leader and fires AfterClose right on time at 10:45
    tabA.destroy();
    clock.advanceTo(localMs(2026, 3, 10, 10, 45));
    assertEqual(recB.toasts.length, 1, "tab-b took over as leader and fired AfterClose on time");
    assert(recB.toasts[0].msg.indexOf("AfterClose") !== -1, "AfterClose message");

    tabB.destroy();

    // 4. Silent crash failover (leader never sends bye and its clock freezes)
    const env2 = boot(EMPTY);
    env2.Cal.store.createEvent({ title: "SilentFailover", date: "2026-03-10", start: "12:00", end: "12:30", categoryId: "work", reminderMin: 15 });
    const clockA = createFakeClock(localMs(2026, 3, 10, 11, 0));
    const clockB = createFakeClock(localMs(2026, 3, 10, 11, 0));
    const Bus2 = createChannelBus();
    const rA2 = createRecorders();
    const rB2 = createRecorders();
    const lead = env2.Cal.reminders.createEngine({
      store: env2.Cal.store, date: env2.Cal.date, toast: rA2.toast, audio: rA2.audio,
      timers: clockA, now: clockA.now, Notification: null, BroadcastChannel: Bus2, document: createMockDoc(), tabId: "tab-a"
    });
    const follow = env2.Cal.reminders.createEngine({
      store: env2.Cal.store, date: env2.Cal.date, toast: rB2.toast, audio: rB2.audio,
      timers: clockB, now: clockB.now, Notification: null, BroadcastChannel: Bus2, document: createMockDoc(), tabId: "tab-b"
    });
    lead.init();
    follow.init();

    // Freeze lead (never advance clockA); advance clockB to 11:45:00 -> still waiting 150ms
    clockB.advanceTo(localMs(2026, 3, 10, 11, 45));
    assertEqual(rB2.toasts.length, 0, "follower waits failover window at 11:45:00");
    // Advance 150ms -> follower takes over and fires!
    clockB.advance(150);
    assertEqual(rB2.toasts.length, 1, "follower fired after 150ms silent leader failover");
    assert(rB2.toasts[0].msg.indexOf("SilentFailover") !== -1, "SilentFailover toast");

    lead.destroy();
    follow.destroy();
  });

  // ==================== 6. Permission gating & getStatus ====================

  test("3C: permission gating never calls requestPermission on init; explicit requestPermission works; getStatus accurate", async function () {
    const env = boot(EMPTY);
    const { Cal } = env;

    Cal.store.createEvent({ title: "StatusEv", date: "2026-03-10", start: "15:00", end: "16:00", categoryId: "work", reminderMin: 15 });
    const clock = createFakeClock(localMs(2026, 3, 10, 14, 0));
    const Notif = createMockNotification("default");
    const engine = Cal.reminders.createEngine({
      store: Cal.store, date: Cal.date, toast: createRecorders().toast, audio: createRecorders().audio,
      timers: clock, now: clock.now, Notification: Notif, BroadcastChannel: null, document: createMockDoc(), tabId: "perm"
    });

    engine.init();
    assertEqual(Notif._requestCalls(), 0, "init() never calls Notification.requestPermission()");

    const st1 = engine.getStatus();
    assertEqual(st1.supported, true, "supported is true");
    assertEqual(st1.permission, "default", "permission starts default");
    assert(st1.nextReminder && st1.nextReminder.title === "StatusEv", "nextReminder present in status");
    assertEqual(st1.nextReminder.fireAtMs, localMs(2026, 3, 10, 14, 45), "nextReminder fireAtMs accurate");
    assertEqual(st1.note, "Chỉ nhắc khi app đang mở (không dùng máy chủ đẩy)", "status note matches");

    const perm = await engine.requestPermission();
    assertEqual(Notif._requestCalls(), 1, "explicit requestPermission() calls Notification.requestPermission()");
    assertEqual(perm, "granted", "resolves with granted");
    assertEqual(engine.getStatus().permission, "granted", "status reflects updated permission");

    engine.destroy();
  });

  // ==================== 7. Cleanup on destroy() ====================

  test("3C: destroy() cancels active timer, unsubscribes from store, closes BroadcastChannel, removes visibilitychange", function () {
    const env = boot(EMPTY);
    const { Cal } = env;

    Cal.store.createEvent({ title: "CleanupEv", date: "2026-03-10", start: "10:00", end: "11:00", categoryId: "work", reminderMin: 15 });
    const clock = createFakeClock(localMs(2026, 3, 10, 9, 0));
    const doc = createMockDoc();
    const Bus = createChannelBus();
    const rec = createRecorders();

    const engine = Cal.reminders.createEngine({
      store: Cal.store, date: Cal.date, toast: rec.toast, audio: rec.audio,
      timers: clock, now: clock.now, Notification: null, BroadcastChannel: Bus, document: doc, tabId: "clean"
    });
    engine.init();

    assertEqual(clock.pending(), 1, "timer active before destroy");
    assertEqual(doc.listenerCount("visibilitychange"), 1, "visibilitychange listener attached");
    assertEqual(Bus._openCount(), 1, "BroadcastChannel open");

    engine.destroy();

    assertEqual(clock.pending(), 0, "timer cancelled on destroy");
    assertEqual(doc.listenerCount("visibilitychange"), 0, "visibilitychange listener removed on destroy");
    assertEqual(Bus._openCount(), 0, "BroadcastChannel closed on destroy");

    // Store mutation after destroy must NOT reschedule timers
    Cal.store.createEvent({ title: "AfterDestroy", date: "2026-03-10", start: "09:30", end: "10:00", categoryId: "work", reminderMin: 15 });
    assertEqual(clock.pending(), 0, "unsubscribed from store after destroy");
    clock.advanceTo(localMs(2026, 3, 10, 10, 0));
    assertEqual(rec.toasts.length, 0, "no reminders fire after destroy");
  });

  // ==================== 8. Simultaneous fireAt, dynamic edit/delete/complete, singleton API ====================

  test("3C: simultaneous reminders dedup across 2 tabs, edit/delete/complete reschedules, and singleton API works", async function () {
    const env = boot(EMPTY);
    const { Cal } = env;

    // Two events with exact same fireAt (08:45): X @ 09:00 (rem 15) & Y @ 09:30 (rem 45)
    const evX = Cal.store.createEvent({ title: "SimX", date: "2026-03-10", start: "09:00", end: "09:30", categoryId: "work", reminderMin: 15 });
    Cal.store.createEvent({ title: "SimY", date: "2026-03-10", start: "09:30", end: "10:00", categoryId: "work", reminderMin: 45 });

    const clock = createFakeClock(localMs(2026, 3, 10, 8, 0));
    const Bus = createChannelBus();
    const recA = createRecorders();
    const recB = createRecorders();

    const tabA = Cal.reminders.createEngine({
      store: Cal.store, date: Cal.date, toast: recA.toast, audio: recA.audio,
      timers: clock, now: clock.now, Notification: null, BroadcastChannel: Bus, document: createMockDoc(), tabId: "a"
    });
    const tabB = Cal.reminders.createEngine({
      store: Cal.store, date: Cal.date, toast: recB.toast, audio: recB.audio,
      timers: clock, now: clock.now, Notification: null, BroadcastChannel: Bus, document: createMockDoc(), tabId: "b"
    });
    tabA.init();
    tabB.init();

    clock.advanceTo(localMs(2026, 3, 10, 8, 46));
    assertEqual(recA.toasts.length + recB.toasts.length, 2, "both simultaneous reminders fire strictly once across 2 tabs");
    assertEqual(recA.toasts.length, 2, "leader fired both SimX and SimY");
    assertEqual(recB.toasts.length, 0, "follower fired 0 duplicates");

    // Reschedule evX to 10:00 (new fireAt = 09:45) -> new occKey fires again!
    Cal.store.updateEvent(evX.id, { start: "10:00", end: "10:30" });
    assertEqual(tabA.getNextReminder().fireAtMs, localMs(2026, 3, 10, 9, 45), "edited event gets rescheduled");
    // Mark completed -> cancels timer
    Cal.store.toggleEventCompleted(evX.id);
    assertEqual(tabA.getNextReminder(), null, "completed event cancels next reminder");
    assertEqual(clock.pending(), 0, "0 active timers after completion");

    tabA.destroy();
    tabB.destroy();

    // Singleton API check
    const envS = boot(EMPTY);
    const sClock = createFakeClock(localMs(2026, 3, 10, 8, 0));
    const sRec = createRecorders();
    const sNotif = createMockNotification("default");
    envS.Cal.store.createEvent({ title: "SingletonEv", date: "2026-03-10", start: "09:00", end: "10:00", categoryId: "work", reminderMin: 15 });

    // Status before init
    assertEqual(envS.Cal.reminders.getNextReminder(), null, "getNextReminder null before init");

    envS.Cal.reminders.init({
      store: envS.Cal.store, date: envS.Cal.date, toast: sRec.toast, audio: sRec.audio,
      timers: sClock, now: sClock.now, Notification: sNotif, BroadcastChannel: null, document: createMockDoc(), tabId: "sing"
    });
    // Idempotent second init does not duplicate timer
    envS.Cal.reminders.init();
    assertEqual(sClock.pending(), 1, "idempotent singleton init keeps 1 timer");
    assertEqual(envS.Cal.reminders.getNextReminder().title, "SingletonEv", "singleton getNextReminder works");
    assertEqual(envS.Cal.reminders.getStatus().note, "Chỉ nhắc khi app đang mở (không dùng máy chủ đẩy)", "singleton getStatus note");
    const perm = await envS.Cal.reminders.requestPermission();
    assertEqual(perm, "granted", "singleton requestPermission resolves");
    envS.Cal.reminders.refresh();
    sClock.advanceTo(localMs(2026, 3, 10, 8, 45));
    assertEqual(sRec.toasts.length, 1, "singleton fired reminder");
    envS.Cal.reminders.destroy();
    assertEqual(envS.Cal.reminders.getNextReminder(), null, "singleton cleared after destroy");
  });
};
