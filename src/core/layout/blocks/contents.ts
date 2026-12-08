// The contents list: every month of the planner as a link, and under it the weeks that belong to it as small
// link chips. Months are split over `columns` columns of whole months. Nothing is paged: the list must fit the box, and
// a box that is too low is an error that names the template (the worst case is a 366-day range with 13 months and 54
// weeks, which fits on every built-in profile in both orientations; see templates.test.ts and profiles/fit.test.ts).
import { requirePlan, type RenderContext } from "../context";
import { TemplateError } from "../errors";
import type { Reader } from "../reader";
import { linkText } from "../text";
import { BLOCK_TITLE, centredY, CHIP_TEXT, COLUMN_GAP, fittedText, RULE } from "../theme";
import type { Box, PlanMonth, PlanView, PlanWeek } from "../types";

const MONTH_ROW = 18;
const CHIP_ROW = 16;
const CHIP_GAP = 3;
const MONTH_GAP = 8;
/** The narrowest a week chip may be: "Week 53" in the bundled font at 8 pt takes about 28 pt. */
const MIN_CHIP_WIDTH = 40;

export interface ContentsBlock {
  readonly type: "contents";
  readonly columns: number;
}

export function parseContents(r: Reader): ContentsBlock {
  const block: ContentsBlock = { type: "contents", columns: r.int("columns", 1, 2) };
  r.done();
  return block;
}

export const contentsMinWidth = (block: ContentsBlock): number => block.columns * MIN_CHIP_WIDTH + (block.columns - 1) * COLUMN_GAP;

interface MonthEntry {
  readonly month: PlanMonth;
  readonly weeks: readonly PlanWeek[];
}

/** The weeks of each month: a week belongs to the month of its first day in range. */
function entriesOf(plan: PlanView): MonthEntry[] {
  return plan.months.map((month) => ({ month, weeks: plan.weeks.filter((week) => week.monthTo === month.to) }));
}

const monthHeight = (entry: MonthEntry, perRow: number): number => MONTH_ROW + Math.ceil(entry.weeks.length / perRow) * CHIP_ROW;

interface ContentsLayout {
  readonly entries: readonly MonthEntry[];
  readonly columnWidth: number;
  readonly perRow: number;
  readonly chipWidth: number;
  /** The months of each column, in order. */
  readonly groups: readonly (readonly MonthEntry[])[];
  /** The height of the tallest column, in points. */
  readonly needed: number;
}

/** Where everything goes in a box of this width, and how high the list is. */
function layoutOf(block: ContentsBlock, plan: PlanView, width: number): ContentsLayout {
  const entries = entriesOf(plan);
  const columnWidth = (width - COLUMN_GAP * (block.columns - 1)) / block.columns;
  const perRow = Math.max(1, Math.floor((columnWidth + CHIP_GAP) / (MIN_CHIP_WIDTH + CHIP_GAP)));
  const chipWidth = (columnWidth - (perRow - 1) * CHIP_GAP) / perRow;

  // Whole months per column, in order: the first columns take the extra month.
  const perColumn = Math.ceil(entries.length / block.columns);
  const groups = Array.from({ length: block.columns }, (_, c) => entries.slice(c * perColumn, (c + 1) * perColumn));
  const needed = Math.max(
    0,
    ...groups.map((group) => group.reduce((sum, entry) => sum + monthHeight(entry, perRow), 0) + MONTH_GAP * Math.max(0, group.length - 1)),
  );
  return { entries, columnWidth, perRow, chipWidth, groups, needed };
}

/** The height in points that the list of the planner needs in a box `width` points wide. Tests use it to measure the slack. */
export const contentsNeededHeight = (block: ContentsBlock, plan: PlanView, width: number): number => layoutOf(block, plan, width).needed;

export function drawContents(block: ContentsBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer } = ctx;
  const plan = requirePlan(ctx, path);
  const { entries, columnWidth, perRow, chipWidth, groups, needed } = layoutOf(block, plan, box.width);
  if (needed > box.height + 1e-6) {
    throw new TemplateError(
      ctx.templateId,
      path,
      `needs ${needed.toFixed(1)} pt of height for ${entries.length} months and ${plan.weeks.length} weeks in ${block.columns} columns but only ${box.height.toFixed(1)} pt fit`,
    );
  }

  groups.forEach((group, c) => {
    const x = box.x + c * (columnWidth + COLUMN_GAP);
    let y = box.y;
    for (const entry of group) {
      fittedText(writer, entry.month.label, x, centredY(y, MONTH_ROW - 2, BLOCK_TITLE.size), columnWidth, BLOCK_TITLE);
      writer.line(x, y + MONTH_ROW - 2, x + columnWidth, y + MONTH_ROW - 2, { color: RULE });
      writer.linkToPage(x, y, columnWidth, MONTH_ROW - 2, entry.month.to, entry.month.label);
      entry.weeks.forEach((week, i) => {
        const cx = x + (i % perRow) * (chipWidth + CHIP_GAP);
        const cy = y + MONTH_ROW + Math.floor(i / perRow) * CHIP_ROW;
        const chipHeight = CHIP_ROW - CHIP_GAP;
        writer.rect(cx, cy, chipWidth, chipHeight, { stroke: RULE });
        const text = writer.fit(linkText(week), chipWidth - 4, CHIP_TEXT);
        if (text !== "") {
          writer.text(text, cx + (chipWidth - writer.width(text, CHIP_TEXT)) / 2, centredY(cy, chipHeight, CHIP_TEXT.size), CHIP_TEXT);
        }
        writer.linkToPage(cx, cy, chipWidth, chipHeight, week.to, week.label);
      });
      y += monthHeight(entry, perRow) + MONTH_GAP;
    }
  });
}
