// The vault reader: what the
// planner shows of the user's notes, for a range of days. Pure: the vault is reached through the narrow `ReaderVault` interface,
// which src/vault/obsidian-reader-vault.ts implements with `app.vault` and `app.metadataCache` and the tests implement with an
// in-memory vault. Nothing here imports Obsidian or a Node module, and nothing here writes: the interface has no way to.
//
// `readVault(vault, range, settings, options)` looks at every Markdown file once, in path order, and returns
//   items            tasks, events and important dates from properties, sorted by date, then time (no time first), then
//                    path, then line, then text, so the order is the same on every run
//   excerpts         the text under the configured heading of each daily note of the range, by date
//   dailyNotesInRange how many daily notes the range has ("Found N daily notes in range")
//   skipped          the notes that could not be read, with the reason; they never stop the run
//   counts           what was read and what was left out, for the result notice
//   cancelled        true when `isCancelled` said so; the rest is what had been read until then (the caller throws it away)
//
// Tasks: the cache lists the list items that are tasks (`listItems` with `task`) and their lines; the line is cut from the note's
// text (`cachedRead`) and read by `parseTaskLine` with the formats of the settings. A task is placed by its scheduled date, then its
// due date, then its start date, and a task with none of them that is in a daily note takes the date of the note. Cancelled
// tasks, tasks with no text and tasks whose day is outside the range are left out (and counted); a task whose line is no longer a
// task (the cache is a little behind the text) too. Open tasks and tasks with another status character ("other": in progress,
// important...) are open items; done tasks are items with `done: true`.
//
// Each item carries two more fields than `PlannerItem`, for the placement rule: `placedBy` (which date placed it) and `timeFrom` (where its
// time was written), so that placement can apply its time rule or another rule. An item is still
// a `PlannerItem`; the reader itself does not drop a time that came from another date than the one that placed the task.
//
// Properties: a frontmatter key whose name is one of `prefill.dateProperties` (blanks around the name and capital letters do
// not matter) gives an item per date in its value, with the note's name as text: kind "event" and a `time` for a date-time
// without a zone, kind "date" otherwise. An unquoted `date: [[2026-12-05]]` is a list holding a list for YAML; one level of nesting
// is opened first. `birthday` and `anniversary` repeat every year of the range from the year written onward; the others only fall on their day.
//
// Failure of one note never stops the run. A note is skipped when the cache has nothing for it, when its text cannot be read or
// when anything unexpected happens while it is read; a note whose frontmatter is not valid YAML is reported, and its tasks and
// excerpt are read all the same (only its properties are lost: the cache has none for it).
//
// Responsiveness: after a slice of work (`sliceFiles` files or `sliceMs` milliseconds, whichever comes first) the
// reader awaits `yieldNow` (a macrotask by default), so that the editor can paint; `isCancelled` is asked before each file and
// `onProgress(done, total)` is called before the first file and after each one.
import { strings } from "../core/i18n";
import { assertISODate, daysInMonth, type DateRange, type ISODate } from "../core/model/dates";
import type { PlannerItem } from "../core/model/types";
import type { PlanToPaperSettings } from "../settings";
import { dailyNoteDate, inRange } from "./daily-notes";
import { excerptOf, type ExcerptHeading } from "./excerpt";
import { parsePropertyDateTimes, parseTaskLine, type PropertyDateTime, type TimeSource } from "./parse";

export { countDailyNotes, dailyNoteDate } from "./daily-notes";
export { EXCERPT_MAX_CHARS } from "./excerpt";

/** A Markdown file of the vault. `path` is the vault path with "/" ("Daily/2026-12-05.md"), `basename` the name without ".md". */
export interface ReaderFile {
  readonly path: string;
  readonly basename: string;
}

/** The part of the metadata cache of a note that the reader uses; Obsidian's `CachedMetadata` has this shape. Lines count from 0. */
export interface ReaderMetadata {
  readonly listItems?: readonly { readonly task?: string; readonly position: { readonly start: { readonly line: number } } }[];
  readonly frontmatter?: Readonly<Record<string, unknown>>;
  readonly headings?: readonly ExcerptHeading[];
  readonly sections?: readonly { readonly type: string; readonly position: { readonly start: { readonly line: number } } }[];
}

/** The vault as narrow as the reader needs it. There is nothing here that writes. */
export interface ReaderVault {
  /** Every Markdown file, in any order. */
  markdownFiles(): readonly ReaderFile[];
  /** What the metadata cache has for the note, or `null` when it has nothing (the note is new and not indexed yet). */
  metadata(file: ReaderFile): ReaderMetadata | null;
  /** The text of the note (it may come from Obsidian's cache of file contents). Rejects when the note cannot be read. */
  read(file: ReaderFile): Promise<string>;
}

