// `npm run bench`: a record of how the real render path behaves on this machine. Not a gate on time.
//
// It bundles scripts/bench-entry.ts with the plugin's own browser settings (scripts/esbuild-options.mjs: PDFKit's browser build, fflate,
// the TrueType-only fontkit), then runs each case in a fresh Node process (so the cold run is cold), through the real pacer (16 ms slice),
// the yield of src/yield.ts and the real `renderPlannerPdf`. Per case it prints the total time of a cold run and of the warm runs, the
// phases (read, prepare, draw, save), the yields, the longest stretch of work without a yield and where it ended (the automated
// stand-in for "no main-thread task over 100 ms"), the longest gap between progress reports, the latency of a cancel in the middle of
// the drawing, and the heap after the drawing.
//
// Exit code: 1 only for a functional or byte failure (a case that throws, a wrong page count, bytes with a checkpoint that differ from
// bytes without one, a cancel that does not stop the run). Time never fails it: it prints WARN when a total is over 5 s or the longest
// stretch is over 100 ms. Node is not Electron (no rendering, another V8, no input), so this is a record; the manual profile in
// Obsidian is the acceptance.
//
// Usage: node scripts/bench.mjs [--runs N] [--only <case>] [--extreme] [--strict-hashes] [--out results.json]
//   --runs N          warm runs after the cold one (default 2)
//   --only <case>     one case (the names are printed in the heading of each)
//   --extreme         also the largest planner the dialog allows (4,081 pages); takes about 40 s with --runs 0 and about 75 s with the two default warm runs
//   --strict-hashes   also fail when a reference planner's SHA-256 differs from the one recorded in bench-entry.ts (re-recorded when the plugin was renamed to "Plan to Paper"; the name is in the PDF).
//                     Off by default: a change of layout, fonts or PDFKit changes the bytes, which is not a bug.
//   --out <file>      writes the results as JSON
// When GITHUB_STEP_SUMMARY is set, a Markdown table is appended to it (the job summary of the CI run).
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import { browserBuild } from "./esbuild-options.mjs";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const runs = Number(option("--runs") ?? 2);
const only = option("--only");
const extreme = args.includes("--extreme");
const strictHashes = args.includes("--strict-hashes");
const outFile = option("--out");
if (!Number.isInteger(runs) || runs < 0) {
  console.log("bench: --runs must be a whole number of 0 or more");
  process.exit(1);
}

const TOTAL_WARN_MS = 5000;
const STRETCH_WARN_MS = 100;

/** The cases, in the order they run: a one-line description each. The names are those of scripts/bench-entry.ts. */
const CASES = [
  ["a5-year", "blank year 2027, A5 portrait"],
  ["a4-year", "blank year 2027, A4 portrait"],
  ["eink-year", "blank year 2027, e-ink 10 in 3:4"],
  ["a4-landscape-dotted-week", "blank year 2027, A4 landscape, left-handed, 1 dotted page per week"],
  ["fixture-week", "prefilled week 2026-12-05 from the fixture vault"],
  ["fixture-year", "prefilled year 2026 from the fixture vault"],
  ["dense-year", "prefilled year 2027, the fixture week on every week (1,431 items, 212 excerpts)"],
  ["reader-3500", "the reader alone on a generated vault of 3,500 notes"],
  ...(extreme ? [["a5-10-dotted-per-day", "blank year 2027, A5, 10 dotted pages per day (4,081 pages)"]] : []),
].filter(([name]) => only === undefined || name === only);

if (CASES.length === 0) {
  console.log(`bench: no case named "${only}"`);
  process.exit(1);
}

const fixed = (value, digits = 0) => (Number.isFinite(value) ? value.toFixed(digits) : "n/a");
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const failures = [];
const warnings = [];
const results = [];

