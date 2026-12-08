// The last used choices of the create dialog in the stored settings: an old file without them still loads and reports
// nothing, a field that is not valid falls back quietly, and the defaults are not shared or changeable.
import { describe, expect, it } from "vitest";
import { DEFAULT_EXTRA_PAGES, DEFAULT_SETTINGS, normalizeLastUsed, normalizeSettings, RANGE_PRESETS, validateExtraPages, validateMode, validateRangePreset, validateTemplateSet, type LastUsed } from "./settings";

const GOOD: LastUsed = {
  rangePreset: "custom",
  customStart: "2027-02-01",
  customEnd: "2027-02-28",
  templateSet: "standard",
  profile: "eink-10in-3x4",
  orientation: "landscape",
  leftHanded: true,
  extraPages: { kind: "grid", after: "week", count: 3 },
  mode: "prefilled",
};
const FALLBACK = { profile: "a5", orientation: "portrait", leftHanded: false } as const;

/** What data.json looks like with the choices stored next to the settings. */
const stored = (lastUsed: unknown): Record<string, unknown> => ({ ...structuredClone(DEFAULT_SETTINGS), lastUsed });

describe("settings stored before the last used choices existed", () => {
  it("load as they did, with no last used choices and nothing reported as repaired", () => {
    const { settings, repaired } = normalizeSettings(structuredClone(DEFAULT_SETTINGS));
    expect(repaired).toEqual([]);
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect("lastUsed" in settings).toBe(false);
  });

  it("load from a file written by an earlier version, whatever else it holds", () => {
    const old = { schemaVersion: 1, output: { folder: "Docs", fileNamePattern: "p-{start}" }, page: { profile: "a4" } };
    const { settings, repaired } = normalizeSettings(old);
    expect(settings.output.folder).toBe("Docs");
    expect(settings.page.profile).toBe("a4");
    expect(settings.lastUsed).toBeUndefined();
    // Only the fields that were missing are reported, never the last used choices.
    expect(repaired.every((path) => !path.startsWith("lastUsed"))).toBe(true);
  });

  it("have no last used choices on a new install (null)", () => {
    expect(normalizeSettings(null)).toEqual({ settings: DEFAULT_SETTINGS, repaired: [] });
  });
});

describe("the last used choices", () => {
  it("are read back as they were stored", () => {
    const { settings, repaired } = normalizeSettings(stored(GOOD));
    expect(settings.lastUsed).toEqual(GOOD);
    expect(repaired).toEqual([]);
  });

  it("survive a round trip through JSON (what data.json does), for every preset", () => {
    for (const rangePreset of RANGE_PRESETS) {
      const lastUsed = { ...GOOD, rangePreset };
      const again = normalizeSettings(JSON.parse(JSON.stringify(normalizeSettings(stored(lastUsed)).settings)) as unknown).settings;
      expect(again.lastUsed).toEqual(lastUsed);
    }
  });

  it("are not an object that the file shares with the defaults, and nothing of the stored object is kept by reference", () => {
    const raw = stored(GOOD);
    const { settings } = normalizeSettings(raw);
    expect(settings.lastUsed).not.toBe((raw as { lastUsed: unknown }).lastUsed);
    expect(settings.lastUsed?.extraPages).not.toBe(GOOD.extraPages);
  });

  it("are absent when the stored value is not an object", () => {
    for (const value of [null, "x", 5, true, [], undefined]) {
      const { settings, repaired } = normalizeSettings(stored(value));
      expect(settings.lastUsed, String(value)).toBeUndefined();
      expect(repaired).toEqual([]);
    }
  });

  it("take, for a field that is missing or not valid, the settings (page size, orientation, left-handed) or the defaults, field by field", () => {
    const settings = normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), page: { ...DEFAULT_SETTINGS.page, profile: "letter", orientation: "landscape", leftHanded: true }, lastUsed: {} });
    expect(settings.settings.lastUsed).toEqual({
      rangePreset: "thisWeek",
      customStart: "",
      customEnd: "",
      templateSet: "standard",
      profile: "letter",
      orientation: "landscape",
      leftHanded: true,
      extraPages: DEFAULT_EXTRA_PAGES,
      mode: "blank",
    });
    expect(settings.repaired).toEqual([]);

    const bad = normalizeLastUsed(
      { rangePreset: "someday", customStart: "2027-02-30", customEnd: 7, templateSet: "fancy", profile: "a0", orientation: "diagonal", leftHanded: "yes", extraPages: { kind: "stars", after: "day", count: 1 } },
      FALLBACK,
    );
    expect(bad).toEqual({ rangePreset: "thisWeek", customStart: "", customEnd: "", templateSet: "standard", ...FALLBACK, extraPages: DEFAULT_EXTRA_PAGES, mode: "blank" });
  });

  it("keep the mode, and are blank for a file written before the mode existed or with a mode that is not one", () => {
    for (const mode of ["blank", "prefilled"] as const) {
      const { settings, repaired } = normalizeSettings(stored({ ...GOOD, mode }));
      expect(settings.lastUsed?.mode).toBe(mode);
      expect(repaired).toEqual([]);
      // Through JSON, as data.json does.
      expect(normalizeSettings(JSON.parse(JSON.stringify(settings)) as unknown).settings.lastUsed?.mode).toBe(mode);
    }
    const before: Record<string, unknown> = { ...GOOD };
    delete before.mode;
    const old = normalizeSettings(stored(before));
    expect(old.settings.lastUsed).toEqual({ ...GOOD, mode: "blank" });
    expect(old.repaired).toEqual([]);
    for (const bad of ["Prefilled", "", 1, null, true, {}, ["prefilled"]]) expect(normalizeLastUsed({ ...GOOD, mode: bad }, FALLBACK)?.mode, JSON.stringify(bad)).toBe("blank");
    // An inherited key is not a stored value.
    expect(normalizeLastUsed(Object.create({ mode: "prefilled" }) as unknown, FALLBACK)?.mode).toBe("blank");
  });

  it("keep the good fields when one is not valid", () => {
    expect(normalizeLastUsed({ ...GOOD, profile: "a0" }, FALLBACK)).toEqual({ ...GOOD, profile: "a5" });
    expect(normalizeLastUsed({ ...GOOD, extraPages: { kind: "grid", after: "week", count: 11 } }, FALLBACK)).toEqual({ ...GOOD, extraPages: DEFAULT_EXTRA_PAGES });
  });

  it("go back to this week when Custom has no usable dates, and keep the dates of another preset", () => {
    expect(normalizeLastUsed({ ...GOOD, customStart: "", rangePreset: "custom" }, FALLBACK)?.rangePreset).toBe("thisWeek");
    expect(normalizeLastUsed({ ...GOOD, customEnd: "2027-13-01", rangePreset: "custom" }, FALLBACK)).toMatchObject({ rangePreset: "thisWeek", customEnd: "" });
    expect(normalizeLastUsed({ ...GOOD, rangePreset: "nextYear" }, FALLBACK)).toMatchObject({ rangePreset: "nextYear", customStart: "2027-02-01", customEnd: "2027-02-28" });
  });

  it("do not read inherited keys: __proto__ and constructor are not stored values", () => {
    const polluted = JSON.parse('{"__proto__": {"profile": "a4"}, "rangePreset": "nextWeek"}') as unknown;
    const result = normalizeLastUsed(polluted, FALLBACK);
    expect(result?.profile).toBe("a5");
    expect(result?.rangePreset).toBe("nextWeek");
    expect(normalizeLastUsed(Object.create({ rangePreset: "nextYear" }) as unknown, FALLBACK)?.rangePreset).toBe("thisWeek");
  });

  it("never make normalizeSettings throw, whatever lastUsed holds", () => {
    const trap = new Proxy({}, { get: () => { throw new Error("boom"); }, has: () => { throw new Error("boom"); }, ownKeys: () => { throw new Error("boom"); } });
    expect(() => normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), lastUsed: trap })).not.toThrow();
    expect(() => normalizeSettings({ lastUsed: { extraPages: trap } })).not.toThrow();
  });
});

