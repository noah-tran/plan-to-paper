// Dates from the properties of notes: which keys are read, what an item is, birthdays that repeat every year,
// and the unquoted `[[date]]` that YAML turns into a list in a list.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../settings";
import { inYear, readVault, type ReadItem, type ReaderSettings } from "./reader";
import { fakeReaderVault, type FakeNote } from "./reader-test-support";

const settingsWith = (dateProperties: string[]): ReaderSettings => ({
  dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" },
  prefill: { ...DEFAULT_SETTINGS.prefill, dateProperties, excerptHeading: "" },
});

/** The items that the properties of the notes give for the range. */
async function itemsOf(notes: Record<string, FakeNote | string>, range: { start: string; end: string }, dateProperties: string[] = ["date", "due", "birthday", "anniversary"]): Promise<ReadItem[]> {
  return (await readVault(fakeReaderVault(notes), range, settingsWith(dateProperties))).items as ReadItem[];
}
const note = (frontmatter: Record<string, unknown>): FakeNote => ({ content: "---\nx: y\n---\nBody\n", frontmatter });
const WEEK = { start: "2026-12-05", end: "2026-12-11" };
const summary = (items: readonly ReadItem[]): string[] => items.map((item) => `${item.date} ${item.kind} ${item.time ?? "-"} ${item.text}`);

