// Where an item of a day goes and in which order: the slots, the hour of a time, the order of a day's items.
import { describe, expect, it } from "vitest";
import { compareDayItems, hourOf, orderDayItems, slotOf, type DaySlot, type Placeable } from "./place";

type Kind = Placeable["kind"];
const KINDS: readonly Kind[] = ["task", "event", "date"];

/** A placeable item with a text, so that an order can be read from the texts. */
const make = (text: string, fields: Partial<Placeable> = {}): Placeable & { readonly text: string } => ({ kind: "task", text, ...fields });
const texts = (items: readonly { readonly text: string }[]): string[] => items.map((i) => i.text);

describe("hourOf", () => {
  it("is the hour a time starts in", () => {
    expect(hourOf({ kind: "event", time: "09:30" })).toBe(9);
    expect(hourOf({ kind: "event", time: "9:05" })).toBe(9);
    expect(hourOf({ kind: "task", time: "00:00" })).toBe(0);
    expect(hourOf({ kind: "task", time: "23:59" })).toBe(23);
    expect(hourOf({ kind: "event", time: "12:00", end: "13:00" })).toBe(12);
  });

  it("is undefined when there is no time, or the time is not a time of day", () => {
    for (const time of [undefined, "", "24:00", "25:00", "99:99", "09:60", "09:75", "9:5", "09:30:00", "ab:cd", " 09:30", "09:30 ", "-1:00", "0930", "09.30", "٠٩:٣٠"]) {
      expect(hourOf(time === undefined ? { kind: "event" } : { kind: "event", time }), String(time)).toBeUndefined();
    }
  });
});

describe("slotOf", () => {
  const timed: readonly (string | undefined)[] = ["09:30", "0:00", "23:59"];
  const untimed: readonly (string | undefined)[] = [undefined, "", "24:00", "9:7", "soon"];

  it("puts every item with a time of day in the schedule, whatever its kind, priority or state", () => {
    for (const kind of KINDS) {
      for (const time of timed) {
        for (const priority of [undefined, 0, 1, 3] as const) {
          for (const done of [undefined, false, true]) {
            const item: Placeable = { kind, time, ...(priority === undefined ? {} : { priority }), ...(done === undefined ? {} : { done }) };
            expect(slotOf(item), JSON.stringify(item)).toBe<DaySlot>("timed");
          }
        }
      }
    }
  });

  it("puts a date and an event without a time of day in the All day strip, whatever the priority and the state", () => {
    for (const kind of ["event", "date"] as const) {
      for (const time of untimed) {
        for (const done of [undefined, false, true]) {
          const item: Placeable = { kind, ...(time === undefined ? {} : { time }), ...(done === undefined ? {} : { done }) };
          expect(slotOf(item), JSON.stringify(item)).toBe<DaySlot>("allDay");
        }
      }
    }
  });

  it("puts a task without a time of day in Priorities when its priority is above 0 and in Tasks otherwise", () => {
    for (const time of untimed) {
      const at = (priority: Placeable["priority"], done?: boolean): Placeable => ({
        kind: "task",
        ...(time === undefined ? {} : { time }),
        ...(priority === undefined ? {} : { priority }),
        ...(done === undefined ? {} : { done }),
      });
      expect(slotOf(at(undefined))).toBe<DaySlot>("tasks");
      expect(slotOf(at(0))).toBe<DaySlot>("tasks");
      expect(slotOf(at(1))).toBe<DaySlot>("priorities");
      expect(slotOf(at(2, true))).toBe<DaySlot>("priorities");
      expect(slotOf(at(3, false))).toBe<DaySlot>("priorities");
    }
  });
});

