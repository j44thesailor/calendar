# Architecture — Sanctuary: Living Pixel Life OS

## Module map and dependency direction
All non-Firebase scripts use an IIFE pattern attaching to `window.Cal = window.Cal || {}`, loaded in exact `index.html` order with `defer` (except `js/sync.js`, loaded as `<script type="module">`):

| Order | File | Global | Allowed Dependencies | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `js/date.js` | `Cal.date` | None | Pure date/time helpers (`parseISODate`, `addDays`, `addMonths`, `addYears`, `startOfWeek`, `yToMinutes`, `snapMinutes`, `toTime`, `daysBetween`). |
| 2 | `js/lunar.js` | `Cal.lunar` | None | Offline Vietnamese Lunar Calendar (Ho Ngoc Duc GMT+7 algorithm): `solarToLunar`, `fromISODate`, `formatShort`, `formatFull`, `getHoliday`. |
| 3 | `js/icons.js` | `Cal.icons` | None | 16×16 crisp pixel SVG icon registry (`viewBox="0 0 16 16"`, integer `<rect>` primitives): `svg`, `renderInto`, `has`, `list`. |
| 4 | `js/recurrence.js` | `Cal.recurrence` | `Cal.date` | Pure DST-safe ISO-string recurrence expansion (`expandEventInRange`, `occurrenceIndex`, `isOccurrence`, `countOccurrencesBefore`, `usesWeekdays`) supporting overnight/multi-day series segments with `occDate` and per-occurrence `doneDates`. |
| 5 | `js/store.js` | `Cal.store` | `Cal.date`, `Cal.recurrence` | Sole `localStorage` access (`calendar.v1`, `calendar.v1.prefs`, `calendar.v1.ai`, `calendar.v1.sync`, `calendar.v1.backup.*`), validation, `batch(fn)`, `getSyncRevision()`, read-ahead `schemaVersion: 2`, Life OS state, sync payload/size meter, date-based cleanup, rollback & read-only guards. |
| 6 | `js/audio.js` | `Cal.audio` | `Cal.store` (optional guard) | Hybrid Web Audio ambient engine (real studio `assets/audio/rain.mp3`, `campfire.mp3`, `brown-noise.wav` with seamless procedural fallback, 3s idle `suspend()`), independent Background Music player (3 CC0 Lo-Fi tracks, YouTube loop with load queue & strict origin, local MP3/MP4 loop), and micro-SFX (`check`, `drop`, `chime`). |
| 7 | `js/pixel-world.js` | `Cal.pixelWorld` | `Cal.date` (optional) | `480×270` Living Pixel Sanctuary Canvas 2D engine with 6 selectable animated worlds (`lakeside`, `lighthouse`, `rain`, `island`, `temple`, `teahouse`), CPU deferred 2D lighting (zero WebGL shader compile), 4-season & day/night helpers, multi-instance scene controllers. |
| 8 | `js/calendar-views.js` | `Cal.views` | `Cal.date`, `Cal.store`, `Cal.lunar` (optional guard), `Cal.icons` (optional guard) | Pure DOM renderers (`renderMonth`, `renderWeek`, `renderDay`, `renderAgenda`, `renderSearchResults`, `renderMiniCal`), `--hh` CSS variable zoom (`getHourHeight`/`setHourHeight`/`applyHourHeight`/`HOUR_HEIGHT`), AI ghost preview (`setAiPreview`/`getAiPreview`), `setHooks({ onSfx })`. |
| 9 | `js/dialog.js` | `Cal.dialog` | None | Shared focus trap for every dialog and popover: `trap(box)` returns `release()`, stacked traps (only the top one is active), `isOpen()`. Callers choose the first focus and handle `Escape`; a popover outside the box must call `trap(popover)` before focusing into it. |
| 10 | `js/pickers.js` | `Cal.pickers` | `Cal.date`, `Cal.dialog`, `Cal.icons` (optional guard) | Custom accessible popovers (`createDatePicker`, `createTimePicker`, `createSelect`). |
| 11 | `js/event-form.js` | `Cal.eventForm` | `Cal.date` | Pure event form patch builder & validators (`buildEventPatch`, `shiftEndTimeOnStartChange`, `scopeDateDefaults`, `describeRecurrence`) handling all 3 recurring scopes, `allDay`, overnight/multi-day spans, and recurrence rules without DOM access. |
| 12 | `js/ics.js` | `Cal.ics` | `Cal.date` | Pure RFC 5545 `.ics` generator & 1-tap download (`buildEventICS`, `downloadEventICS`, `escapeText`, `foldLine`) supporting all-day, multi-day/overnight, `RRULE`, `EXDATE`, and `VALARM` from `reminderMin`. |
| 13 | `js/modal.js` | `Cal.modal` | `Cal.store`, `Cal.date`, `Cal.eventForm`, `Cal.ics` (optional guard), `Cal.toast`, `Cal.dialog`, `Cal.pickers`, `Cal.lunar` (optional guard) | Modal UI (`openNew`, `openView`, `openQuick`, `openImport`, `openShortcuts`, `openAddCategory`, `openStorageCleanup`, `close`, `setHooks`) with focus trap, `.ics` export button, Restore Station & ARIA. |
| 14 | `js/interactions.js` | `Cal.interactions` | `Cal.date`, `Cal.views`, `Cal.store`, `Cal.modal`, `Cal.toast`, `Cal.tasks` (optional guard), `Cal.audio` (optional guard) | Pointer drag create/move/resize, touch long-press, axis-locked horizontal swipe navigation, bottom-sheet swipe-down dismiss (`attachSheetDismiss`), zero-rerender `Ctrl/Cmd + Wheel` `--hh` zoom, and Task-to-Timeblock drag-and-drop. |
| 15 | `js/toast.js` | `Cal.toast` | None | Toast notifications with optional Undo action button. |
| 16 | `js/habits.js` | `Cal.habits` | `Cal.store`, `Cal.date`, `Cal.icons`, `Cal.toast`, `Cal.audio` (optional guard) | Sidebar Habits & Countdowns UI, CRUD modals, `computeStreak`, `formatDaysLeft`. |
| 17 | `js/tasks.js` | `Cal.tasks` | `Cal.store`, `Cal.date`, `Cal.icons`, `Cal.toast`, `Cal.audio` (optional guard) | Sidebar Task Inbox quick-add form, draggable `.task-item` payload (`getActiveDragPayload`/`clearActiveDragPayload`), mobile quick-schedule button. |
| 18 | `js/analytics.js` | `Cal.analytics` | `Cal.store`, `Cal.date`, `Cal.icons` | `view === "analytics"` renderer, `computeYearHeatmapData` (365/366-day pixel grid), `computeCategoryBreakdown`. |
| 19 | `js/focus.js` | `Cal.focus` | `Cal.store`, `Cal.date`, `Cal.dialog`, `Cal.pixelWorld`, `Cal.audio`, `Cal.icons`, `Cal.toast` | Full-screen Zen Focus Mode (`#focus-overlay`), expanded campfire Pixel Sanctuary, `25p`/`50p`/event-linked timer, soundscape mixer, quick notes, and floating audio stop pill when closed while playing. |
| 20 | `js/ai.js` | `Cal.ai` | `Cal.date`, `Cal.store` | AI Time Architect logic (no DOM): prompt context (`buildContext`), OpenAI-compatible `chat()`, multimodal message builder, validation, conflict detection, atomic `applyOps()`. |
| 21 | `js/ai-ui.js` | `Cal.aiUI` | `Cal.ai`, `Cal.store`, `Cal.date`, `Cal.dialog`, `Cal.views` (optional guard), `Cal.toast`, `Cal.icons` | `#ai-dock` chat form, preview/confirm panel, Ghost Preview sync with `Cal.views`, image paste/upload (`<= 4MB`), `vi-VN` speech recognition, API settings modal. |
| 22 | `js/cmdk.js` | `Cal.cmdk` | `Cal.store`, `Cal.date`, `Cal.dialog`, `Cal.icons` | Global `Ctrl+K`/`Cmd+K` Command Palette (`init(hooks)`, `open`, `close`, `toggle`, `isOpen`, `parseQuickDate`). |
| 23 | `js/firebase-config.js` | `Cal.firebaseConfig` | None | Public Firebase web config object. Missing/empty → app runs signed-out without sync UI errors. |
| 24 | `js/sync-core.js` | `Cal.sync` | `Cal.store`, `Cal.toast` (optional) | Pure sync engine (backend-agnostic, testable in Node): `signature`, `merge3`, `buildSyncBase`, `createController`, three-way merge against the last agreed base, offline retry & size checks. |
| 25 | `js/sync-ui.js` | `Cal.syncUI` | `Cal.sync`, `Cal.toast`, `Cal.icons` | Header account button `#btn-account`, menu `#account-menu`, status indicator `#status-sync` with crisp pixel SVG icons. |
| 26 | `js/pwa.js` | `Cal.pwa` | `Cal.toast` (optional guard) | Offline PWA lifecycle: registers `./sw.js`, detects waiting updates and prompts user with a persistent "Tải lại" toast before posting `SKIP_WAITING` and reloading. |
| 27 | `js/reminders.js` | `Cal.reminders` | `Cal.store`, `Cal.date`, `Cal.toast`, `Cal.audio` (optional guard) | Single-timer upcoming event reminders engine (`reminderMin`), sleep/wake grace recovery, `BroadcastChannel` multi-tab dedup & failover, and opt-in `Notification.requestPermission()`. |
| 28 | `js/rollover.js` | `Cal.rollover` | `Cal.store`, `Cal.date`, `Cal.toast` (optional guard), `Cal.icons` (optional guard) | Compact once-per-day banner for unfinished past scheduled tasks ("Dời sang hôm nay" in one `Cal.store.batch()` + `undoPoint()`, "Để lại", "Bỏ", Esc). |
| 29 | `js/mobile-ui.js` | `Cal.mobile` | `Cal.dialog` (optional guard), `Cal.interactions` (optional guard), `Cal.icons` (optional guard), `Cal.sync` (optional guard) | Mobile shell (`<= 768px`): 5-tab Bottom Navigation Bar (`Tháng`, `3 ngày`, `Lịch trình`, `Life OS`, `AI`), FAB (`+`), AI & Life OS Bottom Sheets with focus trap & swipe-down dismiss, friendly offline pill. |
| 30 | `js/app.js` | — | Orchestrates all `Cal.*` modules | UI state (`currentDate`, `selectedDate`, `searchQuery`), theme/season/lunar wiring, keyboard shortcuts, sidebar & navigation handlers, `renderAll()`. |
| 31 | `js/sync.js` | — | Attaches to `Cal.sync` (`<script type="module">`) | Dynamically imports Firebase 12.11.0 (App/Auth/Firestore) from `gstatic` CDN in `try/catch`, builds backend and calls `Cal.sync.attachBackend`. Failure → `Cal.sync.setUnavailable`. |

