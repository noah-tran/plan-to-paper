// The finer rules of parseTaskLine: alternate emoji, recurrence boundaries, 12-hour times, code spans, whitespace,
// fields, links to a day, and where a time came from.
import { describe, expect, it } from "vitest";
import { parseTaskLine, type TaskFormats } from "./task-line";

const ALL: TaskFormats = { tasksEmoji: true, inlineFields: true, dayPlanner: true };
const NONE: TaskFormats = { tasksEmoji: false, inlineFields: false, dayPlanner: false };
const ONLY = (name: keyof TaskFormats): TaskFormats => ({ ...NONE, [name]: true });
const parse = (body: string, formats: TaskFormats = ALL) => parseTaskLine(`- [ ] ${body}`, formats);

describe("alternate date emoji", () => {
  it.each([
    ["\u{1F4C6}", "due"],
    ["\u{1F5D3}", "due"],
    ["⌛", "scheduled"],
  ])("%s is a %s date, spaced, glued, and with the variation selector", (emoji, kind) => {
    for (const marker of [`${emoji} 2026-12-05`, `${emoji}2026-12-05`, `${emoji}\uFE0F 2026-12-05`, `${emoji}\uFE0F2026-12-05`, `${emoji}\u00A02026-12-05`]) {
      expect(parse(`Task ${marker}`)).toMatchObject({ text: "Task", dates: { [kind]: "2026-12-05" } });
    }
  });

  it("an emoji that shares the lead surrogate with a date emoji is not a marker", () => {
    expect(parse("Pin \u{1F4CC} 2026-12-05")).toMatchObject({ text: "Pin \u{1F4CC} 2026-12-05", dates: {} });
    expect(parse("Round \u{1F4CD} 2026-12-05")).toMatchObject({ dates: {} });
  });

  it("the alternate emoji end a recurrence like the others", () => {
    expect(parse("Water \u{1F501} every week \u{1F5D3} 2026-12-05")).toMatchObject({ text: "Water", dates: { due: "2026-12-05" } });
    expect(parse("Water \u{1F501} every week ⌛ 2026-12-05")).toMatchObject({ text: "Water", dates: { scheduled: "2026-12-05" } });
  });

  it("they are not read when tasksEmoji is off", () => {
    expect(parse("Task \u{1F5D3} 2026-12-05", NONE)).toMatchObject({ text: "Task \u{1F5D3} 2026-12-05", dates: {} });
  });
});

describe("recurrence", () => {
  it.each([
    ["Water \u{1F501} every week [due:: 2026-12-05]", "Water", { due: "2026-12-05" }],
    ["Water \u{1F501} every week #garden", "Water #garden", {}],
    ["Water \u{1F501} every week [[Garden]]", "Water Garden", {}],
    ["Water \u{1F501} every week (see notes)", "Water (see notes)", {}],
    ["Water \u{1F501} every week ^id", "Water", {}],
    ["Water \u{1F501} every week ^id and more", "Water ^id and more", {}],
    ["Water \u{1F501} every 2 days, when done!", "Water", {}],
    ["Water \u{1F501} every week. Then rest", "Water. Then rest", {}],
    ["Water \u{1F501} every week - rest", "Water - rest", {}],
    ["Water \u{1F501} every week\u00A0\u{1F4C5} 2026-12-05", "Water", { due: "2026-12-05" }],
  ])("%j gives the text %j", (body, text, dates) => {
    expect(parse(body)).toMatchObject({ text, dates });
  });

  it("a recurrence alone leaves nothing", () => {
    expect(parse("\u{1F501} every month")).toMatchObject({ text: "" });
  });
});

