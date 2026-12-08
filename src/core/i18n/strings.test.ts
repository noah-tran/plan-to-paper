// The English string table: every key has a value, patterns take the parameters they declare, the
// formatters give the labels the planner has always shown, and templates read the table through `{t.*}` placeholders.
import { describe, expect, it } from "vitest";
import { createContext, resolveText } from "../layout/context";
import { parseTemplate } from "../layout/spec";
import { unknownPlaceholders } from "../layout/text";
import { RecordingWriter, page, settings } from "../layout/test-support";
import { LABEL_KEYS, LOCALES, PATTERN_KEYS, PATTERN_PARAMS, strings, UI_KEYS, UI_PARAMS, type StringTable } from ".";
import { en } from "./en";

const text = strings("en");
const placeholdersOf = (pattern: string): string[] => [...pattern.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1] ?? "");

describe("the English table", () => {
  it("has a value for every key, and no key that is not declared", () => {
    expect(Object.keys(en.labels).sort()).toEqual([...LABEL_KEYS].sort());
    expect(Object.keys(en.patterns).sort()).toEqual([...PATTERN_KEYS].sort());
    for (const key of LABEL_KEYS) expect(en.labels[key], key).toMatch(/\S/);
    for (const key of PATTERN_KEYS) expect(en.patterns[key], key).toMatch(/\S/);
  });

  it("uses exactly the parameters that each pattern declares", () => {
    for (const key of PATTERN_KEYS) {
      expect([...new Set(placeholdersOf(en.patterns[key]))].sort(), key).toEqual([...PATTERN_PARAMS[key]].sort());
    }
  });

  it("has a value for every UI key, and the placeholders that each text declares", () => {
    expect(Object.keys(en.ui).sort()).toEqual([...UI_KEYS].sort());
    for (const key of UI_KEYS) {
      expect(en.ui[key], key).toMatch(/\S/);
      expect([...new Set(placeholdersOf(en.ui[key]))].sort(), key).toEqual([...UI_PARAMS[key]].sort());
    }
  });

  it("has 12 distinct month names and 7 distinct weekday names, long and short", () => {
    for (const names of [en.months, en.monthsShort]) {
      expect(names).toHaveLength(12);
      expect(new Set(names).size).toBe(12);
    }
    for (const names of [en.weekdays, en.weekdaysShort]) {
      expect(names).toHaveLength(7);
      expect(new Set(names).size).toBe(7);
    }
    expect(en.months[0]).toBe("January");
    expect(en.weekdays[0]).toBe("Sunday");
    // Short names are the tab and column labels: they must stay short.
    for (const name of [...en.monthsShort, ...en.weekdaysShort]) expect(name.length, name).toBeLessThanOrEqual(3);
  });

  it("is the table of the only locale, and strings() says so for another one", () => {
    expect(LOCALES).toEqual(["en"]);
    expect(strings().locale).toBe("en");
    expect(strings("en")).toBe(strings("en"));
    expect(() => strings("de" as never)).toThrow('Unknown locale "de". Known locales: en');
    expect(() => strings("constructor" as never)).toThrow('Unknown locale "constructor"');
  });

  it("is checked by the compiler for completeness: a table of another locale needs every key", () => {
    // A copy of the table with a key removed must not type-check as a StringTable (the @ts-expect-error proves it).
    // @ts-expect-error the label "notes" is missing
    const incomplete: StringTable = { ...en, labels: { ...en.labels, notes: undefined } };
    expect(incomplete.labels.notes).toBeUndefined();
  });
});

describe("ui(key)", () => {
  it("gives a text that has no parameters as it is written", () => {
    expect(text.ui("sectionDailyNotes")).toBe("Daily notes");
    expect(text.ui("createCommandName")).toBe("Create planner…");
  });

  it("fills the parameters of a text, and throws when one is missing", () => {
    expect(text.ui("createdNotice", { count: 431 })).toBe("Planner created: 431 pages.");
    expect(text.ui("outputFolderCreated", { folder: "Planners/2027" })).toBe("Created the folder Planners/2027.");
    expect(() => text.ui("createdNotice")).toThrow('String pattern "createdNotice" needs the parameter {count}');
  });

  it("keeps the braces of a token that the caller passes in", () => {
    const tokens = { start: "{start}", end: "{end}", profile: "{profile}", orientation: "{orientation}", kind: "{kind}" };
    expect(text.ui("fileNameDesc", tokens)).toContain("{start} and {end} stand for the first and last day");
    expect(text.ui("fileNameDesc", tokens)).toContain("{kind} for week, month, quarter, year or custom");
  });

  it("throws for a key that is not in the table", () => {
    expect(() => text.ui("nope" as never)).toThrow('Unknown UI string "nope"');
    expect(() => text.ui("toString" as never)).toThrow('Unknown UI string "toString"');
  });
});

describe("t(key)", () => {
  it("returns the label of every key", () => {
    for (const key of LABEL_KEYS) expect(text.t(key)).toBe(en.labels[key]);
    expect([text.t("contents"), text.t("indexTab"), text.t("openDailyNote"), text.t("weekColumn")]).toEqual(["Contents", "Index", "Open daily note", "Wk"]);
  });

  it("throws for a key that is not in the table, naming it and the known keys", () => {
    expect(() => text.t("nope")).toThrow(`Unknown string "nope". Known strings: ${LABEL_KEYS.join(", ")}`);
    // Inherited object properties are not strings.
    expect(() => text.t("toString")).toThrow('Unknown string "toString"');
    expect(() => text.t("")).toThrow('Unknown string ""');
  });

  it("format() fills a pattern and throws when a parameter is missing", () => {
    expect(text.format("week", { week: 7 })).toBe("Week 7");
    expect(text.format("weekInYear", { week: 1, year: 2028 })).toBe("Week 1, 2028");
    expect(() => text.format("weekInYear", { week: 1 })).toThrow('String pattern "weekInYear" needs the parameter {year}');
  });
});

