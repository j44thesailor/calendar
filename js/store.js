(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const STORAGE_KEY = "calendar.v1";
  const PREFS_STORAGE_KEY = "calendar.v1.prefs";
  const SCHEMA_VERSION = 1;
  const MAX_READ_SCHEMA_VERSION = 2;
  const SIDEBAR_MIN_WIDTH = 240;
  const SIDEBAR_DEFAULT_WIDTH = 272;
  const SIDEBAR_MAX_WIDTH = 480;
  const DEVICE_PREF_KEYS = [
    "sidebarCollapsed",
    "sidebarWidth",
    "view",
    "theme",
    "hourHeight",
    "showLunar",
    "soundSfx",
    "seasonMode",
    "pixelScene",
    "pixelCustomBgId",
    "rolloverDismissedDate"
  ];

  const CATEGORIES = [
    { id: "work", name: "Công việc", color: "#6ea8ff" },
    { id: "personal", name: "Cá nhân", color: "#5fe3a1" },
    { id: "study", name: "Học tập", color: "#ffb86b" }
  ];

  const AI_STORAGE_KEY = "calendar.v1.ai";
  const SYNC_META_KEY = "calendar.v1.sync"; // metadata đồng bộ (uid, lastRemoteMs, dirty, pristineSeed) — KHÔNG chứa dữ liệu lịch
  const SYNC_BASE_KEY = "calendar.v1.sync.base"; // mốc chung của lần đồng bộ gần nhất (chỉ id + updatedAt), dùng để gộp 3 chiều
  const BACKUP_PREFIX = "calendar.v1.backup.";
  let readOnly = false;
  let saveError = false;
  let lastReason = null;
  let banner = null;
  let backupCounter = 0;
  let pristineSeed = false; // true khi dữ liệu chỉ là sự kiện mẫu do app tự tạo và chưa bị chỉnh sửa
  let highestSchemaVersion = SCHEMA_VERSION;
  let batchDepth = 0;
  let batchDirtyData = false;
  let batchDirtyPrefs = false;
  let batchSyncedChanged = false;
  let batchUserModified = false;
  let batchNotifySource = null;
  let batchNeedsNotify = false;
  function backupKey(){return BACKUP_PREFIX + Date.now() + "-" + (++backupCounter);}
  function parseBackupKeyMeta(k) {
    const rest = k.slice(BACKUP_PREFIX.length).split("-");
    const ts = Number(rest[0]);
    const seq = rest.length > 1 ? Number(rest[1]) : 0;
    return { ts: (isFinite(ts) && ts > 0) ? ts : 0, seq: isFinite(seq) ? seq : 0 };
  }
  // Khóa các bản sao lưu, cũ nhất trước (so theo số: "…-10" phải đứng sau "…-9").
  function listBackupKeys() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(BACKUP_PREFIX) === 0) keys.push(k);
    }
    return keys.sort(function (a, b) {
      const x = parseBackupKeyMeta(a), y = parseBackupKeyMeta(b);
      return (x.ts - y.ts) || (x.seq - y.seq) || (a < b ? -1 : 1);
    });
  }
  function putBack(evicted) {
    evicted.forEach(function (row) { try { localStorage.setItem(row[0], row[1]); } catch (e) {} });
  }
  // Ghi bản sao lưu mới, giữ tối đa 3 bản. Hết chỗ thì bỏ dần bản cũ nhất cho tới khi vừa; vẫn không vừa thì trả lại hết và trả null.
  // evicted: các bản cũ đã nhường chỗ, để discardBackup() trả lại nếu thao tác sau đó hỏng.
  function takeBackup(raw) {
    const evicted = [];
    const evict = function (k) { evicted.push([k, localStorage.getItem(k)]); localStorage.removeItem(k); };
    try {
      const key = backupKey();
      const old = listBackupKeys();
      const write = function () { try { localStorage.setItem(key, raw); return true; } catch (e) { if (e && e.name === "QuotaExceededError") return false; throw e; } };
      let done = write();
      // Ghi đè bản cũ bằng chính nó mà cũng hỏng thì bộ nhớ không nhận gì nữa: xóa đi sẽ không trả lại được.
      if (!done && old.length > 0) localStorage.setItem(old[0], localStorage.getItem(old[0]));
      while (!done && old.length > 0) { evict(old.shift()); done = write(); }
      if (!done) { putBack(evicted); return null; }
      while (old.length > 2) evict(old.shift());
      return { key: key, evicted: evicted };
    } catch (e) { putBack(evicted); return null; }
  }
  function discardBackup(b) {
    if (!b) return;
    try { localStorage.removeItem(b.key); } catch (e) {}
    putBack(b.evicted);
  }
  function backupRaw(raw) { const b = takeBackup(raw); return b ? b.key : null; }
  const VALID_VIEWS = ["month", "week", "3day", "day", "agenda", "analytics"];
  const VALID_SEASONS = ["auto", "spring", "summer", "autumn", "winter"];
  const VALID_PIXEL_SCENES = ["lakeside", "lighthouse", "rain", "island", "temple", "teahouse", "custom"];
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
  // Thời điểm quá hiện tại 24 giờ (đồng hồ máy khác sai, file sửa tay) bị kẹp về hiện tại, nếu không bản đó thắng mọi lần gộp.
  // Nhớ kết quả theo giá trị gốc: nhận lại cùng một bản đám mây phải ra cùng một số, không thì lần nào cũng thành "có thay đổi".
  const FUTURE_LIMIT_MS = 24 * 60 * 60 * 1000;
  const clampedStamps = new Map();
  function clampStamp(v) {
    const now = Date.now();
    if (v <= now + FUTURE_LIMIT_MS) return v;
    if (!clampedStamps.has(v)) clampedStamps.set(v, now);
    return clampedStamps.get(v);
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
      const createdAt = (typeof h.createdAt === "number" && isFinite(h.createdAt)) ? clampStamp(h.createdAt) : now;
      const updatedAt = (typeof h.updatedAt === "number" && isFinite(h.updatedAt)) ? clampStamp(h.updatedAt) : now;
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
      const createdAt = (typeof t.createdAt === "number" && isFinite(t.createdAt)) ? clampStamp(t.createdAt) : now;
      const updatedAt = (typeof t.updatedAt === "number" && isFinite(t.updatedAt)) ? clampStamp(t.updatedAt) : now;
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
  function normalizeCountdownGroup(raw) {
    if (typeof raw !== "string") return "";
    return raw.replace(/\s+/g, " ").trim().slice(0, 32);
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
      const group = normalizeCountdownGroup(c.group);
      const repeatYearly = c.repeatYearly === true;
      const createdAt = (typeof c.createdAt === "number" && isFinite(c.createdAt)) ? clampStamp(c.createdAt) : now;
      const updatedAt = (typeof c.updatedAt === "number" && isFinite(c.updatedAt)) ? clampStamp(c.updatedAt) : now;
      const item = { id: id, title: title, targetDate: c.targetDate, color: color, createdAt: createdAt, updatedAt: updatedAt };
      if (group) item.group = group;
      if (repeatYearly) item.repeatYearly = true;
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
    const sidebarWidth = (typeof s.sidebarWidth === "number" && isFinite(s.sidebarWidth))
      ? Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(s.sidebarWidth)))
      : SIDEBAR_DEFAULT_WIDTH;
    return {
      hiddenCategories: Array.isArray(s.hiddenCategories) ? s.hiddenCategories.filter(function (x) { return typeof x === "string"; }) : [],
      customCategories: customCategories,
      habits: habits,
      habitLogs: habitLogs,
      tasks: tasks,
      countdowns: countdowns,
      focusMinutesByDate: focusMinutesByDate,
      sidebarCollapsed: typeof s.sidebarCollapsed === "boolean" ? s.sidebarCollapsed : false,
      sidebarWidth: sidebarWidth,
      view: VALID_VIEWS.indexOf(s.view) !== -1 ? s.view : "month",
      theme: (s.theme === "light" || s.theme === "dark") ? s.theme : "dark",
      hourHeight: hourHeight,
      showLunar: typeof s.showLunar === "boolean" ? s.showLunar : true,
      soundSfx: typeof s.soundSfx === "boolean" ? s.soundSfx : true,
      seasonMode: VALID_SEASONS.indexOf(s.seasonMode) !== -1 ? s.seasonMode : "auto",
      pixelScene: VALID_PIXEL_SCENES.indexOf(s.pixelScene) !== -1 ? s.pixelScene : "lakeside",
      pixelCustomBgId: (typeof s.pixelCustomBgId === "string" && s.pixelCustomBgId.trim()) ? s.pixelCustomBgId.trim().slice(0, 80) : null,
      rolloverDismissedDate: isValidISODate(s.rolloverDismissedDate) ? s.rolloverDismissedDate : null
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
    cachedCatIdMap = catIdMap(custom);
  }
  function catIdMap(custom) {
    const map = Object.create(null);
    CATEGORIES.concat(custom || []).forEach(function (c) { map[c.id] = true; });
    return map;
  }
  function getCategories() {
    rebuildCatCache();
    return cachedCatList.slice();
  }
  function hasCategoryId(id) {
    rebuildCatCache();
    return Boolean(typeof id === "string" && cachedCatIdMap[id]);
  }

  // ===== Phân loại bản ghi sự kiện từ nguồn ngoài =====
  // Hợp lệ → state.events. App này chưa hiểu (vd recurrence.freq của bản mới hơn, danh mục chưa biết) → state.unknownEvents:
  // cất NGUYÊN BẢN, không hiển thị, nhưng vẫn đồng bộ, sao lưu và xuất file. Còn lại là rác, bỏ.
  const EXTRA_MAX_BYTES = 1024;
  const EVENT_KEYS = nameSet(["id", "title", "date", "endDate", "start", "end", "allDay", "pointInTime", "categoryId", "description", "recurrence", "taskId", "completed", "reminderMin", "createdAt", "updatedAt"]);
  const RECURRENCE_KEYS = nameSet(["freq", "interval", "count", "until", "byWeekdays", "exdates", "calendar", "doneDates"]);
  const FORBIDDEN_KEY = /^$|^__[^]*__$/; // Firestore từ chối tên khóa rỗng và dạng __x__
  function nameSet(names) {
    const map = Object.create(null);
    names.forEach(function (n) { map[n] = true; });
    return map;
  }
  function dedupeSortedISOs(arr) {
    const seen = Object.create(null);
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const s = arr[i];
      if (typeof s === "string" && !seen[s]) {
        seen[s] = true;
        out.push(s);
      }
    }
    out.sort();
    return out;
  }
  function normalizeRecurrenceDoneDates(r) {
    if (!r || typeof r !== "object" || !Array.isArray(r.doneDates)) return;
    for (let i = 0; i < r.doneDates.length; i++) {
      if (!isValidISODate(r.doneDates[i])) return;
    }
    r.doneDates = dedupeSortedISOs(r.doneDates);
  }
  // Khóa lạ trên sự kiện hợp lệ chỉ nhận giá trị đơn, tổng cộng tối đa 1 KB; khóa nào vượt thì bỏ khóa đó.
  // allowNested (chỉ importEvents): nhận cả object Firestore lưu được, vẫn trong 1 KB.
  function cleanExtras(ev, allowNested) {
    let room = EXTRA_MAX_BYTES;
    const sweep = function (obj, known) {
      Object.keys(obj).forEach(function (k) {
        if (known[k]) return;
        const v = obj[k];
        const allowed = (v === null || typeof v !== "object" || (allowNested && firestoreSafe(v, false, 1))) && !FORBIDDEN_KEY.test(k);
        const size = allowed ? utf8ByteLength(JSON.stringify(k) + JSON.stringify(v)) : Infinity;
        if (size > room) delete obj[k];
        else room -= size;
      });
    };
    sweep(ev, EVENT_KEYS);
    if (ev.allDay !== undefined && typeof ev.allDay !== "boolean") delete ev.allDay;
    if (ev.pointInTime !== undefined && typeof ev.pointInTime !== "boolean") delete ev.pointInTime;
    if (ev.recurrence && typeof ev.recurrence === "object" && !Array.isArray(ev.recurrence)) sweep(ev.recurrence, RECURRENCE_KEYS);
  }
  // Bản sao đã cắt độ dài, bù trường thiếu, kẹp thời điểm, bỏ khóa lạ quá cỡ. Chưa kiểm tra hợp lệ.
  function normalizeRecord(r, allowNested) {
    const copy = JSON.parse(JSON.stringify(r));
    if (typeof copy.title === "string" && copy.title.length > 120) copy.title = copy.title.slice(0, 120);
    if (typeof copy.description !== "string") copy.description = "";
    if (copy.description.length > 2000) copy.description = copy.description.slice(0, 2000);
    ["createdAt", "updatedAt"].forEach(function (k) { copy[k] = typeof copy[k] === "number" ? clampStamp(copy[k]) : Date.now(); });
    if (copy.taskId === null || copy.taskId === "") delete copy.taskId;
    normalizeRecurrenceDoneDates(copy.recurrence);
    cleanExtras(copy, allowNested);
    return copy;
  }
  function firestoreSafe(v, inArray, depth) {
    if (!v || typeof v !== "object") return true;
    if (depth > 16) return false; // Firestore giới hạn 20 tầng, tính cả tài liệu và danh sách events
    if (Array.isArray(v)) return !inArray && v.every(function (x) { return firestoreSafe(x, true, depth + 1); });
    return Object.keys(v).every(function (k) { return !FORBIDDEN_KEY.test(k) && firestoreSafe(v[k], false, depth + 1); });
  }
  // → { event } | { unknown } | null (rác)
  function classifyRecord(r, catIds, allowNested) {
    if (!r || typeof r !== "object" || Array.isArray(r)) return null;
    try {
      const copy = normalizeRecord(r, allowNested);
      if (validateWith(copy, catIds)) return { event: copy };
      const raw = JSON.parse(JSON.stringify(r));
      const shaped = typeof raw.id === "string" && raw.id !== "" && typeof raw.title === "string" && raw.title.trim() !== "";
      return shaped && firestoreSafe(raw, false, 0) ? { unknown: raw } : null;
    } catch (e) { return null; }
  }
  function recordStamp(r) { return (typeof r.updatedAt === "number" && isFinite(r.updatedAt)) ? clampStamp(r.updatedAt) : 0; }
  // Mỗi id chỉ được có một bản trong cả hai nhóm: updatedAt mới hơn thắng, bằng nhau thì giữ bản hiển thị được.
  function settleGroups(events, unknown) {
    if (unknown.length === 0) return { events: events, unknown: unknown };
    const best = Object.create(null);
    const order = [];
    unknown.forEach(function (r) {
      if (!best[r.id]) order.push(r.id);
      if (!best[r.id] || recordStamp(r) >= recordStamp(best[r.id])) best[r.id] = r;
    });
    const kept = events.filter(function (e) {
      const u = best[e.id];
      if (!u) return true;
      if (recordStamp(u) > recordStamp(e)) return false;
      delete best[e.id];
      return true;
    });
    return { events: kept, unknown: order.filter(function (id) { return best[id]; }).map(function (id) { return best[id]; }) };
  }
  // Đọc sự kiện từ localStorage. custom = danh mục tùy chỉnh TRONG CHÍNH dữ liệu đó: state lúc này còn rỗng hoặc đã cũ.
  function filterEvents(parsed, custom) {
    const catIds = catIdMap(custom);
    const valid = [], unknown = [];
    let dropped = 0, stashed = 0;
    const sort = function (r) {
      const c = classifyRecord(r, catIds);
      if (!c) dropped++;
      else if (c.event) valid.push(c.event);
      else unknown.push(c.unknown);
      return !!(c && c.unknown);
    };
    (Array.isArray(parsed.events) ? parsed.events : []).forEach(function (e) {
      if (e && typeof e === "object") {
        const copy = Object.assign({}, e);
        if (typeof copy.description !== "string") copy.description = "";
        if (typeof copy.createdAt !== "number") copy.createdAt = Date.now();
        if (typeof copy.updatedAt !== "number") copy.updatedAt = Date.now();
        if (copy.taskId === null || copy.taskId === "") delete copy.taskId;
        if (copy.recurrence && typeof copy.recurrence === "object") {
          copy.recurrence = Object.assign({}, copy.recurrence);
          normalizeRecurrenceDoneDates(copy.recurrence);
        }
        if (validateWith(copy, catIds)) { valid.push(copy); return; }
      }
      if (sort(e)) stashed++;
    });
    (Array.isArray(parsed.unknownEvents) ? parsed.unknownEvents : []).forEach(sort);
    const groups = settleGroups(valid, unknown);
    return { events: groups.events, unknown: groups.unknown, dropped: dropped, stashed: stashed };
  }

