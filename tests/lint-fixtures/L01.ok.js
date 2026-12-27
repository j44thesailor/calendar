// lint-path: js/habits.js
/* localStorage.setItem chỉ được nhắc trong comment */
const note = "dữ liệu nằm ở localStorage"; // localStorage
const re = /["'`/]localStorage/; const half = 4 / 2;
Cal.store.addHabit({ title: note, re: re, half: half });
