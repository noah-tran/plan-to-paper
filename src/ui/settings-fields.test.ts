// The data behind the settings tab: its sections cover every stored setting once, every text is in the string table in
// sentence case, and a change is checked by the rules of src/settings.ts without touching the settings it is given.
import { describe, expect, it } from "vitest";
import { strings, UI_KEYS } from "../core/i18n";
import { PROFILE_IDS } from "../core/profiles";
import { DEFAULT_SETTINGS, normalizeSettings, type PlanToPaperSettings } from "../settings";
import { fieldTexts, repairedNoteText, SETTINGS_SECTIONS, type DropdownField, type SettingsField, type TextField, type ToggleField } from "./settings-fields";

const text = strings();
const FIELDS: readonly SettingsField[] = SETTINGS_SECTIONS.flatMap((section) => section.fields);
const field = <T extends SettingsField>(id: string): T => {
  const found = FIELDS.find((f) => f.id === id);
  if (!found) throw new Error(`no field ${id}`);
  return found as T;
};

/** The settings tab, in order: five sections and the settings of each. */
const LAYOUT: Record<string, string[]> = {
  output: ["output.folder", "output.fileNamePattern"],
  calendar: ["calendar.weekStart", "calendar.weekNumbers"],
  dailyNotes: ["dailyNotes.folder", "dailyNotes.dateFormat"],
  prefill: [
    "prefill.taskFormats.tasksEmoji",
    "prefill.taskFormats.inlineFields",
    "prefill.taskFormats.dayPlanner",
    "prefill.dateProperties",
    "prefill.excerptHeading",
    "prefill.dailyNoteLink",
  ],
  page: ["page.profile", "page.orientation", "page.leftHanded", "page.schedule.startHour", "page.schedule.endHour"],
};

describe("the sections", () => {
  it("are the five sections of the settings tab, with their settings", () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual(["output", "calendar", "dailyNotes", "prefill", "page"]);
    expect(Object.fromEntries(SETTINGS_SECTIONS.map((s) => [s.id, s.fields.map((f) => f.id)]))).toEqual(LAYOUT);
  });

  it("have headings that are sentence case, never repeat the plugin name and never say settings", () => {
    expect(SETTINGS_SECTIONS.map((s) => text.ui(s.heading))).toEqual(["Output", "Calendar", "Daily notes", "Prefill", "Page"]);
    for (const section of SETTINGS_SECTIONS) {
      const heading = text.ui(section.heading);
      expect(heading, heading).toMatch(/^[A-Z][a-z]*( [a-z]+)*$/);
      expect(heading.toLowerCase()).not.toContain("settings");
      expect(heading.toLowerCase().replace(/\s/g, "")).not.toContain("plantopaper");
    }
  });

  it("list every setting once", () => {
    const ids = FIELDS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(Object.values(LAYOUT).flat().length);
  });

  it("read each setting from the settings, as the value the control starts with", () => {
    for (const f of FIELDS) {
      const value = f.read(DEFAULT_SETTINGS);
      if (f.kind === "toggle") expect(typeof value, f.id).toBe("boolean");
      else expect(typeof value, f.id).toBe("string");
      if (f.kind === "dropdown") expect(f.options().map((o) => o.value), f.id).toContain(value);
    }
    expect(field<TextField>("output.folder").read(DEFAULT_SETTINGS)).toBe("Planners");
    expect(field<TextField>("prefill.dateProperties").read(DEFAULT_SETTINGS)).toBe("date, due, birthday");
    expect(field<DropdownField>("page.schedule.endHour").read(DEFAULT_SETTINGS)).toBe("21");
    expect(field<DropdownField>("calendar.weekStart").read(DEFAULT_SETTINGS)).toBe("1");
  });
});

