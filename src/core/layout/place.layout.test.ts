// Where items go on the day page: the All day strip, timed items in their hour with a checkbox for a task, the two
// checklists with the tasks that have no time, and the schedule drawn without a strip as it always was.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Rgb, TextStyle, RectStyle } from "../../pdf/writer";
import dayStandard from "../templates/day.standard.json";
import { loadTemplate } from "../templates";
import { contentBox, PROFILES, type PageProfile } from "../profiles";
import { drawBlock, type BlockSpec } from "./blocks";
import { allDayStripHeight, MAX_ALL_DAY_ROWS } from "./blocks/schedule";
import { createContext } from "./context";
import { renderDayPage } from "./engine";
import { TemplateError } from "./errors";
import { parseTemplate } from "./spec";
import { outside, page, RecordingWriter, realFontRecorder, settings, task, type Op } from "./test-support";
import { EVENT_LINE_HEIGHT, GREY, INK } from "./theme";
import type { Box, LayoutItem } from "./types";

type TextOp = Extract<Op, { kind: "text" }>;
type RectOp = Extract<Op, { kind: "rect" }>;

/** A recorder that also remembers the colours the text and the rectangles were drawn with. */
class ColourWriter extends RecordingWriter {
  readonly colours = new Map<string, Rgb>();
  readonly rectColours: { width: number; fill: Rgb | undefined; stroke: Rgb | null | undefined }[] = [];
  override text(text: string, x: number, y: number, style: TextStyle): void {
    this.colours.set(text, style.color ?? INK);
    super.text(text, x, y, style);
  }
  override rect(x: number, y: number, width: number, height: number, style?: RectStyle): void {
    this.rectColours.push({ width, fill: style?.fill, stroke: style?.stroke });
    super.rect(x, y, width, height, style);
  }
}

const template = loadTemplate("day.standard");
const profile = PROFILES.a5 as PageProfile;
const area = contentBox(profile);
const half = area.x + area.width / 2;

const render = (items: LayoutItem[], writer: RecordingWriter = new RecordingWriter()): RecordingWriter => {
  renderDayPage(writer, template, profile, page({ items }), settings());
  return writer;
};

/** The y of each rule of the schedule (the first closes the All day strip), top to bottom. */
const hourRules = (writer: RecordingWriter): number[] =>
  writer.ops
    .filter((op): op is Extract<Op, { kind: "line" }> => op.kind === "line" && op.y1 === op.y2 && op.x1 > area.x + 20 && op.x2 < half)
    .map((op) => op.y1)
    .sort((a, b) => a - b);

const textsOf = (writer: RecordingWriter, match: (text: string) => boolean): TextOp[] =>
  writer.ops.filter((op): op is TextOp => op.kind === "text" && match(op.text));
const only = <T>(ops: readonly T[]): T => {
  expect(ops).toHaveLength(1);
  return ops[0] as T;
};
const rectsOfWidth = (writer: RecordingWriter, width: number): RectOp[] => writer.ops.filter((op): op is RectOp => op.kind === "rect" && op.width === width);

