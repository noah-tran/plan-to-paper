import { describe, expect, it } from "vitest";
import { buildPlanner, checkLinks, MAX_EXTRA_PAGES } from "./builder";
import { rangeFor } from "./dates";
import { PlannerError } from "./errors";
import type { PlannerModel, PlannerPage } from "./types";
import { countByKind, item, keys, linkKeys, page, request } from "./test-support";

const year2027 = buildPlanner(request());
const sundayYear = buildPlanner(request({ weekStart: 0 }));

describe("the year 2027", () => {
  it("has 1 index, 12 month, 53 week and 365 day pages", () => {
    expect(year2027.pages).toHaveLength(431);
    expect(countByKind(year2027)).toEqual({ index: 1, month: 12, week: 53, day: 365 });
  });

  it("starts with the index and the months, then the weeks with their days", () => {
    const k = keys(year2027);
    expect(k[0]).toBe("index");
    expect(k.slice(1, 13)).toEqual(Array.from({ length: 12 }, (_, i) => `month:2027-${String(i + 1).padStart(2, "0")}`));
    // 2027-01-01 is a Friday: the first week has days Friday to Sunday only.
    expect(k.slice(13, 18)).toEqual(["week:2026-12-28", "day:2027-01-01", "day:2027-01-02", "day:2027-01-03", "week:2027-01-04"]);
    expect(k.at(-1)).toBe("day:2027-12-31");
    expect(k.filter((key) => key.startsWith("week:")).at(-1)).toBe("week:2027-12-27");
  });

  it("numbers pages from 0 in list order and registers them by key", () => {
    year2027.pages.forEach((p, i) => {
      expect(p.index).toBe(i);
      expect(year2027.byKey.get(p.key)).toBe(p);
    });
    expect(year2027.byKey.size).toBe(431);
  });

  it("is the same every time", () => {
    expect(keys(buildPlanner(request()))).toEqual(keys(year2027));
  });

  it("labels the week pages with their ISO numbers, and names the year because the range spans two ISO week-years", () => {
    const index = page(year2027, "index");
    expect(index.links).toHaveLength(12 + 53);
    expect(index.links.find((l) => l.to === "week:2026-12-28")).toEqual({ to: "week:2026-12-28", label: "Week 53, 2026", short: "Week 53" });
    expect(index.links.find((l) => l.to === "week:2027-01-04")).toEqual({ to: "week:2027-01-04", label: "Week 1, 2027", short: "Week 1" });
    expect(index.links.find((l) => l.to === "month:2027-01")?.label).toBe("January 2027");
  });
});

describe("a Sunday-start planner", () => {
  it("keys the weeks by their Sunday and numbers them by their Monday", () => {
    expect(keys(sundayYear)).toContain("week:2026-12-27");
    expect(keys(sundayYear)).not.toContain("week:2026-12-28");
    expect(page(sundayYear, "index").links.find((l) => l.to === "week:2026-12-27")?.label).toBe("Week 53, 2026");
    expect(page(sundayYear, "day:2027-01-03").links[0]).toEqual({ to: "week:2027-01-03", label: "Week 1, 2027", short: "Week 1" });
    expect(page(sundayYear, "day:2027-01-02").links[0]).toEqual({ to: "week:2026-12-27", label: "Week 53, 2026", short: "Week 53" });
  });

  it("has the pages of the year with weeks from Sunday 2026-12-27 to Sunday 2027-12-26", () => {
    expect(countByKind(sundayYear)).toMatchObject({ index: 1, month: 12, day: 365 });
    const weeks = keys(sundayYear).filter((k) => k.startsWith("week:"));
    expect(weeks[0]).toBe("week:2026-12-27");
    expect(weeks.at(-1)).toBe("week:2027-12-26");
    expect(weeks).toHaveLength(53);
  });
});

