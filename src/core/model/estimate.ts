// The number of pages of a planner, from the model's own date rules and without building it (the create dialog shows it
// while the user types, and a year with ten extra pages after each day is thousands of pages that nobody wants to build
// on every keystroke). `buildPlanner` is the one place that decides the page order and which pages exist; the test in
// estimate.test.ts builds planners over many ranges and week starts and requires this count to equal `model.pages.length`.
import { diffDays, monthOf, weekStartOf, yearOf, type DateRange, type WeekStart } from "./dates";
import type { PlannerRequest } from "./types";

/**
 * The page count of the planner for a valid range: the contents page, one page for each month that overlaps the range, one for
 * each week that overlaps it, one for each day, and the extra pages after each day or each week. Throws on a date that is not valid.
 */
export function estimatePages(range: DateRange, weekStart: WeekStart, extraPages: Pick<PlannerRequest["extraPages"], "after" | "count">): number {
  const days = diffDays(range.start, range.end) + 1;
  const months = (yearOf(range.end) - yearOf(range.start)) * 12 + monthOf(range.end) - monthOf(range.start) + 1;
  const weeks = Math.floor(diffDays(weekStartOf(range.start, weekStart), range.end) / 7) + 1;
  return 1 + months + weeks + days + extraPages.count * (extraPages.after === "day" ? days : weeks);
}