describe("the All day strip", () => {
  it("is part of the standard day template: two rows", () => {
    const schedule = template.columns[0]?.blocks[0];
    expect(schedule).toMatchObject({ type: "schedule", allDayRows: 2 });
  });

  it("shows a date, an event without a time and events outside the hours as one entry and +3 more with two rows", () => {
    const items: LayoutItem[] = [
      { kind: "event", text: "Late", time: "22:00" },
      { kind: "event", text: "Untimed event" },
      { kind: "event", text: "Early", time: "06:00" },
      { kind: "date", text: "Birthday" },
    ];
    const writer = render(items);
    // Dates come first, then events without a time, then timed items outside the hours by time: one fits, three are hidden.
    const texts = writer.texts();
    expect(texts).toContain("Birthday");
    expect(texts).toContain("+3 more");
    for (const hidden of ["Untimed event", "06:00 Early", "22:00 Late"]) expect(texts, hidden).not.toContain(hidden);

    // Both are inside the strip: above the first rule and below the top of the schedule.
    const rules = hourRules(writer);
    const strip = allDayStripHeight(2);
    for (const op of [only(textsOf(writer, (t) => t === "Birthday")), only(textsOf(writer, (t) => t === "+3 more"))]) {
      expect(op.y, op.text).toBeGreaterThanOrEqual((rules[0] as number) - strip);
      expect(op.y + op.size, op.text).toBeLessThan(rules[0] as number);
    }
    // The label is in the hour gutter, in the strip, beside the first line.
    const label = only(textsOf(writer, (t) => t === "All day"));
    expect(label.x).toBe(area.x);
    expect(label.x + label.width).toBeLessThanOrEqual(area.x + 30);
    expect(label.y).toBe(only(textsOf(writer, (t) => t === "Birthday")).y);
  });

  it("lists the entries in order when there are rows for them: dates, events without a time, then outside the hours by time", () => {
    const items: LayoutItem[] = [
      { kind: "event", text: "Late", time: "22:00" },
      { kind: "event", text: "Untimed event" },
      { kind: "event", text: "Early", time: "06:00" },
      { kind: "date", text: "Birthday" },
    ];
    const writer = new RecordingWriter();
    const ctx = createContext(writer, "t", page({ items }), settings());
    drawBlock({ type: "schedule", startHour: 7, endHour: 21, allDayRows: 4 }, ctx, { x: 10, y: 20, width: 200, height: 420 }, "b");
    const strip = writer.texts().filter((t) => ["Birthday", "Untimed event", "06:00 Early", "22:00 Late"].includes(t));
    expect(strip).toEqual(["Birthday", "Untimed event", "06:00 Early", "22:00 Late"]);
    expect(writer.texts().some((t) => /^\+\d+ more$/.test(t))).toBe(false);
  });

  it("is drawn on a blank day too: the label, no entries", () => {
    const writer = render([]);
    expect(writer.texts()).toContain("All day");
    expect(hourRules(writer)).toHaveLength(15);
  });

  it("gives the hours the height that is left: the rules of the hours are the same count and sit below the strip", () => {
    const schedule = (rows: number): number[] => {
      const writer = new RecordingWriter();
      const ctx = createContext(writer, "t", page(), settings());
      drawBlock({ type: "schedule", startHour: 7, endHour: 21, allDayRows: rows }, ctx, { x: 10, y: 20, width: 200, height: 420 }, "b");
      return writer.ops.filter((op): op is Extract<Op, { kind: "line" }> => op.kind === "line" && op.y1 === op.y2).map((op) => op.y1);
    };
    const none = schedule(0);
    const two = schedule(2);
    expect(none).toHaveLength(15);
    expect(two).toHaveLength(15);
    expect(none[0]).toBe(20);
    expect(two[0]).toBeCloseTo(20 + allDayStripHeight(2), 9);
    expect(allDayStripHeight(2)).toBe(2 * EVENT_LINE_HEIGHT + 3);
    expect(two[14]).toBeCloseTo(440, 9);
    expect(allDayStripHeight(0)).toBe(0);
  });

  it("sends the timed items of the hours to the strip too when the hour rows are too low for a line", () => {
    const items: LayoutItem[] = [
      { kind: "event", text: "Early", time: "06:00" },
      { kind: "date", text: "Day" },
      { kind: "event", text: "A", time: "09:00" },
      { kind: "event", text: "B", time: "10:00" },
      { kind: "event", text: "C", time: "11:00" },
    ];
    // 8 hours in 100 pt with a 4 row strip (35 pt): rows of 8.1 pt hold no line.
    const draw = (rows: number): RecordingWriter => {
      const writer = new RecordingWriter();
      const ctx = createContext(writer, "t", page({ items }), settings());
      drawBlock({ type: "schedule", startHour: 8, endHour: 16, allDayRows: rows }, ctx, { x: 10, y: 20, width: 200, height: 100 }, "b");
      return writer;
    };
    const writer = draw(4);
    expect(writer.texts().filter((t) => !/^\d\d:00$/.test(t) && t !== "All day")).toEqual(["Day", "06:00 Early", "09:00 A", "+2 more"]);
    // Without a strip the same box has rows of 12.5 pt that hold one line each: the timed items are in their rows, and the date and the early event are drawn nowhere.
    expect(draw(0).texts().filter((t) => !/^\d\d:00$/.test(t))).toEqual(["09:00 A", "10:00 B", "11:00 C"]);
  });
});

