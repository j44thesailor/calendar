(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});

  const TIMEZONE = 7; // GMT+7 (Vietnam)
  const PI = Math.PI;

  function INT(d) {
    return Math.floor(d);
  }

  function isGregorianLeapYear(yy) {
    return (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
  }

  function isValidSolarDate(dd, mm, yy) {
    if (!Number.isInteger(dd) || !Number.isInteger(mm) || !Number.isInteger(yy)) {
      return false;
    }
    if (yy < 1 || yy > 9999 || mm < 1 || mm > 12 || dd < 1) {
      return false;
    }
    const daysInMonth = [
      31,
      isGregorianLeapYear(yy) ? 29 : 28,
      31,
      30,
      31,
      30,
      31,
      31,
      30,
      31,
      30,
      31
    ];
    return dd <= daysInMonth[mm - 1];
  }

  /* Julian Day Number from solar date (Ho Ngoc Duc) */
  function jdFromDate(dd, mm, yy) {
    const a = INT((14 - mm) / 12);
    const y = yy + 4800 - a;
    const m = mm + 12 * a - 3;
    let jd =
      dd +
      INT((153 * m + 2) / 5) +
      365 * y +
      INT(y / 4) -
      INT(y / 100) +
      INT(y / 400) -
      32045;
    if (jd < 2299161) {
      jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - 32083;
    }
    return jd;
  }

  /* Compute the time of the k-th new moon after the new moon of 1900-01-01 13:51 GMT */
  function NewMoon(k) {
    const T = k / 1236.85;
    const T2 = T * T;
    const T3 = T2 * T;
    const dr = PI / 180;
    let Jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
    Jd1 = Jd1 + 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
    const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
    const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
    const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
    let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
    C1 = C1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
    C1 = C1 - 0.0004 * Math.sin(dr * 3 * Mpr);
    C1 = C1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
    C1 = C1 - 0.0074 * Math.sin(dr * (M - Mpr)) + 0.0004 * Math.sin(dr * (2 * F + M));
    C1 = C1 - 0.0004 * Math.sin(dr * (2 * F - M)) - 0.0006 * Math.sin(dr * (2 * F + Mpr));
    C1 = C1 + 0.0010 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
    let deltat;
    if (T < -11) {
      deltat = 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3;
    } else {
      deltat = -0.000278 + 0.000265 * T + 0.000262 * T2;
    }
    return Jd1 + C1 - deltat;
  }

  /* Compute the longitude of the sun at any time (radians in [0, 2*PI)) */
  function SunLongitude(jdn) {
    const T = (jdn - 2451545.0) / 36525;
    const T2 = T * T;
    const dr = PI / 180;
    const M = 357.52910 + 35999.05030 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
    const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
    let DL = (1.914600 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
    DL = DL + (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.000290 * Math.sin(dr * 3 * M);
    let L = (L0 + DL) * dr;
    L = L - PI * 2 * INT(L / (PI * 2));
    return L;
  }

  function getNewMoonDay(k, timeZone) {
    return INT(NewMoon(k) + 0.5 + timeZone / 24);
  }

  function getSunLongitude(dayNumber, timeZone) {
    return INT((SunLongitude(dayNumber - 0.5 - timeZone / 24) / PI) * 6);
  }

  const MONTH11_CACHE = Object.create(null);
  const LEAP_OFFSET_CACHE = Object.create(null);
  const SOLAR_CACHE = Object.create(null);
  let solarCacheSize = 0;
  const SOLAR_CACHE_MAX = 2048;

  function getLunarMonth11(yy, timeZone) {
    const key = yy + "|" + timeZone;
    if (MONTH11_CACHE[key] !== undefined) return MONTH11_CACHE[key];
    const off = jdFromDate(31, 12, yy) - 2415021;
    const k = INT(off / 29.530588853);
    let nm = getNewMoonDay(k, timeZone);
    const sunLong = getSunLongitude(nm, timeZone);
    if (sunLong >= 9) {
      nm = getNewMoonDay(k - 1, timeZone);
    }
    MONTH11_CACHE[key] = nm;
    return nm;
  }

  function getLeapMonthOffset(a11, timeZone) {
    const key = a11 + "|" + timeZone;
    if (LEAP_OFFSET_CACHE[key] !== undefined) return LEAP_OFFSET_CACHE[key];
    const k = INT((a11 - 2415021.076998695) / 29.530588853 + 0.5);
    let last = 0;
    let i = 1;
    let arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
    do {
      last = arc;
      i++;
      arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
    } while (arc !== last && i < 14);
    const res = i - 1;
    LEAP_OFFSET_CACHE[key] = res;
    return res;
  }

  function convertSolar2Lunar(dd, mm, yy, timeZone) {
    const dayNumber = jdFromDate(dd, mm, yy);
    const k = INT((dayNumber - 2415021.076998695) / 29.530588853);
    let mK = k + 1;
    let monthStart = getNewMoonDay(mK, timeZone);
    while (monthStart > dayNumber) {
      mK -= 1;
      monthStart = getNewMoonDay(mK, timeZone);
    }
    while (getNewMoonDay(mK + 1, timeZone) <= dayNumber) {
      mK += 1;
      monthStart = getNewMoonDay(mK, timeZone);
    }
    let a11 = getLunarMonth11(yy, timeZone);
    let b11 = a11;
    let lunarYear;
    if (a11 >= monthStart) {
      lunarYear = yy;
      a11 = getLunarMonth11(yy - 1, timeZone);
    } else {
      lunarYear = yy + 1;
      b11 = getLunarMonth11(yy + 1, timeZone);
    }
    const lunarDay = dayNumber - monthStart + 1;
    const diff = INT((monthStart - a11) / 29);
    let lunarLeap = 0;
    let lunarMonth = diff + 11;
    if (b11 - a11 > 365) {
      const leapMonthDiff = getLeapMonthOffset(a11, timeZone);
      if (diff >= leapMonthDiff) {
        lunarMonth = diff + 10;
        if (diff === leapMonthDiff) {
          lunarLeap = 1;
        }
      }
    }
    if (lunarMonth > 12) {
      lunarMonth = lunarMonth - 12;
    }
    if (lunarMonth >= 11 && diff < 4) {
      lunarYear -= 1;
    }
    return {
      day: lunarDay,
      month: lunarMonth,
      year: lunarYear,
      leap: lunarLeap === 1,
      jd: dayNumber
    };
  }

  function solarToLunar(dd, mm, yy) {
    if (!isValidSolarDate(dd, mm, yy)) return null;
    const key = yy * 10000 + mm * 100 + dd;
    let cached = SOLAR_CACHE[key];
    if (!cached) {
      if (solarCacheSize >= SOLAR_CACHE_MAX) {
        for (const k in SOLAR_CACHE) delete SOLAR_CACHE[k];
        solarCacheSize = 0;
      }
      cached = convertSolar2Lunar(dd, mm, yy, TIMEZONE);
      SOLAR_CACHE[key] = cached;
      solarCacheSize++;
    }
    return {
      day: cached.day,
      month: cached.month,
      year: cached.year,
      leap: cached.leap,
      jd: cached.jd
    };
  }

  function fromISODate(iso) {
    if (typeof iso !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!m) return null;
    const yy = Number(m[1]);
    const mm = Number(m[2]);
    const dd = Number(m[3]);
    return solarToLunar(dd, mm, yy);
  }

  function formatShort(lunar) {
    if (!lunar || !Number.isInteger(lunar.day) || !Number.isInteger(lunar.month)) {
      return "";
    }
    const leapSuffix = lunar.leap ? "N" : "";
    if (lunar.day === 1) {
      return "1/" + lunar.month + leapSuffix;
    }
    if (lunar.day === 15) {
      return "15/" + lunar.month + leapSuffix;
    }
    return String(lunar.day);
  }

  function getHoliday(lunar) {
    if (!lunar || !Number.isInteger(lunar.day) || !Number.isInteger(lunar.month)) {
      return null;
    }
    const d = lunar.day;
    const m = lunar.month;
    const leap = Boolean(lunar.leap);

    if (!leap) {
      if (m === 1 && (d === 1 || d === 2 || d === 3)) {
        return { name: "Tết Nguyên Đán", major: true };
      }
      if (m === 1 && d === 15) {
        return { name: "Rằm tháng Giêng", major: false };
      }
      if (m === 3 && d === 10) {
        return { name: "Giỗ Tổ Hùng Vương", major: true };
      }
      if (m === 4 && d === 15) {
        return { name: "Phật Đản", major: false };
      }
      if (m === 5 && d === 5) {
        return { name: "Tết Đoan Ngọ", major: false };
      }
      if (m === 7 && d === 15) {
        return { name: "Vu Lan", major: false };
      }
      if (m === 8 && d === 15) {
        return { name: "Tết Trung Thu", major: true };
      }
      if (m === 12 && d === 23) {
        return { name: "Ông Táo chầu trời", major: false };
      }
    }

    if (d === 1) {
      return { name: "Mùng 1", major: false };
    }
    if (d === 15) {
      return { name: "Rằm", major: false };
    }
    return null;
  }

  function monthNameVi(month, leap) {
    let base;
    if (month === 1) base = "tháng Giêng";
    else if (month === 12) base = "tháng Chạp";
    else base = "tháng " + month;
    return leap ? base + " nhuận" : base;
  }

  function formatFull(lunar) {
    if (!lunar || !Number.isInteger(lunar.day) || !Number.isInteger(lunar.month)) {
      return "";
    }
    const dayLabel = lunar.day <= 10 ? "Mùng " + lunar.day : "Ngày " + lunar.day;
    const monthLabel = monthNameVi(lunar.month, Boolean(lunar.leap));
    const holiday = getHoliday(lunar);
    if (holiday && holiday.name !== "Mùng 1" && holiday.name !== "Rằm") {
      if (lunar.day === 1 && lunar.month === 1 && !lunar.leap) {
        return dayLabel + " " + monthLabel + " (" + holiday.name + ")";
      }
      return dayLabel + " " + monthLabel + " Âm lịch (" + holiday.name + ")";
    }
    return dayLabel + " " + monthLabel + " Âm lịch";
  }

  Cal.lunar = {
    solarToLunar,
    fromISODate,
    formatShort,
    formatFull,
    getHoliday
  };
})();
