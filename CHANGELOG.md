# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.3] - 2026-12-10

### Changed

- The settings tab also gives Obsidian 1.13.0 and later its settings through `getSettingDefinitions()`, so they appear in
  Obsidian's settings search. Each row is drawn by the same code as before; older versions keep using `display()`.

## [0.1.2] - 2026-12-10

A maintenance release for what Obsidian's automated scan of the community plugin list reported for 0.1.1. It fixes the error and
the other warnings, and keeps two warnings on purpose: the one that asks for the declarative settings definitions, and the
deprecation of `setWarning` on the Replace button. Their replacements (the settings definitions API and `setDestructive`) are
`@since` 1.13.0, above the new minimum of 1.4.0. The planners it makes are unchanged.

### Added

- `npm run lint` also runs `scripts/check-min-app-version.mjs`: it fails when the plugin uses an Obsidian function whose `@since`
  version is newer than `minAppVersion`.
- The lint fails on `createElement` and `createElementNS` in the code that ships, except in the pure files that take a document
  passed in (`src/ui/preview-strip.ts` still builds its elements that way), and on a promise returned where a function that
  returns nothing is expected.

### Changed

- The minimum Obsidian version is now 1.4.0 (it was 0.13.8). Obsidian's typings, and so its scan, date the functions the plugin
  uses at 0.16.0 (`getLeaf`), 1.2.3 (`setDisabled`) and 1.4.0 (`createFolder`), and the manifest follows them. Versions below
  1.4.0 were never tested, and Obsidian older than 1.4.0 keeps getting 0.1.1 through `versions.json`.

### Fixed

- The create dialog, the overwrite dialog, the progress window, the Details window and the settings tab build their elements with
  Obsidian's helpers (`createEl`, `createDiv`) instead of `createElement` on the document of the dialog. The preview strip is
  still built from the dialog's document.
- The dialog's own refresher that puts a dropdown back to the stored value no longer returns one of Obsidian's controls, which
  look like promises to a type-aware linter.

## [0.1.1] - 2026-12-08

A maintenance release that fixes what a check against the published review rules for Obsidian's community plugin list found.
The planners it makes are unchanged.

### Fixed

- The plugin file no longer contains code that starts a background worker. It came from a library that the plugin never uses to
  draw pictures; its asynchronous decoder is replaced by a plain one, and the build now fails if worker code, `eval` or
  `new Function` ever appear in the plugin file.
- Timers use the Obsidian window (`window.setTimeout`), as Obsidian's guidelines ask.

### Changed

- The README says how to install the plugin from the community list or by hand from the latest release, and no longer says that
  the plugin is not listed yet.
- Releases are built by a GitHub workflow from a pushed tag: it runs the checks, builds `main.js`, signs a build provenance
  attestation for the three release files and drafts the release.
- A contributing guide (CONTRIBUTING.md) describes the setup, the commands, the project rules, how to report a bug and how to make a
  release.

## [0.1.0] - 2026-12-08

The first release.

### Added

- Hyperlinked PDF planners for printing and for e-ink pen tablets, made from the command palette or the ribbon icon:
  "Create planner…", "Create planner for this week" and "Create planner for next week".
- Pages: a contents page, month grids, week pages (rows or columns) and day pages with an hourly schedule, priorities, a task
  list and notes. Optional lined, dotted or grid writing pages after each day or each week.
- Links: every day of a month leads to its day page, day pages link to their week and month, navigation tabs sit on the page
  edge, and every entry of the contents page and the PDF outline is a link. Optionally each day page links to that day's daily
  note in Obsidian.
- Page sizes: A4, A5 and Letter for printing and one e-ink profile (10 inch, 3:4), in portrait or landscape, with an optional
  left-handed layout. A planner covers up to 366 days.
- Blank planners, or prefilled planners that place tasks, events and an excerpt of the daily note on the right pages. Tasks are
  read from emoji dates, inline fields and time blocks (each can be turned off); events and important dates come from note
  properties that hold a date; the excerpt is the text under a heading you name.
- A create dialog that remembers your last choices, with a preview strip showing the first page of each kind of page before you
  generate. The preview can be switched off.
- Large planners are made in chunks that yield to Obsidian between slices of work, with a progress window and a Cancel button
  for long runs.
- A confirmation before an existing PDF is replaced: replace it, keep both, or cancel.
- A settings tab with five sections: Output, Calendar, Daily notes, Prefill and Page.
- English labels and dates, with the week starting on Monday or Sunday and optional week numbers. The bundled font is Atkinson
  Hyperlegible Next (SIL Open Font License 1.1).
- Fully local: no network requests, no account, no telemetry. The vault is only read; the only files written are the PDF and the
  plugin's own settings file.

### Known limitations

- Desktop only: phones and tablets are not supported in 0.1.0.
- No generated planner has been checked by hand in a PDF reader or on a device yet: not in Obsidian's PDF viewer, Adobe
  Acrobat Reader, macOS Preview, the Kindle Scribe (copied by USB or with Send to Kindle), or on phones. The e-ink profile's room for a device's own toolbar is a placeholder until it is measured on a
  device.
