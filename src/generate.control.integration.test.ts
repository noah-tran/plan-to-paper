// A cancel through the real parts: the fixture vault test/vaults/reader/ seeded into a test vault (in memory and as a real
// directory), read by the real reader, drawn and saved by the real PDFKit adapter, written by the real writer. A cancel at each phase
// (the overwrite question, a note, the model, a page, a link, a page flush, the end of the drawing) leaves the vault exactly as it was
// (the snapshot differs only by the output file; here not at all), gives "cancelled", and frees the generator. A cancel after the
// commit is ignored. The same for a blank run over the same vault.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { request } from "./core/model/test-support";
import { Generator, reportOf, type GenerateDeps, type RunControl, type RunProgress } from "./generate";
import { readPdf, testFonts } from "./pdf/test-support";
import { renderPlannerPdf, type RenderStep } from "./render/planner-pdf";
import { readVault, type ReaderSettings } from "./vault/reader";
import { diffSnapshots, directoryVault, memoryVault, type TestVault } from "./vault/test-support";
import { readFixtureFrontmatter, readerVaultOver, seedFixture } from "../test/support/reader-fixture";

const READER_DIR = new URL("../test/vaults/reader/", import.meta.url);
const expectation = JSON.parse(readFileSync(new URL("expected.json", READER_DIR), "utf8")) as {
  settings: ReaderSettings;
  range: { start: string; end: string };
  unreadable: string[];
};
const OUTPUT = { folder: "Planners", fileNamePattern: "planner-{start}_{end}-{profile}" };
const PDF = "Planners/planner-2026-12-05_2026-12-11-a5.pdf";
const NOW = new Date("2026-12-06T10:00:00Z");
const nextTask = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const backends: readonly (readonly [string, () => TestVault])[] = [
  ["in-memory vault", memoryVault],
  ["real directory", directoryVault],
];

