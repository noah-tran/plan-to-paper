// The pacer of a long run: turns "a unit of work is done" into "keep going", "let the event loop breathe" or "stop".
// It owns no timer and no global: the clock, the yield, the cancel check and the progress report come in, so the core stays pure
// (no Obsidian, no Node, no `performance`, no `setTimeout`) and a test drives it with a fake clock.

/** What a long run has finished: `done` of `total` units of a `phase` (the caller names the phases). */
export interface Step {
  readonly phase: string;
  readonly done: number;
  readonly total: number;
}

/** Thrown at a checkpoint when the run was cancelled. A cancel is an outcome, not a failure: callers catch it by class. */
export class CancelledError extends Error {
  constructor() {
    super("The run was cancelled.");
    this.name = "CancelledError";
  }
}

/** What the pacer measured: the number of yields and the longest stretch of work between two yields (and where it ended). */
export interface PaceStats {
  /** How many times the run gave the event loop a turn. */
  yields: number;
  /** The longest stretch of work between two yields (or the start and the first), in the clock's milliseconds. */
  longestMs: number;
  /** The step at which the longest stretch ended, as "phase done/total"; "" before any stretch has ended. */
  longestAt: string;
}

/** `S` is the step type of the run (a `Step` with a narrower `phase`, say): `checkpoint` takes it and `onProgress` gets it back. */
export interface PacerOptions<S extends Step = Step> {
  /** A monotonic clock in milliseconds. */
  readonly now: () => number;
  /** Gives the event loop a turn; resolves in a later task. */
  readonly yieldNow: () => Promise<void>;
  /** The work budget between two yields, in milliseconds (16: one frame at 60 Hz). */
  readonly sliceMs: number;
  /** Polled at every checkpoint (and again after a yield): true stops the run with a `CancelledError`. */
  readonly isCancelled: () => boolean;
  /** Told the step when the phase changes and each time the run is about to yield, so a window can show it. */
  readonly onProgress: (step: S) => void;
}

export interface Pacer<S extends Step = Step> {
  /**
   * Call it after each unit of work. Throws `CancelledError` when the run was cancelled. Returns `undefined` while the slice
   * budget lasts (so a unit that does not yield costs no microtask), and a promise once it is spent: the promise resolves after
   * the yield and rejects with a `CancelledError` when the run was cancelled meanwhile.
   */
  readonly checkpoint: (step: S) => Promise<void> | undefined;
  /** Ends the run: counts the last stretch (the tail after the final yield) into the stats. */
  readonly finish: () => void;
  readonly stats: Readonly<PaceStats>;
}

const label = (step: Step): string => `${step.phase} ${step.done}/${step.total}`;

export function createPacer<S extends Step = Step>(options: PacerOptions<S>): Pacer<S> {
  const { now, yieldNow, sliceMs, isCancelled, onProgress } = options;
  const stats: PaceStats = { yields: 0, longestMs: 0, longestAt: "" };
  let sliceStart = now();
  let lastPhase: string | undefined;
  let lastStep: S | undefined;

  const record = (end: number, step: Step | undefined): void => {
    const stretch = end - sliceStart;
    if (stretch > stats.longestMs) {
      stats.longestMs = stretch;
      stats.longestAt = step === undefined ? "" : label(step);
    }
  };

  return {
    stats,
    checkpoint(step) {
      if (isCancelled()) throw new CancelledError();
      lastStep = step;
      let reported = false;
      if (step.phase !== lastPhase) {
        lastPhase = step.phase;
        onProgress(step);
        reported = true;
      }
      const t = now();
      if (t - sliceStart < sliceMs) return undefined;
      record(t, step);
      stats.yields++;
      if (!reported) onProgress(step);
      return yieldNow().then(() => {
        sliceStart = now();
        if (isCancelled()) throw new CancelledError();
      });
    },
    finish() {
      record(now(), lastStep);
      sliceStart = now();
    },
  };
}
