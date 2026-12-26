(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const DEFAULT_VOLUMES = {
    rain: 0.45,
    campfire: 0.4,
    brown: 0.25
  };

  const CHANNEL_GAINS = {
    rain: 0.55,
    campfire: 0.72,
    campfireCrackle: 0.52,
    brown: 0.58
  };

  const RAMP_SEC = 0.08;
  const STOP_CLEANUP_MS = 110;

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
  let generation = 0;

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
      const t = i / fadeSamples;
      const head = data[i];
      const tail = data[len - fadeSamples + i];
      data[i] = head * t + tail * (1 - t);
      data[len - fadeSamples + i] = tail * (1 - t) + head * t;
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
      safeStopAndDisconnect(g.rain.lfo);
      safeStopAndDisconnect(g.rain.lfoGain);
      safeStopAndDisconnect(g.rain.bandpass);
      safeStopAndDisconnect(g.rain.lowpass);
      safeStopAndDisconnect(g.rain.dropletGain);
      safeStopAndDisconnect(g.rain.gain);
    }
    if (g.campfire) {
      safeStopAndDisconnect(g.campfire.source);
      safeStopAndDisconnect(g.campfire.lowpass);
      safeStopAndDisconnect(g.campfire.gain);
      safeStopAndDisconnect(g.campfire.crackleGain);
    }
    if (g.brown) {
      safeStopAndDisconnect(g.brown.source);
      safeStopAndDisconnect(g.brown.gain);
    }
    safeStopAndDisconnect(g.masterGain);
  }

  function triggerCrackleBurst(activeGen) {
    if (!masterEnabled || activeGen !== generation || !ctx || !graph || !graph.campfire) return;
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
    const delayMs = 95 + Math.floor(Math.random() * 340);
    crackleTimer = setTimeout(function () {
      crackleTimer = null;
      if (!masterEnabled || activeGen !== generation || !graph) return;
      triggerCrackleBurst(activeGen);
      scheduleCrackle(activeGen);
    }, delayMs);
  }

  function buildGraph(audioCtx) {
    const now = audioCtx.currentTime;
    const masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0, now);
    masterGain.connect(audioCtx.destination);

    // Rain channel: looped stereo noise -> bandpass + lowpass -> LFO-modulated droplet gain -> rain gain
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

    // Campfire channel: ~120Hz filtered rumble + periodic crackle bursts
    const campfireSource = audioCtx.createBufferSource();
    campfireSource.buffer = createRumbleBuffer(audioCtx);
    campfireSource.loop = true;

    const campfireLowpass = audioCtx.createBiquadFilter();
    campfireLowpass.type = "lowpass";
    campfireLowpass.frequency.setValueAtTime(165, now);
    campfireLowpass.Q.setValueAtTime(0.85, now);

    const campfireGain = audioCtx.createGain();
    campfireGain.gain.setValueAtTime(volumes.campfire * CHANNEL_GAINS.campfire, now);

    const crackleGain = audioCtx.createGain();
    crackleGain.gain.setValueAtTime(volumes.campfire * CHANNEL_GAINS.campfireCrackle, now);

    campfireSource.connect(campfireLowpass);
    campfireLowpass.connect(campfireGain);
    campfireGain.connect(masterGain);
    crackleGain.connect(masterGain);

    // Brown noise channel: integrated -6dB/oct noise
    const brownSource = audioCtx.createBufferSource();
    brownSource.buffer = createBrownBuffer(audioCtx);
    brownSource.loop = true;

    const brownGain = audioCtx.createGain();
    brownGain.gain.setValueAtTime(volumes.brown * CHANNEL_GAINS.brown, now);

    brownSource.connect(brownGain);
    brownGain.connect(masterGain);

    rainSource.start(now);
    rainLfo.start(now);
    campfireSource.start(now);
    brownSource.start(now);

    return {
      masterGain: masterGain,
      rain: {
        source: rainSource,
        lfo: rainLfo,
        lfoGain: rainLfoGain,
        bandpass: rainBandpass,
        lowpass: rainLowpass,
        dropletGain: dropletGain,
        gain: rainGain
      },
      campfire: {
        source: campfireSource,
        lowpass: campfireLowpass,
        gain: campfireGain,
        crackleGain: crackleGain,
        crackleBuffer: createCrackleBuffer(audioCtx)
      },
      brown: {
        source: brownSource,
        gain: brownGain
      }
    };
  }

  function applyChannelGains() {
    if (!graph) return;
    rampGain(graph.rain.gain.gain, volumes.rain * CHANNEL_GAINS.rain, RAMP_SEC);
    rampGain(graph.campfire.gain.gain, volumes.campfire * CHANNEL_GAINS.campfire, RAMP_SEC);
    rampGain(graph.campfire.crackleGain.gain, volumes.campfire * CHANNEL_GAINS.campfireCrackle, RAMP_SEC);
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
      const audioCtx = ensureContext();
      if (!audioCtx) {
        return getState();
      }
      if (!graph) {
        graph = buildGraph(audioCtx);
      } else {
        applyChannelGains();
      }
      rampGain(graph.masterGain.gain, 1.0, RAMP_SEC);
      scheduleCrackle(activeGen);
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
    }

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

    if (graph && ctx) {
      if (channel === "rain") {
        rampGain(graph.rain.gain.gain, clamped * CHANNEL_GAINS.rain, RAMP_SEC);
      } else if (channel === "campfire") {
        rampGain(graph.campfire.gain.gain, clamped * CHANNEL_GAINS.campfire, RAMP_SEC);
        rampGain(graph.campfire.crackleGain.gain, clamped * CHANNEL_GAINS.campfireCrackle, RAMP_SEC);
      } else if (channel === "brown") {
        rampGain(graph.brown.gain.gain, clamped * CHANNEL_GAINS.brown, RAMP_SEC);
      }
    }

    return getState();
  }

  function getState() {
    return {
      masterEnabled: masterEnabled,
      supported: isSupported(),
      channels: {
        rain: volumes.rain,
        campfire: volumes.campfire,
        brown: volumes.brown
      }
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

    osc.onended = function () {
      safeStopAndDisconnect(osc);
      safeStopAndDisconnect(gain);
    };
    osc.start(startAt);
    osc.stop(startAt + duration + 0.005);
  }

  function playSfx(type) {
    if (!isSfxEnabled()) return;
    const audioCtx = ensureContext();
    if (!audioCtx) return;

    const now = audioCtx.currentTime;
    try {
      if (type === "check") {
        // Soft two-note pixel chime (~65ms total, low gain ~0.06)
        scheduleTone(audioCtx, {
          type: "triangle",
          freqStart: 659.25,
          startAt: now,
          duration: 0.032,
          peakGain: 0.055
        });
        scheduleTone(audioCtx, {
          type: "triangle",
          freqStart: 987.77,
          startAt: now + 0.028,
          duration: 0.04,
          peakGain: 0.06
        });
      } else if (type === "drop") {
        // Soft tactile wood-like blip (~40ms, low gain ~0.06)
        scheduleTone(audioCtx, {
          type: "sine",
          freqStart: 340,
          freqEnd: 170,
          startAt: now,
          duration: 0.04,
          peakGain: 0.06
        });
      } else if (type === "chime") {
        // Gentle 3-note Focus complete arpeggio (~220ms total, low gain ~0.07)
        scheduleTone(audioCtx, {
          type: "sine",
          freqStart: 523.25,
          startAt: now,
          duration: 0.085,
          peakGain: 0.06
        });
        scheduleTone(audioCtx, {
          type: "sine",
          freqStart: 659.25,
          startAt: now + 0.065,
          duration: 0.09,
          peakGain: 0.065
        });
        scheduleTone(audioCtx, {
          type: "sine",
          freqStart: 783.99,
          startAt: now + 0.13,
          duration: 0.095,
          peakGain: 0.07
        });
      }
    } catch (e) {}
  }

  Cal.audio = {
    toggleMaster: toggleMaster,
    setMasterEnabled: setMasterEnabled,
    setChannelVolume: setChannelVolume,
    getState: getState,
    playSfx: playSfx
  };
})();
