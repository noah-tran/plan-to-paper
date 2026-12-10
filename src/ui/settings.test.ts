// The settings tab, drawn with a very small stand-in for the parts of the Obsidian API that it touches (Setting and its
// controls, and a few DOM elements), to check the behaviour that the rules of settings-fields.ts cannot: a valid change
// is kept and saved, an invalid one shows its message under the control and is not saved, a refused choice in a dropdown
// goes back to the stored value, and the live example follows the folder. What the tab looks like is checked by hand in a
// dev vault. The plugin class is drawn with the same kind of stand-in, to check what
// happens to a failed write and to a change that is still waiting when the plugin unloads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type PlanToPaperSettings } from "../settings";
import { SETTINGS_SECTIONS } from "./settings-fields";

vi.mock("obsidian", () => {
  class FakeElement {
    children: FakeElement[] = [];
    className = "";
    textContent = "";
    hidden = false;
    attributes: Record<string, string> = {};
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
    replaceChildren(): void {
      this.children = [];
    }
    setAttribute(name: string, value: string): void {
      this.attributes[name] = value;
    }
  }
  class FakeComponent {
    value: string | boolean = "";
    options: string[] = [];
    placeholder = "";
    inputEl = new FakeElement();
    handler: (value: never) => void = () => undefined;
    setValue(value: string | boolean): this {
      this.value = value;
      return this;
    }
    addOption(value: string): this {
      this.options.push(value);
      return this;
    }
    setPlaceholder(text: string): this {
      this.placeholder = text;
      return this;
    }
    onChange(handler: (value: never) => void): this {
      this.handler = handler;
      return this;
    }
  }
  class Setting {
    static all: Setting[] = [];
    name = "";
    desc = "";
    heading = false;
    infoEl = new FakeElement();
    component: FakeComponent | undefined;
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
    setHeading(): this {
      this.heading = true;
      return this;
    }
    private add(callback: (component: FakeComponent) => void): this {
      this.component = new FakeComponent();
      callback(this.component);
      return this;
    }
    addText = this.add;
    addToggle = this.add;
    addDropdown = this.add;
  }
  class PluginSettingTab {
    containerEl = new FakeElement();
    constructor(
      readonly app: unknown,
      readonly plugin: unknown,
    ) {}
    hide(): void {}
  }
  class Notice {
    static messages: string[] = [];
    constructor(message: string) {
      Notice.messages.push(message);
    }
  }
  class Plugin {
    constructor(readonly app: unknown) {}
    loadData = vi.fn((): Promise<unknown> => Promise.resolve(null));
    saveData = vi.fn<(data: unknown) => Promise<void>>(() => Promise.resolve());
    tabs: unknown[] = [];
    addSettingTab(tab: unknown): void {
      this.tabs.push(tab);
    }
    addCommand(): void {}
    addRibbonIcon(): void {}
  }
  // main.ts also loads the overwrite confirmation and the vault adapter, which extend or test against these (not drawn here).
  class Modal {}
  class TFile {}
  class TFolder {}
  return { Setting, PluginSettingTab, Notice, Plugin, Modal, TFile, TFolder };
});

const { Setting } = (await import("obsidian")) as unknown as { Setting: { all: FakeSetting[] } };
const { Notice } = (await import("obsidian")) as unknown as { Notice: { messages: string[] } };
const { PlanToPaperSettingTab } = await import("./settings");
const { default: PlanToPaperPlugin } = await import("../main");

interface FakeElement {
  hidden: boolean;
  textContent: string;
  className: string;
  children: FakeElement[];
}
interface FakeSetting {
  name: string;
  desc: string;
  heading: boolean;
  infoEl: FakeElement;
  component?: { value: string | boolean; options: string[]; placeholder: string; handler: (value: unknown) => void };
}

function open(initial: PlanToPaperSettings = DEFAULT_SETTINGS, repaired: string[] = []) {
  const host = { settings: initial, repaired, saveSettings: vi.fn(() => Promise.resolve()) };
  Setting.all.length = 0;
  const tab = new PlanToPaperSettingTab({} as never, host as never);
  tab.display();
  const settings = [...Setting.all];
  const byName = (name: string): FakeSetting => {
    const found = settings.find((s) => s.name === name);
    if (!found) throw new Error(`no setting "${name}"`);
    return found;
  };
  const hint = (name: string): FakeElement => byName(name).infoEl.children[0] as FakeElement;
  const error = (name: string): FakeElement => byName(name).infoEl.children[1] as FakeElement;
  /** What a user does: the control shows the new value, then tells the tab. */
  const change = (name: string, value: string | boolean): void => {
    const component = byName(name).component;
    if (!component) throw new Error(`"${name}" has no control`);
    component.value = value;
    component.handler(value);
  };
  return { host, tab, settings, byName, hint, error, change };
}

