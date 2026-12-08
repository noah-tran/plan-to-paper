// The wrapping of the excerpt of a daily note: widths, hard breaks, indent as an offset, gaps, the cut with an ellipsis.
import { describe, expect, it } from "vitest";
import { realFontRecorder, RecordingWriter } from "./test/support";
import { ITEM_TEXT } from "./theme";
import { INDENT_STEP, wrapText, type WrappedLine } from "./wrap";

/** The width of a character in the counting measure of the test of linear time. */
const CHAR_WIDTH = 4;

// The recorder measures half the font size per UTF-16 unit: a character of ITEM_TEXT (8 pt) is 4 pt wide, an emoji 8 pt.
const measure = new RecordingWriter();
const wrap = (text: string, width: number, maxLines = 100, using: Pick<RecordingWriter, "width" | "fit"> = measure): WrappedLine[] => wrapText(text, width, ITEM_TEXT, using, maxLines);
const texts = (rows: readonly WrappedLine[]): string[] => rows.map((row) => row.text);

/** True when `text` has no lone surrogate. */
function wellFormed(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

describe("wrapText: widths", () => {
  it("never makes a row wider than the width, the indent included", () => {
    const text = "- one two three four five six seven eight nine ten\n  - eleven twelve thirteen fourteen fifteen sixteen\n    plain words that go on and on and on\n\nlast";
    for (const width of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 30, 44, 60, 97, 160, 400]) {
      for (const row of wrap(text, width)) {
        expect(measure.width(row.text, ITEM_TEXT) + row.indent, `width ${width}: "${row.text}"`).toBeLessThanOrEqual(width);
      }
    }
  });

  it("leaves out the marker of an item in a column too narrow for it, and keeps the row inside the width", () => {
    // 16 pt: the indent is 8 pt and the marker "- " is 8 pt, more than half of the 8 pt that are left.
    const rows = wrap("  - abc", 16);
    expect(rows.map((row) => row.text)).toEqual(["ab", "c"]);
    for (const row of rows) expect(measure.width(row.text, ITEM_TEXT) + row.indent).toBeLessThanOrEqual(16);
    // With room for the marker it is kept.
    expect(wrap("  - abc", 40)[0]?.text).toBe("- abc");
  });

  it("keeps each source line a line of its own and puts as many words on a row as fit", () => {
    expect(texts(wrap("alpha beta\ngamma delta", 400))).toEqual(["alpha beta", "gamma delta"]);
    // 11 characters of 4 pt fit in 44 pt.
    expect(texts(wrap("alpha beta gamma delta", 44))).toEqual(["alpha beta", "gamma delta"]);
    expect(texts(wrap("alpha beta gamma delta", 43))).toEqual(["alpha beta", "gamma", "delta"]);
    expect(texts(wrap("alpha beta gamma delta", 36))).toEqual(["alpha", "beta", "gamma", "delta"]);
  });

  it("reads Windows and old Mac line ends as line ends, and runs of blanks and tabs between words as one blank", () => {
    expect(texts(wrap("one  two\r\nthree\tfour\rfive", 400))).toEqual(["one two", "three four", "five"]);
  });

  it("gives a row no width when the width is not positive, and no row when no line is asked for", () => {
    expect(wrap("text", 0)).toEqual([]);
    expect(wrap("text", -5)).toEqual([]);
    expect(wrap("text", Number.NaN)).toEqual([]);
    expect(wrap("text", 100, 0)).toEqual([]);
  });

  it("moves on in a row narrower than one character: each row takes a piece", () => {
    const rows = wrap("abc", 2, 10);
    expect(texts(rows)).toEqual(["a", "b", "c"]);
  });
});

