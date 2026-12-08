// The rules of the create dialog: what each preset means (weeks on either start day, month and year boundaries), which ranges
// are refused and with which message, that the page estimate is the page count of the planner that a run builds, which choices
// the dialog opens with, what a quick command uses, and what each control hands back.
import { describe, expect, it } from "vitest";
import { buildPlanner, MAX_EXTRA_PAGES } from "../core/model/builder";
import { addDays, diffDays, MAX_RANGE_DAYS, type ISODate, type WeekStart } from "../core/model/dates";
import { DEFAULT_EXTRA_PAGES, DEFAULT_SETTINGS, RANGE_PRESETS, type LastUsed, type PlanToPaperSettings } from "../settings";
import {
  applyChoice,
  buildRequest,
  checkDailyNotes,
  checkForm,
  describeForm,
  extraAfterOptions,
  extraCountOptions,
  extraKindOptions,
  initialForm,
  localDate,
  modeOptions,
  orientationOptions,
  presetLabel,
  presetOptions,
  presetRange,
  profileOptions,
  quickForm,
  rangeKindOf,
  runDailyNotes,
  templateSetOptions,
  toLastUsed,
  withPreset,
  type FormState,
} from "./create-form";

const MONDAY = "2026-12-07";
const SUNDAY = "2026-12-06";

const state = (overrides: Partial<FormState> = {}): FormState => ({ ...initialForm(DEFAULT_SETTINGS).state, ...overrides });
const withSettings = (overrides: Partial<PlanToPaperSettings>): PlanToPaperSettings => ({ ...DEFAULT_SETTINGS, ...overrides });
const custom = (customStart: string, customEnd: string): FormState => state({ rangePreset: "custom", customStart, customEnd });

describe("presetRange", () => {
  it("gives the week, the month and the year that contain today, and the next ones (weeks start on Monday)", () => {
    expect(presetRange("thisWeek", MONDAY, 1)).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(presetRange("nextWeek", MONDAY, 1)).toEqual({ start: "2026-12-14", end: "2026-12-20" });
    expect(presetRange("thisMonth", MONDAY, 1)).toEqual({ start: "2026-12-01", end: "2026-12-31" });
    expect(presetRange("nextMonth", MONDAY, 1)).toEqual({ start: "2027-01-01", end: "2027-01-31" });
    expect(presetRange("thisQuarter", MONDAY, 1)).toEqual({ start: "2026-10-01", end: "2026-12-31" });
    expect(presetRange("nextQuarter", MONDAY, 1)).toEqual({ start: "2027-01-01", end: "2027-03-31" });
    expect(presetRange("thisYear", MONDAY, 1)).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(presetRange("nextYear", MONDAY, 1)).toEqual({ start: "2027-01-01", end: "2027-12-31" });
  });

  it("gives the quarter that contains today and the next one, at every quarter boundary and over the end of the year", () => {
    expect(presetRange("thisQuarter", "2026-01-01", 1)).toEqual({ start: "2026-01-01", end: "2026-03-31" });
    expect(presetRange("thisQuarter", "2026-03-31", 1)).toEqual({ start: "2026-01-01", end: "2026-03-31" });
    expect(presetRange("nextQuarter", "2026-03-31", 1)).toEqual({ start: "2026-04-01", end: "2026-06-30" });
    expect(presetRange("thisQuarter", "2026-04-01", 1)).toEqual({ start: "2026-04-01", end: "2026-06-30" });
    expect(presetRange("nextQuarter", "2026-06-30", 1)).toEqual({ start: "2026-07-01", end: "2026-09-30" });
    expect(presetRange("nextQuarter", "2026-09-30", 1)).toEqual({ start: "2026-10-01", end: "2026-12-31" });
    expect(presetRange("thisQuarter", "2026-12-31", 1)).toEqual({ start: "2026-10-01", end: "2026-12-31" });
    expect(presetRange("nextQuarter", "2026-12-31", 1)).toEqual({ start: "2027-01-01", end: "2027-03-31" });
    expect(presetRange("nextQuarter", "2026-10-01", 1)).toEqual({ start: "2027-01-01", end: "2027-03-31" });
    // The first quarter has 29 days in February of a leap year.
    expect(presetRange("thisQuarter", "2028-02-29", 1)).toEqual({ start: "2028-01-01", end: "2028-03-31" });
    expect(presetRange("nextQuarter", "2027-12-31", 1)).toEqual({ start: "2028-01-01", end: "2028-03-31" });
    // The quarter does not depend on the week start.
    expect(presetRange("nextQuarter", MONDAY, 0)).toEqual(presetRange("nextQuarter", MONDAY, 1));
  });

  it("gives next month from the last day of a month, including a month that is shorter than the next one and the leap February", () => {
    expect(presetRange("nextMonth", "2026-01-31", 1)).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(presetRange("nextMonth", "2026-03-31", 1)).toEqual({ start: "2026-04-01", end: "2026-04-30" });
    expect(presetRange("nextMonth", "2026-05-31", 1)).toEqual({ start: "2026-06-01", end: "2026-06-30" });
    expect(presetRange("nextMonth", "2028-01-31", 1)).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(presetRange("nextMonth", "2026-04-30", 1)).toEqual({ start: "2026-05-01", end: "2026-05-31" });
  });

  it("gives next year from the first day of a year and from a leap year into an ordinary year", () => {
    expect(presetRange("nextYear", "2028-01-01", 1)).toEqual({ start: "2029-01-01", end: "2029-12-31" });
    expect(presetRange("thisYear", "2028-12-31", 1)).toEqual({ start: "2028-01-01", end: "2028-12-31" });
    expect(presetRange("nextYear", "2028-12-31", 1)).toEqual({ start: "2029-01-01", end: "2029-12-31" });
  });

  it("starts a week on Sunday when the week starts on Sunday", () => {
    expect(presetRange("thisWeek", MONDAY, 0)).toEqual({ start: "2026-12-06", end: "2026-12-12" });
    expect(presetRange("nextWeek", MONDAY, 0)).toEqual({ start: "2026-12-13", end: "2026-12-19" });
  });

  it("puts a Sunday in the week that started the Monday before, or in the week that starts on that Sunday", () => {
    expect(presetRange("thisWeek", SUNDAY, 1)).toEqual({ start: "2026-11-30", end: "2026-12-06" });
    expect(presetRange("nextWeek", SUNDAY, 1)).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(presetRange("thisWeek", SUNDAY, 0)).toEqual({ start: "2026-12-06", end: "2026-12-12" });
    expect(presetRange("nextWeek", SUNDAY, 0)).toEqual({ start: "2026-12-13", end: "2026-12-19" });
  });

  it("crosses the end of the year: a week over New Year, next month and next year from the last day of the year", () => {
    expect(presetRange("thisWeek", "2026-12-31", 1)).toEqual({ start: "2026-12-28", end: "2027-01-03" });
    expect(presetRange("nextWeek", "2026-12-31", 1)).toEqual({ start: "2027-01-04", end: "2027-01-10" });
    expect(presetRange("thisWeek", "2026-12-31", 0)).toEqual({ start: "2026-12-27", end: "2027-01-02" });
    expect(presetRange("nextMonth", "2026-12-31", 1)).toEqual({ start: "2027-01-01", end: "2027-01-31" });
    expect(presetRange("nextYear", "2026-12-31", 1)).toEqual({ start: "2027-01-01", end: "2027-12-31" });
    expect(presetRange("thisYear", "2027-01-01", 1)).toEqual({ start: "2027-01-01", end: "2027-12-31" });
    expect(presetRange("nextWeek", "2026-12-28", 1)).toEqual({ start: "2027-01-04", end: "2027-01-10" });
  });

  it("handles a leap year: February of 2028 has 29 days, the year has 366 days and is still accepted", () => {
    expect(presetRange("thisMonth", "2028-02-29", 1)).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(presetRange("nextMonth", "2028-02-29", 1)).toEqual({ start: "2028-03-01", end: "2028-03-31" });
    expect(presetRange("nextMonth", "2027-12-15", 1)).toEqual({ start: "2028-01-01", end: "2028-01-31" });
    expect(presetRange("nextYear", "2027-12-31", 1)).toEqual({ start: "2028-01-01", end: "2028-12-31" });
    const check = checkForm(state({ rangePreset: "nextYear" }), "2027-12-31", 1);
    expect(check.ok && diffDays(check.range.start, check.range.end) + 1).toBe(MAX_RANGE_DAYS);
  });

  it("is a valid range, in the limit of the model, for every preset on every fifth day of three years and both week starts", () => {
    for (let n = 0; n < 3 * 366; n += 5) {
      const today = addDays("2026-01-01", n);
      for (const weekStart of [0, 1] as const) {
        for (const preset of RANGE_PRESETS.filter((p) => p !== "custom")) {
          const check = checkForm(state({ rangePreset: preset }), today, weekStart);
          expect(check.ok, `${preset} on ${today}`).toBe(true);
        }
        // "This" holds today, and "next" starts the day after "this" ends, in every kind of range.
        for (const kind of ["Week", "Month", "Quarter", "Year"] as const) {
          const here = presetRange(`this${kind}` as "thisWeek", today, weekStart);
          const next = presetRange(`next${kind}` as "nextWeek", today, weekStart);
          expect(here.start <= today && today <= here.end, `this${kind} holds ${today}`).toBe(true);
          expect(next.start, `next${kind} after ${today}`).toBe(addDays(here.end, 1));
        }
      }
    }
  });
});

