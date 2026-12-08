// PDF round trip: sample planners are drawn through the real PDFKit adapter,
// the bytes are read back with pdf.js (the engine of Obsidian's PDF viewer), and the file must say what the model says:
//   - every link resolves to the page the model names, URI links are exact, every destination is an explicit [page /Fit]
//     and there are no named destinations (the link lists are compared with test/golden/pdf-links.json too);
//   - every link rectangle is at least 6 pt wide and 6 pt high and lies inside its page;
//   - the English labels and the sample vault text extract exactly, and are cut with "…" only where the layout cuts them;
//   - the item with characters outside the font is drawn with the fallback glyph, and the writer counts it;
//   - every embedded font is a subset.
// Expected labels are written out in this file (not read from the string table), so that a changed label fails the check.
//
// To change the golden file on purpose, after checking that the new links are right:
//   UPDATE_GOLDEN=1 npm test -- pdf-check        (PowerShell: $env:UPDATE_GOLDEN='1'; npm test -- pdf-check)
// which rewrites it and then fails on purpose ("golden file rewritten, review the diff"), so that a leftover
// UPDATE_GOLDEN cannot pass silently; run again without it. A plain run never writes the file.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { fixedLabels } from "../src/core/i18n/test-support";
import { planViewOf } from "../src/core/model/adapter";
import { loadTemplateSet } from "../src/core/templates";
import { build, CASES, FALLBACK_CODE_POINTS, FALLBACK_TEXT, LONG_TEXT, type Built, type CheckCase } from "./support/cases";
import { actualLinks, diffLinks, formatGolden, missingFrom, modelLinks, toCompact, toFull, type GoldenCase, type GoldenFile } from "./support/links";

const UPDATE = process.env.UPDATE_GOLDEN === "1";
const GOLDEN_URL = new URL("./golden/pdf-links.json", import.meta.url);
const GOLDEN_NOTE = "Links of the sample planners of test/pdf-check.test.ts. Regenerate with UPDATE_GOLDEN=1 npm test -- pdf-check.";
/** Our own limit, so that the golden file stays small to review. */
const GOLDEN_MAX_BYTES = 200 * 1024;

/** The smallest link that a pen or a finger can hit (points, per side). */
const MIN_LINK_SIDE = 6;

const FONT_FILES = ["AtkinsonHyperlegibleNext-Regular.ttf", "AtkinsonHyperlegibleNext-Bold.ttf"];
const fontBytes = FONT_FILES.map((name) => statSync(new URL(`../assets/fonts/${name}`, import.meta.url)).size);

/** A week is kept whole in the golden file; a month and a year as a count and a hash per page. */
const keptWhole = (spec: CheckCase): boolean => spec.range === "2026-W50";

type Links = ReturnType<typeof actualLinks>;
const built = new Map<string, Built>();
const links = new Map<string, Links>();

beforeAll(async () => {
  // One after the other: a full year takes a few seconds and a lot of memory.
  for (const spec of CASES) {
    const b = await build(spec);
    built.set(spec.name, b);
    links.set(spec.name, actualLinks(b.model, b.pdf));
  }
}, 300_000);

const get = (name: string): Built => {
  const b = built.get(name);
  if (!b) throw new Error(`case ${name} was not built`);
  return b;
};

const readGolden = (): GoldenFile => JSON.parse(readFileSync(GOLDEN_URL, "utf8")) as GoldenFile;
const outlineCount = (b: Built): number => b.pdf.outline.length + b.pdf.outline.reduce((n, o) => n + o.children.length, 0);

// ---------------------------------------------------------------------------------------------------------------------
// What the pages must say, in plain English, for the page that holds the sample week of each range.

interface Sample {
  readonly monthKey: string;
  readonly monthTitle: string;
  readonly lastDay: string;
  readonly weekNumbers: readonly string[];
  readonly weekKey: string;
  readonly weekTitle: string;
  readonly dayKey: string;
  readonly nextDayKey: string;
  readonly dayTitle: string;
  readonly dayNames: readonly string[];
  readonly indexLines: readonly string[];
  /** Titles of the outline, months and weeks in order; empty when they carry years and are not written out here. */
  readonly outline: readonly string[];
}

