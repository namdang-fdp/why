# Architecture

This page is a map for reading the code for the first time. It describes the code as it is.
Links point at the line that defines the thing named. The wire format between the app and the
core is documented separately in [PROTOCOL.md](PROTOCOL.md).

## Processes

```mermaid
flowchart LR
  UI["Page: gui/src (React)"]
  App["App: Tauri, src-tauri (Rust)"]
  Core["why-core __review (Go)"]
  Risk["why-core risk (Go)"]
  Git["git"]
  GH["gh"]
  RG["rg"]
  Ed["terminal + $EDITOR"]
  Clip["wl-copy / xclip / pbcopy"]
  UI -->|"invoke(command)"| App
  App -->|"wire event {key, line}"| UI
  App -->|"stdin: JSON lines"| Core
  Core -->|"stdout: JSON lines"| App
  App -->|"spawn, read stdout"| Risk
  Core --> Git
  Risk --> Git
  App --> Git
  App --> GH
  App --> RG
  App --> Ed
  App --> Clip
```

- **The page** (`gui/src`) draws everything and owns no process. It reaches the outside only
  through [the typed client](../gui/src/bridge/client.ts): `call` invokes a Tauri command, and `onWire`
  receives the core's lines. Opened in a plain browser, the page replays
  `gui/ui/fixtures/mock.json` instead.
- **The app** ([`gui/src-tauri/src`](../gui/src-tauri/src)) starts one `why-core __review` child for
  the review on screen and relays its lines. It answers every question about worktrees, files,
  search and pull requests itself, by running `git`, `gh` and `rg`.
- **The core** (`why-core __review`, built from `cmd/why`) owns one repository's review: the
  diff, the comments, the mark, and the files under `.why/`. It runs only `git`.
- **`why-core risk`** is the same binary as a one-shot command. The app runs it for the
  weakened-tests markers, and CI can run it as `why risk`.

Who calls which external tool:

