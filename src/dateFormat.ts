// The date format of a daily note's file name (the plugin keeps its own daily-note settings). It writes and
// reads a subset of the Moment-style tokens that Obsidian's daily notes use, with no dependency:
//
//   YYYY  four-digit year          YY    two-digit year (read as 2000 to 2099)
//   MM    month, two digits        M     month, no leading zero
//   DD    day of month, two digits D     day of month, no leading zero
//   MMMM  month name, "December"   MMM   short month name, "Dec"
//   dddd  weekday name, "Monday"   ddd   short weekday name, "Mon"
//   [text]  literal text           / makes a subfolder; other separators are literal text
//
// A valid format identifies exactly one day: it has a year, a month and a day of the month, and its digits can be told
// apart (M and D, which are one or two digits wide, never touch another number or a digit of the literal text, so
// "YYYY-M1D" is refused). The weekday names add nothing to that, but they are accepted, and a name that is not the
// weekday of the day is not read as that day. A format is at most 100 characters, which also bounds the work of
// `parseDate`: the pattern has no ambiguous repetition, so reading a name takes time in proportion to its length.
// Everything here is pure (no Obsidian, no Node), so it is unit tested and the vault reader can use `parseDate` as it is.
import { strings } from "./core/i18n";
import { isValidISODate, weekdayOf, type ISODate } from "./core/model/dates";

/** The supported tokens, longest first within a letter. */
export const DATE_FORMAT_TOKENS = ["YYYY", "YY", "MMMM", "MMM", "MM", "M", "dddd", "ddd", "DD", "D"] as const;
type Token = (typeof DATE_FORMAT_TOKENS)[number];
const TOKEN_SET: ReadonlySet<string> = new Set(DATE_FORMAT_TOKENS);

/** The format of Obsidian's daily notes by default, and ours. */
export const DEFAULT_DATE_FORMAT = "YYYY-MM-DD";
/** The day that the examples show: a Monday, in a month with a long name and a day below 10 (so M and D differ from MM and DD). */
export const SAMPLE_DAY: ISODate = "2026-12-07";
export const MAX_DATE_FORMAT_LENGTH = 100;

/** Characters that no common file system accepts in a name (the slash is a folder separator here and is allowed). */
const ILLEGAL_CHARACTERS = '\\:*?"<>|';
/** True for a character that cannot be in a file name: one of the characters above, or a control character. */
export const isIllegalFileNameCharacter = (char: string): boolean => char.charCodeAt(0) < 32 || ILLEGAL_CHARACTERS.includes(char);

type Part = { readonly kind: "literal"; readonly text: string } | { readonly kind: "token"; readonly token: Token };

type Compiled =
  | { readonly ok: true; readonly parts: readonly Part[]; readonly regex: RegExp; readonly captures: readonly Token[] }
  | { readonly ok: false; readonly message: string };

/** "ascii" for A to Z and a to z, "other" for any other letter ("年", "é"), null for everything else. */
const letterClass = (char: string): "ascii" | "other" | null => (/[A-Za-z]/.test(char) ? "ascii" : /\p{L}/u.test(char) ? "other" : null);
const pad = (n: number, width: number): string => String(n).padStart(width, "0");
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const tokensText = (): string => DATE_FORMAT_TOKENS.join(", ");

/** The letter run split into supported tokens ("YYYYMMDD" into YYYY, MM and DD), or null when any of it is not one. */
function splitRun(run: string): Token[] | null {
  const tokens: Token[] = [];
  let start = 0;
  for (let i = 1; i <= run.length; i++) {
    if (i === run.length || run[i] !== run[start]) {
      const chunk = run.slice(start, i);
      if (!TOKEN_SET.has(chunk)) return null;
      tokens.push(chunk as Token);
      start = i;
    }
  }
  return tokens;
}

const NUMERIC: ReadonlySet<Token> = new Set<Token>(["YYYY", "YY", "MM", "M", "DD", "D"]);
const VARIABLE_WIDTH: ReadonlySet<Token> = new Set<Token>(["M", "D"]);

function nameAlternatives(names: readonly string[]): string {
  return `(${[...names].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})`;
}

const CACHE = new Map<string, Compiled>();
const CACHE_LIMIT = 64;

function compile(format: string): Compiled {
  const cached = CACHE.get(format);
  if (cached) return cached;
  const result = compileUncached(format);
  if (CACHE.size >= CACHE_LIMIT) CACHE.clear();
  CACHE.set(format, result);
  return result;
}

