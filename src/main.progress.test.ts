// The progress window in the plugin: a run builds its own controller; the window opens 500 ms after the run's first report (so
// never during the overwrite question, never for a quick run), Cancel from it stops the run with nothing written and the cancelled notice,
// the window closes at the commit and when a run fails, and a refused second run opens no second window. The window, the drawing, the
// dialogs and the vault are stand-ins, as in main.prefetch.test.ts; the controller, the generator and the pacer are the real ones.
// Time is simulated (setTimeout, Date and performance); the yields of the run are real message tasks, so the helpers below let the
// event loop turn between steps of simulated time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Report, RunProgress } from "./generate";
import type { CreateModalInit } from "./ui/create-modal";
import type { TestVault } from "./vault/test-support";

interface FakeWindow {
  onCancel: () => void;
  renders: RunProgress[];
  closes: number;
}
const world = vi.hoisted(() => ({
  reports: [] as Report[],
  dialogs: [] as { init: CreateModalInit; onGenerate: (state: unknown, today: unknown) => unknown }[],
  vault: undefined as unknown,
  windows: [] as FakeWindow[],
  /** What happened, in order: "window opened", "window closed", "write", "notice". */
  events: [] as string[],
  /** How the stand-in drawing behaves: how many pages, how long each takes (simulated ms), and whether it fails after the first page. */
  pages: 20,
  pageMs: 100,
  failure: undefined as Error | undefined,
  /** The answer to the overwrite question; undefined answers Cancel at once. */
  question: undefined as undefined | (() => Promise<string>),
  asked: 0,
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
vi.mock("./ui/overwrite-modal", () => ({
  askOverwrite: (): Promise<string> => {
    world.asked++;
    return world.question === undefined ? Promise.resolve("cancel") : world.question();
  },
}));
vi.mock("./ui/progress-modal", () => ({
  openProgressWindow: (_app: unknown, onCancel: () => void) => {
    const window: FakeWindow = { onCancel, renders: [], closes: 0 };
    world.windows.push(window);
    world.events.push("window opened");
    return {
      render: (progress: RunProgress) => void window.renders.push(progress),
      close: () => {
        window.closes++;
        world.events.push("window closed");
      },
    };
  },
}));
vi.mock("./vault/obsidian-reader-vault", () => ({ fromObsidianApp: () => ({ markdownFiles: () => [] }) }));
vi.mock("./vault/obsidian-vault", () => ({ fromObsidianVault: () => world.vault }));
vi.mock("./ui/notice", () => ({ showReport: (report: Report) => void (world.reports.push(report), world.events.push("notice")) }));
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
vi.mock("./fonts", () => ({ FONT_FILES: { regular: new Uint8Array(), bold: new Uint8Array() } }));
vi.mock("./render/planner-pdf", () => ({
  renderPlannerPdf: async (_request: unknown, _fonts: unknown, options: { checkpoint?: (step: unknown) => void | Promise<void> }) => {
    for (let page = 1; page <= world.pages; page++) {
      if (world.pageMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, world.pageMs));
      if (world.failure !== undefined && page === 2) throw world.failure;
      await options.checkpoint?.({ phase: "draw", done: page, total: world.pages });
    }
    return { bytes: new TextEncoder().encode("%PDF fake"), pages: world.pages, fallbacks: { count: 0, codePoints: [] } };
  },
}));

const { memoryVault, diffSnapshots } = await import("./vault/test-support");
const { default: PlanToPaperPlugin } = await import("./main");

async function load() {
  const plugin = new PlanToPaperPlugin({} as never, {} as never);
  await plugin.onload();
  return plugin;
}
let testVault: TestVault;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.setSystemTime(new Date(2026, 11, 7, 10, 0, 0));
  testVault = memoryVault();
  // The same vault, with its writes noted in the order of the events of the window.
  world.vault = { ...testVault, createBinary: (path: string, bytes: Uint8Array) => (world.events.push("write"), testVault.createBinary(path, bytes)) };
  world.reports.length = 0;
  world.dialogs.length = 0;
  world.windows.length = 0;
  world.events.length = 0;
  world.pages = 20;
  world.pageMs = 100;
  world.failure = undefined;
  world.question = undefined;
  world.asked = 0;
});
afterEach(() => vi.useRealTimers());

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

/** Opens the create dialog and presses Generate: the run's promise, with a flag that says when it has ended. */
async function start(plugin: Awaited<ReturnType<typeof load>>) {
  (plugin as unknown as { openCreateDialog(): void }).openCreateDialog();
  const dialog = world.dialogs.at(-1);
  if (dialog === undefined) throw new Error("no dialog was opened");
  /** `choices` replace some of the dialog's (an invalid range, say). */
  const generate = (choices: Record<string, unknown> = {}): { done: boolean; promise: Promise<void> } => {
    const run = { done: false, promise: Promise.resolve() };
    run.promise = (dialog.onGenerate({ ...dialog.init.state, ...BLANK, ...choices }, dialog.init.today) as Promise<void>).then(() => void (run.done = true));
    return run;
  };
  return { generate };
}

