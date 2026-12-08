// The layout engine: turns a template spec, a page profile and the data of one page into draw calls on a PdfWriter.
// Everything is placed inside the profile's content box, which leaves out the margins, the device toolbar and the
// navigation strip. Blocks are stacked in columns; a block that fills takes the height the others leave.
import type { PdfWriter } from "../../pdf/writer";
import { contentBox, navigationBox, type PageProfile } from "../profiles";
import { blockHeight, blockMinWidth, drawBlock, type BlockSpec } from "./blocks";
import { drawNavTabs } from "./blocks/navTabs";
import { createContext, dayInputToPage, type RenderContext } from "./context";
import { TemplateError } from "./errors";
import type { TemplateSpec } from "./spec";
import { BLOCK_GAP, COLUMN_GAP } from "./theme";
import type { Box, DayPageInput, LayoutSettings, PlannedPageInput } from "./types";

const fmt = (points: number): string => points.toFixed(1);

/**
 * Adds the page with `page.key` to the writer and draws a planner page of any kind on it: the template inside the
 * content box and, in the strip that the profile reserves for them, the navigation tabs.
 */
export function renderPage(
  writer: PdfWriter,
  template: TemplateSpec,
  profile: PageProfile,
  page: PlannedPageInput,
  settings: LayoutSettings,
): void {
  const ctx = createContext(writer, template.id, page, settings);
  drawTemplate(ctx, template, profile);
  drawNavTabs(ctx, navigationBox(profile), profile.navigation.side);
}

/**
 * Adds the page with `page.key` to the writer and draws the day template on it, alone: there are no navigation tabs,
 * because a standalone day page knows nothing of the planner around it. A page of a planner goes through `renderPage`.
 */
export function renderDayPage(
  writer: PdfWriter,
  template: TemplateSpec,
  profile: PageProfile,
  page: DayPageInput,
  settings: LayoutSettings,
): void {
  drawTemplate(createContext(writer, template.id, dayInputToPage(page), settings), template, profile);
}

function drawTemplate(ctx: RenderContext, template: TemplateSpec, profile: PageProfile): void {
  const { writer, page } = ctx;
  if (page.kind !== template.kind) {
    throw new TemplateError(template.id, "kind", `is "${template.kind}" but page "${page.key}" is a ${page.kind} page`);
  }
  if (!template.orientations.includes(profile.orientation)) {
    throw new TemplateError(
      template.id,
      "orientations",
      `does not include "${profile.orientation}" (it supports: ${template.orientations.join(", ")}), so it cannot be drawn on a ${profile.orientation} page`,
    );
  }
  const content = contentBox(profile);
  writer.addPage(page.key, { width: profile.width, height: profile.height });

  const headerHeight = fixedHeight(template.header, ctx, "header");
  drawBlock(template.header, ctx, { ...content, height: headerHeight }, "header");

  // The footer sits at the bottom; a footer that takes no height (a disabled link) gives its space back.
  const footerHeight = template.footer ? fixedHeight(template.footer, ctx, "footer") : 0;
  if (template.footer && footerHeight > 0) {
    drawBlock(template.footer, ctx, { ...content, y: content.y + content.height - footerHeight, height: footerHeight }, "footer");
  }

  const top = content.y + headerHeight + BLOCK_GAP;
  const bottom = content.y + content.height - (footerHeight > 0 ? footerHeight + BLOCK_GAP : 0);
  const usable = content.width - COLUMN_GAP * (template.columns.length - 1);
  let x = content.x;
  template.columns.forEach((column, i) => {
    const isLast = i === template.columns.length - 1;
    // The last column ends exactly at the content edge, whatever the rounding of the shares.
    const width = isLast ? content.x + content.width - x : column.width * usable;
    drawColumn(column.blocks, ctx, { x, y: top, width, height: bottom - top }, `columns[${i}]`, profile);
    x += width + COLUMN_GAP;
  });
}

/** Height of a block that must have a fixed size (header and footer). */
function fixedHeight(block: BlockSpec, ctx: RenderContext, path: string): number {
  const height = blockHeight(block, ctx);
  if (height === "fill") throw new TemplateError(ctx.templateId, path, "must have a fixed height, not fill");
  return height;
}

function drawColumn(blocks: readonly BlockSpec[], ctx: RenderContext, box: Box, path: string, profile: PageProfile): void {
  for (const [i, block] of blocks.entries()) {
    const least = blockMinWidth(block);
    if (box.width < least) {
      throw new TemplateError(
        ctx.templateId,
        `${path}.blocks[${i}]`,
        `needs a column at least ${fmt(least)} pt wide but it is ${fmt(box.width)} pt wide on profile "${profile.id}"`,
      );
    }
  }
  // Blocks that are not drawn (height 0) take no gap either.
  const entries = blocks
    .map((block, i) => ({ block, path: `${path}.blocks[${i}]`, height: blockHeight(block, ctx) }))
    .filter((entry) => entry.height !== 0);
  const fixed = entries.reduce((sum, entry) => sum + (entry.height === "fill" ? 0 : entry.height), 0);
  const gaps = BLOCK_GAP * Math.max(0, entries.length - 1);
  const free = box.height - fixed - gaps;
  if (free < -1e-6) {
    throw new TemplateError(
      ctx.templateId,
      path,
      `needs ${fmt(fixed + gaps)} pt of height but only ${fmt(box.height)} pt fit on profile "${profile.id}"`,
    );
  }
  const fills = entries.filter((entry) => entry.height === "fill").length;
  let y = box.y;
  for (const entry of entries) {
    const height = entry.height === "fill" ? free / fills : entry.height;
    drawBlock(entry.block, ctx, { x: box.x, y, width: box.width, height }, entry.path);
    y += height + BLOCK_GAP;
  }
}
