// Looks shared by the blocks: colours, text styles and the vertical metrics of the blocks (points).
import type { PdfWriter, Rgb, TextStyle } from "../../pdf/writer";

export const INK: Rgb = [30, 30, 30];
export const GREY: Rgb = [110, 110, 110];
export const RULE: Rgb = [190, 190, 190];

export const TITLE: TextStyle = { font: "bold", size: 15, color: INK };
export const CRUMB: TextStyle = { font: "regular", size: 8.5, color: GREY };
export const BLOCK_TITLE: TextStyle = { font: "bold", size: 9, color: INK };
export const ROW_TEXT: TextStyle = { font: "regular", size: 8.5, color: INK };
export const ROW_TEXT_DONE: TextStyle = { font: "regular", size: 8.5, color: GREY };
export const MORE_TEXT: TextStyle = { font: "regular", size: 8, color: GREY };
export const HOUR_TEXT: TextStyle = { font: "regular", size: 7, color: GREY };
export const EVENT_TEXT: TextStyle = { font: "regular", size: 7, color: INK };
export const EVENT_TEXT_DONE: TextStyle = { font: "regular", size: 7, color: GREY };

export const WHITE: Rgb = [255, 255, 255];
/** The fill of a day that has no page: outside the month or outside the range. */
export const MUTED_FILL: Rgb = [240, 240, 240];

export const DAY_NUMBER: TextStyle = { font: "bold", size: 8, color: INK };
export const DAY_NUMBER_MUTED: TextStyle = { font: "regular", size: 8, color: GREY };
export const CELL_TEXT: TextStyle = { font: "regular", size: 6.5, color: INK };
export const CELL_TEXT_DONE: TextStyle = { font: "regular", size: 6.5, color: GREY };
export const CELL_MORE: TextStyle = { font: "regular", size: 6.5, color: GREY };
export const ITEM_TEXT: TextStyle = { font: "regular", size: 8, color: INK };
export const ITEM_TEXT_DONE: TextStyle = { font: "regular", size: 8, color: GREY };
export const COLUMN_HEAD: TextStyle = { font: "bold", size: 7.5, color: GREY };
export const TAB_TEXT: TextStyle = { font: "regular", size: 7, color: INK };
export const TAB_TEXT_ACTIVE: TextStyle = { font: "bold", size: 7, color: WHITE };
export const CHIP_TEXT: TextStyle = { font: "regular", size: 8, color: INK };

export const HEADER_HEIGHT = 24;
export const BLOCK_TITLE_HEIGHT = 14;
export const CHECKLIST_ROW_HEIGHT = 17;
export const LINK_HEIGHT = 22;
export const HOUR_GUTTER = 30;
export const EVENT_LINE_HEIGHT = 8;
/** Height of one line of the excerpt of the daily note (ITEM_TEXT is 8 pt). */
export const EXCERPT_LINE_HEIGHT = 10;
/** Space between columns, and between blocks in a column. */
export const COLUMN_GAP = 12;
export const BLOCK_GAP = 8;

/** Cap height of the bundled font in em. The writer's `y` is the top of the capitals. */
export const CAP_HEIGHT_EM = 0.668;

/**
 * How far the deepest glyph of the bundled fonts reaches below the baseline, in em: the larger of Regular (250 of 1000
 * units) and Bold (251 units). A test reads both fonts and fails when this is smaller than either.
 */
export const DESCENT_EM = 0.251;

/** The `y` that centres the capitals of text of `size` in a row of `height` starting at `top`. */
export const centredY = (top: number, height: number, size: number): number => top + (height - CAP_HEIGHT_EM * size) / 2;

/** The `y` that puts the capitals of a small text on the same baseline as a larger one that starts at `top`. */
export const sameBaselineY = (top: number, bigSize: number, size: number): number => top + CAP_HEIGHT_EM * (bigSize - size);

/** Draws `text` cut to `maxWidth` with an ellipsis; draws nothing when not even the ellipsis fits. */
export function fittedText(writer: PdfWriter, text: string, x: number, y: number, maxWidth: number, style: TextStyle): void {
  const shown = writer.fit(text, maxWidth, style);
  if (shown !== "") writer.text(shown, x, y, style);
}
