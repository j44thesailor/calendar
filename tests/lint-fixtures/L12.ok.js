// lint-path: js/tasks.js
document.addEventListener("DOMContentLoaded", init);
function open(ctrl) {
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("click", function () {}, { capture: true, once: true });
  window.addEventListener("resize", () => {}, { signal: ctrl.signal });
  window.addEventListener("online", function retry() { window.removeEventListener("online", retry); });
  box.addEventListener("click", function () {});
}
function close() { document.removeEventListener("keydown", onKey, true); }
