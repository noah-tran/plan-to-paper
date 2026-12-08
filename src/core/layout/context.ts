// What a block needs while a page is drawn: the writer, the page's data and placeholder values.
import type { PdfWriter } from "../../pdf/writer";
import { LABEL_KEYS, strings, type Strings } from "../i18n";
import { TemplateError } from "./errors";
import type { HourParam } from "./reader";
import { fillPlaceholders, type PlaceholderValues } from "./text";
import type { DayPageInput, LayoutSettings, PageInput, PlanView } from "./types";

export interface RenderContext {
  readonly writer: PdfWriter;
  readonly templateId: string;
  readonly settings: LayoutSettings;
  /** The text of the page's language: every label a block draws comes from here, none is written in a block. */
  readonly strings: Strings;
  readonly page: PageInput;
  readonly values: PlaceholderValues;
}

/** A standalone day page (`renderDayPage`) as a page input: it has no plan and no tabs. */
export const dayInputToPage = (day: DayPageInput): PageInput => ({
  key: day.key,
  kind: "day",
  date: day.date,
  title: "",
  items: day.items,
  ...(day.excerpt === undefined ? {} : { excerpt: day.excerpt }),
  links: day.links,
});

export function createContext(
  writer: PdfWriter,
  templateId: string,
  input: PageInput | DayPageInput,
  settings: LayoutSettings,
): RenderContext {
  const page = "kind" in input ? input : dayInputToPage(input);
  const text = strings(settings.locale);
  const names = text.dateNames(page.date);
  const values: Record<string, string | number> = {
    date: names.date,
    weekdayLong: names.weekdayLong,
    title: page.title,
    "settings.startHour": settings.schedule.startHour,
    "settings.endHour": settings.schedule.endHour,
  };
  for (const key of LABEL_KEYS) values[`t.${key}`] = text.t(key);
  return { writer, templateId, settings, strings: text, page, values };
}

/** The plan of the planner, for a block that reads other pages. Throws when the page is drawn alone. */
export function requirePlan(ctx: RenderContext, field: string): PlanView {
  if (ctx.page.plan === undefined) {
    throw new TemplateError(ctx.templateId, field, `needs the whole planner, but page "${ctx.page.key}" was drawn without it`);
  }
  return ctx.page.plan;
}

/** Text with its placeholders filled. `field` is the field path for the error message. */
export function resolveText(ctx: RenderContext, text: string, field: string): string {
  return fillPlaceholders(text, ctx.values, (name) => {
    throw new TemplateError(ctx.templateId, field, `uses the unknown placeholder {${name}}`);
  });
}

/** An hour parameter as a number: either the literal or the value of its placeholder. Checked to be 0 to 24. */
export function resolveHour(ctx: RenderContext, param: HourParam, field: string): number {
  const value = typeof param === "number" ? param : Number(resolveText(ctx, param, field));
  if (!Number.isInteger(value) || value < 0 || value > 24) {
    throw new TemplateError(ctx.templateId, field, `must be an integer from 0 to 24 (got ${String(value)})`);
  }
  return value;
}
