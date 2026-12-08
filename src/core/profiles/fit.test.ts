// What fits where: every built-in template on the four profiles, portrait and landscape,
// with the bundled font measured for real. Nothing is drawn outside its box, no fixed label is cut, the 21 navigation
// slots hold their two-line day tabs on the shorter landscape strip, and the contents page of the worst-case ranges
// fits on every profile and orientation.
import { describe, expect, it } from "vitest";
import { contentsNeededHeight } from "../layout/blocks/contents";
import { MAX_TABS, tabsFor } from "../layout/blocks/navTabs";
import { renderPage } from "../layout/engine";
import { renderPlanner } from "../layout/planner";
import type { TemplateSet } from "../layout/spec";
import { extent, outside, realFontRecorder, RecordingWriter, settings as layoutSettings, type Op } from "../layout/test/support";
import { BLOCK_GAP, CAP_HEIGHT_EM, CELL_TEXT, CHIP_TEXT, DESCENT_EM, EVENT_TEXT, HEADER_HEIGHT, HOUR_GUTTER, HOUR_TEXT, ITEM_TEXT, ROW_TEXT, TAB_TEXT, TAB_TEXT_ACTIVE } from "../layout/theme";
import type { Box } from "../layout/types";
import { create as openFont } from "fontkit";
import { testFonts } from "../../pdf/test/support";
import { strings } from "../i18n";
import { fixedLabels } from "../i18n/test-support";
import { toLayoutSettings, toPageInput } from "../model/adapter";
import { buildPlanner } from "../model/builder";
import { addDays, monthStamp, weekStartOf, type WeekStart } from "../model/dates";
import { item, request } from "../model/test/support";
import type { PlannerItem, PlannerModel, PlannerRequest } from "../model/types";
import { loadTemplate, loadTemplateSet } from "../templates";
import { contentBox, getProfile, mirrorProfile, navigationBox, ORIENTATIONS, orientProfile, PROFILE_IDS, toolbarBox } from ".";

const text = strings("en");
const isIn = (op: Op, box: Box): boolean => outside([op], box).length === 0;
/** The ink of a text: from the top of its capitals to the deepest descender of the font, which is less than its font size. */
const inkBox = (op: Extract<Op, { kind: "text" }>): Box => ({ x: op.x, y: op.y, width: op.width, height: (CAP_HEIGHT_EM + DESCENT_EM) * op.size });
const sorted = (list: readonly string[]): string[] => [...list].sort();

/** Every profile in both orientations. */
const combos = PROFILE_IDS.flatMap((id) => ORIENTATIONS.map((orientation) => ({ id, orientation, profile: orientProfile(getProfile(id), orientation) })));

/** A day with enough long items to fill any cell, row or checklist. */
const busy = (date: string): PlannerItem[] => [
  ...Array.from({ length: 12 }, (_, i) => item(date, `Task ${i} ${"with a very long description ".repeat(4)}`, { priority: i % 4 === 0 ? 2 : 0 })),
  item(date, "Standup", { kind: "event", time: "09:00", end: "09:15" }),
  item(date, "Birthday of someone with a very long name indeed", { kind: "date" }),
  // Items for the All day strip and the hour rows: an event without a time, two outside the hours of the schedule, and tasks with a time.
  item(date, "A reminder with a very long text that has no time at all", { kind: "event" }),
  item(date, "Breakfast far too early in the morning", { kind: "event", time: "05:30", end: "06:15" }),
  item(date, "Dinner far too late in the evening", { kind: "event", time: "22:15" }),
  item(date, "Timed task with a very long description indeed", { time: "10:00", end: "10:45" }),
  item(date, "A done timed task with a very long description too", { time: "10:30", done: true }),
];

/**
 * An excerpt of about the most that a note gives (1000 characters): words wider than the column, five list levels, Japanese text with
 * no blanks, emoji and runs of dashes and bars.
 */
