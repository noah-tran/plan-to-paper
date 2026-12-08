// The stored settings: defaults, repair of whatever data.json holds, every validator, and the mapping to the
// planner request.
import { describe, expect, it } from "vitest";
import { strings } from "./core/i18n";
import { buildPlanner } from "./core/model/builder";
import { request } from "./core/model/test-support";
import { getProfile, PROFILE_IDS } from "./core/profiles";
import {
  dailyNotePath,
  DEFAULT_SETTINGS,
  normalizeSettings,
  requestDefaults,
  SETTINGS_SCHEMA_VERSION,
  validateDateFormat,
  validateFileNamePattern,
  validateFolder,
  validateOutputFolder,
  validateHeading,
  validateHour,
  validateOrientation,
  validateProfile,
  validatePropertyName,
  validatePropertyNames,
  validateSchedule,
  validateWeekStart,
  type PlanToPaperSettings,
} from "./settings";

const text = strings();

/** Every field of the settings, by path (a field is a leaf), written out here and not read from the code. */
const FIELD_PATHS = [
  "output.folder",
  "output.fileNamePattern",
  "calendar.weekStart",
  "calendar.weekNumbers",
  "dailyNotes.folder",
  "dailyNotes.dateFormat",
  "prefill.taskFormats.tasksEmoji",
  "prefill.taskFormats.inlineFields",
  "prefill.taskFormats.dayPlanner",
  "prefill.dateProperties",
  "prefill.excerptHeading",
  "prefill.dailyNoteLink",
  "page.profile",
  "page.orientation",
  "page.leftHanded",
  "page.schedule.startHour",
  "page.schedule.endHour",
];

/** Settings that differ from the defaults in every field. */
const CUSTOM: PlanToPaperSettings = {
  schemaVersion: 1,
  output: { folder: "Print/Planners", fileNamePattern: "plan {start}" },
  calendar: { weekStart: 0, weekNumbers: false },
  dailyNotes: { folder: "Journal", dateFormat: "YYYY/MM/YYYY-MM-DD" },
  prefill: {
    taskFormats: { tasksEmoji: false, inlineFields: false, dayPlanner: false },
    dateProperties: ["start", "deadline"],
    excerptHeading: "Summary",
    dailyNoteLink: false,
  },
  page: { profile: "eink-10in-3x4", orientation: "landscape", leftHanded: true, schedule: { startHour: 6, endHour: 22 } },
};

const get = (settings: unknown, path: string): unknown => path.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], settings);

describe("DEFAULT_SETTINGS", () => {
  it("holds the documented default values", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      schemaVersion: 1,
      output: { folder: "Planners", fileNamePattern: "planner-{start}_{end}-{profile}" },
      calendar: { weekStart: 1, weekNumbers: true },
      dailyNotes: { folder: "", dateFormat: "YYYY-MM-DD" },
      prefill: {
        taskFormats: { tasksEmoji: true, inlineFields: true, dayPlanner: true },
        dateProperties: ["date", "due", "birthday"],
        excerptHeading: "Notes",
        dailyNoteLink: true,
      },
      page: { profile: "a5", orientation: "portrait", leftHanded: false, schedule: { startHour: 7, endHour: 21 } },
    });
    expect(SETTINGS_SCHEMA_VERSION).toBe(1);
  });

  it("has a value for every field, and only the fields that the tests list", () => {
    for (const path of FIELD_PATHS) expect(get(DEFAULT_SETTINGS, path), path).not.toBeUndefined();
    const leaves = (value: unknown, prefix: string): string[] =>
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? Object.entries(value).flatMap(([key, child]) => leaves(child, prefix === "" ? key : `${prefix}.${key}`))
        : [prefix];
    expect(leaves(DEFAULT_SETTINGS, "").filter((p) => p !== "schemaVersion").sort()).toEqual([...FIELD_PATHS].sort());
  });

  it("is frozen all the way down", () => {
    const frozen = [DEFAULT_SETTINGS, DEFAULT_SETTINGS.output, DEFAULT_SETTINGS.calendar, DEFAULT_SETTINGS.dailyNotes, DEFAULT_SETTINGS.prefill, DEFAULT_SETTINGS.prefill.taskFormats, DEFAULT_SETTINGS.prefill.dateProperties, DEFAULT_SETTINGS.page, DEFAULT_SETTINGS.page.schedule];
    for (const object of frozen) expect(Object.isFrozen(object)).toBe(true);
    expect(() => {
      (DEFAULT_SETTINGS.output as { folder: string }).folder = "x";
    }).toThrow(TypeError);
    expect(() => (DEFAULT_SETTINGS.prefill.dateProperties as string[]).push("x")).toThrow(TypeError);
    expect(() => {
      (DEFAULT_SETTINGS.page.schedule as { endHour: number }).endHour = 5;
    }).toThrow(TypeError);
  });

  it("is valid by every rule that the settings tab applies", () => {
    expect(validateFolder(DEFAULT_SETTINGS.output.folder)).toEqual({ ok: true, value: "Planners" });
    expect(validateFolder(DEFAULT_SETTINGS.dailyNotes.folder)).toEqual({ ok: true, value: "" });
    expect(validateFileNamePattern(DEFAULT_SETTINGS.output.fileNamePattern).ok).toBe(true);
    expect(validateDateFormat(DEFAULT_SETTINGS.dailyNotes.dateFormat).ok).toBe(true);
    expect(validatePropertyNames(DEFAULT_SETTINGS.prefill.dateProperties.join(", "))).toEqual({ ok: true, value: ["date", "due", "birthday"] });
    expect(validateHeading(DEFAULT_SETTINGS.prefill.excerptHeading).ok).toBe(true);
    expect(validateProfile(DEFAULT_SETTINGS.page.profile).ok).toBe(true);
    expect(validateSchedule(7, 21).ok).toBe(true);
    expect(normalizeSettings(DEFAULT_SETTINGS)).toEqual({ settings: DEFAULT_SETTINGS, repaired: [] });
  });

  it("starts the schedule where the default profile starts its own", () => {
    expect(PROFILE_IDS).toContain(DEFAULT_SETTINGS.page.profile);
    expect(DEFAULT_SETTINGS.page.schedule).toEqual(getProfile(DEFAULT_SETTINGS.page.profile).defaults.schedule);
    expect(getProfile("a5").defaults.schedule).toEqual({ startHour: 7, endHour: 21 });
  });
});

