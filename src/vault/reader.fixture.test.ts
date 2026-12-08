// The fixture vaults through the reader.
//   test/vaults/reader/    a small vault with daily notes, people, events, tasks in each format and the cases the reader must survive; its
//                          expected.json holds the items per date, the excerpts, the counts and the skipped notes for one week.
//   test/vaults/formats/   the task syntaxes: every task line of every file is read through the reader with the formats of the file's
//                          .expected.json, and must come out as the item that the parser's expectation and the time rules give.
// The vault is the in-memory vault of the reader tests (a stand-in cache made from the text, the parsed frontmatter from
// frontmatter.json: no YAML parser is a dependency). The reader has no way to write, and a test checks that the vault it is given is
// only asked to list, look up and read.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readFixtureNotes, readFixtureVault } from "../../test/support/reader-fixture";
import { DEFAULT_SETTINGS } from "../settings";
import { compareItems, readVault, type ReadItem, type ReaderSettings } from "./reader";
import { fakeReaderVault } from "./test/reader-support";

const READER_DIR = new URL("../../test/vaults/reader/", import.meta.url);
const FORMATS_DIR = new URL("../../test/vaults/formats/", import.meta.url);

interface Expectation {
  readonly settings: ReaderSettings;
  readonly range: { start: string; end: string };
  readonly unreadable: string[];
  readonly expected: {
    readonly items: ReadItem[];
    readonly excerpts: Record<string, string>;
    readonly dailyNotesInRange: number;
    readonly skipped: { path: string; reason: string }[];
    readonly counts: unknown;
  };
}
const expectation = JSON.parse(readFileSync(new URL("expected.json", READER_DIR), "utf8")) as Expectation;

