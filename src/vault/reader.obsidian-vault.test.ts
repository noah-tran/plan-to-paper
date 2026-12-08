// The adapter between the reader's narrow vault and `app.vault` / `app.metadataCache`, against a stand-in for the parts of the Obsidian
// API that it calls: getMarkdownFiles, cachedRead, getFileCache, and the path and basename of a file. The stand-in is a proxy that
// throws when anything else is touched, so a call to a method that writes (or any other method) fails the test. What Obsidian itself
// returns is checked by hand in a dev vault. The adapter imports only types from "obsidian", so nothing is mocked (and this test imports nothing from it either: the pure-file rule of ESLint applies).
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../settings";
import { fromObsidianApp } from "./obsidian-reader-vault";
import { readVault } from "./reader";

type App = Parameters<typeof fromObsidianApp>[0];
type TFile = { path: string; basename: string; extension: string };
type Cache = { listItems?: unknown[]; frontmatter?: unknown; headings?: unknown[]; sections?: unknown[] } | null;

/** An object that allows only the named members. */
function only<T extends object>(label: string, members: T): T {
  return new Proxy(members, {
    get(target, property, receiver) {
      if (typeof property === "symbol" || property in target) return Reflect.get(target, property, receiver) as unknown;
      throw new Error(`${label}.${String(property)} must not be used by the reader`);
    },
  });
}

function standIn(files: Record<string, { content: string; cache: Cache }>) {
  const calls: string[] = [];
  const tfiles = Object.keys(files).map((path) => ({ path, basename: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, ""), extension: "md" }) as TFile);
  const app = {
    vault: only("vault", {
      getMarkdownFiles: () => {
        calls.push("getMarkdownFiles");
        return tfiles;
      },
      cachedRead: (file: TFile) => {
        calls.push(`cachedRead ${file.path}`);
        if (!tfiles.includes(file)) return Promise.reject(new Error("not a file of this vault"));
        return Promise.resolve((files[file.path] as { content: string }).content);
      },
    }),
    metadataCache: only("metadataCache", {
      getFileCache: (file: TFile) => {
        calls.push(`getFileCache ${file.path}`);
        if (!tfiles.includes(file)) throw new Error("not a file of this vault");
        return (files[file.path] as { cache: Cache }).cache;
      },
    }),
  } as unknown as App;
  return { app, calls, tfiles };
}

describe("fromObsidianApp", () => {
  const position = (line: number) => ({ start: { line, col: 0, offset: 0 }, end: { line, col: 0, offset: 0 } });

  it("lists the Markdown files with their path and basename, from the vault", () => {
    const { app } = standIn({ "Daily/2026-12-05.md": { content: "", cache: null }, "Home.md": { content: "", cache: null } });
    expect(fromObsidianApp(app).markdownFiles()).toEqual([
      { path: "Daily/2026-12-05.md", basename: "2026-12-05" },
      { path: "Home.md", basename: "Home" },
    ]);
  });

  it("hands the vault's own file object to the cache and to cachedRead", async () => {
    const { app, calls, tfiles } = standIn({ "A.md": { content: "text", cache: { listItems: [] } } });
    const vault = fromObsidianApp(app);
    const [file] = vault.markdownFiles();
    expect(file).toBeDefined();
    expect(vault.metadata(file as never)).toEqual({ listItems: [] });
    await expect(vault.read(file as never)).resolves.toBe("text");
    expect(calls).toEqual(["getMarkdownFiles", "getFileCache A.md", "cachedRead A.md"]);
    expect(tfiles).toHaveLength(1);
  });

  it("gives null when the cache has nothing for the file", () => {
    const { app } = standIn({ "A.md": { content: "", cache: null } });
    const vault = fromObsidianApp(app);
    expect(vault.metadata(vault.markdownFiles()[0] as never)).toBeNull();
  });

  it("refuses a file that the last listing did not hold, instead of guessing", () => {
    const { app } = standIn({ "A.md": { content: "", cache: null } });
    const vault = fromObsidianApp(app);
    vault.markdownFiles();
    expect(() => vault.metadata({ path: "Gone.md", basename: "Gone" })).toThrow("The note Gone.md is not in the vault.");
    expect(() => vault.read({ path: "Gone.md", basename: "Gone" })).toThrow("The note Gone.md is not in the vault.");
  });

  it("works end to end through the reader, touching nothing but the three calls", async () => {
    const { app, calls } = standIn({
      "Daily/2026-12-05.md": {
        content: "# Day\n- [ ] Call 📅 2026-12-06\n## Notes\nHello\n",
        cache: {
          listItems: [{ task: " ", parent: -1, position: position(1) }],
          headings: [
            { heading: "Day", level: 1, position: position(0) },
            { heading: "Notes", level: 2, position: position(2) },
          ],
          sections: [],
        },
      },
      "People/Alice.md": { content: "---\nbirthday: 1990-12-07\n---\n", cache: { frontmatter: { birthday: "1990-12-07", position: position(0) }, sections: [{ type: "yaml", position: position(0) }] } },
    });
    const settings = { dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" }, prefill: DEFAULT_SETTINGS.prefill };
    const result = await readVault(fromObsidianApp(app), { start: "2026-12-05", end: "2026-12-11" }, settings);
    expect(result.items.map((item) => [item.date, item.kind, item.text])).toEqual([
      ["2026-12-06", "task", "Call"],
      ["2026-12-07", "date", "Alice"],
    ]);
    expect(Object.fromEntries(result.excerpts)).toEqual({ "2026-12-05": "Hello" });
    expect(calls.every((call) => /^(getMarkdownFiles|getFileCache |cachedRead )/.test(call))).toBe(true);
  });
});
