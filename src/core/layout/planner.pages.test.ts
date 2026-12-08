// drawPlannerPages: the generator behind renderPlanner. It yields once per page, adds the outline after the last one, and
// draws exactly what the synchronous renderPlanner draws.
import { describe, expect, it } from "vitest";
import { buildPlanner } from "../model/builder";
import { request } from "../model/test-support";
import { getProfile } from "../profiles";
import { loadTemplateSet } from "../templates";
import { drawPlannerPages, renderPlanner } from "./planner";
import { RecordingWriter, settings } from "./test-support";

const model = buildPlanner(request({ range: { start: "2026-12-07", end: "2026-12-20" }, extraPages: { kind: "lined", after: "week", count: 1 } }));
const profile = getProfile("a5");

describe("drawPlannerPages", () => {
  it("yields the number of pages drawn so far after each page, 1 to n, and draws page by page", () => {
    const writer = new RecordingWriter();
    const yielded: number[] = [];
    const pagesAtYield: number[] = [];
    for (const done of drawPlannerPages(writer, model, profile)) {
      yielded.push(done);
      pagesAtYield.push(writer.pages.length);
    }
    expect(model.pages.length).toBeGreaterThan(10);
    expect(yielded).toEqual(model.pages.map((_, i) => i + 1));
    expect(pagesAtYield).toEqual(yielded); // when the caller gets control, exactly `done` pages are on the writer
    expect(writer.pages.map((p) => p.key)).toEqual(model.pages.map((p) => p.key));
  });

  it("does no work until it is resumed, and adds the outline only when resumed after the last page", () => {
    const writer = new RecordingWriter();
    const pages = drawPlannerPages(writer, model, profile);
    expect(writer.pages).toHaveLength(0);
    expect(writer.outlines).toHaveLength(0);
    for (let i = 0; i < model.pages.length; i++) pages.next();
    expect(writer.pages).toHaveLength(model.pages.length);
    expect(writer.outlines).toHaveLength(0); // the last yield has been taken; the outline waits for the next resume
    expect(pages.next().done).toBe(true);
    expect(writer.outlines.length).toBeGreaterThan(0);
    expect(writer.outlines[0]?.level).toBe(0);
  });

  it("can be stopped between pages: nothing is drawn after the caller stops resuming it", () => {
    const writer = new RecordingWriter();
    const pages = drawPlannerPages(writer, model, profile);
    pages.next();
    pages.next();
    pages.return();
    expect(pages.next().done).toBe(true);
    expect(writer.pages).toHaveLength(2);
    expect(writer.outlines).toHaveLength(0);
  });
});

describe("renderPlanner", () => {
  it("draws what the generator draws, outline included, in one synchronous call", () => {
    const sync = new RecordingWriter();
    renderPlanner(sync, model, profile);
    const stepped = new RecordingWriter();
    for (const done of drawPlannerPages(stepped, model, profile)) void done;
    expect(sync.pages).toEqual(stepped.pages);
    expect(sync.ops).toEqual(stepped.ops);
    expect(sync.outlines).toEqual(stepped.outlines);
    expect(sync.outlines.length).toBeGreaterThan(0);
  });

  it("passes its settings on: with the daily-note links switched off no link to a note is drawn, with the defaults they are", () => {
    const withDefaults = new RecordingWriter();
    renderPlanner(withDefaults, model, profile);
    const withoutLinks = new RecordingWriter();
    renderPlanner(withoutLinks, model, profile, settings({ dailyNoteLink: { enabled: false, vault: "Test Vault", pathFor: (d) => d } }));
    expect(withDefaults.ops.some((op) => op.kind === "linkToUri")).toBe(true);
    expect(withoutLinks.ops.some((op) => op.kind === "linkToUri")).toBe(false);
    expect(withoutLinks.pages).toEqual(withDefaults.pages);
  });

  it("passes its template set on: another week template draws other calls than the default set does", () => {
    const withDefaults = new RecordingWriter();
    renderPlanner(withDefaults, model, profile);
    const withColumns = new RecordingWriter();
    renderPlanner(withColumns, model, profile, undefined, loadTemplateSet("standard", { week: "week.columns" }));
    expect(withColumns.pages).toEqual(withDefaults.pages);
    expect(withColumns.ops).not.toEqual(withDefaults.ops);
  });

  it("an explicit undefined for the settings and the template set means the defaults", () => {
    const a = new RecordingWriter();
    const b = new RecordingWriter();
    renderPlanner(a, model, profile, undefined, undefined);
    renderPlanner(b, model, profile);
    expect(a.ops).toEqual(b.ops);
  });
});
