// A prefilled run: the order plan, ask, read, render, write; what a cancelled or failed read does; the time rule
// that is applied to what the reader found before it reaches the drawing; the counts of the result; and the text of the notice
// (singular and plural, the empty state, the skipped notes, the characters that are not in the font, the Details lines).
// Against the in-memory vault and stand-ins for the reader and the drawing: the integration test next to this file runs the real ones.
import { describe, expect, it, vi } from "vitest";
import { codePointText, Generator, MAX_LISTED_CODE_POINTS, reportOf, type GenerateDeps, type GenerateOutcome, type Rendered } from "./generate";
import { request } from "./core/model/test-support";
import type { PlannerContent, PlannerRequest } from "./core/model/types";
import type { ConflictChoice, OutputSettings } from "./vault/output";
import type { ReadItem, ReadResult, SkippedNote } from "./vault/reader";
import { memoryVault, type TestVault } from "./vault/test-support";

const WEEK = request({ range: { start: "2026-12-07", end: "2026-12-13" }, mode: "prefilled" });
const OUTPUT: OutputSettings = { folder: "Planners", fileNamePattern: "planner-{start}_{end}-{profile}" };
const PATH = "Planners/planner-2026-12-07_2026-12-13-a5.pdf";

const task = (date: string, text: string, extra: Partial<ReadItem> = {}): ReadItem => ({ date, kind: "task", text, done: false, source: { path: "Daily/a.md", line: 1 }, ...extra });
const event = (date: string, text: string, extra: Partial<ReadItem> = {}): ReadItem => ({ date, kind: "event", text, time: "10:00", source: { path: "Events/b.md" }, ...extra });
const dateItem = (date: string, text: string): ReadItem => ({ date, kind: "date", text, source: { path: "People/c.md" } });

function result(items: readonly ReadItem[] = [], extra: Partial<ReadResult> = {}): ReadResult {
  return {
    items,
    excerpts: new Map(),
    dailyNotesInRange: 0,
    skipped: [],
    counts: { notes: 0, tasks: 0, events: 0, dates: 0, excerpts: 0, ignored: { cancelled: 0, empty: 0, undated: 0, outOfRange: 0, stale: 0 } },
    cancelled: false,
    ...extra,
  };
}

interface Setup {
  readonly vault: TestVault;
  readonly deps: GenerateDeps;
  readonly calls: string[];
  readonly read: ReturnType<typeof vi.fn<GenerateDeps["read"]>>;
  readonly render: ReturnType<typeof vi.fn<(request: PlannerRequest, content?: PlannerContent) => Promise<Rendered>>>;
}
function setup(read: ReadResult = result(), answer: ConflictChoice = "replace", vault: TestVault = memoryVault(), rendered: Partial<Rendered> = {}): Setup {
  const calls: string[] = [];
  const readStub = vi.fn<GenerateDeps["read"]>(() => {
    calls.push("read");
    return Promise.resolve(read);
  });
  const render = vi.fn<(request: PlannerRequest, content?: PlannerContent) => Promise<Rendered>>(() => {
    calls.push("render");
    return Promise.resolve({ bytes: new TextEncoder().encode("%PDF planner"), pages: 9, ...rendered });
  });
  const ask = vi.fn(() => {
    calls.push("ask");
    return Promise.resolve(answer);
  });
  return { vault, deps: { vault, ask, read: readStub, render }, calls, read: readStub, render };
}

