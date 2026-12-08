// The planner PDF: the model of a request, drawn page by page through the PDF writer, and saved. Loaded on first use (main.ts
// reaches it only through `import()`), so PDFKit's setup and the font bytes stay out of Obsidian's startup. No Obsidian import,
// no Node API. It lives in src/render/, not in src/pdf/: the PDF writer there knows nothing about planners, and this
// is the one place that joins the planner model and layout to it.
import { strings } from "../core/i18n";
import { drawPlannerPages } from "../core/layout/planner";
import { buildPlanner } from "../core/model/builder";
import type { PlannerContent, PlannerRequest } from "../core/model/types";
import { getProfile } from "../core/profiles";
import { createPdfWriter } from "../pdf/pdfkit-adapter";
import type { PdfFonts } from "../pdf/writer";

const PRODUCER = "Plan to Paper";

export interface RenderedPlanner {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** The number of pages of the file. */
  readonly pages: number;
  /** The characters that the font has none for and that were drawn as a fallback character: how many, and which (distinct, ascending). */
  readonly fallbacks: { readonly count: number; readonly codePoints: readonly number[] };
}

/**
 * What `renderPlannerPdf` has finished: `done` of `total` units of a phase. `prepare` is 1 of 1 (the model is built), `draw`
 * counts the pages drawn, `save` counts the pages flushed (0 while the links are being annotated); `total` is the page count.
 */
export interface RenderStep {
  readonly phase: "prepare" | "draw" | "save";
  readonly done: number;
  readonly total: number;
}

export interface RenderOptions {
  /** The creation date of the file; fix it in tests for reproducible bytes. */
  readonly now?: Date;
  /** What the vault gave (prefilled mode): the items and the excerpts. Absent: a blank planner. */
  readonly content?: PlannerContent;
  /**
   * Called after each unit of work (see `RenderStep`). It may return a promise, which is awaited, to let the event loop breathe,
   * or throw, to stop: the writer is dropped and nothing is returned. A synchronous return costs no microtask. Without it the
   * render runs straight through. The bytes are the same either way.
   */
  readonly checkpoint?: (step: RenderStep) => void | Promise<void>;
}

/**
 * Builds the planner of the request and draws all of it. Throws a `PlannerError` for a request that the model refuses (a bad
 * range or extra page count) and an `Error` for an unknown page profile; the dialog checks both first. `options.content` puts
 * the items and excerpts of the vault on the pages (the time rule has been applied to them: src/vault/placement.ts); without it
 * the planner is blank. `options.now` is the creation date of the file; fix it in tests for reproducible bytes.
 */
export async function renderPlannerPdf(request: PlannerRequest, fonts: PdfFonts, options: RenderOptions = {}): Promise<RenderedPlanner> {
  const { now, content, checkpoint } = options;
  const model = content === undefined ? buildPlanner(request) : buildPlanner(request, content.items, content.excerpts);
  const profile = getProfile(request.profile);
  const title = strings(request.locale).ui("pdfTitle", { start: request.range.start, end: request.range.end });
  const writer = createPdfWriter({
    fonts,
    metadata: { title, creator: PRODUCER, producer: PRODUCER, ...(now !== undefined && { creationDate: now }) },
  });
  const total = model.pages.length;
  // A synchronous checkpoint (or none) costs no microtask: only a returned promise is awaited.
  const prepared = checkpoint?.({ phase: "prepare", done: 1, total: 1 });
  if (prepared !== undefined) await prepared;
  for (const done of drawPlannerPages(writer, model, profile)) {
    const drawn = checkpoint?.({ phase: "draw", done, total });
    if (drawn !== undefined) await drawn;
  }
  const bytes = await writer.save(
    checkpoint === undefined
      ? undefined
      : {
          // The links are annotated first, with no page flushed yet (done 0); then the pages are flushed one by one.
          checkpoint: (progress) => checkpoint({ phase: "save", done: progress.stage === "pages" ? progress.done : 0, total }),
        },
  );
  return { bytes, pages: total, fallbacks: { count: writer.fallbackCount, codePoints: writer.fallbackCodePoints } };
}
