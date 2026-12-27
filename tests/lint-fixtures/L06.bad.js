// lint-path: js/store.js
// lint-expect: 7
window.Cal = window.Cal || {};
(function () {
  function save() { return true; }
  function updateTask(id) { // thiếu bumpSyncRevision
    const snap = snapshotState();
    state.id = id;
    if (!save()) { restoreState(snap); return null; }
    notify();
    return id;
  }
  function undoPoint() { // closure chạy muộn phải tự đủ bước: thiếu snapshot và notify
    const snap = snapshotState();
    notify();
    return function undo() {
      if (!save()) { restoreState(snap); return false; }
      bumpSyncRevision();
      return true;
    };
  }
  const quick = (v) => { state.v = v; bumpSyncRevision(); return save(); }; // thiếu 3 bước
  function commitOrRollback(snap) {
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    notify();
    return true;
  }
  function detach(id) { state.id = id; return commitOrRollback(null); } // gọi hàm chốt mà không chụp snapshot
})();
