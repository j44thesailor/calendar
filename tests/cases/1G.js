// 1G: CSP trong index.html và firestore.rules (kiểm chữ; hành vi thật của rules phải thử ở emulator hoặc Rules Playground).
const fs = require("fs");
const path = require("path");
const read = function (f) { return fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8"); };

module.exports = function (t) {
  const { test, assert, assertEqual } = t;

  function csp() {
    const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(read("index.html"));
    assert(m, "index.html có thẻ meta CSP");
    const out = {};
    m[1].split(";").forEach(function (d) { const p = d.trim().split(/\s+/); if (p[0]) out[p[0]] = p.slice(1); });
    return out;
  }

  test("1G: CSP chặn script lạ và đứng trước mọi tài nguyên", function () {
    const html = read("index.html");
    const p = csp();
    assertEqual(p["script-src"].join(" "), "'self' https://www.gstatic.com https://apis.google.com", "script-src");
    ["'unsafe-inline'", "'unsafe-eval'", "*", "https:", "data:"].forEach(function (x) { assert(p["script-src"].indexOf(x) === -1, "script-src không có " + x); });
    assertEqual(p["object-src"].join(), "'none'", "object-src");
    assertEqual(p["base-uri"].join(), "'self'", "base-uri");
    const at = html.indexOf("Content-Security-Policy\"");
    ["<link", "<script", "<style"].forEach(function (tag) { assert(html.indexOf(tag) === -1 || html.indexOf(tag) > at, "CSP đứng trước " + tag); });
  });

  test("1G: CSP vẫn cho những gì app cần", function () {
    const p = csp();
    const has = function (dir, list) { list.forEach(function (x) { assert(p[dir].indexOf(x) !== -1, dir + " có " + x); }); };
    has("connect-src", ["https:", "http://localhost:*", "http://127.0.0.1:*"]);   // AI Base URL tùy chỉnh, Firestore
    has("style-src", ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"]);
    has("font-src", ["https://fonts.gstatic.com"]);
    has("img-src", ["'self'", "data:", "blob:", "https:"]);                      // nền tùy chỉnh, ảnh đại diện
    has("media-src", ["'self'", "blob:", "data:"]);
    has("frame-src", ["https://www.youtube-nocookie.com", "https://*.firebaseapp.com"]);
    // Popup đăng nhập của Firebase Auth nạp apis.google.com/js/api.js; thiếu host này thì lỗi auth/internal-error.
    has("script-src", ["https://apis.google.com", "https://www.gstatic.com"]);
    assert(read("js/sync.js").indexOf("https://www.gstatic.com/firebasejs/") !== -1, "sync.js nạp Firebase từ gstatic");
  });

  test("1G: index.html không có script hay trình xử lý sự kiện nội tuyến", function () {
    const html = read("index.html");
    (html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) || []).forEach(function (s) {
      assert(/^<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>$/.test(s), "script phải có src và rỗng: " + s.slice(0, 80));
    });
    assert(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), "không có onclick=… nội tuyến");
    assert(!/(?:href|src)="javascript:/i.test(html), "không có javascript: URL");
  });

  test("1G: rules cấm hạ schemaVersion khi cập nhật, tạo mới vẫn kiểm đủ", function () {
    const rules = read("firestore.rules");
    assert(/allow create: if validState\(\);/.test(rules), "create dùng validState");
    const upd = /allow update: if validState\(\)([\s\S]*?);/.exec(rules);
    assert(upd, "update dùng validState");
    assert(upd[1].indexOf("request.resource.data.schemaVersion >= resource.data.schemaVersion") !== -1, "không hạ schemaVersion");
    assert(!/allow [^:;]*write[^:;]*: if (?!false)/.test(rules), "không có allow write bao trùm update");
    const fn = /function validState\(\) \{([\s\S]*?)\n      \}/.exec(rules)[1];
    ["request.auth.uid == userId", "hasOnly(['events', 'settings', 'schemaVersion', 'updatedAt'])", "events is list", "updatedAt == request.time"]
      .forEach(function (x) { assert(fn.indexOf(x) !== -1, "validState kiểm " + x); });
    assertEqual((rules.match(/\{/g) || []).length, (rules.match(/\}/g) || []).length, "ngoặc cân");
  });
};
