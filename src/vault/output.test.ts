// The output writer, against an in-memory vault: the plan, the user's choice, and the write with its failures.
// The no-other-writes test, which compares snapshots of a whole vault, is src/vault/output.integration.test.ts.
import { describe, expect, it } from "vitest";
import { strings } from "../core/i18n";
import { exactArrayBuffer, OutputError, planOutput, resolveConflict, writeOutput, type OutputPlan, type OutputTarget } from "./output";
import type { OutputValues } from "./output-path";
import { memoryVault, recording } from "./test/support";

const text = strings();
const values: OutputValues = { start: "2027-01-01", end: "2027-12-31", profile: "a5", orientation: "portrait", kind: "year" };
const settings = { folder: "Planners", fileNamePattern: "planner-{start}_{end}-{profile}" };
const PATH = "Planners/planner-2027-01-01_2027-12-31-a5.pdf";
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const decode = (b: Uint8Array | null): string | null => (b === null ? null : new TextDecoder().decode(b));

async function failure(run: () => Promise<unknown>): Promise<OutputError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(OutputError);
    return error as OutputError;
  }
  throw new Error("expected an OutputError");
}

describe("planOutput", () => {
  it("plans a new file in a folder that is missing, and writes nothing", async () => {
    const vault = memoryVault();
    const { vault: spy, writes } = recording(vault);
    const plan = await planOutput(spy, { folder: "Exports/2027/Planners", fileNamePattern: "p-{start}" }, values);
    expect(plan).toEqual({
      path: "Exports/2027/Planners/p-2027-01-01.pdf",
      exists: false,
      missingFolders: ["Exports", "Exports/2027", "Exports/2027/Planners"],
      droppedTokens: [],
    });
    expect(writes).toEqual([]);
    expect(vault.snapshot().size).toBe(0);
  });

  it("lists only the folders that are missing", async () => {
    const vault = memoryVault();
    vault.seed("Exports/old.md", "x");
    const plan = await planOutput(vault, { folder: "Exports/2027", fileNamePattern: "p" }, values);
    expect(plan.missingFolders).toEqual(["Exports/2027"]);
    expect((await planOutput(vault, { folder: "Exports", fileNamePattern: "p" }, values)).missingFolders).toEqual([]);
    expect((await planOutput(vault, { folder: "", fileNamePattern: "p" }, values)).missingFolders).toEqual([]);
  });

  it("finds the file that is in the way, with its modification time and the Keep both name", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", 1_750_000_000_000);
    const plan = await planOutput(vault, settings, values);
    expect(plan).toEqual({
      path: PATH,
      exists: true,
      existing: { mtime: 1_750_000_000_000 },
      missingFolders: [],
      keepBothPath: "Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf",
      droppedTokens: [],
    });
  });

  it("offers the first free Keep both name", async () => {
    const vault = memoryVault();
    for (const name of ["", " (2)", " (3)"]) vault.seed(`Planners/planner-2027-01-01_2027-12-31-a5${name}.pdf`, "old");
    const plan = await planOutput(vault, settings, values);
    expect(plan.keepBothPath).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (4).pdf");
  });

  it("reports the tokens that were left out", async () => {
    const plan = await planOutput(memoryVault(), { folder: "", fileNamePattern: "plan-{kind}-{start}" }, { ...values, kind: undefined });
    expect(plan).toMatchObject({ path: "plan-2027-01-01.pdf", droppedTokens: ["kind"] });
  });

  it("throws when a file has the name of a folder of the path, naming the folder", async () => {
    const vault = memoryVault();
    vault.seed("Planners", "a note without an ending");
    const error = await failure(() => planOutput(vault, settings, values));
    expect(error.code).toBe("folder-is-file");
    expect(error.message).toBe(text.ui("outputFolderIsFile", { folder: "Planners" }));
    const deeper = memoryVault();
    deeper.seed("A/B", "file");
    expect((await failure(() => planOutput(deeper, { folder: "A/B/C", fileNamePattern: "p" }, values))).message).toBe(text.ui("outputFolderIsFile", { folder: "A/B" }));
  });

  it("throws when a folder has the name of the file", async () => {
    const vault = memoryVault();
    vault.seed(`${PATH}/inside.md`, "x");
    const error = await failure(() => planOutput(vault, settings, values));
    expect(error.code).toBe("path-is-folder");
    expect(error.message).toBe(text.ui("outputPathIsFolder", { path: PATH }));
  });

  it("throws the error of the path when the settings give none", async () => {
    const error = await failure(() => planOutput(memoryVault(), { folder: "../x", fileNamePattern: "p" }, values));
    expect(error.code).toBe("path-invalid");
  });
});

