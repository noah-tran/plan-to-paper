// The notice after a run. A success offers to open the PDF: the notice holds a button, made with the public `createFragment`. When
// the run has details (skipped notes, characters that are not in the font) it has a Details button too.
// ("Show in folder" is not offered: the public API has no call for it, and the Electron shell that
// does it is not available to this plugin, which imports no Node or Electron module.)
import { Notice } from "obsidian";
import { strings } from "../core/i18n";
import type { Report } from "../generate";

/** How long a notice with a button stays: long enough to reach it. */
export const REPORT_DURATION_MS = 15_000;

/** Shows the report. `open` is called with the path of the PDF when the user presses Open, `showDetails` with the lines of the details when the user presses Details (which closes the notice, like Open). */
export function showReport(report: Report, open: (path: string) => void, showDetails: (lines: readonly string[]) => void = () => undefined): void {
  const { openPath, details } = report;
  if (openPath === undefined) {
    new Notice(report.message);
    return;
  }
  // The button is pressed long after the notice exists, so it may name the notice that holds it.
  const fragment = createFragment((el) => {
    el.createSpan({ text: report.message });
    const button = el.createEl("button", { text: strings().ui("createdOpen"), cls: "plan-to-paper-notice-action" });
    button.addEventListener("click", () => {
      notice.hide();
      open(openPath);
    });
    // Pressing Details closes the notice and opens the window, as Open does (Obsidian hides a notice that is clicked, whatever the button does).
    if (details !== undefined && details.length > 0) {
      const detailsButton = el.createEl("button", { text: strings().ui("detailsButton"), cls: "plan-to-paper-notice-action" });
      detailsButton.addEventListener("click", () => {
        notice.hide();
        showDetails(details);
      });
    }
  });
  const notice = new Notice(fragment, REPORT_DURATION_MS);
}
