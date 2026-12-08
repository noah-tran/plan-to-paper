// The plugin class: the commands and the ribbon icon, what the dialog is opened with (the last used choices), what Generate
// saves, what the quick commands use (the last used choices with the range replaced, nothing saved), the guard against a second
// run, and the notices. The dialog, the overwrite question, the drawing and the vault are stand-ins: each has its own test, and the
// bundle smoke test runs the real parts together on the built main.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConflictChoice } from "./vault/output";
import type { ISODate, PlannerRequest } from "./core/model/types";
import type { Report } from "./generate";
import type { FormState } from "./ui/create-form";
import type { CreateModalInit } from "./ui/create-modal";
import type { PlanToPaperSettings } from "./settings";
import type { TestVault } from "./vault/test-support";

const world = vi.hoisted(() => ({
  vault: undefined as unknown,
  reports: [] as { message: string; openPath?: string; details?: readonly string[]; open: (path: string) => void; showDetails: (lines: readonly string[]) => void }[],
  dialogs: [] as { init: unknown; onGenerate: (state: unknown, today: unknown) => unknown }[],
  answers: [] as string[],
  asked: [] as unknown[],
  rendered: [] as unknown[],
  /** The options that the drawing got with each request. */
  renderOptions: [] as unknown[],
  /** What the reader finds: the vault behind fromObsidianApp, and the Obsidian objects it was made from. */
  readerVault: undefined as unknown,
  readerApps: [] as unknown[],
  /** What the drawing reports as characters that the font has none for. */
  fallbacks: undefined as undefined | { count: number; codePoints: number[] },
  /** The Details window: the lines it was opened with. */
  details: [] as (readonly string[])[],
  renderGate: undefined as undefined | Promise<void>,
  opened: [] as string[],
  files: new Set<string>(),
  /** The Markdown files that the vault lists to the dialog (their paths), and how many times it was asked. */
  markdown: [] as string[],
  listed: 0,
}));

vi.mock("obsidian", () => {
  class Notice {
    constructor(readonly message: string) {}
  }
  class Plugin {
    static commands: { id: string; name: string; callback: () => unknown }[] = [];
    static ribbon: { icon: string; title: string; callback: () => unknown }[] = [];
    loadData = vi.fn((): Promise<unknown> => Promise.resolve(null));
    saveData = vi.fn<(data: unknown) => Promise<void>>(() => Promise.resolve());
    app = {
      vault: {
        getName: () => "Test Vault",
        getMarkdownFiles: () => {
          world.listed++;
          return world.markdown.map((path) => ({ path }));
        },
        getAbstractFileByPath: (path: string) => (world.files.has(path) ? new TFile(path) : null),
      },
      workspace: { getLeaf: () => ({ openFile: (file: TFile) => Promise.resolve(void world.opened.push(file.path)) }) },
    };
    addSettingTab(): void {}
    addCommand(command: { id: string; name: string; callback: () => unknown }): void {
      Plugin.commands.push(command);
    }
    addRibbonIcon(icon: string, title: string, callback: () => unknown): void {
      Plugin.ribbon.push({ icon, title, callback });
    }
  }
  class TFile {
    constructor(readonly path: string) {}
  }
  class TFolder {}
  return { Notice, Plugin, TFile, TFolder, PluginSettingTab: class {}, Setting: class {}, Modal: class {} };
});
vi.mock("./ui/details-modal", () => ({
  DetailsModal: class {
    constructor(
      _app: unknown,
      readonly lines: readonly string[],
    ) {}
    open(): void {
      world.details.push(this.lines);
    }
  },
}));
// A run that stalls here must not try to open a real window (the Modal of this file's "obsidian" stand-in cannot open): the window is a stand-in.
vi.mock("./ui/progress-modal", () => ({ openProgressWindow: () => ({ render(): void {}, close(): void {} }) }));
vi.mock("./vault/obsidian-reader-vault", () => ({
  fromObsidianApp: (app: unknown) => {
    world.readerApps.push(app);
    return world.readerVault;
  },
}));
vi.mock("./ui/settings", () => ({ PlanToPaperSettingTab: class { flushPending(): void {} } }));
vi.mock("./ui/create-modal", () => ({
  CreateModal: class {
    constructor(
      _app: unknown,
      readonly init: unknown,
      readonly onGenerate: (state: unknown, today: unknown) => unknown,
    ) {}
    open(): void {
      world.dialogs.push({ init: this.init, onGenerate: this.onGenerate });
    }
  },
}));
vi.mock("./ui/overwrite-modal", () => ({
  askOverwrite: (_app: unknown, info: unknown): Promise<ConflictChoice> => {
    world.asked.push(info);
    return Promise.resolve((world.answers.shift() ?? "cancel") as ConflictChoice);
  },
}));
vi.mock("./ui/notice", () => ({
  showReport: (report: Report, open: (path: string) => void, showDetails: (lines: readonly string[]) => void) => void world.reports.push({ ...report, open, showDetails }),
}));
vi.mock("./vault/obsidian-vault", () => ({ fromObsidianVault: () => world.vault }));
vi.mock("./fonts", () => ({ FONT_FILES: { regular: new Uint8Array(), bold: new Uint8Array() } }));
vi.mock("./render/planner-pdf", () => ({
  renderPlannerPdf: async (request: PlannerRequest, _fonts: unknown, options: unknown) => {
    world.rendered.push(request);
    world.renderOptions.push(options);
    await world.renderGate;
    return { bytes: new TextEncoder().encode("%PDF fake"), pages: 12, fallbacks: world.fallbacks ?? { count: 0, codePoints: [] } };
  },
}));

