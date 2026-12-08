// The output path: the tokens of the file name pattern, the folder, what is refused, and the Keep both names.
import { describe, expect, it } from "vitest";
import { strings } from "../core/i18n";
import { PROFILE_IDS } from "../core/profiles";
import { DEFAULT_SETTINGS, validateFileNamePattern } from "../settings";
import {
  buildOutput,
  buildOutputPath,
  checkFileNamePattern,
  expandFileName,
  FILE_NAME_TOKENS,
  folderChain,
  keepBothCandidate,
  keepBothPath,
  KEEP_BOTH_LIMIT,
  MAX_OUTPUT_PATH_LENGTH,
  normalizeOutputFolder,
  OutputError,
  parentFolder,
  type OutputValues,
} from "./output-path";

const text = strings();
const values: OutputValues = { start: "2027-01-01", end: "2027-12-31", profile: "eink-10in-3x4", orientation: "portrait", kind: "year" };
const output = (folder: string, fileNamePattern: string) => ({ folder, fileNamePattern });
const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(OutputError);
    expect((error as OutputError).code).toBe("path-invalid");
    return (error as OutputError).message;
  }
  throw new Error("expected an OutputError");
};

describe("the default settings", () => {
  it("give the path of the example", () => {
    expect(buildOutputPath(DEFAULT_SETTINGS.output, values)).toBe("Planners/planner-2027-01-01_2027-12-31-eink-10in-3x4.pdf");
    expect(buildOutputPath(DEFAULT_SETTINGS.output, { ...values, profile: "a5", start: "2026-12-07", end: "2026-12-13" })).toBe("Planners/planner-2026-12-07_2026-12-13-a5.pdf");
  });
});

describe("the tokens", () => {
  it("lists the five tokens, and each one writes its value", () => {
    expect([...FILE_NAME_TOKENS]).toEqual(["start", "end", "profile", "orientation", "kind"]);
    expect(expandFileName("{start}", values).name).toBe("2027-01-01");
    expect(expandFileName("{end}", values).name).toBe("2027-12-31");
    expect(expandFileName("{profile}", values).name).toBe("eink-10in-3x4");
    expect(expandFileName("{orientation}", { ...values, orientation: "landscape" }).name).toBe("landscape");
    for (const kind of ["week", "month", "quarter", "year", "custom"] as const) expect(expandFileName("{kind}", { ...values, kind }).name).toBe(kind);
  });

  it("writes a token as often as the pattern has it, next to any text", () => {
    expect(expandFileName("{kind}-{start}-{kind}", values).name).toBe("year-2027-01-01-year");
    expect(expandFileName("My planner ({orientation}) {start}", values).name).toBe("My planner (portrait) 2027-01-01");
  });

  it("writes every profile id of the plugin as it is: no profile id needs cleaning", () => {
    for (const profile of PROFILE_IDS) expect(buildOutputPath(output("", "{profile}"), { ...values, profile })).toBe(`${profile}.pdf`);
  });

  it("drops {kind} when the request does not know it, and takes one separator with it, and reports it", () => {
    const unknown: OutputValues = { ...values, kind: undefined };
    expect(expandFileName("planner-{kind}-{start}", unknown)).toEqual({ name: "planner-2027-01-01", dropped: ["kind"] });
    expect(expandFileName("{kind}_{start}", unknown).name).toBe("2027-01-01");
    expect(expandFileName("{start} {kind}", unknown).name).toBe("2027-01-01");
    expect(expandFileName("a{kind}-b", unknown).name).toBe("a-b");
    expect(expandFileName("{kind}{kind}{start}", unknown)).toEqual({ name: "2027-01-01", dropped: ["kind"] });
    expect(buildOutput(output("Planners", "plan-{kind}-{end}"), unknown)).toEqual({ path: "Planners/plan-2027-12-31.pdf", dropped: ["kind"] });
    // Nothing dropped, nothing reported.
    expect(expandFileName("plan-{start}", unknown).dropped).toEqual([]);
    expect(buildOutput(DEFAULT_SETTINGS.output, values).dropped).toEqual([]);
  });

  it("refuses a name that is empty once {kind} is dropped", () => {
    expect(refusal(() => buildOutputPath(output("", "{kind}"), { ...values, kind: undefined }))).toBe(text.ui("outputNameEmpty"));
  });

  it("refuses a value of a token that is not safe in a file name (the types forbid it, so this is the defence of a caller that lies)", () => {
    const lie = (patch: Record<string, unknown>) => ({ ...values, ...patch }) as unknown as OutputValues;
    expect(refusal(() => buildOutputPath(DEFAULT_SETTINGS.output, lie({ profile: "a/b" })))).toBe(text.ui("outputValueUnsafe", { token: "{profile}", value: '"a/b"' }));
    expect(refusal(() => buildOutputPath(DEFAULT_SETTINGS.output, lie({ profile: "A5" })))).toContain("{profile}");
    expect(refusal(() => buildOutputPath(DEFAULT_SETTINGS.output, lie({ profile: "..\\x" })))).toContain("{profile}");
    expect(refusal(() => buildOutputPath(DEFAULT_SETTINGS.output, lie({ start: "2027-02-30" })))).toContain("{start}");
    expect(refusal(() => buildOutputPath(DEFAULT_SETTINGS.output, lie({ end: "x:y" })))).toContain("{end}");
    expect(refusal(() => buildOutputPath(DEFAULT_SETTINGS.output, lie({ orientation: "sideways" })))).toContain("{orientation}");
    expect(refusal(() => buildOutputPath(DEFAULT_SETTINGS.output, lie({ kind: "decade" })))).toContain("{kind}");
  });
});

