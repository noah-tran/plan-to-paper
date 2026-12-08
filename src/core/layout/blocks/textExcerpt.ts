// The Notes area of a day page: the excerpt of the daily note under the title, at most `maxLines` lines and never more than half of
// the area, then dots for writing in the rest. A day without an excerpt draws exactly what a `dotGrid` does.
import type { RenderContext } from "../context";
import type { Reader } from "../reader";
import { centredY, EXCERPT_LINE_HEIGHT, fittedText, ITEM_TEXT } from "../theme";
import type { Box } from "../types";
import { wrapText } from "../wrap";
import { areaHeight, drawAreaTitle, parseArea, type AreaFields } from "./area";
import { drawDots } from "./dotGrid";

export interface TextExcerptBlock extends AreaFields {
  readonly type: "textExcerpt";
  /** The most lines of the excerpt, 1 to 20; fewer when half of the area holds fewer. */
  readonly maxLines: number;
}

/** The most lines a template may ask for. */
export const MAX_EXCERPT_LINES = 20;

export function parseTextExcerpt(r: Reader): TextExcerptBlock {
  const block: TextExcerptBlock = {
    type: "textExcerpt",
    ...parseArea(r, { min: 4, fallback: 14 }),
    maxLines: r.intBetween("maxLines", 1, MAX_EXCERPT_LINES, 8),
  };
  r.done();
  return block;
}

export const textExcerptHeight = areaHeight;

export function drawTextExcerpt(block: TextExcerptBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer } = ctx;
  const top = drawAreaTitle(block, ctx, box, path);
  const height = box.y + box.height - top;
  const excerpt = ctx.page.excerpt;

  let used = 0;
  if (excerpt !== undefined) {
    // At most half of the area under the title is text, so that there is always room to write.
    const capacity = Math.min(block.maxLines, Math.floor(height / 2 / EXCERPT_LINE_HEIGHT));
    const rows = wrapText(excerpt, box.width, ITEM_TEXT, writer, capacity);
    rows.forEach((row, n) => {
      if (row.text === "") return;
      // The indent is a move of the left edge, never blanks in the text.
      const y = centredY(top + n * EXCERPT_LINE_HEIGHT, EXCERPT_LINE_HEIGHT, ITEM_TEXT.size);
      fittedText(writer, row.text, box.x + row.indent, y, box.width - row.indent, ITEM_TEXT);
    });
    used = rows.length * EXCERPT_LINE_HEIGHT;
  }
  drawDots(writer, { x: box.x, y: top + used, width: box.width, height: height - used }, block.spacing);
}
