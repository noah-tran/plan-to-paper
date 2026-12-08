// The index, month, week, day and extra templates and the navigation tabs, drawn through a recording writer for whole
// planners: where the links go, how many tabs a page has, where everything is drawn, and what is cut.
import { describe, expect, it } from "vitest";
import { drawBlock, type BlockSpec } from "../layout/blocks";
import { MAX_TABS, monthWindow, tabsFor } from "../layout/blocks/navTabs";
import { createContext } from "../layout/context";
import { TemplateError } from "../layout/errors";
import { renderPage } from "../layout/engine";
import { renderPlanner } from "../layout/planner";
import { parseTemplate, type TemplateSet } from "../layout/spec";
import { outside, RecordingWriter, settings as layoutSettings, type Op } from "../layout/test-support";
import { BLOCK_GAP, HEADER_HEIGHT } from "../layout/theme";
import type { Box } from "../layout/types";
import { toLayoutSettings, toPageInput } from "../model/adapter";
import { buildPlanner } from "../model/builder";
import { addDays, daysInMonth, weekdayOf } from "../model/dates";
import { item, linkKeys, request } from "../model/test-support";
import type { PlannerItem, PlannerModel, PlannerRequest } from "../model/types";
import { strings } from "../i18n";
import { contentBox, mirrorProfile, navigationBox, PROFILES, toolbarBox, type PageProfile } from "../profiles";
import dayStandard from "./day.standard.json";
import { loadTemplate, loadTemplateSet, TEMPLATE_IDS } from ".";

const A5 = PROFILES.a5 as PageProfile;
const EINK = PROFILES["eink-10in-3x4"] as PageProfile;
const profiles = [A5, EINK];

interface Rendered {
  readonly model: PlannerModel;
  readonly writer: RecordingWriter;
  /** The profile the pages were drawn on: mirrored for a left-handed request. */
  readonly profile: PageProfile;
}

function renderAll(req: PlannerRequest, items: readonly PlannerItem[] = [], profile: PageProfile = A5, set?: TemplateSet): Rendered {
  const model = buildPlanner(req, items);
  const writer = new RecordingWriter();
  renderPlanner(writer, model, profile, undefined, set);
  return { model, writer, profile: req.leftHanded ? mirrorProfile(profile) : profile };
}

const isIn = (op: Op, box: Box): boolean => outside([op], box).length === 0;
const targetsOf = (ops: readonly Op[]): string[] => ops.flatMap((op) => (op.kind === "linkToPage" ? [op.target] : []));

/** The calls of a page split by area: the content box, the navigation strip, and anything else (which must be empty). */
function areas(r: Rendered, key: string) {
  const ops = r.writer.opsOf(key);
  const content = contentBox(r.profile);
  const nav = navigationBox(r.profile);
  const inContent = ops.filter((op) => isIn(op, content));
  const inNav = ops.filter((op) => !isIn(op, content) && isIn(op, nav));
  const stray = ops.filter((op) => !isIn(op, content) && !isIn(op, nav));
  return { ops, content: inContent, nav: inNav, stray };
}

const sorted = (list: readonly string[]): string[] => [...list].sort();
const daysOf = (stamp: string): string[] =>
  Array.from({ length: daysInMonth(Number(stamp.slice(0, 4)), Number(stamp.slice(5, 7))) }, (_, i) => `day:${stamp}-${String(i + 1).padStart(2, "0")}`);

// ---------------------------------------------------------------------------------------------------------------------
// One full year, drawn once for the tests that read it.

const YEAR = renderAll(request({ extraPages: { kind: "lined", after: "week", count: 1 } }));
const YEAR_KEYS = YEAR.model.pages.map((p) => p.key);

describe("the template set", () => {
  it("has a template for each kind of page and a valid spec for every built-in template", () => {
    expect([...TEMPLATE_IDS].sort()).toEqual(
      ["day.standard", "extra.dotted", "extra.grid", "extra.lined", "index.standard", "month.standard", "week.columns", "week.standard"].sort(),
    );
    const set = loadTemplateSet("standard");
    expect([set.index.id, set.month.id, set.week.id, set.day.id]).toEqual(["index.standard", "month.standard", "week.standard", "day.standard"]);
    expect([set.extra.lined.id, set.extra.dotted.id, set.extra.grid.id]).toEqual(["extra.lined", "extra.dotted", "extra.grid"]);
    for (const id of TEMPLATE_IDS) expect(loadTemplate(id).id).toBe(id);
  });

  it("selects a variant by id and refuses a template of the wrong kind or an unknown set", () => {
    expect(loadTemplateSet("standard", { week: "week.columns" }).week.id).toBe("week.columns");
    expect(() => loadTemplateSet("standard", { week: "month.standard" })).toThrow(
      'Template "month.standard" is a month template and cannot be used for week pages',
    );
    expect(() => loadTemplateSet("fancy")).toThrow('Unknown template set "fancy". Built-in sets: standard');
  });

  it("draws the week columns variant when it is selected", () => {
    const req = request({ range: { start: "2027-01-04", end: "2027-01-10" } });
    const rows = renderAll(req).writer.texts();
    const columns = renderAll(req, [], A5, loadTemplateSet("standard", { week: "week.columns" })).writer.texts();
    expect(rows).toContain("Mon 4 Jan");
    expect(columns).toContain("Mon 4");
    expect(columns).not.toContain("Mon 4 Jan");
  });
});