describe("presetLabel and presetOptions", () => {
  it("name the presets, and the years by their number", () => {
    expect(presetOptions(MONDAY)).toEqual([
      { value: "thisWeek", label: "This week" },
      { value: "nextWeek", label: "Next week" },
      { value: "thisMonth", label: "This month" },
      { value: "nextMonth", label: "Next month" },
      { value: "thisQuarter", label: "This quarter" },
      { value: "nextQuarter", label: "Next quarter" },
      { value: "thisYear", label: "Year 2026" },
      { value: "nextYear", label: "Year 2027" },
      { value: "custom", label: "Custom" },
    ]);
    expect(presetLabel("nextYear", "2026-12-31")).toBe("Year 2027");
    expect(presetLabel("thisYear", "2027-01-01")).toBe("Year 2027");
    expect(presetLabel("thisQuarter", "2027-01-01")).toBe("This quarter");
    expect(presetLabel("nextQuarter", "2027-01-01")).toBe("Next quarter");
  });
});

describe("checkForm", () => {
  it("accepts a preset, with its range and the page count", () => {
    const check = checkForm(state(), MONDAY, 1);
    expect(check).toEqual({ ok: true, range: { start: "2026-12-07", end: "2026-12-13" }, pages: 1 + 1 + 1 + 7 });
  });

  it("accepts a custom range of one day up to the longest the model allows", () => {
    expect(checkForm(custom("2027-01-04", "2027-01-04"), MONDAY, 1)).toMatchObject({ ok: true, range: { start: "2027-01-04", end: "2027-01-04" } });
    expect(checkForm(custom("2027-01-01", "2027-12-31"), MONDAY, 1).ok).toBe(true);
    expect(checkForm(custom("2028-01-01", "2028-12-31"), MONDAY, 1).ok).toBe(true);
    expect(checkForm(custom(" 2027-01-04 ", "2027-01-10 "), MONDAY, 1)).toMatchObject({ ok: true, range: { start: "2027-01-04", end: "2027-01-10" } });
  });

  it("refuses a start that is not a date, and says which field and what to type", () => {
    for (const bad of ["", "soon", "2027-02-30", "2027-1-4", "27-01-04", "2027/01/04", "20270-01-01", "0999-01-01", "2027-13-01"]) {
      expect(checkForm(custom(bad, "2027-01-10"), MONDAY, 1), bad).toEqual({
        ok: false,
        field: "start",
        message: "Enter the start date as year-month-day, for example 2027-01-04.",
      });
    }
  });

  it("refuses an end that is not a date", () => {
    for (const bad of ["", "later", "2027-04-31", "2027-01-1"]) {
      expect(checkForm(custom("2027-01-04", bad), MONDAY, 1), bad).toEqual({
        ok: false,
        field: "end",
        message: "Enter the end date as year-month-day, for example 2027-01-10.",
      });
    }
  });

  it("refuses an end before the start", () => {
    expect(checkForm(custom("2027-01-10", "2027-01-09"), MONDAY, 1)).toEqual({ ok: false, field: "end", message: "The end date is before the start date." });
    expect(checkForm(custom("2027-01-01", "2026-12-31"), MONDAY, 1)).toMatchObject({ ok: false, field: "end" });
  });

  it("refuses a range longer than the model's limit of 366 days, with the number of days of the range", () => {
    expect(checkForm(custom("2027-01-01", "2028-01-02"), MONDAY, 1)).toEqual({
      ok: false,
      field: "range",
      message: "A planner covers at most 366 days. This range is 367 days.",
    });
    expect(checkForm(custom("2027-01-01", "2029-01-01"), MONDAY, 1)).toMatchObject({ ok: false, field: "range", message: expect.stringContaining("732 days") as string });
    // One day more than a leap year, and the first day that fits.
    expect(checkForm(custom("2028-01-01", "2029-01-01"), MONDAY, 1).ok).toBe(false);
    expect(checkForm(custom("2028-01-01", "2028-12-31"), MONDAY, 1).ok).toBe(true);
  });

  it("checks the dates in the order start, end, order, length, so that one message shows at a time", () => {
    expect(checkForm(custom("", ""), MONDAY, 1)).toMatchObject({ field: "start" });
    expect(checkForm(custom("2027-01-04", ""), MONDAY, 1)).toMatchObject({ field: "end" });
  });

  it("accepts the quarter presets, with the range of the quarter", () => {
    expect(checkForm(state({ rangePreset: "thisQuarter" }), "2026-12-31", 1)).toMatchObject({ ok: true, range: { start: "2026-10-01", end: "2026-12-31" } });
    expect(checkForm(state({ rangePreset: "nextQuarter" }), "2026-12-31", 1)).toMatchObject({ ok: true, range: { start: "2027-01-01", end: "2027-03-31" } });
  });

  it("ignores the custom dates when a preset is chosen, whatever they hold", () => {
    expect(checkForm(state({ rangePreset: "thisMonth", customStart: "nonsense", customEnd: "" }), MONDAY, 1)).toMatchObject({ ok: true, range: { start: "2026-12-01" } });
  });
});

