// Helpers for the layout tests only (tsconfig.json leaves this file out of the product build).
// A PdfWriter that records what it is asked to draw, so tests can check where everything went.
import { createPdfWriter } from "../../../pdf/pdfkit-adapter";
import { testFonts } from "../../../pdf/test/support";
import type { PageSize, PdfWriter, RectStyle, TextStyle } from "../../../pdf/writer";
import type { Box, DayPageInput, LayoutItem, LayoutSettings } from "../types";

export type Op =
  | { kind: "text"; text: string; x: number; y: number; size: number; width: number }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number }
  | { kind: "rect"; x: number; y: number; width: number; height: number; filled: boolean }
  | { kind: "dot"; x: number; y: number; size: number }
  | { kind: "linkToPage"; x: number; y: number; width: number; height: number; target: string; label: string }
  | { kind: "linkToUri"; x: number; y: number; width: number; height: number; uri: string; label: string };

/** Width of a text in the fake: half the font size per character. */
export const fakeWidth = (text: string, style: TextStyle): number => text.length * style.size * 0.5;

/** What a recorder asks to measure text: a real writer on the bundled font gives the widths a printed page has. */
export type Measure = Pick<PdfWriter, "width" | "fit">;

export class RecordingWriter implements PdfWriter {
  readonly pages: { key: string; size: PageSize }[] = [];
  readonly ops: Op[] = [];
  /** The outline entries, in the order they were added. */
  readonly outlines: { title: string; key: string; level: number }[] = [];
  /** Where in `ops` each page starts, parallel to `pages`. */
  private readonly starts: number[] = [];
  readonly fallbackCount = 0;
  readonly fallbackCodePoints: readonly number[] = [];

  /** `measure` replaces the fake widths (half the font size per character) with real ones, for fit tests. */
  constructor(private readonly measure?: Measure) {}

  addPage(key: string, size: PageSize): void {
    this.pages.push({ key, size });
    this.starts.push(this.ops.length);
  }
  text(text: string, x: number, y: number, style: TextStyle): void {
    this.ops.push({ kind: "text", text, x, y, size: style.size, width: this.width(text, style) });
  }
  width(text: string, style: TextStyle): number {
    return this.measure ? this.measure.width(text, style) : fakeWidth(text, style);
  }
  fit(text: string, maxWidth: number, style: TextStyle): string {
    if (this.measure) return this.measure.fit(text, maxWidth, style);
    if (fakeWidth(text, style) <= maxWidth) return text;
    const chars = [...text];
    for (let n = chars.length - 1; n >= 0; n--) {
      const candidate = `${chars.slice(0, n).join("")}…`;
      if (fakeWidth(candidate, style) <= maxWidth) return candidate;
    }
    return "";
  }
  line(x1: number, y1: number, x2: number, y2: number): void {
    this.ops.push({ kind: "line", x1, y1, x2, y2 });
  }
  rect(x: number, y: number, width: number, height: number, style?: RectStyle): void {
    this.ops.push({ kind: "rect", x, y, width, height, filled: style?.fill !== undefined });
  }
  dot(x: number, y: number, size = 0.6): void {
    this.ops.push({ kind: "dot", x, y, size });
  }
  linkToPage(x: number, y: number, width: number, height: number, target: string, label: string): void {
    this.ops.push({ kind: "linkToPage", x, y, width, height, target, label });
  }
  linkToUri(x: number, y: number, width: number, height: number, uri: string, label: string): void {
    this.ops.push({ kind: "linkToUri", x, y, width, height, uri, label });
  }
  outline(title: string, key: string, level = 0): void {
    this.outlines.push({ title, key, level });
  }
  save(): Promise<Uint8Array<ArrayBuffer>> {
    return Promise.reject(new Error("RecordingWriter does not write files"));
  }

  /** The calls drawn on the page with this key. */
  opsOf(key: string): Op[] {
    const i = this.pages.findIndex((p) => p.key === key);
    if (i < 0) throw new Error(`no page ${key}`);
    return this.ops.slice(this.starts[i], this.starts[i + 1]);
  }

  texts(): string[] {
    return this.ops.flatMap((op) => (op.kind === "text" ? [op.text] : []));
  }
}

let measure: Measure | undefined;

/**
 * A recorder that measures with the bundled font, as a printed page does. For fit tests: the fake widths of a plain
 * `RecordingWriter` say nothing about whether a label fits a tab.
 */
export function realFontRecorder(): RecordingWriter {
  measure ??= createPdfWriter({ fonts: testFonts() });
  return new RecordingWriter(measure);
}

/** The area a recorded call covers. A text covers its width and its font size in height (cap height plus descenders). */
export function extent(op: Op): Box {
  switch (op.kind) {
    case "text":
      return { x: op.x, y: op.y, width: op.width, height: op.size };
    case "line":
      return {
        x: Math.min(op.x1, op.x2),
        y: Math.min(op.y1, op.y2),
        width: Math.abs(op.x2 - op.x1),
        height: Math.abs(op.y2 - op.y1),
      };
    case "dot":
      return { x: op.x - op.size / 2, y: op.y - op.size / 2, width: op.size, height: op.size };
    default:
      return { x: op.x, y: op.y, width: op.width, height: op.height };
  }
}

/** Calls whose area is not inside `area` (empty when everything is inside). */
export function outside(ops: readonly Op[], area: Box): Op[] {
  const eps = 1e-6;
  return ops.filter((op) => {
    const e = extent(op);
    return (
      e.x < area.x - eps ||
      e.y < area.y - eps ||
      e.x + e.width > area.x + area.width + eps ||
      e.y + e.height > area.y + area.height + eps
    );
  });
}

export const page = (overrides: Partial<DayPageInput> = {}): DayPageInput => ({
  key: "day:2026-12-04",
  date: "2026-12-04",
  items: [],
  links: {
    week: { to: "week:2026-11-30", label: "Week 49" },
    month: { to: "month:2026-12", label: "December 2026" },
  },
  ...overrides,
});

export const settings = (overrides: Partial<LayoutSettings> = {}): LayoutSettings => ({
  locale: "en",
  schedule: { startHour: 7, endHour: 21 },
  dailyNoteLink: { enabled: true, vault: "Test Vault", pathFor: (date) => `Daily/${date}.md` },
  ...overrides,
});

export const task = (text: string, extra: Partial<LayoutItem> = {}): LayoutItem => ({ kind: "task", text, ...extra });