describe("the settings tab", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout, clearTimeout });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("draws a heading for each section and a control for each setting, with the values that are stored", () => {
    const { settings, byName } = open();
    expect(settings.filter((s) => s.heading).map((s) => s.name)).toEqual(["Output", "Calendar", "Daily notes", "Prefill", "Page"]);
    expect(settings.filter((s) => !s.heading && s.component)).toHaveLength(SETTINGS_SECTIONS.flatMap((s) => s.fields).length);
    expect(byName("Output folder").component?.value).toBe("Planners");
    expect(byName("Week starts on").component?.value).toBe("1");
    expect(byName("Show week numbers").component?.value).toBe(true);
    expect(byName("Page size").component?.value).toBe("a5");
    expect(byName("Schedule end hour").component?.value).toBe("21");
    expect(byName("Date properties").component?.placeholder).toBe("date, due, birthday");
  });

  it("gives Obsidian 1.13 and later one group per section, whose rows are drawn like the ones of display()", () => {
    const host = { settings: DEFAULT_SETTINGS, repaired: [], saveSettings: vi.fn(() => Promise.resolve()) };
    const tab = new PlanToPaperSettingTab({} as never, host as never);
    const items = tab.getSettingDefinitions() as unknown as {
      type: string;
      heading: string;
      items: { name: string; render: (setting: unknown) => void }[];
    }[];
    expect(items.map((item) => item.heading)).toEqual(["Output", "Calendar", "Daily notes", "Prefill", "Page"]);
    const rows = items.flatMap((item) => item.items);
    expect(rows).toHaveLength(SETTINGS_SECTIONS.flatMap((s) => s.fields).length);
    Setting.all.length = 0;
    const SettingClass = Setting as unknown as new (parent: unknown) => FakeSetting;
    const row = rows.find((r) => r.name === "Output folder");
    const setting = new SettingClass({});
    row?.render(setting);
    expect(setting.name).toBe("Output folder");
    expect(setting.component?.value).toBe("Planners");
  });

  it("says so when stored values were repaired", () => {
    // By the name that the tab shows, in the order of the tab, never by the path in the code.
    const { settings } = open(DEFAULT_SETTINGS, ["page.profile", "output.folder", "page.schedule.startHour"]);
    expect(settings[0]?.desc).toBe(
      "Some saved values were missing or not valid, so these settings use their defaults: Output folder, Page size, Schedule start hour.",
    );
    expect(settings[0]?.desc).not.toMatch(/w.w/);
    expect(open().settings[0]?.heading).toBe(true);
  });

  it("says something different when only the version number of the saved settings was not known", () => {
    const { settings } = open(DEFAULT_SETTINGS, ["schemaVersion"]);
    expect(settings[0]?.desc).toBe("The saved settings have a version number that this plugin does not know. The values it understands were kept.");
  });

  it("keeps a valid change at once and saves it once, a moment after the last change", async () => {
    const { host, change, error } = open();
    change("Output folder", "P");
    change("Output folder", "Pr");
    change("Output folder", "Print/Planners");
    expect(host.settings.output.folder).toBe("Print/Planners");
    expect(error("Output folder").hidden).toBe(true);
    expect(host.saveSettings).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(host.saveSettings).toHaveBeenCalledTimes(1);
  });

  it("does not save a value that is not valid: it shows the message under the control and keeps the stored value", async () => {
    const { host, change, error } = open();
    change("Output folder", "a:b");
    expect(host.settings.output.folder).toBe("Planners");
    expect(error("Output folder").hidden).toBe(false);
    expect(error("Output folder").textContent).toBe("The character : cannot be used in a folder name. The previous value is still used.");
    await vi.advanceTimersByTimeAsync(1000);
    expect(host.saveSettings).not.toHaveBeenCalled();
    // A valid value afterwards clears the message and is saved.
    change("Output folder", "Docs");
    expect(error("Output folder").hidden).toBe(true);
    expect(host.settings.output.folder).toBe("Docs");
  });

  it("shows the live example under the date format, and an inline example when the format is not valid", () => {
    const { host, change, hint, error } = open();
    expect(hint("Daily note date format").textContent).toBe("Example: 7 December 2026 is the note 2026-12-07.md.");
    change("Daily note date format", "YYYY-MM-DD HH:mm");
    expect(error("Daily note date format").textContent).toContain('The token "HH" is not supported.');
    expect(hint("Daily note date format").textContent).toBe("For example, YYYY-MM-DD makes 7 December 2026 the note 2026-12-07.md.");
    expect(host.settings.dailyNotes.dateFormat).toBe("YYYY-MM-DD");
    change("Daily note date format", "YYYY/MM/YYYY-MM-DD");
    expect(host.settings.dailyNotes.dateFormat).toBe("YYYY/MM/YYYY-MM-DD");
    expect(hint("Daily note date format").textContent).toBe("Example: 7 December 2026 is the note 2026/12/2026-12-07.md.");
  });

  it("keeps the example in step with the daily notes folder", () => {
    const { change, hint } = open();
    change("Daily notes folder", "Journal");
    expect(hint("Daily note date format").textContent).toBe("Example: 7 December 2026 is the note Journal/2026-12-07.md.");
  });

  it("sends a refused choice of a dropdown back to the stored value, with the message", () => {
    const { host, change, byName, error } = open();
    change("Schedule start hour", "21");
    expect(error("Schedule start hour").textContent).toBe("The start hour must be before the end hour. The previous value is still used.");
    expect(byName("Schedule start hour").component?.value).toBe("7");
    expect(host.settings.page.schedule).toEqual({ startHour: 7, endHour: 21 });
    change("Schedule end hour", "24");
    change("Schedule start hour", "22");
    expect(host.settings.page.schedule).toEqual({ startHour: 22, endHour: 24 });
    expect(error("Schedule start hour").hidden).toBe(true);
  });

  it("applies a toggle and a dropdown at once", () => {
    const { host, change } = open();
    change("Left-handed layout", true);
    change("Orientation", "landscape");
    change("Week starts on", "0");
    expect(host.settings.page.leftHanded).toBe(true);
    expect(host.settings.page.orientation).toBe("landscape");
    expect(host.settings.calendar.weekStart).toBe(0);
  });

  it("saves a pending change when the tab is closed", () => {
    const { host, tab, change } = open();
    change("Show week numbers", false);
    expect(host.saveSettings).not.toHaveBeenCalled();
    tab.hide();
    expect(host.saveSettings).toHaveBeenCalledTimes(1);
    tab.hide();
    expect(host.saveSettings).toHaveBeenCalledTimes(1);
  });

  describe("the plugin around it", () => {
    async function load() {
      const plugin = new PlanToPaperPlugin({} as never, {} as never);
      await plugin.onload();
      Setting.all.length = 0;
      (plugin as unknown as { tabs: { display(): void }[] }).tabs[0]?.display();
      return plugin as unknown as {
        settings: PlanToPaperSettings;
        repaired: readonly string[];
        saveData: ReturnType<typeof vi.fn>;
        saveSettings(): Promise<void>;
        onunload(): void;
      };
    }
    const fieldNamed = (name: string): FakeSetting => {
      const found = Setting.all.find((s) => s.name === name);
      if (!found) throw new Error(`no setting "${name}"`);
      return found;
    };

    beforeEach(() => {
      Notice.messages.length = 0;
    });

    it("shows a notice, and does not throw, when data.json cannot be written; the repaired list is kept", async () => {
      const plugin = await load();
      plugin.repaired = ["output.folder"];
      plugin.saveData.mockRejectedValueOnce(new Error("disk full"));
      await expect(plugin.saveSettings()).resolves.toBeUndefined();
      expect(Notice.messages).toEqual(["Could not save the settings: disk full"]);
      expect(plugin.repaired).toEqual(["output.folder"]);
    });

    it("clears the repaired list after a write that worked, and shows nothing", async () => {
      const plugin = await load();
      plugin.repaired = ["output.folder"];
      await plugin.saveSettings();
      expect(Notice.messages).toEqual([]);
      expect(plugin.repaired).toEqual([]);
    });

    it("saves a change that is still waiting when the plugin unloads", async () => {
      const plugin = await load();
      const component = fieldNamed("Output folder").component;
      if (!component) throw new Error("no control");
      component.value = "Docs";
      component.handler("Docs");
      expect(plugin.saveData).not.toHaveBeenCalled();
      plugin.onunload();
      expect(plugin.saveData).toHaveBeenCalledTimes(1);
      expect((plugin.saveData.mock.calls[0]?.[0] as PlanToPaperSettings).output.folder).toBe("Docs");
      // Nothing is waiting any more, so the timer does not save a second time.
      await vi.advanceTimersByTimeAsync(1000);
      expect(plugin.saveData).toHaveBeenCalledTimes(1);
    });

    it("does nothing on unload when no change is waiting", async () => {
      const plugin = await load();
      plugin.onunload();
      expect(plugin.saveData).not.toHaveBeenCalled();
    });
  });
});