/** The settings the reader uses: the same fields as in `PlanToPaperSettings`. */
export type ReaderSettings = Pick<PlanToPaperSettings, "dailyNotes"> & { readonly prefill: Pick<PlanToPaperSettings["prefill"], "taskFormats" | "dateProperties" | "excerptHeading"> };

/** Which date placed a task: "note" is the date of the daily note that holds an undated task. */
export type PlacedBy = "scheduled" | "due" | "start" | "note";

/** A `PlannerItem` and what the placement may need to decide about its time. Only tasks have the two extra fields. */
export interface ReadItem extends PlannerItem {
  readonly placedBy?: PlacedBy;
  /** Where the time of a task was written: the time block, or the date-time field of that date. Present exactly when `time` is, for a task. */
  readonly timeFrom?: TimeSource;
}

export type SkipReason = "no-cache" | "read-failed" | "frontmatter" | "failed";

export interface SkippedNote {
  readonly path: string;
  readonly reason: SkipReason;
  /** The reason in words, from the string table. */
  readonly message: string;
}

export interface ReadCounts {
  /** The Markdown files that were looked at. */
  readonly notes: number;
  /** The items by kind. */
  readonly tasks: number;
  readonly events: number;
  readonly dates: number;
  /** The daily notes of the range that have an excerpt. */
  readonly excerpts: number;
  /** Tasks that were read but not placed, by reason. */
  readonly ignored: {
    readonly cancelled: number;
    readonly empty: number;
    /** No date and not in a daily note. */
    readonly undated: number;
    readonly outOfRange: number;
    /** The cache listed a task at a line that is no longer one. */
    readonly stale: number;
  };
}

export interface ReadResult {
  readonly items: readonly ReadItem[];
  readonly excerpts: ReadonlyMap<ISODate, string>;
  readonly dailyNotesInRange: number;
  readonly skipped: readonly SkippedNote[];
  readonly counts: ReadCounts;
  readonly cancelled: boolean;
}

export interface ReadOptions {
  /** Called with (0, total) first and with (done, total) after each file. */
  readonly onProgress?: (done: number, total: number) => void;
  /** Asked before each file; true stops the run. */
  readonly isCancelled?: () => boolean;
  /** Waits for a macrotask (`setTimeout` of 0 by default). */
  readonly yieldNow?: () => Promise<void>;
  /** The clock, in milliseconds (`performance.now` by default). */
  readonly now?: () => number;
  /** Yield after this many milliseconds of work (default `DEFAULT_SLICE_MS`). */
  readonly sliceMs?: number;
  /** Yield after this many files (default `DEFAULT_SLICE_FILES`). */
  readonly sliceFiles?: number;
}

export const DEFAULT_SLICE_MS = 10;
export const DEFAULT_SLICE_FILES = 100;

/** Property names (lower case) that repeat every year. */
export const YEARLY_PROPERTIES: readonly string[] = ["birthday", "anniversary"];

