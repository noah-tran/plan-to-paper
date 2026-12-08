import { describe, expect, it } from "vitest";
import {
  addDays,
  customRange,
  dayNumber,
  diffDays,
  fromDayNumber,
  isoWeek,
  isValidISODate,
  MAX_RANGE_DAYS,
  rangeFor,
  weekdayOf,
  weekNumberOf,
  weekStartOf,
} from "./dates";

describe("date validation", () => {
  it("accepts real dates, including 29 February of a leap year", () => {
    expect(isValidISODate("2028-02-29")).toBe(true);
    expect(isValidISODate("2026-12-31")).toBe(true);
  });

  it.each([
    "2027-02-30",
    "2027-02-29",
    "2027-13-01",
    "2027-00-10",
    "2027-04-31",
    "2027-1-5",
    "27-01-01",
    "2027/01/05",
    "",
    "2027-01-05T00:00",
    " 2027-01-05",
  ])("rejects %j with a clear message", (bad) => {
    expect(() => dayNumber(bad)).toThrowError(/Invalid date/);
  });

  it("isValidISODate is false for bad input", () => {
    for (const bad of ["2027-02-30", "2027-1-01", "abcd-ef-gh"]) expect(isValidISODate(bad)).toBe(false);
  });

  it("names the bad value in the message", () => {
    expect(() => addDays("2027-02-30", 1)).toThrowError('Invalid date "2027-02-30": there is no such day in the calendar');
    expect(() => addDays("tomorrow", 1)).toThrowError(/expected the format YYYY-MM-DD/);
  });

  it("rejects years before 1000 instead of reading them as 19xx", () => {
    expect(() => dayNumber("0099-01-01")).toThrowError(/year must be 1000 or later/);
  });
});

describe("day arithmetic in UTC", () => {
  it("adds and subtracts days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(diffDays("2027-01-01", "2027-12-31")).toBe(364);
  });

  it("does not move across daylight-saving changes, whatever the time zone of the machine", () => {
    // Walk through the dates of the usual clock changes: every step must be exactly one day.
    for (const start of ["2027-03-13", "2027-03-27", "2027-10-30", "2027-11-06", "2027-04-03"]) {
      let day = start;
      for (let i = 0; i < 4; i++) {
        const next = addDays(day, 1);
        expect(diffDays(day, next)).toBe(1);
        day = next;
      }
    }
  });

  it("round-trips day numbers", () => {
    expect(fromDayNumber(dayNumber("2027-07-04"))).toBe("2027-07-04");
    expect(dayNumber("1970-01-01")).toBe(0);
  });

  it("knows the weekday (0 is Sunday)", () => {
    expect(weekdayOf("2026-12-07")).toBe(1); // Monday
    expect(weekdayOf("2026-12-06")).toBe(0); // Sunday
    expect(weekdayOf("2027-01-01")).toBe(5); // Friday
    expect(weekdayOf("1969-12-31")).toBe(3); // before the epoch
  });
});

describe("ISO 8601 weeks", () => {
  it.each([
    ["2020-12-31", 2020, 53],
    ["2021-01-03", 2020, 53],
    ["2026-12-31", 2026, 53],
    ["2027-01-01", 2026, 53],
    ["2027-01-04", 2027, 1],
    ["2024-12-30", 2025, 1],
    ["2021-01-04", 2021, 1],
    ["2026-12-07", 2026, 50],
    ["2027-12-31", 2027, 52],
  ])("%s is %i-W%i", (date, year, week) => {
    expect(isoWeek(date)).toEqual({ year, week });
  });
});

