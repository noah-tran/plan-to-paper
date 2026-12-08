// A grid of squares (graph paper), with an optional title.
import type { RenderContext } from "../context";
import type { Reader } from "../reader";
import { RULE } from "../theme";
import type { Box } from "../types";
import { areaHeight, drawAreaTitle, parseArea, type AreaFields } from "./area";

export interface SquareGridBlock extends AreaFields {
  readonly type: "squareGrid";
}

export function parseSquareGrid(r: Reader): SquareGridBlock {
  const block: SquareGridBlock = { type: "squareGrid", ...parseArea(r, { min: 6, fallback: 14 }) };
  r.done();
  return block;
}

export const squareGridHeight = areaHeight;

export function drawSquareGrid(block: SquareGridBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer } = ctx;
  const top = drawAreaTitle(block, ctx, box, path);
  const height = box.y + box.height - top;
  // Whole squares only, centred so the margins are equal on both sides.
  const columns = Math.floor(box.width / block.spacing);
  const rows = Math.floor(height / block.spacing);
  if (columns < 1 || rows < 1) return;
  const x0 = box.x + (box.width - columns * block.spacing) / 2;
  const y0 = top + (height - rows * block.spacing) / 2;
  const style = { color: RULE, lineWidth: 0.4 };
  for (let column = 0; column <= columns; column++) {
    const x = x0 + column * block.spacing;
    writer.line(x, y0, x, y0 + rows * block.spacing, style);
  }
  for (let row = 0; row <= rows; row++) {
    const y = y0 + row * block.spacing;
    writer.line(x0, y, x0 + columns * block.spacing, y, style);
  }
}
