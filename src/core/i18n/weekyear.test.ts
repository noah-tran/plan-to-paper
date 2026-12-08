// The week-year rule: when the weeks of a range span more than one ISO week-year, every week
// link carries the year in its label (alternative text, outline) and a short text for the page; otherwise no link does.
// The year is the ISO week-year (of the Monday, for a Sunday week), not the calendar year of the first day.
import { describe, expect, it } from "vitest";
import { tabsFor } from "../layout/blocks/navTabs";
import { RecordingWriter } from "../layout/test/support";
import { renderPlanner } from "../layout/planner";
import { toPageInput } from "../model/adapter";
import { buildPlanner } from "../model/builder";
import { request } from "../model/test/support";
import type { PlannerLink } from "../model/types";
import { getProfile } from "../profiles";
import { strings } from ".";

const text = strings("en");
const weekLinks = (links: readonly PlannerLink[]): PlannerLink[] => links.filter((l) => l.to.startsWith("week:"));

describe("ranges inside one ISO week-year have no year in their week labels", () => {
  it("2026-01-01..2026-01-10: the week of Monday 2025-12-29 is 2026-W1, so both weeks are in 2026 (the calendar year of the Monday is 2025)", () => {
    const model = buildPlanner(request({ range: { start: "2026-01-01", end: "2026-01-10" } }));
    const links = weekLinks(model.byKey.get("index")?.links ?? []);
    expect(links).toEqual([
      { to: "week:2025-12-29", label: "Week 1" },
      { to: "week:2026-01-05", label: "Week 2" },
    ]);
    // No link of any page has a year or a short text.
    for (const page of model.pages) for (const link of page.links) expect(link.short, `${page.key} -> ${link.to}`).toBeUndefined();
  });

  it("a Sunday start, 2027-01-03..2027-01-16: the weeks of Sundays 01-03 and 01-10 are 2027-W1 and W2", () => {
    const model = buildPlanner(request({ range: { start: "2027-01-03", end: "2027-01-16" }, weekStart: 0 }));
    expect(weekLinks(model.byKey.get("index")?.links ?? [])).toEqual([
      { to: "week:2027-01-03", label: "Week 1" },
      { to: "week:2027-01-10", label: "Week 2" },
    ]);
  });
});

describe("the label of a week names its ISO week-year", () => {
  it("takes the year of the Monday's ISO week, not the calendar year of the first day", () => {
    expect(text.weekLabel("2025-12-29", 1, true)).toBe("Week 1, 2026");
    expect(text.weekLabel("2024-12-30", 1, true)).toBe("Week 1, 2025");
    expect(text.weekLabel("2026-12-28", 1, true)).toBe("Week 53, 2026");
    expect(text.weekLabel("2027-01-04", 1, true)).toBe("Week 1, 2027");
  });

  it("takes the year of the Monday for a Sunday week, not of the Sunday", () => {
    // Sunday 2023-12-31 is in 2023-W52, its Monday 2024-01-01 starts 2024-W1.
    expect(text.weekLabel("2023-12-31", 0, true)).toBe("Week 1, 2024");
    expect(text.weekLabel("2027-01-03", 0, true)).toBe("Week 1, 2027");
    expect(text.weekLabel("2026-12-27", 0, true)).toBe("Week 53, 2026");
  });
});

describe("a range across the year change, 2026-12-28..2027-01-17, with an extra page after each week", () => {
  const req = request({ range: { start: "2026-12-28", end: "2027-01-17" }, extraPages: { kind: "lined", after: "week", count: 1 } });
  const model = buildPlanner(req);
  const full = ["Week 53, 2026", "Week 1, 2027", "Week 2, 2027"];
  const short = ["Week 53", "Week 1", "Week 2"];

  it("gives every week link, on every page, the full label and the short text", () => {
    for (const page of model.pages) {
      for (const link of weekLinks(page.links)) {
        const i = full.indexOf(link.label);
        expect(i, `${page.key} -> ${link.to}: "${link.label}"`).toBeGreaterThanOrEqual(0);
        expect(link.short, `${page.key} -> ${link.to}`).toBe(short[i]);
      }
    }
  });

  it("labels the parent link of an extra page after a week with the year", () => {
    const extra = model.byKey.get("extra:week:2026-12-28:1");
    expect(extra?.links[0]).toEqual({ to: "week:2026-12-28", label: "Week 53, 2026", short: "Week 53" });
    const input = toPageInput(model, extra as never);
    expect(input.links.parent).toEqual({ to: "week:2026-12-28", label: "Week 53, 2026", short: "Week 53" });
  });

  it("does not put a year on the parent link of an extra page after a day", () => {
    const after = buildPlanner(request({ ...req, extraPages: { kind: "lined", after: "day", count: 1 } }));
    expect(after.byKey.get("extra:day:2026-12-28:1")?.links[0]).toEqual({ to: "day:2026-12-28", label: "Mon 28 Dec" });
  });

  it("labels the week tab, whose label is the alternative text, with the year, and keeps its text short", () => {
    const tab = (key: string) => tabsFor(toPageInput(model, model.byKey.get(key) as never), text).find((t) => t.to.startsWith("week:"));
    expect(tab("day:2026-12-29")).toMatchObject({ label: "Week 53, 2026", lines: ["W53"] });
    expect(tab("day:2027-01-05")).toMatchObject({ label: "Week 1, 2027", lines: ["W1"] });
    // The extra page uses the week of its parent.
    expect(tab("extra:week:2027-01-04:1")).toMatchObject({ label: "Week 1, 2027", lines: ["W1"] });
  });

  it("labels the week links of a month grid, as alternative text, with the year", () => {
    const writer = new RecordingWriter();
    renderPlanner(writer, model, getProfile("a5"));
    const labelsOn = (key: string): string[] =>
      writer.opsOf(key).flatMap((op) => (op.kind === "linkToPage" && op.target.startsWith("week:") ? [`${op.target} ${op.label}`] : []));
    // The month grid links the week numbers of the weeks in range; the tab and the header add their own.
    expect(labelsOn("month:2026-12")).toEqual(expect.arrayContaining(["week:2026-12-28 Week 53, 2026"]));
    expect(labelsOn("month:2027-01")).toEqual(expect.arrayContaining(["week:2027-01-04 Week 1, 2027", "week:2027-01-11 Week 2, 2027"]));
    // Every week link anywhere carries the year; the visible text on the pages does not.
    for (const page of model.pages) {
      for (const label of labelsOn(page.key)) expect(label, page.key).toMatch(/Week \d+, 20\d\d$/);
    }
    for (const t of writer.texts()) expect(t).not.toMatch(/Week \d+, \d{4}/);
  });
});
