(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const DEFAULT_MODES = {
    "25": 25 * 60,
    "50": 50 * 60
  };

  let hooks = {};
  let overlayEl = null;
  let stageEl = null;
  let canvasEl = null;
  let eventLabelEl = null;
  let timerDisplayEl = null;
  let toggleBtnEl = null;
  let resetBtnEl = null;
  let finishBtnEl = null;
  let closeBtnEl = null;
  let audioToggleEl = null;
  let audioToggleLabelEl = null;
  let audioIconEl = null;
  let volRainEl = null;
  let volCampfireEl = null;
  let volBrownEl = null;
  let sfxToggleEl = null;
  let notesEl = null;
  let modeButtons = [];
  let musicToggleEl = null;
  let musicToggleLabelEl = null;
  let musicIconEl = null;
  let musicNowPlayingEl = null;
  let musicPresetButtons = [];
  let musicVolEl = null;
  let musicVolValEl = null;
  let ytInputEl = null;
  let ytWrapEl = null;
  let ytIframeEl = null;
  let musicLocalBtnEl = null;
  let musicSavedPlayBtnEl = null;
  let savedLocalMusicRec = null;
  let savedLocalMusicRestored = false;
  let audioPillEl = null;
  let audioPillLabelEl = null;
  let audioPillActive = false;
  let unsubscribeAudio = null;

  const MUSIC_DB_NAME = "sanctuary.music.v1";
  const MUSIC_STORE_NAME = "tracks";
  const MUSIC_MAX_BYTES = 80 * 1024 * 1024;

  let musicDbPromise = null;

  function openMusicDb() {
    if (musicDbPromise) return musicDbPromise;
    musicDbPromise = new Promise(function (resolve, reject) {
      if (typeof indexedDB === "undefined") { musicDbPromise = null; reject(new Error("no-idb")); return; }
      try {
        const req = indexedDB.open(MUSIC_DB_NAME, 1);
        req.onupgradeneeded = function () {
          const db = req.result;
          if (!db.objectStoreNames.contains(MUSIC_STORE_NAME)) {
            db.createObjectStore(MUSIC_STORE_NAME, { keyPath: "id" });
          }
        };
        req.onsuccess = function () {
          const db = req.result;
          db.onversionchange = function () {
            try { db.close(); } catch (e) {}
            musicDbPromise = null;
          };
          db.onclose = function () {
            musicDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = function () { musicDbPromise = null; reject(req.error || new Error("idb-err")); };
      } catch (e) { musicDbPromise = null; reject(e); }
    });
    return musicDbPromise;
  }

  function idbSaveLocalMusic(rec) {
    return openMusicDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(MUSIC_STORE_NAME, "readwrite");
        tx.objectStore(MUSIC_STORE_NAME).put(rec);
        tx.oncomplete = function () { resolve(rec); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function idbLoadLocalMusic() {
    return openMusicDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          const tx = db.transaction(MUSIC_STORE_NAME, "readonly");
          const req = tx.objectStore(MUSIC_STORE_NAME).get("active");
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    }).catch(function () { return null; });
  }

  let opened = false;
  let releaseTrap = null;
  let worldController = null;
  let unsubscribeStore = null;
  let resizeHandler = null;
  let keydownHandler = null;

  let mode = "25"; // "25" | "50" | "event"
  let totalSeconds = DEFAULT_MODES["25"];
  let remainingSeconds = DEFAULT_MODES["25"];
  let elapsedSeconds = 0;
  let running = false;
  let tickTimer = null;
  let lastTickMs = 0;
  let activeEvent = null;
  let notesDraft = "";

  function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, "0");
  }

  function formatMMSS(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return pad2(mins) + ":" + pad2(rem);
  }

  function getTodayISO() {
    if (Cal.date && typeof Cal.date.toISODate === "function") {
      return Cal.date.toISODate(new Date());
    }
    const d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function getTodayHabitStats() {
    if (!Cal.store) return { habitDoneCount: 0, habitTotalCount: 0 };
    const habits = typeof Cal.store.getHabits === "function" ? Cal.store.getHabits() : [];
    const logs = typeof Cal.store.getHabitLogs === "function" ? Cal.store.getHabitLogs() : {};
    const todayISO = getTodayISO();
    const doneIds = Array.isArray(logs[todayISO]) ? logs[todayISO] : [];
    let doneCount = 0;
    for (let i = 0; i < habits.length; i++) {
      if (doneIds.indexOf(habits[i].id) !== -1) doneCount++;
    }
    return { habitDoneCount: doneCount, habitTotalCount: habits.length };
  }

  function getWorldContext() {
    const ctx = (hooks && typeof hooks.getContext === "function") ? (hooks.getContext() || {}) : {};
    const settings = (Cal.store && typeof Cal.store.getSettings === "function") ? (Cal.store.getSettings() || {}) : {};
    const month = (typeof ctx.month === "number" && ctx.month >= 1 && ctx.month <= 12)
      ? ctx.month
      : (new Date().getMonth() + 1);
    const seasonMode = ctx.seasonMode || settings.seasonMode || "auto";
    const scene = ctx.pixelScene || settings.pixelScene || "lakeside";
    const habitStats = getTodayHabitStats();
    return {
      scene: scene,
      seasonMode: seasonMode,
      timeMode: ctx.timeMode || "auto",
      theme: ctx.theme || settings.theme || "dark",
      month: month,
      habitDoneCount: habitStats.habitDoneCount,
      habitTotalCount: habitStats.habitTotalCount,
      focusActive: true
    };
  }

  function findTargetEventForToday() {
    if (!Cal.store || typeof Cal.store.eventsForDate !== "function" || !Cal.date || typeof Cal.date.parseTime !== "function") {
      return null;
    }
    const now = new Date();
    const todayISO = getTodayISO();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const settings = typeof Cal.store.getSettings === "function" ? (Cal.store.getSettings() || {}) : {};
    const hidden = Array.isArray(settings.hiddenCategories) ? settings.hiddenCategories : [];
    const events = Cal.store.eventsForDate(todayISO) || [];

    const timed = [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev || ev.allDay) continue;
      if (hidden.indexOf(ev.categoryId) !== -1) continue;
      const startMin = Cal.date.parseTime(ev.start);
      const endMin = Cal.date.parseTime(ev.end);
      if (startMin === null || endMin === null || endMin <= startMin) continue;
      timed.push({ ev: ev, startMin: startMin, endMin: endMin });
    }
    if (timed.length === 0) return null;

    // Prefer currently active event, else next upcoming event today
    for (let i = 0; i < timed.length; i++) {
      const item = timed[i];
      if (item.startMin <= nowMins && item.endMin > nowMins) {
        const remMins = Math.max(1, item.endMin - nowMins);
        return {
          id: item.ev.masterId || item.ev.id,
          title: item.ev.title,
          start: item.ev.start,
          end: item.ev.end,
          durationSec: remMins * 60,
          status: "active"
        };
      }
    }
    for (let i = 0; i < timed.length; i++) {
      const item = timed[i];
      if (item.startMin > nowMins) {
        const durMins = Math.max(1, item.endMin - item.startMin);
        return {
          id: item.ev.masterId || item.ev.id,
          title: item.ev.title,
          start: item.ev.start,
          end: item.ev.end,
          durationSec: durMins * 60,
          status: "upcoming"
        };
      }
    }
    return null;
  }

  function renderIcon(el, name, fallbackText) {
    if (!el) return;
    if (Cal.icons && typeof Cal.icons.renderInto === "function") {
      Cal.icons.renderInto(el, name, { size: 16 });
    } else {
      el.textContent = fallbackText || "";
    }
  }

  function setHiddenState(el, hidden) {
    if (!el) return;
    if (el.classList) {
      if (hidden) el.classList.add("hidden");
      else el.classList.remove("hidden");
    }
    if (typeof el.setAttribute === "function") {
      el.setAttribute("aria-hidden", hidden ? "true" : "false");
    }
  }

  function clearChildren(el) {
    if (!el) return;
    el.textContent = "";
    if (el.firstChild !== undefined) {
      while (el.firstChild) {
        if (typeof el.removeChild === "function") el.removeChild(el.firstChild);
        else break;
      }
    } else if (Array.isArray(el.children) && typeof el.removeChild === "function") {
      while (el.children.length > 0) {
        el.removeChild(el.children[0]);
      }
    }
  }

  function createEl(tag, className, id) {
    const el = document.createElement(tag);
    if (className) {
      el.className = className;
      if (el.classList && typeof el.classList.add === "function") {
        className.split(/\s+/).forEach(function (c) {
          if (c) el.classList.add(c);
        });
      }
    }
    if (id) el.id = id;
    return el;
  }

  function makeSliderRow(id, labelText, channel) {
    const row = createEl("div", "focus-slider-row");
    const lab = createEl("label", "focus-slider-label");
    lab.setAttribute("for", id);
    lab.textContent = labelText;

    const input = createEl("input", "focus-slider", id);
    input.type = "range";
    input.min = "0";
    input.max = "1";
    input.step = "0.05";
    input.setAttribute("aria-label", labelText);

    const valEl = createEl("span", "focus-slider-val");
    valEl.textContent = "0%";

    function handleSliderChange() {
      const v = parseFloat(input.value);
      const clamped = isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
      valEl.textContent = Math.round(clamped * 100) + "%";
      if (Cal.audio && typeof Cal.audio.setChannelVolume === "function") {
        Cal.audio.setChannelVolume(channel, clamped);
      }
    }
    input.addEventListener("input", handleSliderChange);
    input.addEventListener("change", handleSliderChange);

    row.appendChild(lab);
    row.appendChild(input);
    row.appendChild(valEl);
    return { row: row, input: input, valEl: valEl };
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;

    const existing = typeof document.getElementById === "function" ? document.getElementById("focus-overlay") : null;
    const hasRealShell = Boolean(existing && existing.parentNode);

    if (hasRealShell && typeof existing.querySelector === "function" && existing.querySelector("#focus-canvas")) {
      overlayEl = existing;
      stageEl = existing.querySelector(".focus-stage");
      canvasEl = existing.querySelector("#focus-canvas");
      eventLabelEl = existing.querySelector("#focus-event-label");
      timerDisplayEl = existing.querySelector("#focus-timer-display");
      toggleBtnEl = existing.querySelector("#focus-toggle-btn");
      resetBtnEl = existing.querySelector("#focus-reset-btn");
      finishBtnEl = existing.querySelector("#focus-finish-btn");
      closeBtnEl = existing.querySelector("#focus-close-btn");
      audioToggleEl = existing.querySelector("#focus-audio-toggle");
      audioToggleLabelEl = existing.querySelector(".focus-audio-toggle-label");
      audioIconEl = existing.querySelector(".focus-audio-icon");
      volRainEl = existing.querySelector("#focus-vol-rain");
      volCampfireEl = existing.querySelector("#focus-vol-campfire");
      volBrownEl = existing.querySelector("#focus-vol-brown");
      sfxToggleEl = existing.querySelector("#focus-sfx-toggle");
      notesEl = existing.querySelector("#focus-notes");
      modeButtons = Array.from(existing.querySelectorAll("[data-focus-mode]"));
      return overlayEl;
    }

    overlayEl = hasRealShell ? existing : createEl("div", "focus-overlay hidden", "focus-overlay");
    if (hasRealShell) {
      clearChildren(overlayEl);
      if (overlayEl.classList) {
        overlayEl.classList.add("focus-overlay");
        overlayEl.classList.add("hidden");
      }
    }
    overlayEl.setAttribute("role", "dialog");
    overlayEl.setAttribute("aria-modal", "true");
    overlayEl.setAttribute("aria-labelledby", "focus-title");
    overlayEl.setAttribute("aria-hidden", "true");

    const backdrop = createEl("div", "focus-backdrop");
    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop) close();
    });

    const shell = createEl("div", "focus-shell");

    // Floating minimal glass header
    const header = createEl("div", "focus-header");
    const titleWrap = createEl("div", "focus-title-wrap");
    const titleIcon = createEl("span", "focus-title-icon");
    renderIcon(titleIcon, "focus", "◎");
    const titleEl = createEl("h2", "focus-title", "focus-title");
    titleEl.textContent = "Chế độ Tập trung";
    eventLabelEl = createEl("div", "focus-event-label", "focus-event-label");
    titleWrap.appendChild(titleIcon);
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(eventLabelEl);

    const headerActions = createEl("div", "focus-header-actions");
    const minimalBtn = createEl("button", "btn btn-xs focus-minimal-btn", "focus-minimal-btn");
    minimalBtn.type = "button";
    minimalBtn.textContent = "Thu gọn bảng";
    minimalBtn.setAttribute("aria-pressed", "false");
    minimalBtn.addEventListener("click", function () {
      if (!overlayEl || !overlayEl.classList) return;
      const isMinimal = overlayEl.classList.toggle("focus-minimal");
      minimalBtn.textContent = isMinimal ? "Hiện đầy đủ" : "Thu gọn bảng";
      minimalBtn.setAttribute("aria-pressed", isMinimal ? "true" : "false");
    });

    closeBtnEl = createEl("button", "icon-btn focus-close-btn", "focus-close-btn");
    closeBtnEl.type = "button";
    closeBtnEl.setAttribute("aria-label", "Đóng chế độ Tập trung");
    closeBtnEl.title = "Đóng (Esc)";
    renderIcon(closeBtnEl, "close", "×");
    closeBtnEl.addEventListener("click", function () { close(); });

    headerActions.appendChild(minimalBtn);
    headerActions.appendChild(closeBtnEl);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);

    // Full-screen pixel background shines through; sleek floating frosted-glass HUD panels sit gracefully on the right
    const body = createEl("div", "focus-body");

    stageEl = createEl("div", "focus-stage");
    // Only mount a local fallback canvas when there is no global full-screen #pixel-bg-canvas
    const hasGlobalBg = Boolean(typeof document.getElementById === "function" && document.getElementById("pixel-bg-canvas"));
    if (!hasGlobalBg) {
      canvasEl = createEl("canvas", "focus-canvas", "focus-canvas");
      canvasEl.width = (Cal.pixelWorld && Cal.pixelWorld.VIRTUAL_W) || 480;
      canvasEl.height = (Cal.pixelWorld && Cal.pixelWorld.VIRTUAL_H) || 270;
      canvasEl.style.imageRendering = "pixelated";
      stageEl.appendChild(canvasEl);
    } else {
      canvasEl = null;
    }

    const panel = createEl("div", "focus-panel");

    // Timer Card
    const timerCard = createEl("div", "focus-card focus-timer-card");
    const modesRow = createEl("div", "focus-modes");
    modesRow.setAttribute("role", "group");
    modesRow.setAttribute("aria-label", "Chế độ hẹn giờ");

    const modeSpecs = [
      { id: "25", label: "25p Pomodoro" },
      { id: "50", label: "50p Deep Work" },
      { id: "event", label: "Theo sự kiện" }
    ];
    modeButtons = modeSpecs.map(function (spec) {
      const btn = createEl("button", "btn focus-mode-btn");
      btn.type = "button";
      btn.dataset.focusMode = spec.id;
      btn.textContent = spec.label;
      btn.addEventListener("click", function () { selectMode(spec.id); });
      modesRow.appendChild(btn);
      return btn;
    });

    timerDisplayEl = createEl("div", "focus-timer-display", "focus-timer-display");
    timerDisplayEl.textContent = formatMMSS(remainingSeconds);

    const controlsRow = createEl("div", "focus-controls");
    toggleBtnEl = createEl("button", "btn btn-primary focus-toggle-btn", "focus-toggle-btn");
    toggleBtnEl.type = "button";
    toggleBtnEl.textContent = "Bắt đầu";
    toggleBtnEl.addEventListener("click", function () {
      if (running) pauseTimer();
      else startTimer();
    });

    resetBtnEl = createEl("button", "btn focus-reset-btn", "focus-reset-btn");
    resetBtnEl.type = "button";
    resetBtnEl.textContent = "Đặt lại";
    resetBtnEl.addEventListener("click", function () { resetTimer(); });

    finishBtnEl = createEl("button", "btn focus-finish-btn", "focus-finish-btn");
    finishBtnEl.type = "button";
    finishBtnEl.textContent = "Hoàn thành & Lưu";
    finishBtnEl.addEventListener("click", function () { finishSession(false); });

    controlsRow.appendChild(toggleBtnEl);
    controlsRow.appendChild(resetBtnEl);
    controlsRow.appendChild(finishBtnEl);

    timerCard.appendChild(modesRow);
    timerCard.appendChild(timerDisplayEl);
    timerCard.appendChild(controlsRow);

    // Soundscape Mixer Card
    const soundCard = createEl("div", "focus-card focus-sound-panel");
    const soundHead = createEl("div", "focus-sound-head");
    audioToggleEl = createEl("button", "btn focus-audio-toggle", "focus-audio-toggle");
    audioToggleEl.type = "button";
    audioToggleEl.setAttribute("aria-pressed", "false");
    audioIconEl = createEl("span", "focus-audio-icon");
    audioToggleLabelEl = createEl("span", "focus-audio-toggle-label");
    audioToggleLabelEl.textContent = "Âm thanh nền: Tắt";
    renderIcon(audioIconEl, "volume-mute", "🔇");
    audioToggleEl.appendChild(audioIconEl);
    audioToggleEl.appendChild(audioToggleLabelEl);
    audioToggleEl.addEventListener("click", function () {
      if (Cal.audio && typeof Cal.audio.toggleMaster === "function") {
        Cal.audio.toggleMaster();
      }
      syncAudioUI();
    });
    soundHead.appendChild(audioToggleEl);

    const rainRow = makeSliderRow("focus-vol-rain", "Mưa rơi", "rain");
    const fireRow = makeSliderRow("focus-vol-campfire", "Lửa trại", "campfire");
    const brownRow = makeSliderRow("focus-vol-brown", "Brown Noise", "brown");
    volRainEl = rainRow.input;
    volCampfireEl = fireRow.input;
    volBrownEl = brownRow.input;

    const sfxRow = createEl("label", "focus-sfx-row");
    sfxToggleEl = createEl("input", "focus-sfx-toggle", "focus-sfx-toggle");
    sfxToggleEl.type = "checkbox";
    sfxToggleEl.addEventListener("change", function () {
      if (Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly()) {
        syncAudioUI();
        if (Cal.toast && typeof Cal.toast.show === "function") {
          Cal.toast.show("Chế độ chỉ đọc — không thể thay đổi cài đặt.", { type: "info" });
        }
        return;
      }
      if (Cal.store && typeof Cal.store.setSettings === "function") {
        Cal.store.setSettings({ soundSfx: Boolean(sfxToggleEl.checked) });
      }
    });
    const sfxTxt = createEl("span");
    sfxTxt.textContent = "Âm thanh phản hồi (SFX)";
    sfxRow.appendChild(sfxToggleEl);
    sfxRow.appendChild(sfxTxt);

    soundCard.appendChild(soundHead);
    soundCard.appendChild(rainRow.row);
    soundCard.appendChild(fireRow.row);
    soundCard.appendChild(brownRow.row);
    soundCard.appendChild(sfxRow);

    // Background Music Card (CC0 Lo-Fi Presets + YouTube Loop + Local MP3/MP4 Loop)
    const musicCard = createEl("div", "focus-card focus-music-card");
    const musicHead = createEl("div", "focus-sound-head");
    musicToggleEl = createEl("button", "btn focus-audio-toggle focus-music-toggle", "focus-music-toggle");
    musicToggleEl.type = "button";
    musicToggleEl.setAttribute("aria-pressed", "false");
    musicIconEl = createEl("span", "focus-audio-icon");
    musicToggleLabelEl = createEl("span", "focus-audio-toggle-label");
    musicToggleLabelEl.textContent = "Nhạc nền: Tắt";
    renderIcon(musicIconEl, "volume-mute", "♪");
    musicToggleEl.appendChild(musicIconEl);
    musicToggleEl.appendChild(musicToggleLabelEl);
    musicToggleEl.addEventListener("click", function () {
      if (Cal.audio && typeof Cal.audio.toggleMusic === "function") {
        Cal.audio.toggleMusic();
      }
      syncAudioUI();
    });
    musicHead.appendChild(musicToggleEl);

    musicNowPlayingEl = createEl("div", "focus-music-now", "focus-music-now");
    musicNowPlayingEl.textContent = "Brushstrokes & Rain (Lo-Fi)";

    const presetRow = createEl("div", "focus-music-presets");
    presetRow.setAttribute("role", "group");
    presetRow.setAttribute("aria-label", "Chọn nhạc nền Lo-Fi có sẵn");
    const tracks = (Cal.audio && Array.isArray(Cal.audio.MUSIC_TRACKS)) ? Cal.audio.MUSIC_TRACKS : [];
    musicPresetButtons = tracks.map(function (tr) {
      const btn = createEl("button", "focus-music-pill");
      btn.type = "button";
      btn.dataset.musicPreset = tr.id;
      btn.textContent = tr.shortTitle || tr.title;
      btn.title = tr.title;
      btn.addEventListener("click", function () {
        if (Cal.audio && typeof Cal.audio.setMusicPreset === "function") {
          Cal.audio.setMusicPreset(tr.id, true);
        }
        syncAudioUI();
      });
      presetRow.appendChild(btn);
      return btn;
    });

    // Music volume slider
    const musicVolRow = createEl("div", "focus-slider-row");
    const musicVolLab = createEl("label", "focus-slider-label");
    musicVolLab.setAttribute("for", "focus-vol-music");
    musicVolLab.textContent = "Âm lượng nhạc";
    musicVolEl = createEl("input", "focus-slider", "focus-vol-music");
    musicVolEl.type = "range";
    musicVolEl.min = "0";
    musicVolEl.max = "1";
    musicVolEl.step = "0.05";
    musicVolEl.setAttribute("aria-label", "Âm lượng nhạc nền");
    musicVolValEl = createEl("span", "focus-slider-val");
    musicVolValEl.textContent = "45%";
    function handleMusicVol() {
      const v = parseFloat(musicVolEl.value);
      const clamped = isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.45;
      musicVolValEl.textContent = Math.round(clamped * 100) + "%";
      if (Cal.audio && typeof Cal.audio.setMusicVolume === "function") {
        Cal.audio.setMusicVolume(clamped);
      }
    }
    musicVolEl.addEventListener("input", handleMusicVol);
    musicVolEl.addEventListener("change", handleMusicVol);
    musicVolRow.appendChild(musicVolLab);
    musicVolRow.appendChild(musicVolEl);
    musicVolRow.appendChild(musicVolValEl);

    // YouTube link + Local MP3/MP4 loop row
    const ytForm = createEl("form", "focus-music-yt-row");
    ytInputEl = createEl("input", "focus-yt-input", "focus-yt-input");
    ytInputEl.type = "text";
    ytInputEl.placeholder = "Dán link YouTube để loop...";
    ytInputEl.setAttribute("aria-label", "Link YouTube để phát lặp nhạc nền");
    const ytBtn = createEl("button", "btn btn-xs focus-yt-btn", "focus-yt-btn");
    ytBtn.type = "submit";
    ytBtn.textContent = "Loop YT";
    ytForm.addEventListener("submit", function (ev) {
      if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
      const raw = ytInputEl ? ytInputEl.value : "";
      if (!Cal.audio || typeof Cal.audio.setMusicYouTube !== "function") return;
      const res = Cal.audio.setMusicYouTube(raw, true);
      if (!res || !res.ok) {
        if (Cal.toast && typeof Cal.toast.show === "function") {
          Cal.toast.show("Link YouTube không hợp lệ (hỗ trợ youtube.com/watch?v=... hoặc youtu.be/...).", { type: "error" });
        }
        return;
      }
      syncAudioUI();
      if (Cal.toast && typeof Cal.toast.show === "function") {
        Cal.toast.show("Đang phát lặp nhạc từ YouTube", { type: "success" });
      }
    });
    ytForm.appendChild(ytInputEl);
    ytForm.appendChild(ytBtn);

    const localRow = createEl("div", "focus-music-local-row");
    musicSavedPlayBtnEl = createEl("button", "btn btn-xs focus-music-saved-btn hidden", "focus-music-saved-btn");
    musicSavedPlayBtnEl.type = "button";
    musicSavedPlayBtnEl.addEventListener("click", function () {
      if (savedLocalMusicRec && savedLocalMusicRec.blob && Cal.audio && typeof Cal.audio.setMusicFile === "function") {
        Cal.audio.setMusicFile(savedLocalMusicRec.blob, savedLocalMusicRec.name, true);
        syncAudioUI();
      }
    });
    musicLocalBtnEl = createEl("button", "btn btn-xs focus-music-file-btn", "focus-music-file-btn");
    musicLocalBtnEl.type = "button";
    musicLocalBtnEl.textContent = "+ Chọn file MP3 / MP4";
    const musicFileInput = createEl("input", "sr-only", "focus-music-file-input");
    musicFileInput.type = "file";
    musicFileInput.setAttribute("accept", "audio/*,video/mp4,video/webm");
    musicLocalBtnEl.addEventListener("click", function () {
      musicFileInput.value = "";
      if (typeof musicFileInput.click === "function") musicFileInput.click();
    });
    musicFileInput.addEventListener("change", function () {
      const f = musicFileInput.files && musicFileInput.files[0];
      if (!f) return;
      if (f.size > MUSIC_MAX_BYTES) {
        if (Cal.toast && typeof Cal.toast.show === "function") {
          Cal.toast.show("File nhạc quá lớn (tối đa 80MB).", { type: "error" });
        }
        return;
      }
      const cleanName = String(f.name || "Nhạc từ máy").replace(/\.[^.]+$/, "").trim() || "Nhạc từ máy";
      savedLocalMusicRec = { id: "active", name: cleanName, blob: f, savedAt: Date.now() };
      if (musicSavedPlayBtnEl) {
        musicSavedPlayBtnEl.textContent = "▶ " + cleanName.slice(0, 18);
        if (musicSavedPlayBtnEl.classList) musicSavedPlayBtnEl.classList.remove("hidden");
      }
      if (Cal.audio && typeof Cal.audio.setMusicFile === "function") {
        Cal.audio.setMusicFile(f, cleanName, true);
      }
      idbSaveLocalMusic(savedLocalMusicRec).catch(function () {});
      syncAudioUI();
      if (Cal.toast && typeof Cal.toast.show === "function") {
        Cal.toast.show("Đang phát lặp: " + cleanName, { type: "success" });
      }
    });
    localRow.appendChild(musicSavedPlayBtnEl);
    localRow.appendChild(musicLocalBtnEl);
    localRow.appendChild(musicFileInput);

    ytWrapEl = createEl("div", "focus-yt-wrap hidden", "focus-yt-wrap");
    ytIframeEl = createEl("iframe", "focus-yt-iframe", "focus-yt-iframe");
    ytIframeEl.setAttribute("title", "Trình phát nhạc nền YouTube");
    ytIframeEl.setAttribute("allow", "autoplay; encrypted-media");
    ytIframeEl.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    ytWrapEl.appendChild(ytIframeEl);
    if (Cal.audio && typeof Cal.audio.attachYouTubeIframe === "function") {
      Cal.audio.attachYouTubeIframe(ytIframeEl);
    }

    musicCard.appendChild(musicHead);
    musicCard.appendChild(musicNowPlayingEl);
    musicCard.appendChild(presetRow);
    musicCard.appendChild(musicVolRow);
    musicCard.appendChild(ytForm);
    musicCard.appendChild(localRow);
    musicCard.appendChild(ytWrapEl);

    // Quick Notes Card
    const notesCard = createEl("div", "focus-card focus-notes-card");
    const notesLabel = createEl("label", "focus-notes-label");
    notesLabel.setAttribute("for", "focus-notes");
    notesLabel.textContent = "Ghi chú nhanh";
    notesEl = createEl("textarea", "focus-notes", "focus-notes");
    notesEl.rows = 3;
    notesEl.placeholder = "Ghi lại ý tưởng hoặc mục tiêu cho phiên tập trung...";
    notesEl.value = notesDraft;
    notesEl.addEventListener("input", function () {
      notesDraft = notesEl.value;
    });
    notesCard.appendChild(notesLabel);
    notesCard.appendChild(notesEl);

    panel.appendChild(timerCard);
    panel.appendChild(musicCard);
    panel.appendChild(soundCard);
    panel.appendChild(notesCard);

    body.appendChild(stageEl);
    body.appendChild(panel);

    shell.appendChild(header);
    shell.appendChild(body);

    overlayEl.appendChild(backdrop);
    overlayEl.appendChild(shell);

    if (!hasRealShell && document.body && typeof document.body.appendChild === "function") {
      document.body.appendChild(overlayEl);
    }

    return overlayEl;
  }

  function updateCanvasScale() {
    if (!canvasEl) return;
    const vw = (Cal.pixelWorld && Cal.pixelWorld.VIRTUAL_W) || 208;
    const vh = (Cal.pixelWorld && Cal.pixelWorld.VIRTUAL_H) || 104;
    const winW = (typeof window !== "undefined" && Number.isFinite(window.innerWidth)) ? window.innerWidth : 1024;
    const winH = (typeof window !== "undefined" && Number.isFinite(window.innerHeight)) ? window.innerHeight : 768;

    let maxW = Math.max(vw, winW - 48);
    let maxH = Math.max(vh, Math.floor(winH * 0.56));
    if (stageEl && typeof stageEl.clientWidth === "number" && stageEl.clientWidth > 0) {
      maxW = Math.max(vw, stageEl.clientWidth - 16);
    }
    if (stageEl && typeof stageEl.clientHeight === "number" && stageEl.clientHeight > 0) {
      maxH = Math.max(vh, stageEl.clientHeight - 16);
    }

    const scale = Math.max(1, Math.floor(Math.min(maxW / vw, maxH / vh)));
    canvasEl.style.width = (vw * scale) + "px";
    canvasEl.style.height = (vh * scale) + "px";
    canvasEl.style.imageRendering = "pixelated";
  }

  function stopTick() {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    running = false;
    lastTickMs = 0;
  }

  function syncTimerUI() {
    if (timerDisplayEl) {
      timerDisplayEl.textContent = formatMMSS(remainingSeconds);
    }
    if (toggleBtnEl) {
      toggleBtnEl.textContent = running ? "Tạm dừng" : "Bắt đầu";
      toggleBtnEl.setAttribute("aria-pressed", running ? "true" : "false");
    }
    for (let i = 0; i < modeButtons.length; i++) {
      const btn = modeButtons[i];
      const active = btn.dataset.focusMode === mode;
      if (btn.classList) btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    if (eventLabelEl) {
      if (mode === "event") {
        if (activeEvent) {
          eventLabelEl.textContent = activeEvent.title + " (" + activeEvent.start + "–" + activeEvent.end + ")";
        } else {
          eventLabelEl.textContent = "Không có sự kiện sắp tới hôm nay (mặc định 25p)";
        }
      } else {
        const previewEv = activeEvent || findTargetEventForToday();
        eventLabelEl.textContent = previewEv
          ? ("Sự kiện tiếp theo: " + previewEv.title + " (" + previewEv.start + ")")
          : "Không gian tập trung yên tĩnh";
      }
    }
  }

  function syncAudioUI() {
    const audioState = (Cal.audio && typeof Cal.audio.getState === "function")
      ? Cal.audio.getState()
      : { masterEnabled: false, supported: false, channels: { rain: 0.45, campfire: 0.4, brown: 0.25 } };
    const ch = audioState.channels || {};

    if (audioToggleEl) {
      audioToggleEl.setAttribute("aria-pressed", audioState.masterEnabled ? "true" : "false");
      if (audioToggleEl.classList) audioToggleEl.classList.toggle("active", Boolean(audioState.masterEnabled));
    }
    if (audioToggleLabelEl) {
      audioToggleLabelEl.textContent = audioState.masterEnabled ? "Âm thanh nền: Bật" : "Âm thanh nền: Tắt";
    }
    if (audioIconEl) {
      renderIcon(audioIconEl, audioState.masterEnabled ? "volume" : "volume-mute", audioState.masterEnabled ? "🔊" : "🔇");
    }

    function setSlider(input, val) {
      if (!input) return;
      const num = typeof val === "number" && isFinite(val) ? val : 0;
      input.value = String(num);
      if (input.parentNode && input.parentNode.querySelector) {
        const valSpan = input.parentNode.querySelector(".focus-slider-val");
        if (valSpan) valSpan.textContent = Math.round(num * 100) + "%";
      }
    }

    setSlider(volRainEl, ch.rain);
    setSlider(volCampfireEl, ch.campfire);
    setSlider(volBrownEl, ch.brown);

    if (sfxToggleEl) {
      const settings = (Cal.store && typeof Cal.store.getSettings === "function") ? (Cal.store.getSettings() || {}) : {};
      sfxToggleEl.checked = settings.soundSfx !== false;
    }

    // Sync Background Music UI
    const m = (Cal.audio && typeof Cal.audio.getMusicState === "function")
      ? Cal.audio.getMusicState()
      : { enabled: false, volume: 0.45, sourceType: "preset", presetId: "lofi-rain", title: "Brushstrokes & Rain (Lo-Fi)", youtubeId: null };
    if (musicToggleEl) {
      musicToggleEl.setAttribute("aria-pressed", m.enabled ? "true" : "false");
      if (musicToggleEl.classList) musicToggleEl.classList.toggle("active", Boolean(m.enabled));
    }
    if (musicToggleLabelEl) {
      musicToggleLabelEl.textContent = m.enabled ? "Nhạc nền: Đang phát" : "Nhạc nền: Tắt";
    }
    if (musicIconEl) {
      renderIcon(musicIconEl, m.enabled ? "volume" : "volume-mute", m.enabled ? "♫" : "♪");
    }
    if (musicNowPlayingEl) {
      musicNowPlayingEl.textContent = m.title || "Lo-Fi Tập trung";
    }
    for (let i = 0; i < musicPresetButtons.length; i++) {
      const btn = musicPresetButtons[i];
      const active = m.sourceType === "preset" && btn.dataset.musicPreset === m.presetId;
      if (btn.classList) btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    if (musicVolEl) {
      musicVolEl.value = String(typeof m.volume === "number" ? m.volume : 0.45);
    }
    if (musicVolValEl) {
      musicVolValEl.textContent = Math.round((typeof m.volume === "number" ? m.volume : 0.45) * 100) + "%";
    }
    if (ytWrapEl && ytWrapEl.classList) {
      const showYt = m.sourceType === "youtube" && Boolean(m.youtubeId);
      ytWrapEl.classList.toggle("hidden", !showYt);
    }
  }

  function selectMode(nextMode) {
    stopTick();
    mode = (nextMode === "50" || nextMode === "event") ? nextMode : "25";
    elapsedSeconds = 0;

    if (mode === "event") {
      activeEvent = findTargetEventForToday();
      totalSeconds = activeEvent ? activeEvent.durationSec : DEFAULT_MODES["25"];
    } else {
      activeEvent = findTargetEventForToday();
      totalSeconds = DEFAULT_MODES[mode];
    }
    remainingSeconds = totalSeconds;
    syncTimerUI();
  }

  function startTimer() {
    if (running) return;
    if (remainingSeconds <= 0) {
      remainingSeconds = totalSeconds;
      elapsedSeconds = 0;
    }
    running = true;
    lastTickMs = Date.now();
    tickTimer = setInterval(function () {
      const now = Date.now();
      const deltaSec = Math.max(1, Math.floor((now - lastTickMs) / 1000));
      lastTickMs += deltaSec * 1000;

      const step = Math.min(remainingSeconds, deltaSec);
      remainingSeconds = Math.max(0, remainingSeconds - step);
      elapsedSeconds += step;

      syncTimerUI();
      if (remainingSeconds <= 0) {
        finishSession(true);
      }
    }, 1000);
    syncTimerUI();
  }

  function pauseTimer() {
    stopTick();
    syncTimerUI();
  }

  function resetTimer() {
    stopTick();
    elapsedSeconds = 0;
    if (mode === "event") {
      activeEvent = findTargetEventForToday();
      totalSeconds = activeEvent ? activeEvent.durationSec : DEFAULT_MODES["25"];
    } else {
      totalSeconds = DEFAULT_MODES[mode] || DEFAULT_MODES["25"];
    }
    remainingSeconds = totalSeconds;
    syncTimerUI();
  }

  function finishSession(isAutoComplete) {
    stopTick();
    const isReadOnly = Boolean(Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly());

    if (elapsedSeconds >= 60) {
      const mins = Math.max(1, Math.round(elapsedSeconds / 60));
      if (isReadOnly) {
        if (Cal.toast && typeof Cal.toast.show === "function") {
          Cal.toast.show("Chế độ chỉ đọc — không thể lưu " + mins + " phút tập trung.", { type: "info" });
        }
      } else {
        const todayISO = getTodayISO();
        let saved = null;
        if (Cal.store && typeof Cal.store.logFocusMinutes === "function") {
          saved = Cal.store.logFocusMinutes(todayISO, mins);
        }
        elapsedSeconds = 0;
        if (Cal.audio && typeof Cal.audio.playSfx === "function") {
          Cal.audio.playSfx("chime");
        }
        if (Cal.toast && typeof Cal.toast.show === "function") {
          if (saved !== null) {
            Cal.toast.show(
              (isAutoComplete ? "Hoàn thành phiên! " : "Đã lưu ") + mins + " phút tập trung.",
              { type: "success" }
            );
          } else {
            Cal.toast.show("Không lưu được phút tập trung.", { type: "error" });
          }
        }
      }
    } else if (!isAutoComplete) {
      if (Cal.toast && typeof Cal.toast.show === "function") {
        Cal.toast.show("Phiên tập trung cần ít nhất 1 phút để lưu.", { type: "info" });
      }
    }

    if (isAutoComplete) {
      remainingSeconds = totalSeconds;
      elapsedSeconds = 0;
    }
    syncTimerUI();
  }

  function mountWorld() {
    destroyWorld();
    if (Cal.pixelWorld && typeof Cal.pixelWorld.mount === "function" && canvasEl) {
      worldController = Cal.pixelWorld.mount(canvasEl, getWorldContext());
    }
  }

  function destroyWorld() {
    if (worldController && typeof worldController.destroy === "function") {
      worldController.destroy();
    }
    worldController = null;
  }

  function init(nextHooks) {
    hooks = Object.assign({}, hooks, nextHooks || {});
  }

  function getPlayingAudioSummary() {
    if (!Cal.audio) return null;
    const a = typeof Cal.audio.getState === "function" ? Cal.audio.getState() : null;
    const m = typeof Cal.audio.getMusicState === "function" ? Cal.audio.getMusicState() : (a && a.music) || null;
    const musicPlaying = Boolean(m && (m.enabled || m.playing));
    const ch = (a && a.channels) || {};
    const ambientPlaying = Boolean(
      a && a.masterEnabled && ((ch.rain || 0) > 0 || (ch.campfire || 0) > 0 || (ch.brown || 0) > 0)
    );
    if (!musicPlaying && !ambientPlaying) return null;
    let label;
    if (musicPlaying && ambientPlaying) {
      label = (m.title || "Nhạc nền") + " + Âm thanh nền";
    } else if (musicPlaying) {
      label = m.title || "Nhạc nền đang phát";
    } else {
      label = "Âm thanh nền đang phát";
    }
    return { musicPlaying: musicPlaying, ambientPlaying: ambientPlaying, label: label };
  }

  function ensureAudioPill() {
    if (audioPillEl) return audioPillEl;
    audioPillEl = createEl("div", "focus-audio-pill hidden", "focus-audio-pill");
    audioPillEl.setAttribute("role", "region");
    audioPillEl.setAttribute("aria-label", "Điều khiển nhạc và âm thanh nền");
    audioPillEl.setAttribute("aria-hidden", "true");
    audioPillEl.style.position = "fixed";
    audioPillEl.style.right = "16px";
    audioPillEl.style.bottom = "40px";
    audioPillEl.style.zIndex = "45";
    audioPillEl.style.display = "none";
    audioPillEl.style.alignItems = "center";
    audioPillEl.style.gap = "8px";
    audioPillEl.style.padding = "6px 10px";
    audioPillEl.style.borderRadius = "999px";
    audioPillEl.style.background = "var(--surface-elevated, rgba(20, 24, 34, 0.92))";
    audioPillEl.style.color = "var(--text, #eef2ff)";
    audioPillEl.style.border = "1px solid var(--border, rgba(255, 255, 255, 0.16))";
    audioPillEl.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.35)";
    audioPillEl.style.fontSize = "12px";
    audioPillEl.style.maxWidth = "calc(100vw - 32px)";

    const iconEl = createEl("span", "focus-audio-pill-icon");
    iconEl.setAttribute("aria-hidden", "true");
    renderIcon(iconEl, "volume", "♪");

    audioPillLabelEl = createEl("span", "focus-audio-pill-label", "focus-audio-pill-label");
    audioPillLabelEl.style.maxWidth = "180px";
    audioPillLabelEl.style.overflow = "hidden";
    audioPillLabelEl.style.textOverflow = "ellipsis";
    audioPillLabelEl.style.whiteSpace = "nowrap";

    const openBtn = createEl("button", "btn btn-xs focus-audio-pill-open", "focus-audio-pill-open");
    openBtn.type = "button";
    openBtn.textContent = "Tập trung";
    openBtn.setAttribute("aria-label", "Mở lại chế độ Tập trung");
    openBtn.addEventListener("click", function () {
      open();
    });

    const stopBtn = createEl("button", "btn btn-xs focus-audio-pill-stop", "focus-audio-pill-stop");
    stopBtn.type = "button";
    stopBtn.textContent = "Dừng";
    stopBtn.setAttribute("aria-label", "Dừng nhạc và âm thanh nền");
    stopBtn.addEventListener("click", function () {
      if (Cal.audio) {
        if (typeof Cal.audio.setMusicEnabled === "function") Cal.audio.setMusicEnabled(false);
        if (typeof Cal.audio.setMasterEnabled === "function") Cal.audio.setMasterEnabled(false);
      }
      audioPillActive = false;
      syncAudioUI();
      syncAudioPill();
    });

    audioPillEl.appendChild(iconEl);
    audioPillEl.appendChild(audioPillLabelEl);
    audioPillEl.appendChild(openBtn);
    audioPillEl.appendChild(stopBtn);

    if (document.body && typeof document.body.appendChild === "function") {
      document.body.appendChild(audioPillEl);
    }
    return audioPillEl;
  }

  function detachAudioSubscription() {
    if (unsubscribeAudio) {
      unsubscribeAudio();
      unsubscribeAudio = null;
    }
  }

  function syncAudioPill() {
    const summary = (!opened && audioPillActive) ? getPlayingAudioSummary() : null;
    if (summary) {
      const pill = ensureAudioPill();
      if (audioPillLabelEl) audioPillLabelEl.textContent = summary.label;
      setHiddenState(pill, false);
      pill.style.display = "inline-flex";
      if (!unsubscribeAudio && Cal.audio && typeof Cal.audio.subscribe === "function") {
        unsubscribeAudio = Cal.audio.subscribe(function () {
          syncAudioPill();
        });
      }
    } else {
      audioPillActive = false;
      detachAudioSubscription();
      if (audioPillEl) {
        setHiddenState(audioPillEl, true);
        audioPillEl.style.display = "none";
      }
    }
  }

  function open(opts) {
    audioPillActive = false;
    syncAudioPill();
    ensureOverlay();
    setHiddenState(overlayEl, false);
    if (!opened) releaseTrap = Cal.dialog.trap(overlayEl); // trước onFocusChange: lúc đó nút mở còn đang giữ focus
    opened = true;

    if (opts && opts.mode) {
      selectMode(opts.mode);
    } else if (!running) {
      activeEvent = findTargetEventForToday();
      if (mode === "event") {
        totalSeconds = activeEvent ? activeEvent.durationSec : DEFAULT_MODES["25"];
        remainingSeconds = totalSeconds;
      }
    }

    if (notesEl) {
      notesEl.value = notesDraft;
    }

    syncTimerUI();
    syncAudioUI();
    if (!savedLocalMusicRestored) {
      savedLocalMusicRestored = true;
      idbLoadLocalMusic().then(function (rec) {
        if (rec && rec.blob) {
          savedLocalMusicRec = rec;
          if (musicSavedPlayBtnEl) {
            musicSavedPlayBtnEl.textContent = "▶ " + String(rec.name || "Nhạc đã lưu").slice(0, 18);
            if (musicSavedPlayBtnEl.classList) musicSavedPlayBtnEl.classList.remove("hidden");
          }
        }
      });
    }
    updateCanvasScale();
    mountWorld();
    if (hooks && typeof hooks.onFocusChange === "function") {
      hooks.onFocusChange(true);
    }

    if (!resizeHandler && typeof window !== "undefined" && typeof window.addEventListener === "function") {
      resizeHandler = function () {
        if (opened) updateCanvasScale();
      };
      window.addEventListener("resize", resizeHandler);
    }

    if (!keydownHandler && typeof document !== "undefined" && typeof document.addEventListener === "function") {
      keydownHandler = function (e) {
        if (!opened) return;
        if (e.key === "Escape") {
          if (hooks && typeof hooks.isOtherDialogOpen === "function" && hooks.isOtherDialogOpen()) return;
          if (hooks && typeof hooks.isCommandPaletteOpen === "function" && hooks.isCommandPaletteOpen()) return;
          // Focus đang ở trong lớp này thì nó là lớp trên cùng, kể cả khi mở chồng lên một modal.
          const onTop = overlayEl.contains(document.activeElement);
          if (!onTop) {
            if (typeof document.querySelectorAll === "function") {
              const modals = document.querySelectorAll('[aria-modal="true"]');
              for (let i = 0; i < modals.length; i++) {
                const m = modals[i];
                if (m && m !== overlayEl && m.parentNode && (!m.classList || !m.classList.contains("hidden"))) {
                  return;
                }
              }
            }
            if (typeof document.querySelector === "function") {
              if (document.querySelector("#cmdk-overlay:not(.hidden)") || document.querySelector("#modal-root:not(.hidden)")) {
                return;
              }
            } else if (typeof document.getElementById === "function") {
              const cmdkEl = document.getElementById("cmdk-overlay");
              const modalEl = document.getElementById("modal-root");
              if ((cmdkEl && cmdkEl.parentNode && cmdkEl.classList && !cmdkEl.classList.contains("hidden")) ||
                  (modalEl && modalEl.parentNode && modalEl.classList && !modalEl.classList.contains("hidden"))) {
                return;
              }
            }
          }
          if (typeof e.preventDefault === "function") e.preventDefault();
          if (typeof e.stopPropagation === "function") e.stopPropagation();
          close();
        }
      };
      document.addEventListener("keydown", keydownHandler, true);
    }

    if (!unsubscribeStore && Cal.store && typeof Cal.store.subscribe === "function") {
      unsubscribeStore = Cal.store.subscribe(function () {
        if (!opened) return;
        if (worldController && typeof worldController.setState === "function") {
          worldController.setState(getWorldContext());
        }
        syncAudioUI();
      });
    }

    if (toggleBtnEl && typeof toggleBtnEl.focus === "function") {
      toggleBtnEl.focus();
    }
  }

  function close() {
    if (!opened && (!overlayEl || (overlayEl.classList && overlayEl.classList.contains("hidden")))) {
      destroyWorld();
      return;
    }
    opened = false;
    stopTick();
    destroyWorld();
    if (hooks && typeof hooks.onFocusChange === "function") {
      hooks.onFocusChange(false);
    }

    if (overlayEl) {
      setHiddenState(overlayEl, true);
    }

    if (unsubscribeStore) {
      unsubscribeStore();
      unsubscribeStore = null;
    }
    if (resizeHandler && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("resize", resizeHandler);
    }
    resizeHandler = null;

    if (keydownHandler && typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("keydown", keydownHandler, true);
    }
    keydownHandler = null;

    // Sau onFocusChange(false): lịch phải hiện lại rồi nút mở mới nhận focus được.
    if (releaseTrap) releaseTrap();
    releaseTrap = null;

    audioPillActive = Boolean(getPlayingAudioSummary());
    syncAudioPill();
  }

  function isOpen() {
    return opened;
  }

  Cal.focus = {
    init: init,
    open: open,
    close: close,
    isOpen: isOpen
  };
})();