describe("extra pages", () => {
  it("go after each day", () => {
    const model = buildPlanner(
      request({ range: { start: "2027-01-04", end: "2027-01-10" }, extraPages: { kind: "dotted", after: "day", count: 2 } }),
    );
    expect(countByKind(model)).toEqual({ index: 1, month: 1, week: 1, day: 7, extra: 14 });
    const k = keys(model);
    const i = k.indexOf("day:2027-01-04");
    expect(k.slice(i - 1, i + 5)).toEqual([
      "week:2027-01-04",
      "day:2027-01-04",
      "extra:day:2027-01-04:1",
      "extra:day:2027-01-04:2",
      "day:2027-01-05",
      "extra:day:2027-01-05:1",
    ]);
    expect(k.at(-1)).toBe("extra:day:2027-01-10:2");
  });

  it("go after each week, before its days", () => {
    const model = buildPlanner(
      request({ range: { start: "2027-01-04", end: "2027-01-17" }, extraPages: { kind: "grid", after: "week", count: 2 } }),
    );
    expect(countByKind(model)).toEqual({ index: 1, month: 1, week: 2, day: 14, extra: 4 });
    const k = keys(model);
    const w = k.indexOf("week:2027-01-04");
    expect(k.slice(w, w + 5)).toEqual([
      "week:2027-01-04",
      "extra:week:2027-01-04:1",
      "extra:week:2027-01-04:2",
      "day:2027-01-04",
      "day:2027-01-05",
    ]);
    expect(k).toContain("extra:week:2027-01-11:2");
  });

  it("can be switched off with a count of 0", () => {
    for (const after of ["day", "week"] as const) {
      const model = buildPlanner(request({ extraPages: { kind: "lined", after, count: 0 } }));
      expect(model.pages).toHaveLength(431);
    }
  });

  it("link to their parent and the contents", () => {
    const range = { start: "2027-01-04", end: "2027-01-10" };
    const dayModel = buildPlanner(request({ range, extraPages: { kind: "lined", after: "day", count: 1 } }));
    expect(page(dayModel, "extra:day:2027-01-04:1")).toMatchObject({
      kind: "extra",
      date: "2027-01-04",
      parent: "day:2027-01-04",
      links: [
        { to: "day:2027-01-04", label: "Mon 4 Jan" },
        { to: "index", label: "Contents" },
      ],
    });
    const weekModel = buildPlanner(request({ range, extraPages: { kind: "lined", after: "week", count: 1 } }));
    expect(page(weekModel, "extra:week:2027-01-04:1").links).toEqual([
      { to: "week:2027-01-04", label: "Week 1" },
      { to: "index", label: "Contents" },
    ]);
  });

  it("rejects an orientation that is neither portrait nor landscape, naming the field", () => {
    expect(() => buildPlanner(request({ orientation: "diagonal" as never }))).toThrowError('Invalid orientation "diagonal": use "portrait" or "landscape"');
    expect(() => buildPlanner(request({ orientation: undefined as never }))).toThrowError(/Invalid orientation "undefined"/);
    expect(() => buildPlanner(request({ orientation: "landscape" }))).not.toThrow();
  });

  it("rejects a bad count", () => {
    expect(() => buildPlanner(request({ extraPages: { kind: "lined", after: "day", count: -1 } }))).toThrowError(/extraPages.count/);
    expect(() => buildPlanner(request({ extraPages: { kind: "lined", after: "day", count: 1.5 } }))).toThrowError(/extraPages.count/);
  });

  it("rejects an extra page kind that is not lined, dotted or grid, and names it", () => {
    for (const count of [0, 1]) {
      expect(() => buildPlanner(request({ extraPages: { kind: "fancy" as never, after: "day", count } }))).toThrowError(
        'Invalid extraPages.kind "fancy": use "lined", "dotted", "grid"',
      );
    }
    expect(() => buildPlanner(request({ extraPages: { kind: undefined as never, after: "week", count: 1 } }))).toThrowError(
      /Invalid extraPages.kind "undefined"/,
    );
  });

  it("accepts 10 extra pages and rejects more", () => {
    expect(MAX_EXTRA_PAGES).toBe(10);
    const range = { start: "2027-01-04", end: "2027-01-04" };
    const model = buildPlanner(request({ range, extraPages: { kind: "lined", after: "day", count: 10 } }));
    expect(countByKind(model).extra).toBe(10);
    for (const count of [11, Number.MAX_SAFE_INTEGER]) {
      expect(() => buildPlanner(request({ range, extraPages: { kind: "lined", after: "day", count } }))).toThrowError(
        `Invalid extraPages.count ${count}: use a whole number from 0 to 10`,
      );
    }
  });

  it("rejects a bad place for them", () => {
    expect(() => buildPlanner(request({ extraPages: { kind: "lined", after: "month" as "day", count: 1 } }))).toThrowError(
      /extraPages.after "month"/,
    );
  });

  it("label the link to their week with the Sunday-start number", () => {
    const model = buildPlanner(
      request({ range: { start: "2027-01-03", end: "2027-01-09" }, weekStart: 0, extraPages: { kind: "lined", after: "week", count: 1 } }),
    );
    expect(page(model, "extra:week:2027-01-03:1").links).toEqual([
      { to: "week:2027-01-03", label: "Week 1" },
      { to: "index", label: "Contents" },
    ]);
  });
});

