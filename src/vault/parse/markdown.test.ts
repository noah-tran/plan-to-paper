import { describe, expect, it } from "vitest";
import { plainText } from "./markdown";

describe("plainText", () => {
  it.each([
    ["**bold**", "bold"],
    ["__bold__", "bold"],
    ["*italic*", "italic"],
    ["_italic_", "italic"],
    ["***both***", "both"],
    ["**bold *and italic* inside**", "bold and italic inside"],
    ["~~gone~~", "gone"],
    ["==marked==", "marked"],
    ["`code`", "code"],
    ["``a ` b``", "a ` b"],
    ["`**not bold**`", "**not bold**"],
    ["[text](https://example.com)", "text"],
    ["![alt](a.png)", "alt"],
    ["[text][ref]", "text"],
    ["<https://example.com>", "https://example.com"],
    ["[[Note]]", "Note"],
    ["[[Note|alias]]", "alias"],
    ["[[Note#Heading]]", "Note#Heading"],
    ["[[Note#Heading|shown]]", "shown"],
    ["![[picture.png]]", ""],
    ["a ![[chart.png|300]] b", "a b"],
    ["a [[file|alias]] b", "a alias b"],
    ["![](shot.png)", ""],
    ["a [](url) b", "a b"],
    ["[text](https://example.com/a(b))", "text"],
    ["[text](https://example.com/a(b)(c)) tail", "text tail"],
    ["[text](https://example.com/a(b) tail", "[text](https://example.com/a(b) tail"],
    ["%%comment%%", ""],
    ["before %%comment%% after", "before after"],
    ["joined%%comment%%words", "joinedwords"],
    ["done ^block-1", "done"],
    ["Power 2^10", "Power 2^10"],
    ["Power x ^10", "Power x"],
    ["^id", "^id"],
    ["\\*not italic\\*", "*not italic*"],
    ["`\\*`", "\\*"],
    ["``a\\*b``", "a\\*b"],
    ["``a\\*b`` and \\*c", "a\\*b and *c"],
    ["`a` ``b`` ```c```", "a b c"],
    ["Clean `C:\\` and `D:\\`", "Clean C:\\ and D:\\"],
    ["\\`not code\\` here", "`not code` here"],
    ["`a\\`b`", "a\\b`"],
    ["\\\\", "\\"],
    ["a \\x b", "a \\x b"],
    ["`a`` b", "`a`` b"],
    ["a    b", "a b"],
    ["`  a  b  `", "a b"],
    ["snake_case_name", "snake_case_name"],
    ["a * b * c", "a * b * c"],
    ["a == b", "a == b"],
    ["#tag and #parent/child", "#tag and #parent/child"],
    ["https://example.com/a_b_c", "https://example.com/a_b_c"],
    ["  spaced  ", "spaced"],
    ["", ""],
  ])("%j gives %j", (markdown, text) => {
    expect(plainText(markdown)).toBe(text);
  });

  it("does not mistake its own private marks for a stash", () => {
    expect(plainText("a\uE0000\uE001b `c`")).toBe("a0b c");
    expect(plainText("\uE0000\uE001")).toBe("0");
  });

  it("leaves unbalanced markup alone", () => {
    expect(plainText("**a [b `c")).toBe("**a [b `c");
    expect(plainText("[[a")).toBe("[[a");
    expect(plainText("a]]")).toBe("a]]");
  });
});
