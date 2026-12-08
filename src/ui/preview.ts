// The controller of the preview strip of the create dialog. It sits
// between the dialog and the drawing of the thumbnails: the dialog says what the choices are now, the controller decides when a
// thumbnail set is worth drawing (not on every key: a debounce; not twice for a choice that changes nothing on those pages), drops the
// result of a drawing that is no longer wanted, stops a drawing that is, and turns every failure into "the strip is hidden and a note
// is shown". A preview is a nicety: it never touches the generator, so it can neither hold the lock of a run nor delay one.
// No Obsidian import, no global timer: the timers, the drawing and the way the strip is told come in, so a test drives it with fake ones.
import { previewKey, previewKinds } from "../core/model/preview";
import type { PageKind, PlannerRequest } from "../core/model/types";

/** How long after the last change of the choices the thumbnails are drawn again. */
export const PREVIEW_DEBOUNCE_MS = 300;
/** How long one drawing may take before the strip is given up (a phone that is very slow, a pdf.js that never answers). */
export const PREVIEW_TIMEOUT_MS = 20_000;

/** One thumbnail: the kind of page, and what the drawing made of it (a canvas, in the dialog). */
export interface PreviewThumb<T> {
  readonly kind: PageKind;
  readonly image: T;
}

/** What the strip shows. */
export type PreviewState<T> =
  /** Nothing: the preview is switched off, or the choices cannot be generated yet (no range). */
  | { readonly status: "off" }
  /** The thumbnails are being drawn: a placeholder for each of `kinds`. */
  | { readonly status: "loading"; readonly kinds: readonly PageKind[] }
  | { readonly status: "ready"; readonly thumbs: readonly PreviewThumb<T>[] }
  /** The strip is hidden and a note says so. It stays so until the dialog is closed or the preview is switched off and on again. */
  | { readonly status: "failed" };

/** What a drawing is given: a question it asks at each unit of work, so that it can stop. */
export interface PreviewControl {
  /** True once the result is no longer wanted (the choices changed, the preview was switched off, the dialog closed, or it took too long). */
  readonly isCancelled: () => boolean;
}

export interface PreviewControllerOptions<T> {
  /**
   * Draws the thumbnails of the request. It should poll `control.isCancelled()` and stop (by throwing, which is ignored for a drawing that
   * is no longer wanted); whatever it returns or throws after that is dropped. A throw for a drawing that is still wanted is a failure.
   */
  readonly render: (request: PlannerRequest, control: PreviewControl) => Promise<readonly PreviewThumb<T>[]>;
  /** Told each time the state changes. Never called after `close()`. */
  readonly onChange: (state: PreviewState<T>) => void;
  /** Starts a timer, like `setTimeout`. */
  readonly setTimer: (callback: () => void, ms: number) => unknown;
  /** Stops a timer that `setTimer` returned, like `clearTimeout`. */
  readonly clearTimer: (timer: unknown) => void;
  /** Default `PREVIEW_DEBOUNCE_MS`. */
  readonly debounceMs?: number;
  /** Default `PREVIEW_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
}

/** What the dialog knows now: whether the preview is on, and the request of the choices when they can be generated. */
export interface PreviewInput {
  readonly enabled: boolean;
  readonly request: PlannerRequest | undefined;
}

export interface PreviewController<T> {
  /** The choices (or the switch) changed, or are as they were: call it after every change, it does nothing when nothing that the preview shows is different. */
  readonly update: (input: PreviewInput) => void;
  /** The dialog is over (Generate, Cancel or any other way of closing): the drawing in progress is stopped and nothing more is drawn or reported. */
  readonly close: () => void;
  readonly state: () => PreviewState<T>;
}

export function createPreviewController<T>(options: PreviewControllerOptions<T>): PreviewController<T> {
  const { render, onChange, setTimer, clearTimer } = options;
  const debounceMs = options.debounceMs ?? PREVIEW_DEBOUNCE_MS;
  const timeoutMs = options.timeoutMs ?? PREVIEW_TIMEOUT_MS;

  let state: PreviewState<T> = { status: "off" };
  let closed = false;
  /** Names the drawing that is wanted: a drawing whose number is not this one is stale (its result is dropped and `isCancelled` says so). */
  let wanted = 0;
  /** The key of the choices that the state (loading or ready) is for. */
  let shownKey: string | undefined;
  let debounce: unknown;
  let watchdog: unknown;

  const stopTimers = (): void => {
    if (debounce !== undefined) clearTimer(debounce);
    if (watchdog !== undefined) clearTimer(watchdog);
    debounce = undefined;
    watchdog = undefined;
  };
  const show = (next: PreviewState<T>): void => {
    state = next;
    if (!closed) onChange(next);
  };
  /** What is wanted from now on is another drawing (or none): the one that is going gets the answer "cancelled" and its result is dropped. */
  const drop = (): void => {
    wanted++;
    stopTimers();
  };

  const start = (request: PlannerRequest): void => {
    debounce = undefined;
    const mine = ++wanted;
    const control: PreviewControl = { isCancelled: () => closed || mine !== wanted };
    watchdog = setTimer(() => {
      watchdog = undefined;
      if (mine !== wanted) return;
      // Too slow: the drawing is told to stop, and the strip gives way to the note.
      drop();
      show({ status: "failed" });
    }, timeoutMs);
    // A drawing may throw before its first await, or return something that is not a promise: either way it is a failure of this drawing.
    const done = new Promise<readonly PreviewThumb<T>[]>((resolve) => resolve(render(request, control)));
    done.then(
      (thumbs) => {
        if (mine !== wanted) return;
        stopTimers();
        show({ status: "ready", thumbs });
      },
      () => {
        if (mine !== wanted) return;
        stopTimers();
        show({ status: "failed" });
      },
    );
  };

  return {
    update({ enabled, request }) {
      if (closed) return;
      if (!enabled) {
        // Switched off: everything is forgotten, including a failure, so that switching on again tries again.
        drop();
        shownKey = undefined;
        if (state.status !== "off") show({ status: "off" });
        return;
      }
      // A failure is for the rest of the dialog: it comes from the device (no pdf.js, a part that does not load, a device too slow), and
      // trying again at every key would wait for the same failure again. Switching the preview off and on is the retry.
      if (state.status === "failed") return;
      if (request === undefined) {
        drop();
        shownKey = undefined;
        if (state.status !== "off") show({ status: "off" });
        return;
      }
      const key = previewKey(request);
      if (key === shownKey) return;
      shownKey = key;
      drop();
      show({ status: "loading", kinds: previewKinds(request.extraPages.count) });
      debounce = setTimer(() => start(request), debounceMs);
    },
    close() {
      if (closed) return;
      drop();
      closed = true;
    },
    state: () => state,
  };
}
