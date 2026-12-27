(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const WEEKDAY_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
  const MONTH_NAMES = [
    "Tháng 1", "Tháng 2", "Tháng 3", "Tháng 4", "Tháng 5", "Tháng 6",
    "Tháng 7", "Tháng 8", "Tháng 9", "Tháng 10", "Tháng 11", "Tháng 12"
  ];

  const TYPEAHEAD_MS = 700;
  const OUTSIDE_FOCUS = "button, input, select, textarea, a[href], [tabindex]:not([tabindex='-1'])";

  let openPopover = null;

  function closeAllPopovers() {
    if (openPopover) openPopover.close();
  }

  document.addEventListener("click", function (e) {
    if (!openPopover || openPopover.element.contains(e.target)) return;
    openPopover.close({ commit: true });
    // Bấm thẳng vào một ô khác: lúc mousedown bẫy đã kéo focus về popover, giờ trả cho ô đó.
    const target = e.target && typeof e.target.closest === "function" ? e.target.closest(OUTSIDE_FOCUS) : null;
    if (target && target.isConnected && !target.disabled) target.focus();
  });

  // Chỉ tới đây khi focus đang ở ngoài popover (vd body); bên trong đã có listener riêng.
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && openPopover) {
      closeAllPopovers();
    }
  });

  function placePopover(el, trigger) {
    const t = trigger.getBoundingClientRect();
    const p = el.getBoundingClientRect();
    let left = t.left;
    let top = t.bottom + 4;
    if (left + p.width > window.innerWidth - 8) left = window.innerWidth - p.width - 8;
    if (left < 8) left = 8;
    if (top + p.height > window.innerHeight - 8) top = t.top - p.height - 4;
    if (top < 8) top = 8;
    el.style.left = left + "px";
    el.style.top = top + "px";
  }

  // Khung chung của ba bộ chọn: popover gắn vào body, giữ focus bên trong, đóng thì trả focus về nút mở.
  // build(el) dựng nội dung và trả { focusFirst(), commit()? }; commit chạy khi bấm ra ngoài.
  function createPopover(trigger, className, label, build) {
    let view = null;
    let release = null;
    let observer = null;

    const popover = {
      element: null,
      isOpen: false,

      open: function () {
        if (popover.isOpen) return;
        closeAllPopovers();

        const el = document.createElement("div");
        el.className = "picker-popover pixel-popover " + className;
        el.setAttribute("role", "dialog");
        el.setAttribute("aria-modal", "true");
        el.setAttribute("aria-label", label);
        el.setAttribute("tabindex", "-1"); // bấm vào khoảng trống trong popover không làm rơi focus
        popover.element = el;
        view = build(el);
        el.addEventListener("keydown", function (e) {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation(); // modal bên dưới không được thấy phím này
          popover.close();
        });
        document.body.appendChild(el);
        placePopover(el, trigger);

        popover.isOpen = true;
        openPopover = popover;
        trigger.setAttribute("aria-expanded", "true");

        // Safari không focus nút khi bấm chuột: focus trước để bẫy nhớ đúng nơi trả về.
        trigger.focus();
        release = Cal.dialog.trap(el);
        view.focusFirst();

        // Modal đóng hoặc vẽ lại khi popover còn mở: nút mở biến mất thì popover đóng theo.
        if (typeof window.MutationObserver === "function" && trigger.isConnected) {
          observer = new window.MutationObserver(function () { if (!trigger.isConnected) popover.close(); });
          observer.observe(document.body, { childList: true, subtree: true });
        }
      },

      close: function (opts) {
        if (!popover.isOpen) return;
        popover.isOpen = false;
        if (openPopover === popover) openPopover = null;
        if (observer) observer.disconnect();
        observer = null;
        if (opts && opts.commit && view.commit) view.commit();
        popover.element.remove();
        popover.element = null;
        view = null;
        trigger.setAttribute("aria-expanded", "false");
        release();
        release = null;
      },

      toggle: function () {
        if (popover.isOpen) popover.close(); else popover.open();
      }
    };

    trigger.addEventListener("click", function (e) {
      e.stopPropagation();
      popover.toggle();
    });
    trigger.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && popover.isOpen) {
        e.stopPropagation();
        popover.close();
      } else if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
        e.preventDefault();
        if (!e.repeat) popover.open(); // giữ phím không mở lại popover vừa đóng
      }
    });
    return popover;
  }

  function hasModifier(e) { return e.ctrlKey || e.altKey || e.metaKey; }
  function isPickKey(e) { return e.key === "Enter" || e.key === " "; }

  // Trong một nhóm chỉ một mục nằm trong vòng Tab, các mục khác đi bằng mũi tên.
  function setTabStop(items, active) {
    items.forEach(function (el) { el.setAttribute("tabindex", el === active ? "0" : "-1"); });
  }

  // Mục kế tiếp khi bấm ↑ ↓ Home End (quay vòng), null nếu phím khác.
  function stepItem(items, current, key) {
    const i = items.indexOf(current);
    if (key === "ArrowDown") return items[(i + 1) % items.length];
    if (key === "ArrowUp") return items[(Math.max(i, 0) - 1 + items.length) % items.length];
    if (key === "Home") return items[0];
    if (key === "End") return items[items.length - 1];
    return null;
  }

  function scrollItem(el, block) {
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: block });
  }

  function createSVGIcon(name) {
    if (Cal.icons && typeof Cal.icons.svg === "function" && Cal.icons.has && Cal.icons.has(name)) {
      const icon = Cal.icons.svg(name, { size: 16 });
      if (icon) return icon;
    }
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.style.display = "block";

    if (name === "calendar") {
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", "3");
      rect.setAttribute("y", "4");
      rect.setAttribute("width", "18");
      rect.setAttribute("height", "18");
      rect.setAttribute("rx", "2");
      rect.setAttribute("ry", "2");
      svg.appendChild(rect);
      const line1 = document.createElementNS(ns, "line");
      line1.setAttribute("x1", "16");
      line1.setAttribute("y1", "2");
      line1.setAttribute("x2", "16");
      line1.setAttribute("y2", "6");
      svg.appendChild(line1);
      const line2 = document.createElementNS(ns, "line");
      line2.setAttribute("x1", "8");
      line2.setAttribute("y1", "2");
      line2.setAttribute("x2", "8");
      line2.setAttribute("y2", "6");
      svg.appendChild(line2);
      const line3 = document.createElementNS(ns, "line");
      line3.setAttribute("x1", "3");
      line3.setAttribute("y1", "10");
      line3.setAttribute("x2", "21");
      line3.setAttribute("y2", "10");
      svg.appendChild(line3);
    } else if (name === "clock") {
      const circle = document.createElementNS(ns, "circle");
      circle.setAttribute("cx", "12");
      circle.setAttribute("cy", "12");
      circle.setAttribute("r", "10");
      svg.appendChild(circle);
      const line1 = document.createElementNS(ns, "line");
      line1.setAttribute("x1", "12");
      line1.setAttribute("y1", "6");
      line1.setAttribute("x2", "12");
      line1.setAttribute("y2", "12");
      svg.appendChild(line1);
      const line2 = document.createElementNS(ns, "line");
      line2.setAttribute("x1", "12");
      line2.setAttribute("y1", "12");
      line2.setAttribute("x2", "16");
      line2.setAttribute("y2", "14");
      svg.appendChild(line2);
    } else if (name === "chevron-down") {
      const polyline = document.createElementNS(ns, "polyline");
      polyline.setAttribute("points", "6 9 12 15 18 9");
      svg.appendChild(polyline);
    } else if (name === "chevron-left") {
      const polyline = document.createElementNS(ns, "polyline");
      polyline.setAttribute("points", "15 18 9 12 15 6");
      svg.appendChild(polyline);
    } else if (name === "chevron-right") {
      const polyline = document.createElementNS(ns, "polyline");
      polyline.setAttribute("points", "9 18 15 12 9 6");
      svg.appendChild(polyline);
    }
    return svg;
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function formatDateVN(date) {
    const dayNames = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
    const dayName = dayNames[date.getDay()];
    return dayName + ", " + pad(date.getDate()) + "/" + pad(date.getMonth() + 1) + "/" + date.getFullYear();
  }

  function formatDateShort(date) {
    return pad(date.getDate()) + "/" + pad(date.getMonth() + 1) + "/" + date.getFullYear();
  }

  function formatTime(date) {
    return pad(date.getHours()) + ":" + pad(date.getMinutes());
  }

  function parseISODate(s) {
    if (typeof s !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    const y = +m[1], mo = +m[2] - 1, da = +m[3];
    const d = new Date(y, mo, da);
    if (d.getFullYear() !== y || d.getMonth() !== mo || d.getDate() !== da) return null;
    return d;
  }

  function parseTime(s) {
    if (typeof s !== "string") return null;
    const m = /^(\d{2}):(\d{2})$/.exec(s);
    if (!m) return null;
    const h = +m[1], mi = +m[2];
    if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
    return h * 60 + mi;
  }

  function toTime(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return pad(h) + ":" + pad(m);
  }

  // Giờ gõ tay: 09:10, 9:10, 9h10, 910, 0910, 9h, 9. Sai thì null.
  function parseTypedTime(raw) {
    const s = String(raw || "").trim().toLowerCase().replace(/\s+/g, "");
    const m = /^(\d{1,2})[:.,h](\d{2})$/.exec(s) || /^(\d{1,2})(\d{2})$/.exec(s) || /^(\d{1,2})h?$/.exec(s);
    return m ? parseTime(pad(m[1]) + ":" + (m[2] || "00")) : null;
  }

  function stripMarks(s) {
    return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
  }

  function createDatePicker(options) {
    const { id, name, value, ariaDescribedBy, ariaRequired } = options || {};

    const wrapper = document.createElement("div");
    wrapper.className = "picker-wrapper";
    wrapper.style.position = "relative";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "picker-trigger date-picker-trigger";
    trigger.setAttribute("data-picker", "date");
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");
    if (ariaDescribedBy) trigger.setAttribute("aria-describedby", ariaDescribedBy);
    if (ariaRequired) trigger.setAttribute("aria-required", "true");

    const display = document.createElement("span");
    display.className = "picker-display";
    trigger.appendChild(display);
    trigger.appendChild(createSVGIcon("calendar"));

    const hiddenInput = document.createElement("input");
    hiddenInput.type = "hidden";
    if (id) hiddenInput.id = id;
    if (name) hiddenInput.name = name;
    wrapper.appendChild(trigger);
    wrapper.appendChild(hiddenInput);

    let currentValue = value || "";
    let currentDate = currentValue ? parseISODate(currentValue) : null;

    function updateDisplay() {
      if (currentDate) {
        display.textContent = formatDateVN(currentDate);
        display.style.color = "";
      } else {
        display.textContent = "Chọn ngày";
        display.style.color = "var(--muted)";
      }
    }

    function setValue(val) {
      currentValue = val || "";
      currentDate = currentValue ? parseISODate(currentValue) : null;
      hiddenInput.value = currentValue;
      updateDisplay();
    }

    function dispatchChange() {
      const event = new Event("change", { bubbles: true });
      wrapper.dispatchEvent(event);
      hiddenInput.dispatchEvent(event);
    }

    updateDisplay();

    const popover = createPopover(trigger, "date-picker-popover", "Chọn ngày", function (el) {
      const header = document.createElement("div");
      header.className = "picker-popover-header";

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "picker-nav-btn";
      prevBtn.setAttribute("aria-label", "Tháng trước");
      prevBtn.appendChild(createSVGIcon("chevron-left"));

      const title = document.createElement("div");
      title.className = "picker-popover-title";
      title.setAttribute("aria-live", "polite");

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "picker-nav-btn";
      nextBtn.setAttribute("aria-label", "Tháng sau");
      nextBtn.appendChild(createSVGIcon("chevron-right"));

      header.appendChild(prevBtn);
      header.appendChild(title);
      header.appendChild(nextBtn);

      const grid = document.createElement("div");
      grid.className = "picker-date-grid";
      grid.setAttribute("role", "grid");
      grid.setAttribute("aria-label", "Chọn ngày");

      const footer = document.createElement("div");
      footer.className = "picker-popover-footer";
      const todayBtn = document.createElement("button");
      todayBtn.type = "button";
      todayBtn.className = "picker-today-btn";
      todayBtn.textContent = "Hôm nay";
      footer.appendChild(todayBtn);

      el.appendChild(header);
      el.appendChild(grid);
      el.appendChild(footer);

      let cursor = currentDate || new Date(); // ngày bàn phím đang đứng, chưa phải ngày đã chọn
      let cells = {};

      function render() {
        const y = cursor.getFullYear(), mo = cursor.getMonth();
        title.textContent = MONTH_NAMES[mo] + " " + y;
        grid.innerHTML = "";
        cells = {};

        const weekdays = document.createElement("div");
        weekdays.className = "picker-weekdays";
        weekdays.setAttribute("role", "row");
        WEEKDAY_ORDER.forEach(function (wd) {
          const cell = document.createElement("div");
          cell.className = "picker-weekday";
          cell.setAttribute("role", "columnheader");
          cell.textContent = WEEKDAY_SHORT[wd];
          weekdays.appendChild(cell);
        });
        grid.appendChild(weekdays);

        const days = document.createElement("div");
        days.className = "picker-days";
        days.setAttribute("role", "rowgroup");
        const today = new Date();
        const startOffset = WEEKDAY_ORDER.indexOf(new Date(y, mo, 1).getDay());
        const total = Math.ceil((startOffset + new Date(y, mo + 1, 0).getDate()) / 7) * 7;
        let row = null;
        for (let i = 0; i < total; i++) {
          if (i % 7 === 0) {
            row = document.createElement("div");
            row.setAttribute("role", "row");
            row.style.display = "contents"; // ô vẫn nằm trên lưới 7 cột của .picker-days
            days.appendChild(row);
          }
          const date = new Date(y, mo, 1 - startOffset + i);
          const isSelected = Boolean(currentDate) && Cal.date.isSameDay(date, currentDate);
          const isToday = Cal.date.isSameDay(date, today);
          const cell = document.createElement("button");
          cell.type = "button";
          cell.className = "picker-day" + (date.getMonth() !== mo ? " other-month" : "") + (isSelected ? " selected" : "") + (isToday ? " today" : "");
          cell.textContent = String(date.getDate());
          cell.setAttribute("role", "gridcell");
          cell.setAttribute("aria-label", formatDateVN(date));
          cell.setAttribute("aria-selected", isSelected ? "true" : "false");
          if (isToday) cell.setAttribute("aria-current", "date");
          cell.setAttribute("tabindex", Cal.date.isSameDay(date, cursor) ? "0" : "-1");
          cell.addEventListener("click", function () { selectDate(date); });
          cells[Cal.date.toISODate(date)] = cell;
          row.appendChild(cell);
        }
        grid.appendChild(days);
      }

      function cursorCell() { return cells[Cal.date.toISODate(cursor)]; }

      function moveTo(date) {
        const sameMonth = date.getMonth() === cursor.getMonth() && date.getFullYear() === cursor.getFullYear();
        const from = cursorCell();
        cursor = date;
        if (sameMonth) {
          from.setAttribute("tabindex", "-1");
          cursorCell().setAttribute("tabindex", "0");
        } else {
          render();
        }
      }

      function selectDate(date) {
        setValue(Cal.date.toISODate(date));
        dispatchChange();
        popover.close();
      }

      prevBtn.addEventListener("click", function () { moveTo(Cal.date.addMonths(cursor, -1)); });
      nextBtn.addEventListener("click", function () { moveTo(Cal.date.addMonths(cursor, 1)); });
      todayBtn.addEventListener("click", function () { selectDate(new Date()); });

      grid.addEventListener("keydown", function (e) {
        if (hasModifier(e)) return;
        if (isPickKey(e)) {
          e.preventDefault();
          if (!e.repeat) selectDate(cursor);
          return;
        }
        const col = WEEKDAY_ORDER.indexOf(cursor.getDay());
        let next = null;
        if (e.key === "ArrowLeft") next = Cal.date.addDays(cursor, -1);
        else if (e.key === "ArrowRight") next = Cal.date.addDays(cursor, 1);
        else if (e.key === "ArrowUp") next = Cal.date.addDays(cursor, -7);
        else if (e.key === "ArrowDown") next = Cal.date.addDays(cursor, 7);
        else if (e.key === "Home") next = Cal.date.addDays(cursor, -col);
        else if (e.key === "End") next = Cal.date.addDays(cursor, 6 - col);
        else if (e.key === "PageUp") next = Cal.date.addMonths(cursor, e.shiftKey ? -12 : -1);
        else if (e.key === "PageDown") next = Cal.date.addMonths(cursor, e.shiftKey ? 12 : 1);
        if (!next) return;
        e.preventDefault();
        moveTo(next);
        cursorCell().focus();
      });

      render();
      return { focusFirst: function () { cursorCell().focus(); } };
    });

    const api = {
      element: wrapper,
      trigger: trigger,
      hiddenInput: hiddenInput,
      get value() { return currentValue; },
      set value(val) { setValue(val); },
      get id() { return hiddenInput.id; },
      set id(val) { hiddenInput.id = val; if (val) wrapper.id = val; },
      get name() { return hiddenInput.name; },
      set name(val) { hiddenInput.name = val; },
      setAttribute: function (attr, val) {
        if (attr === "id") this.id = val;
        else if (attr === "name") this.name = val;
        else hiddenInput.setAttribute(attr, val);
      },
      focus: function () { trigger.focus(); },
      addEventListener: function (type, handler) { wrapper.addEventListener(type, handler); },
      removeEventListener: function (type, handler) { wrapper.removeEventListener(type, handler); },
      dispatchEvent: function (ev) { return wrapper.dispatchEvent(ev); }
    };

    return api;
  }

  function createTimePicker(options) {
    const { id, name, value, ariaDescribedBy, ariaRequired } = options || {};

    const wrapper = document.createElement("div");
    wrapper.className = "picker-wrapper";
    wrapper.style.position = "relative";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "picker-trigger time-picker-trigger";
    trigger.setAttribute("data-picker", "time");
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");
    if (ariaDescribedBy) trigger.setAttribute("aria-describedby", ariaDescribedBy);
    if (ariaRequired) trigger.setAttribute("aria-required", "true");

    const display = document.createElement("span");
    display.className = "picker-display";
    trigger.appendChild(display);
    trigger.appendChild(createSVGIcon("clock"));

    const hiddenInput = document.createElement("input");
    hiddenInput.type = "hidden";
    if (id) hiddenInput.id = id;
    if (name) hiddenInput.name = name;
    wrapper.appendChild(trigger);
    wrapper.appendChild(hiddenInput);

    let currentValue = value || "";
    let currentTime = currentValue ? parseTime(currentValue) : null;

    function updateDisplay() {
      if (currentTime !== null) {
        display.textContent = toTime(currentTime);
        display.style.color = "";
      } else {
        display.textContent = "Chọn giờ";
        display.style.color = "var(--muted)";
      }
    }

    function setValue(val) {
      currentValue = val || "";
      currentTime = currentValue ? parseTime(currentValue) : null;
      hiddenInput.value = currentValue;
      updateDisplay();
    }

    function dispatchChange() {
      const event = new Event("change", { bubbles: true });
      wrapper.dispatchEvent(event);
      hiddenInput.dispatchEvent(event);
    }

    function dispatchInput() {
      const event = new Event("input", { bubbles: true });
      wrapper.dispatchEvent(event);
      hiddenInput.dispatchEvent(event);
    }

    updateDisplay();

    const popover = createPopover(trigger, "time-picker-popover", "Chọn giờ", function (el) {
      // Ô gõ giờ đứng đầu: gõ 0910 rồi Enter là xong. Danh sách bên dưới vẫn dùng như cũ.
      const field = document.createElement("div");
      field.className = "form-field";
      field.style.marginBottom = "8px";
      const input = document.createElement("input");
      input.type = "text";
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.maxLength = 8;
      input.placeholder = "09:10";
      input.value = currentTime !== null ? toTime(currentTime) : "";
      input.style.textAlign = "center";
      input.setAttribute("aria-label", "Gõ giờ, ví dụ 09:10");
      input.setAttribute("aria-describedby", "time-picker-typed-error");
      const error = document.createElement("div");
      error.className = "form-error";
      error.id = "time-picker-typed-error";
      error.setAttribute("role", "alert");
      field.appendChild(input);
      field.appendChild(error);

      const cols = document.createElement("div");
      cols.className = "time-picker-cols";

      function makeColumn(label, listLabel) {
        const col = document.createElement("div");
        col.className = "time-picker-col";
        const head = document.createElement("div");
        head.className = "time-picker-col-label";
        head.textContent = label;
        const list = document.createElement("div");
        list.className = "time-picker-list";
        list.setAttribute("role", "listbox");
        list.setAttribute("aria-label", listLabel);
        col.appendChild(head);
        col.appendChild(list);
        cols.appendChild(col);
        return list;
      }
      function makeItem(attr, n, onPick) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "time-picker-item";
        item.textContent = pad(n);
        item.setAttribute("role", "option");
        item.setAttribute(attr, String(n));
        item.addEventListener("click", function () { onPick(n); });
        return item;
      }
      const hourList = makeColumn("Giờ", "Chọn giờ");
      const minuteList = makeColumn("Phút", "Chọn phút");
      const hours = [];
      for (let h = 0; h <= 23; h++) {
        hours.push(makeItem("data-hour", h, pickHour));
        hourList.appendChild(hours[h]);
      }
      const minutes = [0, 15, 30, 45].map(function (m) { return makeItem("data-minute", m, pickMinute); });
      minutes.forEach(function (item) { minuteList.appendChild(item); });

      const footer = document.createElement("div");
      footer.className = "picker-popover-footer";
      const nowBtn = document.createElement("button");
      nowBtn.type = "button";
      nowBtn.className = "picker-today-btn";
      nowBtn.textContent = "Bây giờ";
      footer.appendChild(nowBtn);

      el.appendChild(field);
      el.appendChild(cols);
      el.appendChild(footer);

      function minuteItem(m) {
        const found = minutes.find(function (item) { return item.getAttribute("data-minute") === String(m); });
        if (found) return found;
        // Phút lẻ (vd 10) không có trong bước 15: chèn đúng chỗ để thấy được giá trị đang có.
        const item = makeItem("data-minute", m, pickMinute);
        let at = minutes.findIndex(function (o) { return Number(o.getAttribute("data-minute")) > m; });
        if (at === -1) at = minutes.length;
        minuteList.insertBefore(item, minutes[at] || null);
        minutes.splice(at, 0, item);
        return item;
      }
      function markSelected(items, selected, block) {
        items.forEach(function (item) {
          item.classList.toggle("selected", item === selected);
          item.setAttribute("aria-selected", item === selected ? "true" : "false");
        });
        setTabStop(items, selected || items[0]);
        scrollItem(selected, block);
      }
      function syncLists(block) {
        const minute = currentTime !== null ? minuteItem(currentTime % 60) : null;
        markSelected(hours, currentTime !== null ? hours[Math.floor(currentTime / 60)] : null, block);
        markSelected(minutes, minute, block);
      }
      function tabStop(items) { return items.find(function (item) { return item.getAttribute("tabindex") === "0"; }); }

      function showError(text) {
        error.textContent = text;
        if (text) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
      }
      function apply(mins) {
        setValue(toTime(mins));
        input.value = toTime(mins);
        showError("");
        syncLists("nearest");
        dispatchInput();
        dispatchChange();
      }
      function pickHour(h) { apply(h * 60 + (currentTime !== null ? currentTime % 60 : 0)); }
      function pickMinute(m) { apply((currentTime !== null ? Math.floor(currentTime / 60) : 0) * 60 + m); }

      // Nhận giờ đang gõ. false nếu không đọc được.
      function commitTyped() {
        const mins = parseTypedTime(input.value);
        if (mins === null) return false;
        if (mins !== currentTime) apply(mins);
        return true;
      }
      function rejectTyped() { showError("Giờ không hợp lệ. Gõ dạng 09:10, từ 00:00 đến 23:59."); }

      input.addEventListener("input", function () { showError(""); });
      // Rời ô gõ (Tab, bấm vào danh sách). Lúc popover đang đóng thì bỏ qua.
      input.addEventListener("change", function () {
        if (popover.isOpen && !commitTyped()) rejectTyped();
      });
      input.addEventListener("keydown", function (e) {
        if (hasModifier(e)) return;
        if (e.key === "Enter") {
          e.preventDefault();
          if (e.repeat) return;
          if (commitTyped()) popover.close();
          else { rejectTyped(); input.select(); }
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          tabStop(hours).focus();
        } else if (e.key === "Tab" && !commitTyped()) {
          rejectTyped(); // nhận giờ trước khi focus rời ô, để Tab tới đúng giờ vừa gõ trong danh sách
        }
      });

      cols.addEventListener("keydown", function (e) {
        if (hasModifier(e)) return;
        const inHours = hours.indexOf(e.target) !== -1;
        const items = inHours ? hours : minutes;
        if (items.indexOf(e.target) === -1) return;
        if (isPickKey(e)) {
          e.preventDefault();
          if (e.repeat) return;
          if (inHours) pickHour(hours.indexOf(e.target));
          else pickMinute(Number(e.target.getAttribute("data-minute")));
          if (e.key === "Enter") { if (inHours) tabStop(minutes).focus(); else popover.close(); }
          return;
        }
        let next = stepItem(items, e.target, e.key);
        if (next) setTabStop(items, next);
        else if (e.key === "ArrowLeft") next = tabStop(hours);
        else if (e.key === "ArrowRight") next = tabStop(minutes);
        if (!next) return;
        e.preventDefault();
        next.focus();
      });

      nowBtn.addEventListener("click", function () {
        const now = new Date();
        apply(now.getHours() * 60 + now.getMinutes());
        popover.close();
      });

      return {
        commit: commitTyped,
        focusFirst: function () {
          syncLists("center");
          // Màn cảm ứng: đứng ở danh sách, khỏi bật bàn phím ảo che mất popover.
          if (window.matchMedia("(pointer: coarse)").matches) { tabStop(hours).focus(); return; }
          input.focus();
          input.select();
        }
      };
    });

    const api = {
      element: wrapper,
      trigger: trigger,
      hiddenInput: hiddenInput,
      get value() { return currentValue; },
      set value(val) { setValue(val); },
      get id() { return hiddenInput.id; },
      set id(val) { hiddenInput.id = val; if (val) wrapper.id = val; },
      get name() { return hiddenInput.name; },
      set name(val) { hiddenInput.name = val; },
      setAttribute: function (attr, val) {
        if (attr === "id") this.id = val;
        else if (attr === "name") this.name = val;
        else hiddenInput.setAttribute(attr, val);
      },
      focus: function () { trigger.focus(); },
      addEventListener: function (type, handler) { wrapper.addEventListener(type, handler); },
      removeEventListener: function (type, handler) { wrapper.removeEventListener(type, handler); },
      dispatchEvent: function (ev) { return wrapper.dispatchEvent(ev); }
    };

    return api;
  }

  function createSelect(options) {
    const { id, name, options: opts, value, ariaDescribedBy, ariaRequired } = options || {};

    const wrapper = document.createElement("div");
    wrapper.className = "picker-wrapper custom-select-wrapper";
    wrapper.style.position = "relative";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "picker-trigger custom-select-trigger";
    trigger.setAttribute("data-picker", "select");
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    if (ariaDescribedBy) trigger.setAttribute("aria-describedby", ariaDescribedBy);
    if (ariaRequired) trigger.setAttribute("aria-required", "true");

    const display = document.createElement("span");
    display.className = "picker-display";
    trigger.appendChild(display);
    trigger.appendChild(createSVGIcon("chevron-down"));

    const hiddenInput = document.createElement("input");
    hiddenInput.type = "hidden";
    if (id) hiddenInput.id = id;
    if (name) hiddenInput.name = name;
    wrapper.appendChild(trigger);
    wrapper.appendChild(hiddenInput);

    let currentValue = value || "";
    let currentOption = null;

    function findOption(val) {
      return (opts || []).find(function (o) { return o.value === val; }) || null;
    }

    function updateDisplay() {
      currentOption = findOption(currentValue);
      if (currentOption) {
        display.textContent = "";
        display.style.color = "";
        if (currentOption.color) {
          const dot = document.createElement("span");
          dot.className = "cat-dot";
          dot.style.background = currentOption.color;
          dot.style.borderColor = currentOption.color;
          display.appendChild(dot);
          display.appendChild(document.createTextNode(" "));
        }
        display.appendChild(document.createTextNode(currentOption.label));
      } else {
        display.textContent = "Chọn";
        display.style.color = "var(--muted)";
      }
    }

    function setValue(val) {
      currentValue = val || "";
      hiddenInput.value = currentValue;
      updateDisplay();
    }

    function dispatchChange() {
      const event = new Event("change", { bubbles: true });
      wrapper.dispatchEvent(event);
      hiddenInput.dispatchEvent(event);
    }

    updateDisplay();

    const popover = createPopover(trigger, "custom-select-popover", "Chọn tùy chọn", function (el) {
      el.style.minWidth = Math.max(trigger.getBoundingClientRect().width, 200) + "px";
      const list = document.createElement("div");
      list.className = "custom-select-menu";
      list.setAttribute("role", "listbox");
      const items = [];
      let active = null;    // mục đang sáng = mục bàn phím đang đứng
      let typed = "";       // gõ chữ để nhảy
      let typedAt = 0;
      let pointer = null;

      function setActive(item, focusOpts) {
        if (active) active.classList.remove("selected");
        active = item;
        item.classList.add("selected");
        setTabStop(items, item);
        item.focus(focusOpts);
      }

      function selectOption(val) {
        setValue(val);
        dispatchChange();
        popover.close();
      }

      (opts || []).forEach(function (opt) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "custom-select-item";
        item.setAttribute("role", "option");
        item.setAttribute("data-value", opt.value);
        item.setAttribute("aria-selected", opt.value === currentValue ? "true" : "false");
        if (opt.color) {
          const dot = document.createElement("span");
          dot.className = "cat-dot";
          dot.style.background = opt.color;
          dot.style.borderColor = opt.color;
          item.appendChild(dot);
        }
        item.appendChild(document.createTextNode(opt.label));
        item.addEventListener("click", function () { selectOption(opt.value); });
        // Danh sách cuộn dưới con trỏ đứng yên cũng sinh mousemove: chỉ tính khi tọa độ thật sự đổi.
        item.addEventListener("mousemove", function (e) {
          const moved = pointer && (pointer.x !== e.clientX || pointer.y !== e.clientY);
          pointer = { x: e.clientX, y: e.clientY };
          if (moved && item !== active) setActive(item, { preventScroll: true });
        });
        items.push(item);
        list.appendChild(item);
      });

      // Gõ một chữ: mục kế tiếp bắt đầu bằng chữ đó. Gõ liền nhiều chữ: mục khớp cả cụm.
      function findTyped(e) {
        const now = Date.now();
        typed = (now - typedAt < TYPEAHEAD_MS ? typed : "") + stripMarks(e.key);
        typedAt = now;
        const start = items.indexOf(active) + (typed.length > 1 ? 0 : 1);
        for (let i = 0; i < items.length; i++) {
          const at = (start + i) % items.length;
          if (stripMarks(opts[at].label).indexOf(typed) === 0) return items[at];
        }
        return null;
      }

      list.addEventListener("keydown", function (e) {
        if (hasModifier(e) || !active) return;
        if (isPickKey(e)) {
          e.preventDefault();
          if (!e.repeat) selectOption(active.getAttribute("data-value"));
          return;
        }
        let next = stepItem(items, active, e.key);
        if (!next && e.key.length === 1) next = findTyped(e);
        if (!next) return;
        e.preventDefault();
        setActive(next);
      });

      el.appendChild(list);
      return {
        focusFirst: function () {
          const current = items.find(function (item) { return item.getAttribute("aria-selected") === "true"; });
          if (items.length > 0) setActive(current || items[0]);
          else el.focus();
        }
      };
    });

    const api = {
      element: wrapper,
      trigger: trigger,
      hiddenInput: hiddenInput,
      get value() { return currentValue; },
      set value(val) { setValue(val); },
      get id() { return hiddenInput.id; },
      set id(val) { hiddenInput.id = val; if (val) wrapper.id = val; },
      get name() { return hiddenInput.name; },
      set name(val) { hiddenInput.name = val; },
      setAttribute: function (attr, val) {
        if (attr === "id") this.id = val;
        else if (attr === "name") this.name = val;
        else hiddenInput.setAttribute(attr, val);
      },
      focus: function () { trigger.focus(); },
      addEventListener: function (type, handler) { wrapper.addEventListener(type, handler); },
      removeEventListener: function (type, handler) { wrapper.removeEventListener(type, handler); },
      dispatchEvent: function (ev) { return wrapper.dispatchEvent(ev); }
    };

    return api;
  }

  Cal.pickers = {
    createDatePicker: createDatePicker,
    createTimePicker: createTimePicker,
    createSelect: createSelect
  };
})();