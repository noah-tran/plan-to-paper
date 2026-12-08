// The controller of the progress window on a simulated clock: no window before 500 ms (so a quick run never shows one), the window
// with the latest state when the wait is over, redraws spaced by 50 ms except a new phase, the close at the commit or the end, and the
// cancel flag that the run polls. No timer of the real runtime is used.
import { describe, expect, it } from "vitest";
import type { RunProgress } from "../generate";
import { RENDER_EVERY_MS, SHOW_AFTER_MS, createProgressController, type ProgressWindow } from "./progress";

/** A clock and a timer list that only move when the test says so. */
function simulation() {
  let time = 1000;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const log: string[] = [];
  const windows: { renders: RunProgress[]; closes: number; onCancel: () => void }[] = [];
  const advance = (ms: number): void => {
    const end = time + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      timers.delete(due[0]);
      time = Math.max(time, due[1].at);
      due[1].callback();
    }
    time = end;
  };
  const controller = createProgressController({
    now: () => time,
    setTimer: (callback, ms) => {
      const id = nextId++;
      timers.set(id, { at: time + ms, callback });
      log.push(`set ${ms}`);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
      log.push("clear");
    },
    openWindow: (onCancel) => {
      const record = { renders: [] as RunProgress[], closes: 0, onCancel };
      windows.push(record);
      const window: ProgressWindow = {
        render: (progress) => record.renders.push(progress),
        close: () => void record.closes++,
      };
      return window;
    },
  });
  return { controller, advance, windows, log, pending: () => timers.size };
}

const draw = (done: number, total = 431): RunProgress => ({ phase: "draw", done, total });

describe("when the window opens", () => {
  it("does not open before 500 ms, and opens once the time is over, with the latest state", () => {
    const { controller, advance, windows } = simulation();
    controller.onProgress({ phase: "prepare", done: 0, total: 1 });
    advance(SHOW_AFTER_MS - 1);
    expect(windows).toHaveLength(0);
    controller.onProgress(draw(7));
    controller.onProgress(draw(8));
    expect(windows).toHaveLength(0);
    advance(1);
    expect(windows).toHaveLength(1);
    expect(windows[0]?.renders).toEqual([draw(8)]);
  });

  it("waits for the first report: no timer before it, and one timer for the whole run", () => {
    const { controller, log, pending } = simulation();
    expect(pending()).toBe(0);
    controller.onProgress(draw(1));
    controller.onProgress(draw(2));
    controller.onProgress(draw(3));
    expect(log).toEqual(["set 500"]);
    expect(pending()).toBe(1);
  });

  it("counts the 500 ms from the first report, not from the creation of the controller", () => {
    const { controller, advance, windows } = simulation();
    advance(10_000);
    controller.onProgress(draw(1));
    advance(499);
    expect(windows).toHaveLength(0);
    advance(1);
    expect(windows).toHaveLength(1);
  });

  it("never opens a window for a run that is committed before 500 ms, and takes the timer down", () => {
    const { controller, advance, windows, pending, log } = simulation();
    controller.onProgress({ phase: "prepare", done: 0, total: 1 });
    controller.onProgress(draw(5, 11));
    advance(300);
    controller.onCommit();
    expect(pending()).toBe(0);
    expect(log).toEqual(["set 500", "clear"]);
    advance(10_000);
    expect(windows).toHaveLength(0);
  });

  it("never opens a window for a run that ends before 500 ms without a commit (cancelled or failed)", () => {
    const { controller, advance, windows, pending } = simulation();
    controller.onProgress(draw(1));
    advance(100);
    controller.end();
    expect(pending()).toBe(0);
    advance(10_000);
    expect(windows).toHaveLength(0);
  });

  it("does not open when the wait is over after the end, even if the timer could not be stopped", () => {
    let fire: () => void = () => undefined;
    let opens = 0;
    const controller = createProgressController({
      now: () => 0,
      setTimer: (callback) => void (fire = callback),
      clearTimer: () => undefined,
      openWindow: () => {
        opens++;
        return { render: () => undefined, close: () => undefined };
      },
    });
    controller.onProgress(draw(1));
    controller.end();
    fire();
    expect(opens).toBe(0);
  });

  it("ignores a report that comes after the end: no new timer, no window", () => {
    const { controller, advance, windows, pending } = simulation();
    controller.onProgress(draw(1));
    controller.end();
    controller.onProgress(draw(2));
    expect(pending()).toBe(0);
    advance(10_000);
    expect(windows).toHaveLength(0);
  });
});

