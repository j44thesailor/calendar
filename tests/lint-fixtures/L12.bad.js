// lint-path: js/tasks.js
// lint-expect: 3
function render() {
  document.addEventListener("keydown", function (e) { e.preventDefault(); });
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", onScroll);
}
function close() {
  window.removeEventListener("resize", onOther);
  document.removeEventListener("scroll", onScroll);
}
