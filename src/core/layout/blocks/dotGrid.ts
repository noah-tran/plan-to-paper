// A block of dots for free notes, with an optional title.
import type { PdfWriter } from "../../../pdf/writer";
import type { RenderContext } from "../context";
import type { Reader } from "../reader";
import { GREY } from "../theme";
import type { Box } from "../types";
import { areaHeight, drawAreaTitle, parseArea, type AreaFields } from "./area";

export interface DotGridBlock extends AreaFields {
  readonly type: "dotGrid";
}

export function parseDotGrid(r: Reader): DotGridBlock {
  const block: DotGridBlock = { type: "dotGrid", ...parseArea(r, { min: 4, fallback: 14 }) };
  r.done();
  return block;
}

export const dotGridHeight = areaHeight;

/**
 * Fills `box` with dots, `spacing` apart: whole dots only, centred so the margins are equal on both sides. They are at least
 * half a spacing wide, so no dot touches the edge of the box. Draws nothing when not even one dot fits.
 */
export function drawDots(writer: PdfWriter, box: Box, spacing: number): void {
  const columns = Math.floor(box.width / spacing);
  const rows = Math.floor(box.height / spacing);
  if (columns < 1 || rows < 1) return;
  const x0 = box.x + (box.width - (columns - 1) * spacing) / 2;
  const y0 = box.y + (box.height - (rows - 1) * spacing) / 2;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      writer.dot(x0 + column * spacing, y0 + row * spacing, undefined, GREY);
    }
  }
}

export function drawDotGrid(block: DotGridBlock, ctx: RenderContext, box: Box, path: string): void {
  const top = drawAreaTitle(block, ctx, box, path);
  drawDots(ctx.writer, { x: box.x, y: top, width: box.width, height: box.y + box.height - top }, block.spacing);
}