describe("a prefilled run", () => {
  it("goes in the order plan, ask, read, render, write: nothing is read before the user answers", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "%PDF old");
    const { deps, calls } = setup(result(), "replace", vault);
    expect(await new Generator().run(deps, WEEK, OUTPUT)).toMatchObject({ status: "created", path: PATH });
    expect(calls).toEqual(["ask", "read", "render"]);
  });

  it("reads once, for the range of the request, and draws with the content that the reader found", async () => {
    const { deps, read, render } = setup(result([task("2026-12-07", "Call"), event("2026-12-08", "Dentist")], { excerpts: new Map([["2026-12-07", "Notes of the day"]]) }));
    await new Generator().run(deps, WEEK, OUTPUT);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ start: "2026-12-07", end: "2026-12-13" });
    expect(render).toHaveBeenCalledTimes(1);
    const [req, content] = render.mock.calls[0] as [PlannerRequest, PlannerContent];
    expect(req).toBe(WEEK);
    expect(content.items.map((item) => item.text)).toEqual(["Call", "Dentist"]);
    expect([...content.excerpts]).toEqual([["2026-12-07", "Notes of the day"]]);
  });

  it("applies the time rule on the way: a task whose time is from another date loses time and end, and the reader's extra fields are not handed on", async () => {
    const items = [
      task("2026-12-07", "Kept", { time: "09:00", end: "10:00", placedBy: "scheduled", timeFrom: "scheduled" }),
      task("2026-12-07", "Time block", { time: "09:30", placedBy: "note", timeFrom: "block" }),
      task("2026-12-07", "From another date", { time: "16:00", end: "17:00", placedBy: "scheduled", timeFrom: "due" }),
      event("2026-12-07", "Dentist"),
    ];
    const { deps, render } = setup(result(items));
    await new Generator().run(deps, WEEK, OUTPUT);
    const content = (render.mock.calls[0] as [PlannerRequest, PlannerContent])[1];
    expect(content.items.map((item) => [item.text, item.time, item.end])).toEqual([
      ["Kept", "09:00", "10:00"],
      ["Time block", "09:30", undefined],
      ["From another date", undefined, undefined],
      ["Dentist", "10:00", undefined],
    ]);
    for (const item of content.items) {
      expect(item).not.toHaveProperty("placedBy");
      expect(item).not.toHaveProperty("timeFrom");
    }
  });

  it("writes what the drawing made, and says how many pages", async () => {
    const { deps, vault } = setup();
    expect(await new Generator().run(deps, WEEK, OUTPUT)).toMatchObject({ status: "created", path: PATH, pages: 9 });
    expect(new TextDecoder().decode(vault.read(PATH) as Uint8Array)).toBe("%PDF planner");
  });

  it("counts the tasks (open and done), and the events and the dates together, the excerpts and the skipped notes", async () => {
    const skipped: SkippedNote[] = [{ path: "A.md", reason: "no-cache", message: "The note is not indexed yet. Try again in a moment." }];
    const items = [task("2026-12-07", "a"), task("2026-12-07", "b", { done: true }), event("2026-12-08", "e"), dateItem("2026-12-08", "d1"), dateItem("2026-12-09", "d2")];
    const { deps } = setup(result(items, { skipped, excerpts: new Map([["2026-12-07", "x"], ["2026-12-08", "y"]]) }));
    const outcome = await new Generator().run(deps, WEEK, OUTPUT);
    expect(outcome).toMatchObject({ status: "created", prefill: { tasks: 2, events: 3, excerpts: 2, skipped } });
  });

  it("counts a birthday once for each year of the range that the reader put it in", async () => {
    const items = [dateItem("2026-12-08", "Sam"), dateItem("2027-12-08", "Sam")];
    const { deps } = setup(result(items));
    expect(await new Generator().run(deps, request({ range: { start: "2026-12-07", end: "2027-12-13" }, mode: "prefilled" }), OUTPUT)).toMatchObject({ prefill: { tasks: 0, events: 2 } });
  });

  it("has no prefill and no fallbacks in the outcome of a blank run, and never reads", async () => {
    const { deps, read, render } = setup();
    const outcome = await new Generator().run(deps, { ...WEEK, mode: "blank" }, OUTPUT);
    expect(outcome).toEqual({ status: "created", path: PATH, pages: 9, extras: ["Created the folder Planners."] });
    expect(read).not.toHaveBeenCalled();
    expect(render.mock.calls[0]).toHaveLength(1);
  });

  it("carries the characters that the font has none for, only when there are some", async () => {
    const fallbacks = { count: 3, codePoints: [0x4e2d, 0x1f600] };
    expect(await new Generator().run(setup(result(), "replace", memoryVault(), { fallbacks }).deps, WEEK, OUTPUT)).toMatchObject({ status: "created", fallbacks });
    const none = await new Generator().run(setup(result(), "replace", memoryVault(), { fallbacks: { count: 0, codePoints: [] } }).deps, WEEK, OUTPUT);
    expect(none).not.toHaveProperty("fallbacks");
  });
});

