import { describe, expect, it } from "vitest";
import { parseTaskLine, type TaskFormats } from "./task-line";

const ALL: TaskFormats = { tasksEmoji: true, inlineFields: true, dayPlanner: true };
const NONE: TaskFormats = { tasksEmoji: false, inlineFields: false, dayPlanner: false };
const ONLY = (name: keyof TaskFormats): TaskFormats => ({ ...NONE, [name]: true });

const MIXED = "- [ ] 09:00 - 10:30 Review ⏫ 📅 2026-12-05 [scheduled:: 2026-12-04T08:00]";

describe("parseTaskLine: formats switched off", () => {
  it("reads only the status and the text when every format is off", () => {
    expect(parseTaskLine(MIXED, NONE)).toEqual({
      status: "open",
      statusChar: " ",
      text: "09:00 - 10:30 Review ⏫ 📅 2026-12-05 [scheduled:: 2026-12-04T08:00]",
      dates: {},
    });
  });

  it("tasksEmoji only: leaves the time block and the field in the text", () => {
    expect(parseTaskLine(MIXED, ONLY("tasksEmoji"))).toEqual({
      status: "open",
      statusChar: " ",
      text: "09:00 - 10:30 Review [scheduled:: 2026-12-04T08:00]",
      dates: { due: "2026-12-05" },
      priority: 2,
    });
  });

  it("inlineFields only: leaves the emoji and the time block in the text, and takes the time of the field", () => {
    expect(parseTaskLine(MIXED, ONLY("inlineFields"))).toEqual({
      status: "open",
      statusChar: " ",
      text: "09:00 - 10:30 Review ⏫ 📅 2026-12-05",
      dates: { scheduled: "2026-12-04" },
      time: "08:00",
      timeFrom: "scheduled",
    });
  });

  it("dayPlanner only: leaves the emoji and the field in the text", () => {
    expect(parseTaskLine(MIXED, ONLY("dayPlanner"))).toEqual({
      status: "open",
      statusChar: " ",
      text: "Review ⏫ 📅 2026-12-05 [scheduled:: 2026-12-04T08:00]",
      dates: {},
      time: "09:00",
      timeFrom: "block",
      end: "10:30",
    });
  });

  it("keeps the exact characters of a marker that is not read (NBSP and the variation selector)", () => {
    const line = "- [ ] Call 📅\uFE0F\u00A02026-12-05";
    expect(parseTaskLine(line, NONE)?.text).toBe("Call 📅\uFE0F\u00A02026-12-05");
    expect(parseTaskLine(line, ONLY("inlineFields"))?.text).toBe("Call 📅\uFE0F\u00A02026-12-05");
  });

  it("keeps a recurrence in the text when tasksEmoji is off", () => {
    expect(parseTaskLine("- [ ] Water 🔁 every week", ONLY("dayPlanner"))?.text).toBe("Water 🔁 every week");
  });
});

describe("parseTaskLine: several markers", () => {
  it("the first date of a kind wins and every duplicate is removed from the text", () => {
    const task = parseTaskLine("- [ ] A 📅 2026-12-05 B 📅 2026-12-06 C", ALL);
    expect(task?.dates).toEqual({ due: "2026-12-05" });
    expect(task?.text).toBe("A B C");
  });

  it("the first one wins across emoji and fields, whichever comes first", () => {
    expect(parseTaskLine("- [ ] X 📅 2026-12-05 [due:: 2026-12-06]", ALL)?.dates).toEqual({ due: "2026-12-05" });
    expect(parseTaskLine("- [ ] X [due:: 2026-12-06] 📅 2026-12-05", ALL)?.dates).toEqual({ due: "2026-12-06" });
  });

  it("an invalid first date does not take the slot: the next valid one wins", () => {
    const task = parseTaskLine("- [ ] X 📅 2026-02-30 📅 2026-03-01", ALL);
    expect(task?.dates).toEqual({ due: "2026-03-01" });
    expect(task?.text).toBe("X 📅 2026-02-30");
  });

  it("the first priority wins and all are removed", () => {
    const task = parseTaskLine("- [ ] X 🔼 Y ⏫ Z 🔽", ALL);
    expect(task?.priority).toBe(1);
    expect(task?.text).toBe("X Y Z");
  });

  it("reads the six kinds of date from one line", () => {
    const line = "- [x] All ➕ 2026-01-01 🛫 2026-01-02 ⏳ 2026-01-03 📅 2026-01-04 ✅ 2026-01-05 ❌ 2026-01-06";
    expect(parseTaskLine(line, ALL)).toEqual({
      status: "done",
      statusChar: "x",
      text: "All",
      dates: { created: "2026-01-01", start: "2026-01-02", scheduled: "2026-01-03", due: "2026-01-04", done: "2026-01-05", cancelled: "2026-01-06" },
    });
  });

  it("the time of a time block wins over the time of a field", () => {
    expect(parseTaskLine("- [ ] 08:00 X [due:: 2026-12-05T15:00]", ALL)).toMatchObject({ time: "08:00" });
    expect(parseTaskLine("- [ ] 08:00 X [due:: 2026-12-05T15:00]", ONLY("inlineFields"))).toMatchObject({ time: "15:00" });
  });

  it("a time block that is not at the start is not a time block", () => {
    expect(parseTaskLine("- [ ] Call 08:00 - 09:00", ALL)).toMatchObject({ text: "Call 08:00 - 09:00" });
    expect(parseTaskLine("- [ ] ⏫ 08:00 Call", ALL)).toMatchObject({ text: "08:00 Call" });
  });
});

