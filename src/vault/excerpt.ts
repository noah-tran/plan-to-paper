// The excerpt of a daily note: the text under the first heading that has the configured text, up to
// the next heading of the same or a higher level, as plain text of at most `EXCERPT_MAX_CHARS` characters. Pure: no Obsidian import
// and no Node API.
//
// The headings come from the metadata cache (so a "# heading" in a code block is not one) and the lines from the note's text.
//   - The heading is found by its text, without its markup, compared in lower case and with runs of blanks as one blank. The
//     first one wins. "#" marks and the level do not matter: any level can be the heading.
//   - The section runs from the line after the heading (after its underline, for a heading with an underline) to the line before the
//     next heading whose level is the same or a lower number, or to the end of the note. Lower headings (deeper levels) belong to it.
//   - Lines that the cache lists as tasks are left out (the reader has them as items); everything else stays.
//   - Comments and code are cut out first, by one scan from left to right over the lines of the section (`scanLines`), with the
//     states "normal", "code fence", "HTML comment" and "%% comment":
//       * In the normal state, a line that starts (up to three blanks in) with three or more backticks, or three or more tildes,
//         opens a code fence. A line of backticks cannot have another backtick after the run (then it is a code span). The fence
//         ends at a line that has, after at most three blanks, a run of the same character at least as long as the opening run and
//         nothing else but blanks; with no such line it ends with the section. The lines of a fence are code: kept as written, and
//         nothing in them is a comment. The fence lines themselves go.
//       * An HTML comment starts at "<!--" and ends at the first "-->" after it, on the same line or on a later one; "<!-->" and
//         "<!--->" are whole (empty) comments. A "%%" comment starts at "%%" and ends at the next "%%". While a comment is open
//         the scan looks for its end only: a fence, a heading mark or the other kind of comment inside it is nothing. What is
//         before the start and after the end on the same line stays; lines that are wholly inside a comment go, empty ones too,
//         and so does a line that has nothing left once its comment is cut out. After a comment ended, the rest of its line is
//         normal text, but a fence is only looked for at the start of a line.
//       * An opener that has no end in the rest of the section: at the start of a line (only blanks before it) it hides everything
//         up to the end of the section; in the middle of a line it is plain text (the reading view shows it so). The end is looked
//         for in the raw lines, whatever they hold.
//       * A backslash makes the next character that it can escape plain text, so a backslash before "<!--" or "%%" starts nothing; a
//         code span (found as `CodeSpanFinder` finds it, on one line) protects what is in it.
//   - Plain text, line by line: blank lines between blocks become one empty line; "#" marks of lower headings, ">" quote marks and a
//     callout's "[!type]" are removed; list markers become "- " with two blanks of indent for each level (up to four); the level
//     comes from the indents of the items above, in whatever unit (a tab is up to the next multiple of four columns), and a
//     line of text that is indented as much as an item or less ends that item's level and the ones below it, while a line that is
//     indented more is a continuation and changes nothing. The checkbox of a task line that the cache did not list is removed
//     (its words stay); a rule ("---") and the separator row of a table are removed, and a table row loses the "|" marks at its ends;
//     inline Markdown goes through `plainText` (links give their text, emphasis loses its marks, an embed goes). A line that has
//     nothing left (an embed alone) is removed.
//   - Longer than the cap: cut at the last blank within the final 100 characters (else at the cap), then "…" is added. The lines
//     are read one at a time and the reading stops as soon as the text is longer than the cap, which does not change the result.
import { plainText } from "./parse";
import { backtickRun, CodeSpanFinder, isEscapable } from "./parse/markdown";

/** The longest excerpt, in characters, "…" included. A day page has room for a few lines, and a note can hold a whole diary. */
export const EXCERPT_MAX_CHARS = 1000;
/** How far back from the cap a cut looks for a blank, so that a word is not cut in two. */
const WORD_SEARCH = 100;
const MAX_INDENT_LEVEL = 4;

/** The part of a heading of the metadata cache that the excerpt needs. */
export interface ExcerptHeading {
  readonly heading: string;
  readonly level: number;
  readonly position: { readonly start: { readonly line: number }; readonly end: { readonly line: number } };
}

