// The excerpt of a daily note: the section under a heading, as plain text, with a cap.
import { describe, expect, it } from "vitest";
import { capExcerpt, EXCERPT_MAX_CHARS, excerptOf, sectionText } from "./excerpt";
import { cacheOf } from "./reader-test-support";

/** The excerpt of a note given as text: the headings come from the stand-in cache. */
function excerpt(content: string, heading = "Notes"): string | undefined {
  const lines = content.split("\n");
  return excerptOf(lines, cacheOf(content).headings ?? [], heading);
}

describe("excerptOf: which section", () => {
  it("takes the text under the heading up to the next heading of the same level", () => {
    expect(excerpt("## Notes\nOne\nTwo\n## Next\nThree")).toBe("One\nTwo");
  });

  it("takes the text up to a heading of a higher level (a lower number)", () => {
    expect(excerpt("### Notes\nOne\n## Higher\nTwo")).toBe("One");
    expect(excerpt("### Notes\nOne\n# Highest\nTwo")).toBe("One");
  });

  it("keeps the headings below it in the section", () => {
    expect(excerpt("## Notes\nOne\n### Below\nTwo\n#### Further\nThree\n## Next\nFour")).toBe("One\nBelow\nTwo\nFurther\nThree");
  });

  it("runs to the end of the note when no heading ends it", () => {
    expect(excerpt("# Notes\nOne\n## Sub\nTwo")).toBe("One\nSub\nTwo");
  });

  it.each(["# Notes", "## Notes", "### Notes", "###### Notes"])("matches the heading at any level: %s", (heading) => {
    expect(excerpt(`${heading}\nBody`)).toBe("Body");
  });

  it("ignores capital letters, blanks around and runs of blanks, and the marks of the heading", () => {
    expect(excerpt("## NOTES\nBody")).toBe("Body");
    expect(excerpt("##   notes   \nBody")).toBe("Body");
    expect(excerpt("## **Notes**\nBody")).toBe("Body");
    expect(excerpt("## Notes ##\nBody")).toBe("Body");
    expect(excerpt("## Daily   log\nBody", "  daily log ")).toBe("Body");
  });

  it("matches the whole text of the heading, not a part of it", () => {
    expect(excerpt("## Meeting notes\nBody")).toBeUndefined();
    expect(excerpt("## Notes and ideas\nBody")).toBeUndefined();
  });

  it("takes the first heading that matches", () => {
    expect(excerpt("## Notes\nFirst\n## Other\nx\n## Notes\nSecond")).toBe("First");
  });

  it("reads a heading with an underline, and starts after the underline", () => {
    expect(excerpt("Notes\n-----\nBody\nLine two\nNext\n=====\nAfter")).toBe("Body\nLine two");
    // A deeper heading with an underline stays inside the section.
    expect(excerpt("Notes\n=====\nBody\nNext\n-----\nAfter")).toBe("Body\nNext\nAfter");
  });

  it("is undefined when there is no such heading, no text under it, or the heading to look for is empty", () => {
    expect(excerpt("## Other\nBody")).toBeUndefined();
    expect(excerpt("## Notes\n\n\n## Next\nBody")).toBeUndefined();
    expect(excerpt("## Notes")).toBeUndefined();
    expect(excerpt("## Notes\nBody", "")).toBeUndefined();
    expect(excerpt("## Notes\nBody", "   ")).toBeUndefined();
  });

  it("is undefined when the cache points past the text (a note that changed since)", () => {
    expect(excerptOf(["one line"], [{ heading: "Notes", level: 2, position: { start: { line: 5 }, end: { line: 5 } } }], "Notes")).toBeUndefined();
  });

  it("does not take a heading in a code block (it is not in the cache)", () => {
    expect(excerpt("```\n## Notes\nfake\n```\n## Real\nx")).toBeUndefined();
  });

  it("accepts headings in any order", () => {
    const headings = [
      { heading: "Next", level: 2, position: { start: { line: 3 }, end: { line: 3 } } },
      { heading: "Notes", level: 2, position: { start: { line: 0 }, end: { line: 0 } } },
    ];
    expect(excerptOf(["## Notes", "One", "Two", "## Next", "Three"], headings, "Notes")).toBe("One\nTwo");
  });
});