describe("link targets per page kind", () => {
  it("links every day cell of a month page to its day page, and nothing else to a day", () => {
    for (const month of YEAR.model.pages.filter((p) => p.kind === "month")) {
      const links = targetsOf(areas(YEAR, month.key).content);
      const days = links.filter((to) => to.startsWith("day:"));
      expect(sorted(days), month.key).toEqual(daysOf(month.key.slice("month:".length)));
      expect(new Set(days).size).toBe(days.length);
    }
  });

  it("links the week numbers of a month page to the week pages of the model, and the header back to the contents", () => {
    for (const month of YEAR.model.pages.filter((p) => p.kind === "month")) {
      const links = targetsOf(areas(YEAR, month.key).content);
      const weeks = links.filter((to) => to.startsWith("week:"));
      expect(sorted(weeks), month.key).toEqual(sorted(linkKeys(YEAR.model, month.key).filter((to) => to.startsWith("week:"))));
      expect(links.filter((to) => !to.startsWith("day:") && !to.startsWith("week:"))).toEqual(["index"]);
    }
  });

  it("links the seven days of a week page to their day pages and the header to its month", () => {
    for (const week of YEAR.model.pages.filter((p) => p.kind === "week")) {
      const links = targetsOf(areas(YEAR, week.key).content);
      expect(sorted(links.filter((to) => to.startsWith("day:"))), week.key).toEqual(sorted(linkKeys(YEAR.model, week.key).filter((to) => to.startsWith("day:"))));
      expect(links.filter((to) => !to.startsWith("day:"))).toEqual([linkKeys(YEAR.model, week.key).find((to) => to.startsWith("month:"))]);
    }
  });

  it("links a day page to its week and its month, and its daily note", () => {
    for (const day of YEAR.model.pages.filter((p) => p.kind === "day")) {
      const { content } = areas(YEAR, day.key);
      const links = content.flatMap((op) => (op.kind === "linkToPage" ? [op.target] : []));
      expect(sorted(links), day.key).toEqual(sorted(linkKeys(YEAR.model, day.key).filter((to) => to !== "index")));
      expect(links.some((to) => to.startsWith("week:"))).toBe(true);
      expect(links.some((to) => to.startsWith("month:"))).toBe(true);
      expect(content.filter((op) => op.kind === "linkToUri")).toHaveLength(1);
    }
  });

  it("links the contents page to every month and every week of the planner", () => {
    const links = targetsOf(areas(YEAR, "index").content);
    const wanted = linkKeys(YEAR.model, "index");
    expect(wanted.filter((to) => to.startsWith("month:"))).toHaveLength(12);
    expect(wanted.filter((to) => to.startsWith("week:"))).toHaveLength(53);
    expect(sorted(links)).toEqual(sorted(wanted));
  });

  it("links an extra page to its parent, whether it follows a day or a week", () => {
    const afterWeek = YEAR.model.pages.filter((p) => p.kind === "extra");
    expect(afterWeek).toHaveLength(53);
    for (const extra of afterWeek) expect(targetsOf(areas(YEAR, extra.key).content), extra.key).toEqual([extra.parent]);

    const afterDay = renderAll(request({ range: { start: "2027-01-04", end: "2027-01-06" }, extraPages: { kind: "grid", after: "day", count: 2 } }));
    const extras = afterDay.model.pages.filter((p) => p.kind === "extra");
    expect(extras.map((p) => p.parent)).toEqual(["day:2027-01-04", "day:2027-01-04", "day:2027-01-05", "day:2027-01-05", "day:2027-01-06", "day:2027-01-06"]);
    for (const extra of extras) expect(targetsOf(areas(afterDay, extra.key).content)).toEqual([extra.parent]);
  });

  it("only ever links to pages of the planner", () => {
    for (const key of YEAR_KEYS) {
      for (const to of targetsOf(YEAR.writer.opsOf(key))) expect(YEAR.model.byKey.has(to), `${key} -> ${to}`).toBe(true);
    }
  });
});

describe("days outside the range have no links", () => {
  const req = request({ range: { start: "2027-01-15", end: "2027-03-10" } });
  const r = renderAll(req);
  const weekVariants = [
    ["week.standard", r],
    ["week.columns", renderAll(req, [], A5, loadTemplateSet("standard", { week: "week.columns" }))],
  ] as const;

  it("links only the days of the range in a month page, and draws the others muted", () => {
    const jan = areas(r, "month:2027-01");
    expect(sorted(targetsOf(jan.content).filter((to) => to.startsWith("day:")))).toEqual(daysOf("2027-01").slice(14));
    // The first row also holds December days and the days before the 15th: drawn, but not linked.
    expect(jan.content.filter((op) => op.kind === "rect" && op.filled).length).toBeGreaterThan(14);
    // The weeks before the range have no page, so their numbers are not linked either.
    expect(targetsOf(jan.content).filter((to) => to.startsWith("week:"))).toEqual(["week:2027-01-11", "week:2027-01-18", "week:2027-01-25"]);
    const mar = areas(r, "month:2027-03");
    expect(sorted(targetsOf(mar.content).filter((to) => to.startsWith("day:")))).toEqual(daysOf("2027-03").slice(0, 10));
  });

  it("links neighbouring months' days in no month page", () => {
    const feb = targetsOf(areas(r, "month:2027-02").content).filter((to) => to.startsWith("day:"));
    expect(sorted(feb)).toEqual(daysOf("2027-02"));
  });

  it.each(weekVariants)("links only the days of the range in a week page (%s)", (_name, rendered) => {
    // The week that holds the 15th has only its last three days in the range.
    const week = areas(rendered, "week:2027-01-11");
    expect(targetsOf(week.content).filter((to) => to.startsWith("day:"))).toEqual(["day:2027-01-15", "day:2027-01-16", "day:2027-01-17"]);
    const first = renderAll(request({ range: { start: "2027-01-06", end: "2027-01-20" } }), [], A5, loadTemplateSet("standard", { week: _name === "week.columns" ? "week.columns" : "week.standard" }));
    const partial = areas(first, "week:2027-01-04");
    expect(sorted(targetsOf(partial.content).filter((to) => to.startsWith("day:")))).toEqual([
      "day:2027-01-06",
      "day:2027-01-07",
      "day:2027-01-08",
      "day:2027-01-09",
      "day:2027-01-10",
    ]);
    // The two days before the range are still drawn, muted.
    expect(partial.content.filter((op) => op.kind === "rect" && op.filled)).toHaveLength(2);
  });

  it("tabs only the days of the range", () => {
    const first = renderAll(request({ range: { start: "2027-01-06", end: "2027-01-20" } }));
    const tabs = targetsOf(areas(first, "day:2027-01-06").nav).filter((to) => to.startsWith("day:"));
    expect(tabs).toEqual(["day:2027-01-06", "day:2027-01-07", "day:2027-01-08", "day:2027-01-09", "day:2027-01-10"]);
  });
});