describe("12-hour times", () => {
  it.each([
    ["9:00 pm Dinner", "Dinner", "21:00", undefined],
    ["09:00pm Dinner", "Dinner", "21:00", undefined],
    ["9:00 PM Dinner", "Dinner", "21:00", undefined],
    ["9:00 am Breakfast", "Breakfast", "09:00", undefined],
    ["12:00 am Midnight", "Midnight", "00:00", undefined],
    ["12:30 AM Late", "Late", "00:30", undefined],
    ["12:00 pm Noon", "Noon", "12:00", undefined],
    ["12:59 pm Noon", "Noon", "12:59", undefined],
    ["1:00 pm Lunch", "Lunch", "13:00", undefined],
    ["11:59 pm Late", "Late", "23:59", undefined],
    ["7:30 pm Dinner", "Dinner", "19:30", undefined],
    ["7:30 p.m. Dinner", "Dinner", "19:30", undefined],
    ["7:30p.m. Dinner", "Dinner", "19:30", undefined],
    ["7:30 A.M. Run", "Run", "07:30", undefined],
    ["7:30 a.m. - Run", "Run", "07:30", undefined],
    ["9:00 - 10:30 pm Evening", "Evening", "21:00", "22:30"],
    ["9:00 - 10:30 p.m. Evening", "Evening", "21:00", "22:30"],
    ["9:00am - 10:30am Morning", "Morning", "09:00", "10:30"],
    ["9:00 am - 10:30 Morning", "Morning", "09:00", "10:30"],
    ["9:00 pm - 10:30 Evening", "Evening", "21:00", "22:30"],
    ["9:00 - 5:00 pm Workday", "Workday", "09:00", "17:00"],
    ["11:30 - 12:30 pm Noon block", "Noon block", "11:30", "12:30"],
    ["11:00 - 1:00 pm Lunch window", "Lunch window", "11:00", "13:00"],
    ["10:00 - 12:00 pm Before noon", "Before noon", "10:00", "12:00"],
    ["10:00 am - 2:00 Late morning", "Late morning", "10:00", "14:00"],
    ["11:00 - 12:30 am Late show", "Late show", "23:00", "00:30"],
    ["9:00 - 10:30 pm Evening again", "Evening again", "21:00", "22:30"],
    ["12:00 - 1:00 am Past midnight again", "Past midnight again", "00:00", "01:00"],
    ["9:00 pm - 8:00 Overnight", "Overnight", "21:00", "08:00"],
    ["9:00 pm - 9:00 Half day", "Half day", "21:00", "09:00"],
    ["9:00 am - 9:00 Same clock", "Same clock", "09:00", "21:00"],
    ["9:00 p.m Dinner", "Dinner", "21:00", undefined],
    ["9:00 a.m Breakfast", "Breakfast", "09:00", undefined],
    ["9:00 a.m - 5:00 p.m Workday", "Workday", "09:00", "17:00"],
    ["11:00 am - 1:00 pm Lunch", "Lunch", "11:00", "13:00"],
    ["12:00 - 1:00 am Past midnight", "Past midnight", "00:00", "01:00"],
    ["13:00 - 2:00 pm Afternoon", "Afternoon", "13:00", "14:00"],
    ["0:30 - 1:00 pm Odd", "Odd", "00:30", "13:00"],
    ["1:00 - 5:00 pm Afternoon block", "Afternoon block", "13:00", "17:00"],
  ])("%j gives %j from %s to %s", (body, text, time, end) => {
    const task = parse(body, ONLY("dayPlanner"));
    expect(task).toMatchObject({ text, time, timeFrom: "block" });
    if (end === undefined) expect(task).not.toHaveProperty("end");
    else expect(task).toMatchObject({ end });
  });

  it.each([
    "13:00 pm Nope",
    "0:30 am Nope",
    "00:30 pm Nope",
    "10:60 pm Nope",
    "9:00 - 13:00 pm Nope",
    "9:00 pm - 25:00 Nope",
    "9:00 - 0:30 pm Nope",
    "25:00 - 1:00 pm Nope",
    "10:75 - 1:00 pm Nope",
    "9:00 - 10:75 pm Nope",
    "9:00 pm - 24:00 Nope",
  ])("%j is not a time block", (body) => {
    expect(parse(body, ONLY("dayPlanner"))).toEqual({ status: "open", statusChar: " ", text: body, dates: {} });
  });

  it("a suffix is only a suffix when a word does not go on", () => {
    expect(parse("9:00 amazing", ONLY("dayPlanner"))).toMatchObject({ text: "amazing", time: "09:00" });
    expect(parse("9:00 a message", ONLY("dayPlanner"))).toMatchObject({ text: "a message", time: "09:00" });
    expect(parse("9:00 pmx", ONLY("dayPlanner"))).toMatchObject({ text: "pmx", time: "09:00" });
    expect(parse("9:00 a.mx", ONLY("dayPlanner"))).toMatchObject({ text: "a.mx", time: "09:00" });
  });

  it("glued and spaced suffixes give the same task", () => {
    expect(parse("09:00pm Dinner", ONLY("dayPlanner"))).toEqual(parse("09:00 pm Dinner", ONLY("dayPlanner")));
    expect(parse("09:00-10:30pm Dinner", ONLY("dayPlanner"))).toEqual(parse("09:00 - 10:30 pm Dinner", ONLY("dayPlanner")));
  });

  it("is not read when dayPlanner is off", () => {
    expect(parse("9:00 pm Dinner", NONE)).toMatchObject({ text: "9:00 pm Dinner" });
  });
});

