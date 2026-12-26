(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  // 16:9 HD pixel-art virtual canvas (480x270 — scales cleanly to 1440/1920/2560)
  const VIRTUAL_W = 480;
  const VIRTUAL_H = 270;
  const PIXEL_COUNT = VIRTUAL_W * VIRTUAL_H;
  const HORIZON_Y = 162;
  const TRANSITION_MS = 1600;
  const FRAME_INTERVAL_MS = 34; // ~30fps crisp studio pixel cadence

  const VALID_SCENES = ["lakeside", "lighthouse", "rain", "island"];
  const SCENES = [
    { id: "lakeside", name: "Hồ rừng 4 mùa", shortName: "Hồ rừng", supportsSeasons: true },
    { id: "lighthouse", name: "Hải đăng gió biển", shortName: "Hải đăng", supportsSeasons: false },
    { id: "rain", name: "Trạm chờ mưa", shortName: "Trạm mưa", supportsSeasons: false },
    { id: "island", name: "Đảo nổi thiên văn", shortName: "Đảo nổi", supportsSeasons: false }
  ];

  function normalizeSceneId(id) {
    return VALID_SCENES.indexOf(id) !== -1 ? id : "lakeside";
  }

  // Layer IDs (Lakeside 4-Season World)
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
    h = Math.imul(h ^ (h >>> 13), 1274126177);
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
    const seam = clamp((frac - 0.70) / 0.30, 0, 1);
    return seam > dfBay(x, y) ? stops[i1] : stops[i0];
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

  // =========================================================================
  // SCENE 1: LAKESIDE FOREST CABIN (4 SEASONS + RICH LIVING ANIMATION)
  // =========================================================================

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

  // Crisp pixel moored wooden rowboat sprite (22x8)
  const ROWBOAT_ART = [
    "......................",
    "....OO.........OO.....",
    "..OOwwOOOOOOOOOwwOO...",
    ".OwwwwBBBBBBBBBwwwwO..",
    ".OdddBBBBBBBBBBBdddO..",
    "..OdddddddddddddddO...",
    "...OkkkkkkkkkkkkkO....",
    "....OOOOOOOOOOOOO....."
  ];

  const ALPINE_BIRD_FRAMES = [
    ["O.....O", ".OO.OO.", "...O..."],
    [".......", "OO...OO", "..OOO.."]
  ];

  function buildStaticWorld() {
    const layer = new Uint8Array(PIXEL_COUNT);
    const springCol = new Uint32Array(PIXEL_COUNT);
    const summerCol = new Uint32Array(PIXEL_COUNT);
    const autumnCol = new Uint32Array(PIXEL_COUNT);
    const winterCol = new Uint32Array(PIXEL_COUNT);
    const stageThreshold = new Float32Array(PIXEL_COUNT);
    const shoreDist = new Float32Array(PIXEL_COUNT);
    const noise = new Float32Array(PIXEL_COUNT);
    const rimLight = new Float32Array(PIXEL_COUNT);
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

    for (let y = 0; y < VIRTUAL_H; y++) {
      for (let x = 0; x < VIRTUAL_W; x++) {
        noise[idxOf(x, y)] = (hash01(x, y, 17) - 0.5) * 0.22;
      }
    }

    // 1. Multi-plane jagged Alpine Mountain ridges (with dramatic V-notch at x=204)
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

    // Far Alpine Mountain Plane
    for (let x = 0; x < VIRTUAL_W; x++) {
      const topY = mtnFarHeight[x];
      const slopeL = (x > 2 ? mtnFarHeight[x - 2] : topY) - topY;
      const slopeR = (x < VIRTUAL_W - 3 ? mtnFarHeight[x + 2] : topY) - topY;
      const facingPass = x < PASS_X ? slopeR : slopeL;
      for (let y = topY; y < HORIZON_Y; y++) {
        const depthFromRidge = y - topY;
        const h = hash01(x, y, 29);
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

    // Mid Alpine Ridge Plane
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

    // 2. Distant Far-Shore Conifer Treeline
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

    // 3. Expansive Mirror Lake
    for (let y = HORIZON_Y; y < VIRTUAL_H; y++) {
      for (let x = 0; x < VIRTUAL_W; x++) {
        const i = idxOf(x, y);
        layer[i] = L_LAKE;
        pondMask[i] = 1;
        stageThreshold[i] = 0.5;
      }
    }

    // 4. Sculpted Lakeside Banks
    function bankTopAt(x) {
      if (x < 148) {
        const t = x / 148;
        const curve = 152 + Math.pow(t, 1.85) * 44 + Math.sin(x * 0.09) * 2.5 + Math.cos(x * 0.21) * 1.4;
        return Math.round(curve);
      }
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

    const shoreEdgePixels = [];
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
        if (bot + 1 < VIRTUAL_H && (x < 147 || x > 253)) {
          shoreEdgePixels.push({ x: x, y: bot + 1 });
        }
      }
    }

    // 5. Winding Pebble Path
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

    // 6. Weathered Wooden Pier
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
    // Wrought-Iron Pier Lantern Post & Arm (hanging lantern body animates dynamically with breeze!)
    for (let y = 150; y <= 174; y++) {
      setPx(197, y, L_LANTERN, packRGB(38, 42, 54), packRGB(38, 42, 54), packRGB(38, 42, 54), packRGB(46, 54, 72), 0.9, 0);
    }
    for (let x = 193; x <= 198; x++) {
      setPx(x, 150, L_LANTERN, packRGB(42, 46, 60), packRGB(42, 46, 60), packRGB(42, 46, 60), packRGB(232, 242, 255), 0.2, 0);
    }

    // 7. Compute Exact BFS Shore Distance on Lake for @asynkimo Inward Freezing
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

    // 8. Hero Cozy Lakeside Timber Cabin
    const cabOff = -72;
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

    // 9. Painterly Multi-Cluster Foliage & Conifer Engine
    function drawDetailedPine(cx, topY, height, maxHalfW, seed) {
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
            if (dy >= tierH - 1 && (Math.abs(dx) % 2 === 1) && h < 0.55) continue;
            if (Math.abs(dx) === w && h < 0.35) continue;
            const relX = dx / Math.max(1, w);
            const isRim = (dx === w && cx < PASS_X) || (dx === -w && cx > PASS_X);
            let sh = 1;
            if (frac > 0.72 || (relX < -0.35 && cx > PASS_X) || (relX > 0.35 && cx < PASS_X)) sh = 0;
            if (frac < 0.42 && ((cx < PASS_X && relX > 0) || (cx >= PASS_X && relX < 0))) sh = 3;
            else if (frac < 0.62 && h > 0.42) sh = 2;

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

    function drawPainterlyCanopy(subClusters, seed, isBirch) {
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
            const tuft = hash01(x >> 1, y >> 1, seed + 503);
            const r = Math.sqrt(dx * dx + dy * dy) / scallop;
            if (r <= 0.98 + (tuft - 0.5) * 0.22) {
              const isOutline = r > 0.88 && dy > 0.05;
              const lightDot = -dy * 0.72 + (cx < PASS_X ? dx * 0.45 : -dx * 0.45) + (tuft - 0.5) * 0.35;
              let sh = 2;
              if (isOutline || lightDot < -0.35) sh = 0;
              else if (lightDot < 0.02) sh = 1;
              else if (lightDot > 0.38) sh = 3;

              const spIdx = (!isBirch && sh === 3 && tuft > 0.52) ? 4 : sh;
              const auWave = Math.sin(x * 0.11 + y * 0.13 + seed) + (tuft - 0.5) * 0.6;
              let auIdx = sh;
              if (sh === 0) auIdx = 0;
              else if (sh === 1) auIdx = 1;
              else if (auWave > 0.45) auIdx = 4;
              else if (auWave < -0.25) auIdx = 2;
              else auIdx = 3;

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

    drawDetailedPine(16, 68, 96, 20, 201);
    drawDetailedPine(42, 86, 78, 17, 211);
    drawDetailedPine(128, 116, 52, 12, 223);

    drawGnarledTrunk(74, 108, 174, 5.2, -4.5);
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

    // 10. Stone Campfire Pit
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

    // 11. Habit-Reactive Shore Lanterns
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

    const flowerSpots = [
      { x: 58, y: 180, color: packRGB(246, 132, 168) },
      { x: 76, y: 184, color: packRGB(252, 214, 92) },
      { x: 112, y: 183, color: packRGB(190, 152, 248) },
      { x: 274, y: 179, color: packRGB(252, 146, 114) },
      { x: 306, y: 176, color: packRGB(134, 216, 248) },
      { x: 342, y: 178, color: packRGB(252, 244, 224) }
    ];

    // Dynamic swaying lakeside reed clusters
    const reedClusters = [
      { x: 112, y: 194, stalks: [[-3, 11, true], [0, 14, false], [3, 10, true]], phase: 0.4 },
      { x: 125, y: 192, stalks: [[-2, 12, false], [1, 15, true], [4, 9, false]], phase: 1.7 },
      { x: 141, y: 191, stalks: [[-2, 10, true], [1, 12, false]], phase: 2.9 },
      { x: 254, y: 189, stalks: [[-2, 11, false], [1, 13, true], [4, 10, false]], phase: 0.9 },
      { x: 268, y: 187, stalks: [[-2, 12, true], [1, 14, false], [3, 11, true]], phase: 2.1 },
      { x: 284, y: 185, stalks: [[-1, 11, false], [2, 13, true]], phase: 3.4 }
    ];

    // 12. Foreground Bottom-Corner Rocky Mounds (grass blades animate dynamically!)
    const fgGrassBlades = [];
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
        if ((x % 6 === 0) && frac > 0.22) {
          fgGrassBlades.push({
            x: x,
            baseY: VIRTUAL_H - 1 - moundH,
            h: 5 + Math.floor(h * 8),
            dir: isRight ? -1 : 1,
            phase: h * Math.PI * 2
          });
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

    // Sculpted billowing cumulus clouds (faster noticeable serene drift)
    const clouds = [
      { x: 34,  y: 28, speed: 2.2, puffs: [[0,1,20,7],[12,-4,16,9],[26,-2,15,7],[-14,2,14,5],[38,2,12,4]] },
      { x: 174, y: 22, speed: 1.5, puffs: [[0,1,22,7],[14,-6,18,10],[30,-2,16,7],[-16,2,15,5],[44,2,13,4]] },
      { x: 326, y: 30, speed: 2.6, puffs: [[0,1,19,7],[13,-5,16,9],[27,-1,15,7],[-14,2,13,5]] },
      { x: 430, y: 20, speed: 1.8, puffs: [[0,1,16,6],[11,-4,14,8],[24,0,12,5],[-11,2,11,4]] },
      { x: 102, y: 52, speed: 1.1, puffs: [[0,0,15,5],[11,-3,13,6],[22,0,11,4]] },
      { x: 266, y: 56, speed: 1.0, puffs: [[0,0,17,5],[13,-3,14,6],[25,0,12,4]] }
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
      reedClusters,
      fgGrassBlades,
      shoreEdgePixels,
      pilings,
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
    for (let i = 0; i < 65; i++) {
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
    for (let i = 0; i < 60; i++) {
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
    for (let i = 0; i < 34; i++) {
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
        drift: (hash01(i, 23, 109) - 0.35) * 9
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

  // =========================================================================
  // CPU DEFERRED 2D PIXEL ART ENGINE (SCENES 2–4: LIGHTHOUSE, RAIN, ISLAND)
  // Zero WebGL shader compile (instant ~30–55ms bake, cached, 0 browser freeze)
  // =========================================================================

  const DF = { UNLIT: 1, TRANSL: 2, EMIS: 4, WATER: 16, SKY: 32, CLOUD: 64, OBJ: 128 };
  const DF_BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const dfBay = function (x, y) { return (DF_BAYER[((y & 3) << 2) | (x & 3)] + 0.5) / 16; };

  const DF_S2L = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    DF_S2L[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  const DF_L2S = new Uint8Array(4097);
  for (let i = 0; i <= 4096; i++) {
    const v = i / 4096;
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    DF_L2S[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
  }
  const dfL2B = function (v) { return v <= 0 ? 0 : (v >= 1 ? 255 : DF_L2S[(v * 4096 + 0.5) | 0]); };
  const dfFract = function (v) { return v - Math.floor(v); };
  const dfCyc = function (t, p, ph) { return dfFract(t / p + (ph || 0)); };
  const dfMixHex = function (a, b, t) {
    const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
    const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
    const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
    return ((r + 0.5) << 16) | ((g + 0.5) << 8) | (bl + 0.5);
  };
  const dfToABGR = function (c) {
    return (0xff000000 | ((c & 255) << 16) | (c & 0xff00) | ((c >> 16) & 255)) >>> 0;
  };

  function dfNewLayer() {
    return {
      col: new Int32Array(PIXEL_COUNT).fill(-1),
      nx: new Int8Array(PIXEL_COUNT),
      ny: new Int8Array(PIXEL_COUNT),
      z: new Uint8Array(PIXEL_COUNT),
      fl: new Uint8Array(PIXEL_COUNT),
      ao: new Uint8Array(PIXEL_COUNT)
    };
  }
  const dfQn = function (v) { return Math.max(-127, Math.min(127, Math.round((v || 0) * 127))); };
  function dfPut(L, x, y, c, nx, ny, z, fl) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || x >= VIRTUAL_W || y < 0 || y >= VIRTUAL_H) return;
    const i = y * VIRTUAL_W + x;
    L.col[i] = c; L.nx[i] = dfQn(nx); L.ny[i] = dfQn(ny); L.z[i] = z; L.fl[i] = fl || 0;
  }
  function dfMerge(dst, src) {
    for (let i = 0; i < PIXEL_COUNT; i++) {
      if (src.col[i] === -1) continue;
      dst.col[i] = src.col[i]; dst.nx[i] = src.nx[i]; dst.ny[i] = src.ny[i]; dst.z[i] = src.z[i]; dst.fl[i] = src.fl[i];
    }
  }
  function dfOutline(L, col, z) {
    const m = new Uint8Array(PIXEL_COUNT);
    for (let i = 0; i < PIXEL_COUNT; i++) if (L.col[i] !== -1) m[i] = 1;
    for (let y = 1; y < VIRTUAL_H - 1; y++) {
      for (let x = 1; x < VIRTUAL_W - 1; x++) {
        const i = y * VIRTUAL_W + x;
        if (m[i]) continue;
        if (m[i - 1] || m[i + 1] || m[i - VIRTUAL_W] || m[i + VIRTUAL_W]) {
          L.col[i] = col; L.nx[i] = 0; L.ny[i] = 0; L.z[i] = z; L.fl[i] = DF.UNLIT | DF.OBJ;
        }
      }
    }
  }
  function dfFillPoly(pts, cb) {
    let y0 = 1e9, y1 = -1e9;
    for (let p = 0; p < pts.length; p++) {
      if (pts[p][1] < y0) y0 = pts[p][1];
      if (pts[p][1] > y1) y1 = pts[p][1];
    }
    for (let y = Math.ceil(y0); y <= Math.floor(y1); y++) {
      const yc = y + 0.01, xs = [];
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k], b = pts[(k + 1) % pts.length];
        if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
          xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
      }
      xs.sort(function (p, q) { return p - q; });
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.round(xs[k]); x <= Math.round(xs[k + 1]); x++) cb(x, y);
      }
    }
  }
  function dfSkyGrad(L, y0, y1, cols, fl, z) {
    const n = cols.length - 1;
    for (let y = y0; y <= y1; y++) {
      const tt = ((y - y0) / Math.max(1, y1 - y0)) * n;
      const b = Math.min(n - 1, Math.floor(tt));
      const f = clamp((tt - b - 0.72) / 0.28, 0, 1);
      for (let x = 0; x < VIRTUAL_W; x++) dfPut(L, x, y, f > dfBay(x, y) ? cols[b + 1] : cols[b], 0, 0, z, fl);
    }
  }
  function dfRockMass(L, mask, bb, ramp, seed, z, o) {
    o = o || {};
    const cw = o.cell ? o.cell[0] : 22, body = o.body == null ? 2 : o.body;
    const strataH = o.strata || 11;
    for (let y = bb.y0; y <= bb.y1; y++) {
      for (let x = bb.x0; x <= bb.x1; x++) {
        if (!mask(x, y)) continue;
        if (o.soilTop) {
          const st = o.soilTop(x);
          if (y < st + o.soilDepth) {
            const k = y - st;
            const sc = k < 2 ? o.soil[2] : (k > o.soilDepth - 3 && hash01(x >> 1, y, seed + 9) > 0.65) ? o.soil[0] : o.soil[1];
            dfPut(L, x, y, sc, 0, 0.15, z, o.fl);
            continue;
          }
        }
        const waveY = Math.round(Math.sin(x * 0.055 + seed) * 2.2 + Math.cos(x * 0.14 - seed) * 1.1);
        const sy = y + waveY;
        const band = Math.floor(sy / strataH);
        const inBand = ((sy % strataH) + strataH) % strataH;
        const colShift = Math.floor(hash01(band, 3, seed) * cw);
        const blkX = Math.floor((x + colShift) / cw);
        const lx = ((x + colShift) % cw + cw) % cw;
        const id = hash01(blkX, band, seed + 13);

        let nx = (id < 0.42 ? -0.52 : id < 0.72 ? -0.1 : 0.56);
        let ny = inBand <= 2 ? -0.72 : (inBand >= strataH - 2 ? 0.55 : (id < 0.5 ? -0.15 : 0.2));
        if (!mask(x - 3, y)) nx = Math.min(nx, -0.72);
        if (!mask(x + 3, y)) nx = Math.max(nx, 0.72);
        if (!mask(x, y - 3)) ny = Math.min(ny, -0.78);
        if (!mask(x, y + 3)) ny = Math.max(ny, 0.72);

        let step = body + (id < 0.30 ? -1 : id > 0.72 ? 1 : 0);
        if (inBand === 0) step = body + 1;
        else if (inBand === strataH - 1) step = body - 1;
        else if (lx === 0 && hash01(blkX, band, seed + 19) > 0.42) step = body - 1;
        if (o.wetY != null && y >= o.wetY) step--;
        if (!mask(x - 2, y) && inBand < strataH - 2) step = Math.min(ramp.length - 1, step + 1);
        if (!mask(x, y + 4)) step = Math.max(0, step - 1);

        let c = ramp[clamp(step, 0, ramp.length - 1)];
        if (o.lichen && inBand === 1 && hash01(x >> 2, band, seed + 21) > 1 - (o.lichenP || 0.08)) c = o.lichen;
        dfPut(L, x, y, c, nx, ny, z, o.fl);
      }
    }
  }
  function dfGrassCap(L, x0, x1, topFn, ramp, seed, z, o) {
    o = o || {};
    for (let x = x0; x <= x1; x++) {
      if (o.skip && o.skip(x)) continue;
      const top = topFn(x), th = 3 + Math.floor(hash01(x >> 1, 1, seed) * 3);
      for (let k = 0; k < th; k++) dfPut(L, x, top + k, k === 0 ? ramp[3] : k === 1 ? ramp[2] : k === th - 1 ? ramp[0] : ramp[1], 0, -0.85 + k * 0.28, z, o.fl);
      const hb = hash01(x, 2, seed);
      if (hb > 0.5) dfPut(L, x, top - 1, ramp[hb > 0.8 ? 4 : 3], -0.1, -0.9, z, o.fl);
      if (hb > 0.88) dfPut(L, x, top - 2, ramp[4], 0, -0.9, z, o.fl);
      if (o.droop && hash01(x >> 1, 3, seed) > 0.72) {
        const len = 1 + Math.floor(hash01(x, 4, seed) * o.droop);
        for (let j = 0; j < len; j++) dfPut(L, x, top + th + j, ramp[j === len - 1 ? 0 : 1], 0, 0.3, z, o.fl);
      }
      if (o.flowers && hash01(x, 6, seed) > 1 - o.flowers) {
        const fc = o.flowerCols[Math.floor(hash01(x, 7, seed) * o.flowerCols.length)];
        dfPut(L, x, top - 1, fc, 0, -0.6, z, o.fl);
        if (hash01(x, 8, seed) > 0.4) dfPut(L, x + 1, top - 1, fc, 0, -0.6, z, o.fl);
      }
    }
  }
  function dfLeafCluster(L, cx, cy, rx, ry, seed, ramp, z, fl) {
    for (let y = Math.floor(cy - ry - 3); y <= Math.ceil(cy + ry + 3); y++) {
      for (let x = Math.floor(cx - rx - 3); x <= Math.ceil(cx + rx + 3); x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry, a = Math.atan2(dy, dx);
        const lobe = 1 + 0.15 * Math.sin(a * 5 + seed) + 0.1 * Math.cos(a * 9 - seed * 2) + 0.05 * Math.sin(a * 14 + seed);
        if (Math.hypot(dx, dy) / lobe > 1) continue;
        const lit = -dy * 0.7 - dx * 0.3 + (hash01(x >> 1, y >> 1, seed + 3) - 0.5) * 0.25;
        const idx = lit < -0.3 ? 0 : lit < 0.02 ? 1 : lit < 0.34 ? 2 : 3;
        dfPut(L, x, y, ramp[idx], dx * 0.7, dy * 0.75 - 0.1, z, fl);
      }
    }
    const n = Math.round((rx * ry) / 10);
    for (let k = 0; k < n; k++) {
      const a = hash01(k, 1, seed + 5) * Math.PI * 2, r = Math.sqrt(hash01(k, 2, seed + 5)) * 0.88;
      const fx = Math.round(cx + Math.cos(a) * rx * r), fy = Math.round(cy + Math.sin(a) * ry * r);
      const dx = (fx - cx) / rx, dy = (fy - cy) / ry, lit = -dy * 0.7 - dx * 0.3;
      const idx = lit < -0.3 ? 0 : lit < 0.02 ? 1 : lit < 0.34 ? 2 : 3;
      const hi = ramp[Math.min(ramp.length - 1, idx + 1)], md = ramp[idx], lo = ramp[Math.max(0, idx - 1)];
      const nx = dx * 0.6, ny = dy * 0.6 - 0.1;
      dfPut(L, fx, fy - 1, hi, nx, ny - 0.2, z, fl); dfPut(L, fx - 1, fy, hi, nx - 0.2, ny, z, fl);
      dfPut(L, fx, fy, md, nx, ny, z, fl); dfPut(L, fx + 1, fy, md, nx + 0.2, ny, z, fl);
      dfPut(L, fx, fy + 1, lo, nx, ny + 0.3, z, fl); dfPut(L, fx + 1, fy + 1, lo, nx, ny + 0.3, z, fl);
    }
  }
  function dfBakeAO(L, str, bb) {
    const offs = [[-3, -3], [0, -3], [3, -3], [-3, 0], [3, 0], [-2, -1], [2, -1], [0, -2], [-3, 2], [3, 2]];
    for (let y = bb.y0; y <= bb.y1; y++) {
      for (let x = bb.x0; x <= bb.x1; x++) {
        const i = y * VIRTUAL_W + x;
        if (L.col[i] === -1 || (L.fl[i] & DF.UNLIT)) continue;
        const z0 = L.z[i]; let h = 0;
        for (let k = 0; k < offs.length; k++) {
          const xx = x + offs[k][0], yy = y + offs[k][1];
          if (xx < 0 || xx >= VIRTUAL_W || yy < 0 || yy >= VIRTUAL_H) continue;
          const j = yy * VIRTUAL_W + xx;
          if (L.col[j] !== -1 && L.z[j] + 6 < z0 && !(L.fl[j] & DF.SKY)) h++;
        }
        L.ao[i] = Math.min(255, Math.round((h / offs.length) * 255 * str * 1.6));
      }
    }
  }
  function dfBakeLight(L, cfg) {
    const r = new Float32Array(PIXEL_COUNT), g = new Float32Array(PIXEL_COUNT), b = new Float32Array(PIXEL_COUNT);
    const abgr = new Uint32Array(PIXEL_COUNT);
    let x0 = VIRTUAL_W, y0 = VIRTUAL_H, x1 = -1, y1 = -1;
    for (let i = 0; i < PIXEL_COUNT; i++) {
      const c = L.col[i];
      if (c === -1) continue;
      const x = i % VIRTUAL_W, y = (i / VIRTUAL_W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const ar = DF_S2L[(c >> 16) & 255], ag = DF_S2L[(c >> 8) & 255], ab = DF_S2L[c & 255];
      let rr = ar, gg = ag, bb = ab;
      if (!(L.fl[i] & DF.UNLIT)) {
        const nx = L.nx[i] / 127, ny = L.ny[i] / 127, nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
        const ndl = nx * cfg.lx + ny * cfg.ly;
        let diff = Math.max(0, 0.5 * nz + 0.62 * ndl);
        if (L.fl[i] & DF.TRANSL) diff += 0.12 * Math.max(0, -ndl);
        const ao = 1 - (L.ao[i] / 255) * 0.7;
        rr = ar * (cfg.amb[0] + cfg.key[0] * diff) * ao;
        gg = ag * (cfg.amb[1] + cfg.key[1] * diff) * ao;
        bb = ab * (cfg.amb[2] + cfg.key[2] * diff) * ao;
        const m = Math.max(rr, gg, bb);
        if (m > cfg.clamp) { const s = cfg.clamp / m; rr *= s; gg *= s; bb *= s; }
      }
      r[i] = rr; g[i] = gg; b[i] = bb;
      abgr[i] = (0xff000000 | (dfL2B(bb) << 16) | (dfL2B(gg) << 8) | dfL2B(rr)) >>> 0;
    }
    return { G: L, r: r, g: g, b: b, abgr: abgr, clamp: cfg.clamp, bbox: { x0: x0, y0: y0, x1: x1, y1: y1 } };
  }

  function dfSprite(w, h) { return { w: w, h: h, p: new Int32Array(w * h).fill(-1) }; }
  function dfSp(s, x, y, c) { x = Math.round(x); y = Math.round(y); if (x >= 0 && x < s.w && y >= 0 && y < s.h) s.p[y * s.w + x] = c; }
  function dfSpOutline(s, col) {
    const m = s.p.slice();
    for (let y = 0; y < s.h; y++) {
      for (let x = 0; x < s.w; x++) {
        if (m[y * s.w + x] !== -1) continue;
        const n = function (xx, yy) { return xx >= 0 && xx < s.w && yy >= 0 && yy < s.h && m[yy * s.w + xx] !== -1; };
        if (n(x - 1, y) || n(x + 1, y) || n(x, y - 1) || n(x, y + 1)) s.p[y * s.w + x] = col;
      }
    }
  }
  function dfAscii(rows, pal) {
    const s = dfSprite(rows[0].length, rows.length);
    for (let y = 0; y < rows.length; y++) {
      const row = rows[y];
      for (let x = 0; x < row.length; x++) {
        if (pal[row[x]] !== undefined) s.p[y * s.w + x] = pal[row[x]];
      }
    }
    return s;
  }
  function dfRectPut(L, x, y, w, h, c, z) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) dfPut(L, xx, yy, c, 0, 0, z, DF.OBJ);
  }
  function dfRectPutF(L, x, y, w, h, c, z) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) dfPut(L, xx, yy, c, 0, 0, z, DF.UNLIT);
  }
  function dfCloudSprite(w, h, seed, hi, md, lo) {
    const s = dfSprite(w, h);
    const peakX = w * (0.36 + hash01(seed, 1, 13) * 0.28);
    const lobes = [
      { x: peakX, y: h - 3 - h * 0.28, rx: w * 0.24, ry: h * 0.58 },
      { x: peakX - w * 0.21, y: h - 3 - h * 0.16, rx: w * 0.19, ry: h * 0.38 },
      { x: peakX + w * 0.22, y: h - 3 - h * 0.14, rx: w * 0.20, ry: h * 0.36 },
      { x: w * 0.16, y: h - 3, rx: w * 0.14, ry: h * 0.18 },
      { x: w * 0.84, y: h - 3, rx: w * 0.14, ry: h * 0.18 }
    ];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let minD = 9, topY = h;
        for (let k = 0; k < lobes.length; k++) {
          const L = lobes[k];
          const d = Math.hypot((x - L.x) / L.rx, (y - L.y) / L.ry);
          if (d < minD) { minD = d; topY = Math.min(topY, L.y - L.ry); }
        }
        const flatBase = y >= h - 4 && y <= h - 1 && x >= w * 0.08 && x <= w * 0.92;
        if (minD > 1 && !flatBase) continue;
        const relY = (y - topY) / Math.max(4, h - 1 - topY);
        const c = y >= h - 2 ? lo : (relY < 0.40 && x < peakX + w * 0.26) ? hi : (relY > 0.78 ? lo : md);
        dfSp(s, x, y, c);
      }
    }
    return s;
  }

  // Deferred per-frame scratch buffers (single-threaded synchronous render per frame)
  let dfOut32 = null;
  let dfTopL = null;
  let dfAccR = null, dfAccG = null, dfAccB = null;
  let dfLayersNow = [];
  let dfBG = null;
  let dfDirty = null;

  function ensureDeferredScratch() {
    if (!dfTopL) {
      dfTopL = new Uint8Array(PIXEL_COUNT);
      dfAccR = new Float32Array(PIXEL_COUNT);
      dfAccG = new Float32Array(PIXEL_COUNT);
      dfAccB = new Float32Array(PIXEL_COUNT);
    }
  }
  const dfInb = function (x, y) { return x >= 0 && x < VIRTUAL_W && y >= 0 && y < VIRTUAL_H; };
  function dfBlendI(i, c, a) {
    const d = dfOut32[i], dr = d & 255, dg = (d >>> 8) & 255, db = (d >>> 16) & 255;
    const r = dr + (((c >> 16) & 255) - dr) * a;
    const g = dg + (((c >> 8) & 255) - dg) * a;
    const b = db + ((c & 255) - db) * a;
    dfOut32[i] = (0xff000000 | ((b + 0.5) << 16) | ((g + 0.5) << 8) | (r + 0.5)) >>> 0;
  }
  function dfAddI(i, c, a) {
    const d = dfOut32[i];
    const r = Math.min(255, (d & 255) + ((c >> 16) & 255) * a);
    const g = Math.min(255, ((d >>> 8) & 255) + ((c >> 8) & 255) * a);
    const b = Math.min(255, ((d >>> 16) & 255) + (c & 255) * a);
    dfOut32[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
  }
  function dfPx(x, y, c) { x = Math.round(x); y = Math.round(y); if (dfInb(x, y)) dfOut32[y * VIRTUAL_W + x] = dfToABGR(c); }
  function dfBlend(x, y, c, a) { x = Math.round(x); y = Math.round(y); if (dfInb(x, y)) dfBlendI(y * VIRTUAL_W + x, c, a); }
  function dfAdd(x, y, c, a) { x = Math.round(x); y = Math.round(y); if (dfInb(x, y)) dfAddI(y * VIRTUAL_W + x, c, a); }
  function dfRect(x, y, w, h, c) { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) dfPx(xx, yy, c); }
  function dfGlow(x, y, r, c, a) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.hypot(dx, dy) / r;
        if (d >= 1) continue;
        dfAdd(x + dx, y + dy, c, a * (d < 0.33 ? 1 : d < 0.66 ? 0.5 : 0.22));
      }
    }
  }
  function dfDisc(x, y, r, c, a) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 0.3) dfBlend(x + dx, y + dy, c, a);
      }
    }
  }
  function dfBlit(s, x, y, o) {
    o = o || {};
    x = Math.round(x); y = Math.round(y);
    const a = o.alpha == null ? 1 : o.alpha;
    for (let yy = 0; yy < s.h; yy++) {
      const dy = y + yy; if (dy < 0 || dy >= VIRTUAL_H) continue;
      for (let xx = 0; xx < s.w; xx++) {
        const c = s.p[yy * s.w + (o.flip ? s.w - 1 - xx : xx)];
        if (c === -1) continue;
        const dx = x + xx; if (dx < 0 || dx >= VIRTUAL_W) continue;
        const i = dy * VIRTUAL_W + dx;
        if (o.mask && !o.mask(i)) continue;
        if (a >= 1) dfOut32[i] = dfToABGR(c);
        else dfBlendI(i, c, a);
      }
    }
  }
  function dfCompose(LB, li, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    dfLayersNow[li] = { LB: LB, ox: ox, oy: oy };
    if (li === 0) {
      dfOut32.set(LB.abgr);
      dfTopL.fill(0);
      dfBG = LB.G;
      return;
    }
    const bb = LB.bbox, col = LB.G.col;
    for (let y = bb.y0; y <= bb.y1; y++) {
      const dy = y + oy; if (dy < 0 || dy >= VIRTUAL_H) continue;
      for (let x = bb.x0; x <= bb.x1; x++) {
        const s = y * VIRTUAL_W + x; if (col[s] === -1) continue;
        const dx = x + ox; if (dx < 0 || dx >= VIRTUAL_W) continue;
        const d = dy * VIRTUAL_W + dx;
        dfOut32[d] = LB.abgr[s];
        dfTopL[d] = li;
      }
    }
  }
  function dfLight(lx, ly, rad, c, inten) {
    const x0 = Math.max(0, Math.floor(lx - rad)), x1 = Math.min(VIRTUAL_W - 1, Math.ceil(lx + rad));
    const y0 = Math.max(0, Math.floor(ly - rad)), y1 = Math.min(VIRTUAL_H - 1, Math.ceil(ly + rad));
    if (!dfDirty) dfDirty = { x0: x0, y0: y0, x1: x1, y1: y1 };
    else {
      dfDirty.x0 = Math.min(dfDirty.x0, x0); dfDirty.y0 = Math.min(dfDirty.y0, y0);
      dfDirty.x1 = Math.max(dfDirty.x1, x1); dfDirty.y1 = Math.max(dfDirty.y1, y1);
    }
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - lx, dy = y - ly, dl = Math.hypot(dx, dy), d = dl / rad;
        if (d >= 1) continue;
        const i = y * VIRTUAL_W + x, en = dfLayersNow[dfTopL[i]], G = en.LB.G;
        const s = (y - en.oy) * VIRTUAL_W + (x - en.ox);
        if (G.fl[s] & DF.UNLIT) continue;
        const nx = G.nx[s] / 127, ny = G.ny[s] / 127;
        const face = 0.6 + 0.4 * Math.max(-0.4, dl > 0 ? -(dx * nx + dy * ny) / dl : 1);
        const f = (1 - d) * (1 - d) * inten * face;
        dfAccR[i] += c[0] * f; dfAccG[i] += c[1] * f; dfAccB[i] += c[2] * f;
      }
    }
  }
  function dfResolve() {
    if (!dfDirty) return;
    for (let y = dfDirty.y0; y <= dfDirty.y1; y++) {
      for (let x = dfDirty.x0; x <= dfDirty.x1; x++) {
        const i = y * VIRTUAL_W + x;
        if (dfAccR[i] === 0 && dfAccG[i] === 0 && dfAccB[i] === 0) continue;
        const en = dfLayersNow[dfTopL[i]], LB = en.LB, s = (y - en.oy) * VIRTUAL_W + (x - en.ox), c = LB.G.col[s];
        const rr = Math.min(LB.clamp, LB.r[s] + DF_S2L[(c >> 16) & 255] * dfAccR[i]);
        const gg = Math.min(LB.clamp, LB.g[s] + DF_S2L[(c >> 8) & 255] * dfAccG[i]);
        const bb = Math.min(LB.clamp, LB.b[s] + DF_S2L[c & 255] * dfAccB[i]);
        dfOut32[i] = (0xff000000 | (dfL2B(bb) << 16) | (dfL2B(gg) << 8) | dfL2B(rr)) >>> 0;
        dfAccR[i] = dfAccG[i] = dfAccB[i] = 0;
      }
    }
    dfDirty = null;
  }
  const dfSkyOnly = function (i) { return dfTopL[i] === 0 && (dfBG.fl[i] & DF.SKY) !== 0; };
  const dfWaterOnly = function (i) { return dfTopL[i] === 0 && (dfBG.fl[i] & DF.WATER) !== 0; };
  const dfAirOnly = function (i) { return dfTopL[i] === 0 && (dfBG.fl[i] & (DF.SKY | DF.WATER | DF.CLOUD)) !== 0; };

  const DF_GULL = [["OO...OO", "..O.O..", "...O..."], [".......", "OOOOOOO", "...O..."]];
  const DF_SCENES = {};

  // --- SCENE 2: LIGHTHOUSE (Hải Đăng Gió Biển) ---
  const LH_ROCK = [0x2f2a3c, 0x453e56, 0x5e5571, 0x786e8a, 0x9489a3, 0xb2a8be];
  const LH_GRASS = [0x2c4f35, 0x3d6e40, 0x56914a, 0x7fb35a, 0xa8cf72];
  function lhTop(x) {
    if (x >= 404 && x <= 446) return 168;
    if (x >= 343 && x <= 397) return 170;
    return 169 + Math.round(1.6 * Math.sin(x * 0.071) + 1.1 * Math.sin(x * 0.19 + 1.3));
  }
  function lhLeft(y) {
    return 336 - (y - 166) * 0.42 + Math.round(2.5 * Math.sin(y * 0.21) + 1.5 * Math.sin(y * 0.53 + 0.7));
  }

  DF_SCENES.lighthouse = {
    bake: function (dark) {
      const L = dfNewLayer(), D = { dark: dark };
      dfSkyGrad(L, 0, 227, dark ? [0x0a1028, 0x101938, 0x18244c, 0x24335d] : [0x98c6dd, 0xb3d7e4, 0xd3e7e5, 0xf2e6d2], DF.SKY | DF.UNLIT, 250);
      D.stars = [];
      if (dark) {
        const mx = 104, my = 58;
        for (let dy = -16; dy <= 16; dy++) {
          for (let dx = -16; dx <= 16; dx++) {
            const d = Math.hypot(dx, dy), x = mx + dx, y = my + dy;
            if (d <= 10.5) dfPut(L, x, y, hash01(x >> 1, y >> 1, 77) > 0.8 && d < 8 ? 0xc7d0e0 : dx + dy < -7 ? 0xf8f9fc : 0xe3e8f1, 0, 0, 248, DF.SKY | DF.UNLIT);
            else if (d <= 15 && dfBay(x, y) < ((15 - d) / 4.5) * 0.5) dfPut(L, x, y, 0x2b3a68, 0, 0, 248, DF.SKY | DF.UNLIT);
          }
        }
        for (let k = 0; k < 70; k++) {
          const x = Math.floor(hash01(k, 1, 5) * VIRTUAL_W), y = Math.floor(hash01(k, 2, 5) * 196);
          if (Math.hypot(x - mx, y - my) < 22) continue;
          const b = hash01(k, 3, 5);
          dfPut(L, x, y, b > 0.82 ? 0xffffff : 0x8fa0cc, 0, 0, 248, DF.SKY | DF.UNLIT);
          if (b > 0.82) D.stars.push({ x: x, y: y, k: k });
        }
      } else {
        const sx = 120, sy = 216;
        for (let dy = -18; dy <= 12; dy++) {
          for (let dx = -18; dx <= 18; dx++) {
            const x = sx + dx, y = sy + dy, d = Math.hypot(dx, dy);
            if (y > 227) continue;
            if (d <= 11) dfPut(L, x, y, d < 8 ? 0xfff8e8 : 0xffedc6, 0, 0, 248, DF.SKY | DF.UNLIT);
            else if (d <= 17 && dfBay(x, y) < ((17 - d) / 6) * 0.6) dfPut(L, x, y, 0xfae4c0, 0, 0, 248, DF.SKY | DF.UNLIT);
          }
        }
      }
      dfSkyGrad(L, 229, 269, dark ? [0x283b69, 0x213260, 0x1b2a55, 0x16234a] : [0x8cbfd2, 0x72a9c3, 0x5d95b3, 0x4c83a4], DF.WATER | DF.UNLIT, 240);
      for (let x = 0; x < VIRTUAL_W; x++) dfPut(L, x, 228, dark ? 0x3a5086 : 0xd8ecef, 0, 0, 240, DF.WATER | DF.UNLIT);

      // Cliff + grass
      const C = dfNewLayer();
      const cm = function (x, y) { return x >= 0 && x < VIRTUAL_W && y <= 269 && y >= lhTop(x) && x >= lhLeft(y); };
      dfRockMass(C, cm, { x0: 286, y0: 160, x1: 479, y1: 269 }, LH_ROCK, 5, 120, { cell: [24, 13], body: 3, strata: 12, wetY: 243, lichen: 0x5c7c52, lichenP: 0.12, fl: DF.OBJ });
      dfGrassCap(C, 330, 479, lhTop, LH_GRASS, 9, 118, { skip: function (x) { return x < lhLeft(lhTop(x)); }, droop: 4, flowers: 0.06, flowerCols: [0xf7f2e4, 0xf2d25c, 0xe88aa0], fl: DF.OBJ });
      dfOutline(C, 0x1d1828, 121); dfMerge(L, C);

      // Boulders
      const Bd = dfNewLayer();
      const bm = function (cx, cy, rx, ry, s) {
        return function (x, y) {
          const dx = (x - cx) / rx, dy = (y - cy) / ry;
          return y <= 269 && Math.hypot(dx, dy) <= 1 + 0.12 * Math.sin(Math.atan2(dy, dx) * 3 + s);
        };
      };
      const b1 = bm(292, 263, 15, 10, 1), b2 = bm(313, 267, 9, 6, 2), b3 = bm(272, 268, 7, 4, 3);
      dfRockMass(Bd, function (x, y) { return b1(x, y) || b2(x, y) || b3(x, y); }, { x0: 260, y0: 248, x1: 326, y1: 269 }, LH_ROCK, 17, 104, { cell: [7, 5], body: 2, wetY: 260, fl: DF.OBJ });
      dfOutline(Bd, 0x1d1828, 105); dfMerge(L, Bd);

      // Keeper's cottage
      const K = dfNewLayer(), ROOF = [0x6e2e28, 0x8a3a31, 0xa4483b, 0xbd5a48];
      dfFillPoly([[352, 140], [388, 140], [397, 153], [343, 153]], function (x, y) {
        const r = y - 140; let c = ROOF[2];
        if (r === 0) c = ROOF[3]; else if (r % 3 === 2) c = ROOF[1]; else if ((x + Math.floor(r / 3) * 3) % 6 === 0) c = ROOF[1];
        dfPut(K, x, y, c, x < 352 ? -0.5 : x > 388 ? 0.5 : 0, -0.7, 114, DF.OBJ);
      });
      for (let y = 131; y <= 143; y++) for (let x = 379; x <= 384; x++) {
        const mortar = y % 3 === 0 || (x + Math.floor(y / 3) * 2) % 4 === 0;
        dfPut(K, x, y, y <= 132 ? 0x4a4046 : mortar ? 0x6b4a40 : 0x8e5948, x === 379 ? -0.6 : x === 384 ? 0.6 : 0, y <= 132 ? -0.7 : 0, 113, DF.OBJ);
      }
      for (let x = 343; x <= 396; x++) { dfPut(K, x, 153, 0x5a3d32, 0, 0.4, 114, DF.OBJ); dfPut(K, x, 154, 0x4a3229, 0, 0.6, 114, DF.OBJ); }
      for (let y = 155; y <= 169; y++) for (let x = 346; x <= 393; x++) {
        const c = x <= 347 || x >= 392 ? 0xb3a692 : (y - 155) % 3 === 2 ? 0xd2c6b2 : 0xe8dfcf;
        dfPut(K, x, y, c, x <= 347 ? -0.4 : x >= 392 ? 0.4 : 0, (y - 155) % 3 === 2 ? 0.3 : 0, 114, DF.OBJ);
      }
      for (let y = 159; y <= 169; y++) for (let x = 354; x <= 360; x++) dfPut(K, x, y, x === 354 || x === 360 || y === 159 ? 0x2f5558 : y === 164 ? 0x34605f : 0x3f7073, 0, 0, 113, DF.OBJ);
      dfPut(K, 359, 165, 0xe0b85a, 0, 0, 112, DF.OBJ);
      for (let y = 157; y <= 165; y++) for (let x = 367; x <= 381; x++) {
        const frame = x === 367 || x === 381 || y === 157 || y === 165 || x === 374 || y === 161;
        if (frame) dfPut(K, x, y, 0xf6f1e6, 0, 0, 113, DF.OBJ);
        else if (dark) dfPut(K, x, y, y < 161 ? 0xffe2a0 : 0xffd27e, 0, 0, 113, DF.OBJ | DF.UNLIT | DF.EMIS);
        else dfPut(K, x, y, (x + y) % 6 === 0 ? 0xdceff4 : 0x9cc4d2, 0, 0, 113, DF.OBJ);
      }
      for (let x = 366; x <= 382; x++) {
        dfPut(K, x, 167, 0x7a5236, 0, -0.5, 112, DF.OBJ);
        dfPut(K, x, 168, 0x5f3f2a, 0, 0.3, 112, DF.OBJ);
        if (x % 2 === 0) dfPut(K, x, 166, x % 4 === 0 ? 0xe8566a : 0xf2b8c6, 0, -0.5, 112, DF.OBJ);
        else dfPut(K, x, 166, 0x4f8a45, 0, -0.5, 112, DF.OBJ);
      }
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.hypot(dx, dy); if (d > 3.8 || d < 1.6) continue;
        const q = (Math.atan2(dy, dx) + Math.PI) / (Math.PI / 2);
        dfPut(K, 387 + dx, 161 + dy, Math.floor(q) % 2 ? 0xd8473e : 0xf4efe6, dx / 4, dy / 4, 112, DF.OBJ);
      }
      for (let x = 345; x <= 394; x++) { dfPut(K, x, 170, 0x8f8796, 0, -0.5, 114, DF.OBJ); dfPut(K, x, 171, 0x6e6778, 0, 0.3, 114, DF.OBJ); }
      for (let y = 161; y <= 170; y++) for (let x = 398; x <= 404; x++) {
        const u = (x - 401) / 3.5, hoop = y === 163 || y === 168;
        dfPut(K, x, y, hoop ? 0x4a3a34 : (x + y) % 5 === 0 ? 0x6e4630 : 0x8a5a3a, u * 0.8, y === 161 ? -0.7 : 0, 112, DF.OBJ);
      }
      [336, 339, 342].forEach(function (fx) { for (let y = 161; y <= 170; y++) dfPut(K, fx, y, 0xe7e1d6, 0, y === 161 ? -0.6 : 0, 112, DF.OBJ); });
      for (let x = 336; x <= 343; x++) { dfPut(K, x, 164, 0xd8d1c4, 0, 0, 112, DF.OBJ); dfPut(K, x, 167, 0xd8d1c4, 0, 0, 112, DF.OBJ); }
      dfOutline(K, 0x2a1e24, 115); dfMerge(L, K);

      // Lighthouse tower
      const LH = dfNewLayer(), cx = 424, base = 169, top = 84;
      const WHITE = 0xefe9de, RED = 0xc04a40, IRON = 0x3a3742, IRON_L = 0x5f5a69;
      for (let y = top; y < base; y++) {
        const u = (base - y) / (base - top), hw = Math.round(13 - 5 * u), band = Math.floor((base - 1 - y) / 11) % 2;
        for (let x = cx - hw; x <= cx + hw; x++) dfPut(LH, x, y, band ? RED : WHITE, ((x - cx) / hw) * 0.85, -0.05, 112, DF.OBJ);
      }
      for (let y = base - 12; y < base; y++) for (let x = cx - 3; x <= cx + 3; x++) {
        const r = y - (base - 12); if (r === 0 && Math.abs(x - cx) > 1) continue; if (r === 1 && Math.abs(x - cx) > 2) continue;
        dfPut(LH, x, y, Math.abs(x - cx) === 3 || r <= 1 ? 0x3a2620 : x === cx ? 0x4a3228 : 0x5e4032, 0, 0, 111, DF.OBJ);
      }
      for (let x = cx - 6; x <= cx + 6; x++) { dfPut(LH, x, base, 0xa79fae, 0, -0.7, 111, DF.OBJ); dfPut(LH, x, base + 1, 0x7d7689, 0, 0.3, 111, DF.OBJ); }
      [137, 110].forEach(function (wy) {
        for (let y = wy; y < wy + 4; y++) for (let x = cx - 1; x <= cx + 1; x++) dfPut(LH, x, y, dark ? 0xf6c96a : 0x2a2632, 0, 0, 111, DF.OBJ | (dark ? DF.UNLIT | DF.EMIS : 0));
      });
      for (let y = 66; y <= 79; y++) for (let x = cx - 6; x <= cx + 6; x++) {
        const post = x === cx - 6 || x === cx - 2 || x === cx + 2 || x === cx + 6 || y === 66 || y === 79;
        if (post) { dfPut(LH, x, y, IRON, 0, 0, 111, DF.OBJ); continue; }
        const core = Math.abs(x - cx) <= 1 && y >= 70 && y <= 75;
        if (dark) dfPut(LH, x, y, core ? 0xfffbea : 0xffe7a0, 0, 0, 111, DF.OBJ | DF.UNLIT | DF.EMIS);
        else dfPut(LH, x, y, core ? 0xf5e2a6 : (x + y) % 7 === 0 ? 0xf2fbfc : 0xc6e4ea, 0, 0, 111, DF.OBJ);
      }
      for (let x = cx - 12; x <= cx + 12; x++) for (let y = 80; y <= 83; y++) dfPut(LH, x, y, y === 80 ? IRON_L : IRON, 0, y === 80 ? -0.7 : 0.3, 110, DF.OBJ);
      for (let k = 0; k < 3; k++) { dfPut(LH, cx - 10 + k, 84 + k, IRON, 0, 0.4, 110, DF.OBJ); dfPut(LH, cx + 10 - k, 84 + k, IRON, 0, 0.4, 110, DF.OBJ); }
      for (let x = cx - 12; x <= cx + 12; x++) { dfPut(LH, x, 73, IRON, 0, -0.5, 109, DF.OBJ); if ((x - cx + 12) % 3 === 0) for (let y = 74; y <= 79; y++) dfPut(LH, x, y, IRON, 0, 0, 109, DF.OBJ); }
      for (let y = 57; y <= 65; y++) for (let x = cx - 8; x <= cx + 8; x++) {
        const dx = x - cx, dy = y - 65; if (dx * dx + dy * dy > 66) continue;
        dfPut(LH, x, y, dx + dy < -8 ? 0xd8665a : RED, dx / 8, dy / 8, 110, DF.OBJ);
      }
      dfRectPut(LH, cx - 1, 54, 3, 3, IRON_L, 109);
      dfRectPut(LH, cx, 50, 1, 4, IRON, 109);
      dfOutline(LH, 0x231c2a, 113); dfMerge(L, LH);

      dfBakeAO(L, dark ? 0.5 : 0.38, { x0: 250, y0: 40, x1: 479, y1: 269 });
      const LB = dfBakeLight(L, dark
        ? { lx: -0.62, ly: -0.78, amb: [0.17, 0.2, 0.32], key: [0.34, 0.44, 0.74], clamp: 0.98 }
        : { lx: -0.85, ly: -0.53, amb: [0.5, 0.5, 0.58], key: [1.0, 0.86, 0.66], clamp: 1.05 });

      D.clouds = [];
      for (let k = 0; k < 4; k++) {
        const w = 34 + Math.floor(hash01(k, 1, 61) * 40), h = 10 + Math.floor(hash01(k, 2, 61) * 7);
        D.clouds.push({
          s: dark ? dfCloudSprite(w, h, k + 3, 0x2e3b66, 0x253159, 0x1d284c) : dfCloudSprite(w, h, k + 3, 0xffffff, 0xf3f0ea, 0xdfe2e8),
          x0: hash01(k, 3, 61) * 600,
          y: 22 + k * 26 + Math.floor(hash01(k, 4, 61) * 12),
          v: 1.6 + hash01(k, 5, 61) * 2.4
        });
      }
      D.waves = [];
      [231, 233, 236, 239, 243, 247, 252, 257, 263, 268].forEach(function (y, ri, arr) {
        const dp = ri / (arr.length - 1), n = 6 + Math.floor(dp * 6);
        for (let k = 0; k < n; k++) {
          D.waves.push({
            y: y, x0: hash01(ri, k, 31) * VIRTUAL_W, v: 3 + dp * 8,
            len: 2 + Math.floor(dp * 6 + hash01(ri, k, 33) * 3), ph: hash01(ri, k, 35) * 6.28, a: 0.3 + dp * 0.35
          });
        }
      });
      D.bfoam = [];
      for (let y = 250; y <= 269; y++) for (let x = 258; x <= 328; x++) {
        const i = y * VIRTUAL_W + x; if (!(L.fl[i] & DF.WATER)) continue;
        if ((L.fl[i + 1] & DF.OBJ) || (L.fl[i - 1] & DF.OBJ) || (y > 0 && (L.fl[i - VIRTUAL_W] & DF.OBJ))) D.bfoam.push(i);
      }
      D.boat = dfAscii([
        "......F.....", "......FF....", "......M.....", ".....SMS....", "....SSMSS...", "...SSSMSSS..",
        "..SSSSMSSSS.", ".SSSSSMSSSSS", "......M.....", "HHHHHHHHHHHH", ".HhhhhhhhhH.", "..HHHHHHHH.."
      ], { S: dark ? 0xaab4d0 : 0xf8f3e6, M: 0x4a3a30, F: 0xd04a3f, H: dark ? 0x3a2c34 : 0x6b4636, h: dark ? 0x4e3a3e : 0x8a5a40 });
      D.gulls = DF_GULL.map(function (g) { return dfAscii(g, { O: dark ? 0xc8d2e6 : 0x37404e }); });
      return { layers: [LB], D: D, dark: dark };
    },
    frame: function (B, t, focusActive) {
      const D = B.D, dark = B.dark;
      const boost = focusActive ? 1.18 : 1.0;
      dfCompose(B.layers[0], 0);
      if (dark) {
        dfLight(424, 72, 80, [1, 0.84, 0.52], 1.45 * boost);
        dfLight(374, 161, 32, [1, 0.76, 0.42], 1.1 * boost);
        dfLight(424, 125, 26, [1, 0.8, 0.5], 0.5 * boost);
      } else {
        dfLight(424, 72, 30, [1, 0.92, 0.72], 0.35 * boost);
        if (focusActive) dfLight(374, 161, 24, [1, 0.84, 0.56], 0.45);
      }
      dfResolve();
      if (dark) {
        for (let k = 0; k < D.stars.length; k++) {
          const s = D.stars[k];
          if (hash01(s.k, Math.floor(t * 1.5), 7) > 0.55) {
            dfAdd(s.x - 1, s.y, 0x9fb0d8, 0.5); dfAdd(s.x + 1, s.y, 0x9fb0d8, 0.5);
            dfAdd(s.x, s.y - 1, 0x9fb0d8, 0.5); dfAdd(s.x, s.y + 1, 0x9fb0d8, 0.5);
          }
        }
      }
      for (let k = 0; k < D.clouds.length; k++) {
        const c = D.clouds[k];
        const span = VIRTUAL_W + c.s.w * 2;
        dfBlit(c.s, (((c.x0 + t * c.v) % span) + span) % span - c.s.w, c.y, { mask: dfSkyOnly });
      }
      const gx = dark ? 104 : 120, st = Math.floor(t * 5);
      for (let y = 230; y < 270; y++) {
        const spread = 3 + (y - 229) * 0.85;
        for (let k = 0; k < 2; k++) {
          if (hash01(y, k + st * 3, 11) < 0.45) continue;
          const x = Math.round(gx + (hash01(y, k, st) - 0.5) * 2 * spread), i = y * VIRTUAL_W + x;
          if (x > 0 && x < VIRTUAL_W - 1 && dfWaterOnly(i)) {
            dfAddI(i, dark ? 0xcfdcff : 0xfff0c8, dark ? 0.5 : 0.7);
            if (dfWaterOnly(i + 1)) dfAddI(i + 1, dark ? 0xcfdcff : 0xfff0c8, 0.35);
          }
        }
      }
      const foam = dark ? 0x6c88bd : 0xeef8f9;
      for (let wi = 0; wi < D.waves.length; wi++) {
        const w = D.waves[wi];
        const x = ((((w.x0 - t * w.v) % VIRTUAL_W) + VIRTUAL_W) % VIRTUAL_W) | 0;
        const len = Math.max(1, Math.round(w.len * (0.65 + 0.35 * Math.sin(t * 1.1 + w.ph))));
        for (let k = 0; k < len; k++) {
          const i = w.y * VIRTUAL_W + ((x + k) % VIRTUAL_W);
          if (dfWaterOnly(i)) dfBlendI(i, foam, w.a);
        }
      }
      const bx = ((165 + t * 3.0) % 340) - 20, by = 216 + Math.round(Math.sin(t * 1.6));
      dfBlit(D.boat, bx, by, { mask: dfAirOnly });
      for (let k = 0; k < 4; k++) {
        for (let xx = 0; xx < 12; xx++) {
          const c = D.boat.p[(11 - k) * 12 + xx];
          if (c !== -1) {
            const x = Math.round(bx) + xx, y = 229 + k;
            if (dfInb(x, y) && dfWaterOnly(y * VIRTUAL_W + x)) dfBlendI(y * VIRTUAL_W + x, c, 0.22);
          }
        }
      }
      for (let y = 229; y < 270; y++) {
        const xl = Math.ceil(lhLeft(y)), surge = 2 + Math.round(1.6 * Math.sin(t * 1.5 + y * 0.23));
        for (let k = 1; k <= surge; k++) {
          const i = y * VIRTUAL_W + xl - k;
          if (xl - k >= 0 && dfWaterOnly(i)) dfBlendI(i, foam, (1 - k / (surge + 1)) * 0.85);
        }
      }
      for (let fi = 0; fi < D.bfoam.length; fi++) {
        const i = D.bfoam[fi];
        const a = 0.45 + 0.4 * Math.sin(t * 2.2 + (i % VIRTUAL_W) * 0.35);
        if (a > 0.35) dfBlendI(i, foam, a);
      }
      const ang = (t * Math.PI * 2) / 9, ca = Math.cos(ang), sa = Math.sin(ang), dir = ca >= 0 ? 1 : -1, ac = Math.abs(ca);
      const len = 24 + 250 * ac, base = dark ? 0.06 + 0.22 * ac : 0.02 + 0.05 * ac;
      for (let d = 7; d < len; d++) {
        const x = 424 + dir * d; if (x < 0 || x >= VIRTUAL_W) break;
        const hw = 1.5 + d * 0.085, fall = Math.pow(1 - d / len, 0.8);
        for (let y = Math.round(71 - hw); y <= Math.round(71 + hw); y++) {
          if (y < 0 || y >= VIRTUAL_H) continue;
          const i = y * VIRTUAL_W + x;
          if (!dfSkyOnly(i)) continue;
          dfAddI(i, 0xfff1c4, base * fall * (Math.abs(y - 71) / hw < 0.45 ? 1 : 0.5));
        }
      }
      if (dark) dfGlow(424, 72, 16, 0xffd890, 0.3 * boost);
      if (sa > 0.75) dfGlow(424, 72, Math.round(8 + 14 * Math.pow((sa - 0.75) / 0.25, 2)), 0xfff2c8, dark ? 0.55 : 0.25);
      if (dark || focusActive) dfGlow(374, 161, 7, 0xffc870, dark ? 0.22 : 0.12);
      for (let k = 0; k < 6; k++) {
        const u = dfCyc(t, 5, k / 6);
        dfDisc(Math.round(382 + u * 16 + Math.sin(u * 6 + k) * 1.5), Math.round(128 - u * 34), u < 0.4 ? 2 : 1, dark ? 0x6a7396 : 0xf3f1ee, (1 - u) * (dark ? 0.45 : 0.75));
      }
      const g = [
        [400 + 48 * Math.cos(t * 0.35), 104 + 14 * Math.sin(t * 0.35)],
        [250 + 62 * Math.cos(t * 0.27 + 2), 122 + 10 * Math.sin(t * 0.54 + 1)],
        [((t * 14) % 560) - 40, 70 + 6 * Math.sin(t * 0.9)]
      ];
      for (let k = 0; k < g.length; k++) dfBlit(D.gulls[Math.floor(t * 4 + k * 1.7) % 2], g[k][0], g[k][1], { mask: dfAirOnly });
    }
  };

  // --- SCENE 3: RAINY BUS STOP (Trạm Chờ Mưa) ---
  const RAIN_CAT = [
    "..O.....O....", ".OcO...OcO...", ".OccOOOccO...", ".OcccccccO...", "OccEcccEccO..",
    "OcccccnccccO.", ".OccbbbbccO..", "..OcbbbbcO...", "..OccbbbccO..", ".OcccbbbcccO.",
    ".OccccbcccccO", ".OccOcccOcccO", "..OOOOOOOOOO."
  ];
  function dfMakeCar(dark) {
    const w = 44, h = 17, s = dfSprite(w, h);
    const BODY = 0x3f8f8a, HI = 0x63b5aa, LO = 0x2b6a66, WIN = dark ? 0x2b3a58 : 0x9fc4d4, WHI = dark ? 0x3e5078 : 0xd6ecf2;
    for (let y = 2; y <= 6; y++) {
      const xl = Math.round(15 - (y - 2) * 1.5), xr = Math.round(33 + (y - 2) * 0.8);
      for (let x = xl; x <= xr; x++) {
        const win = y >= 3 && x >= xl + 2 && x <= xr - 2 && x !== 23 && x !== 24;
        dfSp(s, x, y, win ? (y === 3 || x === xl + 2 ? WHI : WIN) : y === 2 ? HI : BODY);
      }
    }
    for (let y = 7; y <= 12; y++) for (let x = 1; x <= 42; x++) {
      if ((y === 7 && (x < 3 || x > 41)) || (y === 12 && x < 2)) continue;
      dfSp(s, x, y, y === 7 ? HI : y === 12 ? LO : x === 24 && y < 11 ? LO : BODY);
    }
    dfSp(s, 27, 9, HI);
    [10, 34].forEach(function (wx) {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.hypot(dx, dy);
        if (d <= 3.3) dfSp(s, wx + dx, 13 + dy, d < 1.3 ? 0x8c8f96 : 0x1c1c22);
      }
    });
    dfSp(s, 1, 8, 0xfff3c0); dfSp(s, 2, 8, 0xfff3c0); dfSp(s, 1, 9, 0xfff3c0);
    dfSp(s, 41, 8, 0xd8443a); dfSp(s, 42, 8, 0xd8443a); dfSp(s, 42, 9, 0xd8443a);
    [0, 1, 2, 41, 42, 43].forEach(function (x) { dfSp(s, x, 11, 0x8a8d94); });
    dfSpOutline(s, 0x14161c);
    return s;
  }

  DF_SCENES.rain = {
    bake: function (dark) {
      const L = dfNewLayer(), D = { dark: dark };
      dfSkyGrad(L, 0, 211, dark ? [0x0d1225, 0x131932, 0x1a213e, 0x222a4a] : [0xa6b1be, 0xb7c0ca, 0xc7ced5, 0xd4d9dd], DF.SKY | DF.UNLIT, 250);
      let x = -6, k = 0;
      while (x < VIRTUAL_W) {
        const w = 14 + Math.floor(hash01(k, 1, 41) * 24), top = 118 + Math.floor(hash01(k, 2, 41) * 46);
        for (let yy = top; yy <= 211; yy++) for (let xx = x; xx < x + w; xx++) {
          let c = dark ? 0x1c2440 : 0xa0aab6;
          if (dark && xx % 4 === 1 && yy % 5 === 2 && yy > top + 2 && hash01(xx, yy, 42) < 0.12) c = 0xc9a868;
          dfPut(L, xx, yy, c, 0, 0, 220, DF.UNLIT);
        }
        x += w + Math.floor(hash01(k, 3, 41) * 4); k++;
      }
      x = -10; k = 0; D.wins = [];
      while (x < VIRTUAL_W) {
        const w = 20 + Math.floor(hash01(k, 1, 43) * 30), top = 146 + Math.floor(hash01(k, 2, 43) * 40);
        const col = dark ? 0x232b47 : 0x939eaa, off = dark ? 0x1b2137 : 0x87929f;
        for (let yy = top; yy <= 211; yy++) for (let xx = x; xx < x + w; xx++) dfPut(L, xx, yy, yy === top ? dfMixHex(col, 0xffffff, 0.12) : col, 0, 0, 210, DF.UNLIT);
        for (let wy = top + 4; wy < 204; wy += 6) for (let wx = x + 3; wx < x + w - 3; wx += 5) {
          const lit = dark && hash01(wx, wy, 44) < 0.3, on = hash01(wx, wy, 45) > 0.5 ? 0xf6cf7c : 0xffe1a0;
          for (let q = 0; q < 4; q++) dfPut(L, wx + (q & 1), wy + (q >> 1), lit ? on : off, 0, 0, 210, DF.UNLIT | (lit ? DF.EMIS : 0));
          if (lit) D.wins.push({ x: wx, y: wy, c: off });
        }
        if (hash01(k, 4, 43) > 0.6) {
          dfRectPutF(L, x + 4, top - 6, 7, 4, col, 210);
          dfPut(L, x + 5, top - 2, col, 0, 0, 210, DF.UNLIT);
          dfPut(L, x + 9, top - 2, col, 0, 0, 210, DF.UNLIT);
        }
        if (hash01(k, 5, 43) > 0.5) for (let yy = top - 9; yy < top; yy++) dfPut(L, x + w - 5, yy, col, 0, 0, 210, DF.UNLIT);
        x += w + 1 + Math.floor(hash01(k, 3, 43) * 3); k++;
      }
      for (let y = 212; y <= 224; y++) for (x = 0; x < VIRTUAL_W; x++) {
        const row = Math.floor((y - 212) / 6), lx = (x + (row & 1) * 8) % 16, ly = (y - 212) % 6;
        const c = lx === 0 || ly === 0 ? 0x6f737c : hash01(Math.floor((x + (row & 1) * 8) / 16), row, 46) > 0.5 ? 0x9ea1a8 : 0x959aa2;
        dfPut(L, x, y, c, 0, -0.92, 130, DF.WATER);
      }
      for (x = 0; x < VIRTUAL_W; x++) {
        dfPut(L, x, 225, 0xb7bac0, 0, -0.8, 128, 0);
        for (let y = 226; y <= 228; y++) dfPut(L, x, y, 0x70747d, 0, 0.2, 128, 0);
      }
      for (let y = 229; y < VIRTUAL_H; y++) for (x = 0; x < VIRTUAL_W; x++) {
        let c = hash01(x >> 1, y, 47) > 0.7 ? 0x40454f : 0x464b57;
        if ((y === 249 || y === 250) && x % 32 < 14 && hash01(x >> 3, 1, 48) < 0.85) c = 0xb9b296;
        dfPut(L, x, y, c, 0, -0.95, 126, DF.WATER);
      }
      for (let y = 216; y <= 222; y++) for (x = 220; x <= 258; x++) {
        if (Math.hypot((x - 239) / 18, (y - 219) / 3.4) <= 1) dfPut(L, x, y, 0x5d6674, 0, -0.95, 129, DF.WATER);
      }

      // Street tree
      const Tr = dfNewLayer(), BARK = [0x2a1f1e, 0x3e2e2a, 0x56403a];
      for (let y = 162; y <= 211; y++) {
        const hw = y > 202 ? 3 : 2, sway = y < 176 ? Math.round((176 - y) * 0.15) : 0;
        for (let xx = -hw; xx <= hw; xx++) dfPut(Tr, 247 + xx + sway, y, BARK[xx < 0 ? 2 : xx > 0 ? 0 : 1], xx * 0.4, 0, 140, DF.OBJ);
      }
      for (let s = 0; s <= 12; s++) {
        dfPut(Tr, 246 - s * 0.65, 174 - s, BARK[2], -0.4, -0.3, 140, DF.OBJ);
        dfPut(Tr, 247 - s * 0.65, 174 - s, BARK[1], 0.2, -0.2, 140, DF.OBJ);
      }
      for (let s = 0; s <= 10; s++) {
        dfPut(Tr, 249 + s * 0.65, 172 - s, BARK[1], 0.3, -0.3, 140, DF.OBJ);
        dfPut(Tr, 248 + s * 0.65, 172 - s, BARK[2], -0.2, -0.3, 140, DF.OBJ);
      }
      const LEAF = [0x1f3b30, 0x2c5440, 0x3f7250, 0x5a9260, 0x86b878];
      [[247, 146, 22, 17, 3], [230, 157, 14, 11, 4], [264, 155, 15, 11, 5], [247, 130, 15, 11, 6]].forEach(function (c) {
        dfLeafCluster(Tr, c[0], c[1], c[2], c[3], c[4], LEAF, 140, DF.OBJ | DF.TRANSL);
      });
      dfOutline(Tr, 0x16221d, 141); dfMerge(L, Tr);

      // Street lamp
      const Lp = dfNewLayer(), IRON = 0x2f3640, IRON_L = 0x4a5361;
      for (let y = 106; y <= 211; y++) for (let xx = 197; xx <= 199; xx++) dfPut(Lp, xx, y, xx === 197 ? IRON_L : IRON, xx === 197 ? -0.6 : 0.3, 0, 108, DF.OBJ);
      for (let y = 204; y <= 211; y++) for (let xx = 195; xx <= 201; xx++) dfPut(Lp, xx, y, IRON, (xx - 198) * 0.2, y === 204 ? -0.6 : 0, 108, DF.OBJ);
      for (let s = 0; s <= 14; s++) {
        const xx = 199 + s, y = Math.round(106 - Math.sin((s / 14) * Math.PI * 0.5) * 4);
        dfPut(Lp, xx, y, IRON_L, 0, -0.6, 108, DF.OBJ);
        dfPut(Lp, xx, y + 1, IRON, 0, 0.3, 108, DF.OBJ);
      }
      for (let y = 100; y <= 105; y++) for (let xx = 206; xx <= 220; xx++) {
        if (y === 100 && (xx < 209 || xx > 217)) continue;
        dfPut(Lp, xx, y, y <= 101 ? 0x3d4a48 : 0x2a3330, 0, y <= 101 ? -0.7 : 0.2, 107, DF.OBJ);
      }
      for (let xx = 208; xx <= 218; xx++) dfPut(Lp, xx, 106, dark ? 0xfff1c4 : 0xfbe7b0, 0, 0, 107, DF.OBJ | DF.UNLIT | DF.EMIS);
      dfOutline(Lp, 0x161a20, 109); dfMerge(L, Lp);

      // Bus shelter
      const Sh = dfNewLayer(), MET = 0x4a5060, MET_L = 0x6a7284;
      for (let y = 152; y <= 206; y++) for (x = 291; x <= 399; x++) {
        const i = y * VIRTUAL_W + x, under = L.col[i] === -1 ? 0xc7ced5 : L.col[i];
        let c = dfMixHex(under, dark ? 0x3a4a6a : 0xb5cad4, 0.38);
        if ((((x - y * 0.6) % 23) + 23) % 23 < 2) c = dfMixHex(c, 0xffffff, dark ? 0.08 : 0.25);
        dfPut(Sh, x, y, c, 0, 0, 116, DF.UNLIT | DF.OBJ);
      }
      for (x = 291; x <= 399; x++) [152, 179, 206].forEach(function (y) { dfPut(Sh, x, y, MET, 0, y === 152 ? 0.4 : 0, 115, DF.OBJ); });
      for (let y = 152; y <= 206; y++) dfPut(Sh, 345, y, MET, 0.3, 0, 115, DF.OBJ);
      for (let y = 155; y <= 203; y++) for (x = 371; x <= 398; x++) {
        const fr = x <= 372 || x >= 397 || y <= 156 || y >= 202;
        if (fr) { dfPut(Sh, x, y, MET, 0, 0, 114, DF.OBJ); continue; }
        const v = (y - 157) / 44;
        let c = v < 0.33 ? 0x3b5f9a : v < 0.55 ? 0x8a6aa8 : v < 0.75 ? 0xe58a6a : 0xf2b276;
        if (Math.hypot(x - 384, y - 176) <= 6) c = 0xffe7a8;
        if (y >= 182 && y <= 195 && y >= 186 + Math.abs(((x - 373) % 14) - 7) * 1.4 - 4) c = 0x2e3a5c;
        if (y >= 196 && y <= 199 && x >= 375 && x <= (y === 197 ? 393 : 386) && y !== 198) c = 0xfff6e8;
        dfPut(Sh, x, y, c, 0, 0, 114, DF.OBJ | DF.UNLIT | DF.EMIS);
      }
      for (x = 300; x <= 360; x++) {
        for (let y = 189; y <= 191; y++) dfPut(Sh, x, y, (x - 300) % 15 === 0 ? 0x6e4a30 : y === 189 ? 0xb98458 : 0xa06f48, 0, y === 189 ? -0.7 : 0.2, 112, DF.OBJ);
        [181, 182, 184, 185].forEach(function (y) { dfPut(Sh, x, y, y % 3 === 1 ? 0xb98458 : 0x8f6240, 0, 0, 113, DF.OBJ); });
      }
      [304, 356].forEach(function (lx) { for (let y = 180; y <= 206; y++) dfPut(Sh, lx, y, MET, 0.2, 0, 112, DF.OBJ); });
      [287, 399].forEach(function (px0) {
        for (let y = 151; y <= 211; y++) for (let xx = px0; xx < px0 + 4; xx++) dfPut(Sh, xx, y, xx === px0 ? MET_L : MET, xx === px0 ? -0.6 : 0.3, 0, 110, DF.OBJ);
      });
      for (x = 282; x <= 407; x++) for (let y = 145; y <= 151; y++) dfPut(Sh, x, y, y === 145 ? MET_L : y <= 148 ? 0x5a6274 : 0x3e4452, 0, y <= 148 ? -0.8 : 0.3, 108, DF.OBJ);
      dfOutline(Sh, 0x1c1f2a, 117); dfMerge(L, Sh);

      // Vending machine, bin, bus sign
      const V = dfNewLayer();
      for (let y = 157; y <= 211; y++) for (x = 410; x <= 438; x++) {
        const side = x >= 436;
        dfPut(V, x, y, y >= 210 ? 0x2a2026 : x === 410 ? 0xd85a50 : 0xc8423b, side ? 0.75 : x === 410 ? -0.5 : 0, y === 157 ? -0.7 : 0, 110, DF.OBJ);
      }
      for (let y = 158; y <= 161; y++) for (x = 412; x <= 433; x++) dfPut(V, x, y, (x === 420 || x === 421) && y >= 159 && y <= 160 ? 0xc8423b : 0xf4efe6, 0, 0, 109, DF.OBJ);
      const CANS = [0x3b7dd8, 0xe8b13a, 0x45b36b, 0xe0603a, 0xa06ad8];
      for (let y = 163; y <= 189; y++) for (x = 413; x <= 432; x++) {
        let c = 0xe9f3f2;
        if (y === 171 || y === 180 || y === 189) c = 0xb8c0c4;
        else {
          const r = Math.floor((y - 163) / 9), ry = (y - 163) % 9, cx2 = (x - 414) % 4;
          if (ry >= 2 && ry <= 7 && cx2 < 3 && x >= 414 && x <= 431) {
            const canCol = CANS[(Math.floor((x - 414) / 4) + r) % 5];
            c = cx2 === 0 ? dfMixHex(canCol, 0xffffff, 0.3) : canCol;
          }
        }
        dfPut(V, x, y, c, 0, 0, 109, DF.OBJ | DF.UNLIT | DF.EMIS);
      }
      for (x = 414; x <= 431; x += 3) dfPut(V, x, 192, x % 2 ? 0xf2d25c : 0x8fe0b0, 0, 0, 109, DF.OBJ | DF.UNLIT | DF.EMIS);
      for (let y = 195; y <= 200; y++) for (x = 427; x <= 432; x++) dfPut(V, x, y, 0x7a7f88, 0, 0, 109, DF.OBJ);
      for (let y = 199; y <= 205; y++) for (x = 414; x <= 425; x++) dfPut(V, x, y, y === 199 ? 0x5a1f22 : 0x1d1d24, 0, 0, 109, DF.OBJ);
      for (let y = 197; y <= 211; y++) for (x = 444; x <= 453; x++) dfPut(V, x, y, y <= 198 ? 0x5c7f6c : y === 203 ? 0x2f4a3c : 0x3f6150, ((x - 448.5) / 5) * 0.8, y <= 198 ? -0.7 : 0, 110, DF.OBJ);
      for (let y = 124; y <= 211; y++) { dfPut(V, 461, y, MET_L, -0.5, 0, 111, DF.OBJ); dfPut(V, 462, y, MET, 0.4, 0, 111, DF.OBJ); }
      for (let y = 112; y <= 126; y++) for (x = 453; x <= 471; x++) {
        const brd = x === 453 || x === 471 || y === 112 || y === 126;
        let c = brd ? 0xf2f2f2 : 0x2d5fae;
        if (!brd && x >= 457 && x <= 467 && y >= 115 && y <= 121) c = y === 117 || y === 118 ? (x % 3 === 0 ? 0xf2f2f2 : 0x9fc4ff) : 0xf2f2f2;
        if (!brd && (x === 459 || x === 465) && y === 122) c = 0x1c1c22;
        dfPut(V, x, y, c, 0, 0, 111, DF.OBJ);
      }
      dfOutline(V, 0x1a1418, 112); dfMerge(L, V);

      dfBakeAO(L, dark ? 0.45 : 0.32, { x0: 150, y0: 90, x1: 479, y1: 269 });
      const LB = dfBakeLight(L, dark
        ? { lx: -0.3, ly: -0.95, amb: [0.13, 0.15, 0.24], key: [0.12, 0.14, 0.24], clamp: 0.98 }
        : { lx: -0.28, ly: -0.96, amb: [0.5, 0.53, 0.58], key: [0.55, 0.57, 0.62], clamp: 1.0 });

      const catCol = function (c) { return dark ? dfMixHex(c, 0x2a2440, 0.35) : c; };
      D.cat = dfAscii(RAIN_CAT, { O: 0x3a2418, c: catCol(0xd98a3d), b: catCol(0xf2d2a0), E: dark ? 0xd8f27a : 0x4a6a2a, n: catCol(0xe58f8f) });
      D.catBody = catCol(0xd98a3d);
      D.car = dfMakeCar(dark);
      D.rain = [];
      for (let i = 0; i < 170; i++) {
        const xr = hash01(i, 1, 51) * 520 - 20, r = hash01(i, 2, 51);
        let gy = r < 0.6 ? 230 + Math.floor(hash01(i, 3, 51) * 38) : 213 + Math.floor(hash01(i, 3, 51) * 11);
        const xRoof = xr + 145 * -0.22;
        if (xRoof >= 282 && xRoof <= 407) gy = 145;
        D.rain.push({ x: xr, gy: gy, v: 230 + hash01(i, 4, 51) * 90, len: 4 + Math.floor(hash01(i, 5, 51) * 3), ph: hash01(i, 6, 51) });
      }
      return { layers: [LB], D: D, dark: dark };
    },
    frame: function (B, t, focusActive) {
      const D = B.D, dark = B.dark;
      const boost = focusActive ? 1.18 : 1.0;
      dfCompose(B.layers[0], 0);
      if (dark) {
        dfLight(213, 108, 100, [1, 0.82, 0.55], 1.6 * boost);
        dfLight(423, 178, 58, [0.72, 0.9, 1.0], 1.15 * boost);
        dfLight(385, 180, 52, [1, 0.75, 0.48], 0.9 * boost);
        dfLight(345, 156, 40, [0.95, 0.95, 1], 0.45 * boost);
      } else {
        dfLight(213, 108, 60, [1, 0.88, 0.66], 0.4 * boost);
        dfLight(423, 178, 40, [0.8, 0.92, 1], 0.45 * boost);
        dfLight(385, 180, 36, [1, 0.82, 0.6], 0.35 * boost);
      }
      dfResolve();
      if (dark) {
        const st = Math.floor(t / 2.5);
        for (let k = 0; k < D.wins.length; k++) if (hash01(k, st, 53) < 0.08) dfRect(D.wins[k].x, D.wins[k].y, 2, 2, D.wins[k].c);
      }
      const ra = dark ? 0.42 : 0.3;
      for (let y = 213; y < VIRTUAL_H; y++) {
        const sy = 424 - y; if (sy < 100) continue;
        const road = y >= 229, a = road ? ra * (1 - ((y - 229) / 41) * 0.5) : ra * 0.55;
        const j = Math.round(Math.sin(y * 0.8 + t * 3) * (road ? 1 : 0.6));
        for (let x = 150; x < VIRTUAL_W; x++) {
          const i = y * VIRTUAL_W + x; if (!dfWaterOnly(i)) continue;
          const sx = clamp(x + j, 0, VIRTUAL_W - 1), si = sy * VIRTUAL_W + sx;
          if (!(dfBG.fl[si] & DF.OBJ)) continue;
          const sc = dfOut32[si];
          dfBlendI(i, ((sc & 255) << 16) | (sc & 0xff00) | ((sc >>> 16) & 255), dfBG.col[i] === 0x5d6674 ? Math.min(0.6, a * 1.6) : a);
        }
      }
      if (dark) {
        const st = Math.floor(t * 8);
        const cols = [[213, 0xffd690, 4], [423, 0xbfe4ff, 3], [385, 0xffb878, 3]];
        for (let ci = 0; ci < cols.length; ci++) {
          const s = cols[ci];
          for (let y = 230; y < 266; y++) {
            if (hash01(y, st, s[0]) < 0.3) continue;
            const hw = Math.max(1, Math.round(s[2] * (1 - (y - 230) / 40))), jx = Math.round((hash01(y, st, 3) - 0.5) * 2);
            for (let dx = -hw; dx <= hw; dx++) dfAdd(s[0] + jx + dx, y, s[1], 0.22 * (1 - (y - 230) / 40));
          }
        }
      }
      for (let y = 108; y <= 211; y++) {
        const hw = 3 + (y - 107) * 0.26;
        for (let x = Math.floor(213 - hw); x <= Math.ceil(213 + hw); x++) {
          const d = Math.abs(x - 213) / hw;
          if (d < 1) dfAdd(x, y, 0xffe6b0, (dark ? 0.13 : 0.04) * boost * (d < 0.55 ? 1 : 0.5) * (1 - (y - 107) / 150));
        }
      }
      dfGlow(213, 107, 9, 0xfff0c0, dark ? 0.4 * boost : 0.18);
      if (dark) { dfGlow(423, 176, 14, 0xbfe4ff, 0.12 * boost); dfGlow(385, 180, 12, 0xffc890, 0.12 * boost); }
      const cu = dfCyc(t, 17);
      if (cu < 0.4) {
        const p = cu / 0.4, x = Math.round(500 - p * 580), y = 233;
        if (dark) {
          for (let d = 1; d < 70; d++) {
            const hw = 1 + d * 0.22;
            for (let yy = Math.round(241 - hw * 0.5); yy <= Math.round(241 + hw * 0.6); yy++) {
              dfAdd(x - d, yy, 0xfff0c0, 0.16 * (1 - d / 70) * (Math.abs(yy - 241) < hw * 0.3 ? 1 : 0.5));
            }
          }
        }
        dfBlit(D.car, x, y);
        for (let k = 0; k < 7; k++) for (let xx = 0; xx < D.car.w; xx++) {
          const c = D.car.p[(16 - k) * D.car.w + xx]; if (c === -1) continue;
          const X = x + xx, Y = 250 + k;
          if (dfInb(X, Y) && dfWaterOnly(Y * VIRTUAL_W + X)) dfBlendI(Y * VIRTUAL_W + X, c, 0.28 * (1 - k / 8));
        }
        for (let k = 0; k < 10; k++) {
          const sx = x + 38 + Math.floor(hash01(k, Math.floor(t * 20), 9) * 10);
          const sy = 246 - Math.floor(hash01(k, Math.floor(t * 20), 10) * 6);
          dfBlend(sx, sy, dark ? 0x8fa3c8 : 0xe8eef2, 0.7);
        }
        if (dark) { dfGlow(x + 2, 241, 4, 0xfff3c0, 0.5); dfGlow(x + 42, 241, 3, 0xff6050, 0.4); }
      }
      const cxp = 324, cyp = 176;
      dfBlit(D.cat, cxp, cyp);
      if (dfCyc(t, 4.3) < 0.04) { dfPx(cxp + 3, cyp + 4, D.catBody); dfPx(cxp + 7, cyp + 4, D.catBody); }
      const sw = Math.sin(t * 1.4), tail = [];
      for (let s = 0; s < 8; s++) tail.push([cxp + 12 + Math.round(s * 0.6 + sw * s * 0.18), cyp + 11 - s + Math.round(Math.max(0, s - 5) * 0.4)]);
      const n4 = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      for (let ti = 0; ti < tail.length; ti++) for (let oi = 0; oi < 4; oi++) dfPx(tail[ti][0] + n4[oi][0], tail[ti][1] + n4[oi][1], 0x3a2418);
      for (let ti = 0; ti < tail.length; ti++) dfPx(tail[ti][0], tail[ti][1], D.catBody);
      if (dark) { dfAdd(cxp + 3, cyp + 4, 0xd8f27a, 0.4); dfAdd(cxp + 7, cyp + 4, 0xd8f27a, 0.4); }
      const drips = [292, 318, 347, 371, 398];
      for (let k = 0; k < drips.length; k++) {
        const dx0 = drips[k], u = dfCyc(t, 1.4 + k * 0.27, k * 0.31), y = Math.round(152 + u * u * 60);
        if (y < 211) { dfPx(dx0, y, dark ? 0x9fb2d6 : 0xe9f0f4); dfPx(dx0, y + 1, dark ? 0x7f92b8 : 0xd2dde4); }
        else { dfBlend(dx0 - 1, 211, 0xe9f0f4, 0.6); dfBlend(dx0 + 1, 211, 0xe9f0f4, 0.6); }
      }
      for (let k = 0; k < 14; k++) {
        const f = t / 1.3 + k / 14, id = Math.floor(f), u = dfFract(f), puddle = k < 3;
        const rx0 = puddle ? 226 + hash01(k, id, 61) * 26 : 150 + hash01(k, id, 61) * 330;
        const ry0 = puddle ? 219 : 232 + hash01(k, id, 62) * 34;
        const r = 1 + u * 5, a = (1 - u) * 0.5;
        for (let q = 0; q < 20; q++) {
          const an = (q / 20) * Math.PI * 2, X = Math.round(rx0 + Math.cos(an) * r), Y = Math.round(ry0 + Math.sin(an) * r * 0.35);
          if (dfInb(X, Y) && dfWaterOnly(Y * VIRTUAL_W + X)) dfBlendI(Y * VIRTUAL_W + X, dark ? 0x7084b0 : 0xdfe6ec, a);
        }
      }
      const rc = dark ? 0x9fb2d6 : 0xf4f8fa;
      for (let di = 0; di < D.rain.length; di++) {
        const d = D.rain[di];
        const span = d.gy + 24, u = dfFract(d.ph + (t * d.v) / span), y = u * span - 24;
        if (u > 0.965) {
          const X = Math.round(d.x + d.gy * -0.22);
          dfBlend(X - 1, d.gy - 1, rc, 0.7); dfBlend(X + 1, d.gy - 1, rc, 0.7); dfBlend(X, d.gy, rc, 0.5);
          continue;
        }
        for (let k = 0; k < d.len; k++) {
          const Y = Math.round(y) - k; if (Y < 0 || Y >= VIRTUAL_H) continue;
          let X = Math.round(d.x + Y * -0.22); X = ((X % VIRTUAL_W) + VIRTUAL_W) % VIRTUAL_W;
          const inCone = dark && Y > 108 && Math.abs(X - 213) < 3 + (Y - 107) * 0.26;
          dfBlend(X, Y, inCone ? 0xfff0c8 : rc, (inCone ? 0.85 : 0.5) * (1 - k / (d.len + 1)));
        }
      }
    }
  };

  // --- SCENE 4: FLOATING ISLAND OBSERVATORY (Đảo Nổi Thiên Văn) ---
  function isTop(x) {
    let t = 148 + Math.round(1.5 * Math.sin(x * 0.09) + 1 * Math.sin(x * 0.23 + 0.4));
    if (x < 272) t += Math.round((272 - x) * 0.55);
    if (x > 430) t += Math.round((x - 430) * 0.55);
    return t;
  }
  function isBot(x) {
    const tt = Math.abs(x - 350) / 90;
    const j = Math.round(3 * Math.sin(x * 0.27) + 2 * Math.sin(x * 0.61 + 1.7) + hash01(x >> 2, 5, 9) * 3);
    return Math.round(isTop(x) + 4 + (1 - Math.pow(tt, 1.5)) * 70 + j * (1 - tt * 0.5));
  }
  function isCloudTop(x) {
    let top = 240;
    for (let k = -1; k <= 16; k++) {
      const cx = k * 34 + ((k & 1) ? 10 : 0);
      const r = 20 + (k % 3) * 5;
      const dx = x - cx;
      if (Math.abs(dx) < r) {
        const y = Math.round(244 - Math.sqrt(r * r - dx * dx) * 0.62);
        if (y < top) top = y;
      }
    }
    return top;
  }
  function dfMakeIslet(w, h, seed, dark) {
    const s = dfSprite(w, h), cx = (w - 1) / 2;
    for (let y = 0; y < h; y++) {
      const v = Math.max(0, (y - 2) / Math.max(1, h - 2));
      const hw = y < 2 ? w / 2 - 1 : (w / 2 - 1) * (1 - Math.pow(v, 1.45)) + Math.sin(y * 1.4 + seed) * 1.3;
      const shift = Math.sin(v * 3.1 + seed) * 1.2;
      for (let x = 0; x < w; x++) {
        if (Math.abs(x - cx - shift) > hw) continue;
        let c;
        if (y === 0) c = dark ? 0x3f6a5a : 0x84bd62;
        else if (y === 1) c = dark ? 0x2e5244 : 0x5a9a52;
        else if (y === 2) c = dark ? 0x3a3446 : 0x6e5a5e;
        else c = x < cx + shift - hw * 0.25 ? (dark ? 0x4d4460 : 0xa68f86) : x > cx + shift + hw * 0.30 ? (dark ? 0x2a2436 : 0x54424c) : (dark ? 0x3b334c : 0x8a7470);
        dfSp(s, x, y, c);
      }
    }
    const vx = Math.round(cx + (hash01(seed, 4, 7) - 0.5) * 3);
    if (h >= 8) dfSp(s, vx, h - 1, dark ? 0x2a4a3a : 0x4e382c);
    dfSpOutline(s, dark ? 0x120e1e : 0x2a1e28);
    return s;
  }

  DF_SCENES.island = {
    bake: function (dark) {
      const BGL = dfNewLayer(), D = { dark: dark };
      dfSkyGrad(BGL, 0, 269, dark ? [0x060a1c, 0x0b1230, 0x141a40, 0x201d4a, 0x2a2252] : [0xa8b8e6, 0xc3c3e8, 0xe3cbe0, 0xf6d6d3, 0xfbe4cf], DF.SKY | DF.UNLIT, 250);
      D.stars = [];
      if (dark) {
        for (let k = 0; k < 80; k++) {
          const x = Math.floor(hash01(k, 1, 71) * VIRTUAL_W), y = Math.floor(hash01(k, 2, 71) * 210), b = hash01(k, 3, 71);
          dfPut(BGL, x, y, b > 0.85 ? 0xffffff : 0x7f8cc0, 0, 0, 249, DF.SKY | DF.UNLIT);
          if (b > 0.85) D.stars.push({ x: x, y: y, k: k });
        }
      }
      const CL = dark ? [0x56609a, 0x454f86, 0x363e6c, 0x2a3058] : [0xffffff, 0xf8eef2, 0xeadbe8, 0xd6c6dc];
      for (let x = 0; x < VIRTUAL_W; x++) {
        const top = isCloudTop(x), lp = ((x % 34) + 34) % 34;
        for (let y = top; y < VIRTUAL_H; y++) {
          const k = y - top;
          let c = k < 2 ? CL[0] : k < 6 ? (lp < 14 ? CL[0] : CL[1]) : k < 14 ? CL[1] : k < 24 ? CL[2] : CL[3];
          if (k >= 5 && k <= 6 && dfBay(x, y) < 0.5) c = CL[1];
          if (k >= 13 && k <= 14 && dfBay(x, y) < 0.5) c = CL[2];
          dfPut(BGL, x, y, c, 0, 0, 245, DF.CLOUD | DF.UNLIT);
        }
      }
      const LB0 = dfBakeLight(BGL, { lx: 0, ly: -1, amb: [1, 1, 1], key: [0, 0, 0], clamp: 1 });

      const I = dfNewLayer();
      const RK = [0x3a2e3a, 0x54424c, 0x6e5a5e, 0x8a7470, 0xa68f86, 0xc2ab9c];
      const im = function (x, y) { return x >= 262 && x <= 440 && y >= isTop(x) && y <= isBot(x); };
      const R = dfNewLayer();
      dfRockMass(R, im, { x0: 260, y0: 140, x1: 442, y1: 236 }, RK, 23, 120, { cell: [22, 12], body: 3, strata: 11, soilTop: isTop, soilDepth: 8, soil: [0x3a2a26, 0x543c32, 0x6e5040], fl: DF.OBJ });
      for (let k = 0; k < 15; k++) {
        const x = Math.round(274 + hash01(k, 1, 81) * 152), y0 = isBot(x) + 1;
        const len = 5 + Math.floor(hash01(k, 2, 81) * 16 * (1 - Math.abs(x - 350) / 120));
        for (let s = 0; s < len; s++) {
          const xx = x + Math.round(Math.sin(s * 0.5 + k) * 0.8);
          dfPut(R, xx, y0 + s, s % 4 === 3 ? 0x6e5040 : 0x4e382c, 0, 0, 122, DF.OBJ);
          if (hash01(k, s, 82) > 0.82) dfPut(R, xx + (s % 2 ? 1 : -1), y0 + s, dark ? 0x2f6a4a : 0x5a9a52, 0, -0.3, 122, DF.OBJ);
        }
      }
      const CRY = dark ? [0x3fc8c0, 0x8ff6ea, 0xe6fffb] : [0x5fb8b0, 0x8fe0d4, 0xd6fff6];
      D.crystals = [];
      [318, 344, 371, 395].forEach(function (x, k) {
        const y0 = isBot(x) - 4 - Math.floor(hash01(k, 1, 91) * 6);
        D.crystals.push([x, y0 + 4]);
        for (let sh = -1; sh <= 1; sh++) {
          const hgt = 5 + Math.floor(hash01(k, sh + 2, 92) * 4) - Math.abs(sh) * 2, bx = x + sh * 3;
          for (let s = 0; s < hgt; s++) {
            const hw = Math.max(0, Math.round((1 - s / hgt) * 1.4));
            for (let dx = -hw; dx <= hw; dx++) dfPut(R, bx + dx, y0 + s + Math.abs(sh), dx < 0 ? CRY[2] : dx > 0 ? CRY[0] : CRY[1], dx * 0.5, 0.3, 121, DF.OBJ | (dark ? DF.UNLIT | DF.EMIS : 0));
          }
        }
      });
      dfGrassCap(R, 262, 440, isTop, [0x2e5a3e, 0x3f7a48, 0x5a9a52, 0x84bd62, 0xb0d87a], 13, 118, { droop: 3, flowers: 0.08, flowerCols: [0xf2a7c3, 0xf7e27a, 0xffffff], fl: DF.OBJ });
      for (let x = 412; x <= 430; x++) for (let y = isTop(x); y <= isTop(x) + 2; y++) {
        if (Math.hypot((x - 421) / 9.5, (y - isTop(x) - 1) / 2) <= 1.05) {
          dfPut(R, x, y, y === isTop(x) ? (dark ? 0x5a7cc0 : 0xbfe6f2) : dark ? 0x2a4a80 : 0x7cc0d8, 0, -0.9, 117, DF.OBJ | DF.UNLIT);
        }
      }
      dfOutline(R, 0x241a24, 123); dfMerge(I, R);

      // Tree with lantern branch
      const Tt = dfNewLayer(), BK = [0x2f2224, 0x4a3430, 0x664a3e];
      for (let y = 112; y <= 148; y++) {
        const hw = y > 140 ? 3 : 2;
        for (let xx = -hw; xx <= hw; xx++) dfPut(Tt, 292 + xx, y, BK[xx < 0 ? 2 : xx > 0 ? 0 : 1], xx * 0.45, 0, 116, DF.OBJ);
      }
      for (let s = 0; s <= 16; s++) {
        const xx = 293 + s, y = Math.round(124 - s * 0.25);
        dfPut(Tt, xx, y, BK[2], 0, -0.6, 116, DF.OBJ);
        dfPut(Tt, xx, y + 1, BK[0], 0, 0.4, 116, DF.OBJ);
      }
      const LF = dark ? [0x1c3a34, 0x285044, 0x386a50, 0x4f8a5c, 0x74ac6c] : [0x24503a, 0x34704a, 0x4e9150, 0x76b55c, 0xa6d276];
      [[292, 102, 18, 13, 1], [276, 112, 12, 9, 2], [309, 110, 13, 9, 3], [291, 90, 12, 9, 4]].forEach(function (c) {
        dfLeafCluster(Tt, c[0], c[1], c[2], c[3], c[4], LF, 115, DF.OBJ | DF.TRANSL);
      });
      for (let y = 140; y <= 147; y++) dfPut(Tt, 318, y, 0x6e4a36, 0, 0, 115, DF.OBJ);
      for (let x = 330; x <= 344; x++) { dfPut(Tt, x, 143, 0xb98458, 0, -0.7, 114, DF.OBJ); dfPut(Tt, x, 144, 0x8f6240, 0, 0.3, 114, DF.OBJ); }
      [331, 343].forEach(function (lx) { for (let y = 145; y <= 147; y++) dfPut(Tt, lx, y, 0x5a3d2a, 0, 0, 114, DF.OBJ); });
      dfOutline(Tt, 0x1a2220, 117); dfMerge(I, Tt);

      // Observatory
      const O = dfNewLayer(), ocx = 383, STONE = [0xa99d8b, 0xc6bba9, 0xdcd3c3];
      for (let y = 127; y <= 149; y++) for (let x = ocx - 21; x <= ocx + 21; x++) {
        const u = (x - ocx) / 21, row = Math.floor((y - 127) / 4), seam = (y - 127) % 4 === 3 || (x + row * 5) % 10 === 0;
        dfPut(O, x, y, seam ? STONE[0] : hash01(Math.floor((x + row * 5) / 10), row, 93) > 0.6 ? STONE[2] : STONE[1], u * 0.85, 0, 114, DF.OBJ);
      }
      for (let x = ocx - 23; x <= ocx + 23; x++) { dfPut(O, x, 125, 0xe6ddcd, 0, -0.7, 113, DF.OBJ); dfPut(O, x, 126, 0x8f8473, 0, 0.4, 113, DF.OBJ); }
      for (let y = 136; y <= 149; y++) for (let x = ocx - 5; x <= ocx + 5; x++) {
        const r = y - 136; if (r === 0 && Math.abs(x - ocx) > 2) continue; if (r === 1 && Math.abs(x - ocx) > 4) continue;
        dfPut(O, x, y, Math.abs(x - ocx) >= 4 || r <= 1 ? 0x4a3024 : x === ocx ? 0x5a3a2c : 0x6e4a36, 0, 0, 113, DF.OBJ);
      }
      for (let y = 131; y <= 135; y++) for (let x = 366; x <= 371; x++) {
        const d = Math.hypot(x - 368.5, y - 133);
        if (d <= 2.9) dfPut(O, x, y, d > 2.1 ? 0x6b5a48 : dark ? 0xffd690 : 0x3a4458, 0, 0, 113, DF.OBJ | (dark && d <= 2.1 ? DF.UNLIT | DF.EMIS : 0));
      }
      for (let y = 103; y <= 124; y++) for (let x = ocx - 21; x <= ocx + 21; x++) {
        const dx = x - ocx, dy = y - 124, rr = 21; if (dx * dx + dy * dy > rr * rr + 2) continue;
        const rowR = Math.sqrt(Math.max(1, rr * rr - dy * dy)), u = clamp(dx / rowR, -1, 1);
        const seam = dfFract((Math.asin(u) / Math.PI + 0.5) * 8) < 0.1;
        const slit = Math.abs(u) < 0.13 && y < 121;
        let c = seam ? 0x8c95a2 : 0xbcc5cf, fl = DF.OBJ;
        if (slit) { c = dark ? 0x8a5a36 : 0x2a2a38; fl = DF.OBJ | (dark ? DF.UNLIT | DF.EMIS : 0); }
        dfPut(O, x, y, c, dx / rr, dy / rr, 112, fl);
      }
      for (let y = 99; y <= 102; y++) dfPut(O, ocx, y, 0x5a5664, 0, 0, 112, DF.OBJ);
      dfPut(O, ocx + 1, 99, 0xd8473e, 0, 0, 112, DF.OBJ);
      dfPut(O, ocx + 2, 99, 0xd8473e, 0, 0, 112, DF.OBJ);
      dfPut(O, ocx + 1, 100, 0xd8473e, 0, 0, 112, DF.OBJ);
      dfOutline(O, 0x221c26, 115); dfMerge(I, O);

      dfBakeAO(I, dark ? 0.5 : 0.36, { x0: 255, y0: 80, x1: 445, y1: 245 });
      const LB1 = dfBakeLight(I, dark
        ? { lx: -0.5, ly: -0.86, amb: [0.15, 0.16, 0.3], key: [0.3, 0.38, 0.66], clamp: 0.98 }
        : { lx: -0.7, ly: -0.7, amb: [0.52, 0.48, 0.6], key: [1.0, 0.86, 0.76], clamp: 1.05 });

      D.islets = [
        { s: dfMakeIslet(18, 12, 3, dark), x: 226, y: 174, ph: 1.1, amp: 2 },
        { s: dfMakeIslet(12, 9, 5, dark), x: 452, y: 122, ph: 2.3, amp: 2 },
        { s: dfMakeIslet(10, 7, 7, dark), x: 272, y: 206, ph: 0.4, amp: 1.5 }
      ];
      D.wisps = [];
      for (let k = 0; k < 3; k++) {
        const w = 40 + Math.floor(hash01(k, 1, 97) * 30), h = 9 + Math.floor(hash01(k, 2, 97) * 5);
        D.wisps.push({
          s: dark ? dfCloudSprite(w, h, k + 11, 0x3a3f72, 0x30366a, 0x282c5a) : dfCloudSprite(w, h, k + 11, 0xffffff, 0xfbeef2, 0xecdce8),
          x0: hash01(k, 3, 97) * 600, y: 40 + k * 44, v: 2 + hash01(k, 4, 97) * 2.5
        });
      }
      D.kite = dfAscii([
        ".....O.....", "....OrO....", "...OrRrO...", "..OrRXRrO..", ".OrrRXRrrO.", "OXXXXXXXXXO",
        ".OyyYXYyyO.", "..OyYXYyO..", "...OyXyO...", "....OyO....", ".....O....."
      ], { O: 0x3a2228, r: 0xe0533f, R: 0xf07a5e, y: 0xf2c14e, Y: 0xf8d978, X: 0x6b4a3a });
      D.birds = [["O...O", ".O.O.", "..O.."], [".....", "OOOOO", "..O.."]].map(function (g) { return dfAscii(g, { O: 0x4a4a62 }); });
      return { layers: [LB0, LB1], D: D, dark: dark };
    },
    frame: function (B, t, focusActive) {
      const D = B.D, dark = B.dark;
      const boost = focusActive ? 1.18 : 1.0;
      dfCompose(B.layers[0], 0);
      if (dark) {
        for (let x = 0; x < VIRTUAL_W; x++) {
          const yc = 66 + 18 * Math.sin(x * 0.015 + t * 0.22) + 9 * Math.sin(x * 0.037 - t * 0.32 + 1.1);
          const hh = 34 + 14 * Math.sin(x * 0.025 + t * 0.28);
          const ray = 0.55 + 0.45 * Math.sin(x * 0.14 + t * 0.7) * Math.cos(x * 0.031 - t * 0.45);
          for (let y = Math.max(0, Math.floor(yc - hh)); y <= yc + 5 && y < VIRTUAL_H; y++) {
            const i = y * VIRTUAL_W + x; if (!dfSkyOnly(i)) continue;
            const v = (y - (yc - hh)) / (hh + 5);
            let a = v < 0.76 ? v / 0.76 : 1 - (v - 0.76) / 0.24; a *= ray;
            const lv = Math.floor(a * 3.4 + (dfBay(x, y) - 0.5) * 0.75);
            if (lv <= 0) continue;
            dfAddI(i, v > 0.72 ? 0x6ff5bc : v > 0.42 ? 0x52d8d0 : 0x9b7af2, (Math.min(3, lv) / 3) * 0.36);
          }
        }
        for (let k = 0; k < D.stars.length; k++) {
          const s = D.stars[k];
          if (hash01(s.k, Math.floor(t * 1.5), 7) > 0.55) {
            dfAdd(s.x - 1, s.y, 0x9fb0e8, 0.5); dfAdd(s.x + 1, s.y, 0x9fb0e8, 0.5);
            dfAdd(s.x, s.y - 1, 0x9fb0e8, 0.5); dfAdd(s.x, s.y + 1, 0x9fb0e8, 0.5);
          }
        }
        const su = dfCyc(t, 11);
        if (su < 0.09) {
          const p = su / 0.09, hx = 60 + p * 130, hy = 26 + p * 48;
          for (let k = 0; k < 12; k++) {
            const X = Math.round(hx - k * 2.7), Y = Math.round(hy - k * 1.0);
            if (dfInb(X, Y) && dfSkyOnly(Y * VIRTUAL_W + X)) dfAddI(Y * VIRTUAL_W + X, 0xffffff, (1 - k / 12) * 0.8 * (1 - p * 0.5));
          }
        }
      }
      for (let k = 0; k < D.wisps.length; k++) {
        const c = D.wisps[k], span = VIRTUAL_W + c.s.w * 2;
        dfBlit(c.s, (((c.x0 + t * c.v) % span) + span) % span - c.s.w, c.y, { mask: dfSkyOnly, alpha: 0.9 });
      }
      if (!dark && D.birds) {
        const bps = [[((t * 11) % 560) - 40, 60 + 5 * Math.sin(t * 0.8)], [((t * 11 + 18) % 560) - 40, 66 + 5 * Math.sin(t * 0.8 + 1)]];
        for (let k = 0; k < bps.length; k++) dfBlit(D.birds[Math.floor(t * 4 + k) % 2], bps[k][0], bps[k][1], { mask: dfSkyOnly });
      }
      const oy = Math.round(Math.sin((t * Math.PI * 2) / 6) * 2);
      dfCompose(B.layers[1], 1, 0, oy);
      const wy0 = isTop(439) + oy + 1, wy1 = isCloudTop(441) + 2;
      const WC = dark ? [0x5a7cb4, 0x7fa6d8, 0xc9e2ff, 0x3c5488] : [0xa9d4e8, 0xd7f0f8, 0xffffff, 0x7fb0cc];
      for (let y = wy0; y <= wy1; y++) {
        const r = y - wy0, w = 3 + Math.floor(r / 40), xo = r < 5 ? Math.round(r * 0.4) : 2;
        for (let k = -1; k <= w; k++) {
          const x = 438 + xo + k;
          if (k === -1 || k === w) { dfBlend(x, y, WC[3], 0.8); continue; }
          const v = ((((y - t * 70 + k * 5) % 9) + 9) % 9);
          dfPx(x, y, v < 2 ? WC[2] : v < 5 ? WC[1] : WC[0]);
        }
      }
      for (let k = 0; k < 5; k++) {
        const u = dfCyc(t, 2, k / 5);
        dfDisc(Math.round(441 + (k - 2) * 4), Math.round(wy1 - u * 6), Math.round(1 + u * 3), dark ? 0x9fb8e8 : 0xffffff, (1 - u) * 0.6);
      }
      for (let k = 0; k < D.islets.length; k++) {
        const s = D.islets[k];
        dfBlit(s.s, s.x, s.y + Math.round(Math.sin(t * 1.1 + s.ph) * s.amp));
      }
      const lsw = Math.round(Math.sin(t * 1.3) * 1.2), lx = 309 + lsw, ly = 129 + oy;
      if (dark) {
        dfLight(lx, ly, 54, [1, 0.8, 0.48], 1.3 * boost);
        dfLight(368, 133 + oy, 24, [1, 0.82, 0.5], 0.8 * boost);
        dfLight(383, 112 + oy, 28, [1, 0.75, 0.45], 0.55 * boost);
        for (let ci = 0; ci < D.crystals.length; ci++) dfLight(D.crystals[ci][0], D.crystals[ci][1] + oy, 22, [0.5, 1, 0.92], 0.7 * boost);
      } else {
        dfLight(lx, ly, 26, [1, 0.88, 0.66], 0.35 * boost);
      }
      dfResolve();
      // Telescope
      const th = -2.35 + 0.1 * Math.sin(t * 0.3), pX = 383, pY = 113 + oy, cs = Math.cos(th), sn = Math.sin(th);
      const BR = dark ? [0x5a4630, 0x7a5f3a, 0xa8864a] : [0x8a6a36, 0xc9a25a, 0xf0d08a];
      for (let pass = 0; pass < 2; pass++) for (let k = 0; k <= 22; k++) {
        const thick = k < 4 ? 1 : k < 16 ? 1.5 : 2;
        for (let o = -thick - pass * -1; o <= thick + (pass ? 0 : 1); o += 0.5) {
          const X = Math.round(pX + cs * k - sn * o), Y = Math.round(pY + sn * k + cs * o);
          if (pass === 0) { dfPx(X, Y, 0x221c26); continue; }
          if (Math.abs(o) > thick) continue;
          dfPx(X, Y, k === 8 || k === 15 ? BR[0] : o < -thick * 0.3 ? BR[2] : o > thick * 0.4 ? BR[0] : BR[1]);
        }
      }
      // Lantern + kite
      dfPx(309, 125 + oy, 0x2a2026); dfPx(lx, 126 + oy, 0x2a2026);
      dfRect(lx - 3, ly - 3, 7, 8, 0x3a2228);
      dfRect(lx - 2, ly - 2, 5, 6, dark ? 0xffc870 : 0xf2a85a);
      dfRect(lx - 1, ly - 1, 3, 4, dark ? 0xfff0c0 : 0xffd890);
      if (dark || focusActive) dfGlow(lx, ly, 12, 0xffc870, dark ? 0.32 * boost : 0.16);
      if (dark) {
        dfGlow(368, 133 + oy, 6, 0xffd690, 0.25 * boost);
        for (let ci = 0; ci < D.crystals.length; ci++) dfGlow(D.crystals[ci][0], D.crystals[ci][1] + oy, 7, 0x8ff6ea, 0.22 * boost);
      }
      const kx = 205 + Math.round(6 * Math.sin(t * 0.5)), ky = 60 + Math.round(4 * Math.sin(t * 0.8 + 1));
      const ax = 318, ay = 140 + oy, mx = (ax + kx + 5) / 2 - 6, my = (ay + ky + 10) / 2 + 22;
      for (let s = 0; s <= 60; s++) {
        const u = s / 60;
        const X = (1 - u) * (1 - u) * ax + 2 * u * (1 - u) * mx + u * u * (kx + 5);
        const Y = (1 - u) * (1 - u) * ay + 2 * u * (1 - u) * my + u * u * (ky + 10);
        dfBlend(X, Y, dark ? 0x8a90b8 : 0x6b5a5a, 0.8);
      }
      for (let k = 1; k <= 11; k++) {
        const X = kx + 5 + Math.sin(t * 3 + k * 0.7) * k * 0.4, Y = ky + 10 + k * 2;
        dfPx(X, Y, 0x3a2228);
        if (k % 3 === 0) { dfPx(X - 1, Y, k % 6 ? 0xe0533f : 0x6fb6e0); dfPx(X + 1, Y, k % 6 ? 0xe0533f : 0x6fb6e0); }
      }
      dfBlit(D.kite, kx, ky);
      if (dark || focusActive) {
        const ffCount = dark ? (focusActive ? 18 : 14) : 6;
        for (let k = 0; k < ffCount; k++) {
          const u = t * 0.25 + k * 0.7;
          const X = 286 + Math.sin(u * 1.3 + k) * 34 + Math.sin(u * 0.7) * 10;
          const Y = 110 + oy + Math.cos(u * 1.1 + k * 2) * 24;
          const g = 0.5 + 0.5 * Math.sin(t * 2.2 + k * 1.7);
          if (g > 0.25) {
            dfAdd(X, Y, 0xe8ff9a, g * (dark ? 0.9 : 0.45));
            if (g > 0.7) dfGlow(Math.round(X), Math.round(Y), 2, 0xc8f070, dark ? 0.3 : 0.15);
          }
        }
      }
    }
  };

  const DEFERRED_CACHE = {};
  function getDeferredBake(sceneId, isDark) {
    const key = sceneId + "|" + (isDark ? "dark" : "light");
    if (!DEFERRED_CACHE[key] && DF_SCENES[sceneId]) {
      DEFERRED_CACHE[key] = DF_SCENES[sceneId].bake(isDark);
    }
    return DEFERRED_CACHE[key] || null;
  }

  function renderDeferredInto(sceneId, isDark, tSec, focusActive, targetBuf32) {
    const baked = getDeferredBake(sceneId, isDark);
    if (!baked || !targetBuf32) return;
    ensureDeferredScratch();
    dfOut32 = targetBuf32;
    dfLayersNow = [];
    dfDirty = null;
    DF_SCENES[sceneId].frame(baked, tSec, focusActive);
    dfOut32 = null;
    dfDirty = null;
  }

  // =========================================================================
  // MOUNTABLE INSTANCE CONTROLLER
  // =========================================================================

  let instanceCounter = 0;

  function mount(canvas, initialOpts) {
    const opts = initialOpts || {};
    const id = ++instanceCounter;
    const particles = createParticles(id * 97);

    const state = {
      scene: normalizeSceneId(opts.scene),
      animate: opts.animate !== false,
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
    let rgbBuf = null; // lazily allocated only when lakeside renders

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

    function ensureRgbBuf() {
      if (!rgbBuf) rgbBuf = new Uint32Array(PIXEL_COUNT);
      return rgbBuf;
    }

    function toABGR(rgb) {
      return (0xFF000000 | ((rgb & 255) << 16) | (rgb & 0x00FF00) | ((rgb >> 16) & 255)) >>> 0;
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

    function addPointLight(world, lx, ly, radius, lightRGB, intensity, skipLayersMask) {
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
          const dithered = clamp(falloff * falloff * intensity + bayerAt(x, y) * 0.08, 0, 1);
          if (dithered <= 0.02) continue;
          const base = rgbBuf[i];
          const br = (base >> 16) & 255;
          const bg = (base >> 8) & 255;
          const bb = base & 255;
          rgbBuf[i] = packRGB(
            Math.min(255, Math.round(br + lr * dithered)),
            Math.min(255, Math.round(bg + lg * dithered)),
            Math.min(255, Math.round(bb + lb * dithered))
          );
        }
      }
    }

    function resolveEffectiveHour() {
      if (state.timeMode === "dawn") return 6.0;
      if (state.timeMode === "day") return 11.0;
      if (state.timeMode === "dusk") return 18.2;
      if (state.timeMode === "night") return 22.0;
      if (state.theme === "dark") {
        const h = state.hourFloat;
        if (h >= 7 && h < 17) return 18.6;
        return h;
      }
      const h = state.hourFloat;
      if (h < 6 || h >= 19.5) return 10.5;
      return h;
    }

    function resolveDeferredDark() {
      if (state.timeMode === "night" || state.timeMode === "dusk") return true;
      if (state.timeMode === "day" || state.timeMode === "dawn") return false;
      return state.theme === "dark";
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

    function renderLakesideFrame(nowMs, dtSec) {
      const world = getStaticWorld();
      ensureRgbBuf();

      if (seasonProgress < 1) {
        if (isReducedMotion()) {
          seasonProgress = 1;
          fromSeason = targetSeason;
        } else {
          const elapsed = nowMs - transitionStartMs;
          seasonProgress = clamp(elapsed / TRANSITION_MS, 0, 1);
          if (seasonProgress >= 1) fromSeason = targetSeason;
        }
      }

      const effectiveHour = resolveEffectiveHour();
      const dayInfo = getDayPhase(effectiveHour);
      const isNight = dayInfo.phase === "night";
      const isDusk = dayInfo.phase === "dusk";
      const isDawn = dayInfo.phase === "dawn";
      const nf = dayInfo.nightFactor;
      const paused = !state.animate;

      let winterP = 0;
      if (targetSeason === "winter" && fromSeason === "winter") winterP = 1;
      else if (targetSeason === "winter") winterP = seasonProgress;
      else if (fromSeason === "winter") winterP = 1 - seasonProgress;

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

      // ---------- PASS 1: SKY + AURORA + STARS + SHOOTING STAR + CELESTIAL + CLOUDS + BIRDS ----------
      for (let y = 0; y < HORIZON_Y; y++) {
        const skyT = y / (HORIZON_Y - 1);
        const rowOff = y * VIRTUAL_W;
        for (let x = 0; x < VIRTUAL_W; x++) {
          rgbBuf[rowOff + x] = ditherBand(skyRamp, skyT, x, y);
        }
      }

      // Subtle Winter Night Polar Aurora Curtain
      if (isNight && winterP > 0.35) {
        const aurStr = 0.28 * clamp((winterP - 0.35) / 0.65, 0, 1);
        const at = paused ? 0 : animTimeSec;
        for (let x = 0; x < VIRTUAL_W; x++) {
          const yc = 52 + 12 * Math.sin(x * 0.014 + at * 0.22) + 6 * Math.sin(x * 0.032 - at * 0.28 + 1.0);
          const hh = 26 + 9 * Math.sin(x * 0.022 + at * 0.24);
          const ray = 0.58 + 0.42 * Math.sin(x * 0.12 + at * 0.65) * Math.cos(x * 0.028 - at * 0.35);
          for (let y = Math.max(0, Math.floor(yc - hh)); y <= yc + 4 && y < HORIZON_Y - 18; y++) {
            const i = y * VIRTUAL_W + x;
            if (layers[i] !== L_SKY) continue;
            const v = (y - (yc - hh)) / (hh + 4);
            let a = (v < 0.74 ? v / 0.74 : (1 - v) / 0.26) * ray;
            const lv = Math.floor(a * 3.0 + (dfBay(x, y) - 0.5) * 0.7);
            if (lv <= 0) continue;
            const aCol = v > 0.70 ? packRGB(108, 242, 186) : (v > 0.40 ? packRGB(80, 214, 212) : packRGB(150, 122, 236));
            rgbBuf[i] = mixRGB(rgbBuf[i], aCol, (Math.min(3, lv) / 3) * aurStr);
          }
        }
      }

      // Twinkling Stars + Occasional Shooting Star (Night & Dusk)
      if (isNight || isDusk) {
        const starVis = isNight ? 1.0 : clamp((nf - 0.15) * 1.4, 0, 0.8);
        for (let s = 0; s < world.stars.length; s++) {
          const st = world.stars[s];
          const tw = 0.5 + 0.5 * Math.sin((paused ? 0.5 : animTimeSec) * st.speed + st.phase);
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
        // Periodic shooting star streaking over the mountain pass
        if (isNight && !paused) {
          const su = dfCyc(animTimeSec, 12.5, 0.35);
          if (su < 0.065) {
            const p = su / 0.065;
            const hx = 228 + p * 116;
            const hy = 16 + p * 42;
            for (let k = 0; k < 14; k++) {
              const sx = Math.round(hx - k * 2.5);
              const sy = Math.round(hy - k * 0.9);
              if (sx >= 0 && sx < VIRTUAL_W && sy >= 0 && sy < HORIZON_Y && layers[sy * VIRTUAL_W + sx] === L_SKY) {
                blendPixelRGB(sx, sy, k < 2 ? packRGB(255, 255, 255) : packRGB(190, 224, 255), (1 - k / 14) * 0.85 * (1 - p * 0.45));
              }
            }
          }
        }
      }

      // Celestial Body: Moon at Night / Golden Sun over Alpine Pass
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

      for (let y = Math.max(0, celY - celHaloR); y <= Math.min(HORIZON_Y - 1, celY + celHaloR); y++) {
        for (let x = Math.max(0, celX - celHaloR); x <= Math.min(VIRTUAL_W - 1, celX + celHaloR); x++) {
          const i = y * VIRTUAL_W + x;
          if (layers[i] !== L_SKY) continue;
          const dx = x - celX;
          const dy = y - celY;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist <= celR) {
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

      // Volumetric Drifting Pixel Clouds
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
        const cxBase = Math.floor((cl.x + (paused ? 0 : animTimeSec * cl.speed)) % (VIRTUAL_W + 80)) - 40;
        for (let p = 0; p < cl.puffs.length; p++) {
          const ox = cl.puffs[p][0], oy = cl.puffs[p][1], rx = cl.puffs[p][2], ry = cl.puffs[p][3];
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
              const ny = dy > 0 ? dy / (ry * 0.58) : dy / ry;
              const nx = dx / rx;
              const d = nx * nx + ny * ny;
              if (d <= 1.0) {
                if (d > 0.78 && bayerAt(x, y) <= 0.05) continue;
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

      // Gliding Alpine Birds across the mountain valley pass (Dawn / Day / Dusk)
      if (!isNight) {
        const birdCol = isDusk ? packRGB(46, 32, 54) : (isDawn ? packRGB(64, 58, 86) : packRGB(52, 72, 96));
        const bt = paused ? 3.5 : animTimeSec;
        const flock = [
          { x: ((125 + bt * 11.5) % 560) - 40, y: 66 + Math.sin(bt * 0.9) * 4, ph: 0 },
          { x: ((112 + bt * 11.5) % 560) - 40, y: 72 + Math.sin(bt * 0.9 + 1.1) * 3.5, ph: 0.7 },
          { x: ((320 - bt * 8.5 + 56000) % 560) - 40, y: 52 + Math.cos(bt * 0.75) * 3, ph: 1.4 }
        ];
        for (let b = 0; b < flock.length; b++) {
          const bf = ALPINE_BIRD_FRAMES[Math.floor(bt * 3.8 + flock[b].ph) % 2];
          const bx0 = Math.round(flock[b].x);
          const by0 = Math.round(flock[b].y);
          for (let ry = 0; ry < bf.length; ry++) {
            const row = bf[ry];
            for (let rx = 0; rx < row.length; rx++) {
              if (row[rx] !== "O") continue;
              const px = bx0 + rx, py = by0 + ry;
              if (px >= 0 && px < VIRTUAL_W && py >= 0 && py < HORIZON_Y && layers[py * VIRTUAL_W + px] === L_SKY) {
                rgbBuf[py * VIRTUAL_W + px] = birdCol;
              }
            }
          }
        }
      }

      // ---------- PASS 2: TERRAIN, MOUNTAINS, CABIN, WIND-RUSTLING CANOPY ----------
      const cabinWinGlow = (dayInfo.windowsLit || state.focusActive);
      const winFlicker = paused ? 0 : Math.sin(animTimeSec * 4.2) * 0.05;
      const winColWarm = mixRGB(packRGB(255, 194, 78), packRGB(255, 232, 146), 0.65 + winFlicker);
      const winColCore = packRGB(255, 242, 182);
      const rustleTint = isNight ? packRGB(96, 134, 188) : (isDusk ? packRGB(255, 198, 126) : packRGB(236, 250, 212));

      for (let y = 0; y < VIRTUAL_H; y++) {
        const rowOff = y * VIRTUAL_W;
        for (let x = 0; x < VIRTUAL_W; x++) {
          const i = rowOff + x;
          const lyr = layers[i];
          if (lyr === L_SKY || lyr === L_LAKE) continue;

          const active = seasonProgress >= 1 || computePixelActive(thresholds[i], seasonProgress);
          let col = active ? toArr[i] : fromArr[i];

          if (lyr === L_CABIN_WIN && cabinWinGlow) {
            col = ((x + y) % 3 === 0) ? winColCore : winColWarm;
          } else {
            let r = Math.round(((col >> 16) & 255) * multR);
            let g = Math.round(((col >> 8) & 255) * multG);
            let b = Math.round((col & 255) * multB);
            col = packRGB(r, g, b);

            const rim = rimMask[i];
            if (rim > 0) {
              col = mixRGB(col, rimRGB, clamp(rim * rimStrength, 0, 0.85));
            }

            // Living breeze rustle across leafy tree crowns & pine needles (zero gaps!)
            if (!paused && (lyr === L_FOLIAGE || lyr === L_PINE) && (((x >> 1) + (y >> 1)) % 3 === 0)) {
              const gust = Math.sin(animTimeSec * 1.9 - x * 0.036 - y * 0.024) + 0.45 * Math.sin(animTimeSec * 3.1 + x * 0.08);
              if (gust > 0.78) {
                col = mixRGB(col, rustleTint, isNight ? 0.14 : 0.18);
              }
            }

            if (lyr === L_MTN_FAR) {
              const hazeAmt = clamp(0.18 + ((y - 70) / 110) * 0.38, 0.12, 0.56);
              if (hazeAmt + bayerAt(x, y) * 0.16 > 0.15) col = mixRGB(col, hazeRGB, hazeAmt);
            } else if (lyr === L_MTN_MID || lyr === L_DIST_PINE) {
              const mistBand = clamp((y - 134) / 28, 0, 1);
              if (mistBand > 0) {
                const mistAmt = mistBand * 0.42;
                if (mistAmt + bayerAt(x, y) * 0.22 > 0.14) col = mixRGB(col, hazeRGB, mistAmt);
              }
            }
          }

          rgbBuf[i] = col;
        }
      }

      // ---------- PASS 2B: SWINGING PIER LANTERN & SWAYING LAKESIDE REEDS (BEFORE REFLECTION) ----------
      const lanternSwayX = paused ? 0 : Math.round(Math.sin(animTimeSec * 1.65) * 0.85);
      const liveLanternX = world.pierLanternX + lanternSwayX;
      const liveLanternY = world.pierLanternY;
      // Chain pixel connecting iron arm (193,150) to swinging lantern
      setPixelRGB(world.pierLanternX + (lanternSwayX !== 0 ? Math.sign(lanternSwayX) : 0), 151, packRGB(42, 46, 60));
      for (let ly = 152; ly <= 155; ly++) {
        for (let lx = liveLanternX - 1; lx <= liveLanternX + 1; lx++) {
          const isCap = ly === 152 || ly === 155;
          let lc;
          if (isCap) lc = packRGB(34, 38, 50);
          else if (cabinWinGlow) lc = (lx === liveLanternX && ly === 153) ? winColCore : winColWarm;
          else lc = packRGB(Math.round(168 * multR), Math.round(192 * multG), Math.round(212 * multB));
          setPixelRGB(lx, ly, lc);
        }
      }

      // Swaying shoreline reeds & cattails
      const reedBaseCol = targetSeason === "winter"
        ? packRGB(Math.round(142 * multR), Math.round(164 * multG), Math.round(196 * multB))
        : (targetSeason === "autumn"
          ? packRGB(Math.round(112 * multR), Math.round(92 * multG), Math.round(48 * multB))
          : packRGB(Math.round(46 * multR), Math.round(92 * multG), Math.round(52 * multB)));
      const reedTipCol = targetSeason === "winter"
        ? packRGB(Math.round(218 * multR), Math.round(234 * multG), Math.round(252 * multB))
        : (targetSeason === "autumn"
          ? packRGB(Math.round(166 * multR), Math.round(132 * multG), Math.round(62 * multB))
          : packRGB(Math.round(88 * multR), Math.round(142 * multG), Math.round(72 * multB)));
      const cattailCol = targetSeason === "winter"
        ? packRGB(Math.round(162 * multR), Math.round(146 * multG), Math.round(148 * multB))
        : packRGB(Math.round(98 * multR), Math.round(56 * multG), Math.round(38 * multB));

      for (let r = 0; r < world.reedClusters.length; r++) {
        const rc = world.reedClusters[r];
        const wind = paused ? 0.25 : Math.sin(animTimeSec * 1.85 + rc.phase) * 1.35 + Math.sin(animTimeSec * 3.2 + rc.phase) * 0.35;
        for (let st = 0; st < rc.stalks.length; st++) {
          const sx0 = rc.x + rc.stalks[st][0];
          const sh = rc.stalks[st][1];
          const hasCat = rc.stalks[st][2];
          for (let dy = 0; dy < sh; dy++) {
            const frac = dy / sh;
            const bx = Math.round(sx0 + wind * frac * frac);
            const by = rc.y - dy;
            const isHead = hasCat && dy >= sh - 4 && dy <= sh - 2;
            setPixelRGB(bx, by, isHead ? cattailCol : (frac > 0.6 ? reedTipCol : reedBaseCol));
          }
        }
      }

      // Drifting low valley mist bands hugging the far shoreline (Dawn / Dusk / Night / Winter)
      if (isDawn || isDusk || isNight || winterP > 0.35) {
        const mistAlpha = isDawn ? 0.24 : (winterP > 0.35 ? 0.20 : 0.14);
        const mt = paused ? 0 : animTimeSec * 4.5;
        for (let y = HORIZON_Y - 7; y < HORIZON_Y; y++) {
          const rowFade = 1 - Math.abs(y - (HORIZON_Y - 3)) / 5;
          for (let x = 0; x < VIRTUAL_W; x++) {
            const i = y * VIRTUAL_W + x;
            if (layers[i] === L_CABIN_WALL || layers[i] === L_CABIN_WIN || layers[i] === L_PIER || layers[i] === L_LANTERN) continue;
            const w = Math.sin((x + mt) * 0.035) * Math.cos((x - mt * 0.6) * 0.017 + y * 0.4);
            if (w > 0.15 && (w * rowFade + bayerAt(x, y) * 0.35 > 0.38)) {
              blendPixelRGB(x, y, hazeRGB, mistAlpha * rowFade);
            }
          }
        }
      }

      // ---------- PASS 3: MIRROR LAKE WATER REFLECTIONS + @ASYNKIMO ICE ----------
      const waterTint = isNight
        ? packRGB(12, 24, 48)
        : (isDusk ? packRGB(46, 36, 62) : (targetSeason === "winter" ? packRGB(34, 58, 86) : packRGB(24, 64, 92)));
      const iceStage = winterP * 0.58;
      const iceMultR = lerp(1, multR + 0.16, 0.85);
      const iceMultG = lerp(1, multG + 0.16, 0.85);
      const iceMultB = lerp(1, multB + 0.16, 0.85);
      const tShimmer = paused ? 0 : animTimeSec * 2.1;
      const tSpec = paused ? 0 : animTimeSec * 3.1;
      const tPierTick = Math.floor(animTimeSec * 5);
      const tWinWave = animTimeSec * 2.6;
      const pierGlowRGB = packRGB(255, 198, 92);
      const winGlowRGB = packRGB(255, 186, 82);
      const shimmerMix = isNight ? 0.20 : 0.26;
      const winMinX = world.cabinWinX - 16;
      const winMaxX = world.cabinWinX + 16;

      for (let y = HORIZON_Y; y < VIRTUAL_H; y++) {
        const dy = y - HORIZON_Y;
        const depthT = dy / (VIRTUAL_H - HORIZON_Y);
        const srcY = clamp(Math.floor(HORIZON_Y - 1 - dy * 0.92), 0, HORIZON_Y - 1);
        const rippleAmp = 0.75 + depthT * 2.5;
        const rippleShift = paused
          ? Math.round(Math.sin(dy * 0.55) * 0.9)
          : Math.round(
              Math.sin(dy * 0.44 + animTimeSec * 2.4) * rippleAmp +
              Math.cos(dy * 0.92 - animTimeSec * 1.6) * 0.75
            );
        const rowOff = y * VIRTUAL_W;
        const srcRowOff = srcY * VIRTUAL_W;
        const tintMix = 0.28 + depthT * 0.34;
        const evenY = (y & 1) === 0;
        const evenDy = (dy & 1) === 0;
        const shimmerRowPhase = dy * 0.8 + tShimmer;
        const celRefX = celX + rippleShift * 1.4;
        const specWidth = 4 + depthT * 14;
        const specRowPhase = dy * 0.65 - tSpec;
        const pierRowActive = cabinWinGlow && dy > 18 && dy < 78 && ((dy + tPierTick) % 3 !== 0);
        const pierRefX = liveLanternX + rippleShift;
        const pierRowFactor = pierRowActive ? (1 - (dy - 18) / 60) : 0;
        const winRowActive = cabinWinGlow && evenDy && dy > 32 && dy < 84;
        const winRowFactor = winRowActive ? (1 - (dy - 32) / 52) * 0.45 : 0;
        const winRowPhase = dy * 0.6 + tWinWave;

        for (let x = 0; x < VIRTUAL_W; x++) {
          const i = rowOff + x;
          if (layers[i] !== L_LAKE) continue;

          const frozen = iceStage > 0 && computeIceFrozen(shoreD[i], wNoise[i], iceStage);
          if (frozen) {
            const sd = shoreD[i];
            const isShoreEdge = sd < 0.08;
            const isIceRim = (sd + wNoise[i]) > iceStage - 0.055;
            const diagGlint = (((x + y) % 11) === 0) && (Math.sin(x * 0.045 - y * 0.06) + Math.cos(x * 0.025 + y * 0.04) > 1.45);
            let iceCol;
            if (isIceRim || diagGlint) iceCol = ICE_PALETTE[3];
            else if (isShoreEdge) iceCol = ICE_PALETTE[2];
            else iceCol = (sd + bayerAt(x, y) * 0.14 < 0.28) ? ICE_PALETTE[2] : ICE_PALETTE[1];

            rgbBuf[i] = packRGB(
              Math.round(((iceCol >> 16) & 255) * iceMultR),
              Math.round(((iceCol >> 8) & 255) * iceMultG),
              Math.round((iceCol & 255) * iceMultB)
            );
          } else {
            const rx = clamp(x + rippleShift, 0, VIRTUAL_W - 1);
            const reflected = rgbBuf[srcRowOff + rx];
            let wCol = mixRGB(reflected, waterTint, tintMix);

            if (evenY && Math.sin(x * 0.11 + shimmerRowPhase) > 0.91) {
              wCol = mixRGB(wCol, celCoreCol, shimmerMix);
            }

            if (evenDy) {
              const distCelX = Math.abs(x - celRefX);
              if (distCelX < specWidth) {
                const sWave = Math.sin(specRowPhase + x * 0.22);
                if (sWave > 0.25 + (distCelX / specWidth) * 0.55) {
                  wCol = mixRGB(wCol, celCoreCol, 0.72 * (1 - distCelX / specWidth));
                }
              }
            }

            if (pierRowActive) {
              const distPier = Math.abs(x - pierRefX);
              if (distPier < 3.5) {
                const lf = pierRowFactor * (1 - distPier / 3.8);
                wCol = mixRGB(wCol, pierGlowRGB, clamp(lf * 0.85, 0, 0.85));
              }
            }

            if (winRowActive && x >= winMinX && x <= winMaxX) {
              if (Math.sin(x * 0.35 + winRowPhase) > -0.1) {
                wCol = mixRGB(wCol, winGlowRGB, winRowFactor);
              }
            }

            rgbBuf[i] = wCol;
          }
        }
      }

      // ---------- PASS 3B: SHORELINE FOAM, LAKE RIPPLE RINGS & BOBBING MOORED ROWBOAT ----------
      const foamRGB = isNight ? packRGB(76, 108, 152) : (isDusk ? packRGB(214, 154, 134) : packRGB(216, 240, 248));

      // Gentle shoreline lap foam + pier piling ripples when unfrozen
      if (winterP < 0.75) {
        for (let k = 0; k < world.shoreEdgePixels.length; k++) {
          const se = world.shoreEdgePixels[k];
          const si = se.y * VIRTUAL_W + se.x;
          if (layers[si] !== L_LAKE) continue;
          if (iceStage > 0 && computeIceFrozen(shoreD[si], wNoise[si], iceStage)) continue;
          const wave = Math.sin((paused ? 0 : animTimeSec * 2.1) + se.x * 0.24);
          if (wave > 0.35) blendPixelRGB(se.x, se.y, foamRGB, (wave - 0.35) * 0.55);
        }
        for (let p = 0; p < world.pilings.length; p++) {
          const px0 = world.pilings[p];
          const wy = 194;
          const lap = Math.round(1.5 + Math.sin((paused ? 0 : animTimeSec * 2.2) + p * 1.4) * 1.2);
          for (let dx = -lap - 1; dx <= lap + 1; dx++) {
            const xx = px0 + dx;
            if (xx >= 0 && xx < VIRTUAL_W && layers[wy * VIRTUAL_W + xx] === L_LAKE) {
              if (!(iceStage > 0 && computeIceFrozen(shoreD[wy * VIRTUAL_W + xx], wNoise[wy * VIRTUAL_W + xx], iceStage))) {
                blendPixelRGB(xx, wy, foamRGB, 0.36 * (1 - Math.abs(dx) / (lap + 2)));
              }
            }
          }
        }
        // Subtle expanding concentric lake water rings (tranquil fish / breeze dimples)
        if (!paused) {
          for (let r = 0; r < 2; r++) {
            const u = dfCyc(animTimeSec, 4.4 + r * 1.3, r * 0.48);
            const id = Math.floor(animTimeSec / (4.4 + r * 1.3) + r * 0.48);
            const rx0 = 152 + hash01(r, id, 701) * 96;
            const ry0 = 204 + hash01(r, id, 709) * 38;
            const rad = 2 + u * 9;
            const alpha = (1 - u) * (isNight ? 0.26 : 0.36);
            for (let q = 0; q < 24; q++) {
              const ang = (q / 24) * Math.PI * 2;
              const rx = Math.round(rx0 + Math.cos(ang) * rad);
              const ry = Math.round(ry0 + Math.sin(ang) * rad * 0.32);
              if (rx >= 0 && rx < VIRTUAL_W && ry >= HORIZON_Y && ry < VIRTUAL_H) {
                const ri = ry * VIRTUAL_W + rx;
                if (layers[ri] === L_LAKE && !(iceStage > 0 && computeIceFrozen(shoreD[ri], wNoise[ri], iceStage))) {
                  blendPixelRGB(rx, ry, foamRGB, alpha);
                }
              }
            }
          }
        }
      }

      // Bobbing Moored Wooden Rowboat beside the Wooden Pier (x: 162..183, y: ~183)
      const boatX = 162;
      const boatBob = (paused || winterP > 0.55) ? 0 : Math.round(Math.sin(animTimeSec * 1.55) * 1.0);
      const boatY = 183 + boatBob;
      const boatPal = {
        O: packRGB(Math.round(30 * multR), Math.round(22 * multG), Math.round(24 * multB)),
        w: winterP > 0.6
          ? packRGB(Math.round(226 * multR), Math.round(238 * multG), Math.round(252 * multB))
          : packRGB(Math.round(156 * multR), Math.round(112 * multG), Math.round(76 * multB)),
        B: packRGB(Math.round(118 * multR), Math.round(80 * multG), Math.round(52 * multB)),
        d: packRGB(Math.round(92 * multR), Math.round(60 * multG), Math.round(40 * multB)),
        k: packRGB(Math.round(62 * multR), Math.round(42 * multG), Math.round(30 * multB))
      };

      // Water reflection of the rowboat (when unfrozen)
      if (winterP < 0.62) {
        for (let ry = 0; ry < 5; ry++) {
          const srcRow = ROWBOAT_ART[ROWBOAT_ART.length - 1 - ry];
          const wy = boatY + ROWBOAT_ART.length + ry;
          const rShift = paused ? 0 : Math.round(Math.sin(animTimeSec * 2.4 + ry * 0.9));
          for (let rx = 0; rx < srcRow.length; rx++) {
            const ch = srcRow[rx];
            if (ch === ".") continue;
            const wx = boatX + rx + rShift;
            if (wx >= 0 && wx < VIRTUAL_W && wy >= HORIZON_Y && wy < VIRTUAL_H && layers[wy * VIRTUAL_W + wx] === L_LAKE) {
              blendPixelRGB(wx, wy, boatPal[ch], 0.30 * (1 - ry / 6));
            }
          }
        }
        // Crisp waterline ripple foam around hull
        for (let rx = 3; rx <= 18; rx++) {
          const wave = Math.sin((paused ? 0 : animTimeSec * 2.6) + rx * 0.55);
          if (wave > 0.1) blendPixelRGB(boatX + rx, boatY + 7, foamRGB, 0.40 * wave);
        }
      }

      // Draw rowboat hull
      for (let ry = 0; ry < ROWBOAT_ART.length; ry++) {
        const row = ROWBOAT_ART[ry];
        for (let rx = 0; rx < row.length; rx++) {
          const ch = row[rx];
          if (ch === ".") continue;
          setPixelRGB(boatX + rx, boatY + ry, boatPal[ch]);
        }
      }

      // Curving mooring rope tying boat bow (181, boatY+3) to pier piling (193, 180)
      const ropeCol = packRGB(Math.round(138 * multR), Math.round(112 * multG), Math.round(82 * multB));
      for (let s = 0; s <= 12; s++) {
        const u = s / 12;
        const rx = Math.round(lerp(boatX + 19, 193, u));
        const sag = Math.sin(u * Math.PI) * (2.5 - boatBob * 0.5);
        const ry = Math.round(lerp(boatY + 3, 180, u) + sag);
        blendPixelRGB(rx, ry, ropeCol, 0.85);
      }

      // ---------- PASS 4: HABIT FLOWERS, LANTERNS, CAMPFIRE, SMOKE & SWAYING FG GRASS ----------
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
          addPointLight(world, ln.x, ln.y - 6, 18, packRGB(255, 174, 68), isNight ? 0.55 : 0.32, true);
        }
      }

      if (cabinWinGlow) {
        const lampBoost = isNight ? 1.0 : (isDusk ? 0.78 : 0.45);
        addPointLight(world, world.cabinWinX, 153, 46, packRGB(255, 176, 72), 0.60 * lampBoost, true);
        addPointLight(world, world.cabinDoorX, 156, 26, packRGB(255, 172, 68), 0.44 * lampBoost, true);
        addPointLight(world, liveLanternX, liveLanternY, 34, packRGB(255, 184, 78), 0.70 * lampBoost, true);
      }

      // Campfire Flames + Flickering Light + Sparks
      const fireOn = state.focusActive || isNight || isDusk;
      if (fireOn) {
        const flicker = paused ? 0 : Math.sin(animTimeSec * 12.5) * 0.12 + Math.cos(animTimeSec * 19.3) * 0.06;
        const fireScale = state.focusActive ? 1.25 : 0.85;
        const fCx = world.fireCx;
        const fCy = world.fireCy;
        const flameH = Math.round((state.focusActive ? 7 : 5) + (paused ? 0 : Math.sin(animTimeSec * 10) * 1.3));

        for (let dy = 0; dy < flameH; dy++) {
          const w = Math.max(0, Math.round((1 - dy / flameH) * (state.focusActive ? 3.2 : 2.2)));
          const sway = paused ? 0 : Math.round(Math.sin(animTimeSec * 9 + dy * 0.8) * 0.8);
          for (let dx = -w; dx <= w; dx++) {
            let fCol = packRGB(244, 102, 34);
            if (dy < 2 && Math.abs(dx) <= 1) fCol = packRGB(255, 246, 178);
            else if (dy < flameH * 0.55) fCol = packRGB(255, 186, 56);
            setPixelRGB(fCx + dx + sway, fCy - dy, fCol);
          }
        }
        addPointLight(
          world,
          fCx, fCy - 2,
          Math.round(38 * fireScale),
          packRGB(255, 134, 46),
          clamp((0.62 + flicker) * fireScale * (isNight ? 1.0 : 0.72), 0.25, 0.92),
          true
        );

        const sparkCount = state.focusActive ? particles.sparks.length : 8;
        for (let s = 0; s < sparkCount; s++) {
          const sp = particles.sparks[s];
          if (!paused) {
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

      // Cozy Chimney Smoke Puffs (always gently drifting so cabin always feels inhabited!)
      const smRich = state.focusActive || targetSeason === "winter" || isNight || isDusk;
      const smCount = state.focusActive ? particles.smoke.length : (smRich ? 13 : 8);
      for (let s = 0; s < smCount; s++) {
        const sm = particles.smoke[s];
        if (!paused) {
          sm.age += dtSec;
          if (sm.age >= sm.maxAge) sm.age = 0;
        }
        const t = sm.age / sm.maxAge;
        const sx = Math.round(world.chimneyX + sm.drift * t + Math.sin(t * 5 + s) * 3.5);
        const sy = Math.round(world.chimneyY - t * (smRich ? 36 : 26));
        const r = t < 0.35 ? 1 : (t < 0.75 ? 2 : 3);
        const alpha = (1 - t) * (isNight ? 0.38 : (smRich ? 0.48 : 0.32));
        const smCol = isNight ? packRGB(122, 146, 182) : packRGB(232, 238, 246);
        for (let py = -r; py <= r; py++) {
          for (let px = -r; px <= r; px++) {
            if (px * px + py * py <= r * r && (alpha + bayerAt(sx + px, sy + py) * 0.25 > 0.18)) {
              blendPixelRGB(sx + px, sy + py, smCol, alpha);
            }
          }
        }
      }

      // Animated Swaying Foreground Grass Blades on bottom mounds
      const fgBladeCol = targetSeason === "winter"
        ? packRGB(Math.round(52 * multR), Math.round(72 * multG), Math.round(104 * multB))
        : packRGB(Math.round(16 * multR), Math.round(28 * multG), Math.round(42 * multB));
      for (let k = 0; k < world.fgGrassBlades.length; k++) {
        const bl = world.fgGrassBlades[k];
        const sway = paused ? 0 : Math.sin(animTimeSec * 1.7 + bl.phase) * 1.4;
        for (let g = 0; g < bl.h; g++) {
          const frac = g / bl.h;
          const gy = bl.baseY - g;
          const gx = bl.x + Math.round(bl.dir * (g * g) * 0.06 + sway * frac * frac);
          setPixelRGB(gx, gy, fgBladeCol);
        }
      }

      // ---------- PASS 5: SEASONAL WEATHER PARTICLES ----------
      if (targetSeason === "winter" || (fromSeason === "winter" && seasonProgress < 0.5)) {
        const flakeCols = [packRGB(184, 206, 236), packRGB(228, 240, 255), packRGB(250, 253, 255)];
        for (let k = 0; k < particles.snow.length; k++) {
          const f = particles.snow[k];
          if (!paused) {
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
            setPixelRGB(ix, iy, fc); setPixelRGB(ix + 1, iy, fc);
            setPixelRGB(ix, iy + 1, fc); setPixelRGB(ix + 1, iy + 1, fc);
          } else {
            setPixelRGB(ix, iy, fc);
          }
        }
      } else if (targetSeason === "spring") {
        const petalCols = [packRGB(252, 228, 236), packRGB(244, 167, 185), packRGB(227, 123, 153)];
        for (let k = 0; k < particles.petals.length; k++) {
          const p = particles.petals[k];
          if (!paused) {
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
          if (!paused) {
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
        for (let k = 0; k < particles.fireflies.length; k++) {
          const ff = particles.fireflies[k];
          const ft = paused ? 0 : animTimeSec;
          const fx = ff.baseX + Math.sin(ft * ff.speed + ff.phase) * ff.rx;
          const fy = ff.baseY + Math.cos(ft * ff.speed * 0.8 + ff.phase) * ff.ry;
          const pulse = 0.35 + 0.65 * Math.max(0, Math.sin(ft * 2.6 + ff.phase));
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

      for (let i = 0; i < PIXEL_COUNT; i++) {
        const rgb = rgbBuf[i];
        buf32[i] = (0xFF000000 | ((rgb & 255) << 16) | (rgb & 0x00FF00) | ((rgb >> 16) & 255)) >>> 0;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    function isPageHidden() {
      return typeof document !== "undefined" && document.hidden === true;
    }

    function renderFrame(nowMs, dtSec) {
      if (destroyed) return;
      if (state.scene !== "lakeside" && DF_SCENES[state.scene]) {
        if (!ctx || !imgData || !buf32) return;
        const tSec = state.animate ? animTimeSec : 0;
        renderDeferredInto(state.scene, resolveDeferredDark(), tSec, state.focusActive, buf32);
        ctx.putImageData(imgData, 0, 0);
        return;
      }
      renderLakesideFrame(nowMs, dtSec);
    }

    function loop(nowMs) {
      if (destroyed || !state.animate || isPageHidden()) {
        rafId = null;
        return;
      }
      if (lastFrameMs === 0) lastFrameMs = nowMs;
      const elapsed = nowMs - lastFrameMs;
      if (elapsed >= FRAME_INTERVAL_MS || animTimeSec === 0) {
        const dtSec = Math.min(0.1, Math.max(0.016, elapsed / 1000));
        lastFrameMs = nowMs;
        animTimeSec = (animTimeSec + dtSec) % 3600;
        renderFrame(nowMs, dtSec);
      }
      if (typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(loop);
      }
    }

    function handleVisibilityChange() {
      if (destroyed) return;
      if (isPageHidden()) {
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        rafId = null;
      } else if (state.animate && rafId === null && typeof requestAnimationFrame === "function") {
        lastFrameMs = 0;
        rafId = requestAnimationFrame(loop);
      }
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    function startLoop() {
      if (destroyed) return;
      const now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
      renderFrame(now, 0.034);
      if (state.animate && !isPageHidden() && typeof requestAnimationFrame === "function") {
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        rafId = requestAnimationFrame(loop);
      }
    }

    function setState(patch) {
      if (destroyed || !patch || typeof patch !== "object") return;
      let visualChanged = false;
      if (typeof patch.scene === "string") {
        const nextScene = normalizeSceneId(patch.scene);
        if (nextScene !== state.scene) {
          state.scene = nextScene;
          visualChanged = true;
        }
      }
      if (typeof patch.animate === "boolean" && patch.animate !== state.animate) {
        state.animate = patch.animate;
        visualChanged = true;
        if (!state.animate && rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
          rafId = null;
        } else if (state.animate && !isPageHidden() && rafId === null && typeof requestAnimationFrame === "function") {
          lastFrameMs = 0;
          rafId = requestAnimationFrame(loop);
        }
      }
      if (typeof patch.month === "number" && Number.isFinite(patch.month)) state.month = patch.month;
      if (typeof patch.seasonMode === "string") state.seasonMode = patch.seasonMode;
      if (typeof patch.timeMode === "string" && patch.timeMode !== state.timeMode) {
        state.timeMode = patch.timeMode;
        visualChanged = true;
      }
      if ((patch.theme === "light" || patch.theme === "dark") && patch.theme !== state.theme) {
        state.theme = patch.theme;
        visualChanged = true;
      }
      if (typeof patch.hourFloat === "number" && Number.isFinite(patch.hourFloat)) state.hourFloat = patch.hourFloat;
      if (typeof patch.habitDoneCount === "number" && Number.isFinite(patch.habitDoneCount)) {
        const nextDone = Math.max(0, Math.floor(patch.habitDoneCount));
        if (nextDone !== state.habitDoneCount) {
          state.habitDoneCount = nextDone;
          visualChanged = true;
        }
      }
      if (typeof patch.habitTotalCount === "number" && Number.isFinite(patch.habitTotalCount)) {
        state.habitTotalCount = Math.max(0, Math.floor(patch.habitTotalCount));
      }
      if (typeof patch.focusActive === "boolean" && patch.focusActive !== state.focusActive) {
        state.focusActive = patch.focusActive;
        visualChanged = true;
      }

      const nextSeason = getSeasonForMonth(state.month, state.seasonMode);
      if (nextSeason !== targetSeason) {
        visualChanged = true;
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

      if (visualChanged || isReducedMotion() || rafId === null) {
        const now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
        renderFrame(now, 0.034);
      }
    }

    function getState() {
      return {
        scene: state.scene,
        animate: state.animate,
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
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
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
    VALID_SCENES: VALID_SCENES.slice(),
    SCENES: SCENES.map(function (s) { return Object.assign({}, s); }),
    normalizeSceneId: normalizeSceneId,
    getSeasonForMonth: getSeasonForMonth,
    getDayPhase: getDayPhase,
    computePixelActive: computePixelActive,
    computeIceFrozen: computeIceFrozen,
    mount: mount
  };
})();
