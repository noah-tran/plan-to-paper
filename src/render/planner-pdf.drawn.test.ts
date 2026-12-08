// Where the work of renderPlannerPdf really happens: a draw step is reported when exactly that many pages have been
// drawn, not before and not after, so that a pause between pages is a pause between pages. A pass-through spy on the page drawing
// counts the pages (and, in the cadence test, advances a simulated clock by the cost of each page). It is a file of its own because
// vi.mock is file-wide.
import { describe, expect, it, vi } from "vitest";
import { createPacer } from "../core/pace";
import { request } from "../core/model/test-support";
import { testFonts } from "../pdf/test-support";
import { renderPlannerPdf, type RenderStep } from "./planner-pdf";

const drawn = vi.hoisted(() => ({ count: 0, onPage: undefined as (() => void) | undefined }));
vi.mock("../core/layout/engine", async (importOriginal) => {
  const engine = await importOriginal<typeof import("../core/layout/engine")>();
  return {
    ...engine,
    renderPage: (...args: Parameters<typeof engine.renderPage>) => {
      drawn.count++;
      drawn.onPage?.();
      return engine.renderPage(...args);
    },
  };
});

const NOW = new Date("2026-12-04T10:00:00Z");
const month = request({ range: { start: "2026-12-01", end: "2026-12-31" } });

describe("draw steps and the pages that are really drawn", () => {
  it("reports draw i when exactly i pages are drawn, and draws no page after a checkpoint throws", async () => {
    drawn.count = 0;
    drawn.onPage = undefined;
    const behind: number[] = [];
    const stop = new Error("stop at draw 3");
    await expect(
      renderPlannerPdf(month, testFonts(), {
        now: NOW,
        checkpoint: (step) => {
          if (step.phase !== "draw") return;
          behind.push(drawn.count - step.done);
          if (step.done === 3) throw stop;
        },
      }),
    ).rejects.toBe(stop);
    expect(behind).toEqual([0, 0, 0]);
    expect(drawn.count).toBe(3);
  });

  it("every draw step of a whole run sees exactly its own number of pages drawn, and the save sees all of them", async () => {
    drawn.count = 0;
    drawn.onPage = undefined;
    const seen: { step: RenderStep; drawn: number }[] = [];
    const { pages } = await renderPlannerPdf(month, testFonts(), { now: NOW, checkpoint: (step) => void seen.push({ step, drawn: drawn.count }) });
    const draws = seen.filter((s) => s.step.phase === "draw");
    expect(draws).toHaveLength(pages);
    expect(draws.every((s) => s.drawn === s.step.done)).toBe(true);
    expect(seen.filter((s) => s.step.phase === "save").every((s) => s.drawn === pages)).toBe(true);
  });

  it("with the cost of a page charged where the page is drawn, the longest stretch stays within the budget plus the largest page", async () => {
    // A page 3 ms (the first, the index, 25 ms), a link 0.01 ms, a flush 1 ms. The pages are charged by the spy, the rest by the checkpoint.
    drawn.count = 0;
    let time = 0;
    drawn.onPage = () => void (time += drawn.count === 1 ? 25 : 3);
    const pacer = createPacer<RenderStep>({
      now: () => time,
      yieldNow: () => Promise.resolve(),
      sliceMs: 16,
      isCancelled: () => false,
      onProgress: () => undefined,
    });
    const { pages } = await renderPlannerPdf(request({ range: { start: "2027-01-01", end: "2027-06-30" } }), testFonts(), {
      now: NOW,
      checkpoint: (step) => {
        if (step.phase === "save") time += step.done === 0 ? 0.01 : 1;
        return pacer.checkpoint(step);
      },
    });
    pacer.finish();
    drawn.onPage = undefined;
    expect(drawn.count).toBe(pages);
    expect(time).toBeGreaterThan(500);
    expect(pacer.stats.yields).toBeGreaterThan(10);
    expect(pacer.stats.longestMs).toBeLessThanOrEqual(16 + 25);
  });
});
