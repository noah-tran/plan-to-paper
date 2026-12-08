// Labels and vault text through the real writer: December 2026 with sample items is drawn through
// the PDFKit adapter and read back with pdf.js. For every page kind the labels of the string table and the text of the
// sample items must extract exactly as drawn (cut with an ellipsis where they are cut), in portrait and in landscape.
import { beforeAll, describe, expect, it } from "vitest";
import { createPdfWriter } from "../../pdf/pdfkit-adapter";
import { readPdf, testFonts, type ReadPdf } from "../../pdf/test-support";
import { renderPlanner } from "../layout/planner";
import { realFontRecorder } from "../layout/test-support";
import { loadTemplateSet } from "../templates";
import { buildPlanner } from "../model/builder";
import { item, request } from "../model/test-support";
import type { PlannerItem, PlannerModel, PlannerRequest } from "../model/types";
import { getProfile, type Orientation } from "../profiles";
import { fixedLabels } from "./test-support";
import { strings } from ".";

const text = strings("en");
const LONG = `A really long errand that has to be cut to fit ${"and goes on for a while ".repeat(6)}`;

/** Sample vault items: priorities, done and plain tasks, timed events with and without an end, a date and long texts. */
const ITEMS: PlannerItem[] = [
  item("2026-12-07", "Pay the invoice", { priority: 3 }),
  item("2026-12-07", "Book flights", { priority: 2 }),
  item("2026-12-07", "Water the plants", { priority: 1 }),
  item("2026-12-07", "Buy stamps"),
  item("2026-12-07", "Call the bank", { done: true }),
  item("2026-12-07", LONG),
  item("2026-12-07", "Standup", { kind: "event", time: "09:00", end: "09:15" }),
  item("2026-12-07", "Dentist", { kind: "event", time: "15:30" }),
  item("2026-12-07", "Design review with the whole team and the new hires", { kind: "event", time: "11:00", end: "12:30" }),
  item("2026-12-07", "Sam's birthday", { kind: "date" }),
  // A quiet day: everything fits in a month cell and a week row.
  item("2026-12-15", "Passport"),
  item("2026-12-15", "Physio", { kind: "event", time: "15:30" }),
  // A day with more tasks than rows: the "+N more" row.
  ...Array.from({ length: 14 }, (_, i) => item("2026-12-09", `Errand ${i + 1}`)),
];

/** The excerpt of the daily note of the busy day: a paragraph and a list with levels. */
const EXCERPT = [
  "Went for a walk and read the plan.",
  "",
  "- idea one",
  "  - a nested idea",
  "    - a third level",
  "- the last idea",
].join("\n");
const EXCERPTS: ReadonlyMap<string, string> = new Map([["2026-12-07", EXCERPT]]);

const DAY = "day:2026-12-07";

interface Made {
  readonly model: PlannerModel;
  readonly pdf: ReadPdf;
  /** What the recorder (real font widths) says was drawn on each page, by key. */
  readonly drawn: ReadonlyMap<string, string[]>;
}

async function make(profile: string, orientation: Orientation, overrides: Partial<PlannerRequest> = {}, items: readonly PlannerItem[] = ITEMS): Promise<Made> {
  const model = buildPlanner(
    request({
      range: { start: "2026-12-01", end: "2026-12-31" },
      profile,
      orientation,
      mode: "prefilled",
      extraPages: { kind: "lined", after: "week", count: 1 },
      ...overrides,
    }),
    items,
    EXCERPTS,
  );
  const writer = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: new Date("2026-12-04T10:00:00Z") } });
  renderPlanner(writer, model, getProfile(profile));
  const pdf = await readPdf(await writer.save());

  const recorder = realFontRecorder();
  renderPlanner(recorder, model, getProfile(profile));
  const drawn = new Map(model.pages.map((p) => [p.key, recorder.opsOf(p.key).flatMap((op) => (op.kind === "text" ? [op.text] : []))]));
  return { model, pdf, drawn };
}

/**
 * The extracted lines of a page, by key. pdf.js adds a line of a single space between two runs that sit on one line
 * with a gap; those are not drawn text, so they are left out.
 */
const linesOf = (made: Made, key: string): readonly string[] =>
  (made.pdf.pages[made.model.byKey.get(key)?.index ?? -1]?.lines ?? []).filter((line) => line.trim() !== "");

/** True when some line is `full`, or is `full` cut with an ellipsis. */
const hasCut = (lines: readonly string[], full: string): boolean => lines.some((l) => l === full || (l.endsWith("…") && l.length > 1 && full.startsWith(l.slice(0, -1))));

const CASES = [
  { profile: "eink-10in-3x4", orientation: "portrait" },
  { profile: "eink-10in-3x4", orientation: "landscape" },
  { profile: "a5", orientation: "landscape" },
  { profile: "letter", orientation: "portrait" },
] as const;

