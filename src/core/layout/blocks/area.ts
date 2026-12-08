// What the writing-area blocks (dotGrid, lines, squareGrid) share: an optional title, a height or fill, a spacing.
import { resolveText, type RenderContext } from "../context";
import type { Reader } from "../reader";
import { BLOCK_TITLE, BLOCK_TITLE_HEIGHT, centredY, fittedText } from "../theme";
import type { Box } from "../types";

export interface AreaFields {
  readonly title: string | undefined;
  /** Takes the height the column has left over. */
  readonly fill: boolean;
  /** Height in points when not `fill`. */
  readonly height: number | undefined;
  /** Distance between dots, lines or grid lines in points. */
  readonly spacing: number;
}

/** Reads title, fill, height and spacing; the caller reads its own fields and calls `r.done()`. */
export function parseArea(r: Reader, spacing: { readonly min: number; readonly fallback: number }): AreaFields {
  const title = r.text("title", "");
  const fill = r.boolean("fill", false);
  if (fill && r.has("height")) r.fail("height", "cannot be used together with fill: use either fill or height");
  return {
    title: title === "" ? undefined : title,
    fill,
    height: fill ? undefined : r.number("height", 1),
    spacing: r.number("spacing", spacing.min, spacing.fallback),
  };
}

export const areaHeight = (block: AreaFields): number | "fill" => (block.fill ? "fill" : (block.height ?? 0));

/** Draws the title when the box is high enough for it; returns the top of the area under it. */
export function drawAreaTitle(block: AreaFields, ctx: RenderContext, box: Box, path: string): number {
  if (block.title === undefined || box.height < BLOCK_TITLE_HEIGHT) return box.y;
  const y = centredY(box.y, BLOCK_TITLE_HEIGHT - 2, BLOCK_TITLE.size);
  fittedText(ctx.writer, resolveText(ctx, block.title, `${path}.title`), box.x, y, box.width, BLOCK_TITLE);
  return box.y + BLOCK_TITLE_HEIGHT;
}
