// One run of "create a planner", shared by the create dialog and the quick commands:
// where the file goes, the overwrite question (nothing is drawn or written before the user answers), the reading of the vault
// (prefilled mode only), the drawing, the write. In that order: plan, ask, read, render, write.
// Pure: the vault, the question, the reading and the drawing are passed in, so that it is unit tested without Obsidian and the same
// code serves the dialog and both quick commands. One run at a time (`Generator`): a second one is refused until the first ends.
//
// The vault reader is passed in (`read`), and the time rule is applied to what it returns (src/vault/placement.ts) before
// it is given to the drawing. A blank run never reads and calls `render` with the request alone.
//
// The drawing is passed in (`render`) because src/main.ts loads it on first use: PDFKit and the font bytes are not part of
// Obsidian's startup.
//
// Long runs: an optional `control` lets the caller pace the run, show its progress and cancel it. The reader and
// the drawing give the event loop a turn now and then through `control.yieldNow`, report what they have done through
// `control.onProgress`, and stop at the next unit of work once `control.isCancelled()` is true; a stopped run is the outcome
// "cancelled" and writes nothing. Right before the write the run calls `control.onCommit()`: from there a cancel has no effect and the
// file is written (there is no cancel during the final write: undoing a write would mean deleting a file). Without a control a run
// behaves as it did before: it never yields, reports nothing and cannot be cancelled.
import { strings } from "./core/i18n";
import type { DateRange } from "./core/model/dates";
import type { PlannerContent, PlannerRequest } from "./core/model/types";
import { CancelledError, createPacer } from "./core/pace";
import type { RenderStep } from "./render/planner-pdf";
import { rangeKindOf } from "./ui/create-form";
import type { OverwriteInfo } from "./ui/overwrite-text";
import { planOutput, resolveConflict, writeOutput, type ConflictChoice, type OutputSettings, type OutputVault } from "./vault/output";
import { failureText, successExtras } from "./vault/output-notices";
import { plannerContentOf } from "./vault/placement";
import type { ReadOptions, ReadResult, SkippedNote } from "./vault/reader";

/** The work budget between two yields of the drawing, in milliseconds: one frame at 60 Hz. */
export const SLICE_MS = 16;

/** What a run has finished: `done` of `total` units of a phase (notes read, pages drawn, pages saved). `prepare` is 0 or 1 of 1. */
export interface RunProgress {
  readonly phase: "prepare" | "read" | "draw" | "save";
  readonly done: number;
  readonly total: number;
}

/** How a caller paces, shows and cancels a run. Every function is the caller's: this file has no timer, no clock and no window. */
export interface RunControl {
  /** Polled at every unit of work (a note, a page, a link, a page flush) and before the write: true stops the run, which writes nothing. */
  readonly isCancelled: () => boolean;
  /** Told what the run has finished: at the start of each phase and when the run gives the event loop a turn (the reader: after each note). */
  readonly onProgress: (progress: RunProgress) => void;
  /** Gives the event loop a turn; resolves in a later task. */
  readonly yieldNow: () => Promise<void>;
  /** A monotonic clock in milliseconds. */
  readonly now: () => number;
  /** Called once, right before the file is written: from then on a cancel is too late and is ignored. */
  readonly onCommit: () => void;
}

/** What the reader is given when a run has a control: its progress, cancel check, yield and clock (the reader slices its own work). */
export type ReadHooks = Pick<ReadOptions, "onProgress" | "isCancelled" | "yieldNow" | "now">;

/** The characters that the font has none for and that were drawn as a fallback character: how many were drawn, and which ones (distinct, ascending). */
export interface Fallbacks {
  readonly count: number;
  readonly codePoints: readonly number[];
}

export interface Rendered {
  readonly bytes: Uint8Array;
  readonly pages: number;
  readonly fallbacks?: Fallbacks;
}

/**
 * What a prefilled run put on the planner, for the notice. `tasks` counts the items of kind "task" (open and done), `events` the
 * items of kind "event" and "date" (a birthday that repeats counts once for each year of the range), `excerpts` the daily notes
 * whose excerpt was placed. `skipped` are the notes that the reader reported: those that could not be read, and those whose properties
 * are not valid YAML (their tasks and excerpt are still placed); the notice counts both as skipped.
 */
export interface Prefill {
  readonly tasks: number;
  readonly events: number;
  readonly excerpts: number;
  readonly skipped: readonly SkippedNote[];
}

