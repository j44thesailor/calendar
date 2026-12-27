#!/usr/bin/env node
/* Lint kiến trúc của Sanctuary: Node thuần, không package, chạy dưới 1 giây.
 *   node tests/lint.js               chạy 12 rule + tự kiểm tra 24 fixture
 *   node tests/lint.js --json        xuất mảng lỗi cho máy đọc
 *   node tests/lint.js --rule L04    chỉ chạy một rule (nhiều rule: L04,L05)
 *   node tests/lint.js --self-test   chỉ kiểm tra fixture trong tests/lint-fixtures/
 * Mã thoát: 0 sạch, 1 có lỗi. Ngoại lệ nằm ở tests/lint-allow.json (chỉ integrator sửa).
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FIXTURE_DIR = path.join(__dirname, "lint-fixtures");
const ALLOW_FILE = "tests/lint-allow.json";

// Bảng "File được sửa" của kế hoạch wave: removeBy phải là task thật sự sửa file đó.
const TASK_FILES = {
  "1A": ["js/modal.js"],
  "1B": ["js/sync-core.js", "js/sync.js"],
  "1C": ["js/store.js", "js/app.js"],
  "1D": ["js/interactions.js"],
  "1E": ["js/ai.js", "js/ai-ui.js"],
  "1F": ["js/pickers.js", "js/focus.js", "js/cmdk.js", "css/styles.css"],
  "1G": ["firestore.rules", "index.html"],
  "2A": ["js/store.js", "js/recurrence.js"],
  "2B": ["js/sync-core.js"],
  "2C": ["js/calendar-views.js", "js/interactions.js"],
  "2D": ["js/app.js", "js/habits.js", "js/tasks.js"],
  "2E": ["css/styles.css"],
  "2F": ["js/cmdk.js", "js/ai.js", "js/ai-ui.js"],
  "2G": ["js/audio.js", "js/focus.js", "js/lunar.js"],
  "2H": ["js/modal.js", "js/event-form.js"],
  "3A": ["js/store.js", "js/modal.js", "js/habits.js", "js/tasks.js"],
  "3B": ["sw.js", "js/pwa.js"],
  "3C": ["js/reminders.js"],
  "3D": ["js/event-form.js", "js/recurrence.js", "js/lunar.js"],
  "3E": ["js/rollover.js", "js/app.js"]
};

/* ---------- Đường dẫn & đọc file ---------- */

// Windows trả "js\\foo.js"; mọi so khớp trong file này dùng dạng "js/foo.js".
function normalizePath(p) {
  return String(p).replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^(\.\/)+/, "");
}

function normalizeText(s) {
  return String(s).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

// files: { "js/a.js": "nội dung thô" }
function makeRepo(files) {
  const texts = new Map();
  Object.keys(files).forEach(function (k) { texts.set(normalizePath(k), normalizeText(files[k])); });
  const cache = new Map();
  return {
    has: function (f) { return texts.has(f); },
    text: function (f) { return texts.has(f) ? texts.get(f) : ""; },
    scripts: Array.from(texts.keys()).filter(function (f) { return /^(js\/.+|[^/]+)\.js$/.test(f); }).sort(),
    styles: Array.from(texts.keys()).filter(function (f) { return /^css\/.+\.css$/.test(f); }).sort(),
    js: function (f) {
      if (!cache.has(f)) cache.set(f, parseJs(this.text(f)));
      return cache.get(f);
    }
  };
}

function readTree(root) {
  const files = {};
  function add(rel) { files[normalizePath(rel)] = fs.readFileSync(path.join(root, rel), "utf8"); }
  function walk(dir, ext) {
    if (!fs.existsSync(path.join(root, dir))) return;
    fs.readdirSync(path.join(root, dir), { withFileTypes: true }).forEach(function (ent) {
      const rel = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(rel, ext);
      else if (ent.name.endsWith(ext)) add(rel);
    });
  }
  walk("js", ".js");
  walk("css", ".css");
  fs.readdirSync(root, { withFileTypes: true }).forEach(function (ent) {
    if (ent.isFile() && (ent.name.endsWith(".js") || ent.name === "index.html" || ent.name === "ARCHITECTURE.md")) add(ent.name);
  });
  return files;
}

/* ---------- Tiền xử lý JS ---------- */

const REGEX_BEFORE_WORD = /^(return|typeof|case|in|of|delete|void|throw|new|else|do|instanceof|yield|await)$/;

function isWord(c) { return (c > 96 && c < 123) || (c > 64 && c < 91) || (c > 47 && c < 58) || c === 95 || c === 36 || c > 127; }

// Trả { code, bare } cùng độ dài với src, giữ nguyên số dòng:
//   code: comment thành khoảng trắng (chuỗi còn nguyên);
//   bare: thêm ruột chuỗi, template và regex cũng thành khoảng trắng (đếm ngoặc được).
function stripJs(src) {
  const n = src.length;
  const code = [], bare = []; // các khoảng [từ, đến) cần xóa trắng, theo thứ tự tăng dần
  const tpl = []; // độ sâu ngoặc nhọn tại mỗi ${ đang mở
  let depth = 0, i = 0, prev = "", word = "";
  function blank(list, a, b) { if (b > a) list.push(a, Math.min(b, n)); }
  function build(list) {
    let out = "", last = 0;
    for (let k = 0; k < list.length; k += 2) {
      out += src.slice(last, list[k]) + src.slice(list[k], list[k + 1]).replace(/[^\n]+/g, function (s) { return " ".repeat(s.length); });
      last = list[k + 1];
    }
    return out + src.slice(last);
  }
  function template(from) { // quét ruột template từ vị trí from tới hết ` hoặc ${
    let k = from;
    while (k < n) {
      if (src[k] === "\\") { k += 2; continue; }
      if (src[k] === "`") { blank(bare, from, k); prev = "`"; word = ""; return k + 1; }
      if (src[k] === "$" && src[k + 1] === "{") { blank(bare, from, k); tpl.push(depth++); prev = "{"; word = ""; return k + 2; }
      k++;
    }
    blank(bare, from, n);
    return n;
  }
  while (i < n) {
    const c = src[i];
    if (c === " " || c === "\n" || c === "\t") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") {
      let e = src.indexOf("\n", i); if (e === -1) e = n;
      blank(code, i, e); blank(bare, i, e); i = e; continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      let e = src.indexOf("*/", i + 2); e = e === -1 ? n : e + 2;
      blank(code, i, e); blank(bare, i, e); i = e; continue;
    }
    if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < n && src[k] !== c && src[k] !== "\n") k += src[k] === "\\" ? 2 : 1;
      blank(bare, i + 1, k); i = k + 1; prev = c; word = ""; continue;
    }
    if (c === "`") { i = template(i + 1); continue; }
    if (c === "/" && (prev === "" || "(,=:[!&|?{};+-*%~^<>".indexOf(prev) !== -1 || prev === "}" || REGEX_BEFORE_WORD.test(word))) {
      let k = i + 1, cls = false;
      while (k < n && src[k] !== "\n") {
        if (src[k] === "\\") { k += 2; continue; }
        if (src[k] === "[") cls = true;
        else if (src[k] === "]") cls = false;
        else if (src[k] === "/" && !cls) break;
        k++;
      }
      if (src[k] === "/") { blank(bare, i + 1, k); i = k + 1; prev = "/r"; word = ""; continue; }
    }
    if (c === "{") depth++;
    if (c === "}") {
      depth--;
      if (tpl.length && tpl[tpl.length - 1] === depth) { tpl.pop(); i = template(i + 1); continue; }
    }
    if (isWord(src.charCodeAt(i))) {
      let k = i + 1;
      while (k < n && isWord(src.charCodeAt(k))) k++;
      word = src[i - 1] === "." ? "" : src.slice(i, k);
      prev = "a"; i = k; continue;
    }
    prev = c; word = ""; i++;
  }
  return { code: build(code), bare: build(bare) };
}

