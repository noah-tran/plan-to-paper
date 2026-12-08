// A labelled area that opens the day's daily note in Obsidian. Draws nothing when the link is disabled.
import { resolveText, type RenderContext } from "../context";
import type { Reader } from "../reader";
import { centredY, fittedText, GREY, LINK_HEIGHT, ROW_TEXT, RULE } from "../theme";
import type { Box } from "../types";

export interface DailyNoteLinkBlock {
  readonly type: "dailyNoteLink";
  readonly label: string;
}

export function parseDailyNoteLink(r: Reader): DailyNoteLinkBlock {
  const block: DailyNoteLinkBlock = { type: "dailyNoteLink", label: r.text("label", "{t.openDailyNote}") };
  r.done();
  return block;
}

export const dailyNoteLinkHeight = (ctx: RenderContext): number => (ctx.settings.dailyNoteLink.enabled ? LINK_HEIGHT : 0);

// With the "u" flag a valid surrogate pair is one code point, so only lone surrogates match. They cannot be
// percent-encoded and become the replacement character first. (No lookbehind: iOS before 16.4 cannot parse it.)
const LONE_SURROGATE = /[\uD800-\uDFFF]/gu;
const encode = (text: string): string => encodeURIComponent(text.replace(LONE_SURROGATE, "\uFFFD"));

/** The obsidian://open URI for a note. Percent-encoded, so it is ASCII, as the writer requires. */
export const obsidianUri = (vault: string, file: string): string => `obsidian://open?vault=${encode(vault)}&file=${encode(file)}`;

export function drawDailyNoteLink(block: DailyNoteLinkBlock, ctx: RenderContext, box: Box, path: string): void {
  const link = ctx.settings.dailyNoteLink;
  if (!link.enabled) return;
  const { writer } = ctx;
  const label = resolveText(ctx, block.label, `${path}.label`);
  writer.rect(box.x, box.y, box.width, box.height, { stroke: RULE });
  fittedText(writer, label, box.x + 8, centredY(box.y, box.height, ROW_TEXT.size), box.width - 16, { ...ROW_TEXT, color: GREY });
  writer.linkToUri(box.x, box.y, box.width, box.height, obsidianUri(link.vault, link.pathFor(ctx.page.date)), label);
}
