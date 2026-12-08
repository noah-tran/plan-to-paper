// Which notes are daily notes, and of which day (the plugin keeps its own folder and date format). Pure: no Obsidian import and no Node API.
//
// A note is the daily note of a day when its vault path is `<folder>/<name>.md`, where `name` is what the date format writes
// for that day (the whole of `dateFormat.parseDate`, so "2026-02-30" is no day). The folder is compared exactly (capital letters
// count, as in the vault's index); an empty folder is the vault root. A format that has "/" in it ("YYYY/MM/YYYY-MM-DD") makes
// the note live in subfolders of the folder, and only there: the core Daily notes plugin does not search subfolders either, so
// "Daily/archive/2026-12-05.md" is not a daily note of the format "YYYY-MM-DD".
import { isValidISODate, type ISODate } from "../core/model/dates";
import { parseDate } from "../dateFormat";

/** The settings that locate the daily notes (`dailyNotes` of the settings). */
export interface DailyNoteSettings {
  readonly folder: string;
  readonly dateFormat: string;
}

/** The day of the note at `path` ("Daily/2026-12-05.md"), or `null` when it is not a daily note of these settings. */
export function dailyNoteDate(path: string, settings: DailyNoteSettings): ISODate | null {
  if (!path.endsWith(".md")) return null;
  const folder = settings.folder;
  let name: string;
  if (folder === "") {
    name = path;
  } else {
    if (!path.startsWith(`${folder}/`)) return null;
    name = path.slice(folder.length + 1);
  }
  return parseDate(settings.dateFormat, name.slice(0, -3));
}

/** True when `date` is between `start` and `end`, both included. ISO dates sort as text. */
export const inRange = (date: ISODate, range: { readonly start: ISODate; readonly end: ISODate }): boolean => date >= range.start && date <= range.end;

/** The number of daily notes of the range among `paths` (a note counts once, whatever else it holds). */
export function countDailyNotes(paths: Iterable<string>, range: { readonly start: ISODate; readonly end: ISODate }, settings: DailyNoteSettings): number {
  if (!isValidISODate(range.start) || !isValidISODate(range.end)) return 0;
  let count = 0;
  for (const path of paths) {
    const date = dailyNoteDate(path, settings);
    if (date !== null && inRange(date, range)) count++;
  }
  return count;
}

/**
 * True when at least one of `paths` is a daily note of these settings, in any range: the question behind the warning of the create
 * dialog. It stops at the first one. A range in the future has no daily notes yet, which is no reason to warn.
 */
export function hasAnyDailyNote(paths: Iterable<string>, settings: DailyNoteSettings): boolean {
  for (const path of paths) if (dailyNoteDate(path, settings) !== null) return true;
  return false;
}
