// Replaces characters the font has no glyph for, using a fixed table of replacements. Pure: the font is reached only through the `hasGlyph` callback, so no PDF library is involved.

/** Whether the font can draw this code point. */
export type HasGlyph = (codePoint: number) => boolean;

export interface Sanitized {
  /** The text to draw. */
  readonly text: string;
  /** Each original code point that was replaced by something visible or dropped although it is visible. */
  readonly replaced: readonly number[];
}

interface Substitution {
  readonly text: string;
  /** False for changes that lose nothing a reader can see (line breaks to spaces, invisible characters dropped). */
  readonly counted: boolean;
}

/** Shown in place of a character that has no better fallback. */
const REPLACEMENT = "?";

const THIN_SPACE = "\u2009";

/** Fallbacks for characters the bundled font lacks. Applied only when the font really has no glyph. */
const TABLE: Readonly<Record<number, string>> = {
  0x2010: "-", // hyphen
  0x2011: "-", // non-breaking hyphen
  0x2032: "'", // prime
  0x2033: '"', // double prime
  0x2116: "No.", // numero sign
  0x200a: THIN_SPACE, // hair space
  0x202f: THIN_SPACE, // narrow no-break space
  0x2007: THIN_SPACE, // figure space
  0x00b5: "u", // micro sign
};

/** Line breaks and tabs are single-line text here: they become a space, silently. */
const BREAKING_WHITESPACE = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029]);

/** Characters with no visible form. Dropped without counting when the font has no glyph for them. */
const isInvisible = (cp: number): boolean =>
  cp === 0xad || // soft hyphen
  (cp >= 0x200b && cp <= 0x200f) || // zero-width spaces and joiners, direction marks
  (cp >= 0x202a && cp <= 0x202e) ||
  cp === 0x2060 ||
  (cp >= 0x2066 && cp <= 0x2069) ||
  cp === 0xfeff;

const isControl = (cp: number): boolean => cp < 0x20 || (cp >= 0x7f && cp <= 0x9f);

const COMBINING_MARK = /^\p{M}$/u;

function substitute(cp: number, hasGlyph: HasGlyph): Substitution | null {
  if (BREAKING_WHITESPACE.has(cp)) return { text: " ", counted: false };
  if (isControl(cp)) return { text: "", counted: true };
  if (hasGlyph(cp)) return null;
  if (isInvisible(cp)) return { text: "", counted: false };

  const fromTable = TABLE[cp];
  if (fromTable !== undefined && [...fromTable].every((ch) => hasGlyph(ch.codePointAt(0) as number))) {
    return { text: fromTable, counted: true };
  }

  // Latin letters the font lacks (such as O with macron): the base letter after decomposition.
  const [base, ...marks] = [...String.fromCodePoint(cp).normalize("NFD")];
  if (base !== undefined && marks.length > 0 && marks.every((m) => COMBINING_MARK.test(m)) && hasGlyph(base.codePointAt(0) as number)) {
    return { text: base, counted: true };
  }

  return { text: hasGlyph(REPLACEMENT.charCodeAt(0)) ? REPLACEMENT : "", counted: true };
}

/** The code points of the text after Unicode NFC normalisation, so that "e" plus an accent becomes one letter. */
export function toCodePoints(text: string): string[] {
  return [...text.normalize("NFC")];
}

export function sanitize(text: string, hasGlyph: HasGlyph): Sanitized {
  let out = "";
  const replaced: number[] = [];
  for (const ch of toCodePoints(text)) {
    const cp = ch.codePointAt(0) as number;
    const sub = substitute(cp, hasGlyph);
    if (sub === null) {
      out += ch;
      continue;
    }
    out += sub.text;
    if (sub.counted) replaced.push(cp);
  }
  return { text: out, replaced };
}
