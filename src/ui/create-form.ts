// The rules of the create dialog, as pure functions: the choices it opens with (the last
// used ones), what each range preset means, whether the choices can be generated and the page estimate, and the request
// that a run builds from them, and for a prefilled planner the daily-note folder and date format of the dialog and
// the lines about them. Pure (no Obsidian import), so it is unit tested; src/ui/create-modal.ts only draws the controls and calls
// these, and the quick commands of src/main.ts use the same functions with no dialog.
import { strings, type UiKey } from "../core/i18n";
import {
  addDays,
  diffDays,
  isValidISODate,
  MAX_RANGE_DAYS,
  rangeFor,
  yearOf,
  type DateRange,
  type ISODate,
  type RangeKind,
  type WeekStart,
} from "../core/model/dates";
import { MAX_EXTRA_PAGES } from "../core/model/builder";
import { estimatePages } from "../core/model/estimate";
import { EXTRA_KINDS, TEMPLATE_SET_IDS, type ExtraKind, type PlannerRequest } from "../core/model/types";
import { ORIENTATIONS, PROFILE_IDS, type Orientation } from "../core/profiles";
import {
  DEFAULT_EXTRA_PAGES,
  dailyNotePath,
  RANGE_PRESETS,
  requestDefaults,
  validateDateFormat,
  validateFolder,
  validateMode,
  validateRangePreset,
  type LastUsed,
  type PlanToPaperSettings,
  type RangePreset,
  type Validation,
} from "../settings";
import { countDailyNotes, hasAnyDailyNote, type DailyNoteSettings } from "../vault/daily-notes";
import type { OutputKind } from "../vault/output-path";

/**
 * The choices of the dialog: the same fields as what is stored (`LastUsed`; here the two custom dates are what was typed, valid
 * or not) and the folder and date format of the daily notes, as typed. Those two are not part of the last used choices: they are
 * saved as the settings `dailyNotes` when a prefilled planner is generated, and are used only then.
 */
export type FormState = LastUsed & { readonly dailyNotes: DailyNoteSettings };

/** What the dialog knows about the vault: the vault paths of its Markdown files (listed once, when it opens) and whether the daily-note link is on. */
export interface FormContext {
  readonly paths: readonly string[];
  readonly linkEnabled: boolean;
}

export type QuickWeek = "thisWeek" | "nextWeek";

/**
 * The choices the dialog opens with: the last used ones, or on first use the defaults (range "This week", the standard
 * template set, the page size, orientation and hand of the settings, no extra pages). `usingDefaults` is true on first use
 * (nothing was saved yet), for the note "Using default settings".
 */
export function initialForm(settings: PlanToPaperSettings): { readonly state: FormState; readonly usingDefaults: boolean } {
  const last = settings.lastUsed;
  const dailyNotes = { folder: settings.dailyNotes.folder, dateFormat: settings.dailyNotes.dateFormat };
  if (last !== undefined) return { state: { ...last, extraPages: { ...last.extraPages }, dailyNotes }, usingDefaults: false };
  return {
    usingDefaults: true,
    state: {
      rangePreset: "thisWeek",
      customStart: "",
      customEnd: "",
      templateSet: TEMPLATE_SET_IDS[0],
      profile: settings.page.profile,
      orientation: settings.page.orientation,
      leftHanded: settings.page.leftHanded,
      extraPages: { ...DEFAULT_EXTRA_PAGES },
      mode: "blank",
      dailyNotes,
    },
  };
}

/** The choices of a quick command: the last used ones with the range replaced by this week or next week. Nothing is saved. */
export function quickForm(settings: PlanToPaperSettings, week: QuickWeek): { readonly state: FormState; readonly usingDefaults: boolean } {
  const { state, usingDefaults } = initialForm(settings);
  return { state: { ...state, rangePreset: week }, usingDefaults };
}

