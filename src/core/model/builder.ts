// The planner builder: from a request (and, later, items read from the vault) to the ordered list of pages with
// their links. Page order is fixed and the same for every run:
//   index, one month page for each month that overlaps the range, then for each week that overlaps the range:
//   the week page, its extra pages (when they go after the week), and each of its days that lies inside the range,
//   each day followed by its own extra pages (when they go after the day).
// The items of each day are put in the order of the day page (place.ts); the week and month pages show them in that order too.
// Days outside the range have no page, so nothing links to them.
import { strings } from "../i18n";
import { addDays, assertISODate, customRange, daysInMonth, monthStamp, weekNumberOf, weekStartOf, type ISODate } from "./dates";
import { PlannerError } from "./errors";
import { orderDayItems } from "./place";
import { EXTRA_KINDS, type PageKind, type PlannerItem, type PlannerLink, type PlannerModel, type PlannerPage, type PlannerRequest } from "./types";

interface DraftPage {
  key: string;
  kind: PageKind;
  date?: ISODate;
  parent?: string;
  items?: PlannerItem[];
  excerpt?: string;
  links: PlannerLink[];
}

/** The most extra pages after one day or week. A larger count is almost certainly a typo and would exhaust memory. */
export const MAX_EXTRA_PAGES = 10;

export const INDEX_KEY = "index";
export const monthKey = (date: ISODate): string => `month:${monthStamp(date)}`;
export const weekKey = (first: ISODate): string => `week:${first}`;
export const dayKey = (date: ISODate): string => `day:${date}`;
export const extraKey = (parent: "day" | "week", date: ISODate, n: number): string => `extra:${parent}:${date}:${n}`;

const firstOfMonth = (stamp: string): ISODate => `${stamp}-01`;

function checkRequest(request: PlannerRequest): void {
  const { weekStart, extraPages } = request;
  if (request.orientation !== "portrait" && request.orientation !== "landscape") {
    throw new PlannerError(`Invalid orientation "${String(request.orientation)}": use "portrait" or "landscape"`);
  }
  if (weekStart !== 0 && weekStart !== 1) {
    throw new PlannerError(`Invalid weekStart ${String(weekStart)}: use 1 for Monday or 0 for Sunday`);
  }
  if (!(EXTRA_KINDS as readonly string[]).includes(extraPages.kind)) {
    throw new PlannerError(`Invalid extraPages.kind "${String(extraPages.kind)}": use ${EXTRA_KINDS.map((kind) => `"${kind}"`).join(", ")}`);
  }
  if (extraPages.after !== "day" && extraPages.after !== "week") {
    throw new PlannerError(`Invalid extraPages.after "${String(extraPages.after)}": use "day" or "week"`);
  }
  if (!Number.isInteger(extraPages.count) || extraPages.count < 0 || extraPages.count > MAX_EXTRA_PAGES) {
    throw new PlannerError(`Invalid extraPages.count ${String(extraPages.count)}: use a whole number from 0 to ${MAX_EXTRA_PAGES}`);
  }
}