describe("a custom range that starts in the middle of a week", () => {
  // Wednesday 2026-12-30 to Tuesday 2027-01-05: two months, two weeks.
  const model = buildPlanner(request({ range: { start: "2026-12-30", end: "2027-01-05" } }));

  it("has no pages for the days outside the range", () => {
    expect(keys(model)).toEqual([
      "index",
      "month:2026-12",
      "month:2027-01",
      "week:2026-12-28",
      "day:2026-12-30",
      "day:2026-12-31",
      "day:2027-01-01",
      "day:2027-01-02",
      "day:2027-01-03",
      "week:2027-01-04",
      "day:2027-01-04",
      "day:2027-01-05",
    ]);
    expect(model.byKey.has("day:2026-12-28")).toBe(false);
    expect(model.byKey.has("day:2027-01-06")).toBe(false);
  });

  it("links only to days inside the range", () => {
    expect(linkKeys(model, "week:2026-12-28")).toEqual([
      "day:2026-12-30",
      "day:2026-12-31",
      "day:2027-01-01",
      "day:2027-01-02",
      "day:2027-01-03",
      "month:2026-12",
      "month:2027-01",
      "index",
    ]);
    expect(linkKeys(model, "week:2027-01-04")).toEqual(["day:2027-01-04", "day:2027-01-05", "month:2027-01", "index"]);
    expect(linkKeys(model, "month:2026-12")).toEqual(["day:2026-12-30", "day:2026-12-31", "week:2026-12-28", "index"]);
    expect(linkKeys(model, "month:2027-01")).toEqual([
      "day:2027-01-01",
      "day:2027-01-02",
      "day:2027-01-03",
      "day:2027-01-04",
      "day:2027-01-05",
      "week:2026-12-28",
      "week:2027-01-04",
      "index",
    ]);
  });

  it("gives a week that touches only one month inside the range only that month", () => {
    const m = buildPlanner(request({ range: { start: "2027-01-01", end: "2027-01-03" } }));
    expect(linkKeys(m, "week:2026-12-28")).toEqual(["day:2027-01-01", "day:2027-01-02", "day:2027-01-03", "month:2027-01", "index"]);
    expect(keys(m).filter((k) => k.startsWith("month:"))).toEqual(["month:2027-01"]);
  });

  it("builds a single day", () => {
    const m = buildPlanner(request({ range: { start: "2027-06-09", end: "2027-06-09" } }));
    expect(keys(m)).toEqual(["index", "month:2027-06", "week:2027-06-07", "day:2027-06-09"]);
  });
});

