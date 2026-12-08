// Where a planner is written: the output folder and the file name pattern of the settings, filled with the values of one
// planner (`Planners/planner-2027-01-01_2027-12-31-eink.pdf`). Pure: no Obsidian import and
// no Node API, so it is unit tested and the settings tab can use the same check as the writer.
//
// Tokens of the file name pattern, written in braces:
//   {start}, {end}   first and last day, ISO (2027-01-01)
//   {profile}        the page profile id ("eink-10in-3x4")
//   {orientation}    "portrait" or "landscape"
//   {kind}           "week", "month", "quarter", "year" or "custom", when the request knows it
// A token that the pattern does not know and a brace without a partner are errors that name the token, so that a typo
// never ends up in a file name. A request that does not know its kind drops {kind} (and a separator next to it): the
// result says so, see `buildOutput`.
//
// A path that this module returns is legal on Windows, macOS, Linux and mobile: no character that a file system refuses,
// no "." or ".." part, no hidden part, no part that ends in a dot or a space, no Windows device name, and a length
// that leaves room for a Keep both suffix. Everything else is refused with an `OutputError` whose message is in the
// string table.
import { strings } from "../core/i18n";
import { isValidISODate, type ISODate, type RangeKind } from "../core/model/dates";
import type { Orientation } from "../core/profiles";
import { isIllegalFileNameCharacter } from "../dateFormat";
import type { PlanToPaperSettings } from "../settings";

export const FILE_NAME_TOKENS = ["start", "end", "profile", "orientation", "kind"] as const;
export type FileNameToken = (typeof FILE_NAME_TOKENS)[number];

/** The kinds of range that {kind} writes. A request with two dates the user typed is "custom". */
export type OutputKind = RangeKind | "custom";
const KINDS: readonly string[] = ["week", "month", "quarter", "year", "custom"];
const ORIENTATION_VALUES: readonly string[] = ["portrait", "landscape"];

/** What the tokens stand for, for one planner. */
export interface OutputValues {
  readonly start: ISODate;
  readonly end: ISODate;
  /** A profile id: lower-case letters, digits and hyphens. */
  readonly profile: string;
  readonly orientation: Orientation;
  /** Unknown for a request that only has two dates: {kind} is then dropped. */
  readonly kind?: OutputKind;
}

export type OutputSettings = PlanToPaperSettings["output"];

/**
 * Limits. A path is at most 240 characters (Windows stops at 260, and the vault's own folder comes in front of ours),
 * and a folder or file name at most 255 bytes of UTF-8 (the limit of most file systems). `KEEP_BOTH_RESERVE` is left
 * free on both so that the suffix " (999)" of Keep both always fits.
 */
export const MAX_OUTPUT_PATH_LENGTH = 240;
export const MAX_SEGMENT_BYTES = 255;
export const KEEP_BOTH_RESERVE = 8;
/** Keep both tries " (2)" up to " (999)". */
export const KEEP_BOTH_LIMIT = 999;

export type OutputErrorCode =
  | "path-invalid"
  | "folder-is-file"
  | "path-is-folder"
  | "keep-both-exhausted"
  | "case-mismatch"
  | "stat-failed"
  | "folder-failed"
  | "write-failed";

/** An error of the output path or of the write. `message` is meant for a notice. */
export class OutputError extends Error {
  readonly code: OutputErrorCode;
  /** The error that this one wraps, with the system's own message. */
  readonly cause: unknown;
  /** Folders that were created before the failure (they stay: empty folders do no harm). */
  readonly createdFolders: readonly string[];

  constructor(code: OutputErrorCode, message: string, options: { cause?: unknown; createdFolders?: readonly string[] } = {}) {
    super(message);
    this.name = "OutputError";
    this.code = code;
    this.cause = options.cause;
    this.createdFolders = options.createdFolders ?? [];
  }
}

const ui = (...args: Parameters<ReturnType<typeof strings>["ui"]>): string => strings().ui(...args);
const bytesOf = (text: string): number => new TextEncoder().encode(text).length;
const isSeparator = (char: string | undefined): boolean => char === "-" || char === "_" || char === " ";

/**
 * What Obsidian's `normalizePath` does to a name: a no-break space (U+00A0) or a narrow no-break space (U+202F) becomes a
 * space, and the text is put in Unicode form NFC. `getAbstractFileByPath` looks the raw key up, so a path that is not
 * normalized the same way would miss a file that is there (a folder typed with a combining accent, a pattern with a
 * no-break space) and the dialog would not appear.
 */
