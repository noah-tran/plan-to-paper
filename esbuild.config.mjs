// Bundles src/main.ts into main.js (the file Obsidian loads).
//   node esbuild.config.mjs              -> watch mode (npm run dev)
//   node esbuild.config.mjs production   -> one-shot minified build (npm run build)
//
// main.js must run in Obsidian's browser runtimes (desktop renderer and mobile WebView), so Node
// built-ins are NOT marked external: if any dependency imports one, the build fails.
// scripts/check-bundle.mjs re-checks the output, and scripts/check-lazy.mjs reads the import graph that the production
// build writes to main.meta.json (a build output, not committed) to check that the PDF code is still loaded on first use.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
// The settings that decide what code runs (browser build of PDFKit, TrueType-only fontkit, defines, shim) are shared with the benchmark.
import { browserBuild } from "./scripts/esbuild-options.mjs";

const production = process.argv[2] === "production";
const fromRoot = (relative) => fileURLToPath(new URL(relative, import.meta.url));

// main.js is the only file users install, so the licenses of everything bundled into it travel inside it.
// @noble/* are inlined by PDFKit's own build. Update this list when a bundled dependency changes.
const BUNDLED_PACKAGES = [
  "pdfkit",
  "@noble/hashes",
  "@noble/ciphers",
  "fontkit",
  "restructure",
  "linebreak",
  "unicode-properties",
  "unicode-trie",
  "fflate",
  "png-js",
];
const licenseOf = (name) => readFileSync(fromRoot(`./node_modules/${name}/LICENSE`), "utf8").trim();
const notices = [
  "Plan to Paper (MIT) bundles the following software and font under their own licenses.",
  ...BUNDLED_PACKAGES.map((name) => `\n== ${name}\n${licenseOf(name)}`),
  `\n== Atkinson Hyperlegible Next (font, embedded)\n${readFileSync(fromRoot("./assets/fonts/OFL.txt"), "utf8").trim()}`,
].join("\n");

/** @type {import("esbuild").BuildOptions} */
const options = {
  ...browserBuild,
  entryPoints: ["src/main.ts"],
  outfile: "main.js",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  minify: production,
  // Provided by Obsidian at runtime. Nothing else may stay external.
  external: ["obsidian", "@codemirror/*", "@lezer/*"],
  banner: { js: `/*!\n${notices.replaceAll("*/", "* /")}\n*/` },
};

if (production) {
  const result = await esbuild.build({ ...options, metafile: true });
  writeFileSync(fromRoot("./main.meta.json"), JSON.stringify(result.metafile));
} else {
  const context = await esbuild.context(options);
  await context.watch();
}