describe("normalizeSettings: good data", () => {
  it("gives the defaults, and nothing to report, when there is no data yet", () => {
    for (const raw of [null, undefined]) {
      const result = normalizeSettings(raw);
      expect(result.settings).toEqual(DEFAULT_SETTINGS);
      expect(result.repaired).toEqual([]);
    }
  });

  it("returns a copy: changing it never changes the defaults", () => {
    const { settings } = normalizeSettings(null);
    expect(settings).not.toBe(DEFAULT_SETTINGS);
    expect(settings.prefill.dateProperties).not.toBe(DEFAULT_SETTINGS.prefill.dateProperties);
    expect(Object.isFrozen(settings)).toBe(false);
    (settings.prefill.dateProperties as string[]).push("extra");
    (settings.output as { folder: string }).folder = "Changed";
    expect(DEFAULT_SETTINGS.prefill.dateProperties).toEqual(["date", "due", "birthday"]);
    expect(DEFAULT_SETTINGS.output.folder).toBe("Planners");
    expect(normalizeSettings(null).settings.prefill.dateProperties).toEqual(["date", "due", "birthday"]);
  });

  it("reads back every field of settings that were stored, through JSON like data.json", () => {
    const stored: unknown = JSON.parse(JSON.stringify(CUSTOM));
    expect(normalizeSettings(stored)).toEqual({ settings: CUSTOM, repaired: [] });
  });

  it("changes a value only by its validator: folders and names come back tidied", () => {
    const { settings, repaired } = normalizeSettings({
      ...CUSTOM,
      output: { folder: " /Print//Planners/ ", fileNamePattern: "  plan {start}  " },
      prefill: { ...CUSTOM.prefill, dateProperties: [" start ", "deadline", "start"], excerptHeading: "## Summary" },
    });
    expect(settings.output).toEqual({ folder: "Print/Planners", fileNamePattern: "plan {start}" });
    expect(settings.prefill.dateProperties).toEqual(["start", "deadline"]);
    expect(settings.prefill.excerptHeading).toBe("Summary");
    expect(repaired).toEqual([]);
  });

  it("accepts empty values where they mean something: the vault root, no properties, no excerpt", () => {
    const { settings, repaired } = normalizeSettings({
      ...CUSTOM,
      output: { ...CUSTOM.output, folder: "" },
      prefill: { ...CUSTOM.prefill, dateProperties: [], excerptHeading: "" },
    });
    expect(settings.output.folder).toBe("");
    expect(settings.prefill.dateProperties).toEqual([]);
    expect(settings.prefill.excerptHeading).toBe("");
    expect(repaired).toEqual([]);
  });

  it("accepts every known profile, both orientations and both week starts", () => {
    for (const profile of PROFILE_IDS) for (const orientation of ["portrait", "landscape"] as const) for (const weekStart of [0, 1] as const) {
      const raw = { ...CUSTOM, calendar: { ...CUSTOM.calendar, weekStart }, page: { ...CUSTOM.page, profile, orientation } };
      expect(normalizeSettings(raw)).toEqual({ settings: raw, repaired: [] });
    }
  });
});