describe("resolveConflict", () => {
  const free: OutputPlan = { path: PATH, exists: false, missingFolders: [], droppedTokens: [] };
  const taken: OutputPlan = {
    path: PATH,
    exists: true,
    existing: { mtime: 1 },
    missingFolders: [],
    droppedTokens: [],
    keepBothPath: "Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf",
  };

  it("turns the three choices into a target, or null, and does nothing else", () => {
    expect(resolveConflict(taken, "replace")).toEqual({ path: PATH, mode: "replace", expectedMtime: 1 });
    expect(resolveConflict(taken, "keepBoth")).toEqual({ path: taken.keepBothPath, mode: "create", basePath: PATH });
    expect(resolveConflict(taken, "cancel")).toBeNull();
  });

  it("has nothing to decide when the file is free: the choices create it, and only Cancel stops", () => {
    expect(resolveConflict(free, "replace")).toEqual({ path: PATH, mode: "create" });
    expect(resolveConflict(free, "keepBoth")).toEqual({ path: PATH, mode: "create" });
    expect(resolveConflict(free, "cancel")).toBeNull();
  });
});

describe("writeOutput", () => {
  it("creates the missing folders one at a time, outermost first, and then the file", async () => {
    const vault = memoryVault();
    const { vault: spy, writes } = recording(vault);
    const result = await writeOutput(spy, { path: "A/B/C/x.pdf", mode: "create" }, bytes("pdf"));
    expect(result).toEqual({ path: "A/B/C/x.pdf", mode: "create", createdFolders: ["A", "A/B", "A/B/C"], changedSincePlan: false });
    expect(writes).toEqual(["createFolder A", "createFolder A/B", "createFolder A/B/C", "createBinary A/B/C/x.pdf"]);
    expect(decode(vault.read("A/B/C/x.pdf"))).toBe("pdf");
  });

  it("creates only the folders that are missing, and none for a file in the vault root", async () => {
    const vault = memoryVault();
    vault.seed("A/note.md", "x");
    expect((await writeOutput(vault, { path: "A/B/x.pdf", mode: "create" }, bytes("1"))).createdFolders).toEqual(["A/B"]);
    expect(await writeOutput(vault, { path: "root.pdf", mode: "create" }, bytes("2"))).toEqual({ path: "root.pdf", mode: "create", createdFolders: [], changedSincePlan: false });
    expect((await writeOutput(vault, { path: "A/B/y.pdf", mode: "create" }, bytes("3"))).createdFolders).toEqual([]);
  });

  it("replaces the content of a file when the target says replace", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old");
    const { vault: spy, writes } = recording(vault);
    const result = await writeOutput(spy, { path: PATH, mode: "replace" }, bytes("new"));
    expect(result).toEqual({ path: PATH, mode: "replace", createdFolders: [], changedSincePlan: false });
    expect(writes).toEqual([`modifyBinary ${PATH}`]);
    expect(decode(vault.read(PATH))).toBe("new");
  });

  it("creates the file when a replace finds it gone", async () => {
    const vault = memoryVault();
    const result = await writeOutput(vault, { path: PATH, mode: "replace" }, bytes("new"));
    expect(result).toMatchObject({ path: PATH, mode: "create", createdFolders: ["Planners"] });
    expect(decode(vault.read(PATH))).toBe("new");
  });

  it("never overwrites a file that appeared after the plan: it takes the next free Keep both name", async () => {
    const vault = memoryVault();
    const plan = await planOutput(vault, settings, values);
    const target = resolveConflict(plan, "keepBoth") as OutputTarget;
    // Between the plan and the write, another process makes the file, and a copy named (2).
    vault.seed(PATH, "someone else's", 1_700_000_000_001);
    vault.seed("Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf", "and its copy", 1_700_000_000_002);
    const result = await writeOutput(vault, target, bytes("mine"));
    expect(result.path).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (3).pdf");
    expect(result.mode).toBe("create");
    expect(decode(vault.read(PATH))).toBe("someone else's");
    expect(decode(vault.read("Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf"))).toBe("and its copy");
    expect(decode(vault.read(result.path))).toBe("mine");
  });

  it("uses the next free name when the create itself fails because the name was taken in the last moment", async () => {
    const vault = memoryVault();
    vault.seed("Planners/keep.md", "x");
    // The stat before the write says free; the create then finds the file (another process was faster).
    let calls = 0;
    const racy = {
      ...vault,
      stat: async (path: string) => (path === PATH && calls++ === 0 ? null : vault.stat(path)),
      createBinary: async (path: string, data: Uint8Array) => {
        if (path === PATH) vault.seed(PATH, "someone else's");
        return vault.createBinary(path, data);
      },
    };
    const result = await writeOutput(racy, { path: PATH, mode: "create" }, bytes("mine"));
    expect(result.path).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf");
    expect(decode(vault.read(PATH))).toBe("someone else's");
    expect(decode(vault.read(result.path))).toBe("mine");
  });

  it("fails before creating anything when a file is in the way of a folder", async () => {
    const vault = memoryVault();
    vault.seed("A/B", "a file");
    const { vault: spy, writes } = recording(vault);
    const error = await failure(() => writeOutput(spy, { path: "A/B/C/x.pdf", mode: "create" }, bytes("pdf")));
    expect(error.code).toBe("folder-is-file");
    expect(error.message).toBe(text.ui("outputFolderIsFile", { folder: "A/B" }));
    expect(error.createdFolders).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("fails when a folder has the name of the file", async () => {
    const vault = memoryVault();
    vault.seed("A/x.pdf/inside", "x");
    const { vault: spy, writes } = recording(vault);
    expect((await failure(() => writeOutput(spy, { path: "A/x.pdf", mode: "create" }, bytes("pdf")))).code).toBe("path-is-folder");
    expect((await failure(() => writeOutput(spy, { path: "A/x.pdf", mode: "replace" }, bytes("pdf")))).code).toBe("path-is-folder");
    expect(writes).toEqual([]);
  });

  it("wraps a failed write with the system message and keeps the error that caused it", async () => {
    const vault = memoryVault();
    const { vault: spy } = recording(vault, { createBinary: "ENOSPC: no space left on device, write" });
    const error = await failure(() => writeOutput(spy, { path: "A/B/x.pdf", mode: "create" }, bytes("pdf")));
    expect(error.code).toBe("write-failed");
    expect(error.message).toBe(text.ui("outputWriteFailed", { path: "A/B/x.pdf", message: "ENOSPC: no space left on device, write" }));
    expect((error.cause as Error).message).toBe("ENOSPC: no space left on device, write");
    // The folders that were made stay, and the error names them. No file was written.
    expect(error.createdFolders).toEqual(["A", "A/B"]);
    expect(vault.read("A/B/x.pdf")).toBeNull();
  });

  it("wraps a failed replace the same way and keeps the old file", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old");
    const { vault: spy } = recording(vault, { modifyBinary: "EACCES: permission denied" });
    const error = await failure(() => writeOutput(spy, { path: PATH, mode: "replace" }, bytes("new")));
    expect(error.message).toBe(text.ui("outputWriteFailed", { path: PATH, message: "EACCES: permission denied" }));
    expect(decode(vault.read(PATH))).toBe("old");
  });

  it("wraps a failed folder with the folder, the system message and the folders made before it", async () => {
    const vault = memoryVault();
    const failing = { ...vault, createFolder: async (path: string) => (path === "A/B" ? Promise.reject(new Error("EACCES: permission denied")) : vault.createFolder(path)) };
    const error = await failure(() => writeOutput(failing, { path: "A/B/C/x.pdf", mode: "create" }, bytes("pdf")));
    expect(error.code).toBe("folder-failed");
    expect(error.message).toBe(text.ui("outputFolderFailed", { folder: "A/B", message: "EACCES: permission denied" }));
    expect(error.createdFolders).toEqual(["A"]);
    expect(vault.read("A/B/C/x.pdf")).toBeNull();
  });

  it("wraps a value that is not an Error, with its text", async () => {
    const vault = memoryVault();
    const failing = { ...vault, createBinary: () => Promise.reject("disk on fire") };
    expect((await failure(() => writeOutput(failing, { path: "x.pdf", mode: "create" }, bytes("pdf")))).message).toBe(text.ui("outputWriteFailed", { path: "x.pdf", message: "disk on fire" }));
  });

  it("goes on when a folder was made by someone else a moment ago", async () => {
    const vault = memoryVault();
    const racy = {
      ...vault,
      createFolder: async (path: string) => {
        vault.seed(`${path}/other.md`, "x"); // the folder appears, then ours is refused as existing
        return vault.createFolder(path);
      },
    };
    const result = await writeOutput(racy, { path: "A/x.pdf", mode: "create" }, bytes("pdf"));
    expect(result).toEqual({ path: "A/x.pdf", mode: "create", createdFolders: [], changedSincePlan: false }); // not ours, so not reported as created
    expect(decode(vault.read("A/x.pdf"))).toBe("pdf");
  });
});

