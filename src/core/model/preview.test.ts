// Which pages the preview strip draws: the first page of each kind of the planner that the choices make, in the
// order of a planner, with the extra page only when there is one; the request that they are drawn from; and when two requests look the same.
import { describe, expect, it } from "vitest";
import { buildPlanner } from "./builder";
import { addDays, rangeFor, type DateRange, type WeekStart } from "./dates";
import { PlannerError } from "./errors";
import { PREVIEW_KINDS, previewKey, previewKinds, previewPages, previewRequest } from "./preview";
import { request } from "./test-support";
import type { PlannerRequest } from "./types";
import { EXTRA_KINDS } from "./types";

const RANGES: readonly [string, DateRange][] = [
  ["a single day", { start: "2026-12-07", end: "2026-12-07" }],
  ["a week", rangeFor("week", "2026-12-09", 1)],
  ["a Sunday-start week", rangeFor("week", "2026-12-09", 0)],
  ["a month", rangeFor("month", "2027-02-10")],
  ["a range across a year end", { start: "2026-12-28", end: "2027-01-04" }],
  ["a year", rangeFor("year", "2027-06-01")],
];

describe("previewKinds", () => {
  it("is every kind of a planner, in its order, and the extra page only when there is one", () => {
    expect(PREVIEW_KINDS).toEqual(["index", "month", "week", "day", "extra"]);
    expect(previewKinds(0)).toEqual(["index", "month", "week", "day"]);
    for (const count of [1, 2, 10]) expect(previewKinds(count)).toEqual(["index", "month", "week", "day", "extra"]);
  });
});

describe("previewPages", () => {
  const cases = RANGES.flatMap(([name, range]) =>
    ([0, 1] as const).flatMap((weekStart) =>
      (["day", "week"] as const).flatMap((after) => [0, 1, 3].map((count) => ({ name, range, weekStart, after, count }))),
    ),
  );

  it.each(cases)("is the first page of each kind, as many kinds as the form calls for: $name, week start $weekStart, $count extra after each $after", ({ range, weekStart, after, count }) => {
    const model = buildPlanner(request({ range, weekStart: weekStart as WeekStart, extraPages: { kind: "dotted", after, count } }));
    const pages = previewPages(model);
    expect(pages.map((page) => page.kind)).toEqual(previewKinds(count));
    for (const page of pages) expect(page).toBe(model.pages.find((other) => other.kind === page.kind));
  });

  it("names the first month, the first week, the first day and the first extra page of the range", () => {
    const model = buildPlanner(request({ range: { start: "2026-12-30", end: "2027-01-10" }, extraPages: { kind: "grid", after: "day", count: 2 } }));
    expect(previewPages(model).map((page) => page.key)).toEqual(["index", "month:2026-12", "week:2026-12-28", "day:2026-12-30", "extra:day:2026-12-30:1"]);
    const afterWeek = buildPlanner(request({ range: { start: "2026-12-30", end: "2027-01-10" }, extraPages: { kind: "grid", after: "week", count: 2 } }));
    expect(previewPages(afterWeek).map((page) => page.key)).toEqual(["index", "month:2026-12", "week:2026-12-28", "day:2026-12-30", "extra:week:2026-12-28:1"]);
  });

  it("refuses a model that lacks one of the four kinds that every planner has", () => {
    const model = buildPlanner(request({ range: { start: "2026-12-07", end: "2026-12-07" } }));
    expect(() => previewPages({ pages: model.pages.filter((page) => page.kind !== "week") })).toThrow(PlannerError);
  });
});

describe("previewRequest", () => {
  it("is blank, with at most one extra page, and keeps the range whole and every other choice", () => {
    const wide = request({ range: rangeFor("year", "2027-06-01"), mode: "prefilled", extraPages: { kind: "dotted", after: "week", count: 10 }, profile: "eink-10in-3x4", leftHanded: true });
    const small = previewRequest(wide);
    expect(small).toEqual({ ...wide, mode: "blank", extraPages: { kind: "dotted", after: "week", count: 1 } });
    expect(wide.mode).toBe("prefilled");
    expect(wide.extraPages.count).toBe(10);
    expect(previewRequest(request()).extraPages.count).toBe(0);
  });

  it("makes a planner of far fewer pages for a year with the most extra pages, and the same preview pages", () => {
    const wide = request({ range: rangeFor("year", "2027-06-01"), extraPages: { kind: "lined", after: "day", count: 10 } });
    const small = previewRequest(wide);
    expect(buildPlanner(small).pages.length).toBeLessThan(buildPlanner(wide).pages.length / 5);
    expect(previewPages(buildPlanner(small)).map((page) => page.key)).toEqual(previewPages(buildPlanner(wide)).map((page) => page.key));
  });
});

describe("previewKey", () => {
  const base = request({ range: { start: "2026-12-07", end: "2026-12-13" } });
  const key = (changes: Partial<PlannerRequest>): string => previewKey({ ...base, ...changes });

  it("is the same for a request that is drawn again, and for a copy of it", () => {
    expect(key({})).toBe(previewKey(base));
    expect(previewKey(request({ range: { start: "2026-12-07", end: "2026-12-13" } }))).toBe(previewKey(base));
  });

  it("changes with everything that the first pages show", () => {
    const keys = new Set([
      key({}),
      key({ range: { start: "2026-12-07", end: "2026-12-14" } }),
      key({ range: { start: "2026-12-08", end: "2026-12-13" } }),
      key({ templateSet: "other" }),
      key({ profile: "a4" }),
      key({ orientation: "landscape" }),
      key({ leftHanded: true }),
      key({ weekStart: 0 }),
      key({ schedule: { startHour: 8, endHour: 21 } }),
      key({ schedule: { startHour: 7, endHour: 20 } }),
      key({ dailyNoteLink: { ...base.dailyNoteLink, enabled: false } }),
      key({ extraPages: { kind: "lined", after: "day", count: 1 } }),
      key({ extraPages: { kind: "dotted", after: "day", count: 1 } }),
      key({ extraPages: { kind: "lined", after: "week", count: 1 } }),
    ]);
    expect(keys.size).toBe(14);
  });

  it("does not change with what the first pages do not show", () => {
    expect(key({ mode: "prefilled" })).toBe(key({}));
    expect(key({ dailyNoteLink: { enabled: true, vault: "Another vault", pathFor: (date) => `Journal/${date}.md` } })).toBe(key({}));
    // The first extra page is the same whatever the count; kind and placement of extra pages that there are none of do not show.
    expect(key({ extraPages: { kind: "lined", after: "day", count: 3 } })).toBe(key({ extraPages: { kind: "lined", after: "day", count: 1 } }));
    expect(key({ extraPages: { kind: "grid", after: "week", count: 0 } })).toBe(key({ extraPages: { kind: "lined", after: "day", count: 0 } }));
  });

  it("tells every extra page kind apart", () => {
    const kinds = EXTRA_KINDS.map((kind) => key({ extraPages: { kind, after: "day", count: 1 } }));
    expect(new Set(kinds).size).toBe(EXTRA_KINDS.length);
  });

  it("is not fooled by days that look alike", () => {
    expect(previewKey(request({ range: { start: "2026-12-07", end: addDays("2026-12-07", 6) } }))).toBe(previewKey(base));
  });
});
