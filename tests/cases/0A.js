/* Test cho tests/lint.js (task 0A). */
"use strict";
const fs = require("fs");
const path = require("path");
const lint = require("../lint.js");

const ROOT = path.resolve(__dirname, "..", "..");
const REASON = "Ngoại lệ dùng riêng cho test của lint";

module.exports = function (t) {
  const BAD = { "js/habits.js": "localStorage.clear();\n" };
  function run(files, allow, rules) {
    return lint.lintRepo({ files: files, allowText: JSON.stringify(allow || []), rules: rules || ["L01"] }).violations;
  }

  t.test("0A lint: 24 fixture đạt với cả LF và CRLF", function () {
    const r = lint.selfTest();
    t.assertEqual(r.failures.map(lint.format).join("\n"), "");
    t.assertEqual(r.total, 24);
    t.assertEqual(r.passed, 24);
  });

  t.test("0A lint: đường dẫn Windows được chuẩn hóa ở mã, allowlist và bảng module", function () {
    t.assertEqual(lint.normalizePath("js\\foo.js"), "js/foo.js");
    t.assertEqual(lint.normalizePath(".\\js\\\\sub\\foo.js"), "js/sub/foo.js");
    const found = run({ "js\\habits.js": "localStorage.clear();\r\n" });
    t.assertEqual(found.length, 1);
    t.assertEqual(found[0].file, "js/habits.js");
    const allow = [{ rule: "L01", file: "js\\habits.js", match: "localStorage.clear", reason: REASON, removeBy: "2D" }];
    t.assertEqual(run(BAD, allow).length, 0);
    const rows = lint.parseModuleTable("| Order | File | Global | Allowed Dependencies |\r\n| 1 | `js\\a.js` | `Cal.a` | `Cal.b` (optional) |\r\n");
    t.assertEqual(rows.length, 1);
    t.assertEqual(rows[0].file, "js/a.js");
    t.assertEqual(rows[0].deps.join(), "b");
  });

  t.test("0A lint: mục allow cũ không khớp dòng nào thì tự báo lỗi", function () {
    const allow = [
      { rule: "L01", file: "js/habits.js", match: "localStorage.clear", reason: REASON, removeBy: "2D" },
      { rule: "L01", file: "js/habits.js", match: "localStorage.removeItem", reason: REASON, removeBy: "2D" }
    ];
    const v = run(BAD, allow);
    t.assertEqual(v.length, 1);
    t.assertEqual(v[0].rule, "ALLOW");
    t.assertEqual(v[0].name, "allowlist-stale");
    t.assert(v[0].excerpt.indexOf("removeItem") !== -1, "phải nêu đúng mục thừa");
    t.assertEqual(run(BAD, allow.slice(0, 1).concat({ rule: "L02", file: "js/habits.js", match: "Date.parse", reason: REASON, removeBy: "2D" })).length, 0, "chạy riêng L01 không xét mục của L02");
  });

  t.test("0A lint: removeBy phải là task có sửa file đó, never phải có lý do", function () {
    function withBy(by, reason) { return run(BAD, [{ rule: "L01", file: "js/habits.js", match: "localStorage", reason: reason || REASON, removeBy: by }]); }
    t.assertEqual(withBy("3A").length, 0);
    t.assertEqual(withBy("never").length, 0);
    t.assertEqual(withBy("9Z").length, 1);
    t.assertEqual(withBy("1A").length, 1);
    t.assertEqual(withBy("never", "tạm").length, 1);
    t.assertEqual(run(BAD, [{ rule: "L01", file: "js/habits.js", match: "localStorage", removeBy: "3A" }]).filter(function (v) { return v.rule === "ALLOW"; }).length, 1);
  });

  t.test("0A lint: allow của một phụ thuộc không che phụ thuộc khác cùng dòng", function () {
    const files = {
      "ARCHITECTURE.md": "| File | Global | Allowed Dependencies |\n| `js/cmdk.js` | `Cal.cmdk` | None |\n",
      "js/cmdk.js": "if (Cal.focus.isOpen() || Cal.modal.isOpen()) close();\n"
    };
    const v = run(files, [{ rule: "L04", file: "js/cmdk.js", match: "Cal.focus", reason: REASON, removeBy: "2F" }], ["L04"]);
    t.assertEqual(v.length, 1);
    t.assertEqual(v[0].excerpt, "Cal.modal");
  });

  t.test("0A lint: thông báo đủ 4 dòng và dòng SỬA gọi hàm có thật", function () {
    const src = fs.readdirSync(path.join(ROOT, "js")).map(function (f) { return fs.readFileSync(path.join(ROOT, "js", f), "utf8"); }).join("\n");
    const contract = ["detachOccurrence", "splitSeries", "undoPoint", "trap"]; // hàm nối của 0C
    const text = lint.format(run(BAD)[0]).split("\n");
    t.assertEqual(text.length, 4);
    t.assert(/^\[L01\] js\/habits\.js:1  localStorage/.test(text[0]), text[0]);
    t.assert(/^ {2}SAI: ./.test(text[1]) && /^ {2}VÌ SAO: ./.test(text[2]) && /^ {2}SỬA: ./.test(text[3]), text.join("\n"));
    const own = fs.readFileSync(path.join(ROOT, "tests", "lint.js"), "utf8");
    (own.match(/sua: .*/g) || []).join("\n").replace(/Cal\.\w+\.(\w+)/g, function (all, fn) {
      t.assert(contract.indexOf(fn) !== -1 || new RegExp("\\b" + fn + "\\b").test(src), "không có hàm " + all);
      return all;
    });
  });

  // Mục allow đã hết hạn do integrator gỡ khi gộp, nên ở đây chỉ xét lỗi thật; node tests/lint.js vẫn báo cả hai.
  t.test("0A lint: mã hiện tại sạch", function () {
    const v = lint.lintRepo({ root: ROOT }).violations.filter(function (x) { return x.name !== "allowlist-stale"; });
    t.assertEqual(v.map(lint.format).join("\n"), "");
  });
};