describe("the validators of the choices", () => {
  it("accept the presets, the template sets and the extra pages that the dialog offers, and nothing else", () => {
    for (const preset of RANGE_PRESETS) expect(validateRangePreset(preset)).toEqual({ ok: true, value: preset });
    expect(validateRangePreset("thisQuarter")).toEqual({ ok: true, value: "thisQuarter" });
    expect(validateRangePreset("nextQuarter")).toEqual({ ok: true, value: "nextQuarter" });
    expect(validateRangePreset("thisDecade").ok).toBe(false);
    expect(validateRangePreset(1).ok).toBe(false);
    expect(validateRangePreset("constructor").ok).toBe(false);
    expect(validateTemplateSet("standard").ok).toBe(true);
    expect(validateTemplateSet("columns").ok).toBe(false);
    expect(validateTemplateSet(undefined).ok).toBe(false);
    expect(validateMode("blank")).toEqual({ ok: true, value: "blank" });
    expect(validateMode("prefilled")).toEqual({ ok: true, value: "prefilled" });
    for (const bad of ["Blank", "", undefined, 0, "constructor"]) expect(validateMode(bad).ok, String(bad)).toBe(false);
    expect(validateExtraPages({ kind: "dotted", after: "day", count: 10 })).toEqual({ ok: true, value: { kind: "dotted", after: "day", count: 10 } });
    for (const bad of [null, "x", { kind: "lined", after: "day" }, { kind: "lined", after: "month", count: 1 }, { kind: "lined", after: "day", count: 11 }, { kind: "lined", after: "day", count: -1 }, { kind: "lined", after: "day", count: 1.5 }, { kind: "lined", after: "day", count: "2" }]) {
      expect(validateExtraPages(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("copy the extra pages that they accept", () => {
    const input = { kind: "grid", after: "week", count: 1, extra: "dropped" };
    const result = validateExtraPages(input);
    expect(result).toEqual({ ok: true, value: { kind: "grid", after: "week", count: 1 } });
  });
});

describe("the defaults for the choices", () => {
  it("are frozen all the way down, and the settings of a new install have no last used choices", () => {
    expect(Object.isFrozen(DEFAULT_EXTRA_PAGES)).toBe(true);
    expect(DEFAULT_EXTRA_PAGES).toEqual({ kind: "lined", after: "day", count: 0 });
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect("lastUsed" in DEFAULT_SETTINGS).toBe(false);
  });

  it("are not changed by the choices that a normalised file hands out (they are copies)", () => {
    const fallback = normalizeLastUsed({}, FALLBACK);
    expect(fallback?.extraPages).not.toBe(DEFAULT_EXTRA_PAGES);
    expect(Object.isFrozen(fallback?.extraPages)).toBe(false);
  });
});
