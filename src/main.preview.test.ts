// The preview strip as the plugin wires it: what the create dialog is given (the stored switch, the request of the
// choices with the settings and the vault name, the drawing, the saving of the switch), the drawing's use of the same PDF part as a run and of
// pdf.js through `loadPdfJs()`, a preview that fails (no pdf.js, a part that does not load) leaving generating untouched, and a preview that
// is going never holding the generator's lock or delaying a run. The drawing, pdf.js, the fonts, the dialogs and the vault are stand-ins, as in
// main.prefetch.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Report } from "./generate";
import type { CreateModalInit, PreviewInit } from "./ui/create-modal";

const world = vi.hoisted(() => ({
  drawingLoads: 0,
  previewLoads: 0,
  fontLoads: 0,
  /** What data.json holds; `saved` is what was written. */
  data: null as unknown,
  saved: [] as unknown[],
  reports: [] as Report[],
  dialogs: [] as { init: CreateModalInit; onGenerate: (state: unknown, today: unknown) => unknown; preview: PreviewInit | undefined }[],
  vault: undefined as unknown,
  /** What `loadPdfJs()` does: a function so that a test can leave it pending, reject or answer. */
  loadPdfJs: undefined as (() => Promise<unknown>) | undefined,
  previewRequests: [] as unknown[],
  runs: 0,
}));

vi.mock("obsidian", () => {
  class Notice {}
  class Plugin {
    loadData = vi.fn((): Promise<unknown> => Promise.resolve(world.data));
    saveData = vi.fn((data: unknown): Promise<void> => (world.saved.push(structuredClone(data)), Promise.resolve()));
    app = { vault: { getName: () => "Test Vault", getMarkdownFiles: () => [], getAbstractFileByPath: () => null }, workspace: {} };
    addSettingTab(): void {}
    addCommand(): void {}
    addRibbonIcon(): void {}
  }
  class TFile {}
  return {
    Notice,
    Plugin,
    TFile,
    TFolder: class {},
    PluginSettingTab: class {},
    Setting: class {},
    Modal: class {},
    // The API of the app that the plugin runs in: absent from the stand-in of main.test.ts, which never draws a preview.
    loadPdfJs: () => {
      if (world.loadPdfJs === undefined) throw new TypeError("loadPdfJs is not a function");
      return world.loadPdfJs();
    },
  };
});
vi.mock("./ui/details-modal", () => ({ DetailsModal: class {} }));
vi.mock("./ui/settings", () => ({ PlanToPaperSettingTab: class { flushPending(): void {} } }));
vi.mock("./ui/overwrite-modal", () => ({ askOverwrite: () => Promise.resolve("cancel") }));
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
      readonly preview?: PreviewInit,
    ) {}
    open(): void {
      world.dialogs.push({ init: this.init, onGenerate: this.onGenerate, preview: this.preview });
    }
  },
}));
const fontsModule = () => {
  world.fontLoads++;
  return { FONT_FILES: { regular: new Uint8Array([7]), bold: new Uint8Array([8]) } };
};
const drawingModule = () => {
  world.drawingLoads++;
  return {
    renderPlannerPdf: async (_request: unknown, _fonts: unknown, options: { checkpoint?: (step: unknown) => void | Promise<void> }) => {
      world.runs++;
      await options.checkpoint?.({ phase: "draw", done: 1, total: 1 });
      return { bytes: new TextEncoder().encode("%PDF fake"), pages: 1, fallbacks: { count: 0, codePoints: [] } };
    },
  };
};
const previewModule = () => {
  world.previewLoads++;
  return {
    renderPreviewPdf: async (request: unknown, fonts: unknown) => {
      world.previewRequests.push({ request, fonts });
      return { bytes: new Uint8Array([1, 2, 3]), kinds: ["index", "month", "week", "day"] };
    },
  };
};

const { memoryVault } = await import("./vault/test/support");

async function load(data: unknown = null) {
  world.data = data;
  vi.resetModules();
  vi.doMock("./fonts", fontsModule);
  vi.doMock("./render/planner-pdf", drawingModule);
  vi.doMock("./render/preview-pdf", previewModule);
  const { default: PlanToPaperPlugin } = await import("./main");
  const plugin = new PlanToPaperPlugin({} as never, {} as never);
  await plugin.onload();
  return plugin;
}
type Plugin = Awaited<ReturnType<typeof load>>;
type Dialog = (typeof world.dialogs)[number];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 7, 10, 0, 0));
  world.vault = memoryVault();
  world.reports.length = 0;
  world.dialogs.length = 0;
  world.saved.length = 0;
  world.previewRequests.length = 0;
  world.drawingLoads = 0;
  world.previewLoads = 0;
  world.fontLoads = 0;
  world.runs = 0;
  world.loadPdfJs = undefined;
});
afterEach(() => vi.useRealTimers());

