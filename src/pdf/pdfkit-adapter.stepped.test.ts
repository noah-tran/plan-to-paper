// The PDF writer's save path: output collected directly, pages compacted, and a stepped save with a checkpoint.
// The rule for all of it: the bytes never change. Every path (checkpoint or not, PDFKit internals or the public fallback,
// compaction or not) must give the same file for the same drawing, and the fast path must really be the one that runs with
// the pinned PDFKit, so that an upgrade that changes its internals fails here instead of getting slow in silence.
import PDFDocument from "pdfkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPdfWriter, internalsOf, type PdfKitTuning } from "./pdfkit-adapter";
import { readPdf, testFonts } from "./test/support";
import type { PdfWriter, SaveProgress } from "./writer";

const FIXED_DATE = new Date("2026-12-04T10:00:00Z");
const BODY = { font: "regular", size: 11 } as const;
const BOLD = { font: "bold", size: 14 } as const;
const PAGES = ["index", "a", "b", "c", "d", "e"];

/** Six pages of two sizes with text, lines, rectangles, dots, forward and backward page links, URI links and an outline. */
function drawSample(tuning: PdfKitTuning = {}): PdfWriter {
  const pdf = createPdfWriter({ fonts: testFonts(), metadata: { title: "Sample", creationDate: FIXED_DATE } }, tuning);
  PAGES.forEach((key, i) => {
    pdf.addPage(key, i % 2 === 0 ? { width: 419.5, height: 595.3 } : { width: 595.3, height: 419.5 });
    pdf.text(`Page ${key}`, 36, 40, BOLD);
    pdf.text("A line of body text with a few words in it", 36, 70, BODY);
    for (let n = 0; n < 8; n++) pdf.line(36, 100 + n * 12, 300, 100 + n * 12);
    pdf.rect(36, 220, 100, 40, { fill: [230, 230, 230], stroke: [90, 90, 90] });
    pdf.dot(200, 240);
    pdf.linkToPage(36, 300, 120, 16, PAGES[(i + 1) % PAGES.length] as string, `To ${PAGES[(i + 1) % PAGES.length]}`); // the last one wraps to the first
    pdf.linkToPage(36, 330, 120, 16, "index", "To the index");
    pdf.linkToUri(36, 360, 120, 16, "obsidian://open?vault=Sample&file=Daily%2F2027-01-01.md", "Open the note");
  });
  pdf.outline("Index", "index", 0);
  pdf.outline("B", "b", 0);
  pdf.outline("C under B", "c", 1);
  return pdf;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));
const macrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the same bytes on every path", () => {
  it("gives one file with or without a checkpoint, with a yielding checkpoint, without the internals and without compaction", async () => {
    const reference = await drawSample().save();

    const sync: SaveProgress[] = [];
    const withSync = await drawSample().save({ checkpoint: (p) => void sync.push(p) });

    let yields = 0;
    const withYields = await drawSample().save({
      checkpoint: async () => {
        yields++;
        await macrotask(); // a real macrotask after every unit
      },
    });

    const noInternals = await drawSample({ internals: false }).save();
    const noInternalsWithCheckpoint = await drawSample({ internals: false }).save({ checkpoint: macrotask });
    const noCompaction = await drawSample({ compact: false }).save();
    const noCompactionWithCheckpoint = await drawSample({ compact: false }).save({ checkpoint: () => undefined });

    expect(sync.length).toBeGreaterThan(PAGES.length);
    expect(yields).toBe(sync.length);
    for (const [name, bytes] of Object.entries({ withSync, withYields, noInternals, noInternalsWithCheckpoint, noCompaction, noCompactionWithCheckpoint })) {
      expect(same(bytes, reference), name).toBe(true);
    }
  });

  it("gives a file that a reader opens with every link and bookmark in place", async () => {
    const stepped = await drawSample().save({ checkpoint: macrotask });
    const read = await readPdf(stepped);
    expect(read.pages).toHaveLength(PAGES.length);
    expect(read.pages[0]?.links.map((l) => l.targetPage)).toEqual([undefined, 1, 0]); // the URI link was added while drawing, the page links by save
    expect(read.pages[5]?.links.map((l) => l.targetPage)).toEqual([undefined, 0, 0]);
    expect(read.outline.map((item) => item.title)).toEqual(["Index", "B"]);
    expect(read.outline[1]?.children.map((item) => item.title)).toEqual(["C under B"]);
  });

  it("starts with the file header and ends with the end marker: nothing of the constructor's output is lost", async () => {
    const bytes = await drawSample().save();
    expect(Buffer.from(bytes.subarray(0, 8)).toString("latin1")).toBe("%PDF-1.4");
    expect(Buffer.from(bytes.subarray(-6)).toString("latin1")).toContain("%%EOF");
    expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
  });
});