/** The range of a preset other than "custom", on `today` (local date), with weeks that start on `weekStart`. */
export function presetRange(preset: Exclude<RangePreset, "custom">, today: ISODate, weekStart: WeekStart): DateRange {
  switch (preset) {
    case "thisWeek":
      return rangeFor("week", today, weekStart);
    case "nextWeek":
      return rangeFor("week", addDays(today, 7), weekStart);
    case "thisMonth":
      return rangeFor("month", today);
    case "nextMonth":
      return rangeFor("month", addDays(rangeFor("month", today).end, 1));
    case "thisQuarter":
      return rangeFor("quarter", today);
    case "nextQuarter":
      return rangeFor("quarter", addDays(rangeFor("quarter", today).end, 1));
    case "thisYear":
      return rangeFor("year", today);
    case "nextYear":
      return rangeFor("year", addDays(rangeFor("year", today).end, 1));
  }
}

/** The name of a preset in the dialog; a year is named by its number ("Year 2027"). */
export function presetLabel(preset: RangePreset, today: ISODate): string {
  const text = strings();
  switch (preset) {
    case "thisWeek":
      return text.ui("rangeThisWeek");
    case "nextWeek":
      return text.ui("rangeNextWeek");
    case "thisMonth":
      return text.ui("rangeThisMonth");
    case "nextMonth":
      return text.ui("rangeNextMonth");
    case "thisQuarter":
      return text.ui("rangeThisQuarter");
    case "nextQuarter":
      return text.ui("rangeNextQuarter");
    case "thisYear":
      return text.ui("rangeThisYear", { year: yearOf(today) });
    case "nextYear":
      return text.ui("rangeNextYear", { year: yearOf(today) + 1 });
    case "custom":
      return text.ui("rangeCustom");
  }
}

/**
 * The choices after the user picked a preset. Choosing "Custom" for the first time starts the two dates at the range that was
 * showing, so that the user edits a range instead of typing two dates from nothing.
 */
export function withPreset(state: FormState, preset: RangePreset, today: ISODate, weekStart: WeekStart): FormState {
  if (preset === "custom" && state.rangePreset !== "custom" && (state.customStart === "" || state.customEnd === "")) {
    const shown = presetRange(state.rangePreset, today, weekStart);
    return { ...state, rangePreset: preset, customStart: shown.start, customEnd: shown.end };
  }
  return { ...state, rangePreset: preset };
}

/** Which field the message of a range that cannot be used belongs to ("range": the two dates together). */
export type RangeField = "start" | "end" | "range";

/** The field that a message of `checkForm` belongs to: one of the range, or of the two rows of a prefilled planner. */
export type FormField = RangeField | "folder" | "dateFormat";

export type FormCheck =
  | { readonly ok: true; readonly range: DateRange; readonly pages: number }
  | { readonly ok: false; readonly field: FormField; readonly message: string };

/** The folder and the date format as typed, each checked with the validator of the settings tab: the value to keep (tidied), or the message. */
export interface DailyNotesCheck {
  readonly folder: Validation<string>;
  readonly dateFormat: Validation<string>;
}

export function checkDailyNotes(daily: DailyNoteSettings): DailyNotesCheck {
  return { folder: validateFolder(daily.folder), dateFormat: validateDateFormat(daily.dateFormat) };
}

/**
 * The folder and date format that a run uses to find the daily notes (the link target, `pathFor`, and what is saved as the settings):
 * for a prefilled planner those of the dialog, tidied as the settings tab tidies them; for a blank one, and for a text that is not
 * valid (`checkForm` refuses it first), those of the settings. A blank planner ignores the two rows, which are hidden.
 */
export function runDailyNotes(state: FormState, settings: PlanToPaperSettings): DailyNoteSettings {
  if (state.mode !== "prefilled") return { folder: settings.dailyNotes.folder, dateFormat: settings.dailyNotes.dateFormat };
  const check = checkDailyNotes(state.dailyNotes);
  return {
    folder: check.folder.ok ? check.folder.value : settings.dailyNotes.folder,
    dateFormat: check.dateFormat.ok ? check.dateFormat.value : settings.dailyNotes.dateFormat,
  };
}

