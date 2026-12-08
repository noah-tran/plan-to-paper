// What the reader does around the notes: progress, cancel, yielding between files, notes
// that are skipped and counted, the order of the items, the rules for tasks and the counts that the result notice needs.
import { describe, expect, it, vi } from "vitest";
import { PlannerError } from "../core/model/errors";
import { DEFAULT_SETTINGS } from "../settings";
import { compareItems, readVault, type ReadItem, type ReaderSettings, type ReaderVault } from "./reader";
import { fakeReaderVault, type FakeNote } from "./test/reader-support";

const SETTINGS: ReaderSettings = {
  dailyNotes: { folder: "Daily", dateFormat: "YYYY-MM-DD" },
  prefill: { ...DEFAULT_SETTINGS.prefill, dateProperties: ["date"], excerptHeading: "Notes" },
};
const WEEK = { start: "2026-12-05", end: "2026-12-11" };
const noYield = (): Promise<void> => Promise.resolve();

/** `count` notes, each with one task dated into the week. */
const manyNotes = (count: number): Record<string, string> => Object.fromEntries(Array.from({ length: count }, (_, i) => [`Notes/n${String(i).padStart(5, "0")}.md`, `- [ ] Task ${i} 📅 2026-12-${String(5 + (i % 7)).padStart(2, "0")}\n`]));