describe("the texts", () => {
  it("are all in the string table, with a name that is sentence case and a description that is a sentence", () => {
    for (const f of FIELDS) {
      const { name, desc } = fieldTexts(f);
      expect(UI_KEYS, f.id).toEqual(expect.arrayContaining([f.name, f.desc]));
      expect(name, f.id).toMatch(/^[A-Z][^A-Z]*$/); // sentence case: only the first word is capitalised
      expect(name.toLowerCase(), f.id).not.toContain("setting");
      expect(desc, f.id).toMatch(/^[A-Z].*[.]$/);
      expect(desc).not.toMatch(/\{[a-z]+\}.*\{[a-z]+\}.*undefined/);
    }
  });

  it("fill in the tokens of the file name pattern and the tokens of the date format", () => {
    const pattern = fieldTexts(field("output.fileNamePattern")).desc;
    for (const token of ["{start}", "{end}", "{profile}", "{orientation}", "{kind}"]) expect(pattern, token).toContain(token);
    const dateFormat = fieldTexts(field("dailyNotes.dateFormat")).desc;
    for (const token of ["YYYY", "YY", "MMMM", "MMM", "MM", "M", "dddd", "ddd", "DD", "D"]) expect(dateFormat, token).toContain(token);
    expect(dateFormat).toContain("[brackets]");
  });

  it("have placeholders that are in the string table too", () => {
    for (const f of FIELDS) if (f.kind === "text" && f.placeholder !== undefined) expect(text.ui(f.placeholder), f.id).toMatch(/\S/);
  });
});

describe("the dropdowns", () => {
  it("offer the week starts, Monday first, named by the weekday names of the string table", () => {
    expect(field<DropdownField>("calendar.weekStart").options()).toEqual([
      { value: "1", label: "Monday" },
      { value: "0", label: "Sunday" },
    ]);
  });

  it("offer every profile by its display name from the string table", () => {
    const options = field<DropdownField>("page.profile").options();
    expect(options.map((o) => o.value)).toEqual([...PROFILE_IDS]);
    for (const option of options) expect(option.label).toBe(text.profileName(option.value));
    expect(options.map((o) => o.label)).toContain("A4 (print)");
  });

  it("offer both orientations", () => {
    expect(field<DropdownField>("page.orientation").options()).toEqual([
      { value: "portrait", label: "Portrait" },
      { value: "landscape", label: "Landscape" },
    ]);
  });

  it("offer the hours of the schedule: start 0 to 23, end 1 to 24, as the planner writes them", () => {
    const start = field<DropdownField>("page.schedule.startHour").options();
    const end = field<DropdownField>("page.schedule.endHour").options();
    expect(start).toHaveLength(24);
    expect(end).toHaveLength(24);
    expect(start[0]).toEqual({ value: "0", label: "00:00" });
    expect(start[23]).toEqual({ value: "23", label: "23:00" });
    expect(end[0]).toEqual({ value: "1", label: "01:00" });
    expect(end[23]).toEqual({ value: "24", label: "24:00" });
    expect(start.find((o) => o.value === "7")?.label).toBe(text.hour(7));
  });
});

