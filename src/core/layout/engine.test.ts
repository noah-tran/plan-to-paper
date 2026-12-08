// The day template drawn through a recording writer: where things go, what is cut, what is linked.
import { describe, expect, it } from "vitest";
import { contentBox, navigationBox, PROFILES, type PageProfile } from "../profiles";
import { loadTemplate } from "../templates";
import { drawBlock, type BlockSpec } from "./blocks";
import { obsidianUri } from "./blocks/dailyNoteLink";
import { createContext } from "./context";
import { renderDayPage } from "./engine";
import { parseTemplate } from "./spec";
import { outside, page, RecordingWriter, settings, task, type Op } from "./test-support";
import type { Box, LayoutItem } from "./types";

const template = loadTemplate("day.standard");
// The page-size-sensitive expectations below (lines per row, how much of a title is cut) are tuned to the two small
// pages; the print profiles a4 and letter, and landscape, are covered by src/core/profiles/fit.test.ts.
const profiles = [PROFILES.a5, PROFILES["eink-10in-3x4"]] as PageProfile[];

const render = (profile: PageProfile, input = page(), config = settings()): RecordingWriter => {
  const writer = new RecordingWriter();
  renderDayPage(writer, template, profile, input, config);
  return writer;
};

/** A day full of items, some with text far too long for any row. */
const busyItems = (): LayoutItem[] => [
  { kind: "event", text: "Standup", time: "09:00", end: "09:15" },
  { kind: "event", text: "Planning with a long title that cannot possibly fit next to the hour", time: "09:30" },
  { kind: "event", text: "Design review", time: "09:45" },
  { kind: "event", text: "Lunch", time: "12:00" },
  { kind: "event", text: "Too early", time: "03:00" },
  ...Array.from({ length: 14 }, (_, i) => task(`Task ${i + 1} ${"word ".repeat(30)}`)),
  task("Pay the invoice", { priority: 3 }),
  task("Call back", { priority: 1, done: true }),
  task("Write the report", { priority: 2 }),
  task("Send the slides", { priority: 2 }),
];

describe("page geometry", () => {
  it("has both profiles with the expected sizes", () => {
    expect(PROFILES.a5).toMatchObject({ width: 419.5, height: 595.3 });
    expect(PROFILES["eink-10in-3x4"]).toMatchObject({ width: 447.3, height: 596.4, toolbar: { side: "left", width: 30 } });
  });

  it("keeps the toolbar and the navigation strip out of the content box", () => {
    const eink = PROFILES["eink-10in-3x4"] as PageProfile;
    expect(contentBox(eink).x).toBe(14 + 30);
    expect(navigationBox(eink)).toMatchObject({ x: 447.3 - 14 - 26, width: 26 });
    for (const profile of profiles) {
      const content = contentBox(profile);
      const nav = navigationBox(profile);
      expect(content.x + content.width).toBeLessThanOrEqual(nav.x + 1e-9);
    }
  });
});

