// Writes a small multi-page document with the writer, then reads it back with pdf.js, the engine behind
// Obsidian's PDF viewer. Text must extract exactly and every link must land on the page it was written for.
import { beforeAll, describe, expect, it } from "vitest";
import { createPdfWriter } from "./pdfkit-adapter";
import { CAP_HEIGHT_EM, readPdf, testFonts, type ReadPdf } from "./test-support";
import type { PageSize, TextStyle } from "./writer";

const PORTRAIT: PageSize = { width: 419.5, height: 595.3 };
const LANDSCAPE: PageSize = { width: 595.3, height: 419.5 };
const HEADING: TextStyle = { font: "bold", size: 16 };
const BODY: TextStyle = { font: "regular", size: 11 };
const VAULT_URI = `obsidian://open?vault=${encodeURIComponent("Planner Vault Ünï")}`;
const TYPOGRAPHY = "Typography: en dash – em dash — ellipsis … curly ’ “double” ‘single’";

// Rectangles of the links, in the writer's top-left coordinates.
const FORWARD = { x: 36, y: 100, w: 150, h: 16 };
const FORWARD_TO_DAY = { x: 36, y: 130, w: 150, h: 16 };
const TO_LANDSCAPE = { x: 36, y: 160, w: 150, h: 16 };
const VAULT = { x: 36, y: 190, w: 180, h: 16 };
const BACK = { x: 36, y: 100, w: 150, h: 16 };
const BACK_FROM_LANDSCAPE = { x: 60, y: 300, w: 120, h: 14 };

let read: ReadPdf;

beforeAll(async () => {
  const pdf = createPdfWriter({
    fonts: testFonts(),
    metadata: { title: "Round trip", creationDate: new Date("2026-12-04T10:00:00Z") },
  });
  // Index first: all its links point at pages that do not exist yet when it is drawn.
  pdf.addPage("index", PORTRAIT);
  pdf.text("Index", 36, 40, HEADING);
  pdf.text(TYPOGRAPHY, 36, 70, BODY);
  pdf.text("Go to the week", 36, 108, BODY);
  pdf.linkToPage(FORWARD.x, FORWARD.y, FORWARD.w, FORWARD.h, "week", "Go to the week");
  pdf.text("Go to the day", 36, 138, BODY);
  pdf.linkToPage(FORWARD_TO_DAY.x, FORWARD_TO_DAY.y, FORWARD_TO_DAY.w, FORWARD_TO_DAY.h, "day", "Go to the day");
  pdf.text("Go to the notes", 36, 168, BODY);
  pdf.linkToPage(TO_LANDSCAPE.x, TO_LANDSCAPE.y, TO_LANDSCAPE.w, TO_LANDSCAPE.h, "notes", "Go to the notes");
  pdf.text("Open this vault in Obsidian", 36, 198, BODY);
  pdf.linkToUri(VAULT.x, VAULT.y, VAULT.w, VAULT.h, VAULT_URI, "Open this vault in Obsidian");
  pdf.line(36, 230, 380, 230);
  pdf.rect(36, 240, 100, 40, { stroke: [160, 160, 160] });
  pdf.rect(150, 240, 40, 40, { fill: [230, 230, 230] });
  pdf.rect(200, 240, 40, 40, { fill: [230, 230, 230], stroke: [90, 90, 90], lineWidth: 1 });
  pdf.dot(250, 260);

  pdf.addPage("week", PORTRAIT);
  pdf.text("Week", 36, 40, HEADING);
  pdf.text("Back to the index", 36, 108, BODY);
  pdf.linkToPage(BACK.x, BACK.y, BACK.w, BACK.h, "index", "Back to the index");

  pdf.addPage("day", PORTRAIT);
  pdf.text("Day – “Monday” …", 36, 40, HEADING);
  pdf.text("Back to the week", 36, 108, BODY);
  pdf.linkToPage(BACK.x, BACK.y, BACK.w, BACK.h, "week", "Back to the week");

  // A page of another size, added last: the case where PDFKit keeps the wrong transform (recipe pitfall 7).
  pdf.addPage("notes", LANDSCAPE);
  pdf.text("Notes", 36, 40, HEADING);
  pdf.text("Back to the index from the notes", 60, 310, BODY);
  pdf.linkToPage(BACK_FROM_LANDSCAPE.x, BACK_FROM_LANDSCAPE.y, BACK_FROM_LANDSCAPE.w, BACK_FROM_LANDSCAPE.h, "index", "Back to the index from the notes");

  pdf.outline("Index", "index");
  pdf.outline("Week", "week", 1);
  pdf.outline("Day", "day", 2);
  pdf.outline("Notes", "notes");

  read = await readPdf(await pdf.save());
});

const closeTo = (actual: readonly number[], expected: readonly number[]): void => {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 1));
};

