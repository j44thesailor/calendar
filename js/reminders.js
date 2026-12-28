(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const CHANNEL_NAME = "sanctuary.reminders.v1";
  const GRACE_MS = 15 * 60 * 1000;
  const MAX_TIMEOUT_MS = 60 * 60 * 1000;
  const FAILOVER_MS = 150;
  const LOOKAHEAD_DAYS = 14;
  const LOOKBACK_DAYS = 1;
  const MAX_FIRED_KEYS = 500;
  const NOTE_TEXT = "Chỉ nhắc khi app đang mở (không dùng máy chủ đẩy)";

  function makeTabId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "tab-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function resolveGlobal(name) {
    if (typeof window !== "undefined" && window[name] !== undefined) return window[name];
    if (typeof globalThis !== "undefined" && globalThis[name] !== undefined) return globalThis[name];
    return null;
  }

  function requestNotifPermission(Notif) {
    if (!Notif || typeof Notif.requestPermission !== "function") {
      return Promise.resolve("unsupported");
    }
    try {
      let cbResolved = false;
      return new Promise(function (resolve) {
        const ret = Notif.requestPermission(function (perm) {
          if (!cbResolved) {
            cbResolved = true;
            resolve(perm || Notif.permission || "default");
          }
        });
        if (ret && typeof ret.then === "function") {
          ret.then(function (perm) {
            if (!cbResolved) {
              cbResolved = true;
              resolve(perm || Notif.permission || "default");
            }
          }, function () {
            if (!cbResolved) {
              cbResolved = true;
              resolve(Notif.permission || "denied");
            }
          });
        }
      });
    } catch (e) {
      return Promise.resolve(Notif.permission || "denied");
    }
  }

  function createEngine(opts) {
    const cfg = opts && typeof opts === "object" ? opts : {};
    const store = cfg.store || Cal.store;
    const dateMod = cfg.date || Cal.date;
    const toast = "toast" in cfg ? cfg.toast : Cal.toast;
    const audio = "audio" in cfg ? cfg.audio : Cal.audio;
    const timers = cfg.timers || {
      setTimeout: function (fn, ms) { return setTimeout(fn, ms); },
      clearTimeout: function (id) { return clearTimeout(id); }
    };
    const getNow = typeof cfg.now === "function" ? cfg.now : function () { return Date.now(); };
    const Notif = "Notification" in cfg ? cfg.Notification : resolveGlobal("Notification");
    const ChannelCtor = "BroadcastChannel" in cfg ? cfg.BroadcastChannel : resolveGlobal("BroadcastChannel");
    const injectedChannel = cfg.channel || null;
    const doc = "document" in cfg ? cfg.document : (typeof document !== "undefined" ? document : null);
    const tabId = typeof cfg.tabId === "string" && cfg.tabId ? cfg.tabId : makeTabId();
    const graceMs = typeof cfg.graceMs === "number" && cfg.graceMs >= 0 ? cfg.graceMs : GRACE_MS;
    const failoverMs = typeof cfg.failoverMs === "number" && cfg.failoverMs >= 0 ? cfg.failoverMs : FAILOVER_MS;
    const maxTimeoutMs = typeof cfg.maxTimeoutMs === "number" && cfg.maxTimeoutMs > 0 ? cfg.maxTimeoutMs : MAX_TIMEOUT_MS;
    const lookaheadDays = typeof cfg.lookaheadDays === "number" && cfg.lookaheadDays > 0 ? cfg.lookaheadDays : LOOKAHEAD_DAYS;
    const onFire = typeof cfg.onFire === "function" ? cfg.onFire : null;

    let started = false;
    let destroyed = false;
    let timerId = null;
    let unsubStore = null;
    let channel = null;
    let nextReminder = null;
    const firedKeys = new Set();
    const peers = new Set();
    const failoverSince = new Map();

    function parseHHmm(str) {
      if (typeof str !== "string") return null;
      if (dateMod && typeof dateMod.parseTime === "function") {
        return dateMod.parseTime(str);
      }
      const m = /^(\d{2}):(\d{2})$/.exec(str);
      if (!m) return null;
      const h = +m[1], mi = +m[2];
      if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
      return h * 60 + mi;
    }

    // Build local wall-clock timestamp from YYYY-MM-DD + HH:mm without ever calling new Date("...") or Date.parse().
    function localTimeMs(isoDate, hhmm) {
      if (!dateMod || typeof dateMod.parseISODate !== "function") return null;
      const d = dateMod.parseISODate(isoDate);
      if (!d) return null;
      const mins = parseHHmm(hhmm);
      if (mins === null) return null;
      const hh = Math.floor(mins / 60);
      const mm = mins % 60;
      return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, 0, 0).getTime();
    }

    function clearTimer() {
      if (timerId !== null) {
        timers.clearTimeout(timerId);
        timerId = null;
      }
    }

    function scheduleTimer(delayMs, fromFailover) {
      clearTimer();
      const clamped = Math.max(0, Math.min(delayMs, maxTimeoutMs));
      timerId = timers.setTimeout(function () {
        timerId = null;
        if (!started || destroyed) return;
        evaluate({ fromFailover: !!fromFailover });
      }, clamped);
    }

    function isLeader() {
      let lead = true;
      peers.forEach(function (peerId) {
        if (peerId < tabId) lead = false;
      });
      return lead;
    }

    function postChannel(msg) {
      if (!channel || typeof channel.postMessage !== "function") return;
      try {
        channel.postMessage(msg);
      } catch (e) {}
    }

    function pruneFiredKeys(nowMs) {
      if (firedKeys.size <= MAX_FIRED_KEYS) return;
      const cutoff = nowMs - 2 * 24 * 60 * 60 * 1000;
      const toDelete = [];
      firedKeys.forEach(function (k) {
        const idx = k.lastIndexOf("|");
        const ts = idx !== -1 ? Number(k.slice(idx + 1)) : NaN;
        if (!isFinite(ts) || ts < cutoff) toDelete.push(k);
      });
      for (let i = 0; i < toDelete.length; i++) firedKeys.delete(toDelete[i]);
      if (firedKeys.size > MAX_FIRED_KEYS) {
        let drop = firedKeys.size - MAX_FIRED_KEYS;
        firedKeys.forEach(function (k) {
          if (drop > 0) {
            firedKeys.delete(k);
            drop--;
          }
        });
      }
    }

    function recordFired(occKey, nowMs) {
      firedKeys.add(occKey);
      failoverSince.delete(occKey);
      pruneFiredKeys(nowMs);
    }

    function formatLeadText(item, nowMs) {
      const diffMin = Math.round((item.eventStartMs - nowMs) / 60000);
      if (item.reminderMin === 0 || diffMin <= 0) return "Đang bắt đầu";
      if (diffMin < 60) return "Còn " + diffMin + " phút";
      const h = Math.floor(diffMin / 60);
      const m = diffMin % 60;
      if (m === 0) return "Còn " + h + " giờ";
      return "Còn " + h + " giờ " + m + " phút";
    }

    function fireReminder(item, nowMs) {
      if (firedKeys.has(item.occKey)) return;
      recordFired(item.occKey, nowMs);
      postChannel({ type: "fired", key: item.occKey, tabId: tabId });

      const leadText = formatLeadText(item, nowMs);
      const timeLabel = item.allDay ? "Cả ngày" : item.start;
      const message = "Nhắc lịch: " + item.title + " (" + timeLabel + " · " + leadText + ")";

      if (toast && typeof toast.show === "function") {
        try {
          toast.show(message, { type: "info", timeout: 8000 });
        } catch (e) {}
      }

      if (audio && typeof audio.playSfx === "function") {
        try {
          audio.playSfx("chime");
        } catch (e) {}
      }

      if (Notif && Notif.permission === "granted") {
        try {
          new Notif(item.title, {
            body: timeLabel + " · " + leadText,
            tag: item.occKey
          });
        } catch (e) {}
      }

      if (onFire) {
        try {
          onFire(cloneItem(item));
        } catch (e) {}
      }
    }

    function cloneItem(item) {
      if (!item) return null;
      return {
        id: item.masterId,
        occDate: item.occDate,
        occKey: item.occKey,
        title: item.title,
        start: item.start,
        allDay: item.allDay,
        reminderMin: item.reminderMin,
        eventStartMs: item.eventStartMs,
        eventEndMs: item.eventEndMs,
        fireAtMs: item.fireAtMs
      };
    }

    // Collect reminder candidates in [now - LOOKBACK_DAYS, now + lookaheadDays].
    // All-day events with reminderMin anchor consistently at (ev.start || "00:00") via parseHHmm.
    function collectCandidates(nowMs) {
      if (!store || typeof store.eventsInRange !== "function" || !dateMod) {
        return { items: [], endISO: "" };
      }
      const nowDate = new Date(nowMs);
      const startISO = dateMod.toISODate(dateMod.addDays(nowDate, -LOOKBACK_DAYS));
      const endISO = dateMod.toISODate(dateMod.addDays(nowDate, lookaheadDays));
      const expanded = store.eventsInRange(startISO, endISO);
      const seenKeys = Object.create(null);
      const items = [];
      let masterEndById = null;

      function getMasterEnd(masterId) {
        if (masterEndById === null) {
          masterEndById = Object.create(null);
          if (typeof store.allEvents === "function") {
            const all = store.allEvents();
            for (let i = 0; i < all.length; i++) {
              masterEndById[all[i].id] = all[i].end || "23:59";
            }
          }
        }
        return masterEndById[masterId] || "23:59";
      }

      for (let i = 0; i < expanded.length; i++) {
        const ev = expanded[i];
        if (!ev || typeof ev !== "object") continue;
        if (ev.reminderMin === null || ev.reminderMin === undefined) continue;
        if (!Number.isInteger(ev.reminderMin) || ev.reminderMin < 0) continue;
        if (ev.completed === true) continue;

        const occDate = ev.occDate || ev.origDate || ev.date;
        if (ev.isMultiDaySegment && ev.date !== occDate) continue;

        const isAllDay = ev.allDay === true;
        const startStr = isAllDay ? (ev.start || "00:00") : ev.start;
        const eventStartMs = localTimeMs(occDate, startStr);
        if (eventStartMs === null) continue;

        const fireAtMs = eventStartMs - ev.reminderMin * 60000;
        const masterId = ev.masterId || ev.id;
        const occKey = masterId + "|" + occDate + "|" + fireAtMs;
        if (seenKeys[occKey]) continue;
        seenKeys[occKey] = true;

        let eventEndMs = null;
        if (ev.origEndDate && ev.origEndDate > occDate) {
          const masterEnd = isAllDay ? "23:59" : getMasterEnd(masterId);
          eventEndMs = localTimeMs(ev.origEndDate, masterEnd);
        } else if (!ev.isMultiDaySegment && ev.endDate && ev.endDate > occDate) {
          eventEndMs = localTimeMs(ev.endDate, isAllDay ? "23:59" : (ev.end || "23:59"));
        } else {
          eventEndMs = localTimeMs(occDate, isAllDay ? (ev.end || "23:59") : (ev.end || startStr));
        }
        if (eventEndMs === null || eventEndMs < eventStartMs) {
          eventEndMs = eventStartMs;
        }

        items.push({
          masterId: masterId,
          occDate: occDate,
          occKey: occKey,
          title: ev.title || "",
          start: startStr,
          allDay: isAllDay,
          reminderMin: ev.reminderMin,
          eventStartMs: eventStartMs,
          eventEndMs: eventEndMs,
          fireAtMs: fireAtMs
        });
      }

      items.sort(function (a, b) {
        if (a.fireAtMs !== b.fireAtMs) return a.fireAtMs - b.fireAtMs;
        if (a.eventStartMs !== b.eventStartMs) return a.eventStartMs - b.eventStartMs;
        return a.occKey < b.occKey ? -1 : (a.occKey > b.occKey ? 1 : 0);
      });

      return { items: items, endISO: endISO };
    }

    function hasFutureReminderBeyond(endISO) {
      if (!endISO || !store || typeof store.allEvents !== "function") return false;
      const all = store.allEvents();
      for (let i = 0; i < all.length; i++) {
        const ev = all[i];
        if (!ev || ev.reminderMin === null || ev.reminderMin === undefined) continue;
        if (!Number.isInteger(ev.reminderMin) || ev.reminderMin < 0) continue;
        if (!ev.recurrence) {
          if (ev.completed === true) continue;
          if (ev.date > endISO) return true;
        } else {
          const until = ev.recurrence.until;
          if (!until || until > endISO) return true;
        }
      }
      return false;
    }

    function evaluate(evalOpts) {
      if (!started || destroyed) return;
      const eOpts = evalOpts || {};
      const nowMs = getNow();
      if (eOpts.resetFailover) {
        failoverSince.clear();
      }

      clearTimer();
      nextReminder = null;

      const scan = collectCandidates(nowMs);
      const items = scan.items;
      const leader = isLeader();
      let pendingFailoverDelay = null;
      let nextUpcoming = null;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (firedKeys.has(item.occKey)) continue;

        if (item.fireAtMs <= nowMs) {
          const overdueMs = nowMs - item.fireAtMs;
          const withinGrace = overdueMs <= graceMs || nowMs < item.eventEndMs;
          if (!withinGrace) {
            failoverSince.delete(item.occKey);
            continue;
          }
          if (leader) {
            fireReminder(item, nowMs);
          } else {
            let since = failoverSince.get(item.occKey);
            if (since === undefined) {
              since = nowMs;
              failoverSince.set(item.occKey, since);
            }
            const waited = nowMs - since;
            if (waited >= failoverMs) {
              fireReminder(item, nowMs);
            } else {
              const rem = failoverMs - waited;
              if (pendingFailoverDelay === null || rem < pendingFailoverDelay) {
                pendingFailoverDelay = rem;
              }
              if (!nextUpcoming) nextUpcoming = item;
            }
          }
        } else {
          if (!nextUpcoming) nextUpcoming = item;
          break;
        }
      }

      nextReminder = nextUpcoming ? cloneItem(nextUpcoming) : null;

      if (pendingFailoverDelay !== null) {
        scheduleTimer(pendingFailoverDelay, true);
        return;
      }

      if (nextUpcoming) {
        const baseDelay = Math.max(0, nextUpcoming.fireAtMs - nowMs);
        if (leader) {
          scheduleTimer(baseDelay, false);
        } else {
          if (baseDelay + failoverMs <= maxTimeoutMs) {
            failoverSince.set(nextUpcoming.occKey, nextUpcoming.fireAtMs);
            scheduleTimer(baseDelay + failoverMs, true);
          } else {
            scheduleTimer(maxTimeoutMs, false);
          }
        }
        return;
      }

      if (hasFutureReminderBeyond(scan.endISO)) {
        scheduleTimer(maxTimeoutMs, false);
      }
    }

    function onVisibilityChange() {
      if (!started || destroyed) return;
      if (doc && doc.hidden === true) return;
      evaluate({ resetFailover: true });
    }

    function onChannelMessage(ev) {
      if (!started || destroyed) return;
      const msg = ev && ev.data;
      if (!msg || typeof msg !== "object" || msg.tabId === tabId) return;

      if (msg.type === "hello" && typeof msg.tabId === "string") {
        const added = !peers.has(msg.tabId);
        peers.add(msg.tabId);
        postChannel({
          type: "ack",
          tabId: tabId,
          firedKeys: Array.from(firedKeys).slice(-50)
        });
        if (added) evaluate();
      } else if (msg.type === "ack" && typeof msg.tabId === "string") {
        let changed = false;
        if (!peers.has(msg.tabId)) {
          peers.add(msg.tabId);
          changed = true;
        }
        if (Array.isArray(msg.firedKeys)) {
          const nowMs = getNow();
          for (let i = 0; i < msg.firedKeys.length; i++) {
            const k = msg.firedKeys[i];
            if (typeof k === "string" && !firedKeys.has(k)) {
              recordFired(k, nowMs);
              changed = true;
            }
          }
        }
        if (changed) evaluate();
      } else if (msg.type === "bye" && typeof msg.tabId === "string") {
        if (peers.delete(msg.tabId)) {
          evaluate();
        }
      } else if (msg.type === "fired" && typeof msg.key === "string") {
        if (!firedKeys.has(msg.key)) {
          recordFired(msg.key, getNow());
          evaluate();
        }
      }
    }

    function init() {
      if (destroyed) return api;
      if (started) {
        evaluate();
        return api;
      }
      started = true;

      if (store && typeof store.subscribe === "function") {
        unsubStore = store.subscribe(function (_state, source) {
          if (source === "pref") return;
          evaluate();
        });
      }

      if (doc && typeof doc.addEventListener === "function") {
        doc.addEventListener("visibilitychange", onVisibilityChange);
      }

      if (injectedChannel) {
        channel = injectedChannel;
      } else if (typeof ChannelCtor === "function") {
        try {
          channel = new ChannelCtor(CHANNEL_NAME);
        } catch (e) {
          channel = null;
        }
      }

      if (channel) {
        channel.onmessage = onChannelMessage;
        postChannel({ type: "hello", tabId: tabId });
      }

      evaluate();
      return api;
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      started = false;
      clearTimer();
      nextReminder = null;
      failoverSince.clear();
      peers.clear();

      if (typeof unsubStore === "function") {
        try { unsubStore(); } catch (e) {}
        unsubStore = null;
      }

      if (doc && typeof doc.removeEventListener === "function") {
        doc.removeEventListener("visibilitychange", onVisibilityChange);
      }

      if (channel) {
        postChannel({ type: "bye", tabId: tabId });
        channel.onmessage = null;
        if (typeof channel.close === "function") {
          try { channel.close(); } catch (e) {}
        }
        channel = null;
      }
    }

    function refresh() {
      if (!started || destroyed) return;
      evaluate();
    }

    function requestPermission() {
      return requestNotifPermission(Notif);
    }

    function getNextReminder() {
      return nextReminder ? cloneItem(nextReminder) : null;
    }

    function getStatus() {
      return {
        supported: Boolean(Notif),
        permission: Notif ? (Notif.permission || "default") : "unsupported",
        nextReminder: getNextReminder(),
        note: NOTE_TEXT
      };
    }

    const api = {
      init: init,
      destroy: destroy,
      refresh: refresh,
      requestPermission: requestPermission,
      getStatus: getStatus,
      getNextReminder: getNextReminder
    };
    return api;
  }

  let singleton = null;

  function init(opts) {
    if (singleton) {
      singleton.refresh();
      return singleton;
    }
    singleton = createEngine(opts);
    singleton.init();
    return singleton;
  }

  function destroy() {
    if (!singleton) return;
    singleton.destroy();
    singleton = null;
  }

  function refresh() {
    if (singleton) singleton.refresh();
  }

  function requestPermission() {
    if (singleton) return singleton.requestPermission();
    return requestNotifPermission(resolveGlobal("Notification"));
  }

  function getNextReminder() {
    return singleton ? singleton.getNextReminder() : null;
  }

  function getStatus() {
    if (singleton) return singleton.getStatus();
    const Notif = resolveGlobal("Notification");
    return {
      supported: Boolean(Notif),
      permission: Notif ? (Notif.permission || "default") : "unsupported",
      nextReminder: null,
      note: NOTE_TEXT
    };
  }

  Cal.reminders = {
    CHANNEL_NAME: CHANNEL_NAME,
    GRACE_MS: GRACE_MS,
    MAX_TIMEOUT_MS: MAX_TIMEOUT_MS,
    FAILOVER_MS: FAILOVER_MS,
    NOTE_TEXT: NOTE_TEXT,
    createEngine: createEngine,
    init: init,
    destroy: destroy,
    refresh: refresh,
    requestPermission: requestPermission,
    getStatus: getStatus,
    getNextReminder: getNextReminder
  };
})();