describe("check: a valid change", () => {
  it("gives new settings with only that field changed, and leaves the settings it was given as they were", () => {
    const cases: [id: string, input: string | boolean, path: string[], expected: unknown][] = [
      ["output.folder", "Print/Planners", ["output", "folder"], "Print/Planners"],
      ["output.fileNamePattern", "plan {start}", ["output", "fileNamePattern"], "plan {start}"],
      ["calendar.weekStart", "0", ["calendar", "weekStart"], 0],
      ["calendar.weekNumbers", false, ["calendar", "weekNumbers"], false],
      ["dailyNotes.folder", "Journal", ["dailyNotes", "folder"], "Journal"],
      ["dailyNotes.dateFormat", "YYYY/MM/YYYY-MM-DD", ["dailyNotes", "dateFormat"], "YYYY/MM/YYYY-MM-DD"],
      ["prefill.taskFormats.tasksEmoji", false, ["prefill", "taskFormats", "tasksEmoji"], false],
      ["prefill.taskFormats.inlineFields", false, ["prefill", "taskFormats", "inlineFields"], false],
      ["prefill.taskFormats.dayPlanner", false, ["prefill", "taskFormats", "dayPlanner"], false],
      ["prefill.dateProperties", "start, deadline ,start", ["prefill", "dateProperties"], ["start", "deadline"]],
      ["prefill.excerptHeading", "## Summary", ["prefill", "excerptHeading"], "Summary"],
      ["prefill.dailyNoteLink", false, ["prefill", "dailyNoteLink"], false],
      ["page.profile", "a4", ["page", "profile"], "a4"],
      ["page.orientation", "landscape", ["page", "orientation"], "landscape"],
      ["page.leftHanded", true, ["page", "leftHanded"], true],
      ["page.schedule.startHour", "6", ["page", "schedule", "startHour"], 6],
      ["page.schedule.endHour", "22", ["page", "schedule", "endHour"], 22],
    ];
    expect(cases.map((c) => c[0]).sort()).toEqual(FIELDS.map((f) => f.id).sort());
    const before = JSON.stringify(DEFAULT_SETTINGS);
    for (const [id, input, path, expected] of cases) {
      const f = field(id);
      const result = f.kind === "toggle" ? f.check(DEFAULT_SETTINGS, input as boolean) : f.check(DEFAULT_SETTINGS, input as string);
      expect(result.ok, id).toBe(true);
      if (!result.ok) continue;
      expect(path.reduce<unknown>((v, key) => (v as Record<string, unknown>)[key], result.settings), id).toEqual(expected);
      expect(result.settings, id).not.toBe(DEFAULT_SETTINGS);
      // Everything else is as it was.
      const changed = JSON.parse(JSON.stringify(result.settings)) as Record<string, unknown>;
      const original = JSON.parse(before) as Record<string, unknown>;
      let target: Record<string, unknown> = changed;
      let source: Record<string, unknown> = original;
      for (const key of path.slice(0, -1)) {
        target = target[key] as Record<string, unknown>;
        source = source[key] as Record<string, unknown>;
      }
      target[path[path.length - 1] as string] = source[path[path.length - 1] as string];
      expect(changed, id).toEqual(original);
      expect(JSON.stringify(DEFAULT_SETTINGS), `${id} left the given settings alone`).toBe(before);
      // The result is a settings object that survives a restart: stored and read back, nothing needs repair.
      expect(normalizeSettings(JSON.parse(JSON.stringify(result.settings)))).toEqual({ settings: result.settings, repaired: [] });
    }
  });

  it("applies the changes one after the other", () => {
    let settings: PlanToPaperSettings = DEFAULT_SETTINGS;
    for (const [id, input] of [["page.schedule.endHour", "24"], ["page.schedule.startHour", "22"], ["calendar.weekStart", "0"]] as const) {
      const f = field<DropdownField>(id);
      const result = f.check(settings, input);
      if (!result.ok) throw new Error(`${id}: ${result.message}`);
      settings = result.settings;
    }
    expect(settings.page.schedule).toEqual({ startHour: 22, endHour: 24 });
    expect(settings.calendar.weekStart).toBe(0);
  });

  it("accepts the empty values that mean something", () => {
    expect(field<TextField>("output.folder").check(DEFAULT_SETTINGS, "").ok).toBe(true);
    expect(field<TextField>("dailyNotes.folder").check(DEFAULT_SETTINGS, "").ok).toBe(true);
    const none = field<TextField>("prefill.dateProperties").check(DEFAULT_SETTINGS, "");
    expect(none.ok && none.settings.prefill.dateProperties).toEqual([]);
    const noExcerpt = field<TextField>("prefill.excerptHeading").check(DEFAULT_SETTINGS, "");
    expect(noExcerpt.ok && noExcerpt.settings.prefill.excerptHeading).toBe("");
  });
});

