// The words and the bar of the progress window, as data: "Reading vault: 1,204 of 3,500
// notes", "Drawing page 120 of 431". Pure (no Obsidian import), so it is unit tested; src/ui/progress-modal.ts only draws it.
import { strings } from "../core/i18n";
import type { RunProgress } from "../generate";

/** What the window shows for one report of the run. */
export interface ProgressView {
  /** The phase and its counter in one line, from the string table. */
  readonly label: string;
  /** How far the bar is filled, 0 to 1; `undefined` when the run cannot say (the bar then shows no value). */
  readonly fraction: number | undefined;
}

/** A count of units: a whole number that is not negative (a report that says otherwise is not believed). */
const count = (value: number): number => (Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0);

/**
 * The label and the bar for a report of the run. Each phase has its own bar, which fills from empty to full.
 * - `prepare` is "Preparing the planner" with a bar without a value, whatever it reports (it is 0 of 1, or 1 of 1 for a blank run), so
 *   the second preparation of a prefilled run (after the read) looks like the first, never like a counter going back.
 * - `read` and `draw` show their counter as it is reported, `done` never above `total`.
 * - `save` reports 0 pages while the links are added to the pages (about 100 ms for a year): that stretch is "Saving the PDF" with a
 *   bar without a value, not "Saving page 0 of 431" with an empty bar after a full one; "Saving page N of M" follows from the first page.
 */
export function progressView(progress: RunProgress): ProgressView {
  const text = strings();
  const total = count(progress.total);
  const done = Math.min(count(progress.done), total);
  const fraction = total > 0 ? done / total : undefined;
  const counter = { done: text.number(done), total: text.number(total) };
  switch (progress.phase) {
    case "prepare":
      return { label: text.ui("progressPreparing"), fraction: undefined };
    case "read":
      return { label: text.ui(total === 1 ? "progressReadingOne" : "progressReadingMany", counter), fraction };
    case "draw":
      return { label: text.ui("progressDrawing", counter), fraction };
    case "save":
      if (done === 0) return { label: text.ui("progressSavingStart"), fraction: undefined };
      return { label: text.ui("progressSaving", counter), fraction };
  }
}