const normalize = (text: string): string => plainText(text).replace(/\s+/g, " ").trim().toLowerCase();

const RULE = /^ {0,3}([-*_])( *\1){2,} *$/;
const TABLE_SEPARATOR = /^[\s|:-]+$/;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+/;
const CHECKBOX = /^\[.\]\s+/;
const HEADING_MARKS = /^ {0,3}#{1,6}(?:\s+|$)/;
const CALLOUT = /^\[![^\]]*\][+-]?\s*/;

/** The indent of `text` in columns: a blank is one, a tab goes to the next multiple of four. */
function indentOf(text: string): number {
  let width = 0;
  for (const char of text) width += char === "\t" ? 4 - (width % 4) : 1;
  return width;
}

/** The leading blanks of `text` (spaces and tabs). */
function leadingBlanks(text: string): string {
  let end = 0;
  while (end < text.length && (text.charCodeAt(end) === 0x20 || text.charCodeAt(end) === 0x09)) end++;
  return text.slice(0, end);
}

// ---------------------------------------------------------------------------------------------------------------------
// The scan of comments and code.

/** One line that is left after the scan: code kept as written, or the text of the line with its comments cut out. "" is an empty line. */
export interface ScannedLine {
  readonly code: boolean;
  readonly text: string;
  /** The index of the line in the section. */
  readonly index: number;
}

interface Fence {
  readonly char: number;
  readonly length: number;
}

const BACKTICK = 0x60;
const TILDE = 0x7e;

/** The number of spaces at the start of `line`, counted up to `max + 1` (more than `max` means "too many"). */
function spacesAtStart(line: string, max: number): number {
  let n = 0;
  while (n <= max && line.charCodeAt(n) === 0x20) n++;
  return n;
}

/** The fence that `line` opens, or null. */
function opensFence(line: string): Fence | null {
  const start = spacesAtStart(line, 3);
  if (start > 3) return null;
  const char = line.charCodeAt(start);
  if (char !== BACKTICK && char !== TILDE) return null;
  let end = start;
  while (line.charCodeAt(end) === char) end++;
  if (end - start < 3) return null;
  // The text after a run of backticks cannot hold a backtick: a line with three backticks, a word and a backtick is a code span, not a fence.
  if (char === BACKTICK && line.indexOf("\x60", end) >= 0) return null;
  return { char, length: end - start };
}

/** True when `line` closes `fence`: a run of its character, at least as long, after at most three blanks, and then only blanks. */
function closesFence(line: string, fence: Fence): boolean {
  const start = spacesAtStart(line, 3);
  if (start > 3) return false;
  let end = start;
  while (line.charCodeAt(end) === fence.char) end++;
  return end - start >= fence.length && line.slice(end).trim() === "";
}

/**
 * The lines of the section after the scan for comments and code (see the header): a generator, so that the caller can stop reading
 * when it has enough. Lines that go are not yielded.
 */
