// One Markdown task line to a parsed task. The reader finds the task lines of a
// note through the metadata cache and hands each one here. Pure: no Obsidian import and no Node API. Never throws, and takes
// time linear in the length of the line (no pattern backtracks over the line, no lookbehind).
//
// A task line is a list item with a checkbox: an optional indent and quote marks (">"), a bullet ("-", "*", "+" or a number
// with "." or ")"), one or more spaces, "[", one character, "]", then a space or the end of the line. The character is the
// status: a blank is open, "x" and "X" are done, "-" is cancelled, anything else is "other" (in progress, important...).
// The line ends at its first line break ("\n" or "\r"), so a Windows line ending does no harm.
//
// Three formats, each switched on by its own flag. A format that is off leaves its markers in the text, untouched.
//
//   tasksEmoji   a date emoji, then "YYYY-MM-DD" (blanks of any kind between, also none; the emoji may be followed by U+FE0F):
//                  due 📅 📆 🗓, scheduled ⏳ ⌛, start 🛫, done ✅, created ➕, cancelled ❌
//                a priority emoji, which becomes a number of the model (3 is the highest, 0 is no priority):
//                  🔺 highest -> 3, ⏫ high -> 2, 🔼 medium -> 1, 🔽 low -> 0, ⏬ lowest -> 0
//                  The model lists the tasks with a priority above 0 first; a low task does not belong there, and 0 is what
//                  "no marker" means as well. The field is there (as 0) when a low marker was written.
//                the recurrence emoji 🔁 with its rule: it is removed, up to the first character that cannot be part of a rule
//                  (only ASCII letters, digits, blanks, ":", "," and "!" can), so that a field, a tag or a link after it is kept
//                an id 🆔 (one id), a dependency list ⛔ (ids separated by commas) and an action on completion 🏁 (keep or
//                  delete, any case): removed with their values. 🏁 takes only those two words. All three take a value only
//                  when it is the last thing before the end of the line or before another marker (an emoji of this format, an
//                  inline field "[key:: ..." or "(key:: ..." with a key that the field reader knows, also a removed one, a "#tag"
//                  (always a marker, although "#3" may be words), a trailing "^id"): "🆔 Renew passport", "⛔ Do not sign",
//                  "🏁 Keep going", "🆔 Passport (renew soon)" and "🆔 Renew [[Passport]]" are plain words that someone put a
//                  symbol in front of, and stay as they are. With no value they are not markers
//   inlineFields "[due:: 2026-12-05]" and "(scheduled:: 2026-12-05)": keys due, scheduled, start, created, cancelled, done and
//                completion (the same as done), in any case, with blanks around the key and the value. The value is a date, a
//                date-time ("2026-12-05T09:30") or a link to a day ("[[2026-12-05]]", "[[2026-12-05|Sat]]"). A bare
//                "due:: 2026-12-05" with no brackets is not read. "[priority:: high]" gives the priority
//                (highest 3, high 2, medium 1, low 0, lowest 0); the fields repeat, id, dependsOn and onCompletion are removed
//                with their values. A backslash before the bracket ("\[due:: ...]") makes it text.
//   dayPlanner   a time block right after the checkbox: "9:00", "09:00 - 10:30", "09:00-10:30" (any dash, "–" and "—" too).
//                It gives `time` and `end` as "HH:MM"; an end earlier than the start (an overnight block) is kept as written.
//                A time can have am, pm, a.m. or p.m. after it (any case, blanks before it or none: "9:00 pm", "9:00pm"):
//                it is converted to 24 hours (12 am is 00:00, 12 pm is 12:00, 7:30 pm is 19:30) and the suffix is removed.
//                "a.m" and "p.m" with no last dot count when no letter or digit follows. In a range with a suffix on one
//                clock only, the other clock (when its hour is 1 to 12) gets the am or pm that makes the shortest block that
//                goes forward, past midnight if need be: "9:00 - 5:00 pm" is 09:00 - 17:00, "11:00 - 12:30 am" is 23:00 - 00:30,
//                "9:00 pm - 10:30" is 21:00 - 22:30, "10:00 am - 2:00" is 10:00 - 14:00. When its hour is outside 1 to 12 it
//                is a 24-hour time as written ("13:00 - 2:00 pm" is 13:00 - 14:00, "0:30 - 1:00 pm" is 00:30 - 13:00). A suffix
//                on an hour outside 1 to 12 ("13:00 pm", "0:30 am") makes it not a time block. A dash after the block
//                ("09:00 - Standup") is a separator and goes with it.
//
// Rules that hold for all of them:
//   - A marker is taken only when it is understood. An emoji with no date after it, a date that is not a real day
//     ("2026-02-30", "2026-13-01"), a date glued to a letter or digit, an unknown key and a time block with an invalid time
//     are not markers: they stay in `text` as written and set nothing. Nothing throws.
//   - Markers inside a code span (`...`) are not read, and a backslash before a marker character makes it text.
//   - The same marker twice: the first one (reading left to right) sets the value, and the later ones are removed from the
//     text all the same. This holds across formats: "📅 2026-12-05 [due:: 2026-12-06]" is due on the 5th.
//   - The order of the markers and of the priority does not matter.
//   - `text` is what is left, as plain text: markers cut out (the blank before a removed marker goes with it, a space is
//     put back where two words would touch), Markdown removed (see markdown.ts: links become their text, emphasis and code
//     lose their marks, embeds go, tags stay), every run of blanks one space, trimmed. It can be empty ("- [ ]"); the reader
//     decides what to do with such a task (it skips it).
//   - `time` comes from the time block, or else from the first date-time field on due, scheduled or start that has no time
//     zone. `timeFrom` says which: the planner places a task by its scheduled date, then due, then start, and a
//     time that belongs to another one of them is not the time of that day.
import type { ISODate } from "../../core/model/dates";
import { backtickRun, CodeSpanFinder, isEscapable, plainText } from "./markdown";
import { isDash, isSpace, isWordCharAt, scanClock, scanDate, scanDateTime, scanMeridiem, scanWikiDate, skipSpace, twelveToTwentyFour } from "./scan";