describe("an invalid pattern", () => {
  it("is refused with a message that names the unknown token", () => {
    expect(checkFileNamePattern("planner-{strat}")).toEqual({ ok: false, message: text.ui("fileNameUnknownToken", { token: "{strat}", tokens: "{start}, {end}, {profile}, {orientation}, {kind}" }) });
    expect(checkFileNamePattern("{}")).toMatchObject({ ok: false, message: expect.stringContaining("{}") });
    expect(checkFileNamePattern("{Start}")).toMatchObject({ ok: false, message: expect.stringContaining("{Start}") });
    expect(checkFileNamePattern("{ start }")).toMatchObject({ ok: false, message: expect.stringContaining("{ start }") });
    expect(checkFileNamePattern("{start}{nope}")).toMatchObject({ ok: false, message: expect.stringContaining("{nope}") });
  });

  it("is refused for a brace without a partner, in any position", () => {
    for (const [pattern, char] of [["{start", "{"], ["start}", "}"], ["{start}}", "}"], ["{{start}", "{"], ["a{b{start}", "{"], ["}{start}", "}"], ["{", "{"]] as const) {
      expect(checkFileNamePattern(pattern), pattern).toEqual({ ok: false, message: text.ui("fileNameBraces", { char, example: "{start}" }) });
    }
  });

  it("is accepted with any mix of known tokens and text", () => {
    for (const pattern of ["planner", "{start}", "{start}_{end}-{profile}", "{kind}{orientation}", "a (b) [c] {start}", "plan.v2-{start}"]) {
      expect(checkFileNamePattern(pattern), pattern).toEqual({ ok: true });
    }
  });

  it("is refused by the settings tab with the same message", () => {
    const result = validateFileNamePattern("planner-{strat}");
    expect(result).toEqual({ ok: false, message: text.ui("fileNameUnknownToken", { token: "{strat}", tokens: "{start}, {end}, {profile}, {orientation}, {kind}" }) });
    expect(validateFileNamePattern("planner-{start")).toMatchObject({ ok: false });
    expect(validateFileNamePattern("planner-{kind}-{orientation}")).toEqual({ ok: true, value: "planner-{kind}-{orientation}" });
  });

  it("is refused when buildOutput gets it (a hand-edited data.json), and not turned into a path", () => {
    expect(refusal(() => buildOutputPath(output("Planners", "{oops}"), values))).toContain("{oops}");
    expect(refusal(() => buildOutputPath(output("Planners", "{start"), values))).toBe(text.ui("fileNameBraces", { char: "{", example: "{start}" }));
  });
});

describe("the .pdf ending", () => {
  it("is added once, whatever the case, also when the pattern has it", () => {
    expect(buildOutputPath(output("", "plan"), values)).toBe("plan.pdf");
    expect(buildOutputPath(output("", "plan.pdf"), values)).toBe("plan.pdf");
    expect(buildOutputPath(output("", "plan.PDF"), values)).toBe("plan.pdf");
    expect(buildOutputPath(output("", "plan.pdf.pdf"), values)).toBe("plan.pdf.pdf");
    expect(buildOutputPath(output("", "plan.v2"), values)).toBe("plan.v2.pdf");
    expect(buildOutputPath(output("", "{start}.pdf"), values)).toBe("2027-01-01.pdf");
  });

  it("is the whole name when the pattern is only the ending: that is an empty name, refused", () => {
    expect(refusal(() => buildOutputPath(output("", ".pdf"), values))).toBe(text.ui("outputNameEmpty"));
  });
});

