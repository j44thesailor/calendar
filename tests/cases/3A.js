// 3A: Hoàn tác mọi nơi (habits, countdowns, tasks) & Trạm khôi phục (listBackups, sync-safe restoreBackup, modal UI).
const fs = require("fs");
const path = require("path");

module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY, fakeDate, createCloud, syncDevice } = t;
  const ROOT = path.resolve(__dirname, "..", "..");

  function captureToasts(Cal) {
    const toasts = [];
    Cal.toast.show = function (msg, o) {
      toasts.push({ msg: msg, o: o || {} });
      return { dismiss: function () {} };
    };
    return toasts;
  }

  function clickEvent() {
    return { type: "click", preventDefault: function () {}, stopPropagation: function () {} };
  }

  // ==================== 1. Habits & Countdowns Undo ====================

  test("3A: xóa thói quen qua UI hiện toast Hoàn tác và khôi phục đủ habit + habitLogs nhiều ngày với updatedAt mới", function () {
    const D = fakeDate(1773000000000);
    const env = fresh(EMPTY, { Date: D });
    const { Cal, document: doc } = env;
    const toasts = captureToasts(Cal);

    const h = Cal.store.addHabit({ title: "Đọc sách 30p", color: "#5fe3a1" });
    const oldUpdatedAt = h.updatedAt;
    Cal.store.toggleHabitLog(h.id, "2026-03-01");
    Cal.store.toggleHabitLog(h.id, "2026-03-02");
    Cal.store.toggleHabitLog(h.id, "2026-03-03");

    const habitsEl = doc.createElement("div");
    habitsEl.id = "habits-list";
    const countdownsEl = doc.createElement("div");
    countdownsEl.id = "countdowns-list";
    doc.body.appendChild(habitsEl);
    doc.body.appendChild(countdownsEl);

    Cal.habits.render(habitsEl, countdownsEl);
    const delBtn = habitsEl.querySelector(".habit-del-btn");
    assert(delBtn, "có nút xóa thói quen");

    D.tick(2000);
    delBtn.dispatchEvent(clickEvent());

    assertEqual(Cal.store.getHabits().length, 0, "đã xóa thói quen");
    assertEqual(Object.keys(Cal.store.getHabitLogs()).length, 0, "đã dọn habitLogs");
    assertEqual(toasts.length, 1, "hiện 1 toast");
    assertEqual(toasts[0].o.actionLabel, "Hoàn tác", "toast có nút Hoàn tác");
    assertEqual(typeof toasts[0].o.onAction, "function", "toast có callback onAction");

    D.tick(2000);
    toasts[0].o.onAction();

    const restored = Cal.store.getHabits();
    assertEqual(restored.length, 1, "khôi phục lại thói quen");
    assertEqual(restored[0].id, h.id, "giữ nguyên id");
    assertEqual(restored[0].title, "Đọc sách 30p", "giữ nguyên tiêu đề");
    assert(restored[0].updatedAt > oldUpdatedAt, "updatedAt mới hơn bản trước khi xóa");

    const logs = Cal.store.getHabitLogs();
    assertEqual(JSON.stringify(Object.keys(logs).sort()), JSON.stringify(["2026-03-01", "2026-03-02", "2026-03-03"]), "khôi phục đủ 3 ngày habitLogs");
    assertEqual(logs["2026-03-01"][0], h.id, "log ngày 1 khớp");
    assertEqual(logs["2026-03-02"][0], h.id, "log ngày 2 khớp");
    assertEqual(logs["2026-03-03"][0], h.id, "log ngày 3 khớp");
    assert(habitsEl.querySelector(".habit-item"), "UI đã vẽ lại thói quen");
  });

  test("3A: xóa đếm ngược qua UI hiện toast Hoàn tác và khôi phục sạch", function () {
    const D = fakeDate(1773000000000);
    const env = fresh(EMPTY, { Date: D });
    const { Cal, document: doc } = env;
    const toasts = captureToasts(Cal);

    const cd = Cal.store.addCountdown({ title: "Thi tốt nghiệp", targetDate: "2026-06-20", color: "#8b7bff" });
    const oldUpdatedAt = cd.updatedAt;

    const habitsEl = doc.createElement("div");
    const countdownsEl = doc.createElement("div");
    doc.body.appendChild(habitsEl);
    doc.body.appendChild(countdownsEl);

    Cal.habits.render(habitsEl, countdownsEl);
    const delBtn = countdownsEl.querySelector(".countdown-del-btn");
    assert(delBtn, "có nút xóa đếm ngược");

    D.tick(1500);
    delBtn.dispatchEvent(clickEvent());

    assertEqual(Cal.store.getCountdowns().length, 0, "đã xóa đếm ngược");
    assertEqual(toasts.length, 1, "hiện 1 toast");
    assertEqual(toasts[0].o.actionLabel, "Hoàn tác", "toast có nút Hoàn tác");

    D.tick(1500);
    toasts[0].o.onAction();

    const restored = Cal.store.getCountdowns();
    assertEqual(restored.length, 1, "khôi phục đếm ngược");
    assertEqual(restored[0].id, cd.id, "đúng id");
    assertEqual(restored[0].targetDate, "2026-06-20", "đúng ngày mục tiêu");
    assert(restored[0].updatedAt > oldUpdatedAt, "updatedAt mới");
    assert(countdownsEl.querySelector(".countdown-card"), "UI vẽ lại thẻ đếm ngược");
  });

  // ==================== 2. Tasks Undo ====================

  test("3A: xóa việc qua UI hiện toast Hoàn tác và khôi phục cả việc lẫn liên kết sự kiện", function () {
    const D = fakeDate(1773000000000);
    const env = fresh(EMPTY, { Date: D });
    const { Cal, document: doc } = env;
    const toasts = captureToasts(Cal);

    const task = Cal.store.addTask({ title: "Nộp báo cáo", durationMin: 45, categoryId: "work" });
    const sched = Cal.store.scheduleTask(task.id, { date: "2026-03-10", start: "09:00", end: "09:45" });
    const oldUpdatedAt = sched.task.updatedAt;

    const tasksEl = doc.createElement("div");
    tasksEl.id = "tasks-list";
    doc.body.appendChild(tasksEl);

    Cal.tasks.render(tasksEl);
    const delBtn = tasksEl.querySelector(".task-del-btn");
    assert(delBtn, "có nút xóa việc");

    D.tick(1500);
    delBtn.dispatchEvent(clickEvent());

    assertEqual(Cal.store.getTasks().length, 0, "đã xóa việc");
    assertEqual(Cal.store.allEvents()[0].taskId, undefined, "gỡ taskId khỏi sự kiện liên kết");
    assertEqual(toasts.length, 1, "hiện 1 toast");
    assertEqual(toasts[0].o.actionLabel, "Hoàn tác", "toast có nút Hoàn tác");

    D.tick(1500);
    toasts[0].o.onAction();

    const restored = Cal.store.getTasks();
    assertEqual(restored.length, 1, "khôi phục việc");
    assertEqual(restored[0].id, task.id, "giữ id");
    assertEqual(restored[0].scheduledEventId, sched.event.id, "khôi phục scheduledEventId");
    assert(restored[0].updatedAt > oldUpdatedAt, "updatedAt mới");
    assertEqual(Cal.store.allEvents()[0].taskId, task.id, "khôi phục taskId trên sự kiện");
    assert(tasksEl.querySelector(".task-item"), "UI vẽ lại công việc");
  });

  // ==================== 3. Cal.store.listBackups() ====================

  test("3A: Cal.store.listBackups trả tối đa 3 bản mới nhất trước, bỏ qua dữ liệu lỗi và đếm đúng", function () {
    const D = fakeDate(1773100000000);
    const env = fresh(EMPTY, { Date: D });
    const { Cal, data } = env;

    assertEqual(typeof Cal.store.listBackups, "function", "có Cal.store.listBackups");
    assertEqual(Cal.store.listBackups().length, 0, "chưa có backup nào");

    const keys = [];
    for (let i = 1; i <= 5; i++) {
      D.tick(60000);
      Cal.store.createEvent({ title: "Ev " + i, date: "2026-03-0" + i, start: "09:00", end: "10:00", categoryId: "work" });
      if (i === 4) {
        Cal.store.addHabit({ title: "Thói quen 1" });
        Cal.store.addTask({ title: "Việc 1" });
      }
      if (i === 5) {
        Cal.store.addCountdown({ title: "Mốc 1", targetDate: "2026-08-01" });
        Cal.store.addCategory({ name: "Sức khỏe", color: "#22c55e" });
      }
      keys.push(Cal.store.backupState());
    }

    // Chèn bản lỗi JSON và bản không phải object để kiểm tra khả năng chịu lỗi
    data["calendar.v1.backup.9999999999999-1"] = "{json-loi";
    data["calendar.v1.backup.9999999999998-1"] = "123";
    data["calendar.v1.backup.9999999999997-1"] = JSON.stringify({ events: "not-array" });

    const list = Cal.store.listBackups();
    assertEqual(list.length, 3, "trả tối đa 3 bản hợp lệ");
    assertEqual(list[0].key, keys[4], "bản mới nhất đứng đầu");
    assertEqual(list[1].key, keys[3], "bản thứ 2");
    assertEqual(list[2].key, keys[2], "bản thứ 3");
    assert(list[0].timestamp > list[1].timestamp && list[1].timestamp > list[2].timestamp, "timestamp giảm dần");

    assertEqual(list[0].eventCount, 5, "bản mới nhất có 5 sự kiện");
    assertEqual(list[0].habitCount, 1, "1 thói quen");
    assertEqual(list[0].taskCount, 1, "1 việc");
    assertEqual(list[0].countdownCount, 1, "1 đếm ngược");
    assertEqual(list[0].categoryCount, 1, "1 danh mục tùy chỉnh");
    assert(list[0].sizeBytes > 0, "sizeBytes > 0");

    assertEqual(list[2].eventCount, 3, "bản thứ 3 có 3 sự kiện");
    assertEqual(list[2].habitCount, 0, "chưa có thói quen ở bản 3");
  });

  // ==================== 4. Two-device sync after Restore Station ====================

  test("3A: đồng bộ 2 máy sau khi khôi phục bằng restoreBackup — dữ liệu sống sót và lan sang máy B", async function () {
    const D = fakeDate(1773200000000);
    const cloud = createCloud();
    const user = { uid: "u-3a", email: "a@test.local" };
    const devA = syncDevice(cloud, EMPTY, { Date: D });
    const devB = syncDevice(cloud, EMPTY, { Date: D });

    devA.login(user);
    devB.login(user);
    await cloud.settle();

    // Máy A tạo sự kiện + thói quen (kèm log) + việc + đếm ngược rồi đồng bộ sang B
    const ev = devA.Cal.store.createEvent({ title: "Họp quan trọng", date: "2026-04-10", start: "09:00", end: "10:00", categoryId: "work" });
    const hab = devA.Cal.store.addHabit({ title: "Thiền sáng" });
    devA.Cal.store.toggleHabitLog(hab.id, "2026-04-10");
    const task = devA.Cal.store.addTask({ title: "Chuẩn bị slide" });
    const cd = devA.Cal.store.addCountdown({ title: "Ra mắt", targetDate: "2026-05-01" });
    const oldEvStamp = ev.updatedAt;
    const oldHabStamp = hab.updatedAt;

    devA.clock.advance(1500);
    await cloud.settle();

    assertEqual(devB.Cal.store.allEvents().length, 1, "B nhận được sự kiện");
    assertEqual(devB.Cal.store.getHabits().length, 1, "B nhận được thói quen");

    // Máy A sao lưu trước khi xóa
    const backupKey = devA.Cal.store.backupState();
    assert(backupKey, "tạo backup thành công");

    // Kịch bản 1: A xóa sự kiện & thói quen rồi đồng bộ sang cloud & B
    D.tick(5000);
    devA.Cal.store.deleteEvent(ev.id);
    devA.Cal.store.deleteHabit(hab.id);
    devA.clock.advance(1500);
    await cloud.settle();

    assertEqual(devA.Cal.store.allEvents().length, 0, "A đã xóa sự kiện");
    assertEqual(devB.Cal.store.allEvents().length, 0, "B cũng đã xóa sự kiện");
    assertEqual(devB.Cal.store.getHabits().length, 0, "B cũng đã xóa thói quen");

    // A khôi phục bản sao lưu và đồng bộ lại
    D.tick(5000);
    assertEqual(devA.Cal.store.restoreBackup(backupKey), true, "A khôi phục backup");
    const restoredEvA = devA.Cal.store.allEvents()[0];
    const restoredHabA = devA.Cal.store.getHabits()[0];
    assert(restoredEvA && restoredEvA.updatedAt > oldEvStamp && restoredEvA.updatedAt >= D.now(), "sự kiện khôi phục có updatedAt mới");
    assert(restoredHabA && restoredHabA.updatedAt > oldHabStamp && restoredHabA.updatedAt >= D.now(), "thói quen khôi phục có updatedAt mới");

    devA.clock.advance(1500);
    await cloud.settle();

    assertEqual(devA.Cal.store.allEvents().length, 1, "A giữ sự kiện sau đồng bộ");
    assertEqual(devA.Cal.store.getHabits().length, 1, "A giữ thói quen sau đồng bộ");
    assertEqual(cloud.get("u-3a").events.length, 1, "cloud có sự kiện khôi phục");
    assertEqual(cloud.get("u-3a").settings.habits.length, 1, "cloud có thói quen khôi phục");
    assertEqual(devB.Cal.store.allEvents().length, 1, "B nhận lại sự kiện khôi phục");
    assertEqual(devB.Cal.store.getHabits().length, 1, "B nhận lại thói quen khôi phục");
    assertEqual(devB.Cal.store.getHabitLogs()["2026-04-10"][0], hab.id, "B nhận lại habitLogs");

    // Kịch bản 2 (căng hơn): A ngoại tuyến (syncBase vẫn chứa updatedAt cũ của ev/hab),
    // B xóa ev & hab lên cloud; A khôi phục backup rồi lên mạng -> fresh updatedAt phải thắng lệnh xóa của B!
    const backupKey2 = devA.Cal.store.backupState();
    const stampBeforeOffline = devA.Cal.store.allEvents()[0].updatedAt;
    devA.offline();

    D.tick(5000);
    devB.Cal.store.deleteEvent(ev.id);
    devB.Cal.store.deleteHabit(hab.id);
    devB.clock.advance(1500);
    await cloud.settle();
    assertEqual(cloud.get("u-3a").events.length, 0, "cloud đã xóa bởi B");
    assertEqual(cloud.get("u-3a").settings.habits.length, 0, "cloud đã xóa thói quen bởi B");

    D.tick(5000);
    assertEqual(devA.Cal.store.restoreBackup(backupKey2), true, "A khôi phục khi offline");
    assert(devA.Cal.store.allEvents()[0].updatedAt > stampBeforeOffline, "updatedAt vượt mốc trong syncBase");

    devA.online();
    devA.clock.advance(1500);
    await cloud.settle();

    assertEqual(devA.Cal.store.allEvents().length, 1, "A không bị lệnh xóa của B xóa ngược");
    assertEqual(devA.Cal.store.getHabits().length, 1, "A giữ thói quen không bị xóa ngược");
    assertEqual(cloud.get("u-3a").events.length, 1, "cloud giữ sự kiện khôi phục");
    assertEqual(cloud.get("u-3a").settings.habits.length, 1, "cloud giữ thói quen khôi phục");
    assertEqual(devB.Cal.store.allEvents().length, 1, "B cũng nhận lại sự kiện");
    assertEqual(devB.Cal.store.getHabits().length, 1, "B cũng nhận lại thói quen");
    assertEqual(devB.Cal.store.getTasks()[0].id, task.id, "task còn nguyên");
    assertEqual(devB.Cal.store.getCountdowns()[0].id, cd.id, "countdown còn nguyên");
  });

  // ==================== 5. Modal Restore Station UI & longestFunction ====================

  test("3A: openStorageCleanup hiển thị Trạm khôi phục, khôi phục backup và Hoàn tác qua toast", function () {
    const D = fakeDate(1773300000000);
    const env = fresh(EMPTY, { Date: D });
    const { Cal, document: doc } = env;
    const toasts = captureToasts(Cal);

    const root = doc.createElement("div");
    root.id = "modal-root";
    root.classList.add("hidden");
    doc.body.appendChild(root);

    // 1. Khi chưa có backup nào
    Cal.modal.openStorageCleanup();
    const emptyStation = root.querySelector(".restore-station");
    assert(emptyStation, "có khu vực Trạm khôi phục");
    assert(emptyStation.querySelector(".restore-station-title").textContent.indexOf("Trạm khôi phục") !== -1, "có tiêu đề Trạm khôi phục");
    assert(emptyStation.textContent.indexOf("Chưa có bản sao lưu tự động nào") !== -1 ||
      emptyStation.querySelector(".restore-station-empty").textContent.indexOf("Chưa có bản sao lưu tự động nào") !== -1, "hiện thông báo rỗng");
    Cal.modal.close();

    // 2. Tạo 4 backup (chỉ giữ 3 bản gần nhất)
    for (let i = 1; i <= 4; i++) {
      D.tick(120000);
      Cal.store.createEvent({ title: "Lịch " + i, date: "2026-04-0" + i, start: "09:00", end: "10:00", categoryId: "work" });
      if (i === 4) Cal.store.addHabit({ title: "Uống nước" });
      Cal.store.backupState();
    }
    const oldStamp = Cal.store.allEvents()[0].updatedAt;

    // Xóa sạch dữ liệu hiện tại
    Cal.store.allEvents().forEach(function (e) { Cal.store.deleteEvent(e.id); });
    Cal.store.getHabits().forEach(function (h) { Cal.store.deleteHabit(h.id); });
    assertEqual(Cal.store.allEvents().length, 0, "đã xóa hết sự kiện");
    assertEqual(Cal.store.getHabits().length, 0, "đã xóa hết thói quen");

    D.tick(5000);
    Cal.modal.openStorageCleanup();
    const items = root.querySelectorAll(".restore-station-item");
    assertEqual(items.length, 3, "hiển thị đúng 3 bản sao lưu gần nhất");

    const firstTimeText = items[0].querySelector(".restore-station-time").textContent;
    assert(/^\d{2}:\d{2} · \d{2}\/\d{2}\/\d{4}$/.test(firstTimeText), "định dạng giờ/ngày Việt Nam: " + firstTimeText);
    const firstMetaText = items[0].querySelector(".restore-station-meta").textContent;
    assert(firstMetaText.indexOf("4 sự kiện") !== -1, "hiển thị số sự kiện: " + firstMetaText);
    assert(firstMetaText.indexOf("Life OS") !== -1, "hiển thị số mục Life OS khi > 0: " + firstMetaText);

    const restoreBtn = items[0].querySelector("button[data-backup-key]");
    assert(restoreBtn, "có nút Khôi phục kèm data-backup-key");
    assertEqual(restoreBtn.textContent, "Khôi phục", "nhãn nút Khôi phục");

    // Bấm Khôi phục
    restoreBtn.dispatchEvent(clickEvent());
    assert(root.classList.contains("hidden"), "đóng hộp thoại sau khi khôi phục");
    assertEqual(Cal.store.allEvents().length, 4, "khôi phục đủ 4 sự kiện");
    assertEqual(Cal.store.getHabits().length, 1, "khôi phục đủ thói quen");
    assert(Cal.store.allEvents()[0].updatedAt > oldStamp, "updatedAt được làm mới khi khôi phục từ Trạm khôi phục");

    assertEqual(toasts.length, 1, "hiện toast thành công");
    assertEqual(toasts[0].o.type, "success", "loại success");
    assertEqual(toasts[0].o.timeout, 15000, "timeout 15000ms");
    assertEqual(toasts[0].o.actionLabel, "Hoàn tác", "có nút Hoàn tác");

    // Bấm Hoàn tác trên toast -> trở về trạng thái rỗng trước khi khôi phục
    toasts[0].o.onAction();
    assertEqual(Cal.store.allEvents().length, 0, "Hoàn tác đưa sự kiện về 0");
    assertEqual(Cal.store.getHabits().length, 0, "Hoàn tác đưa thói quen về 0");
  });

  test("3A: static — hàm dài nhất trong js/modal.js vẫn <= 200 dòng", function () {
    const modalSrc = fs.readFileSync(path.join(ROOT, "js", "modal.js"), "utf8");
    const lines = modalSrc.split(/\r?\n/);
    let best = { name: "", lines: 0 };
    lines.forEach(function (l, i) {
      const m = /^( *)(?:async )?function (\w+)\(/.exec(l);
      if (!m || /\}\s*$/.test(l)) return;
      const end = lines.findIndex(function (x, j) { return j > i && x.indexOf(m[1] + "}") === 0; });
      if (end - i + 1 > best.lines) best = { name: m[2], lines: end - i + 1 };
    });
    assert(best.lines > 0 && best.lines <= 200, "hàm dài nhất trong js/modal.js là " + best.name + " (" + best.lines + " dòng), phải <= 200");
  });
};