describe.each(backends)("cancel and commit through the real reader, drawing and writer (%s)", (_name, make) => {
  const opened: TestVault[] = [];
  const open = (): TestVault => {
    const vault = make();
    opened.push(vault);
    seedFixture(vault, READER_DIR);
    return vault;
  };
  afterEach(() => {
    for (const vault of opened.splice(0)) vault.dispose();
  });

  const prefilled = request({ range: expectation.range, mode: "prefilled", dailyNoteLink: { enabled: true, vault: "Test Vault", pathFor: (date) => `Daily/${date}.md` } });
  const blank = { ...prefilled, mode: "blank" } as const;

  /** What the test does at each unit: flip the cancel flag when the reader has read `note` notes, or the drawing reaches `step`. */
  interface Trigger {
    readonly note?: number | "last";
    readonly step?: Pick<RenderStep, "phase" | "done">;
    /** Flip the flag when the drawing has returned, before the commit. */
    readonly afterRender?: boolean;
    /** Flip the flag inside the commit (too late). */
    readonly atCommit?: boolean;
  }

  function setup(vault: TestVault, trigger: Trigger = {}, answer: "replace" | "keepBoth" | "cancel" = "replace") {
    const notes = readerVaultOver(vault, readFixtureFrontmatter(READER_DIR), { unreadable: expectation.unreadable });
    const state = { cancelled: false, commits: 0, yields: 0, progress: [] as RunProgress[] };
    const control: RunControl = {
      isCancelled: () => state.cancelled,
      onProgress: (p) => void state.progress.push(p),
      yieldNow: () => {
        state.yields++;
        return nextTask();
      },
      now: () => performance.now(),
      onCommit: () => {
        state.commits++;
        if (trigger.atCommit === true) state.cancelled = true;
      },
    };
    const deps: GenerateDeps = {
      vault,
      control,
      ask: () => Promise.resolve(answer),
      read: (range, hooks) =>
        readVault(notes, range, expectation.settings, {
          ...hooks,
          onProgress: (done, total) => {
            hooks?.onProgress?.(done, total);
            if (trigger.note !== undefined && done === (trigger.note === "last" ? total : trigger.note)) state.cancelled = true;
          },
        }),
      render: async (req, content, checkpoint) => {
        const rendered = await renderPlannerPdf(req, testFonts(), {
          now: NOW,
          ...(content === undefined ? {} : { content }),
          ...(checkpoint === undefined
            ? {}
            : {
                checkpoint: (step: RenderStep) => {
                  if (trigger.step !== undefined && step.phase === trigger.step.phase && step.done === trigger.step.done) state.cancelled = true;
                  return checkpoint(step);
                },
              }),
        });
        if (trigger.afterRender === true) state.cancelled = true;
        return rendered;
      },
    };
    return { deps, notes, state };
  }

  const cancelPoints: readonly (readonly [string, Trigger])[] = [
    ["a note (the 3rd)", { note: 3 }],
    ["the last note", { note: "last" }],
    ["the model (prepare)", { step: { phase: "prepare", done: 1 } }],
    ["a page (the 5th)", { step: { phase: "draw", done: 5 } }],
    ["the last page", { step: { phase: "draw", done: 11 } }],
    ["a link (the first of the save)", { step: { phase: "save", done: 0 } }],
    ["a page flush (the 4th)", { step: { phase: "save", done: 4 } }],
    ["the end of the drawing, before the commit", { afterRender: true }],
  ];

  it.each(cancelPoints)("a prefilled run cancelled at %s writes nothing and gives 'cancelled'", async (_point, trigger) => {
    const vault = open();
    vault.seed(PDF, "%PDF-1.7 the old planner", 1_650_000_000_000); // the file in the way is kept too
    const before = vault.snapshot();
    const { deps, state } = setup(vault, trigger);
    const generator = new Generator();
    const outcome = await generator.run(deps, prefilled, OUTPUT);
    // The reader only stops at a note it has not read: a flag that comes after the last note is seen between read and render.
    expect(outcome).toEqual({ status: "cancelled" });
    expect(reportOf(outcome, false).message).toBe("Planner not created (cancelled).");
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
    expect(state.commits).toBe(0);
    expect(generator.busy).toBe(false);
  });

  it.each(cancelPoints.filter(([, trigger]) => trigger.note === undefined))("a blank run cancelled at %s writes nothing and gives 'cancelled'", async (_point, trigger) => {
    const vault = open();
    const before = vault.snapshot();
    const { deps, notes, state } = setup(vault, trigger);
    expect(await new Generator().run(deps, blank, OUTPUT)).toEqual({ status: "cancelled" });
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: [], removed: [], changed: [] }); // not even the output folder
    expect(notes.reads).toEqual([]);
    expect(state.commits).toBe(0);
  });

  it("a cancel at the 3rd note stops the reader there: it read three notes at most, and the drawing never started", async () => {
    const vault = open();
    const { deps, notes, state } = setup(vault, { note: 3 });
    await new Generator().run(deps, prefilled, OUTPUT);
    expect(notes.reads.length).toBeLessThanOrEqual(3);
    expect(state.progress.filter((p) => p.phase === "draw")).toEqual([]);
  });

  it("a cancel at the overwrite question (the answer) reads nothing", async () => {
    const vault = open();
    vault.seed(PDF, "%PDF-1.7 the old planner", 1_650_000_000_000);
    const before = vault.snapshot();
    const { deps, notes, state } = setup(vault, {}, "cancel");
    expect(await new Generator().run(deps, prefilled, OUTPUT)).toEqual({ status: "cancelled" });
    expect(notes.reads).toEqual([]);
    expect(notes.lookups).toEqual([]);
    expect(state.progress).toEqual([]);
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
  });

  it("without a cancel the run reports the read and the drawing, yields, commits once and gives the same planner as a run without control", async () => {
    const vault = open();
    const { deps, state } = setup(vault);
    const outcome = await new Generator().run(deps, prefilled, OUTPUT);
    expect(outcome).toMatchObject({ status: "created", path: PDF, prefill: { tasks: 20, events: 7, excerpts: 4 } });
    expect(state.commits).toBe(1);
    const phases = new Set(state.progress.map((p) => p.phase));
    expect(phases).toEqual(new Set(["prepare", "read", "draw", "save"]));
    const reads = state.progress.filter((p) => p.phase === "read");
    expect(reads[0]?.done).toBe(0);
    expect(reads.at(-1)?.done).toBe(reads.at(-1)?.total);

    // The same run without a control: the same file, byte for byte.
    const plain = open();
    const notes = readerVaultOver(plain, readFixtureFrontmatter(READER_DIR), { unreadable: expectation.unreadable });
    const without: GenerateDeps = {
      vault: plain,
      ask: () => Promise.resolve("replace"),
      read: (range) => readVault(notes, range, expectation.settings),
      render: (req, content) => renderPlannerPdf(req, testFonts(), { now: NOW, ...(content === undefined ? {} : { content }) }),
    };
    expect(await new Generator().run(without, prefilled, OUTPUT)).toMatchObject({ status: "created", path: PDF });
    expect(Buffer.from(vault.read(PDF) as Uint8Array).equals(Buffer.from(plain.read(PDF) as Uint8Array))).toBe(true);
  });

  it("a cancel that comes in the commit is too late: the file is written, the outcome is 'created' and the PDF opens", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { deps, state } = setup(vault, { atCommit: true });
    const outcome = await new Generator().run(deps, prefilled, OUTPUT);
    expect(outcome).toMatchObject({ status: "created", path: PDF });
    expect(state.cancelled).toBe(true);
    expect(state.commits).toBe(1);
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: ["Planners", PDF], removed: [], changed: [] });
    const read = await readPdf(vault.read(PDF) as Uint8Array);
    expect(read.pages.length).toBeGreaterThan(0);
  });

  it("a cancelled run does not stop the next: the same generator makes the planner afterwards", async () => {
    const vault = open();
    const generator = new Generator();
    expect(await generator.run(setup(vault, { step: { phase: "draw", done: 2 } }).deps, prefilled, OUTPUT)).toEqual({ status: "cancelled" });
    expect(await generator.run(setup(vault).deps, prefilled, OUTPUT)).toMatchObject({ status: "created", path: PDF });
  });
});
