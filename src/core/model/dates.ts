// Date utilities. A date is an ISODate string "YYYY-MM-DD". All arithmetic is done in UTC on whole days (a day
// number counts days since 1970-01-01), through `Date.UTC` and the getUTC* methods and never in local time, so a
// daylight-saving change or the time zone of the machine cannot move a day.
import type { ISODate } from "../layout/types";
import { PlannerError } from "./errors";

export type { ISODate };

/** 1 is Monday, 0 is Sunday. */
export type WeekStart = 0 | 1;

export interface DateRange {
  /** First day, inclusive. */
  readonly start: ISODate;
  /** Last day, inclusive. */
  readonly end: ISODate;
}

export type RangeKind = "week" | "month" | "quarter" | "year";

/** The longest range, in days: one leap year. A larger range is almost certainly a typo. */
export const MAX_RANGE_DAYS = 366;

const MS_PER_DAY = 86_400_000;
const FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n: number, width: number): string => String(n).padStart(width, "0");

/** Days since 1970-01-01 of a valid date. Years below 1000 are rejected so `Date.UTC` never maps them to 19xx. */
export function dayNumber(date: ISODate): number {
  const match = FORMAT.exec(date);
  if (!match) throw new PlannerError(`Invalid date "${date}": expected the format YYYY-MM-DD, for example 2026-12-07`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000) throw new PlannerError(`Invalid date "${date}": the year must be 1000 or later`);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  // Date.UTC rolls 2027-02-30 over to March, so the date is only valid when it reads back the same.
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new PlannerError(`Invalid date "${date}": there is no such day in the calendar`);
  }
  return ms / MS_PER_DAY;
}

export function fromDayNumber(n: number): ISODate {
  const d = new Date(n * MS_PER_DAY);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

/** Throws a clear error unless `date` is a real calendar date in the form YYYY-MM-DD. */
export function assertISODate(date: ISODate): void {
  dayNumber(date);
}

export function isValidISODate(date: string): boolean {
  try {
    dayNumber(date);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromDayNumber(dayNumber(date) + days);
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function diffDays(a: ISODate, b: ISODate): number {
  return dayNumber(b) - dayNumber(a);
}

/** 0 is Sunday ... 6 is Saturday. */
export function weekdayOf(date: ISODate): number {
  // 1970-01-01 was a Thursday (4).
  return (((dayNumber(date) + 4) % 7) + 7) % 7;
}

export function yearOf(date: ISODate): number {
  assertISODate(date);
  return Number(date.slice(0, 4));
}

/** 1 to 12. */
export function monthOf(date: ISODate): number {
  assertISODate(date);
  return Number(date.slice(5, 7));
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** "2027-01" for "2027-01-15". */
export function monthStamp(date: ISODate): string {
  assertISODate(date);
  return date.slice(0, 7);
}

/** The first day of the week that contains `date`. */
export function weekStartOf(date: ISODate, weekStart: WeekStart): ISODate {
  const offset = (weekdayOf(date) - weekStart + 7) % 7;
  return addDays(date, -offset);
}

/**
 * The ISO 8601 week of a date: weeks start on Monday and week 1 is the week with the year's first Thursday. The
 * year is the ISO year, which can differ from the calendar year around New Year (2027-01-01 is in 2026-W53).
 */
export function isoWeek(date: ISODate): { year: number; week: number } {
  const n = dayNumber(date);
  const isoWeekday = weekdayOf(date) === 0 ? 7 : weekdayOf(date); // Monday 1 ... Sunday 7
  const thursday = fromDayNumber(n + 4 - isoWeekday);
  const year = Number(thursday.slice(0, 4));
  const dayOfYear = dayNumber(thursday) - dayNumber(`${pad(year, 4)}-01-01`);
  return { year, week: Math.floor(dayOfYear / 7) + 1 };
}

/**
 * The week number shown for the week that starts on `first`. For a Monday week it is the ISO week. A Sunday week
 * has no ISO number of its own, so it takes the ISO week of its Monday (the day after `first`): the Sunday-start
 * week that begins on Sunday 2026-12-27 shows "Week 53", the ISO week of Monday 2026-12-28.
 */
export function weekNumberOf(first: ISODate, weekStart: WeekStart): { year: number; week: number } {
  return isoWeek(weekStart === 1 ? first : addDays(first, 1));
}

/** A range from two dates, both inclusive. Throws when a date is invalid, `start` is after `end` or it is too long. */
export function customRange(start: ISODate, end: ISODate): DateRange {
  const days = diffDays(start, end) + 1; // also validates both dates
  if (days < 1) throw new PlannerError(`Invalid range: the start ${start} is after the end ${end}`);
  if (days > MAX_RANGE_DAYS) {
    throw new PlannerError(
      `Range ${start} to ${end} is ${days} days long; the longest planner is ${MAX_RANGE_DAYS} days (one year)`,
    );
  }
  return { start, end };
}

/** The week, month, quarter or year that contains `ref`. Weeks follow `weekStart`. */
export function rangeFor(kind: RangeKind, ref: ISODate, weekStart: WeekStart = 1): DateRange {
  const year = yearOf(ref);
  const month = monthOf(ref);
  const first = (y: number, m: number): ISODate => `${pad(y, 4)}-${pad(m, 2)}-01`;
  const last = (y: number, m: number): ISODate => `${pad(y, 4)}-${pad(m, 2)}-${pad(daysInMonth(y, m), 2)}`;
  switch (kind) {
    case "week": {
      const start = weekStartOf(ref, weekStart);
      return customRange(start, addDays(start, 6));
    }
    case "month":
      return customRange(first(year, month), last(year, month));
    case "quarter": {
      const firstMonth = Math.floor((month - 1) / 3) * 3 + 1;
      return customRange(first(year, firstMonth), last(year, firstMonth + 2));
    }
    case "year":
      return customRange(first(year, 1), last(year, 12));
  }
}