describe("a range that ends on the first day of a week", () => {
  it("has the page of that week and its day (Monday start, a whole month)", () => {
    const month = rangeFor("month", "2027-05-10");
    const model = buildPlanner(request({ range: month }));
    expect(model.pages).toHaveLength(39);
    expect(countByKind(model)).toEqual({ index: 1, month: 1, week: 6, day: 31 });
    expect(keys(model).slice(-3)).toEqual(["day:2027-05-30", "week:2027-05-31", "day:2027-05-31"]);
  });

  it("works for a Sunday start", () => {
    const model = buildPlanner(request({ range: { start: "2027-01-01", end: "2027-01-03" }, weekStart: 0 }));
    expect(keys(model)).toEqual([
      "index",
      "month:2027-01",
      "week:2026-12-27",
      "day:2027-01-01",
      "day:2027-01-02",
      "week:2027-01-03",
      "day:2027-01-03",
    ]);
  });

  it("works for a single day that starts its week", () => {
    expect(keys(buildPlanner(request({ range: { start: "2027-01-04", end: "2027-01-04" } })))).toEqual([
      "index",
      "month:2027-01",
      "week:2027-01-04",
      "day:2027-01-04",
    ]);
    expect(keys(buildPlanner(request({ range: { start: "2027-01-03", end: "2027-01-03" }, weekStart: 0 })))).toEqual([
      "index",
      "month:2027-01",
      "week:2027-01-03",
      "day:2027-01-03",
    ]);
  });
});

describe("page dates", () => {
  it("are the first day of a month, the first day of a week and the day itself", () => {
    expect(page(year2027, "month:2027-03").date).toBe("2027-03-01");
    expect(page(year2027, "week:2027-03-29").date).toBe("2027-03-29");
    expect(page(sundayYear, "week:2027-03-28").date).toBe("2027-03-28");
    expect(page(year2027, "day:2027-03-31").date).toBe("2027-03-31");
    expect(page(year2027, "index").date).toBeUndefined();
  });
});