/** PDF rectangle (origin bottom-left) of a box given in top-left coordinates on a page of the given height. */
const pdfRect = (box: { x: number; y: number; w: number; h: number }, pageHeight: number): number[] => [
  box.x,
  pageHeight - (box.y + box.h),
  box.x + box.w,
  pageHeight - box.y,
];

describe("round trip through pdf.js", () => {
  it("has four pages with the sizes that were asked for", () => {
    expect(read.pages.map((p) => [p.width, p.height])).toEqual([
      [PORTRAIT.width, PORTRAIT.height],
      [PORTRAIT.width, PORTRAIT.height],
      [PORTRAIT.width, PORTRAIT.height],
      [LANDSCAPE.width, LANDSCAPE.height],
    ]);
  });

  it("extracts the text of every page exactly", () => {
    expect(read.pages.map((p) => p.lines)).toEqual([
      ["Index", TYPOGRAPHY, "Go to the week", "Go to the day", "Go to the notes", "Open this vault in Obsidian"],
      ["Week", "Back to the index"],
      ["Day – “Monday” …", "Back to the week"],
      ["Notes", "Back to the index from the notes"],
    ]);
  });

  it("places text with y at the top of the capitals", () => {
    const heading = read.pages[0]?.runs[0];
    expect(heading?.text).toBe("Index");
    expect(heading?.x).toBeCloseTo(36, 1);
    // Baseline = y + cap height, measured from the top; pdf.js reports it from the bottom.
    expect(heading?.baseline).toBeCloseTo(PORTRAIT.height - (40 + CAP_HEIGHT_EM * HEADING.size), 1);
  });

  it("resolves every internal link to the expected page, forward and back", () => {
    const targets = read.pages.map((p) => p.links.filter((l) => l.targetPage !== undefined).map((l) => [l.label, l.targetPage]));
    expect(targets).toEqual([
      [["Go to the week", 1], ["Go to the day", 2], ["Go to the notes", 3]],
      [["Back to the index", 0]],
      [["Back to the week", 1]],
      [["Back to the index from the notes", 0]],
    ]);
  });

  it("puts every link rectangle where it was drawn, also on a page that is not the last page's size", () => {
    const [index, week, day, notes] = read.pages;
    const byLabel = (page: typeof index, label: string) => page?.links.find((l) => l.label === label)?.rect ?? [];
    // The index page is portrait but the last page added is landscape: the case that went wrong in PDFKit.
    closeTo(byLabel(index, "Go to the week"), pdfRect(FORWARD, PORTRAIT.height));
    closeTo(byLabel(index, "Go to the day"), pdfRect(FORWARD_TO_DAY, PORTRAIT.height));
    closeTo(byLabel(index, "Go to the notes"), pdfRect(TO_LANDSCAPE, PORTRAIT.height));
    closeTo(byLabel(index, "Open this vault in Obsidian"), pdfRect(VAULT, PORTRAIT.height));
    closeTo(byLabel(week, "Back to the index"), pdfRect(BACK, PORTRAIT.height));
    closeTo(byLabel(day, "Back to the week"), pdfRect(BACK, PORTRAIT.height));
    closeTo(byLabel(notes, "Back to the index from the notes"), pdfRect(BACK_FROM_LANDSCAPE, LANDSCAPE.height));
  });

  it("keeps the obsidian:// link as a URI", () => {
    const uris = read.pages.flatMap((p) => p.links.map((l) => l.uri)).filter((u) => u !== undefined);
    expect(uris).toEqual([VAULT_URI]);
    expect(VAULT_URI).toBe("obsidian://open?vault=Planner%20Vault%20%C3%9Cn%C3%AF");
    expect(read.pages[0]?.links.find((l) => l.uri !== undefined)?.targetPage).toBeUndefined();
  });

  it("uses explicit [page /Fit] destinations and no named destinations", () => {
    expect(read.namedDestinationCount).toBe(0);
    // A destination given by name would be a string after /Dest or /D.
    expect(read.raw).not.toMatch(/\/Dest\s*\(/);
    expect(read.raw).not.toMatch(/\/D\s*\(/);
    const destinations = [...read.raw.matchAll(/\/Dest \[(\d+) 0 R \/Fit\]/g)];
    // 6 page links and 4 outline entries
    expect(destinations).toHaveLength(10);
  });

  it("writes the outline with its nesting and targets", () => {
    expect(read.outline).toEqual([
      {
        title: "Index",
        targetPage: 0,
        children: [{ title: "Week", targetPage: 1, children: [{ title: "Day", targetPage: 2, children: [] }] }],
      },
      { title: "Notes", targetPage: 3, children: [] },
    ]);
  });

  it("writes the metadata and the vector shapes", () => {
    expect(read.info["Title"]).toBe("Round trip");
    expect(read.raw).toMatch(/\/Lang \(en-US\)/);
    expect(read.raw).not.toContain("PDFKit");
    // Pages are vectors: no image objects at all.
    expect(read.raw).not.toMatch(/\/Subtype \/Image/);
  });
});