/** Which of the three formats to read; the same shape as `prefill.taskFormats` of the settings. */
export interface TaskFormats {
  readonly tasksEmoji: boolean;
  readonly inlineFields: boolean;
  readonly dayPlanner: boolean;
}

export type TaskStatus = "open" | "done" | "cancelled" | "other";

export const TASK_DATE_KINDS = ["due", "scheduled", "start", "done", "created", "cancelled"] as const;
export type TaskDateKind = (typeof TASK_DATE_KINDS)[number];

/** Where a `time` was written: in the time block, or in a date-time field of that date. */
export type TimeSource = "block" | "due" | "scheduled" | "start";

export interface ParsedTask {
  readonly status: TaskStatus;
  /** The character between the brackets, as written (" " for an open task). */
  readonly statusChar: string;
  /** Plain text, markers and Markdown removed, blanks collapsed, trimmed. */
  readonly text: string;
  /** Only the dates that were written. */
  readonly dates: Readonly<Partial<Record<TaskDateKind, ISODate>>>;
  /** "09:00" on a 24-hour clock: from a time block (dayPlanner) or, when there is none, from a date-time of due, scheduled or start (inlineFields). */
  readonly time?: string;
  /** Where `time` was written; present exactly when `time` is. */
  readonly timeFrom?: TimeSource;
  /** "10:30": the end of a time block. */
  readonly end?: string;
  /** 3 highest to 0 none (see the mapping above); absent when no priority marker was read. */
  readonly priority?: 0 | 1 | 2 | 3;
}

// Emoji, by code point.
const DATE_EMOJI: ReadonlyMap<number, TaskDateKind> = new Map([
  [0x1f4c5, "due"], // calendar
  [0x1f4c6, "due"], // tear-off calendar
  [0x1f5d3, "due"], // spiral calendar
  [0x23f3, "scheduled"], // hourglass with flowing sand
  [0x231b, "scheduled"], // hourglass
  [0x1f6eb, "start"], // airplane departure
  [0x2705, "done"], // white heavy check mark
  [0x2795, "created"], // heavy plus sign
  [0x274c, "cancelled"], // cross mark
]);
const PRIORITY_EMOJI: ReadonlyMap<number, 0 | 1 | 2 | 3> = new Map([
  [0x1f53a, 3], // red triangle pointed up: highest
  [0x23eb, 2], // black up-pointing double triangle: high
  [0x1f53c, 1], // up-pointing small red triangle: medium
  [0x1f53d, 0], // down-pointing small red triangle: low
  [0x23ec, 0], // black down-pointing double triangle: lowest
]);
const PRIORITY_WORDS: ReadonlyMap<string, 0 | 1 | 2 | 3> = new Map([
  ["highest", 3],
  ["high", 2],
  ["medium", 1],
  ["low", 0],
  ["lowest", 0],
]);
const RECURRENCE_EMOJI = 0x1f501; // repeat
const ID_EMOJI = 0x1f194; // id
const DEPENDS_EMOJI = 0x26d4; // no entry
const ON_COMPLETION_EMOJI = 0x1f3c1; // chequered flag
const VARIATION_SELECTOR = 0xfe0f;