| Tool | Called by | For |
|---|---|---|
| `git` | core ([`gitx.Run`](../internal/gitx/gitx.go#L26)), app ([`git`](../gui/src-tauri/src/git.rs#L61)) | Diffs, status polling, blobs (core). Worktrees, file lists, fork points, fetching PR refs (app) |
| `gh` | app only | Listing PRs, PR threads, posting reviews and replies, finding stale worktrees |
| `rg` | app only | Text search in the palette ([`grep`](../gui/src-tauri/src/system.rs#L127)) |
| terminal + editor | app only | Open a file at a line ([`open_editor`](../gui/src-tauri/src/system.rs#L182)) |
| `fc-list`, clipboard tools | app only | Font list, copy to clipboard |

## Go packages

Read them in this order. Each one uses only the ones before it.

### `internal/wire`

**Owns** the JSON-lines message types and their encoding. It defines
[`Inbound`](../internal/wire/wire.go#L13) and [`Parse`](../internal/wire/wire.go#L28) (with the
required fields per type), [`Protocol`](../internal/wire/wire.go#L57) and
[`Hello`](../internal/wire/wire.go#L60), one struct per outbound message
([`Files`](../internal/wire/wire.go#L74) to [`Written`](../internal/wire/wire.go#L133)), and
[`Write`](../internal/wire/wire.go#L143), which writes one line with HTML escaping off.

**Does not** decide which message to send or when. That is `internal/reviewer`.

### `internal/diff`

**Owns** parsing unified `git diff` text. [`Parse`](../internal/diff/diff.go#L55) returns
[`File`](../internal/diff/diff.go#L35)s with numbered [`Line`](../internal/diff/diff.go#L21)s and
[`Hunk`](../internal/diff/diff.go#L28)s that index into them (`Lines[Lo:Hi]`). A file's status is
`modified`, `added`, `deleted`, `renamed` or `binary`. Binary files keep no lines.
[`File.Path`](../internal/diff/diff.go#L45) is the name the review uses: the old name for a deleted
file.

**Does not** run git or read files. Strings point into the input text, except a path that git
quoted: that one is decoded.

### `internal/gitx`

**Owns** running git and turning its output into `diff.File`s.

- [`Run`](../internal/gitx/gitx.go#L26) runs git with `--no-optional-locks` and
  `core.quotePath=false`. It maps "not a repository" to
  [`ErrNotARepo`](../internal/gitx/gitx.go#L20).
- [`DiffWorking`](../internal/gitx/gitx.go#L67) diffs a base against the working tree. It adds
  untracked files as synthesized `added` files: a file with a NUL byte in its first 8000 bytes
  counts as binary. In a repository with no commit, it falls back to `--cached`.
- [`DiffAt`](../internal/gitx/gitx.go#L93) diffs two trees.
  Both force the `a/` and `b/` prefixes, so the user's git config cannot change the paths.
- [`ReadWorking`](../internal/gitx/gitx.go#L144) reads a file of the working tree. A symlink reads as
  its target's name, as in git, and is never followed.
- [`Show`](../internal/gitx/gitx.go#L158) is `git show ref:path`.
- [`StatusSignature`](../internal/gitx/gitx.go#L167) is a hash of
  `git status --porcelain=v1 -z --branch --untracked-files=all`, plus the size and mtime of every
  path it lists, plus `HEAD`. Editing a file that is already modified changes the signature even though the
  status line stays the same, and so does a pull or reset on a clean tree.

**Does not** cache anything or watch the file system. Each call runs git again.

### `internal/comments`

**Owns** the reader's comments: storing them, carrying them across edits, and rendering them.

- [`Comment`](../internal/comments/store.go#L23) is one comment. `Line` is 1-based on the new side.
  `State` is `open`, `sent` or `stale` ([`State`](../internal/comments/store.go#L14)). `Anchor`
  is the text of the line at the time the comment was written.
- [`Store`](../internal/comments/store.go#L38) holds the comments and a `Dirty` flag. It has
  [`Add`](../internal/comments/store.go#L46), [`Remove`](../internal/comments/store.go#L66),
  [`MarkSent`](../internal/comments/store.go#L88) (open → sent; stale ones stay stale),
  [`Write`](../internal/comments/store.go#L157) and [`Read`](../internal/comments/store.go#L172)
  (JSONL; a bad row is skipped).
- [`Carry`](../internal/comments/store.go#L98) moves each non-stale comment on a path from the old
  text to the new one, using [`CarryLine`](../internal/comments/anchor.go#L20). That is a ladder of
  three tries: the patience line map, then the exact
  [5-line window](../internal/comments/anchor.go#L14) found anywhere (a moved block), then the
  same window with whitespace collapsed (a reindent). If no try places the line, the comment goes
  stale.
- [`Reconcile`](../internal/comments/store.go#L121) re-finds comments by their `Anchor` text,
  taking the match nearest the old line.
- [`LineMap`](../internal/comments/anchor.go#L187) is the old → new line map on its own.
  `internal/checkpoint` uses it.
- [`Render`](../internal/comments/report.go#L14) writes `# Review N` in markdown: the open and stale
  comments grouped by file.

**Does not** touch the disk, git or the wire. The caller passes in the texts and writes the bytes.

### `internal/checkpoint`

**Owns** the mark: the working tree as the reader last read it. [`Mark`](../internal/checkpoint/mark.go#L20)
holds, per file, the text at the mark and the old line numbers that were already deleted then.
[`FreshRows`](../internal/checkpoint/mark.go#L48) says, for each diff row, whether it arrived after
the mark:

- An added row is fresh when its new line is not in `LineMap(textAtMark, textNow)`.
- A removed row is fresh when its old line was not already removed at the mark.
- Every non-context row of a file that was not in the review at the mark is fresh.

**Does not** persist anything. The mark lives in memory for as long as the core process runs.

### `internal/review`

**Owns** one repository's diff and everything derived from it.
[`Review`](../internal/review/review.go#L23) holds `Dir`, `Base` (default `HEAD`), `Target`
(nil means the working tree) and the ignore globs.

- [`Regenerate`](../internal/review/review.go#L45) re-diffs and drops the per-generation caches.
  If the directory is not a repository, the review is empty rather than an error (`NoRepo`).
- [`WorkText`](../internal/review/review.go#L79) and [`HeadText`](../internal/review/review.go#L97)
  return the two sides of a file, read on demand and cached for one generation.
- [`Runs`](../internal/review/review.go#L111) is syntax colour, cached by path and content hash.
  The cache survives one more generation, so an unchanged file is not lexed again.
- [`Mark`](../internal/review/review.go#L134) and [`Unmark`](../internal/review/review.go#L144) set
  and drop the mark. [`Fresh`](../internal/review/review.go#L163) returns a file's fresh rows.

**Does not** know about comments, the wire or `.why/`.

### `internal/reviewer`

**Owns** `why __review`, the process the app talks to.
[`RunScoped`](../internal/reviewer/reviewer.go#L67) loads `.why/comments.jsonl` and writes the
hello. It then diffs once and pushes the review, and loops on two inputs: stdin lines
([`handle`](../internal/reviewer/reviewer.go#L147)) and a
[200 ms ticker](../internal/reviewer/reviewer.go#L31) that polls `StatusSignature`.

- [`refresh`](../internal/reviewer/reviewer.go#L232) re-diffs and carries the comments.
- [`comment`](../internal/reviewer/reviewer.go#L263) and
  [`submit`](../internal/reviewer/reviewer.go#L354) implement those two messages.
- [`writeState`](../internal/reviewer/reviewer.go#L406) writes every file under `.why/`.
- [`sendReview`](../internal/reviewer/reviewer.go#L437), [`sendFile`](../internal/reviewer/reviewer.go#L455)
  and [`sendFresh`](../internal/reviewer/reviewer.go#L501) build the outbound messages.

**Does not** talk to GitHub, read the app's state, or know about worktrees and pull requests. For
a pull request, the app passes it a base and a target, and the core treats them as two trees.

### `internal/risk`, `internal/config`, `internal/syntax`

- **`risk`** answers whether a change quietly weakened a test.
  [`Run`](../internal/risk/risk.go#L127) diffs, keeps the files whose extension has a test
  vocabulary ([`ForPath`](../internal/risk/langs.go#L51), [`Lang`](../internal/risk/langs.go#L12)),
  and counts test declarations, skips and assertions on each side. Matches inside string literals
  are not counted. [`Risk.Certain`](../internal/risk/risk.go#L29) (a test removed, a skip added,
  a test file deleted) makes the exit code 1. Fewer assertions alone counts only with `--strict`.
  It is substring matching, not parsing, and it is not used by `__review`.
- **`config`** [`Load`](../internal/config/config.go#L38)s the two settings
  ([`Config`](../internal/config/config.go#L15)): `review.ignore` and `templates.submit_review`.
  A missing or broken file is ignored. See [On-disk state](#on-disk-state) for precedence.
- **`syntax`** [`Lex`](../internal/syntax/runs.go#L64)es a file with chroma into per-line
  `[start, len, kind]` byte runs. The [kinds](../internal/syntax/runs.go#L16) map to the CSS
  classes `.k1`–`.k12`. A file over 1 MiB or of an unknown type gets no colour.

`internal/testrepo` is a test helper that makes throwaway repositories.

### `cmd/why`

[`run`](../cmd/why/main.go#L30) dispatches three commands:

- `--version`.
- `risk [--base R] [--target R] [--strict]`, which calls `risk.Run` and returns its exit code.
- `__review`, which calls `reviewer.RunScoped` in the current directory, with its scope
  taken from `WHY_REVIEW_BASE` and `WHY_REVIEW_TARGET`. It reads no arguments; any it is given are ignored.

Both commands load config from the current directory. The version string is
[`version`](../cmd/why/main.go#L16).

## The app: `gui/src-tauri/src`

[`main`](../gui/src-tauri/src/main.rs#L15) fixes `PATH` for dock launches
([`fix_path`](../gui/src-tauri/src/system.rs#L39)) and registers 24 commands. When the window
exits, it stops the child. [`why_bin`](../gui/src-tauri/src/core.rs#L52) finds the core in this
order: `$WHY_BIN`, then `why-core` beside the app binary, then the repository's own `bin/why`,
then `why` on `PATH`.

One module per kind of work, and `main.rs` only registers their commands:

| Module | Owns |
|---|---|
| [`core.rs`](../gui/src-tauri/src/core.rs) | The `__review` child: spawn, hello check, relaying lines, `send`, `risk` |
| [`git.rs`](../gui/src-tauri/src/git.rs) | Worktrees, fork point, file list, worktree removal |
| [`github.rs`](../gui/src-tauri/src/github.rs) | `gh` and `git fetch` for pull requests: list, refs, threads, posting a review |
| [`system.rs`](../gui/src-tauri/src/system.rs) | Clipboard, editor, fonts, `rg`, repo discovery, reading a file |
| [`state.rs`](../gui/src-tauri/src/state.rs) | The saved state and the start-up path |

Every command, grouped by side effect:

| Side effect | Commands |
|---|---|
| **Read-only** (local) | [`startup`](../gui/src-tauri/src/state.rs#L25) (state file and CLI arg; moves a damaged state file to `.bad`), [`repo_of`](../gui/src-tauri/src/git.rs#L73), [`list_projects`](../gui/src-tauri/src/system.rs#L57) (`~/Code`, `~/Projects`, `~/work`, two levels deep), [`list_dirs`](../gui/src-tauri/src/system.rs#L81), [`list_worktrees`](../gui/src-tauri/src/git.rs#L84), [`fork_point`](../gui/src-tauri/src/git.rs#L107), [`list_files`](../gui/src-tauri/src/git.rs#L115), [`read_file`](../gui/src-tauri/src/system.rs#L109) (refuses paths outside the worktree, files over 2 MiB, and binary files), [`grep`](../gui/src-tauri/src/system.rs#L127) (`rg`), [`list_fonts`](../gui/src-tauri/src/system.rs#L216) (`fc-list`), [`risk`](../gui/src-tauri/src/core.rs#L73) (runs `why-core risk`), [`log`](../gui/src-tauri/src/system.rs#L231) (to the app's stderr) |
| **Writes local state or starts processes** | [`save_state`](../gui/src-tauri/src/state.rs#L32) (the app's state file), [`open_review`](../gui/src-tauri/src/core.rs#L100) (stops the old child, spawns the new one, which writes `.why/`), [`send`](../gui/src-tauri/src/core.rs#L130) (one line to the child; `comment`, `uncomment` and `submit` write `.why/`), [`copy_text`](../gui/src-tauri/src/system.rs#L155) (clipboard), [`open_editor`](../gui/src-tauri/src/system.rs#L182) (spawns `$WHY_TERMINAL`/`$TERMINAL`/kitty… running `$EDITOR`, nvim by default) |
| **Deletes a worktree** | [`remove_worktree`](../gui/src-tauri/src/git.rs#L123): `git worktree remove` without `--force`. Refuses the main worktree and paths that are not worktrees of the repo, and git refuses a dirty one. The branch stays |
| **Network through `gh`, read** | [`list_prs`](../gui/src-tauri/src/github.rs#L29), [`stale_worktrees`](../gui/src-tauri/src/github.rs#L131) (finds worktrees whose PR is merged or closed at exactly their head and that have no changes), [`pr_threads`](../gui/src-tauri/src/github.rs#L160) |
| **Network through `gh`, posts to GitHub** | [`finish_pr`](../gui/src-tauri/src/github.rs#L70) (posts a review), [`reply_thread`](../gui/src-tauri/src/github.rs#L175) (replies to a thread at once) |
| **Network through `git fetch`** | [`pr_refs`](../gui/src-tauri/src/github.rs#L53): fetches `pull/N/head` and the base when they are missing, then returns the merge-base and head. It writes objects into the repository but runs no `gh` |

## The React page

- [main.tsx](../gui/src/main.tsx) mounts [App](../gui/src/app/App.tsx) after [bootstrap](../gui/src/app/bootstrap.ts) restores settings and subscribes to wire events before opening a path.
- [store.ts](../gui/src/app/store.ts) holds shared Zustand state. The picker, palette and forms own local input.
- [workspace](../gui/src/features/workspace) selects repositories, worktrees and pull requests.
- [review](../gui/src/features/review) handles incoming events, diff rows, comments and navigation.
- [shortcuts.ts](../gui/src/app/shortcuts.ts) maps keys to actions. [Dialogs](../gui/src/app/Dialogs.tsx) include
  settings, search, worktree cleanup and PR submission.
- [Settings](../gui/src/features/settings) owns preferences and [palette](../gui/src/features/palette) owns search.
- [Shared UI](../gui/src/components/ui) contains shadcn components styled with WHY theme tokens.
- Vite copies icons, fonts and preview fixtures from `gui/ui` to `gui/dist`.

## Key flows

### Open a repository

1. At boot, [`bootstrap`](../gui/src/app/bootstrap.ts) calls `startup`, which returns the saved state and an
   optional path argument. With a path, it calls [`openPath`](../gui/src/features/workspace/actions.ts). Without one,
   it shows the start screen.
2. `repo_of(path)` returns the main worktree and the worktree the path is in.
   [`openRepo`](../gui/src/features/workspace/actions.ts) calls `list_worktrees`. That returns every worktree with its
   commits ahead of `main`/`master` and its count of dirty files.
3. [`selectWorktree`](../gui/src/features/workspace/actions.ts) asks `fork_point` (the merge-base with the base
   branch). On a branch with its own work, the default scope is `branch` (base = fork point).
   Otherwise it is `uncommitted` (base = `HEAD`). `F4` switches scope.
4. [`startReview`](../gui/src/features/workspace/actions.ts) calls `open_review(cwd, key, base, target)`. The app
   kills the previous child and spawns `why-core __review` in `cwd`, with
   `WHY_REVIEW_BASE` set when there is a base. A reader thread checks the hello and then emits
   each line as a `wire` event tagged with `key`.
5. The core diffs and sends `files` and `fresh`. The page opens the first file, which sends
   `open`, and the core answers with `file` and `fresh`. 1.5 s after each `files` message, the
   page also refreshes worktrees, the full file list (`list_files`) and the risk markers (`risk`).
6. Once the review has started, `list_prs` and `stale_worktrees` (once per repo) fill the sidebar. If `gh` is missing or not signed
   in, the sidebar shows that and nothing else breaks.

### Refresh when files change

1. Every [200 ms](../internal/reviewer/reviewer.go#L31), the core computes `StatusSignature`. It
   skips this when a target is set, because two trees do not move.
2. If the signature differs from the last one, the core records it and waits.
3. It re-diffs only on a tick where the signature has *not* changed since the previous tick (a
   debounce). A burst of agent writes therefore becomes one re-diff, at most about two ticks
   after it ends.
4. [`refresh`](../internal/reviewer/reviewer.go#L232) captures each commented file's previous text
   from the old generation's cache, then `Regenerate`s, then carries the comments (next section),
   and saves `comments.jsonl` if anything moved.
5. The core sends `files`, `file` (for the open path) and `fresh`. The page drops any line that is
   byte-identical to the last one of the same type and path.

What is cached: file texts per generation, and syntax runs by content hash for one extra
generation (`internal/review`). Diffs and status are never cached; each tick runs
`git status`, and each refresh runs `git diff` and `git ls-files --others`. There is no
file-system watcher.

### Refresh what the core does not watch

The core polls only the tree on screen. Pull requests, other worktrees and a pushed PR head are
refreshed by the page's `refreshAll`: on `R`, the titlebar button, and when the window gets focus
again (at most every 10 s). It reruns `list_worktrees`, `stale_worktrees` and `list_prs`. If the
PR on screen has a new head, it reopens it there, unless there are drafts, which are keyed to
the old head: then it only says so.

### Comment anchoring

1. **Writing.** `comment` stores the 1-based new-side line and its text as `Anchor`. For a removed
   line, the core stores the hunk's first line that has a new-side number instead, with
   `removed: true` and the deleted line's own number and text, to show it on that row ([`comment`](../internal/reviewer/reviewer.go#L263)).
2. **Surviving edits.** On every refresh after the first,
   [`Carry`](../internal/comments/store.go#L98) maps each non-stale comment from the file's previous
   text to its new text, using the patience line map, then the exact 5-line window, then the
   whitespace-collapsed window.
3. **Going stale.** When none of the three places the line, the comment becomes `stale`. It is
   never moved to a guess. Stale comments still go into the next review file, flagged.
4. **Reviving.** After carrying, `Reconcile(staleOnly=true)` looks for each stale comment's
   `Anchor` text in the new file. If the line is back, for example after a revert, the comment
   returns there as `open`.
5. **Starting a session.** The core has no previous text on its first refresh. It runs
   `Reconcile(staleOnly=false)` instead: every comment whose `Anchor` is found moves to the nearest
   match and becomes `open`, whatever its state was, and one whose anchor is nowhere becomes
   `stale`.

The fixtures in `tests/fixtures/<scenario>/` record real edit sequences with the line each comment
should end on, and `internal/comments` tests run them.

### Mark and fresh rows

1. In a worktree review, `m` sends `mark`. [`Review.Mark`](../internal/review/review.go#L134)
   snapshots each file's current text and the old lines already removed.
2. After every regenerate, the core recomputes [`FreshRows`](../internal/checkpoint/mark.go#L48)
   for every file. `fresh` carries the per-file counts and the open file's row indexes.
3. The page highlights those rows. `]m`/`[m` jump between them. A file with fresh rows does not
   count as viewed.
4. `M` sends `unmark`, and an empty `fresh` clears the highlights. Restarting the child (switching
   worktree or scope, or reopening the app) also loses the mark.

### Submit → `.why/review-N.md`

1. In a worktree review, `Ctrl-s` sends `submit`.
2. [`submit`](../internal/reviewer/reviewer.go#L354) fails with `no comments to send` when nothing
   is open. Otherwise it picks the first `N` with no existing `.why/review-N.md`.
3. `Render` writes the open and stale comments, grouped by file and ordered by line. The file is
   written atomically (`.tmp`, then rename). The first write also creates `.why/.gitignore`
   containing `*`.
4. `MarkSent` turns the open comments into `sent`, so they are not asked twice. Stale ones stay
   stale and are asked again next time. The core then saves `comments.jsonl`.
5. The reply `written` carries the path, the count, and the agent line from
   `templates.submit_review`. The page shows the count. `Space y` ("copy review") submits with
   `hold`, which skips step 4, then reads the new file with `read_file` and puts it on the
   clipboard. Only a copy that worked sends `copied`, and step 4 runs then; a failed one leaves
   the comments open.

### Reviewing a pull request from the app

1. [`openPr`](../gui/src/features/workspace/actions.ts) calls `pr_refs`, which fetches what is missing and returns
   `{base: merge-base, target: head}`. It then starts a review in the main worktree with both
   set, so the core diffs two trees and does not poll.
2. Comments on a PR never reach the core. They are drafts in `saved.drafts`, keyed by repo, PR
   number and head commit, and saved in the app's state file
   ([`sendComment`](../gui/src/features/review/actions.ts)).
3. `pr_threads` loads the existing GitHub threads. `Space r` replies to one, and
   [`reply_thread`](../gui/src-tauri/src/github.rs#L175) posts the reply immediately.
4. `Ctrl-s` opens the [finish form](../gui/src/features/review/Finish.tsx), where you choose Comment, Approve
   or Request changes and write a summary. [`finish_pr`](../gui/src-tauri/src/github.rs#L70) posts
   one review with every draft as an inline comment. If GitHub refuses (a line outside the diff
   fails the whole review), it posts again with the drafts appended to the body. On success, the
   drafts are deleted.

## On-disk state

**In each reviewed worktree, `.why/`** (written only by the core):

| File | What |
|---|---|
| `comments.jsonl` | Every comment, one JSON object per line, in store order |
| `review-N.md` | One per submit, never overwritten |
| `.gitignore` | `*`, so `.why/` never shows as untracked |
| `config.toml` | Optional repository config, which you write |

The core owns `comments.jsonl` and replaces it atomically. Clients, including future MCP clients,
change comments through the core protocol.

A pull request review runs the core in the main worktree. It therefore reads, and may rewrite on
its first refresh, the main worktree's `comments.jsonl`.

**The app's own state** is `$XDG_STATE_HOME/why/gui.json`, or `~/.local/state/why/gui.json`
([`state_file`](../gui/src-tauri/src/state.rs#L17)). It holds recent repos, the last worktree per
repo, the scope per worktree, viewed files, PR drafts, settings, and pane layout. The page
rewrites it whole on every `persist()`, atomically (`.tmp`, then rename), and toasts a failed
save. `startup` moves a file that does not parse to `gui.json.bad` and says so, so the next save
does not write over the drafts in it.

**Config** ([`config.Load`](../internal/config/config.go#L38)) is read once when the core starts,
from these sources in order, each overriding the one before key by key:

1. Built-in defaults: no ignores; `submit_review = "review ready: {path} ({count} comment{s})"`.
2. `$XDG_CONFIG_HOME/why/config.toml`, or `~/.config/why/config.toml`.
3. `.why/config.toml` in the directory the core runs in.

A missing or unparsable file is skipped. The app has no config file. Its environment knobs are
`WHY_BIN`, `WHY_TERMINAL`, `TERMINAL`, `EDITOR` and `XDG_STATE_HOME`.

## Where to start reading

Read in this order. After each step, you should be able to answer its question.

1. **`internal/wire`**: what is the first line the core writes, and which inbound fields does
   each type require?
2. **`internal/diff`, `internal/gitx`**: how does an untracked file end up in the review, and
   why does `StatusSignature` include mtimes?
3. **`internal/comments`**: what are the three tries in `CarryLine`, and when does a comment
   become stale instead of moving?
4. **`internal/checkpoint`**: when is a removed row "fresh"?
5. **`internal/review`, `internal/reviewer`**: what happens between a file being saved and the
   page redrawing, and why is the first refresh different from later ones?
6. **`internal/risk`, `internal/config`, `internal/syntax`**: which change makes `why risk` exit
   1, and which only does with `--strict`?
7. **`cmd/why`**: how does `__review` learn its base and target?
8. **`gui/src-tauri/src`**: which commands can change something outside the machine, and
   which one can delete something?
9. **`gui/src/app/store.ts`, `features/review/files.ts`, `features/review/Finish.tsx`**: where does a PR comment live
   before it is posted, and where does a worktree comment live?
