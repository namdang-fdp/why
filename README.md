<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packaging/icon/kit/lockup-horizontal-dark.svg">
    <img src="packaging/icon/kit/lockup-horizontal-light.svg" width="300" alt="why">
  </picture>
</p>

# WHY

Read what your coding agent wrote, comment on it line by line, and hand the
review back to the agent as one file. A desktop app (Tauri) over a small Go
backend that watches your working tree and keeps the diff live while the
agent edits.

- **Live diff** of every worktree against its base, or of a pull request.
- **Comments that follow the code:** a remark stays on its line while the
  agent edits around it, and turns *stale* rather than jumping to the wrong
  line when its line is gone.
- **Mark:** say "I have read this far", then see only what changed since.
- **Test risk:** `why risk` flags a deleted test, an added skip, or fewer
  assertions, and exits 1 so CI can ask the same question.
- **Submit:** open comments become `.why/review-N.md`, and one line tells the
  agent where it is.

![WHY reviewing a live diff](site/src/assets/shots/hero.png)

## Quick start

Linux, x86_64.

1. **Download** the AppImage or the `.deb` from
   [Releases](https://github.com/namdang-fdp/why/releases/latest).
2. **Run** it on the repository your agent works in:
   ```bash
   chmod +x WHY_*_amd64.AppImage && ./WHY_*_amd64.AppImage ~/code/my-project
   # or: sudo apt install ./WHY_*_amd64.deb && why-gui ~/code/my-project
   ```
3. **Point your agent at it:** let the agent edit, comment on its lines as the
   diff updates, then Submit. The review is written to `.why/review-N.md` and
   copied, ready to paste back to the agent.

Every release file has a build provenance attestation. Check a download with
`gh attestation verify <file> --repo namdang-fdp/why`. The `why` CLI alone
(Linux and macOS) is in the same release as `why_<version>_<os>_<arch>.tar.gz`.

## Build

Needs Go 1.25+, git, and for the app Node 24, pnpm, Rust + the
[Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) and
`rsvg-convert`.

```bash
make            # bin/why
make test       # go vet + go test -race
pnpm --dir gui install --frozen-lockfile
make gui        # build the app and install it under ~/.local
```

## Use

```bash
why risk                          # working tree against HEAD
why risk --base main --strict     # against a branch, fail on fewer asserts too
```

The app starts `why-core __review` (the installed copy of `bin/why`) in the
repository on screen. It speaks one JSON object per line over stdin/stdout;
`internal/wire` has every message. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) maps the code and [docs/PROTOCOL.md](docs/PROTOCOL.md) the protocol.

## Configure

`~/.config/why/config.toml`, overridden key by key by `.why/config.toml` in a
repository:

```toml
[review]
ignore = ["package-lock.json", "**/*.pb.go"]

[templates]
submit_review = "review ready: {path} ({count} comment{s})"
```

## Credits

WHY is a Go port of [lgtm](https://github.com/kunkka19xx/lgtm) by
kunkka19xx and contributors, used under the Apache License 2.0. The review
model, comment anchoring and test-risk rules come from lgtm; the code was
rewritten in Go and the desktop app added on top. See [NOTICE](NOTICE).

## License

Apache License 2.0, see [LICENSE](LICENSE).
