// The real vault behind the writer's narrow interface (src/vault/output.ts). The only file of src/vault/ that imports
// Obsidian. Everything it calls is public API that the minimum Obsidian version (1.4.0, manifest.json) has: getAbstractFileByPath
// (0.11.11), createFolder, createBinary, modifyBinary, and the adapter's stat (0.12.2) and writeBinary. (Older typings declare
// `createFolder(path): Promise<void>`, and the "@since 1.4.0" tag in current typings marks its `Promise<TFolder>` return type,
// which this adapter ignores. Obsidian's community scan reports the tag, so the minimum version follows it.)
//
// The vault's index is keyed by the exact path. A file system that ignores case (Windows, macOS) can hold an entry that the
// index does not list under the path we ask for, and the index can lag behind the disk. So `stat` asks the index first and
// then the file system itself (`vault.adapter.stat`, which ignores case there):
//   - an entry that the file system has under exactly the spelling we ask for counts as existing, so the plan shows the
//     overwrite dialog (this covers an index that lags);
//   - an entry whose spelling differs (`Planners` when the disk has `planners`) is refused with an OutputError
//     "case-mismatch": writing there would land in the differently-spelled folder or file while the index registers the path
//     as given, and that leaves an entry in the index without a parent folder. The user renames the folder or changes the
//     output folder. The spelling is confirmed with `vault.adapter.exists(path, true)` (the case-sensitive form; a version of
//     Obsidian that ignores that argument just answers true, and the check then does nothing). The `sensitive` parameter is
//     declared in the 0.11.13 and 0.12.16 typings; its runtime behaviour was only checked on 1.15.1.
// The same check runs again right before `createFolder` and `createBinary`, which refuse (without calling Obsidian) when
// the name is taken. A stat that fails for another reason than "nothing there" is an OutputError "stat-failed".
import { TFile, TFolder, type Vault } from "obsidian";
import { strings } from "../core/i18n";
import { exactArrayBuffer, type EntryInfo, type OutputVault } from "./output";
import { OutputError } from "./output-path";

/** "Nothing is there": the entry is missing, or a part of the path is a file (so nothing can be below it). */
const NOTHING_THERE = new Set(["ENOENT", "ENOTDIR"]);

export function fromObsidianVault(vault: Vault): OutputVault {
  /**
   * What the file system has at `path`: the vault's index is not asked.
   * The case check compares only the last segment of the path (that is how Obsidian's case-sensitive check works). It is
   * enough here only because the writer stats every folder of the path from the outermost one in (`findMissingFolders` in
   * output.ts), so a wrong spelling of a parent folder is caught at that folder.
   */
  const onDisk = async (path: string): Promise<EntryInfo | null> => {
    let found;
    try {
      found = await vault.adapter.stat(path);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (typeof code === "string" && NOTHING_THERE.has(code)) return null;
      const message = error instanceof Error ? error.message : String(error);
      throw new OutputError("stat-failed", strings().ui("outputStatFailed", { path, message }), { cause: error });
    }
    if (found === null) return null;
    if (!(await vault.adapter.exists(path, true))) {
      throw new OutputError("case-mismatch", strings().ui("outputCaseMismatch", { path }));
    }
    return { kind: found.type, mtime: found.type === "file" ? found.mtime : 0 };
  };
  const stat = async (path: string): Promise<EntryInfo | null> => {
    const entry = vault.getAbstractFileByPath(path);
    if (entry instanceof TFile) return { kind: "file", mtime: entry.stat.mtime };
    if (entry instanceof TFolder) return { kind: "folder", mtime: 0 };
    return onDisk(path);
  };
  const refuseIfTaken = async (path: string): Promise<void> => {
    if ((await stat(path)) !== null) throw new Error(strings().ui("outputPathTaken", { path }));
  };

  return {
    stat,
    async createFolder(path: string): Promise<void> {
      await refuseIfTaken(path);
      await vault.createFolder(path);
    },
    async createBinary(path: string, bytes: Uint8Array): Promise<void> {
      await refuseIfTaken(path);
      await vault.createBinary(path, exactArrayBuffer(bytes));
    },
    async modifyBinary(path: string, bytes: Uint8Array): Promise<void> {
      const file = vault.getAbstractFileByPath(path);
      if (file instanceof TFile) return vault.modifyBinary(file, exactArrayBuffer(bytes));
      // A file that only the file system lists (see above): write it through the adapter; the vault picks the change up.
      if ((await onDisk(path))?.kind === "file") return vault.adapter.writeBinary(path, exactArrayBuffer(bytes));
      throw new OutputError("write-failed", strings().ui("outputFileGone", { path }));
    },
  };
}
