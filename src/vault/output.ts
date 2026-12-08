// Writing the finished planner into the vault. Pure: the vault is reached
// through the narrow `OutputVault` interface, which src/vault/obsidian-vault.ts implements with `app.vault` and the tests
// implement with an in-memory vault and with a real temporary directory. Nothing here imports Obsidian or a Node module.
//
// Three steps, so that the create dialog can ask before it draws a single page:
//   1. `planOutput`      where the file goes, whether it exists (and when it was changed), which folders are missing.
//                        Reads only. Throws when the path cannot be used (a file where a folder must be, a folder where
//                        the file must be).
//   2. `resolveConflict` turns the user's choice (Replace, Keep both, Cancel) into the target to write, or null for Cancel.
//                        Pure: it writes nothing and asks nothing.
//   3. `writeOutput`     writes the finished bytes. Nothing is written before the PDF is complete in memory: this function
//                        takes the bytes, so there is no way to call it earlier.
//
// What a failure leaves behind: the only things this module can create are the missing folders and the PDF. The path is
// checked for a file in the way before the first folder is made. A write that fails after that (a full disk, no
// permission) leaves the folders that were just made: they are empty, and removing them would be a delete that the user
// did not ask for and that could race with another process. They are named in the error (`createdFolders`), and
// src/vault/output-notices.ts puts them in the notice. The PDF is written with one call, after the bytes are complete;
// this module never writes a part of it.
//
// What this does not guarantee: atomicity. Obsidian's `writeBinary` is a plain `fs.writeFile`, so a disk-full error part
// way through can leave a truncated file, and the public API has no temporary-file-and-rename to avoid it. We meet "write
// only after the PDF is complete in memory" and report the failure; we cannot promise that a failed write leaves no file.
//
// Nothing is replaced behind the user's back: a Replace carries the modification time that the user saw in the dialog
// (`expectedMtime`), and if the file has changed since (sync brought in a newer one while the planner was drawn), the
// planner is saved under the next free Keep both name instead and the result says so (`changedSincePlan`).
import {
  assertCandidateFits,
  buildOutput,
  folderChain,
  keepBothCandidate,
  keepBothExhausted,
  KEEP_BOTH_LIMIT,
  OutputError,
  parentFolder,
  type FileNameToken,
  type OutputSettings,
  type OutputValues,
} from "./output-path";
import { strings } from "../core/i18n";

export { OutputError } from "./output-path";
export type { OutputErrorCode, OutputSettings, OutputValues } from "./output-path";

export type EntryKind = "file" | "folder";

/** What the writer needs to know about a path of the vault. `mtime` is milliseconds since 1970 (0 for a folder). */
export interface EntryInfo {
  readonly kind: EntryKind;
  readonly mtime: number;
}

/** The vault, as narrow as the writer needs it. Paths are vault-relative with "/" ("Planners/a.pdf"); the root is not a path. */
export interface OutputVault {
  /** The file or folder at `path`, or null when there is none. */
  stat(path: string): Promise<EntryInfo | null>;
  /** Creates one folder whose parent exists. */
  createFolder(path: string): Promise<void>;
  /** Creates a file that does not exist. Throws when it does. */
  createBinary(path: string, bytes: Uint8Array): Promise<void>;
  /** Replaces the content of a file that exists. */
  modifyBinary(path: string, bytes: Uint8Array): Promise<void>;
}

export type ConflictChoice = "replace" | "keepBoth" | "cancel";

interface PlanBase {
  /** The path from the folder and the file name pattern, "Planners/planner-2027-01-01_2027-12-31-a5.pdf". */
  readonly path: string;
  /** Folders of the path that do not exist yet, outermost first ("Planners", "Planners/2027"). */
  readonly missingFolders: readonly string[];
  /** Tokens of the pattern that the request had no value for ({kind}); they are left out of the name. */
  readonly droppedTokens: readonly FileNameToken[];
}
export type OutputPlan =
  | (PlanBase & { readonly exists: false; readonly existing?: undefined; readonly keepBothPath?: undefined })
  | (PlanBase & {
      readonly exists: true;
      /** When the file that is in the way was last changed, for the confirmation. */
      readonly existing: { readonly mtime: number };
      /** The name that Keep both would use, for the label of its button. It is chosen again if it is taken by the time of the write. */
      readonly keepBothPath: string;
    });

