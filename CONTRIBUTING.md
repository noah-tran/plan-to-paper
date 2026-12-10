# Contributing to Plan to Paper

Thank you for helping. This page tells you how to set up the project, which commands to run, which rules the code follows, how to
report a bug and how a release is made.

## Setup

Requires Node 22.13 or newer (LTS lines 22, 24, 26), as required by Vitest 5 and ESLint 10.

```bash
git clone https://github.com/noah-tran/plan-to-paper.git
cd plan-to-paper
npm ci
```

## Commands

```bash
npm run dev          # esbuild watch mode, rebuilds main.js on every change
npm run lint         # ESLint on src and test, then check that no Obsidian function is newer than minAppVersion
npm run typecheck    # tsc: product code without Node types, then the tests
npm test             # Vitest
npm run build        # typecheck, production bundle to main.js, then the bundle checks
npm run test:bundle  # after a build: run main.js in a vm context without Node globals, read the PDF back
npm run bench        # generation timing benchmark (recorded, not a gate)
```

Run `npm run lint`, `npm test`, `npm run build` and `npm run test:bundle` before you push. The same steps run in CI.

To try the plugin, build it and put `main.js`, `manifest.json` and `styles.css` into
`<vault>/.obsidian/plugins/plan-to-paper/` of a throwaway vault (see [README.md](README.md#development)).

## Project rules

1. **Fully local.** No network calls, no accounts, no telemetry.
2. **The vault is only read.** The plugin writes only the PDF and its own settings file.
3. **Public Obsidian API only.** Never call into another plugin's internals.
4. **No company, brand or shop names** in code, docs or the plugin name, except Obsidian and the readers and devices that the README
   already names.
5. **MIT-compatible dependencies only** (MIT, ISC, BSD, Apache-2.0; OFL-1.1 for fonts). No GPL or AGPL code.
6. **PDF pages stay vector.** Never rasterise a page.
7. **English only.** Code, comments, docs and the plugin are in English.
8. **All UI text goes through `src/core/i18n`.** No text for the user in other files.
9. **Commits follow [Conventional Commits](https://www.conventionalcommits.org/)** (`fix: ...`, `feat: ...`, `docs: ...`).
10. **Line endings are LF** (see `.gitattributes` and `.editorconfig`).

## Report a bug

Open an issue with the [bug report template](.github/ISSUE_TEMPLATE/bug.md): what happened, what you expected, and the steps to
repeat it. Add your Obsidian version and operating system, and the PDF reader or device if the problem is in the PDF. A feature idea
goes in an issue with the [feature template](.github/ISSUE_TEMPLATE/feature.md). Do not paste notes from your vault that you want to
keep private.

## Release process

The version is the same in four files, and the tag is the version without a `v`.

1. Pick the version `X.Y.Z` (Semantic Versioning).
2. Bump it:
   - `npm version X.Y.Z --no-git-tag-version` sets `package.json` and `package-lock.json`.
   - Set `"version": "X.Y.Z"` in `manifest.json`.
   - Add `"X.Y.Z": "<minimum Obsidian version>"` to `versions.json`.
3. Update [CHANGELOG.md](CHANGELOG.md): move the entries from `[Unreleased]` to a new `## [X.Y.Z] - YYYY-MM-DD` section. The release
   notes are taken from that section.
4. Run `npm run build`, commit (`chore: release X.Y.Z`) and merge to `main`.
5. Push a tag equal to the version, for example `git tag -a X.Y.Z -m X.Y.Z` and `git push origin X.Y.Z`. The tag has no `v`; Obsidian
   needs it to be the same as `manifest.json`'s version.
6. The [release workflow](.github/workflows/release.yml) fails unless the tag equals the version in `manifest.json`. Then it runs
   the `minAppVersion` check, the build and test:bundle (lint and the full tests run in CI on push), signs a build provenance attestation for `main.js`, `manifest.json` and `styles.css`, and
   creates a **draft** release with those three files and the notes from the changelog.
7. The owner reads the draft and publishes it.