describe("a prefilled run that is stopped or fails while it reads", () => {
  it("a cancelled read gives cancelled, draws nothing and writes nothing", async () => {
    const { deps, render, vault } = setup(result([task("2026-12-07", "x")], { cancelled: true }));
    const before = vault.snapshot();
    const generator = new Generator();
    expect(await generator.run(deps, WEEK, OUTPUT)).toEqual({ status: "cancelled" });
    expect(render).not.toHaveBeenCalled();
    expect(vault.snapshot()).toEqual(before);
    expect(generator.busy).toBe(false);
  });

  it("a read that fails gives failed with the message, draws nothing and writes nothing, and frees the generator", async () => {
    const { deps, read, render, vault } = setup();
    read.mockRejectedValueOnce(new Error("the vault went away"));
    const generator = new Generator();
    expect(await generator.run(deps, WEEK, OUTPUT)).toEqual({ status: "failed", message: "the vault went away" });
    expect(render).not.toHaveBeenCalled();
    expect(vault.snapshot().size).toBe(0);
    expect(generator.busy).toBe(false);
  });

  it("a read that runs out of memory gives the advice for a planner that is too large", async () => {
    const { deps, read } = setup();
    read.mockRejectedValueOnce(new RangeError("Invalid array length"));
    expect(await new Generator().run(deps, WEEK, OUTPUT)).toMatchObject({ status: "failed", message: expect.stringContaining("too large") as unknown as string });
  });

  it("a Cancel at the question stops before the read", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "%PDF old");
    const { deps, read, render } = setup(result(), "cancel", vault);
    expect(await new Generator().run(deps, WEEK, OUTPUT)).toEqual({ status: "cancelled" });
    expect(read).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  it("refuses a second run while the first is reading", async () => {
    const { deps, read } = setup();
    let finish: (value: ReadResult) => void = () => undefined;
    read.mockImplementationOnce(() => new Promise<ReadResult>((resolve) => (finish = resolve)));
    const generator = new Generator();
    const first = generator.run(deps, WEEK, OUTPUT);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(await generator.run(deps, WEEK, OUTPUT)).toEqual({ status: "busy" });
    finish(result());
    expect(await first).toMatchObject({ status: "created" });
  });
});

const created = (prefill: Partial<NonNullable<Extract<GenerateOutcome, { status: "created" }>["prefill"]>> | undefined, more: Partial<Extract<GenerateOutcome, { status: "created" }>> = {}): GenerateOutcome => ({
  status: "created",
  path: PATH,
  pages: 12,
  extras: [],
  ...(prefill === undefined ? {} : { prefill: { tasks: 0, events: 0, excerpts: 0, skipped: [], ...prefill } }),
  ...more,
});
const message = (outcome: GenerateOutcome, usedDefaults = false): string => reportOf(outcome, usedDefaults).message;

describe("the notice of a prefilled run", () => {
  it("says what was placed", () => {
    expect(message(created({ tasks: 20, events: 7 }))).toBe("Planner created: 12 pages. Placed 20 tasks and 7 events.");
    expect(message(created({ tasks: 87, events: 12 }))).toBe("Planner created: 12 pages. Placed 87 tasks and 12 events.");
  });

  it("uses the singular for one, and the plural for none and for more than one, for tasks and for events on their own", () => {
    expect(message(created({ tasks: 1, events: 0 }))).toBe("Planner created: 12 pages. Placed 1 task and 0 events.");
    expect(message(created({ tasks: 0, events: 1 }))).toBe("Planner created: 12 pages. Placed 0 tasks and 1 event.");
    expect(message(created({ tasks: 1, events: 1 }))).toBe("Planner created: 12 pages. Placed 1 task and 1 event.");
    expect(message(created({ tasks: 2, events: 2 }))).toBe("Planner created: 12 pages. Placed 2 tasks and 2 events.");
    expect(message(created({ tasks: 0, events: 2 }))).toBe("Planner created: 12 pages. Placed 0 tasks and 2 events.");
  });

  it("says that the planner is blank when there is no item and no excerpt, and not that 0 were placed", () => {
    expect(message(created({}))).toBe("Planner created: 12 pages. No dated items found in this range; the planner is blank.");
    // An excerpt is something to show: the counts are given.
    expect(message(created({ excerpts: 2 }))).toBe("Planner created: 12 pages. Placed 0 tasks and 0 events.");
  });

  it("counts the notes that were skipped, in the singular and the plural", () => {
    const note = (path: string): SkippedNote => ({ path, reason: "read-failed", message: "The note could not be read: EACCES" });
    expect(message(created({ tasks: 2, events: 1, skipped: [note("a.md")] }))).toBe("Planner created: 12 pages. Placed 2 tasks and 1 event. 1 note skipped.");
    expect(message(created({ tasks: 2, events: 1, skipped: [note("a.md"), note("b.md"), note("c.md")] }))).toBe("Planner created: 12 pages. Placed 2 tasks and 1 event. 3 notes skipped.");
    // Also when nothing could be placed.
    expect(message(created({ skipped: [note("a.md")] }))).toBe("Planner created: 12 pages. No dated items found in this range; the planner is blank. 1 note skipped.");
  });

  it("counts the characters that are not in the font, only when there are some", () => {
    expect(message(created({ tasks: 1 }, { fallbacks: { count: 1, codePoints: [0x4e2d] } }))).toBe("Planner created: 12 pages. Placed 1 task and 0 events. 1 character is not in the font.");
    expect(message(created({ tasks: 1 }, { fallbacks: { count: 14, codePoints: [0x4e2d, 0x6587] } }))).toBe("Planner created: 12 pages. Placed 1 task and 0 events. 14 characters are not in the font.");
    expect(message(created({ tasks: 1 }))).not.toContain("font");
  });

  it("keeps the order: pages, counts, skipped, characters, what the write said, and last that the defaults were used", () => {
    const skipped: SkippedNote[] = [{ path: "a.md", reason: "failed", message: "no" }];
    const outcome = created({ tasks: 3, events: 2, skipped }, { extras: ["Created the folder Planners."], fallbacks: { count: 2, codePoints: [0x4e2d] } });
    expect(message(outcome, true)).toBe(
      "Planner created: 12 pages. Placed 3 tasks and 2 events. 1 note skipped. 2 characters are not in the font. Created the folder Planners. No choices were saved yet, so the default settings were used.",
    );
    expect(message(outcome, false).endsWith("Created the folder Planners.")).toBe(true);
  });

  it("is the notice of a blank run when there is no prefill: no counts and no empty state", () => {
    expect(message(created(undefined))).toBe("Planner created: 12 pages.");
    expect(reportOf(created(undefined), false)).toEqual({ message: "Planner created: 12 pages.", openPath: PATH });
  });
});

