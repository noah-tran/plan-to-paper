// The preview strip of the create dialog as elements: a row of thumbnails that scrolls sideways when it is
// wider than the dialog, a placeholder for each thumbnail while they are drawn, and a short note that takes the strip's place when
// it cannot be drawn. It draws a `PreviewState` (src/ui/preview.ts) and nothing else. Plain DOM, no Obsidian import: the dialog gives it
// its document and puts the two elements where it wants them. Each thumbnail has alternative text and a caption that name its kind of page.
import { strings, type UiKey } from "../core/i18n";
import type { PageKind } from "../core/model/types";
import type { PreviewState } from "./preview";

const KIND_LABELS: Readonly<Record<PageKind, UiKey>> = {
  index: "previewKindIndex",
  month: "previewKindMonth",
  week: "previewKindWeek",
  day: "previewKindDay",
  extra: "previewKindExtra",
};

/** The name of a kind of page, as the strip shows it. */
export const kindLabel = (kind: PageKind): string => strings().ui(KIND_LABELS[kind]);

export interface PreviewStrip {
  /** The row of thumbnails or placeholders; hidden when there is nothing to show. */
  readonly strip: HTMLElement;
  /** The note for a preview that cannot be drawn; hidden otherwise. */
  readonly note: HTMLElement;
  /** Draws the state: replaces what the strip held. */
  readonly show: (state: PreviewState<HTMLCanvasElement>) => void;
}

export function createPreviewStrip(doc: Pick<Document, "createElement">): PreviewStrip {
  const text = strings();
  const make = (className: string, tag = "div"): HTMLElement => {
    const element = doc.createElement(tag);
    element.className = className;
    return element;
  };

  const strip = make("plan-to-paper-preview");
  // A group that a keyboard can scroll, named for a screen reader. `aria-busy` is true while the thumbnails are being drawn.
  strip.setAttribute("role", "group");
  strip.setAttribute("aria-label", text.ui("previewGroupLabel"));
  strip.setAttribute("tabindex", "0");
  strip.hidden = true;

  const note = make(["plan-to-paper-hint", "plan-to-paper-preview-note"].join(" "));
  note.setAttribute("role", "status");
  note.hidden = true;

  const page = (kind: PageKind, body: HTMLElement, landscape: boolean): HTMLElement => {
    const figure = make(landscape ? ["plan-to-paper-preview-page", "is-landscape"].join(" ") : "plan-to-paper-preview-page");
    const caption = make("plan-to-paper-preview-caption");
    caption.textContent = kindLabel(kind);
    figure.append(body, caption);
    return figure;
  };

  return {
    strip,
    note,
    show(state) {
      strip.empty();
      note.hidden = state.status !== "failed";
      note.textContent = state.status === "failed" ? text.ui("previewUnavailable") : "";
      strip.hidden = state.status !== "loading" && state.status !== "ready";
      strip.setAttribute("aria-busy", String(state.status === "loading"));
      if (state.status === "loading") {
        for (const kind of state.kinds) {
          const blank = make("plan-to-paper-preview-placeholder");
          blank.setAttribute("aria-hidden", "true");
          strip.append(page(kind, blank, false));
        }
      } else if (state.status === "ready") {
        for (const thumb of state.thumbs) {
          const image = thumb.image;
          image.className = "plan-to-paper-preview-image";
          // A canvas is not an image to a screen reader: the role and the label make it one, and name the kind of page.
          image.setAttribute("role", "img");
          image.setAttribute("aria-label", text.ui("previewAlt", { kind: kindLabel(thumb.kind) }));
          strip.append(page(thumb.kind, image, image.width > image.height));
        }
      }
    },
  };
}
