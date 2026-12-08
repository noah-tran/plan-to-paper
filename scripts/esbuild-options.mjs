// The esbuild settings that decide what code runs in the plugin: the browser build of PDFKit (fflate deflate), the TrueType-only fontkit,
// the defines and the shim that make it load on mobile. esbuild.config.mjs (the plugin bundle) and scripts/bench.mjs (the benchmark of the
// real render path) both spread `browserBuild`, so the benchmark measures the code that users run and cannot drift from it. What differs
// (the entry, the output, the externals, minification, banner) stays with each caller.
import { fileURLToPath } from "node:url";

const fromRoot = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));

// PDFKit imports the full fontkit entry, which also registers WOFF/WOFF2 (with a brotli decoder), font
// collections and the complex-script shapers. We embed TrueType fonts and draw Latin text only, so the bare
// "fontkit" import resolves to a TrueType-only entry. Saves about 190 KB raw / 90 KB gzip.
export const fontkitTrueTypeOnly = {
  name: "fontkit-truetype-only",
  setup(build) {
    build.onResolve({ filter: /^fontkit$/ }, () => ({ path: fromRoot("src/pdf/fontkit-truetype.ts") }));
  },
};

// png-js imports fflate's async `unzlib`, whose worker (new Worker(URL.createObjectURL(new Blob(...)))) is then bundled.
// Only png-js's "fflate" import goes to a synchronous stand-in; PDFKit and unicode-trie keep the real module.
export const pngInflateWithoutWorker = {
  name: "png-inflate-without-worker",
  setup(build) {
    build.onResolve({ filter: /^fflate$/ }, (args) =>
      /[\\/]png-js[\\/]/.test(args.importer) ? { path: fromRoot("src/shims/png-inflate.ts") } : undefined,
    );
  },
};

/** @type {import("esbuild").BuildOptions} */
export const browserBuild = {
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2018",
  treeShaking: true,
  // `import font from "./x.ttf"` gives the file's bytes as a Uint8Array.
  loader: { ".ttf": "binary" },
  plugins: [fontkitTrueTypeOnly, pngInflateWithoutWorker],
  define: {
    // PDFKit's browser build derives an internal lookup key from import.meta.url when it loads.
    // CommonJS output leaves import.meta empty, which would make the plugin fail on load.
    "import.meta.url": JSON.stringify("file:///pdfkit/js/pdfkit.browser.mjs"),
    // Object.hasOwn needs iOS 15.4; Obsidian mobile supports iOS 15.0. PDFKit calls it on load.
    "Object.hasOwn": "hasOwnShim",
  },
  inject: [fromRoot("src/shims/has-own.ts")],
};
