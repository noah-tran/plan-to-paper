// The fixture vaults through the reader, the placement and the drawing of the planner.
//   test/vaults/formats/   every dated task of every syntax: a prefilled planner for December 2026 (and February 2028) must show each item
//                          of the days a page shows, or count it in a "+N more" row, on every kind of page, and nothing is lost on the way.
//   test/vaults/reader/    the cases of the day pages: a time from another date, a time block, a date in the All day strip, a priority.
// The planner is drawn into a recorder whose font never cuts a text, so what is drawn is the text of an item or "+N more", exactly.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderPlanner } from "../src/core/layout/planner";
import { RecordingWriter, type Measure, type Op } from "../src/core/layout/test/support";
import { strings } from "../src/core/i18n";
import { buildPlanner } from "../src/core/model/builder";
import { slotOf } from "../src/core/model/place";
import { request } from "../src/core/model/test/support";
import type { PlannerItem, PlannerModel, PlannerPage, PlannerRequest } from "../src/core/model/types";
import { contentBox, getProfile, type Orientation } from "../src/core/profiles";
import { DEFAULT_SETTINGS } from "../src/settings";
import { plannerContentOf } from "../src/vault/placement";
import { readVault, type ReadItem, type ReaderSettings, type ReadResult } from "../src/vault/reader";
import { fakeReaderVault } from "../src/vault/test/reader-support";
import { readFixtureNotes, readFixtureVault } from "./support/reader-fixture";

const FORMATS_DIR = new URL("./vaults/formats/", import.meta.url);
const READER_DIR = new URL("./vaults/reader/", import.meta.url);
const text = strings("en");

// ---------------------------------------------------------------------------------------------------------------------
// The formats vault.

interface ExpectedTask {
  status: string;
  text: string;
  dates: { scheduled?: string; due?: string; start?: string };
  time?: string;
  end?: string;
  timeFrom?: string;
  priority?: 0 | 1 | 2 | 3;
}
interface Sidecar {
  lines: Record<string, ExpectedTask>;
}

const FORMAT_NAMES = readdirSync(FORMATS_DIR)
  .filter((file) => file.endsWith(".md"))
  .map((file) => file.slice(0, -3))
  .sort();

/** The items that the sidecars of the formats vault expect, from the time rules (the date that places a task: scheduled, due, start). */
function expectedFormatItems(): ReadItem[] {
  const items: ReadItem[] = [];
  for (const name of FORMAT_NAMES) {
    const sidecar = JSON.parse(readFileSync(new URL(`${name}.expected.json`, FORMATS_DIR), "utf8")) as Sidecar;
    for (const [number, task] of Object.entries(sidecar.lines)) {
      const date = task.dates.scheduled ?? task.dates.due ?? task.dates.start;
      const placedBy = task.dates.scheduled ? "scheduled" : task.dates.due ? "due" : "start";
      if (date === undefined || task.status === "cancelled" || task.text === "") continue;
      items.push({
        date,
        kind: "task",
        text: task.text,
        ...(task.time === undefined ? {} : { time: task.time }),
        ...(task.end === undefined ? {} : { end: task.end }),
        done: task.status === "done",
        ...(task.priority === undefined ? {} : { priority: task.priority }),
        source: { path: `${name}.md`, line: Number(number) },
        placedBy,
        ...(task.timeFrom === undefined ? {} : { timeFrom: task.timeFrom as ReadItem["timeFrom"] }),
      });
    }
  }
  return items;
}

const FORMAT_SETTINGS: ReaderSettings = {
  dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" },
  prefill: { ...DEFAULT_SETTINGS.prefill, taskFormats: { tasksEmoji: true, inlineFields: true, dayPlanner: true }, dateProperties: [], excerptHeading: "" },
};

const readFormats = (range: { start: string; end: string }): Promise<ReadResult> =>
  readVault(fakeReaderVault(readFixtureNotes(FORMATS_DIR)), range, FORMAT_SETTINGS);

