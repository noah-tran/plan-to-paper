// The drawing of the preview strip's thumbnails: the small PDF of src/render/preview-pdf.ts, read with the
// pdf.js that Obsidian itself uses (`loadPdfJs()`, passed in) and painted on one small canvas for each page. The canvases are for the
// dialog's screen only; nothing that is drawn here goes into the planner file, whose pages stay vector graphics.
// No Obsidian import and no global: the loader of the PDF part, `loadPdfJs`, the clock, the yield and the way to make a canvas come in,
// so the drawing is unit tested with stand-ins and the bundle smoke test sees it fail cleanly where there is no pdf.js.
import { createPacer } from "../core/pace";
import { PREVIEW_KINDS } from "../core/model/preview";
import type { PageKind, PlannerRequest } from "../core/model/types";
import type { PdfFonts } from "../pdf/writer";
import type { PreviewPdf, PreviewOptions } from "../render/preview-pdf";
import type { Yield } from "../yield";
import type { PreviewControl, PreviewThumb } from "./preview";

/** The width of a thumbnail on screen, in CSS pixels, for a portrait page and for a landscape one. styles.css gives the figures the same widths. */
export const THUMB_PORTRAIT_WIDTH = 144;
export const THUMB_LANDSCAPE_WIDTH = 200;
/** The work budget between two yields while the PDF is drawn, in milliseconds: one frame at 60 Hz (as `SLICE_MS` of src/generate.ts). */
const SLICE_MS = 16;
/** A canvas is never given more than this many device pixels for one CSS pixel: a phone with a ratio of 3 does not need three times the pixels for a thumbnail. */
const MAX_PIXEL_RATIO = 2;

// The part of pdf.js that is used. Obsidian hands over `any`: this is what we rely on, so that a version that lacks it fails in one place.
interface PdfJsViewport {
  readonly width: number;
  readonly height: number;
}
interface PdfJsRenderTask {
  readonly promise: Promise<unknown>;
  cancel?(): void;
}
interface PdfJsPage {
  getViewport(options: { scale: number }): PdfJsViewport;
  render(options: { canvasContext: CanvasRenderingContext2D; canvas: HTMLCanvasElement; viewport: PdfJsViewport }): PdfJsRenderTask;
  cleanup?(): void;
}
interface PdfJsDocument {
  readonly numPages: number;
  getPage(number: number): Promise<PdfJsPage>;
  destroy?(): Promise<void> | void;
}
export interface PdfJsLib {
  getDocument(source: { data: Uint8Array }): { readonly promise: Promise<PdfJsDocument>; destroy?(): Promise<void> | void };
}

/** The PDF part of the plugin, as the preview needs it: the drawing of the small PDF and the font bytes that the planner uses. */
export interface PreviewPart {
  readonly renderPreviewPdf: (request: PlannerRequest, fonts: PdfFonts, options?: PreviewOptions) => Promise<PreviewPdf>;
  readonly fonts: PdfFonts;
}

export interface PreviewRenderDeps {
  /** Loads the PDF part (once; the plugin keeps it). A rejection is a failure of the preview, not of generating. */
  readonly loadPart: () => Promise<PreviewPart>;
  /** `loadPdfJs()` of the Obsidian API. */
  readonly loadPdfJs: () => Promise<unknown>;
  /** One yield for one drawing, closed when the drawing ends (`createYield` of src/yield.ts). */
  readonly createYield: () => Yield;
  readonly now: () => number;
  /** Device pixels for one CSS pixel on the screen of the dialog. */
  readonly pixelRatio: () => number;
}

/** What the dialog adds to the control of the controller: where a canvas comes from (the document of the dialog, which is not always the main window's). */
export interface PreviewRenderControl extends PreviewControl {
  readonly createCanvas: () => HTMLCanvasElement;
}

/** A stop that the drawing was asked for (the controller drops it) and the two failures that need no words: they only hide the strip. Plain errors with a code, so that nothing needs to know a class. */
const stopped = (): Error => new Error("preview-cancelled");

function asPdfJs(lib: unknown): PdfJsLib {
  if (typeof lib !== "object" || lib === null || typeof (lib as { getDocument?: unknown }).getDocument !== "function") {
    throw new Error("preview-no-pdfjs");
  }
  return lib as PdfJsLib;
}

