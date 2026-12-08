// The PDF behind the preview strip of the create dialog: the first page of each kind of the planner that the
// choices make, drawn by the same code as the planner itself (`drawPlannerPages`, here restricted to those pages), in a small PDF of its
// own that the dialog reads with pdf.js and shows as thumbnails. Loaded on first use (main.ts reaches it only through `import()`), like
// planner-pdf.ts, so none of it is part of Obsidian's startup. No Obsidian import, no Node API. Nothing of the generated planner depends on it.
import { strings } from "../core/i18n";
import { drawPlannerPages } from "../core/layout/planner";
import { buildPlanner } from "../core/model/builder";
import { previewPages, previewRequest } from "../core/model/preview";
import type { PageKind, PlannerRequest } from "../core/model/types";
import { getProfile } from "../core/profiles";
import { createPdfWriter } from "../pdf/pdfkit-adapter";
import type { PdfFonts, PdfWriter } from "../pdf/writer";
import type { RenderStep } from "./planner-pdf";

const PRODUCER = "Plan to Paper";

export interface PreviewPdf {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** The kind of each page of the file, in the file's order (the planner's: extra pages that go after a week come before its days), so page 1 is `kinds[0]`. */
  readonly kinds: readonly PageKind[];
}

export interface PreviewOptions {
  /** The creation date of the file; fix it in tests for reproducible bytes. */
  readonly now?: Date;
  /** As in `RenderOptions` of planner-pdf.ts: called after each unit of work, may return a promise (to yield) or throw (to stop). */
  readonly checkpoint?: (step: RenderStep) => void | Promise<void>;
}

/**
 * The same writer with the links left out. The tabs and buttons of a page link to pages that the preview file does not have, and the
 * writer refuses a link to a page that is not there; a link cannot be seen on a thumbnail anyway.
 */
function withoutLinks(writer: PdfWriter): PdfWriter {
  return {
    addPage: (key, size) => writer.addPage(key, size),
    text: (text, x, y, style) => writer.text(text, x, y, style),
    width: (text, style) => writer.width(text, style),
    fit: (text, maxWidth, style) => writer.fit(text, maxWidth, style),
    line: (x1, y1, x2, y2, style) => writer.line(x1, y1, x2, y2, style),
    rect: (x, y, width, height, style) => writer.rect(x, y, width, height, style),
    dot: (x, y, size, color) => writer.dot(x, y, size, color),
    linkToPage: () => undefined,
    linkToUri: () => undefined,
    outline: () => undefined,
    get fallbackCount() {
      return writer.fallbackCount;
    },
    get fallbackCodePoints() {
      return writer.fallbackCodePoints;
    },
    save: (options) => writer.save(options),
  };
}

/**
 * Builds the planner of the request as a preview (`previewRequest`: blank, at most one extra page) and draws only the first page of each
 * kind (`previewPages`). Throws a `PlannerError` for a request that the model refuses, like `renderPlannerPdf`; the dialog only asks for
 * choices that `checkForm` accepted. The checkpoint can pace the work and stop it, as in `renderPlannerPdf`.
 */
export async function renderPreviewPdf(request: PlannerRequest, fonts: PdfFonts, options: PreviewOptions = {}): Promise<PreviewPdf> {
  const { now, checkpoint } = options;
  const small = previewRequest(request);
  const model = buildPlanner(small);
  const pages = previewPages(model);
  const only = new Set(pages.map((page) => page.key));
  const profile = getProfile(small.profile);
  const title = strings(small.locale).ui("pdfTitle", { start: small.range.start, end: small.range.end });
  const writer = createPdfWriter({
    fonts,
    metadata: { title, creator: PRODUCER, producer: PRODUCER, ...(now !== undefined && { creationDate: now }) },
  });
  const total = pages.length;
  const prepared = checkpoint?.({ phase: "prepare", done: 1, total: 1 });
  if (prepared !== undefined) await prepared;
  for (const done of drawPlannerPages(withoutLinks(writer), model, profile, undefined, undefined, only)) {
    const drawn = checkpoint?.({ phase: "draw", done, total });
    if (drawn !== undefined) await drawn;
  }
  const bytes = await writer.save(
    checkpoint === undefined
      ? undefined
      : { checkpoint: (progress) => checkpoint({ phase: "save", done: progress.stage === "pages" ? progress.done : 0, total }) },
  );
  // The file holds the pages in the model's order, which is not that of `previewPages` when the extra pages go after each week.
  return { bytes, kinds: [...pages].sort((a, b) => a.index - b.index).map((page) => page.kind) };
}
