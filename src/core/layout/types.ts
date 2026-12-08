// Types shared by the layout engine. The planner model does not exist yet, so the engine takes narrow
// inputs shaped so that the planner model's `PlannerPage`, `PlannerItem` and `PlannerRequest` can feed them later.

import type { Locale } from "../i18n/table";

/** "2026-12-07". */
export type ISODate = string;

/** The part of a `PlannerItem` that the layout reads. A full `PlannerItem` is assignable to it. */
export interface LayoutItem {
  readonly kind: "task" | "event" | "date";
  /** Plain text, Markdown stripped. */
  readonly text: string;
  /** "09:00". */
  readonly time?: string;
  /** "10:30". */
  readonly end?: string;
  readonly done?: boolean;
  /** 0 or absent means no priority; 3 is the highest. */
  readonly priority?: 0 | 1 | 2 | 3;
}

/** A link to another page, by the page key the writer resolves when it saves. */
export interface PageLink {
  readonly to: string;
  /** The link's full label, for example "Week 50" or "December 2026": its alternative text and its outline entry. */
  readonly label: string;
  /** The visible text when it is shorter than the label (a week in a range that spans two years: "Week 1" for "Week 1, 2028"). */
  readonly short?: string;
}

/** Everything the engine needs to draw one day page. */
export interface DayPageInput {
  /** The page key the writer uses for links, for example "day:2026-12-07". */
  readonly key: string;
  readonly date: ISODate;
  readonly items: readonly LayoutItem[];
  /** The excerpt of the daily note of the day, drawn under the "Notes" title by a `textExcerpt` block; absent for a day without one. */
  readonly excerpt?: string;
  readonly links: { readonly week: PageLink; readonly month: PageLink };
}

/** The part of a `PlannerRequest` that the layout reads. */
export interface LayoutSettings {
  /** The language of the labels. English only. */
  readonly locale: Locale;
  /** Visible hours of the day schedule: it runs from `startHour` to `endHour`, both from 0 to 24. */
  readonly schedule: { readonly startHour: number; readonly endHour: number };
  readonly dailyNoteLink: {
    readonly enabled: boolean;
    /** The vault name in the obsidian:// URI. */
    readonly vault: string;
    /** Vault path of the daily note for a date, for example "Daily/2026-12-07.md". */
    readonly pathFor: (date: ISODate) => string;
  };
}

/** A rectangle in page points; the origin is the top-left corner and y grows downwards. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The kinds of planner page. Each template has exactly one. */
export type PageKind = "index" | "month" | "week" | "day" | "extra";

/** A link of the page to one other page; which ones a page has depends on its kind. */
export interface PageLinks {
  /** The contents page. */
  readonly index?: PageLink;
  /** The month the page belongs to. A week that crosses two months belongs to the month of its first day in range. */
  readonly month?: PageLink;
  readonly week?: PageLink;
  /** Extra page only: the day or week page it belongs to. */
  readonly parent?: PageLink;
}

/** A month of the planner: its link and its first day. */
export interface PlanMonth extends PageLink {
  readonly date: ISODate;
}

/** A week of the planner: its link, its first day (which may lie before the range) and the in-range days. */
export interface PlanWeek extends PageLink {
  readonly date: ISODate;
  /** The page key of the month it belongs to (the month of its first day in range). */
  readonly monthTo: string;
  /** The days of the week that lie in the range, in order. */
  readonly days: readonly (PageLink & { readonly date: ISODate })[];
}

/** What blocks that span pages need to know about the whole planner. */
export interface PlanView {
  /** 1 is Monday, 0 is Sunday. */
  readonly weekStart: 0 | 1;
  readonly range: { readonly start: ISODate; readonly end: ISODate };
  readonly index: PageLink;
  /** Every month of the planner, in order. */
  readonly months: readonly PlanMonth[];
  /** Every week of the planner, in order. */
  readonly weeks: readonly PlanWeek[];
  /** A link to the day page of a date; undefined when the planner has no such page (the date is out of range). */
  dayLink(date: ISODate): PageLink | undefined;
  /** A link to the week page that starts on `first`; undefined when the planner has none. */
  weekLink(first: ISODate): PageLink | undefined;
  /** The items of a day; empty for a day without a page. */
  itemsOn(date: ISODate): readonly LayoutItem[];
}

/** Where a page sits, for the navigation tabs. */
export interface NavPosition {
  /** The key of the month page the page belongs to; none for the contents page. */
  readonly month?: string;
  /** The week the page belongs to; none for the contents page and month pages. */
  readonly week?: PlanWeek;
  /** The key of the page whose tab is highlighted: the page itself, or the parent of an extra page. */
  readonly highlight: string;
}

/** Everything the engine needs to draw one page of any kind. */
export interface PageInput {
  /** The page key the writer uses for links, for example "month:2026-12". */
  readonly key: string;
  readonly kind: PageKind;
  /** Month page: its first day. Week page: its first day. Day page: the day. Extra page: the date of its parent. Contents page: the start of the range. */
  readonly date: ISODate;
  /** The text of the `{title}` placeholder, for example "December 2026". */
  readonly title: string;
  /** The items of a day page; empty for the other kinds, which read them through `plan.itemsOn`. */
  readonly items: readonly LayoutItem[];
  /** Day page only: the excerpt of its daily note. */
  readonly excerpt?: string;
  readonly links: PageLinks;
  /** Absent for a page that is drawn alone (`renderDayPage`); needed by the blocks that read other pages. */
  readonly plan?: PlanView;
  /** Absent for a page that is drawn alone. */
  readonly nav?: NavPosition;
}

/** A page with everything a planner page needs: what `renderPage` draws, tabs included. */
export type PlannedPageInput = PageInput & { readonly plan: PlanView; readonly nav: NavPosition };
