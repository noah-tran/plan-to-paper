// The rule for a prefilled planner: "The plugin creates, changes or deletes no file other than the PDF output. Check: a file system
// snapshot of a test vault before and after generation differs only by the output file.".
//
// The vault is the fixture vault test/vaults/reader/ seeded into a test vault, once as the in-memory vault and once as a real directory
// of the system's temporary folder. The reader reads it through `readerVaultOver` (which can only list, look up and read), the planner
// is drawn with the real PDFKit adapter, and the file is written with the real writer. A snapshot (every path with a hash of its
// content and its modification time) before and after must differ only by the output folder and the PDF in it, with an existing PDF
// that the user keeps ("Keep both") left alone too.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { request } from "./core/model/test-support";
import { Generator, reportOf, type GenerateDeps } from "./generate";
import { renderPlannerPdf } from "./render/planner-pdf";
import { readPdf, testFonts } from "./pdf/test-support";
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

const backends: readonly (readonly [string, () => TestVault])[] = [
  ["in-memory vault", memoryVault],
  ["real directory", directoryVault],
];

describe.each(backends)("No other writes for a prefilled planner: the snapshot differs only by the output file (%s)", (_name, make) => {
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

  /** The real run of the plugin over a test vault: the reader over the vault, the real drawing, the real writer. */
  function setup(vault: TestVault, answer: "replace" | "keepBoth" | "cancel" = "cancel") {
    const notes = readerVaultOver(vault, readFixtureFrontmatter(READER_DIR), { unreadable: expectation.unreadable });
    const deps: GenerateDeps = {
      vault,
      ask: () => Promise.resolve(answer),
      read: (range) => readVault(notes, range, expectation.settings),
      render: (req, content) => renderPlannerPdf(req, testFonts(), { now: new Date("2026-12-06T10:00:00Z"), ...(content === undefined ? {} : { content }) }),
    };
    return { deps, notes };
  }
  const prefilled = request({ range: expectation.range, mode: "prefilled", dailyNoteLink: { enabled: true, vault: "Test Vault", pathFor: (date) => `Daily/${date}.md` } });

  it("has the vault that the other cases assume", () => {
    const vault = open();
    const paths = [...vault.snapshot().keys()];
    expect(paths).toEqual(expect.arrayContaining(["Daily/2026-12-05.md", "People/Alice Example.md", "Unreadable/Locked.md", "Plain.md"]));
    expect(paths.some((path) => path.endsWith(".pdf"))).toBe(false);
  });

  it("adds the output folder and the PDF, and changes nothing else; the PDF holds what the vault had", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { deps, notes } = setup(vault);
    const outcome = await new Generator().run(deps, prefilled, OUTPUT);

    expect(outcome.status).toBe("created");
    if (outcome.status !== "created") return;
    // The counts of the fixture: 20 tasks (18 open, 2 done), 1 event and 6 date items, 4 excerpts, 3 notes skipped.
    expect(outcome.path).toBe(PDF);
    expect(outcome.prefill).toMatchObject({ tasks: 20, events: 7, excerpts: 4 });
    expect(outcome.prefill?.skipped.map((note) => note.path)).toEqual(["Daily/2026-12-09.md", "Notes/Broken frontmatter.md", "Unreadable/Locked.md"]);
    expect(outcome.fallbacks).toBeUndefined();
    expect(reportOf(outcome, false).message).toBe(`Planner created: ${outcome.pages} pages. Placed 20 tasks and 7 events. 3 notes skipped. Created the folder Planners.`);
    expect(reportOf(outcome, false).details).toHaveLength(3);

    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: ["Planners", PDF], removed: [], changed: [] });
    // The reader asked for text and metadata of notes only, never of the output.
    expect(notes.reads.every((path) => path.endsWith(".md"))).toBe(true);

    const bytes = vault.read(PDF);
    expect(bytes).not.toBeNull();
    const read = await readPdf(bytes as Uint8Array);
    expect(read.pages).toHaveLength(outcome.pages);
    const lines = read.pages.flatMap((page) => page.lines);
    // A timed task, an event, a date item and an excerpt line, each on the page of its day.
    expect(lines).toContain("09:30 Standup with the Launch team");
    expect(lines).toContain("09:30 Dentist");
    expect(lines).toContain("Alice Example");
    expect(lines.join(" ")).toContain("Went for a walk and read the plan.");
  });

  it("Keep both: the PDF that was there is untouched and one more PDF is added", async () => {
    const vault = open();
    vault.seed(PDF, "%PDF-1.7 the old planner", 1_650_000_000_000);
    const before = vault.snapshot();
    const { deps } = setup(vault, "keepBoth");
    const outcome = await new Generator().run(deps, prefilled, OUTPUT);
    expect(outcome).toMatchObject({ status: "created", path: "Planners/planner-2026-12-05_2026-12-11-a5 (2).pdf", prefill: { tasks: 20, events: 7, excerpts: 4 } });
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: ["Planners/planner-2026-12-05_2026-12-11-a5 (2).pdf"], removed: [], changed: [] });
  });

  it("Replace: only the PDF changes", async () => {
    const vault = open();
    vault.seed(PDF, "%PDF-1.7 the old planner", 1_650_000_000_000);
    const before = vault.snapshot();
    const { deps } = setup(vault, "replace");
    expect(await new Generator().run(deps, prefilled, OUTPUT)).toMatchObject({ status: "created", path: PDF });
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: [], removed: [], changed: [PDF] });
  });

  it("Cancel: the vault is not read, drawn or written", async () => {
    const vault = open();
    vault.seed(PDF, "%PDF-1.7 the old planner", 1_650_000_000_000);
    const before = vault.snapshot();
    const { deps, notes } = setup(vault, "cancel");
    expect(await new Generator().run(deps, prefilled, OUTPUT)).toEqual({ status: "cancelled" });
    expect(notes.reads).toEqual([]);
    expect(notes.lookups).toEqual([]);
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: [], removed: [], changed: [] });
  });

  it("a blank planner over the same vault never reads it, and also adds only the PDF", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { deps, notes } = setup(vault);
    const outcome = await new Generator().run(deps, { ...prefilled, mode: "blank" }, OUTPUT);
    expect(outcome).toMatchObject({ status: "created", path: PDF });
    expect(outcome.status === "created" && outcome.prefill).toBeFalsy();
    expect(notes.reads).toEqual([]);
    expect(notes.lookups).toEqual([]);
    expect(diffSnapshots(before, vault.snapshot())).toEqual({ added: ["Planners", PDF], removed: [], changed: [] });
  });
});
