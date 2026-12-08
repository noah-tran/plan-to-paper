// The run control of a run: the pacing, progress and cancel of "create a planner". A stand-in reader and drawing that call
// the hooks the way the real ones do (the reader's progress and cancel check, the drawing's checkpoint), against the in-memory vault.
// A cancel at any phase gives the outcome "cancelled" (never "failed") and writes nothing: the snapshot of the vault does not change.
// After the commit a cancel is too late: the file is written. The real reader and drawing are in generate.control.integration.test.ts.
import { describe, expect, it, vi } from "vitest";
import { CancelledError } from "./core/pace";
import { request } from "./core/model/test/support";
import type { PlannerContent, PlannerRequest } from "./core/model/types";
import { Generator, reportOf, SLICE_MS, type GenerateDeps, type ReadHooks, type Rendered, type RunControl, type RunProgress } from "./generate";
import type { RenderStep } from "./render/planner-pdf";
import type { OutputSettings } from "./vault/output";
import type { ReadResult } from "./vault/reader";
import { diffSnapshots, memoryVault, type TestVault } from "./vault/test/support";

const WEEK = request({ range: { start: "2026-12-07", end: "2026-12-13" } });
const PREFILLED = request({ range: { start: "2026-12-07", end: "2026-12-13" }, mode: "prefilled" });
const OUTPUT: OutputSettings = { folder: "Planners", fileNamePattern: "planner-{start}_{end}-{profile}" };
const PATH = "Planners/planner-2026-12-07_2026-12-13-a5.pdf";
const PAGES = 10;
const NOTES = 6;

const emptyRead = (cancelled = false): ReadResult => ({
  items: [],
  excerpts: new Map(),
  dailyNotesInRange: 0,
  skipped: [],
  counts: { notes: NOTES, tasks: 0, events: 0, dates: 0, excerpts: 0, ignored: { cancelled: 0, empty: 0, undated: 0, outOfRange: 0, stale: 0 } },
  cancelled,
});

/** A control that records what it is told. `cancelWhen` is looked at at every progress report and every cancel poll. */
function makeControl(): {
  control: RunControl;
  progress: RunProgress[];
  events: string[];
  cancel: () => void;
  clock: { time: number };
  yields: { count: number };
} {
  const progress: RunProgress[] = [];
  const events: string[] = [];
  const clock = { time: 0 };
  const yields = { count: 0 };
  let cancelled = false;
  const control: RunControl = {
    isCancelled: () => cancelled,
    onProgress: (p) => void progress.push(p),
    yieldNow: () => {
      yields.count++;
      return Promise.resolve();
    },
    now: () => clock.time,
    onCommit: () => void events.push("commit"),
  };
  return { control, progress, events, cancel: () => void (cancelled = true), clock, yields };
}

/** The stand-ins. `onNote(i)` runs after the reader has "read" note i of NOTES (1-based); `onStep(step)` before each checkpoint of the drawing. */
function setup(options: { onNote?: (done: number) => void; onStep?: (step: RenderStep) => void; steps?: readonly RenderStep[]; renderCost?: (step: RenderStep) => number; clock?: { time: number } } = {}) {
  const vault = memoryVault();
  const log: string[] = [];
  const hooksSeen: (ReadHooks | undefined)[] = [];
  const read = vi.fn(async (_range: unknown, hooks?: ReadHooks): Promise<ReadResult> => {
    log.push("read");
    hooksSeen.push(hooks);
    hooks?.onProgress?.(0, NOTES);
    for (let i = 1; i <= NOTES; i++) {
      if (hooks?.isCancelled?.() === true) return emptyRead(true);
      hooks?.onProgress?.(i, NOTES);
      options.onNote?.(i);
    }
    return emptyRead();
  });
  const steps: readonly RenderStep[] = options.steps ?? [
    { phase: "prepare", done: 1, total: 1 },
    ...Array.from({ length: PAGES }, (_, i): RenderStep => ({ phase: "draw", done: i + 1, total: PAGES })),
    ...Array.from({ length: 3 }, (): RenderStep => ({ phase: "save", done: 0, total: PAGES })),
    ...Array.from({ length: PAGES }, (_, i): RenderStep => ({ phase: "save", done: i + 1, total: PAGES })),
  ];
  const render = vi.fn(async (_request: PlannerRequest, _content?: PlannerContent, checkpoint?: (step: RenderStep) => void | Promise<void>): Promise<Rendered> => {
    log.push("render");
    for (const step of steps) {
      options.onStep?.(step);
      if (options.clock !== undefined && options.renderCost !== undefined) options.clock.time += options.renderCost(step);
      const wait = checkpoint?.(step);
      if (wait !== undefined) await wait;
      log.push(`${step.phase} ${step.done}`);
    }
    return { bytes: new TextEncoder().encode("%PDF planner"), pages: PAGES };
  });
  const deps = (control?: RunControl): GenerateDeps => ({ vault, ask: () => Promise.resolve("replace"), read, render, ...(control === undefined ? {} : { control }) });
  return { vault, deps, read, render, log, hooksSeen };
}