describe("orderDayItems", () => {
  it("orders a mixed day: dates, events without a time, timed items by time, priority tasks, other tasks", () => {
    const items = [
      make("plain"),
      make("p1", { priority: 1 }),
      make("lunch", { kind: "event", time: "12:00" }),
      make("event", { kind: "event" }),
      make("p3", { priority: 3 }),
      make("early task", { time: "08:00" }),
      make("date", { kind: "date" }),
      make("p2", { priority: 2 }),
      make("late", { kind: "event", time: "17:15" }),
    ];
    expect(texts(orderDayItems(items))).toEqual(["date", "event", "early task", "lunch", "late", "p3", "p2", "p1", "plain"]);
  });

  it("puts dates before events in the strip and keeps the order given within each kind", () => {
    const items = [make("e1", { kind: "event" }), make("d1", { kind: "date" }), make("e2", { kind: "event" }), make("d2", { kind: "date" })];
    expect(texts(orderDayItems(items))).toEqual(["d1", "d2", "e1", "e2"]);
  });

  it("orders timed items by the minutes of the time, then by end (an item without an end first), then as given", () => {
    const items = [
      make("9:30 b", { kind: "event", time: "9:30" }),
      make("09:05 long", { kind: "event", time: "09:05", end: "11:00" }),
      make("09:05 short", { kind: "event", time: "09:05", end: "09:30" }),
      make("09:05 open", { kind: "task", time: "09:05" }),
      make("10:00", { kind: "task", time: "10:00" }),
      make("09:30 a", { kind: "event", time: "09:30" }),
      make("09:05 same end", { kind: "event", time: "09:05", end: "09:30" }),
    ];
    expect(texts(orderDayItems(items))).toEqual(["09:05 open", "09:05 short", "09:05 same end", "09:05 long", "9:30 b", "09:30 a", "10:00"]);
  });

  it("shows open tasks before done ones in the two checklists, and priority from high to low in Priorities", () => {
    const items = [
      make("done p3", { priority: 3, done: true }),
      make("open p1", { priority: 1 }),
      make("done plain", { done: true }),
      make("open plain"),
      make("open p2", { priority: 2 }),
      make("done p1", { priority: 1, done: true }),
      make("open p3", { priority: 3 }),
      make("open plain 2"),
    ];
    expect(texts(orderDayItems(items))).toEqual(["open p3", "open p2", "open p1", "done p3", "done p1", "open plain", "open plain 2", "done plain"]);
  });

  it("does not move done items in the strip or the schedule", () => {
    const items = [
      make("done at 9", { time: "09:00", done: true }),
      make("open at 10", { time: "10:00" }),
      make("done at 8", { time: "08:00", done: true }),
      make("done date", { kind: "date", done: true }),
      make("open event", { kind: "event" }),
    ];
    expect(texts(orderDayItems(items))).toEqual(["done date", "open event", "done at 8", "done at 9", "open at 10"]);
  });

  it("returns a new array, leaves the input alone, and gives the same order when applied again", () => {
    const items = [make("b"), make("a", { priority: 2 }), make("c", { kind: "event", time: "07:00" }), make("d", { kind: "date" })];
    const copy = items.map((i) => ({ ...i }));
    const once = orderDayItems(items);
    expect(once).not.toBe(items);
    expect(items).toEqual(copy);
    expect(orderDayItems(once)).toEqual(once);
    expect(orderDayItems([])).toEqual([]);
  });

  it("is stable: items that compare equal keep the order they came in, for a long list", () => {
    const items = Array.from({ length: 200 }, (_, i) => make(`t${i}`, { kind: i % 3 === 0 ? "event" : "task", priority: (i % 2) as 0 | 1, ...(i % 5 === 0 ? { time: "10:00" } : {}) }));
    const ordered = orderDayItems(items);
    for (let i = 1; i < ordered.length; i++) {
      const [a, b] = [ordered[i - 1] as (typeof items)[number], ordered[i] as (typeof items)[number]];
      if (compareDayItems(a, b) === 0) expect(items.indexOf(a)).toBeLessThan(items.indexOf(b));
    }
  });

  it("keeps the extra fields of an item (a full item goes through)", () => {
    const full = { kind: "task" as const, text: "x", date: "2027-01-04", source: { path: "a.md" }, priority: 1 as const };
    expect(orderDayItems([full])[0]).toBe(full);
  });
});
