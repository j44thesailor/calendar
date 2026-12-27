// P1-11: dùng được mọi popover và hộp thoại chỉ bằng bàn phím; Tab không rò xuống lịch đang ẩn.
const fs = require("fs");
const path = require("path");
const { runModule } = require("../helpers.js");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const CSS = fs.readFileSync(path.join(__dirname, "..", "..", "css", "styles.css"), "utf8").replace(/\r\n?/g, "\n");
  function eq(actual, expected, msg) { assertEqual(JSON.stringify(actual), JSON.stringify(expected), msg); }

  // DOM giả của helpers.js không nổi bọt sự kiện, không tự chuyển focus khi Tab, không bấm nút khi Enter.
  // Ở đây dựng đủ những hành vi mặc định đó để test đi đúng đường người dùng bàn phím đi.
  function keyboardEnv() {
    const env = fresh(EMPTY);
    const doc = env.document;
    const errors = doc._listenerErrors;
    const onDoc = { capture: {}, bubble: {} };
    const bucket = function (type, capture) { const b = onDoc[capture ? "capture" : "bubble"]; return (b[type] = b[type] || []); };
    doc.addEventListener = function (type, fn, capture) { bucket(type, capture).push(fn); };
    doc.removeEventListener = function (type, fn, capture) { const l = bucket(type, capture); const i = l.indexOf(fn); if (i !== -1) l.splice(i, 1); };

    // Như trình duyệt: phần tử đang focus bị gỡ khỏi trang thì activeElement là body.
    let active = doc.body;
    Object.defineProperty(doc, "activeElement", { configurable: true, get: function () { return active && active.isConnected ? active : doc.body; }, set: function (v) { active = v; } });

    function hidden(el) {
      for (let n = el; n; n = n.parentNode) {
        if (n.classList && n.classList.contains("hidden")) return true;
        if (n.style && (n.style.display === "none" || n.style.visibility === "hidden")) return true;
      }
      return false;
    }
    function run(list, node, ev) { list.slice().forEach(function (fn) { try { fn.call(node, ev); } catch (e) { errors.push(e); } }); }
    const create = doc.createElement;
    doc.createElement = function (tag) {
      const el = create.call(doc, tag);
      Object.defineProperty(el, "offsetParent", { configurable: true, get: function () { return this.isConnected && !hidden(this) ? doc.body : null; }, set: function () {} });
      el.scrollIntoView = function () {};
      el.select = function () { this._selected = true; };
      el.insertBefore = function (node, ref) {
        const at = ref ? this.children.indexOf(ref) : -1;
        node.parentNode = this;
        if (at === -1) this.children.push(node); else this.children.splice(at, 0, node);
        return node;
      };
      el.focus = function () {
        if (this.disabled || !this.isConnected || hidden(this)) return;
        doc.activeElement = this;
        run(bucket("focusin", true), doc, { type: "focusin", target: this });
      };
      return el;
    };

    function fire(target, type, init) {
      const ev = Object.assign({ type: type, target: target, defaultPrevented: false, stopped: false, preventDefault: function () { this.defaultPrevented = true; }, stopPropagation: function () { this.stopped = true; } }, init);
      run(bucket(type, true), doc, ev);
      for (let n = target; n && !ev.stopped; n = n.parentNode) {
        run(n._listeners[type] || [], n, ev);
        if (typeof n["on" + type] === "function") run([n["on" + type]], n, ev);
      }
      if (!ev.stopped) run(bucket(type, false), doc, ev);
      return ev;
    }
    function tabStops() {
      const out = [];
      (function walk(node) {
        (node.children || []).forEach(function (el) {
          if (!el || !el.tagName) return;
          const ti = el.getAttribute("tabindex");
          const natural = ["BUTTON", "INPUT", "TEXTAREA", "SELECT"].indexOf(el.tagName) !== -1;
          if ((natural || ti !== undefined) && ti !== "-1" && !el.disabled && el.type !== "hidden" && !hidden(el)) out.push(el);
          walk(el);
        });
      })(doc.body);
      return out;
    }
    function click(el) {
      const ev = fire(el, "click");
      if (!ev.defaultPrevented && el.tagName === "BUTTON" && el.type === "submit" && el.isConnected) fire(el.closest("form"), "submit");
    }
    function press(key, init) {
      const el = doc.activeElement;
      const ev = fire(el, "keydown", Object.assign({ key: key }, init));
      if (ev.defaultPrevented) return ev;
      if (key === "Tab") {
        const stops = tabStops();
        const at = stops.indexOf(el);
        const back = init && init.shiftKey;
        const next = at === -1 ? stops[back ? stops.length - 1 : 0] : stops[at + (back ? -1 : 1)];
        if (next) next.focus(); else doc.activeElement = doc.body; // rơi ra thanh địa chỉ
      } else if ((key === "Enter" || key === " ") && el.tagName === "BUTTON") click(el);
      else if (key.length === 1 && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
        el.value = (el._selected ? "" : el.value) + key;
        el._selected = false;
        fire(el, "input");
      }
      return ev;
    }

    // Trang tối thiểu: thanh tiêu đề + lịch ở dưới, chỗ mà Tab từng rò xuống.
    function button(parent, id) { const b = doc.createElement("button"); b.type = "button"; b.id = id; parent.appendChild(b); return b; }
    const header = doc.createElement("div"); header.id = "app-header"; doc.body.appendChild(header);
    const opener = button(header, "btn-open");
    const calendar = doc.createElement("div"); calendar.id = "app-body"; doc.body.appendChild(calendar);
    for (let i = 0; i < 5; i++) button(calendar, "cell-" + i);
    const modalRoot = doc.createElement("div"); modalRoot.id = "modal-root"; modalRoot.classList.add("hidden"); doc.body.appendChild(modalRoot);

    // Nạp lại để listener cấp module gắn vào document vừa dựng.
    runModule(env.sandbox, "dialog.js");
    runModule(env.sandbox, "pickers.js");

    return Object.assign(env, {
      opener: opener, header: header, calendar: calendar, modalRoot: modalRoot,
      fire: fire, press: press, click: click, tabStops: tabStops,
      active: function () { return doc.activeElement; },
      type: function (text) { text.split("").forEach(function (c) { press(c); }); },
      modalOpen: function () { return !modalRoot.classList.contains("hidden"); },
      popover: function () { return doc.body.querySelector(".picker-popover"); },
      ok: function () { assertEqual(errors.map(function (e) { return e && e.stack; }).join("\n"), "", "không có lỗi trong listener"); }
    });
  }

  // Bộ chọn đứng trong một hộp thoại đã bẫy focus (cách modal.js dùng).
  function inDialog(env, picker) {
    const { document } = env;
    env.opener.focus();
    env.escapes = 0;
    env.changes = 0;
    env.inputs = 0;
    const box = document.createElement("div");
    env.modalRoot.classList.remove("hidden");
    env.modalRoot.appendChild(box);
    env.modalRoot.onkeydown = function (e) { if (e.key === "Escape") env.escapes++; };
    const first = document.createElement("input"); first.type = "text"; box.appendChild(first);
    box.appendChild(picker.element);
    const last = document.createElement("button"); box.appendChild(last);
    picker.addEventListener("change", function () { env.changes++; });
    picker.addEventListener("input", function () { env.inputs++; });
    env.releaseModal = env.Cal.dialog.trap(box);
    env.box = box;
    env.first = first;
    picker.trigger.focus();
    return picker;
  }
  const CATS = [{ value: "work", label: "Công việc", color: "#111111" }, { value: "study", label: "Học tập" }, { value: "home", label: "Đời sống" }, { value: "health", label: "Hồi phục" }];
  const KINDS = {
    "ngày": function (env, value) { return inDialog(env, env.Cal.pickers.createDatePicker({ value: value || "2026-02-27" })); },
    "giờ": function (env, value) { return inDialog(env, env.Cal.pickers.createTimePicker({ value: value || "09:00" })); },
    "lựa chọn": function (env, value) { return inDialog(env, env.Cal.pickers.createSelect({ options: CATS, value: value || "study" })); }
  };
  function tab60(env, box, msg) {
    [false, true].forEach(function (back) {
      const seen = new Set();
      for (let i = 0; i < 60; i++) {
        env.press("Tab", { shiftKey: back });
        assert(box.contains(env.active()), msg + ": Tab lần " + (i + 1) + (back ? " (lùi)" : "") + " rơi ra " + env.active().tagName + "#" + env.active().id);
        seen.add(env.active());
      }
      assert(seen.size >= 1, msg);
    });
  }
  function shownDay(env) { const a = env.active(); return a.getAttribute("aria-label"); }

  // ==================== Popover: focus vào, Tab, Esc ====================

  Object.keys(KINDS).forEach(function (kind) {
    test("1F: ô chọn " + kind + ": Enter mở và focus vào trong, Tab 60 lần không ra, Esc về nút mở và không đóng modal", function () {
      const env = keyboardEnv();
      const p = KINDS[kind](env);
      env.press("Enter");
      const pop = env.popover();
      assert(pop, "popover mở");
      assert(pop.contains(env.active()), "focus đã vào popover");
      assertEqual(p.trigger.getAttribute("aria-expanded"), "true", "aria-expanded khi mở");
      tab60(env, pop, kind);
      env.press("Escape");
      assertEqual(env.popover(), null, "Esc đóng popover");
      assert(env.active() === p.trigger, "focus về nút mở");
      assertEqual(p.trigger.getAttribute("aria-expanded"), "false", "aria-expanded khi đóng");
      eq([env.escapes, env.modalOpen(), env.changes, env.inputs], [0, true, 0, 0], "modal không nhận Esc, không phát change");
      env.press("Escape");
      assertEqual(env.escapes, 1, "Esc lần nữa mới tới modal");
      env.releaseModal();
      assert(env.active() === env.opener, "modal đóng thì focus về nơi mở modal");
      assertEqual(env.Cal.dialog.isOpen(), false, "không còn bẫy sót");
      env.ok();
    });

    test("1F: ô chọn " + kind + ": modal đóng khi popover còn mở thì popover được dọn, focus về nơi mở modal", function () {
      const env = keyboardEnv();
      const watchers = [];
      env.window.MutationObserver = function (cb) { this.observe = function () { watchers.push(cb); }; this.disconnect = function () { watchers.splice(watchers.indexOf(cb), 1); }; };
      KINDS[kind](env);
      env.press("Enter");
      assert(env.popover(), "đang mở");
      env.modalRoot.classList.add("hidden");
      env.modalRoot.innerHTML = "";
      env.releaseModal();
      watchers.slice().forEach(function (cb) { cb(); });
      eq([env.popover(), watchers.length, env.Cal.dialog.isOpen()], [null, 0, false], "popover, observer và bẫy đều đã dọn");
      assert(env.active() === env.opener, "focus về nơi mở modal");
      env.ok();
    });

    test("1F: ô chọn " + kind + ": bấm ra ngoài thì đóng; bấm vào ô nhập khác thì ô đó nhận focus", function () {
      const env = keyboardEnv();
      const p = KINDS[kind](env);
      env.click(p.trigger);
      assert(env.popover().contains(env.active()), "mở bằng chuột cũng đưa focus vào");
      env.click(env.box);
      assertEqual(env.popover(), null, "đã đóng");
      assert(env.active() === p.trigger, "focus về nút mở");
      env.click(p.trigger);
      env.first.focus(); // mousedown: bẫy kéo focus lại popover
      env.click(env.first);
      assertEqual(env.popover(), null, "đã đóng lần hai");
      assert(env.active() === env.first, "ô vừa bấm nhận focus");
      env.click(p.trigger);
      env.click(p.trigger);
      assertEqual(env.popover(), null, "bấm lại nút mở thì đóng");
      env.ok();
    });

    test("1F: ô chọn " + kind + ": giữ phím Enter không mở rồi đóng liên tục; gán .value không phát change", function () {
      const env = keyboardEnv();
      const p = KINDS[kind](env);
      env.press("Enter");
      const pop = env.popover();
      env.press("Enter", { repeat: true });
      assert(env.popover() === pop, "phím lặp bị bỏ qua khi đang mở");
      env.press("Escape");
      env.press("Enter", { repeat: true });
      assertEqual(env.popover(), null, "phím lặp không mở lại");
      p.value = { "ngày": "2026-03-01", "giờ": "10:20", "lựa chọn": "work" }[kind];
      eq([env.changes, env.inputs], [0, 0], "gán .value im lặng");
      env.ok();
    });
  });

  // ==================== Lịch ====================

  test("1F: lịch: mũi tên, Home/End, PageUp/PageDown đổi ngày qua cả tháng và năm, Enter chọn", function () {
    const env = keyboardEnv();
    const p = KINDS["ngày"](env, "2026-02-27"); // thứ Sáu
    env.press("ArrowDown");
    const steps = [
      ["", "Thứ 6, 27/02/2026"],
      ["ArrowRight", "Thứ 7, 28/02/2026"],
      ["ArrowRight", "Chủ nhật, 01/03/2026"],
      ["ArrowLeft", "Thứ 7, 28/02/2026"],
      ["ArrowDown", "Thứ 7, 07/03/2026"],
      ["Home", "Thứ 2, 02/03/2026"],
      ["End", "Chủ nhật, 08/03/2026"],
      ["ArrowUp", "Chủ nhật, 01/03/2026"],
      ["PageDown", "Thứ 4, 01/04/2026"],
      ["PageUp", "Chủ nhật, 01/03/2026"],
      ["Shift+PageDown", "Thứ 2, 01/03/2027"],
      ["Shift+PageUp", "Chủ nhật, 01/03/2026"]
    ];
    steps.forEach(function (s) {
      if (s[0]) env.press(s[0].replace("Shift+", ""), { shiftKey: s[0].indexOf("Shift+") === 0 });
      assertEqual(shownDay(env), s[1], "sau " + (s[0] || "khi mở"));
      const grid = env.popover().querySelector(".picker-date-grid");
      eq(grid.querySelectorAll(".picker-day").filter(function (c) { return c.getAttribute("tabindex") === "0"; }).map(function (c) { return c.getAttribute("aria-label"); }), [s[1]], "đúng một ngày nằm trong vòng Tab");
    });
    assertEqual(env.changes, 0, "di chuyển chưa phải là chọn");
    env.press("Enter");
    eq([p.value, p.hiddenInput.value, env.popover()], ["2026-03-01", "2026-03-01", null], "Enter chọn và đóng");
    assert(env.changes >= 1, "phát change");
    assert(env.active() === p.trigger, "focus về nút mở");
    env.press("Enter");
    env.press("ArrowRight");
    env.press(" ");
    assertEqual(p.value, "2026-03-02", "Space cũng chọn");
    env.ok();
  });

  test("1F: lịch: 31/01 sang tháng sau dừng ở 28/02; nút đổi tháng giữ focus; nhãn và aria-selected đúng", function () {
    const env = keyboardEnv();
    KINDS["ngày"](env, "2026-01-31");
    env.press("Enter");
    const pop = env.popover();
    const selected = function () { return pop.querySelectorAll('.picker-day').filter(function (c) { return c.getAttribute("aria-selected") === "true"; }).map(function (c) { return c.getAttribute("aria-label"); }); };
    eq(selected(), ["Thứ 7, 31/01/2026"], "ngày đang chọn");
    assert(pop.querySelectorAll(".picker-day").every(function (c) { return /^(Thứ [2-7]|Chủ nhật), \d\d\/\d\d\/\d{4}$/.test(c.getAttribute("aria-label")); }), "mọi ô, kể cả tháng liền kề, có nhãn tiếng Việt");
    env.press("PageDown");
    assertEqual(shownDay(env), "Thứ 7, 28/02/2026", "kẹp về cuối tháng ngắn");
    const next = pop.querySelectorAll(".picker-nav-btn")[1];
    next.focus();
    env.press("Enter");
    assert(env.active() === next, "đổi tháng bằng nút không làm mất focus");
    assertEqual(pop.querySelector(".picker-popover-title").textContent, "Tháng 3 2026", "tiêu đề tháng");
    env.press("Tab");
    assertEqual(shownDay(env), "Thứ 7, 28/03/2026", "Tab vào lưới tới đúng ngày đang đứng");
    env.ok();
  });

  // ==================== Giờ ====================

  test("1F: giờ: gõ 09:10, 9:10, 910, 0910, 9h10 rồi Enter", function () {
    [["09:10", "09:10"], ["9:10", "09:10"], ["910", "09:10"], ["0910", "09:10"], ["9h10", "09:10"], ["9h", "09:00"], ["14", "14:00"], ["2359", "23:59"], ["0:00", "00:00"]].forEach(function (c) {
      const env = keyboardEnv();
      const p = KINDS["giờ"](env, "17:45");
      env.press("Enter");
      assertEqual(env.active().tagName, "INPUT", "focus vào ô gõ giờ");
      assertEqual(env.active().value, "17:45", "ô gõ hiện giờ đang có");
      env.type(c[0]);
      env.press("Enter");
      eq([p.value, p.trigger.querySelector(".picker-display").textContent, env.popover()], [c[1], c[1], null], "gõ " + c[0]);
      assert(env.changes >= 1 && env.inputs >= 1, "phát input và change như khi bấm chuột");
      assert(env.active() === p.trigger, "focus về nút mở");
      env.ok();
    });
  });

  test("1F: giờ: gõ sai thì báo tại chỗ, không đóng, không đổi giá trị; sửa lại thì lưu được", function () {
    ["25:00", "09:60", "abc", "9:1", "99999", ""].forEach(function (bad) {
      const env = keyboardEnv();
      const p = KINDS["giờ"](env, "09:00");
      env.press("Enter");
      const input = env.active();
      if (bad) env.type(bad); else { input.value = ""; env.fire(input, "input"); }
      env.press("Enter");
      assert(env.popover(), "'" + bad + "' không đóng popover");
      eq([p.value, env.changes, input.getAttribute("aria-invalid")], ["09:00", 0, "true"], "'" + bad + "' không được nhận");
      assert(env.popover().querySelector(".form-error").textContent.length > 0, "có lời báo lỗi");
      assert(env.active() === input, "vẫn đứng ở ô gõ");
      env.type("0910");
      assertEqual(env.popover().querySelector(".form-error").textContent, "", "gõ lại thì xóa lời báo");
      env.press("Enter");
      assertEqual(p.value, "09:10", "sửa lại lưu được");
      env.ok();
    });
  });

  test("1F: giờ: giá trị lẻ phút hiện đúng trong danh sách; mũi tên và Enter chọn giờ rồi phút", function () {
    const env = keyboardEnv();
    const p = KINDS["giờ"](env, "09:10");
    env.press("Enter");
    const pop = env.popover();
    const minutes = function () { return pop.querySelectorAll("[data-minute]").map(function (m) { return m.textContent + (m.getAttribute("aria-selected") === "true" ? "*" : ""); }); };
    eq(minutes(), ["00", "10*", "15", "30", "45"], "phút lẻ nằm đúng chỗ và đang được chọn");
    env.press("ArrowDown");
    assertEqual(env.active().getAttribute("data-hour"), "9", "mũi tên xuống từ ô gõ tới giờ đang chọn");
    env.press("ArrowDown");
    assertEqual(env.active().getAttribute("data-hour"), "10", "xuống một giờ");
    env.press("ArrowUp"); env.press("ArrowUp");
    assertEqual(env.active().getAttribute("data-hour"), "8", "lên hai giờ");
    env.press("Home"); env.press("ArrowUp");
    assertEqual(env.active().getAttribute("data-hour"), "23", "quay vòng");
    assertEqual(env.changes, 0, "di chuyển chưa phải là chọn");
    env.press("Enter");
    eq([p.value, env.active().getAttribute("data-minute")], ["23:10", "10"], "Enter chọn giờ rồi sang cột phút");
    env.press("ArrowLeft");
    assertEqual(env.active().getAttribute("data-hour"), "23", "trái về cột giờ");
    env.press("ArrowRight"); env.press("End");
    env.press("Enter");
    eq([p.value, env.popover()], ["23:45", null], "chọn phút xong thì đóng");
    assert(env.active() === p.trigger, "focus về nút mở");
    env.ok();
  });

  test("1F: giờ: gõ xong bấm ra ngoài vẫn được nhận, Esc thì bỏ; bấm chuột chọn giờ không đóng popover", function () {
    const env = keyboardEnv();
    const p = KINDS["giờ"](env, "09:00");
    env.press("Enter"); env.type("1025"); env.click(env.box);
    assertEqual(p.value, "10:25", "bấm ra ngoài giữ giờ vừa gõ");
    env.press("Enter"); env.type("1111"); env.press("Escape");
    assertEqual(p.value, "10:25", "Esc bỏ giờ vừa gõ");
    env.press("Enter"); env.type("77"); env.click(env.box);
    eq([p.value, env.popover()], ["10:25", null], "gõ sai rồi bấm ra ngoài thì đóng, giữ giá trị cũ");
    env.press("Enter");
    const pop = env.popover();
    env.click(pop.querySelector('[data-hour="7"]'));
    eq([p.value, env.popover() === pop, pop.querySelector("input").value], ["07:25", true, "07:25"], "bấm giờ: vẫn mở, ô gõ theo kịp");
    pop.querySelector("input").focus(); env.active().select(); env.type("1115"); env.press("Tab");
    eq([p.value, env.active().getAttribute("data-hour")], ["11:15", "11"], "Tab nhận giờ vừa gõ rồi tới đúng giờ đó trong danh sách");
    // Rời ô gõ bằng chuột: trình duyệt phát change cho ô.
    const input = pop.querySelector("input");
    input.focus(); input.value = "0805"; env.fire(input, "input"); env.fire(input, "change");
    eq([p.value, pop.querySelector('[data-minute="5"]').getAttribute("aria-selected")], ["08:05", "true"], "rời ô gõ thì nhận, danh sách phút theo kịp");
    env.ok();
  });

  // ==================== Danh sách chọn ====================

  test("1F: danh sách: mũi tên, Home/End, gõ chữ không dấu nhảy tới mục, Enter chọn", function () {
    const env = keyboardEnv();
    const p = KINDS["lựa chọn"](env, "study");
    env.press("ArrowDown");
    const at = function () { return env.active().getAttribute("data-value"); };
    assertEqual(at(), "study", "mở ra đứng ở mục đang chọn");
    env.press("ArrowDown"); assertEqual(at(), "home", "xuống");
    env.press("End"); assertEqual(at(), "health", "cuối");
    env.press("ArrowDown"); assertEqual(at(), "work", "quay vòng xuống");
    env.press("ArrowUp"); assertEqual(at(), "health", "quay vòng lên");
    env.press("Home"); assertEqual(at(), "work", "đầu");
    env.press("d"); assertEqual(at(), "home", "gõ d tới 'Đời sống'");
    assertEqual(env.changes, 0, "di chuyển chưa phải là chọn");
    env.press("Enter");
    eq([p.value, env.popover()], ["home", null], "Enter chọn và đóng");
    assert(env.changes >= 1, "phát change");
    assert(env.active() === p.trigger, "focus về nút mở");
    env.press("Enter"); env.press("h"); env.press("o"); env.press("i");
    assertEqual(at(), "health", "gõ nhiều chữ 'hoi' tới 'Hồi phục'");
    env.press(" ");
    assertEqual(p.value, "health", "Space chọn");
    env.press("Enter"); env.press("h");
    assertEqual(at(), "study", "gõ lại một chữ thì đi tiếp tới mục kế cùng chữ đầu");
    env.press("Escape");
    assertEqual(p.value, "health", "Esc giữ giá trị cũ");
    env.ok();
  });

  // ==================== Focus Mode ====================

  // Bắt chước CSS: lịch ẩn hẳn khi Focus Mode mở, hiện lại ngay khi thoát.
  function wireFocus(env) {
    env.Cal.focus.init({ onFocusChange: function (open) { [env.header, env.calendar].forEach(function (el) { el.style.visibility = open ? "hidden" : ""; }); } });
    env.opener.addEventListener("click", function () { env.Cal.focus.open(); });
    env.opener.focus();
  }

  test("1F: Focus Mode: Tab 60 lần không xuống lịch, Esc trả focus về nút mở", function () {
    const env = keyboardEnv();
    wireFocus(env);
    env.press("Enter");
    const overlay = env.document.body.querySelector("#focus-overlay");
    assert(env.Cal.focus.isOpen() && overlay.contains(env.active()), "mở và focus vào trong");
    env.Cal.focus.open(); // gọi lại khi đang mở không được chồng thêm bẫy
    tab60(env, overlay, "Focus Mode");
    env.press("Escape");
    assertEqual(env.Cal.focus.isOpen(), false, "Esc đóng");
    assert(env.active() === env.opener, "focus về nút mở dù nút vừa hết ẩn");
    assertEqual(env.Cal.dialog.isOpen(), false, "không còn bẫy sót");
    env.ok();
  });

  test("1F: Focus Mode: 'Thu gọn bảng' ẩn hẳn các bảng phụ (display: none) nên Tab bỏ qua", function () {
    const rule = /\.focus-overlay\.focus-minimal \.focus-sound-panel,\n\.focus-overlay\.focus-minimal \.focus-music-card,\n\.focus-overlay\.focus-minimal \.focus-notes-card \{\n\s*display: none;/;
    assert(rule.test(CSS), "CSS dùng display: none");
    const env = keyboardEnv();
    wireFocus(env);
    env.press("Enter");
    const overlay = env.document.body.querySelector("#focus-overlay");
    env.click(overlay.querySelector("#focus-minimal-btn"));
    [".focus-sound-panel", ".focus-music-card", ".focus-notes-card"].forEach(function (s) { overlay.querySelector(s).style.display = "none"; });
    for (let i = 0; i < 60; i++) {
      env.press("Tab");
      assert(env.active().closest(".focus-timer-card") || env.active().closest(".focus-header"), "Tab lần " + (i + 1) + " chỉ ở phần còn thấy");
    }
    env.Cal.focus.close();
    env.ok();
  });

  // ==================== Bảng lệnh ====================

  test("1F: bảng lệnh: Tab 60 lần không ra ngoài, Esc trả focus về nút mở", function () {
    const env = keyboardEnv();
    env.opener.addEventListener("click", function () { env.Cal.cmdk.open(); });
    env.opener.focus();
    env.press("Enter");
    const overlay = env.document.body.querySelector("#cmdk-overlay");
    assert(overlay.contains(env.active()), "focus vào trong");
    tab60(env, overlay, "bảng lệnh");
    assertEqual(env.active().id, "cmdk-input", "danh sách đi bằng mũi tên, Tab ở lại ô gõ nên Enter luôn chạy đúng dòng đang sáng");
    env.press("Escape");
    assertEqual(env.Cal.cmdk.isOpen(), false, "Esc đóng");
    assert(env.active() === env.opener, "focus về nút mở");
    assertEqual(env.Cal.dialog.isOpen(), false, "không còn bẫy sót");
    env.ok();
  });

  test("1F: bảng lệnh mở trên Focus Mode và trên popover của modal: Esc chỉ đóng lớp trên cùng", function () {
    let env = keyboardEnv();
    wireFocus(env);
    env.press("Enter");
    const inside = env.active();
    env.Cal.cmdk.open();
    tab60(env, env.document.body.querySelector("#cmdk-overlay"), "bảng lệnh trên Focus Mode");
    env.press("Escape");
    eq([env.Cal.cmdk.isOpen(), env.Cal.focus.isOpen()], [false, true], "chỉ bảng lệnh đóng");
    assert(env.active() === inside, "focus về đúng nút trong Focus Mode");
    env.press("Escape");
    assertEqual(env.Cal.focus.isOpen(), false, "Esc tiếp theo đóng Focus Mode");
    assert(env.active() === env.opener, "focus về nút mở");
    env.ok();

    env = keyboardEnv();
    const p = KINDS["ngày"](env);
    env.press("Enter");
    env.Cal.cmdk.open();
    env.press("Escape");
    eq([env.Cal.cmdk.isOpen(), !!env.popover(), env.escapes], [false, true, 0], "popover và modal còn nguyên");
    assert(env.popover().contains(env.active()), "focus về popover");
    env.press("Escape");
    assert(!env.popover() && env.active() === p.trigger, "rồi mới tới popover");
    env.ok();
  });

  test("1F: Focus Mode mở từ bảng lệnh khi modal đang mở: Esc đóng Focus Mode trước, modal còn nguyên", function () {
    const env = keyboardEnv();
    const p = KINDS["ngày"](env);
    env.Cal.focus.init({});
    env.Cal.focus.open();
    env.press("Escape");
    eq([env.Cal.focus.isOpen(), env.modalOpen(), env.escapes], [false, true, 0], "Focus Mode đóng, modal còn");
    assert(env.active() === p.trigger, "focus về lại trong modal");
    env.ok();
  });

  test("1F: chạy lệnh mở modal từ bảng lệnh: focus nằm trong modal, không bị kéo về nút cũ", function () {
    const env = keyboardEnv();
    let activeAtAction = null;
    env.Cal.cmdk.init({ onNewEvent: function () { activeAtAction = env.active(); env.Cal.modal.openNew({ date: "2026-03-02", start: "09:00", end: "10:00" }); } });
    wireFocus(env);
    env.press("Enter");
    env.Cal.cmdk.open();
    env.type("tao su kien");
    env.press("Enter");
    eq([env.Cal.cmdk.isOpen(), env.Cal.focus.isOpen(), env.modalOpen()], [false, false, true], "chỉ còn modal");
    assert(activeAtAction === env.opener, "bẫy đã nhả trước khi lệnh chạy, nơi trả focus là nút gốc");
    assertEqual(env.active().id, "modal-title-input", "focus ở ô tiêu đề");
    env.Cal.modal.close();
    assert(env.active() === env.opener, "đóng modal thì về nút gốc");
    env.ok();
  });

  // ==================== CSS ====================

  test("1F: CSS: lịch đang ẩn có visibility: hidden sau khi mờ hẳn, hiện lại ngay khi thoát", function () {
    const base = /#app-header, #app-body, #status-bar \{([^}]*)\}/.exec(CSS);
    const hide = /body\.peek-world #app-header,\nbody\.peek-world #app-body,\nbody\.peek-world #status-bar,\nbody\.focus-mode-open #app-header,\nbody\.focus-mode-open #app-body,\nbody\.focus-mode-open #status-bar \{([^}]*)\}/.exec(CSS);
    assert(base && hide, "còn đủ hai khối");
    assert(/opacity: 0;/.test(hide[1]) && /visibility: hidden;/.test(hide[1]) && /pointer-events: none;/.test(hide[1]), "ẩn cả với bàn phím");
    assert(/transition:\s*opacity 260ms ease,\s*visibility 0s linear 260ms;/.test(hide[1]), "vào: chờ mờ xong mới ẩn");
    assert(/transition:\s*opacity 260ms ease,\s*visibility 0s;/.test(base[1]), "ra: hiện ngay để nút mở nhận focus được");
    assert(!/#pixel-peek-bar|#focus-overlay/.test(hide[0]), "thanh đang dùng không bị ẩn");
  });

  // ==================== Definition of Done ====================

  test("1F: tạo sự kiện 09:10–09:50 mà không chạm chuột", function () {
    const env = keyboardEnv();
    env.opener.addEventListener("click", function () { env.Cal.modal.openNew({ date: "2026-03-02", start: "09:00", end: "10:00" }); });
    env.opener.focus();
    env.press("Enter");
    assertEqual(env.active().id, "modal-title-input", "mở form, đứng ở ô tiêu đề");
    env.type("Đọc sách");
    const tabTo = function (test, what) {
      for (let i = 0; i < 40; i++) { if (test(env.active())) return; env.press("Tab"); }
      throw new Error("Tab không tới được " + what);
    };
    const triggerOf = function (id) { return function (el) { return !!el.parentNode && el.parentNode.children.some(function (c) { return c.id === id; }) && el.classList.contains !== undefined && /picker-trigger/.test(el.className); }; };
    tabTo(triggerOf("modal-date-input"), "ô ngày");
    env.press("Enter"); env.press("ArrowRight"); env.press("Enter");
    tabTo(triggerOf("modal-start-input"), "giờ bắt đầu");
    env.press("Enter"); env.type("09:10"); env.press("Enter");
    tabTo(triggerOf("modal-end-input"), "giờ kết thúc");
    env.press("Enter"); env.type("950"); env.press("Enter");
    tabTo(triggerOf("modal-category-input"), "danh mục");
    env.press("Enter"); env.press("End"); env.press("Enter");
    tabTo(function (el) { return el.type === "submit"; }, "nút Lưu");
    env.press("Enter");
    eq(env.Cal.store.allEvents().map(function (e) { return [e.title, e.date, e.start, e.end, e.endDate || null]; }), [["Đọc sách", "2026-03-03", "09:10", "09:50", null]], "sự kiện đã lưu");
    assertEqual(env.modalOpen(), false, "form đã đóng");
    assert(env.active() === env.opener, "focus về nút mở form");
    env.ok();
  });
};