**Unidirectional dependency rules**:
- Pure engines (`date`, `lunar`, `icons`, `toast`, `dialog`, `firebase-config`) have zero dependencies.
- `store` depends only on `date` and `recurrence`; `recurrence` and `eventForm` depend only on `date`.
- Every module accessing optional siblings (e.g., `Cal.audio`, `Cal.lunar`, `Cal.icons`, `Cal.views`, `Cal.tasks`) guards them (`if (Cal.audio && Cal.audio.playSfx) ...`) so isolated unit tests in Node `vm` remain resilient.
- `app.js` wires modules together via callbacks/hooks (`Cal.cmdk.init(hooks)`, `Cal.aiUI.init(hooks)`, `Cal.habits.init(hooks)`, `Cal.tasks.init(hooks)`) instead of downward imports.

## Data flow
`action (user / AI applyOps / drag-drop) → Cal.store mutation (readOnly & snapshot rollback guard) → save() → notify(source) → subscribers (app renderAll, sync-core dirty check) → pure views/widgets render into DOM`

---

## Data schema & Sync

### `localStorage` Schema (`calendar.v1`, `schemaVersion: 1`)
```js
{
  schemaVersion: 1,
  events: Event[],
  settings: {
    // --- SYNCED FIELDS (included in Cal.store.getSyncPayload().settings) ---
    hiddenCategories: string[],                        // default []
    customCategories: CustomCategory[],                // default []
    habits: Habit[],                                   // default []
    habitLogs: { [isoDate: string]: string[] },        // default {}
    tasks: Task[],                                     // default []
    countdowns: Countdown[],                           // default []
    focusMinutesByDate: { [isoDate: string]: number }, // default {}

    // --- DEVICE-LOCAL FIELDS (NEVER in getSyncPayload()) ---
    sidebarCollapsed: boolean,                         // default false
    sidebarWidth: number,                              // integer 240..480, default 272
    view: "month" | "week" | "3day" | "day" | "agenda" | "analytics", // default "month"
    theme: "dark" | "light",                           // default "dark"
    hourHeight: number,                                // integer 36..84, default 48
    showLunar: boolean,                                // default true
    soundSfx: boolean,                                 // default true
    seasonMode: "auto" | "spring" | "summer" | "autumn" | "winter", // default "auto"
    pixelScene: "lakeside" | "lighthouse" | "rain" | "island" | "temple" | "teahouse" | "custom", // default "lakeside"
    pixelCustomBgId: string | null,                                  // default null (references IndexedDB sanctuary.media.v1)
    rolloverDismissedDate: string | null                             // default null ("YYYY-MM-DD", once-per-day task rollover banner)
  }
}
```
Separate `localStorage` keys (never synced, never included in JSON export):
- `calendar.v1.prefs`: device-local UI preferences (`sidebarCollapsed`, `sidebarWidth`, `view`, `theme`, `hourHeight`, `showLunar`, `soundSfx`, `seasonMode`, `pixelScene`, `pixelCustomBgId`). Pref-only mutations write only `calendar.v1.prefs`, do not bump `syncRevision`, and emit `notify("pref")`.
- `calendar.v1.ai`: `{ provider, baseUrl, model, keys: { [slot]: apiKey }, apiKey }`. One key per provider; `custom` is split further by server (`"custom|" + origin`), so a key is never sent to another host. `getAIKey(provider, baseUrl)` reads a slot; top-level `apiKey` mirrors the current slot for tabs still running an older app.
- `calendar.v1.sync`: `{ uid, lastRemoteMs, dirty, pristineSeed }`
- `calendar.v1.sync.base`: common ancestor of the last sync `{ uid, events|habits|tasks|countdowns: {id: updatedAt}, customCategories, habitLogs, focusMinutesByDate, hiddenCategories?, pending? }`. A failed write deletes it: a missing base only merges too much, a stale one would look like deletions.
- `calendar.v1.backup.<timestamp>-<counter>`: max 3 rolling backups.

