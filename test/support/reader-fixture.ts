// Loads a fixture vault of test/vaults/ into the in-memory vault of the reader tests: every .md file under the folder is a note (the
// .json files next to them are not notes). The parsed frontmatter of a note cannot come from a YAML parser (none is a dependency), so
// a file `frontmatter.json` in the folder gives it, by note path, as Obsidian's cache would hold it; a note that is not in it has none.
//
// For the no-other-writes test (src/generate.prefill.integration.test.ts) the same fixture is also seeded into a `TestVault` (the
// in-memory vault or a real directory of src/vault/test-support.ts) and read back from there: `seedFixture` and `readerVaultOver`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { ReaderFile } from "../../src/vault/reader";
import { cacheOf, fakeReaderVault, type FakeNote, type FakeReaderOptions, type FakeReaderVault } from "../../src/vault/reader-test-support";
import type { TestVault } from "../../src/vault/test-support";

/** The parsed frontmatter of the notes of a fixture, by note path, from its `frontmatter.json` (none: no note has any). */
export function readFixtureFrontmatter(dir: URL): Record<string, Record<string, unknown>> {
  const sidecar = new URL("frontmatter.json", dir);
  return existsSync(sidecar) ? (JSON.parse(readFileSync(sidecar, "utf8")) as Record<string, Record<string, unknown>>) : {};
}

export function readFixtureNotes(dir: URL): Record<string, FakeNote> {
  const frontmatter = readFixtureFrontmatter(dir);
  const notes: Record<string, FakeNote> = {};
  const paths = (readdirSync(dir, { recursive: true, encoding: "utf8" }) as string[]).map((p) => p.split("\\").join("/")).filter((p) => p.endsWith(".md")).sort();
  for (const path of paths) {
    const fields = frontmatter[path];
    notes[path] = { content: readFileSync(new URL(path, dir), "utf8"), ...(fields === undefined ? {} : { frontmatter: fields }) };
  }
  return notes;
}

export function readFixtureVault(dir: URL, options: FakeReaderOptions = {}): FakeReaderVault {
  return fakeReaderVault(readFixtureNotes(dir), options);
}

/** Puts every note of a fixture into a test vault, the way a user's vault holds them: not through the output writer. */
export function seedFixture(vault: TestVault, dir: URL): void {
  for (const [path, note] of Object.entries(readFixtureNotes(dir))) vault.seed(path, note.content);
}

/**
 * The reader's view of a test vault: its Markdown files are the files of the vault whose path ends in ".md" (the PDF output and the
 * folders are not notes), their text is read from the vault, and the cache of a note is made from its text like the other reader
 * tests do, with the parsed frontmatter given by path (`frontmatter`, as in a fixture's frontmatter.json). It only reads. `reads` and
 * `lookups` list the paths whose text and metadata were asked for.
 */
export function readerVaultOver(vault: TestVault, frontmatter: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {}, options: FakeReaderOptions = {}): FakeReaderVault {
  const decoder = new TextDecoder();
  const reads: string[] = [];
  const lookups: string[] = [];
  const textOf = (path: string): string => {
    const bytes = vault.read(path);
    if (bytes === null) throw new Error(`no such note: ${path}`);
    return decoder.decode(bytes);
  };
  return {
    reads,
    lookups,
    markdownFiles(): readonly ReaderFile[] {
      return [...vault.snapshot()]
        .filter(([path, entry]) => entry.kind === "file" && path.endsWith(".md"))
        .map(([path]) => ({ path, basename: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "") }));
    },
    metadata(file) {
      lookups.push(file.path);
      if (options.brokenCache?.includes(file.path)) throw new Error("the cache is broken");
      if (options.unindexed?.includes(file.path)) return null;
      return cacheOf(textOf(file.path), frontmatter[file.path]);
    },
    read(file) {
      reads.push(file.path);
      if (options.unreadable?.includes(file.path)) return Promise.reject(new Error("EACCES: permission denied"));
      return Promise.resolve(textOf(file.path));
    },
  };
}
