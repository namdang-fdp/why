# Contributing to WHY

Thank you for helping. WHY is small and maintained by one person, so a short issue first saves
both of us time.

## The flow

One change is one issue, one branch, one pull request.

1. **Open an issue** (bug or feature) and wait for a yes before large work.
2. **Branch** from `main`.
3. **Open a pull request** that links the issue. It merges when CI is green and it has a line in
   `CHANGELOG.md` under `## [Unreleased]` (skip that for changes no user would notice: CI, tests,
   typos).

Pull requests are squash-merged, so the title becomes the commit on `main`.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/): `type(scope): what changed`, in the
imperative, lower case. Types in use: `feat`, `fix`, `docs`, `test`, `ci`, `chore`, `refactor`.
Scopes are package or area names, for example `feat(risk): ...`, `fix(gui): ...`,
`chore(site): ...`.

## Build and test

The checks CI runs are in [`.github/workflows/ci.yml`](.github/workflows/ci.yml); that file is the
source of truth. Run the parts you touched before you push.
New to the code? Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first; [docs/PROTOCOL.md](docs/PROTOCOL.md) is the app↔core wire format.

### Go core (`cmd/why`, `internal/*`)

Needs Go (the version in `go.mod`) and `git`.

```bash
make build      # bin/why
make test       # go vet ./... and go test -race ./...
gofmt -l .      # must print nothing
```

The tests create throwaway repositories and commit to them, so git needs an identity
(`git config --global user.name` and `user.email`).

`make oracle` compares `bin/why` with the Zig lgtm it was ported from. It needs a built lgtm:
`LGTM_BIN=/path/to/lgtm make oracle`. CI does not run it.

### Desktop app (`gui/`)

A Tauri 2 shell (`gui/src-tauri`, Rust) around a Vite, React and TypeScript frontend (`gui/src`). On Linux it needs
the WebKitGTK libraries; on Debian or Ubuntu:

```bash
sudo apt-get install libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

```bash
pnpm --dir gui install --frozen-lockfile  # Node 24 and pnpm
make -C gui run                          # build bin/why and run the app from source on this repo
cd gui/src-tauri && cargo test --locked  # the Rust tests
make gui                                 # build and install under ~/.local
```

`pnpm --dir gui dev` opens a Vite server for a browser preview. The preview replays a
captured review from `gui/ui/fixtures/mock.json`. That is enough for most UI work.

### Site (`site/`)

Astro, Node 24 and pnpm.

```bash
cd site
pnpm install
pnpm build
pnpm check && pnpm check:version && pnpm check:copy && pnpm check:size
```

`check:version` reads `cmd/why/main.go` and `CHANGELOG.md`, so a version bump touches all three.

## Compatibility while in 0.x

WHY follows [Semantic Versioning](https://semver.org/). Before 1.0:

- **May change between minor versions** (0.1 to 0.2): the files under `.why/`, config keys
  (`.why/config.toml` and `~/.config/why/config.toml`), and the JSON-lines protocol between the app
  and `why __review`. Every such change is called out in `CHANGELOG.md`.
- **Stable**: the exit codes of `why risk`: `0` no test weakened, `1` a test was certainly
  weakened (or the diff could not be read), `2` a usage error.

## Security

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

## Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
