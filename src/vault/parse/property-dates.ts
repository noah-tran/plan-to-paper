// The dates of a note property: the value of a frontmatter key that the settings name as a date
// property. Pure: no Obsidian import and no Node API; never throws.
//
// A value is read when it is an ISO date ("2026-12-05"), an ISO date-time ("2026-12-05T09:30", also with seconds, a fraction
// and a zone, or a space instead of the "T"), a link to a day ("[[2026-12-05]]", also with an alias: "[[2026-12-05|Sat]]") or a
// list of those. The date is the one written: a zone is not converted, so "2026-12-05T23:30:00Z" is the 5th. A text with
// anything else around the date, a number, a boolean, a missing value and a date that is not a real day are not dates. In a
// list the other items are skipped, and a date that is listed twice counts once.
import type { ISODate } from "../../core/model/dates";
import { scanDateTime, scanWikiDate, skipSpace } from "./scan";

/** A date of a property, and its time ("09:30") when the value is a date-time without a time zone. */
export interface PropertyDateTime {
  readonly date: ISODate;
  readonly time?: string;
}

/** The date, and the time if there is one, of one text; `undefined` when the whole text (blanks around it aside) is not an ISO date, date-time or link to a day. */
export function parsePropertyDateTime(text: string): PropertyDateTime | undefined {
  const start = skipSpace(text, 0);
  // A link to a day has no time; a date-time has one unless it has a zone (the clock time of another zone is not ours).
  const value: { readonly date: ISODate; readonly time?: string; readonly next: number } | null = scanWikiDate(text, start) ?? scanDateTime(text, start);
  if (!value || skipSpace(text, value.next) !== text.length) return undefined;
  return value.time === undefined ? { date: value.date } : { date: value.date, time: value.time };
}

/** The date of one text, or `undefined` when the whole text (blanks around it aside) is not an ISO date, date-time or link to a day. */
export function parsePropertyDate(text: string): ISODate | undefined {
  return parsePropertyDateTime(text)?.date;
}

/**
 * Like `parsePropertyDates`, with the time of each date-time that has one: "2026-12-05T09:30" is the 5th at 09:30. A value that
 * is listed twice, with the same date and the same time, counts once; the same date with another time (or none) is another entry.
 */
export function parsePropertyDateTimes(value: unknown): PropertyDateTime[] {
  const texts: unknown[] = typeof value === "string" ? [value] : Array.isArray(value) ? (value as unknown[]) : [];
  const found: PropertyDateTime[] = [];
  const seen = new Set<string>();
  for (const item of texts) {
    if (typeof item !== "string") continue;
    const entry = parsePropertyDateTime(item);
    if (entry === undefined) continue;
    const key = `${entry.date}T${entry.time ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(entry);
  }
  return found;
}

/** The dates of a property value, in the order written, none for a value that holds no date. */
export function parsePropertyDates(value: unknown): ISODate[] {
  if (typeof value === "string") {
    const date = parsePropertyDate(value);
    return date === undefined ? [] : [date];
  }
  if (!Array.isArray(value)) return [];
  const dates: ISODate[] = [];
  const seen = new Set<ISODate>();
  for (const item of value as unknown[]) {
    if (typeof item !== "string") continue;
    const date = parsePropertyDate(item);
    if (date === undefined || seen.has(date)) continue;
    seen.add(date);
    dates.push(date);
  }
  return dates;
}
