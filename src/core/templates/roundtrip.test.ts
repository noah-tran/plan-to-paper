// Whole planners drawn through the real PDFKit writer and read back with pdf.js: the page count, where every link
// lands, the outline, and where the tabs and the toolbar reservation are in the file.
import { beforeAll, describe, expect, it } from "vitest";
import { createPdfWriter } from "../../pdf/pdfkit-adapter";
import { readPdf, testFonts, type ReadLink, type ReadPdf } from "../../pdf/test-support";
import { renderPlanner } from "../layout/planner";
import { RecordingWriter } from "../layout/test-support";
import { buildPlanner } from "../model/builder";
import { item, request } from "../model/test-support";
import type { PlannerItem, PlannerModel, PlannerRequest } from "../model/types";
import { contentBox, mirrorProfile, navigationBox, PROFILES, toolbarBox, type PageProfile } from "../profiles";

const A5 = PROFILES.a5 as PageProfile;
const EINK = PROFILES["eink-10in-3x4"] as PageProfile;

interface Made {
  readonly model: PlannerModel;
  readonly pdf: ReadPdf;
  /** Milliseconds to draw and save (no reading back), as measured in this run. */
  readonly saveMs: number;
  readonly readMs: number;
}

async function make(req: PlannerRequest, items: readonly PlannerItem[], profile: PageProfile): Promise<Made> {
  const model = buildPlanner(req, items);
  const writer = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: new Date("2026-12-04T10:00:00Z") } });
  const start = performance.now();
  renderPlanner(writer, model, profile);
  const bytes = await writer.save();
  const saved = performance.now();
  const pdf = await readPdf(bytes);
  return { model, pdf, saveMs: saved - start, readMs: performance.now() - saved };
}

const internal = (links: readonly ReadLink[]): ReadLink[] => links.filter((l) => l.targetPage !== undefined);

describe("the full 2027 planner on a5", () => {
  let made: Made;
  beforeAll(async () => {
    made = await make(request({ profile: "a5" }), [item("2027-01-05", "Write the report", { priority: 2 }), item("2027-03-09", "Dentist", { kind: "event", time: "10:00" })], A5);
  }, 120_000);

  it("has 431 pages of the profile's size", () => {
    expect(made.model.pages).toHaveLength(431);
    expect(made.pdf.pages).toHaveLength(431);
    for (const page of made.pdf.pages) {
      expect(page.width).toBeCloseTo(A5.width, 1);
      expect(page.height).toBeCloseTo(A5.height, 1);
    }
  });

  it("resolves every link annotation to a page, and to the page it was written for", () => {
    // What the recording writer was asked to link to, as page numbers, page by page.
    const recorder = new RecordingWriter();
    renderPlanner(recorder, made.model, A5);
    let links = 0;
    made.model.pages.forEach((page, i) => {
      const wanted = recorder
        .opsOf(page.key)
        .flatMap((op) => (op.kind === "linkToPage" ? [made.model.byKey.get(op.target)?.index] : []))
        .sort((a, b) => (a ?? 0) - (b ?? 0));
      const read = made.pdf.pages[i];
      const got = internal(read?.links ?? [])
        .map((l) => l.targetPage)
        .sort((a, b) => (a ?? 0) - (b ?? 0));
      expect(got, page.key).toEqual(wanted);
      expect(wanted.every((n) => n !== undefined && n >= 0 && n < 431), page.key).toBe(true);
      links += got.length;
      // Every other link is the daily note, on day pages only.
      const others = (read?.links ?? []).filter((l) => l.targetPage === undefined);
      expect(others.length, page.key).toBe(page.kind === "day" ? 1 : 0);
      for (const other of others) expect(other.uri).toMatch(/^obsidian:\/\/open\?vault=/);
    });
    expect(links).toBeGreaterThan(10_000);
    expect(made.pdf.namedDestinationCount).toBe(0);
  });

  it("has the outline: Contents, then each month with its weeks", () => {
    const { outline } = made.pdf;
    expect(outline).toHaveLength(13);
    expect(outline[0]).toMatchObject({ title: "Contents", targetPage: 0, children: [] });
    expect(outline[1]).toMatchObject({ title: "January 2027", targetPage: 1 });
    expect(outline[1]?.children[0]).toMatchObject({ title: "Week 53, 2026", targetPage: made.model.byKey.get("week:2026-12-28")?.index });
    expect(outline.slice(1).map((o) => o.title)).toEqual(
      ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((m) => `${m} 2027`),
    );
    expect(outline.slice(1).reduce((sum, o) => sum + o.children.length, 0)).toBe(53);
    for (const month of outline.slice(1)) {
      expect(month.targetPage).toBeDefined();
      for (const week of month.children) expect(week.targetPage).toBeDefined();
    }
  });

  it("extracts the text of each kind of page, tabs included", () => {
    const [index, january, week, day] = [0, 1, made.model.byKey.get("week:2027-01-04")?.index ?? 0, made.model.byKey.get("day:2027-01-05")?.index ?? 0].map((n) => made.pdf.pages[n]);
    expect(index?.lines).toEqual(expect.arrayContaining(["Contents", "January 2027", "December 2027", "Week 1", "Week 52"]));
    expect(january?.lines).toEqual(expect.arrayContaining(["January 2027", "Contents", "Mon", "Sun", "Wk"]));
    // The title of a task is cut to the width of its cell.
    expect(january?.lines.some((line) => line.startsWith("Write"))).toBe(true);
    expect(week?.lines).toEqual(expect.arrayContaining(["Week 1", "January 2027", "Mon 4 Jan", "Tue 5 Jan", "Write the report", "Index", "Jan", "Dec", "W1"]));
    expect(day?.lines).toEqual(expect.arrayContaining(["Tuesday, 5 January 2027", "Week 1", "Index", "Jan", "W1", "Tue", "5"]));
    // A tab is a link whose rectangle lies in the navigation strip: 1 + 12 + 1 + 7 on a full week.
    const nav = navigationBox(A5);
    const tabs = (day?.links ?? []).filter((l) => l.rect[0] !== undefined && l.rect[0] >= nav.x - 0.01 && (l.rect[2] ?? 0) <= nav.x + nav.width + 0.01);
    expect(tabs).toHaveLength(21);
  });

  it("draws and saves a full year in a time a build can afford", () => {
    // Reported by the run, not pinned: the limit only guards against a quadratic blow-up like an early version of the tabs.
    expect(made.saveMs).toBeLessThan(60_000);
  });
});