describe("wrapText: a word wider than a row", () => {
  it("is broken between characters, and the next word follows the last piece", () => {
    // 10 characters per row.
    const rows = wrap(`${"x".repeat(25)} end`, 40);
    expect(texts(rows)).toEqual(["x".repeat(10), "x".repeat(10), `${"x".repeat(5)} end`]);
  });

  it("never splits a surrogate pair", () => {
    // An emoji is two UTF-16 units: 8 pt. 40 pt hold five.
    const rows = wrap("😀".repeat(23), 40);
    expect(rows.length).toBeGreaterThan(3);
    for (const row of rows) expect(wellFormed(row.text), JSON.stringify(row.text)).toBe(true);
    expect(texts(rows).join("")).toBe("😀".repeat(23));
    expect(rows.every((row) => [...row.text].length <= 5)).toBe(true);
    // An odd width in units still gives whole code points: 7 units of room hold three emoji (6 units).
    for (const row of wrap("😀".repeat(9), 28)) expect(wellFormed(row.text)).toBe(true);
  });

  it("keeps a sequence joined with U+200D, a flag, a mark and a skin tone modifier in one piece", () => {
    const family = "👨\u200D👩\u200D👧";
    const flag = "🇫🇷";
    const accent = "e\u0301";
    const thumb = "👍🏽";
    for (const unit of [family, flag, accent, thumb]) {
      const rows = wrap(unit.repeat(12), 40);
      expect(texts(rows).join(""), unit).toBe(unit.repeat(12));
      for (const row of rows) {
        // Whole units only: the row is a run of the unit, never a part of one.
        expect(row.text.split(unit).join(""), `${JSON.stringify(unit)}: ${JSON.stringify(row.text)}`).toBe("");
      }
    }
  });

  it("breaks Japanese text, which has no blanks, between characters", () => {
    const rows = wrap("日本語のテキストは空白なしで続きます".repeat(3), 40);
    expect(rows.length).toBeGreaterThan(3);
    expect(texts(rows).join("")).toBe("日本語のテキストは空白なしで続きます".repeat(3));
    for (const row of rows) expect(measure.width(row.text, ITEM_TEXT)).toBeLessThanOrEqual(40);
  });
});

describe("wrapText: indent and list items", () => {
  it("turns each pair of leading blanks into one indent step, as a number of points and never as blanks", () => {
    const rows = wrap("- a\n  - b\n    - c\n      - d\n        - e", 400);
    expect(texts(rows)).toEqual(["- a", "- b", "- c", "- d", "- e"]);
    expect(rows.map((row) => row.indent)).toEqual([0, 1, 2, 3, 4].map((level) => level * INDENT_STEP));
    for (const row of rows) expect(row.text.startsWith(" ")).toBe(false);
  });

  it("reads a tab as four blanks and an odd blank as nothing more", () => {
    expect(wrap("\t- tab\n   - three\n - one", 400).map((row) => row.indent)).toEqual([2 * INDENT_STEP, INDENT_STEP, 0]);
  });

  it("hangs the rows of a wrapped item under its text, not under its marker", () => {
    const marker = measure.width("- ", ITEM_TEXT);
    const rows = wrap("  - one two three four five six seven", 60);
    expect(rows.length).toBeGreaterThan(2);
    expect(rows[0]).toMatchObject({ indent: INDENT_STEP });
    expect(rows[0]?.text.startsWith("- one")).toBe(true);
    for (const row of rows.slice(1)) {
      expect(row.indent).toBe(INDENT_STEP + marker);
      expect(row.text.startsWith("-")).toBe(false);
    }
    expect(texts(rows).join(" ")).toBe("- one two three four five six seven");
  });

  it("does not hang a line that is not an item, and a dash inside a word is not a marker", () => {
    const rows = wrap("    plain words that wrap around", 60);
    expect(rows.length).toBeGreaterThan(1);
    expect(new Set(rows.map((row) => row.indent))).toEqual(new Set([2 * INDENT_STEP]));
    expect(texts(wrap("-dash start and a - b", 400))).toEqual(["-dash start and a - b"]);
  });

  it("keeps the marker of an item with no text", () => {
    expect(texts(wrap("-\n- ", 400))).toEqual(["-", "-"]);
  });

  it("limits the indent to half the width, so that there is room for text", () => {
    const rows = wrap(`${" ".repeat(40)}deeply indented`, 60);
    for (const row of rows) expect(row.indent).toBeLessThanOrEqual(30);
    // 30 pt of indent leave room for 7 characters: "indented" is broken.
    expect(texts(rows)).toEqual(["deeply", "indente", "d"]);
    for (const row of rows) expect(measure.width(row.text, ITEM_TEXT) + row.indent).toBeLessThanOrEqual(60);
  });
});