describe("a Replace of a file that changed after the user agreed", () => {
  const agreed = 1_750_000_000_000;

  async function planAndResolveReplace(vault: ReturnType<typeof memoryVault>): Promise<OutputTarget> {
    const plan = await planOutput(vault, settings, values);
    return resolveConflict(plan, "replace") as OutputTarget;
  }

  it("carries the modification time that the dialog showed, and the path that Keep both started from", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", agreed);
    const plan = await planOutput(vault, settings, values);
    expect(resolveConflict(plan, "replace")).toEqual({ path: PATH, mode: "replace", expectedMtime: agreed });
    expect(resolveConflict(plan, "keepBoth")).toEqual({ path: "Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf", mode: "create", basePath: PATH });
  });

  it("replaces the file when it is the one that the user agreed to replace", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", agreed);
    const { vault: spy, writes } = recording(vault);
    const result = await writeOutput(spy, await planAndResolveReplace(vault), bytes("new"));
    expect(result).toEqual({ path: PATH, mode: "replace", createdFolders: [], changedSincePlan: false });
    expect(writes).toEqual([`modifyBinary ${PATH}`]);
    expect(decode(vault.read(PATH))).toBe("new");
  });

  it("keeps a file that changed in the meantime: no modifyBinary, the planner goes to the next free name, and the result says so", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", agreed);
    const target = await planAndResolveReplace(vault);
    // While the planner was drawn, the user's sync tool brought in a newer version.
    vault.seed(PATH, "newer, from sync", agreed + 5000);
    const { vault: spy, writes } = recording(vault);
    const result = await writeOutput(spy, target, bytes("new"));
    expect(result).toEqual({ path: "Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf", mode: "create", createdFolders: [], changedSincePlan: true });
    expect(writes).toEqual([`createBinary ${result.path}`]);
    expect(decode(vault.read(PATH))).toBe("newer, from sync");
    expect(decode(vault.read(result.path))).toBe("new");
  });

  it("treats an older file the same way: any other modification time than the agreed one", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", agreed);
    const target = await planAndResolveReplace(vault);
    vault.seed(PATH, "restored backup", agreed - 5000);
    const result = await writeOutput(vault, target, bytes("new"));
    expect(result.changedSincePlan).toBe(true);
    expect(decode(vault.read(PATH))).toBe("restored backup");
  });

  it("skips the names that are taken: the free one after the (2) that is there", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", agreed);
    vault.seed("Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf", "a copy");
    const target = await planAndResolveReplace(vault);
    vault.seed(PATH, "newer", agreed + 1);
    expect((await writeOutput(vault, target, bytes("new"))).path).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (3).pdf");
  });

  it("replaces a file without a modification time to check: a target made by hand", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", agreed);
    const result = await writeOutput(vault, { path: PATH, mode: "replace" }, bytes("new"));
    expect(result).toMatchObject({ path: PATH, mode: "replace", changedSincePlan: false });
  });

  it("creates the file, and does not claim a change, when the file is gone", async () => {
    const vault = memoryVault();
    vault.seed(PATH, "old", agreed);
    const target = await planAndResolveReplace(vault);
    const empty = memoryVault();
    const result = await writeOutput(empty, target, bytes("new"));
    expect(result).toMatchObject({ path: PATH, mode: "create", changedSincePlan: false, createdFolders: ["Planners"] });
  });
});