describe("the fixture vault test/vaults/reader/", () => {
  const run = async (): Promise<{ result: Awaited<ReturnType<typeof readVault>>; reads: string[] }> => {
    const vault = readFixtureVault(READER_DIR, { unreadable: expectation.unreadable });
    const result = await readVault(vault, expectation.range, expectation.settings);
    return { result, reads: vault.reads };
  };

  it("has the notes that the cases need", () => {
    const paths = Object.keys(readFixtureNotes(READER_DIR));
    expect(paths).toEqual(
      expect.arrayContaining(["Daily/2026-12-05.md", "Daily/archive/2026-12-05.md", "People/Alice Example.md", "Events/Dentist.md", "Events/Linked date.md", "Events/Linked alias.md", "Projects/Launch.md", "Notes/Broken frontmatter.md", "Unreadable/Locked.md", "Plain.md"]),
    );
    // The unquoted link is what YAML makes of it: a list in a list.
    expect(readFixtureNotes(READER_DIR)["Events/Linked date.md"]?.frontmatter).toEqual({ date: [["2026-12-08"]] });
  });

  it("gives the expected items, in order", async () => {
    const { result } = await run();
    expect(result.items).toEqual(expectation.expected.items);
  });

  it("gives the expected items on each date", async () => {
    const { result } = await run();
    const byDate = (items: readonly ReadItem[]): Record<string, string[]> => {
      const grouped: Record<string, string[]> = {};
      for (const item of items) (grouped[item.date] ??= []).push(`${item.kind}:${item.time ?? "--"}:${item.text}`);
      return grouped;
    };
    expect(byDate(result.items)).toEqual(byDate(expectation.expected.items));
    // Every date of the week that the fixture is about has something on it.
    expect(Object.keys(byDate(result.items)).sort()).toEqual(["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]);
  });

  it("gives the expected excerpts, daily note count, skipped notes and counts", async () => {
    const { result } = await run();
    expect(Object.fromEntries(result.excerpts)).toEqual(expectation.expected.excerpts);
    expect(result.dailyNotesInRange).toBe(expectation.expected.dailyNotesInRange);
    expect(result.skipped.map(({ path, reason }) => ({ path, reason }))).toEqual(expectation.expected.skipped);
    expect(result.counts).toEqual(expectation.expected.counts);
    expect(result.cancelled).toBe(false);
  });

  it("skips what cannot be read, with the reason in words, and still reads everything else", async () => {
    const { result } = await run();
    const locked = result.skipped.find((note) => note.path === "Unreadable/Locked.md");
    expect(locked).toEqual({ path: "Unreadable/Locked.md", reason: "read-failed", message: "The note could not be read: EACCES: permission denied" });
    expect(result.items.some((item) => item.source.path === "Unreadable/Locked.md")).toBe(false);
    // A note whose frontmatter is not valid is reported, and its tasks and excerpt are read all the same.
    expect(result.skipped.filter((note) => note.reason === "frontmatter").map((note) => note.path)).toEqual(["Daily/2026-12-09.md", "Notes/Broken frontmatter.md"]);
    expect(result.items.filter((item) => item.source.path === "Notes/Broken frontmatter.md")).toHaveLength(1);
    expect(result.excerpts.get("2026-12-09")).toContain("Notes of a note whose properties are broken.");
  });

  it("reads only the notes that can hold something: a note with no task, no frontmatter issue and no excerpt is not read", async () => {
    const { reads } = await run();
    expect(reads).not.toContain("Plain.md");
    expect(reads).not.toContain("People/Alice Example.md");
    expect(reads).not.toContain("Events/Dentist.md");
    expect(reads).toContain("Projects/Launch.md");
    // A daily note outside the range with tasks is read (a task can be dated into the range); one without an excerpt wish is read once.
    expect(reads).toContain("Daily/2026-11-30.md");
    expect(new Set(reads).size).toBe(reads.length);
  });

  it("is given a vault that can only list, look up and read", async () => {
    const vault = readFixtureVault(READER_DIR);
    expect(Object.keys(vault).sort()).toEqual(["lookups", "markdownFiles", "metadata", "read", "reads"]);
  });

  it("is the same with the notes listed in another order, and when run twice", async () => {
    const first = (await run()).result;
    const notes = readFixtureNotes(READER_DIR);
    const reversed = Object.fromEntries(Object.entries(notes).reverse());
    const second = await readVault(fakeReaderVault(reversed, { unreadable: expectation.unreadable }), expectation.range, expectation.settings);
    expect(second.items).toEqual(first.items);
    expect([...second.excerpts]).toEqual([...first.excerpts]);
    expect(second.skipped).toEqual(first.skipped);
    expect(second.counts).toEqual(first.counts);
    expect((await run()).result.items).toEqual(first.items);
  });

  it("places tasks by date priority: scheduled, then due, then start, then the day of the daily note", async () => {
    const { result } = await run();
    const placed = (text: string): { date: string; placedBy: string | undefined } | undefined => {
      const item = result.items.find((candidate) => candidate.text === text);
      return item && { date: item.date, placedBy: item.placedBy };
    };
    expect(placed("Both")).toEqual({ date: "2026-12-06", placedBy: "scheduled" });
    expect(placed("Field scheduled and due")).toEqual({ date: "2026-12-08", placedBy: "scheduled" });
    expect(placed("Emoji due")).toEqual({ date: "2026-12-07", placedBy: "due" });
    expect(placed("Start only")).toEqual({ date: "2026-12-10", placedBy: "start" });
    expect(placed("Undated open task in the daily note")).toEqual({ date: "2026-12-05", placedBy: "note" });
    expect(placed("Undated task in a note that is not a daily note")).toBeUndefined();
    expect(placed("Archived task with no date")).toBeUndefined();
  });

  it("keeps where a time was written, and does not decide for placement", async () => {
    const { result } = await run();
    const timeOf = (text: string): unknown => {
      const item = result.items.find((candidate) => candidate.text === text);
      return item && { time: item.time, end: item.end, timeFrom: item.timeFrom, placedBy: item.placedBy };
    };
    expect(timeOf("Block task")).toEqual({ time: "14:00", end: "15:00", timeFrom: "block", placedBy: "scheduled" });
    expect(timeOf("Time from another date")).toEqual({ time: "16:00", end: undefined, timeFrom: "due", placedBy: "scheduled" });
  });

  it("draws done tasks as done and leaves the others open, and leaves out cancelled tasks and tasks with no text", async () => {
    const { result } = await run();
    const done = (text: string): boolean | undefined => result.items.find((item) => item.text === text)?.done;
    expect(done("Done undated task")).toBe(true);
    expect(done("Done with dates")).toBe(true);
    expect(done("Undated open task in the daily note")).toBe(false);
    // "Other" status characters are open.
    expect(done("In progress task")).toBe(false);
    expect(result.items.some((item) => item.text === "Cancelled task" || item.text === "Cancelled")).toBe(false);
    expect(result.items.some((item) => item.text === "")).toBe(false);
    expect(result.counts.ignored).toEqual({ cancelled: 2, empty: 2, undated: 2, outOfRange: 3, stale: 0 });
  });
});

describe("the fixture vault test/vaults/formats/ through the reader", () => {
  const names = readdirSync(FORMATS_DIR)
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice(0, -3))
    .sort();
  const RANGE = { start: "2000-01-01", end: "2099-12-31" };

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
    formats: { tasksEmoji: boolean; inlineFields: boolean; dayPlanner: boolean };
    lines: Record<string, ExpectedTask>;
  }

  it("holds the files that the parser test names, and only .md files are notes", () => {
    expect(names).toHaveLength(8);
    expect(readdirSync(FORMATS_DIR).some((file) => file.endsWith(".expected.json"))).toBe(true);
    const notes = readFixtureNotes(FORMATS_DIR);
    expect(Object.keys(notes).every((path) => path.endsWith(".md"))).toBe(true);
    expect(Object.keys(notes)).toHaveLength(names.length);
  });

  for (const name of names) {
    it(`reads ${name}.md: every dated task of the file is an item, and nothing else`, async () => {
      const sidecar = JSON.parse(readFileSync(new URL(`${name}.expected.json`, FORMATS_DIR), "utf8")) as Sidecar;
      const path = `${name}.md`;
      const notes = readFixtureNotes(FORMATS_DIR);
      const settings: ReaderSettings = {
        dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" },
        prefill: { ...DEFAULT_SETTINGS.prefill, taskFormats: sidecar.formats, dateProperties: [], excerptHeading: "" },
      };
      const result = await readVault(fakeReaderVault({ [path]: notes[path] as NonNullable<(typeof notes)[string]> }), RANGE, settings);

      const expected: ReadItem[] = [];
      for (const [number, task] of Object.entries(sidecar.lines)) {
        const date = task.dates.scheduled ?? task.dates.due ?? task.dates.start;
        const placedBy = task.dates.scheduled ? "scheduled" : task.dates.due ? "due" : "start";
        if (date === undefined || task.status === "cancelled" || task.text === "") continue;
        expected.push({
          date,
          kind: "task",
          text: task.text,
          ...(task.time === undefined ? {} : { time: task.time }),
          ...(task.end === undefined ? {} : { end: task.end }),
          done: task.status === "done",
          ...(task.priority === undefined ? {} : { priority: task.priority }),
          source: { path, line: Number(number) },
          placedBy,
          ...(task.timeFrom === undefined ? {} : { timeFrom: task.timeFrom as ReadItem["timeFrom"] }),
        });
      }
      expected.sort(compareItems);
      expect(result.items).toEqual(expected);
      expect(result.skipped).toEqual([]);
    });
  }

  it("together they hold enough to mean something", async () => {
    let total = 0;
    for (const name of names) {
      const sidecar = JSON.parse(readFileSync(new URL(`${name}.expected.json`, FORMATS_DIR), "utf8")) as Sidecar;
      total += Object.values(sidecar.lines).filter((task) => (task.dates.scheduled ?? task.dates.due ?? task.dates.start) !== undefined && task.status !== "cancelled" && task.text !== "").length;
    }
    expect(total).toBeGreaterThan(60);
  });
});
