// Fails when the plugin uses an Obsidian API whose `@since` tag in obsidian.d.ts is newer than `minAppVersion` in manifest.json.
// Why this exists: Obsidian's community-directory scan reports the plain `@since` of an API (the no-unsupported-api rule of
// eslint-plugin-obsidianmd 0.6.0 lowers a version when older typings had the member in a shape the call fits, so it does not
// reproduce the scan). This check follows the scan: the version of a use is the `@since` of the declaration it resolves to (of the overload a call resolves to). Tests are not shipped, so they are skipped.
//
// Usage: node scripts/check-min-app-version.mjs [--list] [--min <version>]
//   --list  prints every dated use, not only the ones that are too new
//   --min   checks against that version instead of the minAppVersion of manifest.json (to try the check)
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
const list = process.argv.includes("--list");
const minIndex = process.argv.indexOf("--min");
const minText = minIndex === -1 ? manifest.minAppVersion : process.argv[minIndex + 1];

const parseVersion = (text) => {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text).trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : undefined;
};
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const minimum = parseVersion(minText);
if (!minimum) {
  console.error(`minAppVersion "${minText}" is not a version.`);
  process.exit(1);
}

const configPath = resolve(root, "tsconfig.json");
const config = ts.readConfigFile(configPath, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram(parsed.fileNames, parsed.options);
const checker = program.getTypeChecker();

const isObsidianDeclaration = (declaration) => /[\\/]node_modules[\\/]obsidian[\\/]obsidian\.d\.ts$/.test(declaration.getSourceFile().fileName);

// The `@since` tag of one declaration (an overload has its own); undefined when it has none.
function sinceOf(declaration) {
  for (const tag of ts.getJSDocTags(declaration)) {
    if (tag.tagName.text === "since" && typeof tag.comment === "string") return parseVersion(tag.comment);
  }
  return undefined;
}

function nameOf(declaration, fallback) {
  const parent = declaration.parent;
  const owner = parent && parent.name && ts.isIdentifier(parent.name) ? `${parent.name.text}.` : "";
  return `${owner}${fallback}`;
}

const uses = [];
for (const file of program.getSourceFiles()) {
  if (file.isDeclarationFile || !parsed.fileNames.includes(file.fileName)) continue;
  const visit = (node) => {
    const isName = ts.isIdentifier(node) && !ts.isImportSpecifier(node.parent) && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node);
    if (isName) {
      let symbol = checker.getSymbolAtLocation(node);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      let declarations = (symbol?.getDeclarations() ?? []).filter(isObsidianDeclaration);
      // A call: only the overload it resolves to counts.
      const call = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent.parent : node.parent;
      if (declarations.length > 1 && ts.isCallExpression(call)) {
        const resolved = checker.getResolvedSignature(call)?.declaration;
        if (resolved && declarations.includes(resolved)) declarations = [resolved];
      }
      // Any other use of a member with several overloads needs the member to exist: the oldest overload decides.
      const versions = declarations.map(sinceOf).filter(Boolean);
      if (declarations.length > 0 && versions.length === declarations.length) {
        const since = versions.reduce((a, b) => (compare(a, b) <= 0 ? a : b));
        const { line } = file.getLineAndCharacterOfPosition(node.getStart());
        uses.push({ file: relative(root, file.fileName).replaceAll("\\", "/"), line: line + 1, name: nameOf(declarations[0], node.text), since });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
}

const text = (version) => version.join(".");
if (uses.length === 0) {
  console.error("check-min-app-version: found no dated Obsidian API use at all: the check itself is broken (is obsidian installed?).");
  process.exit(1);
}
const tooNew = uses.filter((use) => compare(use.since, minimum) > 0);
if (list) {
  for (const use of uses.sort((a, b) => compare(a.since, b.since))) console.log(`${text(use.since)}\t${use.file}:${use.line}\t${use.name}`);
}
if (tooNew.length > 0) {
  const highest = tooNew.map((use) => use.since).reduce((a, b) => (compare(a, b) >= 0 ? a : b));
  console.error(`minAppVersion is ${minText}, but the plugin uses Obsidian APIs added later (highest: ${text(highest)}):`);
  for (const use of tooNew) console.error(`  ${use.file}:${use.line}  ${use.name}  (@since ${text(use.since)})`);
  console.error("Raise minAppVersion in manifest.json (and versions.json), or stop using the API.");
  process.exit(1);
}
console.log(`check-min-app-version: ${uses.length} dated Obsidian API uses, none newer than ${minText}.`);
