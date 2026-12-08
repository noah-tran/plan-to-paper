// The sample planners of the PDF check: fixed requests, fixed vault items and a fixed
// creation date, drawn through the real PDFKit adapter and read back with pdf.js. Test code only: it uses Node APIs.
import { createPdfWriter } from "../../src/pdf/pdfkit-adapter";
import { readPdf, testFonts, type ReadPdf } from "../../src/pdf/test-support";
import { renderPlanner } from "../../src/core/layout/planner";
import { buildPlanner } from "../../src/core/model/builder";
import { addDays, rangeFor, type WeekStart } from "../../src/core/model/dates";
import { item, request } from "../../src/core/model/test-support";
import type { ISODate, PlannerItem, PlannerModel, PlannerRequest } from "../../src/core/model/types";
import { getProfile, type Orientation } from "../../src/core/profiles";

export const CREATED = new Date("2026-12-04T10:00:00Z");

/** The vault name and the daily-note path of every sample request, as they appear in the obsidian:// links. */
export const VAULT = "Sample Vault";
export const dailyNoteUri = (date: ISODate): string => `obsidian://open?vault=Sample%20Vault&file=Daily%2F${date}.md`;

/** The text of the one vault item with characters the font does not have: two CJK letters and an emoji. */
export const FALLBACK_TEXT = "Lunch 東京 🍣 menu";
/** Its three code points that the writer must replace, ascending: 京, 東 and the sushi emoji. */
export const FALLBACK_CODE_POINTS: readonly number[] = [0x4eac, 0x6771, 0x1f363];
export const LONG_TEXT = `A really long errand that has to be cut to fit ${"and goes on for a while ".repeat(6)}`;

/**
 * The sample vault items of the week that starts on `monday`: tasks with priorities, a done and a plain task, a long
 * text, timed events with and without an end, a date, the item with characters outside the font and a quiet day.
 */
export function sampleItems(monday: ISODate): PlannerItem[] {
  const day = (n: number): ISODate => addDays(monday, n);
  return [
    item(monday, "Pay the invoice", { priority: 3 }),
    item(monday, "Book flights", { priority: 2 }),
    item(monday, "Water the plants", { priority: 1 }),
    item(monday, "Buy stamps"),
    item(monday, "Call the bank", { done: true }),
    item(monday, LONG_TEXT),
    item(monday, FALLBACK_TEXT),
    item(monday, "Standup", { kind: "event", time: "09:00", end: "09:15" }),
    item(monday, "Dentist", { kind: "event", time: "15:30" }),
    item(monday, "Design review with the whole team and the new hires", { kind: "event", time: "11:00", end: "12:30" }),
    item(monday, "Sam's birthday", { kind: "date" }),
    // A quiet day: everything fits in a month cell and a week row.
    item(day(1), "Passport"),
    item(day(1), "Physio", { kind: "event", time: "15:30" }),
  ];
}

export interface CheckCase {
  readonly name: string;
  readonly profile: string;
  readonly orientation: Orientation;
  /** "2026-W50", "2026-12" or "2027": which golden range the case belongs to. */
  readonly range: "2026-W50" | "2026-12" | "2027";
  readonly weekStart: WeekStart;
  readonly leftHanded: boolean;
  readonly extraPages: PlannerRequest["extraPages"];
}

const RANGES = {
  "2026-W50": { range: rangeFor("week", "2026-12-07"), monday: "2026-12-07" },
  "2026-12": { range: rangeFor("month", "2026-12-01"), monday: "2026-12-07" },
  "2027": { range: rangeFor("year", "2027-06-01"), monday: "2027-06-07" },
} as const;

const NO_EXTRAS = { kind: "lined", after: "day", count: 0 } as const;
const PROFILES = ["a5", "eink-10in-3x4", "a4", "letter"] as const;

const base = (profile: string, range: CheckCase["range"]): CheckCase => ({
  name: `${profile}/portrait/${range}`,
  profile,
  orientation: "portrait",
  range,
  weekStart: 1,
  leftHanded: false,
  extraPages: NO_EXTRAS,
});

/** Golden planners: the three ranges on each of the four profiles in portrait. */
const GOLDEN_CASES: readonly CheckCase[] = (["2026-W50", "2026-12", "2027"] as const).flatMap((range) => PROFILES.map((profile) => base(profile, range)));

/** Variations: landscape, left-handed with a Sunday start, and extra writing pages of two kinds. */
const VARIATIONS: readonly CheckCase[] = [
  { ...base("a5", "2026-W50"), name: "a5/landscape/2026-W50", orientation: "landscape" },
  { ...base("eink-10in-3x4", "2026-12"), name: "eink-10in-3x4/portrait/2026-12 left-handed sunday-start", weekStart: 0, leftHanded: true },
  { ...base("letter", "2026-W50"), name: "letter/portrait/2026-W50 extras after each day", extraPages: { kind: "dotted", after: "day", count: 1 } },
  { ...base("a4", "2026-12"), name: "a4/landscape/2026-12 extras after each week", orientation: "landscape", extraPages: { kind: "grid", after: "week", count: 2 } },
];

export const CASES: readonly CheckCase[] = [...GOLDEN_CASES, ...VARIATIONS];

export interface Built {
  readonly spec: CheckCase;
  readonly model: PlannerModel;
  readonly pdf: ReadPdf;
  readonly bytes: number;
  readonly fallbackCount: number;
  readonly fallbackCodePoints: readonly number[];
}

/** Builds the model of a case, draws it through the PDFKit adapter and reads the PDF back with pdf.js. */
export async function build(spec: CheckCase): Promise<Built> {
  const { range, monday } = RANGES[spec.range];
  const model = buildPlanner(
    request({
      range,
      profile: spec.profile,
      orientation: spec.orientation,
      mode: "prefilled",
      weekStart: spec.weekStart,
      leftHanded: spec.leftHanded,
      extraPages: spec.extraPages,
      dailyNoteLink: { enabled: true, vault: VAULT, pathFor: (date) => `Daily/${date}.md` },
    }),
    sampleItems(monday),
  );
  const writer = createPdfWriter({ fonts: testFonts(), metadata: { creationDate: CREATED } });
  renderPlanner(writer, model, getProfile(spec.profile));
  const bytes = await writer.save();
  return { spec, model, pdf: await readPdf(bytes), bytes: bytes.length, fallbackCount: writer.fallbackCount, fallbackCodePoints: writer.fallbackCodePoints };
}
