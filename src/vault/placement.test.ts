// The time rule and the content of a planner from a read of the vault.
import { describe, expect, it } from "vitest";
import type { PlannerItem } from "../core/model/types";
import { keepsTime, plannerContentOf, toPlannerItem } from "./placement";
import type { PlacedBy, ReadItem } from "./reader";

const PLANNER_ITEM_KEYS = ["date", "done", "end", "kind", "priority", "source", "text", "time"];
const PLACED_BY: readonly PlacedBy[] = ["scheduled", "due", "start", "note"];
const TIME_FROM = [undefined, "block", "due", "scheduled", "start"] as const;

const task = (fields: Partial<ReadItem> = {}): ReadItem => ({
  date: "2026-12-07",
  kind: "task",
  text: "Call back",
  time: "16:00",
  end: "17:00",
  done: false,
  priority: 2,
  source: { path: "Projects/Launch.md", line: 12 },
  placedBy: "scheduled",
  timeFrom: "scheduled",
  ...fields,
});

describe("keepsTime", () => {
  it("keeps the time of an item that has none to keep, whoever placed it", () => {
    for (const placedBy of PLACED_BY) {
      expect(keepsTime({ date: "2026-12-07", kind: "task", text: "x", source: { path: "a.md" }, placedBy })).toBe(true);
    }
  });

  it("keeps the time of every item that is not a task (a property gives an event its time, a date none)", () => {
    expect(keepsTime({ date: "2026-12-05", kind: "event", text: "Dentist", time: "09:30", source: { path: "Events/Dentist.md" } })).toBe(true);
    expect(keepsTime({ date: "2026-12-07", kind: "date", text: "Alice", source: { path: "People/Alice.md" } })).toBe(true);
  });

  for (const placedBy of PLACED_BY) {
    for (const timeFrom of TIME_FROM) {
      const expected = timeFrom === undefined || timeFrom === "block" || timeFrom === placedBy;
      it(`placed by ${placedBy}, time from ${timeFrom ?? "nowhere"}: ${expected ? "keeps" : "drops"} the time`, () => {
        const base = task({ placedBy });
        // No timeFrom at all (a time that has no source, as an event has), not an undefined one.
        const item: ReadItem = timeFrom === undefined ? (Object.fromEntries(Object.entries(base).filter(([key]) => key !== "timeFrom")) as unknown as ReadItem) : { ...base, timeFrom };
        expect("timeFrom" in item).toBe(timeFrom !== undefined);
        expect(keepsTime(item)).toBe(expected);
        const planned = toPlannerItem(item);
        expect(planned.time).toBe(expected ? "16:00" : undefined);
        // The end goes with the time, never alone.
        expect(planned.end).toBe(expected ? "17:00" : undefined);
        expect("time" in planned).toBe(expected);
        expect("end" in planned).toBe(expected);
      });
    }
  }
});

describe("toPlannerItem", () => {
  it("makes exactly the fields of a PlannerItem: placedBy and timeFrom are left out", () => {
    const planned = toPlannerItem(task());
    expect(Object.keys(planned).sort()).toEqual(PLANNER_ITEM_KEYS);
    expect(planned).toEqual<PlannerItem>({
      date: "2026-12-07",
      kind: "task",
      text: "Call back",
      time: "16:00",
      end: "17:00",
      done: false,
      priority: 2,
      source: { path: "Projects/Launch.md", line: 12 },
    });
  });

  it("makes no field for what the item does not have", () => {
    const bare: ReadItem = { date: "2026-12-07", kind: "date", text: "Alice Example", source: { path: "People/Alice Example.md" } };
    expect(Object.keys(toPlannerItem(bare)).sort()).toEqual(["date", "kind", "source", "text"]);
  });

  it("drops the time and the end together, and keeps everything else, when the time comes from another date", () => {
    const planned = toPlannerItem(task({ timeFrom: "due" }));
    expect(Object.keys(planned).sort()).toEqual(["date", "done", "kind", "priority", "source", "text"]);
    expect(planned).toMatchObject({ text: "Call back", done: false, priority: 2, date: "2026-12-07" });
  });

  it("keeps a time block of any task, and the time of the date that placed the task", () => {
    expect(toPlannerItem(task({ placedBy: "scheduled", timeFrom: "block" })).time).toBe("16:00");
    expect(toPlannerItem(task({ placedBy: "due", timeFrom: "due" })).time).toBe("16:00");
    expect(toPlannerItem(task({ placedBy: "start", timeFrom: "start" })).time).toBe("16:00");
  });

  it("does not change the item it is given", () => {
    const item = task({ timeFrom: "due" });
    const copy = structuredClone(item);
    toPlannerItem(item);
    expect(item).toEqual(copy);
  });
});

describe("plannerContentOf", () => {
  it("converts every item in the order given and passes the excerpts through", () => {
    const excerpts = new Map([["2026-12-05", "Went for a walk."]]);
    const items: ReadItem[] = [
      task({ text: "first", timeFrom: "due" }),
      { date: "2026-12-05", kind: "event", text: "Dentist", time: "09:30", source: { path: "Events/Dentist.md" } },
      task({ text: "third", timeFrom: "block" }),
    ];
    const content = plannerContentOf({ items, excerpts });
    expect(content.items.map((i) => [i.text, i.time])).toEqual([
      ["first", undefined],
      ["Dentist", "09:30"],
      ["third", "16:00"],
    ]);
    for (const planned of content.items) expect(Object.keys(planned).every((key) => PLANNER_ITEM_KEYS.includes(key))).toBe(true);
    expect(content.excerpts).toBe(excerpts);
  });

  it("is empty for an empty read", () => {
    const content = plannerContentOf({ items: [], excerpts: new Map() });
    expect(content.items).toEqual([]);
    expect(content.excerpts.size).toBe(0);
  });
});
