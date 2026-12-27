// lint-path: js/habits.js
// lint-expect: 3
const url = "https://example.com"; localStorage.setItem("habits", url);
window.sessionStorage.getItem("x");
window["localStorage"].clear();