const { Plugin } = (await import("obsidian")) as unknown as { Plugin: { commands: { id: string; name: string; callback: () => unknown }[]; ribbon: { icon: string; title: string; callback: () => unknown }[] } };
const { default: PlanToPaperPlugin } = await import("./main");
const { memoryVault } = await import("./vault/test-support");
const { fakeReaderVault } = await import("./vault/reader-test-support");
const { DEFAULT_SETTINGS } = await import("./settings");

type Loaded = InstanceType<typeof PlanToPaperPlugin> & { saveData: ReturnType<typeof vi.fn<(data: unknown) => Promise<void>>>; loadData: ReturnType<typeof vi.fn> };

/** The clock of the tests: Monday 7 December 2026, ten in the morning, on the clock of the computer. */
const NOW = new Date(2026, 11, 7, 10, 0, 0);

async function load(stored: unknown = null): Promise<Loaded> {
  Plugin.commands.length = 0;
  Plugin.ribbon.length = 0;
  const plugin = new PlanToPaperPlugin({} as never, {} as never) as Loaded;
  plugin.loadData.mockResolvedValue(stored);
  await plugin.onload();
  return plugin;
}
const command = (id: string) => {
  const found = Plugin.commands.find((c) => c.id === id);
  if (!found) throw new Error(`no command ${id}`);
  return found;
};
const vault = (): TestVault => world.vault as TestVault;
const lastReport = (): Report & { open: (path: string) => void; showDetails: (lines: readonly string[]) => void } => {
  const report = world.reports[world.reports.length - 1];
  if (!report) throw new Error("no notice was shown");
  return report;
};
const dialog = () => {
  const found = world.dialogs[world.dialogs.length - 1];
  if (!found) throw new Error("no dialog was opened");
  const init = found.init as CreateModalInit;
  // What the dialog does: it hands over its choices and the date it was opened with.
  return { init, onGenerate: (state: FormState, today: ISODate = init.today) => found.onGenerate(state, today) as Promise<void> };
};

const LAST = {
  rangePreset: "nextYear",
  customStart: "",
  customEnd: "",
  templateSet: "standard",
  profile: "a4",
  orientation: "landscape",
  leftHanded: true,
  extraPages: { kind: "grid", after: "week", count: 1 },
  mode: "blank",
} as const;
const storedWithLast = (extra: Partial<PlanToPaperSettings> = {}) => ({ ...structuredClone(DEFAULT_SETTINGS), lastUsed: LAST, ...extra });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  world.vault = memoryVault();
  world.reports.length = 0;
  world.dialogs.length = 0;
  world.answers.length = 0;
  world.asked.length = 0;
  world.rendered.length = 0;
  world.renderOptions.length = 0;
  world.readerVault = undefined;
  world.readerApps.length = 0;
  world.fallbacks = undefined;
  world.details.length = 0;
  world.renderGate = undefined;
  world.opened.length = 0;
  world.files.clear();
  world.markdown = [];
  world.listed = 0;
});
afterEach(() => vi.useRealTimers());