describe("progress", () => {
  it("is reported before the first note and after each one, with the total", async () => {
    const calls: [number, number][] = [];
    await readVault(fakeReaderVault(manyNotes(3)), WEEK, SETTINGS, { onProgress: (done, total) => calls.push([done, total]), yieldNow: noYield });
    expect(calls).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("is (0, 0) for an empty vault", async () => {
    const calls: [number, number][] = [];
    const result = await readVault(fakeReaderVault({}), WEEK, SETTINGS, { onProgress: (done, total) => calls.push([done, total]) });
    expect(calls).toEqual([[0, 0]]);
    expect(result).toMatchObject({ items: [], dailyNotesInRange: 0, skipped: [], cancelled: false });
    expect([...result.excerpts]).toEqual([]);
  });

  it("counts the notes that were skipped", async () => {
    const calls: [number, number][] = [];
    await readVault(fakeReaderVault(manyNotes(2), { unreadable: ["Notes/n00000.md"] }), WEEK, SETTINGS, { onProgress: (done, total) => calls.push([done, total]), yieldNow: noYield });
    expect(calls.at(-1)).toEqual([2, 2]);
  });
});

describe("cancel", () => {
  it("stops before the next note when isCancelled says so, and says that it stopped", async () => {
    let asked = 0;
    const vault = fakeReaderVault(manyNotes(10));
    const result = await readVault(vault, WEEK, SETTINGS, { isCancelled: () => ++asked > 4, yieldNow: noYield });
    expect(result.cancelled).toBe(true);
    expect(result.counts.notes).toBe(4);
    expect(vault.reads).toHaveLength(4);
    expect(result.items).toHaveLength(4);
  });

  it("asks before each note, the first included", async () => {
    const vault = fakeReaderVault(manyNotes(3));
    const result = await readVault(vault, WEEK, SETTINGS, { isCancelled: () => true });
    expect(result.cancelled).toBe(true);
    expect(result.items).toEqual([]);
    expect(vault.reads).toEqual([]);
    expect(result.counts.notes).toBe(0);
  });

  it("is not cancelled when nobody cancels", async () => {
    const result = await readVault(fakeReaderVault(manyNotes(3)), WEEK, SETTINGS, { isCancelled: () => false, yieldNow: noYield });
    expect(result.cancelled).toBe(false);
    expect(result.counts.notes).toBe(3);
  });

  it("can be cancelled while it waits between notes", async () => {
    let cancel = false;
    const vault = fakeReaderVault(manyNotes(10));
    const result = await readVault(vault, WEEK, SETTINGS, {
      sliceFiles: 3,
      isCancelled: () => cancel,
      yieldNow: () => {
        cancel = true;
        return Promise.resolve();
      },
    });
    expect(result.cancelled).toBe(true);
    expect(result.counts.notes).toBe(3);
  });
});

describe("yielding", () => {
  it("waits for a macrotask after every sliceFiles notes", async () => {
    let yields = 0;
    await readVault(fakeReaderVault(manyNotes(10)), WEEK, SETTINGS, {
      sliceFiles: 3,
      sliceMs: 1_000_000,
      yieldNow: () => {
        yields++;
        return Promise.resolve();
      },
    });
    expect(yields).toBe(3);
  });

  it("waits after sliceMs milliseconds of work, by the clock it is given", async () => {
    let clock = 0;
    let yields = 0;
    await readVault(fakeReaderVault(manyNotes(10)), WEEK, SETTINGS, {
      now: () => (clock += 4),
      sliceMs: 10,
      sliceFiles: 1000,
      yieldNow: () => {
        yields++;
        return Promise.resolve();
      },
    });
    // The clock moves 4 ms at each call: it is read once at the start and once after each note. The slice that began at 4 ms is over
    // after the third note (16 - 4 >= 10), the next began at 20 and is over after the sixth, the next began at 36 and is over after the ninth;
    // the tenth note ends a slice of 4 ms.
    expect(yields).toBe(3);
  });

  it("really waits: another task that is queued gets its turn between the notes", async () => {
    const order: string[] = [];
    const vault = fakeReaderVault(manyNotes(4));
    const reading = readVault(vault, WEEK, SETTINGS, { sliceFiles: 2, onProgress: (done) => order.push(`read ${done}`) });
    setTimeout(() => order.push("timer"), 0);
    await reading;
    // The timer fired while the reader waited, so before the last note was read.
    expect(order.indexOf("timer")).toBeGreaterThan(-1);
    expect(order.indexOf("timer")).toBeLessThan(order.indexOf("read 4"));
  });

  it("takes the timer of the default yield from window, as Obsidian asks", async () => {
    const windowTimer = vi.fn((callback: () => void, delay: number) => {
      callback();
      return delay;
    });
    vi.stubGlobal("window", { setTimeout: windowTimer, clearTimeout });
    await readVault(fakeReaderVault(manyNotes(5)), WEEK, SETTINGS, { sliceFiles: 2 });
    expect(windowTimer.mock.calls.filter(([, delay]) => delay === 0).length).toBeGreaterThanOrEqual(2);
  });

  it("uses setTimeout of 0 when no yield function is given", async () => {
    const spy = vi.spyOn(globalThis, "setTimeout");
    try {
      await readVault(fakeReaderVault(manyNotes(5)), WEEK, SETTINGS, { sliceFiles: 2 });
      expect(spy.mock.calls.filter(([, delay]) => delay === 0).length).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("reads a large vault, yielding as it goes and in order", async () => {
    let yields = 0;
    const vault = fakeReaderVault(manyNotes(5000));
    const result = await readVault(vault, WEEK, SETTINGS, {
      yieldNow: () => {
        yields++;
        return Promise.resolve();
      },
    });
    expect(result.items).toHaveLength(5000);
    expect(result.counts.notes).toBe(5000);
    expect(yields).toBeGreaterThanOrEqual(5000 / 100);
    expect(vault.reads).toEqual([...vault.reads].sort());
  });
});

describe("notes that cannot be read", () => {
  const notes: Record<string, string | FakeNote> = {
    "Good.md": "- [ ] Good task 📅 2026-12-05\n",
    "Locked.md": "- [ ] Locked 📅 2026-12-06\n",
    "New.md": "- [ ] New 📅 2026-12-07\n",
    "Odd.md": "- [ ] Odd 📅 2026-12-08\n",
    "Also good.md": "- [ ] Also good 📅 2026-12-09\n",
  };

  it("are skipped and counted with the path and the reason, and the others are read", async () => {
    const result = await readVault(fakeReaderVault(notes, { unreadable: ["Locked.md"], unindexed: ["New.md"], brokenCache: ["Odd.md"] }), WEEK, SETTINGS, { yieldNow: noYield });
    expect(result.items.map((item) => item.text)).toEqual(["Good task", "Also good"]);
    expect(result.skipped).toEqual([
      { path: "Locked.md", reason: "read-failed", message: "The note could not be read: EACCES: permission denied" },
      { path: "New.md", reason: "no-cache", message: "The note is not indexed yet. Try again in a moment." },
      { path: "Odd.md", reason: "failed", message: "The note could not be processed: the cache is broken" },
    ]);
    expect(result.counts.notes).toBe(5);
    expect(result.cancelled).toBe(false);
  });

  it("is reported when the read rejects with something that is not an Error", async () => {
    const vault: ReaderVault = { ...fakeReaderVault({ "A.md": "- [ ] x 📅 2026-12-05\n" }), read: () => Promise.reject("just a string") };
    const result = await readVault(vault, WEEK, SETTINGS);
    expect(result.skipped).toMatchObject([{ path: "A.md", reason: "read-failed", message: "The note could not be read: just a string" }]);
  });

  it("is reported when the cache holds something the reader cannot use, and the run goes on", async () => {
    const base = fakeReaderVault({ "A.md": "- [ ] x 📅 2026-12-05\n", "B.md": "- [ ] y 📅 2026-12-06\n" });
    const vault: ReaderVault = {
      ...base,
      metadata: (file) => (file.path === "A.md" ? ({ listItems: [{ task: " " }] } as never) : base.metadata(file)),
    };
    const result = await readVault(vault, WEEK, SETTINGS, { yieldNow: noYield });
    expect(result.skipped.map((note) => [note.path, note.reason])).toEqual([["A.md", "failed"]]);
    expect(result.items.map((item) => item.text)).toEqual(["y"]);
  });

  it("a note that is skipped leaves nothing of itself in the result, not even its properties", async () => {
    const vault = fakeReaderVault({ "A.md": { content: "---\nx: y\n---\n- [ ] x 📅 2026-12-05\n", frontmatter: { date: "2026-12-06" } } }, { unreadable: ["A.md"] });
    const result = await readVault(vault, WEEK, SETTINGS);
    expect(result.items).toEqual([]);
  });

  it("a daily note that cannot be read still counts as a daily note of the range", async () => {
    const result = await readVault(fakeReaderVault({ "Daily/2026-12-06.md": "- [ ] x\n" }, { unreadable: ["Daily/2026-12-06.md"] }), WEEK, SETTINGS);
    expect(result.dailyNotesInRange).toBe(1);
    expect(result.skipped).toHaveLength(1);
  });

  it("a cache that is a little behind the text: a line that is no longer a task is left out and counted", async () => {
    const base = fakeReaderVault({ "A.md": "- [ ] Was a task 📅 2026-12-05\nSecond line\n" });
    const vault: ReaderVault = { ...base, read: () => Promise.resolve("Now plain text\n- [ ] A new first task 📅 2026-12-06\n") };
    const result = await readVault(vault, WEEK, SETTINGS);
    expect(result.items).toEqual([]);
    expect(result.counts.ignored.stale).toBe(1);
    expect(result.skipped).toEqual([]);
  });
});

describe("tasks", () => {
  const daily = (name: string, body: string): Record<string, string> => ({ [`Daily/${name}.md`]: body });
  const readTasks = async (notes: Record<string, string>, settings: ReaderSettings = SETTINGS): Promise<readonly ReadItem[]> => (await readVault(fakeReaderVault(notes), WEEK, settings)).items;

  it("takes the day of a daily note for a task with no date, and not for a note that is not a daily note", async () => {
    const items = await readTasks({ ...daily("2026-12-07", "- [ ] In the daily note\n"), "Other/2026-12-07.md": "- [ ] In another folder\n", "Plain.md": "- [ ] Nowhere\n" });
    expect(items.map((item) => [item.date, item.text, item.placedBy])).toEqual([["2026-12-07", "In the daily note", "note"]]);
  });

  it("gives a dated task of a daily note the date that it has, not the day of the note", async () => {
    const items = await readTasks(daily("2026-12-07", "- [ ] Moved ⏳ 2026-12-09\n- [ ] Due later 📅 2026-12-10\n"));
    expect(items.map((item) => [item.date, item.placedBy])).toEqual([
      ["2026-12-09", "scheduled"],
      ["2026-12-10", "due"],
    ]);
  });

  it("places by scheduled, then due, then start", async () => {
    const items = await readTasks({
      "A.md": "- [ ] a 🛫 2026-12-05 📅 2026-12-06 ⏳ 2026-12-07\n- [ ] b 🛫 2026-12-05 📅 2026-12-06\n- [ ] c 🛫 2026-12-05\n- [ ] d ⏳ 2026-12-20 📅 2026-12-06\n",
    });
    expect(items.map((item) => [item.text, item.date, item.placedBy])).toEqual([
      ["c", "2026-12-05", "start"],
      ["b", "2026-12-06", "due"],
      ["a", "2026-12-07", "scheduled"],
    ]);
  });

  it("the done date and the created date do not place a task", async () => {
    expect(await readTasks({ "A.md": "- [x] done ✅ 2026-12-06\n- [ ] made ➕ 2026-12-06\n" })).toEqual([]);
  });

  it("draws open and done tasks, treats other status characters as open, and skips cancelled ones and ones with no text", async () => {
    const result = await readVault(fakeReaderVault(daily("2026-12-06", "- [ ] open\n- [x] done\n- [X] Done too\n- [/] progress\n- [?] question\n- [-] cancelled\n- [ ]\n- [x] 📅 2026-12-06\n")), WEEK, SETTINGS);
    expect(result.items.map((item) => [item.text, item.done])).toEqual([
      ["open", false],
      ["done", true],
      ["Done too", true],
      ["progress", false],
      ["question", false],
    ]);
    expect(result.counts.ignored).toMatchObject({ cancelled: 1, empty: 2 });
  });

  it("decides a cancelled task by its checkbox character only", async () => {
    const result = await readVault(fakeReaderVault({ "A.md": "- [ ] open with a cancel date ❌ 2026-12-05 📅 2026-12-06\n" }), WEEK, SETTINGS);
    expect(result.items.map((item) => item.text)).toEqual(["open with a cancel date"]);
  });

  it("takes the priority as read, 0 included, and leaves it out when there is none", async () => {
    const items = await readTasks({ "A.md": "- [ ] hi 🔺 📅 2026-12-05\n- [ ] med 🔼 📅 2026-12-05\n- [ ] low 🔽 📅 2026-12-05\n- [ ] none 📅 2026-12-05\n" });
    expect(items.map((item) => [item.text, item.priority])).toEqual([
      ["hi", 3],
      ["med", 1],
      ["low", 0],
      ["none", undefined],
    ]);
    expect("priority" in (items.find((item) => item.text === "none") as object)).toBe(false);
  });

  it("gives the time and end of a time block, and the line number counting from 1", async () => {
    const items = await readTasks({ "A.md": "text\n\n- [ ] 09:00 - 10:30 Meeting 📅 2026-12-05\n" });
    expect(items).toEqual([{ date: "2026-12-05", kind: "task", text: "Meeting", time: "09:00", end: "10:30", done: false, source: { path: "A.md", line: 3 }, placedBy: "due", timeFrom: "block" }]);
  });

  it("reads only the formats that are on", async () => {
    const note = { "A.md": "- [ ] emoji 📅 2026-12-05\n- [ ] field [due:: 2026-12-06]\n" };
    const only = (tasksEmoji: boolean, inlineFields: boolean): ReaderSettings => ({ ...SETTINGS, prefill: { ...SETTINGS.prefill, taskFormats: { tasksEmoji, inlineFields, dayPlanner: false } } });
    expect((await readTasks(note, only(true, false))).map((item) => item.date)).toEqual(["2026-12-05"]);
    expect((await readTasks(note, only(false, true))).map((item) => item.date)).toEqual(["2026-12-06"]);
    expect(await readTasks(note, only(false, false))).toEqual([]);
  });

  it("reads tasks in notes with Windows line endings, and old Mac ones", async () => {
    const lf = "- [ ] one 📅 2026-12-05\n- [ ] two 📅 2026-12-06\n";
    for (const content of [lf, lf.replace(/\n/g, "\r\n"), lf.replace(/\n/g, "\r")]) {
      expect((await readTasks({ "A.md": content })).map((item) => [item.text, item.source.line])).toEqual([
        ["one", 1],
        ["two", 2],
      ]);
    }
  });

  it("leaves out dated tasks outside the range, and counts them", async () => {
    const result = await readVault(fakeReaderVault({ "A.md": "- [ ] before 📅 2026-12-04\n- [ ] first 📅 2026-12-05\n- [ ] last 📅 2026-12-11\n- [ ] after 📅 2026-12-12\n" }), WEEK, SETTINGS);
    expect(result.items.map((item) => item.text)).toEqual(["first", "last"]);
    expect(result.counts.ignored.outOfRange).toBe(2);
  });

  it("counts the tasks, events and dates of the items", async () => {
    const result = await readVault(
      fakeReaderVault({ "A.md": "- [ ] t 📅 2026-12-05\n", "B.md": { content: "---\nx: y\n---\n", frontmatter: { date: ["2026-12-06", "2026-12-07T10:00"] } } }),
      WEEK,
      SETTINGS,
    );
    expect(result.counts).toMatchObject({ notes: 2, tasks: 1, events: 1, dates: 1, excerpts: 0 });
  });
});

describe("the order of the items", () => {
  const item = (fields: Partial<ReadItem> & { date: string; text: string }): ReadItem => ({ kind: "task", source: { path: "A.md", line: 1 }, ...fields });

  it("is by date, then time with no time first, then path, then line, then text", () => {
    const sorted = [
      item({ date: "2026-12-06", text: "z" }),
      item({ date: "2026-12-05", text: "b", time: "10:00" }),
      item({ date: "2026-12-05", text: "a", time: "09:00" }),
      item({ date: "2026-12-05", text: "no time, later path", source: { path: "B.md", line: 1 } }),
      item({ date: "2026-12-05", text: "no time, line 5", source: { path: "A.md", line: 5 } }),
      item({ date: "2026-12-05", text: "no time, line 2", source: { path: "A.md", line: 2 } }),
      item({ date: "2026-12-05", text: "property", kind: "date", source: { path: "A.md" } }),
      item({ date: "2026-12-05", text: "same line, b" }),
      item({ date: "2026-12-05", text: "same line, a" }),
    ].sort(compareItems);
    expect(sorted.map((candidate) => candidate.text)).toEqual(["property", "same line, a", "same line, b", "no time, line 2", "no time, line 5", "no time, later path", "a", "b", "z"]);
  });

  it("does not depend on the order of the vault or on the locale", () => {
    const a = item({ date: "2026-12-05", text: "x", source: { path: "Ä.md", line: 1 } });
    const b = item({ date: "2026-12-05", text: "x", source: { path: "Z.md", line: 1 } });
    // Code unit order: "Z" (0x5A) comes before "Ä" (0xC4), whatever the language of the machine.
    expect([a, b].sort(compareItems)).toEqual([b, a]);
  });

  it("compares equal for the same item", () => {
    const a = item({ date: "2026-12-05", text: "x" });
    expect(compareItems(a, { ...a })).toBe(0);
  });
});

describe("the range", () => {
  it("throws for a range that is not made of real days (a programming error, not a vault problem)", async () => {
    await expect(readVault(fakeReaderVault({}), { start: "2026-02-30", end: "2026-03-01" }, SETTINGS)).rejects.toBeInstanceOf(PlannerError);
    await expect(readVault(fakeReaderVault({}), { start: "2026-12-05", end: "soon" }, SETTINGS)).rejects.toBeInstanceOf(PlannerError);
  });

  it("is empty when the end is before the start", async () => {
    const result = await readVault(fakeReaderVault({ "Daily/2026-12-05.md": "- [ ] x\n" }), { start: "2026-12-11", end: "2026-12-05" }, SETTINGS);
    expect(result.items).toEqual([]);
    expect(result.dailyNotesInRange).toBe(0);
  });
});

describe("the excerpt", () => {
  const body = "# Day\n\n## Notes\n\nText of the day.\n";
  it("is read for each daily note of the range, by date", async () => {
    const result = await readVault(fakeReaderVault({ "Daily/2026-12-05.md": body, "Daily/2026-12-06.md": body.replace("Text of the day.", "Other text.") }), WEEK, SETTINGS);
    expect(Object.fromEntries(result.excerpts)).toEqual({ "2026-12-05": "Text of the day.", "2026-12-06": "Other text." });
    expect(result.counts.excerpts).toBe(2);
  });

  it("is not read for a note outside the range, or one that is not a daily note", async () => {
    const vault = fakeReaderVault({ "Daily/2026-12-04.md": body, "Daily/2026-12-12.md": body, "Other/2026-12-06.md": body, "Daily/archive/2026-12-06.md": body });
    const result = await readVault(vault, WEEK, SETTINGS);
    expect([...result.excerpts]).toEqual([]);
    expect(vault.reads).toEqual([]);
  });

  it("is off when the heading of the settings is empty", async () => {
    const vault = fakeReaderVault({ "Daily/2026-12-05.md": body });
    const result = await readVault(vault, WEEK, { ...SETTINGS, prefill: { ...SETTINGS.prefill, excerptHeading: "" } });
    expect([...result.excerpts]).toEqual([]);
    expect(vault.reads).toEqual([]);
  });

  it("uses the heading of the settings, whatever its capital letters", async () => {
    const vault = fakeReaderVault({ "Daily/2026-12-05.md": "## Diary\nWords\n## Notes\nOther\n" });
    const result = await readVault(vault, WEEK, { ...SETTINGS, prefill: { ...SETTINGS.prefill, excerptHeading: "DIARY" } });
    expect(Object.fromEntries(result.excerpts)).toEqual({ "2026-12-05": "Words" });
  });

  it("leaves out the tasks under the heading (they are items) and keeps the other lines", async () => {
    const result = await readVault(fakeReaderVault({ "Daily/2026-12-05.md": "## Notes\nWords\n- plain\n- [ ] a task\n- [x] done task\n" }), WEEK, SETTINGS);
    expect(Object.fromEntries(result.excerpts)).toEqual({ "2026-12-05": "Words\n- plain" });
    expect(result.items.map((item) => item.text)).toEqual(["a task", "done task"]);
  });

  it("has nothing for a daily note whose section holds only tasks", async () => {
    const result = await readVault(fakeReaderVault({ "Daily/2026-12-05.md": "## Notes\n- [ ] a task\n" }), WEEK, SETTINGS);
    expect([...result.excerpts]).toEqual([]);
  });

  it("has nothing for a daily note with no such heading or no text under it", async () => {
    const result = await readVault(fakeReaderVault({ "Daily/2026-12-05.md": "## Other\nx\n", "Daily/2026-12-06.md": "## Notes\n\n## Next\nx\n" }), WEEK, SETTINGS);
    expect([...result.excerpts]).toEqual([]);
    expect(result.dailyNotesInRange).toBe(2);
  });
});

describe("frontmatter that is not valid", () => {
  const bad = (content: string): Record<string, FakeNote> => ({ "A.md": { content } });

  it("is reported when the block holds text and the cache has no frontmatter for it", async () => {
    const result = await readVault(fakeReaderVault(bad("---\ndate: [oops\n---\n- [ ] still read 📅 2026-12-05\n")), WEEK, SETTINGS);
    expect(result.skipped).toMatchObject([{ path: "A.md", reason: "frontmatter" }]);
    expect(result.items.map((item) => item.text)).toEqual(["still read"]);
  });

  it("is not reported for an empty block, or one with only comments, or a block that is never closed", async () => {
    for (const content of ["---\n---\ntext\n", "---\n\n  \n---\ntext\n", "---\n# a comment\n---\ntext\n", "---\ndate: [oops\ntext\n"]) {
      const result = await readVault(fakeReaderVault(bad(content)), WEEK, SETTINGS);
      expect(result.skipped, content).toEqual([]);
    }
  });

  it("is not looked for when no property is read, and the note is not read for it", async () => {
    const vault = fakeReaderVault(bad("---\ndate: [oops\n---\n"));
    const result = await readVault(vault, WEEK, { ...SETTINGS, prefill: { ...SETTINGS.prefill, dateProperties: [] } });
    expect(result.skipped).toEqual([]);
    expect(vault.reads).toEqual([]);
  });

  it("is not reported for a note that has frontmatter", async () => {
    const vault = fakeReaderVault({ "A.md": { content: "---\ndate: 2026-12-05\n---\n", frontmatter: { date: "2026-12-05" } } });
    const result = await readVault(vault, WEEK, SETTINGS);
    expect(result.skipped).toEqual([]);
    expect(vault.reads).toEqual([]);
  });
});
