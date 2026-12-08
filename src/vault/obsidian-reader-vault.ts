// The real vault behind the reader's narrow interface (src/vault/reader.ts). With src/vault/obsidian-vault.ts, the only file of src/vault/
// that knows Obsidian, and it imports only types: it needs no value of the API at runtime. It only reads. Everything it calls is
// declared in the typings of Obsidian 0.13.8 (the oldest version that the manifest supports): `Vault.getMarkdownFiles()`,
// `Vault.cachedRead(file)`, `MetadataCache.getFileCache(file)` (returns `CachedMetadata | null`) and `TFile.path` and
// `TFile.basename`. The cache's `listItems` (with `task`), `frontmatter`, `headings` and `sections` of `CachedMetadata`, and the
// `position` of each (start and end `Loc` with `line`), are declared there too. Lines count from 0.
import type { App, TFile } from "obsidian";
import { strings } from "../core/i18n";
import type { ReaderFile, ReaderMetadata, ReaderVault } from "./reader";

export function fromObsidianApp(app: Pick<App, "vault" | "metadataCache">): ReaderVault {
  // The reader hands files back by value; `cachedRead` and `getFileCache` want the vault's own object.
  let byPath = new Map<string, TFile>();
  const fileOf = (file: ReaderFile): TFile => {
    const found = byPath.get(file.path);
    if (found === undefined) throw new Error(strings().ui("readerNotInVault", { path: file.path }));
    return found;
  };
  return {
    markdownFiles(): readonly ReaderFile[] {
      const files = app.vault.getMarkdownFiles();
      byPath = new Map(files.map((file) => [file.path, file]));
      return files.map((file) => ({ path: file.path, basename: file.basename }));
    },
    metadata(file: ReaderFile): ReaderMetadata | null {
      // `CachedMetadata` has the shape of `ReaderMetadata`; the `frontmatter` of Obsidian is typed with `any` values.
      return app.metadataCache.getFileCache(fileOf(file));
    },
    read(file: ReaderFile): Promise<string> {
      return app.vault.cachedRead(fileOf(file));
    },
  };
}