export interface GenerateDeps {
  readonly vault: OutputVault;
  /** Asks what to do with the file that is in the way. */
  readonly ask: (info: OverwriteInfo) => Promise<ConflictChoice>;
  /**
   * Reads the items and excerpts of the vault for the range. Called in prefilled mode only, after the question and before the drawing.
   * `hooks` are given when the run has a `control` (and only then: without one the call has the range alone).
   */
  readonly read: (range: DateRange, hooks?: ReadHooks) => Promise<ReadResult>;
  /**
   * Draws the planner of the request, with the content that the vault gave (prefilled mode) or without (blank mode: one argument).
   * `checkpoint` is given when the run has a `control`: call it after each unit of work; it paces the run and throws a
   * `CancelledError` to stop it (without one the call has no third argument).
   */
  readonly render: (request: PlannerRequest, content?: PlannerContent, checkpoint?: (step: RenderStep) => void | Promise<void>) => Promise<Rendered>;
  /** Paces, reports and cancels the run. Absent: the run never yields, reports nothing and cannot be cancelled. */
  readonly control?: RunControl;
}

export type GenerateOutcome =
  /** Another run was still going; nothing was started. */
  | { readonly status: "busy" }
  | { readonly status: "cancelled" }
  | {
      readonly status: "created";
      readonly path: string;
      readonly pages: number;
      readonly extras: readonly string[];
      /** Prefilled mode only. */
      readonly prefill?: Prefill;
      /** Present when the drawing used a fallback character for a character that the font has none for. */
      readonly fallbacks?: Fallbacks;
    }
  | { readonly status: "failed"; readonly message: string };

/** A message for a failure: too little memory (a `RangeError`: a huge array or buffer) gets advice on using less memory; the rest says what happened. */
export function failureMessage(error: unknown): string {
  return error instanceof RangeError ? strings().ui("createTooLarge") : failureText(error);
}

/** The checkpoint of the drawing: the pacer of `SLICE_MS` over the control's clock, yield, cancel check and progress. */
function pacedCheckpoint(control: RunControl): (step: RenderStep) => Promise<void> | undefined {
  return createPacer<RenderStep>({
    now: () => control.now(),
    yieldNow: () => control.yieldNow(),
    sliceMs: SLICE_MS,
    isCancelled: () => control.isCancelled(),
    onProgress: (step) => control.onProgress(step),
  }).checkpoint;
}

export class Generator {
  private running = false;

  /** A run is going. */
  get busy(): boolean {
    return this.running;
  }

  /**
   * Plans the output path, asks about an existing file, reads the vault (prefilled mode), draws the planner and writes it. Never
   * throws: every failure is an outcome. Returns "busy" at once when a run is going (the dialog and the commands can be used again
   * while the overwrite question, the reading or the drawing is pending, and two runs would draw twice and race for the same name).
   */
  async run(deps: GenerateDeps, request: PlannerRequest, output: OutputSettings): Promise<GenerateOutcome> {
    if (this.running) return { status: "busy" };
    this.running = true;
    try {
      const plan = await planOutput(deps.vault, output, {
        start: request.range.start,
        end: request.range.end,
        profile: request.profile,
        orientation: request.orientation,
        kind: rangeKindOf(request.range, request.weekStart),
      });
      // Ask before anything is read, drawn or written. With no file in the way there is nothing to decide.
      const choice = plan.exists ? await deps.ask({ path: plan.path, mtime: plan.existing.mtime, keepBothPath: plan.keepBothPath }) : "replace";
      const target = resolveConflict(plan, choice);
      if (target === null) return { status: "cancelled" };
      const { control } = deps;
      // From here on a cancel can come: a cancel after the answer (or while the question was open) stops before any work is done.
      control?.onProgress({ phase: "prepare", done: 0, total: 1 });
      if (control?.isCancelled() === true) return { status: "cancelled" };
      let rendered: Rendered;
      let prefill: Prefill | undefined;
      if (request.mode === "prefilled") {
        const result = await (control === undefined
          ? deps.read(request.range)
          : deps.read(request.range, {
              isCancelled: () => control.isCancelled(),
              onProgress: (done, total) => control.onProgress({ phase: "read", done, total }),
              yieldNow: () => control.yieldNow(),
              now: () => control.now(),
            }));
        // A read that was stopped holds what had been read until then: it is thrown away, and nothing is drawn or written.
        // A cancel that came after the last note was read is caught here too.
        if (result.cancelled || control?.isCancelled() === true) return { status: "cancelled" };
        const content = plannerContentOf(result);
        prefill = {
          tasks: content.items.filter((item) => item.kind === "task").length,
          events: content.items.filter((item) => item.kind !== "task").length,
          excerpts: content.excerpts.size,
          skipped: result.skipped,
        };
        rendered = control === undefined ? await deps.render(request, content) : await deps.render(request, content, pacedCheckpoint(control));
      } else {
        rendered = control === undefined ? await deps.render(request) : await deps.render(request, undefined, pacedCheckpoint(control));
      }
      // The point of no return: one last look at the cancel flag, then the commit in the same task, so that a cancel is either seen
      // here or too late to matter. Nothing was written before this line, and nothing after it can be cancelled.
      if (control?.isCancelled() === true) return { status: "cancelled" };
      control?.onCommit();
      const written = await writeOutput(deps.vault, target, rendered.bytes);
      return {
        status: "created",
        path: written.path,
        pages: rendered.pages,
        extras: successExtras(written, plan.path),
        ...(prefill === undefined ? {} : { prefill }),
        ...(rendered.fallbacks !== undefined && rendered.fallbacks.count > 0 ? { fallbacks: rendered.fallbacks } : {}),
      };
    } catch (error) {
      // A stop is an outcome, not a failure: tested before failureMessage, so it never becomes an error notice.
      if (error instanceof CancelledError) return { status: "cancelled" };
      return { status: "failed", message: failureMessage(error) };
    } finally {
      this.running = false;
    }
  }
}

