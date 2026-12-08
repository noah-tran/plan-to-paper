import { describe, expect, it } from "vitest";
import { parsePropertyDate, parsePropertyDates, parseTaskLine, plainText, TASK_DATE_KINDS, type ParsedTask, type TaskDateKind, type TaskFormats, type TaskStatus, type TimeSource } from "./index";

describe("the entry point of the parsers", () => {
  it("exports the functions and the types that the vault reader uses", () => {
    const formats: TaskFormats = { tasksEmoji: true, inlineFields: true, dayPlanner: true };
    const task: ParsedTask | null = parseTaskLine("- [ ] 09:00 Call [due:: 2026-12-05]", formats);
    const status: TaskStatus | undefined = task?.status;
    const source: TimeSource | undefined = task?.timeFrom;
    const kind: TaskDateKind = TASK_DATE_KINDS[0];
    expect([status, source, kind]).toEqual(["open", "block", "due"]);
    expect(parsePropertyDates("2026-12-05")).toEqual(["2026-12-05"]);
    expect(parsePropertyDate("2026-12-05")).toBe("2026-12-05");
    expect(plainText("**a**")).toBe("a");
  });
});
