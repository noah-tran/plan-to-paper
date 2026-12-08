import { describe, expect, it } from "vitest";
import { parsePropertyDate, parsePropertyDateTime, parsePropertyDates, parsePropertyDateTimes } from "./property-dates";

describe("parsePropertyDateTimes (the reader needs the time of an event)", () => {
  it.each([
    ["2026-12-05", { date: "2026-12-05" }],
    ["2026-12-05T09:30", { date: "2026-12-05", time: "09:30" }],
    ["2026-12-05 09:30:15", { date: "2026-12-05", time: "09:30" }],
    ["2026-12-05T09:30:15.250", { date: "2026-12-05", time: "09:30" }],
    ["  2026-12-05T09:30  ", { date: "2026-12-05", time: "09:30" }],
    ["[[2026-12-05]]", { date: "2026-12-05" }],
    ["[[2026-12-05|Sat]]", { date: "2026-12-05" }],
  ])("reads %j", (text, entry) => {
    expect(parsePropertyDateTimes(text)).toEqual([entry]);
    expect(parsePropertyDateTime(text)).toEqual(entry);
  });

  it.each(["2026-12-05T23:30:00Z", "2026-12-05T09:30+07:00", "2026-12-05T09:30-0500"])("gives no time for %j: the clock time of another zone is not ours", (text) => {
    expect(parsePropertyDateTimes(text)).toEqual([{ date: "2026-12-05" }]);
    expect("time" in (parsePropertyDateTime(text) as object)).toBe(false);
  });

  it("reads a list in order, once for the same date and time, and the same date with another time is another entry", () => {
    expect(parsePropertyDateTimes(["2026-12-07", "2026-12-07T10:00", "[[2026-12-07]]", "2026-12-07T10:00", "2026-12-07T11:00", "soon", 5, null, ["2026-12-09"], "2026-02-30"])).toEqual([
      { date: "2026-12-07" },
      { date: "2026-12-07", time: "10:00" },
      { date: "2026-12-07", time: "11:00" },
    ]);
  });

  it.each(["", "soon", "2026-02-30", "2026-12-05 and more", "[[2026-12-05T09:30]]"])("finds nothing in the text %j", (text) => {
    expect(parsePropertyDateTimes(text)).toEqual([]);
    expect(parsePropertyDateTime(text)).toBeUndefined();
  });

  it.each([undefined, null, 5, true, {}, new Date(0), []])("finds nothing in the value %s", (value) => {
    expect(parsePropertyDateTimes(value)).toEqual([]);
  });

  it("agrees with parsePropertyDates on the dates of what it reads", () => {
    for (const value of ["2026-12-05T09:30", ["2026-12-05", "[[2026-12-06]]", "2026-12-07T10:00"], "nope"]) {
      expect([...new Set(parsePropertyDateTimes(value).map((entry) => entry.date))]).toEqual(parsePropertyDates(value));
    }
  });
});

describe("parsePropertyDates", () => {
  it("reads an ISO date", () => {
    expect(parsePropertyDates("2026-12-05")).toEqual(["2026-12-05"]);
  });

  it.each([
    "2026-12-05T09:30",
    "2026-12-05T09:30:15",
    "2026-12-05T09:30:15.250",
    "2026-12-05T23:30:00Z",
    "2026-12-05T09:30+07:00",
    "2026-12-05T09:30-0500",
    "2026-12-05 09:30",
    "  2026-12-05T09:30  ",
  ])("reads the date of the date-time %j as written", (value) => {
    expect(parsePropertyDates(value)).toEqual(["2026-12-05"]);
  });

  it.each(["[[2026-12-05]]", "[[2026-12-05|Sat]]", "  [[2026-12-05|Saturday, the fifth]]  ", "2026-12-05T23:59:59+23:59", "2026-12-05T09:30:59"])("reads the date of %j", (value) => {
    expect(parsePropertyDates(value)).toEqual(["2026-12-05"]);
  });

  it("reads links to a day in a list, with dates, once each", () => {
    expect(parsePropertyDates(["[[2026-12-07]]", "2026-12-07", "[[2026-12-05|Sat]]", "[[Friday]]"])).toEqual(["2026-12-07", "2026-12-05"]);
  });

  it("reads a list of dates and date-times in order, once each, and skips the rest", () => {
    expect(parsePropertyDates(["2026-12-07", "2026-12-05T10:00", "2026-12-07", "soon", 5, null, ["2026-12-09"], "2026-02-30"])).toEqual(["2026-12-07", "2026-12-05"]);
  });

  it.each([
    "",
    "   ",
    "soon",
    "2026-12-05 and more",
    "on 2026-12-05",
    "2026-02-30",
    "2026-13-01",
    "2026-12-05T25:00",
    "2026-12-05T09:30:60",
    "2026-12-05T09:30:61",
    "2026-12-05T09:30+24:00",
    "2026-12-05T09:30+25:00",
    "2026-12-05T09:30+23:60",
    "2026-12-05T",
    "2026-12-051",
    "2026/12/05",
    "12-05-2026",
    "2026-12",
    "[[2026-02-30]]",
    "[[Friday]]",
    "[[2026-12-05]",
    "[[2026-12-05]] and more",
    "[[2026-12-05|a[b]]]",
    "[[2026-12-05T09:30]]",
    "![[2026-12-05]]",
    "[2026-12-05]",
  ])("finds no date in the text %j", (value) => {
    expect(parsePropertyDates(value)).toEqual([]);
  });

  it.each([undefined, null, 5, true, {}, new Date(0), () => 1, []])("finds no date in the value %s", (value) => {
    expect(parsePropertyDates(value)).toEqual([]);
  });

  it("parsePropertyDate reads one text", () => {
    expect(parsePropertyDate("2026-12-05T09:30")).toBe("2026-12-05");
    expect(parsePropertyDate("nope")).toBeUndefined();
  });

  it("takes a long list and a long text in linear time", () => {
    const started = performance.now();
    const list = Array.from({ length: 100_000 }, (_, i) => (i % 2 ? "2026-12-05" : "junk"));
    expect(parsePropertyDates(list)).toEqual(["2026-12-05"]);
    expect(parsePropertyDates(" ".repeat(100_000) + "2026-12-05")).toEqual(["2026-12-05"]);
    expect(parsePropertyDates("2026-12-05" + " ".repeat(100_000) + "x")).toEqual([]);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
