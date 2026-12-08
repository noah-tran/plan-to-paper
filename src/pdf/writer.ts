// The PDF writer interface: everything a layout engine needs to draw a planner, and nothing
// about planners. It runs in Obsidian's browser runtimes, so this module has no `obsidian` import and no Node
// API: font bytes go in, PDF bytes come out. src/pdf/pdfkit-adapter.ts implements it on PDFKit.
//
// Conventions
// - Units are PDF points (1/72 inch). The origin is the top-left corner of the page; y grows downwards.
// - Colours are [red, green, blue], each 0 to 255.
// - Drawing calls act on the page that `addPage` added last. Pages are addressed by string keys.
// - Links to pages are resolved when `save` runs, so a link may name a page that is added later (forward link).
//   A key that never gets a page makes `save` throw an error that names the key.

export type Rgb = readonly [number, number, number];

/** Font bytes by font key. The writer parses each font once and embeds only the glyphs that are used (a subset). */
export type PdfFonts = Readonly<Record<string, Uint8Array>>;

export interface PageSize {
  /** Points. */
  readonly width: number;
  /** Points. */
  readonly height: number;
}

export interface PdfMetadata {
  readonly title?: string;
  readonly author?: string;
  readonly subject?: string;
  /** The program that made the content. Defaults to the neutral "PDF writer"; the library's own name is never used. */
  readonly creator?: string;
  /** The program that wrote the file. Defaults to the neutral "PDF writer". */
  readonly producer?: string;
  /** Fix it in tests for reproducible bytes. Defaults to now. */
  readonly creationDate?: Date;
  /** Document language (BCP 47). Defaults to "en-US". */
  readonly lang?: string;
}

export interface PdfWriterOptions {
  readonly fonts: PdfFonts;
  readonly metadata?: PdfMetadata;
}

export interface TextStyle {
  /** A key of the `fonts` passed to the writer. An unknown key throws an error that names it. */
  readonly font: string;
  /** Font size in points. */
  readonly size: number;
  /** Defaults to near-black. */
  readonly color?: Rgb;
}

export interface LineStyle {
  /** Defaults to light grey. */
  readonly color?: Rgb;
  /** Points. Defaults to 0.5. */
  readonly lineWidth?: number;
}

export interface RectStyle {
  /** Fill colour. No fill when absent. */
  readonly fill?: Rgb;
  /**
   * Outline colour, or `null` for no outline. With neither `fill` nor `stroke` the rectangle gets a light grey
   * outline. `fill` absent and `stroke: null` draw nothing: the call is a no-op.
   */
  readonly stroke?: Rgb | null;
  /** Points. Defaults to 0.5. */
  readonly lineWidth?: number;
}

export interface PdfWriter {
  /** Starts a new page with a unique key and makes it the page that drawing calls act on. */
  addPage(key: string, size: PageSize): void;

  /**
   * Draws one line of text with its left edge at `x`. `y` is the top of the capital letters, so the baseline is
   * `y` plus the font's cap height. Characters the font has no glyph for are replaced (see `fallbackCount`).
   */
  text(text: string, x: number, y: number, style: TextStyle): void;
  /** Width in points that `text` would take, measured after the same character replacement. */
  width(text: string, style: TextStyle): number;
  /**
   * The text itself (the very same string) when it fits in `maxWidth`, otherwise its longest prefix plus "…" that fits. The result is
   * never wider than `maxWidth`; when not even "…" fits it is the empty string.
   */
  fit(text: string, maxWidth: number, style: TextStyle): string;

  line(x1: number, y1: number, x2: number, y2: number, style?: LineStyle): void;
  rect(x: number, y: number, width: number, height: number, style?: RectStyle): void;
  /** A small filled square of side `size` (default 0.6 pt) centred on (x, y). Cheap enough for dot grids. */
  dot(x: number, y: number, size?: number, color?: Rgb): void;

  /**
   * A clickable area that jumps to the page with the given key (an explicit destination, fitted to the window).
   * `label` is the link's alternative text for readers. Throws from `save` when no page has the key.
   */
  linkToPage(x: number, y: number, width: number, height: number, pageKey: string, label: string): void;
  /** A clickable area that opens a URI. The URI must be ASCII only: percent-encode it first. */
  linkToUri(x: number, y: number, width: number, height: number, uri: string, label: string): void;

  /**
   * Adds a bookmark that jumps to a page. `level` 0 is a top-level entry; a deeper level nests under the latest
   * entry one level up, so it can be at most one deeper than the previous entry. Throws from `save` when no
   * page has the key.
   */
  outline(title: string, pageKey: string, level?: number): void;

  /** Number of characters replaced because the font has no glyph for them, across all `text` calls. */
  readonly fallbackCount: number;
  /** Distinct code points that were replaced, ascending. */
  readonly fallbackCodePoints: readonly number[];

  /**
   * Resolves links and outline entries, writes the document and returns its bytes. Call it once, last.
   * The array is a fresh one of exactly the PDF's length, so its `buffer` is the whole file. It is asynchronous
   * because a `checkpoint` may be: without one, everything runs in one go. The bytes are the same either way.
   */
  save(options?: SaveOptions): Promise<Uint8Array<ArrayBuffer>>;
}

/** What `save` has finished: `done` of `total` units of the `stage` (link annotations, then page flushes). */
export interface SaveProgress {
  readonly stage: "links" | "pages";
  readonly done: number;
  readonly total: number;
}

export interface SaveOptions {
  /**
   * Called after each unit of work: every link annotation, then every page flush. The writer knows no clock and no
   * cancel: the caller decides, and may return a promise (to let the event loop breathe) or throw (to stop; nothing is
   * written anywhere, the document is just dropped). A synchronous return costs no microtask.
   */
  readonly checkpoint?: (progress: SaveProgress) => void | Promise<void>;
}