describe("the checkpoint", () => {
  it("is called after every link, then after every page flush, in order, with running counts", async () => {
    const seen: SaveProgress[] = [];
    await drawSample().save({ checkpoint: (p) => void seen.push(p) });
    const pageLinks = 2 * PAGES.length; // two page links per page; `save` writes those (the URI link was added while drawing)
    const stages = seen.map((p) => p.stage);
    expect(stages).toEqual([...Array(pageLinks).fill("links"), ...Array(PAGES.length).fill("pages")]);
    expect(seen.filter((p) => p.stage === "links").map((p) => p.done)).toEqual(Array.from({ length: pageLinks }, (_, i) => i + 1));
    expect(seen.filter((p) => p.stage === "pages").map((p) => p.done)).toEqual(Array.from({ length: PAGES.length }, (_, i) => i + 1));
    for (const p of seen) expect(p.total).toBe(p.stage === "links" ? pageLinks : PAGES.length);
  });

  it("waits for the promise it gets before the next unit", async () => {
    let running = 0;
    let overlapped = false;
    let calls = 0;
    await drawSample().save({
      checkpoint: async () => {
        calls++;
        if (++running > 1) overlapped = true;
        await macrotask();
        running--;
      },
    });
    expect(calls).toBeGreaterThan(0);
    expect(overlapped).toBe(false);
  });

  it("stops the save with the checkpoint's own error: no more units run and the writer is spent", async () => {
    const pdf = drawSample();
    const seen: SaveProgress[] = [];
    const stop = new Error("stop here");
    await expect(
      pdf.save({
        checkpoint: (p) => {
          seen.push(p);
          if (p.stage === "pages" && p.done === 2) throw stop;
        },
      }),
    ).rejects.toBe(stop);
    expect(seen.at(-1)).toEqual({ stage: "pages", done: 2, total: PAGES.length });
    await expect(pdf.save()).rejects.toThrow(/already saved/);
  });

  it("is not called when a key is unknown: that fails before any unit runs", async () => {
    const pdf = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: FIXED_DATE } });
    pdf.addPage("index", { width: 100, height: 100 });
    pdf.linkToPage(1, 1, 10, 10, "nowhere", "Nowhere");
    const checkpoint = vi.fn();
    await expect(pdf.save({ checkpoint })).rejects.toThrow(/"nowhere"/);
    expect(checkpoint).not.toHaveBeenCalled();
  });

  it("reports one 'pages' step without the PDFKit internals, because the public flush is a single step", async () => {
    const seen: SaveProgress[] = [];
    await drawSample({ internals: false }).save({ checkpoint: (p) => void seen.push(p) });
    expect(seen.filter((p) => p.stage === "pages")).toEqual([{ stage: "pages", done: PAGES.length, total: PAGES.length }]);
  });
});