const untouched = (vault: TestVault, before: ReturnType<TestVault["snapshot"]>): void => {
  expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
};

describe("a run without a control", () => {
  it("behaves as before: the reader gets the range alone, the drawing no checkpoint, and nothing is reported", async () => {
    const s = setup();
    expect(await new Generator().run(s.deps(), PREFILLED, OUTPUT)).toMatchObject({ status: "created", path: PATH, pages: PAGES });
    expect(s.read.mock.calls[0]).toHaveLength(1);
    expect(s.render.mock.calls[0]).toHaveLength(2);
    const blank = setup();
    await new Generator().run(blank.deps(), WEEK, OUTPUT);
    expect(blank.render.mock.calls[0]).toHaveLength(1);
  });
});

describe("progress", () => {
  it("reports prepare 0 of 1 first, then each note read, then the phases of the drawing, as the control's progress", async () => {
    const s = setup();
    const c = makeControl();
    expect(await new Generator().run(s.deps(c.control), PREFILLED, OUTPUT)).toMatchObject({ status: "created" });
    const phases = c.progress.map((p) => p.phase);
    expect(c.progress[0]).toEqual({ phase: "prepare", done: 0, total: 1 });
    // The reader: 0 of 6, then 1 to 6 of 6.
    expect(c.progress.filter((p) => p.phase === "read")).toEqual(Array.from({ length: NOTES + 1 }, (_, i) => ({ phase: "read", done: i, total: NOTES })));
    // The drawing's pacer reports the phase changes (prepare, draw, save) on the way.
    const rest = phases.slice(1 + NOTES + 1);
    expect(rest).toEqual(["prepare", "draw", "save"]);
    expect(phases.indexOf("read")).toBeLessThan(phases.lastIndexOf("prepare"));
  });

  it("a blank run reports prepare, then the drawing's phases, and never reads", async () => {
    const s = setup();
    const c = makeControl();
    await new Generator().run(s.deps(c.control), WEEK, OUTPUT);
    expect(c.progress.map((p) => p.phase)).toEqual(["prepare", "prepare", "draw", "save"]);
    expect(s.read).not.toHaveBeenCalled();
  });

  it("gives the reader the control's cancel check, yield and clock, and its progress as 'read' of the notes", async () => {
    const s = setup();
    const c = makeControl();
    await new Generator().run(s.deps(c.control), PREFILLED, OUTPUT);
    const hooks = s.hooksSeen[0];
    expect(hooks).toBeDefined();
    expect(hooks?.isCancelled?.()).toBe(false);
    c.cancel();
    expect(hooks?.isCancelled?.()).toBe(true);
    c.clock.time = 42;
    expect(hooks?.now?.()).toBe(42);
    const before = c.yields.count;
    await hooks?.yieldNow?.();
    expect(c.yields.count).toBe(before + 1);
  });

  it("gives the drawing a checkpoint that yields through the control once the 16 ms budget is spent, and not before", async () => {
    const c = makeControl();
    // Every unit costs 1 ms: a yield about every 16 units.
    const s = setup({ clock: c.clock, renderCost: () => 1 });
    await new Generator().run(s.deps(c.control), WEEK, OUTPUT);
    const units = 1 + PAGES + 3 + PAGES;
    expect(SLICE_MS).toBe(16);
    expect(c.yields.count).toBe(Math.floor(units / SLICE_MS));
  });
});