export interface OutputTarget {
  readonly path: string;
  readonly mode: "create" | "replace";
  /** For a replace: the modification time that the user agreed to replace (`plan.existing.mtime`). A file that differs is kept. */
  readonly expectedMtime?: number;
  /** For Keep both: the path that the new name was made from. A later name is made from it ("a (3).pdf", not "a (2) (2).pdf"). */
  readonly basePath?: string;
}

export interface WriteResult {
  /** The file that was written. It differs from the target when the target was taken in the meantime and a free name was used. */
  readonly path: string;
  readonly mode: "create" | "replace";
  /** Folders that were created, outermost first; the last is the deepest. Empty when the folder was there. */
  readonly createdFolders: readonly string[];
  /** A replace found a different file than the user agreed to replace: it was kept, and the planner was written under a free name (`mode` is "create"). */
  readonly changedSincePlan: boolean;
}

const ui = (...args: Parameters<ReturnType<typeof strings>["ui"]>): string => strings().ui(...args);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The first free " (n)" name of `path`, asking the vault; the same names as `keepBothPath`, in the same order. */
export async function freeKeepBothPath(vault: OutputVault, path: string): Promise<string> {
  for (let n = 2; n <= KEEP_BOTH_LIMIT; n++) {
    const candidate = keepBothCandidate(path, n);
    assertCandidateFits(candidate); // the same length rule as keepBothPath
    if ((await vault.stat(candidate)) === null) return candidate;
  }
  throw keepBothExhausted(path);
}

/**
 * Where the planner would go, and what is in the way. Writes nothing.
 * Throws an `OutputError`: "path-invalid" (the settings or the values give no usable path), "folder-is-file" (a file has the name of
 * one of the folders), "path-is-folder" (a folder has the name of the file), "keep-both-exhausted" (the file exists and no free
 * Keep both name was found), and, from a vault that asks the file system (src/vault/obsidian-vault.ts), "case-mismatch" (the
 * folder or file exists with other capital letters) and "stat-failed" (the file system could not be asked).
 */
export async function planOutput(vault: OutputVault, output: OutputSettings, values: OutputValues): Promise<OutputPlan> {
  const { path, dropped } = buildOutput(output, values);
  const base = { path, droppedTokens: dropped };
  const found = await vault.stat(path);
  if (found?.kind === "folder") throw new OutputError("path-is-folder", ui("outputPathIsFolder", { path }));
  const missingFolders = await findMissingFolders(vault, parentFolder(path));
  if (found === null) return { ...base, exists: false, missingFolders };
  return { ...base, exists: true, existing: { mtime: found.mtime }, missingFolders, keepBothPath: await freeKeepBothPath(vault, path) };
}

/** The folders of `folder` that do not exist, outermost first. Throws when one of them is a file. */
async function findMissingFolders(vault: OutputVault, folder: string): Promise<string[]> {
  const chain = folderChain(folder);
  for (let i = 0; i < chain.length; i++) {
    const found = await vault.stat(chain[i] as string);
    if (found === null) return chain.slice(i);
    if (found.kind === "file") throw new OutputError("folder-is-file", ui("outputFolderIsFile", { folder: chain[i] as string }));
  }
  return [];
}

/**
 * What to write for the user's choice, or null to write nothing. Pure. When the file does not exist there is nothing to
 * decide: Replace and Keep both create it, and only Cancel stops.
 */
export function resolveConflict(plan: OutputPlan, choice: ConflictChoice): OutputTarget | null {
  if (choice === "cancel") return null;
  if (!plan.exists) return { path: plan.path, mode: "create" };
  return choice === "replace"
    ? { path: plan.path, mode: "replace", expectedMtime: plan.existing.mtime }
    : { path: plan.keepBothPath, mode: "create", basePath: plan.path };
}

