// The overwrite confirmation dialog, drawn with a very small stand-in for the parts of the Obsidian API that it touches
// (Modal, Setting and its buttons, a few DOM elements). It checks what the dialog shows, that each button gives its choice,
// and that closing it any other way is Cancel and answers exactly once. What it looks like is checked by hand in a dev vault.
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class FakeElement {
    children: FakeElement[] = [];
    className = "";
    textContent = "";
    /** Obsidian's helper: makes an element, adds it as the last child and returns it. */
    createEl(_tag: string, info: { cls?: string | string[]; text?: string } = {}): FakeElement {
      const element = new FakeElement();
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
  class FakeButton {
    label = "";
    cta = false;
    warning = false;
    click: () => void = () => undefined;
    setButtonText(label: string): this {
      this.label = label;
      return this;
    }
    setCta(): this {
      this.cta = true;
      return this;
    }
    setWarning(): this {
      this.warning = true;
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
  // Like Obsidian on a phone, `close()` runs `onClose()` only after the closing animation: here, when the test calls `Modal.finishClosing()`.
  class Modal {
    static all: Modal[] = [];
    static closing: (() => void)[] = [];
    static finishClosing(): void {
      for (const run of Modal.closing.splice(0)) run();
    }
    contentEl = new FakeElement();
    titleEl = new FakeElement();
    constructor(readonly app: unknown) {
      Modal.all.push(this);
    }
    open(): void {
      this.onOpen();
    }
    close(): void {
      Modal.closing.push(() => this.onClose());
    }
    onOpen(): void {}
    onClose(): void {}
  }
  return { Modal, Setting };
});

const { Setting, Modal } = (await import("obsidian")) as unknown as {
  Setting: { buttons: { label: string; cta: boolean; warning: boolean; click: () => void }[] };
  Modal: { all: { close(): void }[]; finishClosing(): void };
};
const { askOverwrite, OverwriteModal } = await import("./overwrite-modal");

const info = { path: "Planners/a.pdf", mtime: new Date(2026, 11, 4, 9, 5).getTime(), keepBothPath: "Planners/a (2).pdf" };
type Choice = "replace" | "keepBoth" | "cancel";

function open() {
  Setting.buttons.length = 0;
  const answers: Choice[] = [];
  const modal = new OverwriteModal({} as never, info, (choice) => answers.push(choice));
  modal.open();
  const element = modal as unknown as { titleEl: { textContent: string }; contentEl: { children: { textContent: string }[] } };
  return { modal, answers, buttons: [...Setting.buttons], element };
}

describe("the overwrite confirmation", () => {
  it("shows the title, the path, the date and what Keep both does, and three buttons: Replace, Keep both, Cancel", () => {
    const { element, buttons } = open();
    expect(element.titleEl.textContent).toBe("Replace existing file?");
    expect(element.contentEl.children.map((p) => p.textContent)).toEqual([
      "The file Planners/a.pdf already exists.",
      "It was last changed on 4 December 2026 at 09:05.",
      "Keep both saves the new planner as Planners/a (2).pdf.",
    ]);
    expect(buttons.map((b) => b.label)).toEqual(["Replace", "Keep both", "Cancel"]);
  });

  it("marks Replace as the destructive one and Keep both as the call to action", () => {
    const { buttons } = open();
    expect(buttons.map((b) => [b.warning, b.cta])).toEqual([
      [true, false],
      [false, true],
      [false, false],
    ]);
  });

  it.each([
    [0, "replace"],
    [1, "keepBoth"],
    [2, "cancel"],
  ] as const)("the button %i gives %s, once", (index, choice) => {
    const { buttons, answers } = open();
    buttons[index]?.click();
    expect(answers).toEqual([choice]);
  });

  it("is Cancel when the dialog is closed any other way (Escape, the X, a click outside), once", () => {
    const { modal, answers } = open();
    modal.close();
    modal.close();
    Modal.finishClosing();
    expect(answers).toEqual(["cancel"]);
  });

  it("answers only the first choice if the user taps again while the dialog is closing (phones close with an animation)", () => {
    const { buttons, answers } = open();
    buttons[1]?.click();
    buttons[0]?.click();
    expect(answers).toEqual(["keepBoth"]);
    Modal.finishClosing();
    expect(answers).toEqual(["keepBoth"]);
  });

  it("answers Cancel when Cancel is tapped and then Replace while the dialog is closing: nothing is replaced", () => {
    const { buttons, answers } = open();
    buttons[2]?.click();
    buttons[0]?.click();
    Modal.finishClosing();
    expect(answers).toEqual(["cancel"]);
  });

  it("empties the dialog when it has closed, after a choice and after a dismissal", () => {
    const picked = open();
    picked.buttons[0]?.click();
    Modal.finishClosing();
    expect(picked.element.contentEl.children).toEqual([]);
    const dismissed = open();
    dismissed.modal.close();
    Modal.finishClosing();
    expect(dismissed.element.contentEl.children).toEqual([]);
  });

  it("askOverwrite resolves with the choice, and with cancel when it is dismissed", async () => {
    Setting.buttons.length = 0;
    const replaced = askOverwrite({} as never, info);
    Setting.buttons[0]?.click();
    expect(await replaced).toBe("replace");

    Setting.buttons.length = 0;
    const both = askOverwrite({} as never, info);
    Setting.buttons[1]?.click();
    expect(await both).toBe("keepBoth");

    const dismissed = askOverwrite({} as never, info);
    Modal.all[Modal.all.length - 1]?.close();
    Modal.finishClosing();
    expect(await dismissed).toBe("cancel");
  });
});
