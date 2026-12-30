(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const WD_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
  let hooks = {};
  let history = [];   // các lượt chat gần nhất, để AI hiểu câu trả lời làm rõ (chỉ lưu text, không lưu base64)
  let busy = false;
  let pending = null; // kết quả AI đang chờ xác nhận
  let pendingImageDataUrl = null;
  let pendingImageName = "";
  let recognition = null;
  let listening = false;
  let docKeyBound = false;
  let panel, input, sendBtn, form, imageBtn, imageInput, imagePreview, imageClear, micBtn;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  const FMT_SHORT = new Intl.DateTimeFormat("vi-VN", { weekday: "short", day: "2-digit", month: "2-digit" });
  const FMT_FULL = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });

  function fmtDate(iso) {
    const d = Cal.date.parseISODate(iso);
    return FMT_SHORT.format(d);
  }
  function fmtDateFull(iso) {
    const d = Cal.date.parseISODate(iso);
    return FMT_FULL.format(d);
  }

  function recurrenceLabel(r) {
    if (!r) return "";
    let s;
    if (r.freq === "daily") s = r.interval > 1 ? "mỗi " + r.interval + " ngày" : "hằng ngày";
    else if (r.freq === "monthly") s = r.interval > 1 ? "mỗi " + r.interval + " tháng" : "hằng tháng";
    else if (r.freq === "yearly") s = r.interval > 1 ? "mỗi " + r.interval + " năm" : "hằng năm";
    else {
      const days = (r.byWeekdays || []).slice().sort(function (a, b) { return ((a + 6) % 7) - ((b + 6) % 7); })
        .map(function (w) { return WD_SHORT[w]; }).join(", ");
      s = (r.interval > 1 ? "mỗi " + r.interval + " tuần" : "hằng tuần") + (days ? " (" + days + ")" : "");
    }
    if (r.count) s += ", " + r.count + " lần";
    if (r.until) s += ", đến " + fmtDateFull(r.until);
    return "↻ " + s;
  }

  function catColor(id) {
    const cats = (Cal.store && typeof Cal.store.getCategories === "function")
      ? Cal.store.getCategories()
      : (Cal.store && Cal.store.CATEGORIES ? Cal.store.CATEGORIES : []);
    const c = cats.filter(function (x) { return x.id === id; })[0];
    return c ? c.color : "#8b7bff";
  }

  function computeFirstDate(result) {
    let first = null;
    function touch(d) { if (d && (!first || d < first)) first = d; }
    if (!result) return null;
    (result.events || []).forEach(function (ev) { touch(ev.date); });
    (result.updates || []).forEach(function (op) { touch(op.after && op.after.date); });
    (result.deletes || []).forEach(function (op) { touch(op.occDate); });
    return first;
  }

  function syncGridPreview(result) {
    if (result && !result.firstDate) result.firstDate = computeFirstDate(result);
    if (Cal.views && typeof Cal.views.setAiPreview === "function") {
      Cal.views.setAiPreview(result || null);
    }
    if (typeof hooks.onPreviewChange === "function") {
      hooks.onPreviewChange(result || null, result ? result.firstDate : null);
    }
  }

  // ---------- Panel ----------
  function clearChildren(node) {
    if (!node) return;
    node.textContent = "";
    if (typeof node.removeChild === "function") {
      while (node.children && node.children.length > 0) {
        node.removeChild(node.children[0]);
      }
    }
  }
  function showPanel(node) {
    clearChildren(panel);
    panel.appendChild(node);
    panel.classList.remove("hidden");
  }
  function hidePanel() {
    const hadPending = pending !== null;
    panel.classList.add("hidden");
    clearChildren(panel);
    pending = null;
    if (hadPending) syncGridPreview(null);
  }

  function renderMessage(text, type, extraBtn) {
    const box = el("div", "ai-msg ai-msg-" + (type || "info"));
    box.appendChild(el("span", "ai-msg-text", text));
    const actions = el("div", "ai-actions");
    if (extraBtn) actions.appendChild(extraBtn);
    const close = el("button", "btn", "Đóng");
    close.type = "button";
    close.addEventListener("click", hidePanel);
    actions.appendChild(close);
    box.appendChild(actions);
    showPanel(box);
  }

  function whenText(o, withRec) {
    let t;
    if (o.pointInTime) {
      t = fmtDate(o.date) + " · " + o.start + " · Nhắc hẹn";
    } else if (o.endDate && o.endDate > o.date) {
      t = o.allDay
        ? (fmtDate(o.date) + " – " + fmtDate(o.endDate) + " · Cả ngày")
        : (fmtDate(o.date) + " " + o.start + " – " + fmtDate(o.endDate) + " " + o.end);
    } else if (o.allDay) {
      t = fmtDate(o.date) + " · Cả ngày";
    } else {
      t = fmtDate(o.date) + " · " + o.start + "–" + o.end;
    }
    const rl = withRec ? recurrenceLabel(o.recurrence) : "";
    return rl ? t + " · " + rl : t;
  }
  const SCOPE_LABEL = { occurrence: "chỉ buổi này", following: "từ buổi này trở đi", series: "cả chuỗi lặp" };

  function conflictLine(conf) {
    if (!conf || !conf.length) return null;
    return el("div", "ai-event-conflict", "⚠ trùng: " + conf.map(function (c) { return c.title + " (" + fmtDate(c.date) + ")"; }).join(", "));
  }

  function row(kind, color) {
    const li = el("li", "ai-event ai-event-" + kind);
    const dot = el("span", "cat-dot");
    if (dot.style && typeof dot.style.setProperty === "function") dot.style.setProperty("--cat", color);
    else if (dot.style) dot.style["--cat"] = color;
    li.appendChild(dot);
    const main = el("div", "ai-event-main");
    li.appendChild(main);
    return { li: li, main: main };
  }

  function previewActionLabel(result) {
    const evList = result.events || [];
    const evN = evList.length;
    const upN = (result.updates || []).length;
    const delN = (result.deletes || []).length;
    const habN = (result.habits || []).length;
    const taskN = (result.tasks || []).length;
    const cdN = (result.countdowns || []).length;
    if (upN === 0 && delN === 0 && habN === 0 && taskN === 0 && cdN === 0) {
      const allPoint = evN > 0 && evList.every(function (e) { return e && e.pointInTime === true; });
      return allPoint ? ("Thêm " + evN + " nhắc hẹn") : ("Thêm " + evN + " lịch hẹn");
    }
    if (evN === 0 && upN === 0 && delN === 0 && taskN === 0 && cdN === 0) return "Thêm " + habN + " thói quen";
    if (evN === 0 && upN === 0 && delN === 0 && habN === 0 && cdN === 0) return "Thêm " + taskN + " mục To-Do";
    if (evN === 0 && upN === 0 && delN === 0 && habN === 0 && taskN === 0) return "Thêm " + cdN + " sự kiện";
    return "Áp dụng " + result.total + " thay đổi";
  }

  function renderPreview(result) {
    pending = result;
    syncGridPreview(pending);

    const box = el("div", "ai-preview");
    if (result.reply) box.appendChild(el("div", "ai-note", "✦ " + result.reply));
    const list = el("ul", "ai-events");

    (result.events || []).forEach(function (ev, i) {
      const r = row("new", catColor(ev.categoryId));
      r.main.appendChild(el("div", "ai-event-title", (ev.pointInTime ? "🔔 " : "＋ ") + ev.title));
      r.main.appendChild(el("div", "ai-event-when", whenText(ev, true)));
      const cl = conflictLine(result.conflicts && result.conflicts[i]);
      if (cl) r.main.appendChild(cl);
      list.appendChild(r.li);
    });

    (result.updates || []).forEach(function (op, i) {
      const r = row("edit", catColor(op.after.categoryId));
      const newTitle = op.after.title !== op.before.title;
      r.main.appendChild(el("div", "ai-event-title", "✎ " + (newTitle ? op.before.title + " → " + op.after.title : op.after.title)));
      r.main.appendChild(el("div", "ai-event-when ai-before", "Trước: " + whenText(op.before, false)));
      let after = "Sau: " + whenText(op.after, false);
      const rl = recurrenceLabel(op.recurrence);
      if (rl) after += " · " + rl;
      r.main.appendChild(el("div", "ai-event-when", after));
      if (op.recurring) r.main.appendChild(el("div", "ai-scope", "Áp dụng: " + SCOPE_LABEL[op.scope]));
      const cl = conflictLine(result.updateConflicts && result.updateConflicts[i]);
      if (cl) r.main.appendChild(cl);
      list.appendChild(r.li);
    });

    (result.deletes || []).forEach(function (op) {
      const r = row("del", catColor(op.before.categoryId));
      r.main.appendChild(el("div", "ai-event-title", "🗑 " + op.title));
      r.main.appendChild(el("div", "ai-event-when", whenText(op.before, false)));
      if (op.recurring) r.main.appendChild(el("div", "ai-scope", "Xóa: " + SCOPE_LABEL[op.scope]));
      list.appendChild(r.li);
    });

    (result.habits || []).forEach(function (h) {
      const r = row("new", h.color || "#5fe3a1");
      r.li.classList.add("ai-habit-item");
      r.main.appendChild(el("div", "ai-event-title", "🔥 Thói quen: " + h.title));
      r.main.appendChild(el("div", "ai-event-when", "Thói quen hằng ngày (theo dõi chuỗi streak)"));
      list.appendChild(r.li);
    });

    (result.tasks || []).forEach(function (t) {
      const r = row("new", catColor(t.categoryId));
      r.li.classList.add("ai-task-item");
      r.main.appendChild(el("div", "ai-event-title", "☑ To-Do: " + t.title));
      r.main.appendChild(el("div", "ai-event-when", "Thêm vào To-Do List"));
      list.appendChild(r.li);
    });

    (result.countdowns || []).forEach(function (cd) {
      const r = row("new", cd.color || "#8b7bff");
      r.li.classList.add("ai-countdown-item");
      r.main.appendChild(el("div", "ai-event-title", "★ Sự kiện: " + cd.title));
      const metaParts = ["Ngày: " + fmtDateFull(cd.targetDate), "Mục: " + (cd.group || "Misc")];
      if (cd.repeatYearly) metaParts.push("↻ Hằng năm");
      r.main.appendChild(el("div", "ai-event-when", metaParts.join(" · ")));
      list.appendChild(r.li);
    });

    box.appendChild(list);
    if (result.dropped > 0) box.appendChild(el("div", "ai-note ai-note-warn", "Bỏ qua " + result.dropped + " mục AI trả về không hợp lệ hoặc không khớp sự kiện nào."));
    const actions = el("div", "ai-actions");
    const ok = el("button", "btn btn-primary" + ((result.deletes || []).length ? " btn-danger-hint" : ""), previewActionLabel(result));
    ok.type = "button";
    ok.addEventListener("click", apply);
    const no = el("button", "btn", "Hủy");
    no.type = "button";
    no.addEventListener("click", function () { history = []; hidePanel(); input.focus(); });
    actions.appendChild(ok);
    actions.appendChild(no);
    box.appendChild(actions);
    showPanel(box);
    ok.focus();
  }

  // Key đã lưu của đúng nhà cung cấp (và đúng máy chủ nếu là "custom"); chưa có thì để trống, không mượn key nơi khác.
  function savedKey(provider, baseUrl) {
    return typeof Cal.store.getAIKey === "function" ? (Cal.store.getAIKey(provider, baseUrl) || "") : "";
  }

  function renderSettings(note) {
    const cur = Cal.store.getAISettings();
    const PRESETS = Cal.ai.PRESETS;
    const known = Object.prototype.hasOwnProperty.call(PRESETS, cur.provider);
    // Base URL đã lưu không thuộc nhà cung cấp có sẵn → coi là Tùy chỉnh, key phải nhập riêng cho máy chủ đó.
    const foreign = !known || (cur.provider !== "custom" && !!cur.baseUrl && !Cal.ai.isPresetOrigin(cur.provider, cur.baseUrl));
    const startProvider = foreign ? "custom" : cur.provider;
    const box = el("form", "ai-settings");
    box.setAttribute("aria-label", "Cài đặt AI");
    if (note) box.appendChild(el("div", "ai-note ai-note-warn", note));

    function field(labelText, control) {
      const wrap = el("label", "ai-field");
      wrap.appendChild(el("span", "ai-field-label", labelText));
      wrap.appendChild(control);
      return wrap;
    }
    const provider = document.createElement("select");
    Object.keys(PRESETS).forEach(function (k) {
      const o = document.createElement("option");
      o.value = k; o.textContent = PRESETS[k].label;
      if (k === startProvider) o.selected = true;
      provider.appendChild(o);
    });
    provider.value = startProvider;
    const baseUrl = el("input"); baseUrl.type = "text"; baseUrl.autocomplete = "off"; baseUrl.spellcheck = false;
    const model = el("input"); model.type = "text"; model.autocomplete = "off"; model.spellcheck = false;
    const key = el("input"); key.type = "password"; key.autocomplete = "off"; key.spellcheck = false;
    key.placeholder = "dán API key vào đây";
    baseUrl.value = cur.baseUrl || PRESETS[startProvider].baseUrl;
    model.value = cur.model || PRESETS[startProvider].model;
    const urlError = el("div", "ai-note ai-note-warn");
    urlError.hidden = true;
    urlError.id = "ai-baseurl-error";
    urlError.setAttribute("role", "alert");
    baseUrl.setAttribute("aria-describedby", urlError.id);

    // Ô key luôn thuộc về một "ngăn": nhà cung cấp, riêng custom thì theo máy chủ (giống cách store lưu).
    // Chữ gõ dở của từng ngăn chỉ nằm trong RAM của form này.
    const NO_HOST = "custom|"; // chưa có Base URL hợp lệ: không bao giờ hiện key đã lưu, nên có chữ là do người dùng vừa gõ
    const drafts = {};      // ngăn -> key đang gõ
    const fieldsOf = {};    // nhà cung cấp -> { baseUrl, model } đang gõ
    let shownProvider = startProvider;
    function slotNow() { return provider.value === "custom" ? NO_HOST + Cal.ai.checkBaseUrl(baseUrl.value).origin : provider.value; }
    let slot = slotNow();
    function savedForSlot() { return slot === NO_HOST ? "" : savedKey(provider.value, baseUrl.value); }
    key.value = foreign || slot === NO_HOST ? savedForSlot() : cur.apiKey;

    // Trả về true nếu ô key vừa đổi sang ngăn khác.
    function syncKeySlot() {
      const next = slotNow();
      if (next === slot) return false;
      drafts[slot] = key.value;
      const typedBeforeUrl = slot === NO_HOST && next.indexOf(NO_HOST) === 0 ? key.value : ""; // gõ key trước khi có Base URL
      if (typedBeforeUrl) delete drafts[slot];
      slot = next;
      key.value = typedBeforeUrl || (Object.prototype.hasOwnProperty.call(drafts, next) ? drafts[next] : savedForSlot());
      return true;
    }
    function showUrlError(message) {
      urlError.hidden = !message;
      urlError.textContent = message;
      baseUrl.setAttribute("aria-invalid", message ? "true" : "false");
    }
    // Sửa Base URL của nhà cung cấp có sẵn sang máy chủ khác = Tùy chỉnh.
    function leavePresetIfForeign() {
      if (provider.value === "custom" || !baseUrl.value.trim() || Cal.ai.isPresetOrigin(provider.value, baseUrl.value)) return;
      delete fieldsOf[provider.value];
      provider.value = shownProvider = "custom";
    }
    provider.addEventListener("change", function () {
      fieldsOf[shownProvider] = { baseUrl: baseUrl.value, model: model.value };
      shownProvider = provider.value;
      const p = fieldsOf[shownProvider] || PRESETS[shownProvider];
      baseUrl.value = p.baseUrl; model.value = p.model;
      showUrlError("");
      syncKeySlot();
    });
    baseUrl.addEventListener("change", function () {
      leavePresetIfForeign();
      const checked = Cal.ai.checkBaseUrl(baseUrl.value);
      showUrlError(checked.ok || !baseUrl.value.trim() ? "" : checked.message);
      syncKeySlot();
    });

    box.appendChild(field("Nhà cung cấp", provider));
    box.appendChild(field("Base URL", baseUrl));
    box.appendChild(urlError);
    box.appendChild(field("Model", model));
    box.appendChild(field("API key", key));
    box.appendChild(el("div", "ai-note", "Key chỉ lưu trong trình duyệt này (không nằm trong file xuất JSON) và gửi thẳng tới nhà cung cấp. Mẹo tốc độ: với Google Gemini, có thể đổi Model sang gemini-flash-lite-latest để phản hồi nhanh hơn nữa."));

    const actions = el("div", "ai-actions");
    const save = el("button", "btn btn-primary", "Lưu"); save.type = "submit";
    const cancel = el("button", "btn", "Đóng"); cancel.type = "button";
    cancel.addEventListener("click", hidePanel);
    actions.appendChild(save); actions.appendChild(cancel);
    box.appendChild(actions);
    box.addEventListener("submit", function (e) {
      e.preventDefault();
      leavePresetIfForeign();
      const checked = Cal.ai.checkBaseUrl(baseUrl.value.trim() || PRESETS[provider.value].baseUrl);
      showUrlError(checked.ok ? "" : checked.message);
      if (!checked.ok) { baseUrl.focus(); return; }
      if (syncKeySlot() && !key.value) { // vừa đổi máy chủ mà chưa có key cho nơi đó
        Cal.toast.show("Đã đổi máy chủ AI, hãy nhập API key cho máy chủ này.", { type: "info" });
        key.focus();
        return;
      }
      const ok = Cal.store.setAISettings({ provider: provider.value, baseUrl: baseUrl.value, model: model.value, apiKey: key.value });
      if (!ok) { Cal.toast.show("Không lưu được cài đặt AI (bộ nhớ trình duyệt).", { type: "error" }); return; }
      Cal.toast.show("Đã lưu cài đặt AI", { type: "success" });
      hidePanel();
      input.focus();
    });
    showPanel(box);
    (key.value ? provider : key).focus();
  }

  function settingsBtn(label) {
    const b = el("button", "btn", label || "Mở cài đặt");
    b.type = "button";
    b.addEventListener("click", function () { renderSettings(); });
    return b;
  }

  // ---------- Image & Voice Helpers ----------
  function renderImagePreview() {
    if (!imagePreview) return;
    clearChildren(imagePreview);
    if (!pendingImageDataUrl) {
      imagePreview.classList.add("hidden");
      imageClear = null;
      return;
    }
    const thumb = document.createElement("img");
    thumb.className = "ai-image-thumb";
    thumb.alt = "Ảnh đính kèm";
    thumb.src = pendingImageDataUrl;
    const label = el("span", "ai-image-name", pendingImageName || "Ảnh đính kèm");
    const clr = el("button", "icon-btn ai-image-clear");
    clr.id = "ai-image-clear";
    clr.type = "button";
    clr.title = "Xóa ảnh đính kèm";
    clr.setAttribute("aria-label", "Xóa ảnh đính kèm");
    if (Cal.icons && typeof Cal.icons.renderInto === "function") {
      Cal.icons.renderInto(clr, "close", { size: 12 });
    } else {
      clr.textContent = "×";
    }
    clr.addEventListener("click", function () {
      clearPendingImage();
      if (input) input.focus();
    });
    imageClear = clr;
    imagePreview.appendChild(thumb);
    imagePreview.appendChild(label);
    imagePreview.appendChild(clr);
    imagePreview.classList.remove("hidden");
  }

  function setPendingImage(dataUrl, name) {
    pendingImageDataUrl = dataUrl;
    pendingImageName = name || "Ảnh đính kèm";
    renderImagePreview();
  }

  function clearPendingImage() {
    pendingImageDataUrl = null;
    pendingImageName = "";
    if (imageInput) imageInput.value = "";
    renderImagePreview();
  }

  function handleImageFile(file) {
    if (!file) return;
    if (!file.type || file.type.indexOf("image/") !== 0) {
      if (Cal.toast) Cal.toast.show("Chỉ hỗ trợ tệp hình ảnh.", { type: "error" });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      if (Cal.toast) Cal.toast.show("Ảnh quá lớn (tối đa 4MB).", { type: "error" });
      return;
    }
    if (typeof FileReader === "undefined") {
      if (Cal.toast) Cal.toast.show("Trình duyệt không hỗ trợ đọc tệp ảnh.", { type: "error" });
      return;
    }
    const reader = new FileReader();
    reader.onerror = function () {
      if (Cal.toast) Cal.toast.show("Không đọc được tệp ảnh.", { type: "error" });
    };
    reader.onload = function () {
      if (typeof reader.result === "string" && reader.result.indexOf("data:image/") === 0) {
        setPendingImage(reader.result, file.name || "Ảnh dán");
      } else if (Cal.toast) {
        Cal.toast.show("Định dạng ảnh không hợp lệ.", { type: "error" });
      }
    };
    reader.readAsDataURL(file);
  }

  function stopListening() {
    listening = false;
    if (micBtn) {
      micBtn.classList.remove("listening");
      micBtn.setAttribute("aria-pressed", "false");
    }
    if (recognition) {
      try { recognition.stop(); } catch (e) {}
      recognition = null;
    }
  }

  function toggleVoiceInput() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (Cal.toast) Cal.toast.show("Trình duyệt không hỗ trợ nhập giọng nói tiếng Việt.", { type: "info" });
      return;
    }
    if (listening) {
      stopListening();
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = "vi-VN";
      rec.interimResults = true;
      rec.continuous = false;
      recognition = rec;
      listening = true;
      if (micBtn) {
        micBtn.classList.add("listening");
        micBtn.setAttribute("aria-pressed", "true");
      }
      const prefix = input && input.value.trim() ? input.value.trim() + " " : "";
      rec.onresult = function (ev) {
        let transcript = "";
        for (let i = 0; i < ev.results.length; i++) {
          transcript += ev.results[i][0].transcript;
        }
        if (input) input.value = (prefix + transcript).slice(0, 500);
      };
      rec.onerror = function (ev) {
        stopListening();
        if (ev && ev.error && ev.error !== "aborted" && ev.error !== "no-speech") {
          if (Cal.toast) Cal.toast.show("Không nhận diện được giọng nói (" + ev.error + ").", { type: "error" });
        }
      };
      rec.onend = function () {
        stopListening();
        if (input) input.focus();
      };
      rec.start();
    } catch (e) {
      stopListening();
      if (Cal.toast) Cal.toast.show("Không khởi động được micro.", { type: "error" });
    }
  }

  function isOverlayOpen() {
    if (Cal.dialog && typeof Cal.dialog.isOpen === "function" && Cal.dialog.isOpen()) return true;
    const mr = document.getElementById("modal-root");
    if (mr && !mr.classList.contains("hidden") && mr.children && mr.children.length > 0) return true;
    const cmdk = document.getElementById("cmdk-overlay");
    if (cmdk && cmdk.hidden === false && !cmdk.classList.contains("hidden")) return true;
    const foc = document.getElementById("focus-overlay");
    if (foc && foc.hidden === false && !foc.classList.contains("hidden")) return true;
    return false;
  }

  // ---------- Actions ----------
  function setBusy(v) {
    busy = v;
    input.disabled = v;
    sendBtn.disabled = v;
    sendBtn.textContent = v ? "…" : "Gửi";
    if (imageBtn) imageBtn.disabled = v;
    if (micBtn) micBtn.disabled = v;
  }

  async function submit() {
    if (busy) return;
    const text = input.value.trim();
    const img = pendingImageDataUrl;
    if (!text && !img) return;
    if (Cal.store.isReadOnly()) { renderMessage("Lịch đang ở chế độ chỉ đọc, không thêm được sự kiện.", "error"); return; }
    const settings = Cal.store.getAISettings();
    if (!settings.apiKey) { renderSettings("Cần API key trước khi dùng trợ lý AI."); return; }

    if (listening) stopListening();
    setBusy(true);
    if (pending !== null) {
      pending = null;
      syncGridPreview(null);
    }
    showPanel(el("div", "ai-msg ai-msg-info", img ? "Đang phân tích hình ảnh…" : "Đang xếp lịch…"));
    try {
      const payload = img ? { text: text, imageDataUrl: img } : text;
      const result = await Cal.ai.plan(payload, history, new Date(), settings);
      const historyText = img
        ? (text ? "[Ảnh thời khóa biểu] " + text : "[Đã gửi ảnh thời khóa biểu]")
        : text;
      history.push({ role: "user", content: historyText });
      history.push({ role: "assistant", content: result.assistantRaw });
      history = history.slice(-8);
      input.value = "";
      clearPendingImage();
      if (result.total === 0) {
        renderMessage(result.reply || (result.dropped > 0 ? "Mình không tìm thấy sự kiện nào khớp để sửa/xóa. Thử nói rõ tên và ngày." : "Mình chưa hiểu bạn muốn xếp gì. Thử nói rõ ngày và giờ nhé."), "info");
      } else {
        renderPreview(result);
      }
    } catch (e) {
      const needSettings = e && (e.code === "auth" || e.code === "no_key" || e.code === "no_config" || e.code === "model");
      renderMessage((e && e.message) || "Có lỗi khi gọi AI.", "error", needSettings ? settingsBtn() : null);
    } finally {
      setBusy(false);
      if (pending === null) input.focus();
    }
  }

  function summary(o) {
    const parts = [];
    if (o.created) parts.push("thêm " + o.created + " lịch hẹn");
    if (o.updated) parts.push("sửa " + o.updated);
    if (o.deleted) parts.push("xóa " + o.deleted);
    if (o.habitsCreated) parts.push("thêm " + o.habitsCreated + " thói quen");
    if (o.tasksCreated) parts.push("thêm " + o.tasksCreated + " mục To-Do");
    if (o.countdownsCreated) parts.push("thêm " + o.countdownsCreated + " sự kiện");
    return parts.join(", ");
  }

  function apply() {
    if (!pending) return;
    const total = pending.total;
    const out = Cal.ai.applyOps(pending);
    history = [];
    hidePanel();
    const done = out.created + out.updated + out.deleted + (out.habitsCreated || 0) + (out.tasksCreated || 0) + (out.countdownsCreated || 0);
    if (done === 0) {
      const quota = Cal.store.lastSaveReason() === "quota";
      Cal.toast.show(quota ? "Không lưu được: bộ nhớ trình duyệt đã đầy." : "Không áp dụng được thay đổi nào.", { type: "error" });
      return;
    }
    if (hooks.onNavigate && out.firstDate) hooks.onNavigate(out.firstDate);
    const opts = { type: out.failed ? "error" : "success", timeout: 12000 };
    if (out.backupKey) {
      opts.actionLabel = "Hoàn tác";
      opts.onAction = function () {
        if (!Cal.store.restoreBackup(out.backupKey)) Cal.toast.show("Không hoàn tác được.", { type: "error" });
      };
    }
    const msg = "Đã " + summary(out) + (out.failed ? " (" + out.failed + "/" + total + " lỗi)" : "");
    Cal.toast.show(msg, opts);
    input.focus();
  }

  function init(h) {
    hooks = h || {};
    panel = document.getElementById("ai-panel");
    input = document.getElementById("ai-input");
    sendBtn = document.getElementById("ai-send");
    form = document.getElementById("ai-form");
    if (!panel || !input || !sendBtn || !form) return;

    imageBtn = document.getElementById("ai-image-btn");
    imageInput = document.getElementById("ai-image-input");
    imagePreview = document.getElementById("ai-image-preview");
    micBtn = document.getElementById("ai-mic-btn");

    if (!imageInput) {
      imageInput = document.createElement("input");
      imageInput.id = "ai-image-input";
      imageInput.type = "file";
      imageInput.accept = "image/*";
      imageInput.hidden = true;
      form.appendChild(imageInput);
    }
    if (!imagePreview && form.parentNode) {
      imagePreview = el("div", "ai-image-preview hidden");
      imagePreview.id = "ai-image-preview";
      if (typeof form.parentNode.insertBefore === "function") {
        form.parentNode.insertBefore(imagePreview, form);
      } else {
        form.parentNode.appendChild(imagePreview);
      }
    }

    form.addEventListener("submit", function (e) { e.preventDefault(); submit(); });
    const settingsEl = document.getElementById("ai-settings");
    if (settingsEl) settingsEl.addEventListener("click", function () { renderSettings(); });

    input.addEventListener("paste", function (e) {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item && item.type && item.type.indexOf("image/") === 0) {
          const file = typeof item.getAsFile === "function" ? item.getAsFile() : null;
          if (file) {
            e.preventDefault();
            handleImageFile(file);
            return;
          }
        }
      }
    });

    if (imageBtn) {
      imageBtn.addEventListener("click", function () {
        if (busy) return;
        imageInput.click();
      });
    }
    imageInput.addEventListener("change", function () {
      if (imageInput.files && imageInput.files[0]) {
        handleImageFile(imageInput.files[0]);
      }
      imageInput.value = "";
    });

    if (micBtn) {
      micBtn.addEventListener("click", function () {
        if (busy) return;
        toggleVoiceInput();
      });
    }

    panel.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.stopPropagation(); hidePanel(); input.focus(); }
    });

    if (!docKeyBound) {
      docKeyBound = true;
      document.addEventListener("keydown", function (e) {
        if (!pending || busy) return;
        if (isOverlayOpen()) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          hidePanel();
          if (input) input.focus();
          return;
        }
        if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const t = e.target;
          if (t && typeof t.closest === "function" && t.closest("button, a, input, textarea, select, [role='dialog']")) return;
          if (t && t.tagName && ["BUTTON", "A", "INPUT", "TEXTAREA", "SELECT"].indexOf(t.tagName.toUpperCase()) !== -1) return;
          e.preventDefault();
          apply();
        }
      });
    }
  }

  Cal.aiUI = { init: init, recurrenceLabel: recurrenceLabel, catColor: catColor };
})();
