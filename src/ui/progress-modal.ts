// The progress window of a run: what the run is doing and how far it is, and a Cancel button
// that is always enabled. It is a normal Obsidian window: Obsidian keeps answering while it is open (the bar moves, Cancel
// works at once), but the editor behind it cannot be clicked until the run is over. Cancel, Escape, the X and a click outside all mean
// cancel, as in the overwrite dialog. The window does not close on its own cancel: the button reads "Cancelling…" until the run has
// stopped and the controller (src/ui/progress.ts) closes it. The words come from src/ui/progress-text.ts.
import { Modal, Setting, type App, type ButtonComponent } from "obsidian";
import { strings } from "../core/i18n";
import type { RunProgress } from "../generate";
import type { ProgressWindow } from "./progress";
import { progressView } from "./progress-text";

export class ProgressModal extends Modal {
  private settled = false;
  private closed = false;
  private latest: RunProgress | undefined;
  private label: HTMLElement | undefined;
  private bar: HTMLProgressElement | undefined;
  private cancelButton: ButtonComponent | undefined;

  constructor(
    app: App,
    private readonly onCancel: () => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, titleEl } = this;
    const text = strings();
    titleEl.textContent = text.ui("progressTitle");
    const doc = contentEl.ownerDocument;
    const label = doc.createElement("p");
    label.className = "plan-to-paper-progress-label";
    const bar = doc.createElement("progress");
    bar.className = "plan-to-paper-progress-bar";
    bar.max = 1;
    contentEl.append(label, bar);
    this.label = label;
    this.bar = bar;
    new Setting(contentEl).addButton((button) => {
      this.cancelButton = button;
      button.setButtonText(text.ui("progressCancel")).onClick(() => this.cancel());
    });
    if (this.latest !== undefined) this.show(this.latest);
  }

  /**
   * Escape, the X, a click outside, a swipe down and the back button call `close()`. The cancel counts at once, not in `onClose`: on a
   * phone that runs only after the closing animation, and a run that commits meanwhile would write the file. `finish()` settles first, so
   * a close from the run is still not a cancel.
   */
  override close(): void {
    this.settle();
    super.close();
  }

  /** A fallback only: `close()` above has counted a dismissal as a cancel already, and `finish()` or the button settled before it. */
  override onClose(): void {
    this.closed = true;
    this.settle();
    this.contentEl.empty();
  }

  /** Shows a report of the run. Before the window is built it is kept, and after the window is closed it is dropped. */
  render(progress: RunProgress): void {
    this.latest = progress;
    if (!this.closed) this.show(progress);
  }

  /** The run is over: closes the window without cancelling. Does nothing when the user closed it already. (Not `close()`: Obsidian calls that for Escape, the X and a click outside.) */
  finish(): void {
    this.settled = true;
    if (!this.closed) this.close();
  }

  private show(progress: RunProgress): void {
    const { label, bar } = this;
    if (label === undefined || bar === undefined) return;
    const view = progressView(progress);
    label.textContent = view.label;
    // A bar without a value is the browser's "busy" bar; with a value it is filled that far.
    if (view.fraction === undefined) bar.removeAttribute("value");
    else bar.value = view.fraction;
  }

  /** The button: asks the run to stop and says so, but stays enabled and open (Cancel is always enabled). */
  private cancel(): void {
    this.settle();
    this.cancelButton?.setButtonText(strings().ui("progressCancelling"));
  }

  /** The first answer is the answer. A second press, or Escape after the button, asks nothing more of the run. */
  private settle(): void {
    if (this.settled) return;
    this.settled = true;
    this.onCancel();
  }
}

/** Opens the progress window. `onCancel` is called once, when the user cancels. The returned window is what the controller renders and closes. */
export function openProgressWindow(app: App, onCancel: () => void): ProgressWindow {
  const modal = new ProgressModal(app, onCancel);
  modal.open();
  return { render: (progress) => modal.render(progress), close: () => modal.finish() };
}