describe("wrapText: empty rows", () => {
  it("puts one empty row between blocks, however many blank lines there are", () => {
    expect(texts(wrap("a\nb\n\nc", 400))).toEqual(["a", "b", "", "c"]);
    expect(texts(wrap("a\n\n\n\n  \n\t\nb", 400))).toEqual(["a", "", "b"]);
    expect(wrap("a\n\nb", 400)[1]).toEqual({ text: "", indent: 0 });
  });

  it("drops empty rows at the start and at the end", () => {
    expect(texts(wrap("\n\n   \n a\n\n\n", 400))).toEqual(["a"]);
  });

  it("gives no row for an empty text or a text of blanks only", () => {
    expect(wrap("", 400)).toEqual([]);
    expect(wrap("   \n\t\n\n  ", 400)).toEqual([]);
  });
});

describe("wrapText: the cut", () => {
  const lines = ["line one", "line two", "line three", "line four", "line five"].join("\n");

  it("ends the last row with an ellipsis when text remains", () => {
    expect(texts(wrap(lines, 400, 3))).toEqual(["line one", "line two", "line three…"]);
    expect(texts(wrap(lines, 400, 1))).toEqual(["line one…"]);
  });

  it("has no ellipsis when the text fits the rows, or only blank lines follow", () => {
    expect(texts(wrap(lines, 400, 5))).toEqual(["line one", "line two", "line three", "line four", "line five"]);
    expect(texts(wrap(lines, 400, 50))).toHaveLength(5);
    expect(texts(wrap("a\nb\n\n\n   \n", 400, 2))).toEqual(["a", "b"]);
  });

  it("puts the ellipsis on the last row of text, not on a gap between blocks", () => {
    expect(texts(wrap("a\n\nb", 400, 1))).toEqual(["a…"]);
    expect(texts(wrap("a\n\nb", 400, 2))).toEqual(["a…"]);
    expect(texts(wrap("a\n\nb", 400, 3))).toEqual(["a", "", "b"]);
  });

  it("cuts the last row to make room for the ellipsis, and the ellipsis stays inside the width", () => {
    // 10 characters per row; the row is full, so the last character goes.
    const rows = wrap("aaaaaaaaaa bbbbbbbbbb", 40, 1);
    expect(texts(rows)).toEqual(["aaaaaaaaa…"]);
    expect(measure.width(rows[0]?.text ?? "", ITEM_TEXT)).toBeLessThanOrEqual(40);
    // An indented row has less room.
    const indented = wrap("  - aaaaaaaaaa bbbbbbbbbb", 40, 1);
    expect(indented).toHaveLength(1);
    expect(indented[0]?.text.endsWith("…")).toBe(true);
    expect(measure.width(indented[0]?.text ?? "", ITEM_TEXT) + (indented[0]?.indent ?? 0)).toBeLessThanOrEqual(40);
  });

  it("cuts a long text, wrapped, at the number of rows asked for", () => {
    const rows = wrap("word ".repeat(200), 100, 4);
    expect(rows).toHaveLength(4);
    expect(rows[3]?.text.endsWith("…")).toBe(true);
    expect(rows.slice(0, 3).some((row) => row.text.endsWith("…"))).toBe(false);
  });

  it("measures with the writer it is given: the real font", () => {
    const real = realFontRecorder();
    const rows = wrap("A longer note about the day that has to be wrapped to fit.\n\n- one\n  - two", 90, 6, real);
    for (const row of rows) expect(real.width(row.text, ITEM_TEXT) + row.indent).toBeLessThanOrEqual(90 + 1e-9);
    expect(rows.length).toBeGreaterThan(3);
  });
});