const DATE_KEYS: ReadonlyMap<string, TaskDateKind> = new Map([
  ["due", "due"],
  ["scheduled", "scheduled"],
  ["start", "start"],
  ["done", "done"],
  ["completion", "done"],
  ["created", "created"],
  ["cancelled", "cancelled"],
]);
/** Fields that are removed with their value (lower case). */
const IGNORED_KEYS: ReadonlySet<string> = new Set(["repeat", "id", "dependson", "oncompletion"]);
const MAX_KEY_LENGTH = 12;
const TIME_KINDS: ReadonlySet<TaskDateKind> = new Set(["due", "scheduled", "start"]);

/** Closing punctuation: a removed marker before it leaves no space behind. */
const CLOSING = new Set([")", "]", "}", ",", ".", ";", ":", "!", "?"]);

interface Found {
  readonly dates: Partial<Record<TaskDateKind, ISODate>>;
  priority?: 0 | 1 | 2 | 3;
  /** The time of the first date-time field that set a due, scheduled or start date, and which one. */
  fieldTime?: string;
  fieldTimeFrom?: TimeSource;
}

/** Where the checkbox of a list item ends: the index after "]" and the blank, and its status character; `null` for any other line. */
function readCheckbox(line: string): { readonly body: number; readonly statusChar: string } | null {
  const n = line.length;
  let i = 0;
  // Indent and quote marks, in any mix ("> > - [ ] x").
  while (i < n && (isSpace(line.charCodeAt(i)) || line.charCodeAt(i) === 0x3e)) i++;
  const bullet = line.charCodeAt(i);
  if (bullet === 0x2d || bullet === 0x2a || bullet === 0x2b) {
    i++;
  } else {
    // A number of at most nine digits, then "." or ")".
    let digits = 0;
    while (digits < 10 && line.charCodeAt(i + digits) >= 0x30 && line.charCodeAt(i + digits) <= 0x39) digits++;
    if (digits === 0 || digits > 9) return null;
    const after = line.charCodeAt(i + digits);
    if (after !== 0x2e && after !== 0x29) return null;
    i += digits + 1;
  }
  if (!isSpace(line.charCodeAt(i))) return null;
  i = skipSpace(line, i);
  if (line.charCodeAt(i) !== 0x5b) return null;
  const cp = line.codePointAt(i + 1);
  if (cp === undefined || cp === 0x5d) return null;
  const width = cp > 0xffff ? 2 : 1;
  if (line.charCodeAt(i + 1 + width) !== 0x5d) return null;
  const close = i + 2 + width;
  if (close < n && !isSpace(line.charCodeAt(close))) return null;
  return { body: close, statusChar: String.fromCodePoint(cp) };
}

const statusOf = (statusChar: string): TaskStatus => {
  if (statusChar === "x" || statusChar === "X") return "done";
  if (statusChar === "-") return "cancelled";
  return statusChar.length === 1 && isSpace(statusChar.charCodeAt(0)) ? "open" : "other";
};

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/**
 * The clock of a range that has no suffix when the other clock has one. With an hour from 1 to 12 it is read as am or pm,
 * whichever makes the shorter block that goes forward from the start to the end (past midnight if need be); with another hour
 * it is a 24-hour time as written. `fixed` is the other clock, as "HH:MM"; `isStart` says that the clock being read is the start.
 * `null` when the clock is not a time.
 */