function compileUncached(format: string): Compiled {
  const text = strings();
  const fail = (message: string): Compiled => ({ ok: false, message });
  if (format.trim() === "") return fail(text.ui("dateFormatEmpty"));
  if (format.length > MAX_DATE_FORMAT_LENGTH) return fail(text.ui("dateFormatTooLong", { max: MAX_DATE_FORMAT_LENGTH }));

  const parts: Part[] = [];
  const addLiteral = (literal: string): string | null => {
    for (const char of literal) if (isIllegalFileNameCharacter(char)) return char;
    if (literal === "") return null;
    const last = parts[parts.length - 1];
    if (last?.kind === "literal") parts[parts.length - 1] = { kind: "literal", text: last.text + literal };
    else parts.push({ kind: "literal", text: literal });
    return null;
  };

  const chars = Array.from(format);
  let i = 0;
  while (i < chars.length) {
    const char = chars[i] as string;
    if (char === "[") {
      const close = chars.indexOf("]", i + 1);
      if (close < 0) return fail(text.ui("dateFormatBrackets"));
      const bad = addLiteral(chars.slice(i + 1, close).join(""));
      if (bad !== null) return fail(text.ui("dateFormatBadCharacter", { char: bad }));
      i = close + 1;
    } else if (char === "]") {
      return fail(text.ui("dateFormatBrackets"));
    } else if (letterClass(char) !== null) {
      // A run of letters of one kind: "Do" is one unsupported token, and "年" next to "MM" is another.
      const kind = letterClass(char);
      let end = i;
      while (end < chars.length && letterClass(chars[end] as string) === kind) end++;
      const run = chars.slice(i, end).join("");
      const tokens = splitRun(run);
      if (tokens === null) return fail(text.ui("dateFormatUnsupported", { token: `"${run}"`, tokens: tokensText() }));
      for (const token of tokens) parts.push({ kind: "token", token });
      i = end;
    } else {
      const bad = addLiteral(char);
      if (bad !== null) return fail(text.ui("dateFormatBadCharacter", { char: bad }));
      i++;
    }
  }

  const used = new Set(parts.flatMap((part) => (part.kind === "token" ? [part.token] : [])));
  const has = (...tokens: Token[]): boolean => tokens.some((token) => used.has(token));
  if (!has("YYYY", "YY")) return fail(text.ui("dateFormatNeedsYear"));
  if (!has("MM", "M", "MMM", "MMMM")) return fail(text.ui("dateFormatNeedsMonth"));
  if (!has("DD", "D")) return fail(text.ui("dateFormatNeedsDay"));

  // "M" and "D" are one or two digits wide. Next to another number token, or next to a digit of the literal text, the
  // digits cannot be told apart ("YYYY-M1D" writes 2026-01-11 and 2026-11-01 as the same "2026-1111"). Refusing this is
  // also what keeps the pattern below free of ambiguous repetition: a one-or-two-digit group is always followed by a
  // character that is not a digit, so it can only end in one place and the match never backtracks into it.
  const isDigit = (char: string | undefined): boolean => char !== undefined && char >= "0" && char <= "9";
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    if (part?.kind !== "token" || !VARIABLE_WIDTH.has(part.token)) continue;
    const before = parts[p - 1];
    const after = parts[p + 1];
    if (before?.kind === "token" && NUMERIC.has(before.token)) return fail(text.ui("dateFormatAdjacent", { first: before.token, second: part.token }));
    if (after?.kind === "token" && NUMERIC.has(after.token)) return fail(text.ui("dateFormatAdjacent", { first: part.token, second: after.token }));
    if (before?.kind === "literal" && isDigit(before.text.slice(-1))) return fail(text.ui("dateFormatAdjacent", { first: `"${before.text.slice(-1)}"`, second: part.token }));
    if (after?.kind === "literal" && isDigit(after.text[0])) return fail(text.ui("dateFormatAdjacent", { first: part.token, second: `"${after.text[0]}"` }));
  }

  // The structure of the path does not depend on the day: check it on the sample day.
  const sample = write(parts, SAMPLE_DAY);
  for (const part of sample.split("/")) {
    if (part === "" || part.startsWith(".") || part.endsWith(".") || part.endsWith(" ")) return fail(text.ui("dateFormatBadPart"));
  }

  const captures: Token[] = [];
  const pattern = parts
    .map((part) => {
      if (part.kind === "literal") return escapeRegExp(part.text);
      captures.push(part.token);
      switch (part.token) {
        case "YYYY":
          return "(\\d{4})";
        case "YY":
        case "MM":
        case "DD":
          return "(\\d{2})";
        case "M":
        case "D":
          return "(\\d{1,2})";
        case "MMMM":
          return nameAlternatives(Array.from({ length: 12 }, (_, m) => text.monthName(m + 1, "long")));
        case "MMM":
          return nameAlternatives(Array.from({ length: 12 }, (_, m) => text.monthName(m + 1, "short")));
        case "dddd":
          return nameAlternatives(Array.from({ length: 7 }, (_, d) => text.weekdayName(d, "long")));
        case "ddd":
          return nameAlternatives(Array.from({ length: 7 }, (_, d) => text.weekdayName(d, "short")));
      }
    })
    .join("");
  return { ok: true, parts, regex: new RegExp(`^${pattern}$`), captures };
}

