// Which notes are daily notes: the folder and the date format of the settings, and the count of the range.
import { describe, expect, it } from "vitest";
import { countDailyNotes, dailyNoteDate, hasAnyDailyNote, inRange } from "./daily-notes";

const DEFAULTS = { folder: "", dateFormat: "YYYY-MM-DD" };
const IN_DAILY = { folder: "Daily", dateFormat: "YYYY-MM-DD" };

describe("dailyNoteDate", () => {
  it("reads the day of a note in the vault root when the folder is empty", () => {
    expect(dailyNoteDate("2026-12-05.md", DEFAULTS)).toBe("2026-12-05");
  });

  it("with an empty folder, a note in a folder is not a daily note of a format without a slash", () => {
    expect(dailyNoteDate("Daily/2026-12-05.md", DEFAULTS)).toBeNull();
  });

  it("reads the day of a note directly in the folder", () => {
    expect(dailyNoteDate("Daily/2026-12-05.md", IN_DAILY)).toBe("2026-12-05");
  });

  it("does not search the subfolders (the core plugin does not either)", () => {
    expect(dailyNoteDate("Daily/archive/2026-12-05.md", IN_DAILY)).toBeNull();
    expect(dailyNoteDate("Projects/Daily/2026-12-05.md", IN_DAILY)).toBeNull();
  });

  it("compares the folder exactly, capital letters included, and by whole name", () => {
    expect(dailyNoteDate("daily/2026-12-05.md", IN_DAILY)).toBeNull();
    expect(dailyNoteDate("Daily-old/2026-12-05.md", IN_DAILY)).toBeNull();
    expect(dailyNoteDate("DailyX/2026-12-05.md", IN_DAILY)).toBeNull();
  });

  it("works with a folder of several levels", () => {
    expect(dailyNoteDate("Journal/Daily/2026-12-05.md", { folder: "Journal/Daily", dateFormat: "YYYY-MM-DD" })).toBe("2026-12-05");
  });

  it("a format with slashes puts the notes in subfolders of the folder, and only there", () => {
    const settings = { folder: "Journal", dateFormat: "YYYY/MM/YYYY-MM-DD" };
    expect(dailyNoteDate("Journal/2026/12/2026-12-05.md", settings)).toBe("2026-12-05");
    expect(dailyNoteDate("Journal/2026-12-05.md", settings)).toBeNull();
    expect(dailyNoteDate("Journal/2026/11/2026-12-05.md", settings)).toBeNull();
  });

  it.each([
    ["YYYY-MM-DD", "2026-12-05", "2026-12-05"],
    ["YYYY.MM.DD", "2026.12.05", "2026-12-05"],
    ["YYYYMMDD", "20261205", "2026-12-05"],
    ["DD-MM-YYYY", "05-12-2026", "2026-12-05"],
    ["D MMMM YYYY", "5 December 2026", "2026-12-05"],
    ["YYYY-MM-DD dddd", "2026-12-05 Saturday", "2026-12-05"],
    ["YYYY-MM-DD [daily]", "2026-12-05 daily", "2026-12-05"],
    ["M-D-YY", "12-5-26", "2026-12-05"],
  ])("reads the format %s", (format, name, day) => {
    expect(dailyNoteDate(`${name}.md`, { folder: "", dateFormat: format })).toBe(day);
  });

  it.each([
    ["2026-02-30", "not a real day"],
    ["2026-12-5", "the wrong width"],
    ["Standup", "not a date at all"],
    ["2026-12-05 notes", "text after the date"],
    ["2026-12-05.backup", "another dot"],
    ["2026-12-05.md.md", "a second ending"],
  ])("does not read the name %s (%s)", (name) => {
    expect(dailyNoteDate(`${name}.md`, DEFAULTS)).toBeNull();
  });

  it("a weekday that is not the weekday of the day is not read", () => {
    expect(dailyNoteDate("2026-12-05 Monday.md", { folder: "", dateFormat: "YYYY-MM-DD dddd" })).toBeNull();
  });

  it("is null for a format that is not valid, for a note that is not Markdown and for a path with nothing in it", () => {
    expect(dailyNoteDate("2026-12-05.md", { folder: "", dateFormat: "Do MMMM" })).toBeNull();
    expect(dailyNoteDate("2026-12-05.canvas", DEFAULTS)).toBeNull();
    expect(dailyNoteDate(".md", DEFAULTS)).toBeNull();
    expect(dailyNoteDate("", DEFAULTS)).toBeNull();
  });
});

