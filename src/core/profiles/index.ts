// Page profiles: data describing a page size and the areas around the content.
import type { Box } from "../layout/types";

export interface ReservedStrip {
  readonly side: "left" | "right" | "top";
  /** Points. */
  readonly width: number;
}

export type Orientation = "portrait" | "landscape";
export const ORIENTATIONS = ["portrait", "landscape"] as const satisfies readonly Orientation[];

export interface PageProfile {
  /** The id the request and the settings use. Its display name is in the string table (`strings().profileName(id)`). */
  readonly id: string;
  /** Which way the page is turned. The size below already has it applied; `orientProfile` changes both. */
  readonly orientation: Orientation;
  /** Points. */
  readonly width: number;
  /** Points. */
  readonly height: number;
  /** Blank border on every side, points. */
  readonly margin: number;
  /** Area a device toolbar covers; no content goes there. `null` for paper. */
  readonly toolbar: ReservedStrip | null;
  /** Navigation tabs. Their strip is reserved here so pages already leave room for it. */
  readonly navigation: { readonly side: "left" | "right"; readonly width: number };
  readonly defaults: { readonly schedule: { readonly startHour: number; readonly endHour: number } };
}

export const PROFILES: Readonly<Record<string, PageProfile>> = {
  // Print profiles: no toolbar. A4 and Letter use a 30 pt margin and a 28 pt strip (about 5 % and 4.7 % of the A4
  // width). Scaling A5 (22 pt margin, 24 pt strip) up by the width would give 31.2 pt and 34 pt on A4, so these are
  // slightly smaller: the margin stays above what office printers cannot print (about 17 pt), and the strip stays close
  // to the 24 to 26 pt strips of A5 and e-ink, because a wider strip only takes room from the content.
  a4: {
    id: "a4",
    orientation: "portrait",
    width: 595.3,
    height: 841.9,
    margin: 30,
    toolbar: null,
    navigation: { side: "right", width: 28 },
    defaults: { schedule: { startHour: 7, endHour: 21 } },
  },
  a5: {
    id: "a5",
    orientation: "portrait",
    width: 419.5,
    height: 595.3,
    margin: 22,
    toolbar: null,
    navigation: { side: "right", width: 24 },
    defaults: { schedule: { startHour: 7, endHour: 21 } },
  },
  letter: {
    id: "letter",
    orientation: "portrait",
    width: 612,
    height: 792,
    margin: 30,
    toolbar: null,
    navigation: { side: "right", width: 28 },
    defaults: { schedule: { startHour: 7, endHour: 21 } },
  },
  "eink-10in-3x4": {
    id: "eink-10in-3x4",
    orientation: "portrait",
    width: 447.3,
    height: 596.4,
    margin: 14,
    // UNVERIFIED: the real toolbar width of the devices is not measured yet; 30 pt is a placeholder.
    toolbar: { side: "left", width: 30 },
    navigation: { side: "right", width: 26 },
    defaults: { schedule: { startHour: 6, endHour: 22 } },
  },
};

/** The ids of the built-in profiles, in the order a settings list shows them. */
export const PROFILE_IDS: readonly string[] = Object.keys(PROFILES);

export function getProfile(id: string): PageProfile {
  const profile = Object.prototype.hasOwnProperty.call(PROFILES, id) ? PROFILES[id] : undefined;
  if (profile === undefined) throw new Error(`Unknown page profile "${id}". Known profiles: ${PROFILE_IDS.join(", ")}`);
  return profile;
}

interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function insets(profile: PageProfile, withNavigation: boolean): Insets {
  const result: Insets = { left: profile.margin, right: profile.margin, top: profile.margin, bottom: profile.margin };
  if (profile.toolbar) result[profile.toolbar.side] += profile.toolbar.width;
  if (withNavigation) result[profile.navigation.side] += profile.navigation.width;
  return result;
}

const boxFrom = (profile: PageProfile, i: Insets): Box => ({
  x: i.left,
  y: i.top,
  width: profile.width - i.left - i.right,
  height: profile.height - i.top - i.bottom,
});

/** Where content may go: inside the margins, clear of the toolbar and of the navigation strip. */
export const contentBox = (profile: PageProfile): Box => boxFrom(profile, insets(profile, true));

/** The strip for navigation tabs: full content height, on the profile's navigation side next to the content. */
export function navigationBox(profile: PageProfile): Box {
  const { side, width } = profile.navigation;
  const base = insets(profile, false);
  const x = side === "left" ? base.left : profile.width - base.right - width;
  return { x, y: base.top, width, height: profile.height - base.top - base.bottom };
}

const opposite = (side: "left" | "right"): "left" | "right" => (side === "left" ? "right" : "left");

/**
 * The profile for left-handed use: the strip for the navigation tabs and the area the device toolbar covers swap
 * sides, so the tabs are on the left and the toolbar reservation is on the right of a profile whose tabs are on the
 * right and whose toolbar is on the left. A toolbar at the top stays there. Page size, margins and the content box's
 * width and height do not change, and text still runs left to right.
 */
export function mirrorProfile(profile: PageProfile): PageProfile {
  return {
    ...profile,
    toolbar: profile.toolbar && profile.toolbar.side !== "top" ? { ...profile.toolbar, side: opposite(profile.toolbar.side) } : profile.toolbar,
    navigation: { ...profile.navigation, side: opposite(profile.navigation.side) },
  };
}

/**
 * The profile turned to `orientation`: landscape swaps width and height. Margins, the toolbar and the
 * navigation strip keep their sides and widths: the strip stays vertical on the navigation side, so it gets 21 slots
 * over the shorter side. A profile that already has the orientation is returned as it is, so this composes with
 * `mirrorProfile` in either order.
 */
export function orientProfile(profile: PageProfile, orientation: Orientation): PageProfile {
  if (profile.orientation === orientation) return profile;
  return { ...profile, orientation, width: profile.height, height: profile.width };
}

/** The whole area the toolbar reserves, margin included, from the page edge; `null` when the profile has no toolbar. */
export function toolbarBox(profile: PageProfile): Box | null {
  const { toolbar } = profile;
  if (toolbar === null) return null;
  const size = profile.margin + toolbar.width;
  switch (toolbar.side) {
    case "left":
      return { x: 0, y: 0, width: size, height: profile.height };
    case "right":
      return { x: profile.width - size, y: 0, width: size, height: profile.height };
    case "top":
      return { x: 0, y: 0, width: profile.width, height: size };
  }
}