describe("the page estimate", () => {
  const settings = DEFAULT_SETTINGS;
  const cases: { name: string; form: FormState; today: ISODate; weekStart: WeekStart }[] = [
    { name: "this week", form: state(), today: MONDAY, weekStart: 1 },
    { name: "this week, Sunday start", form: state(), today: SUNDAY, weekStart: 0 },
    { name: "next quarter, across New Year", form: state({ rangePreset: "nextQuarter" }), today: "2026-12-31", weekStart: 1 },
    { name: "this quarter with dotted pages after each week, Sunday start", form: state({ rangePreset: "thisQuarter", extraPages: { kind: "dotted", after: "week", count: 3 } }), today: MONDAY, weekStart: 0 },
    { name: "next month with grid pages after each day", form: state({ rangePreset: "nextMonth", extraPages: { kind: "grid", after: "day", count: 2 } }), today: MONDAY, weekStart: 1 },
    { name: "a year with a lined page after each week", form: state({ rangePreset: "nextYear", extraPages: { kind: "lined", after: "week", count: 1 } }), today: MONDAY, weekStart: 0 },
    { name: "a year with ten dotted pages after each day", form: state({ rangePreset: "thisYear", profile: "eink-10in-3x4", extraPages: { kind: "dotted", after: "day", count: MAX_EXTRA_PAGES } }), today: MONDAY, weekStart: 1 },
    { name: "a custom range across New Year", form: custom("2026-12-20", "2027-01-20"), today: MONDAY, weekStart: 1 },
    { name: "a custom single day", form: custom("2027-03-14", "2027-03-14"), today: MONDAY, weekStart: 0 },
  ];
  it.each(cases)("is the page count of the planner that a run builds: $name", ({ form, today, weekStart }) => {
    const check = checkForm(form, today, weekStart);
    if (!check.ok) throw new Error(check.message);
    const model = buildPlanner(buildRequest(form, check.range, withSettings({ calendar: { ...settings.calendar, weekStart } }), "Vault"));
    expect(check.pages).toBe(model.pages.length);
  });

  it("is a year of 431 pages with no extra pages and Monday weeks (1 + 12 + 53 + 365)", () => {
    expect(checkForm(state({ rangePreset: "nextYear" }), MONDAY, 1)).toMatchObject({ ok: true, pages: 431 });
  });

  it("is shown as \"~N pages\", and not shown when the range cannot be used", () => {
    expect(describeForm(state({ rangePreset: "nextYear" }), MONDAY, 1).estimate).toBe("~431 pages");
    expect(describeForm(custom("x", "y"), MONDAY, 1)).toMatchObject({ estimate: "", summary: "" });
  });
});

const DAILY_PATHS = ["Daily/2026-12-01.md", "Daily/2026-12-08.md", "Daily/2026-12-09.md", "Daily/2026-12-09.txt", "Daily/archive/2026-12-10.md", "Ideas/2026-12-10.md"];
const prefilled = (folder: string, dateFormat = "YYYY-MM-DD", more: Partial<FormState> = {}): FormState => state({ mode: "prefilled", dailyNotes: { folder, dateFormat }, ...more });

