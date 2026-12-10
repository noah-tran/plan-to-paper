# Plan to Paper - PDF plan templates

An Obsidian plugin that generates hyperlinked PDF planners for printing and for e-ink pen tablets, optionally prefilled with
tasks, events and notes from your vault. It runs fully locally and never changes your notes.

**Desktop only: phones and tablets are not supported.** The manifest sets `isDesktopOnly: true`, so Obsidian on a
phone or tablet does not offer the plugin. The phone trial has not been run; phone support is to be decided before 1.0.0.

**Status:** an early version. It works, but it is not proven on every reader: what is tested by machine is listed under
[Tested devices and readers](#tested-devices-and-readers), and the tests on real PDF readers and devices are still to be done.

## What it does

- **Blank planner:** dated pages with nothing on them, from an empty vault.
- **Prefilled planner:** tasks, events and an excerpt of the daily note placed on the right day, week and month pages.
- **Pages:** a contents page, month grids, week pages and day pages (hourly schedule, priorities, task list, notes), and
  optional lined, dotted or grid writing pages after each day or each week.
- **Links:** every day cell of a month leads to its day page; day pages link to their week and month; navigation tabs on the page
  edge; every entry of the contents page. Optionally a link on each day page that opens that day's daily note in Obsidian.
- **Page sizes:** A4, A5 and Letter for printing, and one e-ink profile (10 inch, 3:4), in portrait or landscape, with an
  optional left-handed layout. A planner covers up to 366 days.
- **Dates and labels:** English only; the week starts on Monday or Sunday; week numbers can be shown.
- **Text:** the bundled font covers English (Latin) text. A character that the font does not have is drawn as a visible fallback
  character and counted in the notice that follows the run.
- **Large planners:** a full year of about 430 pages is made in chunks that yield to Obsidian between slices of work. A progress window with a
  Cancel button appears when a run takes more than half a second; cancelling writes nothing.
- **Preview strip:** the create dialog shows the first page of each kind of page, drawn from your choices, before you generate.
  It can be switched off in the dialog, and a preview that fails never blocks generating.
- **Vector pages:** pages are drawn as vector graphics, never as pictures, so text stays sharp and searchable.

## Install

**From the community list:** in Obsidian, open Settings, Community plugins, Browse, search for Plan to Paper, install it and
turn it on. This works once the plugin is listed there.

**By hand:**

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release on the
   [releases page](https://github.com/noah-tran/plan-to-paper/releases/latest).
2. Put the three files into `<your vault>/.obsidian/plugins/plan-to-paper/`. The folder name must be `plan-to-paper`.
3. In Obsidian, open Settings, Community plugins, reload the list, and turn on Plan to Paper.

You can also build the three files from this repository (see [Development](#development)).

Obsidian 1.4.0 or newer is required (the lowest version that has every function the plugin uses, per the API typings; the
plugin has not yet been run on a version that old). The plugin is **desktop only**: phones and tablets are not supported
yet.

## Use

Open the command palette and run one of the commands, or press the calendar icon in the ribbon:

| Command | What it does |
|---|---|
| Create planner… | Opens the dialog: range (this or next week, month, quarter or year, or custom dates), template set, page size, extra pages, mode (Blank or Prefilled) and the preview. Your choices are remembered |
| Create planner for this week | Makes this week's planner at once with your last choices |
| Create planner for next week | Makes next week's planner at once with your last choices |

The planner is saved as a PDF in the output folder (`Planners` by default) with a name made from a pattern
(`planner-{start}_{end}-{profile}` by default). A file that already exists is never replaced without asking: you can replace
it, keep both, or cancel. A notice shows the page count and, for a prefilled planner, how many tasks and events were placed, with
an Open button.

### Prefilled planners

Set Mode to Prefilled. The plugin finds your daily notes (set the folder and the date format in the dialog) and reads:

- **Tasks** with dates, in three formats that can each be turned off: emoji dates (due, scheduled, start and others),
  inline fields (`[due:: 2026-12-07]`) and time blocks at the start of a line (`09:00 - 10:30`).
- **Events and important dates** from note properties that hold a date. The property names are yours to choose (`date`, `due` and
  `birthday` by default).
- **An excerpt** of the daily note: the text under a heading that you name.

What does not fit on a page is cut off with a visible "more" marker, and never breaks the layout.

### Settings

Settings, Plan to Paper has five sections: Output (folder and file name pattern), Calendar (week start and week numbers), Daily
notes (folder and date format), Prefill (task formats, date properties, excerpt heading, the daily-note link) and Page (page
size, orientation, left-handed layout, schedule hours). A value that is not valid is not saved: a message says why, and the last
valid value stays in use.

## Privacy and safety

- **Fully local.** The plugin makes no network request, needs no account, collects no telemetry and does not update itself. It
  has no ads and no payment.
- **Read-only on your vault.** It reads your notes through Obsidian's public interface to prefill a planner and never creates,
  edits or deletes a note. The only things it writes are the planner PDF (and its output folder, if that folder does not exist
  yet) and its own settings file, `data.json`, in the plugin's folder.
- **Nothing is read outside your vault.** The plugin does not touch files outside the vault.
- **What the PDF contains.** A blank planner has dates and labels, and the links of the planner. A prefilled planner also has
  the text of the tasks, events and excerpts that were placed on it. When the daily-note link is on (the default, for blank and
  prefilled planners alike), each day page has a link of the form `obsidian://open?vault=<vault name>&file=<note path>`, so
  **the name of your vault and the paths of your daily notes are inside the PDF**, even when no such note exists. The create
  dialog says so when the link is on. The PDF's properties hold a title ("Planner" and the dates), the creation time and the
  plugin's name as the producer; no author. Turn off "Link to the daily note" in the settings to leave the vault name and the paths out. Treat a prefilled
  PDF like the notes it was made from before you share it.
- **Links to your notes only work where the vault is.** The `obsidian://` link opens a note only on a device where Obsidian is
  installed and has a vault of that name; elsewhere it does nothing or shows an error, depending on the reader.

## Tested devices and readers

This section says only what has been checked. Nothing here is a claim about a device that has not been tried.

**Checked by machine (every change, in CI):** unit and integration tests; every internal link of the generated planners is checked
against a manifest and resolves; the text of every page kind is read back from the PDF with pdf.js and equals what was drawn;
the built `main.js` is loaded in a plain script context without Node functions and makes a planner end to end; the plugin writes
no file other than the PDF output (a file system snapshot of a test vault before and after). The time of a full year is
recorded (not gated) by a benchmark on the CI runner (`npm run bench`).

**Checked by hand:** no planner made by the plugin has been checked on a PDF reader or a device yet.

**Not tested yet:**

| Reader or device | Status |
|---|---|
| Obsidian PDF viewer, desktop | not tested yet |
| Obsidian on a phone or tablet | not tested yet; not supported (desktop only) |
| Adobe Acrobat Reader | not tested yet |
| macOS Preview | not tested yet |
| Kindle Scribe, copied by USB | not tested yet |
| Kindle Scribe, Send to Kindle | not tested yet |
| Other e-ink pen tablets and tablet note apps | not tested; not planned for the first release |

The e-ink profile is sized for a 3:4 screen of 10 inches; the room that a device's own toolbar takes is a placeholder until it is
measured on a device. The plugin is desktop only because the phone trial has not been run; whether a later version
supports phones is decided after that trial.

## Name

"Plan to Paper" is the name of this plugin and `plan-to-paper` its id. It is an independent project, not made by or affiliated with
Obsidian or by any other product of a similar name.

## License

The plugin is released under the [MIT License](LICENSE).

It bundles software and a font under their own licenses, and the text of each travels inside `main.js` (as the comment at its
top):

- The PDF library and its helper packages (all under the MIT License; the list is in `esbuild.config.mjs`).
- The font **Atkinson Hyperlegible Next** (Regular and Bold), by its project authors, under the SIL Open Font License 1.1. The
  font files and the license text are in [assets/fonts/](assets/fonts/OFL.txt). The font is used unmodified, and a subset of it
  is embedded in each PDF that the plugin makes.

## Development

Requires Node 22.13 or newer (LTS lines 22, 24, 26), as required by Vitest 5 and ESLint 10.

```bash
npm ci            # install dependencies
npm run dev       # esbuild watch mode, rebuilds main.js on every change
npm test          # Vitest
npm run lint      # ESLint on src and test, then check that no Obsidian function is newer than minAppVersion
npm run typecheck # tsc: product code without Node types, then the tests
npm run build     # typecheck, production bundle to main.js, then check it has no Node built-ins, workers or eval
npm run test:bundle  # after a build: run main.js in a vm context without Node globals, read the PDF back
npm run bench     # generation timing benchmark (recorded, not a gate)
```

To try the plugin in a dev vault, build it and put `main.js`, `manifest.json` and `styles.css` into
`<vault>/.obsidian/plugins/plan-to-paper/`. The easiest way is to symlink (or clone the repo into) that folder
and run `npm run dev`, or copy the three files after each build. Then enable Plan to Paper under
Settings, Community plugins. Use a throwaway vault, not your real one.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project rules and the release process, and [CHANGELOG.md](CHANGELOG.md) for the
release history.

## Folder map

```text
.
├── README.md                   # Project overview and folder map
├── CONTRIBUTING.md             # Setup, commands, project rules, bug reports and the release process
├── CHANGELOG.md                # Release history (Keep a Changelog format)
├── LICENSE                     # MIT
├── package.json                # Scripts and dependencies (Node 22.13 or newer)
├── package-lock.json           # Locked dependency tree
├── tsconfig.json               # TypeScript settings for product code (no Node types, tests excluded)
├── tsconfig.test.json          # Same plus Node types, to type-check the tests
├── esbuild.config.mjs          # Bundles src/main.ts into main.js
├── eslint.config.mjs           # ESLint flat config
├── vitest.config.mts           # Vitest settings
├── manifest.json               # Obsidian plugin manifest
├── versions.json               # Plugin version to minimum Obsidian version
├── styles.css                  # Plugin styles (uses Obsidian's CSS variables)
├── src/                        # Plugin source (main.ts, fonts.ts, core/, pdf/, render/, ui/, vault/, with tests)
├── assets/
│   └── fonts/                  # Bundled font (Atkinson Hyperlegible Next) and its OFL.txt
├── test/                       # Fixture vaults and test helpers
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug report and feature request templates
│   └── workflows/
│       ├── ci.yml              # Markdown lint and link check, then plugin lint, test, build, bundle smoke test and benchmark
│       └── release.yml         # On a tag: minAppVersion check, build, bundle smoke test, build provenance, then a draft release
├── scripts/
│   ├── check-bundle.mjs        # Fails the build if main.js needs Node built-ins or has worker, eval or new Function code
│   ├── check-lazy.mjs          # Fails the build if the PDF code is no longer loaded on first use
│   ├── check-min-app-version.mjs # Fails the lint if an Obsidian function is newer than minAppVersion (by its @since)
│   ├── smoke-bundle.mjs        # Runs the built main.js without Node globals and reads its PDF back
│   ├── bench.mjs               # Generation timing benchmark (recorded, not a gate)
│   ├── bench-entry.ts          # One benchmark case, run by bench.mjs
│   └── esbuild-options.mjs     # Bundler settings shared by the build and the benchmark
├── .editorconfig
├── .gitattributes
└── .gitignore
```