describe("the folder", () => {
  it.each([
    ["Planners", "Planners"],
    ["", ""],
    ["   ", ""],
    ["/", ""],
    ["//", ""],
    ["/Planners/", "Planners"],
    ["Planners//2027", "Planners/2027"],
    ["  Planners / 2027  ", "Planners/2027"],
    ["///A///B///", "A/B"],
    ["Vault notes/Plans (2027)", "Vault notes/Plans (2027)"],
    ["Планы", "Планы"],
  ])("%j is the folder %j", (given, folder) => {
    expect(normalizeOutputFolder(given)).toBe(folder);
  });

  it("is the vault root when empty: the path is the file name alone", () => {
    expect(buildOutputPath(output("", "a"), values)).toBe("a.pdf");
    expect(buildOutputPath(output("/", "a"), values)).toBe("a.pdf");
  });

  it.each([".", "..", "a/./b", "a/../b", "../a", "a/..", "./a", "a/ . /b"])("refuses %j: a . or .. part", (folder) => {
    expect(refusal(() => normalizeOutputFolder(folder))).toBe(text.ui("folderBadPart"));
  });

  it.each([".hidden", "a/.obsidian", "a/b.", "a/b ", ".obsidian/plugins"])("refuses %j: a hidden part or one that ends in a dot", (folder) => {
    // "b " is trimmed to "b" (valid); the others are not.
    if (folder === "a/b ") expect(normalizeOutputFolder(folder)).toBe("a/b");
    else expect(refusal(() => normalizeOutputFolder(folder))).toBe(text.ui("folderBadPart"));
  });

  it.each(["\\", ":", "*", "?", '"', "<", ">", "|", "\u0000", "\t", "\n"])("refuses the character %j", (char) => {
    expect(refusal(() => normalizeOutputFolder(`a${char}b`))).toBe(text.ui("folderBadCharacter", { char }));
  });

  it("refuses a Windows device name as a folder, in any case and with an ending", () => {
    for (const name of ["CON", "con", "Nul", "AUX", "PRN", "COM1", "LPT9", "con.txt", "NUL.x.y"]) {
      expect(refusal(() => normalizeOutputFolder(`Plans/${name}`)), name).toBe(text.ui("outputReservedName", { name }));
    }
    expect(normalizeOutputFolder("COM10")).toBe("COM10");
    expect(normalizeOutputFolder("CONSOLE")).toBe("CONSOLE");
    expect(normalizeOutputFolder("COM0")).toBe("COM0");
  });
});

describe("the file name", () => {
  it("refuses a Windows device name, with the .pdf ending in place", () => {
    for (const pattern of ["CON", "nul", "Aux", "LPT1", "com2"]) {
      expect(refusal(() => buildOutputPath(output("", pattern), values)), pattern).toBe(text.ui("outputReservedName", { name: `${pattern}.pdf` }));
    }
    expect(buildOutputPath(output("", "CON-{start}"), values)).toBe("CON-2027-01-01.pdf");
  });

  it("refuses characters that a file name cannot hold, a slash, and a name that starts with a dot (a hand-edited data.json)", () => {
    for (const char of [":", "*", "?", '"', "<", ">", "|", "\u0007"]) {
      expect(refusal(() => buildOutputPath(output("", `a${char}b`), values)), char).toBe(text.ui("fileNameBadCharacter", { char }));
    }
    expect(refusal(() => buildOutputPath(output("", "a/b"), values))).toBe(text.ui("fileNameSeparator"));
    expect(refusal(() => buildOutputPath(output("", "a\\b"), values))).toBe(text.ui("fileNameSeparator"));
    expect(refusal(() => buildOutputPath(output("", ".hidden"), values))).toBe(text.ui("fileNameBadEdge"));
  });

  it("takes the spaces and dots off the end of the name, where Windows would drop them silently", () => {
    expect(buildOutputPath(output("", "plan. "), values)).toBe("plan.pdf");
    expect(buildOutputPath(output("", "  plan  "), values)).toBe("plan.pdf");
    expect(buildOutputPath(output("", "plan..."), values)).toBe("plan.pdf");
  });
});