function otherClock(clock: NonNullable<ReturnType<typeof scanClock>>, fixed: string, isStart: boolean): string | null {
  if (clock.hours < 1 || clock.hours > 12) return clock.time;
  const am = twelveToTwentyFour(clock.hours, clock.minutes, false);
  const pm = twelveToTwentyFour(clock.hours, clock.minutes, true);
  if (am === null || pm === null) return null;
  // Minutes from the start to the end, going forward; a block of no length is read as a whole day.
  const length = (start: string, end: string): number => (minutesOf(end) - minutesOf(start) + 1440) % 1440 || 1440;
  const amLength = isStart ? length(am, fixed) : length(fixed, am);
  const pmLength = isStart ? length(pm, fixed) : length(fixed, pm);
  return pmLength < amLength ? pm : am;
}

/** A time block at the start of `body` (dayPlanner): the times and the index where the text goes on, or `null`. */
function readTimeBlock(body: string): { readonly time: string; readonly end?: string; readonly next: number } | null {
  const a = scanClock(body, 0);
  if (!a) return null;
  const meridiemA = scanMeridiem(body, a.next);
  const afterA = meridiemA ? meridiemA.next : a.next;

  let b: ReturnType<typeof scanClock>;
  let meridiemB: ReturnType<typeof scanMeridiem> = null;
  const dash = skipSpace(body, afterA);
  if (isDash(body.charCodeAt(dash))) {
    b = scanClock(body, skipSpace(body, dash + 1));
    if (b) meridiemB = scanMeridiem(body, b.next);
  }

  const resolve = (clock: NonNullable<typeof a>, pm: boolean | undefined): string | null =>
    pm === undefined ? clock.time : twelveToTwentyFour(clock.hours, clock.minutes, pm);

  let time: string | null;
  let end: string | undefined;
  let next: number;
  if (b) {
    let endTime: string | null;
    if (!meridiemA === !meridiemB) {
      // Both clocks have a suffix, or neither has one: each is read on its own.
      time = resolve(a, meridiemA?.pm);
      endTime = resolve(b, meridiemB?.pm);
    } else if (meridiemA) {
      time = resolve(a, meridiemA.pm);
      endTime = time === null ? null : otherClock(b, time, false);
    } else {
      endTime = resolve(b, meridiemB?.pm);
      time = endTime === null ? null : otherClock(a, endTime, true);
    }
    if (endTime === null) return null;
    end = endTime;
    next = meridiemB ? meridiemB.next : b.next;
  } else {
    time = resolve(a, meridiemA?.pm);
    next = afterA;
  }
  if (time === null) return null;
  if (next < body.length && !isSpace(body.charCodeAt(next))) return null;
  // A dash that stands alone after the block separates it from the words.
  const after = skipSpace(body, next);
  if (isDash(body.charCodeAt(after)) && (after + 1 >= body.length || isSpace(body.charCodeAt(after + 1)))) next = after + 1;
  return end === undefined ? { time, next } : { time, end, next };
}

