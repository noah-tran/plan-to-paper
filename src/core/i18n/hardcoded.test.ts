// Guard: no English label is written into product code. Every user-visible word lives in the string table
// (en.ts); a block, the model and the templates only ask for it. This scans the product sources (not the tests, not the
// string table itself) for the words of the table inside string literals, and the built-in templates for text that is
// not a placeholder. The plugin's own screens (src/main.ts, src/settings.ts, src/dateFormat.ts, src/generate.ts, src/ui/ and
// src/vault/, whose errors end up in notices) are held to the same rule: their names, descriptions, messages and notices are in the table (the "ui" section).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TEMPLATE_IDS } from "../templates";
import { en } from "./en";

const SRC = new URL("../../", import.meta.url);

/** Product source files: every .ts file under src except tests, test helpers and the string table. */
function productSources(): { path: string; code: string }[] {
  return (readdirSync(SRC, { recursive: true, encoding: "utf8" }) as string[])
    .map((p) => p.split("\\").join("/"))
    .filter((p) => p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith("test-support.ts") && !p.split("/").includes("test") && !p.endsWith(".d.ts"))
    .filter((p) => !p.startsWith("core/i18n/"))
    .map((path) => ({ path, code: readFileSync(new URL(path, SRC), "utf8") }));
}

/** The string and template literals of a source file, comments left out. */
function literals(code: string): string[] {
  const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  return [...withoutComments.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
}

/** Every word of the table that a page can show. */
const WORDS = [
  ...Object.values(en.labels),
  ...Object.values(en.profileNames),
  ...en.months,
  ...en.monthsShort,
  ...en.weekdays,
  ...en.weekdaysShort,
  "Week",
  "more",
].filter((word, i, all) => all.indexOf(word) === i);

/** Error messages for developers, which a page never shows: they name a page or a weekday by their code names. */
const DEV_MESSAGE = /^(Week page |Invalid weekStart |Invalid date format |"\$\{date\}" is not an ISO date)/;

/** The sources of the plugin's own screens: the shell, the settings, the date format, one run of "create a planner", the dialogs and the output writer (its errors are shown in notices). */
const isScreenSource = (path: string): boolean => ["main.ts", "settings.ts", "dateFormat.ts", "generate.ts"].includes(path) || path.startsWith("ui/") || path.startsWith("vault/");

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isWord = (literal: string, word: string): boolean => new RegExp(`(^|[^A-Za-z])${escapeRegExp(word)}($|[^A-Za-z])`).test(literal);

/** A capitalised text assigned to a field that is shown to people: `label: "Something"`, `title: "Something"`, `name: "Something"`. */
const DISPLAY_FIELD = /\b(label|title|name)\s*:\s*["'`][A-Z]/;

describe("no hard-coded UI text", () => {
  it("finds the product sources", () => {
    const paths = productSources().map((s) => s.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "core/layout/blocks/navTabs.ts",
        "core/model/builder.ts",
        "core/model/adapter.ts",
        "core/layout/planner.ts",
        "main.ts",
        "settings.ts",
        "dateFormat.ts",
        "generate.ts",
        "render/planner-pdf.ts",
        "ui/create-form.ts",
        "ui/create-modal.ts",
        "ui/notice.ts",
        "ui/settings.ts",
        "ui/settings-fields.ts",
        "ui/overwrite-modal.ts",
        "ui/overwrite-text.ts",
        "vault/output.ts",
        "vault/output-path.ts",
        "vault/obsidian-vault.ts",
      ]),
    );
    expect(paths.some((p) => p.startsWith("core/i18n/"))).toBe(false);
  });

  it("has none of the table's words inside a string literal of any product source", () => {
    const hits: string[] = [];
    for (const { path, code } of productSources()) {
      for (const literal of literals(code).filter((l) => !DEV_MESSAGE.test(l))) {
        for (const word of WORDS) if (isWord(literal, word)) hits.push(`${path}: "${word}" in ${JSON.stringify(literal)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("has no capitalised text assigned to a label, title or name field in the core or in the plugin's own screens", () => {
    const hits = productSources().filter(({ path }) => path.startsWith("core/") || isScreenSource(path)).flatMap(({ path, code }) =>
      code
        .split("\n")
        .map((line, i) => ({ line, n: i + 1 }))
        .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && DISPLAY_FIELD.test(line))
        .map(({ line, n }) => `${path}:${n}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });

  it("passes only text from the string table to the calls that show text, in the plugin's own screens", () => {
    // setName("..."), setDesc("..."), setPlaceholder("..."), setTooltip("..."), setButtonText("..."), setText("..."), new Notice("...").
    const SHOWS_TEXT = /\b(setName|setDesc|setPlaceholder|setTooltip|setButtonText|setText|setTitle|setCta|Notice)\(\s*["'`]/;
    const hits = productSources().filter(({ path }) => isScreenSource(path)).flatMap(({ path, code }) =>
      code
        .split("\n")
        .map((line, i) => ({ line, n: i + 1 }))
        .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && SHOWS_TEXT.test(line))
        .map(({ line, n }) => `${path}:${n}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });

  it("has no sentence of English (two words in a row) in a string literal of the plugin's own screens", () => {
    // Two words in a row, where only one of them needs two letters: "Enter a pattern" has the words "a" and "pattern" and "Enter a".
    const sentence = /[A-Za-z]{2,} [A-Za-z]|[A-Za-z] [A-Za-z]{2,}/;
    const hits: string[] = [];
    for (const { path, code } of productSources().filter(({ path: p }) => isScreenSource(p))) {
      for (const literal of literals(code).filter((l) => !DEV_MESSAGE.test(l))) if (sentence.test(literal)) hits.push(`${path}: ${JSON.stringify(literal)}`);
    }
    expect(hits).toEqual([]);
  });

  it("has only placeholders in the title and label of the built-in templates", () => {
    const visit = (value: unknown, found: string[]): string[] => {
      if (Array.isArray(value)) value.forEach((v) => visit(v, found));
      else if (typeof value === "object" && value !== null) {
        for (const [key, v] of Object.entries(value)) {
          if ((key === "title" || key === "label") && typeof v === "string") found.push(v);
          else visit(v, found);
        }
      }
      return found;
    };
    for (const id of TEMPLATE_IDS) {
      const raw = JSON.parse(readFileSync(new URL(`core/templates/${id}.json`, SRC), "utf8")) as unknown;
      for (const text of visit(raw, [])) {
        // What is left when the placeholders are taken out may be punctuation only (the comma of a date title).
        expect(text.replace(/\{[^{}]*\}/g, "").replace(/[\s,.:;/-]/g, ""), `${id}: ${text}`).toBe("");
      }
    }
  });
});
