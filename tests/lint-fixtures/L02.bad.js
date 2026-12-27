// lint-path: js/cmdk.js
// lint-expect: 3
const a = new Date("2026-01-05");
const b = new Date(`${a}`);
const c = Date.parse(iso);
