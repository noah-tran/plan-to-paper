// The preview strip inside the create dialog: the switch and the strip
// are there when the plugin gives a renderer, placeholders show at once and the thumbnails a debounce later, a change of the choices draws
// again once, a choice that shows nothing draws nothing, an invalid range hides the strip, the switch hides it and is remembered, a failure is
// a note, and above all Generate and every way of closing work whatever the preview does, and stop it. The rules of the preview itself are in
// preview.test.ts; the form's own behaviour is in create-modal.test.ts. A very small stand-in for the parts of the Obsidian API that it touches.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerRequest } from "../core/model/types";
import type { FormState } from "./create-form";
import type { PreviewControl, PreviewThumb } from "./preview";

vi.mock("obsidian", () => {
  class FakeElement {
    children: FakeElement[] = [];
    className = "";
    textContent = "";
    hidden = false;
    type = "";
    width = 0;
    height = 0;
    attributes: Record<string, string> = {};
    parent: FakeElement | undefined;
    constructor(readonly tag = "div") {}
    ownerDocument = { createElement: (tag: string) => new FakeElement(tag) };
    /** Obsidian's helper: makes an element, adds it as the last child and returns it. */
    createEl(tag: string, info: { cls?: string | string[]; text?: string } = {}): FakeElement {
      const element = new FakeElement(tag);
      element.className = Array.isArray(info.cls) ? info.cls.join(" ") : (info.cls ?? "");
      element.textContent = info.text ?? "";
      element.parent = this;
      this.children.push(element);
      return element;
    }
    /** Obsidian's helper: takes the element off its parent. */
    detach(): void {
      if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = undefined;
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
    setAttribute(name: string, value: string): void {
      this.attributes[name] = value;
    }
  }
  class FakeDropdown {
    value = "";
    handler: (value: string) => void = () => undefined;
    addOption(): this {
      return this;
    }
    setValue(value: string): this {
      this.value = value;
      return this;
    }
    onChange(handler: (value: string) => void): this {
      this.handler = handler;
      return this;
    }
    pick(value: string): void {
      this.value = value;
      this.handler(value);
    }
  }
  class FakeText {
    value = "";
    inputEl = new FakeElement("input");
    handler: (value: string) => void = () => undefined;
    setValue(value: string): this {
      this.value = value;
      return this;
    }
    setPlaceholder(): this {
      return this;
    }
    getValue(): string {
      return this.value;
    }
    onChange(handler: (value: string) => void): this {
      this.handler = handler;
      return this;
    }
    type(value: string): void {
      this.value = value;
      this.handler(value);
    }
  }
  class FakeToggle {
    value = false;
    handler: (value: boolean) => void = () => undefined;
    setValue(value: boolean): this {
      this.value = value;
      return this;
    }
    onChange(handler: (value: boolean) => void): this {
      this.handler = handler;
      return this;
    }
    flip(value: boolean): void {
      this.value = value;
      this.handler(value);
    }
  }
  class FakeButton {
    disabled = false;
    handler: () => unknown = () => undefined;
    setButtonText(): this {
      return this;
    }
    setCta(): this {
      return this;
    }
    setDisabled(disabled: boolean): this {
      this.disabled = disabled;
      return this;
    }
    onClick(handler: () => unknown): this {
      this.handler = handler;
      return this;
    }
    click(): unknown {
      return this.disabled ? undefined : this.handler();
    }
  }
  class Setting {
    static all: Setting[] = [];
    name = "";
    desc = "";
    settingEl = new FakeElement();
    dropdown: FakeDropdown | undefined;
    text: FakeText | undefined;
    toggle: FakeToggle | undefined;
    buttons: FakeButton[] = [];
    constructor(readonly parent: FakeElement) {
      Setting.all.push(this);
    }
    setName(name: string): this {
      this.name = name;
      return this;
    }
    setDesc(desc: string): this {
      this.desc = desc;
      return this;
    }
    addDropdown(callback: (control: FakeDropdown) => void): this {
      this.dropdown = new FakeDropdown();
      callback(this.dropdown);
      return this;
    }
    addText(callback: (control: FakeText) => void): this {
      this.text = new FakeText();
      callback(this.text);
      return this;
    }
    addToggle(callback: (control: FakeToggle) => void): this {
      this.toggle = new FakeToggle();
      callback(this.toggle);
      return this;
    }
    addButton(callback: (control: FakeButton) => void): this {
      const button = new FakeButton();
      callback(button);
      this.buttons.push(button);
      return this;
    }
  }
  // Like Obsidian on a phone, `close()` can run `onClose()` only after the closing animation: here, when the test calls `Modal.finishClosing()`.
  class Modal {
    static deferred = false;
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
      if (Modal.deferred) Modal.closing.push(() => this.onClose());
      else this.onClose();
    }
    onOpen(): void {}
    onClose(): void {}
  }
  return { Modal, Setting };
});

