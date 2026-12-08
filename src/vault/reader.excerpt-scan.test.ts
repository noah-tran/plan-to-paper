// The scan of comments and code in an excerpt: explicit cases, a small independent reference model compared with the
// implementation on many random sections, and the early stop compared with reading everything.
import { describe, expect, it } from "vitest";
import { capExcerpt, EXCERPT_MAX_CHARS, type ScannedLine, scanSection, sectionText } from "./excerpt";

const TICK = "\x60";

describe("sectionText: %% comments over several lines (B1)", () => {
  it("hides the lines between two lines that hold only the marks", () => {
    expect(sectionText(["%%", "secret line", "%%", "visible"])).toBe("visible");
  });

  it("keeps the text before the start and after the end, and hides what is between them", () => {
    expect(sectionText(["text %% secret", "more secret", "end %% shown"])).toBe("text\nshown");
  });

  it("hides a heading mark, a list item and a fence inside the comment", () => {
    expect(sectionText(["%%", "# heading", "- item", "```", "%%", "after"])).toBe("after");
  });

  it("takes the next %% as the end whatever is before it on the line", () => {
    expect(sectionText(["a %% b %% c %% d %% e"])).toBe("a c e");
    // The third mark has no end after it, in the line or below: it is text.
    expect(sectionText(["a %% b %% c %% d", "e"])).toBe("a c %% d\ne");
  });

  it("hides the rest of the section when a line starts a comment that is never ended", () => {
    expect(sectionText(["x", "%% y", "z"])).toBe("x");
  });

  it("keeps a mark in the middle of a line as text when nothing ends it later", () => {
    expect(sectionText(["50 %% off", "more"])).toBe("50 %% off\nmore");
  });

  it("starts a comment in the middle of a line when a later line has the end", () => {
    expect(sectionText(["a %% b", "c", "%%", "d"])).toBe("a\nd");
  });

  it("does not look at %% inside a code span or after a backslash", () => {
    expect(sectionText(["`%%` x", "after"])).toBe("%% x\nafter");
    expect(sectionText(["\\%% a", "b"])).toBe("%% a\nb");
  });
});

describe("sectionText: comments and fences (B2)", () => {
  it("does not open a fence inside an HTML comment", () => {
    expect(sectionText(["<!--", "```", "hidden code", "```", "-->", "visible"])).toBe("visible");
  });

  it("opens a fence after the comment ended: it runs to the end of the section when nothing closes it", () => {
    expect(sectionText(["<!--", "```", "-->", "```", "visible text"])).toBe("visible text");
  });

  it("hides everything after the start of a comment that is never ended", () => {
    expect(sectionText(["<!-- start", "```", "x", "```", "y"])).toBe("");
  });

  it("does not look at a fence in the rest of a line after a comment ended", () => {
    expect(sectionText(["<!-- a --> ```", "code?", "```"])).toBe("```\ncode?");
  });

  it("does not take a comment inside a fence for a comment", () => {
    expect(sectionText(["```", "<!-- x", "%% y", "```", "after"])).toBe("<!-- x\n%% y\nafter");
  });

  it("does not close a fence with a run that has four blanks before it", () => {
    expect(sectionText(["```", "a", "    ```", "b", "```", "c"])).toBe("a\n    ```\nb\nc");
  });

  it("a fence that opens after a comment ended holds the rest of the section, marks included, when nothing closes it", () => {
    expect(sectionText(["<!-- a", "```", "-->", "```", "b", "-->", "c"])).toBe("b\n-->\nc");
  });

  it("needs a closing fence that is as long as the opening one and of the same character", () => {
    expect(sectionText(["````", "```", "still code", "````", "after"])).toBe("```\nstill code\nafter");
    expect(sectionText(["```", "~~~", "code", "```", "after"])).toBe("~~~\ncode\nafter");
    expect(sectionText(["~~~~", "~~~", "code", "~~~~~", "after"])).toBe("~~~\ncode\nafter");
  });

  it("does not take a fence with four blanks of indent, or a line of backticks with a backtick after it", () => {
    expect(sectionText(["    ```", "text"])).toBe("```\ntext");
    expect(sectionText(["```a`b", "text"])).toBe("```a`b\ntext");
  });

  it("does not close a fence with a line that has other text after the run", () => {
    expect(sectionText(["```", "a", "``` b", "c", "```", "d"])).toBe("a\n``` b\nc\nd");
  });

  it("takes an opened fence to the end of the section when it is never closed", () => {
    expect(sectionText(["```", "code", "<!-- x", "more"])).toBe("code\n<!-- x\nmore");
  });

  it("looks for the end of a comment in the raw lines, so a mark in a fence makes a middle-of-line start real", () => {
    expect(sectionText(["a <!-- b", "```", "-->", "```"])).toBe("a");
  });

  it("lets a task line that the cache lists open or close a comment, and leaves its text out", () => {
    expect(sectionText(["<!-- a", "- [ ] t -->", "visible"], { skipLines: new Set([1]) })).toBe("visible");
    expect(sectionText(["- [ ] t <!-- x", "y", "--> z"], { skipLines: new Set([0]) })).toBe("z");
    expect(sectionText(["```", "- [ ] t", "```", "a"], { skipLines: new Set([1]) })).toBe("a");
  });
});