### Unknown event records (`state.unknownEvents`)
- An event record with an `id` and a `title` that this version cannot validate (for example a newer `recurrence.freq` or an unknown category) is stored **unmodified** in `calendar.v1` → `unknownEvents`. It never appears in `allEvents()`/`eventsInRange()`, but it is included in `getSyncPayload().events`, backups and JSON export. Records without that minimum shape are dropped and counted as skipped.
- Records are classified again on load, remote apply and import, so one becomes visible once it is valid. Each `id` lives in only one group: newer `updatedAt` wins, tie → the visible one.
- Unknown keys on a valid event: primitive values only, 1 KB in total. Timestamps more than 24 hours ahead are clamped to now.

### Entity Schemas & Validation Limits
- **Event**: `{ id, title (1..120), date ("YYYY-MM-DD"), endDate? ("YYYY-MM-DD" >= date), allDay? (boolean), pointInTime? (boolean, single-day with end === start), start ("HH:mm"), end ("HH:mm"), reminderMin? (integer 0..10080), categoryId, description (0..2000), recurrence, taskId? (string <= 64), completed? (boolean), createdAt, updatedAt }`.
  - `recurrence`: `null` or `{ freq: "daily"|"weekly"|"monthly"|"yearly", interval: 1..365, byWeekdays?: number[] (0..6, deduplicated), until?: string|null, count?: number (1..999), exdates?: string[] }`.
- **CustomCategory**: `{ id, name (1..32), color (/^#[0-9a-fA-F]{6}$/), custom: true }`. Deleting a custom category reassigns referencing events and tasks to `"personal"`.
- **Habit**: `{ id, title (1..60), icon (default "flame"), color (/^#[0-9a-fA-F]{6}$/), createdAt, updatedAt }`. `habitLogs` maps `"YYYY-MM-DD"` → deduplicated `string[]` of valid habit IDs (pruned on `deleteHabit` and normalization).
- **Task**: `{ id, title (1..120), durationMin (integer 15..480, default 60), categoryId, completed (boolean), scheduledEventId (string|null), createdAt, updatedAt }`.
- **Countdown (Sự Kiện)**: `{ id, title (1..60), targetDate ("YYYY-MM-DD"), color (/^#[0-9a-fA-F]{6}$/), group? (string 1..32, default display "Misc"), repeatYearly? (boolean, auto-rolls to next annual occurrence and excluded from purgeBefore), createdAt, updatedAt }`.
- **focusMinutesByDate**: `{ [isoDate]: number }` (integer minutes `0..1440` per day).

### Bidirectional Task ↔ Event Sync (`js/store.js`)
- `scheduleTask(taskId, opts)`: unlinks any prior event pointing to `taskId`, creates a validated event with `taskId` and `completed: !!task.completed`, and sets `task.scheduledEventId = ev.id` in one atomic `snapshotState()` + `save()` transaction.
- `toggleTaskCompleted(taskId)` & `toggleEventCompleted(eventId)`: toggles completion and updates the linked event/task in the same atomic save.
- `deleteTask(id)`: clears `ev.taskId` on linked events without deleting historical events.
- `deleteEvent(id)`: clears `task.scheduledEventId = null` on any linked task in the same atomic save.
- `restoreEvent(ev)`: if `ev.taskId` matches an existing task, restores `task.scheduledEventId = ev.id` atomically.

