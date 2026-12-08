// The drawing of the preview thumbnails: the size of a thumbnail, the order in which the parts load (the plugin's, then
// pdf.js), what pdf.js is given, the thumbnails and their order, the clean-up, every way it stops (a cancel at each step, a part or pdf.js that is
// missing, a canvas that cannot be drawn on), and, where the Node build of pdf.js has a canvas to draw on, the whole thing for real:
// the real small PDF read with the real pdf.js and painted on a canvas whose pixels are looked at.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "../core/model/test/support";
import type { PageKind, PlannerRequest } from "../core/model/types";
import { testFonts } from "../pdf/test/support";
import type { PreviewPdf } from "../render/preview-pdf";
import { renderPreviewPdf } from "../render/preview-pdf";
import { createYield } from "../yield";
import {
  createPreviewRender,
  THUMB_LANDSCAPE_WIDTH,
  THUMB_PORTRAIT_WIDTH,
  thumbSize,
  type PreviewPart,
  type PreviewRenderControl,
  type PreviewRenderDeps,
} from "./preview-render";

describe("thumbSize", () => {
  it("is as wide as the figure of its orientation, times the pixel ratio, and as tall as the page's shape says", () => {
    expect(thumbSize(419.5, 595.3, 1)).toMatchObject({ pixelWidth: THUMB_PORTRAIT_WIDTH, pixelHeight: Math.round((595.3 * THUMB_PORTRAIT_WIDTH) / 419.5), landscape: false });
    expect(thumbSize(595.3, 419.5, 1)).toMatchObject({ pixelWidth: THUMB_LANDSCAPE_WIDTH, pixelHeight: Math.round((419.5 * THUMB_LANDSCAPE_WIDTH) / 595.3), landscape: true });
    expect(thumbSize(400, 400, 1).landscape).toBe(false);
    expect(thumbSize(400, 800, 1).scale).toBeCloseTo(THUMB_PORTRAIT_WIDTH / 400, 10);
  });

  it("uses the pixel ratio of the screen, from 1 up to 2: a phone with a ratio of 3 does not get nine times the pixels", () => {
    expect(thumbSize(400, 800, 2).pixelWidth).toBe(THUMB_PORTRAIT_WIDTH * 2);
    expect(thumbSize(400, 800, 3).pixelWidth).toBe(THUMB_PORTRAIT_WIDTH * 2);
    expect(thumbSize(400, 800, 1.5).pixelWidth).toBe(Math.round(THUMB_PORTRAIT_WIDTH * 1.5));
    expect(thumbSize(400, 800, 0.5).pixelWidth).toBe(THUMB_PORTRAIT_WIDTH);
    expect(thumbSize(400, 800, Number.NaN).pixelWidth).toBe(THUMB_PORTRAIT_WIDTH);
    expect(thumbSize(400, 800, 0).pixelWidth).toBe(THUMB_PORTRAIT_WIDTH);
  });

  it("is never less than one pixel tall", () => {
    expect(thumbSize(10000, 1, 1).pixelHeight).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// With stand-ins.

interface FakeCanvas {
  width: number;
  height: number;
  context: object | null;
  getContext(kind: string): object | null;
}
const fakeCanvas = (context: object | null = {}): FakeCanvas => ({
  width: 0,
  height: 0,
  context,
  getContext(kind) {
    return kind === "2d" ? this.context : null;
  },
});

interface Setup {
  readonly log: string[];
  readonly renders: { request: PlannerRequest; fonts: unknown }[];
  readonly canvases: FakeCanvas[];
  readonly paints: { canvasContext: unknown; canvas: unknown; scale: number }[];
  readonly destroyed: number[];
  readonly datas: Uint8Array[];
  readonly file: PreviewPdf;
  readonly yielder: { yields: number; closed: boolean };
  readonly deps: PreviewRenderDeps;
  readonly control: (isCancelled?: () => boolean) => PreviewRenderControl;
  readonly run: (control?: PreviewRenderControl) => ReturnType<ReturnType<typeof createPreviewRender>>;
}

/** A small PDF of 4 portrait pages of 400 by 600 points in the file's order, a fake pdf.js that "paints" nothing, and a yield that counts. */
function setup(
  options: {
    kinds?: readonly PageKind[];
    pageSize?: (page: number) => { width: number; height: number };
    loadPdfJs?: () => Promise<unknown>;
    loadPart?: () => Promise<PreviewPart>;
    paint?: (page: number) => Promise<unknown>;
    checkpoints?: number;
    getDocument?: () => Promise<unknown>;
    canvasContext?: object | null;
    pixelRatio?: number;
  } = {},
): Setup {
  const log: string[] = [];
  const renders: Setup["renders"] = [];
  const canvases: FakeCanvas[] = [];
  const paints: Setup["paints"] = [];
  const destroyed: number[] = [];
  const datas: Uint8Array[] = [];
  const yielder = { yields: 0, closed: false };
  const kinds = options.kinds ?? (["index", "month", "week", "day"] as const);
  const sizeOf = options.pageSize ?? (() => ({ width: 400, height: 600 }));
  const file: PreviewPdf = { bytes: new Uint8Array([1, 2, 3]) as Uint8Array<ArrayBuffer>, kinds };
  const fonts = { regular: new Uint8Array([9]) };
  const part: PreviewPart = {
    fonts,
    renderPreviewPdf: async (req, passedFonts, drawOptions) => {
      log.push("draw");
      renders.push({ request: req, fonts: passedFonts });
      for (let i = 0; i < (options.checkpoints ?? 0); i++) {
        const wait = drawOptions?.checkpoint?.({ phase: "draw", done: i + 1, total: options.checkpoints ?? 0 });
        if (wait !== undefined) await wait;
      }
      return file;
    },
  };
  const pdfjs = {
    getDocument: ({ data }: { data: Uint8Array }) => {
      log.push("open");
      datas.push(data);
      const doc = {
        numPages: kinds.length,
        getPage: (number: number) => {
          log.push(`page ${number}`);
          return Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({ width: sizeOf(number).width * scale, height: sizeOf(number).height * scale, scale }),
            render: (o: { canvasContext: unknown; canvas: unknown; viewport: { scale: number } }) => {
              paints.push({ canvasContext: o.canvasContext, canvas: o.canvas, scale: o.viewport.scale });
              return { promise: options.paint?.(number) ?? Promise.resolve() };
            },
            cleanup: () => log.push(`cleanup ${number}`),
          });
        },
        destroy: () => void destroyed.push(1),
      };
      return { promise: options.getDocument?.() ?? Promise.resolve(doc), destroy: () => log.push("task destroyed") };
    },
  };
  const deps: PreviewRenderDeps = {
    loadPart: options.loadPart ?? (() => (log.push("part"), Promise.resolve(part))),
    loadPdfJs: options.loadPdfJs ?? (() => (log.push("pdfjs"), Promise.resolve(pdfjs))),
    createYield: () => {
      const real = createYield();
      return {
        yieldNow: () => {
          yielder.yields++;
          return real.yieldNow();
        },
        close: () => {
          yielder.closed = true;
          real.close();
        },
      };
    },
    now: (() => {
      // Every reading of the clock is 20 ms after the last: each unit of work spends the whole slice, so each checkpoint yields.
      let t = 0;
      return () => (t += 20);
    })(),
    pixelRatio: () => options.pixelRatio ?? 1,
  };
  const control = (isCancelled: () => boolean = () => false): PreviewRenderControl => ({
    isCancelled,
    createCanvas: () => {
      const canvas = fakeCanvas(options.canvasContext === undefined ? { name: "2d context" } : options.canvasContext);
      canvases.push(canvas);
      return canvas as unknown as HTMLCanvasElement;
    },
  });
  const draw = createPreviewRender(deps);
  return { log, renders, canvases, paints, destroyed, datas, file, yielder, deps, control, run: (c = control()) => draw(request({ range: { start: "2026-12-07", end: "2026-12-13" } }), c) };
}

describe("createPreviewRender", () => {
  it("loads the plugin's part, then pdf.js, then draws the PDF, opens it and paints the pages one by one", async () => {
    const t = setup();
    await t.run();
    expect(t.log).toEqual(["part", "pdfjs", "draw", "open", "page 1", "cleanup 1", "page 2", "cleanup 2", "page 3", "cleanup 3", "page 4", "cleanup 4"]);
    expect(t.renders).toHaveLength(1);
    expect(t.renders[0]?.request.range).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(t.renders[0]?.fonts).toEqual({ regular: new Uint8Array([9]) });
  });

  it("gives each thumbnail a canvas of its size, painted with its own context at the scale that gets it there, and names its kind", async () => {
    const t = setup({ pixelRatio: 2 });
    const thumbs = await t.run();
    expect(thumbs.map((thumb) => thumb.kind)).toEqual(["index", "month", "week", "day"]);
    expect(thumbs.map((thumb) => thumb.image)).toEqual(t.canvases);
    const size = thumbSize(400, 600, 2);
    for (const canvas of t.canvases) expect([canvas.width, canvas.height]).toEqual([size.pixelWidth, size.pixelHeight]);
    expect(t.paints).toHaveLength(4);
    for (const [i, paint] of t.paints.entries()) {
      expect(paint.canvasContext).toBe(t.canvases[i]?.context);
      expect(paint.canvas).toBe(t.canvases[i]);
      expect(paint.scale).toBeCloseTo(size.scale, 10);
    }
  });

  it("sizes a landscape page by the landscape width", async () => {
    const t = setup({ pageSize: () => ({ width: 600, height: 400 }) });
    await t.run();
    const size = thumbSize(600, 400, 1);
    expect(size.landscape).toBe(true);
    for (const canvas of t.canvases) expect(canvas.width).toBe(THUMB_LANDSCAPE_WIDTH);
  });

  it("puts the thumbnails in the order of the strip, not of the file: extra pages after a week come before the day in the file", async () => {
    const t = setup({ kinds: ["index", "month", "week", "extra", "day"] });
    const thumbs = await t.run();
    expect(thumbs.map((thumb) => thumb.kind)).toEqual(["index", "month", "week", "day", "extra"]);
    // The canvas of each kind is the one painted for its page of the file: the extra page is page 4 of the file.
    expect(thumbs[4]?.image).toBe(t.canvases[3]);
    expect(thumbs[3]?.image).toBe(t.canvases[4]);
  });

  it("gives pdf.js its own copy of the bytes, so that the file stays whole when pdf.js empties what it is given", async () => {
    const t = setup();
    await t.run();
    expect(t.datas).toHaveLength(1);
    expect([...(t.datas[0] ?? [])]).toEqual([1, 2, 3]);
    // pdf.js takes over the buffer it is given (it may detach it), so it is given a copy, not the file's own bytes.
    expect(t.datas[0]).not.toBe(t.file.bytes);
    expect([...t.file.bytes]).toEqual([1, 2, 3]);
  });

  it("destroys the document when the drawing is done", async () => {
    const t = setup();
    await t.run();
    expect(t.destroyed).toHaveLength(1);
  });

  it("destroys the document and rejects when a page cannot be painted", async () => {
    const t = setup({ paint: (page) => (page === 3 ? Promise.reject(new Error("paint failed")) : Promise.resolve()) });
    await expect(t.run()).rejects.toThrow("paint failed");
    expect(t.destroyed).toHaveLength(1);
    expect(t.log).not.toContain("page 4");
  });

  it("destroys the loading task and rejects when pdf.js cannot open the file", async () => {
    const t = setup({ getDocument: () => Promise.reject(new Error("invalid pdf")) });
    await expect(t.run()).rejects.toThrow("invalid pdf");
    expect(t.log).toContain("task destroyed");
  });

  it("rejects when a canvas has no 2d context, and cleans up", async () => {
    const t = setup({ canvasContext: null });
    await expect(t.run()).rejects.toThrow();
    expect(t.paints).toHaveLength(0);
    expect(t.destroyed).toHaveLength(1);
  });

  it("rejects, and draws nothing, when the plugin's part cannot be loaded; pdf.js is not asked for", async () => {
    const t = setup({ loadPart: () => Promise.reject(new Error("chunk failed")) });
    await expect(t.run()).rejects.toThrow("chunk failed");
    expect(t.log).toEqual([]);
  });

  it("rejects when pdf.js cannot be loaded, before any page is drawn", async () => {
    const t = setup({ loadPdfJs: () => Promise.reject(new Error("no pdf.js")) });
    await expect(t.run()).rejects.toThrow("no pdf.js");
    expect(t.renders).toHaveLength(0);
  });

  it("rejects when what is loaded is not pdf.js: nothing, or an object without getDocument", async () => {
    for (const loaded of [undefined, null, {}, { getDocument: 1 }, "pdfjs"]) {
      const t = setup({ loadPdfJs: () => Promise.resolve(loaded) });
      await expect(t.run()).rejects.toThrow();
      expect(t.renders).toHaveLength(0);
    }
  });

  it("rejects when loadPdfJs throws before it returns a promise (the Obsidian API of an older app has none)", async () => {
    const t = setup({
      loadPdfJs: () => {
        throw new TypeError("loadPdfJs is not a function");
      },
    });
    await expect(t.run()).rejects.toThrow(TypeError);
  });

  describe("a cancel", () => {
    it("after the plugin's part loaded: pdf.js is not asked for", async () => {
      const t = setup();
      let cancelled = false;
      const deps = { ...t.deps, loadPart: async () => (cancelled = true, await t.deps.loadPart()) };
      await expect(createPreviewRender(deps)(request(), t.control(() => cancelled))).rejects.toThrow();
      expect(t.log).toEqual(["part"]);
    });

    it("after pdf.js loaded: the PDF is not drawn", async () => {
      const t = setup();
      let cancelled = false;
      const deps = { ...t.deps, loadPdfJs: async () => (cancelled = true, await t.deps.loadPdfJs()) };
      await expect(createPreviewRender(deps)(request(), t.control(() => cancelled))).rejects.toThrow();
      expect(t.renders).toHaveLength(0);
    });

    it("while the PDF is drawn: the drawing stops at its next unit, pdf.js is not given the file, and the yield is closed", async () => {
      const t = setup({ checkpoints: 5 });
      let cancelled = false;
      // The checkpoint polls `isCancelled` at every unit; the third poll finds the cancel.
      let polls = 0;
      const control = t.control(() => (++polls > 3 ? (cancelled = true) : false));
      await expect(t.run(control)).rejects.toThrow();
      expect(cancelled).toBe(true);
      expect(t.log).not.toContain("open");
      expect(t.yielder.closed).toBe(true);
    });

    it("after a page was fetched and before it is painted: it is not painted, and the document is destroyed", async () => {
      const t = setup();
      // True from the moment page 2 has been fetched: page 1 was painted, page 2 is not.
      await expect(t.run(t.control(() => t.log.includes("page 2")))).rejects.toThrow();
      expect(t.paints).toHaveLength(1);
      expect(t.canvases).toHaveLength(1);
      expect(t.destroyed).toHaveLength(1);
    });

    it("after a page was painted: the result is dropped (it rejects) and the document is destroyed", async () => {
      let cancelled = false;
      const t = setup({
        kinds: ["index"],
        paint: () => {
          cancelled = true;
          return Promise.resolve();
        },
      });
      await expect(t.run(t.control(() => cancelled))).rejects.toThrow();
      expect(t.destroyed).toHaveLength(1);
    });
  });

  it("gives the event loop a turn while the PDF is drawn, and closes its channel however it ends", async () => {
    const t = setup({ checkpoints: 4 });
    await t.run();
    // Every checkpoint spends the slice, so each one yields (the first by the pacer's rule: at its first unit the slice already holds 20 ms).
    expect(t.yielder.yields).toBeGreaterThanOrEqual(3);
    expect(t.yielder.closed).toBe(true);

    const failed = setup({ getDocument: () => Promise.reject(new Error("invalid pdf")) });
    await expect(failed.run()).rejects.toThrow();
    expect(failed.yielder.closed).toBe(true);
  });

  it("does not close a yield that it did not make: with no pdf.js there is none", async () => {
    const t = setup({ loadPdfJs: () => Promise.reject(new Error("no pdf.js")) });
    await expect(t.run()).rejects.toThrow();
    expect(t.yielder.closed).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// For real, where the Node build of pdf.js has a canvas to paint on (an optional dependency of pdfjs-dist, not of the plugin).

interface NapiCanvas {
  readonly width: number;
  readonly height: number;
  getContext(kind: "2d"): { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } };
}
const napiName = "@napi-rs/canvas";
const napi = (await import(/* @vite-ignore */ napiName).catch(() => undefined)) as { createCanvas(width: number, height: number): NapiCanvas } | undefined;

/** The number of pixels of the canvas that are not white (a page of white paper with something drawn on it). */
function inked(canvas: NapiCanvas): number {
  const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if ((data[i] ?? 255) < 250 || (data[i + 1] ?? 255) < 250 || (data[i + 2] ?? 255) < 250) count++;
  return count;
}

describe.skipIf(napi === undefined)("with the real pdf.js and a real canvas", () => {
  // pdf.js paints through `window.requestAnimationFrame` when it sees a `window`, and the stand-in of test/setup.ts has none: here Node has no window, as before.
  beforeEach(() => vi.unstubAllGlobals());

  const realDeps = async (): Promise<PreviewRenderDeps> => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    return {
      loadPart: () => Promise.resolve({ renderPreviewPdf, fonts: testFonts() }),
      // The legacy build, as the plugin's smoke test uses; its fake worker runs on the main thread.
      loadPdfJs: () => Promise.resolve(pdfjs),
      createYield,
      now: () => performance.now(),
      pixelRatio: () => 1,
    };
  };
  const control = (): PreviewRenderControl => ({
    isCancelled: () => false,
    createCanvas: () => {
      const canvas = napi?.createCanvas(1, 1);
      if (canvas === undefined) throw new Error("no canvas");
      return canvas as unknown as HTMLCanvasElement;
    },
  });

  it("paints the first page of each kind: a canvas of the right shape for each, with ink on it, and a different one for each kind", async () => {
    const draw = createPreviewRender(await realDeps());
    const choices = request({ range: { start: "2026-12-07", end: "2026-12-13" }, extraPages: { kind: "grid", after: "week", count: 2 } });
    const thumbs = await draw(choices, control());
    expect(thumbs.map((thumb) => thumb.kind)).toEqual(["index", "month", "week", "day", "extra"]);
    const sizes = new Set<string>();
    for (const thumb of thumbs) {
      const canvas = thumb.image as unknown as NapiCanvas;
      expect(canvas.width, thumb.kind).toBe(THUMB_PORTRAIT_WIDTH);
      // A5 is 148 by 210 mm.
      expect(canvas.height, thumb.kind).toBe(Math.round((THUMB_PORTRAIT_WIDTH * 210) / 148));
      expect(inked(canvas), `${thumb.kind} has ink`).toBeGreaterThan(200);
      sizes.add(String(inked(canvas)));
    }
    // The pages are not the same page five times.
    expect(sizes.size).toBeGreaterThanOrEqual(4);
  });

  it("paints landscape pages at the landscape width", async () => {
    const draw = createPreviewRender(await realDeps());
    const choices = request({ range: { start: "2026-12-07", end: "2026-12-07" }, orientation: "landscape", profile: "a4" });
    const thumbs = await draw(choices, control());
    expect(thumbs).toHaveLength(4);
    for (const thumb of thumbs) {
      const canvas = thumb.image as unknown as NapiCanvas;
      expect(canvas.width).toBe(THUMB_LANDSCAPE_WIDTH);
      expect(canvas.height).toBeLessThan(canvas.width);
    }
  });
});