describe("sectionText: HTML comment edge cases (N3)", () => {
  it("takes <!--> and <!---> as whole, empty comments", () => {
    expect(sectionText(["a<!-->b", "c<!--->d"])).toBe("ab\ncd");
    expect(sectionText(["<!-->", "visible", "<!--->", "also"])).toBe("visible\nalso");
  });

  it("ends a comment at the first -->, also when it is right after the start", () => {
    expect(sectionText(["a<!---->b", "c<!-- x -->d<!-- y", "z -->e"])).toBe("ab\ncd\ne");
  });

  it("keeps a start in the middle of a line as text when no end follows anywhere", () => {
    expect(sectionText(["a <!-- b", "c"])).toBe("a <!-- b\nc");
  });

  it("hides the rest when a start is at the beginning of a line, whatever follows", () => {
    expect(sectionText(["x", "  <!-- y", "z"])).toBe("x");
  });

  it("starts in the middle of a line when the end is later on the same line or on a later line", () => {
    expect(sectionText(["a <!-- b --> c"])).toBe("a c");
    expect(sectionText(["a <!-- b", "-->"])).toBe("a");
  });

  it("does not look at <!-- inside a code span or after a backslash", () => {
    expect(sectionText(["`<!--` text", "after"])).toBe("<!-- text\nafter");
    expect(sectionText(["\\<!-- a", "b"])).toBe("<!-- a\nb");
  });

  it("does not start a code span inside a comment", () => {
    expect(sectionText(["a <!-- ` --> b `x`"])).toBe("a b x");
  });

  it("keeps an empty line that was empty and drops the line that a comment left empty", () => {
    expect(sectionText(["a", "", "<!-- c -->", "", "b"])).toBe("a\n\nb");
  });
});

