// The controller of the preview strip: placeholders at once and a drawing a
// debounce later, a drawing for the latest choices only (the result of an older one is dropped and the older one is told to stop), no
// new drawing for a change that shows nothing, a close that stops everything, and every failure (a throw, a rejection, no answer in time)
// turned into a hidden strip with a note that stays until the preview is switched off and on. Fake timers and a drawing that the test settles.
import { describe, expect, it } from "vitest";
import { request } from "../core/model/test/support";
import type { PageKind, PlannerRequest } from "../core/model/types";
import { createPreviewController, PREVIEW_DEBOUNCE_MS, PREVIEW_TIMEOUT_MS, type PreviewControl, type PreviewState, type PreviewThumb } from "./preview";

type Image = { readonly name: string };
const thumbs = (name: string, kinds: readonly PageKind[] = ["index", "month", "week", "day"]): PreviewThumb<Image>[] => kinds.map((kind) => ({ kind, image: { name: `${name}:${kind}` } }));

function setup(options: { debounceMs?: number; timeoutMs?: number } = {}) {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const states: PreviewState<Image>[] = [];
  const draws: { request: PlannerRequest; control: PreviewControl; resolve: (thumbs: readonly PreviewThumb<Image>[]) => void; reject: (error: unknown) => void }[] = [];
  let render: (request: PlannerRequest, control: PreviewControl) => Promise<readonly PreviewThumb<Image>[]> = (request, control) =>
    new Promise((resolve, reject) => void draws.push({ request, control, resolve, reject }));
  const controller = createPreviewController<Image>({
    render: (req, control) => render(req, control),
    onChange: (state) => void states.push(state),
    setTimer: (callback, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimer: (timer) => void timers.delete(timer as number),
    ...options,
  });
  /** Moves the clock and runs the timers that fall due, in order. */
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].callback();
    }
    now = end;
  };
  /** Lets the promise callbacks of the controller run. */
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  return {
    controller,
    states,
    draws,
    timers,
    advance,
    settle,
    setRender(next: typeof render) {
      render = next;
    },
    last: () => states.at(-1),
  };
}

const week = (changes: Partial<PlannerRequest> = {}): PlannerRequest => request({ range: { start: "2026-12-07", end: "2026-12-13" }, ...changes });
const ON = (req: PlannerRequest | undefined) => ({ enabled: true, request: req });

