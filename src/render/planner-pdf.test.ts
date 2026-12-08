// The planner PDF of a request, drawn through the real PDFKit adapter and read back with pdf.js: the file has the pages that
// the model has, in the model's order, every link lands on its page, and the title says the range.
import { describe, expect, it } from "vitest";
import { buildPlanner } from "../core/model/builder";
import { request } from "../core/model/test-support";
import type { PlannerContent } from "../core/model/types";
import { renderPlannerPdf } from "./planner-pdf";
import { readPdf, testFonts } from "../pdf/test-support";

const NOW = new Date("2026-12-04T10:00:00Z");

describe("renderPlannerPdf", () => {
  const week = request({ range: { start: "2026-12-07", end: "2026-12-13" }, extraPages: { kind: "lined", after: "day", count: 1 } });

  it("draws every page of the model: the page count it reports is the file's page count and the model's", async () => {
    const { bytes, pages } = await renderPlannerPdf(week, testFonts(), { now: NOW });
    const model = buildPlanner(week);
    expect(pages).toBe(model.pages.length);
    const read = await readPdf(bytes);
    expect(read.pages).toHaveLength(pages);
  });

  it("names the range in the title, and the program that made it Plan to Paper", async () => {
    const { bytes } = await renderPlannerPdf(week, testFonts(), { now: NOW });
    const read = await readPdf(bytes);
    expect(read.info.Title).toBe("Planner 2026-12-07 to 2026-12-13");
    expect(read.info.Producer).toBe("Plan to Paper");
    expect(read.info.Creator).toBe("Plan to Paper");
  });

  it("turns the pages to the request's orientation: landscape is wider than tall", async () => {
    const landscape = await renderPlannerPdf(request({ range: { start: "2026-12-07", end: "2026-12-07" }, orientation: "landscape", profile: "a4" }), testFonts(), { now: NOW });
    const read = await readPdf(landscape.bytes);
    expect(read.pages[0]?.width).toBeGreaterThan(read.pages[0]?.height ?? Infinity);
  });

  it("links the contents page to pages that exist, and gives the file an outline", async () => {
    const { bytes, pages } = await renderPlannerPdf(week, testFonts(), { now: NOW });
    const read = await readPdf(bytes);
    const targets = read.pages.flatMap((page) => page.links.map((link) => link.targetPage)).filter((target): target is number => target !== undefined);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((target) => target >= 0 && target < pages)).toBe(true);
    expect(read.outline.length).toBeGreaterThan(0);
  });

  it("is blank without content, and reports no fallback character", async () => {
    const day = request({ range: { start: "2026-12-07", end: "2026-12-07" } });
    const { bytes, fallbacks } = await renderPlannerPdf(day, testFonts(), { now: NOW });
    expect(fallbacks).toEqual({ count: 0, codePoints: [] });
    const read = await readPdf(bytes);
    expect(read.pages.flatMap((page) => page.lines)).not.toContain("Call the dentist");
  });

  it("puts the items and the excerpt of the content on the day page, and the same bytes without content as with an empty one", async () => {
    const day = request({ range: { start: "2026-12-07", end: "2026-12-07" } });
    const content: PlannerContent = {
      items: [{ date: "2026-12-07", kind: "task", text: "Call the dentist", done: false, source: { path: "Daily/2026-12-07.md", line: 3 } }],
      excerpts: new Map([["2026-12-07", "Remember the stand-up notes"]]),
    };
    const { bytes, fallbacks } = await renderPlannerPdf(day, testFonts(), { now: NOW, content });
    expect(fallbacks.count).toBe(0);
    const lines = (await readPdf(bytes)).pages.flatMap((page) => page.lines);
    expect(lines).toContain("Call the dentist");
    expect(lines.join(" ")).toContain("Remember the stand-up notes");
    const empty = await renderPlannerPdf(day, testFonts(), { now: NOW, content: { items: [], excerpts: new Map() } });
    const none = await renderPlannerPdf(day, testFonts(), { now: NOW });
    expect(Buffer.from(empty.bytes).equals(Buffer.from(none.bytes))).toBe(true);
  });

  it("counts the characters that the font has none for: how many were drawn and which ones", async () => {
    const day = request({ range: { start: "2026-12-07", end: "2026-12-07" } });
    const content: PlannerContent = {
      items: [
        { date: "2026-12-07", kind: "task", text: "会议 notes", done: false, source: { path: "a.md" } },
        { date: "2026-12-07", kind: "event", text: "Party 🎉", time: "10:00", source: { path: "b.md" } },
      ],
      excerpts: new Map(),
    };
    const { fallbacks } = await renderPlannerPdf(day, testFonts(), { now: NOW, content });
    expect(fallbacks.count).toBeGreaterThanOrEqual(3);
    expect(fallbacks.codePoints).toEqual(expect.arrayContaining([0x4f1a, 0x8bae, 0x1f389]));
    expect([...fallbacks.codePoints]).toEqual([...fallbacks.codePoints].sort((a, b) => a - b));
  });

  it("throws the model's error for a request that it refuses, and an error naming an unknown profile, before drawing", async () => {
    await expect(renderPlannerPdf(request({ range: { start: "2026-12-09", end: "2026-12-07" } }), testFonts(), { now: NOW })).rejects.toThrow("the start 2026-12-09 is after the end 2026-12-07");
    await expect(renderPlannerPdf(request({ profile: "a0" }), testFonts(), { now: NOW })).rejects.toThrow('Unknown page profile "a0"');
  });
});