describe("the length", () => {
  it("allows a path up to 232 characters and refuses a longer one (240 less the room that Keep both needs)", () => {
    const folder = "f".repeat(100);
    const room = MAX_OUTPUT_PATH_LENGTH - 8 - folder.length - 1 - 4; // folder, "/", ".pdf"
    const longest = buildOutputPath(output(folder, "n".repeat(room)), values);
    expect(longest.length).toBe(MAX_OUTPUT_PATH_LENGTH - 8);
    expect(refusal(() => buildOutputPath(output(folder, "n".repeat(room + 1)), values))).toBe(text.ui("outputPathTooLong"));
  });

  it("refuses a name or a folder of more than 255 bytes of UTF-8, which many file systems cannot hold, even when the path is short", () => {
    expect(refusal(() => buildOutputPath(output("", "年".repeat(100)), values))).toBe(text.ui("outputPathTooLong")); // 300 bytes, 100 characters
    expect(refusal(() => normalizeOutputFolder("年".repeat(86)))).toBe(text.ui("outputPathTooLong")); // 258 bytes
    expect(normalizeOutputFolder("年".repeat(85))).toBe("年".repeat(85)); // 255 bytes
  });

  it("leaves room for the Keep both suffix in a name of multi-byte characters too: 247 bytes with the .pdf ending", () => {
    const name = "年".repeat(81); // 243 bytes, and ".pdf" makes 247
    expect(buildOutputPath(output("", name), values)).toBe(`${name}.pdf`);
    expect(refusal(() => buildOutputPath(output("", `${name}n`), values))).toBe(text.ui("outputPathTooLong"));
  });

  it("is never exceeded by the longest path with the longest Keep both suffix", () => {
    const folder = "f".repeat(100);
    const path = buildOutputPath(output(folder, "n".repeat(MAX_OUTPUT_PATH_LENGTH - 8 - folder.length - 5)), values);
    expect(keepBothCandidate(path, KEEP_BOTH_LIMIT).length).toBeLessThanOrEqual(MAX_OUTPUT_PATH_LENGTH);
  });
});

describe("keepBothPath", () => {
  it("adds (2), (3), ... before .pdf, the first one that is free", () => {
    expect(keepBothPath("Planners/a.pdf", () => false)).toBe("Planners/a (2).pdf");
    const taken = new Set(["Planners/a (2).pdf", "Planners/a (3).pdf"]);
    expect(keepBothPath("Planners/a.pdf", (path) => taken.has(path))).toBe("Planners/a (4).pdf");
  });

  it("does not ask about the name it started from, and leaves a gap alone: it is the first free name, not the next after the highest", () => {
    const asked: string[] = [];
    const taken = new Set(["a (2).pdf", "a (4).pdf"]);
    expect(keepBothPath("a.pdf", (path) => (asked.push(path), taken.has(path)))).toBe("a (3).pdf");
    expect(asked).toEqual(["a (2).pdf", "a (3).pdf"]);
  });

  it("works for a path in the vault root, a name with dots and parentheses, and an ending in capitals", () => {
    expect(keepBothPath("a.pdf", () => false)).toBe("a (2).pdf");
    expect(keepBothPath("plan.v2 (1).pdf", () => false)).toBe("plan.v2 (1) (2).pdf");
    expect(keepBothCandidate("Planners/a.PDF", 2)).toBe("Planners/a (2).PDF");
    expect(keepBothCandidate("Planners/noending", 5)).toBe("Planners/noending (5)");
  });

  it("stops after (999) with a clear error, having asked about each name once", () => {
    let asked = 0;
    let error: unknown;
    try {
      keepBothPath("a.pdf", () => (asked++, true));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(OutputError);
    expect((error as OutputError).code).toBe("keep-both-exhausted");
    expect((error as OutputError).message).toBe(text.ui("outputKeepBothExhausted", { path: "a.pdf", count: 999 }));
    expect(asked).toBe(998); // (2) to (999)
    expect(keepBothPath("a.pdf", (path) => path !== "a (999).pdf")).toBe("a (999).pdf");
  });
});

describe("parentFolder and folderChain", () => {
  it("split a vault path into its folders, outermost first", () => {
    expect(parentFolder("a/b/c.pdf")).toBe("a/b");
    expect(parentFolder("c.pdf")).toBe("");
    expect(folderChain("a/b/c")).toEqual(["a", "a/b", "a/b/c"]);
    expect(folderChain("a")).toEqual(["a"]);
    expect(folderChain("")).toEqual([]);
  });
});
