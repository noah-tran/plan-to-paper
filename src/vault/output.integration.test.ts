// The rule: "The plugin creates, changes or deletes no file other than the PDF output. Check: a file system snapshot of a test
// vault before and after generation differs only by the output file."
//
// Each case below takes a snapshot of a small vault (notes, a nested folder, a binary attachment and a planner PDF that is
// already there: every path with a hash of its content and its modification time), runs plan, resolve and write like the
// create dialog will, and compares a snapshot taken afterwards. The same cases run against an in-memory vault and against a
// real temporary directory on disk through node:fs, so the snapshot is also a file system snapshot.
import { afterEach, describe, expect, it } from "vitest";
import { strings } from "../core/i18n";
import { OutputError, planOutput, resolveConflict, writeOutput, type ConflictChoice, type OutputPlan, type OutputVault } from "./output";
import type { OutputValues } from "./output-path";
import { diffSnapshots, directoryVault, memoryVault, recording, type Snapshot, type TestVault } from "./test-support";

const text = strings();
const values: OutputValues = { start: "2027-01-01", end: "2027-12-31", profile: "a5", orientation: "portrait", kind: "year" };
const EXISTING = "Planners/planner-2027-01-01_2027-12-31-a5.pdf";
const KEEP_BOTH = "Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf";
const pdf = (label: string): Uint8Array => new TextEncoder().encode(`%PDF-1.7 ${label}`);
const settings = (folder: string) => ({ folder, fileNamePattern: "planner-{start}_{end}-{profile}" });

