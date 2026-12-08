// Draws a whole planner: every page of the model, in order, with the template of its kind, and the outline.
import type { PdfWriter } from "../../pdf/writer";
import { planViewOf, toLayoutSettings, toPageInput } from "../model/adapter";
import type { PlannerModel } from "../model/types";
import { mirrorProfile, orientProfile, type PageProfile } from "../profiles";
import { loadTemplateSet } from "../templates";
import { renderPage } from "./engine";
import type { TemplateSet, TemplateSpec } from "./spec";
import type { LayoutSettings } from "./types";

/** The extra template that the request names for an extra page, the template of its kind for any other. */
function templateFor(set: TemplateSet, model: PlannerModel, kind: PlannerModel["pages"][number]["kind"]): TemplateSpec {
  return kind === "extra" ? set.extra[model.request.extraPages.kind] : set[kind];
}

/**
 * Adds every page of the model to the writer, in the model's order, and draws it with the template of its kind (the
 * extra template named by the request for an extra page). The pages are drawn on `profile` turned to the request's
 * orientation (a template that does not declare the orientation fails with an error that names it), and mirrored
 * for a left-handed request. The outline gets "Contents" and each month, with the weeks of the month one level
 * down; the entries use the links' full labels. The caller saves the writer.
 *
 * It is a generator so that a caller can let the event loop breathe: it yields the number of pages drawn after each page
 * (1 to n), and adds the outline when it is resumed after the last one. A caller that does not pace drains it with
 * `renderPlanner`. The defaults of `settings` and `templateSet` (so an unknown template set too) are resolved when it is
 * called; the drawing, and any error of it (such as a template that does not fit), happens in the `next()` calls.
 *
 * `settings` defaults to what the request gives; `templateSet` defaults to the set the request names.
 *
 * `only` (the preview strip) restricts the drawing to the pages whose keys it holds, in the model's order: the others are not
 * drawn and not counted, and the outline is left out, because it would name pages that are not in the file. The caller must not link
 * to a page that is not drawn (the writer throws from `save` for such a link). Without it nothing changes.
 */
export function* drawPlannerPages(
  writer: PdfWriter,
  model: PlannerModel,
  profile: PageProfile,
  settings: LayoutSettings = toLayoutSettings(model.request),
  templateSet: TemplateSet = loadTemplateSet(model.request.templateSet),
  only?: ReadonlySet<string>,
): Generator<number, void, void> {
  const oriented = orientProfile(profile, model.request.orientation);
  const drawn = model.request.leftHanded ? mirrorProfile(oriented) : oriented;
  let done = 0;
  for (const page of model.pages) {
    if (only !== undefined && !only.has(page.key)) continue;
    renderPage(writer, templateFor(templateSet, model, page.kind), drawn, toPageInput(model, page), settings);
    done++;
    yield done;
  }
  if (only !== undefined) return;

  const plan = planViewOf(model);
  writer.outline(plan.index.label, plan.index.to, 0);
  for (const month of plan.months) {
    writer.outline(month.label, month.to, 0);
    // A week that crosses two months goes under the month of its first day in range.
    for (const week of plan.weeks) if (week.monthTo === month.to) writer.outline(week.label, week.to, 1);
  }
}

/** Draws the whole planner in one go: `drawPlannerPages`, drained synchronously. Same arguments, same effect as before it was a generator. */
export function renderPlanner(
  writer: PdfWriter,
  model: PlannerModel,
  profile: PageProfile,
  settings?: LayoutSettings,
  templateSet?: TemplateSet,
): void {
  const pages = drawPlannerPages(writer, model, profile, settings, templateSet);
  while (pages.next().done !== true) {
    // one page per step
  }
}
