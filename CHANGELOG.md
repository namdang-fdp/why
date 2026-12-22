# Changelog

All notable changes to WHY are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Open settings and file search from the toolbar. Copy a line reference or mark a file viewed
  from the file header.

- Refresh pull requests, worktrees and the open PR's head: `R`, a titlebar button, or bringing
  the window back. A PR with new commits reopens at its new head.

- Visual mode in the diff: `v` selects lines and `y` copies their code, without line numbers or
  `+`/`-` signs.

### Changed

- Keys: `Space y` copies all comments for the agent (was `Space Y`), and `x` marks a file viewed
  (was `v`). Copying a line reference no longer has a key; its button in the file header stays.
- Review protocol 2: a note on a removed line gives its old-side line number. App and core must
  be updated together.
- Releases are Linux only for now: the `why` CLI is no longer built for macOS.
- Keep keyboard focus inside open dialogs and support arrow keys in segmented controls.

### Fixed

- A pull, commit or reset on a clean tree now refreshes the diff: the status signature includes `HEAD`.
- Worktree reviews report comment save failures and keep unsaved drafts available to retry.
  The core saves comments atomically, and reviews containing only stale comments can be submitted.
- Finishing a pull request review sends it again, without inline comments, only when GitHub
  refuses it (HTTP 422). Any other error is shown instead of posting a second review, and the
  toast says when the inline comments went in the body.
- The app's state is written atomically and a failed save is reported. A damaged state file is
  moved to `gui.json.bad` instead of being overwritten.
- Copy checks each clipboard tool's exit code and falls through to the next one (`wl-copy`,
  `xclip`, `xsel`, `pbcopy`). Copying the review marks its comments sent only after the copy
  worked: `submit` takes `hold`, and the new `copied` message confirms it.
- A comment being written follows its line when the agent edits the file, and keeps the draft
  when the line is gone.
- Opening a pull request review no longer marks the worktree's comments stale.
- Comments on removed lines show on their line and can be deleted.
- A git failure, such as a missing base or a worktree that is gone, is an error instead of an empty
  review, and the review comes back by itself once git works.
- A review backend that stops is reported with its exit status and last error output instead of
  loading forever.
- A message the review backend did not get is reported instead of dropped.
- A review that cannot be shown says why in place of the diff, with a button (or `R`) to reopen it.

## [0.1.0] - 2026-12-16

A new start: WHY is now a Go port of [lgtm](https://github.com/kunkka19xx/lgtm)'s review
backend, with a Tauri desktop app on top. The earlier Rust/React WHY (0.1–0.3) is retired.

### Added

- `why __review`: the desktop app's backend. One repository's live diff over stdin/stdout,
  one JSON object per line.
- Comments on any line, carried across edits by a patience line map, a moved-block search and a
  whitespace-insensitive search. A comment whose line is gone turns stale instead of moving.
- Mark: "I have read this far". Rows that changed after the mark are flagged.
- Submit: open comments become `.why/review-N.md`, and one line tells the agent where it is.
- `why risk`: flags a deleted test, an added skip, or fewer assertions; exits 1 when a test was
  certainly weakened (`--strict` also fails on fewer assertions).
- Syntax colour for 200+ languages via chroma.
- Desktop app: worktrees and pull requests side by side, file tree and search, unified or split
  diff, light and dark.
- New logo: a question mark made of code lines.
- Protocol handshake: the core's first line says which wire protocol it speaks
  (`{"type":"hello","protocol":1,"version":"0.1.0"}`). The app refuses a core that speaks another
  one, or none, with "WHY app expects protocol 1, core speaks N: update both" instead of failing
  silently.
- Packaged release: the Linux app as an AppImage and a `.deb` with the core inside, and the `why`
  CLI for Linux and macOS (amd64, arm64), each with a build provenance attestation.

### Fixed (compared with lgtm)

- Paths with spaces no longer end in a stray tab.
- A removed line starting with `-- ` is no longer read as a diff header.
- A change made while the first diff runs is no longer missed.
- An over-long input line is dropped instead of ending the session.

[Unreleased]: https://github.com/namdang-fdp/why/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/namdang-fdp/why/releases/tag/v0.1.0
