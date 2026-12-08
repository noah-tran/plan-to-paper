// Adapters from the planner model to the inputs of the layout engine.
import type {
  DayPageInput,
  LayoutSettings,
  NavPosition,
  PageLink,
  PageLinks,
  PlanMonth,
  PlannedPageInput,
  PlanView,
  PlanWeek,
} from "../layout/types";
import { strings } from "../i18n";
import { dayKey, INDEX_KEY, weekKey } from "./builder";
import { PlannerError } from "./errors";
import type { PlannerLink, PlannerModel, PlannerPage, PlannerRequest } from "./types";

/** The input of `renderDayPage` for a day page of the model. */
export function toDayPageInput(model: Pick<PlannerModel, "byKey">, page: PlannerPage): DayPageInput {
  if (page.kind !== "day" || page.date === undefined) {
    throw new PlannerError(`Page "${page.key}" is a ${page.kind} page, not a day page`);
  }
  const find = (prefix: "week:" | "month:"): PageLink => {
    const link = page.links.find((l) => l.to.startsWith(prefix));
    if (!link) throw new PlannerError(`Day page "${page.key}" has no link to a ${prefix.slice(0, -1)} page`);
    if (!model.byKey.has(link.to)) {
      throw new PlannerError(`Page "${page.key}" links to "${link.to}", which is not a page of the planner`);
    }
    return linkOf(link);
  };
  return {
    key: page.key,
    date: page.date,
    items: page.items ?? [],
    ...(page.excerpt === undefined ? {} : { excerpt: page.excerpt }),
    links: { week: find("week:"), month: find("month:") },
  };
}

/** The part of the request that the layout engine reads. */
export function toLayoutSettings(request: PlannerRequest): LayoutSettings {
  return { locale: request.locale, schedule: request.schedule, dailyNoteLink: request.dailyNoteLink };
}

/** A page link of the layout: the model's link, with its short text when it has one. */
const linkOf = (link: PlannerLink): PageLink => ({ to: link.to, label: link.label, ...(link.short === undefined ? {} : { short: link.short }) });

const firstLink = (page: PlannerPage, prefix: string): PageLink | undefined => {
  const link = page.links.find((l) => l.to.startsWith(prefix));
  return link && linkOf(link);
};

const plans = new WeakMap<PlannerModel, PlanView>();

/**
 * What the blocks that span pages read: the months and weeks of the planner (from the links of its contents page), the
 * pages that exist, and the items of each day. Built once per model.
 */
export function planViewOf(model: PlannerModel): PlanView {
  const cached = plans.get(model);
  if (cached) return cached;
  const { request, byKey } = model;
  const indexPage = byKey.get(INDEX_KEY);
  if (!indexPage) throw new PlannerError(`The planner has no "${INDEX_KEY}" page`);

  const text = strings(request.locale);
  const months: PlanMonth[] = indexPage.links
    .filter((link) => link.to.startsWith("month:"))
    .map((link) => ({ ...linkOf(link), date: `${link.to.slice("month:".length)}-01` }));
  const weekLinks = new Map(indexPage.links.filter((link) => link.to.startsWith("week:")).map((link) => [link.to, linkOf(link)]));

  const weeks: PlanWeek[] = indexPage.links
    .filter((link) => link.to.startsWith("week:"))
    .map((link) => {
      const page = byKey.get(link.to);
      if (!page) throw new PlannerError(`Page "${INDEX_KEY}" links to "${link.to}", which is not a page of the planner`);
      const monthTo = firstLink(page, "month:")?.to;
      if (monthTo === undefined) throw new PlannerError(`Week page "${page.key}" has no link to a month page`);
      const days = page.links
        .filter((l) => l.to.startsWith("day:"))
        .map((l) => ({ to: l.to, label: l.label, date: l.to.slice("day:".length) }));
      return { ...linkOf(link), date: link.to.slice("week:".length), monthTo, days };
    });

  const view: PlanView = {
    weekStart: request.weekStart,
    range: request.range,
    index: { to: INDEX_KEY, label: text.contents() },
    months,
    weeks,
    dayLink: (date) => (byKey.has(dayKey(date)) ? { to: dayKey(date), label: text.dayLabel(date) } : undefined),
    weekLink: (first) => weekLinks.get(weekKey(first)),
    itemsOn: (date) => byKey.get(dayKey(date))?.items ?? [],
  };
  plans.set(model, view);
  return view;
}

/** The input of `renderPage` for any page of the model: its links, the title and the navigation position. */
export function toPageInput(model: PlannerModel, page: PlannerPage): PlannedPageInput {
  const plan = planViewOf(model);
  const text = strings(model.request.locale);
  const weekByKey = (key: string): PlanWeek | undefined => plan.weeks.find((week) => week.to === key);
  const base = { key: page.key, kind: page.kind, items: page.items ?? [], ...(page.excerpt === undefined ? {} : { excerpt: page.excerpt }), plan };
  const index = plan.index;

  switch (page.kind) {
    case "index":
      return { ...base, date: model.request.range.start, title: text.contents(), links: {}, nav: { highlight: page.key } };
    case "month": {
      const date = needDate(page);
      return { ...base, date, title: text.monthLabel(date), links: { index }, nav: { month: page.key, highlight: page.key } };
    }
    case "week": {
      const date = needDate(page);
      const month = needLink(page, "month:");
      return {
        ...base,
        date,
        title: text.weekLabel(date, model.request.weekStart),
        links: { month, index },
        nav: navOf(weekByKey(page.key), month.to, page.key),
      };
    }
    case "day": {
      const date = needDate(page);
      const week = needLink(page, "week:");
      const month = needLink(page, "month:");
      return { ...base, date, title: text.dayLabel(date), links: { week, month, index }, nav: navOf(weekByKey(week.to), month.to, page.key) };
    }
    case "extra": {
      const date = needDate(page);
      const parent = page.parent === undefined ? undefined : byKeyOrThrow(model, page.parent, page.key);
      const parentModelLink = parent && page.links.find((link) => link.to === parent.key);
      const parentLink = parentModelLink && linkOf(parentModelLink);
      if (parent === undefined || parentLink === undefined) throw new PlannerError(`Extra page "${page.key}" has no link to its parent`);
      // An extra page belongs to the week and month of its parent.
      const week = parent.kind === "week" ? parent.key : needLink(parent, "week:").to;
      const month = needLink(parent, "month:").to;
      const links: PageLinks = { parent: parentLink, index };
      return { ...base, date, title: text.extraTitle(), links, nav: navOf(weekByKey(week), month, parent.key) };
    }
  }
}

const needDate = (page: PlannerPage): string => {
  if (page.date === undefined) throw new PlannerError(`Page "${page.key}" has no date`);
  return page.date;
};

const needLink = (page: PlannerPage, prefix: string): PageLink => {
  const link = firstLink(page, prefix);
  if (!link) throw new PlannerError(`Page "${page.key}" has no link to a ${prefix.slice(0, -1)} page`);
  return link;
};

const byKeyOrThrow = (model: PlannerModel, key: string, from: string): PlannerPage => {
  const found = model.byKey.get(key);
  if (!found) throw new PlannerError(`Page "${from}" has the parent "${key}", which is not a page of the planner`);
  return found;
};

const navOf = (week: PlanWeek | undefined, month: string, highlight: string): NavPosition =>
  week === undefined ? { month, highlight } : { month, week, highlight };