describe.each(profiles)("day page on $id", (profile) => {
  const area = contentBox(profile);

  it("adds one page of the profile's size under the page key", () => {
    const writer = render(profile);
    expect(writer.pages).toEqual([{ key: "day:2026-12-04", size: { width: profile.width, height: profile.height } }]);
  });

  it("draws and links only inside the content box (blank, busy, and without the daily note link)", () => {
    const variants: [string, RecordingWriter][] = [
      ["blank", render(profile)],
      ["busy", render(profile, page({ items: busyItems() }))],
      ["no link", render(profile, page({ items: busyItems() }), settings({ dailyNoteLink: { ...settings().dailyNoteLink, enabled: false } }))],
      ["long crumbs", render(profile, page({ links: { week: { to: "w", label: "Week ".repeat(30) }, month: { to: "m", label: "Month ".repeat(30) } } }))],
      ["full day", render(profile, page(), settings({ schedule: { startHour: 0, endHour: 24 } }))],
    ];
    for (const [name, writer] of variants) {
      expect(writer.ops.length, name).toBeGreaterThan(50);
      expect(outside(writer.ops, area), name).toEqual([]);
    }
  });

  it("starts the schedule at startHour and ends it at endHour, both from the settings", () => {
    for (const [startHour, endHour] of [[7, 21], [9, 17], [0, 24]] as const) {
      const writer = render(profile, page(), settings({ schedule: { startHour, endHour } }));
      const labels = writer.texts().filter((text) => /^\d\d:00$/.test(text));
      const expected = Array.from({ length: endHour - startHour }, (_, i) => `${String(startHour + i).padStart(2, "0")}:00`);
      expect(labels).toEqual(expected);
    }
  });

  it("draws one rule per hour boundary in the schedule column", () => {
    const writer = render(profile, page(), settings({ schedule: { startHour: 8, endHour: 12 } }));
    const half = area.x + area.width / 2;
    const rules = writer.ops.filter((op): op is Extract<Op, { kind: "line" }> => op.kind === "line" && op.y1 === op.y2 && op.x1 > area.x + 20 && op.x2 < half);
    expect(rules).toHaveLength(5);
  });

  it("puts timed events into their hour, and a row that cannot hold them all ends with +N more", () => {
    const events: LayoutItem[] = Array.from({ length: 6 }, (_, i) => ({ kind: "event" as const, text: `Meeting ${i + 1}`, time: "10:00" }));
    const writer = render(profile, page({ items: [...events, { kind: "event", text: "Lunch", time: "12:00" }] }));
    const texts = writer.texts();
    // A row of this size holds 3 lines on the a5 page and 4 on the e-ink page (the All day strip takes 19 pt from the hour rows), and the
    // last line is "+N more": 2 meetings are shown on a5 and 3 on the e-ink page.
    const shown = texts.filter((text) => text.startsWith("10:00 Meeting")).length;
    expect(shown).toBe(profile.id === "a5" ? 2 : 3);
    expect(texts).toContain(`+${6 - shown} more`);

    // Where they are: the schedule runs from 07:00, so its rules are 07:00, 08:00, ... 21:00 from the top.
    const half = area.x + area.width / 2;
    const rules = writer.ops
      .filter((op): op is Extract<Op, { kind: "line" }> => op.kind === "line" && op.y1 === op.y2 && op.x1 > area.x + 20 && op.x2 < half)
      .map((op) => op.y1)
      .sort((a, b) => a - b);
    expect(rules).toHaveLength(15);
    const textsAt = (match: (text: string) => boolean) =>
      writer.ops.filter((op): op is Extract<Op, { kind: "text" }> => op.kind === "text" && match(op.text));
    const inRow = (op: Extract<Op, { kind: "text" }>, row: number): void => {
      const [top, bottom] = [rules[row] as number, rules[row + 1] as number];
      expect(op.y, op.text).toBeGreaterThan(top);
      expect(op.y + op.size, op.text).toBeLessThan(bottom);
    };
    const lunch = textsAt((text) => text === "12:00 Lunch");
    expect(lunch).toHaveLength(1);
    inRow(lunch[0] as Extract<Op, { kind: "text" }>, 5); // 07 + 5 = 12
    const meetings = textsAt((text) => text.startsWith("10:00 Meeting") || text === `+${6 - shown} more`);
    expect(meetings).toHaveLength(shown + 1);
    for (const op of meetings) inRow(op, 3); // 07 + 3 = 10
    // The hour labels sit in their own rows too.
    inRow(textsAt((text) => text === "12:00")[0] as Extract<Op, { kind: "text" }>, 5);
    inRow(textsAt((text) => text === "10:00")[0] as Extract<Op, { kind: "text" }>, 3);
  });

  it("shows rows - 1 tasks and a +N more row when a checklist has more items than rows", () => {
    const tasks = Array.from({ length: 12 }, (_, i) => task(`Errand ${i + 1}`));
    const texts = render(profile, page({ items: tasks })).texts();
    expect(texts.filter((text) => text.startsWith("Errand"))).toEqual(Array.from({ length: 8 }, (_, i) => `Errand ${i + 1}`));
    expect(texts).toContain("+4 more"); // 12 tasks, 9 rows: 8 shown, 4 hidden
  });

  it("shows every item and no +N more row when the items just fit", () => {
    const tasks = Array.from({ length: 9 }, (_, i) => task(`Errand ${i + 1}`));
    const texts = render(profile, page({ items: tasks })).texts();
    expect(texts.filter((text) => text.startsWith("Errand"))).toHaveLength(9);
    expect(texts.some((text) => /^\+\d+ more$/.test(text))).toBe(false);
  });

  it("lists priority tasks first by priority, apart from the other tasks, with their own +N more", () => {
    const items = [
      task("Low", { priority: 1 }),
      task("Plain"),
      task("Top", { priority: 3 }),
      task("Mid", { priority: 2 }),
      task("Mid too", { priority: 2 }),
      { kind: "event" as const, text: "Not a task", time: "10:00" },
    ];
    const texts = render(profile, page({ items })).texts();
    expect(texts.slice(texts.indexOf("Priorities") + 1, texts.indexOf("Tasks"))).toEqual(["Top", "Mid", "+2 more"]);
    expect(texts).toContain("Plain");
    expect(texts).not.toContain("Not a task");
  });

  it("cuts text that is too wide with an ellipsis and keeps it inside its column", () => {
    const long = "A".repeat(200);
    const writer = render(profile, page({ items: [task(long)] }));
    const cut = writer.ops.find((op) => op.kind === "text" && op.text.startsWith("AA"));
    expect(cut).toBeDefined();
    if (cut?.kind !== "text") return;
    expect(cut.text.endsWith("…")).toBe(true);
    expect(cut.text.length).toBeLessThan(long.length);
    expect(cut.x + cut.width).toBeLessThanOrEqual(area.x + area.width + 1e-6);
  });

  it("cuts a long title and a long crumb, and links the crumb to the page it names", () => {
    const writer = render(
      profile,
      page({ links: { week: { to: "week:x", label: "W".repeat(300) }, month: { to: "month:x", label: "December 2026" } } }),
    );
    const crumb = writer.ops.find((op) => op.kind === "text" && op.text.startsWith("WW"));
    expect(crumb?.kind === "text" && crumb.text.endsWith("…")).toBe(true);
    expect(writer.ops.find((op) => op.kind === "linkToPage" && op.target === "week:x")).toBeDefined();
    // The crumbs take their share of the header, so the title is cut to what is left.
    const title = writer.ops.find((op) => op.kind === "text" && op.text.startsWith("Friday"));
    expect(title?.kind === "text" && title.text.endsWith("…")).toBe(true);
  });

  it("links the crumbs to the week and month keys of the input", () => {
    const writer = render(profile);
    const links = writer.ops.filter((op): op is Extract<Op, { kind: "linkToPage" }> => op.kind === "linkToPage");
    expect(links.map((l) => [l.target, l.label])).toEqual([
      ["week:2026-11-30", "Week 49"],
      ["month:2026-12", "December 2026"],
    ]);
    expect(writer.texts()).toEqual(expect.arrayContaining(["Week 49", "December 2026"]));
    for (const link of links) expect(link.width).toBeGreaterThan(0);
  });

  it("links the daily note with an ASCII obsidian URI", () => {
    const config = settings({
      dailyNoteLink: { enabled: true, vault: "Mein Tresor ü", pathFor: (date) => `Daily Notes/${date} – Fr.md` },
    });
    const writer = render(profile, page(), config);
    const link = writer.ops.find((op): op is Extract<Op, { kind: "linkToUri" }> => op.kind === "linkToUri");
    expect(link?.uri).toBe("obsidian://open?vault=Mein%20Tresor%20%C3%BC&file=Daily%20Notes%2F2026-12-04%20%E2%80%93%20Fr.md");
    expect(link?.uri).toMatch(/^[\x21-\x7e]+$/); // printable ASCII, no space
    expect(link?.label).toBe("Open daily note");
    expect(writer.texts()).toContain("Open daily note");
    const parsed = new URL(link?.uri ?? "");
    expect(parsed.searchParams.get("vault")).toBe("Mein Tresor ü");
    expect(parsed.searchParams.get("file")).toBe("Daily Notes/2026-12-04 – Fr.md");
  });

  it("draws nothing for the daily note link when it is disabled, and gives its space to the notes", () => {
    const enabled = render(profile);
    const disabled = render(profile, page(), settings({ dailyNoteLink: { ...settings().dailyNoteLink, enabled: false } }));
    expect(disabled.ops.some((op) => op.kind === "linkToUri")).toBe(false);
    expect(disabled.texts()).not.toContain("Open daily note");
    const dots = (w: RecordingWriter): number => w.ops.filter((op) => op.kind === "dot").length;
    expect(dots(disabled)).toBeGreaterThan(dots(enabled));
  });
});