describe("when the timer does not fire", () => {
  it("opens at the first report that comes 500 ms after the first one, draws it, and clears the timer once", () => {
    let time = 0;
    const cleared: unknown[] = [];
    const renders: RunProgress[] = [];
    let opens = 0;
    const controller = createProgressController({
      now: () => time,
      setTimer: () => 7,
      clearTimer: (timer) => void cleared.push(timer),
      openWindow: () => {
        opens++;
        return { render: (progress) => renders.push(progress), close: () => undefined };
      },
    });
    for (let i = 0; i <= 25; i++) {
      time = i * 20;
      controller.onProgress(draw(i));
      if (time < SHOW_AFTER_MS) expect(opens).toBe(0);
    }
    expect(opens).toBe(1);
    expect(renders[0]).toEqual(draw(25));
    expect(cleared).toEqual([7]);
    controller.end();
    expect(cleared).toEqual([7]);
  });

  it("does not open before 500 ms by the clock, and a late timer after the clock opened it opens nothing more", () => {
    let time = 0;
    let fire: () => void = () => undefined;
    let opens = 0;
    const controller = createProgressController({
      now: () => time,
      setTimer: (callback) => void (fire = callback),
      clearTimer: () => undefined,
      openWindow: () => {
        opens++;
        return { render: () => undefined, close: () => undefined };
      },
    });
    controller.onProgress(draw(1));
    time = SHOW_AFTER_MS - 1;
    controller.onProgress(draw(2));
    expect(opens).toBe(0);
    time = SHOW_AFTER_MS;
    controller.onProgress(draw(3));
    expect(opens).toBe(1);
    fire();
    expect(opens).toBe(1);
  });
});

describe("how often the window is redrawn", () => {
  const opened = () => {
    const sim = simulation();
    sim.controller.onProgress(draw(1));
    sim.advance(SHOW_AFTER_MS);
    return sim;
  };

  it("draws the state at the moment it opens", () => {
    const { windows } = opened();
    expect(windows[0]?.renders).toEqual([draw(1)]);
  });

  it("draws at most once every 50 ms within a phase", () => {
    const { controller, advance, windows } = opened();
    const renders = windows[0]?.renders ?? [];
    advance(RENDER_EVERY_MS - 1);
    controller.onProgress(draw(2));
    expect(renders).toHaveLength(1);
    advance(1);
    controller.onProgress(draw(3));
    expect(renders).toEqual([draw(1), draw(3)]);
    // 3,501 reports in a quick burst (the reader, 3,500 notes) are a few draws, not thousands.
    for (let i = 4; i < 3500; i++) controller.onProgress(draw(i));
    expect(renders).toEqual([draw(1), draw(3)]);
    advance(RENDER_EVERY_MS);
    controller.onProgress(draw(3500));
    expect(renders).toEqual([draw(1), draw(3), draw(3500)]);
  });

  it("measures the 50 ms from the last draw, not from the last report", () => {
    const { controller, advance, windows } = opened();
    const renders = windows[0]?.renders ?? [];
    for (let i = 0; i < 4; i++) {
      advance(20);
      controller.onProgress(draw(10 + i));
    }
    // Reports at 20, 40, 60 and 80 ms after the first draw: only the one at 60 ms is 50 ms or more after it.
    expect(renders).toEqual([draw(1), draw(12)]);
  });

  it("draws a new phase at once, even within 50 ms of the last draw", () => {
    const { controller, windows } = opened();
    const renders = windows[0]?.renders ?? [];
    controller.onProgress({ phase: "save", done: 0, total: 431 });
    expect(renders).toEqual([draw(1), { phase: "save", done: 0, total: 431 }]);
    controller.onProgress({ phase: "save", done: 1, total: 431 });
    expect(renders).toHaveLength(2);
  });

  it("draws a change of phase between two reports of the same phase, and a repeated phase is not a change", () => {
    const { controller, advance, windows } = opened();
    const renders = windows[0]?.renders ?? [];
    controller.onProgress({ phase: "read", done: 1, total: 9 });
    controller.onProgress({ phase: "read", done: 2, total: 9 });
    controller.onProgress({ phase: "prepare", done: 0, total: 1 });
    controller.onProgress({ phase: "prepare", done: 1, total: 1 });
    controller.onProgress(draw(1));
    expect(renders.map((progress) => progress.phase)).toEqual(["draw", "read", "prepare", "draw"]);
    advance(RENDER_EVERY_MS);
    controller.onProgress(draw(2));
    expect(renders).toHaveLength(5);
  });
});

