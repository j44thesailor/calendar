(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const DEFAULT_VOLUMES = {
    rain: 0.45,
    campfire: 0.4,
    brown: 0.25
  };

  // Real studio ambient recordings (remvze/moodist — Pixabay/CC0), with procedural fallback
  const AMBIENT_URLS = {
    rain: "assets/audio/rain.mp3",
    campfire: "assets/audio/campfire.mp3",
    brown: "assets/audio/brown-noise.wav"
  };

  // Built-in CC0 1.0 Universal (Public Domain) Lo-Fi study tracks (btahir/open-lofi)
  const MUSIC_TRACKS = [
    { id: "lofi-rain", shortTitle: "Rain Lo-Fi", title: "Brushstrokes & Rain (Lo-Fi)", src: "assets/audio/lofi-rain.mp3" },
    { id: "lofi-lamplight", shortTitle: "Lamplight", title: "Chapter By Lamplight (Lo-Fi)", src: "assets/audio/lofi-lamplight.mp3" },
    { id: "lofi-pixel", shortTitle: "Pixel Quest", title: "Pixel Quest Save Point (Lo-Fi)", src: "assets/audio/lofi-pixel.mp3" }
  ];

  const CHANNEL_GAINS = {
    rain: 0.65,
    campfire: 0.78,
    campfireCrackle: 0.52,
    brown: 0.58
  };

  const RAMP_SEC = 0.08;
  const STOP_CLEANUP_MS = 110;
  const IDLE_SUSPEND_MS = 3000;
  const YOUTUBE_ORIGIN = "https://www.youtube-nocookie.com";

  let masterEnabled = false;
  const volumes = {
    rain: DEFAULT_VOLUMES.rain,
    campfire: DEFAULT_VOLUMES.campfire,
    brown: DEFAULT_VOLUMES.brown
  };

  let ctx = null;
  let graph = null;
  let crackleTimer = null;
  let stopTimer = null;
  let suspendTimer = null;
  let activeSfxCount = 0;
  let generation = 0;
  const audioListeners = [];

  // Cached decoded real AudioBuffers per channel (loaded once per session)
  const decodedAmbient = { rain: null, campfire: null, brown: null };
  const loadingAmbientPromises = { rain: null, campfire: null, brown: null };

  // Background Music state (independent of ambient soundscape so user can mix freely!)
  const musicState = {
    enabled: false,
    volume: 0.45,
    sourceType: "preset", // "preset" | "file" | "youtube"
    presetId: MUSIC_TRACKS[0].id,
    title: MUSIC_TRACKS[0].title,
    fileUrl: null,
    fileName: "",
    youtubeId: null
  };
  let musicAudioEl = null;
  let youtubeIframeEl = null;
  let youtubeCurrentEmbedId = null;
  let youtubeIframeLoaded = false;
  let youtubePendingCommands = [];
  let youtubeLoadHandler = null;

  function notifyAudioListeners() {
    if (audioListeners.length === 0) return;
    const snap = audioListeners.slice();
    for (let i = 0; i < snap.length; i++) {
      try { snap[i](); } catch (e) {}
    }
  }

  function subscribe(fn) {
    if (typeof fn !== "function") return function () {};
    audioListeners.push(fn);
    return function unsubscribe() {
      const idx = audioListeners.indexOf(fn);
      if (idx !== -1) audioListeners.splice(idx, 1);
    };
  }

  function isAmbientAudible() {
    return masterEnabled && (volumes.rain > 0 || volumes.campfire > 0 || volumes.brown > 0);
  }

  function isContextActive() {
    return isAmbientAudible() || activeSfxCount > 0;
  }

  function cancelIdleSuspend() {
    if (suspendTimer !== null) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }
  }

  function scheduleIdleSuspend() {
    if (!ctx || typeof ctx.suspend !== "function") return;
    if (isContextActive()) return;
    if (suspendTimer !== null) return;
    suspendTimer = setTimeout(function () {
      suspendTimer = null;
      if (!ctx || isContextActive()) return;
      if (ctx.state === "closed" || ctx.state === "suspended") return;
      try {
        const p = ctx.suspend();
        if (p && typeof p.catch === "function") p.catch(function () {});
      } catch (e) {}
    }, IDLE_SUSPEND_MS);
  }

  function updateIdleSuspend() {
    if (isContextActive()) {
      cancelIdleSuspend();
    } else {
      scheduleIdleSuspend();
    }
  }

  function resumeContextIfNeeded() {
    if (ctx && ctx.state === "suspended" && typeof ctx.resume === "function") {
      try {
        const p = ctx.resume();
        if (p && typeof p.catch === "function") p.catch(function () {});
      } catch (e) {}
    }
  }

  function getAudioCtor() {
    if (typeof window === "undefined") return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function isSupported() {
    return Boolean(getAudioCtor());
  }

  function ensureContext() {
    if (ctx) {
      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        try {
          const p = ctx.resume();
          if (p && typeof p.catch === "function") p.catch(function () {});
        } catch (e) {}
      }
      return ctx;
    }
    const Ctor = getAudioCtor();
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      if (ctx && ctx.state === "suspended" && typeof ctx.resume === "function") {
        const p = ctx.resume();
        if (p && typeof p.catch === "function") p.catch(function () {});
      }
      return ctx;
    } catch (e) {
      ctx = null;
      return null;
    }
  }

  function clamp01(val) {
    if (typeof val !== "number" || !isFinite(val)) return null;
    return Math.max(0, Math.min(1, val));
  }

  function rampGain(param, target, durationSec) {
    if (!ctx || !param) return;
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      try {
        const p = ctx.resume();
        if (p && typeof p.catch === "function") p.catch(function () {});
      } catch (e) {}
    }
    const now = ctx.currentTime;
    const dur = typeof durationSec === "number" ? durationSec : RAMP_SEC;
    try {
      if (typeof param.cancelScheduledValues === "function") {
        param.cancelScheduledValues(now);
      }
      if (typeof param.setValueAtTime === "function") {
        param.setValueAtTime(param.value, now);
      }
      if (typeof param.linearRampToValueAtTime === "function") {
        param.linearRampToValueAtTime(target, now + dur);
      } else {
        param.value = target;
      }
    } catch (e) {
      param.value = target;
    }
  }

  function crossfadeLoopEdges(data, fadeSamples) {
    const len = data.length;
    if (fadeSamples <= 0 || fadeSamples * 2 >= len) return;
    for (let i = 0; i < fadeSamples; i++) {
      const w = 0.5 * (1 - Math.cos((Math.PI * (i + 1)) / (fadeSamples + 1)));
      const tail = data[len - fadeSamples + i];
      const headMirror = data[fadeSamples - 1 - i];
      data[len - fadeSamples + i] = tail * (1 - w) + headMirror * w;
    }
  }

  function createRainBuffer(audioCtx) {
    const sr = audioCtx.sampleRate || 44100;
    const length = Math.floor(sr * 2.5);
    const channels = 2;
    const buffer = audioCtx.createBuffer(channels, length, sr);
    const fadeSamples = Math.floor(sr * 0.05);
    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        prev = prev * 0.35 + white * 0.65;
        data[i] = prev * 0.7;
      }
      crossfadeLoopEdges(data, fadeSamples);
    }
    return buffer;
  }

  function createRumbleBuffer(audioCtx) {
    const sr = audioCtx.sampleRate || 44100;
    const length = Math.floor(sr * 2.5);
    const buffer = audioCtx.createBuffer(1, length, sr);
    const data = buffer.getChannelData(0);
    const fadeSamples = Math.floor(sr * 0.05);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.85;
    }
    crossfadeLoopEdges(data, fadeSamples);
    return buffer;
  }

  function createCrackleBuffer(audioCtx) {
    const sr = audioCtx.sampleRate || 44100;
    const length = Math.floor(sr * 0.5);
    const buffer = audioCtx.createBuffer(1, length, sr);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  function createBrownBuffer(audioCtx) {
    const sr = audioCtx.sampleRate || 44100;
    const length = Math.floor(sr * 3.0);
    const channels = 2;
    const buffer = audioCtx.createBuffer(channels, length, sr);
    const fadeSamples = Math.floor(sr * 0.05);

    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch);
      let lastOut = 0;
      let sum = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.02 * white) / 1.02;
        data[i] = lastOut;
        sum += lastOut;
      }
      const mean = sum / length;
      let maxAbs = 0;
      for (let i = 0; i < length; i++) {
        data[i] -= mean;
        const a = Math.abs(data[i]);
        if (a > maxAbs) maxAbs = a;
      }
      const scale = maxAbs > 0 ? 0.72 / maxAbs : 1;
      for (let i = 0; i < length; i++) {
        data[i] *= scale;
      }
      crossfadeLoopEdges(data, fadeSamples);
    }
    return buffer;
  }

  function safeStopAndDisconnect(node) {
    if (!node) return;
    if (typeof node.stop === "function") {
      try { node.stop(); } catch (e) {}
    }
    if (typeof node.disconnect === "function") {
      try { node.disconnect(); } catch (e) {}
    }
  }

  function teardownGraph() {
    if (crackleTimer !== null) {
      clearTimeout(crackleTimer);
      crackleTimer = null;
    }
    if (stopTimer !== null) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }
    if (!graph) return;

    const g = graph;
    graph = null;

    if (g.rain) {
      safeStopAndDisconnect(g.rain.source);
      safeStopAndDisconnect(g.rain.realSource);
      safeStopAndDisconnect(g.rain.lfo);
      safeStopAndDisconnect(g.rain.lfoGain);
      safeStopAndDisconnect(g.rain.bandpass);
      safeStopAndDisconnect(g.rain.lowpass);
      safeStopAndDisconnect(g.rain.dropletGain);
      safeStopAndDisconnect(g.rain.gain);
    }
    if (g.campfire) {
      safeStopAndDisconnect(g.campfire.source);
      safeStopAndDisconnect(g.campfire.realSource);
      safeStopAndDisconnect(g.campfire.lowpass);
      safeStopAndDisconnect(g.campfire.gain);
      safeStopAndDisconnect(g.campfire.crackleGain);
    }
    if (g.brown) {
      safeStopAndDisconnect(g.brown.source);
      safeStopAndDisconnect(g.brown.realSource);
      safeStopAndDisconnect(g.brown.gain);
    }
    safeStopAndDisconnect(g.masterGain);
  }

  function triggerCrackleBurst(activeGen) {
    if (!masterEnabled || activeGen !== generation || !ctx || !graph || !graph.campfire) return;
    if (graph.campfire.usingReal) return;
    if (volumes.campfire <= 0.001) return;

    try {
      const now = ctx.currentTime;
      const dur = 0.014 + Math.random() * 0.022;
      const src = ctx.createBufferSource();
      src.buffer = graph.campfire.crackleBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(2200 + Math.random() * 2400, now);
      filter.Q.setValueAtTime(2.0 + Math.random() * 1.5, now);

      const burstGain = ctx.createGain();
      const peak = 0.28 + Math.random() * 0.36;
      burstGain.gain.setValueAtTime(0, now);
      burstGain.gain.linearRampToValueAtTime(peak, now + 0.003);
      burstGain.gain.linearRampToValueAtTime(0, now + dur);

      src.connect(filter);
      filter.connect(burstGain);
      burstGain.connect(graph.campfire.crackleGain);

      const offset = Math.random() * Math.max(0.05, graph.campfire.crackleBuffer.duration - dur - 0.02);
      src.onended = function () {
        safeStopAndDisconnect(src);
        safeStopAndDisconnect(filter);
        safeStopAndDisconnect(burstGain);
      };
      src.start(now, offset, dur + 0.004);
    } catch (e) {}
  }

  function scheduleCrackle(activeGen) {
    if (crackleTimer !== null) {
      clearTimeout(crackleTimer);
      crackleTimer = null;
    }
    if (!masterEnabled || activeGen !== generation || !graph) return;
    if (graph.campfire && graph.campfire.usingReal) return;
    const delayMs = 95 + Math.floor(Math.random() * 340);
    crackleTimer = setTimeout(function () {
      crackleTimer = null;
      if (!masterEnabled || activeGen !== generation || !graph) return;
      if (graph.campfire && graph.campfire.usingReal) return;
      triggerCrackleBurst(activeGen);
      scheduleCrackle(activeGen);
    }, delayMs);
  }

  function swapChannelToRealBuffer(channel, buffer) {
    if (!masterEnabled || !ctx || !graph || !graph[channel] || graph[channel].usingReal || !buffer) return;
    try {
      const ch = graph[channel];
      const now = ctx.currentTime;
      const realSrc = ctx.createBufferSource();
      realSrc.buffer = buffer;
      realSrc.loop = true;
      realSrc.connect(ch.gain);
      realSrc.start(now);

      // Tear down procedural source for this channel cleanly
      safeStopAndDisconnect(ch.source);
      ch.source = null;
      if (channel === "rain") {
        safeStopAndDisconnect(ch.lfo);
        safeStopAndDisconnect(ch.lfoGain);
        safeStopAndDisconnect(ch.bandpass);
        safeStopAndDisconnect(ch.lowpass);
        safeStopAndDisconnect(ch.dropletGain);
        ch.lfo = ch.lfoGain = ch.bandpass = ch.lowpass = ch.dropletGain = null;
      } else if (channel === "campfire") {
        safeStopAndDisconnect(ch.lowpass);
        ch.lowpass = null;
        if (crackleTimer !== null) {
          clearTimeout(crackleTimer);
          crackleTimer = null;
        }
        if (ch.crackleGain) rampGain(ch.crackleGain.gain, 0, RAMP_SEC);
      }
      ch.realSource = realSrc;
      ch.usingReal = true;
    } catch (e) {}
  }

  function loadAndUpgradeAmbientChannel(audioCtx, channel) {
    if (decodedAmbient[channel]) {
      if (ctx === audioCtx) {
        swapChannelToRealBuffer(channel, decodedAmbient[channel]);
      }
      return;
    }
    if (loadingAmbientPromises[channel]) return;
    if (typeof fetch !== "function" || typeof audioCtx.decodeAudioData !== "function") return;
    const url = AMBIENT_URLS[channel];
    if (!url) return;

    const reqPromise = fetch(url)
      .then(function (resp) {
        if (!resp || !resp.ok) throw new Error("audio-fetch-failed");
        return resp.arrayBuffer();
      })
      .then(function (arrBuf) {
        return audioCtx.decodeAudioData(arrBuf);
      })
      .then(function (decoded) {
        if (loadingAmbientPromises[channel] === reqPromise) {
          loadingAmbientPromises[channel] = null;
        }
        if (!decoded) return;
        decodedAmbient[channel] = decoded;
        if (ctx === audioCtx && masterEnabled && graph && graph[channel] && !graph[channel].usingReal) {
          swapChannelToRealBuffer(channel, decoded);
        }
      })
      .catch(function () {
        if (loadingAmbientPromises[channel] === reqPromise) {
          loadingAmbientPromises[channel] = null;
        }
        // Procedural fallback continues seamlessly
      });
    loadingAmbientPromises[channel] = reqPromise;
  }

  function upgradePendingAmbientChannels(audioCtx) {
    if (!masterEnabled || !graph || ctx !== audioCtx) return;
    const channels = ["rain", "campfire", "brown"];
    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i];
      if (graph[ch] && !graph[ch].usingReal) {
        loadAndUpgradeAmbientChannel(audioCtx, ch);
      }
    }
  }

  function buildGraph(audioCtx, activeGen) {
    const now = audioCtx.currentTime;
    const masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0, now);
    masterGain.connect(audioCtx.destination);

    // Rain channel (instant procedural start or cached real studio rain.mp3)
    let rainObj;
    if (decodedAmbient.rain) {
      const rainGain = audioCtx.createGain();
      rainGain.gain.setValueAtTime(volumes.rain * CHANNEL_GAINS.rain, now);
      rainGain.connect(masterGain);

      const realRain = audioCtx.createBufferSource();
      realRain.buffer = decodedAmbient.rain;
      realRain.loop = true;
      realRain.connect(rainGain);
      realRain.start(now);
      rainObj = { realSource: realRain, gain: rainGain, usingReal: true };
    } else {
      const rainSource = audioCtx.createBufferSource();
      rainSource.buffer = createRainBuffer(audioCtx);
      rainSource.loop = true;

      const rainBandpass = audioCtx.createBiquadFilter();
      rainBandpass.type = "bandpass";
      rainBandpass.frequency.setValueAtTime(1250, now);
      rainBandpass.Q.setValueAtTime(0.55, now);

      const rainLowpass = audioCtx.createBiquadFilter();
      rainLowpass.type = "lowpass";
      rainLowpass.frequency.setValueAtTime(3400, now);
      rainLowpass.Q.setValueAtTime(0.7, now);

      const dropletGain = audioCtx.createGain();
      dropletGain.gain.setValueAtTime(1.0, now);

      const rainLfo = audioCtx.createOscillator();
      rainLfo.type = "sine";
      rainLfo.frequency.setValueAtTime(0.22, now);

      const rainLfoGain = audioCtx.createGain();
      rainLfoGain.gain.setValueAtTime(0.14, now);
      rainLfo.connect(rainLfoGain);
      rainLfoGain.connect(dropletGain.gain);

      const rainGain = audioCtx.createGain();
      rainGain.gain.setValueAtTime(volumes.rain * CHANNEL_GAINS.rain, now);

      rainSource.connect(rainBandpass);
      rainBandpass.connect(rainLowpass);
      rainLowpass.connect(dropletGain);
      dropletGain.connect(rainGain);
      rainGain.connect(masterGain);

      rainSource.start(now);
      rainLfo.start(now);
      rainObj = {
        source: rainSource,
        lfo: rainLfo,
        lfoGain: rainLfoGain,
        bandpass: rainBandpass,
        lowpass: rainLowpass,
        dropletGain: dropletGain,
        gain: rainGain,
        usingReal: false
      };
    }

    // Campfire channel (instant procedural start or cached real studio campfire.mp3)
    const campfireGain = audioCtx.createGain();
    campfireGain.gain.setValueAtTime(volumes.campfire * CHANNEL_GAINS.campfire, now);
    campfireGain.connect(masterGain);

    const crackleGain = audioCtx.createGain();
    crackleGain.gain.setValueAtTime(decodedAmbient.campfire ? 0 : volumes.campfire * CHANNEL_GAINS.campfireCrackle, now);
    crackleGain.connect(masterGain);

    let campfireObj;
    if (decodedAmbient.campfire) {
      const realFire = audioCtx.createBufferSource();
      realFire.buffer = decodedAmbient.campfire;
      realFire.loop = true;
      realFire.connect(campfireGain);
      realFire.start(now);
      campfireObj = { realSource: realFire, gain: campfireGain, crackleGain: crackleGain, usingReal: true };
    } else {
      const campfireSource = audioCtx.createBufferSource();
      campfireSource.buffer = createRumbleBuffer(audioCtx);
      campfireSource.loop = true;

      const campfireLowpass = audioCtx.createBiquadFilter();
      campfireLowpass.type = "lowpass";
      campfireLowpass.frequency.setValueAtTime(165, now);
      campfireLowpass.Q.setValueAtTime(0.85, now);

      campfireSource.connect(campfireLowpass);
      campfireLowpass.connect(campfireGain);
      campfireSource.start(now);
      campfireObj = {
        source: campfireSource,
        lowpass: campfireLowpass,
        gain: campfireGain,
        crackleGain: crackleGain,
        crackleBuffer: createCrackleBuffer(audioCtx),
        usingReal: false
      };
    }

    // Brown noise channel (instant procedural start or cached real studio brown-noise.wav)
    const brownGain = audioCtx.createGain();
    brownGain.gain.setValueAtTime(volumes.brown * CHANNEL_GAINS.brown, now);
    brownGain.connect(masterGain);

    let brownObj;
    if (decodedAmbient.brown) {
      const realBrown = audioCtx.createBufferSource();
      realBrown.buffer = decodedAmbient.brown;
      realBrown.loop = true;
      realBrown.connect(brownGain);
      realBrown.start(now);
      brownObj = { realSource: realBrown, gain: brownGain, usingReal: true };
    } else {
      const brownSource = audioCtx.createBufferSource();
      brownSource.buffer = createBrownBuffer(audioCtx);
      brownSource.loop = true;
      brownSource.connect(brownGain);
      brownSource.start(now);
      brownObj = { source: brownSource, gain: brownGain, usingReal: false };
    }

    const built = {
      masterGain: masterGain,
      rain: rainObj,
      campfire: campfireObj,
      brown: brownObj
    };

    return built;
  }

  function applyChannelGains() {
    if (!graph) return;
    rampGain(graph.rain.gain.gain, volumes.rain * CHANNEL_GAINS.rain, RAMP_SEC);
    rampGain(graph.campfire.gain.gain, volumes.campfire * CHANNEL_GAINS.campfire, RAMP_SEC);
    if (!graph.campfire.usingReal) {
      rampGain(graph.campfire.crackleGain.gain, volumes.campfire * CHANNEL_GAINS.campfireCrackle, RAMP_SEC);
    }
    rampGain(graph.brown.gain.gain, volumes.brown * CHANNEL_GAINS.brown, RAMP_SEC);
  }

  function setMasterEnabled(enabled) {
    const next = Boolean(enabled);
    if (next === masterEnabled) {
      return getState();
    }

    masterEnabled = next;
    const activeGen = ++generation;

    if (stopTimer !== null) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }

    if (masterEnabled) {
      cancelIdleSuspend();
      const audioCtx = ensureContext();
      if (!audioCtx) {
        notifyAudioListeners();
        return getState();
      }
      if (!graph) {
        graph = buildGraph(audioCtx, activeGen);
      } else {
        applyChannelGains();
      }
      upgradePendingAmbientChannels(audioCtx);
      rampGain(graph.masterGain.gain, 1.0, RAMP_SEC);
      scheduleCrackle(activeGen);
      updateIdleSuspend();
    } else {
      if (crackleTimer !== null) {
        clearTimeout(crackleTimer);
        crackleTimer = null;
      }
      if (graph && ctx) {
        rampGain(graph.masterGain.gain, 0, RAMP_SEC);
        stopTimer = setTimeout(function () {
          stopTimer = null;
          if (!masterEnabled && activeGen === generation) {
            teardownGraph();
          }
        }, STOP_CLEANUP_MS);
      } else {
        teardownGraph();
      }
      updateIdleSuspend();
    }

    notifyAudioListeners();
    return getState();
  }

  function toggleMaster() {
    return setMasterEnabled(!masterEnabled);
  }

  function setChannelVolume(channel, value) {
    if (!Object.prototype.hasOwnProperty.call(volumes, channel)) {
      return getState();
    }
    const clamped = clamp01(value);
    if (clamped === null) {
      return getState();
    }
    volumes[channel] = clamped;

    if (isAmbientAudible()) {
      cancelIdleSuspend();
      resumeContextIfNeeded();
    }

    if (graph && ctx) {
      if (channel === "rain") {
        rampGain(graph.rain.gain.gain, clamped * CHANNEL_GAINS.rain, RAMP_SEC);
      } else if (channel === "campfire") {
        rampGain(graph.campfire.gain.gain, clamped * CHANNEL_GAINS.campfire, RAMP_SEC);
        if (!graph.campfire.usingReal) {
          rampGain(graph.campfire.crackleGain.gain, clamped * CHANNEL_GAINS.campfireCrackle, RAMP_SEC);
        }
      } else if (channel === "brown") {
        rampGain(graph.brown.gain.gain, clamped * CHANNEL_GAINS.brown, RAMP_SEC);
      }
    }

    updateIdleSuspend();
    notifyAudioListeners();
    return getState();
  }

  // ===== Background Music (Lo-Fi Presets + Local MP3/MP4 Loop + YouTube Loop) =====

  function parseYouTubeId(input) {
    if (typeof input !== "string") return null;
    const raw = input.trim();
    if (!raw) return null;
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
    const patterns = [
      /(?:youtube\.com\/watch\?(?:[^#]*&)?v=)([A-Za-z0-9_-]{11})/i,
      /(?:youtu\.be\/)([A-Za-z0-9_-]{11})/i,
      /(?:youtube\.com\/(?:embed|shorts|live)\/)([A-Za-z0-9_-]{11})/i
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = patterns[i].exec(raw);
      if (m && m[1]) return m[1];
    }
    return null;
  }

  function ensureMusicAudioEl() {
    if (musicAudioEl) return musicAudioEl;
    if (typeof Audio === "function") {
      try {
        musicAudioEl = new Audio();
        musicAudioEl.loop = true;
        musicAudioEl.preload = "auto";
        musicAudioEl.volume = musicState.volume;
        return musicAudioEl;
      } catch (e) {
        musicAudioEl = null;
      }
    }
    return null;
  }

  function postYouTubeCommandNow(func, args) {
    if (!youtubeIframeEl || !youtubeIframeEl.contentWindow || typeof youtubeIframeEl.contentWindow.postMessage !== "function") return;
    try {
      youtubeIframeEl.contentWindow.postMessage(JSON.stringify({
        event: "command",
        func: func,
        args: args || []
      }), YOUTUBE_ORIGIN);
    } catch (e) {}
  }

  function enqueueYouTubeCommand(func, args) {
    if (func === "setVolume") {
      youtubePendingCommands = youtubePendingCommands.filter(function (c) { return c.func !== "setVolume"; });
    } else if (func === "playVideo" || func === "pauseVideo") {
      youtubePendingCommands = youtubePendingCommands.filter(function (c) {
        return c.func !== "playVideo" && c.func !== "pauseVideo";
      });
    }
    youtubePendingCommands.push({ func: func, args: args || [] });
  }

  function flushYouTubeCommands() {
    if (!youtubeIframeEl || !youtubeIframeLoaded || !youtubeCurrentEmbedId) return;
    const pending = youtubePendingCommands.slice();
    youtubePendingCommands = [];
    for (let i = 0; i < pending.length; i++) {
      postYouTubeCommandNow(pending[i].func, pending[i].args);
    }
  }

  function sendYouTubeCommand(func, args) {
    if (!youtubeIframeEl) return;
    if (!youtubeIframeLoaded) {
      if (youtubeCurrentEmbedId) {
        enqueueYouTubeCommand(func, args);
      }
      return;
    }
    postYouTubeCommandNow(func, args);
  }

  function getPresetTrack(id) {
    for (let i = 0; i < MUSIC_TRACKS.length; i++) {
      if (MUSIC_TRACKS[i].id === id) return MUSIC_TRACKS[i];
    }
    return MUSIC_TRACKS[0];
  }

  function syncMusicPlayback() {
    // Pause HTML5 audio if disabled or switched to YouTube
    if (!musicState.enabled || musicState.sourceType === "youtube") {
      if (musicAudioEl && typeof musicAudioEl.pause === "function") {
        try { musicAudioEl.pause(); } catch (e) {}
      }
    }

    if (musicState.sourceType === "youtube") {
      if (youtubeIframeEl) {
        if (musicState.enabled && musicState.youtubeId) {
          const embedUrl = YOUTUBE_ORIGIN + "/embed/" + encodeURIComponent(musicState.youtubeId) +
            "?autoplay=1&loop=1&playlist=" + encodeURIComponent(musicState.youtubeId) + "&enablejsapi=1&rel=0";
          if (youtubeCurrentEmbedId !== musicState.youtubeId || youtubeIframeEl.src !== embedUrl) {
            youtubeIframeLoaded = false;
            youtubePendingCommands = [];
            youtubeCurrentEmbedId = musicState.youtubeId;
            youtubeIframeEl.src = embedUrl;
          } else {
            sendYouTubeCommand("playVideo", []);
          }
          sendYouTubeCommand("setVolume", [Math.round(musicState.volume * 100)]);
        } else {
          sendYouTubeCommand("pauseVideo", []);
        }
      }
      return;
    }

    // Clear YouTube iframe if switched back to preset/file so it doesn't keep playing in background
    if (youtubeIframeEl && youtubeCurrentEmbedId) {
      youtubeIframeLoaded = false;
      youtubePendingCommands = [];
      youtubeCurrentEmbedId = null;
      youtubeIframeEl.src = "about:blank";
    }

    if (!musicState.enabled) return;

    const el = ensureMusicAudioEl();
    if (!el) return;

    const targetSrc = musicState.sourceType === "file"
      ? musicState.fileUrl
      : getPresetTrack(musicState.presetId).src;
    if (!targetSrc) return;

    el.loop = true;
    el.volume = musicState.volume;
    if (el._sanctuarySrc !== targetSrc) {
      el.src = targetSrc;
      el._sanctuarySrc = targetSrc;
    }
    if (typeof el.play === "function") {
      try {
        const p = el.play();
        if (p && typeof p.catch === "function") p.catch(function () {});
      } catch (e) {}
    }
  }

  function getMusicState() {
    return {
      enabled: musicState.enabled,
      playing: musicState.enabled,
      volume: musicState.volume,
      sourceType: musicState.sourceType,
      presetId: musicState.presetId,
      title: musicState.title,
      youtubeId: musicState.youtubeId,
      hasLocalFile: Boolean(musicState.fileUrl)
    };
  }

  function setMusicEnabled(enabled) {
    musicState.enabled = Boolean(enabled);
    syncMusicPlayback();
    notifyAudioListeners();
    return getMusicState();
  }

  function toggleMusic() {
    return setMusicEnabled(!musicState.enabled);
  }

  function setMusicVolume(value) {
    const clamped = clamp01(value);
    if (clamped === null) return getMusicState();
    musicState.volume = clamped;
    if (musicAudioEl) {
      try { musicAudioEl.volume = clamped; } catch (e) {}
    }
    if (musicState.sourceType === "youtube") {
      sendYouTubeCommand("setVolume", [Math.round(clamped * 100)]);
    }
    notifyAudioListeners();
    return getMusicState();
  }

  function setMusicPreset(trackId, autoPlay) {
    const tr = getPresetTrack(trackId);
    musicState.sourceType = "preset";
    musicState.presetId = tr.id;
    musicState.title = tr.title;
    if (autoPlay === true) musicState.enabled = true;
    syncMusicPlayback();
    notifyAudioListeners();
    return getMusicState();
  }

  function setMusicFile(blobOrUrl, name, autoPlay) {
    if (!blobOrUrl) return getMusicState();
    if (musicState.fileUrl && typeof URL !== "undefined" && URL.revokeObjectURL && musicState.fileUrl.indexOf("blob:") === 0) {
      try { URL.revokeObjectURL(musicState.fileUrl); } catch (e) {}
    }
    let nextUrl = null;
    if (typeof blobOrUrl === "string") {
      nextUrl = blobOrUrl;
    } else if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      nextUrl = URL.createObjectURL(blobOrUrl);
    }
    if (!nextUrl) return getMusicState();
    musicState.fileUrl = nextUrl;
    musicState.fileName = String(name || "Nhạc cục bộ").trim().slice(0, 48) || "Nhạc cục bộ";
    musicState.sourceType = "file";
    musicState.title = musicState.fileName;
    if (autoPlay !== false) musicState.enabled = true;
    syncMusicPlayback();
    notifyAudioListeners();
    return getMusicState();
  }

  function setMusicYouTube(urlOrId, autoPlay) {
    const ytId = parseYouTubeId(urlOrId);
    if (!ytId) return { ok: false, youtubeId: null, state: getMusicState() };
    musicState.sourceType = "youtube";
    musicState.youtubeId = ytId;
    musicState.title = "YouTube · " + ytId;
    if (autoPlay !== false) musicState.enabled = true;
    syncMusicPlayback();
    notifyAudioListeners();
    return { ok: true, youtubeId: ytId, state: getMusicState() };
  }

  function attachYouTubeIframe(iframeEl) {
    if (youtubeIframeEl && youtubeLoadHandler && typeof youtubeIframeEl.removeEventListener === "function") {
      youtubeIframeEl.removeEventListener("load", youtubeLoadHandler);
    }
    youtubeLoadHandler = null;
    youtubeIframeEl = iframeEl || null;
    youtubeIframeLoaded = false;
    youtubePendingCommands = [];
    youtubeCurrentEmbedId = null;

    if (youtubeIframeEl && typeof youtubeIframeEl.addEventListener === "function") {
      const boundEl = youtubeIframeEl;
      youtubeLoadHandler = function () {
        if (youtubeIframeEl !== boundEl || !youtubeCurrentEmbedId) return;
        youtubeIframeLoaded = true;
        flushYouTubeCommands();
      };
      youtubeIframeEl.addEventListener("load", youtubeLoadHandler);
    }

    if (youtubeIframeEl && musicState.sourceType === "youtube" && musicState.enabled && musicState.youtubeId) {
      syncMusicPlayback();
    }
  }

  function getState() {
    return {
      masterEnabled: masterEnabled,
      supported: isSupported(),
      channels: {
        rain: volumes.rain,
        campfire: volumes.campfire,
        brown: volumes.brown
      },
      music: getMusicState()
    };
  }

  function isSfxEnabled() {
    try {
      if (Cal.store && typeof Cal.store.getSettings === "function") {
        const settings = Cal.store.getSettings();
        if (settings && settings.soundSfx === false) return false;
      }
    } catch (e) {}
    return true;
  }

  function scheduleTone(audioCtx, opts) {
    const startAt = opts.startAt;
    const duration = opts.duration;
    const peakGain = opts.peakGain;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = opts.type || "sine";
    osc.frequency.setValueAtTime(opts.freqStart, startAt);
    if (typeof opts.freqEnd === "number" && opts.freqEnd !== opts.freqStart) {
      osc.frequency.linearRampToValueAtTime(opts.freqEnd, startAt + duration);
    }

    const attack = Math.min(0.005, duration * 0.25);
    gain.gain.setValueAtTime(0, startAt);
    gain.gain.linearRampToValueAtTime(peakGain, startAt + attack);
    gain.gain.linearRampToValueAtTime(0, startAt + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    activeSfxCount++;
    cancelIdleSuspend();
    let settled = false;
    let fallbackTimer = null;
    function finishTone() {
      if (settled) return;
      settled = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      safeStopAndDisconnect(osc);
      safeStopAndDisconnect(gain);
      activeSfxCount = Math.max(0, activeSfxCount - 1);
      updateIdleSuspend();
    }

    osc.onended = finishTone;
    const endOffsetSec = Math.max(0, (startAt - audioCtx.currentTime) + duration + 0.02);
    fallbackTimer = setTimeout(finishTone, Math.ceil(endOffsetSec * 1000));

    osc.start(startAt);
    osc.stop(startAt + duration + 0.005);
  }

  function playSfx(type) {
    if (!isSfxEnabled()) return;
    cancelIdleSuspend();
    const audioCtx = ensureContext();
    if (!audioCtx) return;

    const now = audioCtx.currentTime;
    try {
      if (type === "check") {
        scheduleTone(audioCtx, { type: "triangle", freqStart: 659.25, startAt: now, duration: 0.032, peakGain: 0.055 });
        scheduleTone(audioCtx, { type: "triangle", freqStart: 987.77, startAt: now + 0.028, duration: 0.04, peakGain: 0.06 });
      } else if (type === "drop") {
        scheduleTone(audioCtx, { type: "sine", freqStart: 340, freqEnd: 170, startAt: now, duration: 0.04, peakGain: 0.06 });
      } else if (type === "chime") {
        scheduleTone(audioCtx, { type: "sine", freqStart: 523.25, startAt: now, duration: 0.085, peakGain: 0.06 });
        scheduleTone(audioCtx, { type: "sine", freqStart: 659.25, startAt: now + 0.065, duration: 0.09, peakGain: 0.065 });
        scheduleTone(audioCtx, { type: "sine", freqStart: 783.99, startAt: now + 0.13, duration: 0.095, peakGain: 0.07 });
      }
    } catch (e) {}
    updateIdleSuspend();
  }

  Cal.audio = {
    MUSIC_TRACKS: MUSIC_TRACKS.map(function (t) { return Object.assign({}, t); }),
    parseYouTubeId: parseYouTubeId,
    toggleMaster: toggleMaster,
    setMasterEnabled: setMasterEnabled,
    setChannelVolume: setChannelVolume,
    getMusicState: getMusicState,
    setMusicEnabled: setMusicEnabled,
    toggleMusic: toggleMusic,
    setMusicVolume: setMusicVolume,
    setMusicPreset: setMusicPreset,
    setMusicFile: setMusicFile,
    setMusicYouTube: setMusicYouTube,
    attachYouTubeIframe: attachYouTubeIframe,
    getState: getState,
    playSfx: playSfx,
    subscribe: subscribe
  };
})();