describe("inRange", () => {
  const range = { start: "2026-12-05", end: "2026-12-11" };
  it("includes both ends", () => {
    expect(inRange("2026-12-05", range)).toBe(true);
    expect(inRange("2026-12-11", range)).toBe(true);
    expect(inRange("2026-12-04", range)).toBe(false);
    expect(inRange("2026-12-12", range)).toBe(false);
  });
});

describe("countDailyNotes", () => {
  const paths = ["Daily/2026-12-04.md", "Daily/2026-12-05.md", "Daily/2026-12-06.md", "Daily/2026-12-11.md", "Daily/2026-12-12.md", "Daily/archive/2026-12-06.md", "Daily/Standup.md", "Other/2026-12-06.md"];

  it("counts the daily notes of the range, both ends included", () => {
    expect(countDailyNotes(paths, { start: "2026-12-05", end: "2026-12-11" }, IN_DAILY)).toBe(3);
  });

  it("is 0 when the folder or the format matches nothing", () => {
    expect(countDailyNotes(paths, { start: "2026-12-05", end: "2026-12-11" }, { folder: "Nowhere", dateFormat: "YYYY-MM-DD" })).toBe(0);
    expect(countDailyNotes(paths, { start: "2026-12-05", end: "2026-12-11" }, { folder: "Daily", dateFormat: "DD.MM.YYYY" })).toBe(0);
  });

  it("is 0 for a range that is not valid, and for an empty range", () => {
    expect(countDailyNotes(paths, { start: "2026-12-11", end: "2026-12-05" }, IN_DAILY)).toBe(0);
    expect(countDailyNotes(paths, { start: "nope", end: "2026-12-05" }, IN_DAILY)).toBe(0);
    expect(countDailyNotes([], { start: "2026-12-05", end: "2026-12-11" }, IN_DAILY)).toBe(0);
  });

  it("counts a one-day range", () => {
    expect(countDailyNotes(paths, { start: "2026-12-06", end: "2026-12-06" }, IN_DAILY)).toBe(1);
  });
});

describe("hasAnyDailyNote", () => {
  const paths = ["Daily/2026-12-04.md", "Daily/archive/2027-01-06.md", "Daily/Standup.md", "Other/2031-02-03.md", "2028-02-29.md"];

  it("is true when some file is a daily note of the folder and format, in any range", () => {
    expect(hasAnyDailyNote(paths, IN_DAILY)).toBe(true);
    expect(hasAnyDailyNote(["Daily/2099-12-31.md"], IN_DAILY)).toBe(true);
    expect(hasAnyDailyNote(["Daily/1999-01-01.md"], IN_DAILY)).toBe(true);
  });

  it("is false for an empty vault, and when the folder, the format or the file type matches nothing", () => {
    expect(hasAnyDailyNote([], IN_DAILY)).toBe(false);
    expect(hasAnyDailyNote(paths, { folder: "Nowhere", dateFormat: "YYYY-MM-DD" })).toBe(false);
    expect(hasAnyDailyNote(paths, { folder: "Daily", dateFormat: "DD.MM.YYYY" })).toBe(false);
    expect(hasAnyDailyNote(["Daily/2026-12-04.txt", "Daily/2026-12-04.md.bak"], IN_DAILY)).toBe(false);
  });

  it("looks at the vault root for an empty folder, and only there for a format without a slash", () => {
    expect(hasAnyDailyNote(paths, DEFAULTS)).toBe(true);
    expect(hasAnyDailyNote(["Daily/2026-12-04.md"], DEFAULTS)).toBe(false);
    expect(hasAnyDailyNote(["Daily/2026-12-04.md"], { folder: "", dateFormat: "[Daily]/YYYY-MM-DD" })).toBe(true);
  });

  it("is false for a file that has a day that does not exist in its name", () => {
    expect(hasAnyDailyNote(["Daily/2026-02-30.md", "Daily/2026-13-01.md"], IN_DAILY)).toBe(false);
  });

  it("stops at the first daily note (it does not read the rest of a lazy list)", () => {
    let read = 0;
    function* lazy(): Generator<string> {
      for (const path of ["Daily/2026-12-04.md", "Daily/2026-12-05.md", "Daily/2026-12-06.md"]) {
        read++;
        yield path;
      }
    }
    expect(hasAnyDailyNote(lazy(), IN_DAILY)).toBe(true);
    expect(read).toBe(1);
  });
});
