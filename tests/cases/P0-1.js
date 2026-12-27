// P0-1: sửa một buổi (hoặc "từ buổi này trở đi") của chuỗi lặp mà không chạm ô Ngày kết thúc thì phải lưu được.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, EMPTY } = t;

  function openEdit(env, scope) {
    const { Cal, document } = env;
    const ev = Cal.store.createEvent({
      title: "Họp nhóm", date: "2026-01-05", start: "09:00", end: "10:00", categoryId: "work", description: "",
      recurrence: { freq: "weekly", interval: 1, byWeekdays: [1], until: null }
    });
    Cal.modal.openView(ev.id, "2026-02-09");
    const root = document.getElementById("modal-root");
    const btn = function (text) { return root.querySelectorAll("button").find(function (b) { return b.textContent === text; }); };
    btn("Sửa").dispatchEvent({ type: "click" });
    const radio = root.querySelectorAll("input").find(function (r) { return r.name === "editScope" && r.value === scope; });
    assert(radio, "có lựa chọn phạm vi " + scope);
    radio.checked = true;
    radio.dispatchEvent({ type: "change" });
    document.getElementById("modal-title-input").value = "Đã sửa";
    root.querySelector(".modal-form").dispatchEvent({ type: "submit", preventDefault: function () {} });
    assertEqual(env.document._listenerErrors.length, 0, "không có lỗi trong listener");
    return ev;
  }

  test.knownFailing("P0-1: sửa 'Chỉ buổi này' của chuỗi lặp lưu được, không đòi sửa Ngày kết thúc", function () {
    const env = fresh(EMPTY);
    const ev = openEdit(env, "occurrence");
    assertEqual(env.document.getElementById("modal-enddate-error").textContent, "", "không báo lỗi Ngày kết thúc");
    const day = env.Cal.store.eventsForDate("2026-02-09");
    assertEqual(day.length, 1, "buổi 09/02 có đúng một sự kiện");
    assertEqual(day[0].title, "Đã sửa", "tiêu đề mới");
    assert(day[0].id !== ev.id, "đã tách khỏi chuỗi");
    assertEqual(env.Cal.store.eventsForDate("2026-02-16")[0].title, "Họp nhóm", "buổi khác giữ nguyên");
  });

  test.knownFailing("P0-1: sửa 'Từ buổi này trở đi' của chuỗi lặp lưu được", function () {
    const env = fresh(EMPTY);
    openEdit(env, "following");
    const titleOn = function (iso) { return env.Cal.store.eventsForDate(iso).map(function (e) { return e.title; }).join("|"); };
    assertEqual(titleOn("2026-02-02"), "Họp nhóm", "buổi trước giữ nguyên");
    assertEqual(titleOn("2026-02-09"), "Đã sửa", "buổi được chọn");
    assertEqual(titleOn("2026-02-16"), "Đã sửa", "buổi sau");
  });
};
