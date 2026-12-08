// The PDF part in the plugin: loaded once however many runs and prefetches there are, started about 250 ms after the create
// dialog opens (not at once, not at all for a dialog that is not opened), remembered when it loads and forgotten when it fails; and what
// a run hands to the drawing: a checkpoint (the first one, "prepare" 0 of 1, comes before the drawing starts) and, in prefilled mode, the
// hooks of the reader. The drawing, the fonts, the dialogs and the vault are stand-ins, as in main.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Report } from "./generate";
import type { CreateModalInit } from "./ui/create-modal";
import type { ReadHooks } from "./generate";

const world = vi.hoisted(() => ({
  /** How many times the module of the drawing and the fonts were evaluated (the factories run once per load that succeeds). */
  drawingLoads: 0,
  fontLoads: 0,
  /** A failure of the next load of the fonts. */
  fontFailure: undefined as Error | undefined,
  reports: [] as Report[],
  dialogs: [] as { init: CreateModalInit; onGenerate: (state: unknown, today: unknown) => unknown }[],
  vault: undefined as unknown,
  renderOptions: [] as unknown[],
}));

vi.mock("obsidian", () => {
  class Notice {}
  class Plugin {
    loadData = vi.fn((): Promise<unknown> => Promise.resolve(null));
    saveData = vi.fn((): Promise<void> => Promise.resolve());
    app = { vault: { getName: () => "Test Vault", getMarkdownFiles: () => [], getAbstractFileByPath: () => null }, workspace: {} };
    addSettingTab(): void {}
    addCommand(): void {}
    addRibbonIcon(): void {}
  }
  class TFile {}
  return { Notice, Plugin, TFile, TFolder: class {}, PluginSettingTab: class {}, Setting: class {}, Modal: class {} };
});
vi.mock("./ui/details-modal", () => ({ DetailsModal: class {} }));
vi.mock("./ui/settings", () => ({ PlanToPaperSettingTab: class { flushPending(): void {} } }));
vi.mock("./ui/overwrite-modal", () => ({ askOverwrite: () => Promise.resolve("cancel") }));
// A run that stalls here must not try to open a real window (the Modal of this file's "obsidian" stand-in cannot open): the window is a stand-in.
vi.mock("./ui/progress-modal", () => ({ openProgressWindow: () => ({ render(): void {}, close(): void {} }) }));
vi.mock("./vault/obsidian-reader-vault", () => ({ fromObsidianApp: () => ({ markdownFiles: () => [] }) }));
vi.mock("./vault/obsidian-vault", () => ({ fromObsidianVault: () => world.vault }));
vi.mock("./ui/notice", () => ({ showReport: (report: Report) => void world.reports.push(report) }));
vi.mock("./ui/create-modal", () => ({
  CreateModal: class {
    constructor(
      _app: unknown,
      readonly init: CreateModalInit,
      readonly onGenerate: (state: unknown, today: unknown) => unknown,
    ) {}
    open(): void {
      world.dialogs.push({ init: this.init, onGenerate: this.onGenerate });
    }
  },
}));
/** The stand-ins of the PDF part. They are registered again for each fresh plugin (vi.doMock), so that each load of the part is counted. */
const fontsModule = () => {
  world.fontLoads++;
  if (world.fontFailure !== undefined) {
    const failure = world.fontFailure;
    world.fontFailure = undefined;
    throw failure;
  }
  return { FONT_FILES: { regular: new Uint8Array(), bold: new Uint8Array() } };
};
const drawingModule = () => {
  world.drawingLoads++;
  return {
    renderPlannerPdf: async (_request: unknown, _fonts: unknown, options: { checkpoint?: (step: unknown) => void | Promise<void> }) => {
      world.renderOptions.push(options);
      await options.checkpoint?.({ phase: "draw", done: 1, total: 1 });
      return { bytes: new TextEncoder().encode("%PDF fake"), pages: 1, fallbacks: { count: 0, codePoints: [] } };
    },
  };
};

const { memoryVault } = await import("./vault/test-support");