describe("navigation tabs", () => {
  const tabTargets = (r: Rendered, key: string): string[] => targetsOf(areas(r, key).nav);

  it("are scoped: contents, months, the current week and its days, and nothing else", () => {
    expect(tabTargets(YEAR, "index")).toEqual(["index", ...YEAR.model.pages.filter((p) => p.kind === "month").map((p) => p.key)]);
    expect(tabTargets(YEAR, "month:2027-06")).toHaveLength(13);
    const day = tabTargets(YEAR, "day:2027-06-09");
    expect(day.slice(0, 13)).toEqual(["index", ...YEAR.model.pages.filter((p) => p.kind === "month").map((p) => p.key)]);
    expect(day.slice(13)).toEqual(["week:2027-06-07", ...Array.from({ length: 7 }, (_, i) => `day:${addDays("2027-06-07", i)}`)]);
    expect(tabTargets(YEAR, "week:2027-06-07")).toEqual(day);
  });

  it("belong to the parent's week on an extra page", () => {
    const after = renderAll(request({ range: { start: "2027-01-04", end: "2027-02-14" }, extraPages: { kind: "dotted", after: "day", count: 1 } }));
    const extra = after.model.byKey.get("extra:day:2027-02-03:1");
    expect(extra?.parent).toBe("day:2027-02-03");
    expect(tabTargets(after, "extra:day:2027-02-03:1")).toEqual(tabTargets(after, "day:2027-02-03"));
  });

  it("have at most 1 + 12 + 1 + 7 per page, on every page of the full 2027 planner (Monday and Sunday weeks)", () => {
    expect(MAX_TABS).toBe(21);
    for (const weekStart of [1, 0] as const) {
      const r = weekStart === 1 ? YEAR : renderAll(request({ weekStart, extraPages: { kind: "lined", after: "day", count: 1 } }));
      for (const page of r.model.pages) {
        const tabs = tabTargets(r, page.key);
        expect(tabs.length, page.key).toBeLessThanOrEqual(21);
        for (const to of tabs) expect(r.model.byKey.has(to), `${page.key} tab ${to}`).toBe(true);
      }
    }
  });

  it("have at most 21 per page in a 366-day range that starts in the middle of a month, with 13 months", () => {
    const r = renderAll(request({ range: { start: "2027-01-15", end: "2028-01-15" }, extraPages: { kind: "lined", after: "week", count: 1 } }));
    expect(r.model.pages.filter((p) => p.kind === "month")).toHaveLength(13);
    let most = 0;
    for (const page of r.model.pages) {
      const tabs = tabTargets(r, page.key);
      most = Math.max(most, tabs.length);
      expect(tabs.length, page.key).toBeLessThanOrEqual(21);
      expect(tabs.filter((to) => to.startsWith("month:")).length, page.key).toBeLessThanOrEqual(12);
    }
    expect(most).toBe(21);
  });

  it("show the 12 months nearest the page's month when the planner has 13", () => {
    const r = renderAll(request({ range: { start: "2027-01-15", end: "2028-01-15" } }));
    const months = r.model.pages.filter((p) => p.kind === "month").map((p) => p.key);
    expect(months[0]).toBe("month:2027-01");
    expect(months[12]).toBe("month:2028-01");
    const shown = (key: string): string[] => tabTargets(r, key).filter((to) => to.startsWith("month:"));
    // The contents page has no month: it shows the first twelve.
    expect(shown("index")).toEqual(months.slice(0, 12));
    // Months in the first half keep the first twelve, the others the last twelve.
    for (const [key, from] of [["month:2027-01", 0], ["month:2027-06", 0], ["month:2027-07", 0], ["month:2027-08", 1], ["month:2027-12", 1], ["month:2028-01", 1]] as const) {
      expect(shown(key), key).toEqual(months.slice(from, from + 12));
    }
    // A day or week page uses the month it belongs to, and always shows it.
    expect(shown("day:2028-01-10")).toEqual(months.slice(1));
    expect(shown("week:2027-01-18")).toEqual(months.slice(0, 12));
    for (const page of r.model.pages) {
      const own = page.links.find((l) => l.to.startsWith("month:"))?.to ?? (page.kind === "month" ? page.key : undefined);
      if (own !== undefined) expect(shown(page.key), page.key).toContain(own);
    }
  });

  it("windows any number of months around the current one", () => {
    const months = Array.from({ length: 15 }, (_, i) => i);
    expect(monthWindow(months.slice(0, 12), 3)).toHaveLength(12);
    expect(monthWindow(months, undefined)).toEqual(months.slice(0, 12));
    expect(monthWindow(months, 0)).toEqual(months.slice(0, 12));
    expect(monthWindow(months, 7)).toEqual(months.slice(1, 13));
    expect(monthWindow(months, 14)).toEqual(months.slice(3));
    expect(monthWindow(months, -1)).toEqual(months.slice(0, 12));
  });

  it("highlight the tab of the current page, and only that one", () => {
    const filled = (r: Rendered, key: string): Op[] => areas(r, key).nav.filter((op) => op.kind === "rect" && op.filled);
    const targetAt = (r: Rendered, key: string, at: Op): string | undefined => {
      const link = areas(r, key).nav.find((op) => op.kind === "linkToPage" && op.x === (at as { x: number }).x && op.y === (at as { y: number }).y);
      return link?.kind === "linkToPage" ? link.target : undefined;
    };
    for (const key of ["index", "month:2027-06", "week:2027-06-07", "day:2027-06-09"]) {
      const marked = filled(YEAR, key);
      expect(marked, key).toHaveLength(1);
      expect(targetAt(YEAR, key, marked[0] as Op), key).toBe(key);
    }
    // An extra page highlights its parent.
    const extra = filled(YEAR, "extra:week:2027-06-07:1");
    expect(extra).toHaveLength(1);
    expect(targetAt(YEAR, "extra:week:2027-06-07:1", extra[0] as Op)).toBe("week:2027-06-07");
  });

  it("tabsFor keeps a day in the slot of its weekday, so a week cut by the range leaves slots empty", () => {
    const model = buildPlanner(request({ range: { start: "2027-01-06", end: "2027-01-20" } }));
    const tabs = tabsFor(toPageInput(model, model.byKey.get("day:2027-01-06") as never), strings("en"));
    const days = tabs.filter((t) => t.to.startsWith("day:"));
    expect(days.map((t) => t.slot)).toEqual([16, 17, 18, 19, 20]); // Wednesday to Sunday of a Monday week
    expect(days[0]?.lines).toEqual(["Wed", "6"]);
    expect(tabs.find((t) => t.to === "index")?.lines).toEqual(["Index"]);
    expect(tabs.find((t) => t.to.startsWith("week:"))?.lines).toEqual(["W1"]);
  });
});

