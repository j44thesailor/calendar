(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  let initialized = false;
  let supported = false;
  let registration = null;
  let waitingWorker = null;
  let promptedWorker = null;
  let activeToast = null;
  let reloadRequested = false;
  let reloaded = false;
  let swContainer = null;
  let onReloadFn = null;
  let toastApi = null;
  let cleanupFns = [];

  function addCleanup(fn) {
    cleanupFns.push(fn);
  }

  function runCleanups() {
    const fns = cleanupFns.slice();
    cleanupFns = [];
    for (let i = 0; i < fns.length; i++) {
      try { fns[i](); } catch (_) {}
    }
  }

  function handleControllerChange() {
    if (!reloadRequested || reloaded) return;
    reloaded = true;
    if (typeof onReloadFn === "function") onReloadFn();
  }

  function applyUpdate() {
    if (!waitingWorker || typeof waitingWorker.postMessage !== "function") return false;
    reloadRequested = true;
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
    return true;
  }

  function notifyWaiting(worker) {
    if (!worker) return;
    waitingWorker = worker;
    if (promptedWorker === worker) return;
    promptedWorker = worker;
    const toast = toastApi || (Cal.toast && typeof Cal.toast.show === "function" ? Cal.toast : null);
    if (toast && typeof toast.show === "function") {
      activeToast = toast.show("Đã có phiên bản mới của Sanctuary", {
        type: "info",
        timeout: 0,
        actionLabel: "Tải lại",
        onAction: applyUpdate
      });
    }
  }

  function trackInstalling(worker) {
    if (!worker) return;
    if (worker.state === "installed" && swContainer && swContainer.controller) {
      notifyWaiting(worker);
      return;
    }
    if (typeof worker.addEventListener !== "function") return;
    function onStateChange() {
      if (worker.state === "installed" && swContainer && swContainer.controller) {
        notifyWaiting(worker);
      }
    }
    worker.addEventListener("statechange", onStateChange);
    if (typeof worker.removeEventListener === "function") {
      addCleanup(function () { worker.removeEventListener("statechange", onStateChange); });
    }
  }

  function watchRegistration(reg) {
    if (!reg) return;
    registration = reg;
    if (reg.waiting) notifyWaiting(reg.waiting);
    if (reg.installing) trackInstalling(reg.installing);
    if (typeof reg.addEventListener === "function") {
      function onUpdateFound() {
        if (reg.installing) trackInstalling(reg.installing);
      }
      reg.addEventListener("updatefound", onUpdateFound);
      if (typeof reg.removeEventListener === "function") {
        addCleanup(function () { reg.removeEventListener("updatefound", onUpdateFound); });
      }
    }
  }

  function getState() {
    return {
      supported: supported,
      initialized: initialized,
      hasRegistration: !!registration,
      updateAvailable: !!waitingWorker,
      reloadRequested: reloadRequested,
      reloaded: reloaded
    };
  }

  function destroy() {
    runCleanups();
    if (activeToast && typeof activeToast.dismiss === "function") {
      try { activeToast.dismiss(); } catch (_) {}
    }
    initialized = false;
    supported = false;
    registration = null;
    waitingWorker = null;
    promptedWorker = null;
    activeToast = null;
    reloadRequested = false;
    reloaded = false;
    swContainer = null;
    onReloadFn = null;
    toastApi = null;
  }

  function init(opts) {
    opts = opts || {};
    if (initialized) return getState();

    const nav = Object.prototype.hasOwnProperty.call(opts, "navigator")
      ? opts.navigator
      : (typeof navigator !== "undefined" ? navigator : null);
    const loc = Object.prototype.hasOwnProperty.call(opts, "location")
      ? opts.location
      : (typeof location !== "undefined" ? location : null);
    const protocol = loc && loc.protocol ? String(loc.protocol) : "";

    if (!nav || !nav.serviceWorker || typeof nav.serviceWorker.register !== "function" || protocol === "file:") {
      return {
        supported: false,
        initialized: false,
        hasRegistration: false,
        updateAvailable: false,
        reloadRequested: false,
        reloaded: false
      };
    }

    supported = true;
    initialized = true;
    swContainer = nav.serviceWorker;
    toastApi = Object.prototype.hasOwnProperty.call(opts, "toast") ? opts.toast : null;
    onReloadFn = typeof opts.onReload === "function"
      ? opts.onReload
      : function () {
        if (loc && typeof loc.reload === "function") loc.reload();
      };

    if (typeof swContainer.addEventListener === "function") {
      swContainer.addEventListener("controllerchange", handleControllerChange);
      if (typeof swContainer.removeEventListener === "function") {
        const containerRef = swContainer;
        addCleanup(function () {
          containerRef.removeEventListener("controllerchange", handleControllerChange);
        });
      }
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      function onVisibilityChange() {
        if (document.visibilityState === "visible" && registration && typeof registration.update === "function") {
          try { Promise.resolve(registration.update()).catch(function () {}); } catch (_) {}
        }
      }
      document.addEventListener("visibilitychange", onVisibilityChange);
      if (typeof document.removeEventListener === "function") {
        addCleanup(function () {
          document.removeEventListener("visibilitychange", onVisibilityChange);
        });
      }
    }

    const swUrl = opts.swUrl || "./sw.js";
    const ready = Promise.resolve().then(function () {
      return swContainer.register(swUrl, { updateViaCache: "none" });
    }).then(function (reg) {
      if (!initialized) return null;
      watchRegistration(reg);
      return reg;
    }).catch(function () {
      return null;
    });

    return {
      supported: true,
      initialized: true,
      ready: ready
    };
  }

  Cal.pwa = {
    init: init,
    applyUpdate: applyUpdate,
    getState: getState,
    destroy: destroy
  };
})();
