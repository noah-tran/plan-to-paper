import { create as openFont } from "fontkit";
import { describe, expect, it } from "vitest";
import { sanitize, toCodePoints } from "./glyph-fallback";
import { testFonts } from "./test-support";

const font = openFont(testFonts()["regular"] as Uint8Array);
const hasGlyph = (cp: number): boolean => font.hasGlyphForCodePoint(cp);
const cp = (ch: string): number => ch.codePointAt(0) as number;

describe("sanitize with the bundled font", () => {
  it("keeps everything English text needs, unchanged and uncounted", () => {
    const text = "Plan – week 12 — “quotes” ’n’ … • · café naïve Zoë Łódź";
    expect(sanitize(text, hasGlyph)).toEqual({ text, replaced: [] });
  });

  it("applies the fallback table of the font recipe", () => {
    const result = sanitize("a‐b‑c ′x″ № 5 µm", hasGlyph);
    expect(result.text).toBe("a-b-c 'x\" No. 5 um");
    expect(result.replaced).toEqual([0x2010, 0x2011, 0x2032, 0x2033, 0x2116, 0xb5]);
  });

  it("turns hair, narrow no-break and figure spaces into a thin space", () => {
    const result = sanitize("1\u200a2\u202f3\u20074", hasGlyph);
    expect(result.text).toBe("1\u20092\u20093\u20094");
    expect(result.replaced).toEqual([0x200a, 0x202f, 0x2007]);
  });

  it("uses the base letter for Latin letters the font lacks, and says so", () => {
    expect(hasGlyph(cp("Ō"))).toBe(false); // O with macron: one of the 35 Latin Extended-A gaps
    const result = sanitize("Ōkami", hasGlyph);
    expect(result.text).toBe("Okami");
    expect(result.replaced).toEqual([cp("Ō")]);
  });

  it("shows a visible question mark for anything else and counts it", () => {
    const result = sanitize("ok ☃ \u{1f600} ok", hasGlyph);
    expect(result.text).toBe("ok ? ? ok");
    expect(result.replaced).toEqual([0x2603, 0x1f600]);
  });

  it("turns line breaks and tabs into spaces, and drops invisible characters, without counting them", () => {
    const result = sanitize("a\tb\nc\r\nd\u00ade\u200bf\ufeffg", hasGlyph);
    expect(result.text).toBe("a b c  defg");
    expect(result.replaced).toEqual([]);
  });

  it("drops other control characters and counts them", () => {
    const result = sanitize("a\u0000b\u001bc", hasGlyph);
    expect(result.text).toBe("abc");
    expect(result.replaced).toEqual([0, 0x1b]);
  });

  it("normalises to NFC, so a letter plus a combining accent is one drawn character", () => {
    const result = sanitize("cafe\u0301", hasGlyph);
    expect(result.text).toBe("café");
    expect(result.replaced).toEqual([]);
  });
});

describe("sanitize with a stand-in font", () => {
  it("uses a replacement only when the font can draw it", () => {
    const onlyLetters = (code: number): boolean => code >= 0x61 && code <= 0x7a;
    // No "-" in this font: the table entry cannot be used, so the question mark rule applies; and "?" is missing too.
    expect(sanitize("a‐b", onlyLetters)).toEqual({ text: "ab", replaced: [0x2010] });
  });

  it("splits text into code points, never into surrogate halves", () => {
    expect(toCodePoints("a\u{1f600}b")).toEqual(["a", "\u{1f600}", "b"]);
  });
});