describe("the preview controller", () => {
  it("starts off, and stays off while the preview is switched off or the choices cannot be generated", () => {
    const t = setup();
    expect(t.controller.state()).toEqual({ status: "off" });
    t.controller.update({ enabled: false, request: week() });
    t.controller.update(ON(undefined));
    expect(t.states).toEqual([]);
    expect(t.timers.size).toBe(0);
    expect(t.draws).toHaveLength(0);
  });

  it("shows a placeholder for each kind at once, and draws only after the debounce", () => {
    const t = setup();
    t.controller.update(ON(week()));
    expect(t.last()).toEqual({ status: "loading", kinds: ["index", "month", "week", "day"] });
    t.advance(PREVIEW_DEBOUNCE_MS - 1);
    expect(t.draws).toHaveLength(0);
    t.advance(1);
    expect(t.draws).toHaveLength(1);
    expect(t.draws[0]?.request.range).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });

  it("has a placeholder for the extra page when there are extra pages", () => {
    const t = setup();
    t.controller.update(ON(week({ extraPages: { kind: "lined", after: "day", count: 2 } })));
    expect(t.last()).toEqual({ status: "loading", kinds: ["index", "month", "week", "day", "extra"] });
  });

  it("shows the thumbnails when the drawing ends", async () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.draws[0]?.resolve(thumbs("a"));
    await t.settle();
    expect(t.last()).toEqual({ status: "ready", thumbs: thumbs("a") });
    expect(t.controller.state()).toEqual({ status: "ready", thumbs: thumbs("a") });
    expect(t.timers.size).toBe(0);
  });

  it("draws once for a burst of changes, for the last choices", () => {
    const t = setup();
    for (const end of ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"]) {
      t.controller.update(ON(week({ range: { start: "2026-12-07", end } })));
      t.advance(PREVIEW_DEBOUNCE_MS - 50);
    }
    expect(t.draws).toHaveLength(0);
    t.advance(50);
    expect(t.draws).toHaveLength(1);
    expect(t.draws[0]?.request.range.end).toBe("2026-12-16");
  });

  it("does not draw again for a change that shows nothing: the mode, the daily-note folder, a larger extra page count", async () => {
    const t = setup();
    t.controller.update(ON(week({ extraPages: { kind: "lined", after: "day", count: 1 } })));
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.draws[0]?.resolve(thumbs("a", ["index", "month", "week", "day", "extra"]));
    await t.settle();
    const before = t.states.length;
    t.controller.update(ON(week({ mode: "prefilled", extraPages: { kind: "lined", after: "day", count: 1 } })));
    t.controller.update(ON(week({ extraPages: { kind: "lined", after: "day", count: 5 }, dailyNoteLink: { enabled: true, vault: "Test Vault", pathFor: (d) => `Journal/${d}.md` } })));
    t.advance(PREVIEW_DEBOUNCE_MS * 3);
    expect(t.states).toHaveLength(before);
    expect(t.draws).toHaveLength(1);
    expect(t.controller.state().status).toBe("ready");
  });

  it("does not draw again while the same choices are being drawn", () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    expect(t.draws).toHaveLength(1);
  });

  it("drops the result of an older drawing, and tells it to stop, when the choices changed meanwhile", async () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    const first = t.draws[0];
    expect(first?.control.isCancelled()).toBe(false);

    t.controller.update(ON(week({ profile: "a4" })));
    expect(first?.control.isCancelled()).toBe(true);
    expect(t.last()).toEqual({ status: "loading", kinds: ["index", "month", "week", "day"] });
    first?.resolve(thumbs("old"));
    await t.settle();
    // The old result is not shown: still placeholders for the new choices.
    expect(t.controller.state().status).toBe("loading");

    t.advance(PREVIEW_DEBOUNCE_MS);
    expect(t.draws).toHaveLength(2);
    expect(t.draws[1]?.control.isCancelled()).toBe(false);
    expect(t.draws[1]?.request.profile).toBe("a4");
    t.draws[1]?.resolve(thumbs("new"));
    await t.settle();
    expect(t.controller.state()).toEqual({ status: "ready", thumbs: thumbs("new") });
  });

  it("drops the failure of an older drawing too, and the result that arrives after a newer one", async () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.controller.update(ON(week({ leftHanded: true })));
    t.draws[0]?.reject(new Error("cancelled by the controller"));
    await t.settle();
    expect(t.controller.state().status).toBe("loading");
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.draws[1]?.resolve(thumbs("b"));
    t.controller.update(ON(week({ leftHanded: false })));
    await t.settle();
    // The result of the second drawing came after the choices changed again: it is not shown.
    expect(t.controller.state().status).toBe("loading");
  });

  it("goes back to placeholders when the choices change after a result, and shows no stale thumbnail", async () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.draws[0]?.resolve(thumbs("a"));
    await t.settle();
    t.controller.update(ON(week({ orientation: "landscape" })));
    expect(t.last()).toEqual({ status: "loading", kinds: ["index", "month", "week", "day"] });
  });

  it("stops a drawing and clears the strip when the choices cannot be generated, and draws again when they can", async () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.controller.update(ON(undefined));
    expect(t.draws[0]?.control.isCancelled()).toBe(true);
    expect(t.last()).toEqual({ status: "off" });
    t.draws[0]?.resolve(thumbs("a"));
    await t.settle();
    expect(t.last()).toEqual({ status: "off" });
    // The same choices again: the strip was cleared, so they are drawn.
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    expect(t.draws).toHaveLength(2);
  });

  it("cancels the debounce when the choices cannot be generated before it ends", () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.controller.update(ON(undefined));
    t.advance(PREVIEW_DEBOUNCE_MS * 2);
    expect(t.draws).toHaveLength(0);
  });

  it("stops everything when the preview is switched off, and draws again when it is switched on", async () => {
    const t = setup();
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    t.controller.update({ enabled: false, request: week() });
    expect(t.draws[0]?.control.isCancelled()).toBe(true);
    expect(t.last()).toEqual({ status: "off" });
    t.draws[0]?.resolve(thumbs("a"));
    await t.settle();
    expect(t.last()).toEqual({ status: "off" });
    t.controller.update(ON(week()));
    t.advance(PREVIEW_DEBOUNCE_MS);
    expect(t.draws).toHaveLength(2);
  });

  describe("when the dialog closes (Generate, Cancel or any other way)", () => {
    it("tells the drawing in progress to stop, drops its result and reports nothing more", async () => {
      const t = setup();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      const reported = t.states.length;
      t.controller.close();
      expect(t.draws[0]?.control.isCancelled()).toBe(true);
      t.draws[0]?.resolve(thumbs("a"));
      await t.settle();
      expect(t.states).toHaveLength(reported);
      expect(t.timers.size).toBe(0);
    });

    it("clears the timers, so that a debounce that was waiting never starts a drawing", () => {
      const t = setup();
      t.controller.update(ON(week()));
      expect(t.timers.size).toBe(1);
      t.controller.close();
      expect(t.timers.size).toBe(0);
      t.advance(PREVIEW_DEBOUNCE_MS * 2);
      expect(t.draws).toHaveLength(0);
    });

    it("ignores every later change, and a second close", async () => {
      const t = setup();
      t.controller.close();
      t.controller.close();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS * 2);
      expect(t.draws).toHaveLength(0);
      expect(t.states).toEqual([]);
    });

    it("drops a failure that arrives after the close, without a note", async () => {
      const t = setup();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      const reported = t.states.length;
      t.controller.close();
      t.draws[0]?.reject(new Error("late"));
      await t.settle();
      expect(t.states).toHaveLength(reported);
    });
  });

  describe("when the preview cannot be drawn", () => {
    it("hides the strip and shows the note when the drawing rejects", async () => {
      const t = setup();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      t.draws[0]?.reject(new Error("pdf.js is not available"));
      await t.settle();
      expect(t.last()).toEqual({ status: "failed" });
      expect(t.timers.size).toBe(0);
    });

    it("treats a drawing that throws at once, before it returns a promise, as a failure", async () => {
      const t = setup();
      t.setRender(() => {
        throw new Error("no canvas");
      });
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      await t.settle();
      expect(t.last()).toEqual({ status: "failed" });
    });

    it("gives up when the drawing does not answer in time: it is told to stop and a late result is dropped", async () => {
      const t = setup();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      t.advance(PREVIEW_TIMEOUT_MS - 1);
      expect(t.controller.state().status).toBe("loading");
      t.advance(1);
      expect(t.last()).toEqual({ status: "failed" });
      expect(t.draws[0]?.control.isCancelled()).toBe(true);
      t.draws[0]?.resolve(thumbs("late"));
      await t.settle();
      expect(t.last()).toEqual({ status: "failed" });
    });

    it("counts the time from the start of the drawing, not from the first change, and stops counting when it ends", async () => {
      const t = setup({ timeoutMs: 1000, debounceMs: 100 });
      t.controller.update(ON(week()));
      t.advance(100);
      t.advance(900);
      expect(t.controller.state().status).toBe("loading");
      t.advance(100);
      expect(t.controller.state().status).toBe("failed");

      const u = setup({ timeoutMs: 1000, debounceMs: 100 });
      u.controller.update(ON(week()));
      u.advance(100);
      u.draws[0]?.resolve(thumbs("a"));
      await u.settle();
      u.advance(5000);
      expect(u.controller.state().status).toBe("ready");
    });

    it("keeps the note for the rest of the dialog: a change of the choices draws nothing and the note stays", async () => {
      const t = setup();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      t.draws[0]?.reject(new Error("no pdf.js"));
      await t.settle();
      const reported = t.states.length;
      t.controller.update(ON(week({ profile: "a4" })));
      t.controller.update(ON(undefined));
      t.advance(PREVIEW_DEBOUNCE_MS * 3);
      expect(t.draws).toHaveLength(1);
      expect(t.states).toHaveLength(reported);
      expect(t.controller.state()).toEqual({ status: "failed" });
    });

    it("tries again when the preview is switched off and on", async () => {
      const t = setup();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      t.draws[0]?.reject(new Error("no pdf.js"));
      await t.settle();
      t.controller.update({ enabled: false, request: week() });
      expect(t.last()).toEqual({ status: "off" });
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      expect(t.draws).toHaveLength(2);
      t.draws[1]?.resolve(thumbs("b"));
      await t.settle();
      expect(t.last()).toEqual({ status: "ready", thumbs: thumbs("b") });
    });

    it("keeps a failure of the drawing for the choices that are gone from showing as a note: only the latest drawing counts", async () => {
      const t = setup();
      t.controller.update(ON(week()));
      t.advance(PREVIEW_DEBOUNCE_MS);
      t.controller.update(ON(week({ profile: "a4" })));
      t.draws[0]?.reject(new Error("stale"));
      await t.settle();
      expect(t.controller.state().status).toBe("loading");
    });
  });
});
