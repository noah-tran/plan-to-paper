// The planner model: the list of pages of one planner, built before any drawing so that every link
// target is known and links can be resolved by page key.
import type { ISODate, WeekStart } from "./dates";

export type { ISODate, WeekStart };

/** The kinds of extra writing page. */
export const EXTRA_KINDS = ["lined", "dotted", "grid"] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];

/** The ids of the template sets there are. src/core/templates/index.ts has the sets themselves and a test keeps the two lists equal. */
export const TEMPLATE_SET_IDS = ["standard"] as const;

export interface PlannerRequest {
  readonly range: { readonly start: ISODate; readonly end: ISODate };
  /** For example "standard". */
  readonly templateSet: string;
  /** Page profile id, for example "a5" or "eink-10in-3x4". */
  readonly profile: string;
  readonly orientation: "portrait" | "landscape";
  readonly mode: "blank" | "prefilled";
  /** English only. */
  readonly locale: "en";
  /** 1 is Monday, 0 is Sunday. */
  readonly weekStart: WeekStart;
  /** `count` extra writing pages after each day or each week; 0 means none, 10 is the most (`MAX_EXTRA_PAGES`). */
  readonly extraPages: { readonly kind: ExtraKind; readonly after: "day" | "week"; readonly count: number };
  readonly leftHanded: boolean;
  readonly schedule: { readonly startHour: number; readonly endHour: number };
  readonly dailyNoteLink: {
    readonly enabled: boolean;
    readonly vault: string;
    readonly pathFor: (date: ISODate) => string;
  };
}

export interface PlannerItem {
  readonly date: ISODate;
  /** `date` is a birthday, anniversary or deadline taken from a property. */
  readonly kind: "task" | "event" | "date";
  /** Plain text, Markdown stripped. */
  readonly text: string;
  /** "09:00". */
  readonly time?: string;
  readonly end?: string;
  readonly done?: boolean;
  readonly priority?: 0 | 1 | 2 | 3;
  readonly source: { readonly path: string; readonly line?: number };
}

/** What the vault gives a planner: the items of the range (the builder drops those outside it) and, for the day pages, the excerpt of each daily note. */
export interface PlannerContent {
  readonly items: readonly PlannerItem[];
  readonly excerpts: ReadonlyMap<ISODate, string>;
}

export interface PlannerLink {
  /** A page key. */
  readonly to: string;
  /** The link's full label: its alternative text and its outline entry, for example "Week 1, 2028". */
  readonly label: string;
  /** The visible text when it is shorter than the label, for example "Week 1". Absent when the label is the visible text. */
  readonly short?: string;
}

export type PageKind = "index" | "month" | "week" | "day" | "extra";

export interface PlannerPage {
  /** Final page number, 0-based. */
  readonly index: number;
  /** "index", "month:2026-12", "week:2026-12-07", "day:2026-12-07", "extra:day:2026-12-07:1" or "extra:week:2026-12-07:1". */
  readonly key: string;
  readonly kind: PageKind;
  /** Month page: its first day. Week page: the first day of the week. Day page: the day. Extra page: the date of its parent. */
  readonly date?: ISODate;
  /** Extra page only: the key of the day or week page it belongs to. */
  readonly parent?: string;
  /** Day pages own their items (possibly none); week and month pages read them from the days. */
  readonly items?: readonly PlannerItem[];
  /** Day pages only: the excerpt of the daily note of the day, plain text. Absent when the day has none. */
  readonly excerpt?: string;
  readonly links: readonly PlannerLink[];
}

export interface PlannerModel {
  readonly request: PlannerRequest;
  readonly pages: readonly PlannerPage[];
  readonly byKey: ReadonlyMap<string, PlannerPage>;
  /** Items that were passed to the builder but fall outside the range and were left out. */
  readonly droppedItems: number;
}
