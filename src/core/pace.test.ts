// The pacer: yields only once the slice budget is spent, reports progress on a phase change and at each yield, stops with
// a CancelledError, and measures its stretches. No timer anywhere: a fake clock that the test advances, and a yield that resolves at once.
import { describe, expect, it } from "vitest";
import { CancelledError, createPacer, type PacerOptions, type Step } from "./pace";

/** A pacer on a fake clock. `advance` is the work of a unit; `yielded` counts the yields; `cancel()` flips the cancel flag. */
function harness(overrides: Partial<PacerOptions> = {}) {
  let time = 0;
  let cancelled = false;
  const reports: { step: Step; at: number }[] = [];
  const yielded = { count: 0 };
  const pacer = createPacer({
    now: () => time,
    yieldNow: () => {
      yielded.count++;
      return Promise.resolve();
    },
    sliceMs: 16,
    isCancelled: () => cancelled,
    onProgress: (step) => void reports.push({ step, at: time }),
    ...overrides,
  });
  return {
    pacer,
    reports,
    yielded,
    advance: (ms: number) => void (time += ms),
    time: () => time,
    cancel: () => void (cancelled = true),
  };
}

const step = (phase: string, done: number, total = 100): Step => ({ phase, done, total });

describe("createPacer", () => {
  it("does not yield while the slice budget lasts, and costs no promise: the checkpoint returns undefined", () => {
    const h = harness();
    for (let i = 1; i <= 15; i++) {
      h.advance(1);
      expect(h.pacer.checkpoint(step("draw", i))).toBeUndefined();
    }
    expect(h.yielded.count).toBe(0);
    expect(h.pacer.stats.yields).toBe(0);
  });

  it("yields as soon as the budget is spent (the budget itself counts), and starts a new slice after the yield", async () => {
    const h = harness();
    h.advance(15.9);
    expect(h.pacer.checkpoint(step("draw", 1))).toBeUndefined();
    h.advance(0.1);
    const wait = h.pacer.checkpoint(step("draw", 2));
    expect(wait).toBeInstanceOf(Promise);
    await wait;
    expect(h.yielded.count).toBe(1);
    // The slice restarted at the end of the yield: another 15 ms of work do not yield again.
    h.advance(15);
    expect(h.pacer.checkpoint(step("draw", 3))).toBeUndefined();
    h.advance(1);
    await h.pacer.checkpoint(step("draw", 4));
    expect(h.yielded.count).toBe(2);
    expect(h.pacer.stats.yields).toBe(2);
  });

  it("measures the slice from the clock at the yield's end, not from when it was asked for", async () => {
    let time = 0;
    const pacer = createPacer({
      now: () => time,
      yieldNow: () => {
        time += 500; // the event loop was busy elsewhere for 500 ms
        return Promise.resolve();
      },
      sliceMs: 16,
      isCancelled: () => false,
      onProgress: () => undefined,
    });
    time = 20;
    await pacer.checkpoint(step("draw", 1));
    expect(time).toBe(520);
    expect(pacer.checkpoint(step("draw", 2))).toBeUndefined(); // a fresh slice: the wait did not count as work
    expect(pacer.stats.longestMs).toBe(20);
  });

  it("with a budget of 0 it yields at every unit", async () => {
    const h = harness({ sliceMs: 0 });
    for (let i = 1; i <= 5; i++) await h.pacer.checkpoint(step("draw", i));
    expect(h.pacer.stats.yields).toBe(5);
  });

  it("throws a CancelledError at the next checkpoint, also the very first, and before it looks at the clock or reports", () => {
    const h = harness();
    h.cancel();
    expect(() => h.pacer.checkpoint(step("prepare", 1, 1))).toThrow(CancelledError);
    expect(h.reports).toEqual([]);
    expect(h.yielded.count).toBe(0);
  });

  it("stops at the first checkpoint after the cancel flag flips, and not before", () => {
    const h = harness();
    let flag = false;
    const pacer = createPacer({ now: h.time, yieldNow: () => Promise.resolve(), sliceMs: 16, isCancelled: () => flag, onProgress: () => undefined });
    expect(pacer.checkpoint(step("draw", 1))).toBeUndefined();
    expect(pacer.checkpoint(step("draw", 2))).toBeUndefined();
    flag = true;
    expect(() => pacer.checkpoint(step("draw", 3))).toThrow(CancelledError);
  });

  it("a cancel that arrives during a yield rejects the yield's promise (no unit more is run)", async () => {
    let cancelled = false;
    let time = 0;
    const pacer = createPacer({
      now: () => time,
      yieldNow: () => {
        cancelled = true; // the user pressed Cancel while the event loop had its turn
        return Promise.resolve();
      },
      sliceMs: 16,
      isCancelled: () => cancelled,
      onProgress: () => undefined,
    });
    time = 16;
    await expect(pacer.checkpoint(step("draw", 1))).rejects.toBeInstanceOf(CancelledError);
  });

  it("a CancelledError is an Error with a name that callers can test", () => {
    const error = new CancelledError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("CancelledError");
  });

  it("reports on the first step and on every change of phase, and not on each unit of a phase", () => {
    const h = harness();
    h.pacer.checkpoint(step("prepare", 1, 1));
    for (let i = 1; i <= 3; i++) h.pacer.checkpoint(step("draw", i, 3));
    h.pacer.checkpoint(step("save", 0, 3));
    h.pacer.checkpoint(step("save", 0, 3));
    h.pacer.checkpoint(step("save", 1, 3));
    expect(h.reports.map((r) => r.step)).toEqual([step("prepare", 1, 1), step("draw", 1, 3), step("save", 0, 3)]);
  });

  it("reports at each yield with the step it yields at, once even when the phase changed on the same step", async () => {
    const h = harness();
    h.advance(1);
    h.pacer.checkpoint(step("draw", 1)); // phase change: reported
    h.advance(20);
    await h.pacer.checkpoint(step("draw", 2)); // yield: reported
    h.advance(20);
    await h.pacer.checkpoint(step("save", 0)); // phase change and yield at once: one report
    expect(h.reports.map((r) => r.step)).toEqual([step("draw", 1), step("draw", 2), step("save", 0)]);
    expect(h.reports.map((r) => r.at)).toEqual([1, 21, 41]);
  });

  it("reports before it yields, so the window shows the step that the pause is about", async () => {
    const order: string[] = [];
    let time = 0;
    const pacer = createPacer({
      now: () => time,
      yieldNow: () => {
        order.push("yield");
        return Promise.resolve();
      },
      sliceMs: 16,
      isCancelled: () => false,
      onProgress: (s) => void order.push(`report ${s.done}`),
    });
    // Step 6 opens the phase (its report is the phase change); step 7 is a plain yield inside the phase.
    time = 1;
    expect(pacer.checkpoint(step("draw", 6))).toBeUndefined();
    time = 100;
    await pacer.checkpoint(step("draw", 7));
    expect(order).toEqual(["report 6", "report 7", "yield"]);
  });

  it("records the longest stretch between yields and where it ended, and finish() counts the tail", async () => {
    const h = harness();
    h.advance(10);
    h.pacer.checkpoint(step("draw", 1));
    h.advance(10); // 20 ms since the start: yields here
    await h.pacer.checkpoint(step("draw", 2));
    h.advance(30); // a 30 ms unit alone is a longer stretch
    await h.pacer.checkpoint(step("draw", 3));
    h.advance(5);
    h.pacer.finish();
    expect(h.pacer.stats).toEqual({ yields: 2, longestMs: 30, longestAt: "draw 3/100" });
    h.advance(40);
    h.pacer.finish();
    expect(h.pacer.stats.longestMs).toBe(40);
    expect(h.pacer.stats.longestAt).toBe("draw 3/100"); // the last step that was seen
  });
});