/**
 * Whether the choices can be generated, and then the range and the page count. A custom range is refused with
 * a message for: a start or an end that is not a real date, an end before the start, and a range longer than the planner
 * model allows (`MAX_RANGE_DAYS`, one leap year). A prefilled planner is also refused for a daily-note folder or date format that
 * the settings tab would refuse (the range is checked first, then the folder, then the format).
 */
export function checkForm(state: FormState, today: ISODate, weekStart: WeekStart): FormCheck {
  const text = strings();
  const refuse = (field: FormField, message: string): FormCheck => ({ ok: false, field, message });
  let range: DateRange;
  if (state.rangePreset === "custom") {
    const start = state.customStart.trim();
    const end = state.customEnd.trim();
    if (!isValidISODate(start)) return refuse("start", text.ui("rangeStartInvalid"));
    if (!isValidISODate(end)) return refuse("end", text.ui("rangeEndInvalid"));
    const days = diffDays(start, end) + 1;
    if (days < 1) return refuse("end", text.ui("rangeEndBeforeStart"));
    if (days > MAX_RANGE_DAYS) return refuse("range", text.ui("rangeTooLong", { max: MAX_RANGE_DAYS, days }));
    range = { start, end };
  } else {
    range = presetRange(state.rangePreset, today, weekStart);
  }
  if (state.mode === "prefilled") {
    const daily = checkDailyNotes(state.dailyNotes);
    if (!daily.folder.ok) return refuse("folder", daily.folder.message);
    if (!daily.dateFormat.ok) return refuse("dateFormat", daily.dateFormat.message);
  }
  return { ok: true, range, pages: estimatePages(range, weekStart, state.extraPages) };
}

/** What the dialog shows for the choices: the check, the lines under the range and the page estimate, and which rows are there. */
export interface FormView {
  readonly check: FormCheck;
  /** The two date inputs are shown. */
  readonly showCustom: boolean;
  /** The style and placement of the extra pages are shown (there is at least one extra page). */
  readonly showExtraDetail: boolean;
  /** "Monday, 7 December 2026 to Sunday, 13 December 2026"; empty when the range cannot be used. */
  readonly summary: string;
  /** "~12 pages"; empty when the range cannot be used. */
  readonly estimate: string;
  /** The rows of the daily-note folder and the date format are shown (the mode is Prefilled). */
  readonly showDailyNotes: boolean;
  /** Why the folder cannot be used; empty when it can, and always empty in Blank mode. It is given whatever the range says. */
  readonly folderError: string;
  /** The same for the date format. */
  readonly dateFormatError: string;
  /** "Found 7 daily notes in range."; empty in Blank mode, when the range or a daily-note value cannot be used, and without a `context`. */
  readonly found: string;
  /** The warning that no note of the vault is a daily note of the folder and format; empty unless the mode is Prefilled, both values are valid and no file matches. */
  readonly warning: string;
  /** The privacy statement, in both modes, when the daily-note link is on (and there is a `context`). */
  readonly privacy: string;
}

const longDate = (date: ISODate): string => {
  const names = strings().dateNames(date);
  return `${names.weekdayLong}, ${names.date}`;
};

/**
 * What the dialog shows for the choices. `context` (the paths of the vault's Markdown files and the link setting) adds the lines about
 * the vault: the count of the daily notes in the range, the warning for a vault that has none, and the privacy statement.
 */
