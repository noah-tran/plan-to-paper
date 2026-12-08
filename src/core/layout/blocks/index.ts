// The block types: each one is code (parse its parameters, measure its height, draw it); a template only lists them.
// The navigation tabs are a block too (navTabs.ts), but a template cannot list them: the engine draws them on every
// planner page, in the strip that the profile reserves for them.
import type { RenderContext } from "../context";
import type { Reader } from "../reader";
import { HOUR_GUTTER } from "../theme";
import type { Box } from "../types";
import { dailyNoteLinkHeight, drawDailyNoteLink, parseDailyNoteLink, type DailyNoteLinkBlock } from "./dailyNoteLink";
import { checklistHeight, CHECKLIST_MIN_WIDTH, drawChecklist, parseChecklist, type ChecklistBlock } from "./checklist";
import { contentsMinWidth, drawContents, parseContents, type ContentsBlock } from "./contents";
import { dotGridHeight, drawDotGrid, parseDotGrid, type DotGridBlock } from "./dotGrid";
import { drawHeader, headerHeight, parseHeader, type HeaderBlock } from "./header";
import { drawLines, linesHeight, parseLines, type LinesBlock } from "./lines";
import { drawMonthGrid, monthGridMinWidth, parseMonthGrid, type MonthGridBlock } from "./monthGrid";
import { drawSchedule, parseSchedule, type ScheduleBlock } from "./schedule";
import { drawTextExcerpt, parseTextExcerpt, textExcerptHeight, type TextExcerptBlock } from "./textExcerpt";
import { drawSquareGrid, parseSquareGrid, squareGridHeight, type SquareGridBlock } from "./squareGrid";
import { drawWeekRows, parseWeekRows, weekRowsMinWidth, type WeekRowsBlock } from "./weekRows";

export type BlockSpec =
  | HeaderBlock
  | ScheduleBlock
  | ChecklistBlock
  | DotGridBlock
  | TextExcerptBlock
  | DailyNoteLinkBlock
  | MonthGridBlock
  | WeekRowsBlock
  | ContentsBlock
  | LinesBlock
  | SquareGridBlock;

export const BLOCK_TYPES = [
  "header",
  "schedule",
  "checklist",
  "dotGrid",
  "textExcerpt",
  "dailyNoteLink",
  "monthGrid",
  "weekRows",
  "contents",
  "lines",
  "squareGrid",
] as const;

/** Reads one block of a template; `r` points at the block's object. */
export function parseBlock(r: Reader): BlockSpec {
  // Named on its own, so that the list of block types in the error below is the list a template may use.
  if (r.is("type", "navTabs")) {
    return r.fail("type", "navTabs cannot be listed in a template: the engine draws the navigation tabs on every page, in the strip the profile reserves");
  }
  switch (r.oneOf("type", BLOCK_TYPES)) {
    case "header":
      return parseHeader(r);
    case "schedule":
      return parseSchedule(r);
    case "checklist":
      return parseChecklist(r);
    case "dotGrid":
      return parseDotGrid(r);
    case "textExcerpt":
      return parseTextExcerpt(r);
    case "dailyNoteLink":
      return parseDailyNoteLink(r);
    case "monthGrid":
      return parseMonthGrid(r);
    case "weekRows":
      return parseWeekRows(r);
    case "contents":
      return parseContents(r);
    case "lines":
      return parseLines(r);
    case "squareGrid":
      return parseSquareGrid(r);
  }
}

/** Height in points, or "fill" for a block that takes what its column has left. 0 means the block is not drawn. */
export function blockHeight(block: BlockSpec, ctx: RenderContext): number | "fill" {
  switch (block.type) {
    case "header":
      return headerHeight();
    case "schedule":
    case "monthGrid":
    case "weekRows":
    case "contents":
      return "fill";
    case "checklist":
      return checklistHeight(block);
    case "dotGrid":
      return dotGridHeight(block);
    case "textExcerpt":
      return textExcerptHeight(block);
    case "lines":
      return linesHeight(block);
    case "squareGrid":
      return squareGridHeight(block);
    case "dailyNoteLink":
      return dailyNoteLinkHeight(ctx);
  }
}

/** True for a block that takes the height its column has left, so it cannot sit where a fixed height is needed. */
export const fillsHeight = (block: BlockSpec): boolean => {
  switch (block.type) {
    case "schedule":
    case "monthGrid":
    case "weekRows":
    case "contents":
      return true;
    case "dotGrid":
    case "textExcerpt":
    case "lines":
    case "squareGrid":
      return block.fill;
    case "header":
    case "checklist":
    case "dailyNoteLink":
      return false;
  }
};

/** The least width in points a block can be drawn in without leaving its box. */
export function blockMinWidth(block: BlockSpec): number {
  switch (block.type) {
    case "schedule":
      return HOUR_GUTTER + 40;
    case "checklist":
      return CHECKLIST_MIN_WIDTH;
    case "monthGrid":
      return monthGridMinWidth(block);
    case "weekRows":
      return weekRowsMinWidth(block);
    case "contents":
      return contentsMinWidth(block);
    case "header":
    case "dotGrid":
    case "textExcerpt":
    case "lines":
    case "squareGrid":
    case "dailyNoteLink":
      return 0;
  }
}

/** Draws a block into `box`. `path` is the block's field path, for error messages. */
export function drawBlock(block: BlockSpec, ctx: RenderContext, box: Box, path: string): void {
  switch (block.type) {
    case "header":
      return drawHeader(block, ctx, box, path);
    case "schedule":
      return drawSchedule(block, ctx, box, path);
    case "checklist":
      return drawChecklist(block, ctx, box, path);
    case "dotGrid":
      return drawDotGrid(block, ctx, box, path);
    case "textExcerpt":
      return drawTextExcerpt(block, ctx, box, path);
    case "dailyNoteLink":
      return drawDailyNoteLink(block, ctx, box, path);
    case "monthGrid":
      return drawMonthGrid(block, ctx, box, path);
    case "weekRows":
      return drawWeekRows(block, ctx, box, path);
    case "contents":
      return drawContents(block, ctx, box, path);
    case "lines":
      return drawLines(block, ctx, box, path);
    case "squareGrid":
      return drawSquareGrid(block, ctx, box, path);
  }
}
