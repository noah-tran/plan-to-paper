// What the settings tab shows, as data: its sections, and for each setting its kind, its texts (keys of the string table),
// how to read its value from the settings and how to check and apply a change. Pure (no Obsidian import), so the rules of
// the tab are unit tested; src/ui/settings.ts only draws these fields and passes on what the user does.
//
// `check` never changes the settings it is given: it returns new settings when the input is valid, and the message to show
// when it is not (the stored value then stays as it was).
import { strings, type UiKey } from "../core/i18n";
import type { PlanToPaperSettings } from "../settings";
import {
  checkDateFormat,
  DATE_FORMAT_TOKENS,
  DEFAULT_DATE_FORMAT,
  SAMPLE_DAY,
  validateDateFormat,
  validateFileNamePattern,
  validateFolder,
  validateOutputFolder,
  validateHeading,
  validateOrientation,
  validateProfile,
  validatePropertyNames,
  validateSchedule,
  validateWeekStart,
} from "../settings";
import { ORIENTATIONS, PROFILE_IDS } from "../core/profiles";
import { FILE_NAME_TOKENS } from "../vault/output-path";

export type FieldResult =
  | { readonly ok: true; readonly settings: PlanToPaperSettings }
  | { readonly ok: false; readonly message: string };

export interface FieldBase {
  /** The path of the field in the settings, "output.folder". */
  readonly id: string;
  readonly name: UiKey;
  readonly desc: UiKey;
  /** Values for the placeholders of `desc`. */
  readonly descParams?: Readonly<Record<string, string | number>>;
}

export interface TextField extends FieldBase {
  readonly kind: "text";
  readonly placeholder?: UiKey;
  read(settings: PlanToPaperSettings): string;
  check(settings: PlanToPaperSettings, input: string): FieldResult;
  /** A line shown under the control whatever the input is, for example the live example of the date format. */
  hint?(settings: PlanToPaperSettings, input: string): string;
}

export interface ToggleField extends FieldBase {
  readonly kind: "toggle";
  read(settings: PlanToPaperSettings): boolean;
  check(settings: PlanToPaperSettings, input: boolean): FieldResult;
}

export interface DropdownField extends FieldBase {
  readonly kind: "dropdown";
  /** The choices, each with the string that the control holds and its label. */
  options(): readonly { readonly value: string; readonly label: string }[];
  read(settings: PlanToPaperSettings): string;
  check(settings: PlanToPaperSettings, input: string): FieldResult;
}

export type SettingsField = TextField | ToggleField | DropdownField;

export interface SettingsSection {
  readonly id: string;
  readonly heading: UiKey;
  readonly fields: readonly SettingsField[];
}

type Check<T> = (settings: PlanToPaperSettings, value: T) => FieldResult;
const ok = (settings: PlanToPaperSettings): FieldResult => ({ ok: true, settings });

/** The result of a validator, applied: the new settings, or its message. */
function through<T>(result: { ok: true; value: T } | { ok: false; message: string }, apply: (value: T) => PlanToPaperSettings): FieldResult {
  return result.ok ? ok(apply(result.value)) : { ok: false, message: result.message };
}

const textField = (field: Omit<TextField, "kind">): TextField => ({ kind: "text", ...field });
const toggleField = (field: Omit<ToggleField, "kind" | "check"> & { check: Check<boolean> }): ToggleField => ({ kind: "toggle", ...field });
const dropdownField = (field: Omit<DropdownField, "kind">): DropdownField => ({ kind: "dropdown", ...field });

/** The tokens of the file name pattern (src/vault/output-path.ts), each written out for the description. */
const FILE_NAME_TOKEN_TEXTS = Object.fromEntries(FILE_NAME_TOKENS.map((token) => [token, `{${token}}`]));

const hourOptions = (from: number, to: number): { value: string; label: string }[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ value: String(from + i), label: strings().hour(from + i) }));