export function* scanLines(lines: readonly string[]): Generator<ScannedLine, void, undefined> {
  let state: "normal" | "html" | "percent" = "normal";
  let fence: Fence | null = null;
  // Does a closer come on a later line? Worked out on first need (one pass over the lines), one flag array per kind of closer.
  const tails = new Map<string, Uint8Array>();
  const closerBelow = (closer: string, line: number): boolean => {
    let flags = tails.get(closer);
    if (flags === undefined) {
      flags = new Uint8Array(lines.length + 1);
      for (let i = lines.length - 1; i >= 0; i--) flags[i] = flags[i + 1] === 1 || (lines[i] as string).includes(closer) ? 1 : 0;
      tails.set(closer, flags);
    }
    return flags[line + 1] === 1;
  };

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index] as string;
    if (fence !== null) {
      if (closesFence(raw, fence)) fence = null;
      else yield { code: true, text: raw.trimEnd(), index };
      continue;
    }
    if (state === "normal") {
      const opened = opensFence(raw);
      if (opened !== null) {
        fence = opened;
        continue;
      }
    }

    const finder = raw.includes("\x60") ? new CodeSpanFinder(raw) : undefined;
    // An opener with only blanks before it is at the start of the line. The last place of each closer on this line is worked out once.
    const firstText = raw.length - raw.trimStart().length;
    const lastHtmlCloser = raw.lastIndexOf("-->");
    const lastPercentCloser = raw.lastIndexOf("%%");
    // (A line that holds a start of a comment is not blank, so only a line that began inside a comment can be blank and touched.)
    const startedInside = state !== "normal";
    let visible = "";
    let pos = 0;
    while (pos < raw.length) {
      if (state === "html") {
        const end = raw.indexOf("-->", pos);
        if (end < 0) break;
        pos = end + 3;
        state = "normal";
        continue;
      }
      if (state === "percent") {
        const end = raw.indexOf("%%", pos);
        if (end < 0) break;
        pos = end + 2;
        state = "normal";
        continue;
      }
      const code = raw.charCodeAt(pos);
      if (code === 0x5c && isEscapable(raw.charCodeAt(pos + 1))) {
        visible += raw.slice(pos, pos + 2);
        pos += 2;
      } else if (code === BACKTICK) {
        const span = finder?.find(pos) ?? null;
        const next = span === null ? pos + backtickRun(raw, pos) : span.next;
        visible += raw.slice(pos, next);
        pos = next;
      } else if (raw.startsWith("<!--", pos)) {
        if (raw.startsWith("<!-->", pos)) {
          pos += 5;
        } else if (raw.startsWith("<!--->", pos)) {
          pos += 6;
        } else if (pos <= firstText || lastHtmlCloser >= pos + 4 || closerBelow("-->", index)) {
          state = "html";
          pos += 4;
        } else {
          visible += "<!--";
          pos += 4;
        }
      } else if (raw.startsWith("%%", pos)) {
        if (pos <= firstText || lastPercentCloser >= pos + 2 || closerBelow("%%", index)) {
          state = "percent";
          pos += 2;
        } else {
          visible += "%%";
          pos += 2;
        }
      } else {
        visible += raw.charAt(pos);
        pos++;
      }
    }
    // A line with nothing left that had a comment on it (or was inside one) goes; a line that was empty already stays empty.
    if (visible.trim() === "") {
      if (!startedInside && raw.trim() === "") yield { code: false, text: "", index };
    } else {
      yield { code: false, text: visible, index };
    }
  }
}

/** All the lines that `scanLines` leaves. */
export function scanSection(lines: readonly string[]): ScannedLine[] {
  return [...scanLines(lines)];
}

// ---------------------------------------------------------------------------------------------------------------------
// Plain text.

/** A heading text without its closing "#" marks ("Title ##" is "Title"): the marks count only after a blank. A scan from the end, so a long run of blanks costs nothing extra. */
function withoutClosingMarks(text: string): string {
  const trimmed = text.trimEnd();
  let end = trimmed.length;
  while (end > 0 && trimmed.charCodeAt(end - 1) === 0x23) end--;
  return end < trimmed.length && end > 0 && /\s/.test(trimmed.charAt(end - 1)) ? trimmed.slice(0, end).trimEnd() : trimmed;
}

/**
 * The level of a list item, from the indents of the items above it: an item that is indented further than the last one is a level
 * deeper, an item at an indent that an earlier item had is at that item's level, whatever the indent unit (two blanks, four, a tab).
 * `indents` is the stack of the indents of the open levels; it is changed here.
 */
function listLevel(indents: number[], width: number): number {
  // The indents in the stack grow, so what is left after this loop is less than `width`: the item takes the place of the one that
  // had its indent, or opens a level below the last one.
  while (indents.length > 0 && (indents[indents.length - 1] as number) >= width) indents.pop();
  indents.push(width);
  return indents.length - 1;
}

