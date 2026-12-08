// Helpers for the reader tests only. Not part of the plugin: tsconfig.json leaves it out.
//   fakeReaderVault   an in-memory `ReaderVault` built from note texts. It has no way to write (the interface has none), keeps the
//                     list of the notes that were read, and can make a note unreadable, unindexed or throwing.
//   cacheOf           what Obsidian's metadata cache would hold for a note, made from its text by a small Markdown scan: the "yaml"
//                     section of a "---" block, the headings (with "#" marks, and with an underline), and the list items with their
//                     task character, none of them inside a fenced code block. The parsed frontmatter is not made here (no YAML
//                     parser is a dependency): the test gives it, as Obsidian would, or leaves it out for a block that is not valid YAML.
import type { ReaderFile, ReaderMetadata, ReaderVault } from "../reader";

export interface FakeNote {
  readonly content: string;
  /** The frontmatter as the cache holds it (parsed). Absent: the cache has none. */
  readonly frontmatter?: Readonly<Record<string, unknown>>;
}

interface Position {
  readonly start: { readonly line: number; readonly col: number; readonly offset: number };
  readonly end: { readonly line: number; readonly col: number; readonly offset: number };
}
const at = (start: number, end: number = start): Position => ({ start: { line: start, col: 0, offset: 0 }, end: { line: end, col: 0, offset: 0 } });

const FENCE = /^ {0,3}(```|~~~)/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const LIST = /^[ \t]*(?:>[ \t]*)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[(.)\](?:[ \t]|$))?/;

export function cacheOf(content: string, frontmatter?: Readonly<Record<string, unknown>>): ReaderMetadata {
  const lines = content.split(/\r\n|\r|\n/);
  const headings: { heading: string; level: number; position: Position }[] = [];
  const listItems: { task?: string; parent: number; position: Position }[] = [];
  const sections: { type: string; position: Position }[] = [];
  let first = 0;
  if ((lines[0] ?? "").trimEnd() === "---") {
    const close = lines.findIndex((line, i) => i > 0 && (line.trimEnd() === "---" || line.trimEnd() === "..."));
    if (close > 0) {
      sections.push({ type: "yaml", position: at(0, close) });
      first = close + 1;
    }
  }
  let inCode = false;
  for (let i = first; i < lines.length; i++) {
    const line = lines[i] as string;
    if (FENCE.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const atx = ATX.exec(line);
    const next = lines[i + 1] ?? "";
    if (atx) {
      headings.push({ heading: (atx[2] ?? "").trim(), level: (atx[1] as string).length, position: at(i) });
    } else if (line.trim() !== "" && !LIST.test(line) && /^ {0,3}(=+|-+)[ \t]*$/.test(next) && !/^ {0,3}-+[ \t]*$/.test(line)) {
      headings.push({ heading: line.trim(), level: next.trim().startsWith("=") ? 1 : 2, position: at(i, i + 1) });
      i++;
    } else {
      const item = LIST.exec(line);
      if (item) listItems.push({ ...(item[1] === undefined ? {} : { task: item[1] }), parent: -first, position: at(i) });
    }
  }
  return { ...(frontmatter === undefined ? {} : { frontmatter }), headings, listItems, sections };
}

export interface FakeReaderVault extends ReaderVault {
  /** The paths whose text was asked for, in order. */
  readonly reads: string[];
  /** The paths whose metadata was asked for, in order. */
  readonly lookups: string[];
}

export interface FakeReaderOptions {
  /** `read` rejects for these paths. */
  readonly unreadable?: readonly string[];
  /** `metadata` returns null for these paths. */
  readonly unindexed?: readonly string[];
  /** `metadata` throws for these paths. */
  readonly brokenCache?: readonly string[];
}

/** A vault of `notes` (path to text, or to a `FakeNote`). */
export function fakeReaderVault(notes: Readonly<Record<string, string | FakeNote>>, options: FakeReaderOptions = {}): FakeReaderVault {
  const note = (path: string): FakeNote => {
    const found = notes[path];
    if (found === undefined) throw new Error(`no such note: ${path}`);
    return typeof found === "string" ? { content: found } : found;
  };
  const reads: string[] = [];
  const lookups: string[] = [];
  const files: ReaderFile[] = Object.keys(notes).map((path) => ({ path, basename: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "") }));
  return {
    reads,
    lookups,
    markdownFiles: () => files,
    metadata(file) {
      lookups.push(file.path);
      if (options.brokenCache?.includes(file.path)) throw new Error("the cache is broken");
      if (options.unindexed?.includes(file.path)) return null;
      const found = note(file.path);
      return cacheOf(found.content, found.frontmatter);
    },
    read(file) {
      reads.push(file.path);
      if (options.unreadable?.includes(file.path)) return Promise.reject(new Error("EACCES: permission denied"));
      return Promise.resolve(note(file.path).content);
    },
  };
}