describe("a cancel writes nothing and is the outcome 'cancelled'", () => {
  async function cancelledRun(s: ReturnType<typeof setup>, c: ReturnType<typeof makeControl>, run: PlannerRequest = PREFILLED): Promise<void> {
    const before = s.vault.snapshot();
    const generator = new Generator();
    const outcome = await generator.run(s.deps(c.control), run, OUTPUT);
    expect(outcome).toEqual({ status: "cancelled" });
    expect(reportOf(outcome, false).message).toBe("Planner not created (cancelled).");
    untouched(s.vault, before);
    expect(c.events).toEqual([]); // never committed
    expect(generator.busy).toBe(false);
    // The generator is free again: the next run goes through.
    const again = makeControl();
    expect(await generator.run(s.deps(again.control), run, OUTPUT)).toMatchObject({ status: "created" });
  }

  it("when the reader reports that it stopped, even if the control does not say so (the reader's own result counts)", async () => {
    const s = setup();
    s.read.mockImplementationOnce(() => Promise.resolve(emptyRead(true)));
    const before = s.vault.snapshot();
    const c = makeControl();
    expect(await new Generator().run(s.deps(c.control), PREFILLED, OUTPUT)).toEqual({ status: "cancelled" });
    expect(s.render).not.toHaveBeenCalled();
    untouched(s.vault, before);
  });

  it("at the overwrite question: nothing is read or drawn (the answer 'cancel', as before)", async () => {
    const s = setup();
    s.vault.seed(PATH, "%PDF old");
    const before = s.vault.snapshot();
    const c = makeControl();
    const outcome = await new Generator().run({ ...s.deps(c.control), ask: () => Promise.resolve("cancel") }, PREFILLED, OUTPUT);
    expect(outcome).toEqual({ status: "cancelled" });
    expect(s.read).not.toHaveBeenCalled();
    expect(s.render).not.toHaveBeenCalled();
    untouched(s.vault, before);
  });

  it("while the overwrite question was open: the run stops after the answer, before it reads or draws", async () => {
    const s = setup();
    s.vault.seed(PATH, "%PDF old");
    const before = s.vault.snapshot();
    const c = makeControl();
    const outcome = await new Generator().run(
      {
        ...s.deps(c.control),
        ask: () => {
          c.cancel();
          return Promise.resolve("replace");
        },
      },
      PREFILLED,
      OUTPUT,
    );
    expect(outcome).toEqual({ status: "cancelled" });
    expect(s.read).not.toHaveBeenCalled();
    expect(s.render).not.toHaveBeenCalled();
    untouched(s.vault, before);
  });

  it("while reading, at note 3: the reader stops at the next note, nothing is drawn", async () => {
    const c = makeControl();
    const s = setup({ onNote: (done) => done === 3 && c.cancel() });
    await cancelledRun(s, c);
    expect(s.log.slice(0, 2)).toEqual(["read", "read"]); // the first run read; the second (the free generator) too
    expect(s.render).toHaveBeenCalledTimes(1); // only the second run drew
  });

  it("after the last note was read, before the drawing: the flag is looked at between read and render", async () => {
    const c = makeControl();
    const s = setup({ onNote: (done) => done === NOTES && c.cancel() });
    const before = s.vault.snapshot();
    expect(await new Generator().run(s.deps(c.control), PREFILLED, OUTPUT)).toEqual({ status: "cancelled" });
    expect(s.render).not.toHaveBeenCalled();
    untouched(s.vault, before);
  });

  it.each([
    ["prepare (the model is built)", { phase: "prepare", done: 1, total: 1 }],
    ["drawing, page 5", { phase: "draw", done: 5, total: PAGES }],
    ["the last page drawn", { phase: "draw", done: PAGES, total: PAGES }],
    ["the save, first link", { phase: "save", done: 0, total: PAGES }],
    ["the save, page 7 flushed", { phase: "save", done: 7, total: PAGES }],
  ] as const)("in the drawing: %s (a blank and a prefilled run)", async (_name, at) => {
    for (const run of [WEEK, PREFILLED]) {
      const c = makeControl();
      const s = setup({ onStep: (step) => step.phase === at.phase && step.done === at.done && c.cancel() });
      await cancelledRun(s, c, run);
    }
  });

  it("stops the drawing at the unit after the flag flips: no later unit runs", async () => {
    const c = makeControl();
    const s = setup({ onStep: (step) => step.phase === "draw" && step.done === 5 && c.cancel() });
    await new Generator().run(s.deps(c.control), WEEK, OUTPUT);
    expect(s.log).toContain("draw 4");
    expect(s.log).not.toContain("draw 5");
    expect(s.log).not.toContain("draw 6");
  });

  it("when the drawing has finished but the flag was set at its last step: the last look before the commit sees it", async () => {
    const c = makeControl();
    // The drawing ignores the flag (a stand-in that never calls its checkpoint): only the run's own last check can stop it.
    const s = setup({ steps: [] });
    const before = s.vault.snapshot();
    s.render.mockImplementationOnce(() => {
      c.cancel();
      return Promise.resolve({ bytes: new Uint8Array([1]), pages: 1 });
    });
    expect(await new Generator().run(s.deps(c.control), WEEK, OUTPUT)).toEqual({ status: "cancelled" });
    expect(c.events).toEqual([]);
    untouched(s.vault, before);
  });

  it("a CancelledError from the drawing is 'cancelled' and never an error notice", async () => {
    const s = setup();
    s.render.mockRejectedValueOnce(new CancelledError());
    const outcome = await new Generator().run(s.deps(makeControl().control), WEEK, OUTPUT);
    expect(outcome).toEqual({ status: "cancelled" });
    expect(reportOf(outcome, false).message).not.toContain("Could not");
  });

  it("any other failure with a control is still 'failed', and a RangeError is still 'too large'", async () => {
    const s = setup();
    s.render.mockRejectedValueOnce(new Error("the drawing broke"));
    expect(await new Generator().run(s.deps(makeControl().control), WEEK, OUTPUT)).toEqual({ status: "failed", message: "the drawing broke" });
    s.render.mockRejectedValueOnce(new RangeError("Array buffer allocation failed"));
    const outcome = await new Generator().run(s.deps(makeControl().control), WEEK, OUTPUT);
    expect(outcome.status).toBe("failed");
    expect(reportOf(outcome, false).message).toContain("too large");
  });
});