/** A fresh plugin over fresh modules: the factories of the stand-ins above run again for it, so the counters are per test. */
async function load() {
  vi.resetModules();
  vi.doMock("./fonts", fontsModule);
  vi.doMock("./render/planner-pdf", drawingModule);
  const { default: PlanToPaperPlugin } = await import("./main");
  const plugin = new PlanToPaperPlugin({} as never, {} as never);
  await plugin.onload();
  return plugin;
}
type Plugin = Awaited<ReturnType<typeof load>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 7, 10, 0, 0));
  world.vault = memoryVault();
  world.reports.length = 0;
  world.dialogs.length = 0;
  world.renderOptions.length = 0;
  world.drawingLoads = 0;
  world.fontLoads = 0;
  world.fontFailure = undefined;
});
afterEach(() => vi.useRealTimers());

type Dialog = { init: CreateModalInit; onGenerate: (state: unknown, today: unknown) => unknown };

/** Opens the create dialog (the plugin's own function behind the command and the ribbon), and returns the dialog that it opened. */
function openDialog(plugin: Plugin): Dialog {
  (plugin as unknown as { openCreateDialog(): void }).openCreateDialog();
  const dialog = world.dialogs.at(-1);
  if (dialog === undefined) throw new Error("no dialog was opened");
  return dialog;
}

const BLANK = {
  rangePreset: "custom",
  customStart: "2026-12-07",
  customEnd: "2026-12-07",
  templateSet: "standard",
  profile: "a5",
  orientation: "portrait",
  leftHanded: false,
  extraPages: { kind: "lined", after: "day", count: 0 },
  mode: "blank",
} as const;
const generate = (dialog: Dialog, over: Record<string, unknown> = {}): Promise<void> => dialog.onGenerate({ ...dialog.init.state, ...BLANK, ...over }, dialog.init.today) as Promise<void>;

describe("the prefetch of the PDF part", () => {
  it("loads nothing while the plugin loads or when the dialog opens: only 250 ms later", async () => {
    const plugin = await load();
    expect(world.drawingLoads).toBe(0);
    openDialog(plugin);
    expect(world.drawingLoads).toBe(0);
    await vi.advanceTimersByTimeAsync(249);
    expect(world.drawingLoads).toBe(0);
    expect(world.fontLoads).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(world.drawingLoads).toBe(1);
    expect(world.fontLoads).toBe(1);
  });

  it("loads once however many dialogs and runs there are: a second dialog and a run after the prefetch use the same load", async () => {
    const plugin = await load();
    openDialog(plugin);
    await vi.advanceTimersByTimeAsync(300);
    const dialog = openDialog(plugin);
    await vi.advanceTimersByTimeAsync(300);
    await generate(dialog);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
    expect(world.drawingLoads).toBe(1);
    expect(world.fontLoads).toBe(1);
  });

  it("a run before the prefetch fires loads the part itself, and the prefetch that fires afterwards does not load it again", async () => {
    const plugin = await load();
    const dialog = openDialog(plugin);
    await generate(dialog);
    expect(world.drawingLoads).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(world.drawingLoads).toBe(1);
  });

  it("a plugin that is turned off before the prefetch fires never loads the part", async () => {
    const plugin = await load();
    openDialog(plugin);
    plugin.onunload();
    await vi.advanceTimersByTimeAsync(1000);
    expect(world.drawingLoads).toBe(0);
  });

  it("a failed prefetch is silent: no notice, and the run that follows loads the part again", async () => {
    const plugin = await load();
    const dialog = openDialog(plugin);
    world.fontFailure = new Error("the fonts could not be loaded");
    await vi.advanceTimersByTimeAsync(300); // the prefetch fails
    expect(world.reports).toEqual([]);
    await generate(dialog);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
  });
});