describe("left-handed profile", () => {
  it("swaps the navigation strip and the toolbar reservation and changes nothing else", () => {
    const eink = mirrorProfile(EINK);
    expect(eink.toolbar).toEqual({ side: "right", width: 30 });
    expect(eink.navigation).toEqual({ side: "left", width: 26 });
    expect(mirrorProfile(A5).toolbar).toBeNull();
    expect(mirrorProfile(A5).navigation).toEqual({ side: "left", width: 24 });
    for (const profile of profiles) {
      const m = mirrorProfile(profile);
      expect(mirrorProfile(m)).toEqual(profile);
      expect([m.width, m.height, m.margin]).toEqual([profile.width, profile.height, profile.margin]);
      const [a, b] = [contentBox(profile), contentBox(m)];
      expect([a.width, a.height, a.y]).toEqual([b.width, b.height, b.y]);
      // Tabs on the left, left of the content; the other way round on the right-handed profile.
      expect(navigationBox(m).x + navigationBox(m).width).toBeLessThanOrEqual(b.x + 1e-9);
      expect(navigationBox(profile).x).toBeGreaterThanOrEqual(a.x + a.width - 1e-9);
    }
    expect(toolbarBox(A5)).toBeNull();
    expect(toolbarBox(EINK)).toEqual({ x: 0, y: 0, width: 44, height: EINK.height });
    expect(toolbarBox(mirrorProfile(EINK))).toEqual({ x: EINK.width - 44, y: 0, width: 44, height: EINK.height });
  });

  it("keeps a toolbar at the top and moves only the tabs", () => {
    const top = { ...EINK, toolbar: { side: "top" as const, width: 30 } };
    expect(mirrorProfile(top).toolbar).toEqual({ side: "top", width: 30 });
    expect(mirrorProfile(top).navigation.side).toBe("left");
    expect(toolbarBox(top)).toEqual({ x: 0, y: 0, width: EINK.width, height: 44 });
  });
});

/** A day with enough long items to fill any cell, row or checklist. */
const busy = (date: string): PlannerItem[] => [
  ...Array.from({ length: 12 }, (_, i) => item(date, `Task ${i} ${"with a very long description ".repeat(4)}`, { priority: i % 4 === 0 ? 2 : 0 })),
  item(date, "Standup", { kind: "event", time: "09:00", end: "09:15" }),
  item(date, "Birthday of someone with a very long name indeed", { kind: "date" }),
];

describe.each(
  profiles.flatMap((profile) =>
    ([false, true] as const).flatMap((leftHanded) => ([1, 0] as const).map((weekStart) => ({ profile, leftHanded, weekStart }))),
  ),
)("every page on $profile.id, leftHanded $leftHanded, weekStart $weekStart", ({ profile, leftHanded, weekStart }) => {
  const kinds = ["lined", "dotted", "grid"] as const;
  const req = request({
    range: { start: "2027-01-01", end: "2027-03-31" },
    leftHanded,
    weekStart,
    extraPages: { kind: kinds[(leftHanded ? 1 : 0) + weekStart] ?? "lined", after: "day", count: 1 },
  });
  const days = Array.from({ length: 90 }, (_, i) => addDays("2027-01-01", i));
  const r = renderAll(req, days.flatMap(busy), profile);
  const page = { x: 0, y: 0, width: profile.width, height: profile.height };
  const toolbar = toolbarBox(r.profile);

  it("draws nothing outside the page, in the toolbar reservation or in the margins", () => {
    expect(r.model.pages.map((p) => p.kind).filter((k, i, all) => all.indexOf(k) === i).sort()).toEqual(["day", "extra", "index", "month", "week"]);
    for (const p of r.model.pages) {
      const { ops, stray } = areas(r, p.key);
      expect(outside(ops, page), p.key).toEqual([]);
      expect(stray, p.key).toEqual([]);
      if (toolbar) {
        for (const op of ops) {
          const x = op.kind === "text" ? { x: op.x, width: op.width } : op.kind === "line" ? { x: Math.min(op.x1, op.x2), width: Math.abs(op.x2 - op.x1) } : { x: op.x, width: "width" in op ? op.width : 0 };
          const overlaps = x.x < toolbar.x + toolbar.width - 1e-6 && x.x + x.width > toolbar.x + 1e-6;
          expect(overlaps, `${p.key} ${JSON.stringify(op)}`).toBe(false);
        }
      }
    }
  });

  it("draws the tabs only in the navigation strip, on the side the profile says, and the content only in the content box", () => {
    const content = contentBox(r.profile);
    const nav = navigationBox(r.profile);
    expect(nav.x < content.x).toBe(leftHanded);
    for (const p of r.model.pages) {
      const { content: inContent, nav: inNav } = areas(r, p.key);
      const tabs = inNav.filter((op) => op.kind === "linkToPage");
      expect(tabs.length, p.key).toBeGreaterThan(0);
      expect(tabs.every((op) => isIn(op, nav))).toBe(true);
      // Nothing of the content is in the strip, and no link of the content box is a tab.
      expect(inContent.every((op) => isIn(op, content))).toBe(true);
      expect(inNav.every((op) => !isIn(op, content))).toBe(true);
    }
  });

  it("keeps the text of the content left to right, starting at the content box", () => {
    const { content } = areas(r, "month:2027-01");
    const content0 = contentBox(r.profile);
    const title = content.find((op) => op.kind === "text" && op.text === "January 2027");
    expect(title && "x" in title ? title.x : undefined).toBe(content0.x);
  });

  it("numbers the columns of a month grid from the first day of the week", () => {
    const heads = r.writer.opsOf("month:2027-01").flatMap((op) => (op.kind === "text" ? [op.text] : []));
    const names = heads.filter((t) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].includes(t));
    expect(names).toEqual(weekStart === 1 ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  });
});

