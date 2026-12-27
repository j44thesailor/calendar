// Tự kiểm tra harness: cloud giả, hai tab, quota, chia phần, múi giờ.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, freshTabs, fakeDate, createCloud, tick, runner, EMPTY } = t;
  const payload = function (ids) { return { schemaVersion: 1, settings: {}, events: ids.map(function (id) { return { id: id }; }) }; };
  const ids = function (doc) { return doc.events.map(function (e) { return e.id; }).join(","); };
  const rejects = function (p, code) { return p.then(function () { throw new Error("phải reject " + code); }, function (e) { assertEqual(e.code, code, "mã lỗi"); }); };
  const append = function (id) { return function (r) { return payload((r ? r.events.map(function (e) { return e.id; }) : []).concat(id)); }; };

  test("0B: transactDoc gọi lại mergeFn khi có xung đột, kết quả gồm cả hai bên", async function () {
    const cloud = createCloud();
    cloud.put("u", payload(["goc"]));
    cloud.conflictNext(function () { cloud.put("u", payload(["goc", "may-khac"])); });
    const seen = [];
    const res = await cloud.backend().transactDoc("u", function (r) { seen.push(ids(r)); return append("toi")(r); });
    assertEqual(seen.join(" / "), "goc / goc,may-khac", "gọi lại với bản mới");
    assertEqual(ids(cloud.get("u")), "goc,may-khac,toi", "không mất bên nào");
    assertEqual(res.wrote + " " + ids(res.data), "true goc,may-khac,toi", "kết quả trả về");
  });

  test("0B: transactDoc — chưa có tài liệu, không ghi, mergeFn ném lỗi, xung đột mãi, mất mạng", async function () {
    const cloud = createCloud();
    const b = cloud.backend();
    let first;
    await b.transactDoc("u", function (r) { first = r; return payload(["a"]); });
    assertEqual(first, null, "chưa có tài liệu → null");
    const none = await b.transactDoc("u", function () { return null; });
    assertEqual(none.wrote + " " + ids(none.data), "false a", "trả null → không ghi");
    assertEqual(cloud.stats.commits, 1, "đúng một lần ghi");
    await rejects(b.transactDoc("u", function () { throw Object.assign(new Error("x"), { code: "too_large" }); }), "too_large");
    let n = 0;
    cloud.conflictNext(function () { cloud.put("u", payload(["x" + (++n)])); }, 5);
    await rejects(b.transactDoc("u", append("toi")), "aborted");
    assertEqual(ids(cloud.get("u")), "x5", "hết lượt thử → không ghi");
    b.setOnline(false);
    await rejects(b.transactDoc("u", append("toi")), "unavailable");
  });

  test("0B: cloud giả từ chối đúng những gì Firestore/rules từ chối", async function () {
    const b = createCloud().backend();
    await rejects(b.writeDoc("u", Object.assign(payload([]), { la: 1 })), "permission-denied");
    await rejects(b.writeDoc("u", { schemaVersion: 1, settings: { a: undefined }, events: [] }), "invalid-argument");
    await rejects(b.writeDoc("u", { schemaVersion: 1, settings: {}, events: [{ id: "a", x: [[1]] }] }), "invalid-argument");
  });

  test("0B: snapshot chỉ tới máy đang online và gộp các bản trung gian", async function () {
    const cloud = createCloud();
    const a = cloud.backend(), b = cloud.backend();
    const got = [];
    b.subscribeDoc("u", function (s) { got.push(s.exists ? ids(s.data) : "-"); });
    await cloud.settle();
    b.setOnline(false);
    await a.transactDoc("u", append("1"));
    await a.transactDoc("u", append("2"));
    await cloud.settle();
    assertEqual(got.join(" "), "-", "offline không nhận");
    b.setOnline(true);
    await cloud.settle();
    assertEqual(got.join(" "), "- 1,2", "online nhận bản mới nhất");
  });

  test("0B: chế độ manual cho test tự chọn thứ tự đan xen", async function () {
    const cloud = createCloud({ manual: true });
    const a = cloud.backend(), b = cloud.backend();
    const pa = a.transactDoc("u", append("a")), pb = b.transactDoc("u", append("b"));
    cloud.run(0); cloud.run(0);              // cả hai cùng đọc bản rỗng
    await cloud.settle();
    await Promise.all([pa, pb]);
    assertEqual(ids(cloud.get("u")), "a,b", "máy ghi sau phải đọc lại");
    assertEqual(cloud.stats.attempts, 3, "một lần phải thử lại");
  });

  test("0B: hai tab chung localStorage, sự kiện storage chỉ tới tab kia sau deliver()", function () {
    const pair = freshTabs(2, EMPTY);
    const [one, two] = pair.tabs;
    one.Cal.store.createEvent({ title: "tab 1", date: "2026-03-03", start: "09:00", end: "10:00", categoryId: "work", description: "" });
    assertEqual(two.Cal.store.allEvents().length, 0, "chưa giao");
    pair.deliver();
    assertEqual(two.Cal.store.allEvents()[0].title, "tab 1", "tab 2 đã nạp lại");
    one.closeTab();
    two.Cal.store.setSyncMeta({ dirty: true });
    assertEqual(one.Cal.store.getSyncMeta().dirty, true, "cùng một bộ nhớ");
  });

  test("0B: quota theo ký tự chặn đúng ngưỡng và giữ giá trị cũ", function () {
    const env = fresh({ "calendar.v1": EMPTY, k: "1234" });
    env.localStorage.quotaChars = env.localStorage.usedChars() + 2;
    env.localStorage.setItem("k", "123456");
    let name = "";
    try { env.localStorage.setItem("k", "1234567"); } catch (e) { name = e.name; }
    assertEqual(name, "QuotaExceededError", "vượt 1 ký tự là lỗi");
    assertEqual(env.localStorage.getItem("k"), "123456", "giá trị cũ còn nguyên");
  });

  test("0B: fakeDate điều khiển được Date.now() trong store", function () {
    const D = fakeDate(new Date(2026, 2, 3, 12).getTime());
    const env = fresh(EMPTY, { Date: D });
    const h = env.Cal.store.addHabit({ title: "a" });
    D.tick(5000);
    assertEqual(env.Cal.store.updateHabit(h.id, { title: "b" }).updatedAt - h.updatedAt, 5000, "updatedAt theo đồng hồ giả");
  });

  test("0B: chia phần không rơi, không trùng test", function () {
    const names = ["PixelWorld: every scene × 4 seasons × light/dark"];
    for (let i = 0; i < 400; i++) names.push("test " + i);
    [1, 2, 3, 4, 7].forEach(function (total) {
      const shards = Array.from({ length: total }, function (_, i) { return runner.makeSharder(i, total); });
      names.forEach(function (n) { assertEqual(shards.filter(function (f) { return f(n); }).length, 1, n + " / " + total + " phần"); });
    });
  });

  test("0B: assertTimeZone báo lỗi khi TZ không có hiệu lực", function () {
    const other = runner.TZS.find(function (z) { return runner.canonicalTz(z) !== Intl.DateTimeFormat().resolvedOptions().timeZone; });
    let msg = "";
    try { runner.assertTimeZone(other); } catch (e) { msg = e.message; }
    assert(msg.indexOf("TZ không có hiệu lực") === 0, "phải báo lỗi, không pass giả");
  });
};
