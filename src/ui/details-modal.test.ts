// The Details window of the result notice, drawn with a very small stand-in for the parts of the Obsidian API that it touches (Modal
// and a few DOM elements). It checks the title, that every line is shown as text (never as markup), in order, and that closing it
// empties it. What it looks like is checked by hand in a dev vault.
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class FakeElement {
    tag: string;
    className = "";
    children: FakeElement[] = [];
    textContent = "";
    constructor(tag = "div") {
      this.tag = tag;
    }
    /** Obsidian's helper: makes an element, adds it as the last child and returns it. */
    createEl(tag: string, info: { cls?: string | string[]; text?: string } = {}): FakeElement {
      const element = new FakeElement(tag);
      element.className = Array.isArray(info.cls) ? info.cls.join(" ") : (info.cls ?? "");
      element.textContent = info.text ?? "";
      this.children.push(element);
      return element;
    }
    createDiv(info?: { cls?: string | string[]; text?: string }): FakeElement {
      return this.createEl("div", info);
    }
    append(...nodes: FakeElement[]): void {
      this.children.push(...nodes);
    }
    empty(): void {
      this.children = [];
    }
  }
  class Modal {
    contentEl = new FakeElement();
    titleEl = new FakeElement();
    constructor(readonly app: unknown) {}
    open(): void {
      this.onOpen();
    }
    close(): void {
      this.onClose();
    }
    onOpen(): void {}
    onClose(): void {}
  }
  return { Modal };
});

const { DetailsModal } = await import("./details-modal");

interface Element {
  tag: string;
  className: string;
  textContent: string;
  children: Element[];
}
const open = (lines: readonly string[]) => {
  const modal = new DetailsModal({} as never, lines);
  modal.open();
  return { modal, element: modal as unknown as { titleEl: Element; contentEl: Element } };
};

describe("the Details window", () => {
  it("is titled Details and lists each line in order, as an item of a list", () => {
    const { element } = open(["A.md: not indexed", "Not in the font and drawn as a fallback character: U+4E2D."]);
    expect(element.titleEl.textContent).toBe("Details");
    expect(element.contentEl.children).toHaveLength(1);
    const list = element.contentEl.children[0] as Element;
    expect(list.tag).toBe("ul");
    expect(list.className).toBe("plan-to-paper-details-list");
    expect(list.children.map((item) => [item.tag, item.textContent])).toEqual([
      ["li", "A.md: not indexed"],
      ["li", "Not in the font and drawn as a fallback character: U+4E2D."],
    ]);
  });

  it("shows a line as text: markup in a note name is not interpreted", () => {
    const { element } = open(["Skipped <img src=x onerror=alert(1)>.md: no"]);
    const item = (element.contentEl.children[0] as Element).children[0] as Element;
    expect(item.textContent).toBe("Skipped <img src=x onerror=alert(1)>.md: no");
    expect(item.children).toEqual([]);
  });

  it("is empty after it is closed", () => {
    const { modal, element } = open(["a", "b"]);
    modal.close();
    expect(element.contentEl.children).toEqual([]);
  });
});
