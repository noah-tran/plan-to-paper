// Page profiles and orientation: the four profiles, landscape as a swap of width and height that
// composes with the left-handed mirror, and the templates' `orientations` field.
import { describe, expect, it } from "vitest";
import { strings } from "../i18n";
import { en } from "../i18n/en";
import { renderPage } from "../layout/engine";
import { renderPlanner } from "../layout/planner";
import { parseTemplate } from "../layout/spec";
import { RecordingWriter, outside, settings as layoutSettings } from "../layout/test-support";
import { toPageInput } from "../model/adapter";
import { buildPlanner } from "../model/builder";
import { request } from "../model/test-support";
import { loadTemplate, loadTemplateSet, TEMPLATE_IDS } from "../templates";
import {
  contentBox,
  getProfile,
  mirrorProfile,
  navigationBox,
  ORIENTATIONS,
  orientProfile,
  PROFILE_IDS,
  PROFILES,
  toolbarBox,
} from ".";

const all = PROFILE_IDS.map((id) => getProfile(id));

describe("profiles", () => {
  it("are a4, a5, letter and the 10 inch e-ink profile, with their expected sizes", () => {
    expect(PROFILE_IDS).toEqual(["a4", "a5", "letter", "eink-10in-3x4"]);
    expect(all.map((p) => [p.id, p.width, p.height, p.orientation])).toEqual([
      ["a4", 595.3, 841.9, "portrait"],
      ["a5", 419.5, 595.3, "portrait"],
      ["letter", 612, 792, "portrait"],
      ["eink-10in-3x4", 447.3, 596.4, "portrait"],
    ]);
  });

  it("keep a5 and the e-ink profile as they were", () => {
    expect(getProfile("a5")).toEqual({
      id: "a5",
      orientation: "portrait",
      width: 419.5,
      height: 595.3,
      margin: 22,
      toolbar: null,
      navigation: { side: "right", width: 24 },
      defaults: { schedule: { startHour: 7, endHour: 21 } },
    });
    expect(getProfile("eink-10in-3x4")).toMatchObject({
      margin: 14,
      toolbar: { side: "left", width: 30 },
      navigation: { side: "right", width: 26 },
      defaults: { schedule: { startHour: 6, endHour: 22 } },
    });
  });

  it("give the print profiles no toolbar, margins and a navigation strip in the a5 style", () => {
    for (const id of ["a4", "a5", "letter"]) {
      const profile = getProfile(id);
      expect(profile.toolbar, id).toBeNull();
      expect(profile.navigation.side, id).toBe("right");
      expect(toolbarBox(profile), id).toBeNull();
      expect(profile.margin, id).toBeGreaterThanOrEqual(22);
      expect(profile.navigation.width, id).toBeGreaterThanOrEqual(24);
    }
    // Bigger paper gets at least the margin and the strip of the smaller one.
    expect(getProfile("a4").margin).toBeGreaterThanOrEqual(getProfile("a5").margin);
    expect(getProfile("letter").navigation.width).toBeGreaterThanOrEqual(getProfile("a5").navigation.width);
  });

  it("leave a content box inside the page, clear of the strip, on every profile", () => {
    for (const profile of all) {
      const content = contentBox(profile);
      const nav = navigationBox(profile);
      expect(content.width, profile.id).toBeGreaterThan(300);
      expect(content.height, profile.id).toBeGreaterThan(400);
      expect(outside([{ kind: "rect", ...content, filled: false }], { x: 0, y: 0, width: profile.width, height: profile.height })).toEqual([]);
      // The strip is next to the content, with nothing in between.
      expect(nav.x).toBeCloseTo(content.x + content.width, 6);
      expect(nav.height).toBeCloseTo(content.height + 0, 6);
    }
  });

  it("have a display name in the string table, and the profiles carry no text of their own", () => {
    for (const id of PROFILE_IDS) {
      expect(strings("en").profileName(id), id).toMatch(/\S/);
      expect(Object.keys(getProfile(id)), id).not.toContain("label");
    }
    expect(PROFILE_IDS.map((id) => strings("en").profileName(id))).toEqual(["A4 (print)", "A5 (print)", "Letter (print)", "E-ink 10 in, 3:4"]);
    expect(Object.keys(en.profileNames).sort()).toEqual([...PROFILE_IDS].sort());
    expect(() => strings("en").profileName("a3")).toThrow('No name for the page profile "a3". Named profiles: a4, a5, letter, eink-10in-3x4');
    expect(() => strings("en").profileName("constructor")).toThrow('No name for the page profile "constructor"');
  });

  it("are found by id, and an unknown id gives an error that names it and the known ids", () => {
    expect(getProfile("letter")).toBe(PROFILES.letter);
    expect(() => getProfile("a3")).toThrow('Unknown page profile "a3". Known profiles: a4, a5, letter, eink-10in-3x4');
    expect(() => getProfile("constructor")).toThrow('Unknown page profile "constructor"');
    expect(() => getProfile("")).toThrow('Unknown page profile ""');
  });
});

