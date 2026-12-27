// lint-path: js/habits.js
// lint-expect: 3
function render(h) {
  del.addEventListener("click", function () {
    if (Cal.store.deleteHabit(h.id)) render(h);
  });
  clean.addEventListener("click", () => { Cal.store.purgeBefore("2026-01-01"); });
  edit.addEventListener("click", () => Cal.store.deleteTask(h.id));
}
function other() { return "actionLabel"; }