describe("the commit", () => {
  it("is called once, after the drawing and before the file exists, and the file is written", async () => {
    const s = setup();
    const c = makeControl();
    let existedAtCommit: boolean | undefined;
    const control: RunControl = {
      ...c.control,
      onCommit: () => {
        existedAtCommit = s.vault.read(PATH) !== null;
        c.control.onCommit();
      },
    };
    const outcome = await new Generator().run(s.deps(control), WEEK, OUTPUT);
    expect(outcome).toMatchObject({ status: "created", path: PATH });
    expect(existedAtCommit).toBe(false);
    expect(c.events).toEqual(["commit"]);
    expect(s.log.at(-1)).toBe(`save ${PAGES}`); // the whole drawing ran before it
    expect(new TextDecoder().decode(s.vault.read(PATH) as Uint8Array)).toBe("%PDF planner");
  });

  it("a cancel that comes after the commit is ignored: the file is written and the outcome is 'created'", async () => {
    const s = setup();
    const c = makeControl();
    const control: RunControl = {
      ...c.control,
      onCommit: () => {
        c.control.onCommit();
        c.cancel(); // the user presses Cancel at the very moment of the commit
      },
    };
    const outcome = await new Generator().run(s.deps(control), WEEK, OUTPUT);
    expect(outcome).toMatchObject({ status: "created", path: PATH, pages: PAGES });
    expect(s.vault.read(PATH)).not.toBeNull();
    expect(reportOf(outcome, false).message).toContain("Planner created");
  });

  it("is not called when the run is cancelled, and not when the drawing fails", async () => {
    const s = setup();
    const c = makeControl();
    s.render.mockRejectedValueOnce(new Error("broke"));
    await new Generator().run(s.deps(c.control), WEEK, OUTPUT);
    expect(c.events).toEqual([]);
  });
});