describe("the check before a create, whatever the vault does with a name that is taken", () => {
  /** A vault whose createBinary overwrites, like `fs.writeFile` does: only the writer's own check can protect a file. */
  function overwriting() {
    const vault = memoryVault();
    return {
      vault: {
        ...vault,
        createBinary: async (path: string, data: Uint8Array) => {
          vault.seed(path, data, 1_900_000_000_000);
        },
      },
      memory: vault,
    };
  }

  it("never overwrites a file that appeared after the plan, even when createBinary would", async () => {
    const { vault, memory } = overwriting();
    const plan = await planOutput(vault, settings, values);
    const target = resolveConflict(plan, "replace") as OutputTarget;
    memory.seed(PATH, "someone else's", 1_700_000_000_001);
    const result = await writeOutput(vault, target, bytes("mine"));
    expect(result.path).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf");
    expect(decode(memory.read(PATH))).toBe("someone else's");
    expect(decode(memory.read(result.path))).toBe("mine");
  });

  it("makes the Keep both name from the plan's path, so a taken (2) gives (3) and not (2) (2)", async () => {
    const { vault, memory } = overwriting();
    memory.seed(PATH, "old");
    const plan = await planOutput(vault, settings, values);
    const target = resolveConflict(plan, "keepBoth") as OutputTarget;
    memory.seed("Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf", "taken meanwhile");
    const result = await writeOutput(vault, target, bytes("mine"));
    expect(result.path).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (3).pdf");
    expect(decode(memory.read("Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf"))).toBe("taken meanwhile");
  });

  it("makes the next name from the plan's path also when the create itself fails because the name was taken", async () => {
    const memory = memoryVault();
    memory.seed(PATH, "old");
    const plan = await planOutput(memory, settings, values);
    const target = resolveConflict(plan, "keepBoth") as OutputTarget; // (2)
    let first = true;
    const racy = {
      ...memory,
      // The first stat of the write says "free"; the create then fails because another process made (2) a moment ago.
      stat: async (path: string) => (path === target.path && first ? ((first = false), null) : memory.stat(path)),
      createBinary: async (path: string, data: Uint8Array) => {
        if (path === target.path) {
          memory.seed(path, "someone else's");
          throw new Error("EEXIST");
        }
        return memory.createBinary(path, data);
      },
    };
    const result = await writeOutput(racy, target, bytes("mine"));
    expect(result.path).toBe("Planners/planner-2027-01-01_2027-12-31-a5 (3).pdf");
  });
});