### Cloud Sync & `firestore.rules` Compatibility (`js/store.js` & `js/sync-core.js`)
- **Firestore contract**: single document per user `users/{uid}/calendar/state` strictly matching `firestore.rules` top-level keys `['events', 'settings', 'schemaVersion', 'updatedAt']` (`events is list`, `settings is map`, `schemaVersion is int && >= 1`, `updatedAt == request.time`).
- **`Cal.store.getSyncPayload()`**: emits `{ schemaVersion, events, settings: { hiddenCategories, customCategories, habits, habitLogs, tasks, countdowns, focusMinutesByDate } }`. Never emits `calendar.v1.ai` or device-local fields (`sidebarCollapsed`, `sidebarWidth`, `view`, `theme`, `hourHeight`, `showLunar`, `soundSfx`, `seasonMode`, `pixelScene`, `pixelCustomBgId`).
- **`Cal.store.applyRemoteState(remote)`**:
  1. Checks `readOnly`, schema validity, and `remote.schemaVersion <= SCHEMA_VERSION`.
  2. Normalizes `remote.settings.customCategories` **before** running `sanitizeRecords(remote.events)` and `cleanHidden(...)` so events referencing remote custom categories pass `validateEvent()`.
  3. Backward-compatible with older clients: if a Life OS field (`customCategories`, `habits`, `habitLogs`, `tasks`, `countdowns`, `focusMinutesByDate`) is `undefined` in `remote.settings`, the local value is preserved; if present (`!== undefined`, including `[]`/`{}`), it is normalized and applied.
  4. Runs under `snapshotState()` / `save()` rollback protection and calls `notify("remote")` (ignored by `sync-core` to prevent echo loops).
- **`Cal.store.restoreBackup(key)`**: restores `events` and all 7 synced `settings` fields cleanly while preserving device-local preferences (`sidebarCollapsed`, `sidebarWidth`, `view`, `theme`, `hourHeight`, `showLunar`, `soundSfx`, `seasonMode`, `pixelScene`, `pixelCustomBgId`).
- **`Cal.sync.signature(payload)`**: canonicalizes `{ events, hidden, customCategories, habits, habitLogs, tasks, countdowns, focusMinutesByDate }`. Changing device-local settings never alters `signature` and never triggers a cloud push.
- **Three-way merge (`merge3(base, local, remote)`, `js/sync-core.js`)**: `base` is the common ancestor stored in `calendar.v1.sync.base`; it replaces tombstones.
  - Records (`events`, `habits`, `tasks`, `countdowns`), merged by raw `id`: in base and missing on one side → deleted if the other side did not change it, kept if it did. Changed on both sides → newer `updatedAt` wins (tie → cloud) and a toast reports the number of conflicts.
  - `focusMinutesByDate`: base + both increments (capped at 1440). `habitLogs`: additions and removals of each side relative to base. A category deleted on one side is kept while a merged event or task still uses it.
  - Without a base (first sign-in with data on both sides) it is a union that infers no deletions; `focusMinutesByDate` takes the larger value. The local state is backed up and the toast offers Undo.
  - Switching to another account never merges: local data is backed up, then replaced; fields missing in the cloud document reset to defaults, so the previous account's data never leaks.
  - `hasLifeOSData(payload)` ensures users with `0` events but non-empty Life OS data are backed up, pushed, and merged properly.
- **Debounced push & limits**: local mutations (`source === undefined`) trigger a 1s debounce, then `backend.transactDoc(uid, mergeFn)` (Firestore `runTransaction`: read → merge → write, never a blind `setDoc`). `mergeFn` may run several times, so it must give the same result for the same input; returning `null` means nothing to write. Offline/network errors keep the change dirty and retry at `5s/15s/60s` and on `online` (`permission-denied` stops retrying); warns at ~800 KB, blocks write above ~950 KB (Firestore 1 MiB limit).
- **Bottom-left Firestore Storage LED, Purge & Restore Station (`#btn-storage-led`, `Cal.store`, `Cal.modal.openStorageCleanup`)**: `#status-bar` sits full-width at the viewport bottom (outside `#app-body`, fading out cleanly in Peek World & Focus Mode) with `#btn-storage-led` anchored at the bottom-left corner. `Cal.store.getSyncPayloadSize()` measures the live UTF-8 byte length of `JSON.stringify(getSyncPayload())` against the `950,000 B` (`928 KB`) safety ceiling and `800,000 B` warning threshold, mapping smoothly via `getStorageMeterStatus()` from green (`hue 142`) → yellow (`hue 52` at 55%) → red (`hue 4..0` with gentle pulse at `>= 800 KB`). Clicking the LED opens `Cal.modal.openStorageCleanup()` with a live meter bar, cutoff date picker, 4 quick presets (`1/3/6/12` months ago), scope toggles, exact byte-savings preview (`previewPurgeBefore`), atomic `purgeBefore()` with `backupState()` snapshot and 15s Undo toast, plus **Trạm khôi phục** (`Cal.store.listBackups()`) showing up to 3 recent rolling backups with one-click sync-safe restore (`restoreBackup(key, { freshTimestamps: true })`, bumping restored `updatedAt` past existing timestamps so three-way sync never re-deletes restored records) and Undo.
- **Offline PWA, Reminders & Rollover (`manifest.webmanifest`, `sw.js`, `assets/icons/`, `js/pwa.js`, `js/reminders.js`, `js/rollover.js`)**:
  - `sw.js` caches the same-origin app shell keyed by `CACHE_VERSION` (synced with `index.html` `?v=`), strictly bypassing non-GET, cross-origin, Firebase, and AI requests; updates wait until the user clicks "Tải lại" in `Cal.pwa`'s toast (`SKIP_WAITING`).
  - `Cal.reminders` schedules strictly 1 `setTimeout` for the nearest upcoming `reminderMin` event, recovers missed reminders after sleep/wake within grace window, deduplicates across tabs via `BroadcastChannel("sanctuary.reminders.v1")`, and only requests `Notification` permission when explicitly triggered by the user.
  - `Cal.rollover` displays a compact once-per-day banner (<= 2 lines, Esc-dismissible) for unfinished past scheduled tasks and moves them to today in one `Cal.store.batch()` + `undoPoint()` transaction.
  - Every destructive action (`deleteEvent`, `deleteCategory`, `deleteHabit`, `deleteCountdown`, `deleteTask`, `purgeBefore`) provides a toast Undo via `Cal.store.undoPoint()`.

---

## Subsystems