describe("code spans, escapes and blanks in the text", () => {
  it("does not read markers inside a code span", () => {
    expect(parse("Explain `\u{1F4C5} 2026-12-05` syntax")).toMatchObject({ text: "Explain \u{1F4C5} 2026-12-05 syntax", dates: {} });
    expect(parse("Explain `[due:: 2026-12-05]` syntax")).toMatchObject({ text: "Explain [due:: 2026-12-05] syntax", dates: {} });
    expect(parse("Explain ``a ` \u{1F4C5} 2026-12-05`` syntax")).toMatchObject({ dates: {} });
    expect(parse("Explain `\u{1F53A}` priority")).not.toHaveProperty("priority");
  });

  it("reads markers around a code span and after an unmatched backtick", () => {
    expect(parse("Run `npm test` \u{1F4C5} 2026-12-05")).toMatchObject({ text: "Run npm test", dates: { due: "2026-12-05" } });
    expect(parse("Odd ` tick \u{1F4C5} 2026-12-05")).toMatchObject({ text: "Odd ` tick", dates: { due: "2026-12-05" } });
  });

  it("a backslash makes a bracket text, and is removed as an escape", () => {
    expect(parse("Plain \\[due:: 2026-12-05]")).toMatchObject({ text: "Plain [due:: 2026-12-05]", dates: {} });
    expect(parse("Plain \\(scheduled:: 2026-12-05)")).toMatchObject({ text: "Plain (scheduled:: 2026-12-05)", dates: {} });
    expect(parse("Plain \\\\[due:: 2026-12-05]")).toMatchObject({ text: "Plain \\", dates: { due: "2026-12-05" } });
  });

  it.each([
    ["A  \u{1F4C5} 2026-12-05  B", "A B"],
    ["Run `npm test `", "Run npm test"],
    ["Check ![](shot.png) layout", "Check layout"],
    ["Check [](url) layout", "Check layout"],
    ["a   b\t\tc", "a b c"],
    ["a \u00A0 b", "a b"],
    ["Hidden %%secret%% word", "Hidden word"],
    ["Hidden   %%secret%%   word", "Hidden word"],
  ])("%j has the text %j", (body, text) => {
    expect(parse(body)?.text).toBe(text);
  });

  it("collapses the blanks inside a code span too, and trims after the code is restored", () => {
    expect(parse("`  a  b  `")?.text).toBe("a b");
  });

  it("keeps a single blank of any kind as written", () => {
    expect(parse("a\u00A0b", NONE)?.text).toBe("a\u00A0b");
  });
});