describe("the fast path with the pinned PDFKit", () => {
  it("recognises the shape of the installed PDFKit (0.21.0): the shape check says yes", () => {
    const doc = new PDFDocument({ autoFirstPage: false, bufferPages: true, font: null });
    doc.addPage({ size: [100, 100], margin: 0 });
    expect(internalsOf(doc)).toBe(doc);
  });

  it("flushes the pages one by one: one 'pages' step per page, and `flushPages` finds nothing left in `end()`", async () => {
    const flushed: number[] = [];
    const original = PDFDocument.prototype.flushPages;
    vi.spyOn(PDFDocument.prototype, "flushPages").mockImplementation(function (this: PDFDocument) {
      flushed.push((this as unknown as { _pageBuffer: unknown[] })._pageBuffer.length);
      original.call(this);
    });
    const seen: SaveProgress[] = [];
    await drawSample().save({ checkpoint: (p) => void seen.push(p) });
    expect(seen.filter((p) => p.stage === "pages")).toHaveLength(PAGES.length);
    expect(flushed).toEqual([0]); // public flushPages() was only called by end(), with an empty buffer
  });

  it("is what the fallback is not: forced off, the public `flushPages` does the work with every page still buffered", async () => {
    const flushed: number[] = [];
    const original = PDFDocument.prototype.flushPages;
    vi.spyOn(PDFDocument.prototype, "flushPages").mockImplementation(function (this: PDFDocument) {
      flushed.push((this as unknown as { _pageBuffer: unknown[] })._pageBuffer.length);
      original.call(this);
    });
    await drawSample({ internals: false }).save();
    expect(flushed).toEqual([PAGES.length, 0]); // our call flushes all of them, then `end()` finds none
  });

  it("keeps a finished page as one chunk (compaction), and leaves the small chunks when compaction is off", () => {
    type Spy = { doc: { _pageBuffer: { content: { buffer: Uint8Array[] } }[] } };
    const chunksOfFirstPage = (pdf: PdfWriter): number => (pdf as unknown as Spy).doc._pageBuffer[0]?.content.buffer.length ?? -1;
    expect(chunksOfFirstPage(drawSample())).toBe(1);
    expect(chunksOfFirstPage(drawSample({ compact: false }))).toBeGreaterThan(10);
    expect(chunksOfFirstPage(drawSample({ internals: false }))).toBeGreaterThan(10);
  });
});

describe("the shape check", () => {
  const page = () => ({ content: { buffer: [] as Uint8Array[] }, end: () => undefined });
  const shape = () => ({ _pageBuffer: [page()], _pageBufferStart: 0, endPageMarkings: () => [] });

  it("accepts a document with a page buffer, a counter, endPageMarkings and pages of the expected shape", () => {
    const doc = shape();
    expect(internalsOf(doc)).toBe(doc);
  });

  it("says no, and does not throw, for anything else: a different PDFKit must fall back to the public path", () => {
    expect(internalsOf(null)).toBeUndefined();
    expect(internalsOf(undefined)).toBeUndefined();
    expect(internalsOf("document")).toBeUndefined();
    expect(internalsOf({})).toBeUndefined();
    expect(internalsOf({ ...shape(), _pageBuffer: undefined })).toBeUndefined();
    expect(internalsOf({ ...shape(), _pageBuffer: new Set() })).toBeUndefined();
    expect(internalsOf({ ...shape(), _pageBufferStart: "0" })).toBeUndefined();
    expect(internalsOf({ ...shape(), endPageMarkings: undefined })).toBeUndefined();
    expect(internalsOf({ ...shape(), _pageBuffer: [] })).toBeUndefined(); // nothing to look at yet
    expect(internalsOf({ ...shape(), _pageBuffer: [{ content: { buffer: [] } }] })).toBeUndefined(); // no end()
    expect(internalsOf({ ...shape(), _pageBuffer: [{ content: {}, end: () => undefined }] })).toBeUndefined(); // buffer is not an array
    expect(internalsOf({ ...shape(), _pageBuffer: [{ content: { buffer: new Uint8Array(4) }, end: () => undefined }] })).toBeUndefined();
    expect(internalsOf({ ...shape(), _pageBuffer: [{ end: () => undefined }] })).toBeUndefined();
  });
});
