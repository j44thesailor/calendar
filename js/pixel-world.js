(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  // 16:9 HD pixel-art virtual canvas (Celeste / Pixelcore standard)
  const VIRTUAL_W = 480;
  const VIRTUAL_H = 270;
  const PIXEL_COUNT = VIRTUAL_W * VIRTUAL_H;
  const HORIZON_Y = 162;
  const TRANSITION_MS = 1600;
  const FRAME_INTERVAL_MS = 42; // ~24fps crisp studio pixel cadence

  // Layer IDs
  const L_SKY = 0;
  const L_MTN_FAR = 1;
  const L_MTN_MID = 2;
  const L_DIST_PINE = 3;
  const L_LAKE = 4;
  const L_BANK = 5;
  const L_ROCK = 6;
  const L_PIER = 7;
  const L_TRUNK = 8;
  const L_BIRCH = 9;
  const L_FOLIAGE = 10;
  const L_PINE = 11;
  const L_CABIN_WALL = 12;
  const L_CABIN_ROOF = 13;
  const L_CABIN_CHIMNEY = 14;
  const L_CABIN_WIN = 15;
  const L_FIRE_STONE = 16;
  const L_FIRE_WOOD = 17;
  const L_LANTERN = 18;
  const L_REED = 19;
  const L_FG_SILH = 20;

  // 4x4 Bayer ordered dither matrix normalized to [-0.5, 0.5)
  const BAYER4 = new Float32Array([
    0 / 16 - 0.5,  8 / 16 - 0.5,  2 / 16 - 0.5, 10 / 16 - 0.5,
   12 / 16 - 0.5,  4 / 16 - 0.5, 14 / 16 - 0.5,  6 / 16 - 0.5,
    3 / 16 - 0.5, 11 / 16 - 0.5,  1 / 16 - 0.5,  9 / 16 - 0.5,
   15 / 16 - 0.5,  7 / 16 - 0.5, 13 / 16 - 0.5,  5 / 16 - 0.5
  ]);

  function bayerAt(x, y) {
    return BAYER4[((y & 3) << 2) | (x & 3)];
  }

  function hash01(x, y, seed) {
    let h = ((x * 374761393) + (y * 668265263) + ((seed || 0) * 1442695041)) | 0;
    h = ((h ^ (h >>> 13)) * 1274126177) | 0;
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function packRGB(r, g, b) {
    return ((clamp(r | 0, 0, 255)) << 16) | ((clamp(g | 0, 0, 255)) << 8) | clamp(b | 0, 0, 255);
  }

  function mixRGB(c1, c2, t) {
    const r = Math.round(((c1 >> 16) & 255) + (((c2 >> 16) & 255) - ((c1 >> 16) & 255)) * t);
    const g = Math.round(((c1 >> 8) & 255) + (((c2 >> 8) & 255) - ((c1 >> 8) & 255)) * t);
    const b = Math.round((c1 & 255) + ((c2 & 255) - (c1 & 255)) * t);
    return packRGB(r, g, b);
  }

  function ditherBand(stops, t, x, y) {
    const scaled = clamp(t, 0, 0.9999) * (stops.length - 1);
    const i0 = Math.floor(scaled);
    const i1 = Math.min(stops.length - 1, i0 + 1);
    const frac = scaled - i0;
    return (frac + bayerAt(x, y) * 0.85 > 0.5) ? stops[i1] : stops[i0];
  }

  // --- Pure Exported Helpers ---

  function getSeasonForMonth(month1to12, seasonMode) {
    if (
      seasonMode === "spring" ||
      seasonMode === "summer" ||
      seasonMode === "autumn" ||
      seasonMode === "winter"
    ) {
      return seasonMode;
    }
    const m = Math.floor(Number(month1to12));
    if (!Number.isFinite(m) || m < 1 || m > 12) {
      const cur = new Date().getMonth() + 1;
      if (cur <= 3) return "spring";
      if (cur <= 6) return "summer";
      if (cur <= 9) return "autumn";
      return "winter";
    }
    if (m <= 3) return "spring";
    if (m <= 6) return "summer";
    if (m <= 9) return "autumn";
    return "winter";
  }

  function getDayPhase(hourFloat) {
    let h = Number(hourFloat);
    if (!Number.isFinite(h)) h = 12;
    h = ((h % 24) + 24) % 24;

    if (h >= 5 && h < 7) {
      const t = (h - 5) / 2;
      return {
        phase: "dawn",
        nightFactor: clamp(lerp(0.55, 0.08, t), 0, 1),
        windowsLit: h < 6.4
      };
    }
    if (h >= 7 && h < 17) {
      return {
        phase: "day",
        nightFactor: 0,
        windowsLit: false
      };
    }
    if (h >= 17 && h < 19.5) {
      const t = (h - 17) / 2.5;
      return {
        phase: "dusk",
        nightFactor: clamp(lerp(0.12, 0.68, t), 0, 1),
        windowsLit: h >= 17.2
      };
    }
    let nf = 0.82;
    if (h >= 19.5 && h < 21) {
      nf = lerp(0.68, 0.86, (h - 19.5) / 1.5);
    } else if (h >= 3.5 && h < 5) {
      nf = lerp(0.86, 0.55, (h - 3.5) / 1.5);
    } else {
      nf = 0.86;
    }
    return {
      phase: "night",
      nightFactor: clamp(nf, 0, 1),
      windowsLit: true
    };
  }

  function computePixelActive(threshold, progress) {
    return progress >= threshold;
  }

  function computeIceFrozen(shoreDist, noise, winterProgress) {
    if (winterProgress <= 0) return false;
    if (winterProgress >= 1) return true;
    return (shoreDist + noise) <= winterProgress;
  }

  // --- Curated Studio Pixel Palettes ---

  const SKY_RAMPS = {
    night: [
      packRGB(8, 12, 26),
      packRGB(13, 21, 44),
      packRGB(21, 34, 66),
      packRGB(31, 50, 88),
      packRGB(46, 70, 108)
    ],
    dusk: [
      packRGB(20, 18, 46),
      packRGB(52, 34, 72),
      packRGB(118, 52, 82),
      packRGB(196, 94, 72),
      packRGB(246, 174, 96)
    ],
    dawn: [
      packRGB(26, 36, 68),
      packRGB(64, 82, 126),
      packRGB(142, 114, 146),
      packRGB(220, 152, 134),
      packRGB(248, 206, 152)
    ],
    daySpring: [
      packRGB(66, 134, 198),
      packRGB(106, 172, 224),
      packRGB(154, 206, 238),
      packRGB(198, 230, 246),
      packRGB(228, 244, 250)
    ],
    daySummer: [
      packRGB(46, 114, 188),
      packRGB(86, 154, 218),
      packRGB(134, 194, 236),
      packRGB(184, 222, 246),
      packRGB(218, 240, 252)
    ],
    dayAutumn: [
      packRGB(78, 114, 158),
      packRGB(124, 152, 182),
      packRGB(178, 186, 198),
      packRGB(222, 204, 184),
      packRGB(242, 222, 194)
    ],
    dayWinter: [
      packRGB(70, 96, 134),
      packRGB(106, 134, 168),
      packRGB(148, 174, 202),
      packRGB(192, 212, 232),
      packRGB(224, 236, 248)
    ]
  };

  // Curated foliage & terrain ramps (4 shades: deep shadow, shadow, mid, highlight, accent/blossom)
  const FOLIAGE_RAMP = {
    spring: [packRGB(20, 46, 38), packRGB(38, 80, 54), packRGB(74, 128, 72), packRGB(122, 176, 98), packRGB(244, 172, 196)],
    summer: [packRGB(14, 38, 34), packRGB(28, 68, 48), packRGB(52, 108, 62), packRGB(94, 154, 78), packRGB(132, 186, 96)],
    autumn: [packRGB(42, 24, 30), packRGB(106, 42, 38), packRGB(184, 74, 46), packRGB(224, 138, 54), packRGB(244, 196, 86)],
    winter: [packRGB(18, 30, 48), packRGB(38, 56, 80), packRGB(112, 138, 172), packRGB(176, 200, 228), packRGB(242, 248, 255)]
  };

  const PINE_RAMP = {
    spring: [packRGB(14, 34, 34), packRGB(26, 58, 50), packRGB(46, 90, 68), packRGB(78, 128, 86)],
    summer: [packRGB(12, 30, 32), packRGB(22, 52, 46), packRGB(38, 82, 62), packRGB(64, 114, 78)],
    autumn: [packRGB(16, 34, 34), packRGB(30, 56, 48), packRGB(52, 82, 62), packRGB(84, 110, 74)],
    winter: [packRGB(14, 24, 40), packRGB(30, 46, 68), packRGB(154, 180, 214), packRGB(242, 248, 255)]
  };

  const BANK_RAMP = {
    spring: [packRGB(24, 52, 40), packRGB(48, 92, 54), packRGB(82, 134, 68), packRGB(118, 168, 84)],
    summer: [packRGB(20, 44, 36), packRGB(38, 78, 48), packRGB(66, 114, 60), packRGB(98, 148, 74)],
    autumn: [packRGB(38, 36, 30), packRGB(76, 68, 42), packRGB(122, 98, 50), packRGB(162, 124, 62)],
    winter: [packRGB(64, 82, 114), packRGB(126, 152, 188), packRGB(192, 212, 236), packRGB(244, 248, 255)]
  };

  const ICE_PALETTE = [
    packRGB(132, 170, 202),
    packRGB(168, 204, 228),
    packRGB(206, 230, 244),
    packRGB(238, 248, 255)
  ];

  // --- Static World Geometry & Computed Lighting Buffers ---

  function buildStaticWorld() {
    const layer = new Uint8Array(PIXEL_COUNT);
    const springCol = new Uint32Array(PIXEL_COUNT);
    const summerCol = new Uint32Array(PIXEL_COUNT);
    const autumnCol = new Uint32Array(PIXEL_COUNT);
    const winterCol = new Uint32Array(PIXEL_COUNT);
    const stageThreshold = new Float32Array(PIXEL_COUNT);
    const shoreDist = new Float32Array(PIXEL_COUNT);
    const noise = new Float32Array(PIXEL_COUNT);
    const rimLight = new Float32Array(PIXEL_COUNT); // 0..1 solar/lunar rim-light mask (Pixelcore!)
    const pondMask = new Uint8Array(PIXEL_COUNT);
    const bankMask = new Uint8Array(PIXEL_COUNT);
    const mtnFarHeight = new Int16Array(VIRTUAL_W);
    const mtnMidHeight = new Int16Array(VIRTUAL_W);

    function idxOf(x, y) {
      return y * VIRTUAL_W + x;
    }

    function setPx(x, y, lyr, cSp, cSu, cAu, cWi, thr, rim) {
      if (x < 0 || x >= VIRTUAL_W || y < 0 || y >= VIRTUAL_H) return;
      const i = y * VIRTUAL_W + x;
      layer[i] = lyr;
      springCol[i] = cSp;
      summerCol[i] = cSu;
      autumnCol[i] = cAu;
      winterCol[i] = cWi;
      stageThreshold[i] = clamp(thr, 0.02, 0.98);
      if (rim !== undefined) rimLight[i] = rim;
    }

    // Initialize organic pixel noise
    for (let y = 0; y < VIRTUAL_H; y++) {
      for (let x = 0; x < VIRTUAL_W; x++) {
        const i = idxOf(x, y);
        noise[i] = (hash01(x, y, 17) - 0.5) * 0.22;
      }
    }

    // 1. Multi-plane jagged Alpine Mountain ridges (with dramatic V-notch at x=204 like Pixelcore!)
    function ridgeWave(x, seed, scale, amp) {
      const s = x * scale + seed;
      const a = 1 - Math.abs(Math.sin(s));
      const b = 1 - Math.abs(Math.sin(s * 2.13 + 1.1));
      const c = 1 - Math.abs(Math.sin(s * 4.47 + 2.6));
      return (a * 0.62 + b * 0.26 + c * 0.12) * amp;
    }

    const PASS_X = 204;
    for (let x = 0; x < VIRTUAL_W; x++) {
      const distFromPass = Math.abs(x - PASS_X);
      const notchFactor = clamp((distFromPass - 10) / 118, 0.14, 1.0);
      const farPeak = 138 - ridgeWave(x, 0.65, 0.011, 74) * notchFactor - Math.sin(x * 0.007) * 8;
      mtnFarHeight[x] = Math.round(clamp(farPeak, 52, 146));

      const midNotch = clamp((Math.abs(x - 198) - 22) / 145, 0.24, 1.0);
      const midPeak = 151 - ridgeWave(x, 2.85, 0.0145, 42) * midNotch;
      mtnMidHeight[x] = Math.round(clamp(midPeak, 98, 154));
    }

    // Paint Far Alpine Mountain Plane with clean faceted slopes, solar/lunar rim-light, and snow ridges
    for (let x = 0; x < VIRTUAL_W; x++) {
      const topY = mtnFarHeight[x];
      const slopeL = (x > 2 ? mtnFarHeight[x - 2] : topY) - topY;
      const slopeR = (x < VIRTUAL_W - 3 ? mtnFarHeight[x + 2] : topY) - topY;
      const facingPass = x < PASS_X ? slopeR : slopeL;
      for (let y = topY; y < HORIZON_Y; y++) {
        const depthFromRidge = y - topY;
        const h = hash01(x, y, 29);
        // Clean diagonal ridge facets flowing smoothly from summit
        const facet = Math.sin((x + (x < PASS_X ? y * 0.65 : -y * 0.65)) * 0.055);
        const isLitSlope = facingPass > 0 || (depthFromRidge < 12 && facet > 0.22);
        const rim = (depthFromRidge <= 2 && facingPass >= 0) ? clamp(1.0 - depthFromRidge * 0.28, 0, 1)
          : ((depthFromRidge <= 7 && facingPass > 1) ? 0.52 : 0);
        const snowLine = 98 + Math.sin(x * 0.07) * 7 + (h - 0.5) * 3;
        const snowCap = (y < snowLine && depthFromRidge < 24 && (isLitSlope || depthFromRidge < 6));
        const cSp = snowCap ? packRGB(198, 216, 236) : (isLitSlope ? packRGB(74, 96, 128) : packRGB(40, 56, 84));
        const cSu = snowCap ? packRGB(182, 202, 224) : (isLitSlope ? packRGB(66, 88, 122) : packRGB(34, 50, 78));
        const cAu = snowCap ? packRGB(206, 202, 212) : (isLitSlope ? packRGB(88, 88, 114) : packRGB(46, 52, 76));
        const cWi = (depthFromRidge < 18 || (isLitSlope && y < 122)) ? packRGB(216, 232, 248) : packRGB(66, 86, 118);
        const thr = clamp((depthFromRidge / 36) * 0.65 + h * 0.3, 0.05, 0.95);
        setPx(x, y, L_MTN_FAR, cSp, cSu, cAu, cWi, thr, rim);
      }
    }

    // Paint Mid Alpine Ridge Plane (clean continuous silhouettes, zero detached blobs!)
    for (let x = 0; x < VIRTUAL_W; x++) {
      const topY = mtnMidHeight[x];
      const slopeL = (x > 2 ? mtnMidHeight[x - 2] : topY) - topY;
      const slopeR = (x < VIRTUAL_W - 3 ? mtnMidHeight[x + 2] : topY) - topY;
      const facingPass = x < PASS_X ? slopeR : slopeL;
      for (let y = topY; y < HORIZON_Y; y++) {
        const depthFromRidge = y - topY;
        const h = hash01(x, y, 41);
        const isLit = facingPass > 0 && depthFromRidge < 14;
        const rim = (depthFromRidge <= 2 && facingPass >= 0) ? 0.85 : ((depthFromRidge <= 5 && isLit) ? 0.42 : 0);
        const cSp = isLit ? packRGB(42, 64, 86) : packRGB(22, 36, 56);
        const cSu = isLit ? packRGB(36, 58, 78) : packRGB(18, 32, 52);
        const cAu = isLit ? packRGB(64, 60, 76) : packRGB(32, 34, 52);
        const cWi = (depthFromRidge < 6 && isLit) ? packRGB(178, 202, 230) : (isLit ? packRGB(58, 78, 108) : packRGB(32, 46, 72));
        const thr = clamp((depthFromRidge / 24) * 0.65 + h * 0.3, 0.08, 0.94);
        setPx(x, y, L_MTN_MID, cSp, cSu, cAu, cWi, thr, rim);
      }
    }

    // 2. Organic Distant Far-Shore Conifer Treeline (smooth irregular spires, NO white T-cross artifacts!)
    for (let tx = 1; tx < VIRTUAL_W; tx += 3) {
      const hRand = hash01(tx, 1, 57);
      const jitterX = Math.round((hash01(tx, 5, 59) - 0.5) * 2);
      const cx = clamp(tx + jitterX, 0, VIRTUAL_W - 1);
      const treeH = 7 + Math.floor(hRand * 13);
      const baseY = HORIZON_Y - 1;
      const topY = baseY - treeH;
      for (let dy = 0; dy <= treeH; dy++) {
        const y = topY + dy;
        const frac = dy / Math.max(1, treeH);
        const halfW = Math.max(0, Math.floor(frac * 2.6 + (dy % 3 === 2 ? 0.6 : 0)));
        for (let dx = -halfW; dx <= halfW; dx++) {
          const px = cx + dx;
          if (px < 0 || px >= VIRTUAL_W) continue;
          const h = hash01(px, y, 63);
          const isCrownTip = dy <= 2 && Math.abs(dx) === 0;
          const cSp = isCrownTip ? packRGB(30, 56, 58) : packRGB(16, 32, 44);
          const cSu = isCrownTip ? packRGB(24, 50, 52) : packRGB(13, 28, 40);
          const cAu = isCrownTip ? packRGB(68, 54, 52) : packRGB(28, 30, 44);
          const cWi = (dy <= 3 && h > 0.35) ? packRGB(142, 168, 200) : packRGB(22, 34, 56);
          setPx(px, y, L_DIST_PINE, cSp, cSu, cAu, cWi, clamp(frac * 0.68 + h * 0.25, 0.12, 0.94), isCrownTip ? 0.35 : 0);
        }
      }
    }

    // 3. Expansive Mirror Lake (y: HORIZON_Y .. VIRTUAL_H)
    for (let y = HORIZON_Y; y < VIRTUAL_H; y++) {
      for (let x = 0; x < VIRTUAL_W; x++) {
        const i = idxOf(x, y);
        layer[i] = L_LAKE;
        pondMask[i] = 1;
        stageThreshold[i] = 0.5;
      }
    }

    // 4. Sculpted Lakeside Banks (Left Peninsula + Hero Right-Center Cabin Peninsula so cabin is NEVER covered by Focus HUD!)
    function bankTopAt(x) {
      // Left peninsula: x = 0..146 sloping organically into lake
      if (x < 148) {
        const t = x / 148;
        const curve = 152 + Math.pow(t, 1.85) * 44 + Math.sin(x * 0.09) * 2.5 + Math.cos(x * 0.21) * 1.4;
        return Math.round(curve);
      }
      // Right-center cabin bank: x = 252..480 (extends generously so cabin sits clearly in hero view at x:270..336!)
      if (x > 252) {
        const t = clamp((360 - x) / 108, 0, 1);
        const curve = 150 + Math.pow(t, 1.75) * 38 + Math.sin(x * 0.08 + 1.2) * 2.0;
        return Math.round(curve);
      }
      return VIRTUAL_H + 10;
    }

    function bankBottomAt(x) {
      if (x < 148) {
        const t = x / 148;
        return Math.round(212 - Math.pow(t, 1.35) * 20 + Math.sin(x * 0.11) * 2.2);
      }
      if (x > 252) {
        const t = clamp((360 - x) / 108, 0, 1);
        return Math.round(206 - Math.pow(t, 1.4) * 20 + Math.cos(x * 0.11) * 2.0);
      }
      return -1;
    }

    for (let x = 0; x < VIRTUAL_W; x++) {
      const top = bankTopAt(x);
      const bot = bankBottomAt(x);
      if (bot > top) {
        for (let y = top; y <= bot && y < VIRTUAL_H; y++) {
          const i = idxOf(x, y);
          pondMask[i] = 0;
          bankMask[i] = 1;
          const relY = (y - top) / Math.max(1, bot - top);
          const h = hash01(x, y, 73);
          const grassPatch = Math.sin(x * 0.11 + y * 0.17) + Math.cos(x * 0.05 - y * 0.13);
          const isShoreCliff = relY > 0.78;
          let sh = 2;
          if (isShoreCliff) sh = 0;
          else if (grassPatch < -0.45 || relY > 0.62) sh = 1;
          else if (grassPatch > 0.55 && relY < 0.45) sh = 3;
          const thr = clamp(relY * 0.55 + (1 - (grassPatch + 2) / 4) * 0.25 + h * 0.22, 0.04, 0.95);
          if (isShoreCliff) {
            // Rocky muddy shoreline lip
            const isRim = relY > 0.90;
            setPx(
              x, y, L_BANK,
              isRim ? packRGB(20, 26, 30) : packRGB(58, 50, 44),
              isRim ? packRGB(18, 24, 28) : packRGB(54, 46, 40),
              isRim ? packRGB(22, 24, 28) : packRGB(62, 50, 42),
              isRim ? packRGB(34, 46, 66) : packRGB(96, 114, 144),
              0.55 + h * 0.35, 0
            );
          } else {
            setPx(
              x, y, L_BANK,
              BANK_RAMP.spring[sh],
              BANK_RAMP.summer[sh],
              BANK_RAMP.autumn[sh],
              BANK_RAMP.winter[sh],
              thr, relY < 0.12 ? 0.2 : 0
            );
          }
        }
      }
    }

    // 5. Winding Pebble Path from Cabin steps to Wooden Pier
    for (let x = 256; x <= 304; x++) {
      const t = (x - 256) / 48;
      const cy = 176 - Math.sin(t * Math.PI * 0.65) * 5;
      for (let dy = -3; dy <= 3; dy++) {
        const y = Math.round(cy + dy);
        if (!bankMask[idxOf(x, y)]) continue;
        const h = hash01(x, y, 89);
        const edge = Math.abs(dy) === 3;
        const cPath = edge ? packRGB(76, 64, 52) : (h > 0.6 ? packRGB(134, 114, 92) : packRGB(108, 90, 72));
        const cWi = edge ? packRGB(188, 208, 232) : packRGB(138, 154, 180);
        setPx(x, y, L_BANK, cPath, cPath, cPath, cWi, edge ? 0.25 + h * 0.3 : 0.62 + h * 0.32, 0);
      }
    }

    // 6. Weathered Wooden Pier extending from Right-Center Bank into Lake (x: 188..264, y: 174..184)
    const pilings = [194, 212, 230, 248, 262];
    for (let p = 0; p < pilings.length; p++) {
      const px = pilings[p];
      for (let y = 172; y <= 194; y++) {
        for (let dx = -1; dx <= 1; dx++) {
          const i = idxOf(px + dx, y);
          const isWaterSub = y > 184;
          if (!isWaterSub) pondMask[i] = 0;
          const isLit = dx === -1;
          const cWood = isWaterSub
            ? packRGB(28, 32, 42)
            : (isLit ? packRGB(108, 76, 54) : (dx === 0 ? packRGB(78, 54, 38) : packRGB(46, 32, 26)));
          const cWi = (y === 172) ? packRGB(240, 246, 255) : cWood;
          setPx(px + dx, y, L_PIER, cWood, cWood, cWood, cWi, y <= 173 ? 0.18 : 0.85, 0);
        }
      }
    }
    for (let y = 174; y <= 182; y++) {
      for (let x = 190; x <= 266; x++) {
        const i = idxOf(x, y);
        pondMask[i] = 0;
        const plankGap = (x % 5 === 0) && y >= 175 && y <= 180;
        const isTopEdge = y === 174;
        const isFrontBeam = y >= 181;
        const h = hash01(x, y, 97);
        const cDeck = plankGap
          ? packRGB(42, 30, 24)
          : (isFrontBeam
            ? packRGB(64, 44, 32)
            : (isTopEdge ? packRGB(142, 106, 76) : (h > 0.5 ? packRGB(118, 86, 60) : packRGB(102, 74, 52))));
        const cWi = isFrontBeam ? packRGB(58, 52, 62) : (y <= 178 ? packRGB(230, 240, 252) : packRGB(158, 178, 208));
        setPx(x, y, L_PIER, cDeck, cDeck, cDeck, cWi, isTopEdge ? 0.14 + h * 0.2 : 0.42 + h * 0.42, isTopEdge ? 0.35 : 0);
      }
    }
    // Hanging Wrought-Iron Pier Lantern Post (x: 197, y: 150..175)
    for (let y = 150; y <= 174; y++) {
      setPx(197, y, L_LANTERN, packRGB(38, 42, 54), packRGB(38, 42, 54), packRGB(38, 42, 54), packRGB(46, 54, 72), 0.9, 0);
    }
    for (let x = 193; x <= 198; x++) {
      setPx(x, 150, L_LANTERN, packRGB(42, 46, 60), packRGB(42, 46, 60), packRGB(42, 46, 60), packRGB(232, 242, 255), 0.2, 0);
    }
    setPx(193, 151, L_LANTERN, packRGB(42, 46, 60), packRGB(42, 46, 60), packRGB(42, 46, 60), packRGB(52, 60, 78), 0.9, 0);
    for (let y = 152; y <= 155; y++) {
      for (let x = 192; x <= 194; x++) {
        const isCap = y === 152 || y === 155;
        const cL = isCap ? packRGB(34, 38, 50) : packRGB(255, 224, 130);
        setPx(x, y, isCap ? L_LANTERN : L_CABIN_WIN, cL, cL, cL, cL, 0.95, 0);
      }
    }

    // 7. Compute Exact BFS Shore Distance on Lake for @asynkimo Inward Freezing!
    const bfsDist = new Int16Array(PIXEL_COUNT);
    bfsDist.fill(-1);
    const queue = [];
    for (let y = HORIZON_Y; y < VIRTUAL_H; y++) {
      for (let x = 0; x < VIRTUAL_W; x++) {
        const i = idxOf(x, y);
        if (!pondMask[i]) continue;
        const isEdge =
          y === HORIZON_Y ||
          y === VIRTUAL_H - 1 ||
          x === 0 ||
          x === VIRTUAL_W - 1 ||
          !pondMask[idxOf(x - 1, y)] ||
          !pondMask[idxOf(x + 1, y)] ||
          !pondMask[idxOf(x, y - 1)] ||
          !pondMask[idxOf(x, y + 1)];
        if (isEdge) {
          bfsDist[i] = 0;
          queue.push(i);
        }
      }
    }
    let maxDist = 1;
    let head = 0;
    const dirs = [-1, 1, -VIRTUAL_W, VIRTUAL_W];
    while (head < queue.length) {
      const cur = queue[head++];
      const d = bfsDist[cur];
      if (d > maxDist) maxDist = d;
      for (let k = 0; k < 4; k++) {
        const nb = cur + dirs[k];
        if (nb >= HORIZON_Y * VIRTUAL_W && nb < PIXEL_COUNT && pondMask[nb] && bfsDist[nb] === -1) {
          bfsDist[nb] = d + 1;
          queue.push(nb);
        }
      }
    }
    for (let i = HORIZON_Y * VIRTUAL_W; i < PIXEL_COUNT; i++) {
      if (pondMask[i]) {
        shoreDist[i] = clamp(bfsDist[i] / maxDist, 0, 1);
        const px = i % VIRTUAL_W;
        const py = (i / VIRTUAL_W) | 0;
        const wave = Math.sin(px * 0.15 + py * 0.22) * 0.065;
        noise[i] = (hash01(px, py, 109) - 0.5) * 0.15 + wave;
      }
    }

    // 8. Hero Cozy Lakeside Timber Cabin (Right-Center Bank: x = 278..344, y = 112..172 — 100% VISIBLE even with Focus HUD!)
    const cabOff = -72; // shifted left by 72px into hero golden-ratio position!
    for (let y = 100; y <= 136; y++) {
      for (let x = 406 + cabOff; x <= 414 + cabOff; x++) {
        const isCap = y <= 102;
        const isEdge = x === 406 + cabOff || x === 414 + cabOff;
        const brick = ((Math.floor(y / 3) + Math.floor(x / 3)) % 2 === 0);
        const cS = isEdge
          ? packRGB(46, 52, 66)
          : (brick ? packRGB(98, 106, 122) : packRGB(76, 84, 98));
        const cWi = isCap ? packRGB(244, 248, 255) : cS;
        setPx(x, y, L_CABIN_CHIMNEY, cS, cS, cS, cWi, isCap ? 0.10 : 0.80, isCap ? 0.5 : 0);
      }
    }

    for (let y = 136; y <= 170; y++) {
      for (let x = 356 + cabOff; x <= 418 + cabOff; x++) {
        const underEave = y <= 139;
        const isCorner = x <= 358 + cabOff || x >= 416 + cabOff || y === 170;
        const isLogSeam = (y % 4 === 0);
        const h = hash01(x, y, 121);
        let cWall;
        if (underEave) cWall = packRGB(42, 28, 22);
        else if (isCorner) cWall = packRGB(58, 38, 28);
        else if (isLogSeam) cWall = packRGB(74, 48, 34);
        else cWall = (h > 0.65 ? packRGB(128, 86, 58) : packRGB(112, 74, 50));
        const cWi = isCorner ? packRGB(48, 40, 46) : cWall;
        setPx(x, y, L_CABIN_WALL, cWall, cWall, cWall, cWi, 0.88, 0);
      }
    }

    for (let y = 166; y <= 172; y++) {
      for (let x = 344 + cabOff; x <= 358 + cabOff; x++) {
        const cP = (y === 166) ? packRGB(132, 96, 68) : packRGB(78, 54, 38);
        setPx(x, y, L_CABIN_WALL, cP, cP, cP, y === 166 ? packRGB(224, 236, 250) : cP, y === 166 ? 0.25 : 0.9, 0);
      }
    }
    for (let y = 148; y <= 166; y++) {
      setPx(346 + cabOff, y, L_CABIN_WALL, packRGB(84, 56, 40), packRGB(84, 56, 40), packRGB(84, 56, 40), packRGB(84, 56, 40), 0.9, 0);
      setPx(347 + cabOff, y, L_CABIN_WALL, packRGB(56, 36, 26), packRGB(56, 36, 26), packRGB(56, 36, 26), packRGB(56, 36, 26), 0.9, 0);
    }

    for (let y = 150; y <= 170; y++) {
      for (let x = 363 + cabOff; x <= 373 + cabOff; x++) {
        const frame = x === 363 + cabOff || x === 373 + cabOff || y === 150;
        const pane = y >= 153 && y <= 158 && x >= 366 + cabOff && x <= 370 + cabOff;
        if (pane) {
          setPx(x, y, L_CABIN_WIN, packRGB(128, 174, 206), packRGB(136, 186, 218), packRGB(142, 168, 192), packRGB(118, 152, 184), 0.95, 0);
        } else {
          const cD = frame ? packRGB(44, 28, 20) : ((x % 3 === 0) ? packRGB(76, 48, 32) : packRGB(94, 60, 40));
          setPx(x, y, L_CABIN_WALL, cD, cD, cD, cD, 0.92, 0);
        }
      }
    }
    setPx(371 + cabOff, 161, L_CABIN_WALL, packRGB(232, 196, 102), packRGB(232, 196, 102), packRGB(232, 196, 102), packRGB(232, 196, 102), 0.95, 0);

    for (let y = 146; y <= 160; y++) {
      for (let x = 382 + cabOff; x <= 408 + cabOff; x++) {
        const frame = x === 382 + cabOff || x === 408 + cabOff || y === 146 || y === 160 || x === 395 + cabOff || y === 153;
        const sill = y === 160;
        if (frame) {
          const cF = sill ? packRGB(142, 102, 72) : packRGB(46, 30, 22);
          setPx(x, y, L_CABIN_WALL, cF, cF, cF, sill ? packRGB(232, 242, 255) : cF, sill ? 0.22 : 0.95, 0);
        } else {
          setPx(x, y, L_CABIN_WIN, packRGB(122, 172, 206), packRGB(134, 186, 220), packRGB(138, 164, 190), packRGB(112, 148, 182), 0.95, 0);
        }
      }
    }

    for (let y = 112; y <= 138; y++) {
      const span = y - 112;
      const leftX = Math.max(344 + cabOff, (386 + cabOff) - Math.round(span * 1.65));
      const rightX = Math.min(428 + cabOff, (388 + cabOff) + Math.round(span * 1.65));
      for (let x = leftX; x <= rightX; x++) {
        const relY = span / 26;
        const h = hash01(x, y, 131);
        const isRidge = y <= 114;
        const isEave = y >= 137 || x <= leftX + 1 || x >= rightX - 1;
        const shingleRow = (y % 3 === 0);
        const shingleCol = ((x + (Math.floor(y / 3) * 2)) % 5 === 0);
        let cSp, cSu, cAu;
        if (isEave) {
          cSp = cSu = cAu = packRGB(40, 28, 28);
        } else if (shingleRow || shingleCol) {
          cSp = packRGB(78, 44, 40);
          cSu = packRGB(72, 42, 38);
          cAu = packRGB(88, 48, 38);
        } else {
          cSp = packRGB(112, 62, 52);
          cSu = packRGB(104, 58, 48);
          cAu = packRGB(124, 68, 50);
        }
        const cWi = isEave
          ? packRGB(96, 118, 150)
          : (relY < 0.72 ? packRGB(242, 248, 255) : packRGB(168, 192, 224));
        const thr = isRidge ? 0.06 + h * 0.12 : clamp(relY * 0.60 + h * 0.30, 0.05, 0.92);
        setPx(x, y, L_CABIN_ROOF, cSp, cSu, cAu, cWi, thr, isRidge ? 0.7 : (x < 386 + cabOff ? 0.35 : 0));
      }
    }
    for (let y = 122; y <= 128; y++) {
      for (let x = 384 + cabOff; x <= 390 + cabOff; x++) {
        const frame = x === 384 + cabOff || x === 390 + cabOff || y === 122 || y === 128 || x === 387 + cabOff;
        if (frame) setPx(x, y, L_CABIN_WALL, packRGB(44, 28, 22), packRGB(44, 28, 22), packRGB(44, 28, 22), packRGB(52, 46, 56), 0.9, 0);
        else setPx(x, y, L_CABIN_WIN, packRGB(130, 178, 210), packRGB(142, 190, 222), packRGB(146, 172, 194), packRGB(120, 156, 188), 0.95, 0);
      }
    }

    // 9. Painterly Multi-Cluster Foliage & Conifer Engine (NO flat ovals!)
    function drawDetailedPine(cx, topY, height, maxHalfW, seed) {
      // Dark trunk core
      for (let y = topY + Math.floor(height * 0.25); y <= topY + height + 3; y++) {
        setPx(cx, y, L_TRUNK, packRGB(52, 34, 26), packRGB(52, 34, 26), packRGB(52, 34, 26), packRGB(42, 36, 44), 0.85, 0);
        if (y > topY + height * 0.7) {
          setPx(cx + 1, y, L_TRUNK, packRGB(34, 22, 18), packRGB(34, 22, 18), packRGB(34, 22, 18), packRGB(30, 26, 36), 0.9, 0);
        }
      }
      const tiers = Math.max(5, Math.floor(height / 7));
      for (let t = 0; t < tiers; t++) {
        const tierTop = topY + Math.floor((t / tiers) * height * 0.84);
        const tierH = Math.max(6, Math.floor(height / tiers) + 4);
        const tierW = Math.max(2, Math.round((0.28 + (t / tiers) * 0.78) * maxHalfW));
        for (let dy = 0; dy <= tierH; dy++) {
          const y = tierTop + dy;
          if (y < 0 || y >= VIRTUAL_H) continue;
          const frac = dy / tierH;
          const w = Math.max(1, Math.round(frac * tierW));
          for (let dx = -w; dx <= w; dx++) {
            const x = cx + dx;
            if (x < 0 || x >= VIRTUAL_W) continue;
            const h = hash01(x, y, seed + t * 23);
            // Jagged drooping needle edge
            if (dy >= tierH - 1 && (Math.abs(dx) % 2 === 1) && h < 0.55) continue;
            if (Math.abs(dx) === w && h < 0.35) continue;
            // Directional shading (key light from upper-right pass / upper-left sky)
            const relX = dx / Math.max(1, w);
            const isRim = (dx === w && cx < PASS_X) || (dx === -w && cx > PASS_X);
            let sh = 1;
            if (frac > 0.72 || (relX < -0.35 && cx > PASS_X) || (relX > 0.35 && cx < PASS_X)) sh = 0;
            if (frac < 0.42 && ((cx < PASS_X && relX > 0) || (cx >= PASS_X && relX < 0))) sh = 3;
            else if (frac < 0.62 && h > 0.42) sh = 2;

            // Winter snow caps accumulate heavily on upper bough ledges
            let wiSh = sh === 0 ? 0 : (frac < 0.40 ? 3 : (frac < 0.64 ? 2 : 1));
            const thr = clamp(frac * 0.62 + h * 0.32, 0.04, 0.94);
            setPx(
              x, y, L_PINE,
              PINE_RAMP.spring[sh],
              PINE_RAMP.summer[sh],
              PINE_RAMP.autumn[sh],
              PINE_RAMP.winter[wiSh],
              thr, isRim ? 0.55 : 0
            );
          }
        }
      }
    }

    function drawGnarledTrunk(cx, topY, baseY, baseHalfW, lean) {
      for (let y = topY; y <= baseY; y++) {
        const t = (y - topY) / Math.max(1, baseY - topY);
        const flare = t > 0.8 ? (t - 0.8) * 10 : 0;
        const w = Math.max(1.2, baseHalfW * (0.48 + t * 0.52) + flare);
        const bend = Math.sin(t * Math.PI * 1.1) * lean;
        for (let x = Math.floor(cx + bend - w); x <= Math.ceil(cx + bend + w); x++) {
          const h = hash01(x, y, 149);
          const relX = (x - (cx + bend)) / Math.max(1, w);
          const isEdge = Math.abs(relX) > 0.75;
          const isLit = relX > 0.15;
          const cBark = isEdge
            ? packRGB(30, 22, 22)
            : (isLit ? (h > 0.5 ? packRGB(96, 66, 48) : packRGB(78, 52, 38)) : packRGB(52, 36, 28));
          const cWi = isLit ? packRGB(108, 96, 98) : packRGB(38, 34, 44);
          setPx(x, y, L_TRUNK, cBark, cBark, cBark, cWi, 0.78 + h * 0.18, isLit && isEdge ? 0.35 : 0);
        }
      }
    }

    function drawBirchTrunk(cx, topY, baseY, halfW, lean) {
      for (let y = topY; y <= baseY; y++) {
        const t = (y - topY) / Math.max(1, baseY - topY);
        const bend = Math.sin(t * Math.PI) * lean;
        const left = Math.floor(cx + bend - halfW);
        const right = Math.ceil(cx + bend + halfW);
        for (let x = left; x <= right; x++) {
          const isRightShadow = x === right;
          const isDash = ((y * 7 + x * 3) % 13 === 0) || ((y % 7 === 0) && x === left);
          const c = isDash
            ? packRGB(42, 46, 58)
            : (isRightShadow ? packRGB(168, 178, 192) : packRGB(228, 234, 242));
          setPx(x, y, L_BIRCH, c, c, c, c, 0.82, 0);
        }
      }
    }

    // Painterly pixel-art foliage crown made of many scalloped leaf tufts with computed light normal + sel-out!
    function drawPainterlyCanopy(subClusters, seed, isBirch) {
      // Collect bounding box
      let minX = VIRTUAL_W, maxX = 0, minY = VIRTUAL_H, maxY = 0;
      for (let i = 0; i < subClusters.length; i++) {
        const c = subClusters[i];
        minX = Math.min(minX, Math.floor(c[0] - c[2] - 3));
        maxX = Math.max(maxX, Math.ceil(c[0] + c[2] + 3));
        minY = Math.min(minY, Math.floor(c[1] - c[3] - 3));
        maxY = Math.max(maxY, Math.ceil(c[1] + c[3] + 3));
      }
      minX = clamp(minX, 0, VIRTUAL_W - 1);
      maxX = clamp(maxX, 0, VIRTUAL_W - 1);
      minY = clamp(minY, 0, VIRTUAL_H - 1);
      maxY = clamp(maxY, 0, VIRTUAL_H - 1);

      // Paint back-to-front clusters with organic scalloped leaf tufts
      for (let b = 0; b < subClusters.length; b++) {
        const [cx, cy, rx, ry] = subClusters[b];
        for (let y = Math.floor(cy - ry - 2); y <= Math.ceil(cy + ry + 2); y++) {
          for (let x = Math.floor(cx - rx - 2); x <= Math.ceil(cx + rx + 2); x++) {
            if (x < 0 || x >= VIRTUAL_W || y < 0 || y >= VIRTUAL_H) continue;
            const dx = (x - cx) / rx;
            const dy = (y - cy) / ry;
            const ang = Math.atan2(dy, dx);
            const scallop = 1.0 + 0.16 * Math.sin(ang * 5 + seed + b) + 0.10 * Math.cos(ang * 9 - b * 2);
            const h = hash01(x, y, seed + b * 31);
            // Leaf-tuft cellular texture (2x2 pixel clusters)
            const tuft = hash01(x >> 1, y >> 1, seed + 503);
            const r = Math.sqrt(dx * dx + dy * dy) / scallop;
            if (r <= 0.98 + (tuft - 0.5) * 0.22) {
              // Selective dark outline at bottom/outer rim
              const isOutline = r > 0.88 && dy > 0.05;
              // Computed spherical cluster normal lighting (key light from upper-right/top)
              const lightDot = -dy * 0.72 + (cx < PASS_X ? dx * 0.45 : -dx * 0.45) + (tuft - 0.5) * 0.35;
              let sh = 2;
              if (isOutline || lightDot < -0.35) sh = 0;
              else if (lightDot < 0.02) sh = 1;
              else if (lightDot > 0.38) sh = 3;

              // Spring cherry blossoms pop on upper sunlit tufts
              const spIdx = (!isBirch && sh === 3 && tuft > 0.52) ? 4 : sh;
              // Autumn organic crimson / amber / ginkgo gold blotches
              const auWave = Math.sin(x * 0.11 + y * 0.13 + seed) + (tuft - 0.5) * 0.6;
              let auIdx = sh;
              if (sh === 0) auIdx = 0;
              else if (sh === 1) auIdx = 1;
              else if (auWave > 0.45) auIdx = 4; // ginkgo gold
              else if (auWave < -0.25) auIdx = 2; // crimson
              else auIdx = 3; // warm amber

              // Winter: crisp snow mantle sits on top-facing clusters (lightDot > 0.15)
              let wiIdx = sh === 0 ? 0 : (lightDot > 0.32 ? 4 : (lightDot > 0.08 ? 3 : (sh === 1 ? 1 : 2)));
              const thr = clamp((1 - (lightDot + 1) * 0.5) * 0.65 + h * 0.30, 0.03, 0.96);

              const cSp = isBirch && spIdx === 3 ? packRGB(154, 206, 114) : FOLIAGE_RAMP.spring[spIdx];
              const cSu = isBirch ? FOLIAGE_RAMP.summer[Math.min(4, sh + 1)] : FOLIAGE_RAMP.summer[sh];
              const rim = (r > 0.74 && lightDot > 0.3) ? 0.55 : 0;

              setPx(x, y, L_FOLIAGE, cSp, cSu, FOLIAGE_RAMP.autumn[auIdx], FOLIAGE_RAMP.winter[wiIdx], thr, rim);
            }
          }
        }
      }
    }

    // Left Bank Hero Trees (Framing the left side majestically without blocking center lake)
    drawDetailedPine(16, 68, 96, 20, 201);
    drawDetailedPine(42, 86, 78, 17, 211);
    drawDetailedPine(128, 116, 52, 12, 223);

    // Gnarled Overhanging Lakeside Oak/Sakura Tree (x = 74, baseY = 172)
    drawGnarledTrunk(74, 108, 174, 5.2, -4.5);
    // Branches reaching out toward lake
    for (let s = 0; s <= 22; s++) {
      const bx = 74 + s;
      const by = Math.round(120 - s * 0.45 + Math.sin(s * 0.25) * 1.4);
      setPx(bx, by, L_TRUNK, packRGB(64, 42, 32), packRGB(64, 42, 32), packRGB(64, 42, 32), packRGB(52, 46, 54), 0.85, 0);
      setPx(bx, by + 1, L_TRUNK, packRGB(38, 26, 22), packRGB(38, 26, 22), packRGB(38, 26, 22), packRGB(34, 30, 40), 0.9, 0);
    }
    drawPainterlyCanopy([
      [48, 112, 24, 15],
      [98, 114, 24, 14],
      [66, 98, 26, 16],
      [88, 96, 24, 15],
      [74, 84, 22, 14],
      [34, 120, 18, 12],
      [114, 120, 16, 11]
    ], 301, false);

    // Right Bank Forest & Birches framing Cabin nicely
    drawDetailedPine(448, 60, 106, 22, 241);
    drawDetailedPine(404, 78, 86, 18, 251);
    drawDetailedPine(362, 92, 74, 15, 263);

    drawBirchTrunk(262, 118, 174, 1.5, -2.0);
    drawPainterlyCanopy([
      [255, 118, 12, 8],
      [268, 120, 11, 8],
      [262, 108, 12, 8]
    ], 351, true);

    drawBirchTrunk(374, 102, 182, 2.0, 2.5);
    drawPainterlyCanopy([
      [365, 102, 15, 10],
      [384, 104, 16, 10],
      [374, 90, 15, 10],
      [392, 116, 14, 9]
    ], 371, true);

    // Low lakeside bushes & mossy boulders
    drawPainterlyCanopy([[26, 178, 14, 8], [40, 180, 11, 7]], 401, false);
    drawPainterlyCanopy([[122, 176, 11, 7], [134, 180, 9, 6]], 411, false);
    drawPainterlyCanopy([[264, 172, 10, 6]], 421, false);
    drawPainterlyCanopy([[354, 172, 15, 9], [372, 176, 12, 7]], 431, false);

    function drawBoulder(cx, cy, rx, ry) {
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const dx = (x - cx) / rx;
          const dy = (y - cy) / ry;
          if (dx * dx + dy * dy <= 1.0) {
            const h = hash01(x, y, 451);
            const isTop = dy < -0.15;
            const isBase = dy > 0.45;
            const cSp = isBase ? packRGB(34, 42, 52) : (isTop ? packRGB(122, 136, 148) : packRGB(78, 90, 104));
            const cWi = isBase ? packRGB(46, 58, 78) : (isTop ? packRGB(242, 248, 255) : packRGB(164, 186, 218));
            setPx(x, y, L_ROCK, cSp, cSp, cSp, cWi, isTop ? 0.14 + h * 0.22 : 0.65 + h * 0.28, isTop ? 0.4 : 0);
          }
        }
      }
    }
    drawBoulder(138, 186, 8, 4.5);
    drawBoulder(118, 182, 5.5, 3.2);
    drawBoulder(258, 184, 6.5, 3.5);
    drawBoulder(286, 178, 4.8, 2.8);

    // 10. Stone Campfire Pit on Left Peninsula (cx = 92, cy = 177)
    const fireCx = 92;
    const fireCy = 177;
    for (let y = fireCy - 4; y <= fireCy + 4; y++) {
      for (let x = fireCx - 7; x <= fireCx + 7; x++) {
        const dx = (x - fireCx) / 6.5;
        const dy = (y - fireCy) / 3.6;
        const d = dx * dx + dy * dy;
        if (d >= 0.42 && d <= 1.05) {
          const cS = ((x + y) % 2 === 0) ? packRGB(96, 104, 118) : packRGB(64, 72, 86);
          const cWi = dy < 0 ? packRGB(218, 232, 248) : cS;
          setPx(x, y, L_FIRE_STONE, cS, cS, cS, cWi, dy < 0 ? 0.35 : 0.85, 0);
        } else if (d < 0.42) {
          const isLog = Math.abs(x - fireCx) <= 3 && Math.abs(y - fireCy) <= 1;
          const cL = isLog ? packRGB(84, 52, 34) : packRGB(28, 28, 36);
          setPx(x, y, L_FIRE_WOOD, cL, cL, cL, cL, 0.94, 0);
        }
      }
    }

    // 11. Habit-Reactive Shore Lanterns (3 cozy posts along banks)
    const lanterns = [
      { x: 128, y: 179 },
      { x: 266, y: 174 },
      { x: 288, y: 172 }
    ];
    for (let k = 0; k < lanterns.length; k++) {
      const lx = lanterns[k].x;
      const ly = lanterns[k].y;
      for (let dy = 0; dy <= 5; dy++) {
        setPx(lx, ly - dy, L_LANTERN, packRGB(52, 42, 36), packRGB(52, 42, 36), packRGB(52, 42, 36), packRGB(58, 56, 68), 0.9, 0);
      }
      setPx(lx, ly - 6, L_LANTERN, packRGB(110, 124, 138), packRGB(110, 124, 138), packRGB(110, 124, 138), packRGB(130, 152, 178), 0.9, 0);
      setPx(lx, ly - 7, L_LANTERN, packRGB(44, 48, 60), packRGB(44, 48, 60), packRGB(44, 48, 60), packRGB(240, 246, 255), 0.2, 0);
    }

    // Wildflower spots (unlocked by daily habits)
    const flowerSpots = [
      { x: 58, y: 180, color: packRGB(246, 132, 168) },
      { x: 76, y: 184, color: packRGB(252, 214, 92) },
      { x: 112, y: 183, color: packRGB(190, 152, 248) },
      { x: 274, y: 179, color: packRGB(252, 146, 114) },
      { x: 306, y: 176, color: packRGB(134, 216, 248) },
      { x: 342, y: 178, color: packRGB(252, 244, 224) }
    ];

    // 12. Lush Foreground Bottom-Corner Rocky Bank & Organic Grass Tufts (NO thin barcode vertical stripes!)
    function drawFgCornerMound(isRight) {
      const xStart = isRight ? 396 : 0;
      const xEnd = isRight ? VIRTUAL_W - 1 : 84;
      for (let x = xStart; x <= xEnd; x++) {
        const edgeDist = isRight ? (VIRTUAL_W - 1 - x) : x;
        const frac = clamp(1 - edgeDist / 84, 0, 1);
        const h = hash01(x, 265, isRight ? 541 : 533);
        const moundH = Math.round(frac * frac * 18 + Math.sin(x * 0.16) * 2.5 + h * 2.5);
        for (let dy = 0; dy < moundH; dy++) {
          const y = VIRTUAL_H - 1 - dy;
          const isRim = dy >= moundH - 2;
          const cSil = isRim ? packRGB(22, 32, 48) : packRGB(11, 16, 28);
          const cWi = isRim ? packRGB(96, 118, 152) : packRGB(18, 28, 46);
          setPx(x, y, L_FG_SILH, cSil, cSil, cSil, cWi, isRim ? 0.35 : 0.88, 0);
        }
        // Occasional soft curved grass blades sprouting from the mound
        if ((x % 7 === 0) && frac > 0.28) {
          const bh = 4 + Math.floor(h * 7);
          const bendDir = isRight ? -1 : 1;
          for (let g = 0; g < bh; g++) {
            const gy = VIRTUAL_H - 1 - moundH - g;
            const gx = x + Math.round(bendDir * (g * g) * 0.08);
            setPx(gx, gy, L_FG_SILH, packRGB(14, 22, 36), packRGB(14, 22, 36), packRGB(14, 22, 36), packRGB(28, 42, 66), 0.9, 0);
          }
        }
      }
    }
    drawFgCornerMound(false);
    drawFgCornerMound(true);

    // Precompute deterministic starfield
    const stars = [];
    for (let s = 0; s < 115; s++) {
      const sx = Math.floor(hash01(s, 3, 601) * VIRTUAL_W);
      const sy = Math.floor(hash01(s, 7, 607) * (HORIZON_Y - 26));
      if (layer[idxOf(sx, sy)] !== L_SKY) continue;
      stars.push({
        x: sx,
        y: sy,
        big: (s % 9 === 0),
        phase: hash01(s, 11, 613) * Math.PI * 2,
        speed: 0.7 + hash01(s, 13, 617) * 1.4,
        warm: (s % 5 === 0)
      });
    }

    // Precompute sculpted billowing multi-tier cumulus clouds (NOT flat pancakes!)
    const clouds = [
      { x: 34,  y: 28, speed: 0.8,  puffs: [[0,1,20,7],[12,-4,16,9],[26,-2,15,7],[-14,2,14,5],[38,2,12,4]] },
      { x: 174, y: 22, speed: 0.55, puffs: [[0,1,22,7],[14,-6,18,10],[30,-2,16,7],[-16,2,15,5],[44,2,13,4]] },
      { x: 326, y: 30, speed: 0.95, puffs: [[0,1,19,7],[13,-5,16,9],[27,-1,15,7],[-14,2,13,5]] },
      { x: 430, y: 20, speed: 0.65, puffs: [[0,1,16,6],[11,-4,14,8],[24,0,12,5],[-11,2,11,4]] },
      { x: 102, y: 52, speed: 0.42, puffs: [[0,0,15,5],[11,-3,13,6],[22,0,11,4]] },
      { x: 266, y: 56, speed: 0.38, puffs: [[0,0,17,5],[13,-3,14,6],[25,0,12,4]] }
    ];

    return {
      layer,
      springCol,
      summerCol,
      autumnCol,
      winterCol,
      stageThreshold,
      shoreDist,
      noise,
      rimLight,
      pondMask,
      bankMask,
      stars,
      clouds,
      lanterns,
      flowerSpots,
      fireCx,
      fireCy,
      chimneyX: 410 + cabOff,
      chimneyY: 99,
      pierLanternX: 193,
      pierLanternY: 153,
      cabinWinX: 395 + cabOff,
      cabinDoorX: 368 + cabOff
    };
  }

  let STATIC_WORLD = null;
  function getStaticWorld() {
    if (!STATIC_WORLD) STATIC_WORLD = buildStaticWorld();
    return STATIC_WORLD;
  }

  // --- pixelfx-style Seeded Weather Particles ---

  function createParticles(seedOffset) {
    const snow = [];
    for (let i = 0; i < 150; i++) {
      const tier = i % 3;
      snow.push({
        x: hash01(i, 1, seedOffset + 11) * VIRTUAL_W,
        y: hash01(i, 2, seedOffset + 13) * VIRTUAL_H,
        speed: tier === 0 ? 11 + hash01(i, 3, 17) * 5 : (tier === 1 ? 19 + hash01(i, 3, 19) * 7 : 29 + hash01(i, 3, 23) * 9),
        tier: tier,
        sway: hash01(i, 4, 29) * Math.PI * 2,
        drift: -4.5 - tier * 2.5
      });
    }

    const petals = [];
    for (let i = 0; i < 60; i++) {
      petals.push({
        x: hash01(i, 5, seedOffset + 31) * VIRTUAL_W,
        y: hash01(i, 6, seedOffset + 37) * VIRTUAL_H,
        vx: -8 - hash01(i, 7, 41) * 9,
        vy: 6 + hash01(i, 8, 43) * 7,
        phase: hash01(i, 9, 47) * Math.PI * 2,
        colorIdx: i % 3,
        size: (i % 4 === 0) ? 2 : 1
      });
    }

    const leaves = [];
    for (let i = 0; i < 55; i++) {
      leaves.push({
        x: hash01(i, 10, seedOffset + 53) * VIRTUAL_W,
        y: hash01(i, 11, seedOffset + 59) * VIRTUAL_H,
        vx: -7 - hash01(i, 12, 61) * 10,
        vy: 8 + hash01(i, 13, 67) * 8,
        phase: hash01(i, 14, 71) * Math.PI * 2,
        colorIdx: i % 3
      });
    }

    const fireflies = [];
    for (let i = 0; i < 30; i++) {
      fireflies.push({
        baseX: 24 + hash01(i, 15, seedOffset + 73) * (VIRTUAL_W - 48),
        baseY: 132 + hash01(i, 16, seedOffset + 79) * 108,
        rx: 12 + hash01(i, 17, 83) * 20,
        ry: 6 + hash01(i, 18, 89) * 12,
        speed: 0.45 + hash01(i, 19, 97) * 0.65,
        phase: hash01(i, 20, 101) * Math.PI * 2
      });
    }

    const smoke = [];
    for (let i = 0; i < 20; i++) {
      smoke.push({
        age: hash01(i, 21, 103) * 3.6,
        maxAge: 2.8 + hash01(i, 22, 107) * 1.4,
        drift: (hash01(i, 23, 109) - 0.35) * 8
      });
    }

    const sparks = [];
    for (let i = 0; i < 16; i++) {
      sparks.push({
        age: hash01(i, 24, 113) * 1.8,
        maxAge: 1.0 + hash01(i, 25, 127) * 0.9,
        vx: (hash01(i, 26, 131) - 0.5) * 12,
        vy: -13 - hash01(i, 27, 137) * 10
      });
    }

    return { snow, petals, leaves, fireflies, smoke, sparks };
  }

  function isReducedMotion() {
    try {
      if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
        return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      }
    } catch (e) {}
    return false;
  }

  function seasonColorArray(world, season) {
    if (season === "spring") return world.springCol;
    if (season === "summer") return world.summerCol;
    if (season === "autumn") return world.autumnCol;
    return world.winterCol;
  }

  // --- Mountable Instance Controller ---

  let instanceCounter = 0;

  function mount(canvas, initialOpts) {
    const opts = initialOpts || {};
    const world = getStaticWorld();
    const id = ++instanceCounter;
    const particles = createParticles(id * 97);

    const state = {
      month: typeof opts.month === "number" ? opts.month : (new Date().getMonth() + 1),
      seasonMode: opts.seasonMode || "auto",
      timeMode: opts.timeMode || "auto",
      theme: opts.theme === "light" ? "light" : "dark",
      hourFloat: typeof opts.hourFloat === "number"
        ? opts.hourFloat
        : (new Date().getHours() + new Date().getMinutes() / 60),
      habitDoneCount: Math.max(0, Math.floor(Number(opts.habitDoneCount) || 0)),
      habitTotalCount: Math.max(0, Math.floor(Number(opts.habitTotalCount) || 0)),
      focusActive: Boolean(opts.focusActive)
    };

    let targetSeason = getSeasonForMonth(state.month, state.seasonMode);
    let fromSeason = targetSeason;
    let seasonProgress = 1;
    let transitionStartMs = 0;
    let destroyed = false;
    let rafId = null;
    let lastFrameMs = 0;
    let animTimeSec = 0;

    if (canvas) {
      canvas.width = VIRTUAL_W;
      canvas.height = VIRTUAL_H;
      if (canvas.style) {
        canvas.style.imageRendering = "pixelated";
      }
    }

    let ctx = null;
    let imgData = null;
    let buf32 = null;
    let rgbBuf = new Uint32Array(PIXEL_COUNT); // 0xRRGGBB working frame buffer for reflection pass

    try {
      if (canvas && typeof canvas.getContext === "function") {
        ctx = canvas.getContext("2d", { alpha: false });
        if (ctx) {
          ctx.imageSmoothingEnabled = false;
          if (typeof ctx.createImageData === "function") {
            imgData = ctx.createImageData(VIRTUAL_W, VIRTUAL_H);
            buf32 = new Uint32Array(imgData.data.buffer);
          }
        }
      }
    } catch (e) {
      ctx = null;
    }

    // Little-endian ABGR conversion for Uint32Array ImageData
    function toABGR(rgb) {
      return 0xFF000000 | ((rgb & 255) << 16) | (rgb & 0x00FF00) | ((rgb >> 16) & 255);
    }

    function setPixelRGB(x, y, rgb) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      if (ix < 0 || ix >= VIRTUAL_W || iy < 0 || iy >= VIRTUAL_H) return;
      rgbBuf[iy * VIRTUAL_W + ix] = rgb;
    }

    function blendPixelRGB(x, y, rgb, alpha) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      if (ix < 0 || ix >= VIRTUAL_W || iy < 0 || iy >= VIRTUAL_H) return;
      const idx = iy * VIRTUAL_W + ix;
      rgbBuf[idx] = mixRGB(rgbBuf[idx], rgb, alpha);
    }

    function addPointLight(lx, ly, radius, lightRGB, intensity, skipLayersMask) {
      const x0 = Math.max(0, Math.floor(lx - radius));
      const x1 = Math.min(VIRTUAL_W - 1, Math.ceil(lx + radius));
      const y0 = Math.max(0, Math.floor(ly - radius));
      const y1 = Math.min(VIRTUAL_H - 1, Math.ceil(ly + radius));
      const rSqMax = radius * radius;
      const lr = (lightRGB >> 16) & 255;
      const lg = (lightRGB >> 8) & 255;
      const lb = lightRGB & 255;

      for (let y = y0; y <= y1; y++) {
        const dy = y - ly;
        const rowOff = y * VIRTUAL_W;
        for (let x = x0; x <= x1; x++) {
          const dx = x - lx;
          const dSq = dx * dx + dy * dy;
          if (dSq >= rSqMax) continue;
          const i = rowOff + x;
          if (skipLayersMask && world.layer[i] === L_FG_SILH) continue;
          const falloff = 1 - Math.sqrt(dSq) / radius;
          // Ordered Bayer dithering for pixel-crisp radial glow rings!
          const dithered = clamp(falloff * falloff * intensity + bayerAt(x, y) * 0.08, 0, 1);
          if (dithered <= 0.02) continue;
          const base = rgbBuf[i];
          const br = (base >> 16) & 255;
          const bg = (base >> 8) & 255;
          const bb = base & 255;
          const nr = Math.min(255, Math.round(br + lr * dithered));
          const ng = Math.min(255, Math.round(bg + lg * dithered));
          const nb = Math.min(255, Math.round(bb + lb * dithered));
          rgbBuf[i] = packRGB(nr, ng, nb);
        }
      }
    }

    function resolveEffectiveHour() {
      if (state.timeMode === "dawn") return 6.0;
      if (state.timeMode === "day") return 11.0;
      if (state.timeMode === "dusk") return 18.2;
      if (state.timeMode === "night") return 22.0;
      // "auto": harmonize with dark/light UI theme while respecting opts.hourFloat
      if (state.theme === "dark") {
        // Keep evening/night/dusk cozy atmosphere in dark theme
        const h = state.hourFloat;
        if (h >= 7 && h < 17) return 18.6; // rich twilight dusk during daytime in dark mode
        return h;
      }
      // Light theme: crisp daytime/morning atmosphere
      const h = state.hourFloat;
      if (h < 6 || h >= 19.5) return 10.5;
      return h;
    }

    function pickSkyRamp(phase, season) {
      if (phase === "night") return SKY_RAMPS.night;
      if (phase === "dusk") return SKY_RAMPS.dusk;
      if (phase === "dawn") return SKY_RAMPS.dawn;
      if (season === "spring") return SKY_RAMPS.daySpring;
      if (season === "summer") return SKY_RAMPS.daySummer;
      if (season === "autumn") return SKY_RAMPS.dayAutumn;
      return SKY_RAMPS.dayWinter;
    }

    function renderFrame(nowMs, dtSec) {
      if (destroyed) return;

      // Advance per-pixel seasonal threshold transition
      if (seasonProgress < 1) {
        if (isReducedMotion()) {
          seasonProgress = 1;
          fromSeason = targetSeason;
        } else {
          const elapsed = nowMs - transitionStartMs;
          seasonProgress = clamp(elapsed / TRANSITION_MS, 0, 1);
          if (seasonProgress >= 1) {
            fromSeason = targetSeason;
          }
        }
      }

      const effectiveHour = resolveEffectiveHour();
      const dayInfo = getDayPhase(effectiveHour);
      const isNight = dayInfo.phase === "night";
      const isDusk = dayInfo.phase === "dusk";
      const isDawn = dayInfo.phase === "dawn";
      const nf = dayInfo.nightFactor;

      // Winter ice progress (0..1)
      let winterP = 0;
      if (targetSeason === "winter" && fromSeason === "winter") winterP = 1;
      else if (targetSeason === "winter") winterP = seasonProgress;
      else if (fromSeason === "winter") winterP = 1 - seasonProgress;

      // Ambient multiply tint & atmospheric haze color (Pixelcore computed lighting!)
      let multR = 1, multG = 1, multB = 1;
      let hazeRGB = packRGB(180, 212, 236);
      let rimRGB = packRGB(255, 240, 200);
      let rimStrength = 0.25;

      if (isNight) {
        multR = lerp(1, 0.36, nf);
        multG = lerp(1, 0.44, nf);
        multB = lerp(1, 0.72, nf);
        hazeRGB = packRGB(24, 38, 68);
        rimRGB = packRGB(154, 198, 248);
        rimStrength = 0.58;
      } else if (isDusk) {
        multR = lerp(1.06, 0.54, nf);
        multG = lerp(0.84, 0.42, nf);
        multB = lerp(0.76, 0.64, nf);
        hazeRGB = packRGB(156, 78, 88);
        rimRGB = packRGB(255, 186, 88);
        rimStrength = 0.85;
      } else if (isDawn) {
        multR = lerp(0.62, 1.04, 1 - nf);
        multG = lerp(0.58, 0.94, 1 - nf);
        multB = lerp(0.76, 0.92, 1 - nf);
        hazeRGB = packRGB(194, 146, 152);
        rimRGB = packRGB(255, 212, 144);
        rimStrength = 0.65;
      } else {
        if (targetSeason === "winter") {
          hazeRGB = packRGB(186, 208, 232);
          rimRGB = packRGB(245, 250, 255);
        } else if (targetSeason === "autumn") {
          hazeRGB = packRGB(218, 196, 174);
          rimRGB = packRGB(255, 220, 158);
        }
      }

      if (!ctx || !imgData || !buf32) return;

      const fromArr = seasonColorArray(world, fromSeason);
      const toArr = seasonColorArray(world, targetSeason);
      const skyRamp = pickSkyRamp(dayInfo.phase, targetSeason);
      const layers = world.layer;
      const thresholds = world.stageThreshold;
      const rimMask = world.rimLight;
      const shoreD = world.shoreDist;
      const wNoise = world.noise;

      // ---------- PASS 1: SKY + CELESTIAL BODIES + CLOUDS (y: 0..HORIZON_Y-1) ----------
      for (let y = 0; y < HORIZON_Y; y++) {
        const skyT = y / (HORIZON_Y - 1);
        const rowOff = y * VIRTUAL_W;
        for (let x = 0; x < VIRTUAL_W; x++) {
          const i = rowOff + x;
          if (layers[i] === L_SKY) {
            rgbBuf[i] = ditherBand(skyRamp, skyT, x, y);
          }
        }
      }

      // Stars (Night & Dusk)
      if (isNight || isDusk) {
        const starVis = isNight ? 1.0 : clamp((nf - 0.15) * 1.4, 0, 0.8);
        for (let s = 0; s < world.stars.length; s++) {
          const st = world.stars[s];
          const tw = 0.5 + 0.5 * Math.sin(animTimeSec * st.speed + st.phase);
          if (tw * starVis < 0.28) continue;
          const col = st.warm
            ? mixRGB(packRGB(140, 162, 206), packRGB(255, 236, 186), tw)
            : mixRGB(packRGB(130, 160, 210), packRGB(238, 248, 255), tw);
          setPixelRGB(st.x, st.y, col);
          if (st.big && tw > 0.72) {
            const dimCol = mixRGB(rgbBuf[st.y * VIRTUAL_W + st.x], col, 0.45);
            if (st.x > 0 && layers[st.y * VIRTUAL_W + st.x - 1] === L_SKY) setPixelRGB(st.x - 1, st.y, dimCol);
            if (st.x < VIRTUAL_W - 1 && layers[st.y * VIRTUAL_W + st.x + 1] === L_SKY) setPixelRGB(st.x + 1, st.y, dimCol);
            if (st.y > 0 && layers[(st.y - 1) * VIRTUAL_W + st.x] === L_SKY) setPixelRGB(st.x, st.y - 1, dimCol);
            if (st.y < HORIZON_Y - 1 && layers[(st.y + 1) * VIRTUAL_W + st.x] === L_SKY) setPixelRGB(st.x, st.y + 1, dimCol);
          }
        }
      }

      // Celestial Body: Moon at Night / Golden Sun nestled over Alpine Pass at Dusk & Dawn
      const celX = (isDusk || isDawn) ? 204 : 158;
      const celY = (isDusk || isDawn) ? 106 : (isNight ? 42 : 36);
      const celR = (isDusk || isDawn) ? 11 : (isNight ? 9 : 8);
      const celHaloR = (isDusk || isDawn) ? 56 : (isNight ? 36 : 30);
      const celCoreCol = isNight
        ? packRGB(238, 246, 255)
        : ((isDusk || isDawn) ? packRGB(255, 224, 138) : packRGB(255, 248, 216));
      const celHaloCol = isNight
        ? packRGB(92, 136, 208)
        : ((isDusk || isDawn) ? packRGB(246, 138, 72) : packRGB(255, 242, 198));

      // Dithered celestial atmospheric halo on sky pixels only
      for (let y = Math.max(0, celY - celHaloR); y <= Math.min(HORIZON_Y - 1, celY + celHaloR); y++) {
        for (let x = Math.max(0, celX - celHaloR); x <= Math.min(VIRTUAL_W - 1, celX + celHaloR); x++) {
          const i = y * VIRTUAL_W + x;
          if (layers[i] !== L_SKY) continue;
          const dx = x - celX;
          const dy = y - celY;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist <= celR) {
            // Moon craters at night
            if (isNight) {
              const cr = Math.sin(dx * 0.65 + dy * 0.45) + Math.cos(dx * 0.35 - dy * 0.75);
              rgbBuf[i] = cr > 0.95 ? packRGB(194, 212, 236) : celCoreCol;
            } else {
              rgbBuf[i] = celCoreCol;
            }
          } else if (dist < celHaloR) {
            const f = 1 - (dist - celR) / (celHaloR - celR);
            const strength = f * f * (isNight ? 0.45 : 0.65);
            if (strength + bayerAt(x, y) * 0.25 > 0.14) {
              rgbBuf[i] = mixRGB(rgbBuf[i], celHaloCol, clamp(strength, 0, 0.75));
            }
          }
        }
      }

      // Volumetric Drifting Pixel Clouds with Computed Sun/Moon Rim Lighting
      const reduced = isReducedMotion();
      const cloudTopCol = isNight
        ? packRGB(58, 84, 128)
        : (isDusk ? packRGB(248, 178, 126) : (isDawn ? packRGB(248, 208, 176) : packRGB(246, 250, 255)));
      const cloudMidCol = isNight
        ? packRGB(34, 52, 86)
        : (isDusk ? packRGB(168, 92, 110) : (isDawn ? packRGB(196, 152, 166) : packRGB(210, 226, 242)));
      const cloudBotCol = isNight
        ? packRGB(20, 32, 58)
        : (isDusk ? packRGB(76, 48, 84) : (isDawn ? packRGB(122, 108, 138) : packRGB(162, 188, 214)));

      for (let c = 0; c < world.clouds.length; c++) {
        const cl = world.clouds[c];
        const cxBase = Math.floor((cl.x + (reduced ? 0 : animTimeSec * cl.speed)) % (VIRTUAL_W + 80)) - 40;
        for (let p = 0; p < cl.puffs.length; p++) {
          const [ox, oy, rx, ry] = cl.puffs[p];
          const px0 = cxBase + ox;
          const py0 = cl.y + oy;
          for (let dy = -ry; dy <= ry; dy++) {
            const y = py0 + dy;
            if (y < 0 || y >= HORIZON_Y - 12) continue;
            for (let dx = -rx; dx <= rx; dx++) {
              const x = px0 + dx;
              if (x < 0 || x >= VIRTUAL_W) continue;
              const i = y * VIRTUAL_W + x;
              if (layers[i] !== L_SKY) continue;
              // Flattened bottom cumulus silhouette
              const ny = dy > 0 ? dy / (ry * 0.58) : dy / ry;
              const nx = dx / rx;
              const d = nx * nx + ny * ny;
              if (d <= 1.0) {
                const edgeDither = d > 0.78 ? (bayerAt(x, y) > 0.05) : true;
                if (!edgeDither) continue;
                const litBottom = (isDusk || isDawn) && dy >= 0;
                const litTop = !litBottom && dy < -ry * 0.25;
                let cCol = cloudMidCol;
                if (litBottom || litTop) cCol = cloudTopCol;
                else if (dy > ry * 0.12) cCol = cloudBotCol;
                rgbBuf[i] = cCol;
              }
            }
          }
        }
      }

      // ---------- PASS 2: STATIC TERRAIN, MOUNTAINS, CABIN, TREES ABOVE LAKE ----------
      const cabinWinGlow = (dayInfo.windowsLit || state.focusActive);
      const winFlicker = reduced ? 0 : Math.sin(animTimeSec * 4.2) * 0.05;
      const winColWarm = mixRGB(packRGB(255, 194, 78), packRGB(255, 232, 146), 0.65 + winFlicker);
      const winColCore = packRGB(255, 242, 182);

      for (let y = 0; y < VIRTUAL_H; y++) {
        const rowOff = y * VIRTUAL_W;
        for (let x = 0; x < VIRTUAL_W; x++) {
          const i = rowOff + x;
          const lyr = layers[i];
          if (lyr === L_SKY || lyr === L_LAKE) continue;

          // @asynkimo per-pixel stage threshold seasonal switch
          const active = seasonProgress >= 1 || computePixelActive(thresholds[i], seasonProgress);
          let col = active ? toArr[i] : fromArr[i];

          // Apply ambient day/night multiply lighting (except emissive windows)
          if (lyr === L_CABIN_WIN && cabinWinGlow) {
            col = ((x + y) % 3 === 0) ? winColCore : winColWarm;
          } else {
            let r = Math.round(((col >> 16) & 255) * multR);
            let g = Math.round(((col >> 8) & 255) * multG);
            let b = Math.round((col & 255) * multB);
            col = packRGB(r, g, b);

            // Pixelcore Solar/Lunar Rim Light on mountains & upper foliage edges
            const rim = rimMask[i];
            if (rim > 0) {
              col = mixRGB(col, rimRGB, clamp(rim * rimStrength, 0, 0.85));
            }

            // Atmospheric valley haze on far mountains & distant pines (with subtle Bayer dither)
            if (lyr === L_MTN_FAR) {
              const hazeAmt = clamp(0.18 + ((y - 70) / 110) * 0.38, 0.12, 0.56);
              if (hazeAmt + bayerAt(x, y) * 0.16 > 0.15) {
                col = mixRGB(col, hazeRGB, hazeAmt);
              }
            } else if (lyr === L_MTN_MID || lyr === L_DIST_PINE) {
              const mistBand = clamp((y - 134) / 28, 0, 1);
              if (mistBand > 0) {
                const mistAmt = mistBand * 0.42;
                if (mistAmt + bayerAt(x, y) * 0.22 > 0.14) {
                  col = mixRGB(col, hazeRGB, mistAmt);
                }
              }
            }
          }

          rgbBuf[i] = col;
        }
      }

      // ---------- PASS 3: COMPUTED MIRROR LAKE WATER REFLECTIONS + @ASYNKIMO ICE ----------
      const waterTint = isNight
        ? packRGB(12, 24, 48)
        : (isDusk ? packRGB(46, 36, 62) : (targetSeason === "winter" ? packRGB(34, 58, 86) : packRGB(24, 64, 92)));

      for (let y = HORIZON_Y; y < VIRTUAL_H; y++) {
        const dy = y - HORIZON_Y;
        const depthT = dy / (VIRTUAL_H - HORIZON_Y);
        const srcY = clamp(Math.floor(HORIZON_Y - 1 - dy * 0.92), 0, HORIZON_Y - 1);
        const rippleAmp = 0.7 + depthT * 2.4;
        const rippleShift = reduced
          ? Math.round(Math.sin(dy * 0.55) * 0.9)
          : Math.round(
              Math.sin(dy * 0.44 + animTimeSec * 2.3) * rippleAmp +
              Math.cos(dy * 0.92 - animTimeSec * 1.5) * 0.7
            );
        const rowOff = y * VIRTUAL_W;
        const srcRowOff = srcY * VIRTUAL_W;

        for (let x = 0; x < VIRTUAL_W; x++) {
          const i = rowOff + x;
          if (layers[i] !== L_LAKE) continue;

          // @asynkimo shoreline-inward ice freezing in Winter (caps at ~0.58 so center keeps a serene reflective winter mirror pool!)
          const iceStage = winterP * 0.58;
          const frozen = iceStage > 0 && computeIceFrozen(shoreD[i], wNoise[i], iceStage);
          if (frozen) {
            const sd = shoreD[i];
            const isShoreEdge = sd < 0.08;
            const isIceRim = (sd + wNoise[i]) > iceStage - 0.055;
            // Localized natural ice specular glints (NOT uniform ruled diagonal stripes!)
            const sheenPatch = Math.sin(x * 0.045 - y * 0.06) + Math.cos(x * 0.025 + y * 0.04);
            const diagGlint = sheenPatch > 1.45 && (((x + y) % 11) === 0);
            let iceCol;
            if (isIceRim || diagGlint) iceCol = ICE_PALETTE[3];
            else if (isShoreEdge) iceCol = ICE_PALETTE[2];
            else iceCol = (sd + bayerAt(x, y) * 0.14 < 0.28) ? ICE_PALETTE[2] : ICE_PALETTE[1];

            let ir = Math.round(((iceCol >> 16) & 255) * lerp(1, multR + 0.16, 0.85));
            let ig = Math.round(((iceCol >> 8) & 255) * lerp(1, multG + 0.16, 0.85));
            let ib = Math.round((iceCol & 255) * lerp(1, multB + 0.16, 0.85));
            rgbBuf[i] = packRGB(ir, ig, ib);
          } else {
            // Crisp rippled vertical reflection of the world above!
            const rx = clamp(x + rippleShift, 0, VIRTUAL_W - 1);
            const reflected = rgbBuf[srcRowOff + rx];
            const tintMix = 0.28 + depthT * 0.34;
            let wCol = mixRGB(reflected, waterTint, tintMix);

            // Subtle horizontal pixel ripple shimmer lines
            const shimmerWave = Math.sin(x * 0.11 + dy * 0.8 + (reduced ? 0 : animTimeSec * 2.0));
            if (shimmerWave > 0.92 && (y % 2 === 0)) {
              wCol = mixRGB(wCol, celCoreCol, isNight ? 0.18 : 0.25);
            }

            // Shimmering Moon / Sun vertical specular water path
            const distCelX = Math.abs(x - (celX + rippleShift * 1.4));
            const specWidth = 4 + depthT * 14;
            if (distCelX < specWidth && (dy % 2 === 0)) {
              const sWave = Math.sin(dy * 0.65 - (reduced ? 0 : animTimeSec * 3.1) + x * 0.22);
              if (sWave > 0.25 + (distCelX / specWidth) * 0.55) {
                wCol = mixRGB(wCol, celCoreCol, 0.72 * (1 - distCelX / specWidth));
              }
            }

            // Shimmering Pier Lantern reflection column in water
            if (cabinWinGlow && dy > 18 && dy < 78) {
              const distPier = Math.abs(x - (world.pierLanternX + rippleShift));
              if (distPier < 3.5 && ((dy + Math.floor(animTimeSec * 5)) % 3 !== 0)) {
                const lf = (1 - (dy - 18) / 60) * (1 - distPier / 3.8);
                wCol = mixRGB(wCol, packRGB(255, 198, 92), clamp(lf * 0.85, 0, 0.85));
              }
            }

            // Shimmering Cabin Window warm water reflection
            if (cabinWinGlow && dy > 32 && dy < 84) {
              if (x >= world.cabinWinX - 16 && x <= world.cabinWinX + 16 && (dy % 2 === 0)) {
                const wf = 1 - (dy - 32) / 52;
                if (Math.sin(x * 0.35 + dy * 0.6 + animTimeSec * 2.6) > -0.1) {
                  wCol = mixRGB(wCol, packRGB(255, 186, 82), wf * 0.45);
                }
              }
            }

            rgbBuf[i] = wCol;
          }
        }
      }

      // ---------- PASS 4: HABIT FLOWERS, SHORE LANTERNS, CAMPFIRE & COMPUTED POINT LIGHTS ----------
      const done = state.habitDoneCount;
      const flowerCount = Math.min(world.flowerSpots.length, done);
      if (winterP < 0.75 && flowerCount > 0) {
        const dim = 1 - winterP * 0.6;
        for (let f = 0; f < flowerCount; f++) {
          const sp = world.flowerSpots[f];
          const fc = mixRGB(packRGB(30, 56, 40), sp.color, dim);
          setPixelRGB(sp.x, sp.y, fc);
          setPixelRGB(sp.x + 2, sp.y - 1, fc);
          setPixelRGB(sp.x - 1, sp.y + 1, packRGB(76, 152, 74));
          setPixelRGB(sp.x + 1, sp.y, packRGB(255, 246, 188));
        }
      }

      const litLanterns = Math.min(world.lanterns.length, Math.max(done >= 2 ? 1 : 0, Math.min(3, done)));
      for (let k = 0; k < world.lanterns.length; k++) {
        const ln = world.lanterns[k];
        if (k < litLanterns || (cabinWinGlow && k === 2)) {
          setPixelRGB(ln.x, ln.y - 6, packRGB(255, 232, 138));
          addPointLight(ln.x, ln.y - 6, 18, packRGB(255, 174, 68), isNight ? 0.55 : 0.32, true);
        }
      }

      // Warm Cabin Window & Pier Lantern Computed Point Lights
      if (cabinWinGlow) {
        const lampBoost = isNight ? 1.0 : (isDusk ? 0.78 : 0.45);
        addPointLight(world.cabinWinX, 153, 46, packRGB(255, 176, 72), 0.60 * lampBoost, true);
        addPointLight(world.cabinDoorX, 156, 26, packRGB(255, 172, 68), 0.44 * lampBoost, true);
        addPointLight(world.pierLanternX, world.pierLanternY, 34, packRGB(255, 184, 78), 0.70 * lampBoost, true);
      }

      // Campfire Flames + Flickering Point Light (always gently glowing at night/dusk, roaring in Focus Mode!)
      const fireOn = state.focusActive || isNight || isDusk;
      if (fireOn) {
        const flicker = reduced ? 0 : Math.sin(animTimeSec * 12.5) * 0.12 + Math.cos(animTimeSec * 19.3) * 0.06;
        const fireScale = state.focusActive ? 1.25 : 0.85;
        const fCx = world.fireCx;
        const fCy = world.fireCy;
        const flameH = Math.round((state.focusActive ? 7 : 5) + (reduced ? 0 : Math.sin(animTimeSec * 10) * 1.3));

        for (let dy = 0; dy < flameH; dy++) {
          const w = Math.max(0, Math.round((1 - dy / flameH) * (state.focusActive ? 3.2 : 2.2)));
          const sway = reduced ? 0 : Math.round(Math.sin(animTimeSec * 9 + dy * 0.8) * 0.8);
          for (let dx = -w; dx <= w; dx++) {
            let fCol = packRGB(244, 102, 34);
            if (dy < 2 && Math.abs(dx) <= 1) fCol = packRGB(255, 246, 178);
            else if (dy < flameH * 0.55) fCol = packRGB(255, 186, 56);
            setPixelRGB(fCx + dx + sway, fCy - dy, fCol);
          }
        }
        addPointLight(
          fCx, fCy - 2,
          Math.round(38 * fireScale),
          packRGB(255, 134, 46),
          clamp((0.62 + flicker) * fireScale * (isNight ? 1.0 : 0.72), 0.25, 0.92),
          true
        );

        // Campfire sparks (pixelfx)
        const sparkCount = state.focusActive ? particles.sparks.length : 7;
        for (let s = 0; s < sparkCount; s++) {
          const sp = particles.sparks[s];
          if (!reduced) {
            sp.age += dtSec;
            if (sp.age >= sp.maxAge) sp.age = 0;
          }
          const t = sp.age / sp.maxAge;
          const sx = fCx + sp.vx * t + Math.sin(animTimeSec * 4 + s) * 2.5;
          const sy = fCy - 3 + sp.vy * t;
          if (t < 0.88) {
            setPixelRGB(sx, sy, t < 0.45 ? packRGB(255, 232, 136) : packRGB(246, 118, 48));
          }
        }
      }

      // Cabin Chimney Smoke Puffs (always gently drifting, richer in Focus/Winter!)
      const smokeActive = state.focusActive || targetSeason === "winter" || isNight || isDusk;
      if (smokeActive) {
        const smCount = state.focusActive ? particles.smoke.length : 12;
        for (let s = 0; s < smCount; s++) {
          const sm = particles.smoke[s];
          if (!reduced) {
            sm.age += dtSec;
            if (sm.age >= sm.maxAge) sm.age = 0;
          }
          const t = sm.age / sm.maxAge;
          const sx = Math.round(world.chimneyX + sm.drift * t + Math.sin(t * 5 + s) * 3.5);
          const sy = Math.round(world.chimneyY - t * 34);
          const r = t < 0.35 ? 1 : (t < 0.75 ? 2 : 3);
          const alpha = (1 - t) * (isNight ? 0.38 : 0.48);
          const smCol = isNight ? packRGB(122, 146, 182) : packRGB(224, 232, 242);
          for (let py = -r; py <= r; py++) {
            for (let px = -r; px <= r; px++) {
              if (px * px + py * py <= r * r && (alpha + bayerAt(sx + px, sy + py) * 0.25 > 0.18)) {
                blendPixelRGB(sx + px, sy + py, smCol, alpha);
              }
            }
          }
        }
      }

      // ---------- PASS 5: SEASONAL PIXELFX WEATHER PARTICLES ----------
      if (targetSeason === "winter" || (fromSeason === "winter" && seasonProgress < 0.5)) {
        const flakeCols = [packRGB(184, 206, 236), packRGB(228, 240, 255), packRGB(250, 253, 255)];
        for (let k = 0; k < particles.snow.length; k++) {
          const f = particles.snow[k];
          if (!reduced) {
            f.y += f.speed * dtSec;
            f.x += (f.drift + Math.sin(animTimeSec * 1.8 + f.sway) * 6.5) * dtSec;
            if (f.y >= VIRTUAL_H) { f.y -= VIRTUAL_H; f.x = hash01(k, Math.floor(animTimeSec * 10), 811) * VIRTUAL_W; }
            if (f.x < 0) f.x += VIRTUAL_W;
            if (f.x >= VIRTUAL_W) f.x -= VIRTUAL_W;
          }
          const ix = Math.floor(f.x);
          const iy = Math.floor(f.y);
          const fc = flakeCols[f.tier];
          if (f.tier === 2) {
            setPixelRGB(ix, iy, fc);
            setPixelRGB(ix + 1, iy, fc);
            setPixelRGB(ix, iy + 1, fc);
            setPixelRGB(ix + 1, iy + 1, fc);
          } else {
            setPixelRGB(ix, iy, fc);
          }
        }
      } else if (targetSeason === "spring") {
        const petalCols = [packRGB(252, 228, 236), packRGB(244, 167, 185), packRGB(227, 123, 153)];
        for (let k = 0; k < particles.petals.length; k++) {
          const p = particles.petals[k];
          if (!reduced) {
            p.x += (p.vx + Math.sin(animTimeSec * 2.1 + p.phase) * 5.5) * dtSec;
            p.y += (p.vy + Math.cos(animTimeSec * 1.7 + p.phase) * 2.2) * dtSec;
            if (p.y >= VIRTUAL_H) { p.y = -2; p.x = hash01(k, Math.floor(animTimeSec * 7), 821) * VIRTUAL_W; }
            if (p.x < 0) p.x += VIRTUAL_W;
          }
          const ix = Math.floor(p.x);
          const iy = Math.floor(p.y);
          const pc = petalCols[p.colorIdx];
          setPixelRGB(ix, iy, pc);
          if (p.size === 2) {
            setPixelRGB(ix + 1, iy, pc);
            setPixelRGB(ix, iy + 1, petalCols[(p.colorIdx + 1) % 3]);
          }
        }
      } else if (targetSeason === "autumn") {
        const leafCols = [packRGB(201, 74, 56), packRGB(224, 144, 60), packRGB(240, 194, 84)];
        for (let k = 0; k < particles.leaves.length; k++) {
          const lf = particles.leaves[k];
          if (!reduced) {
            lf.x += (lf.vx + Math.sin(animTimeSec * 2.3 + lf.phase) * 7.0) * dtSec;
            lf.y += (lf.vy + Math.sin(animTimeSec * 3.1 + lf.phase) * 2.5) * dtSec;
            if (lf.y >= VIRTUAL_H) { lf.y = -2; lf.x = hash01(k, Math.floor(animTimeSec * 7), 829) * VIRTUAL_W; }
            if (lf.x < 0) lf.x += VIRTUAL_W;
          }
          const ix = Math.floor(lf.x);
          const iy = Math.floor(lf.y);
          const lc = leafCols[lf.colorIdx];
          setPixelRGB(ix, iy, lc);
          setPixelRGB(ix + 1, iy + ((k & 1) ? 1 : 0), lc);
        }
      } else if (targetSeason === "summer") {
        // Golden fireflies glowing softly over reeds and lake
        for (let k = 0; k < particles.fireflies.length; k++) {
          const ff = particles.fireflies[k];
          const fx = ff.baseX + Math.sin(animTimeSec * ff.speed + ff.phase) * ff.rx;
          const fy = ff.baseY + Math.cos(animTimeSec * ff.speed * 0.8 + ff.phase) * ff.ry;
          const pulse = 0.35 + 0.65 * Math.max(0, Math.sin(animTimeSec * 2.6 + ff.phase));
          if (pulse < 0.42) continue;
          const ix = Math.floor(fx);
          const iy = Math.floor(fy);
          setPixelRGB(ix, iy, packRGB(255, 248, 168));
          const halo = packRGB(246, 214, 86);
          const ha = pulse * (isNight ? 0.52 : 0.28);
          blendPixelRGB(ix - 1, iy, halo, ha);
          blendPixelRGB(ix + 1, iy, halo, ha);
          blendPixelRGB(ix, iy - 1, halo, ha);
          blendPixelRGB(ix, iy + 1, halo, ha);
        }
      }

      // Copy RGB working buffer to ImageData ABGR buffer and blit!
      for (let i = 0; i < PIXEL_COUNT; i++) {
        buf32[i] = toABGR(rgbBuf[i]);
      }
      ctx.putImageData(imgData, 0, 0);
    }

    function loop(nowMs) {
      if (destroyed) return;
      if (lastFrameMs === 0) lastFrameMs = nowMs;
      const elapsed = nowMs - lastFrameMs;
      if (elapsed >= FRAME_INTERVAL_MS || animTimeSec === 0) {
        const dtSec = Math.min(0.1, Math.max(0.016, elapsed / 1000));
        lastFrameMs = nowMs;
        if (!isReducedMotion()) animTimeSec += dtSec;
        renderFrame(nowMs, dtSec);
      }
      if (!isReducedMotion() && typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(loop);
      }
    }

    function startLoop() {
      if (destroyed) return;
      const now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
      renderFrame(now, 0.042);
      if (!isReducedMotion() && typeof requestAnimationFrame === "function") {
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        rafId = requestAnimationFrame(loop);
      }
    }

    function setState(patch) {
      if (destroyed || !patch || typeof patch !== "object") return;
      if (typeof patch.month === "number" && Number.isFinite(patch.month)) state.month = patch.month;
      if (typeof patch.seasonMode === "string") state.seasonMode = patch.seasonMode;
      if (typeof patch.timeMode === "string") state.timeMode = patch.timeMode;
      if (patch.theme === "light" || patch.theme === "dark") state.theme = patch.theme;
      if (typeof patch.hourFloat === "number" && Number.isFinite(patch.hourFloat)) state.hourFloat = patch.hourFloat;
      if (typeof patch.habitDoneCount === "number" && Number.isFinite(patch.habitDoneCount)) {
        state.habitDoneCount = Math.max(0, Math.floor(patch.habitDoneCount));
      }
      if (typeof patch.habitTotalCount === "number" && Number.isFinite(patch.habitTotalCount)) {
        state.habitTotalCount = Math.max(0, Math.floor(patch.habitTotalCount));
      }
      if (typeof patch.focusActive === "boolean") state.focusActive = patch.focusActive;

      const nextSeason = getSeasonForMonth(state.month, state.seasonMode);
      if (nextSeason !== targetSeason) {
        if (isReducedMotion()) {
          fromSeason = nextSeason;
          targetSeason = nextSeason;
          seasonProgress = 1;
        } else {
          fromSeason = targetSeason;
          targetSeason = nextSeason;
          seasonProgress = 0;
          transitionStartMs = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
        }
      }

      if (isReducedMotion() || rafId === null) {
        const now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
        renderFrame(now, 0.042);
      }
    }

    function getState() {
      return {
        month: state.month,
        seasonMode: state.seasonMode,
        timeMode: state.timeMode,
        theme: state.theme,
        season: targetSeason,
        fromSeason: fromSeason,
        seasonProgress: seasonProgress,
        hourFloat: state.hourFloat,
        habitDoneCount: state.habitDoneCount,
        habitTotalCount: state.habitTotalCount,
        focusActive: state.focusActive
      };
    }

    function destroy() {
      destroyed = true;
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      rafId = null;
    }

    startLoop();

    return {
      setState: setState,
      getState: getState,
      destroy: destroy
    };
  }

  Cal.pixelWorld = {
    VIRTUAL_W: VIRTUAL_W,
    VIRTUAL_H: VIRTUAL_H,
    getSeasonForMonth: getSeasonForMonth,
    getDayPhase: getDayPhase,
    computePixelActive: computePixelActive,
    computeIceFrozen: computeIceFrozen,
    mount: mount
  };
})();
