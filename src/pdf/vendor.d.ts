// Minimal typings for the parts of PDFKit 0.21 (browser build) and fontkit 3 that src/pdf uses.
// Neither package ships types; @types/pdfkit describes 0.17 on Node streams. Extend as the writer grows.

declare module "fontkit" {
  export interface Font {
    readonly postscriptName: string;
    readonly unitsPerEm: number;
    /** Ascender and cap height, in font units. */
    readonly ascent: number;
    readonly capHeight: number;
    /** The font's bounding box in font units; `minY` is the deepest point of any glyph (negative). */
    readonly bbox: { readonly minY: number };
    hasGlyphForCodePoint(codePoint: number): boolean;
  }
  export function create(bytes: Uint8Array, postscriptName?: string): Font;
}

declare module "fontkit/core" {
  export { create } from "fontkit";
  export function registerFormat(format: unknown): void;
}

declare module "fontkit/formats/TTFFont" {
  export const TTFFont: unknown;
}

declare module "pdfkit" {
  import type { Font } from "fontkit";

  /** An indirect PDF object, such as a page dictionary. */
  export interface PdfRef {
    readonly id: number;
  }

  export interface PdfPage {
    readonly width: number;
    readonly height: number;
    readonly dictionary: PdfRef;
  }

  /** [red, green, blue] from 0 to 255, or a CSS colour string. */
  export type Color = readonly number[] | string;

  export interface PdfOutline {
    /** Adds a bookmark that jumps to a page. Pass the full options: PDFKit does not merge them with defaults. */
    addItem(title: string, options: { pageNumber: number; fit: boolean }): PdfOutline;
  }

  export interface DocumentOptions {
    pdfVersion?: "1.3" | "1.4" | "1.5" | "1.6" | "1.7";
    autoFirstPage?: boolean;
    bufferPages?: boolean;
    compress?: boolean;
    /** null skips the default font; the browser build registers no standard fonts (Helvetica would throw). */
    font?: string | null;
    lang?: string;
    displayTitle?: boolean;
    info?: { Title?: string; Author?: string; Subject?: string; Creator?: string; Producer?: string; CreationDate?: Date };
  }

  export interface TextOptions {
    lineBreak?: boolean;
    width?: number;
  }

  export default class PDFDocument {
    constructor(options?: DocumentOptions);
    /** The current page. */
    readonly page: PdfPage;
    registerFont(name: string, src: Uint8Array | Font): this;
    font(name: string): this;
    fontSize(size: number): this;
    fillColor(color: Color): this;
    strokeColor(color: Color): this;
    lineWidth(width: number): this;
    text(text: string, x: number, y: number, options?: TextOptions): this;
    widthOfString(text: string): number;
    rect(x: number, y: number, w: number, h: number): this;
    moveTo(x: number, y: number): this;
    lineTo(x: number, y: number): this;
    stroke(): this;
    fill(color?: Color): this;
    fillAndStroke(fill: Color, stroke: Color): this;
    addPage(options?: { size?: [number, number]; margin?: number }): this;
    /** Writes every buffered page. The public way to finish the pages; `end()` calls it too. */
    flushPages(): void;
    /**
     * The document is a readable stream and PDFKit hands each piece of output to `push` (`null` at the end). The writer
     * overrides it in a subclass to collect the pieces itself, instead of going through the stream.
     */
    push(chunk: Uint8Array | null): boolean;
    switchToPage(index: number): PdfPage;
    /**
     * The current transformation matrix. PDFKit resets it only in addPage, so after switchToPage it still holds
     * the last added page's transform (recipe pitfall 7). The writer restores it before adding link rectangles.
     */
    _ctm: number[];
    /** The bookmark tree. */
    readonly outline: PdfOutline;
    /** Low-level annotation. Values that must be PDF text strings (not names) are passed as String objects. */
    annotate(x: number, y: number, w: number, h: number, options: Record<string, unknown>): this;
    /** URI link annotation (a number links to a page with /XYZ; we use annotate with an explicit /Fit Dest). */
    link(x: number, y: number, w: number, h: number, url: string, options?: Record<string, unknown>): this;
    end(): void;
  }
}
