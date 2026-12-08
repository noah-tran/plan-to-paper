import eslint from "@eslint/js";
import { builtinModules } from "node:module";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

// Node built-in module names without the "node:" prefix (the prefixed form is covered by the "node:*" pattern).
const NODE_BUILTINS = builtinModules.filter((name) => !name.startsWith("_") && !name.startsWith("node:"));
const NODE_MESSAGE = "src/core, src/pdf, src/render and the pure settings files run on mobile: no Node built-ins.";
// Pure files outside src/core: the settings, the date format of the daily notes, the data behind the settings tab, the rules of
// the create dialog, one run of "create a planner" (src/generate.ts, which gets the vault, the question and the drawing passed
// in), the output path and the writer (which reaches the vault through an interface) and the text of the overwrite confirmation, and the
// parsers of the vault reader (src/vault/parse/: a task line, a property), and the reader itself (src/vault/reader.ts with the daily-note
// rules and the excerpt, which reach the vault through an interface), and the placement of what it read (src/vault/placement.ts), and the progress window's text and controller,
// and the preview strip's controller, its elements and the drawing of its thumbnails (src/ui/preview*.ts: plain DOM, with pdf.js passed in).
// Only src/ui/settings.ts, src/ui/overwrite-modal.ts, src/ui/create-modal.ts, src/ui/details-modal.ts, src/ui/progress-modal.ts, src/ui/notice.ts, src/vault/obsidian-vault.ts,
// src/vault/obsidian-reader-vault.ts (types only) and src/main.ts use the Obsidian API.
const PURE_FILES = [
  "src/settings.ts",
  "src/dateFormat.ts",
  "src/generate.ts",
  "src/yield.ts",
  "src/ui/settings-fields.ts",
  "src/ui/create-form.ts",
  "src/ui/overwrite-text.ts",
  "src/ui/progress-text.ts",
  "src/ui/progress.ts",
  "src/ui/preview.ts",
  "src/ui/preview-render.ts",
  "src/ui/preview-strip.ts",
  "src/vault/output-path.ts",
  "src/vault/output.ts",
  "src/vault/output-notices.ts",
  "src/vault/parse/**/*.ts",
  "src/vault/reader.ts",
  "src/vault/daily-notes.ts",
  "src/vault/excerpt.ts",
  "src/vault/placement.ts",
];
const PURE_TESTS = [
  "src/settings*.test.ts",
  "src/dateFormat*.test.ts",
  "src/generate*.test.ts",
  "src/yield*.test.ts",
  "src/ui/settings-fields*.test.ts",
  "src/ui/create-form*.test.ts",
  "src/ui/overwrite-text*.test.ts",
  "src/ui/progress-text*.test.ts",
  "src/ui/progress.test.ts",
  "src/ui/preview*.test.ts",
  "src/vault/output*.test.ts",
  "src/vault/parse/**/*.test.ts",
  "src/vault/reader*.test.ts",
  "src/vault/placement*.test.ts",
];

export default defineConfig(
  { ignores: ["main.js", "coverage/**", "node_modules/**"] },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["src/**/*.ts"],
    rules: {
      // The plugin must stay quiet: nothing is logged on load or during normal use.
      "no-console": "error",
    },
  },
  {
    // A check of Obsidian's community-directory scan, for the code that ships (the files that the root tsconfig.json includes: type
    // information is needed). Obsidian's controls have a then(): returning one from a callback that should return nothing is reported.
    // (The scan's other checks that matter here: scripts/check-min-app-version.mjs, run by `npm run lint`, and the ban below.)
    files: ["src/**/*.ts"],
    ignores: ["src/**/*.test.ts", "src/**/test-support.ts", "src/**/test/**"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  {
    // The scan reports `createElement(...)` on any document (`document` or `contentEl.ownerDocument`). The files that ship build
    // their elements with Obsidian's `createEl`, `createDiv` and `createSpan`. The pure files are left out: src/ui/preview*.ts take
    // a document that is passed in (see PURE_FILES), and the scan does not report them.
    files: ["src/**/*.ts"],
    ignores: ["src/**/*.test.ts", "src/**/test-support.ts", "src/**/test/**", ...PURE_FILES],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name=/^createElement(NS)?$/]",
          message: "Build elements with Obsidian's createEl, createDiv and createSpan, not createElement.",
        },
      ],
    },
  },
  {
    // test/ holds the PDF check: Node APIs are fine there (it never ships), the Obsidian API is not.
    files: ["test/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "obsidian", message: "Tests run in Node: the Obsidian API is not there." }],
        },
      ],
    },
  },
  {
    files: ["src/core/**/*.ts", "src/pdf/**/*.ts", "src/render/**/*.ts", ...PURE_FILES, ...PURE_TESTS],
    rules: {
      // The core and the PDF writer have no Obsidian dependency. Tests too, and the pure settings files.
      "no-restricted-imports": [
        "error",
        { paths: [{ name: "obsidian", message: "src/core, src/pdf, src/render and the pure settings files must not import the Obsidian API." }] },
      ],
    },
  },
  {
    files: ["src/core/**/*.ts", "src/pdf/**/*.ts", "src/render/**/*.ts", ...PURE_FILES],
    ignores: ["src/**/*.test.ts", "src/**/test-support.ts", "src/**/test/**"],
    rules: {
      // The core and the PDF writer run on mobile: no Obsidian API and no Node built-in (mobile has neither).
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "obsidian", message: "src/core, src/pdf, src/render and the pure settings files must not import the Obsidian API." },
            // Exact bare names ("fs", "path", ...). A pattern would match any path segment, so "./util" or
            // "some-lib/path" would be rejected as well.
            ...NODE_BUILTINS.map((name) => ({ name, message: NODE_MESSAGE })),
          ],
          // "node:fs", and subpaths of built-ins ("fs/promises").
          patterns: [{ group: ["node:*", ...NODE_BUILTINS.map((name) => `${name}/*`)], message: NODE_MESSAGE }],
        },
      ],
    },
  },
);