const pad = (n: number, width: number): string => String(n).padStart(width, "0");
const defaultYield = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 0));
const defaultNow = (): number => performance.now();
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** `month` and `day` of `date` in `year`; a 29 February is the 28th in a year that has no 29th. */
export function inYear(date: ISODate, year: number): ISODate {
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const last = daysInMonth(year, month);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(Math.min(day, last), 2)}`;
}

/** The compared order of items: date, then time (none first), path, line, text. */
export function compareItems(a: ReadItem, b: ReadItem): number {
  return (
    compareText(a.date, b.date) ||
    compareText(a.time ?? "", b.time ?? "") ||
    compareText(a.source.path, b.source.path) ||
    (a.source.line ?? 0) - (b.source.line ?? 0) ||
    compareText(a.text, b.text)
  );
}

/** The values of a property for the date parser: a list that holds lists is opened one level (and an item of an inner list is also tried as a link, for "[[2026-12-05|Sat]]"). */
function propertyValues(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const out: unknown[] = [];
  for (const item of value as unknown[]) {
    if (!Array.isArray(item)) {
      out.push(item);
      continue;
    }
    for (const inner of item as unknown[]) {
      out.push(inner);
      // What YAML makes of an unquoted [[2026-12-05|Sat]] is the text "2026-12-05|Sat" in a list in a list: the link, without its brackets.
      if (typeof inner === "string") out.push(`[[${inner}]]`);
    }
  }
  return out;
}

/** True when the note starts with a block of "---" lines that holds text (so the cache lost it: the YAML is not valid). */
function hasInvalidFrontmatter(lines: readonly string[]): boolean {
  if ((lines[0] ?? "").trim() !== "---") return false;
  for (let i = 1; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (line === "---" || line === "...") return lines.slice(1, i).some((inner) => inner.trim() !== "" && !inner.trim().startsWith("#"));
  }
  return false;
}

interface NoteResult {
  items: ReadItem[];
  excerpt?: { date: ISODate; text: string };
  skipped: SkippedNote[];
  ignored: { cancelled: number; empty: number; undated: number; outOfRange: number; stale: number };
}

const LINE_BREAK = /\r\n|\r|\n/;

/** The items and the excerpt of one note. Throws only for what the caller reports as "failed"; a read error is returned as a skip. */
async function readNote(vault: ReaderVault, file: ReaderFile, range: DateRange, settings: ReaderSettings, wanted: ReadonlySet<string>): Promise<NoteResult> {
  const result: NoteResult = { items: [], skipped: [], ignored: { cancelled: 0, empty: 0, undated: 0, outOfRange: 0, stale: 0 } };
  const text = strings();
  const skip = (reason: SkipReason, message: string): NoteResult => {
    result.items = [];
    delete result.excerpt;
    result.skipped.push({ path: file.path, reason, message });
    return result;
  };

  const meta = vault.metadata(file);
  if (meta === null) return skip("no-cache", text.ui("readerSkipNoCache"));

  const dayOfNote = dailyNoteDate(file.path, settings.dailyNotes);
  const taskEntries = (meta.listItems ?? []).filter((entry) => entry.task !== undefined);
  const excerptHeading = settings.prefill.excerptHeading;
  const wantsExcerpt = excerptHeading !== "" && dayOfNote !== null && inRange(dayOfNote, range) && (meta.headings?.length ?? 0) > 0;
  const firstSection = meta.sections?.[0];
  const suspectFrontmatter = wanted.size > 0 && meta.frontmatter === undefined && firstSection?.type === "yaml" && firstSection.position.start.line === 0;

  let lines: string[] = [];
  if (taskEntries.length > 0 || wantsExcerpt || suspectFrontmatter) {
    let content: string;
    try {
      content = await vault.read(file);
    } catch (error) {
      return skip("read-failed", text.ui("readerSkipReadFailed", { message: errorMessage(error) }));
    }
    lines = content.split(LINE_BREAK);
  }

  // Properties.
  const frontmatter = meta.frontmatter;
  if (wanted.size > 0 && typeof frontmatter === "object" && frontmatter !== null) {
    const seen = new Set<string>();
    for (const key of Object.keys(frontmatter)) {
      const name = key.trim().toLowerCase();
      const value = frontmatter[key];
      // The cache stores where the block is under the key "position".
      if (!wanted.has(name) || (key === "position" && typeof value === "object" && value !== null && !Array.isArray(value))) continue;
      const yearly = YEARLY_PROPERTIES.includes(name);
      for (const entry of parsePropertyDateTimes(propertyValues(value))) {
        for (const date of yearly ? yearsOf(entry, range) : [entry.date]) {
          if (!inRange(date, range)) continue;
          const id = `${date}T${entry.time ?? ""}`;
          if (seen.has(id)) continue;
          seen.add(id);
          result.items.push({
            date,
            kind: entry.time === undefined ? "date" : "event",
            text: file.basename,
            ...(entry.time === undefined ? {} : { time: entry.time }),
            source: { path: file.path },
          });
        }
      }
    }
  } else if (suspectFrontmatter && hasInvalidFrontmatter(lines)) {
    result.skipped.push({ path: file.path, reason: "frontmatter", message: text.ui("readerSkipFrontmatter") });
  }

  // Tasks.
  for (const entry of taskEntries) {
    const lineIndex = entry.position.start.line;
    const parsed = parseTaskLine(lines[lineIndex] ?? "", settings.prefill.taskFormats);
    if (parsed === null) {
      result.ignored.stale++;
      continue;
    }
    if (parsed.status === "cancelled") {
      result.ignored.cancelled++;
      continue;
    }
    if (parsed.text === "") {
      result.ignored.empty++;
      continue;
    }
    // Scheduled, then due, then start; an undated task of a daily note takes the day of the note.
    let date: ISODate | undefined;
    let placedBy: PlacedBy | undefined;
    for (const kind of ["scheduled", "due", "start"] as const) {
      const found = parsed.dates[kind];
      if (found !== undefined) {
        date = found;
        placedBy = kind;
        break;
      }
    }
    if (date === undefined && dayOfNote !== null) {
      date = dayOfNote;
      placedBy = "note";
    }
    if (date === undefined) {
      result.ignored.undated++;
      continue;
    }
    if (!inRange(date, range)) {
      result.ignored.outOfRange++;
      continue;
    }
    result.items.push({
      date,
      kind: "task",
      text: parsed.text,
      ...(parsed.time === undefined ? {} : { time: parsed.time }),
      ...(parsed.end === undefined ? {} : { end: parsed.end }),
      done: parsed.status === "done",
      ...(parsed.priority === undefined ? {} : { priority: parsed.priority }),
      source: { path: file.path, line: lineIndex + 1 },
      ...(placedBy === undefined ? {} : { placedBy }),
      ...(parsed.timeFrom === undefined ? {} : { timeFrom: parsed.timeFrom }),
    });
  }

  // Excerpt.
  if (wantsExcerpt && dayOfNote !== null) {
    const excerpt = excerptOf(lines, meta.headings ?? [], excerptHeading, new Set(taskEntries.map((entry) => entry.position.start.line)));
    if (excerpt !== undefined) result.excerpt = { date: dayOfNote, text: excerpt };
  }
  return result;
}

/** The days of a yearly property in the years of the range from the year that is written onward (the range filters the rest). */
function yearsOf(entry: PropertyDateTime, range: DateRange): ISODate[] {
  const days: ISODate[] = [];
  for (let year = Math.max(Number(range.start.slice(0, 4)), Number(entry.date.slice(0, 4))); year <= Number(range.end.slice(0, 4)); year++) days.push(inYear(entry.date, year));
  return days;
}

/** Reads the vault for the days of `range` (both included). See the header of this file. */
export async function readVault(vault: ReaderVault, range: DateRange, settings: ReaderSettings, options: ReadOptions = {}): Promise<ReadResult> {
  assertISODate(range.start);
  assertISODate(range.end);
  const yieldNow = options.yieldNow ?? defaultYield;
  const now = options.now ?? defaultNow;
  const sliceMs = options.sliceMs ?? DEFAULT_SLICE_MS;
  const sliceFiles = options.sliceFiles ?? DEFAULT_SLICE_FILES;
  const wanted = new Set(settings.prefill.dateProperties.map((name) => name.trim().toLowerCase()).filter((name) => name !== ""));

  const files = [...vault.markdownFiles()].sort((a, b) => compareText(a.path, b.path));
  const total = files.length;
  const items: ReadItem[] = [];
  const excerpts = new Map<ISODate, string>();
  const skipped: SkippedNote[] = [];
  const ignored = { cancelled: 0, empty: 0, undated: 0, outOfRange: 0, stale: 0 };
  let dailyNotesInRange = 0;
  let done = 0;
  let cancelled = false;
  let sliceStart = now();
  let sliceCount = 0;

  options.onProgress?.(0, total);
  for (const file of files) {
    if (options.isCancelled?.() === true) {
      cancelled = true;
      break;
    }
    const day = dailyNoteDate(file.path, settings.dailyNotes);
    if (day !== null && inRange(day, range)) dailyNotesInRange++;

    let note: NoteResult;
    try {
      note = await readNote(vault, file, range, settings, wanted);
    } catch (error) {
      note = { items: [], skipped: [{ path: file.path, reason: "failed", message: strings().ui("readerSkipFailed", { message: errorMessage(error) }) }], ignored: { cancelled: 0, empty: 0, undated: 0, outOfRange: 0, stale: 0 } };
    }
    items.push(...note.items);
    skipped.push(...note.skipped);
    if (note.excerpt !== undefined && !excerpts.has(note.excerpt.date)) excerpts.set(note.excerpt.date, note.excerpt.text);
    for (const key of Object.keys(ignored) as (keyof typeof ignored)[]) ignored[key] += note.ignored[key];

    done++;
    options.onProgress?.(done, total);
    sliceCount++;
    if (sliceCount >= sliceFiles || now() - sliceStart >= sliceMs) {
      await yieldNow();
      sliceStart = now();
      sliceCount = 0;
    }
  }

  items.sort(compareItems);
  return {
    items,
    excerpts,
    dailyNotesInRange,
    skipped,
    counts: {
      notes: done,
      tasks: items.filter((item) => item.kind === "task").length,
      events: items.filter((item) => item.kind === "event").length,
      dates: items.filter((item) => item.kind === "date").length,
      excerpts: excerpts.size,
      ignored,
    },
    cancelled,
  };
}
