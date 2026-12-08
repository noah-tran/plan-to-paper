// The words and the bar of the progress window: the labels, the counters with grouped digits, a stable label for the
// preparation, and what the bar does in the stretches where the run cannot give a counter.
import { describe, expect, it } from "vitest";
import { UI_KEYS, strings } from "../core/i18n";
import type { RunProgress } from "../generate";
import { progressView } from "./progress-text";

const view = (phase: RunProgress["phase"], done: number, total: number) => progressView({ phase, done, total });

describe("the progress labels", () => {
  it("reads the vault with grouped digits", () => {
    expect(view("read", 1204, 3500)).toEqual({ label: "Reading vault: 1,204 of 3,500 notes", fraction: 1204 / 3500 });
    expect(view("read", 0, 3500)).toEqual({ label: "Reading vault: 0 of 3,500 notes", fraction: 0 });
    expect(view("read", 3500, 3500)).toEqual({ label: "Reading vault: 3,500 of 3,500 notes", fraction: 1 });
  });

  it("says note, not notes, for a vault of one note, and notes for none", () => {
    expect(view("read", 0, 1).label).toBe("Reading vault: 0 of 1 note");
    expect(view("read", 1, 1).label).toBe("Reading vault: 1 of 1 note");
    expect(view("read", 0, 2).label).toBe("Reading vault: 0 of 2 notes");
    expect(view("read", 0, 0)).toEqual({ label: "Reading vault: 0 of 0 notes", fraction: undefined });
  });

  it("draws and saves a page of a count", () => {
    expect(view("draw", 120, 431)).toEqual({ label: "Drawing page 120 of 431", fraction: 120 / 431 });
    expect(view("draw", 431, 431)).toEqual({ label: "Drawing page 431 of 431", fraction: 1 });
    expect(view("draw", 1, 4081).label).toBe("Drawing page 1 of 4,081");
    expect(view("save", 120, 431)).toEqual({ label: "Saving page 120 of 431", fraction: 120 / 431 });
    expect(view("save", 431, 431)).toEqual({ label: "Saving page 431 of 431", fraction: 1 });
  });

  it("keeps one label for the preparation, with a bar that has no value, whatever it reports", () => {
    // A prefilled run reports prepare 0/1, read, prepare 0/1, draw; a blank one prepare 0/1, prepare 1/1, draw: none of it may look like a counter going back.
    const first = view("prepare", 0, 1);
    expect(first).toEqual({ label: "Preparing the planner", fraction: undefined });
    expect(view("prepare", 1, 1)).toEqual(first);
    expect(view("prepare", 0, 0)).toEqual(first);
  });

  it("does not show page 0 while the links are added at the start of the save", () => {
    expect(view("save", 0, 431)).toEqual({ label: "Saving the PDF", fraction: undefined });
    expect(view("save", 0, 0).label).toBe("Saving the PDF");
    expect(view("save", 1, 431).label).toBe("Saving page 1 of 431");
  });

  it("never shows a counter above its total, a negative one or a fraction, and gives no bar value for an unknown total", () => {
    expect(view("draw", 500, 431)).toEqual({ label: "Drawing page 431 of 431", fraction: 1 });
    expect(view("draw", -3, 431)).toEqual({ label: "Drawing page 0 of 431", fraction: 0 });
    expect(view("draw", 2.9, 10)).toEqual({ label: "Drawing page 2 of 10", fraction: 0.2 });
    expect(view("draw", 5, Number.NaN)).toEqual({ label: "Drawing page 0 of 0", fraction: undefined });
    expect(view("draw", Number.NaN, 10)).toEqual({ label: "Drawing page 0 of 10", fraction: 0 });
  });

  it("gets its words from the string table, and the table has all of them", () => {
    const text = strings();
    for (const key of ["progressTitle", "progressPreparing", "progressReadingOne", "progressReadingMany", "progressDrawing", "progressSaving", "progressSavingStart", "progressCancel", "progressCancelling"] as const) {
      expect(UI_KEYS).toContain(key);
    }
    expect(view("prepare", 0, 1).label).toBe(text.ui("progressPreparing"));
    expect(view("save", 0, 9).label).toBe(text.ui("progressSavingStart"));
    expect(text.ui("progressCancelling")).toBe("Cancelling…");
  });
});