describe("which properties are read", () => {
  it("reads the keys of the settings, whatever their capital letters, with blanks around the name", async () => {
    const items = await itemsOf({ "A.md": note({ DATE: "2026-12-05" }), "B.md": note({ Due: "2026-12-06" }) }, WEEK, ["  date ", "DUE"]);
    expect(summary(items)).toEqual(["2026-12-05 date - A", "2026-12-06 date - B"]);
  });

  it("reads a key that has blanks around its name in the note, once", async () => {
    const items = await itemsOf({ "A.md": note({ " date ": "2026-12-05" }) }, WEEK, ["date"]);
    expect(summary(items)).toEqual(["2026-12-05 date - A"]);
  });

  it("does not read a key that the settings do not name", async () => {
    const items = await itemsOf({ "A.md": note({ date: "2026-12-05", start: "2026-12-06", deadline: "2026-12-07" }) }, WEEK, ["date"]);
    expect(summary(items)).toEqual(["2026-12-05 date - A"]);
  });

  it("reads nothing when the settings name no property", async () => {
    const vault = fakeReaderVault({ "A.md": note({ date: "2026-12-05" }) });
    expect((await readVault(vault, WEEK, settingsWith([]))).items).toEqual([]);
    expect((await readVault(vault, WEEK, settingsWith(["", "  "]))).items).toEqual([]);
  });

  it("uses the name of the note as the text, with no folder and no ending, and the path as the source with no line", async () => {
    const items = await itemsOf({ "Projects/Big Launch.md": note({ date: "2026-12-05" }) }, WEEK);
    expect(items).toEqual([{ date: "2026-12-05", kind: "date", text: "Big Launch", source: { path: "Projects/Big Launch.md" } }]);
  });

  it("gives an event with a time for a date-time, and a date for the rest", async () => {
    const items = await itemsOf(
      {
        "A.md": note({ date: "2026-12-05T09:30" }),
        "B.md": note({ date: "2026-12-05 14:00:30" }),
        "C.md": note({ date: "2026-12-05T23:30:00Z" }),
        "D.md": note({ date: "2026-12-05T09:30+07:00" }),
        "E.md": note({ date: "[[2026-12-05]]" }),
        "F.md": note({ date: "2026-12-05" }),
      },
      WEEK,
    );
    expect(summary(items)).toEqual(["2026-12-05 date - C", "2026-12-05 date - D", "2026-12-05 date - E", "2026-12-05 date - F", "2026-12-05 event 09:30 A", "2026-12-05 event 14:00 B"]);
  });

  it("reads a list of dates, once each, and the date and the time are different entries", async () => {
    const items = await itemsOf({ "A.md": note({ date: ["2026-12-05", "2026-12-07T10:00", "[[2026-12-07]]", "2026-12-07T10:00", "not a date", 5, null] }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-05 date - A", "2026-12-07 date - A", "2026-12-07 event 10:00 A"]);
  });

  it("gives one item for the same date and time in two properties of a note", async () => {
    const items = await itemsOf({ "A.md": note({ date: "2026-12-05", due: "2026-12-05" }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-05 date - A"]);
  });

  it("leaves out dates outside the range, and values that are not dates", async () => {
    const items = await itemsOf(
      { "A.md": note({ date: "2026-12-04" }), "B.md": note({ date: "2026-12-12" }), "C.md": note({ date: "soon" }), "D.md": note({ date: 20261205 }), "E.md": note({ date: true }), "F.md": note({ date: { nested: "2026-12-05" } }), "G.md": note({ date: "2026-02-30" }) },
      WEEK,
    );
    expect(items).toEqual([]);
  });

  it("includes both ends of the range", async () => {
    const items = await itemsOf({ "A.md": note({ date: "2026-12-05" }), "B.md": note({ date: "2026-12-11" }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-05 date - A", "2026-12-11 date - B"]);
  });

  it("does not take the position of the block, which the cache keeps under that key, for a property", async () => {
    const items = await itemsOf({ "A.md": note({ position: { start: { line: 0 }, end: { line: 2 } }, date: "2026-12-05" }) }, WEEK, ["position", "date"]);
    expect(summary(items)).toEqual(["2026-12-05 date - A"]);
    // A property that is really called "position" and holds a date is read.
    expect(summary(await itemsOf({ "A.md": note({ position: "2026-12-06" }) }, WEEK, ["position"]))).toEqual(["2026-12-06 date - A"]);
  });

  it("has nothing to read in a note with no frontmatter", async () => {
    expect(await itemsOf({ "A.md": "just text" }, WEEK)).toEqual([]);
  });

  it("does not read the text of a note that has no task and no excerpt (the cache has all it needs)", async () => {
    const vault = fakeReaderVault({ "A.md": note({ date: "2026-12-05" }) });
    await readVault(vault, WEEK, settingsWith(["date"]));
    expect(vault.reads).toEqual([]);
  });
});

describe("a date with an alias, 2026-12-05|Sat", () => {
  it("is a date only inside [[ ]] (a link), and not as a plain text or in a plain list", async () => {
    expect(await itemsOf({ "A.md": note({ date: "2026-12-05|Sat" }) }, WEEK)).toEqual([]);
    expect(await itemsOf({ "A.md": note({ date: ["2026-12-05|Sat", "2026-12-06|Sun"] }) }, WEEK)).toEqual([]);
    expect(summary(await itemsOf({ "A.md": note({ date: "[[2026-12-05|Sat]]" }) }, WEEK))).toEqual(["2026-12-05 date - A"]);
    expect(summary(await itemsOf({ "A.md": note({ date: ["[[2026-12-05|Sat]]"] }) }, WEEK))).toEqual(["2026-12-05 date - A"]);
  });

  it("is read only inside the inner list that YAML makes of an unquoted link", async () => {
    expect(summary(await itemsOf({ "A.md": note({ date: [["2026-12-05|Sat"]] }) }, WEEK))).toEqual(["2026-12-05 date - A"]);
  });
});

describe("an unquoted [[date]] (a list in a list for YAML)", () => {
  it("is read: one level of nesting is opened", async () => {
    const items = await itemsOf({ "A.md": note({ date: [["2026-12-05"]] }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-05 date - A"]);
  });

  it("is read with an alias, which YAML turns into the text 2026-12-05|Sat", async () => {
    const items = await itemsOf({ "A.md": note({ date: [["2026-12-05|Sat"]] }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-05 date - A"]);
  });

  it("is read inside a longer list, and with a date-time in the inner list", async () => {
    const items = await itemsOf({ "A.md": note({ date: ["2026-12-06", ["2026-12-07"], [["x"]], ["2026-12-08T09:00"]] }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-06 date - A", "2026-12-07 date - A", "2026-12-08 event 09:00 A"]);
  });

  it("is read when the inner list holds several dates", async () => {
    const items = await itemsOf({ "A.md": note({ date: [["2026-12-05", "2026-12-06"]] }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-05 date - A", "2026-12-06 date - A"]);
  });

  it("is opened one level only: a list in a list in a list is not read", async () => {
    expect(await itemsOf({ "A.md": note({ date: [[["2026-12-05"]]] }) }, WEEK)).toEqual([]);
  });

  it("the quoted form is still read as before", async () => {
    expect(summary(await itemsOf({ "A.md": note({ date: "[[2026-12-05]]" }) }, WEEK))).toEqual(["2026-12-05 date - A"]);
    expect(summary(await itemsOf({ "A.md": note({ date: ["[[2026-12-05]]"] }) }, WEEK))).toEqual(["2026-12-05 date - A"]);
  });
});

describe("birthday and anniversary repeat every year", () => {
  it("fall on their month and day in the year of the range", async () => {
    const items = await itemsOf({ "Alice.md": note({ birthday: "1990-12-07" }), "Pair.md": note({ anniversary: "2015-12-09" }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-07 date - Alice", "2026-12-09 date - Pair"]);
  });

  it("match the key whatever its capital letters", async () => {
    const items = await itemsOf({ "A.md": note({ Birthday: "1990-12-07" }), "B.md": note({ ANNIVERSARY: "2015-12-08" }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-07 date - A", "2026-12-08 date - B"]);
  });

  it("are read only when the settings name them", async () => {
    expect(await itemsOf({ "A.md": note({ birthday: "1990-12-07" }) }, WEEK, ["date"])).toEqual([]);
    expect(summary(await itemsOf({ "A.md": note({ birthday: "1990-12-07", anniversary: "2015-12-08" }) }, WEEK, ["birthday"]))).toEqual(["2026-12-07 date - A"]);
  });

  it("do not make the other properties repeat", async () => {
    // A due date or a date of 2025 is not in the range of 2026, and a date property does not come back every year.
    expect(await itemsOf({ "A.md": note({ date: "2025-12-07", due: "2024-12-07" }) }, WEEK)).toEqual([]);
  });

  it("repeat in each year of a range that spans the end of a year", async () => {
    const range = { start: "2026-12-28", end: "2027-01-03" };
    const items = await itemsOf({ "New year.md": note({ birthday: "2000-01-01" }), "Late.md": note({ birthday: "1985-12-30" }), "Mid.md": note({ birthday: "1985-06-15" }) }, range);
    expect(summary(items)).toEqual(["2026-12-30 date - Late", "2027-01-01 date - New year"]);
  });

  it("repeat in each year of a range of several years", async () => {
    const items = await itemsOf({ "A.md": note({ birthday: "1990-03-10" }) }, { start: "2026-01-01", end: "2028-12-31" });
    expect(summary(items)).toEqual(["2026-03-10 date - A", "2027-03-10 date - A", "2028-03-10 date - A"]);
  });

  it("include both ends of the range, and a range of one day", async () => {
    expect(summary(await itemsOf({ "A.md": note({ birthday: "1990-12-05" }), "B.md": note({ birthday: "1990-12-11" }) }, WEEK))).toEqual(["2026-12-05 date - A", "2026-12-11 date - B"]);
    expect(summary(await itemsOf({ "A.md": note({ birthday: "1990-12-05" }) }, { start: "2026-12-05", end: "2026-12-05" }))).toEqual(["2026-12-05 date - A"]);
    expect(await itemsOf({ "A.md": note({ birthday: "1990-12-05" }) }, { start: "2026-12-06", end: "2026-12-06" })).toEqual([]);
  });

  it("move a 29 February to the 28th in a year that has no 29th", async () => {
    const leap = note({ birthday: "2000-02-29" });
    expect(summary(await itemsOf({ "Leap.md": leap }, { start: "2027-02-25", end: "2027-03-03" }))).toEqual(["2027-02-28 date - Leap"]);
    // A leap year keeps the 29th, and the 28th is not the birthday then.
    expect(summary(await itemsOf({ "Leap.md": leap }, { start: "2028-02-25", end: "2028-03-03" }))).toEqual(["2028-02-29 date - Leap"]);
    // 1900 and 2100 are not leap years, 2000 is.
    expect(summary(await itemsOf({ "Leap.md": leap }, { start: "2100-02-27", end: "2100-03-01" }))).toEqual(["2100-02-28 date - Leap"]);
    expect(summary(await itemsOf({ "Leap.md": leap }, { start: "2000-02-27", end: "2000-03-01" }))).toEqual(["2000-02-29 date - Leap"]);
  });

  it("move a 29 February to the 28th in each non-leap year of a range", async () => {
    const items = await itemsOf({ "Leap.md": note({ birthday: "2024-02-29" }) }, { start: "2026-01-01", end: "2029-12-31" });
    expect(summary(items)).toEqual(["2026-02-28 date - Leap", "2027-02-28 date - Leap", "2028-02-29 date - Leap", "2029-02-28 date - Leap"]);
  });

  it("repeat with their time, as events", async () => {
    const items = await itemsOf({ "Party.md": note({ birthday: "1990-12-07T18:00" }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-07 event 18:00 Party"]);
  });

  it("repeat for each date of a list, and give a birthday that is written like a link", async () => {
    const items = await itemsOf({ "Twins.md": note({ birthday: ["1990-12-06", "[[1992-12-08]]"] }), "Linked.md": note({ birthday: [["1980-12-09"]] }) }, WEEK);
    expect(summary(items)).toEqual(["2026-12-06 date - Twins", "2026-12-08 date - Twins", "2026-12-09 date - Linked"]);
  });

  it("do not fall in a year before the year that is written, and fall in the year itself and after it", async () => {
    const born = note({ birthday: "2030-12-07" });
    expect(await itemsOf({ "A.md": born }, WEEK)).toEqual([]);
    expect(summary(await itemsOf({ "A.md": born }, { start: "2030-12-05", end: "2030-12-11" }))).toEqual(["2030-12-07 date - A"]);
    expect(summary(await itemsOf({ "A.md": born }, { start: "2031-12-05", end: "2031-12-11" }))).toEqual(["2031-12-07 date - A"]);
  });

  it("start in the written year when the range spans it", async () => {
    const born = note({ birthday: "2027-03-10" });
    expect(summary(await itemsOf({ "A.md": born }, { start: "2025-01-01", end: "2028-12-31" }))).toEqual(["2027-03-10 date - A", "2028-03-10 date - A"]);
    // In the written year, the day itself counts and the days before it do not.
    expect(summary(await itemsOf({ "A.md": born }, { start: "2027-03-10", end: "2027-03-10" }))).toEqual(["2027-03-10 date - A"]);
    expect(await itemsOf({ "A.md": born }, { start: "2026-03-01", end: "2026-03-31" })).toEqual([]);
  });

  it("keep a 29 February that was written in a leap year: from that year, and the 28th in the others", async () => {
    const leap = note({ birthday: "2028-02-29" });
    expect(await itemsOf({ "A.md": leap }, { start: "2027-02-25", end: "2027-03-03" })).toEqual([]);
    expect(summary(await itemsOf({ "A.md": leap }, { start: "2028-02-25", end: "2029-03-03" }))).toEqual(["2028-02-29 date - A", "2029-02-28 date - A"]);
  });

  it("are given once when a note holds the same day in two properties", async () => {
    expect(summary(await itemsOf({ "A.md": note({ birthday: "1990-12-07", anniversary: "2010-12-07" }) }, WEEK))).toEqual(["2026-12-07 date - A"]);
  });
});

describe("inYear", () => {
  it.each([
    ["1990-12-07", 2026, "2026-12-07"],
    ["2000-02-29", 2027, "2027-02-28"],
    ["2000-02-29", 2028, "2028-02-29"],
    ["2000-02-28", 2027, "2027-02-28"],
    ["2000-03-01", 2027, "2027-03-01"],
    ["2000-01-31", 1999, "1999-01-31"],
  ])("%s in %i is %s", (date, year, expected) => {
    expect(inYear(date, year)).toBe(expected);
  });
});
