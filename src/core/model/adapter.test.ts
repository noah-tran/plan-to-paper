// The model feeding the layout engine: one week is built, one day page is drawn, and the crumbs it links to must
// be pages of the model.
import { describe, expect, it } from "vitest";
import { renderDayPage } from "../layout/engine";
import { renderPlanner } from "../layout/planner";
import { RecordingWriter } from "../layout/test/support";
import { PROFILES } from "../profiles";
import { loadTemplate } from "../templates";
import { toDayPageInput, toLayoutSettings, toPageInput } from "./adapter";
import { buildPlanner } from "./builder";
import { PlannerError } from "./errors";
import { item, page, request } from "./test/support";

const template = loadTemplate("day.standard");

describe("rendering a day page from the model", () => {
  const req = request({ range: { start: "2027-01-04", end: "2027-01-10" } });
  const model = buildPlanner(req, [
    item("2027-01-05", "Write the report", { priority: 2 }),
    item("2027-01-05", "Call back"),
    item("2027-01-05", "Standup", { kind: "event", time: "09:00", end: "09:15" }),
  ]);

  it("builds the input from the page and its links", () => {
    const input = toDayPageInput(model, page(model, "day:2027-01-05"));
    expect(input).toMatchObject({
      key: "day:2027-01-05",
      date: "2027-01-05",
      links: { week: { to: "week:2027-01-04", label: "Week 1" }, month: { to: "month:2027-01", label: "January 2027" } },
    });
    expect(input.items).toHaveLength(3);
  });

  it.each(Object.values(PROFILES))("draws it on $id with crumbs that link to pages of the model", (profile) => {
    const writer = new RecordingWriter();
    renderDayPage(writer, template, profile, toDayPageInput(model, page(model, "day:2027-01-05")), toLayoutSettings(req));
    expect(writer.pages.map((p) => p.key)).toEqual(["day:2027-01-05"]);
    const targets = writer.ops.flatMap((op) => (op.kind === "linkToPage" ? [op.target] : []));
    expect(targets).toEqual(expect.arrayContaining(["week:2027-01-04", "month:2027-01"]));
    for (const target of targets) expect(model.byKey.has(target), target).toBe(true);
    expect(writer.texts()).toEqual(expect.arrayContaining(["Write the report", "Call back"]));
  });

  it("passes the schedule and the daily note settings of the request through", () => {
    const settings = toLayoutSettings(req);
    expect(settings.schedule).toEqual({ startHour: 7, endHour: 21 });
    expect(settings.dailyNoteLink).toBe(req.dailyNoteLink);
    const custom = request({ schedule: { startHour: 5, endHour: 23 } });
    expect(toLayoutSettings(custom).schedule).toEqual({ startHour: 5, endHour: 23 });
  });

  it("refuses a page that is not a day page", () => {
    expect(() => toDayPageInput(model, page(model, "week:2027-01-04"))).toThrowError(PlannerError);
    expect(() => toDayPageInput(model, page(model, "index"))).toThrowError(/not a day page/);
  });

  it("refuses a day page whose link leaves the model", () => {
    const day = page(model, "day:2027-01-05");
    const broken = { ...day, links: [{ to: "week:2020-01-06", label: "Week 2" }, ...day.links.slice(1)] };
    expect(() => toDayPageInput(model, broken)).toThrowError('links to "week:2020-01-06"');
  });
});

describe("the excerpt of a day page", () => {
  const req = request({ range: { start: "2027-01-04", end: "2027-01-10" } });
  const model = buildPlanner(req, [], new Map([["2027-01-05", "Went for a walk."]]));
  const textsOn = (writer: RecordingWriter, key: string): string[] => writer.opsOf(key).flatMap((op) => (op.kind === "text" ? [op.text] : []));

  it("goes to the input of the day page that has one, and is absent from the one that has none", () => {
    expect(toDayPageInput(model, page(model, "day:2027-01-05")).excerpt).toBe("Went for a walk.");
    expect("excerpt" in toDayPageInput(model, page(model, "day:2027-01-06"))).toBe(false);
  });

  it("goes to the input of a page of the planner, for a day page only", () => {
    expect(toPageInput(model, page(model, "day:2027-01-05")).excerpt).toBe("Went for a walk.");
    expect("excerpt" in toPageInput(model, page(model, "day:2027-01-06"))).toBe(false);
    expect("excerpt" in toPageInput(model, page(model, "week:2027-01-04"))).toBe(false);
  });

  it.each(Object.values(PROFILES))("is drawn under the Notes title of the day page on $id, drawn alone or in the planner", (profile) => {
    const alone = new RecordingWriter();
    renderDayPage(alone, template, profile, toDayPageInput(model, page(model, "day:2027-01-05")), toLayoutSettings(req));
    expect(alone.texts()).toContain("Went for a walk.");
    expect(alone.texts().indexOf("Went for a walk.")).toBeGreaterThan(alone.texts().indexOf("Notes"));
    const planner = new RecordingWriter();
    renderPlanner(planner, model, profile);
    expect(textsOn(planner, "day:2027-01-05")).toContain("Went for a walk.");
    expect(textsOn(planner, "day:2027-01-06")).not.toContain("Went for a walk.");
  });
});
