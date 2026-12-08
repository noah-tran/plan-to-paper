// The Notes area with the excerpt of the daily note: the title, at most maxLines lines and never more than half of the area,
// dots below, and exactly the calls of a dot grid on a day without an excerpt.
import { describe, expect, it } from "vitest";
import { createContext } from "../context";
import { outside, page, RecordingWriter, realFontRecorder, settings, type Op } from "../test/support";
import { BLOCK_TITLE_HEIGHT, EXCERPT_LINE_HEIGHT, ITEM_TEXT } from "../theme";
import type { Box } from "../types";
import { drawBlock, type BlockSpec } from "./index";

type TextOp = Extract<Op, { kind: "text" }>;
type DotOp = Extract<Op, { kind: "dot" }>;

const TITLE = "Notes";
const excerptBlock = (maxLines = 8): BlockSpec => ({ type: "textExcerpt", title: TITLE, fill: true, height: undefined, spacing: 14, maxLines });
const dotBlock: BlockSpec = { type: "dotGrid", title: TITLE, fill: true, height: undefined, spacing: 14 };

function draw(block: BlockSpec, box: Box, excerpt?: string, writer: RecordingWriter = new RecordingWriter()): RecordingWriter {
  const ctx = createContext(writer, "test", page(excerpt === undefined ? {} : { excerpt }), settings());
  drawBlock(block, ctx, box, "block");
  return writer;
}

const BOX: Box = { x: 40, y: 300, width: 160, height: 260 };
const textsOf = (writer: RecordingWriter): TextOp[] => writer.ops.filter((op): op is TextOp => op.kind === "text");
const dotsOf = (writer: RecordingWriter): DotOp[] => writer.ops.filter((op): op is DotOp => op.kind === "dot");
/** The lines of the excerpt: every text but the title. */
const linesOf = (writer: RecordingWriter): TextOp[] => textsOf(writer).filter((op) => op.text !== TITLE);
const LINES = Array.from({ length: 30 }, (_, i) => `Line number ${i + 1} of the note`).join("\n");

describe("a day without an excerpt", () => {
  it("draws exactly what a dot grid draws, whatever the box", () => {
    for (const [width, height] of [[160, 260], [200, 200], [37, 91], [10, 10], [3, 3], [160, 14], [160, 13]] as const) {
      const box = { x: 7.5, y: 11.25, width, height };
      expect(draw(excerptBlock(), box).ops, `${width} x ${height}`).toEqual(draw(dotBlock, box).ops);
    }
  });

  it("draws the same for an excerpt that has no text in it", () => {
    for (const blank of ["", "   ", "\n\n", " \t \n "]) expect(draw(excerptBlock(), BOX, blank).ops, JSON.stringify(blank)).toEqual(draw(dotBlock, BOX).ops);
  });
});