describe("a run through the plugin", () => {
  it("hands the drawing a checkpoint (and no content for a blank run)", async () => {
    const plugin = await load();
    await generate(openDialog(plugin));
    const options = world.renderOptions.at(-1) as { checkpoint?: unknown; content?: unknown };
    expect(options.checkpoint).toBeTypeOf("function");
    expect(options).not.toHaveProperty("content"); // a blank run has no content
    expect(world.reports.at(-1)?.message).toContain("Planner created");
  });

  it("makes one yield for each run and closes it when the run ends, also when the run fails", async () => {
    const counts = { made: 0, closed: 0 };
    vi.doMock("./yield", async (importOriginal) => {
      const real = await importOriginal<typeof import("./yield")>();
      return {
        ...real,
        createYield: () => {
          const made = real.createYield();
          counts.made++;
          return {
            yieldNow: () => made.yieldNow(),
            close: () => {
              counts.closed++;
              made.close();
            },
          };
        },
      };
    });
    try {
      const plugin = await load();
      const dialog = openDialog(plugin);
      world.fontFailure = new Error("the fonts could not be loaded");
      await generate(dialog); // a run that fails
      expect(world.reports.at(-1)?.message).toMatch(/^Could not create the planner: /);
      await generate(dialog); // a run that succeeds
      expect(world.reports.at(-1)?.message).toContain("Planner created");
    } finally {
      vi.doUnmock("./yield");
    }
    expect(counts).toEqual({ made: 2, closed: 2 });
  });

  it("asks the checkpoint for 'prepare' 0 of 1 once the PDF part is loaded and before the drawing starts, so a cancel that came during the load stops there", async () => {
    const plugin = await load();
    // The plugin's own control never cancels in this part, so the drawing function is called directly with a checkpoint that stops.
    type Render = (request: unknown, content: unknown, checkpoint: (step: unknown) => void) => Promise<unknown>;
    const deps = (plugin as unknown as { deps(control: unknown): { render: Render } }).deps({});
    const seen: unknown[] = [];
    const stop = new Error("cancelled while the PDF part was loading");
    const checkpoint = (step: unknown): void => {
      seen.push(step);
      throw stop;
    };
    await expect(deps.render({}, undefined, checkpoint)).rejects.toBe(stop);
    expect(seen).toEqual([{ phase: "prepare", done: 0, total: 1 }]);
    expect(world.drawingLoads).toBe(1); // the part was loaded first
    expect(world.renderOptions).toHaveLength(0); // and the drawing never started
  });

  it("a failed load of the PDF part is a notice and is not remembered: the next run loads it again", async () => {
    const plugin = await load();
    const dialog = openDialog(plugin);
    world.fontFailure = new Error("the fonts could not be loaded");
    await generate(dialog);
    expect(world.reports.at(-1)?.message).toMatch(/^Could not create the planner: /); // vitest words the failure of a stand-in its own way
    expect(world.renderOptions).toHaveLength(0);
    expect(world.fontLoads).toBe(1);
    await generate(dialog);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
    expect(world.renderOptions).toHaveLength(1);
    expect(world.fontLoads).toBe(2); // loaded again, not remembered as a failure
  });

  it("gives the reader of a prefilled run the hooks of the control: progress, cancel check, yield and clock", async () => {
    // What the hooks do is the generator's business (generate.control.test.ts); here only that the plugin passes them on to the reader.
    const hooks: ReadHooks[] = [];
    vi.doMock("./vault/reader", async (importOriginal) => {
      const reader = await importOriginal<typeof import("./vault/reader")>();
      return {
        ...reader,
        readVault: (vault: never, range: never, settings: never, options?: ReadHooks) => {
          if (options !== undefined) hooks.push(options);
          return reader.readVault(vault, range, settings, options);
        },
      };
    });
    try {
      const plugin = await load();
      await generate(openDialog(plugin), { mode: "prefilled" });
    } finally {
      vi.doUnmock("./vault/reader");
    }
    expect(hooks).toHaveLength(1);
    expect(Object.keys(hooks[0] ?? {}).sort()).toEqual(["isCancelled", "now", "onProgress", "yieldNow"]);
    expect(hooks[0]?.isCancelled?.()).toBe(false);
    expect(hooks[0]?.now?.()).toBeTypeOf("number");
    expect(hooks[0]?.yieldNow).toBeTypeOf("function");
  });
});
