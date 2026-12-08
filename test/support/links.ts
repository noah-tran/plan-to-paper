// Links of a PDF as the check sees them: what pdf.js reads back from the file, what the model says should be there, and
// the golden form that is checked in (page keys and link lists, never bytes).
import { createHash } from "node:crypto";
import type { PlannerModel } from "../../src/core/model/types";
import type { ReadPdf } from "../../src/pdf/test/support";
import { dailyNoteUri } from "./cases";

/** One link as a line of text: its alternative text and where it goes, a page key or a URI. */
export type LinkLine = string;

export const linkLine = (label: string | undefined, target: string): LinkLine => `${label ?? ""} -> ${target}`;

/**
 * The links of each page, in the order of the file, by page key. A link to a page is "label -> page key", with the
 * key looked up from the page index that pdf.js resolved the destination to; one that points outside the document
 * shows as "?<index>" and one with no destination at all as "?". A URI link is "label -> uri".
 */
export function actualLinks(model: PlannerModel, pdf: ReadPdf): Map<string, LinkLine[]> {
  const links = new Map<string, LinkLine[]>();
  pdf.pages.forEach((page, index) => {
    const key = model.pages[index]?.key ?? `?page ${index}`;
    links.set(
      key,
      page.links.map((link) => {
        if (link.uri !== undefined) return linkLine(link.label, link.uri);
        if (link.targetPage === undefined) return linkLine(link.label, "?");
        return linkLine(link.label, model.pages[link.targetPage]?.key ?? `?${link.targetPage}`);
      }),
    );
  });
  return links;
}

/**
 * What the model says each page must link to, by page key: its own list of links, and for a day page the link that
 * opens the daily note in Obsidian. The page may carry more links (the navigation tabs); it must carry these.
 */
export function modelLinks(model: PlannerModel): Map<string, LinkLine[]> {
  const links = new Map<string, LinkLine[]>();
  for (const page of model.pages) {
    const lines = page.links.map((link) => linkLine(link.label, link.to));
    if (page.kind === "day" && page.date !== undefined) lines.push(linkLine("Open daily note", dailyNoteUri(page.date)));
    links.set(page.key, lines);
  }
  return links;
}

/** The lines of `wanted` that are not in `have`, each line used once (a link may appear twice on a page). */
export function missingFrom(wanted: readonly LinkLine[], have: readonly LinkLine[]): LinkLine[] {
  const left = new Map<LinkLine, number>();
  for (const line of have) left.set(line, (left.get(line) ?? 0) + 1);
  const missing: LinkLine[] = [];
  for (const line of wanted) {
    const n = left.get(line) ?? 0;
    if (n > 0) left.set(line, n - 1);
    else missing.push(line);
  }
  return missing;
}

/** The golden record of one page that is kept whole: the links, in order. */
export type FullGolden = Readonly<Record<string, readonly LinkLine[]>>;
/** The golden record of a page that is kept short: "page key | link count | hash of the links, in order". */
export type CompactGolden = readonly string[];

export interface GoldenCase {
  readonly pages: number;
  readonly outline: number;
  /** Characters the writer replaced, and the distinct code points among them. */
  readonly fallback: { readonly count: number; readonly codePoints: readonly number[] };
  readonly links: FullGolden | CompactGolden;
}

export interface GoldenFile {
  readonly note: string;
  readonly cases: Readonly<Record<string, GoldenCase>>;
}

export const hashOf = (lines: readonly LinkLine[]): string => createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 12);

export const compactLine = (key: string, lines: readonly LinkLine[]): string => `${key} | ${lines.length} | ${hashOf(lines)}`;

export const toCompact = (links: ReadonlyMap<string, readonly LinkLine[]>): string[] => [...links].map(([key, lines]) => compactLine(key, lines));

export const toFull = (links: ReadonlyMap<string, readonly LinkLine[]>): Record<string, LinkLine[]> =>
  Object.fromEntries([...links].map(([key, lines]) => [key, [...lines]]));

const MAX_PAGES_SHOWN = 8;

/**
 * A readable account of how the links differ from the golden, empty when they do not: for each page that differs, its
 * key, the targets that were expected and the targets that were found. Pages that are kept short show the expected
 * count and hash and the links that were found.
 */
export function diffLinks(name: string, golden: FullGolden | CompactGolden, actual: ReadonlyMap<string, readonly LinkLine[]>): string {
  const problems: string[] = [];
  const show = (lines: readonly LinkLine[] | undefined): string => (lines === undefined ? "    (no such page)" : lines.map((l) => `    ${l}`).join("\n") || "    (no links)");

  if (Array.isArray(golden)) {
    const expected = new Map((golden as readonly string[]).map((line) => [line.split(" | ")[0] as string, line]));
    for (const key of new Set([...expected.keys(), ...actual.keys()])) {
      const want = expected.get(key);
      const got = actual.get(key);
      const have = got === undefined ? undefined : compactLine(key, got);
      if (want !== have) problems.push(`  page ${key}\n   expected ${want ?? "(no such page)"}\n   actual   ${have ?? "(no such page)"}\n   links found:\n${show(got)}`);
    }
    // A reordered page list is a change too: the keys must come in the golden's order.
    if (problems.length === 0 && [...actual.keys()].join("\n") !== [...expected.keys()].join("\n")) problems.push("  the pages are the same but in a different order");
  } else {
    const expected = golden as FullGolden;
    for (const key of new Set([...Object.keys(expected), ...actual.keys()])) {
      const want = expected[key];
      const got = actual.get(key);
      if (want === undefined || got === undefined || want.join("\n") !== got.join("\n")) {
        problems.push(`  page ${key}\n   expected links:\n${show(want)}\n   actual links:\n${show(got)}`);
      }
    }
    if (problems.length === 0 && Object.keys(expected).join("\n") !== [...actual.keys()].join("\n")) problems.push("  the pages are the same but in a different order");
  }
  if (problems.length === 0) return "";
  const shown = problems.slice(0, MAX_PAGES_SHOWN).join("\n");
  const more = problems.length > MAX_PAGES_SHOWN ? `\n  ... and ${problems.length - MAX_PAGES_SHOWN} more pages` : "";
  return `${name}: links differ from the golden on ${problems.length} page(s)\n${shown}${more}`;
}

/** The golden file as text: one link or page per line, and short lists of numbers on one line. */
export const formatGolden = (file: GoldenFile): string => JSON.stringify(file, null, 1).replace(/\[\s+(\d+(?:,\s+\d+)*)\s+\]/g, (_all, numbers: string) => `[${numbers.replace(/\s+/g, " ")}]`);