describe("normalizeSettings: garbage", () => {
  const ALL = ["schemaVersion", ...FIELD_PATHS];

  it.each([
    ["an array", []],
    ["an array of settings", [CUSTOM]],
    ["a string", "settings"],
    ["a number", 42],
    ["true", true],
    ["a function", () => CUSTOM],
    ["an empty object", {}],
    ["an object with only unknown keys", { colour: "red", __proto__: { x: 1 } }],
  ])("falls back to the defaults for %s, and names every field", (_name, raw) => {
    const result = normalizeSettings(raw);
    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect([...result.repaired].sort()).toEqual([...ALL].sort());
  });

  it("repairs the sections that are not objects, field by field", () => {
    const { settings, repaired } = normalizeSettings({ schemaVersion: 1, output: "Planners", calendar: [], dailyNotes: null, prefill: 3, page: true });
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect([...repaired].sort()).toEqual([...FIELD_PATHS].sort());
  });

  it("keeps the good fields of a partial object, and reports the missing ones", () => {
    const { settings, repaired } = normalizeSettings({ schemaVersion: 1, output: { folder: "Docs" }, page: { profile: "a4" } });
    expect(settings.output).toEqual({ folder: "Docs", fileNamePattern: DEFAULT_SETTINGS.output.fileNamePattern });
    expect(settings.page.profile).toBe("a4");
    expect(settings.page.orientation).toBe("portrait");
    expect(settings.calendar).toEqual(DEFAULT_SETTINGS.calendar);
    expect(repaired).not.toContain("output.folder");
    expect(repaired).not.toContain("page.profile");
    expect(repaired).not.toContain("schemaVersion");
    expect(repaired).toContain("output.fileNamePattern");
    expect(repaired).toContain("page.schedule.startHour");
    expect(repaired).toHaveLength(FIELD_PATHS.length - 2);
  });

  it("reports a missing schema version, and one that is not a whole number from 1", () => {
    const withoutVersion: Record<string, unknown> = { ...CUSTOM };
    delete withoutVersion.schemaVersion;
    expect(normalizeSettings(withoutVersion)).toEqual({ settings: CUSTOM, repaired: ["schemaVersion"] });
    for (const version of ["1", 0, -1, 1.5, null, {}, [1], NaN]) {
      expect(normalizeSettings({ ...CUSTOM, schemaVersion: version }).repaired, String(version)).toEqual(["schemaVersion"]);
    }
  });

  it("repairs each field that has the wrong type, and only that field", () => {
    const wrong: [path: string, edit: (s: Record<string, Record<string, unknown>>) => void][] = [
      ["output.folder", (s) => void (s.output!.folder = 5)],
      ["output.fileNamePattern", (s) => void (s.output!.fileNamePattern = ["a"])],
      ["calendar.weekStart", (s) => void (s.calendar!.weekStart = "1")],
      ["calendar.weekNumbers", (s) => void (s.calendar!.weekNumbers = "yes")],
      ["dailyNotes.folder", (s) => void (s.dailyNotes!.folder = null)],
      ["dailyNotes.dateFormat", (s) => void (s.dailyNotes!.dateFormat = 7)],
      ["prefill.dateProperties", (s) => void (s.prefill!.dateProperties = "date, due")],
      ["prefill.excerptHeading", (s) => void (s.prefill!.excerptHeading = {})],
      ["prefill.dailyNoteLink", (s) => void (s.prefill!.dailyNoteLink = 1)],
      ["page.profile", (s) => void (s.page!.profile = 4)],
      ["page.orientation", (s) => void (s.page!.orientation = true)],
      ["page.leftHanded", (s) => void (s.page!.leftHanded = "false")],
      ["page.schedule.startHour", (s) => void ((s.page!.schedule as Record<string, unknown>).startHour = "6")],
      ["page.schedule.endHour", (s) => void ((s.page!.schedule as Record<string, unknown>).endHour = null)],
    ];
    for (const [path, edit] of wrong) {
      const raw = JSON.parse(JSON.stringify(CUSTOM)) as Record<string, Record<string, unknown>>;
      edit(raw);
      const result = normalizeSettings(raw);
      expect(result.repaired, path).toContain(path);
      expect(get(result.settings, path), path).toEqual(get(DEFAULT_SETTINGS, path));
      // Every other field is as it was stored (the schedule is a pair, so its two hours are judged together).
      for (const other of FIELD_PATHS.filter((p) => p !== path && !(p.startsWith("page.schedule") && path.startsWith("page.schedule")))) {
        expect(get(result.settings, other), `${path} wrong, ${other}`).toEqual(get(CUSTOM, other));
      }
    }
    for (const taskFormat of ["tasksEmoji", "inlineFields", "dayPlanner"]) {
      const raw = JSON.parse(JSON.stringify(CUSTOM)) as { prefill: { taskFormats: Record<string, unknown> } };
      raw.prefill.taskFormats[taskFormat] = "on";
      const result = normalizeSettings(raw);
      expect(result.repaired).toEqual([`prefill.taskFormats.${taskFormat}`]);
      expect(get(result.settings, `prefill.taskFormats.${taskFormat}`)).toBe(true); // the default
    }
  });

  it("repairs a profile that does not exist", () => {
    for (const profile of ["a3", "", "A4", "toString", "constructor", "__proto__"]) {
      const result = normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, profile } });
      expect(result.repaired, profile).toEqual(["page.profile"]);
      expect(result.settings.page.profile).toBe("a5");
    }
  });

  it("repairs an orientation and a week start that are not one of the two", () => {
    expect(normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, orientation: "square" } }).repaired).toEqual(["page.orientation"]);
    expect(normalizeSettings({ ...CUSTOM, calendar: { ...CUSTOM.calendar, weekStart: 2 } }).repaired).toEqual(["calendar.weekStart"]);
    expect(normalizeSettings({ ...CUSTOM, calendar: { ...CUSTOM.calendar, weekStart: -1 } }).repaired).toEqual(["calendar.weekStart"]);
  });

  it("repairs hours outside 0 to 24 and hours that are not whole numbers", () => {
    for (const bad of [-1, 25, 100, 7.5, NaN, Infinity, -Infinity]) {
      const start = normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, schedule: { startHour: bad, endHour: 22 } } });
      expect(start.repaired, `start ${bad}`).toEqual(["page.schedule.startHour"]);
      expect(start.settings.page.schedule).toEqual({ startHour: 7, endHour: 22 });
      const end = normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, schedule: { startHour: 6, endHour: bad } } });
      expect(end.repaired, `end ${bad}`).toEqual(["page.schedule.endHour"]);
      expect(end.settings.page.schedule).toEqual({ startHour: 6, endHour: 21 });
    }
    // The whole day, and its edges, are fine.
    expect(normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, schedule: { startHour: 0, endHour: 24 } } }).repaired).toEqual([]);
    expect(normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, schedule: { startHour: 23, endHour: 24 } } }).repaired).toEqual([]);
  });

  it("repairs a start hour that is not before the end hour, in both fields", () => {
    for (const [startHour, endHour] of [[7, 7], [22, 7], [24, 24], [0, 0], [13, 12]]) {
      const { settings, repaired } = normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, schedule: { startHour, endHour } } });
      expect(repaired.sort(), `${startHour}-${endHour}`).toEqual(["page.schedule.endHour", "page.schedule.startHour"]);
      expect(settings.page.schedule).toEqual({ startHour: 7, endHour: 21 });
    }
    // One hour that is bad, and the other one then does not fit the default: both go back.
    const { settings, repaired } = normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, schedule: { startHour: "x", endHour: 5 } } });
    expect(settings.page.schedule).toEqual({ startHour: 7, endHour: 21 });
    expect(repaired.sort()).toEqual(["page.schedule.endHour", "page.schedule.startHour"]);
  });

  it("repairs empty and invalid property names, and the whole list with them", () => {
    for (const list of [["date", ""], ["  "], [5], [null], ["a:b"], ["a\nb"], ["x".repeat(65)], [["date"]], [{}]]) {
      const { settings, repaired } = normalizeSettings({ ...CUSTOM, prefill: { ...CUSTOM.prefill, dateProperties: list } });
      expect(repaired, JSON.stringify(list)).toEqual(["prefill.dateProperties"]);
      expect(settings.prefill.dateProperties).toEqual(["date", "due", "birthday"]);
    }
    expect(normalizeSettings({ ...CUSTOM, prefill: { ...CUSTOM.prefill, dateProperties: [" due ", "due", "start"] } }).settings.prefill.dateProperties).toEqual(["due", "start"]);
  });

  it("repairs a folder, a pattern, a format and a heading that break their rules", () => {
    const cases: [path: string, section: string, key: string, value: unknown][] = [
      ["output.folder", "output", "folder", "a:b"],
      ["output.folder", "output", "folder", "../up"],
      ["output.folder", "output", "folder", "Plans/CON"],
      ["output.fileNamePattern", "output", "fileNamePattern", ""],
      ["output.fileNamePattern", "output", "fileNamePattern", "a/b"],
      ["output.fileNamePattern", "output", "fileNamePattern", "planner-{strat}"],
      ["output.fileNamePattern", "output", "fileNamePattern", "planner-{start"],
      ["dailyNotes.folder", "dailyNotes", "folder", ".hidden"],
      ["dailyNotes.dateFormat", "dailyNotes", "dateFormat", "HH:mm"],
      ["dailyNotes.dateFormat", "dailyNotes", "dateFormat", "YYYY-MM"],
      ["prefill.excerptHeading", "prefill", "excerptHeading", "two\nlines"],
    ];
    for (const [path, section, key, value] of cases) {
      const raw = JSON.parse(JSON.stringify(CUSTOM)) as Record<string, Record<string, unknown>>;
      raw[section]![key] = value;
      const result = normalizeSettings(raw);
      expect(result.repaired, `${path}: ${JSON.stringify(value)}`).toEqual([path]);
      expect(get(result.settings, path)).toEqual(get(DEFAULT_SETTINGS, path));
    }
  });

  it("drops keys that are not settings", () => {
    const { settings, repaired } = normalizeSettings({
      ...CUSTOM,
      extra: 1,
      output: { ...CUSTOM.output, colour: "red" },
      prefill: { ...CUSTOM.prefill, taskFormats: { ...CUSTOM.prefill.taskFormats, markdown: true } },
    });
    expect(settings).toEqual(CUSTOM);
    expect(JSON.stringify(settings)).not.toMatch(/extra|colour|markdown/);
    expect(repaired).toEqual([]);
  });
});