/** One line of text as plain text; `null` when nothing is left of it (a blank line is "", not null). `indents` is the state of `listLevel`. */
function plainLine(raw: string, indents: number[]): string | null {
  // (`trimEnd`, not a pattern: a pattern for trailing blanks takes quadratic time on a long run of blanks inside the line.)
  let line = raw.trimEnd();
  if (line.trim() === "") return "";
  if (RULE.test(line) || (line.includes("|") && line.includes("-") && TABLE_SEPARATOR.test(line))) return null;
  let quoted = false;
  for (;;) {
    const stripped = line.replace(/^ {0,3}> ?/, "");
    if (stripped === line) break;
    line = stripped;
    quoted = true;
  }
  if (quoted) {
    line = line.replace(CALLOUT, "");
    if (line.trim() === "") return null;
  }
  let depth = 0;
  let marker = "";
  const heading = HEADING_MARKS.exec(line);
  const item = LIST_ITEM.exec(line);
  if (item) {
    depth = Math.min(listLevel(indents, indentOf(item[1] ?? "")), MAX_INDENT_LEVEL);
    marker = "- ";
    line = line.slice(item[0].length).replace(CHECKBOX, "");
  } else {
    // Text as indented as an item, or less, ends that item and the ones below it; text indented more is its continuation.
    const width = indentOf(leadingBlanks(line));
    while (indents.length > 0 && (indents[indents.length - 1] as number) >= width) indents.pop();
    if (heading) line = withoutClosingMarks(line.slice(heading[0].length));
    else if (line.trim().startsWith("|")) line = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  }
  const text = plainText(line);
  if (text === "") return null;
  return `${"  ".repeat(depth)}${marker}${text}`;
}

export interface SectionOptions {
  /** Indexes (in the lines given) of lines that are left out, for example the tasks of the cache. They are scanned, so that a comment or a fence that they open or close is still seen. */
  readonly skipLines?: ReadonlySet<number>;
  /** Stop reading when the text is longer than this many characters (default `EXCERPT_MAX_CHARS`; `Infinity` reads it all). */
  readonly stopAfter?: number;
}

/** The lines of a section as plain text: see the header of this file. */
export function sectionText(lines: readonly string[], options: SectionOptions = {}): string {
  const skip = options.skipLines;
  const stopAfter = options.stopAfter ?? EXCERPT_MAX_CHARS;
  const out: string[] = [];
  const indents: number[] = [];
  let length = -1;
  for (const scanned of scanLines(lines)) {
    if (skip?.has(scanned.index) === true) continue;
    const line = scanned.code ? scanned.text : plainLine(scanned.text, indents);
    if (line === null) continue;
    // One empty line at most between two lines of text, none at the start.
    if (line === "" && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(line);
    length += line.length + 1;
    // `capExcerpt` looks only at the first characters: a text that is already longer than the cap is cut the same however it goes on.
    if (line !== "" && length > stopAfter) break;
  }
  while (out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

/** `text` cut to `EXCERPT_MAX_CHARS` (see the header). */
export function capExcerpt(text: string): string {
  if (text.length <= EXCERPT_MAX_CHARS) return text;
  let cut = EXCERPT_MAX_CHARS - 1;
  const blank = text.slice(cut - WORD_SEARCH, cut + 1).search(/\s\S*$/);
  if (blank > 0) cut = cut - WORD_SEARCH + blank;
  // Do not leave the first half of a surrogate pair.
  const last = text.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut--;
  return `${text.slice(0, cut).trimEnd()}…`;
}

/**
 * The excerpt under the heading `wanted` of a note, or `undefined` when the note has no such heading or nothing is under it.
 * `headings` is what the metadata cache lists (any order), `lines` the text of the note split into lines, `taskLines` the lines (from 0)
 * that the cache lists as tasks: they are left out, because the reader has them as items. Other list lines and paragraphs stay.
 */
export function excerptOf(lines: readonly string[], headings: readonly ExcerptHeading[], wanted: string, taskLines: ReadonlySet<number> = new Set()): string | undefined {
  const target = normalize(wanted);
  if (target === "") return undefined;
  const sorted = [...headings].sort((a, b) => a.position.start.line - b.position.start.line);
  const index = sorted.findIndex((heading) => normalize(heading.heading) === target);
  const found = sorted[index];
  if (found === undefined) return undefined;
  const from = found.position.end.line + 1;
  const next = sorted.slice(index + 1).find((heading) => heading.level <= found.level);
  const to = next === undefined ? lines.length : next.position.start.line;
  if (from >= to) return undefined;
  const skipLines = new Set<number>();
  for (const line of taskLines) if (line >= from && line < to) skipLines.add(line - from);
  const text = sectionText(lines.slice(from, to), { skipLines });
  return text === "" ? undefined : capExcerpt(text);
}
