# Security

WHY is early software maintained by one person. It has had no external security review.

## What it does and does not do

- It runs `git` (and, in the desktop app, `gh`, `rg` and your editor) against repositories you
  open. A repository's own git config, hooks and filters apply as they would to any git command.
- It writes only inside `.why/` in a repository (comments and review files), and that folder
  ignores itself in git.
- It makes no network requests of its own and has no telemetry. The desktop app calls `gh` only
  when you open pull requests.
- It installs nothing into your agents' configuration.

## Reporting a problem

Please use GitHub's private vulnerability reporting on
[namdang-fdp/why](https://github.com/namdang-fdp/why/security/advisories/new) rather than a
public issue. You can expect a first answer within a week.
