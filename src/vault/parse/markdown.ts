// Inline Markdown to plain text, for the text of a task: what the page shows is the words, not the markup. Pure: no Obsidian
// import and no Node API.
//
// What is removed or replaced:
//   links               [text](url) and [text][ref] become text (a URL may hold one level of balanced parentheses); images
//                       ![alt](url) become alt (nothing for an empty alt); <https://x> becomes https://x
//   wiki links          [[target|alias]] becomes alias, [[target]] becomes target (as written, "#" and all)
//   embeds              ![[file]] and ![[file|300]] are removed: an embed is not text
//   emphasis            **bold**, __bold__, *italic*, _italic_, ~~strike~~, ==highlight== lose their markers (nesting is handled
//                       by a second pass); "snake_case_name", "2 * 3 * 4" and "a == b" are not emphasis and stay as they are
//   code                a code span loses its backticks and what is inside is not touched (a span opens with a run of backticks
//                       and ends with the next run of the same length)
//   comments            %%hidden%% is removed
//   escapes             \* becomes * (inside a code span the backslash stays)
//   block id            a trailing " ^block-id" is removed (a caret with no blank before it, as in 2^10, is text)
// Kept as text: #tags, bare URLs, HTML. At the end every run of two or more blanks is one space and the text is trimmed (a
// single blank is kept as written: it can be a no-break space). Never throws; every pattern is built so that a long line of
// brackets, stars or backticks takes linear time (each scan stops at the next character that could start the same pattern again).
// A pattern holds no quote mark and no backtick (written \x60): the hard-coded text guard reads string literals and does not
// know regex literals.

/** A private-use pair that marks a stashed piece of text (a code span or an escaped character) until the end. */
const STASH_OPEN = "\uE000";
const STASH_CLOSE = "\uE001";
const STASH_TOKEN = /\uE000(\d+)\uE001/g;
const ESCAPE_CHARS = "\\\x60*_{}[]()#+-.!|~=<>%^";
const WORD_AFTER = "A-Za-z0-9\\u00C0-\\uFFFF";
const TICK = "\x60";

// Each emphasis pattern: the delimiter, one non-space character, anything but the delimiter, one non-space character, the delimiter.
const BOLD_STAR = /\*\*([^\s*](?:[^*]*[^\s*])?)\*\*/g;
const ITALIC_STAR = /\*([^\s*](?:[^*]*[^\s*])?)\*/g;
const STRIKE = /~~([^\s~](?:[^~]*[^\s~])?)~~/g;
const HIGHLIGHT = /==([^\s=](?:[^=]*[^\s=])?)==/g;
// Underscores count only at the edge of a word, so that snake_case stays. The first group keeps the character before.
const BOLD_UNDERSCORE = new RegExp(`(^|[^${WORD_AFTER}_])__([^\\s_](?:[^_]*[^\\s_])?)__(?![${WORD_AFTER}])`, "g");
const ITALIC_UNDERSCORE = new RegExp(`(^|[^${WORD_AFTER}_])_([^\\s_](?:[^_]*[^\\s_])?)_(?![${WORD_AFTER}])`, "g");

const COMMENT = /%%[^%]*%%/g;
const EMBED = /!\[\[[^[\]]*\]\]/g;
const WIKI_ALIAS = /\[\[[^[\]|]*\|([^[\]]*)\]\]/g;
const WIKI = /\[\[([^[\]]*)\]\]/g;
// A URL holds no parenthesis or one level of balanced ones.
const LINK = /!?\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;
const LINK_REFERENCE = /\[([^[\]]+)\]\[[^[\]]*\]/g;
const AUTOLINK = /<((?:https?|mailto):[^<>\s]*)>/g;
const BLANK_RUN = /\s{2,}/g;

/** True for a character that a backslash can escape. */
export function isEscapable(code: number): boolean {
  return code >= 0 && ESCAPE_CHARS.includes(String.fromCharCode(code));
}

/** The length of the run of backticks that starts at `i`. */
export function backtickRun(text: string, i: number): number {
  let j = i;
  while (text.charCodeAt(j) === 0x60) j++;
  return j - i;
}