const work = mkdtempSync(join(tmpdir(), "plan-to-paper-bench-"));
try {
  const bundle = join(work, "bench-entry.cjs");
  await esbuild.build({
    ...browserBuild,
    entryPoints: [join(root, "scripts/bench-entry.ts")],
    outfile: bundle,
    absWorkingDir: root,
    // The same minified code as the plugin. Node's own modules are provided by the process (the entry reads the fixture vault).
    minify: true,
    logLevel: "warning",
    external: ["node:*"],
  });

  console.log(`Plan to Paper bench: Node ${process.version}, ${cpus()[0]?.model.trim() ?? "unknown CPU"} (${cpus().length} cores), ${runs} warm run(s) after the cold one`);
  console.log(`WARN is printed for a total over ${TOTAL_WARN_MS} ms or a longest stretch over ${STRETCH_WARN_MS} ms; neither fails the bench.\n`);

  for (const [name, description] of CASES) {
    const started = Date.now();
    const child = spawnSync(process.execPath, ["--expose-gc", bundle, name, String(runs), root], { encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
    const line = (child.stdout ?? "").split("\n").find((text) => text.startsWith("BENCH_RESULT "));
    console.log(`== ${name}: ${description}`);
    if (child.error !== undefined || line === undefined) {
      const why = child.error?.message ?? `no result (exit ${child.status}): ${(child.stderr ?? "").trim().slice(0, 500)}`;
      failures.push(`${name}: the case did not run: ${why}`);
      console.log(`   FAIL ${why}\n`);
      continue;
    }
    const result = JSON.parse(line.slice("BENCH_RESULT ".length));
    for (const problem of result.problems ?? []) {
      failures.push(`${name}: ${problem}`);
      console.log(`   FAIL ${problem}`);
    }
    if (result.runs === undefined) {
      console.log("");
      continue;
    }
    const [cold, ...warm] = result.runs;
    const describeRun = (label, run) => {
      // The reader-only case has no drawing: its total is the reading.
      const phases = run.pages === 0 ? `read ${fixed(run.readMs)}` : `${run.notes > 0 ? `read ${fixed(run.readMs)}, ` : ""}import ${fixed(run.importMs)}, prepare ${fixed(run.prepareMs)}, draw ${fixed(run.drawMs)}, save ${fixed(run.saveMs)}`;
      console.log(
        `   ${label}: total ${fixed(run.totalMs)} ms (${phases}), ` +
          `${run.yields} yields, longest stretch ${fixed(run.longestMs, 1)} ms at ${run.longestAt || "n/a"}, longest gap between progress reports ${fixed(run.gapMs)} ms`,
      );
      if (run.totalMs > TOTAL_WARN_MS) warnings.push(`${name} (${label}): total ${fixed(run.totalMs)} ms is over ${TOTAL_WARN_MS} ms`);
      if (run.longestMs > STRETCH_WARN_MS) warnings.push(`${name} (${label}): longest stretch ${fixed(run.longestMs, 1)} ms at ${run.longestAt} is over ${STRETCH_WARN_MS} ms`);
    };
    describeRun("cold", cold);
    warm.forEach((run, index) => describeRun(`warm ${index + 1}`, run));
    const size = cold.bytes > 0 ? `${cold.pages} pages, ${(cold.bytes / 1048576).toFixed(2)} MiB` : `${cold.notes} notes, ${cold.items} items`;
    const cancelText = result.cancel === undefined ? "n/a" : "latencyMs" in result.cancel ? `${fixed(result.cancel.latencyMs, 1)} ms` : `n/a (${result.cancel.skipped})`;
    const heapText = result.heapMB === undefined ? "n/a" : `${fixed(result.heapMB, 1)} MB${result.heapCollected ? "" : " (not collected: run with --expose-gc)"}`;
    console.log(`   ${size}; cancel latency ${cancelText} (the window adds at most one 16 ms slice)${result.heapMB === undefined ? "" : `; heap after drawing ${heapText}`}`);
    if (result.identical !== null) console.log(`   bytes with a checkpoint equal to bytes without one: ${result.identical ? "yes" : "NO"}`);
    if (result.referenceMatches !== null && result.referenceMatches !== undefined) {
      if (result.referenceMatches) console.log("   SHA-256 equals the reference recorded in bench-entry.ts: yes");
      else if (strictHashes) {
        failures.push(`${name}: SHA-256 differs from the reference recorded in bench-entry.ts (${result.referenceSha})`);
        console.log("   FAIL SHA-256 differs from the reference recorded in bench-entry.ts");
      } else console.log("   SHA-256 differs from the reference recorded in bench-entry.ts (informational: a change of layout, fonts or PDFKit changes the bytes; --strict-hashes fails on it)");
    }
    console.log(`   (${((Date.now() - started) / 1000).toFixed(1)} s)\n`);
    results.push({ name, description, size, cold, warm, cancel: result.cancel, heapMB: result.heapMB, identical: result.identical, referenceMatches: result.referenceMatches });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

for (const text of warnings) console.log(`WARN ${text}`);
for (const text of failures) console.log(`FAIL ${text}`);
console.log(`bench: ${CASES.length} case(s), ${warnings.length} warning(s), ${failures.length} failure(s)`);

if (outFile !== undefined) writeFileSync(outFile, JSON.stringify({ node: process.version, cpu: cpus()[0]?.model.trim(), runs, results, warnings, failures }, null, 2));

const summaryFile = process.env.GITHUB_STEP_SUMMARY;
if (summaryFile !== undefined && summaryFile !== "") {
  const rows = results.map((r) => {
    const all = [r.cold, ...r.warm];
    const longest = all.reduce((best, run) => (run.longestMs > best.longestMs ? run : best), all[0]);
    const cancel = r.cancel === undefined || !("latencyMs" in r.cancel) ? "n/a" : fixed(r.cancel.latencyMs, 1);
    return `| ${r.name} | ${r.size} | ${fixed(r.cold.totalMs)} | ${r.warm.length > 0 ? fixed(median(r.warm.map((run) => run.totalMs))) : "n/a"} | ${r.cold.yields} | ${fixed(longest.longestMs, 1)} (${longest.longestAt || "n/a"}) | ${fixed(Math.max(...all.map((run) => run.gapMs)))} | ${cancel} | ${r.heapMB === undefined ? "n/a" : fixed(r.heapMB, 1)} | ${r.identical === null ? "n/a" : r.identical ? "yes" : "NO"} |`;
  });
  const summary = [
    "### Plan to Paper benchmark (recorded, not a gate)",
    "",
    `Node ${process.version}, ${cpus()[0]?.model.trim() ?? "unknown CPU"}, ${cpus().length} cores; ${runs} warm run(s) after one cold run. A CI runner is not a reference desktop: read these as a record over time.`,
    "",
    "| Case | Size | Cold total (ms) | Warm total, median (ms) | Yields | Longest stretch (ms, where) | Longest gap between progress reports (ms) | Cancel latency (ms) | Heap after drawing (MB) | Bytes equal without checkpoint |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
    warnings.length === 0 ? "No warnings." : ["Warnings (time is not a gate):", "", ...warnings.map((text) => `- ${text}`)].join("\n"),
    ...(failures.length === 0 ? [] : ["", "Failures:", "", ...failures.map((text) => `- ${text}`)]),
    "",
  ].join("\n");
  appendFileSync(summaryFile, summary);
}

process.exit(failures.length === 0 ? 0 : 1);