describe("what does not fit is cut and counted", () => {
  const longItems = (date: string, n: number): PlannerItem[] =>
    Array.from({ length: n }, (_, i) => item(date, `Errand ${i + 1} ${"that goes on and on ".repeat(8)}`));
  const req = request({ range: { start: "2027-01-01", end: "2027-01-31" } });

  it.each([
    ["week rows", "week.standard"],
    ["week columns", "week.columns"],
  ])("cuts the long items of a day in the %s and ends with +N more", (_name, template) => {
    const r = renderAll(req, longItems("2027-01-05", 80), A5, loadTemplateSet("standard", { week: template }));
    const texts = areas(r, "week:2027-01-04").content.flatMap((op) => (op.kind === "text" ? [op.text] : []));
    const shown = texts.filter((t) => t.startsWith("Errand"));
    const more = texts.filter((t) => /^\+\d+ more$/.test(t));
    expect(more).toHaveLength(1);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length + Number(/\d+/.exec(more[0] ?? "")?.[0])).toBe(80);
    expect(shown.every((t) => t.endsWith("…"))).toBe(true);
    // The day's items are not drawn on its neighbour.
    expect(texts.filter((t) => t.startsWith("Errand"))).toHaveLength(shown.length);
  });

  it("shows every item and no +N more when they fit a week row", () => {
    const r = renderAll(req, [item("2027-01-05", "Dentist"), item("2027-01-05", "Call back", { time: "10:00", done: true })]);
    const texts = r.writer.opsOf("week:2027-01-04").flatMap((op) => (op.kind === "text" ? [op.text] : []));
    expect(texts).toEqual(expect.arrayContaining(["Dentist", "10:00 Call back"]));
    expect(texts.some((t) => t.includes("more"))).toBe(false);
  });

  it("shows 3 titles and +9 more in a month cell that has 12 items and room for 4 lines", () => {
    const items = Array.from({ length: 12 }, (_, i) => item("2027-01-05", `Item ${i + 1}`));
    const r = renderAll(req, items);
    const texts = r.writer.opsOf("month:2027-01").flatMap((op) => (op.kind === "text" ? [op.text] : []));
    expect(texts.filter((t) => t.startsWith("Item"))).toEqual(["Item 1", "Item 2", "Item 3"]);
    expect(texts).toContain("+9 more");
  });

  it("cuts a long title in a month cell with an ellipsis, and draws no items when itemsPerCell is 0", () => {
    const r = renderAll(req, [item("2027-01-05", "A title that is much too long for a cell")]);
    const texts = r.writer.opsOf("month:2027-01").flatMap((op) => (op.kind === "text" ? [op.text] : []));
    expect(texts.find((t) => t.startsWith("A title"))?.endsWith("…")).toBe(true);

    const bare = { ...loadTemplate("month.standard"), columns: [{ width: 1, blocks: [{ type: "monthGrid" as const, weekNumbers: false, itemsPerCell: 0 }] }] };
    const model = buildPlanner(req, [item("2027-01-05", "Hidden")]);
    const writer = new RecordingWriter();
    renderPage(writer, bare, A5, toPageInput(model, model.byKey.get("month:2027-01") as never), layoutSettings());
    expect(writer.texts()).not.toContain("Hidden");
  });
});

describe("the contents page fits one page", () => {
  it("lists 13 months and up to 54 weeks of any 366-day range on both profiles and both week starts", () => {
    let maxMonths = 0;
    let maxWeeks = 0;
    for (const weekStart of [1, 0] as const) {
      // Every fourth start reaches every weekday and every position in a month.
      for (let day = 0; day < 365; day += 4) {
        const start = addDays("2027-01-01", day);
        const model = buildPlanner(request({ range: { start, end: addDays(start, 365) }, weekStart }));
        const months = linkKeys(model, "index").filter((to) => to.startsWith("month:"));
        const weeks = linkKeys(model, "index").filter((to) => to.startsWith("week:"));
        maxMonths = Math.max(maxMonths, months.length);
        maxWeeks = Math.max(maxWeeks, weeks.length);
        for (const profile of profiles) {
          const writer = new RecordingWriter();
          renderPage(writer, loadTemplate("index.standard"), profile, toPageInput(model, model.byKey.get("index") as never), toLayoutSettings(model.request));
          const ops = writer.opsOf("index");
          const content = contentBox(profile);
          const links = ops.filter((op) => op.kind === "linkToPage" && isIn(op, content)).map((op) => (op.kind === "linkToPage" ? op.target : ""));
          expect(sorted(links), `${start} ${profile.id}`).toEqual(sorted([...months, ...weeks]));
          expect(ops.filter((op) => !isIn(op, content) && !isIn(op, navigationBox(profile)))).toEqual([]);
        }
      }
    }
    expect(maxMonths).toBe(13);
    expect(maxWeeks).toBe(54);
  }, 60_000);

  it("throws, naming the template and the field, when the list does not fit", () => {
    const model = buildPlanner(request());
    const ctx = createContext(new RecordingWriter(), "index.small", toPageInput(model, model.byKey.get("index") as never), layoutSettings());
    const block: BlockSpec = { type: "contents", columns: 2 };
    expect(() => drawBlock(block, ctx, { x: 0, y: 0, width: 300, height: 100 }, "columns[0].blocks[0]")).toThrow(
      /^Template "index\.small": columns\[0\]\.blocks\[0\] needs \d+\.\d pt of height for 12 months and 53 weeks in 2 columns but only 100\.0 pt fit$/,
    );
  });
});

describe("outline", () => {
  it("has Contents, each month and under each month its weeks", () => {
    const { writer } = YEAR;
    const [first, ...rest] = writer.outlines;
    expect(first).toEqual({ title: "Contents", key: "index", level: 0 });
    expect(rest.filter((e) => e.level === 0)).toHaveLength(12);
    expect(rest.filter((e) => e.level === 1)).toHaveLength(53);
    expect(rest[0]).toEqual({ title: "January 2027", key: "month:2027-01", level: 0 });
    expect(rest[1]).toEqual({ title: "Week 53, 2026", key: "week:2026-12-28", level: 1 });
    // A level 1 entry always follows a level 0 entry or another level 1 entry.
    expect(rest[rest.length - 1]).toEqual({ title: "Week 52, 2027", key: "week:2027-12-27", level: 1 });
  });

  it("puts a week that crosses two months under the month of its first day in the range", () => {
    const r = renderAll(request({ range: { start: "2026-12-01", end: "2027-01-31" } }));
    const keys = r.writer.outlines.map((e) => `${e.level}:${e.key}`);
    const dec = keys.indexOf("0:month:2026-12");
    const jan = keys.indexOf("0:month:2027-01");
    expect(keys.indexOf("1:week:2026-12-28")).toBeGreaterThan(dec);
    expect(keys.indexOf("1:week:2026-12-28")).toBeLessThan(jan);
    expect(keys.filter((k) => k === "1:week:2026-12-28")).toHaveLength(1);
    // The week that starts on Monday 2027-01-04 is the first of January.
    expect(keys.indexOf("1:week:2027-01-04")).toBeGreaterThan(jan);
  });

  it("puts a week whose first days are before the range under the month of its first day in range", () => {
    const r = renderAll(request({ range: { start: "2027-01-01", end: "2027-01-31" } }));
    const keys = r.writer.outlines.map((e) => `${e.level}:${e.key}`);
    expect(keys.slice(0, 3)).toEqual(["0:index", "0:month:2027-01", "1:week:2026-12-28"]);
  });
});

describe("rendering errors name the template", () => {
  it("refuses a page of a kind the template does not draw", () => {
    const model = buildPlanner(request({ range: { start: "2027-01-04", end: "2027-01-10" } }));
    const day = toPageInput(model, model.byKey.get("day:2027-01-05") as never);
    expect(() => renderPage(new RecordingWriter(), loadTemplate("month.standard"), A5, day, layoutSettings())).toThrow(
      'Template "month.standard": kind is "month" but page "day:2027-01-05" is a day page',
    );
  });

  it("refuses a block that needs the planner on a page that was drawn alone", () => {
    const ctx = createContext(new RecordingWriter(), "month.alone", { key: "day:2027-01-05", date: "2027-01-05", items: [], links: {} as never }, layoutSettings());
    const block: BlockSpec = { type: "monthGrid", weekNumbers: true, itemsPerCell: 2 };
    expect(() => drawBlock(block, ctx, { x: 0, y: 0, width: 300, height: 300 }, "columns[0].blocks[0]")).toThrow(
      'Template "month.alone": columns[0].blocks[0] needs the whole planner, but page "day:2027-01-05" was drawn without it',
    );
  });
});

