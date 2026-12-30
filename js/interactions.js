(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const SNAP_STEP = 15;
  const MIN_DURATION = 15;
  const EDGE_SCROLL_ZONE = 40;
  const CLICK_THRESHOLD = 5;
  const LONG_PRESS_MS = 300;
  const LONG_PRESS_MOVE_THRESHOLD = 10;
  const ZOOM_SAVE_DEBOUNCE_MS = 200;
  const SWIPE_MIN_X = 56;
  const SWIPE_AXIS_RATIO = 1.6;
  const SWIPE_MAX_MS = 650;
  const SHEET_DISMISS_MIN_Y = 72;
  const DAY = 24 * 60;

  let dragState = null;
  let swipeState = null;
  let swipeStartHandler = null;
  let swipeMoveHandler = null;
  let swipeEndHandler = null;
  let swipeCancelHandler = null;
  let ghostEl = null;
  let labelEl = null;
  let scrollTimer = null;
  let longPressTimer = null;
  let zoomSaveTimer = null;
  let storeUnsub = null;
  let wheelHandler = null;
  let potentialDrag = null;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let touchMoveHandler = null;
  let interactionHooks = {};
  let initialized = false;
  let viewEl = null;          // #view-container, để biết khối đang kéo còn nằm trên màn hình không
  let cancelPress = null;     // hủy lượt nhấn giữ (cảm ứng) đang chờ
  let taskDragDead = false;   // lượt kéo việc từ inbox đã bị hủy vì lịch vẽ lại

  function getHH() {
    return (Cal.views && typeof Cal.views.getHourHeight === "function")
      ? Cal.views.getHourHeight()
      : Cal.views.HOUR_HEIGHT;
  }

  function getCategoryColor(categoryId) {
    const cats = (Cal.store && typeof Cal.store.getCategories === "function")
      ? Cal.store.getCategories()
      : (Cal.store && Cal.store.CATEGORIES ? Cal.store.CATEGORIES : []);
    const hit = categoryId && cats.find(function (c) { return c.id === categoryId; });
    return hit ? hit.color : (cats[0] ? cats[0].color : "#6ea8ff");
  }

  function createGhost(colEl, startMin, endMin, categoryId) {
    const pxPerHour = getHH();
    const top = startMin / 60 * pxPerHour;
    const height = Math.max(MIN_DURATION / 60 * pxPerHour, (endMin - startMin) / 60 * pxPerHour);

    ghostEl = document.createElement("div");
    ghostEl.className = "tg-ghost";
    const defaultColor = getCategoryColor(categoryId);
    ghostEl.style.background = defaultColor + "99";
    ghostEl.style.borderLeftColor = defaultColor;
    ghostEl.style.top = top + "px";
    ghostEl.style.height = height + "px";
    ghostEl.style.left = "2px";
    ghostEl.style.right = "2px";

    labelEl = document.createElement("div");
    labelEl.className = "tg-ghost-label";
    updateLabel(startMin, endMin);
    ghostEl.appendChild(labelEl);

    colEl.appendChild(ghostEl);
  }

  function updateGhost(startMin, endMin) {
    if (!ghostEl) return;
    const pxPerHour = getHH();
    const top = Math.max(0, Math.min(24 * 60 - MIN_DURATION, startMin)) / 60 * pxPerHour;
    const clampedEnd = Math.min(24 * 60, Math.max(startMin + MIN_DURATION, endMin));
    const height = (clampedEnd - startMin) / 60 * pxPerHour;
    ghostEl.style.top = top + "px";
    ghostEl.style.height = height + "px";
    updateLabel(startMin, clampedEnd);
  }

  function updateLabel(startMin, endMin) {
    if (!labelEl) return;
    const displayEnd = endMin === 24 * 60 ? 24 * 60 - 1 : endMin;
    labelEl.textContent = Cal.date.minutesToHHmm(startMin) + " \u2013 " + Cal.date.minutesToHHmm(displayEnd);
  }

  function removeGhost() {
    if (ghostEl) {
      ghostEl.remove();
      ghostEl = null;
      labelEl = null;
    }
  }

  function getDayColFromPoint(x, y) {
    const body = document.querySelector(".tg-body");
    if (!body) return null;
    const bodyRect = body.getBoundingClientRect();
    let minVisibleY = bodyRect.top;
    const header = body.querySelector(".tg-header");
    if (header) {
      const hRect = header.getBoundingClientRect();
      if (hRect.bottom > minVisibleY) minVisibleY = hRect.bottom;
    }
    const allday = body.querySelector(".tg-allday-row");
    if (allday) {
      const aRect = allday.getBoundingClientRect();
      if (aRect.bottom > minVisibleY) minVisibleY = aRect.bottom;
    }
    if (x < bodyRect.left || x > bodyRect.right || y < minVisibleY || y > bodyRect.bottom) {
      return null;
    }
    const cols = body.querySelectorAll(".tg-daycol");
    for (const col of cols) {
      const rect = col.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return col;
      }
    }
    return null;
  }

  function getMinutesFromY(colEl, clientY) {
    const rect = colEl.getBoundingClientRect();
    const y = clientY - rect.top;
    return Cal.date.yToMinutes(y, getHH());
  }

  function isOverEvent(colEl, clientX, clientY) {
    const events = colEl.querySelectorAll(".tg-event");
    for (const ev of events) {
      const rect = ev.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
        return true;
      }
    }
    return false;
  }

  // ===== Khoảng thời gian của sự kiện, tính bằng phút =====
  function dayDiff(fromISO, toISO) {
    const a = Cal.date.parseISODate(fromISO), b = Cal.date.parseISODate(toISO);
    return a && b ? Cal.date.daysBetween(a, b) : 0;
  }

  function shiftISO(iso, days) {
    const d = Cal.date.parseISODate(iso);
    return d ? Cal.date.toISODate(Cal.date.addDays(d, days)) : iso;
  }

  function findEvent(eventId) {
    return Cal.store.allEvents().find(function (e) { return e.id === eventId; }) || null;
  }

  // Cả sự kiện (hoặc buổi occDate của chuỗi): ngày đầu, số ngày vắt qua, phút bắt đầu/kết thúc trong ngày.
  function spanOf(ev, occDate) {
    const startMin = Cal.date.parseTime(ev.start), endMin = Cal.date.parseTime(ev.end);
    if (startMin === null || endMin === null) return null;
    const days = ev.endDate ? Math.max(0, dayDiff(ev.date, ev.endDate)) : 0;
    return { date: (ev.recurrence && occDate) || ev.date, days: days, startMin: startMin, endMin: endMin, total: days * DAY + endMin - startMin, isPoint: ev.pointInTime === true };
  }

  // Đoạn của sự kiện nằm trong ngày segDate; thiếu segDate thì lấy ngày thứ fallbackDay.
  function segmentOf(span, segDate, fallbackDay) {
    const day = segDate ? dayDiff(span.date, segDate) : fallbackDay;
    return {
      day: day,
      startMin: day <= 0 ? span.startMin : 0,
      endMin: day >= span.days ? span.endMin : DAY,
      isLast: day >= span.days
    };
  }

  // Đoạn ứng với một khối đang vẽ. null nếu sự kiện không còn trong store.
  function segmentFromEl(eventEl, colEl) {
    const ev = findEvent(eventEl.dataset.eventId);
    const span = ev ? spanOf(ev, eventEl.dataset.occDate) : null;
    return span ? { span: span, seg: segmentOf(span, colEl.dataset.iso, 0) } : null;
  }

  function wrapHHmm(min) { return Cal.date.minutesToHHmm(((min % DAY) + DAY) % DAY); }

  function armSwallowClick() {
    const swallow = function (ev) {
      ev.stopPropagation();
      ev.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(function () {
      window.removeEventListener("click", swallow, { capture: true });
    }, 50);
  }

  function startAutoScroll(colEl, clientX, clientY) {
    lastPointerX = clientX;
    lastPointerY = clientY;
    if (scrollTimer) return;
    scrollTimer = requestAnimationFrame(autoScrollTick);
  }

  function stopAutoScroll() {
    if (scrollTimer) {
      cancelAnimationFrame(scrollTimer);
      scrollTimer = null;
    }
  }

  function autoScrollTick() {
    if (!dragState) {
      scrollTimer = null;
      return;
    }
    if (isStale()) { cancelGhost(); return; }
    const body = document.querySelector(".tg-body");
    if (!body) {
      scrollTimer = null;
      return;
    }
    const clientX = lastPointerX;
    const clientY = lastPointerY;
    const rect = body.getBoundingClientRect();
    const distanceFromTop = clientY - rect.top;
    const distanceFromBottom = rect.bottom - clientY;
    let scrolled = false;

    if (distanceFromTop < EDGE_SCROLL_ZONE) {
      body.scrollTop -= 10;
      scrolled = true;
    } else if (distanceFromBottom < EDGE_SCROLL_ZONE) {
      body.scrollTop += 10;
      scrolled = true;
    }

    if (scrolled) {
      const syntheticEv = { clientX: clientX, clientY: clientY };
      if (dragState.type === "create") {
        handleCreateMove(syntheticEv);
      } else if (dragState.type === "resize") {
        handleResizeMove(syntheticEv);
      } else if (dragState.type === "move") {
        handleEventMove(syntheticEv);
      }
    }

    scrollTimer = requestAnimationFrame(autoScrollTick);
  }

  const FMT_WEEKDAY_LONG = new Intl.DateTimeFormat("vi-VN", { weekday: "long" });

  function openQuickCreate(date, startMin, endMin, anchorRect) {
    const displayEnd = endMin === 24 * 60 ? 24 * 60 - 1 : endMin;
    const startStr = Cal.date.minutesToHHmm(startMin);
    const endStr = Cal.date.minutesToHHmm(displayEnd);
    const d = Cal.date.parseISODate(date);
    const dayName = FMT_WEEKDAY_LONG.format(d);
    const dayNum = d.getDate();
    const monthNum = d.getMonth() + 1;
    const dateLabel = dayName + ", " + dayNum + " th\u00e1ng " + monthNum + " \u00b7 " + startStr + " \u2013 " + endStr;

    Cal.modal.openQuick({
      date: date,
      start: startStr,
      end: endStr,
      anchorRect: anchorRect,
      dateLabel: dateLabel
    });
  }

  function setupLongPressTouch(e, triggerFn) {
    const startX = e.clientX;
    const startY = e.clientY;
    let timer = null;
    const onMove = function (ev) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > LONG_PRESS_MOVE_THRESHOLD) {
        onUp();
      }
    };
    const onUp = function () {
      if (timer) { clearTimeout(timer); timer = null; }
      remove();
    };
    function remove() {
      if (cancelPress === onUp) cancelPress = null;
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
    }
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);

    if (cancelPress) cancelPress();
    cancelPress = onUp;
    timer = setTimeout(function () {
      remove();
      navigator.vibrate?.(10);
      triggerFn();
    }, LONG_PRESS_MS);
  }

  function canResize(eventEl) {
    const colEl = eventEl.closest(".tg-daycol");
    const info = colEl ? segmentFromEl(eventEl, colEl) : null;
    return !!info && info.seg.isLast;
  }

  // Tay nắm chỉ có nghĩa ở đoạn cuối: ẩn ở các đoạn khác khi con trỏ vào khối.
  function hideInnerHandle(e) {
    const eventEl = e.target && e.target.closest ? e.target.closest(".tg-event") : null;
    const handle = eventEl ? eventEl.querySelector(".tg-resize-handle") : null;
    if (handle && !canResize(eventEl)) handle.style.display = "none";
  }

  function onPointerDown(e) {
    taskDragDead = false; // đang nhấn chuột thì không còn lượt kéo-thả nào dở dang
    if (Cal.store.isReadOnly()) return;
    if (e.button !== 0) return;

    const target = e.target;
    if (!target || !target.closest) return;
    if (target.closest(".ev-check-btn, .tg-header, .tg-zoom-bar, .tg-allday-row, .tg-dayhead, .tg-nowline, .tg-timecol, button, input, select, a")) {
      return;
    }
    const resizeHandle = target.closest(".tg-resize-handle");
    const eventEl = target.closest(".tg-event");

    if (resizeHandle && canResize(eventEl)) {
      e.stopPropagation();
      if (e.pointerType === "touch") {
        setupLongPressTouch(e, function () { beginEventDrag(e, eventEl, "resize"); });
      } else {
        beginEventDrag(e, eventEl, "resize");
      }
      return;
    }

    if (eventEl) {
      if (e.pointerType === "touch") {
        setupLongPressTouch(e, function () { beginEventDrag(e, eventEl, "move"); });
      } else {
        beginEventDrag(e, eventEl, "move");
      }
      return;
    }

    if (!target.closest(".tg-daycol")) return;

    const colEl = getDayColFromPoint(e.clientX, e.clientY);
    if (!colEl) return;

    if (isOverEvent(colEl, e.clientX, e.clientY)) return;

    potentialDrag = {
      colEl: colEl,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      isTouch: e.pointerType === "touch",
      longPressTriggered: false
    };

    if (potentialDrag.isTouch) {
      const onTempMove = function (ev) {
        if (!potentialDrag) { removeTemp(); return; }
        const dx = ev.clientX - potentialDrag.startX;
        const dy = ev.clientY - potentialDrag.startY;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance > LONG_PRESS_MOVE_THRESHOLD) {
          if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
          removeTemp();
          potentialDrag = null;
        }
      };
      const onTempUp = function () {
        if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
        removeTemp();
        potentialDrag = null;
      };
      const onTempCancel = onTempUp;
      function removeTemp() {
        if (cancelPress === onTempUp) cancelPress = null;
        document.removeEventListener("pointermove", onTempMove);
        document.removeEventListener("pointerup", onTempUp);
        document.removeEventListener("pointercancel", onTempCancel);
      }
      potentialDrag._removeTemp = removeTemp;
      cancelPress = onTempUp;
      document.addEventListener("pointermove", onTempMove);
      document.addEventListener("pointerup", onTempUp);
      document.addEventListener("pointercancel", onTempCancel);

      longPressTimer = setTimeout(function () {
        if (!potentialDrag) return;
        potentialDrag.longPressTriggered = true;
        navigator.vibrate?.(10);
        if (potentialDrag._removeTemp) potentialDrag._removeTemp();
        beginDrag(e);
      }, LONG_PRESS_MS);
    } else {
      beginDrag(e);
    }
  }

  function beginDrag(e) {
    if (!potentialDrag) return;

    if (potentialDrag._removeTemp) { potentialDrag._removeTemp(); potentialDrag._removeTemp = null; }

    removeGhost();

    const colEl = potentialDrag.colEl;
    const startMin = getMinutesFromY(colEl, e.clientY);
    const snappedStart = Cal.date.snapMinutes(startMin, SNAP_STEP);

    dragState = {
      type: "create",
      colEl: colEl,
      date: colEl.dataset.iso,
      anchorMin: snappedStart,
      currentMin: snappedStart,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false
    };

    createGhost(colEl, snappedStart, snappedStart + MIN_DURATION);
    trackPointer(e, potentialDrag.isTouch && potentialDrag.longPressTriggered);
    potentialDrag = null;
  }

  // Gắn mọi thứ một lượt kéo cần; cleanup() gỡ đủ.
  function trackPointer(e, isTouch) {
    dragState.captureEl = e.target;
    dragState.pointerId = e.pointerId;
    try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerCancel);
    document.addEventListener("keydown", onKeyDown);

    document.body.style.userSelect = "none";

    if (isTouch) {
      touchMoveHandler = function (te) {
        te.preventDefault();
      };
      document.addEventListener("touchmove", touchMoveHandler, { passive: false });
    }

    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  // type: "move" dời cả sự kiện, "resize" đổi giờ kết thúc.
  function beginEventDrag(e, eventEl, type) {
    const colEl = eventEl.closest(".tg-daycol");
    if (!colEl) return;
    const info = segmentFromEl(eventEl, colEl);
    if (!info) return;
    const span = info.span, seg = info.seg;
    const timeEl = eventEl.querySelector(".tg-event-time");
    // Phút bắt đầu của CẢ sự kiện theo trục của cột này: đoạn sau nửa đêm có giá trị âm.
    const origin = span.startMin - seg.day * DAY;

    dragState = {
      type: type,
      colEl: colEl,
      originalColEl: colEl,
      eventEl: eventEl,
      eventId: eventEl.dataset.eventId,
      occDate: eventEl.dataset.occDate,
      date: colEl.dataset.iso,
      originalDate: colEl.dataset.iso,
      seg: seg,
      multiDay: span.days > 0,
      isPoint: span.isPoint === true,
      duration: span.total,
      origin: origin,
      grabOffsetMin: getMinutesFromY(colEl, e.clientY) - origin,
      currentMin: type === "move" ? origin : seg.endMin,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      originalTop: eventEl.style.top,
      originalHeight: eventEl.style.height,
      originalTimeText: timeEl ? timeEl.textContent : ""
    };
    trackPointer(e, e.pointerType === "touch");
  }

  function onPointerMove(e) {
    if (!dragState) return;
    if (isStale()) { cancelGhost(); return; }

    if (potentialDrag && !potentialDrag.longPressTriggered) {
      const dx = e.clientX - potentialDrag.startX;
      const dy = e.clientY - potentialDrag.startY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > LONG_PRESS_MOVE_THRESHOLD) {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        potentialDrag = null;
        return;
      }
    }

    const dx = e.clientX - dragState.startClientX;
    const dy = e.clientY - dragState.startClientY;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (!dragState.moved && distance >= CLICK_THRESHOLD) {
      dragState.moved = true;
    }

    if (!dragState.moved) return;

    lastPointerX = e.clientX;
    lastPointerY = e.clientY;

    if (dragState.type === "create") {
      handleCreateMove(e);
    } else if (dragState.type === "resize") {
      handleResizeMove(e);
    } else if (dragState.type === "move") {
      handleEventMove(e);
    }

    startAutoScroll(dragState.colEl, e.clientX, e.clientY);
  }

  function handleCreateMove(e) {
    const colEl = dragState.colEl;
    let currentMin = getMinutesFromY(colEl, e.clientY);
    currentMin = Cal.date.snapMinutes(currentMin, SNAP_STEP);
    currentMin = Math.max(0, Math.min(24 * 60, currentMin));

    const startMin = Math.min(dragState.anchorMin, currentMin);
    const endMin = Math.max(dragState.anchorMin, currentMin);

    if (endMin - startMin < MIN_DURATION) {
      if (currentMin >= dragState.anchorMin) {
        dragState.currentMin = startMin + MIN_DURATION;
      } else {
        dragState.currentMin = Math.max(MIN_DURATION, endMin);
      }
    } else {
      dragState.currentMin = currentMin;
    }

    const finalStart = Math.min(dragState.anchorMin, dragState.currentMin);
    const finalEnd = Math.max(dragState.anchorMin, dragState.currentMin);

    updateGhost(finalStart, finalEnd);
  }

  function handleResizeMove(e) {
    const colEl = dragState.colEl;
    let currentMin = getMinutesFromY(colEl, e.clientY);
    currentMin = Cal.date.snapMinutes(currentMin, SNAP_STEP);
    currentMin = Math.max(0, Math.min(24 * 60, currentMin));

    const newEndMin = currentMin;
    const startMin = dragState.seg.startMin;

    let finalEndMin = newEndMin;
    if (finalEndMin - startMin < MIN_DURATION) {
      finalEndMin = startMin + MIN_DURATION;
    }
    if (finalEndMin > 24 * 60) finalEndMin = 24 * 60;

    dragState.currentMin = finalEndMin;

    const pxPerHour = getHH();
    const newTop = startMin / 60 * pxPerHour;
    const newHeight = Math.max(MIN_DURATION / 60 * pxPerHour, (finalEndMin - startMin) / 60 * pxPerHour);

    dragState.eventEl.style.top = newTop + "px";
    dragState.eventEl.style.height = newHeight + "px";
    const timeEl = dragState.eventEl.querySelector(".tg-event-time");
    if (timeEl) {
      const dispEnd = finalEndMin === 24 * 60 ? 24 * 60 - 1 : finalEndMin;
      timeEl.textContent = Cal.date.minutesToHHmm(startMin) + " \u2013 " + Cal.date.minutesToHHmm(dispEnd);
    }
  }

  function handleEventMove(e) {
    const body = document.querySelector(".tg-body");
    if (!body) return;

    const colEls = body.querySelectorAll(".tg-daycol");
    let targetCol = null;
    for (const col of colEls) {
      const rect = col.getBoundingClientRect();
      if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
        targetCol = col;
        break;
      }
    }

    if (!targetCol) targetCol = dragState.colEl;

    let currentMin = Cal.date.snapMinutes(getMinutesFromY(targetCol, e.clientY) - dragState.grabOffsetMin, SNAP_STEP);
    // Sự kiện một ngày bị chặn trong ngày; sự kiện qua đêm được trượt qua nửa đêm.
    if (!dragState.multiDay) {
      const maxStart = dragState.isPoint ? (DAY - 15) : (DAY - dragState.duration);
      currentMin = Math.max(0, Math.min(maxStart, currentMin));
    }

    dragState.currentMin = currentMin;
    dragState.date = targetCol.dataset.iso;

    if (targetCol !== dragState.colEl) {
      targetCol.appendChild(dragState.eventEl);
      dragState.colEl = targetCol;
    }

    const endMin = currentMin + dragState.duration;
    const style = dragState.eventEl.style;
    const pxPerHour = getHH();
    if (dragState.multiDay) {
      // Chỉ vẽ phần nằm trong cột đang trỏ tới.
      const top = Math.max(0, Math.min(DAY - MIN_DURATION, currentMin));
      const bottom = Math.max(top + MIN_DURATION, Math.min(DAY, endMin));
      style.top = top / 60 * pxPerHour + "px";
      style.height = (bottom - top) / 60 * pxPerHour + "px";
    } else {
      style.top = currentMin / 60 * pxPerHour + "px";
    }
    const timeEl = dragState.eventEl.querySelector(".tg-event-time");
    if (timeEl) {
      timeEl.textContent = dragState.isPoint
        ? wrapHHmm(currentMin)
        : (wrapHHmm(currentMin) + " \u2013 " + (dragState.multiDay ? wrapHHmm(endMin) : toEndHHmm(endMin)));
    }
  }

  function onPointerUp(e) {
    if (!dragState) {
      cleanup();
      return;
    }

    if (isStale()) { cancelGhost(); return; }

    stopAutoScroll();

    if (dragState.type === "create") {
      handleCreateUp(e);
    } else if (dragState.type === "resize") {
      handleResizeUp(e);
    } else if (dragState.type === "move") {
      handleMoveUp(e);
    }
  }

  function handleCreateUp(e) {
    const colEl = dragState.colEl;
    const anchorMin = dragState.anchorMin;
    const currentMin = dragState.currentMin;
    const moved = dragState.moved;

    if (!moved) {
      let snappedStart = Cal.date.snapMinutes(anchorMin, 30);
      if (snappedStart > 23 * 60 + 45) snappedStart = 23 * 60 + 45;
      // also snap to 30 boundary? Actually spec says clamp max 23:45
      const endMin = Math.min(24 * 60, snappedStart + 60);
      const ghostRect = ghostEl ? ghostEl.getBoundingClientRect() : colEl.getBoundingClientRect();
      updateGhost(snappedStart, endMin);
      cleanup();
      openQuickCreate(colEl.dataset.iso, snappedStart, endMin, ghostRect);
      return;
    }

    const startMin = Math.min(anchorMin, currentMin);
    let endMin = Math.max(anchorMin, currentMin);

    if (endMin - startMin < MIN_DURATION) {
      endMin = startMin + MIN_DURATION;
    }
    if (endMin > 24 * 60) endMin = 24 * 60;

    const ghostRect = ghostEl ? ghostEl.getBoundingClientRect() : colEl.getBoundingClientRect();
    cleanup();
    openQuickCreate(colEl.dataset.iso, startMin, endMin, ghostRect);
    armSwallowClick();
  }

  function handleResizeUp() {
    const st = dragState;
    const endMin = st.currentMin;
    cleanup();
    if (!st.moved) return;
    armSwallowClick();
    if (toEndHHmm(endMin) === toEndHHmm(st.seg.endMin)) { revertEventDom(st); return; }
    const ok = Cal.interactions.commitResize({
      eventId: st.eventId,
      occDate: st.occDate,
      startMin: st.seg.startMin,
      endMin: endMin,
      segDate: st.originalDate
    });
    if (!ok) restoreRejected(st);
  }

  function handleMoveUp() {
    const st = dragState;
    const startMin = st.seg.startMin + (st.currentMin - st.origin);
    cleanup();
    if (!st.moved) return;
    armSwallowClick();
    if (st.date === st.originalDate && st.currentMin === st.origin) { revertEventDom(st); return; }
    const ok = Cal.interactions.commitMove({
      eventId: st.eventId,
      occDate: st.occDate,
      date: st.date,
      startMin: startMin,
      endMin: startMin + (st.seg.endMin - st.seg.startMin),
      segDate: st.originalDate
    });
    if (!ok) restoreRejected(st);
  }

  // 24:00 cùng ngày không biểu diễn được, lưu là 23:59.
  function toEndHHmm(endMin) { return Cal.date.minutesToHHmm(endMin >= DAY ? DAY - 1 : endMin); }

  // Sự kiện (hoặc buổi occDate của chuỗi) còn trong store không.
  function stillExists(eventId, occDate) {
    const ev = findEvent(eventId);
    if (!ev) return false;
    return !(ev.recurrence && occDate) || Cal.store.expandEventInRange(ev, occDate, occDate).some(function (o) { return o.date === occDate; });
  }

  function failText(base, gone) {
    if (Cal.store.isReadOnly()) return base + ": lịch đang ở chế độ chỉ đọc";
    if (gone) return base + ": mục này không còn nữa, có thể đã bị xóa ở máy khác";
    if (Cal.store.lastSaveReason() === "quota") return base + ": bộ nhớ trình duyệt đã đầy";
    return base;
  }

  // Ghi thời gian mới cho sự kiện, hoặc tách riêng buổi occDate nếu là chuỗi lặp. Một lần ghi, một toast có Hoàn tác.
  function applyTimes(eventId, occDate, patch, doneText, errorText) {
    const ev = findEvent(eventId);
    const undo = Cal.store.undoPoint();
    const res = ev && ev.recurrence && occDate
      ? Cal.store.detachOccurrence(eventId, occDate, patch)
      : Cal.store.updateEvent(eventId, patch);
    if (!res) {
      Cal.toast.show(failText(errorText, !stillExists(eventId, occDate)), { type: "error" });
      return false;
    }
    if (Cal.audio && typeof Cal.audio.playSfx === "function") Cal.audio.playSfx("drop");
    Cal.toast.show(doneText, {
      type: "info",
      timeout: 7000,
      actionLabel: "Hoàn tác",
      onAction: function () {
        if (!undo()) Cal.toast.show(failText("Không thể hoàn tác", false), { type: "error" });
      }
    });
    return true;
  }

  // date, startMin, endMin: chỗ mới của ĐOẠN đang kéo. segDate: ngày cũ của đoạn đó (bỏ trống = đoạn đầu).
  // Sự kiện nhiều ngày: lấy độ dời của đoạn rồi dời cả sự kiện, nên startMin có thể âm. Trả true nếu đã ghi.
  function commitMove(params) {
    const ev = findEvent(params.eventId);
    const span = ev ? spanOf(ev, params.occDate) : null;
    let patch;
    if (span && span.days > 0) {
      const seg = segmentOf(span, params.segDate, 0);
      const segDate = shiftISO(span.date, seg.day);
      const start = span.startMin + dayDiff(segDate, params.date) * DAY + params.startMin - seg.startMin;
      const end = start + span.total;
      patch = {
        date: shiftISO(span.date, Math.floor(start / DAY)),
        start: wrapHHmm(start),
        endDate: shiftISO(span.date, Math.floor(end / DAY)),
        end: wrapHHmm(end)
      };
    } else if (ev && ev.pointInTime === true) {
      const startStr = Cal.date.minutesToHHmm(Math.max(0, Math.min(DAY - 1, params.startMin)));
      patch = { date: params.date, start: startStr, endDate: null, end: startStr, pointInTime: true };
    } else {
      patch = { date: params.date, start: Cal.date.minutesToHHmm(params.startMin), endDate: null, end: toEndHHmm(params.endMin) };
    }
    return applyTimes(params.eventId, params.occDate, patch, "Đã di chuyển lịch hẹn", "Không thể di chuyển lịch hẹn");
  }

  // Chỉ đổi giờ kết thúc. segDate: ngày của đoạn đang kéo (bỏ trống = đoạn cuối); đoạn khác bị từ chối.
  function commitResize(params) {
    const ev = findEvent(params.eventId);
    if (ev && ev.pointInTime === true) return false;
    const span = ev ? spanOf(ev, params.occDate) : null;
    if (span && !segmentOf(span, params.segDate, span.days).isLast) return false;
    return applyTimes(params.eventId, params.occDate, { end: toEndHHmm(params.endMin) }, "Đã đổi thời lượng sự kiện", "Không thể đổi thời lượng sự kiện");
  }

  // Trả khối về đúng chỗ, cỡ và chữ như lúc chưa kéo.
  function revertEventDom(st) {
    if (!st || !st.eventEl) return;
    const timeEl = st.eventEl.querySelector(".tg-event-time");
    if (timeEl) timeEl.textContent = st.originalTimeText;
    if (st.eventEl.parentNode !== st.originalColEl) st.originalColEl.appendChild(st.eventEl);
    st.eventEl.style.top = st.originalTop;
    st.eventEl.style.height = st.originalHeight;
  }

  // Store từ chối thì không có thông báo vẽ lại: tự đưa lưới về đúng dữ liệu.
  function restoreRejected(st) {
    if (stillExists(st.eventId, st.occDate)) revertEventDom(st);
    else st.eventEl.remove();
  }

  // Lưới đã bị vẽ lại, cột đang kéo không còn trên màn hình.
  function isStale() {
    return !!viewEl && !viewEl.contains(dragState.originalColEl || dragState.colEl);
  }

  function onPointerCancel() {
    if (dragState) cancelGhost();
  }

  function cancelGhost() {
    revertEventDom(dragState);
    removeGhost();
    cleanup();
  }

  // Store đổi (snapshot, tab khác, hay chính máy này) là lịch vẽ lại: bỏ mọi lượt kéo đang dở.
  function cancelActiveDrags() {
    if (cancelPress) cancelPress();
    if (dragState) cancelGhost();
    clearMonthDrag();
    const dragging = !!(Cal.tasks && typeof Cal.tasks.getActiveDragPayload === "function" && Cal.tasks.getActiveDragPayload());
    if (dragging || (ghostEl && ghostEl.dataset.taskGhost === "1")) {
      taskDragDead = true;
      clearTaskGhost();
      clearTaskPayload();
    }
  }

  function onKeyDown(e) {
    if (e.key === "Escape" && dragState) {
      cancelGhost();
    }
  }

  function cleanup() {
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", onPointerCancel);
    document.removeEventListener("keydown", onKeyDown);
    document.body.style.userSelect = "";
    stopAutoScroll();
    if (dragState && dragState.captureEl) {
      try { dragState.captureEl.releasePointerCapture(dragState.pointerId); } catch (_) {}
    }
    if (touchMoveHandler) {
      document.removeEventListener("touchmove", touchMoveHandler, { passive: false });
      touchMoveHandler = null;
    }
    if (dragState && dragState.colEl) {
      dragState.colEl.style.touchAction = "";
    }
    dragState = null;
    potentialDrag = null;
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  let monthDragPayload = null;

  function clearMonthDrag() {
    monthDragPayload = null;
    if (!viewEl) return;
    viewEl.querySelectorAll(".month-cell.drag-over").forEach(function (c) { c.classList.remove("drag-over"); });
    viewEl.querySelectorAll(".month-event.dragging").forEach(function (el) { el.classList.remove("dragging"); });
  }

  // Ngày dưới con trỏ. Thanh nhiều ngày nằm trong ô đầu nhưng phủ sang các ô sau, nên phải tính theo hoành độ.
  function monthDateAt(e) {
    const cell = e.target.closest(".month-cell");
    if (!cell || !cell.dataset.iso) return null;
    const bar = e.target.closest(".month-event-span");
    const days = bar ? parseInt(bar.style.getPropertyValue("--span-days"), 10) || 1 : 1;
    if (days < 2) return cell.dataset.iso;
    const rect = bar.getBoundingClientRect();
    const idx = rect.width > 0 ? Math.floor((e.clientX - rect.left) / rect.width * days) : 0;
    return shiftISO(cell.dataset.iso, Math.max(0, Math.min(days - 1, idx || 0)));
  }

  function initMonthDrag(vc) {
    vc.addEventListener("dragstart", function (e) {
      if (Cal.store.isReadOnly()) { e.preventDefault(); return; }
      const evEl = e.target.closest(".month-event");
      if (!evEl) return;
      monthDragPayload = {
        eventId: evEl.dataset.eventId,
        occDate: evEl.dataset.occDate || null,
        fromDate: monthDateAt(e) // ngày được nắm, không nhất thiết là ngày đầu
      };
      evEl.classList.add("dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        try { e.dataTransfer.setData("text/plain", monthDragPayload.eventId); } catch (_) {}
      }
    });
    vc.addEventListener("dragover", function (e) {
      if (!monthDragPayload) return;
      const iso = monthDateAt(e);
      if (!iso) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      vc.querySelectorAll(".month-cell").forEach(function (c) { c.classList.toggle("drag-over", c.dataset.iso === iso); });
    });
    vc.addEventListener("dragleave", function (e) {
      const cell = e.target.closest(".month-cell");
      if (cell && !cell.contains(e.relatedTarget)) cell.classList.remove("drag-over");
    });
    vc.addEventListener("dragend", clearMonthDrag);
    vc.addEventListener("drop", function (e) {
      if (!monthDragPayload) return;
      const targetDate = monthDateAt(e);
      if (!targetDate) return;
      e.preventDefault();
      const payload = monthDragPayload;
      clearMonthDrag();
      const days = payload.fromDate ? dayDiff(payload.fromDate, targetDate) : 0;
      if (days === 0) return;
      const ev = findEvent(payload.eventId);
      const span = ev ? spanOf(ev, payload.occDate) : null;
      const newDate = span ? shiftISO(span.date, days) : targetDate;
      applyTimes(payload.eventId, payload.occDate, {
        date: newDate,
        endDate: span && span.days > 0 ? shiftISO(newDate, span.days) : null
      }, "Đã chuyển sự kiện sang " + newDate, "Không thể di chuyển sự kiện");
    });
  }

  function hasTaskDragType(dt) {
    if (!dt || !dt.types) return false;
    if (typeof dt.types.includes === "function") return dt.types.includes("application/x-cal-task");
    return Array.prototype.indexOf.call(dt.types, "application/x-cal-task") !== -1;
  }

  function getActiveTaskPayload(e) {
    if (Cal.tasks && typeof Cal.tasks.getActiveDragPayload === "function") {
      const p = Cal.tasks.getActiveDragPayload();
      if (p) return p;
    }
    if (e && e.dataTransfer && typeof e.dataTransfer.getData === "function") {
      try {
        const raw = e.dataTransfer.getData("application/x-cal-task");
        if (raw) return JSON.parse(raw);
      } catch (_) {}
    }
    return null;
  }

  function clearTaskGhost() {
    if (ghostEl && ghostEl.dataset && ghostEl.dataset.taskGhost === "1") {
      removeGhost();
    }
  }

  function clearTaskPayload() {
    if (Cal.tasks && typeof Cal.tasks.clearActiveDragPayload === "function") Cal.tasks.clearActiveDragPayload();
  }

  function initTaskDrop(vc) {
    vc.addEventListener("dragover", function (e) {
      if (monthDragPayload) return;
      if (Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly()) return;
      const activePayload = (Cal.tasks && typeof Cal.tasks.getActiveDragPayload === "function")
        ? Cal.tasks.getActiveDragPayload()
        : null;
      if (!activePayload && !hasTaskDragType(e.dataTransfer)) return;
      // Có payload mới nghĩa là lượt kéo mới; còn không thì vẫn là lượt đã bị hủy.
      if (activePayload) taskDragDead = false;
      if (taskDragDead) return;

      const col = e.target && e.target.closest ? e.target.closest(".tg-daycol") : null;
      if (!col) {
        clearTaskGhost();
        return;
      }

      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";

      const durationMin = (activePayload && typeof activePayload.durationMin === "number" && isFinite(activePayload.durationMin))
        ? Math.max(15, Math.min(480, Math.round(activePayload.durationMin)))
        : 60;
      const rawMin = getMinutesFromY(col, e.clientY);
      let startMin = Cal.date.snapMinutes(rawMin, SNAP_STEP);
      startMin = Math.max(0, Math.min(23 * 60 + 45, startMin));
      const endMin = Math.min(24 * 60, startMin + durationMin);

      if (!ghostEl || ghostEl.parentElement !== col || ghostEl.dataset.taskGhost !== "1") {
        removeGhost();
        createGhost(col, startMin, endMin, activePayload && activePayload.categoryId);
        if (ghostEl) ghostEl.dataset.taskGhost = "1";
      } else {
        updateGhost(startMin, endMin);
      }
      if (labelEl && activePayload && activePayload.title) {
        const dispEnd = endMin === 24 * 60 ? 24 * 60 - 1 : endMin;
        labelEl.textContent = Cal.date.minutesToHHmm(startMin) + " \u2013 " + Cal.date.minutesToHHmm(dispEnd) + " \u00b7 " + activePayload.title;
      }
    });

    vc.addEventListener("dragleave", function (e) {
      if (!ghostEl || ghostEl.dataset.taskGhost !== "1") return;
      if (!e.relatedTarget || !vc.contains(e.relatedTarget)) {
        clearTaskGhost();
      }
    });

    vc.addEventListener("drop", function (e) {
      if (monthDragPayload) return;
      const col = e.target && e.target.closest ? e.target.closest(".tg-daycol") : null;
      const payload = getActiveTaskPayload(e);
      const dead = taskDragDead;
      taskDragDead = false;
      clearTaskGhost();
      clearTaskPayload(); // trước khi ghi: thông báo của chính lần ghi này không phải là snapshot chen ngang
      if (dead || !col || !payload || !payload.taskId) return;
      if (Cal.store && typeof Cal.store.isReadOnly === "function" && Cal.store.isReadOnly()) return;

      e.preventDefault();
      const durationMin = (typeof payload.durationMin === "number" && isFinite(payload.durationMin))
        ? Math.max(15, Math.min(480, Math.round(payload.durationMin)))
        : 60;
      const rawMin = getMinutesFromY(col, e.clientY);
      let startMin = Cal.date.snapMinutes(rawMin, SNAP_STEP);
      startMin = Math.max(0, Math.min(23 * 60 + 45, startMin));
      const endMin = Math.min(24 * 60, startMin + durationMin);
      const displayEnd = endMin >= 24 * 60 ? 24 * 60 - 1 : endMin;
      const startStr = Cal.date.minutesToHHmm(startMin);
      const endStr = Cal.date.minutesToHHmm(displayEnd);

      const res = Cal.store && typeof Cal.store.scheduleTask === "function"
        ? Cal.store.scheduleTask(payload.taskId, { date: col.dataset.iso, start: startStr, end: endStr })
        : null;

      if (res && res.event) {
        if (Cal.audio && typeof Cal.audio.playSfx === "function") Cal.audio.playSfx("drop");
        if (interactionHooks && typeof interactionHooks.onTaskScheduled === "function") {
          interactionHooks.onTaskScheduled(res);
        } else if (Cal.toast) {
          Cal.toast.show("Đã lên lịch: " + res.event.title + " (" + startStr + " \u2013 " + endStr + ")", {
            type: "success",
            timeout: 7000,
            actionLabel: "Hoàn tác",
            onAction: function () {
              Cal.store.deleteEvent(res.event.id);
            }
          });
        }
      } else if (Cal.toast) {
        const gone = !Cal.store.getTasks().some(function (t) { return t.id === payload.taskId; });
        Cal.toast.show(failText("Không thể lên lịch công việc", gone), { type: "error" });
      }
    });

    document.addEventListener("dragend", function () {
      taskDragDead = false;
      clearTaskGhost();
      clearTaskPayload();
    });
  }

  function clearZoomSaveTimer() {
    if (zoomSaveTimer) {
      clearTimeout(zoomSaveTimer);
      zoomSaveTimer = null;
    }
  }

  function applyZoomDom(vc, body, nextHH) {
    if (Cal.views && typeof Cal.views.applyHourHeight === "function") {
      Cal.views.applyHourHeight(nextHH, vc);
      return;
    }
    const val = nextHH + "px";
    const wrap = body && body.closest ? body.closest(".timegrid") : null;
    if (wrap && wrap.style && typeof wrap.style.setProperty === "function") wrap.style.setProperty("--hh", val);
    if (body && body.style && typeof body.style.setProperty === "function") body.style.setProperty("--hh", val);
    const label = vc && typeof vc.querySelector === "function" ? vc.querySelector(".tg-zoom-label") : null;
    if (label) label.textContent = val;
  }

  function scheduleZoomSave(targetHH) {
    clearZoomSaveTimer();
    zoomSaveTimer = setTimeout(function () {
      zoomSaveTimer = null;
      if (!Cal.store || typeof Cal.store.setSettings !== "function") return;
      if (Cal.store.isReadOnly && Cal.store.isReadOnly()) return;
      const storedHH = typeof Cal.store.getSettings === "function" ? Cal.store.getSettings().hourHeight : null;
      if (storedHH !== targetHH) {
        Cal.store.setSettings({ hourHeight: targetHH });
      }
    }, ZOOM_SAVE_DEBOUNCE_MS);
  }

  function initTimelineZoom(vc) {
    wheelHandler = function (e) {
      if (!e.ctrlKey && !e.metaKey) return;
      const body = e.target && e.target.closest ? e.target.closest(".tg-body") : null;
      if (!body) return;

      e.preventDefault();
      const oldHH = getHH();
      const delta = e.deltaY < 0 ? 6 : -6;
      const nextHH = Math.max(36, Math.min(84, Math.round(oldHH + delta)));
      if (nextHH === oldHH) return;

      const oldScrollTop = Number(body.scrollTop) || 0;
      const grid = body.querySelector(".tg-grid");
      let cursorHour;
      if (grid) {
        const gridRect = grid.getBoundingClientRect();
        cursorHour = Math.max(0, (e.clientY - gridRect.top) / oldHH);
      } else {
        const bodyRect = body.getBoundingClientRect();
        cursorHour = Math.max(0, (e.clientY - bodyRect.top + oldScrollTop) / oldHH);
      }

      if (Cal.views && typeof Cal.views.setHourHeight === "function") {
        Cal.views.setHourHeight(nextHH);
      }
      applyZoomDom(vc, body, nextHH);
      body.scrollTop = Math.max(0, Math.round(oldScrollTop + cursorHour * (nextHH - oldHH)));
      scheduleZoomSave(nextHH);
    };
    vc.addEventListener("wheel", wheelHandler, { passive: false });
  }

  function prefersReducedMotion() {
    return typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function hasBlockingOverlayOrSelection(target) {
    if (dragState) return true;
    if (target && typeof target.closest === "function") {
      if (target.closest("input, textarea, select, [contenteditable='true']")) return true;
    }
    if (typeof document !== "undefined" && typeof document.querySelector === "function") {
      if (document.querySelector(".picker-popover, .dp-popover, .tp-popover, .sel-popover")) return true;
      const modalRoot = document.getElementById("modal-root");
      if (modalRoot && modalRoot.classList && !modalRoot.classList.contains("hidden")) return true;
    }
    if (typeof window !== "undefined" && typeof window.getSelection === "function") {
      try {
        const sel = window.getSelection();
        if (sel && String(sel).length > 0) return true;
      } catch (e) {}
    }
    return false;
  }

  function readTouchPoint(e, preferChanged) {
    const list = preferChanged ? (e.changedTouches || e.touches) : (e.touches || e.changedTouches);
    if (list && list.length > 0) return { x: list[0].clientX, y: list[0].clientY, count: list.length };
    if (typeof e.clientX === "number" && typeof e.clientY === "number") return { x: e.clientX, y: e.clientY, count: 1 };
    return null;
  }

  function initTouchSwipe(vc) {
    swipeStartHandler = function (e) {
      swipeState = null;
      if (!interactionHooks || typeof interactionHooks.onSwipeNavigate !== "function") return;
      if (e.touches && e.touches.length > 1) return;
      if (hasBlockingOverlayOrSelection(e.target)) return;
      const pt = readTouchPoint(e, false);
      if (!pt) return;
      swipeState = {
        startX: pt.x,
        startY: pt.y,
        lastX: pt.x,
        lastY: pt.y,
        startTime: Date.now(),
        lockedVertical: false,
        cancelled: false
      };
    };

    swipeMoveHandler = function (e) {
      if (!swipeState || swipeState.cancelled) return;
      if (dragState || (e.touches && e.touches.length > 1)) {
        swipeState.cancelled = true;
        return;
      }
      const pt = readTouchPoint(e, false);
      if (!pt) return;
      swipeState.lastX = pt.x;
      swipeState.lastY = pt.y;
      const absX = Math.abs(pt.x - swipeState.startX);
      const absY = Math.abs(pt.y - swipeState.startY);
      if (absY > 14 && absX <= absY * SWIPE_AXIS_RATIO) {
        swipeState.lockedVertical = true;
      }
    };

    swipeEndHandler = function (e) {
      const s = swipeState;
      swipeState = null;
      if (!s || s.cancelled || s.lockedVertical) return;
      if (hasBlockingOverlayOrSelection(e.target)) return;
      const pt = readTouchPoint(e, true) || { x: s.lastX, y: s.lastY };
      const dx = pt.x - s.startX;
      const dy = pt.y - s.startY;
      const dt = Date.now() - s.startTime;
      if (dt > SWIPE_MAX_MS) return;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX > SWIPE_MIN_X && absX > absY * SWIPE_AXIS_RATIO) {
        if (interactionHooks && typeof interactionHooks.onSwipeNavigate === "function") {
          interactionHooks.onSwipeNavigate(dx < 0 ? 1 : -1);
        }
      }
    };

    swipeCancelHandler = function () {
      swipeState = null;
    };

    vc.addEventListener("touchstart", swipeStartHandler, { passive: true });
    vc.addEventListener("touchmove", swipeMoveHandler, { passive: true });
    vc.addEventListener("touchend", swipeEndHandler, { passive: true });
    vc.addEventListener("touchcancel", swipeCancelHandler, { passive: true });
  }

  function attachSheetDismiss(sheetEl, onDismiss, opts) {
    if (!sheetEl || typeof onDismiss !== "function") return function () {};
    const options = opts && typeof opts === "object" ? opts : {};
    const threshold = typeof options.threshold === "number" ? options.threshold : SHEET_DISMISS_MIN_Y;
    let st = null;

    function clearTransform() {
      if (sheetEl.style) {
        sheetEl.style.transform = "";
        sheetEl.style.transition = "";
      }
    }

    function onStart(e) {
      st = null;
      if (e.touches && e.touches.length > 1) return;
      const scrollHost = typeof options.getScrollHost === "function" ? options.getScrollHost() : sheetEl;
      const scrollTop = scrollHost && typeof scrollHost.scrollTop === "number" ? scrollHost.scrollTop : 0;
      const inHandle = e.target && typeof e.target.closest === "function" && e.target.closest(".sheet-handle, .sheet-header, .modal-header");
      if (scrollTop > 0 && !inHandle) return;
      const pt = readTouchPoint(e, false);
      if (!pt) return;
      st = { startX: pt.x, startY: pt.y, dy: 0, active: false, cancelled: false };
    }

    function onMove(e) {
      if (!st || st.cancelled) return;
      if (e.touches && e.touches.length > 1) { st.cancelled = true; clearTransform(); return; }
      const pt = readTouchPoint(e, false);
      if (!pt) return;
      const dx = pt.x - st.startX;
      const dy = pt.y - st.startY;
      if (!st.active) {
        if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) { st.cancelled = true; return; }
        if (dy < 8) return;
        if (dy > Math.abs(dx) * 1.4) st.active = true;
        else return;
      }
      st.dy = Math.max(0, dy);
      if (!prefersReducedMotion() && sheetEl.style) {
        sheetEl.style.transition = "none";
        sheetEl.style.transform = "translateY(" + Math.round(st.dy) + "px)";
      }
    }

    function onEnd(e) {
      const cur = st;
      st = null;
      if (!cur || cur.cancelled || !cur.active) {
        clearTransform();
        return;
      }
      const pt = readTouchPoint(e, true);
      const finalDy = pt ? Math.max(cur.dy, pt.y - cur.startY) : cur.dy;
      clearTransform();
      if (finalDy >= threshold) {
        onDismiss();
      }
    }

    function onCancel() {
      st = null;
      clearTransform();
    }

    sheetEl.addEventListener("touchstart", onStart, { passive: true });
    sheetEl.addEventListener("touchmove", onMove, { passive: true });
    sheetEl.addEventListener("touchend", onEnd, { passive: true });
    sheetEl.addEventListener("touchcancel", onCancel, { passive: true });

    return function detach() {
      st = null;
      clearTransform();
      sheetEl.removeEventListener("touchstart", onStart, { passive: true });
      sheetEl.removeEventListener("touchmove", onMove, { passive: true });
      sheetEl.removeEventListener("touchend", onEnd, { passive: true });
      sheetEl.removeEventListener("touchcancel", onCancel, { passive: true });
    };
  }

  function destroy() {
    clearZoomSaveTimer();
    cancelActiveDrags();
    swipeState = null;
    if (typeof storeUnsub === "function") {
      storeUnsub();
      storeUnsub = null;
    }
    if (viewEl) {
      viewEl.removeEventListener("pointerdown", onPointerDown);
      viewEl.removeEventListener("pointerover", hideInnerHandle);
      if (wheelHandler) {
        viewEl.removeEventListener("wheel", wheelHandler, { passive: false });
      }
      if (swipeStartHandler) viewEl.removeEventListener("touchstart", swipeStartHandler, { passive: true });
      if (swipeMoveHandler) viewEl.removeEventListener("touchmove", swipeMoveHandler, { passive: true });
      if (swipeEndHandler) viewEl.removeEventListener("touchend", swipeEndHandler, { passive: true });
      if (swipeCancelHandler) viewEl.removeEventListener("touchcancel", swipeCancelHandler, { passive: true });
    }
    wheelHandler = null;
    swipeStartHandler = null;
    swipeMoveHandler = null;
    swipeEndHandler = null;
    swipeCancelHandler = null;
    viewEl = null;
    initialized = false;
  }

  function init(hooks) {
    interactionHooks = hooks && typeof hooks === "object" ? hooks : {};
    if (initialized) return;
    const vc = document.getElementById("view-container");
    if (!vc) return;
    initialized = true;
    viewEl = vc;
    storeUnsub = Cal.store.subscribe(cancelActiveDrags);
    vc.addEventListener("pointerdown", onPointerDown);
    vc.addEventListener("pointerover", hideInnerHandle);
    initMonthDrag(vc);
    initTaskDrop(vc);
    initTimelineZoom(vc);
    initTouchSwipe(vc);
  }

  Cal.interactions = {
    init: init,
    destroy: destroy,
    cancelGhost: cancelGhost,
    commitMove: commitMove,
    commitResize: commitResize,
    attachSheetDismiss: attachSheetDismiss
  };
})();