function prevSolid(s, i) { while (i >= 0 && /\s/.test(s[i])) i--; return i; }
function nextSolid(s, i) { while (i < s.length && /\s/.test(s[i])) i++; return i; }

function parseJs(text) {
  const st = stripJs(text), bare = st.bare, code = st.code;
  const match = new Map();
  const opens = [];
  let broken = -1;
  const pair = { ")": "(", "]": "[", "}": "{" };
  eachMatch(/[()[\]{}]/g, bare, function (m) {
    const i = m.index, c = m[0];
    if (broken !== -1) return;
    if (c === "(" || c === "[" || c === "{") opens.push(i);
    else {
      const o = opens.pop();
      if (o === undefined || bare[o] !== pair[c]) { broken = i; return; }
      match.set(o, i); match.set(i, o);
    }
  });
  if (broken === -1 && opens.length) broken = opens[opens.length - 1];

  // Khối lệnh { } (bỏ qua ngoặc của object literal và ${ }).
  const blocks = [];
  match.forEach(function (close, open) {
    if (open > close || bare[open] !== "{") return;
    const p = prevSolid(bare, open - 1);
    if (p < 0 || ")};{".indexOf(bare[p]) !== -1 || (bare[p] === ">" && bare[p - 1] === "=") ||
      /(^|[^\w$.])(else|do|try|finally)$/.test(bare.slice(Math.max(0, p - 9), p + 1))) blocks.push({ start: open, end: close });
  });

  const funcs = [];
  function inferName(start) {
    const m = /([\w$]+)["']?\s*[:=]\s*(?:async\s*)?$/.exec(code.slice(Math.max(0, start - 80), start));
    return m ? m[1] : "";
  }
  function addFunc(start, bodyStart, end, name, declared) {
    if (end === undefined) return;
    let k = prevSolid(bare, start - 1), callee = "", isArg = false;
    if (bare[k] === "(" || bare[k] === ",") {
      while (k >= 0 && "([{".indexOf(bare[k]) === -1) k = match.has(k) ? match.get(k) - 1 : k - 1;
      if (k >= 0 && bare[k] === "(") {
        const m = /([\w$]+)\s*$/.exec(bare.slice(Math.max(0, k - 60), k));
        if (m) { isArg = true; callee = m[1]; }
      }
    }
    const a = nextSolid(bare, end + 1);
    const iife = !isArg && !declared && (bare[a] === "(" || (bare[a] === ")" && bare[nextSolid(bare, a + 1)] === "("));
    funcs.push({ start: start, bodyStart: bodyStart, end: end, name: name || inferName(start), isArg: isArg, callee: callee, iife: iife });
  }
  let m;
  const reFn = /(?<![\w$.])function\b\s*\*?\s*([\w$]*)\s*\(/g;
  const fnParens = new Set();
  while ((m = reFn.exec(bare))) {
    const po = m.index + m[0].length - 1;
    fnParens.add(po);
    const b = nextSolid(bare, (match.get(po) || bare.length) + 1);
    if (bare[b] !== "{") continue;
    const before = prevSolid(bare, m.index - 1);
    addFunc(m.index, b, match.get(b), m[1], !!m[1] && (before < 0 || ";{}".indexOf(bare[before]) !== -1));
  }
  const reArrow = /=>/g;
  while ((m = reArrow.exec(bare))) {
    let s = prevSolid(bare, m.index - 1);
    if (bare[s] === ")" && match.has(s)) s = match.get(s);
    else while (s > 0 && /[\w$]/.test(bare[s - 1])) s--;
    const b = nextSolid(bare, m.index + 2);
    if (bare[b] === "{" && match.has(b)) { addFunc(s, b, match.get(b), "", false); continue; }
    let e = b; // thân là biểu thức: tới , ; hoặc ngoặc đóng của khối ngoài
    while (e < bare.length && ",;)]}".indexOf(bare[e]) === -1) e = match.has(e) ? match.get(e) + 1 : e + 1;
    addFunc(s, b, e - 1, "", false);
  }
  const reMethod = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g;
  while ((m = reMethod.exec(bare))) {
    const po = m.index + m[0].length - 1;
    if (fnParens.has(po) || !match.has(po) || /^(if|for|while|switch|catch|with|function|return)$/.test(m[1])) continue;
    const b = nextSolid(bare, match.get(po) + 1);
    if (bare[b] === "{") addFunc(m.index, b, match.get(b), m[1], false);
  }

  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return {
    text: text, code: code, bare: bare, match: match, blocks: blocks, funcs: funcs, broken: broken,
    lineOf: function (idx) {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
      return lo + 1;
    },
    // Hàm bao quanh, từ trong ra ngoài
    chain: function (idx) {
      return funcs.filter(function (f) { return f.start <= idx && idx <= f.end; })
        .sort(function (a, b) { return b.start - a.start; });
    }
  };
}

// Tham số cấp cao nhất của lời gọi có ngoặc mở tại po
function callArgs(js, po) {
  const close = js.match.get(po);
  const out = [];
  if (close === undefined) return out;
  let s = po + 1;
  for (let i = po + 1; i <= close; i++) {
    if (js.match.has(i) && js.match.get(i) > i) { i = js.match.get(i); continue; }
    if (js.bare[i] === "," || i === close) {
      const raw = js.code.slice(s, i);
      if (raw.trim()) out.push({ text: raw.trim(), index: s + raw.length - raw.trimStart().length });
      s = i + 1;
    }
  }
  return out;
}

function eachMatch(re, s, fn) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(s))) { fn(m); if (m[0] === "") re.lastIndex++; }
}

