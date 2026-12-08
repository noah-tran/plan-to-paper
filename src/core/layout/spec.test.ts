// Template validation: every error names the template and the field.
import { describe, expect, it } from "vitest";
import dayStandard from "../templates/day.standard.json";
import { loadTemplate } from "../templates";
import { TemplateError } from "./errors";
import { parseTemplate } from "./spec";

/** A fresh deep copy of the built-in day template that a test may break. Loosely typed on purpose: tests poke at it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
const copy = (): Loose => JSON.parse(JSON.stringify(dayStandard)) as Loose;

const message = (raw: unknown): string => {
  try {
    parseTemplate(raw);
  } catch (error) {
    expect(error).toBeInstanceOf(TemplateError);
    return (error as Error).message;
  }
  throw new Error("expected parseTemplate to throw");
};

const PREFIX = 'Template "day.standard": ';

describe("the built-in day template", () => {
  it("is valid", () => {
    const spec = loadTemplate("day.standard");
    expect(spec).toMatchObject({ schemaVersion: 1, id: "day.standard", kind: "day" });
    expect(spec.columns.map((c) => c.width)).toEqual([0.5, 0.5]);
    expect(spec.columns[1]?.blocks.map((b) => b.type)).toEqual(["checklist", "checklist", "textExcerpt"]);
    // The Notes area shows the excerpt of the daily note: at most 8 lines.
    expect(spec.columns[1]?.blocks[2]).toMatchObject({ type: "textExcerpt", fill: true, maxLines: 8 });
    expect(spec.footer?.type).toBe("dailyNoteLink");
    // The schedule has a two-row All day strip; a schedule that does not say has none.
    expect(spec.columns[0]?.blocks[0]).toMatchObject({ type: "schedule", allDayRows: 2 });
  });

  it("gives a schedule that does not name allDayRows no strip", () => {
    const t = copy();
    delete t.columns[0].blocks[0].allDayRows;
    expect(parseTemplate(t).columns[0]?.blocks[0]).toMatchObject({ type: "schedule", allDayRows: 0 });
  });

  it("cannot be loaded by an unknown id", () => {
    expect(() => loadTemplate("day.nope")).toThrow('Unknown template "day.nope"');
  });
});

describe("validation", () => {
  it("rejects a wrong schemaVersion", () => {
    const t = copy();
    t.schemaVersion = 2;
    expect(message(t)).toBe(`${PREFIX}schemaVersion must be 1 (got 2)`);
    delete t.schemaVersion;
    expect(message(t)).toBe(`${PREFIX}schemaVersion must be 1 (got undefined)`);
  });

  it("rejects an unknown block type", () => {
    const t = copy();
    t.columns[1].blocks[0].type = "calendar";
    expect(message(t)).toContain(`${PREFIX}columns[1].blocks[0].type must be one of header, schedule, checklist, dotGrid, textExcerpt, dailyNoteLink, monthGrid, weekRows, contents, lines, squareGrid (got "calendar")`);
  });

  it("rejects a missing or ill-typed parameter", () => {
    const rows = (value: unknown): string => {
      const t = copy();
      if (value === undefined) delete t.columns[1].blocks[0].rows;
      else t.columns[1].blocks[0].rows = value;
      return message(t);
    };
    const expected = `${PREFIX}columns[1].blocks[0].rows must be a positive integer`;
    expect(rows(undefined)).toBe(expected);
    expect(rows("3")).toBe(expected);
    expect(rows(0)).toBe(expected);
    expect(rows(2.5)).toBe(expected);

    const t = copy();
    t.columns[1].blocks[1].title = 5;
    expect(message(t)).toBe(`${PREFIX}columns[1].blocks[1].title must be a string`);

    const u = copy();
    u.columns[1].blocks[0].source = "items.events";
    expect(message(u)).toContain(`${PREFIX}columns[1].blocks[0].source must be one of none, items.priority, items.tasks`);

    const v = copy();
    v.columns[1].blocks[2].fill = "yes";
    expect(message(v)).toBe(`${PREFIX}columns[1].blocks[2].fill must be true or false`);

    const w = copy();
    delete w.columns[1].blocks[2].fill;
    expect(message(w)).toBe(`${PREFIX}columns[1].blocks[2].height must be a number of at least 1`);

    const x = copy();
    x.header.crumbs = ["week", "year"];
    expect(message(x)).toContain(`${PREFIX}header.crumbs[1] must be one of week, month, index, parent (got "year")`);
  });

  it("rejects a crumb that is listed twice", () => {
    const t = copy();
    t.header.crumbs = ["week", "month", "week"];
    expect(message(t)).toBe(`${PREFIX}header.crumbs[2] must not repeat "week"`);
  });

  it("rejects a footer that fills the height", () => {
    const t = copy();
    t.footer = { type: "dotGrid", fill: true };
    expect(message(t)).toBe(`${PREFIX}footer must have a fixed height, but this dotGrid block fills`);
    t.footer = { type: "schedule", startHour: 8, endHour: 12 };
    expect(message(t)).toBe(`${PREFIX}footer must have a fixed height, but this schedule block fills`);
    t.footer = { type: "dotGrid", height: 40 };
    expect(() => parseTemplate(t)).not.toThrow();
  });

  it("rejects fill together with height", () => {
    const t = copy();
    t.columns[1].blocks[2].height = 80;
    expect(message(t)).toBe(`${PREFIX}columns[1].blocks[2].height cannot be used together with fill: use either fill or height`);
  });

  it("rejects a field that no block reads", () => {
    const t = copy();
    t.columns[1].blocks[0].rowz = 3;
    expect(message(t)).toBe(`${PREFIX}columns[1].blocks[0].rowz is not a known field`);
  });

  it("rejects column widths that do not add up to 1", () => {
    const t = copy();
    t.columns[0].width = 0.3;
    expect(message(t)).toBe(`${PREFIX}columns must have widths that add up to 1 (got 0.8)`);
    t.columns[0].width = 0.505; // rounding in a file is fine
    expect(() => parseTemplate(t)).not.toThrow();
    t.columns[0].width = -0.5;
    expect(message(t)).toBe(`${PREFIX}columns[0].width must be a number of at least 0.05`);
  });

  it("rejects startHour and endHour out of 0 to 24, or in the wrong order", () => {
    const hours = (start: unknown, end: unknown): string => {
      const t = copy();
      Object.assign(t.columns[0].blocks[0], { startHour: start, endHour: end });
      return message(t);
    };
    const range = 'must be an integer from 0 to 24 or a placeholder such as "{settings.startHour}"';
    expect(hours(-1, 20)).toBe(`${PREFIX}columns[0].blocks[0].startHour ${range}`);
    expect(hours(8, 25)).toBe(`${PREFIX}columns[0].blocks[0].endHour ${range}`);
    expect(hours("8", 20)).toBe(`${PREFIX}columns[0].blocks[0].startHour ${range}`);
    expect(hours(9, 9)).toBe(`${PREFIX}columns[0].blocks[0].endHour must be greater than startHour (got 9 and 9)`);
    expect(hours(18, 7)).toBe(`${PREFIX}columns[0].blocks[0].endHour must be greater than startHour (got 18 and 7)`);
  });

  it("rejects an unknown placeholder, naming the field", () => {
    const t = copy();
    t.header.title = "{weekdayLong} {year}";
    expect(message(t)).toBe(`${PREFIX}header.title uses the unknown placeholder {year}`);
    const u = copy();
    u.columns[1].blocks[0].title = "{t.nothing}";
    expect(message(u)).toBe(`${PREFIX}columns[1].blocks[0].title uses the unknown placeholder {t.nothing}`);
    const v = copy();
    v.footer.label = "{settings.vault}";
    expect(message(v)).toBe(`${PREFIX}footer.label uses the unknown placeholder {settings.vault}`);
  });

  it("rejects a header that is not a header block, and a bad footer", () => {
    const t = copy();
    t.header = { type: "dotGrid", fill: true };
    expect(message(t)).toBe(`${PREFIX}header.type must be "header" (got "dotGrid")`);
    const u = copy();
    u.footer = { type: "map" };
    expect(message(u)).toContain(`${PREFIX}footer.type must be one of`);
  });

  it("rejects missing structure", () => {
    const t = copy();
    t.columns = [];
    expect(message(t)).toBe(`${PREFIX}columns must be a non-empty list`);
    const u = copy();
    u.columns[0].blocks = [];
    expect(message(u)).toBe(`${PREFIX}columns[0].blocks must be a non-empty list`);
    const v = copy();
    v.columns[0] = 7;
    expect(message(v)).toBe(`${PREFIX}columns[0] must be an object`);
    const w = copy();
    w.kind = "year";
    expect(message(w)).toContain(`${PREFIX}kind must be one of index, month, week, day, extra (got "year")`);
    const x = copy();
    delete x.id;
    expect(message(x)).toBe('Template "(unnamed)": id must be a non-empty string');
    expect(message("nope")).toBe('Template "(unnamed)": (root) must be an object');
  });
});