describe("week start", () => {
  it("finds the first day of the week for Monday and Sunday starts", () => {
    expect(weekStartOf("2026-12-07", 1)).toBe("2026-12-07"); // a Monday
    expect(weekStartOf("2026-12-13", 1)).toBe("2026-12-07"); // the Sunday before the next Monday
    expect(weekStartOf("2026-12-07", 0)).toBe("2026-12-06");
    expect(weekStartOf("2026-12-06", 0)).toBe("2026-12-06"); // a Sunday
    expect(weekStartOf("2026-12-12", 0)).toBe("2026-12-06");
  });

  it("crosses a year boundary", () => {
    expect(weekStartOf("2027-01-01", 1)).toBe("2026-12-28");
    expect(weekStartOf("2027-01-01", 0)).toBe("2026-12-27");
    expect(weekStartOf("2021-01-01", 0)).toBe("2020-12-27");
  });

  it("numbers a Sunday week by the ISO week of its Monday", () => {
    expect(weekNumberOf("2026-12-28", 1)).toEqual({ year: 2026, week: 53 });
    // Sunday 2026-12-27 starts the week of Monday 2026-12-28, which is week 53.
    expect(weekNumberOf("2026-12-27", 0)).toEqual({ year: 2026, week: 53 });
    // The Sunday-start week of 2027-01-03 holds Monday 2027-01-04, the first day of 2027-W01.
    expect(weekNumberOf("2027-01-03", 0)).toEqual({ year: 2027, week: 1 });
    // The ISO week of the Sunday itself would be one lower, which is why the Monday decides.
    expect(isoWeek("2027-01-03")).toEqual({ year: 2026, week: 53 });
  });
});

describe("range helpers", () => {
  it("returns the week that contains a date", () => {
    expect(rangeFor("week", "2026-12-09")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(rangeFor("week", "2026-12-09", 0)).toEqual({ start: "2026-12-06", end: "2026-12-12" });
    expect(rangeFor("week", "2026-12-31")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  });

  it("returns the calendar month, including February of a leap year", () => {
    expect(rangeFor("month", "2026-12-15")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
    expect(rangeFor("month", "2027-02-10")).toEqual({ start: "2027-02-01", end: "2027-02-28" });
    expect(rangeFor("month", "2028-02-10")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
  });

  it("returns the calendar quarter at its boundaries", () => {
    expect(rangeFor("quarter", "2027-01-01")).toEqual({ start: "2027-01-01", end: "2027-03-31" });
    expect(rangeFor("quarter", "2027-03-31")).toEqual({ start: "2027-01-01", end: "2027-03-31" });
    expect(rangeFor("quarter", "2027-04-01")).toEqual({ start: "2027-04-01", end: "2027-06-30" });
    expect(rangeFor("quarter", "2027-09-30")).toEqual({ start: "2027-07-01", end: "2027-09-30" });
    expect(rangeFor("quarter", "2027-12-31")).toEqual({ start: "2027-10-01", end: "2027-12-31" });
    expect(rangeFor("quarter", "2028-02-15")).toEqual({ start: "2028-01-01", end: "2028-03-31" });
  });

  it("returns the calendar year, with 366 days in a leap year", () => {
    expect(rangeFor("year", "2027-06-15")).toEqual({ start: "2027-01-01", end: "2027-12-31" });
    const leap = rangeFor("year", "2028-06-15");
    expect(leap).toEqual({ start: "2028-01-01", end: "2028-12-31" });
    expect(diffDays(leap.start, leap.end) + 1).toBe(366);
  });

  it("accepts a custom range and checks it", () => {
    expect(customRange("2027-01-04", "2027-01-04")).toEqual({ start: "2027-01-04", end: "2027-01-04" });
    expect(() => customRange("2027-01-05", "2027-01-04")).toThrowError(/start 2027-01-05 is after the end 2027-01-04/);
    expect(() => customRange("2027-02-30", "2027-03-04")).toThrowError(/Invalid date "2027-02-30"/);
    expect(() => customRange("2027-01-01", "bad")).toThrowError(/Invalid date "bad"/);
  });

  it("allows 366 days and refuses more", () => {
    expect(MAX_RANGE_DAYS).toBe(366);
    expect(() => customRange("2028-01-01", "2028-12-31")).not.toThrow();
    expect(() => customRange("2027-01-01", "2028-01-02")).toThrowError(/367 days long; the longest planner is 366 days/);
    expect(() => customRange("2027-01-01", "2036-12-31")).toThrowError(/longest planner is 366 days/);
  });
});