describe("labels, as the planner has always shown them", () => {
  it("names months, weekdays and dates", () => {
    expect(text.monthLabel("2027-01-15")).toBe("January 2027");
    expect(text.monthShort("2027-09-01")).toBe("Sep");
    expect(text.monthName(12, "long")).toBe("December");
    expect(text.monthName(12, "short")).toBe("Dec");
    expect(text.monthName(13, "long")).toBe("");
    expect(text.weekdayName(0, "long")).toBe("Sunday");
    expect(text.weekdayName(6, "short")).toBe("Sat");
    expect(text.weekdayShort(1)).toBe("Mon");
    expect(text.dayLabel("2027-01-04")).toBe("Mon 4 Jan");
    expect(text.dayShort("2027-01-04")).toBe("Mon 4");
    expect(text.dateNames("2026-12-07")).toEqual({ weekdayLong: "Monday", date: "7 December 2026" });
    expect(text.dateNames("2026-12-04")).toEqual({ weekdayLong: "Friday", date: "4 December 2026" });
    expect(() => text.dateNames("2026-02-30")).toThrow('"2026-02-30" is not an ISO date (YYYY-MM-DD)');
    expect(() => text.dateNames("soon")).toThrow('"soon" is not an ISO date');
  });

  it("labels weeks, with the ISO week-year only when asked", () => {
    expect(text.weekLabel("2026-12-28", 1)).toBe("Week 53");
    expect(text.weekLabel("2026-12-28", 1, true)).toBe("Week 53, 2026");
    expect(text.weekLabel("2027-01-04", 1, true)).toBe("Week 1, 2027");
    // A Sunday week takes the ISO week (and year) of its Monday.
    expect(text.weekLabel("2026-12-27", 0)).toBe("Week 53");
    expect(text.weekLabel("2027-12-26", 0, true)).toBe("Week 52, 2027");
    expect(text.weekLabel("2028-01-02", 0, true)).toBe("Week 1, 2028");
    expect(text.weekTab("2026-12-28", 1)).toBe("W53");
    expect(text.parentLabel("week", "2026-12-28", 1)).toBe("Week 53");
    expect(text.parentLabel("week", "2026-12-28", 1, true)).toBe("Week 53, 2026");
    expect(text.parentLabel("day", "2027-01-04", 1, true)).toBe("Mon 4 Jan");
  });

  it("labels the fixed texts", () => {
    expect(text.contents()).toBe("Contents");
    expect(text.indexTab()).toBe("Index");
    expect(text.extraTitle()).toBe("Notes");
    expect(text.weekColumn()).toBe("Wk");
    expect(text.moreItems(3)).toBe("+3 more");
    expect([text.hour(7), text.hour(0), text.hour(22)]).toEqual(["07:00", "00:00", "22:00"]);
  });

  it("writes items and events with their times", () => {
    expect(text.itemText({ text: "Call back" })).toBe("Call back");
    expect(text.itemText({ text: "Call back", time: "10:00" })).toBe("10:00 Call back");
    expect(text.eventText({ text: "Standup", time: "09:00", end: "09:15" })).toBe("09:00-09:15 Standup");
    expect(text.eventText({ text: "Dentist", time: "15:30" })).toBe("15:30 Dentist");
    expect(text.eventText({ text: "All day" })).toBe("All day");
  });
});

describe("the {t.*} placeholders of templates", () => {
  const context = (): ReturnType<typeof createContext> => createContext(new RecordingWriter(), "test", page(), settings());

  it("resolve every label through the table", () => {
    const ctx = context();
    for (const key of LABEL_KEYS) expect(resolveText(ctx, `{t.${key}}`, "title"), key).toBe(text.t(key));
    expect(resolveText(ctx, "{t.priorities} / {t.tasks}", "title")).toBe("Priorities / Tasks");
    expect(resolveText(ctx, "{weekdayLong}, {date}", "title")).toBe("Friday, 4 December 2026");
  });

  it("are rejected when the key is not in the table, in the template and at draw time", () => {
    expect(unknownPlaceholders("{t.tasks} {t.nope}")).toEqual(["t.nope"]);
    expect(() => resolveText(context(), "{t.nope}", "header.title")).toThrow('header.title uses the unknown placeholder {t.nope}');
    expect(() =>
      parseTemplate({
        schemaVersion: 1,
        id: "extra.bad",
        kind: "extra",
        header: { type: "header", title: "{t.nope}", crumbs: [] },
        columns: [{ width: 1, blocks: [{ type: "lines", fill: true }] }],
      }),
    ).toThrow('Template "extra.bad": header.title uses the unknown placeholder {t.nope}');
  });

  it("accept every label key in a template title", () => {
    for (const key of LABEL_KEYS) {
      const spec = parseTemplate({
        schemaVersion: 1,
        id: "extra.ok",
        kind: "extra",
        header: { type: "header", title: `{t.${key}}`, crumbs: [] },
        columns: [{ width: 1, blocks: [{ type: "lines", fill: true }] }],
      });
      expect(spec.header.title).toBe(`{t.${key}}`);
    }
  });
});