function openDialog(plugin: Plugin): Dialog {
  (plugin as unknown as { openCreateDialog(): void }).openCreateDialog();
  const dialog = world.dialogs.at(-1);
  if (dialog === undefined) throw new Error("no dialog was opened");
  return dialog;
}
const previewOf = (dialog: Dialog): PreviewInit => {
  if (dialog.preview === undefined) throw new Error("the dialog was given no preview");
  return dialog.preview;
};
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
const generate = (dialog: Dialog): Promise<void> => dialog.onGenerate({ ...dialog.init.state, ...BLANK }, dialog.init.today) as Promise<void>;

/** A pdf.js that opens any file as a document of `pages` pages and paints nothing; its canvases are `fakeCanvas`. */
const fakePdfJs = (pages: number, log: string[] = []) => ({
  getDocument: ({ data }: { data: Uint8Array }) => {
    log.push(`open ${data.length}`);
    return {
      promise: Promise.resolve({
        numPages: pages,
        getPage: () =>
          Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({ width: 400 * scale, height: 600 * scale }),
            render: () => ({ promise: Promise.resolve() }),
          }),
        destroy: () => log.push("destroyed"),
      }),
    };
  },
});
const fakeCanvas = () => ({ width: 0, height: 0, getContext: () => ({}) }) as unknown as HTMLCanvasElement;
const controlOf = (isCancelled: () => boolean = () => false) => ({ isCancelled, createCanvas: fakeCanvas });

describe("what the dialog is given", () => {
  it("is a preview that is on when nothing was stored, and none is part of the dialog's init", async () => {
    const plugin = await load();
    const dialog = openDialog(plugin);
    expect(previewOf(dialog).enabled).toBe(true);
    expect(dialog.init).not.toHaveProperty("preview");
  });

  it("is off when the stored switch is off, and on when it is on, also for a file that has no switch", async () => {
    expect(previewOf(openDialog(await load({ preview: { enabled: false } }))).enabled).toBe(false);
    expect(previewOf(openDialog(await load({ preview: { enabled: true } }))).enabled).toBe(true);
    expect(previewOf(openDialog(await load({ schemaVersion: 1, page: { profile: "a4" } }))).enabled).toBe(true);
  });

  it("builds the request of the choices with the settings and the name of the vault", async () => {
    const plugin = await load({ calendar: { weekStart: 0, weekNumbers: true }, page: { profile: "a5", orientation: "portrait", leftHanded: false, schedule: { startHour: 8, endHour: 18 } } });
    const dialog = openDialog(plugin);
    const request = previewOf(dialog).request({ ...dialog.init.state, profile: "letter", orientation: "landscape" }, { start: "2026-12-07", end: "2026-12-13" });
    expect(request).toMatchObject({
      range: { start: "2026-12-07", end: "2026-12-13" },
      profile: "letter",
      orientation: "landscape",
      weekStart: 0,
      schedule: { startHour: 8, endHour: 18 },
      dailyNoteLink: { enabled: true, vault: "Test Vault" },
    });
  });
});