/**
 * Writes the finished PDF to the target, creating the missing folders (one at a time, outermost first) before it.
 *
 * Checked again here, because the vault may have changed since the plan (or while the user was reading the dialog or the
 * planner was being drawn): a folder of the path that is now a file stops the write before anything is made; a target
 * that was free and is now taken gets the next free Keep both name instead of being overwritten (a file is never
 * replaced unless the target says `replace`); a replace whose file is gone creates it; and a replace whose file has a
 * different modification time than the one the user agreed to replace is not done: the planner goes to the next free
 * Keep both name and `changedSincePlan` is set.
 *
 * Every failure is an `OutputError`; "folder-failed" and "write-failed" carry the system's message, and every error that
 * happens after a folder was made carries the folders that were created before it.
 */
export async function writeOutput(vault: OutputVault, target: OutputTarget, bytes: Uint8Array): Promise<WriteResult> {
  let { path, mode } = target;
  const base = target.basePath ?? target.path;
  let changedSincePlan = false;
  const now = await vault.stat(path);
  if (now?.kind === "folder") throw new OutputError("path-is-folder", ui("outputPathIsFolder", { path }));
  if (mode === "create" && now !== null) path = await freeKeepBothPath(vault, base);
  if (mode === "replace" && now === null) mode = "create";
  if (mode === "replace" && target.expectedMtime !== undefined && now !== null && now.mtime !== target.expectedMtime) {
    path = await freeKeepBothPath(vault, base);
    mode = "create";
    changedSincePlan = true;
  }

  const missing = await findMissingFolders(vault, parentFolder(path));
  const createdFolders: string[] = [];
  for (const folder of missing) {
    try {
      await vault.createFolder(folder);
    } catch (error) {
      // Another process may have made it a moment ago: that is fine. Anything else is not.
      if ((await vault.stat(folder).catch(() => null))?.kind !== "folder") {
        throw new OutputError("folder-failed", ui("outputFolderFailed", { folder, message: messageOf(error) }), { cause: error, createdFolders });
      }
      continue;
    }
    createdFolders.push(folder);
  }

  try {
    await put(vault, path, mode, bytes);
  } catch (error) {
    // A create that failed because the name was taken in the last moment: use the next free name rather than fail.
    if (mode === "create" && (await vault.stat(path).catch(() => null)) !== null) {
      let next: string;
      try {
        next = await freeKeepBothPath(vault, base);
      } catch (searchError) {
        throw withCreatedFolders(searchError, path, createdFolders);
      }
      try {
        await put(vault, next, mode, bytes);
        return { path: next, mode, createdFolders, changedSincePlan };
      } catch (retry) {
        throw writeFailed(next, retry, createdFolders);
      }
    }
    throw writeFailed(path, error, createdFolders);
  }
  return { path, mode, createdFolders, changedSincePlan };
}

/** An error of the search for a free name, with the folders that were made before it (so that the notice can name them). */
const withCreatedFolders = (error: unknown, path: string, createdFolders: readonly string[]): OutputError =>
  error instanceof OutputError ? new OutputError(error.code, error.message, { cause: error.cause, createdFolders }) : writeFailed(path, error, createdFolders);

const put = (vault: OutputVault, path: string, mode: "create" | "replace", bytes: Uint8Array): Promise<void> =>
  mode === "replace" ? vault.modifyBinary(path, bytes) : vault.createBinary(path, bytes);

const writeFailed = (path: string, error: unknown, createdFolders: readonly string[]): OutputError =>
  new OutputError("write-failed", ui("outputWriteFailed", { path, message: messageOf(error) }), { cause: error, createdFolders });

/** The bytes as an ArrayBuffer of exactly their length, which is what the Obsidian API takes. Copies when the array is a view of a larger buffer, or its buffer is not a plain ArrayBuffer of this realm. */
export function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const { buffer, byteOffset, byteLength } = bytes;
  if (byteOffset === 0 && byteLength === buffer.byteLength && buffer instanceof ArrayBuffer) return buffer;
  const copy = new ArrayBuffer(byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}