function lineText(text, line) { return text.split("\n", line)[line - 1] || ""; }
function shorten(s, max) { s = s.trim().replace(/\s+/g, " "); return s.length > max ? s.slice(0, max - 1) + "…" : s; }

/* ---------- Bảng module trong ARCHITECTURE.md ---------- */

function parseModuleTable(md) {
  let cols = null;
  const rows = [];
  normalizeText(md).split("\n").forEach(function (line) {
    if (!/^\s*\|/.test(line)) { if (rows.length) cols = null; return; }
    const cells = line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(function (c) { return c.trim(); });
    if (cells.indexOf("File") !== -1 && cells.indexOf("Allowed Dependencies") !== -1) {
      cols = { file: cells.indexOf("File"), global: cells.indexOf("Global"), deps: cells.indexOf("Allowed Dependencies") };
      return;
    }
    if (!cols) return;
    const fm = /`([^`]+\.js)`/.exec(cells[cols.file] || "");
    if (!fm) return;
    const names = function (cell) { return Array.from((cell || "").matchAll(/Cal\.([A-Za-z_$][\w$]*)/g), function (x) { return x[1]; }); };
    const deps = cells[cols.deps] || "";
    rows.push({
      file: normalizePath(fm[1]),
      global: names(cells[cols.global])[0] || null,
      deps: names(deps),
      all: /orchestrates all/i.test(deps),
      attaches: /attaches to/i.test(deps)
    });
  });
  return rows;
}

// firebaseConfig là object cấu hình thuần dữ liệu, chỉ có nghĩa với adapter Firebase (dòng "Attaches to Cal.sync").
const ADAPTER_CONFIG = ["firebaseConfig"];

function allowedDeps(rows, row) {
  if (row.all) return null; // app.js: được mọi thứ
  const set = new Set(row.deps);
  if (row.global) set.add(row.global);
  if (row.attaches) {
    row.deps.forEach(function (name) {
      rows.forEach(function (r) { if (r.global === name) r.deps.forEach(function (d) { set.add(d); }); });
    });
    ADAPTER_CONFIG.forEach(function (d) { set.add(d); });
  }
  return set;
}

/* ---------- 12 rule ---------- */

// Mỗi rule: run(repo, report). report(file, line, excerpt, msg, token?)
//   token: nếu có, mục allow phải nêu đúng token này trong match (tránh che nhầm lỗi khác cùng dòng).
const RULES = {
  L01: {
    name: "storage-only-store",
    run: function (repo, report) {
      repo.scripts.forEach(function (f) {
        if (f === "js/store.js") return;
        const js = repo.js(f);
        function hit(m) {
          const line = js.lineOf(m.index);
          report(f, line, shorten(lineText(js.text, line), 100), {
            sai: "chỉ js/store.js được đụng localStorage/sessionStorage.",
            viSao: "ghi ngoài store sẽ bỏ qua snapshot, rollback khi đầy bộ nhớ và cờ đồng bộ.",
            sua: "thêm hàm vào Cal.store theo mẫu Cal.store.addHabit(), rồi gọi hàm đó ở đây."
          });
        }
        eachMatch(/(?<![\w$])(localStorage|sessionStorage)(?![\w$])/g, js.bare, hit);
        eachMatch(/\[\s*["'`](localStorage|sessionStorage)["'`]\s*\]/g, js.code, hit);
      });
    }
  },

  L02: {
    name: "no-date-string",
    run: function (repo, report) {
      repo.scripts.forEach(function (f) {
        const js = repo.js(f);
        eachMatch(/(?<![\w$])(new\s+Date\s*\(\s*["'`]|Date\s*\.\s*parse\s*\()/g, js.bare, function (m) {
          const line = js.lineOf(m.index);
          report(f, line, shorten(lineText(js.text, line), 100), {
            sai: "chuỗi YYYY-MM-DD bị hiểu là UTC, ở múi giờ âm sẽ lùi 1 ngày.",
            viSao: "mọi ngày trong app là ngày địa phương, lệch một ngày là sự kiện nhảy ô và chuỗi lặp sai buổi.",
            sua: "Cal.date.parseISODate(iso). Hàm trả null khi ngày sai, nhớ kiểm tra."
          });
        });
      });
    }
  },

  L03: {
    name: "no-html-sink",
    run: function (repo, report) {
      repo.scripts.forEach(function (f) {
        const js = repo.js(f);
        function hit(index) {
          const line = js.lineOf(index);
          report(f, line, shorten(lineText(js.text, line), 100), {
            sai: "đưa chuỗi vào HTML hoặc vào trình thông dịch JS.",
            viSao: "tiêu đề, AI và cloud là dữ liệu ngoài; API key nằm trong localStorage, một lỗi XSS là mất key.",
            sua: "el.textContent = …; cần cấu trúc thì createElement + appendChild, icon thì Cal.icons.renderInto(). Chỉ innerHTML = \"\" để xóa nội dung là hợp lệ."
          });
        }
        eachMatch(/(?<![\w$])innerHTML\s*(["'`]\s*\]\s*)?(\+?=)(?!=)\s*/g, js.code, function (m) {
          if (js.bare.substr(m.index, 9) !== "innerHTML" && !m[1]) return; // nằm trong chuỗi
          const after = js.code.slice(m.index + m[0].length, m.index + m[0].length + 200);
          const empty = /^(""|''|``)\s*([^]?)/.exec(after);
          if (m[2] === "=" && empty && "+.?|&[(".indexOf(empty[2] || ";") === -1) return;
          hit(m.index);
        });
        eachMatch(/(?<![\w$])(outerHTML(?![\w$])|insertAdjacentHTML(?![\w$])|document\s*\.\s*write(ln)?\s*\(|eval\s*\(|new\s+Function\s*\()/g, js.bare, function (m) { hit(m.index); });
      });
    }
  },

  L04: {
    name: "dep-direction",
    run: function (repo, report) {
      const rows = parseModuleTable(repo.text("ARCHITECTURE.md"));
      if (!rows.length) { reportNoTable(report); return; }
      rows.forEach(function (row) {
        if (!repo.has(row.file)) return; // L05 lo
        const allowed = allowedDeps(rows, row);
        if (!allowed) return;
        const js = repo.js(row.file);
        const mod = row.file.replace(/^.*\//, "").replace(/\.js$/, "");
        const seen = new Set();
        function use(name, index) {
          if (allowed.has(name)) return;
          const line = js.lineOf(index);
          if (seen.has(line + name)) return;
          seen.add(line + name);
          report(row.file, line, "Cal." + name, {
            sai: mod + " không được phụ thuộc " + name + " (bảng module trong ARCHITECTURE.md).",
            viSao: "phụ thuộc chéo tạo vòng giữa các module, sửa một nơi hỏng nơi khác và test riêng từng file không chạy được.",
            sua: "nhận callback qua init(hooks) như Cal.habits.init(hooks), để js/app.js gọi Cal." + name + ". Đừng thêm vào bảng để qua lint, trừ khi integrator đồng ý."
          }, "Cal." + name);
        }
        const aliases = ["Cal"];
        eachMatch(/(?:const|let|var|,)\s*([\w$]+)\s*=\s*(?:window\s*\.\s*)?Cal\s*(?=[;,\n])/g, js.bare, function (m) { if (m[1] !== "Cal") aliases.push(m[1]); });
        aliases.forEach(function (a) {
          const id = a.replace(/\$/g, "\\$");
          eachMatch(new RegExp("(?<![\\w$])" + id + "\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)", "g"), js.bare, function (m) { use(m[1], m.index); });
          eachMatch(new RegExp("(?<![\\w$])" + id + "\\s*(?:\\?\\.)?\\[\\s*[\"'`]([\\w$]+)[\"'`]\\s*\\]", "g"), js.code, function (m) {
            if (js.bare.startsWith(a, m.index)) use(m[1], m.index);
          });
          eachMatch(new RegExp("\\{([^{}]*)\\}\\s*=\\s*(?:window\\s*\\.\\s*)?" + id + "\\s*(?=[;,\\n])", "g"), js.bare, function (m) {
            m[1].split(",").forEach(function (p) { const nm = /^\s*([\w$]+)/.exec(p); if (nm) use(nm[1], m.index); });
          });
        });
      });
    }
  },

  L05: {
    name: "index-html",
    run: function (repo, report) {
      const HTML = "index.html";
      const html = repo.text(HTML).replace(/<!--[^]*?-->/g, function (s) { return s.replace(/[^\n]/g, " "); });
      const lineOf = function (i) { return html.slice(0, i).split("\n").length; };
      const refs = [];
      eachMatch(/<(script|link)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi, html, function (m) {
        const a = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
        const url = a && (a[1] !== undefined ? a[1] : a[2]);
        if (!url || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) return; // CDN, data:, neo trong trang
        const v = /[?&]v=([^&#]*)/.exec(url);
        refs.push({ script: m[1].toLowerCase() === "script", file: normalizePath(url.replace(/[?#].*$/, "")), v: v ? v[1] : null, url: url, line: lineOf(m.index) });
      });
      const rows = parseModuleTable(repo.text("ARCHITECTURE.md"));
      if (!rows.length) { reportNoTable(report); return; }
      const table = rows.map(function (r) { return r.file; });
      const scripts = refs.filter(function (r) { return r.script; });
      const loaded = scripts.map(function (r) { return r.file; });

      refs.forEach(function (r) {
        if (/\.(js|css)$/.test(r.file) && !repo.has(r.file)) report(HTML, r.line, r.url, {
          sai: "file " + r.file + " không tồn tại (GitHub Pages phân biệt hoa thường).",
          viSao: "script 404 làm mất cả module, app hỏng mà không có thông báo.",
          sua: "sửa đúng tên file, hoặc gỡ thẻ này cùng dòng của nó trong bảng ARCHITECTURE.md. Chỉ integrator sửa index.html."
        });
      });
      repo.scripts.filter(function (f) { return f.startsWith("js/"); }).forEach(function (f) {
        const inHtml = loaded.indexOf(f) !== -1, inTable = table.indexOf(f) !== -1;
        if (inHtml && inTable) return;
        report(inHtml ? HTML : f, inHtml ? scripts[loaded.indexOf(f)].line : 1, f, {
          sai: f + (inHtml ? " chưa có dòng trong bảng module của ARCHITECTURE.md." : " chưa được nạp trong index.html" + (inTable ? "." : " và chưa có trong bảng module.")),
          viSao: "file bị bỏ quên thì Cal.<tên> là undefined lúc chạy thật, dù test Node vẫn đạt.",
          sua: "ghi yêu cầu nối vào commit; integrator thêm thẻ <script defer> và dòng bảng ở cùng một vị trí."
        });
      });
      table.forEach(function (f) {
        if (loaded.indexOf(f) !== -1 || repo.has(f)) return;
        report("ARCHITECTURE.md", repo.text("ARCHITECTURE.md").split("\n").findIndex(function (l) { return l.indexOf("`" + f + "`") !== -1; }) + 1, f, {
          sai: "bảng module có " + f + " nhưng file không tồn tại.",
          viSao: "bảng là nguồn duy nhất cho thứ tự nạp và phụ thuộc, sai bảng là lint sai theo.",
          sua: "xóa dòng này khỏi bảng, hoặc thêm lại file. Chỉ integrator sửa ARCHITECTURE.md."
        });
      });
      const want = table.filter(function (f) { return loaded.indexOf(f) !== -1; });
      const got = scripts.filter(function (r) { return table.indexOf(r.file) !== -1; });
      for (let i = 0; i < got.length; i++) {
        if (got[i].file === want[i]) continue;
        report(HTML, got[i].line, got[i].file, {
          sai: loaded.indexOf(got[i].file) < i && got[i].file !== want[i] && got.findIndex(function (r) { return r.file === got[i].file; }) < i
            ? got[i].file + " bị nạp hai lần."
            : "thứ tự script lệch bảng module: chỗ này phải là " + (want[i] || "hết danh sách") + ".",
          viSao: "script defer chạy theo thứ tự thẻ, module nạp trước phần nó phụ thuộc sẽ lỗi ngay khi mở app.",
          sua: "xếp thẻ <script> đúng thứ tự cột Order trong ARCHITECTURE.md. Chỉ integrator sửa index.html."
        });
        break; // các dòng sau chỉ là hệ quả
      }
      const count = {};
      refs.forEach(function (r) { if (r.v !== null) count[r.v] = (count[r.v] || 0) + 1; });
      const main = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; })[0];
      refs.forEach(function (r) {
        if (r.v === main || (r.v === null && !/\.(js|css)$/.test(r.file))) return;
        report(HTML, r.line, r.url + " (các file khác: " + main + ")", {
          sai: r.v === null ? "thiếu ?v=, trình duyệt sẽ giữ bản cũ trong cache." : "?v= lệch nhau, trình duyệt sẽ trộn mã cũ và mới.",
          viSao: "một module mới gọi hàm chưa có trong bản cũ còn cache là app hỏng ở máy người dùng.",
          sua: "đặt cùng một giá trị cho mọi script và css/styles.css. Chỉ integrator sửa dòng này."
        });
      });
    }
  },

  L06: {
    name: "store-mutation",
    run: function (repo, report) {
      const f = "js/store.js";
      if (!repo.has(f)) return;
      const js = repo.js(f);
      const NEED = [
        ["snapshotState()", /(?<![\w$.])snapshot[A-Z]\w*\s*\(/, "không chụp lại trạng thái thì không có gì để trả về khi lưu thất bại."],
        ["restoreState()", /(?<![\w$.])restore(State|Settings)\w*\s*\(/, "đầy bộ nhớ thì màn hình hiện dữ liệu chưa hề được lưu."],
        ["bumpSyncRevision()", /(?<![\w$.])bumpSyncRevision\s*\(/, "đổi dữ liệu đồng bộ mà không tăng syncRevision, đèn dung lượng sẽ hiện số cũ."],
        ["notify()", /(?<![\w$.])notify\s*\(/, "app không vẽ lại và sync-core không biết để đẩy lên cloud."]
      ];
      // Hàm chốt dùng chung kiểu commitOrRollback(snap): nhận snapshot qua tham số và trả lại bằng chính nó.
      // Bản thân nó được miễn bước chụp, nhưng MỌI hàm gọi nó bị soi như thể gọi thẳng save().
      const committers = [];
      eachMatch(/(?<![\w$.])function\s+(\w+)\s*\(\s*(\w+)\s*\)\s*\{/g, js.bare, function (m) {
        const fn = js.chain(m.index + m[0].length)[0];
        if (!fn || fn.name !== m[1]) return;
        const body = js.bare.slice(fn.bodyStart, fn.end);
        const givesBack = new RegExp("(?<![\\w$.])restore(State|Settings)\\s*\\(\\s*" + m[2] + "\\s*\\)");
        if (/(?<![\w$.])save\s*\(\s*\)/.test(body) && givesBack.test(body)) committers.push(m[1]);
      });
      const CALL = new RegExp("(?<![\\w$.])(save\\s*\\(\\s*\\)" + committers.map(function (n) { return "|" + n + "\\s*\\("; }).join("") + ")", "g");
      const seen = new Set();
      eachMatch(CALL, js.bare, function (m) {
        if (/function\s+$/.test(js.bare.slice(Math.max(0, m.index - 12), m.index))) return; // chính định nghĩa save()
        const chain = js.chain(m.index);
        const fn = chain[0];
        // init() là lúc khởi động: chưa có trạng thái cũ để trả về và chưa có ai đăng ký nghe.
        if (!fn || fn.iife || fn.name === "init" || seen.has(fn.start)) return;
        seen.add(fn.start);
        // Callback truyền tại chỗ, hoặc hàm phụ được chính hàm ngoài gọi, thì tính cả hàm ngoài.
        // Closure trả ra ngoài (undo của undoPoint) chạy muộn nên phải tự đủ bước.
        let scope = fn;
        for (let i = 1; i < chain.length && !chain[i].iife; i++) {
          const outer = js.bare.slice(chain[i].bodyStart, scope.start) + js.bare.slice(scope.end + 1, chain[i].end);
          const called = scope.name && new RegExp("(?<![\\w$.])" + scope.name.replace(/\$/g, "\\$") + "\\s*\\(").test(outer);
          if (!scope.isArg && !called) break;
          scope = chain[i];
        }
        const body = js.bare.slice(scope.bodyStart, scope.end);
        const viaCommitter = m[1].indexOf("save") !== 0;
        NEED.forEach(function (n) {
          if (n[1].test(body)) return;
          if (n[0] === "snapshotState()" ? committers.indexOf(scope.name) !== -1 : viaCommitter) return; // hàm chốt lo các bước còn lại
          report(f, js.lineOf(fn.start), (fn.name || "(hàm vô danh)") + "() thiếu " + n[0], {
            sai: "hàm gọi save() nhưng thiếu " + n[0] + ".",
            viSao: n[2],
            sua: "theo mẫu addHabit(): snapshotState() → sửa → if (!save()) { restoreState(snap); return null; } → bumpSyncRevision() → markUserModified() → notify()."
          });
        });
      });
    }
  },

  L07: {
    name: "one-series-splitter",
    run: function (repo, report) {
      const msg = {
        sai: "tự chép tay phép tách một buổi hoặc cắt đôi chuỗi lặp.",
        viSao: "bản chép tay từng làm mất taskId, allDay, endDate và nhân thêm số buổi.",
        sua: "Cal.store.detachOccurrence(id, occDate, patch) hoặc Cal.store.splitSeries(id, occDate, patch)."
      };
      const DAY_BEFORE = /dayBefore|prev(ious)?Day|addDays\s*\([^;]*,\s*-\s*1\s*\)/i;
      repo.scripts.forEach(function (f) {
        if (f === "js/store.js") return;
        const js = repo.js(f);
        const creates = [];
        eachMatch(/(?<![\w$])createEvent\s*\(/g, js.bare, function (m) {
          creates.push(m.index);
          const po = m.index + m[0].length - 1;
          const args = js.bare.slice(po, js.match.get(po) || po);
          const t = /(?<![\w$])title\s*:\s*((?:master|series|parent|orig(?:inal)?)\w*)\s*\.\s*title(?![\w$])/.exec(args);
          if (t) report(f, js.lineOf(m.index), "createEvent({ title: " + t[1] + ".title, … })", msg);
        });
        eachMatch(/(?<![\w$])t\s*:\s*["']create["']/g, js.code, function (m) { creates.push(m.index); }); // kế hoạch ghi của ai.js
        // until = ngày trước buổi đang chọn, trên cùng một nhánh chạy với lệnh tạo sự kiện.
        // until lấy từ ô nhập của người dùng thì không phải phép cắt chuỗi.
        eachMatch(/(?<![\w$])until\s*(?::|=(?!=))\s*([^;,}\n]+(?:\([^;\n]*\))?)/g, js.bare, function (m) {
          let expr = m[1];
          const id = /^\s*([\w$]+)\s*$/.exec(expr);
          if (id) js.chain(m.index).forEach(function (fn) {
            const d = new RegExp("(?<![\\w$.])" + id[1].replace(/\$/g, "\\$") + "\\s*=(?!=)\\s*([^;]+)").exec(fn.iife ? "" : js.bare.slice(fn.bodyStart, fn.end));
            if (d) expr += " " + d[1];
          });
          if (!DAY_BEFORE.test(expr)) return;
          const mine = innerBlock(js, m.index);
          const same = creates.some(function (c) {
            const other = innerBlock(js, c);
            return (other.start <= mine.start && mine.end <= other.end && other.start >= 0 && sameFunc(js, m.index, c)) ||
              (mine.start <= other.start && other.end <= mine.end && mine.start >= 0);
          });
          if (!same) return;
          const line = js.lineOf(m.index);
          report(f, line, shorten(lineText(js.text, line), 100), msg);
        });
      });
    }
  },

  L08: {
    name: "dialog-focus",
    run: function (repo, report) {
      repo.scripts.forEach(function (f) {
        if (f === "js/dialog.js") return; // nơi định nghĩa trap()
        const js = repo.js(f);
        const m = /(?<!\[\s*)aria-modal|(?<![\w$])ariaModal\s*=(?!=)/.exec(js.code); // [aria-modal] là selector để đọc
        if (!m || /(?<![\w$])Cal\s*\??\.\s*dialog\s*\??\.\s*trap\s*\(/.test(js.bare)) return;
        report(f, js.lineOf(m.index), "aria-modal=\"true\" nhưng không giữ focus", {
          sai: "Tab sẽ đi vào giao diện đang ẩn phía sau hộp thoại.",
          viSao: "người dùng bàn phím và trình đọc màn hình bấm nhầm nút không nhìn thấy, đóng xong thì mất chỗ đang đứng.",
          sua: "const release = Cal.dialog.trap(box) khi mở, release() khi đóng."
        });
      });
    }
  },

  L09: {
    name: "blur-budget",
    run: function (repo, report) {
      const OK = [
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
      repo.styles.forEach(function (f) {
        const text = repo.text(f);
        const css = stripCss(text);
        const stack = [];
        let from = 0;
        for (let i = 0; i < css.length; i++) {
          const c = css[i];
          if (c !== "{" && c !== "}" && c !== ";") continue;
          const chunk = css.slice(from, i);
          if (c === "{") stack.push({ sel: chunk.trim().replace(/\s+/g, " "), done: false });
          else {
            const top = stack[stack.length - 1];
            const d = /^\s*(-webkit-)?backdrop-filter\s*:\s*([^]*)$/i.exec(chunk);
            if (top && d && !top.done && !/^none\b/i.test(d[2].trim())) {
              const bad = splitSelectors(top.sel).filter(function (s) { return OK.indexOf(lastCompound(s)) === -1; });
              if (bad.length) {
                top.done = true; // -webkit- và bản chuẩn trong cùng khối là một lỗi
                report(f, css.slice(0, from + chunk.search(/\S/)).split("\n").length, top.sel + " { backdrop-filter }", {
                  sai: "blur trên phần tử lặp lại hoặc phủ lên canvas động: " + bad.join(", ") + ".",
                  viSao: "mỗi khung của canvas bắt trình duyệt làm mờ lại vùng này; 180 item từng kéo Lịch trình từ 60 xuống 35 fps.",
                  sua: "bỏ backdrop-filter, dùng nền đục hơn qua biến var(--glass-…). Muốn thêm blur phải kèm số đo fps."
                });
              }
            }
            if (c === "}") stack.pop();
          }
          from = i + 1;
        }
      });
    }
  },

  L10: {
    name: "destructive-undo",
    run: function (repo, report) {
      repo.scripts.forEach(function (f) {
        if (f === "js/store.js") return;
        const js = repo.js(f);
        eachMatch(/(?<![\w$])Cal\s*\??\.\s*store\s*\??\.\s*(delete[A-Z]\w*|purgeBefore)\s*(?:\?\.\s*)?\(/g, js.bare, function (m) {
          const chain = js.chain(m.index);
          let k = 0;
          while (chain[k] && chain[k].isArg && /^(forEach|map|some|every|filter|reduce|batch)$/.test(chain[k].callee)) k++;
          const fn = chain[k];
          if (fn && !fn.iife) {
            if (fn.name === "onAction") return; // chính là nút Hoàn tác
            const body = js.bare.slice(fn.bodyStart, fn.end + 1);
            if (/(?<![\w$])actionLabel(?![\w$])/.test(body)) return;
            // Dọn bản ghi vừa tạo trong cùng hàm (rollback) không phải thao tác xóa của người dùng.
            const arg = /^\s*([\w$]+)\s*\.\s*id\s*\)/.exec(js.bare.slice(m.index + m[0].length));
            if (arg && new RegExp("(?<![\\w$.])" + arg[1].replace(/\$/g, "\\$") + "\\s*=\\s*Cal\\s*\\.\\s*store\\s*\\.\\s*(create|add)[A-Z]").test(body)) return;
          }
          report(f, js.lineOf(m.index), "Cal.store." + m[1] + "() không có Hoàn tác", {
            sai: "xóa dữ liệu mà không cho hoàn tác.",
            viSao: "bấm nhầm một lần là mất cả chuỗi thói quen hoặc danh mục, và máy khác cũng xóa theo khi đồng bộ.",
            sua: "const undo = Cal.store.undoPoint(); Cal.store." + m[1] + "(…); Cal.toast.show(msg, { actionLabel: \"Hoàn tác\", onAction: undo })."
          });
        });
      });
    }
  },

  L11: {
    name: "postmessage-origin",
    run: function (repo, report) {
      repo.scripts.forEach(function (f) {
        const js = repo.js(f);
        eachMatch(/(?<![\w$])postMessage\s*\(/g, js.bare, function (m) {
          callArgs(js, m.index + m[0].length - 1).slice(1).forEach(function (a) {
            if (!/^(["'`])\*\1$/.test(a.text) && !/targetOrigin["']?\s*:\s*(["'`])\*\1/.test(a.text)) return;
            report(f, js.lineOf(a.index), "postMessage(…, \"*\")", {
              sai: "gửi tin cho cửa sổ khác mà không giới hạn nơi nhận.",
              viSao: "iframe bị chuyển sang trang khác thì trang đó vẫn nhận được lệnh và dữ liệu.",
              sua: "truyền \"https://www.youtube-nocookie.com\" làm targetOrigin, như lệnh gửi trong sendYouTubeCommand()."
            });
          });
        });
      });
    }
  },

  L12: {
    name: "global-listener",
    run: function (repo, report) {
      repo.scripts.forEach(function (f) {
        const js = repo.js(f);
        const removed = new Set();
        const added = [];
        eachMatch(/(?<![\w$.])(?:window\s*\.\s*)?(document|window|globalThis)\s*\??\.\s*(add|remove)EventListener\s*\(/g, js.bare, function (m) {
          const args = callArgs(js, m.index + m[0].length - 1);
          if (args.length < 2) return;
          const named = /^(?:async\s+)?function\s*\*?\s*([\w$]+)/.exec(args[1].text);
          const it = {
            target: m[1], type: args[0].text.replace(/^["'`]|["'`]$/g, ""), index: m.index, opts: args[2] ? args[2].text : "",
            handler: named ? named[1] : (/^[\w$.]+$/.test(args[1].text) ? args[1].text : null)
          };
          if (m[2] === "add") added.push(it);
          else if (it.handler) removed.add(it.target + "|" + it.type + "|" + it.handler);
        });
        added.forEach(function (it) {
          if (it.type === "DOMContentLoaded") return; // chỉ phát một lần
          if (/(?<![\w$])(once\s*:\s*true|signal\s*(:|,|\}))/.test(it.opts)) return;
          if (it.handler && removed.has(it.target + "|" + it.type + "|" + it.handler)) return;
          const fn = js.chain(it.index).filter(function (x) { return x.name && !x.iife; })[0];
          const where = fn ? "trong " + fn.name + "()" : "ở cấp module";
          report(f, js.lineOf(it.index), it.target + ".addEventListener(\"" + it.type + "\") " + where, {
            sai: "listener toàn cục không có lệnh gỡ tương ứng.",
            viSao: "hàm chạy nhiều lần thì mỗi lần thêm một listener không bao giờ gỡ, một phím bấm sẽ chạy nhiều lượt.",
            sua: "gắn một lần trong init() (như Cal.cmdk.init()) rồi xin integrator thêm vào danh sách singleton, hoặc removeEventListener khi đóng."
          });
        });
      });
    }
  }
};

function reportNoTable(report) {
  report("ARCHITECTURE.md", 1, "không đọc được bảng module", {
    sai: "không tìm thấy bảng có cột File và Allowed Dependencies.",
    viSao: "L04 và L05 lấy bảng này làm nguồn duy nhất, mất bảng là mất kiểm tra.",
    sua: "khôi phục dòng tiêu đề | Order | File | Global | Allowed Dependencies | Responsibility |. Chỉ integrator sửa."
  });
}

function innerBlock(js, idx) {
  let best = { start: -1, end: js.bare.length };
  js.blocks.forEach(function (b) { if (b.start <= idx && idx <= b.end && b.start > best.start) best = b; });
  return best;
}
function sameFunc(js, a, b) {
  const x = js.chain(a)[0], y = js.chain(b)[0];
  return !!x && x === y && !x.iife;
}

/* ---------- CSS ---------- */

function stripCss(src) {
  return src.replace(/\/\*[^]*?(\*\/|$)|"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|url\(\s*[^"')\s][^)]*\)/g, function (s) {
    return s.replace(/[^\n]/g, " ");
  });
}
function splitSelectors(sel) {
  const out = [];
  let d = 0, cur = "";
  for (const c of sel) {
    if (c === "(" || c === "[") d++;
    if (c === ")" || c === "]") d--;
    if (c === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += c;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}
// "[data-theme] .modal-box:hover" → ".modal-box"; giữ ::before vì đó là lớp khác
function lastCompound(sel) {
  const s = sel.replace(/\[[^\]]*\]/g, "").replace(/(?<!:):[\w-]+(\([^)]*\))?/g, "").trim();
  return s.split(/[\s>+~]+/).pop() || s;
}

/* ---------- Chạy rule & allowlist ---------- */

function runRules(repo, ids) {
  const out = [];
  function push(rule, name, file, line, excerpt, msg, token) {
    out.push({ rule: rule, name: name, file: normalizePath(file), line: line, excerpt: excerpt, sai: msg.sai, viSao: msg.viSao, sua: msg.sua, _token: token || null, _text: lineText(repo.text(normalizePath(file)), line) });
  }
  repo.scripts.forEach(function (f) {
    const js = repo.js(f);
    if (js.broken !== -1) push("PARSE", "unbalanced", f, js.lineOf(js.broken), "ngoặc không cân bằng", {
      sai: "không ghép được cặp ngoặc trong file.", viSao: "các rule đếm ngoặc sẽ bỏ sót lỗi ở file này.",
      sua: "chạy node --check " + f + "; nếu cú pháp đúng thì sửa stripJs() trong tests/lint.js."
    });
  });
  ids.forEach(function (id) {
    RULES[id].run(repo, function (file, line, excerpt, msg, token) { push(id, RULES[id].name, file, line, excerpt, msg, token); });
  });
  return out;
}

function covers(entry, v) {
  return entry.rule === v.rule && normalizePath(entry.file) === v.file &&
    (v._text.indexOf(entry.match) !== -1 || v.excerpt.indexOf(entry.match) !== -1) &&
    (!v._token || new RegExp(v._token.replace(/[.$]/g, "\\$&") + "(?![\\w$])").test(entry.match));
}

// Trả { violations, used }: lỗi còn lại sau ngoại lệ + lỗi của chính allowlist.
function applyAllow(found, allowText, ids) {
  let entries;
  const text = normalizeText(allowText);
  function bad(e, excerpt, sai, sua, stale) {
    const at = e && typeof e.match === "string" ? text.indexOf(JSON.stringify(e.match)) : -1;
    return {
      rule: "ALLOW", name: stale ? "allowlist-stale" : "allowlist", file: ALLOW_FILE, line: at === -1 ? 1 : text.slice(0, at).split("\n").length, excerpt: excerpt, sai: sai,
      viSao: "danh sách ngoại lệ chỉ được ngắn dần; mục thừa hoặc mơ hồ sẽ che lỗi mới.", sua: sua
    };
  }
  try { entries = JSON.parse(text); } catch (err) { entries = null; }
  if (!Array.isArray(entries)) return { used: 0, violations: found.concat([bad(null, "JSON hỏng", "file phải là một mảng JSON.", "sửa cú pháp JSON trong " + ALLOW_FILE + ".")]) };
  const problems = [];
  const active = [];
  entries.forEach(function (e, i) {
    const label = e && typeof e === "object" ? [e.rule, e.file, e.match].join("  ") : "mục số " + (i + 1);
    const missing = ["rule", "file", "match", "reason", "removeBy"].filter(function (k) { return !e || typeof e[k] !== "string" || !e[k].trim(); });
    if (missing.length) { problems.push(bad(e, label, "mục thiếu trường: " + missing.join(", ") + ".", "điền đủ rule, file, match, reason, removeBy.")); return; }
    if (!RULES[e.rule]) { problems.push(bad(e, label, "rule " + e.rule + " không tồn tại.", "dùng một ID từ L01 đến L12.")); return; }
    if (e.removeBy === "never") {
      if (e.reason.trim().length < 20) problems.push(bad(e, label, "removeBy \"never\" cần lý do cụ thể.", "ghi rõ vì sao đây là ngoại lệ đúng mãi mãi, hoặc đổi sang ID task sẽ sửa."));
    } else if (!Object.prototype.hasOwnProperty.call(TASK_FILES, e.removeBy)) {
      problems.push(bad(e, label, "removeBy \"" + e.removeBy + "\" không phải ID task.", "dùng ID trong kế hoạch wave (1A–1G, 2A–2H, 3A–3E) hoặc \"never\" kèm lý do."));
    } else if (TASK_FILES[e.removeBy].indexOf(normalizePath(e.file)) === -1) {
      problems.push(bad(e, label, "task " + e.removeBy + " không sửa " + normalizePath(e.file) + ".", "chọn task có file này: " + (Object.keys(TASK_FILES).filter(function (t) { return TASK_FILES[t].indexOf(normalizePath(e.file)) !== -1; }).join(", ") || "không có, phải sửa mã") + "."));
    }
    if (ids.indexOf(e.rule) !== -1) active.push({ entry: e, label: label, hits: 0 });
  });
  const left = found.filter(function (v) {
    let ok = false;
    active.forEach(function (a) { if (covers(a.entry, v)) { a.hits++; ok = true; } });
    return !ok;
  });
  active.forEach(function (a) {
    if (!a.hits) problems.push(bad(a.entry, a.label, "mục không còn khớp dòng vi phạm nào.", "xóa mục này khỏi " + ALLOW_FILE + " (lỗi đã được sửa hoặc dòng đã đổi).", true));
  });
  return { used: active.length, violations: left.concat(problems) };
}

function lintRepo(opts) {
  opts = opts || {};
  const root = opts.root || ROOT;
  const ids = opts.rules || Object.keys(RULES);
  const repo = makeRepo(opts.files || readTree(root));
  let allow = opts.allowText;
  if (allow === undefined) {
    const p = path.join(root, ALLOW_FILE);
    allow = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "[]";
  }
  const res = applyAllow(runRules(repo, ids), allow, ids);
  return { violations: res.violations.map(publicFields), allowed: res.used, files: repo.scripts.length + repo.styles.length };
}

function publicFields(v) {
  return { rule: v.rule, name: v.name, file: v.file, line: v.line, excerpt: v.excerpt, sai: v.sai, viSao: v.viSao, sua: v.sua };
}

/* ---------- Tự kiểm tra bằng fixture ---------- */

// Fixture đơn: dòng đầu có "lint-path: js/x.js" (đường dẫn giả lập). Fixture thư mục: một repo thu nhỏ.
// Mẫu .bad ghi "lint-expect: N" = số lỗi phải bắt. Mỗi mẫu chạy cả với LF lẫn CRLF.
function selfTest() {
  const failures = [];
  let total = 0;
  const names = fs.existsSync(FIXTURE_DIR) ? fs.readdirSync(FIXTURE_DIR) : [];
  Object.keys(RULES).forEach(function (id) {
    ["bad", "ok"].forEach(function (kind) {
      total++;
      const label = id + "." + kind;
      const entry = names.filter(function (n) { return n === label || n.startsWith(label + "."); })[0];
      function fail(why) {
        failures.push({
          rule: "SELFTEST", name: RULES[id].name, file: "tests/lint-fixtures/" + (entry || label), line: 1, excerpt: why, sai: "rule " + id + " không chạy đúng trên mẫu của nó.",
          viSao: "rule hỏng âm thầm thì lint xanh không còn nghĩa gì.", sua: "sửa RULES." + id + " trong tests/lint.js hoặc bổ sung mẫu còn thiếu."
        });
      }
      if (!entry) { fail("thiếu mẫu " + label); return; }
      const full = path.join(FIXTURE_DIR, entry);
      let files;
      if (fs.statSync(full).isDirectory()) files = readTree(full);
      else {
        const text = fs.readFileSync(full, "utf8");
        const p = /lint-path:\s*([^\s*]+)/.exec(text);
        if (!p) { fail("mẫu thiếu dòng lint-path"); return; }
        files = {}; files[p[1]] = text;
      }
      const all = Object.keys(files).map(function (k) { return files[k]; }).join("\n");
      const ex = /lint-expect:\s*(\d+)/.exec(all);
      const want = kind === "ok" ? 0 : (ex ? Number(ex[1]) : 0);
      if (kind === "bad" && !want) { fail("mẫu bad thiếu lint-expect"); return; }
      ["\n", "\r\n"].some(function (eol) {
        const conv = {};
        Object.keys(files).forEach(function (k) { conv[k] = normalizeText(files[k]).replace(/\n/g, eol); });
        const got = runRules(makeRepo(conv), [id]);
        const incomplete = got.some(function (v) { return !v.line || !v.excerpt || !v.sai || !v.viSao || !v.sua; });
        if (got.length === want && !incomplete) return false;
        fail("cần " + want + " lỗi, bắt " + got.length + (eol === "\n" ? " (LF)" : " (CRLF)") + (incomplete ? ", thông báo thiếu dòng" : "") +
          (got.length ? ": " + got.map(function (v) { return v.rule + ":" + v.line; }).join(", ") : ""));
        return true;
      });
    });
  });
  return { total: total, passed: total - failures.length, failures: failures };
}

/* ---------- Dòng lệnh ---------- */

function format(v) {
  return "[" + v.rule + "] " + v.file + ":" + v.line + "  " + v.excerpt + "\n  SAI: " + v.sai + "\n  VÌ SAO: " + v.viSao + "\n  SỬA: " + v.sua;
}

function main(argv) {
  const t0 = process.hrtime.bigint();
  let json = false, onlySelf = false, ids = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--self-test") onlySelf = true;
    else if (a === "--rule" || a.startsWith("--rule=")) {
      ids = (a === "--rule" ? argv[++i] || "" : a.slice(7)).toUpperCase().split(",").filter(Boolean);
      const wrong = ids.filter(function (x) { return !RULES[x]; });
      if (!ids.length || wrong.length) { console.error("Rule không hợp lệ: " + (wrong.join(", ") || "(trống)") + ". Dùng L01 đến L12."); return 1; }
    } else { console.error("Không hiểu tham số " + a + ". Dùng: node tests/lint.js [--json] [--rule L04] [--self-test]"); return 1; }
  }
  const self = selfTest();
  const res = onlySelf ? { violations: [], allowed: 0, files: 0 } : lintRepo({ rules: ids || undefined });
  const all = res.violations.concat(self.failures);
  if (json) console.log(JSON.stringify(all, null, 2));
  else {
    all.forEach(function (v) { console.log(format(v) + "\n"); });
    const ms = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
    console.log((all.length ? "Lint: " + all.length + " lỗi" : "Lint sạch") +
      (onlySelf ? "" : " · " + (ids ? ids.join(",") : "12 rule") + " · " + res.files + " file · " + res.allowed + " ngoại lệ") +
      " · tự kiểm tra " + self.passed + "/" + self.total + " · " + ms + " ms");
  }
  return all.length ? 1 : 0;
}

module.exports = {
  RULES: RULES, TASK_FILES: TASK_FILES, normalizePath: normalizePath, stripJs: stripJs, parseModuleTable: parseModuleTable,
  lintRepo: lintRepo, selfTest: selfTest, format: format, main: main
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