/** A font that never cuts a text: what is drawn is exactly what was asked for. */
const uncut: Measure = { width: (t) => t.length, fit: (t) => t };

const makeRequest = (profile: string, orientation: Orientation, range: { start: string; end: string }, overrides: Partial<PlannerRequest> = {}): PlannerRequest =>
  request({ range, profile, orientation, mode: "prefilled", ...overrides });

function draw(model: PlannerModel): RecordingWriter {
  const writer = new RecordingWriter(uncut);
  renderPlanner(writer, model, getProfile(model.request.profile));
  return writer;
}

const textsOn = (writer: RecordingWriter, key: string): string[] => writer.opsOf(key).flatMap((op) => (op.kind === "text" ? [op.text] : []));
const MORE = /^\+(\d+) more$/;

/** The days a page shows: the day pages it links to (a day page links to none, and shows its own day). */
function daysShown(model: PlannerModel, page: PlannerPage): string[] {
  if (page.kind === "day") return [page.date as string];
  if (page.kind !== "week" && page.kind !== "month") return [];
  return page.links.filter((link) => link.to.startsWith("day:")).map((link) => link.to.slice("day:".length));
}

/** The text a page draws for an item: the day page writes a time range for a timed item, the week and month pages only its time. */
const rowTextOf = (kind: PlannerPage["kind"], item: PlannerItem): string => (kind === "day" ? text.eventText(item) : text.itemText(item));

/** The time that an item of the sidecar shows by the time rule: a time block, or the time of the date that placed the task. */
const showsTime = (item: ReadItem): boolean => item.timeFrom === undefined || item.timeFrom === "block" || item.timeFrom === item.placedBy;

