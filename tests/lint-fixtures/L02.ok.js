// lint-path: js/cmdk.js
// new Date("2026-01-05") là cách viết sai
const a = Cal.date.parseISODate("2026-01-05");
const b = new Date(2026, 0, 5);
const c = new Date();
const d = 'new Date("2026-01-05")';
