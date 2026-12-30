// 4E: To-Do List không ép thời lượng, Nhắc hẹn 1 thời điểm (pointInTime) và Sự Kiện gom nhóm + lặp hằng năm.
const fs = require("fs");
const path = require("path");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;
  const ROOT = path.resolve(__dirname, "..", "..");

  test("4E: Store & EventForm hỗ trợ Nhắc hẹn 1 thời điểm (pointInTime) và giữ nguyên ràng buộc lịch hẹn thường", function () {
    const env = fresh(EMPTY);
    const { Cal } = env;

    // Tạo Nhắc hẹn 08:00 (start === end, không cần khoảng thời gian)
    const rem = Cal.store.createEvent({
      title: "Đi cà phê với Tuyết",
      date: "2026-12-31",
      start: "08:00",
      pointInTime: true,
      reminderMin: 0,
      categoryId: "personal"
    });
    assert(rem, "tạo Nhắc hẹn thành công");
    assertEqual(rem.pointInTime, true, "pointInTime === true");
    assertEqual(rem.start, "08:00", "start 08:00");
    assertEqual(rem.end, "08:00", "end tự đồng bộ 08:00");
    assertEqual(rem.reminderMin, 0, "reminderMin === 0");

    // Sự kiện thường không có pointInTime vẫn từ chối end <= start
    const badRange = Cal.store.createEvent({
      title: "Lịch lỗi",
      date: "2026-12-31",
      start: "08:00",
      end: "08:00",
      categoryId: "work"
    });
    assertEqual(badRange, null, "lịch thường end <= start vẫn bị từ chối");

    // Nhắc hẹn không được kiêm allDay hoặc multi-day
    const badPoint = Cal.store.createEvent({
      title: "Nhắc lỗi",
      date: "2026-12-31",
      endDate: "2027-01-01",
      start: "08:00",
      end: "08:00",
      pointInTime: true,
      categoryId: "personal"
    });
    assert(badPoint && !badPoint.endDate, "createEvent tự bỏ endDate cho pointInTime");
    assertEqual(Cal.store.validateEvent(Object.assign({}, rem, { endDate: "2027-01-01" })), false, "validateEvent chặn pointInTime + endDate");
    assertEqual(Cal.store.validateEvent(Object.assign({}, rem, { allDay: true })), false, "validateEvent chặn pointInTime + allDay");

    // Cal.eventForm.buildEventPatch cho Nhắc hẹn không cần end
    const patched = Cal.eventForm.buildEventPatch({
      mode: "create",
      title: "Uống thuốc",
      date: "2026-12-31",
      pointInTime: true,
      start: "21:00",
      end: "08:00",
      reminderMin: "0",
      categoryId: "personal"
    });
    assertEqual(patched.ok, true, "buildEventPatch chấp nhận Nhắc hẹn");
    assertEqual(patched.patch.pointInTime, true, "patch.pointInTime === true");
    assertEqual(patched.patch.start, "21:00", "patch.start");
    assertEqual(patched.patch.end, "21:00", "patch.end === start");
    assertEqual(patched.patch.reminderMin, 0, "patch.reminderMin === 0");
    assertEqual(patched.patch.allDay, false, "patch.allDay === false");
    assertEqual(patched.patch.endDate, null, "patch.endDate === null");

    // Chuyển đổi qua lại giữa Nhắc hẹn và Lịch hẹn qua updateEvent
    const asRange = Cal.store.updateEvent(rem.id, { pointInTime: false, end: "09:00", reminderMin: null });
    assert(asRange && !asRange.pointInTime, "chuyển sang lịch hẹn thường");
    assertEqual(asRange.end, "09:00", "end = 09:00");
    assertEqual(asRange.reminderMin, undefined, "reminderMin null đã xóa");
  });

  test("4E: Views, Drag, ICS & AI hỗ trợ đầy đủ Nhắc hẹn (pointInTime) không bị ép 60 phút hay +1 ngày", function () {
    const env = fresh(EMPTY);
    const { Cal, document } = env;

    const rem = Cal.store.createEvent({
      title: "Đi cà phê với Tuyết",
      date: "2026-12-31",
      start: "08:00",
      pointInTime: true,
      reminderMin: 0,
      categoryId: "personal"
    });
    const meet = Cal.store.createEvent({
      title: "Họp sáng",
      date: "2026-12-31",
      start: "08:00",
      end: "09:00",
      categoryId: "work"
    });

    const box = document.createElement("div");
    const state = { currentDate: Cal.date.parseISODate("2026-12-31"), hiddenCategories: [], isMobile: false };
    const expanded = Cal.store.eventsInRange("2026-12-28", "2027-01-03");

    // Week view: Nhắc hẹn là .tg-event-point, có nút check, không có resize handle, không hiển thị 08:00 – 08:00
    Cal.views.renderWeek(box, state, expanded);
    const pointEl = box.querySelector(".tg-event-point");
    assert(pointEl, "Week view vẽ .tg-event-point");
    assert(pointEl.querySelector(".ev-check-btn"), "Nhắc hẹn có nút hoàn thành");
    assertEqual(pointEl.querySelector(".tg-resize-handle"), null, "Nhắc hẹn không có tay kéo đổi thời lượng");
    assertEqual(pointEl.querySelector(".tg-point-time").textContent, "08:00", "chỉ hiện 1 mốc giờ 08:00");
    assert(pointEl.style.width.indexOf("50%") !== -1, "Nhắc hẹn cùng giờ với Họp sáng được chia cột không đè nhau");

    // Agenda view: hiện "08:00 · Nhắc hẹn"
    Cal.views.renderAgenda(box, state, expanded);
    const agendaPoint = box.querySelector(".agenda-item-point");
    assert(agendaPoint, "Agenda view vẽ .agenda-item-point");
    assertEqual(agendaPoint.querySelector(".agenda-time").textContent, "08:00 · Nhắc hẹn", "nhãn thời gian Agenda");

    // Drag move Nhắc hẹn giữ nguyên start === end và từ chối resize
    assertEqual(Cal.interactions.commitResize({ eventId: rem.id, endMin: 540 }), false, "không cho resize Nhắc hẹn");
    const moved = Cal.interactions.commitMove({ eventId: rem.id, date: "2026-12-31", startMin: 510, endMin: 510 });
    assertEqual(moved, true, "kéo đổi giờ Nhắc hẹn thành công");
    const updatedRem = Cal.store.allEvents().find(function (e) { return e.id === rem.id; });
    assertEqual(updatedRem.start, "08:30", "giờ mới 08:30");
    assertEqual(updatedRem.end, "08:30", "end vẫn bằng start 08:30");
    assertEqual(updatedRem.pointInTime, true, "vẫn giữ pointInTime");

    // ICS export: DTSTART === DTEND cùng ngày (không nhảy sang hôm sau) + VALARM
    const ics = Cal.ics.buildEventICS(updatedRem).replace(/\r\n[ \t]/g, "");
    assert(ics.indexOf("DTSTART:20261231T083000\r\n") !== -1, "ICS DTSTART 08:30");
    assert(ics.indexOf("DTEND:20261231T083000\r\n") !== -1, "ICS DTEND cùng ngày 08:30 (không +1 ngày)");
    assert(ics.indexOf("TRIGGER:-PT0M\r\n") !== -1, "ICS có VALARM 0 phút");

    // AI normalizeResponse cho Nhắc hẹn + cập nhật giờ Nhắc hẹn
    const aiRes = Cal.ai.normalizeResponse(JSON.stringify({
      reply: "Đã tạo nhắc hẹn 8h.",
      events: [{ title: "Đi cà phê với Tuyết", date: "2026-12-31", start: "08:00", pointInTime: true, categoryId: "personal" }]
    }));
    assertEqual(aiRes.events.length, 1, "AI chuẩn hóa 1 Nhắc hẹn");
    assertEqual(aiRes.events[0].pointInTime, true, "AI giữ pointInTime");
    assertEqual(aiRes.events[0].start, "08:00", "AI start 08:00");
    assertEqual(aiRes.events[0].end, "08:00", "AI end 08:00 (không bịa 09:00)");
    assertEqual(aiRes.events[0].reminderMin, 0, "AI tự gắn reminderMin: 0");
    assert(meet && meet.id, "sự kiện đối chứng tồn tại");
  });

  test("4E: To-Do List bỏ chọn/nhãn thời lượng trên thanh bên nhưng vẫn kéo thả tạo khung giờ mặc định", function () {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert(html.indexOf(">TO-DO LIST<") !== -1, "index.html đổi nhãn sang TO-DO LIST");
    assert(html.indexOf(">SỰ KIỆN<") !== -1, "index.html đổi Đếm ngược sang SỰ KIỆN");
    assert(html.indexOf("task-duration-pills") === -1, "index.html đã bỏ các nút chọn 30p/60p/90p ở To-Do List");
    assert(html.indexOf(">Tạo lịch<") !== -1, "nút header đổi sang Tạo lịch");

    const env = fresh(EMPTY);
    const { Cal, document } = env;
    const listEl = document.createElement("div");
    listEl.id = "tasks-list";
    document.body.appendChild(listEl);

    const added = Cal.tasks.handleQuickAdd({ title: "Mua hạt cà phê", categoryId: "personal" });
    assert(added, "thêm mục To-Do không cần truyền durationMin");
    assertEqual(added.durationMin, 60, "nội bộ giữ mặc định 60p để kéo thả vào lịch");

    Cal.tasks.render(listEl);
    const item = listEl.querySelector(".task-item");
    assert(item, "render .task-item");
    assertEqual(item.querySelector(".task-duration"), null, "không hiển thị nhãn thời lượng 60p trong To-Do List");
    assert(item.querySelector(".task-cat-label"), "hiển thị tên danh mục");
    assertEqual(item.dataset.duration, "60", "dataset.duration vẫn sẵn sàng cho kéo thả vào lịch");
  });

  test("4E: Sự Kiện gom nhóm (> Sinh nhật, > Misc), định dạng dd/mm/yy, lặp hằng năm và không bị purgeBefore xóa", function () {
    const env = fresh(EMPTY);
    const { Cal, document } = env;

    // 1. Store CRUD + sync payload vẫn đúng 7 khóa settings
    const bd1 = Cal.store.addCountdown({ title: "Tuyết", targetDate: "2001-05-12", group: "Sinh nhật", repeatYearly: true, color: "#f472b6" });
    const bd2 = Cal.store.addCountdown({ title: "Minh", targetDate: "2000-02-29", group: "Sinh nhật", repeatYearly: true, color: "#6ea8ff" });
    const misc1 = Cal.store.addCountdown({ title: "Thi giữa kỳ", targetDate: "2027-01-15", color: "#ffb86b" });
    assertEqual(bd1.group, "Sinh nhật", "lưu group Sinh nhật");
    assertEqual(bd1.repeatYearly, true, "lưu repeatYearly");
    assertEqual(misc1.group, undefined, "mục không nhập group không ghi thừa trường group");

    const syncKeys = Object.keys(Cal.store.getSyncPayload().settings).sort().join(",");
    assertEqual(syncKeys, "countdowns,customCategories,focusMinutesByDate,habitLogs,habits,hiddenCategories,tasks", "giữ nguyên 7 khóa đồng bộ");

    // 2. Tính ngày lặp hằng năm & formatDaysLeft (tương thích ngược + xử lý 29/02)
    assertEqual(Cal.habits.nextYearlyDate("2001-05-12", "2026-04-12"), "2026-05-12", "chưa qua sinh nhật năm nay");
    assertEqual(Cal.habits.nextYearlyDate("2001-05-12", "2026-06-01"), "2027-05-12", "đã qua năm nay -> nhảy sang năm sau");
    assertEqual(Cal.habits.nextYearlyDate("2000-02-29", "2026-02-01"), "2026-02-28", "29/02 ở năm thường kẹp về 28/02");
    assertEqual(Cal.habits.formatDaysLeft("2001-05-12", "2026-05-12", { repeatYearly: true }), "Hôm nay!", "đúng ngày sinh nhật");
    assertEqual(Cal.habits.formatDaysLeft("2001-05-12", "2026-05-02", { repeatYearly: true }), "Còn 10 ngày", "đếm ngược sinh nhật");
    assertEqual(Cal.habits.formatDaysLeft("2026-05-01", "2026-05-10"), "Đã qua 9 ngày", "gọi 2 tham số giữ tương thích ngược");

    // 3. purgeBefore không được xóa Sự Kiện lặp hằng năm (dù targetDate là năm sinh cũ)
    const oldOneOff = Cal.store.addCountdown({ title: "Hạn cũ", targetDate: "2025-01-01" });
    const purgeRes = Cal.store.purgeBefore("2026-06-01", { includeEvents: false, includeLogs: false, includeCountdowns: true, includeCompletedTasks: false });
    assertEqual(purgeRes.removedCountdowns, 1, "chỉ xóa 1 sự kiện không lặp đã qua hạn");
    const remainIds = Cal.store.getCountdowns().map(function (c) { return c.id; });
    assert(remainIds.indexOf(bd1.id) !== -1 && remainIds.indexOf(bd2.id) !== -1, "giữ nguyên toàn bộ sinh nhật lặp hằng năm");
    assert(remainIds.indexOf(oldOneOff.id) === -1, "đã xóa sự kiện một lần đã qua hạn");

    // 4. Render UI gom nhóm: Sinh nhật đứng trước Misc, định dạng dd/mm/yy - Tên, thu gọn/mở rộng được
    const habitsEl = document.createElement("div");
    const cdsEl = document.createElement("div");
    document.body.appendChild(habitsEl);
    document.body.appendChild(cdsEl);
    Cal.habits.render(habitsEl, cdsEl);

    const groups = cdsEl.querySelectorAll(".countdown-group");
    assertEqual(groups.length, 2, "render 2 nhóm Sinh nhật & Misc");
    assertEqual(groups[0].dataset.group, "Sinh nhật", "nhóm Sinh nhật đứng trước Misc");
    assertEqual(groups[1].dataset.group, "Misc", "nhóm mặc định Misc ở cuối");
    assertEqual(groups[0].querySelectorAll(".countdown-card").length, 2, "Sinh nhật có 2 mục");
    assertEqual(groups[1].querySelectorAll(".countdown-card").length, 1, "Misc có 1 mục");
    const firstCard = groups[0].querySelector(".countdown-card");
    assert(firstCard.querySelector(".countdown-date").textContent.indexOf("/") !== -1, "định dạng ngày dd/mm/yy");
    assertEqual(firstCard.querySelector(".countdown-date").textContent.length, 8, "dd/mm/yy dài 8 ký tự");

    // Thu gọn nhóm Sinh nhật -> ẩn items bên trong
    groups[0].querySelector(".countdown-group-toggle").dispatchEvent({ type: "click" });
    const afterCollapse = cdsEl.querySelectorAll(".countdown-group")[0];
    assert(afterCollapse.classList.contains("collapsed"), "nhóm đã thu gọn");
    assertEqual(afterCollapse.querySelectorAll(".countdown-card").length, 0, "ẩn danh sách con khi thu gọn");

    // AI normalizeCountdown giữ group & repeatYearly
    const aiCd = Cal.ai.normalizeCountdown({ title: "Sinh nhật Lan", targetDate: "2002-09-02", group: "Sinh nhật", repeatYearly: true, color: "#f472b6" });
    assertEqual(aiCd.group, "Sinh nhật", "AI giữ group");
    assertEqual(aiCd.repeatYearly, true, "AI giữ repeatYearly");
  });

  test("4E: Sửa 5 lỗi UI từ QA (Mobile Month Split-View, Hôm nay không trùng nền, Restore Station chỉ ở Cleanup, sticky all-day, Esc search)", function () {
    const css = fs.readFileSync(path.join(ROOT, "css", "styles.css"), "utf8");
    const mobileCss = css.slice(css.indexOf("@media (max-width: 768px)"));

    // 1. Mobile Month Split-View không còn bị min-height: 100% ép .mobile-day-panel về 0px
    assert(/\.month-grid-mobile\s*\{[^}]*min-height\s*:\s*0/.test(mobileCss), ".month-grid-mobile đặt min-height: 0");
    assert(/\.month-grid-mobile\s*\{[^}]*grid-template-rows\s*:\s*auto repeat\(6, minmax\(46px, auto\)\)/.test(mobileCss), ".month-grid-mobile đặt hàng 46px");

    // 2. Ô Hôm nay không được chọn đặt background: transparent để không trùng màu chữ var(--accent)
    assert(/\.month-grid-mobile\s+\.month-cell\.today:not\(\.selected\)\s+\.month-daynum\s*\{[^}]*background\s*:\s*transparent/.test(mobileCss), "ô Hôm nay mobile đặt background: transparent");

    // 3. Hàng Cả ngày và tiêu đề gộp trong .tg-sticky-head, không còn cứng top: 38px
    assert(css.indexOf(".tg-sticky-head") !== -1, "CSS có .tg-sticky-head");
    assert(!/\.tg-allday-row\s*\{[^}]*top\s*:\s*38px/.test(css), "bỏ top: 38px cứng trên .tg-allday-row");

    const env = fresh(EMPTY);
    const { Cal, document } = env;
    Cal.store.createEvent({ title: "Nghỉ lễ", date: "2026-12-31", allDay: true, categoryId: "personal" });
    const box = document.createElement("div");
    Cal.views.renderWeek(box, { currentDate: Cal.date.parseISODate("2026-12-31"), hiddenCategories: [], isMobile: false }, Cal.store.eventsInRange("2026-12-28", "2027-01-03"));
    const sticky = box.querySelector(".tg-sticky-head");
    assert(sticky && sticky.querySelector(".tg-header") && sticky.querySelector(".tg-allday-row"), "renderWeek bọc .tg-header và .tg-allday-row trong .tg-sticky-head");

    // 4. Trạm khôi phục chỉ xuất hiện ở openStorageCleanup, không gắn nhầm vào openNew / openQuick / openAddCategory
    const root = document.createElement("div");
    root.id = "modal-root";
    root.classList.add("hidden");
    document.body.appendChild(root);

    Cal.modal.openNew({ date: "2026-12-31", start: "09:00", end: "10:00" });
    assertEqual(root.querySelector(".restore-station"), null, "openNew không gắn Trạm khôi phục");
    Cal.modal.close();

    Cal.modal.openQuick({ date: "2026-12-31", start: "09:00", end: "10:00", anchorRect: { left: 0, right: 10, top: 0, bottom: 10 }, dateLabel: "31/12" });
    assertEqual(root.querySelector(".restore-station"), null, "openQuick không gắn Trạm khôi phục");
    Cal.modal.close();

    Cal.modal.openStorageCleanup();
    assert(root.querySelector(".restore-station"), "openStorageCleanup vẫn có Trạm khôi phục");
    Cal.modal.close();

    // 5. Mobile search đóng gọn khi bấm Escape
    env.window.innerWidth = 390;
    const hdr = document.getElementById("app-header");
    const searchBtn = document.createElement("button");
    searchBtn.id = "btn-mobile-search";
    const searchInput = document.createElement("input");
    searchInput.id = "search-input";
    hdr.appendChild(searchBtn);
    hdr.appendChild(searchInput);
    document.body.appendChild(hdr);
    Cal.mobile.init({ getView: function () { return "month"; } });
    searchBtn.dispatchEvent({ type: "click" });
    assert(hdr.classList.contains("mobile-search-open"), "đã mở tìm kiếm mobile");
    searchInput.value = "Review";
    searchInput.dispatchEvent({ type: "keydown", key: "Escape", preventDefault: function () {} });
    assert(!hdr.classList.contains("mobile-search-open"), "Esc đóng tìm kiếm mobile");
    assertEqual(searchInput.value, "", "Esc xóa từ khóa tìm kiếm mobile");
    Cal.mobile.destroy();
  });

  test("4E: AI hỗ trợ tạo Thói quen (habits) kèm Hoàn tác, biết ngữ cảnh App và tăng tốc Gemini kèm fallback HTTP 400", async function () {
    const env = fresh(EMPTY);
    const { Cal, sandbox } = env;

    // 1. Prompt chứa ngữ cảnh thói quen & nhóm Sự Kiện sẵn có, phân biệt rõ 5 tính năng
    Cal.store.addHabit({ title: "Chạy bộ", color: "#5fe3a1" });
    Cal.store.addCountdown({ title: "Tuyết", targetDate: "2001-05-12", group: "Gia đình", repeatYearly: true });
    const ctx = Cal.ai.buildContext(new Date(2026, 11, 31, 8, 0));
    assert(ctx.prompt.indexOf("Chạy bộ") !== -1, "prompt liệt kê thói quen hiện có");
    assert(ctx.prompt.indexOf("Gia đình") !== -1, "prompt liệt kê nhóm Sự Kiện hiện có");
    assert(ctx.prompt.indexOf("NEVER put habits into tasks") !== -1, "prompt cấm nhầm Thói quen sang To-Do");

    // 2. normalizeResponse + applyOps + Undo cho habits
    const parsed = Cal.ai.normalizeResponse(JSON.stringify({
      reply: "Đã tạo thói quen đọc sách hằng ngày.",
      habits: [{ title: "  Đọc sách 30 phút  ", color: "#6ea8ff" }]
    }));
    assertEqual(parsed.habits.length, 1, "chuẩn hóa 1 thói quen");
    assertEqual(parsed.tasks.length, 0, "không đẩy vào tasks");
    assertEqual(parsed.total, 1, "total tính cả habits");

    const out = Cal.ai.applyOps(parsed);
    assertEqual(out.habitsCreated, 1, "applyOps tạo 1 thói quen");
    assert(Cal.store.getHabits().some(function (h) { return h.title === "Đọc sách 30 phút"; }), "store lưu thói quen mới");
    assert(out.backupKey && Cal.store.restoreBackup(out.backupKey), "Hoàn tác khôi phục được thói quen vừa tạo");
    assert(!Cal.store.getHabits().some(function (h) { return h.title === "Đọc sách 30 phút"; }), "đã hoàn tác sạch thói quen mới");

    // 3. Gemini chat gửi reasoning_effort='low' + response_format json_object và tự fallback khi gặp HTTP 400
    const sentBodies = [];
    sandbox.fetch = function (_url, init) {
      const body = JSON.parse(init.body);
      sentBodies.push(body);
      if (sentBodies.length === 1) {
        return Promise.resolve({ ok: false, status: 400, json: function () { return Promise.resolve({ error: { message: "unsupported reasoning_effort" } }); } });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: function () { return Promise.resolve({ choices: [{ message: { content: '{"reply":"ok"}' } }] }); }
      });
    };
    const reply = await Cal.ai.chat({ provider: "gemini", apiKey: "test-key" }, [{ role: "user", content: "hi" }]);
    assertEqual(reply, '{"reply":"ok"}', "fallback HTTP 400 thành công");
    assertEqual(sentBodies.length, 2, "gọi 2 lần: 1 lần fast Gemini, 1 lần fallback");
    assertEqual(sentBodies[0].reasoning_effort, "low", "lần đầu gửi reasoning_effort: low");
    assertEqual(sentBodies[0].response_format.type, "json_object", "lần đầu gửi response_format json_object");
    assertEqual(sentBodies[1].reasoning_effort, undefined, "lần fallback bỏ reasoning_effort");
    assertEqual(sentBodies[1].response_format, undefined, "lần fallback bỏ response_format");
  });
};