/** The live line under the date format: what the sample day is called, in the folder of the settings. */
function dateFormatHint(settings: PlanToPaperSettings, input: string): string {
  const text = strings();
  const date = text.dateNames(SAMPLE_DAY).date;
  const check = checkDateFormat(input.trim(), settings.dailyNotes.folder);
  return check.ok
    ? text.ui("dateFormatExample", { date, path: check.example })
    : text.ui("dateFormatTryInstead", { format: DEFAULT_DATE_FORMAT, date, path: check.example });
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    id: "output",
    heading: "sectionOutput",
    fields: [
      textField({
        id: "output.folder",
        name: "outputFolderName",
        desc: "outputFolderDesc",
        placeholder: "folderPlaceholder",
        read: (s) => s.output.folder,
        check: (s, input) => through(validateOutputFolder(input), (folder) => ({ ...s, output: { ...s.output, folder } })),
      }),
      textField({
        id: "output.fileNamePattern",
        name: "fileNameName",
        desc: "fileNameDesc",
        descParams: FILE_NAME_TOKEN_TEXTS,
        read: (s) => s.output.fileNamePattern,
        check: (s, input) => through(validateFileNamePattern(input), (fileNamePattern) => ({ ...s, output: { ...s.output, fileNamePattern } })),
      }),
    ],
  },
  {
    id: "calendar",
    heading: "sectionCalendar",
    fields: [
      dropdownField({
        id: "calendar.weekStart",
        name: "weekStartName",
        desc: "weekStartDesc",
        options: () => [1, 0].map((day) => ({ value: String(day), label: strings().weekdayName(day, "long") })),
        read: (s) => String(s.calendar.weekStart),
        check: (s, input) => through(validateWeekStart(Number(input)), (weekStart) => ({ ...s, calendar: { ...s.calendar, weekStart } })),
      }),
      toggleField({
        id: "calendar.weekNumbers",
        name: "weekNumbersName",
        desc: "weekNumbersDesc",
        read: (s) => s.calendar.weekNumbers,
        check: (s, weekNumbers) => ok({ ...s, calendar: { ...s.calendar, weekNumbers } }),
      }),
    ],
  },
  {
    id: "dailyNotes",
    heading: "sectionDailyNotes",
    fields: [
      textField({
        id: "dailyNotes.folder",
        name: "dailyFolderName",
        desc: "dailyFolderDesc",
        placeholder: "folderPlaceholder",
        read: (s) => s.dailyNotes.folder,
        check: (s, input) => through(validateFolder(input), (folder) => ({ ...s, dailyNotes: { ...s.dailyNotes, folder } })),
      }),
      textField({
        id: "dailyNotes.dateFormat",
        name: "dateFormatName",
        desc: "dateFormatDesc",
        descParams: { tokens: DATE_FORMAT_TOKENS.join(", ") },
        read: (s) => s.dailyNotes.dateFormat,
        check: (s, input) => through(validateDateFormat(input), (dateFormat) => ({ ...s, dailyNotes: { ...s.dailyNotes, dateFormat } })),
        hint: dateFormatHint,
      }),
    ],
  },
  {
    id: "prefill",
    heading: "sectionPrefill",
    fields: [
      toggleField({
        id: "prefill.taskFormats.tasksEmoji",
        name: "taskEmojiName",
        desc: "taskEmojiDesc",
        read: (s) => s.prefill.taskFormats.tasksEmoji,
        check: (s, tasksEmoji) => ok({ ...s, prefill: { ...s.prefill, taskFormats: { ...s.prefill.taskFormats, tasksEmoji } } }),
      }),
      toggleField({
        id: "prefill.taskFormats.inlineFields",
        name: "taskInlineName",
        desc: "taskInlineDesc",
        read: (s) => s.prefill.taskFormats.inlineFields,
        check: (s, inlineFields) => ok({ ...s, prefill: { ...s.prefill, taskFormats: { ...s.prefill.taskFormats, inlineFields } } }),
      }),
      toggleField({
        id: "prefill.taskFormats.dayPlanner",
        name: "taskTimeBlockName",
        desc: "taskTimeBlockDesc",
        read: (s) => s.prefill.taskFormats.dayPlanner,
        check: (s, dayPlanner) => ok({ ...s, prefill: { ...s.prefill, taskFormats: { ...s.prefill.taskFormats, dayPlanner } } }),
      }),
      textField({
        id: "prefill.dateProperties",
        name: "datePropertiesName",
        desc: "datePropertiesDesc",
        placeholder: "datePropertiesPlaceholder",
        read: (s) => s.prefill.dateProperties.join(", "),
        check: (s, input) => through(validatePropertyNames(input), (dateProperties) => ({ ...s, prefill: { ...s.prefill, dateProperties } })),
      }),
      textField({
        id: "prefill.excerptHeading",
        name: "excerptHeadingName",
        desc: "excerptHeadingDesc",
        read: (s) => s.prefill.excerptHeading,
        check: (s, input) => through(validateHeading(input), (excerptHeading) => ({ ...s, prefill: { ...s.prefill, excerptHeading } })),
      }),
      toggleField({
        id: "prefill.dailyNoteLink",
        name: "dailyNoteLinkName",
        desc: "dailyNoteLinkDesc",
        read: (s) => s.prefill.dailyNoteLink,
        check: (s, dailyNoteLink) => ok({ ...s, prefill: { ...s.prefill, dailyNoteLink } }),
      }),
    ],
  },
  {
    id: "page",
    heading: "sectionPage",
    fields: [
      dropdownField({
        id: "page.profile",
        name: "profileSettingName",
        desc: "profileSettingDesc",
        options: () => PROFILE_IDS.map((id) => ({ value: id, label: strings().profileName(id) })),
        read: (s) => s.page.profile,
        check: (s, input) => through(validateProfile(input), (profile) => ({ ...s, page: { ...s.page, profile } })),
      }),
      dropdownField({
        id: "page.orientation",
        name: "orientationName",
        desc: "orientationDesc",
        options: () => ORIENTATIONS.map((value) => ({ value, label: strings().ui(value === "portrait" ? "orientationPortrait" : "orientationLandscape") })),
        read: (s) => s.page.orientation,
        check: (s, input) => through(validateOrientation(input), (orientation) => ({ ...s, page: { ...s.page, orientation } })),
      }),
      toggleField({
        id: "page.leftHanded",
        name: "leftHandedName",
        desc: "leftHandedDesc",
        read: (s) => s.page.leftHanded,
        check: (s, leftHanded) => ok({ ...s, page: { ...s.page, leftHanded } }),
      }),
      dropdownField({
        id: "page.schedule.startHour",
        name: "startHourName",
        desc: "startHourDesc",
        options: () => hourOptions(0, 23),
        read: (s) => String(s.page.schedule.startHour),
        check: (s, input) =>
          through(validateSchedule(Number(input), s.page.schedule.endHour), (schedule) => ({ ...s, page: { ...s.page, schedule } })),
      }),
      dropdownField({
        id: "page.schedule.endHour",
        name: "endHourName",
        desc: "endHourDesc",
        options: () => hourOptions(1, 24),
        read: (s) => String(s.page.schedule.endHour),
        check: (s, input) =>
          through(validateSchedule(s.page.schedule.startHour, Number(input)), (schedule) => ({ ...s, page: { ...s.page, schedule } })),
      }),
    ],
  },
];

/** The text of a field's name and description, from the string table. */
export function fieldTexts(field: FieldBase): { readonly name: string; readonly desc: string } {
  const text = strings();
  return { name: text.ui(field.name), desc: text.ui(field.desc, field.descParams) };
}

/**
 * The note above the sections when stored values were repaired: the names of the settings that use their defaults, in the
 * order of the tab (not the paths of the code). Only the version number repaired gives the shorter note. `undefined`
 * when nothing was repaired.
 */
export function repairedNoteText(paths: readonly string[]): string | undefined {
  if (paths.length === 0) return undefined;
  const text = strings();
  const names = SETTINGS_SECTIONS.flatMap((section) => section.fields)
    .filter((field) => paths.includes(field.id))
    .map((field) => text.ui(field.name));
  return names.length > 0 ? text.ui("repairedNote", { fields: names.join(", ") }) : text.ui("repairedVersion");
}
