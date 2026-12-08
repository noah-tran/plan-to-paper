// The week as seven days, either stacked as rows or side by side as columns. A day title links to its day page;
// a day outside the planner's range is drawn muted, without a link and without items. Each day lists its items, cut
// to the room it has, with a "+N more" line when there are more.
import { requirePlan, type RenderContext } from "../context";
import type { Reader } from "../reader";
import {
  centredY,
  DAY_NUMBER,
  DAY_NUMBER_MUTED,
  fittedText,
  ITEM_TEXT,
  ITEM_TEXT_DONE,
  MORE_TEXT,
  MUTED_FILL,
  RULE,
} from "../theme";
import type { Box, LayoutItem } from "../types";
import { addDays } from "../../model/dates";
import { capRows } from "./rows";

const DIRECTIONS = ["rows", "columns"] as const;
const TITLE_WIDTH = 60;
const COLUMN_HEAD_HEIGHT = 20;
const PAD = 3;
const LINE = 10;
const MIN_COLUMN_WIDTH = 32;

export interface WeekRowsBlock {
  readonly type: "weekRows";
  /** "rows": seven stacked rows, title on the left. "columns": seven side-by-side columns, title on top. */
  readonly direction: (typeof DIRECTIONS)[number];
}

export function parseWeekRows(r: Reader): WeekRowsBlock {
  const block: WeekRowsBlock = { type: "weekRows", direction: r.oneOf("direction", DIRECTIONS, "rows") };
  r.done();
  return block;
}

export const weekRowsMinWidth = (block: WeekRowsBlock): number =>
  block.direction === "rows" ? TITLE_WIDTH + 40 : 7 * MIN_COLUMN_WIDTH;

/** How many lines of item text fit between `top` and `bottom`. */
const linesIn = (top: number, bottom: number): number => Math.max(0, Math.floor((bottom - top - ITEM_TEXT.size) / LINE) + 1);

/** Draws the item lines of one day at `x`, from `top` down to `bottom`. */
function drawItems(ctx: RenderContext, items: readonly LayoutItem[], x: number, top: number, bottom: number, width: number): void {
  const room = linesIn(top, bottom);
  if (room < 1) return;
  const { shown, hidden } = capRows(items, room);
  shown.forEach((item, i) => {
    fittedText(ctx.writer, ctx.strings.itemText(item), x, top + i * LINE, width, item.done ? ITEM_TEXT_DONE : ITEM_TEXT);
  });
  if (hidden > 0) fittedText(ctx.writer, ctx.strings.moreItems(hidden), x, top + shown.length * LINE, width, MORE_TEXT);
}

export function drawWeekRows(block: WeekRowsBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer, strings } = ctx;
  const plan = requirePlan(ctx, path);
  const horizontal = block.direction === "rows";
  const rowHeight = box.height / 7;
  const columnWidth = box.width / 7;

  for (let i = 0; i < 7; i++) {
    const date = addDays(ctx.page.date, i);
    const link = plan.dayLink(date);
    const cell: Box = horizontal
      ? { x: box.x, y: box.y + i * rowHeight, width: box.width, height: rowHeight }
      : { x: box.x + i * columnWidth, y: box.y, width: columnWidth, height: box.height };
    writer.rect(cell.x, cell.y, cell.width, cell.height, link ? { stroke: RULE } : { fill: MUTED_FILL, stroke: RULE });

    // The title area: a strip on the left (rows) or on top (columns).
    const title: Box = horizontal ? { ...cell, width: TITLE_WIDTH } : { ...cell, height: Math.min(COLUMN_HEAD_HEIGHT, cell.height) };
    const text = horizontal ? strings.dayLabel(date) : strings.dayShort(date);
    const style = link ? DAY_NUMBER : DAY_NUMBER_MUTED;
    // A title is drawn only where its text fits the area, so a very low box stays clean.
    if (PAD + style.size <= title.height) {
      fittedText(writer, text, title.x + PAD, horizontal ? title.y + PAD : centredY(title.y, title.height, style.size), title.width - 2 * PAD, style);
    }
    if (!link) continue;
    writer.linkToPage(title.x, title.y, title.width, title.height, link.to, link.label);

    const items = plan.itemsOn(date);
    if (horizontal) {
      drawItems(ctx, items, cell.x + TITLE_WIDTH + PAD, cell.y + PAD, cell.y + cell.height - PAD, cell.width - TITLE_WIDTH - 2 * PAD);
    } else {
      const top = cell.y + title.height + PAD;
      const bottom = cell.y + cell.height - PAD;
      // A ruled line under each text line, to write on.
      for (let k = 0; k < linesIn(top, bottom); k++) {
        const y = top + k * LINE + ITEM_TEXT.size;
        writer.line(cell.x, y, cell.x + cell.width, y, { color: RULE, lineWidth: 0.3 });
      }
      drawItems(ctx, items, cell.x + PAD, top, bottom, cell.width - 2 * PAD);
    }
  }
}
