// Horizontal ruled lines for handwriting, with an optional title.
import type { RenderContext } from "../context";
import type { Reader } from "../reader";
import { RULE } from "../theme";
import type { Box } from "../types";
import { areaHeight, drawAreaTitle, parseArea, type AreaFields } from "./area";

export interface LinesBlock extends AreaFields {
  readonly type: "lines";
}

export function parseLines(r: Reader): LinesBlock {
  const block: LinesBlock = { type: "lines", ...parseArea(r, { min: 8, fallback: 20 }) };
  r.done();
  return block;
}

export const linesHeight = areaHeight;

export function drawLines(block: LinesBlock, ctx: RenderContext, box: Box, path: string): void {
  const top = drawAreaTitle(block, ctx, box, path);
  const height = box.y + box.height - top;
  const rows = Math.floor(height / block.spacing);
  if (rows < 1) return;
  // The leftover height is split evenly above the first line and below the last one.
  const y0 = top + (height - rows * block.spacing) / 2;
  for (let row = 1; row <= rows; row++) {
    const y = y0 + row * block.spacing;
    ctx.writer.line(box.x, y, box.x + box.width, y, { color: RULE });
  }
}
