// lint-path: js/modal.js
function submit(form, draft, mode) {
  const recurrence = {};
  if (form.hasUntil) { recurrence.until = form.untilValue; } // người dùng tự nhập, không phải cắt chuỗi
  if (mode === "new") Cal.store.createEvent({ title: form.title, recurrence: recurrence });
  else if (mode === "one") Cal.store.detachOccurrence(draft.id, draft.occ, { title: form.title });
  else Cal.store.splitSeries(draft.id, draft.occ, { title: form.title });
}
function planWrites(op, w) {
  if (op.kind === "delete") { // xóa "từ đây trở đi" chỉ cắt đuôi, không tạo chuỗi mới
    const r = {}; r.until = dayBefore(op.occDate); w.push({ t: "update", patch: { recurrence: r } });
    return w;
  } else { w.push({ t: "create", data: op.data }); }
  return w;
}
function baseOf(master) { return { title: master.title }; }