### Cozy Pixel-Modern Hybrid (70/30) Design, Full-Screen Frosted Glass & Icons (`js/icons.js`, `css/styles.css`, `js/app.js`, `js/sync-ui.js`)
- Typography: `Inter` (`--font-sans`) for crisp Vietnamese readability paired with tabular `JetBrains Mono` (`--font-mono` / `--font-pixel`) for timers (`MM:SS`), day numbers, `Ctrl+K`, zoom badge, and HUD metadata (never using ambiguous pixel display glyphs).
- Full-screen Frosted Glass: `#pixel-bg-canvas` (`position: fixed; inset: 0; z-index: 0; object-fit: cover; object-position: right bottom; image-rendering: pixelated`) and `#custom-bg-layer` (for user-uploaded images, animated GIFs, or muted looping MP4/WebM wallpapers stored in device-local IndexedDB `sanctuary.media.v1`) render full-viewport backgrounds while `#app-header`, `#sidebar`, calendar grids, `#ai-dock`, `#status-bar`, modals, and Focus HUD float above in translucent frosted glass (`backdrop-filter: blur(...)`). `html` and `body` lock strictly to `100dvh` with `overflow: hidden`, and `.sr-only` pins to `top: 0; left: 0` inside relative containers so zero blank vertical scroll void can occur.
- Peek World (`P` / `#btn-peek-world` "Ngắm cảnh"): toggles `body.peek-world` to smoothly fade out calendar chrome and reveal the full unobstructed background with a single-row frosted floating dock `#pixel-peek-bar` containing the 6 built-in scene pills (`Hồ 4 mùa`, `Hải đăng`, `Trạm mưa`, `Đảo nổi`, `Chùa Nhật`, `Nhà trà`), removable custom wallpaper chips, `+ Thêm nền` uploader (`#btn-peek-add-bg`), and exit button. Sidebar `#sanctuary-card` stays minimal (season & time controls only); scene switching and custom backgrounds live inside Peek World (and `Ctrl+K`).
- Asset cache-busting: `index.html` appends `?v=...` to `css/styles.css` and all `js/*.js` scripts so static hosting (GitHub Pages) never serves mismatched cached CSS/JS.
- Crisp 16×16 SVG icons (`Cal.icons.svg` / `renderInto` / `has` / `list`) use `shape-rendering="crispEdges"` and integer `<rect>` geometry across header, sidebar, views, modals, AI dock, and sync status.
- Themes & Seasons: `data-theme="dark|light"` and `data-season="spring|summer|autumn|winter"` on `<html>`; single-row desktop header (`~49px`) at `>= 1200px`.

### Living Pixel Sanctuary (`js/pixel-world.js`)
- Renders a `480×270` 16:9 virtual canvas (`imageSmoothingEnabled = false`, `image-rendering: pixelated`, ~30fps studio pixel cadence, pure Canvas 2D with zero WebGL shader compile overhead) mounted full-screen on `#pixel-bg-canvas`.
- Exports `VALID_SCENES` (`["lakeside", "lighthouse", "rain", "island", "temple", "teahouse"]`), `SCENES` metadata, and `normalizeSceneId(id)` powering 6 selectable animated worlds (persisted locally via `settings.pixelScene` and switchable from `#sanctuary-scene-bar`, `#peek-scene-bar`, and `Ctrl+K`):
  1. **`lakeside` (Hồ rừng 4 mùa)**: snow-capped range mirrored in an alpine lake; log cabin, birches, campfire, lantern pier and canoe on the right bank. The only `phased` scene: 4 seasons × `dawn|day|dusk|night` (`LK_PHASE`). Winter ice grows in from the shore via `computeIceFrozen`, with aurora at night. Habits: duck family in line (not in winter) + pier lanterns; Focus: bigger fire, sparks, calmer wind.
  2. **`lighthouse` (Hải đăng gió biển)**: rocky headland with keeper's cottage, stairs, jetty and dinghy; sea stacks and hazed islands; two opposed sweeping beams, swell, surf synced to one surge clock, sun/moon glitter. Habits: tower windows light bottom-up + one sailboat each; Focus: slower, stronger beam.
  3. **`rain` (Trạm chờ mưa)**: small Japanese street behind a glass shelter — two skylines, elevated railway with passing train, shops, neon, vending machine — on wet asphalt that mirrors the lit frame; a bus calls every 44s. Hydrangeas in summer; winter turns rain into snow. Habits: one more cat takes shelter each; Focus: lighter rain, hot drink on the bench.
  4. **`island` (Đảo nổi thiên văn)**: bobbing island (layer 1) with domed observatory, lantern tree, rope bridge, crystals and waterfall, over three drifting cloud banks (`pxCloudBank`); ringed planet, Milky Way, aurora. Habits: constellation segments (night) or hot-air balloons (day); Focus: light shaft from the telescope.
  5. **`temple` (Chùa Nhật 4 mùa)**: view from inside a tatami room through open shoji onto a temple garden. Two composed layers — layer 0 outdoors (sky, ridges, far & mid pagodas, hall, wall, trees, five-storey hero pagoda, pond; baked only inside the visible opening `TM.VX0..VX1`) and layer 1 indoors (lintel, shoji, engawa, tatami, table, andon, bronze lantern). `dfLight(..., onlyLayer)` keeps indoor lamps off the garden and vice versa; `L.sh` (optional per-layer key-light occlusion read by `dfBakeLight`) carries eave shadows and the sun/moon patch on the floor. The pond mirrors the already lit frame about one waterline every frame. Four seasons (sakura / deep green + fūrin + fireflies / momiji + harvest moon + susuki & dango / snow), drifting mist, petals or snow, incense smoke, shishi-odoshi on a 9s cycle, shoji branch shadows. `habitDoneCount` lights pagoda storeys bottom-up plus koi (day) or floating lanterns (night); `focusActive` strengthens lamps, lights an incense stick and calms the wind.
  6. **`teahouse` (Nhà trà bên sông)**: riverside two-storey wooden teahouse with overhanging kawadoko tea deck, curved wooden bridge, moored boat, giant seasonal tree canopy, far mountain ridges & old town across a three-plane reflective river. Four seasons (sakura petals / summer shimmer, dragonfly & fireflies / autumn maple leaves & susuki plumes / winter snow caps & snowfall), linear-space deferred shading with quantized pixel light ramps and ray-marched shadows. `habitDoneCount` lights up to 6 hanging lanterns along the deck & bridge (night), blooms 6 foreground/bank flower clusters, adds soaring birds (day) and swimming ducks (at 4+ habits); `focusActive` warms the andon table lantern, increases tea steam, calms wind, and applies a cozy focus grade.