const EXCERPT = [
  `A paragraph with a word that is far too long for any column ${"w".repeat(90)} and ordinary words after it that go on for a while.`,
  "",
  "- first level",
  "  - second level with a long text that has to be wrapped onto more than one row of the page",
  `    - third level ${"x".repeat(70)}`,
  "      - fourth level",
  "        - fifth level 日本語のテキストは空白なしで続きます日本語のテキストは空白なしで続きます日本語のテキストは空白なしで続きます",
  "",
  `${"😀".repeat(30)} ${"-|".repeat(40)}`,
  "A last paragraph that is long enough to be cut: ".repeat(6),
].join("\n");
const excerptsOf = (dates: readonly string[]): ReadonlyMap<string, string> => new Map(dates.map((date) => [date, EXCERPT]));

// ---------------------------------------------------------------------------------------------------------------------
// Whole planners, every page, measured with the real font.

describe.each(combos.flatMap((c) => [false, true].map((leftHanded) => ({ ...c, leftHanded }))))(
  "every page on $id, $orientation, leftHanded $leftHanded, with the real font",
  ({ id, orientation, leftHanded }) => {
    const kinds = ["lined", "dotted", "grid"] as const;
    const days = Array.from({ length: 46 }, (_, i) => addDays("2027-01-01", i));
    // Starts in the week that is 2026-W53 and goes on into 2027: the week labels name their year.
    const requestFor = (weekStart: WeekStart): PlannerRequest =>
      request({
        range: { start: "2027-01-01", end: "2027-02-15" },
        profile: id,
        orientation,
        leftHanded,
        weekStart,
        extraPages: { kind: kinds[(leftHanded ? 1 : 0) + weekStart] ?? "lined", after: "day", count: 1 },
      });

    const variants: [string, TemplateSet][] = [
      ["standard", loadTemplateSet("standard")],
      ["week columns", loadTemplateSet("standard", { week: "week.columns" })],
    ];

    describe.each(variants)("%s templates", (_name, set) => {
      const weekStart: WeekStart = set.week.id === "week.columns" ? 0 : 1;
      const req = requestFor(weekStart);
      const model: PlannerModel = buildPlanner(req, days.flatMap(busy), excerptsOf(days));
      const base = getProfile(id);
      const writer = realFontRecorder();
      renderPlanner(writer, model, base, undefined, set);
      const drawn = orientProfile(leftHanded ? mirrorProfile(base) : base, orientation);
      const page = { x: 0, y: 0, width: drawn.width, height: drawn.height };
      const content = contentBox(drawn);
      const nav = navigationBox(drawn);
      const toolbar = toolbarBox(drawn);

      it("makes pages of the oriented size, one per page of the model", () => {
        expect(writer.pages).toHaveLength(model.pages.length);
        expect(new Set(writer.pages.map((p) => `${p.size.width}x${p.size.height}`))).toEqual(new Set([`${drawn.width}x${drawn.height}`]));
        expect(drawn.orientation).toBe(orientation);
      });

      it("draws nothing outside the page, in the margins or in the toolbar reservation, and the tabs only in the strip", () => {
        for (const p of model.pages) {
          const ops = writer.opsOf(p.key);
          expect(outside(ops, page), p.key).toEqual([]);
          const stray = ops.filter((op) => !isIn(op, content) && !isIn(op, nav));
          expect(stray, p.key).toEqual([]);
          if (toolbar) {
            for (const op of ops) {
              const e = extent(op);
              const overlaps = e.x < toolbar.x + toolbar.width - 1e-6 && e.x + e.width > toolbar.x + 1e-6;
              expect(overlaps, `${p.key} ${JSON.stringify(op)}`).toBe(false);
            }
          }
          const tabs = ops.filter((op) => op.kind === "linkToPage" && !isIn(op, content));
          expect(tabs.every((op) => isIn(op, nav)), p.key).toBe(true);
          expect(tabs.length, p.key).toBeGreaterThan(0);
          expect(tabs.length, p.key).toBeLessThanOrEqual(MAX_TABS);
        }
      });

      it("draws every fixed label of every page kind whole: titles, links, headings, hours, names and tabs", () => {
        for (const p of model.pages) {
          const drawnTexts = writer.opsOf(p.key).flatMap((op) => (op.kind === "text" ? [op.text] : []));
          for (const label of fixedLabels(model, p, set)) {
            expect(drawnTexts, `${p.key}: "${label}" was cut or missing`).toContain(label);
          }
        }
      });

      it("keeps the day pages complete: all rows and hours of the schedule, the three lists and the daily note link", () => {
        const day = writer.opsOf("day:2027-01-05");
        const hours = day.filter((op) => op.kind === "text" && /^\d\d:00$/.test(op.text));
        expect(hours).toHaveLength(model.request.schedule.endHour - model.request.schedule.startHour);
        // 3 priority rows, 9 task rows and the schedule's rows hold the busy day's items.
        expect(day.filter((op) => op.kind === "rect" && op.width === 7 && op.height === 7)).toHaveLength(12);
        // The two timed tasks are in the schedule, not in the lists, each with a 5 pt checkbox (one filled: the done task).
        const boxes = day.filter((op) => op.kind === "rect" && op.width === 5 && op.height === 5);
        expect(boxes).toHaveLength(2);
        expect(boxes.map((op) => op.kind === "rect" && op.filled).sort()).toEqual([false, true]);
        expect(day.filter((op) => op.kind === "linkToUri")).toHaveLength(1);
        // The notes area keeps room for its title and some dots.
        expect(day.filter((op) => op.kind === "dot").length).toBeGreaterThan(20);
      });

      it("draws the excerpt on every day page, inside the content box, in at most 8 rows, never over a dot and never over the lists", () => {
        expect(EXCERPT.length).toBeLessThanOrEqual(1000);
        expect(EXCERPT.length).toBeGreaterThan(850);
        for (const p of model.pages.filter((candidate) => candidate.kind === "day")) {
          const ops = writer.opsOf(p.key);
          const texts = ops.filter((op): op is Extract<Op, { kind: "text" }> => op.kind === "text");
          const title = texts.find((op) => op.text === text.t("notes")) as Extract<Op, { kind: "text" }>;
          const first = texts.find((op) => op.text.startsWith("A paragraph with a word"));
          expect(first, `${p.key}: the first row of the excerpt`).toBeDefined();
          expect(first?.y, p.key).toBeGreaterThan(title.y);
          const dots = ops.filter((op): op is Extract<Op, { kind: "dot" }> => op.kind === "dot");
          const firstDot = Math.min(...dots.map((dot) => dot.y));
          // The rows of the excerpt: the texts that start at the left edge of the Notes title or an indent of it, under the title and above the dots.
          const rows = texts.filter((op) => op.y > title.y && op.y < firstDot && op.x >= title.x - 1e-6 && op.x < title.x + 4 * 8 + 1e-6 && isIn(op, content));
          expect(rows.length, p.key).toBeGreaterThanOrEqual(1);
          expect(rows.length, p.key).toBeLessThanOrEqual(8);
          // Rows are in order, a line height apart or more, and every dot is below the ink of the last one.
          rows.forEach((row, n) => {
            if (n > 0) expect(row.y - (rows[n - 1] as Extract<Op, { kind: "text" }>).y, p.key).toBeGreaterThanOrEqual(10 - 1e-6);
          });
          const bottom = Math.max(...rows.map((row) => inkBox(row).y + inkBox(row).height));
          for (const dot of dots) expect(dot.y, `${p.key}: a dot over the excerpt`).toBeGreaterThan(bottom - 1e-6);
        }
      });

      it("draws the All day label whole in the hour gutter, at the left of the schedule, on every day page", () => {
        for (const p of model.pages.filter((candidate) => candidate.kind === "day")) {
          const labels = writer.opsOf(p.key).filter((op): op is Extract<Op, { kind: "text" }> => op.kind === "text" && op.text === text.t("allDay"));
          expect(labels, p.key).toHaveLength(1);
          const label = labels[0] as Extract<Op, { kind: "text" }>;
          expect(label.x, p.key).toBe(content.x);
          expect(label.x + label.width, p.key).toBeLessThanOrEqual(content.x + HOUR_GUTTER - 4 + 1e-6);
        }
      });

      it("never draws text smaller than the readable sizes: 7 pt, 6 pt on tabs, and 6.5 pt only in month cells", () => {
        for (const p of model.pages) {
          for (const op of writer.opsOf(p.key)) {
            if (op.kind !== "text") continue;
            const where = `${p.key} "${op.text}" ${op.size} pt`;
            if (!isIn(op, content)) expect(op.size, where).toBeGreaterThanOrEqual(6);
            else if (p.kind === "month" && op.size === CELL_TEXT.size) continue;
            else expect(op.size, where).toBeGreaterThanOrEqual(7);
          }
        }
        const tabSizes = new Set(writer.ops.flatMap((op) => (op.kind === "text" && !isIn(op, content) ? [op.size] : [])));
        expect([...tabSizes]).toEqual([TAB_TEXT.size]);
      });
    });
  },
);

