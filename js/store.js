(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const STORAGE_KEY = "calendar.v1";
  const SCHEMA_VERSION = 1;

  const CATEGORIES = [
    { id: "work", name: "Công việc", color: "#6ea8ff" },
    { id: "personal", name: "Cá nhân", color: "#5fe3a1" },
    { id: "study", name: "Học tập", color: "#ffb86b" }
  ];

  const AI_STORAGE_KEY = "calendar.v1.ai";
  const SYNC_META_KEY = "calendar.v1.sync"; // metadata đồng bộ (uid, lastRemoteMs, dirty, pristineSeed) — KHÔNG chứa dữ liệu lịch
  const BACKUP_PREFIX = "calendar.v1.backup.";
let readOnly = false;
let saveError = false;
let lastReason = null;
let banner = null;
let backupCounter = 0;
let pristineSeed = false; // true khi dữ liệu chỉ là sự kiện mẫu do app tự tạo và chưa bị chỉnh sửa
  function backupKey(){return BACKUP_PREFIX + Date.now() + "-" + (++backupCounter);}
  function pruneBackups(){const keys=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.indexOf(BACKUP_PREFIX)===0)keys.push(k);}keys.sort();while(keys.length>3){localStorage.removeItem(keys.shift());}}
  function backupRaw(raw){try{const k=backupKey();localStorage.setItem(k,raw);pruneBackups();return k;}catch(e){return null;}}
  const VALID_VIEWS = ["month", "week", "day", "agenda", "analytics"];
  const VALID_SEASONS = ["auto", "spring", "summer", "autumn", "winter"];
  const VALID_PIXEL_SCENES = ["lakeside", "lighthouse", "rain", "island", "temple", "custom"];
  function genId(prefix) {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    return (prefix || "id") + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }
  function isValidHexColor(c) {
    return typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c);
  }
  function isValidISODate(d) {
    return typeof d === "string" && Cal.date.parseISODate(d) !== null;
  }
  function normalizeCustomCategories(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = {};
    CATEGORIES.forEach(function (c) { seen[c.id] = true; });
    const out = [];
    arr.forEach(function (c) {
      if (!c || typeof c !== "object") return;
      const id = typeof c.id === "string" ? c.id.trim() : "";
      const name = typeof c.name === "string" ? c.name.trim().slice(0, 32) : "";
      const color = isValidHexColor(c.color) ? c.color : "";
      if (!id || !name || !color || seen[id]) return;
      seen[id] = true;
      out.push({ id: id, name: name, color: color, custom: true });
    });
    return out;
  }
  function normalizeHabits(arr) {
    if (!Array.isArray(arr)) return [];
    const byId = {};
    const order = [];
    const now = Date.now();
    arr.forEach(function (h) {
      if (!h || typeof h !== "object") return;
      const id = typeof h.id === "string" ? h.id.trim() : "";
      const title = typeof h.title === "string" ? h.title.trim().slice(0, 60) : "";
      if (!id || !title) return;
      const icon = (typeof h.icon === "string" && h.icon.trim()) ? h.icon.trim().slice(0, 32) : "flame";
      const color = isValidHexColor(h.color) ? h.color : "#5fe3a1";
      const createdAt = (typeof h.createdAt === "number" && isFinite(h.createdAt)) ? h.createdAt : now;
      const updatedAt = (typeof h.updatedAt === "number" && isFinite(h.updatedAt)) ? h.updatedAt : now;
      const item = { id: id, title: title, icon: icon, color: color, createdAt: createdAt, updatedAt: updatedAt };
      if (!byId[id]) order.push(id);
      if (!byId[id] || updatedAt >= byId[id].updatedAt) byId[id] = item;
    });
    return order.map(function (id) { return byId[id]; });
  }
  function normalizeHabitLogs(obj, habitsArr) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const validIds = {};
    (habitsArr || []).forEach(function (h) { validIds[h.id] = true; });
    const out = {};
    Object.keys(obj).forEach(function (iso) {
      if (!isValidISODate(iso)) return;
      const arr = obj[iso];
      if (!Array.isArray(arr)) return;
      const seen = {};
      const clean = [];
      arr.forEach(function (hid) {
        if (typeof hid === "string" && validIds[hid] && !seen[hid]) {
          seen[hid] = true;
          clean.push(hid);
        }
      });
      if (clean.length > 0) out[iso] = clean;
    });
    return out;
  }
  function normalizeTasks(arr, categoriesList) {
    if (!Array.isArray(arr)) return [];
    const cats = categoriesList || CATEGORIES;
    const catIds = {};
    cats.forEach(function (c) { catIds[c.id] = true; });
    const byId = {};
    const order = [];
    const now = Date.now();
    arr.forEach(function (t) {
      if (!t || typeof t !== "object") return;
      const id = typeof t.id === "string" ? t.id.trim() : "";
      const title = typeof t.title === "string" ? t.title.trim().slice(0, 120) : "";
      if (!id || !title) return;
      const durationMin = (typeof t.durationMin === "number" && isFinite(t.durationMin))
        ? Math.max(15, Math.min(480, Math.round(t.durationMin)))
        : 60;
      const categoryId = (typeof t.categoryId === "string" && catIds[t.categoryId]) ? t.categoryId : "personal";
      const completed = t.completed === true;
      const scheduledEventId = (typeof t.scheduledEventId === "string" && t.scheduledEventId.trim()) ? t.scheduledEventId.trim() : null;
      const createdAt = (typeof t.createdAt === "number" && isFinite(t.createdAt)) ? t.createdAt : now;
      const updatedAt = (typeof t.updatedAt === "number" && isFinite(t.updatedAt)) ? t.updatedAt : now;
      const item = {
        id: id,
        title: title,
        durationMin: durationMin,
        categoryId: categoryId,
        completed: completed,
        scheduledEventId: scheduledEventId,
        createdAt: createdAt,
        updatedAt: updatedAt
      };
      if (!byId[id]) order.push(id);
      if (!byId[id] || updatedAt >= byId[id].updatedAt) byId[id] = item;
    });
    return order.map(function (id) { return byId[id]; });
  }
  function normalizeCountdowns(arr) {
    if (!Array.isArray(arr)) return [];
    const byId = {};
    const order = [];
    const now = Date.now();
    arr.forEach(function (c) {
      if (!c || typeof c !== "object") return;
      const id = typeof c.id === "string" ? c.id.trim() : "";
      const title = typeof c.title === "string" ? c.title.trim().slice(0, 60) : "";
      if (!id || !title || !isValidISODate(c.targetDate)) return;
      const color = isValidHexColor(c.color) ? c.color : "#8b7bff";
      const createdAt = (typeof c.createdAt === "number" && isFinite(c.createdAt)) ? c.createdAt : now;
      const updatedAt = (typeof c.updatedAt === "number" && isFinite(c.updatedAt)) ? c.updatedAt : now;
      const item = { id: id, title: title, targetDate: c.targetDate, color: color, createdAt: createdAt, updatedAt: updatedAt };
      if (!byId[id]) order.push(id);
      if (!byId[id] || updatedAt >= byId[id].updatedAt) byId[id] = item;
    });
    return order.map(function (id) { return byId[id]; });
  }
  function normalizeFocusMinutes(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const out = {};
    Object.keys(obj).forEach(function (iso) {
      if (!isValidISODate(iso)) return;
      const val = obj[iso];
      if (typeof val !== "number" || !isFinite(val)) return;
      const mins = Math.min(1440, Math.round(val));
      if (mins > 0) out[iso] = mins;
    });
    return out;
  }
  function normalizeSettings(s){
    if(!s||typeof s!=="object")s={};
    const customCategories = normalizeCustomCategories(s.customCategories);
    const habits = normalizeHabits(s.habits);
    const habitLogs = normalizeHabitLogs(s.habitLogs, habits);
    const tasks = normalizeTasks(s.tasks, CATEGORIES.concat(customCategories));
    const countdowns = normalizeCountdowns(s.countdowns);
    const focusMinutesByDate = normalizeFocusMinutes(s.focusMinutesByDate);
    const hourHeight = (typeof s.hourHeight === "number" && isFinite(s.hourHeight))
      ? Math.max(36, Math.min(84, Math.round(s.hourHeight)))
      : 48;
    return {
      hiddenCategories: Array.isArray(s.hiddenCategories) ? s.hiddenCategories.filter(function (x) { return typeof x === "string"; }) : [],
      customCategories: customCategories,
      habits: habits,
      habitLogs: habitLogs,
      tasks: tasks,
      countdowns: countdowns,
      focusMinutesByDate: focusMinutesByDate,
      sidebarCollapsed: typeof s.sidebarCollapsed === "boolean" ? s.sidebarCollapsed : false,
      view: VALID_VIEWS.indexOf(s.view) !== -1 ? s.view : "month",
      theme: (s.theme === "light" || s.theme === "dark") ? s.theme : "dark",
      hourHeight: hourHeight,
      showLunar: typeof s.showLunar === "boolean" ? s.showLunar : true,
      soundSfx: typeof s.soundSfx === "boolean" ? s.soundSfx : true,
      seasonMode: VALID_SEASONS.indexOf(s.seasonMode) !== -1 ? s.seasonMode : "auto",
      pixelScene: VALID_PIXEL_SCENES.indexOf(s.pixelScene) !== -1 ? s.pixelScene : "lakeside",
      pixelCustomBgId: (typeof s.pixelCustomBgId === "string" && s.pixelCustomBgId.trim()) ? s.pixelCustomBgId.trim().slice(0, 80) : null
    };
  }
  function cloneDeep(val) {
    if (typeof structuredClone === "function") {
      try { return structuredClone(val); } catch (e) {}
    }
    return JSON.parse(JSON.stringify(val));
  }

  let cachedCustomCatRef = null;
  let cachedCatList = null;
  let cachedCatIdMap = null;
  function rebuildCatCache() {
    const custom = (state && state.settings && Array.isArray(state.settings.customCategories)) ? state.settings.customCategories : [];
    if (cachedCustomCatRef === custom && cachedCatList && cachedCatIdMap) return;
    cachedCustomCatRef = custom;
    cachedCatList = CATEGORIES.concat(custom);
    const map = Object.create(null);
    for (let i = 0; i < cachedCatList.length; i++) map[cachedCatList[i].id] = true;
    cachedCatIdMap = map;
  }
  function getCategories() {
    rebuildCatCache();
    return cachedCatList.slice();
  }
  function hasCategoryId(id) {
    rebuildCatCache();
    return Boolean(typeof id === "string" && cachedCatIdMap[id]);
  }
  function filterEvents(parsed){const events=Array.isArray(parsed.events)?parsed.events:[];const valid=[];let dropped=0;events.forEach(function(e){const copy=(e&&typeof e==="object")?Object.assign({},e):e;if(copy&&typeof copy==="object"){if(typeof copy.description!=="string")copy.description="";if(typeof copy.createdAt!=="number")copy.createdAt=Date.now();if(typeof copy.updatedAt!=="number")copy.updatedAt=Date.now();if(copy.taskId===null||copy.taskId==="")delete copy.taskId;}if(validateEvent(copy))valid.push(copy);else dropped++;});return {events:valid,dropped:dropped};}