describe("check: an invalid change", () => {
  const refused = (id: string, input: string, settings: PlanToPaperSettings = DEFAULT_SETTINGS): string => {
    const f = field<TextField | DropdownField>(id);
    const result = f.check(settings, input);
    if (result.ok) throw new Error(`${id}: ${JSON.stringify(input)} should be refused`);
    return result.message;
  };

  it("gives a message from the string table, and no settings", () => {
    expect(refused("output.folder", "a:b")).toBe(text.ui("folderBadCharacter", { char: ":" }));
    expect(refused("output.folder", "../x")).toBe(text.ui("folderBadPart"));
    expect(refused("output.fileNamePattern", "")).toBe(text.ui("fileNameEmpty"));
    expect(refused("output.fileNamePattern", "a/b")).toBe(text.ui("fileNameSeparator"));
    // The Windows device-name rule is the output folder's only: the daily notes folder is only read.
    expect(field<TextField>("dailyNotes.folder").check(DEFAULT_SETTINGS, "Journal/Aux")).toMatchObject({ ok: true, settings: { dailyNotes: { folder: "Journal/Aux" } } });
    expect(refused("output.folder", "Plans/CON")).toBe(text.ui("outputReservedName", { name: "CON" }));
    expect(refused("dailyNotes.folder", "a*b")).toBe(text.ui("folderBadCharacter", { char: "*" }));
    expect(refused("prefill.dateProperties", "a, b:c")).toContain("b:c");
    expect(refused("prefill.excerptHeading", "a\nb")).toBe(text.ui("excerptHeadingBad"));
    expect(refused("page.profile", "a3")).toBe(text.ui("profileUnknown", { id: "a3" }));
    expect(refused("page.orientation", "square")).toBe(text.ui("choiceUnknown"));
    expect(refused("calendar.weekStart", "2")).toBe(text.ui("choiceUnknown"));
    expect(refused("calendar.weekStart", "Monday")).toBe(text.ui("choiceUnknown"));
  });

  it("refuses a date format that has a token we do not support, and names it", () => {
    const message = refused("dailyNotes.dateFormat", "YYYY-MM-DD HH:mm");
    expect(message).toContain('"HH"');
    expect(refused("dailyNotes.dateFormat", "Do MMMM YYYY")).toContain('"Do"');
    expect(refused("dailyNotes.dateFormat", "")).toBe(text.ui("dateFormatEmpty"));
    expect(refused("dailyNotes.dateFormat", "YYYY-MM")).toBe(text.ui("dateFormatNeedsDay"));
  });

  it("refuses a start hour that is not before the end hour, and an end hour that is not after the start", () => {
    expect(refused("page.schedule.startHour", "21")).toBe(text.ui("hourOrder"));
    expect(refused("page.schedule.startHour", "22")).toBe(text.ui("hourOrder"));
    expect(refused("page.schedule.endHour", "7")).toBe(text.ui("hourOrder"));
    expect(refused("page.schedule.endHour", "3")).toBe(text.ui("hourOrder"));
    expect(refused("page.schedule.startHour", "25")).toBe(text.ui("hourRange"));
    expect(refused("page.schedule.endHour", "abc")).toBe(text.ui("hourRange"));
    expect(refused("page.schedule.endHour", "")).not.toBe(""); // "" is 0 as a number: still outside the order
  });

  it("checks the hours against the stored other hour", () => {
    const early: PlanToPaperSettings = { ...DEFAULT_SETTINGS, page: { ...DEFAULT_SETTINGS.page, schedule: { startHour: 5, endHour: 10 } } };
    expect(refused("page.schedule.startHour", "10", early)).toBe(text.ui("hourOrder"));
    expect(field<DropdownField>("page.schedule.startHour").check(early, "9").ok).toBe(true);
    expect(refused("page.schedule.endHour", "5", early)).toBe(text.ui("hourOrder"));
    expect(field<DropdownField>("page.schedule.endHour").check(early, "6").ok).toBe(true);
  });
});

