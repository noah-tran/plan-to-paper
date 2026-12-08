// The navigation tabs: small links in a strip on the page edge. The engine draws them on every planner page, in
// the strip that the profile reserves for them (`navigationBox`), never in the content box. They are scoped: a tab for the contents page, one for each month, one for the current week and one for each of its days.
// A page therefore has at most 1 + 12 + 1 + 7 = 21 tabs, however long the planner is. Tabs for every page would grow
// with the square of the page count and ran out of memory for a year in an early prototype.
//
// Slots are fixed so that a tab stays where the hand expects it: the contents tab and the months start at the top of
// the strip, the week tab and its days end at the bottom, with a gap between them when the planner has fewer than 12
// months.
import type { RenderContext } from "../context";
import { TemplateError } from "../errors";
import type { Strings } from "../../i18n";
import { weekdayOf } from "../../model/dates";
import { CAP_HEIGHT_EM, centredY, DESCENT_EM, INK, RULE, TAB_TEXT, TAB_TEXT_ACTIVE } from "../theme";
import type { Box, PlannedPageInput } from "../types";

export const MAX_MONTH_TABS = 12;
export const MAX_DAY_TABS = 7;
/** The most tabs on a page: contents, months, the current week, its days. */
export const MAX_TABS = 1 + MAX_MONTH_TABS + 1 + MAX_DAY_TABS;

/** Blank space between the tabs and the content, on the content side of the strip. */
const TAB_GAP = 3;
/** Distance between the baselines of the two lines of a tab, as a multiple of the font size. */
const LINE_PITCH = 1.3;

const MONTH_SLOT = 1;
const WEEK_SLOT = MONTH_SLOT + MAX_MONTH_TABS;
const DAY_SLOT = WEEK_SLOT + 1;

export interface Tab {
  /** 0 to 20, from the top of the strip. */
  readonly slot: number;
  /** The page key the tab links to. */
  readonly to: string;
  /** The link's alternative text. */
  readonly label: string;
  /** One or two short lines of text. */
  readonly lines: readonly string[];
  readonly active: boolean;
}

/** At most `MAX_MONTH_TABS` months: all of them, or the ones nearest to the month at index `current` (the first ones without it). */
export function monthWindow<T>(months: readonly T[], current: number | undefined): readonly T[] {
  if (months.length <= MAX_MONTH_TABS) return months;
  const wanted = current === undefined || current < 0 ? 0 : current - Math.floor(MAX_MONTH_TABS / 2);
  const start = Math.min(Math.max(0, wanted), months.length - MAX_MONTH_TABS);
  return months.slice(start, start + MAX_MONTH_TABS);
}

/** The tabs of a page, in slot order. Every tab links to a page of the planner. */
export function tabsFor(page: PlannedPageInput, text: Strings): Tab[] {
  const { plan, nav } = page;
  const tabs: Tab[] = [
    { slot: 0, to: plan.index.to, label: plan.index.label, lines: [text.indexTab()], active: nav.highlight === plan.index.to },
  ];

  const current = nav.month === undefined ? undefined : plan.months.findIndex((month) => month.to === nav.month);
  monthWindow(plan.months, current).forEach((month, i) => {
    tabs.push({ slot: MONTH_SLOT + i, to: month.to, label: month.label, lines: [text.monthShort(month.date)], active: nav.highlight === month.to });
  });

  const week = nav.week;
  if (week) {
    tabs.push({
      slot: WEEK_SLOT,
      to: week.to,
      label: week.label,
      lines: [text.weekTab(week.date, plan.weekStart)],
      active: nav.highlight === week.to,
    });
    for (const day of week.days) {
      // The slot is the place of the day in its week, so a week cut off by the range leaves its other slots empty.
      const offset = (weekdayOf(day.date) - plan.weekStart + 7) % 7;
      tabs.push({
        slot: DAY_SLOT + offset,
        to: day.to,
        label: day.label,
        lines: [text.weekdayShort(weekdayOf(day.date)), String(Number(day.date.slice(8, 10)))],
        active: nav.highlight === day.to,
      });
    }
  }
  return tabs;
}

/** Draws the tabs of a page into the navigation strip `box`, which is on `side` of the content. */
export function drawNavTabs(ctx: RenderContext, box: Box, side: "left" | "right"): void {
  const { writer, page } = ctx;
  if (page.plan === undefined || page.nav === undefined) {
    throw new TemplateError(ctx.templateId, "navTabs", `needs the whole planner, but page "${page.key}" was drawn without it`);
  }
  const slotHeight = box.height / MAX_TABS;
  // The tabs keep a gap to the content, so that text at the edge of the content does not touch them.
  const x = side === "right" ? box.x + TAB_GAP : box.x;
  const width = box.width - TAB_GAP;
  for (const tab of tabsFor({ ...page, plan: page.plan, nav: page.nav }, ctx.strings)) {
    const top = box.y + tab.slot * slotHeight;
    const height = slotHeight - 1;
    const style = tab.active ? TAB_TEXT_ACTIVE : TAB_TEXT;
    writer.rect(x, top, width, height, tab.active ? { fill: INK, stroke: INK } : { stroke: RULE });
    // The lines are centred as a group. On a short strip (landscape A5: 21 slots in 375 pt) the lines move closer
    // together, so that even the deepest descender of the last line stays inside the tab: the group's ink runs from
    // the top of the first capitals to the baseline of the last line plus the descent.
    const inkBelowBaseline = (CAP_HEIGHT_EM + DESCENT_EM) * style.size;
    const roomForPitch = (height - 2 * inkBelowBaseline + CAP_HEIGHT_EM * style.size) / Math.max(1, tab.lines.length - 1);
    const pitch = Math.min(style.size * LINE_PITCH, roomForPitch);
    const first = centredY(top, height - (tab.lines.length - 1) * pitch, style.size);
    tab.lines.forEach((line, i) => {
      const text = writer.fit(line, width - 2, style);
      if (text !== "") writer.text(text, x + (width - writer.width(text, style)) / 2, first + i * pitch, style);
    });
    writer.linkToPage(x, top, width, height, tab.to, tab.label);
  }
}
