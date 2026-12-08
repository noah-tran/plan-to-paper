// renderPlannerPdf with a checkpoint: the sequence of steps it reports, the pacer's cadence on that real sequence with a
// simulated clock, a cancel that stops it, and above all the same bytes with and without a checkpoint (synchronous, asynchronous on
// a real macrotask after every unit, or the real pacer), for a whole A5 year and for the prefilled fixture week.
// Compare two outputs of the same run; never pin a hash (the Node build deflates with the zlib of the Node version).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readFixtureVault } from "../../test/support/reader-fixture";
import { CancelledError, createPacer, type Step } from "../core/pace";
import { renderPlanner } from "../core/layout/planner";
import { RecordingWriter } from "../core/layout/test-support";
import { buildPlanner } from "../core/model/builder";
import { request } from "../core/model/test-support";
import type { PlannerContent } from "../core/model/types";
import { getProfile } from "../core/profiles";
import { readPdf, testFonts } from "../pdf/test-support";
import { plannerContentOf } from "../vault/placement";
import { readVault, type ReaderSettings } from "../vault/reader";
import { renderPlannerPdf, type RenderStep } from "./planner-pdf";

const NOW = new Date("2026-12-04T10:00:00Z");
const READER_DIR = new URL("../../test/vaults/reader/", import.meta.url);
const nextTask = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** A month: about 40 pages with a few hundred links, small enough to step through in a test. */
const month = request({ range: { start: "2026-12-01", end: "2026-12-31" }, extraPages: { kind: "lined", after: "week", count: 1 } });

describe("the steps of renderPlannerPdf", () => {
  it("reports prepare 1 of 1, then draw 1 to n of n, then save: one step per link (done 0) and one per page flush (done 1 to n)", async () => {
    const steps: RenderStep[] = [];
    const { pages } = await renderPlannerPdf(month, testFonts(), { now: NOW, checkpoint: (step) => void steps.push(step) });
    const n = buildPlanner(month).pages.length;
    expect(pages).toBe(n);

    const prepare = steps.filter((s) => s.phase === "prepare");
    const draw = steps.filter((s) => s.phase === "draw");
    const save = steps.filter((s) => s.phase === "save");
    expect(prepare).toEqual([{ phase: "prepare", done: 1, total: 1 }]);
    expect(draw).toEqual(Array.from({ length: n }, (_, i) => ({ phase: "draw", done: i + 1, total: n })));
    // The phases come in order, with nothing after the last flush.
    expect(steps.map((s) => s.phase)).toEqual([...prepare, ...draw, ...save].map((s) => s.phase));

    // The links to a page, counted on a recorder: one save step each (a link to a URI is annotated when it is drawn, not in the save).
    const recorder = new RecordingWriter();
    renderPlanner(recorder, buildPlanner(month), getProfile(month.profile));
    const links = recorder.ops.filter((op) => op.kind === "linkToPage").length;
    expect(links).toBeGreaterThan(n); // many links per page
    expect(save).toHaveLength(links + n);
    expect(save.slice(0, links)).toEqual(Array.from({ length: links }, () => ({ phase: "save", done: 0, total: n })));
    expect(save.slice(links)).toEqual(Array.from({ length: n }, (_, i) => ({ phase: "save", done: i + 1, total: n })));
  });

  it("a throw at draw 3 stops the render, which rejects with that error and never starts the save (that draw i comes after exactly i pages is in planner-pdf.drawn.test.ts)", async () => {
    const stop = new Error("stop at draw 3");
    const seen: RenderStep[] = [];
    await expect(
      renderPlannerPdf(month, testFonts(), {
        now: NOW,
        checkpoint: (step) => {
          seen.push(step);
          if (step.phase === "draw" && step.done === 3) throw stop;
        },
      }),
    ).rejects.toBe(stop);
    expect(seen.at(-1)).toEqual({ phase: "draw", done: 3, total: buildPlanner(month).pages.length });
    expect(seen.filter((s) => s.phase === "save")).toEqual([]);
  });

  it("awaits a checkpoint that returns a promise: no unit runs before the previous pause is over", async () => {
    const log: string[] = [];
    let open = 0;
    let overlap = false;
    await renderPlannerPdf(request({ range: { start: "2026-12-07", end: "2026-12-08" } }), testFonts(), {
      now: NOW,
      checkpoint: async (step) => {
        if (open > 0) overlap = true; // a second call while the first was pending
        open++;
        log.push(step.phase);
        await nextTask();
        open--;
      },
    });
    expect(overlap).toBe(false);
    expect(log[0]).toBe("prepare");
    expect(log.at(-1)).toBe("save");
  });

  it("a rejected checkpoint during the save rejects the render with that error", async () => {
    const stop = new Error("stop in the save");
    await expect(
      renderPlannerPdf(month, testFonts(), {
        now: NOW,
        checkpoint: async (step) => {
          if (step.phase === "save" && step.done === 5) throw stop;
        },
      }),
    ).rejects.toBe(stop);
  });
});