describe("timed items", () => {
  it("puts a task with a time in the row of its hour with a 5 pt checkbox, and in neither checklist", () => {
    const writer = render([task("Call back", { time: "09:30" }), task("Plain")]);
    const rules = hourRules(writer);
    const call = only(textsOf(writer, (t) => t.includes("Call back")));
    expect(call.text).toBe("09:30 Call back");
    // 09:00 is the third hour of a schedule that starts at 07:00.
    expect(call.y).toBeGreaterThan(rules[2] as number);
    expect(call.y + call.size).toBeLessThan(rules[3] as number);
    expect(call.x).toBeLessThan(half);

    const box = only(rectsOfWidth(writer, 5));
    expect(box.height).toBe(5);
    expect(box.filled).toBe(false);
    expect(box.y).toBeGreaterThan(rules[2] as number);
    expect(box.y + box.height).toBeLessThan(rules[3] as number);
    expect(box.x + box.width).toBeLessThan(call.x);

    // The untimed task is still in the Tasks checklist, and the timed one is not there: "Call back" is drawn once, left of the middle.
    expect(textsOf(writer, (t) => t === "Plain").map((op) => op.x > half)).toEqual([true]);
  });

  it("draws a done task with a filled grey checkbox and grey text", () => {
    const writer = render([task("Filed", { time: "10:15", done: true }), task("Open one", { time: "10:30" })], new ColourWriter());
    const coloured = writer as ColourWriter;
    expect(coloured.colours.get("10:15 Filed")).toEqual(GREY);
    expect(coloured.colours.get("10:30 Open one")).toEqual(INK);
    const boxes = coloured.rectColours.filter((rect) => rect.width === 5);
    expect(boxes).toEqual([
      { width: 5, fill: GREY, stroke: GREY },
      { width: 5, fill: undefined, stroke: INK },
    ]);
    const drawn = rectsOfWidth(writer, 5);
    expect(drawn.map((rect) => rect.filled)).toEqual([true, false]);
  });

  it("puts an event with a time in its hour without a checkbox", () => {
    const writer = render([{ kind: "event", text: "Dentist", time: "15:30" }]);
    expect(writer.texts()).toContain("15:30 Dentist");
    expect(rectsOfWidth(writer, 5)).toEqual([]);
  });

  it("shows the end of a time block, and the items of one hour by time", () => {
    const writer = render([task("Late", { time: "09:45" }), task("Block", { time: "09:00", end: "09:30" })]);
    const nine = textsOf(writer, (t) => t.endsWith("Late") || t.endsWith("Block"));
    expect(nine.map((op) => op.text)).toEqual(["09:00-09:30 Block", "09:45 Late"]);
    expect(nine[0]?.y).toBeLessThan(nine[1]?.y ?? 0);
  });

  it("shows a timed item outside the hours of the schedule in the strip, with a checkbox for a task", () => {
    const writer = render([task("Night shift", { time: "23:00" }), task("Before work", { time: "05:30", done: true })]);
    const rules = hourRules(writer);
    const texts = textsOf(writer, (t) => t.includes("shift") || t.includes("work"));
    // Two rows hold two entries, the earlier time first, and each task has its checkbox.
    expect(texts.map((op) => op.text)).toEqual(["05:30 Before work", "23:00 Night shift"]);
    for (const op of texts) expect(op.y + op.size).toBeLessThan(rules[0] as number);
    expect(rectsOfWidth(writer, 5).map((rect) => rect.filled)).toEqual([true, false]);
  });

  it("keeps a done task last in each checklist and leaves the done ones of the schedule where their time puts them", () => {
    const writer = render([
      task("Done first", { done: true }),
      task("Open second"),
      task("Done p2", { done: true, priority: 2 }),
      task("Open p1", { priority: 1 }),
    ]);
    const texts = writer.texts();
    expect(texts.indexOf("Open p1")).toBeLessThan(texts.indexOf("Done p2"));
    expect(texts.indexOf("Open second")).toBeLessThan(texts.indexOf("Done first"));
  });
});