describe.each(CASES)("extraction from $profile, $orientation", ({ profile, orientation }) => {
  let made: Made;
  const set = loadTemplateSet("standard");
  beforeAll(async () => {
    made = await make(profile, orientation);
  });

  it("has a page for every page of the model, of the oriented size", () => {
    const oriented = orientation === "landscape" ? [getProfile(profile).height, getProfile(profile).width] : [getProfile(profile).width, getProfile(profile).height];
    expect(made.pdf.pages).toHaveLength(made.model.pages.length);
    for (const page of made.pdf.pages) expect([page.width, page.height].map((n) => Math.round(n * 10) / 10)).toEqual(oriented);
    expect(new Set(made.model.pages.map((p) => p.kind))).toEqual(new Set(["index", "month", "week", "day", "extra"]));
  });

  it("extracts exactly the text that was drawn, on every page, in drawing order", () => {
    for (const page of made.model.pages) expect(linesOf(made, page.key), page.key).toEqual(made.drawn.get(page.key));
  });

  it("extracts the labels of the string table whole on every kind of page", () => {
    for (const page of made.model.pages) {
      const lines = linesOf(made, page.key);
      for (const label of fixedLabels(made.model, page, set)) expect(lines, `${page.key}: "${label}"`).toContain(label);
    }
  });

  it("extracts the contents page: Contents, every month, every week, and the Index tab", () => {
    const lines = linesOf(made, "index");
    expect(lines).toEqual(expect.arrayContaining([text.contents(), "December 2026", "Week 49", "Week 53", text.indexTab(), "Dec"]));
    for (const week of made.model.pages.filter((p) => p.kind === "week")) {
      expect(lines).toContain(text.weekLabel(week.date as string, 1));
    }
  });

  it("extracts the month page: title, link, weekday and week headings, day and week numbers, items", () => {
    const lines = linesOf(made, "month:2026-12");
    expect(lines).toEqual(expect.arrayContaining(["December 2026", text.contents(), text.weekColumn(), "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "1", "31", "49", "53"]));
    // A quiet day shows its items whole, the time first.
    expect(lines).toEqual(expect.arrayContaining(["Passport", "15:30 Physio"]));
    // The first entry of the busy day is its date (the order of the day page: dates, timed items, then tasks).
    expect(hasCut(lines, "Sam's birthday")).toBe(true);
    // The busy day has more items than a cell has lines.
    expect(lines.some((l) => /^\+\d+ more$/.test(l))).toBe(true);
  });

  it("extracts the week page: the week title, the month link, the seven day names, and the items", () => {
    const lines = linesOf(made, "week:2026-12-07");
    expect(lines).toEqual(
      expect.arrayContaining([
        text.weekLabel("2026-12-07", 1),
        "December 2026",
        "Mon 7 Dec",
        "Tue 8 Dec",
        "Wed 9 Dec",
        "Thu 10 Dec",
        "Fri 11 Dec",
        "Sat 12 Dec",
        "Sun 13 Dec",
      ]),
    );
    expect(hasCut(lines, "Sam's birthday")).toBe(true);
    // A quiet day of the next week, whole.
    expect(linesOf(made, "week:2026-12-14")).toEqual(expect.arrayContaining(["Passport", "15:30 Physio"]));
    expect(lines.some((l) => /^\+\d+ more$/.test(l))).toBe(true);
  });

  it("extracts the day page: the long date, the links, the three headings, the hours, and the item text", () => {
    const lines = linesOf(made, DAY);
    expect(lines).toEqual(
      expect.arrayContaining(["Monday, 7 December 2026", text.weekLabel("2026-12-07", 1), "December 2026", "Priorities", "Tasks", "Notes", "Open daily note", "All day"]),
    );
    const { startHour, endHour } = made.model.request.schedule;
    for (let hour = startHour; hour < endHour; hour++) expect(lines).toContain(text.hour(hour));
    expect(lines).not.toContain(text.hour(endHour));

    // Prioritised tasks go to Priorities, highest first; plain tasks to Tasks; events to their hour with their times.
    const at = (line: string): number => lines.indexOf(line);
    expect(at("Pay the invoice")).toBeGreaterThanOrEqual(0);
    expect(at("Pay the invoice")).toBeLessThan(at("Book flights"));
    expect(at("Book flights")).toBeLessThan(at("Water the plants"));
    expect(lines).toEqual(expect.arrayContaining(["Buy stamps", "Call the bank", "09:00-09:15 Standup", "15:30 Dentist"]));
    // The date has no time: it is in the All day strip, above the first hour (the strip is drawn first, so it extracts first after the title).
    expect(lines).toContain("Sam's birthday");
    expect(at("All day")).toBeGreaterThanOrEqual(0);
    expect(at("Sam's birthday")).toBeGreaterThan(at("All day"));
    expect(at("Sam's birthday")).toBeLessThan(at(text.hour(8)));
    // A done task is the last of its list: "Call the bank" is done and comes before the long task in the input, but is drawn after it.
    const longAt = lines.findIndex((l) => l.startsWith("A really long errand"));
    expect(longAt).toBeGreaterThanOrEqual(0);
    expect(at("Call the bank")).toBeGreaterThan(at("Buy stamps"));
    expect(at("Call the bank")).toBeGreaterThan(longAt);
    expect(hasCut(lines, "11:00-12:30 Design review with the whole team and the new hires")).toBe(true);

    // The long task is cut with an ellipsis, and the whole text is nowhere.
    const cut = lines.find((l) => l.startsWith("A really long errand"));
    expect(cut?.endsWith("…")).toBe(true);
    expect(lines).not.toContain(LONG);
    expect(hasCut(lines, LONG)).toBe(true);
  });

  it("extracts the lines of the excerpt whole under the Notes title, with no blank in front of an indented line", () => {
    const lines = linesOf(made, DAY);
    const rows = ["Went for a walk and read the plan.", "- idea one", "- a nested idea", "- a third level", "- the last idea"];
    // The Notes area of a landscape page is low: half of it holds 2 lines on a5 and 4 on eink-10in-3x4 (a 30-line excerpt, measured with
    // the real font, shows 8 in portrait). Portrait pages show the whole excerpt of this test.
    const under = lines.slice(lines.indexOf("Notes") + 1);
    const shown = rows.filter((row) => under.includes(row));
    const cutRow = rows.find((row) => !under.includes(row) && under.some((l) => l === `${row}…`));
    if (orientation === "portrait") expect(shown).toEqual(rows);
    else expect(shown.length + (cutRow === undefined ? 0 : 1)).toBeGreaterThanOrEqual(1);
    // The rows that are drawn are the first ones, in order, and each is whole (only the last may end with an ellipsis).
    expect(rows.slice(0, shown.length)).toEqual(shown);
    const positions = shown.map((row) => lines.indexOf(row));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    // The indent is a move to the right, so no extracted line starts with a blank.
    expect(lines.some((l) => l !== l.trimStart())).toBe(false);
    // A day without an excerpt has none of it.
    expect(linesOf(made, "day:2026-12-09")).not.toContain("- idea one");
  });

  it("extracts the +N more row of a day that has more tasks than rows", () => {
    const lines = linesOf(made, "day:2026-12-09");
    // 14 plain tasks and 9 rows: 8 shown and the row "+6 more".
    expect(lines).toContain(text.moreItems(6));
    expect(lines).toContain("Errand 8");
    expect(lines).not.toContain("Errand 9");
  });

  it("extracts the title and the parent link of an extra page", () => {
    const extra = made.model.pages.find((p) => p.kind === "extra");
    expect(extra).toBeDefined();
    const lines = linesOf(made, extra?.key as string);
    expect(lines).toContain(text.extraTitle());
    expect(lines).toContain(text.weekLabel(extra?.date as string, 1));
  });

  it("gives every link of every page the label that the builder chose as its alternative text", () => {
    for (const page of made.model.pages) {
      const labels = made.pdf.pages[page.index]?.links.map((l) => l.label) ?? [];
      // Every link of the page's own list is on the page (the month page links each day, the week and the index).
      for (const link of page.links) expect(labels, `${page.key} -> ${link.to}`).toContain(link.label);
    }
  });
});

describe("week labels when the range spans two years", () => {
  let made: Made;
  beforeAll(async () => {
    made = await make("eink-10in-3x4", "landscape", { range: { start: "2026-12-28", end: "2027-01-17" }, extraPages: { kind: "lined", after: "week", count: 1 } }, [
      item("2027-01-04", "Back to work"),
    ]);
  });

  it("names the year in the outline and in the alternative text of links, but not on the page", () => {
    const titles = made.pdf.outline.flatMap((o) => [o.title, ...o.children.map((c) => c.title)]);
    expect(titles).toEqual([text.contents(), "December 2026", "Week 53, 2026", "January 2027", "Week 1, 2027", "Week 2, 2027"]);
    const index = made.pdf.pages[0];
    expect(index?.links.map((l) => l.label)).toEqual(expect.arrayContaining(["Week 53, 2026", "Week 1, 2027", "Week 2, 2027"]));

    const visible = made.pdf.pages.flatMap((p) => p.lines);
    expect(visible).toEqual(expect.arrayContaining(["Week 53", "Week 1", "Week 2"]));
    expect(visible.filter((l) => /Week \d+, \d{4}/.test(l))).toEqual([]);
    // No two outline entries are the same.
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("gives every link of every page the label that the builder chose as its alternative text, years included", () => {
    for (const page of made.model.pages) {
      const labels = made.pdf.pages[page.index]?.links.map((l) => l.label) ?? [];
      for (const link of page.links) expect(labels, `${page.key} -> ${link.to}`).toContain(link.label);
    }
    // The month grid's week numbers are links with the year in their alternative text.
    const monthLabels = made.pdf.pages[made.model.byKey.get("month:2027-01")?.index ?? -1]?.links.map((l) => l.label) ?? [];
    expect(monthLabels).toEqual(expect.arrayContaining(["Week 1, 2027", "Week 2, 2027"]));
  });

  it("keeps the labels short when the range stays inside one week-year", async () => {
    const single = await make("a5", "portrait", { range: { start: "2027-01-04", end: "2027-01-17" } }, []);
    const titles = single.pdf.outline.flatMap((o) => [o.title, ...o.children.map((c) => c.title)]);
    expect(titles).toEqual([text.contents(), "January 2027", "Week 1", "Week 2"]);
  });
});
