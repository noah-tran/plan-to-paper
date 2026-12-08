// The day schedule: one ruled row per hour from startHour to endHour, with the timed items in their hour. With
// `allDayRows` above 0 a strip at the top, labelled "All day" in the hour gutter, holds the items that have no hour row to go
// to: dates and events without a time, and timed items outside the hours of the schedule.
import { resolveHour, type RenderContext } from "../context";
import { TemplateError } from "../errors";
import type { HourParam, Reader } from "../reader";
import { hourOf, orderDayItems, slotOf } from "../../model/place";
import {
  CAP_HEIGHT_EM,
  centredY,
  EVENT_LINE_HEIGHT,
  EVENT_TEXT,
  EVENT_TEXT_DONE,
  fittedText,
  GREY,
  HOUR_GUTTER,
  HOUR_TEXT,
  INK,
  MORE_TEXT,
  RULE,
} from "../theme";
import type { Box, LayoutItem } from "../types";
import { capRows } from "./rows";

export interface ScheduleBlock {
  readonly type: "schedule";
  readonly startHour: HourParam;
  readonly endHour: HourParam;
  /** Lines of the "All day" strip above the hours, 0 to 4; 0 means no strip. */
  readonly allDayRows: number;
}

/** The most lines the "All day" strip may have. */
export const MAX_ALL_DAY_ROWS = 4;
/** The side of the checkbox of a task in the schedule, in points. */
const CHECKBOX = 5;
const CHECKBOX_GAP = 3;
/** Space around the lines of the strip. */
const STRIP_PADDING = 3;

/** The height in points of the "All day" strip with `rows` lines; 0 for no strip. */
export const allDayStripHeight = (rows: number): number => (rows > 0 ? rows * EVENT_LINE_HEIGHT + STRIP_PADDING : 0);

/** `start` must be below `end`. The error names the end field. */
function checkOrder(templateId: string, path: string, start: number, end: number): void {
  if (start >= end) throw new TemplateError(templateId, `${path}.endHour`, `must be greater than startHour (got ${start} and ${end})`);
}

export function parseSchedule(r: Reader): ScheduleBlock {
  const block: ScheduleBlock = {
    type: "schedule",
    startHour: r.hour("startHour"),
    endHour: r.hour("endHour"),
    allDayRows: r.intBetween("allDayRows", 0, MAX_ALL_DAY_ROWS, 0),
  };
  if (typeof block.startHour === "number" && typeof block.endHour === "number") {
    checkOrder(r.templateId, r.path, block.startHour, block.endHour);
  }
  r.done();
  return block;
}

/** One line of the schedule: a task gets a small checkbox, filled when it is done, and a done item is written in grey. */
function drawEntry(ctx: RenderContext, item: LayoutItem, x: number, y: number, width: number): void {
  const { writer } = ctx;
  const style = item.done === true ? EVENT_TEXT_DONE : EVENT_TEXT;
  let textX = x;
  let textWidth = width;
  if (item.kind === "task") {
    const top = y + (CAP_HEIGHT_EM * style.size - CHECKBOX) / 2;
    writer.rect(x, top, CHECKBOX, CHECKBOX, item.done === true ? { fill: GREY, stroke: GREY } : { stroke: INK });
    textX += CHECKBOX + CHECKBOX_GAP;
    textWidth -= CHECKBOX + CHECKBOX_GAP;
  }
  fittedText(writer, ctx.strings.eventText(item), textX, y, textWidth, style);
}

/** The lines of a list that is capped to `rows` lines: the entries, then "+N more" when some do not fit. */
function drawCapped(ctx: RenderContext, items: readonly LayoutItem[], rows: number, x: number, top: number, width: number): void {
  const { shown, hidden } = capRows(items, rows);
  shown.forEach((item, n) => drawEntry(ctx, item, x, top + 1.5 + n * EVENT_LINE_HEIGHT, width));
  if (hidden > 0) fittedText(ctx.writer, ctx.strings.moreItems(hidden), x, top + 1.5 + shown.length * EVENT_LINE_HEIGHT, width, MORE_TEXT);
}

export function drawSchedule(block: ScheduleBlock, ctx: RenderContext, box: Box, path: string): void {
  const { writer } = ctx;
  const start = resolveHour(ctx, block.startHour, `${path}.startHour`);
  const end = resolveHour(ctx, block.endHour, `${path}.endHour`);
  checkOrder(ctx.templateId, path, start, end);

  const hours = end - start;
  const left = box.x + HOUR_GUTTER;
  const right = box.x + box.width;
  // The strip takes at most half of the box: in a low box it gets fewer lines (so that its "+N more" stays in view), and none
  // when not even one line fits.
  const stripRows = Math.max(0, Math.min(block.allDayRows, Math.floor((box.height / 2 - STRIP_PADDING) / EVENT_LINE_HEIGHT)));
  const stripHeight = allDayStripHeight(stripRows);
  const hoursTop = box.y + stripHeight;
  const rowHeight = (box.height - stripHeight) / hours;

  // Rules between hours (the first one closes the strip), and the line that separates the labels from the writing area.
  for (let i = 0; i <= hours; i++) {
    const y = hoursTop + i * rowHeight;
    writer.line(left, y, right, y, { color: RULE });
  }
  writer.line(left, box.y, left, box.y + box.height, { color: RULE });

  const items = orderDayItems(ctx.page.items);
  const timed = items.filter((item) => slotOf(item) === "timed");
  const inHours = (item: LayoutItem): boolean => {
    const hour = hourOf(item);
    return hour !== undefined && hour >= start && hour < end;
  };

  // Centred text of this size, descenders included, stays inside its row.
  const labelSize = Math.min(HOUR_TEXT.size, rowHeight * 0.75);
  const lines = Math.floor((rowHeight - 2) / EVENT_LINE_HEIGHT);

  if (stripHeight > 0) {
    // The strip holds the dates and the events without a time, then the timed items outside the hours of the schedule and,
    // when the hour rows are too low for a line, the timed items of the hours too.
    const entries = [...items.filter((item) => slotOf(item) === "allDay"), ...timed.filter((item) => !inHours(item)), ...(lines < 1 ? timed.filter(inHours) : [])];
    const label = ctx.strings.t("allDay");
    fittedText(writer, label, box.x, box.y + 1.5, HOUR_GUTTER - 4, HOUR_TEXT);
    drawCapped(ctx, entries, stripRows, left + 3, box.y, right - left - 6);
  }

  for (let i = 0; i < hours; i++) {
    const top = hoursTop + i * rowHeight;
    if (labelSize >= 4) {
      fittedText(writer, ctx.strings.hour(start + i), box.x, centredY(top, rowHeight, labelSize), HOUR_GUTTER - 4, { ...HOUR_TEXT, size: labelSize });
    }
    // Timed items of this hour, by time. A row too low for one line shows none (they are in the strip, when there is one).
    if (lines < 1) continue;
    drawCapped(
      ctx,
      timed.filter((item) => hourOf(item) === start + i),
      lines,
      left + 3,
      top,
      right - left - 6,
    );
  }
}
