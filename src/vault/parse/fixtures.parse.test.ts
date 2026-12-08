// Table-driven test over test/vaults/formats/: every line of every Markdown file is parsed and compared with the line's entry
// in the file's .expected.json ("lines" is keyed by the 1-based line number; a line with no entry must not be a task).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTaskLine, type TaskFormats } from "./task-line";

const DIR = new URL("../../../test/vaults/formats/", import.meta.url);

interface Sidecar {
  readonly formats: TaskFormats;
  readonly lines: Record<string, unknown>;
}

const names = readdirSync(DIR)
  .filter((file) => file.endsWith(".md"))
  .map((file) => file.slice(0, -3))
  .sort();
const read = (name: string, ext: string): string => readFileSync(new URL(`${name}.${ext}`, DIR), "utf8");
const sidecarOf = (name: string): Sidecar => JSON.parse(read(name, "expected.json")) as Sidecar;

describe("fixtures of the task formats", () => {
  it("has a file for each format and the cases the plan names", () => {
    expect(names).toEqual(["emoji-dates", "emoji-variants", "inline-fields", "markdown-text", "mixed", "status", "time-blocks", "undated-and-broken"]);
  });

  it("really holds the invisible characters that the cases are about", () => {
    const variants = read("emoji-variants", "md");
    expect(variants).toContain("\uFE0F");
    expect(variants).toContain("\u00A0");
    expect(variants).toContain("\u202F");
    expect(read("emoji-dates", "md")).not.toContain("\uFE0F");
  });

  for (const name of names) {
    describe(name, () => {
      const sidecar = sidecarOf(name);
      const lines = read(name, "md").split(/\r?\n/);

      it("has an expectation only for lines that exist", () => {
        for (const key of Object.keys(sidecar.lines)) expect(Number(key)).toBeGreaterThan(0);
        for (const key of Object.keys(sidecar.lines)) expect(Number(key)).toBeLessThanOrEqual(lines.length);
      });

      const cases = lines.map((line, index) => ({ line, number: index + 1 }));
      it.each(cases)("line $number: $line", ({ line, number }) => {
        const expected = sidecar.lines[String(number)] ?? null;
        expect(parseTaskLine(line, sidecar.formats)).toEqual(expected);
      });

      it("reads the same with Windows line endings", () => {
        const crlf = read(name, "md").replace(/\n/g, "\r\n").split("\n");
        expect(crlf.length).toBe(lines.length);
        crlf.forEach((line, index) => {
          expect(parseTaskLine(line, sidecar.formats)).toEqual(sidecar.lines[String(index + 1)] ?? null);
        });
      });
    });
  }
});