describe("the Details of the notice", () => {
  const skipped: SkippedNote[] = [
    { path: "Daily/2026-12-09.md", reason: "frontmatter", message: "The properties at the top of the note are not valid YAML, so its date properties were not read. Its tasks and excerpt were." },
    { path: "Unreadable/Locked.md", reason: "read-failed", message: "The note could not be read: EACCES: permission denied" },
  ];

  it("has a line for each skipped note, with its path and its reason", () => {
    const report = reportOf(created({ tasks: 1, skipped }), false);
    expect(report.details).toEqual([
      "Daily/2026-12-09.md: The properties at the top of the note are not valid YAML, so its date properties were not read. Its tasks and excerpt were.",
      "Unreadable/Locked.md: The note could not be read: EACCES: permission denied",
    ]);
  });

  it("lists the characters that are not in the font as U+XXXX, ascending as given, after the notes", () => {
    const report = reportOf(created({ tasks: 1, skipped: skipped.slice(1) }, { fallbacks: { count: 5, codePoints: [0x41, 0x4e2d, 0x1f600] } }), false);
    expect(report.details).toHaveLength(2);
    expect(report.details?.[1]).toBe("Not in the font and drawn as a fallback character: U+0041, U+4E2D, U+1F600.");
  });

  it("writes a code point with at least four digits, in capitals", () => {
    expect(codePointText(0x7)).toBe("U+0007");
    expect(codePointText(0xe9)).toBe("U+00E9");
    expect(codePointText(0x1f389)).toBe("U+1F389");
    expect(codePointText(0x10ffff)).toBe("U+10FFFF");
  });

  it("cuts a very long list of characters and says how many more there are", () => {
    const codePoints = Array.from({ length: MAX_LISTED_CODE_POINTS + 25 }, (_, i) => 0x4e00 + i);
    const line = reportOf(created({}, { fallbacks: { count: 400, codePoints } }), false).details?.[0] ?? "";
    expect(line.startsWith("Not in the font and drawn as a fallback character: U+4E00, U+4E01")).toBe(true);
    expect(line.endsWith(`, and 25 more.`)).toBe(true);
    expect(line.split("U+").length - 1).toBe(MAX_LISTED_CODE_POINTS);
  });

  it("does not turn braces in a path or a message into parameters", () => {
    const report = reportOf(created({ skipped: [{ path: "Notes/{reason}.md", reason: "failed", message: "{path} broke" }] }), false);
    expect(report.details).toEqual(["Notes/{reason}.md: {path} broke"]);
  });

  it("is absent when there is nothing to list, and for every outcome that is not a success", () => {
    expect(reportOf(created({ tasks: 3, events: 1 }), false)).not.toHaveProperty("details");
    expect(reportOf(created(undefined), false)).not.toHaveProperty("details");
    for (const outcome of [{ status: "busy" }, { status: "cancelled" }, { status: "failed", message: "x" }] as const) expect(reportOf(outcome, false)).not.toHaveProperty("details");
  });
});
