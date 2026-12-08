// The words of the overwrite confirmation (the existing file's path and date), without Obsidian.
import { describe, expect, it } from "vitest";
import { strings } from "../core/i18n";
import { modifiedText, overwriteText } from "./overwrite-text";

const text = strings();
// A local time on purpose (not a UTC timestamp): the text shows the user's own date and time, so the test must not depend on the zone.
const local = (...parts: [number, number, number, number, number]): number => new Date(...parts).getTime();

describe("modifiedText", () => {
  it("writes the local date, in words, and the time", () => {
    expect(modifiedText(local(2026, 11, 4, 9, 5))).toBe("It was last changed on 4 December 2026 at 09:05.");
    expect(modifiedText(local(2027, 0, 1, 23, 59))).toBe("It was last changed on 1 January 2027 at 23:59.");
    expect(modifiedText(local(2028, 1, 29, 0, 0))).toBe("It was last changed on 29 February 2028 at 00:00.");
  });

  it("is empty when the time is not known", () => {
    for (const mtime of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) expect(modifiedText(mtime), String(mtime)).toBe("");
  });
});

describe("overwriteText", () => {
  const info = { path: "Planners/planner-2027-01-01_2027-12-31-a5.pdf", mtime: local(2026, 11, 4, 9, 5), keepBothPath: "Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf" };

  it("names the file, when it was changed and what Keep both would do, with the three buttons", () => {
    expect(overwriteText(info)).toEqual({
      title: "Replace existing file?",
      lines: [
        "The file Planners/planner-2027-01-01_2027-12-31-a5.pdf already exists.",
        "It was last changed on 4 December 2026 at 09:05.",
        "Keep both saves the new planner as Planners/planner-2027-01-01_2027-12-31-a5 (2).pdf.",
      ],
      replace: "Replace",
      keepBoth: "Keep both",
      cancel: "Cancel",
    });
  });

  it("leaves out the date line when the time is not known", () => {
    expect(overwriteText({ ...info, mtime: 0 }).lines).toEqual([text.ui("overwriteBody", { path: info.path }), text.ui("overwriteKeepBothHint", { path: info.keepBothPath })]);
  });

  it("takes every word from the string table", () => {
    const shown = overwriteText(info);
    expect(shown.title).toBe(text.ui("overwriteTitle"));
    expect([shown.replace, shown.keepBoth, shown.cancel]).toEqual([text.ui("overwriteReplace"), text.ui("overwriteKeepBoth"), text.ui("overwriteCancel")]);
  });
});