describe("normalizeSettings: a newer version", () => {
  it("keeps the fields it knows, drops the others and reports the version", () => {
    const raw = { ...CUSTOM, schemaVersion: 2, output: { ...CUSTOM.output, compression: "high" }, newSection: { a: 1 } };
    const result = normalizeSettings(raw);
    expect(result.settings).toEqual(CUSTOM);
    expect(result.settings.schemaVersion).toBe(1);
    expect(result.repaired).toEqual(["schemaVersion"]);
  });

  it("still repairs the fields that are not valid in a newer file", () => {
    const result = normalizeSettings({ ...CUSTOM, schemaVersion: 99, page: { ...CUSTOM.page, profile: "a3-plus" } });
    expect(result.settings.page.profile).toBe("a5");
    expect(result.repaired.sort()).toEqual(["page.profile", "schemaVersion"]);
  });
});

describe("normalizeSettings: hostile data", () => {
  const polluted = (): unknown => ({} as Record<string, unknown>)["polluted"];

  it("does not read __proto__ or constructor, and never changes Object.prototype", () => {
    const raw = JSON.parse(
      `{"__proto__":{"polluted":"yes","output":{"folder":"Evil"}},"constructor":{"prototype":{"polluted":"yes"}},` +
        `"output":{"__proto__":{"folder":"Evil","polluted":"yes"},"constructor":"Evil"},"prefill":{"__proto__":{"dateProperties":["evil"]},"taskFormats":{"__proto__":{"tasksEmoji":false}}}}`,
    ) as unknown;
    const { settings, repaired } = normalizeSettings(raw);
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(repaired.length).toBeGreaterThan(0);
    expect(polluted()).toBeUndefined();
    expect(Object.getPrototypeOf(settings)).toBe(Object.prototype);
    expect(Object.keys(settings).sort()).toEqual(["calendar", "dailyNotes", "output", "page", "prefill", "schemaVersion"]);
    expect(Object.keys(settings.output).sort()).toEqual(["fileNamePattern", "folder"]);
    expect(Object.prototype.hasOwnProperty.call(settings, "__proto__")).toBe(false);
  });

  it("does not read what a prototype provides", () => {
    const inherited = Object.create({ output: { folder: "FromPrototype" }, schemaVersion: 1 }) as unknown;
    const result = normalizeSettings(inherited);
    expect(result.settings.output.folder).toBe("Planners");
    expect(result.repaired).toContain("output.folder");
  });

  it("does not throw on a getter or a proxy that throws, or on a value that cannot become text", () => {
    const getter = {};
    Object.defineProperty(getter, "output", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    expect(() => normalizeSettings(getter)).not.toThrow();
    expect(normalizeSettings(getter).settings).toEqual(DEFAULT_SETTINGS);
    const proxy = new Proxy({}, { has: () => { throw new Error("boom"); }, getOwnPropertyDescriptor: () => { throw new Error("boom"); }, get: () => { throw new Error("boom"); } });
    expect(normalizeSettings(proxy).settings).toEqual(DEFAULT_SETTINGS);
    const noText = { toString: 1, valueOf: 1 };
    expect(() => normalizeSettings({ ...CUSTOM, prefill: { ...CUSTOM.prefill, dateProperties: [noText] }, page: { ...CUSTOM.page, profile: noText } })).not.toThrow();
    expect(normalizeSettings({ ...CUSTOM, page: { ...CUSTOM.page, profile: noText } }).repaired).toEqual(["page.profile"]);
    expect(() => normalizeSettings(Object.create(null))).not.toThrow();
  });

  it("copes with very large and deeply nested data", () => {
    let deep: Record<string, unknown> = {};
    for (let i = 0; i < 5000; i++) deep = { output: deep };
    expect(normalizeSettings(deep).settings).toEqual(DEFAULT_SETTINGS);
    const big = { ...CUSTOM, prefill: { ...CUSTOM.prefill, dateProperties: Array.from({ length: 20000 }, (_, i) => `p${i}`) } };
    expect(normalizeSettings(big).settings.prefill.dateProperties).toHaveLength(20000);
  });
});

describe("validators", () => {
  const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
  const fails = (result: { ok: boolean }): boolean => !result.ok;
  const message = (result: { ok: boolean; message?: string }): string => (result.ok ? "" : (result.message as string));

  it("validateFolder tidies a folder, and allows the vault root", () => {
    expect(validateFolder("")).toEqual(ok(""));
    expect(validateFolder("   ")).toEqual(ok(""));
    expect(validateFolder("/")).toEqual(ok(""));
    expect(validateFolder("Planners")).toEqual(ok("Planners"));
    expect(validateFolder("  /Print//Planners/ ")).toEqual(ok("Print/Planners"));
    expect(validateFolder("My Notes / Daily")).toEqual(ok("My Notes/Daily"));
    expect(validateFolder("Planners 2027")).toEqual(ok("Planners 2027"));
    expect(validateFolder("a.b/c")).toEqual(ok("a.b/c"));
    expect(validateFolder("Plänner/日記")).toEqual(ok("Plänner/日記"));
  });

  it("validateFolder refuses characters, dot parts and a path that is too long, with the message of the string table", () => {
    for (const char of ["\\", ":", "*", "?", '"', "<", ">", "|"]) {
      expect(validateFolder(`a${char}b`), char).toEqual({ ok: false, message: text.ui("folderBadCharacter", { char }) });
    }
    expect(fails(validateFolder("a\u0007b"))).toBe(true);
    for (const folder of [".", "..", "a/../b", "../a", ".hidden", "a/.obsidian", "a./b", "a/b."]) {
      expect(validateFolder(folder), folder).toEqual({ ok: false, message: text.ui("folderBadPart") });
    }
    expect(validateFolder("a".repeat(200)).ok).toBe(true);
    expect(validateFolder("a".repeat(201))).toEqual({ ok: false, message: text.ui("folderTooLong", { max: 200 }) });
  });

  it("validateOutputFolder has the rules of the writer: Windows device names, the 255-byte limit of a name, and the form that Obsidian uses", () => {
    expect(validateOutputFolder("Plans/CON")).toEqual({ ok: false, message: text.ui("outputReservedName", { name: "CON" }) });
    expect(validateOutputFolder("nul.txt")).toEqual({ ok: false, message: text.ui("outputReservedName", { name: "nul.txt" }) });
    expect(validateOutputFolder("Journal/Aux")).toEqual({ ok: false, message: text.ui("outputReservedName", { name: "Aux" }) });
    expect(validateOutputFolder("COM1/x").ok).toBe(false);
    expect(validateOutputFolder("CONSOLE")).toEqual(ok("CONSOLE"));
    expect(validateOutputFolder("年".repeat(85))).toEqual(ok("年".repeat(85))); // 255 bytes, 85 characters
    expect(validateOutputFolder("年".repeat(86))).toEqual({ ok: false, message: text.ui("outputPathTooLong") });
    // The ordinary rules of validateFolder, with the same messages.
    expect(validateOutputFolder("  /Print//Planners/ ")).toEqual(ok("Print/Planners"));
    expect(validateOutputFolder("a/../b")).toEqual({ ok: false, message: text.ui("folderBadPart") });
    expect(validateOutputFolder("a:b")).toEqual({ ok: false, message: text.ui("folderBadCharacter", { char: ":" }) });
    expect(validateOutputFolder("a".repeat(201))).toEqual({ ok: false, message: text.ui("folderTooLong", { max: 200 }) });
  });

  it("validateFolder (the daily notes folder) keeps the usual rules and the form that Obsidian uses, but not the Windows device names", () => {
    // The plugin only reads this folder, so a folder that is already there under such a name stays usable.
    expect(validateFolder("Journal/Aux")).toEqual(ok("Journal/Aux"));
    expect(validateFolder("Plans/CON")).toEqual(ok("Plans/CON"));
    expect(validateFolder("nul.txt")).toEqual(ok("nul.txt"));
    expect(validateFolder("年".repeat(86)).ok).toBe(true);
    // A no-break space is a space and a combining accent is composed, as in Obsidian's normalizePath.
    const nbsp = String.fromCharCode(0xa0);
    const narrow = String.fromCharCode(0x202f);
    expect(validateFolder(`My${nbsp}Notes${narrow}2027`)).toEqual(ok("My Notes 2027"));
    expect(validateOutputFolder(`My${nbsp}Notes${narrow}2027`)).toEqual(ok("My Notes 2027"));
    expect(validateFolder(`Cafe${String.fromCharCode(0x301)}`)).toEqual(ok(`Caf${String.fromCharCode(0xe9)}`));
    expect(validateFolder("a/../b")).toEqual({ ok: false, message: text.ui("folderBadPart") });
    expect(validateFolder("a:b")).toEqual({ ok: false, message: text.ui("folderBadCharacter", { char: ":" }) });
  });

  it("normalizeSettings applies the device-name rule to the output folder only", () => {
    const raw = JSON.parse(JSON.stringify(CUSTOM)) as Record<string, Record<string, unknown>>;
    raw.output!.folder = "Plans/CON";
    raw.dailyNotes!.folder = "Journal/Aux";
    const { settings, repaired } = normalizeSettings(raw);
    expect(repaired).toEqual(["output.folder"]);
    expect(settings.output.folder).toBe(DEFAULT_SETTINGS.output.folder);
    expect(settings.dailyNotes.folder).toBe("Journal/Aux");
  });

  it("validateFileNamePattern needs a name without a folder separator or a character that file names refuse", () => {
    expect(validateFileNamePattern("planner-{start}_{end}-{profile}")).toEqual(ok("planner-{start}_{end}-{profile}"));
    expect(validateFileNamePattern("  My plan  ")).toEqual(ok("My plan"));
    expect(validateFileNamePattern("plan.v2")).toEqual(ok("plan.v2"));
    expect(validateFileNamePattern("{start}")).toEqual(ok("{start}"));
    expect(validateFileNamePattern("{start}_{end}-{profile}-{orientation}-{kind}").ok).toBe(true);
    // Tokens: an unknown one is named, and so is a brace without a partner (the check is src/vault/output-path.ts's).
    expect(validateFileNamePattern("plan-{strat}")).toEqual({ ok: false, message: text.ui("fileNameUnknownToken", { token: "{strat}", tokens: "{start}, {end}, {profile}, {orientation}, {kind}" }) });
    expect(validateFileNamePattern("plan-{start")).toEqual({ ok: false, message: text.ui("fileNameBraces", { char: "{", example: "{start}" }) });
    expect(validateFileNamePattern("plan-start}")).toEqual({ ok: false, message: text.ui("fileNameBraces", { char: "}", example: "{start}" }) });
    expect(validateFileNamePattern("")).toEqual({ ok: false, message: text.ui("fileNameEmpty") });
    expect(validateFileNamePattern("   ")).toEqual({ ok: false, message: text.ui("fileNameEmpty") });
    expect(validateFileNamePattern("a/b")).toEqual({ ok: false, message: text.ui("fileNameSeparator") });
    expect(validateFileNamePattern("a\\b")).toEqual({ ok: false, message: text.ui("fileNameSeparator") });
    for (const char of [":", "*", "?", '"', "<", ">", "|"]) {
      expect(validateFileNamePattern(`a${char}b`), char).toEqual({ ok: false, message: text.ui("fileNameBadCharacter", { char }) });
    }
    expect(fails(validateFileNamePattern("a\tb"))).toBe(true);
    expect(validateFileNamePattern(".hidden")).toEqual({ ok: false, message: text.ui("fileNameBadEdge") });
    expect(validateFileNamePattern("name.")).toEqual({ ok: false, message: text.ui("fileNameBadEdge") });
    expect(validateFileNamePattern("a".repeat(120)).ok).toBe(true);
    expect(validateFileNamePattern("a".repeat(121))).toEqual({ ok: false, message: text.ui("fileNameTooLong", { max: 120 }) });
  });

  it("validateDateFormat trims and keeps the format, and gives the message of checkDateFormat", () => {
    expect(validateDateFormat("  YYYY-MM-DD ")).toEqual(ok("YYYY-MM-DD"));
    expect(validateDateFormat("YYYY/MM/YYYY-MM-DD")).toEqual(ok("YYYY/MM/YYYY-MM-DD"));
    const bad = validateDateFormat("YYYY-MM-DD HH:mm");
    expect(bad.ok).toBe(false);
    expect(message(bad)).toContain('"HH"');
    expect(validateDateFormat("")).toEqual({ ok: false, message: text.ui("dateFormatEmpty") });
  });

  it("validatePropertyName and validatePropertyNames", () => {
    expect(validatePropertyName(" due ")).toEqual(ok("due"));
    expect(validatePropertyName("start date")).toEqual(ok("start date"));
    expect(validatePropertyName("fødselsdag")).toEqual(ok("fødselsdag"));
    for (const bad of ["", "  ", "a:b", "a\nb", 5, null, undefined, {}]) expect(fails(validatePropertyName(bad)), String(JSON.stringify(bad))).toBe(true);
    expect(validatePropertyName("x".repeat(65))).toEqual({ ok: false, message: text.ui("datePropertyTooLong", { max: 64 }) });
    expect(validatePropertyName("")).toEqual({ ok: false, message: text.ui("datePropertyBad", { name: '""' }) });

    expect(validatePropertyNames("date, due, birthday")).toEqual(ok(["date", "due", "birthday"]));
    expect(validatePropertyNames("date,due")).toEqual(ok(["date", "due"]));
    expect(validatePropertyNames(" date , , due ,")).toEqual(ok(["date", "due"]));
    expect(validatePropertyNames("date, due, date")).toEqual(ok(["date", "due"]));
    expect(validatePropertyNames("")).toEqual(ok([]));
    expect(validatePropertyNames(" , ,")).toEqual(ok([]));
    expect(fails(validatePropertyNames("date, due: x"))).toBe(true);
    expect(fails(validatePropertyNames("date\ndue"))).toBe(true);
  });

  it("validateHeading is one line without leading # marks, and may be empty", () => {
    expect(validateHeading("Notes")).toEqual(ok("Notes"));
    expect(validateHeading("  ## Daily review ")).toEqual(ok("Daily review"));
    expect(validateHeading("#Tag-like")).toEqual(ok("Tag-like"));
    expect(validateHeading("")).toEqual(ok(""));
    expect(validateHeading("###")).toEqual(ok(""));
    expect(validateHeading("a\nb")).toEqual({ ok: false, message: text.ui("excerptHeadingBad") });
    expect(validateHeading("x".repeat(101))).toEqual({ ok: false, message: text.ui("excerptHeadingTooLong", { max: 100 }) });
    expect(validateHeading("x".repeat(100)).ok).toBe(true);
  });

  it("validateProfile accepts the built-in profiles only", () => {
    for (const id of PROFILE_IDS) expect(validateProfile(id)).toEqual(ok(id));
    expect(validateProfile("a3")).toEqual({ ok: false, message: text.ui("profileUnknown", { id: "a3" }) });
    for (const bad of ["", "A4", "toString", "hasOwnProperty", "__proto__", 4, null, undefined, ["a4"]]) expect(fails(validateProfile(bad)), String(bad)).toBe(true);
  });

  it("validateOrientation and validateWeekStart accept their values only", () => {
    expect(validateOrientation("portrait")).toEqual(ok("portrait"));
    expect(validateOrientation("landscape")).toEqual(ok("landscape"));
    for (const bad of ["Portrait", "", "square", 1, null, undefined]) expect(validateOrientation(bad), String(bad)).toEqual({ ok: false, message: text.ui("choiceUnknown") });
    expect(validateWeekStart(0)).toEqual(ok(0));
    expect(validateWeekStart(1)).toEqual(ok(1));
    for (const bad of [2, -1, "1", "0", 0.5, null, undefined, true]) expect(validateWeekStart(bad), String(bad)).toEqual({ ok: false, message: text.ui("choiceUnknown") });
  });

  it("validateHour takes whole numbers from 0 to 24", () => {
    for (const hour of [0, 1, 12, 23, 24]) expect(validateHour(hour)).toEqual(ok(hour));
    for (const bad of [-1, 25, 7.5, NaN, Infinity, "7", null, undefined]) expect(validateHour(bad), String(bad)).toEqual({ ok: false, message: text.ui("hourRange") });
  });

  it("validateSchedule needs two hours, the start before the end", () => {
    expect(validateSchedule(7, 21)).toEqual(ok({ startHour: 7, endHour: 21 }));
    expect(validateSchedule(0, 24)).toEqual(ok({ startHour: 0, endHour: 24 }));
    expect(validateSchedule(23, 24)).toEqual(ok({ startHour: 23, endHour: 24 }));
    expect(validateSchedule(7, 7)).toEqual({ ok: false, message: text.ui("hourOrder") });
    expect(validateSchedule(22, 7)).toEqual({ ok: false, message: text.ui("hourOrder") });
    expect(validateSchedule(24, 24)).toEqual({ ok: false, message: text.ui("hourOrder") });
    expect(validateSchedule(-1, 7)).toEqual({ ok: false, message: text.ui("hourRange") });
    expect(validateSchedule(7, 25)).toEqual({ ok: false, message: text.ui("hourRange") });
    expect(validateSchedule("7", 21)).toEqual({ ok: false, message: text.ui("hourRange") });
  });

  it("gives every message in English sentences from the string table", () => {
    const samples = [
      validateFolder("a:b"),
      validateFileNamePattern(""),
      validateDateFormat("HH"),
      validatePropertyName("a:b"),
      validateProfile("a3"),
      validateHour(30),
      validateSchedule(8, 8),
    ];
    for (const sample of samples) {
      expect(sample.ok).toBe(false);
      expect(message(sample)).toMatch(/^[A-Z].*[.]$/);
    }
  });
});

describe("requestDefaults", () => {
  it("gives the request fields that the settings decide", () => {
    expect(requestDefaults(DEFAULT_SETTINGS)).toEqual({
      weekStart: 1,
      profile: "a5",
      orientation: "portrait",
      leftHanded: false,
      schedule: { startHour: 7, endHour: 21 },
      locale: "en",
    });
    expect(requestDefaults(CUSTOM)).toEqual({
      weekStart: 0,
      profile: "eink-10in-3x4",
      orientation: "landscape",
      leftHanded: true,
      schedule: { startHour: 6, endHour: 22 },
      locale: "en",
    });
  });

  it("uses the schedule of the settings, also when the profile has its own default (the user's setting wins)", () => {
    expect(getProfile("eink-10in-3x4").defaults.schedule).toEqual({ startHour: 6, endHour: 22 });
    const settings: PlanToPaperSettings = { ...DEFAULT_SETTINGS, page: { ...DEFAULT_SETTINGS.page, profile: "eink-10in-3x4" } };
    expect(requestDefaults(settings).schedule).toEqual({ startHour: 7, endHour: 21 });
  });

  it("has exactly those fields, and does not share the schedule with the settings", () => {
    const defaults = requestDefaults(CUSTOM);
    expect(Object.keys(defaults).sort()).toEqual(["leftHanded", "locale", "orientation", "profile", "schedule", "weekStart"]);
    expect(defaults.schedule).not.toBe(CUSTOM.page.schedule);
  });

  it("follows the settings when they change", () => {
    const changed: PlanToPaperSettings = { ...DEFAULT_SETTINGS, page: { ...DEFAULT_SETTINGS.page, schedule: { startHour: 8, endHour: 18 } }, calendar: { weekStart: 0, weekNumbers: false } };
    expect(requestDefaults(changed)).toMatchObject({ weekStart: 0, schedule: { startHour: 8, endHour: 18 } });
  });

  it("makes a request that the planner builder accepts, for every profile and orientation", () => {
    for (const profile of PROFILE_IDS) for (const orientation of ["portrait", "landscape"] as const) {
      const settings: PlanToPaperSettings = { ...DEFAULT_SETTINGS, page: { ...DEFAULT_SETTINGS.page, profile, orientation } };
      const model = buildPlanner(request({ ...requestDefaults(settings), range: { start: "2026-12-07", end: "2026-12-13" } }), []);
      expect(model.request.profile).toBe(profile);
      expect(model.request.orientation).toBe(orientation);
      expect(model.pages.length).toBeGreaterThan(7);
    }
  });
});

describe("dailyNotePath", () => {
  it("joins the folder, the formatted date and .md", () => {
    expect(dailyNotePath(DEFAULT_SETTINGS, "2026-12-07")).toBe("2026-12-07.md");
    expect(dailyNotePath(CUSTOM, "2026-12-07")).toBe("Journal/2026/12/2026-12-07.md");
    expect(dailyNotePath({ ...CUSTOM, dailyNotes: { folder: "Daily", dateFormat: "dddd D MMMM YYYY" } }, "2026-12-07")).toBe("Daily/Monday 7 December 2026.md");
  });
});
