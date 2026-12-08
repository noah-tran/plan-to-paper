// The adapter between the writer's narrow vault and `app.vault`, against a stand-in for the parts of the Obsidian API that it
// calls (getAbstractFileByPath, createFolder, createBinary, modifyBinary, adapter.stat, adapter.exists, adapter.writeBinary,
// TFile and TFolder). The stand-in's file system ignores case, like Windows and macOS: its stat finds a name in any spelling and
// its exists(path, true) checks the exact spelling of the last segment. What Obsidian itself does with them is checked by hand in a dev vault.
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class TFile {
    constructor(
      readonly path: string,
      readonly stat: { mtime: number },
    ) {}
  }
  class TFolder {
    constructor(readonly path: string) {}
  }
  return { TFile, TFolder };
});

const obsidian = (await import("obsidian")) as unknown as { TFile: new (path: string, stat: { mtime: number }) => object; TFolder: new (path: string) => object };
const { fromObsidianVault } = await import("./obsidian-vault");
const { OutputError, planOutput, writeOutput, resolveConflict } = await import("./output");

type Entry = object | null;
type Disk = Record<string, { type: "file" | "folder"; mtime: number }>;
/**
 * A stand-in vault. `index` is what Obsidian's index lists (by exact path); the file system has all of that and what `disk`
 * adds: an entry that the index has not picked up yet. The file system ignores case: `adapter.stat` finds a path in any
 * spelling, and `adapter.exists(path, true)` compares only the last segment of the path, exactly, against what its parent folder
 * lists (so a folder spelled in another case is not seen by it). `statFails` makes `adapter.stat` reject.
 */
function fakeVault(index: Record<string, Entry>, disk: Disk = {}, statFails: (path: string) => unknown = () => undefined) {
  const calls: { name: string; args: unknown[] }[] = [];
  const record =
    (name: string, result?: unknown) =>
    (...args: unknown[]) => {
      calls.push({ name, args });
      return Promise.resolve(result);
    };
  const files: Disk = { ...disk };
  for (const [path, entry] of Object.entries(index)) {
    if (entry instanceof obsidian.TFile) files[path] = { type: "file", mtime: (entry as unknown as { stat: { mtime: number } }).stat.mtime };
    else if (entry instanceof obsidian.TFolder) files[path] = { type: "folder", mtime: 0 };
  }
  const anyCase = (path: string) => Object.entries(files).find(([key]) => key.toLowerCase() === path.toLowerCase())?.[1];
  const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
  const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  /** The names, spelled as the file system has them, of what is directly in the folder that the file system finds for `folder` (in any spelling). */
  const listing = (folder: string): string[] => {
    const real = folder === "" ? "" : Object.keys(files).find((key) => key.toLowerCase() === folder.toLowerCase());
    return real === undefined ? [] : Object.keys(files).filter((key) => parentOf(key) === real).map(nameOf);
  };
  /** Like Obsidian's `exists(path, true)`: only the last segment of the path is compared, with the names that its parent folder lists. A parent spelled in another case is not noticed here. */
  const exactName = (path: string) => listing(parentOf(path)).includes(nameOf(path));
  const vault = {
    getAbstractFileByPath: (path: string): Entry => index[path] ?? null,
    createFolder: record("createFolder"),
    createBinary: record("createBinary"),
    modifyBinary: record("modifyBinary"),
    adapter: {
      stat: (path: string) => {
        const failure = statFails(path);
        if (failure !== undefined) return Promise.reject(failure);
        const found = anyCase(path);
        return Promise.resolve(found === undefined ? null : { ...found, ctime: 0, size: 0 });
      },
      exists: (path: string, sensitive?: boolean) => Promise.resolve(sensitive === true ? exactName(path) : anyCase(path) !== undefined),
      writeBinary: record("adapter.writeBinary"),
    },
  };
  return { vault: vault as never, calls };
}