describe("blocks stay in their box", () => {
  const model = buildPlanner(
    request({ range: { start: "2027-01-01", end: "2027-03-31" } }),
    Array.from({ length: 90 }, (_, i) => addDays("2027-01-01", i)).flatMap((d) => busy(d)),
  );
  const draw = (key: string, block: BlockSpec, box: Box): Op[] => {
    const writer = new RecordingWriter();
    const ctx = createContext(writer, "test", toPageInput(model, model.byKey.get(key) as never), layoutSettings());
    drawBlock(block, ctx, box, "block");
    return writer.ops;
  };
  const boxes: Box[] = [
    { x: 40, y: 50, width: 352, height: 519 },
    { x: 7.5, y: 11.25, width: 250, height: 130 },
    { x: 0, y: 0, width: 230, height: 60 },
    { x: 10, y: 10, width: 400, height: 20 },
  ];

  it.each([
    ["month:2027-01", { type: "monthGrid", weekNumbers: true, itemsPerCell: 4 } as const],
    ["month:2027-02", { type: "monthGrid", weekNumbers: false, itemsPerCell: 9 } as const],
    ["week:2027-01-04", { type: "weekRows", direction: "rows" } as const],
    ["week:2027-01-04", { type: "weekRows", direction: "columns" } as const],
    ["extra:none", { type: "lines", title: "Notes", fill: true, height: undefined, spacing: 20 } as const],
    ["extra:none", { type: "squareGrid", title: "Notes", fill: true, height: undefined, spacing: 14 } as const],
    ["extra:none", { type: "lines", title: undefined, fill: false, height: 90, spacing: 8 } as const],
  ])("%s %j", (key, block) => {
    const real = key === "extra:none" ? "month:2027-01" : key;
    for (const box of boxes) expect(outside(draw(real, block, box), box), JSON.stringify(box)).toEqual([]);
  });
});

describe("validation of the new blocks and kinds", () => {
  const spec = (blocks: object[], extra: Record<string, unknown> = {}, kind = "month", crumbs: string[] = []) => ({
    schemaVersion: 1,
    id: `${kind}.test`,
    kind,
    header: { type: "header", title: "{title}", crumbs },
    columns: [{ width: 1, blocks }],
    ...extra,
  });
  const message = (raw: unknown): string => {
    try {
      parseTemplate(raw);
    } catch (error) {
      expect(error).toBeInstanceOf(TemplateError);
      return (error as Error).message;
    }
    throw new Error("expected parseTemplate to throw");
  };
  const at = (kind: string, block: object) => message(spec([block], {}, kind));

  it("accepts the new blocks", () => {
    expect(() => parseTemplate(spec([{ type: "monthGrid" }]))).not.toThrow();
    expect(() => parseTemplate(spec([{ type: "weekRows", direction: "columns" }], {}, "week"))).not.toThrow();
    expect(() => parseTemplate(spec([{ type: "contents", columns: 3 }], {}, "index"))).not.toThrow();
    expect(() => parseTemplate(spec([{ type: "lines", fill: true }], {}, "extra"))).not.toThrow();
    expect(() => parseTemplate(spec([{ type: "squareGrid", height: 100, spacing: 10 }], {}, "extra"))).not.toThrow();
  });

  it("monthGrid", () => {
    expect(at("month", { type: "monthGrid", weekNumbers: "yes" })).toBe('Template "month.test": columns[0].blocks[0].weekNumbers must be true or false');
    expect(at("month", { type: "monthGrid", itemsPerCell: -1 })).toBe('Template "month.test": columns[0].blocks[0].itemsPerCell must be an integer of at least 0');
    expect(at("month", { type: "monthGrid", itemsPerCell: 1.5 })).toContain("columns[0].blocks[0].itemsPerCell");
    expect(at("month", { type: "monthGrid", rows: 6 })).toBe('Template "month.test": columns[0].blocks[0].rows is not a known field');
  });

  it("weekRows", () => {
    expect(at("week", { type: "weekRows", direction: "diagonal" })).toBe(
      'Template "week.test": columns[0].blocks[0].direction must be one of rows, columns (got "diagonal")',
    );
    expect(at("week", { type: "weekRows", days: 5 })).toBe('Template "week.test": columns[0].blocks[0].days is not a known field');
  });

  it("contents", () => {
    expect(at("index", { type: "contents", columns: 0 })).toBe('Template "index.test": columns[0].blocks[0].columns must be a positive integer');
    expect(at("index", { type: "contents", columns: 2, weeks: false })).toContain("columns[0].blocks[0].weeks is not a known field");
  });

  it("lines and squareGrid", () => {
    for (const type of ["lines", "squareGrid"]) {
      expect(at("extra", { type, fill: true, height: 50 })).toBe(
        `Template "extra.test": columns[0].blocks[0].height cannot be used together with fill: use either fill or height`,
      );
      expect(at("extra", { type })).toBe('Template "extra.test": columns[0].blocks[0].height must be a number of at least 1');
      expect(at("extra", { type, fill: true, spacing: 2 })).toContain("columns[0].blocks[0].spacing must be a number of at least");
      expect(at("extra", { type, fill: "yes" })).toBe('Template "extra.test": columns[0].blocks[0].fill must be true or false');
      expect(at("extra", { type, fill: true, title: "{nope}" })).toBe('Template "extra.test": columns[0].blocks[0].title uses the unknown placeholder {nope}');
      expect(at("extra", { type, fill: true, step: 5 })).toBe('Template "extra.test": columns[0].blocks[0].step is not a known field');
    }
    expect(at("extra", { type: "lines", fill: true, spacing: 7 })).toContain("at least 8");
    expect(at("extra", { type: "squareGrid", fill: true, spacing: 5 })).toContain("at least 6");
  });

  it("textExcerpt: maxLines is a whole number from 1 to 20, 8 when left out", () => {
    const parsed = (block: object): unknown => parseTemplate(spec([block], {}, "day")).columns[0]?.blocks[0];
    expect(parsed({ type: "textExcerpt", fill: true })).toMatchObject({ type: "textExcerpt", maxLines: 8, spacing: 14 });
    for (const maxLines of [1, 8, 20]) expect(parsed({ type: "textExcerpt", fill: true, maxLines })).toMatchObject({ maxLines });
    const head = 'Template "day.test": columns[0].blocks[0].maxLines must be an integer from 1 to 20 (got ';
    expect(at("day", { type: "textExcerpt", fill: true, maxLines: 0 })).toBe(`${head}0)`);
    expect(at("day", { type: "textExcerpt", fill: true, maxLines: 21 })).toBe(`${head}21)`);
    expect(at("day", { type: "textExcerpt", fill: true, maxLines: 2.5 })).toBe(`${head}2.5)`);
    expect(at("day", { type: "textExcerpt", fill: true, maxLines: "8" })).toBe(`${head}"8")`);
    expect(at("day", { type: "textExcerpt", fill: true, step: 5 })).toBe('Template "day.test": columns[0].blocks[0].step is not a known field');
    expect(at("day", { type: "textExcerpt", fill: true, height: 50 })).toContain("cannot be used together with fill");
  });

  it("textExcerpt is for day templates: any other kind refuses it", () => {
    for (const kind of ["month", "week", "index", "extra"]) {
      expect(at(kind, { type: "textExcerpt", fill: true })).toBe(
        `Template "${kind}.test": columns[0].blocks[0].type "textExcerpt" is for day templates, but the kind of this template is "${kind}"`,
      );
    }
    expect(message(spec([{ type: "lines", fill: true }], { footer: { type: "textExcerpt", height: 40 } }, "extra"))).toBe(
      'Template "extra.test": footer.type "textExcerpt" is for day templates, but the kind of this template is "extra"',
    );
  });

  it("navTabs cannot be listed: the engine draws them", () => {
    expect(at("month", { type: "navTabs" })).toBe(
      'Template "month.test": columns[0].blocks[0].type navTabs cannot be listed in a template: the engine draws the navigation tabs on every page, in the strip the profile reserves',
    );
  });

  it("refuses a block on a kind of page whose data it needs", () => {
    expect(at("week", { type: "monthGrid" })).toBe('Template "week.test": columns[0].blocks[0].type "monthGrid" is for month templates, but the kind of this template is "week"');
    expect(at("month", { type: "weekRows" })).toContain('"weekRows" is for week templates');
    expect(at("month", { type: "contents" })).toContain('"contents" is for index templates');
    expect(at("extra", { type: "schedule", startHour: 7, endHour: 9 })).toContain('"schedule" is for day templates');
    expect(message(spec([{ type: "lines", fill: true }], { footer: { type: "dailyNoteLink" } }, "extra"))).toBe(
      'Template "extra.test": footer.type "dailyNoteLink" is for day templates, but the kind of this template is "extra"',
    );
  });

  it("allows only the header links that a kind of page has", () => {
    const withCrumbs = (kind: string, crumbs: string[]) => message(spec([{ type: "lines", fill: true }], {}, kind, crumbs));
    expect(withCrumbs("extra", ["week"])).toBe('Template "extra.test": header.crumbs[0] must be one of parent, index on extra pages (got "week")');
    expect(withCrumbs("index", ["index"])).toContain("must be one of (none) on index pages");
    expect(withCrumbs("month", ["week"])).toContain("must be one of index on month pages");
    expect(() => parseTemplate(spec([{ type: "monthGrid" }], {}, "month", ["index"]))).not.toThrow();
    expect(message(spec([{ type: "monthGrid" }], {}, "year"))).toBe(
      'Template "year.test": kind must be one of index, month, week, day, extra (got "year")',
    );
  });

  it("refuses a header crumb that the page does not have at draw time", () => {
    const model = buildPlanner(request({ range: { start: "2027-01-04", end: "2027-01-10" } }));
    const raw = spec([{ type: "weekRows" }], {}, "week", ["month"]);
    const input = toPageInput(model, model.byKey.get("week:2027-01-04") as never);
    const noMonth = { ...input, links: {} };
    expect(() => renderPage(new RecordingWriter(), parseTemplate(raw), A5, noMonth, layoutSettings())).toThrow(
      'Template "week.test": header.crumbs[0] names the link "month", which a week page does not have',
    );
  });
});


