// Helpers for the output writer tests only. Not part of the plugin: tsconfig.json leaves it out because it uses Node APIs.
// Two implementations of `OutputVault`: an in-memory vault, and a real directory on disk (through node:fs), plus a snapshot of
// either (every path with a content hash and the modification time) and the difference of two snapshots, which is what the
// no-other-writes test compares: "a file system snapshot of a test vault before and after generation differs only by the output file".
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EntryInfo, OutputVault } from "../output";

export interface SnapshotEntry {
  readonly kind: "file" | "folder";
  /** SHA-256 of the content; "" for a folder. */
  readonly hash: string;
  readonly mtime: number;
}
export type Snapshot = ReadonlyMap<string, SnapshotEntry>;

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A test vault: the `OutputVault` that the writer sees, and the way to look at what is in it and to seed it. */
export interface TestVault extends OutputVault {
  /** Seeds a file (and its folders) the way a user's vault would have it: not through the writer. */
  seed(path: string, content: Uint8Array | string, mtime?: number): void;
  snapshot(): Snapshot;
  read(path: string): Uint8Array | null;
  dispose(): void;
}

/** The difference between two snapshots, as sorted lists of paths. */
export function diffSnapshots(before: Snapshot, after: Snapshot): { added: string[]; removed: string[]; changed: string[] } {
  const added = [...after.keys()].filter((path) => !before.has(path)).sort();
  const removed = [...before.keys()].filter((path) => !after.has(path)).sort();
  const changed = [...before.keys()]
    .filter((path) => {
      const was = before.get(path);
      const now = after.get(path);
      return was !== undefined && now !== undefined && (was.hash !== now.hash || was.kind !== now.kind || was.mtime !== now.mtime);
    })
    .sort();
  return { added, removed, changed };
}

const toBytes = (content: Uint8Array | string): Uint8Array => (typeof content === "string" ? new TextEncoder().encode(content) : content);
const folderOf = (path: string): string => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** An in-memory vault with a fake clock: each write moves it on by one millisecond, so a rewritten file always has a new mtime. */
export function memoryVault(): TestVault {
  const files = new Map<string, { bytes: Uint8Array; mtime: number }>();
  const folders = new Set<string>();
  let clock = 1_800_000_000_000;
  const parentsExist = (path: string): boolean => folderOf(path) === "" || folders.has(folderOf(path));
  const ensureFolders = (folder: string): void => {
    const parts = folder === "" ? [] : folder.split("/");
    for (let i = 0; i < parts.length; i++) folders.add(parts.slice(0, i + 1).join("/"));
  };
  return {
    stat(path): Promise<EntryInfo | null> {
      const file = files.get(path);
      if (file !== undefined) return Promise.resolve({ kind: "file", mtime: file.mtime });
      return Promise.resolve(folders.has(path) ? { kind: "folder", mtime: 0 } : null);
    },
    createFolder(path) {
      if (folders.has(path) || files.has(path)) return Promise.reject(new Error(`EEXIST: ${path}`));
      if (!parentsExist(path)) return Promise.reject(new Error(`ENOENT: parent of ${path}`));
      folders.add(path);
      return Promise.resolve();
    },
    createBinary(path, bytes) {
      if (files.has(path) || folders.has(path)) return Promise.reject(new Error(`EEXIST: ${path}`));
      if (!parentsExist(path)) return Promise.reject(new Error(`ENOENT: parent of ${path}`));
      files.set(path, { bytes: bytes.slice(), mtime: ++clock });
      return Promise.resolve();
    },
    modifyBinary(path, bytes) {
      if (!files.has(path)) return Promise.reject(new Error(`ENOENT: ${path}`));
      files.set(path, { bytes: bytes.slice(), mtime: ++clock });
      return Promise.resolve();
    },
    seed(path, content, mtime = 1_700_000_000_000) {
      ensureFolders(folderOf(path));
      files.set(path, { bytes: toBytes(content).slice(), mtime });
    },
    snapshot() {
      const out = new Map<string, SnapshotEntry>();
      for (const folder of folders) out.set(folder, { kind: "folder", hash: "", mtime: 0 });
      for (const [path, file] of files) out.set(path, { kind: "file", hash: sha(file.bytes), mtime: file.mtime });
      return out;
    },
    read: (path) => files.get(path)?.bytes ?? null,
    dispose: () => undefined,
  };
}