describe("the commands", () => {
  it("are Create planner, and the quick ones for this week and next week, with names from the string table; there is no debug command", async () => {
    await load();
    expect(Plugin.commands.map((c) => [c.id, c.name])).toEqual([
      ["create-planner", "Create planner…"],
      ["create-planner-this-week", "Create planner for this week"],
      ["create-planner-next-week", "Create planner for next week"],
    ]);
  });

  it("has a ribbon icon that opens the dialog", async () => {
    await load();
    expect(Plugin.ribbon).toHaveLength(1);
    expect(Plugin.ribbon[0]).toMatchObject({ icon: "calendar", title: "Create planner…" });
    Plugin.ribbon[0]?.callback();
    expect(world.dialogs).toHaveLength(1);
  });
});

describe("Create planner…", () => {
  it("opens the dialog with the defaults on first use, today's date and the week start of the settings", async () => {
    await load();
    command("create-planner").callback();
    expect(dialog().init).toEqual({
      usingDefaults: true,
      today: "2026-12-07",
      weekStart: 1,
      state: {
        rangePreset: "thisWeek",
        customStart: "",
        customEnd: "",
        templateSet: "standard",
        profile: "a5",
        orientation: "portrait",
        leftHanded: false,
        extraPages: { kind: "lined", after: "day", count: 0 },
        mode: "blank",
        dailyNotes: { folder: "", dateFormat: "YYYY-MM-DD" },
      },
      paths: [],
      linkEnabled: true,
    });
  });

  it("lists the Markdown paths of the vault once, when it opens, for the dialog, and reads nothing", async () => {
    world.markdown = ["Daily/2026-12-07.md", "Notes/idea.md"];
    const plugin = await load();
    expect(world.listed).toBe(0);
    command("create-planner").callback();
    expect(world.listed).toBe(1);
    expect(dialog().init.paths).toEqual(["Daily/2026-12-07.md", "Notes/idea.md"]);
    await dialog().onGenerate(dialog().init.state);
    expect(world.listed).toBe(1);
    expect(world.readerApps).toHaveLength(0);
    expect(plugin.saveData).toHaveBeenCalledTimes(1);
  });

  it("tells the dialog whether the daily-note link is on", async () => {
    await load({ ...structuredClone(DEFAULT_SETTINGS), prefill: { ...DEFAULT_SETTINGS.prefill, dailyNoteLink: false } });
    command("create-planner").callback();
    expect(dialog().init.linkEnabled).toBe(false);
  });

  it("opens the dialog with the daily-note folder and format of the settings in its choices", async () => {
    await load({ ...structuredClone(DEFAULT_SETTINGS), dailyNotes: { folder: "Journal", dateFormat: "YYYY/MM/DD" } });
    command("create-planner").callback();
    expect(dialog().init.state.dailyNotes).toEqual({ folder: "Journal", dateFormat: "YYYY/MM/DD" });
  });

  it("saves nothing when the dialog is only opened (Cancel and the other ways of closing never reach the plugin)", async () => {
    const plugin = await load();
    command("create-planner").callback();
    expect(plugin.saveData).not.toHaveBeenCalled();
    expect(plugin.settings.dailyNotes).toEqual(DEFAULT_SETTINGS.dailyNotes);
  });

  it("opens the dialog with the last used choices when there are some", async () => {
    await load(storedWithLast({ calendar: { weekStart: 0, weekNumbers: true } }));
    command("create-planner").callback();
    expect(dialog().init).toMatchObject({ usingDefaults: false, weekStart: 0, state: LAST });
  });

  it("opens the dialog even when the stored file is from before the last used choices existed", async () => {
    await load({ schemaVersion: 1, page: { profile: "letter" } });
    command("create-planner").callback();
    expect(dialog().init).toMatchObject({ usingDefaults: true, state: { profile: "letter" } });
  });

  it("makes the planner for the dialog's choices, saves them as the last used ones, and offers to open the file", async () => {
    const plugin = await load();
    command("create-planner").callback();
    const chosen: FormState = { ...dialog().init.state, rangePreset: "thisMonth", profile: "eink-10in-3x4", extraPages: { kind: "dotted", after: "day", count: 2 } };
    await dialog().onGenerate(chosen);
    expect(plugin.saveData).toHaveBeenCalledTimes(1);
    // The last used choices are the choices of the dialog without the daily-note folder and format (those are the settings).
    const { dailyNotes: typed, ...lastUsed } = chosen;
    expect(typed).toEqual({ folder: "", dateFormat: "YYYY-MM-DD" });
    expect((plugin.saveData.mock.calls[0]?.[0] as PlanToPaperSettings).lastUsed).toEqual(lastUsed);
    expect(plugin.settings.lastUsed).toEqual(lastUsed);
    expect(world.rendered).toHaveLength(1);
    expect(world.rendered[0]).toMatchObject({ range: { start: "2026-12-01", end: "2026-12-31" }, profile: "eink-10in-3x4", mode: "blank", extraPages: { kind: "dotted", after: "day", count: 2 }, weekStart: 1 });
    const file = "Planners/planner-2026-12-01_2026-12-31-eink-10in-3x4.pdf";
    expect(new TextDecoder().decode(vault().read(file) ?? new Uint8Array())).toBe("%PDF fake");
    expect(lastReport()).toMatchObject({ message: "Planner created: 12 pages. Created the folder Planners.", openPath: file });
  });

  it("uses the date the dialog was opened with, not the clock at the moment of Generate (the dialog may stay open past midnight)", async () => {
    await load();
    command("create-planner").callback();
    expect(dialog().init.today).toBe("2026-12-07");
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0));
    await dialog().onGenerate(dialog().init.state);
    expect(world.rendered[0]).toMatchObject({ range: { start: "2026-12-07", end: "2026-12-13" } });
    // The date the dialog hands over is the one that counts.
    await dialog().onGenerate({ ...dialog().init.state, rangePreset: "nextWeek", profile: "a4" }, "2026-11-30");
    expect(world.rendered[1]).toMatchObject({ range: { start: "2026-12-07", end: "2026-12-13" } });
  });

  it("saves the choices of an old file next to its settings, without losing them", async () => {
    const plugin = await load({ ...structuredClone(DEFAULT_SETTINGS), output: { folder: "Docs", fileNamePattern: "p-{start}" } });
    command("create-planner").callback();
    await dialog().onGenerate(dialog().init.state);
    const saved = plugin.saveData.mock.calls[0]?.[0] as PlanToPaperSettings;
    expect(saved.output).toEqual({ folder: "Docs", fileNamePattern: "p-{start}" });
    expect(saved.lastUsed?.rangePreset).toBe("thisWeek");
    expect(lastReport().openPath).toBe("Docs/p-2026-12-07.pdf");
  });

  it("asks before it replaces, and Cancel writes nothing and says so", async () => {
    await load();
    command("create-planner").callback();
    await dialog().onGenerate(dialog().init.state);
    const written = vault().snapshot();
    world.answers.push("cancel");
    await dialog().onGenerate(dialog().init.state);
    expect(world.asked).toEqual([{ path: "Planners/planner-2026-12-07_2026-12-13-a5.pdf", mtime: expect.any(Number) as number, keepBothPath: "Planners/planner-2026-12-07_2026-12-13-a5 (2).pdf" }]);
    expect(world.rendered).toHaveLength(1);
    expect(vault().snapshot()).toEqual(written);
    expect(lastReport()).toEqual(expect.objectContaining({ message: "Planner not created (cancelled)." }));
    expect(lastReport().openPath).toBeUndefined();
  });

  it("Keep both on the second run writes the next name", async () => {
    await load();
    command("create-planner").callback();
    await dialog().onGenerate(dialog().init.state);
    world.answers.push("keepBoth");
    await dialog().onGenerate(dialog().init.state);
    expect(lastReport().openPath).toBe("Planners/planner-2026-12-07_2026-12-13-a5 (2).pdf");
  });

  it("refuses a second Generate while a run is going: a notice, nothing saved or drawn twice", async () => {
    const plugin = await load();
    command("create-planner").callback();
    let release: () => void = () => undefined;
    world.renderGate = new Promise<void>((resolve) => (release = resolve));
    const first = dialog().onGenerate(dialog().init.state);
    await vi.waitFor(() => expect(world.rendered).toHaveLength(1));
    await dialog().onGenerate({ ...dialog().init.state, profile: "a4" });
    expect(lastReport().message).toBe("A planner is already being created.");
    expect(world.rendered).toHaveLength(1);
    expect(plugin.saveData).toHaveBeenCalledTimes(1);
    expect(plugin.settings.lastUsed?.profile).toBe("a5");
    // A quick command is refused the same way.
    await command("create-planner-this-week").callback();
    expect(lastReport().message).toBe("A planner is already being created.");
    release();
    await first;
    expect(lastReport().message).toContain("Planner created: 12 pages");
    expect(world.rendered).toHaveLength(1);
  });

  it("does not make or save anything for choices that cannot be generated (a range that is not valid)", async () => {
    const plugin = await load();
    command("create-planner").callback();
    await dialog().onGenerate({ ...dialog().init.state, rangePreset: "custom", customStart: "2027-01-10", customEnd: "2027-01-01" });
    expect(lastReport().message).toBe("Could not create the planner: The end date is before the start date.");
    expect(plugin.saveData).not.toHaveBeenCalled();
    expect(world.rendered).toHaveLength(0);
    expect(vault().snapshot().size).toBe(0);
  });

  it("reports a failure of the drawing, and can be run again afterwards", async () => {
    await load();
    command("create-planner").callback();
    world.renderGate = Promise.reject(new Error("font missing"));
    world.renderGate.catch(() => undefined);
    await dialog().onGenerate(dialog().init.state);
    expect(lastReport().message).toBe("Could not create the planner: font missing");
    world.renderGate = undefined;
    await dialog().onGenerate(dialog().init.state);
    expect(lastReport().message).toContain("Planner created: 12 pages");
  });

  it("opens the file when Open is pressed, and nothing for a file that is gone", async () => {
    await load();
    command("create-planner").callback();
    await dialog().onGenerate(dialog().init.state);
    const report = lastReport();
    world.files.add(report.openPath ?? "");
    report.open(report.openPath ?? "");
    expect(world.opened).toEqual([report.openPath]);
    report.open("Planners/gone.pdf");
    expect(world.opened).toHaveLength(1);
  });
});

