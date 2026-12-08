// The month as a grid of day cells: one row per week that overlaps the month, a week-number column that links
// to the week pages, and day cells that link to the day pages. A cell outside the month or outside the planner's range
// is drawn muted and has no link, so nothing links to a page that does not exist.
import { requirePlan, type RenderContext } from "../context";
import type { Reader } from "../reader";
import {
  CELL_MORE,
  CELL_TEXT,
  CELL_TEXT_DONE,
  centredY,
  COLUMN_HEAD,
  DAY_NUMBER,
  DAY_NUMBER_MUTED,
  fittedText,
  MUTED_FILL,
  RULE,
} from "../theme";
import type { Box } from "../types";
import { addDays, daysInMonth, monthStamp, weekNumberOf, weekStartOf } from "../../model/dates";
import { capRows } from "./rows";

const HEAD_HEIGHT = 14;
const WEEK_NUMBER_WIDTH = 18;
const CELL_PAD = 2.5;
const NUMBER_HEIGHT = 11;
const CELL_LINE = 8;
/** A day cell needs about this much width to show its number and a few characters of an item. */
const MIN_CELL_WIDTH = 30;

export interface MonthGridBlock {
  readonly type: "monthGrid";
  /** Shows the week-number column, which links to the week pages. */
  readonly weekNumbers: boolean;
  /** The most item lines in a cell, "+N more" included. 0 shows no items. */
  readonly itemsPerCell: number;
}

export function parseMonthGrid(r: Reader): MonthGridBlock {
  const block: MonthGridBlock = {
    type: "monthGrid",
    weekNumbers: r.boolean("weekNumbers", true),
    itemsPerCell: r.int("itemsPerCell", 0, 0),
  };
  r.done();
  return block;
}

export const monthGridMinWidth = (block: MonthGridBlock): number => 7 * MIN_CELL_WIDTH + (block.weekNumbers ? WEEK_NUMBER_WIDTH : 0);

export function drawMonthGrid(block: MonthGridBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer, page, strings } = ctx;
  const plan = requirePlan(ctx, path);
  const first = page.date;
  const stamp = monthStamp(first);
  const last = addDays(first, daysInMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7))) - 1);

  const rowStarts: string[] = [];
  for (let start = weekStartOf(first, plan.weekStart); start <= last; start = addDays(start, 7)) rowStarts.push(start);

  const gutter = block.weekNumbers ? WEEK_NUMBER_WIDTH : 0;
  const cellWidth = (box.width - gutter) / 7;
  // A box too low for the weekday names goes without them; the cells take what is left.
  const head = Math.min(HEAD_HEIGHT, box.height / 2);
  const rowHeight = (box.height - head) / rowStarts.length;
  const headY = centredY(box.y, head, COLUMN_HEAD.size);

  if (head >= COLUMN_HEAD.size) {
    if (block.weekNumbers) fittedText(writer, strings.weekColumn(), box.x + 1, headY, gutter - 2, COLUMN_HEAD);
    for (let c = 0; c < 7; c++) {
      const name = strings.weekdayShort((plan.weekStart + c) % 7);
      const x = box.x + gutter + c * cellWidth;
      const shown = writer.fit(name, cellWidth - 2, COLUMN_HEAD);
      if (shown !== "") writer.text(shown, x + (cellWidth - writer.width(shown, COLUMN_HEAD)) / 2, headY, COLUMN_HEAD);
    }
  }
  const numbersFit = CELL_PAD + DAY_NUMBER.size <= rowHeight;

  rowStarts.forEach((start, r) => {
    const top = box.y + head + r * rowHeight;

    if (block.weekNumbers) {
      const link = plan.weekLink(start);
      const text = String(weekNumberOf(start, plan.weekStart).week);
      const style = link ? DAY_NUMBER : DAY_NUMBER_MUTED;
      writer.rect(box.x, top, gutter, rowHeight, link ? { stroke: RULE } : { fill: MUTED_FILL, stroke: RULE });
      const shown = writer.fit(text, gutter - 2, style);
      if (shown !== "" && numbersFit) writer.text(shown, box.x + (gutter - writer.width(shown, style)) / 2, top + CELL_PAD, style);
      if (link) writer.linkToPage(box.x, top, gutter, rowHeight, link.to, link.label);
    }

    for (let c = 0; c < 7; c++) {
      const date = addDays(start, c);
      const x = box.x + gutter + c * cellWidth;
      // Only a day of this month and of the range has a page; the same day is on another month's page otherwise.
      const link = monthStamp(date) === stamp ? plan.dayLink(date) : undefined;
      writer.rect(x, top, cellWidth, rowHeight, link ? { stroke: RULE } : { fill: MUTED_FILL, stroke: RULE });
      const number = String(Number(date.slice(8, 10)));
      if (numbersFit) writer.text(number, x + CELL_PAD, top + CELL_PAD, link ? DAY_NUMBER : DAY_NUMBER_MUTED);
      if (!link) continue;
      writer.linkToPage(x, top, cellWidth, rowHeight, link.to, link.label);

      const firstLine = top + CELL_PAD + NUMBER_HEIGHT;
      const lines = Math.min(block.itemsPerCell, Math.max(0, Math.floor((top + rowHeight - CELL_PAD - CELL_TEXT.size - firstLine) / CELL_LINE) + 1));
      const { shown, hidden } = capRows(plan.itemsOn(date), lines);
      shown.forEach((item, i) => {
        fittedText(writer, strings.itemText(item), x + CELL_PAD, firstLine + i * CELL_LINE, cellWidth - 2 * CELL_PAD, item.done ? CELL_TEXT_DONE : CELL_TEXT);
      });
      if (hidden > 0 && lines > 0) fittedText(writer, strings.moreItems(hidden), x + CELL_PAD, firstLine + shown.length * CELL_LINE, cellWidth - 2 * CELL_PAD, CELL_MORE);
    }
  });
}