describe("orientProfile", () => {
  it("swaps width and height for landscape and nothing else", () => {
    for (const profile of all) {
      const landscape = orientProfile(profile, "landscape");
      expect([landscape.orientation, landscape.width, landscape.height]).toEqual(["landscape", profile.height, profile.width]);
      expect(landscape.margin).toBe(profile.margin);
      expect(landscape.toolbar).toEqual(profile.toolbar);
      expect(landscape.navigation).toEqual(profile.navigation);
      expect(landscape.defaults).toEqual(profile.defaults);
      expect(landscape.id).toBe(profile.id);
    }
  });

  it("returns a profile of the wanted orientation as it is, and turns back and forth without drift", () => {
    for (const profile of all) {
      expect(orientProfile(profile, "portrait")).toBe(profile);
      const landscape = orientProfile(profile, "landscape");
      expect(orientProfile(landscape, "landscape")).toBe(landscape);
      expect(orientProfile(landscape, "portrait")).toEqual(profile);
    }
  });

  it("keeps the strip vertical on its side and the toolbar on its side, in a box that is turned", () => {
    for (const profile of all) {
      const landscape = orientProfile(profile, "landscape");
      const content = contentBox(landscape);
      const nav = navigationBox(landscape);
      const sideToolbar = profile.toolbar && profile.toolbar.side !== "top" ? profile.toolbar.width : 0;
      expect(content.width).toBeCloseTo(profile.height - 2 * profile.margin - sideToolbar - profile.navigation.width, 6);
      expect(content.height).toBeCloseTo(profile.width - 2 * profile.margin, 6);
      expect(nav.width).toBe(profile.navigation.width);
      expect(nav.height).toBeCloseTo(landscape.height - 2 * landscape.margin, 6);
      expect(nav.x < content.x).toBe(profile.navigation.side === "left");
      const toolbar = toolbarBox(landscape);
      if (profile.toolbar) {
        expect(toolbar).toEqual({ x: 0, y: 0, width: profile.margin + profile.toolbar.width, height: landscape.height });
      }
    }
  });

  it("composes with mirrorProfile in either order", () => {
    for (const profile of all) {
      const a = mirrorProfile(orientProfile(profile, "landscape"));
      const b = orientProfile(mirrorProfile(profile), "landscape");
      expect(a).toEqual(b);
      expect(a.navigation.side).toBe("left");
      expect(a.orientation).toBe("landscape");
      expect(contentBox(a).width).toBeCloseTo(contentBox(orientProfile(profile, "landscape")).width, 6);
    }
  });

  it("lists portrait and landscape", () => {
    expect([...ORIENTATIONS]).toEqual(["portrait", "landscape"]);
  });
});