/** What to tell the user after a run: the text of the notice, the file that the notice offers to open after a success, and the lines of its Details. */
export interface Report {
  readonly message: string;
  readonly openPath?: string;
  /** What the Details button of the notice shows: each skipped note with its reason, and the characters that are not in the font. Absent: no button. */
  readonly details?: readonly string[];
}

/** How many code points the Details line of the missing characters lists before it says "and N more". */
export const MAX_LISTED_CODE_POINTS = 100;

/** "U+4E2D": the code point in Unicode notation, with at least four hexadecimal digits. */
export const codePointText = (codePoint: number): string => `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;

/** "1 task", "2 tasks": the string table has a singular and a plural. */
function counted(count: number, one: "placedTaskOne" | "placedEventOne", many: "placedTaskMany" | "placedEventMany"): string {
  return strings().ui(count === 1 ? one : many, { count });
}

/** The sentences about a prefilled run: what was placed (or that there was nothing) and the notes that were skipped. */
function prefillSentences(prefill: Prefill): string[] {
  const text = strings();
  const sentences: string[] = [];
  // Nothing to place and nothing to show under "Notes": its own text instead of "Placed 0 tasks and 0 events".
  if (prefill.tasks === 0 && prefill.events === 0 && prefill.excerpts === 0) {
    sentences.push(text.ui("placedNothing"));
  } else {
    sentences.push(text.ui("placedNotice", { tasks: counted(prefill.tasks, "placedTaskOne", "placedTaskMany"), events: counted(prefill.events, "placedEventOne", "placedEventMany") }));
  }
  if (prefill.skipped.length > 0) sentences.push(text.ui(prefill.skipped.length === 1 ? "skippedNotesOne" : "skippedNotesMany", { count: prefill.skipped.length }));
  return sentences;
}

/** The lines of the Details of a run: a line for each skipped note, then one for the characters that the font has none for. */
function detailsOf(outcome: Extract<GenerateOutcome, { status: "created" }>): string[] {
  const text = strings();
  const lines = (outcome.prefill?.skipped ?? []).map((note) => text.ui("detailsSkippedNote", { path: note.path, reason: note.message }));
  if (outcome.fallbacks !== undefined) {
    const listed = outcome.fallbacks.codePoints.slice(0, MAX_LISTED_CODE_POINTS).map(codePointText).join(", ");
    const more = outcome.fallbacks.codePoints.length - MAX_LISTED_CODE_POINTS;
    lines.push(text.ui("detailsMissingCharacters", { list: more > 0 ? text.ui("detailsListMore", { list: listed, count: more }) : listed }));
  }
  return lines;
}

/** The notice for an outcome. `usedDefaults`: a quick command found no saved choices, and says so after a success (last of all). */
export function reportOf(outcome: GenerateOutcome, usedDefaults: boolean): Report {
  const text = strings();
  switch (outcome.status) {
    case "busy":
      return { message: text.ui("createBusy") };
    case "cancelled":
      return { message: text.ui("createCancelled") };
    case "failed":
      return { message: text.ui("createFailed", { message: outcome.message }) };
    case "created": {
      const sentences = [
        text.ui("createdNotice", { count: outcome.pages }),
        ...(outcome.prefill === undefined ? [] : prefillSentences(outcome.prefill)),
        ...(outcome.fallbacks === undefined ? [] : [text.ui(outcome.fallbacks.count === 1 ? "fallbackCharactersOne" : "fallbackCharactersMany", { count: outcome.fallbacks.count })]),
        ...outcome.extras,
        ...(usedDefaults ? [text.ui("quickUsedDefaults")] : []),
      ];
      const details = detailsOf(outcome);
      return { message: sentences.join(" "), openPath: outcome.path, ...(details.length === 0 ? {} : { details }) };
    }
  }
}