/** A vault like a user's: notes, a nested folder, a binary attachment, a PDF that was made before, and an empty folder. */
function seeded(make: () => TestVault): TestVault {
  const vault = make();
  vault.seed("Daily/2026-12-07.md", "- [ ] call back 📅 2026-12-07\n");
  vault.seed("Projects/Alpha/plan.md", "# Alpha\n", 1_690_000_000_000);
  vault.seed("Projects/Alpha/Notes/ideas.md", "ideas\n", 1_690_000_001_000);
  vault.seed("Attachments/photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x01]));
  vault.seed("Home.md", "welcome\n", 1_680_000_000_000);
  vault.seed(EXISTING, pdf("the old planner"), 1_700_000_000_000);
  vault.seed("Planners/planner-2026-01-01_2026-12-31-a5.pdf", pdf("last year"), 1_650_000_000_000);
  return vault;
}

/** The user's side of the dialog: plan, ask (with a fixed answer), resolve, and write. Writes nothing until the choice is made. */
async function run(vault: OutputVault, folder: string, choice: ConflictChoice, asked: OutputPlan[] = [], request: OutputValues = values) {
  const plan = await planOutput(vault, settings(folder), request);
  asked.push(plan);
  const target = resolveConflict(plan, plan.exists ? choice : "replace");
  return target === null ? null : writeOutput(vault, target, pdf("the new planner"));
}

const backends: readonly (readonly [string, () => TestVault])[] = [
  ["in-memory vault", memoryVault],
  ["real directory", directoryVault],
];

describe.each(backends)("No other writes: the snapshot differs only by the output file (%s)", (_name, make) => {
  const opened: TestVault[] = [];
  const open = (): TestVault => {
    const vault = seeded(make);
    opened.push(vault);
    return vault;
  };
  afterEach(() => {
    for (const vault of opened.splice(0)) vault.dispose();
  });

  const diff = (before: Snapshot, vault: TestVault) => diffSnapshots(before, vault.snapshot());

  it("has the vault that the other cases assume", () => {
    const vault = open();
    const snapshot = vault.snapshot();
    expect([...snapshot.keys()].sort()).toEqual([
      "Attachments",
      "Attachments/photo.png",
      "Daily",
      "Daily/2026-12-07.md",
      "Home.md",
      "Planners",
      "Planners/planner-2026-01-01_2026-12-31-a5.pdf",
      EXISTING,
      "Projects",
      "Projects/Alpha",
      "Projects/Alpha/Notes",
      "Projects/Alpha/Notes/ideas.md",
      "Projects/Alpha/plan.md",
    ]);
  });

  it("a new file in a missing nested folder: only the folders and the file are added", async () => {
    const vault = open();
    const before = vault.snapshot();
    const result = await run(vault, "Exports/2027/Planners", "replace");
    expect(result).toEqual({
      path: "Exports/2027/Planners/planner-2027-01-01_2027-12-31-a5.pdf",
      mode: "create",
      createdFolders: ["Exports", "Exports/2027", "Exports/2027/Planners"],
      changedSincePlan: false,
    });
    expect(diff(before, vault)).toEqual({
      added: ["Exports", "Exports/2027", "Exports/2027/Planners", "Exports/2027/Planners/planner-2027-01-01_2027-12-31-a5.pdf"],
      removed: [],
      changed: [],
    });
    expect(new TextDecoder().decode(vault.read(result!.path) as Uint8Array)).toBe("%PDF-1.7 the new planner");
  });

  it("a new file in a folder that exists: only the file is added", async () => {
    const vault = open();
    const before = vault.snapshot();
    // The planner of 2027 is there; the one of 2028 is new.
    const result = await run(vault, "Planners", "replace", [], { ...values, start: "2028-01-01", end: "2028-12-31" });
    expect(result).toEqual({ path: "Planners/planner-2028-01-01_2028-12-31-a5.pdf", mode: "create", createdFolders: [], changedSincePlan: false });
    expect(diff(before, vault)).toEqual({ added: [result!.path], removed: [], changed: [] });
  });

  it("a file in the vault root: only the file is added", async () => {
    const vault = open();
    const before = vault.snapshot();
    await run(vault, "", "replace");
    expect(diff(before, vault)).toEqual({ added: ["planner-2027-01-01_2027-12-31-a5.pdf"], removed: [], changed: [] });
  });

  it("Replace: only the existing PDF changes, and it has the new content and a new modification time", async () => {
    const vault = open();
    const before = vault.snapshot();
    const asked: OutputPlan[] = [];
    const result = await run(vault, "Planners", "replace", asked);
    expect(asked[0]).toMatchObject({ exists: true, existing: { mtime: before.get(EXISTING)!.mtime } });
    expect(result).toEqual({ path: EXISTING, mode: "replace", createdFolders: [], changedSincePlan: false });
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [EXISTING] });
    expect(new TextDecoder().decode(vault.read(EXISTING) as Uint8Array)).toBe("%PDF-1.7 the new planner");
  });

  it("Keep both: only a new file named (2) is added, and the old PDF is untouched", async () => {
    const vault = open();
    const before = vault.snapshot();
    const result = await run(vault, "Planners", "keepBoth");
    expect(result).toEqual({ path: KEEP_BOTH, mode: "create", createdFolders: [], changedSincePlan: false });
    expect(diff(before, vault)).toEqual({ added: [KEEP_BOTH], removed: [], changed: [] });
    expect(new TextDecoder().decode(vault.read(EXISTING) as Uint8Array)).toBe("%PDF-1.7 the old planner");
  });

  it("Keep both twice: the second copy is (3), nothing before it changes", async () => {
    const vault = open();
    await run(vault, "Planners", "keepBoth");
    const between = vault.snapshot();
    const result = await run(vault, "Planners", "keepBoth");
    expect(result?.path).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (3).pdf");
    expect(diff(between, vault)).toEqual({ added: [result!.path], removed: [], changed: [] });
  });

  it("Cancel: nothing changes, and nothing was written before the choice", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { vault: spy, writes } = recording(vault);
    const plan = await planOutput(spy, settings("Planners"), values);
    // The dialog is open: the file exists and the user has not chosen yet.
    expect(plan.exists).toBe(true);
    expect(writes).toEqual([]);
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [] });
    expect(resolveConflict(plan, "cancel")).toBeNull();
    expect(writes).toEqual([]);
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [] });
  });

  it("Cancel for a path with missing folders makes none of them", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { vault: spy, writes } = recording(vault);
    const plan = await planOutput(spy, settings("Exports/2027"), values);
    expect(plan.missingFolders).toEqual(["Exports", "Exports/2027"]);
    expect(resolveConflict(plan, "cancel")).toBeNull();
    expect(writes).toEqual([]);
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [] });
  });

  it("a file where a folder must be: an error, and nothing changes", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { vault: spy, writes } = recording(vault);
    // Projects/Alpha/plan.md is a note; the output folder runs through it.
    const planError = await planOutput(spy, settings("Projects/Alpha/plan.md/out"), values).catch((error: unknown) => error);
    expect(planError).toBeInstanceOf(OutputError);
    expect((planError as OutputError).code).toBe("folder-is-file");
    expect((planError as OutputError).message).toBe(text.ui("outputFolderIsFile", { folder: "Projects/Alpha/plan.md" }));
    // The same through a hand-made target, as if the vault changed after the plan.
    const writeError = await writeOutput(spy, { path: "Projects/Alpha/plan.md/out/x.pdf", mode: "create" }, pdf("x")).catch((error: unknown) => error);
    expect((writeError as OutputError).code).toBe("folder-is-file");
    expect(writes).toEqual([]);
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [] });
  });

  it("a write that fails (a full disk): the error carries the system message, no file appears and no file changes; only the new folders stay", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { vault: spy } = recording(vault, { createBinary: "ENOSPC: no space left on device, write" });
    const error = await run(spy, "Exports/2027", "replace").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OutputError);
    expect((error as OutputError).code).toBe("write-failed");
    expect((error as OutputError).message).toContain("ENOSPC: no space left on device, write");
    expect((error as OutputError).createdFolders).toEqual(["Exports", "Exports/2027"]);
    // The decision: empty folders that were made before the failure stay (see the header of output.ts). The PDF is not there.
    expect(diff(before, vault)).toEqual({ added: ["Exports", "Exports/2027"], removed: [], changed: [] });
  });

  it("a write that fails in a folder that exists: nothing at all changes", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { vault: spy } = recording(vault, { createBinary: "EACCES: permission denied" });
    const error = await run(spy, "Planners", "keepBoth").catch((caught: unknown) => caught);
    expect((error as OutputError).code).toBe("write-failed");
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [] });
  });

  it("a replace that fails: the old PDF is untouched", async () => {
    const vault = open();
    const before = vault.snapshot();
    const { vault: spy } = recording(vault, { modifyBinary: "EACCES: permission denied" });
    const error = await run(spy, "Planners", "replace").catch((caught: unknown) => caught);
    expect((error as OutputError).code).toBe("write-failed");
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [] });
  });

  it("Replace of a file that changed while the planner was drawn: the newer file is kept, the planner is added as (2), nothing else changes", async () => {
    const vault = open();
    const asked: OutputPlan[] = [];
    const plan = await planOutput(vault, settings("Planners"), values);
    asked.push(plan);
    const target = resolveConflict(plan, "replace")!;
    expect(target).toMatchObject({ mode: "replace", expectedMtime: plan.existing!.mtime });
    // The user agreed in the dialog; then, while the pages were drawn, a sync tool brought in a newer version of the file.
    vault.seed(EXISTING, pdf("newer, from sync"), 1_700_000_009_000);
    const between = vault.snapshot();
    const { vault: spy, writes } = recording(vault);
    const result = await writeOutput(spy, target, pdf("the new planner"));
    expect(result).toEqual({ path: KEEP_BOTH, mode: "create", createdFolders: [], changedSincePlan: true });
    expect(writes).toEqual([`createBinary ${KEEP_BOTH}`]); // no modifyBinary
    expect(diff(between, vault)).toEqual({ added: [KEEP_BOTH], removed: [], changed: [] });
    expect(new TextDecoder().decode(vault.read(EXISTING) as Uint8Array)).toBe("%PDF-1.7 newer, from sync");
    expect(new TextDecoder().decode(vault.read(KEEP_BOTH) as Uint8Array)).toBe("%PDF-1.7 the new planner");
  });

  it("Replace of the file that the user agreed to replace, untouched since: it is replaced", async () => {
    const vault = open();
    const plan = await planOutput(vault, settings("Planners"), values);
    const before = vault.snapshot();
    const result = await writeOutput(vault, resolveConflict(plan, "replace")!, pdf("the new planner"));
    expect(result).toEqual({ path: EXISTING, mode: "replace", createdFolders: [], changedSincePlan: false });
    expect(diff(before, vault)).toEqual({ added: [], removed: [], changed: [EXISTING] });
  });

  it("a file that appears after the plan is never replaced by a Keep both or create write", async () => {
    const vault = open();
    const plan = await planOutput(vault, settings("Exports"), values);
    const target = resolveConflict(plan, "replace")!;
    expect(target.mode).toBe("create");
    // Between the dialog and the write the user's sync tool brings in a file of that name.
    vault.seed("Exports/planner-2027-01-01_2027-12-31-a5.pdf", pdf("from sync"), 1_700_000_005_000);
    const between = vault.snapshot();
    const result = await writeOutput(vault, target, pdf("the new planner"));
    expect(result.path).toBe("Exports/planner-2027-01-01_2027-12-31-a5 (2).pdf");
    expect(diff(between, vault)).toEqual({ added: [result.path], removed: [], changed: [] });
  });

  it("never deletes: no vault call of the writer is a remove, and no cases above removed a path", async () => {
    // The interface has no delete: the writer cannot remove anything. This pins that to the type.
    const vault = open();
    const { vault: spy } = recording(vault);
    expect(Object.keys(spy).sort()).toEqual(["createBinary", "createFolder", "modifyBinary", "stat"]);
  });
});