type LinkOp = Extract<Op, { kind: "linkToPage" }>;
type LineOp = Extract<Op, { kind: "line" }>;
const linkOps = (ops: readonly Op[], prefix: string): LinkOp[] =>
  ops.filter((op): op is LinkOp => op.kind === "linkToPage" && op.target.startsWith(prefix));

describe("month grid cells follow the week start", () => {
  it.each([1, 0] as const)("puts each day of May 2027 in the column of its weekday and the row of its week (weekStart %i)", (weekStart) => {
    const r = renderAll(request({ weekStart }));
    const cb = contentBox(r.profile);
    const { content } = areas(r, "month:2027-05");
    const days = linkOps(content, "day:");
    expect(days).toHaveLength(31);
    const xs = [...new Set(days.map((op) => op.x))].sort((a, b) => a - b);
    const ys = [...new Set(days.map((op) => op.y))].sort((a, b) => a - b);
    expect(xs).toHaveLength(7);
    expect(ys).toHaveLength(6); // 1 May 2027 is a Saturday: six rows with either week start
    const offset = (weekdayOf("2027-05-01") - weekStart + 7) % 7;
    for (const op of days) {
      const date = op.target.slice("day:".length);
      expect(xs.indexOf(op.x), `${date} column`).toBe((weekdayOf(date) - weekStart + 7) % 7);
      expect(ys.indexOf(op.y), `${date} row`).toBe(Math.floor((Number(date.slice(8)) - 1 + offset) / 7));
    }
    // The numbers in the gutter are ISO week numbers (a Sunday week shows the number of its Monday), and each
    // links to the week of its row, which starts on the week start before the 1st.
    const gutter = content
      .filter((op): op is Extract<Op, { kind: "text" }> => op.kind === "text" && /^\d+$/.test(op.text) && op.x < cb.x + 18)
      .sort((a, b) => a.y - b.y);
    expect(gutter.map((op) => op.text)).toEqual(["17", "18", "19", "20", "21", "22"]);
    const first = weekStart === 1 ? "2027-04-26" : "2027-04-25";
    const weekLinks = linkOps(content, "week:").sort((a, b) => a.y - b.y);
    expect(weekLinks.map((op) => op.target)).toEqual(Array.from({ length: 6 }, (_, i) => `week:${addDays(first, 7 * i)}`));
  });
});