describe("the search for a free Keep both name, through the vault", () => {
  /** A vault in which everything exists (a file at every path). */
  const everythingExists = (counter: { stats: number }) => ({
    ...memoryVault(),
    stat: async () => {
      counter.stats++;
      return { kind: "file" as const, mtime: 1 };
    },
  });

  it("gives up after (999) with the error of Keep both, having asked for the path and for each of the 998 names once", async () => {
    const counter = { stats: 0 };
    const error = await failure(() => planOutput(everythingExists(counter), { folder: "", fileNamePattern: "x" }, values));
    expect(error.code).toBe("keep-both-exhausted");
    expect(error.message).toBe(text.ui("outputKeepBothExhausted", { path: "x.pdf", count: 999 }));
    expect(counter.stats).toBe(1 + 998);
  });

  it("gives up in the same way when the write looks for a name", async () => {
    const counter = { stats: 0 };
    const error = await failure(() => writeOutput(everythingExists(counter), { path: "x.pdf", mode: "create" }, bytes("pdf")));
    expect(error.code).toBe("keep-both-exhausted");
    expect(counter.stats).toBe(1 + 998);
  });

  it("carries the folders that were created when the search that follows a failed create gives up", async () => {
    const memory = memoryVault();
    let asked = 0;
    const racy = {
      ...memory,
      stat: async (path: string) => {
        if (path === "A") return memory.stat(path);
        // The write's own first look says "free"; every look after the failed create says "taken".
        return asked++ === 0 ? null : { kind: "file" as const, mtime: 1 };
      },
      createBinary: () => Promise.reject(new Error("EEXIST")),
    };
    const error = await failure(() => writeOutput(racy, { path: "A/x.pdf", mode: "create" }, bytes("pdf")));
    expect(error.code).toBe("keep-both-exhausted");
    expect(error.createdFolders).toEqual(["A"]);
  });
});