/** The first day of each month that overlaps the range, in order. */
function monthsOf(start: ISODate, end: ISODate): ISODate[] {
  const months: ISODate[] = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const last = monthStamp(end);
  for (;;) {
    const first = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
    if (monthStamp(first) > last) break;
    months.push(first);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/**
 * Builds the planner model. Items outside the range are dropped and counted in `droppedItems`. `excerpts` are the excerpts of the
 * daily notes by date: each goes to the day page of its date, and one for a date without a page, or an empty one, is left out.
 */
export function buildPlanner(request: PlannerRequest, items: readonly PlannerItem[] = [], excerpts: ReadonlyMap<ISODate, string> = new Map()): PlannerModel {
  checkRequest(request);
  const { start, end } = customRange(request.range.start, request.range.end);
  const { weekStart, extraPages } = request;
  const inRange = (date: ISODate): boolean => date >= start && date <= end;

  // Items by day, in the order given; each day's list is put in the order of the day page when its page is made.
  const itemsByDay = new Map<ISODate, PlannerItem[]>();
  let droppedItems = 0;
  for (const [i, item] of items.entries()) {
    try {
      assertISODate(item.date);
    } catch (error) {
      throw new PlannerError(`Item ${i} ("${item.text}"): ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!inRange(item.date)) {
      droppedItems += 1;
      continue;
    }
    const list = itemsByDay.get(item.date);
    if (list) list.push(item);
    else itemsByDay.set(item.date, [item]);
  }

  const months = monthsOf(start, end);
  const weeks: ISODate[] = [];
  for (let w = weekStartOf(start, weekStart); w <= end; w = addDays(w, 7)) weeks.push(w);
  /** The days of a week that are inside the range. */
  const daysOfWeek = (first: ISODate): ISODate[] =>
    Array.from({ length: 7 }, (_, i) => addDays(first, i)).filter(inRange);
  /** The days of a month that are inside the range. */
  const daysOfMonth = (first: ISODate): ISODate[] => {
    const total = daysInMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7)));
    return Array.from({ length: total }, (_, i) => addDays(first, i)).filter(inRange);
  };

  const text = strings(request.locale);
  // A range that spans several ISO week-years has weeks with the same number ("Week 1" of two years). Their labels,
  // which are the alternative text of the links and the outline entries, then name the year; the text on the page
  // stays short (`short`).
  const yearInWeeks = new Set(weeks.map((first) => weekNumberOf(first, weekStart).year)).size > 1;
  const weekLabelLink = (to: string, first: ISODate): PlannerLink => {
    const label = text.weekLabel(first, weekStart, yearInWeeks);
    return yearInWeeks ? { to, label, short: text.weekLabel(first, weekStart) } : { to, label };
  };

  const toIndex: PlannerLink = { to: INDEX_KEY, label: text.contents() };
  const monthLink = (date: ISODate): PlannerLink => ({ to: monthKey(date), label: text.monthLabel(date) });
  const weekLink = (first: ISODate): PlannerLink => weekLabelLink(weekKey(first), first);
  const dayLink = (date: ISODate): PlannerLink => ({ to: dayKey(date), label: text.dayLabel(date) });

  const drafts: DraftPage[] = [];

  drafts.push({ key: INDEX_KEY, kind: "index", links: [...months.map(monthLink), ...weeks.map(weekLink)] });

  for (const first of months) {
    const weeksInMonth = weeks.filter((w) => daysOfWeek(w).some((d) => monthStamp(d) === monthStamp(first)));
    drafts.push({
      key: monthKey(first),
      kind: "month",
      date: first,
      links: [...daysOfMonth(first).map(dayLink), ...weeksInMonth.map(weekLink), toIndex],
    });
  }

  const pushExtras = (parent: "day" | "week", date: ISODate, parentKey: string): void => {
    for (let n = 1; n <= extraPages.count; n++) {
      drafts.push({
        key: extraKey(parent, date, n),
        kind: "extra",
        date,
        parent: parentKey,
        links: [parent === "week" ? weekLabelLink(parentKey, date) : { to: parentKey, label: text.dayLabel(date) }, toIndex],
      });
    }
  };

  for (const first of weeks) {
    const days = daysOfWeek(first);
    const touched = [...new Set(days.map(monthStamp))].map((stamp) => monthLink(firstOfMonth(stamp)));
    drafts.push({ key: weekKey(first), kind: "week", date: first, links: [...days.map(dayLink), ...touched, toIndex] });
    if (extraPages.after === "week") pushExtras("week", first, weekKey(first));
    for (const date of days) {
      const excerpt = excerpts.get(date);
      drafts.push({
        key: dayKey(date),
        kind: "day",
        date,
        items: orderDayItems(itemsByDay.get(date) ?? []),
        ...(excerpt === undefined || excerpt.trim() === "" ? {} : { excerpt }),
        links: [weekLink(first), monthLink(date), toIndex],
      });
      if (extraPages.after === "day") pushExtras("day", date, dayKey(date));
    }
  }

  const pages: PlannerPage[] = drafts.map((draft, index) => ({ index, ...draft }));
  const byKey = new Map<string, PlannerPage>();
  for (const page of pages) {
    if (byKey.has(page.key)) throw new PlannerError(`Duplicate page key "${page.key}"`);
    byKey.set(page.key, page);
  }
  const model: PlannerModel = { request, pages, byKey, droppedItems };
  checkLinks(model);
  return model;
}

/** Throws a `PlannerError` naming the page and the key unless every link of every page leads to a page of the model. */
export function checkLinks(model: Pick<PlannerModel, "pages" | "byKey">): void {
  for (const page of model.pages) {
    if (model.byKey.get(page.key) !== page) {
      throw new PlannerError(`Page ${page.index} "${page.key}" is not registered under its own key in byKey`);
    }
    for (const link of page.links) {
      if (!model.byKey.has(link.to)) {
        throw new PlannerError(`Page "${page.key}" links to "${link.to}" (${link.label}), which is not a page of the planner`);
      }
    }
    if (page.parent !== undefined && !model.byKey.has(page.parent)) {
      throw new PlannerError(`Page "${page.key}" has the parent "${page.parent}", which is not a page of the planner`);
    }
  }
}