describe("excerptOf: task lines", () => {
  const content = "## Notes\nParagraph\n- plain bullet\n- [ ] open task\n- [x] done task\n  - nested plain bullet\n- [/] other task\n1. numbered\nTail";
  const lines = content.split("\n");
  const headings = cacheOf(content).headings ?? [];
  const tasks = new Set([3, 4, 6]);

  it("leaves out the lines that the cache lists as tasks, and keeps the other list lines and paragraphs", () => {
    expect(excerptOf(lines, headings, "Notes", tasks)).toBe("Paragraph\n- plain bullet\n  - nested plain bullet\n- numbered\nTail");
  });

  it("keeps the words of a task (checkbox removed) when no task lines are given", () => {
    expect(excerptOf(lines, headings, "Notes")).toBe("Paragraph\n- plain bullet\n- open task\n- done task\n  - nested plain bullet\n- other task\n- numbered\nTail");
  });

  it("is undefined when nothing but tasks is under the heading", () => {
    expect(excerptOf(["## Notes", "- [ ] a", "- [x] b"], [{ heading: "Notes", level: 2, position: { start: { line: 0 }, end: { line: 0 } } }], "Notes", new Set([1, 2]))).toBeUndefined();
  });

  it("still sees the comment that a task line closes or opens, although the line itself is left out", () => {
    const closing = "## Notes\n<!-- note\n- [ ] task -->\nvisible";
    expect(excerptOf(closing.split("\n"), cacheOf(closing).headings ?? [], "Notes", new Set([2]))).toBe("visible");
    const opening = "## Notes\nbefore\n- [ ] task %%\nhidden\n%% after";
    expect(excerptOf(opening.split("\n"), cacheOf(opening).headings ?? [], "Notes", new Set([2]))).toBe("before\nafter");
  });

  it("ignores task lines outside the section", () => {
    const text = "- [ ] before\n## Notes\ntext\n## Next\n- [ ] after";
    expect(excerptOf(text.split("\n"), cacheOf(text).headings ?? [], "Notes", new Set([0, 4]))).toBe("text");
  });
});

