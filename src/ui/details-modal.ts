// The Details of the result notice: the notes that were skipped, each with its reason, and the
// characters that the font has none for. A window that only shows lines of text and has no button of its own: it is closed with
// Escape or the X. The lines are made by src/generate.ts (`reportOf`) from the string table.
import { Modal, type App } from "obsidian";
import { strings } from "../core/i18n";

export class DetailsModal extends Modal {
  constructor(
    app: App,
    private readonly lines: readonly string[],
  ) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, titleEl } = this;
    titleEl.textContent = strings().ui("detailsTitle");
    const doc = contentEl.ownerDocument;
    const list = doc.createElement("ul");
    list.className = "plan-to-paper-details-list";
    for (const line of this.lines) {
      const item = doc.createElement("li");
      item.textContent = line;
      list.append(item);
    }
    contentEl.append(list);
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
