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

## Build

Needs Go 1.25+, git, and for the app Rust + the
[Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) and
`rsvg-convert`.

```bash
make            # bin/why
make test       # go vet + go test -race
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
