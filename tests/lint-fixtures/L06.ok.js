// lint-path: js/store.js
window.Cal = window.Cal || {};
(function () {
  function save() { try { return true; } catch (e) { return false; } }
  function init() { state = {}; save(); }
  function updateTask(id) {
    const snap = snapshotSettings();
    if (!save()) { restoreSettings(snap); return null; }
    if (id) bumpSyncRevision();
    notify();
  }
  function importEvents(list) { // hàm phụ lồng bên trong lo phần rollback và phần ghi
    const snap = snapshotState();
    function fail() { restoreState(snap); return null; }
    function commit() { if (!save()) return fail(); bumpSyncRevision(); notify(); return list; }
    return commit();
  }
  function undoPoint() {
    const before = JSON.stringify(state);
    return function undo() {
      const snap = snapshotState();
      state = JSON.parse(before);
      if (!save()) { restoreState(snap); return false; }
      bumpSyncRevision();
      notify();
      return true;
    };
  }
  function commitOrRollback(snap) {
    if (!save()) { restoreState(snap); return false; }
    bumpSyncRevision();
    notify();
    return true;
  }
  function detach(id) { const snap = snapshotState(); state.id = id; return commitOrRollback(snap); }
  init();
})();