describe("a day with an excerpt", () => {
  it("draws the title, then the lines under it in the text style of the items, one line height apart", () => {
    const writer = draw(excerptBlock(), BOX, "first\nsecond\nthird");
    const [title, ...lines] = textsOf(writer);
    expect(title?.text).toBe(TITLE);
    expect(lines.map((op) => op.text)).toEqual(["first", "second", "third"]);
    for (const op of lines) expect(op.size).toBe(ITEM_TEXT.size);
    expect(lines[1]?.y).toBeCloseTo((lines[0]?.y ?? 0) + EXCERPT_LINE_HEIGHT, 9);
    expect(lines[2]?.y).toBeCloseTo((lines[1]?.y ?? 0) + EXCERPT_LINE_HEIGHT, 9);
    // The first line is under the title.
    expect(lines[0]?.y).toBeGreaterThanOrEqual(BOX.y + BLOCK_TITLE_HEIGHT);
  });

  it("draws at most maxLines lines, the last one cut with an ellipsis", () => {
    for (const maxLines of [1, 3, 8]) {
      const lines = linesOf(draw(excerptBlock(maxLines), BOX, LINES));
      expect(lines.map((op) => op.text), `maxLines ${maxLines}`).toEqual([...Array.from({ length: maxLines - 1 }, (_, i) => `Line number ${i + 1} of the note`), `Line number ${maxLines} of the note…`]);
    }
  });

  it("draws every line when there are fewer than maxLines, with no ellipsis", () => {
    const lines = linesOf(draw(excerptBlock(8), BOX, "one\ntwo"));
    expect(lines.map((op) => op.text)).toEqual(["one", "two"]);
  });

  it("never takes more than half of the area under the title, whatever maxLines says", () => {
    // 90 pt under the title: half is 45, four lines of 10 pt.
    const box = { ...BOX, height: BLOCK_TITLE_HEIGHT + 90 };
    const writer = draw(excerptBlock(20), box, LINES);
    const lines = linesOf(writer);
    expect(lines).toHaveLength(4);
    expect(lines[3]?.text.endsWith("…")).toBe(true);
    const underTitle = box.y + BLOCK_TITLE_HEIGHT;
    expect((lines[3]?.y ?? 0) + EXCERPT_LINE_HEIGHT).toBeLessThanOrEqual(underTitle + 45 + 0.4);
    // The rest is dots, and none is above the end of the text.
    const dots = dotsOf(writer);
    expect(dots.length).toBeGreaterThan(0);
    expect(Math.min(...dots.map((dot) => dot.y))).toBeGreaterThanOrEqual(underTitle + 4 * EXCERPT_LINE_HEIGHT);
    expect(Math.max(...dots.map((dot) => dot.y))).toBeLessThan(box.y + box.height);
  });

  it("starts the dots below the text, and leaves the dots of the rest as a dot grid of that area", () => {
    const writer = draw(excerptBlock(), BOX, "one\ntwo\nthree");
    const textBottom = BOX.y + BLOCK_TITLE_HEIGHT + 3 * EXCERPT_LINE_HEIGHT;
    const dots = dotsOf(writer);
    expect(Math.min(...dots.map((dot) => dot.y))).toBeGreaterThan(textBottom);
    // The same dots as a dot grid of the box that is left.
    const rest = { x: BOX.x, y: textBottom, width: BOX.width, height: BOX.y + BOX.height - textBottom };
    const reference = draw({ type: "dotGrid", title: undefined, fill: true, height: undefined, spacing: 14 }, rest);
    expect(dots).toEqual(dotsOf(reference));
  });

  it("draws fewer dots than a day without an excerpt, and none over the text", () => {
    const withText = dotsOf(draw(excerptBlock(), BOX, LINES));
    const without = dotsOf(draw(excerptBlock(), BOX));
    expect(withText.length).toBeGreaterThan(0);
    expect(withText.length).toBeLessThan(without.length);
    const lines = linesOf(draw(excerptBlock(), BOX, LINES));
    const bottom = Math.max(...lines.map((op) => op.y + op.size));
    for (const dot of withText) expect(dot.y).toBeGreaterThan(bottom);
  });

  it("draws the indent of a list level as an x offset, and no row of text starts with a blank", () => {
    const writer = draw(excerptBlock(), BOX, "- one\n  - two\n    - three\nplain");
    const lines = linesOf(writer);
    expect(lines.map((op) => op.text)).toEqual(["- one", "- two", "- three", "plain"]);
    const xs = lines.map((op) => op.x);
    expect(xs[0]).toBe(BOX.x);
    expect(xs[1]).toBeGreaterThan(xs[0] as number);
    expect(xs[2]).toBeGreaterThan(xs[1] as number);
    expect(xs[3]).toBe(BOX.x);
    expect((xs[1] as number) - BOX.x).toBe(8);
    expect((xs[2] as number) - BOX.x).toBe(16);
    for (const op of lines) expect(op.text.startsWith(" ")).toBe(false);
  });

  it("keeps an empty row between blocks as a gap of one line", () => {
    const lines = linesOf(draw(excerptBlock(), BOX, "a\n\nb"));
    expect(lines.map((op) => op.text)).toEqual(["a", "b"]);
    expect((lines[1]?.y ?? 0) - (lines[0]?.y ?? 0)).toBeCloseTo(2 * EXCERPT_LINE_HEIGHT, 9);
  });

  it("wraps a long line within the width of the area", () => {
    const writer = draw(excerptBlock(), BOX, "word ".repeat(100));
    const lines = linesOf(writer);
    expect(lines).toHaveLength(8);
    for (const op of lines) expect(op.x + op.width).toBeLessThanOrEqual(BOX.x + BOX.width);
  });

  it("cuts a long word with kerned pairs only at the end: no row but the last ends with an ellipsis, and no letter is lost", () => {
    // The bundled font kerns "qj", "-4" and "QA" apart, so a row is wider than the sum of its letters.
    const words = ["-4".repeat(300), "qj".repeat(300), "QA".repeat(300), "Donaudampfschifffahrtsgesellschaftskapitaenswitwenrentenversicherung".repeat(12)];
    for (const word of words) {
      for (let width = 60; width <= 200; width += 7) {
        const box = { x: 20, y: 40, width, height: BLOCK_TITLE_HEIGHT + 220 };
        const writer = draw(excerptBlock(8), box, word, realFontRecorder());
        const rows = linesOf(writer).map((op) => op.text);
        expect(rows.length, `${word.slice(0, 6)} at ${width}`).toBe(8);
        for (const row of rows.slice(0, -1)) expect(row.endsWith("…"), `${word.slice(0, 6)} at ${width}: "${row}"`).toBe(false);
        expect(rows.at(-1)?.endsWith("…"), `${word.slice(0, 6)} at ${width}: "${rows.at(-1)}"`).toBe(true);
        // What is drawn is the start of the word, whole.
        expect(word.startsWith(rows.join("").replace(/…$/, "")), `${word.slice(0, 6)} at ${width}`).toBe(true);
        expect(outside(writer.ops, box), `${word.slice(0, 6)} at ${width}`).toEqual([]);
      }
    }
  });

  it("is a title and dots only in a box under the title with no room for a line", () => {
    // 18 pt under the title: half is 9, less than a line.
    const box = { ...BOX, height: BLOCK_TITLE_HEIGHT + 18 };
    const writer = draw(excerptBlock(), box, LINES);
    expect(textsOf(writer).map((op) => op.text)).toEqual([TITLE]);
    expect(writer.ops).toEqual(draw(dotBlock, box).ops);
  });

  it("stays in its box, whatever the box and the excerpt, with fake and real font widths", () => {
    const excerpts = [LINES, "x".repeat(2000), "😀".repeat(300), "日本語".repeat(200), `- ${"a ".repeat(400)}`, "  ".repeat(30) + "- deep\n".repeat(30)];
    for (const [width, height] of [[160, 260], [160, 120], [37, 91], [60, 60], [10, 10], [3, 3], [200, 24], [200, 40]] as const) {
      const box = { x: 7.5, y: 11.25, width, height };
      for (const excerpt of excerpts) {
        for (const writer of [new RecordingWriter(), realFontRecorder()]) {
          draw(excerptBlock(20), box, excerpt, writer);
          expect(outside(writer.ops, box), `${width} x ${height}`).toEqual([]);
        }
      }
    }
  });
});
