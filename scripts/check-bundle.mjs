// Fails when the built plugin bundle depends on anything Obsidian mobile cannot provide.
// Usage: node scripts/check-bundle.mjs [path/to/main.js]   (default: main.js)
//
// 1. Every require("x") / import("x") must name a module Obsidian provides (allow-list below), and its
//    argument must be a plain string: a computed require(expression) cannot be checked, so it fails too.
// 2. No free (non-member) call may pass a Node built-in name as its only argument (catches renamed require helpers).
// 3. No "node:<built-in>" string may appear anywhere.
// 4. No regex lookbehind ((?<= or (?<!): Safari before 16.4 (iOS 15) cannot parse it, so the bundle would not load.
// 5. No worker or run-time code construction: `new Worker(`, `URL.createObjectURL(`, a bare `eval(` or `new Function(`.
// Free uses of Node globals (Buffer, process, __dirname, ...) are reported as warnings.
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";

const file = process.argv[2] ?? "main.js";
const bytes = readFileSync(file);
const code = bytes.toString("utf8");

const ALLOWED = [/^obsidian$/, /^@codemirror\//, /^@lezer\//];
const BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/, "")));
const isBuiltin = (spec) => {
  const bare = spec.replace(/^node:/, "");
  return spec.startsWith("node:") || BUILTINS.has(bare) || BUILTINS.has(bare.split("/")[0]);
};

const errors = [];
const warnings = [];
const at = (index) => {
  const line = code.slice(0, index).split("\n").length;
  const snippet = code.slice(Math.max(0, index - 40), index + 60).replace(/\s+/g, " ");
  return `line ${line}: …${snippet}…`;
};
const STRING = String.raw`(?:"([^"\\\n]*)"|'([^'\\\n]*)'|\x60([^\x60\\$]*)\x60)`;

// 1. require("x") and import("x") with a literal specifier.
const externals = new Set();
for (const m of code.matchAll(new RegExp(String.raw`(?<![\w$.])(require|import)\s*\(\s*${STRING}\s*\)`, "g"))) {
  const spec = m[2] ?? m[3] ?? m[4];
  externals.add(spec);
  if (!ALLOWED.some((re) => re.test(spec))) errors.push(`${m[1]}("${spec}") is not provided by Obsidian (${at(m.index)})`);
}
for (const m of code.matchAll(new RegExp(String.raw`(?<![\w$.])(require|import)\s*\((?!\s*${STRING}\s*\))`, "g"))) {
  errors.push(`${m[1]}(...) with a computed specifier cannot be checked (${at(m.index)})`);
}

// 2. any free (non-member) call whose only argument is a Node built-in name, e.g. a minified __require("fs").
for (const m of code.matchAll(new RegExp(String.raw`(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(\s*${STRING}\s*\)`, "g"))) {
  const spec = m[2] ?? m[3] ?? m[4];
  if (m[1] !== "require" && m[1] !== "import" && isBuiltin(spec)) {
    errors.push(`${m[1]}("${spec}") looks like a Node built-in import (${at(m.index)})`);
  }
}

// 3. "node:<built-in>" strings anywhere.
for (const m of code.matchAll(/["'\x60]node:([\w/]+)["'\x60]/g)) {
  if (BUILTINS.has(m[1]) || BUILTINS.has(m[1].split("/")[0])) errors.push(`"node:${m[1]}" string found (${at(m.index)})`);
}

// 4. Lookbehind assertions. Named groups, (?<name>...), are not matched.
for (const m of code.matchAll(/\(\?<[=!]/g)) {
  errors.push(`regex lookbehind ${m[0]} found; iOS before 16.4 cannot parse it (${at(m.index)})`);
}

// 5. Workers and run-time code: the plugin runs fully locally on the main thread and builds neither workers nor code from strings.
const DYNAMIC_CODE = [
  [/(?<![\w$.])new\s+Worker\s*\(/g, "new Worker("],
  [/URL\s*\.\s*createObjectURL\s*\(/g, "URL.createObjectURL("],
  [/(?<![\w$.])eval\s*\(/g, "eval("],
  [/(?<![\w$.])new\s+Function\s*\(/g, "new Function("],
];
for (const [pattern, name] of DYNAMIC_CODE) {
  for (const m of code.matchAll(pattern)) errors.push(`${name} found; the bundle must not create workers or run code built from strings (${at(m.index)})`);
}

// Warnings: free Node globals. Guarded uses (typeof x !== "undefined") are fine at runtime but worth a look.
for (const m of code.matchAll(/(?<![\w$./])(Buffer|process)\s*\.|(?<![\w$./])(__dirname|__filename|setImmediate)\b/g)) {
  warnings.push(`Node global "${m[1] ?? m[2]}" (${at(m.index)})`);
}

const unique = (list) => [...new Set(list)];
for (const w of unique(warnings)) console.warn(`warning: ${w}`);
for (const e of unique(errors)) console.error(`error: ${e}`);
console.log(`${file}: ${bytes.length} bytes; external modules: ${[...externals].join(", ") || "none"}`);
if (errors.length) {
  console.error(`check-bundle: FAILED (${unique(errors).length} problem(s)); the bundle must run without Node or Electron and parse on iOS 15.`);
  process.exit(1);
}
console.log("check-bundle: OK (no Node built-ins, only Obsidian-provided modules).");