describe("the orientations of a template", () => {
  const spec = (extra: Record<string, unknown> = {}) => ({
    schemaVersion: 1,
    id: "extra.test",
    kind: "extra",
    header: { type: "header", title: "{title}", crumbs: [] },
    columns: [{ width: 1, blocks: [{ type: "lines", fill: true }] }],
    ...extra,
  });

  it("default to portrait only", () => {
    expect(parseTemplate(spec()).orientations).toEqual(["portrait"]);
  });

  it("are read in the order given", () => {
    expect(parseTemplate(spec({ orientations: ["landscape", "portrait"] })).orientations).toEqual(["landscape", "portrait"]);
    expect(parseTemplate(spec({ orientations: ["landscape"] })).orientations).toEqual(["landscape"]);
  });

  it.each([
    [{ orientations: [] }, 'Template "extra.test": orientations must list at least one of portrait, landscape'],
    [{ orientations: "landscape" }, 'Template "extra.test": orientations must be a list'],
    [{ orientations: ["portrait", "diagonal"] }, 'Template "extra.test": orientations[1] must be one of portrait, landscape (got "diagonal")'],
    [{ orientations: ["portrait", "portrait"] }, 'Template "extra.test": orientations[1] must not repeat "portrait"'],
    [{ orientations: [7] }, 'Template "extra.test": orientations[0] must be one of portrait, landscape (got 7)'],
  ])("are validated with an error that names the template and the field: %j", (extra, message) => {
    expect(() => parseTemplate(spec(extra))).toThrow(message);
  });

  it("are declared, both, by every built-in template", () => {
    for (const id of TEMPLATE_IDS) expect(loadTemplate(id).orientations, id).toEqual(["portrait", "landscape"]);
  });
});

describe("drawing in an orientation", () => {
  const model = buildPlanner(request({ range: { start: "2026-12-07", end: "2026-12-13" }, orientation: "landscape" }));
  const portraitOnly = { ...loadTemplate("day.standard"), id: "day.portrait-only", orientations: ["portrait" as const] };

  it("fails when the template does not declare it, naming the template and the orientation", () => {
    const day = toPageInput(model, model.byKey.get("day:2026-12-07") as never);
    const landscape = orientProfile(getProfile("a5"), "landscape");
    expect(() => renderPage(new RecordingWriter(), portraitOnly, landscape, day, layoutSettings())).toThrow(
      'Template "day.portrait-only": orientations does not include "landscape" (it supports: portrait), so it cannot be drawn on a landscape page',
    );
    // Drawn upright, the same template is fine.
    expect(() => renderPage(new RecordingWriter(), portraitOnly, getProfile("a5"), day, layoutSettings())).not.toThrow();
  });

  it("fails from renderPlanner too, because the request's orientation is applied", () => {
    const set = { ...loadTemplateSet("standard"), day: portraitOnly };
    expect(() => renderPlanner(new RecordingWriter(), model, getProfile("a5"), undefined, set)).toThrow(
      'Template "day.portrait-only": orientations does not include "landscape"',
    );
    const upright = buildPlanner(request({ range: { start: "2026-12-07", end: "2026-12-13" } }));
    expect(() => renderPlanner(new RecordingWriter(), upright, getProfile("a5"), undefined, set)).not.toThrow();
  });

  it("makes pages of the swapped size for a landscape request, on every profile", () => {
    for (const profile of all) {
      const writer = new RecordingWriter();
      renderPlanner(writer, model, profile);
      expect(new Set(writer.pages.map((p) => `${p.size.width}x${p.size.height}`))).toEqual(new Set([`${profile.height}x${profile.width}`]));
      const upright = new RecordingWriter();
      renderPlanner(upright, buildPlanner(request({ range: { start: "2026-12-07", end: "2026-12-13" } })), profile);
      expect(new Set(upright.pages.map((p) => `${p.size.width}x${p.size.height}`))).toEqual(new Set([`${profile.width}x${profile.height}`]));
    }
  });

  it("draws a landscape left-handed request on the mirrored, turned profile", () => {
    const left = buildPlanner(request({ range: { start: "2026-12-07", end: "2026-12-13" }, orientation: "landscape", leftHanded: true }));
    const profile = getProfile("eink-10in-3x4");
    const writer = new RecordingWriter();
    renderPlanner(writer, left, profile);
    const drawn = mirrorProfile(orientProfile(profile, "landscape"));
    const nav = navigationBox(drawn);
    const tabs = writer.opsOf("day:2026-12-07").filter((op) => op.kind === "linkToPage" && op.x >= nav.x - 1e-6 && op.x + op.width <= nav.x + nav.width + 1e-6);
    expect(tabs.length).toBe(1 + 1 + 1 + 7); // contents, December, the week and its seven days
    expect(nav.x).toBeLessThan(contentBox(drawn).x);
  });
});
