// One case of `npm run bench`, run by scripts/bench.mjs in a fresh Node process: bundled with the plugin's
// browser settings (scripts/esbuild-options.mjs), so it runs the code that ships (PDFKit's browser build with fflate), not the Node build
// that Vitest uses. Not part of the plugin: nothing in src/ imports it, and it is type-checked with the tests (`tsconfig.test.json`, Node types) by `npm run typecheck`.
//
// A run is the pipeline of `Generator.run` without the vault write: read the vault (prefilled cases), load the PDF part, draw and save
// through the real pacer (16 ms slice, the yield of src/yield.ts: a MessageChannel) and the real `renderPlannerPdf`.
//
//   node bench-entry.cjs <case> <warm runs> <repo root>      prints one line: BENCH_RESULT {json}
//
// Per case: one cold run (a fresh process), the warm runs, one run without a checkpoint (the bytes must be identical), one run that
// is cancelled in the middle of the drawing, and one that stops after the drawing to measure the heap (with `--expose-gc` a collection
// comes first, so it is the live heap). Timing never decides anything here: bench.mjs warns, and fails only on a functional or byte error.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createPacer, CancelledError } from "../src/core/pace";
import { addDays } from "../src/core/model/dates";
import type { PlannerContent, PlannerItem, PlannerRequest } from "../src/core/model/types";
import type { RenderStep } from "../src/render/planner-pdf";
import { plannerContentOf } from "../src/vault/placement";
import { readVault, type ReaderSettings, type ReadResult } from "../src/vault/reader";
import { fakeReaderVault, type FakeNote } from "../src/vault/test/reader-support";
import { createYield } from "../src/yield";

// In Obsidian `window` is the global object, and the plugin takes its timers from it (`window.setTimeout`). Node has none.
(globalThis as { window?: unknown }).window ??= globalThis;

/** The work budget between two yields: the plugin's (`SLICE_MS` in src/generate.ts). */
const SLICE_MS = 16;
/** A fixed creation date: the bytes of a case are then the same on every run, on every machine. */
const NOW = new Date("2026-12-06T10:00:00Z");
const now = (): number => performance.now();

/**
 * SHA-256 of the file of the reference planners, made with the browser build. Informational: see bench.mjs.
 *
 * The first values were recorded before the pacing work and proved that it changed no byte. On
 * 2026-12-08 the plugin was renamed to "Plan to Paper", and the name is in the PDF (Creator and Producer in the info
 * dictionary and CreatorTool and Producer in the XMP stream: four places, one character longer each). The only differences from
 * the old files are those four strings, the byte offsets and the two XMP lengths that follow from them, the xref table, startxref
 * and the trailer /ID (a hash of the info dictionary): checked by byte comparison of the old and the new files. So the hashes
 * below are those of the same planners under the new name. Old values: a5-year 565a7961..., a4-landscape-dotted-week fcad5669...,
 * fixture-week 31180225....
 */
const REFERENCE_SHA: Record<string, string> = {
  "a5-year": "d9c8bac06cc33243ee10863083594a13210a38c3880aa340157a8ac7fbedce8b",
  "a4-landscape-dotted-week": "8ac17196ccda541533dc80263255080e1844483f7011f2602c8068941b779980",
  "fixture-week": "88df87e0991b8fe386e3fb7149b1314fe013a78aa934fac90b2371bb70f8bf46",
};

const req = (overrides: Partial<PlannerRequest> = {}): PlannerRequest => ({
  range: { start: "2027-01-01", end: "2027-12-31" },
  templateSet: "standard",
  profile: "a5",
  orientation: "portrait",
  mode: "blank",
  locale: "en",
  weekStart: 1,
  extraPages: { kind: "lined", after: "day", count: 0 },
  leftHanded: false,
  schedule: { startHour: 7, endHour: 21 },
  dailyNoteLink: { enabled: true, vault: "Test Vault", pathFor: (date) => `Daily/${date}.md` },
  ...overrides,
});

interface FixtureExpectation {
  readonly settings: ReaderSettings;
  readonly unreadable: readonly string[];
  readonly range: { readonly start: string; readonly end: string };
}