describe("the cadence of a run on a simulated clock", () => {
  // A year like the render sees it: a page 3 ms (the index page 25 ms), a link 0.01 ms, a page flush 1 ms.
  const PAGES = 431;
  const LINKS = 10_570;
  const INDEX_MS = 25;

  async function simulate(sliceMs: number) {
    const h = harness({ sliceMs });
    const unit = async (cost: number, s: Step): Promise<void> => {
      h.advance(cost);
      const wait = h.pacer.checkpoint(s);
      if (wait !== undefined) await wait;
    };
    await unit(0, step("prepare", 1, 1));
    for (let i = 1; i <= PAGES; i++) await unit(i === 1 ? INDEX_MS : 3, step("draw", i, PAGES));
    for (let i = 1; i <= LINKS; i++) await unit(0.01, step("save", 0, PAGES));
    for (let i = 1; i <= PAGES; i++) await unit(1, step("save", i, PAGES));
    h.pacer.finish();
    return h;
  }

  it("never lets more than the budget plus the largest unit pass between two reports, and never 500 ms without one", async () => {
    const h = await simulate(16);
    const times = h.reports.map((r) => r.at);
    expect(times.length).toBeGreaterThan(40); // about 1,700 ms of work in 16 ms slices
    const gaps = times.slice(1).map((at, i) => at - (times[i] as number));
    expect(Math.max(...gaps)).toBeLessThanOrEqual(16 + INDEX_MS);
    expect(Math.max(...gaps)).toBeLessThan(500);
    // The run's end is near the last report too: no long silent tail.
    expect(h.time() - (times.at(-1) as number)).toBeLessThanOrEqual(16 + INDEX_MS);
  });

  it("measures a longest stretch within the budget plus the largest unit, and yields a few dozen times, not once per unit", async () => {
    const h = await simulate(16);
    expect(h.pacer.stats.longestMs).toBeLessThanOrEqual(16 + INDEX_MS);
    expect(h.pacer.stats.yields).toBeGreaterThan(40);
    expect(h.pacer.stats.yields).toBeLessThan(200);
    expect(h.yielded.count).toBe(h.pacer.stats.yields);
  });

  it("a larger budget gives fewer yields and a longer stretch", async () => {
    const small = await simulate(16);
    const large = await simulate(50);
    expect(large.pacer.stats.yields).toBeLessThan(small.pacer.stats.yields);
    expect(large.pacer.stats.longestMs).toBeGreaterThan(small.pacer.stats.longestMs);
    expect(large.pacer.stats.longestMs).toBeLessThanOrEqual(50 + INDEX_MS);
  });

  it("cancelled in the middle of a run: the run stops at the next unit after the flag flips", async () => {
    const h = harness();
    let drawn = 0;
    const run = async (): Promise<void> => {
      for (let i = 1; i <= PAGES; i++) {
        h.advance(3);
        if (i === 100) h.cancel();
        const wait = h.pacer.checkpoint(step("draw", i, PAGES));
        if (wait !== undefined) await wait;
        drawn = i;
      }
    };
    await expect(run()).rejects.toBeInstanceOf(CancelledError);
    expect(drawn).toBe(99);
  });
});
