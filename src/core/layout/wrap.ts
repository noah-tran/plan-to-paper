// Wraps the excerpt of a daily note into rows of text that fit a width. Pure: it measures with the writer it is given
// and has no other input. Each source line stays a line of its own: a long one is wrapped, never joined with the next. The indent of
// a list level comes back as a number of points, to be drawn as an x offset: a row's text never starts with blanks, because a
// PDF reader does not keep them when it extracts the text. No pattern here is anchored at the end of a line with a run of
// blanks in front of it (it can backtrack badly): the lines are read with one scan from left to right.
import type { PdfWriter, TextStyle } from "../../pdf/writer";

/** A row of the wrapped text and how far its left edge is moved to the right, in points. An empty text is a gap between blocks. */
export interface WrappedLine {
  readonly text: string;
  readonly indent: number;
}

/** The width of one indent step in points; two leading blanks of a line are one step (the reader writes two for each list level). */
export const INDENT_STEP = 8;
const ELLIPSIS = "…";
const MARKER = "- ";
/** A piece of a hard break has at most this many code points, so that a long run of joiners and marks is still broken. */
const MAX_CLUSTER = 16;
/** A tab counts as this many blanks. */
const TAB_COLUMNS = 4;

const isBlank = (ch: string | undefined): boolean => ch === " " || ch === "\t";

/** The words of a line, split at runs of blanks, in one pass. */
function* wordsOf(text: string): Generator<string> {
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    if (isBlank(text[i])) {
      if (start >= 0) yield text.slice(start, i);
      start = -1;
    } else if (start < 0) {
      start = i;
    }
  }
  if (start >= 0) yield text.slice(start);
}

const COMBINING = /^[\p{M}\p{Emoji_Modifier}]$/u;
const isRegionalIndicator = (ch: string): boolean => {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x1f1e6 && code <= 0x1f1ff;
};

/**
 * The pieces of a word that must not be torn apart by a hard break: a code point with the marks and skin tone modifiers after it,
 * the parts of a sequence joined with U+200D and the two halves of a flag. A surrogate pair is one code point.
 */
function* clustersOf(word: string): Generator<string> {
  let cluster = "";
  let joinNext = false;
  let flagHalves = 0;
  let size = 0;
  for (const ch of word) {
    const flag = isRegionalIndicator(ch);
    const joins = joinNext || ch === "\u200D" || COMBINING.test(ch) || (flag && flagHalves === 1);
    if (cluster !== "" && (!joins || size >= MAX_CLUSTER)) {
      yield cluster;
      cluster = "";
      flagHalves = 0;
      size = 0;
    }
    cluster += ch;
    size += 1;
    joinNext = ch === "\u200D";
    if (flag) flagHalves += 1;
  }
  if (cluster !== "") yield cluster;
}

/**
 * Wraps `text` into at most `maxLines` rows that are not wider than `width` (the indent of a row is part of its width):
 *  - Each source line is a row or more. Two leading blanks are one indent step (`INDENT_STEP` points) up to half the width;
 *    a list line ("- text") keeps its marker and its continuation rows hang under the text, not under the marker.
 *    A marker that takes more than half of the width that is left is left out (the line is then plain text).
 *  - Words are placed greedily; a word wider than a row is broken between code points, never inside a surrogate pair, an emoji
 *    sequence or a flag. A piece holds at most 16 code points, so a longer joined run is broken anyway. Every row is measured
 *    whole with the writer and fits (a piece that does not gives its longest prefix of whole pieces that does, found by bisection);
 *    only a single piece wider than the room of its row (the width less the indent, and less the marker or hang of a list item) is a
 *    row that does not. The break takes time linear in the word, n log n at worst.
 *  - Blank lines between blocks are one empty row; empty rows at the start and at the end are dropped.
 *  - When text remains after `maxLines` rows, the last row ends with "…" (cut to fit the width when it must be).
 */
