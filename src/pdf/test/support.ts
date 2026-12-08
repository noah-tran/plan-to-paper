// Helpers for the PDF tests only. Not part of the plugin: tsconfig.json leaves it out, because it uses Node APIs
// (see tsconfig.test.json). Fonts are read with node:fs, and PDFs are read back with pdf.js (the engine behind
// Obsidian's PDF viewer).
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PdfFonts } from "../writer";

const fontFile = (name: string): Uint8Array =>
  // A plain Uint8Array, as the plugin passes: Buffer is a subclass the browser runtimes never see.
  new Uint8Array(readFileSync(new URL(`../../../assets/fonts/${name}`, import.meta.url)));

export const testFonts = (): PdfFonts => ({
  regular: fontFile("AtkinsonHyperlegibleNext-Regular.ttf"),
  bold: fontFile("AtkinsonHyperlegibleNext-Bold.ttf"),
});

/** Cap height of the bundled font, in em (668 of 1000 units). */
export const CAP_HEIGHT_EM = 0.668;

/** The inflated content streams of a PDF, in file order (page content and anything else that is Flate-encoded). */
export function contentStreams(bytes: Uint8Array): string[] {
  const buffer = Buffer.from(bytes);
  const streams: string[] = [];
  let from = 0;
  for (;;) {
    const start = buffer.indexOf("stream\n", from, "latin1");
    if (start < 0) break;
    const end = buffer.indexOf("\nendstream", start, "latin1");
    if (end < 0) break;
    from = end + "\nendstream".length; // past the keyword, which itself contains "stream\n"
    try {
      streams.push(inflateSync(buffer.subarray(start + 7, end)).toString("latin1"));
    } catch {
      // Not a Flate stream (for example an uncompressed one): skip it.
    }
  }
  return streams;
}

/**
 * Only the page content streams: the writer starts each page with the flip transform "1 0 0 -1 0 <height> cm".
 * Use it to look at drawing operators; font programs and character maps are in the other streams.
 */
export const pageContents = (bytes: Uint8Array): string[] => contentStreams(bytes).filter((stream) => /^1 0 0 -1 0 [\d.]+ cm\n/.test(stream));

export interface TextRun {
  readonly text: string;
  /** Left edge and baseline in PDF user space (origin bottom-left). */
  readonly x: number;
  readonly baseline: number;
}

export interface ReadLink {
  readonly label: string | undefined;
  /** [left, bottom, right, top] in PDF user space (origin bottom-left). */
  readonly rect: readonly number[];
  /** Zero-based index of the page an internal link jumps to; undefined for other links. */
  readonly targetPage: number | undefined;
  readonly uri: string | undefined;
}

export interface ReadOutlineItem {
  readonly title: string;
  readonly targetPage: number | undefined;
  readonly children: readonly ReadOutlineItem[];
}

export interface ReadPage {
  readonly width: number;
  readonly height: number;
  readonly runs: readonly TextRun[];
  /** Text of the runs, in drawing order. */
  readonly lines: readonly string[];
  readonly links: readonly ReadLink[];
}

export interface ReadPdf {
  readonly pages: readonly ReadPage[];
  readonly info: Readonly<Record<string, unknown>>;
  readonly outline: readonly ReadOutlineItem[];
  readonly namedDestinationCount: number;
  /** The file as latin1 text, for checks on the raw structure. */
  readonly raw: string;
}

interface DestinationHolder {
  getPageIndex(ref: never): Promise<number>;
}

export async function readPdf(bytes: Uint8Array): Promise<ReadPdf> {
  // pdf.js takes ownership of the array it gets, so give it a copy.
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  try {
    const pdf = await task.promise;
    const holder = pdf as unknown as DestinationHolder;
    const pageIndexOf = async (dest: unknown): Promise<number | undefined> =>
      Array.isArray(dest) && typeof dest[0] === "object" && dest[0] !== null
        ? await holder.getPageIndex(dest[0] as never)
        : undefined;

    const pages: ReadPage[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const [, , width, height] = page.view as number[];
      const content = await page.getTextContent();
      const runs: TextRun[] = [];
      for (const item of content.items) {
        // Text items have `str`; marked-content items do not. Empty items only mark line ends.
        if ("str" in item && item.str !== "") runs.push({ text: item.str, x: item.transform[4] as number, baseline: item.transform[5] as number });
      }
      const links: ReadLink[] = [];
      for (const a of await page.getAnnotations()) {
        if (a.subtype !== "Link") continue;
        links.push({
          label: a.contentsObj?.str,
          rect: a.rect as number[],
          targetPage: await pageIndexOf(a.dest),
          uri: a.url ?? a.unsafeUrl, // pdf.js reports the obsidian: scheme only as unsafeUrl
        });
      }
      pages.push({ width: width as number, height: height as number, runs, lines: runs.map((r) => r.text), links });
    }

    const toItems = async (items: readonly { title: string; dest: unknown; items: readonly unknown[] }[]): Promise<ReadOutlineItem[]> => {
      const out: ReadOutlineItem[] = [];
      for (const item of items) {
        out.push({
          title: item.title,
          targetPage: await pageIndexOf(item.dest),
          children: await toItems(item.items as typeof items),
        });
      }
      return out;
    };

    const destinations = (await pdf.getDestinations()) as unknown;
    const namedDestinationCount =
      destinations instanceof Map ? destinations.size : destinations === null || destinations === undefined ? 0 : Object.keys(destinations).length;
    const meta = await pdf.getMetadata();
    return {
      pages,
      info: meta.info as Record<string, unknown>,
      outline: await toItems((await pdf.getOutline()) ?? []),
      namedDestinationCount,
      raw: Buffer.from(bytes).toString("latin1"),
    };
  } finally {
    await task.destroy();
  }
}