/** The text of `date` in the compiled parts. `date` is a valid ISO date. */
function write(parts: readonly Part[], date: ISODate): string {
  const text = strings();
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  return parts
    .map((part) => {
      if (part.kind === "literal") return part.text;
      switch (part.token) {
        case "YYYY":
          return pad(year, 4);
        case "YY":
          return pad(year % 100, 2);
        case "MM":
          return pad(month, 2);
        case "M":
          return String(month);
        case "DD":
          return pad(day, 2);
        case "D":
          return String(day);
        case "MMMM":
          return text.monthName(month, "long");
        case "MMM":
          return text.monthName(month, "short");
        case "dddd":
          return text.weekdayName(weekdayOf(date), "long");
        case "ddd":
          return text.weekdayName(weekdayOf(date), "short");
      }
    })
    .join("");
}

/**
 * The text of `date` ("2026-12-07") in `format`. Throws when the format is not valid (see `checkDateFormat`) or the
 * date is not a real calendar day; callers check the format first and get the message from there.
 */
export function formatDate(format: string, date: ISODate): string {
  const compiled = compile(format);
  if (!compiled.ok) throw new Error(`Invalid date format "${format}": ${compiled.message}`);
  if (!isValidISODate(date)) throw new Error(`"${date}" is not an ISO date (YYYY-MM-DD)`);
  return write(compiled.parts, date);
}

/**
 * The day that `text` names in `format`, or null when the format is not valid, the text does not fit it or it is not a
 * real day. The text is read whole (a name with a folder, `2026/12/2026-12-07`, but without the `.md` ending), and it must be
 * exactly what `formatDate` writes for the day it names: "2026-02-30", "Tuesday 2026-12-07" and a month name that does
 * not match the month number are all null. A year with two digits (`YY`) is read as 2000 to 2099 unless the format has
 * `YYYY` as well.
 */
export function parseDate(format: string, text: string): ISODate | null {
  const compiled = compile(format);
  if (!compiled.ok) return null;
  // No name of a valid format is longer than this (a format of 100 characters writes at most 9 characters per 4), so
  // a longer text is not a daily note and is not given to the pattern.
  if (text.length > MAX_DATE_FORMAT_LENGTH * 3) return null;
  const match = compiled.regex.exec(text);
  if (match === null) return null;

  let year: number | undefined;
  let shortYear: number | undefined;
  let month: number | undefined;
  let monthName: number | undefined;
  let day: number | undefined;
  const names = strings();
  compiled.captures.forEach((token, index) => {
    const value = match[index + 1] as string;
    switch (token) {
      case "YYYY":
        year ??= Number(value);
        break;
      case "YY":
        shortYear ??= Number(value);
        break;
      case "MM":
      case "M":
        month ??= Number(value);
        break;
      case "MMMM":
      case "MMM":
        monthName ??= Array.from({ length: 12 }, (_, m) => m + 1).find((m) => names.monthName(m, token === "MMMM" ? "long" : "short") === value);
        break;
      case "DD":
      case "D":
        day ??= Number(value);
        break;
      case "dddd":
      case "ddd":
        break;
    }
  });

  const y = year ?? (shortYear === undefined ? undefined : 2000 + shortYear);
  const m = month ?? monthName;
  if (y === undefined || m === undefined || day === undefined) return null;
  const iso = `${pad(y, 4)}-${pad(m, 2)}-${pad(day, 2)}`;
  if (!isValidISODate(iso)) return null;
  // A second year, month or weekday in the format must agree with the first: the text is what the day writes as.
  return write(compiled.parts, iso) === text ? iso : null;
}

export type DateFormatCheck =
  | { readonly ok: true; /** The note that the sample day gets, with its folder and the .md ending. */ readonly example: string }
  | { readonly ok: false; readonly message: string; /** The note that the default format gives the sample day. */ readonly example: string };

/** "Daily/2026-12-07.md": the vault path of a daily note, from its folder (empty for the vault root) and its name. */
export const notePathOf = (folder: string, name: string): string => `${folder === "" ? "" : `${folder}/`}${name}.md`;

/**
 * Checks a format for the settings tab. When it is valid, `example` is the note that the fixed sample day (7 December
 * 2026) gets in `folder`; when it is not, `message` says what is wrong and `example` shows what the default format
 * would give, so the tab can always show a way out.
 */
export function checkDateFormat(format: string, folder = ""): DateFormatCheck {
  const compiled = compile(format);
  if (compiled.ok) return { ok: true, example: notePathOf(folder, write(compiled.parts, SAMPLE_DAY)) };
  return { ok: false, message: compiled.message, example: notePathOf(folder, formatDate(DEFAULT_DATE_FORMAT, SAMPLE_DAY)) };
}