describe("wrapText: every row is measured whole and fits, with the real font", () => {
  // The bundled font kerns some pairs apart ("qj", "-4", "QA"), so a row is wider than the sum of the widths of its letters.
  const words = {
    "-4": "-4".repeat(60),
    qj: "qj".repeat(60),
    QA: "QA".repeat(60),
    compound: "Donaudampfschifffahrtsgesellschaftskapitaenswitwenrentenversicherung",
    "marks and kerning": `qj${"\u0301".repeat(40)}qj${"-4".repeat(30)}`,
  };

  it.each(Object.entries(words))("never makes a row of %s wider than the width, at every width from 60 to 200, and loses no letter", (_name, word) => {
    const real = realFontRecorder();
    for (let width = 60; width <= 200; width++) {
      const rows = wrapText(word, width, ITEM_TEXT, real, 1000);
      for (const row of rows) expect(real.width(row.text, ITEM_TEXT) + row.indent, `width ${width}: "${row.text}"`).toBeLessThanOrEqual(width);
      expect(texts(rows).join(""), `width ${width}`).toBe(word);
    }
  });

  it("measures the marker of a list item with its first row", () => {
    const real = realFontRecorder();
    for (let width = 60; width <= 200; width++) {
      for (const line of ["- " + "-4".repeat(60), "  - " + "qj".repeat(60), "    - Donaudampfschifffahrtsgesellschaftskapitaenswitwenrentenversicherung and more words"]) {
        const rows = wrapText(line, width, ITEM_TEXT, real, 1000);
        for (const row of rows) expect(real.width(row.text, ITEM_TEXT) + row.indent, `width ${width}: "${row.text}"`).toBeLessThanOrEqual(width);
      }
    }
  });

  it("measures a row of several words whole too", () => {
    const real = realFontRecorder();
    const text = "qj-4 QA qjqj -4-4 QAQA ".repeat(40);
    for (let width = 60; width <= 200; width++) {
      for (const row of wrapText(text, width, ITEM_TEXT, real, 1000)) expect(real.width(row.text, ITEM_TEXT) + row.indent, `width ${width}: "${row.text}"`).toBeLessThanOrEqual(width);
    }
  });
});

describe("wrapText: long lines are wrapped fast", () => {
  const SECOND = 500;
  const timed = (text: string, maxLines = 8): number => {
    const start = performance.now();
    wrap(text, 120, maxLines);
    return performance.now() - start;
  };

  it("a line of 100,000 blanks followed by one letter, and the same in a list", () => {
    expect(timed(`${" ".repeat(100_000)}x`)).toBeLessThan(SECOND);
    expect(timed(`- ${" ".repeat(100_000)}x`)).toBeLessThan(SECOND);
    expect(timed(`x${" ".repeat(100_000)}x`)).toBeLessThan(SECOND);
    expect(timed(`${"\t ".repeat(50_000)}x`)).toBeLessThan(SECOND);
  });

  it("a line of 1000 blanks, dashes, bars, tabs or list markers", () => {
    for (const unit of [" ", "-", "|", "\t", "- ", "-|", "a b ", "😀", "\u200D"]) {
      expect(timed(unit.repeat(1000)), JSON.stringify(unit)).toBeLessThan(SECOND);
      expect(timed(unit.repeat(100_000)), JSON.stringify(unit)).toBeLessThan(SECOND);
    }
  });

  it("many lines", () => {
    expect(timed("- word\n".repeat(50_000))).toBeLessThan(SECOND);
    expect(timed("\n".repeat(100_000) + "x")).toBeLessThan(SECOND);
  });

  it("breaks a word of pieces that add no width in time linear in its length: the characters measured grow with it", () => {
    // Marks take no width in this measure, so the pieces of the word never fill a row.
    const measuredFor = (marks: number): number => {
      let measured = 0;
      const counting = {
        width: (text: string): number => {
          measured += text.length;
          return [...text].reduce((sum, ch) => sum + (/\p{M}/u.test(ch) ? 0 : CHAR_WIDTH), 0);
        },
        fit: (text: string): string => text,
      };
      const word = `a${"\u0301".repeat(marks)}${"x".repeat(60)}`;
      const rows = wrapText(word, 120, ITEM_TEXT, counting, 1000);
      expect(rows.map((row) => row.text).join("")).toBe(word);
      return measured;
    };
    const small = measuredFor(1000);
    const large = measuredFor(10_000);
    // Linear growth is about 10 times; a measure of the whole piece for each piece would be about 100 times. The bisection of the
    // piece that does not fit adds a few measures of the piece (about 13 characters for each mark in all, 100 would be quadratic).
    expect(large / small).toBeLessThan(20);
    expect(large).toBeLessThan(20 * 10_000);
  });

  it("the result is the same as for the short text it starts with", () => {
    const text = "- alpha beta gamma\n  - delta epsilon";
    expect(wrap(`${text}\n${"zeta ".repeat(10_000)}`, 100, 3)).toEqual(wrap(`${text}\n${"zeta ".repeat(20)}`, 100, 3));
  });
});