describe("parseTaskLine: priority mapping", () => {
  it.each([
    ["🔺", 3],
    ["⏫", 2],
    ["🔼", 1],
    ["🔽", 0],
    ["⏬", 0],
  ])("%s is %i", (emoji, priority) => {
    expect(parseTaskLine(`- [ ] X ${emoji}`, ALL)?.priority).toBe(priority);
    expect(parseTaskLine(`- [ ] X ${emoji}\uFE0F`, ALL)?.priority).toBe(priority);
  });

  it("has no priority field without a marker", () => {
    expect(parseTaskLine("- [ ] X", ALL)).not.toHaveProperty("priority");
  });
});

describe("parseTaskLine: dates that are not real", () => {
  it.each(["2026-02-30", "2026-13-01", "2026-00-10", "2026-04-31", "2027-02-29", "2026-12-32", "0000-01-01"])("%s is left in the text", (date) => {
    const task = parseTaskLine(`- [ ] X 📅 ${date}`, ALL);
    expect(task?.dates).toEqual({});
    expect(task?.text).toBe(`X 📅 ${date}`);
    const field = parseTaskLine(`- [ ] X [due:: ${date}]`, ALL);
    expect(field?.dates).toEqual({});
    expect(field?.text).toBe(`X [due:: ${date}]`);
  });

  it("accepts a 29 February of a leap year and the end of a month", () => {
    expect(parseTaskLine("- [ ] X 📅 2028-02-29 ⏳ 2026-04-30", ALL)?.dates).toEqual({ due: "2028-02-29", scheduled: "2026-04-30" });
  });
});

describe("parseTaskLine: lines and line breaks", () => {
  it("stops at the first line break", () => {
    expect(parseTaskLine("- [ ] First 📅 2026-12-05\r\n- [ ] Second", ALL)).toEqual({
      status: "open",
      statusChar: " ",
      text: "First",
      dates: { due: "2026-12-05" },
    });
    expect(parseTaskLine("- [ ] First\n📅 2026-12-05", ALL)?.dates).toEqual({});
  });

  it("does not read a task from the second line", () => {
    expect(parseTaskLine("Intro\n- [ ] Second", ALL)).toBeNull();
  });

  it("returns null for the empty string and for blanks", () => {
    expect(parseTaskLine("", ALL)).toBeNull();
    expect(parseTaskLine("   ", ALL)).toBeNull();
    expect(parseTaskLine(">", ALL)).toBeNull();
  });

  it("reads a task after a byte order mark", () => {
    expect(parseTaskLine("\uFEFF- [ ] First", ALL)?.text).toBe("First");
  });
});

describe("parseTaskLine: text", () => {
  it("keeps surrogate pairs and joined emoji whole next to markers", () => {
    expect(parseTaskLine("- [ ] 😀 party 👨‍👩‍👧 📅 2026-12-05 🎉", ALL)).toMatchObject({ text: "😀 party 👨‍👩‍👧 🎉", dates: { due: "2026-12-05" } });
  });

  it("is not confused by an emoji that is not a marker but shares a lead surrogate", () => {
    expect(parseTaskLine("- [ ] 📌 2026-12-05 and 📍", ALL)).toMatchObject({ text: "📌 2026-12-05 and 📍", dates: {} });
  });

  it("puts a space back where a removed marker sat between two words", () => {
    expect(parseTaskLine("- [ ] one 📅 2026-12-05(two)", ALL)?.text).toBe("one (two)");
    expect(parseTaskLine("- [ ] one 📅 2026-12-05, two", ALL)?.text).toBe("one, two");
  });

  it("returns an empty text for a task that holds only markers", () => {
    expect(parseTaskLine("- [ ] 📅 2026-12-05 ⏫", ALL)).toMatchObject({ text: "", dates: { due: "2026-12-05" }, priority: 2 });
  });

  it("does not pollute the text with a recurrence and stops it at the next marker", () => {
    expect(parseTaskLine("- [ ] A 🔁 every week on Monday ⏳ 2026-12-05 B", ALL)).toMatchObject({ text: "A B", dates: { scheduled: "2026-12-05" } });
  });
});