describe("sectionText: the level of a list item (N4)", () => {
  it("keeps the nesting over a continuation line that is indented more than the item", () => {
    expect(sectionText(["- a", "  continuation", "  - b"])).toBe("- a\ncontinuation\n  - b");
    expect(sectionText(["- a", "  - b", "    continuation of b", "    - c", "  - d"])).toBe("- a\n  - b\ncontinuation of b\n    - c\n  - d");
  });

  it("ends the item and the ones below it with a text line indented as much, or less", () => {
    expect(sectionText(["- a", "  - b", "  text", "  - c"])).toBe("- a\n  - b\ntext\n  - c");
    expect(sectionText(["- a", "  - b", "    - c", "  text", "    - d"])).toBe("- a\n  - b\n    - c\ntext\n  - d");
  });

  it("counts a tab up to the next multiple of four columns, mixed with blanks", () => {
    expect(sectionText(["- a", "\t- b", "    - c"])).toBe("- a\n  - b\n  - c");
    expect(sectionText(["- a", "   \t- b", "\t- c"])).toBe("- a\n  - b\n  - c");
    expect(sectionText(["- a", "  - b", "\t- c"])).toBe("- a\n  - b\n    - c");
    expect(sectionText(["- a", "\t\t- b", "\t- c", "  \t - d"])).toBe("- a\n  - b\n  - c\n    - d");
  });

  it("puts a tab after blanks at the next multiple of four, whichever of two items comes first", () => {
    // A tab at column 0 and a tab after three blanks are both at column 4; four blanks are column 4 as well.
    expect(sectionText(["- a", "\t- b", "   \t- c"])).toBe("- a\n  - b\n  - c");
    expect(sectionText(["- a", "    - b", "\t- c"])).toBe("- a\n  - b\n  - c");
    expect(sectionText(["- a", "   \t- b", "    - c"])).toBe("- a\n  - b\n  - c");
    // After four blanks a tab goes to column 8, a level below the item at column 4.
    expect(sectionText(["- a", "\t- b", "    \t- c"])).toBe("- a\n  - b\n    - c");
  });

  it("takes a tab as indent of a line of text too", () => {
    expect(sectionText(["- a", "\t- b", "\ttext", "\t- c"])).toBe("- a\n  - b\ntext\n  - c");
    expect(sectionText(["- a", "\t- b", "\t\tcontinuation", "\t- c"])).toBe("- a\n  - b\ncontinuation\n  - c");
  });

  it("puts an item in the place of the item that had its indent, and not a level below it", () => {
    expect(sectionText(["- a", "  - b", "  - c", "  - d"])).toBe("- a\n  - b\n  - c\n  - d");
    expect(sectionText(["- a", "  - b", "    - c", "    - d", "  - e", "- f"])).toBe("- a\n  - b\n    - c\n    - d\n  - e\n- f");
  });
});

