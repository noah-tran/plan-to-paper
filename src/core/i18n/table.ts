// The shape of a string table: every piece of text that a planner page shows that is not the user's own text.
// A locale is one object of this shape (`en.ts`); adding a language means adding a table and listing it in `index.ts`,
// without touching the blocks, which only ever ask a `Strings` object (index.ts) for text.

/** The locales there are tables for. English only in v1. */
export const LOCALES = ["en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/**
 * Fixed labels, by key. Every one is also available to templates as the placeholder `{t.<key>}`.
 * Add a key here and `StringTable` makes every locale supply it.
 */
export const LABEL_KEYS = [
  /** The title of the contents page, its outline entry and its link. */
  "contents",
  /** The tab of the contents page: short, because the strip is about 25 pt wide. */
  "indexTab",
  "priorities",
  "tasks",
  "notes",
  "schedule",
  /** The label of the strip at the top of the day schedule, in the hour gutter: dates and events with no time. */
  "allDay",
  "openDailyNote",
  /** The header above the week-number column of a month grid. */
  "weekColumn",
  /** The title of an extra writing page. */
  "extraTitle",
] as const;
export type LabelKey = (typeof LABEL_KEYS)[number];

/**
 * Patterns with `{name}` parameters, by key. The parameters of each are listed in `PATTERN_PARAMS`, so that a table
 * that leaves one out or invents one is caught by the tests of the string table.
 */
export const PATTERN_PARAMS = {
  /** "+3 more": the last row of a list that has more entries than rows. */
  moreItems: ["count"],
  /** "Week 50". */
  week: ["week"],
  /** "Week 1, 2028": the label of a week when the range spans several ISO week-years. */
  weekInYear: ["week", "year"],
  /** "W50": the tab of a week. */
  weekTab: ["week"],
  /** "December 2026". */
  monthYear: ["month", "year"],
  /** "7 December 2026". */
  dateLong: ["day", "month", "year"],
  /** "Mon 7 Dec". */
  dayLabel: ["weekday", "day", "month"],
  /** "Mon 7": the title of a narrow day column. */
  dayShort: ["weekday", "day"],
  /** "07:00": the label of an hour of the schedule; `hour` is a number from 0 to 24. */
  hour: ["hour"],
  /** "09:00-09:15". */
  timeRange: ["start", "end"],
  /** "09:00 Standup": an item with a time. */
  timedItem: ["time", "text"],
} as const satisfies Record<string, readonly string[]>;
export type PatternKey = keyof typeof PATTERN_PARAMS;
export const PATTERN_KEYS = Object.keys(PATTERN_PARAMS) as PatternKey[];

/**
 * Text of the plugin's own screens (the settings tab, the create dialog, the commands and their notices), by key, with the parameters
 * each text takes (an empty list for a text without any). A text is a sentence-case label, description or message; its
 * `{name}` placeholders are filled by `strings().ui(key, params)`. The tests check that every key has a value and that
 * the placeholders of each value are exactly its parameters.
 */
export const UI_PARAMS = {
  // Section headings of the settings tab (no heading repeats the plugin name or says "settings").
  sectionOutput: [],
  sectionCalendar: [],
  sectionDailyNotes: [],
  sectionPrefill: [],
  sectionPage: [],
  /** Shown above the sections when stored values were missing or not valid: `fields` is a comma-separated list of setting names. */
  repairedNote: ["fields"],
  /** Shown instead when only the version number of the stored settings was missing or not one that this plugin knows. */
  repairedVersion: [],
  /** A notice: the settings could not be written to data.json; `message` is the system's message. */
  saveFailed: ["message"],
  /** Added after the message of a value that was refused. */
  keptPrevious: [],

  // Output
  outputFolderName: [],
  outputFolderDesc: [],
  folderPlaceholder: [],
  fileNameName: [],
  /** One parameter per token of the pattern (src/vault/output-path.ts), written out ("{start}"). */
  fileNameDesc: ["start", "end", "profile", "orientation", "kind"],
  // Calendar
  weekStartName: [],
  weekStartDesc: [],
  weekNumbersName: [],
  weekNumbersDesc: [],
  // Daily notes
  dailyFolderName: [],
  dailyFolderDesc: [],
  dateFormatName: [],
  /** `tokens` is the list of supported tokens. */
  dateFormatDesc: ["tokens"],
  /** The live line under the date format: `date` is a long date, `path` the note that the format gives it. */
  dateFormatExample: ["date", "path"],
  /** The line that goes with an invalid format: a format that works, and what it gives. */
  dateFormatTryInstead: ["format", "date", "path"],
  // Prefill
  taskEmojiName: [],
  taskEmojiDesc: [],
  taskInlineName: [],
  taskInlineDesc: [],
  taskTimeBlockName: [],
  taskTimeBlockDesc: [],
  datePropertiesName: [],
  datePropertiesDesc: [],
  datePropertiesPlaceholder: [],
  excerptHeadingName: [],
  excerptHeadingDesc: [],
  dailyNoteLinkName: [],
  dailyNoteLinkDesc: [],
  // Page
  profileSettingName: [],
  profileSettingDesc: [],
  orientationName: [],
  orientationDesc: [],
  orientationPortrait: [],
  orientationLandscape: [],
  leftHandedName: [],
  leftHandedDesc: [],
  startHourName: [],
  startHourDesc: [],
  endHourName: [],
  endHourDesc: [],

  // Messages for a value that is not valid
  folderBadCharacter: ["char"],
  folderBadPart: [],
  folderTooLong: ["max"],
  fileNameEmpty: [],
  fileNameBadCharacter: ["char"],
  fileNameSeparator: [],
  fileNameBadEdge: [],
  fileNameTooLong: ["max"],
  /** `token` is the token as typed ("{strat}"), `tokens` the list of the known ones. */
  fileNameUnknownToken: ["token", "tokens"],
  /** `char` is the brace without a partner, `example` a token written out. */
  fileNameBraces: ["char", "example"],
  dateFormatEmpty: [],
  dateFormatTooLong: ["max"],
  dateFormatUnsupported: ["token", "tokens"],
  dateFormatBrackets: [],
  dateFormatNeedsYear: [],
  dateFormatNeedsMonth: [],
  dateFormatNeedsDay: [],
  dateFormatAdjacent: ["first", "second"],
  dateFormatBadCharacter: ["char"],
  dateFormatBadPart: [],
  datePropertyBad: ["name"],
  datePropertyTooLong: ["max"],
  excerptHeadingBad: [],
  excerptHeadingTooLong: ["max"],
  profileUnknown: ["id"],
  hourRange: [],
  hourOrder: [],
  choiceUnknown: [],

  // The output path and the write (src/vault/): messages of an error, for a notice
  outputNameEmpty: [],
  outputReservedName: ["name"],
  outputPathTooLong: [],
  /** `token` is written out ("{profile}"), `value` is the refused value in quotes. */
  outputValueUnsafe: ["token", "value"],
  outputFolderIsFile: ["folder"],
  outputPathIsFolder: ["path"],
  outputKeepBothExhausted: ["path", "count"],
  outputFolderFailed: ["folder", "message"],
  outputWriteFailed: ["path", "message"],
  outputFileGone: ["path"],
  /** Added to a success notice: `folder` is the deepest folder that was created (its parents were created with it). */
  outputFolderCreated: ["folder"],
  /** Added to a failure notice: `folder` is the deepest folder that was created before the failure and was left in place. */
  outputFolderLeft: ["folder"],
  /** Added to a success notice: a Replace found a different file than the user agreed to replace. `path` is that file, `saved` the new name. */
  outputChangedMeanwhile: ["path", "saved"],
  /** The file system already has a file or folder of that name, which the vault index does not list yet. */
  outputPathTaken: ["path"],
  /** The file system has the folder or file, spelled with other capital letters (Windows and macOS ignore case in a path). */
  outputCaseMismatch: ["path"],
  /** The file system could not be asked about a path; "message" is the system's. */
  outputStatFailed: ["path", "message"],

  // The overwrite confirmation
  overwriteTitle: [],
  overwriteBody: ["path"],
  /** `date` is a long date ("4 December 2026") and `time` is "09:05". */
  overwriteModified: ["date", "time"],
  overwriteReplace: [],
  overwriteKeepBoth: [],
  overwriteKeepBothHint: ["path"],
  overwriteCancel: [],

  // The commands, the ribbon icon and the create dialog
  createCommandName: [],
  createThisWeekCommandName: [],
  createNextWeekCommandName: [],
  createTitle: [],
  createRangeName: [],
  /** The range presets. A year is named by its number. */
  rangeThisWeek: [],
  rangeNextWeek: [],
  rangeThisMonth: [],
  rangeNextMonth: [],
  rangeThisQuarter: [],
  rangeNextQuarter: [],
  rangeThisYear: ["year"],
  rangeNextYear: ["year"],
  rangeCustom: [],
  /** The line under the range: `start` and `end` are long dates ("7 December 2026"). */
  rangeSummary: ["start", "end"],
  rangeStartName: [],
  rangeEndName: [],
  rangeStartInvalid: [],
  rangeEndInvalid: [],
  rangeEndBeforeStart: [],
  /** `max` is the longest planner in days, `days` the length of the range that was typed. */
  rangeTooLong: ["max", "days"],
  templateSetName: [],
  templateSetStandard: [],
  extraPagesName: [],
  extraPagesDesc: [],
  extraNone: [],
  extraKindName: [],
  extraKindLined: [],
  extraKindDotted: [],
  extraKindGrid: [],
  extraAfterName: [],
  extraAfterDay: [],
  extraAfterWeek: [],
  /** The mode of the planner: the control, what it does, and its two choices. */
  modeName: [],
  modeDesc: [],
  modeBlank: [],
  modePrefilled: [],
  /** The two rows that a prefilled planner adds: where the daily notes are and how their file names are written. The placeholder of the folder is `folderPlaceholder`. */
  createDailyFolderName: [],
  createDateFormatName: [],
  /** The live count under them; `count` is the number of daily notes of the range. */
  dailyNotesFoundOne: ["count"],
  dailyNotesFoundMany: ["count"],
  /** The warning when no note of the whole vault is a daily note of this folder and format; the second is for the vault root. */
  dailyNotesNone: ["folder", "format"],
  dailyNotesNoneRoot: ["format"],
  /** The links hold the vault name and the note paths. `setting` is the name of the setting that turns the links off. */
  linkPrivacyNote: ["setting"],
  /** The expected number of pages ("~431 pages"). */
  pageEstimate: ["count"],
  /** The preview strip of the create dialog: the switch and what it does, the label of the group, the name of each kind of page (the caption of its thumbnail), and the note that replaces the strip when it cannot be drawn. */
  previewName: [],
  previewDesc: [],
  previewGroupLabel: [],
  previewKindIndex: [],
  previewKindMonth: [],
  previewKindWeek: [],
  previewKindDay: [],
  previewKindExtra: [],
  /** The alternative text of a thumbnail; `kind` is the name of the kind of page. */
  previewAlt: ["kind"],
  previewUnavailable: [],
  /** Shown in the dialog before anything was saved. */
  defaultsNote: [],
  createGenerate: [],
  createCancel: [],

  // The result of a run, as notices
  createdNotice: ["count"],
  createdOpen: [],
  createCancelled: [],
  createFailed: ["message"],
  createTooLarge: [],
  createBusy: [],
  // The progress window of a run. The counters are written with `Strings.number`, so 1204 reads "1,204".
  progressTitle: [],
  /** The stable label of the start of a run: the page profile and the model are being made. */
  progressPreparing: [],
  /** Reading the vault; the singular is for a vault with one note. */
  progressReadingOne: ["done", "total"],
  progressReadingMany: ["done", "total"],
  progressDrawing: ["done", "total"],
  /** Saving the pages one by one. */
  progressSaving: ["done", "total"],
  /** The first stretch of the save (the links are added before the first page is saved): no page counter yet. */
  progressSavingStart: [],
  progressCancel: [],
  /** The Cancel button after it was pressed, until the run has stopped. */
  progressCancelling: [],
  /** Added to the result of a quick command that found no saved choices. */
  quickUsedDefaults: [],
  /** The counts of a prefilled run: `tasks` and `events` are the texts of the four keys that follow ("1 task", "20 tasks"). */
  placedNotice: ["tasks", "events"],
  placedTaskOne: ["count"],
  placedTaskMany: ["count"],
  placedEventOne: ["count"],
  placedEventMany: ["count"],
  /** A prefilled run that found no item and no excerpt. */
  placedNothing: [],
  skippedNotesOne: ["count"],
  skippedNotesMany: ["count"],
  /** Characters that the font has none for and that were drawn as a fallback character; `count` is how many were drawn. */
  fallbackCharactersOne: ["count"],
  fallbackCharactersMany: ["count"],
  /** The Details of the result notice: the button, the title of the window, a line for each skipped note, and the characters that are not in the font. */
  detailsButton: [],
  detailsTitle: [],
  /** `path` is the vault path of the note, `reason` one of the reader's reasons (readerSkip...). */
  detailsSkippedNote: ["path", "reason"],
  /** `list` holds the code points as "U+4E2D, U+1F600", with `detailsListMore` at the end of a long list. */
  detailsMissingCharacters: ["list"],
  detailsListMore: ["list", "count"],
  /** The title of the PDF file: `start` and `end` are ISO dates. */
  pdfTitle: ["start", "end"],

  // Why the vault reader skipped a note (src/vault/reader.ts); the reasons are listed under Details of the result
  readerSkipNoCache: [],
  /** `message` is the system's. */
  readerSkipReadFailed: ["message"],
  readerSkipFrontmatter: [],
  readerSkipFailed: ["message"],
  /** A file that the last listing of the vault did not hold (the note was renamed or deleted while the reader ran). */
  readerNotInVault: ["path"],
} as const satisfies Record<string, readonly string[]>;
export type UiKey = keyof typeof UI_PARAMS;
export const UI_KEYS = Object.keys(UI_PARAMS) as UiKey[];

type Twelve<T> = readonly [T, T, T, T, T, T, T, T, T, T, T, T];
type Seven<T> = readonly [T, T, T, T, T, T, T];

export interface StringTable {
  readonly locale: Locale;
  readonly labels: Readonly<Record<LabelKey, string>>;
  readonly patterns: Readonly<Record<PatternKey, string>>;
  /** The text of the plugin's own screens (see `UI_PARAMS`). */
  readonly ui: Readonly<Record<UiKey, string>>;
  /** The separator between groups of three digits of a number ("," in "1,204"). */
  readonly numberGroup: string;
  /** The display name of each page profile, by profile id ("a4"), for a settings list. */
  readonly profileNames: Readonly<Record<string, string>>;
  /** January first. */
  readonly months: Twelve<string>;
  readonly monthsShort: Twelve<string>;
  /** Sunday first, like `weekdayOf` in model/dates.ts. */
  readonly weekdays: Seven<string>;
  readonly weekdaysShort: Seven<string>;
}
