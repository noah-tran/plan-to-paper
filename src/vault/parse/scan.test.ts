import { describe, expect, it } from "vitest";
import { addDays, isValidISODate } from "../../core/model/dates";
import { isSpace, scanClock, scanDate, scanDateTime, scanMeridiem, scanWikiDate, twelveToTwentyFour } from "./scan";

describe("scanDate", () => {
  it("agrees with the date model on every day from 1999 to 2101, and on the days around each month end", () => {
    let date = "1999-01-01";
    for (let i = 0; i < 36_600; i++) {
      expect(scanDate(date, 0)?.date).toBe(date);
      date = addDays(date, 1);
    }
    for (let year = 1999; year <= 2101; year++) {
      for (let month = 1; month <= 12; month++) {
        for (const day of [28, 29, 30, 31, 32]) {
          const text = `${year}-${String(month).padStart(2, "0")}-${day}`;
          expect(scanDate(text, 0) !== null, text).toBe(isValidISODate(text));
        }
      }
    }
  });

  it("refuses a shape that is not YYYY-MM-DD", () => {
    for (const text of ["2026-1-05", "2026-12-5", "26-12-05", "2026/12/05", "2026-12-0x", "abcd-12-05", "", "2026-12"]) expect(scanDate(text, 0)).toBeNull();
  });

  it("reads at an index", () => {
    expect(scanDate("x 2026-12-05 y", 2)).toEqual({ date: "2026-12-05", next: 12 });
  });
});

describe("scanClock", () => {
  it("reads H:MM and HH:MM", () => {
    expect(scanClock("9:05", 0)).toEqual({ time: "09:05", hours: 9, minutes: 5, next: 4 });
    expect(scanClock("23:59x", 0)).toEqual({ time: "23:59", hours: 23, minutes: 59, next: 5 });
    expect(scanClock("00:00", 0)).toEqual({ time: "00:00", hours: 0, minutes: 0, next: 5 });
  });

  it("tells a time that is not a time from a text that is not a time", () => {
    expect(scanClock("24:00", 0)).toEqual({ time: null, hours: 24, minutes: 0, next: 5 });
    expect(scanClock("10:60", 0)).toEqual({ time: null, hours: 10, minutes: 60, next: 5 });
    for (const text of ["", "x", "10", "10:5", "10:500", "100:00", ":30"]) expect(scanClock(text, 0)).toBeUndefined();
  });
});

describe("scanMeridiem", () => {
  it.each([
    ["am", false, 2],
    ["PM", true, 2],
    [" pm", true, 3],
    ["  a.m.", false, 6],
    ["P.M. x", true, 4],
    ["pm.", true, 2],
    ["a.m", false, 3],
    ["p.m Dinner", true, 3],
    ["P.M", true, 3],
    ["a.m,", false, 3],
  ])("reads %j", (text, pm, next) => {
    expect(scanMeridiem(text, 0)).toEqual({ pm, next });
  });

  it.each(["", "a", "amazing", "pmx", "a message", "a.mx", "a.m1", "p.m_", "a..m.", "a.", "x pm", "p m", "am1", "am_"])("does not read %j", (text) => {
    expect(scanMeridiem(text, 0)).toBeNull();
  });

  it("reads at an index", () => {
    expect(scanMeridiem("9:00 pm", 4)).toEqual({ pm: true, next: 7 });
  });
});

describe("twelveToTwentyFour", () => {
  it("converts, with 12 am as 00 and 12 pm as 12", () => {
    expect(twelveToTwentyFour(12, 0, false)).toBe("00:00");
    expect(twelveToTwentyFour(12, 30, true)).toBe("12:30");
    expect(twelveToTwentyFour(1, 5, false)).toBe("01:05");
    expect(twelveToTwentyFour(1, 5, true)).toBe("13:05");
    expect(twelveToTwentyFour(7, 30, true)).toBe("19:30");
    expect(twelveToTwentyFour(11, 59, true)).toBe("23:59");
  });

  it("refuses an hour outside 1 to 12 and a minute above 59", () => {
    for (const hours of [0, 13, 24, 99]) expect(twelveToTwentyFour(hours, 0, true)).toBeNull();
    expect(twelveToTwentyFour(5, 60, false)).toBeNull();
  });
});

describe("scanWikiDate", () => {
  it("reads a link to a day, with or without an alias", () => {
    expect(scanWikiDate("[[2026-12-05]]", 0)).toEqual({ date: "2026-12-05", next: 14 });
    expect(scanWikiDate("[[2026-12-05|Sat]] x", 0)).toEqual({ date: "2026-12-05", next: 18 });
    expect(scanWikiDate("x [[2026-12-05|]]", 2)).toEqual({ date: "2026-12-05", next: 17 });
  });

  it.each(["", "[2026-12-05]", "[[2026-02-30]]", "[[2026-12-05]", "[[2026-12-05|a[b]]", "[[2026-12-05#h]]", "[[ 2026-12-05]]", "![[2026-12-05]]"])("does not read %j", (text) => {
    expect(scanWikiDate(text, 0)).toBeNull();
  });
});

describe("scanDateTime", () => {
  it("rejects seconds of 60 and an offset hour of 24", () => {
    expect(scanDateTime("2026-12-05T09:30:60", 0)).toBeNull();
    expect(scanDateTime("2026-12-05T09:30:59", 0)).toMatchObject({ time: "09:30" });
    expect(scanDateTime("2026-12-05T09:30+24:00", 0)).toBeNull();
    expect(scanDateTime("2026-12-05T09:30+23:00", 0)).toMatchObject({ date: "2026-12-05" });
    expect(scanDateTime("2026-12-05T09:30+23:60", 0)).toBeNull();
  });

  it("returns the time only when there is one and no zone", () => {
    expect(scanDateTime("2026-12-05", 0)).toEqual({ date: "2026-12-05", next: 10 });
    expect(scanDateTime("2026-12-05T09:30", 0)).toEqual({ date: "2026-12-05", time: "09:30", next: 16 });
    expect(scanDateTime("2026-12-05T09:30Z", 0)).toEqual({ date: "2026-12-05", next: 17 });
    expect(scanDateTime("2026-12-05 text", 0)).toEqual({ date: "2026-12-05", next: 10 });
  });
});

describe("isSpace", () => {
  it("matches the same characters as the pattern \\s", () => {
    for (let code = 0; code < 0x10000; code++) expect(isSpace(code), `U+${code.toString(16)}`).toBe(/\s/.test(String.fromCharCode(code)));
  });
});