describe("fromObsidianVault", () => {
  it("tells a file (with its modification time) from a folder and from nothing", async () => {
    const { vault } = fakeVault({ "a.pdf": new obsidian.TFile("a.pdf", { mtime: 1234 }), Planners: new obsidian.TFolder("Planners"), odd: {} });
    const adapter = fromObsidianVault(vault);
    expect(await adapter.stat("a.pdf")).toEqual({ kind: "file", mtime: 1234 });
    expect(await adapter.stat("Planners")).toEqual({ kind: "folder", mtime: 0 });
    expect(await adapter.stat("missing.pdf")).toBeNull();
    expect(await adapter.stat("odd")).toBeNull();
  });

  it("creates a folder and a file through the Obsidian vault, giving the file an ArrayBuffer of exactly its bytes", async () => {
    const { vault, calls } = fakeVault({});
    const adapter = fromObsidianVault(vault);
    await adapter.createFolder("Planners");
    const view = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
    await adapter.createBinary("Planners/a.pdf", view);
    expect(calls[0]).toEqual({ name: "createFolder", args: ["Planners"] });
    const [path, data] = calls[1]?.args as [string, ArrayBuffer];
    expect(path).toBe("Planners/a.pdf");
    expect(data.byteLength).toBe(3);
    expect([...new Uint8Array(data)]).toEqual([1, 2, 3]);
  });

  it("replaces the content of the file that is at the path, and says so when it is not there", async () => {
    const file = new obsidian.TFile("a.pdf", { mtime: 1 });
    const { vault, calls } = fakeVault({ "a.pdf": file, Planners: new obsidian.TFolder("Planners") }, { Planners: { type: "folder", mtime: 0 } });
    const adapter = fromObsidianVault(vault);
    await adapter.modifyBinary("a.pdf", new Uint8Array([1, 2]));
    expect(calls[0]?.name).toBe("modifyBinary");
    expect(calls[0]?.args[0]).toBe(file);
    await expect(adapter.modifyBinary("gone.pdf", new Uint8Array([1]))).rejects.toBeInstanceOf(OutputError);
    await expect(adapter.modifyBinary("Planners", new Uint8Array([1]))).rejects.toMatchObject({ message: "The file Planners no longer exists." });
  });

  it("carries a plan and a write through the adapter", async () => {
    const { vault, calls } = fakeVault({ Planners: new obsidian.TFolder("Planners") });
    const adapter = fromObsidianVault(vault);
    const plan = await planOutput(adapter, { folder: "Planners", fileNamePattern: "p-{start}" }, { start: "2027-01-01", end: "2027-01-07", profile: "a5", orientation: "portrait" });
    expect(plan).toMatchObject({ path: "Planners/p-2027-01-01.pdf", exists: false, missingFolders: [] });
    const result = await writeOutput(adapter, { path: plan.path, mode: "create" }, new Uint8Array([1]));
    expect(result.path).toBe("Planners/p-2027-01-01.pdf");
    expect(calls.map((c) => c.name)).toEqual(["createBinary"]);
  });
});

describe("a file that the file system has, spelled as the request spells it, and the vault's index does not list (an index that lags)", () => {
  // The index has not picked the file up yet (sync or another program just wrote it); the file system has it under the exact name.
  // A name that differs in case is the next block.
  const request = { start: "2027-01-01", end: "2027-01-07", profile: "a5", orientation: "portrait" } as const;
  const output = { folder: "Planners", fileNamePattern: "Planner-{start}" };
  const onDisk: Disk = { Planners: { type: "folder", mtime: 0 }, "Planners/Planner-2027-01-01.pdf": { type: "file", mtime: 777 } };
  const indexed = { Planners: new (obsidian.TFolder as new (p: string) => object)("Planners") };

  it("is found: stat reports it, with its modification time, and a folder as a folder", async () => {
    const { vault } = fakeVault(indexed, { ...onDisk, Plans: { type: "folder", mtime: 5 } });
    const adapter = fromObsidianVault(vault);
    expect(await adapter.stat("Planners/Planner-2027-01-01.pdf")).toEqual({ kind: "file", mtime: 777 });
    expect(await adapter.stat("Plans")).toEqual({ kind: "folder", mtime: 0 });
    expect(await adapter.stat("Planners/other.pdf")).toBeNull();
  });

  it("makes the plan show the overwrite dialog, with the Keep both name that is free on disk too", async () => {
    const { vault } = fakeVault(indexed, { ...onDisk, "Planners/Planner-2027-01-01 (2).pdf": { type: "file", mtime: 1 } });
    const plan = await planOutput(fromObsidianVault(vault), output, request);
    expect(plan).toMatchObject({
      exists: true,
      existing: { mtime: 777 },
      keepBothPath: "Planners/Planner-2027-01-01 (3).pdf",
    });
  });

  it("refuses to create a file or a folder over it, without calling Obsidian", async () => {
    const { vault, calls } = fakeVault(indexed, { ...onDisk, Cases: { type: "folder", mtime: 0 } });
    const adapter = fromObsidianVault(vault);
    await expect(adapter.createBinary("Planners/Planner-2027-01-01.pdf", new Uint8Array([1]))).rejects.toMatchObject({
      message: "Planners/Planner-2027-01-01.pdf already exists.",
    });
    await expect(adapter.createFolder("Cases")).rejects.toMatchObject({ message: "Cases already exists." });
    expect(calls).toEqual([]);
  });

  it("is replaced through the adapter when the user chooses Replace, because the vault has no file object for it", async () => {
    const { vault, calls } = fakeVault(indexed, onDisk);
    const adapter = fromObsidianVault(vault);
    const plan = await planOutput(adapter, output, request);
    const target = resolveConflict(plan, "replace");
    expect(target).toMatchObject({ mode: "replace", expectedMtime: 777 });
    const result = await writeOutput(adapter, target!, new Uint8Array([7, 7]));
    expect(result).toMatchObject({ path: "Planners/Planner-2027-01-01.pdf", mode: "replace", changedSincePlan: false });
    expect(calls.map((c) => c.name)).toEqual(["adapter.writeBinary"]);
  });

  it("is kept when the user chooses Keep both: the new file gets the next name", async () => {
    const { vault, calls } = fakeVault(indexed, onDisk);
    const adapter = fromObsidianVault(vault);
    const plan = await planOutput(adapter, output, request);
    const result = await writeOutput(adapter, resolveConflict(plan, "keepBoth")!, new Uint8Array([7]));
    expect(result.path).toBe("Planners/Planner-2027-01-01 (2).pdf");
    expect(calls.map((c) => c.name)).toEqual(["createBinary"]);
  });
});

