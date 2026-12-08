// PDFKit implementation of the PdfWriter interface (src/pdf/writer.ts). Runs in Obsidian's browser runtimes:
// no Obsidian import and no Node API. Fonts come in as bytes; the PDF goes out as bytes.
//
// Decisions
// - Pages are buffered (bufferPages), so a link or bookmark can name a page that is added later. Page links and
//   bookmarks are collected while drawing and written by `save`, once every page key is known.
// - Internal links use an explicit destination [page /Fit]; there are no named destinations.
// - Pages may differ in size. PDFKit keeps the last added page's coordinate transform after `switchToPage`
//   (a PDFKit pitfall), so `save` restores the transform of the page it switches to before adding a link rectangle.
// - Glyph fallback asks the parsed fontkit font whether it has a glyph (src/pdf/glyph-fallback.ts).
// - Output is collected straight from the document's `push` (see createDocument), not through its stream: the browser
//   build's stream drains its chunks with Array.shift(), which takes about 170 ms for an A5 year and grows quadratically.
// - A finished page is compacted to one chunk, so a buffered page does not keep every drawing operation alive as its own
//   small array (147 MB of heap for an A5 year, about 7 MB compacted). `save` also flushes the pages one at a time, so a
//   caller can yield between them (SaveOptions.checkpoint). Both need PDFKit internals that the public API does not offer;
//   they sit behind ONE shape check (`internalsOf`). If a PDFKit upgrade changes the shape, the writer drops compaction and
//   flushes with the public `flushPages()`: the same bytes, only one long step. A test asserts that the fast path is taken.
import { create as openFont, type Font } from "fontkit";
import PDFDocument, { type DocumentOptions, type PdfOutline, type PdfRef } from "pdfkit";
import { sanitize, toCodePoints } from "./glyph-fallback";
import type { LineStyle, PageSize, PdfWriter, PdfWriterOptions, RectStyle, Rgb, SaveOptions, TextStyle } from "./writer";

// Neutral: this writer is shared with other plugins, so it carries no plugin name. Callers pass their own.
// PDFKit would write its own name ("PDFKit") when a value is missing, so a value is always set.
const DEFAULT_PRODUCER = "PDF writer";
const DEFAULT_LANG = "en-US";
const INK: Rgb = [26, 26, 26];
const HAIRLINE: Rgb = [209, 209, 209];
const DOT_COLOR: Rgb = [140, 140, 140];
const DEFAULT_LINE_WIDTH = 0.5;
const DEFAULT_DOT_SIZE = 0.6;
const ELLIPSIS = "…";
const COMBINING_MARK = /^\p{M}$/u;

/** PDFKit writes a JS string as a PDF name (/x) but a String object as a PDF text string (x). */
const pdfText = (value: string): object => new String(value);

function finite(what: string, ...values: number[]): void {
  for (const value of values) {
    if (!Number.isFinite(value)) throw new RangeError(`${what} must be a finite number, got ${value}`);
  }
}

/**
 * Switches for tests; the plugin never sets them. They force the paths a different PDFKit would take, so a test can show
 * that every path gives the same bytes.
 */
export interface PdfKitTuning {
  /** `false`: ignore the PDFKit internals (no compaction, public `flushPages()`), as if the shape check had failed. */
  readonly internals?: boolean;
  /** `false`: use the internals but do not compact pages. */
  readonly compact?: boolean;
}

/** The part of a PDFKit page that the fast path touches. */
interface InternalPage {
  content: { buffer: Uint8Array[] };
  end(): void;
}

/** The part of a PDFKit document that the fast path touches. No other code in the plugin uses these names. */
interface InternalDocument {
  _pageBuffer: InternalPage[];
  _pageBufferStart: number;
  page: InternalPage | null;
  endPageMarkings(page: InternalPage): unknown;
}

/**
 * The one place that decides whether PDFKit looks the way 0.21.0 does: a buffer of pages, a counter of flushed pages,
 * `endPageMarkings`, and pages that keep their drawing in `content.buffer` (an array) and have `end`. Returns the document
 * typed with those internals, or `undefined` when anything differs. It needs a first page to look at.
 */