describe("fields", () => {
  it.each([
    ["[priority:: highest]", 3],
    ["[priority:: High]", 2],
    ["(priority:: medium)", 1],
    ["[ priority :: low ]", 0],
    ["[priority::lowest]", 0],
  ])("%s gives the priority %i", (field, priority) => {
    expect(parse(`Task ${field}`)).toMatchObject({ text: "Task", priority });
  });

  it("the first priority wins across emoji and fields", () => {
    expect(parse("Task ⏫ [priority:: low]")).toMatchObject({ text: "Task", priority: 2 });
    expect(parse("Task [priority:: low] ⏫")).toMatchObject({ text: "Task", priority: 0 });
    expect(parse("Task [priority:: high] [priority:: low]")).toMatchObject({ text: "Task", priority: 2 });
  });

  it.each(["[priority:: urgent]", "[priority:: ]", "[priority:: high", "[priority:: high extra]"])("%s is not a priority", (field) => {
    expect(parse(`Task ${field}`)).toMatchObject({ text: `Task ${field}` });
    expect(parse(`Task ${field}`)).not.toHaveProperty("priority");
  });

  it("is not read when inlineFields is off", () => {
    expect(parse("Task [priority:: high]", ONLY("tasksEmoji"))).toMatchObject({ text: "Task [priority:: high]" });
  });

  it("removes the fields and markers that the planner does not use, with their values", () => {
    expect(parse("Task [repeat:: every week] [id:: abc] (dependsOn:: x,y) [onCompletion:: delete]", ONLY("inlineFields"))).toMatchObject({ text: "Task" });
    expect(parse("Task \u{1F194} abc-1 ⛔ def_2 , ghi3 \u{1F3C1} keep", ONLY("tasksEmoji"))).toMatchObject({ text: "Task" });
    expect(parse("Task \u{1F194}\uFE0F abc ⛔\uFE0F x \u{1F3C1}\uFE0F delete", ONLY("tasksEmoji"))).toMatchObject({ text: "Task" });
  });

  it("keeps them in the text when their format is off", () => {
    expect(parse("Task [repeat:: every week]", ONLY("tasksEmoji"))).toMatchObject({ text: "Task [repeat:: every week]" });
    expect(parse("Task \u{1F194} abc", ONLY("inlineFields"))).toMatchObject({ text: "Task \u{1F194} abc" });
  });

  it("does not take a marker without its value", () => {
    expect(parse("Task \u{1F194}")).toMatchObject({ text: "Task \u{1F194}" });
    expect(parse("Task ⛔ , x")).toMatchObject({ text: "Task ⛔ , x" });
    expect(parse("Task \u{1F3C1} 42")).toMatchObject({ text: "Task \u{1F3C1} 42" });
    expect(parse("Task [id::]")).toMatchObject({ text: "Task [id::]" });
  });

  it("an id marker only takes the ids after it and stops at the next marker", () => {
    expect(parse("Task ⛔ a,b \u{1F4C5} 2026-12-05 more")).toMatchObject({ text: "Task more", dates: { due: "2026-12-05" } });
  });
});

describe("links to a day", () => {
  it.each([
    ["[due:: [[2026-12-05]]]", "due"],
    ["(scheduled:: [[2026-12-05]])", "scheduled"],
    ["[start:: [[2026-12-05|Sat]]]", "start"],
    ["[ created ::  [[2026-12-05]]  ]", "created"],
    ["[completion:: [[2026-12-05|the fifth]]]", "done"],
    ["(cancelled:: [[2026-12-05]])", "cancelled"],
  ])("%s gives a %s date", (field, kind) => {
    expect(parse(`Task ${field}`)).toMatchObject({ text: "Task", dates: { [kind]: "2026-12-05" } });
  });

  it("does not give a time, and the first date of a kind still wins", () => {
    expect(parse("Task [due:: [[2026-12-05]]] [due:: 2026-12-06T10:00]")).toEqual({ status: "open", statusChar: " ", text: "Task", dates: { due: "2026-12-05" } });
  });

  it.each(["[due:: [[2026-02-30]]]", "[due:: [[Friday]]]", "[due:: [[2026-12-05]]", "[due:: [[2026-12-05]] x]", "[due:: [[2026-12-05|a[b]]]]", "[due:: [[2026-12-05T09:30]]]"])("%s is not a field", (field) => {
    expect(parse(`Task ${field}`)?.dates).toEqual({});
  });

  it("a field with a single colon is not read", () => {
    expect(parse("Task [due: 2026-12-05]")).toMatchObject({ text: "Task [due: 2026-12-05]", dates: {} });
    expect(parse("Task (due: 2026-12-05)")).toMatchObject({ text: "Task (due: 2026-12-05)", dates: {} });
  });

  it("a bare field with no brackets is not read", () => {
    expect(parse("Task due:: 2026-12-05")).toMatchObject({ text: "Task due:: 2026-12-05", dates: {} });
    expect(parse("due:: 2026-12-05 Task")).toMatchObject({ text: "due:: 2026-12-05 Task", dates: {} });
  });

  it("a link to a day that is not in a field is text", () => {
    expect(parse("See [[2026-12-05]] today")).toMatchObject({ text: "See 2026-12-05 today", dates: {} });
  });
});