- All 6 scenes run on the deferred engine (the former per-pixel lakeside renderer is gone) and set `seasonal: true` on their `DF_SCENES` entry; `phased: true` adds the day phase. `bake(dark, season, phase)` results live in an LRU `Map` (`DEFERRED_CACHE_MAX = 6`, a few MB each), and season changes dissolve through `computePixelActive` over `TRANSITION_MS`.
- Shared scene kit (`px*` helpers: `pxSky`, `pxDisc`, `pxCloud`, `pxCloudBank`, `pxMirror`, `pxWaves`, `pxAurora`, `pxSpruce`, `pxBare`, `pxWeather`…) sits before the scenes; `pxMirror` flips the already lit frame about one waterline.
- Lazy G-buffer bake cache per `scene|mode|season[|phase]` (~45–60ms cold first bake, ~1ms cached switch) ensures zero browser stall across all GPUs.
- Pure testable helpers: `getSeasonForMonth(month1to12, seasonMode)`, `getDayPhase(hourFloat)` (`dawn`/`day`/`dusk`/`night` + `nightFactor` + `windowsLit`), `computePixelActive(threshold, progress)`, `computeIceFrozen(shoreDist, noise, winterProgress)`, `normalizeSceneId(id)`.
- Supports `scene`, `animate` (default `true` so ambient art animates smoothly even when OS window animations are disabled), `seasonMode`, `timeMode` (`auto|dawn|day|dusk|night`, harmonizing `auto` with Dark/Light UI theme across all 6 scenes), `habitDoneCount`, `focusActive`, and instant `seasonProgress` snap under `prefers-reduced-motion: reduce`.

### Vietnamese Lunar Calendar (`js/lunar.js`)
- Offline Ho Ngoc Duc astronomical calculation (`TIMEZONE = 7` GMT+7) supporting leap months.
- Exports `solarToLunar(dd, mm, yy)`, `fromISODate(iso)`, `formatShort(lunar)`, `formatFull(lunar)`, and `getHoliday(lunar)` (Tết Nguyên Đán, Rằm tháng Giêng, Giỗ Tổ Hùng Vương, Phật Đản, Tết Đoan Ngọ, Vu Lan, Tết Trung Thu, Ông Táo chầu trời, Mùng 1, Rằm).
- Displayed in Month view cells (`.month-lunar`, `.lunar-special`) and Day view header when `settings.showLunar !== false`.

### Habits & Grouped Sự Kiện / Countdowns (`js/habits.js`)
- Sidebar `#habits-section` (`#habits-list`, `#btn-add-habit`): 1-tap completion toggle (`toggleHabitLog`), streak badge via `computeStreak(habitId, habitLogs, todayISO)` (falls back to yesterday if today is unchecked so active streaks stay visible mid-day), add/edit/delete modals, micro-SFX (`playSfx("check")`), and Pixel Sanctuary update.
- Sidebar `#countdowns-section` (**SỰ KIỆN**, `#countdowns-list`, `#btn-add-countdown`, `#btn-add-countdown-group`): collapsible group folders (e.g. `Sinh nhật`, `Misc`) rendering `dd/mm/yy - Tên`, `nextYearlyDate(targetDate, todayISO)` + `formatDaysLeft(targetDate, todayISO, { repeatYearly })` for annual milestones, per-group `+` quick-add, and inline edit/delete with Undo.
- Truncated sidebar text viewing (`js/tasks.js`, `js/habits.js`, `js/app.js`): clicking/tapping or pressing `Enter`/`Space` on `.task-body`, `.habit-title`, or `.countdown-info` toggles inline `.expanded` multi-line wrapping; hovering or focusing any truncated `[data-full-text]` label in `#sidebar`/`#mobile-lifeos-body` opens a non-clipped floating tooltip (`#sidebar-fulltext-tip`, zero `backdrop-filter`) when `scrollWidth > clientWidth`; desktop `#sidebar-resizer` drags `--sidebar-w` between `240px..480px` (double-click resets to `272px`, persisted locally in `sidebarWidth`).

### To-Do List & Drag-to-Timeblock (`js/tasks.js` + `js/interactions.js`)
- Sidebar `#tasks-section` (**TO-DO LIST**): duration-free quick-add `#task-quick-form` (title + category selector; defaults to `60m` internally on drag-drop so the user resizes duration directly on the timegrid).
- Each `.task-item` (`draggable="true"`) exposes `data-task-id`/`data-duration`, completion checkbox, category label, scheduled indicator, tap-friendly `.task-schedule-btn` (for mobile/non-drag scheduling), and delete button.
- Dragging a task onto `.tg-daycol` shows a live 15-min snapped `.tg-ghost` sized by `durationMin`. Drop clamps `startMin <= 23:45` and `endMin <= 23:59`, calls `Cal.store.scheduleTask(taskId, { date, start, end })`, plays `Cal.audio.playSfx("drop")`, and shows an Undo toast.

### Year Heatmap & Analytics (`js/analytics.js`)
- Rendered in `#view-container` when `settings.view === "analytics"` (`Thống kê` tab; `prev`/`next` steps years).
- `computeYearHeatmapData(year, events, habits, habitLogs, focusMinutesByDate, todayISO)`: builds 365/366 day entries (`score = eventCount * 2 + habitCount * 2 + Math.floor(focusMinutes / 25)`, bucketed to levels `0..4`) displayed as a 53×7 pixel grid with hover/focus detail.
- `computeCategoryBreakdown(events, categories, hiddenCategories)`: aggregates scheduled minutes (treating `allDay` as 480m and splitting multi-day/overnight ranges accurately) and percentages per category.

