// Wave 2.1 Task 2G: Âm thanh và lịch âm (lunar new-moon loop, audio lifecycle & loop crossfade, focus decoupling & music pill).
const fs = require("fs");
const path = require("path");
const { mkClock, tick } = require("../helpers.js");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;

  // ==================== 1. LUNAR ====================

  test("2G Lunar: 07/05/2054 is 30/3 and 09/04/2062 has valid day 1..30", function () {
    const { Cal } = fresh(EMPTY);
    const d2054 = Cal.lunar.solarToLunar(7, 5, 2054);
    assert(d2054 !== null, "07/05/2054 should convert");
    assertEqual(d2054.day, 30, "07/05/2054 lunar day");
    assertEqual(d2054.month, 3, "07/05/2054 lunar month");
    assertEqual(d2054.year, 2054, "07/05/2054 lunar year");

    const d2062 = Cal.lunar.solarToLunar(9, 4, 2062);
    assert(d2062 !== null, "09/04/2062 should convert");
    assert(d2062.day >= 1 && d2062.day <= 30, "09/04/2062 day in 1..30, got " + d2062.day);
    assert(d2062.month >= 1 && d2062.month <= 12, "09/04/2062 month in 1..12, got " + d2062.month);
    assertEqual(d2062.day, 30, "09/04/2062 lunar day");
    assertEqual(d2062.month, 2, "09/04/2062 lunar month");
  });

  test("2G Lunar: every date 1900-01-01..2199-12-31 has day 1..30, month 1..12, and contiguous progression", function () {
    const { Cal } = fresh(EMPTY);
    const daysInMonth = function (y, m) {
      if (m === 2) return ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : 28;
      return (m === 4 || m === 6 || m === 9 || m === 11) ? 30 : 31;
    };
    let prevDay = null;
    let total = 0;
    for (let y = 1900; y <= 2199; y++) {
      for (let m = 1; m <= 12; m++) {
        const maxD = daysInMonth(y, m);
        for (let d = 1; d <= maxD; d++) {
          const l = Cal.lunar.solarToLunar(d, m, y);
          assert(l !== null, "null lunar for " + y + "-" + m + "-" + d);
          if (l.day < 1 || l.day > 30) {
            throw new Error("invalid lunar day " + l.day + " at " + d + "/" + m + "/" + y);
          }
          if (l.month < 1 || l.month > 12) {
            throw new Error("invalid lunar month " + l.month + " at " + d + "/" + m + "/" + y);
          }
          if (prevDay !== null) {
            const okStep = (l.day === prevDay + 1) || (l.day === 1 && (prevDay === 29 || prevDay === 30));
            if (!okStep) {
              throw new Error("discontinuous lunar day " + prevDay + " -> " + l.day + " at " + d + "/" + m + "/" + y);
            }
          }
          prevDay = l.day;
          total++;
        }
      }
    }
    assert(total > 109000, "scanned full 300-year span");
  });

  test("2G Lunar: 12 Tết Nguyên Đán dates (1968-2033) remain exact", function () {
    const { Cal } = fresh(EMPTY);
    const tets = [
      ["1968-01-29", 1968],
      ["1985-01-21", 1985],
      ["2000-02-05", 2000],
      ["2007-02-17", 2007],
      ["2012-01-23", 2012],
      ["2020-01-25", 2020],
      ["2023-01-22", 2023],
      ["2024-02-10", 2024],
      ["2025-01-29", 2025],
      ["2026-02-17", 2026],
      ["2030-02-02", 2030],
      ["2033-01-31", 2033]
    ];
    tets.forEach(function (pair) {
      const l = Cal.lunar.fromISODate(pair[0]);
      assert(l && l.day === 1 && l.month === 1 && l.year === pair[1] && l.leap === false,
        "Tết " + pair[1] + " at " + pair[0] + " got " + JSON.stringify(l));
    });
  });

  // ==================== 2. AUDIO ====================

  function createMockAudioEnv(opts) {
    const env = fresh(EMPTY);
    const cfg = opts || {};
    const clock = cfg.clock || null;
    if (clock) {
      env.sandbox.setTimeout = clock.setTimeout;
      env.sandbox.clearTimeout = clock.clearTimeout;
      env.window.setTimeout = clock.setTimeout;
      env.window.clearTimeout = clock.clearTimeout;
    }

    const createdBuffers = [];
    const createdSources = [];
    const createdOscs = [];
    let ctxInstance = null;

    function FakeParam(initial) {
      this.value = initial || 0;
      this.ramps = [];
    }
    FakeParam.prototype.cancelScheduledValues = function () {};
    FakeParam.prototype.setValueAtTime = function (v) { this.value = v; };
    FakeParam.prototype.linearRampToValueAtTime = function (v) { this.ramps.push(v); this.value = v; };

    function FakeAudioContext() {
      this.currentTime = 1.0;
      this.sampleRate = cfg.sampleRate || 44100;
      this.state = "running";
      this.destination = {};
      this.suspendCalls = 0;
      this.resumeCalls = 0;
      ctxInstance = this;
    }
    FakeAudioContext.prototype.resume = function () {
      this.resumeCalls++;
      this.state = "running";
      return Promise.resolve();
    };
    FakeAudioContext.prototype.suspend = function () {
      this.suspendCalls++;
      this.state = "suspended";
      return Promise.resolve();
    };
    FakeAudioContext.prototype.createGain = function () {
      return { gain: new FakeParam(1), connect: function () {}, disconnect: function () {} };
    };
    FakeAudioContext.prototype.createBuffer = function (ch, len, sr) {
      const channels = [];
      for (let i = 0; i < ch; i++) channels.push(new Float32Array(len));
      const buf = {
        numberOfChannels: ch,
        length: len,
        sampleRate: sr || this.sampleRate,
        duration: len / (sr || this.sampleRate),
        getChannelData: function (i) { return channels[i]; }
      };
      createdBuffers.push(buf);
      return buf;
    };
    FakeAudioContext.prototype.createBufferSource = function () {
      const src = {
        buffer: null,
        loop: false,
        started: false,
        stopped: false,
        connected: false,
        connect: function () { this.connected = true; },
        disconnect: function () { this.connected = false; },
        start: function () { this.started = true; },
        stop: function () { this.stopped = true; }
      };
      createdSources.push(src);
      return src;
    };
    FakeAudioContext.prototype.createBiquadFilter = function () {
      return { type: "lowpass", frequency: new FakeParam(1000), Q: new FakeParam(1), connect: function () {}, disconnect: function () {} };
    };
    FakeAudioContext.prototype.createOscillator = function () {
      const osc = {
        type: "sine",
        frequency: new FakeParam(440),
        onended: null,
        connect: function () {},
        disconnect: function () {},
        start: function () {},
        stop: function () {}
      };
      createdOscs.push(osc);
      return osc;
    };
    if (cfg.decodeAudioData) {
      FakeAudioContext.prototype.decodeAudioData = cfg.decodeAudioData;
    }

    env.window.AudioContext = FakeAudioContext;
    return Object.assign(env, {
      getCtx: function () { return ctxInstance; },
      createdBuffers: createdBuffers,
      createdSources: createdSources,
      createdOscs: createdOscs
    });
  }

  test("2G Audio: YouTube postMessage targets https://www.youtube-nocookie.com and queues commands until iframe load", function () {
    const { Cal, document } = fresh(EMPTY);
    const messages = [];
    const iframe = document.createElement("iframe");
    iframe.src = "";
    iframe.contentWindow = {
      postMessage: function (payload, targetOrigin) {
        messages.push({ payload: JSON.parse(payload), targetOrigin: targetOrigin });
      }
    };

    Cal.audio.attachYouTubeIframe(iframe);
    const res = Cal.audio.setMusicYouTube("https://youtu.be/jfKfPfyJRdk", true);
    assertEqual(res.ok, true, "valid YouTube URL");
    assert(iframe.src.indexOf("https://www.youtube-nocookie.com/embed/jfKfPfyJRdk") === 0, "embed src set");
    assertEqual(messages.length, 0, "no postMessage fired before iframe load");

    // Change volume before load: should coalesce and remain queued
    Cal.audio.setMusicVolume(0.75);
    assertEqual(messages.length, 0, "still queued before iframe load");

    // Fire iframe load -> queued volume command flushed with strict origin
    iframe.dispatchEvent({ type: "load" });
    assert(messages.length >= 1, "queued commands delivered on load");
    messages.forEach(function (m) {
      assertEqual(m.targetOrigin, "https://www.youtube-nocookie.com", "strict targetOrigin, never '*'");
    });
    const volCmd = messages.filter(function (m) { return m.payload.func === "setVolume"; });
    assertEqual(volCmd.length, 1, "coalesced to single setVolume");
    assertEqual(volCmd[0].payload.args[0], 75, "latest volume 75 delivered on load");

    // After load, subsequent commands fire immediately with strict origin
    Cal.audio.setMusicVolume(0.3);
    assertEqual(messages[messages.length - 1].payload.func, "setVolume", "immediate setVolume after load");
    assertEqual(messages[messages.length - 1].payload.args[0], 30, "volume 30 sent");
    assertEqual(messages[messages.length - 1].targetOrigin, "https://www.youtube-nocookie.com", "strict origin after load");

    // Switching to another video resets readiness until new load fires
    const beforeSwitch = messages.length;
    Cal.audio.setMusicYouTube("5qap5aO4i9A", true);
    assertEqual(messages.length, beforeSwitch, "no postMessage before new video load");
    iframe.dispatchEvent({ type: "load" });
    assert(messages.length > beforeSwitch, "commands flushed after second video load");
    assertEqual(messages[messages.length - 1].targetOrigin, "https://www.youtube-nocookie.com", "strict origin on second video");

    // Re-attaching iframe cleans up old load listener (no stale delivery)
    const afterSecond = messages.length;
    Cal.audio.attachYouTubeIframe(null);
    iframe.dispatchEvent({ type: "load" });
    assertEqual(messages.length, afterSecond, "old iframe load listener removed");
  });

  test("2G Audio: rapid on -> off -> on during studio fetch/decode still swaps to real AudioBufferSourceNode", async function () {
    const deferreds = {};
    function makeDeferred() {
      let resolve, reject;
      const promise = new Promise(function (res, rej) { resolve = res; reject = rej; });
      return { promise: promise, resolve: resolve, reject: reject };
    }

    const env = createMockAudioEnv({
      decodeAudioData: function (arrBuf) {
        return Promise.resolve({ _isReal: true, tag: arrBuf.tag, duration: 10 });
      }
    });

    env.sandbox.fetch = function (url) {
      if (!deferreds[url]) deferreds[url] = makeDeferred();
      return deferreds[url].promise.then(function () {
        return {
          ok: true,
          arrayBuffer: function () { return Promise.resolve({ tag: url }); }
        };
      });
    };

    // Case 1: Rapid on -> off -> on synchronously while fetches are in flight
    env.Cal.audio.setMasterEnabled(true);
    await tick();
    env.Cal.audio.setMasterEnabled(false);
    env.Cal.audio.setMasterEnabled(true);

    // Resolve all pending studio audio fetches
    Object.keys(deferreds).forEach(function (url) { deferreds[url].resolve(); });
    await tick();
    await tick();
    await tick();

    const activeReal1 = env.createdSources.filter(function (s) {
      return s.buffer && s.buffer._isReal === true && s.started && !s.stopped;
    });
    assertEqual(activeReal1.length, 3, "all 3 channels upgraded to real buffers after rapid sync toggle");

    // Case 2: on -> off -> wait past teardown (>110ms) -> on while fetch is STILL pending
    const deferreds2 = {};
    const clock = mkClock();
    const env2 = createMockAudioEnv({
      clock: clock,
      decodeAudioData: function (arrBuf) {
        return Promise.resolve({ _isReal: true, tag: arrBuf.tag, duration: 10 });
      }
    });
    env2.sandbox.fetch = function (url) {
      if (!deferreds2[url]) deferreds2[url] = makeDeferred();
      return deferreds2[url].promise.then(function () {
        return {
          ok: true,
          arrayBuffer: function () { return Promise.resolve({ tag: url }); }
        };
      });
    };

    env2.Cal.audio.setMasterEnabled(true);
    clock.advance(10);
    env2.Cal.audio.setMasterEnabled(false);
    clock.advance(200); // triggers teardownGraph() while fetch is still in flight
    env2.Cal.audio.setMasterEnabled(true);
    clock.advance(10);

    Object.keys(deferreds2).forEach(function (url) { deferreds2[url].resolve(); });
    await tick();
    await tick();
    await tick();

    const activeReal2 = env2.createdSources.filter(function (s) {
      return s.buffer && s.buffer._isReal === true && s.started && !s.stopped;
    });
    assertEqual(activeReal2.length, 3, "all 3 channels upgraded to real buffers after teardown-and-reopen toggle");
  });

  test("2G Audio: AudioContext.suspend() fires after 3000ms of silence and cancels if sound resumes early", function () {
    const clock = mkClock();
    const env = createMockAudioEnv({ clock: clock });

    // Start ambient -> running
    env.Cal.audio.setMasterEnabled(true);
    const ctx = env.getCtx();
    assert(ctx !== null, "AudioContext created");
    assertEqual(ctx.state, "running", "running when active");
    assertEqual(ctx.suspendCalls, 0, "not suspended while active");

    // Turn off ambient -> should suspend after exactly 3000ms
    env.Cal.audio.setMasterEnabled(false);
    clock.advance(2999);
    assertEqual(ctx.suspendCalls, 0, "not suspended before 3000ms");
    clock.advance(1);
    assertEqual(ctx.suspendCalls, 1, "suspended at 3000ms of silence");
    assertEqual(ctx.state, "suspended", "state is suspended");

    // Re-enable -> resumes immediately
    env.Cal.audio.setMasterEnabled(true);
    assertEqual(ctx.state, "running", "resumed when re-enabled");
    assert(ctx.resumeCalls >= 1, "resume() called");

    // Mute all 3 channels to 0 while masterEnabled is true -> silence timer starts
    env.Cal.audio.setChannelVolume("rain", 0);
    env.Cal.audio.setChannelVolume("campfire", 0);
    env.Cal.audio.setChannelVolume("brown", 0);
    clock.advance(2000);
    assertEqual(ctx.suspendCalls, 1, "not yet suspended at 2000ms");

    // Resume a channel before 3000ms -> timer must be cancelled
    env.Cal.audio.setChannelVolume("rain", 0.5);
    clock.advance(5000);
    assertEqual(ctx.suspendCalls, 1, "suspend cancelled when channel became active");
    assertEqual(ctx.state, "running", "still running");

    // Mute again -> suspends after 3000ms
    env.Cal.audio.setChannelVolume("rain", 0);
    clock.advance(3000);
    assertEqual(ctx.suspendCalls, 2, "suspended after all channels muted for 3000ms");
    assertEqual(ctx.state, "suspended", "state suspended again");

    // Raising a channel volume wakes context back up
    env.Cal.audio.setChannelVolume("campfire", 0.4);
    assertEqual(ctx.state, "running", "resumed when channel volume raised");

    // Turn off ambient, wait for suspend, play SFX -> wakes context, then suspends again after SFX + 3000ms
    env.Cal.audio.setMasterEnabled(false);
    clock.advance(3000);
    assertEqual(ctx.suspendCalls, 3, "suspended after master off");
    env.Cal.audio.playSfx("check");
    assertEqual(ctx.state, "running", "SFX resumes suspended context");
    clock.advance(3500);
    assertEqual(ctx.suspendCalls, 4, "suspends again after SFX finishes + 3000ms silence");
  });

  test("2G Audio: crossfadeLoopEdges produces smooth brown-noise loop seam without large jump", function () {
    for (let trial = 0; trial < 8; trial++) {
      const env = createMockAudioEnv({ sampleRate: 8000 });
      env.Cal.audio.setMasterEnabled(true);

      // Brown buffer is 3.0s * 8000 = 24000 samples, 2 channels
      const brownBuf = env.createdBuffers.find(function (b) {
        return b.numberOfChannels === 2 && b.length === 24000;
      });
      assert(brownBuf, "captured brown noise buffer");

      for (let ch = 0; ch < 2; ch++) {
        const data = brownBuf.getChannelData(ch);
        const len = data.length;
        const fade = Math.floor(8000 * 0.05); // 400 samples

        // Measure interior step RMS and max in untouched middle region
        let sqSum = 0;
        let count = 0;
        let interiorMax = 0;
        for (let i = fade + 10; i < len - fade - 10; i++) {
          const diff = Math.abs(data[i] - data[i - 1]);
          sqSum += diff * diff;
          count++;
          if (diff > interiorMax) interiorMax = diff;
        }
        const interiorRms = Math.sqrt(sqSum / count);
        const seamStep = Math.abs(data[0] - data[len - 1]);

        assert(
          seamStep <= Math.max(interiorRms * 2.5, interiorMax * 1.5),
          "trial " + trial + " ch " + ch + ": seam step " + seamStep.toFixed(5) +
          " too large vs interiorRms=" + interiorRms.toFixed(5) + " interiorMax=" + interiorMax.toFixed(5)
        );

        // Also check no spike anywhere across the fade zone boundaries
        let maxFadeStep = seamStep;
        for (let i = len - fade - 2; i < len; i++) {
          const diff = Math.abs(data[i] - data[i - 1]);
          if (diff > maxFadeStep) maxFadeStep = diff;
        }
        assert(
          maxFadeStep <= Math.max(interiorMax * 2.5, interiorRms * 5),
          "trial " + trial + " ch " + ch + ": max fade step " + maxFadeStep.toFixed(5) +
          " too large vs interiorMax=" + interiorMax.toFixed(5)
        );
      }
      env.Cal.audio.setMasterEnabled(false);
    }
  });

  // ==================== 3. FOCUS ====================

  test("2G Focus: zero Cal.cmdk references in js/focus.js and Escape respects optional hook / other modal", function () {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "js", "focus.js"), "utf8");
    assert(!/\bCal\s*\??\.\s*cmdk\b/.test(src), "js/focus.js must not reference Cal.cmdk");

    const env = fresh(EMPTY);
    let docKeyHandler = null;
    env.document.addEventListener = function (type, fn) {
      if (type === "keydown") docKeyHandler = fn;
    };
    env.document.removeEventListener = function (type, fn) {
      if (type === "keydown" && docKeyHandler === fn) docKeyHandler = null;
    };

    let otherOpen = true;
    env.Cal.focus.init({
      isOtherDialogOpen: function () { return otherOpen; }
    });
    env.Cal.focus.open();
    assertEqual(env.Cal.focus.isOpen(), true, "focus opened");
    assert(typeof docKeyHandler === "function", "keydown handler registered");

    docKeyHandler({ key: "Escape", preventDefault: function () {}, stopPropagation: function () {} });
    assertEqual(env.Cal.focus.isOpen(), true, "Escape ignored while isOtherDialogOpen() is true");

    otherOpen = false;
    docKeyHandler({ key: "Escape", preventDefault: function () {}, stopPropagation: function () {} });
    assertEqual(env.Cal.focus.isOpen(), false, "Escape closes Focus when no other dialog is open");
  });

  test("2G Focus: closing Focus with music or ambient playing shows floating stop/reopen pill and clicking Stop hides it", function () {
    const env = fresh(EMPTY);
    const { Cal, document } = env;

    // 1. Closing Focus with NO audio playing -> pill must NOT be visible
    Cal.focus.open();
    Cal.focus.close();
    const pill0 = document.body.querySelector("#focus-audio-pill");
    assert(!pill0 || pill0.classList.contains("hidden"), "pill hidden when nothing is playing");

    // 2. Open Focus, start background music -> pill hidden while Focus is open
    Cal.focus.open();
    Cal.audio.setMusicPreset("lofi-pixel", true);
    assertEqual(Cal.audio.getMusicState().enabled, true, "music enabled");
    assertEqual(Cal.audio.getMusicState().playing, true, "music playing flag true");
    const pillWhileOpen = document.body.querySelector("#focus-audio-pill");
    assert(!pillWhileOpen || pillWhileOpen.classList.contains("hidden"), "pill hidden while Focus is open");

    // 3. Close Focus while music is playing -> pill appears visibly on document.body
    Cal.focus.close();
    const pill = document.body.querySelector("#focus-audio-pill");
    assert(pill !== null, "floating audio pill attached to document.body");
    assertEqual(pill.classList.contains("hidden"), false, "pill visible when Focus closed with music playing");
    assertEqual(pill.getAttribute("aria-hidden"), "false", "aria-hidden is false");
    assert(pill.style.display !== "none", "pill style.display is not none");

    const label = pill.querySelector("#focus-audio-pill-label");
    assert(label && label.textContent.indexOf("Pixel Quest") !== -1, "pill shows currently playing track title");

    const stopBtn = pill.querySelector("#focus-audio-pill-stop");
    const reopenBtn = pill.querySelector("#focus-audio-pill-open");
    assert(stopBtn && stopBtn.tagName === "BUTTON", "stop button exists");
    assert(stopBtn.getAttribute("aria-label"), "stop button has accessible aria-label");
    assert(reopenBtn && reopenBtn.tagName === "BUTTON", "reopen Focus button exists");

    // 4. Clicking reopen button opens Focus and hides pill
    reopenBtn.dispatchEvent({ type: "click" });
    assertEqual(Cal.focus.isOpen(), true, "reopen button opens Focus");
    assertEqual(pill.classList.contains("hidden"), true, "pill hides when Focus reopens");

    // 5. Close Focus again -> pill reappears; clicking Stop stops music and hides pill
    Cal.focus.close();
    assertEqual(pill.classList.contains("hidden"), false, "pill visible again after closing Focus");
    stopBtn.dispatchEvent({ type: "click" });
    assertEqual(Cal.audio.getMusicState().enabled, false, "clicking Stop pauses/stops music");
    assertEqual(Cal.audio.getMusicState().playing, false, "music playing is false after Stop");
    assertEqual(pill.classList.contains("hidden"), true, "pill hides after clicking Stop");
    assertEqual(pill.getAttribute("aria-hidden"), "true", "aria-hidden true after Stop");

    // 6. Ambient audio playing when Focus closes also shows pill, and Stop stops ambient
    Cal.focus.open();
    Cal.audio.setMasterEnabled(true);
    Cal.focus.close();
    assertEqual(pill.classList.contains("hidden"), false, "pill visible when ambient is playing");
    stopBtn.dispatchEvent({ type: "click" });
    assertEqual(Cal.audio.getState().masterEnabled, false, "clicking Stop turns off ambient");
    assertEqual(pill.classList.contains("hidden"), true, "pill hides after stopping ambient");
  });
};