/** What a case needs: the request, and for a prefilled case the vault to read (and how). */
interface Prepared {
  readonly request: PlannerRequest;
  readonly read?: { readonly notes: Record<string, FakeNote>; readonly unreadable: readonly string[]; readonly settings: ReaderSettings };
  /** A reader-only case draws nothing. */
  readonly readerOnly?: boolean;
  /** A planner that the case builds from the content instead of reading a vault (the dense year). */
  readonly content?: PlannerContent;
  readonly expectedPages?: number;
}

function fixture(root: string): { notes: Record<string, FakeNote>; expectation: FixtureExpectation } {
  const dir = `${root}/test/vaults/reader/`;
  const frontmatter = JSON.parse(readFileSync(`${dir}frontmatter.json`, "utf8")) as Record<string, Record<string, unknown>>;
  const paths = (readdirSync(dir, { recursive: true, encoding: "utf8" }) as string[])
    .map((path) => path.split("\\").join("/"))
    .filter((path) => path.endsWith(".md"))
    .sort();
  const notes: Record<string, FakeNote> = {};
  for (const path of paths) notes[path] = { content: readFileSync(dir + path, "utf8"), ...(frontmatter[path] === undefined ? {} : { frontmatter: frontmatter[path] }) };
  return { notes, expectation: JSON.parse(readFileSync(`${dir}expected.json`, "utf8")) as FixtureExpectation };
}

/** A vault of about `total` notes for 2027: a daily note a day (5 tasks, a 10-line excerpt) and project notes with 3 dated tasks and a property. */
function bigVault(total: number): Record<string, FakeNote> {
  const notes: Record<string, FakeNote> = {};
  let day = "2027-01-01";
  for (let i = 0; i < 365; i++) {
    const tasks = Array.from({ length: 5 }, (_, k) => `- [${k === 4 ? "x" : " "}] Daily task ${k} of ${day}${k === 1 ? " ⏫" : ""}${k === 2 ? ` 09:${String(10 + k).padStart(2, "0")} - 10:00 meeting` : ""}`);
    const excerpt = Array.from({ length: 10 }, (_, k) => `Line ${k} of the notes of ${day}, with **bold** and a [[link]] and some more words to wrap.`);
    notes[`Daily/${day}.md`] = { content: ["# " + day, "", ...tasks, "", "## Notes", ...excerpt, "", "## Other", "text"].join("\n") };
    day = addDays(day, 1);
  }
  for (let i = 0, count = 365; count < total; i++, count++) {
    const d1 = addDays("2027-01-01", (i * 7) % 365);
    const d2 = addDays("2027-01-01", (i * 13) % 365);
    const content = ["---", `due: ${d2}`, "---", `# Project note ${i}`, "", `- [ ] Task A ${i} 📅 ${d1}`, `- [ ] Task B ${i} [scheduled:: ${d2}]`, `- [x] Task C ${i} ✅ ${d1}`, "", "Some paragraph text that is not a task. ".repeat(5)].join("\n");
    notes[`Projects/p${String(i).padStart(5, "0")}.md`] = { content, frontmatter: { due: d2 } };
  }
  return notes;
}

