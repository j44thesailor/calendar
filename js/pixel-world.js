(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const VIRTUAL_W = 208;
  const VIRTUAL_H = 104;
  const PIXEL_COUNT = VIRTUAL_W * VIRTUAL_H;
  const TRANSITION_MS = 1400;

  // Layer IDs
  const L_SKY = 0;
  const L_HORIZON = 1;
  const L_MEADOW = 2;
  const L_TRAIL = 3;
  const L_POND = 4;
  const L_ROCK = 5;
  const L_TRUNK = 6;
  const L_BIRCH = 7;
  const L_OAK = 8;
  const L_PINE = 9;
  const L_BUSH = 10;
  const L_REED = 11;
  const L_CABIN_WALL = 12;
  const L_CABIN_ROOF = 13;
  const L_CABIN_CHIMNEY = 14;
  const L_CABIN_WINDOW = 15;
  const L_FIRE_STONE = 16;
  const L_FIRE_WOOD = 17;
  const L_LANTERN_POST = 18;
  const L_LANTERN_BULB = 19;

  // Deterministic integer spatial hash -> [0, 1)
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
    return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
  }

  function mixRGB(c1, c2, t) {
    const r = Math.round(((c1 >> 16) & 255) + (((c2 >> 16) & 255) - ((c1 >> 16) & 255)) * t);
    const g = Math.round(((c1 >> 8) & 255) + (((c2 >> 8) & 255) - ((c1 >> 8) & 255)) * t);
    const b = Math.round((c1 & 255) + ((c2 & 255) - (c1 & 255)) * t);
    return packRGB(r, g, b);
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
        windowsLit: h < 6.2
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
        nightFactor: clamp(lerp(0.08, 0.68, t), 0, 1),
        windowsLit: h >= 17.4
      };
    }
    // night: 19.5..24 or 0..5
    let nf = 0.78;
    if (h >= 19.5 && h < 21) {
      nf = lerp(0.68, 0.82, (h - 19.5) / 1.5);
    } else if (h >= 3.5 && h < 5) {
      nf = lerp(0.82, 0.55, (h - 3.5) / 1.5);
    } else {
      nf = 0.82;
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

  // --- Palettes ---

  const PALETTE = {
    skySpring: [packRGB(134, 196, 232), packRGB(172, 220, 242), packRGB(205, 235, 245)],
    skySummer: [packRGB(92, 168, 228), packRGB(136, 198, 238), packRGB(178, 222, 246)],
    skyAutumn: [packRGB(122, 166, 204), packRGB(176, 188, 202), packRGB(218, 196, 174)],
    skyWinter: [packRGB(82, 108, 148), packRGB(118, 146, 184), packRGB(156, 182, 214)],
    skyNight: [packRGB(11, 17, 34), packRGB(18, 28, 52), packRGB(28, 40, 72)],

    horizonSpring: [packRGB(54, 98, 76), packRGB(74, 124, 92)],
    horizonSummer: [packRGB(38, 84, 62), packRGB(54, 106, 74)],
    horizonAutumn: [packRGB(82, 76, 56), packRGB(122, 88, 56)],
    horizonWinter: [packRGB(56, 74, 102), packRGB(84, 106, 138)],

    meadowSpring: [packRGB(64, 132, 68), packRGB(86, 162, 82), packRGB(116, 188, 96)],
    meadowSummer: [packRGB(46, 110, 56), packRGB(66, 136, 68), packRGB(92, 164, 82)],
    meadowAutumn: [packRGB(84, 106, 56), packRGB(128, 122, 58), packRGB(166, 132, 64)],
    meadowWinter: [packRGB(122, 146, 184), packRGB(159, 180, 217), packRGB(244, 248, 255)], // #9FB4D9 / #F4F8FF

    trailSpring: [packRGB(126, 98, 72), packRGB(156, 126, 94), packRGB(178, 148, 114)],
    trailSummer: [packRGB(132, 102, 74), packRGB(164, 130, 96), packRGB(188, 156, 118)],
    trailAutumn: [packRGB(118, 88, 66), packRGB(146, 112, 82), packRGB(168, 134, 96)],
    trailWinter: [packRGB(110, 102, 116), packRGB(159, 180, 217), packRGB(234, 242, 252)],

    pondSpring: [packRGB(46, 106, 132), packRGB(64, 134, 162), packRGB(92, 164, 188)],
    pondSummer: [packRGB(38, 96, 134), packRGB(56, 128, 168), packRGB(84, 162, 196)],
    pondAutumn: [packRGB(48, 88, 112), packRGB(68, 112, 134), packRGB(94, 136, 152)],
    pondWinterOpen: [packRGB(64, 106, 140), packRGB(90, 133, 168), packRGB(114, 156, 188)], // #5A85A8
    pondIce: [packRGB(158, 196, 220), packRGB(184, 215, 232), packRGB(217, 238, 247)], // #B8D7E8 / #D9EEF7

    oakSpring: [packRGB(42, 92, 54), packRGB(66, 134, 72), packRGB(104, 174, 92), packRGB(246, 182, 204)],
    oakSummer: [packRGB(28, 74, 48), packRGB(46, 106, 62), packRGB(74, 144, 78), packRGB(112, 176, 94)],
    oakAutumn: [packRGB(92, 46, 38), packRGB(201, 74, 56), packRGB(224, 144, 60), packRGB(240, 194, 84)], // #C94A38 #E0903C #F0C254
    oakWinter: [packRGB(36, 54, 74), packRGB(64, 88, 114), packRGB(159, 180, 217), packRGB(244, 248, 255)],

    pineSpring: [packRGB(28, 68, 52), packRGB(44, 96, 68), packRGB(68, 128, 86)],
    pineSummer: [packRGB(22, 58, 46), packRGB(36, 86, 60), packRGB(56, 116, 76)],
    pineAutumn: [packRGB(28, 62, 48), packRGB(44, 88, 62), packRGB(72, 114, 74)],
    pineWinter: [packRGB(28, 46, 64), packRGB(52, 74, 98), packRGB(159, 180, 217), packRGB(244, 248, 255)]
  };

  // --- Static Geometry & Precomputation ---

  function buildStaticWorld() {
    const layer = new Uint8Array(PIXEL_COUNT);
    const springCol = new Uint32Array(PIXEL_COUNT);
    const summerCol = new Uint32Array(PIXEL_COUNT);
    const autumnCol = new Uint32Array(PIXEL_COUNT);
    const winterCol = new Uint32Array(PIXEL_COUNT);
    const stageThreshold = new Float32Array(PIXEL_COUNT);
    const shoreDist = new Float32Array(PIXEL_COUNT);
    const noise = new Float32Array(PIXEL_COUNT);
    const clusterShade = new Uint8Array(PIXEL_COUNT); // 0=deep shadow, 1=mid, 2=highlight, 3=blossom/tip

    // Track pond mask for exact shoreDistance BFS
    const pondMask = new Uint8Array(PIXEL_COUNT);
    const shadowMask = new Uint8Array(PIXEL_COUNT);

    function idxOf(x, y) {
      return y * VIRTUAL_W + x;
    }

    function setPx(x, y, lyr, cSp, cSu, cAu, cWi, thr, shade) {
      if (x < 0 || x >= VIRTUAL_W || y < 0 || y >= VIRTUAL_H) return;
      const i = y * VIRTUAL_W + x;
      layer[i] = lyr;
      springCol[i] = cSp;
      summerCol[i] = cSu;
      autumnCol[i] = cAu;
      winterCol[i] = cWi;
      stageThreshold[i] = clamp(thr, 0.02, 0.98);
      if (shade !== undefined) clusterShade[i] = shade;
    }

    // 1. Sky + Distant Horizon + Meadow base
    for (let y = 0; y < VIRTUAL_H; y++) {
      // Wavy horizon treeline height
      for (let x = 0; x < VIRTUAL_W; x++) {
        const i = idxOf(x, y);
        const hNoise = hash01(x, y, 7);
        noise[i] = (hNoise - 0.5) * 0.24;

        const ridge =
          15 +
          Math.sin(x * 0.06) * 2.2 +
          Math.cos(x * 0.17) * 1.6 +
          Math.sin(x * 0.41) * 1.1;

        if (y < Math.floor(ridge)) {
          // Sky band with soft pixel clouds
          const band = y < 6 ? 0 : (y < 12 ? 1 : 2);
          const cloudWave = Math.sin(x * 0.08 + y * 0.4) + Math.cos(x * 0.035 - y * 0.2);
          const isCloud = y >= 3 && y <= 11 && cloudWave > 1.35 && hNoise > 0.25;
          layer[i] = L_SKY;
          springCol[i] = isCloud ? packRGB(236, 245, 252) : PALETTE.skySpring[band];
          summerCol[i] = isCloud ? packRGB(240, 248, 255) : PALETTE.skySummer[band];
          autumnCol[i] = isCloud ? packRGB(238, 224, 212) : PALETTE.skyAutumn[band];
          winterCol[i] = isCloud ? packRGB(210, 224, 242) : PALETTE.skyWinter[band];
          stageThreshold[i] = 0.2 + hNoise * 0.6;
        } else if (y < Math.floor(ridge + 6)) {
          // Distant woodland horizon
          const topEdge = y - Math.floor(ridge) < 2;
          const shade = topEdge ? 1 : 0;
          setPx(
            x, y, L_HORIZON,
            PALETTE.horizonSpring[shade],
            PALETTE.horizonSummer[shade],
            PALETTE.horizonAutumn[shade],
            PALETTE.horizonWinter[shade],
            topEdge ? 0.22 + hNoise * 0.3 : 0.55 + hNoise * 0.35,
            shade
          );
        } else {
          // Meadow terrain with organic grass patches
          const patch = Math.sin(x * 0.09 + y * 0.14) + Math.cos(x * 0.05 - y * 0.11);
          let gIdx = 1;
          if (patch < -0.55 || (hNoise < 0.14 && patch < 0.2)) gIdx = 0;
          else if (patch > 0.62 || (hNoise > 0.86 && patch > -0.2)) gIdx = 2;
          const thr = clamp(0.18 + (1 - (patch + 2) / 4) * 0.42 + hNoise * 0.3, 0.04, 0.96);
          setPx(
            x, y, L_MEADOW,
            PALETTE.meadowSpring[gIdx],
            PALETTE.meadowSummer[gIdx],
            PALETTE.meadowAutumn[gIdx],
            PALETTE.meadowWinter[gIdx],
            thr,
            gIdx
          );
        }
      }
    }

    // 2. Curved Dirt Trail on Right Bank
    for (let y = 24; y < VIRTUAL_H; y++) {
      // Trail centerline curves gracefully around pond right edge
      const t = (y - 24) / (VIRTUAL_H - 24);
      const centerX =
        156 -
        Math.sin(t * Math.PI * 1.05) * 18 +
        (t > 0.65 ? (t - 0.65) * 58 : 0);
      const halfW = 3.2 + Math.sin(t * Math.PI) * 1.6;
      for (let x = Math.floor(centerX - halfW - 2); x <= Math.ceil(centerX + halfW + 2); x++) {
        if (x < 0 || x >= VIRTUAL_W) continue;
        const dist = Math.abs(x - centerX) + (hash01(x, y, 19) - 0.5) * 1.1;
        if (dist <= halfW) {
          const edge = dist > halfW - 1.1;
          const h = hash01(x, y, 23);
          const sIdx = edge ? 0 : (h > 0.72 ? 2 : 1);
          const wiIdx = edge ? 2 : (h > 0.65 ? 1 : 0);
          setPx(
            x, y, L_TRAIL,
            PALETTE.trailSpring[sIdx],
            PALETTE.trailSummer[sIdx],
            PALETTE.trailAutumn[sIdx],
            PALETTE.trailWinter[wiIdx],
            edge ? 0.25 + h * 0.3 : 0.52 + h * 0.4,
            sIdx
          );
        }
      }
    }

    // 3. Central Woodland Pond (organic scalloped oval)
    const pondCx = 91;
    const pondCy = 59;
    const pondRx = 38;
    const pondRy = 16.5;

    for (let y = 39; y <= 79; y++) {
      for (let x = 49; x <= 135; x++) {
        const dx = (x - pondCx) / pondRx;
        const dy = (y - pondCy) / pondRy;
        const angle = Math.atan2(dy, dx);
        const wobble =
          1 +
          0.08 * Math.sin(angle * 3 + 0.6) +
          0.05 * Math.cos(angle * 5 - 1.1) +
          0.03 * Math.sin(angle * 8 + 2.0);
        const rNorm = Math.sqrt(dx * dx + dy * dy) / wobble;
        if (rNorm <= 1.0) {
          const i = idxOf(x, y);
          pondMask[i] = 1;
          const h = hash01(x, y, 31);
          const deep = rNorm < 0.52 ? 0 : (rNorm < 0.82 ? 1 : 2);
          // Horizontal water ripple bands
          const ripple = ((y + Math.floor(x * 0.15)) % 4 === 0 && h > 0.55) ? 2 : deep;
          setPx(
            x, y, L_POND,
            PALETTE.pondSpring[ripple],
            PALETTE.pondSummer[ripple],
            PALETTE.pondAutumn[ripple],
            PALETTE.pondWinterOpen[ripple],
            0.5,
            ripple
          );
        } else if (rNorm <= 1.08) {
          // Dark mossy bank rim around pond
          const h = hash01(x, y, 37);
          setPx(
            x, y, L_MEADOW,
            packRGB(36, 76, 48),
            packRGB(28, 64, 42),
            packRGB(64, 72, 42),
            packRGB(132, 154, 190),
            0.35 + h * 0.4,
            0
          );
        }
      }
    }

    // Compute exact BFS distance from pond shoreline inward -> shoreDist [0..1]
    const bfsDist = new Int16Array(PIXEL_COUNT);
    bfsDist.fill(-1);
    const queue = [];
    for (let y = 39; y <= 79; y++) {
      for (let x = 49; x <= 135; x++) {
        const i = idxOf(x, y);
        if (!pondMask[i]) continue;
        const isEdge =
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
        if (nb >= 0 && nb < PIXEL_COUNT && pondMask[nb] && bfsDist[nb] === -1) {
          bfsDist[nb] = d + 1;
          queue.push(nb);
        }
      }
    }
    for (let i = 0; i < PIXEL_COUNT; i++) {
      if (pondMask[i]) {
        const norm = bfsDist[i] / maxDist;
        shoreDist[i] = clamp(norm, 0, 1);
        // Organic edge noise for computeIceFrozen(shoreDist, noise, winterProgress)
        const px = i % VIRTUAL_W;
        const py = (i / VIRTUAL_W) | 0;
        const wave = Math.sin(px * 0.28 + py * 0.31) * 0.06;
        noise[i] = (hash01(px, py, 43) - 0.5) * 0.16 + wave;
      }
    }

    // Helper: draw mossy rock
    function drawRock(cx, cy, rx, ry) {
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const dx = (x - cx) / rx;
          const dy = (y - cy) / ry;
          if (dx * dx + dy * dy <= 1.0) {
            const h = hash01(x, y, 53);
            const isTop = dy < -0.15;
            const isRim = dx * dx + dy * dy > 0.72 && dy > 0.2;
            const cSp = isRim ? packRGB(46, 56, 66) : (isTop ? packRGB(132, 146, 158) : packRGB(92, 106, 118));
            const cSu = isRim ? packRGB(44, 54, 62) : (isTop ? packRGB(128, 142, 154) : packRGB(88, 102, 114));
            const cAu = isRim ? packRGB(52, 54, 62) : (isTop ? packRGB(136, 142, 150) : packRGB(96, 102, 110));
            const cWi = isRim ? packRGB(52, 66, 86) : (isTop ? packRGB(244, 248, 255) : packRGB(159, 180, 217));
            const thr = isTop ? 0.15 + h * 0.28 : 0.62 + h * 0.3;
            setPx(x, y, L_ROCK, cSp, cSu, cAu, cWi, thr, isTop ? 2 : 1);
          }
        }
      }
    }

    // Shore rocks & half-submerged pond rock (signature @asynkimo detail)
    drawRock(104, 68, 4.2, 2.8);
    drawRock(121, 49, 4.5, 3.0);
    drawRock(57, 62, 3.6, 2.5);
    drawRock(73, 44, 3.2, 2.2);
    drawRock(132, 74, 3.5, 2.3);

    // 4. Cattail Reeds along pond banks
    function drawReedCluster(bx, by, count) {
      for (let r = 0; r < count; r++) {
        const rx = bx + r * 2 - Math.floor(count);
        const height = 5 + ((r * 3) % 4);
        for (let dy = 0; dy < height; dy++) {
          const py = by - dy;
          const sway = dy > height - 3 && (r % 2 === 0) ? 1 : 0;
          const isHead = dy >= height - 3 && dy < height - 1;
          if (isHead) {
            setPx(
              rx + sway, py, L_REED,
              packRGB(122, 78, 44), packRGB(116, 72, 40), packRGB(142, 86, 44), packRGB(128, 96, 74),
              0.4 + hash01(rx, py, 61) * 0.3, 1
            );
          } else {
            setPx(
              rx + sway, py, L_REED,
              packRGB(78, 134, 62), packRGB(64, 118, 52), packRGB(168, 138, 64), packRGB(126, 148, 168),
              0.3 + hash01(rx, py, 61) * 0.4, 1
            );
          }
        }
      }
    }

    drawReedCluster(57, 56, 3);
    drawReedCluster(63, 68, 3);
    drawReedCluster(125, 62, 3);
    drawReedCluster(114, 46, 2);

    // 5. Cozy Wooden Cabin on Upper-Right Bank (x: 136..168, y: 18..45)
    // Stone chimney (right side of roof)
    for (let y = 16; y <= 28; y++) {
      for (let x = 160; x <= 164; x++) {
        const h = hash01(x, y, 71);
        const isTop = y <= 17;
        const cStone = (x + y) % 2 === 0 ? packRGB(108, 114, 126) : packRGB(84, 90, 102);
        const cWi = isTop ? packRGB(244, 248, 255) : cStone;
        setPx(x, y, L_CABIN_CHIMNEY, cStone, cStone, cStone, cWi, isTop ? 0.14 : 0.78 + h * 0.15, isTop ? 2 : 1);
      }
    }

    // Cabin walls (timber logs)
    for (let y = 31; y <= 44; y++) {
      for (let x = 139; x <= 167; x++) {
        const isBorder = x === 139 || x === 167 || y === 44;
        const isLogSeam = y % 3 === 0;
        const cBase = isBorder
          ? packRGB(64, 42, 30)
          : (isLogSeam ? packRGB(96, 62, 42) : packRGB(134, 88, 58));
        const cWi = isBorder ? packRGB(52, 42, 44) : cBase;
        setPx(x, y, L_CABIN_WALL, cBase, cBase, cBase, cWi, 0.85, 1);
      }
    }

    // Cabin wooden door (x: 143..147, y: 36..44)
    for (let y = 36; y <= 44; y++) {
      for (let x = 143; x <= 147; x++) {
        const isFrame = x === 143 || x === 147 || y === 36;
        const cDoor = isFrame ? packRGB(56, 36, 26) : packRGB(92, 56, 36);
        setPx(x, y, L_CABIN_WALL, cDoor, cDoor, cDoor, cDoor, 0.9, 0);
      }
    }
    // Door knob
    setPx(146, 40, L_CABIN_WALL, packRGB(218, 182, 92), packRGB(218, 182, 92), packRGB(218, 182, 92), packRGB(218, 182, 92), 0.95, 2);

    // Cabin multi-pane window (x: 154..161, y: 34..39)
    for (let y = 34; y <= 39; y++) {
      for (let x = 154; x <= 161; x++) {
        const isFrame = x === 154 || x === 161 || y === 34 || y === 39 || x === 157 || x === 158 || y === 36;
        if (isFrame) {
          const cFrm = packRGB(56, 38, 28);
          setPx(x, y, L_CABIN_WALL, cFrm, cFrm, cFrm, cFrm, 0.92, 0);
        } else {
          // Daylight window glass (overridden at dusk/night with warm glow)
          setPx(
            x, y, L_CABIN_WINDOW,
            packRGB(122, 168, 198),
            packRGB(134, 184, 214),
            packRGB(138, 162, 184),
            packRGB(110, 146, 178),
            0.9, 2
          );
        }
      }
    }

    // Cabin gabled roof (y: 20..31)
    for (let y = 20; y <= 31; y++) {
      const span = y - 20;
      const leftX = Math.max(135, 152 - Math.round(span * 1.55));
      const rightX = Math.min(171, 154 + Math.round(span * 1.55));
      for (let x = leftX; x <= rightX; x++) {
        const relY = (y - 20) / 11;
        const h = hash01(x, y, 79);
        const isRidge = y <= 21;
        const isEave = y === 31 || x === leftX || x === rightX;
        const shingle = (x + y * 2) % 3 === 0;
        const cSp = isEave ? packRGB(58, 38, 32) : (shingle ? packRGB(114, 62, 48) : packRGB(138, 76, 58));
        const cSu = isEave ? packRGB(54, 36, 30) : (shingle ? packRGB(108, 58, 44) : packRGB(132, 72, 54));
        const cAu = isEave ? packRGB(58, 38, 30) : (shingle ? packRGB(122, 66, 46) : packRGB(148, 82, 56));
        const cWi = isEave ? packRGB(76, 86, 108) : (relY < 0.72 ? packRGB(244, 248, 255) : packRGB(159, 180, 217));
        const thr = isRidge ? 0.08 + h * 0.12 : clamp(relY * 0.62 + h * 0.28, 0.05, 0.92);
        setPx(x, y, L_CABIN_ROOF, cSp, cSu, cAu, cWi, thr, isRidge ? 2 : 1);
      }
    }

    // 6. Trees & Bushes (with @asynkimo layered clusters & upper-edge stageThreshold)
    function markGroundShadow(cx, cy, rx, ry) {
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          if (x < 0 || x >= VIRTUAL_W || y < 0 || y >= VIRTUAL_H) continue;
          const i = idxOf(x, y);
          if (layer[i] !== L_MEADOW && layer[i] !== L_TRAIL) continue;
          const dx = (x - cx) / rx;
          const dy = (y - cy) / ry;
          if (dx * dx + dy * dy <= 1.0) {
            shadowMask[i] = 1;
            stageThreshold[i] = clamp(stageThreshold[i] + 0.22, 0.05, 0.97);
            // Darken shadow slightly in all seasons
            springCol[i] = mixRGB(springCol[i], packRGB(22, 42, 34), 0.35);
            summerCol[i] = mixRGB(summerCol[i], packRGB(16, 36, 28), 0.38);
            autumnCol[i] = mixRGB(autumnCol[i], packRGB(34, 34, 28), 0.35);
            winterCol[i] = mixRGB(winterCol[i], packRGB(84, 104, 138), 0.35);
          }
        }
      }
    }

    function drawOakTrunk(cx, topY, baseY, halfW) {
      for (let y = topY; y <= baseY; y++) {
        const flare = y > baseY - 4 ? (baseY - y < 2 ? 1.5 : 0.8) : 0;
        const w = halfW + flare;
        const bend = Math.sin((y - topY) * 0.14) * 1.1;
        for (let x = Math.floor(cx + bend - w); x <= Math.ceil(cx + bend + w); x++) {
          const isLeft = x < cx + bend;
          const cBark = isLeft ? packRGB(88, 62, 44) : packRGB(52, 36, 28);
          const cWi = isLeft ? packRGB(112, 92, 82) : packRGB(44, 36, 40);
          setPx(x, y, L_TRUNK, cBark, cBark, cBark, cWi, 0.72 + hash01(x, y, 83) * 0.22, isLeft ? 1 : 0);
        }
      }
    }

    function drawBirchTrunk(cx, topY, baseY, halfW) {
      for (let y = topY; y <= baseY; y++) {
        const bend = Math.sin(y * 0.1) * 0.8;
        for (let x = Math.floor(cx + bend - halfW); x <= Math.ceil(cx + bend + halfW); x++) {
          const isStripe = ((y * 7 + x * 3) % 11 === 0) || (x === Math.ceil(cx + bend + halfW));
          const cSp = isStripe ? packRGB(48, 56, 68) : packRGB(224, 230, 236);
          const cSu = isStripe ? packRGB(46, 54, 66) : packRGB(228, 234, 240);
          const cAu = isStripe ? packRGB(52, 56, 66) : packRGB(222, 224, 228);
          const cWi = isStripe ? packRGB(46, 58, 76) : packRGB(232, 240, 250);
          setPx(x, y, L_BIRCH, cSp, cSu, cAu, cWi, 0.78, isStripe ? 0 : 2);
        }
      }
    }

    // Layered leafy cluster for Oak / Birch / Bushes
    function drawLeafCluster(blobs, layerType, styleSeed, isBirchCanopy) {
      for (let b = 0; b < blobs.length; b++) {
        const [cx, cy, rx, ry] = blobs[b];
        for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
          for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++) {
            if (x < 0 || x >= VIRTUAL_W || y < 0 || y >= VIRTUAL_H) continue;
            const dx = (x - cx) / rx;
            const dy = (y - cy) / ry;
            const h = hash01(x, y, styleSeed + b * 17);
            const rSq = dx * dx + dy * dy + (h - 0.5) * 0.24;
            if (rSq <= 1.0) {
              // relY: 0 at top of cluster, 1 at bottom
              const relY = clamp((dy + 1) * 0.5, 0, 1);
              let shade = 1;
              if (relY > 0.68 || rSq > 0.85 && dy > 0.1) shade = 0; // deep shadow base
              else if (relY < 0.34 && h > 0.28) shade = 2; // sunlit upper tip

              // Spring blossoms pop on upper/outer pixels
              const springIdx = (shade === 2 && h > 0.64) ? 3 : shade;
              // Autumn mixed amber / crimson / gold patches
              const patchVal = Math.sin(x * 0.22 + y * 0.19 + styleSeed);
              let auIdx = shade;
              if (shade === 0) auIdx = 0;
              else if (patchVal > 0.35) auIdx = 3; // gold #F0C254
              else if (patchVal < -0.25) auIdx = 1; // crimson #C94A38
              else auIdx = 2; // amber #E0903C

              // Winter: upper ledges get crisp snow #F4F8FF / #9FB4D9 while under-leaves stay dark evergreen/slate
              let wiIdx = shade === 0 ? 0 : (relY < 0.36 ? 3 : (relY < 0.58 ? 2 : 1));
              if (isBirchCanopy && relY > 0.52) wiIdx = 1;

              // Upper canopy & tips transform FIRST (low stageThreshold)
              const thr = clamp(relY * 0.64 + h * 0.32, 0.03, 0.96);

              const cSp = isBirchCanopy && springIdx === 3
                ? packRGB(154, 212, 118)
                : PALETTE.oakSpring[springIdx];
              const cSu = isBirchCanopy
                ? PALETTE.oakSummer[Math.min(3, shade + 1)]
                : PALETTE.oakSummer[shade];

              setPx(
                x, y, layerType,
                cSp,
                cSu,
                PALETTE.oakAutumn[auIdx],
                PALETTE.oakWinter[wiIdx],
                thr,
                shade
              );
            }
          }
        }
      }
    }

    function drawPineTree(cx, topY, height, maxHalfW, seed) {
      const tiers = 4;
      for (let t = 0; t < tiers; t++) {
        const tierTop = topY + Math.floor(t * (height * 0.2));
        const tierH = Math.floor(height * 0.36);
        const tierW = Math.floor(maxHalfW * (0.45 + t * 0.2));
        for (let dy = 0; dy <= tierH; dy++) {
          const y = tierTop + dy;
          if (y < 0 || y >= VIRTUAL_H) continue;
          const frac = dy / Math.max(1, tierH);
          const w = Math.max(1, Math.round(frac * tierW));
          for (let x = cx - w; x <= cx + w; x++) {
            if (x < 0 || x >= VIRTUAL_W) continue;
            const h = hash01(x, y, seed + t * 13);
            if (dy > tierH - 2 && h < 0.25) continue;
            const relY = dy / Math.max(1, tierH);
            const isLeftEdge = x < cx - w * 0.2;
            const shade = relY > 0.72 ? 0 : (isLeftEdge && relY < 0.45 ? 2 : 1);
            const wiIdx = relY < 0.34 ? 3 : (relY < 0.54 ? 2 : (shade === 0 ? 0 : 1));
            const thr = clamp(relY * 0.66 + h * 0.28, 0.04, 0.94);
            setPx(
              x, y, L_PINE,
              PALETTE.pineSpring[shade],
              PALETTE.pineSummer[shade],
              PALETTE.pineAutumn[shade],
              PALETTE.pineWinter[wiIdx],
              thr,
              shade
            );
          }
        }
      }
    }

    // Hero Left Deciduous Oak Tree (overhanging pond top-left like @asynkimo)
    markGroundShadow(36, 56, 22, 6);
    drawOakTrunk(36, 29, 56, 2.6);
    drawLeafCluster(
      [
        [24, 24, 15, 9],
        [45, 22, 16, 10],
        [35, 14, 15, 9],
        [15, 30, 12, 8],
        [52, 29, 12, 7]
      ],
      L_OAK, 101, false
    );

    // Far-left Pine Trees
    markGroundShadow(12, 74, 12, 4);
    drawPineTree(11, 34, 38, 12, 121);
    markGroundShadow(22, 95, 15, 5);
    drawOakTrunk(21, 76, 95, 1.8);
    drawLeafCluster(
      [
        [16, 72, 13, 9],
        [29, 75, 12, 8],
        [22, 64, 11, 8]
      ],
      L_OAK, 141, false
    );

    // Lower-left Foreground Pine / Bush
    drawPineTree(41, 66, 28, 10, 151);

    // Right Birch Trees (white bark + dark dashes)
    markGroundShadow(183, 58, 14, 4);
    drawBirchTrunk(182, 17, 57, 1.3);
    drawBirchTrunk(176, 26, 48, 0.8);
    drawLeafCluster(
      [
        [176, 16, 12, 8],
        [189, 19, 12, 8],
        [183, 10, 11, 7]
      ],
      L_OAK, 171, true
    );

    // Foreground-right Birch Tree
    markGroundShadow(191, 96, 16, 5);
    drawBirchTrunk(190, 52, 96, 1.6);
    drawLeafCluster(
      [
        [181, 51, 13, 9],
        [197, 54, 12, 9],
        [189, 43, 12, 8],
        [186, 62, 11, 7]
      ],
      L_OAK, 191, true
    );

    // Scattered Bushes & Fern Clusters around Meadow
    const bushes = [
      [[75, 29, 8, 5], [81, 31, 6, 4]],
      [[117, 30, 7, 5], [122, 32, 5, 4]],
      [[48, 88, 7, 5], [54, 90, 5, 3.5]],
      [[90, 92, 8, 5], [97, 94, 6, 4]],
      [[136, 86, 8, 5], [142, 88, 5, 4]],
      [[164, 83, 7, 4.5]]
    ];
    for (let i = 0; i < bushes.length; i++) {
      drawLeafCluster(bushes[i], L_BUSH, 210 + i * 19, false);
    }

    // 7. Stone Campfire Ring on Lower-Left Pond Bank (cx = 66, cy = 81)
    const fireCx = 66;
    const fireCy = 81;
    for (let y = fireCy - 4; y <= fireCy + 4; y++) {
      for (let x = fireCx - 6; x <= fireCx + 6; x++) {
        const dx = (x - fireCx) / 5.5;
        const dy = (y - fireCy) / 3.4;
        const d = dx * dx + dy * dy;
        if (d >= 0.45 && d <= 1.05) {
          const isTop = dy < 0;
          const cSt = ((x + y) % 2 === 0) ? packRGB(96, 106, 120) : packRGB(70, 78, 92);
          const cWi = isTop ? packRGB(216, 228, 246) : cSt;
          setPx(x, y, L_FIRE_STONE, cSt, cSt, cSt, cWi, isTop ? 0.35 : 0.85, 1);
        } else if (d < 0.45) {
          // Crossed campfire logs / ash pit
          const isLog = Math.abs(x - fireCx) <= 2 && Math.abs(y - fireCy) <= 1;
          const cAsh = isLog ? packRGB(84, 52, 34) : packRGB(34, 34, 42);
          setPx(x, y, L_FIRE_WOOD, cAsh, cAsh, cAsh, cAsh, 0.92, 0);
        }
      }
    }

    // 8. Bank Lanterns (3 posts along pond bank & path)
    const lanterns = [
      { x: 83, y: 78 },
      { x: 132, y: 65 },
      { x: 146, y: 47 }
    ];
    for (let k = 0; k < lanterns.length; k++) {
      const lx = lanterns[k].x;
      const ly = lanterns[k].y;
      setPx(lx, ly, L_LANTERN_POST, packRGB(68, 48, 34), packRGB(68, 48, 34), packRGB(68, 48, 34), packRGB(68, 48, 34), 0.9, 0);
      setPx(lx, ly - 1, L_LANTERN_POST, packRGB(76, 54, 38), packRGB(76, 54, 38), packRGB(76, 54, 38), packRGB(76, 54, 38), 0.9, 0);
      setPx(lx, ly - 2, L_LANTERN_POST, packRGB(52, 58, 68), packRGB(52, 58, 68), packRGB(52, 58, 68), packRGB(52, 58, 68), 0.9, 0);
      setPx(lx, ly - 3, L_LANTERN_BULB, packRGB(96, 114, 128), packRGB(96, 114, 128), packRGB(96, 114, 128), packRGB(122, 146, 174), 0.9, 1);
      setPx(lx, ly - 4, L_LANTERN_POST, packRGB(46, 52, 62), packRGB(46, 52, 62), packRGB(46, 52, 62), packRGB(238, 244, 255), 0.25, 2);
    }

    // Wildflower cluster coordinates along pond bank (up to 6 clusters)
    const flowerSpots = [
      { x: 52, y: 71, color: packRGB(246, 122, 162) }, // rose pink
      { x: 74, y: 75, color: packRGB(252, 212, 82) },  // buttercup gold
      { x: 109, y: 75, color: packRGB(186, 148, 248) }, // lavender
      { x: 126, y: 70, color: packRGB(252, 134, 104) }, // coral
      { x: 114, y: 42, color: packRGB(134, 214, 248) }, // forget-me-not sky
      { x: 69, y: 42, color: packRGB(252, 244, 224) }   // daisy white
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
      clusterShade,
      pondMask,
      lanterns,
      flowerSpots,
      fireCx,
      fireCy,
      chimneyX: 162,
      chimneyY: 15
    };
  }

  function getSeasonColorArray(world, season) {
    if (season === "spring") return world.springCol;
    if (season === "autumn") return world.autumnCol;
    if (season === "winter") return world.winterCol;
    return world.summerCol;
  }

  // --- Particle System (per scene instance, zero cross-instance sharing) ---

  function createParticles() {
    const snow = [];
    // 3-depth snow: depth 0 (far/slow), 1 (mid), 2 (near/bright)
    for (let i = 0; i < 66; i++) {
      const depth = i < 26 ? 0 : (i < 50 ? 1 : 2);
      snow.push({
        x: hash01(i, 1, 301) * VIRTUAL_W,
        y: hash01(i, 2, 301) * VIRTUAL_H,
        depth: depth,
        vx: (depth === 0 ? -3.5 : (depth === 1 ? -6.5 : -10)) + (hash01(i, 3, 301) - 0.5) * 3,
        vy: depth === 0 ? 9 : (depth === 1 ? 16 : 24),
        phase: hash01(i, 4, 301) * Math.PI * 2
      });
    }

    const petals = [];
    for (let i = 0; i < 22; i++) {
      petals.push({
        x: hash01(i, 1, 401) * VIRTUAL_W,
        y: hash01(i, 2, 401) * VIRTUAL_H,
        vx: 4 + hash01(i, 3, 401) * 5,
        vy: 5 + hash01(i, 4, 401) * 5,
        pink: i % 3 !== 0,
        phase: hash01(i, 5, 401) * Math.PI * 2
      });
    }

    const leaves = [];
    const leafPalette = [
      packRGB(224, 144, 60), // #E0903C
      packRGB(201, 74, 56),  // #C94A38
      packRGB(240, 194, 84)  // #F0C254
    ];
    for (let i = 0; i < 20; i++) {
      leaves.push({
        x: hash01(i, 1, 501) * VIRTUAL_W,
        y: hash01(i, 2, 501) * VIRTUAL_H,
        vx: 6 + hash01(i, 3, 501) * 6,
        vy: 7 + hash01(i, 4, 501) * 5,
        color: leafPalette[i % 3],
        phase: hash01(i, 5, 501) * Math.PI * 2
      });
    }

    const fireflies = [];
    for (let i = 0; i < 16; i++) {
      fireflies.push({
        bx: 48 + hash01(i, 1, 601) * 96,
        by: 38 + hash01(i, 2, 601) * 44,
        px: hash01(i, 3, 601) * Math.PI * 2,
        py: hash01(i, 4, 601) * Math.PI * 2,
        speed: 0.7 + hash01(i, 5, 601) * 0.9
      });
    }

    const smoke = [];
    for (let i = 0; i < 14; i++) {
      smoke.push({
        age: (i / 14) * 3.2,
        life: 3.2,
        drift: (hash01(i, 1, 701) - 0.35) * 4
      });
    }

    const embers = [];
    for (let i = 0; i < 8; i++) {
      embers.push({
        age: (i / 8) * 1.4,
        life: 1.4,
        dx: (hash01(i, 1, 801) - 0.5) * 4.5
      });
    }

    return { snow, petals, leaves, fireflies, smoke, embers };
  }

  function stepParticles(p, dtSec, season, focusActive) {
    if (dtSec <= 0) return;
    const dt = Math.min(dtSec, 0.1);

    if (season === "winter") {
      for (let i = 0; i < p.snow.length; i++) {
        const s = p.snow[i];
        s.phase += dt * (1.8 + s.depth * 0.6);
        s.x += (s.vx + Math.sin(s.phase) * 3) * dt;
        s.y += s.vy * dt;
        if (s.y >= VIRTUAL_H) {
          s.y -= VIRTUAL_H;
          s.x = (s.x + VIRTUAL_W) % VIRTUAL_W;
        }
        if (s.x < 0) s.x += VIRTUAL_W;
        if (s.x >= VIRTUAL_W) s.x -= VIRTUAL_W;
      }
    } else if (season === "spring") {
      for (let i = 0; i < p.petals.length; i++) {
        const pt = p.petals[i];
        pt.phase += dt * 2.2;
        pt.x += (pt.vx + Math.sin(pt.phase) * 4.5) * dt;
        pt.y += pt.vy * dt;
        if (pt.y >= VIRTUAL_H) { pt.y -= VIRTUAL_H; }
        if (pt.x >= VIRTUAL_W) { pt.x -= VIRTUAL_W; }
      }
    } else if (season === "autumn") {
      for (let i = 0; i < p.leaves.length; i++) {
        const lf = p.leaves[i];
        lf.phase += dt * 2.5;
        lf.x += (lf.vx + Math.sin(lf.phase) * 6) * dt;
        lf.y += lf.vy * dt;
        if (lf.y >= VIRTUAL_H) { lf.y -= VIRTUAL_H; }
        if (lf.x >= VIRTUAL_W) { lf.x -= VIRTUAL_W; }
      }
    }

    if (focusActive) {
      for (let i = 0; i < p.smoke.length; i++) {
        const sm = p.smoke[i];
        sm.age += dt;
        if (sm.age >= sm.life) sm.age -= sm.life;
      }
      for (let i = 0; i < p.embers.length; i++) {
        const em = p.embers[i];
        em.age += dt;
        if (em.age >= em.life) em.age -= em.life;
      }
    }
  }

  // --- Frame Renderer into RGB Buffer ---

  function paintPixel(buf, x, y, rgb) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= VIRTUAL_W || iy < 0 || iy >= VIRTUAL_H) return;
    const o = (iy * VIRTUAL_W + ix) * 4;
    buf[o] = (rgb >> 16) & 255;
    buf[o + 1] = (rgb >> 8) & 255;
    buf[o + 2] = rgb & 255;
    buf[o + 3] = 255;
  }

  function blendPixel(buf, x, y, rgb, alpha) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= VIRTUAL_W || iy < 0 || iy >= VIRTUAL_H) return;
    const o = (iy * VIRTUAL_W + ix) * 4;
    const sr = (rgb >> 16) & 255;
    const sg = (rgb >> 8) & 255;
    const sb = rgb & 255;
    buf[o] = Math.round(buf[o] + (sr - buf[o]) * alpha);
    buf[o + 1] = Math.round(buf[o + 1] + (sg - buf[o + 1]) * alpha);
    buf[o + 2] = Math.round(buf[o + 2] + (sb - buf[o + 2]) * alpha);
    buf[o + 3] = 255;
  }

  function renderToBuffer(world, buf, params, particles, timeSec) {
    const prevSeason = params.prevSeason;
    const targetSeason = params.targetSeason;
    const progress = clamp(params.seasonProgress, 0, 1);

    const prevCols = getSeasonColorArray(world, prevSeason);
    const nextCols = getSeasonColorArray(world, targetSeason);
    const dayInfo = getDayPhase(params.hourFloat);
    const nightFactor = dayInfo.nightFactor;
    const windowsLit = dayInfo.windowsLit;

    const winterProgress =
      targetSeason === "winter"
        ? progress
        : (prevSeason === "winter" ? 1 - progress : 0);

    const { layer, stageThreshold, shoreDist, noise, pondMask } = world;

    // 1. Base grid + per-pixel seasonal threshold + inward shore pond ice + day/night tint
    const nightTintR = 16;
    const nightTintG = 26;
    const nightTintB = 54;
    const skyNightTop = PALETTE.skyNight[0];
    const skyNightMid = PALETTE.skyNight[1];
    const skyNightBot = PALETTE.skyNight[2];

    for (let i = 0; i < PIXEL_COUNT; i++) {
      const lyr = layer[i];
      let rgb;

      if (lyr === L_POND && pondMask[i]) {
        const frozen = computeIceFrozen(shoreDist[i], noise[i], winterProgress);
        if (frozen) {
          const px = i % VIRTUAL_W;
          const py = (i / VIRTUAL_W) | 0;
          const crack = ((px + py * 2) % 9 === 0 && noise[i] > 0.02);
          const edgeHighlight = shoreDist[i] < 0.14;
          rgb = edgeHighlight
            ? PALETTE.pondIce[2] // #D9EEF7
            : (crack ? PALETTE.pondIce[0] : PALETTE.pondIce[1]); // #B8D7E8
        } else {
          rgb = computePixelActive(stageThreshold[i], progress) ? nextCols[i] : prevCols[i];
        }
      } else {
        rgb = computePixelActive(stageThreshold[i], progress) ? nextCols[i] : prevCols[i];
      }

      let r = (rgb >> 16) & 255;
      let g = (rgb >> 8) & 255;
      let b = rgb & 255;

      // Day/Night sky & ambient tint
      if (nightFactor > 0) {
        if (lyr === L_SKY) {
          const py = (i / VIRTUAL_W) | 0;
          const sn = py < 6 ? skyNightTop : (py < 12 ? skyNightMid : skyNightBot);
          const sr = (sn >> 16) & 255;
          const sg = (sn >> 8) & 255;
          const sb = sn & 255;
          r = Math.round(r + (sr - r) * nightFactor);
          g = Math.round(g + (sg - g) * nightFactor);
          b = Math.round(b + (sb - b) * nightFactor);
        } else if (lyr !== L_CABIN_WINDOW) {
          const tintAmt = nightFactor * 0.56;
          r = Math.round(r + (nightTintR - r) * tintAmt);
          g = Math.round(g + (nightTintG - g) * tintAmt);
          b = Math.round(b + (nightTintB - b) * tintAmt);
        }
      }

      // Glowing warm cabin window at dusk/night
      if (lyr === L_CABIN_WINDOW && windowsLit) {
        const px = i % VIRTUAL_W;
        const py = (i / VIRTUAL_W) | 0;
        const core = (px === 156 || px === 159) && (py === 36 || py === 37);
        const flicker = Math.sin(timeSec * 3.1 + px) > 0.7 ? 1 : 0;
        if (core || flicker) {
          r = 255; g = 213; b = 107; // #FFD56B
        } else {
          r = 255; g = 158; b = 61;  // #FF9E3D
        }
      }

      const o = i * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = 255;
    }

    // 2. Night stars in sky band
    if (nightFactor > 0.35) {
      for (let s = 0; s < 24; s++) {
        const sx = Math.floor(hash01(s, 1, 901) * VIRTUAL_W);
        const sy = Math.floor(hash01(s, 2, 901) * 14);
        const i = sy * VIRTUAL_W + sx;
        if (layer[i] !== L_SKY) continue;
        const twinkle = 0.5 + 0.5 * Math.sin(timeSec * 2.2 + s * 1.7);
        if (twinkle > 0.35) {
          const brightness = Math.min(1, (nightFactor - 0.3) * 1.4 * twinkle);
          blendPixel(buf, sx, sy, s % 4 === 0 ? packRGB(255, 240, 196) : packRGB(224, 236, 255), brightness);
        }
      }
    }

    // 3. Warm window light spill on cabin wall/snow below window
    if (windowsLit) {
      const spillColor = packRGB(255, 186, 86);
      for (let x = 153; x <= 162; x++) {
        blendPixel(buf, x, 40, spillColor, 0.28);
        blendPixel(buf, x, 41, spillColor, 0.16);
        blendPixel(buf, x, 45, spillColor, 0.2);
      }
    }

    // 4. Summer sunlit water shimmer sparkles
    if (targetSeason === "summer" && dayInfo.phase !== "night") {
      for (let k = 0; k < 18; k++) {
        const sx = 60 + Math.floor(hash01(k, 1, 931) * 62);
        const sy = 48 + Math.floor(hash01(k, 2, 931) * 22);
        const idx = sy * VIRTUAL_W + sx;
        if (!pondMask[idx]) continue;
        const pulse = Math.sin(timeSec * 3.4 + k * 2.1);
        if (pulse > 0.55) {
          paintPixel(buf, sx, sy, packRGB(230, 250, 255));
          if (pulse > 0.82 && sx + 1 < VIRTUAL_W && pondMask[idx + 1]) {
            paintPixel(buf, sx + 1, sy, packRGB(168, 228, 246));
          }
        }
      }
    }

    // 5. Habit-reactive wildflowers (1 cluster per completed habit, up to 6)
    const flowerCount = Math.min(world.flowerSpots.length, Math.max(0, Math.floor(params.habitDoneCount || 0)));
    for (let f = 0; f < flowerCount; f++) {
      const spot = world.flowerSpots[f];
      const stemCol = targetSeason === "winter" ? packRGB(96, 134, 114) : packRGB(72, 152, 74);
      const petalCol = spot.color;
      const centerCol = packRGB(255, 236, 128);
      // Little 3-blossom cluster
      paintPixel(buf, spot.x, spot.y, stemCol);
      paintPixel(buf, spot.x - 1, spot.y, stemCol);
      paintPixel(buf, spot.x + 2, spot.y + 1, stemCol);

      paintPixel(buf, spot.x, spot.y - 1, petalCol);
      paintPixel(buf, spot.x - 1, spot.y - 2, petalCol);
      paintPixel(buf, spot.x + 1, spot.y - 2, petalCol);
      paintPixel(buf, spot.x, spot.y - 3, petalCol);
      paintPixel(buf, spot.x, spot.y - 2, centerCol);

      paintPixel(buf, spot.x + 2, spot.y, petalCol);
      paintPixel(buf, spot.x + 3, spot.y - 1, petalCol);
      paintPixel(buf, spot.x + 2, spot.y - 1, centerCol);

      paintPixel(buf, spot.x - 2, spot.y - 1, petalCol);
    }

    // 6. Bank lanterns (lit warm when all habits completed: habitTotalCount > 0 && habitDoneCount >= habitTotalCount)
    const allHabitsDone =
      Number(params.habitTotalCount) > 0 &&
      Number(params.habitDoneCount) >= Number(params.habitTotalCount);
    if (allHabitsDone) {
      for (let k = 0; k < world.lanterns.length; k++) {
        const l = world.lanterns[k];
        const halo = packRGB(255, 178, 72);
        blendPixel(buf, l.x - 1, l.y - 3, halo, 0.45);
        blendPixel(buf, l.x + 1, l.y - 3, halo, 0.45);
        blendPixel(buf, l.x, l.y - 2, halo, 0.3);
        blendPixel(buf, l.x - 2, l.y - 3, halo, 0.18);
        blendPixel(buf, l.x + 2, l.y - 3, halo, 0.18);
        paintPixel(buf, l.x, l.y - 3, packRGB(255, 224, 118));
      }
    }

    // 7. Focus Mode: Campfire flames + rising embers + cabin chimney smoke
    if (params.focusActive) {
      const fx = world.fireCx;
      const fy = world.fireCy;
      const fTick = timeSec * 9.5;
      const sway = Math.round(Math.sin(fTick) * 0.8);

      // Warm ground glow around campfire
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          const d2 = dx * dx + dy * dy * 2;
          if (d2 > 3 && d2 < 24) {
            blendPixel(buf, fx + dx, fy + dy, packRGB(255, 146, 52), 0.24 * (1 - d2 / 24));
          }
        }
      }
      // Flame pixels
      paintPixel(buf, fx - 1, fy - 1, packRGB(224, 72, 38));
      paintPixel(buf, fx + 1, fy - 1, packRGB(255, 123, 41));
      paintPixel(buf, fx, fy - 1, packRGB(255, 243, 176));
      paintPixel(buf, fx, fy - 2, packRGB(255, 213, 107));
      paintPixel(buf, fx + sway, fy - 3, packRGB(255, 140, 48));
      if (Math.sin(fTick * 1.4) > 0) {
        paintPixel(buf, fx + sway, fy - 4, packRGB(255, 92, 42));
      }

      // Rising campfire embers (integer snapped)
      for (let e = 0; e < particles.embers.length; e++) {
        const em = particles.embers[e];
        const t = em.age / em.life;
        const ex = Math.round(fx + em.dx + Math.sin(timeSec * 4 + e) * 1.2);
        const ey = Math.round(fy - 3 - t * 13);
        blendPixel(buf, ex, ey, t < 0.5 ? packRGB(255, 216, 104) : packRGB(255, 118, 48), 1 - t);
      }

      // Cabin chimney smoke puffs (integer snapped)
      for (let s = 0; s < particles.smoke.length; s++) {
        const sm = particles.smoke[s];
        const t = sm.age / sm.life;
        const sx = Math.round(world.chimneyX + sm.drift * t + Math.sin(timeSec * 2.1 + s) * 1.5);
        const sy = Math.round(world.chimneyY - t * 14);
        const alpha = (1 - t) * 0.65;
        const smokeCol = t < 0.25 ? packRGB(226, 224, 228) : packRGB(186, 198, 216);
        blendPixel(buf, sx, sy, smokeCol, alpha);
        if (t > 0.2 && t < 0.85) {
          blendPixel(buf, sx + 1, sy, smokeCol, alpha * 0.7);
        }
      }
    }

    // 8. Seasonal Atmospheric Particles (all strictly Math.round integer snapped!)
    if (targetSeason === "summer" && nightFactor > 0.25) {
      // Dusk/night golden fireflies over pond & reeds
      for (let i = 0; i < particles.fireflies.length; i++) {
        const ff = particles.fireflies[i];
        const fx = Math.round(ff.bx + Math.sin(timeSec * ff.speed + ff.px) * 7);
        const fy = Math.round(ff.by + Math.cos(timeSec * ff.speed * 0.8 + ff.py) * 4);
        const glow = 0.5 + 0.5 * Math.sin(timeSec * 3.1 + i * 1.9);
        if (glow > 0.22) {
          blendPixel(buf, fx, fy, packRGB(255, 232, 117), glow);
        }
      }
    } else if (targetSeason === "spring") {
      for (let i = 0; i < particles.petals.length; i++) {
        const pt = particles.petals[i];
        const px = Math.round(pt.x);
        const py = Math.round(pt.y);
        paintPixel(buf, px, py, pt.pink ? packRGB(249, 180, 201) : packRGB(255, 245, 248));
      }
    } else if (targetSeason === "autumn") {
      for (let i = 0; i < particles.leaves.length; i++) {
        const lf = particles.leaves[i];
        const px = Math.round(lf.x);
        const py = Math.round(lf.y);
        paintPixel(buf, px, py, lf.color);
      }
    } else if (targetSeason === "winter") {
      // 3-depth falling snow with strict Math.round() integer snapping
      for (let i = 0; i < particles.snow.length; i++) {
        const sn = particles.snow[i];
        const px = Math.round(sn.x);
        const py = Math.round(sn.y);
        if (sn.depth === 0) {
          blendPixel(buf, px, py, packRGB(159, 180, 217), 0.7); // #9FB4D9
        } else if (sn.depth === 1) {
          paintPixel(buf, px, py, packRGB(212, 226, 245));
        } else {
          paintPixel(buf, px, py, packRGB(244, 248, 255)); // #F4F8FF
        }
      }
    }
  }

  // --- Shared Immutable Geometry Cache (read-only across instances) ---
  let cachedWorld = null;
  function getWorld() {
    if (!cachedWorld) cachedWorld = buildStaticWorld();
    return cachedWorld;
  }

  function prefersReducedMotion() {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    try {
      return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (_) {
      return false;
    }
  }

  function nowMs() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
    return Date.now();
  }

  function flushBufferToContext(ctx, buf, imageDataHolder) {
    if (!ctx) return;
    if ("imageSmoothingEnabled" in ctx) {
      ctx.imageSmoothingEnabled = false;
    }
    if (typeof ctx.createImageData === "function" && typeof ctx.putImageData === "function") {
      if (!imageDataHolder.img) {
        imageDataHolder.img = ctx.createImageData(VIRTUAL_W, VIRTUAL_H);
      }
      const data = imageDataHolder.img.data;
      if (data && data.set) {
        data.set(buf);
      } else if (data) {
        for (let i = 0; i < buf.length; i++) data[i] = buf[i];
      }
      ctx.putImageData(imageDataHolder.img, 0, 0);
    } else if (typeof ctx.fillRect === "function") {
      // Fallback for minimal Node VM test stubs that only implement fillRect
      for (let y = 0; y < VIRTUAL_H; y++) {
        let x = 0;
        while (x < VIRTUAL_W) {
          const o = (y * VIRTUAL_W + x) * 4;
          const r = buf[o], g = buf[o + 1], b = buf[o + 2];
          let run = 1;
          while (
            x + run < VIRTUAL_W &&
            buf[o + run * 4] === r &&
            buf[o + run * 4 + 1] === g &&
            buf[o + run * 4 + 2] === b
          ) {
            run++;
          }
          ctx.fillStyle = "rgb(" + r + "," + g + "," + b + ")";
          ctx.fillRect(x, y, run, 1);
          x += run;
        }
      }
    }
  }

  // --- Scene Controller Factory (Multi-Instance Safe) ---

  function normalizeState(input, prev) {
    const base = prev || {
      month: new Date().getMonth() + 1,
      seasonMode: "auto",
      hourFloat: new Date().getHours() + new Date().getMinutes() / 60,
      habitDoneCount: 0,
      habitTotalCount: 0,
      focusActive: false
    };
    if (!input || typeof input !== "object") return { ...base };
    return {
      month: input.month !== undefined ? Number(input.month) : base.month,
      seasonMode: input.seasonMode !== undefined ? input.seasonMode : base.seasonMode,
      hourFloat: input.hourFloat !== undefined ? Number(input.hourFloat) : base.hourFloat,
      habitDoneCount: input.habitDoneCount !== undefined ? Math.max(0, Number(input.habitDoneCount) || 0) : base.habitDoneCount,
      habitTotalCount: input.habitTotalCount !== undefined ? Math.max(0, Number(input.habitTotalCount) || 0) : base.habitTotalCount,
      focusActive: input.focusActive !== undefined ? Boolean(input.focusActive) : base.focusActive
    };
  }

  function createScene(opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const world = getWorld();
    const particles = createParticles();
    const pixelBuf = new Uint8ClampedArray(PIXEL_COUNT * 4);
    const imgHolder = { img: null };

    let state = normalizeState(options, null);
    let targetSeason = getSeasonForMonth(state.month, state.seasonMode);
    let prevSeason = targetSeason;
    let seasonProgress = 1;
    let transitionStartMs = nowMs();
    let lastTickMs = nowMs();
    let destroyed = false;

    const ctx = options.ctx || null;

    function isReduced() {
      return options.reducedMotion !== undefined ? Boolean(options.reducedMotion) : prefersReducedMotion();
    }

    function updateSeasonTransition(newSeason, tsMs) {
      if (newSeason === targetSeason) return;
      if (isReduced()) {
        prevSeason = newSeason;
        targetSeason = newSeason;
        seasonProgress = 1;
      } else {
        prevSeason = targetSeason;
        targetSeason = newSeason;
        seasonProgress = 0;
        transitionStartMs = tsMs;
      }
    }

    function stepAndRender(tsMs, overrideCtx) {
      if (destroyed) return;
      const t = Number.isFinite(tsMs) ? tsMs : nowMs();
      const dtSec = Math.max(0, (t - lastTickMs) / 1000);
      lastTickMs = t;

      if (seasonProgress < 1) {
        if (isReduced()) {
          seasonProgress = 1;
          prevSeason = targetSeason;
        } else {
          seasonProgress = clamp((t - transitionStartMs) / TRANSITION_MS, 0, 1);
          if (seasonProgress >= 1) {
            prevSeason = targetSeason;
          }
        }
      }

      if (!isReduced()) {
        stepParticles(particles, dtSec, targetSeason, state.focusActive);
      }

      renderToBuffer(
        world,
        pixelBuf,
        {
          prevSeason,
          targetSeason,
          seasonProgress,
          hourFloat: state.hourFloat,
          habitDoneCount: state.habitDoneCount,
          habitTotalCount: state.habitTotalCount,
          focusActive: state.focusActive
        },
        particles,
        t / 1000
      );

      const targetCtx = overrideCtx || ctx;
      if (targetCtx) {
        flushBufferToContext(targetCtx, pixelBuf, imgHolder);
      }
    }

    function setState(partial) {
      if (destroyed) return;
      state = normalizeState(partial, state);
      const nextSeason = getSeasonForMonth(state.month, state.seasonMode);
      updateSeasonTransition(nextSeason, nowMs());
      if (isReduced() || !ctx) {
        renderNow();
      }
    }

    function renderNow(overrideCtx) {
      if (destroyed) return;
      stepAndRender(nowMs(), overrideCtx);
    }

    function destroy() {
      destroyed = true;
      imgHolder.img = null;
    }

    function getState() {
      return {
        ...state,
        season: targetSeason,
        prevSeason,
        seasonProgress,
        destroyed
      };
    }

    return {
      setState,
      renderNow,
      destroy,
      getState,
      _stepAndRender: stepAndRender,
      _getBuffer: function () { return pixelBuf; }
    };
  }

  function mount(canvasEl, initialState) {
    if (!canvasEl || typeof canvasEl.getContext !== "function") {
      return createScene(initialState);
    }
    try {
      canvasEl.width = VIRTUAL_W;
      canvasEl.height = VIRTUAL_H;
    } catch (_) {}

    const ctx = canvasEl.getContext("2d");
    if (ctx && "imageSmoothingEnabled" in ctx) {
      ctx.imageSmoothingEnabled = false;
    }

    const opts = Object.assign({}, initialState || {}, { ctx });
    const scene = createScene(opts);

    let rafId = null;
    let timerId = null;
    let destroyed = false;
    let mql = null;
    let mqlListener = null;

    const raf = typeof requestAnimationFrame === "function"
      ? requestAnimationFrame
      : (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame : null);
    const caf = typeof cancelAnimationFrame === "function"
      ? cancelAnimationFrame
      : (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function" ? window.cancelAnimationFrame : null);

    function stopLoop() {
      if (rafId !== null && caf) {
        caf(rafId);
        rafId = null;
      }
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    }

    function tick(ts) {
      if (destroyed) return;
      if (prefersReducedMotion()) {
        stopLoop();
        scene.renderNow();
        return;
      }
      scene._stepAndRender(ts);
      if (raf) {
        rafId = raf(tick);
      } else {
        timerId = setTimeout(function () { tick(nowMs()); }, 33);
      }
    }

    function startLoop() {
      stopLoop();
      scene.renderNow();
      if (destroyed || prefersReducedMotion()) return;
      if (raf) {
        rafId = raf(tick);
      } else {
        timerId = setTimeout(function () { tick(nowMs()); }, 33);
      }
    }

    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      try {
        mql = window.matchMedia("(prefers-reduced-motion: reduce)");
        mqlListener = function () {
          if (destroyed) return;
          if (prefersReducedMotion()) {
            stopLoop();
            scene.renderNow();
          } else {
            startLoop();
          }
        };
        if (typeof mql.addEventListener === "function") {
          mql.addEventListener("change", mqlListener);
        } else if (typeof mql.addListener === "function") {
          mql.addListener(mqlListener);
        }
      } catch (_) {}
    }

    startLoop();

    return {
      setState: function (partial) {
        if (destroyed) return;
        scene.setState(partial);
        if (prefersReducedMotion()) {
          stopLoop();
          scene.renderNow();
        } else if (rafId === null && timerId === null) {
          startLoop();
        }
      },
      renderNow: function () {
        if (destroyed) return;
        scene.renderNow();
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        stopLoop();
        if (mql && mqlListener) {
          try {
            if (typeof mql.removeEventListener === "function") {
              mql.removeEventListener("change", mqlListener);
            } else if (typeof mql.removeListener === "function") {
              mql.removeListener(mqlListener);
            }
          } catch (_) {}
        }
        scene.destroy();
      },
      getState: function () {
        return scene.getState();
      }
    };
  }

  function renderFrameToContext(ctx, stateOrScene, timeMs) {
    if (!ctx) return;
    if (stateOrScene && typeof stateOrScene._stepAndRender === "function") {
      stateOrScene._stepAndRender(Number.isFinite(timeMs) ? timeMs : nowMs(), ctx);
      return;
    }
    const opts = Object.assign({}, stateOrScene || {}, { ctx });
    const tempScene = createScene(opts);
    tempScene._stepAndRender(Number.isFinite(timeMs) ? timeMs : nowMs(), ctx);
    tempScene.destroy();
  }

  Cal.pixelWorld = {
    VIRTUAL_W,
    VIRTUAL_H,
    getSeasonForMonth,
    getDayPhase,
    computePixelActive,
    computeIceFrozen,
    createScene,
    mount,
    renderFrameToContext
  };
})();
