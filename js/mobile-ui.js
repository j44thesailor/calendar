(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const MOBILE_QUERY = "(max-width: 768px)";
  const LIFEOS_IDS = ["habits-section", "countdowns-section", "tasks-section"];

  let hooks = {};
  let initialized = false;
  let mql = null;
  let mqlHandler = null;
  let aiSheetOpen = false;
  let lifeOsSheetOpen = false;
  let activeTab = "month";
  let releaseTrap = null;
  let keydownBound = false;
  let detachAiDismiss = null;
  let detachLifeOsDismiss = null;
  let detachModalDismiss = null;
  let syncUnsub = null;
  let sidebarAnchor = null;
  let aiDockOrigin = null;
  let vvHandler = null;
  let searchKeyHandler = null;

  function isMobile() {
    if (typeof window === "undefined") return false;
    if (typeof window.innerWidth === "number" && window.innerWidth > 0) {
      return window.innerWidth <= 768;
    }
    if (mql && typeof mql.matches === "boolean") return mql.matches;
    if (typeof window.matchMedia === "function") {
      try { return window.matchMedia(MOBILE_QUERY).matches; } catch (e) {}
    }
    return false;
  }

  function releaseCurrentTrap() {
    if (typeof releaseTrap === "function") {
      const fn = releaseTrap;
      releaseTrap = null;
      fn();
    }
  }

  function bindEscape() {
    if (keydownBound || typeof document === "undefined") return;
    document.addEventListener("keydown", onSheetKeydown);
    keydownBound = true;
  }

  function unbindEscape() {
    if (!keydownBound || typeof document === "undefined") return;
    document.removeEventListener("keydown", onSheetKeydown);
    keydownBound = false;
  }

  function onSheetKeydown(e) {
    if (e.key !== "Escape") return;
    if (!aiSheetOpen && !lifeOsSheetOpen) return;
    if (aiSheetOpen) {
      e.preventDefault();
      closeAiSheet();
    } else if (lifeOsSheetOpen) {
      e.preventDefault();
      closeLifeOsSheet();
    }
  }

  function setBackdropVisible(visible) {
    const bd = document.getElementById("mobile-sheet-backdrop");
    if (!bd) return;
    bd.classList.toggle("open", !!visible);
    bd.setAttribute("aria-hidden", visible ? "false" : "true");
  }

  function moveLifeOsToSheet() {
    const body = document.getElementById("mobile-lifeos-body");
    const sidebar = document.getElementById("sidebar");
    if (!body || !sidebar) return;
    if (!sidebarAnchor) {
      const catFilters = document.getElementById("category-filters");
      sidebarAnchor = catFilters && catFilters.parentNode && catFilters.parentNode.parentNode === sidebar
        ? catFilters.parentNode
        : null;
    }
    for (let i = 0; i < LIFEOS_IDS.length; i++) {
      const sec = document.getElementById(LIFEOS_IDS[i]);
      if (sec && sec.parentNode !== body) body.appendChild(sec);
    }
  }

  function restoreLifeOsToSidebar() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    const anchor = (sidebarAnchor && sidebarAnchor.parentNode === sidebar) ? sidebarAnchor : null;
    for (let i = 0; i < LIFEOS_IDS.length; i++) {
      const sec = document.getElementById(LIFEOS_IDS[i]);
      if (!sec || sec.parentNode === sidebar) continue;
      if (anchor && typeof sidebar.insertBefore === "function") {
        sidebar.insertBefore(sec, anchor);
      } else {
        sidebar.appendChild(sec);
      }
    }
  }

  function setActiveTab(tab) {
    const normalized = tab === "week" ? "3day" : (tab || "month");
    activeTab = normalized;
    const nav = document.getElementById("mobile-bottom-nav");
    if (!nav) return;
    const btns = nav.querySelectorAll("[data-mobile-tab]");
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i];
      const match = b.getAttribute("data-mobile-tab") === normalized;
      b.classList.toggle("active", match);
      b.setAttribute("aria-pressed", match ? "true" : "false");
      if (match) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
  }

  function syncFabVisibility(forceHidden) {
    const fab = document.getElementById("mobile-fab");
    if (!fab) return;
    const overlayOpen = typeof hooks.isOverlayOpen === "function" ? !!hooks.isOverlayOpen() : false;
    const hide = !!forceHidden || overlayOpen || aiSheetOpen || lifeOsSheetOpen;
    fab.classList.toggle("hidden", hide);
    fab.setAttribute("aria-hidden", hide ? "true" : "false");
  }

  function syncAiViewportOffset() {
    const dock = document.getElementById("ai-dock");
    if (!dock || !dock.style) return;
    if (!aiSheetOpen || typeof window === "undefined" || !window.visualViewport) {
      dock.style.bottom = "";
      dock.classList.remove("kb-open");
      return;
    }
    const vv = window.visualViewport;
    if (typeof vv.scale === "number" && vv.scale > 1.01) {
      dock.style.bottom = "";
      dock.classList.remove("kb-open");
      return;
    }
    const offset = Math.max(0, Math.round(window.innerHeight - vv.height - (vv.offsetTop || 0)));
    if (offset > 60) {
      dock.style.bottom = offset + "px";
      dock.classList.add("kb-open");
    } else {
      dock.style.bottom = "";
      dock.classList.remove("kb-open");
    }
  }

  function attachViewportSync() {
    if (vvHandler || typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    if (typeof vv.addEventListener !== "function") return;
    vvHandler = syncAiViewportOffset;
    vv.addEventListener("resize", vvHandler);
    vv.addEventListener("scroll", vvHandler);
    syncAiViewportOffset();
  }

  function detachViewportSync() {
    if (vvHandler && typeof window !== "undefined" && window.visualViewport) {
      const vv = window.visualViewport;
      if (typeof vv.removeEventListener === "function") {
        vv.removeEventListener("resize", vvHandler);
        vv.removeEventListener("scroll", vvHandler);
      }
    }
    vvHandler = null;
    const dock = document.getElementById("ai-dock");
    if (dock) {
      if (dock.style) dock.style.bottom = "";
      dock.classList.remove("kb-open");
    }
  }

  function moveAiDockToBody(dock) {
    if (!dock || typeof document === "undefined" || !document.body || dock.parentNode === document.body) return;
    aiDockOrigin = { parent: dock.parentNode, nextSibling: dock.nextSibling || null };
    const lifeSheet = document.getElementById("mobile-lifeos-sheet");
    if (lifeSheet && lifeSheet.parentNode === document.body && typeof document.body.insertBefore === "function") {
      document.body.insertBefore(dock, lifeSheet);
    } else if (typeof document.body.appendChild === "function") {
      document.body.appendChild(dock);
    }
  }

  function restoreAiDockToOrigin() {
    const dock = document.getElementById("ai-dock");
    if (!dock || !aiDockOrigin || !aiDockOrigin.parent) return;
    const origin = aiDockOrigin;
    aiDockOrigin = null;
    if (dock.parentNode === origin.parent) return;
    if (origin.nextSibling && origin.nextSibling.parentNode === origin.parent && typeof origin.parent.insertBefore === "function") {
      origin.parent.insertBefore(dock, origin.nextSibling);
    } else if (typeof origin.parent.appendChild === "function") {
      origin.parent.appendChild(dock);
    }
  }

  function openAiSheet() {
    if (lifeOsSheetOpen) closeLifeOsSheet();
    const dock = document.getElementById("ai-dock");
    if (!dock) return false;
    if (isMobile()) {
      moveAiDockToBody(dock);
      if (typeof dock.offsetWidth === "number") void dock.offsetWidth;
    }
    aiSheetOpen = true;
    dock.classList.add("sheet-open");
    if (document.body) document.body.classList.add("mobile-ai-sheet-open");
    setBackdropVisible(true);
    setActiveTab("ai");
    bindEscape();
    attachViewportSync();
    releaseCurrentTrap();
    if (Cal.dialog && typeof Cal.dialog.trap === "function") {
      releaseTrap = Cal.dialog.trap(dock);
    }
    const input = document.getElementById("ai-input");
    if (input && typeof input.focus === "function") input.focus();
    syncFabVisibility(true);
    return true;
  }

  function closeAiSheet() {
    if (!aiSheetOpen) return false;
    aiSheetOpen = false;
    detachViewportSync();
    const dock = document.getElementById("ai-dock");
    if (dock) {
      dock.classList.remove("sheet-open");
      if (dock.style) { dock.style.transform = ""; dock.style.transition = ""; dock.style.bottom = ""; }
    }
    restoreAiDockToOrigin();
    if (document.body) document.body.classList.remove("mobile-ai-sheet-open");
    if (!lifeOsSheetOpen) {
      setBackdropVisible(false);
      unbindEscape();
    }
    releaseCurrentTrap();
    const curView = typeof hooks.getView === "function" ? hooks.getView() : "month";
    setActiveTab(curView);
    syncFabVisibility(false);
    return true;
  }

  function openLifeOsSheet() {
    if (aiSheetOpen) closeAiSheet();
    const sheet = document.getElementById("mobile-lifeos-sheet");
    if (!sheet) return false;
    moveLifeOsToSheet();
    lifeOsSheetOpen = true;
    sheet.hidden = false;
    sheet.classList.add("open");
    if (document.body) document.body.classList.add("mobile-lifeos-sheet-open");
    setBackdropVisible(true);
    setActiveTab("lifeos");
    bindEscape();
    releaseCurrentTrap();
    if (Cal.dialog && typeof Cal.dialog.trap === "function") {
      releaseTrap = Cal.dialog.trap(sheet);
    }
    const closeBtn = document.getElementById("btn-close-lifeos-sheet");
    if (closeBtn && typeof closeBtn.focus === "function") closeBtn.focus();
    syncFabVisibility(true);
    return true;
  }

  function closeLifeOsSheet() {
    if (!lifeOsSheetOpen) return false;
    lifeOsSheetOpen = false;
    const sheet = document.getElementById("mobile-lifeos-sheet");
    if (sheet) {
      sheet.classList.remove("open");
      sheet.hidden = true;
      if (sheet.style) { sheet.style.transform = ""; sheet.style.transition = ""; }
    }
    if (document.body) document.body.classList.remove("mobile-lifeos-sheet-open");
    restoreLifeOsToSidebar();
    if (!aiSheetOpen) {
      setBackdropVisible(false);
      unbindEscape();
    }
    releaseCurrentTrap();
    const curView = typeof hooks.getView === "function" ? hooks.getView() : "month";
    setActiveTab(curView);
    syncFabVisibility(false);
    return true;
  }

  function isSheetOpen() {
    return aiSheetOpen || lifeOsSheetOpen;
  }

  function syncOfflinePill(syncInfo) {
    const pill = document.getElementById("mobile-offline-pill");
    if (!pill) return;
    const navOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const isOffline = navOffline || (syncInfo && syncInfo.status === "offline");
    pill.hidden = !isOffline;
    pill.textContent = "Ngoại tuyến";
  }

  function bindModalSwipeDismiss() {
    const modalRoot = document.getElementById("modal-root");
    if (!modalRoot || !Cal.interactions || typeof Cal.interactions.attachSheetDismiss !== "function") return;
    detachModalDismiss = Cal.interactions.attachSheetDismiss(modalRoot, function () {
      if (typeof hooks.onCloseModal === "function") hooks.onCloseModal();
    }, {
      getScrollHost: function () {
        return modalRoot.querySelector(".modal-box") || modalRoot;
      }
    });
  }

  function init(nextHooks) {
    hooks = nextHooks && typeof nextHooks === "object" ? Object.assign({}, nextHooks) : {};
    if (initialized) {
      setActiveTab(typeof hooks.getView === "function" ? hooks.getView() : activeTab);
      syncFabVisibility(false);
      return;
    }
    initialized = true;

    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      try {
        mql = window.matchMedia(MOBILE_QUERY);
        mqlHandler = function (e) {
          if (!e.matches) {
            if (aiSheetOpen) closeAiSheet();
            if (lifeOsSheetOpen) closeLifeOsSheet();
            const hdr = document.getElementById("app-header");
            if (hdr) hdr.classList.remove("mobile-search-open");
          }
          if (typeof hooks.onViewportChange === "function") hooks.onViewportChange(!!e.matches);
        };
        if (typeof mql.addEventListener === "function") mql.addEventListener("change", mqlHandler);
        else if (typeof mql.addListener === "function") mql.addListener(mqlHandler);
      } catch (e) {}
    }

    const nav = document.getElementById("mobile-bottom-nav");
    if (nav) {
      nav.addEventListener("click", function (e) {
        const btn = e.target && typeof e.target.closest === "function" ? e.target.closest("[data-mobile-tab]") : null;
        if (!btn) return;
        const tab = btn.getAttribute("data-mobile-tab");
        if (tab === "ai") {
          if (aiSheetOpen) closeAiSheet();
          else openAiSheet();
          return;
        }
        if (tab === "lifeos") {
          if (lifeOsSheetOpen) closeLifeOsSheet();
          else openLifeOsSheet();
          return;
        }
        if (aiSheetOpen) closeAiSheet();
        if (lifeOsSheetOpen) closeLifeOsSheet();
        setActiveTab(tab);
        if (typeof hooks.onSwitchView === "function") hooks.onSwitchView(tab);
      });
    }

    const fab = document.getElementById("mobile-fab");
    if (fab) {
      fab.addEventListener("click", function () {
        if (typeof hooks.onNewEvent === "function") hooks.onNewEvent();
      });
    }

    function closeMobileSearch() {
      const hdr = document.getElementById("app-header");
      const input = document.getElementById("search-input");
      const btn = document.getElementById("btn-mobile-search");
      if (hdr) hdr.classList.remove("mobile-search-open");
      if (btn) btn.setAttribute("aria-expanded", "false");
      if (input) {
        if (input.value) {
          input.value = "";
          if (typeof Event === "function") input.dispatchEvent(new Event("input", { bubbles: true }));
          else input.dispatchEvent({ type: "input" });
        }
        if (typeof input.blur === "function") input.blur();
      }
    }

    const searchBtn = document.getElementById("btn-mobile-search");
    if (searchBtn) {
      searchBtn.addEventListener("click", function () {
        const hdr = document.getElementById("app-header");
        const input = document.getElementById("search-input");
        if (!hdr) return;
        const open = !hdr.classList.contains("mobile-search-open");
        if (open) {
          hdr.classList.add("mobile-search-open");
          searchBtn.setAttribute("aria-expanded", "true");
          if (input && typeof input.focus === "function") input.focus();
        } else {
          closeMobileSearch();
        }
      });
    }

    const searchInput = document.getElementById("search-input");
    if (searchInput && typeof searchInput.addEventListener === "function") {
      searchKeyHandler = function (e) {
        if (e.key !== "Escape") return;
        const hdr = document.getElementById("app-header");
        if (!hdr || !hdr.classList.contains("mobile-search-open")) return;
        if (typeof e.preventDefault === "function") e.preventDefault();
        closeMobileSearch();
      };
      searchInput.addEventListener("keydown", searchKeyHandler);
    }

    const periodTitle = document.getElementById("period-title");
    if (periodTitle) {
      periodTitle.addEventListener("click", function () {
        if (!isMobile()) return;
        if (typeof hooks.onJumpToday === "function") hooks.onJumpToday();
      });
    }

    const bd = document.getElementById("mobile-sheet-backdrop");
    if (bd) {
      bd.addEventListener("click", function () {
        if (aiSheetOpen) closeAiSheet();
        if (lifeOsSheetOpen) closeLifeOsSheet();
      });
    }

    const closeAiBtn = document.getElementById("btn-close-ai-sheet");
    if (closeAiBtn) closeAiBtn.addEventListener("click", closeAiSheet);
    const closeLifeBtn = document.getElementById("btn-close-lifeos-sheet");
    if (closeLifeBtn) closeLifeBtn.addEventListener("click", closeLifeOsSheet);

    if (Cal.interactions && typeof Cal.interactions.attachSheetDismiss === "function") {
      const dock = document.getElementById("ai-dock");
      if (dock) {
        detachAiDismiss = Cal.interactions.attachSheetDismiss(dock, function () {
          if (aiSheetOpen) closeAiSheet();
        }, {
          getScrollHost: function () { return document.getElementById("ai-panel") || dock; }
        });
      }
      const lifeSheet = document.getElementById("mobile-lifeos-sheet");
      if (lifeSheet) {
        detachLifeOsDismiss = Cal.interactions.attachSheetDismiss(lifeSheet, function () {
          if (lifeOsSheetOpen) closeLifeOsSheet();
        }, {
          getScrollHost: function () { return document.getElementById("mobile-lifeos-body") || lifeSheet; }
        });
      }
      bindModalSwipeDismiss();
    }

    if (Cal.sync && typeof Cal.sync.subscribe === "function") {
      syncUnsub = Cal.sync.subscribe(syncOfflinePill);
    }
    syncOfflinePill(Cal.sync && typeof Cal.sync.getInfo === "function" ? Cal.sync.getInfo() : null);

    setActiveTab(typeof hooks.getView === "function" ? hooks.getView() : "month");
    syncFabVisibility(false);
  }

  function destroy() {
    if (aiSheetOpen) closeAiSheet();
    if (lifeOsSheetOpen) closeLifeOsSheet();
    detachViewportSync();
    restoreAiDockToOrigin();
    restoreLifeOsToSidebar();
    unbindEscape();
    releaseCurrentTrap();
    if (detachAiDismiss) { detachAiDismiss(); detachAiDismiss = null; }
    if (detachLifeOsDismiss) { detachLifeOsDismiss(); detachLifeOsDismiss = null; }
    if (detachModalDismiss) { detachModalDismiss(); detachModalDismiss = null; }
    if (typeof syncUnsub === "function") { syncUnsub(); syncUnsub = null; }
    if (searchKeyHandler && typeof document !== "undefined") {
      const sInp = document.getElementById("search-input");
      if (sInp && typeof sInp.removeEventListener === "function") {
        sInp.removeEventListener("keydown", searchKeyHandler);
      }
      searchKeyHandler = null;
    }
    if (mql && mqlHandler) {
      if (typeof mql.removeEventListener === "function") mql.removeEventListener("change", mqlHandler);
      else if (typeof mql.removeListener === "function") mql.removeListener(mqlHandler);
    }
    mql = null;
    mqlHandler = null;
    initialized = false;
  }

  Cal.mobile = {
    init: init,
    destroy: destroy,
    isMobile: isMobile,
    openAiSheet: openAiSheet,
    closeAiSheet: closeAiSheet,
    openLifeOsSheet: openLifeOsSheet,
    closeLifeOsSheet: closeLifeOsSheet,
    setActiveTab: setActiveTab,
    syncFabVisibility: syncFabVisibility,
    isSheetOpen: isSheetOpen
  };
})();
