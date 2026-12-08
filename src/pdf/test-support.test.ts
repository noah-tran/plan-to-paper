// Tests of the test helpers: a helper that silently misses data would make the real tests pass for the wrong reason.
import { describe, expect, it } from "vitest";
import { createPdfWriter } from "./pdfkit-adapter";
import { contentStreams, pageContents, testFonts } from "./test-support";

const SIZE = { width: 200, height: 200 };

describe("contentStreams", () => {
  it("returns every page's content stream, not only the first", async () => {
    const pdf = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: new Date("2026-12-04T10:00:00Z") } });
    for (const key of ["a", "b", "c"]) {
      pdf.addPage(key, SIZE);
      pdf.rect(10, 10, 50, 50);
    }
    const streams = contentStreams(await pdf.save());
    expect(streams).toHaveLength(3); // no text, so no font streams
    for (const stream of streams) expect(stream).toMatch(/ re\b/);
  });

  it("returns all Flate streams of a document with text: one per page, plus the data of both fonts", async () => {
    const pdf = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: new Date("2026-12-04T10:00:00Z") } });
    for (const key of ["a", "b", "c", "d"]) {
      pdf.addPage(key, SIZE);
      pdf.rect(10, 10, 50, 50);
      pdf.text(`Page ${key}`, 10, 100, { font: "regular", size: 11 });
      pdf.text(`Bold ${key}`, 10, 130, { font: "bold", size: 11 });
    }
    const bytes = await pdf.save();
    const streams = contentStreams(bytes);
    const declared = Buffer.from(bytes).toString("latin1").match(/\/Filter \/FlateDecode/g) ?? [];
    expect(streams).toHaveLength(declared.length); // every Flate stream in the file was found and inflated
    expect(pageContents(bytes)).toHaveLength(4); // the four page contents, told apart from font data
    expect(streams.filter((s) => / re\b/.test(s))).toHaveLength(4);
    expect(streams).toHaveLength(8); // 4 page contents + for each of the 2 fonts its program and its character map
  });
});
