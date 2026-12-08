// The progress window, drawn with a very small stand-in for the parts of the Obsidian API that it touches (Modal, Setting and its
// button, a few DOM elements). It checks what the window shows (the label, the bar with and without a value, the button), that the
// button, Escape, the X and a click outside each cancel exactly once, that the button then reads "Cancelling…" and stays enabled,
// and that closing the window from the run is not a cancel. What it looks like is checked by hand in a dev vault.
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class FakeElement {
    tag: string;
    className = "";
    max = 0;
    value = 0;
    attributes = new Map<string, string>();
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
    removeAttribute(name: string): void {
      this.attributes.delete(name);
      if (name === "value") this.value = Number.NaN;
    }
  }
  class FakeButton {
    label = "";
    disabled = false;
    click: () => void = () => undefined;
    setButtonText(label: string): this {
      this.label = label;
      return this;
    }
    onClick(handler: () => void): this {
      this.click = handler;
      return this;
    }
  }
  class Setting {
    static buttons: FakeButton[] = [];
    constructor(readonly parent: FakeElement) {}
    addButton(callback: (button: FakeButton) => void): this {
      const button = new FakeButton();
      callback(button);
      Setting.buttons.push(button);
      return this;
    }
  }
  // Like Obsidian: `close()` is what Escape, the X and a click outside call, and it runs `onClose()` (on a phone after the closing
  // animation: here, when the test calls `Modal.finishClosing()`; `animate` turns that on).
  class Modal {
    static animate = false;
    static closing: (() => void)[] = [];
    static finishClosing(): void {
      for (const run of Modal.closing.splice(0)) run();
    }
    contentEl = new FakeElement();
    titleEl = new FakeElement();
    constructor(readonly app: unknown) {}
    open(): void {
      this.onOpen();
    }
    close(): void {
      if (Modal.animate) Modal.closing.push(() => this.onClose());
      else this.onClose();
    }
    onOpen(): void {}
    onClose(): void {}
  }
  return { Modal, Setting };
});

interface Element {
  tag: string;
  className: string;
  max: number;
  value: number;
  attributes: Map<string, string>;
  textContent: string;
  children: Element[];
}
interface Button {
  label: string;
  click: () => void;
}
const { Setting, Modal } = (await import("obsidian")) as unknown as { Setting: { buttons: Button[] }; Modal: { animate: boolean; finishClosing(): void } };
const { ProgressModal, openProgressWindow } = await import("./progress-modal");

const make = () => {
  Setting.buttons.length = 0;
  Modal.animate = false;
  const onCancel = vi.fn();
  const modal = new ProgressModal({} as never, onCancel);
  const element = modal as unknown as { titleEl: Element; contentEl: Element; onClose(): void };
  const parts = () => {
    const [label, bar] = element.contentEl.children as [Element, Element];
    return { label, bar };
  };
  const button = (): Button => Setting.buttons[0] as Button;
  return { modal, onCancel, element, parts, button };
};

describe("the progress window", () => {
  it("is titled, and shows a label, a bar and a Cancel button", () => {
    const { modal, element, parts, button } = make();
    modal.open();
    expect(element.titleEl.textContent).toBe("Creating planner");
    const { label, bar } = parts();
    expect([label.tag, label.className]).toEqual(["p", "plan-to-paper-progress-label"]);
    expect([bar.tag, bar.className, bar.max]).toEqual(["progress", "plan-to-paper-progress-bar", 1]);
    expect(Setting.buttons).toHaveLength(1);
    expect(button().label).toBe("Cancel");
  });

  it("shows a report as text, with the bar filled that far", () => {
    const { modal, parts } = make();
    modal.open();
    modal.render({ phase: "read", done: 1204, total: 3500 });
    expect(parts().label.textContent).toBe("Reading vault: 1,204 of 3,500 notes");
    expect(parts().bar.value).toBeCloseTo(1204 / 3500, 10);
    modal.render({ phase: "draw", done: 120, total: 431 });
    expect(parts().label.textContent).toBe("Drawing page 120 of 431");
    expect(parts().bar.value).toBeCloseTo(120 / 431, 10);
    modal.render({ phase: "save", done: 431, total: 431 });
    expect(parts().label.textContent).toBe("Saving page 431 of 431");
    expect(parts().bar.value).toBe(1);
  });

  it("shows a bar without a value for the preparation and the start of the save, and a value again after", () => {
    const { modal, parts } = make();
    modal.open();
    modal.render({ phase: "draw", done: 431, total: 431 });
    modal.render({ phase: "save", done: 0, total: 431 });
    expect(parts().label.textContent).toBe("Saving the PDF");
    expect(parts().bar.value).toBeNaN();
    modal.render({ phase: "save", done: 1, total: 431 });
    expect(parts().label.textContent).toBe("Saving page 1 of 431");
    expect(parts().bar.value).toBeCloseTo(1 / 431, 10);
    modal.render({ phase: "prepare", done: 0, total: 1 });
    expect(parts().label.textContent).toBe("Preparing the planner");
    expect(parts().bar.value).toBeNaN();
  });

  it("shows a report that came before it was built, as soon as it is", () => {
    const { modal, parts } = make();
    modal.render({ phase: "draw", done: 5, total: 10 });
    modal.open();
    expect(parts().label.textContent).toBe("Drawing page 5 of 10");
  });

  it("opens through openProgressWindow, which gives the controller its render and close", () => {
    Setting.buttons.length = 0;
    const onCancel = vi.fn();
    const window = openProgressWindow({} as never, onCancel);
    expect(Setting.buttons).toHaveLength(1);
    window.render({ phase: "draw", done: 2, total: 4 });
    expect(onCancel).not.toHaveBeenCalled();
    window.close();
    // Closing from the run is not a cancel, and the button after it asks nothing more.
    expect(onCancel).not.toHaveBeenCalled();
    (Setting.buttons[0] as Button).click();
    expect(onCancel).not.toHaveBeenCalled();

    Setting.buttons.length = 0;
    const other = vi.fn();
    openProgressWindow({} as never, other);
    (Setting.buttons[0] as Button).click();
    expect(other).toHaveBeenCalledTimes(1);
  });
});