describe("encoding", () => {
  it("percent-encodes to ASCII, including characters outside the BMP and lone surrogates", () => {
    expect(obsidianUri("V", "a b/c&d=e#f")).toBe("obsidian://open?vault=V&file=a%20b%2Fc%26d%3De%23f");
    expect(obsidianUri("V", "日本語/📅.md")).toBe("obsidian://open?vault=V&file=%E6%97%A5%E6%9C%AC%E8%AA%9E%2F%F0%9F%93%85.md");
    expect(obsidianUri("V", "bad\uD800.md")).toBe("obsidian://open?vault=V&file=bad%EF%BF%BD.md");
  });
});

describe("blocks stay in their box", () => {
  const ctx = (items: LayoutItem[]) => createContext(new RecordingWriter(), "test", page({ items }), settings());
  const draw = (block: BlockSpec, box: Box, items: LayoutItem[] = []): Op[] => {
    const c = ctx(items);
    drawBlock(block, c, box, "block");
    return (c.writer as RecordingWriter).ops;
  };
  const items = Array.from({ length: 30 }, (_, i) => task(`Item ${i} ${"x".repeat(100)}`));

  it("checklist", () => {
    const box = { x: 50, y: 100, width: 120, height: 14 + 4 * 17 };
    const ops = draw({ type: "checklist", title: "A very long title ".repeat(10), rows: 4, source: "items.tasks" }, box, items);
    expect(outside(ops, box)).toEqual([]);
  });

  it("dotGrid, whatever its size", () => {
    for (const [width, height] of [[200, 200], [37, 91], [10, 10], [3, 3]]) {
      const box = { x: 7.5, y: 11.25, width: width as number, height: height as number };
      const ops = draw({ type: "dotGrid", title: "Notes", fill: true, height: undefined, spacing: 14 }, box);
      expect(outside(ops, box)).toEqual([]);
    }
  });

  it("schedule, even in a very low box", () => {
    for (const height of [400, 120, 30, 5]) {
      const box = { x: 10, y: 20, width: 150, height };
      const events: LayoutItem[] = Array.from({ length: 9 }, (_, i) => ({ kind: "event" as const, text: "Meet ".repeat(20), time: `${9 + (i % 3)}:00` }));
      const ops = draw({ type: "schedule", startHour: 8, endHour: 14, allDayRows: 0 }, box, events);
      expect(outside(ops, box), `height ${height}`).toEqual([]);
    }
  });
});