let state = { schemaVersion: SCHEMA_VERSION, events: [], settings: normalizeSettings({}) };
const subscribers = [];
let syncRevision = 1;
let cachedSyncSizeRev = -1;
let cachedSyncSize = null;
function bumpSyncRevision() { syncRevision++; cachedSyncSize = null; }

function snapshotState() { return cloneDeep(state); }
function restoreState(snap) { state = snap; cachedCustomCatRef = null; }
function snapshotSettings() { return cloneDeep(state.settings); }
function restoreSettings(snap) { state.settings = snap; cachedCustomCatRef = null; }

  function load() {
    // returns object with special flags handled by init/reload
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return { __seed: true };
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      backupRaw(raw); banner = "Dữ liệu cũ bị lỗi, đã sao lưu"; return { __empty: true };
    }
    if (!parsed || typeof parsed !== "object") { backupRaw(raw); banner="Dữ liệu cũ bị lỗi, đã sao lưu"; return { __empty:true }; }
    if (typeof parsed.schemaVersion === "number" && parsed.schemaVersion > SCHEMA_VERSION) {
      banner = "Dữ liệu từ phiên bản mới hơn, đang ở chế độ chỉ đọc"; readOnly = true;
      const filtered = filterEvents(parsed);
      return { schemaVersion: parsed.schemaVersion, events: filtered.events, settings: normalizeSettings(parsed.settings), __readonly: true };
    }
    if (typeof parsed.schemaVersion === "number" && parsed.schemaVersion < SCHEMA_VERSION) {
      backupRaw(raw);
      const migrated = migrate(parsed);
      return migrated;
    }
    if (parsed.schemaVersion === undefined) parsed.schemaVersion = SCHEMA_VERSION;
    if (parsed.schemaVersion !== SCHEMA_VERSION) { backupRaw(raw); banner="Dữ liệu cũ bị lỗi, đã sao lưu"; return {__empty:true}; }
    if (!Array.isArray(parsed.events)) { backupRaw(raw); banner="Dữ liệu cũ bị lỗi, đã sao lưu"; return {__empty:true}; }
    const filtered = filterEvents(parsed);
    if (filtered.dropped > 0) { backupRaw(raw); banner = "Đã bỏ " + filtered.dropped + " bản ghi không hợp lệ"; }
    return { schemaVersion: SCHEMA_VERSION, events: filtered.events, settings: normalizeSettings(parsed.settings) };
  }

  function save() {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); saveError = false; lastReason = null; return true; }
    catch (e) { saveError = true; lastReason = (e && e.name === "QuotaExceededError") ? "quota" : "other"; return false; }
  }

  function lastSaveReason() { return lastReason; }

  function markUserModified() {
    if (pristineSeed) { pristineSeed = false; setSyncMeta({ pristineSeed: false }); }
  }

  // source: undefined = thay đổi cục bộ; "remote" = áp dụng từ đám mây (sync KHÔNG được đẩy lại);
  // "storage" = tab khác của cùng trình duyệt đã ghi localStorage.
  function notify(source) {
    subscribers.forEach(function (fn) { try { fn(state, source); } catch (e) {} });
  }

  function init() {
    const loaded = load();
    if (loaded && loaded.__seed) {
      state = { schemaVersion: SCHEMA_VERSION, events: [], settings: normalizeSettings({}) };
      seedSampleEvents(); save();
      pristineSeed = true; setSyncMeta({ pristineSeed: true });
    } else if (loaded && loaded.__empty) {
      state = { schemaVersion: SCHEMA_VERSION, events: [], settings: normalizeSettings({}) };
    } else if (loaded) {
      state = { schemaVersion: loaded.schemaVersion || SCHEMA_VERSION, events: loaded.events || [], settings: normalizeSettings(loaded.settings) };
      if (loaded.__readonly) readOnly = true;
      pristineSeed = readSyncMeta().pristineSeed;
    } else {
      state = { schemaVersion: SCHEMA_VERSION, events: [], settings: normalizeSettings({}) };
      seedSampleEvents(); save();
      pristineSeed = true; setSyncMeta({ pristineSeed: true });
    }
    cachedCustomCatRef = null;
    bumpSyncRevision();
  }

  function seedSampleEvents() {
    const today = new Date();
    const monday = Cal.date.startOfWeek(today);
    const mk = function (dayOffset, start, end, cat, title, desc) {
      const d = Cal.date.addDays(monday, dayOffset);
      return {
        id: (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : "id-" + Math.random().toString(36).slice(2),
        title: title,
        date: Cal.date.toISODate(d),
        start: start,
        end: end,
        categoryId: cat,
        description: desc || "",
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
    };
    state.events = [
      mk(0, "09:00", "10:00", "work", "Họp nhóm", "Họp đầu tuần"),
      mk(1, "14:00", "15:30", "study", "Học JavaScript", ""),
      mk(2, "10:00", "11:00", "personal", "Gym", ""),
      mk(3, "16:00", "17:00", "work", "Review code", ""),
      mk(4, "09:30", "10:30", "study", "Ôn thi", "")
    ];
  }

  function validateRecurrence(r, baseDate) {
    if (r == null) return true;
    if (!r || typeof r !== "object") return false;
    if (!["daily", "weekly", "monthly", "yearly"].includes(r.freq)) return false;
    if (!Number.isInteger(r.interval) || r.interval < 1 || r.interval > 365) return false;
    if (r.count != null) {
      if (!Number.isInteger(r.count) || r.count < 1 || r.count > 999) return false;
    }
    if (r.until != null && r.until !== "") {
      var ud = Cal.date.parseISODate(r.until);
      var bd = Cal.date.parseISODate(baseDate);
      if (!ud || !bd || ud.getTime() < bd.getTime()) return false;
    }
    if (r.byWeekdays !== undefined) {
      if (!Array.isArray(r.byWeekdays)) return false;
      for (var i = 0; i < r.byWeekdays.length; i++) {
        var w = r.byWeekdays[i];
        if (!Number.isInteger(w) || w < 0 || w > 6) return false;
      }
    }
    if (r.exdates !== undefined) {
      if (!Array.isArray(r.exdates)) return false;
      var validExdates = r.exdates.filter(function (s) { return typeof s === "string" && Cal.date.parseISODate(s) !== null; });
      if (validExdates.length !== r.exdates.length) return false;
    }
    return true;
  }

  function validateEvent(e) {
    if (!e || typeof e !== "object") return false;
    if (typeof e.id !== "string" || !e.id) return false;
    if (typeof e.title !== "string") return false;
    const trimmedTitle = e.title.trim();
    if (trimmedTitle.length === 0) return false;
    if (e.title.length > 120) return false;
    const startD = Cal.date.parseISODate(e.date);
    if (!startD) return false;
    const isAllDay = e.allDay === true;
    let isMultiDay = false;
    if (e.endDate != null && e.endDate !== "") {
      const endD = Cal.date.parseISODate(e.endDate);
      if (!endD || endD.getTime() < startD.getTime()) return false;
      isMultiDay = endD.getTime() > startD.getTime();
    }
    if (Cal.date.parseTime(e.start) === null) return false;
    if (Cal.date.parseTime(e.end) === null) return false;
    if (!isAllDay && !isMultiDay && Cal.date.parseTime(e.end) <= Cal.date.parseTime(e.start)) return false;
    if (!hasCategoryId(e.categoryId)) return false;
    if (typeof e.description !== "string") return false;
    if (e.description.length > 2000) return false;
    if (typeof e.createdAt !== "number") return false;
    if (typeof e.updatedAt !== "number") return false;
    if (e.taskId !== undefined && e.taskId !== null) {
      if (typeof e.taskId !== "string" || e.taskId.trim().length === 0 || e.taskId.length > 64) return false;
    }
    if (e.completed !== undefined && typeof e.completed !== "boolean") return false;
    if (!validateRecurrence(e.recurrence, e.date)) return false;
    return true;
  }

  function allEvents() { return state.events.slice(); }

  function stepDate(d, r) {
    if (r.freq === "daily") return Cal.date.addDays(d, r.interval);
    if (r.freq === "monthly") return Cal.date.addMonths(d, r.interval);
    return Cal.date.addDays(d, r.interval * 7);
  }

  const SAFE_STEPS = 2000;

  function expandEventInRange(ev, startISO, endISO) {
    if (!ev.recurrence) {
      if (ev.endDate && ev.endDate > ev.date) {
        if (ev.endDate < startISO || ev.date > endISO) return [];
        const baseD = Cal.date.parseISODate(ev.date);
        const endDateObj = Cal.date.parseISODate(ev.endDate);
        const rangeStartD = Cal.date.parseISODate(startISO);
        const rangeEndD = Cal.date.parseISODate(endISO);
        const spanDays = Math.min(366, Cal.date.daysBetween(baseD, endDateObj));
        const segments = [];
        for (let i = 0; i <= spanDays; i++) {
          const cur = Cal.date.addDays(baseD, i);
          if (cur < rangeStartD || cur > rangeEndD) continue;
          const iso = Cal.date.toISODate(cur);
          const isFirst = i === 0;
          const isLast = i === spanDays;
          const segAllDay = ev.allDay === true || (!isFirst && !isLast);
          const segStart = segAllDay ? "00:00" : (isFirst ? ev.start : "00:00");
          const segEnd = segAllDay ? "23:59" : (isLast ? ev.end : "23:59");
          segments.push(Object.assign({}, ev, {
            date: iso,
            start: segStart,
            end: segEnd,
            allDay: segAllDay,
            masterId: ev.id,
            origDate: ev.date,
            origEndDate: ev.endDate,
            isMultiDaySegment: true
          }));
        }
        return segments;
      }
      return (ev.date >= startISO && ev.date <= endISO) ? [ev] : [];
    }
    const r = ev.recurrence;
    const out = [];
    const exdates = {};
    if (Array.isArray(r.exdates)) {
      r.exdates.forEach(function (d) { if (typeof d === "string") exdates[d] = true; });
    }
    const startD = Cal.date.parseISODate(startISO);
    const endD = Cal.date.parseISODate(endISO);
    const base = Cal.date.parseISODate(ev.date);
    const untilD = r.until ? Cal.date.parseISODate(r.until) : null;
    const maxCount = (Number.isInteger(r.count) && r.count > 0) ? r.count : null;
    let totalGenerated = 0;

    function emit(d) {
      totalGenerated++;
      const iso = Cal.date.toISODate(d);
      if (d >= startD && d <= endD && !exdates[iso]) {
        out.push(Object.assign({}, ev, { date: iso, masterId: ev.id, isOccurrence: true }));
      }
    }

    if (r.freq === "weekly" && Array.isArray(r.byWeekdays) && r.byWeekdays.length > 0) {
      const uniqueWeekdays = [];
      r.byWeekdays.forEach(function (w) { if (uniqueWeekdays.indexOf(w) === -1) uniqueWeekdays.push(w); });
      uniqueWeekdays.sort(function (a, b) { return (a === 0 ? 7 : a) - (b === 0 ? 7 : b); });
      const weekStart = Cal.date.startOfWeek(base);
      const startWeek = Cal.date.startOfWeek(startD);
      const weeksBetween = Cal.date.daysBetween(weekStart, startWeek) / 7;
      let w = maxCount ? 0 : Math.max(0, Math.floor(weeksBetween / r.interval) - 1);
      let steps = 0;
      for (;; w++) {
        if (steps++ > SAFE_STEPS) break;
        const ws = Cal.date.addDays(weekStart, w * r.interval * 7);
        if (ws > endD || (untilD && ws > untilD)) break;
        for (let i = 0; i < uniqueWeekdays.length; i++) {
          const wd = uniqueWeekdays[i];
          const pos = wd === 0 ? 6 : wd - 1;
          const cand = Cal.date.addDays(ws, pos);
          if (cand < base) continue;
          if (untilD && cand > untilD) continue;
          if (maxCount && totalGenerated >= maxCount) return out;
          if (cand > endD) {
            if (maxCount) return out;
            continue;
          }
          emit(cand);
        }
      }
    } else {
      let k;
      if (maxCount) {
        k = 0;
      } else if (r.freq === "yearly") {
        const yearsBetween = startD.getFullYear() - base.getFullYear();
        k = Math.max(0, Math.floor(yearsBetween / r.interval) - 1);
      } else if (r.freq === "monthly") {
        const monthsBetween = (startD.getFullYear() - base.getFullYear()) * 12 + (startD.getMonth() - base.getMonth());
        k = Math.max(0, Math.floor(monthsBetween / r.interval) - 1);
      } else {
        const stepDays = r.freq === "daily" ? r.interval : r.interval * 7;
        k = Math.max(0, Math.floor(Cal.date.daysBetween(base, startD) / stepDays) - 1);
      }
      let steps = 0;
      for (;; k++) {
        if (steps++ > SAFE_STEPS) break;
        if (maxCount && totalGenerated >= maxCount) break;
        let cur;
        if (r.freq === "daily") cur = Cal.date.addDays(base, k * r.interval);
        else if (r.freq === "monthly") cur = Cal.date.addMonths(base, k * r.interval);
        else if (r.freq === "yearly") cur = Cal.date.addYears(base, k * r.interval);
        else cur = Cal.date.addDays(base, k * r.interval * 7);
        if (untilD && cur > untilD) break;
        if (cur > endD) break;
        emit(cur);
      }
    }
    return out;
  }

  function eventsForDate(iso) {
    return eventsInRange(iso, iso);
  }

  function eventsInRange(startISO, endISO) {
    const out = [];
    state.events.forEach(function (ev) {
      const expanded = expandEventInRange(ev, startISO, endISO);
      for (let i = 0; i < expanded.length; i++) { out.push(expanded[i]); }
    });
    out.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.start !== b.start) return a.start < b.start ? -1 : 1;
      if (a.end !== b.end) return a.end < b.end ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
    return out;
  }

  function excludeOccurrence(masterId, isoDate) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    const ev = state.events.find(function (e) { return e.id === masterId; });
    if (!ev || !ev.recurrence) return false;
    if (!Array.isArray(ev.recurrence.exdates)) ev.recurrence.exdates = [];
    if (ev.recurrence.exdates.indexOf(isoDate) === -1) {
      const snap = snapshotState();
      ev.recurrence.exdates.push(isoDate);
      ev.updatedAt = Date.now();
      if (!save()) { restoreState(snap); return false; }
      bumpSyncRevision();
      markUserModified();
      notify();
    }
    return true;
  }

  function unexcludeOccurrence(masterId, isoDate) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    const ev = state.events.find(function (e) { return e.id === masterId; });
    if (!ev || !ev.recurrence || !Array.isArray(ev.recurrence.exdates)) return false;
    const idx = ev.recurrence.exdates.indexOf(isoDate);
    if (idx === -1) return false;
    const snap = snapshotState();
    ev.recurrence.exdates.splice(idx, 1);
    ev.updatedAt = Date.now();
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }

  function restoreEvent(ev) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    if (!validateEvent(ev)) return false;
    if (state.events.some(function (e) { return e.id === ev.id; })) return false;
    const snap = snapshotState();
    state.events.push(ev);
    if (ev.taskId && Array.isArray(state.settings.tasks)) {
      const task = state.settings.tasks.find(function (t) { return t.id === ev.taskId; });
      if (task) {
        task.scheduledEventId = ev.id;
        task.updatedAt = Date.now();
      }
    }
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }

  function createEvent(data) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    let rec = data.recurrence !== undefined ? data.recurrence : null;
    if (rec && Array.isArray(rec.byWeekdays)) {
      rec = Object.assign({}, rec, { byWeekdays: rec.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; }) });
    }
    const isAllDay = data.allDay === true;
    const endDate = (data.endDate && data.endDate !== data.date) ? data.endDate : null;
    const ev = {
      id: (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : "id-" + Math.random().toString(36).slice(2),
      title: String(data.title || "").trim(),
      date: data.date,
      start: isAllDay ? (data.start || "00:00") : data.start,
      end: isAllDay ? (data.end || "23:59") : data.end,
      categoryId: data.categoryId,
      description: String(data.description || ""),
      recurrence: rec,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    if (isAllDay) ev.allDay = true;
    if (endDate) ev.endDate = endDate;
    if (data.taskId !== undefined && data.taskId !== null && data.taskId !== "") {
      ev.taskId = typeof data.taskId === "string" ? data.taskId.trim() : data.taskId;
    }
    if (data.completed !== undefined) ev.completed = data.completed;
    if (!validateEvent(ev)) return null;
    const snap = snapshotState();
    state.events.push(ev);
    if (!save()) { restoreState(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return ev;
  }

  function updateEvent(id, data) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    const idx = state.events.findIndex(function (e) { return e.id === id; });
    if (idx === -1) return null;
    const ev = state.events[idx];
    const copy = Object.assign({}, ev);
    if (data.title !== undefined) copy.title = String(data.title).trim();
    if (data.date !== undefined) copy.date = data.date;
    if (data.allDay !== undefined) {
      if (data.allDay) copy.allDay = true;
      else delete copy.allDay;
    }
    if (data.endDate !== undefined) {
      if (data.endDate && data.endDate !== copy.date) copy.endDate = data.endDate;
      else delete copy.endDate;
    }
    if (data.start !== undefined) copy.start = data.start;
    if (data.end !== undefined) copy.end = data.end;
    if (data.categoryId !== undefined) copy.categoryId = data.categoryId;
    if (data.description !== undefined) copy.description = String(data.description);
    if (data.taskId !== undefined) {
      if (data.taskId === null || data.taskId === "") delete copy.taskId;
      else copy.taskId = typeof data.taskId === "string" ? data.taskId.trim() : data.taskId;
    }
    if (data.completed !== undefined) copy.completed = data.completed;
    if (data.recurrence !== undefined) {
      let rec = data.recurrence;
      if (rec && Array.isArray(rec.byWeekdays)) {
        rec = Object.assign({}, rec, { byWeekdays: rec.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; }) });
      }
      copy.recurrence = rec;
    }
    copy.updatedAt = Date.now();
    if (!validateEvent(copy)) return null;
    const snap = snapshotState();
    state.events[idx] = copy;
    if (!save()) { restoreState(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return copy;
  }

  function deleteEvent(id) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    const target = state.events.find(function (e) { return e.id === id; });
    if (!target) return false;
    const snap = snapshotState();
    state.events = state.events.filter(function (e) { return e.id !== id; });
    if (Array.isArray(state.settings.tasks)) {
      const now = Date.now();
      state.settings.tasks.forEach(function (t) {
        if ((target.taskId && t.id === target.taskId) || t.scheduledEventId === id) {
          t.scheduledEventId = null;
          t.updatedAt = now;
        }
      });
    }
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }

  function setHiddenCategories(arr) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return; }
    const snap = snapshotSettings();
    state.settings.hiddenCategories = Array.isArray(arr) ? arr.slice() : [];
    if (!save()) { restoreSettings(snap); return; }
    bumpSyncRevision();
    notify();
  }

  function setSidebarCollapsed(v) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return; }
    const snap = snapshotSettings();
    state.settings.sidebarCollapsed = !!v;
    if (!save()) { restoreSettings(snap); return; }
    notify();
  }

  function setSettings(partial) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return; }
    if (!partial || typeof partial !== "object") partial = {};
    const snap = snapshotSettings();
    let userDataChanged = false;
    if (partial.hiddenCategories !== undefined) state.settings.hiddenCategories = Array.isArray(partial.hiddenCategories) ? partial.hiddenCategories.slice() : state.settings.hiddenCategories;
    if (partial.sidebarCollapsed !== undefined) state.settings.sidebarCollapsed = !!partial.sidebarCollapsed;
    if (partial.view !== undefined && VALID_VIEWS.indexOf(partial.view) !== -1) state.settings.view = partial.view;
    if (partial.theme !== undefined && (partial.theme === "dark" || partial.theme === "light")) state.settings.theme = partial.theme;
    if (partial.hourHeight !== undefined && typeof partial.hourHeight === "number" && isFinite(partial.hourHeight)) {
      state.settings.hourHeight = Math.max(36, Math.min(84, Math.round(partial.hourHeight)));
    }
    if (partial.showLunar !== undefined && typeof partial.showLunar === "boolean") state.settings.showLunar = partial.showLunar;
    if (partial.soundSfx !== undefined && typeof partial.soundSfx === "boolean") state.settings.soundSfx = partial.soundSfx;
    if (partial.seasonMode !== undefined && VALID_SEASONS.indexOf(partial.seasonMode) !== -1) state.settings.seasonMode = partial.seasonMode;
    if (partial.pixelScene !== undefined && VALID_PIXEL_SCENES.indexOf(partial.pixelScene) !== -1) state.settings.pixelScene = partial.pixelScene;
    if (partial.pixelCustomBgId !== undefined) {
      state.settings.pixelCustomBgId = (typeof partial.pixelCustomBgId === "string" && partial.pixelCustomBgId.trim()) ? partial.pixelCustomBgId.trim().slice(0, 80) : null;
    }
    if (partial.customCategories !== undefined) { state.settings.customCategories = normalizeCustomCategories(partial.customCategories); userDataChanged = true; }
    if (partial.habits !== undefined) {
      state.settings.habits = normalizeHabits(partial.habits);
      state.settings.habitLogs = normalizeHabitLogs(state.settings.habitLogs, state.settings.habits);
      userDataChanged = true;
    }
    if (partial.habitLogs !== undefined) { state.settings.habitLogs = normalizeHabitLogs(partial.habitLogs, state.settings.habits); userDataChanged = true; }
    if (partial.tasks !== undefined) { state.settings.tasks = normalizeTasks(partial.tasks, getCategories()); userDataChanged = true; }
    if (partial.countdowns !== undefined) { state.settings.countdowns = normalizeCountdowns(partial.countdowns); userDataChanged = true; }
    if (partial.focusMinutesByDate !== undefined) { state.settings.focusMinutesByDate = normalizeFocusMinutes(partial.focusMinutesByDate); userDataChanged = true; }
    if (!save()) { restoreSettings(snap); return; }
    if (userDataChanged || partial.hiddenCategories !== undefined) bumpSyncRevision();
    if (userDataChanged) markUserModified();
    notify();
  }

  function addCategory(cat) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!cat || typeof cat !== "object") return null;
    const name = String(cat.name || "").trim().slice(0, 32);
    const color = isValidHexColor(cat.color) ? cat.color : "#c084fc";
    if (!name) return null;
    const id = "cat-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5);
    const snap = snapshotSettings();
    if (!Array.isArray(state.settings.customCategories)) state.settings.customCategories = [];
    const created = { id: id, name: name, color: color, custom: true };
    state.settings.customCategories.push(created);
    cachedCustomCatRef = null;
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return created;
  }

  function deleteCategory(id) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    if (CATEGORIES.some(function (c) { return c.id === id; })) return false;
    const list = state.settings.customCategories || [];
    if (!list.some(function (c) { return c.id === id; })) return false;
    const snap = snapshotState();
    const now = Date.now();
    state.settings.customCategories = list.filter(function (c) { return c.id !== id; });
    cachedCustomCatRef = null;
    state.settings.hiddenCategories = (state.settings.hiddenCategories || []).filter(function (x) { return x !== id; });
    state.events.forEach(function (ev) {
      if (ev.categoryId === id) { ev.categoryId = "personal"; ev.updatedAt = now; }
    });
    if (Array.isArray(state.settings.tasks)) {
      state.settings.tasks.forEach(function (t) {
        if (t.categoryId === id) { t.categoryId = "personal"; t.updatedAt = now; }
      });
    }
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }

  // ===== Life OS: Habits, Tasks, Countdowns, Focus Minutes =====
  function getHabits() {
    return (state.settings.habits || []).map(function (h) { return Object.assign({}, h); });
  }
  function getHabitLogs() {
    const out = {};
    const logs = state.settings.habitLogs || {};
    Object.keys(logs).forEach(function (iso) {
      out[iso] = Array.isArray(logs[iso]) ? logs[iso].slice() : [];
    });
    return out;
  }
  function addHabit(data) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!data || typeof data !== "object") return null;
    const title = typeof data.title === "string" ? data.title.trim().slice(0, 60) : "";
    if (!title) return null;
    const icon = (typeof data.icon === "string" && data.icon.trim()) ? data.icon.trim().slice(0, 32) : "flame";
    const color = isValidHexColor(data.color) ? data.color : "#5fe3a1";
    const now = Date.now();
    const habit = { id: genId("hab"), title: title, icon: icon, color: color, createdAt: now, updatedAt: now };
    const snap = snapshotSettings();
    if (!Array.isArray(state.settings.habits)) state.settings.habits = [];
    state.settings.habits.push(habit);
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, habit);
  }
  function updateHabit(id, partial) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!partial || typeof partial !== "object") return null;
    const list = state.settings.habits || [];
    const idx = list.findIndex(function (h) { return h.id === id; });
    if (idx === -1) return null;
    const copy = Object.assign({}, list[idx]);
    if (partial.title !== undefined) {
      const title = typeof partial.title === "string" ? partial.title.trim().slice(0, 60) : "";
      if (!title) return null;
      copy.title = title;
    }
    if (partial.icon !== undefined) {
      copy.icon = (typeof partial.icon === "string" && partial.icon.trim()) ? partial.icon.trim().slice(0, 32) : copy.icon;
    }
    if (partial.color !== undefined) {
      if (!isValidHexColor(partial.color)) return null;
      copy.color = partial.color;
    }
    copy.updatedAt = Date.now();
    const snap = snapshotSettings();
    state.settings.habits[idx] = copy;
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, copy);
  }
  function deleteHabit(id) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    const list = state.settings.habits || [];
    if (!list.some(function (h) { return h.id === id; })) return false;
    const snap = snapshotSettings();
    state.settings.habits = list.filter(function (h) { return h.id !== id; });
    const logs = state.settings.habitLogs || {};
    Object.keys(logs).forEach(function (iso) {
      const filtered = (logs[iso] || []).filter(function (hid) { return hid !== id; });
      if (filtered.length > 0) logs[iso] = filtered;
      else delete logs[iso];
    });
    if (!save()) { restoreSettings(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }
  function toggleHabitLog(habitId, isoDate) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!isValidISODate(isoDate)) return null;
    const habits = state.settings.habits || [];
    if (!habits.some(function (h) { return h.id === habitId; })) return null;
    const snap = snapshotSettings();
    if (!state.settings.habitLogs || typeof state.settings.habitLogs !== "object") state.settings.habitLogs = {};
    const logs = state.settings.habitLogs;
    const cur = Array.isArray(logs[isoDate]) ? logs[isoDate].slice() : [];
    const idx = cur.indexOf(habitId);
    let checked;
    if (idx !== -1) {
      cur.splice(idx, 1);
      checked = false;
    } else {
      cur.push(habitId);
      checked = true;
    }
    if (cur.length > 0) logs[isoDate] = cur;
    else delete logs[isoDate];
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return checked;
  }

  function getTasks() {
    return (state.settings.tasks || []).map(function (t) { return Object.assign({}, t); });
  }
  function addTask(data) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!data || typeof data !== "object") return null;
    const title = typeof data.title === "string" ? data.title.trim().slice(0, 120) : "";
    if (!title) return null;
    const durationMin = (typeof data.durationMin === "number" && isFinite(data.durationMin))
      ? Math.max(15, Math.min(480, Math.round(data.durationMin)))
      : 60;
    const categoryId = (typeof data.categoryId === "string" && getCategories().some(function (c) { return c.id === data.categoryId; }))
      ? data.categoryId
      : "personal";
    const now = Date.now();
    const task = {
      id: genId("tsk"),
      title: title,
      durationMin: durationMin,
      categoryId: categoryId,
      completed: data.completed === true,
      scheduledEventId: null,
      createdAt: now,
      updatedAt: now
    };
    const snap = snapshotSettings();
    if (!Array.isArray(state.settings.tasks)) state.settings.tasks = [];
    state.settings.tasks.push(task);
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, task);
  }
  function updateTask(id, partial) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!partial || typeof partial !== "object") return null;
    const list = state.settings.tasks || [];
    const idx = list.findIndex(function (t) { return t.id === id; });
    if (idx === -1) return null;
    const copy = Object.assign({}, list[idx]);
    if (partial.title !== undefined) {
      const title = typeof partial.title === "string" ? partial.title.trim().slice(0, 120) : "";
      if (!title) return null;
      copy.title = title;
    }
    if (partial.durationMin !== undefined) {
      if (typeof partial.durationMin !== "number" || !isFinite(partial.durationMin)) return null;
      copy.durationMin = Math.max(15, Math.min(480, Math.round(partial.durationMin)));
    }
    if (partial.categoryId !== undefined) {
      if (!getCategories().some(function (c) { return c.id === partial.categoryId; })) return null;
      copy.categoryId = partial.categoryId;
    }
    if (partial.completed !== undefined) {
      if (typeof partial.completed !== "boolean") return null;
      copy.completed = partial.completed;
    }
    if (partial.scheduledEventId !== undefined) {
      copy.scheduledEventId = (typeof partial.scheduledEventId === "string" && partial.scheduledEventId.trim()) ? partial.scheduledEventId.trim() : null;
    }
    const now = Date.now();
    copy.updatedAt = now;
    const snap = snapshotState();
    state.settings.tasks[idx] = copy;
    if (partial.completed !== undefined && copy.scheduledEventId) {
      const ev = state.events.find(function (e) { return e.id === copy.scheduledEventId; });
      if (ev) {
        ev.completed = copy.completed;
        ev.updatedAt = now;
      }
    }
    if (!save()) { restoreState(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, copy);
  }
  function deleteTask(id) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    const list = state.settings.tasks || [];
    const task = list.find(function (t) { return t.id === id; });
    if (!task) return false;
    const snap = snapshotState();
    const now = Date.now();
    state.settings.tasks = list.filter(function (t) { return t.id !== id; });
    state.events.forEach(function (ev) {
      if (ev.id === task.scheduledEventId || ev.taskId === id) {
        delete ev.taskId;
        ev.updatedAt = now;
      }
    });
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }
  function toggleTaskCompleted(taskId) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    const list = state.settings.tasks || [];
    const task = list.find(function (t) { return t.id === taskId; });
    if (!task) return null;
    const snap = snapshotState();
    const now = Date.now();
    task.completed = !task.completed;
    task.updatedAt = now;
    if (task.scheduledEventId) {
      const ev = state.events.find(function (e) { return e.id === task.scheduledEventId; });
      if (ev) {
        ev.completed = task.completed;
        ev.updatedAt = now;
      }
    }
    if (!save()) { restoreState(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, task);
  }
  function scheduleTask(taskId, opts) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!opts || typeof opts !== "object") return null;
    const list = state.settings.tasks || [];
    const idx = list.findIndex(function (t) { return t.id === taskId; });
    if (idx === -1) return null;
    const snap = snapshotState();
    const task = state.settings.tasks[idx];
    const now = Date.now();
    if (opts.title !== undefined) {
      const nextTitle = typeof opts.title === "string" ? opts.title.trim().slice(0, 120) : "";
      if (!nextTitle) { restoreState(snap); return null; }
      task.title = nextTitle;
    }
    if (opts.categoryId !== undefined) {
      if (!getCategories().some(function (c) { return c.id === opts.categoryId; })) {
        restoreState(snap);
        return null;
      }
      task.categoryId = opts.categoryId;
    }
    const categoryId = getCategories().some(function (c) { return c.id === task.categoryId; }) ? task.categoryId : "personal";
    let rec = opts.recurrence !== undefined ? opts.recurrence : null;
    if (rec && Array.isArray(rec.byWeekdays)) {
      rec = Object.assign({}, rec, { byWeekdays: rec.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; }) });
    }
    const isAllDay = opts.allDay === true;
    const endDate = (opts.endDate && opts.endDate !== opts.date) ? opts.endDate : null;
    const ev = {
      id: genId("ev"),
      title: task.title,
      date: opts.date,
      start: isAllDay ? (opts.start || "00:00") : opts.start,
      end: isAllDay ? (opts.end || "23:59") : opts.end,
      categoryId: categoryId,
      description: typeof opts.description === "string" ? opts.description : "",
      recurrence: rec,
      taskId: task.id,
      completed: !!task.completed,
      createdAt: now,
      updatedAt: now
    };
    if (isAllDay) ev.allDay = true;
    if (endDate) ev.endDate = endDate;
    if (!validateEvent(ev)) {
      restoreState(snap);
      return null;
    }
    state.events.forEach(function (prev) {
      if ((task.scheduledEventId && prev.id === task.scheduledEventId) || prev.taskId === task.id) {
        delete prev.taskId;
        prev.updatedAt = now;
      }
    });
    state.events.push(ev);
    task.scheduledEventId = ev.id;
    task.updatedAt = now;
    if (!save()) { restoreState(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return { task: Object.assign({}, task), event: Object.assign({}, ev) };
  }
  function toggleEventCompleted(eventId) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    const ev = state.events.find(function (e) { return e.id === eventId; });
    if (!ev) return null;
    const snap = snapshotState();
    const now = Date.now();
    ev.completed = !ev.completed;
    ev.updatedAt = now;
    if (ev.taskId && Array.isArray(state.settings.tasks)) {
      const task = state.settings.tasks.find(function (t) { return t.id === ev.taskId; });
      if (task) {
        task.completed = ev.completed;
        task.updatedAt = now;
      }
    }
    if (!save()) { restoreState(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, ev);
  }

  function getCountdowns() {
    return (state.settings.countdowns || []).map(function (c) { return Object.assign({}, c); });
  }
  function addCountdown(data) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!data || typeof data !== "object") return null;
    const title = typeof data.title === "string" ? data.title.trim().slice(0, 60) : "";
    if (!title || !isValidISODate(data.targetDate)) return null;
    const color = isValidHexColor(data.color) ? data.color : "#8b7bff";
    const now = Date.now();
    const item = { id: genId("cd"), title: title, targetDate: data.targetDate, color: color, createdAt: now, updatedAt: now };
    const snap = snapshotSettings();
    if (!Array.isArray(state.settings.countdowns)) state.settings.countdowns = [];
    state.settings.countdowns.push(item);
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, item);
  }
  function updateCountdown(id, partial) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!partial || typeof partial !== "object") return null;
    const list = state.settings.countdowns || [];
    const idx = list.findIndex(function (c) { return c.id === id; });
    if (idx === -1) return null;
    const copy = Object.assign({}, list[idx]);
    if (partial.title !== undefined) {
      const title = typeof partial.title === "string" ? partial.title.trim().slice(0, 60) : "";
      if (!title) return null;
      copy.title = title;
    }
    if (partial.targetDate !== undefined) {
      if (!isValidISODate(partial.targetDate)) return null;
      copy.targetDate = partial.targetDate;
    }
    if (partial.color !== undefined) {
      if (!isValidHexColor(partial.color)) return null;
      copy.color = partial.color;
    }
    copy.updatedAt = Date.now();
    const snap = snapshotSettings();
    state.settings.countdowns[idx] = copy;
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return Object.assign({}, copy);
  }
  function deleteCountdown(id) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    const list = state.settings.countdowns || [];
    if (!list.some(function (c) { return c.id === id; })) return false;
    const snap = snapshotSettings();
    state.settings.countdowns = list.filter(function (c) { return c.id !== id; });
    if (!save()) { restoreSettings(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }

  function getFocusMinutesByDate() {
    return Object.assign({}, state.settings.focusMinutesByDate || {});
  }
  function logFocusMinutes(isoDate, minutes) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    if (!isValidISODate(isoDate) || typeof minutes !== "number" || !isFinite(minutes)) return null;
    const add = Math.round(minutes);
    if (add < 1) return null;
    const snap = snapshotSettings();
    if (!state.settings.focusMinutesByDate || typeof state.settings.focusMinutesByDate !== "object") state.settings.focusMinutesByDate = {};
    const cur = state.settings.focusMinutesByDate[isoDate] || 0;
    const next = Math.min(1440, cur + add);
    state.settings.focusMinutesByDate[isoDate] = next;
    if (!save()) { restoreSettings(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return next;
  }
  function reload() {
    const loaded = load();
    if (loaded && !loaded.__seed && !loaded.__empty) {
      state = { schemaVersion: loaded.schemaVersion || SCHEMA_VERSION, events: loaded.events || [], settings: loaded.settings || state.settings };
      if (loaded.__readonly) readOnly = true;
      else readOnly = false;
    } else if (loaded && loaded.__empty) {
      state = { schemaVersion: SCHEMA_VERSION, events: [], settings: normalizeSettings({}) };
      readOnly = false;
    }
    cachedCustomCatRef = null;
    bumpSyncRevision();
    notify("storage");
  }
  function getSettings() { return state.settings; }

  // Cài đặt AI (API key...) lưu RIÊNG khỏi state: không bị xuất JSON, không bị import ghi đè.
  function defaultAISettings() { return { provider: "gemini", baseUrl: "", model: "", apiKey: "" }; }
  function getAISettings() {
    const out = defaultAISettings();
    try {
      const raw = localStorage.getItem(AI_STORAGE_KEY);
      if (!raw) return out;
      const p = JSON.parse(raw);
      if (p && typeof p === "object") {
        ["provider", "baseUrl", "model", "apiKey"].forEach(function (k) { if (typeof p[k] === "string") out[k] = p[k]; });
      }
    } catch (e) {}
    return out;
  }
  function setAISettings(partial) {
    const next = Object.assign(getAISettings(), partial || {});
    const clean = {};
    ["provider", "baseUrl", "model", "apiKey"].forEach(function (k) { clean[k] = String(next[k] == null ? "" : next[k]).trim(); });
    try { localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(clean)); return true; } catch (e) { return false; }
  }

  function subscribe(fn) {
    if (typeof fn === "function") subscribers.push(fn);
    return function unsubscribe() {
      const i = subscribers.indexOf(fn);
      if (i !== -1) subscribers.splice(i, 1);
    };
  }

  function exportJSON() {
    const out = Object.assign({}, state, { exportedAt: new Date().toISOString(), app: "haha-calendar" });
    return JSON.stringify(out, null, 2);
  }

  function importEvents(records, mode) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return { added: 0, updated: 0, skipped: records ? records.length : 0, duplicatesInFile: 0, saved: false }; }
    if (!Array.isArray(records)) return { added: 0, updated: 0, skipped: 0, duplicatesInFile: 0, saved: false };
    let skipped = 0;
    const seen = {};
    const deduped = [];
    let duplicatesInFile = 0;
    records.forEach(function (r) {
      const copy = Object.assign({}, r);
      if (typeof copy.title === "string" && copy.title.length > 120) {
        copy.title = copy.title.slice(0, 120);
      }
      if (typeof copy.description === "string" && copy.description.length > 2000) {
        copy.description = copy.description.slice(0, 2000);
      }
      if (typeof copy.description !== "string") copy.description = "";
      if (typeof copy.createdAt !== "number") copy.createdAt = Date.now();
      if (typeof copy.updatedAt !== "number") copy.updatedAt = Date.now();
      if (!validateEvent(copy)) { skipped++; return; }
      if (seen[copy.id]) { duplicatesInFile++; }
      seen[copy.id] = copy;
      // replace in deduped array
      let idx = -1;
      for (let i = 0; i < deduped.length; i++) { if (deduped[i].id === copy.id) { idx = i; break; } }
      if (idx !== -1) deduped[idx] = copy; else deduped.push(copy);
    });
    const snap = snapshotState();
    function failImport() { restoreState(snap); return { added: 0, updated: 0, skipped: records.length, duplicatesInFile: 0, saved: false }; }
    if (mode === "replace") {
      state.events = deduped.slice();
      if (!save()) return failImport();
      bumpSyncRevision();
      markUserModified();
      notify();
      return { added: deduped.length, updated: 0, skipped: skipped, duplicatesInFile: duplicatesInFile, saved: true };
    }
    const map = {};
    state.events.forEach(function (e) { map[e.id] = e; });
    let added = 0, updated = 0;
    deduped.forEach(function (e) {
      if (map[e.id]) updated++; else added++;
      map[e.id] = e;
    });
    state.events = Object.keys(map).map(function (k) { return map[k]; });
    if (!save()) return failImport();
    bumpSyncRevision();
    markUserModified();
    notify();
    return { added: added, updated: updated, skipped: skipped, duplicatesInFile: duplicatesInFile, saved: true };
  }

  function migrate(data) {
    let out = Object.assign({}, data);
    if (!out.schemaVersion) out.schemaVersion = 1;
    backupRaw(JSON.stringify(data));
    out.schemaVersion = SCHEMA_VERSION;
    if (!Array.isArray(out.events)) out.events = [];
    const filtered = filterEvents(out);
    out.events = filtered.events;
    out.settings = normalizeSettings(out.settings);
    return out;
  }

  // ===== Đồng bộ đám mây (Firebase) — store chỉ cung cấp API thuần; không biết gì về Firebase =====
  const SYNC_WARN_BYTES = 800000;
  const SYNC_MAX_BYTES = 950000;

  function utf8ByteLength(str) {
    let n = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  // Tính màu đèn mượt từ xanh lá (0%) -> vàng (~60%) -> đỏ (>=85% / đầy 950KB)
  function getStorageMeterStatus(bytesInput) {
    const bytes = Math.max(0, Math.round(Number(bytesInput) || 0));
    const ratio = Math.max(0, Math.min(1, bytes / SYNC_MAX_BYTES));
    const percent = Math.min(100, Math.round(ratio * 1000) / 10);
    // Piece-wise hue: 0..0.55 => 142deg (green) -> 52deg (yellow); 0.55..0.90 => 52deg -> 4deg (red); >=0.90 => 0deg
    let hue;
    if (ratio <= 0.55) {
      hue = 142 - (ratio / 0.55) * 90;
    } else if (ratio <= 0.90) {
      hue = 52 - ((ratio - 0.55) / 0.35) * 48;
    } else {
      hue = 4 - ((ratio - 0.90) / 0.10) * 4;
    }
    hue = Math.max(0, Math.min(142, Math.round(hue)));
    const level = bytes >= SYNC_WARN_BYTES ? "red" : (ratio >= 0.50 ? "yellow" : "green");
    const color = "hsl(" + hue + ", 82%, 52%)";
    return {
      bytes: bytes,
      warnBytes: SYNC_WARN_BYTES,
      maxBytes: SYNC_MAX_BYTES,
      ratio: ratio,
      percent: percent,
      hue: hue,
      level: level,
      color: color
    };
  }

  function buildSyncPayloadShallow() {
    const events = [];
    for (let i = 0; i < state.events.length; i++) {
      const e = state.events[i];
      if (validateEvent(e)) events.push(e);
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      events: events,
      settings: {
        hiddenCategories: state.settings.hiddenCategories || [],
        customCategories: state.settings.customCategories || [],
        habits: state.settings.habits || [],
        habitLogs: state.settings.habitLogs || {},
        tasks: state.settings.tasks || [],
        countdowns: state.settings.countdowns || [],
        focusMinutesByDate: state.settings.focusMinutesByDate || {}
      }
    };
  }

  function getSyncPayloadSize(payloadOverride) {
    if (!payloadOverride && cachedSyncSize && cachedSyncSizeRev === syncRevision) {
      return Object.assign({}, cachedSyncSize);
    }
    const payload = payloadOverride || buildSyncPayloadShallow();
    const bytes = utf8ByteLength(JSON.stringify(payload));
    const status = getStorageMeterStatus(bytes);
    if (!payloadOverride) {
      cachedSyncSize = status;
      cachedSyncSizeRev = syncRevision;
      return Object.assign({}, status);
    }
    return status;
  }

  function hasFutureOccurrenceAfter(ev, cutoffISO) {
    if (!ev || !ev.recurrence) return false;
    const rec = ev.recurrence;
    if (rec.until && rec.until <= cutoffISO) return false;
    const nextDay = Cal.date.toISODate(Cal.date.addDays(Cal.date.parseISODate(cutoffISO), 1));
    if (!rec.count) {
      // Unbounded or until > cutoffISO -> still has future occurrences
      return true;
    }
    // Count-limited recurrence: check if any occurrence lands on/after nextDay (scan up to a safe horizon)
    const startD = Cal.date.parseISODate(ev.date);
    if (!startD) return false;
    const iv = Math.max(1, rec.interval || 1);
    const maxDays = rec.freq === "yearly" ? rec.count * iv * 366 + 366
      : (rec.freq === "monthly" ? rec.count * iv * 32 + 62
        : (rec.freq === "weekly" ? rec.count * iv * 7 + 14 : rec.count * iv + 7));
    const horizonISO = Cal.date.toISODate(Cal.date.addDays(startD, Math.min(maxDays, 36500)));
    if (horizonISO < nextDay) return false;
    const occs = expandEventInRange(ev, nextDay, horizonISO);
    return occs.length > 0;
  }

  function computePurgePlan(cutoffISO, opts) {
    if (!isValidISODate(cutoffISO)) return null;
    const o = opts && typeof opts === "object" ? opts : {};
    const includeEvents = o.includeEvents !== false;
    const includeLogs = o.includeLogs !== false;
    const includeCountdowns = o.includeCountdowns !== false;
    const includeCompletedTasks = o.includeCompletedTasks === true;

    const removedEventIds = {};
    let removedEvents = 0;
    let trimmedExdates = 0;
    const nextEvents = [];

    for (let i = 0; i < state.events.length; i++) {
      const ev = state.events[i];
      if (!includeEvents) {
        nextEvents.push(JSON.parse(JSON.stringify(ev)));
        continue;
      }
      if (!ev.recurrence) {
        const endIso = ev.endDate || ev.date;
        if (endIso <= cutoffISO) {
          removedEvents++;
          removedEventIds[ev.id] = true;
          continue;
        }
        nextEvents.push(JSON.parse(JSON.stringify(ev)));
      } else {
        if (!hasFutureOccurrenceAfter(ev, cutoffISO)) {
          removedEvents++;
          removedEventIds[ev.id] = true;
          continue;
        }
        const copy = JSON.parse(JSON.stringify(ev));
        if (Array.isArray(copy.recurrence.exdates) && copy.recurrence.exdates.length > 0) {
          const beforeLen = copy.recurrence.exdates.length;
          const kept = copy.recurrence.exdates.filter(function (d) { return d > cutoffISO; });
          const removed = beforeLen - kept.length;
          if (removed > 0) {
            trimmedExdates += removed;
            if (kept.length > 0) copy.recurrence.exdates = kept;
            else delete copy.recurrence.exdates;
            copy.updatedAt = Date.now();
          }
        }
        nextEvents.push(copy);
      }
    }

    let removedHabitDays = 0;
    const nextHabitLogs = {};
    const curLogs = state.settings.habitLogs || {};
    Object.keys(curLogs).forEach(function (iso) {
      if (includeLogs && iso <= cutoffISO) {
        removedHabitDays++;
      } else {
        nextHabitLogs[iso] = Array.isArray(curLogs[iso]) ? curLogs[iso].slice() : [];
      }
    });

    let removedFocusDays = 0;
    const nextFocus = {};
    const curFocus = state.settings.focusMinutesByDate || {};
    Object.keys(curFocus).forEach(function (iso) {
      if (includeLogs && iso <= cutoffISO) {
        removedFocusDays++;
      } else {
        nextFocus[iso] = curFocus[iso];
      }
    });

    let removedCountdowns = 0;
    const nextCountdowns = [];
    const curCds = state.settings.countdowns || [];
    for (let i = 0; i < curCds.length; i++) {
      const cd = curCds[i];
      if (includeCountdowns && cd.targetDate <= cutoffISO) {
        removedCountdowns++;
      } else {
        nextCountdowns.push(Object.assign({}, cd));
      }
    }

    let removedTasks = 0;
    const nextTasks = [];
    const curTasks = state.settings.tasks || [];
    for (let i = 0; i < curTasks.length; i++) {
      const t = Object.assign({}, curTasks[i]);
      if (includeCompletedTasks && t.completed === true) {
        removedTasks++;
        continue;
      }
      if (t.scheduledEventId && removedEventIds[t.scheduledEventId]) {
        t.scheduledEventId = null;
      }
      nextTasks.push(t);
    }

    const beforePayload = getSyncPayload();
    const afterPayload = {
      schemaVersion: SCHEMA_VERSION,
      events: nextEvents,
      settings: {
        hiddenCategories: (state.settings.hiddenCategories || []).slice(),
        customCategories: JSON.parse(JSON.stringify(state.settings.customCategories || [])),
        habits: JSON.parse(JSON.stringify(state.settings.habits || [])),
        habitLogs: nextHabitLogs,
        tasks: nextTasks,
        countdowns: nextCountdowns,
        focusMinutesByDate: nextFocus
      }
    };
    const bytesBefore = utf8ByteLength(JSON.stringify(beforePayload));
    const bytesAfter = utf8ByteLength(JSON.stringify(afterPayload));
    const totalRemoved = removedEvents + trimmedExdates + removedHabitDays + removedFocusDays + removedCountdowns + removedTasks;

    return {
      cutoffISO: cutoffISO,
      removedEvents: removedEvents,
      trimmedExdates: trimmedExdates,
      removedHabitDays: removedHabitDays,
      removedFocusDays: removedFocusDays,
      removedCountdowns: removedCountdowns,
      removedTasks: removedTasks,
      totalRemoved: totalRemoved,
      bytesBefore: bytesBefore,
      bytesAfter: bytesAfter,
      bytesSaved: Math.max(0, bytesBefore - bytesAfter),
      nextEvents: nextEvents,
      nextHabitLogs: nextHabitLogs,
      nextFocus: nextFocus,
      nextCountdowns: nextCountdowns,
      nextTasks: nextTasks
    };
  }

  function previewPurgeBefore(cutoffISO, opts) {
    const plan = computePurgePlan(cutoffISO, opts);
    if (!plan) return null;
    return {
      cutoffISO: plan.cutoffISO,
      removedEvents: plan.removedEvents,
      trimmedExdates: plan.trimmedExdates,
      removedHabitDays: plan.removedHabitDays,
      removedFocusDays: plan.removedFocusDays,
      removedCountdowns: plan.removedCountdowns,
      removedTasks: plan.removedTasks,
      totalRemoved: plan.totalRemoved,
      bytesBefore: plan.bytesBefore,
      bytesAfter: plan.bytesAfter,
      bytesSaved: plan.bytesSaved
    };
  }

  function purgeBefore(cutoffISO, opts) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    const plan = computePurgePlan(cutoffISO, opts);
    if (!plan) return null;
    if (plan.totalRemoved === 0) {
      return {
        cutoffISO: plan.cutoffISO,
        removedEvents: 0,
        trimmedExdates: 0,
        removedHabitDays: 0,
        removedFocusDays: 0,
        removedCountdowns: 0,
        removedTasks: 0,
        totalRemoved: 0,
        bytesBefore: plan.bytesBefore,
        bytesAfter: plan.bytesAfter,
        bytesSaved: 0,
        backupKey: null
      };
    }
    const backupKey = backupState();
    const snap = snapshotState();
    state.events = plan.nextEvents;
    state.settings.habitLogs = plan.nextHabitLogs;
    state.settings.focusMinutesByDate = plan.nextFocus;
    state.settings.countdowns = plan.nextCountdowns;
    state.settings.tasks = plan.nextTasks;
    if (!save()) { restoreState(snap); return null; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return {
      cutoffISO: plan.cutoffISO,
      removedEvents: plan.removedEvents,
      trimmedExdates: plan.trimmedExdates,
      removedHabitDays: plan.removedHabitDays,
      removedFocusDays: plan.removedFocusDays,
      removedCountdowns: plan.removedCountdowns,
      removedTasks: plan.removedTasks,
      totalRemoved: plan.totalRemoved,
      bytesBefore: plan.bytesBefore,
      bytesAfter: plan.bytesAfter,
      bytesSaved: plan.bytesSaved,
      backupKey: backupKey
    };
  }

  function readSyncMeta() {
    const out = { uid: null, lastRemoteMs: 0, dirty: false, pristineSeed: false };
    try {
      const raw = localStorage.getItem(SYNC_META_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === "object") {
          if (typeof p.uid === "string" && p.uid) out.uid = p.uid;
          if (typeof p.lastRemoteMs === "number" && isFinite(p.lastRemoteMs)) out.lastRemoteMs = p.lastRemoteMs;
          out.dirty = p.dirty === true;
          out.pristineSeed = p.pristineSeed === true;
        }
      }
    } catch (e) {}
    return out;
  }
  function getSyncMeta() { return readSyncMeta(); }
  function setSyncMeta(partial) {
    const next = Object.assign(readSyncMeta(), partial || {});
    const clean = { uid: next.uid ? String(next.uid) : null, lastRemoteMs: (typeof next.lastRemoteMs === "number" && isFinite(next.lastRemoteMs)) ? next.lastRemoteMs : 0, dirty: !!next.dirty, pristineSeed: !!next.pristineSeed };
    try { localStorage.setItem(SYNC_META_KEY, JSON.stringify(clean)); return true; } catch (e) { return false; }
  }
  function isPristineSeed() { return pristineSeed; }

  // Kiểm tra + chuẩn hóa danh sách sự kiện từ nguồn ngoài (cùng quy tắc importEvents: cắt title/description, bù trường thiếu, validateEvent, khử trùng id).
  function sanitizeRecords(records) {
    const byId = {};
    const order = [];
    let skipped = 0, duplicates = 0;
    records.forEach(function (r) {
      if (!r || typeof r !== "object") { skipped++; return; }
      let copy;
      try { copy = JSON.parse(JSON.stringify(r)); } catch (e) { skipped++; return; }
      if (typeof copy.title === "string" && copy.title.length > 120) copy.title = copy.title.slice(0, 120);
      if (typeof copy.description === "string" && copy.description.length > 2000) copy.description = copy.description.slice(0, 2000);
      if (typeof copy.description !== "string") copy.description = "";
      if (typeof copy.createdAt !== "number") copy.createdAt = Date.now();
      if (typeof copy.updatedAt !== "number") copy.updatedAt = Date.now();
      if (copy.taskId === null || copy.taskId === "") delete copy.taskId;
      if (!validateEvent(copy)) { skipped++; return; }
      if (byId[copy.id]) { duplicates++; if (copy.updatedAt >= byId[copy.id].updatedAt) byId[copy.id] = copy; }
      else { byId[copy.id] = copy; order.push(copy.id); }
    });
    return { events: order.map(function (id) { return byId[id]; }), skipped: skipped, duplicates: duplicates };
  }
  function cleanHidden(arr) {
    return arr.filter(function (id) { return typeof id === "string" && getCategories().some(function (c) { return c.id === id; }); });
  }

  // Dữ liệu được phép đẩy lên đám mây: CHỈ events hợp lệ + 7 khóa settings đồng bộ.
  // Không bao giờ gồm cài đặt AI (calendar.v1.ai), sidebarCollapsed, view, theme, hourHeight, showLunar, soundSfx, seasonMode, pixelScene, pixelCustomBgId.
  function getSyncPayload() {
    return cloneDeep(buildSyncPayloadShallow());
  }

  // Áp dụng trạng thái từ đám mây: chuẩn hóa customCategories trước khi validate sự kiện, giữ tương thích ngược nếu bản cũ thiếu trường Life OS.
  function applyRemoteState(remote) {
    if (readOnly) return { applied: false, reason: "readonly" };
    if (!remote || typeof remote !== "object" || !Array.isArray(remote.events)) return { applied: false, reason: "invalid" };
    if (remote.schemaVersion !== undefined) {
      if (!Number.isInteger(remote.schemaVersion) || remote.schemaVersion < 1) return { applied: false, reason: "invalid" };
      if (remote.schemaVersion > SCHEMA_VERSION) return { applied: false, reason: "too_new" };
    }
    const snap = snapshotState();
    const rs = (remote.settings && typeof remote.settings === "object") ? remote.settings : {};
    if (rs.customCategories !== undefined) {
      state.settings.customCategories = normalizeCustomCategories(rs.customCategories);
      cachedCustomCatRef = null;
    }
    const clean = sanitizeRecords(remote.events);
    if (remote.events.length > 0 && clean.events.length === 0) {
      restoreState(snap);
      return { applied: false, reason: "invalid", skipped: clean.skipped };
    }
    state.events = clean.events;
    if (Array.isArray(rs.hiddenCategories)) state.settings.hiddenCategories = cleanHidden(rs.hiddenCategories);
    if (rs.habits !== undefined) state.settings.habits = normalizeHabits(rs.habits);
    if (rs.habitLogs !== undefined) state.settings.habitLogs = normalizeHabitLogs(rs.habitLogs, state.settings.habits);
    if (rs.tasks !== undefined) state.settings.tasks = normalizeTasks(rs.tasks, getCategories());
    if (rs.countdowns !== undefined) state.settings.countdowns = normalizeCountdowns(rs.countdowns);
    if (rs.focusMinutesByDate !== undefined) state.settings.focusMinutesByDate = normalizeFocusMinutes(rs.focusMinutesByDate);
    if (!save()) { restoreState(snap); return { applied: false, reason: lastReason || "save" }; }
    bumpSyncRevision();
    markUserModified();
    notify("remote");
    return { applied: true, count: clean.events.length, skipped: clean.skipped };
  }

  // Sao lưu trạng thái hiện tại vào cơ chế backup có sẵn (tối đa 3 bản) → trả về key để khôi phục.
  function backupState() { return backupRaw(JSON.stringify(state)); }
  function restoreBackup(key) {
    if (readOnly) return false;
    if (typeof key !== "string" || key.indexOf(BACKUP_PREFIX) !== 0) return false;
    let p;
    try { p = JSON.parse(localStorage.getItem(key)); } catch (e) { return false; }
    if (!p || typeof p !== "object" || !Array.isArray(p.events)) return false;
    const snap = snapshotState();
    const ps = (p.settings && typeof p.settings === "object") ? p.settings : {};
    state.settings.customCategories = normalizeCustomCategories(ps.customCategories);
    cachedCustomCatRef = null;
    const clean = sanitizeRecords(p.events);
    state.events = clean.events;
    state.settings.hiddenCategories = Array.isArray(ps.hiddenCategories) ? cleanHidden(ps.hiddenCategories) : [];
    state.settings.habits = normalizeHabits(ps.habits);
    state.settings.habitLogs = normalizeHabitLogs(ps.habitLogs, state.settings.habits);
    state.settings.tasks = normalizeTasks(ps.tasks, getCategories());
    state.settings.countdowns = normalizeCountdowns(ps.countdowns);
    state.settings.focusMinutesByDate = normalizeFocusMinutes(ps.focusMinutesByDate);
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }

  init();

  Cal.store = {
    CATEGORIES: CATEGORIES,
    getCategories: getCategories,
    addCategory: addCategory,
    deleteCategory: deleteCategory,
    init: init,
    allEvents: allEvents,
    eventsForDate: eventsForDate,
    eventsInRange: eventsInRange,
    expandEventInRange: expandEventInRange,
    getAISettings: getAISettings,
    setAISettings: setAISettings,
    createEvent: createEvent,
    updateEvent: updateEvent,
    deleteEvent: deleteEvent,
    excludeOccurrence: excludeOccurrence,
    unexcludeOccurrence: unexcludeOccurrence,
    restoreEvent: restoreEvent,
    setHiddenCategories: setHiddenCategories,
    setSidebarCollapsed: setSidebarCollapsed,
    setSettings: setSettings,
    getSettings: getSettings,
    getHabits: getHabits,
    getHabitLogs: getHabitLogs,
    addHabit: addHabit,
    updateHabit: updateHabit,
    deleteHabit: deleteHabit,
    toggleHabitLog: toggleHabitLog,
    getTasks: getTasks,
    addTask: addTask,
    updateTask: updateTask,
    deleteTask: deleteTask,
    toggleTaskCompleted: toggleTaskCompleted,
    scheduleTask: scheduleTask,
    toggleEventCompleted: toggleEventCompleted,
    getCountdowns: getCountdowns,
    addCountdown: addCountdown,
    updateCountdown: updateCountdown,
    deleteCountdown: deleteCountdown,
    getFocusMinutesByDate: getFocusMinutesByDate,
    logFocusMinutes: logFocusMinutes,
    subscribe: subscribe,
    exportJSON: exportJSON,
    importEvents: importEvents,
    validateEvent: validateEvent,
    migrate: migrate,
    reload: reload,
    applyRemoteState: applyRemoteState,
    getSyncPayload: getSyncPayload,
    getSyncPayloadSize: getSyncPayloadSize,
    getStorageMeterStatus: getStorageMeterStatus,
    previewPurgeBefore: previewPurgeBefore,
    purgeBefore: purgeBefore,
    getSyncMeta: getSyncMeta,
    setSyncMeta: setSyncMeta,
    isPristineSeed: isPristineSeed,
    backupState: backupState,
    restoreBackup: restoreBackup,
    getState: function () { return state; },
    isReadOnly: function () { return readOnly; },
    saveError: function () { return saveError; },
    lastSaveReason: lastSaveReason,
    getBanner: function () { return banner; }
  };
})();