export interface CodeSpan {
  readonly contentStart: number;
  readonly contentEnd: number;
  /** The index after the closing run. */
  readonly next: number;
}

/**
 * Finds code spans: a span opens with a run of backticks and ends with the next run of exactly the same length. The runs of the
 * text are listed once, by length, so that each question is a binary search: a line with thousands of runs of many lengths and
 * no matches is not scanned again for every run.
 */
export class CodeSpanFinder {
  private readonly starts = new Map<number, number[]>();

  constructor(private readonly text: string) {
    let i = text.indexOf(TICK);
    while (i >= 0) {
      const n = backtickRun(text, i);
      const list = this.starts.get(n);
      if (list) list.push(i);
      else this.starts.set(n, [i]);
      i = text.indexOf(TICK, i + n);
    }
  }

  /** The span that opens with the run of backticks at `start`, or `null` when no run of the same length follows. */
  find(start: number): CodeSpan | null {
    const n = backtickRun(this.text, start);
    const list = this.starts.get(n);
    if (!list) return null;
    // The first run of this length that begins at or after the end of the opening run.
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((list[mid] as number) < start + n) lo = mid + 1;
      else hi = mid;
    }
    const close = list[lo];
    return close === undefined ? null : { contentStart: start + n, contentEnd: close, next: close + n };
  }
}

/** The text of one line of inline Markdown, without its markup. */
export function plainText(markdown: string): string {
  // The stash marks are ours: a note that holds them is made harmless first.
  let text = markdown.split(STASH_OPEN).join("").split(STASH_CLOSE).join("");
  const stash: string[] = [];
  const keep = (piece: string): string => STASH_OPEN + (stash.push(piece) - 1) + STASH_CLOSE;

  // One pass, left to right, like the marker scan of task-line.ts: a run of backticks that is not escaped opens a code span (found
  // in the text as written, so that a backslash before the closing backtick is part of the code) and its content is kept as
  // written; a backslash outside a span makes the next character that it can escape plain text.
  let kept = "";
  let last = 0;
  let i = 0;
  let finder: CodeSpanFinder | undefined;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 0x60) {
      finder ??= new CodeSpanFinder(text);
      const span = finder.find(i);
      if (span) {
        kept += text.slice(last, i) + keep(text.slice(span.contentStart, span.contentEnd));
        i = last = span.next;
      } else {
        i += backtickRun(text, i);
      }
    } else if (code === 0x5c && isEscapable(text.charCodeAt(i + 1))) {
      kept += text.slice(last, i) + keep(text.charAt(i + 1));
      i += 2;
      last = i;
    } else {
      i++;
    }
  }
  text = kept + text.slice(last);

  text = text.replace(COMMENT, "").replace(EMBED, "");
  text = text.replace(WIKI_ALIAS, "$1").replace(WIKI, "$1").replace(LINK, "$1").replace(LINK_REFERENCE, "$1").replace(AUTOLINK, "$1");
  for (let pass = 0; pass < 2; pass++) {
    text = text.replace(BOLD_STAR, "$1").replace(ITALIC_STAR, "$1").replace(STRIKE, "$1").replace(HIGHLIGHT, "$1");
    text = text.replace(BOLD_UNDERSCORE, "$1$2").replace(ITALIC_UNDERSCORE, "$1$2");
  }
  text = stripBlockId(text.trim());
  text = text.replace(STASH_TOKEN, (_all, index: string) => stash[Number(index)] ?? "");
  return text.replace(BLANK_RUN, " ").trim();
}

/** Removes a trailing " ^block-id" (letters, digits and hyphens after a caret that follows whitespace). */
function stripBlockId(text: string): string {
  let i = text.length;
  while (i > 0) {
    const code = text.charCodeAt(i - 1);
    const idChar = (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x2d;
    if (!idChar) break;
    i--;
  }
  if (i === text.length || i < 2 || text.charCodeAt(i - 1) !== 0x5e || !/\s/.test(text.charAt(i - 2))) return text;
  return text.slice(0, i - 2).trimEnd();
}
