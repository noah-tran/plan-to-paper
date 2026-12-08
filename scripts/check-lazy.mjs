// Checks that Obsidian's startup does not load the PDF code (run by `npm run build`, after the production bundle).
//
// PDFKit's setup and the font bytes are large, and the plugin only needs them when a PDF is written, so src/main.ts
// loads them with `import()` on first use. A single static `import` of src/pdf/, src/render/, src/fonts.ts, assets/ or a package
// from node_modules/ anywhere in the code that main.ts reaches at load would pull all of it into the startup. This reads
// the import graph that esbuild.config.mjs writes (main.meta.json) and walks it from every file that runs at load,
// following every import except `import()`. Those files are src/main.ts and every input that no other input imports:
// esbuild's `inject` files (src/shims/has-own.ts) are such inputs, run before main.ts and are not reached from it, so a
// PDF import in a shim would otherwise go unseen. It fails, with the chain of files, when a forbidden file is reached.
//
// Usage: node scripts/check-lazy.mjs [path/to/main.meta.json]   (default: main.meta.json)
import { readFileSync } from "node:fs";

const ENTRY = "src/main.ts";
const FORBIDDEN = [(p) => p.startsWith("src/pdf/"), (p) => p.startsWith("src/render/"), (p) => p === "src/fonts.ts", (p) => p.startsWith("assets/"), (p) => p.startsWith("node_modules/")];
const isForbidden = (file) => FORBIDDEN.some((test) => test(file));
const metaPath = process.argv[2] ?? "main.meta.json";

const { inputs } = JSON.parse(readFileSync(metaPath, "utf8"));
if (!inputs[ENTRY]) {
  console.error(`FAIL  ${ENTRY} is not in ${metaPath}: the entry point of the build changed, so this check has to change too.`);
  process.exit(1);
}

// The files that run at load: the entry, and each input that nothing imports (statically or by import()), which is how an
// `inject` file shows up. A file that is only imported by import() is not one of them: it has an importer.
const imported = new Set(Object.values(inputs).flatMap((input) => (input.imports ?? []).filter((edge) => !edge.external).map((edge) => edge.path)));
const roots = [ENTRY, ...Object.keys(inputs).filter((file) => file !== ENTRY && !imported.has(file))];

// Breadth-first from the roots, remembering how each file was reached.
const via = new Map(roots.map((file) => [file, null]));
const queue = [...roots];
const reached = [];
while (queue.length > 0) {
  const file = queue.shift();
  for (const edge of inputs[file]?.imports ?? []) {
    if (edge.kind === "dynamic-import" || edge.external || via.has(edge.path)) continue;
    via.set(edge.path, file);
    queue.push(edge.path);
  }
}
// Only the first file of each forbidden stretch is named: what it imports in turn is no news.
for (const file of via.keys()) {
  const parent = via.get(file);
  if (isForbidden(file) && (parent === null || !isForbidden(parent))) reached.push(file);
}

const chain = (file) => {
  const path = [];
  for (let at = file; at !== null; at = via.get(at)) path.unshift(at);
  return path.join(" -> ");
};

// The same files must still be in the build, loaded on demand: if the lazy part vanished, this check proves nothing.
const lazy = Object.keys(inputs).filter((p) => p.startsWith("src/pdf/") || p.startsWith("src/render/"));
if (lazy.length === 0) {
  console.error("FAIL  no file of src/pdf/ or src/render/ is in the build: the lazy part is gone, so this check has to change too.");
  process.exit(1);
}

if (reached.length > 0) {
  console.error(`FAIL  the PDF code loads at startup (a static import, not import(), from main.ts or an injected file):\n  ${reached.map(chain).join("\n  ")}`);
  process.exit(1);
}
const injected = roots.filter((file) => file !== ENTRY);
console.log(`PASS  ${via.size} files are reached from ${ENTRY}${injected.length > 0 ? ` and ${injected.join(", ")}` : ""} without import(); none is under src/pdf/, src/render/, src/fonts.ts, assets/ or node_modules/ (${lazy.length} PDF files are loaded on demand).`);