const SAMPLES: Readonly<Record<CheckCase["range"], Sample>> = {
  "2026-W50": {
    monthKey: "month:2026-12",
    monthTitle: "December 2026",
    lastDay: "31",
    weekNumbers: ["49", "50", "51", "52", "53"],
    weekKey: "week:2026-12-07",
    weekTitle: "Week 50",
    dayKey: "day:2026-12-07",
    nextDayKey: "day:2026-12-08",
    dayTitle: "Monday, 7 December 2026",
    dayNames: ["Mon 7 Dec", "Tue 8 Dec", "Wed 9 Dec", "Thu 10 Dec", "Fri 11 Dec", "Sat 12 Dec", "Sun 13 Dec"],
    indexLines: ["Contents", "December 2026", "Week 50", "Index", "Dec"],
    outline: ["Contents", "December 2026", "Week 50"],
  },
  "2026-12": {
    monthKey: "month:2026-12",
    monthTitle: "December 2026",
    lastDay: "31",
    weekNumbers: ["49", "50", "51", "52", "53"],
    weekKey: "week:2026-12-07",
    weekTitle: "Week 50",
    dayKey: "day:2026-12-07",
    nextDayKey: "day:2026-12-08",
    dayTitle: "Monday, 7 December 2026",
    dayNames: ["Mon 7 Dec", "Tue 8 Dec", "Wed 9 Dec", "Thu 10 Dec", "Fri 11 Dec", "Sat 12 Dec", "Sun 13 Dec"],
    indexLines: ["Contents", "December 2026", "Week 49", "Week 50", "Week 51", "Week 52", "Week 53", "Index", "Dec"],
    outline: ["Contents", "December 2026", "Week 49", "Week 50", "Week 51", "Week 52", "Week 53"],
  },
  "2027": {
    monthKey: "month:2027-06",
    monthTitle: "June 2027",
    lastDay: "30",
    weekNumbers: ["22", "23", "24", "25", "26"],
    weekKey: "week:2027-06-07",
    weekTitle: "Week 23",
    dayKey: "day:2027-06-07",
    nextDayKey: "day:2027-06-08",
    dayTitle: "Monday, 7 June 2027",
    dayNames: ["Mon 7 Jun", "Tue 8 Jun", "Wed 9 Jun", "Thu 10 Jun", "Fri 11 Jun", "Sat 12 Jun", "Sun 13 Jun"],
    // The year starts in ISO week 53 of 2026: the page says "Week 53"; the outline and the alternative text add the year.
    indexLines: ["Contents", "January 2027", "June 2027", "December 2027", "Week 53", "Week 1", "Week 23", "Week 52", "Index", "Jan", "Dec"],
    outline: [],
  },
};

const MON_SUN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SUN_SAT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The extracted lines of a page, by key, without the blank lines that pdf.js adds between runs that sit apart. */
const linesOf = (b: Built, key: string): readonly string[] => {
  const index = b.model.byKey.get(key)?.index;
  if (index === undefined) throw new Error(`no page ${key}`);
  return (b.pdf.pages[index]?.lines ?? []).filter((line) => line.trim() !== "");
};

/** The week page that holds the sample Monday: it starts on a Monday, or on the Sunday before it. */
const weekKeyOf = (b: Built): string => {
  const dayKey = SAMPLES[b.spec.range].dayKey;
  return b.model.pages.find((p) => p.kind === "week" && p.links.some((l) => l.to === dayKey))?.key as string;
};

/** True when some line is `full`, or is a prefix of `full` followed by an ellipsis (the text was cut to fit). */
const hasCut = (lines: readonly string[], full: string): boolean =>
  lines.some((l) => l === full || (l.endsWith("…") && l.length > 1 && full.startsWith(l.slice(0, -1))));

/** What the fallback leaves of the sample item: each of the three characters the font lacks becomes "?". */
const FALLBACK_DRAWN = FALLBACK_TEXT.replace(/[東京🍣]/gu, "?");

describe("the sample planners", () => {
  it("cover each golden range on four profiles in portrait, and landscape, left-handed, Sunday-start and extra pages", () => {
    const names = CASES.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const range of ["2026-W50", "2026-12", "2027"]) {
      const profiles = CASES.filter((c) => c.range === range && c.orientation === "portrait" && !c.leftHanded && c.extraPages.count === 0).map((c) => c.profile);
      expect(profiles.sort()).toEqual(["a4", "a5", "eink-10in-3x4", "letter"]);
    }
    expect(CASES.some((c) => c.orientation === "landscape")).toBe(true);
    expect(CASES.some((c) => c.leftHanded && c.weekStart === 0)).toBe(true);
    expect(CASES.some((c) => c.extraPages.count > 0)).toBe(true);
  });
});