interface El {
  tag: string;
  children: El[];
  className: string;
  textContent: string;
  hidden: boolean;
  width: number;
  height: number;
  attributes: Record<string, string>;
}
interface Row {
  name: string;
  desc: string;
  dropdown?: { value: string; pick(value: string): void };
  text?: { value: string; type(value: string): void };
  toggle?: { value: boolean; flip(value: boolean): void };
  buttons: { disabled: boolean; click(): unknown }[];
}
const { Setting, Modal } = (await import("obsidian")) as unknown as { Setting: { all: Row[] }; Modal: { deferred: boolean; finishClosing(): void } };
const { CreateModal } = await import("./create-modal");
const { initialForm } = await import("./create-form");
const { DEFAULT_SETTINGS } = await import("../settings");
const { PREVIEW_DEBOUNCE_MS, PREVIEW_TIMEOUT_MS } = await import("./preview");
const { buildRequest } = await import("./create-form");

type Canvas = El;
interface Draw {
  request: PlannerRequest;
  control: PreviewControl & { createCanvas(): HTMLCanvasElement };
  resolve(thumbs?: readonly PreviewThumb<HTMLCanvasElement>[]): void;
  reject(error: unknown): void;
}

const MONDAY = "2026-12-07";
const KINDS = ["index", "month", "week", "day"] as const;

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => {
  Modal.deferred = false;
  Modal.finishClosing();
  vi.useRealTimers();
});

function open(options: { enabled?: boolean; state?: Partial<FormState> } = {}) {
  Setting.all.length = 0;
  const draws: Draw[] = [];
  const requestsBuilt: { state: FormState; range: { start: string; end: string } }[] = [];
  const enabledChanges: boolean[] = [];
  const generated: FormState[] = [];
  const { state } = initialForm(DEFAULT_SETTINGS);
  const modal = new CreateModal(
    {} as never,
    { state: { ...state, ...options.state }, usingDefaults: false, today: MONDAY, weekStart: 1, paths: [], linkEnabled: false },
    (chosen) => {
      generated.push(chosen);
      return Promise.resolve("ran");
    },
    {
      enabled: options.enabled ?? true,
      request: (chosen, range) => {
        requestsBuilt.push({ state: chosen, range });
        return buildRequest(chosen, range, DEFAULT_SETTINGS, "Test Vault");
      },
      render: (request, control) =>
        new Promise((resolve, reject) => void draws.push({ request, control, resolve: (thumbs) => resolve(thumbs ?? []), reject })),
      onEnabledChange: (enabled) => void enabledChanges.push(enabled),
    },
  );
  modal.open();
  const rows = [...Setting.all];
  const row = (name: string): Row => {
    const found = rows.find((r) => r.name === name);
    if (!found) throw new Error(`no row "${name}": ${rows.map((r) => r.name).join(", ")}`);
    return found;
  };
  const contentEl = (modal as unknown as { contentEl: El }).contentEl;
  const strip = (): El => contentEl.children.find((el) => el.className === "plan-to-paper-preview") as El;
  const note = (): El => contentEl.children.find((el) => el.className.includes("plan-to-paper-preview-note")) as El;
  const figures = (): El[] => strip().children;
  const captions = (): string[] => figures().map((figure) => figure.children[1]?.textContent ?? "");
  const generate = (): Row["buttons"][number] => (rows.find((r) => r.buttons.length === 2) as Row).buttons[0] as Row["buttons"][number];
  const cancel = (): Row["buttons"][number] => (rows.find((r) => r.buttons.length === 2) as Row).buttons[1] as Row["buttons"][number];
  /** A canvas of the size of a thumbnail, as the renderer hands over. */
  const thumbsOf = (draw: Draw, kinds: readonly PreviewThumb<HTMLCanvasElement>["kind"][] = KINDS): PreviewThumb<HTMLCanvasElement>[] =>
    kinds.map((kind) => {
      const canvas = draw.control.createCanvas() as unknown as Canvas;
      canvas.width = 144;
      canvas.height = 204;
      return { kind, image: canvas as unknown as HTMLCanvasElement };
    });
  const settle = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(0);
  };
  return { modal, rows, row, strip, note, figures, captions, generate, cancel, draws, requestsBuilt, enabledChanges, generated, thumbsOf, settle, contentEl };
}