describe("sectionText: the early stop and the cap (N1)", () => {
  it("counts the blank line between two lines of text, as the cap does", () => {
    expect(capExcerpt(sectionText(["a".repeat(1000), "", "more"]))).toBe(`${"a".repeat(999)}…`);
  });

  it("counts the line break between two lines of text, as the cap does", () => {
    expect(capExcerpt(sectionText(["a".repeat(500), "b".repeat(499), "c"]))).toBe(`${"a".repeat(500)}\n${"b".repeat(498)}…`);
  });

  /** The number of lines that `sectionText` reads from `lines`. */
  function linesRead(lines: readonly string[]): number {
    let read = 0;
    const counted = new Proxy([...lines], {
      get(target, property, receiver) {
        if (typeof property === "string" && /^\d+$/.test(property)) read++;
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    sectionText(counted);
    return read;
  }

  it("stops at the first line that makes the text longer than the cap, not later", () => {
    // Ten lines of 100 characters and the nine line breaks between them are 1009 characters; nine lines are 908.
    const lines = Array.from({ length: 40 }, () => "a".repeat(100));
    expect(linesRead(lines)).toBe(10);
  });

  it("counts the empty line between two lines of text when it works out where to stop", () => {
    // Nine lines (908 characters), an empty line (909) and a line of 91 characters (1001).
    expect(linesRead([...Array.from({ length: 9 }, () => "a".repeat(100)), "", "b".repeat(91), "c", "d"])).toBe(11);
    // With 90 characters the text is 1000 long, which is not over the cap: the next line is read.
    expect(linesRead([...Array.from({ length: 9 }, () => "a".repeat(100)), "", "b".repeat(90), "c", "d"])).toBe(12);
  });

  it("reads a long section quickly, with comments and fences in it", () => {
    const lines: string[] = [];
    for (let i = 0; i < 20_000; i++) lines.push(i % 3 === 0 ? `%% note ${i}` : i % 3 === 1 ? `a <!-- b ${i}` : `text ${i}`);
    const started = Date.now();
    capExcerpt(sectionText(lines));
    expect(Date.now() - started).toBeLessThan(500);
    const fenced = ["```", ...Array.from({ length: 20_000 }, (_, i) => `code ${i}`)];
    const begun = Date.now();
    expect(capExcerpt(sectionText(fenced)).length).toBeLessThanOrEqual(EXCERPT_MAX_CHARS);
    expect(Date.now() - begun).toBeLessThan(500);
  });
});

// --- The reference model ---------------------------------------------------------------------------------------------------------

/**
 * A second implementation of the scan, written from the rules in the header of excerpt.ts and built differently: lines are taken one
 * at a time, a fence is found with a pattern, and the text of a line is cut apart with a list of tokens, not by a scan with a position.
 */
function reference(lines: readonly string[]): ScannedLine[] {
  const out: ScannedLine[] = [];
  const fenceOpen = new RegExp(`^ {0,3}(${TICK}{3,}|~{3,})(.*)$`);
  let mode: "normal" | "html" | "percent" = "normal";
  let index = 0;
  while (index < lines.length) {
    const raw = lines[index] as string;
    const fence = mode === "normal" ? fenceOpen.exec(raw) : null;
    if (fence !== null && !((fence[1] as string).startsWith(TICK) && (fence[2] as string).includes(TICK))) {
      const mark = (fence[1] as string).charAt(0);
      const closes = new RegExp(`^ {0,3}${mark === TICK ? TICK : "~"}{${(fence[1] as string).length},}\\s*$`);
      index++;
      while (index < lines.length && !closes.test(lines[index] as string)) {
        out.push({ code: true, text: (lines[index] as string).trimEnd(), index });
        index++;
      }
      index++;
      continue;
    }

    const laterHas = (closer: string): boolean => lines.slice(index + 1).some((line) => line.includes(closer));
    // The maximal runs of backticks of the line: [start, length].
    const runs = [...raw.matchAll(new RegExp(`${TICK}+`, "g"))].map((m) => [m.index, m[0].length] as const);
    const startedInside = mode !== "normal";
    let touched = startedInside;
    let visible = "";
    let at = 0;
    while (at < raw.length) {
      if (mode !== "normal") {
        const closer = mode === "html" ? "-->" : "%%";
        const found = raw.indexOf(closer, at);
        if (found < 0) break;
        at = found + closer.length;
        mode = "normal";
        continue;
      }
      const rest = raw.slice(at);
      if (rest.startsWith("\\") && rest.length > 1 && "\\`*_{}[]()#+-.!|~=<>%^".includes(rest.charAt(1))) {
        visible += rest.slice(0, 2);
        at += 2;
      } else if (rest.startsWith(TICK)) {
        let n = 0;
        while (rest.charAt(n) === TICK) n++;
        const closing = runs.find(([start, length]) => length === n && start >= at + n);
        const stop = closing === undefined ? at + n : closing[0] + n;
        visible += raw.slice(at, stop);
        at = stop;
      } else if (rest.startsWith("<!-->") || rest.startsWith("<!--->")) {
        touched = true;
        at += rest.startsWith("<!-->") ? 5 : 6;
      } else if (rest.startsWith("<!--") || rest.startsWith("%%")) {
        const open = rest.startsWith("<!--") ? "<!--" : "%%";
        const closer = open === "<!--" ? "-->" : "%%";
        const real = raw.slice(0, at).trim() === "" || raw.indexOf(closer, at + open.length) >= 0 || laterHas(closer);
        if (real) {
          touched = true;
          mode = open === "<!--" ? "html" : "percent";
        } else {
          visible += open;
        }
        at += open.length;
      } else {
        visible += rest.charAt(0);
        at++;
      }
    }
    if (visible.trim() !== "") out.push({ code: false, text: visible, index });
    else if (!touched && raw.trim() === "") out.push({ code: false, text: "", index });
    index++;
  }
  return out;
}

/** A small seeded generator, so that a failure can be repeated. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ATOMS = ["%%", "<!--", "-->", "<!-->", "<!--->", TICK.repeat(3), "~~~", TICK, TICK.repeat(2), "text", "word", " ", "  ", "\t", "- ", "1. ", "\\", "%", "-", "<", "#", ">", "| "];

function randomSection(next: () => number): string[] {
  const count = 1 + Math.floor(next() * 8);
  return Array.from({ length: count }, () => {
    const atoms = Math.floor(next() * 5);
    let line = "";
    for (let i = 0; i < atoms; i++) line += ATOMS[Math.floor(next() * ATOMS.length)] as string;
    return line;
  });
}

describe("the scan against the reference model", () => {
  it("gives the lines that the model gives for the cases of the orchestrator", () => {
    for (const lines of [
      ["%%", "secret line", "%%", "visible"],
      ["text %% secret", "more secret", "end %% shown"],
      ["<!--", "```", "hidden code", "```", "-->", "visible"],
      ["<!--", "```", "-->", "```", "visible text"],
      ["<!-- start", "```", "x", "```", "y"],
      ["a <!-- b", "c"],
      ["a<!-->b", "c<!--->d"],
    ]) {
      expect(scanSection(lines)).toEqual(reference(lines));
    }
  });

  it("agrees on 40,000 random sections made of marks, backticks, blanks and words", () => {
    const next = random(20261205);
    for (let n = 0; n < 40_000; n++) {
      const lines = randomSection(next);
      const got = scanSection(lines);
      const want = reference(lines);
      if (JSON.stringify(got) !== JSON.stringify(want)) expect({ lines, got }).toEqual({ lines, got: want });
    }
  });

  it("agrees on random sections that are made mostly of the marks", () => {
    const next = random(77);
    const marks = ["%%", "<!--", "-->", "<!-->", TICK.repeat(3), "~~~", "\n"];
    for (let n = 0; n < 20_000; n++) {
      let text = "";
      for (let i = 0; i < 1 + Math.floor(next() * 10); i++) text += marks[Math.floor(next() * marks.length)] as string;
      const lines = text.split("\n");
      const got = scanSection(lines);
      const want = reference(lines);
      if (JSON.stringify(got) !== JSON.stringify(want)) expect({ lines, got }).toEqual({ lines, got: want });
    }
  });
});

describe("the early stop against reading everything", () => {
  const WORDS = ["alpha", "beta", "gamma", "delta", "**bold**", "[[Link|name]]", "`code`", "x".repeat(150), "y".repeat(400), "z".repeat(1200)];

  function longSection(next: () => number): string[] {
    const count = 1 + Math.floor(next() * 40);
    return Array.from({ length: count }, () => {
      const kind = next();
      if (kind < 0.12) return "";
      if (kind < 0.18) return `${"  ".repeat(Math.floor(next() * 3))}- `;
      if (kind < 0.22) return "%%";
      if (kind < 0.25) return "<!--";
      if (kind < 0.28) return "-->";
      if (kind < 0.31) return TICK.repeat(3);
      let line = kind < 0.5 ? `${"  ".repeat(Math.floor(next() * 3))}- ` : "";
      const words = 1 + Math.floor(next() * 12);
      for (let i = 0; i < words; i++) line += `${WORDS[Math.floor(next() * WORDS.length)] as string} `;
      return line;
    });
  }

  it("cuts the same text as reading the whole section, on 1,200 random sections", () => {
    const next = random(424242);
    let cut = 0;
    for (let n = 0; n < 1_200; n++) {
      const lines = longSection(next);
      const early = capExcerpt(sectionText(lines));
      const full = capExcerpt(sectionText(lines, { stopAfter: Number.POSITIVE_INFINITY }));
      if (full.endsWith("…")) cut++;
      if (early !== full) expect({ lines, early }).toEqual({ lines, early: full });
    }
    // The comparison must have had long texts to work on.
    expect(cut).toBeGreaterThan(200);
  }, 30_000);

  it("cuts the same text when blank lines, a multi-byte character and exact lengths meet the cap", () => {
    const sections: string[][] = [];
    for (const first of [498, 499, 500, 501, 998, 999, 1000, 1001]) {
      for (const second of [0, 1, 2, 499, 500]) {
        sections.push([`a${"b".repeat(first - 1)}`, "", "", "c".repeat(second), "more", "😀".repeat(60)]);
        sections.push(["a".repeat(first), "b".repeat(second), "", "tail", "tail"]);
      }
    }
    for (const lines of sections) {
      expect(capExcerpt(sectionText(lines))).toBe(capExcerpt(sectionText(lines, { stopAfter: Number.POSITIVE_INFINITY })));
    }
  });
});
