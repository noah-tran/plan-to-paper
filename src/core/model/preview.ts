// What the preview strip of the create dialog draws: the first page of each kind of page of the planner that
// the choices make. Pure (no Obsidian, no Node API, no drawing): which pages, what request to draw them from, and when two requests
// look the same, so that the dialog does not draw again for a choice that changes nothing on those pages.
import { PlannerError } from "./errors";
import type { PageKind, PlannerModel, PlannerPage, PlannerRequest } from "./types";

/** The kinds of page the strip shows, in the order of a planner: the contents page, a month, a week, a day and, when there are extra pages, one of those. */
export const PREVIEW_KINDS: readonly PageKind[] = ["index", "month", "week", "day", "extra"];

/**
 * The kinds the strip shows for a planner with `extraCount` extra pages after each day or week: all the kinds of a planner, and the
 * extra page only when there is one (it is the only kind that a planner can be without).
 */
export function previewKinds(extraCount: number): PageKind[] {
  return PREVIEW_KINDS.filter((kind) => kind !== "extra" || extraCount > 0);
}

/**
 * The request that the preview is drawn from: the planner of the choices, blank, with at most one extra page after each day or week.
 * The range stays whole, because the contents page lists every month and week of it, and so do the tabs of the other pages. Blank,
 * because the strip shows the layout and must not read the vault. One extra page, because the first one looks like all the
 * others, and a planner with ten extra pages after every day is thousands of pages to plan for a thumbnail of one.
 */
export function previewRequest(request: PlannerRequest): PlannerRequest {
  return { ...request, mode: "blank", extraPages: { ...request.extraPages, count: Math.min(request.extraPages.count, 1) } };
}

/** The first page of each kind of the model, in the order of `PREVIEW_KINDS`; a kind that the planner has no page of is left out. */
export function previewPages(model: Pick<PlannerModel, "pages">): PlannerPage[] {
  const pages: PlannerPage[] = [];
  for (const kind of PREVIEW_KINDS) {
    const first = model.pages.find((page) => page.kind === kind);
    if (first !== undefined) pages.push(first);
    // Every planner has a contents, a month, a week and a day page, and the first three are drawn before anyone asks for a preview: a model without one is broken.
    else if (kind !== "extra") throw new PlannerError(`The planner has no "${kind}" page to preview`);
  }
  return pages;
}

/**
 * A text that is the same for two requests that give the same preview pages, and differs when something that those pages show differs.
 * Left out: the mode (the preview is always blank), the vault, the link target of the daily notes (a link is not drawn), and an extra
 * page count above zero (the first extra page is the same whatever the count). A change that is not in it needs no new preview: the
 * mode of the dialog, or the folder and the date format of the daily notes, which are typed key by key.
 */
export function previewKey(request: PlannerRequest): string {
  const extra = request.extraPages;
  return JSON.stringify([
    request.range.start,
    request.range.end,
    request.templateSet,
    request.profile,
    request.orientation,
    request.leftHanded,
    request.weekStart,
    request.schedule.startHour,
    request.schedule.endHour,
    request.locale,
    request.dailyNoteLink.enabled,
    extra.count > 0 ? [extra.kind, extra.after] : null,
  ]);
}
