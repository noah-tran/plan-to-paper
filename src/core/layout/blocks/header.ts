// Page title with the breadcrumb links on the right and a rule underneath.
import { resolveText, type RenderContext } from "../context";
import { TemplateError } from "../errors";
import type { Reader } from "../reader";
import { linkText } from "../text";
import { CRUMB, fittedText, HEADER_HEIGHT, INK, sameBaselineY, TITLE } from "../theme";
import type { Box } from "../types";

/** The links a header can show. Which of them a page has depends on its kind (see `CRUMBS_BY_KIND` in spec.ts). */
export const CRUMB_NAMES = ["week", "month", "index", "parent"] as const;
const CRUMB_GAP = 10;
const CRUMB_LINK_HEIGHT = 12;

export interface HeaderBlock {
  readonly type: "header";
  readonly title: string;
  /** Which links of the page to show, left to right. */
  readonly crumbs: readonly (typeof CRUMB_NAMES)[number][];
}

export function parseHeader(r: Reader): HeaderBlock {
  const block: HeaderBlock = { type: "header", title: r.text("title"), crumbs: r.oneOfList("crumbs", CRUMB_NAMES) };
  block.crumbs.forEach((name, i) => {
    if (block.crumbs.indexOf(name) !== i) r.fail(`crumbs[${i}]`, `must not repeat "${name}"`);
  });
  r.done();
  return block;
}

export const headerHeight = (): number => HEADER_HEIGHT;

export function drawHeader(block: HeaderBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer, page } = ctx;
  // Crumbs first, because the title gets what they leave. Each crumb takes at most a third of the width.
  const crumbs = block.crumbs
    .map((name, i) => {
      const link = page.links[name];
      if (link === undefined) {
        throw new TemplateError(ctx.templateId, `${path}.crumbs[${i}]`, `names the link "${name}", which a ${page.kind} page does not have`);
      }
      const text = writer.fit(linkText(link), box.width / 3, CRUMB);
      return { link, text, width: text === "" ? 0 : writer.width(text, CRUMB) };
    })
    .filter((crumb) => crumb.text !== "");
  const crumbsWidth = crumbs.reduce((sum, c) => sum + c.width, 0) + CRUMB_GAP * Math.max(0, crumbs.length - 1);
  const titleMax = box.width - (crumbs.length > 0 ? crumbsWidth + CRUMB_GAP : 0);

  fittedText(writer, resolveText(ctx, block.title, `${path}.title`), box.x, box.y, Math.max(0, titleMax), TITLE);

  let x = box.x + box.width - crumbsWidth;
  const y = sameBaselineY(box.y, TITLE.size, CRUMB.size);
  for (const crumb of crumbs) {
    writer.text(crumb.text, x, y, CRUMB);
    writer.linkToPage(x, box.y, crumb.width, CRUMB_LINK_HEIGHT, crumb.link.to, crumb.link.label);
    x += crumb.width + CRUMB_GAP;
  }
  const ruleY = box.y + box.height - 2;
  writer.line(box.x, ruleY, box.x + box.width, ruleY, { color: INK, lineWidth: 0.8 });
}
