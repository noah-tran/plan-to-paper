// The sentences that a notice adds to the result of a write: the folder that was created, the file that was kept because it
// changed meanwhile, and the folder that a failed write left behind.
import { describe, expect, it } from "vitest";
import { failureText, successExtras } from "./output-notices";
import { OutputError } from "./output-path";
import type { WriteResult } from "./output";

const result = (patch: Partial<WriteResult> = {}): WriteResult => ({ path: "Planners/a.pdf", mode: "create", createdFolders: [], changedSincePlan: false, ...patch });

describe("successExtras", () => {
  it("has nothing to add for a plain write", () => {
    expect(successExtras(result(), "Planners/a.pdf")).toEqual([]);
  });

  it("names the deepest folder that was created", () => {
    expect(successExtras(result({ createdFolders: ["Exports", "Exports/2027"] }), "Exports/2027/a.pdf")).toEqual(["Created the folder Exports/2027."]);
  });

  it("says that the existing file changed while the planner was drawn, was kept, and where the planner went", () => {
    expect(successExtras(result({ path: "Planners/a (2).pdf", changedSincePlan: true }), "Planners/a.pdf")).toEqual([
      "The existing file Planners/a.pdf changed while the planner was drawn, so it was kept. The planner was saved as Planners/a (2).pdf.",
    ]);
  });

  it("says both, the kept file first", () => {
    const extras = successExtras(result({ path: "New/a (2).pdf", changedSincePlan: true, createdFolders: ["New"] }), "New/a.pdf");
    expect(extras).toHaveLength(2);
    expect(extras[0]).toContain("so it was kept");
    expect(extras[1]).toBe("Created the folder New.");
  });
});

describe("failureText", () => {
  it("is the message alone for an error that made no folder, and for an error that is not an OutputError", () => {
    expect(failureText(new OutputError("write-failed", "Could not write a.pdf: EACCES"))).toBe("Could not write a.pdf: EACCES");
    expect(failureText(new Error("boom"))).toBe("boom");
    expect(failureText("text")).toBe("text");
  });

  it("names the deepest folder that was created before the failure and left in place", () => {
    const error = new OutputError("write-failed", "Could not write Exports/2027/a.pdf: ENOSPC", { createdFolders: ["Exports", "Exports/2027"] });
    expect(failureText(error)).toBe("Could not write Exports/2027/a.pdf: ENOSPC The folder Exports/2027 was created before the failure and was left in place.");
  });
});
