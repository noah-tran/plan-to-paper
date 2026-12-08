// The text of the overwrite confirmation ("Existing file path and date"), as data. Pure (no Obsidian
// import), so it is unit tested; src/ui/overwrite-modal.ts only draws it.
import { strings } from "../core/i18n";
import type { ISODate } from "../core/model/dates";

/** What the confirmation shows: the file that is in the way, when it was changed, and the name that Keep both would use. */
export interface OverwriteInfo {
  readonly path: string;
  /** Milliseconds since 1970; 0 or less when unknown. */
  readonly mtime: number;
  readonly keepBothPath: string;
}

export interface OverwriteText {
  readonly title: string;
  /** One paragraph each: the path, then (when the date is known) when it was changed, then what Keep both does. */
  readonly lines: readonly string[];
  readonly replace: string;
  readonly keepBoth: string;
  readonly cancel: string;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The local date and time of a modification time, through the string table: "It was last changed on 4 December 2026 at 09:05." Empty when unknown. */
export function modifiedText(mtime: number): string {
  if (!Number.isFinite(mtime) || mtime <= 0) return "";
  const moment = new Date(mtime);
  const iso = `${String(moment.getFullYear()).padStart(4, "0")}-${pad2(moment.getMonth() + 1)}-${pad2(moment.getDate())}` as ISODate;
  const text = strings();
  return text.ui("overwriteModified", { date: text.dateNames(iso).date, time: `${pad2(moment.getHours())}:${pad2(moment.getMinutes())}` });
}

export function overwriteText(info: OverwriteInfo): OverwriteText {
  const text = strings();
  const modified = modifiedText(info.mtime);
  return {
    title: text.ui("overwriteTitle"),
    lines: [text.ui("overwriteBody", { path: info.path }), ...(modified === "" ? [] : [modified]), text.ui("overwriteKeepBothHint", { path: info.keepBothPath })],
    replace: text.ui("overwriteReplace"),
    keepBoth: text.ui("overwriteKeepBoth"),
    cancel: text.ui("overwriteCancel"),
  };
}