describe("errors at render time", () => {
  it("rejects schedule hours from the settings that are out of range or in the wrong order", () => {
    const bad = (startHour: number, endHour: number): (() => void) => () =>
      render(PROFILES.a5 as PageProfile, page(), settings({ schedule: { startHour, endHour } }));
    expect(bad(-1, 20)).toThrow('Template "day.standard": columns[0].blocks[0].startHour must be an integer from 0 to 24 (got -1)');
    expect(bad(8, 25)).toThrow('Template "day.standard": columns[0].blocks[0].endHour must be an integer from 0 to 24 (got 25)');
    expect(bad(9, 9)).toThrow('Template "day.standard": columns[0].blocks[0].endHour must be greater than startHour');
    expect(bad(12, 8)).toThrow('Template "day.standard": columns[0].blocks[0].endHour must be greater than startHour');
    expect(bad(7.5, 20)).toThrow("columns[0].blocks[0].startHour");
  });

  it("throws instead of drawing a block into a column that is too narrow for it", () => {
    const narrow = (block: object) =>
      parseTemplate({
        schemaVersion: 1,
        id: "day.narrow",
        kind: "day",
        header: { type: "header", title: "{date}", crumbs: [] },
        columns: [
          { width: 0.05, blocks: [block] },
          { width: 0.95, blocks: [{ type: "dotGrid", fill: true }] },
        ],
      });
    for (const profile of Object.values(PROFILES)) {
      const render = (block: object) => () => renderDayPage(new RecordingWriter(), narrow(block), profile, page(), settings());
      const head = 'Template "day.narrow": columns[0].blocks[0] needs a column at least ';
      expect(render({ type: "schedule", startHour: 8, endHour: 12 })).toThrow(`${head}70.0 pt wide but it is `);
      expect(render({ type: "schedule", startHour: 8, endHour: 12 })).toThrow(`pt wide on profile "${profile.id}"`);
      expect(render({ type: "checklist", title: "T", rows: 2 })).toThrow(`${head}40.0 pt wide`);
    }
  });

  it("rejects a date that is not an ISO calendar date", () => {
    expect(() => render(PROFILES.a5 as PageProfile, page({ date: "2026-02-30" }))).toThrow('"2026-02-30" is not an ISO date');
  });

  it("names the template and the column when its fixed blocks do not fit", () => {
    const tall = parseTemplate({
      schemaVersion: 1,
      id: "day.tall",
      kind: "day",
      header: { type: "header", title: "{date}", crumbs: [] },
      columns: [{ width: 1, blocks: [{ type: "checklist", title: "Many", rows: 100 }] }],
    });
    expect(() => renderDayPage(new RecordingWriter(), tall, PROFILES.a5 as PageProfile, page(), settings())).toThrow(
      /^Template "day\.tall": columns\[0\] needs 1714\.0 pt of height but only \d+\.\d pt fit on profile "a5"$/,
    );
  });
});
