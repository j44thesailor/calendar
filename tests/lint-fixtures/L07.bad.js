// lint-path: js/interactions.js
// lint-expect: 4
function move(master, date) {
  Cal.store.createEvent({
    title: master.title,
    date: date
  });
}
function split(master, occ, data) {
  const prevDay = Cal.date.toISODate(Cal.date.addDays(Cal.date.parseISODate(occ), -1));
  Cal.store.createEvent(data);
  Cal.store.updateEvent(master.id, { recurrence: Object.assign({}, master.recurrence, { until: prevDay }) });
}
function split2(master, occ, data) {
  const cut = D.toISODate(D.addDays(D.parseISODate(occ), -1));
  if (master.recurrence) { master.recurrence.until = cut; }
  Cal.store.createEvent(data);
}
function plan(op, w) {
  const old = {};
  old.until = dayBefore(op.occDate);
  w.push({ t: "create", data: op.data });
}