export function internalsOf(doc: unknown): InternalDocument | undefined {
  if (typeof doc !== "object" || doc === null) return undefined;
  const d = doc as Partial<InternalDocument>;
  if (!Array.isArray(d._pageBuffer) || typeof d._pageBufferStart !== "number" || typeof d.endPageMarkings !== "function") return undefined;
  const page = (d._pageBuffer as (Partial<InternalPage> | undefined)[])[0];
  if (page === undefined || typeof page.end !== "function" || !Array.isArray(page.content?.buffer)) return undefined;
  return d as InternalDocument;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Where a document's output goes. It lives in a closure, never in a field of the document class (see createDocument). */
interface OutputSink {
  readonly chunks: Uint8Array[];
  ended: boolean;
  onEnd: (() => void) | undefined;
}

/**
 * A PDFKit document that collects its own output. PDFKit hands every piece of output to `push`, also from its own
 * constructor (the file header). The sink must therefore exist before `super()` runs: it is a variable of this closure and
 * not a field of the class, because a field initialiser runs after `super()` and would drop the header.
 */
function createDocument(options: DocumentOptions, sink: OutputSink): PDFDocument {
  class CollectingDocument extends PDFDocument {
    override push(chunk: Uint8Array | null): boolean {
      if (chunk === null) {
        sink.ended = true;
        sink.onEnd?.();
      } else {
        sink.chunks.push(chunk);
      }
      return true;
    }
  }
  return new CollectingDocument(options);
}

interface PageRecord {
  readonly key: string;
  readonly index: number;
  readonly ref: PdfRef;
  readonly width: number;
  readonly height: number;
}

interface PendingPageLink {
  readonly from: PageRecord;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly toKey: string;
  readonly label: string;
}

interface PendingOutline {
  readonly title: string;
  readonly pageKey: string;
  readonly level: number;
}

class PdfKitWriter implements PdfWriter {
  private readonly doc: PDFDocument;
  private readonly fonts = new Map<string, Font>();
  private readonly pages = new Map<string, PageRecord>();
  private readonly pageLinks: PendingPageLink[] = [];
  private readonly outlineEntries: PendingOutline[] = [];
  private readonly fallbacks = new Map<number, number>();
  private fallbackTotal = 0;
  private current: PageRecord | undefined;
  private lastOutlineLevel = -1;
  private saved = false;
  private readonly sink: OutputSink = { chunks: [], ended: false, onEnd: undefined };
  /** `null`: not looked at yet (that needs a first page). `undefined`: the shape check failed or was switched off. */
  private internals: InternalDocument | undefined | null = null;

  constructor(
    options: PdfWriterOptions,
    private readonly tuning: PdfKitTuning = {},
  ) {
    const meta = options.metadata ?? {};
    // Keys with no value are left out: PDFKit would write them as empty entries.
    const info = {
      Creator: meta.creator ?? DEFAULT_PRODUCER,
      Producer: meta.producer ?? DEFAULT_PRODUCER,
      CreationDate: meta.creationDate ?? new Date(),
      ...(meta.title !== undefined && { Title: meta.title }),
      ...(meta.author !== undefined && { Author: meta.author }),
      ...(meta.subject !== undefined && { Subject: meta.subject }),
    };

    this.doc = createDocument(
      {
        pdfVersion: "1.4", // /Lang and DisplayDocTitle are PDF 1.4 features; PDFKit defaults to 1.3
        autoFirstPage: false,
        bufferPages: true, // pages stay open, so a link can be added once its target page exists
        compress: true,
        font: null, // the browser build has no standard fonts registered; skip the Helvetica default
        lang: meta.lang ?? DEFAULT_LANG,
        displayTitle: meta.title !== undefined,
        info,
      },
      this.sink,
    );

    const keys = Object.keys(options.fonts);
    if (keys.length === 0) throw new Error("PdfWriter needs at least one font");
    for (const key of keys) {
      // Parse each font once; PDFKit accepts the parsed font and embeds a subset of the used glyphs.
      const font = openFont(options.fonts[key] as Uint8Array);
      this.fonts.set(key, font);
      this.doc.registerFont(key, font);
    }
  }

  get fallbackCount(): number {
    return this.fallbackTotal;
  }

  get fallbackCodePoints(): readonly number[] {
    return [...this.fallbacks.keys()].sort((a, b) => a - b);
  }

  addPage(key: string, size: PageSize): void {
    this.assertOpen();
    if (key === "") throw new Error("addPage: the page key must not be empty");
    if (this.pages.has(key)) throw new Error(`addPage: the page key "${key}" is already used`);
    finite("addPage width", size.width);
    finite("addPage height", size.height);
    if (size.width <= 0 || size.height <= 0) throw new RangeError(`addPage: invalid page size ${size.width} x ${size.height}`);
    this.compactCurrentPage(); // the page that is now finished (a later write to it would still be correct)
    this.doc.addPage({ size: [size.width, size.height], margin: 0 });
    this.current = { key, index: this.pages.size, ref: this.doc.page.dictionary, width: size.width, height: size.height };
    this.pages.set(key, this.current);
  }

  text(text: string, x: number, y: number, style: TextStyle): void {
    this.requirePage("text");
    finite("text x", x);
    finite("text y", y);
    const font = this.fontOf(style.font);
    const { text: drawn, replaced } = sanitize(text, (cp) => font.hasGlyphForCodePoint(cp));
    for (const cp of replaced) {
      this.fallbackTotal++;
      this.fallbacks.set(cp, (this.fallbacks.get(cp) ?? 0) + 1);
    }
    if (drawn === "") return;
    // PDFKit places text by the top of the line box (the font's ascender); the baseline is one ascender below it.
    // `y` is the top of the capitals, so the baseline is y + capHeight.
    const lineTop = y + ((font.capHeight - font.ascent) / font.unitsPerEm) * style.size;
    this.useFont(style).fillColor(style.color ?? INK).text(drawn, x, lineTop, { lineBreak: false });
  }

  width(text: string, style: TextStyle): number {
    const font = this.fontOf(style.font);
    const { text: drawn } = sanitize(text, (cp) => font.hasGlyphForCodePoint(cp));
    return drawn === "" ? 0 : this.useFont(style).widthOfString(drawn);
  }

  fit(text: string, maxWidth: number, style: TextStyle): string {
    if (this.width(text, style) <= maxWidth) return text; // the caller's own string, not its normalised form
    const chars = toCodePoints(text);
    const withEllipsis = (count: number): string => chars.slice(0, count).join("").trimEnd() + ELLIPSIS;
    // Longest prefix that fits together with the ellipsis. Width grows with the prefix (kerning can bend that by a
    // hair), so the search is followed by a check that steps back until the result really fits.
    let low = 0;
    let high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (this.width(withEllipsis(mid), style) <= maxWidth) low = mid;
      else high = mid - 1;
    }
    let count = low;
    // Never cut between a letter and its combining mark.
    while (count > 0 && COMBINING_MARK.test(chars[count] ?? "")) count--;
    while (count > 0 && this.width(withEllipsis(count), style) > maxWidth) count--;
    const result = withEllipsis(count);
    return this.width(result, style) <= maxWidth ? result : "";
  }

  line(x1: number, y1: number, x2: number, y2: number, style: LineStyle = {}): void {
    this.requirePage("line");
    finite("line coordinates", x1, y1, x2, y2);
    this.doc
      .lineWidth(style.lineWidth ?? DEFAULT_LINE_WIDTH)
      .strokeColor(style.color ?? HAIRLINE)
      .moveTo(x1, y1)
      .lineTo(x2, y2)
      .stroke();
  }

  rect(x: number, y: number, width: number, height: number, style: RectStyle = {}): void {
    this.requirePage("rect");
    finite("rect coordinates", x, y, width, height);
    const { fill } = style;
    const stroke = style.stroke === undefined ? (fill === undefined ? HAIRLINE : null) : style.stroke;
    // No paint: building the path would leave it open, and the next fill or stroke would paint it.
    if (fill === undefined && stroke === null) return;
    const shape = this.doc.lineWidth(style.lineWidth ?? DEFAULT_LINE_WIDTH).rect(x, y, width, height);
    if (fill !== undefined && stroke !== null) shape.fillAndStroke(fill, stroke);
    else if (fill !== undefined) shape.fill(fill);
    else if (stroke !== null) shape.strokeColor(stroke).stroke();
  }

  dot(x: number, y: number, size: number = DEFAULT_DOT_SIZE, color: Rgb = DOT_COLOR): void {
    this.requirePage("dot");
    finite("dot coordinates", x, y, size);
    this.doc.rect(x - size / 2, y - size / 2, size, size).fill(color);
  }

  linkToPage(x: number, y: number, width: number, height: number, pageKey: string, label: string): void {
    const from = this.requirePage("linkToPage");
    finite("linkToPage rectangle", x, y, width, height);
    this.pageLinks.push({ from, x, y, width, height, toKey: pageKey, label });
  }

  linkToUri(x: number, y: number, width: number, height: number, uri: string, label: string): void {
    this.requirePage("linkToUri");
    finite("linkToUri rectangle", x, y, width, height);
    // A URI is 7-bit ASCII in PDF; callers percent-encode (encodeURIComponent) what they put into it.
    if (!/^[\x21-\x7e]+$/.test(uri)) {
      throw new Error(`linkToUri: the URI must be ASCII without spaces or control characters; percent-encode it: ${JSON.stringify(uri)}`);
    }
    this.doc.link(x, y, width, height, uri, { Contents: pdfText(label) });
  }

  outline(title: string, pageKey: string, level = 0): void {
    this.assertOpen();
    if (!Number.isInteger(level) || level < 0 || level > this.lastOutlineLevel + 1) {
      throw new RangeError(
        `outline "${title}": level ${level} is not allowed after level ${this.lastOutlineLevel} (use 0, or at most one deeper than the previous entry)`,
      );
    }
    this.lastOutlineLevel = level;
    this.outlineEntries.push({ title, pageKey, level });
  }

  async save(options: SaveOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
    this.assertOpen();
    if (this.pages.size === 0) throw new Error("save: the document has no pages");
    const { checkpoint } = options;
    // Check every key first, so a bad key fails before anything is written.
    const links = this.pageLinks.map((link) => ({ link, to: this.pageFor(link.toKey, `link "${link.label}" on page "${link.from.key}"`) }));
    const outline = this.outlineEntries.map((entry) => ({ entry, to: this.pageFor(entry.pageKey, `outline entry "${entry.title}"`) }));
    this.saved = true;
    this.compactCurrentPage(); // the last page; the links below switch pages

    for (const [index, { link, to }] of links.entries()) {
      this.doc.switchToPage(link.from.index);
      // addPage leaves the transform [1 0 0 -1 0 height]; switchToPage does not restore it (recipe pitfall 7).
      this.doc._ctm = [1, 0, 0, -1, 0, link.from.height];
      this.doc.annotate(link.x, link.y, link.width, link.height, {
        Subtype: "Link",
        Dest: [to.ref, "Fit"],
        Contents: pdfText(link.label),
      });
      if (checkpoint !== undefined) {
        const wait = checkpoint({ stage: "links", done: index + 1, total: links.length });
        if (wait !== undefined) await wait; // a synchronous checkpoint costs no microtask
      }
    }

    const parents: PdfOutline[] = [this.doc.outline];
    for (const { entry, to } of outline) {
      const parent = parents[entry.level] as PdfOutline;
      parents.length = entry.level + 1;
      parents.push(parent.addItem(entry.title, { pageNumber: to.index, fit: true }));
    }

    await this.flushPages(checkpoint);

    // `end()` finds no page left to flush, writes the rest (info, font subsets, outline, catalog, cross-reference table)
    // and pushes `null` last. Nothing in PDFKit 0.21 finishes later, but wait for the end if a version ever does.
    this.doc.end();
    if (!this.sink.ended) await new Promise<void>((resolve) => (this.sink.onEnd = resolve));
    const bytes = concatBytes(this.sink.chunks);
    this.sink.chunks.length = 0;
    return bytes;
  }

  /**
   * Flushes the pages in order, exactly as PDFKit's `flushPages()` does (end the page markings, end the page), but one
   * page at a time with a checkpoint after each. Without the internals it calls the public `flushPages()` and reports once.
   */
  private async flushPages(checkpoint: SaveOptions["checkpoint"]): Promise<void> {
    const total = this.pages.size;
    const fast = this.fastPath();
    if (fast === undefined || fast._pageBufferStart !== 0 || fast._pageBuffer.length !== total) {
      this.doc.flushPages();
      if (checkpoint !== undefined) await checkpoint({ stage: "pages", done: total, total });
      return;
    }
    let done = 0;
    while (fast._pageBuffer.length > 0) {
      const page = fast._pageBuffer.shift() as InternalPage;
      fast._pageBufferStart++;
      fast.endPageMarkings(page);
      page.end();
      done++;
      if (checkpoint !== undefined) {
        const wait = checkpoint({ stage: "pages", done, total });
        if (wait !== undefined) await wait;
      }
    }
  }

  /** The PDFKit internals, or `undefined` when they are switched off or do not have the expected shape. Needs a page. */
  private fastPath(): InternalDocument | undefined {
    if (this.internals === null) this.internals = this.tuning.internals === false ? undefined : internalsOf(this.doc);
    return this.internals;
  }

  /** Replaces the drawing operations of the current page (many small arrays) by one array. PDFKit joins them anyway. */
  private compactCurrentPage(): void {
    if (this.current === undefined || this.tuning.compact === false) return;
    const page = this.fastPath()?.page;
    if (page === null || page === undefined) return;
    const buffer = page.content.buffer;
    if (buffer.length > 1) page.content.buffer = [concatBytes(buffer)];
  }

  private assertOpen(): void {
    if (this.saved) throw new Error("The writer has already saved its document");
  }

  private requirePage(call: string): PageRecord {
    this.assertOpen();
    if (this.current === undefined) throw new Error(`${call}: call addPage before drawing`);
    return this.current;
  }

  private pageFor(key: string, owner: string): PageRecord {
    const page = this.pages.get(key);
    if (page === undefined) throw new Error(`Unknown page key "${key}" (${owner})`);
    return page;
  }

  private fontOf(key: string): Font {
    const font = this.fonts.get(key);
    if (font === undefined) throw new Error(`Unknown font key "${key}"; known keys: ${[...this.fonts.keys()].join(", ")}`);
    return font;
  }

  private useFont(style: TextStyle): PDFDocument {
    finite("font size", style.size);
    if (style.size <= 0) throw new RangeError(`font size must be positive, got ${style.size}`);
    return this.doc.font(style.font).fontSize(style.size);
  }
}

export function createPdfWriter(options: PdfWriterOptions, tuning?: PdfKitTuning): PdfWriter {
  return new PdfKitWriter(options, tuning);
}