describe("where a time came from", () => {
  it("is the block, or the field of the date that it belongs to", () => {
    expect(parse("09:00 Task")).toMatchObject({ time: "09:00", timeFrom: "block" });
    expect(parse("Task [due:: 2026-12-05T10:00]")).toMatchObject({ time: "10:00", timeFrom: "due" });
    expect(parse("Task [scheduled:: 2026-12-05T11:00]")).toMatchObject({ time: "11:00", timeFrom: "scheduled" });
    expect(parse("Task [start:: 2026-12-05T12:00]")).toMatchObject({ time: "12:00", timeFrom: "start" });
  });

  it("is the field that set its date first, and the block when there is one", () => {
    expect(parse("Task [start:: 2026-12-05T08:00] [due:: 2026-12-06T17:00]")).toMatchObject({ time: "08:00", timeFrom: "start" });
    expect(parse("Task [due:: 2026-12-05] [due:: 2026-12-06T17:00]")).not.toHaveProperty("time");
    expect(parse("09:00 Task [due:: 2026-12-05T17:00]")).toMatchObject({ time: "09:00", timeFrom: "block" });
  });

  it("is absent exactly when there is no time", () => {
    for (const body of ["Task", "Task [due:: 2026-12-05]", "Task [created:: 2026-12-05T10:00]", "Task [due:: 2026-12-05T10:00Z]", "Task [due:: 2026-12-05T10:00+01:00]"]) {
      const task = parse(body);
      expect(task).not.toHaveProperty("time");
      expect(task).not.toHaveProperty("timeFrom");
    }
  });
});

describe("input that a mutation of the scanners would change", () => {
  it("rejects seconds of 60 and an offset hour of 24 in a field", () => {
    expect(parse("Task [due:: 2026-12-05T09:30:60]")?.dates).toEqual({});
    expect(parse("Task [due:: 2026-12-05T09:30:59]")?.dates).toEqual({ due: "2026-12-05" });
    expect(parse("Task [due:: 2026-12-05T09:30+24:00]")?.dates).toEqual({});
    expect(parse("Task [due:: 2026-12-05T09:30+23:59]")?.dates).toEqual({ due: "2026-12-05" });
    expect(parse("Task [due:: 2026-12-05T09:30+23:60]")?.dates).toEqual({});
  });

  it("ends the line at a bare carriage return", () => {
    expect(parseTaskLine("- [ ] First \u{1F4C5} 2026-12-05\r- [ ] Second", ALL)).toMatchObject({ text: "First", dates: { due: "2026-12-05" } });
    expect(parseTaskLine("- [ ] First\r\u{1F4C5} 2026-12-05", ALL)?.dates).toEqual({});
    expect(parseTaskLine("Intro\r- [ ] Second", ALL)).toBeNull();
  });

  it("keeps a caret that has no blank before it", () => {
    expect(parse("Power 2^10")?.text).toBe("Power 2^10");
    expect(parse("Power x ^10")?.text).toBe("Power x");
  });
});

