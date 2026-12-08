# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
