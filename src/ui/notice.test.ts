// The notice after a run: plain text for a failure or a cancel, and text with an Open button for a success. Drawn with a
// stand-in for Notice and for the global `createFragment` that Obsidian provides.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class Notice {
    static all: Notice[] = [];
    hidden = false;
    constructor(
      readonly message: unknown,
      readonly duration?: number,
    ) {
      Notice.all.push(this);
    }
    hide(): void {
      this.hidden = true;
    }
  }
  return { Notice };
});

const { Notice } = (await import("obsidian")) as unknown as { Notice: { all: { message: unknown; duration?: number; hidden: boolean }[] } };
const { showReport, REPORT_DURATION_MS } = await import("./notice");

interface FakeButton {
  tag: string;
  text: string;
  cls: string;
  click: () => void;
}
interface FakeFragment {
  spans: string[];
  buttons: FakeButton[];
}

function stubFragment(): void {
  vi.stubGlobal("createFragment", (callback: (el: unknown) => void): FakeFragment => {
    const fragment: FakeFragment & { createSpan(info: { text: string }): void; createEl(tag: string, info: { text: string; cls: string }): { addEventListener(type: string, handler: () => void): void } } = {
      spans: [],
      buttons: [],
      createSpan(info) {
        this.spans.push(info.text);
      },
      createEl(tag, info) {
        const button: FakeButton = { tag, text: info.text, cls: info.cls, click: () => undefined };
        this.buttons.push(button);
        return {
          addEventListener(type, handler) {
            if (type === "click") button.click = handler;
          },
        };
      },
    };
    callback(fragment);
    return fragment;
  });
}

afterEach(() => {
  Notice.all.length = 0;
  vi.unstubAllGlobals();
});

describe("showReport", () => {
  it("shows a plain notice when there is nothing to open", () => {
    stubFragment();
    showReport({ message: "Planner not created (cancelled)." }, () => undefined);
    expect(Notice.all).toHaveLength(1);
    expect(Notice.all[0]?.message).toBe("Planner not created (cancelled).");
  });

  it("shows the message and an Open button after a success, for long enough to reach it", () => {
    stubFragment();
    showReport({ message: "Planner created: 10 pages.", openPath: "Planners/a.pdf" }, () => undefined);
    const notice = Notice.all[0];
    expect(notice?.duration).toBe(REPORT_DURATION_MS);
    expect(REPORT_DURATION_MS).toBeGreaterThanOrEqual(10_000);
    const fragment = notice?.message as FakeFragment;
    expect(fragment.spans).toEqual(["Planner created: 10 pages."]);
    expect(fragment.buttons).toEqual([expect.objectContaining({ tag: "button", text: "Open", cls: "plan-to-paper-notice-action" })]);
  });

  it("opens the file and dismisses the notice when Open is pressed", () => {
    stubFragment();
    const open = vi.fn();
    showReport({ message: "Planner created: 10 pages.", openPath: "Planners/a.pdf" }, open);
    expect(open).not.toHaveBeenCalled();
    (Notice.all[0]?.message as FakeFragment).buttons[0]?.click();
    expect(open).toHaveBeenCalledWith("Planners/a.pdf");
    expect(Notice.all[0]?.hidden).toBe(true);
  });
});

describe("the Details button", () => {
  const withDetails = { message: "Planner created: 10 pages. 2 notes skipped.", openPath: "Planners/a.pdf", details: ["A.md: no", "B.md: no"] };

  it("is next to Open when the run has details, and not otherwise", () => {
    stubFragment();
    showReport(withDetails, () => undefined);
    expect((Notice.all[0]?.message as FakeFragment).buttons).toEqual([
      expect.objectContaining({ tag: "button", text: "Open", cls: "plan-to-paper-notice-action" }),
      expect.objectContaining({ tag: "button", text: "Details", cls: "plan-to-paper-notice-action" }),
    ]);
    showReport({ message: "Planner created: 10 pages.", openPath: "Planners/a.pdf" }, () => undefined);
    expect((Notice.all[1]?.message as FakeFragment).buttons.map((button) => button.text)).toEqual(["Open"]);
    showReport({ message: "Planner created: 10 pages.", openPath: "Planners/a.pdf", details: [] }, () => undefined);
    expect((Notice.all[2]?.message as FakeFragment).buttons.map((button) => button.text)).toEqual(["Open"]);
  });

  it("hands the lines to the window and closes the notice when pressed, without opening the file", () => {
    stubFragment();
    const open = vi.fn();
    const showDetails = vi.fn();
    showReport(withDetails, open, showDetails);
    expect(showDetails).not.toHaveBeenCalled();
    (Notice.all[0]?.message as FakeFragment).buttons[1]?.click();
    expect(showDetails).toHaveBeenCalledTimes(1);
    expect(showDetails).toHaveBeenCalledWith(["A.md: no", "B.md: no"]);
    expect(open).not.toHaveBeenCalled();
    expect(Notice.all[0]?.hidden).toBe(true);
  });

  it("does nothing when Details is pressed and no window was given", () => {
    stubFragment();
    showReport(withDetails, () => undefined);
    expect(() => (Notice.all[0]?.message as FakeFragment).buttons[1]?.click()).not.toThrow();
    expect(Notice.all[0]?.hidden).toBe(true);
  });
});