export function describeForm(state: FormState, today: ISODate, weekStart: WeekStart, context?: FormContext): FormView {
  const check = checkForm(state, today, weekStart);
  const text = strings();
  const prefilled = state.mode === "prefilled";
  const daily = prefilled ? checkDailyNotes(state.dailyNotes) : undefined;
  const valid = daily?.folder.ok === true && daily.dateFormat.ok ? { folder: daily.folder.value, dateFormat: daily.dateFormat.value } : undefined;
  let found = "";
  let warning = "";
  if (context !== undefined && valid !== undefined) {
    if (check.ok) {
      const count = countDailyNotes(context.paths, check.range, valid);
      found = text.ui(count === 1 ? "dailyNotesFoundOne" : "dailyNotesFoundMany", { count });
    }
    // The whole vault, not the range: a range in the future has no daily notes yet, and that is not a mistake of the settings.
    if (!hasAnyDailyNote(context.paths, valid)) {
      warning =
        valid.folder === ""
          ? text.ui("dailyNotesNoneRoot", { format: valid.dateFormat })
          : text.ui("dailyNotesNone", { folder: valid.folder, format: valid.dateFormat });
    }
  }
  return {
    check,
    showCustom: state.rangePreset === "custom",
    showExtraDetail: state.extraPages.count > 0,
    summary: check.ok ? text.ui("rangeSummary", { start: longDate(check.range.start), end: longDate(check.range.end) }) : "",
    estimate: check.ok ? text.ui("pageEstimate", { count: check.pages }) : "",
    showDailyNotes: prefilled,
    folderError: daily?.folder.ok === false ? daily.folder.message : "",
    dateFormatError: daily?.dateFormat.ok === false ? daily.dateFormat.message : "",
    found,
    warning,
    privacy: context?.linkEnabled === true ? text.ui("linkPrivacyNote", { setting: text.ui("dailyNoteLinkName") }) : "",
  };
}

/** What to save as the last used choices when the user generates: the two custom dates are kept only when they are real dates. The daily-note folder and format are not part of it. */
export function toLastUsed(state: FormState): LastUsed {
  const date = (value: string): string => (isValidISODate(value.trim()) ? value.trim() : "");
  return {
    rangePreset: state.rangePreset,
    customStart: date(state.customStart),
    customEnd: date(state.customEnd),
    templateSet: state.templateSet,
    profile: state.profile,
    orientation: state.orientation,
    leftHanded: state.leftHanded,
    extraPages: { ...state.extraPages },
    mode: state.mode,
  };
}

/**
 * The planner request for the choices and a range that `checkForm` accepted; the mode is the one of the choices. Week start,
 * schedule and locale come from the settings, as does the daily-note link. The link goes to the daily note of the folder and
 * date format that the run uses (`runDailyNotes`): those of the dialog for a prefilled planner, those of the settings otherwise.
 */
export function buildRequest(state: FormState, range: DateRange, settings: PlanToPaperSettings, vaultName: string): PlannerRequest {
  const dailyNotes = runDailyNotes(state, settings);
  return {
    ...requestDefaults(settings),
    range: { start: range.start, end: range.end },
    templateSet: state.templateSet,
    profile: state.profile,
    orientation: state.orientation,
    leftHanded: state.leftHanded,
    mode: state.mode,
    extraPages: { ...state.extraPages },
    dailyNoteLink: { enabled: settings.prefill.dailyNoteLink, vault: vaultName, pathFor: (date) => dailyNotePath({ ...settings, dailyNotes }, date) },
  };
}

const KINDS: readonly RangeKind[] = ["week", "month", "quarter", "year"];

