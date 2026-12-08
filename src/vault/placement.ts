// From what the reader found to what the planner shows. Pure: the time rule
// is applied here, where the items of the vault enter the planner model, so `PlannerItem` stays as it is and the reader keeps
// handing out everything it knows (`placedBy`, `timeFrom`).
//
// The rule: a time that was written in a date-time field belongs to the date of that field. A task keeps its time when the time
// is a time block at the start of its line, or when it was written in the field of the date that placed the task (a task placed
// by its due date keeps the time of its due date). A task placed by one date that has the time of another date is an item of its
// day without a time: the day page puts it in a checklist, not in the schedule. The end of a time goes with the time.
import type { PlannerContent, PlannerItem } from "../core/model/types";
import type { ReadItem, ReadResult } from "./reader";

/** True when the time of the item may be shown: it has none, it was written as a time block, or it comes from the date that placed the item. */
export function keepsTime(item: ReadItem): boolean {
  return item.timeFrom === undefined || item.timeFrom === "block" || item.timeFrom === item.placedBy;
}

/**
 * The item as the planner model has it: exactly the fields of `PlannerItem`. `placedBy` and `timeFrom` are left out; when the
 * time of the item may not be shown (`keepsTime`), its `time` and `end` are left out together.
 */
export function toPlannerItem(item: ReadItem): PlannerItem {
  const keep = keepsTime(item);
  return {
    date: item.date,
    kind: item.kind,
    text: item.text,
    ...(keep && item.time !== undefined ? { time: item.time } : {}),
    ...(keep && item.end !== undefined ? { end: item.end } : {}),
    ...(item.done === undefined ? {} : { done: item.done }),
    ...(item.priority === undefined ? {} : { priority: item.priority }),
    source: item.source,
  };
}

/** The content of a planner from a read of the vault: its items as `toPlannerItem` makes them, in the order given, and its excerpts. */
export function plannerContentOf(result: Pick<ReadResult, "items" | "excerpts">): PlannerContent {
  return { items: result.items.map(toPlannerItem), excerpts: result.excerpts };
}
