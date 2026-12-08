// The page estimate of the create dialog must be the page count of the model it stands for.
import { describe, expect, it } from "vitest";
import { buildPlanner, MAX_EXTRA_PAGES } from "./builder";
import { addDays, rangeFor, type DateRange, type WeekStart } from "./dates";
import { estimatePages } from "./estimate";
import { request } from "./test-support";
import { BUILT_IN_SET_IDS, loadTemplateSet } from "../templates";
import { TEMPLATE_SET_IDS } from "./types";

const RANGES: readonly [string, DateRange][] = [
  ["a single day", { start: "2026-12-07", end: "2026-12-07" }],
  ["a single Sunday", { start: "2026-12-06", end: "2026-12-06" }],
  ["a week", rangeFor("week", "2026-12-09", 1)],
  ["a Sunday-start week", rangeFor("week", "2026-12-09", 0)],
  ["a month", rangeFor("month", "2027-02-10")],
  ["a leap-year February", rangeFor("month", "2028-02-10")],
  ["a quarter across a year end", { start: "2026-11-15", end: "2027-02-10" }],
  ["a range that ends on the first day of a month", { start: "2026-12-20", end: "2027-01-01" }],
  ["a year", rangeFor("year", "2027-06-01")],
  ["a leap year", rangeFor("year", "2028-06-01")],
  ["a year starting on a Sunday", { start: "2023-01-01", end: "2023-12-31" }],
  ["a range of 366 days across two years", { start: "2026-12-31", end: "2027-12-31" }],
];

describe("estimatePages", () => {
  const cases = RANGES.flatMap(([name, range]) =>
    ([0, 1] as const).flatMap((weekStart) =>
      (["day", "week"] as const).flatMap((after) => [0, 1, 3].map((count) => ({ name, range, weekStart, after, count }))),
    ),
  );
  it.each(cases)("equals the model's page count: $name, week start $weekStart, $count extra after each $after", ({ range, weekStart, after, count }) => {
    const extraPages = { kind: "lined", after, count } as const;
    const model = buildPlanner(request({ range, weekStart: weekStart as WeekStart, extraPages }));
    expect(estimatePages(range, weekStart as WeekStart, extraPages)).toBe(model.pages.length);
  });

  it("equals the model's page count with the most extra pages, and for every start day of the week over two weeks", () => {
    for (let n = 0; n < 14; n++) {
      const start = addDays("2026-12-01", n);
      for (const length of [1, 6, 7, 8, 31, 90]) {
        const range = { start, end: addDays(start, length - 1) };
        for (const weekStart of [0, 1] as const) {
          for (const after of ["day", "week"] as const) {
            const extraPages = { kind: "grid", after, count: MAX_EXTRA_PAGES } as const;
            expect(estimatePages(range, weekStart, extraPages), `${start} +${length} ${weekStart} ${after}`).toBe(buildPlanner(request({ range, weekStart, extraPages })).pages.length);
          }
        }
      }
    }
  });

  it("is a year with no extra pages of 1 + 12 + 53 + 365 pages for 2027 (the first week starts on Monday 2026-12-28)", () => {
    expect(estimatePages({ start: "2027-01-01", end: "2027-12-31" }, 1, { after: "day", count: 0 })).toBe(1 + 12 + 53 + 365);
  });

  it("throws on a date that is not valid", () => {
    expect(() => estimatePages({ start: "2027-02-30", end: "2027-03-01" }, 1, { after: "day", count: 0 })).toThrow();
  });
});

describe("the template set ids of the model", () => {
  it("are the built-in sets, and each of them loads", () => {
    expect([...TEMPLATE_SET_IDS].sort()).toEqual([...BUILT_IN_SET_IDS].sort());
    for (const id of TEMPLATE_SET_IDS) expect(loadTemplateSet(id).id).toBe(id);
  });
});
