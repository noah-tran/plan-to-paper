// Golden numbers per profile: for the ranges ISO week 2026-W50, December 2026 and the year 2027,
// on every profile in both orientations, the number of pages, of links (`linkToPage` and `linkToUri` calls) and of
// outline entries. They are stored in golden.json and compared exactly, so a change to the page structure, to the links
// of a template or to a profile shows up as a readable diff of numbers (not of PDF bytes, which hold creation dates).
//
// To change the numbers on purpose, after checking that the new ones are right:
//   UPDATE_GOLDEN=1 npm test -- golden        (PowerShell: $env:UPDATE_GOLDEN='1'; npm test -- golden)
// which rewrites golden.json and then fails on purpose ("golden file rewritten, review the diff"), so that a leftover
// UPDATE_GOLDEN cannot pass silently; run again without it. A plain run never writes the file.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderPlanner } from "../layout/planner";
import { RecordingWriter } from "../layout/test-support";
import { buildPlanner } from "../model/builder";
import { rangeFor, type WeekStart } from "../model/dates";
import { request } from "../model/test-support";
import type { PlannerRequest } from "../model/types";
import { getProfile, ORIENTATIONS, PROFILE_IDS } from ".";

interface Numbers {
  readonly pages: number;
  readonly links: number;
  readonly outline: number;
}

interface Case {
  readonly name: string;
  readonly range: { readonly start: string; readonly end: string };
  readonly weekStart: WeekStart;
  readonly extraPages: PlannerRequest["extraPages"];
}

const none = { kind: "lined", after: "day", count: 0 } as const;

const CASES: readonly Case[] = [
  { name: "2026-W50", range: rangeFor("week", "2026-12-07"), weekStart: 1, extraPages: none },
  { name: "2026-12", range: rangeFor("month", "2026-12-01"), weekStart: 1, extraPages: none },
  { name: "2027", range: rangeFor("year", "2027-06-01"), weekStart: 1, extraPages: none },
  { name: "2026-12 sunday-start", range: rangeFor("month", "2026-12-01"), weekStart: 0, extraPages: none },
  { name: "2026-W50 extras after each day", range: rangeFor("week", "2026-12-07"), weekStart: 1, extraPages: { kind: "dotted", after: "day", count: 1 } },
];

const GOLDEN_FILE = new URL("./golden.json", import.meta.url);

function measure(profileId: string, orientation: "portrait" | "landscape", c: Case): Numbers {
  const model = buildPlanner(request({ range: c.range, weekStart: c.weekStart, extraPages: c.extraPages, orientation, profile: profileId }));
  const writer = new RecordingWriter();
  renderPlanner(writer, model, getProfile(profileId));
  return {
    pages: writer.pages.length,
    links: writer.ops.filter((op) => op.kind === "linkToPage" || op.kind === "linkToUri").length,
    outline: writer.outlines.length,
  };
}

const actual: Record<string, Numbers> = {};
for (const id of PROFILE_IDS) {
  for (const orientation of ORIENTATIONS) {
    for (const c of CASES) actual[`${id}/${orientation}/${c.name}`] = measure(id, orientation, c);
  }
}

describe("golden page, link and outline counts", () => {
  it("match golden.json for every profile, orientation and range", () => {
    if (process.env.UPDATE_GOLDEN === "1") {
      writeFileSync(GOLDEN_FILE, `${JSON.stringify(actual, null, 2)}\n`);
      // Never a pass: a leftover UPDATE_GOLDEN in a shell or a CI setting must not make the check silent.
      expect.fail("golden file rewritten, review the diff and run again without UPDATE_GOLDEN");
    }
    const golden = JSON.parse(readFileSync(GOLDEN_FILE, "utf8")) as Record<string, Numbers>;
    // Same keys first, so that a missing or extra case is named; then the numbers, as one diff.
    expect(Object.keys(actual).sort()).toEqual(Object.keys(golden).sort());
    expect(actual).toEqual(golden);
  });

  it("have the shape the model says, whatever golden.json holds: pages and outline do not depend on the profile", () => {
    for (const c of CASES) {
      const model = buildPlanner(request({ range: c.range, weekStart: c.weekStart, extraPages: c.extraPages }));
      const months = model.pages.filter((p) => p.kind === "month").length;
      const weeks = model.pages.filter((p) => p.kind === "week").length;
      for (const id of PROFILE_IDS) {
        for (const orientation of ORIENTATIONS) {
          const numbers = actual[`${id}/${orientation}/${c.name}`] as Numbers;
          expect(numbers.pages, `${id} ${orientation} ${c.name}`).toBe(model.pages.length);
          expect(numbers.outline, `${id} ${orientation} ${c.name}`).toBe(1 + months + weeks);
          expect(numbers.links, `${id} ${orientation} ${c.name}`).toBeGreaterThan(numbers.pages);
        }
      }
    }
  });

  it("keep the numbers of the three ranges the testing guide names", () => {
    const a5 = (name: string): Numbers => actual[`a5/portrait/${name}`] as Numbers;
    expect(a5("2026-W50").pages).toBe(1 + 1 + 1 + 7); // contents, December, the week, its 7 days
    expect(a5("2026-12").pages).toBe(1 + 1 + 5 + 31); // contents, month, 5 weeks (Mon 2026-11-30 to Mon 2026-12-28), 31 days
    expect(a5("2027").pages).toBe(1 + 12 + 53 + 365);
    expect(a5("2026-W50 extras after each day").pages).toBe(10 + 7);
  });
});
