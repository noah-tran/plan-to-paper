// Text for the planner pages. Blocks, the model and the templates never hold English text: they ask a `Strings`
// object, which formats names, dates and labels from the string table of a locale. A new language is a new table
// (see table.ts) listed in TABLES below; no block changes.
import { isValidISODate, monthOf, weekdayOf, weekNumberOf, yearOf, type ISODate, type WeekStart } from "../model/dates";
import { en } from "./en";
import { DEFAULT_LOCALE, LABEL_KEYS, LOCALES, type LabelKey, type Locale, type PatternKey, type StringTable, type UiKey } from "./table";

export { DEFAULT_LOCALE, LABEL_KEYS, LOCALES, PATTERN_KEYS, PATTERN_PARAMS, UI_KEYS, UI_PARAMS } from "./table";
export type { LabelKey, Locale, PatternKey, StringTable, UiKey } from "./table";

const TABLES: Readonly<Record<Locale, StringTable>> = { en };

export type PatternParams = Readonly<Record<string, string | number>>;

/** Names for an ISO date. */
export interface DateNames {
  /** "Friday". */
  readonly weekdayLong: string;
  /** "4 December 2026". */
  readonly date: string;
}

/** The part of a page item that the text helpers read. */
interface ItemText {
  readonly text: string;
  readonly time?: string;
  readonly end?: string;
}

export interface Strings {
  readonly locale: Locale;

  /** The display name of a page profile by id, "A4 (print)" for "a4". Throws on an id that has no name. */
  profileName(id: string): string;

  /** A fixed label by key: the value behind `{t.<key>}` in a template. Throws on a key that is not in the table. */
  t(key: string): string;
  /** A pattern filled with its parameters. Throws when a parameter the pattern uses is missing. */
  format(key: PatternKey, params: PatternParams): string;
  /** A text of the plugin's own screens (settings tab, create dialog, commands, notices), filled with its parameters, if it has any. */
  ui(key: UiKey, params?: PatternParams): string;

  /**
   * A number with its digits in groups of three, "1,204" (the separator is the table's), for a counter that a person reads. Written
   * out here, not with `Intl`, so it does not depend on the runtime's locale. A fraction keeps its digits; a number that is not
   * finite is written as `String` writes it.
   */
  number(value: number): string;
  /** "Contents": title, link and outline entry of the contents page. */
  contents(): string;
  /** "Index": the tab of the contents page. */
  indexTab(): string;
  /** "Notes": the title of an extra page. */
  extraTitle(): string;
  /** "Wk": the header above the week numbers of a month grid. */
  weekColumn(): string;
  /** "+3 more". */
  moreItems(count: number): string;
  /** "07:00". */
  hour(hour: number): string;

  /** "January" or "Jan" for 1 to 12. */
  monthName(month: number, style: "long" | "short"): string;
  /** "Sunday" or "Sun" for 0 (Sunday) to 6. */
  weekdayName(weekday: number, style: "long" | "short"): string;
  /** "January 2027". */
  monthLabel(date: ISODate): string;
  /** "Jan". */
  monthShort(date: ISODate): string;
  /**
   * "Week 53" for the week that starts on `first` (see `weekNumberOf` for Sunday weeks); with `withYear`, "Week 53, 2026":
   * the ISO week-year, which keeps two weeks with the same number apart in a range that spans a year change.
   */
  weekLabel(first: ISODate, weekStart: WeekStart, withYear?: boolean): string;
  /** "W53": the tab of the week that starts on `first`. */
  weekTab(first: ISODate, weekStart: WeekStart): string;
  /** "Mon 4 Jan". */
  dayLabel(date: ISODate): string;
  /** "Mon 4": the title of a narrow day column. */
  dayShort(date: ISODate): string;
  /** "Mon" for weekday 1 (0 is Sunday). */
  weekdayShort(weekday: number): string;
  /** The label of a link to the parent of an extra page; the parent is a day or a week page. */
  parentLabel(kind: "day" | "week", date: ISODate, weekStart: WeekStart, withYear?: boolean): string;
  /** "Friday" and "4 December 2026". Throws on a date that is not a real calendar day. */
  dateNames(date: ISODate): DateNames;

  /** The text of a task or other item: "09:00 Call back" with a time, the plain text without. */
  itemText(item: ItemText): string;
  /** The text of a timed event: "09:00-09:15 Standup", or "15:30 Dentist" without an end. */
  eventText(item: ItemText): string;
}

const PLACEHOLDER = /\{([^{}]*)\}/g;
const has = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