### Zen Focus Mode, Real Ambient Soundscapes & Background Music (`js/focus.js` + `js/audio.js` + `assets/audio/`)
- `Cal.focus` (`#focus-overlay`, opened via `F`, `#btn-focus`, or Command Palette): fades out calendar chrome (`body.focus-mode-open`) and notifies `onFocusChange(true)` so the full-screen background shines unobstructed behind floating frosted-glass HUD cards (with a "Thu gọn bảng" minimal toggle): Timer (`25p`/`50p`/`Theo sự kiện`), **Nhạc nền** (3 CC0 Lo-Fi presets, YouTube link loop, local MP3/MP4 loop persisted in IndexedDB `sanctuary.music.v1`, independent volume slider), **Âm thanh nền** (3-channel mixer + `soundSfx` toggle), and **Ghi chú nhanh**. Completing or finishing with `>= 60s` elapsed logs minutes via `Cal.store.logFocusMinutes(todayISO, mins)` and plays `Cal.audio.playSfx("chime")`.
- `Cal.audio`: hybrid Web Audio ambient soundscapes (`rain`, `campfire`, `brown`) muted by default — starts immediately with procedural audio and seamlessly hot-swaps to bundled studio recordings (`assets/audio/rain.mp3`, `campfire.mp3`, `brown-noise.wav`) via `decodeAudioData` while ramping real `GainNode.gain` (`AudioParam`) live. Also provides an independent Background Music engine (`MUSIC_TRACKS`, `parseYouTubeId`, `setMusicPreset`, `setMusicYouTube`, `setMusicFile`, `setMusicVolume`, `toggleMusic`) plus short synthesized micro-SFX (`check`, `drop`, `chime`) gated by `settings.soundSfx`. Safely no-ops in headless/Node environments without `AudioContext`.

### Command Palette (`js/cmdk.js`)
- Global `Ctrl+K` / `Cmd+K` and `#btn-cmdk` trigger opening `#cmdk-overlay`.
- `Cal.cmdk.init(hooks)` accepts decoupled callbacks (`onNavigate`, `onSwitchView`, `onToggleTheme`, `onNewEvent`, `onAddTask`, `onOpenFocus`, `onSetSeason`, `onSetScene`, `getState`).
- Supports live event search (`-90..+365` days), `parseQuickDate` (`"25/12"`, `"2026-12-25"`, `"hôm nay"`, `"mai"`, `"tháng 9"`), view switching, theme toggle, Focus Mode, scene switching (`lakeside`/`lighthouse`/`rain`/`island`/`temple`/`teahouse`), season selection, and keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`/`Esc`).

### Multi-Day Spanning, Timeline Zoom & Ghost Preview (`js/calendar-views.js` + `js/interactions.js`)
- **Timeline Zoom**: `Cal.views.getHourHeight()` / `setHourHeight(px)` (clamped `36..84`, live `Cal.views.HOUR_HEIGHT` getter). `Ctrl/Cmd + Wheel` on `.tg-body` adjusts `hourHeight` by `±6px` anchored to cursor time and persists via `Cal.store.setSettings({ hourHeight })`; header zoom controls provide `+/-` step buttons.
- **Multi-Day Spanning Bars**: events with `endDate > date` slice per week row (`0..5`) into `.month-event.month-event-span` on lanes `0..2` with `--span-days` width and `.month-event-spacer` placeholders in covered cells. `.month-cell` and `.month-events` use `overflow: visible`, while preserving all 42 direct `.month-cell` invariants and `+N khác` overflow counts.
- **AI Ghost Preview**: `Cal.views.setAiPreview(result)` renders `.tg-ghost-ai` (`-new`, `-before`/`-after`, `-del`) directly on matching `.tg-daycol` columns in Week/Day views.

### AI Time Architect Upgrades (`js/ai.js` & `js/ai-ui.js`)
- **Prompt, Feature Awareness & Speed (`js/ai.js`)**: `buildContext(now)` lists all `Cal.store.getCategories()`, existing habits, and existing Sự Kiện groups, distinguishing all 5 app concepts (`events` with `pointInTime: true` Nhắc hẹn, timed/all-day/multi-day/recurring Lịch hẹn, `habits` Thói quen, `tasks` To-Do List, and grouped/yearly `countdowns` Sự Kiện). Google Gemini requests send `reasoning_effort: "low"` and `response_format: { type: "json_object" }` (`temperature: 0.1`) with an automatic one-time HTTP 400 fallback for non-thinking/legacy models.
- `normalizeEvent` / `applyChanges` / `findConflicts` support custom categories, `pointInTime` (`end === start`, default `reminderMin: 0`), `allDay` defaults (`00:00`–`23:59`), overnight/multi-day `endDate > date`, `yearly` recurrence (`addYears`, leap-day handling), `count` (`1..999`), and `normalizeHabit`/`normalizeTask`/`normalizeCountdown`.
- `buildUserMessageContent(text, imageDataUrl)` builds text or OpenAI-compatible multimodal content (`[{ type: "text" }, { type: "image_url" }]`); `applyOps(result)` creates events, updates, deletes, habits (`S.addHabit`), tasks (`S.addTask`), and countdowns (`S.addCountdown`) under a single `backupState()` Undo snapshot and `S.batch()`.
- **UI (`js/ai-ui.js`)**: syncs Ghost Preview (`Cal.views.setAiPreview`), supports `Escape` (cancel & clear preview) / `Enter` (confirm when focus is not inside inputs/buttons/dialogs), clipboard image paste & `#ai-image-btn` upload (`<= 4MB`, storing text-only summary in `history` so base64 never enters history), and `#ai-mic-btn` (`SpeechRecognition` `lang = "vi-VN"`).
- AI settings (`calendar.v1.ai`) remain device-local and are never synced or exported.

---

## Error handling, Read-only & Interactions
- **Read-only (`schemaVersion > current`)**: `Cal.store.isReadOnly() === true`; all mutating store methods reject (`lastSaveReason() === "readonly"`), `#status-right` displays read-only lock status, `#btn-new-event` is disabled, interactions/drag-drop exit early, and sync stops listening/writing.
- **Quota / Save Rollback**: all mutating store methods (`createEvent`, `updateEvent`, `deleteEvent`, `excludeOccurrence`, `unexcludeOccurrence`, `restoreEvent`, `importEvents`, `setSettings`, `addHabit`/`updateHabit`/`deleteHabit`/`toggleHabitLog`, `addTask`/`updateTask`/`deleteTask`/`toggleTaskCompleted`/`scheduleTask`, `toggleEventCompleted`, `addCountdown`/`updateCountdown`/`deleteCountdown`, `logFocusMinutes`, `purgeBefore`) capture `snapshotState()`/`snapshotSettings()` before mutating and restore on `save() === false` without calling `notify()`.
- **Modal & Interactions**: single `#modal-root` with focus trap & ARIA validation; `interactions.js` handles pointer drag create/move/resize, 300ms touch long-press (canceling if moved `>10px` to preserve mobile scroll), and task drag-to-timeblock.
- **Month navigation**: `app.js monthStepDate(from, delta)` lands on day 1 of the target month (or today if current month) to avoid `31/1 → 28/2 → 28/3` drift.
- **Responsive (`<= 768px`, Mobile Google Calendar App Shell)**: compact 1-row header (`~48px` + `env(safe-area-inset-top)`), Google Calendar Month Split-View (6-row dot grid + lower selected-day event list with full lunar date/holiday), 3-day view (`renderThreeDay`) fitting mobile width without horizontal scroll, axis-locked horizontal swipe navigation, 5-tab fixed Bottom Navigation Bar (`Tháng`, `3 ngày`, `Lịch trình`, `Life OS`, `AI`) respecting `env(safe-area-inset-bottom)`, thumb-friendly `+` FAB, AI & Life OS Bottom Sheets with focus trap & swipe-down dismiss, friendly non-alarming offline indicator, and disabled mobile compositor blurs for 60fps. Desktop `> 768px` layout & behavior remain untouched (`.mobile-only { display: none !important }`).