describe("names as Obsidian normalizes them", () => {
  const NBSP = String.fromCharCode(0xa0);
  const NARROW = String.fromCharCode(0x202f);
  const nfc = `Caf${String.fromCharCode(0xe9)}`;
  const nfd = `Cafe${String.fromCharCode(0x301)}`;

  it("finds an existing NFC folder for a folder typed in NFD, and uses the NFC name", async () => {
    const vault = memoryVault();
    vault.seed(`${nfc}/plan.pdf`, "old");
    const plan = await planOutput(vault, { folder: nfd, fileNamePattern: "plan" }, values);
    expect(plan.path).toBe(`${nfc}/plan.pdf`);
    expect(plan.missingFolders).toEqual([]);
    expect(plan.exists).toBe(true); // the dialog is shown
    const result = await writeOutput(vault, resolveConflict(plan, "keepBoth") as OutputTarget, bytes("new"));
    expect(result.path).toBe(`${nfc}/plan (2).pdf`);
    expect(result.createdFolders).toEqual([]);
  });

  it("finds the normalized file for a pattern that has a no-break space, and shows the dialog", async () => {
    const vault = memoryVault();
    vault.seed("Planners/plan 2027-01-01.pdf", "old"); // what Obsidian lists: an ordinary space
    const plan = await planOutput(vault, { folder: "Planners", fileNamePattern: `plan${NBSP}{start}` }, values);
    expect(plan).toMatchObject({ path: "Planners/plan 2027-01-01.pdf", exists: true });
    const narrow = await planOutput(vault, { folder: "Planners", fileNamePattern: `plan${NARROW}{start}` }, values);
    expect(narrow).toMatchObject({ path: "Planners/plan 2027-01-01.pdf", exists: true });
  });

  it("normalizes a folder with a no-break space, and a name that is NFD from a token-free pattern", async () => {
    expect(
      (await planOutput(memoryVault(), { folder: `My${NBSP}Notes/${nfd}`, fileNamePattern: nfd }, values)).path,
    ).toBe(`My Notes/${nfc}/${nfc}.pdf`);
  });
});

describe("exactArrayBuffer", () => {
  it("hands over the buffer itself when the bytes are all of it, and a copy of just the bytes when they are a view", () => {
    const whole = new Uint8Array([1, 2, 3]);
    expect(exactArrayBuffer(whole)).toBe(whole.buffer);
    const view = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
    const copy = exactArrayBuffer(view);
    expect(copy).not.toBe(view.buffer);
    expect([...new Uint8Array(copy)]).toEqual([1, 2, 3]);
    expect(copy.byteLength).toBe(3);
  });
});