/** A real directory in the system's temporary folder, used as a vault. `dispose()` removes it. */
export function directoryVault(): TestVault {
  const root = mkdtempSync(join(tmpdir(), "plan-to-paper-output-"));
  const at = (path: string): string => join(root, ...path.split("/"));
  const kindOf = (path: string): "file" | "folder" | null => {
    try {
      return statSync(at(path)).isDirectory() ? "folder" : "file";
    } catch {
      return null;
    }
  };
  return {
    stat(path): Promise<EntryInfo | null> {
      const kind = kindOf(path);
      return Promise.resolve(kind === null ? null : { kind, mtime: kind === "file" ? statSync(at(path)).mtimeMs : 0 });
    },
    createFolder(path) {
      try {
        mkdirSync(at(path)); // not recursive: the parent must exist, like Vault.createFolder through the writer's one-by-one calls
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error);
      }
    },
    createBinary(path, bytes) {
      try {
        writeFileSync(at(path), bytes, { flag: "wx" }); // fails when the file exists
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error);
      }
    },
    modifyBinary(path, bytes) {
      try {
        if (kindOf(path) !== "file") throw new Error(`ENOENT: ${path}`);
        writeFileSync(at(path), bytes);
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error);
      }
    },
    seed(path, content, mtime = 1_700_000_000_000) {
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i++) mkdirSync(at(parts.slice(0, i).join("/")), { recursive: true });
      writeFileSync(at(path), toBytes(content));
      utimesSync(at(path), mtime / 1000, mtime / 1000);
    },
    snapshot() {
      const out = new Map<string, SnapshotEntry>();
      const walk = (relative: string): void => {
        for (const name of readdirSync(relative === "" ? root : at(relative)).sort()) {
          const path = relative === "" ? name : `${relative}/${name}`;
          const stats = statSync(at(path));
          if (stats.isDirectory()) {
            out.set(path, { kind: "folder", hash: "", mtime: 0 });
            walk(path);
          } else {
            out.set(path, { kind: "file", hash: sha(readFileSync(at(path))), mtime: Math.round(stats.mtimeMs) });
          }
        }
      };
      walk("");
      return out;
    },
    read(path) {
      return kindOf(path) === "file" ? new Uint8Array(readFileSync(at(path))) : null;
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** The calls that reached a vault, for "nothing was written". */
export interface Recorded {
  readonly vault: OutputVault;
  readonly writes: string[];
}

/**
 * Wraps a vault: counts the calls that change it, and makes chosen calls throw (a full disk: `createBinary: "ENOSPC: no space left on device"`).
 * The failing call throws before it changes anything, like a write that is refused outright.
 */
export function recording(inner: OutputVault, failures: { createFolder?: string; createBinary?: string; modifyBinary?: string } = {}): Recorded {
  const writes: string[] = [];
  const attempt = (name: keyof typeof failures, path: string, run: () => Promise<void>): Promise<void> => {
    writes.push(`${name} ${path}`);
    const failure = failures[name];
    return failure === undefined ? run() : Promise.reject(new Error(failure));
  };
  return {
    writes,
    vault: {
      stat: (path) => inner.stat(path),
      createFolder: (path) => attempt("createFolder", path, () => inner.createFolder(path)),
      createBinary: (path, bytes) => attempt("createBinary", path, () => inner.createBinary(path, bytes)),
      modifyBinary: (path, bytes) => attempt("modifyBinary", path, () => inner.modifyBinary(path, bytes)),
    },
  };
}