describe("the quick commands", () => {
  it("make this week's planner with the defaults when nothing was saved, and say so; nothing is saved", async () => {
    const plugin = await load();
    await command("create-planner-this-week").callback();
    expect(world.dialogs).toHaveLength(0);
    expect(world.rendered[0]).toMatchObject({ range: { start: "2026-12-07", end: "2026-12-13" }, profile: "a5", orientation: "portrait", extraPages: { count: 0 } });
    expect(lastReport().message).toBe("Planner created: 12 pages. Created the folder Planners. No choices were saved yet, so the default settings were used.");
    expect(plugin.saveData).not.toHaveBeenCalled();
    expect(plugin.settings.lastUsed).toBeUndefined();
  });

  it("make next week's planner", async () => {
    await load();
    await command("create-planner-next-week").callback();
    expect(world.rendered[0]).toMatchObject({ range: { start: "2026-12-14", end: "2026-12-20" } });
    expect(lastReport().openPath).toBe("Planners/planner-2026-12-14_2026-12-20-a5.pdf");
  });

  it("use the last used choices with the range replaced, do not mention defaults, and do not save", async () => {
    const plugin = await load(storedWithLast());
    await command("create-planner-this-week").callback();
    expect(world.rendered[0]).toMatchObject({
      range: { start: "2026-12-07", end: "2026-12-13" },
      profile: "a4",
      orientation: "landscape",
      leftHanded: true,
      extraPages: { kind: "grid", after: "week", count: 1 },
    });
    expect(lastReport().message).toBe("Planner created: 12 pages. Created the folder Planners.");
    expect(plugin.saveData).not.toHaveBeenCalled();
    expect(plugin.settings.lastUsed).toEqual(LAST);
    expect(lastReport().openPath).toBe("Planners/planner-2026-12-07_2026-12-13-a4.pdf");
  });

  it("respect a Sunday week start: this week and next week begin on a Sunday", async () => {
    await load({ ...structuredClone(DEFAULT_SETTINGS), calendar: { weekStart: 0, weekNumbers: true } });
    await command("create-planner-this-week").callback();
    expect(world.rendered[0]).toMatchObject({ range: { start: "2026-12-06", end: "2026-12-12" }, weekStart: 0 });
    await command("create-planner-next-week").callback();
    expect(world.rendered[1]).toMatchObject({ range: { start: "2026-12-13", end: "2026-12-19" }, weekStart: 0 });
  });

  it("on a Sunday, this week is the one that began on Sunday (or on the Monday before)", async () => {
    vi.setSystemTime(new Date(2026, 11, 6, 23, 30, 0));
    await load({ ...structuredClone(DEFAULT_SETTINGS), calendar: { weekStart: 0, weekNumbers: true } });
    await command("create-planner-this-week").callback();
    expect(world.rendered[0]).toMatchObject({ range: { start: "2026-12-06", end: "2026-12-12" } });
    await load();
    await command("create-planner-this-week").callback();
    expect(world.rendered[1]).toMatchObject({ range: { start: "2026-11-30", end: "2026-12-06" } });
  });

  it("ask before replacing, as the dialog does", async () => {
    await load();
    await command("create-planner-this-week").callback();
    world.answers.push("cancel");
    await command("create-planner-this-week").callback();
    expect(world.asked).toHaveLength(1);
    expect(lastReport().message).toBe("Planner not created (cancelled).");
    expect(world.rendered).toHaveLength(1);
  });

  it("reads the page size and the output folder from the settings when nothing was saved", async () => {
    await load({ ...structuredClone(DEFAULT_SETTINGS), output: { folder: "Print", fileNamePattern: "wk-{start}" }, page: { ...DEFAULT_SETTINGS.page, profile: "letter" } });
    await command("create-planner-this-week").callback();
    expect(world.rendered[0]).toMatchObject({ profile: "letter" });
    expect(lastReport().openPath).toBe("Print/wk-2026-12-07.pdf");
  });
});

