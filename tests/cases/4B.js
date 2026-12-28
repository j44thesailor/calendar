// 4B: Lịch Tháng Split-View trên Mobile (<= 768px) và chế độ 3 ngày (renderThreeDay).
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;

  test("4B: Desktop (> 768px) giữ nguyên 42 ô .month-cell và không sinh Split-View mobile", function () {
    const { Cal, document, window } = fresh(EMPTY);
    window.innerWidth = 1280;
    const c = document.createElement("div");
    const ev = Cal.store.createEvent({ title: "Họp", date: "2026-03-10", start: "09:00", end: "10:00", categoryId: "work" });
    Cal.views.renderMonth(c, { currentDate: Cal.date.parseISODate("2026-03-10"), view: "month", hiddenCategories: [] }, [ev]);
    const grid = c.querySelector(".month-grid");
    assert(grid, "có .month-grid");
    const cells = grid.children.filter(function (el) { return (" " + (el.className || "") + " ").indexOf(" month-cell ") !== -1 || el.classList.contains("month-cell"); });
    assertEqual(cells.length, 42, "đúng 42 ô .month-cell trực tiếp");
    assertEqual(c.querySelector(".mobile-day-panel"), null, "desktop không có .mobile-day-panel");
    assertEqual(c.querySelector(".month-mobile-dots"), null, "desktop không có .month-mobile-dots");
  });

  test("4B: Mobile (<= 768px) Month Split-View có 42 ô, tối đa 3 chấm +N, chạm đổi ngày cập nhật panel + lịch âm + nút thêm khi trống", function () {
    const { Cal, document, window } = fresh(EMPTY);
    window.innerWidth = 390;
    // Tạo 4 sự kiện ngày 2026-09-25 (Rằm tháng 8 — Tết Trung Thu 2026) và để trống 2026-09-26
    const targetISO = "2026-09-25";
    const emptyISO = "2026-09-26";
    const evs = [];
    for (let i = 0; i < 4; i++) {
      evs.push(Cal.store.createEvent({
        title: "Sự kiện " + (i + 1),
        date: targetISO,
        start: String(8 + i).padStart(2, "0") + ":00",
        end: String(9 + i).padStart(2, "0") + ":00",
        categoryId: i % 2 === 0 ? "work" : "personal"
      }));
    }

    let selectedCb = null;
    const c = document.createElement("div");
    const state = {
      currentDate: Cal.date.parseISODate(targetISO),
      selectedDate: targetISO,
      view: "month",
      hiddenCategories: [],
      showLunar: true,
      onSelectDate: function (iso) { selectedCb = iso; }
    };
    Cal.views.renderMonth(c, state, evs);

    const grid = c.querySelector(".month-grid");
    const cells = grid.children.filter(function (el) { return (" " + (el.className || "") + " ").indexOf(" month-cell ") !== -1 || el.classList.contains("month-cell"); });
    assertEqual(cells.length, 42, "mobile vẫn giữ đúng 42 ô .month-cell");

    const targetCell = cells.find(function (el) { return el.dataset.iso === targetISO; });
    assert(targetCell && targetCell.classList.contains("selected"), "ô ngày đang chọn có .selected");
    assertEqual(targetCell.querySelectorAll(".month-dot").length, 3, "tối đa 3 chấm màu");
    const plusBadge = targetCell.querySelector(".month-dot-more");
    assert(plusBadge && plusBadge.textContent === "+1", "4 sự kiện hiện +1");

    const panel = c.querySelector(".mobile-day-panel");
    assert(panel, "có .mobile-day-panel ở nửa dưới");
    assertEqual(panel.querySelectorAll(".mobile-day-event").length, 4, "panel liệt kê đủ 4 sự kiện");
    const lunarTxt = panel.querySelector(".mobile-day-lunar");
    assert(lunarTxt && lunarTxt.children[0] && lunarTxt.children[0].textContent.length > 0, "có ngày âm đầy đủ");
    const holBadge = panel.querySelector(".mobile-lunar-holiday");
    assert(holBadge && holBadge.textContent.indexOf("Trung Thu") !== -1, "hiện lễ Tết Trung Thu cho 2026-09-25: " + (holBadge && holBadge.textContent));

    // Chạm sang ngày trống 2026-09-26 -> cập nhật .selected, panel trống và nút '+ Thêm sự kiện ngày này'
    const emptyCell = cells.find(function (el) { return el.dataset.iso === emptyISO; });
    assert(emptyCell, "tìm thấy ô ngày trống");
    grid.dispatchEvent({ type: "click", target: emptyCell });
    assertEqual(selectedCb, emptyISO, "gọi callback onSelectDate");
    assert(!targetCell.classList.contains("selected"), "bỏ .selected ở ô cũ");
    assert(emptyCell.classList.contains("selected"), "gắn .selected ở ô mới");
    assertEqual(panel.querySelectorAll(".mobile-day-event").length, 0, "ngày trống có 0 sự kiện");
    const addBtn = panel.querySelector(".mobile-day-empty-add");
    assert(addBtn && addBtn.textContent === "+ Thêm sự kiện ngày này" && addBtn.dataset.addIso === emptyISO, "có nút + Thêm sự kiện ngày này");
  });

  test("4B: renderThreeDay hiển thị đúng 3 cột liên tiếp, đường giờ hiện tại và AI Ghost Preview", function () {
    const { Cal, document } = fresh(EMPTY);
    const today = new Date();
    const d0 = Cal.date.toISODate(today);
    const d1 = Cal.date.toISODate(Cal.date.addDays(today, 1));
    const d2 = Cal.date.toISODate(Cal.date.addDays(today, 2));
    const ev = Cal.store.createEvent({ title: "Họp 3 ngày", date: d1, start: "10:00", end: "11:30", categoryId: "work" });

    Cal.views.setAiPreview({
      events: [{ title: "Đề xuất AI", date: d2, start: "15:00", end: "16:00", categoryId: "study" }]
    });

    const c = document.createElement("div");
    Cal.views.renderThreeDay(c, { currentDate: today, view: "3day", hiddenCategories: [] }, [ev]);
    Cal.views.setAiPreview(null);

    const wrap = c.querySelector(".timegrid-3day");
    assert(wrap, "có .timegrid-3day");
    const cols = c.querySelectorAll(".tg-daycol");
    assertEqual(cols.length, 3, "đúng 3 cột ngày");
    assertEqual(cols[0].dataset.iso, d0, "cột 0 là currentDate");
    assertEqual(cols[1].dataset.iso, d1, "cột 1 là currentDate + 1");
    assertEqual(cols[2].dataset.iso, d2, "cột 2 là currentDate + 2");
    assert(cols[0].querySelector(".tg-nowline"), "cột hôm nay có đường giờ hiện tại .tg-nowline");
    assertEqual(cols[1].querySelectorAll(".tg-event").length, 1, "cột 1 có sự kiện");
    assertEqual(cols[2].querySelectorAll(".tg-ghost-ai-new").length, 1, "cột 2 có AI Ghost Preview");
  });
};
