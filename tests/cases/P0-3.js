// P0-3: đổi sang tài khoản khác mà cloud của họ do app cũ ghi (thiếu habits, tasks…) → dữ liệu người trước không được chảy sang.
module.exports = function (t) {
  const { test, assert, assertEqual, createCloud, syncDevice, EMPTY } = t;
  const A = { uid: "uA", displayName: "An", email: "an@x.test", photoURL: "" };
  const B = { uid: "uB", displayName: "Bình", email: "binh@x.test", photoURL: "" };

  test.knownFailing("P0-3: đổi tài khoản với cloud thiếu trường Life OS → không lộ dữ liệu của tài khoản trước", async function () {
    const cloud = createCloud();
    cloud.put("uB", {
      schemaVersion: 1, settings: { hiddenCategories: [] },
      events: [{ id: "b1", title: "của Bình", date: "2026-03-02", start: "09:00", end: "10:00", categoryId: "work", description: "", createdAt: 1, updatedAt: 1, recurrence: null }]
    });
    const d = syncDevice(cloud, EMPTY);
    const S = d.Cal.store;
    const habit = S.addHabit({ title: "Bí mật của An" });
    S.toggleHabitLog(habit.id, "2026-03-01");
    S.addTask({ title: "Việc của An" });
    S.addCountdown({ title: "Mốc của An", targetDate: "2026-05-01" });
    S.addCategory({ name: "Nhà An", color: "#112233" });
    S.logFocusMinutes("2026-03-01", 25);
    d.login(A);
    await cloud.settle();
    await d.ctl.signOut();
    d.login(B);
    await cloud.settle();

    S.updateEvent("b1", { title: "Bình sửa" });
    d.clock.advance(1000);
    await cloud.settle();
    const doc = cloud.get("uB");
    assertEqual(doc.events[0].title, "Bình sửa", "bản sửa của Bình đã lên cloud");
    assert(JSON.stringify(doc).indexOf("An") === -1, "cloud của Bình không chứa dữ liệu của An");
    assertEqual(Object.keys(doc.settings.habitLogs).length, 0, "không có nhật ký thói quen của An");
    assertEqual(Object.keys(doc.settings.focusMinutesByDate).length, 0, "không có phút tập trung của An");
    assertEqual(S.getHabits().length + S.getTasks().length + S.getCountdowns().length, 0, "máy không còn dữ liệu của An");
    assertEqual(cloud.get("uA").settings.habits.length, 1, "cloud của An còn nguyên");
  });
};