describe("a one-month planner on e-ink, left-handed, Sunday weeks, with an extra page after each day", () => {
  const req = request({
    range: { start: "2027-03-01", end: "2027-03-31" },
    profile: "eink-10in-3x4",
    weekStart: 0,
    leftHanded: true,
    extraPages: { kind: "dotted", after: "day", count: 1 },
  });
  let made: Made;
  beforeAll(async () => {
    made = await make(req, [item("2027-03-09", "Dentist", { kind: "event", time: "10:00" })], EINK);
  }, 60_000);

  const mirrored = mirrorProfile(EINK);
  const nav = navigationBox(mirrored);
  const content = contentBox(mirrored);
  const toolbar = toolbarBox(mirrored);

  it("has a page for the contents, the month, 5 weeks, 31 days and 31 extra pages", () => {
    expect(made.model.pages.map((p) => p.kind).reduce<Record<string, number>>((n, k) => ({ ...n, [k]: (n[k] ?? 0) + 1 }), {})).toEqual({
      index: 1,
      month: 1,
      week: 5,
      day: 31,
      extra: 31,
    });
    expect(made.pdf.pages).toHaveLength(69);
    for (const page of made.pdf.pages) expect([page.width, page.height]).toEqual([expect.closeTo(EINK.width, 1), expect.closeTo(EINK.height, 1)]);
  });

  it("puts the tabs on the left, the toolbar reservation on the right, and nothing in it", () => {
    expect(nav.x).toBeLessThan(content.x);
    expect(toolbar).toEqual({ x: EINK.width - 44, y: 0, width: 44, height: EINK.height });
    made.pdf.pages.forEach((page, i) => {
      const key = made.model.pages[i]?.key;
      for (const link of page.links) {
        const left = link.rect[0] ?? 0;
        const right = link.rect[2] ?? 0;
        const inNav = left >= nav.x - 0.01 && right <= nav.x + nav.width + 0.01;
        const inContent = left >= content.x - 0.01 && right <= content.x + content.width + 0.01;
        expect(inNav || inContent, `${key} link ${link.label}`).toBe(true);
        expect(right, `${key} link ${link.label}`).toBeLessThanOrEqual((toolbar?.x ?? Infinity) + 0.01);
      }
      for (const run of page.runs) {
        expect(run.x, `${key} text ${run.text}`).toBeGreaterThanOrEqual(nav.x - 0.01);
        expect(run.x, `${key} text ${run.text}`).toBeLessThan(toolbar?.x ?? Infinity);
      }
      expect(internal(page.links).length, key).toBeGreaterThan(0);
    });
  });

  it("has the weekday columns in Sunday order, and every link resolves", () => {
    const month = made.pdf.pages[made.model.byKey.get("month:2027-03")?.index ?? 0];
    expect(month?.lines.filter((t) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].includes(t))).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    for (const page of made.pdf.pages) {
      for (const link of page.links) {
        if (link.uri === undefined) expect(link.targetPage).toBeLessThan(69);
      }
    }
  });

  it("links every extra page back to its day, and the outline lists the five weeks under March", () => {
    made.model.pages.forEach((page, i) => {
      if (page.kind !== "extra") return;
      const parent = made.model.byKey.get(page.parent ?? "")?.index;
      const targets = internal(made.pdf.pages[i]?.links ?? []).map((l) => l.targetPage);
      expect(targets).toContain(parent);
    });
    expect(made.pdf.outline.map((o) => [o.title, o.children.length])).toEqual([
      ["Contents", 0],
      ["March 2027", 5],
    ]);
  });
});
