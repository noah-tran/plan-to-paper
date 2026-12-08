// The stored settings of the plugin: their shape, their defaults, the rules that make a value valid
// and the repair of whatever `loadData()` gives back. Pure: no Obsidian import and no Node API, so it is unit tested and
// the settings tab (src/ui/settings.ts) holds no rule of its own; it asks the validators here.
//
// `data.json` is the user's file and can hold anything (an older version, a hand edit, a sync conflict). `normalizeSettings`
// never throws: each field that is missing, of the wrong type or out of range falls back to its default, and the path of
// that field is reported, so that the plugin can say so. Keys that are not settings are dropped.
import { strings } from "./core/i18n";
import { MAX_EXTRA_PAGES } from "./core/model/builder";
import { isValidISODate } from "./core/model/dates";
import { EXTRA_KINDS, TEMPLATE_SET_IDS, type ExtraKind, type PlannerRequest, type WeekStart } from "./core/model/types";
import { ORIENTATIONS, PROFILE_IDS, type Orientation } from "./core/profiles";
import { checkDateFormat, DEFAULT_DATE_FORMAT, formatDate, isIllegalFileNameCharacter, notePathOf } from "./dateFormat";
import type { ISODate } from "./core/model/dates";
import { checkFileNamePattern, normalizeOutputFolder, OutputError, tidyName } from "./vault/output-path";

export { checkDateFormat, DATE_FORMAT_TOKENS, DEFAULT_DATE_FORMAT, formatDate, parseDate, SAMPLE_DAY } from "./dateFormat";
export type { DateFormatCheck } from "./dateFormat";

/** Version of the stored shape. A file with a higher number was written by a newer plugin: its known fields are kept. */
export const SETTINGS_SCHEMA_VERSION = 1;