const isIdChar = (code: number): boolean =>
  (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f || code === 0x2d;
/** A character that can be part of a recurrence rule: an ASCII letter or digit, a blank, ":", "," or "!". */
const isRuleChar = (code: number): boolean => isAsciiLetter(code) || (code >= 0x30 && code <= 0x39) || isSpace(code) || code === 0x3a || code === 0x2c || code === 0x21;
const isAsciiLetter = (code: number): boolean => (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

/** The index after a run of characters that satisfy `test`, starting at `i`. */
function skipWhile(s: string, i: number, test: (code: number) => boolean): number {
  let j = i;
  while (j < s.length && test(s.charCodeAt(j))) j++;
  return j;
}

/** An emoji marker at `i`: the index after it, or -1 when it is not a marker (and nothing was set). */
function readEmoji(body: string, i: number, found: Found): number {
  const cp = body.codePointAt(i);
  if (cp === undefined) return -1;
  let j = i + (cp > 0xffff ? 2 : 1);
  const kind = DATE_EMOJI.get(cp);
  const priority = PRIORITY_EMOJI.get(cp);
  if (kind === undefined && priority === undefined && cp !== RECURRENCE_EMOJI && cp !== ID_EMOJI && cp !== DEPENDS_EMOJI && cp !== ON_COMPLETION_EMOJI) return -1;
  if (body.charCodeAt(j) === VARIATION_SELECTOR) j++;
  if (kind !== undefined) {
    const date = scanDate(body, skipSpace(body, j));
    if (!date || isWordCharAt(body, date.next)) return -1;
    found.dates[kind] ??= date.date;
    return date.next;
  }
  if (priority !== undefined) {
    found.priority ??= priority;
    return j;
  }
  if (cp === RECURRENCE_EMOJI) {
    // The rule runs on while the characters can be part of one.
    return skipWhile(body, j, isRuleChar);
  }
  const valueStart = skipSpace(body, j);
  let end = skipWhile(body, valueStart, cp === ON_COMPLETION_EMOJI ? isAsciiLetter : isIdChar);
  if (end === valueStart) return -1;
  if (cp === ON_COMPLETION_EMOJI) {
    // Only the two actions that exist, and only when they are the whole value ("🏁 Keep going" is words).
    const word = body.slice(valueStart, end).toLowerCase();
    return (word === "keep" || word === "delete") && atMarker(body, end) ? end : -1;
  }
  if (cp === DEPENDS_EMOJI) {
    // More ids after commas.
    for (;;) {
      const comma = skipSpace(body, end);
      if (body.charCodeAt(comma) !== 0x2c) break;
      const next = skipSpace(body, comma + 1);
      const idEnd = skipWhile(body, next, isIdChar);
      if (idEnd === next) break;
      end = idEnd;
    }
  }
  // An id is a value only when nothing but a marker or the end of the line follows it: "Renew passport" is two words.
  return atMarker(body, end) ? end : -1;
}

/**
 * True when only blanks and then the end of the line, or the start of another marker, follow `i`. A "[" or "(" starts a marker
 * only when it is an inline field: a key that the field reader knows (also the ones it removes) and "::" follow it.
 * "(renew soon)" and "[[Passport]]" are text. A "#" is always taken as a tag, although "#3" may be words.
 */
function atMarker(body: string, i: number): boolean {
  const k = skipSpace(body, i);
  if (k >= body.length) return true;
  const code = body.charCodeAt(k);
  if (code === 0x5b || code === 0x28) return fieldStart(body, k) >= 0;
  if (code === 0x23) return true;
  // A block id that ends the line.
  if (code === 0x5e) return skipWhile(body, k + 1, isIdChar) === body.length && k + 1 < body.length;
  const cp = body.codePointAt(k);
  return cp !== undefined && (DATE_EMOJI.has(cp) || PRIORITY_EMOJI.has(cp) || cp === RECURRENCE_EMOJI || cp === ID_EMOJI || cp === DEPENDS_EMOJI || cp === ON_COMPLETION_EMOJI);
}

/**
 * The start of an inline field at `i` ("[" or "("): the key that the field reader knows (a date key, "priority" or a key that is
 * removed) and the index of its value after "::" and blanks, or -1 when what follows is not a field.
 */
function fieldHead(body: string, i: number): { readonly key: string; readonly valueStart: number } | null {
  let j = skipSpace(body, i + 1);
  const keyStart = j;
  while (j < body.length && j - keyStart <= MAX_KEY_LENGTH && isAsciiLetter(body.charCodeAt(j))) j++;
  const key = body.slice(keyStart, j).toLowerCase();
  if (!DATE_KEYS.has(key) && !IGNORED_KEYS.has(key) && key !== "priority") return null;
  j = skipSpace(body, j);
  if (body.charCodeAt(j) !== 0x3a || body.charCodeAt(j + 1) !== 0x3a) return null;
  return { key, valueStart: skipSpace(body, j + 2) };
}

/** The index of the value of the inline field at `i`, or -1 when there is none ("[due:: ...", "(note)"). */
const fieldStart = (body: string, i: number): number => fieldHead(body, i)?.valueStart ?? -1;

/** An inline field "[key:: value]" or "(key:: value)" at `i`: the index after it, or -1. */
function readField(body: string, i: number, found: Found, nextClose: (code: number, from: number) => number): number {
  const close = body.charCodeAt(i) === 0x5b ? 0x5d : 0x29;
  const head = fieldHead(body, i);
  if (!head) return -1;
  const kind = DATE_KEYS.get(head.key);
  const ignored = IGNORED_KEYS.has(head.key);
  const j = head.valueStart;

  if (ignored) {
    // Whatever stands up to the closing bracket is its value.
    const end = nextClose(close, j);
    return end > j ? end + 1 : -1;
  }
  if (kind === undefined) {
    const wordEnd = skipWhile(body, j, isAsciiLetter);
    const level = PRIORITY_WORDS.get(body.slice(j, wordEnd).toLowerCase());
    const end = skipSpace(body, wordEnd);
    if (level === undefined || body.charCodeAt(end) !== close) return -1;
    found.priority ??= level;
    return end + 1;
  }
  const value = scanWikiDate(body, j) ?? scanDateTime(body, j);
  if (!value) return -1;
  const end = skipSpace(body, value.next);
  if (body.charCodeAt(end) !== close) return -1;
  if (found.dates[kind] === undefined) {
    found.dates[kind] = value.date;
    const time = (value as { readonly time?: string }).time;
    if (time !== undefined && TIME_KINDS.has(kind) && found.fieldTime === undefined) {
      found.fieldTime = time;
      found.fieldTimeFrom = kind as TimeSource;
    }
  }
  return end + 1;
}

/** Cuts the markers out of `body` and returns what is left, with the findings written into `found`. */
function cutMarkers(body: string, formats: TaskFormats, found: Found): string {
  if (!formats.tasksEmoji && !formats.inlineFields) return body;
  // The next closing bracket at or after an index. The scan only moves forward, so the last answer is kept for as long as it
  // is still ahead: a line of many field starts with no closing bracket costs one search, not one each.
  const closers = new Map<number, number>();
  const nextClose = (code: number, from: number): number => {
    let at = closers.get(code);
    if (at === undefined || (at !== -1 && at < from)) {
      at = body.indexOf(String.fromCharCode(code), from);
      closers.set(code, at);
    }
    return at;
  };
  let spans: CodeSpanFinder | undefined;

  let result = "";
  let gap = false;
  let last = 0;
  const add = (piece: string): void => {
    if (piece === "") return;
    // Two words that a removed marker had between them do not touch afterwards.
    if (gap && result !== "" && !isSpace(piece.charCodeAt(0)) && !CLOSING.has(piece.charAt(0))) result += " ";
    result += piece;
    gap = false;
  };
  let i = 0;
  while (i < body.length) {
    const c = body.charCodeAt(i);
    if (c === 0x60) {
      // A code span is text: nothing inside it is a marker.
      spans ??= new CodeSpanFinder(body);
      const span = spans.find(i);
      i = span ? span.next : i + backtickRun(body, i);
      continue;
    }
    if (c === 0x5c) {
      // A backslash makes the next character text.
      i += isEscapable(body.charCodeAt(i + 1)) ? 2 : 1;
      continue;
    }
    let end = -1;
    if (formats.inlineFields && (c === 0x5b || c === 0x28)) end = readField(body, i, found, nextClose);
    else if (formats.tasksEmoji && c >= 0x2300) end = readEmoji(body, i, found);
    if (end > i) {
      add(body.slice(last, i).trimEnd());
      gap = true;
      last = end;
      i = end;
    } else {
      i++;
    }
  }
  add(body.slice(last));
  return result;
}

/**
 * Parses one line of Markdown. `null` when the line is not a task (no checkbox). With every format off only the status and
 * the text are read.
 */
export function parseTaskLine(line: string, formats: TaskFormats): ParsedTask | null {
  const lineEnd = line.search(/[\r\n]/);
  const first = lineEnd < 0 ? line : line.slice(0, lineEnd);
  const box = readCheckbox(first);
  if (!box) return null;

  let body = first.slice(skipSpace(first, box.body));
  let time: string | undefined;
  let timeFrom: TimeSource | undefined;
  let end: string | undefined;
  if (formats.dayPlanner) {
    const block = readTimeBlock(body);
    if (block) {
      time = block.time;
      timeFrom = "block";
      end = block.end;
      body = body.slice(block.next);
    }
  }
  const found: Found = { dates: {} };
  const text = plainText(cutMarkers(body, formats, found));
  if (time === undefined && found.fieldTime !== undefined) {
    time = found.fieldTime;
    timeFrom = found.fieldTimeFrom;
  }

  return {
    status: statusOf(box.statusChar),
    statusChar: box.statusChar,
    text,
    dates: found.dates,
    ...(time !== undefined && timeFrom !== undefined ? { time, timeFrom } : {}),
    ...(end !== undefined ? { end } : {}),
    ...(found.priority !== undefined ? { priority: found.priority } : {}),
  };
}