describe("a schedule without a strip", () => {
  it("draws exactly the calls it always drew (allDayRows 0 and the field left out)", () => {
    const golden = JSON.parse(readFileSync(new URL("./schedule-without-strip.golden.json", import.meta.url), "utf8")) as Record<string, Op[]>;
    const items: LayoutItem[] = [
      { kind: "event", text: "Standup", time: "09:00", end: "09:15" },
      { kind: "event", text: "Planning with a long title that cannot possibly fit next to the hour", time: "09:30" },
      { kind: "event", text: "Design review", time: "09:45" },
      { kind: "event", text: "Extra", time: "09:50" },
      { kind: "event", text: "Lunch", time: "12:00" },
      { kind: "event", text: "Too early", time: "03:00" },
      { kind: "event", text: "Untimed" },
      { kind: "date", text: "Birthday" },
      task("Plain"),
    ];
    const boxes: Record<string, Box> = { tall: { x: 20, y: 50, width: 200, height: 420 }, low: { x: 10, y: 20, width: 150, height: 30 }, mid: { x: 10, y: 20, width: 150, height: 120 } };
    expect(Object.keys(golden).sort()).toEqual(Object.keys(boxes).sort());
    for (const [name, box] of Object.entries(boxes)) {
      const writer = new RecordingWriter();
      const ctx = createContext(writer, "t", page({ items }), settings());
      const block = parseTemplate({ ...JSON.parse(JSON.stringify(dayStandard)), columns: [{ width: 1, blocks: [{ type: "schedule", startHour: 7, endHour: 21 }] }] }).columns[0]?.blocks[0] as BlockSpec;
      expect(block).toMatchObject({ allDayRows: 0 });
      drawBlock(block, ctx, box, "b");
      expect(writer.ops, name).toEqual(golden[name]);
      // The same with the field written out.
      const written = new RecordingWriter();
      drawBlock({ ...(block as object), allDayRows: 0 } as BlockSpec, createContext(written, "t", page({ items }), settings()), box, "b");
      expect(written.ops, name).toEqual(golden[name]);
    }
  });
});

describe("the All day strip in a low box", () => {
  const items: LayoutItem[] = [{ kind: "date", text: "Birthday" }, { kind: "event", text: "Standup", time: "09:00" }];
  const draw = (rows: number, height: number): RecordingWriter => {
    const writer = new RecordingWriter();
    drawBlock({ type: "schedule", startHour: 8, endHour: 11, allDayRows: rows }, createContext(writer, "t", page({ items }), settings()), { x: 10, y: 20, width: 150, height }, "b");
    return writer;
  };
  const ruleAt = (writer: RecordingWriter): number => Math.min(...writer.ops.filter((op): op is Extract<Op, { kind: "line" }> => op.kind === "line" && op.y1 === op.y2).map((op) => op.y1));

  it("is not drawn when not even one line fits in half of the box: no strip, no label, the same calls as without one", () => {
    for (const height of [5, 21]) {
      expect(draw(2, height).ops, `height ${height}`).toEqual(draw(0, height).ops);
      expect(draw(2, height).texts(), `height ${height}`).not.toContain("All day");
    }
  });

  it("shrinks to the lines that fit in half of the box, with its +N more in view", () => {
    // 30 pt: half is 15, minus 3 pt of padding is 12 pt: one line of 8 pt. The hour rows (6.3 pt) hold no line, so the strip gets the
    // timed item too, and with one line it says "+2 more" and nothing else.
    for (const height of [22, 30, 37]) {
      const writer = draw(2, height);
      expect(writer.texts(), `height ${height}`).toContain("All day");
      expect(writer.texts().filter((t) => !/^\d\d:00$/.test(t) && t !== "All day"), `height ${height}`).toEqual(["+2 more"]);
      expect(ruleAt(writer), `height ${height}`).toBeCloseTo(20 + allDayStripHeight(1), 9);
      expect(outside(writer.ops, { x: 10, y: 20, width: 150, height }), `height ${height}`).toEqual([]);
    }
    // 40 pt holds two lines; a template asking for four gets two.
    const two = draw(4, 40);
    expect(ruleAt(two)).toBeCloseTo(20 + allDayStripHeight(2), 9);
    expect(two.texts().filter((t) => !/^\d\d:00$/.test(t) && t !== "All day")).toEqual(["Birthday", "09:00 Standup"]);
  });

  it("never takes more than half of the box, nor more lines than the template asked for", () => {
    for (const height of [22, 30, 37, 40, 60, 100, 420]) {
      for (const rows of [1, 2, 3, 4]) {
        const strip = ruleAt(draw(rows, height)) - 20;
        expect(strip, `rows ${rows}, height ${height}`).toBeLessThanOrEqual(height / 2);
        expect(strip, `rows ${rows}, height ${height}`).toBeLessThanOrEqual(allDayStripHeight(rows) + 1e-9);
      }
    }
  });
});