export const tidyName = (text: string): string => text.replace(/[\u00A0\u202F]/g, " ").normalize("NFC");

// ---------------------------------------------------------------------------------------------------------------------
// The pattern.

type PatternPart = { readonly kind: "text"; readonly text: string } | { readonly kind: "token"; readonly token: FileNameToken };
type Parsed = { readonly ok: true; readonly parts: readonly PatternPart[] } | { readonly ok: false; readonly message: string };

const isToken = (name: string): name is FileNameToken => (FILE_NAME_TOKENS as readonly string[]).includes(name);
/** The tokens written as the pattern writes them: "{start}, {end}, ...". */
export const tokensText = (): string => FILE_NAME_TOKENS.map((token) => `{${token}}`).join(", ");

function parsePattern(pattern: string): Parsed {
  const parts: PatternPart[] = [];
  let text = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i] as string;
    if (char === "}") return { ok: false, message: ui("fileNameBraces", { char, example: "{start}" }) };
    if (char !== "{") {
      text += char;
      continue;
    }
    const close = pattern.indexOf("}", i + 1);
    const open = pattern.indexOf("{", i + 1);
    if (close < 0 || (open >= 0 && open < close)) return { ok: false, message: ui("fileNameBraces", { char, example: "{start}" }) };
    const name = pattern.slice(i + 1, close);
    if (!isToken(name)) return { ok: false, message: ui("fileNameUnknownToken", { token: `{${name}}`, tokens: tokensText() }) };
    if (text !== "") parts.push({ kind: "text", text });
    text = "";
    parts.push({ kind: "token", token: name });
    i = close;
  }
  if (text !== "") parts.push({ kind: "text", text });
  return { ok: true, parts };
}

/** Whether a pattern's braces are balanced and every token in it is known. The message names the offending token or brace. */
export function checkFileNamePattern(pattern: string): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  const parsed = parsePattern(pattern);
  return parsed.ok ? { ok: true } : parsed;
}

/** Windows device names: a file with one of these as its name (whatever the ending) cannot be made there. */
const RESERVED_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

function checkSegment(segment: string, what: "folder" | "file"): void {
  for (const char of segment) {
    if (isIllegalFileNameCharacter(char)) throw new OutputError("path-invalid", ui(what === "folder" ? "folderBadCharacter" : "fileNameBadCharacter", { char }));
  }
  if (segment === "" || segment.startsWith(".") || segment.endsWith(".") || segment.endsWith(" ")) {
    throw new OutputError("path-invalid", ui(what === "folder" ? "folderBadPart" : "fileNameBadEdge"));
  }
  if (RESERVED_NAME.test((segment.split(".")[0] as string).trimEnd())) throw new OutputError("path-invalid", ui("outputReservedName", { name: segment }));
  if (bytesOf(segment) > MAX_SEGMENT_BYTES - (what === "file" ? KEEP_BOTH_RESERVE : 0)) throw new OutputError("path-invalid", ui("outputPathTooLong"));
}

/** The folder as a vault path: slashes tidied, no "." or ".." part, "" for the vault root. Throws `OutputError` when it is not usable. */
export function normalizeOutputFolder(folder: string): string {
  const parts = tidyName(folder)
    .trim()
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  for (const part of parts) checkSegment(part, "folder");
  return parts.join("/");
}

const assertValues = (values: OutputValues): void => {
  const bad = (token: FileNameToken, value: string): never => {
    throw new OutputError("path-invalid", ui("outputValueUnsafe", { token: `{${token}}`, value: JSON.stringify(value) }));
  };
  if (!isValidISODate(values.start)) bad("start", String(values.start));
  if (!isValidISODate(values.end)) bad("end", String(values.end));
  // Profile ids are written in the code ("a5", "eink-10in-3x4"): this proves it, so no token value needs sanitising.
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(values.profile)) bad("profile", String(values.profile));
  if (!ORIENTATION_VALUES.includes(values.orientation)) bad("orientation", String(values.orientation));
  if (values.kind !== undefined && !KINDS.includes(values.kind)) bad("kind", String(values.kind));
};

/**
 * The file name (without ".pdf") that the pattern gives, and the tokens that were dropped because the request did not
 * know their value. A dropped token takes one separator next to it ("planner-{kind}-{start}" gives "planner-2027-01-01").
 * Throws on a pattern that is not valid.
 */