/** Lets the event loop turn a few times (the run's yields are real message tasks and its imports are real async work). */
const turn = async (times = 5): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};
/** Moves the simulated clock on, in steps, letting the run take its turns between the steps. */
async function advance(ms: number, step = 25): Promise<void> {
  for (let left = ms; left > 0; left -= step) {
    await vi.advanceTimersByTimeAsync(Math.min(step, left));
    await turn(2);
  }
}
/** Advances the clock until the run has ended (or fails after `limit` ms of simulated time). */
async function untilDone(run: { done: boolean }, limit = 10_000): Promise<void> {
  for (let spent = 0; !run.done && spent < limit; spent += 25) await advance(25);
  expect(run.done).toBe(true);
}
/** Waits, without moving the clock, until the stand-in drawing has begun (the PDF part is loaded and the run is past its first report). */
async function untilDrawing(): Promise<void> {
  for (let i = 0; i < 200 && vi.getTimerCount() === 0; i++) await turn(1);
}

describe("a run with a progress window", () => {
  it("opens no window for a quick run, and leaves no timer behind", async () => {
    world.pageMs = 0;
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300); // the prefetch of the PDF part fires
    const run = generate();
    await untilDone(run, 400);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
    expect(world.windows).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("opens the window 500 ms after the run's first report, with the latest state", async () => {
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const run = generate();
    await untilDrawing();
    await advance(450);
    expect(world.windows).toHaveLength(0);
    await advance(100);
    expect(world.windows).toHaveLength(1);
    expect(world.windows[0]?.renders[0]?.phase).toBe("draw");
    // The window keeps being redrawn while the run goes (a controller whose clock is frozen, or that redraws far too rarely, would not).
    await advance(300);
    const renders = world.windows[0]?.renders ?? [];
    expect(renders.length).toBeGreaterThanOrEqual(3);
    expect(renders.at(-1)?.done ?? 0).toBeGreaterThan(renders[0]?.done ?? 0);
    await untilDone(run);
  });

  it("Cancel from the window stops the run: the cancelled notice, nothing written, the window closed once", async () => {
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const before = testVault.snapshot();
    const run = generate();
    await untilDrawing();
    await advance(550);
    const window = world.windows[0];
    expect(window).toBeDefined();
    window?.onCancel();
    await untilDone(run, 1000);
    expect(world.reports.at(-1)?.message).toBe("Planner not created (cancelled).");
    expect(diffSnapshots(before, testVault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
    // The window is gone before the notice shows.
    expect(world.events).toEqual(["window opened", "window closed", "notice"]);
    expect(window?.closes).toBe(1);
  });

  it("closes the window at the commit, before the file is written, and ignores a cancel after it", async () => {
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const run = generate();
    await untilDrawing();
    await advance(550);
    await untilDone(run);
    expect(world.events).toEqual(["window opened", "window closed", "write", "notice"]);
    world.windows[0]?.onCancel(); // too late: the run is over
    expect(world.reports.at(-1)?.message).toContain("Planner created");
    expect(testVault.snapshot().has("Planners/planner-2026-12-07_2026-12-07-a5.pdf")).toBe(true);
  });

  it("closes the window when the run fails, and shows the failure", async () => {
    world.failure = new Error("the drawing broke");
    world.pages = 20;
    world.pageMs = 300;
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const run = generate();
    await untilDrawing();
    await advance(700); // the window opens at 500 ms; the drawing fails on its second page, at 600 ms
    await untilDone(run);
    expect(world.reports.at(-1)?.message).toBe("Could not create the planner: the drawing broke");
    expect(world.windows).toHaveLength(1);
    expect(world.windows[0]?.closes).toBe(1);
  });

  it("a run that fails before the window would open leaves no window and no timer", async () => {
    world.failure = new Error("the drawing broke");
    world.pageMs = 0;
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const run = generate();
    await untilDone(run, 400);
    expect(world.reports.at(-1)?.message).toBe("Could not create the planner: the drawing broke");
    expect(world.windows).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("turning the plugin off while the window is open stops the run: the window closes, nothing is written, no timer is left", async () => {
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const before = testVault.snapshot();
    const run = generate();
    await untilDrawing();
    await advance(550);
    expect(world.windows).toHaveLength(1);
    plugin.onunload();
    // The window goes at once (in this task), not when the run next looks at the flag.
    expect(world.windows[0]?.closes).toBe(1);
    await untilDone(run, 1000);
    expect(world.events).not.toContain("write");
    expect(diffSnapshots(before, testVault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
    expect(world.windows).toHaveLength(1);
    expect(world.windows[0]?.closes).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("turning the plugin off before the window opens stops the run: no window ever opens, nothing is written, no timer is left", async () => {
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const before = testVault.snapshot();
    const run = generate();
    await untilDrawing();
    await advance(200);
    expect(world.windows).toHaveLength(0);
    plugin.onunload();
    await untilDone(run, 1000);
    await advance(1000); // past the 500 ms that would have opened the window
    expect(world.windows).toHaveLength(0);
    expect(world.events).not.toContain("write");
    expect(diffSnapshots(before, testVault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a quick command runs while a dialog run waits for its settings save: the refused dialog run does not hide it from onunload", async () => {
    const plugin = await load();
    let releaseSave: () => void = () => undefined;
    (plugin as unknown as { saveData: () => Promise<void> }).saveData = () => new Promise<void>((resolve) => (releaseSave = resolve));
    const { generate } = await start(plugin);
    await advance(300);
    const before = testVault.snapshot();
    const dialogRun = generate(); // Generate in the dialog: waits on the save of the last used choices
    await turn(5);
    expect(dialogRun.done).toBe(false);
    const quick = { done: false };
    void (plugin as unknown as { createQuick(week: string): Promise<void> }).createQuick("thisWeek").then(() => void (quick.done = true));
    await untilDrawing();
    releaseSave(); // the dialog run resumes, finds the quick run going and is refused
    await turn(10);
    expect(dialogRun.done).toBe(true);
    expect(world.reports.at(-1)?.message).toBe("A planner is already being created.");
    expect(quick.done).toBe(false);
    plugin.onunload(); // the quick run must still be stopped
    await untilDone(quick, 1000);
    expect(world.events).not.toContain("write");
    expect(diffSnapshots(before, testVault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
    expect(world.reports.at(-1)?.message).toBe("Planner not created (cancelled).");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a dialog that was left open after the plugin was turned off starts no run: no window, no write, no notice, no timer", async () => {
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const before = testVault.snapshot();
    plugin.onunload();
    const run = generate();
    await untilDone(run, 400);
    // A choice that is not valid is not announced either (no error notice), and nothing is saved: data.json is left alone.
    const invalid = generate({ customStart: "2026-12-07", customEnd: "2026-12-01" });
    await untilDone(invalid, 400);
    await advance(1000);
    expect(world.windows).toHaveLength(0);
    expect(world.reports).toHaveLength(0);
    expect(world.events).toEqual([]);
    expect((plugin as unknown as { saveData: ReturnType<typeof vi.fn> }).saveData).not.toHaveBeenCalled();
    expect(diffSnapshots(before, testVault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a dialog run that waits for its settings save when the plugin is turned off starts no run once the save is done", async () => {
    const plugin = await load();
    let releaseSave: () => void = () => undefined;
    (plugin as unknown as { saveData: () => Promise<void> }).saveData = () => new Promise<void>((resolve) => (releaseSave = resolve));
    const { generate } = await start(plugin);
    await advance(300);
    const before = testVault.snapshot();
    const run = generate();
    await turn(5);
    expect(run.done).toBe(false); // waiting on the save
    plugin.onunload();
    releaseSave();
    await untilDone(run, 400);
    await advance(3000);
    expect(world.windows).toHaveLength(0);
    expect(world.reports).toHaveLength(0);
    expect(world.events).toEqual([]);
    expect(diffSnapshots(before, testVault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not count the 500 ms while the overwrite question waits: the window comes 500 ms after the answer", async () => {
    testVault.seed("Planners/planner-2026-12-07_2026-12-07-a5.pdf", "old");
    let answer: (choice: string) => void = () => undefined;
    world.question = () => new Promise<string>((resolve) => (answer = resolve));
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const run = generate();
    for (let i = 0; i < 100 && world.asked === 0; i++) await turn(1);
    expect(world.asked).toBe(1);
    await advance(5000); // the person takes their time over the question
    expect(world.windows).toHaveLength(0);
    answer("replace");
    await untilDrawing();
    await advance(450);
    expect(world.windows).toHaveLength(0);
    await advance(100);
    expect(world.windows).toHaveLength(1);
    await untilDone(run);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
  });

  it("a second Generate while a run goes is refused and opens no second window", async () => {
    const plugin = await load();
    const { generate } = await start(plugin);
    await advance(300);
    const first = generate();
    await untilDrawing();
    await advance(550);
    expect(world.windows).toHaveLength(1);
    const second = generate();
    await turn(10);
    expect(second.done).toBe(true);
    expect(world.reports.at(-1)?.message).toBe("A planner is already being created.");
    await advance(1000);
    expect(world.windows).toHaveLength(1);
    await untilDone(first);
    expect(world.reports.at(-1)?.message).toContain("Planner created");
    expect(world.windows).toHaveLength(1);
  });
});
