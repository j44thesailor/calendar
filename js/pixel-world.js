(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  // 16:9 HD pixel-art virtual canvas (480x270 — scales cleanly to 1440/1920/2560)
  const VIRTUAL_W = 480;
  const VIRTUAL_H = 270;
  const PIXEL_COUNT = VIRTUAL_W * VIRTUAL_H;
  const TRANSITION_MS = 1600;
  const FRAME_INTERVAL_MS = 34; // ~30fps crisp studio pixel cadence

  const VALID_SCENES = ["lakeside", "lighthouse", "rain", "island", "temple", "teahouse"];
  const SCENES = [
    { id: "lakeside", name: "Hồ rừng 4 mùa", shortName: "Hồ rừng", supportsSeasons: true },
    { id: "lighthouse", name: "Hải đăng gió biển", shortName: "Hải đăng", supportsSeasons: true },
    { id: "rain", name: "Trạm chờ mưa", shortName: "Trạm mưa", supportsSeasons: true },
    { id: "island", name: "Đảo nổi thiên văn", shortName: "Đảo nổi", supportsSeasons: true },
    { id: "temple", name: "Chùa Nhật 4 mùa", shortName: "Chùa Nhật", supportsSeasons: true },
    { id: "teahouse", name: "Nhà trà bên sông", shortName: "Nhà trà", supportsSeasons: true }
  ];

  function normalizeSceneId(id) {
    return VALID_SCENES.indexOf(id) !== -1 ? id : "lakeside";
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

  function isReducedMotion() {
    try {
      if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
        return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      }
    } catch (e) {}
    return false;
  }

  // =========================================================================
  // CPU DEFERRED 2D PIXEL ART ENGINE (cả 5 cảnh)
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
    if (L.sh) L.sh[i] = 0;
  }
  // bb (tùy chọn) giới hạn vùng quét; sh (nếu layer có) là key-light occlusion cho dfBakeLight
  function dfMerge(dst, src, bb) {
    const x0 = bb ? bb.x0 : 0, x1 = bb ? bb.x1 : VIRTUAL_W - 1, y0 = bb ? bb.y0 : 0, y1 = bb ? bb.y1 : VIRTUAL_H - 1;
    for (let y = y0; y <= y1; y++) {
      for (let i = y * VIRTUAL_W + x0, e = y * VIRTUAL_W + x1; i <= e; i++) {
        if (src.col[i] === -1) continue;
        dst.col[i] = src.col[i]; dst.nx[i] = src.nx[i]; dst.ny[i] = src.ny[i]; dst.z[i] = src.z[i]; dst.fl[i] = src.fl[i];
        if (dst.sh) dst.sh[i] = src.sh ? src.sh[i] : 0;
      }
    }
  }
  function dfOutline(L, col, z, bb) {
    const m = new Uint8Array(PIXEL_COUNT);
    const x0 = bb ? Math.max(1, bb.x0) : 1, x1 = bb ? Math.min(VIRTUAL_W - 2, bb.x1) : VIRTUAL_W - 2;
    const y0 = bb ? Math.max(1, bb.y0) : 1, y1 = bb ? Math.min(VIRTUAL_H - 2, bb.y1) : VIRTUAL_H - 2;
    for (let y = y0 - 1; y <= y1 + 1; y++) for (let i = y * VIRTUAL_W + x0 - 1, e = y * VIRTUAL_W + x1 + 1; i <= e; i++) if (L.col[i] !== -1) m[i] = 1;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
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
  function dfLeafCluster(L, cx, cy, rx, ry, seed, ramp, z, fl) {
    for (let y = Math.floor(cy - ry - 3); y <= Math.ceil(cy + ry + 3); y++) {
      for (let x = Math.floor(cx - rx - 3); x <= Math.ceil(cx + rx + 3); x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy > 1.7) continue; // ngoài tầm lobe lớn nhất (1.3²)
        const a = Math.atan2(dy, dx);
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
    const ox = [-3, 0, 3, -3, 3, -2, 2, 0, -3, 3], oy = [-3, -3, -3, 0, 0, -1, -1, -2, 2, 2], n = ox.length;
    const col = L.col, fl = L.fl, zs = L.z, aos = L.ao;
    const row = function (y) {
      for (let x = bb.x0; x <= bb.x1; x++) {
        const i = y * VIRTUAL_W + x;
        if (col[i] === -1 || (fl[i] & 1)) continue; // DF.UNLIT
        const z0 = zs[i] - 6; let h = 0;
        for (let k = 0; k < n; k++) {
          const xx = x + ox[k], yy = y + oy[k];
          if (xx < 0 || xx >= VIRTUAL_W || yy < 0 || yy >= VIRTUAL_H) continue;
          const j = yy * VIRTUAL_W + xx;
          if (zs[j] < z0 && col[j] !== -1 && !(fl[j] & 32)) h++; // DF.SKY
        }
        aos[i] = h ? Math.min(255, Math.round((h / n) * 255 * str * 1.6)) : 0;
      }
    };
    for (let y = bb.y0; y <= bb.y1; y++) row(y);
  }
  function dfBakeLight(L, cfg) {
    const n = cfg.flat ? 0 : PIXEL_COUNT; // layer toàn unlit không cần giữ ảnh linear cho dfResolve
    const r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n);
    const abgr = new Uint32Array(PIXEL_COUNT);
    const col = L.col, fl = L.fl, nxs = L.nx, nys = L.ny, aos = L.ao, shs = L.sh || null, S2 = DF_S2L;
    const lx = cfg.lx, ly = cfg.ly, a0 = cfg.amb[0], a1 = cfg.amb[1], a2 = cfg.amb[2], k0 = cfg.key[0], k1 = cfg.key[1], k2 = cfg.key[2], cl = cfg.clamp;
    let x0 = VIRTUAL_W, y0 = VIRTUAL_H, x1 = -1, y1 = -1;
    const row = function (y) { // từng hàng một: hàm nhỏ được JIT sớm, bake nguội nhanh hơn hẳn một vòng lặp 130k pixel
      let any = false;
      for (let x = 0, i = y * VIRTUAL_W; x < VIRTUAL_W; x++, i++) {
        const c = col[i];
        if (c === -1) continue;
        any = true;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        const f = fl[i];
        if (f & 1) { // DF.UNLIT không nhận đèn; sRGB → linear → sRGB trả về đúng giá trị cũ nên giữ nguyên màu
          abgr[i] = 0xff000000 | ((c & 255) << 16) | (c & 0xff00) | ((c >> 16) & 255);
          continue;
        }
        const nx = nxs[i] / 127, ny = nys[i] / 127, nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
        const ndl = nx * lx + ny * ly;
        let diff = Math.max(0, 0.5 * nz + 0.62 * ndl);
        if (f & 2) diff += 0.12 * Math.max(0, -ndl); // DF.TRANSL
        if (shs !== null) diff *= 1 - shs[i] / 255;
        const ao = 1 - (aos[i] / 255) * 0.7;
        let rr = S2[(c >> 16) & 255] * (a0 + k0 * diff) * ao;
        let gg = S2[(c >> 8) & 255] * (a1 + k1 * diff) * ao;
        let bb = S2[c & 255] * (a2 + k2 * diff) * ao;
        const m = Math.max(rr, gg, bb);
        if (m > cl) { const s = cl / m; rr *= s; gg *= s; bb *= s; }
        r[i] = rr; g[i] = gg; b[i] = bb;
        abgr[i] = (0xff000000 | (dfL2B(bb) << 16) | (dfL2B(gg) << 8) | dfL2B(rr)) >>> 0;
      }
      if (any) { if (y < y0) y0 = y; y1 = y; }
    };
    for (let y = 0; y < VIRTUAL_H; y++) row(y);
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
  function dfLight(lx, ly, rad, c, inten, onlyLayer) {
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
        const i = y * VIRTUAL_W + x;
        if (onlyLayer !== undefined && dfTopL[i] !== onlyLayer) continue;
        const en = dfLayersNow[dfTopL[i]], G = en.LB.G;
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

  // --- BỘ ĐỒ NGHỀ CHUNG (mây, trời, gương nước, sóng, thời tiết) cho các cảnh deferred ---
  const PX_ROCK = [0x2c2a3a, 0x433e54, 0x5d556d, 0x7a7088, 0x9a8fa4, 0xbdb3c0];
  const pxNight = function (c, dark, f) { return dark ? dfMixHex(c, 0x1a2348, f) : c; };
  function pxSky(L, y1, cols, x0, x1) {
    const n = cols.length - 1;
    for (let y = 0; y <= y1; y++) {
      const tt = (y / y1) * n, b = Math.min(n - 1, Math.floor(tt)), f = clamp((tt - b - 0.76) / 0.24, 0, 1);
      tmFlat(L, y, x0 || 0, x1 || VIRTUAL_W - 1, cols[b], 250, DF.SKY | DF.UNLIT);
      if (f > 0) for (let x = x0 || 0; x <= (x1 || VIRTUAL_W - 1); x++) if (f > dfBay(x, y)) L.col[y * VIRTUAL_W + x] = cols[b + 1];
    }
  }
  // Mặt trời / mặt trăng: đĩa + quầng theo bậc, vẽ vào nền trời
  function pxDisc(L, mx, my, r, cols, halo, y1) {
    for (let dy = -r - halo; dy <= r + halo; dy++) for (let dx = -r - halo; dx <= r + halo; dx++) {
      const x = mx + dx, y = my + dy, d = Math.hypot(dx, dy);
      if (x < 0 || x >= VIRTUAL_W || y < 0 || y > y1 || d > r + halo) continue;
      const i = y * VIRTUAL_W + x;
      if (d <= r + 0.3) L.col[i] = cols.moon ? (dx + dy < -r * 0.75 ? cols.hi : Math.sin(dx * 0.55 + 1) + Math.cos(dy * 0.6 + dx * 0.2) > 1.25 && d < r - 2 ? cols.lo : cols.md) : (d < r * 0.7 ? cols.hi : cols.md);
      else L.col[i] = dfMixHex(L.col[i], cols.lo, (cols.moon ? 1 : 1.9) * (d < r + halo * 0.38 ? 0.16 : d < r + halo * 0.68 ? 0.09 : 0.045));
    }
  }
  function pxStars(L, D, n, seed, y1, col, avoid) {
    D.stars = [];
    for (let k = 0; k < n; k++) {
      const x = Math.floor(hash01(k, 1, seed) * VIRTUAL_W), y = Math.floor(Math.pow(hash01(k, 2, seed), 1.3) * y1), b = hash01(k, 3, seed);
      if (avoid && Math.hypot(x - avoid[0], y - avoid[1]) < avoid[2]) continue;
      const i = y * VIRTUAL_W + x; if (!(L.fl[i] & DF.SKY)) continue;
      L.col[i] = b > 0.85 ? 0xf6f8ff : dfMixHex(L.col[i], col, b > 0.5 ? 0.6 : 0.36);
      if (b > 0.85) D.stars.push({ x: x, y: y, k: k });
    }
  }
  function pxTwinkle(D, t) {
    const st = Math.floor(t * 1.3);
    for (let k = 0; k < D.stars.length; k++) {
      const s = D.stars[k]; if (hash01(s.k, st, 7) < 0.6) continue;
      tmAddSky(s.x - 1, s.y, 0x9fb0d8, 0.4); tmAddSky(s.x + 1, s.y, 0x9fb0d8, 0.4); tmAddSky(s.x, s.y - 1, 0x9fb0d8, 0.4); tmAddSky(s.x, s.y + 1, 0x9fb0d8, 0.4);
    }
  }
  function pxMeteor(t, period, x0, y0) {
    const u = dfCyc(t, period, 0.4); if (u > 0.045) return;
    for (let k = 0; k < 14; k++) tmAddSky(x0 + (u / 0.045) * 96 - k * 2.4, y0 + (u / 0.045) * 32 - k * 0.8, 0xe8f0ff, (1 - k / 14) * 0.85);
  }
  // Mây tích: nhiều múi chồng nhau, mỗi múi tự có mặt sáng / mặt khuất, đáy phẳng
  function pxCloud(w, h, seed, cols, lean) {
    const s = dfSprite(w, h), lobes = [], n = Math.max(3, Math.round(w / (h * 0.62))), peak = 0.3 + hash01(seed, 1, 701) * 0.4;
    for (let k = 0; k < n; k++) { // hợp của các quả cầu: quả lớn ở giữa, nhỏ dần ra hai mép
      const u = n === 1 ? 0.5 : k / (n - 1), env = Math.max(0.2, 1 - Math.pow(Math.abs(u - peak) / (u < peak ? peak : 1 - peak), 1.35)), j = hash01(seed, k + 2, 701);
      const r = h * (0.2 + 0.34 * env) * (0.85 + j * 0.3), cx = lerp(r * 1.15 + 1, w - r * 1.15 - 2, u);
      lobes.push([cx, h - 1 - Math.max(r * 0.45, (h - 1) * env - r), r * 1.12, r]);
      if (env > 0.5) lobes.push([cx + (j - 0.5) * r * 2, h - 1 - r * 0.5, r * 1.2, r * 0.8]);
    }
    const lx = lean == null ? -0.5 : lean;
    const zb = new Float32Array(w * h).fill(-1), tb = new Float32Array(w * h);
    for (let k = 0; k < lobes.length; k++) { // quét theo từng múi thay vì từng pixel × mọi múi
      const q = lobes[k];
      for (let y = Math.max(0, Math.ceil(q[1] - q[3])); y < h && y <= q[1] + q[3]; y++) for (let x = Math.max(0, Math.ceil(q[0] - q[2])); x < w && x <= q[0] + q[2]; x++) {
        const dx = (x - q[0]) / q[2], dy = (y - q[1]) / q[3], d = dx * dx + dy * dy; if (d > 1) continue;
        const f = Math.sqrt(1 - d) * q[3], i = y * w + x; if (f > zb[i]) { zb[i] = f; tb[i] = dx * lx - dy * 0.86; }
      }
    }
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      let tone = tb[i];
      if (zb[i] < 0) { if (y >= h - Math.max(3, Math.round(h * 0.18)) && x > w * 0.05 + (h - y) && x < w * 0.95 - (h - y)) tone = -0.3; else continue; } // đáy phẳng nối các múi
      const v = y / h; tone -= v * v * 0.55;
      s.p[i] = y >= h - 2 || tone < -0.62 ? cols[3] : tone > 0.22 ? cols[0] : tone > -0.2 ? cols[1] : cols[2];
    }
    return s;
  }
  function pxDrift(list, t, wind, alpha, mask) {
    for (let k = 0; k < list.length; k++) {
      const c = list[k], span = VIRTUAL_W + c.s.w + 40;
      dfBlit(c.s, (((c.x0 + t * c.v * wind) % span) + span) % span - c.s.w, c.y, { mask: mask || dfSkyOnly, alpha: alpha });
    }
  }
  // Gương nước: lật ảnh đã chiếu sáng qua một đường nước, vỡ theo hàng, nhạt dần về phía mắt
  function pxWaterList(L, y0, y1) {
    const a = []; for (let i = y0 * VIRTUAL_W; i < (y1 + 1) * VIRTUAL_W; i++) if (L.fl[i] & DF.WATER) a.push(i);
    return Int32Array.from(a);
  }
  function pxMirror(list, t, o) {
    const out = dfOut32, line = o.line, tt = Math.floor(t * 10) / 10, W = VIRTUAL_W;
    let rowY = -1, dx = 0, src = 0, al = 0;
    for (let k = 0; k < list.length; k++) {
      const i = list[k], y = (i / W) | 0;
      if (y !== rowY) {
        rowY = y; const dep = y - line;
        dx = Math.round((Math.sin(tt * 1.3 + y * 1.1) + 0.6 * Math.sin(y * 0.47 - tt * 0.9)) * (o.amp0 + dep * o.amp1));
        src = Math.max(0, line - 1 - Math.floor(dep * o.stretch)) * W; al = Math.max(o.min || 0, o.a - dep * o.fall);
      }
      if (dfTopL[i] !== 0) continue;
      let sx = i - y * W + dx; if (sx < 0) sx = 0; else if (sx > W - 1) sx = W - 1;
      const s = out[src + sx], d = out[i], dr = d & 255, dg = (d >>> 8) & 255, db = (d >>> 16) & 255;
      out[i] = (0xff000000 | ((db + (((s >>> 16) & 255) - db) * al) << 16) | ((dg + (((s >>> 8) & 255) - dg) * al) << 8) | (dr + ((s & 255) - dr) * al)) >>> 0;
    }
  }
  function pxWaves(D, seed, n, y0, y1, v) {
    D.waves = [];
    for (let k = 0; k < n; k++) {
      const p = Math.pow(hash01(k, 1, seed), 0.85), y = Math.round(y0 + p * (y1 - y0));
      D.waves.push({ y: y, x: hash01(k, 2, seed) * VIRTUAL_W, len: 3 + Math.floor(p * 13 + hash01(k, 3, seed) * 5), v: (1.5 + p * 7) * v, per: 4 + hash01(k, 4, seed) * 4, ph: hash01(k, 5, seed), p: p });
    }
  }
  function pxWaveDraw(D, t, hi, lo, a) {
    for (let k = 0; k < D.waves.length; k++) {
      const w = D.waves[k], u = dfCyc(t, w.per, w.ph); if (u > 0.72) continue;
      const s = Math.sin((u / 0.72) * Math.PI), len = Math.max(2, Math.round(w.len * s)), x = (((w.x - t * w.v) % VIRTUAL_W) + VIRTUAL_W) % VIRTUAL_W - len / 2;
      for (let j = 0; j < len; j++) { tmBlendWater(x + j, w.y, hi, a * s); if (w.p > 0.35 && j > 0 && j < len - 1) tmBlendWater(x + j + 1, w.y + 1, lo, a * s * 0.8); }
    }
  }
  // Vệt trăng / nắng lấp lánh trên nước, bám trục thẳng đứng dưới nguồn sáng
  function pxGlitter(t, cx, y0, y1, c, a, spread) {
    const st = Math.floor(t * 5);
    for (let y = y0; y <= y1; y++) {
      const sp = 3 + (y - y0) * spread;
      for (let k = 0; k < 3; k++) {
        if (hash01(y, k + st * 3, 11) < 0.42) continue;
        const x = cx + (hash01(y, k, st) - 0.5) * 2 * sp, len = 2 + ((y - y0) >> 4);
        for (let j = 0; j < len; j++) tmBlendWater(x + j, y, c, a * (1 - Math.abs(x - cx) / (sp * 1.5)));
      }
    }
  }
  function pxGlowPx(list, c0, c1, a) { for (let k = 0; k < list.length; k++) { const i = list[k]; if (dfTopL[i] === 0) dfBlendI(i, ((i % VIRTUAL_W) + ((i / VIRTUAL_W) | 0)) % 3 === 0 ? c1 : c0, a); } }
  function pxSmoke(t, x0, y0, o) {
    for (let k = 0; k < o.n; k++) {
      const u = dfCyc(t, o.per, k / o.n), x = x0 + Math.sin(u * 5 + k + t * 0.2) * 2.4 * u + u * o.dx, y = y0 - u * o.rise, r = u < 0.2 ? 1 : u < 0.62 ? 2 : 3;
      dfDisc(Math.round(x), Math.round(y), r, o.c, (1 - u) * o.a);
    }
  }
  // Lá rung: một cơn gió chung lướt theo x, chỉ đổi sắc cụm lá
  function pxLeafList(L, zz, y0, y1) {
    const a = []; for (let i = y0 * VIRTUAL_W; i < y1 * VIRTUAL_W; i++) if (L.z[i] === zz && (L.fl[i] & DF.TRANSL) && hash01(i % VIRTUAL_W, (i / VIRTUAL_W) | 0, 331) > 0.72) a.push(i);
    return a;
  }
  function pxRustle(list, t, wind, c, a) {
    const tq = Math.floor(t * 8) / 8 * 1.5 * wind;
    for (let k = 0; k < list.length; k++) {
      const i = list[k], y = (i / VIRTUAL_W) | 0, x = i - y * VIRTUAL_W;
      if (Math.sin(tq - x * 0.09 + y * 0.05 + (k % 7) * 0.12) > 0.62) dfBlendI(i, c, a);
    }
  }
  function pxWeather(D, t, wind, dark, o) {
    const pet = D.S.petal, dim = function (c) { return dark ? dfMixHex(c, 0x3a4270, 0.35) : c; };
    if (D.season === "winter") {
      for (let k = 0; k < 170; k++) {
        const near = k % 6 === 0, v = near ? 27 : 13 + hash01(k, 1, 601) * 9, y = (hash01(k, 2, 601) * 276 + t * v) % 276 - 3;
        const x = (((hash01(k, 3, 601) * 520 - t * (near ? 10 : 5) * wind + Math.sin(t * 0.9 + k) * 4) % 490) + 490) % 490 - 5;
        dfBlend(x, y, pet[k % 3], near ? 0.95 : 0.65); if (near) dfBlend(x + 1, y, pet[1], 0.75);
      }
      return;
    }
    if (D.season === "summer") {
      if (!dark) return;
      for (let k = 0; k < o.fly; k++) {
        const x = o.x0 + hash01(k, 1, 611) * (o.x1 - o.x0) + Math.sin(t * 0.37 + k * 2) * 12, y = o.y0 + hash01(k, 2, 611) * (o.y1 - o.y0) + Math.cos(t * 0.46 + k) * 6, p = Math.sin(t * 1.5 + k * 1.9);
        if (p < 0.1) continue;
        dfBlend(x, y, 0xf4ffb0, p); dfGlow(Math.round(x), Math.round(y), 4, 0xb6d65a, 0.2 * p);
      }
      return;
    }
    const n = D.season === "spring" ? 44 : 28;
    for (let k = 0; k < n; k++) {
      const v = 9 + hash01(k, 1, 621) * 8, span = 276, prog = hash01(k, 2, 621) * span + t * v, y = -3 + prog % span, gen = Math.floor(prog / span);
      const x = 500 - hash01(k, 3 + gen, 621) * 460 - (prog % span) * 0.6 * wind + Math.sin(t * 1.3 + k * 1.7) * 6, c = dim(pet[k % 3]), open = Math.floor(t * 4 + k) % 3;
      dfBlend(x, y, c, 0.95); if (open) dfBlend(x + 1, y + (open === 2 ? 1 : 0), c, 0.85);
      if (D.season === "autumn" && open === 1) dfBlend(x, y + 1, c, 0.9);
    }
  }
  function pxLamp(t, k) { return 1 + (hash01(Math.floor(t * 6), k, 401) - 0.5) * 0.08; }
  // Cụm cỏ / hoa cận cảnh: lá mảnh cong từ một gốc
  function pxTuft(L, x, y, n, h, seed, ramp, z, tip) {
    for (let k = 0; k < n; k++) {
      const a = (hash01(seed, k, 811) - 0.5) * 1.5, hh = h * (0.55 + hash01(seed, k, 813) * 0.45), c = ramp[1 + (k % (ramp.length - 1))];
      let ex = 0, ey = 0;
      for (let s = 0; s <= hh; s++) { const u = s / hh; ex = x + (k - n / 2) * 0.9 + a * u * u * hh * 0.75; ey = y - s; dfPut(L, ex, ey, u > 0.75 ? ramp[ramp.length - 1] : c, a * 0.5, -0.45, z, DF.OBJ); }
      if (tip && k % 2 === 0) { const f = tip[k % tip.length]; dfPut(L, ex, ey, f, 0, -0.5, z, DF.OBJ); dfPut(L, ex + 1, ey, f, 0.3, -0.4, z, DF.OBJ); dfPut(L, ex, ey - 1, f, 0, -0.7, z, DF.OBJ); }
    }
  }
  // Mái ngói / ván phẳng nhìn chếch: hàng ngói so le, sáng dần lên nóc
  function pxShingle(L, pts, ramp, z, o) {
    const y0 = pts[0][1], y1 = pts[2][1], C = o && o.C ? o.C : function (c) { return c; };
    dfFillPoly(pts, function (x, y) {
      const r = y - y0, row = Math.floor(r / 3), snow = o && o.snow && (r < (y1 - y0) - 1 - (hash01(x >> 1, 4, 821) > 0.5 ? 1 : 0));
      let c = r % 3 === 2 ? ramp[1] : (x + row * 3) % 6 === 0 ? ramp[1] : hash01(Math.floor((x + row * 3) / 6), row, 823) > 0.68 ? ramp[3] : ramp[2];
      if (r <= 0) c = ramp[3];
      if (snow) c = hash01(x >> 3, r >> 1, 825) > 0.74 ? TM_SNOW[2] : TM_SNOW[3];
      dfPut(L, x, y, C(c), o && o.nx || 0, -0.72, z, DF.OBJ);
    });
  }
  // Dải biển mây khép kín theo chiều ngang: cầu mây chồng lớp với depth buffer, trôi không lộ mối nối
  function pxCloudBank(h, seed, cols, n, r0, r1, base) {
    const W = VIRTUAL_W, s = dfSprite(W, h), zb = new Float32Array(W * h).fill(-1);
    for (let k = 0; k < n; k++) {
      const cx = ((k + hash01(k, 1, seed) * 0.8) / n) * W, j = hash01(k, 2, seed), r = r0 + (r1 - r0) * j * j, cy = base + (r1 - r) * 0.5 + hash01(k, 3, seed) * 7, near = hash01(k, 4, seed) * 9;
      for (let x = Math.ceil(cx - r * 1.35); x <= cx + r * 1.35; x++) {
        const dx = (x - cx) / (r * 1.35); if (Math.abs(dx) >= 1) continue;
        // mép trên bung thành nhiều múi nhỏ; độ sáng tính theo khoảng cách tới mép, không theo mặt cầu
        const puff = Math.abs(Math.sin(dx * 5.2 + k * 1.7)) * 0.17 + Math.abs(Math.sin(dx * 12 + k)) * 0.06, rise = Math.sqrt(1 - dx * dx) * (0.8 + puff);
        const z = (1 - Math.abs(dx)) * 2 + cy * 0.5 + near, wx = ((x % W) + W) % W;
        const m = r * 0.8, y0 = cy - (rise + dx * 0.16) * m, t0 = y0 + 0.2 * m, t1 = y0 + 0.5 * m, t2 = y0 + 0.95 * m;
        for (let y = Math.max(0, Math.ceil(cy - rise * m)), i = y * W + wx; y < h; y++, i += W) {
          if (z <= zb[i]) continue;
          zb[i] = z; const yy = y + ((x ^ y) & 1); // seam rung 1px
          s.p[i] = yy < t0 ? cols[0] : yy < t1 ? cols[1] : yy < t2 ? cols[2] : cols[3];
        }
      }
    }
    for (let x = 0; x < W; x++) { let on = false; for (let y = 0; y < h; y++) { const i = y * W + x; if (s.p[i] !== -1) on = true; else if (on || y > base + 8) s.p[i] = cols[3]; } }
    for (let i = 0; i < s.p.length; i++) if (s.p[i] !== -1) s.p[i] = dfToABGR(s.p[i]) | 0;
    return s;
  }
  function pxBankBlit(s, y0, off, shade) {
    const W = VIRTUAL_W; off = ((Math.round(off) % W) + W) % W;
    for (let y = 0; y < s.h && y + y0 < VIRTUAL_H; y++) for (let x = 0; x < W; x++) {
      const c = s.p[y * W + (x + off < W ? x + off : x + off - W)]; if (c === -1) continue;
      const i = (y + y0) * W + x; dfOut32[i] = c;
      if (shade) { const a = shade(x, y + y0); if (a > 0) dfBlendI(i, shade.c, a); }
    }
  }
  // Rèm cực quang: tia dọc, sáng nhất ở mép dưới, đổi màu theo độ cao
  function pxAurora(t, o) {
    for (let x = 0; x < VIRTUAL_W; x++) {
      const yc = o.y + 15 * Math.sin(x * 0.013 + t * 0.16) + 7 * Math.sin(x * 0.034 - t * 0.21 + 1), hh = o.h + 10 * Math.sin(x * 0.021 + t * 0.19);
      const ray = 0.55 + 0.45 * Math.sin(x * 0.17 + t * 0.5) * Math.cos(x * 0.041 - t * 0.3), fold = 0.35 + 0.65 * Math.max(0, Math.sin(x * 0.011 + t * 0.07 + o.ph));
      const top = Math.max(0, Math.floor(yc - hh)), bot = Math.floor(yc + 4);
      for (let y = top; y <= bot; y++) {
        const i = y * VIRTUAL_W + x; if (dfTopL[i] !== 0 || !(dfBG.fl[i] & DF.SKY)) continue;
        const v = (y - top) / (bot - top), lv = Math.floor((v < 0.86 ? v / 0.86 : (1 - v) / 0.14) * ray * fold * 4 + dfBay(x, y) * 0.6);
        if (lv > 0) dfAddI(i, v > 0.66 ? o.c[0] : v > 0.36 ? o.c[1] : o.c[2], Math.min(4, lv) * 0.25 * o.a);
      }
    }
  }
  function pxBankBlit2(s, y0, off) { // như pxBankBlit nhưng nằm sau layer 1
    const W = VIRTUAL_W; off = ((Math.round(off) % W) + W) % W;
    for (let y = 0; y < s.h && y + y0 < VIRTUAL_H; y++) for (let x = 0; x < W; x++) {
      const c = s.p[y * W + (x + off < W ? x + off : x + off - W)], i = (y + y0) * W + x;
      if (c !== -1 && dfTopL[i] === 0) dfOut32[i] = c;
    }
  }
  // Cây trụi mùa đông cho cây lớn: cành luôn vươn lên, tuyết chỉ đọng ở cành nằm ngang
  function pxBare(L, x, y, a, len, w, seed, z, bark) {
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
    tmLine(L, x, y, ex, ey, w, bark, -0.2, 0, z, DF.OBJ);
    if (len > 5 && Math.abs(Math.cos(a)) > 0.5) tmLine(L, x, y - 1, ex, ey - 1, 1, TM_SNOW[3], 0, -0.8, z, DF.OBJ);
    if (len < 4.6) return;
    const n = len > 13 ? 3 : 2;
    for (let k = 0; k < n; k++) {
      let b = a + (k - (n - 1) / 2) * (0.72 + hash01(seed, 1, 91) * 0.3) + (hash01(seed, k, 93) - 0.5) * 0.4; b = lerp(b, -Math.PI / 2, 0.2);
      pxBare(L, ex, ey, b, len * (0.6 + hash01(seed, k, 95) * 0.17), w > 3 ? w - 2 : w > 1 ? w - 1 : 1, seed * 3 + k + 1, z, bark);
    }
  }
  // Vân sam: tầng cành rủ, rìa răng cưa, trái sáng phải tối
  function pxSpruce(L, x, base, h, w, ramp, z, snow, seed, fl) {
    const tier = [], frac = []; // chia tầng dày dần xuống gốc
    for (let j = 0, k = 0, a = 0, len = 4; j < h + 12; j++) { if (j - a >= len) { a = j; k++; len = 4 + Math.floor(j / h * 6 + hash01(k, 7, seed) * 2); } tier.push(k); frac.push((j - a) / len); }
    for (let j = 0; j < h; j++) {
      const y = base - h + j, wmax = 1 + (j / h) * w * 1.08;
      for (let dx = -Math.ceil(wmax); dx <= wmax; dx++) {
        const ad = Math.abs(dx), jj = Math.max(0, Math.round(j - ad * 0.42 + (hash01(dx + 60, 3, seed) - 0.5) * 2.4)), f = frac[jj], k = tier[jj]; // cành rủ: mép tầng võng xuống hai bên
        if (ad > (0.5 + (jj / h) * w) * (0.66 + 0.46 * f) + (hash01(k, dx < 0 ? 1 : 2, seed) - 0.5) * 1.8) continue;
        const u = dx / (wmax + 0.5);
        let c = ramp[clamp((u > 0.2 ? 1 : 2) - (f > 0.7 ? 1 : 0) + (u < -0.12 && f < 0.45 ? 1 : 0), 0, 3)];
        if (snow && f < 0.4 && hash01((dx + 60) >> 1, k, seed + 5) > 0.25) c = u > 0.25 ? TM_SNOW[1] : TM_SNOW[3];
        tmPut(L, Math.round(x + dx), y, c, clamp(u * 0.85, -0.8, 0.8), f > 0.7 ? 0.3 : -0.35, z, fl || DF.OBJ);
      }
    }
    for (let y = base; y < base + 4; y++) for (let dx = -1; dx <= 1; dx++) tmPut(L, x + dx, y, 0x4a342c, dx * 0.4, 0, z, fl || DF.OBJ);
  }

  // --- SCENE 1: LAKESIDE CABIN (Hồ Rừng 4 Mùa) ---
  // Dãy núi tuyết soi xuống hồ; bờ phải có nhà gỗ, bếp lửa, cầu tàu. Cảnh phased: 4 mùa × (dawn | day | dusk | night).
  const LK = { HY: 173, FIRE: [318, 194], CAB: [388, 186], PIER: [214, 201], SUN: { dawn: [194, 108], day: [98, 34], dusk: [194, 104], night: [176, 46] } };
  const LK_DAY = {
    spring: [0x5fa6dc, 0x82bfe6, 0xa8d4ee, 0xcbe6f2, 0xe6f0ee], summer: [0x3a90d8, 0x5fabe4, 0x8ac6ee, 0xb8dff4, 0xdcf0f2],
    autumn: [0x6a9cc8, 0x8fb6d4, 0xb6cdd8, 0xdcdccc, 0xf2dcb4], winter: [0x7f9fc2, 0x9db8d2, 0xbccfe0, 0xd8e3ec, 0xeef0f2]
  };
  const LK_PHASE = {
    dawn: { sky: [0x42528e, 0x7676ac, 0xb094ba, 0xe4aeb0, 0xf9ceb0, 0xfee8c8], haze: 0xf2cbc0, li: [0xffb8a0, 0.42], sh: [0x6e70b0, 0.42], water: 0x7a8ab0, deep: 0x3c4a7c, l: [-0.86, -0.42], amb: [0.42, 0.4, 0.56], key: [1.02, 0.74, 0.62], clamp: 1.02 },
    day: { sky: null, haze: 0xd4e4ee, li: [0xffffff, 0.04], sh: [0x6a88b8, 0.1], water: 0x4f8fb0, deep: 0x1f5a7c, l: [-0.7, -0.62], amb: [0.46, 0.5, 0.6], key: [1.0, 0.92, 0.76], clamp: 1.05 },
    dusk: { sky: [0x1c1946, 0x3c2a66, 0x773d7a, 0xc05c6e, 0xf08c5a, 0xfcc678], haze: 0xb0607a, li: [0xff8c58, 0.55], sh: [0x46306a, 0.6], water: 0x6a3a64, deep: 0x24183e, l: [-0.92, -0.3], amb: [0.26, 0.2, 0.36], key: [0.98, 0.5, 0.32], clamp: 0.98 },
    night: { sky: [0x070d24, 0x0d1736, 0x14234a, 0x1e325e, 0x2b4572, 0x3c5a86], haze: 0x2f4874, li: [0x6a8ac8, 0.6], sh: [0x141f44, 0.74], water: 0x1a3058, deep: 0x0a1430, l: [-0.6, -0.76], amb: [0.16, 0.2, 0.34], key: [0.34, 0.44, 0.74], clamp: 0.98 }
  };
  const LK_PEAKS = [[126, 56, 0.8, 0.92], [252, 80, 0.86, 0.66], [404, 88, 0.62, 0.62], [48, 98, 0.72, 0.6], [318, 110, 0.6, 0.6], [476, 112, 0.5, 0.7], [-10, 120, 0.6, 0.62], [198, 137, 0.5, 0.48], [92, 134, 0.44, 0.5], [280, 138, 0.42, 0.46]];
  const lkTop = function (x) { return Math.round(x < 344 ? 199 - 14 * Math.pow(clamp((x - 284) / 60, 0, 1), 0.8) + Math.sin(x * 0.2) : 185 - (x > 424 ? (x - 424) * 0.09 : 0) + 0.8 * Math.sin(x * 0.12)); };
  const lkShore = function (x) { return Math.round(201 + Math.pow(clamp((x - 284) / 196, 0, 1), 1.15) * 42 + 2 * Math.sin(x * 0.09) + 1.2 * Math.sin(x * 0.23)); };

  DF_SCENES.lakeside = {
    seasonal: true, phased: true,
    bake: function (dark, season, phase) {
      const P = LK_PHASE[phase] || LK_PHASE.day, S = TM_SEASON[season] || TM_SEASON.spring, winter = season === "winter", OBJ = DF.OBJ, UNL = DF.UNLIT, HY = LK.HY;
      const D = { dark: dark, season: season, phase: phase, S: S, crowns: [] }, L = tmNewLayer(), night = phase === "night", sun = LK.SUN[phase] || LK.SUN.day;
      const dayTop = LK_DAY[season], sky = P.sky ? P.sky.map(function (c, k) { return dfMixHex(c, dayTop[Math.min(4, k)], 0.07); }) : dayTop.concat([dfMixHex(dayTop[4], 0xffffff, 0.3)]), HAZE = P.sky ? P.haze : dfMixHex(dayTop[3], 0xffffff, 0.2);
      const hz = function (f) { return function (c) { return dfMixHex(c, HAZE, f); }; }, LT = function (c) { return dfMixHex(c, P.li[0], P.li[1]); }, SH = function (c) { return dfMixHex(c, P.sh[0], P.sh[1]); };
      pxSky(L, HY - 1, sky);
      if (night) { pxDisc(L, sun[0], sun[1], 10, { moon: true, hi: 0xfbfcff, md: 0xe6ebf4, lo: 0xbccae4 }, 16, HY - 1); pxStars(L, D, 130, 305, 150, 0xc4d2f4, [sun[0], sun[1], 28]); } else {
        pxDisc(L, sun[0], sun[1], phase === "day" ? 8 : 10, phase === "day" ? { hi: 0xffffff, md: 0xfff4d0, lo: 0xfff0c0 } : phase === "dusk" ? { hi: 0xfff0b8, md: 0xffd078, lo: 0xffa860 } : { hi: 0xfffbe8, md: 0xffe6b8, lo: 0xffd4a8 }, phase === "day" ? 20 : 34, HY - 1);
        if (phase === "dusk") pxStars(L, D, 34, 305, 62, 0xd0b8e0, [0, 0, 1]); else D.stars = [];
      }

      // ---- Dãy núi: mỗi đỉnh có sống núi zigzag chia mặt sáng / mặt khuất, tuyết liếm xuống theo khe ----
      const f1 = hz(phase === "day" ? 0.36 : 0.26), rockL = f1(LT(0x93a0b8)), rockM = f1(LT(0x7c8aa6)), rockS = f1(SH(0x5c6a8c)), snL = f1(LT(0xffffff)), snS = f1(SH(0xaebfe0)), snowY = { spring: 122, summer: 104, autumn: 114, winter: 176 }[season], footC = hz(0.6)(winter ? snS : rockS);
      LK_PEAKS.forEach(function (p, pk) { // đỉnh cao vẽ trước, đỉnh thấp đứng trước che lên: ranh giới là sườn dốc chứ không phải vạch dọc
        const sd = pk % 2 ? 1 : -1, xa = Math.max(0, Math.floor(p[0] - (HY - p[1]) / p[2])), xb = Math.min(VIRTUAL_W - 1, Math.ceil(p[0] + (HY - p[1]) / p[3]));
        const gulT = new Float32Array(420); for (let w = 0; w < 420; w++) gulT[w] = Math.sin((w - 90) * 0.21 + pk * 2.3) + 0.45 * Math.sin((w - 90) * 0.47 + pk); // khe núi chạy song song sườn: tra bảng
        const spine = []; for (let d = 0; d < HY - p[1] + 8; d++) spine.push(p[0] + d * 0.17 * sd + 3.4 * Math.sin(d * 0.17 + pk * 1.7) + (hash01(d >> 2, pk, 309) - 0.5) * 3.2);
        for (let x = xa; x <= xb; x++) {
          const ad = Math.abs(x - p[0]), top = Math.round(p[1] + ad * (x < p[0] ? p[2] : p[3]) + 1.5 * Math.sin(x * 0.33 + pk) * Math.min(1, ad / 8) + 2.2 * Math.sin(x * 0.12 + pk * 2) * Math.min(1, ad / 14)), nz = (hash01(x >> 1, pk, 311) - 0.5) * 5;
          for (let y = top; y < HY; y++) {
            const d = y - p[1], xs = spine[d < 0 ? 0 : d], left = x < xs, q = Math.abs(x - xs);
            const gul = gulT[(q - d * 0.62 + 90) | 0] - (q < 3 ? 1 : 0) * (left ? -1 : 1), lit = left ? gul > -0.95 : gul > 1.12 && q > 4;
            const snow = y < snowY + (left ? 0 : -10) + gul * 8 + nz + (p[1] > 100 ? 5 : 0);
            tmPut(L, x, y, y > HY - 12 ? footC : snow ? (lit ? snL : snS) : lit ? (gul > 0.5 ? rockL : rockM) : rockS, 0, 0, 236, UNL);
          }
        }
      });
      // Rừng bờ xa: ba hàng vân sam rõ dần
      const pine = winter ? [0x2c4454, 0x3f5c68, 0x9db4c8, 0xe4edf5] : season === "autumn" ? [0x2f4440, 0x4a5c44, 0x8a7a42, 0xc08a44] : TM_PINE;
      [[0.62, 162, 7, 9, 231], [0.42, 168, 9, 12, 228], [0.22, HY, 11, 15, 224]].forEach(function (r, ri) {
        const C = pine.map(function (c, k) { return hz(r[0])(k < 2 ? SH(c) : LT(c)); });
        for (let x = 0; x < VIRTUAL_W; x++) for (let y = r[1] - 5 + Math.round(1.5 * Math.sin(x * 0.07 + ri)); y < Math.min(HY, r[1] + 7); y++) tmPut(L, x, y, C[0], 0, 0, r[4], UNL);
        for (let k = 0, x = -4; x < VIRTUAL_W + 4; k++) {
          const j = hash01(k, ri, 313), big = ri === 2 ? (x < 70 ? 1.75 - x * 0.008 : x > 300 ? 1.3 : 0.62 + 0.2 * Math.sin(x * 0.05)) : 1, h = Math.round((r[2] + j * r[3]) * big), b = r[1] + Math.round(1.5 * Math.sin(x * 0.07 + ri)), round = season !== "winter" && ri > 0 && hash01(k, ri, 315) > 0.74 && x > 60;
          const LF = round ? S.leaf.map(function (c) { return hz(r[0])(SH(dfMixHex(c, S.leaf[1], 0.3))); }) : null;
          if (round) { const rr = 3 + Math.round(j * 3); for (let y = -rr; y <= rr; y++) for (let dx = -rr; dx <= rr; dx++) if (dx * dx + y * y <= rr * rr + 1) tmPut(L, Math.round(x) + dx, b - 3 - rr + y, LF[dx + y < -rr * 0.5 ? 3 : dx + y > rr * 0.6 ? 1 : 2], 0, 0, r[4] - 1, UNL); } else for (let y = 0; y < h; y++) {
            const w = (y / h) * (2.2 + ri * 0.7) * Math.min(1.5, big) + ((y % 4) > 2 ? 0.8 : 0); for (let dx = -Math.round(w); dx <= Math.round(w); dx++) tmPut(L, Math.round(x) + dx, b - h + y, C[winter && y % 4 < 2 && dx <= 0 ? 3 : dx < 0 ? 2 : dx === 0 ? 1 : 0], 0, 0, r[4] - 1, UNL);
          }
          x += 3.4 + j * 3.4 + ri;
        }
      });

      // ---- Mặt hồ ----
      const wat = P.sky ? P.water : dfMixHex(P.water, dayTop[1], 0.3);
      for (let y = HY; y < VIRTUAL_H; y++) tmFlat(L, y, 0, VIRTUAL_W - 1, dfMixHex(wat, P.deep, Math.pow((y - HY) / 97, 0.8)), 240, DF.WATER | UNL);
      for (let x = 0; x < VIRTUAL_W; x++) tmPut(L, x, HY, hz(0.4)(SH(winter ? 0xe4edf5 : 0x6a6458)), 0, 0, 222, UNL);
      D.ice = [];
      if (winter) { // băng ăn dần từ bờ vào, giữa hồ còn nước trống
        const shY = []; for (let x = 0; x < VIRTUAL_W; x++) shY.push(lkShore(x));
        const iL = LT(0xe6f0f8), iM = LT(0xc4d8ea), iD = dfMixHex(LT(0xc4d8ea), SH(0xa8c0da), 0.4);
        for (let y = HY + 1, n0 = 0, drift = 0; y < VIRTUAL_H; y++) for (let x = 0; x < VIRTUAL_W; x++) {
          if (!(x & 1)) { n0 = 0.16 * Math.sin(x * 0.052 + y * 0.13) + 0.1 * Math.sin(x * 0.13 - y * 0.21 + 1); drift = Math.sin(x * 0.035 + y * 0.4) + 0.6 * Math.sin(x * 0.09 - y * 0.23); }
          const bank = x >= 284 ? y - shY[x] : Math.hypot((284 - x) * 0.5, Math.max(0, y - 201)), shore = Math.min((y - HY) / 52, Math.max(0, bank) / 42);
          const nz = n0 + (hash01(x >> 2, y >> 1, 317) - 0.5) * 0.06;
          if (!computeIceFrozen(shore, nz, 0.62)) continue;
          const i = y * VIRTUAL_W + x, rim = !computeIceFrozen(shore + 0.045, nz, 0.62); L.col[i] = rim ? iL : drift > 0.75 ? iL : drift < -0.8 ? iD : iM; L.fl[i] = UNL; L.z[i] = 239; D.ice.push(i);
        }
        for (let k = 0; k < 9; k++) { let x = 20 + hash01(k, 1, 319) * 430, y = 205 + hash01(k, 2, 319) * 58; for (let s = 0; s < 30; s++) { const i = Math.round(y) * VIRTUAL_W + Math.round(x); if (L.z[i] === 239) L.col[i] = iD; x += 1; y += (hash01(k, s >> 2, 321) - 0.5) * 1.4; if (x > 478 || y > 268 || y < 180) break; } }
      }

      // ---- Bờ phải ----
      const SUB = tmNewLayer(), C = SUB, CB = { x0: 276, y0: 170, x1: 479, y1: 252 }, GR = [S.moss[0], S.moss[1], S.moss[2], S.moss[3]];
      for (let x = 283; x < VIRTUAL_W; x++) {
        const top = lkTop(x), sh = lkShore(x), face = 3 + Math.round((x - 283) * 0.022);
        for (let y = top; y <= sh; y++) {
          const r = y - top, b = sh - y, px = 372 - (y - 188) * 1.6, path = y > 187 && Math.abs(x - px) < 4 + (y - 187) * 0.18, n = hash01((x + (y % 3) * 7) >> 3, y, 323);
          let c = path ? (winter ? 0xd4deea : n > 0.7 ? 0xb49a74 : 0xcab28a) : GR[r === 0 ? 3 : n > 0.84 ? 3 : n > 0.26 ? 2 : 1], ny = -0.8;
          if (b < face) { c = b === face - 1 ? GR[1] : b < 1 ? 0x3a3034 : hash01(x >> 2, y, 325) > 0.6 ? 0x7a6252 : 0x5e4a42; ny = b === face - 1 ? -0.2 : 0.35; }
          dfPut(C, x, y, c, 0, ny, 120, OBJ);
        }
        const h = hash01(x, 5, 327); if (h > 0.6 && !winter) dfPut(C, x, top - 1, GR[3], -0.2, -0.8, 120, OBJ);
        if (!winter && hash01(x, 9, 327) > 0.86) { const y = top + 2 + Math.floor(hash01(x, 8, 327) * (sh - top - 8)), f = [S.petal[0], S.shrub[3], S.petal[2]][x % 3]; dfPut(C, x, y, f, 0, -0.7, 119, OBJ); dfPut(C, x + 1, y, f, 0, -0.7, 119, OBJ); dfPut(C, x, y + 1, GR[1], 0, -0.4, 119, OBJ); }
      }
      dfOutline(C, dark ? 0x14142a : 0x2c2c34, 121, CB); dfMerge(L, C, CB);
      for (let k = 0; k < 11; k++) { const x = 288 + k * 18 + hash01(k, 1, 329) * 9; tmRock(L, x, lkShore(clamp(Math.round(x), 0, 479)) + 3, 4 + hash01(k, 2, 329) * 6, 3 + hash01(k, 3, 329) * 4, k, 112, winter); }

      // Vân sam sau nhà (chìm vào sương một nhịp) rồi hai cây lớn sát mép phải
      const sp = winter ? [0x1f3a40, 0x2f5250, 0x46706a, 0x6a9484] : TM_PINE;
      [[336, 60, 9, 0.22], [350, 78, 11, 0.16], [424, 74, 11, 0.2], [438, 96, 13, 0.1], [408, 62, 9, 0.24], [366, 58, 9, 0.26]].forEach(function (q, k) { pxSpruce(L, q[0], 184, q[1], q[2], sp.map(hz(q[3])), 170 - k, winter, 40 + k); });
      const TB = { x0: 276, y0: 50, x1: 479, y1: 206 }; tmReuse(SUB, CB);
      pxSpruce(SUB, 468, 186, 126, 18, sp, 118, winter, 51); pxSpruce(SUB, 449, 190, 88, 13, sp, 117, winter, 57);
      dfOutline(SUB, dark ? 0x0e1626 : 0x14282a, 119, TB); dfMerge(L, SUB, TB);

      // Bạch dương theo mùa
      tmReuse(SUB, TB); const bark = [0x8f8c94, 0xcfcac8, 0xf4f0ea];
      const birch = function (x, base, h, sd) {
        for (let j = 0; j < h * 0.86; j++) { const y = base - j, cx = x + Math.sin(j * 0.05 + sd) * 2.2, w = j < h * 0.4 ? 1 : 0.5; for (let dx = -w; dx <= w; dx += 0.5) dfPut(SUB, cx + dx, y, hash01(j >> 1, sd, 335) > 0.72 && dx > -0.6 ? 0x4a4248 : bark[dx < 0 ? 2 : dx > 0 ? 0 : 1], dx * 0.6, 0, 108, OBJ); }
        if (winter) { [[0.5, -1], [0.62, 1], [0.74, -1], [0.8, 1]].forEach(function (q, k) { pxBare(SUB, x, base - h * q[0], -Math.PI / 2 + q[1] * 0.75, h * 0.17, 1, sd + k, 108, 0x8f8a90); }); return; }
        [[0, -0.92, 0.17, 0.13], [-0.17, -0.76, 0.18, 0.12], [0.18, -0.72, 0.19, 0.12], [-0.08, -0.58, 0.2, 0.11], [0.12, -0.5, 0.15, 0.08]].forEach(function (q, k) { dfLeafCluster(SUB, x + q[0] * h, base + q[1] * h, q[2] * h, q[3] * h, sd * 7 + k * 3, S.leaf, 107, OBJ | DF.TRANSL); });
      };
      birch(300, 196, 72, 1); birch(328, 191, 58, 2);
      if (!winter) dfOutline(SUB, dark ? 0x161a2c : dfMixHex(S.leaf[0], 0x2a2430, 0.6), 109, TB); dfMerge(L, SUB, TB);

      // ---- Nhà gỗ: hồi nhà quay ra hồ, kính lớn, hiên ván ----
      tmReuse(SUB, TB); const K = SUB, cx = LK.CAB[0], by = LK.CAB[1], KB = { x0: 204, y0: 96, x1: 479, y1: 216 }, LOG = [0x5e3a2a, 0x80523a, 0xa06c4a, 0xbe8a60], RF = [0x33383f, 0x484f58, 0x5f6872, 0x7c868e], EM = dark ? OBJ | UNL | DF.EMIS : OBJ;
      for (let y = 118; y <= 172; y++) for (let x = 411; x <= 420; x++) { const cap = y < 121, m = y % 4 === 0 || (x + (y >> 2) * 3) % 5 === 0; dfPut(K, x, y, cap ? (winter ? TM_SNOW[3] : TM_STONE[4]) : m ? TM_STONE[1] : hash01((x + (y >> 2) * 3) / 5 | 0, y >> 2, 337) > 0.5 ? TM_STONE[3] : TM_STONE[2], x < 414 ? -0.6 : x > 417 ? 0.6 : 0, cap ? -0.7 : 0, 106, OBJ); }
      const gab = function (x) { return 112 + Math.abs(x - cx) * 1.12; };
      for (let x = cx - 33; x <= cx + 33; x++) for (let y = Math.round(gab(x)); y <= by - 3; y++) {
        const c = y % 5, edge = Math.abs(x - cx) > 30, under = y - gab(x);
        tmPut(K, x, y, edge ? LOG[(y >> 2) % 2 ? 1 : 3] : c === 0 ? LOG[0] : c === 1 ? LOG[3] : c === 4 ? LOG[1] : LOG[2], edge ? (x < cx ? -0.5 : 0.5) : 0, c === 1 ? -0.55 : c === 4 ? 0.5 : 0, 104, OBJ, under < 11 ? 0.75 : 0);
      }
      D.glass = [];
      const pane = function (test, x0, y0, x1, y1, mx, my) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (!test(x, y)) continue; const ed = !test(x - 1, y) || !test(x + 1, y) || !test(x, y - 1) || !test(x, y + 1), bar = ed || mx.indexOf(x) !== -1 || my.indexOf(y) !== -1; const v = (y - y0) / (y1 - y0), refl = ((x + y * 0.7) % 23 + 23) % 23 < 4; dfPut(K, x, y, bar ? 0xe8d8bc : dark ? (v < 0.4 ? 0xffdf9c : v < 0.8 ? 0xffc878 : 0xe89a50) : refl ? 0xd8ecf4 : v < 0.5 ? 0x9cc4dc : 0x7aa6c4, 0, 0, 101, bar ? OBJ : EM); if (!bar) D.glass.push(y * VIRTUAL_W + x); } };
      pane(function (x, y) { return Math.abs(x - cx) <= 15 && y >= 132 + Math.max(0, Math.abs(x - cx)) * 1.12 && y <= 153; }, cx - 15, 132, cx + 15, 153, [cx], []);
      pane(function (x, y) { return x >= cx - 25 && x <= cx - 6 && y >= 159 && y <= 179; }, cx - 25, 159, cx - 6, 179, [cx - 16], [169]);
      pane(function (x, y) { return x >= cx + 14 && x <= cx + 26 && y >= 160 && y <= 173; }, cx + 14, 160, cx + 26, 173, [cx + 20], [166]);
      for (let y = 158; y <= by - 3; y++) for (let x = cx - 1; x <= cx + 10; x++) { const f = x === cx - 1 || x === cx + 10 || y === 158; dfPut(K, x, y, f ? 0xe8d8bc : x % 4 === 0 ? 0x274a48 : 0x3a6a62, 0, 0, 100, OBJ); } dfPut(K, cx + 8, 171, 0xe8c060, 0, 0, 99, OBJ);
      for (let x = -14; x <= 14; x++) for (let s = 0; s < 1; s++) dfPut(K, cx + x, 156, LOG[1], 0, 0.4, 101, OBJ);
      for (let x = cx - 42; x <= cx + 42; x++) { // mái: ván diềm, ngói, tuyết dày
        const y0 = 104 + Math.abs(x - cx) * 1.12, L0 = x < cx;
        for (let r = 0; r < 9; r++) { const s = winter && r < 4; dfPut(K, x, y0 + r, s ? TM_SNOW[r < 2 ? 3 : 2] : r === 0 ? RF[3] : r < 6 ? RF[(r % 3 === 2 || (x + r * 2) % 7 === 0) ? 0 : L0 ? 2 : 1] : r === 6 ? 0xd8c2a0 : LOG[1], L0 ? -0.62 : 0.62, r < 6 ? -0.6 : 0.3, 98, OBJ); }
      }
      // Hiên trước: sàn, cột, lan can, bậc
      for (let x = cx - 37; x <= cx + 37; x++) { for (let r = 0; r < 3; r++) dfPut(K, x, by - 2 + r, winter && r === 0 ? TM_SNOW[3] : [LOG[3], LOG[1], LOG[0]][r], 0, r ? 0.3 : -0.85, 96, OBJ); if (x < cx - 4 || x > cx + 12) { dfPut(K, x, by - 11, LOG[3], 0, -0.7, 95, OBJ); if ((x + 60) % 4 === 0) for (let y = by - 10; y < by - 2; y++) dfPut(K, x, y, LOG[2], 0, 0, 95, OBJ); } }
      for (let k = 0; k < 3; k++) for (let x = cx - 3 - k; x <= cx + 11 + k; x++) { dfPut(K, x, by + 1 + k * 2, LOG[3], 0, -0.8, 94 - k, OBJ); dfPut(K, x, by + 2 + k * 2, LOG[0], 0, 0.3, 94 - k, OBJ); }
      tmBox(K, cx + 12, 160, cx + 12, 160, 0x3a3038, 0, 0, 97, OBJ); for (let y = 161; y < 165; y++) for (let x = 0; x < 2; x++) dfPut(K, cx + 12 + x - 0, y, dark ? 0xffd890 : 0xe8d8b0, 0, 0, 97, EM);
      // Đống củi
      for (let r = 0; r < 3; r++) for (let k = 0; k < 4 - r; k++) { const x0 = 335 + k * 6 + r * 3, y0 = 186 - r * 5; for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) { const d = Math.hypot(x - 2.5, y - 2.5); if (d < 3.2) dfPut(K, x0 + x, y0 + y, winter && y === 0 ? TM_SNOW[3] : d > 2.2 ? 0x6a442f : d > 1 ? 0xd0a276 : 0xb07c52, x / 6 - 0.4, y / 6 - 0.5, 95, OBJ); } }
      // Cầu tàu + cọc đèn
      const pr = LK.PIER; for (let x = pr[0]; x <= 296; x++) { const s = x % 6 === 0; for (let r = 0; r < 5; r++) dfPut(K, x, pr[1] + r, winter && r < 2 ? TM_SNOW[3 - r] : r === 4 ? 0x4a342c : s ? 0x6e4e38 : r === 3 ? 0x8a6648 : r === 0 ? 0xcaa47a : 0xb48c64, 0, r < 3 ? -0.85 : 0.4, 93, OBJ); }
      [218, 236, 254, 272].forEach(function (x) { for (let y = pr[1] + 5; y < pr[1] + 15; y++) { dfPut(K, x, y, 0x7a583e, -0.5, 0, 94, OBJ); dfPut(K, x + 1, y, 0x4a342c, 0.4, 0, 94, OBJ); } });
      D.posts = [216, 232, 248, 264, 280]; D.posts.forEach(function (x) { for (let y = pr[1] - 13; y < pr[1]; y++) dfPut(K, x, y, 0x6e4e38, -0.3, 0, 92, OBJ); for (let y = 0; y < 5; y++) for (let j = -2; j <= 2; j++) dfPut(K, x + j, pr[1] - 18 + y, y === 0 || Math.abs(j) === 2 || y === 4 ? 0x3a3440 : 0x8a8478, j / 4, 0, 92, OBJ); });
      // Ghế gỗ + vòng đá bếp lửa
      const fx = LK.FIRE[0], fy = LK.FIRE[1]; [[-16, 1], [15, -1]].forEach(function (q) { const x0 = fx + q[0]; for (let y = 0; y < 11; y++) for (let x = 0; x < 2; x++) dfPut(K, x0 + x - q[1] * (10 - y) * 0.3, fy - 10 + y, x ? 0x8a5a3e : 0xb88058, 0, 0, 91, OBJ); for (let x = 0; x < 9; x++) { dfPut(K, x0 + x * q[1], fy - 4, 0xc8946a, 0, -0.8, 90, OBJ); dfPut(K, x0 + x * q[1], fy - 3, 0x7a4e36, 0, 0.3, 90, OBJ); } for (let y = -2; y < 2; y++) dfPut(K, x0 + 8 * q[1], fy + y, 0x7a4e36, 0, 0, 90, OBJ); });
      for (let k = 0; k < 7; k++) { const a = k / 7 * 6.283; tmRock(K, fx + Math.cos(a) * 7, fy + 3 + Math.sin(a) * 2, 2.6, 3, k, 89 - (Math.sin(a) > 0 ? 1 : 0), winter); } tmLine(K, fx - 5, fy + 1, fx + 4, fy - 2, 2, 0x5a3a2a, 0, -0.2, 88, OBJ); tmLine(K, fx + 5, fy + 1, fx - 3, fy - 3, 2, 0x744c34, 0, -0.3, 88, OBJ);
      [[352, 197, 6, 4], [434, 188, 9, 7], [424, 190, 6, 5], [344, 199, 4, 3]].forEach(function (q, k) { dfLeafCluster(K, q[0], q[1], q[2], q[3], k + 95, S.shrub, 91, OBJ); });
      dfOutline(K, dark ? 0x15122a : 0x2c2228, 107, KB); dfMerge(L, K, KB);
      [[cx + 34, 36, 9], [306, 26, 6], [334, 14, 5], [452, 27, 9]].forEach(function (q) { for (let x = q[0]; x < q[0] + q[1] && x < VIRTUAL_W; x++) for (let y = lkTop(x); y < lkTop(x) + q[2]; y++) { const i = y * VIRTUAL_W + x; if (L.z[i] === 120 || L.z[i] === 119) L.sh[i] = 165; } });

      // Lau sậy, bông nến, lá súng
      const RD = winter ? [0x8a7a5c, 0xa8977a, 0xc8bba0] : season === "autumn" ? [0x8a6a38, 0xb48c48, 0xd8b468] : [S.moss[0], S.moss[1], S.moss[3]]; D.reeds = [];
      const FB = { x0: 0, y0: 218, x1: 479, y1: 269 }; tmReuse(K, KB);
      for (let x = 408; x < VIRTUAL_W; x++) { const top = Math.round(270 - Math.pow((x - 408) / 72, 1.2) * 15 + Math.sin(x * 0.3)); for (let y = top; y < VIRTUAL_H; y++) dfPut(K, x, y, GR[y === top ? 3 : y < top + 3 ? 2 : 1], -0.1, y < top + 3 ? -0.8 : -0.4, 82, OBJ); }
      for (let k = 0; k < 22; k++) { const left = k < 6, x = left ? 3 + k * 6 : 414 + (k - 6) * 4.2, h = left ? 15 + hash01(k, 1, 341) * 14 : 18 + hash01(k, 1, 341) * 24, a = (hash01(k, 2, 341) - 0.5) * 9, b = left ? 270 : 268 - (x - 408) * 0.16; for (let s = 0; s <= h; s++) { const u = s / h, xx = x + a * u * u; dfPut(K, xx, b - s, RD[1 + (k % 2)], -0.3, -0.3, 80, OBJ); if (u < 0.5) dfPut(K, xx + 1, b - s, RD[0], 0.4, 0, 80, OBJ); } if (k % 3 === 0) for (let s = 0; s < 7; s++) for (let j = 0; j < 2; j++) dfPut(K, x + a + j, b - h - 1 + s, j ? 0x5a3a28 : 0x8a5c3c, j - 0.4, 0, 79, OBJ); }
      dfOutline(K, dark ? 0x101a26 : 0x24332c, 83, FB); dfMerge(L, K, FB);
      if (season === "summer" || season === "spring") [[46, 238, 6], [60, 243, 5], [34, 247, 7], [386, 252, 6], [372, 258, 7], [74, 236, 4]].forEach(function (q, k) { for (let y = -2; y <= 2; y++) for (let x = -q[2]; x <= q[2]; x++) { const d = Math.hypot(x / q[2], y / 2.2); if (d > 1 || (x > 0 && Math.abs(y) < x * 0.16)) continue; dfPut(L, q[0] + x, q[1] + y, GR[y < 0 ? 3 : 2], 0, -0.9, 200, OBJ); } if (k % 2 === 0 && season === "summer") { [[-1, -3], [0, -4], [1, -3], [0, -3], [-2, -2], [2, -2]].forEach(function (p) { dfPut(L, q[0] + p[0], q[1] + p[1], p[1] < -3 ? 0xffe4ee : 0xf2a0c0, 0, -0.5, 199, OBJ); }); } });

      dfBakeAO(L, dark ? 0.5 : 0.4, { x0: 280, y0: 100, x1: 479, y1: 246 });
      const LB = dfBakeLight(L, { lx: P.l[0], ly: P.l[1], amb: P.amb, key: P.key, clamp: P.clamp });
      D.water = pxWaterList(L, HY, 269); D.ice = Int32Array.from(D.ice.filter(function (i) { return L.z[i] === 239; })); pxWaves(D, 345, winter ? 40 : 90, HY + 5, 266, 0.5);
      D.leaf = winter ? [] : pxLeafList(L, 107, 100, 176);
      const c0 = P.sky ? sky[5] : 0xffffff, cc = night ? [0x4a608e, 0x36497a, 0x283a68, 0x1e2e5a] : phase === "dusk" ? [0xffb47c, 0xe07c72, 0xa04c74, 0x6a3468] : phase === "dawn" ? [0xfff0dc, 0xf8ccbe, 0xd8a4b8, 0xb08cb4] : [c0, dfMixHex(sky[4], 0xffffff, 0.6), dfMixHex(sky[2], 0xffffff, 0.35), dfMixHex(sky[1], 0xffffff, 0.3)];
      D.clouds = []; for (let k = 0; k < 4; k++) { const w = 50 + Math.floor(hash01(k, 1, 347) * 54), h = 13 + Math.floor(hash01(k, 2, 347) * 10); D.clouds.push({ s: pxCloud(w, h, k + 61, cc, -0.5), x0: k * 150 + hash01(k, 3, 347) * 60, y: 12 + ((k * 3) % 4) * 17, v: 1.3 + hash01(k, 4, 347) * 1.5 }); }
      D.haze = HAZE; D.sun = sun; D.birds = DF_GULL.map(function (g) { return dfAscii(g, { O: phase === "day" ? 0x46566c : 0x3a2c4c }); });
      D.canoe = dfAscii(["O......................O", "OrO..................OrO", "OrrOOOOOOOOOOOOOOOOOOrrO", ".OrrwwrrrrrrrrrrrrwwrrO.", "..OrddddddddddddddddrO..", "...OOOOOOOOOOOOOOOOOO..."], { O: dark ? 0x1c1424 : 0x33222a, r: LT(dark ? 0x9a4438 : 0xc8503c), w: LT(0xf0dcb8), d: SH(0x8a3630) });
      const DU = { O: dark ? 0x14142a : 0x2c2a30, g: LT(dark ? 0x2f6a5a : 0x2f8a6a), w: LT(0xf2eee4), b: LT(0x8a6a50), d: SH(0x5a4438), y: 0xf0a838, k: LT(0xe8c25a) };
      D.duck = dfAscii(["..OOO......", ".OggggO....", "yOgOggO....", ".OwwwO...O.", ".ObbbbOOObO", ".ObbddddbbO", "..ObbbbbbO.", "...OOOOOO.."], DU); D.chick = dfAscii([".kkk..", "yOkk..", ".kkkkk", ".kkkk."], DU);
      return { layers: [LB], D: D, dark: dark };
    },

    frame: function (B, t, focusActive, habitDone) {
      const D = B.D, dark = B.dark, S = D.S, ph = D.phase, night = ph === "night", winter = D.season === "winter", boost = focusActive ? 1.22 : 1, wind = focusActive ? 0.6 : 1, n = Math.min(5, habitDone || 0), fk = 1 + (hash01(Math.floor(t * 8), 3, 401) - 0.5) * 0.22, HY = LK.HY, cx = LK.CAB[0], fx = LK.FIRE[0], fy = LK.FIRE[1], warm = [1, 0.68, 0.34], fire = dark || focusActive || winter;
      dfCompose(B.layers[0], 0);
      if (fire) dfLight(fx, fy - 4, dark ? 74 : 40, warm, (dark ? 1.55 : 0.6) * boost * fk);
      if (dark) { dfLight(cx - 14, 172, 56, warm, 1.0 * boost); dfLight(cx, 142, 36, warm, 0.7 * boost); dfLight(cx + 13, 163, 26, warm, 0.8 * boost); }
      const lamps = dark ? n + 1 : n; for (let k = 0; k < Math.min(5, lamps); k++) dfLight(D.posts[4 - k], 187, 24, warm, (dark ? 0.95 : 0.35) * boost);
      dfResolve();
      if (D.stars.length) pxTwinkle(D, t);
      if (night) { pxMeteor(t, 16, 210, 18); if (winter) pxAurora(t, { y: 64, h: 40, ph: 0.4, a: 0.42, c: [0x5cf0b4, 0x48c4dc, 0x9a78f0] }); }
      pxDrift(D.clouds, t, wind, night ? 0.7 : 0.92);
      if (!night) for (let k = 0; k < 4; k++) { const u = dfCyc(t, 50, 0.16); dfBlit(D.birds[Math.floor(t * 3.3 + k * 0.7) % 4 === 0 ? 1 : 0], -30 + u * 540 - k * 11 + (k === 2 ? 5 : 0), 104 - u * 44 + (k % 2 ? 6 : 0) + k * 2, { mask: function (i) { return dfBG.z[i] > 200; } }); }
      // Sương là là chân núi và mặt hồ; bình minh dày nhất
      const thick = ph === "dawn" ? 1.7 : ph === "day" ? 0.8 : 1.15;
      for (let b = 0; b < 3; b++) { const cy = [152, 166, 175][b], v = [2.4, -3.1, 4][b] * wind; for (let x = 0; x < 420; x++) { const q = x + t * v, d = Math.sin(q * 0.017 + b * 2.1) + 0.6 * Math.sin(q * 0.041 + b) + 0.25 * Math.sin(q * 0.12) - 0.2; if (d < 0.1) continue; const hh = Math.round((1 + d * 3.2) * thick); for (let y = cy - hh; y <= cy + 1; y++) { const i = y * VIRTUAL_W + x, z = dfBG.z[i]; if (z > [231, 224, 200][b] && z < 245) dfBlendI(i, D.haze, y === cy - hh ? 0.22 : 0.44); } } }
      pxRustle(D.leaf, t, wind, S.leaf[dark ? 2 : 4], dark ? 0.3 : 0.65);
      if (dark) { const fl = 0.05 * Math.sin(t * 0.7); for (let k = Math.floor(t * 2) % 5; k < D.glass.length; k += 5) dfBlendI(D.glass[k], 0xfff0c0, 0.18 + fl); dfGlow(cx - 14, 168, 17, 0xffa850, 0.09 * boost); dfGlow(cx, 144, 14, 0xffa850, 0.08 * boost); dfGlow(cx + 13, 163, 6, 0xffb860, 0.3 * boost); } else if (focusActive) for (let k = 0; k < D.glass.length; k++) dfBlendI(D.glass[k], 0xffd890, 0.55);
      for (let k = 0; k < Math.min(5, lamps); k++) { const x = D.posts[4 - k]; for (let y = 184; y < 187; y++) for (let j = -1; j <= 1; j++) dfPx(x + j, y, j || y !== 185 ? 0xffd07c : 0xfff4d0); dfGlow(x, 185, 7, 0xffa850, dark ? 0.26 * boost : 0.12); }
      pxSmoke(t, 415, 116, { n: focusActive || winter ? 11 : 8, per: 6.5, dx: 20 * wind, rise: 46, c: night ? 0x6a78a0 : ph === "dusk" ? 0xc890a0 : 0xf6f4f2, a: night ? 0.3 : 0.5 });

      // Bếp lửa: lưỡi lửa theo bậc giữ, tàn lửa bay
      if (fire) {
        const st = Math.floor(t * 9), H = focusActive ? 13 : 9;
        for (let k = -4; k <= 4; k++) { const h = Math.round(H * (1 - Math.abs(k) / 5.4) * (0.62 + 0.5 * hash01(k + 9, st, 351))); for (let y = 0; y < h; y++) { const u = y / h, x = fx + k * (1 - u * 0.45) + Math.sin(t * 5 + y * 0.5) * u; dfPx(x, fy - 1 - y, u > 0.72 ? 0xe0502c : u > 0.38 || Math.abs(k) > 2 ? 0xff9434 : u > 0.14 ? 0xffc850 : 0xfff2b8); } }
        dfGlow(fx, fy - 6, dark ? 17 : 11, 0xff8a34, (dark ? 0.2 : 0.12) * boost * fk);
        for (let k = 0; k < (focusActive ? 12 : 7); k++) { const u = dfCyc(t, 2.6 + (k % 3) * 0.5, k * 0.137), x = fx + Math.sin(u * 7 + k * 2) * 4 * u + (hash01(k, 1, 353) - 0.5) * 7 + u * 5 * wind; dfBlend(x, fy - 8 - u * 34, u < 0.5 ? 0xffd070 : 0xff7a34, 1 - u); }
      }

      // ---- Mặt hồ ----
      pxMirror(D.water, t, { line: HY + 1, stretch: 1.32, amp0: 0.3, amp1: 0.028, a: ph === "day" ? 0.72 : 0.8, fall: 0.0034 });
      if (winter) pxMirror(D.ice, 0, { line: HY + 1, stretch: 1.32, amp0: 0, amp1: 0, a: 0.2, fall: 0.001 });
      const hi = ph === "day" ? 0xf2fbff : ph === "dawn" ? 0xffecdc : ph === "dusk" ? 0xffc08a : 0x9ab4e8; pxWaveDraw(D, t, hi, dfMixHex(LK_PHASE[ph].deep, 0x101830, 0.2), ph === "day" ? 0.42 : 0.38);
      pxGlitter(t, D.sun[0], HY + (ph === "day" ? 34 : 4), 266, night ? 0xdce6ff : ph === "dusk" ? 0xffd890 : 0xfff4d4, ph === "day" ? 0.5 : 0.72, 0.3);
      if (fire && dark) for (let y = 206; y < 240; y++) if (hash01(y, Math.floor(t * 8), 5) > 0.35) { const w = 3 - ((y - 206) >> 4); for (let j = -w; j <= w; j++) tmBlendWater(fx - 14 + j + Math.round((hash01(y, Math.floor(t * 8), 6) - 0.5) * 3), y, 0xff9a48, 0.4 * (1 - (y - 206) / 36)); }
      const cy = 206 + (winter ? 0 : Math.round(0.8 * Math.sin(t * 1.2))), cxx = 238; for (let y = 0; y < 5; y++) for (let x = 2; x < 22; x++) tmBlendWater(cxx + x, cy + 6 + y, dark ? 0x2a1424 : 0x6a2c2c, 0.42 - y * 0.08); dfBlit(D.canoe, cxx, cy); for (let k = 0; k <= 8; k++) dfPx(cxx + 22 + k * 0.7, cy + 1 - k * 0.5 + Math.sin(k / 8 * 3.14) * 2, 0xd8c8a4);

      // Habit: đàn vịt nối đuôi (con mẹ rồi tới vịt con); đèn cầu tàu cũng sáng thêm từng chiếc
      if (n && !winter) {
        const u = dfCyc(t, 88, 0.1), dir = u < 0.5 ? -1 : 1, bx = u < 0.5 ? lerp(206, 66, u * 2) : lerp(66, 206, u * 2 - 1);
        for (let k = 0; k < n; k++) { const x = Math.round(bx - dir * (k ? 10 + k * 9 : 0)), y = 220 + Math.round(Math.sin(t * 1.5 + k * 1.1) * 0.6) + (k ? 4 + (k % 2) : 0), s = k ? D.chick : D.duck; for (let j = 0; j < s.h - 1; j++) for (let xx = 0; xx < s.w; xx++) { const c = s.p[(s.h - 1 - j) * s.w + (dir > 0 ? s.w - 1 - xx : xx)]; if (c !== -1) tmBlendWater(x + xx, y + s.h + j, c, 0.34 - j * 0.04); } dfBlit(s, x, y, { flip: dir > 0 }); for (let j = 1; j < (k ? 5 : 12); j++) { const ex = dir > 0 ? x - j : x + s.w + j; tmBlendWater(ex, y + s.h - 1 + (j >> 2), hi, 0.5 - j * 0.035); tmBlendWater(ex, y + s.h - 1 - (j >> 2), hi, 0.4 - j * 0.03); } }
      }
      const ju = dfCyc(t, 11, 0.3), jx = 96 + 60 * hash01(Math.floor(t / 11 + 0.3), 1, 357), jy = 216 + 30 * hash01(Math.floor(t / 11 + 0.3), 2, 357); // cá quẫy
      if (ju < 0.2 && !winter) { if (ju < 0.05) { const v = ju / 0.05; for (let k = 0; k < 5; k++) dfPx(jx + v * 10 + k, jy - Math.sin((v + k * 0.05) * 3.14) * 9, k < 2 ? 0xc8d4dc : 0x7a8a9a); } for (let r = 0; r < 2; r++) { const v = ju / 0.2 - r * 0.2; if (v > 0) for (let q = 0; q < 34; q++) { const a = q / 34 * 6.283; tmBlendWater(jx + 10 + Math.cos(a) * (2 + v * 17), jy + Math.sin(a) * (1 + v * 5), hi, (1 - v) * 0.6); } } }
      pxWeather(D, t, wind, dark, { fly: 18, x0: 250, x1: 474, y0: 170, y1: 246 });
    }
  };

  // --- SCENE 2: LIGHTHOUSE (Hải Đăng Gió Biển) ---
  // Mũi đá nhô ra biển: bậc thấp có nhà người gác đèn, bậc cao có hải đăng, thang gỗ xuống cầu tàu.
  const LH = { HY: 184, CX: 412, BASE: 157, LAMP: 51, WIN: [344, 163], JET: 240, JETY: 214, SUN: [104, 148], MOON: [150, 50] };
  const LH_SEASON = {
    spring: { day: [0x6fb2d6, 0x8cc5de, 0xaad6e4, 0xc8e4e6, 0xe4ebdf, 0xf6e6cc], night: [0x0a1230, 0x101a40, 0x182650, 0x233562, 0x324873, 0x45608a], seaD: 0x4f9db3, seaN: 0x16284e, haze: 0xd6e6e6, grass: [0x2c5a3a, 0x3f7a42, 0x62a04c, 0x92c460, 0xc4e080], fl: [0xf2a0bf, 0xffd6e4, 0xe67aa4] },
    summer: { day: [0x3f9fd6, 0x5fb6e0, 0x86cbe8, 0xaedeec, 0xd2ecea, 0xf0f0da], night: [0x061330, 0x0a1d42, 0x112b56, 0x1a3b68, 0x275079, 0x39678e], seaD: 0x2f93b0, seaN: 0x0f2a50, haze: 0xcfe8ea, grass: [0x23563c, 0x347544, 0x529a4c, 0x82be5a, 0xb4dc74], fl: [0x8a78d8, 0xb8a8f0, 0xf6e27a] },
    autumn: { day: [0x7fa9c4, 0x9fbccb, 0xc2cdca, 0xe0d6bf, 0xf2d6a6, 0xf8c98a], night: [0x100f2a, 0x19193c, 0x25254e, 0x35345e, 0x4a4168, 0x64506e], seaD: 0x5a8c9c, seaN: 0x1e2248, haze: 0xeadcc2, grass: [0x5a4a2e, 0x80683a, 0xa88a48, 0xccae5e, 0xe8d08a], fl: [0xd8643a, 0xf0a04a, 0xf6d27a] },
    winter: { day: [0x86a3bc, 0x9db6ca, 0xb6c9d7, 0xced9e2, 0xe2e6e8, 0xf2ebe2], night: [0x0a1526, 0x122238, 0x1c314b, 0x2a435f, 0x3c5974, 0x527089], seaD: 0x5d8298, seaN: 0x18304e, haze: 0xdde5ea, grass: [0x8fa4be, 0xb4c6da, 0xd6e2ee, 0xf0f6fb, 0xffffff], fl: [0xf0f6fb, 0xd6e2ee, 0xc93a42] }
  };
  const LH_WHITE = 0xefe7da, LH_RED = 0xc24a3e, LH_IRON = 0x3a3744, LH_IRON_L = 0x666072;
  function lhTop(x) { // mặt đồi: bậc nhà → dốc → bậc hải đăng
    const w = 1.4 * Math.sin(x * 0.071) + 0.9 * Math.sin(x * 0.19 + 1.3);
    if (x < 316) return Math.round(174 + (316 - x) * 0.55 + w);
    if (x < 370) return 173;
    if (x < 392) return Math.round(lerp(173, 157, 0.5 - 0.5 * Math.cos(((x - 370) / 22) * Math.PI)));
    if (x < 436) return 157;
    return Math.round(157 - (x - 436) * 0.12 + w);
  }
  const lhEdge = function (x) { return lhTop(x) + 7 + Math.round(2.4 * Math.sin(x * 0.11 + 1) + 1.6 * Math.sin(x * 0.31)) + (x > 440 ? Math.round((x - 440) * 0.3) : 0); };
  const lhFoot = function (x) { return x < 292 ? 212 : Math.round(212 + (x - 292) * 0.4 + 3 * Math.sin(x * 0.13) + 1.5 * Math.sin(x * 0.41)); };
  const lhLeft = function (y) { return 298 - Math.pow(Math.max(0, y - 176) / 36, 0.8) * 14 + 1.8 * Math.sin(y * 0.4) + 1.2 * Math.sin(y * 0.9); };

  DF_SCENES.lighthouse = {
    seasonal: true,
    bake: function (dark, season) {
      const S0 = LH_SEASON[season] || LH_SEASON.spring, winter = season === "winter", OBJ = DF.OBJ, UNL = DF.UNLIT;
      const S = Object.assign({}, TM_SEASON[season] || TM_SEASON.spring, S0);
      const L = tmNewLayer(), D = { dark: dark, season: season, S: S, crowns: [] }, sky = dark ? S.night : S.day;
      const HAZE = dark ? 0x32486f : S.haze, hz = function (f) { return function (c) { return dfMixHex(c, HAZE, f); }; };
      pxSky(L, LH.HY - 1, sky);
      if (dark) {
        pxDisc(L, LH.MOON[0], LH.MOON[1], 11, { moon: true, hi: 0xfbfcff, md: 0xe6ebf4, lo: 0xc0cce2 }, 17, LH.HY - 1);
        pxStars(L, D, 110, 215, 150, 0xc4d2f4, [LH.MOON[0], LH.MOON[1], 28]);
      } else pxDisc(L, LH.SUN[0], LH.SUN[1], 9, { hi: 0xfffdf0, md: 0xffefc4, lo: 0xffe2a8 }, 26, LH.HY - 1);

      // Mây chân trời: dải mây tích thấp sau đất liền
      const cc = dark ? [dfMixHex(sky[4], 0xb4c4ea, 0.18), sky[4], dfMixHex(sky[3], sky[4], 0.5), sky[3]] : [0xffffff, dfMixHex(sky[5], 0xffffff, 0.6), dfMixHex(sky[3], 0xffffff, 0.25), dfMixHex(sky[2], 0xffffff, 0.12)];
      [[168, 156, 96, 22, 3], [250, 146, 130, 34, 8], [14, 164, 74, 16, 5], [352, 150, 120, 30, 11]].forEach(function (q) {
        const s = pxCloud(q[2], q[3], q[4], cc.map(function (c) { return dfMixHex(c, sky[5], 0.3); }), -0.6);
        for (let k = 0; k < s.p.length; k++) if (s.p[k] !== -1) { const x = q[0] + k % s.w, y = q[1] + ((k / s.w) | 0); if (x < VIRTUAL_W && y < LH.HY) { const i = y * VIRTUAL_W + x; L.col[i] = s.p[k]; L.fl[i] = DF.CLOUD | UNL; L.z[i] = 246; } }
      });
      // Đất liền xa: hai lớp mũi đất + đảo nhỏ
      const land = pxNight(dfMixHex(S.grass[1], 0x6a7a90, 0.55), dark, 0.5);
      for (let x = 0; x < VIRTUAL_W; x++) {
        const a = 181 - 15 * Math.exp(-Math.pow((x - 268) / 46, 2)) - 9 * Math.exp(-Math.pow((x - 214) / 34, 2)) + 1.6 * Math.sin(x * 0.17);
        const b = 184 - 9 * Math.exp(-Math.pow((x - 58) / 30, 4)) * (1 + 0.12 * Math.sin(x * 0.4)) - (x > 230 ? 7 * Math.exp(-Math.pow((x - 300) / 40, 2)) : 0);
        for (let y = Math.round(a); y < LH.HY; y++) if (x > 150) tmPut(L, x, y, hz(0.62)(y - a < 2 + 1.5 * Math.sin(x * 0.5) ? dfMixHex(land, dark ? 0x8ea4d0 : 0xffffff, 0.22) : land), 0, 0, 236, UNL);
        for (let y = Math.round(b); y < LH.HY; y++) tmPut(L, x, y, hz(0.42)(y - b < 2 ? dfMixHex(land, dark ? 0x8ea4d0 : 0xfff2d8, 0.25) : y > LH.HY - 3 ? dfMixHex(land, 0x2a2a3c, 0.3) : land), 0, 0, 230, UNL);
      }
      for (let y = 166; y < 176; y++) { const w = y < 169 ? 0 : 1; for (let x = -w; x <= w; x++) tmPut(L, 52 + x, y, hz(0.36)(pxNight(y % 5 < 2 ? 0xc05a50 : 0xe8e0d6, dark, 0.45)), 0, 0, 229, UNL); }

      // Biển: sẫm dần về phía mắt nhìn
      const sea = dark ? S.seaN : S.seaD;
      for (let y = LH.HY; y < VIRTUAL_H; y++) {
        const v = (y - LH.HY) / 86, c = v < 0.03 ? dfMixHex(sea, HAZE, 0.5) : dfMixHex(dfMixHex(sea, HAZE, 0.26 * (1 - v)), dark ? 0x081226 : 0x1f5a74, v * 0.75);
        tmFlat(L, y, 0, VIRTUAL_W - 1, c, 240, DF.WATER | UNL);
      }

      // Cột đá ngoài khơi (sea stacks), có vòm
      const rk = function (f) { return PX_ROCK.map(hz(f)); };
      const stack = function (cx, base, w, h, f, z, sd, hole) {
        const R = rk(f);
        for (let y = base - h; y <= base; y++) {
          const v = (base - y) / h, hw = w * (0.55 + 0.45 * (1 - v)) * (v > 0.86 ? 1 - (v - 0.86) * 3.4 : 1) + 1.2 * Math.sin(y * 0.7 + sd);
          for (let x = Math.round(cx - hw); x <= cx + hw; x++) {
            if (hole && Math.hypot((x - cx - 2) / 4.5, (y - base + 1) / 10) < 1) continue;
            const u = (x - cx) / hw, cr = Math.sin(x * 0.9 + sd + y * 0.12) > 0.82;
            tmPut(L, x, y, y > base - 3 ? R[1] : v > 0.9 ? hz(f)(S.grass[2]) : cr ? R[1] : R[u < 0 ? 3 : 2], u < -0.1 ? -0.7 : 0.6, v > 0.9 ? -0.8 : 0.1 * Math.sin(y * 0.8), z, OBJ);
          }
        }
      };
      stack(206, 193, 6, 24, 0.42, 205, 1); stack(222, 196, 13, 33, 0.34, 202, 4, true);

      // Vách đá chính: các trụ đá đứng, mỗi trụ có mặt sáng / mặt khuất và bậc lệch nhau
      const C = tmNewLayer(), CB = { x0: 262, y0: 146, x1: 479, y1: 269 };
      const seg = []; for (let x = 262, k = 0; x < 560; k++) { const h0 = hash01(k, 1, 221), w = h0 < 0.4 ? 7 + Math.floor(h0 * 12) : 15 + Math.floor(h0 * 20); for (let j = 0; j < w; j++) seg.push([k, j / w, j]); x += w; }
      for (let x = 278; x < VIRTUAL_W; x++) {
        const top = x < 296 ? 176 : lhEdge(x), foot = lhFoot(x);
        for (let y = top; y <= foot && y < VIRTUAL_H; y++) {
          if (x < lhLeft(y)) continue;
          const q = seg[clamp(Math.round(x - 262 + (y - 160) * 0.1 + 3 * Math.sin(y * 0.09 + 1) + (hash01((y + 4) >> 4, 1, 243) - 0.5) * 9), 0, seg.length - 1)], id = hash01(q[0], 2, 221);
          const hh = 19 + Math.floor(id * 17), lyy = y + Math.floor(id * 60) + Math.round(1.6 * Math.sin(x * 0.17 + id * 9)), ly = ((lyy % hh) + hh) % hh, blk = hash01(q[0], Math.floor(lyy / hh), 245), left = q[1] < 0.3 + blk * 0.4;
          let c = PX_ROCK[(left ? 4 : 3) - (blk < 0.3 ? 1 : 0)], nx = left ? -0.62 : 0.6, ny = 0.05;
          if (q[2] === 0 && blk > 0.2) { c = PX_ROCK[1]; nx = 0.4; } else if (ly === 0 || ly === 1) { c = PX_ROCK[5]; ny = -0.8; nx *= 0.4; if (winter) c = TM_SNOW[3]; } else if (ly === hh - 1) { c = PX_ROCK[2]; ny = 0.6; } else if (hash01(q[0], (y / 5) | 0, 223) > 0.8) c = PX_ROCK[left ? 3 : 2];
          if (ly > 1 && ly < 4 && hash01(x >> 2, q[0], 227) > 0.86) c = winter ? TM_SNOW[2] : S.grass[1];
          const wet = foot - y; if (wet < 7) c = dfMixHex(c, 0x26303c, wet < 3 ? 0.62 : 0.4);
          tmPut(C, x, y, c, nx, ny, 120, OBJ, y - top < 4 ? 0.5 : 0);
        }
      }
      // Thảm cỏ trên mặt đồi + mép cỏ rủ
      for (let x = 290; x < VIRTUAL_W; x++) {
        const top = lhTop(x), edge = lhEdge(x), dr = hash01(x >> 1, 3, 229) > 0.66 ? 2 + Math.floor(hash01(x, 4, 229) * 4) : 0;
        for (let y = top; y <= edge + dr; y++) {
          const r = y - top, path = x > 328 && x < 412 && Math.abs(r - 4 - 1.2 * Math.sin(x * 0.12)) < 1.5, n = hash01((x + (y % 3) * 5) >> 2, y, 231);
          let c = y > edge ? S.grass[0] : path ? (winter ? 0xc4d0de : 0xcdb98e) : r === 0 ? S.grass[3] : S.grass[n > 0.8 ? 3 : n > 0.24 ? 2 : 1];
          if (y >= edge - 1 && y <= edge) c = S.grass[1];
          tmPut(C, x, y, c, 0, y >= edge ? 0.1 : -0.82, 118, OBJ);
        }
        const h = hash01(x, 5, 229);
        if (h > 0.45) dfPut(C, x, top - 1, S.grass[h > 0.8 ? 4 : 3], -0.2, -0.8, 118, OBJ);
        if (h > 0.86 && !winter) dfPut(C, x, top - 2, S.grass[4], -0.2, -0.8, 118, OBJ);
        if (hash01(x, 7, 229) > 0.88 && !(x > 318 && x < 432)) { const f = S.fl[x % 3]; dfPut(C, x, top - 2, f, 0, -0.7, 117, OBJ); dfPut(C, x + 1, top - 2, f, 0, -0.7, 117, OBJ); dfPut(C, x, top - 1, S.grass[2], 0, -0.6, 117, OBJ); }
      }
      dfOutline(C, dark ? 0x14142a : 0x2c2638, 121, CB); dfMerge(L, C, CB);
      [[276, 222, 13, 10, 2], [262, 225, 8, 6, 5], [297, 229, 12, 9, 7], [326, 240, 11, 8, 3], [250, 228, 5, 3, 1]].forEach(function (q) { tmRock(L, q[0], q[1], q[2], q[3], q[4], 112, winter); });

      const SUB = tmReuse(C, CB), KB = { x0: 226, y0: 18, x1: 478, y1: 236 };
      // Thang gỗ + cầu tàu
      for (let k = 0; k <= 15; k++) {
        const x = 303 - k * 1.5, y = 180 + k * 2.2;
        for (let j = -3; j <= 3; j++) { dfPut(SUB, x + j, y, 0xb08a60, 0, -0.8, 104, OBJ); dfPut(SUB, x + j, y + 1, 0x6e4e38, 0, 0.4, 104, OBJ); }
        if (k % 3 === 0) for (let j = 1; j < 7; j++) dfPut(SUB, x - 3, y - j, 0x8a6648, -0.4, 0, 103, OBJ);
        dfPut(SUB, x - 3, y - 6, 0xb08a60, 0, -0.6, 103, OBJ); dfPut(SUB, x - 4, y - 5, 0xb08a60, 0, -0.6, 103, OBJ);
      }
      for (let x = LH.JET; x <= 288; x++) { const s = x % 5 === 0; dfPut(SUB, x, LH.JETY, winter ? TM_SNOW[3] : s ? 0x8a6648 : 0xc09a6c, 0, -0.85, 102, OBJ); dfPut(SUB, x, LH.JETY + 1, s ? 0x6e4e38 : 0xa07a54, 0, -0.5, 102, OBJ); dfPut(SUB, x, LH.JETY + 2, 0x5a3f30, 0, 0.5, 102, OBJ); }
      [242, 254, 266, 278].forEach(function (x) { for (let y = LH.JETY + 3; y < LH.JETY + 12; y++) { dfPut(SUB, x, y, 0x6e4e38, -0.5, 0, 102, OBJ); dfPut(SUB, x + 1, y, 0x4a342a, 0.5, 0, 102, OBJ); } });
      for (let y = 196; y < LH.JETY; y++) dfPut(SUB, LH.JET + 2, y, LH_IRON_L, -0.3, 0, 101, OBJ);
      tmBox(SUB, LH.JET + 1, 192, LH.JET + 3, 195, dark ? 0xffd488 : 0xe8d9b0, 0, 0, 101, dark ? OBJ | UNL | DF.EMIS : OBJ); tmBox(SUB, LH.JET, 191, LH.JET + 4, 191, LH_IRON, 0, -0.6, 101, OBJ);

      // Nhà người gác đèn: khối chính + chái bếp
      const ROOF = [0x4a3038, 0x6e3f40, 0x8f4e48, 0xb06656], WALL = 0xeae0cc;
      tmBox(SUB, 359, 160, 370, 172, 0xd8cbb2, 0.2, 0, 114, OBJ, 0.35);
      for (let y = 157; y <= 172; y++) for (let x = 323; x <= 360; x++) {
        const plank = (y - 157) % 3 === 2, sh = y < 160 ? 0.8 : 0;
        tmPut(SUB, x, y, y > 170 ? 0x8c8494 : x < 325 || x > 358 ? 0xbfae92 : plank ? 0xd0c2a8 : WALL, x < 325 ? -0.4 : 0, plank ? 0.35 : 0, 114, OBJ, sh);
      }
      pxShingle(SUB, [[329, 143], [354, 143], [364, 157], [319, 157]], ROOF, 112, { snow: winter }); pxShingle(SUB, [[356, 153], [368, 153], [374, 160], [358, 160]], ROOF, 113, { snow: winter, nx: 0.2 });
      for (let y = 134; y <= 146; y++) for (let x = 349; x <= 354; x++) dfPut(SUB, x, y, y < 136 ? (winter ? TM_SNOW[3] : 0x5a4a4e) : (y % 3 === 0 || (x + (y / 3 | 0) * 2) % 4 === 0) ? 0x6e4c44 : 0x99655a, x < 351 ? -0.6 : 0.5, y < 136 ? -0.7 : 0, 111, OBJ);
      const lit = dark ? OBJ | UNL | DF.EMIS : OBJ;
      const win = function (x0, y0, w, h) { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const f = x === x0 || x === x0 + w - 1 || y === y0 || y === y0 + h - 1 || x === x0 + (w >> 1) || y === y0 + (h >> 1); dfPut(SUB, x, y, f ? 0xf8f2e6 : dark ? (y < y0 + h / 2 ? 0xffe0a0 : 0xffca78) : (x + y) % 5 === 0 ? 0xe2f1f4 : 0x8fb8c8, 0, 0, 111, f ? OBJ : lit); } };
      win(338, 161, 11, 8); win(327, 161, 7, 8); win(362, 163, 6, 6);
      tmBox(SUB, 351, 161, 356, 171, 0x376a6c, 0, 0, 111, OBJ); dfPut(SUB, 355, 166, 0xe8c060, 0, 0, 110, OBJ);
      for (let x = 337; x <= 349; x++) { dfPut(SUB, x, 170, 0x7a5236, 0, -0.4, 110, OBJ); if (!winter) dfPut(SUB, x, 169, x % 3 ? S.grass[2] : S.fl[x % 2], 0, -0.6, 110, OBJ); }
      [308, 312, 316].forEach(function (x) { for (let y = 167; y <= 176; y++) dfPut(SUB, x, y, 0xe9e2d4, -0.2, 0, 110, OBJ); }); for (let x = 306; x <= 319; x++) { dfPut(SUB, x, 169, 0xe9e2d4, 0, -0.4, 110, OBJ); dfPut(SUB, x, 173, 0xcfc6b6, 0, 0, 110, OBJ); }

      // Hải đăng
      const cx = LH.CX, base = LH.BASE, top = 66; D.tower = [];
      for (let y = top; y <= base; y++) {
        const u = (base - y) / (base - top), hw = Math.round(15 - 6.4 * Math.pow(u, 0.8)), band = Math.floor((base - y) / 13.2) % 2;
        for (let x = -hw; x <= hw; x++) {
          const course = (base - y) % 4 === 3, brick = course || (x + (((base - y) >> 2) & 1) * 4 + 40) % 8 === 0;
          let c = band ? LH_RED : LH_WHITE; if (brick && Math.abs(x) < hw - 1 && hash01((x + 60) >> 3, y >> 2, 233) > 0.45) c = dfMixHex(c, band ? 0x7a2a2c : 0xb8a894, 0.4);
          if (y > base - 5) c = PX_ROCK[4];
          tmPut(SUB, cx + x, y, c, (x / hw) * 0.92, -0.04, 108, OBJ, y < top + 5 ? 0.7 : 0);
        }
      }
      [142, 125, 108, 92, 77].forEach(function (wy, k) { // cửa sổ tháp: habit thắp dần từ dưới lên
        const ox = k % 2 ? 2 : -3, px = [];
        for (let y = -1; y < 6; y++) for (let x = -1; x <= 3; x++) { const f = x < 0 || x > 2 || y < 0 || y > 4; if (y === -1 && (x < 0 || x > 2)) continue; tmPut(SUB, cx + ox + x, wy + y, f ? 0x8a7f86 : 0x2a2b3c, 0, y === 5 ? -0.7 : 0, 106, OBJ); if (!f) px.push((wy + y) * VIRTUAL_W + cx + ox + x); }
        D.tower.push({ px: px, x: cx + ox + 1, y: wy + 2 });
      });
      for (let y = base - 13; y <= base; y++) for (let x = -5; x <= 5; x++) { const r = y - base + 13; if (r < 3 && Math.abs(x) > 2 + r) continue; const f = Math.abs(x) > 3 || r < 2; tmPut(SUB, cx + x, y, f ? 0x8c8494 : x === 0 ? 0x43302a : 0x6b4834, 0, r < 1 ? -0.7 : 0, 105, OBJ); }
      for (let k = 0; k < 2; k++) tmBox(SUB, cx - 7 - k * 2, base + 1 + k, cx + 7 + k * 2, base + 1 + k, PX_ROCK[5 - k], 0, -0.7, 105, OBJ);
      // Hành lang, buồng đèn, vòm
      for (let x = -14; x <= 14; x++) { tmPut(SUB, cx + x, 62, winter ? TM_SNOW[3] : LH_IRON_L, 0, -0.8, 104, OBJ); tmPut(SUB, cx + x, 63, LH_IRON, 0, 0.1, 104, OBJ); tmPut(SUB, cx + x, 64, LH_IRON, 0, 0.6, 104, OBJ); if (Math.abs(x) < 12) tmPut(SUB, cx + x, 65, LH_IRON, 0, 0.7, 104, OBJ); }
      for (let x = -14; x <= 14; x++) { dfPut(SUB, cx + x, 56, LH_IRON_L, 0, -0.6, 102, OBJ); if ((x + 14) % 4 === 0) for (let y = 57; y < 62; y++) dfPut(SUB, cx + x, y, LH_IRON, 0, 0, 102, OBJ); }
      for (let y = 42; y <= 61; y++) for (let x = -8; x <= 8; x++) {
        const post = Math.abs(x) === 8 || x === -4 || x === 4 || y < 43 || y > 59 || y === 51, dy = y - 50, core = x * x * 1.6 + dy * dy < 22;
        if (post && !(core && y === 51)) { dfPut(SUB, cx + x, y, LH_IRON, x / 10, 0, 103, OBJ); continue; }
        dfPut(SUB, cx + x, y, dark ? (core ? 0xfffbe6 : 0xffe39c) : core ? 0xffe8a8 : (x + y) % 6 === 0 ? 0xf4fcfc : 0xb4dbe4, x / 9, 0, 103, dark || core ? OBJ | UNL | DF.EMIS : OBJ);
      }
      for (let y = 31; y <= 41; y++) { const v = (41 - y) / 10, hw = Math.round(10 * Math.sqrt(Math.max(0, 1 - v * v * 0.92))); for (let x = -hw; x <= hw; x++) dfPut(SUB, cx + x, y, winter && y < 37 + (x & 1) ? TM_SNOW[3] : Math.abs(x) === Math.round(hw * 0.5) ? 0x92342e : LH_RED, x / (hw + 1), -0.35 - v * 0.5, 101, OBJ); }
      tmBox(SUB, cx - 1, 28, cx + 1, 30, LH_IRON_L, 0, -0.4, 101, OBJ); for (let y = 20; y < 28; y++) dfPut(SUB, cx, y, LH_IRON, 0, 0, 101, OBJ);
      for (let x = -3; x <= 4; x++) dfPut(SUB, cx + x, 23, x > 2 ? 0xd8b050 : LH_IRON_L, 0, -0.4, 101, OBJ);
      if (!winter) dfLeafCluster(SUB, 380, 169, 7, 5, 5, S.shrub, 100, OBJ); else dfLeafCluster(SUB, 380, 169, 7, 5, 5, S.shrub, 100, OBJ);
      dfLeafCluster(SUB, 436, 155, 8, 6, 9, S.shrub, 100, OBJ);
      dfOutline(SUB, dark ? 0x17142a : 0x2e2430, 115, KB); dfMerge(L, SUB, KB);
      const T = tmReuse(SUB, KB), TB = { x0: 420, y0: 90, x1: 479, y1: 172 };
      tmPine(T, 463, 156, 1.35, winter, 99, 5); dfOutline(T, dark ? 0x131a2c : 0x1e2c2c, 100, TB); dfMerge(L, T, TB);
      // Bóng đổ dài sang phải của nhà, tháp, cây
      [[366, 26, 3], [LH.CX + 14, 40, 5], [470, 14, 4]].forEach(function (q) { for (let x = q[0]; x < q[0] + q[1] && x < VIRTUAL_W; x++) for (let y = lhTop(x); y < lhTop(x) + q[2] + 2; y++) { const i = y * VIRTUAL_W + x; if (L.z[i] === 118) L.sh[i] = 175; } });

      // Tiền cảnh: triền cỏ gần, góc phải-dưới
      const F = tmReuse(T, TB), FB = { x0: 380, y0: 214, x1: 479, y1: 269 };
      const fgTop = function (x) { return Math.round(268 - Math.pow(clamp((x - 392) / 88, 0, 1), 1.25) * 30 + 1.4 * Math.sin(x * 0.2)); };
      for (let x = 392; x < VIRTUAL_W; x++) for (let y = fgTop(x); y < VIRTUAL_H; y++) { const r = y - fgTop(x), n = hash01((x + y * 2) >> 2, y >> 1, 239); dfPut(F, x, y, S.grass[r === 0 ? 4 : r < 3 ? 3 : n > 0.7 ? 2 : r < 12 ? 2 : 1], -0.1, r < 3 ? -0.85 : -0.5, 80, OBJ); }
      for (let k = 0; k < 13; k++) { const x = 402 + k * 6 + Math.floor(hash01(k, 1, 241) * 5); pxTuft(F, x, fgTop(x) + 2, 5, 9 + hash01(k, 2, 241) * 9, k, winter ? [0x7d8ea6, 0x9fb2ca, 0xc6d4e4] : S.grass.slice(1), 78, winter ? null : S.fl); }
      dfOutline(F, dark ? 0x101a26 : 0x24382e, 82, FB); dfMerge(L, F, FB);

      dfBakeAO(L, dark ? 0.5 : 0.4, { x0: 236, y0: 128, x1: 479, y1: 246 });
      const LB = dfBakeLight(L, dark
        ? { lx: -0.66, ly: -0.72, amb: [0.16, 0.2, 0.34], key: [0.36, 0.46, 0.76], clamp: 0.98 }
        : { lx: -0.86, ly: -0.5, amb: [0.44, 0.47, 0.58], key: S.keyD.map(function (k, j) { return k * [1.1, 1, 0.86][j]; }), clamp: 1.05 });

      D.water = pxWaterList(L, LH.HY, 269); pxWaves(D, 251, 120, LH.HY + 4, 268, 1);
      D.foam = []; // mép nước chạm đá
      for (let y = 200; y < 269; y++) for (let x = 236; x < 440; x++) { const i = y * VIRTUAL_W + x; if ((L.fl[i] & DF.WATER) && ((L.fl[i + 1] | L.fl[i - 1] | L.fl[i - VIRTUAL_W]) & OBJ) && !(L.z[i - VIRTUAL_W] === 102)) D.foam.push(i); }
      D.clouds = [];
      for (let k = 0; k < 4; k++) { const w = 46 + Math.floor(hash01(k, 1, 253) * 52), h = 13 + Math.floor(hash01(k, 2, 253) * 11); D.clouds.push({ s: pxCloud(w, h, k + 20, cc), x0: k * 148 + hash01(k, 3, 253) * 50, y: 20 + ((k * 3) % 4) * 26, v: 1.6 + hash01(k, 5, 253) * 1.8 }); }
      const SA = dark ? 0xb6c2de : 0xfbf6ea, SB = dark ? 0x8a98bc : 0xe2d8c6;
      const boat = function (hull) { return dfAscii(["......F....", "......M....", ".....SM....", ".....SMB...", "....SSMB...", "...SSSMBB..", "...SSSMBB..", "..SSSSMBBB.", ".SSSSSMBBB.", "......M....", "HHHHHHHHHHH", ".HhhhhhhhH.", "..HHHHHHH.."], { S: SA, B: SB, M: 0x4a3a34, F: 0xd84a3e, H: hull, h: dfMixHex(hull, 0xffffff, 0.25) }); };
      D.boats = [0x7a3a34, 0x2f5a78, 0x5a6a3a, 0x8a5a2e, 0x54407a, 0x2f6e66].map(function (c) { return boat(dark ? dfMixHex(c, 0x141a34, 0.4) : c); });
      D.dinghy = dfAscii(["O..............O", "OwO..........OwO", "OrwwwwwwwwwwwwrO", ".OrrrrrrrrrrrrO.", "..OddddddddddO..", "...OOOOOOOOOO..."], { O: 0x2c2028, w: dark ? 0xa8a4b4 : 0xf0e6d2, r: dark ? 0x7a3438 : 0xc04a40, d: dark ? 0x4e2430 : 0x8a3430 });
      D.gulls = DF_GULL.map(function (g) { return dfAscii(g, { O: dark ? 0x93a2c4 : 0xffffff }); });
      D.gullD = DF_GULL.map(function (g) { return dfAscii(g, { O: 0x4a5a6c }); });
      return { layers: [LB], D: D, dark: dark };
    },

    frame: function (B, t, focusActive, habitDone) {
      const D = B.D, dark = B.dark, S = D.S, cx = LH.CX, boost = focusActive ? 1.22 : 1, wind = focusActive ? 0.6 : 1, n = Math.min(5, habitDone || 0), fk = pxLamp(t, 1);
      const ang = (t * Math.PI * 2) / (focusActive ? 15 : 10), ca = Math.cos(ang), sa = Math.sin(ang);
      dfCompose(B.layers[0], 0);
      const warm = [1, 0.72, 0.4];
      if (dark) {
        dfLight(cx, LH.LAMP + 4, 62, [1, 0.86, 0.56], (1.2 + 0.5 * Math.max(0, sa)) * boost);
        dfLight(LH.WIN[0], 166, 44, warm, 1.15 * boost * fk); dfLight(LH.JET + 2, 196, 34, warm, 1.1 * boost * fk);
        for (let k = 0; k < n; k++) dfLight(D.tower[k].x, D.tower[k].y, 20, warm, 0.7 * boost);
        dfLight(cx, 152, 24, warm, 0.6 * boost);
      } else { dfLight(cx, LH.LAMP, 26, [1, 0.9, 0.66], 0.4 * boost); if (focusActive) dfLight(LH.WIN[0], 166, 30, warm, 0.5 * fk); }
      dfResolve();
      if (dark) { pxTwinkle(D, t); pxMeteor(t, 19, 214, 26); }
      pxDrift(D.clouds, t, wind, dark ? 0.8 : 0.95);

      // Hai chùm đèn quét đối nhau: chiếu vào trời, mây và mặt biển, vật gần che lại
      for (let b = 0; b < 2; b++) {
        const c = b ? -ca : ca, dir = c >= 0 ? 1 : -1, ac = Math.abs(c), len = 30 + 290 * ac, a0 = (dark ? 0.05 + 0.26 * ac : 0.015 + 0.05 * ac) * boost, tilt = (b ? -sa : sa) * 0.1;
        for (let d = 9; d < len; d++) {
          const x = cx + dir * d; if (x < 0 || x >= VIRTUAL_W) break;
          const hw = 1.4 + d * 0.075, my = LH.LAMP + d * tilt, f = a0 * Math.pow(1 - d / len, 0.7);
          for (let y = Math.round(my - hw); y <= my + hw; y++) { if (y < 0 || y >= VIRTUAL_H) continue; const i = y * VIRTUAL_W + x; if (dfBG.z[i] > 200) dfAddI(i, 0xffefc0, f * (Math.abs(y - my) < hw * 0.45 ? 1 : 0.5)); }
        }
      }
      if (n) for (let k = 0; k < n; k++) pxGlowPx(D.tower[k].px, dark ? 0xffd488 : 0xffe0a0, dark ? 0xf4b058 : 0xffcf80, 0.95);
      dfGlow(cx, LH.LAMP, dark ? 17 : 9, 0xffd890, (dark ? 0.26 : 0.12) * boost);
      if (sa > 0.7) dfGlow(cx, LH.LAMP, Math.round(8 + 15 * Math.pow((sa - 0.7) / 0.3, 2)), 0xfff2c8, dark ? 0.5 : 0.2);
      if (dark) { dfGlow(LH.WIN[0], 165, 9, 0xffa850, 0.14 * boost); dfGlow(LH.JET + 2, 194, 8, 0xffa850, 0.24 * boost * fk); }

      // Thuyền buồm: 1 chiếc luôn có, mỗi habit thêm một chiếc
      const boatAt = [];
      for (let k = 0; k <= n; k++) {
        const s = D.boats[k], x = ((k * 71 + 118 + t * (1.4 + k * 0.23) * wind) % 330) - 16, y = 187 + ((k * 5) % 9) + Math.round(0.6 * Math.sin(t * 1.3 + k * 2));
        boatAt.push([s, x, y]);
      }
      boatAt.sort(function (p, q) { return p[2] - q[2]; });
      pxMirror(D.water, t, { line: LH.HY, stretch: 1.75, amp0: 0.6, amp1: 0.055, a: 0.56, fall: 0.0042 });
      pxWaveDraw(D, t, dark ? 0x7f9ad0 : 0xf2fbfa, dark ? 0x0d1a38 : 0x2c7088, dark ? 0.4 : 0.55);
      pxGlitter(t, dark ? LH.MOON[0] : LH.SUN[0], LH.HY + 1, 266, dark ? 0xdce6ff : 0xfff4d0, dark ? 0.6 : 0.8, 0.42);
      const zOK = function (i) { return dfBG.z[i] > 206; };
      for (let k = 0; k < boatAt.length; k++) {
        const q = boatAt[k], h = q[0].h;
        for (let y = 0; y < h; y++) for (let x = 0; x < q[0].w; x++) { const c = q[0].p[(h - 1 - y) * q[0].w + x]; if (c !== -1) tmBlendWater(q[1] + x + Math.round(Math.sin(t * 1.6 + y) * 0.6), q[2] + 1 + y, c, 0.36 - y * 0.02); }
        dfBlit(q[0], q[1], q[2] - h + 1, { mask: zOK });
        if (dark) { dfAdd(q[1] + 6, q[2] - 3, 0xffc878, 0.9); for (let y = 2; y < 9; y++) if ((y + Math.floor(t * 4)) % 3) tmBlendWater(q[1] + 6, q[2] + y, 0xffb860, 0.5 - y * 0.05); }
      }
      // Sóng vỗ chân đá: nhịp dâng chung
      const surge = 0.5 + 0.5 * Math.sin(t * 1.15), foam = dark ? 0x9db4e0 : 0xffffff;
      for (let k = 0; k < D.foam.length; k++) {
        const i = D.foam[k], x = i % VIRTUAL_W, a = 0.35 + 0.55 * Math.sin(t * 1.15 + x * 0.08); if (a < 0.1) continue;
        dfBlendI(i, foam, a); for (let j = 1; j < 2 + surge * 3; j++) { tmBlendWater(x - j, (i / VIRTUAL_W | 0) + (j >> 1), foam, a * (0.6 - j * 0.12)); }
      }
      const sp = dfCyc(t, 5.46, 0.2); // bụi nước tung ở mũi đá
      if (sp < 0.2) for (let k = 0; k < 16; k++) { const u = sp / 0.2, vx = (hash01(k, 1, 261) - 0.7) * 20, vy = 12 + hash01(k, 2, 261) * 16; dfBlend(272 + vx * u, 214 - vy * u + 22 * u * u, foam, (1 - u) * 0.8); dfBlend(273 + vx * u, 214 - vy * u + 22 * u * u, foam, (1 - u) * 0.5); }
      const by = 217 + Math.round(0.9 * Math.sin(t * 1.4)); dfBlit(D.dinghy, 247, by);
      for (let k = 0; k < 4; k++) for (let x = 1; x < 15; x++) tmBlendWater(247 + x, by + 6 + k, dark ? 0x4a2430 : 0x8a3a36, 0.32 - k * 0.07);
      for (let k = 0; k <= 6; k++) dfPx(244 + k * 0.6, 215 + k * 0.7 + Math.sin(k / 6 * 3.14) * 2, 0xd8c8a4);

      pxSmoke(t, 352, 132, { n: focusActive ? 11 : 8, per: 6, dx: 17 * wind, rise: 40, c: dark ? 0x6d7a9e : 0xffffff, a: dark ? 0.32 : 0.55 });
      const G = dark ? D.gulls : D.gulls, gm = function (i) { return dfBG.z[i] > 206; };
      const gp = [[LH.CX - 66 + 42 * Math.cos(t * 0.33), 96 + 14 * Math.sin(t * 0.33)], [270 + 56 * Math.cos(t * 0.24 + 2), 126 + 10 * Math.sin(t * 0.48 + 1)], [((t * 11) % 560) - 40, 74 + 6 * Math.sin(t * 0.8)]];
      for (let k = 0; k < 3; k++) { const f = Math.floor(t * 3.6 + k * 1.7) % 5 === 0 ? 1 : 0; dfBlit(G[f], gp[k][0], gp[k][1], { mask: gm }); if (!dark) dfBlit(D.gullD[f], gp[k][0], gp[k][1] + 1, { mask: gm, alpha: 0.35 }); }
      if (dark) dfAdd(cx, 20, 0xff5040, Math.sin(t * 2.2) > 0.4 ? 0.9 : 0.1);
      pxWeather(D, t, wind, dark, { fly: 10, x0: 390, x1: 474, y0: 206, y1: 262 });
    }
  };

  // --- SCENE 3: RAINY BUS STOP (Trạm Chờ Mưa) ---
  // Phố nhỏ sau mưa: skyline mờ → đường sắt trên cao → dãy tiệm → trạm chờ → mặt đường ướt soi lại tất cả. Mùa đông mưa thành tuyết.
  const RN = { LAMP: [152, 112], POST: [396, 178], VEND: [438, 180], FLOOR: 213, STRIP: 147, CAFE: [356, 182] };
  const RN_SEASON = {
    spring: { day: [0x8f9db4, 0xa3adc0, 0xb8bccb, 0xcac8d2, 0xd9d2d8], night: [0x0b1024, 0x11172f, 0x191f3c, 0x232848, 0x303252], hazeD: 0xccc8d2, hazeN: 0x2f3558, road: 0x4d5464 },
    summer: { day: [0x7f9aa8, 0x95adb8, 0xacbfc6, 0xc1ced0, 0xd3dbd8], night: [0x07111f, 0x0c1a2c, 0x13253a, 0x1c3249, 0x294258], hazeD: 0xc4d2d2, hazeN: 0x26415a, road: 0x47545f },
    autumn: { day: [0x9a9ca6, 0xaeacb0, 0xc2bbb8, 0xd3c8be, 0xe2d5c4], night: [0x0f0e20, 0x17152c, 0x211d39, 0x2e2746, 0x3e3250], hazeD: 0xd6cabe, hazeN: 0x3a3150, road: 0x524f5a },
    winter: { day: [0xa3aebc, 0xb4bdc9, 0xc5ccd6, 0xd5dae1, 0xe3e5e9], night: [0x0b1424, 0x121e32, 0x1b2b42, 0x283a53, 0x374c65], hazeD: 0xd6dbe2, hazeN: 0x33485f, road: 0x5a6472 }
  };
  const RN_CAT = ["..O.....O....", ".OcO...OcO...", ".OccOOOccO...", ".OcccccccO...", "OccEcccEccO..", "OcccccnccccO.", ".OccbbbbccO..", "..OcbbbbcO...", "..OccbbbccO..", ".OcccbbbcccO.", ".OccccbcccccO", ".OccOcccOcccO", "..OOOOOOOOOO."];
  const RN_LOAF = ["...O...O........", "..OcO.OcO.......", "..OcccccOOOOO...", ".OcEccEccccccOO.", ".OccncccccccccO.", ".OccccccccccccOO", ".ObbcccccccccccO", "..OOOOOOOOOOOOO."];
  const RN_CATS = [[0xd98a3d, 0xf2d2a0], [0x5c5f70, 0xe8e6e2], [0xf0e6d6, 0xffffff], [0x3a3644, 0x5a5466], [0xb8845a, 0xf4e2c4], [0x9aa0ac, 0xdfe3e8]];
  function rnBus(dark) {
    const w = 122, h = 44, s = dfSprite(w, h), P = function (x, y, c) { dfSp(s, x, y, dark ? dfMixHex(c, 0x141a34, 0.4) : c); };
    const CR = 0xf0e6d0, GR = 0x3f7f6c, GL = 0x2b5a4e, EM = function (x, y, c) { dfSp(s, x, y, c); };
    for (let y = 1; y <= 36; y++) for (let x = 1; x <= 119; x++) {
      const cut = (y < 4 && (x < 5 - y || x > 115 + y)) || (y > 33 && (x < 2 || x > 118)); if (cut) continue;
      P(x, y, y < 3 ? 0xffffff : y < 6 ? CR : y < 20 ? CR : y === 20 ? 0xd8b050 : y < 34 ? (y > 30 ? GL : GR) : 0x2c2a34);
    }
    for (let k = 0; k < 6; k++) for (let y = 7; y <= 18; y++) for (let x = 5 + k * 16; x < 18 + k * 16; x++) { const e = y === 7 || x === 5 + k * 16; EM(x, y, dark ? (y < 10 ? 0xffe6b0 : 0xf8cc84) : e ? 0xdcebf0 : (x - y + 60) % 13 < 3 ? 0xcfe2ea : 0xa4c0cc); if (k % 3 !== 1 && (Math.hypot(x - 11 - k * 16, y - 12) < 2.4 || (y > 14 && Math.abs(x - 11 - k * 16) < 4 - (y < 16 ? 1 : 0)))) EM(x, y, dark ? 0x5a4050 : 0x6f8a98); }
    for (let y = 7; y <= 32; y++) for (let x = 102; x <= 112; x++) { const f = x === 102 || x === 107 || x === 112 || y === 7; if (f) P(x, y, 0x3a3a46); else EM(x, y, dark ? 0xf8d498 : 0xb0ccd6); }
    for (let y = 7; y <= 19; y++) for (let x = 114; x <= 119; x++) EM(x, y, dark ? 0x4a5a80 : 0xbcd6e0);
    for (let x = 70; x <= 96; x++) for (let y = 3; y <= 5; y++) EM(x, y, x % 5 < 3 && y === 4 ? 0xffb040 : 0x1e1c26);
    for (let y = 26; y <= 29; y++) { EM(118, y, 0xfff4cc); EM(119, y, 0xfff4cc); EM(1, y, 0xe04a40); EM(2, y, 0xe04a40); }
    [24, 92].forEach(function (cx) { for (let y = -8; y <= 7; y++) for (let x = -8; x <= 8; x++) { const d = Math.hypot(x, y); if (d <= 7.6) P(cx + x, 36 + y, d > 6.8 ? 0x14141c : d > 4 ? 0x24242e : d > 1.6 ? 0x9a9ca6 : 0x5a5c68); } });
    dfSpOutline(s, 0x14141e);
    return s;
  }

  DF_SCENES.rain = {
    seasonal: true,
    bake: function (dark, season) {
      const S0 = RN_SEASON[season] || RN_SEASON.spring, winter = season === "winter", OBJ = DF.OBJ, UNL = DF.UNLIT, FL = RN.FLOOR;
      const S = Object.assign({}, TM_SEASON[season] || TM_SEASON.spring, S0), sky = dark ? S.night : S.day, D = { dark: dark, season: season, S: S, crowns: [], wins: [] };
      const L = tmNewLayer(), HAZE = dark ? S.hazeN : S.hazeD, hz = function (f) { return function (c) { return dfMixHex(c, HAZE, f); }; };
      pxSky(L, 200, sky);
      // Trần mây thấp: vài dải lớn, chỉ lệch nửa bậc so với trời
      const wv = [[0.009, 0.11, 0, 1], [0.021, -0.16, 1.4, 0.6], [0.05, 0.3, 0, 0.3]].map(function (q) { const a = new Float32Array(VIRTUAL_W), b = new Float32Array(VIRTUAL_W); for (let x = 0; x < VIRTUAL_W; x++) { a[x] = Math.sin(x * q[0] + q[2]) * q[3]; b[x] = Math.cos(x * q[0] + q[2]) * q[3]; } return [a, b, q[1]]; }); // sin(ax + by) tách bảng
      for (let y = 0, f0 = 0; y < 104; y++) for (let x = 0; x < VIRTUAL_W; x++) {
        if ((x & 3) === 0) { f0 = -y * 0.009; for (let k = 0; k < 3; k++) f0 += wv[k][0][x] * Math.cos(y * wv[k][2]) + wv[k][1][x] * Math.sin(y * wv[k][2]); }
        const f = f0 + (dfBay(x, y) - 0.5) * 0.12;
        if (f > 0.42) { const i = y * VIRTUAL_W + x; L.col[i] = dfMixHex(L.col[i], dark ? 0x3c4668 : f > 0.95 ? 0x7c8698 : 0x8c96a8, f > 0.95 ? 0.17 : 0.09); }
      }
      // Skyline hai lớp
      const tower = function (z, f, seed, w0, w1, h0, h1, wl) {
        const C = hz(f), body = C(dark ? 0x141a34 : 0x6f7d92), side = C(dark ? 0x0f1430 : 0x5f6c82), wOff = C(dark ? 0x1e2646 : 0x8c9bb0);
        for (let x = -8, k = 0; x < VIRTUAL_W; k++) {
          const w = w0 + Math.floor(hash01(k, 1, seed) * w1), top = 200 - h0 - Math.floor(Math.pow(hash01(k, 2, seed), 1.6) * h1 * (0.55 + 0.45 * clamp((x - 60) / 260, 0, 1))), kind = hash01(k, 3, seed), sd = Math.round(w * 0.3);
          for (let xx = Math.max(0, x); xx < x + w && xx < VIRTUAL_W; xx++) for (let y = top - (kind > 0.7 && xx > x + 4 && xx < x + w - 5 ? 6 : 0); y <= 200; y++) tmPut(L, xx, y, winter && y <= top ? C(dark ? 0x7f92b8 : 0xf4f8fb) : xx > x + w - sd ? side : body, 0, 0, z, UNL);
          for (let y = top + 5; y < 196; y += wl) for (let xx = x + 3; xx < x + w - sd - 2; xx += 4) {
            const h = hash01(xx, y, seed + 2), on = h < (dark ? 0.26 : 0.07); if (!on && h > 0.75) continue;
            const c = on ? hz(f * 0.55)(h < 0.05 ? 0xa8d8f0 : 0xffd488) : wOff; for (let j = 0; j < 2; j++) { tmPut(L, xx, y + j, c, 0, 0, z, UNL); if (z < 230) tmPut(L, xx + 1, y + j, c, 0, 0, z, UNL); }
            if (on && dark && z < 230 && h < 0.12) D.wins.push([y * VIRTUAL_W + xx, wOff]);
          }
          if (kind > 0.55 && w > 14) { for (let y = top - 15; y < top; y++) tmPut(L, x + (w >> 1), y, body, 0, 0, z, UNL); if (z > 230) (D.beac = D.beac || []).push([x + (w >> 1), top - 16]); }
          x += w + Math.floor(hash01(k, 4, seed) * 5);
        }
      };
      tower(236, 0.62, 41, 14, 20, 26, 66, 5); tower(226, 0.36, 43, 20, 26, 14, 34, 6);
      // Đường sắt trên cao
      const VC = hz(0.2), vb = VC(dark ? 0x2a3150 : 0x8a92a0);
      for (let x = 0; x < 300; x++) for (let y = 171; y <= 178; y++) tmPut(L, x, y, y === 171 ? (winter ? VC(dark ? 0x9fb0d0 : 0xffffff) : VC(dark ? 0x4e5a80 : 0xb8bec8)) : y > 176 ? VC(dark ? 0x1a2040 : 0x646c7c) : x % 22 === 0 ? VC(dark ? 0x20274a : 0x767e8e) : vb, 0, 0, 216, UNL);
      for (let k = 0; k < 7; k++) { const x0 = 10 + k * 46; for (let y = 179; y <= 200; y++) for (let x = -3 - (y < 183 ? 183 - y : 0); x <= 3 + (y < 183 ? 183 - y : 0); x++) tmPut(L, x0 + x, y, VC(x > 1 ? (dark ? 0x1a2040 : 0x646c7c) : dark ? 0x262d4c : 0x868e9c), 0, 0, 216, UNL); for (let y = 153; y < 171; y++) tmPut(L, x0 + 16, y, vb, 0, 0, 217, UNL); for (let x = 0; x < 9; x++) tmPut(L, x0 + 10 + x, 155, vb, 0, 0, 217, UNL); }
      for (let x = 0; x < 300; x++) tmPut(L, x, 157 + Math.round(1.6 * Math.pow(Math.sin((x - 26) / 46 * Math.PI), 2)), vb, 0, 0, 217, UNL);

      // Vỉa hè + tường rào thấp phủ cây (cẩm tú cầu mùa hạ)
      for (let y = 201; y < FL; y++) for (let x = 0; x < 250; x++) { const r = y - 201; tmPut(L, x, y, winter && r === 0 ? TM_SNOW[3] : r === 0 ? 0xb8b4ae : (r % 5 === 0 || (x + (r / 5 | 0) * 9) % 18 === 0) ? 0x77767c : 0x96949a, 0, r === 0 ? -0.8 : 0, 178, OBJ, r > 0 && r < 4 ? 0.5 : 0); }
      const hedge = [S.shrub[0], S.shrub[1], winter ? S.shrub[1] : S.moss[2], winter ? S.shrub[2] : S.moss[3]];
      for (let k = 0; k < 14; k++) dfLeafCluster(L, 4 + k * 18 + hash01(k, 1, 45) * 6, 198 - hash01(k, 2, 45) * 3, 10 + hash01(k, 3, 45) * 4, 6 + hash01(k, 4, 45) * 2.5, k + 90, hedge, 176, OBJ);
      if (!winter) for (let k = 0; k < 30; k++) {
        const x = Math.floor(6 + hash01(k, 1, 49) * 236), y = 193 + Math.floor(hash01(k, 2, 49) * 11), c = { spring: [0xf2a8c0, 0xd98098], summer: [[0x8f9cf0, 0x6a74d0], [0xc490e0, 0x9a68c0], [0x9cd0f0, 0x6aa4d4]][k % 3], autumn: [0xe88a40, 0xc4562c] }[season], big = season === "summer" ? 3 : 1;
        for (let dy = -big; dy <= big; dy++) for (let dx = -big; dx <= big; dx++) if (Math.abs(dx) + Math.abs(dy) <= big + (big > 1 ? 1 : 0)) tmPut(L, x + dx, y + dy, (dx + dy > 0 || (big > 1 && (dx + dy + 20) % 3 === 0)) ? c[1] : c[0], dx / 4, dy / 4 - 0.3, 175, OBJ);
      }
      const paving = function (x0, x1) { for (let y = FL; y <= 225; y++) for (let x = x0; x < x1; x++) { const row = y < 216 ? 0 : y < 220 ? 1 : 2, w = 14 + row * 5, sx = Math.floor(TM.VPX + (x - TM.VPX) * (1 - (y - FL) * 0.012)), seam = y === 216 || y === 220 || ((sx + row * 8) % w + w) % w === 0; tmPut(L, x, y, seam ? 0x6a6c76 : hash01(Math.floor((sx + row * 8) / w), row, 46) > 0.5 ? 0x9a9ca6 : 0x8f919c, 0, -0.9, 130, DF.WATER); } };
      paving(0, VIRTUAL_W);
      for (let x = 0; x < VIRTUAL_W; x++) { tmPut(L, x, 226, winter ? TM_SNOW[2] : 0xc0c2c8, 0, -0.85, 128, OBJ); for (let y = 227; y <= 229; y++) tmPut(L, x, y, x % 40 === 0 ? 0x5a5c66 : 0x787a84, 0, 0.1, 128, OBJ); }
      // Mặt đường: nhựa ướt, vạch kẻ, vạch sang đường phối cảnh
      for (let y = 230; y < VIRTUAL_H; y++) for (let x = 0; x < VIRTUAL_W; x++) {
        const v = (y - 230) / 40, zx = 150 + (x - 150) / (0.62 + v * 0.75), zeb = zx > 84 && zx < 200 && ((zx - 84) % 17) < 9 && y > 233 && y < 265;
        let c = dfMixHex(S.road, dark ? 0x2c3448 : 0x353c4a, v * 0.5); if (hash01(x >> 2, y, 47) > 0.84) c = dfMixHex(c, 0xffffff, 0.05);
        if (zeb) c = hash01(x >> 2, y >> 1, 48) > 0.16 ? 0xc4c6c8 : 0x9a9da2; else if ((y === 250 || y === 251) && x > 236 && x % 40 < 19) c = 0xc8c0a0;
        if (winter && (y < 232 + 2 * Math.sin(x * 0.07) || y > 265 + 1.8 * Math.sin(x * 0.05) + 1.1 * Math.sin(x * 0.13))) c = TM_SNOW[1];
        tmPut(L, x, y, c, 0, -0.95, 126, DF.WATER);
      }
      const pud = []; [[258, 219, 24, 3], [404, 222, 20, 2.4], [60, 220, 26, 2.8], [332, 243, 60, 6], [54, 258, 44, 5], [438, 261, 36, 5], [220, 262, 34, 4.5]].forEach(function (p) { for (let y = Math.ceil(p[1] - p[3]); y <= p[1] + p[3]; y++) for (let x = Math.ceil(p[0] - p[2]); x <= p[0] + p[2]; x++) { const q = Math.hypot((x - p[0]) / p[2], (y - p[1]) / p[3]) + 0.12 * Math.sin(x * 0.31 + p[0]); if (q < 1 && x >= 0 && x < VIRTUAL_W && y < VIRTUAL_H && (L.fl[y * VIRTUAL_W + x] & DF.WATER)) { const i = y * VIRTUAL_W + x; L.col[i] = dfMixHex(L.col[i], dark ? 0x10162c : 0x56657a, 0.6); L.z[i] = 125; pud.push(i); } } });

      // ---- Dãy tiệm phía sau trạm ----
      const B = tmNewLayer(), BB = { x0: 246, y0: 58, x1: 479, y1: 214 }, TIL = [0x39404e, 0x4e5868, 0x667284, 0x8593a4];
      const lamp = function (x0, y0, w, h, grid, cool, z, dim) { // cửa sổ sáng đèn; ban ngày mưa cũng bật đèn, dịu hơn
        const px = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const f = x === 0 || x === w - 1 || y === 0 || y === h - 1 || (grid && (x % grid === 0 || y === (h >> 1))); const c = f ? 0x4a4048 : dim ? (dark ? 0x222a48 : 0x8fa2b4) : cool ? (dark ? 0xc4e6f0 : 0xc8dce4) : dark ? (y < h * 0.45 ? 0xffe0a0 : 0xf8bc6c) : (y < h * 0.45 ? 0xf6e2b8 : 0xe6c698); dfPut(B, x0 + x, y0 + y, c, 0, 0, z || 168, f || dim ? OBJ : OBJ | UNL | (dark ? DF.EMIS : 0)); if (!f && !dim) px.push([x0 + x, y0 + y]); } return px;
      };
      const roof = function (x0, x1, y0, y1, ov, z) { for (let y = y0; y <= y1; y++) { const u = (y - y0) / (y1 - y0), a = Math.round(lerp(x0 + 9, x0 - ov, u)), b = Math.round(lerp(x1 - 9, x1 + ov, u)); for (let x = a; x <= b; x++) { const g = (x - a + 40) % 4; tmPut(B, x, y, winter && y < y1 - 1 ? TM_SNOW[hash01(x >> 3, y, 52) > 0.8 ? 2 : 3] : y === y0 ? TIL[3] : y === y1 ? (g < 2 ? TIL[3] : TIL[0]) : g === 0 ? TIL[0] : (y - y0) % 3 === 2 ? TIL[1] : TIL[2], x === a ? -0.6 : x === b ? 0.6 : 0, -0.7, z, OBJ); } } };
      const wallR = function (x0, x1, y0, y1, c, z, mod) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tmPut(B, x, y, mod ? mod(x, y, c) : c, x < x0 + 2 ? -0.4 : x > x1 - 2 ? 0.4 : 0, 0, z, OBJ, y < y0 + 5 ? 0.7 : 0); };
      const wood = function (x, y, c) { return (x % 6 === 0) ? dfMixHex(c, 0x2a1c1c, 0.4) : hash01(x / 6 | 0, y >> 3, 54) > 0.7 ? dfMixHex(c, 0x2a1c1c, 0.14) : c; }, plas = function (x, y, c) { return hash01(x >> 3, y >> 2, 55) > 0.85 ? dfMixHex(c, 0x6a5a5a, 0.12) : c; };
      // Chung cư cao phía phải
      wallR(424, 479, 70, 212, 0x9a8f94, 172, plas); for (let x = 420; x < 480; x++) for (let r = 0; r < 4; r++) tmPut(B, x, 67 + r, winter && r < 2 ? TM_SNOW[3] : r === 0 ? 0xb8b0b2 : 0x6e666e, 0, r ? 0.2 : -0.8, 171, OBJ);
      for (let f = 0; f < 4; f++) { const y = 78 + f * 25; lamp(431, y, 17, 12, 8, false, 170, f === 1); lamp(455, y, 17, 12, 8, f === 2, 170, f === 0 || f === 3); for (let x = 428; x < 478; x++) { tmPut(B, x, y + 13, 0xc4bcbc, 0, -0.7, 168, OBJ); tmPut(B, x, y + 18, 0x6a626a, 0, 0.5, 168, OBJ); for (let r = 14; r < 18; r++) if (x % 3 === 0) tmPut(B, x, y + r, 0x57505a, 0, 0, 168, OBJ); } if (f % 2) tmBox(B, 449, y + 8, 454, y + 12, 0xd8d4d0, 0, 0, 167, OBJ); }
      // Nhà gỗ hai tầng (tiệm mì) + quán cà phê
      wallR(256, 322, 118, 212, 0x8a6248, 166, wood); roof(256, 322, 100, 118, 7, 164); lamp(266, 126, 20, 15, 5, false, 163); lamp(294, 126, 20, 15, 5, false, 163, true); roof(258, 320, 146, 154, 9, 160); lamp(262, 166, 26, 40, 9, false, 162); lamp(292, 166, 26, 40, 9, false, 162);
      for (let k = 0; k < 6; k++) for (let y = 160; y < 172; y++) for (let x = 0; x < 9; x++) tmPut(B, 262 + k * 9.6 + x, y, x === 8 ? 0x1f3650 : (k === 1 || k === 3) && Math.hypot(x - 4, y - 166) < 2.6 ? 0xf0e8d8 : 0x33567c, x % 5 === 0 ? -0.3 : 0.1, 0.1, 158, OBJ); // noren
      wallR(330, 420, 124, 212, 0xd4c4ac, 167, plas); for (let x = 327; x <= 423; x++) for (let r = 0; r < 5; r++) tmPut(B, x, 119 + r, winter && r < 2 ? TM_SNOW[3] : r === 0 ? 0xe4d8c4 : r < 4 ? 0xb8a488 : 0x7a6858, 0, r === 0 ? -0.8 : r === 4 ? 0.6 : 0, 165, OBJ);
      lamp(340, 130, 15, 12, 7, false, 164, true); lamp(364, 130, 15, 12, 7, false, 164); lamp(396, 130, 15, 12, 7, false, 164, true); lamp(336, 160, 50, 40, 12, false, 162); lamp(392, 160, 20, 50, 10, false, 162);
      for (let y = 150; y <= 158; y++) for (let x = 332 - (y - 150) * 0.4; x <= 418 + (y - 150) * 0.4; x++) tmPut(B, x, y, winter && y < 152 ? TM_SNOW[3] : Math.floor((x + 400) / 7) % 2 ? 0xefe4d0 : 0x3f7a6a, 0, -0.55, 158, OBJ);
      [348, 360, 372].forEach(function (x) { for (let y = 172; y < 176; y++) dfPut(B, x, y, 0x3a3038, 0, 0, 160, OBJ); for (let y = 0; y < 3; y++) for (let j = -1 - y; j <= 1 + y; j++) dfPut(B, x + j, 176 + y, 0xc85a40, 0, -0.4, 160, OBJ); });
      // Biển neon dọc: tách cà phê + ba vạch
      for (let y = 88; y <= 118; y++) for (let x = 402; x <= 416; x++) { const e = x === 402 || x === 416 || y === 88 || y === 118; dfPut(B, x, y, e ? 0x5a5260 : 0x231c30, 0, 0, 157, OBJ); }
      D.neon = []; const NE = ["..o.o....", "...o.o...", ".cccccc..", ".cccccccc", ".cccccc.c", ".ccccccc.", "..cccc...", "........."]; NE.forEach(function (r, y) { for (let x = 0; x < 9; x++) if (r[x] !== ".") D.neon.push([405 + x, 92 + y, r[x] === "c" ? 0xff7a5a : 0xffe0b0]); }); [102, 106, 110].forEach(function (y, k) { for (let x = 0; x < 9 - k * 2; x++) { D.neon.push([405 + x, y, 0x5ce0d0]); D.neon.push([405 + x, y + 1, 0x5ce0d0]); } });
      dfOutline(B, dark ? 0x12142a : 0x2c2632, 173, BB); dfMerge(L, B, BB);

      // Cây vỉa hè + đèn đường
      const T = tmReuse(B, BB), TB = { x0: 138, y0: 84, x1: 300, y1: 216 };
      if (winter) pxBare(T, 224, 212, -1.5, 27, 5, 5, 140, 0x57423c); else tmTree(T, D, 226, 213, 82, 5, S, false, 140); if (!winter) dfOutline(T, dark ? 0x121a26 : dfMixHex(S.leaf[0], 0x2a2430, 0.6), 141, TB);
      for (let x = 214; x <= 238; x++) { tmPut(T, x, 212, 0x8a8c94, 0, -0.7, 139, OBJ); tmPut(T, x, 213, 0x54565e, 0, 0.3, 139, OBJ); }
      const IR = 0x343b46, IL = 0x5a6474, lx = RN.LAMP[0], lyy = RN.LAMP[1];
      for (let y = lyy + 2; y <= 213; y++) for (let x = 0; x < 3; x++) dfPut(T, 168 + x, y, x ? IR : IL, x - 1, 0, 137, OBJ); tmBox(T, 166, 203, 172, 213, IR, 0, -0.1, 137, OBJ);
      for (let k = 0; k <= 16; k++) { const a = k / 16 * Math.PI / 2, x = 169 - (1 - Math.cos(a)) * 15, y = lyy + 3 - Math.sin(a) * 8; dfPut(T, x, y, IL, 0, -0.7, 137, OBJ); dfPut(T, x, y + 1, IR, 0, 0.4, 137, OBJ); }
      for (let y = 0; y < 6; y++) for (let x = -(4 + y); x <= 4 + y; x++) dfPut(T, lx + x, lyy - 6 + y, winter && y < 2 ? TM_SNOW[3] : y < 2 ? IL : IR, x / 12, y < 2 ? -0.7 : 0.2, 136, OBJ); for (let x = -8; x <= 8; x++) dfPut(T, lx + x, lyy, 0xfff0c4, 0, 0, 136, OBJ | UNL | DF.EMIS); for (let x = -5; x <= 5; x++) dfPut(T, lx + x, lyy + 1, 0xffe2a0, 0, 0, 136, OBJ | UNL | DF.EMIS);
      dfMerge(L, T, TB);

      // ---- Trạm chờ ----
      const H = tmReuse(T, TB), HB = { x0: 292, y0: 128, x1: 479, y1: 216 }, MT = [0x343a48, 0x4c5466, 0x6c7688, 0x98a4b4];
      for (let y = 148; y <= 206; y++) for (let x = 306; x <= 410; x++) { // kính lưng: nhìn xuyên thấy tiệm phía sau
        const i = y * VIRTUAL_W + x; let c = dfMixHex(L.col[i], dark ? 0x32426a : 0xbcd0d8, 0.3); const st = (((x - y * 0.6) % 34) + 34) % 34; if (st < 4 || (st > 6 && st < 8)) c = dfMixHex(c, 0xffffff, dark ? 0.08 : 0.24);
        dfPut(H, x, y, c, 0, 0, 116, (L.fl[i] & UNL) | OBJ);
      }
      [148, 206].forEach(function (y) { for (let x = 306; x <= 410; x++) { dfPut(H, x, y, MT[2], 0, -0.4, 115, OBJ); dfPut(H, x, y + 1, MT[0], 0, 0.4, 115, OBJ); } }); [341, 376].forEach(function (x) { for (let y = 148; y <= 207; y++) dfPut(H, x, y, MT[1], 0, 0, 115, OBJ); });
      // Hộp áp phích sáng đèn: núi, trăng, tàu
      for (let y = 154; y <= 203; y++) for (let x = 382; x <= 410; x++) {
        const f = x < 384 || x > 408 || y < 156 || y > 201; if (f) { dfPut(H, x, y, x === 382 || y === 154 ? MT[2] : MT[0], x < 384 ? -0.5 : 0.4, 0, 113, OBJ); continue; }
        const v = (y - 156) / 45, m1 = 178 + Math.abs(x - 393) * 0.9 + 1.2 * Math.sin(x), m2 = 187 - Math.max(0, 9 - Math.abs(x - 404)) * 0.8;
        let c = v < 0.2 ? 0x35578f : v < 0.36 ? 0x5a72a8 : v < 0.5 ? 0x9a86b0 : 0xeaa68a; if (Math.hypot(x - 401, y - 166) < 4.3) c = 0xffefc0; if (y > m1) c = y < m1 + 4 && Math.abs(x - 393) < 5 ? 0xf6f2ec : 0x44507e; if (y > m2) c = 0x2a3358; if (y > 193) c = 0xf2e2c4; if (y === 196 && x > 386 && x < 404) c = 0xc04a40; if (y === 198 && x > 386 && x < 398) c = 0x6a5a5a;
        dfPut(H, x, y, c, 0, 0, 113, OBJ | UNL | DF.EMIS);
      }
      for (let x = 312; x <= 370; x++) { [[183, 3], [186, 1], [193, 4], [194, 2], [195, 1]].forEach(function (q) { dfPut(H, x, q[0], [0x5a3a28, 0x7c5238, 0xa87650, 0xc8946a, 0xe0b084][q[1]], 0, q[0] === 193 ? -0.85 : 0, q[0] > 190 ? 110 : 112, OBJ); }); } [316, 340, 366].forEach(function (x) { for (let y = 182; y <= 212; y++) dfPut(H, x, y, MT[y > 195 ? 1 : 2], 0.2, 0, 111, OBJ); });
      [302, 411].forEach(function (x0) { for (let y = 144; y <= 212; y++) for (let x = 0; x < 4; x++) dfPut(H, x0 + x, y, MT[x === 0 ? 3 : x < 3 ? 2 : 0], x / 2 - 0.7, 0, 108, OBJ); tmBox(H, x0 - 1, 210, x0 + 4, 213, MT[1], 0, -0.2, 108, OBJ); });
      for (let x = 294; x <= 423; x++) for (let r = 0; r < 10; r++) { const cv = Math.round(3 * Math.pow(Math.abs(x - 358) / 64, 2)); tmPut(H, x, 135 + r + cv, winter && r < 3 ? TM_SNOW[r < 2 ? 3 : 2] : r === 0 ? MT[3] : r < 4 ? 0x46705f : r === 4 ? 0x6a9a84 : r < 8 ? MT[1] : MT[0], (x - 358) / 200, r < 4 ? -0.75 : 0.35, 106, OBJ); }
      for (let x = 312; x <= 404; x++) { dfPut(H, x, RN.STRIP - 1, 0xf4fbff, 0, 0, 105, OBJ | UNL | DF.EMIS); if (x > 316 && x < 400) dfPut(H, x, RN.STRIP, 0xd4ecf8, 0, 0, 105, OBJ | UNL | DF.EMIS); }
      // Ô dựng ở góc
      tmLine(H, 376, 212, 379, 190, 1, 0x8a6a4a, 0, 0, 109, OBJ); for (let y = 194; y <= 210; y++) { const w = (y - 192) * 0.13 + 0.6; for (let x = -w; x <= w; x++) dfPut(H, 378.6 - (y - 194) * 0.13 + x, y, x < 0 ? 0xd86a5a : 0xa84440, x * 0.4, 0, 108, OBJ); }

      // Máy bán nước, thùng rác, cột trạm
      for (let y = 154; y <= 212; y++) for (let x = 424; x <= 453; x++) dfPut(H, x, y, winter && y < 156 ? TM_SNOW[3] : y > 209 ? 0x2a2026 : x > 450 ? 0x8a2c2c : x < 426 ? 0xe26a5c : 0xc8443c, x > 450 ? 0.8 : x < 426 ? -0.6 : 0, y === 154 ? -0.8 : 0, 104, OBJ);
      for (let y = 157; y <= 161; y++) for (let x = 427; x <= 448; x++) dfPut(H, x, y, (y === 159 && x > 429 && x < 442) || (x > 443 && x < 447 && y > 157 && y < 161) ? 0xd84a40 : 0xfbf4e8, 0, 0, 103, OBJ | (dark ? UNL | DF.EMIS : 0));
      const CAN = [0x3b7dd8, 0xe8b13a, 0x45b36b, 0xe0603a, 0xa06ad8, 0xf0e8e0];
      for (let y = 164; y <= 190; y++) for (let x = 427; x <= 448; x++) { const r = Math.floor((y - 164) / 9), ry = (y - 164) % 9, k = Math.floor((x - 427) / 4), cx = (x - 427) % 4; let c = dark ? 0xeaf6fa : 0xe4eef0; if (ry === 8) c = 0x9aa8b0; else if (ry > 1 && cx < 3 && k < 5) { const cc = CAN[(k + r * 2) % 6]; c = ry === 2 ? 0xd4dce0 : cx === 0 ? dfMixHex(cc, 0xffffff, 0.4) : cx === 2 ? dfMixHex(cc, 0x201828, 0.22) : cc; } else if (ry === 0 && cx === 1 && k < 5) c = (k + r) % 4 ? 0x58c890 : 0xe05048; dfPut(H, x, y, c, 0, 0, 103, OBJ | UNL | DF.EMIS); }
      tmBox(H, 443, 194, 447, 199, 0x7c828c, 0, 0, 103, OBJ); tmBox(H, 445, 195, 445, 197, 0x26262e, 0, 0, 102, OBJ); tmBox(H, 428, 200, 440, 206, 0x1c1c24, 0, 0, 103, OBJ); tmBox(H, 428, 199, 440, 199, 0x8a2c2c, 0, 0.5, 103, OBJ);
      for (let y = 196; y <= 212; y++) for (let x = 456; x <= 464; x++) dfPut(H, x, y, y < 198 ? 0x86b0a0 : x === 460 ? 0x2f4a42 : 0x44685c, (x - 460) / 6, y < 198 ? -0.7 : 0, 104, OBJ);
      for (let y = 148; y <= 212; y++) { dfPut(H, 471, y, MT[3], -0.5, 0, 104, OBJ); dfPut(H, 472, y, MT[1], 0.4, 0, 104, OBJ); }
      for (let y = -9; y <= 9; y++) for (let x = -9; x <= 8; x++) { const d = Math.hypot(x, y); if (d > 9.2) continue; const bus = x > -6 && x < 6 && y > -5 && y < 4, wd = bus && y > -4 && y < 0 && x % 3 !== 0, wh = (x === -3 || x === 3) && y === 4; tmPut(H, 471 + x, 139 + y, d > 7.6 ? 0xf6f2ea : wd ? 0x2f66b0 : bus ? 0xf6f2ea : wh ? 0xf6f2ea : 0x2f66b0, x / 20, 0, 103, OBJ); }
      tmBox(H, 466, 160, 477, 174, 0xf2ecdf, 0, 0, 103, OBJ); [163, 166, 169, 172].forEach(function (y, k) { tmBox(H, 468, y, 475 - k % 2 * 2, y, k ? 0x8a8c96 : 0xd84a40, 0, 0, 102, OBJ); });
      dfOutline(H, dark ? 0x10121e : 0x242430, 117, HB); dfMerge(L, H, HB);

      dfBakeAO(L, dark ? 0.45 : 0.36, { x0: 190, y0: 104, x1: 479, y1: 226 });
      const LB = dfBakeLight(L, dark
        ? { lx: -0.3, ly: -0.95, amb: [0.13, 0.155, 0.27], key: [0.15, 0.19, 0.32], clamp: 0.98 }
        : { lx: -0.3, ly: -0.92, amb: [0.44, 0.47, 0.54], key: winter ? [0.62, 0.64, 0.68] : [0.5, 0.52, 0.56], clamp: 1.0 });
      D.leaf = winter ? [] : pxLeafList(L, 140, 90, 190);
      D.road = pxWaterList(L, 230, 269); D.walk = pxWaterList(L, FL, 225); D.pud = Int32Array.from(pud);
      const cat = function (c, k, rows) { const m = function (v) { return dark ? dfMixHex(v, 0x2a2440, 0.26) : v; }; return dfAscii(rows, { O: k === 3 ? 0x17141f : 0x33232a, c: m(c[0]), b: m(c[1]), E: dark ? 0xd8f27a : k === 3 ? 0xe8d060 : 0x4a6a2a, n: 0xe58f8f }); };
      D.cats = RN_CATS.map(function (c, k) { return cat(c, k, k === 2 || k === 4 ? RN_LOAF : RN_CAT); }); D.catC = RN_CATS.map(function (c) { return dark ? dfMixHex(c[0], 0x2a2440, 0.26) : c[0]; });
      D.bus = rnBus(dark);
      const tr = dfSprite(150, 13); for (let c = 0; c < 3; c++) for (let y = 0; y < 13; y++) for (let x = 0; x < 48; x++) { const X = c * 50 + x; if (y === 0 && (x < 2 || x > 45)) continue; const w = y > 2 && y < 7 && x % 8 > 1 && x > 1 && x < 46; dfSp(tr, X, y, hz(w ? 0.05 : 0.16)(w ? (dark ? 0xffdc98 : 0xf2e4c0) : y === 9 ? 0xd86048 : y > 10 ? (dark ? 0x141a34 : 0x5a6272) : dark ? 0x56628a : 0xdcdfe2)); } D.train = tr;
      D.rain = []; if (!winter) for (let i = 0; i < 210; i++) { const near = i % 4 === 0, xr = hash01(i, 1, 51) * 560 - 10, r = hash01(i, 2, 51); let gy = r < 0.62 ? 231 + Math.floor(hash01(i, 3, 51) * 38) : FL + Math.floor(hash01(i, 3, 51) * 12); const xe = xr - 138 * 0.2; if (xe >= 294 && xe <= 423 && r < 0.95) gy = 136; D.rain.push({ x: xr, gy: gy, v: near ? 330 : 240 + hash01(i, 4, 51) * 50, len: near ? 8 : 4 + (i % 3), ph: hash01(i, 6, 51), a: near ? 0.5 : 0.3 }); }
      return { layers: [LB], D: D, dark: dark };
    },

    frame: function (B, t, focusActive, habitDone) {
      const D = B.D, dark = B.dark, S = D.S, winter = D.season === "winter", FL = RN.FLOOR, boost = focusActive ? 1.2 : 1, calm = focusActive ? 0.55 : 1, n = Math.min(5, habitDone || 0), lx = RN.LAMP[0], ly = RN.LAMP[1], neonOn = hash01(Math.floor(t * 9), 1, 55) > 0.04;
      // Xe buýt: vào trạm từ trái, dừng, rồi chạy tiếp (chu kỳ 44s)
      const bu = dfCyc(t, 44, 0.12) * 44; let bx = null, moving = true;
      if (bu < 5) { const e = 1 - Math.pow(1 - bu / 5, 2.2); bx = lerp(-130, 150, e); moving = bu < 4.4; } else if (bu < 11) { bx = 150; moving = false; } else if (bu < 16) bx = 150 + Math.pow((bu - 11) / 5, 2) * 350;
      dfCompose(B.layers[0], 0);
      const k0 = dark ? 1 : 0.36;
      dfLight(lx, ly + 6, dark ? 118 : 70, [1, 0.82, 0.52], 1.5 * k0 * boost); dfLight(358, 152, 74, [0.86, 0.95, 1], 1.0 * k0 * boost); dfLight(438, 178, 60, [0.72, 0.92, 1], 1.0 * k0 * boost); dfLight(396, 184, 44, [1, 0.8, 0.62], 0.6 * k0 * boost); dfLight(280, 196, 52, [1, 0.72, 0.4], 1.0 * k0 * boost); dfLight(356, 206, 50, [1, 0.74, 0.44], 0.7 * k0 * boost);
      if (dark && neonOn) dfLight(409, 104, 34, [1, 0.5, 0.42], 0.8);
      dfResolve();
      if (dark) { const st = Math.floor(t / 2.5); for (let k = 0; k < D.wins.length; k++) if (hash01(k, st, 53) < 0.12) { const i = D.wins[k][0], c = dfToABGR(D.wins[k][1]); for (let j = 0; j < 2; j++) { dfOut32[i + j] = c; dfOut32[i + j + VIRTUAL_W] = c; } } }
      if (D.beac && Math.sin(t * 2) > 0.2) for (let k = 0; k < D.beac.length; k++) tmAddSky(D.beac[k][0], D.beac[k][1], 0xff5a4a, dark ? 0.9 : 0.4);
      const tu = dfCyc(t, 27, 0.55); if (tu < 0.42) dfBlit(D.train, 330 - (tu / 0.42) * 520, 158, { mask: function (i) { return dfBG.z[i] >= 217; } });
      for (let b = 0; b < 2; b++) { const cy = 166 + b * 20; for (let x = 0; x < 300; x++) { const q = x + t * (b ? -2.2 : 3) * calm, d = Math.sin(q * 0.019 + b * 2) + 0.6 * Math.sin(q * 0.047 + b); if (d < 0.3) continue; const hh = Math.round(2 + d * 4); for (let y = cy - hh; y <= cy + 2; y++) { const i = y * VIRTUAL_W + x; if (dfBG.z[i] > (b ? 180 : 218) && !(dfBG.fl[i] & DF.SKY)) dfBlendI(i, dark ? S.hazeN : S.hazeD, y === cy - hh ? 0.2 : 0.42); } } }
      pxRustle(D.leaf, t, calm, S.leaf[dark ? 2 : 4], dark ? 0.35 : 0.6);
      if (neonOn) for (let k = 0; k < D.neon.length; k++) { const q = D.neon[k]; dfPx(q[0], q[1], dark ? q[2] : dfMixHex(q[2], 0x8a8088, 0.25)); } if (dark && neonOn) { dfGlow(409, 97, 13, 0xff7050, 0.16); dfGlow(409, 107, 10, 0x40d0c0, 0.12); }

      // Nón đèn đường: chỉ sáng trong khối hơi ẩm
      for (let y = ly + 2; y <= FL; y++) { const hw = 8 + (y - ly) * 0.27, a = (dark ? 0.15 : 0.035) * boost * (1 - (y - ly) / 165); for (let x = Math.ceil(lx - hw); x <= lx + hw; x++) dfAdd(x, y, 0xffe2a4, a * (Math.abs(x - lx) < hw * 0.55 ? 1 : 0.5)); }
      dfGlow(lx, ly + 1, 12, 0xffe8b0, dark ? 0.32 * boost : 0.14);
      if (dark) { dfGlow(438, 177, 17, 0xbfe4ff, 0.1 * boost); dfGlow(396, 178, 14, 0xffc8a0, 0.08 * boost); }

      // Mèo trú mưa: một con cam luôn ở đó, mỗi habit thêm một con
      const seat = [[322, 180], [345, 180], [348, 205], [308, 200], [324, 205], [360, 180]];
      const cats = function () { for (let k = 0; k <= n; k++) {
        const s = D.cats[k], x = seat[k][0], y = seat[k][1], loaf = s.h < 10, c = D.catC[k];
        if (!loaf) { const sw = Math.sin(t * 1.3 + k * 2); for (let j = 0; j < 8; j++) { const tx = x + 11 + Math.round(j * 0.6 + sw * j * 0.2), ty = y + 11 - j; dfPx(tx + 1, ty, 0x33232a); dfPx(tx - 1, ty, 0x33232a); dfPx(tx, ty, c); } }
        dfBlit(s, x, y);
        if (dfCyc(t, 4.1 + k * 0.7, k * 0.23) < 0.04) { if (loaf) { dfPx(x + 3, y + 3, c); dfPx(x + 6, y + 3, c); } else { dfPx(x + 3, y + 4, c); dfPx(x + 7, y + 4, c); } }
      } }; cats();
      if (focusActive) { for (let y = 188; y < 193; y++) for (let x = 333; x < 337; x++) dfPx(x, y, y === 188 ? 0xe8e4dc : x === 333 ? 0xf08a5a : 0xc8583c); for (let k = 0; k < 6; k++) { const u = dfCyc(t, 3.8, k / 6); dfBlend(335 + Math.sin(u * 6 + k) * 2, 187 - u * 16, 0xf6f2ea, (1 - u) * 0.6); } }

      // Mặt đường ướt + vũng nước
      pxMirror(D.walk, t, { line: FL, stretch: 1.6, amp0: 0.3, amp1: 0.03, a: winter ? 0.12 : 0.24, fall: 0.004 });
      pxMirror(D.road, t, { line: FL, stretch: 1.75, amp0: 0.9, amp1: 0.03, a: winter ? 0.3 : dark ? 0.62 : 0.46, fall: 0.0052 });
      pxMirror(D.pud, t, { line: FL, stretch: 1.75, amp0: 0.5, amp1: 0.012, a: 0.62, fall: 0.003 });
      if (dark) { const st = Math.floor(t * 8), cs = [[lx, 0xffd690, 5], [438, 0xbfe4ff, 4], [358, 0xd4ecff, 3], [280, 0xffb878, 4]]; for (let ci = 0; ci < 4; ci++) { const s = cs[ci]; for (let y = 230; y < 268; y++) { if (hash01(y, st, s[0]) < 0.32) continue; const hw = Math.max(1, Math.round(s[2] * (1 - (y - 230) / 46))), jx = Math.round((hash01(y, st, 3) - 0.5) * 3); for (let dx = -hw; dx <= hw; dx++) tmBlendWater(s[0] + jx + dx, y, s[1], 0.26 * (1 - (y - 230) / 42)); } } }

      if (bx !== null) {
        const X = Math.round(bx), Y = 208 + (moving && Math.sin(t * 17) > 0.7 ? 1 : 0), s = D.bus;
        for (let y = 0; y < 20; y++) for (let x = 0; x < s.w; x++) { const c = s.p[(s.h - 3 - Math.floor(y * 1.5)) * s.w + x]; if (c !== -1) tmBlendWater(X + x + Math.round(Math.sin(t * 6 + y) * 0.7), Y + 43 + y, c, 0.46 - y * 0.02); }
        for (let x = 4; x < 116; x++) { dfBlend(X + x, Y + 43, 0x0c0e18, 0.55); dfBlend(X + x, Y + 44, 0x0c0e18, 0.3); }
        dfBlit(s, X, Y);
        const wx = Math.floor(t * 14) % 2; if (moving) [24, 92].forEach(function (c) { dfPx(X + c + (wx ? 3 : 0), Y + 36 + (wx ? 0 : 3), 0x24242e); dfPx(X + c - (wx ? 3 : 0), Y + 36 - (wx ? 0 : 3), 0x24242e); });
        if (dark) { for (let d = 1; d < 74; d++) { const hw = 1 + d * 0.16; for (let y = Math.round(28 + d * 0.12 - hw); y <= 28 + d * 0.12 + hw; y++) dfAdd(X + 120 + d, Y + y, 0xfff0c8, 0.17 * (1 - d / 74)); } dfGlow(X + 119, Y + 28, 6, 0xfff0c0, 0.5); dfGlow(X + 1, Y + 28, moving ? 4 : 7, 0xff5040, moving ? 0.35 : 0.6); }
        if (moving && !winter) for (let k = 0; k < 16; k++) { const h = Math.floor(t * 18); dfBlend(X + (k % 2 ? 14 : 82) - hash01(k, h, 9) * 12, Y + 43 - hash01(k, h, 10) * 6, dark ? 0x9fb2d8 : 0xf0f5f8, 0.7); }
      }

      const rc = dark ? 0xa8bae0 : 0xf6fafc;
      if (!winter) {
        for (let k = 0; k < 6; k++) { const x = [297, 320, 343, 371, 396, 420][k], u = dfCyc(t, 1.4 + k * 0.23, k * 0.31), y = Math.round(147 + u * u * 66); if (y < 212) { dfBlend(x, y, rc, 0.9); dfBlend(x, y + 1, rc, 0.6); } else { dfBlend(x - 1, 212, rc, 0.6); dfBlend(x + 1, 212, rc, 0.6); } }
        for (let k = 0; k < 24; k++) { const f = t / 1.2 * (0.7 + 0.3 * calm) + k / 24 * 7, id = Math.floor(f), u = dfFract(f), rx = hash01(k, id, 61) * VIRTUAL_W, ry = k % 5 ? 232 + hash01(k, id, 62) * 34 : 219, r = 1 + u * (k % 5 ? 6 : 4), a = (1 - u) * (dark ? 0.42 : 0.55); for (let q = 0; q < 22; q++) { const an = q / 22 * 6.283; tmBlendWater(rx + Math.cos(an) * r, ry + Math.sin(an) * r * 0.34, rc, a); } }
        const cnt = Math.floor(D.rain.length * (focusActive ? 0.62 : 1));
        for (let di = 0; di < cnt; di++) {
          const d = D.rain[di], span = d.gy + 26, u = dfFract(d.ph + t * d.v / span), y = u * span - 26;
          if (u > 0.955) { const X = d.x - d.gy * 0.2; dfBlend(X - 1, d.gy - 1, rc, 0.6); dfBlend(X + 2, d.gy - 1, rc, 0.6); dfBlend(X, d.gy, rc, 0.4); if (u > 0.98) dfBlend(X + 1, d.gy - 2, rc, 0.4); continue; }
          for (let k = 0; k < d.len; k++) { const Y = Math.round(y) - k, X = Math.round(d.x - Y * 0.2); if (Y < 0) break; const cone = dark && Y > ly && Math.abs(X - lx) < 8 + (Y - ly) * 0.27; dfBlend(X, Y, cone ? 0xffeec0 : rc, (cone ? 0.8 : d.a) * (1 - k / (d.len + 2))); }
        }
      }
      if (D.season !== "summer") pxWeather(D, t, calm, dark, {});
    }
  };

  // --- SCENE 4: FLOATING ISLAND OBSERVATORY (Đảo Nổi Thiên Văn) ---
  // Layer 0: trời + hành tinh; layer 1: đảo chính (nhấp nhô nguyên khối); biển mây trôi vẽ theo frame, đè lên chân đảo.
  const IS = { OX: 398, OY: 158, TREE: 296, LAN: [321, 138], WIN: [363, 141], PL: [92, 70] };
  const IS_SEASON = {
    spring: { day: [0x93ace4, 0xb0bcea, 0xcfc8ea, 0xe8d0e4, 0xf8dad8, 0xfee9d4], night: [0x070a20, 0x0e1234, 0x181a48, 0x262459, 0x383066, 0x4c3c70], grass: [0x2f5a40, 0x427a48, 0x64a052, 0x92c666, 0xc6e48a], fl: [0xf2a0bf, 0xffd6e4, 0xf7e27a] },
    summer: { day: [0x5f9fe8, 0x82b8f0, 0xaacef4, 0xcfe2f5, 0xeaf0f2, 0xfbf3e0], night: [0x040a22, 0x08143a, 0x0f2050, 0x1a2c62, 0x2a3a70, 0x3c4a7c], grass: [0x24543c, 0x347646, 0x529c4e, 0x80c05c, 0xb2de76], fl: [0x8a78d8, 0xffffff, 0xf6d65a] },
    autumn: { day: [0x979ed2, 0xb5abd6, 0xd6bace, 0xefc7ba, 0xfad6b0, 0xfee6ba], night: [0x0a0822, 0x150f34, 0x231846, 0x352256, 0x4a2e60, 0x603c64], grass: [0x54452e, 0x7a6438, 0xa48646, 0xcaaa5c, 0xe8d08a], fl: [0xd8643a, 0xf0a04a, 0xf6d27a] },
    winter: { day: [0x9fb2d4, 0xb4c4e0, 0xcad5ea, 0xdde4f0, 0xecebf2, 0xf8efe8], night: [0x060e20, 0x0c1a34, 0x152a48, 0x203c5c, 0x30506e, 0x44647e], grass: [0x8fa4be, 0xb4c6da, 0xd6e2ee, 0xf0f6fb, 0xffffff], fl: [0xf0f6fb, 0xd6e2ee, 0xc93a42] }
  };
  const IS_STARS = [[176, 88], [203, 66], [236, 74], [262, 48], [300, 40], [282, 82]]; // habit nối dần từng đoạn
  function isTop(x) {
    let t = 158 + Math.round(1.3 * Math.sin(x * 0.09) + 0.8 * Math.sin(x * 0.23 + 0.4));
    if (x > 344 && x < 436) t = 158;
    if (x < 276) t += Math.round(Math.pow((276 - x) / 18, 1.6) * 6);
    if (x > 446) t += Math.round(Math.pow((x - 446) / 18, 1.5) * 5);
    return t;
  }
  function isBot(x) { // ba khối nhũ đá, khối giữa sâu nhất
    const lobe = function (c, w, d) { const u = Math.abs(x - c) / w; return u < 1 ? d * Math.pow(1 - u, 0.72) : 0; };
    return Math.round(isTop(x) + 5 + Math.max(lobe(378, 74, 78), lobe(304, 46, 46), lobe(440, 28, 42)) + 2.4 * Math.sin(x * 0.45) + hash01(x >> 2, 5, 9) * 4);
  }
  // Đảo con ở xa: đất, đá, và một vật nhỏ trên lưng
  function isIslet(w, h, up, seed, C, S, kind, winter, dark) {
    const s = dfSprite(w, h + up), cx = (w - 1) / 2, P = function (x, y, c) { dfSp(s, x, y + up, C(c)); };
    for (let y = 0; y < h; y++) {
      const v = y / h, hw = (w / 2 - 0.6) * (y < 2 ? 1 : 1 - Math.pow(v, 1.3)) + 1.1 * Math.sin(y * 1.3 + seed), sf = Math.sin(v * 3 + seed) * w * 0.05;
      for (let x = 0; x < w; x++) { const u = (x - cx - sf) / Math.max(1, hw); if (Math.abs(u) > 1) continue; P(x, y, y === 0 ? S.grass[4] : y === 1 ? S.grass[3] : y === 2 ? S.grass[1] : PX_ROCK[u < -0.25 ? 4 : u < 0.3 ? 3 : 2]); }
    }
    const ball = function (bx, by, r) { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 0.6) P(bx + x, by + y, S.leaf[winter ? (y < 0 ? 4 : 2) : x + y < -r * 0.4 ? 3 : x + y > r * 0.6 ? 1 : 2]); };
    if (kind === 1) { P(cx, -1, 0x4a3430); P(cx, -2, 0x4a3430); P(cx, -3, 0x4a3430); ball(Math.round(cx), -6, Math.min(4, up - 7)); ball(Math.round(cx - w * 0.28), -2, 2); } else if (kind === 2) {
      for (let y = 1; y < up - 6; y++) for (let x = -3; x <= 3; x++) P(cx + 3 + x, -y, x < 0 ? 0xe4dccc : 0xbcb0a0);
      for (let y = 0; y < 6; y++) for (let x = -Math.round(4.6 - y * 0.8); x <= 4.6 - y * 0.8; x++) P(cx + 3 + x, -(up - 6) - y, winter ? 0xf0f6fb : x < 0 ? 0xb06a62 : 0x8a4a4a);
      s.lamp = [Math.round(cx + 3), up - 5]; if (dark) { dfSp(s, cx + 3, up - 5, 0xffd890); dfSp(s, cx + 3, up - 4, 0xffc870); } else dfSp(s, cx + 3, up - 5, C(0x4a5068)); ball(Math.round(cx - w * 0.26), -2, 3);
    } else { ball(Math.round(cx - 2), -2, 2); ball(Math.round(cx + 2), -1, 1); }
    return s;
  }

  DF_SCENES.island = {
    seasonal: true,
    bake: function (dark, season) {
      const S0 = IS_SEASON[season] || IS_SEASON.spring, winter = season === "winter", OBJ = DF.OBJ, UNL = DF.UNLIT;
      const S = Object.assign({}, TM_SEASON[season] || TM_SEASON.spring, S0), sky = dark ? S.night : S.day, D = { dark: dark, season: season, S: S, crowns: [] };
      const G = tmNewLayer();
      pxSky(G, 252, sky); for (let y = 253; y < VIRTUAL_H; y++) tmFlat(G, y, 0, VIRTUAL_W - 1, sky[5], 250, DF.SKY | UNL);
      if (dark) {
        // Dải Ngân Hà: các mảng mềm chéo khung hình, không rắc hạt
        for (let y = 0, f = 0; y < 190; y++) for (let x = Math.max(0, Math.floor((176 - y - 40) / 0.42) & ~1), xe = Math.min(VIRTUAL_W, (176 - y + 40) / 0.42); x < xe; x++) {
          const d = (y - 176 + x * 0.42) / 30; if (!(x & 1)) f = Math.exp(-d * d) * (0.62 + 0.3 * Math.sin(x * 0.043 + y * 0.03) + 0.24 * Math.sin(x * 0.017 - y * 0.071 + 2) - (Math.abs(d + 0.12 * Math.sin(x * 0.05)) < 0.16 ? 0.4 : 0));
          const g = f + (dfBay(x, y) - 0.5) * 0.2, lv = g > 0.76 ? 0.13 : g > 0.52 ? 0.085 : g > 0.28 ? 0.045 : 0;
          if (lv) { const i = y * VIRTUAL_W + x; G.col[i] = dfMixHex(G.col[i], f > 0.72 ? 0xd8c8f4 : 0x9c9cf0, lv); }
        }
        pxStars(G, D, 150, 71, 214, 0xc4c8f8, [IS.PL[0], IS.PL[1], 34]);
      } else D.stars = [];
      // Hành tinh có vành đai: ban ngày chỉ còn bóng mờ lẫn vào trời
      const px0 = IS.PL[0], py0 = IS.PL[1], R = 21, PC = [0x4a4a86, 0x6a64a6, 0x9484bc, 0xc4a4c4, 0xeccac0];
      const planet = function (x, y, c) { const i = y * VIRTUAL_W + x; if (x < 0 || y < 0) return; G.col[i] = dark ? c : dfMixHex(G.col[i], dfMixHex(c, 0xffffff, 0.35), 0.4); G.fl[i] = DF.CLOUD | UNL; };
      const ring = function (front) { for (let y = -12; y <= 12; y++) for (let x = -42; x <= 42; x++) { const yy = y + x * 0.2, d = Math.hypot(x / 40, yy / 9.5); if (d > 1 || d < 0.66 || (d > 0.82 && d < 0.86) || (yy > 0) !== front) continue; if (!front && Math.hypot(x, y) < R) continue; planet(px0 + x, py0 + y, d > 0.86 ? 0xa890c0 : x < 0 ? 0xf0d4c4 : 0xc8a8bc); } };
      ring(false);
      for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
        if (Math.hypot(x, y) > R + 0.2) continue;
        const l = (-x * 0.72 - y * 0.55) / R, band = Math.sin((y + x * 0.2) * 0.55 + 0.6 * Math.sin(x * 0.12)) * 0.22, k = l + band;
        planet(px0 + x, py0 + y, PC[k > 0.5 ? 4 : k > 0.16 ? 3 : k > -0.2 ? 2 : k > -0.55 ? 1 : 0]);
      }
      ring(true);
      if (dark) for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (Math.hypot(x, y) <= 5.2) G.col[(py0 - 34 + y) * VIRTUAL_W + px0 + 62 + x] = x + y < -2 ? 0xfdf4e4 : x + y < 3 ? 0xd8c8d4 : 0x9488b0;
      const LB0 = dfBakeLight(G, { lx: 0, ly: -1, amb: [1, 1, 1], key: [0, 0, 0], clamp: 1, flat: true });

      // ---- Đảo chính ----
      const I = tmNewLayer(), Q = tmNewLayer(), IB = { x0: 206, y0: 60, x1: 479, y1: 262 };
      const segId = [], rowJ = [], wob = []; for (let k = 0; k < 40; k++) segId.push(hash01(k, 2, 23)); for (let y = 0; y < 250; y++) rowJ.push((hash01((y + 3) >> 3, 1, 27) - 0.5) * 6); for (let x = 0; x < VIRTUAL_W; x++) wob.push(Math.round(1.4 * Math.sin(x * 0.2)));
      const seg = []; for (let k = 0; seg.length < 260; k++) { const h0 = hash01(k, 1, 23), w = h0 < 0.4 ? 6 + Math.floor(h0 * 12) : 12 + Math.floor(h0 * 14); for (let j = 0; j < w; j++) seg.push([k, j / w, j]); }
      for (let x = 258; x <= 464; x++) {
        const top = isTop(x), bot = isBot(x);
        for (let y = top; y <= bot && y < 238; y++) {
          const r = y - top, q = seg[clamp(Math.round(x - 250 + (x < 378 ? -1 : 1) * r * 0.16 + rowJ[y]), 0, 259)], id = segId[q[0]], hh = 13 + Math.floor(id * 12), ly = (y + Math.floor(id * 50) + wob[x]) % hh, blk = hash01(q[0], Math.floor((y + id * 50) / hh), 29), left = q[1] < 0.3 + blk * 0.35;
          let c = PX_ROCK[(left ? 4 : 3) - (blk < 0.3 ? 1 : 0)], nx = left ? -0.62 : 0.56, ny = 0.12;
          if (r < 9) { c = [0x3a2a28, 0x553c32, 0x6e5040][r < 3 ? 1 : hash01(x >> 2, y, 31) > 0.6 ? 2 : 1]; nx = 0; ny = 0.1; } else if (q[2] === 0 && blk > 0.2) { c = PX_ROCK[1]; nx = 0.3; } else if (ly === 0) { c = PX_ROCK[5]; ny = -0.7; nx *= 0.4; } else if (ly === hh - 1) { c = PX_ROCK[2]; ny = 0.6; }
          const deep = (y - top) / 86; if (bot - y < 3) { c = PX_ROCK[1]; ny = 0.7; }
          tmPut(Q, x, y, c, nx, ny + 0.3 * deep, 120, OBJ, clamp(deep * 0.7 - 0.05, 0, 0.6));
        }
      }
      for (let k = 0; k < 17; k++) { // rễ và dây leo
        const x = Math.round(268 + hash01(k, 1, 81) * 190), y0 = isBot(x) - 1, len = Math.min(236 - y0, 5 + Math.floor(hash01(k, 2, 81) * 15));
        for (let s = 0; s < len; s++) { const xx = x + Math.round(Math.sin(s * 0.45 + k) * (0.6 + s * 0.08)); dfPut(Q, xx, y0 + s, s % 4 === 3 ? 0x6e5040 : 0x4e382c, -0.2, 0, 122, OBJ); if (s % 3 === 1 && k % 3) dfPut(Q, xx + (s % 2 ? 1 : -1), y0 + s, S.grass[1], 0, -0.2, 122, OBJ); }
      }
      const CRY = [0x2f9fa8, 0x5fd8d2, 0xb8fff4]; D.cry = [];
      [[318, -14, -1], [352, -22, 1], [388, -16, -1], [418, -20, 1], [446, -12, 1]].forEach(function (c, k) {
        const x0 = c[0], y0 = isBot(c[0]) + c[1] + 6; D.cry.push([x0, y0 + 4]);
        for (let b = -2; b <= 2; b++) { const len = [5, 9, 13, 10, 6][b + 2] - (k % 2) * 2; for (let s = 0; s < len; s++) { const w = s > len - 3 ? 0 : s < 3 || s > len - 6 ? 1 : 2; for (let j = -w; j <= w; j++) dfPut(Q, x0 + b * 3.4 + b * s * 0.2 + j, y0 + s, CRY[j < 0 ? 2 : j > 0 ? 0 : 1], j * 0.6, 0.2, 116, dark ? OBJ | UNL | DF.EMIS : OBJ); } }
      });
      for (let x = 258; x <= 464; x++) { // cỏ + mép rủ
        const top = isTop(x), dr = hash01(x >> 1, 3, 33) > 0.6 ? 3 + Math.floor(hash01(x, 4, 33) * 5) : 0;
        for (let r = -1; r < 5 + dr; r++) { const h = hash01((x + r * 3) >> 2, r, 35); if (r === -1 && h < 0.4) continue; tmPut(Q, x, top + r, S.grass[r < 1 ? 4 : r === 1 ? 3 : r < 4 ? 2 : r === 4 ? 1 : 0], 0, r < 4 ? -0.82 : 0.1, 118, OBJ); }
        const h2 = hash01(x, 7, 33); if (h2 > 0.84 && (x < 340 || x > 436)) { const f = S.fl[x % 3]; dfPut(Q, x, top - 2, f, 0, -0.7, 117, OBJ); dfPut(Q, x + 1, top - 2, f, 0.2, -0.7, 117, OBJ); }
      }
      for (let x = 306; x < 396; x++) { const y = isTop(x) + 1; for (let r = 0; r < 2; r++) if ((x + r) % 9 > 1) dfPut(Q, x, y + r, winter ? 0xb8c6d8 : r ? 0xa89c8c : 0xd8ccb8, 0, -0.8, 117, OBJ); } // lối đá
      for (let x = 442; x <= 463; x++) for (let r = 0; r < 3; r++) dfPut(Q, x, isTop(x) + r, dark ? [0x7f9ad8, 0x4a68a8, 0x34508c][r] : [0xe8fbff, 0x9fdcec, 0x74bcd6][r], 0, -0.9, 115, OBJ | UNL);
      dfOutline(Q, dark ? 0x151230 : 0x2e2438, 123, IB); dfMerge(I, Q, IB);

      // Đảo con bên trái + cầu dây
      tmReuse(Q, IB);
      for (let x = 210; x <= 240; x++) { const u = (x - 225) / 15.5, bot = 172 + 26 * Math.pow(1 - Math.abs(u), 0.8) + 2 * Math.sin(x * 0.8); for (let y = 166; y <= bot; y++) { const r = y - 166; tmPut(Q, x, y, r < 1 ? S.grass[4] : r < 3 ? S.grass[2] : r < 5 ? S.grass[1] : r < 8 ? 0x553c32 : PX_ROCK[u < -0.2 ? 4 : u < 0.35 ? 3 : 2], r < 3 ? 0 : u, r < 3 ? -0.8 : 0.2, 119, OBJ); } }
      for (let y = 148; y < 166; y++) dfPut(Q, 218, y, 0x5a4a50, -0.3, 0, 110, OBJ); for (let x = 216; x <= 220; x++) for (let y = 143; y <= 148; y++) dfPut(Q, x, y, y === 143 || y === 148 || x === 216 || x === 220 ? 0x4a3c44 : dark ? 0xffdc92 : 0xf0e2b8, 0, 0, 110, dark ? OBJ | UNL | DF.EMIS : OBJ);
      for (let k = 0; k <= 30; k++) { const u = k / 30, x = 238 + u * 26, y = 167 + Math.sin(u * Math.PI) * 5 + u * -1; dfPut(Q, x, y, k % 3 ? 0xb08a60 : 0x6e4e38, 0, -0.8, 112, OBJ); dfPut(Q, x, y + 1, 0x5a3f30, 0, 0.4, 112, OBJ); dfPut(Q, x, y - 6 + Math.sin(u * Math.PI), 0xc8ae84, 0, -0.5, 111, OBJ); if (k % 6 === 0) for (let j = 1; j < 6; j++) dfPut(Q, x, y - j, 0x8a6a4a, 0, 0, 111, OBJ); }
      dfOutline(Q, dark ? 0x151230 : 0x2e2438, 123, IB); dfMerge(I, Q, IB);

      // Cây lớn + đèn lồng + ghế
      tmReuse(Q, IB);
      if (winter) pxBare(Q, IS.TREE, 160, -1.62, 22, 5, 9, 114, 0x57423c); else tmTree(Q, D, IS.TREE, 160, 66, 9, S, false, 114);
      tmLine(Q, IS.TREE + 1, 142, 322, 129, 2, 0x574038, 0, -0.3, 114, OBJ);
      if (!winter) dfOutline(Q, dark ? 0x141a2c : dfMixHex(S.leaf[0], 0x2a2430, 0.6), 115, IB); dfMerge(I, Q, IB);
      tmReuse(Q, IB);
      tmBox(Q, 332, 153, 345, 154, 0xb98458, 0, -0.7, 111, OBJ); tmBox(Q, 332, 149, 345, 150, 0xa06f48, 0, -0.3, 112, OBJ); [333, 344].forEach(function (x) { tmBox(Q, x, 149, x, 158, 0x5a3d2a, 0, 0, 111, OBJ); });
      // ---- Đài thiên văn: tháp phụ mái nhọn + thân tròn + vòm ----
      const ox = IS.OX, ST = [0x9d9084, 0xc0b3a2, 0xdcd1c0, 0xefe6d6], COP = [0x3d6e6a, 0x569088, 0x78b0a2, 0xa8d4c2], lit = dark ? OBJ | UNL | DF.EMIS : OBJ; D.win = [];
      const wall = function (cx, hw, y0, y1, z, sd) { for (let y = y0; y <= y1; y++) for (let x = -hw; x <= hw; x++) { const row = (y - y0) >> 2, seam = (y - y0) % 4 === 3 || (x + 60 + row * 5) % 10 === 0; tmPut(Q, cx + x, y, seam ? ST[0] : hash01(Math.floor((x + 60 + row * 5) / 10), row, sd) > 0.62 ? ST[2] : ST[1], (x / hw) * 0.92, seam && (y - y0) % 4 === 3 ? 0.3 : 0, z, OBJ, y - y0 < 4 ? 0.7 : 0); } };
      const arch = function (cx, y0, w, h, z, store) { const px = []; for (let y = 0; y < h; y++) for (let x = -w - 1; x <= w + 1; x++) { const cut = y < w ? Math.abs(x) > w - (w - y) * 0.8 + 0.6 : Math.abs(x) > w; if (cut) { if (Math.abs(x) <= w + 1 && y > 0) dfPut(Q, cx + x, y0 + y, ST[0], 0, 0, z, OBJ); continue; } const bar = x === 0 || y === (h >> 1); dfPut(Q, cx + x, y0 + y, bar ? 0x5a4a44 : dark ? (y < h / 2 ? 0xffe0a0 : 0xffc878) : 0x8fb0cc, 0, 0, z, bar ? OBJ : lit); if (!bar) px.push((y0 + y) * VIRTUAL_W + cx + x); } if (store) D.win.push(px); };
      wall(363, 9, 127, 158, 110, 93); // tháp phụ
      for (let y = 0; y <= 20; y++) { const hw = Math.round(13 * Math.pow(y / 20, 0.82)); for (let x = -hw; x <= hw; x++) tmPut(Q, 363 + x, 107 + y, winter && y < 18 - (hash01(x + 40 >> 1, 1, 37) > 0.5 ? 2 : 0) ? TM_SNOW[x > hw * 0.4 ? 1 : 3] : COP[y === 20 ? 3 : (y % 5 === 4 || (x + 40 + (y / 5 | 0) * 2) % 5 === 0) ? 0 : 1], (x / (hw + 1)) * 0.75, -0.55, 108, OBJ); }
      for (let y = 100; y < 107; y++) dfPut(Q, 363, y, 0xc8a050, 0, 0, 108, OBJ);
      arch(363, 136, 3, 11, 107, true);
      wall(ox, 27, 130, 158, 106, 95);
      for (let x = -30; x <= 30; x++) { tmPut(Q, ox + x, 127, winter ? TM_SNOW[3] : ST[3], x / 40, -0.8, 104, OBJ); tmPut(Q, ox + x, 128, ST[2], x / 40, 0, 104, OBJ); tmPut(Q, ox + x, 129, ST[0], x / 40, 0.6, 104, OBJ); }
      arch(ox - 17, 138, 3, 11, 103, true); arch(ox + 17, 138, 3, 11, 103, true);
      for (let y = 0; y < 21; y++) for (let x = -7; x <= 7; x++) { const w = y < 6 ? Math.sqrt(49 - (6 - y) * (6 - y)) : 7; if (Math.abs(x) > w) continue; const f = Math.abs(x) > w - 1.6 || y < 2; dfPut(Q, ox + x, 137 + y, f ? ST[3] : x === 0 ? 0x3c2620 : (y === 8 || y === 16) ? 0xa87c40 : 0x74482f, 0, 0, 103, OBJ); }
      for (let k = 0; k < 2; k++) tmBox(Q, ox - 9 - k * 3, 158 + k, ox + 9 + k * 3, 158 + k, ST[3 - k], 0, -0.7, 102, OBJ);
      const RR = 27, cyD = 126, slit = -0.42; // vòm đồng, khe mở lệch trái
      for (let y = -RR; y <= 0; y++) for (let x = -RR; x <= RR; x++) {
        if (x * x + y * y > RR * RR + 4) continue;
        const rowR = Math.sqrt(Math.max(1, RR * RR - y * y)), u = clamp(x / rowR, -1, 1), a = Math.asin(u) / Math.PI + 0.5, seam = dfFract(a * 9) < 0.09, rib = (y + 40) % 9 === 0, open = Math.abs(u - slit) < 0.15 && y < -3;
        const sn = winter && -y > 15 + 3 * Math.sin(x * 0.5) && !open;
        let c = seam ? COP[0] : rib ? COP[3] : COP[2], fl = OBJ;
        if (open) { c = dark ? (Math.abs(u - slit) < 0.07 ? 0xffd890 : 0xe0924c) : 0x2c3448; fl = dark ? OBJ | UNL | DF.EMIS : OBJ; } else if (Math.abs(Math.abs(u - slit) - 0.18) < 0.035 && y < -2) c = COP[3];
        dfPut(Q, ox + x, cyD + y, sn ? TM_SNOW[seam ? 2 : 3] : c, x / RR, y / RR, 101, fl);
      }
      for (let x = -28; x <= 28; x++) dfPut(Q, ox + x, 126, x % 4 ? 0xa87c40 : 0xd8b060, x / 40, -0.3, 100, OBJ);
      for (let y = 92; y < 99; y++) dfPut(Q, ox + 1, y, 0xc8a050, 0, 0, 100, OBJ); dfPut(Q, ox + 1, 91, 0xf0d084, 0, -0.5, 100, OBJ); dfPut(Q, ox, 92, 0xf0d084, 0, -0.5, 100, OBJ);
      // Kính viễn vọng: ống đồng 3 đoạn thò ra khỏi khe
      const ta = -2.25, tc = Math.cos(ta), ts = Math.sin(ta), bx = ox - 7, bY = 113;
      for (let d = 0; d < 37; d++) { const w = d < 12 ? 2.4 : d < 25 ? 3.2 : 4, ringed = d === 12 || d === 25 || d > 34; for (let j = -Math.round(w * 2); j <= Math.round(w * 2); j++) { const o = j / 2; dfPut(Q, bx + tc * d - ts * o, bY + ts * d + tc * o, ringed ? 0xf4dc94 : o < -w * 0.3 ? 0xd8a850 : o < w * 0.4 ? 0xb07c38 : 0x7a5228, -ts * (-o / w) * 0.7, tc * (o / w) * 0.7, 98, OBJ); } }
      D.lens = [bx + tc * 37, bY + ts * 37]; D.dir = [tc, ts];
      dfLeafCluster(Q, 436, 156, 7, 5, 4, S.shrub, 100, OBJ); dfLeafCluster(Q, 349, 157, 5, 3, 6, S.shrub, 100, OBJ);
      dfOutline(Q, dark ? 0x151230 : 0x2e2438, 113, IB); dfMerge(I, Q, IB);
      [[330, 22], [368, 20], [434, 24]].forEach(function (q) { for (let x = q[0]; x < q[0] + q[1]; x++) for (let r = -1; r < 4; r++) { const i = (isTop(x) + r) * VIRTUAL_W + x; if (I.z[i] === 118 || I.z[i] === 117) I.sh[i] = 165; } });

      dfBakeAO(I, dark ? 0.5 : 0.4, { x0: 256, y0: 98, x1: 466, y1: 246 });
      const LB1 = dfBakeLight(I, dark
        ? { lx: -0.62, ly: -0.72, amb: [0.17, 0.18, 0.36], key: [0.36, 0.42, 0.74], clamp: 0.98 }
        : { lx: -0.72, ly: -0.62, amb: [0.5, 0.48, 0.62], key: S.keyD.map(function (k, j) { return k * [1.02, 0.94, 0.88][j]; }), clamp: 1.05 });
      D.leaf = winter ? [] : pxLeafList(I, 114, 86, 150);
      const Cf = function (f) { return function (c) { return dfMixHex(pxNight(c, dark, 0.5), sky[4], f); }; };
      D.far = [
        { s: isIslet(46, 24, 19, 3, Cf(0.42), S, 2, winter, dark), x: 128, y: 142, ph: 0.4, a: 1.6 },
        { s: isIslet(26, 15, 13, 5, Cf(0.56), S, 1, winter, dark), x: 52, y: 176, ph: 2.1, a: 1.2 },
        { s: isIslet(20, 11, 7, 7, Cf(0.64), S, 0, winter, dark), x: 200, y: 196, ph: 3.3, a: 1.2 },
        { s: isIslet(17, 10, 11, 9, Cf(0.6), S, 1, winter, dark), x: 452, y: 86, ph: 1.3, a: 1.4 }
      ];
      const w0 = dark ? 0xb0b4f0 : 0xffffff, tint = sky[5], bank = function (f, g) { return dark ? [dfMixHex(tint, w0, 0.32 * f + g), dfMixHex(tint, w0, 0.16 * f + g), dfMixHex(tint, sky[3], 0.3), dfMixHex(tint, sky[2], 0.55)] : [dfMixHex(w0, tint, g), dfMixHex(w0, sky[4], 0.5), dfMixHex(sky[3], 0xffffff, 0.3), dfMixHex(sky[2], 0xffffff, 0.12)]; };
      D.bank = [pxCloudBank(52, 501, bank(0.5, 0.0).map(function (c) { return dfMixHex(c, sky[5], 0.45); }), 26, 9, 22, 22), pxCloudBank(48, 503, bank(1, 0), 20, 13, 30, 26), pxCloudBank(34, 507, bank(1.3, 0.04), 15, 16, 34, 28)];
      const cc = dark ? [dfMixHex(sky[4], w0, 0.18), sky[4], sky[3], sky[3]] : [0xffffff, dfMixHex(sky[4], 0xffffff, 0.6), dfMixHex(sky[3], 0xffffff, 0.4), dfMixHex(sky[2], 0xffffff, 0.3)];
      D.clouds = []; for (let k = 0; k < 3; k++) { const w = 48 + Math.floor(hash01(k, 1, 97) * 46), h = 13 + Math.floor(hash01(k, 2, 97) * 9); D.clouds.push({ s: pxCloud(w, h, k + 41, cc), x0: k * 190 + hash01(k, 3, 97) * 60, y: 22 + ((k * 2) % 3) * 40, v: 1.4 + hash01(k, 4, 97) * 1.8 }); }
      D.kite = dfAscii([".....O.....", "....OrO....", "...OrRrO...", "..OrRXRrO..", ".OrrRXRrrO.", "OXXXXXXXXXO", ".OyyYXYyyO.", "..OyYXYyO..", "...OyXyO...", "....OyO....", ".....O....."], { O: 0x3a2228, r: 0xe0533f, R: 0xf07a5e, y: 0xf2c14e, Y: 0xf8d978, X: 0x6b4a3a });
      const BAL = ["....ooo....", "..oaabaao..", ".oaabbbaao.", "oaaabbbaaao", "oaaabbbaaao", "oaaabbbaaao", ".oaabbbaao.", "..oabbbao..", "...oabao...", "....r.r....", "....r.r....", "....www....", "....www...."];
      D.bal = [[0xd8584a, 0xf8e4c0], [0xe8a040, 0xfff0d0], [0x4a90b8, 0xe8f4f4], [0x7a68b8, 0xe8dcf4], [0x5a9a68, 0xf0f4d0]].map(function (c) { return dfAscii(BAL, { o: dfMixHex(c[0], 0x3a2a48, 0.45), a: c[0], b: c[1], r: 0x6a5050, w: 0x8a5a3c }); });
      D.birds = DF_GULL.map(function (g) { return dfAscii(g, { O: 0x6a6a8c }); });
      return { layers: [LB0, LB1], D: D, dark: dark };
    },

    frame: function (B, t, focusActive, habitDone) {
      const D = B.D, dark = B.dark, S = D.S, boost = focusActive ? 1.22 : 1, wind = focusActive ? 0.6 : 1, n = Math.min(5, habitDone || 0), fk = pxLamp(t, 3), warm = [1, 0.74, 0.42];
      const bob = Math.round(1.6 * Math.sin(t * 0.55)), sway = Math.round(Math.sin(t * 1.1) * 1.4 * wind), lx = IS.LAN[0] + sway, ly = IS.LAN[1] + bob;
      dfCompose(B.layers[0], 0); dfCompose(B.layers[1], 1, 0, bob);
      if (dark) {
        dfLight(lx, ly, 46, warm, 1.25 * boost * fk, 1); dfLight(IS.WIN[0], 142 + bob, 24, warm, 0.8 * boost, 1); dfLight(IS.OX, 143 + bob, 40, warm, 0.8 * boost, 1);
        dfLight(IS.OX - 12, 112 + bob, 30, warm, 0.75 * boost, 1); dfLight(218, 146 + bob, 30, warm, 1.1 * boost * fk, 1);
        for (let k = 0; k < D.cry.length; k++) dfLight(D.cry[k][0], D.cry[k][1] + 4 + bob, 27, [0.3, 0.95, 0.95], 0.8 + 0.25 * Math.sin(t * 1.1 + k * 1.3), 1);
      } else if (focusActive) { dfLight(lx, ly, 34, warm, 0.5 * fk, 1); dfLight(IS.OX - 12, 112 + bob, 26, warm, 0.5, 1); }
      dfResolve();
      if (dark) { pxTwinkle(D, t); pxMeteor(t, 14, 170, 18); pxAurora(t, { y: 96, h: 40, ph: 0.6, a: 0.34 * (focusActive ? 1.25 : 1), c: [0x5cf0b4, 0x48c4dc, 0x9a78f0] }); }
      pxDrift(D.clouds, t, wind, dark ? 0.7 : 0.9, dfAirOnly);

      // Habit ban đêm: nối chòm sao; ban ngày: khinh khí cầu
      if (dark && n) {
        for (let k = 0; k < Math.min(5, n); k++) { const a = IS_STARS[k], b = IS_STARS[k + 1], m = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let d = 5; d < m - 4; d += 1) if (d % 4 < 2) tmAddSky(a[0] + (b[0] - a[0]) * d / m, a[1] + (b[1] - a[1]) * d / m, 0xa8c4ff, 0.42); }
        for (let k = 0; k <= Math.min(5, n); k++) { const a = IS_STARS[k], p = 0.75 + 0.25 * Math.sin(t * 1.4 + k); for (let j = -2; j <= 2; j++) { tmAddSky(a[0] + j, a[1], 0xdfeaff, p * (j ? 0.5 / Math.abs(j) : 1)); if (j) tmAddSky(a[0], a[1] + j, 0xdfeaff, p * 0.5 / Math.abs(j)); } }
      }
      for (let k = 0; k < D.far.length; k++) { const f = D.far[k], y = f.y - 19 + Math.round(f.a * Math.sin(t * 0.42 + f.ph)); dfBlit(f.s, f.x, y, { mask: tmExt }); if (dark && f.s.lamp) dfGlow(f.x + f.s.lamp[0], y + f.s.lamp[1], 5, 0xffb860, 0.35); }
      if (!dark) for (let k = 0; k < n; k++) dfBlit(D.bal[k], [172, 246, 142, 206, 268][k] + 6 * Math.sin(t * 0.13 + k * 2), [104, 56, 48, 28, 26][k] + 6 * Math.sin(t * 0.21 + k), { mask: tmExt });
      if (!dark) for (let k = 0; k < 3; k++) { const u = dfCyc(t, 52, 0.2); dfBlit(D.birds[Math.floor(t * 3.2 + k * 0.7) % 4 === 0 ? 1 : 0], -30 + u * 560 - k * 12, 122 - u * 40 + (k % 2 ? 6 : 0), { mask: tmExt }); }

      // Biển mây: lớp sau, thác nước, lớp giữa, lớp trước
      pxBankBlit2(D.bank[0], 196, t * 1.2 * wind);
      const fx = 465, wc = dark ? [0x5a78b8, 0x8fb0ec, 0xc8dcff] : [0x9fd4e8, 0xd4f2fa, 0xffffff];
      for (let y = 160 + bob; y < 250; y++) { const d = y - 160 - bob, w = 2 + Math.floor(d * 0.035), cx = fx + Math.round(Math.min(5, d * 0.16)); for (let x = -w; x <= w; x++) { const s = hash01(x + 9, Math.floor((y - t * 46) / 5), 71), a = (Math.abs(x) === w ? 0.45 : 0.88) * (d > 58 ? Math.max(0.12, 1 - (d - 58) / 36) : 1); dfBlend(cx + x, y, wc[s > 0.7 ? 2 : s > 0.36 ? 1 : 0], a); } }
      const shd = function (x, y) { const q = Math.hypot((x - 372) / 92, (y - 250) / 15); return q < 1 ? (1 - q) * 0.42 : 0; }; shd.c = dark ? 0x0c1030 : 0x8c86b4;
      pxBankBlit(D.bank[1], 219, t * 2.6 * wind, shd);
      for (let k = 0; k < 9; k++) { const u = dfCyc(t, 3.4, k / 9); dfDisc(Math.round(470 - 14 + (k % 5) * 5 + Math.sin(k) * 4 - u * 7), Math.round(238 - u * 11), u < 0.5 ? 2 : 3, wc[2], (1 - u) * 0.4); }
      if (dark) for (let k = 0; k < D.cry.length; k++) { const p = 0.13 + 0.05 * Math.sin(t * 1.1 + k * 1.3); dfGlow(D.cry[k][0], D.cry[k][1] + 5 + bob, 10, 0x50e8dc, p * 1.3); }
      pxBankBlit(D.bank[2], 240, t * 4.6 * wind);

      const lo = 0x2e2030; // đèn lồng đung đưa dưới cành
      for (let y = 130 + bob; y < ly - 4; y++) dfPx(321 + Math.round(sway * (y - 130 - bob) / 8), y, 0x4a3c44);
      for (let y = -5; y <= 5; y++) for (let x = -4; x <= 4; x++) { const e = Math.abs(x) + Math.abs(y) * 0.5; if (e > 5) continue; dfPx(lx + x, ly + y, Math.abs(y) === 5 ? lo : e > 4.2 ? 0xc8603a : dark || focusActive ? (e < 2 ? 0xfff2c4 : 0xffc468) : (Math.abs(x) === 2 ? 0xd87a4a : 0xf0a060)); }
      if (dark || focusActive) dfGlow(lx, ly, 12, 0xffa850, dark ? 0.26 * boost * fk : 0.14);
      if (n && !dark) for (let k = 0; k < D.win.length; k++) for (let j = 0; j < D.win[k].length; j++) dfBlendI(D.win[k][j] + bob * VIRTUAL_W, 0xffd890, Math.min(0.85, 0.3 + n * 0.12));
      if (dark) { dfGlow(IS.OX - 12, 108 + bob, 13, 0xffa850, 0.13 * boost); dfGlow(218, 146 + bob, 9, 0xffb860, 0.24 * boost * fk); }
      if (focusActive) { // Focus: ống kính bắt sáng, một luồng sáng mảnh hướng lên trời
        const L0 = D.lens; for (let y = Math.floor(L0[1] + bob) - 1; y >= 0; y--) { const d = L0[1] + bob - y, cx = L0[0] + d * D.dir[0] / -D.dir[1], w = 2 + d * 0.06, a = 0.3 * (1 - d / 130) * (dark ? 1 : 0.7); for (let x = Math.ceil(cx - w); x <= cx + w; x++) tmAddSky(x, y, 0xcfe4ff, a * (Math.abs(x - cx) < w * 0.5 ? 1 : 0.5)); }
        dfGlow(Math.round(L0[0]), Math.round(L0[1]) + bob, 7, 0xdcecff, 0.45);
      }
      if (D.leaf.length) { const o = bob * VIRTUAL_W, tq = Math.floor(t * 8) / 8 * 1.5 * wind, hi = S.leaf[dark ? 2 : 4]; for (let k = 0; k < D.leaf.length; k++) { const i = D.leaf[k]; if (Math.sin(tq - (i % VIRTUAL_W) * 0.09 + (k % 7) * 0.12) > 0.62) dfBlendI(i + o, hi, dark ? 0.35 : 0.7); } }
      if (!dark && D.season !== "winter") { // diều, dây võng từ cọc bên cây
        const kx = 226 + 11 * Math.sin(t * 0.5) * wind, ky = 88 + 7 * Math.sin(t * 0.83 + 1), x1 = 276, y1 = 156 + bob;
        for (let k = 0; k <= 60; k++) { const u = k / 60; if (k % 3) dfBlend(lerp(kx, x1, u), lerp(ky + 6, y1, u) + Math.sin(u * Math.PI) * 15, 0x5a4a5c, 0.6); }
        for (let k = 1; k < 9; k++) { const x = kx - 3 - k * 1.5 + Math.sin(t * 3 + k * 0.8) * 2, y = ky + 6 + k * 3; dfBlend(x, y, 0x5a4a5c, 0.8); if (k % 3 === 0) { dfPx(x - 1, y, 0xe0533f); dfPx(x + 1, y, 0xe0533f); } }
        dfBlit(D.kite, kx - 5, ky - 5);
      }
      pxWeather(D, t, wind, dark, { fly: 13, x0: 262, x1: 452, y0: 118, y1: 164 });
    }
  };

  // --- SCENE 5: JAPANESE TEMPLE (Chùa Nhật Bản — nhìn từ gian tatami ra vườn chùa, 4 mùa) ---
  // Layer 0 = ngoài trời (sky → hills → pagodas → pond), layer 1 = nội thất (lintel, shoji, engawa, tatami, lamp).
  // Lamps bên trong chỉ chiếu layer 1, đèn vườn chỉ chiếu layer 0 (dfLight onlyLayer) nên ánh sáng không "xuyên" qua cửa.
  const TM = {
    HERO_X: 384, HERO_BASE: 189, MID_X: 288, HALL_X: 324, TOP: 20, SILL: 243, ENGAWA: 224,
    PIL_L: 8, SHOJI_L: 33, PIL_R0: 428, PIL_R1: 437, VPX: 318, VPY: 178, MOON_X: 326, MOON_Y: 58, ANDON_X: 459, TSURI_X: 416, TORO_X: 393,
    VX0: 32, VX1: 429 // khoảng nhìn thấy qua cửa: layer ngoài trời chỉ bake trong dải này
  };
  const TM_STONE = [0x3b3f48, 0x545963, 0x70757e, 0x8e9298, 0xacafb0];
  const TM_SNOW = [0x9fb2cc, 0xbccbdf, 0xd8e3ef, 0xf1f6fb];
  const TM_PINE = [0x1d3a34, 0x2b5243, 0x3f6d4c, 0x5c8c58];
  const TM_TILE = [0x2c3642, 0x3f4c5a, 0x556474, 0x728394, 0x93a3b0];
  const TM_WOOD = [0x4a3226, 0x664633, 0x835d43, 0x9f7754, 0xba9169];
  const TM_SEASON = {
    spring: {
      day: [0x82b4dc, 0x9cc5e4, 0xb8d6ea, 0xd3e3ea, 0xeae5e2, 0xf6ded8], night: [0x0d1230, 0x151b40, 0x1f2751, 0x2c3460, 0x3d416c, 0x514b75],
      hazeD: 0xe2e2e6, hazeN: 0x3b3f69, far: 0x7f97ad, mid: 0x6f9384, near: [0x3f6650, 0x55815a, 0xd99fb0],
      leaf: [0xa9607e, 0xd0809c, 0xeba7ba, 0xf9ced7, 0xfff0ef], moss: [0x34553a, 0x4b7544, 0x6d9a50, 0x97bd64], shrub: [0x2f5a3c, 0x477a47, 0xc9688c, 0xf0a3b8],
      waterD: 0x6ba0ac, waterN: 0x1c2b54, keyD: [1.0, 0.9, 0.78], ambD: [0.5, 0.52, 0.6], petal: [0xf9cfd9, 0xf2aabd, 0xfff1f2]
    },
    summer: {
      day: [0x4c9bd8, 0x6db1e3, 0x92c8ec, 0xb8dcf1, 0xd6eaf2, 0xe7f1ee], night: [0x07132e, 0x0c1d41, 0x132a55, 0x1c3966, 0x284a76, 0x365b83],
      hazeD: 0xcfe3ea, hazeN: 0x264670, far: 0x6d95ae, mid: 0x558a74, near: [0x2c5e46, 0x3f7a4c, 0x5c9753],
      leaf: [0x1f5038, 0x2f6c41, 0x4a8c4a, 0x74b058, 0xa3d06d], moss: [0x26503a, 0x397042, 0x57944c, 0x86bb5e], shrub: [0x23523a, 0x357344, 0x52944d, 0x7db75d],
      waterD: 0x4f94a6, waterN: 0x122c50, keyD: [1.08, 0.98, 0.8], ambD: [0.46, 0.52, 0.62], petal: [0xdff59a, 0xf4ffc4, 0xb8e070]
    },
    autumn: {
      day: [0x7aa5cb, 0x9abad1, 0xbccdd3, 0xd9d6c8, 0xecdcbc, 0xf3d4a6], night: [0x0d0f27, 0x161838, 0x212349, 0x312f58, 0x453a60, 0x5c4760],
      hazeD: 0xe9d9be, hazeN: 0x443a5c, far: 0x8790a2, mid: 0x9a8268, near: [0x6b5a42, 0xa4643a, 0xc98d42],
      leaf: [0x74261f, 0xa23524, 0xcb4f2a, 0xe57f38, 0xf5bb58], moss: [0x4a4a30, 0x6a6a3a, 0x8f8a48, 0xb8a85c], shrub: [0x54442e, 0x86512f, 0xb8602f, 0xd98a3e],
      waterD: 0x6d929a, waterN: 0x211f48, keyD: [1.08, 0.88, 0.64], ambD: [0.5, 0.49, 0.56], petal: [0xe0552c, 0xf09a3e, 0xb93a28]
    },
    winter: {
      day: [0x8fa7c0, 0xa5b9cd, 0xbbcad9, 0xcfd9e3, 0xe0e5ea, 0xebedef], night: [0x0b1527, 0x132139, 0x1d2f4b, 0x293f5e, 0x395171, 0x4c6682],
      hazeD: 0xdde4eb, hazeN: 0x3a5270, far: 0x9fb2c6, mid: 0x8ba0b4, near: [0x4d6473, 0x8ea5b8, 0xd5e0ea],
      leaf: [0x4a3d3c, 0x5f4e49, 0x8296ae, 0xd4e0ec, 0xf4f8fc], moss: [0x9db0c8, 0xbccbdd, 0xd9e4ef, 0xf3f7fb], shrub: [0x3d5a50, 0x8fa5bd, 0xd3dfeb, 0xf4f8fc],
      waterD: 0x7e9cb0, waterN: 0x1a3150, keyD: [0.92, 0.88, 0.82], ambD: [0.54, 0.58, 0.66], petal: [0xffffff, 0xe6eef7, 0xcfdcea]
    }
  };

  // Layer nháp dùng chung cho các vật có outline: khỏi cấp phát lại ~1.2MB mỗi vật
  function tmReuse(L, bb) { L.col.fill(-1, bb.y0 * VIRTUAL_W, (bb.y1 + 1) * VIRTUAL_W); L.sh.fill(0, bb.y0 * VIRTUAL_W, (bb.y1 + 1) * VIRTUAL_W); return L; }
  function tmNewLayer() { const L = dfNewLayer(); L.sh = new Uint8Array(PIXEL_COUNT); return L; }
  // dfPut + key-light occlusion (0..1): bóng đổ là dữ liệu cho pass ánh sáng, không vẽ vào albedo
  function tmPut(L, x, y, c, nx, ny, z, fl, sh) {
    if (x < 0 || x >= VIRTUAL_W || y < 0 || y >= VIRTUAL_H) return;
    const i = y * VIRTUAL_W + x;
    L.col[i] = c; L.nx[i] = nx * 127; L.ny[i] = ny * 127; L.z[i] = z; L.fl[i] = fl; L.sh[i] = sh ? sh * 255 : 0;
  }
  // Dải ngang phẳng, unlit: tô thẳng typed array
  function tmFlat(L, y, x0, x1, c, z, fl) {
    const a = y * VIRTUAL_W + x0, b = y * VIRTUAL_W + x1 + 1;
    L.col.fill(c, a, b); L.z.fill(z, a, b); L.fl.fill(fl, a, b);
  }
  function tmSky(L, y1, cols) {
    const n = cols.length - 1;
    for (let y = TM.TOP; y <= y1; y++) {
      const tt = (y / y1) * n, b = Math.min(n - 1, Math.floor(tt)), f = clamp((tt - b - 0.76) / 0.24, 0, 1);
      tmFlat(L, y, TM.VX0, TM.VX1, cols[b], 250, DF.SKY | DF.UNLIT);
      if (f > 0) for (let x = TM.VX0; x <= TM.VX1; x++) if (f > dfBay(x, y)) L.col[y * VIRTUAL_W + x] = cols[b + 1];
    }
  }
  function tmBox(L, x0, y0, x1, y1, c, nx, ny, z, fl, sh) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tmPut(L, x, y, c, nx, ny, z, fl, sh);
  }
  function tmLine(L, x0, y0, x1, y1, w, c, nx, ny, z, fl) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let k = 0; k <= n; k++) {
      const x = lerp(x0, x1, k / n), y = lerp(y0, y1, k / n);
      for (let j = 0; j < w; j++) dfPut(L, x + j - (w >> 1), y, c, nx + (w > 1 ? (j / (w - 1) - 0.5) : 0), ny, z, fl);
    }
  }

  // Mái ngói cong (hongawara): sườn dốc lõm, đầu đao hất lên, rãnh ngói hội tụ về nóc
  function tmRoof(L, o) {
    const cx = o.cx, C = o.C, z = o.z, R = o.R, rh = o.rh, N = Math.max(3, Math.round(R / 3));
    for (let k = 0; k <= rh; k++) {
      const v = k / rh, w = o.rt + (R - o.rt) * Math.pow(v, 1.6);
      for (let x = -Math.round(w); x <= Math.round(w); x++) {
        const e = Math.abs(x) / Math.max(1, w), lift = Math.round(o.up * Math.pow(Math.abs(x) / R, 3.4));
        const y = o.yE - rh + k - lift;
        const g = dfFract((x / Math.max(1, w)) * N + 0.5);
        const hip = Math.abs(x) >= w - 1.5;
        let c = g < 0.34 ? TM_TILE[1] : TM_TILE[2];
        if (hip) c = TM_TILE[3];
        else if (k === rh) c = g < 0.34 ? TM_TILE[0] : TM_TILE[4];
        else if (k === rh - 1) c = TM_TILE[1];
        let nx = (x < 0 ? -1 : 1) * e * e * 0.55, ny = -0.82 + 0.34 * v;
        if (o.snow && k < rh - (hash01((x + 400) >> 1, o.seed, 3) > 0.45 ? 2 : 1)) {
          c = hip ? TM_SNOW[3] : (g < 0.2 && v > 0.45 ? TM_SNOW[1] : TM_SNOW[2]);
        }
        tmPut(L, cx + x, y, C(c), nx, ny, z, DF.OBJ);
      }
    }
  }

  function tmPagoda(L, o) {
    const cx = o.cx, C = o.C, z = o.z, RED = 0xb9442f, RED_D = 0x7f2c26, RED_L = 0xd2603f, PLAS = 0xeadfca, GRN = 0x4c7a66;
    const storeys = [];
    let y = o.base;
    for (let k = 0; k < o.n; k++) {
      const u = k / (o.n - 1), last = k === o.n - 1;
      const R = Math.round(lerp(o.R0, o.R1, u)), b = Math.round(lerp(o.b0, o.b1, u)), bN = Math.round(lerp(o.b0, o.b1, (k + 1) / (o.n - 1)));
      const P = Math.round(lerp(o.p0, o.p1, u)), rh = Math.round(P * 0.44) + (last ? 5 : 0), yE = y - (P - Math.round(P * 0.44));
      const bay = Math.max(3, Math.round(b / 3)), px = [];
      // Thân: cột son, tường vôi, chấn song xanh, cửa giữa
      for (let yy = yE + 3; yy <= y; yy++) {
        const r = yy - yE, sh = clamp(1 - (r - 4) / 6, 0, 1) * 0.85;
        for (let x = -b; x <= b; x++) {
          const ax = Math.abs(x), post = ax === b || ax === bay || (b > 16 && ax === b - 1);
          let c = post ? RED : PLAS;
          if (!post) {
            const door = ax < bay, wt = yE + (o.fine ? 8 : 5);
            if (yy >= wt && yy < y - (k ? 2 : 0)) {
              c = door ? (x === 0 ? 0x3a231c : 0x6b3a28) : (ax > bay + 1 && ax < b - 2 ? ((x & 1) ? GRN : 0x2f5247) : PLAS);
              if (door || (ax > bay + 1 && ax < b - 2)) px.push(yy * VIRTUAL_W + cx + x);
            }
          }
          tmPut(L, cx + x, yy, C(c), (x / b) * 0.55, 0.05, z, DF.OBJ, sh);
        }
      }
      // Lan can (kōran) của tầng trên
      if (k && o.fine) {
        for (let x = -b - 3; x <= b + 3; x++) {
          tmPut(L, cx + x, y - 3, C(RED_L), 0, -0.6, z - 1, DF.OBJ);
          tmPut(L, cx + x, y, C(RED_D), 0, 0.2, z - 1, DF.OBJ);
          if ((x + 60) % 5 === 0) { tmPut(L, cx + x, y - 1, C(RED), 0, 0, z - 1, DF.OBJ); tmPut(L, cx + x, y - 2, C(RED), 0, 0, z - 1, DF.OBJ); }
        }
      }
      // Đấu củng + rui đỡ mái
      const br = o.fine ? 3 : 1;
      for (let j = 0; j < br; j++) {
        const w = b + 7 - j * 2;
        for (let x = -w; x <= w; x++) tmPut(L, cx + x, yE + 3 + j, C(((x + 60 + j) % 4) < 2 ? RED : RED_D), 0, 0.5, z - 1, DF.OBJ, 0.8);
      }
      const rw = R - (o.fine ? 5 : 3);
      for (let x = -rw; x <= rw; x++) {
        const lift = Math.round(o.up * Math.pow(Math.abs(x) / R, 3.4));
        tmPut(L, cx + x, yE + 1 - lift, C((x & 1) ? 0xd9c08c : RED_D), 0, 0.5, z - 1, DF.OBJ, 0.55);
        if (o.fine) tmPut(L, cx + x, yE + 2 - lift, C(0x57241f), 0, 0.7, z - 1, DF.OBJ, 0.9);
      }
      tmRoof(L, { cx: cx, yE: yE, rh: rh, rt: last ? 2 : bN + 2, R: R, up: o.up, C: C, z: z - 2, snow: o.snow, seed: o.seed + k });
      if (o.fine) [-1, 1].forEach(function (s) { // chuông gió đầu đao
        tmPut(L, cx + s * (R - 1), yE + 2 - o.up, C(0xc9a24e), s * 0.4, 0, z - 2, DF.OBJ);
        tmPut(L, cx + s * (R - 1), yE + 3 - o.up, C(0x8a6a34), s * 0.4, 0, z - 2, DF.OBJ);
      });
      storeys.push({ px: px, x: cx, y: Math.round((yE + 8 + y) / 2), b: b });
      y -= P;
    }
    // Sōrin: đế, 9 vòng, ngọn lửa, bảo châu
    const GOLD = [0x7c5a2c, 0xa87f3c, 0xcfa551, 0xf0d084];
    let sy = y - 4;
    const ring = function (w, c) { for (let x = -w; x <= w; x++) tmPut(L, cx + x, sy, C(c), w ? (x / w) * 0.8 : 0, -0.2, z - 3, DF.OBJ); sy--; };
    if (o.fine) {
      ring(4, GOLD[1]); ring(3, GOLD[2]); ring(3, GOLD[1]); ring(1, GOLD[0]);
      for (let k = 0; k < 8; k++) { ring(k < 3 ? 3 : 2, GOLD[2]); ring(0, GOLD[0]); }
      ring(1, GOLD[2]); ring(2, GOLD[3]); ring(1, GOLD[2]); ring(0, GOLD[1]); ring(1, GOLD[3]); ring(0, GOLD[3]);
    } else {
      ring(2, GOLD[1]); ring(1, GOLD[2]);
      for (let k = 0; k < o.spire; k++) ring(k % 2 ? 1 : 0, GOLD[k % 2 ? 2 : 0]);
    }
    return storeys;
  }

  function tmHall(L, o) { // Chính điện (hondō): mái lớn, hiên cột, bậc đá
    const cx = o.cx, C = o.C, z = o.z, base = o.base, px = [];
    const yE = base - 15;
    for (let y = yE + 2; y <= base - 2; y++) for (let x = -26; x <= 26; x++) {
      const r = y - yE, post = (x + 26) % 13 === 0 || (x + 26) % 13 === 12, door = !post && r > 4;
      let c = post ? 0x8a4632 : r <= 4 ? 0xdcd0ba : (((x + 26) % 13) % 3 === 0 ? 0x4b3126 : 0x7a5640);
      if (door && ((x + 26) % 13) % 3 !== 0 && r < 11) px.push(y * VIRTUAL_W + cx + x);
      tmPut(L, cx + x, y, C(c), x / 60, 0.05, z, DF.OBJ, clamp(1 - (r - 3) / 7, 0, 1) * 0.9);
    }
    for (let x = -34; x <= 34; x++) tmPut(L, cx + x, yE + 1 - Math.round(3 * Math.pow(Math.abs(x) / 38, 3.4)), C((x & 1) ? 0xcdb68a : 0x5a3328), 0, 0.5, z - 1, DF.OBJ, 0.6);
    tmRoof(L, { cx: cx, yE: yE, rh: 20, rt: 15, R: 38, up: 3, C: C, z: z - 2, snow: o.snow, seed: 71 });
    for (let x = -16; x <= 16; x++) for (let k = 0; k < 3; k++) {
      const c = o.snow && k === 0 ? TM_SNOW[3] : TM_TILE[k === 0 ? 4 : k === 1 ? 2 : 1];
      tmPut(L, cx + x, yE - 22 + k, C(c), 0, k ? 0.2 : -0.8, z - 3, DF.OBJ);
    }
    [-1, 1].forEach(function (s) { for (let k = 0; k < 4; k++) tmPut(L, cx + s * (16 + (k > 2 ? 0 : 1) - (k === 3 ? 1 : 0)), yE - 22 - k, C(0xb8934a), s * 0.5, -0.4, z - 3, DF.OBJ); });
    for (let y = base - 1; y <= base; y++) for (let x = -31; x <= 31; x++) tmPut(L, cx + x, y, C(TM_STONE[y === base ? 2 : 3]), 0, y === base ? 0.2 : -0.7, z - 1, DF.OBJ);
    return { px: px, x: cx, y: base - 6 };
  }

  function tmBranch(L, x, y, a, len, w, seed, cols, z, snow) {
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
    tmLine(L, x, y, ex, ey, w, cols[1], -0.1, 0, z, DF.OBJ);
    if (snow && len > 3.4 && Math.abs(Math.cos(a)) > 0.5) tmLine(L, x, y - 1, ex, ey - 1, 1, TM_SNOW[3], 0, -0.8, z, DF.OBJ);
    if (len < 3.2) return;
    const s = hash01(seed, 1, 91), n = len > 10 ? 3 : 2;
    for (let k = 0; k < n; k++) {
      const da = (k - (n - 1) / 2) * (0.85 + s * 0.4) + (hash01(seed, k, 93) - 0.5) * 0.55;
      tmBranch(L, ex, ey, a + da, len * (0.6 + hash01(seed, k, 95) * 0.2), w > 2 ? 2 : 1, seed * 3 + k + 1, cols, z, snow);
    }
  }
  // Cây theo mùa: thân + tán cụm (anh đào / phong), mùa đông trơ cành phủ tuyết
  function tmTree(L, D, x, base, h, seed, S, winter, z) {
    const bark = [0x35262a, 0x574038];
    if (winter) { tmBranch(L, x, base, -Math.PI / 2 + (hash01(seed, 9, 1) - 0.5) * 0.3, h * 0.36, 3, seed, bark, z, true); return; }
    const bend = (hash01(seed, 7, 1) > 0.5 ? 1 : -1) * h * 0.09;
    tmLine(L, x - bend, base, x + bend, base - h * 0.27, 4, bark[1], 0, 0, z, DF.OBJ);
    tmLine(L, x + bend, base - h * 0.27, x, base - h * 0.6, 3, bark[1], 0, 0, z, DF.OBJ);
    for (let k = 0; k < 3; k++) dfPut(L, x - bend - 3 + k * 3, base, bark[0], 0, 0.4, z, DF.OBJ);
    tmLine(L, x, base - h * 0.35, x - h * 0.28, base - h * 0.62, 1, bark[1], 0, 0, z, DF.OBJ);
    tmLine(L, x + 1, base - h * 0.4, x + h * 0.3, base - h * 0.66, 1, bark[1], 0, 0, z, DF.OBJ);
    [[0, -0.86, 0.34, 0.22], [-0.34, -0.66, 0.27, 0.17], [0.36, -0.68, 0.28, 0.17], [-0.08, -0.6, 0.26, 0.15], [0.16, -0.94, 0.2, 0.13]].forEach(function (q, k) {
      const jx = (hash01(seed, k, 5) - 0.5) * h * 0.14;
      dfLeafCluster(L, x + q[0] * h + jx, base + q[1] * h, q[2] * h, q[3] * h, seed + k * 3, S.leaf, z, DF.OBJ | DF.TRANSL);
      D.crowns.push([x + q[0] * h + jx, base + q[1] * h, q[2] * h, q[3] * h]);
    });
  }
  function tmPine(L, x, base, s, winter, z, seed) { // tùng uốn (niwaki): tán dẹt từng tầng
    const p = [[0, 0], [-3 * s, -9 * s], [2 * s, -17 * s], [-1 * s, -26 * s]];
    for (let k = 0; k < 3; k++) tmLine(L, x + p[k][0], base + p[k][1], x + p[k + 1][0], base + p[k + 1][1], 3 - (k > 1 ? 1 : 0), 0x54393a, 0, 0, z, DF.OBJ);
    [[-13, -13, 10, 3.4], [11, -18, 9, 3.2], [-9, -23, 8, 3], [1, -30, 8, 3.6], [8, -9, 6, 2.4]].forEach(function (q, k) {
      const cx = x + q[0] * s, cy = base + q[1] * s;
      tmLine(L, x, cy + 3, cx, cy + 1, 1, 0x54393a, 0, 0, z, DF.OBJ);
      dfLeafCluster(L, cx, cy, q[2] * s, q[3] * s, seed + k, TM_PINE, z, DF.OBJ);
      if (winter) for (let xx = -q[2] * s * 0.85; xx <= q[2] * s * 0.85; xx++) {
        const top = cy - q[3] * s * Math.sqrt(Math.max(0, 1 - Math.pow(xx / (q[2] * s), 2)));
        dfPut(L, cx + xx, top - 1, TM_SNOW[3], 0, -0.8, z, DF.OBJ); dfPut(L, cx + xx, top, TM_SNOW[2], 0, -0.6, z, DF.OBJ);
      }
    });
  }
  function tmRock(L, cx, cy, rx, ry, seed, z, snow) {
    for (let y = Math.floor(cy - ry); y <= cy; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry, lob = 1 + 0.12 * Math.sin(Math.atan2(dy, dx) * 4 + seed);
      if (Math.hypot(dx, dy) > lob) continue;
      const f = dx + dy * 0.3 < -0.25 ? 0 : dx < 0.35 ? 1 : 2, top = Math.hypot(dx, dy - 1.6 / ry) > lob;
      dfPut(L, x, y, snow && top ? TM_SNOW[3] : TM_STONE[top ? 3 : 2], [-0.6, 0.05, 0.6][f], top ? -0.8 : -0.15, z, DF.OBJ);
    }
  }

  const tmPondTop = function (x) { return 197 + Math.round(1.5 * Math.sin(x * 0.043 + 0.6) + 0.9 * Math.sin(x * 0.12)); };
  const tmNearBank = function (x) { return x > 352 ? 222 - Math.round(7 * Math.pow(clamp((x - 352) / 50, 0, 1), 0.8) + Math.sin(x * 0.3)) : 223; };
  const tmExt = function (i) { return dfTopL[i] === 0; };

  function tmBlendExt(x, y, c, a) { x = Math.round(x); y = Math.round(y); if (dfInb(x, y)) { const i = y * VIRTUAL_W + x; if (dfTopL[i] === 0) dfBlendI(i, c, a); } }
  function tmBlendWater(x, y, c, a) { x = Math.round(x); y = Math.round(y); if (dfInb(x, y)) { const i = y * VIRTUAL_W + x; if (dfWaterOnly(i)) dfBlendI(i, c, a); } }
  function tmAddSky(x, y, c, a) { x = Math.round(x); y = Math.round(y); if (dfInb(x, y)) { const i = y * VIRTUAL_W + x; if (dfSkyOnly(i)) dfAddI(i, c, a); } }
  function tmGlowExt(x, y, r, c, a) {
    x = Math.round(x); y = Math.round(y);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dy) / r;
      if (d < 1 && dfInb(x + dx, y + dy) && tmExt((y + dy) * VIRTUAL_W + x + dx)) dfAddI((y + dy) * VIRTUAL_W + x + dx, c, a * (1 - d));
    }
  }

  // Khung shoji: nan gỗ + giấy washi (DF.TRANSL đánh dấu giấy để bóng cành cây chỉ rơi trên giấy)
  function tmShoji(L, x0, x1, y0, y1, dark, nv, nh) {
    const koshi = y1 - 24, gx = (x1 - x0) / nv, gy = (koshi - y0) / nh, barX = [], pap = dark ? DF.OBJ | DF.TRANSL : DF.OBJ | DF.TRANSL | DF.UNLIT;
    for (let k = 1; k < nv; k++) barX.push(x0 + Math.round(k * gx));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const edge = x < x0 + 2 || x > x1 - 2 || y < y0 + 2 || y > y1 - 2 || (y >= koshi - 2 && y <= koshi);
      if (edge) { dfPut(L, x, y, TM_WOOD[x === x0 || y === koshi - 2 ? 4 : 3], x < x0 + 2 ? -0.5 : x > x1 - 2 ? 0.5 : 0, y === koshi - 2 ? -0.6 : 0, 66, DF.OBJ); continue; }
      if (y > koshi) { dfPut(L, x, y, (y - koshi) % 7 === 0 ? TM_WOOD[1] : TM_WOOD[2], 0, (y - koshi) % 7 === 1 ? -0.5 : 0, 70, DF.OBJ); continue; }
      if (barX.indexOf(x) !== -1 || Math.round((y - y0) % gy) === 0) tmPut(L, x, y, dark ? TM_WOOD[2] : TM_WOOD[3], 0, 0, 68, DF.OBJ);
      else {
        const v = (y - y0) / (koshi - y0);
        const c = dark ? 0xd8cbb2 : (v < 0.3 ? 0xfaf4e4 : v < 0.72 ? 0xf5ecd6 : 0xecdfc4);
        tmPut(L, x, y, c, 0, -0.1, 72, pap);
      }
    }
  }

  function tmInterior(dark, season, S, D, P) {
    const L = tmNewLayer(), W = TM_WOOD, winter = season === "winter", OBJ = DF.OBJ;
    // Nắng/trăng xiên qua cửa: chiếu ngược từng pixel sàn về mặt phẳng cửa để biết cột / shoji nào chắn
    const shade = function (x, y) {
      const xo = x - (y - 236) * 1.25;
      if (y > 259 - (x % 2) * 0) return 0.92;
      if (xo > 425 || (xo > -3 && xo < 11)) return 0.92;
      if (xo >= 11 && xo <= 36) return (Math.floor(xo - 11) % 6 === 0 || (y % 5 === 0)) ? 0.85 : 0.5;
      return 0;
    };
    // Sàn engawa: ván chạy dọc hiên, rộng dần về phía mắt nhìn
    const rows = [224, 226, 229, 233, 238, 243];
    for (let r = 0; r < 5; r++) for (let y = rows[r]; y < rows[r + 1]; y++) for (let x = TM.PIL_L + 1; x < VIRTUAL_W; x++) {
      const k = y - rows[r], jx = 120 + hash01(r, 1, 501) * 210, j = x === Math.round(TM.VPX + (jx - TM.VPX) * (y - TM.VPY) / 60);
      const grain = hash01((x + r * 37) >> 4, y, 503) > 0.72;
      let c = W[k === 0 ? 4 : grain ? 2 : 3];
      if (k === rows[r + 1] - rows[r] - 1 && r < 4 || j) c = W[1];
      if (winter && y - 224 < 3.2 + 1.5 * Math.sin(x * 0.045 + 1) + 1.1 * Math.sin(x * 0.13)) c = TM_SNOW[y === 224 ? 3 : y - 224 < 2 ? 2 : 1];
      tmPut(L, x, y, c, 0, k === 0 ? -0.95 : -0.72, 84, OBJ, shade(x, y));
    }
    // Ngưỡng cửa (shikii) với 2 rãnh trượt
    for (let y = 243; y <= 246; y++) for (let x = 0; x < VIRTUAL_W; x++) tmPut(L, x, y, W[[4, 1, 3, 0][y - 243]], 0, y === 243 ? -0.9 : -0.5, 80, OBJ, shade(x, y));
    // Tatami: chiếu lát theo phối cảnh, viền heri hội tụ về điểm tụ
    for (let y = 247; y < VIRTUAL_H; y++) for (let x = 0; x < VIRTUAL_W; x++) {
      const p = (y - TM.VPY) / (269 - TM.VPY), xf = TM.VPX + (x - TM.VPX) / p, m = ((xf - 20) % 150 + 150) % 150, id = Math.floor((xf - 20) / 150) & 1;
      const heri = m < 5 || (id ? y >= 256 && y <= 257 : false);
      const weave = (y & 1) ? 0 : 1;
      let c = [[0xb8a868, 0xc4b577], [0xaca266, 0xb8ae72]][id][weave];
      if (hash01(xf >> 3, y, 507) > 0.86) c = dfMixHex(c, 0x8f8a4e, 0.35);
      if (heri) c = (Math.floor(xf / 3) + (y >> 1)) % 4 === 0 ? 0x5d7a5e : 0x2f4a3c;
      tmPut(L, x, y, c, id ? 0.08 : -0.08, -0.72, 76, OBJ, shade(x, y));
    }
    // Trên cùng: vách trát + xà nageshi + kamoi
    for (let y = 0; y < TM.TOP; y++) for (let x = 0; x < VIRTUAL_W; x++) {
      let c, ny = 0, sh = 0.75;
      if (y < 8) c = y === 7 ? 0x9b8661 : hash01(x >> 3, y >> 1, 511) > 0.8 ? 0xc3ad84 : 0xcbb68e;
      else if (y < 17) { const g = hash01((x + (y >> 1) * 23) >> 5, y, 513); c = y === 8 ? W[4] : y > 14 ? W[1] : g > 0.7 ? W[2] : W[3]; ny = y === 8 ? -0.7 : y > 14 ? 0.5 : 0; sh = 0.45; } else c = y === 18 ? W[0] : W[2];
      tmPut(L, x, y, c, 0, ny, 58, OBJ, sh);
    }
    [66, 222, 378, 432].forEach(function (x) { // kugi-kakushi: ốp đồng che đinh
      [[0, -2], [-1, -1], [0, -1], [1, -1], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]].forEach(function (q) { dfPut(L, x + q[0], 11 + q[1], q[0] + q[1] < 0 ? 0xe0bd6a : 0xa8803c, q[0] * 0.3, q[1] * 0.3, 54, OBJ); });
    });
    tmShoji(L, 9, TM.SHOJI_L, TM.TOP, 242, dark, 3, 11);
    tmShoji(L, 438, 459, TM.TOP, 242, dark, 3, 11);
    tmShoji(L, 460, 481, TM.TOP, 242, dark, 3, 11);
    const pillar = function (x0, x1) {
      for (let y = TM.TOP; y <= 246; y++) for (let x = x0; x <= x1; x++) {
        const u = (x - x0) / (x1 - x0), g = hash01(x, y >> 5, 517) > 0.6;
        tmPut(L, x, y, y > 240 ? W[1] : x === x0 ? W[4] : g ? W[2] : W[3], (u - 0.5) * 1.3, 0, 60, OBJ, u > 0.35 ? 0.5 : 0);
      }
    };
    pillar(0, TM.PIL_L); pillar(TM.PIL_R0, TM.PIL_R1);

    // ---- Đồ đạc góc phải-dưới ----
    const PB = { x0: 300, y0: 18, x1: 478, y1: 268 };
    const ax = TM.ANDON_X, em = dark ? DF.UNLIT | DF.EMIS | OBJ : OBJ;
    for (let y = 211; y <= 246; y++) for (let x = ax - 9; x <= ax + 9; x++) {
      const dx = Math.abs(x - ax), dy = Math.abs(y - 231), post = dx >= 8 || y < 213 || y > 244 || y === 222 || y === 236;
      const heat = dx / 8 + dy / 17;
      dfPut(P, x, y, post ? 0x4e3024 : dark ? (heat < 0.55 ? 0xfff4cf : heat < 0.95 ? 0xffe09a : heat < 1.35 ? 0xf9c06a : 0xe89c4c) : 0xf3e8cf, post ? (x < ax ? -0.5 : 0.5) : 0, 0, 38, post ? OBJ : em);
    }
    tmBox(P, ax - 9, 247, ax - 8, 252, 0x4e3024, -0.4, 0, 38, OBJ); tmBox(P, ax + 8, 247, ax + 9, 252, 0x3c241c, 0.4, 0, 38, OBJ);
    tmBox(P, ax - 11, 253, ax + 11, 253, 0x7a4c36, 0, -0.8, 38, OBJ); tmBox(P, ax - 11, 254, ax + 11, 256, 0x4e3024, 0, 0.1, 38, OBJ);
    // Bàn sơn mài thấp
    for (let y = 249; y <= 253; y++) for (let x = 376 - (y - 249); x <= 434 + (y - 249) * 0.4; x++) dfPut(P, x, y, y === 249 ? 0xa35240 : (hash01(x >> 3, y, 521) > 0.75 ? 0x8a4032 : 0x79352b), 0, -0.85, 34, OBJ);
    tmBox(P, 372, 254, 436, 255, 0x4d211d, 0, 0.2, 34, OBJ);
    [375, 430].forEach(function (x) { tmBox(P, x, 256, x + 3, 264, 0x4d211d, -0.3, 0, 34, OBJ); });
    // Chén trà + đế
    tmBox(P, 388, 249, 398, 249, 0x3b2a24, 0, -0.6, 32, OBJ);
    for (let y = 242; y <= 248; y++) { const w = y < 247 ? 4 : 3; for (let x = -w; x <= w; x++) dfPut(P, 393 + x, y, y === 242 ? 0x8fae6a : y === 243 ? 0xdfe6dc : y === 245 ? 0x4d6e86 : 0xc6d0c8, x / 5, y === 242 ? -0.8 : 0, 32, OBJ); }
    // Lọ hoa theo mùa (ikebana)
    const vx = 421, prof = [2, 2, 3, 4, 5, 5, 5, 4, 3];
    prof.forEach(function (w, k) { for (let x = -w; x <= w; x++) dfPut(P, vx + x, 241 + k, k < 2 ? 0x9dc0b2 : x < -w + 2 ? 0xa9cbbd : 0x7ba394, x / (w + 1), 0, 32, OBJ); });
    const dot = function (x, y, c) { dfPut(P, x, y, c, 0, -0.4, 31, OBJ); dfPut(P, x + 1, y, c, 0.3, -0.2, 31, OBJ); };
    if (season === "autumn") { // susuki + dango ngắm trăng
      tmBox(P, 400, 248, 413, 248, 0xc79a62, 0, -0.6, 31, OBJ);
      [[0, 0], [5, 0], [10, 0], [2, -4], [7, -4], [5, -8]].forEach(function (q) { // viên tròn 4px, mỗi viên một mặt sáng / mặt tối
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if ((x % 3 || y % 3)) dfPut(P, 400 + q[0] + x, 244 + q[1] + y, x + y > 4 ? 0xc9b99d : 0xfaf5e8, x / 3 - 0.5, y / 3 - 0.6, 30, OBJ);
      });
    } else {
      const stem = season === "summer" ? 0x4f8248 : 0x5d4338, bl = { spring: [0xf6bccb, 0xfde4ea], summer: [0x6a62c4, 0xa49be6], winter: [0xc93a42, 0xf4c95a] }[season];
      [[-14, 22], [2, 29], [11, 18]].forEach(function (q, s) {
        for (let k = 0; k <= 20; k++) { const u = k / 20; dfPut(P, vx + q[0] * u + Math.sin(u * 3 + s) * 1.2, 241 - q[1] * u, stem, 0, 0, 32, OBJ); }
        const nb = season === "summer" ? 1 : 4;
        for (let k = 0; k < nb; k++) {
          const u = nb === 1 ? 1 : 0.45 + k * 0.18, x = Math.round(vx + q[0] * u + Math.sin(u * 3 + s) * 1.2) - (k % 2), y = Math.round(241 - q[1] * u);
          if (season !== "summer") { dot(x, y, bl[0]); dot(x, y - 1, k % 2 ? bl[0] : bl[1]); }
          if (season === "summer") { // hoa diên vĩ: 3 cánh dựng, 3 cánh rủ, họng vàng
            [[0, -3, 1], [-1, -2, 1], [1, -2, 1], [0, -2, 0], [-3, 0, 0], [-2, -1, 0], [2, -1, 0], [3, 0, 0], [-3, 1, 1], [3, 1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, 0], [0, 2, 1], [0, 1, 0], [-1, -1, 0], [1, -1, 0]].forEach(function (c) { dfPut(P, x + c[0], y + c[1], bl[c[2]], c[0] / 4, c[1] / 4 - 0.2, 31, OBJ); });
            dfPut(P, x, y - 1, 0xf5cf52, 0, -0.3, 31, OBJ); tmLine(P, vx - 1 + s, 241, vx + q[0] * 0.5 - 4 + s * 3, 241 - q[1] * 0.85, 1, 0x6da35a, 0, 0, 33, OBJ); }
        }
      });
    }
    // Đèn đồng treo hiên (tsuri-dōrō)
    const tx = TM.TSURI_X, BR = [0x3c4a40, 0x5a6b57, 0x7f8d6e, 0xa9ad82];
    for (let y = TM.TOP; y < 27; y++) dfPut(P, tx, y, BR[y % 2 ? 1 : 2], 0, 0, 50, OBJ);
    for (let k = 0; k < 4; k++) for (let x = -(2 + k * 2); x <= 2 + k * 2; x++) dfPut(P, tx + x, 27 + k - (Math.abs(x) === 8 ? 1 : 0), k === 3 ? BR[1] : BR[2], x / 9, -0.6, 50, OBJ);
    for (let y = 31; y <= 39; y++) for (let x = -5; x <= 5; x++) { const f = Math.abs(x) === 5 || x === 0 || y === 31 || y === 39 || y === 35; dfPut(P, tx + x, y, f ? BR[1] : dark ? (Math.abs(x) < 4 ? 0xffcf82 : 0xf0a850) : 0x8a8f74, x / 7, 0, 50, f || !dark ? OBJ : em); }
    tmBox(P, tx - 7, 40, tx + 7, 40, BR[2], 0, -0.5, 50, OBJ); tmBox(P, tx - 5, 41, tx + 5, 41, BR[0], 0, 0.5, 50, OBJ);
    dfOutline(P, dark ? 0x140f18 : 0x2e2024, 55, PB); dfMerge(L, P, PB);
    if (season === "autumn") [[-14, 25, 5], [-6, 32, 6], [5, 28, 5], [11, 19, 4]].forEach(function (q) { // cỏ lau susuki: vẽ sau outline để bông tơi, không viền
      for (let k = 0; k <= 34; k++) {
        const u = k / 34, x = vx + q[0] * u * u, y = 241 - q[1] * u + q[2] * u * u * u, s = q[0] < 0 ? -1 : 1;
        if (u < 0.6) { dfPut(L, x, y, 0x9a9650, 0, 0, 30, OBJ); continue; }
        dfPut(L, x, y, 0xf3e6c6, 0, -0.5, 30, OBJ); dfPut(L, x + s, y + 1, 0xd9c497, 0, 0, 30, OBJ);
        if (k % 3 === 0) { dfPut(L, x + s * 2, y + 2, 0xd9c497, 0, 0, 30, OBJ); dfPut(L, x - s, y, 0xf3e6c6, 0, -0.3, 30, OBJ); }
      }
    });
    // Bóng tiếp đất của bàn và đèn
    for (let x = 362; x <= 474; x++) for (let y = 257; y <= 265; y++) {
      const i = y * VIRTUAL_W + x; if (L.z[i] !== 76) continue;
      if ((x > 374 && x < 440 && y > 260 + ((x & 1) ? 0 : 1) - 3) || (x > 447 && y < 259)) L.ao[i] = 150;
    }
    // Vụn mùa trên hiên: cánh hoa / lá phong
    if (season === "spring" || season === "autumn") for (let k = 0; k < 15; k++) {
      const x = 60 + Math.floor(Math.pow(hash01(k, 1, 531), 0.7) * 360), y = 226 + Math.floor(hash01(k, 2, 531) * 16), i = y * VIRTUAL_W + x;
      if (L.z[i] !== 84) continue;
      dfPut(L, x, y, S.petal[k % 3], 0, -0.7, 83, OBJ); dfPut(L, x + 1, y, S.petal[(k + 1) % 3], 0, -0.7, 83, OBJ);
    }

    // Bóng cành cây in trên giấy shoji
    const sp = dfSprite(46, 120), leafy = !winter;
    const seg = function (x0, y0, x1, y1, w) { const n = 40; for (let k = 0; k <= n; k++) for (let j = 0; j < w; j++) dfSp(sp, lerp(x0, x1, k / n), lerp(y0, y1, k / n) + j, 1); };
    seg(45, 22, 26, 44, 3); seg(26, 44, 6, 52, 2); seg(30, 40, 20, 18, 1); seg(20, 47, 12, 76, 1); seg(38, 30, 34, 66, 1); seg(12, 51, 4, 34, 1);
    if (leafy) for (let k = 0; k < 26; k++) {
      const a = [[20, 18], [6, 52], [12, 76], [34, 66], [4, 34], [27, 42]][k % 6], x = a[0] + (hash01(k, 1, 541) - 0.5) * 15, y = a[1] + (hash01(k, 2, 541) - 0.5) * 17, r = 2 + Math.floor(hash01(k, 3, 541) * 2.6);
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy * 1.6 <= r * r) dfSp(sp, x + dx, y + dy, 1);
    }
    D.branch = []; for (let i = 0; i < sp.p.length; i++) if (sp.p[i] !== -1) D.branch.push([i % sp.w, (i / sp.w) | 0]);
    return L;
  }

  // Shishi-odoshi: ống tre đầy nước → gục xuống → bật lại gõ đá (một nhịp chung 9s)
  function tmShishi(t, dark) {
    const u = dfCyc(t, 9, 0.2), REST = -0.5, DOWN = 0.55;
    let a = REST + 0.1 * Math.min(1, u / 0.84);
    if (u > 0.84 && u <= 0.88) a = lerp(REST + 0.1, DOWN, (u - 0.84) / 0.04); else if (u > 0.88 && u <= 0.93) a = DOWN; else if (u > 0.93 && u <= 0.95) a = lerp(DOWN, REST, (u - 0.93) / 0.02); else if (u > 0.95 && u < 0.965) a = REST + 0.14;
    const px = 348, py = 213, ca = Math.cos(a), sa = Math.sin(a), hi = dark ? 0x5f7048 : 0xb9c46a, md = dark ? 0x414f36 : 0x8c9c48, lo = dark ? 0x2b3529 : 0x5c6a32;
    for (let k = -10; k <= 11; k++) { const x = px + k * ca, y = py + k * sa, nd = k === -4 || k === 5; tmBlendExt(x, y - 1, nd ? md : hi, 1); tmBlendExt(x, y, nd ? lo : md, 1); tmBlendExt(x, y + 1, lo, 1); }
    for (let k = 0; k < 13; k++) { tmBlendExt(359 + k, 202 - Math.round(k * 0.15), md, 1); tmBlendExt(359 + k, 203 - Math.round(k * 0.15), lo, 1); } // vòi tre
    const wc = dark ? 0x9fb8e4 : 0xeffafc;
    for (let y = 204; y < (a > 0 ? 220 : 208); y++) if ((y + Math.floor(t * 12)) % 4) tmBlendExt(358, y, wc, 0.8);
    if (a > 0.3) for (let k = 0; k < 7; k++) tmBlendExt(px + 11 * ca + 1 + (k > 3 ? 1 : 0), py + 11 * sa + k, wc, 0.85);
    if (u > 0.9) { const r = (u - 0.9) / 0.1; for (let k = 0; k < 28; k++) { const g = k / 28 * 6.283; tmBlendWater(336 + Math.cos(g) * (3 + r * 15), 214 + Math.sin(g) * (1 + r * 4), wc, (1 - r) * 0.6); } }
  }

  function tmWeather(D, t, wind, dark) {
    const S = D.S, season = D.season;
    const dim = function (c) { return dark ? dfMixHex(c, 0x3a4270, 0.35) : c; };
    if (season === "winter") {
      for (let k = 0; k < 150; k++) {
        const near = k % 5 === 0, v = near ? 26 : 13 + hash01(k, 1, 601) * 8, y = (hash01(k, 2, 601) * 210 + t * v) % 210 + 19;
        const x = (((hash01(k, 3, 601) * 520 - t * (near ? 9 : 5) * wind + Math.sin(t * 0.9 + k) * 4) % 420) + 420) % 420 + 20;
        tmBlendExt(x, y, S.petal[k % 3], near ? 0.95 : 0.7); if (near) tmBlendExt(x + 1, y, S.petal[1], 0.75);
      }
      return;
    }
    if (season === "summer") {
      if (!dark) return;
      for (let k = 0; k < 16; k++) { // đom đóm
        const x = 70 + hash01(k, 1, 611) * 330 + Math.sin(t * 0.37 + k * 2) * 13, y = 186 + hash01(k, 2, 611) * 34 + Math.cos(t * 0.46 + k) * 6, p = Math.sin(t * 1.5 + k * 1.9);
        if (p < 0.1) continue;
        tmBlendExt(x, y, 0xf4ffb0, p); tmGlowExt(x, y, 4, 0xb6d65a, 0.3 * p);
      }
      return;
    }
    const n = season === "spring" ? 52 : 30;
    for (let k = 0; k < n; k++) {
      const v = 9 + hash01(k, 1, 621) * 8, span = 212, prog = hash01(k, 2, 621) * span + t * v, y = 18 + prog % span, gen = Math.floor(prog / span);
      const x = 440 - hash01(k, 3 + gen, 621) * 390 - (prog % span) * 0.55 * wind + Math.sin(t * 1.3 + k * 1.7) * 6;
      const c = dim(S.petal[k % 3]), open = Math.floor(t * 4 + k) % 3;
      tmBlendExt(x, y, c, 0.95); if (open) tmBlendExt(x + 1, y + (open === 2 ? 1 : 0), c, 0.85);
      if (season === "autumn" && open === 1) tmBlendExt(x, y + 1, c, 0.9);
    }
    for (let k = 0; k < 3; k++) { // vài cánh lọt vào gian phòng
      const u = dfCyc(t, 13, k / 3), x = 330 - u * 170 - k * 50 + Math.sin(t * 1.2 + k) * 7, y = 196 + u * 66;
      if (u < 0.92 && y > 224) { dfBlend(x, y, dim(S.petal[k]), 0.95); dfBlend(x + 1, y, dim(S.petal[k]), 0.95); }
    }
  }

  function tmIndoor(D, t, focusActive, dark, flick, boost, wind) {
    const fl = dfLayersNow[1].LB.G.fl, sway = Math.round(Math.sin(t * 0.8) * 1.4 * wind), sway2 = Math.round(Math.sin(t * 0.8 - 0.9) * 1.2 * wind);
    const sc = dark ? 0x1c2444 : 0xa38f74, sa = dark ? 0.2 : 0.42;
    for (let k = 0; k < D.branch.length; k++) {
      const q = D.branch[k], sx = q[0] < 22 ? sway : sway2;
      [[437 + q[0] + sx, 44 + q[1]], [-8 + q[0] + sx, 78 + q[1]]].forEach(function (p) {
        if (p[0] < 0 || p[0] >= VIRTUAL_W) return;
        const i = p[1] * VIRTUAL_W + p[0]; if (dfTopL[i] === 1 && (fl[i] & DF.TRANSL)) dfBlendI(i, sc, sa);
      });
    }
    if (dark) { dfGlow(TM.ANDON_X, 230, 20, 0xffb860, 0.1 * boost * flick); dfGlow(TM.TSURI_X, 35, 12, 0xff9c48, 0.13 * boost); tmGlowExt(TM.TORO_X, 205, 11, 0xff9a40, 0.22 * boost * flick); } else if (focusActive) dfGlow(TM.ANDON_X, 230, 13, 0xffd89a, 0.2 * flick);
    // Hơi trà
    for (let k = 0; k < 6; k++) {
      const u = dfCyc(t, 4.2, k / 6), x = 393 + Math.round(Math.sin(u * 5 + t * 0.4 + k) * 2), y = Math.round(240 - u * 17), a = (1 - u) * (focusActive ? 0.55 : 0.36);
      dfBlend(x, y, 0xf6f2ea, a); if (u > 0.3) dfBlend(x + 1, y - 1, 0xf6f2ea, a * 0.7);
    }
    if (focusActive) { // nén hương tập trung trên bàn
      for (let y = 238; y < 249; y++) dfPx(381, y, 0x7a5a3a);
      dfRect(379, 248, 5, 1, 0x8a8f94); dfPx(381, 237, Math.floor(t * 3) % 3 ? 0xff7a3a : 0xffb45a);
      for (let k = 0; k < 9; k++) { const u = dfCyc(t, 5.5, k / 9); dfBlend(381 + Math.sin(u * 7 + t * 0.6) * 2.6 * u, 236 - u * 30, dark ? 0xb8bcd4 : 0xffffff, (1 - u) * 0.5); }
    }
    if (D.season === "summer") { // fūrin
      const s = Math.sin(t * 1.7) * 2.2 * wind, x0 = 352;
      for (let y = 20; y < 26; y++) dfPx(x0, y, dark ? 0x9aa6c4 : 0x5a5f6a);
      [2, 4, 5, 5, 5, 5, 5, 4].forEach(function (w, k) { // bầu thủy tinh: vành sáng, vệt bóng bên trái, nét cá vàng lượn chéo
        for (let x = -w; x <= w; x++) {
          const rim = Math.abs(x) === w || k === 0 || k === 7, fish = (k === 3 && x >= 0 && x <= 2) || (k === 4 && x >= -2 && x <= 1) || (k === 2 && x === 3);
          dfBlend(x0 + x, 26 + k, fish ? 0xe8574a : rim ? 0xdff6fb : x === -w + 2 && k < 5 ? 0xffffff : 0x8fcbe0, fish ? 0.95 : rim ? 0.85 : x === -w + 2 ? 0.8 : 0.42);
        }
      });
      for (let y = 34; y < 39; y++) dfPx(x0 + s * (y - 30) / 12, y, dark ? 0x9aa6c4 : 0x5a5f6a);
      for (let y = 39; y < 52; y++) for (let x = -2; x <= 2; x++) dfPx(x0 + x + s * (y - 30) / 12, y, y > 42 && y < 49 && x === 0 && y % 2 ? 0xc65a4c : dark ? 0xb9bfd6 : 0xf6f1e2);
    }
  }

  DF_SCENES.temple = {
    seasonal: true,
    bake: function (dark, season) {
      const S = TM_SEASON[season] || TM_SEASON.spring, winter = season === "winter";
      const L = tmNewLayer(), D = { dark: dark, season: season, crowns: [], stars: [], leaf: [], pond: null };
      const HAZE = dark ? S.hazeN : S.hazeD;
      const hz = function (f) { return function (c) { return dfMixHex(c, HAZE, f); }; };
      const UNL = DF.UNLIT, sky = dark ? S.night : S.day;
      tmSky(L, 186, sky);

      if (dark) {
        const mx = TM.MOON_X, my = TM.MOON_Y, mr = season === "autumn" ? 14 : 11;
        const hot = season === "autumn" ? [0xfff0cc, 0xf7dda6, 0xe3bf86] : [0xfbfcff, 0xe6ebf4, 0xc6d0e2];
        for (let dy = -30; dy <= 30; dy++) for (let dx = -30; dx <= 30; dx++) {
          const d = Math.hypot(dx, dy), x = mx + dx, y = my + dy;
          if (d <= mr + 0.3) {
            const cr = Math.sin(dx * 0.55 + 1) + Math.cos(dy * 0.6 + dx * 0.2);
            dfPut(L, x, y, dx + dy < -mr * 0.75 ? hot[0] : cr > 1.25 && d < mr - 2 ? hot[2] : hot[1], 0, 0, 248, DF.SKY | UNL);
          } else if (d < mr + 13) {
            const c = L.col[y * VIRTUAL_W + x], f = d < mr + 5 ? 0.17 : 0.07;
            dfPut(L, x, y, dfMixHex(c, hot[2], f), 0, 0, 249, DF.SKY | UNL);
          }
        }
        for (let k = 0; k < 74; k++) {
          const x = Math.floor(hash01(k, 1, 205) * VIRTUAL_W), y = 22 + Math.floor(Math.pow(hash01(k, 2, 205), 1.4) * 100), b = hash01(k, 3, 205);
          if (Math.hypot(x - mx, y - my) < 30) continue;
          dfPut(L, x, y, b > 0.84 ? 0xf6f8ff : dfMixHex(sky[2], 0xb8c6ea, 0.55), 0, 0, 249, DF.SKY | UNL);
          if (b > 0.84) D.stars.push({ x: x, y: y, k: k });
        }
      }

      // Núi xa → đồi rừng: mỗi lớp một sắc, lùi dần vào sương
      const ridge = function (x, k) {
        if (k === 0) return 139 - 25 * Math.exp(-Math.pow((x - 138) / 74, 2)) - 13 * Math.exp(-Math.pow((x - 262) / 50, 2)) - 5 * Math.sin(x * 0.031 + 0.5) - 2 * Math.sin(x * 0.11);
        if (k === 1) return 157 - 11 * Math.exp(-Math.pow((x - 44) / 58, 2)) - 13 * Math.exp(-Math.pow((x - 238) / 62, 2)) - 3 * Math.sin(x * 0.047 + 2) - 1.4 * Math.sin(x * 0.19);
        return 171 - 9 * Math.exp(-Math.pow((x - 300) / 72, 2)) - 2.5 * Math.sin(x * 0.06 + 1) - 1.5 * Math.sin(x * 0.27);
      };
      const RY = [0, 1, 2].map(function (k) { const a = new Float32Array(VIRTUAL_W); for (let x = 0; x < VIRTUAL_W; x++) a[x] = ridge(x, k); return a; });
      const nightC = function (c, f) { return dark ? dfMixHex(c, 0x1a2348, f) : c; };
      [[S.far, 0.56, 236], [S.mid, 0.4, 226]].forEach(function (pl, k) {
        const C = hz(pl[1]), base = nightC(pl[0], 0.55);
        const lit = C(winter ? dfMixHex(base, dark ? 0xaebfe4 : 0xffffff, 0.34) : dfMixHex(base, dark ? 0x9fb0dc : 0xfff3dc, 0.15)), body = C(base), foot = hz(Math.min(0.9, pl[1] + 0.26))(base);
        for (let x = TM.VX0; x <= TM.VX1; x++) {
          const top = Math.round(RY[k][x]), brk = top + 21 - k * 6 + 3 * Math.sin(x * 0.08);
          for (let y = top; y < (k ? 187 : 174); y++) tmPut(L, x, y, y > brk ? foot : body, 0, 0, pl[2], UNL);
        }
        // Sống núi bắt sáng: các mảng tam giác thuôn dần xuống sườn, độ rộng không đều
        for (let x0 = 14, n = 0; x0 < TM.VX1; n++) {
          const w = 7 + hash01(n, k, 351) * (k ? 9 : 15), len = 9 + hash01(n, k, 353) * (k ? 8 : 14);
          for (let d = 0; d < len; d++) for (let j = 0; j < w * (1 - d / len); j++) {
            const x = Math.round(x0 + j + d * 0.75);
            if (x >= TM.VX0 && x <= TM.VX1) tmPut(L, x, Math.round(RY[k][x] + d), lit, 0, 0, pl[2], UNL);
          }
          x0 += w + 6 + hash01(n, k, 355) * (k ? 14 : 24);
        }
        if (winter) for (let x = TM.VX0; x <= TM.VX1; x++) { // chỏm tuyết liền mạch dọc đỉnh núi
          const n = 3 + Math.round(2.2 + 1.8 * Math.sin(x * 0.21 + k) + 1.4 * Math.sin(x * 0.57));
          for (let d = 0; d < n - k; d++) tmPut(L, x, Math.round(RY[k][x] + d), C(dfMixHex(base, dark ? 0xc4d2f0 : 0xffffff, d < 2 ? 0.75 : 0.55)), 0, 0, pl[2], UNL);
        }
      });
      // Tháp nhỏ trên đồi xa (silhouette thuần)
      const farC = [hz(0.34)(nightC(0x5c5a68, 0.5)), hz(0.5)(nightC(0x8f7a78, 0.5))];
      for (let k = 0; k < 3; k++) {
        const y = 145 - k * 6, w = 8 - k;
        for (let x = -w; x <= w; x++) { dfPut(L, 214 + x, y - 4 - (Math.abs(x) === w ? 1 : 0), farC[0], 0, 0, 224, UNL); if (Math.abs(x) < w - 2) dfPut(L, 214 + x, y - 5, farC[0], 0, 0, 224, UNL); }
        for (let yy = y - 3; yy <= y; yy++) for (let x = -(w - 4); x <= w - 4; x++) dfPut(L, 214 + x, yy, farC[1], 0, 0, 224, UNL);
      }
      for (let y = 118; y < 128; y++) dfPut(L, 214, y, farC[0], 0, 0, 224, UNL);

      // Rừng gần sau tường chùa: tuyết tùng nhọn + tán tròn đổi màu theo mùa
      const nearBase = hz(0.28)(S.near[0]);
      for (let x = TM.VX0; x <= TM.VX1; x++) for (let y = Math.round(RY[2][x]); y < 196; y++) tmPut(L, x, y, nearBase, 0, -0.3, 214, DF.OBJ);
      const nearRamp = [S.near[0], dfMixHex(S.near[0], S.near[1], 0.6), S.near[1], S.near[2]].map(hz(0.2));
      const cedar = TM_PINE.map(hz(0.3));
      for (let k = 0; k < 34; k++) {
        const x = k * 13 + hash01(k, 1, 301) * 10, r = hash01(k, 2, 301), y = ridge(x, 2) + 3 + r * 6;
        if (x < 24) continue;
        if (x > 436) break;
        if (r > 0.62) {
          const h = 17 + Math.floor(hash01(k, 3, 301) * 10);
          for (let j = 0; j < h; j++) {
            const w = Math.round((j / h) * 4.2 + ((j % 4) - 1.5) * 0.5);
            for (let dx = -w; dx <= w; dx++) dfPut(L, x + dx, y - h * 0.55 + j, winter && j % 4 === 0 && dx <= 0 ? hz(0.15)(TM_SNOW[2]) : cedar[dx < 0 ? 2 : 1], dx / (w + 1) * 0.7, -0.2, 212, DF.OBJ);
          }
        } else dfLeafCluster(L, x, y, 8 + r * 9, 6 + r * 5, k + 11, nearRamp, 211, DF.OBJ);
      }

      const snow = winter;
      const midS = tmPagoda(L, { cx: TM.MID_X, base: 171, n: 3, R0: 23, R1: 18, b0: 11, b1: 8, p0: 19, p1: 17, up: 2, spire: 13, C: hz(dark ? 0.3 : 0.32), z: 200, snow: snow, seed: 40, fine: false });
      for (let k = 0; k < 7; k++) dfLeafCluster(L, 258 + k * 11, 177 + hash01(k, 4, 303) * 5, 9, 7, k + 60, nearRamp, 196, DF.OBJ);
      const hall = tmHall(L, { cx: TM.HALL_X, base: 189, C: hz(0.12), z: 184, snow: snow });

      // Tường vôi bao quanh (tsuiji-bei): mũ ngói, 5 chỉ ngang
      for (let x = TM.VX0; x < 268; x++) {
        for (let y = 181; y <= 193; y++) {
          const r = y - 181;
          let c, ny = 0, sh = 0;
          if (r === 0) { c = winter ? TM_SNOW[3] : TM_TILE[3]; ny = -0.8; } else if (r <= 2) { c = winter && r === 1 ? TM_SNOW[2] : (x % 4 === 0 ? TM_TILE[1] : TM_TILE[2]); ny = -0.6; } else if (r === 3) { c = TM_TILE[0]; ny = 0.4; } else if (r <= 10) { c = r % 2 ? 0xcfa77f : 0xead9bd; sh = r < 6 ? 0.6 : 0; } else c = TM_STONE[r === 11 ? 3 : 2];
          tmPut(L, x, y, hz(0.16)(c), 0, ny, 190, DF.OBJ, sh);
        }
      }

      // Nền vườn, thềm đá, lối sỏi
      for (let x = TM.VX0; x <= TM.VX1; x++) {
        const pt = tmPondTop(x);
        for (let y = x < 268 ? 193 : 189; y < pt; y++) {
          const path = Math.abs(x - TM.HALL_X - (y - 189) * 1.2) < 7 + (y - 189) * 0.5;
          const n = hash01((x + (y % 3) * 7) >> (y & 1 ? 4 : 3), y, 307);
          dfPut(L, x, y, path ? (winter ? TM_SNOW[n > 0.6 ? 2 : 3] : n > 0.7 ? 0xb8ac98 : 0xd2c7b2) : S.moss[n > 0.86 ? 3 : n > 0.24 ? 2 : 1], 0, -0.75, 176, DF.OBJ);
        }
      }
      [[354, 15], [270, 17], [421, 15], [226, 12], [TM.HALL_X, 30]].forEach(function (q) { // bóng đổ của tán cây / mái điện lên rêu
        for (let y = 190; y < 200; y++) for (let x = q[0] - q[1]; x <= q[0] + q[1] + 6; x++) {
          const i = y * VIRTUAL_W + x; if (L.z[i] === 176 && Math.abs(x - q[0] - 3) < q[1] + 2 - Math.abs(y - 194) * 1.5) L.sh[i] = 170;
        }
      });
      const HB = { x0: 336, y0: 20, x1: 430, y1: 196 }, SUB = tmNewLayer(), H = SUB;
      D.storeys = tmPagoda(H, { cx: TM.HERO_X, base: TM.HERO_BASE, n: 5, R0: 40, R1: 30, b0: 20, b1: 13, p0: 27, p1: 23, up: 4, C: function (c) { return c; }, z: 160, snow: snow, seed: 20, fine: true });
      for (let k = 0; k < 3; k++) for (let x = -(25 + k * 3); x <= 25 + k * 3; x++) {
        const seam = (x + 90 + k * 4) % 9 === 0;
        tmPut(H, TM.HERO_X + x, TM.HERO_BASE + 1 + k, seam ? TM_STONE[1] : TM_STONE[k === 0 ? 4 : 3], 0, k === 0 ? -0.8 : 0.05, 158, DF.OBJ);
      }
      dfOutline(H, dark ? 0x171426 : 0x33232c, 161, HB); dfMerge(L, H, HB);

      // Cây theo mùa + tùng uốn + bụi cắt tròn ven ao
      const TB = { x0: 180, y0: 120, x1: 430, y1: 205 }, T = tmReuse(SUB, HB);
      tmTree(T, D, 354, 194, 34, 5, S, winter, 150);
      tmTree(T, D, 270, 194, 40, 9, S, winter, 150);
      tmTree(T, D, 421, 194, 36, 14, S, winter, 150);
      tmPine(T, 226, 196, 0.95, winter, 148, 3);
      [[298, 195, 8, 5], [311, 196, 6, 4], [246, 196, 6, 4], [402, 196, 7, 5], [340, 196, 5, 3]].forEach(function (q, k) {
        dfLeafCluster(T, q[0], q[1] - 1, q[2], q[3], k + 80, S.shrub, 146, DF.OBJ);
      });
      if (!winter) dfOutline(T, dark ? 0x181a2e : dfMixHex(S.leaf[0], 0x2a2430, 0.6), 151, TB);
      dfMerge(L, T, TB);

      // Ao: gương phản chiếu (tính lại mỗi frame từ chính ảnh đã chiếu sáng)
      const wBase = dark ? S.waterN : S.waterD, pi = [], ps = [];
      const wRow = []; for (let y = 0; y < 226; y++) wRow.push(dfMixHex(wBase, dark ? 0x0a1026 : 0x24505e, clamp((y - 197) / 60, 0, 1)));
      for (let x = TM.VX0; x <= TM.VX1; x++) {
        const pt = tmPondTop(x);
        for (let y = pt; y < 226; y++) tmPut(L, x, y, wRow[y], 0, 0, 240, DF.WATER | UNL);
        for (let k = 0; k < (hash01(x >> 2, 3, 311) > 0.55 ? 2 : 1); k++) dfPut(L, x, pt - 1 + k, TM_STONE[k ? 1 : 2], 0, k ? 0.3 : -0.5, 172, DF.OBJ);
      }
      // Bờ gần bên phải + đá + đèn đá yukimi
      const NB = { x0: 20, y0: 180, x1: 440, y1: 228 }, N = tmReuse(SUB, TB);
      for (let x = 340; x < 440; x++) for (let y = tmNearBank(x); y < 227; y++) {
        const r = y - tmNearBank(x);
        dfPut(N, x, y, r === 0 ? S.moss[3] : r < 3 ? S.moss[2] : S.moss[1], 0, r < 2 ? -0.85 : -0.3, 122, DF.OBJ);
      }
      tmRock(N, 368, 224, 9, 6, 2, 120, snow); tmRock(N, 414, 222, 9, 8, 5, 121, snow); tmRock(N, 60, 226, 13, 6, 4, 120, snow); tmRock(N, 78, 226, 8, 4, 7, 120, snow);
      tmRock(N, 218, 199, 6, 4, 8, 140, snow); tmRock(N, 204, 199, 4, 3, 3, 140, snow); tmRock(N, 330, 199, 5, 3, 1, 140, snow);
      const lx = TM.TORO_X, ly = 216; // yukimi-dōrō
      for (let x = -9; x <= 9; x++) {
        const h = 4 - Math.round(4 * Math.pow(Math.abs(x) / 9, 1.8));
        for (let k = -h; k <= 1; k++) dfPut(N, lx + x, ly - 15 + k, snow && k < 0 ? TM_SNOW[3] : TM_STONE[k <= 0 ? 3 : 1], x / 12, k === 1 ? 0.6 : -0.7, 116, DF.OBJ);
      }
      tmBox(N, lx - 1, ly - 21, lx + 1, ly - 19, TM_STONE[3], 0, -0.3, 116, DF.OBJ);
      for (let y = ly - 13; y <= ly - 8; y++) for (let x = -5; x <= 5; x++) {
        const win = Math.abs(x) > 0 && Math.abs(x) < 4 && y > ly - 13 && y < ly - 8;
        dfPut(N, lx + x, y, win ? (dark ? 0xffc36c : 0x3a3c42) : TM_STONE[2], x / 7, 0, 116, win && dark ? DF.OBJ | UNL | DF.EMIS : DF.OBJ);
      }
      tmBox(N, lx - 6, ly - 7, lx + 6, ly - 6, TM_STONE[3], 0, -0.6, 116, DF.OBJ);
      for (let k = 0; k < 7; k++) { tmBox(N, lx - 5 - (k >> 1), ly - 5 + k, lx - 4 - (k >> 1), ly - 5 + k, TM_STONE[2], -0.5, 0, 116, DF.OBJ); tmBox(N, lx + 4 + (k >> 1), ly - 5 + k, lx + 5 + (k >> 1), ly - 5 + k, TM_STONE[1], 0.5, 0, 116, DF.OBJ); }
      // Trụ máng tre shishi-odoshi
      tmLine(N, 344, 226, 347, 213, 1, 0x8c9c48, -0.3, 0, 118, DF.OBJ); tmLine(N, 352, 226, 349, 213, 1, 0x6d7d3f, 0.3, 0, 118, DF.OBJ);
      tmRock(N, 338, 225, 5, 4, 6, 119, snow);
      dfOutline(N, dark ? 0x141828 : 0x2b3036, 123, NB); dfMerge(L, N, NB);

      dfBakeAO(L, dark ? 0.5 : 0.42, { x0: TM.VX0, y0: 96, x1: TM.VX1, y1: 224 });
      const LB0 = dfBakeLight(L, dark
        ? { lx: -0.6, ly: -0.78, amb: [0.17, 0.2, 0.34], key: [0.36, 0.44, 0.72], clamp: 0.98 }
        : { lx: -0.72, ly: -0.62, amb: S.ambD, key: S.keyD, clamp: 1.05 });

      // Chỉ số pixel ao còn nhìn thấy
      for (let y = 195; y < 224; y++) for (let x = TM.SHOJI_L + 1; x < TM.PIL_R0; x++) {
        const i = y * VIRTUAL_W + x; if (L.fl[i] & DF.WATER) { pi.push(i); ps.push(tmPondTop(x)); }
      }
      D.pond = Int32Array.from(pi); D.pondTop = Uint8Array.from(ps);
      const keep = function (zz) { return function (i) { return L.z[i] === zz; }; };
      D.storeys.forEach(function (s) { s.px = s.px.filter(keep(160)); });
      midS.forEach(function (s) { s.px = s.px.filter(keep(200)); });
      hall.px = hall.px.filter(keep(184)); D.mid = midS; D.hall = hall;
      if (!winter) for (let i = 130 * VIRTUAL_W; i < 200 * VIRTUAL_W; i++) if (L.z[i] === 150 && (L.fl[i] & DF.TRANSL) && hash01(i % VIRTUAL_W, (i / VIRTUAL_W) | 0, 331) > 0.72) D.leaf.push(i);

      const LI = tmInterior(dark, season, S, D, tmReuse(SUB, NB));
      dfBakeAO(LI, dark ? 0.55 : 0.4, { x0: 340, y0: 205, x1: 479, y1: 269 });
      const LB1 = dfBakeLight(LI, dark
        ? { lx: -0.5, ly: -0.8, amb: [0.055, 0.062, 0.12], key: [0.13, 0.18, 0.36], clamp: 0.9 }
        : { lx: -0.62, ly: -0.74, amb: [0.37, 0.35, 0.38], key: [1.12, 0.96, 0.7], clamp: 1.03 });

      D.clouds = [];
      for (let k = 0; k < 4; k++) {
        const big = season === "summer" ? 1.35 : 1, w = Math.round((44 + hash01(k, 1, 341) * 46) * big), h = Math.round((9 + hash01(k, 2, 341) * 6) * big);
        const cc = dark ? [dfMixHex(sky[3], 0xaab8e0, 0.16), sky[3], sky[2]] : [0xffffff, dfMixHex(sky[4], 0xffffff, 0.45), dfMixHex(sky[3], 0xffffff, 0.18)];
        D.clouds.push({ s: dfCloudSprite(w, h, k + 31, cc[0], cc[1], cc[2]), x0: k * 155 + hash01(k, 3, 341) * 60, y: 34 + ((k * 2) % 3) * 23 + Math.round(hash01(k, 4, 341) * 8), v: 1.1 + hash01(k, 5, 341) * 1.2 });
      }
      D.bird = DF_GULL.map(function (g) { return dfAscii(g, { O: 0x4b5566 }); });
      D.haze = HAZE; D.S = S;
      return { layers: [LB0, LB1], D: D, dark: dark };
    },

    frame: function (B, t, focusActive, habitDone) {
      const D = B.D, dark = B.dark, S = D.S, season = D.season, done = Math.min(5, habitDone || 0);
      const boost = focusActive ? 1.2 : 1, wind = focusActive ? 0.6 : 1;
      const flick = 1 + (hash01(Math.floor(t * 6), 1, 401) - 0.5) * 0.08; // held steps, không nhấp nháy liên tục
      dfCompose(B.layers[0], 0);
      dfCompose(B.layers[1], 1);

      // ---- Ánh sáng deferred ----
      const lit = dark ? 1 + done : done; // số tầng tháp sáng đèn (ban đêm tầng trệt luôn sáng)
      const warm = [1, 0.72, 0.38];
      if (dark) {
        for (let k = 0; k < Math.min(5, lit); k++) dfLight(D.storeys[k].x, D.storeys[k].y + 2, 30, warm, 0.95 * boost, 0);
        dfLight(D.hall.x, D.hall.y + 3, 38, warm, 0.8 * boost, 0);
        dfLight(TM.TORO_X, 206, 36, warm, 1.15 * boost * flick, 0);
        dfLight(TM.ANDON_X, 232, 150, [1, 0.62, 0.27], 2.5 * boost * flick, 1);
        dfLight(TM.TSURI_X, 36, 62, [1, 0.66, 0.32], 0.8 * boost, 1);
      } else if (focusActive) {
        dfLight(TM.ANDON_X, 230, 92, [1, 0.78, 0.48], 0.5 * flick, 1);
      }
      dfResolve();

      // ---- Trời ----
      if (dark) {
        for (let k = 0; k < D.stars.length; k++) {
          const s = D.stars[k];
          if (hash01(s.k, Math.floor(t * 1.3), 7) > 0.6) { tmAddSky(s.x - 1, s.y, 0x9fb0d8, 0.4); tmAddSky(s.x + 1, s.y, 0x9fb0d8, 0.4); tmAddSky(s.x, s.y - 1, 0x9fb0d8, 0.4); tmAddSky(s.x, s.y + 1, 0x9fb0d8, 0.4); }
        }
        const su = dfCyc(t, 17, 0.4);
        if (su < 0.045) for (let k = 0; k < 13; k++) tmAddSky(96 + (su / 0.045) * 92 - k * 2.4, 40 + (su / 0.045) * 30 - k * 0.8, 0xe8f0ff, (1 - k / 13) * 0.8);
      }
      for (let k = 0; k < D.clouds.length; k++) {
        const c = D.clouds[k], span = VIRTUAL_W + c.s.w * 2;
        dfBlit(c.s, ((c.x0 + t * c.v * wind) % span) - c.s.w, c.y, { mask: dfSkyOnly, alpha: dark ? 0.75 : 0.9 });
      }
      if (!dark) {
        for (let k = 0; k < 4; k++) {
          const u = dfCyc(t, 46, 0.1), bx = -30 + u * 420 - k * 11 + (k === 2 ? 5 : 0), by = 92 - u * 36 + (k % 2 ? 6 : 0) + k * 2 + Math.sin(t * 0.8 + k) * 1.5;
          dfBlit(D.bird[Math.floor(t * 3.4 + k * 0.7) % 4 === 0 ? 1 : 0], bx, by, { mask: dfSkyOnly });
        }
      }

      // ---- Sương vờn chân núi (nằm giữa các lớp theo z) ----
      const z0 = dfBG.z;
      for (let b = 0; b < 3; b++) {
        const cy = 150 + b * 12, zMax = b === 2 ? 205 : 222, sp = (b % 2 ? -1 : 1) * (2.2 + b) * wind;
        for (let x = TM.SHOJI_L + 1; x < TM.PIL_R0; x++) {
          const q = x + t * sp, d = Math.sin(q * 0.021 + b * 2.1) + 0.6 * Math.sin(q * 0.047 + b) + 0.25 * Math.sin(q * 0.13);
          if (d < 0.15) continue;
          const hh = Math.round(1 + d * 2.6), top = cy - hh;
          for (let y = top; y <= cy + 1; y++) {
            const i = y * VIRTUAL_W + x;
            if (dfTopL[i] === 0 && z0[i] > zMax && z0[i] < 245) dfBlendI(i, D.haze, y === top ? 0.3 : 0.55);
          }
        }
      }

      // ---- Cửa sổ sáng đèn ----
      const glowPx = function (list, c0, c1, a) { for (let k = 0; k < list.length; k++) { const i = list[k]; if (dfTopL[i] === 0) dfBlendI(i, ((i % VIRTUAL_W) + ((i / VIRTUAL_W) | 0)) % 3 === 0 ? c1 : c0, a); } };
      for (let k = 0; k < Math.min(5, lit); k++) glowPx(D.storeys[k].px, dark ? 0xffcf7a : 0xffdc94, dark ? 0xf2a850 : 0xfbc777, dark ? 0.95 : 0.85);
      if (dark) { glowPx(D.hall.px, 0xf9c168, 0xe39a48, 0.9); for (let k = 0; k < 3; k++) glowPx(D.mid[k].px, 0xe0a860, 0xc98b50, 0.6); }
      if (dark && done >= 5) dfGlow(TM.HERO_X, 36, 9, 0xffdf9a, 0.22 + 0.06 * Math.sin(t * 1.2));

      // Khói hương trước chính điện
      const nS = focusActive ? 11 : 7;
      for (let k = 0; k < nS; k++) {
        const u = dfCyc(t, 7.5, k / nS), x = 331 + Math.round(Math.sin(u * 5 + k * 0.4 + t * 0.25) * 2.4 * u + u * 5 * wind), y = Math.round(187 - u * 34);
        const a = (1 - u) * (dark ? 0.32 : 0.5);
        tmBlendExt(x, y, dark ? 0x9aa4c6 : 0xf5f3f0, a); tmBlendExt(x + 1, y, dark ? 0x9aa4c6 : 0xf5f3f0, a * 0.8);
        if (u > 0.35) { tmBlendExt(x, y - 1, dark ? 0x9aa4c6 : 0xf5f3f0, a * 0.6); tmBlendExt(x + 1, y - 1, dark ? 0x9aa4c6 : 0xf5f3f0, a * 0.5); }
      }
      // Gió lướt qua tán lá: một sóng chung, tán nào cũng trễ pha theo x
      const hi = S.leaf[dark ? 2 : 4];
      for (let k = 0; k < D.leaf.length; k++) {
        const i = D.leaf[k], x = i % VIRTUAL_W;
        if (dfTopL[i] === 0 && Math.sin(Math.floor(t * 8) / 8 * 1.5 * wind - x * 0.09 + ((i / VIRTUAL_W) | 0) * 0.05 + (k % 7) * 0.12) > 0.62) dfBlendI(i, hi, dark ? 0.35 : 0.7);
      }

      // ---- Ao phản chiếu ----
      const pond = D.pond, pt = D.pondTop, out = dfOut32, tt = Math.floor(t * 10) / 10;
      let rowY = -1, dxA = 0;
      for (let k = 0; k < pond.length; k++) {
        const i = pond[k], y = (i / VIRTUAL_W) | 0, x = i - y * VIRTUAL_W, dep = y - pt[k];
        if (dfTopL[i] !== 0) continue;
        if (y !== rowY) { rowY = y; dxA = Math.round((Math.sin(tt * 1.3 + y * 1.1) + 0.6 * Math.sin(y * 0.47 - tt * 0.9)) * (0.4 + (y - 197) * 0.055)); }
        const sx = clamp(x + (dep > 1 ? dxA : 0), TM.SHOJI_L + 1, TM.PIL_R0 - 1), sy = 195 - Math.floor((y - 195) * 2.4); // mặt nước phẳng: một trục phản chiếu cho cả ao, bờ cong chỉ che bớt
        const s = out[sy * VIRTUAL_W + sx], d = out[i], a = 0.78 - dep * 0.012;
        const r = (d & 255) + ((s & 255) - (d & 255)) * a, g = ((d >>> 8) & 255) + (((s >>> 8) & 255) - ((d >>> 8) & 255)) * a, bl = ((d >>> 16) & 255) + (((s >>> 16) & 255) - ((d >>> 16) & 255)) * a;
        out[i] = (0xff000000 | (bl << 16) | (g << 8) | r) >>> 0;
      }
      const streak = dark ? 0x8fa4d8 : 0xf4fbfc;
      for (let k = 0; k < 26; k++) {
        const y = 200 + Math.floor(Math.pow(hash01(k, 1, 411), 0.8) * 23), len = 3 + Math.floor((y - 198) * 0.35 + hash01(k, 2, 411) * 4);
        const ph = dfCyc(t, 5 + hash01(k, 3, 411) * 4, hash01(k, 4, 411)); if (ph > 0.6) continue;
        const x0 = TM.SHOJI_L + 2 + Math.floor(hash01(k, 5 + Math.floor(t / 9 + k), 411) * 380);
        for (let j = 0; j < len; j++) tmBlendWater(x0 + j, y, streak, 0.34 * Math.sin(ph / 0.6 * Math.PI));
      }

      // Habit: cá koi (ngày) / đèn hoa đăng (đêm)
      for (let k = 0; k < Math.min(6, habitDone || 0); k++) {
        if (dark) {
          const x = 150 + k * 34 + Math.round(7 * Math.sin(t * 0.09 + k * 1.7)), y = 206 + (k * 5) % 11 + (Math.sin(t * 0.9 + k) > 0.3 ? 1 : 0);
          for (let yy = 0; yy < 5; yy++) for (let xx = 0; xx < 5; xx++) tmBlendWater(x + xx, y - 5 + yy, yy === 4 ? 0x5a3a2a : xx === 0 || xx === 4 ? 0xe08a42 : yy < 1 ? 0xffb862 : 0xffe2a0, 1);
          for (let yy = 1; yy < 7; yy++) for (let xx = 0; xx < 5; xx++) if ((yy + Math.floor(t * 3) + k) % 3) tmBlendWater(x + xx, y + yy, 0xffb45c, 0.5 - yy * 0.065);
          tmGlowExt(x + 2, y - 2, 9, 0xffa850, 0.16);
        } else {
          const a = t * (0.16 + k * 0.012) + k * 2.1, cx = 172 + k * 30, x = cx + Math.cos(a) * 24, y = 211 + (k % 3) * 2 + Math.sin(a) * 4.5, dir = -Math.sin(a) >= 0 ? 1 : -1;
          const wag = Math.round(Math.sin(t * 4 + k)), body = k % 3 === 0 ? 0xe8582c : k % 3 === 1 ? 0xf6ede0 : 0xe8a23c, spot = k % 3 === 1 ? 0xe0502c : 0xfbf3e6;
          for (let j = -4; j <= 3; j++) { const xx = x + j * dir; tmBlendWater(xx, y, j === 0 || j === -2 ? spot : body, 0.85); if (j > -3 && j < 3) tmBlendWater(xx, y + 1, body, 0.7); }
          tmBlendWater(x - 5 * dir, y + wag, body, 0.75); tmBlendWater(x - 6 * dir, y + wag, body, 0.5);
        }
      }

      tmShishi(t, dark);
      tmWeather(D, t, wind, dark);
      tmIndoor(D, t, focusActive, dark, flick, boost, wind);
    }
  };

  // --- SCENE 6: RIVERSIDE TEAHOUSE (Nhà trà bên sông — sàn trà kawadoko, cầu gỗ, 4 mùa) ---
  /* =====================================================================
   * SANCTUARY · Nhà trà bên sông — engine + scene (Canvas 2D thuần, không WebGL)
   * API:  baked = SCENE.bake(isDark, season)
   *       SCENE.frame(baked, tSec, { focusActive, habitDoneCount, isDark, season }, outBuf32)
   * outBuf32: Uint32Array(480*270), ABGR = 0xff000000 | b<<16 | g<<8 | r
   * Vòng lặp kín sau SCENE.loop giây. Không Math.random, không ảnh ngoài.
   * ===================================================================== */
  const TH_SCENE = (() => {
    'use strict';
    const W = 480, H = 270, N = W * H, LOOP = 480, TAU = Math.PI * 2;

    // ---------- toán + nhiễu xác định ----------
    function hash01(x, y, s) {
      let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
      h = Math.imul(h ^ (h >>> 13), 1274126177); h = Math.imul(h ^ (h >>> 15), 2246822519);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }
    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const lerp = (a, b, t) => a + (b - a) * t;
    const sstep = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
    function vnoise(x, y, s) {
      const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi;
      u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      const a = hash01(xi, yi, s), b = hash01(xi + 1, yi, s), c = hash01(xi, yi + 1, s), d = hash01(xi + 1, yi + 1, s);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }

    // ---------- màu: tính sáng trong không gian tuyến tính, xuất sRGB qua bảng ----------
    const LMAX = 4095, TONE = new Uint8Array(LMAX * 2 + 2), S2L = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const c = i / 255; S2L[i] = (c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4)) * LMAX; }
    for (let i = 0; i < TONE.length; i++) {
      let c = i / LMAX; if (c > .72) c = .72 + (1 - Math.exp(-(c - .72) / .28)) * .28;           // vai mềm, không cháy trắng
      TONE[i] = Math.round(255 * (c <= .0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - .055));
    }
    const tone = v => TONE[v <= 0 ? 0 : v >= LMAX * 2 ? LMAX * 2 : v | 0];
    const pack = (r, g, b) => (0xff000000 | (tone(b) << 16) | (tone(g) << 8) | tone(r)) >>> 0;
    const hex = h => { const n = parseInt(h.slice(1), 16); return [S2L[n >> 16], S2L[(n >> 8) & 255], S2L[n & 255]]; };
    const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    const pk3 = c => pack(c[0], c[1], c[2]);

    // ---------- vật liệu (albedo mid-tone, chưa có ánh sáng) ----------
    const M = {}; const MATS = [];
    const mat = (name, col) => { M[name] = MATS.length; MATS.push(col); };
    mat('NONE', '#808080'); mat('WOOD', '#7a5138'); mat('DARKWOOD', '#54382e'); mat('PLASTER', '#d8c6a4'); mat('PAPER', '#eadfc4');
    mat('TILE', '#5c6880'); mat('TILECAP', '#7a859a'); mat('STONE', '#8b8a88'); mat('MOSS', '#6f8250'); mat('GRASS', '#6f8f4a');
    mat('EARTH', '#8a7156'); mat('BRIDGE', '#a8503c'); mat('BARK', '#6a4e44'); mat('LEAF', '#5f9a48'); mat('LEAF2', '#4c8250');
    mat('SNOW', '#dfe8f4'); mat('HILL1', '#6f86a0'); mat('HILL2', '#5d7d68'); mat('HILL3', '#56764f'); mat('FROOF', '#5a6276');
    mat('FWALL', '#b09a80'); mat('INDIGO', '#3d4d86'); mat('SKIN', '#e0b090'); mat('HAIR', '#33282c'); mat('CLOTH', '#a63a34');
    mat('LITTER', '#d98a98'); mat('BRASS', '#8c7a58'); mat('DARK', '#2c2426'); mat('CAT', '#d9975a'); mat('CREAM', '#f0e4cc');
    mat('FGRASS', '#4d7142'); mat('FLOWER', '#e8a0b8'); mat('FLOWER2', '#f4d070'); mat('PLUME', '#d8c49a'); mat('FTREE', '#c98a9c'); mat('HEDGE', '#5d8048');

    const M_PAPER = M.PAPER, M_PLASTER = M.PLASTER, M_BARK = M.BARK;
    const SEASON_MAT = {
      spring: { HEDGE: '#d58fa8', LEAF: '#eda3b9', LEAF2: '#d9809f', GRASS: '#86a656', MOSS: '#70805a', FGRASS: '#668f4a', HILL2: '#7d9a74', HILL3: '#86a068', LITTER: '#f0b2c4', FLOWER: '#f3a6c8', FLOWER2: '#ffe08a', FTREE: '#e2a0b4' },
      summer: { HEDGE: '#46794a', LEAF: '#6ea04a', LEAF2: '#417a4b', GRASS: '#6d9549', MOSS: '#5a744a', FGRASS: '#4b8444', HILL2: '#4f8564', HILL3: '#4e8450', LITTER: '#6c9c50', FLOWER: '#7f8fe6', FLOWER2: '#c9a6f0', FTREE: '#5c9a52' },
      autumn: { HEDGE: '#b0562f', LEAF: '#e07a32', LEAF2: '#c2452e', GRASS: '#a88a48', MOSS: '#7e7a4c', FGRASS: '#94773e', HILL2: '#a07650', HILL3: '#b07a42', LITTER: '#dc7430', FLOWER: '#dc3a34', FLOWER2: '#f2a050', FTREE: '#d08038' },
      winter: { HEDGE: '#6c7d74', LEAF: '#dfe8f4', LEAF2: '#c4d2e6', GRASS: '#d3ddea', MOSS: '#a8b4bc', FGRASS: '#8c8f86', HILL2: '#a4b4c6', HILL3: '#b0bccb', LITTER: '#dfe8f4', FLOWER: '#d23c4a', FLOWER2: '#ffd468', FTREE: '#c8d4e2', EARTH: '#b4b6be' },
    };

    // ---------- không khí theo mùa × pha ----------
    const SKY = {
      spring: { d: { s: ['#76a3ca', '#93b9d6', '#b5cfdf', '#d6dbe0', '#ecdad6'], cl: ['#f8efee', '#e2dee6', '#c9d0df'], hz: '#d2d3de', w: '#7fa3b4' },
                n: { s: ['#11152f', '#1a1f42', '#2a2c56', '#433c68', '#644c72'], cl: ['#4c4872', '#3a3a64', '#2c2f57'], hz: '#3b375f', w: '#161c3a' } },
      summer: { d: { s: ['#4688bd', '#62a3cd', '#8bbfd9', '#b4d8df', '#d6e8dc'], cl: ['#fbfaf0', '#dfeaec', '#b9d3e0'], hz: '#b4d1da', w: '#4f93a0' },
                n: { s: ['#091a30', '#0e2640', '#153850', '#1d4c5e', '#326468'], cl: ['#2f5a6c', '#21485c', '#17394f'], hz: '#1d4154', w: '#0b2436' } },
      autumn: { d: { s: ['#6e93b3', '#94abba', '#bfbdb4', '#dfc8a6', '#ecca9a'], cl: ['#fbe6c6', '#e6cdb0', '#c3b6ae'], hz: '#dac3a6', w: '#8a8f8a' },
                n: { s: ['#12142c', '#1e1c3b', '#322748', '#4f334f', '#74464e'], cl: ['#5a3f58', '#42324f', '#302844'], hz: '#40314e', w: '#17182f' } },
      winter: { d: { s: ['#8ba4be', '#a2b6c9', '#bccad6', '#d2d8df', '#e4dfdd'], cl: ['#f4f3f3', '#dde2e9', '#c2cdd9'], hz: '#ccd4de', w: '#7f98ab' },
                n: { s: ['#0e1832', '#162544', '#21355a', '#31476c', '#4a5d7c'], cl: ['#4a5f82', '#364b70', '#283c60'], hz: '#33466b', w: '#101e3a' } },
    };
    const LIGHT = {
      d: { spring: { a: [.34, .38, .47], k: [1.02, .88, .70] }, summer: { a: [.30, .37, .45], k: [1.12, .98, .72] },
           autumn: { a: [.33, .33, .40], k: [1.12, .84, .54] }, winter: { a: [.37, .42, .52], k: [.80, .72, .62] } },
      n: { spring: { a: [.066, .070, .150], k: [.075, .095, .17] }, summer: { a: [.040, .075, .125], k: [.055, .115, .165] },
           autumn: { a: [.070, .062, .130], k: [.080, .085, .145] }, winter: { a: [.066, .090, .165], k: [.075, .11, .185] } },
    };
    const WARM = [1.0, .50, .17], WARM2 = [1.0, .60, .27];

    // ---------- G-buffer dùng chung (không cấp phát lại mỗi lần bake) ----------
    const L_SKY = 0, L_FAR = 1, L_MID = 2, L_NEAR = 3, L_FG = 4, L_WATER = 5;
    const gM = new Uint8Array(N), gT = new Int8Array(N), gX = new Float32Array(N), gY = new Float32Array(N), gZ = new Float32Array(N),
          gF = new Float32Array(N), gA = new Float32Array(N), gE = new Float32Array(N), gL = new Uint8Array(N), zC = new Float32Array(N);
    let CL = 0, CF = 0;
    function px(x, y, m, z, nx, ny, t) {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const i = y * W + x; gM[i] = m; gT[i] = t; gX[i] = nx; gY[i] = ny; gZ[i] = z; gL[i] = CL; gF[i] = CF; gE[i] = 0;
    }
    const grain = (a, b, s) => { const h = hash01(a, b, s); return h > .74 ? 1 : h < .24 ? -1 : 0; };
    // ô tế bào lệch ngẫu nhiên: trả về (lệch u, v, biên, băm) — dùng cho tán rừng, bụi, đá hộc
    const CE = { u: 0, v: 0, e: 0, h: 0 }, CP = new Float64Array(27); let cX = 1e9, cY = 1e9, cS = -1;
    function cell(x, y, w, h, s) {
      const fx = x / w, fy = y / h, cx = Math.floor(fx), cy = Math.floor(fy); let d1 = 9, d2 = 9, q = 0;
      if (cx !== cX || cy !== cY || s !== cS) {                    // 9 hạt của ô lân cận chỉ tính lại khi sang ô mới
        cX = cx; cY = cy; cS = s;
        for (let b = -1, n = 0; b <= 1; b++) for (let a = -1; a <= 1; a++, n += 3) { const k = hash01(cx + a, cy + b, s); CP[n] = cx + a + .2 + k * .6; CP[n + 1] = cy + b + .2 + ((k * 977) % 1) * .6; CP[n + 2] = k; }
      }
      for (let n = 0; n < 27; n += 3) { const u = fx - CP[n], v = fy - CP[n + 1], d = u * u + v * v; if (d < d1) { d2 = d1; d1 = d; q = n; } else if (d < d2) d2 = d; }
      CE.u = fx - CP[q]; CE.v = fy - CP[q + 1]; CE.h = (CP[q + 2] * 131) % 1; CE.e = Math.sqrt(d2) - Math.sqrt(d1);
    }
    function rect(x0, y0, x1, y1, m, z, nx, ny, t) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) px(x, y, m, z, nx, ny, t); }
    function post(x, y0, y1, w, m, z, s) { for (let i = 0; i < w; i++) { const n = w < 2 ? -.1 : ((i + .5) / w - .5) * 1.5; for (let y = y0; y <= y1; y++) px(x + i, y, m, z + (1 - Math.abs(n)) * w * .4, n, 0, grain(x + i, y >> 3, s)); } }
    function beam(x0, x1, y, h, m, z, s) { for (let j = 0; j < h; j++) { const n = h < 2 ? -.35 : ((j + .5) / h - .5) * 1.5; for (let x = x0; x <= x1; x++) px(x, y + j, m, z + (1 - Math.abs(n)) * h * .4, 0, n, grain(x >> 3, y + j, s)); } }
    function limb(x0, y0, w0, x1, y1, w1, m, z, s) {           // cành/thân tròn, thuôn dần
      const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1, pad = Math.max(w0, w1) + 1, L = Math.sqrt(L2);
      for (let y = Math.floor(Math.min(y0, y1) - pad); y <= Math.max(y0, y1) + pad; y++)
        for (let x = Math.floor(Math.min(x0, x1) - pad); x <= Math.max(x0, x1) + pad; x++) {
          const u = clamp(((x - x0) * dx + (y - y0) * dy) / L2, 0, 1), r = lerp(w0, w1, u) * .5;
          const ex = x - x0 - dx * u, ey = y - y0 - dy * u, d = Math.sqrt(ex * ex + ey * ey);
          if (d > r + .25) continue;
          const k = r > .8 ? .85 / Math.max(r, 1) : .3;
          px(x, y, m, z + Math.sqrt(Math.max(0, r * r - d * d)), ex * k, ey * k, grain(Math.floor((ex * dy - ey * dx) / L / 1.6), Math.floor(u * L / 5), s));
        }
    }

    // ---------- bố cục: 3 mặt nước, mỗi lớp soi quanh mép nước của chính nó ----------
    const FARY = 150, MIDY = 171, BANKY = 199;
    const SQ = 1.22;                                              // hệ số nén phản chiếu (camera hơi chúc xuống)
    const DECKY = 177;
    const HABIT_LAMPS = [[320, 157, 121, 3], [308, 157, 121, 3], [296, 149, 62, 2], [278, 144, 62, 2], [259, 146, 62, 2], [241, 152, 62, 2]];
    const HOUSE_LAMPS = [[349, 160, 121], [379, 160, 121], [416, 160, 121]];

    function paintFar(season) {
      CL = L_FAR;
      const winter = season === 'winter';
      // núi xa: sườn có mặt sáng/mặt khuất theo gờ núi
      const ridge = (x, k) => k === 0
        ? 121 - 37 * Math.exp(-Math.pow((x - 176) / 62, 2)) - 17 * Math.exp(-Math.pow((x - 318) / 74, 2)) - 13 * Math.exp(-Math.pow((x - 40) / 50, 2)) - vnoise(x / 11, 0, 3) * 5 - vnoise(x / 4, 0, 4) * 1.6
        : k === 1 ? 134 - vnoise(x / 58, 0, 5) * 17 - vnoise(x / 15, 0, 6) * 4 - vnoise(x / 5, 0, 7) * 1.6
          : 143 - vnoise(x / 30, 0, 8) * 8 - vnoise(x / 6, 0, 9) * 3;
      for (let k = 0; k < 3; k++) {
        CF = [.74, .60, .42][k];
        const m = [M.HILL1, M.HILL2, M.HILL3][k];
        for (let x = 0; x < W; x++) {
          const top = Math.round(ridge(x, k)), sl = (ridge(x + 3, k) - ridge(x - 3, k)) / 6;
          for (let y = top; y < FARY; y++) {
            const d = y - top; let mm = m, t = 0, nx = clamp(sl * 1.1, -.7, .7), ny = -.35;
            if (k === 0) {                                        // khe núi chạy dọc sườn
              const g = vnoise(x / 8 + d * .09 * (sl > 0 ? -1 : 1), d / 20, 11); nx = clamp(nx * .6 + (g - .5) * 1.5, -.8, .8);
              if (winter ? (d < 26 + g * 14 && g > .3) : (season !== 'summer' && d < g * 17 - 2 && top < 98)) mm = M.SNOW;
            } else {                                              // tán rừng: cụm tròn 5×4
              cell(x, y, k === 1 ? 7 : 8, k === 1 ? 4 : 5, 13 + k); const h = CE.h; nx = CE.u * 1.1; ny = CE.v * 1.2 - .2; t = CE.v > .3 ? -1 : h > .7 ? 1 : h < .25 ? -1 : 0;
              if (season === 'autumn' && h > .55) mm = M.FTREE; if (season === 'spring' && h > .76) mm = M.FTREE;
              if (winter && CE.v < .05 && h > .2) mm = M.SNOW;
            }
            px(x, y, mm, k * 6, nx, ny, t);
          }
        }
      }
      // phố cổ bờ bên kia
      CF = .40;
      let x = -4, n = 0;
      while (x < 330) {
        const w = 13 + Math.floor(hash01(n, 1, 21) * 12), h = 4 + Math.floor(hash01(n, 2, 21) * 5), rh = 4 + Math.floor(hash01(n, 3, 21) * 2), gap = hash01(n, 4, 21) > .68 ? 5 : 1;
        const y0 = FARY - 1 - h;
        for (let yy = y0; yy < FARY; yy++) for (let xx = x + 2; xx < x + w - 2; xx++) px(xx, yy, M.FWALL, 20, 0, 0, (xx - x) % 6 === 2 ? -2 : 0);
        for (let r = 0; r < rh; r++) { const ins = Math.round((rh - 1 - r) * 1.1); for (let xx = x + ins; xx < x + w - ins; xx++) px(xx, y0 - rh + r, winter && r < rh - 1 ? M.SNOW : M.FROOF, 21, xx < x + w * .3 ? -.4 : xx > x + w * .75 ? .4 : 0, -.6, r === rh - 1 ? -2 : (xx & 3) === 0 ? -1 : 0); }
        for (let c = 0; c < 3; c++) if (hash01(n, 10 + c, 21) > .42) {
          const wx = x + 4 + c * 5, wy = y0 + 1 + (h > 6 ? 1 : 0);
          if (wx + 2 < x + w - 2) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { px(wx + a, wy + b, M.PAPER, 20, 0, 0, -1); gE[(wy + b) * W + Math.max(0, wx + a)] = .16 + .2 * hash01(n, c, 22); }
        }
        x += w + gap; n++;
      }
      // tháp chùa năm tầng mờ trong haze
      CF = .46;
      for (let k = 0; k < 5; k++) {
        const by = 143 - k * 7, hw = 8 - k; rect(284 - hw + 3, by - 3, 284 + hw - 3, by, M.FWALL, 22, 0, 0, -1);
        for (let r = 0; r < 3; r++) for (let xx = 284 - hw - r + 1; xx <= 284 + hw + r - 1; xx++) px(xx, by - 6 + r + (Math.abs(xx - 284) >= hw + 1 ? -1 : 0), winter && r < 2 ? M.SNOW : M.FROOF, 23, (xx - 284) / hw * .6, -.5, r === 2 ? -1 : 0);
      }
      post(284, 101, 109, 1, M.FROOF, 23, 5);
      // bờ kè xa + bụi cây
      CF = .38;
      for (let xx = 0; xx < 330; xx++) {
        const h = Math.floor(vnoise(xx / 7, 3, 31) * 5) - 1;
        for (let j = 0; j < h; j++) px(xx, FARY - 1 - j, (winter && j === h - 1) ? M.SNOW : season === 'spring' && vnoise(xx / 9, 9, 33) > .55 ? M.FTREE : M.HILL3, 24, 0, j === h - 1 ? -.7 : .1, j === 0 ? -2 : 0);
        px(xx, FARY - 1, M.STONE, 25, 0, 0, -1);
      }
    }

    const deckY = x => 162 - 15 * Math.sin(Math.PI * clamp((x - 226) / 100, 0, 1));
    function paintMid(season) {
      CL = L_MID; CF = .16;
      // đảo nhỏ
      for (let x = 196; x <= 242; x++) {
        const u = (x - 219) / 23, top = Math.round(171 - 9 * Math.sqrt(Math.max(0, 1 - u * u)) - vnoise(x / 4, 1, 41) * 2);
        for (let y = top; y <= MIDY; y++) {
          const rock = y > top + 3 + vnoise(x / 5, 2, 42) * 3, c = Math.floor((x + (y >> 2) * 3) / 7);
          px(x, y, rock ? M.STONE : M.GRASS, 48 + (1 - u * u) * 8, rock ? ((((x + (y >> 2) * 3) % 7) + 7) % 7 / 7 - .5) * 1.4 : u * .7, rock ? -.1 : -.7, rock ? grain(c, y >> 2, 43) - (y >= MIDY - 1 ? 1 : 0) : grain(x >> 1, y, 44));
        }
      }
      for (let x = 312; x <= 345; x++) { const top = Math.round(163 - 2 * sstep(312, 322, x)) ; for (let y = top; y <= MIDY + 8; y++) { cell(x, y, 7, 5, 48); const g = y < top + 3; px(x, y, g ? M.GRASS : M.STONE, 58, g ? 0 : CE.u * 1.2, g ? -.75 : CE.v * 1.2, g ? grain(x >> 1, y, 49) : CE.e < .16 ? -2 : CE.h > .6 ? 0 : -1); } }
      // cầu gỗ cong: chân, dầm, ván, lan can
      for (const p of [246, 276, 306]) { for (const o of [0, 5]) post(p + o, Math.round(deckY(p)) + 2, MIDY + (o ? 0 : 1), 2, M.DARKWOOD, 54 - o, 45); beam(p - 1, p + 7, 164, 2, M.DARKWOOD, 55, 46); }
      for (let x = 226; x <= 326; x++) {
        const y = Math.round(deckY(x)), sl = (deckY(x + 1) - deckY(x - 1)) / 2;
        px(x, y, M.WOOD, 64, 0, -.85, (x % 5) === 0 ? -1 : 0); px(x, y + 1, M.BRIDGE, 65, sl * .3, -.2, 0); px(x, y + 2, M.BRIDGE, 65, sl * .3, .1, (x % 10) < 2 ? 1 : 0); px(x, y + 3, M.DARKWOOD, 62, 0, .6, 0);
        px(x, y - 8, M.BRIDGE, 63, 0, -.6, 0); px(x, y - 7, M.BRIDGE, 63, 0, .2, -1); px(x, y - 4, M.BRIDGE, 62, 0, -.2, 0);
      }
      for (let x = 226; x <= 326; x += 10) { const y = Math.round(deckY(x)); post(x, y - 10, y, 2, M.BRIDGE, 64, 47); px(x, y - 11, M.BRASS, 66, -.4, -.6, 1); px(x + 1, y - 11, M.BRASS, 66, .4, -.6, 0); }
    }

    function roof(xe0, xe1, ye, xr0, xr1, yr, zb, zf, lift, season, seed) {
      const winter = season === 'winter';
      for (let x = xe0; x <= xe1; x++) {
        const e = Math.abs((x - (xe0 + xe1) / 2) / ((xe1 - xe0) / 2)), yb = Math.round(ye - lift * Math.pow(e, 5));
        for (let y = yr; y <= yb; y++) {
          const v = clamp((y - yr) / (ye - yr), 0, 1), k = Math.pow(v, 1.55), l = lerp(xr0, xe0, k), r = lerp(xr1, xe1, k);
          if (x < l - .5 || x > r + .5) continue;
          const z = lerp(zb, zf, v), el = x - l, er = r - x;
          if (el < 2 || er < 2) { px(x, y, winter && el < 1.2 ? M.SNOW : M.TILECAP, z + 2.5, el < 2 ? -.6 : .6, -.45, 0); continue; }   // bờ chảy
          const c = ((x - xr0) % 4 + 4) % 4, rowF = (y - yr) % 4;                 // ngói âm dương: cột 4px, lớp 4px
          let nx = [-.75, -.3, .3, .85][c], ny = -.5 - (rowF === 3 ? -.45 : 0), t = grain(Math.floor((x - xr0) / 4), Math.floor((y - yr) / 4), seed);
          if (c === 3) t -= 1; if (rowF === 3) t -= 1;
          let m = M.TILE;
          if (winter) { const cov = vnoise(x / 13, y / 7, seed + 1) + v * -.28 + .5; if (cov > .52) { m = M.SNOW; nx = [-.2, -.1, .1, .22][c]; ny = -.62 + (rowF === 3 ? .12 : 0); t = 0; } }
          else if (season === 'summer' && v > .35 && vnoise(x / 9, y / 3, seed + 2) > .84) { m = M.MOSS; t -= 1; }
          px(x, y, m, z + [.5, 1, .8, 0][c], nx, ny, t);
        }
        // hàng ngói bịt đầu + diềm mái
        const cc = ((x - xr0) % 4 + 4) % 4;
        px(x, yb + 1, winter && vnoise(x / 5, 4, seed) > .35 ? M.SNOW : M.TILECAP, zf + 2, cc === 3 ? .6 : 0, cc === 3 ? .5 : -.1, cc === 3 ? -2 : 0);
        px(x, yb + 2, M.DARKWOOD, zf - 1, 0, .6, (x & 3) < 2 ? 1 : -1);
      }
      for (let x = xr0 - 2; x <= xr1 + 2; x++) { const up = Math.abs(x - (xr0 + xr1) / 2) > (xr1 - xr0) / 2 - 2 ? 2 : 0;
        px(x, yr - 3 - up, winter ? M.SNOW : M.TILECAP, zb + 5, 0, -.8, 0); px(x, yr - 2 - up, M.TILECAP, zb + 5, 0, -.2, 0); px(x, yr - 1, M.TILE, zb + 4, 0, .2, 0); px(x, yr, M.TILE, zb + 3, 0, .4, -2); if (up) px(x, yr - 2, M.TILE, zb + 4, 0, 0, 0); }
    }

    function shoji(x0, y0, x1, y1, z, kick, em) {                 // giấy + khung gỗ mảnh
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const gx = (x - x0) % 5, gy = (y - y0) % 6, fr = x === x0 || x === x1 || y === y0 || y === y1, k = y > y1 - kick;
        if (fr || k) px(x, y, M.WOOD, z + 1, 0, k && y === y1 - kick + 1 ? -.5 : 0, k ? grain(x >> 2, y, 51) : 0);
        else if (gx === 0 || gy === 0) { px(x, y, M.WOOD, z + .6, 0, 0, 0); gE[y * W + x] = em * .16; }
        else { px(x, y, M.PAPER, z, 0, 0, 0); const cx = (x - (x0 + x1) / 2) / (x1 - x0), cy = (y - (y0 + y1) / 2 - 1) / (y1 - y0); gE[y * W + x] = em * (1.02 - Math.floor((cx * cx * 1.5 + cy * cy * 1.5) * 5) / 5 * .75); }
      }
    }

    function paintNear(season) {
      const winter = season === 'winter';
      CL = L_NEAR; CF = 0;
      // nền bờ: cỏ + lối đá, nhìn hơi chúc
      for (let x = 322; x < W; x++) {
        const top = Math.round(171 - 5 * sstep(322, 360, x) - vnoise(x / 9, 5, 61) * 3);
        for (let y = top; y < 187; y++) {
          const st = Math.floor((x + hash01(y, 0, 62) * 5) / 4), path = y > 180 && y < 185 && vnoise(x / 14, y / 5, 63) > .42;
          px(x, y, path ? M.EARTH : M.GRASS, 104 + (y - 170) * 1.4, 0, -.78, grain(st, y, 64));
        }
      }
      for (let x = 424; x < W; x++) { const top = Math.round(161 - vnoise(x / 8, 2, 69) * 5); for (let y = top; y < 174; y++) { cell(x, y, 6, 5, 70); const cap = winter && (CE.v < 0 || y < top + 2); px(x, y, cap ? M.SNOW : M.HEDGE, 98 + (.5 - Math.abs(CE.u)) * 4, CE.u * 1.2, CE.v * 1.2 - .15, CE.v > .35 ? -2 : CE.h > .7 ? 1 : 0); } }
      // kè đá: viên lệch hàng, bo tròn, chân rêu
      for (let y = 186; y <= BANKY; y++) for (let x = 326; x < W; x++) {
        cell(x + 300, y + 2, 9, 5.2, 66); const cap = y < 188, joint = !cap && CE.e < .16, h = CE.h;
        const m = !winter && y > 194 && vnoise(x / 6, y / 3, 67) > .45 ? M.MOSS : winter && cap ? M.SNOW : M.STONE;
        if (cap) px(x, y, m, 129, ((x + 3) % 17) === 0 ? .7 : 0, y === 186 ? -.8 : 0, ((x + 3) % 17) === 0 ? -2 : grain(Math.floor((x + 3) / 17), 1, 68) + (y === 187 ? -1 : 0));
        else px(x, y, m, 127 + (joint ? -2.5 : 1.2), joint ? 0 : CE.u * 1.3, joint ? .3 : CE.v * 1.3, (h > .66 ? 1 : h < .3 ? -1 : 0) - (joint ? 2 : 0) - (y > 197 ? 1 : 0));
      }
      // ---- nhà: tầng dưới ----
      const z = 100;
      rect(340, 150, 425, 178, M.PLASTER, z, 0, 0, 0);
      // gian mở: lòng nhà có chiều sâu
      for (let y = 154; y <= 177; y++) for (let x = 342; x <= 359; x++) { px(x, y, y > 173 ? M.WOOD : M.PLASTER, z - 14, 0, y > 173 ? -.8 : 0, y > 173 ? ((x + y) % 5 ? 0 : -1) : -1); gE[y * W + x] = .30 - Math.abs(x - 351) * .010 - Math.max(0, 162 - y) * .014; }
      rect(346, 157, 350, 169, M.PAPER, z - 13, 0, 0, 0); rect(346, 157, 350, 157, M.DARKWOOD, z - 12, 0, 0, 0); rect(346, 169, 350, 169, M.DARKWOOD, z - 12, 0, 0, 0); rect(348, 160, 348, 165, M.DARK, z - 12, 0, 0, 0); rect(347, 162, 349, 162, M.DARK, z - 12, 0, 0, 0);
      for (let y = 157; y <= 169; y++) for (let x = 346; x <= 350; x++) gE[y * W + x] = gM[y * W + x] === M.PAPER ? .42 : .03;
      rect(354, 170, 358, 172, M.DARKWOOD, z - 10, 0, -.3, 0); rect(355, 164, 357, 169, M.INDIGO, z - 9, -.3, 0, 1); for (const [a, b] of [[354, 162], [356, 161], [358, 163], [355, 160], [357, 162]]) { px(a, b, M.LITTER, z - 8, -.2, -.4, 1); px(a, b + 1, M.LITTER, z - 8, 0, .1, 0); gE[b * W + a] = .1; }
      shoji(363, 154, 380, 177, z - 2, 5, .92);
      // lối vào + rèm noren
      for (let y = 154; y <= 178; y++) for (let x = 384; x <= 401; x++) { px(x, y, M.DARKWOOD, z - 12, 0, 0, -1); const f = y > 174, q = x > 388 && x < 398 && y < 172; if (f) { gM[y * W + x] = M.WOOD; gY[y * W + x] = -.8; } gE[y * W + x] = f ? .12 : q ? .24 - (x === 393 || y === 168 ? .16 : 0) : .055; }
      shoji(405, 154, 422, 177, z - 2, 5, .86);
      for (const x of [339, 360, 381, 402, 423]) post(x, 150, 179, 3, M.DARKWOOD, z + 1, 71);
      beam(338, 427, 150, 3, M.DARKWOOD, z + 2, 72);
      // ---- tầng trên ----
      rect(353, 116, 411, 139, M.PLASTER, z - 4, 0, 0, 0);
      shoji(358, 121, 373, 134, z - 6, 0, .78); shoji(376, 121, 389, 134, z - 6, 0, .92); shoji(392, 121, 407, 134, z - 6, 0, .72);
      for (const x of [352, 374, 390, 411]) post(x, 116, 139, 2, M.DARKWOOD, z - 2, 73);
      beam(351, 413, 135, 2, M.DARKWOOD, z - 1, 74); beam(351, 413, 118, 2, M.DARKWOOD, z - 1, 75);
      roof(328, 437, 151, 350, 414, 139, z - 1, z + 16, 4, season, 81);
      // lan can tầng trên
      for (let x = 349; x <= 415; x += 6) post(x, 130, 138, 1, M.WOOD, z + 7, 76);
      beam(347, 417, 129, 1, M.WOOD, z + 9, 77); beam(348, 416, 133, 1, M.DARKWOOD, z + 8, 78); beam(347, 417, 137, 2, M.DARKWOOD, z + 9, 79);
      roof(336, 428, 116, 361, 403, 91, z - 12, z + 12, 6, season, 82);
      // ---- sàn trà vươn ra nước (kawadoko) ----
      for (let x = 296; x <= 430; x++) { for (let j = 0; j < 3; j++) px(x, DECKY + j, M.WOOD, 112 + j * 3, 0, -.85, (x % 7) === 0 ? -2 : grain(Math.floor(x / 7), 3, 83)); px(x, DECKY + 3, M.WOOD, 121, 0, -.1, 0); px(x, DECKY + 4, M.DARKWOOD, 120, 0, .35, 0); }
      for (const x of [298, 310, 322, 334]) post(x, DECKY + 5, BANKY + 1, 2, M.DARKWOOD, 117, 84);
      for (const x of [348, 366, 384, 402, 420]) post(x, DECKY + 5, 185, 2, M.DARKWOOD, 117, 85);
      beam(298, 335, 188, 1, M.DARKWOOD, 114, 86);
      // cột treo dây đèn
      post(298, 146, DECKY, 2, M.WOOD, 118, 87); beam(296, 330, 148, 1, M.DARKWOOD, 118, 88); px(298, 145, M.BRASS, 119, -.3, -.6, 0); px(299, 145, M.BRASS, 119, .3, -.6, 0);
      // bàn trà, ấm, chén, đệm
      beam(312, 324, 172, 2, M.WOOD, 121, 89); post(313, 174, 176, 1, M.DARKWOOD, 121, 90); post(323, 174, 176, 1, M.DARKWOOD, 121, 90);
      rect(317, 169, 320, 171, M.HAIR, 122, -.2, -.3, 1); px(316, 169, M.HAIR, 122, -.5, 0, 0); px(318, 168, M.BRASS, 122, 0, -.6, 0); px(319, 168, M.BRASS, 122, 0, -.6, 0); px(322, 171, M.PAPER, 122, 0, -.3, 0); px(323, 171, M.PAPER, 122, 0, 0, 0);
      // andon — đèn bàn của Focus Mode
      rect(301, 167, 305, 175, M.PAPER, 122, 0, 0, 0); for (const x of [301, 305]) post(x, 166, 176, 1, M.DARKWOOD, 123, 91); rect(301, 166, 305, 166, M.DARKWOOD, 123, 0, -.6, 0); rect(301, 171, 305, 171, M.WOOD, 122.5, 0, 0, 0);
      // người đang đọc sách
      paintReader(330, 176);
      // đèn đá + thân cây
      for (const [a, b, c, d, t] of [[437, 181, 445, 183, 0], [439, 174, 443, 180, 0], [437, 172, 445, 173, 1], [438, 166, 444, 171, 0], [435, 164, 447, 165, 0], [437, 162, 445, 163, 1], [440, 160, 442, 161, 0]])
        for (let y = b; y <= d; y++) for (let x = a; x <= c; x++) px(x, y, winter && y === b && t >= 0 && (y < 166 || y === 172) ? M.SNOW : M.STONE, 119, ((x - a + .5) / (c - a + 1) - .5) * 1.5, y === b ? -.6 : y === d ? .5 : 0, t + grain(x >> 1, y >> 1, 92));
      rect(440, 167, 442, 170, M.DARK, 117, 0, 0, 0);
      paintTrunk();
    }
    function paintReader(cx, by) {
      // thân áo indigo, ngồi quỳ quay sang trái, sách trước ngực
      const rows = [[-4, 4], [-5, 5], [-5, 5], [-4, 5], [-3, 4], [-2, 4], [-2, 3], [-1, 3]];
      rows.forEach(([a, b], j) => { for (let x = a; x <= b; x++) px(cx + x, by - j, M.INDIGO, 120 + 2, clamp((x - .5) / 5, -1, 1) * .8, j > 5 ? -.4 : 0, (j === 5 || j === 2) && x < 2 ? 1 : 0); });
      rect(cx - 1, by - 4, cx + 3, by - 4, M.CLOTH, 122.5, 0, 0, 0);
      rect(cx - 5, by - 5, cx - 3, by - 4, M.PAPER, 124, -.2, -.5, 0); rect(cx - 3, by - 3, cx - 2, by - 3, M.SKIN, 124, 0, 0, 0);
      rect(cx - 1, by - 11, cx + 2, by - 8, M.SKIN, 122, -.4, -.1, 0); rect(cx, by - 12, cx + 2, by - 11, M.HAIR, 123, -.2, -.6, 1); rect(cx + 1, by - 11, cx + 3, by - 8, M.HAIR, 123, .4, 0, 1); rect(cx + 2, by - 14, cx + 3, by - 13, M.HAIR, 123, -.2, -.5, 1); px(cx - 1, by - 12, M.HAIR, 123, -.4, -.6, 1);
    }

    // ---------- cây lớn: khung cành cố định, tán = cụm lá ----------
    const LIMBS = [[461, 186, 13, 456, 160, 9], [456, 160, 9, 449, 128, 8], [449, 128, 8, 440, 100, 7], [440, 100, 6, 420, 76, 5], [420, 76, 5, 393, 62, 3.4], [393, 62, 3.4, 362, 56, 2], [440, 100, 6, 446, 66, 4.6], [446, 66, 4.6, 436, 36, 3],
      [446, 66, 4, 466, 44, 3], [449, 122, 5, 470, 92, 4], [420, 76, 3.4, 408, 44, 2.4], [393, 62, 2.4, 378, 38, 1.8], [470, 92, 3, 478, 72, 2], [436, 36, 2.4, 420, 20, 1.6], [466, 44, 2.4, 476, 24, 1.6], [362, 56, 1.8, 344, 62, 1.4], [408, 44, 2, 396, 26, 1.4], [378, 38, 1.6, 364, 28, 1.3], [362, 56, 1.6, 350, 46, 1.3], [470, 92, 2.4, 479, 102, 1.6]];
    function paintTrunk() {
      for (const r of [[461, 184, 7, 446, 188, 2], [461, 185, 7, 474, 189, 3], [459, 185, 6, 455, 189, 2]]) limb(r[0], r[1], r[2], r[3], r[4], r[5], M.BARK, 126, 101);
      for (const l of LIMBS) limb(l[0], l[1], l[2], l[3], l[4], l[5], M.BARK, 124, 102);
    }
    const LOBES = [[446, 30, 24, 17, 128], [414, 30, 22, 15, 126], [470, 38, 20, 18, 124], [386, 44, 23, 15, 130], [358, 54, 19, 12, 132], [428, 52, 25, 16, 134], [462, 62, 22, 16, 133], [398, 62, 19, 11, 135], [474, 88, 15, 14, 131], [372, 32, 15, 10, 122], [340, 62, 11, 7, 130], [440, 14, 20, 10, 122], [408, 14, 15, 8, 120], [468, 16, 17, 10, 121], [444, 74, 15, 9, 137], [480, 106, 11, 8, 134], [418, 72, 13, 7, 137], [454, 48, 24, 18, 129], [430, 38, 26, 18, 125], [396, 50, 24, 13, 127], [478, 60, 14, 18, 129], [368, 48, 18, 11, 126]];
    // khuôn cụm lá ≥ 3px liền khối; ký tự: # thân, + mặt hứng sáng
    const TPL = {
      puff: ['.++.|+###|####|.##.', '.+.|+##|.#.', '++.|###|.##', '.++|###|##.'],
      leaf: ['.+..|+##.|.###|..#.', '++..|.###|..#.', '..+|.+#|##.', '.+#.|+##|.#.', '++|##|.#'],
      maple: ['.+.|+##|#.#', '+.+|.##|##.', '++.|.##|.#.', '.++.|###.|.#.#'],
      fill: ['.##.|####|####|.##.', '.###|####|####|##..'],
      snow: ['.++.|++++|.##.', '++++', '.++|+##', '+++|.#.'],
    };
    for (const k in TPL) TPL[k] = TPL[k].map(s => { const o = []; s.split('|').forEach((r, y) => [...r].forEach((c, x) => { if (c !== '.') o.push([x - 1, y - 1, c === '+' ? 1 : 0]); })); return o; });

    // ---------- ramp ánh sáng: mức sáng lượng tử → bậc của vật liệu ----------
    const RA = [.26, .46, .70, .94, 1, 1, 1.02, 1.04], RK = [0, 0, 0, .04, .26, .52, .80, 1.10];
    const LV = 8;
    const R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N), WR = new Float32Array(N), WG = new Float32Array(N), WB = new Float32Array(N);
    const T1 = new Float32Array(N), I1 = new Int32Array(N), F1 = new Float32Array(N), F2 = new Float32Array(N), F3 = new Float32Array(N), B1 = new Uint8Array(N);

    // trời: dải màu có mép vỡ theo vệt ngang + trăng
    function passSky(R, G, B, stops, skyRow, isDark) {
      const BANDS = 17, band = new Float32Array(BANDS * 3), row = new Float32Array(24), kx = new Uint8Array(W), ux = new Float32Array(W), mx = 262, my = 42;
      for (let x = 0; x < W; x++) { kx[x] = x / 23; const u = x / 23 - kx[x]; ux[x] = u * u * (3 - 2 * u); }
      for (let i = 0; i < BANDS; i++) { const u = i / (BANDS - 1) * (stops.length - 1), a = Math.min(stops.length - 2, u | 0); for (let c = 0; c < 3; c++) band[i * 3 + c] = lerp(stops[a][c], stops[a + 1][c], u - a); }
      for (let y = 0; y < FARY; y++) {
        const t = Math.pow(y / 146, 1.12) * (BANDS - 1), q = clamp(Math.round(t), 0, BANDS - 1) * 3; skyRow[y] = pack(band[q], band[q + 1], band[q + 2]);
        const yy = y / 1.7, yi = Math.floor(yy); let v = yy - yi; v = v * v * (3 - 2 * v);
        for (let k = 0; k < 24; k++) row[k] = lerp(hash01(k, yi, 201), hash01(k, yi + 1, 201), v);
        for (let x = 0; x < W; x++) {
          const i = y * W + x; if (gL[i] !== L_SKY) continue;
          const k = kx[x]; let b = Math.round(t + (row[k] + (row[k + 1] - row[k]) * ux[x] - .5) * 1.25); b = (b < 0 ? 0 : b >= BANDS ? BANDS - 1 : b) * 3;
          R[i] = band[b]; G[i] = band[b + 1]; B[i] = band[b + 2];
        }
      }
      if (!isDark) return;
      for (let y = 0; y < my + 46; y++) for (let x = mx - 46; x < mx + 46; x++) {
        const i = y * W + x; if (gL[i] !== L_SKY) continue; const dx = x - mx, dy = y - my, d = Math.sqrt(dx * dx + dy * dy); if (d >= 46) continue;
        const g = Math.floor(Math.pow(1 - d / 46, 2) * 9 + vnoise(x / 3, y / 2, 202) * .9) / 9; R[i] += 230 * g; G[i] += 270 * g; B[i] += 380 * g;
        if (d < 8.6) { const f = (vnoise(x / 3.2, y / 3.2, 203) > .6 ? .72 : 1) * ((dx * .5 - dy * .3) / 8.6 > .45 ? .82 : 1); R[i] = 3050 * f; G[i] = 2950 * f; B[i] = 2550 * f; }
      }
    }

    const OFF = new Int32Array([-2, 2, -2 * W, 2 * W, -5 - 3 * W, 5 - 3 * W, -4 * W, -5, 5, -3 - 6 * W]);
    function shadowAt(x, y, z, near, sx, sy, sz, soft) {
      const far = near ? 46 : 14;
      for (let s = 1.6; s < far; s += s < 12 ? 1.4 : 2.2) {
        const ax = (x + sx * s + .5) | 0, ay = (y + sy * s + .5) | 0; if (ax <= 0 || ay <= 0) return 1;
        const j = ay * W + ax, rz = z + sz * s, l = gL[j], zz = gZ[j];
        if (zz > rz + 1.2 && zz < rz + 34 && l >= L_MID && l <= L_FG) return .06;
        if (near && s > 5) { const c = zC[j]; if (c > 0 && rz > c - 22 && rz < c + 9) return soft; }
      }
      return 1;
    }
    function passShadow(sx, sy, sz, soft) {
      for (let i = 0; i < N; i++) {
        const L = gL[i]; gA[i] = 1; T1[i] = 1; if (L < L_MID || L > L_FG) continue;
        const z = gZ[i]; let o = 0;
        for (let k = 0; k < 10; k++) { const j = i + OFF[k]; if (j >= 0 && j < N) { const d = gZ[j] - z - 1.2; if (d > 0 && d < 40) o += d > 7 ? 1 : d / 7; } }
        gA[i] = 1 - Math.min(.62, o * .13);
        const y = (i / W) | 0; T1[i] = shadowAt(i - y * W, y, z, L === L_NEAR, sx, sy, sz, soft);
      }
    }
    function passKey(R, G, B, ramp, hz, LX, LY, LZ, isDark) {
      const h0 = hz[0], h1 = hz[1], h2 = hz[2]; let ry = -1, fog = 1;
      for (let i = 0; i < N; i++) {
        const L = gL[i]; if (L === L_SKY || L === L_WATER) continue;
        const y = (i / W) | 0, x = i - y * W; let sh = T1[i]; if (y !== ry) { ry = y; fog = 1 + sstep(118, 150, y) * .28; }
        if (L >= L_MID && x > 1 && x < W - 1 && y > 0 && y < H - 1) { const s2 = T1[i - 1] + T1[i + 1] + T1[i - W] + T1[i + W]; if (sh < .5 && s2 > 3.1) sh = 1; else if (sh > .9 && s2 < .9) sh = .1; }  // gộp px lẻ thành cụm
        const nx = gX[i], ny = gY[i], nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), nl = nx * LX + ny * LY + nz * LZ, m = gM[i];
        let p = gA[i] * (1.95 - ny * 1.35) + (nl > 0 ? nl : 0) * sh * 4.6 + (hash01(x >> 1, y >> 1, 211) - .5) * .5;
        if (!isDark && (m === M_PAPER || m === M_PLASTER)) p += 1;
        let l = Math.round(p); l = l < 0 ? 0 : l >= LV ? LV - 1 : l; let t = gT[i] + 3; t = t < 0 ? 0 : t > 5 ? 5 : t;
        const q = ((m * 6 + t) * LV + l) * 3, f = L === L_FAR ? gF[i] * fog : gF[i];
        R[i] = ramp[q] + (h0 - ramp[q]) * f; G[i] = ramp[q + 1] + (h1 - ramp[q + 1]) * f; B[i] = ramp[q + 2] + (h2 - ramp[q + 2]) * f;
        if (isDark && L === L_FAR && gE[i] > 0) { const e = gE[i] * LMAX * 1.3; R[i] += e; G[i] += e * .58; B[i] += e * .24; }
      }
    }

    // một nhóm đèn → danh sách px thưa, bậc sáng lượng tử có nhiễu cụm 2px để không ra vòng tròn
    const LP = { r: 0, g: 0, b: 0 };
    function lampSum(i, x, y, n, D, only) {
      const z = gZ[i], nx = gX[i], ny = gY[i], nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)); let sr = 0, sg = 0, sb = 0;
      for (let k = 0; k < n; k++) {
        const o = k * 9; if (D[o + 8] && !only) continue;
        const dx = D[o] - x, dy = D[o + 1] - y, dz = D[o + 2] - z, d2 = dx * dx + dy * dy + dz * dz, rr = D[o + 3]; if (d2 >= rr) continue;
        const nl = (nx * dx + ny * dy + nz * dz) / (Math.sqrt(d2) + .01); if (nl <= -.25) continue;
        const w = 1 - d2 / rr; let f = D[o + 4] * w * w / (1 + d2 / 260) * (nl * .8 + .2); if (f < .02) continue;
        for (let s = 1; s < 6; s++) { const j = ((y + dy * s / 6 + .5) | 0) * W + ((x + dx * s / 6 + .5) | 0), l = gL[j]; if (l >= L_MID && l <= L_FG && gZ[j] > z + dz * s / 6 + 3) { f *= .22; break; } }
        sr += f * D[o + 5]; sg += f * D[o + 6]; sb += f * D[o + 7];
      }
      LP.r = sr; LP.g = sg; LP.b = sb;
    }
    function passLamps(g, mine, alb) {
      let ax = W, ay = H, bx = 0, by = 0, c = 0; const D = new Float32Array(mine.length * 9);
      mine.forEach((l, k) => { ax = Math.min(ax, l.x - l.r); bx = Math.max(bx, l.x + l.r); ay = Math.min(ay, l.y - l.r); by = Math.max(by, l.y + l.r); D.set([l.x, l.y, l.z, l.r * l.r, l.I, l.c[0], l.c[1], l.c[2], l.only], k * 9); });
      ax = Math.max(0, ax | 0); bx = Math.min(W - 1, bx | 0); ay = Math.max(0, ay | 0); by = Math.min(H - 1, by | 0);
      const n = mine.length, A = new Float32Array(MATS.length * 3); for (let m = 0; m < MATS.length; m++) A.set(alb[m], m * 3);
      for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
        const i = y * W + x, L = gL[i]; if (L < L_MID || L > L_FG) continue;
        const m = gM[i]; lampSum(i, x, y, n, D, m === M_BARK);
        const e = g === 0 ? gE[i] : 0, sr = LP.r; if (sr <= .015 && e <= 0) continue;
        const qq = Math.max(0, Math.round(Math.sqrt(sr) * 9 + (hash01(x >> 1, y >> 1, 221) - .5) * .7)) / 9, k = sr > 0 ? qq * qq / sr * (1 + gT[i] * .17) : 0;
        let r = A[m * 3] * sr * k, gg = A[m * 3 + 1] * LP.g * k, b = A[m * 3 + 2] * LP.b * k;
        if (e > 0) { const w = e < .34 ? .8 : 1; r += e * LMAX * .92; gg += e * LMAX * .56 * w; b += e * LMAX * .23 * w; }
        if (r + gg + b > 3) { I1[c] = i; F1[c] = r; F2[c] = gg; F3[c++] = b; }
      }
      // giấy đèn andon (Focus) và lòng đèn đá tự phát sáng
      const gl = g === 7 ? [302, 167, 304, 175, .95] : g === 0 ? [440, 167, 442, 170, .8] : null;
      if (gl) for (let y = gl[1]; y <= gl[3]; y++) for (let x = gl[0]; x <= gl[2]; x++) { const i = y * W + x; if (gM[i] !== M_PAPER && gM[i] !== M.DARK) continue; I1[c] = i; F1[c] = gl[4] * LMAX; F2[c] = gl[4] * LMAX * .64; F3[c++] = gl[4] * LMAX * .28; }
      return { i: I1.slice(0, c), r: F1.slice(0, c), g: F2.slice(0, c), b: F3.slice(0, c) };
    }

    // sáng từng cụm lá: 2 bậc (thân / mặt hứng sáng) + phần đèn của 8 nhóm
    function passStamps(st, lamps, ramp, alb, A, K, LX, LY, LZ, isDark) {
      const n = st.n, base = new Float32Array(n * 6), lamp = new Float32Array(n * 24), nL = lamps.length, D = new Float32Array(nL * 9), AL = new Float32Array(MATS.length * 3);
      lamps.forEach((l, k) => D.set([l.x, l.y, l.z, l.r * l.r * 3.2, l.I, l.c[0], l.c[1], l.c[2], l.g], k * 9)); for (let m = 0; m < MATS.length; m++) AL.set(alb[m], m * 3);
      for (let s = 0; s < n; s++) {
        const m = st.m[s], nx = st.nx[s], ny = st.ny[s], x = st.x[s], y = st.y[s], z = st.z[s], nl = nx * LX + ny * LY + Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) * LZ;
        const p = st.ao[s] * (1.95 - ny * 1.35) + Math.max(0, nl) * st.sh[s] * 4.6;
        for (let k = 0; k < 2; k++) { const l = clamp(Math.round(p + k * .85 - .15), 0, LV - 1), q = ((m * 6 + 3 + st.t[s]) * LV + l) * 3, rim = isDark && l > 4 ? (l - 4) * .22 : 0; for (let c = 0; c < 3; c++) base[s * 6 + k * 3 + c] = ramp[q + c] + AL[m * 3 + c] * K[c] * rim; }
        for (let k = 0; k < nL; k++) {
          const o = k * 9, dx = D[o] - x, dy = D[o + 1] - y, dz = D[o + 2] - z, d2 = dx * dx + dy * dy + dz * dz, R2 = D[o + 3]; if (d2 > R2) continue;
          const a = (nx * dx + ny * dy + .4 * dz) / Math.sqrt(d2) * .6 + .4, w = 1 - d2 / R2; if (a <= 0) continue;
          const f = Math.round(D[o + 4] * w * w * a / (1 + d2 / 700) * 12) / 12 * .8, j = s * 24 + D[o + 8] * 3;
          lamp[j] += AL[m * 3] * D[o + 5] * f; lamp[j + 1] += AL[m * 3 + 1] * D[o + 6] * f; lamp[j + 2] += AL[m * 3 + 2] * D[o + 7] * f;
        }
      }
      return { base, lamp };
    }
    function passPack(skyRow) {
      const lit = new Uint32Array(N), farPlate = new Uint32Array(FARY * W);
      for (let i = 0; i < N; i++) lit[i] = pack(R[i], G[i], B[i]);
      for (let i = 0; i < FARY * W; i++) farPlate[i] = gL[i] <= L_FAR ? lit[i] : skyRow[(i / W) | 0];
      return { lit, farPlate };
    }

    // px nước (kèm độ tối dưới gầm sàn/chân kè) và px trời
    function passLists() {
      let c = 0;
      for (let i = FARY * W; i < N; i++) { if (gL[i] !== L_WATER) continue; const y = (i / W) | 0, x = i - y * W; let s = 0;
        if (y > DECKY + 4 && y <= BANKY && x > 296) s = 158; else if (y < DECKY && x > 326) s = 30; else if (x > 294 && y > BANKY && y <= BANKY + 5) s = 112 - (y - BANKY) * 18;
        if (y <= FARY + 2 && x < 326) s = Math.max(s, 34 - (y - FARY) * 12); I1[c] = i; B1[c++] = s; }
      const wi = I1.slice(0, c), ws = B1.slice(0, c); c = 0;
      for (let i = 0; i < 128 * W; i++) if (gL[i] === L_SKY) I1[c++] = i;
      return { wi, ws, skyI: I1.slice(0, c) };
    }

    const GEO = { season: null, st: null, clouds: null };
    function bake(isDark, season) {
      const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
      season = SKY[season] ? season : 'spring';
      const S = SKY[season][isDark ? 'n' : 'd'], LI = LIGHT[isDark ? 'n' : 'd'][season], winter = season === 'winter';
      const A = LI.a, K = LI.k, hz = hex(S.hz);
      const alb = MATS.map((c, i) => hex(c)); for (const k in SEASON_MAT[season]) alb[M[k]] = hex(SEASON_MAT[season][k]);
      // bảng ramp: [mat][tone −3..2][level] → RGB tuyến tính
      const ramp = new Float32Array(MATS.length * 6 * LV * 3);
      for (let m = 0; m < MATS.length; m++) for (let t = 0; t < 6; t++) for (let l = 0; l < LV; l++) for (let c = 0; c < 3; c++)
        ramp[((m * 6 + t) * LV + l) * 3 + c] = alb[m][c] * (1 + (t - 3) * .17) * (A[c] * RA[l] + K[c] * RK[l]);
      const lvl = (nx, ny, ao, sh) => { const nl = nx * LX + ny * LY + Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) * LZ; return ao * (1.95 - ny * 1.35) + Math.max(0, nl) * sh * 4.6; };
      const LX = isDark ? -.46 : -.56, LY = -.62, LZ = Math.sqrt(1 - LX * LX - LY * LY);
      R.fill(0); G.fill(0); B.fill(0);
      if (GEO.season !== season) {
        GEO.season = null; gL.fill(L_SKY); gM.fill(0); gE.fill(0); gZ.fill(0); gF.fill(0); gT.fill(0); zC.fill(0); gX.fill(0); gY.fill(0); gL.fill(L_WATER, FARY * W);
        paintFar(season); paintMid(season); paintNear(season); paintForeground(season);
        if (winter) snowCaps(); else litter(season);
        GEO.st = stampCanopy(season); GEO.clouds = makeClouds(season); GEO.season = season;
      }
      const st = GEO.st;
      const stops = S.s.map(hex), skyRow = new Uint32Array(FARY);
      passSky(R, G, B, stops, skyRow, !!isDark);
      // ---- AO + bóng đổ (ray-march trên z-buffer) + key light ----
      const hl = Math.hypot(LX, LY); passShadow(LX / hl, LY / hl, LZ / hl, winter ? .45 : .14);
      passKey(R, G, B, ramp, hz, LX, LY, LZ, !!isDark);

      // ---- đèn động: mỗi nhóm một danh sách thưa (idx, rgb) đã nhân albedo·N·L·che khuất ----
      const lamps = [];
      const add = (g, x, y, z, r, I, c, only) => lamps.push({ g, x, y, z, r, I, c, only: only | 0 });
      HOUSE_LAMPS.forEach(l => add(0, l[0], l[1], l[2] + 3, 50, 1.25, WARM));
      add(0, 372, 166, 110, 44, .8, WARM2); add(0, 414, 166, 110, 44, .75, WARM2); add(0, 392, 172, 112, 30, .5, WARM2);
      add(0, 366, 127, 106, 34, .62, WARM2); add(0, 383, 127, 106, 34, .7, WARM2); add(0, 400, 127, 106, 34, .6, WARM2);
      add(0, 441, 168, 126, 34, .95, WARM);
      add(0, 400, 128, 150, 78, 1.15, WARM2, 1); add(0, 440, 158, 146, 62, 1.0, WARM, 1);
      HABIT_LAMPS.forEach((l, k) => add(1 + k, l[0], l[1], l[2] + 4, k < 2 ? 40 : 30, k < 2 ? .95 : 1.0, WARM));
      add(7, 305, 169, 134, 74, 3.0, WARM2); add(7, 351, 166, 96, 34, 1.1, WARM); add(7, 324, 150, 128, 52, .8, WARM2);
      const groups = [], mark = B1; mark.fill(0); let cnt = 0;
      for (let g = 0; g < 8; g++) {
        const o = passLamps(g, lamps.filter(l => l.g === g), alb); groups.push(o);
        for (let k = 0; k < o.i.length; k++) if (!mark[o.i[k]]) { mark[o.i[k]] = 1; cnt++; }
      }
      const U = new Int32Array(cnt), UB = new Float32Array(cnt * 3);
      for (let i = 0, c = 0; i < N; i++) if (mark[i]) { U[c] = i; UB[c * 3] = R[i]; UB[c * 3 + 1] = G[i]; UB[c * 3 + 2] = B[i]; c++; }

      // ---- sáng cụm lá theo cùng luật (key + đèn) ----
      const col = passStamps(st, lamps.filter(l => l.y - l.r * 1.79 < 116), ramp, alb, A, K, LX, LY, LZ, !!isDark);

      // ---- lớp phản chiếu: mask vật nào thuộc mặt nước nào ----
      const layR = gL.slice();
      for (const [x, y, , r] of HABIT_LAMPS.map((l, k) => [l[0], l[1], 0, k < 2 ? L_NEAR : L_MID])) for (let b = -5; b <= 5; b++) for (let a = -2; a <= 2; a++) { const i = (y + b) * W + x + a; if (layR[i] !== L_NEAR) layR[i] = r; }
      const { farPlate, lit } = passPack(skyRow);
      const { wi, ws, skyI } = passLists();

      const baked = {
        isDark: !!isDark, season, U, UB, groups, lit, farPlate, layR, lay: gL.slice(),
        wi, ws, skyI, clouds: { Y0: 14, HH: 108, buf: GEO.clouds, tb: S.cl.map(hex).map(pk3) },
        st, col, water: S.w, wTint: tint(hex(S.w)), wHi: tint(mix3(stops[3], hex(isDark ? '#9fb4dc' : '#ffffff'), isDark ? .18 : .45)), hz, stops,
        props: null, sig: '', live: null, ramp, alb, lvl, stars: isDark ? makeStars() : null, bakeMs: 0,
      };
      baked.props = makeProps(baked, season);
      baked.bakeMs = (typeof performance !== 'undefined') ? performance.now() - t0 : 0;
      return baked;
    }
    const tint = c => [tone(c[0]), tone(c[1]), tone(c[2])];

    // tuyết đọng trên mọi mép trên hứng trời
    function snowCaps() {
      for (let x = 0; x < W; x++) for (let y = 90; y < H - 1; y++) {
        const i = y * W + x; if (gL[i] < L_MID || gL[i] > L_FG || gM[i] === M.SNOW || gM[i] === M.PAPER || gM[i] === M.SKIN || gM[i] === M.INDIGO || gM[i] === M.HAIR || gM[i] === M.DARK) continue;
        const u = i - W, open = gL[u] < gL[i] || gL[u] === L_WATER || gZ[i] - gZ[u] > 9;
        if (!open || gY[i] > .3) continue;
        if (x > 342 && x < 424 && y > 152 && y < 178) continue;
        const th = 1 + (hash01(x >> 2, y, 231) > .45 ? 1 : 0) + (gM[i] === M.GRASS ? 2 : 0);
        for (let k = 0; k < th; k++) { const j = i + k * W; if (gL[j] === gL[i]) { gM[j] = M.SNOW; gT[j] = 0; gY[j] = Math.min(gY[j], -.5); } }
        y += th;
      }
      // sàn trà phủ tuyết loang
      for (let x = 296; x <= 430; x++) for (let j = 0; j < 3; j++) { const i = (DECKY + j) * W + x; if (gM[i] === M.WOOD && vnoise(x / 9, j / 3, 232) > (x > 338 ? .72 : .5)) { gM[i] = M.SNOW; gT[i] = 0; } }
    }
    // cánh hoa / lá rụng nằm trên mái, sàn, cỏ
    function litter(season) {
      const n = season === 'autumn' ? 170 : season === 'spring' ? 130 : 26;
      for (let k = 0; k < n; k++) {
        const x = 330 + Math.floor(Math.pow(hash01(k, 1, 241), .7) * 148), y = 92 + Math.floor(hash01(k, 2, 241) * 96), i = y * W + x;
        if (gL[i] !== L_NEAR || gY[i] > -.35 || !(gM[i] === M.TILE || gM[i] === M.GRASS || gM[i] === M.EARTH || gM[i] === M.WOOD || gM[i] === M.STONE)) continue;
        const w = 1 + (hash01(k, 3, 241) > .4 ? 1 : 0); for (let a = 0; a <= w; a++) { const j = i + a; if (gL[j] === L_NEAR && gZ[j] > 90) { gM[j] = M.LITTER; gT[j] = hash01(k, 4, 241) > .5 ? 0 : -1; gX[j] = 0; } }
      }
    }

    // ---------- tiền cảnh góc phải dưới ----------
    const moundTop = x => 270 - 30 * sstep(372, 480, x) - vnoise(x / 13, 7, 301) * 7 * sstep(360, 400, x) + 3;
    function paintForeground(season) {
      CL = L_FG; CF = 0; const winter = season === 'winter';
      for (let x = 366; x < W; x++) for (let y = Math.max(0, Math.round(moundTop(x))); y < H; y++) { const d = y - moundTop(x); px(x, y, winter && d < 7 ? M.SNOW : M.FGRASS, 190, -.25, d < 3 ? -.7 : -.25, grain(x >> 1, y >> 1, 302) - (d > 8 ? 1 : 0)); }
      for (const [cx, cy, rx, ry] of [[384, 266, 17, 9], [408, 262, 14, 10], [462, 252, 17, 12]])          // đá cuội lớn
        for (let y = cy - ry; y <= Math.min(H - 1, cy + ry); y++) for (let x = cx - rx; x <= Math.min(W - 1, cx + rx); x++) {
          const u = (x - cx) / rx, v = (y - cy) / ry, e = u * u + v * v + (vnoise(x / 5, y / 4, 303) - .5) * .3; if (e > 1) continue;
          const f = Math.floor(vnoise(x / 7 + 9, y / 5, 304) * 4) / 4 - .4, m = !winter && v < -.3 && vnoise(x / 5, y / 3, 305) > .5 ? M.MOSS : winter && v < -.25 + (vnoise(x / 6, 1, 306) - .5) * .5 ? M.SNOW : M.STONE;
          px(x, y, m, 196 + 10 * (1 - e), clamp(u * .8 + f * .5, -.9, .9), clamp(v * .75 + f * .3, -.9, .9), grain(x >> 2, y >> 2, 307) - 1);
        }
    }

    const LB = new Float32Array(LOBES.length * 5); LOBES.forEach((l, k) => LB.set(l, k * 5));
    function lobeOcc(x, y, z, li) {                                // bit0: thuỳ khác che nắng · bit1: nằm sâu dưới thuỳ khác
      let r = 0; const n = LOBES.length;
      for (let q = 0; q < n; q++) { if (q === li) continue; const o = q * 5, cx = LB[o], cy = LB[o + 1], rx = LB[o + 2], ry = LB[o + 3], cz = LB[o + 4], ax = (x - 9 - cx) / rx, ay = (y - 10 - cy) / ry, bx = (x - cx) / rx, by = (y + 5 - cy) / ry;
        if (ax * ax + ay * ay < 1 && cz + 8 > z - 4) r |= 1; if (bx * bx + by * by < .8 && cz > z) r |= 2; if (r === 3) break; }
      return r;
    }
    function stampCanopy(season) {
      const o = { n: 0, x: [], y: [], z: [], nx: [], ny: [], ao: [], sh: [], m: [], t: [], tp: [], px: null, off: null, k: null };
      const push = (x, y, z, nx, ny, ao, sh, m, t, tp) => { o.x.push(x); o.y.push(y); o.z.push(z); o.nx.push(nx); o.ny.push(ny); o.ao.push(ao); o.sh.push(sh); o.m.push(m); o.t.push(t); o.tp.push(tp); };
      if (season !== 'winter') {
        const set = season === 'spring' ? TPL.puff : season === 'autumn' ? TPL.maple : TPL.leaf, all = [];
        LOBES.forEach((L, li) => {
          const [cx, cy, rx, ry, cz] = L, n = Math.round(rx * ry * (season === 'autumn' ? .66 : .62));
          for (let k = 0; k < n; k++) {
            const a = hash01(k, li, 311) * TAU, r = Math.sqrt(hash01(k, li, 312)) * 1.04; const u = Math.cos(a) * r, v = Math.sin(a) * r;
            const x = Math.round(cx + u * rx), y = Math.round(cy + v * ry); if (x < 3 || x > W + 2 || y < -2) continue;
            if (r > .8 && hash01(k, li, 313) > .62) continue;                        // mép tán thưa, hở trời
            const nz = Math.sqrt(Math.max(0, 1 - Math.min(1, r * r)));
            all.push([x, y, cz + nz * Math.min(rx, ry) * .8, u * .85, v * .9, li, k, nz]);
          }
        });
        LOBES.forEach((L, li) => { const [cx, cy, rx, ry] = L, n = Math.round(rx * ry * .15); for (let k = 0; k < n; k++) { const a = hash01(k, li, 317) * TAU, r = Math.sqrt(hash01(k, li, 318)) * .74, x = Math.round(cx + Math.cos(a) * r * rx), y = Math.round(cy + Math.sin(a) * r * ry); if (x > 3 && x <= W + 2) push(x, y, 118, .1, .1, .9, .22, M.LEAF2, 0, 200 + (k & 1)); } });
        all.sort((a, b) => a[2] - b[2]);
        for (const [x, y, z, nx, ny, li, k, nz] of all) {
          // bị thuỳ khác che nắng?
          const oc = lobeOcc(x, y, z, li), sh = oc & 1 ? .3 : 1, dp = oc >> 1;
          const h = hash01(k, li, 314), mA = hash01(Math.floor(x / 11), Math.floor(y / 9), 315);
          push(x, y, z, nx, ny - .1, 1 - dp * .3 - Math.max(0, ny) * .35, sh, (season === 'autumn' ? mA > .5 : h > .72) ? M.LEAF2 : M.LEAF, h > .86 ? 1 : h < .18 ? -1 : 0, Math.floor(hash01(k, li, 316) * set.length) + 100);
          for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const i = (y + b) * W + x + a; if (i >= 0 && i < N && x + a < W) zC[i] = z; }
        }
        o.set = set;
      } else {
        // mùa đông: cành con + tuyết đọng theo cành
        o.set = TPL.snow;
        const S = [];
        CL = L_NEAR; CF = 0;
        const twig = (x, y, ang, len, w, dep, id) => {
          const bend = (hash01(id, dep, 331) - .5) * .5, mx = x + Math.cos(ang) * len * .55, my = y + Math.sin(ang) * len * .55, ex = mx + Math.cos(ang + bend) * len * .45, ey = my + Math.sin(ang + bend) * len * .45;
          limb(x, y, w, mx, my, Math.max(1, w * .8), M.BARK, 123, 326); limb(mx, my, Math.max(1, w * .8), ex, ey, 1, M.BARK, 123, 327);
          if (Math.abs(Math.cos(ang)) > .45 && hash01(id, dep, 332) > .3) S.push([Math.round(mx), Math.round(my - 1), 131]);
          if (dep > 0) { const sd = hash01(id, dep, 333) > .5 ? 1 : -1; twig(mx, my, ang + sd * .75, len * .6, 1, dep - 1, id * 3 + 1); if (len > 11) twig(ex, ey, ang - sd * .55, len * .5, 1, dep - 1, id * 3 + 2); }
        };
        LIMBS.slice(2).forEach((l, li) => { const dx = l[3] - l[0], dy = l[4] - l[1], L = Math.hypot(dx, dy), an = Math.atan2(dy, dx); let sd = li & 1 ? 1 : -1;
          for (let d = 3; d < L; d += 4) { const u = d / L; if (Math.abs(dx) / L > .35 && hash01(d, li, 321) > .2) S.push([Math.round(l[0] + dx * u), Math.round(l[1] + dy * u - lerp(l[2], l[5], u) * .5), 130]); }
          for (let d = 7 + hash01(li, 1, 334) * 5; d < L - 2; d += 8 + hash01(li, d | 0, 335) * 5) { const u = d / L, ta = an + sd * (.55 + hash01(d | 0, li, 336) * .45); sd = -sd; if (Math.sin(ta) > .55) continue; twig(l[0] + dx * u, l[1] + dy * u, ta, (17 - u * 7) * (.7 + hash01(d | 0, li, 337) * .5), 1.8, 1, li * 40 + (d | 0)); }
          if (l[5] < 1.7) { twig(l[3], l[4], an - .35, 10, 1.4, 1, li * 40 + 38); twig(l[3], l[4], an + .4, 8, 1.2, 0, li * 40 + 39); } });
        S.forEach(([x, y, z], k) => { if (x < 3 || x > W - 4 || y < 3) return; push(x, y, z, 0, -.6, 1, 1, M.SNOW, 0, Math.floor(hash01(k, 0, 329) * 4) + 100); });
      }
      o.n = o.x.length; const O = new Int32Array(o.n + 1), KK = B1; let c = 0;
      for (let s = 0; s < o.n; s++) { O[s] = c; const T = o.tp[s] >= 200 ? TPL.fill[o.tp[s] - 200] : o.set[o.tp[s] - 100]; for (let k = 0; k < T.length; k++) { const y = o.y[s] + T[k][1], x = o.x[s] + T[k][0]; if (y < 0 || y > H - 2 || x < 1 || x > W - 1) continue; I1[c] = y * W + x; KK[c++] = T[k][2]; } }
      O[o.n] = c; o.px = I1.slice(0, c); o.k = KK.slice(0, c); o.off = O;
      return o;
    }

    function makeStars() { const s = []; for (let k = 0; k < 74; k++) { const x = Math.floor(hash01(k, 1, 401) * W), y = Math.floor(Math.pow(hash01(k, 2, 401), 1.5) * 104) + 3; s.push([y * W + x, .25 + Math.pow(hash01(k, 3, 401), 3) * .75, hash01(k, 4, 401), hash01(k, 5, 401) > .9 ? 1 : 0]); } return s; }

    function makeClouds(season) {
      const Y0 = 14, HH = 108, buf = new Uint8Array(W * HH), list = season === 'summer'
        ? [[66, 96, 60, 1.25], [214, 80, 40, .9], [330, 104, 52, 1], [440, 66, 34, .8], [140, 44, 26, .6]] : season === 'winter'
          ? [[90, 62, 84, .5], [250, 88, 76, .55], [390, 48, 80, .5], [20, 98, 60, .5]] : [[70, 86, 54, .8], [190, 54, 36, .6], [300, 92, 50, .75], [420, 60, 42, .7]];
      list.forEach(([cx, by, hw, k], c) => {
        const n = Math.round(hw / 3);
        for (let p = 0; p < n; p++) {
          const u = (p + .5) / n * 2 - 1 + (hash01(p, c, 411) - .5) * .2, r = (4 + (1 - u * u) * 11 * (.55 + hash01(p, c, 412) * .6)) * k, px0 = cx + u * hw, py = by - r * .55 - hash01(p, c, 413) * 4 * k;
          for (let y = Math.floor(py - r); y <= by; y++) { if (y < Y0 || y >= Y0 + HH) continue; for (let x = Math.floor(px0 - r * 1.5); x <= px0 + r * 1.5; x++) {
            const a = (x - px0) / (r * 1.5), b = (y - py) / r; if (a * a + b * b > 1) continue;
            const l = -a * .45 - b * .85 + (vnoise(x / 6, y / 3, 414) - .5) * .5, v = l > .38 ? 1 : l > -.18 ? 2 : 3, i = (y - Y0) * W + ((x % W) + W) % W; if (!buf[i] || buf[i] > v || b > -.2) buf[i] = v; } }
        }
        // đuôi mây: vệt ngang dưới đáy
        for (let y = by; y < by + 4; y++) for (let x = cx - hw - 12; x < cx + hw + 12; x++) if (y < Y0 + HH && vnoise(x / 17, y / 1.4, 415 + c) > .58 + (y - by) * .07) buf[(y - Y0) * W + ((x % W) + W) % W] = 3;
      });
      return buf;
    }

    // ---------- vật động nhỏ: danh sách px (dx, dy, màu nền, màu tự phát) ----------
    function makeProps(b, season) {
      const { ramp, alb, lvl } = b, T = [0, 0, 0];
      const sh = (m, nx, ny, t, ao = 1, s = 1) => { const l = clamp(Math.round(lvl(nx, ny, ao, s)), 0, LV - 1), q = ((m * 6 + 3 + t) * LV + l) * 3; return [ramp[q], ramp[q + 1], ramp[q + 2]]; };
      const lantern = (w, h, m, shadow) => { const o = []; const rx = w / 2, ry = h / 2; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = (x + .5 - rx) / rx, v = (y + .5 - ry) / ry; if (u * u * .9 + v * v * v * v > .98) continue; const rib = y % 2 === 0 && h > 6 ? -1 : 0, e = (1.15 - u * u * .62 - Math.abs(v) * .28) * (rib ? .84 : 1);
          o.push([x - Math.floor(rx), y, sh(m, u * .8, v * .4, rib, 1, shadow), [e * LMAX * 1.0, e * e * LMAX * .60, e * e * e * LMAX * .24]]); }
        for (let x = -1; x <= 1; x++) { o.push([x, -1, sh(M.DARK, 0, -.3, 0, 1, shadow), [0, 0, 0]]); o.push([x, h, sh(M.DARK, 0, .3, 0, 1, shadow), [0, 0, 0]]); } o.push([0, -2, sh(M.DARK, 0, 0, 0), [0, 0, 0]]); o.push([0, h + 1, sh(M.CLOTH, 0, 0, 0), [300, 60, 20]]); return o; };
      const P = { big: lantern(7, 9, M.CLOTH, .1), small: lantern(5, 6, M.CREAM, 1), tiny: lantern(4, 5, M.CREAM, 1) };
      // thuyền gỗ
      const boat = []; const bw = 38; for (let x = 0; x <= bw; x++) { const u = x / bw * 2 - 1, top = Math.round(-Math.pow(Math.abs(u), 2.6) * 5), bot = Math.round(5 - Math.pow(Math.abs(u), 4) * 6); for (let y = top; y <= bot; y++) { const d = y - top; boat.push([x, y, sh(d < 1 ? M.WOOD : M.DARKWOOD, u * .5, d < 1 ? -.8 : .1, d === 3 ? 1 : grain(x >> 3, y, 421), 1, 1), [0, 0, 0]]); } if (Math.abs(u) < .72) { const back = Math.round(-2.4 - Math.pow(Math.abs(u), 2.2) * 2.6), thw = x % 11 < 3; for (let y = back; y < top; y++) boat.push([x, y, y === back ? sh(M.WOOD, 0, -.5, 0) : thw ? sh(M.WOOD, 0, -.85, 1) : sh(M.DARKWOOD, 0, .3, -2, .7, .2), [0, 0, 0]]); } }
      for (let k = 0; k < 40; k++) boat.push([5 + k * .72 | 0, -3 - (k * .10 | 0), sh(M.WOOD, 0, -.6, 1), [0, 0, 0]]);        // sào tre
      if (season === 'winter') for (let x = 1; x < bw; x++) { const u = x / bw * 2 - 1; if (Math.abs(u) > .5 || x % 11 < 3) boat.push([x, Math.round(-Math.pow(Math.abs(u), 2.6) * 5) - 1, sh(M.SNOW, 0, -.7, 0), [0, 0, 0]]); }
      P.boat = boat;
      // rèm noren
      P.noren = []; for (let y = 0; y < 9; y++) for (let x = 0; x < 18; x++) { if (x % 6 === 5 && y > 1) continue; const ring = Math.hypot(x - 8, y - 4.5); P.noren.push([x, y, sh(ring > 1.4 && ring < 2.9 ? M.CREAM : M.INDIGO, ((x % 6) / 5 - .5) * .8, 0, 0, .8, .2), [ring > 1.4 && ring < 2.9 ? 500 : 60, ring > 1.4 && ring < 2.9 ? 300 : 40, 90]]); }
      // mèo ngủ trên hiên
      P.cat = []; ['.o...o.', '.oo.oo.', '.ooooo.', '.okoko.', '.owwwo.', '..www..', '.oowoo.', '.oowoo.', 'oooowoo', 'ooowwoo'].forEach((r, y) => [...r].forEach((c, x) => { if (c !== '.') P.cat.push([x, y - 9, sh(c === 'w' ? M.CREAM : c === 'k' ? M.DARK : M.CAT, (x - 3) / 4, -.35, c === 'o' && y > 5 && y % 2 ? -1 : 0, 1, .75), [0, 0, 0]]); }));
      P.catTail = [[7, 0], [8, 0], [9, -1], [9, -2]].map(p => [...p, sh(M.CAT, .3, -.3, -1), [0, 0, 0]]);
      // uyên ương / vịt
      const duck = (body, head) => [[0, 0, body], [1, 0, body], [2, 0, body], [3, 0, body], [4, 0, body], [5, 0, body], [6, -1, body], [1, -1, M.CREAM], [2, -1, body], [3, -1, body], [4, -1, body], [5, -1, body], [0, -1, head], [0, -2, head], [1, -2, head], [0, -3, head], [1, -3, head], [-1, -2, M.FLOWER2]].map(([x, y, m]) => [x, y, sh(m, 0, y < 0 ? -.6 : .2, 0), [0, 0, 0]]);
      P.duckA = duck(M.WOOD, M.LEAF2 === undefined ? M.HAIR : M.INDIGO); P.duckB = duck(M.BRASS, M.EARTH);
      // bụi cỏ tiền cảnh + hoa: từng lá là một đường cong có pha gió riêng
      const bl = []; const nb = season === 'winter' ? 46 : 120;
      for (let k = 0; k < nb; k++) {
        const x = 372 + Math.floor(Math.pow(hash01(k, 1, 431), .75) * 106), y = Math.min(269, Math.round(moundTop(x)) + 1 + Math.floor(hash01(k, 2, 431) * 7)), hh = 7 + Math.floor(hash01(k, 3, 431) * (season === 'autumn' ? 15 : 11)), bend = (hash01(k, 4, 431) - .62) * 9, t = grain(k, 5, 431); const pts = [];
        for (let j = 0; j < hh; j++) { const u = j / hh, m = season === 'winter' && j > hh - 3 ? M.SNOW : M.FGRASS; pts.push([Math.round(bend * u * u), -j, u, sh(m, bend < 0 ? -.5 : .4, -.2 - u * .3, clamp(t + (u > .6 ? 1 : u < .3 ? -1 : 0), -3, 2), .65 + u * .35, 1)]); }
        if (season === 'autumn' && k % 7 === 0) for (let j = 0; j < 8; j++) for (let a = 0; a < 2; a++) pts.push([Math.round(bend * (1 + j * .06)) - a - (j > 4 ? 1 : 0), -hh - j + 1, 1, sh(M.PLUME, a ? -.4 : .3, -.4, j > 5 ? 1 : 0)]);
        bl.push([x, y, pts, hash01(k, 6, 431)]);
      }
      bl.sort((a, b) => a[1] - b[1]); P.blades = bl;
      // 6 cụm hoa ứng với 6 thói quen
      P.flowers = []; const spots = [[402, 254], [436, 246], [474, 236], [420, 252], [452, 240], [388, 258], [436, 184], [472, 183], [208, 164], [476, 178], [228, 164], [434, 178]];
      for (let k = 0; k < 6; k++) { const L = []; for (const w of [0, 6]) { const [cx, cy] = spots[k + w], big = w === 0; for (let f = 0; f < (big ? 5 : 3); f++) { const x = cx + Math.round((hash01(k, f + w * 9, 441) - .5) * (big ? 17 : 12)), y = cy - Math.round(hash01(k, f + w * 9, 442) * (big ? 7 : 2)), stem = big ? 5 + Math.floor(hash01(k, f, 443) * 6) : 2; L.push({ x, y, stem, big, r: hash01(k, f + w, 444) }); } } P.flowers.push(L); }
      P.fc = { a: sh(M.FLOWER, -.3, -.6, 1), b: sh(M.FLOWER, .4, .3, -1), c: sh(M.FLOWER2, 0, -.5, 0), g: sh(M.FGRASS, 0, -.2, 0), w: sh(M.SNOW, 0, -.6, 0) };
      P.part = { a: sh(M.LEAF, -.3, -.6, 1), b: sh(M.LEAF2, .2, 0, 0) };
      P.bird = b.isDark ? [30, 34, 60] : null;
      return P;
    }

    // =====================================================================
    //  FRAME
    // =====================================================================
    const SIN = new Float32Array(1024); for (let i = 0; i < 1024; i++) SIN[i] = Math.sin(i / 1024 * TAU);
    const sn = v => SIN[(v * 1024) & 1023];                       // sin theo số vòng
    const rowA = new Int32Array(H), rowB = new Int32Array(H), INT = new Float32Array(8);
    const LUTR = new Uint8Array(256), LUTG = new Uint8Array(256), LUTB = new Uint8Array(256);
    let lutKey = '';

    function frame(b, tSec, opts, out) {
      const t = ((tSec % LOOP) + LOOP) % LOOP, dark = b.isDark, season = b.season, P = b.props;
      const wantF = opts && opts.focusActive ? 1 : 0, wantH = clamp((opts && opts.habitDoneCount) | 0, 0, 6);
      // trạng thái mềm: focus & từng đèn thói quen chuyển dần ~0.8s
      let lv = b.live; if (!lv || opts && opts.instant || tSec < lv.t || tSec - lv.t > 1) { lv = b.live = { t: tSec, f: wantF, h: [0, 0, 0, 0, 0, 0].map((_, k) => k < wantH ? 1 : 0) }; }
      else { const s = (tSec - lv.t) / .8; lv.t = tSec; lv.f = lv.f < wantF ? Math.min(wantF, lv.f + s) : Math.max(wantF, lv.f - s); for (let k = 0; k < 6; k++) { const w = k < wantH ? 1 : 0; lv.h[k] = lv.h[k] < w ? Math.min(w, lv.h[k] + s) : Math.max(w, lv.h[k] - s); } }
      const F = Math.round(lv.f * 8) / 8, calm = 1 - .45 * F;

      // --- cường độ đèn: lửa rung theo nấc giữ 1/5s ---
      const fl = k => { const s = Math.floor(t * 5); return 1 + (Math.round((hash01(s, k, 501) * .6 + hash01(s >> 1, k, 502) * .4 - .5) * 4) / 4) * .13 * calm; };
      INT[0] = dark ? fl(0) * (1 + .12 * F) : 0;
      for (let k = 0; k < 6; k++) INT[1 + k] = Math.round(lv.h[k] * 8) / 8 * (dark ? fl(1 + k) : 0);
      INT[7] = F * (dark ? 1.05 : .24) * fl(7);
      let sig = ''; for (let k = 0; k < 8; k++) sig += (INT[k] * 200 | 0) + ',';
      if (sig !== b.sig) {
        b.sig = sig; const { U, UB, groups, lit } = b, wr = WR, wg = WG, wb = WB;
        for (let k = 0; k < U.length; k++) { const i = U[k]; wr[i] = UB[k * 3]; wg[i] = UB[k * 3 + 1]; wb[i] = UB[k * 3 + 2]; }
        for (let g = 0; g < 8; g++) { const I = INT[g]; if (I <= 0) continue; const o = groups[g], n = o.i.length; for (let k = 0; k < n; k++) { const i = o.i[k]; wr[i] += o.r[k] * I; wg[i] += o.g[k] * I; wb[i] += o.b[k] * I; } }
        for (let k = 0; k < U.length; k++) { const i = U[k]; lit[i] = pack(wr[i], wg[i], wb[i]); }
      }
      out.set(b.lit);

      // --- mây trôi 1 px/s, sao nhấp nháy ---
      { const c = b.clouds, off = Math.floor(t), sk = b.skyI, buf = c.buf, y0 = c.Y0, tb = c.tb;
        if (b.stars) for (const [i, a, ph, big] of b.stars) { if (b.lay[i] !== L_SKY) continue; const tw = a * (sn(t / 6 + ph) * .3 + .7) * (1 - .35 * F); const p = out[i], v = Math.round(tw * 4) / 4 * 170; const q = (p & 255) + v, w = ((p >> 8) & 255) + v, z = ((p >> 16) & 255) + v * .8; out[i] = 0xff000000 | (Math.min(255, z) << 16) | (Math.min(255, w) << 8) | Math.min(255, q); if (big) out[i + 1] = out[i]; }
        const lo = y0 * W, hi = (y0 + c.HH) * W;
        for (let k = 0; k < sk.length; k++) { const i = sk[k]; if (i < lo) continue; if (i >= hi) break; const y = (i / W) | 0; let x = i - y * W + off; if (x >= W) x -= W; const v = buf[(y - y0) * W + x]; if (v) { if (dark && (i % W - 262) ** 2 + (y - 42) ** 2 < 74) continue; out[i] = tb[v - 1]; } } }

      if (!dark) birds(b, t, out, wantH, lv.h);
      // --- đèn lồng, rèm, tán cây (lớp gần, để nước soi lại được) ---
      drawLanterns(b, t, out, calm);
      for (const [x, y, c, e] of P.noren) { const s = y > 2 ? Math.round(sn(t / 5 + x * .02) * .7 * calm * (y / 8)) : 0; out[(154 + y) * W + 384 + clamp(x + s, 0, 17)] = pack(c[0] + e[0] * INT[0], c[1] + e[1] * INT[0], c[2] + e[2] * INT[0]); }
      { const cat = P.cat, lw = INT[0] * .30; const put = (L, ox, oy) => { for (const [x, y, c] of L) out[(oy + y) * W + ox + x] = pack(c[0] * (1 + lw * 7), c[1] * (1 + lw * 3.2), c[2] * (1 + lw * .8)); }; put(cat, 389, DECKY); put(P.catTail, 389, DECKY - ((t % 8) < .5 || (t % 8 > 1 && t % 8 < 1.4) ? 1 : 0)); }
      canopy(b, t, out, calm);
      steam(b, t, out, F);

      water(b, t, out, calm);
      boatAndDucks(b, t, out, calm, wantH);
      // đèn treo trên khoảng nước cần vẽ lại sau khi nước đã phủ
      drawLanterns(b, t, out, calm, true);
      foreground(b, t, out, calm, lv.h);
      weather(b, t, out, calm, F, lv.h);
      if (F > 0) grade(out, F, dark);
    }

    function blit(out, L, ox, oy, I) { for (let k = 0; k < L.length; k++) { const p = L[k], x = ox + p[0], y = oy + p[1]; if (x < 0 || x >= W || y < 0 || y >= H) continue; const c = p[2], e = p[3]; out[y * W + x] = pack(c[0] + e[0] * I, c[1] + e[1] * I, c[2] + e[2] * I); } }
    // quầng sáng trong không khí: cộng dồn, mép vỡ bằng nhiễu cụm chứ không phải vòng tròn
    const HALO = []; for (let y = -17; y <= 17; y++) for (let x = -20; x <= 20; x++) { const d = Math.sqrt(x * x * .72 + y * y) / 17; if (d < 1) { const a = Math.pow(1 - d, 2.1), q = Math.floor(a * 11 + vnoise(x / 2.4 + 40, y / 1.8 + 40, 511) * .95) / 11; if (q > 0) HALO.push([x, y, q]); } }
    function halo(out, cx, cy, I, lay) { if (I <= 0) return; for (let k = 0; k < HALO.length; k++) { const h = HALO[k], x = cx + h[0], y = cy + h[1]; if (x < 0 || x >= W || y < 0 || y >= H) continue; const i = y * W + x; if (lay[i] === L_WATER) continue; const p = out[i], v = h[2] * I; let r = (p & 255) + v * 88, g = ((p >> 8) & 255) + v * 46, bb = ((p >> 16) & 255) + v * 14; out[i] = 0xff000000 | ((bb > 255 ? 255 : bb) << 16) | ((g > 255 ? 255 : g) << 8) | (r > 255 ? 255 : r); } }
    function drawLanterns(b, t, out, calm, again) {
      const P = b.props, sw = (x, a) => Math.round((sn(t / 5 - x * .011) * .62 + sn(t / 3.2 - x * .02) * .3) * a * calm);
      if (!again && b.isDark) { halo(out, 303, 171, INT[7] * 1.0, b.lay); halo(out, 441, 168, INT[0] * .6, b.lay); }
      if (!again) HOUSE_LAMPS.forEach(l => { halo(out, l[0], l[1] + 1, INT[0] * .8, b.lay); blit(out, P.big, l[0] + sw(l[0], .8), l[1] - 4, INT[0]); });
      HABIT_LAMPS.forEach((l, k) => { if (!again) halo(out, l[0], l[1], INT[1 + k] * .8, b.lay); const s = sw(l[0], .9); blit(out, k < 2 ? P.small : P.tiny, l[0] + s, l[1] - 3, INT[1 + k]); for (let y = (k < 2 ? 149 : l[1] - 6); y < l[1] - 5; y++) out[y * W + l[0]] = 0xff201c24; });
    }

    function canopy(b, t, out, calm) {
      const { st, col } = b, { n, x, y, off, px: P, k: KK } = st, base = col.base, lamp = col.lamp, winter = b.season === 'winter';
      const gust = .75 + .35 * sn(t / 16);
      const on = []; for (let g = 0; g < 8; g++) if (INT[g] > 0) on.push(g);
      for (let s = 0; s < n; s++) {
        const X = x[s], Y = y[s]; let d = 0, dy = 0;
        if (!winter) { const w = sn(t / 6 - X * .0042 - Y * .003) * .75 + sn(t / 3.2 - X * .010 + Y * .004) * .45; d = Math.round(w * gust * calm * 1.15); dy = (sn(t / 4 - X * .009 + Y * .006) * calm > .72) ? 1 : 0; }
        let r0 = base[s * 6], g0 = base[s * 6 + 1], b0 = base[s * 6 + 2], r1 = base[s * 6 + 3], g1 = base[s * 6 + 4], b1 = base[s * 6 + 5];
        for (let q = 0; q < on.length; q++) { const g = on[q], I = INT[g], j = s * 24 + g * 3, a = lamp[j] * I, bb = lamp[j + 1] * I, c = lamp[j + 2] * I; r0 += a; g0 += bb; b0 += c; r1 += a; g1 += bb; b1 += c; }
        const c0 = pack(r0, g0, b0), c1 = pack(r1, g1, b1), o = d + dy * W;
        for (let k = off[s], e = off[s + 1]; k < e; k++) { const xx = P[k] % W + d; if (xx < 0 || xx >= W) continue; out[P[k] + o] = KK[k] ? c1 : c0; }
      }
    }

    function water(b, t, out, calm) {
      const { wi, ws, layR, farPlate, wTint, wHi } = b, [tr, tg, tb] = wTint, [hr, hg, hb] = wHi, dark = b.isDark;
      const p1 = Math.round(t / 8 * 1024), p2 = Math.round(t / 5 * 1024), p3 = Math.round(t / 12 * 1024);
      for (let y = FARY; y < H; y++) { rowA[y] = (y * y * .9 - p1 * 2) & 1023; rowB[y] = (y * 71 + p2) & 1023; }
      const n = wi.length; let ly = -1, dep = 0, amp = 0, m1 = 0, m2 = 0, m3 = 0, al = 0;
      for (let k = 0; k < n; k++) {
        const i = wi[k], y = (i / W) | 0, x = i - y * W;
        if (y !== ly) { ly = y; dep = (y - FARY) / (H - FARY); amp = (.7 + dep * 2.6) * calm; m1 = BANKY - (y - BANKY) * SQ; m2 = MIDY - (y - MIDY) * SQ; m3 = FARY - (y - FARY) * SQ - 1; al = 58 + dep * 74 | 0; }
        const xc = x >> 1, a = SIN[(rowA[y] + xc * (9 - (dep * 4 | 0))) & 1023], c = SIN[(rowB[y] - xc * 13 + (a * 90 | 0)) & 1023];
        const dx = Math.round((a * .65 + c * .5) * amp), dy = Math.round(c * (1 + dep * 2.2) * calm);
        let sx = x + dx; if (sx < 0) sx = 0; else if (sx >= W) sx = W - 1;
        let p = 0, hit = 0;
        if (y > BANKY - 2 && x > 280) { const j = Math.min(BANKY - 1, Math.round(m1 + dy)) * W + sx; if (layR[j] === L_NEAR && (p = out[j]) !== 0xff000000) hit = 1; }
        if (!hit && y > MIDY - 1) { const yy = Math.round(m2 + dy); if (yy > 0) { const j = Math.min(MIDY - 1, yy) * W + sx; if (layR[j] === L_MID && (p = out[j]) !== 0xff000000) hit = 1; } }
        if (!hit) { const yy = clamp(Math.round(m3 + dy), 0, FARY - 1), j = yy * W + sx; p = layR[j] <= L_FAR ? out[j] : farPlate[j]; }
        let aa = hit ? al + 14 : al, r = p & 255, g = (p >> 8) & 255, bb = (p >> 16) & 255;
        if (dark && r > 150) aa += !hit && a * .5 + c * .62 > .30 ? 92 : -34;           // vệt đèn giữ sáng trên nước
        r += ((tr - r) * aa) >> 8; g += ((tg - g) * aa) >> 8; bb += ((tb - bb) * aa) >> 8;
        // sống sóng bắt sáng trời: gạch ngang ≥ 2px, dày dần về gần
        const w = a * .6 + c * .62; if (w > 1.02 - dep * .10) { const q = dark ? 26 : 46; r += ((hr - r) * q) >> 8; g += ((hg - g) * q) >> 8; bb += ((hb - bb) * q) >> 8; } else if (w < -1.0) { r -= r >> 4; g -= g >> 4; bb -= bb >> 5; }
        const s = ws[k]; if (s) { r -= (r * s) >> 8; g -= (g * s) >> 8; bb -= (bb * s) >> 8; }
        out[i] = 0xff000000 | (bb << 16) | (g << 8) | r;
      }
    }

    const blendPx = (out, i, r, g, b, a) => { const p = out[i]; let x = p & 255, y = (p >> 8) & 255, z = (p >> 16) & 255; x += (r - x) * a; y += (g - y) * a; z += (b - z) * a; out[i] = 0xff000000 | (z << 16) | (y << 8) | x; };

    function boatAndDucks(b, t, out, calm, habits) {
      const P = b.props, bob = sn(t / 6) * calm > .35 ? 1 : 0, bx = 262, by = 205 + bob, tint = b.wTint;
      const refl = (L, ox, oy, line) => { for (const [x, y, c] of L) { const yy = line + (line - (oy + y)) * .7 | 0, xx = ox + x + Math.round(sn(t / 5 + yy * .13) * 1.2); if (yy <= line || yy >= H || xx < 0 || xx >= W) continue; const i = yy * W + xx; if (b.lay[i] === L_WATER) blendPx(out, i, tone(c[0]) * .75, tone(c[1]) * .75, tone(c[2]) * .8, .55); } };
      refl(P.boat, bx, by, 210); blit(out, P.boat, bx, by, 0);
      for (let x = 3; x < 36; x++) if (hash01(x >> 2, Math.floor(t / 2) % 8, 521) > .5) blendPx(out, (211 + bob) * W + bx + x, tint[0] + 60, tint[1] + 66, tint[2] + 74, .4);
      // đôi vịt bơi quanh quẩn khi đủ 4 thói quen
      if (habits >= 4) { const u = t / 60, x = Math.round(236 + sn(u) * 26), y = 226 + Math.round(sn(u * 2 + .2) * 4), fw = sn(u + .25) < 0; for (const [L, ox, oy] of [[P.duckA, 0, 0], [P.duckB, 11, 3]]) { const F = fw ? L : L.map(q => [6 - q[0], q[1], q[2], q[3]]); refl(F, x + (fw ? ox : -ox), y + oy, y + oy); blit(out, F, x + (fw ? ox : -ox), y + oy, 0); const wx = x + (fw ? ox + 8 : -ox - 5); for (let k = 0; k < 4; k++) blendPx(out, (y + oy + 1) * W + wx + k, tint[0] + 70, tint[1] + 78, tint[2] + 84, .4); } }
    }

    function steam(b, t, out, F) {
      // khói ấm trà: nhiều hơn khi Focus
      const c = b.isDark ? [150, 140, 150] : [250, 248, 244], n = 7;
      for (let k = 0; k < n; k++) { const u = ((t / 4 + k / n) % 1), y = Math.round(166 - u * 20), x = Math.round(318 + sn(t / 4 + k * .37 + u * .6) * (1 + u * 3)), a = (1 - u) * Math.min(1, u * 5) * (.30 + .30 * F); const w = u > .35 ? 3 : 2; for (let q = 0; q < w; q++) for (let z = 0; z < 2; z++) blendPx(out, (y + z) * W + x + q, c[0], c[1], c[2], a); }
    }

    function birds(b, t, out, n, lv) {
      for (let k = 0; k < 6; k++) { if (lv[k] < .5) continue; const u = ((t / 80 + .30 + k * .012) % 1), x = Math.round(W + 20 - u * (W + 60) + (k % 3) * 9), y = Math.round(62 + (k >> 1) * 6 + (k & 1) * 5 + sn(t / 10 + k * .1) * 3), up = (Math.floor(t * 4 + k * 1.7) % 4) < 2; if (x < 3 || x > W - 4) continue; const c = [82, 92, 116]; const set = up ? [[-2, -1], [-3, -1], [-1, 0], [0, 0], [1, -1], [2, -1]] : [[-3, 0], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0]]; for (const [a, d] of set) { const i = (y + d) * W + x + a; if (b.lay[i] === L_SKY) blendPx(out, i, c[0], c[1], c[2], .62); } }
    }

    function foreground(b, t, out, calm, lv) {
      const P = b.props, lam = INT[0] * .0;
      for (const [x, y, pts, ph] of P.blades) { const w = (sn(t / 5 - x * .008) * .8 + sn(t / 3.2 + ph) * .4) * calm * 1.9; for (let k = 0; k < pts.length; k++) { const p = pts[k], xx = x + p[0] + Math.round(w * p[2] * p[2]), yy = y + p[1]; if (xx < 0 || xx >= W || yy >= H) continue; const c = p[3]; out[yy * W + xx] = pack(c[0], c[1], c[2]); } }
      const f = P.fc, A = pack(...f.a), B = pack(...f.b), C = pack(...f.c), Gc = pack(...f.g), winter = b.season === 'winter', autumn = b.season === 'autumn';
      for (let k = 0; k < 6; k++) { const g = lv[k]; if (g <= 0) continue; for (const q of P.flowers[k]) { const w = Math.round((sn(t / 5 - q.x * .008) * .7 + sn(t / 3.2 + q.r) * .3) * calm * (q.big ? 1.2 : .4)), hh = Math.round(q.stem * g), X = q.x + w, Y = q.y - hh; const s = (x, y, c) => { if (x >= 0 && x < W && y >= 0 && y < H) out[y * W + x] = c; };
        for (let j = 0; j < hh; j++) s(q.x + (j > hh / 2 ? w : 0), q.y - j, Gc);
        if (g > .5) { if (q.big) { s(X - 1, Y - 1, A); s(X, Y - 1, A); s(X + 1, Y - 1, A); s(X - 1, Y, A); s(X, Y, C); s(X + 1, Y, B); s(X, Y + 1, B); s(X - 1, Y + 1, B); if (autumn) { s(X - 2, Y - 2, A); s(X + 2, Y - 2, A); s(X - 2, Y, A); s(X + 2, Y, B); s(X, Y, A); } else { s(X, Y - 2, A); s(X + 2, Y, B); s(X - 2, Y, A); } } else { s(X, Y - 1, A); s(X - 1, Y, A); s(X, Y, C); s(X + 1, Y, B); } } else { s(X, Y, B); s(X + 1, Y, B); } } }
    }

    function weather(b, t, out, calm, F, lv) {
      const season = b.season, dark = b.isDark, pc = b.props.part, dens = 1 - .4 * F;
      const near = (k, a) => k === 1 ? a : a;
      if (season === 'spring' || season === 'autumn') {
        const n = Math.round((season === 'spring' ? 40 : 30) * dens), A = pc.a, B = pc.b, au = season === 'autumn', k0 = dark ? 1.35 : 1;
        const ca = [tone(A[0] * k0), tone(A[1] * k0), tone(A[2] * k0)], cb = [tone(B[0] * k0), tone(B[1] * k0), tone(B[2] * k0)];
        for (let k = 0; k < n; k++) {
          const per = [12, 15, 16, 20][k & 3], tt = t / per + hash01(k, 1, 531), cyc = Math.floor(tt) % (LOOP / per), u = tt - Math.floor(tt), x0 = 345 + hash01(k, cyc, 532) * 130, y0 = 40 + hash01(k, cyc, 533) * 55, yw = 204 + hash01(k, cyc, 534) * 58, xw = x0 - 70 - hash01(k, cyc, 535) * 235;
          const land = .72; let x, y, a = 1, fl;
          if (u < land) { const v = u / land; x = lerp(x0, xw, v * (.7 + .3 * v)) + sn(t / 4 + hash01(k, 2, 536)) * 6 * calm; y = lerp(y0, yw, Math.pow(v, 1.15)) + sn(t / 3 + k * .3) * 2; a = Math.min(1, v * 8); fl = Math.floor(t * 4 + k) & 3; }
          else { const v = (u - land) / (1 - land); x = xw - v * 9 + sn(t / 4 + hash01(k, 2, 536)) * 6 * calm * (1 - v); y = yw + sn(t / 3 + k * .3) * 2 * (1 - Math.min(1, v * 6)); a = 1 - Math.max(0, v - .6) / .4; fl = 4; }
          x = Math.round(x); y = Math.round(y); if (x < 2 || x > W - 4 || y < 2 || y > H - 3) continue;
          const i = y * W + x; if (u >= land && b.lay[i] !== L_WATER) continue;
          const c = hash01(k, 3, 537) > .4 ? ca : cb, d = cb, far = x < 200 ? .8 : 1, al = a * far * (fl === 4 ? .8 : 1);
          blendPx(out, i, ...c, al); blendPx(out, i + 1, ...(fl & 1 ? c : d), al);
          if (fl === 0) blendPx(out, i + W, ...d, al); else if (fl === 2) blendPx(out, i + 1 - W, ...c, al); if (au && fl !== 4) { blendPx(out, i - W + (fl & 1), ...c, al); blendPx(out, i + W + 1, ...d, al); }
        }
        // cụm cánh hoa/lá dạt vào chân kè
        for (let k = 0; k < 34; k++) { const x = 292 + Math.floor(hash01(k, 5, 541) * 178) + Math.round(sn(t / 12 + hash01(k, 6, 541)) * 1.4), y = 201 + Math.floor(Math.pow(hash01(k, 7, 541), 2) * 26), i = y * W + x; if (b.lay[i] !== L_WATER || b.lay[i + 1] !== L_WATER) continue; const c = k & 1 ? ca : cb, m = .8; blendPx(out, i, ...c, m); blendPx(out, i + 1, ...c, m); if (k % 3 === 0) blendPx(out, i + 2, ...cb, m); }
      }
      if (season === 'winter') {
        const n = Math.round(170 * dens);
        for (let k = 0; k < n; k++) { const L = k % 5 === 0 ? 2 : k % 5 < 3 ? 1 : 0, per = [30, 20, 12][L], tt = t / per + hash01(k, 1, 551), cyc = Math.floor(tt) % (LOOP / per), u = tt - Math.floor(tt), x = Math.round(hash01(k, cyc, 552) * (W + 80) - u * [30, 46, 66][L] + sn(t / [8, 6, 5][L] + hash01(k, 2, 553)) * 3), y = Math.round(u * (H + 8)) - 4; if (x < 0 || x >= W - 1 || y < 0 || y >= H - 1) continue;
          const i = y * W + x, c = dark ? [196, 210, 236] : [255, 255, 255], a = [.34, .62, .92][L] * (x < 300 ? .75 : 1); if (L === 0 && y > 200) continue; blendPx(out, i, ...c, a); if (L > 0) blendPx(out, i + 1, ...c, a * (L > 1 ? 1 : .6)); if (L > 1) { blendPx(out, i + W, ...c, a); blendPx(out, i + W + 1, ...c, a * .85); } }
      }
      if (season === 'summer' && !dark) {
        // nắng lấp lánh trên nước
        const n = Math.round(46 * dens); for (let k = 0; k < n; k++) { const per = 3, tt = t / per + hash01(k, 1, 561), cyc = Math.floor(tt) % 160, u = tt - Math.floor(tt), x = Math.floor(30 + hash01(k, cyc, 562) * 330), y = Math.floor(158 + Math.pow(hash01(k, cyc, 563), .8) * 100), i = y * W + x; if (u > .45 || b.lay[i] !== L_WATER || x > W - 6) continue; const w = 2 + (y > 200 ? 1 : 0) + (u > .12 && u < .3 ? 1 : 0); for (let q = 0; q < w; q++) blendPx(out, i + q, 255, 252, 226, u > .12 && u < .3 ? .8 : .45); }
        // chuồn chuồn
        const u = t / 40, x = Math.round(352 + sn(u) * 60 + sn(t / 8) * 5), y = Math.round(224 + sn(u * 2) * 10 + sn(t / 4) * 2), wg = Math.floor(t * 10) & 1; for (let q = 0; q < 6; q++) blendPx(out, y * W + x + q, q < 2 ? 120 : 176, q < 2 ? 52 : 74, 48, 1); for (let q = 1; q < 4; q++) { blendPx(out, (y - 1 - (wg ? q >> 1 : 0)) * W + x + q, 240, 248, 250, .75); blendPx(out, (y + 1 + (wg ? 0 : q >> 1)) * W + x + q, 240, 248, 250, .5); }
      }
      // đom đóm: đêm hè luôn có; mùa khác chỉ khi Focus / đủ thói quen (đêm)
      if (dark) {
        const done = lv.reduce((a, v) => a + v, 0), n = Math.round((season === 'summer' ? 12 + done * 2 : season === 'winter' ? 0 : done * .7) + F * 7);
        for (let k = 0; k < n; k++) { const x = Math.round(300 + hash01(k, 1, 571) * 170 - (k % 4 === 0 ? 70 : 0) + sn(t / 20 + hash01(k, 2, 571)) * 14 + sn(t / 8 + k * .21) * 4), y = Math.round(192 + hash01(k, 3, 571) * 58 + sn(t / 16 + hash01(k, 4, 571)) * 9 - (k % 3 === 0 ? 40 : 0)), pul = sn(t / 5 + hash01(k, 5, 571)) * .5 + .5, a = Math.round(clamp(pul * 1.5 - .3, 0, 1) * 4) / 4; if (a <= 0 || x < 4 || x > W - 5 || y < 4 || y > H - 5) continue; const i = y * W + x, c = season === 'summer' ? [206, 240, 110] : [255, 206, 120];
          for (let yy = -2; yy <= 3; yy++) for (let xx = -2; xx <= 3; xx++) { const d = (xx - .5) ** 2 + (yy - .5) ** 2; if (d < 8 && d > .6) blendPx(out, i + yy * W + xx, c[0], c[1], c[2], a * (d < 3 ? .26 : .11)); } blendPx(out, i, ...c, a); blendPx(out, i + 1, ...c, a); blendPx(out, i + W, ...c, a * .8); blendPx(out, i + W + 1, ...c, a * .8); }
      } else if (F > 0) {                                           // ngày + Focus: hạt nắng ấm trôi chậm
        for (let k = 0; k < 16; k++) { const x = Math.round(286 + hash01(k, 1, 581) * 176 + sn(t / 24 + hash01(k, 2, 581)) * 12), y = Math.round(110 + hash01(k, 3, 581) * 120 + sn(t / 20 + hash01(k, 4, 581)) * 10), a = Math.round(clamp(sn(t / 10 + hash01(k, 5, 581)) + .3, 0, 1) * 4) / 4 * .6 * F; const i = y * W + x; blendPx(out, i, 255, 236, 186, a); blendPx(out, i + 1, 255, 236, 186, a); }
      }
      // sương: dải ngang mỏng trên nước xa (xuân & đông)
      if (season === 'spring' || season === 'winter') { const c = b.hz.map(tone); for (let y = 141; y < 164; y++) { const e = 1 - Math.abs(y - 152) / 12; if (e <= 0) continue; for (let x = 0; x < 330; x++) { const i = y * W + x; if (b.lay[i] === L_MID || b.lay[i] === L_NEAR) continue; const v = SIN[(x * 4 + y * 60 + (t / 60 * 1024 | 0)) & 1023] * .5 + SIN[(x * 7 - y * 83 - (t / 48 * 1024 | 0)) & 1023] * .5; const a = v + e * .9 - .35; if (a > .25) blendPx(out, i, c[0], c[1], c[2], a > .62 ? .42 : .24); } } }
    }

    function grade(out, F, dark) {
      const key = F + '|' + dark; if (key !== lutKey) { lutKey = key; for (let i = 0; i < 256; i++) { const s = i / 255; const d = dark ? .10 : .06; const k = 1 - d * F * (1 - s * .6); LUTR[i] = Math.min(255, i * k * (1 + .035 * F)); LUTG[i] = Math.min(255, i * k * (1 - (dark ? .015 : .03) * F)); LUTB[i] = Math.min(255, i * k * (1 - (dark ? .10 : .085) * F)); } }
      for (let i = 0; i < N; i++) { const p = out[i]; out[i] = 0xff000000 | (LUTB[(p >> 16) & 255] << 16) | (LUTG[(p >> 8) & 255] << 8) | LUTR[p & 255]; }
    }

    return { id: 'nha-tra-ben-song', name: 'Nhà trà bên sông', supportsSeasons: true, width: W, height: H, loop: LOOP, hash01, bake, frame,
      _debug: { gX, gY, gZ, gA, gL } };
  })();

  DF_SCENES.teahouse = {
    seasonal: true,
    bake: function (dark, season) {
      return TH_SCENE.bake(!!dark, season || "spring");
    },
    frame: function (D, t, focusActive, habitDone, instant) {
      TH_SCENE.frame(D, t, { focusActive: !!focusActive, habitDoneCount: habitDone || 0, isDark: D.isDark, season: D.season, instant: !!instant }, dfOut32);
    }
  };

  // Bake cache theo cảnh|sáng-tối|mùa (và khung giờ với cảnh phased). Giữ vài bản dùng gần nhất: mỗi bản nặng vài MB.
  const DEFERRED_CACHE = new Map();
  const DEFERRED_CACHE_MAX = 6;
  function getDeferredBake(sceneId, isDark, season, phase) {
    const def = DF_SCENES[sceneId];
    if (!def) return null;
    const key = sceneId + "|" + (isDark ? "dark" : "light") + (def.seasonal ? "|" + season : "") + (def.phased ? "|" + phase : "");
    let baked = DEFERRED_CACHE.get(key);
    if (baked) DEFERRED_CACHE.delete(key);
    else baked = def.bake(isDark, season, phase);
    DEFERRED_CACHE.set(key, baked);
    if (DEFERRED_CACHE.size > DEFERRED_CACHE_MAX) DEFERRED_CACHE.delete(DEFERRED_CACHE.keys().next().value);
    return baked;
  }

  function renderDeferredInto(sceneId, isDark, tSec, focusActive, targetBuf32, season, habitDone, phase, instant) {
    const baked = getDeferredBake(sceneId, isDark, season, phase);
    if (!baked || !targetBuf32) return;
    ensureDeferredScratch();
    dfOut32 = targetBuf32;
    dfLayersNow = [];
    dfDirty = null;
    DF_SCENES[sceneId].frame(baked, tSec, focusActive, habitDone || 0, instant);
    dfOut32 = null;
    dfDirty = null;
  }

  // =========================================================================
  // MOUNTABLE INSTANCE CONTROLLER
  // =========================================================================

  function mount(canvas, initialOpts) {
    const opts = initialOpts || {};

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
    let mixBuf32 = null; // lazily allocated only while a seasonal deferred scene transitions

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

    function advanceSeason(nowMs) {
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
    }

    function isPageHidden() {
      return typeof document !== "undefined" && document.hidden === true;
    }

    function renderFrame(nowMs) {
      if (destroyed) return;
      const def = DF_SCENES[state.scene];
      if (def.seasonal) advanceSeason(nowMs);
      if (!ctx || !imgData || !buf32) return;
      const tSec = state.animate ? animTimeSec : 0;
      const phase = def.phased ? getDayPhase(resolveEffectiveHour()).phase : "";
      const dark = def.phased ? (phase === "night" || phase === "dusk") : resolveDeferredDark();
      const instant = !state.animate || isReducedMotion();
      renderDeferredInto(state.scene, dark, tSec, state.focusActive, buf32, targetSeason, state.habitDoneCount, phase, instant);
      if (def.seasonal && seasonProgress < 1 && fromSeason !== targetSeason) {
        // Chuyển mùa: tan dần theo cụm pixel từ mùa cũ sang mùa mới
        if (!mixBuf32) mixBuf32 = new Uint32Array(PIXEL_COUNT);
        renderDeferredInto(state.scene, dark, tSec, state.focusActive, mixBuf32, fromSeason, state.habitDoneCount, phase, instant);
        for (let y = 0, i = 0; y < VIRTUAL_H; y++) {
          for (let x = 0; x < VIRTUAL_W; x++, i++) {
            if (!computePixelActive(0.04 + 0.92 * hash01(x >> 1, y >> 1, 733), seasonProgress)) buf32[i] = mixBuf32[i];
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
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
        renderFrame(nowMs);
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
      renderFrame(now);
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
        renderFrame(now);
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