describe("the strip stays in its box", () => {
  const items: LayoutItem[] = [
    ...Array.from({ length: 8 }, (_, i) => ({ kind: "event" as const, text: `Event ${i} ${"long ".repeat(30)}`, time: `${5 + i * 2}:15` })),
    ...Array.from({ length: 6 }, (_, i) => task(`Timed task ${i} ${"long ".repeat(30)}`, { time: `${9 + (i % 3)}:00`, done: i % 2 === 0 })),
    ...Array.from({ length: 4 }, (_, i) => ({ kind: "date" as const, text: `Date ${i} ${"long ".repeat(30)}` })),
    { kind: "event", text: "Untimed" },
  ];

  it("whatever its rows and the height of the box, with fake and real font widths", () => {
    for (const rows of [0, 1, 2, 3, MAX_ALL_DAY_ROWS]) {
      for (const height of [600, 400, 120, 60, 30, 5]) {
        for (const writer of [new RecordingWriter(), realFontRecorder()]) {
          const box = { x: 10, y: 20, width: 150, height };
          const ctx = createContext(writer, "t", page({ items }), settings());
          drawBlock({ type: "schedule", startHour: 7, endHour: 21, allDayRows: rows }, ctx, box, "b");
          expect(outside(writer.ops, box), `rows ${rows}, height ${height}`).toEqual([]);
        }
      }
    }
  });
});

describe("the allDayRows field of a template", () => {
  const withRows = (value: unknown): unknown => {
    const raw = JSON.parse(JSON.stringify(dayStandard)) as { columns: { blocks: Record<string, unknown>[] }[] };
    (raw.columns[0] as { blocks: Record<string, unknown>[] }).blocks[0] = { type: "schedule", startHour: 7, endHour: 21, allDayRows: value };
    return raw;
  };
  const rowsOf = (raw: unknown): unknown => parseTemplate(raw).columns[0]?.blocks[0];
  const message = (raw: unknown): string => {
    try {
      parseTemplate(raw);
    } catch (error) {
      expect(error).toBeInstanceOf(TemplateError);
      return (error as Error).message;
    }
    throw new Error("expected parseTemplate to throw");
  };

  it("accepts the whole numbers 0 to 4", () => {
    for (const rows of [0, 1, 2, 3, 4]) expect(rowsOf(withRows(rows))).toMatchObject({ type: "schedule", allDayRows: rows });
  });

  it("rejects 5, -1, 1.5 and a text, naming the field", () => {
    const head = 'Template "day.standard": columns[0].blocks[0].allDayRows must be an integer from 0 to 4 (got ';
    expect(message(withRows(5))).toBe(`${head}5)`);
    expect(message(withRows(-1))).toBe(`${head}-1)`);
    expect(message(withRows(1.5))).toBe(`${head}1.5)`);
    expect(message(withRows("2"))).toBe(`${head}"2")`);
  });
});
