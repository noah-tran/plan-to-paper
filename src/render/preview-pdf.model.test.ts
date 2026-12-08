// What the preview PDF is built from: the planner of `previewRequest` (blank, one extra page at most), not the
// planner of the request, which for a year with ten extra pages after each day would be four thousand pages to build for four to be drawn.
// It sits apart from preview-pdf.test.ts because it replaces the model builder by one that notes what it was asked for.
import { describe, expect, it, vi } from "vitest";
import type { PlannerRequest } from "../core/model/types";
import { request } from "../core/model/test-support";
import { testFonts } from "../pdf/test-support";

const asked: PlannerRequest[] = [];
vi.mock("../core/model/builder", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/model/builder")>();
  return {
    ...original,
    buildPlanner: (planner: PlannerRequest) => {
      asked.push(planner);
      return original.buildPlanner(planner);
    },
  };
});
const { renderPreviewPdf } = await import("./preview-pdf");

describe("renderPreviewPdf: the planner it builds", () => {
  it("builds the planner of the preview request: blank, with one extra page at most, for the whole range", async () => {
    asked.length = 0;
    const choices = request({
      range: { start: "2026-01-01", end: "2026-12-31" },
      mode: "prefilled",
      extraPages: { kind: "dotted", after: "day", count: 10 },
    });
    await renderPreviewPdf(choices, testFonts());
    expect(asked).toHaveLength(1);
    expect(asked[0]?.mode).toBe("blank");
    expect(asked[0]?.extraPages).toEqual({ kind: "dotted", after: "day", count: 1 });
    expect(asked[0]?.range).toEqual(choices.range);
  });
});
