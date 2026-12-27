// P0-4: file Xuất JSON phải khôi phục được toàn bộ dữ liệu trên máy trắng, qua đúng nút Xuất và ô Nhập của app.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, startApp, EMPTY } = t;

  function exportFile(env) {
    env.document.getElementById("btn-export").dispatchEvent({ type: "click" });
    assertEqual(env.exported.length, 1, "đã xuất một file");
    return env.exported[0];
  }
  function importFile(env, text, buttonPrefix) {
    const input = env.document.getElementById("btn-import");
    input.files = [{ name: "calendar-backup.json", size: text.length, text: text }];
    input.dispatchEvent({ type: "change" });
    const btn = env.document.getElementById("modal-root").querySelectorAll("button").find(function (b) { return b.textContent.indexOf(buttonPrefix) === 0; });
    assert(btn, "hộp Nhập JSON có nút " + buttonPrefix);
    btn.dispatchEvent({ type: "click" });
    assertEqual(env.document._listenerErrors.map(String).join(), "", "không có lỗi trong listener");
  }

  ["Gộp", "Thay thế"].forEach(function (button) {
    test.knownFailing("P0-4: xuất JSON rồi nhập (" + button + ") trên máy trắng khôi phục đủ mọi loại dữ liệu", function () {
      const src = startApp(fresh(EMPTY));
      const S = src.Cal.store;
      const cat = S.addCategory({ name: "Gia đình", color: "#ff8800" });
      S.createEvent({ title: "Họp", date: "2026-03-02", start: "09:00", end: "10:00", categoryId: "work", description: "" });
      S.createEvent({ title: "Ăn tối", date: "2026-03-02", start: "18:00", end: "19:00", categoryId: cat.id, description: "" });
      const habit = S.addHabit({ title: "Đọc sách" });
      S.toggleHabitLog(habit.id, "2026-03-01");
      S.addTask({ title: "Mua quà" });
      S.addCountdown({ title: "Nghỉ lễ", targetDate: "2026-04-30" });
      S.logFocusMinutes("2026-03-01", 50);

      const dst = startApp(fresh(EMPTY));
      importFile(dst, exportFile(src), button);
      const sig = function (env) { return env.Cal.sync.signature(env.Cal.store.getSyncPayload()); };
      assertEqual(dst.Cal.store.allEvents().length, 2, "đủ 2 sự kiện");
      assertEqual(sig(dst), sig(src), "dữ liệu sau khi nhập giống hệt máy gốc");
    });
  });
};