const CASES: Record<string, (root: string) => Promise<Prepared>> = {
  "a5-year": async () => ({ request: req(), expectedPages: 431 }),
  "a4-year": async () => ({ request: req({ profile: "a4" }), expectedPages: 431 }),
  "eink-year": async () => ({ request: req({ profile: "eink-10in-3x4" }), expectedPages: 431 }),
  "a4-landscape-dotted-week": async () => ({ request: req({ profile: "a4", orientation: "landscape", leftHanded: true, extraPages: { kind: "dotted", after: "week", count: 1 } }), expectedPages: 484 }),
  "fixture-week": async (root) => {
    const { notes, expectation } = fixture(root);
    return { request: req({ range: expectation.range, mode: "prefilled" }), read: { notes, unreadable: expectation.unreadable, settings: expectation.settings }, expectedPages: 11 };
  },
  "fixture-year": async (root) => {
    const { notes, expectation } = fixture(root);
    const range = { start: "2026-01-01", end: "2026-12-31" };
    return { request: req({ range, mode: "prefilled" }), read: { notes, unreadable: expectation.unreadable, settings: expectation.settings }, expectedPages: 431 };
  },
  "dense-year": async (root) => {
    // The fixture's week copied onto every week of 2027: 1,431 items and 212 excerpts, so every day page is full.
    const { notes, expectation } = fixture(root);
    const week = plannerContentOf(await readVault(fakeReaderVault(notes, { unreadable: expectation.unreadable }), expectation.range, expectation.settings));
    const items: PlannerItem[] = [];
    const excerpts = new Map<string, string>();
    for (let k = 0; k < 53; k++) {
      const shift = 28 + 7 * k;
      for (const item of week.items) items.push({ ...item, date: addDays(item.date, shift) });
      for (const [date, excerpt] of week.excerpts) excerpts.set(addDays(date, shift), excerpt);
    }
    return { request: req({ mode: "prefilled" }), content: { items, excerpts }, expectedPages: 431 };
  },
  "reader-3500": async (root) => {
    const { expectation } = fixture(root);
    const settings: ReaderSettings = { ...expectation.settings, dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" } };
    return { request: req({ mode: "prefilled" }), read: { notes: bigVault(3500), unreadable: [], settings }, readerOnly: true };
  },
  // Only with `--extreme`: the most the dialog allows (10 extra pages after each day).
  "a5-10-dotted-per-day": async () => ({ request: req({ extraPages: { kind: "dotted", after: "day", count: 10 } }), expectedPages: 4081 }),
};

type PdfPart = { renderPlannerPdf: typeof import("../src/render/planner-pdf").renderPlannerPdf; FONT_FILES: typeof import("../src/fonts").FONT_FILES };
let pdfPart: Promise<PdfPart> | undefined;
/** The PDF part as main.ts loads it: one `import()` for the whole process, so only the cold run pays for the module evaluation. */
function loadPdfPart(): Promise<PdfPart> {
  pdfPart ??= Promise.all([import("../src/render/planner-pdf"), import("../src/fonts")]).then(([render, fonts]) => ({ renderPlannerPdf: render.renderPlannerPdf, FONT_FILES: fonts.FONT_FILES }));
  return pdfPart;
}

/** Raised at the first save step of a heap run, to stop there. */
class StopHere extends Error {}

type Mode = "measure" | "cancel" | "heap";

interface Metrics {
  totalMs: number;
  readMs: number;
  importMs: number;
  prepareMs: number;
  drawMs: number;
  saveMs: number;
  yields: number;
  longestMs: number;
  longestAt: string;
  /** The longest time between two progress reports (the run's start and end count as reports): what the person watching sees. */
  gapMs: number;
  pages: number;
  bytes: number;
  sha256: string;
  notes: number;
  items: number;
}
type Outcome =
  | { kind: "done"; metrics: Metrics }
  | { kind: "cancelled"; latencyMs: number }
  | { kind: "completed-uncancelled" }
  | { kind: "heap"; heapMB: number; collected: boolean };

async function runOnce(prep: Prepared, mode: Mode, checkpointed = true): Promise<Outcome> {
  const yielder = createYield();
  try {
    const reports: number[] = [];
    const report = (): void => void reports.push(now());
    let cancelled = false;
    /** When the simulated Cancel click arrived (it is handled at the next yield, like a click between two tasks). */
    let arrivedAt: number | undefined;
    let pending = false;
    const arrive = (): void => {
      if (arrivedAt === undefined) {
        arrivedAt = now();
        pending = true;
      }
    };
    const yieldNow = async (): Promise<void> => {
      await yielder.yieldNow();
      if (pending) {
        pending = false;
        cancelled = true;
      }
    };

    // The longest stretch of work that the pacer does not see: the reading (it slices its own work) and the import.
    let yields = 0;
    let longestMs = 0;
    let longestAt = "";
    const note = (ms: number, at: string): void => {
      if (ms > longestMs) {
        longestMs = ms;
        longestAt = at;
      }
    };

    const t0 = now();
    report(); // the run's first report: "Preparing the planner"
    let result: ReadResult | undefined;
    let content = prep.content;
    let readMs = 0;
    let notes = 0;
    if (prep.read !== undefined) {
      const vault = fakeReaderVault(prep.read.notes, { unreadable: prep.read.unreadable });
      const range = prep.request.range;
      let stretchStart = now();
      let where = "read 0/0";
      result = await readVault(vault, range, prep.read.settings, {
        isCancelled: () => cancelled,
        onProgress: (done, total) => {
          report();
          where = `read ${done}/${total}`;
          if (mode === "cancel" && prep.readerOnly === true && done * 2 >= total) arrive();
        },
        yieldNow: async () => {
          note(now() - stretchStart, where);
          yields++;
          await yieldNow();
          stretchStart = now();
        },
        now,
      });
      note(now() - stretchStart, where);
      if (result.cancelled) return { kind: "cancelled", latencyMs: now() - (arrivedAt ?? now()) };
      content = plannerContentOf(result);
      notes = result.counts.notes;
      readMs = now() - t0;
    }
    if (prep.readerOnly === true) {
      const end = now();
      reports.push(end);
      return { kind: "done", metrics: finish({ prep, t0, end, readMs, importMs: 0, prepareMs: 0, drawMs: 0, saveMs: 0, yields, longestMs, longestAt, reports, pages: 0, bytes: new Uint8Array(0), notes, items: content?.items.length ?? 0 }) };
    }

    const tImport = now();
    const part = await loadPdfPart();
    const importMs = now() - tImport;
    note(importMs, "import of the PDF part"); // a task of its own in the plugin (the prefetch), but a long one when it is cold

    if (!checkpointed) {
      const rendered = await part.renderPlannerPdf(prep.request, part.FONT_FILES, { now: NOW, ...(content === undefined ? {} : { content }) });
      return { kind: "done", metrics: finish({ prep, t0, end: now(), readMs, importMs, prepareMs: 0, drawMs: 0, saveMs: 0, yields: 0, longestMs: 0, longestAt: "", reports, pages: rendered.pages, bytes: rendered.bytes, notes, items: content?.items.length ?? 0 }) };
    }

    const pacer = createPacer<RenderStep>({ now, yieldNow, sliceMs: SLICE_MS, isCancelled: () => cancelled, onProgress: report });
    const tRender = now();
    let tPrepared: number | undefined;
    let tSave: number | undefined;
    let heap: { heapMB: number; collected: boolean } | undefined;
    const checkpoint = (step: RenderStep): Promise<void> | undefined => {
      const t = now();
      if (step.phase === "prepare") tPrepared = t;
      if (step.phase === "draw" && mode === "cancel" && step.done * 2 >= step.total) arrive();
      if (step.phase === "save" && tSave === undefined) {
        tSave = t;
        if (mode === "heap") {
          const gc = (globalThis as { gc?: () => void }).gc;
          gc?.();
          heap = { heapMB: process.memoryUsage().heapUsed / 1048576, collected: gc !== undefined };
          throw new StopHere();
        }
      }
      return pacer.checkpoint(step);
    };

    let rendered: Awaited<ReturnType<PdfPart["renderPlannerPdf"]>>;
    try {
      rendered = await part.renderPlannerPdf(prep.request, part.FONT_FILES, { now: NOW, ...(content === undefined ? {} : { content }), checkpoint });
    } catch (error) {
      if (error instanceof StopHere && heap !== undefined) return { kind: "heap", ...heap };
      if (error instanceof CancelledError) return { kind: "cancelled", latencyMs: now() - (arrivedAt ?? now()) };
      throw error;
    }
    pacer.finish();
    const end = now();
    reports.push(end);
    if (mode === "cancel") return { kind: "completed-uncancelled" };
    note(pacer.stats.longestMs, pacer.stats.longestAt);
    const metrics = finish({
      prep,
      t0,
      end,
      readMs,
      importMs,
      prepareMs: (tPrepared ?? tRender) - tRender,
      drawMs: (tSave ?? end) - (tPrepared ?? tRender),
      saveMs: tSave === undefined ? 0 : end - tSave,
      yields: yields + pacer.stats.yields,
      longestMs,
      longestAt,
      reports,
      pages: rendered.pages,
      bytes: rendered.bytes,
      notes,
      items: content?.items.length ?? 0,
    });
    return { kind: "done", metrics };
  } finally {
    yielder.close();
  }
}

interface FinishInput {
  prep: Prepared;
  t0: number;
  end: number;
  readMs: number;
  importMs: number;
  prepareMs: number;
  drawMs: number;
  saveMs: number;
  yields: number;
  longestMs: number;
  longestAt: string;
  reports: number[];
  pages: number;
  bytes: Uint8Array;
  notes: number;
  items: number;
}
function finish(input: FinishInput): Metrics {
  let gapMs = 0;
  for (let i = 1; i < input.reports.length; i++) gapMs = Math.max(gapMs, (input.reports[i] ?? 0) - (input.reports[i - 1] ?? 0));
  return {
    totalMs: input.end - input.t0,
    readMs: input.readMs,
    importMs: input.importMs,
    prepareMs: input.prepareMs,
    drawMs: input.drawMs,
    saveMs: input.saveMs,
    yields: input.yields,
    longestMs: input.longestMs,
    longestAt: input.longestAt,
    gapMs,
    pages: input.pages,
    bytes: input.bytes.length,
    sha256: input.bytes.length === 0 ? "" : createHash("sha256").update(input.bytes).digest("hex"),
    notes: input.notes,
    items: input.items,
  };
}

async function main(): Promise<void> {
  const [name = "", runsText = "2", root = "."] = process.argv.slice(2);
  const make = CASES[name];
  if (make === undefined) throw new Error(`unknown case: ${name}`);
  const warmRuns = Math.max(0, Number(runsText));
  const prep = await make(root);
  const problems: string[] = [];

  const measured: Metrics[] = [];
  for (let i = 0; i <= warmRuns; i++) {
    const outcome = await runOnce(prep, "measure");
    if (outcome.kind !== "done") throw new Error(`a run did not finish: ${outcome.kind}`);
    measured.push(outcome.metrics);
  }
  const cold = measured[0] as Metrics;

  let identical: boolean | null = null;
  let referenceMatches: boolean | null = null;
  let cancel: { latencyMs: number } | { skipped: string } | undefined;
  let heapMB: number | undefined;
  let heapCollected = false;

  if (prep.readerOnly !== true) {
    if (prep.expectedPages !== undefined && cold.pages !== prep.expectedPages) problems.push(`expected ${prep.expectedPages} pages, got ${cold.pages}`);
    // The same planner without a checkpoint: the bytes must not depend on the pacing.
    const plain = await runOnce(prep, "measure", false);
    if (plain.kind !== "done") throw new Error("the run without a checkpoint did not finish");
    identical = measured.every((run) => run.sha256 === plain.metrics.sha256);
    if (!identical) problems.push(`the bytes with a checkpoint differ from the bytes without one (${cold.sha256} against ${plain.metrics.sha256})`);
    const reference = REFERENCE_SHA[name];
    if (reference !== undefined) referenceMatches = cold.sha256 === reference;
  }

  // Cancel in the middle of the drawing (or the reading): how long until the run stops.
  const cancelled = await runOnce(prep, "cancel");
  if (cancelled.kind === "cancelled") cancel = { latencyMs: cancelled.latencyMs };
  else if ((prep.expectedPages ?? 0) >= 100 || prep.readerOnly === true) problems.push("a cancel in the middle of the run did not stop it");
  else cancel = { skipped: "the run is too short to yield after the middle" };

  if (prep.readerOnly !== true) {
    const heap = await runOnce(prep, "heap");
    if (heap.kind === "heap") {
      heapMB = heap.heapMB;
      heapCollected = heap.collected;
    }
  }

  console.log("BENCH_RESULT " + JSON.stringify({ name, runs: measured, identical, referenceSha: REFERENCE_SHA[name] ?? null, referenceMatches, cancel, heapMB, heapCollected, problems }));
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.log("BENCH_RESULT " + JSON.stringify({ name: process.argv[2], problems: [`exception: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`] }));
    process.exit(0);
  },
);
