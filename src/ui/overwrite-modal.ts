// The overwrite confirmation: the file that is in the way and when it was changed, and three
// buttons. Nothing is written before the user chooses. Closing the dialog any other way (Escape, the X, a click outside)
// is Cancel, so the safe thing is also what happens when the user does nothing. The words come from src/ui/overwrite-text.ts.
import { Modal, Setting, type App } from "obsidian";
import type { ConflictChoice } from "../vault/output";
import { overwriteText, type OverwriteInfo } from "./overwrite-text";

export class OverwriteModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly info: OverwriteInfo,
    private readonly onChoice: (choice: ConflictChoice) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, titleEl } = this;
    const text = overwriteText(this.info);
    titleEl.textContent = text.title;
    for (const line of text.lines) contentEl.createEl("p", { text: line });
    // Keep both is the call to action: it loses nothing. Replace is marked as the one that destroys. (`setWarning` is deprecated, but
    // its replacement `setDestructive` is @since 1.13.0, above the minimum Obsidian version, 1.4.0.)
    new Setting(contentEl)
      .addButton((button) => button.setButtonText(text.replace).setWarning().onClick(() => this.pick("replace")))
      .addButton((button) => button.setButtonText(text.keepBoth).setCta().onClick(() => this.pick("keepBoth")))
      .addButton((button) => button.setButtonText(text.cancel).onClick(() => this.pick("cancel")));
  }

  override onClose(): void {
    // Nothing was picked: the dialog was dismissed (Escape, the X, a click outside). That is Cancel.
    this.settle("cancel");
    this.contentEl.empty();
  }

  /** The first answer is the answer. On a phone `onClose` runs only after the closing animation, and a second tap in that time must not change it. */
  private settle(choice: ConflictChoice): void {
    if (this.settled) return;
    this.settled = true;
    this.onChoice(choice);
  }

  private pick(choice: ConflictChoice): void {
    this.settle(choice);
    this.close();
  }
}

/** Asks what to do with the file that is in the way. Resolves once, with "cancel" when the dialog is dismissed. */
export function askOverwrite(app: App, info: OverwriteInfo): Promise<ConflictChoice> {
  return new Promise((resolve) => new OverwriteModal(app, info, resolve).open());
}
