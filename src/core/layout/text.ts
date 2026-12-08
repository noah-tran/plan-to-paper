// Text that templates can use: placeholder names, checking and substitution. The words themselves come from the string
// table (src/core/i18n), through `{t.<key>}` placeholders.
import { LABEL_KEYS } from "../i18n/table";
import type { PageLink } from "./types";

/** The text of a link as it is drawn on the page: its short text when it has one, otherwise its label. */
export const linkText = (link: PageLink): string => link.short ?? link.label;

// Placeholders look like {name}. These are the names a template may use.
const NUMERIC_NAMES = ["settings.startHour", "settings.endHour"] as const;
const KNOWN_NAMES: ReadonlySet<string> = new Set([
  "date",
  "weekdayLong",
  "title",
  ...NUMERIC_NAMES,
  ...LABEL_KEYS.map((key) => `t.${key}`),
]);

const PLACEHOLDER = /\{([^{}]*)\}/g;

/** Names of the placeholders in `text` that no template may use. */
export const unknownPlaceholders = (text: string): string[] =>
  [...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? "").filter((name) => !KNOWN_NAMES.has(name));

/** The name when the whole string is one numeric placeholder such as "{settings.startHour}", otherwise undefined. */
export function numericPlaceholder(text: string): string | undefined {
  const name = /^\{([^{}]*)\}$/.exec(text)?.[1];
  return name !== undefined && (NUMERIC_NAMES as readonly string[]).includes(name) ? name : undefined;
}

export type PlaceholderValues = Readonly<Record<string, string | number>>;

/** Replaces every placeholder. `onUnknown` must throw: it reports a name with no value. */
export const fillPlaceholders = (text: string, values: PlaceholderValues, onUnknown: (name: string) => never): string =>
  text.replace(PLACEHOLDER, (_all, name: string) => {
    const value = values[name];
    return value === undefined ? onUnknown(name) : String(value);
  });