describe("cancelling", () => {
  it("is the Cancel button: asks once, and the button then reads Cancelling... and still answers", () => {
    const { modal, onCancel, button } = make();
    modal.open();
    expect(onCancel).not.toHaveBeenCalled();
    button().click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(button().label).toBe("Cancelling…");
    button().click();
    button().click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(button().label).toBe("Cancelling…");
  });

  it("does not close the window on the button: the run closes it when it has stopped", () => {
    const { modal, element, onCancel } = make();
    modal.open();
    const close = vi.spyOn(modal, "close");
    (Setting.buttons[0] as Button).click();
    expect(close).not.toHaveBeenCalled();
    modal.render({ phase: "draw", done: 3, total: 9 });
    expect(element.contentEl.children).toHaveLength(2);
    modal.finish();
    expect(close).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("is Escape, the X or a click outside, which Obsidian ends in close(): one cancel, whatever comes after", () => {
    const { modal, onCancel, button } = make();
    modal.open();
    modal.close();
    expect(onCancel).toHaveBeenCalledTimes(1);
    modal.close();
    button().click();
    modal.finish();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("is the first answer: Escape after the button, or the button after Escape, asks only once", () => {
    const first = make();
    first.modal.open();
    first.button().click();
    first.modal.close();
    expect(first.onCancel).toHaveBeenCalledTimes(1);

    const second = make();
    second.modal.open();
    second.modal.close();
    second.button().click();
    expect(second.onCancel).toHaveBeenCalledTimes(1);
  });

  it("on a phone, a second press during the closing animation does not ask again", () => {
    const { modal, onCancel, button } = make();
    Modal.animate = true;
    modal.open();
    modal.close();
    expect(onCancel).toHaveBeenCalledTimes(1);
    button().click();
    button().click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    Modal.finishClosing();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("on a phone, a dismiss is a cancel at once, and a cancel is not lost when the run ends during the closing animation", () => {
    const dismissed = make();
    Modal.animate = true;
    dismissed.modal.open();
    dismissed.modal.close();
    expect(dismissed.onCancel).toHaveBeenCalledTimes(1);
    Modal.finishClosing();
    expect(dismissed.onCancel).toHaveBeenCalledTimes(1);

    const raced = make();
    Modal.animate = true;
    raced.modal.open();
    raced.modal.close();
    raced.modal.finish();
    Modal.finishClosing();
    expect(raced.onCancel).toHaveBeenCalledTimes(1);
  });

  it("drops a report that comes after the user closed the window, and does not close it again", () => {
    const { modal, element, parts } = make();
    modal.open();
    modal.render({ phase: "draw", done: 1, total: 9 });
    const { label } = parts();
    modal.close();
    modal.render({ phase: "draw", done: 3, total: 9 });
    expect(label.textContent).toBe("Drawing page 1 of 9");
    expect(element.contentEl.children).toHaveLength(0);
    const close = vi.spyOn(modal, "close");
    modal.finish();
    expect(close).not.toHaveBeenCalled();
  });
});

describe("closing from the run", () => {
  it("is not a cancel: finish() closes the window and asks nothing", () => {
    const { modal, element, onCancel } = make();
    modal.open();
    modal.render({ phase: "save", done: 2, total: 4 });
    modal.finish();
    expect(onCancel).not.toHaveBeenCalled();
    expect(element.contentEl.children).toHaveLength(0);
  });

  it("is not a cancel on a phone either: the closing animation ends in onClose, which asks nothing", () => {
    const { modal, onCancel } = make();
    Modal.animate = true;
    modal.open();
    modal.finish();
    Modal.finishClosing();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("is the first answer: Escape after the run closed the window asks nothing", () => {
    const { modal, onCancel } = make();
    modal.open();
    modal.finish();
    modal.close();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