describe("sectionText: plain text", () => {
  it("drops blank lines at both ends and keeps at most one between blocks", () => {
    expect(sectionText(["", "", "One", "", "", "", "Two", "", ""])).toBe("One\n\nTwo");
  });

  it("strips inline Markdown with the same rules as the text of a task", () => {
    expect(sectionText(["A **bold** word, a [[Page|link]], [site](https://example.com) and `code`."])).toBe("A bold word, a link, site and code.");
  });

  it("removes an embed and the line that holds nothing else", () => {
    expect(sectionText(["Before", "![[photo.png]]", "After"])).toBe("Before\nAfter");
  });

  it("writes list items as '- ' with an indent per level, and drops the checkbox of a task", () => {
    expect(sectionText(["- one", "  - two", "    - three", "* four", "1. five", "2) six", "- [ ] open", "- [x] done"])).toBe("- one\n  - two\n    - three\n- four\n- five\n- six\n- open\n- done");
  });

  it("limits the indent to four levels", () => {
    const lines = Array.from({ length: 7 }, (_, level) => `${"  ".repeat(level)}- l${level}`);
    expect(sectionText(lines)).toBe("- l0\n  - l1\n    - l2\n      - l3\n        - l4\n        - l5\n        - l6");
  });

  it.each([
    ["two blanks", ["- a", "  - b", "    - c", "  - d", "- e"]],
    ["four blanks", ["- a", "    - b", "        - c", "    - d", "- e"]],
    ["tabs", ["- a", "\t- b", "\t\t- c", "\t- d", "- e"]],
    ["three blanks", ["- a", "   - b", "      - c", "   - d", "- e"]],
  ])("tells the levels of a list apart whatever the indent unit: %s", (_unit, lines) => {
    expect(sectionText(lines)).toBe("- a\n  - b\n    - c\n  - d\n- e");
  });

  it("starts a list again at level 0 after text, and keeps the level over a blank line", () => {
    expect(sectionText(["- a", "  - b", "text", "  - c", "", "  - d"])).toBe("- a\n  - b\ntext\n- c\n\n- d");
    expect(sectionText(["- a", "  - b", "", "  - c"])).toBe("- a\n  - b\n\n  - c");
  });

  it("an item that is less indented than the first of its list is level 0", () => {
    expect(sectionText(["    - a", "  - b", "- c"])).toBe("- a\n- b\n- c");
  });

  it("removes HTML comments, on one line or over several, and the line that held only a comment", () => {
    const lines = ["Before <!-- hidden --> after", "<!-- whole line -->", "<!--", "many", "lines", "-->", "Visible", "a <!-- x --> b <!-- y --> c", "Start <!-- open", "still hidden", "--> end", "Last"];
    expect(sectionText(lines)).toBe("Before after\nVisible\na b c\nStart\nend\nLast");
  });

  it("keeps a comment mark inside a code block, and keeps the empty line that was empty", () => {
    expect(sectionText(["```", "<!-- code -->", "```", "", "text"])).toBe("<!-- code -->\n\ntext");
  });

  it("hides the rest of the section after a comment that is never closed", () => {
    expect(sectionText(["shown", "<!-- never closed", "hidden", "- hidden too"])).toBe("shown");
  });

  it("stops reading lines once the text is longer than the cap, with the same result as reading them all", () => {
    const line = (i: number): string => `Line ${i} of a long diary entry with some words`;
    const many = Array.from({ length: 20_000 }, (_, i) => line(i));
    let touched = 0;
    const counted = new Proxy(many, {
      get(target, property, receiver) {
        if (typeof property === "string" && /^\d+$/.test(property)) touched++;
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const started = Date.now();
    const capped = capExcerpt(sectionText(counted));
    expect(Date.now() - started).toBeLessThan(500);
    expect(touched).toBeLessThan(200);
    const few = capExcerpt(sectionText(many.slice(0, 200)));
    expect(capped).toBe(few);
    expect(capped.length).toBeLessThanOrEqual(EXCERPT_MAX_CHARS);
    expect(capped.endsWith("…")).toBe(true);
  });

  it("does not stop early when the text fits in the cap", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `Line ${i}`);
    expect(sectionText(lines)).toBe(lines.join("\n"));
  });

  it("removes the quote marks and the head of a callout", () => {
    expect(sectionText(["> quoted", "> > twice", "> [!note] A callout", "> with a body", "> [!tip]"])).toBe("quoted\ntwice\nA callout\nwith a body");
  });

  it("removes the marks of a lower heading and keeps its text", () => {
    expect(sectionText(["### Lower ###", "text", "#tag stays"])).toBe("Lower\ntext\n#tag stays");
  });

  it("removes a fence and keeps the code as written", () => {
    expect(sectionText(["Before", "```ts", "const a = **1**;", "  - not a list", "```", "After", "~~~", "tilde", "~~~"])).toBe("Before\nconst a = **1**;\n  - not a list\nAfter\ntilde");
  });

  it("removes a rule and the separator row of a table, and the bars at the ends of a row", () => {
    expect(sectionText(["---", "***", "___", "| a | b |", "|---|:-:|", "| 1 | 2 |", "text"])).toBe("a | b\n1 | 2\ntext");
  });

  it("takes a line of dashes in text as text", () => {
    expect(sectionText(["a - b", "- c"])).toBe("a - b\n- c");
  });

  it("keeps a plain number with a dot as a list item only when a blank follows", () => {
    expect(sectionText(["2026. was a year"])).toBe("- was a year");
    expect(sectionText(["3.14 is pi"])).toBe("3.14 is pi");
  });

  it("is quick on a long line of blanks and dashes", () => {
    const started = Date.now();
    sectionText([`${" ".repeat(100_000)}x`, "-|".repeat(50_000), `${"- ".repeat(50_000)}x`]);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("capExcerpt", () => {
  it("has a cap of 1000 characters", () => {
    expect(EXCERPT_MAX_CHARS).toBe(1000);
  });

  it("cuts at the last blank when it is within 100 characters of the cap, and leaves the text after it out", () => {
    expect(capExcerpt(`${"a".repeat(950)} ${"b".repeat(200)}`)).toBe(`${"a".repeat(950)}…`);
  });

  it("cuts at the cap when the only blank is more than 100 characters before it", () => {
    const capped = capExcerpt(`${"a".repeat(500)} ${"b".repeat(700)}`);
    expect(capped).toBe(`${"a".repeat(500)} ${"b".repeat(498)}…`);
    expect(capped).toHaveLength(EXCERPT_MAX_CHARS);
  });

  it("looks for a blank in the last 100 characters before the cap, no further", () => {
    expect(capExcerpt(`${"a".repeat(900)} ${"b".repeat(300)}`)).toBe(`${"a".repeat(900)}…`);
    expect(capExcerpt(`${"a".repeat(899)} ${"b".repeat(300)}`)).toBe(`${"a".repeat(899)} ${"b".repeat(99)}…`);
  });

  it("leaves a text of at most the cap as it is", () => {
    const text = "a".repeat(EXCERPT_MAX_CHARS);
    expect(capExcerpt(text)).toBe(text);
  });

  it("cuts a longer text to the cap with an ellipsis, at a blank when there is one near the end", () => {
    const text = `${"word ".repeat(300)}`;
    const capped = capExcerpt(text);
    expect(capped.length).toBeLessThanOrEqual(EXCERPT_MAX_CHARS);
    expect(capped.endsWith("word…")).toBe(true);
    expect(capped.endsWith(" …")).toBe(false);
  });

  it("cuts at the cap when there is no blank near the end", () => {
    const capped = capExcerpt("x".repeat(5000));
    expect(capped).toBe(`${"x".repeat(EXCERPT_MAX_CHARS - 1)}…`);
  });

  it("does not cut a surrogate pair in two", () => {
    const capped = capExcerpt(`${"x".repeat(EXCERPT_MAX_CHARS - 2)}😀😀`);
    expect(capped).toBe(`${"x".repeat(EXCERPT_MAX_CHARS - 2)}…`);
  });

  it("cuts at a line break as well", () => {
    const capped = capExcerpt(`${"line\n".repeat(300)}`);
    expect(capped.endsWith("line…")).toBe(true);
  });
});

describe("excerptOf: the cap", () => {
  it("caps a long section", () => {
    const body = Array.from({ length: 200 }, (_, i) => `Line ${i} of a long diary entry`).join("\n");
    const text = excerpt(`## Notes\n${body}`);
    expect(text?.length).toBeLessThanOrEqual(EXCERPT_MAX_CHARS);
    expect(text?.endsWith("…")).toBe(true);
  });
});
