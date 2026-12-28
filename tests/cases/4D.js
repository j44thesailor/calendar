// 4D: Xuất sự kiện chuẩn RFC 5545 (.ics) 1 chạm từ Cal.ics và nút trong Cal.modal.openView.
module.exports = function (t) {
  const { test, assert, assertEqual, fresh, runModule, EMPTY } = t;

  function boot() {
    const env = fresh(EMPTY);
    if (!env.Cal.ics) runModule(env.sandbox, "ics.js");
    return env;
  }

  function unfold(ics) {
    return String(ics).replace(/\r\n[ \t]/g, "");
  }

  test("4D: sinh .ics cho sự kiện thường, thoát ký tự đặc biệt RFC 5545 và gập dòng <= 75 octet", function () {
    const { Cal } = boot();
    const longDesc = "Ghi chú; có dấu phẩy, gạch chéo \\ và xuống dòng\nDòng hai với chuỗi rất dài tiếng Việt để kiểm tra gập dòng RFC 5545 vượt quá 75 byte UTF-8.";
    const ics = Cal.ics.buildEventICS({
      id: "ev-1",
      title: "Họp nhóm, quý 1; Q&A \\ tổng kết",
      date: "2026-03-15",
      start: "09:30",
      end: "11:00",
      description: longDesc
    }, { now: new Date(Date.UTC(2026, 2, 1, 12, 0, 0)) });

    assert(ics.indexOf("\r\n") !== -1, "dùng CRLF");
    const rawLines = ics.trim().split("\r\n");
    rawLines.forEach(function (l) {
      assert(Buffer.byteLength(l, "utf8") <= 75, "mọi dòng <= 75 octet: " + Buffer.byteLength(l, "utf8"));
    });
    const text = unfold(ics);
    assert(text.indexOf("BEGIN:VCALENDAR\r\n") === 0, "mở VCALENDAR");
    assert(text.indexOf("UID:ev-1@sanctuary.local\r\n") !== -1, "UID");
    assert(text.indexOf("DTSTAMP:20260301T120000Z\r\n") !== -1, "DTSTAMP UTC");
    assert(text.indexOf("DTSTART:20260315T093000\r\n") !== -1, "DTSTART");
    assert(text.indexOf("DTEND:20260315T110000\r\n") !== -1, "DTEND");
    assert(text.indexOf("SUMMARY:Họp nhóm\\, quý 1\\; Q&A \\\\ tổng kết\r\n") !== -1, "escape SUMMARY");
    assert(text.indexOf("DESCRIPTION:Ghi chú\\; có dấu phẩy\\, gạch chéo \\\\ và xuống dòng\\nDòng hai") !== -1, "escape DESCRIPTION");
    assert(text.indexOf("BEGIN:VALARM") === -1, "không có VALARM khi thiếu reminderMin");
  });

  test("4D: sự kiện cả ngày (VALUE=DATE), nhiều ngày và sự kiện qua đêm", function () {
    const { Cal } = boot();
    const oneAllDay = unfold(Cal.ics.buildEventICS({
      id: "ad1", title: "Nghỉ lễ", date: "2026-04-30", allDay: true, start: "00:00", end: "23:59"
    }));
    assert(oneAllDay.indexOf("DTSTART;VALUE=DATE:20260430\r\n") !== -1, "allDay 1 ngày start");
    assert(oneAllDay.indexOf("DTEND;VALUE=DATE:20260501\r\n") !== -1, "allDay 1 ngày exclusive end qua tháng");

    const multiAllDay = unfold(Cal.ics.buildEventICS({
      id: "ad2", title: "Du lịch", date: "2026-05-01", endDate: "2026-05-03", allDay: true, start: "00:00", end: "23:59"
    }));
    assert(multiAllDay.indexOf("DTSTART;VALUE=DATE:20260501\r\n") !== -1, "multi allDay start");
    assert(multiAllDay.indexOf("DTEND;VALUE=DATE:20260504\r\n") !== -1, "multi allDay exclusive end");

    const overnight = unfold(Cal.ics.buildEventICS({
      id: "ov1", title: "Trực đêm", date: "2026-06-10", endDate: "2026-06-11", start: "22:00", end: "06:00"
    }));
    assert(overnight.indexOf("DTSTART:20260610T220000\r\n") !== -1, "overnight start");
    assert(overnight.indexOf("DTEND:20260611T060000\r\n") !== -1, "overnight end");
  });

  test("4D: RRULE (daily/weekly+BYDAY/monthly/yearly, INTERVAL, UNTIL, COUNT), EXDATE và VALARM", function () {
    const { Cal } = boot();
    const weekly = unfold(Cal.ics.buildEventICS({
      id: "rec1",
      title: "Học nhóm",
      date: "2026-01-05",
      start: "19:00",
      end: "20:30",
      reminderMin: 15,
      recurrence: {
        freq: "weekly",
        interval: 2,
        byWeekdays: [1, 3, 5],
        until: "2026-06-30",
        exdates: ["2026-02-02", "2026-01-19"]
      }
    }));
    assert(weekly.indexOf("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR;UNTIL=20260630T235959\r\n") !== -1, "weekly RRULE");
    assert(weekly.indexOf("EXDATE:20260119T190000,20260202T190000\r\n") !== -1, "EXDATE đã sắp xếp và gắn giờ bắt đầu");
    assert(weekly.indexOf("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nDESCRIPTION:Học nhóm\r\nEND:VALARM\r\n") !== -1, "VALARM 15 phút");

    const yearly = unfold(Cal.ics.buildEventICS({
      id: "rec2",
      title: "Sinh nhật",
      date: "2026-08-20",
      allDay: true,
      reminderMin: 0,
      recurrence: { freq: "yearly", interval: 1, count: 10, exdates: ["2028-08-20"] }
    }));
    assert(yearly.indexOf("RRULE:FREQ=YEARLY;COUNT=10\r\n") !== -1, "yearly COUNT");
    assert(yearly.indexOf("EXDATE;VALUE=DATE:20280820\r\n") !== -1, "allDay EXDATE");
    assert(yearly.indexOf("TRIGGER:-PT0M\r\n") !== -1, "VALARM 0 phút");

    const daily = unfold(Cal.ics.buildEventICS({
      id: "rec3", title: "Chạy bộ", date: "2026-04-01", start: "06:00", end: "06:30",
      recurrence: { freq: "daily", interval: 3, until: "2026-04-30" }
    }));
    assert(daily.indexOf("RRULE:FREQ=DAILY;INTERVAL=3;UNTIL=20260430T235959\r\n") !== -1, "daily RRULE");

    const monthly = unfold(Cal.ics.buildEventICS({
      id: "rec4", title: "Đóng tiền", date: "2026-04-05", start: "10:00", end: "10:15",
      recurrence: { freq: "monthly", interval: 1, count: 6 }
    }));
    assert(monthly.indexOf("RRULE:FREQ=MONTHLY;COUNT=6\r\n") !== -1, "monthly RRULE");
  });

  test("4D: modal.openView hiển thị nút 'Lưu vào lịch máy (.ics)' và tải file .ics 1 chạm", function () {
    const env = boot();
    const { Cal, document, sandbox } = env;
    const downloads = [];
    sandbox.Blob = function (parts, opts) { this.text = parts.join(""); this.type = opts && opts.type; };
    sandbox.URL = {
      createObjectURL: function (b) { downloads.push(b); return "blob:ics-test"; },
      revokeObjectURL: function () {}
    };
    const origCreate = document.createElement;
    let clickedDownload = null;
    document.createElement = function (tag) {
      const el = origCreate.call(this, tag);
      if (tag === "a") el.click = function () { clickedDownload = el.download; };
      return el;
    };

    const ev = Cal.store.createEvent({
      title: "Khám răng định kỳ",
      date: "2026-07-10",
      start: "14:00",
      end: "15:00",
      categoryId: "personal",
      reminderMin: 30
    });
    Cal.modal.openView(ev.id, ev.date);
    const btn = document.getElementById("modal-root").querySelector(".modal-ics-btn");
    assert(btn, "có nút Lưu vào lịch máy (.ics)");
    assertEqual(btn.textContent, "Lưu vào lịch máy (.ics)", "nhãn nút");
    btn.dispatchEvent({ type: "click" });
    assertEqual(downloads.length, 1, "đã tạo Blob .ics");
    assertEqual(downloads[0].type, "text/calendar;charset=utf-8", "MIME type .ics");
    assert(clickedDownload && clickedDownload.endsWith(".ics"), "tên file .ics: " + clickedDownload);
    assert(unfold(downloads[0].text).indexOf("TRIGGER:-PT30M") !== -1, "file tải có VALARM 30p");
    Cal.modal.close();
  });
};
