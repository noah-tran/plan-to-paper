// The controller of the progress window (the progress modal appears only if generation exceeds 500 ms). It sits between
// a run and its window: the run reports progress, the controller decides when the window opens, how often it is redrawn and when it
// goes, and it holds the cancel flag that the run polls. No Obsidian import, no global timer and no clock of its own: the clock, the
// timer functions and the window come in, so a test drives it with a simulated clock.
import type { RunProgress } from "../generate";

/** How long a run goes without a window: a quick run (a week) finishes first and nothing flashes. */
export const SHOW_AFTER_MS = 500;
/** The least time between two redraws of the window: the reader reports after every note, and a redraw per note would be a cost of its own. */
export const RENDER_EVERY_MS = 50;

/** The window as the controller sees it. */
export interface ProgressWindow {
  /** Shows this report. Called when the window opens and then when the controller redraws it. */
  render(progress: RunProgress): void;
  /** Closes the window because the run is over. This is not a cancel. A window that the user closed already ignores it. */
  close(): void;
}

export interface ProgressControllerOptions {
  /** A monotonic clock in milliseconds. */
  readonly now: () => number;
  /** Starts a timer, like `setTimeout`. */
  readonly setTimer: (callback: () => void, ms: number) => unknown;
  /** Stops a timer that `setTimer` returned, like `clearTimeout`. */
  readonly clearTimer: (timer: unknown) => void;
  /** Opens the window. `onCancel` is what the window calls when the user cancels (the button, Escape, the X or a click outside). */
  readonly openWindow: (onCancel: () => void) => ProgressWindow;
  /** Default `SHOW_AFTER_MS`. */
  readonly showAfterMs?: number;
  /** Default `RENDER_EVERY_MS`. */
  readonly renderEveryMs?: number;
}

/** The functions are arrows, so a run control can take them as they are (`isCancelled`, `onProgress` and `onCommit` are the names of `RunControl`). */
export interface ProgressController {
  /** True once the user has cancelled (and the run was not over yet). */
  readonly isCancelled: () => boolean;
  /** The run says what it has finished. The first report starts the wait for the window; later ones redraw it (see `renderEveryMs`). */
  readonly onProgress: (progress: RunProgress) => void;
  /** The point of no return, right before the file is written: the window closes now and a cancel is too late. */
  readonly onCommit: () => void;
  /** The run is over without a commit (it was cancelled or it failed): the window closes. Does nothing after `onCommit`. */
  readonly end: () => void;
  /** The user cancelled. Does nothing once the run is committed or over. */
  readonly cancel: () => void;
}

export function createProgressController(options: ProgressControllerOptions): ProgressController {
  const { now, setTimer, clearTimer, openWindow } = options;
  const showAfterMs = options.showAfterMs ?? SHOW_AFTER_MS;
  const renderEveryMs = options.renderEveryMs ?? RENDER_EVERY_MS;

  let latest: RunProgress | undefined;
  let timer: unknown;
  let armed = false;
  let startedAt = 0;
  let shown: ProgressWindow | undefined;
  let lastRenderAt = 0;
  let lastRenderedPhase: RunProgress["phase"] | undefined;
  let cancelled = false;
  let over = false;

  const draw = (progress: RunProgress): void => {
    lastRenderAt = now();
    lastRenderedPhase = progress.phase;
    shown?.render(progress);
  };

  const open = (): void => {
    armed = false;
    if (over || shown !== undefined || latest === undefined) return;
    shown = openWindow(cancel);
    draw(latest);
  };

  /** The user's cancel only sets the flag: the run notices it at its next unit and ends the window itself. */
  function cancel(): void {
    if (over) return;
    cancelled = true;
  }

  const finish = (): void => {
    if (over) return;
    over = true;
    if (armed) clearTimer(timer);
    armed = false;
    shown?.close();
    shown = undefined;
  };

  return {
    isCancelled: () => cancelled,
    onProgress(progress) {
      if (over) return;
      latest = progress;
      if (shown === undefined) {
        if (!armed) {
          armed = true;
          startedAt = now();
          timer = setTimer(open, showAfterMs);
        } else if (now() - startedAt >= showAfterMs) {
          // The timer is late or never fires (a run that keeps the event loop busy with messages can starve it): the clock decides too.
          clearTimer(timer);
          open();
        }
        return;
      }
      // A new phase is drawn at once (it is rare and it is what the person is waiting to see); within a phase the redraws are spaced.
      if (progress.phase !== lastRenderedPhase || now() - lastRenderAt >= renderEveryMs) draw(progress);
    },
    onCommit: finish,
    end: finish,
    cancel,
  };
}
