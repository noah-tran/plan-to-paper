// Helpers for the string-table, fit and extraction tests only (tsconfig.json leaves this file out of the product build).
// The labels that every kind of planner page must show exactly as written, never cut: what the string table gives,
// derived here from the model and the table and not from what the layout drew, so a test can compare the two.
import { tabsFor } from "../layout/blocks/navTabs";
import { linkText } from "../layout/text";
import type { TemplateSet } from "../layout/spec";
import { toPageInput } from "../model/adapter";
import { addDays, daysInMonth, weekNumberOf, weekStartOf } from "../model/dates";
import type { PlannerModel, PlannerPage } from "../model/types";
import { strings } from ".";

/**
 * The strings that the page must draw whole (an ellipsis would mean a label was clipped): the title, the header links,
 * the fixed labels of the page kind, the day and week names it prints and the text of every navigation tab.
 * Item text is the user's and may be cut, so it is not in the list.
 */
export function fixedLabels(model: PlannerModel, page: PlannerPage, set: TemplateSet): string[] {
  const text = strings(model.request.locale);
  const input = toPageInput(model, page);
  const { plan } = input;
  const labels: string[] = [];
  const template = page.kind === "extra" ? set.extra[model.request.extraPages.kind] : set[page.kind];

  // Title (a template's `{title}` or the day template's long date) and the header links.
  if (template.header.title === "{title}") labels.push(input.title);
  for (const name of template.header.crumbs) {
    const link = input.links[name];
    if (link) labels.push(linkText(link));
  }

  switch (page.kind) {
    case "index":
      labels.push(...plan.months.map((month) => month.label), ...plan.weeks.map(linkText));
      break;
    case "month": {
      const first = input.date;
      const lastDay = daysInMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7)));
      labels.push(text.weekColumn());
      for (let c = 0; c < 7; c++) labels.push(text.weekdayShort((plan.weekStart + c) % 7));
      for (let d = 1; d <= lastDay; d++) labels.push(String(d));
      for (let start = weekStartOf(first, plan.weekStart); start <= addDays(first, lastDay - 1); start = addDays(start, 7)) {
        labels.push(String(weekNumberOf(start, plan.weekStart).week));
      }
      break;
    }
    case "week": {
      const rows = template.columns.some((column) => column.blocks.some((block) => block.type === "weekRows" && block.direction === "rows"));
      for (let i = 0; i < 7; i++) {
        const date = addDays(input.date, i);
        labels.push(rows ? text.dayLabel(date) : text.dayShort(date));
      }
      break;
    }
    case "day": {
      const names = text.dateNames(input.date);
      labels.push(`${names.weekdayLong}, ${names.date}`, text.t("priorities"), text.t("tasks"), text.t("notes"));
      const { startHour, endHour } = model.request.schedule;
      for (let hour = startHour; hour < endHour; hour++) labels.push(text.hour(hour));
      if (model.request.dailyNoteLink.enabled) labels.push(text.t("openDailyNote"));
      // The label of the strip at the top of the schedule, when the template has one.
      const strip = template.columns.some((column) => column.blocks.some((block) => block.type === "schedule" && block.allDayRows > 0));
      if (strip) labels.push(text.t("allDay"));
      break;
    }
    case "extra":
      break;
  }

  for (const tab of tabsFor(input, text)) labels.push(...tab.lines);
  return labels;
}