describe("the formats vault in a prefilled planner", () => {
  const RANGE = { start: "2026-12-01", end: "2026-12-31" };
  const COMBOS = (["a5", "eink-10in-3x4"] as const).flatMap((profile) => (["portrait", "landscape"] as const).map((orientation) => ({ profile, orientation })));

  it("reads the items that the sidecars expect: 76 in December 2026", async () => {
    const result = await readFormats(RANGE);
    const expected = expectedFormatItems().filter((item) => item.date >= RANGE.start && item.date <= RANGE.end);
    expect(expected).toHaveLength(76);
    expect(expected.filter((item) => item.date === "2026-12-05")).toHaveLength(55);
    const key = (item: { source: { path: string; line?: number } }): string => `${item.source.path}:${item.source.line ?? ""}`;
    expect(result.items.map(key).sort()).toEqual(expected.map(key).sort());
    expect(result.skipped).toEqual([]);
  });

  describe.each(COMBOS)("on $profile, $orientation", ({ profile, orientation }) => {
    it("shows every item of the days of a page, or counts it in a +N more row, on every page", async () => {
      const result = await readFormats(RANGE);
      const content = plannerContentOf(result);
      const model = buildPlanner(makeRequest(profile, orientation, RANGE), content.items);
      expect(model.droppedItems).toBe(0);
      const writer = draw(model);
      const blank = draw(buildPlanner(makeRequest(profile, orientation, RANGE, { mode: "blank" })));

      const withItems = new Map<string, number>();
      let drawnTotal = 0;
      let hiddenTotal = 0;
      for (const page of model.pages) {
        const days = daysShown(model, page);
        const expected = new Map<string, number>();
        let total = 0;
        for (const date of days) {
          for (const item of model.byKey.get(`day:${date}`)?.items ?? []) {
            const row = rowTextOf(page.kind, item);
            expected.set(row, (expected.get(row) ?? 0) + 1);
            total += 1;
          }
        }
        // An item text that a blank page draws too (a label or a number) would make the count below ambiguous.
        const labels = new Set(textsOn(blank, page.key));
        for (const row of expected.keys()) expect(labels.has(row), `${page.key}: "${row}" is also a label`).toBe(false);

        let drawn = 0;
        let hidden = 0;
        const left = new Map(expected);
        for (const drawnText of textsOn(writer, page.key)) {
          const more = MORE.exec(drawnText);
          if (more) {
            hidden += Number(more[1]);
            continue;
          }
          const remaining = left.get(drawnText);
          if (remaining === undefined) continue;
          // No item row is drawn more often than the items give it.
          expect(remaining, `${page.key}: "${drawnText}" is drawn more often than it is an item`).toBeGreaterThan(0);
          left.set(drawnText, remaining - 1);
          drawn += 1;
        }
        expect(drawn + hidden, `${page.key}: ${drawn} drawn and ${hidden} hidden for ${total} items`).toBe(total);
        drawnTotal += drawn;
        hiddenTotal += hidden;
        if (total > 0) withItems.set(page.kind, (withItems.get(page.kind) ?? 0) + 1);
      }
      // The check above is not empty: day, week and month pages all had items to find (the formats dates fall on a handful of days of the month).
      expect(withItems.get("day") ?? 0).toBeGreaterThanOrEqual(5);
      expect(withItems.get("week") ?? 0).toBeGreaterThanOrEqual(2);
      expect(withItems.get("month")).toBe(1);
      expect(drawnTotal).toBeGreaterThan(60);
      expect(hiddenTotal).toBeGreaterThan(30);
    });

    it("shows +N more for 2026-12-05 on its day page, its week page and its month page", async () => {
      const result = await readFormats(RANGE);
      const content = plannerContentOf(result);
      const model = buildPlanner(makeRequest(profile, orientation, RANGE), content.items);
      const writer = draw(model);
      const moreOn = (key: string): number[] => textsOn(writer, key).flatMap((t) => (MORE.exec(t) ? [Number(MORE.exec(t)?.[1])] : []));
      const week = model.pages.find((page) => page.kind === "week" && page.links.some((link) => link.to === "day:2026-12-05"));
      expect(week).toBeDefined();
      expect(moreOn("day:2026-12-05").length).toBeGreaterThan(0);
      // The 55 items of that day are the only ones that do not fit a row or a cell: 21 others are spread over 30 days.
      expect(Math.max(0, ...moreOn((week as PlannerPage).key))).toBeGreaterThanOrEqual(35);
      expect(Math.max(0, ...moreOn("month:2026-12"))).toBeGreaterThanOrEqual(35);
    });

    it("draws the time of an item only where the time rule keeps it", async () => {
      const result = await readFormats(RANGE);
      const expected = expectedFormatItems().filter((item) => item.date >= RANGE.start && item.date <= RANGE.end);
      const content = plannerContentOf(result);
      const items = expected.map((item) => content.items.find((planned) => planned.source.path === item.source.path && planned.source.line === item.source.line));
      expected.forEach((item, i) => {
        const planned = items[i] as PlannerItem;
        expect(planned.time, `${item.source.path}:${item.source.line}`).toBe(showsTime(item) ? item.time : undefined);
        expect(planned.end, `${item.source.path}:${item.source.line}`).toBe(showsTime(item) ? item.end : undefined);
        // A task without a time of day is in a checklist, one with a time in the schedule.
        expect(slotOf(planned) === "timed", `${item.source.path}:${item.source.line}`).toBe(planned.time !== undefined);
      });
      expect(expected.some((item) => item.time !== undefined && !showsTime(item))).toBe(true);
    });
  });

  it("places the leap day item of February 2028 on its day page", async () => {
    const range = { start: "2028-02-01", end: "2028-02-29" };
    const result = await readFormats(range);
    const leap = expectedFormatItems().filter((item) => item.date === "2028-02-29");
    expect(leap).toHaveLength(1);
    expect(result.items.map((item) => item.date)).toEqual(["2028-02-29"]);
    const content = plannerContentOf(result);
    const model = buildPlanner(makeRequest("a5", "portrait", range), content.items);
    expect(model.byKey.get("day:2028-02-29")?.items?.map((item) => item.text)).toEqual([leap[0]?.text]);
    const writer = draw(model);
    expect(textsOn(writer, "day:2028-02-29").some((t) => t.includes(leap[0]?.text as string))).toBe(true);
    expect(textsOn(writer, "day:2028-02-28").some((t) => t.includes(leap[0]?.text as string))).toBe(false);
  });

  it("draws no item text on a blank planner over the same range", async () => {
    const result = await readFormats(RANGE);
    const model = buildPlanner(makeRequest("a5", "portrait", RANGE, { mode: "blank" }));
    const writer = draw(model);
    const drawn = new Set(writer.texts());
    for (const item of result.items) {
      for (const row of [text.itemText(item), text.eventText(item), item.text]) expect(drawn.has(row), row).toBe(false);
    }
    expect(writer.texts().some((t) => MORE.test(t))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The reader vault.

describe("the reader vault on the day pages", () => {
  interface Expectation {
    readonly settings: ReaderSettings;
    readonly range: { start: string; end: string };
    readonly unreadable: string[];
  }
  const expectation = JSON.parse(readFileSync(new URL("expected.json", READER_DIR), "utf8")) as Expectation;

  const read = (): Promise<ReadResult> => readVault(readFixtureVault(READER_DIR, { unreadable: expectation.unreadable }), expectation.range, expectation.settings);
  const build = async (overrides: Partial<PlannerRequest> = {}): Promise<{ model: PlannerModel; writer: RecordingWriter; result: ReadResult }> => {
    const result = await read();
    const content = plannerContentOf(result);
    const model = buildPlanner(makeRequest("a5", "portrait", expectation.range, overrides), content.items, content.excerpts);
    return { model, writer: draw(model), result };
  };

  const area = contentBox(getProfile("a5"));
  const half = area.x + area.width / 2;
  /** The y of each rule of the schedule on a day page (the first closes the All day strip), top to bottom. */
  const rulesOf = (writer: RecordingWriter, key: string): number[] =>
    writer
      .opsOf(key)
      .filter((op): op is Extract<Op, { kind: "line" }> => op.kind === "line" && op.y1 === op.y2 && op.x1 > area.x + 20 && op.x2 < half)
      .map((op) => op.y1)
      .sort((a, b) => a - b);
  const textOp = (writer: RecordingWriter, key: string, wanted: string): Extract<Op, { kind: "text" }> => {
    const found = writer.opsOf(key).filter((op): op is Extract<Op, { kind: "text" }> => op.kind === "text" && op.text === wanted);
    expect(found, `${key}: "${wanted}"`).toHaveLength(1);
    return found[0] as Extract<Op, { kind: "text" }>;
  };
  /** The row of the schedule (0 for the first hour, 07:00) that holds a text. */
  const hourRowOf = (rules: number[], op: Extract<Op, { kind: "text" }>): number => rules.findIndex((top, i) => i < rules.length - 1 && op.y > top && op.y + op.size < (rules[i + 1] as number));

  it("puts a task with a time from another date in the Tasks list, without the time", async () => {
    const { writer } = await build();
    const day = "day:2026-12-07";
    expect(textsOn(writer, day)).not.toContain("16:00 Time from another date");
    const task = textOp(writer, day, "Time from another date");
    const tasksTitle = textOp(writer, day, "Tasks");
    const notesTitle = textOp(writer, day, "Notes");
    expect(task.y).toBeGreaterThan(tasksTitle.y);
    expect(task.y).toBeLessThan(notesTitle.y);
  });

  it("keeps the time of a task whose time comes from the date that placed it", async () => {
    const { writer } = await build();
    const day = "day:2026-12-05";
    const rules = rulesOf(writer, day);
    expect(hourRowOf(rules, textOp(writer, day, "08:00 Inbox task with a time"))).toBe(1);
    // 07:00 is the first hour: 09:00 is the third.
    expect(hourRowOf(rules, textOp(writer, day, "09:30 Dentist"))).toBe(2);
  });

  it("puts a time block in its hour with a checkbox", async () => {
    const { writer } = await build();
    const day = "day:2026-12-05";
    const rules = rulesOf(writer, day);
    const standup = textOp(writer, day, "09:30-10:30 Standup with the Launch team");
    expect(hourRowOf(rules, standup)).toBe(2);
    const boxes = writer.opsOf(day).filter((op): op is Extract<Op, { kind: "rect" }> => op.kind === "rect" && op.width === 5 && op.height === 5);
    // Two tasks with a time on the day: the Inbox task at 08:00 and the Standup.
    expect(boxes).toHaveLength(2);
    const box = boxes.find((candidate) => candidate.y > (rules[2] as number) && candidate.y + candidate.height < (rules[3] as number));
    expect(box).toBeDefined();
    expect((box?.x ?? 0) + 5).toBeLessThan(standup.x);
    // The tasks of that day without a time are in the lists, not in the schedule.
    expect(textsOn(writer, day)).toContain("Undated open task in the daily note");
  });

  it("puts a date in the All day strip and a priority task in Priorities", async () => {
    const { writer } = await build();
    const rules = rulesOf(writer, "day:2026-12-07");
    expect(rules).toHaveLength(15);
    for (const [key, wanted] of [["day:2026-12-07", "Alice Example"], ["day:2026-12-11", "Launch"]] as const) {
      const dayRules = rulesOf(writer, key);
      const op = textOp(writer, key, wanted);
      expect(op.y, wanted).toBeLessThan(dayRules[0] as number);
      expect(op.y, wanted).toBeGreaterThan((dayRules[0] as number) - 19);
      expect(textsOn(writer, key)).toContain("All day");
    }
    const day = "day:2026-12-05";
    const task = textOp(writer, day, "In progress task");
    expect(task.y).toBeGreaterThan(textOp(writer, day, "Priorities").y);
    expect(task.y).toBeLessThan(textOp(writer, day, "Tasks").y);
  });

  it("has exactly one link to the daily note on every day page, to the note of that day", async () => {
    const { model, writer } = await build();
    const days = model.pages.filter((page) => page.kind === "day");
    expect(days).toHaveLength(7);
    for (const day of days) {
      const links = writer.opsOf(day.key).filter((op): op is Extract<Op, { kind: "linkToUri" }> => op.kind === "linkToUri");
      expect(links, day.key).toHaveLength(1);
      expect(links[0]?.uri).toBe(`obsidian://open?vault=Test%20Vault&file=Daily%2F${day.date as string}.md`);
    }
  });

  it("has no link to the daily note when the setting is off, and the notes area reaches lower", async () => {
    const off = await build({ dailyNoteLink: { enabled: false, vault: "Test Vault", pathFor: (date) => `Daily/${date}.md` } });
    const on = await build();
    const lowestDot = (writer: RecordingWriter, key: string): number => Math.max(...writer.opsOf(key).flatMap((op) => (op.kind === "dot" ? [op.y] : [])));
    for (const day of off.model.pages.filter((page) => page.kind === "day")) {
      expect(off.writer.opsOf(day.key).some((op) => op.kind === "linkToUri"), day.key).toBe(false);
      expect(lowestDot(off.writer, day.key), day.key).toBeGreaterThan(lowestDot(on.writer, day.key));
    }
  });

  describe("the excerpt under the Notes title", () => {
    /** The first line of the excerpt of each day that has one (test/vaults/reader/expected.json). */
    const FIRST_LINES = {
      "2026-12-05": "Went for a walk and read the plan.",
      "2026-12-06": "First line of the notes.",
      "2026-12-07": "Everything below belongs to the notes.",
      "2026-12-09": "Notes of a note whose properties are broken.",
    } as const;
    const dotsOf = (writer: RecordingWriter, key: string): Extract<Op, { kind: "dot" }>[] => writer.opsOf(key).filter((op): op is Extract<Op, { kind: "dot" }> => op.kind === "dot");
    /** The texts of the Notes area: under the Notes title, in the right column (not in the navigation strip), above the first dot. */
    const excerptRows = (writer: RecordingWriter, key: string): Extract<Op, { kind: "text" }>[] => {
      const title = textOp(writer, key, "Notes");
      const firstDot = Math.min(...dotsOf(writer, key).map((dot) => dot.y));
      return writer.opsOf(key).filter((op): op is Extract<Op, { kind: "text" }> => op.kind === "text" && op.x >= half && op.x < area.x + area.width && op.y > title.y && op.y < firstDot);
    };

    it("shows the first line of the excerpt on the four days that have one, under the title and above the dots", async () => {
      const { model, writer, result } = await build();
      expect([...result.excerpts.keys()].sort()).toEqual(Object.keys(FIRST_LINES));
      for (const [date, first] of Object.entries(FIRST_LINES)) {
        const key = `day:${date}`;
        expect(model.byKey.get(key)?.excerpt, key).toBe(result.excerpts.get(date));
        const rows = excerptRows(writer, key);
        expect(rows[0]?.text, key).toBe(first);
        expect(rows[0]?.y, key).toBeGreaterThan(textOp(writer, key, "Notes").y);
        const dots = dotsOf(writer, key);
        expect(dots.length, key).toBeGreaterThan(0);
        // The text of a row ends 10 pt under the top of the row at the latest (the 8 pt text is centred in a line of 10 pt, descenders included).
        expect(Math.min(...dots.map((dot) => dot.y)), key).toBeGreaterThan(Math.max(...rows.map((row) => row.y + row.size)) - 2);
      }
    });

    it("draws a long excerpt as at most 8 rows with the last one cut with an ellipsis, and a nested list item further right", async () => {
      const { writer } = await build();
      const rows = excerptRows(writer, "day:2026-12-05");
      // The excerpt has 10 rows (a paragraph, a gap, two list items, a gap, a line, a gap, a line, a gap, a line): 8 are shown, three of
      // them gaps, and the eighth is cut.
      expect(rows.map((row) => row.text)).toEqual(["Went for a walk and read the plan.", "- idea one", "- a nested idea", "## Not a heading", "Details…"]);
      const idea = rows.find((row) => row.text === "- idea one");
      const nested = rows.find((row) => row.text === "- a nested idea");
      expect(nested?.x).toBeGreaterThan(idea?.x ?? Number.POSITIVE_INFINITY);
      for (const row of rows) expect(row.text.startsWith(" ")).toBe(false);
      // The gaps are lines of their own: two line heights between blocks, one inside a list.
      expect((rows[1]?.y ?? 0) - (rows[0]?.y ?? 0)).toBeCloseTo(20, 9);
      expect((rows[2]?.y ?? 0) - (rows[1]?.y ?? 0)).toBeCloseTo(10, 9);
    });

    it("leaves the Notes area of a day without an excerpt exactly as the Notes area of a blank planner", async () => {
      const { writer, model } = await build();
      const blank = draw(buildPlanner(makeRequest("a5", "portrait", expectation.range, { mode: "blank" })));
      const day = "day:2026-12-08";
      expect(model.byKey.get(day)?.excerpt).toBeUndefined();
      expect(dotsOf(writer, day)).toEqual(dotsOf(blank, day));
      expect(dotsOf(writer, day).length).toBeGreaterThan(0);
      expect(textOp(writer, day, "Notes")).toEqual(textOp(blank, day, "Notes"));
      expect(excerptRows(writer, day)).toEqual([]);
    });

    it("draws no excerpt on a blank planner over the same range", async () => {
      const { result } = await build();
      const blank = draw(buildPlanner(makeRequest("a5", "portrait", expectation.range, { mode: "blank" })));
      const drawn = new Set(blank.texts());
      for (const excerpt of result.excerpts.values()) expect(drawn.has(excerpt.split("\n")[0] as string), excerpt).toBe(false);
    });
  });

  it("draws no item of the vault on a blank planner over the same range", async () => {
    const { result } = await build();
    const blank = draw(buildPlanner(makeRequest("a5", "portrait", expectation.range, { mode: "blank" })));
    const drawn = new Set(blank.texts());
    for (const item of result.items) for (const row of [text.itemText(item), text.eventText(item), item.text]) expect(drawn.has(row), row).toBe(false);
  });
});
