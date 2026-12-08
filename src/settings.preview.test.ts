// The switch of the preview strip among the stored settings: absent means on, so that a data.json written before it
// existed needs no migration and no note; a stored boolean is kept; anything else is on, quietly (a remembered choice of the dialog, not a field of
// the settings tab that a note could name); it is not part of the defaults or of the settings tab; and the tab's changes do not lose it.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings, previewEnabled, type PlanToPaperSettings } from "./settings";
import { SETTINGS_SECTIONS } from "./ui/settings-fields";

describe("previewEnabled", () => {
  it("is on when nothing was stored, and as stored otherwise", () => {
    expect(previewEnabled(DEFAULT_SETTINGS)).toBe(true);
    expect(previewEnabled({})).toBe(true);
    expect(previewEnabled({ preview: { enabled: true } })).toBe(true);
    expect(previewEnabled({ preview: { enabled: false } })).toBe(false);
  });
});

describe("the preview switch in the stored settings", () => {
  it("is not in the defaults, which stay as the tests of the settings hold them", () => {
    expect(DEFAULT_SETTINGS).not.toHaveProperty("preview");
  });

  it("is left out of what a file written before it existed gives, with nothing repaired and no new key", () => {
    const { settings, repaired } = normalizeSettings({ ...DEFAULT_SETTINGS });
    expect(repaired).toEqual([]);
    expect(settings).not.toHaveProperty("preview");
    expect(previewEnabled(settings)).toBe(true);
    expect(normalizeSettings(null)).toEqual({ settings: DEFAULT_SETTINGS, repaired: [] });
  });

  it("is kept when it is stored, on or off, and is not reported", () => {
    for (const enabled of [true, false]) {
      const { settings, repaired } = normalizeSettings({ ...DEFAULT_SETTINGS, preview: { enabled } });
      expect(settings.preview).toEqual({ enabled });
      expect(repaired).toEqual([]);
      expect(normalizeSettings(settings)).toEqual({ settings, repaired: [] });
    }
  });

  it("is on, quietly, when what is stored is not a boolean, not an object or has other keys", () => {
    for (const bad of [{ enabled: "no" }, { enabled: 0 }, { enabled: null }, {}, null, "off", false, [], [{ enabled: false }]]) {
      const { settings, repaired } = normalizeSettings({ ...DEFAULT_SETTINGS, preview: bad });
      expect(settings, JSON.stringify(bad)).not.toHaveProperty("preview");
      expect(previewEnabled(settings)).toBe(true);
      expect(repaired).toEqual([]);
    }
    const extra = normalizeSettings({ ...DEFAULT_SETTINGS, preview: { enabled: false, size: 3 } });
    expect(extra.settings.preview).toEqual({ enabled: false });
  });

  it("is not read from the prototype", () => {
    const raw = JSON.parse('{"__proto__": {"preview": {"enabled": false}}}') as unknown;
    expect(normalizeSettings(raw).settings).not.toHaveProperty("preview");
  });

  it("is not a field of the settings tab, which has a fixed list of sections", () => {
    const ids = SETTINGS_SECTIONS.flatMap((section) => section.fields.map((field) => field.id));
    expect(ids.some((id) => id.startsWith("preview"))).toBe(false);
  });

  it("is kept by every change that the settings tab makes", () => {
    const stored: PlanToPaperSettings = { ...DEFAULT_SETTINGS, preview: { enabled: false } };
    for (const field of SETTINGS_SECTIONS.flatMap((section) => section.fields)) {
      const input = field.kind === "toggle" ? !field.read(stored) : field.read(stored);
      const result = field.check(stored, input as never);
      expect(result.ok, field.id).toBe(true);
      if (result.ok) expect(result.settings.preview, field.id).toEqual({ enabled: false });
    }
  });
});