describe("the switch", () => {
  it("is saved with the other settings when it is flipped, and stays when the dialog is opened again", async () => {
    const plugin = await load({ output: { folder: "Print", fileNamePattern: "plan-{start}" } });
    previewOf(openDialog(plugin)).onEnabledChange(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(world.saved).toHaveLength(1);
    expect(world.saved[0]).toMatchObject({ output: { folder: "Print", fileNamePattern: "plan-{start}" }, preview: { enabled: false } });
    expect(previewOf(openDialog(plugin)).enabled).toBe(false);
    previewOf(openDialog(plugin)).onEnabledChange(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(world.saved.at(-1)).toMatchObject({ preview: { enabled: true } });
  });

  it("is not saved by a dialog that was left open after the plugin was turned off", async () => {
    const plugin = await load();
    const dialog = openDialog(plugin);
    plugin.onunload();
    previewOf(dialog).onEnabledChange(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(world.saved).toEqual([]);
  });

  it("is kept by the choices that Generate remembers", async () => {
    const plugin = await load({ preview: { enabled: false } });
    await generate(openDialog(plugin));
    expect(world.saved.at(-1)).toMatchObject({ preview: { enabled: false }, lastUsed: { rangePreset: "custom" } });
  });
});

describe("the drawing of the strip", () => {
  it("loads the PDF part, the preview's own module and pdf.js, draws the small PDF from the request and paints it", async () => {
    const log: string[] = [];
    world.loadPdfJs = () => Promise.resolve(fakePdfJs(4, log));
    const plugin = await load();
    const dialog = openDialog(plugin);
    const preview = previewOf(dialog);
    const request = preview.request({ ...dialog.init.state, ...BLANK }, { start: "2026-12-07", end: "2026-12-07" });
    const thumbs = await preview.render(request, controlOf());
    expect(thumbs.map((thumb) => thumb.kind)).toEqual(["index", "month", "week", "day"]);
    expect(world.previewRequests).toEqual([{ request, fonts: { regular: new Uint8Array([7]), bold: new Uint8Array([8]) } }]);
    expect(log).toEqual(["open 3", "destroyed"]);
    expect(world.previewLoads).toBe(1);
  });

  it("shares the PDF part with the runs: a preview and then a run, or the other way round, load it once", async () => {
    world.loadPdfJs = () => Promise.resolve(fakePdfJs(4));
    const plugin = await load();
    const dialog = openDialog(plugin);
    const preview = previewOf(dialog);
    const request = preview.request({ ...dialog.init.state, ...BLANK }, { start: "2026-12-07", end: "2026-12-07" });
    expect((plugin as unknown as { pdfPart?: unknown }).pdfPart).toBeUndefined();
    await preview.render(request, controlOf());
    // The preview went through the memo of the runs, which is what warms the run up: it holds the part now.
    expect((plugin as unknown as { pdfPart?: unknown }).pdfPart).toBeDefined();
    await generate(dialog);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
    expect(world.drawingLoads).toBe(1);
    expect(world.fontLoads).toBe(1);
    await preview.render(request, controlOf());
    expect(world.drawingLoads).toBe(1);
    expect(world.previewLoads).toBe(1);
  });

  it("starts no run and takes no lock: a run that is made while the preview waits for pdf.js is not refused", async () => {
    let release: (lib: unknown) => void = () => undefined;
    world.loadPdfJs = () => new Promise((resolve) => void (release = resolve));
    const plugin = await load();
    const dialog = openDialog(plugin);
    const preview = previewOf(dialog);
    const request = preview.request({ ...dialog.init.state, ...BLANK }, { start: "2026-12-07", end: "2026-12-07" });
    const pending = preview.render(request, controlOf());
    await vi.advanceTimersByTimeAsync(0);
    expect((plugin as unknown as { generator: { busy: boolean } }).generator.busy).toBe(false);
    await generate(dialog);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
    expect(world.reports.at(-1)?.message).not.toContain("already being created");
    expect(world.runs).toBe(1);
    release(fakePdfJs(4));
    await expect(pending).resolves.toHaveLength(4);
  });

  describe("when it fails", () => {
    it("rejects when the app has no loadPdfJs, and generating works all the same", async () => {
      world.loadPdfJs = undefined;
      const plugin = await load();
      const dialog = openDialog(plugin);
      const preview = previewOf(dialog);
      const request = preview.request({ ...dialog.init.state, ...BLANK }, { start: "2026-12-07", end: "2026-12-07" });
      await expect(preview.render(request, controlOf())).rejects.toThrow(TypeError);
      expect(world.previewRequests).toHaveLength(0);
      await generate(dialog);
      expect(world.reports.at(-1)?.message).toContain("Planner created");
      expect(world.runs).toBe(1);
    });

    it("rejects when pdf.js cannot be loaded, and generating works all the same", async () => {
      world.loadPdfJs = () => Promise.reject(new Error("pdf.js failed to load"));
      const plugin = await load();
      const dialog = openDialog(plugin);
      const preview = previewOf(dialog);
      const request = preview.request({ ...dialog.init.state, ...BLANK }, { start: "2026-12-07", end: "2026-12-07" });
      await expect(preview.render(request, controlOf())).rejects.toThrow("pdf.js failed to load");
      await generate(dialog);
      expect(world.reports.at(-1)?.message).toContain("Planner created");
    });

    it("rejects when the preview's module cannot be loaded, and generating works all the same: it does not share a failure with the runs", async () => {
      world.loadPdfJs = () => Promise.resolve(fakePdfJs(4));
      const plugin = await load();
      vi.doMock("./render/preview-pdf", () => {
        throw new Error("the preview module failed to load");
      });
      const dialog = openDialog(plugin);
      const preview = previewOf(dialog);
      const request = preview.request({ ...dialog.init.state, ...BLANK }, { start: "2026-12-07", end: "2026-12-07" });
      await expect(preview.render(request, controlOf())).rejects.toThrow();
      await generate(dialog);
      expect(world.reports.at(-1)?.message).toContain("Planner created");
    });

    it("rejects when the PDF part cannot be loaded; the next preview and the next run load it again", async () => {
      world.loadPdfJs = () => Promise.resolve(fakePdfJs(4));
      const plugin = await load();
      const dialog = openDialog(plugin);
      const preview = previewOf(dialog);
      const request = preview.request({ ...dialog.init.state, ...BLANK }, { start: "2026-12-07", end: "2026-12-07" });
      vi.doMock("./fonts", () => {
        throw new Error("the fonts could not be loaded");
      });
      await expect(preview.render(request, controlOf())).rejects.toThrow();
      vi.doMock("./fonts", fontsModule);
      await expect(preview.render(request, controlOf())).resolves.toHaveLength(4);
      await generate(dialog);
      expect(world.reports.at(-1)?.message).toContain("Planner created");
    });
  });
});