## Security
- **CSP** (`<meta>` in `index.html`): scripts only from `'self'`, `https://www.gstatic.com` (Firebase SDK) and `https://apis.google.com` (loaded by Firebase Auth for the sign-in popup; without it `signInWithPopup` fails with `auth/internal-error`). No inline scripts. `connect-src` allows `https:` and `http://localhost`/`127.0.0.1` for custom AI servers.
- **AI base URL** (`Cal.ai.checkBaseUrl`): `https`, or `http` to `localhost`/`127.0.0.1` only. A built-in provider only works with its own host, and requests refuse redirects, so a key cannot follow one to another server.
- **`firestore.rules`**: an update may not lower `schemaVersion`, so an older app cannot overwrite a document written by a newer one.

## Performance & Runtime Optimizations
- **Store, Device Prefs & Sync cache (`js/store.js`, `js/sync-core.js`, `js/ai.js`)**: device-local preferences live in `calendar.v1.prefs` and emit `notify("pref")`, completely skipping `calendar.v1` serialization and `Cal.sync.signature()`/`getSyncPayload()`. `Cal.store.batch(fn)` batches multi-op mutations (such as AI `applyOps()`) into 1 snapshot, 1 `save()`, 1 `bumpSyncRevision()`, and 1 `notify()`. `sync-core.js` caches local payload/signature/hash by `Cal.store.getSyncRevision()`. `getSyncPayloadSize()` caches live byte counts by `syncRevision`, with `O(1)` cached category ID lookups and `structuredClone` snapshots.
- **Render, Zoom & Search caches (`js/date.js`, `js/lunar.js`, `js/recurrence.js`, `js/calendar-views.js`, `js/interactions.js`, `js/cmdk.js`, `js/app.js`, `js/habits.js`, `js/tasks.js`)**: timeline layout uses CSS `--hh` so `Ctrl/Cmd + Wheel` zoom updates `--hh` directly with 0 synchronous `renderAll()` and 200ms debounced save; `app.js` coalesces multiple non-pref notifications per animation frame (`rAF`), applies lightweight pref updates without full re-renders, and preserves focus, in-progress form typing, and scroll position; `habits.js`/`tasks.js` avoid double renders; `cmdk.js` pre-filters raw master events with a normalized string cache keyed by `id`/`updatedAt` before expanding matches; `recurrence.js` uses UTC day math + ISO string comparisons; shared `Intl.DateTimeFormat("vi-VN")` and bounded `Cal.lunar` caches.
- **Canvas, CSS & Media (`js/pixel-world.js`, `js/audio.js`, `js/focus.js`, `css/styles.css`, `index.html`)**: automatic `document.visibilitychange` `rAF` pause/resume, bounded LRU G-buffer bake cache (`DEFERRED_CACHE_MAX = 6`), Web Audio `AudioContext.suspend()` after 3s idle silence, cached IndexedDB connections (`sanctuary.media.v1`, `sanctuary.music.v1`), curated 14-selector Cozy Frosted Glass blur budget (removing per-item blur from `.agenda-item` while guaranteeing `>= 4.5:1` WCAG AA contrast in both themes and all 6 scenes), `contain: layout style` on `.tg-daycol`, and a single combined Google Fonts request (`Inter` + `JetBrains Mono`).

## Testing
- Run `node tests/run.js --tz=Asia/Ho_Chi_Minh` (no npm, no browser required): **618 passing tests** in `Asia/Ho_Chi_Minh` (0 fail, 0 known-failing; `--tz=all` remains available if multi-TZ testing is ever needed). Use `--only=<text>` while iterating. Do not set `TZ=` in Git Bash: it is ignored there.
- `tests/cases/*.js` holds tests per task (`module.exports = function (t) { ... }`), loaded by `tests/run.js`. `test.knownFailing` marks a reproduced bug that is not fixed yet.
- `node tests/lint.js` enforces the project rules; exceptions live in `tests/lint-allow.json`, and an exception that no longer matches is itself an error. `node tests/bench.js --compare` compares performance with `tests/baseline.json`.
- `createCloud()` and `syncDevice()` in `tests/helpers.js` simulate Firestore transactions (conflicts, retries, offline) for multi-device tests. The real adapter `js/sync.js` and `firestore.rules` are not covered and need a manual check.
- `tests/helpers.js` creates an isolated Node `vm` sandbox loading the 27 testable `js/*.js` modules in dependency order (`date` through `mobile-ui`) with lightweight stubs for `localStorage`, `crypto.webcrypto`, `el.closest()`, `HTMLCanvasElement.getContext("2d")`, `window.matchMedia`, `requestAnimationFrame`, and `document.documentElement`.
- `tests/live-ai.js` is a standalone script (excluded from `tests/run.js`) for live OpenRouter verification via `OPENROUTER_API_KEY` and `AI_MODEL` environment variables.

## Rules
- Only `js/store.js` touches `localStorage`.
- Render functions are pure: no storage access, no side effects.
- User text rendered via `textContent` only (never `innerHTML`).
- Never parse `"YYYY-MM-DD"` with `new Date(str)`; always use `Cal.date` helpers.
- Never store API keys, tokens, or passwords in code, docs, URLs, or commits.