describe("ids, dependencies and completion actions", () => {
  it.each([
    "🏁 Finish the report",
    "Plan the race 🏁 finish line",
    "⛔ Do not sign the lease",
    "🆔 Renew passport",
    "Stop ⛔ and think twice",
    "Done 🏁 Keeping going",
    "Done 🏁 deleted files",
    "Task 🆔 abc ^blk and more words",
    "Stop ⛔ and ^x go",
    "Task 🆔 abc ^",
    "🏁 Keep going",
    "Task 🏁 later",
    "Task 🏁 soon #tag",
    "Task 🏁 delete the draft",
    "Task 🆔 abc (note)",
    "Task 🏁 DELETE the draft",
    "🏁 Delete old backups",
    "Task 🏁 delete-me",
    "Task 🏁 keep2",
    "Task 🏁 keep, then rest",
    "🆔 Passport (renew soon)",
    "⛔ Stop (until Friday)",
    "🆔 Passport [note]",
    "🆔 Passport [note:: x]",
    "🆔 Passport (due: friday)",
    "⛔ a,,b",
    "⛔ a, ,b",
  ])("%j stays as written", (body) => {
    expect(parse(body)).toEqual({ status: "open", statusChar: " ", text: body, dates: {} });
  });

  it.each([
    ["Task 🆔 abc", "Task"],
    ["Task 🆔 abc ⏫", "Task"],
    ["Task 🆔 abc #tag", "Task #tag"],
    ["Task 🆔 abc [due:: 2026-12-05]", "Task"],
    ["Task 🆔 abc ^blk", "Task"],
    ["Task 🆔 abc 📅 2026-12-05", "Task"],
    ["Task ⛔ a, b-2 , c_3", "Task"],
    ["Task ⛔ a 🏁 keep", "Task"],
    ["Task 🏁 KEEP", "Task"],
    ["Task 🏁 Delete", "Task"],
    ["Task 🆔 abc ⛔ d 🏁 delete 🔁 every week", "Task"],
    ["🆔 abc 🔁 every week", ""],
    ["🆔 abc 🆔 def", ""],
    ["Task 🏁 delete", "Task"],
    ["Task 🏁 keep ⏫", "Task"],
    ["Task 🏁 finished ⏫", "Task 🏁 finished"],
    ["Task 🏁 delete #tag", "Task #tag"],
    ["Task 🏁 keep [due:: 2026-12-05]", "Task"],
    ["Task 🏁 keep (id:: x)", "Task"],
    ["Task 🆔 abc (scheduled:: 2026-12-05)", "Task"],
    ["Task 🆔 abc [ priority :: high ]", "Task"],
    ["Task 🆔 abc [repeat:: every day]", "Task"],
    ["Task 🆔 abc [due:: soon]", "Task [due:: soon]"],
  ])("%j gives the text %j", (body, text) => {
    expect(parse(body)).toMatchObject({ text });
  });

  it("a link after a symbol is plain words, so the symbol stays and the link loses its brackets", () => {
    expect(parse("🆔 Renew [[Passport]]")).toMatchObject({ text: "🆔 Renew Passport" });
  });
});

describe("code and escapes read in one pass", () => {
  const T = "`";
  const B = "\\";
  it("keeps the backslash before the closing backtick of a code span", () => {
    expect(parse(`Clean ${T}C:${B}${T} and ${T}D:${B}${T}`)).toMatchObject({ text: `Clean C:${B} and D:${B}`, dates: {} });
  });

  it("reads a marker after a code span that ends in a backslash", () => {
    expect(parse(`Open ${T}C:${B}${T} 📅 2026-12-05`)).toMatchObject({ text: `Open C:${B}`, dates: { due: "2026-12-05" } });
  });

  it("an escaped backtick is not a code span", () => {
    expect(parse(`Path ${B}${T}not code${B}${T} here`)).toMatchObject({ text: `Path ${T}not code${T} here` });
  });
});