describe("links", () => {
  const linksResolve = (model: PlannerModel): void => {
    for (const p of model.pages) {
      for (const link of p.links) {
        expect(model.byKey.has(link.to), `${p.key} -> ${link.to}`).toBe(true);
      }
    }
  };

  it("all resolve in the 2027 model and the Sunday-start model", () => {
    linksResolve(year2027);
    linksResolve(sundayYear);
    expect(() => checkLinks(year2027)).not.toThrow();
    expect(() => checkLinks(sundayYear)).not.toThrow();
  });

  it("all resolve with extra pages and a range that crosses a year", () => {
    for (const after of ["day", "week"] as const) {
      linksResolve(
        buildPlanner(
          request({ range: { start: "2026-11-15", end: "2027-02-20" }, weekStart: 0, extraPages: { kind: "grid", after, count: 2 } }),
        ),
      );
    }
  });

  it("follow the rules for each kind of page", () => {
    expect(page(year2027, "day:2027-01-04").links).toEqual([
      { to: "week:2027-01-04", label: "Week 1, 2027", short: "Week 1" },
      { to: "month:2027-01", label: "January 2027" },
      { to: "index", label: "Contents" },
    ]);
    // A day in the first week belongs to the week of 2026-12-28 but to the month of January.
    expect(linkKeys(year2027, "day:2027-01-01")).toEqual(["week:2026-12-28", "month:2027-01", "index"]);
    expect(linkKeys(year2027, "week:2027-02-01")).toEqual([
      "day:2027-02-01",
      "day:2027-02-02",
      "day:2027-02-03",
      "day:2027-02-04",
      "day:2027-02-05",
      "day:2027-02-06",
      "day:2027-02-07",
      "month:2027-02",
      "index",
    ]);
    // A week across a month end links to both months.
    expect(linkKeys(year2027, "week:2027-03-29").slice(-3)).toEqual(["month:2027-03", "month:2027-04", "index"]);
    // February 2027 has 28 days; Monday 2027-03-01 starts the next week, which does not touch it.
    const feb = linkKeys(year2027, "month:2027-02");
    expect(feb.filter((k) => k.startsWith("day:"))).toHaveLength(28);
    expect(feb.filter((k) => k.startsWith("week:"))).toEqual(["week:2027-02-01", "week:2027-02-08", "week:2027-02-15", "week:2027-02-22"]);
    expect(feb.at(-1)).toBe("index");
    // Index: every month and every week.
    const index = linkKeys(year2027, "index");
    expect(index.slice(0, 12).every((k) => k.startsWith("month:"))).toBe(true);
    expect(index.slice(12).every((k) => k.startsWith("week:"))).toBe(true);
    expect(index.filter((k) => k.startsWith("month:"))).toHaveLength(12);
    expect(index.filter((k) => k.startsWith("week:"))).toHaveLength(53);
    expect(index).toHaveLength(65);
  });

  it("checkLinks names the page and the bad key", () => {
    const small = buildPlanner(request({ range: { start: "2027-01-04", end: "2027-01-10" } }));
    const day = page(small, "day:2027-01-05");
    const broken: PlannerPage = { ...day, links: [...day.links, { to: "day:2027-01-99", label: "Oops" }] };
    const byKey = new Map(small.byKey);
    byKey.set(broken.key, broken);
    const pages = small.pages.map((p) => (p.key === broken.key ? broken : p));
    expect(() => checkLinks({ pages, byKey })).toThrowError(PlannerError);
    expect(() => checkLinks({ pages, byKey })).toThrowError('Page "day:2027-01-05" links to "day:2027-01-99"');
  });

  it("checkLinks finds a bad parent and a page that is not registered", () => {
    const small = buildPlanner(
      request({ range: { start: "2027-01-04", end: "2027-01-05" }, extraPages: { kind: "lined", after: "day", count: 1 } }),
    );
    const extra = page(small, "extra:day:2027-01-04:1");
    const noParent: PlannerPage = { ...extra, parent: "day:1999-01-01" };
    const byKey = new Map(small.byKey);
    byKey.set(extra.key, noParent);
    const pages = small.pages.map((p) => (p === extra ? noParent : p));
    expect(() => checkLinks({ pages, byKey })).toThrowError(/parent "day:1999-01-01"/);
    const missing = new Map(small.byKey);
    missing.delete("index");
    expect(() => checkLinks({ pages: small.pages, byKey: missing })).toThrowError(/Page 0 "index"/);
  });
});

describe("invalid requests", () => {
  it("rejects bad dates with a clear message", () => {
    expect(() => buildPlanner(request({ range: { start: "2027-02-30", end: "2027-03-10" } }))).toThrowError(/Invalid date "2027-02-30"/);
    expect(() => buildPlanner(request({ range: { start: "2027-01-01", end: "31-12-2027" } }))).toThrowError(/Invalid date "31-12-2027"/);
  });

  it("rejects start after end", () => {
    expect(() => buildPlanner(request({ range: { start: "2027-02-01", end: "2027-01-31" } }))).toThrowError(/is after the end/);
  });

  it("rejects a range of more than 366 days", () => {
    expect(() => buildPlanner(request({ range: { start: "2027-01-01", end: "2028-01-02" } }))).toThrowError(/367 days/);
    expect(() => buildPlanner(request({ range: { start: "2027-01-01", end: "2036-12-31" } }))).toThrowError(/366 days/);
  });

  it("builds a leap year of 366 days", () => {
    const model = buildPlanner(request({ range: { start: "2028-01-01", end: "2028-12-31" } }));
    expect(countByKind(model)).toMatchObject({ month: 12, day: 366 });
  });

  it("rejects a week start that is not 0 or 1", () => {
    expect(() => buildPlanner(request({ weekStart: 2 as 1 }))).toThrowError(/weekStart/);
  });
});

