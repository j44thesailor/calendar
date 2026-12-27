(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  // Bẫy focus dùng chung cho modal, popover, Focus Mode, bảng lệnh... Không phụ thuộc module nào khác.
  // Nơi gọi tự chọn phần tử nhận focus đầu tiên và tự xử lý Escape.
  // Popover gắn ngoài hộp thoại: gọi trap(popover) TRƯỚC khi focus vào trong, nếu không hộp bên dưới sẽ kéo focus về.

  const FOCUSABLE = "a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]";
  const stack = [];          // { box, prev, last, onKey, addedTabindex }: phần tử cuối là hộp trên cùng
  let lastKeyEvent = null;   // một phím đi qua cả document lẫn box, chỉ xử lý một lần

  function contains(box, node) {
    if (!box || !node) return false;
    if (typeof box.contains === "function") return box.contains(node);
    for (let cur = node; cur; cur = cur.parentNode) if (cur === box) return true;
    return false;
  }
  function inDocument(el) {
    if (!el) return false;
    if (typeof el.isConnected === "boolean") return el.isConnected;
    return contains(document.body, el) || el === document.documentElement;
  }
  // Hộp đã bị gỡ khỏi trang mà quên release() thì coi như không còn, để không khóa bàn phím cả app.
  function isLive(entry) { return entry.box.isConnected !== false; }
  function topEntry() {
    for (let i = stack.length - 1; i >= 0; i--) if (isLive(stack[i])) return stack[i];
    return null;
  }
  function attr(el, name) {
    const v = typeof el.getAttribute === "function" ? el.getAttribute(name) : null;
    return v === undefined ? null : v;
  }
  function isHidden(el) {
    if (typeof el.getClientRects === "function") {
      if (el.getClientRects().length === 0) return true;
      const view = document.defaultView;
      return !!(view && typeof view.getComputedStyle === "function") && view.getComputedStyle(el).visibility === "hidden";
    }
    // DOM giả: không có layout, chỉ xét các cách ẩn mà app dùng.
    for (let cur = el; cur; cur = cur.parentNode) {
      if (cur.hidden === true || (attr(cur, "hidden") !== null)) return true;
      if (cur.classList && cur.classList.contains("hidden")) return true;
      if (cur.style && (cur.style.display === "none" || cur.style.visibility === "hidden")) return true;
    }
    return false;
  }
  function canFocus(el) {
    if (!el || typeof el.focus !== "function" || el.disabled) return false;
    if (el.tagName === "FIELDSET" || el.type === "hidden") return false;
    if (typeof el.matches === "function" && el.matches(":disabled")) return false; // nằm trong fieldset bị khóa
    return !isHidden(el);
  }
  function focusables(box) {
    const list = Array.from(box.querySelectorAll(FOCUSABLE)).filter(function (el) {
      return attr(el, "tabindex") !== "-1" && attr(el, "contenteditable") !== "false" && canFocus(el);
    });
    // Nhóm radio chỉ có một điểm dừng Tab: nút đang chọn.
    return list.filter(function (el) {
      if (el.type !== "radio" || !el.name || el.checked) return true;
      return !list.some(function (o) { return o.type === "radio" && o.name === el.name && o.checked; });
    });
  }
  function focusBox(entry) {
    const box = entry.box;
    if (attr(box, "tabindex") === null && typeof box.setAttribute === "function") {
      box.setAttribute("tabindex", "-1");
      entry.addedTabindex = true;
    }
    if (typeof box.focus === "function") box.focus();
  }
  function focusEdge(entry, backward, list) {
    const els = list || focusables(entry.box);
    if (els.length === 0) focusBox(entry);
    else els[backward ? els.length - 1 : 0].focus();
  }
  function pullBack(entry) {
    const last = entry.last;
    if (last && last !== entry.box && last.tagName !== "IFRAME" && contains(entry.box, last) && canFocus(last)) last.focus();
    else focusEdge(entry, false);
  }

  function handleKey(e) {
    if (!e || e.key !== "Tab" || e === lastKeyEvent) return;
    lastKeyEvent = e;
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    const entry = topEntry();
    if (!entry) return;
    const back = !!e.shiftKey;
    const active = document.activeElement;
    const list = focusables(entry.box);
    let wrap = list.length === 0 || !contains(entry.box, active);
    if (!wrap) {
      const idx = list.indexOf(active);
      if (idx !== -1) wrap = idx === (back ? 0 : list.length - 1);
      else if (active === entry.box) wrap = back;
      else if (typeof active.compareDocumentPosition === "function") {
        // Đang ở phần tử tabindex=-1: chỉ quay vòng khi phía trước không còn gì để tới.
        const side = back ? 2 : 4; // DOCUMENT_POSITION_PRECEDING : FOLLOWING
        wrap = !list.some(function (el) { return (active.compareDocumentPosition(el) & side) !== 0; });
      }
    }
    if (!wrap) return;
    if (typeof e.preventDefault === "function") e.preventDefault();
    focusEdge(entry, back, list);
  }

  function handleFocusIn(e) {
    const entry = topEntry();
    const target = e && e.target;
    if (!entry || !target || target === document) return;
    if (contains(entry.box, target)) entry.last = target;
    else pullBack(entry);
  }

  function trap(box) {
    if (!box) return function release() {};
    const entry = { box: box, prev: document.activeElement || null, last: null, addedTabindex: false };
    // Nghe cả trên box: vẫn chạy khi document không nhận được phím (DOM giả trong test).
    entry.onKey = function (e) { if (topEntry() === entry) handleKey(e); };
    if (typeof box.addEventListener === "function") box.addEventListener("keydown", entry.onKey);
    if (stack.length === 0 && typeof document.addEventListener === "function") {
      document.addEventListener("keydown", handleKey, true);
      document.addEventListener("focusin", handleFocusIn, true);
    }
    stack.push(entry);

    let released = false;
    return function release(opts) {
      if (released) return;
      released = true;
      const at = stack.indexOf(entry);
      const above = stack.slice(at + 1);
      stack.splice(at, 1);
      if (typeof box.removeEventListener === "function") box.removeEventListener("keydown", entry.onKey);
      if (entry.addedTabindex && typeof box.removeAttribute === "function") box.removeAttribute("tabindex");
      // Hộp phía trên từng mở từ trong hộp này: khi nó đóng thì trả focus về nơi hộp này định trả.
      above.forEach(function (o) { if (contains(box, o.prev)) o.prev = entry.prev; });
      if (stack.length === 0) {
        lastKeyEvent = null;
        if (typeof document.removeEventListener === "function") {
          document.removeEventListener("keydown", handleKey, true);
          document.removeEventListener("focusin", handleFocusIn, true);
        }
      }
      if (above.some(isLive) || (opts && opts.restoreFocus === false)) return;
      const below = topEntry();
      const prev = entry.prev;
      if (prev && prev !== document.body && inDocument(prev) && canFocus(prev) && (!below || contains(below.box, prev))) prev.focus();
      else if (below) pullBack(below);
    };
  }

  function isOpen() { return topEntry() !== null; }

  Cal.dialog = { trap: trap, isOpen: isOpen };
})();