describe("the pacer on the real step sequence of half a year, on a simulated clock", () => {
  // The cost of each unit, as measured for an A5 year: a page 3 ms (the first, the index, 25 ms), a link 0.01 ms, a flush 1 ms.
  const half = request({ range: { start: "2027-01-01", end: "2027-06-30" } });
  const INDEX_MS = 25;

  function paced(sliceMs: number, isCancelled: () => boolean = () => false) {
    let time = 0;
    const reports: { step: Step; at: number }[] = [];
    let yields = 0;
    const pacer = createPacer({
      now: () => time,
      yieldNow: () => {
        yields++;
        return Promise.resolve();
      },
      sliceMs,
      isCancelled,
      onProgress: (step) => void reports.push({ step, at: time }),
    });
    const checkpoint = (step: RenderStep): Promise<void> | undefined => {
      time += step.phase === "draw" ? (step.done === 1 ? INDEX_MS : 3) : step.phase === "save" ? (step.done === 0 ? 0.01 : 1) : 0;
      return pacer.checkpoint(step);
    };
    return { pacer, checkpoint, reports, yields: () => yields, time: () => time };
  }

  it("yields once the 16 ms budget is spent and not before: a few dozen times, never once per unit", async () => {
    const run = paced(16);
    const { pages } = await renderPlannerPdf(half, testFonts(), { now: NOW, checkpoint: run.checkpoint });
    run.pacer.finish();
    const units = pages * 2 + run.reports.length; // at least a draw and a flush per page
    expect(run.pacer.stats.yields).toBeGreaterThan(10);
    expect(run.pacer.stats.yields).toBeLessThan(units / 4);
    expect(run.yields()).toBe(run.pacer.stats.yields);
    expect(run.pacer.stats.longestMs).toBeLessThanOrEqual(16 + INDEX_MS);
  });

  it("never lets 16 ms plus the largest unit, nor 500 ms, pass without a progress report", async () => {
    const run = paced(16);
    await renderPlannerPdf(half, testFonts(), { now: NOW, checkpoint: run.checkpoint });
    const times = run.reports.map((r) => r.at);
    const gaps = times.slice(1).map((at, i) => at - (times[i] as number));
    expect(run.time()).toBeGreaterThan(500); // the run is longer than the bound, so the bound means something
    expect(Math.max(...gaps)).toBeLessThanOrEqual(16 + INDEX_MS);
    expect(Math.max(...gaps)).toBeLessThan(500);
    // The three phases were all reported.
    expect(new Set(run.reports.map((r) => r.step.phase))).toEqual(new Set(["prepare", "draw", "save"]));
  });

  it("a cancel flipped at page 5 stops the render at the next checkpoint with a CancelledError, before any link is annotated", async () => {
    let cancelled = false;
    const run = paced(16, () => cancelled);
    let last: RenderStep | undefined;
    await expect(
      renderPlannerPdf(half, testFonts(), {
        now: NOW,
        checkpoint: (step) => {
          last = step;
          if (step.phase === "draw" && step.done === 5) cancelled = true;
          return run.checkpoint(step);
        },
      }),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(last).toMatchObject({ phase: "draw", done: 5 });
  });

  it("a cancel during the save stops it at the next link, and the render rejects with a CancelledError", async () => {
    let cancelled = false;
    const run = paced(16, () => cancelled);
    let saveSteps = 0;
    await expect(
      renderPlannerPdf(half, testFonts(), {
        now: NOW,
        checkpoint: (step) => {
          if (step.phase === "save" && ++saveSteps === 7) cancelled = true;
          return run.checkpoint(step);
        },
      }),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(saveSteps).toBe(7);
  });

  it("a cancel before the first checkpoint stops the render at prepare", async () => {
    const run = paced(16, () => true);
    const seen: RenderStep[] = [];
    await expect(
      renderPlannerPdf(half, testFonts(), {
        now: NOW,
        checkpoint: (step) => {
          seen.push(step);
          return run.checkpoint(step);
        },
      }),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(seen).toEqual([{ phase: "prepare", done: 1, total: 1 }]);
  });
});

describe("the same bytes with and without a checkpoint", () => {
  const settings = JSON.parse(readFileSync(new URL("expected.json", READER_DIR), "utf8")) as {
    settings: ReaderSettings;
    range: { start: string; end: string };
    unreadable: string[];
  };

  /** The prefilled fixture week, read through the real reader and placed: the content that a prefilled run draws. */
  async function fixtureWeek(): Promise<{ week: ReturnType<typeof request>; content: PlannerContent }> {
    const vault = readFixtureVault(READER_DIR, { unreadable: settings.unreadable });
    const result = await readVault(vault, settings.range, settings.settings);
    const content = plannerContentOf(result);
    expect(content.items.length).toBeGreaterThan(5);
    return { week: request({ range: settings.range, mode: "prefilled" }), content };
  }

  it("a whole A5 year: no checkpoint, a synchronous one, one that waits a real macrotask after every unit, and the real pacer", async () => {
    const year = request({ range: { start: "2027-01-01", end: "2027-12-31" } });
    const options = { now: NOW };
    const reference = await renderPlannerPdf(year, testFonts(), options);
    expect(reference.pages).toBe(431);

    let calls = 0;
    const sync = await renderPlannerPdf(year, testFonts(), { ...options, checkpoint: () => void calls++ });
    expect(calls).toBeGreaterThan(431 * 2);

    let waits = 0;
    const waiting = await renderPlannerPdf(year, testFonts(), {
      ...options,
      checkpoint: async () => {
        waits++;
        await nextTask();
      },
    });
    expect(waits).toBe(calls);

    const pacer = createPacer({ now: () => performance.now(), yieldNow: nextTask, sliceMs: 0, isCancelled: () => false, onProgress: () => undefined });
    const pacedRun = await renderPlannerPdf(year, testFonts(), { ...options, checkpoint: pacer.checkpoint });
    expect(pacer.stats.yields).toBeGreaterThan(431); // a budget of 0 yields at every unit

    expect(same(sync.bytes, reference.bytes)).toBe(true);
    expect(same(waiting.bytes, reference.bytes)).toBe(true);
    expect(same(pacedRun.bytes, reference.bytes)).toBe(true);
    expect(sync.fallbacks).toEqual(reference.fallbacks);
    expect(sync.pages).toBe(reference.pages);
  }, 120_000);

  it("a prefilled fixture week: no checkpoint, a synchronous one, one that waits a real macrotask after every unit, and the real pacer", async () => {
    const { week, content } = await fixtureWeek();
    const options = { now: NOW, content };
    const reference = await renderPlannerPdf(week, testFonts(), options);
    const read = await readPdf(reference.bytes);
    expect(read.pages.flatMap((page) => page.lines)).toContain("Undated open task in the daily note"); // the content is on the pages: not a blank fallback

    const sync = await renderPlannerPdf(week, testFonts(), { ...options, checkpoint: () => undefined });
    const waiting = await renderPlannerPdf(week, testFonts(), { ...options, checkpoint: nextTask });
    const pacer = createPacer({ now: () => performance.now(), yieldNow: nextTask, sliceMs: 0, isCancelled: () => false, onProgress: () => undefined });
    const pacedRun = await renderPlannerPdf(week, testFonts(), { ...options, checkpoint: pacer.checkpoint });
    expect(pacer.stats.yields).toBeGreaterThan(reference.pages);

    expect(same(sync.bytes, reference.bytes)).toBe(true);
    expect(same(waiting.bytes, reference.bytes)).toBe(true);
    expect(same(pacedRun.bytes, reference.bytes)).toBe(true);
    expect(sync.fallbacks).toEqual(reference.fallbacks);
  });
});
