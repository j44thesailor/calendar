// 4C: Cử chỉ cảm ứng vuốt ngang đổi kỳ (khóa trục, không cướp cuộn dọc/kéo thả) và vuốt xuống đóng Bottom Sheet.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;

  function touchEv(type, x, y, target, extra) {
    const pt = { clientX: x, clientY: y };
    return Object.assign({
      type: type,
      target: target || null,
      touches: type === "touchend" ? [] : [pt],
      changedTouches: [pt]
    }, extra || {});
  }

  test("4C: vuốt ngang trái/phải vượt ngưỡng (> 56px và |dx| > |dy|*1.6) gọi onSwipeNavigate(+1/-1)", function () {
    const { Cal, document } = fresh(EMPTY);
    const vc = document.getElementById("view-container");
    document.body.appendChild(vc);
    document.getElementById("modal-root").classList.add("hidden");

    const dirs = [];
    Cal.interactions.init({ onSwipeNavigate: function (dir) { dirs.push(dir); } });

    // Vuốt trái (x: 280 -> 190, dy = 10) => +1 (kỳ sau)
    vc.dispatchEvent(touchEv("touchstart", 280, 200, vc));
    vc.dispatchEvent(touchEv("touchmove", 230, 205, vc));
    vc.dispatchEvent(touchEv("touchend", 190, 210, vc));
    assertEqual(dirs.join(","), "1", "vuốt trái -> +1");

    // Vuốt phải (x: 100 -> 190, dy = -12) => -1 (kỳ trước)
    vc.dispatchEvent(touchEv("touchstart", 100, 200, vc));
    vc.dispatchEvent(touchEv("touchmove", 145, 195, vc));
    vc.dispatchEvent(touchEv("touchend", 190, 188, vc));
    assertEqual(dirs.join(","), "1,-1", "vuốt phải -> -1");

    // Vuốt ngắn (dx = 45 <= 56) => bỏ qua
    vc.dispatchEvent(touchEv("touchstart", 200, 200, vc));
    vc.dispatchEvent(touchEv("touchend", 155, 200, vc));
    assertEqual(dirs.length, 2, "vuốt ngắn <= 56px không kích hoạt");

    Cal.interactions.destroy();
  });

  test("4C: khóa trục dọc không cướp cuộn dọc; hủy khi đang chọn chữ, mở picker hoặc chạm input", function () {
    const { Cal, document, window } = fresh(EMPTY);
    const vc = document.getElementById("view-container");
    document.body.appendChild(vc);
    document.getElementById("modal-root").classList.add("hidden");

    let count = 0;
    Cal.interactions.init({ onSwipeNavigate: function () { count++; } });

    // 1. Cuộn dọc hơi chéo (dx = 70, dy = 60 -> 70 <= 60*1.6 = 96) => không swipe
    vc.dispatchEvent(touchEv("touchstart", 200, 200, vc));
    vc.dispatchEvent(touchEv("touchmove", 180, 225, vc));
    vc.dispatchEvent(touchEv("touchend", 130, 260, vc));
    assertEqual(count, 0, "cuộn dọc chéo không bị hiểu nhầm là swipe");

    // 2. Đang chọn chữ -> tắt swipe
    window.getSelection = function () { return "đoạn chữ"; };
    vc.dispatchEvent(touchEv("touchstart", 280, 200, vc));
    vc.dispatchEvent(touchEv("touchend", 180, 200, vc));
    assertEqual(count, 0, "đang chọn chữ -> không swipe");
    window.getSelection = function () { return ""; };

    // 3. Đang mở picker -> tắt swipe
    const pop = document.createElement("div");
    pop.className = "picker-popover";
    document.body.appendChild(pop);
    vc.dispatchEvent(touchEv("touchstart", 280, 200, vc));
    vc.dispatchEvent(touchEv("touchend", 180, 200, vc));
    assertEqual(count, 0, "đang mở picker -> không swipe");
    pop.remove();

    // 4. Chạm trên <input> -> tắt swipe
    const inp = document.createElement("input");
    vc.appendChild(inp);
    vc.dispatchEvent(touchEv("touchstart", 280, 200, inp));
    vc.dispatchEvent(touchEv("touchend", 180, 200, inp));
    assertEqual(count, 0, "chạm trong input -> không swipe");

    // 5. Đang kéo thả (touchcancel / multi-touch) -> hủy swipe
    vc.dispatchEvent(touchEv("touchstart", 280, 200, vc));
    vc.dispatchEvent({ type: "touchmove", target: vc, touches: [{ clientX: 250, clientY: 200 }, { clientX: 260, clientY: 210 }] });
    vc.dispatchEvent(touchEv("touchend", 160, 200, vc));
    assertEqual(count, 0, "multi-touch hủy swipe");

    Cal.interactions.destroy();
  });

  test("4C: attachSheetDismiss vuốt xuống đóng Bottom Sheet, tôn trọng scrollTop và prefers-reduced-motion", function () {
    const env = fresh(EMPTY);
    const { Cal, document } = env;
    const sheet = document.createElement("div");
    sheet.scrollTop = 0;
    let closed = 0;
    const detach = Cal.interactions.attachSheetDismiss(sheet, function () { closed++; });

    // Vuốt xuống 90px (>= 72px) -> có transform khi kéo, đóng khi thả
    sheet.dispatchEvent(touchEv("touchstart", 180, 100, sheet));
    sheet.dispatchEvent(touchEv("touchmove", 182, 160, sheet));
    assertEqual(sheet.style.transform, "translateY(60px)", "áp translateY theo tay kéo");
    sheet.dispatchEvent(touchEv("touchend", 182, 190, sheet));
    assertEqual(closed, 1, "đã đóng sheet sau vuốt xuống >= 72px");
    assertEqual(sheet.style.transform, "", "xóa transform sau khi đóng");

    // Khi nội dung bên trong đã cuộn (scrollTop > 0) và không chạm handle -> không đóng
    sheet.scrollTop = 120;
    sheet.dispatchEvent(touchEv("touchstart", 180, 100, sheet));
    sheet.dispatchEvent(touchEv("touchmove", 180, 210, sheet));
    sheet.dispatchEvent(touchEv("touchend", 180, 220, sheet));
    assertEqual(closed, 1, "không cướp cuộn nội dung sheet khi scrollTop > 0");

    // Khi reduced-motion -> không gán translateY nhưng vẫn đóng khi thả >= 72px
    const envRM = fresh(EMPTY, { reducedMotion: true });
    const sheetRM = envRM.document.createElement("div");
    sheetRM.scrollTop = 0;
    let closedRM = 0;
    const detachRM = envRM.Cal.interactions.attachSheetDismiss(sheetRM, function () { closedRM++; });
    sheetRM.dispatchEvent(touchEv("touchstart", 180, 100, sheetRM));
    sheetRM.dispatchEvent(touchEv("touchmove", 180, 160, sheetRM));
    assertEqual(sheetRM.style.transform || "", "", "reduced-motion bỏ hiệu ứng trượt transform");
    sheetRM.dispatchEvent(touchEv("touchend", 180, 190, sheetRM));
    assertEqual(closedRM, 1, "reduced-motion vẫn đóng sheet");

    detach();
    detachRM();
  });
};