describe("the preview in the create dialog", () => {
  it("adds a switch under the extra pages, then the strip and its note, before the page estimate", () => {
    const { rows, row, contentEl } = open();
    expect(rows.map((r) => r.name)).toEqual([
      "Range",
      "Start date",
      "End date",
      "Template set",
      "Page size",
      "Orientation",
      "Left-handed layout",
      "Mode",
      "Daily-note folder",
      "Date format",
      "Extra pages",
      "Extra page style",
      "Add them",
      "Preview",
      "",
    ]);
    expect(row("Preview").toggle?.value).toBe(true);
    expect(row("Preview").desc).toMatch(/first page of each kind/);
    const classes = contentEl.children.map((el) => el.className);
    expect(classes.indexOf("plan-to-paper-preview")).toBeGreaterThan(-1);
    expect(classes.indexOf("plan-to-paper-hint plan-to-paper-preview-note")).toBe(classes.indexOf("plan-to-paper-preview") + 1);
    // The strip comes before the estimate ("~10 pages") line.
    const estimate = contentEl.children.findIndex((el) => el.textContent === "~10 pages");
    expect(classes.indexOf("plan-to-paper-preview")).toBeLessThan(estimate);
  });

  it("shows a placeholder for each kind at once, and nothing is drawn until the debounce has passed", () => {
    const { strip, captions, draws, note } = open();
    expect(strip().hidden).toBe(false);
    expect(strip().attributes["aria-busy"]).toBe("true");
    expect(captions()).toEqual(["Contents", "Month", "Week", "Day"]);
    expect(note().hidden).toBe(true);
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS - 1);
    expect(draws).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(draws).toHaveLength(1);
  });

  it("draws the planner of the choices: this week, blank, with the page size and orientation of the form", () => {
    const { draws, requestsBuilt } = open({ state: { profile: "eink-10in-3x4", orientation: "landscape", leftHanded: true } });
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    expect(draws[0]?.request).toMatchObject({ range: { start: MONDAY, end: "2026-12-13" }, profile: "eink-10in-3x4", orientation: "landscape", leftHanded: true, mode: "blank" });
    expect(requestsBuilt.at(-1)?.range).toEqual({ start: MONDAY, end: "2026-12-13" });
    expect(requestsBuilt.every((built) => built.state.mode === "blank")).toBe(true);
  });

  it("gives the renderer canvases made on the dialog's own element, and detached from it", async () => {
    const { draws, thumbsOf, contentEl } = open();
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    const [first] = thumbsOf(draws[0] as Draw, ["index"]);
    expect((first?.image as unknown as El).tag).toBe("canvas");
    expect((first?.image as unknown as { parent: unknown }).parent).toBeUndefined();
    expect(contentEl.children).not.toContain(first?.image);
  });

  it("shows the thumbnails when they are drawn, with an extra page when the form has extra pages", async () => {
    const { draws, captions, strip, row, thumbsOf, settle } = open();
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    draws[0]?.resolve(thumbsOf(draws[0]));
    await settle();
    expect(strip().attributes["aria-busy"]).toBe("false");
    expect(captions()).toEqual(["Contents", "Month", "Week", "Day"]);
    expect(strip().children[0]?.children[0]?.tag).toBe("canvas");

    row("Extra pages").dropdown?.pick("2");
    expect(captions()).toEqual(["Contents", "Month", "Week", "Day", "Extra"]);
    expect(strip().children[0]?.children[0]?.className).toBe("plan-to-paper-preview-placeholder");
  });

  it("draws once, for the last choices, after a burst of changes; and the older drawing is told to stop and is not shown", async () => {
    const { draws, row, captions, thumbsOf, settle } = open();
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    const old = draws[0] as Draw;
    row("Page size").dropdown?.pick("a4");
    row("Page size").dropdown?.pick("letter");
    row("Orientation").dropdown?.pick("landscape");
    expect(old.control.isCancelled()).toBe(true);
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS - 1);
    expect(draws).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(draws).toHaveLength(2);
    expect(draws[1]?.request).toMatchObject({ profile: "letter", orientation: "landscape" });
    old.resolve(thumbsOf(old));
    await settle();
    expect(captions().length).toBe(4);
    expect((draws[1] as Draw).control.isCancelled()).toBe(false);
  });

  it("does not draw again for a change that shows nothing: Prefilled mode, or typing in the daily-note folder", () => {
    const { draws, row } = open();
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    row("Mode").dropdown?.pick("prefilled");
    row("Daily-note folder").text?.type("Journal");
    row("Date format").text?.type("YYYY-MM-DD");
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS * 5);
    expect(draws).toHaveLength(1);
  });

  it("keeps the preview when the folder of a prefilled planner is refused: the preview needs the range only", () => {
    const { draws, row, generate, strip } = open({ state: { mode: "prefilled" } });
    row("Daily-note folder").text?.type("../outside");
    expect(generate().disabled).toBe(true);
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    expect(strip().hidden).toBe(false);
    expect(draws).toHaveLength(1);
  });

  it("hides the strip while the range cannot be used, and draws again when it can", () => {
    const { draws, row, strip, generate } = open();
    row("Range").dropdown?.pick("custom");
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    expect(draws).toHaveLength(1);
    row("End date").text?.type("2026-12-01");
    expect(generate().disabled).toBe(true);
    expect(strip().hidden).toBe(true);
    expect(draws[0]?.control.isCancelled()).toBe(true);
    row("End date").text?.type("2026-12-20");
    expect(strip().hidden).toBe(false);
    vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
    expect(draws).toHaveLength(2);
    expect(draws[1]?.request.range).toEqual({ start: MONDAY, end: "2026-12-20" });
  });

  describe("the switch", () => {
    it("hides the strip, stops the drawing and tells the plugin, and draws again when it is switched on", async () => {
      const { row, draws, strip, enabledChanges, settle } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      row("Preview").toggle?.flip(false);
      expect(enabledChanges).toEqual([false]);
      expect(strip().hidden).toBe(true);
      expect(draws[0]?.control.isCancelled()).toBe(true);
      draws[0]?.resolve();
      await settle();
      expect(strip().hidden).toBe(true);
      row("Preview").toggle?.flip(true);
      expect(enabledChanges).toEqual([false, true]);
      expect(strip().hidden).toBe(false);
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      expect(draws).toHaveLength(2);
    });

    it("opens with no strip and no drawing when the stored switch is off, and draws when it is turned on", () => {
      const { row, draws, strip } = open({ enabled: false });
      expect(row("Preview").toggle?.value).toBe(false);
      expect(strip().hidden).toBe(true);
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS * 3);
      expect(draws).toHaveLength(0);
      row("Preview").toggle?.flip(true);
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      expect(draws).toHaveLength(1);
    });

    it("lets changes of the choices through without drawing while it is off", () => {
      const { row, draws } = open({ enabled: false });
      row("Page size").dropdown?.pick("a4");
      row("Range").dropdown?.pick("nextMonth");
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS * 3);
      expect(draws).toHaveLength(0);
    });
  });

  describe("when the preview cannot be drawn", () => {
    it("hides the strip and shows the short note, and Generate still works", async () => {
      const { draws, strip, note, generate, generated, settle } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      draws[0]?.reject(new Error("no pdf.js"));
      await settle();
      expect(strip().hidden).toBe(true);
      expect(note().hidden).toBe(false);
      expect(note().textContent).toBe("The preview is not available here. You can still generate the planner.");
      expect(generate().disabled).toBe(false);
      await generate().click();
      expect(generated).toHaveLength(1);
    });

    it("gives up after the time limit: the note shows, the drawing is told to stop, Generate works", async () => {
      const { draws, strip, note, generate, generated } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      vi.advanceTimersByTime(PREVIEW_TIMEOUT_MS);
      expect(strip().hidden).toBe(true);
      expect(note().hidden).toBe(false);
      expect(draws[0]?.control.isCancelled()).toBe(true);
      await generate().click();
      expect(generated).toHaveLength(1);
    });

    it("keeps the note when the choices change, and shows the strip again when the switch is turned off and on", async () => {
      const { draws, row, note, strip, settle } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      draws[0]?.reject(new Error("no pdf.js"));
      await settle();
      row("Page size").dropdown?.pick("a4");
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS * 3);
      expect(draws).toHaveLength(1);
      expect(note().hidden).toBe(false);
      row("Preview").toggle?.flip(false);
      expect(note().hidden).toBe(true);
      row("Preview").toggle?.flip(true);
      expect(strip().hidden).toBe(false);
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      expect(draws).toHaveLength(2);
    });
  });

  describe("Generate and every other way of closing", () => {
    it("never wait for the preview: Generate is enabled and works while the strip is still placeholders, and stops the drawing", () => {
      const { draws, generate, generated, captions } = open();
      expect(captions()).toEqual(["Contents", "Month", "Week", "Day"]);
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      expect(generate().disabled).toBe(false);
      void generate().click();
      expect(generated).toHaveLength(1);
      expect(draws[0]?.control.isCancelled()).toBe(true);
    });

    it("start no drawing when the dialog is closed during the debounce", () => {
      const { generate, draws } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS - 10);
      void generate().click();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS * 5);
      expect(draws).toHaveLength(0);
    });

    it("stop the drawing and leave the strip alone when Cancel is pressed, and ignore a result that arrives later", async () => {
      const { draws, cancel, strip, thumbsOf, settle } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      const shown = strip();
      expect(shown.children).toHaveLength(4);
      cancel().click();
      expect(draws[0]?.control.isCancelled()).toBe(true);
      draws[0]?.resolve(thumbsOf(draws[0] as Draw));
      await settle();
      // Still the placeholders: the thumbnails that arrived after the close were not put in the strip.
      expect(shown.children).toHaveLength(4);
      expect(shown.children[0]?.children[0]?.className).toBe("plan-to-paper-preview-placeholder");
    });

    it("stop the drawing at once, before the closing animation has ended and onClose has run (a phone)", () => {
      Modal.deferred = true;
      const { draws, generate, generated } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      void generate().click();
      expect(generated).toHaveLength(1);
      expect(draws[0]?.control.isCancelled()).toBe(true);
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS * 5);
      expect(draws).toHaveLength(1);
    });

    it("stop the drawing when the dialog is closed by the modal itself (Escape, the X, a click outside)", () => {
      const { draws, modal } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      modal.close();
      expect(draws[0]?.control.isCancelled()).toBe(true);
    });

    it("stop the drawing when onClose runs without close() having been called", () => {
      const { draws, modal } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      modal.onClose();
      expect(draws[0]?.control.isCancelled()).toBe(true);
    });

    it("does not report a failure after the close", async () => {
      const { draws, modal, settle, note, strip } = open();
      vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS);
      const shownNote = note();
      const shownStrip = strip();
      modal.close();
      draws[0]?.reject(new Error("late"));
      await settle();
      expect(shownNote.hidden).toBe(true);
      expect(shownStrip.hidden).toBe(false);
    });
  });
});