describe("closing", () => {
  const opened = () => {
    const sim = simulation();
    sim.controller.onProgress(draw(1));
    sim.advance(SHOW_AFTER_MS);
    return sim;
  };

  it("closes the window at the commit, once, and stops redrawing", () => {
    const { controller, advance, windows } = opened();
    controller.onCommit();
    expect(windows[0]?.closes).toBe(1);
    advance(1000);
    controller.onProgress(draw(400));
    expect(windows[0]?.renders).toHaveLength(1);
    controller.onCommit();
    controller.end();
    expect(windows[0]?.closes).toBe(1);
  });

  it("closes the window at the end of a run that did not commit", () => {
    const { controller, windows } = opened();
    controller.end();
    expect(windows[0]?.closes).toBe(1);
  });
});

describe("cancel", () => {
  it("sets the flag that the run polls, from the window's cancel", () => {
    const { controller, advance, windows } = simulation();
    controller.onProgress(draw(1));
    expect(controller.isCancelled()).toBe(false);
    advance(SHOW_AFTER_MS);
    windows[0]?.onCancel();
    expect(controller.isCancelled()).toBe(true);
  });

  it("does not close the window itself: the run stops at its next unit and then ends it", () => {
    const { controller, advance, windows } = simulation();
    controller.onProgress(draw(1));
    advance(SHOW_AFTER_MS);
    windows[0]?.onCancel();
    expect(windows[0]?.closes).toBe(0);
    controller.end();
    expect(windows[0]?.closes).toBe(1);
  });

  it("is ignored after the commit: the flag stays false, so the file is written", () => {
    const { controller, advance } = simulation();
    controller.onProgress(draw(1));
    advance(SHOW_AFTER_MS);
    controller.onCommit();
    controller.cancel();
    expect(controller.isCancelled()).toBe(false);
  });

  it("is ignored after the end of the run, and a second cancel changes nothing", () => {
    const { controller } = simulation();
    controller.onProgress(draw(1));
    controller.end();
    controller.cancel();
    expect(controller.isCancelled()).toBe(false);
    const other = simulation();
    other.controller.cancel();
    other.controller.cancel();
    expect(other.controller.isCancelled()).toBe(true);
  });

  it("can be handed to a run control as plain functions (no `this`)", () => {
    const { controller } = simulation();
    const { isCancelled, onProgress, onCommit, cancel } = controller;
    onProgress(draw(1));
    cancel();
    expect(isCancelled()).toBe(true);
    onCommit();
  });
});

describe("the options", () => {
  it("takes another delay and another spacing", () => {
    let time = 0;
    const timers: { at: number; callback: () => void }[] = [];
    const renders: RunProgress[] = [];
    const controller = createProgressController({
      now: () => time,
      setTimer: (callback, ms) => timers.push({ at: time + ms, callback }),
      clearTimer: () => undefined,
      openWindow: () => ({ render: (progress) => renders.push(progress), close: () => undefined }),
      showAfterMs: 100,
      renderEveryMs: 10,
    });
    controller.onProgress(draw(1));
    expect(timers.map((timer) => timer.at)).toEqual([100]);
    time = 100;
    timers[0]?.callback();
    time = 109;
    controller.onProgress(draw(2));
    time = 110;
    controller.onProgress(draw(3));
    expect(renders).toEqual([draw(1), draw(3)]);
  });
});

describe("the clock fallback and the controller's age", () => {
  it("counts the clock's 500 ms from the first report, not from the creation of the controller", () => {
    // The controller may exist while the overwrite question waits for the person: only the first report starts the count.
    let time = 0;
    let opens = 0;
    const controller = createProgressController({
      now: () => time,
      setTimer: () => 1,
      clearTimer: () => undefined,
      openWindow: () => {
        opens++;
        return { render: () => undefined, close: () => undefined };
      },
    });
    time = 10_000;
    controller.onProgress({ phase: "prepare", done: 0, total: 1 });
    time = 10_499;
    controller.onProgress(draw(1, 9));
    expect(opens).toBe(0);
    time = 10_500;
    controller.onProgress(draw(2, 9));
    expect(opens).toBe(1);
  });
});
