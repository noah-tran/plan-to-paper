// The elements of the preview strip: placeholders for each kind while the thumbnails are drawn, a figure for each
// thumbnail with alternative text and a caption that name its kind of page, a hidden strip and a note when the preview cannot be drawn,
// and nothing at all when it is off. Plain DOM stand-ins; what it looks like is checked by hand in a dev vault.
import { describe, expect, it } from "vitest";
import { UI_KEYS } from "../core/i18n";
import type { PageKind } from "../core/model/types";
import type { PreviewState } from "./preview";
import { createPreviewStrip, kindLabel } from "./preview-strip";

class El {
  children: El[] = [];
  className = "";
  textContent = "";
  hidden = false;
  width = 0;
  height = 0;
  attributes: Record<string, string> = {};
  constructor(readonly tag: string) {}
  append(...nodes: El[]): void {
    this.children.push(...nodes);
  }
  empty(): void {
    this.children = [];
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  classes(): string[] {
    return this.className.split(" ").filter((name) => name !== "");
  }
}
const doc = { createElement: (tag: string) => new El(tag) } as unknown as Pick<Document, "createElement">;
const asEl = (value: unknown): El => value as El;
const canvas = (width: number, height: number): HTMLCanvasElement => {
  const element = new El("canvas");
  element.width = width;
  element.height = height;
  return element as unknown as HTMLCanvasElement;
};

const KINDS: readonly PageKind[] = ["index", "month", "week", "day", "extra"];
const thumbs = (kinds: readonly PageKind[], width = 144, height = 204): PreviewState<HTMLCanvasElement> => ({
  status: "ready",
  thumbs: kinds.map((kind) => ({ kind, image: canvas(width, height) })),
});

describe("the names of the kinds of page", () => {
  it("are in the string table, one for each kind", () => {
    expect(KINDS.map(kindLabel)).toEqual(["Contents", "Month", "Week", "Day", "Extra"]);
    for (const key of ["previewName", "previewDesc", "previewGroupLabel", "previewAlt", "previewUnavailable"]) expect(UI_KEYS).toContain(key);
  });
});

describe("createPreviewStrip", () => {
  it("starts hidden, with a strip that is a labelled group a keyboard can scroll and a note that is a status", () => {
    const { strip, note } = createPreviewStrip(doc);
    expect(asEl(strip).hidden).toBe(true);
    expect(asEl(note).hidden).toBe(true);
    expect(asEl(strip).attributes).toMatchObject({ role: "group", "aria-label": "Preview of the first page of each kind", tabindex: "0" });
    expect(asEl(note).attributes.role).toBe("status");
    expect(asEl(strip).classes()).toEqual(["plan-to-paper-preview"]);
    expect(asEl(note).classes()).toEqual(["plan-to-paper-hint", "plan-to-paper-preview-note"]);
  });

  it("shows nothing when the preview is off", () => {
    const { strip, note, show } = createPreviewStrip(doc);
    show(thumbs(["index"]));
    show({ status: "off" });
    expect(asEl(strip).hidden).toBe(true);
    expect(asEl(strip).children).toEqual([]);
    expect(asEl(note).hidden).toBe(true);
    expect(asEl(note).textContent).toBe("");
  });

  it("shows a placeholder and a caption for each kind while the thumbnails are drawn, and says that it is busy", () => {
    const { strip, note, show } = createPreviewStrip(doc);
    show({ status: "loading", kinds: ["index", "month", "week", "day"] });
    expect(asEl(strip).hidden).toBe(false);
    expect(asEl(strip).attributes["aria-busy"]).toBe("true");
    expect(asEl(note).hidden).toBe(true);
    const figures = asEl(strip).children;
    expect(figures).toHaveLength(4);
    for (const figure of figures) {
      expect(figure.classes()).toEqual(["plan-to-paper-preview-page"]);
      expect(figure.children.map((child) => child.classes()[0])).toEqual(["plan-to-paper-preview-placeholder", "plan-to-paper-preview-caption"]);
      // A placeholder is nothing to a screen reader: the caption names the kind.
      expect(figure.children[0]?.attributes["aria-hidden"]).toBe("true");
    }
    expect(figures.map((figure) => figure.children[1]?.textContent)).toEqual(["Contents", "Month", "Week", "Day"]);
  });

  it("shows a figure for each thumbnail: its canvas as an image with alternative text that names the kind, and the caption", () => {
    const { strip, note, show } = createPreviewStrip(doc);
    show(thumbs(KINDS));
    expect(asEl(strip).hidden).toBe(false);
    expect(asEl(strip).attributes["aria-busy"]).toBe("false");
    expect(asEl(note).hidden).toBe(true);
    const figures = asEl(strip).children;
    expect(figures).toHaveLength(5);
    expect(figures.map((figure) => figure.children[1]?.textContent)).toEqual(["Contents", "Month", "Week", "Day", "Extra"]);
    expect(figures.map((figure) => figure.children[0]?.attributes["aria-label"])).toEqual([
      "Preview of the Contents page",
      "Preview of the Month page",
      "Preview of the Week page",
      "Preview of the Day page",
      "Preview of the Extra page",
    ]);
    for (const figure of figures) {
      expect(figure.children[0]?.attributes.role).toBe("img");
      expect(figure.children[0]?.classes()).toEqual(["plan-to-paper-preview-image"]);
    }
  });

  it("marks a landscape page, so that the figure is as wide as it", () => {
    const { strip, show } = createPreviewStrip(doc);
    show(thumbs(["index", "day"], 200, 141));
    for (const figure of asEl(strip).children) expect(figure.classes()).toEqual(["plan-to-paper-preview-page", "is-landscape"]);
    show(thumbs(["index", "day"], 144, 204));
    for (const figure of asEl(strip).children) expect(figure.classes()).toEqual(["plan-to-paper-preview-page"]);
  });

  it("hides the strip and shows the short note when the preview cannot be drawn", () => {
    const { strip, note, show } = createPreviewStrip(doc);
    show(thumbs(KINDS));
    show({ status: "failed" });
    expect(asEl(strip).hidden).toBe(true);
    expect(asEl(strip).children).toEqual([]);
    expect(asEl(note).hidden).toBe(false);
    expect(asEl(note).textContent).toBe("The preview is not available here. You can still generate the planner.");
  });

  it("clears the note when the strip comes back, and replaces what the strip held each time", () => {
    const { strip, note, show } = createPreviewStrip(doc);
    show({ status: "failed" });
    show({ status: "loading", kinds: ["index"] });
    expect(asEl(note).hidden).toBe(true);
    expect(asEl(note).textContent).toBe("");
    expect(asEl(strip).children).toHaveLength(1);
    show(thumbs(["index", "month"]));
    expect(asEl(strip).children).toHaveLength(2);
    show({ status: "loading", kinds: KINDS });
    expect(asEl(strip).children).toHaveLength(5);
  });
});