describe.each(CASES)("$name", (spec) => {
  const set = loadTemplateSet("standard");
  const sample = SAMPLES[spec.range];

  it("has a page for every page of the model, and the outline of the model", () => {
    const b = get(spec.name);
    expect(b.pdf.pages).toHaveLength(b.model.pages.length);
    expect(b.model.pages.map((p) => p.index)).toEqual(b.model.pages.map((_, i) => i));

    // The outline: Contents, each month, and the weeks of the month one level down, each pointing at the page of its key.
    const plan = planViewOf(b.model);
    const indexOf = (key: string): number | undefined => b.model.byKey.get(key)?.index;
    const expected = [
      { title: plan.index.label, targetPage: indexOf(plan.index.to), children: [] as { title: string; targetPage: number | undefined }[] },
      ...plan.months.map((month) => ({
        title: month.label,
        targetPage: indexOf(month.to),
        children: plan.weeks.filter((week) => week.monthTo === month.to).map((week) => ({ title: week.label, targetPage: indexOf(week.to) })),
      })),
    ];
    const actual = b.pdf.outline.map((o) => ({ title: o.title, targetPage: o.targetPage, children: o.children.map((c) => ({ title: c.title, targetPage: c.targetPage })) }));
    expect(actual).toEqual(expected);
    expect(expected.every((e) => e.targetPage !== undefined && e.children.every((c) => c.targetPage !== undefined))).toBe(true);
    if (spec.weekStart === 1 && sample.outline.length > 0) {
      expect(b.pdf.outline.flatMap((o) => [o.title, ...o.children.map((c) => c.title)])).toEqual(sample.outline);
    }
  });

  it("resolves every link to the page the model names, and every URI link exactly", () => {
    const b = get(spec.name);
    const actual = links.get(spec.name) as Links;
    const wanted = modelLinks(b.model);
    expect([...actual.keys()]).toEqual(b.model.pages.map((p) => p.key));

    let uriLinks = 0;
    for (const [key, lines] of actual) {
      // Every link of the model is on its page, with the same alternative text and the same target.
      expect(missingFrom(wanted.get(key) ?? [], lines), `links of ${key} that the model asks for and the PDF lacks`).toEqual([]);
      for (const line of lines) {
        const target = line.slice(line.indexOf(" -> ") + 4);
        if (target.startsWith("obsidian://")) uriLinks++;
        else expect(b.model.byKey.has(target), `${key}: "${line}" does not lead to a page of the planner`).toBe(true);
      }
    }
    // The only URI links are the daily-note links, one on each day page.
    expect(uriLinks).toBe(b.model.pages.filter((p) => p.kind === "day").length);
  });

  it("gives every link a rectangle of at least 6 pt each way that lies inside its page", () => {
    const { pdf } = get(spec.name);
    const problems: string[] = [];
    pdf.pages.forEach((page, index) => {
      for (const link of page.links) {
        const [left, bottom, right, top] = link.rect as [number, number, number, number];
        const width = right - left;
        const height = top - bottom;
        const where = `page ${index + 1} link "${link.label ?? ""}" rect [${link.rect.map((n) => n.toFixed(1)).join(", ")}]`;
        if (width < MIN_LINK_SIDE || height < MIN_LINK_SIDE) problems.push(`${where} is ${width.toFixed(1)} x ${height.toFixed(1)} pt`);
        // Half a point of slack for the rounding of the coordinates in the file.
        if (left < -0.5 || bottom < -0.5 || right > page.width + 0.5 || top > page.height + 0.5) {
          problems.push(`${where} reaches outside the ${page.width} x ${page.height} pt page`);
        }
      }
    });
    expect(problems.slice(0, 10)).toEqual([]);
  });

  it("matches the golden links", () => {
    if (UPDATE) return; // the golden file is rewritten by the last test of the file
    const b = get(spec.name);
    const golden = readGolden().cases[spec.name];
    if (golden === undefined) expect.fail(`${spec.name} is not in test/golden/pdf-links.json: run UPDATE_GOLDEN=1 npm test -- pdf-check`);
    const diff = diffLinks(spec.name, golden.links, links.get(spec.name) as Links);
    if (diff !== "") expect.fail(diff);
    expect({ pages: b.model.pages.length, outline: outlineCount(b) }).toEqual({ pages: golden.pages, outline: golden.outline });
  });

  it("uses explicit [page /Fit] destinations and no named destinations", () => {
    const { pdf } = get(spec.name);
    const internal = pdf.pages.flatMap((p) => p.links).filter((l) => l.uri === undefined).length;
    // Every /Dest in the file is an array of a page and /Fit: one per link to a page and one per outline entry.
    expect([...pdf.raw.matchAll(/\/Dest\b[^\n]*/g)].map((m) => m[0]).filter((s) => !/^\/Dest \[\d+ 0 R \/Fit\]$/.test(s))).toEqual([]);
    expect([...pdf.raw.matchAll(/\/Dest \[\d+ 0 R \/Fit\]/g)].length).toBe(internal + outlineCount(get(spec.name)));
    // Links with an action go to a URI, never to a destination by name. (Booleans: a failure must not print the file.)
    expect(/\/S \/GoTo|\/D \(/.test(pdf.raw), "an action jumps to a destination by name").toBe(false);
    // PDFKit writes an empty name tree in every file; it must stay empty.
    expect(/\/Dests <<\s*\/Names \[\s*\]\s*>>/.test(pdf.raw), "the name tree of destinations is not empty").toBe(true);
    expect(pdf.namedDestinationCount).toBe(0);
  });

  it("embeds subsets of the fonts, never a whole font", () => {
    const b = get(spec.name);
    const { raw } = b.pdf;
    const names = [...raw.matchAll(/\/(?:BaseFont|FontName) \/([^\s/\]>]+)/g)].map((m) => m[1] as string);
    expect(names.length).toBeGreaterThanOrEqual(4); // two fonts, each named by a font object and by its descriptor
    for (const name of names) expect(name, "a subset is named with a six-letter tag and a plus").toMatch(/^[A-Z]{6}\+[\w-]+$/);

    const programs = [...raw.matchAll(/\/FontFile2 (\d+) 0 R/g)].map((m) => m[1] as string);
    expect(programs).toHaveLength(2);
    for (const program of programs) {
      const at = raw.indexOf(`\n${program} 0 obj\n`);
      const length = Number(/\/Length (\d+)/.exec(raw.slice(at, at + 120))?.[1]);
      const start = raw.indexOf("stream\n", at) + "stream\n".length;
      const inflated = inflateSync(Buffer.from(raw.slice(start, start + length), "latin1")).length;
      // The glyphs of a planner are a fraction of the 65 KB font file.
      expect(inflated).toBeLessThan(Math.min(...fontBytes) / 3);
    }
    // A week of ten pages is far smaller than the two font files together.
    if (spec.range === "2026-W50" && spec.extraPages.count === 0) expect(b.bytes).toBeLessThan((fontBytes[0] as number) + (fontBytes[1] as number));
  });

  it("extracts the English labels exactly on every kind of page", () => {
    const b = get(spec.name);
    const headings = spec.weekStart === 1 ? MON_SUN : SUN_SAT;

    // The string table's own labels, on every page of the planner.
    for (const page of b.model.pages) {
      const lines = linesOf(b, page.key);
      for (const label of fixedLabels(b.model, page, set)) expect(lines, `${page.key}: "${label}"`).toContain(label);
    }

    // The same labels written out, so that a changed word in the table breaks the check.
    expect(linesOf(b, "index")).toEqual(expect.arrayContaining(spec.weekStart === 1 ? [...sample.indexLines] : ["Contents", sample.monthTitle, "Index"]));

    const month = linesOf(b, sample.monthKey);
    expect(month).toEqual(expect.arrayContaining([sample.monthTitle, "Contents", "Wk", ...headings, "1", sample.lastDay]));
    if (spec.weekStart === 1) expect(month).toEqual(expect.arrayContaining([...sample.weekNumbers]));

    const week = linesOf(b, weekKeyOf(b));
    if (spec.weekStart === 1) expect(week).toEqual(expect.arrayContaining([sample.weekTitle, sample.monthTitle, ...sample.dayNames]));
    else expect(week).toContain(sample.monthTitle);

    const day = linesOf(b, sample.dayKey);
    expect(day).toEqual(expect.arrayContaining([sample.dayTitle, sample.monthTitle, "Priorities", "Tasks", "Notes", "Open daily note", "07:00", "08:00", "20:00"]));
    if (spec.weekStart === 1) expect(day).toContain(sample.weekTitle);
    expect(day).not.toContain("21:00"); // the schedule ends at 21:00

    const extra = b.model.pages.find((p) => p.kind === "extra");
    if (spec.extraPages.count > 0) {
      expect(extra, "the case asks for extra pages").toBeDefined();
      expect(linesOf(b, extra?.key as string)).toContain("Notes");
    } else {
      expect(extra).toBeUndefined();
    }
  });

  it("extracts the sample vault text exactly where it fits and cut with an ellipsis where it does not", () => {
    const b = get(spec.name);
    const day = linesOf(b, sample.dayKey);

    // The day page has room for the short texts: they come out whole, tasks by priority first.
    const at = (line: string): number => day.indexOf(line);
    expect(at("Pay the invoice")).toBeGreaterThanOrEqual(0);
    expect(at("Pay the invoice")).toBeLessThan(at("Book flights"));
    expect(at("Book flights")).toBeLessThan(at("Water the plants"));
    expect(day).toEqual(expect.arrayContaining(["Buy stamps", "Call the bank", "09:00-09:15 Standup", "15:30 Dentist"]));
    expect(hasCut(day, "11:00-12:30 Design review with the whole team and the new hires")).toBe(true);

    // The long task is cut: some prefix of it and "…", and the whole text is nowhere on the page.
    expect(day.find((l) => l.startsWith("A really long errand"))?.endsWith("…")).toBe(true);
    expect(day).not.toContain(LONG_TEXT);
    expect(hasCut(day, LONG_TEXT)).toBe(true);

    // A quiet day shows its items whole.
    expect(linesOf(b, sample.nextDayKey)).toEqual(expect.arrayContaining(["Passport", "15:30 Physio"]));

    // The week row and the month cell hold less: the text is whole or cut, and never anything else. The date comes first on Monday.
    for (const key of [weekKeyOf(b), sample.monthKey]) {
      expect(hasCut(linesOf(b, key), "Sam's birthday"), `${key}: Sam's birthday`).toBe(true);
    }
  });

  it("draws the item with characters outside the font with the fallback glyph, and counts it", () => {
    const b = get(spec.name);
    // The writer says which code points it replaced, and how many characters.
    expect(b.fallbackCodePoints).toEqual(FALLBACK_CODE_POINTS);
    if (!UPDATE) expect({ count: b.fallbackCount, codePoints: b.fallbackCodePoints }).toEqual(readGolden().cases[spec.name]?.fallback);

    // The text layer holds what the writer drew: the day page has the whole item, with "?" for each replaced character.
    expect(FALLBACK_DRAWN).toBe("Lunch ?? ? menu");
    expect(linesOf(b, sample.dayKey)).toContain(FALLBACK_DRAWN);
    // No other text in the sample has a question mark, so every "?" of the text layer is a replaced character: the
    // writer's count is the number of them in the whole file (the item is drawn on several pages, some of them cut).
    const all = b.pdf.pages.flatMap((p) => p.lines);
    expect([...all.join("")].filter((c) => c === "?")).toHaveLength(b.fallbackCount);
    expect(b.fallbackCount).toBeGreaterThanOrEqual(FALLBACK_CODE_POINTS.length);
    // The characters themselves are nowhere in the text layer.
    expect(all.some((line) => /[東京🍣]/u.test(line))).toBe(false);
  });
});

describe("the golden file", () => {
  it("lists every sample planner and nothing else, and stays small", () => {
    if (UPDATE) {
      const file: GoldenFile = {
        note: GOLDEN_NOTE,
        cases: Object.fromEntries(
          CASES.map((spec) => {
            const b = get(spec.name);
            const l = links.get(spec.name) as Links;
            const golden: GoldenCase = {
              pages: b.model.pages.length,
              outline: outlineCount(b),
              fallback: { count: b.fallbackCount, codePoints: b.fallbackCodePoints },
              links: keptWhole(spec) ? toFull(l) : toCompact(l),
            };
            return [spec.name, golden];
          }),
        ),
      };
      writeFileSync(GOLDEN_URL, `${formatGolden(file)}\n`);
      // Never a pass: a leftover UPDATE_GOLDEN in a shell or a CI setting must not make the check silent.
      expect.fail("golden file rewritten, review the diff and run again without UPDATE_GOLDEN");
    }
    const golden = readGolden();
    expect(Object.keys(golden.cases).sort()).toEqual(CASES.map((c) => c.name).sort());
    expect(statSync(GOLDEN_URL).size).toBeLessThan(GOLDEN_MAX_BYTES);
  });
});
