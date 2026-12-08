// The small PDF behind the preview strip, drawn through the real PDFKit adapter and read back with pdf.js: one page
// for each kind of page the choices make, each the same as that page of the planner itself, with no link and no outline, in the
// orientation asked for, paced by a checkpoint like the planner and stopped by a throw.
import { describe, expect, it } from "vitest";
import { drawPlannerPages } from "../core/layout/planner";
import { buildPlanner } from "../core/model/builder";
import { request } from "../core/model/test-support";
import { previewKinds } from "../core/model/preview";
import type { PageKind, PlannerRequest } from "../core/model/types";
import { getProfile } from "../core/profiles";
import { createPdfWriter } from "../pdf/pdfkit-adapter";
import { readPdf, testFonts } from "../pdf/test-support";
import { renderPlannerPdf, type RenderStep } from "./planner-pdf";
import { renderPreviewPdf } from "./preview-pdf";

const NOW = new Date("2026-12-04T10:00:00Z");
const MONTH = request({ range: { start: "2026-12-01", end: "2026-12-31" }, extraPages: { kind: "lined", after: "week", count: 3 } });

/** The index of the first page of each kind in the planner that the request makes. */
function firstPages(planner: PlannerRequest): Map<PageKind, number> {
  const first = new Map<PageKind, number>();
  for (const page of buildPlanner(planner).pages) if (!first.has(page.kind)) first.set(page.kind, page.index);
  return first;
}

describe("drawPlannerPages with a set of pages to draw", () => {
  /** Draws the planner of `choices` on a real writer that counts the outline entries it is given, and returns the count and the pages drawn. */
  function draw(only?: ReadonlySet<string>): { outlined: number; drawn: number } {
    const writer = createPdfWriter({ fonts: testFonts(), metadata: { title: "t", creator: "c", producer: "p" } });
    let outlined = 0;
    const counting = Object.create(writer, { outline: { value: () => void outlined++ } }) as typeof writer;
    const model = buildPlanner(MONTH);
    let drawn = 0;
    for (const done of drawPlannerPages(counting, model, getProfile(MONTH.profile), undefined, undefined, only)) drawn = done;
    return { outlined, drawn };
  }

  it("leaves the outline out, whatever the writer does with it, because it would name pages that are not in the file", () => {
    const all = draw();
    expect(all.outlined).toBeGreaterThan(0);
    const some = draw(new Set(buildPlanner(MONTH).pages.slice(0, 2).map((page) => page.key)));
    expect(some.drawn).toBe(2);
    expect(some.outlined).toBe(0);
  });
});

