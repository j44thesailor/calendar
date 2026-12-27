// lint-path: js/habits.js
function render(h, ids) {
  del.addEventListener("click", function () {
    const undo = Cal.store.undoPoint();
    ids.forEach(function (id) { Cal.store.deleteHabit(id); });
    Cal.toast.show("Đã xóa", { actionLabel: "Hoàn tác", onAction: undo });
  });
}
function add(data) {
  const created = Cal.store.createEvent(data);
  if (!Cal.store.excludeOccurrence(data.id, data.date)) Cal.store.deleteEvent(created.id); // rollback
  if (typeof Cal.store.deleteTask === "function") return null;
}
function show(res) {
  toast({ onAction: function () { Cal.store.deleteEvent(res.event.id); } });
}
