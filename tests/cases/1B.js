module.exports = function (t) {
  const { test, assertEqual, createCloud, syncDevice, EMPTY, fresh } = t;
  test("1B: 500 lượt đan xen ngẫu nhiên trên 3 máy không mất bản ghi", async function () {
    const cloud = createCloud();
    const devices = [0, 1, 2].map(() => syncDevice(cloud, EMPTY));
    for (const d of devices) { d.login({ uid: "u" }); await cloud.settle(); }
    let seed = 1287;
    function rand(n) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor(seed * n / 4294967296);
    }
    const expected = [];
    for (let i = 0; i < 500; i++) {
      const d = devices[rand(3)];
      if (rand(6) === 0) d.offline();
      const title = "event-" + i;
      expected.push(title);
      d.Cal.store.createEvent({ title, date: "2026-03-03", start: "09:00", end: "10:00", categoryId: "work", description: "" });
      if (rand(4) === 0) d.online();
      if (rand(8) === 0) {
        devices.forEach(x => x.clock.advance(1100));
        await cloud.settle();
      }
    }
    devices.forEach(d => d.online());
    for (let i = 0; i < 4; i++) {
      devices.forEach(d => d.clock.advance(5000));
      await cloud.settle();
    }
    const want = expected.sort().join(",");
    const titles = events => events.map(e => e.title).sort().join(",");
    assertEqual(titles(cloud.get("u").events), want, "cloud đủ 500 sự kiện");
    devices.forEach(d => assertEqual(titles(d.Cal.store.allEvents()), want, "mỗi máy hội tụ"));
  });

  test("1B: xóa/sửa, cùng sửa, cộng Focus và gộp đánh dấu thói quen khi chạy lại transaction", function () {
    const { merge3, buildSyncBase } = fresh(EMPTY).Cal.sync;
    const day = "2026-03-03";
    const rec = (id, updatedAt) => ({ id, title: id + updatedAt, updatedAt });
    const data = (events, minutes, logs) => ({ events, settings: {
      habits: [rec("a", 1), rec("b", 1)], habitLogs: { [day]: logs }, focusMinutesByDate: { [day]: minutes }
    } });
    const base = buildSyncBase("u", data([rec("x", 1), rec("y", 1), rec("z", 1)], 0, ["a"]));
    const local = data([rec("y", 3)], 25, []);
    const remote = data([rec("x", 2), rec("y", 2), rec("z", 1)], 50, ["a", "b"]);
    const result = merge3(base, local, remote);
    assertEqual(JSON.stringify(merge3(base, local, remote)), JSON.stringify(result));
    assertEqual(result.conflicts, 1);
    assertEqual(result.payload.events.map(e => e.title).sort().join(","), "x2,y3");
    assertEqual(result.payload.settings.focusMinutesByDate[day], 75);
    assertEqual(result.payload.settings.habitLogs[day].join(","), "b");
  });
};