describe("items", () => {
  const range = { start: "2027-01-04", end: "2027-01-10" };

  it("go on their day page in the order of the day page: timed first, then tasks in the order given", () => {
    const model = buildPlanner(request({ range }), [
      item("2027-01-05", "B"),
      item("2027-01-04", "A1"),
      item("2027-01-05", "C"),
      item("2027-01-04", "A2", { kind: "event", time: "09:00" }),
    ]);
    expect(page(model, "day:2027-01-04").items?.map((i) => i.text)).toEqual(["A2", "A1"]);
    expect(page(model, "day:2027-01-05").items?.map((i) => i.text)).toEqual(["B", "C"]);
    expect(page(model, "day:2027-01-06").items).toEqual([]);
    expect(model.droppedItems).toBe(0);
  });

  it("outside the range are dropped and counted", () => {
    const model = buildPlanner(request({ range }), [
      item("2027-01-03", "day before"),
      item("2027-01-04", "first"),
      item("2027-01-10", "last"),
      item("2027-01-11", "day after"),
      item("2030-05-05", "far away"),
    ]);
    expect(model.droppedItems).toBe(3);
    expect(page(model, "day:2027-01-04").items).toHaveLength(1);
    expect(page(model, "day:2027-01-10").items).toHaveLength(1);
  });

  it("are not owned by week, month, index or extra pages", () => {
    const model = buildPlanner(request({ range, extraPages: { kind: "lined", after: "day", count: 1 } }), [item("2027-01-04", "A")]);
    for (const p of model.pages) {
      if (p.kind !== "day") expect(p.items).toBeUndefined();
    }
  });

  it("with a bad date are an error that names the item", () => {
    expect(() => buildPlanner(request({ range }), [item("2027-02-30", "Pay rent")])).toThrowError(
      /Item 0 \("Pay rent"\): Invalid date "2027-02-30"/,
    );
  });

  it("builds with no items", () => {
    expect(buildPlanner(request({ range })).droppedItems).toBe(0);
  });
});

describe("excerpts", () => {
  const range = { start: "2027-01-04", end: "2027-01-10" };
  const excerpts = new Map([
    ["2027-01-05", "First line\n\n- a list"],
    ["2027-01-07", "   \n"],
    ["2027-01-09", ""],
    ["2027-01-11", "after the range"],
    ["2026-12-31", "before the range"],
  ]);
  const withExtras = request({ range, extraPages: { kind: "lined", after: "day", count: 1 } });
  const model = buildPlanner(withExtras, [item("2027-01-05", "A")], excerpts);

  it("go to the day page of their date, as they are", () => {
    expect(page(model, "day:2027-01-05").excerpt).toBe("First line\n\n- a list");
  });

  it("are left out for a day with no text in its excerpt, and for a day with no excerpt", () => {
    for (const key of ["day:2027-01-04", "day:2027-01-06", "day:2027-01-07", "day:2027-01-09"]) expect("excerpt" in page(model, key), key).toBe(false);
  });

  it("are left out for a date outside the range, which has no page, and are not dropped items", () => {
    expect(model.pages.filter((p) => p.excerpt !== undefined).map((p) => p.key)).toEqual(["day:2027-01-05"]);
    expect(model.droppedItems).toBe(0);
  });

  it("belong to day pages only", () => {
    for (const p of model.pages) if (p.kind !== "day") expect("excerpt" in p, p.key).toBe(false);
  });

  it("do not change the pages, their links or the items", () => {
    const plain = buildPlanner(withExtras, [item("2027-01-05", "A")]);
    expect(keys(model)).toEqual(keys(plain));
    const strip = (p: PlannerPage): PlannerPage => {
      const { excerpt, ...rest } = p;
      void excerpt;
      return rest;
    };
    expect(model.pages.map(strip)).toEqual(plain.pages.map(strip));
    expect(plain.pages.some((p) => "excerpt" in p)).toBe(false);
  });
});