describe("the live example of the date format", () => {
  const hint = (input: string, settings: PlanToPaperSettings = DEFAULT_SETTINGS): string => {
    const f = field<TextField>("dailyNotes.dateFormat");
    if (!f.hint) throw new Error("the date format has no hint");
    return f.hint(settings, input);
  };
  const withFolder = (folder: string): PlanToPaperSettings => ({ ...DEFAULT_SETTINGS, dailyNotes: { ...DEFAULT_SETTINGS.dailyNotes, folder } });

  it("shows the sample day and the note it gets, for a valid format", () => {
    expect(hint("YYYY-MM-DD")).toBe("Example: 7 December 2026 is the note 2026-12-07.md.");
    expect(hint("dddd, D MMMM YYYY")).toBe("Example: 7 December 2026 is the note Monday, 7 December 2026.md.");
    expect(hint("YYYY/MM/YYYY-MM-DD")).toBe("Example: 7 December 2026 is the note 2026/12/2026-12-07.md.");
    expect(hint("  YYYY-MM-DD  ")).toBe("Example: 7 December 2026 is the note 2026-12-07.md.");
  });

  it("includes the daily notes folder of the settings", () => {
    expect(hint("YYYY-MM-DD", withFolder("Daily"))).toBe("Example: 7 December 2026 is the note Daily/2026-12-07.md.");
    expect(hint("YYYY/MM/YYYY-MM-DD", withFolder("Journal/Daily"))).toContain("Journal/Daily/2026/12/2026-12-07.md");
  });

  it("shows an example of a format that works when the format is not valid (the inline example)", () => {
    for (const bad of ["HH:mm", "", "YYYY-MM", "Do MMMM YYYY", "YYYY:MM:DD", "[YYYY"]) {
      expect(hint(bad), bad).toBe("For example, YYYY-MM-DD makes 7 December 2026 the note 2026-12-07.md.");
    }
    expect(hint("HH", withFolder("Daily"))).toBe("For example, YYYY-MM-DD makes 7 December 2026 the note Daily/2026-12-07.md.");
  });

  it("is the only field with a live line", () => {
    expect(FIELDS.filter((f) => f.kind === "text" && f.hint !== undefined).map((f) => f.id)).toEqual(["dailyNotes.dateFormat"]);
  });
});

describe("toggles", () => {
  it("are applied as given", () => {
    for (const f of FIELDS.filter((x): x is ToggleField => x.kind === "toggle")) {
      for (const value of [true, false]) {
        const result = f.check(DEFAULT_SETTINGS, value);
        expect(result.ok, f.id).toBe(true);
        if (result.ok) expect(f.read(result.settings), f.id).toBe(value);
      }
    }
  });

  describe("the note about repaired values", () => {
    it("is absent when nothing was repaired", () => {
      expect(repairedNoteText([])).toBeUndefined();
    });

    it("names the settings as the tab does, in the order of the tab, never by the path in the code", () => {
      const note = repairedNoteText(["page.schedule.endHour", "output.folder", "calendar.weekStart"]);
      expect(note).toBe(
        `Some saved values were missing or not valid, so these settings use their defaults: ${[
          "output.folder",
          "calendar.weekStart",
          "page.schedule.endHour",
        ]
          .map((id) => text.ui(field(id).name))
          .join(", ")}.`,
      );
      expect(note).not.toContain("output.folder");
    });

    it("names every setting that the tab has", () => {
      const note = repairedNoteText(FIELDS.map((f) => f.id));
      for (const f of FIELDS) expect(note, f.id).toContain(text.ui(f.name));
    });

    it("gives the note about the version number when only that was repaired", () => {
      expect(repairedNoteText(["schemaVersion"])).toBe(text.ui("repairedVersion"));
    });
  });
});