function noteSchemaVersion(v) {
  if (Number.isInteger(v) && v >= SCHEMA_VERSION && v <= MAX_READ_SCHEMA_VERSION && v > highestSchemaVersion) {
    highestSchemaVersion = v;
  }
}
function effectiveSchemaVersion() {
  return Math.max(SCHEMA_VERSION, highestSchemaVersion);
}
function makeState(events, settings, unknown, version) {
  const v = (Number.isInteger(version) && version >= SCHEMA_VERSION) ? version : effectiveSchemaVersion();
  return { schemaVersion: v, events: events, settings: normalizeSettings(settings || {}), unknownEvents: unknown || [] };
}
let state = makeState([]);
const subscribers = [];
let syncRevision = 1;
let cachedSyncSizeRev = -1;
let cachedSyncSize = null;
function bumpSyncRevision() {
  if (batchDepth > 0) { batchSyncedChanged = true; return; }
  syncRevision++;
  cachedSyncSize = null;
}
function getSyncRevision() { return syncRevision; }

function readStoredPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw);
    if (!p || typeof p !== "object" || Array.isArray(p)) return {};
    const out = {};
    DEVICE_PREF_KEYS.forEach(function (k) {
      if (p[k] !== undefined) out[k] = p[k];
    });
    return out;
  } catch (e) { return {}; }
}
function extractDevicePrefs(settings) {
  const out = {};
  const s = settings || {};
  DEVICE_PREF_KEYS.forEach(function (k) { out[k] = s[k]; });
  return out;
}
function mergePrefsIntoSettings(rawSettings) {
  const base = (rawSettings && typeof rawSettings === "object" && !Array.isArray(rawSettings))
    ? Object.assign({}, rawSettings)
    : {};
  const prefs = readStoredPrefs();
  Object.keys(prefs).forEach(function (k) { base[k] = prefs[k]; });
  return normalizeSettings(base);
}
function savePrefs() {
  if (batchDepth > 0) { batchDirtyPrefs = true; return true; }
  if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(extractDevicePrefs(state.settings)));
    saveError = false;
    lastReason = null;
    return true;
  } catch (e) {
    saveError = true;
    lastReason = (e && e.name === "QuotaExceededError") ? "quota" : "other";
    return false;
  }
}