/** The ranges that the create dialog offers by name. A quarter is a calendar quarter (January to March...); a year is the current or the next calendar year; "custom" uses the two dates. */
export const RANGE_PRESETS = ["thisWeek", "nextWeek", "thisMonth", "nextMonth", "thisQuarter", "nextQuarter", "thisYear", "nextYear", "custom"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export type ExtraPagesChoice = PlannerRequest["extraPages"];

/**
 * What the user chose the last time they pressed Generate in the create dialog: the dialog opens with it, and the
 * quick commands use it with the range replaced. Not a setting of the settings tab. A preset is stored by name, not as dates,
 * so that "This week" is this week again the next time.
 */
export interface LastUsed {
  readonly rangePreset: RangePreset;
  /** The two dates of the custom range, "2027-01-04"; "" when none was chosen. Kept even when another preset is chosen. */
  readonly customStart: string;
  readonly customEnd: string;
  readonly templateSet: string;
  readonly profile: string;
  readonly orientation: Orientation;
  readonly leftHanded: boolean;
  readonly extraPages: ExtraPagesChoice;
  /** "blank" makes a planner with no items; "prefilled" reads the vault first. The quick commands use it too. */
  readonly mode: PlannerRequest["mode"];
}

export interface PlanToPaperSettings {
  readonly schemaVersion: typeof SETTINGS_SCHEMA_VERSION;
  readonly output: {
    /** Vault folder for the PDFs; "" is the vault root. */
    readonly folder: string;
    /** File name without ".pdf", with the tokens of src/vault/output-path.ts ({start}, {end}, {profile}, {orientation}, {kind}). */
    readonly fileNamePattern: string;
  };
  readonly calendar: {
    readonly weekStart: WeekStart;
    readonly weekNumbers: boolean;
  };
  readonly dailyNotes: {
    /** Vault folder of the daily notes; "" is the vault root. */
    readonly folder: string;
    /** Moment-style format of the file name, see src/dateFormat.ts. */
    readonly dateFormat: string;
  };
  readonly prefill: {
    /** The task date formats to read. */
    readonly taskFormats: {
      /** Dates written with an emoji. */
      readonly tasksEmoji: boolean;
      /** `[field:: date]` and `(field:: date)`. */
      readonly inlineFields: boolean;
      /** A time range at the start of a task (`HH:MM - HH:MM`). */
      readonly dayPlanner: boolean;
    };
    /** Frontmatter keys that hold a date. May be empty. */
    readonly dateProperties: readonly string[];
    /** The heading whose text is the excerpt of a daily note; "" turns excerpts off. */
    readonly excerptHeading: string;
    /** A link on each day page that opens the daily note. */
    readonly dailyNoteLink: boolean;
  };
  readonly page: {
    /** A profile id (`PROFILE_IDS`). */
    readonly profile: string;
    readonly orientation: Orientation;
    readonly leftHanded: boolean;
    /** The schedule of a day page: whole hours, `startHour` below `endHour`, both from 0 to 24. */
    readonly schedule: { readonly startHour: number; readonly endHour: number };
  };
  /** Absent until the first Generate in the create dialog (the dialog then says that it uses the default settings). */
  readonly lastUsed?: LastUsed;
  /**
   * The switch of the preview strip in the create dialog, which the dialog itself holds. Absent until the user flips
   * it: the strip is on (`previewEnabled`). Not in `DEFAULT_SETTINGS` and not in the settings tab.
   */
  readonly preview?: { readonly enabled: boolean };
}

/** Whether the create dialog draws the preview strip: on unless the user turned it off (a file written before the switch existed has none). */
export const previewEnabled = (settings: Pick<PlanToPaperSettings, "preview">): boolean => settings.preview?.enabled ?? true;

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** The settings of a new install. Frozen all the way down: copy what you change (the tab and `normalizeSettings` do). */
export const DEFAULT_SETTINGS: PlanToPaperSettings = deepFreeze({
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  output: { folder: "Planners", fileNamePattern: "planner-{start}_{end}-{profile}" },
  calendar: { weekStart: 1, weekNumbers: true },
  dailyNotes: { folder: "", dateFormat: DEFAULT_DATE_FORMAT },
  prefill: {
    taskFormats: { tasksEmoji: true, inlineFields: true, dayPlanner: true },
    // Examples of frontmatter keys that hold a date.
    dateProperties: ["date", "due", "birthday"],
    // No heading is prescribed. The heading is the planner's own "Notes" label (string table), the usual place for a
    // day's free text, so the default follows the language of the planner.
    excerptHeading: strings().t("notes"),
    dailyNoteLink: true,
  },
  page: { profile: "a5", orientation: "portrait", leftHanded: false, schedule: { startHour: 7, endHour: 21 } },
});

/** No extra pages: the choice of a new install, and what a stored value that is not valid falls back to. */
export const DEFAULT_EXTRA_PAGES: ExtraPagesChoice = deepFreeze({ kind: "lined", after: "day", count: 0 });

// ---------------------------------------------------------------------------------------------------------------------
// Validators. Each takes what a control or a stored file gives and returns the value to keep, or the message to show.

export type Validation<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

const valid = <T>(value: T): Validation<T> => ({ ok: true, value });
const invalid = (message: string): Validation<never> => ({ ok: false, message });
const ui = (...args: Parameters<ReturnType<typeof strings>["ui"]>): string => strings().ui(...args);

export const MAX_FOLDER_LENGTH = 200;
export const MAX_FILE_NAME_LENGTH = 120;
export const MAX_PROPERTY_NAME_LENGTH = 64;
export const MAX_HEADING_LENGTH = 100;

const badPart = (part: string): boolean => part === "." || part === ".." || part.startsWith(".") || part.endsWith(".") || part.endsWith(" ");

/**
 * A vault folder (the daily notes folder, and the base of `validateOutputFolder`). Slashes at the ends and doubled slashes
 * are tidied away, a no-break space becomes a space and the text is put in Unicode form NFC, as Obsidian does; "" (the vault
 * root) is valid. No part may be "." or "..", hidden (a leading dot) or end with a dot or a space, and no character may be
 * one that file systems refuse. A folder that the plugin only reads may be named like a Windows device ("Journal/Aux").
 */
export function validateFolder(text: string): Validation<string> {
  const parts = tidyName(text)
    .trim()
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const folder = parts.join("/");
  if (folder.length > MAX_FOLDER_LENGTH) return invalid(ui("folderTooLong", { max: MAX_FOLDER_LENGTH }));
  for (const char of folder) if (isIllegalFileNameCharacter(char)) return invalid(ui("folderBadCharacter", { char }));
  if (parts.some(badPart)) return invalid(ui("folderBadPart"));
  return valid(folder);
}

/**
 * The output folder, where the plugin creates folders and writes: the rules of `validateFolder`, and those of the writer
 * (`normalizeOutputFolder` in src/vault/output-path.ts), so that the tab refuses what the writer would refuse: no part may be
 * a Windows device name ("CON", "NUL", "COM1"...) or be longer than 255 bytes.
 */
export function validateOutputFolder(text: string): Validation<string> {
  const folder = validateFolder(text);
  if (!folder.ok) return folder;
  try {
    return valid(normalizeOutputFolder(folder.value));
  } catch (error) {
    if (error instanceof OutputError) return invalid(error.message);
    throw error;
  }
}

/** The pattern of the output file name: not empty, no folder separator, no character that file names refuse, and only known tokens in balanced braces. */
export function validateFileNamePattern(text: string): Validation<string> {
  const pattern = text.trim();
  if (pattern === "") return invalid(ui("fileNameEmpty"));
  if (pattern.length > MAX_FILE_NAME_LENGTH) return invalid(ui("fileNameTooLong", { max: MAX_FILE_NAME_LENGTH }));
  if (pattern.includes("/") || pattern.includes("\\")) return invalid(ui("fileNameSeparator"));
  for (const char of pattern) if (isIllegalFileNameCharacter(char)) return invalid(ui("fileNameBadCharacter", { char }));
  if (pattern.startsWith(".") || pattern.endsWith(".")) return invalid(ui("fileNameBadEdge"));
  const tokens = checkFileNamePattern(pattern);
  if (!tokens.ok) return invalid(tokens.message);
  return valid(pattern);
}

/** The date format of the daily notes (see `checkDateFormat`, which also gives the example). */
export function validateDateFormat(text: string): Validation<string> {
  const format = text.trim();
  const check = checkDateFormat(format);
  return check.ok ? valid(format) : invalid(check.message);
}

/** One property name: not empty after trimming, one line, no colon (a key and its value are split there). */
export function validatePropertyName(name: unknown): Validation<string> {
  if (typeof name !== "string") return invalid(ui("datePropertyBad", { name: typeof name }));
  const trimmed = name.trim();
  if (trimmed === "" || /[:\r\n]/.test(trimmed)) return invalid(ui("datePropertyBad", { name: `"${trimmed}"` }));
  if (trimmed.length > MAX_PROPERTY_NAME_LENGTH) return invalid(ui("datePropertyTooLong", { max: MAX_PROPERTY_NAME_LENGTH }));
  return valid(trimmed);
}

const unique = <T>(list: readonly T[]): T[] => list.filter((item, index) => list.indexOf(item) === index);

/** Names typed in one box, separated by commas. Blanks between commas are left out and a repeated name counts once. An empty list is valid. */
export function validatePropertyNames(text: string): Validation<string[]> {
  const names: string[] = [];
  for (const piece of text.split(",")) {
    if (piece.trim() === "") continue;
    const result = validatePropertyName(piece);
    if (!result.ok) return result;
    names.push(result.value);
  }
  return valid(unique(names));
}

/** The excerpt heading: one line of text; leading `#` marks are left off ("## Notes" is "Notes"). "" turns excerpts off. */
export function validateHeading(text: string): Validation<string> {
  if (/[\r\n]/.test(text)) return invalid(ui("excerptHeadingBad"));
  const heading = text.trim().replace(/^#+\s*/, "").trim();
  if (heading.length > MAX_HEADING_LENGTH) return invalid(ui("excerptHeadingTooLong", { max: MAX_HEADING_LENGTH }));
  return valid(heading);
}

export function validateProfile(id: unknown): Validation<string> {
  return typeof id === "string" && PROFILE_IDS.includes(id) ? valid(id) : invalid(ui("profileUnknown", { id: typeof id === "string" ? id : typeof id }));
}

export function validateOrientation(value: unknown): Validation<Orientation> {
  return typeof value === "string" && (ORIENTATIONS as readonly string[]).includes(value) ? valid(value as Orientation) : invalid(ui("choiceUnknown"));
}

export function validateWeekStart(value: unknown): Validation<WeekStart> {
  return value === 0 || value === 1 ? valid(value) : invalid(ui("choiceUnknown"));
}

export function validateRangePreset(value: unknown): Validation<RangePreset> {
  return typeof value === "string" && (RANGE_PRESETS as readonly string[]).includes(value) ? valid(value as RangePreset) : invalid(ui("choiceUnknown"));
}

export function validateTemplateSet(value: unknown): Validation<string> {
  return typeof value === "string" && (TEMPLATE_SET_IDS as readonly string[]).includes(value) ? valid(value) : invalid(ui("choiceUnknown"));
}

/** The extra pages: a known kind, "day" or "week", and a whole number of pages from 0 to `MAX_EXTRA_PAGES`. */
export function validateExtraPages(value: unknown): Validation<ExtraPagesChoice> {
  if (!isRecord(value)) return invalid(ui("choiceUnknown"));
  const { kind, after, count } = value;
  if (typeof kind !== "string" || !(EXTRA_KINDS as readonly string[]).includes(kind)) return invalid(ui("choiceUnknown"));
  if (after !== "day" && after !== "week") return invalid(ui("choiceUnknown"));
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > MAX_EXTRA_PAGES) return invalid(ui("choiceUnknown"));
  return valid({ kind: kind as ExtraKind, after, count });
}

/** The mode of a planner: "blank" or "prefilled". */
export function validateMode(value: unknown): Validation<PlannerRequest["mode"]> {
  return value === "blank" || value === "prefilled" ? valid(value) : invalid(ui("choiceUnknown"));
}

/** An hour of the day: a whole number from 0 to 24. */
export function validateHour(value: unknown): Validation<number> {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 24 ? valid(value) : invalid(ui("hourRange"));
}

/** The two hours of the day schedule: each a whole number from 0 to 24, and the start before the end. */
export function validateSchedule(startHour: unknown, endHour: unknown): Validation<{ startHour: number; endHour: number }> {
  const start = validateHour(startHour);
  if (!start.ok) return start;
  const end = validateHour(endHour);
  if (!end.ok) return end;
  return start.value < end.value ? valid({ startHour: start.value, endHour: end.value }) : invalid(ui("hourOrder"));
}

// ---------------------------------------------------------------------------------------------------------------------
// Repair of the stored data.

type Raw = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
/** An own property only: `__proto__`, `constructor` and the like are never read from the file. */
const own = (object: Raw, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
const section = (parent: Raw | undefined, key: string): Raw | undefined => {
  const value = parent !== undefined && own(parent, key) ? parent[key] : undefined;
  return isRecord(value) ? value : undefined;
};

export interface Normalized {
  readonly settings: PlanToPaperSettings;
  /** Paths of the fields that were missing, not valid or out of range ("page.schedule.endHour"), and "schemaVersion" for a file from a newer plugin. */
  readonly repaired: string[];
}

/**
 * The settings from whatever `loadData()` returned: `null` (no file yet) gives the defaults and nothing to report.
 * Anything else is read field by field; each field that is not valid takes its default and is listed in `repaired`.
 * Never throws, never copies a key that is not a setting, and never shares an object with `DEFAULT_SETTINGS`.
 */
export function normalizeSettings(raw: unknown): Normalized {
  try {
    return normalizeUnsafe(raw);
  } catch {
    // Only an exotic value (a getter or a proxy that throws) gets here: treat the file as unreadable, field by field.
    return normalizeUnsafe({});
  }
}

function normalizeUnsafe(raw: unknown): Normalized {
  const repaired: string[] = [];
  const fresh = raw === null || raw === undefined;
  const root: Raw | undefined = isRecord(raw) ? raw : undefined;

  const pick = <T>(parent: Raw | undefined, key: string, path: string, parse: (value: unknown) => Validation<T>, fallback: T): T => {
    if (parent !== undefined && own(parent, key)) {
      const result = parse(parent[key]);
      if (result.ok) return result.value;
    }
    if (!fresh) repaired.push(path);
    return fallback;
  };
  const text = (check: (value: string) => Validation<string>) => (value: unknown): Validation<string> =>
    typeof value === "string" ? check(value) : invalid("");
  const flag = (value: unknown): Validation<boolean> => (typeof value === "boolean" ? valid(value) : invalid(""));
  const defaults = DEFAULT_SETTINGS;

  // A version number above ours: the file is from a newer plugin. Its fields that we know are read as usual.
  const version = root !== undefined && own(root, "schemaVersion") ? root.schemaVersion : undefined;
  if (!fresh && !(typeof version === "number" && Number.isInteger(version) && version >= 1 && version <= SETTINGS_SCHEMA_VERSION)) {
    repaired.push("schemaVersion");
  }

  const output = section(root, "output");
  const calendar = section(root, "calendar");
  const dailyNotes = section(root, "dailyNotes");
  const prefill = section(root, "prefill");
  const formats = section(prefill, "taskFormats");
  const page = section(root, "page");
  const schedule = section(page, "schedule");

  const dateProperties = pick<string[]>(
    prefill,
    "dateProperties",
    "prefill.dateProperties",
    (value) => {
      if (!Array.isArray(value)) return invalid("");
      const names: string[] = [];
      for (const entry of value as unknown[]) {
        const name = validatePropertyName(entry);
        if (!name.ok) return name;
        names.push(name.value);
      }
      return valid(unique(names));
    },
    [...defaults.prefill.dateProperties],
  );

  // The schedule is read as a pair: a start that is not below the end is wrong for both.
  let startHour = pick(schedule, "startHour", "page.schedule.startHour", validateHour, defaults.page.schedule.startHour);
  let endHour = pick(schedule, "endHour", "page.schedule.endHour", validateHour, defaults.page.schedule.endHour);
  if (startHour >= endHour) {
    startHour = defaults.page.schedule.startHour;
    endHour = defaults.page.schedule.endHour;
    for (const path of ["page.schedule.startHour", "page.schedule.endHour"]) if (!fresh && !repaired.includes(path)) repaired.push(path);
  }

  const pageSettings = {
    profile: pick(page, "profile", "page.profile", validateProfile, defaults.page.profile),
    orientation: pick(page, "orientation", "page.orientation", validateOrientation, defaults.page.orientation),
    leftHanded: pick(page, "leftHanded", "page.leftHanded", flag, defaults.page.leftHanded),
    schedule: { startHour, endHour },
  };
  const lastUsed = normalizeLastUsed(root !== undefined && own(root, "lastUsed") ? root.lastUsed : undefined, pageSettings);
  // The preview switch is a remembered choice of the dialog, like `lastUsed`: absent (an older file) or not valid is "on", quietly. It is not
  // a field of the settings tab, so a repair of it could not be named in the note above the tab.
  const previewSection = section(root, "preview");
  const previewSwitch = previewSection !== undefined && own(previewSection, "enabled") ? previewSection.enabled : undefined;

  const settings: PlanToPaperSettings = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    output: {
      folder: pick(output, "folder", "output.folder", text(validateOutputFolder), defaults.output.folder),
      fileNamePattern: pick(output, "fileNamePattern", "output.fileNamePattern", text(validateFileNamePattern), defaults.output.fileNamePattern),
    },
    calendar: {
      weekStart: pick(calendar, "weekStart", "calendar.weekStart", validateWeekStart, defaults.calendar.weekStart),
      weekNumbers: pick(calendar, "weekNumbers", "calendar.weekNumbers", flag, defaults.calendar.weekNumbers),
    },
    dailyNotes: {
      folder: pick(dailyNotes, "folder", "dailyNotes.folder", text(validateFolder), defaults.dailyNotes.folder),
      dateFormat: pick(dailyNotes, "dateFormat", "dailyNotes.dateFormat", text(validateDateFormat), defaults.dailyNotes.dateFormat),
    },
    prefill: {
      taskFormats: {
        tasksEmoji: pick(formats, "tasksEmoji", "prefill.taskFormats.tasksEmoji", flag, defaults.prefill.taskFormats.tasksEmoji),
        inlineFields: pick(formats, "inlineFields", "prefill.taskFormats.inlineFields", flag, defaults.prefill.taskFormats.inlineFields),
        dayPlanner: pick(formats, "dayPlanner", "prefill.taskFormats.dayPlanner", flag, defaults.prefill.taskFormats.dayPlanner),
      },
      dateProperties,
      excerptHeading: pick(prefill, "excerptHeading", "prefill.excerptHeading", text(validateHeading), defaults.prefill.excerptHeading),
      dailyNoteLink: pick(prefill, "dailyNoteLink", "prefill.dailyNoteLink", flag, defaults.prefill.dailyNoteLink),
    },
    page: pageSettings,
    ...(lastUsed === undefined ? {} : { lastUsed }),
    ...(typeof previewSwitch === "boolean" ? { preview: { enabled: previewSwitch } } : {}),
  };
  return { settings, repaired };
}

/**
 * The last used choices of the create dialog, from whatever data.json holds under `lastUsed`. Missing (an older file, or no
 * Generate yet) or not an object gives `undefined`, which is not a repair: there is nothing to report to the user. A field
 * that is not valid takes the value of the settings (`fallback`: page size, orientation, left-handed) or the default of a new
 * install (the mode is "blank", also for a file written before the mode existed), quietly: these are remembered choices, not
 * settings that the user typed, and the dialog shows what they are.
 * A custom range needs both dates; without them the preset is "thisWeek".
 */
export function normalizeLastUsed(raw: unknown, fallback: Pick<PlanToPaperSettings["page"], "profile" | "orientation" | "leftHanded">): LastUsed | undefined {
  if (!isRecord(raw)) return undefined;
  const read = <T>(key: string, parse: (value: unknown) => Validation<T>, otherwise: T): T => {
    const result = own(raw, key) ? parse(raw[key]) : undefined;
    return result?.ok === true ? result.value : otherwise;
  };
  const date = (value: unknown): Validation<string> => (typeof value === "string" && (value === "" || isValidISODate(value)) ? valid(value) : invalid(""));
  const flag = (value: unknown): Validation<boolean> => (typeof value === "boolean" ? valid(value) : invalid(""));
  const customStart = read("customStart", date, "");
  const customEnd = read("customEnd", date, "");
  let rangePreset = read<RangePreset>("rangePreset", validateRangePreset, "thisWeek");
  if (rangePreset === "custom" && (customStart === "" || customEnd === "")) rangePreset = "thisWeek";
  return {
    rangePreset,
    customStart,
    customEnd,
    templateSet: read<string>("templateSet", validateTemplateSet, TEMPLATE_SET_IDS[0]),
    profile: read("profile", validateProfile, fallback.profile),
    orientation: read("orientation", validateOrientation, fallback.orientation),
    leftHanded: read("leftHanded", flag, fallback.leftHanded),
    extraPages: read("extraPages", validateExtraPages, { ...DEFAULT_EXTRA_PAGES }),
    mode: read<PlannerRequest["mode"]>("mode", validateMode, "blank"),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// What other parts of the plugin read from the settings.

/** The fields of a `PlannerRequest` that the settings decide. The rest (range, template set, mode, extra pages and the daily-note link) come from the dialog and the vault. */
export type RequestDefaults = Pick<PlannerRequest, "weekStart" | "profile" | "orientation" | "leftHanded" | "schedule" | "locale">;

export function requestDefaults(settings: PlanToPaperSettings): RequestDefaults {
  // The stored schedule wins over the default of a profile (the e-ink profile starts at 06:00 on its own): the user chose
  // these hours in the settings, and the settings tab has no other place where a profile's schedule shows.
  return {
    weekStart: settings.calendar.weekStart,
    profile: settings.page.profile,
    orientation: settings.page.orientation,
    leftHanded: settings.page.leftHanded,
    schedule: { startHour: settings.page.schedule.startHour, endHour: settings.page.schedule.endHour },
    locale: "en",
  };
}

/** The vault path of the daily note of `date`, from the folder and date format of the settings: "Daily/2026-12-07.md". */
export function dailyNotePath(settings: PlanToPaperSettings, date: ISODate): string {
  return notePathOf(settings.dailyNotes.folder, formatDate(settings.dailyNotes.dateFormat, date));
}