function fill(key: string, pattern: string, params: PatternParams): string {
  return pattern.replace(PLACEHOLDER, (_all, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`String pattern "${key}" needs the parameter {${name}}`);
    return String(value);
  });
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The digits of `value` in groups of three, separated by `group`. A very large or small number (which `String` writes with an exponent) is left as `String` writes it. */
function groupDigits(value: number, group: string): string {
  const text = String(value);
  if (!Number.isFinite(value) || text.includes("e")) return text;
  const [whole = "", fraction] = text.replace("-", "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return `${value < 0 ? "-" : ""}${grouped}${fraction === undefined ? "" : `.${fraction}`}`;
}

const dayOfMonth = (date: ISODate): number => Number(date.slice(8, 10));

function createStrings(table: StringTable): Strings {
  const format = (key: PatternKey, params: PatternParams): string => fill(key, table.patterns[key], params);
  const monthName = (month: number, style: "long" | "short"): string => (style === "long" ? table.months : table.monthsShort)[month - 1] ?? "";
  const weekdayName = (weekday: number, style: "long" | "short"): string =>
    (style === "long" ? table.weekdays : table.weekdaysShort)[weekday] ?? "";
  const weekLabel = (first: ISODate, weekStart: WeekStart, withYear = false): string => {
    const { week, year } = weekNumberOf(first, weekStart);
    return withYear ? format("weekInYear", { week, year }) : format("week", { week });
  };
  const dayLabel = (date: ISODate): string =>
    format("dayLabel", { weekday: weekdayName(weekdayOf(date), "short"), day: dayOfMonth(date), month: monthName(monthOf(date), "short") });
  const withTime = (time: string, item: ItemText): string => format("timedItem", { time, text: item.text });

  return {
    locale: table.locale,
    t(key) {
      if (!has(table.labels, key)) throw new Error(`Unknown string "${key}". Known strings: ${LABEL_KEYS.join(", ")}`);
      return table.labels[key as LabelKey];
    },
    format,
    number: (value) => groupDigits(value, table.numberGroup),
    ui(key, params = {}) {
      if (!has(table.ui, key)) throw new Error(`Unknown UI string "${String(key)}"`);
      return fill(key, table.ui[key], params);
    },
    profileName(id) {
      if (!has(table.profileNames, id)) throw new Error(`No name for the page profile "${id}". Named profiles: ${Object.keys(table.profileNames).join(", ")}`);
      return table.profileNames[id] as string;
    },
    contents: () => table.labels.contents,
    indexTab: () => table.labels.indexTab,
    extraTitle: () => table.labels.extraTitle,
    weekColumn: () => table.labels.weekColumn,
    moreItems: (count) => format("moreItems", { count }),
    hour: (hour) => format("hour", { hour: pad2(hour) }),
    monthName,
    weekdayName,
    monthLabel: (date) => format("monthYear", { month: monthName(monthOf(date), "long"), year: yearOf(date) }),
    monthShort: (date) => monthName(monthOf(date), "short"),
    weekLabel,
    weekTab: (first, weekStart) => format("weekTab", { week: weekNumberOf(first, weekStart).week }),
    dayLabel,
    dayShort: (date) => format("dayShort", { weekday: weekdayName(weekdayOf(date), "short"), day: dayOfMonth(date) }),
    weekdayShort: (weekday) => weekdayName(weekday, "short"),
    parentLabel: (kind, date, weekStart, withYear) => (kind === "day" ? dayLabel(date) : weekLabel(date, weekStart, withYear)),
    dateNames(date) {
      if (!isValidISODate(date)) throw new Error(`"${date}" is not an ISO date (YYYY-MM-DD)`);
      return {
        weekdayLong: weekdayName(weekdayOf(date), "long"),
        date: format("dateLong", { day: dayOfMonth(date), month: monthName(monthOf(date), "long"), year: yearOf(date) }),
      };
    },
    itemText: (item) => (item.time ? withTime(item.time, item) : item.text),
    eventText: (item) => {
      if (!item.time) return item.text;
      return withTime(item.end ? format("timeRange", { start: item.time, end: item.end }) : item.time, item);
    },
  };
}

const cache = new Map<Locale, Strings>();

/** The strings of a locale. Throws on a locale there is no table for. */
export function strings(locale: Locale = DEFAULT_LOCALE): Strings {
  if (!has(TABLES, locale)) throw new Error(`Unknown locale "${String(locale)}". Known locales: ${LOCALES.join(", ")}`);
  let found = cache.get(locale);
  if (found === undefined) {
    found = createStrings(TABLES[locale]);
    cache.set(locale, found);
  }
  return found;
}