/** What the range is for the `{kind}` of the file name: a whole week, month, quarter or year, and "custom" for any other range. */
export function rangeKindOf(range: DateRange, weekStart: WeekStart): OutputKind {
  for (const kind of KINDS) {
    const whole = rangeFor(kind, range.start, weekStart);
    if (whole.start === range.start && whole.end === range.end) return kind;
  }
  return "custom";
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The date on the clock of the user's computer, "2026-12-07": a planner for "this week" starts from the day the user sees. */
export function localDate(now: Date): ISODate {
  return `${String(now.getFullYear()).padStart(4, "0")}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The choices of the controls and what a control hands back.

export interface Option {
  /** What the control holds. */
  readonly value: string;
  readonly label: string;
}

const MODES: readonly PlannerRequest["mode"][] = ["blank", "prefilled"];
const TEMPLATE_SET_LABELS: Readonly<Record<(typeof TEMPLATE_SET_IDS)[number], UiKey>> = { standard: "templateSetStandard" };

export const presetOptions = (today: ISODate): Option[] => RANGE_PRESETS.map((preset) => ({ value: preset, label: presetLabel(preset, today) }));
export const templateSetOptions = (): Option[] => TEMPLATE_SET_IDS.map((id) => ({ value: id, label: strings().ui(TEMPLATE_SET_LABELS[id]) }));
export const profileOptions = (): Option[] => PROFILE_IDS.map((id) => ({ value: id, label: strings().profileName(id) }));
export const orientationOptions = (): Option[] =>
  ORIENTATIONS.map((value) => ({ value, label: strings().ui(value === "portrait" ? "orientationPortrait" : "orientationLandscape") }));
/** 0 (None) up to `MAX_EXTRA_PAGES`. */
export const extraCountOptions = (): Option[] =>
  Array.from({ length: MAX_EXTRA_PAGES + 1 }, (_, count) => ({ value: String(count), label: count === 0 ? strings().ui("extraNone") : String(count) }));
const EXTRA_KIND_LABELS: Readonly<Record<ExtraKind, UiKey>> = { lined: "extraKindLined", dotted: "extraKindDotted", grid: "extraKindGrid" };
export const extraKindOptions = (): Option[] => EXTRA_KINDS.map((kind) => ({ value: kind, label: strings().ui(EXTRA_KIND_LABELS[kind]) }));
const MODE_LABELS: Readonly<Record<PlannerRequest["mode"], UiKey>> = { blank: "modeBlank", prefilled: "modePrefilled" };
export const modeOptions = (): Option[] => MODES.map((mode) => ({ value: mode, label: strings().ui(MODE_LABELS[mode]) }));
export const extraAfterOptions = (): Option[] => [
  { value: "day", label: strings().ui("extraAfterDay") },
  { value: "week", label: strings().ui("extraAfterWeek") },
];

export type ChoiceField =
  | "preset"
  | "start"
  | "end"
  | "templateSet"
  | "profile"
  | "orientation"
  | "mode"
  | "dailyFolder"
  | "dailyFormat"
  | "extraCount"
  | "extraKind"
  | "extraAfter";

/**
 * The choices after the user changed one control. A value that the control could not have offered (a stale value) leaves
 * the choices as they were. The two dates, the folder and the date format are taken as typed: `checkForm` says whether they are usable.
 */
export function applyChoice(state: FormState, field: ChoiceField, value: string, today: ISODate, weekStart: WeekStart): FormState {
  const known = (options: readonly Option[]): boolean => options.some((option) => option.value === value);
  switch (field) {
    case "preset":
      return validateRangePreset(value).ok ? withPreset(state, value as RangePreset, today, weekStart) : state;
    case "start":
      return { ...state, customStart: value };
    case "end":
      return { ...state, customEnd: value };
    case "templateSet":
      return known(templateSetOptions()) ? { ...state, templateSet: value } : state;
    case "profile":
      return known(profileOptions()) ? { ...state, profile: value } : state;
    case "orientation":
      return known(orientationOptions()) ? { ...state, orientation: value as Orientation } : state;
    case "mode":
      return validateMode(value).ok ? { ...state, mode: value as PlannerRequest["mode"] } : state;
    case "dailyFolder":
      return { ...state, dailyNotes: { ...state.dailyNotes, folder: value } };
    case "dailyFormat":
      return { ...state, dailyNotes: { ...state.dailyNotes, dateFormat: value } };
    case "extraCount":
      return known(extraCountOptions()) ? { ...state, extraPages: { ...state.extraPages, count: Number(value) } } : state;
    case "extraKind":
      return known(extraKindOptions()) ? { ...state, extraPages: { ...state.extraPages, kind: value as ExtraKind } } : state;
    case "extraAfter":
      return value === "day" || value === "week" ? { ...state, extraPages: { ...state.extraPages, after: value } } : state;
  }
}