describe("parseTaskLine: robustness", () => {
  const ALPHABET = ["- ", "[", "]", "(", ")", " ", "x", "::", "due", "📅", "\uFE0F", "\u00A0", "2026-12-05", "T09:30", "09:00", " - ", "–", "*", "_", "`", "~", "=", "%", "\\", "^", "!", "#", "\uD83D", "\uDCC5", "\n", "\r", "🔁", "⏫", "<", ">", "|", "🗓", "⌛", "📆", "🆔", "⛔", "🏁", "am", "pm", "a.m.", "12:00", "[[", "]]", "|", "priority", "repeat", "high", "::", "2026-12-05]", "\u2028", "\u3000", "\u202F"];

  it("never throws, on seeded random lines", () => {
    let seed = 12345;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    for (let n = 0; n < 4000; n++) {
      let line = n % 3 === 0 ? "- [ ] " : n % 3 === 1 ? "> * [x] " : "";
      const length = next() % 30;
      for (let i = 0; i < length; i++) line += ALPHABET[next() % ALPHABET.length];
      for (const formats of [ALL, NONE]) {
        const task = parseTaskLine(line, formats);
        if (task) {
          expect(task.text).toBe(task.text.trim());
          // No two blanks in a row, of any kind.
          expect(task.text).not.toMatch(/\s\s/);
          for (const date of Object.values(task.dates)) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
      }
    }
  });

  it("never throws on lone surrogates and control characters", () => {
    for (const junk of ["\uD83D", "\uDCC5", "\u0000", " ", "- [\uD83D] x", "- [ ] 📅\uD83D2026-12-05", "- [ ] [due::", "- [ ] (due:: 2026-12-05T", "- [ ] 9:"]) {
      expect(() => parseTaskLine(junk, ALL)).not.toThrow();
    }
  });

  // Each of these is a 100,000-character line built to make a careless pattern take quadratic time or more. The limit is generous
  // (a linear parser needs a few milliseconds); a quadratic one would need many seconds.
  const BIG = 100_000;
  const cases: [string, string][] = [
    ["plain words", "word ".repeat(BIG / 5)],
    ["open brackets", "[".repeat(BIG)],
    ["open parentheses", "(".repeat(BIG)],
    ["field starts", "[due:: ".repeat(BIG / 7)],
    ["field starts with blanks", "[ ".repeat(BIG / 2)],
    ["blanks only", " ".repeat(BIG)],
    ["blanks after a field start", "[" + " ".repeat(BIG)],
    ["wiki starts", "[[".repeat(BIG / 2)],
    ["link starts", "[a](".repeat(BIG / 4)],
    ["links without closing", "[a](" + "[b]".repeat(BIG / 3)],
    ["stars", "*".repeat(BIG)],
    ["star words", "*a ".repeat(BIG / 3)],
    ["star then blanks", "*a" + " ".repeat(BIG)],
    ["underscores", "_ ".repeat(BIG / 2)],
    ["underscore words", "_a ".repeat(BIG / 3)],
    ["backticks", "`".repeat(BIG)],
    ["backtick runs of growing length", Array.from({ length: 440 }, (_, i) => "`".repeat(i + 1) + "a").join("")],
    ["tildes and equals", "~=".repeat(BIG / 2)],
    ["percent signs", "%".repeat(BIG)],
    ["escapes", "\\".repeat(BIG)],
    ["date emoji", "📅".repeat(BIG / 2)],
    ["date emoji with dates", "📅 2026-12-05 ".repeat(BIG / 14)],
    ["date emoji with days that are not real", "📅 2026-02-30 ".repeat(BIG / 14)],
    ["recurrence", "🔁 every ".repeat(BIG / 9)],
    ["recurrence and one more", "🔁 " + "every ".repeat(BIG / 6) + "🔁"],
    ["fields with dates", "[due:: 2026-12-05] ".repeat(BIG / 18)],
    ["fields with long keys", "[abcdefghijklmnopqrstuvwxyz:: ".repeat(BIG / 30)],
    ["time block starts", "09:00 - ".repeat(BIG / 8)],
    ["digits", "1".repeat(BIG)],
    ["block id", "^".repeat(BIG)],
    ["id characters", "a ^" + "a".repeat(BIG)],
    ["angle brackets", "<".repeat(BIG)],
  ];

  it.each(cases)("a 100k-character line of %s is parsed quickly", (_name, body) => {
    const prefixes = ["- [ ] ", "- [ ] 09:00 - 10:00 ", ">> - [x] "];
    const started = performance.now();
    for (const prefix of prefixes) {
      const line = prefix + body;
      expect(line.length).toBeGreaterThanOrEqual(BIG * 0.9);
      parseTaskLine(line, ALL);
      parseTaskLine(line, NONE);
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("a 100k-character line of indent and quote marks is parsed quickly", () => {
    const started = performance.now();
    parseTaskLine(" ".repeat(BIG) + "- [ ] x", ALL);
    parseTaskLine("> ".repeat(BIG / 2) + "no box", ALL);
    parseTaskLine("- " + "[ ] ".repeat(BIG / 4), ALL);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("a long line still gives the right answer", () => {
    const task = parseTaskLine(`- [ ] ${"word ".repeat(BIG / 5)}📅 2026-12-05`, ALL);
    expect(task?.dates).toEqual({ due: "2026-12-05" });
    expect(task?.text.endsWith("word")).toBe(true);
  });
});