export function expandFileName(pattern: string, values: OutputValues): { readonly name: string; readonly dropped: readonly FileNameToken[] } {
  const parsed = parsePattern(tidyName(pattern).trim());
  if (!parsed.ok) throw new OutputError("path-invalid", parsed.message);
  assertValues(values);
  const dropped: FileNameToken[] = [];
  let name = "";
  let afterDropped = false;
  for (const part of parsed.parts) {
    if (part.kind === "token") {
      const value = values[part.token];
      if (value === undefined) {
        if (!dropped.includes(part.token)) dropped.push(part.token);
        afterDropped = true;
        continue;
      }
      name += value;
      afterDropped = false;
      continue;
    }
    let text = part.text;
    // Where a token was dropped, the separator before it and the one after it would meet: keep one.
    if (afterDropped && (name === "" || isSeparator(name[name.length - 1]))) text = text.replace(/^[-_ ]+/, "");
    name += text;
    afterDropped = false;
  }
  if (dropped.length > 0) name = name.replace(/[-_ ]+$/, "");
  // ".pdf" is added once, also when the pattern already ends with it.
  name = tidyName(name).replace(/\.pdf$/i, "").replace(/[. ]+$/, "");
  return { name, dropped };
}

/** The vault path and what was left out: `dropped` lists the tokens that the request did not know. */
export interface BuiltOutput {
  readonly path: string;
  readonly dropped: readonly FileNameToken[];
}

/**
 * The vault-relative path of the output: folder, file name and ".pdf", for example "Planners/planner-2027-01-01_2027-12-31-a5.pdf".
 * Throws `OutputError` ("path-invalid") for a folder or a name that cannot be used, a path that is too long, and token values that
 * are not safe in a file name.
 */
export function buildOutput(output: OutputSettings, values: OutputValues): BuiltOutput {
  const folder = normalizeOutputFolder(output.folder);
  const { name, dropped } = expandFileName(output.fileNamePattern, values);
  if (name === "") throw new OutputError("path-invalid", ui("outputNameEmpty"));
  // A "/" in a pattern from a hand-edited data.json would make a folder; the settings tab refuses it, and so do we.
  if (name.includes("/") || name.includes("\\")) throw new OutputError("path-invalid", ui("fileNameSeparator"));
  const file = `${name}.pdf`;
  checkSegment(file, "file");
  const path = folder === "" ? file : `${folder}/${file}`;
  if (path.length > MAX_OUTPUT_PATH_LENGTH - KEEP_BOTH_RESERVE) throw new OutputError("path-invalid", ui("outputPathTooLong"));
  return { path, dropped };
}

export function buildOutputPath(output: OutputSettings, values: OutputValues): string {
  return buildOutput(output, values).path;
}

// ---------------------------------------------------------------------------------------------------------------------
// Keep both.

/** "Planners/a.pdf" and 2 give "Planners/a (2).pdf". */
export function keepBothCandidate(path: string, n: number): string {
  const end = /\.pdf$/i.test(path) ? path.length - 4 : path.length;
  return `${path.slice(0, end)} (${n})${path.slice(end)}`;
}

export function assertCandidateFits(candidate: string): void {
  if (candidate.length > MAX_OUTPUT_PATH_LENGTH) throw new OutputError("path-invalid", ui("outputPathTooLong"));
}

export function keepBothExhausted(path: string): OutputError {
  return new OutputError("keep-both-exhausted", ui("outputKeepBothExhausted", { path, count: KEEP_BOTH_LIMIT }));
}

/**
 * The first free name for a second copy: "a (2).pdf", "a (3).pdf", ... up to " (999)", as `exists` says. Throws an
 * `OutputError` ("keep-both-exhausted") after that. The vault itself is asked through `freeKeepBothPath` in output.ts.
 */
export function keepBothPath(path: string, exists: (candidate: string) => boolean): string {
  for (let n = 2; n <= KEEP_BOTH_LIMIT; n++) {
    const candidate = keepBothCandidate(path, n);
    assertCandidateFits(candidate);
    if (!exists(candidate)) return candidate;
  }
  throw keepBothExhausted(path);
}

/** The folder of a vault path: "Planners/2027" for "Planners/2027/a.pdf", "" for a file in the vault root. */
export function parentFolder(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/** "A/B/C" gives ["A", "A/B", "A/B/C"]; "" gives []. */
export function folderChain(folder: string): string[] {
  const parts = folder === "" ? [] : folder.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}