function snapshotState(force) {
  if (batchDepth > 0 && !force) return null;
  return { state: cloneDeep(state), highest: highestSchemaVersion };
}
function restoreState(snap) {
  if (!snap) return;
  if (snap.state && typeof snap.highest === "number") {
    state = snap.state;
    highestSchemaVersion = snap.highest;
  } else {
    state = snap;
  }
  cachedCustomCatRef = null;
}
function snapshotSettings(force) {
  if (batchDepth > 0 && !force) return null;
  return cloneDeep(state.settings);
}
function restoreSettings(snap) {
  if (!snap) return;
  state.settings = snap;
  cachedCustomCatRef = null;
}

  function load() {
    // returns object with special flags handled by init/reload
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return { __seed: true };
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      backupRaw(raw); banner = "Dữ liệu cũ bị lỗi, đã sao lưu"; return { __empty: true };
    }
    if (!parsed || typeof parsed !== "object") { backupRaw(raw); banner="Dữ liệu cũ bị lỗi, đã sao lưu"; return { __empty:true }; }
    if (typeof parsed.schemaVersion === "number" && parsed.schemaVersion > MAX_READ_SCHEMA_VERSION) {
      banner = "Dữ liệu từ phiên bản mới hơn, đang ở chế độ chỉ đọc"; readOnly = true;
      const settings = mergePrefsIntoSettings(parsed.settings);
      const filtered = filterEvents(parsed, settings.customCategories);
      return { schemaVersion: parsed.schemaVersion, events: filtered.events, unknownEvents: filtered.unknown, settings: settings, __readonly: true };
    }
    if (typeof parsed.schemaVersion === "number" && parsed.schemaVersion < SCHEMA_VERSION) {
      backupRaw(raw);
      const migrated = migrate(parsed);
      return migrated;
    }
    if (parsed.schemaVersion === undefined) parsed.schemaVersion = SCHEMA_VERSION;
    if (!Number.isInteger(parsed.schemaVersion) || parsed.schemaVersion < SCHEMA_VERSION || parsed.schemaVersion > MAX_READ_SCHEMA_VERSION) {
      backupRaw(raw); banner = "Dữ liệu cũ bị lỗi, đã sao lưu"; return { __empty: true };
    }
    if (!Array.isArray(parsed.events)) { backupRaw(raw); banner="Dữ liệu cũ bị lỗi, đã sao lưu"; return {__empty:true}; }
    noteSchemaVersion(parsed.schemaVersion);
    const settings = mergePrefsIntoSettings(parsed.settings);
    const filtered = filterEvents(parsed, settings.customCategories);
    if (filtered.dropped > 0) { backupRaw(raw); banner = "Đã bỏ " + filtered.dropped + " bản ghi không hợp lệ"; }
    else if (filtered.stashed > 0) banner = filtered.stashed + " sự kiện phiên bản này chưa đọc được: tạm không hiển thị, dữ liệu vẫn được giữ nguyên";
    return { schemaVersion: parsed.schemaVersion, events: filtered.events, unknownEvents: filtered.unknown, settings: settings };
  }

  function save() {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    if (batchDepth > 0) { batchDirtyData = true; saveError = false; lastReason = null; return true; }
    if (state.schemaVersion < highestSchemaVersion) state.schemaVersion = highestSchemaVersion;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); saveError = false; lastReason = null; return true; }
    catch (e) { saveError = true; lastReason = (e && e.name === "QuotaExceededError") ? "quota" : "other"; return false; }
  }

  function lastSaveReason() { return lastReason; }

  function markUserModified() {
    if (batchDepth > 0) { batchUserModified = true; return; }
    if (pristineSeed) { pristineSeed = false; setSyncMeta({ pristineSeed: false }); }
  }

  // source: undefined = thay đổi cục bộ; "pref" = chỉ tùy chọn máy; "remote" = áp dụng từ đám mây (sync KHÔNG được đẩy lại);
  // "storage" = tab khác của cùng trình duyệt đã ghi localStorage.
  function notify(source) {
    if (batchDepth > 0) {
      if (!batchNeedsNotify) {
        batchNeedsNotify = true;
        batchNotifySource = source;
      } else if (batchNotifySource === "pref" && source !== "pref") {
        batchNotifySource = source;
      }
      return;
    }
    subscribers.forEach(function (fn) { try { fn(state, source); } catch (e) {} });
  }

  function batch(fn) {
    if (typeof fn !== "function") return null;
    if (batchDepth > 0) {
      const innerSnap = snapshotState(true);
      const savedFlags = [batchDirtyData, batchDirtyPrefs, batchSyncedChanged, batchUserModified, batchNotifySource, batchNeedsNotify];
      batchDepth++;
      try {
        return fn();
      } catch (err) {
        restoreState(innerSnap);
        batchDirtyData = savedFlags[0];
        batchDirtyPrefs = savedFlags[1];
        batchSyncedChanged = savedFlags[2];
        batchUserModified = savedFlags[3];
        batchNotifySource = savedFlags[4];
        batchNeedsNotify = savedFlags[5];
        throw err;
      } finally {
        batchDepth--;
      }
    }
    const snap = snapshotState(true);
    const prevDirtyData = batchDirtyData;
    const prevDirtyPrefs = batchDirtyPrefs;
    const prevSyncedChanged = batchSyncedChanged;
    const prevUserModified = batchUserModified;
    const prevNotifySource = batchNotifySource;
    const prevNeedsNotify = batchNeedsNotify;
    batchDirtyData = false;
    batchDirtyPrefs = false;
    batchSyncedChanged = false;
    batchUserModified = false;
    batchNotifySource = null;
    batchNeedsNotify = false;
    batchDepth = 1;
    let result;
    try {
      result = fn();
    } catch (err) {
      batchDepth = 0;
      batchDirtyData = prevDirtyData;
      batchDirtyPrefs = prevDirtyPrefs;
      batchSyncedChanged = prevSyncedChanged;
      batchUserModified = prevUserModified;
      batchNotifySource = prevNotifySource;
      batchNeedsNotify = prevNeedsNotify;
      restoreState(snap);
      throw err;
    }
    batchDepth = 0;
    const dirtyData = batchDirtyData;
    const dirtyPrefs = batchDirtyPrefs;
    const syncedChanged = batchSyncedChanged;
    const userModified = batchUserModified;
    const notifySource = batchNotifySource;
    const needsNotify = batchNeedsNotify;
    batchDirtyData = prevDirtyData;
    batchDirtyPrefs = prevDirtyPrefs;
    batchSyncedChanged = prevSyncedChanged;
    batchUserModified = prevUserModified;
    batchNotifySource = prevNotifySource;
    batchNeedsNotify = prevNeedsNotify;

    if (dirtyData) {
      if (!save()) {
        restoreState(snap);
        return null;
      }
      if (dirtyPrefs) savePrefs();
      if (syncedChanged) bumpSyncRevision();
      if (userModified) markUserModified();
      if (needsNotify) notify(notifySource);
    } else if (dirtyPrefs) {
      savePrefs();
      if (needsNotify) notify(notifySource);
    } else if (needsNotify) {
      notify(notifySource);
    }
    return result;
  }

  function init() {
    highestSchemaVersion = SCHEMA_VERSION;
    readOnly = false;
    const loaded = load();
    if (loaded && loaded.__seed) {
      state = makeState([], readStoredPrefs());
      seedSampleEvents(); save();
      pristineSeed = true; setSyncMeta({ pristineSeed: true });
    } else if (loaded && loaded.__empty) {
      state = makeState([], readStoredPrefs());
    } else if (loaded) {
      if (!loaded.__readonly) noteSchemaVersion(loaded.schemaVersion);
      state = makeState(loaded.events || [], loaded.settings, loaded.unknownEvents, loaded.schemaVersion);
      if (loaded.__readonly) readOnly = true;
      pristineSeed = readSyncMeta().pristineSeed;
    } else {
      state = makeState([], readStoredPrefs());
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
      if (!ud || !bd || r.until < baseDate) return false;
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
    if (r.calendar !== undefined) {
      if (r.calendar !== "gregorian" && r.calendar !== "lunar") return false;
    }
    if (r.doneDates !== undefined) {
      if (!Array.isArray(r.doneDates)) return false;
      for (var j = 0; j < r.doneDates.length; j++) {
        if (typeof r.doneDates[j] !== "string" || Cal.date.parseISODate(r.doneDates[j]) === null) return false;
      }
    }
    return true;
  }

  function validateEvent(e) {
    rebuildCatCache();
    return validateWith(e, cachedCatIdMap);
  }
  function validateWith(e, catIds) {
    if (!e || typeof e !== "object") return false;
    if (typeof e.id !== "string" || !e.id) return false;
    if (typeof e.title !== "string") return false;
    const trimmedTitle = e.title.trim();
    if (trimmedTitle.length === 0) return false;
    if (e.title.length > 120) return false;
    const startD = Cal.date.parseISODate(e.date);
    if (!startD) return false;
    const isAllDay = e.allDay === true;
    const isPoint = e.pointInTime === true;
    if (e.pointInTime !== undefined && typeof e.pointInTime !== "boolean") return false;
    let isMultiDay = false;
    if (e.endDate != null && e.endDate !== "") {
      const endD = Cal.date.parseISODate(e.endDate);
      if (!endD || e.endDate < e.date) return false;
      isMultiDay = e.endDate > e.date;
    }
    if (isPoint && (isAllDay || isMultiDay)) return false;
    const startMin = Cal.date.parseTime(e.start);
    const endMin = Cal.date.parseTime(e.end);
    if (startMin === null) return false;
    if (endMin === null) return false;
    if (isPoint) {
      if (endMin !== startMin) return false;
    } else if (!isAllDay && !isMultiDay && endMin <= startMin) {
      return false;
    }
    if (typeof e.categoryId !== "string" || !catIds[e.categoryId]) return false;
    if (typeof e.description !== "string") return false;
    if (e.description.length > 2000) return false;
    if (typeof e.createdAt !== "number") return false;
    if (typeof e.updatedAt !== "number") return false;
    if (e.taskId !== undefined && e.taskId !== null) {
      if (typeof e.taskId !== "string" || e.taskId.trim().length === 0 || e.taskId.length > 64) return false;
    }
    if (e.completed !== undefined && typeof e.completed !== "boolean") return false;
    if (e.reminderMin !== undefined && e.reminderMin !== null) {
      if (!Number.isInteger(e.reminderMin) || e.reminderMin < 0 || e.reminderMin > 10080) return false;
    }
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
    if (Cal.recurrence && typeof Cal.recurrence.expandEventInRange === "function") {
      return Cal.recurrence.expandEventInRange(ev, startISO, endISO);
    }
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
    if (r.calendar === "lunar") return [];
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

  const TITLE_COLLATOR = (typeof Intl !== "undefined" && typeof Intl.Collator === "function") ? new Intl.Collator() : null;

  function eventsInRange(startISO, endISO) {
    const out = [];
    const evs = state.events;
    const rec = Cal.recurrence && typeof Cal.recurrence.expandEventInRange === "function" ? Cal.recurrence.expandEventInRange : null;
    if (rec) {
      for (let j = 0; j < evs.length; j++) {
        const ev = evs[j];
        if (!ev.recurrence && !(ev.endDate && ev.endDate > ev.date)) {
          if (ev.date >= startISO && ev.date <= endISO) out.push(ev);
        } else {
          rec(ev, startISO, endISO, out);
        }
      }
    } else {
      for (let j = 0; j < evs.length; j++) {
        const expanded = expandEventInRange(evs[j], startISO, endISO);
        for (let i = 0; i < expanded.length; i++) { out.push(expanded[i]); }
      }
    }
    out.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.start !== b.start) return a.start < b.start ? -1 : 1;
      if (a.end !== b.end) return a.end < b.end ? -1 : 1;
      if (a.title === b.title) return 0;
      return TITLE_COLLATOR ? TITLE_COLLATOR.compare(a.title, b.title) : (a.title < b.title ? -1 : 1);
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
    if (state.events.concat(state.unknownEvents).some(function (e) { return e.id === ev.id; })) return false;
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
    if (rec && typeof rec === "object") {
      rec = Object.assign({}, rec);
      if (Array.isArray(rec.byWeekdays)) {
        rec.byWeekdays = rec.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; });
      }
      normalizeRecurrenceDoneDates(rec);
    }
    const isAllDay = data.allDay === true;
    const isPoint = data.pointInTime === true && !isAllDay;
    const endDate = (!isPoint && data.endDate && data.endDate !== data.date) ? data.endDate : null;
    const ev = {
      id: (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : "id-" + Math.random().toString(36).slice(2),
      title: String(data.title || "").trim(),
      date: data.date,
      start: isAllDay ? (data.start || "00:00") : data.start,
      end: isAllDay ? (data.end || "23:59") : (isPoint ? data.start : data.end),
      categoryId: data.categoryId,
      description: String(data.description || ""),
      recurrence: rec,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    if (isAllDay) ev.allDay = true;
    if (isPoint) ev.pointInTime = true;
    if (endDate) ev.endDate = endDate;
    if (data.taskId !== undefined && data.taskId !== null && data.taskId !== "") {
      ev.taskId = typeof data.taskId === "string" ? data.taskId.trim() : data.taskId;
    }
    if (data.completed !== undefined) ev.completed = data.completed;
    if (data.reminderMin !== undefined && data.reminderMin !== null) ev.reminderMin = data.reminderMin;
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
      if (data.allDay) { copy.allDay = true; delete copy.pointInTime; }
      else delete copy.allDay;
    }
    if (data.pointInTime !== undefined) {
      if (data.pointInTime) { copy.pointInTime = true; delete copy.allDay; delete copy.endDate; }
      else delete copy.pointInTime;
    }
    if (data.endDate !== undefined) {
      if (!copy.pointInTime && data.endDate && data.endDate !== copy.date) copy.endDate = data.endDate;
      else delete copy.endDate;
    }
    if (data.start !== undefined) copy.start = data.start;
    if (data.end !== undefined) copy.end = data.end;
    if (copy.pointInTime) copy.end = copy.start;
    if (data.categoryId !== undefined) copy.categoryId = data.categoryId;
    if (data.description !== undefined) copy.description = String(data.description);
    if (data.taskId !== undefined) {
      if (data.taskId === null || data.taskId === "") delete copy.taskId;
      else copy.taskId = typeof data.taskId === "string" ? data.taskId.trim() : data.taskId;
    }
    if (data.completed !== undefined) copy.completed = data.completed;
    if (data.reminderMin !== undefined) {
      if (data.reminderMin === null) delete copy.reminderMin;
      else copy.reminderMin = data.reminderMin;
    }
    if (data.recurrence !== undefined) {
      let rec = data.recurrence;
      if (rec && typeof rec === "object") {
        rec = Object.assign({}, rec);
        if (Array.isArray(rec.byWeekdays)) {
          rec.byWeekdays = rec.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; });
        }
        normalizeRecurrenceDoneDates(rec);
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

  // ===== Sửa một phần chuỗi lặp =====
  // Ghi một lần, hỏng thì trả lại nguyên trạng. Mọi hàm mới bên dưới đều chốt thay đổi qua đây.
  function commitOrRollback(snap) {
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }
  // updatedAt mới luôn lớn hơn bản cũ (kể cả sửa trong cùng 1 mili giây hoặc đồng hồ lệch) để sync nhận ra thay đổi.
  function nextStamp(prev) {
    return Math.max(Date.now(), (typeof prev === "number" && isFinite(prev)) ? prev + 1 : 0);
  }
  function shiftISO(iso, days) {
    const d = Cal.date.parseISODate(iso);
    return d ? Cal.date.toISODate(Cal.date.addDays(d, days)) : iso;
  }
  function daysBetweenISO(a, b) {
    const da = Cal.date.parseISODate(a), db = Cal.date.parseISODate(b);
    return da && db ? Cal.date.daysBetween(da, db) : 0;
  }
  function usesWeekdays(r) {
    return !!r && r.freq === "weekly" && Array.isArray(r.byWeekdays) && r.byWeekdays.length > 0;
  }

  // Số buổi chuỗi đã sinh TRƯỚC occDate (tính cả buổi bị loại trừ); -1 nếu occDate không phải buổi thật.
  // Cùng quy tắc với expandEventInRange nhưng tính thẳng, so ngày bằng chuỗi ISO nên không lệch ở vùng đổi giờ lúc nửa đêm.
  function occurrenceIndex(master, occDate) {
    if (Cal.recurrence && typeof Cal.recurrence.occurrenceIndex === "function") {
      return Cal.recurrence.occurrenceIndex(master, occDate);
    }
    const r = master && master.recurrence;
    if (!r || r.calendar === "lunar") return -1;
    const base = Cal.date.parseISODate(master.date);
    const occ = Cal.date.parseISODate(occDate);
    if (!base || !occ || occDate < master.date) return -1;
    if (r.until && occDate > r.until) return -1;
    if (Array.isArray(r.exdates) && r.exdates.indexOf(occDate) !== -1) return -1;
    let index;
    if (usesWeekdays(r)) {
      const weeks = Cal.date.daysBetween(Cal.date.startOfWeek(base), Cal.date.startOfWeek(occ)) / 7;
      if (weeks % r.interval !== 0) return -1;
      const toPos = function (wd) { return wd === 0 ? 6 : wd - 1; };
      const positions = r.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; }).map(toPos);
      const occPos = toPos(occ.getDay()), basePos = toPos(base.getDay());
      if (positions.indexOf(occPos) === -1) return -1;
      const countBefore = function (pos) { return positions.filter(function (p) { return p < pos; }).length; };
      // Tuần đầu có thể thiếu các thứ đứng trước ngày gốc → trừ ra.
      index = (weeks / r.interval) * positions.length + countBefore(occPos) - countBefore(basePos);
    } else if (r.freq === "monthly" || r.freq === "yearly") {
      const years = occ.getFullYear() - base.getFullYear();
      const units = r.freq === "yearly" ? years : years * 12 + (occ.getMonth() - base.getMonth());
      if (units % r.interval !== 0) return -1;
      const expected = r.freq === "yearly" ? Cal.date.addYears(base, units) : Cal.date.addMonths(base, units);
      if (Cal.date.toISODate(expected) !== occDate) return -1;
      index = units / r.interval;
    } else {
      const stepDays = r.freq === "daily" ? r.interval : r.interval * 7;
      const diff = Cal.date.daysBetween(base, occ);
      if (diff % stepDays !== 0) return -1;
      index = diff / stepDays;
    }
    if (Number.isInteger(r.count) && r.count > 0 && index >= r.count) return -1;
    return index;
  }

  // Bản sao của master (kể cả trường lạ) đặt tại occDate rồi áp patch. KHÔNG đụng recurrence, id, createdAt, updatedAt.
  function copyAtOccurrence(master, occDate, patch) {
    const copy = cloneDeep(master);
    const spanDays = master.endDate ? daysBetweenISO(master.date, master.endDate) : 0;
    copy.date = patch.date !== undefined ? patch.date : occDate;
    const endDate = patch.endDate !== undefined ? patch.endDate : (spanDays > 0 ? shiftISO(copy.date, spanDays) : null);
    if (endDate && endDate !== copy.date) copy.endDate = endDate;
    else delete copy.endDate;
    if (patch.allDay !== undefined) {
      if (patch.allDay) { copy.allDay = true; delete copy.pointInTime; }
      else delete copy.allDay;
    }
    if (patch.pointInTime !== undefined) {
      if (patch.pointInTime) { copy.pointInTime = true; delete copy.allDay; delete copy.endDate; }
      else delete copy.pointInTime;
    }
    if (patch.title !== undefined) copy.title = String(patch.title).trim();
    if (patch.start !== undefined) copy.start = patch.start;
    if (patch.end !== undefined) copy.end = patch.end;
    if (copy.pointInTime) copy.end = copy.start;
    if (patch.categoryId !== undefined) copy.categoryId = patch.categoryId;
    if (patch.description !== undefined) copy.description = String(patch.description);
    if (patch.completed !== undefined) copy.completed = patch.completed;
    if (patch.reminderMin !== undefined) {
      if (patch.reminderMin === null) delete copy.reminderMin;
      else copy.reminderMin = patch.reminderMin;
    }
    if (patch.taskId !== undefined) {
      if (patch.taskId === null || patch.taskId === "") delete copy.taskId;
      else copy.taskId = typeof patch.taskId === "string" ? patch.taskId.trim() : patch.taskId;
    }
    return copy;
  }

  // Tách 1 buổi khỏi chuỗi thành sự kiện đơn. Trả về sự kiện mới, hoặc null nếu không có gì thay đổi.
  function detachOccurrence(masterId, occDate, patch) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    const idx = state.events.findIndex(function (e) { return e.id === masterId; });
    if (idx === -1) return null;
    const master = state.events[idx];
    if (occurrenceIndex(master, occDate) === -1) return null;
    const p = (patch && typeof patch === "object") ? patch : {};
    const single = copyAtOccurrence(master, occDate, p);
    if (p.completed === undefined && Array.isArray(master.recurrence.doneDates) && master.recurrence.doneDates.indexOf(occDate) !== -1) {
      single.completed = true;
    }
    const now = Date.now();
    single.id = genId("ev");
    single.recurrence = null;
    single.createdAt = now;
    single.updatedAt = now;
    if (!validateEvent(single)) return null;
    const nextMaster = cloneDeep(master);
    nextMaster.recurrence.exdates = (Array.isArray(nextMaster.recurrence.exdates) ? nextMaster.recurrence.exdates : []).concat(occDate);
    if (Array.isArray(nextMaster.recurrence.doneDates)) {
      nextMaster.recurrence.doneDates = nextMaster.recurrence.doneDates.filter(function (d) { return d !== occDate; });
    }
    nextMaster.updatedAt = nextStamp(master.updatedAt);
    const snap = snapshotState();
    state.events[idx] = nextMaster;
    state.events.push(single);
    return commitOrRollback(snap) ? cloneDeep(single) : null;
  }

  // Quy tắc lặp cho phần sau của chuỗi. generated = số buổi đã sinh trước occDate.
  function recurrenceAfterSplit(master, occDate, newDate, generated, patchRec) {
    if (patchRec === null) return null;
    const old = master.recurrence;
    const rec = cloneDeep(patchRec !== undefined ? patchRec : old);
    if (!rec || typeof rec !== "object") return rec;
    if (Array.isArray(rec.byWeekdays)) rec.byWeekdays = rec.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; });
    // Form gửi lại đúng số buổi cũ nghĩa là người dùng chưa đụng tới → vẫn trừ phần đã qua.
    if (Number.isInteger(old.count) && rec.count === old.count) rec.count = old.count - generated;
    delete rec.exdates;
    if (Array.isArray(old.exdates)) {
      const shift = usesWeekdays(rec) ? 0 : daysBetweenISO(occDate, newDate);
      rec.exdates = old.exdates.filter(function (d) { return d >= occDate; })
        .map(function (d) { return shift ? shiftISO(d, shift) : d; });
    }
    delete rec.doneDates;
    if (Array.isArray(old.doneDates)) {
      const shiftDone = usesWeekdays(rec) ? 0 : daysBetweenISO(occDate, newDate);
      rec.doneDates = dedupeSortedISOs(old.doneDates.filter(function (d) { return d >= occDate; })
        .map(function (d) { return shiftDone ? shiftISO(d, shiftDone) : d; }));
    }
    return rec;
  }

  // "Từ buổi này trở đi". before = chuỗi cũ đã cắt (null nếu occDate là buổi đầu), after = phần sau.
  function splitSeries(masterId, occDate, patch) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    const idx = state.events.findIndex(function (e) { return e.id === masterId; });
    if (idx === -1) return null;
    const master = state.events[idx];
    const generated = occurrenceIndex(master, occDate);
    if (generated === -1) return null;
    const p = (patch && typeof patch === "object") ? patch : {};
    const now = Date.now();
    const after = copyAtOccurrence(master, occDate, p);
    after.recurrence = recurrenceAfterSplit(master, occDate, after.date, generated, p.recurrence);
    let before = null;
    if (generated === 0) {
      after.updatedAt = nextStamp(master.updatedAt); // buổi đầu: sửa thẳng chuỗi gốc, giữ id
    } else {
      after.id = genId("ev");
      after.createdAt = now;
      after.updatedAt = now;
      before = cloneDeep(master);
      before.recurrence.until = shiftISO(occDate, -1);
      delete before.recurrence.count;
      if (Array.isArray(before.recurrence.exdates)) before.recurrence.exdates = before.recurrence.exdates.filter(function (d) { return d < occDate; });
      if (Array.isArray(before.recurrence.doneDates)) before.recurrence.doneDates = before.recurrence.doneDates.filter(function (d) { return d < occDate; });
      before.updatedAt = nextStamp(master.updatedAt);
      if (!validateEvent(before)) return null;
    }
    if (!validateEvent(after)) return null;
    const snap = snapshotState();
    if (before) {
      state.events[idx] = before;
      state.events.push(after);
    } else {
      state.events[idx] = after;
    }
    if (!commitOrRollback(snap)) return null;
    return { before: before ? cloneDeep(before) : null, after: cloneDeep(after) };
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
    state.settings.sidebarCollapsed = !!v;
    savePrefs();
    notify("pref");
  }

  function setSidebarWidth(w) {
    if (typeof w === "number" && isFinite(w)) {
      state.settings.sidebarWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(w)));
      savePrefs();
      notify("pref");
    }
  }

  function sameStringArray(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function applyDevicePrefsPatch(target, partial) {
    let touched = false;
    if (partial.sidebarCollapsed !== undefined) { target.sidebarCollapsed = !!partial.sidebarCollapsed; touched = true; }
    if (partial.sidebarWidth !== undefined) {
      if (typeof partial.sidebarWidth === "number" && isFinite(partial.sidebarWidth)) {
        target.sidebarWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(partial.sidebarWidth)));
      }
      touched = true;
    }
    if (partial.view !== undefined) {
      if (VALID_VIEWS.indexOf(partial.view) !== -1) target.view = partial.view;
      touched = true;
    }
    if (partial.theme !== undefined) {
      if (partial.theme === "dark" || partial.theme === "light") target.theme = partial.theme;
      touched = true;
    }
    if (partial.hourHeight !== undefined) {
      if (typeof partial.hourHeight === "number" && isFinite(partial.hourHeight)) {
        target.hourHeight = Math.max(36, Math.min(84, Math.round(partial.hourHeight)));
      }
      touched = true;
    }
    if (partial.showLunar !== undefined) {
      if (typeof partial.showLunar === "boolean") target.showLunar = partial.showLunar;
      touched = true;
    }
    if (partial.soundSfx !== undefined) {
      if (typeof partial.soundSfx === "boolean") target.soundSfx = partial.soundSfx;
      touched = true;
    }
    if (partial.seasonMode !== undefined) {
      if (VALID_SEASONS.indexOf(partial.seasonMode) !== -1) target.seasonMode = partial.seasonMode;
      touched = true;
    }
    if (partial.pixelScene !== undefined) {
      if (VALID_PIXEL_SCENES.indexOf(partial.pixelScene) !== -1) target.pixelScene = partial.pixelScene;
      touched = true;
    }
    if (partial.pixelCustomBgId !== undefined) {
      target.pixelCustomBgId = (typeof partial.pixelCustomBgId === "string" && partial.pixelCustomBgId.trim()) ? partial.pixelCustomBgId.trim().slice(0, 80) : null;
      touched = true;
    }
    if (partial.rolloverDismissedDate !== undefined) {
      target.rolloverDismissedDate = isValidISODate(partial.rolloverDismissedDate) ? partial.rolloverDismissedDate : null;
      touched = true;
    }
    return touched;
  }

  function setSettings(partial) {
    if (!partial || typeof partial !== "object") partial = {};
    const nextHidden = partial.hiddenCategories !== undefined
      ? (Array.isArray(partial.hiddenCategories) ? partial.hiddenCategories.slice() : state.settings.hiddenCategories)
      : null;
    const hiddenChanged = nextHidden !== null && !sameStringArray(state.settings.hiddenCategories || [], nextHidden);
    const hasUserDataPatch = partial.customCategories !== undefined ||
      partial.habits !== undefined ||
      partial.habitLogs !== undefined ||
      partial.tasks !== undefined ||
      partial.countdowns !== undefined ||
      partial.focusMinutesByDate !== undefined;
    const syncedTouched = hiddenChanged || hasUserDataPatch;

    if (!syncedTouched) {
      applyDevicePrefsPatch(state.settings, partial);
      savePrefs();
      notify("pref");
      return;
    }

    if (readOnly) { saveError = true; lastReason = "readonly"; return; }
    const snap = snapshotSettings();
    let userDataChanged = false;
    if (nextHidden !== null) state.settings.hiddenCategories = nextHidden;
    const prefTouched = applyDevicePrefsPatch(state.settings, partial);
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
    if (prefTouched) savePrefs();
    bumpSyncRevision();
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
    const snap = snapshotState(true);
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
    if (rec && typeof rec === "object") {
      rec = Object.assign({}, rec);
      if (Array.isArray(rec.byWeekdays)) {
        rec.byWeekdays = rec.byWeekdays.filter(function (v, i, a) { return a.indexOf(v) === i; });
      }
      normalizeRecurrenceDoneDates(rec);
    }
    const isAllDay = opts.allDay === true;
    const isPoint = opts.pointInTime === true && !isAllDay;
    const endDate = (!isPoint && opts.endDate && opts.endDate !== opts.date) ? opts.endDate : null;
    const ev = {
      id: genId("ev"),
      title: task.title,
      date: opts.date,
      start: isAllDay ? (opts.start || "00:00") : opts.start,
      end: isAllDay ? (opts.end || "23:59") : (isPoint ? opts.start : opts.end),
      categoryId: categoryId,
      description: typeof opts.description === "string" ? opts.description : "",
      recurrence: rec,
      taskId: task.id,
      completed: !!task.completed,
      createdAt: now,
      updatedAt: now
    };
    if (isAllDay) ev.allDay = true;
    if (isPoint) ev.pointInTime = true;
    if (endDate) ev.endDate = endDate;
    if (opts.reminderMin !== undefined && opts.reminderMin !== null) ev.reminderMin = opts.reminderMin;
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
  function toggleEventCompleted(eventId, occDate) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return null; }
    const ev = state.events.find(function (e) { return e.id === eventId; });
    if (!ev) return null;
    if (ev.recurrence && occDate !== undefined && occDate !== null && occDate !== "") {
      if (!isValidISODate(occDate)) return null;
      const snap = snapshotState();
      const now = nextStamp(ev.updatedAt);
      const cur = Array.isArray(ev.recurrence.doneDates) ? ev.recurrence.doneDates.slice() : [];
      const idx = cur.indexOf(occDate);
      if (idx !== -1) cur.splice(idx, 1);
      else cur.push(occDate);
      ev.recurrence.doneDates = dedupeSortedISOs(cur);
      ev.updatedAt = now;
      if (!save()) { restoreState(snap); return null; }
      bumpSyncRevision();
      markUserModified();
      notify();
      return cloneDeep(ev);
    }
    const snap = snapshotState();
    const now = nextStamp(ev.updatedAt);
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
    const group = normalizeCountdownGroup(data.group);
    const repeatYearly = data.repeatYearly === true;
    const now = Date.now();
    const item = { id: genId("cd"), title: title, targetDate: data.targetDate, color: color, createdAt: now, updatedAt: now };
    if (group) item.group = group;
    if (repeatYearly) item.repeatYearly = true;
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
    if (partial.group !== undefined) {
      const group = normalizeCountdownGroup(partial.group);
      if (group) copy.group = group;
      else delete copy.group;
    }
    if (partial.repeatYearly !== undefined) {
      if (partial.repeatYearly === true) copy.repeatYearly = true;
      else delete copy.repeatYearly;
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
      if (!loaded.__readonly) noteSchemaVersion(loaded.schemaVersion);
      const ver = loaded.__readonly ? loaded.schemaVersion : Math.max(loaded.schemaVersion || SCHEMA_VERSION, highestSchemaVersion);
      state = makeState(loaded.events || [], loaded.settings, loaded.unknownEvents, ver);
      if (loaded.__readonly) readOnly = true;
      else readOnly = false;
    } else if (loaded && loaded.__empty) {
      state = makeState([], readStoredPrefs());
      readOnly = false;
    }
    cachedCustomCatRef = null;
    bumpSyncRevision();
    notify("storage");
  }
  function getSettings() { return state.settings; }

  // Cài đặt AI (API key...) lưu RIÊNG khỏi state: không bị xuất JSON, không bị import ghi đè.
  function defaultAISettings() { return { provider: "gemini", baseUrl: "", model: "", apiKey: "" }; }
  // Mỗi nhà cung cấp giữ key riêng; "custom" tách tiếp theo máy chủ, để key không bao giờ bị gửi sang nơi khác.
  // Không tách được máy chủ thì dùng nguyên chuỗi làm khóa. "\\" coi như "/" và bỏ phần trước "@", giống trình duyệt.
  function originOf(url) {
    const m = /^(https?):\/\/([^\/\\?#]+)/i.exec(url);
    if (!m) return url;
    const scheme = m[1].toLowerCase();
    const host = m[2].slice(m[2].lastIndexOf("@") + 1).toLowerCase().replace(scheme === "https" ? /:443$/ : /:80$/, "");
    return host ? scheme + "://" + host : url;
  }
  function aiKeySlot(provider, baseUrl) {
    const p = String(provider == null ? "" : provider).trim();
    return p === "custom" ? "custom|" + originOf(String(baseUrl == null ? "" : baseUrl).trim()) : p;
  }
  // { provider, baseUrl, model, keys }. Dữ liệu cũ chỉ có một apiKey: key đó thuộc về nhà cung cấp đang lưu.
  function readAIStore() {
    const out = { provider: "gemini", baseUrl: "", model: "", keys: Object.create(null) };
    try {
      const p = JSON.parse(localStorage.getItem(AI_STORAGE_KEY));
      if (!p || typeof p !== "object") return out;
      ["provider", "baseUrl", "model"].forEach(function (k) { if (typeof p[k] === "string") out[k] = p[k]; });
      if (p.keys && typeof p.keys === "object") {
        Object.keys(p.keys).forEach(function (slot) { if (typeof p.keys[slot] === "string") out.keys[slot] = p.keys[slot]; });
      } else if (typeof p.apiKey === "string" && p.apiKey) {
        out.keys[aiKeySlot(out.provider, out.baseUrl)] = p.apiKey;
      }
    } catch (e) {}
    return out;
  }
  function getAIKey(provider, baseUrl) { return readAIStore().keys[aiKeySlot(provider, baseUrl)] || ""; }
  function getAISettings() {
    const p = readAIStore();
    return Object.assign(defaultAISettings(), { provider: p.provider, baseUrl: p.baseUrl, model: p.model, apiKey: p.keys[aiKeySlot(p.provider, p.baseUrl)] || "" });
  }
  function setAISettings(partial) {
    const next = Object.assign(readAIStore(), partial || {});
    const clean = {};
    ["provider", "baseUrl", "model"].forEach(function (k) { clean[k] = String(next[k] == null ? "" : next[k]).trim(); });
    clean.keys = readAIStore().keys;
    const slot = aiKeySlot(clean.provider, clean.baseUrl);
    if (partial && partial.apiKey !== undefined) {
      const key = String(partial.apiKey == null ? "" : partial.apiKey).trim();
      if (key) clean.keys[slot] = key;
      else delete clean.keys[slot];
    }
    clean.apiKey = clean.keys[slot] || ""; // cho tab còn chạy bản app cũ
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

  // Nhập một danh sách sự kiện đơn thuần: bản ghi không hợp lệ thì bỏ (tính vào skipped). File sao lưu đầy đủ thì dùng importBackup().
  function importEvents(records, mode) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return { added: 0, updated: 0, skipped: records ? records.length : 0, duplicatesInFile: 0, saved: false }; }
    if (!Array.isArray(records)) return { added: 0, updated: 0, skipped: 0, duplicatesInFile: 0, saved: false };
    let skipped = 0;
    const at = Object.create(null);
    const deduped = [];
    const catIds = catIdMap(state.settings.customCategories);
    let duplicatesInFile = 0;
    records.forEach(function (r) {
      const c = classifyRecord(r, catIds, true);
      if (!c || !c.event) { skipped++; return; }
      const id = c.event.id;
      if (at[id] === undefined) { at[id] = deduped.length; deduped.push(c.event); }
      else { duplicatesInFile++; deduped[at[id]] = c.event; }
    });
    const snap = snapshotState(true);
    function failImport() { restoreState(snap); return { added: 0, updated: 0, skipped: records.length, duplicatesInFile: 0, saved: false }; }
    const settle = function (list) {
      const groups = settleGroups(list, state.unknownEvents);
      state.events = groups.events;
      state.unknownEvents = groups.unknown;
    };
    if (mode === "replace") {
      settle(deduped.slice());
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
    settle(Object.keys(map).map(function (k) { return map[k]; }));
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
    out.schemaVersion = effectiveSchemaVersion();
    if (!Array.isArray(out.events)) out.events = [];
    out.settings = mergePrefsIntoSettings(out.settings); // danh mục phải có trước khi xét sự kiện
    const filtered = filterEvents(out, out.settings.customCategories);
    out.events = filtered.events;
    out.unknownEvents = filtered.unknown;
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
    for (let i = 0; i < state.unknownEvents.length; i++) events.push(state.unknownEvents[i]);
    return {
      schemaVersion: effectiveSchemaVersion(),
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
    if (rec.calendar === "lunar") return true;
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
      if (includeCountdowns && !cd.repeatYearly && cd.targetDate <= cutoffISO) {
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
      schemaVersion: effectiveSchemaVersion(),
      events: nextEvents.concat(state.unknownEvents),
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
    const backup = takeBackup(JSON.stringify(state));
    if (!backup) { saveError = true; lastReason = "backup"; return null; } // không có đường hoàn tác thì không xóa
    const snap = snapshotState();
    state.events = plan.nextEvents;
    state.settings.habitLogs = plan.nextHabitLogs;
    state.settings.focusMinutesByDate = plan.nextFocus;
    state.settings.countdowns = plan.nextCountdowns;
    state.settings.tasks = plan.nextTasks;
    if (!save()) { restoreState(snap); discardBackup(backup); return null; }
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
      backupKey: backup.key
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

  // ===== Mốc chung cho gộp 3 chiều =====
  // Các bảng tra dùng Object.create(null): id lấy từ dữ liệu ngoài, không được dính "__proto__" hay "constructor".
  function cleanMap(obj, pick) {
    const out = Object.create(null);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    Object.keys(obj).forEach(function (k) {
      const v = pick(obj[k], k);
      if (v !== undefined) out[k] = v;
    });
    return out;
  }
  function cleanSyncBase(b) {
    const stamp = function (v) { return (typeof v === "number" && isFinite(v)) ? v : undefined; };
    const strings = function (arr) { return arr.filter(function (x, i) { return typeof x === "string" && arr.indexOf(x) === i; }); };
    const out = {
      uid: (typeof b.uid === "string" && b.uid) ? b.uid : null,
      events: cleanMap(b.events, stamp),
      habits: cleanMap(b.habits, stamp),
      tasks: cleanMap(b.tasks, stamp),
      countdowns: cleanMap(b.countdowns, stamp),
      customCategories: cleanMap(b.customCategories, function (v) { return typeof v === "string" ? v : undefined; }),
      habitLogs: cleanMap(b.habitLogs, function (v, iso) {
        if (!isValidISODate(iso) || !Array.isArray(v)) return undefined;
        const ids = strings(v);
        return ids.length > 0 ? ids : undefined;
      }),
      focusMinutesByDate: cleanMap(b.focusMinutesByDate, function (v, iso) {
        return (isValidISODate(iso) && typeof v === "number" && isFinite(v) && v >= 0) ? v : undefined;
      }),
      hiddenCategories: Array.isArray(b.hiddenCategories) ? strings(b.hiddenCategories) : undefined,
      pending: typeof b.pending === "string" ? b.pending : undefined
    };
    return out;
  }
  function getSyncBase() {
    try {
      const p = JSON.parse(localStorage.getItem(SYNC_BASE_KEY));
      if (!p || typeof p !== "object" || !p.events || typeof p.events !== "object" || Array.isArray(p.events)) return null;
      return cleanSyncBase(p);
    } catch (e) { return null; }
  }
  // Ghi hỏng thì xóa luôn mốc cũ: mốc sai làm gộp nhầm thành "đã xóa", còn không có mốc thì chỉ gộp dư.
  function setSyncBase(base) {
    if (readOnly) return false;
    const clearing = base === null || base === undefined;
    try {
      if (!clearing && typeof base === "object" && !Array.isArray(base)) {
        localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(cleanSyncBase(base)));
        return true;
      }
    } catch (e) {}
    try { localStorage.removeItem(SYNC_BASE_KEY); } catch (e) { return false; }
    return clearing;
  }

  // Kiểm tra + chuẩn hóa danh sách sự kiện từ nguồn ngoài, khử trùng id. skipped chỉ đếm rác.
  // catIds: mặc định là danh mục đang có trong state.
  function sanitizeRecords(records, catIds) {
    const ids = catIds || catIdMap(state.settings.customCategories);
    const byId = Object.create(null);
    const order = [];
    const unknown = [];
    let skipped = 0, duplicates = 0;
    records.forEach(function (r) {
      const c = classifyRecord(r, ids);
      if (!c) { skipped++; return; }
      if (c.unknown) { unknown.push(c.unknown); return; }
      const copy = c.event;
      if (byId[copy.id]) { duplicates++; if (copy.updatedAt >= byId[copy.id].updatedAt) byId[copy.id] = copy; }
      else { byId[copy.id] = copy; order.push(copy.id); }
    });
    const groups = settleGroups(order.map(function (id) { return byId[id]; }), unknown);
    duplicates += order.length - groups.events.length + unknown.length - groups.unknown.length;
    return { events: groups.events, unknown: groups.unknown, skipped: skipped, duplicates: duplicates };
  }
  // Mọi bản ghi sự kiện trong một file xuất hoặc bản sao lưu, kể cả nhóm cất riêng.
  function recordsOf(file) { return Array.isArray(file.unknownEvents) ? file.events.concat(file.unknownEvents) : file.events; }
  function cleanHidden(arr) {
    return arr.filter(function (id) { return typeof id === "string" && getCategories().some(function (c) { return c.id === id; }); });
  }

  // Dữ liệu được phép đẩy lên đám mây: events hợp lệ + bản ghi cất riêng (nguyên vẹn) + 7 khóa settings đồng bộ.
  // Không bao giờ gồm cài đặt AI (calendar.v1.ai), sidebarCollapsed, sidebarWidth, view, theme, hourHeight, showLunar, soundSfx, seasonMode, pixelScene, pixelCustomBgId.
  function getSyncPayload() {
    return cloneDeep(buildSyncPayloadShallow());
  }

  // Áp dụng trạng thái từ đám mây: chuẩn hóa customCategories trước khi validate sự kiện, giữ tương thích ngược nếu bản cũ thiếu trường Life OS.
  function applyRemoteState(remote) {
    if (readOnly) return { applied: false, reason: "readonly" };
    if (!remote || typeof remote !== "object" || !Array.isArray(remote.events)) return { applied: false, reason: "invalid" };
    if (remote.schemaVersion !== undefined) {
      if (!Number.isInteger(remote.schemaVersion) || remote.schemaVersion < 1) return { applied: false, reason: "invalid" };
      if (remote.schemaVersion > MAX_READ_SCHEMA_VERSION) return { applied: false, reason: "too_new" };
    }
    const snap = snapshotState(true);
    if (Number.isInteger(remote.schemaVersion)) {
      noteSchemaVersion(remote.schemaVersion);
      if (state.schemaVersion < highestSchemaVersion) state.schemaVersion = highestSchemaVersion;
    }
    const rs = (remote.settings && typeof remote.settings === "object") ? remote.settings : {};
    if (rs.customCategories !== undefined) {
      state.settings.customCategories = normalizeCustomCategories(rs.customCategories);
      cachedCustomCatRef = null;
    }
    const clean = sanitizeRecords(remote.events);
    if (remote.events.length > 0 && clean.events.length + clean.unknown.length === 0) {
      restoreState(snap);
      return { applied: false, reason: "invalid", skipped: clean.skipped };
    }
    state.events = clean.events;
    state.unknownEvents = clean.unknown;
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
  function listBackups() {
    const keys = listBackupKeys().reverse();
    const out = [];
    for (let i = 0; i < keys.length && out.length < 3; i++) {
      const k = keys[i];
      let raw;
      try { raw = localStorage.getItem(k); } catch (e) { continue; }
      if (typeof raw !== "string" || !raw) continue;
      let p;
      try { p = JSON.parse(raw); } catch (e) { continue; }
      if (!p || typeof p !== "object" || Array.isArray(p) || !Array.isArray(p.events)) continue;
      const ps = (p.settings && typeof p.settings === "object" && !Array.isArray(p.settings)) ? p.settings : {};
      const meta = parseBackupKeyMeta(k);
      out.push({
        key: k,
        timestamp: meta.ts,
        eventCount: p.events.length,
        habitCount: Array.isArray(ps.habits) ? ps.habits.length : 0,
        taskCount: Array.isArray(ps.tasks) ? ps.tasks.length : 0,
        countdownCount: Array.isArray(ps.countdowns) ? ps.countdowns.length : 0,
        categoryCount: Array.isArray(ps.customCategories) ? ps.customCategories.length : 0,
        sizeBytes: utf8ByteLength(raw)
      });
    }
    return out;
  }
  function maxEntityStamp(events, settings, syncBase) {
    let maxTs = 0;
    const scanList = function (arr) {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const ts = arr[i] && arr[i].updatedAt;
        if (typeof ts === "number" && isFinite(ts) && ts > maxTs) maxTs = ts;
      }
    };
    const scanMap = function (map) {
      if (!map || typeof map !== "object") return;
      Object.keys(map).forEach(function (id) {
        const ts = map[id];
        if (typeof ts === "number" && isFinite(ts) && ts > maxTs) maxTs = ts;
      });
    };
    scanList(events);
    if (settings && typeof settings === "object") {
      scanList(settings.habits);
      scanList(settings.tasks);
      scanList(settings.countdowns);
    }
    if (syncBase && typeof syncBase === "object") {
      scanMap(syncBase.events);
      scanMap(syncBase.habits);
      scanMap(syncBase.tasks);
      scanMap(syncBase.countdowns);
    }
    return maxTs;
  }
  function restoreBackup(key, opts) {
    if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
    if (typeof key !== "string" || key.indexOf(BACKUP_PREFIX) !== 0) return false;
    let p;
    try { p = JSON.parse(localStorage.getItem(key)); } catch (e) { return false; }
    if (!p || typeof p !== "object" || !Array.isArray(p.events)) return false;
    const syncBase = getSyncBase();
    const shouldFreshStamp = Boolean((opts && opts.freshTimestamps) || syncBase !== null || readSyncMeta().uid !== null);
    let maxTs = shouldFreshStamp ? maxEntityStamp(state.events, state.settings, syncBase) : 0;
    const snap = snapshotState();
    if (Number.isInteger(p.schemaVersion) && p.schemaVersion >= SCHEMA_VERSION && p.schemaVersion <= MAX_READ_SCHEMA_VERSION) {
      noteSchemaVersion(p.schemaVersion);
    }
    if (state.schemaVersion < highestSchemaVersion) state.schemaVersion = highestSchemaVersion;
    const ps = (p.settings && typeof p.settings === "object") ? p.settings : {};
    state.settings.customCategories = normalizeCustomCategories(ps.customCategories);
    cachedCustomCatRef = null;
    const clean = sanitizeRecords(recordsOf(p));
    state.events = clean.events;
    state.unknownEvents = clean.unknown;
    state.settings.hiddenCategories = Array.isArray(ps.hiddenCategories) ? cleanHidden(ps.hiddenCategories) : [];
    state.settings.habits = normalizeHabits(ps.habits);
    state.settings.habitLogs = normalizeHabitLogs(ps.habitLogs, state.settings.habits);
    state.settings.tasks = normalizeTasks(ps.tasks, getCategories());
    state.settings.countdowns = normalizeCountdowns(ps.countdowns);
    state.settings.focusMinutesByDate = normalizeFocusMinutes(ps.focusMinutesByDate);
    if (shouldFreshStamp) {
      maxTs = Math.max(maxTs, maxEntityStamp(state.events, state.settings, null));
      const freshTs = Math.max(Date.now(), maxTs + 1);
      [state.events, state.settings.habits, state.settings.tasks, state.settings.countdowns].forEach(function (list) {
        for (let i = 0; i < list.length; i++) list[i].updatedAt = freshTs;
      });
    }
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    markUserModified();
    notify();
    return true;
  }

  // ===== Nhập lại file sao lưu =====
  function indexById(list) {
    const map = Object.create(null);
    list.forEach(function (x, i) { map[x.id] = i; });
    return map;
  }
  // Gộp theo id, giữ thứ tự bản trên máy. fileWins(cur, rec) quyết định khi trùng id. accepted = số bản lấy từ file.
  function mergeFromFile(localList, fileList, fileWins) {
    const list = localList.slice();
    const pos = indexById(list);
    let accepted = 0;
    fileList.forEach(function (rec) {
      if (pos[rec.id] === undefined) { pos[rec.id] = list.length; list.push(rec); accepted++; }
      else if (fileWins(list[pos[rec.id]], rec)) { list[pos[rec.id]] = rec; accepted++; }
    });
    return { list: list, accepted: accepted };
  }

  function readBackupFile(obj) {
    const file = Array.isArray(obj) ? { events: obj } : obj;
    if (!file || typeof file !== "object" || !Array.isArray(file.events)) return { reason: "invalid" };
    if (typeof file.schemaVersion === "number" && file.schemaVersion > MAX_READ_SCHEMA_VERSION) return { reason: "too_new" };
    const schemaVersion = (Number.isInteger(file.schemaVersion) && file.schemaVersion >= SCHEMA_VERSION && file.schemaVersion <= MAX_READ_SCHEMA_VERSION) ? file.schemaVersion : null;
    return { reason: null, file: file, schemaVersion: schemaVersion, settings: (file.settings && typeof file.settings === "object") ? file.settings : {} };
  }
  // Đếm trước khi nhập, không đổi gì. reason: null | "readonly" | "invalid" | "too_new".
  // valid tính cả bản trùng id; unknown = bản ghi sẽ được cất riêng, không hiển thị.
  function previewBackup(obj) {
    const out = { reason: null, total: 0, valid: 0, invalid: 0, duplicates: 0, unknown: 0, categories: 0, habits: 0, tasks: 0, countdowns: 0 };
    const read = readBackupFile(obj);
    out.reason = readOnly ? "readonly" : read.reason;
    if (out.reason) return out;
    const custom = normalizeCustomCategories(read.settings.customCategories);
    const catIds = catIdMap(custom.concat(state.settings.customCategories || []));
    const seen = Object.create(null);
    const records = recordsOf(read.file);
    out.total = records.length;
    records.forEach(function (r) {
      const c = classifyRecord(r, catIds);
      if (!c) { out.invalid++; return; }
      const rec = c.event || c.unknown;
      if (c.event) out.valid++; else out.unknown++;
      if (seen[rec.id]) out.duplicates++;
      seen[rec.id] = true;
    });
    out.categories = custom.length;
    out.habits = normalizeHabits(read.settings.habits).length;
    out.tasks = normalizeTasks(read.settings.tasks).length;
    out.countdowns = normalizeCountdowns(read.settings.countdowns).length;
    return out;
  }

  // obj: nội dung exportJSON(), file cũ { events }, hoặc mảng sự kiện. Trường nào file không có thì giữ bản trên máy.
  // unknown = số bản ghi lấy từ file mà app chưa hiểu, được cất riêng.
  // reason (khi saved = false): "readonly" | "invalid" | "too_new" | "backup" | "quota" | "other".
  function importBackup(obj, opts) {
    const result = { events: 0, unknown: 0, habits: 0, tasks: 0, countdowns: 0, categories: 0, skipped: 0, backupKey: null, saved: false, reason: null };
    const fail = function (reason) {
      return { events: 0, unknown: 0, habits: 0, tasks: 0, countdowns: 0, categories: 0, skipped: 0, backupKey: null, saved: false, reason: reason };
    };
    if (readOnly) { saveError = true; lastReason = "readonly"; return fail("readonly"); }
    const read = readBackupFile(obj);
    if (read.reason) return fail(read.reason);
    const file = read.file, fs = read.settings;
    const replace = !!opts && opts.mode === "replace";
    const isMap = function (v) { return !!v && typeof v === "object" && !Array.isArray(v); };

    const backup = takeBackup(JSON.stringify(state));
    if (backup) result.backupKey = backup.key;
    if (replace && !backup) { saveError = true; lastReason = "quota"; return fail("backup"); }
    const snap = snapshotState(true);
    if (read.schemaVersion) {
      noteSchemaVersion(read.schemaVersion);
      if (state.schemaVersion < highestSchemaVersion) state.schemaVersion = highestSchemaVersion;
    }
    const abort = function (reason) {
      restoreState(snap);
      discardBackup(backup); // dữ liệu không đổi nên bản vừa tạo là thừa; trả lại các bản cũ đã nhường chỗ cho nó
      return fail(reason);
    };
    const s = state.settings;
    const always = function () { return true; };
    const newerOrEqual = function (cur, rec) { return rec.updatedAt >= cur.updatedAt; };
    function take(localList, rawList, cleanList, fileWins) {
      const merged = replace ? { list: cleanList, accepted: cleanList.length } : mergeFromFile(localList, cleanList, fileWins);
      result.skipped += rawList.length - merged.accepted;
      return merged;
    }

    // Danh mục phải vào trước, nếu không sự kiện thuộc danh mục tùy chỉnh sẽ trượt validateEvent.
    if (Array.isArray(fs.customCategories)) {
      const cats = take(s.customCategories || [], fs.customCategories, normalizeCustomCategories(fs.customCategories), always);
      s.customCategories = cats.list;
      result.categories = cats.accepted;
      cachedCustomCatRef = null;
    }
    const records = recordsOf(file);
    const clean = sanitizeRecords(records);
    if (replace && records.length > 0 && clean.events.length + clean.unknown.length === 0) return abort("invalid");
    let groups = { events: clean.events, unknown: clean.unknown };
    if (!replace) {
      const mine = sanitizeRecords(state.unknownEvents); // danh mục vừa nhập có thể làm bản cất riêng trên máy thành hợp lệ
      groups = settleGroups(
        mergeFromFile(state.events.concat(mine.events), clean.events, always).list,
        mergeFromFile(mine.unknown, clean.unknown, function (cur, rec) { return recordStamp(rec) >= recordStamp(cur); }).list
      );
    }
    state.events = groups.events;
    state.unknownEvents = groups.unknown;
    const fromFile = new Set(clean.events.concat(clean.unknown));
    const isFromFile = function (r) { return fromFile.has(r); };
    result.events = groups.events.filter(isFromFile).length;
    result.unknown = groups.unknown.filter(isFromFile).length;
    result.skipped += records.length - result.events - result.unknown;
    if (replace && Array.isArray(fs.hiddenCategories)) {
      s.hiddenCategories = fs.hiddenCategories.filter(function (x) { return typeof x === "string"; });
    }
    if (Array.isArray(fs.habits)) {
      const habits = take(s.habits || [], fs.habits, normalizeHabits(fs.habits), newerOrEqual);
      s.habits = habits.list;
      result.habits = habits.accepted;
    }
    let logs = s.habitLogs || {};
    if (isMap(fs.habitLogs)) {
      if (replace) logs = fs.habitLogs;
      else {
        const union = Object.assign({}, logs);
        Object.keys(fs.habitLogs).forEach(function (iso) {
          if (isValidISODate(iso) && Array.isArray(fs.habitLogs[iso])) union[iso] = (union[iso] || []).concat(fs.habitLogs[iso]);
        });
        logs = union;
      }
    }
    s.habitLogs = normalizeHabitLogs(logs, s.habits); // khử trùng + bỏ nhật ký của thói quen không còn
    if (Array.isArray(fs.tasks)) {
      const tasks = take(s.tasks || [], fs.tasks, normalizeTasks(fs.tasks, getCategories()), newerOrEqual);
      s.tasks = tasks.list;
      result.tasks = tasks.accepted;
    }
    s.tasks = normalizeTasks(s.tasks, getCategories()); // danh mục có thể vừa bị thay
    if (Array.isArray(fs.countdowns)) {
      const countdowns = take(s.countdowns || [], fs.countdowns, normalizeCountdowns(fs.countdowns), newerOrEqual);
      s.countdowns = countdowns.list;
      result.countdowns = countdowns.accepted;
    }
    if (isMap(fs.focusMinutesByDate)) {
      const mins = normalizeFocusMinutes(fs.focusMinutesByDate);
      if (!replace) {
        const cur = s.focusMinutesByDate || {};
        Object.keys(cur).forEach(function (iso) { mins[iso] = Math.max(cur[iso], mins[iso] || 0); });
      }
      s.focusMinutesByDate = mins;
    }
    if (!save()) return abort(lastReason || "other");
    bumpSyncRevision();
    markUserModified();
    notify();
    result.saved = true;
    return result;
  }

  // ===== Hoàn tác theo phần chênh =====
  const UNDO_LISTS = ["customCategories", "events", "unknownEvents", "habits", "tasks", "countdowns"];
  function captureUndoState() {
    const s = state.settings;
    return cloneDeep({
      events: state.events,
      unknownEvents: state.unknownEvents,
      customCategories: s.customCategories || [],
      habits: s.habits || [],
      tasks: s.tasks || [],
      countdowns: s.countdowns || [],
      hiddenCategories: s.hiddenCategories || [],
      habitLogs: s.habitLogs || {},
      focusMinutesByDate: s.focusMinutesByDate || {}
    });
  }
  // Chỉ giữ phần khác nhau, để nút Hoàn tác không ôm hai bản sao của cả lịch.
  function diffUndoState(before, after) {
    const d = { records: {}, hidden: { added: [], removed: [] }, logs: [], focus: [], empty: true };
    UNDO_LISTS.forEach(function (key) {
      const rows = [];
      const a = indexById(after[key]), b = indexById(before[key]);
      before[key].forEach(function (rec, i) {
        const now = a[rec.id] === undefined ? null : after[key][a[rec.id]];
        if (!now || JSON.stringify(now) !== JSON.stringify(rec)) rows.push({ id: rec.id, index: i, before: rec, stamp: now ? now.updatedAt : 0 });
      });
      after[key].forEach(function (rec) { if (b[rec.id] === undefined) rows.push({ id: rec.id, before: null }); });
      d.records[key] = rows;
      if (rows.length > 0) d.empty = false;
    });
    d.hidden.added = after.hiddenCategories.filter(function (x) { return before.hiddenCategories.indexOf(x) === -1; });
    d.hidden.removed = before.hiddenCategories.filter(function (x) { return after.hiddenCategories.indexOf(x) === -1; });
    Object.keys(Object.assign({}, before.habitLogs, after.habitLogs)).forEach(function (iso) {
      const b = before.habitLogs[iso] || [], a = after.habitLogs[iso] || [];
      b.forEach(function (id) { if (a.indexOf(id) === -1) d.logs.push({ iso: iso, id: id, had: true }); });
      a.forEach(function (id) { if (b.indexOf(id) === -1) d.logs.push({ iso: iso, id: id, had: false }); });
    });
    Object.keys(Object.assign({}, before.focusMinutesByDate, after.focusMinutesByDate)).forEach(function (iso) {
      const delta = (after.focusMinutesByDate[iso] || 0) - (before.focusMinutesByDate[iso] || 0);
      if (delta !== 0) d.focus.push({ iso: iso, delta: delta });
    });
    if (d.hidden.added.length || d.hidden.removed.length || d.logs.length || d.focus.length) d.empty = false;
    return d;
  }
  // Bản ghi có trong phần chênh → về bản before; bản ghi được thêm → bỏ; còn lại giữ nguyên.
  function revertRecords(list, rows, stamped) {
    const added = Object.create(null);
    rows.forEach(function (row) { if (!row.before) added[row.id] = true; });
    const out = list.filter(function (x) { return !added[x.id]; });
    rows.forEach(function (row) {
      if (!row.before) return;
      const rec = cloneDeep(row.before);
      const at = out.findIndex(function (x) { return x.id === row.id; });
      if (stamped) rec.updatedAt = Math.max(nextStamp(rec.updatedAt), nextStamp(row.stamp), nextStamp(at === -1 ? 0 : out[at].updatedAt));
      if (at !== -1) out[at] = rec;
      else out.splice(Math.min(row.index, out.length), 0, rec); // trả về đúng chỗ cũ trong danh sách
    });
    return out;
  }
  function applyUndoDiff(d) {
    const s = state.settings;
    s.customCategories = revertRecords(s.customCategories || [], d.records.customCategories, false);
    cachedCustomCatRef = null;
    const groups = settleGroups(
      revertRecords(state.events, d.records.events, true),
      revertRecords(state.unknownEvents, d.records.unknownEvents, false) // cất nguyên bản nên không đóng dấu mới
    );
    state.events = groups.events;
    state.unknownEvents = groups.unknown;
    ["habits", "tasks", "countdowns"].forEach(function (key) { s[key] = revertRecords(s[key] || [], d.records[key], true); });
    // Danh mục có thể đã mất (hoàn tác việc thêm danh mục, hoặc máy khác xóa): đưa về "personal" như deleteCategory.
    state.events.concat(s.tasks).forEach(function (x) {
      if (!hasCategoryId(x.categoryId)) { x.categoryId = "personal"; x.updatedAt = nextStamp(x.updatedAt); }
    });
    s.hiddenCategories = (s.hiddenCategories || []).filter(function (x) { return d.hidden.added.indexOf(x) === -1; });
    d.hidden.removed.forEach(function (x) { if (s.hiddenCategories.indexOf(x) === -1) s.hiddenCategories.push(x); });
    const logs = Object.assign({}, s.habitLogs);
    d.logs.forEach(function (row) {
      const rest = (logs[row.iso] || []).filter(function (id) { return id !== row.id; });
      logs[row.iso] = row.had ? rest.concat(row.id) : rest;
    });
    s.habitLogs = normalizeHabitLogs(logs, s.habits);
    const focus = Object.assign({}, s.focusMinutesByDate);
    d.focus.forEach(function (row) { focus[row.iso] = (focus[row.iso] || 0) - row.delta; });
    s.focusMinutesByDate = normalizeFocusMinutes(focus);
  }
  // Gọi NGAY TRƯỚC một thay đổi đồng bộ (cùng lượt chạy): const undo = undoPoint(); deleteHabit(id); toast({ onAction: undo }).
  function undoPoint() {
    let before = captureUndoState();
    let diff = null;
    let used = false;
    function settle() {
      if (diff) return;
      diff = diffUndoState(before, captureUndoState());
      before = null;
    }
    Promise.resolve().then(settle);
    return function undo() {
      if (readOnly) { saveError = true; lastReason = "readonly"; return false; }
      if (used) return false;
      settle();
      if (diff.empty) return false;
      const snap = snapshotState();
      applyUndoDiff(diff);
      if (!commitOrRollback(snap)) return false; // chưa dùng: còn thử lại được
      used = true;
      return true;
    };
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
    getAIKey: getAIKey,
    getAISettings: getAISettings,
    setAISettings: setAISettings,
    createEvent: createEvent,
    updateEvent: updateEvent,
    deleteEvent: deleteEvent,
    excludeOccurrence: excludeOccurrence,
    unexcludeOccurrence: unexcludeOccurrence,
    restoreEvent: restoreEvent,
    detachOccurrence: detachOccurrence,
    splitSeries: splitSeries,
    setHiddenCategories: setHiddenCategories,
    setSidebarCollapsed: setSidebarCollapsed,
    setSidebarWidth: setSidebarWidth,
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
    importBackup: importBackup,
    previewBackup: previewBackup,
    undoPoint: undoPoint,
    batch: batch,
    validateEvent: validateEvent,
    migrate: migrate,
    reload: reload,
    applyRemoteState: applyRemoteState,
    getSyncPayload: getSyncPayload,
    getSyncRevision: getSyncRevision,
    getSyncPayloadSize: getSyncPayloadSize,
    getStorageMeterStatus: getStorageMeterStatus,
    previewPurgeBefore: previewPurgeBefore,
    purgeBefore: purgeBefore,
    getSyncMeta: getSyncMeta,
    setSyncMeta: setSyncMeta,
    getSyncBase: getSyncBase,
    setSyncBase: setSyncBase,
    isPristineSeed: isPristineSeed,
    backupState: backupState,
    listBackups: listBackups,
    restoreBackup: restoreBackup,
    getState: function () { return state; },
    isReadOnly: function () { return readOnly; },
    saveError: function () { return saveError; },
    lastSaveReason: lastSaveReason,
    getBanner: function () { return banner; }
  };
})();