describe("a folder or file that the file system has under other capital letters", () => {
  const request = { start: "2027-01-01", end: "2027-01-07", profile: "a5", orientation: "portrait" } as const;
  const folder = () => new obsidian.TFolder("planners");

  it("refuses the output folder (the index has \"planners\", the setting says \"Planners\"): nothing is created or written", async () => {
    const { vault, calls } = fakeVault({ planners: folder() });
    const adapter = fromObsidianVault(vault);
    const error = await planOutput(adapter, { folder: "Planners", fileNamePattern: "p-{start}" }, request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OutputError);
    expect(error).toMatchObject({
      code: "case-mismatch",
      message: "Planners exists with different capital letters. Rename it or change the output folder.",
    });
    expect(calls).toEqual([]);
  });

  it("refuses it when a PDF is inside too, before any dialog: no write of any kind", async () => {
    // Obsidian's case check looks at the last segment only, so the file itself is found; only the walk over the folders of the
    // path sees that "planners" is spelled differently. A plan that skips the walk when the file exists would show the overwrite dialog.
    const pdf = new obsidian.TFile("planners/p-2027-01-01.pdf", { mtime: 5 });
    const { vault, calls } = fakeVault({ planners: folder(), "planners/p-2027-01-01.pdf": pdf });
    const adapter = fromObsidianVault(vault);
    await expect(planOutput(adapter, { folder: "Planners", fileNamePattern: "p-{start}" }, request)).rejects.toMatchObject({ code: "case-mismatch" });
    expect(calls).toEqual([]);
  });

  it("refuses a file that differs only in case, when the folder is spelled right", async () => {
    const { vault, calls } = fakeVault({ Planners: new obsidian.TFolder("Planners") }, { "Planners/P-2027-01-01.pdf": { type: "file", mtime: 3 } });
    const adapter = fromObsidianVault(vault);
    await expect(planOutput(adapter, { folder: "Planners", fileNamePattern: "p-{start}" }, request)).rejects.toMatchObject({ code: "case-mismatch" });
    await expect(adapter.createBinary("Planners/p-2027-01-01.pdf", new Uint8Array([1]))).rejects.toMatchObject({ code: "case-mismatch" });
    expect(calls).toEqual([]);
  });

  it("refuses at write time too, when the other spelling appeared after the plan", async () => {
    const { vault, calls } = fakeVault({}, { planners: { type: "folder", mtime: 0 } });
    const adapter = fromObsidianVault(vault);
    await expect(writeOutput(adapter, { path: "Planners/p-2027-01-01.pdf", mode: "create" }, new Uint8Array([1]))).rejects.toMatchObject({ code: "case-mismatch" });
    expect(calls).toEqual([]);
  });

  it("still finds a folder and a file spelled exactly like the request that only the file system has (the index lags)", async () => {
    const { vault } = fakeVault({}, { Planners: { type: "folder", mtime: 0 }, "Planners/p-2027-01-01.pdf": { type: "file", mtime: 42 } });
    const plan = await planOutput(fromObsidianVault(vault), { folder: "Planners", fileNamePattern: "p-{start}" }, request);
    expect(plan).toMatchObject({ exists: true, existing: { mtime: 42 }, missingFolders: [] });
  });
});

describe("a stat that fails", () => {
  const request = { start: "2027-01-01", end: "2027-01-07", profile: "a5", orientation: "portrait" } as const;
  const output = { folder: "Planners", fileNamePattern: "planner-{start}" };

  it("is \"nothing there\" for ENOTDIR (a path through a file): the plan then reports the file as the folder", async () => {
    // On macOS and Linux a stat of Planners/x, where Planners is a file, rejects with ENOTDIR.
    const { vault } = fakeVault({}, { Planners: { type: "file", mtime: 1 } }, (path) =>
      path.startsWith("Planners/") ? Object.assign(new Error("ENOTDIR: not a directory, stat"), { code: "ENOTDIR" }) : undefined,
    );
    await expect(planOutput(fromObsidianVault(vault), output, request)).rejects.toMatchObject({ code: "folder-is-file" });
  });

  it("is \"nothing there\" for ENOENT too", async () => {
    const { vault } = fakeVault({}, {}, () => Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    expect(await fromObsidianVault(vault).stat("a.pdf")).toBeNull();
  });

  it("is an OutputError with the system's message for any other code", async () => {
    const failure = Object.assign(new Error("EACCES: permission denied, stat 'Planners'"), { code: "EACCES" });
    const { vault, calls } = fakeVault({}, {}, () => failure);
    const error = await planOutput(fromObsidianVault(vault), output, request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OutputError);
    expect(error).toMatchObject({ code: "stat-failed", cause: failure });
    expect((error as Error).message).toContain("EACCES: permission denied");
    expect((error as Error).message).toContain("Could not read ");
    expect(calls).toEqual([]);
  });
});