describe("renderPreviewPdf", () => {
  it("draws one page for each kind, in the order of the planner, and says which", async () => {
    const afterDay = await renderPreviewPdf({ ...MONTH, extraPages: { ...MONTH.extraPages, after: "day" } }, testFonts(), { now: NOW });
    expect(afterDay.kinds).toEqual(["index", "month", "week", "day", "extra"]);
    expect(afterDay.kinds).toEqual(previewKinds(MONTH.extraPages.count));
    expect((await readPdf(afterDay.bytes)).pages).toHaveLength(5);
    // Extra pages after a week come before the days of the week in the planner, so they do in the file.
    const afterWeek = await renderPreviewPdf(MONTH, testFonts(), { now: NOW });
    expect(afterWeek.kinds).toEqual(["index", "month", "week", "extra", "day"]);
    expect([...afterWeek.kinds].sort()).toEqual([...previewKinds(MONTH.extraPages.count)].sort());
    expect((await readPdf(afterWeek.bytes)).pages).toHaveLength(5);
  });

  it("has no extra page when the choices have none", async () => {
    const { bytes, kinds } = await renderPreviewPdf(request({ range: { start: "2026-12-07", end: "2026-12-13" } }), testFonts(), { now: NOW });
    expect(kinds).toEqual(["index", "month", "week", "day"]);
    expect((await readPdf(bytes)).pages).toHaveLength(4);
  });

  it("draws each page as the planner draws it: the same text, in the same order, for the first page of each kind", async () => {
    for (const after of ["day", "week"] as const) {
      const choices = { ...MONTH, extraPages: { ...MONTH.extraPages, after } };
      const file = await renderPreviewPdf(choices, testFonts(), { now: NOW });
      const preview = await readPdf(file.bytes);
      const planner = await readPdf((await renderPlannerPdf(choices, testFonts(), { now: NOW })).bytes);
      const first = firstPages(choices);
      const order: PageKind[] = ["index", "month", "week", "day", "extra"];
      for (const kind of order) {
        const real = planner.pages[first.get(kind) ?? -1];
        const drawn = preview.pages[file.kinds.indexOf(kind)];
        expect(real, kind).toBeDefined();
        expect(drawn?.lines, `${kind} after ${after}`).toEqual(real?.lines);
        expect(drawn?.width, kind).toBe(real?.width);
        expect(drawn?.height, kind).toBe(real?.height);
      }
    }
    const preview = await readPdf((await renderPreviewPdf({ ...MONTH, extraPages: { ...MONTH.extraPages, after: "day" } }, testFonts(), { now: NOW })).bytes);
    // The contents page of a month lists its weeks: it is not the contents page of a one-day planner.
    expect(preview.pages[0]?.lines.join(" ")).toContain("Contents");
    expect(preview.pages[0]?.lines.length).toBeGreaterThan(8);
    expect(preview.pages[1]?.lines.join(" ")).toContain("December 2026");
  });

  it("keeps the whole range on the pages, also when the extra pages are many: ten after each day of a year are drawn as one", async () => {
    const year = request({ range: { start: "2027-01-01", end: "2027-12-31" }, extraPages: { kind: "dotted", after: "day", count: 10 } });
    const { bytes, kinds } = await renderPreviewPdf(year, testFonts(), { now: NOW });
    expect(kinds).toHaveLength(5);
    const read = await readPdf(bytes);
    const contents = read.pages[0]?.lines.join(" ") ?? "";
    for (const month of ["January", "June", "December"]) expect(contents).toContain(month);
    expect(read.pages).toHaveLength(5);
  });

  it("leaves out the links and the outline, which would lead to pages that the file does not have", async () => {
    const read = await readPdf((await renderPreviewPdf(MONTH, testFonts(), { now: NOW })).bytes);
    expect(read.pages.flatMap((page) => page.links)).toEqual([]);
    expect(read.outline).toEqual([]);
    expect(read.namedDestinationCount).toBe(0);
  });

  it("is blank whatever the request's mode is, and does not change the request", async () => {
    const prefilled: PlannerRequest = request({ range: { start: "2026-12-07", end: "2026-12-07" }, mode: "prefilled" });
    const blank = await renderPreviewPdf({ ...prefilled, mode: "blank" }, testFonts(), { now: NOW });
    const asked = await renderPreviewPdf(prefilled, testFonts(), { now: NOW });
    expect(Buffer.from(asked.bytes).equals(Buffer.from(blank.bytes))).toBe(true);
    expect(prefilled.mode).toBe("prefilled");
  });

  it("turns the pages to the orientation and the size of the choices", async () => {
    const landscape = await readPdf((await renderPreviewPdf(request({ range: { start: "2026-12-07", end: "2026-12-13" }, orientation: "landscape", profile: "a4" }), testFonts(), { now: NOW })).bytes);
    for (const page of landscape.pages) expect(page.width).toBeGreaterThan(page.height);
    const portrait = await readPdf((await renderPreviewPdf(request({ range: { start: "2026-12-07", end: "2026-12-13" }, profile: "letter" }), testFonts(), { now: NOW })).bytes);
    for (const page of portrait.pages) expect(page.height).toBeGreaterThan(page.width);
  });

  it("names the range in the title, like the planner", async () => {
    const read = await readPdf((await renderPreviewPdf(MONTH, testFonts(), { now: NOW })).bytes);
    expect(read.info.Title).toBe("Planner 2026-12-01 to 2026-12-31");
    expect(read.info.Producer).toBe("Plan to Paper");
  });

  it("reports prepare 1 of 1, draw 1 to 5 of 5, then save: a page flush for each page", async () => {
    const steps: RenderStep[] = [];
    await renderPreviewPdf(MONTH, testFonts(), { now: NOW, checkpoint: (step) => void steps.push(step) });
    expect(steps.filter((s) => s.phase === "prepare")).toEqual([{ phase: "prepare", done: 1, total: 1 }]);
    expect(steps.filter((s) => s.phase === "draw")).toEqual([1, 2, 3, 4, 5].map((done) => ({ phase: "draw", done, total: 5 })));
    expect(steps.filter((s) => s.phase === "save" && s.done > 0)).toHaveLength(5);
    expect(steps.every((s) => s.total === (s.phase === "prepare" ? 1 : 5))).toBe(true);
  });

  it("gives the same bytes with a checkpoint that yields as without one", async () => {
    const plain = await renderPreviewPdf(MONTH, testFonts(), { now: NOW });
    const paced = await renderPreviewPdf(MONTH, testFonts(), { now: NOW, checkpoint: () => new Promise<void>((resolve) => setImmediate(resolve)) });
    expect(Buffer.from(paced.bytes).equals(Buffer.from(plain.bytes))).toBe(true);
  });

  it("stops at a throw of the checkpoint: it rejects with that error and draws no more", async () => {
    const stop = new Error("stop at draw 2");
    const seen: RenderStep[] = [];
    await expect(
      renderPreviewPdf(MONTH, testFonts(), {
        now: NOW,
        checkpoint: (step) => {
          seen.push(step);
          if (step.phase === "draw" && step.done === 2) throw stop;
        },
      }),
    ).rejects.toBe(stop);
    expect(seen.filter((s) => s.phase === "draw")).toHaveLength(2);
    expect(seen.some((s) => s.phase === "save")).toBe(false);
  });

  it("refuses a request that the model refuses, as the planner does", async () => {
    await expect(renderPreviewPdf(request({ range: { start: "2026-12-07", end: "2026-12-01" } }), testFonts(), { now: NOW })).rejects.toThrow();
  });
});
