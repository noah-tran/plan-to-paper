// A titled list of ruled rows with checkboxes, prefilled from the page's tasks when a source is given.
import { resolveText, type RenderContext } from "../context";
import { orderDayItems, slotOf } from "../../model/place";
import type { Reader } from "../reader";
import {
  BLOCK_TITLE,
  BLOCK_TITLE_HEIGHT,
  centredY,
  CHECKLIST_ROW_HEIGHT,
  fittedText,
  GREY,
  INK,
  MORE_TEXT,
  ROW_TEXT,
  ROW_TEXT_DONE,
  RULE,
} from "../theme";
import type { Box, LayoutItem } from "../types";
import { capRows } from "./rows";

const SOURCES = ["none", "items.priority", "items.tasks"] as const;
const CHECKBOX = 7;
const TEXT_INDENT = CHECKBOX + 5;
/** The checkbox, its gap and some room for text. */
export const CHECKLIST_MIN_WIDTH = TEXT_INDENT + 28;

export interface ChecklistBlock {
  readonly type: "checklist";
  readonly title: string;
  readonly rows: number;
  /**
   * "items.priority": tasks with no time and a priority, open before done, highest first. "items.tasks": the other tasks with no
   * time, open before done. "none": blank rows.
   */
  readonly source: (typeof SOURCES)[number];
}

export function parseChecklist(r: Reader): ChecklistBlock {
  const block: ChecklistBlock = {
    type: "checklist",
    title: r.text("title"),
    rows: r.int("rows", 1),
    source: r.oneOf("source", SOURCES, "none"),
  };
  r.done();
  return block;
}

export const checklistHeight = (block: ChecklistBlock): number => BLOCK_TITLE_HEIGHT + block.rows * CHECKLIST_ROW_HEIGHT;

/** The items of the checklist, in the order of the day page: a task with a time is in the schedule, not here. */
function entriesFor(source: ChecklistBlock["source"], items: readonly LayoutItem[]): LayoutItem[] {
  switch (source) {
    case "items.priority":
      return orderDayItems(items).filter((item) => slotOf(item) === "priorities");
    case "items.tasks":
      return orderDayItems(items).filter((item) => slotOf(item) === "tasks");
    case "none":
      return [];
  }
}

export function drawChecklist(block: ChecklistBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer } = ctx;
  const right = box.x + box.width;
  const titleY = centredY(box.y, BLOCK_TITLE_HEIGHT - 2, BLOCK_TITLE.size);
  fittedText(writer, resolveText(ctx, block.title, `${path}.title`), box.x, titleY, box.width, BLOCK_TITLE);

  const { shown, hidden } = capRows(entriesFor(block.source, ctx.page.items), block.rows);
  for (let i = 0; i < block.rows; i++) {
    const top = box.y + BLOCK_TITLE_HEIGHT + i * CHECKLIST_ROW_HEIGHT;
    const bottom = top + CHECKLIST_ROW_HEIGHT;
    writer.line(box.x, bottom, right, bottom, { color: RULE });

    const item = shown[i];
    if (item === undefined && hidden > 0 && i === shown.length) {
      const y = centredY(top, CHECKLIST_ROW_HEIGHT, MORE_TEXT.size);
      fittedText(writer, ctx.strings.moreItems(hidden), box.x + TEXT_INDENT, y, box.width - TEXT_INDENT, MORE_TEXT);
      continue;
    }
    const boxTop = top + (CHECKLIST_ROW_HEIGHT - CHECKBOX) / 2;
    writer.rect(box.x, boxTop, CHECKBOX, CHECKBOX, item?.done ? { fill: GREY, stroke: GREY } : { stroke: INK });
    if (item) {
      const text = ctx.strings.itemText(item);
      const style = item.done ? ROW_TEXT_DONE : ROW_TEXT;
      fittedText(writer, text, box.x + TEXT_INDENT, centredY(top, CHECKLIST_ROW_HEIGHT, style.size), box.width - TEXT_INDENT, style);
    }
  }
}
