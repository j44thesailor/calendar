// 2B: Sync nhẹ — bỏ qua notify("pref") và cache chữ ký cục bộ theo syncRevision.
module.exports = function (t) {
  const { test, assert, assertEqual, createCloud, syncDevice, fresh, mkClock, EMPTY } = t;
  const USER = { uid: "u2b", displayName: "An", email: "an@x.test", photoURL: "" };

  function ev(title, extra) {
    return Object.assign({
      title: title,
      date: "2026-03-03",
      start: "09:00",
      end: "10:00",
      categoryId: "work",
      description: ""
    }, extra || {});
  }

  function spySync(d) {
    const counts = { sig: 0, payload: 0, meta: 0 };
    const origSig = d.Cal.sync.signature;
    const origPayload = d.Cal.store.getSyncPayload;
    const origMeta = d.Cal.store.setSyncMeta;
    d.Cal.sync.signature = function (p) {
      counts.sig++;
      return origSig.apply(this, arguments);
    };
    d.Cal.store.getSyncPayload = function () {
      counts.payload++;
      return origPayload.apply(this, arguments);
    };
    d.Cal.store.setSyncMeta = function () {
      counts.meta++;
      return origMeta.apply(this, arguments);
    };
    return {
      counts: counts,
      reset: function () { counts.sig = 0; counts.payload = 0; counts.meta = 0; },
      restore: function () {
        d.Cal.sync.signature = origSig;
        d.Cal.store.getSyncPayload = origPayload;
        d.Cal.store.setSyncMeta = origMeta;
      }
    };
  }

  test("2B: đổi mọi tùy chọn máy (pref) gọi 0 lần signature, 0 lần getSyncPayload, 0 lần setSyncMeta và 0 lần ghi cloud", async function () {
    const cloud = createCloud();
    const d = syncDevice(cloud, EMPTY);
    d.Cal.store.createEvent(ev("Gốc"));
    d.login(USER);
    await cloud.settle();
    assertEqual(d.ctl.getStatus(), "synced", "đã đồng bộ xong ban đầu");

    const spy = spySync(d);
    const writesBefore = d.backend.writes.length;

    d.Cal.store.setSettings({ theme: "light" });
    d.Cal.store.setSettings({ view: "week" });
    d.Cal.store.setSettings({ sidebarCollapsed: true });
    d.Cal.store.setSettings({ hourHeight: 60 });
    d.Cal.store.setSettings({ showLunar: false });
    d.Cal.store.setSettings({ soundSfx: false });
    d.Cal.store.setSettings({ seasonMode: "winter" });
    d.Cal.store.setSettings({ pixelScene: "rain" });
    d.Cal.store.setSettings({ pixelCustomBgId: "custom-bg-1" });
    d.Cal.store.setSidebarCollapsed(false);

    d.clock.advance(2500);
    await cloud.settle();

    assertEqual(spy.counts.sig, 0, "đổi pref khi đang đăng nhập không được gọi signature()");
    assertEqual(spy.counts.payload, 0, "đổi pref khi đang đăng nhập không được gọi getSyncPayload()");
    assertEqual(spy.counts.meta, 0, "đổi pref khi đang đăng nhập không được đụng setSyncMeta()");
    assertEqual(d.backend.writes.length, writesBefore, "đổi pref không được ghi lên cloud");
    assertEqual(d.ctl.getStatus(), "synced", "trạng thái giữ nguyên synced");

    // Khi đã đăng xuất (syncMeta vẫn còn uid cũ): đổi pref cũng không tính signature hay đánh dấu dirty
    await d.ctl.signOut();
    spy.reset();
    d.Cal.store.setSettings({ theme: "dark", view: "month", hourHeight: 48, showLunar: true });
    assertEqual(spy.counts.sig, 0, "đổi pref khi đăng xuất không được gọi signature()");
    assertEqual(spy.counts.payload, 0, "đổi pref khi đăng xuất không được gọi getSyncPayload()");
    assertEqual(spy.counts.meta, 0, "đổi pref khi đăng xuất không được gọi setSyncMeta()");
    assertEqual(d.Cal.store.getSyncMeta().dirty, false, "đổi pref khi đăng xuất không đánh dấu dirty");
    spy.restore();
  });

  test("2B: kiểm tra đồng bộ lặp lại ở cùng syncRevision dùng lại cache, không tính lại signature", async function () {
    const cloud = createCloud();
    const d = syncDevice(cloud, EMPTY);
    d.Cal.store.createEvent(ev("Sẵn có"));
    d.login(USER);
    await cloud.settle();

    const spy = spySync(d);
    const revBefore = d.Cal.store.getSyncRevision();

    // Tạo sự kiện mới → syncRevision tăng đúng 1, onStoreChange chỉ tính payload + signature đúng 1 lần
    d.Cal.store.createEvent(ev("Mới"));
    assertEqual(d.Cal.store.getSyncRevision(), revBefore + 1, "syncRevision tăng 1");
    assertEqual(spy.counts.payload, 1, "onStoreChange chỉ gọi getSyncPayload() 1 lần");
    assertEqual(spy.counts.sig, 1, "onStoreChange chỉ gọi signature() 1 lần");

    // Khi flush() chạy ở cùng syncRevision: refreshDirty(), flush() và pushDone()->settle() dùng lại cache cục bộ
    d.clock.advance(1000);
    await cloud.settle();
    assertEqual(d.Cal.store.getSyncRevision(), revBefore + 1, "syncRevision chưa đổi khi chỉ đẩy bản cục bộ");
    assertEqual(spy.counts.payload, 1, "suốt chu trình create -> flush -> settle chỉ gọi getSyncPayload() 1 lần");
    assertEqual(d.ctl.getStatus(), "synced", "đẩy xong chuyển synced");

    // Ở cùng syncRevision: đăng xuất rồi đăng nhập lại cùng phiên hoặc bật/tắt mạng không tính lại local payload/signature
    spy.reset();
    d.offline();
    d.online();
    d.clock.advance(2000);
    await cloud.settle();
    assertEqual(spy.counts.payload, 0, "kiểm tra lại ở cùng syncRevision không gọi getSyncPayload()");
    assertEqual(spy.counts.sig, 0, "kiểm tra lại ở cùng syncRevision không gọi signature()");
    spy.restore();
  });

  test("2B: thao tác đồng bộ (createEvent, toggleHabitLog, setHiddenCategories) tăng revision, tính chữ ký 1 lần và đẩy bình thường", async function () {
    const cloud = createCloud();
    const d = syncDevice(cloud, EMPTY);
    const habit = d.Cal.store.addHabit({ title: "Đọc sách" });
    d.login(USER);
    await cloud.settle();

    const spy = spySync(d);

    // 1. createEvent
    let rev = d.Cal.store.getSyncRevision();
    d.Cal.store.createEvent(ev("Họp sáng"));
    assertEqual(d.Cal.store.getSyncRevision(), rev + 1, "createEvent tăng syncRevision");
    assertEqual(spy.counts.payload, 1, "createEvent gọi getSyncPayload() 1 lần");
    assertEqual(spy.counts.sig, 1, "createEvent gọi signature() 1 lần");
    assertEqual(d.Cal.store.getSyncMeta().dirty, true, "createEvent đánh dấu dirty");
    d.clock.advance(1000);
    await cloud.settle();
    assertEqual(spy.counts.payload, 1, "flush createEvent dùng lại payload đã cache");
    assertEqual(cloud.get(USER.uid).events.length, 1, "cloud đã nhận sự kiện mới");
    assertEqual(d.ctl.getStatus(), "synced", "đồng bộ xong sau createEvent");

    // 2. toggleHabitLog
    spy.reset();
    rev = d.Cal.store.getSyncRevision();
    d.Cal.store.toggleHabitLog(habit.id, "2026-03-03");
    assertEqual(d.Cal.store.getSyncRevision(), rev + 1, "toggleHabitLog tăng syncRevision");
    assertEqual(spy.counts.payload, 1, "toggleHabitLog gọi getSyncPayload() 1 lần");
    assertEqual(spy.counts.sig, 1, "toggleHabitLog gọi signature() 1 lần");
    assertEqual(d.Cal.store.getSyncMeta().dirty, true, "toggleHabitLog đánh dấu dirty");
    d.clock.advance(1000);
    await cloud.settle();
    assertEqual(spy.counts.payload, 1, "flush toggleHabitLog dùng lại payload đã cache");
    assertEqual(cloud.get(USER.uid).settings.habitLogs["2026-03-03"].join(","), habit.id, "cloud đã nhận habitLog");

    // 3. setHiddenCategories
    spy.reset();
    rev = d.Cal.store.getSyncRevision();
    d.Cal.store.setHiddenCategories(["study"]);
    assertEqual(d.Cal.store.getSyncRevision(), rev + 1, "setHiddenCategories tăng syncRevision");
    assertEqual(spy.counts.payload, 1, "setHiddenCategories gọi getSyncPayload() 1 lần");
    assertEqual(spy.counts.sig, 1, "setHiddenCategories gọi signature() 1 lần");
    assertEqual(d.Cal.store.getSyncMeta().dirty, true, "setHiddenCategories đánh dấu dirty");
    d.clock.advance(1000);
    await cloud.settle();
    assertEqual(spy.counts.payload, 1, "flush setHiddenCategories dùng lại payload đã cache");
    assertEqual(cloud.get(USER.uid).settings.hiddenCategories.join(","), "study", "cloud đã nhận hiddenCategories");
    assertEqual(d.ctl.getStatus(), "synced", "trạng thái synced sau cả 3 thao tác");
    spy.restore();
  });

  test("2B: nhận snapshot từ máy khác không tính thừa chữ ký cục bộ, cập nhật cache sau applyRemoteState và không echo push", async function () {
    const cloud = createCloud();
    const a = syncDevice(cloud, EMPTY);
    const b = syncDevice(cloud, EMPTY);
    a.Cal.store.createEvent(ev("Ban đầu"));
    a.login(USER);
    await cloud.settle();
    b.login(USER);
    await cloud.settle();
    assertEqual(b.Cal.store.allEvents().length, 1, "B đã có bản đầu");

    const spyB = spySync(b);
    const bWritesBefore = b.backend.writes.length;
    const bRevBefore = b.Cal.store.getSyncRevision();

    // Máy A tạo thêm sự kiện và đẩy lên cloud → B nhận live snapshot
    a.Cal.store.createEvent(ev("Từ máy A"));
    a.clock.advance(1000);
    await cloud.settle();

    assertEqual(b.Cal.store.allEvents().length, 2, "B đã áp sự kiện từ A");
    assert(b.Cal.store.getSyncRevision() > bRevBefore, "applyRemoteState tăng syncRevision trên B");
    // Trước applyRemoteState dùng lại localCache (0 lần getSyncPayload); sau applyRemoteState chỉ đọc đúng 1 lần cho revision mới
    assertEqual(spyB.counts.payload, 1, "B chỉ gọi getSyncPayload() đúng 1 lần (sau applyRemoteState)");
    // signature() trên B: 1 cho snap.data, 1 cho m.payload, 1 cho state mới sau applyRemoteState (không tính thừa cho local cũ hay cloud lần 2)
    assertEqual(spyB.counts.sig, 3, "B không tính thừa signature cho local cũ hoặc cloud");

    // Chờ quá debounce: không echo push
    b.clock.advance(3000);
    await cloud.settle();
    assertEqual(b.backend.writes.length, bWritesBefore, "B không được echo push sau khi nhận snapshot");
    assertEqual(b.ctl.getStatus(), "synced", "B ở trạng thái synced");

    // Đổi pref trên B ngay sau applyRemoteState: 0 lần payload/signature
    spyB.reset();
    b.Cal.store.setSettings({ theme: "light", view: "day" });
    assertEqual(spyB.counts.payload, 0, "đổi pref sau applyRemoteState không gọi getSyncPayload()");
    assertEqual(spyB.counts.sig, 0, "đổi pref sau applyRemoteState không gọi signature()");

    // Sửa thật trên B: cache cập nhật đúng nên nhận ra thay đổi và đẩy ngược sang A
    b.Cal.store.createEvent(ev("Từ máy B"));
    assertEqual(spyB.counts.payload, 1, "sửa mới trên B tính lại payload 1 lần");
    assertEqual(spyB.counts.sig, 1, "sửa mới trên B tính lại signature 1 lần");
    b.clock.advance(1000);
    await cloud.settle();
    assertEqual(a.Cal.store.allEvents().length, 3, "A đã nhận đủ 3 sự kiện");
    spyB.restore();
  });

  test("2B: fallback an toàn khi store không có getSyncRevision", async function () {
    const cloud = createCloud();
    const env = fresh(EMPTY);
    const clock = mkClock();
    const storeNoRev = Object.assign({}, env.Cal.store);
    delete storeNoRev.getSyncRevision;

    const ctl = env.Cal.sync.createController({ store: storeNoRev, timers: clock });
    const backend = cloud.backend();
    ctl.attachBackend(backend);
    ctl.init();
    backend.login(USER);
    await cloud.settle();

    // pref vẫn được bỏ qua ngay cả khi không có getSyncRevision
    let sigCalls = 0;
    const origSig = env.Cal.sync.signature;
    env.Cal.sync.signature = function (p) { sigCalls++; return origSig.apply(this, arguments); };
    env.Cal.store.setSettings({ theme: "light", sidebarCollapsed: true });
    assertEqual(sigCalls, 0, "pref vẫn bỏ qua khi thiếu getSyncRevision");

    // thao tác đồng bộ vẫn tính chữ ký tươi (không bị cache cũ) và đẩy lên cloud
    env.Cal.store.createEvent(ev("Không có rev"));
    assert(sigCalls >= 1, "tính chữ ký khi sửa dữ liệu đồng bộ");
    clock.advance(1000);
    await cloud.settle();
    assertEqual(cloud.get(USER.uid).events.length, 1, "vẫn đẩy được lên cloud khi thiếu getSyncRevision");
    env.Cal.sync.signature = origSig;
  });
};