describe("tab slots follow the week start", () => {
  it.each([
    [1, "day:2027-05-03", "day:2027-05-09"],
    [0, "day:2027-05-02", "day:2027-05-08"],
  ] as const)("weekStart %i: the first day of the week is in slot 14 and the last in slot 20", (weekStart, firstDay, lastDay) => {
    const model = buildPlanner(request({ weekStart }));
    const days = tabsFor(toPageInput(model, model.byKey.get("day:2027-05-05") as never), strings("en")).filter((t) => t.to.startsWith("day:"));
    expect(days.map((t) => [t.to, t.slot])).toEqual(Array.from({ length: 7 }, (_, i) => [`day:${addDays(firstDay.slice(4), i)}`, 14 + i]));
    expect(days[0]?.to).toBe(firstDay);
    expect(days[6]?.to).toBe(lastDay);
    if (weekStart === 0) expect([days[0]?.lines, days[6]?.lines]).toEqual([["Sun", "2"], ["Sat", "8"]]);

    // Drawn there: the tab of the first day is the 15th slot of the strip, that of the last day the 21st.
    const r = renderAll(request({ weekStart }));
    const nav = navigationBox(r.profile);
    const tabs = linkOps(areas(r, "day:2027-05-05").nav, "day:");
    const y = (to: string): number | undefined => tabs.find((op) => op.target === to)?.y;
    expect(y(firstDay)).toBeCloseTo(nav.y + (14 * nav.height) / MAX_TABS, 6);
    expect(y(lastDay)).toBeCloseTo(nav.y + (20 * nav.height) / MAX_TABS, 6);
  });
});

describe("extra pages and writing areas", () => {
  /** The lines and dots of a page below its header. */
  const body = (r: Rendered, key: string) => {
    const below = contentBox(r.profile).y + HEADER_HEIGHT;
    const ops = areas(r, key).content;
    const lines = ops.filter((op): op is LineOp => op.kind === "line" && op.y1 > below && op.y2 > below);
    return {
      horizontal: lines.filter((l) => l.y1 === l.y2),
      vertical: lines.filter((l) => l.x1 === l.x2),
      dots: ops.filter((op) => op.kind === "dot"),
    };
  };
  const extraOf = (kind: "lined" | "dotted" | "grid", profile: PageProfile): { r: Rendered; area: Box } => {
    const r = renderAll(request({ range: { start: "2027-01-04", end: "2027-01-10" }, extraPages: { kind, after: "week", count: 1 } }), [], profile);
    const cb = contentBox(profile);
    const top = HEADER_HEIGHT + BLOCK_GAP;
    return { r, area: { x: cb.x, y: cb.y + top, width: cb.width, height: cb.height - top } };
  };
  const KEY = "extra:week:2027-01-04:1";

  it.each(profiles)("draws ruled lines and nothing else on a lined page ($id)", (profile) => {
    const { r, area } = extraOf("lined", profile);
    const { horizontal, vertical, dots } = body(r, KEY);
    expect(horizontal).toHaveLength(Math.floor(area.height / 20));
    expect(horizontal.every((l) => l.x1 === area.x && l.x2 === area.x + area.width)).toBe(true);
    expect(vertical).toHaveLength(0);
    expect(dots).toHaveLength(0);
  });

  it.each(profiles)("draws dots and no lines on a dotted page ($id)", (profile) => {
    const { r, area } = extraOf("dotted", profile);
    const { horizontal, vertical, dots } = body(r, KEY);
    expect(dots).toHaveLength(Math.floor(area.width / 14) * Math.floor(area.height / 14));
    expect(horizontal).toHaveLength(0);
    expect(vertical).toHaveLength(0);
  });

  it.each(profiles)("draws horizontal and vertical lines and no dots on a grid page ($id)", (profile) => {
    const { r, area } = extraOf("grid", profile);
    const { horizontal, vertical, dots } = body(r, KEY);
    expect(horizontal).toHaveLength(Math.floor(area.height / 14) + 1);
    expect(vertical).toHaveLength(Math.floor(area.width / 14) + 1);
    expect(dots).toHaveLength(0);
  });

  it("follows the kind of the request for extra pages after a day as well as after a week", () => {
    const kinds = (["lined", "dotted", "grid"] as const).map((kind) => {
      const r = renderAll(request({ range: { start: "2027-01-04", end: "2027-01-04" }, extraPages: { kind, after: "day", count: 1 } }));
      const { horizontal, vertical, dots } = body(r, "extra:day:2027-01-04:1");
      return [horizontal.length > 0, vertical.length > 0, dots.length > 0];
    });
    expect(kinds).toEqual([
      [true, false, false],
      [false, false, true],
      [true, true, false],
    ]);
  });

  it("draws ruled lines in the week columns, in the columns of days in the range only", () => {
    const set = loadTemplateSet("standard", { week: "week.columns" });
    const cb = contentBox(A5);
    const column = cb.width / 7;
    const ruled = (r: Rendered) => body(r, "week:2027-01-04");
    const full = ruled(renderAll(request({ range: { start: "2027-01-04", end: "2027-01-10" } }), [], A5, set));
    expect(full.horizontal.length).toBeGreaterThan(7 * 10);
    expect(new Set(full.horizontal.map((l) => l.x1)).size).toBe(7);
    expect(full.vertical).toHaveLength(0);

    const cut = ruled(renderAll(request({ range: { start: "2027-01-06", end: "2027-01-20" } }), [], A5, set));
    expect(cut.horizontal.length).toBeGreaterThan(5 * 10);
    // Monday and Tuesday are before the range: muted, and not ruled.
    expect(Math.min(...cut.horizontal.map((l) => l.x1))).toBeCloseTo(cb.x + 2 * column, 6);
    expect(new Set(cut.horizontal.map((l) => l.x1)).size).toBe(5);
  });
});

describe("header links by kind", () => {
  it("accepts the index link in a day header and draws it", () => {
    const raw = JSON.parse(JSON.stringify(dayStandard)) as { header: { crumbs: string[] } };
    raw.header.crumbs = ["week", "month", "index"];
    const spec = parseTemplate(raw);
    expect(spec.header.crumbs).toEqual(["week", "month", "index"]);
    const model = buildPlanner(request({ range: { start: "2027-01-04", end: "2027-01-10" } }));
    const writer = new RecordingWriter();
    renderPage(writer, spec, A5, toPageInput(model, model.byKey.get("day:2027-01-05") as never), toLayoutSettings(model.request));
    const links = targetsOf(writer.ops.filter((op) => isIn(op, contentBox(A5))));
    expect(links).toEqual(expect.arrayContaining(["week:2027-01-04", "month:2027-01", "index"]));
    expect(writer.texts()).toContain("Contents");
  });
});
