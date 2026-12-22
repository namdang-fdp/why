# Security

WHY is early software maintained by one person. It has had no external security review.

## What it does and does not do

Both the CLI and the desktop app run `git` against repositories you open. A repository's own git
config, hooks and filters apply as they would to any git command.

The CLI (`why`):

- Writes only inside `.why/` in a repository (comments and review files). That folder ignores
  itself in git.
- Makes no network requests and has no telemetry. It runs no program but `git`.

The desktop app (`why-gui`) runs the CLI for each review. Beyond that, it:

- **Writes its own state** (recent repository paths, the last worktree per repository, settings
  and layout) to `$XDG_STATE_HOME/why/gui.json`, by default `~/.local/state/why/gui.json`.
- **Removes git worktrees when you ask** from the Clean up dialog, one `git worktree remove` each,
  never with `--force`. It refuses the main worktree and paths that are not worktrees of the
  repository, and git refuses one with changes in it. The branch stays.
- **Calls `gh` as soon as a repository is opened**: it lists the repository's open pull requests,
  and lists all pull requests to tag worktrees whose pull request is merged or closed. These are
  reads, made with your `gh` login.
- **Fetches from the remote** (`git fetch` of `pull/N/head` and the base branch) when you open a
  pull request whose commits are not local, and reads that pull request's review comments
  through `gh`.
- **Posts to GitHub only when you press the button**: a review when you finish one
  (`gh api .../reviews`), a reply when you send one in a thread (`gh api .../replies`). Both act
  as your `gh` login.
- **Runs other programs on your machine**: `rg` for search, your editor (`$EDITOR`, default
  `nvim`) in a terminal (`$WHY_TERMINAL`, `$TERMINAL`, or the first of kitty, foot, alacritty,
  wezterm, ghostty) when you open a file, a clipboard tool (`wl-copy`, `xclip`, `xsel` or `pbcopy`) when
  you copy, `fc-list` for the font list, and the CLI itself (`why-core`, or `$WHY_BIN`). When
  started without `git` or `gh` on its `PATH` (from a dock, say), it runs your login shell once
  (`$SHELL -lc`) to read your `PATH`.
- **Reads directories** under `~/Code`, `~/Projects` and `~/work` (two levels) to list
  repositories, and lists folders as you type a path. It reads a file's text only inside the
  worktree on screen.

Apart from `gh` and `git fetch` as above, the app makes no network requests and has no telemetry.
Neither the CLI nor the app installs anything into your agents' configuration.

## Reporting a problem

Please use GitHub's private vulnerability reporting on
[namdang-fdp/why](https://github.com/namdang-fdp/why/security/advisories/new) rather than a
public issue. You can expect a first answer within a week.
