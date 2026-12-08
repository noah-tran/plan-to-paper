// The create dialog, drawn with a very small stand-in for the parts of the Obsidian API that it touches (Modal, Setting and its
// controls, a few DOM elements), in the style of the overwrite dialog's test. It checks what the dialog shows, that each control
// changes the choices that Generate hands on, that a range that cannot be used shows its message and disables Generate, and that
// closing the dialog any other way (Cancel, Escape, the X, a click outside: all go through close()) generates nothing, also when
// Generate is pressed while the dialog is still closing. The rules themselves are tested in create-form.test.ts, and what the
// dialog looks like is checked by hand in a dev vault.
import { describe, expect, it, vi } from "vitest";
import type { WeekStart } from "../core/model/dates";
import type { FormState } from "./create-form";

vi.mock("obsidian", () => {
  class FakeElement {
    children: FakeElement[] = [];
    className = "";
    textContent = "";
    hidden = false;
    type = "";
    attributes: Record<string, string> = {};
    ownerDocument = { createElement: () => new FakeElement() };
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
    setAttribute(name: string, value: string): void {
      this.attributes[name] = value;
    }
  }
  class FakeDropdown {
    options: { value: string; label: string }[] = [];
    value = "";
    handler: (value: string) => void = () => undefined;
    addOption(value: string, label: string): this {
      this.options.push({ value, label });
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
    /** What a user does: the control shows the value, then tells the dialog. */
    pick(value: string): void {
      this.value = value;
      this.handler(value);
    }
  }
  class FakeText {
    value = "";
    placeholder = "";
    inputEl = new FakeElement();
    handler: (value: string) => void = () => undefined;
    setValue(value: string): this {
      this.value = value;
      return this;
    }
    setPlaceholder(placeholder: string): this {
      this.placeholder = placeholder;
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
    label = "";
    cta = false;
    disabled = false;
    handler: () => unknown = () => undefined;
    setButtonText(label: string): this {
      this.label = label;
      return this;
    }
    setCta(): this {
      this.cta = true;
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
    /** A click on a disabled button does nothing, as in the browser. */
    click(): unknown {
      return this.disabled ? undefined : this.handler();
    }
    /** The handler itself, as if the button were not disabled: what a stale or scripted click would reach. */
    press(): unknown {
      return this.handler();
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
  // Like Obsidian on a phone, `close()` runs `onClose()` only after the closing animation: here, when the test calls `Modal.finishClosing()`.
  class Modal {
    static closing: (() => void)[] = [];
    static finishClosing(): void {
      for (const run of Modal.closing.splice(0)) run();
    }
    contentEl = new FakeElement();
    titleEl = new FakeElement();
    closeCalls = 0;
    constructor(readonly app: unknown) {}
    open(): void {
      this.onOpen();
    }
    close(): void {
      this.closeCalls++;
      Modal.closing.push(() => this.onClose());
    }
    onOpen(): void {}
    onClose(): void {}
  }
  return { Modal, Setting };
});

interface El {
  children: El[];
  className: string;
  textContent: string;
  hidden: boolean;
  attributes: Record<string, string>;
}
interface Dropdown {
  options: { value: string; label: string }[];
  value: string;
  pick(value: string): void;
}
interface Text {
  value: string;
  placeholder: string;
  inputEl: El & { type: string };
  type(value: string): void;
}
interface Toggle {
  value: boolean;
  flip(value: boolean): void;
}
interface Button {
  label: string;
  cta: boolean;
  disabled: boolean;
  click(): unknown;
  press(): unknown;
}
interface Row {
  name: string;
  desc: string;
  settingEl: El;
  dropdown?: Dropdown;
  text?: Text;
  toggle?: Toggle;
  buttons: Button[];
}
const { Setting, Modal } = (await import("obsidian")) as unknown as { Setting: { all: Row[] }; Modal: { finishClosing(): void } };
const { CreateModal } = await import("./create-modal");
const { initialForm } = await import("./create-form");
const { DEFAULT_SETTINGS } = await import("../settings");

const MONDAY = "2026-12-07";

function open(overrides: { state?: Partial<FormState>; usingDefaults?: boolean; weekStart?: WeekStart; today?: string; paths?: string[]; linkEnabled?: boolean } = {}) {
  Setting.all.length = 0;
  const generated: FormState[] = [];
  const dates: string[] = [];
  const onGenerate = vi.fn((state: FormState, today: string) => {
    generated.push(state);
    dates.push(today);
    return Promise.resolve("ran");
  });
  const { state } = initialForm(DEFAULT_SETTINGS);
  const modal = new CreateModal(
    {} as never,
    {
      state: { ...state, ...overrides.state },
      usingDefaults: overrides.usingDefaults ?? true,
      today: overrides.today ?? MONDAY,
      weekStart: overrides.weekStart ?? 1,
      paths: overrides.paths ?? [],
      linkEnabled: overrides.linkEnabled ?? false,
    },
    onGenerate,
  );
  modal.open();
  const rows = [...Setting.all];
  const row = (name: string): Row => {
    const found = rows.find((r) => r.name === name);
    if (!found) throw new Error(`no row "${name}": ${rows.map((r) => r.name).join(", ")}`);
    return found;
  };
  const view = modal as unknown as { titleEl: El; contentEl: El; closeCalls: number };
  const lines = (): El[] => view.contentEl.children;
  const byClass = (className: string): El[] => lines().filter((el) => el.className === className);
  /** The line under the range (hint) and the error line, in the order that the dialog adds them. */
  const hints = (): El[] => byClass("plan-to-paper-hint");
  const error = (): El => byClass("plan-to-paper-error")[0] as El;
  /** The lines that the dialog adds for a prefilled planner and for the privacy statement, by the second class that each carries. */
  const extra = (name: "daily-error" | "daily-found" | "warning" | "privacy"): El[] => lines().filter((el) => el.className.split(" ").includes(`plan-to-paper-${name}`));
  const found = (): El => extra("daily-found")[0] as El;
  const warning = (): El => extra("warning")[0] as El;
  const privacy = (): El => extra("privacy")[0] as El;
  /** The messages under the folder row and the format row. */
  const dailyErrors = (): { folder: El; format: El } => ({ folder: extra("daily-error")[0] as El, format: extra("daily-error")[1] as El });
  const generate = (): Button => (rows.find((r) => r.buttons.length === 2) as Row).buttons[0] as Button;
  const cancel = (): Button => (rows.find((r) => r.buttons.length === 2) as Row).buttons[1] as Button;
  return { modal, view, rows, row, hints, error, found, warning, privacy, dailyErrors, generate, cancel, generated, dates, onGenerate };
}

describe("the create dialog", () => {
  it("shows the title and a control for each choice, in their usual order", () => {
    const { view, rows } = open();
    expect(view.titleEl.textContent).toBe("Create planner");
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
      "",
    ]);
  });

  it("marks the rows that come and go, so that the rule of styles.css can hide them", () => {
    const { rows } = open();
    const marked = rows.filter((r) => r.settingEl.className === "plan-to-paper-row").map((r) => r.name);
    expect(marked).toEqual(["Start date", "End date", "Daily-note folder", "Date format", "Extra page style", "Add them"]);
  });

  it("opens with the choices it was given, and lists what each control offers", () => {
    const { row } = open({ state: { rangePreset: "nextMonth", profile: "eink-10in-3x4", orientation: "landscape", leftHanded: true, extraPages: { kind: "dotted", after: "week", count: 2 } } });
    expect(row("Range").dropdown?.value).toBe("nextMonth");
    expect(row("Range").dropdown?.options.map((o) => o.label)).toEqual(["This week", "Next week", "This month", "Next month", "This quarter", "Next quarter", "Year 2026", "Year 2027", "Custom"]);
    expect(row("Template set").dropdown?.options).toEqual([{ value: "standard", label: "Standard" }]);
    expect(row("Page size").dropdown?.value).toBe("eink-10in-3x4");
    expect(row("Page size").dropdown?.options.map((o) => o.label)).toEqual(["A4 (print)", "A5 (print)", "Letter (print)", "E-ink 10 in, 3:4"]);
    expect(row("Orientation").dropdown?.value).toBe("landscape");
    expect(row("Left-handed layout").toggle?.value).toBe(true);
    expect(row("Extra pages").dropdown?.value).toBe("2");
    expect(row("Extra pages").dropdown?.options).toHaveLength(11);
    expect(row("Extra page style").dropdown?.value).toBe("dotted");
    expect(row("Add them").dropdown?.value).toBe("week");
  });

  it("shows the range in words and the page count for the first choices, and the first-use note", () => {
    const { hints, error, generate } = open();
    expect(hints().map((h) => h.textContent)).toEqual(["Monday, 7 December 2026 to Sunday, 13 December 2026", "~10 pages", "Using default settings"]);
    expect(error().hidden).toBe(true);
    expect(generate().disabled).toBe(false);
    expect(generate().cta).toBe(true);
  });

  it("does not say \"Using default settings\" when there are saved choices", () => {
    const { hints } = open({ usingDefaults: false });
    expect(hints().map((h) => h.textContent)).not.toContain("Using default settings");
  });

  it("starts weeks on the day of the settings: Sunday", () => {
    const { hints } = open({ weekStart: 0 });
    expect(hints()[0]?.textContent).toBe("Sunday, 6 December 2026 to Saturday, 12 December 2026");
  });

  it("offers the next two years by their number, from the date that it was given", () => {
    const { row } = open({ today: "2026-12-31" });
    expect(row("Range").dropdown?.options.map((o) => o.label)).toContain("Year 2027");
    const later = open({ today: "2027-01-01" });
    expect(later.row("Range").dropdown?.options.map((o) => o.label)).toContain("Year 2028");
  });

  describe("the range", () => {
    it("shows the date inputs only for Custom, as date inputs, starting at the range that was showing", () => {
      const { row } = open();
      expect(row("Start date").settingEl.hidden).toBe(true);
      expect(row("End date").settingEl.hidden).toBe(true);
      row("Range").dropdown?.pick("custom");
      expect(row("Start date").settingEl.hidden).toBe(false);
      expect(row("End date").settingEl.hidden).toBe(false);
      expect(row("Start date").text?.inputEl.type).toBe("date");
      expect(row("Start date").text?.value).toBe("2026-12-07");
      expect(row("End date").text?.value).toBe("2026-12-13");
      row("Range").dropdown?.pick("thisYear");
      expect(row("Start date").settingEl.hidden).toBe(true);
    });

    it("offers the quarters: the words and the page count follow, also over the end of the year", () => {
      const { row, hints, generate, generated } = open({ today: "2026-12-31" });
      row("Range").dropdown?.pick("thisQuarter");
      expect(hints()[0]?.textContent).toBe("Thursday, 1 October 2026 to Thursday, 31 December 2026");
      row("Range").dropdown?.pick("nextQuarter");
      expect(hints().map((h) => h.textContent).slice(0, 2)).toEqual(["Friday, 1 January 2027 to Wednesday, 31 March 2027", "~108 pages"]);
      expect(generate().disabled).toBe(false);
      generate().click();
      expect(generated[0]?.rangePreset).toBe("nextQuarter");
    });

    it("updates the words and the page count when a preset is chosen: Year 2027 is 431 pages", () => {
      const { row, hints } = open();
      row("Range").dropdown?.pick("nextYear");
      expect(hints().map((h) => h.textContent).slice(0, 2)).toEqual(["Friday, 1 January 2027 to Friday, 31 December 2027", "~431 pages"]);
    });

    it("refuses an end before the start: the message shows, the field is marked, and Generate is disabled and does nothing", () => {
      const { row, error, generate, hints, onGenerate } = open();
      row("Range").dropdown?.pick("custom");
      row("End date").text?.type("2026-12-01");
      expect(error().textContent).toBe("The end date is before the start date.");
      expect(error().hidden).toBe(false);
      expect(error().attributes.role).toBe("alert");
      expect(row("End date").text?.inputEl.attributes["aria-invalid"]).toBe("true");
      expect(row("Start date").text?.inputEl.attributes["aria-invalid"]).toBe("false");
      expect(generate().disabled).toBe(true);
      expect(hints().map((h) => h.hidden)).toEqual([true, true, false]);
      generate().click();
      expect(onGenerate).not.toHaveBeenCalled();
      // Fixing the date enables it again and removes the message.
      row("End date").text?.type("2026-12-09");
      expect(error().hidden).toBe(true);
      expect(error().textContent).toBe("");
      expect(row("End date").text?.inputEl.attributes["aria-invalid"]).toBe("false");
      expect(generate().disabled).toBe(false);
      expect(hints()[1]?.textContent).toBe("~6 pages");
    });

    it("refuses a date that is not a date, an empty date (an unfinished date input) and a range longer than 366 days", () => {
      const { row, error, generate } = open();
      row("Range").dropdown?.pick("custom");
      row("Start date").text?.type("");
      expect(error().textContent).toBe("Enter the start date as year-month-day, for example 2027-01-04.");
      expect(row("Start date").text?.inputEl.attributes["aria-invalid"]).toBe("true");
      expect(generate().disabled).toBe(true);
      row("Start date").text?.type("2027-02-30");
      expect(generate().disabled).toBe(true);
      row("Start date").text?.type("2027-01-01");
      row("End date").text?.type("not a date");
      expect(error().textContent).toBe("Enter the end date as year-month-day, for example 2027-01-10.");
      row("End date").text?.type("2029-01-01");
      expect(error().textContent).toBe("A planner covers at most 366 days. This range is 732 days.");
      expect(row("Start date").text?.inputEl.attributes["aria-invalid"]).toBe("true");
      expect(row("End date").text?.inputEl.attributes["aria-invalid"]).toBe("true");
      expect(generate().disabled).toBe(true);
      row("End date").text?.type("2027-12-31");
      expect(generate().disabled).toBe(false);
    });

    it("keeps Generate disabled when the dialog opens on an invalid custom range, and enabled for 366 days", () => {
      expect(open({ state: { rangePreset: "custom", customStart: "", customEnd: "" } }).generate().disabled).toBe(true);
      expect(open({ state: { rangePreset: "custom", customStart: "2028-01-01", customEnd: "2028-12-31" } }).generate().disabled).toBe(false);
    });
  });

  describe("the extra pages", () => {
    it("show their style and placement only when there is at least one, and change the page count", () => {
      const { row, hints } = open();
      expect(row("Extra page style").settingEl.hidden).toBe(true);
      expect(row("Add them").settingEl.hidden).toBe(true);
      row("Extra pages").dropdown?.pick("2");
      expect(row("Extra page style").settingEl.hidden).toBe(false);
      expect(row("Add them").settingEl.hidden).toBe(false);
      expect(hints()[1]?.textContent).toBe("~24 pages");
      row("Add them").dropdown?.pick("week");
      expect(hints()[1]?.textContent).toBe("~12 pages");
      row("Extra pages").dropdown?.pick("0");
      expect(row("Extra page style").settingEl.hidden).toBe(true);
      expect(hints()[1]?.textContent).toBe("~10 pages");
    });
  });

  describe("Generate", () => {
    it("hands on the choices that were made, closes the dialog and runs once", async () => {
      const { row, generate, generated, dates, onGenerate, view } = open();
      row("Range").dropdown?.pick("nextMonth");
      row("Template set").dropdown?.pick("standard");
      row("Page size").dropdown?.pick("a4");
      row("Orientation").dropdown?.pick("landscape");
      row("Left-handed layout").toggle?.flip(true);
      row("Extra pages").dropdown?.pick("3");
      row("Extra page style").dropdown?.pick("grid");
      row("Add them").dropdown?.pick("week");
      const result = generate().click();
      expect(await result).toBe("ran");
      expect(generated).toEqual([
        {
          rangePreset: "nextMonth",
          customStart: "",
          customEnd: "",
          templateSet: "standard",
          profile: "a4",
          orientation: "landscape",
          leftHanded: true,
          extraPages: { kind: "grid", after: "week", count: 3 },
          mode: "blank",
          dailyNotes: { folder: "", dateFormat: "YYYY-MM-DD" },
        },
      ]);
      expect(onGenerate).toHaveBeenCalledTimes(1);
      expect(dates).toEqual([MONDAY]);
      expect(view.closeCalls).toBe(1);
    });

    it("hands on the date the dialog was opened with, so that a dialog left open past midnight still means what it showed", () => {
      const { row, generate, onGenerate } = open({ today: "2026-12-31" });
      row("Range").dropdown?.pick("nextQuarter");
      generate().click();
      expect(onGenerate).toHaveBeenCalledWith(expect.objectContaining({ rangePreset: "nextQuarter" }), "2026-12-31");
    });

    it("hands on a custom range as typed", () => {
      const { row, generate, generated } = open();
      row("Range").dropdown?.pick("custom");
      row("Start date").text?.type("2027-01-04");
      row("End date").text?.type("2027-01-10");
      generate().click();
      expect(generated[0]).toMatchObject({ rangePreset: "custom", customStart: "2027-01-04", customEnd: "2027-01-10" });
    });

    it("runs only once when the button is pressed again while the dialog is closing", () => {
      const { generate, onGenerate, view } = open();
      generate().click();
      generate().click();
      expect(onGenerate).toHaveBeenCalledTimes(1);
      expect(view.closeCalls).toBe(1);
    });

    it("does not run after Cancel: pressing Generate while the dialog is closing, and after it closed, does nothing", () => {
      const { cancel, generate, onGenerate, view } = open();
      cancel().click();
      expect(view.closeCalls).toBe(1);
      // On a phone onClose runs only after the closing animation: the dialog is still on screen, and the button still works.
      generate().click();
      generate().press();
      expect(onGenerate).not.toHaveBeenCalled();
      Modal.finishClosing();
      generate().click();
      generate().press();
      expect(onGenerate).not.toHaveBeenCalled();
      expect(view.closeCalls).toBe(1);
    });

    it("does not run after a dismissal (Escape, the X, a click outside call close()): Generate does nothing while the dialog is still closing, and after", () => {
      const { modal, generate, onGenerate, view } = open();
      modal.close();
      expect(view.closeCalls).toBe(1);
      // On a phone onClose has not run yet: the dialog is on screen and the button still answers.
      generate().click();
      generate().press();
      expect(onGenerate).not.toHaveBeenCalled();
      Modal.finishClosing();
      generate().click();
      generate().press();
      expect(onGenerate).not.toHaveBeenCalled();
    });

    it("does not run when onClose is the only thing that ran (a close that did not go through close()): Generate does nothing", () => {
      const { modal, generate, onGenerate } = open();
      (modal as unknown as { onClose(): void }).onClose();
      generate().press();
      expect(onGenerate).not.toHaveBeenCalled();
    });

    it("does nothing when the Generate handler is reached for a range that is not valid (a click that the disabled button should have stopped)", () => {
      const { row, generate, onGenerate, view } = open();
      row("Range").dropdown?.pick("custom");
      row("End date").text?.type("2026-12-01");
      expect(generate().disabled).toBe(true);
      expect(generate().press()).toBeUndefined();
      expect(onGenerate).not.toHaveBeenCalled();
      expect(view.closeCalls).toBe(0);
      // The dialog stays usable: fixing the date lets Generate run.
      row("End date").text?.type("2026-12-09");
      generate().click();
      expect(onGenerate).toHaveBeenCalledTimes(1);
      expect(view.closeCalls).toBe(1);
    });

    it("does nothing when the Generate handler is reached for a daily-note folder that is not valid in Prefilled mode", () => {
      const { row, generate, onGenerate, view } = open();
      row("Mode").dropdown?.pick("prefilled");
      row("Daily-note folder").text?.type("../x");
      expect(generate().disabled).toBe(true);
      expect(generate().press()).toBeUndefined();
      expect(onGenerate).not.toHaveBeenCalled();
      expect(view.closeCalls).toBe(0);
      // The dialog stays usable: fixing the folder lets Generate run.
      row("Daily-note folder").text?.type("Journal");
      generate().click();
      expect(onGenerate).toHaveBeenCalledTimes(1);
      expect(view.closeCalls).toBe(1);
    });

    it("does nothing when the Generate handler is reached for a date format that is not valid in Prefilled mode", () => {
      const { row, generate, onGenerate, view } = open();
      row("Mode").dropdown?.pick("prefilled");
      row("Date format").text?.type("HH:mm");
      expect(generate().disabled).toBe(true);
      expect(generate().press()).toBeUndefined();
      expect(onGenerate).not.toHaveBeenCalled();
      expect(view.closeCalls).toBe(0);
      row("Date format").text?.type("YYYY-MM-DD");
      generate().click();
      expect(onGenerate).toHaveBeenCalledTimes(1);
      expect(view.closeCalls).toBe(1);
    });

    it("does not run when the dialog is dismissed (Escape, the X, a click outside): onClose only empties it", () => {
      const { modal, onGenerate, view } = open();
      (modal as unknown as { onClose(): void }).onClose();
      expect(onGenerate).not.toHaveBeenCalled();
      expect(view.contentEl.children).toEqual([]);
    });

    it("hands on copies: changing the choices afterwards in the dialog does not change what was handed on", () => {
      const { row, generate, generated } = open();
      generate().click();
      row("Page size").dropdown?.pick("letter");
      expect(generated[0]?.profile).toBe("a5");
    });
  });

  describe("the mode", () => {
    const DAILY = ["Daily/2026-12-01.md", "Daily/2026-12-08.md", "Notes/idea.md"];

    it("is a dropdown after Left-handed that offers Blank and Prefilled, with a description, and opens on Blank", () => {
      const { rows, row } = open();
      const names = rows.map((r) => r.name);
      expect(names.indexOf("Mode")).toBe(names.indexOf("Left-handed layout") + 1);
      expect(row("Mode").dropdown?.options).toEqual([
        { value: "blank", label: "Blank" },
        { value: "prefilled", label: "Prefilled" },
      ]);
      expect(row("Mode").dropdown?.value).toBe("blank");
      expect(row("Mode").desc).toBe("A prefilled planner shows the tasks and events of your notes on its pages. A blank one has none.");
    });

    it("opens on the mode it was given, and on the folder and format of the settings in the two rows (the vault root shows its placeholder)", () => {
      const { row } = open({ state: { mode: "prefilled", dailyNotes: { folder: "Journal", dateFormat: "YYYY/MM/DD" } } });
      expect(row("Mode").dropdown?.value).toBe("prefilled");
      expect(row("Daily-note folder").settingEl.hidden).toBe(false);
      expect(row("Daily-note folder").text?.value).toBe("Journal");
      expect(row("Date format").text?.value).toBe("YYYY/MM/DD");
      expect(open().row("Daily-note folder").text?.placeholder).toBe("Vault root");
    });

    it("shows the folder and format rows only in Prefilled mode, live as the mode changes", () => {
      const { row } = open();
      expect(row("Daily-note folder").settingEl.hidden).toBe(true);
      expect(row("Date format").settingEl.hidden).toBe(true);
      row("Mode").dropdown?.pick("prefilled");
      expect(row("Daily-note folder").settingEl.hidden).toBe(false);
      expect(row("Date format").settingEl.hidden).toBe(false);
      row("Mode").dropdown?.pick("blank");
      expect(row("Daily-note folder").settingEl.hidden).toBe(true);
      expect(row("Date format").settingEl.hidden).toBe(true);
    });

    it("hands on the mode and the typed folder and format when Generate is pressed", () => {
      const { row, generate, generated } = open();
      row("Mode").dropdown?.pick("prefilled");
      row("Daily-note folder").text?.type("Journal/");
      row("Date format").text?.type("YYYY-MM-DD");
      generate().click();
      expect(generated[0]).toMatchObject({ mode: "prefilled", dailyNotes: { folder: "Journal/", dateFormat: "YYYY-MM-DD" } });
    });

    it("hands on nothing after Cancel, whatever was typed in the rows: the plugin never hears of it, so nothing is saved", () => {
      const { row, cancel, generate, onGenerate, view } = open();
      row("Mode").dropdown?.pick("prefilled");
      row("Daily-note folder").text?.type("Journal");
      cancel().click();
      generate().click();
      expect(onGenerate).not.toHaveBeenCalled();
      expect(view.closeCalls).toBe(1);
    });

    it("keeps what was typed when the mode goes back and forth", () => {
      const { row } = open();
      row("Mode").dropdown?.pick("prefilled");
      row("Daily-note folder").text?.type("Journal");
      row("Mode").dropdown?.pick("blank");
      row("Mode").dropdown?.pick("prefilled");
      expect(row("Daily-note folder").text?.value).toBe("Journal");
    });

    it("disables Generate for a folder or a date format that the settings tab would refuse, in Prefilled mode only", () => {
      const { row, generate, dailyErrors, error, onGenerate } = open();
      // Blank: the rows are hidden and their values count for nothing, so the same text is no reason to refuse.
      row("Daily-note folder").text?.type("../Outside");
      row("Date format").text?.type("HH:mm");
      expect(generate().disabled).toBe(false);
      expect(dailyErrors().folder.hidden).toBe(true);
      expect(dailyErrors().format.hidden).toBe(true);
      row("Mode").dropdown?.pick("prefilled");
      expect(generate().disabled).toBe(true);
      expect(dailyErrors().folder.textContent).not.toBe("");
      expect(dailyErrors().folder.hidden).toBe(false);
      expect(dailyErrors().folder.attributes.role).toBe("alert");
      expect(dailyErrors().format.textContent).not.toBe("");
      expect(row("Daily-note folder").text?.inputEl.attributes["aria-invalid"]).toBe("true");
      expect(row("Date format").text?.inputEl.attributes["aria-invalid"]).toBe("true");
      // The line under the range is for the range, and says nothing here.
      expect(error().hidden).toBe(true);
      generate().click();
      expect(onGenerate).not.toHaveBeenCalled();
      // Fixing one value leaves the other message and the button as they are; fixing both enables Generate.
      row("Daily-note folder").text?.type("Journal");
      expect(dailyErrors().folder.hidden).toBe(true);
      expect(row("Daily-note folder").text?.inputEl.attributes["aria-invalid"]).toBe("false");
      expect(generate().disabled).toBe(true);
      row("Date format").text?.type("YYYY-MM-DD");
      expect(dailyErrors().format.hidden).toBe(true);
      expect(generate().disabled).toBe(false);
      // Going back to Blank enables it again, whatever the rows hold.
      row("Date format").text?.type("");
      expect(generate().disabled).toBe(true);
      expect(dailyErrors().format.textContent).toBe("Enter a date format.");
      row("Mode").dropdown?.pick("blank");
      expect(generate().disabled).toBe(false);
      expect(dailyErrors().format.hidden).toBe(true);
    });

    it("shows the message of the range and the messages of the rows together, each in its place", () => {
      const { row, error, dailyErrors, generate } = open();
      row("Range").dropdown?.pick("custom");
      row("End date").text?.type("2026-12-01");
      row("Mode").dropdown?.pick("prefilled");
      row("Daily-note folder").text?.type("Daily/.hidden");
      expect(error().textContent).toBe("The end date is before the start date.");
      expect(dailyErrors().folder.hidden).toBe(false);
      expect(generate().disabled).toBe(true);
    });

    it("says how many daily notes the range has, in the singular and the plural, and follows the range and the rows", () => {
      const { row, found } = open({ state: { mode: "prefilled", dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" } }, paths: DAILY });
      // This week is 7 to 13 December: one daily note (the 8th).
      expect(found().textContent).toBe("Found 1 daily note in range.");
      expect(found().hidden).toBe(false);
      row("Range").dropdown?.pick("thisMonth");
      expect(found().textContent).toBe("Found 2 daily notes in range.");
      row("Range").dropdown?.pick("nextMonth");
      expect(found().textContent).toBe("Found 0 daily notes in range.");
      row("Range").dropdown?.pick("thisMonth");
      row("Daily-note folder").text?.type("Notes");
      expect(found().textContent).toBe("Found 0 daily notes in range.");
      // A folder that is typed with a slash at the end means the same folder.
      row("Daily-note folder").text?.type("Daily/");
      expect(found().textContent).toBe("Found 2 daily notes in range.");
    });

    it("shows no count in Blank mode, when the range cannot be used, or when a value cannot be used", () => {
      const { row, found } = open({ state: { dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" } }, paths: DAILY });
      expect(found().hidden).toBe(true);
      row("Mode").dropdown?.pick("prefilled");
      expect(found().hidden).toBe(false);
      row("Range").dropdown?.pick("custom");
      row("End date").text?.type("2026-12-01");
      expect(found().hidden).toBe(true);
      row("End date").text?.type("2026-12-31");
      expect(found().hidden).toBe(false);
      row("Date format").text?.type("HH:mm");
      expect(found().hidden).toBe(true);
    });

    it("warns, in Prefilled mode, when no file of the whole vault is a daily note of the folder and the format, naming both", () => {
      const { row, warning } = open({ state: { mode: "prefilled", dailyNotes: { folder: "Journal", dateFormat: "YYYY-MM-DD" } }, paths: DAILY });
      expect(warning().textContent).toBe("No daily notes found in Journal with the format YYYY-MM-DD.");
      expect(warning().hidden).toBe(false);
      row("Daily-note folder").text?.type("Daily");
      expect(warning().hidden).toBe(true);
      row("Daily-note folder").text?.type("Journal");
      expect(warning().hidden).toBe(false);
      // Blank mode has no daily-note rows, so no warning about them.
      row("Mode").dropdown?.pick("blank");
      expect(warning().hidden).toBe(true);
    });

    it("has a variant of the warning for the vault root", () => {
      const { warning } = open({ state: { mode: "prefilled", dailyNotes: { folder: "", dateFormat: "YYYY/MM/DD" } }, paths: DAILY });
      expect(warning().textContent).toBe("No daily notes found in the vault root with the format YYYY/MM/DD.");
    });

    it("does not warn because the range is in the future or in the past: it asks about the whole vault", () => {
      const { row, warning, found } = open({ state: { mode: "prefilled", dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" } }, paths: DAILY });
      row("Range").dropdown?.pick("nextYear");
      expect(found().textContent).toBe("Found 0 daily notes in range.");
      expect(warning().hidden).toBe(true);
    });

    it("warns for an empty vault, and says nothing about the folder while the folder is not valid", () => {
      const { row, warning } = open({ state: { mode: "prefilled", dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" } }, paths: [] });
      expect(warning().hidden).toBe(false);
      row("Daily-note folder").text?.type("a/../b");
      expect(warning().hidden).toBe(true);
    });

    it("states the privacy of the links in both modes while the link is on, and not when it is off", () => {
      const on = open({ linkEnabled: true });
      expect(on.privacy().hidden).toBe(false);
      expect(on.privacy().textContent).toBe(
        'The links to daily notes put the name of this vault and the paths of the notes in the PDF. To leave them out, turn off "Link to the daily note" in the settings.',
      );
      on.row("Mode").dropdown?.pick("prefilled");
      expect(on.privacy().hidden).toBe(false);
      on.row("Mode").dropdown?.pick("blank");
      expect(on.privacy().hidden).toBe(false);
      for (const mode of ["blank", "prefilled"] as const) {
        const off = open({ linkEnabled: false, state: { mode } });
        expect(off.privacy().hidden, mode).toBe(true);
        expect(off.privacy().textContent, mode).toBe("");
      }
    });
  });

  describe("a refused choice", () => {
    it("is not applied: a value that the control did not offer leaves the choices as they were", () => {
      const { row, generate, generated } = open();
      row("Page size").dropdown?.pick("a0");
      generate().click();
      expect(generated[0]?.profile).toBe("a5");
    });

    it("is not applied to the mode either: the dropdown goes back to the mode that is held and the rows stay hidden", () => {
      const { row, generate, generated } = open();
      row("Mode").dropdown?.pick("both");
      expect(row("Mode").dropdown?.value).toBe("blank");
      expect(row("Daily-note folder").settingEl.hidden).toBe(true);
      generate().click();
      expect(generated[0]?.mode).toBe("blank");
    });
  });
});
