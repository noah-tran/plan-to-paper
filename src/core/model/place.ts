// Where an item of a day goes on the day page, and in which order. Pure: the builder orders the items of each
// day with `orderDayItems`, and the day blocks (the checklists and the schedule) ask `slotOf` which of their lists an
// item belongs to, so a prefilled day page and the week and month pages that read the same items agree.
import type { LayoutItem } from "../layout/types";

/** The part of an item that placement reads. A `PlannerItem` and a `LayoutItem` are both assignable to it. */
export type Placeable = Pick<LayoutItem, "kind" | "time" | "end" | "done" | "priority">;

/**
 * The four places of the day page:
 *   allDay      the "All day" strip of the schedule: dates and events without a time
 *   timed       the schedule, in the row of the hour; a task with a time is here too and is in no checklist
 *   priorities  the "Priorities" checklist: tasks without a time and with a priority above 0
 *   tasks       the "Tasks" checklist: the other tasks without a time
 */
export type DaySlot = "allDay" | "timed" | "priorities" | "tasks";

const SLOT_RANK: Readonly<Record<DaySlot, number>> = { allDay: 0, timed: 1, priorities: 2, tasks: 3 };

const CLOCK = /^(\d{1,2}):(\d{2})$/;

/** Minutes after midnight of a "09:30"; undefined for a missing time, a text that is not "H:MM" or "HH:MM" and a time that does not exist. */
function minutesOf(time: string | undefined): number | undefined {
  const match = time === undefined ? null : CLOCK.exec(time);
  if (match === null) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour > 23 || minute > 59 ? undefined : hour * 60 + minute;
}

/** The hour a timed item starts in ("09:30" is 9); undefined when the item has no time or its time is not a real time of day. */
export function hourOf(item: Placeable): number | undefined {
  const minutes = minutesOf(item.time);
  return minutes === undefined ? undefined : Math.floor(minutes / 60);
}

/** Where the item goes: a parsable time makes it timed, whatever its kind; without one a task goes to a checklist and the rest to the strip. */
export function slotOf(item: Placeable): DaySlot {
  if (minutesOf(item.time) !== undefined) return "timed";
  if (item.kind !== "task") return "allDay";
  return (item.priority ?? 0) > 0 ? "priorities" : "tasks";
}

const doneRank = (item: Placeable): number => (item.done === true ? 1 : 0);

/**
 * Orders two items of one day: the strip, then the schedule, then the priority tasks, then the other tasks. Within a place:
 *   allDay      dates before events
 *   timed       by time, then by end time (an item with no end first)
 *   priorities  open before done, then priority from high to low
 *   tasks       open before done
 * Items that compare equal are left in the order they came in by a stable sort, which `orderDayItems` is.
 */
export function compareDayItems(a: Placeable, b: Placeable): number {
  const slot = slotOf(a);
  const byPlace = SLOT_RANK[slot] - SLOT_RANK[slotOf(b)];
  if (byPlace !== 0) return byPlace;
  switch (slot) {
    case "allDay":
      return (a.kind === "date" ? 0 : 1) - (b.kind === "date" ? 0 : 1);
    case "timed": {
      const byStart = (minutesOf(a.time) ?? 0) - (minutesOf(b.time) ?? 0);
      if (byStart !== 0) return byStart;
      return (minutesOf(a.end) ?? -1) - (minutesOf(b.end) ?? -1);
    }
    case "priorities":
      return doneRank(a) - doneRank(b) || (b.priority ?? 0) - (a.priority ?? 0);
    case "tasks":
      return doneRank(a) - doneRank(b);
  }
}

/** The items of a day in the order of the day page. A new array: the input is not changed, and equal items keep their order. */
export function orderDayItems<T extends Placeable>(items: readonly T[]): T[] {
  return [...items].sort(compareDayItems);
}