export function wrapText(text: string, width: number, style: TextStyle, measure: Pick<PdfWriter, "width" | "fit">, maxLines: number): WrappedLine[] {
  if (maxLines < 1 || !(width > 0)) return [];
  const rows: WrappedLine[] = [];
  // One row more than is wanted, to learn whether text remains.
  const limit = maxLines + 1;

  const wrapLine = (line: string): void => {
    let at = 0;
    let blanks = 0;
    while (isBlank(line[at])) {
      blanks += line[at] === "\t" ? TAB_COLUMNS : 1;
      at += 1;
    }
    const indent = Math.min(Math.floor(blanks / 2) * INDENT_STEP, Math.floor(width / 2));
    let rest = line.slice(at);
    let item = rest[0] === "-" && (rest.length === 1 || isBlank(rest[1]));
    if (item) rest = rest.slice(1);
    // The marker is drawn in the first row and the rows after it hang under the text. A marker that takes more than half of what
    // is left of the width (a column of a few characters) is left out, so that no row is wider than the width.
    const hang = item ? measure.width(MARKER, style) : 0;
    if (item && hang > (width - indent) / 2) item = false;
    const room = Math.max(0, width - indent - (item ? hang : 0));

    let first = true;
    const emit = (words: string): void => {
      const text = first && item ? (words === "" ? MARKER.trimEnd() : MARKER + words) : words;
      rows.push({ text, indent: first || !item ? indent : indent + hang });
      first = false;
    };
    // The width of a row with these words and what the row may take. The marker is part of the first row of an item, so it is
    // measured with the words: every row is measured whole, never added up from parts.
    const widthOf = (words: string): number => measure.width(first && item ? MARKER + words : words, style);
    const limitNow = (): number => (first && item ? width - indent : room);
    const fits = (words: string): boolean => widthOf(words) <= limitNow();

    let current = "";
    for (const word of wordsOf(rest)) {
      if (rows.length >= limit) return;
      const joined = current === "" ? word : `${current} ${word}`;
      if (fits(joined)) {
        current = joined;
        continue;
      }
      if (current !== "") {
        emit(current);
        if (rows.length >= limit) return;
      }
      if (fits(word)) {
        current = word;
        continue;
      }

      // A word wider than a row: break it between clusters. `parts` are the clusters of the piece being made and `widths` their own
      // widths. The sum of the widths is only a signal (kerning makes the whole wider or narrower than the sum): when it passes the
      // row, and at the end of the word, the piece is measured whole. A piece that does not fit gives its longest prefix of whole
      // clusters that does, found by bisection with the real measure, and that prefix is the row; the clusters after it are carried
      // into the next piece. A single cluster wider than a row is a row of its own, so that a very narrow row still moves on.
      // Clusters that add no width cost one measure each, and a break costs a few measures of a piece for each row: linear in the
      // word, or n log n at worst.
      let parts: string[] = [];
      let widths: number[] = [];
      let sum = first && item ? hang : 0;
      /** Makes the piece fit by emitting prefixes; true when the rows reached the limit. */
      const settle = (): boolean => {
        while (parts.length > 1) {
          const whole = widthOf(parts.join(""));
          if (whole <= limitNow()) {
            sum = whole;
            return false;
          }
          let lo = 1;
          let hi = parts.length;
          while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (fits(parts.slice(0, mid).join(""))) lo = mid;
            else hi = mid;
          }
          emit(parts.slice(0, lo).join(""));
          parts = parts.slice(lo);
          widths = widths.slice(lo);
          sum = widths.reduce((total, own) => total + own, 0);
          if (rows.length >= limit) return true;
        }
        return false;
      };
      for (const cluster of clustersOf(word)) {
        const own = measure.width(cluster, style);
        parts.push(cluster);
        widths.push(own);
        sum += own;
        if (parts.length > 1 && sum > limitNow() && settle()) return;
      }
      if (settle()) return;
      current = parts.join("");
    }
    if (rows.length >= limit) return;
    if (current !== "" || item) emit(current);
  };

  let gap = false;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (rows.length >= limit) break;
    if (line.trim() === "") {
      gap = rows.length > 0;
      continue;
    }
    if (gap) rows.push({ text: "", indent: 0 });
    gap = false;
    wrapLine(line);
  }

  const cut = rows.length > maxLines;
  rows.length = Math.min(rows.length, maxLines);
  while (rows.length > 0 && rows[rows.length - 1]?.text === "") rows.pop();
  const last = rows[rows.length - 1];
  if (cut && last !== undefined) rows[rows.length - 1] = { text: measure.fit(last.text + ELLIPSIS, Math.max(0, width - last.indent), style), indent: last.indent };
  return rows;
}
