// P0-2: máy A mất mạng nhưng vẫn mở tab; máy B ghi thêm. A có mạng lại thì không được xóa phần của B.
module.exports = function (t) {
  const { test, assert, assertEqual, createCloud, syncDevice, EMPTY } = t;
  const USER = { uid: "u1", displayName: "An", email: "an@x.test", photoURL: "" };
  const ev = function (title) { return { title: title, date: "2026-03-03", start: "09:00", end: "10:00", categoryId: "work", description: "" }; };
  const titles = function (events) { return events.map(function (e) { return e.title; }).sort().join(","); };

  test.knownFailing("P0-2: hai máy cùng mở, một máy offline rồi online lại → không mất bản ghi của máy kia", async function () {
    const cloud = createCloud();
    const a = syncDevice(cloud, EMPTY);
    a.Cal.store.createEvent(ev("gốc"));
    a.login(USER);
    await cloud.settle();
    const b = syncDevice(cloud, EMPTY);
    b.login(USER);
    await cloud.settle();
    assertEqual(titles(b.Cal.store.allEvents()), "gốc", "B nhận dữ liệu ban đầu");

    a.offline();
    a.Cal.store.createEvent(ev("A offline"));
    a.clock.advance(1000);
    for (let i = 1; i <= 5; i++) b.Cal.store.createEvent(ev("B" + i));
    b.Cal.store.addHabit({ title: "Uống nước" });
    b.clock.advance(1000);
    await cloud.settle();
    a.online();
    for (let i = 0; i < 4; i++) { a.clock.advance(5000); b.clock.advance(5000); await cloud.settle(); }

    const want = "A offline,B1,B2,B3,B4,B5,gốc";
    assertEqual(titles(cloud.get("u1").events), want, "cloud đủ 7 sự kiện");
    assertEqual(cloud.get("u1").settings.habits.length, 1, "cloud còn thói quen của B");
    [a, b].forEach(function (d, i) {
      assertEqual(titles(d.Cal.store.allEvents()), want, "máy " + "AB"[i] + " đủ 7 sự kiện");
      assertEqual(d.Cal.store.getHabits().length, 1, "máy " + "AB"[i] + " còn thói quen");
    });
  });
};