describe("the prefilled mode", () => {
  /** A week of notes in a vault of the reader tests: a daily note with a task and an excerpt, and a note with a birthday. */
  const notes = (): unknown =>
    fakeReaderVault(
      {
        "Daily/2026-12-07.md": { content: "- [ ] Write the report\n- [x] Done thing\n\n## Notes\nA quiet Monday.\n" },
        "People/Sam.md": { content: "Sam\n", frontmatter: { birthday: "1990-12-09" } },
        "Unreadable.md": { content: "- [ ] Lost 📅 2026-12-08\n" },
      },
      { unreadable: ["Unreadable.md"] },
    );
  const PREFILLED = { ...LAST, rangePreset: "thisWeek", mode: "prefilled" } as const;
  const settingsWith = (daily: Partial<PlanToPaperSettings["dailyNotes"]> = {}) => ({ ...structuredClone(DEFAULT_SETTINGS), dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD", ...daily }, lastUsed: PREFILLED });

  it("a quick command in prefilled mode reads the vault through the public API objects, draws with the content, and reports the counts", async () => {
    world.readerVault = notes();
    const plugin = await load(settingsWith());
    await command("create-planner-this-week").callback();
    expect(world.readerApps).toHaveLength(1);
    expect(world.readerApps[0]).toBe(plugin.app);
    expect(world.rendered[0]).toMatchObject({ mode: "prefilled", range: { start: "2026-12-07", end: "2026-12-13" } });
    const options = world.renderOptions[0] as { content: { items: { text: string; kind: string }[]; excerpts: Map<string, string> } };
    expect(options.content.items.map((item) => [item.kind, item.text])).toEqual([
      ["task", "Write the report"],
      ["task", "Done thing"],
      ["date", "Sam"],
    ]);
    expect([...options.content.excerpts]).toEqual([["2026-12-07", "A quiet Monday."]]);
    expect(lastReport().message).toBe("Planner created: 12 pages. Placed 2 tasks and 1 event. 1 note skipped. Created the folder Planners.");
    expect(lastReport().details).toEqual(["Unreadable.md: The note could not be read: EACCES: permission denied"]);
    expect(plugin.saveData).not.toHaveBeenCalled();
  });

  it("uses the daily-note folder of the settings, and the vault is not written except for the PDF", async () => {
    world.readerVault = notes();
    await load(settingsWith({ folder: "Journal" }));
    await command("create-planner-this-week").callback();
    // The note is not in "Journal": its tasks have no date, so nothing is placed from it, and the birthday is the only item.
    expect(lastReport().message).toContain("Placed 0 tasks and 1 event.");
    expect([...vault().snapshot().keys()].sort()).toEqual(["Planners", "Planners/planner-2026-12-07_2026-12-13-a4.pdf"]);
  });

  it("says that the planner is blank when the vault has nothing for the range", async () => {
    world.readerVault = fakeReaderVault({ "Plain.md": "No tasks here.\n" });
    await load(settingsWith());
    await command("create-planner-this-week").callback();
    expect(lastReport().message).toBe("Planner created: 12 pages. No dated items found in this range; the planner is blank. Created the folder Planners.");
    expect(lastReport().details).toBeUndefined();
  });

  it("gives the characters that the font has none for to the notice and to its Details", async () => {
    world.readerVault = notes();
    world.fallbacks = { count: 3, codePoints: [0x4e2d, 0x6587] };
    await load(settingsWith());
    await command("create-planner-this-week").callback();
    expect(lastReport().message).toContain("3 characters are not in the font.");
    expect(lastReport().details).toEqual(["Unreadable.md: The note could not be read: EACCES: permission denied", "Not in the font and drawn as a fallback character: U+4E2D, U+6587."]);
  });

  it("opens the Details window with the lines when Details is pressed", async () => {
    world.readerVault = notes();
    await load(settingsWith());
    await command("create-planner-this-week").callback();
    expect(world.details).toHaveLength(0);
    const report = lastReport();
    report.showDetails(report.details ?? []);
    expect(world.details).toEqual([["Unreadable.md: The note could not be read: EACCES: permission denied"]]);
  });

  it("the dialog in prefilled mode saves the mode with the other choices, and the quick command then uses it", async () => {
    world.readerVault = notes();
    const plugin = await load(settingsWith());
    command("create-planner").callback();
    expect(dialog().init.state.mode).toBe("prefilled");
    await dialog().onGenerate({ ...dialog().init.state, profile: "a4" });
    expect((plugin.saveData.mock.calls[0]?.[0] as PlanToPaperSettings).lastUsed).toMatchObject({ mode: "prefilled", profile: "a4" });
    expect(world.rendered[0]).toMatchObject({ mode: "prefilled" });
    await command("create-planner-next-week").callback();
    expect(world.rendered[1]).toMatchObject({ mode: "prefilled" });
    expect(world.readerApps).toHaveLength(2);
  });

  describe("Generate in the dialog and the daily notes", () => {
    const journal = (): unknown => fakeReaderVault({ "Journal/2026-12-07.md": { content: "- [ ] Journal task\n" } });

    it("in Prefilled mode saves the folder and the date format of the dialog as the settings, before the vault is read", async () => {
      world.readerVault = journal();
      const plugin = await load(settingsWith({ folder: "Daily" }));
      command("create-planner").callback();
      await dialog().onGenerate({ ...dialog().init.state, dailyNotes: { folder: " Journal/ ", dateFormat: "YYYY-MM-DD" } });
      // The reader looked in the new folder, so the setting was in place by then: the task of Journal is placed.
      expect(lastReport().message).toContain("Placed 1 task and 0 events.");
      expect(plugin.settings.dailyNotes).toEqual({ folder: "Journal", dateFormat: "YYYY-MM-DD" });
      expect(plugin.saveData).toHaveBeenCalledTimes(1);
      const saved = plugin.saveData.mock.calls[0]?.[0] as PlanToPaperSettings;
      expect(saved.dailyNotes).toEqual({ folder: "Journal", dateFormat: "YYYY-MM-DD" });
      expect(saved.lastUsed).not.toHaveProperty("dailyNotes");
      expect(saved.lastUsed).toMatchObject({ mode: "prefilled" });
    });

    it("links the day pages to the daily notes of the folder and format of the dialog", async () => {
      world.readerVault = journal();
      await load(settingsWith({ folder: "Daily" }));
      command("create-planner").callback();
      await dialog().onGenerate({ ...dialog().init.state, dailyNotes: { folder: "Journal", dateFormat: "DD.MM.YYYY" } });
      const request = world.rendered[0] as PlannerRequest;
      expect(request.dailyNoteLink.pathFor("2026-12-07")).toBe("Journal/07.12.2026.md");
    });

    it("in Blank mode leaves the settings alone, whatever the hidden rows hold, and links to the daily notes of the settings", async () => {
      const plugin = await load(settingsWith({ folder: "Daily" }));
      command("create-planner").callback();
      await dialog().onGenerate({ ...dialog().init.state, mode: "blank", dailyNotes: { folder: "Journal", dateFormat: "YYYY" } });
      expect(plugin.settings.dailyNotes).toEqual({ folder: "Daily", dateFormat: "YYYY-MM-DD" });
      expect((plugin.saveData.mock.calls[0]?.[0] as PlanToPaperSettings).dailyNotes).toEqual({ folder: "Daily", dateFormat: "YYYY-MM-DD" });
      expect((world.rendered[0] as PlannerRequest).dailyNoteLink.pathFor("2026-12-07")).toBe("Daily/2026-12-07.md");
    });

    it("refuses a folder or format that is not valid: a notice, nothing saved, nothing read or drawn", async () => {
      world.readerVault = journal();
      const plugin = await load(settingsWith({ folder: "Daily" }));
      command("create-planner").callback();
      await dialog().onGenerate({ ...dialog().init.state, dailyNotes: { folder: "../Outside", dateFormat: "YYYY-MM-DD" } });
      expect(lastReport().message).toMatch(/^Could not create the planner: /);
      await dialog().onGenerate({ ...dialog().init.state, dailyNotes: { folder: "Journal", dateFormat: "HH:mm" } });
      expect(lastReport().message).toMatch(/^Could not create the planner: /);
      expect(plugin.saveData).not.toHaveBeenCalled();
      expect(plugin.settings.dailyNotes).toEqual({ folder: "Daily", dateFormat: "YYYY-MM-DD" });
      expect(world.readerApps).toHaveLength(0);
      expect(world.rendered).toHaveLength(0);
    });

    it("keeps the new settings when the run itself is cancelled at the overwrite question (they were chosen, and Generate was pressed)", async () => {
      world.readerVault = journal();
      const plugin = await load(settingsWith({ folder: "Daily" }));
      command("create-planner").callback();
      await dialog().onGenerate({ ...dialog().init.state, dailyNotes: { folder: "Journal", dateFormat: "YYYY-MM-DD" } });
      world.answers.push("cancel");
      await dialog().onGenerate({ ...dialog().init.state, dailyNotes: { folder: "Journal2", dateFormat: "YYYY-MM-DD" } });
      expect(lastReport().message).toBe("Planner not created (cancelled).");
      expect(plugin.settings.dailyNotes.folder).toBe("Journal2");
    });

    it("a quick command in Prefilled mode uses the folder and format of the settings and saves nothing", async () => {
      world.readerVault = fakeReaderVault({ "Daily/2026-12-07.md": { content: "- [ ] Daily task\n" } });
      const plugin = await load(settingsWith({ folder: "Daily" }));
      await command("create-planner-this-week").callback();
      expect(lastReport().message).toContain("Placed 1 task and 0 events.");
      expect(plugin.saveData).not.toHaveBeenCalled();
      expect((world.rendered[0] as PlannerRequest).dailyNoteLink.pathFor("2026-12-07")).toBe("Daily/2026-12-07.md");
    });
  });

  it("a blank run never reaches for the reader or the objects of the Obsidian API that it is made from", async () => {
    await load({ ...settingsWith(), lastUsed: { ...PREFILLED, mode: "blank" } });
    await command("create-planner-this-week").callback();
    expect(world.readerApps).toHaveLength(0);
    // No content (a blank planner); the run's checkpoint is the only option.
    expect(world.renderOptions[0]).toEqual({ checkpoint: expect.any(Function) });
    expect(lastReport().message).toBe("Planner created: 12 pages. Created the folder Planners.");
  });

  it("a Cancel at the overwrite question reads nothing", async () => {
    world.readerVault = notes();
    await load(settingsWith());
    await command("create-planner-this-week").callback();
    world.readerApps.length = 0;
    world.answers.push("cancel");
    await command("create-planner-this-week").callback();
    expect(world.readerApps).toHaveLength(0);
    expect(lastReport().message).toBe("Planner not created (cancelled).");
  });

  it("a read that fails is a notice and writes nothing", async () => {
    world.readerVault = {
      markdownFiles: () => {
        throw new Error("the index is not ready");
      },
    };
    await load(settingsWith());
    await command("create-planner-this-week").callback();
    expect(lastReport().message).toBe("Could not create the planner: the index is not ready");
    expect(vault().snapshot().size).toBe(0);
    expect(world.rendered).toHaveLength(0);
  });
});