describe("checkForm for a prefilled planner", () => {
  it("accepts the folder and the date format of the settings, and the vault root", () => {
    expect(checkForm(prefilled("Daily"), MONDAY, 1).ok).toBe(true);
    expect(checkForm(prefilled(""), MONDAY, 1).ok).toBe(true);
    expect(checkForm(prefilled("Journal/2026/", "YYYY/MM/DD"), MONDAY, 1).ok).toBe(true);
  });

  it("refuses a folder that the settings tab refuses, with its message, and names the field", () => {
    for (const bad of ["../Outside", "a/./b", ".hidden", "Daily/.obsidian", "ends with a dot.", "a:b", "x".repeat(201)]) {
      const check = checkForm(prefilled(bad), MONDAY, 1);
      expect(check.ok, bad).toBe(false);
      expect(check, bad).toMatchObject({ field: "folder" });
      expect(check.ok ? "" : check.message, bad).not.toBe("");
    }
    expect(checkForm(prefilled("a:b"), MONDAY, 1)).toEqual({ ok: false, field: "folder", message: "The character : cannot be used in a folder name." });
  });

  it("refuses a date format that the settings tab refuses, with its message, and names the field", () => {
    expect(checkForm(prefilled("Daily", ""), MONDAY, 1)).toEqual({ ok: false, field: "dateFormat", message: "Enter a date format." });
    for (const bad of ["HH:mm", "Do MMMM", "ww", "YYYY-MM", "[unclosed", "YYYY-M1D"]) {
      expect(checkForm(prefilled("Daily", bad), MONDAY, 1), bad).toMatchObject({ ok: false, field: "dateFormat" });
    }
  });

  it("does not look at the folder or the format in Blank mode, so the same text is no reason to refuse", () => {
    expect(checkForm(state({ mode: "blank", dailyNotes: { folder: "../Outside", dateFormat: "HH:mm" } }), MONDAY, 1).ok).toBe(true);
  });

  it("reports the range first when both the range and a row are wrong, and the folder before the format", () => {
    expect(checkForm(prefilled("../x", "HH:mm", { rangePreset: "custom", customStart: "soon", customEnd: "2027-01-10" }), MONDAY, 1)).toMatchObject({ field: "start" });
    expect(checkForm(prefilled("../x", "HH:mm"), MONDAY, 1)).toMatchObject({ field: "folder" });
  });

  it("checks each value on its own with the validators of the settings, and gives the tidied value", () => {
    const check = checkDailyNotes({ folder: " Daily//2026/ ", dateFormat: " YYYY-MM-DD " });
    expect(check.folder).toEqual({ ok: true, value: "Daily/2026" });
    expect(check.dateFormat).toEqual({ ok: true, value: "YYYY-MM-DD" });
    expect(checkDailyNotes({ folder: "..", dateFormat: "" })).toMatchObject({ folder: { ok: false }, dateFormat: { ok: false } });
  });
});

