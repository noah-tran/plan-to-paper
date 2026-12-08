// Small scanning helpers shared by the task line parser and the property parser: whitespace, calendar dates, clock times and
// date-times, read at a given index of a string. Pure: no Obsidian import and no Node API. None of them throws and each one
// looks at a bounded number of characters (apart from the whitespace skip), so the parsers stay linear in the line length.
// No regular expression with a lookbehind (iOS 15 cannot parse it), see scripts/check-bundle.mjs.
import type { ISODate } from "../../core/model/dates";

/** The characters that JavaScript's `\s` matches: space, tab, line breaks, NBSP (U+00A0), U+202F, the Unicode spaces and the BOM. */
export function isSpace(code: number): boolean {
  if (code <= 0x20) return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  if (code < 0xa0) return false;
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/** The index of the first character at or after `i` that is not whitespace (`s.length` when there is none). */
export function skipSpace(s: string, i: number): number {
  let j = i;
  while (j < s.length && isSpace(s.charCodeAt(j))) j++;
  return j;
}

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39;

const LETTER_OR_NUMBER = /^[\p{L}\p{N}]$/u;

/** A letter, a digit or an underscore (of any script): what must not touch a marker for it to count as one. */
export function isWordCharAt(s: string, i: number): boolean {
  const code = s.charCodeAt(i);
  if (Number.isNaN(code)) return false;
  if (code < 0x80) return isDigit(code) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f;
  const cp = s.codePointAt(i);
  return cp !== undefined && LETTER_OR_NUMBER.test(String.fromCodePoint(cp));
}

/** A hyphen-minus or a dash of any kind (U+2010 to U+2015, the minus sign U+2212). */
export function isDash(code: number): boolean {
  return code === 0x2d || (code >= 0x2010 && code <= 0x2015) || code === 0x2212;
}

const read2 = (s: string, i: number): number => {
  const a = s.charCodeAt(i) - 0x30;
  const b = s.charCodeAt(i + 1) - 0x30;
  return a >= 0 && a <= 9 && b >= 0 && b <= 9 ? a * 10 + b : -1;
};

/** True for a real calendar day with a year of 1000 or later (the same rule as `isValidISODate`, without the exception). */
function isRealDay(year: number, month: number, day: number): boolean {
  if (year < 1000 || month < 1 || month > 12 || day < 1) return false;
  if (day <= 28) return true;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = month === 2 ? (leap ? 29 : 28) : month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
  return day <= days;
}

/** "YYYY-MM-DD" at `i`: the date and the index after it, or `null` when the text is not that shape or not a real day. */
export function scanDate(s: string, i: number): { readonly date: ISODate; readonly next: number } | null {
  if (i + 10 > s.length || s.charCodeAt(i + 4) !== 0x2d || s.charCodeAt(i + 7) !== 0x2d) return null;
  const century = read2(s, i);
  const yy = read2(s, i + 2);
  const month = read2(s, i + 5);
  const day = read2(s, i + 8);
  if (century < 0 || yy < 0 || month < 0 || day < 0) return null;
  if (!isRealDay(century * 100 + yy, month, day)) return null;
  return { date: s.slice(i, i + 10), next: i + 10 };
}

export interface Clock {
  /** "HH:MM" on a 24-hour clock; `null` when it is that shape but not a time (25:00, 10:75). */
  readonly time: string | null;
  /** The numbers as written, for a 12-hour reading. */
  readonly hours: number;
  readonly minutes: number;
  readonly next: number;
}

/** The numbers of a 12-hour clock to "HH:MM" on a 24-hour clock; `null` for an hour outside 1 to 12 or a minute outside 0 to 59. */
export function twelveToTwentyFour(hours: number, minutes: number, pm: boolean): string | null {
  if (hours < 1 || hours > 12 || minutes > 59) return null;
  const h = hours === 12 ? (pm ? 12 : 0) : pm ? hours + 12 : hours;
  return `${String(h).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * "am", "pm", "a.m." or "p.m." (any case; "a.m" and "p.m" too) at `i`, after blanks, not followed by a letter or digit: whether it
 * is pm, and the index after it. `null` for anything else ("amazing", "a message").
 */
export function scanMeridiem(s: string, i: number): { readonly pm: boolean; readonly next: number } | null {
  const j = skipSpace(s, i);
  const first = s.charCodeAt(j) | 0x20;
  if (first !== 0x61 && first !== 0x70) return null;
  const pm = first === 0x70;
  if ((s.charCodeAt(j + 1) | 0x20) === 0x6d) {
    const next = j + 2;
    return isWordCharAt(s, next) ? null : { pm, next };
  }
  if (s.charCodeAt(j + 1) === 0x2e && (s.charCodeAt(j + 2) | 0x20) === 0x6d) {
    // "a.m." and "p.m."; the last dot may be left out when no letter or digit follows.
    if (s.charCodeAt(j + 3) === 0x2e) return { pm, next: j + 4 };
    if (!isWordCharAt(s, j + 3)) return { pm, next: j + 3 };
  }
  return null;
}

/**
 * A clock time "H:MM" or "HH:MM" at `i`. `undefined` when the text is not that shape (including a third minute digit);
 * `time: null` when it is that shape but not a time (25:00, 10:75); otherwise the time as "HH:MM".
 */
export function scanClock(s: string, i: number): Clock | undefined {
  let j = i;
  let hours = s.charCodeAt(j) - 0x30;
  if (!(hours >= 0 && hours <= 9)) return undefined;
  j++;
  const second = s.charCodeAt(j) - 0x30;
  if (second >= 0 && second <= 9) {
    hours = hours * 10 + second;
    j++;
  }
  if (s.charCodeAt(j) !== 0x3a) return undefined;
  const minutes = read2(s, j + 1);
  if (minutes < 0) return undefined;
  const next = j + 3;
  if (isDigit(s.charCodeAt(next))) return undefined;
  if (hours > 23 || minutes > 59) return { time: null, hours, minutes, next };
  return { time: `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`, hours, minutes, next };
}

/** A link to a day, "[[2026-12-05]]" or "[[2026-12-05|Sat]]" (with an alias), at `i`: the date and the index after the link. */
export function scanWikiDate(s: string, i: number): { readonly date: ISODate; readonly next: number } | null {
  if (s.charCodeAt(i) !== 0x5b || s.charCodeAt(i + 1) !== 0x5b) return null;
  const d = scanDate(s, i + 2);
  if (!d) return null;
  let j = d.next;
  if (s.charCodeAt(j) === 0x7c) {
    j++;
    while (j < s.length && s.charCodeAt(j) !== 0x5d && s.charCodeAt(j) !== 0x5b) j++;
  }
  if (s.charCodeAt(j) !== 0x5d || s.charCodeAt(j + 1) !== 0x5d) return null;
  return { date: d.date, next: j + 2 };
}

export interface DateTimeValue {
  readonly date: ISODate;
  /** "HH:MM" as written; absent when the value has no time or a time zone (the clock time of another zone is not ours). */
  readonly time?: string;
  readonly next: number;
}

/**
 * A date or a date-time at `i`: "2026-12-05", "2026-12-05T09:30", "2026-12-05 09:30", with optional seconds, fraction and a
 * zone ("Z", "+07:00", "-0500"). `null` when the text is not that shape, the date is not a real day or the time is not a time.
 * The date is the one written, no conversion between zones.
 */
export function scanDateTime(s: string, i: number): DateTimeValue | null {
  const d = scanDate(s, i);
  if (!d) return null;
  const sep = s.charCodeAt(d.next);
  // "T" or a single space, and only when a time follows; otherwise the date ends here and the caller looks at what comes next.
  if (!(sep === 0x54 || sep === 0x74 || sep === 0x20)) return { date: d.date, next: d.next };
  const clock = scanClock(s, d.next + 1);
  if (!clock) return { date: d.date, next: d.next };
  if (clock.time === null) return null;
  let j = clock.next;
  if (s.charCodeAt(j) === 0x3a) {
    const seconds = read2(s, j + 1);
    if (seconds < 0 || seconds > 59) return null;
    j += 3;
    if (s.charCodeAt(j) === 0x2e) {
      let k = j + 1;
      while (isDigit(s.charCodeAt(k))) k++;
      if (k === j + 1) return null;
      j = k;
    }
  }
  let zone = false;
  const z = s.charCodeAt(j);
  if (z === 0x5a || z === 0x7a) {
    zone = true;
    j++;
  } else if (z === 0x2b || z === 0x2d) {
    const hh = read2(s, j + 1);
    if (hh < 0 || hh > 23) return null;
    j += 3;
    if (s.charCodeAt(j) === 0x3a) j++;
    const mm = read2(s, j);
    if (mm >= 0) {
      if (mm > 59) return null;
      j += 2;
    }
    zone = true;
  }
  return zone ? { date: d.date, next: j } : { date: d.date, time: clock.time, next: j };
}