/**
 * The size of the canvas for a page of `width` by `height` points: the CSS width of its orientation, times the pixel ratio (at most
 * `MAX_PIXEL_RATIO`), and the scale that gets pdf.js there. `landscape` tells the figure which width it has.
 */
export function thumbSize(width: number, height: number, pixelRatio: number): { scale: number; pixelWidth: number; pixelHeight: number; landscape: boolean } {
  const landscape = width > height;
  const ratio = Math.min(Math.max(Number.isFinite(pixelRatio) ? pixelRatio : 1, 1), MAX_PIXEL_RATIO);
  const pixelWidth = Math.round((landscape ? THUMB_LANDSCAPE_WIDTH : THUMB_PORTRAIT_WIDTH) * ratio);
  const scale = pixelWidth / width;
  return { scale, pixelWidth, pixelHeight: Math.max(1, Math.round(height * scale)), landscape };
}

/** Runs a clean-up whose failure, synchronous or not, is of no interest. */
function quietly(cleanup: () => Promise<void> | void): void {
  try {
    void Promise.resolve(cleanup()).catch(() => undefined);
  } catch {
    // nothing to do
  }
}

/** The function that the dialog's controller calls to draw the thumbnails of a request: the small PDF, then each page on a canvas. */
export function createPreviewRender(deps: PreviewRenderDeps): (request: PlannerRequest, control: PreviewRenderControl) => Promise<readonly PreviewThumb<HTMLCanvasElement>[]> {
  return async (request, control) => {
    const stopIfCancelled = (): void => {
      if (control.isCancelled()) throw stopped();
    };
    const part = await deps.loadPart();
    stopIfCancelled();
    // pdf.js comes second: a failure to load the plugin's own part says more than one of pdf.js, and Obsidian loads pdf.js only when it is asked.
    const pdfjs = asPdfJs(await deps.loadPdfJs());
    stopIfCancelled();

    const yielder = deps.createYield();
    try {
      const pacer = createPacer({
        now: deps.now,
        yieldNow: () => yielder.yieldNow(),
        sliceMs: SLICE_MS,
        isCancelled: control.isCancelled,
        onProgress: () => undefined,
      });
      const file = await part.renderPreviewPdf(request, part.fonts, { checkpoint: pacer.checkpoint });
      stopIfCancelled();

      // pdf.js hands the bytes to its worker, which empties them: it gets its own copy.
      const task = pdfjs.getDocument({ data: file.bytes.slice() });
      let doc: PdfJsDocument;
      try {
        doc = await task.promise;
      } catch (error) {
        quietly(() => task.destroy?.());
        throw error;
      }
      try {
        const thumbs: PreviewThumb<HTMLCanvasElement>[] = [];
        const kinds: readonly PageKind[] = file.kinds;
        for (let index = 0; index < kinds.length; index++) {
          stopIfCancelled();
          const page = await doc.getPage(index + 1);
          stopIfCancelled();
          const natural = page.getViewport({ scale: 1 });
          const size = thumbSize(natural.width, natural.height, deps.pixelRatio());
          const canvas = control.createCanvas();
          canvas.width = size.pixelWidth;
          canvas.height = size.pixelHeight;
          const context = canvas.getContext("2d");
          if (context === null) throw new Error("preview-no-canvas");
          const painting = page.render({ canvasContext: context, canvas, viewport: page.getViewport({ scale: size.scale }) });
          await painting.promise;
          stopIfCancelled();
          page.cleanup?.();
          thumbs.push({ kind: kinds[index] as PageKind, image: canvas });
        }
        // The strip has a fixed order, the placeholders' (contents, month, week, day, extra); the file's is the planner's, which puts the extra pages that go after a week before the days.
        return thumbs.sort((a, b) => PREVIEW_KINDS.indexOf(a.kind) - PREVIEW_KINDS.indexOf(b.kind));
      } finally {
        // Frees the document and its worker whatever happened; a failure here is of no interest.
        quietly(() => doc.destroy?.());
      }
    } finally {
      yielder.close();
    }
  };
}