describe("describeForm", () => {
  it("says the range in words, with the weekdays (the first day of a Sunday week is a Sunday)", () => {
    expect(describeForm(state(), MONDAY, 0).summary).toBe("Sunday, 6 December 2026 to Saturday, 12 December 2026");
    expect(describeForm(state(), MONDAY, 1).summary).toBe("Monday, 7 December 2026 to Sunday, 13 December 2026");
  });

  it("shows the date inputs only for Custom, and the extra page options only when there are extra pages", () => {
    expect(describeForm(state(), MONDAY, 1)).toMatchObject({ showCustom: false, showExtraDetail: false });
    expect(describeForm(custom("2027-01-04", "2027-01-10"), MONDAY, 1)).toMatchObject({ showCustom: true });
    expect(describeForm(state({ extraPages: { kind: "grid", after: "week", count: 1 } }), MONDAY, 1)).toMatchObject({ showExtraDetail: true });
  });

  it("shows the folder and format rows only in Prefilled mode", () => {
    expect(describeForm(state(), MONDAY, 1).showDailyNotes).toBe(false);
    expect(describeForm(prefilled("Daily"), MONDAY, 1).showDailyNotes).toBe(true);
  });

  it("gives the message of a folder or format that cannot be used in Prefilled mode only, whatever the range says", () => {
    const bad = prefilled("../x", "HH:mm", { rangePreset: "custom", customStart: "soon", customEnd: "" });
    const view = describeForm(bad, MONDAY, 1);
    expect(view.folderError).not.toBe("");
    expect(view.dateFormatError).not.toBe("");
    expect(view.check).toMatchObject({ ok: false, field: "start" });
    const blank = describeForm({ ...bad, mode: "blank" }, MONDAY, 1);
    expect(blank.folderError).toBe("");
    expect(blank.dateFormatError).toBe("");
    expect(describeForm(prefilled("Daily"), MONDAY, 1)).toMatchObject({ folderError: "", dateFormatError: "" });
  });

  it("says nothing about the vault without a context", () => {
    expect(describeForm(prefilled("Journal"), MONDAY, 1)).toMatchObject({ found: "", warning: "", privacy: "" });
  });

  describe("with the paths of the vault", () => {
    const view = (form: FormState, paths: readonly string[] = DAILY_PATHS, linkEnabled = false, today = MONDAY) => describeForm(form, today, 1, { paths, linkEnabled });

    it("counts the daily notes of the range, by the folder and format of the dialog, in the singular and the plural", () => {
      // The week of Monday the 7th holds the daily notes of the 8th and the 9th; the .txt file and the one in a subfolder are not daily notes.
      expect(view(prefilled("Daily")).found).toBe("Found 2 daily notes in range.");
      expect(view(prefilled("Daily", "YYYY-MM-DD", { rangePreset: "custom", customStart: "2026-12-08", customEnd: "2026-12-08" })).found).toBe("Found 1 daily note in range.");
      expect(view(prefilled("Daily", "YYYY-MM-DD", { rangePreset: "custom", customStart: "2026-12-02", customEnd: "2026-12-07" })).found).toBe("Found 0 daily notes in range.");
      expect(view(prefilled("Daily", "YYYY-MM-DD", { rangePreset: "thisMonth" })).found).toBe("Found 3 daily notes in range.");
    });

    it("counts with the typed folder and format after they are tidied, and with other settings than the ones of the plugin", () => {
      expect(view(prefilled(" Daily/ ", " YYYY-MM-DD ")).found).toBe("Found 2 daily notes in range.");
      expect(view(prefilled("Ideas", "YYYY-MM-DD", { rangePreset: "custom", customStart: "2026-12-10", customEnd: "2026-12-10" })).found).toBe("Found 1 daily note in range.");
      // A folder in the format puts the note in subfolders of the folder, and only there.
      expect(view(prefilled("Daily", "[archive]/YYYY-MM-DD", { rangePreset: "custom", customStart: "2026-12-10", customEnd: "2026-12-10" })).found).toBe("Found 1 daily note in range.");
    });

    it("gives no count in Blank mode, for a range that cannot be used, or for a folder or format that cannot be used", () => {
      expect(view(state({ dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" } })).found).toBe("");
      expect(view(prefilled("Daily", "YYYY-MM-DD", { rangePreset: "custom", customStart: "x", customEnd: "y" })).found).toBe("");
      expect(view(prefilled("../Daily")).found).toBe("");
      expect(view(prefilled("Daily", "HH")).found).toBe("");
    });

    it("warns when no file of the whole vault is a daily note of the folder and format, and names them", () => {
      expect(view(prefilled("Journal")).warning).toBe("No daily notes found in Journal with the format YYYY-MM-DD.");
      expect(view(prefilled("Daily", "DD.MM.YYYY")).warning).toBe("No daily notes found in Daily with the format DD.MM.YYYY.");
      expect(view(prefilled("Journal"), []).warning).toBe("No daily notes found in Journal with the format YYYY-MM-DD.");
    });

    it("has the vault-root variant of the warning for an empty folder, and for a root with only notes in folders", () => {
      expect(view(prefilled("")).warning).toBe("No daily notes found in the vault root with the format YYYY-MM-DD.");
      expect(view(prefilled(""), ["2026-12-08.md"]).warning).toBe("");
    });

    it("does not warn when some file matches, even if the range has no daily note (a range in the future or the past)", () => {
      for (const range of [{ rangePreset: "nextYear" }, { rangePreset: "custom", customStart: "2001-01-01", customEnd: "2001-01-07" }, { rangePreset: "thisMonth" }] as const) {
        const described = view(prefilled("Daily", "YYYY-MM-DD", { ...range }));
        expect(described.warning, range.rangePreset).toBe("");
      }
      expect(view(prefilled("Daily", "YYYY-MM-DD", { rangePreset: "nextYear" })).found).toBe("Found 0 daily notes in range.");
    });

    it("does not warn in Blank mode, and not for a value that cannot be used (its own message says why)", () => {
      expect(view(state({ dailyNotes: { folder: "Journal", dateFormat: "YYYY-MM-DD" } })).warning).toBe("");
      expect(view(prefilled("../Journal")).warning).toBe("");
      expect(view(prefilled("Journal", "")).warning).toBe("");
    });

    it("warns even when the range cannot be used: the warning is about the vault", () => {
      expect(view(prefilled("Journal", "YYYY-MM-DD", { rangePreset: "custom", customStart: "x", customEnd: "y" })).warning).not.toBe("");
    });

    it("states the privacy of the links in both modes while the link is on, and in neither when it is off", () => {
      const sentence =
        'The links to daily notes put the name of this vault and the paths of the notes in the PDF. To leave them out, turn off "Link to the daily note" in the settings.';
      expect(view(state(), DAILY_PATHS, true).privacy).toBe(sentence);
      expect(view(prefilled("Daily"), DAILY_PATHS, true).privacy).toBe(sentence);
      expect(view(state(), DAILY_PATHS, false).privacy).toBe("");
      expect(view(prefilled("Daily"), DAILY_PATHS, false).privacy).toBe("");
      // Also for a range or a row that cannot be used: it is a statement about the PDF, not about the range.
      expect(view(prefilled("../x", "HH"), DAILY_PATHS, true).privacy).toBe(sentence);
    });
  });
});

describe("the choices the dialog opens with", () => {
  it("are the defaults on first use, with the page size, orientation and hand of the settings, and say so", () => {
    const settings = withSettings({ page: { ...DEFAULT_SETTINGS.page, profile: "eink-10in-3x4", orientation: "landscape", leftHanded: true } });
    expect(initialForm(settings)).toEqual({
      usingDefaults: true,
      state: {
        rangePreset: "thisWeek",
        customStart: "",
        customEnd: "",
        templateSet: "standard",
        profile: "eink-10in-3x4",
        orientation: "landscape",
        leftHanded: true,
        extraPages: { kind: "lined", after: "day", count: 0 },
        mode: "blank",
        dailyNotes: { folder: "", dateFormat: "YYYY-MM-DD" },
      },
    });
  });

  it("hold the folder and the date format of the settings for the daily notes, with and without last used choices", () => {
    const settings = withSettings({ dailyNotes: { folder: "Journal", dateFormat: "YYYY/MM/DD" } });
    expect(initialForm(settings).state.dailyNotes).toEqual({ folder: "Journal", dateFormat: "YYYY/MM/DD" });
    expect(initialForm({ ...settings, lastUsed: state() }).state.dailyNotes).toEqual({ folder: "Journal", dateFormat: "YYYY/MM/DD" });
    expect(initialForm(settings).state.dailyNotes).not.toBe(settings.dailyNotes);
  });

  const last: LastUsed = {
    rangePreset: "nextYear",
    customStart: "2027-02-01",
    customEnd: "2027-02-28",
    templateSet: "standard",
    profile: "a4",
    orientation: "landscape",
    leftHanded: true,
    extraPages: { kind: "dotted", after: "week", count: 3 },
    mode: "prefilled",
  };

  it("are the last used ones when there are some, whatever the settings say now, and do not say \"default\"", () => {
    const opened = initialForm(withSettings({ lastUsed: last }));
    expect(opened.usingDefaults).toBe(false);
    expect(opened.state).toEqual({ ...last, dailyNotes: { folder: "", dateFormat: "YYYY-MM-DD" } });
  });

  it("are copies: changing them leaves the settings and the defaults alone", () => {
    const settings = withSettings({ lastUsed: last });
    const opened = initialForm(settings).state;
    expect(opened.extraPages).not.toBe(last.extraPages);
    expect(Object.isFrozen(opened.extraPages)).toBe(false);
    const first = initialForm(DEFAULT_SETTINGS).state;
    expect(first.extraPages).not.toBe(DEFAULT_EXTRA_PAGES);
    expect(first.extraPages).toEqual(DEFAULT_EXTRA_PAGES);
  });
});

describe("quickForm (the quick commands)", () => {
  const last: LastUsed = { ...initialForm(DEFAULT_SETTINGS).state, rangePreset: "nextYear", profile: "letter", extraPages: { kind: "grid", after: "day", count: 1 }, leftHanded: true };

  it("keeps the last used choices and replaces only the range", () => {
    const quick = quickForm(withSettings({ lastUsed: last }), "nextWeek");
    expect(quick.usingDefaults).toBe(false);
    expect(quick.state).toEqual({ ...last, rangePreset: "nextWeek" });
    expect(quickForm(withSettings({ lastUsed: last }), "thisWeek").state.rangePreset).toBe("thisWeek");
  });

  it("uses the defaults when nothing was saved, and says so", () => {
    const quick = quickForm(DEFAULT_SETTINGS, "thisWeek");
    expect(quick.usingDefaults).toBe(true);
    expect(quick.state).toEqual(initialForm(DEFAULT_SETTINGS).state);
  });

  it("gives this week or next week by the week start of the settings (Sunday supported)", () => {
    const settings = withSettings({ calendar: { weekStart: 0, weekNumbers: true } });
    const check = (week: "thisWeek" | "nextWeek") => checkForm(quickForm(settings, week).state, MONDAY, settings.calendar.weekStart);
    expect(check("thisWeek")).toMatchObject({ ok: true, range: { start: "2026-12-06", end: "2026-12-12" } });
    expect(check("nextWeek")).toMatchObject({ ok: true, range: { start: "2026-12-13", end: "2026-12-19" } });
  });

  it("is a valid week even when the last used choice was a custom range that is no longer valid", () => {
    const stale = quickForm(withSettings({ lastUsed: { ...last, rangePreset: "custom", customStart: "", customEnd: "" } }), "thisWeek");
    expect(checkForm(stale.state, MONDAY, 1).ok).toBe(true);
  });
});

describe("withPreset", () => {
  it("starts the custom dates at the range that was showing, the first time Custom is chosen", () => {
    expect(withPreset(state(), "custom", MONDAY, 1)).toMatchObject({ rangePreset: "custom", customStart: "2026-12-07", customEnd: "2026-12-13" });
    expect(withPreset(state({ rangePreset: "nextMonth" }), "custom", MONDAY, 1)).toMatchObject({ customStart: "2027-01-01", customEnd: "2027-01-31" });
  });

  it("keeps dates that were typed before, and does not touch them for another preset", () => {
    const typed = state({ customStart: "2027-05-01", customEnd: "2027-05-09" });
    expect(withPreset(typed, "custom", MONDAY, 1)).toMatchObject({ customStart: "2027-05-01", customEnd: "2027-05-09" });
    expect(withPreset(typed, "thisYear", MONDAY, 1)).toEqual({ ...typed, rangePreset: "thisYear" });
  });

  it("does not replace the dates when Custom is chosen again", () => {
    const again = custom("", "");
    expect(withPreset(again, "custom", MONDAY, 1)).toEqual(again);
  });
});

describe("toLastUsed", () => {
  it("keeps real dates, trimmed, and leaves out what is not a date", () => {
    expect(toLastUsed(custom(" 2027-01-04", "2027-01-10"))).toMatchObject({ rangePreset: "custom", customStart: "2027-01-04", customEnd: "2027-01-10" });
    expect(toLastUsed(custom("2027-02-30", "soon"))).toMatchObject({ customStart: "", customEnd: "" });
  });

  it("copies the extra pages", () => {
    const form = state();
    expect(toLastUsed(form).extraPages).not.toBe(form.extraPages);
  });

  it("does not hold the folder and format of the daily notes: they are saved as the settings, not as a last used choice", () => {
    const saved = toLastUsed(prefilled("Journal", "YYYY/MM/DD"));
    expect(Object.keys(saved).sort()).toEqual(["customEnd", "customStart", "extraPages", "leftHanded", "mode", "orientation", "profile", "rangePreset", "templateSet"]);
    expect(saved).not.toHaveProperty("dailyNotes");
  });
});

describe("the mode of the quick commands and of Generate", () => {
  it("is kept by quickForm and by toLastUsed, so that the quick commands use the last used mode", () => {
    const settings = withSettings({ lastUsed: { ...state({ mode: "prefilled" }), rangePreset: "thisMonth" } });
    expect(quickForm(settings, "thisWeek").state.mode).toBe("prefilled");
    expect(quickForm(settings, "nextWeek").state).toEqual({ ...settings.lastUsed, rangePreset: "nextWeek" });
    expect(toLastUsed(state({ mode: "prefilled" })).mode).toBe("prefilled");
  });
});

describe("buildRequest", () => {
  const settings = withSettings({
    calendar: { weekStart: 0, weekNumbers: true },
    dailyNotes: { folder: "Journal", dateFormat: "YYYY-MM-DD" },
    prefill: { ...DEFAULT_SETTINGS.prefill, dailyNoteLink: true },
    page: { profile: "a5", orientation: "portrait", leftHanded: false, schedule: { startHour: 8, endHour: 20 } },
  });
  const form = state({ profile: "eink-10in-3x4", orientation: "landscape", leftHanded: true, extraPages: { kind: "grid", after: "week", count: 2 } });
  const request = buildRequest(form, { start: "2027-01-03", end: "2027-01-09" }, settings, "My Vault");

  it("has the mode of the choices: blank on first use, prefilled when that was the last choice", () => {
    expect(request.mode).toBe("blank");
    expect(buildRequest(state({ mode: "prefilled" }), { start: "2027-01-03", end: "2027-01-09" }, settings, "V").mode).toBe("prefilled");
    expect(buildRequest(state({ mode: "blank" }), { start: "2027-01-03", end: "2027-01-09" }, settings, "V").mode).toBe("blank");
  });

  it("is a planner for the range, with the choices of the dialog and the calendar and schedule of the settings", () => {
    expect(request).toMatchObject({
      range: { start: "2027-01-03", end: "2027-01-09" },
      templateSet: "standard",
      profile: "eink-10in-3x4",
      orientation: "landscape",
      leftHanded: true,
      mode: "blank",
      locale: "en",
      weekStart: 0,
      extraPages: { kind: "grid", after: "week", count: 2 },
      schedule: { startHour: 8, endHour: 20 },
    });
  });

  it("links each day to its daily note, by the folder and format of the settings, in this vault", () => {
    expect(request.dailyNoteLink.enabled).toBe(true);
    expect(request.dailyNoteLink.vault).toBe("My Vault");
    expect(request.dailyNoteLink.pathFor("2027-01-04")).toBe("Journal/2027-01-04.md");
  });

  it("follows the setting that turns the daily-note link off", () => {
    const off = buildRequest(form, { start: "2027-01-03", end: "2027-01-09" }, withSettings({ prefill: { ...DEFAULT_SETTINGS.prefill, dailyNoteLink: false } }), "V");
    expect(off.dailyNoteLink.enabled).toBe(false);
  });

  it("is a request that the model builds", () => {
    expect(buildPlanner(request).pages.length).toBe(1 + 1 + 1 + 7 + 2);
  });

  it("does not share the extra pages object with the choices", () => {
    expect(request.extraPages).not.toBe(form.extraPages);
  });

  describe("the daily-note link of a prefilled planner", () => {
    const week = { start: "2027-01-03", end: "2027-01-09" };

    it("points at the folder and format of the dialog, tidied, and not at those of the settings", () => {
      const made = buildRequest(prefilled(" Notes/Days/ ", "DD.MM.YYYY"), week, settings, "V");
      expect(made.dailyNoteLink.pathFor("2027-01-04")).toBe("Notes/Days/04.01.2027.md");
      const root = buildRequest(prefilled("", "YYYY/MM/DD"), week, settings, "V");
      expect(root.dailyNoteLink.pathFor("2027-01-04")).toBe("2027/01/04.md");
    });

    it("falls back to the settings for a value that is not valid (checkForm refuses it first)", () => {
      const made = buildRequest(prefilled("../x", "HH:mm"), week, settings, "V");
      expect(made.dailyNoteLink.pathFor("2027-01-04")).toBe("Journal/2027-01-04.md");
    });
  });

  it("links a blank planner to the daily notes of the settings, whatever the hidden rows of the dialog hold", () => {
    const made = buildRequest(state({ mode: "blank", dailyNotes: { folder: "Typed", dateFormat: "YYYY" } }), { start: "2027-01-03", end: "2027-01-09" }, settings, "V");
    expect(made.dailyNoteLink.pathFor("2027-01-04")).toBe("Journal/2027-01-04.md");
  });
});

describe("runDailyNotes", () => {
  const settings = withSettings({ dailyNotes: { folder: "Journal", dateFormat: "YYYY-MM-DD" } });

  it("is the validated folder and format of the dialog for a prefilled planner, and those of the settings for a blank one", () => {
    expect(runDailyNotes(prefilled(" Notes// ", " DD-MM-YYYY"), settings)).toEqual({ folder: "Notes", dateFormat: "DD-MM-YYYY" });
    expect(runDailyNotes(state({ dailyNotes: { folder: "Notes", dateFormat: "DD-MM-YYYY" } }), settings)).toEqual({ folder: "Journal", dateFormat: "YYYY-MM-DD" });
  });

  it("takes the value of the settings for each one that is not valid", () => {
    expect(runDailyNotes(prefilled("../x", "DD-MM-YYYY"), settings)).toEqual({ folder: "Journal", dateFormat: "DD-MM-YYYY" });
    expect(runDailyNotes(prefilled("Notes", "HH"), settings)).toEqual({ folder: "Notes", dateFormat: "YYYY-MM-DD" });
  });
});

describe("rangeKindOf", () => {
  it("names a whole week, month, quarter or year, and anything else custom", () => {
    expect(rangeKindOf({ start: "2026-12-07", end: "2026-12-13" }, 1)).toBe("week");
    expect(rangeKindOf({ start: "2026-12-06", end: "2026-12-12" }, 0)).toBe("week");
    expect(rangeKindOf({ start: "2026-12-06", end: "2026-12-12" }, 1)).toBe("custom");
    expect(rangeKindOf({ start: "2026-12-01", end: "2026-12-31" }, 1)).toBe("month");
    expect(rangeKindOf({ start: "2028-02-01", end: "2028-02-29" }, 1)).toBe("month");
    expect(rangeKindOf({ start: "2026-10-01", end: "2026-12-31" }, 1)).toBe("quarter");
    expect(rangeKindOf({ start: "2027-01-01", end: "2027-12-31" }, 1)).toBe("year");
    expect(rangeKindOf({ start: "2028-01-01", end: "2028-12-31" }, 1)).toBe("year");
    expect(rangeKindOf({ start: "2027-01-02", end: "2027-12-31" }, 1)).toBe("custom");
    expect(rangeKindOf({ start: "2027-01-04", end: "2027-01-04" }, 1)).toBe("custom");
  });

  it("names every preset by its kind", () => {
    const kinds = { thisWeek: "week", nextWeek: "week", thisMonth: "month", nextMonth: "month", thisQuarter: "quarter", nextQuarter: "quarter", thisYear: "year", nextYear: "year" } as const;
    for (const [preset, kind] of Object.entries(kinds)) {
      expect(rangeKindOf(presetRange(preset as keyof typeof kinds, MONDAY, 1), 1), preset).toBe(kind);
      expect(rangeKindOf(presetRange(preset as keyof typeof kinds, MONDAY, 0), 0), preset).toBe(kind);
    }
  });
});

describe("localDate", () => {
  it("is the date on the clock of the computer", () => {
    expect(localDate(new Date(2026, 11, 7, 0, 0, 0))).toBe("2026-12-07");
    expect(localDate(new Date(2026, 11, 31, 23, 59, 59))).toBe("2026-12-31");
    expect(localDate(new Date(2027, 0, 1, 0, 0, 1))).toBe("2027-01-01");
    expect(localDate(new Date(2028, 1, 29, 12))).toBe("2028-02-29");
  });
});

describe("the options of the controls", () => {
  it("list the profiles by name, the orientations, the template sets and the extra page choices", () => {
    expect(profileOptions().map((o) => o.value)).toEqual(["a4", "a5", "letter", "eink-10in-3x4"]);
    expect(profileOptions()[3]?.label).toBe("E-ink 10 in, 3:4");
    expect(orientationOptions()).toEqual([
      { value: "portrait", label: "Portrait" },
      { value: "landscape", label: "Landscape" },
    ]);
    expect(templateSetOptions()).toEqual([{ value: "standard", label: "Standard" }]);
    expect(extraKindOptions().map((o) => o.label)).toEqual(["Lined", "Dotted", "Grid"]);
    expect(extraAfterOptions()).toEqual([
      { value: "day", label: "After each day" },
      { value: "week", label: "After each week" },
    ]);
    const counts = extraCountOptions();
    expect(counts).toHaveLength(MAX_EXTRA_PAGES + 1);
    expect(counts[0]).toEqual({ value: "0", label: "None" });
    expect(counts[10]).toEqual({ value: "10", label: "10" });
  });
});

describe("the mode options", () => {
  it("are Blank and Prefilled", () => {
    expect(modeOptions()).toEqual([
      { value: "blank", label: "Blank" },
      { value: "prefilled", label: "Prefilled" },
    ]);
  });
});

describe("applyChoice", () => {
  const base = state();
  const apply = (field: Parameters<typeof applyChoice>[1], value: string, from: FormState = base) => applyChoice(from, field, value, MONDAY, 1);

  it("applies what each control hands back", () => {
    expect(apply("preset", "nextMonth").rangePreset).toBe("nextMonth");
    expect(apply("start", "2027-02-01").customStart).toBe("2027-02-01");
    expect(apply("end", "2027-02-09").customEnd).toBe("2027-02-09");
    expect(apply("profile", "letter").profile).toBe("letter");
    expect(apply("orientation", "landscape").orientation).toBe("landscape");
    expect(apply("templateSet", "standard").templateSet).toBe("standard");
    expect(apply("extraCount", "4").extraPages).toEqual({ kind: "lined", after: "day", count: 4 });
    expect(apply("extraKind", "grid").extraPages.kind).toBe("grid");
    expect(apply("extraAfter", "week").extraPages.after).toBe("week");
    expect(apply("mode", "prefilled").mode).toBe("prefilled");
    expect(apply("mode", "blank", state({ mode: "prefilled" })).mode).toBe("blank");
  });

  it("takes the folder and the date format as typed, keeps the other one, and does not touch the choices it is given", () => {
    const typed = apply("dailyFolder", " Journal/ ");
    expect(typed.dailyNotes).toEqual({ folder: " Journal/ ", dateFormat: "YYYY-MM-DD" });
    expect(apply("dailyFormat", "HH:mm", typed).dailyNotes).toEqual({ folder: " Journal/ ", dateFormat: "HH:mm" });
    expect(base.dailyNotes).toEqual({ folder: "", dateFormat: "YYYY-MM-DD" });
  });

  it("takes the two dates as typed, valid or not", () => {
    expect(apply("start", "2027-02-3").customStart).toBe("2027-02-3");
    expect(checkForm(apply("start", "2027-02-3", custom("", "2027-03-01")), MONDAY, 1)).toMatchObject({ ok: false, field: "start" });
  });

  it("leaves the choices alone for a value that no control offers", () => {
    for (const [field, value] of [
      ["preset", "lastDecade"],
      ["profile", "a0"],
      ["orientation", "diagonal"],
      ["templateSet", "fancy"],
      ["extraCount", "11"],
      ["extraCount", "-1"],
      ["extraCount", "1.5"],
      ["extraKind", "stars"],
      ["extraAfter", "month"],
      ["profile", "constructor"],
      ["mode", "both"],
      ["mode", ""],
    ] as const) {
      expect(apply(field, value), `${field} ${value}`).toBe(base);
    }
  });

  it("does not change the choices it is given", () => {
    const frozen = Object.freeze({ ...base, extraPages: Object.freeze({ ...base.extraPages }) });
    expect(() => apply("extraCount", "2", frozen)).not.toThrow();
    expect(frozen.extraPages.count).toBe(0);
  });
});
