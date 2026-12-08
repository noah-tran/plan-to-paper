import { describe, expect, it } from "vitest";
import { createPdfWriter } from "./pdfkit-adapter";
import { pageContents, readPdf, testFonts } from "./test/support";
import type { PageSize, PdfWriter, TextStyle } from "./writer";

const A5: PageSize = { width: 419.5, height: 595.3 };
const BODY: TextStyle = { font: "regular", size: 11 };
const BOLD: TextStyle = { font: "bold", size: 14 };
const FIXED_DATE = new Date("2026-12-04T10:00:00Z");

function newWriter(pages: readonly string[] = ["a"]): PdfWriter {
  const pdf = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: FIXED_DATE } });
  for (const key of pages) pdf.addPage(key, A5);
  return pdf;
}

describe("fit", () => {
  const samples = [
    "Call the dentist about the appointment next week",
    "Zoë’s Łódź trip – “book the train” … then call Mr. Ōkami about №7 ‐ now",
    "Supercalifragilisticexpialidocious",
    "W",
    "A fairly long task name that will certainly need cutting somewhere along the line",
    "Cafe\u0301 au lait with combining marks e\u0301e\u0301e\u0301e\u0301e\u0301e\u0301",
  ];
  const styles = [BODY, BOLD, { font: "regular", size: 6 }, { font: "bold", size: 24 }] as const;

  it("returns a string that is never wider than the limit, for every limit from 0 to the full width", () => {
    const pdf = newWriter();
    let checked = 0;
    for (const style of styles) {
      for (const text of samples) {
        const full = pdf.width(text, style);
        for (let max = 0; max <= full + 5; max += 1.7) {
          const result = pdf.fit(text, max, style);
          expect(pdf.width(result, style), `"${text}" in ${max} pt`).toBeLessThanOrEqual(max);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("returns the text unchanged when it fits, and an ellipsis-ended prefix when it does not", () => {
    const pdf = newWriter();
    const text = "Call the dentist about the appointment next week";
    const full = pdf.width(text, BODY);
    expect(pdf.fit(text, full, BODY)).toBe(text);
    expect(pdf.fit(text, full + 100, BODY)).toBe(text);

    const cut = pdf.fit(text, full - 0.01, BODY);
    expect(cut.endsWith("…")).toBe(true);
    expect(text.startsWith(cut.slice(0, -1))).toBe(true);
    expect(pdf.width(cut, BODY)).toBeLessThanOrEqual(full - 0.01);
  });

  it("keeps as much text as fits: one more character would not fit", () => {
    const pdf = newWriter();
    const text = "Call the dentist about the appointment next week";
    for (const max of [20, 55, 90, 140, 200]) {
      const cut = pdf.fit(text, max, BODY);
      const kept = cut.slice(0, -1).length;
      // The next prefix that adds a visible character (a trailing space would be trimmed away).
      let next = kept + 1;
      while (text.slice(0, next).trimEnd().length === kept) next++;
      const longer = text.slice(0, next).trimEnd() + "…";
      expect(pdf.width(longer, BODY), `${max} pt`).toBeGreaterThan(max);
    }
  });

  it("gives the empty string when not even the ellipsis fits", () => {
    const pdf = newWriter();
    const ellipsis = pdf.width("…", BODY);
    expect(pdf.fit("a long text", ellipsis - 0.01, BODY)).toBe("");
    expect(pdf.fit("a long text", 0, BODY)).toBe("");
    expect(pdf.fit("a long text", ellipsis, BODY)).toBe("…");
  });

  it("measures replaced characters like the text that is drawn, and does not count anything", () => {
    const pdf = newWriter();
    const text = "Ōkami № 5 ‐ ☃ and some more words to cut";
    expect(pdf.width(text, BODY)).toBe(pdf.width("Okami No. 5 - ? and some more words to cut", BODY));
    const cut = pdf.fit(text, 80, BODY);
    expect(pdf.width(cut, BODY)).toBeLessThanOrEqual(80);
    expect(pdf.fallbackCount).toBe(0); // only drawing counts
  });

  it("returns the very same string when it fits, even if it is not in NFC", () => {
    const pdf = newWriter();
    const decomposed = "Cafe\u0301";
    expect(decomposed).not.toBe(decomposed.normalize("NFC"));
    expect(pdf.fit(decomposed, 1000, BODY)).toBe(decomposed);
    expect(pdf.fit("", 10, BODY)).toBe("");
  });

  it("does not cut a letter from its combining mark", () => {
    const pdf = newWriter();
    const text = "e\u0301e\u0301e\u0301e\u0301e\u0301e\u0301e\u0301e\u0301";
    for (let max = 5; max < 60; max += 1.3) {
      const cut = pdf.fit(text, max, BODY);
      if (cut !== text) expect(cut.normalize("NFC")).toBe(cut); // a cut string is never split inside a letter
      expect(/^\p{M}/u.test(cut)).toBe(false);
    }
  });
});

describe("page keys", () => {
  it("throws from save when a page link names an unknown key, and the message names it", async () => {
    const pdf = newWriter(["index"]);
    pdf.linkToPage(10, 10, 50, 12, "week-2027-W01", "Go to week 1");
    await expect(pdf.save()).rejects.toThrow(/"week-2027-W01"/);
  });

  it("names the page and the label of the broken link", async () => {
    const pdf = newWriter(["index"]);
    pdf.linkToPage(10, 10, 50, 12, "nowhere", "Go to nowhere");
    await expect(pdf.save()).rejects.toThrow(/Go to nowhere.*index/);
  });

  it("throws from save when an outline entry names an unknown key", async () => {
    const pdf = newWriter(["index"]);
    pdf.outline("Missing", "no-such-page");
    await expect(pdf.save()).rejects.toThrow(/"no-such-page"/);
  });

  it("accepts a forward link: the key may be added later", async () => {
    const pdf = newWriter(["index"]);
    pdf.linkToPage(10, 10, 50, 12, "later", "Forward");
    pdf.addPage("later", A5);
    const read = await readPdf(await pdf.save());
    expect(read.pages[0]?.links.map((l) => l.targetPage)).toEqual([1]);
  });

  it("rejects a duplicate or empty key", () => {
    const pdf = newWriter(["a"]);
    expect(() => pdf.addPage("a", A5)).toThrow(/"a"/);
    expect(() => pdf.addPage("", A5)).toThrow(/empty/);
  });

  it("rejects drawing before the first page, an unknown font key, and bad numbers", () => {
    const empty = createPdfWriter({ fonts: testFonts() });
    expect(() => empty.text("x", 0, 0, BODY)).toThrow(/addPage/);
    expect(() => empty.rect(0, 0, 1, 1)).toThrow(/addPage/);

    const pdf = newWriter();
    expect(() => pdf.text("x", 0, 0, { font: "italic", size: 10 })).toThrow(/"italic"/);
    expect(() => pdf.width("x", { font: "italic", size: 10 })).toThrow(/"italic"/);
    expect(() => pdf.text("x", Number.NaN, 0, BODY)).toThrow(/finite/);
    expect(() => pdf.text("x", 0, 0, { font: "regular", size: 0 })).toThrow(/positive/);
    expect(() => pdf.linkToPage(0, 0, Number.POSITIVE_INFINITY, 1, "a", "x")).toThrow(/finite/);
  });

  it("refuses an empty document and a second save", async () => {
    await expect(createPdfWriter({ fonts: testFonts() }).save()).rejects.toThrow(/no pages/);
    const pdf = newWriter();
    await pdf.save();
    await expect(pdf.save()).rejects.toThrow(/already saved/);
    expect(() => pdf.addPage("b", A5)).toThrow(/already saved/);
  });
});

describe("rect", () => {
  const STYLE: TextStyle = { font: "regular", size: 11 };
  const squares = (content: string): string[] => content.match(/[\d.]+ [\d.]+ [\d.]+ [\d.]+ re\b/g) ?? [];
  const BIG_BOX = /\s10 20 100 100 re\b|^10 20 100 100 re\b/m;

  it("draws nothing for a rectangle with no fill and no outline, and does not leak into later drawing", async () => {
    const pdf = newWriter();
    pdf.rect(10, 20, 100, 100, { stroke: null });
    pdf.dot(300, 300);
    pdf.line(10, 400, 200, 400);
    pdf.text("after", 10, 450, STYLE);
    const content = pageContents(await pdf.save()).join("\n");
    // Only the dot's tiny square is a rectangle; the 100 x 100 box is never added to the path.
    expect(content).not.toMatch(BIG_BOX);
    expect(squares(content)).toHaveLength(1);
    expect(squares(content)[0]).toMatch(/ 0\.6 0\.6 re$/);
  });

  it("does add the rectangle when it is filled or outlined, so the check above can fail", async () => {
    for (const style of [{ stroke: [0, 0, 0] as const }, { fill: [200, 200, 200] as const }, {}]) {
      const pdf = newWriter();
      pdf.rect(10, 20, 100, 100, style);
      const content = pageContents(await pdf.save()).join("\n");
      expect(content, JSON.stringify(style)).toMatch(BIG_BOX);
    }
  });
});

describe("URI links", () => {
  it("accepts a percent-encoded obsidian URI and rejects non-ASCII or spaces", () => {
    const pdf = newWriter();
    expect(() => pdf.linkToUri(0, 0, 10, 10, "obsidian://open?vault=My%20Vault", "ok")).not.toThrow();
    expect(() => pdf.linkToUri(0, 0, 10, 10, "obsidian://open?vault=Vault Ünï", "bad")).toThrow(/ASCII/);
    expect(() => pdf.linkToUri(0, 0, 10, 10, "", "bad")).toThrow(/ASCII/);
  });
});

describe("outline", () => {
  it("rejects a level more than one deeper than the previous entry", () => {
    const pdf = newWriter();
    expect(() => pdf.outline("Deep", "a", 1)).toThrow(/level 1/);
    pdf.outline("Top", "a", 0);
    expect(() => pdf.outline("Too deep", "a", 2)).toThrow(/level 2/);
    expect(() => pdf.outline("Negative", "a", -1)).toThrow(RangeError);
    expect(() => pdf.outline("Fractional", "a", 0.5)).toThrow(RangeError);
    expect(() => pdf.outline("Fine", "a", 1)).not.toThrow();
  });
});

describe("glyph fallback", () => {
  it("replaces missing glyphs, counts them per drawn character, and lists the code points", async () => {
    const pdf = newWriter();
    pdf.text("Ōkami № 5", 36, 40, BODY); // O-macron, numero sign
    pdf.text("☃☃ ok", 36, 60, BODY); // two snowmen
    pdf.text("plain text – “fine” …", 36, 80, BODY);
    expect(pdf.fallbackCount).toBe(4);
    expect(pdf.fallbackCodePoints).toEqual([0x14c, 0x2116, 0x2603]);

    const read = await readPdf(await pdf.save());
    expect(read.pages[0]?.lines).toEqual(["Okami No. 5", "?? ok", "plain text – “fine” …"]);
  });

  it("counts a character each time it is drawn, not each time it is measured", () => {
    const pdf = newWriter();
    const text = "☃";
    pdf.width(text, BODY);
    pdf.fit(text, 100, BODY);
    expect(pdf.fallbackCount).toBe(0);
    pdf.text(text, 0, 20, BODY);
    pdf.text(text, 0, 40, BODY);
    expect(pdf.fallbackCount).toBe(2);
    expect(pdf.fallbackCodePoints).toEqual([0x2603]);
  });

  it("counts nothing for text the font covers", () => {
    const pdf = newWriter();
    pdf.text("En dash – em dash — ellipsis … curly ’ “ ” café", 36, 40, BODY);
    expect(pdf.fallbackCount).toBe(0);
    expect(pdf.fallbackCodePoints).toEqual([]);
  });
});

describe("output", () => {
  it("is reproducible with a fixed creation date", async () => {
    const make = async (): Promise<Uint8Array> => {
      const pdf = newWriter(["a", "b"]);
      pdf.text("Same every time", 36, 40, BODY);
      pdf.linkToPage(36, 36, 100, 16, "b", "To b");
      pdf.outline("B", "b");
      return pdf.save();
    };
    expect(Buffer.from(await make()).equals(Buffer.from(await make()))).toBe(true);
  });

  it("returns exactly the PDF in a fresh array", async () => {
    const bytes = await newWriter().save();
    expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
    expect(Buffer.from(bytes.subarray(0, 8)).toString("latin1")).toBe("%PDF-1.4");
    expect(Buffer.from(bytes.subarray(-6)).toString("latin1")).toContain("%%EOF");
  });

  it("embeds a subset of each font that was used, and no standard font", async () => {
    const pdf = newWriter();
    pdf.text("Subset me", 36, 40, BODY);
    pdf.text("Bold too", 36, 60, BOLD);
    const bytes = await pdf.save();
    const { raw } = await readPdf(bytes);
    const names = [...raw.matchAll(/\/BaseFont \/([A-Z]{6}\+[\w-]+)/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(2);
    expect(names.some((n) => n?.endsWith("-Regular"))).toBe(true);
    expect(names.some((n) => n?.endsWith("-Bold"))).toBe(true);
    expect(raw).toMatch(/\/FontFile2 \d+ 0 R/);
    expect(raw).not.toMatch(/\/Helvetica/);
    // The two TrueType files are about 130 KB together; a subset document is a small fraction of that.
    expect(bytes.byteLength).toBeLessThan(20_000);
  });

  it("writes the metadata: title, language, creator, producer and creation date", async () => {
    const pdf = createPdfWriter({
      fonts: testFonts(),
      metadata: { title: "Plan – 2027", author: "A. Writer", subject: "Test", creationDate: FIXED_DATE },
    });
    pdf.addPage("a", A5);
    const { info, raw } = await readPdf(await pdf.save());
    expect(info["Title"]).toBe("Plan – 2027");
    expect(info["Author"]).toBe("A. Writer");
    expect(info["Subject"]).toBe("Test");
    expect(info["Creator"]).toBe("PDF writer"); // neutral default: the writer carries no plugin name
    expect(info["Producer"]).toBe("PDF writer");
    expect(info["CreationDate"]).toBe("D:20261204100000Z");
    expect(raw).toMatch(/\/Lang \(en-US\)/);
    expect(raw).toMatch(/\/DisplayDocTitle true/);
    expect(raw).not.toContain("PDFKit");
  });

  it("lets a caller choose creator, producer and language", async () => {
    const pdf = createPdfWriter({
      fonts: testFonts(),
      metadata: { creator: "Tool A", producer: "Tool B", lang: "en-GB", creationDate: FIXED_DATE },
    });
    pdf.addPage("a", A5);
    const { info, raw } = await readPdf(await pdf.save());
    expect(info["Creator"]).toBe("Tool A");
    expect(info["Producer"]).toBe("Tool B");
    expect(raw).toMatch(/\/Lang \(en-GB\)/);
    expect(raw).not.toMatch(/\/DisplayDocTitle/); // no title, nothing to display
  });
});
