// The day page drawn through the real PDFKit writer on both profiles, then read back with pdf.js: the text must
// extract as drawn, and every link must land where it was written for.
import { beforeAll, describe, expect, it } from "vitest";
import { createPdfWriter } from "../../pdf/pdfkit-adapter";
import { readPdf, testFonts, type ReadLink, type ReadPage } from "../../pdf/test-support";
import { contentBox, PROFILES, type PageProfile } from "../profiles";
import { loadTemplate } from "../templates";
import { renderDayPage } from "./engine";
import { page, settings, task } from "./test-support";
import type { LayoutItem } from "./types";

const EXPECTED_URI = "obsidian://open?vault=Test%20Vault&file=Daily%2F2026-12-04.md";
const LONG_TASK = `An extremely long task description ${"that goes on and on ".repeat(20)}`;

const items: LayoutItem[] = [
  { kind: "event", text: "Standup", time: "09:00", end: "09:15" },
  { kind: "event", text: "Dentist", time: "15:30" },
  task("Pay the invoice", { priority: 3 }),
  task("Buy stamps"),
  task("Call the bank", { done: true }),
  task(LONG_TASK),
  ...Array.from({ length: 8 }, (_, i) => task(`Errand ${i + 1}`)),
];

const read = new Map<string, ReadPage>();

beforeAll(async () => {
  for (const profile of Object.values(PROFILES)) {
    const writer = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: new Date("2026-12-04T10:00:00Z") } });
    renderDayPage(writer, loadTemplate("day.standard"), profile, page({ items }), settings());
    // Stub targets, so that save resolves the crumb links.
    writer.addPage("week:2026-11-30", profile);
    writer.addPage("month:2026-12", profile);
    const pdf = await readPdf(await writer.save());
    expect(pdf.pages).toHaveLength(3);
    read.set(profile.id, pdf.pages[0] as ReadPage);
  }
});

/** The link's rectangle in the writer's top-left coordinates. */
const topLeft = (link: ReadLink, pageHeight: number) => {
  const [left, bottom, right, top] = link.rect as [number, number, number, number];
  return { x: left, y: pageHeight - top, width: right - left, height: top - bottom };
};

describe.each(Object.values(PROFILES))("day page round trip on $id", (profile: PageProfile) => {
  const get = (): ReadPage => read.get(profile.id) as ReadPage;

  it("has the profile's page size", () => {
    expect(get().width).toBeCloseTo(profile.width, 1);
    expect(get().height).toBeCloseTo(profile.height, 1);
  });

  it("extracts the title, crumbs, block titles, hours and items as drawn", () => {
    const lines = get().lines;
    expect(lines).toEqual(
      expect.arrayContaining([
        "Friday, 4 December 2026",
        "Week 49",
        "December 2026",
        "Priorities",
        "Tasks",
        "Notes",
        "Open daily note",
        "07:00",
        "20:00",
        "09:00-09:15 Standup",
        "15:30 Dentist",
        "Pay the invoice",
        "Buy stamps",
      ]),
    );
    expect(lines).not.toContain("21:00"); // the schedule ends at endHour
  });

  it("shows rows - 1 tasks, then the +N more row, and cuts the long task with an ellipsis", () => {
    const lines = get().lines;
    // Plain tasks: stamps, bank, long task and 8 errands = 11 for 9 rows: 8 shown, 3 hidden.
    expect(lines).toContain("+3 more");
    expect(lines).not.toContain("Errand 8");
    const cut = lines.find((line) => line.startsWith("An extremely long task"));
    expect(cut?.endsWith("…")).toBe(true);
    expect(cut?.length).toBeLessThan(LONG_TASK.length);
  });

  it("links the crumbs to the week and month pages and the daily note to its URI", () => {
    const links = get().links;
    const week = links.find((l) => l.label === "Week 49");
    const month = links.find((l) => l.label === "December 2026");
    const note = links.find((l) => l.label === "Open daily note");
    expect(week?.targetPage).toBe(1);
    expect(month?.targetPage).toBe(2);
    expect(note?.uri).toBe(EXPECTED_URI);
    expect(links).toHaveLength(3);
  });

  it("keeps every link and every text run inside the content box", () => {
    const area = contentBox(profile);
    const h = get().height;
    for (const link of get().links) {
      const r = topLeft(link, h);
      expect(r.x).toBeGreaterThanOrEqual(area.x - 0.01);
      expect(r.y).toBeGreaterThanOrEqual(area.y - 0.01);
      expect(r.x + r.width).toBeLessThanOrEqual(area.x + area.width + 0.01);
      expect(r.y + r.height).toBeLessThanOrEqual(area.y + area.height + 0.01);
    }
    for (const run of get().runs) {
      expect(run.x).toBeGreaterThanOrEqual(area.x - 0.01);
      expect(run.x).toBeLessThanOrEqual(area.x + area.width);
      expect(h - run.baseline).toBeGreaterThanOrEqual(area.y);
      expect(h - run.baseline).toBeLessThanOrEqual(area.y + area.height);
    }
  });
});
