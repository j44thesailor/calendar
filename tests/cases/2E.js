// 2E: Ngân sách blur (giữ Cozy Frosted Glass cho bề mặt chính, bỏ blur lặp trên .agenda-item)
// và tương phản WCAG AA >= 4.5:1 trên cả hai giao diện sáng/tối phủ lên mọi cảnh pixel.
const fs = require("fs");
const path = require("path");

module.exports = function (t) {
  const { test, assert, assertEqual } = t;
  const CSS_PATH = path.join(__dirname, "..", "..", "css", "styles.css");
  const CSS = fs.readFileSync(CSS_PATH, "utf8").replace(/\r\n?/g, "\n");

  const CURATED_BLUR_OK = [
    "#app-header",
    "#sidebar",
    ".modal-box",
    ".pixel-peek-bar",
    ".month-grid",
    ".tg-body",
    ".analytics-kpi-card",
    ".heatmap-card",
    ".category-stats-card",
    ".cmdk-backdrop",
    ".focus-header",
    ".focus-card",
    "#status-bar",
    "#ai-dock"
  ];

  // --- CSS parser helpers (khớp cách quét của L09 trong tests/lint.js) ---
  function stripCss(src) {
    return src.replace(/\/\*[^]*?(\*\/|$)|"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|url\(\s*[^"')\s][^)]*\)/g, function (s) {
      return s.replace(/[^\n]/g, " ");
    });
  }
  function splitSelectors(sel) {
    const out = [];
    let d = 0, cur = "";
    for (let i = 0; i < sel.length; i++) {
      const c = sel[i];
      if (c === "(" || c === "[") d++;
      if (c === ")" || c === "]") d--;
      if (c === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += c;
    }
    out.push(cur.trim());
    return out.filter(Boolean);
  }
  function lastCompound(sel) {
    const s = sel.replace(/\[[^\]]*\]/g, "").replace(/(?<!:):[\w-]+(\([^)]*\))?/g, "").trim();
    return s.split(/[\s>+~]+/).pop() || s;
  }
  function collectBackdropSelectors(cssText) {
    const css = stripCss(cssText);
    const stack = [];
    const found = new Set();
    let from = 0;
    for (let i = 0; i < css.length; i++) {
      const c = css[i];
      if (c !== "{" && c !== "}" && c !== ";") continue;
      const chunk = css.slice(from, i);
      if (c === "{") {
        stack.push({ sel: chunk.trim().replace(/\s+/g, " ") });
      } else {
        const top = stack[stack.length - 1];
        const d = /^\s*(-webkit-)?backdrop-filter\s*:\s*([^]*)$/i.exec(chunk);
        if (top && d && !/^none\b/i.test(d[2].trim())) {
          splitSelectors(top.sel).forEach(function (s) { found.add(lastCompound(s)); });
        }
        if (c === "}") stack.pop();
      }
      from = i + 1;
    }
    return Array.from(found);
  }

  function stripComments(src) {
    return src.replace(/\/\*[^]*?(\*\/|$)/g, function (s) {
      return s.replace(/[^\n]/g, " ");
    });
  }

  function extractRuleBody(cssText, selectorPattern) {
    const m = selectorPattern.exec(stripComments(cssText));
    return m ? m[1] : null;
  }

  function extractVars(cssText, blockPattern) {
    const body = extractRuleBody(cssText, blockPattern);
    assert(body, "không tìm thấy khối CSS cho " + blockPattern);
    const vars = {};
    body.split("\n").forEach(function (line) {
      const vm = /(--[\w-]+)\s*:\s*([^;]+);/.exec(line);
      if (vm) vars[vm[1]] = vm[2].trim();
    });
    return vars;
  }

  // --- WCAG 2.1 luminance & alpha compositing ---
  function linearize(channel) {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function luminance(rgb) {
    return 0.2126 * linearize(rgb[0]) + 0.7152 * linearize(rgb[1]) + 0.0722 * linearize(rgb[2]);
  }
  function contrastRatio(a, b) {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function composite(rgba, backdropRgb) {
    const a = rgba[3];
    return [
      rgba[0] * a + backdropRgb[0] * (1 - a),
      rgba[1] * a + backdropRgb[1] * (1 - a),
      rgba[2] * a + backdropRgb[2] * (1 - a)
    ];
  }
  function parseColor(str) {
    const s = String(str || "").trim();
    if (s[0] === "#") {
      const h = s.slice(1);
      if (h.length === 3) {
        return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1];
      }
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(s);
    assert(m, "không phân tích được màu: " + str);
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
  }

  // ==================== Blur Budget Tests ====================

  test("2E: .agenda-item không dùng backdrop-filter và dùng nền kính mờ var(--glass-item)", function () {
    const activeBlur = collectBackdropSelectors(CSS);
    assert(activeBlur.indexOf(".agenda-item") === -1, ".agenda-item không được có backdrop-filter (lặp 180+ lần)");
    const body = extractRuleBody(CSS, /(?:^|\n)\.agenda-item\s*\{([^}]*)\}/);
    assert(body, "phải có khối .agenda-item");
    assert(/background\s*:\s*var\(--glass-item\)/.test(body), ".agenda-item dùng background: var(--glass-item)");
    assert(!/backdrop-filter\s*:\s*(?!none\b)/i.test(body), ".agenda-item không có backdrop-filter khác none");
  });

  test("2E: mọi selector dùng backdrop-filter đều nằm trong danh sách bề mặt kính chính (không có item/cell lặp)", function () {
    const activeBlur = collectBackdropSelectors(CSS);
    const unexpected = activeBlur.filter(function (s) { return CURATED_BLUR_OK.indexOf(s) === -1; });
    assertEqual(unexpected.join(", "), "", "selector ngoài danh sách ngân sách blur");
  });

  test("2E: giữ hiệu ứng Cozy Frosted Glass (backdrop-filter) trên toàn bộ 14 bề mặt kính chính", function () {
    const activeBlur = collectBackdropSelectors(CSS);
    const missing = CURATED_BLUR_OK.filter(function (s) { return activeBlur.indexOf(s) === -1; });
    assertEqual(missing.join(", "), "", "bề mặt kính chính bị mất backdrop-filter");
  });

  // ==================== Timegrid --hh Coordination ====================

  test("2E: .timegrid định nghĩa mặc định --hh: 48px và không ép cứng height: 48px trên giờ/vạch giờ", function () {
    const tgBody = extractRuleBody(CSS, /(?:^|\n)\.timegrid\s*\{([^}]*)\}/);
    assert(tgBody && /--hh\s*:\s*48px\s*;/.test(tgBody), ".timegrid phải đặt --hh: 48px;");
    const stripped = stripCss(CSS);
    assert(!/\.tg-(?:time-slot|hour-line|hourline)\s*\{[^}]*\bheight\s*:\s*48px\b/.test(stripped),
      "không được khóa cứng height: 48px trên .tg-time-slot / .tg-hour-line / .tg-hourline");
  });

  // ==================== WCAG AA >= 4.5:1 Contrast Tests ====================

  test("2E: tương phản WCAG >= 4.5:1 ở giao diện tối trên nền cảnh sáng (#ffffff) và tối (#0b0e17)", function () {
    const base = extractVars(CSS, /:root,\s*:root\[data-theme="dark"\]\s*\{([^}]*)\}/);
    const seasons = ["spring", "summer", "autumn", "winter"].map(function (s) {
      return {
        name: s,
        vars: Object.assign({}, base, extractVars(CSS, new RegExp(':root\\[data-season="' + s + '"\\]\\s*\\{([^}]*)\\}')))
      };
    });
    const scenes = [
      { name: "bright-snow (#ffffff)", rgb: [255, 255, 255] },
      { name: "night-sky (#0b0e17)", rgb: [11, 14, 23] },
      { name: "pure-black (#000000)", rgb: [0, 0, 0] }
    ];
    const surfaces = ["--glass-header", "--glass-sidebar", "--glass-panel", "--glass-item", "--glass-dock", "--glass-modal"];
    const fgTokens = ["--text", "--muted", "--dim", "--accent", "--accent-2", "--danger", "--warn"];

    seasons.forEach(function (season) {
      const v = season.vars;
      scenes.forEach(function (sc) {
        surfaces.forEach(function (sk) {
          const rgba = parseColor(v[sk]);
          assert(rgba[3] < 1, "dark " + sk + " phải còn độ mờ kính (alpha < 1)");
          const bg = composite(rgba, sc.rgb);
          fgTokens.forEach(function (fk) {
            const ratio = contrastRatio(parseColor(v[fk]), bg);
            assert(ratio >= 4.5,
              "DARK/" + season.name + " " + fk + " trên " + sk + " phủ " + sc.name + " chỉ đạt " + ratio.toFixed(2) + ":1 (< 4.5)");
          });
        });
        ["--glass-cell", "--glass-cell-other", "--glass-cell-hover"].forEach(function (ck) {
          const stackedBg = composite(parseColor(v[ck]), composite(parseColor(v["--glass-panel"]), sc.rgb));
          ["--text", "--muted", "--dim", "--accent", "--accent-2"].forEach(function (fk) {
            const ratio = contrastRatio(parseColor(v[fk]), stackedBg);
            assert(ratio >= 4.5,
              "DARK/" + season.name + " " + fk + " trên " + ck + "/--glass-panel phủ " + sc.name + " chỉ đạt " + ratio.toFixed(2) + ":1 (< 4.5)");
          });
        });
      });
      const btnRatio = contrastRatio(parseColor(v["--accent-fg"]), parseColor(v["--accent"]));
      assert(btnRatio >= 4.5, "DARK/" + season.name + " --accent-fg trên --accent chỉ đạt " + btnRatio.toFixed(2) + ":1");
    });
  });

  test("2E: tương phản WCAG >= 4.5:1 ở giao diện sáng trên nền cảnh sáng (#ffffff) và tối (#0b0e17)", function () {
    const base = extractVars(CSS, /:root\[data-theme="light"\]\s*\{([^}]*)\}/);
    const seasons = ["spring", "summer", "autumn", "winter"].map(function (s) {
      return {
        name: s,
        vars: Object.assign({}, base, extractVars(CSS, new RegExp(':root\\[data-theme="light"\\]\\[data-season="' + s + '"\\]\\s*\\{([^}]*)\\}')))
      };
    });
    const scenes = [
      { name: "bright-snow (#ffffff)", rgb: [255, 255, 255] },
      { name: "night-sky (#0b0e17)", rgb: [11, 14, 23] },
      { name: "pure-black (#000000)", rgb: [0, 0, 0] }
    ];
    const surfaces = ["--glass-header", "--glass-sidebar", "--glass-panel", "--glass-item", "--glass-dock", "--glass-modal"];
    const fgTokens = ["--text", "--muted", "--dim", "--accent", "--accent-2", "--danger", "--warn"];

    seasons.forEach(function (season) {
      const v = season.vars;
      scenes.forEach(function (sc) {
        surfaces.forEach(function (sk) {
          const rgba = parseColor(v[sk]);
          assert(rgba[3] < 1, "light " + sk + " phải còn độ mờ kính (alpha < 1)");
          const bg = composite(rgba, sc.rgb);
          fgTokens.forEach(function (fk) {
            const ratio = contrastRatio(parseColor(v[fk]), bg);
            assert(ratio >= 4.5,
              "LIGHT/" + season.name + " " + fk + " trên " + sk + " phủ " + sc.name + " chỉ đạt " + ratio.toFixed(2) + ":1 (< 4.5)");
          });
        });
        ["--glass-cell", "--glass-cell-other", "--glass-cell-hover"].forEach(function (ck) {
          const stackedBg = composite(parseColor(v[ck]), composite(parseColor(v["--glass-panel"]), sc.rgb));
          ["--text", "--muted", "--dim", "--accent", "--accent-2"].forEach(function (fk) {
            const ratio = contrastRatio(parseColor(v[fk]), stackedBg);
            assert(ratio >= 4.5,
              "LIGHT/" + season.name + " " + fk + " trên " + ck + "/--glass-panel phủ " + sc.name + " chỉ đạt " + ratio.toFixed(2) + ":1 (< 4.5)");
          });
        });
      });
      const btnRatio = contrastRatio(parseColor(v["--accent-fg"]), parseColor(v["--accent"]));
      assert(btnRatio >= 4.5, "LIGHT/" + season.name + " --accent-fg trên --accent chỉ đạt " + btnRatio.toFixed(2) + ":1");
    });
  });
};