describe("the font metrics that the layout relies on", () => {
  it("are those of the bundled fonts: the cap height, and the descent as the larger of Regular and Bold", () => {
    const fonts = testFonts();
    const metrics = Object.values(fonts).map((bytes) => {
      const font = openFont(bytes);
      return { cap: font.capHeight / font.unitsPerEm, descent: -font.bbox.minY / font.unitsPerEm };
    });
    expect(metrics).toHaveLength(2);
    for (const m of metrics) expect(m.cap).toBeCloseTo(CAP_HEIGHT_EM, 6);
    // Not just "at least": the constant is exactly the deepest glyph of either weight.
    expect(DESCENT_EM).toBeCloseTo(Math.max(...metrics.map((m) => m.descent)), 6);
  });
});

describe("the text styles", () => {
  it("keep tabs at 6 pt or more and body text at 7 pt or more", () => {
    expect(TAB_TEXT.size).toBeGreaterThanOrEqual(6);
    expect(TAB_TEXT_ACTIVE.size).toBeGreaterThanOrEqual(6);
    for (const style of [ROW_TEXT, ITEM_TEXT, EVENT_TEXT, HOUR_TEXT, CHIP_TEXT]) expect(style.size).toBeGreaterThanOrEqual(7);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The navigation strip: 21 slots over the strip's height, two-line day tabs, real font.

describe.each(combos)("the navigation tabs on $id, $orientation", ({ id, orientation, profile }) => {
  // A day page in the middle of a 13-month planner has the most tabs there are: contents, 12 months, the week, 7 days.
  const model = buildPlanner(request({ range: { start: "2026-03-05", end: "2027-03-05" }, profile: id, orientation }));
  const key = "day:2026-09-16";
  const input = toPageInput(model, model.byKey.get(key) as never);
  const writer = realFontRecorder();
  renderPlanner(writer, model, getProfile(id));
  const nav = navigationBox(profile);
  const ops = writer.opsOf(key).filter((op) => !isIn(op, contentBox(profile)));
  const tabs = tabsFor(input, text);

  it("has all 21 tabs, one in each slot", () => {
    expect(tabs).toHaveLength(MAX_TABS);
    expect(new Set(tabs.map((t) => t.slot)).size).toBe(MAX_TABS);
    expect(ops.filter((op) => op.kind === "linkToPage")).toHaveLength(MAX_TABS);
  });

  it("fits the two lines of a day tab (name over number) inside its slot, whole", () => {
    const rects = ops.filter((op): op is Extract<Op, { kind: "linkToPage" }> => op.kind === "linkToPage");
    for (const tab of tabs) {
      const rect = rects.find((r) => r.target === tab.to);
      expect(rect, tab.to).toBeDefined();
      if (!rect) continue;
      // The text of the tab is the text whose ink is inside the rectangle, even for a letter that reaches below the baseline.
      const inside = ops.filter((op): op is Extract<Op, { kind: "text" }> => op.kind === "text" && outside([{ kind: "rect", ...inkBox(op), filled: false }], rect).length === 0);
      expect(inside.map((t) => t.text), `${tab.to} text in its own slot`).toEqual([...tab.lines]);
    }
    const days = tabs.filter((t) => t.to.startsWith("day:"));
    expect(days).toHaveLength(7);
    expect(days.every((t) => t.lines.length === 2)).toBe(true);
  });

  it("has slots tall enough for two lines at the tab size, with a margin, and wide enough for the longest label", () => {
    const slot = nav.height / MAX_TABS;
    const pitch = TAB_TEXT.size * 1.3;
    // Two lines: the first cap top to the second line's descender.
    expect(slot - 1).toBeGreaterThan(pitch + TAB_TEXT.size);
    const room = nav.width - 3 - 2;
    const labels = [...tabs.flatMap((t) => t.lines), text.indexTab(), ...Array.from({ length: 12 }, (_, m) => text.monthName(m + 1, "short")), "W53", "Wed", "Mon", "Tue", "Thu", "Sun", "Sat", "30"];
    for (const label of labels) expect(writer.width(label, TAB_TEXT_ACTIVE), label).toBeLessThanOrEqual(room);
    expect(writer.fit("Index", room, TAB_TEXT)).toBe("Index");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The contents page: the worst case on every profile and orientation.

/** Weeks of each month in order, for a range, worked out from dates alone (a week belongs to the month of its first day in range). */
function contentsShape(start: string, weekStart: WeekStart): number[] {
  const end = addDays(start, 365);
  const stamps: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    const stamp = monthStamp(day);
    if (stamps[stamps.length - 1] !== stamp) stamps.push(stamp);
  }
  const counts = new Map(stamps.map((s) => [s, 0]));
  for (let first = weekStartOf(start, weekStart); first <= end; first = addDays(first, 7)) {
    const stamp = monthStamp(first < start ? start : first);
    counts.set(stamp, (counts.get(stamp) ?? 0) + 1);
  }
  return stamps.map((s) => counts.get(s) ?? 0);
}

describe("the contents page worst case", () => {
  // The layout of the list depends only on how many weeks each month has, so every start is reduced to that shape, and
  // one planner of each shape is drawn on every profile. Shapes are checked against real planners on a sample of starts.
  const shapes = new Map<string, { start: string; weekStart: WeekStart }>();
  for (const weekStart of [1, 0] as const) {
    for (const year of ["2026-01-01", "2027-01-01"]) {
      for (let day = 0; day < 365; day++) {
        const start = addDays(year, day);
        const key = JSON.stringify(contentsShape(start, weekStart));
        if (!shapes.has(key)) shapes.set(key, { start, weekStart });
      }
    }
  }

  it("reaches 13 months and 54 weeks", () => {
    const all = [...shapes.keys()].map((key) => JSON.parse(key) as number[]);
    expect(Math.max(...all.map((s) => s.length))).toBe(13);
    expect(Math.max(...all.map((s) => s.reduce((a, b) => a + b, 0)))).toBe(54);
  });

  it("matches what the builder makes, on a sample of starts of both week starts", () => {
    for (const weekStart of [1, 0] as const) {
      for (let day = 0; day < 730; day += 37) {
        const start = addDays("2026-01-01", day);
        const model = buildPlanner(request({ range: { start, end: addDays(start, 365) }, weekStart }));
        const links = model.byKey.get("index")?.links ?? [];
        const months = links.filter((l) => l.to.startsWith("month:"));
        const shape = months.map((m) => links.filter((l) => l.to.startsWith("week:") && model.byKey.get(l.to)?.links.find((x) => x.to.startsWith("month:"))?.to === m.to).length);
        expect(shape, `${start} weekStart ${weekStart}`).toEqual(contentsShape(start, weekStart));
      }
    }
  });

  it("fits every profile in both orientations, with room to spare, and draws every month and week as a link", () => {
    const slack = new Map<string, number>();
    for (const { start, weekStart } of shapes.values()) {
      const model = buildPlanner(request({ range: { start, end: addDays(start, 365) }, weekStart }));
      const index = toPageInput(model, model.byKey.get("index") as never);
      const links = (model.byKey.get("index")?.links ?? []).map((l) => l.to);
      for (const { id, orientation, profile } of combos) {
        const writer = new RecordingWriter();
        renderPage(writer, loadTemplate("index.standard"), profile, index, toLayoutSettings(model.request));
        const ops = writer.opsOf("index");
        const content = contentBox(profile);
        expect(sorted(ops.filter((op) => op.kind === "linkToPage" && isIn(op, content)).map((op) => (op.kind === "linkToPage" ? op.target : ""))), `${start} ${id} ${orientation}`).toEqual(sorted(links));
        expect(ops.filter((op) => !isIn(op, content) && !isIn(op, navigationBox(profile)))).toEqual([]);

        const needed = contentsNeededHeight({ type: "contents", columns: 2 }, index.plan, content.width);
        const available = content.height - HEADER_HEIGHT - BLOCK_GAP;
        const key = `${id} ${orientation}`;
        slack.set(key, Math.min(slack.get(key) ?? Infinity, available - needed));
      }
    }
    for (const [key, value] of slack) expect(value, `${key} has ${value.toFixed(1)} pt to spare`).toBeGreaterThan(40);
  }, 60_000);

  it("draws the week chips whole on the narrowest chips of every profile, measured with the real font", () => {
    // A chip is at least 40 pt wide and its text gets 4 pt less. The longest visible week text, in the real font.
    const writer = realFontRecorder();
    for (const label of ["Week 53", "Week 52", "Week 49"]) expect(writer.width(label, CHIP_TEXT), label).toBeLessThanOrEqual(36);
    for (const { id, orientation, profile } of combos) {
      const model = buildPlanner(request({ range: { start: "2027-01-01", end: "2027-12-31" }, profile: id, orientation }));
      const w = realFontRecorder();
      renderPage(w, loadTemplate("index.standard"), profile, toPageInput(model, model.byKey.get("index") as never), toLayoutSettings(model.request));
      const drawnTexts = w.opsOf("index").flatMap((op) => (op.kind === "text" ? [op.text] : []));
      for (const label of fixedLabels(model, model.byKey.get("index") as never, loadTemplateSet("standard"))) expect(drawnTexts, `${id} ${orientation}`).toContain(label);
    }
  });
});

describe("the standard set draws a complete landscape planner", () => {
  it("has every kind of page, in landscape, on every profile", () => {
    const req = request({
      range: { start: "2026-12-07", end: "2026-12-13" },
      orientation: "landscape",
      extraPages: { kind: "grid", after: "week", count: 1 },
      mode: "prefilled",
    });
    const model = buildPlanner(req, [item("2026-12-07", "Pay the invoice", { priority: 3 }), item("2026-12-08", "Dentist", { kind: "event", time: "15:30" })]);
    for (const id of PROFILE_IDS) {
      const writer = new RecordingWriter();
      renderPlanner(writer, model, getProfile(id), layoutSettings({ dailyNoteLink: req.dailyNoteLink }));
      expect([...new Set(model.pages.map((p) => p.kind))].sort()).toEqual(["day", "extra", "index", "month", "week"]);
      expect(writer.pages).toHaveLength(model.pages.length);
      for (const p of writer.pages) expect(p.size.width).toBeGreaterThan(p.size.height);
    }
  });
});
