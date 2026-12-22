# The review protocol

This is the wire format between the desktop app (`gui/src-tauri/src`) and its review
backend, `why-core __review` (`cmd/why` → `internal/reviewer`). The message types live in
[`internal/wire/wire.go`](../internal/wire/wire.go). Who sends what lives in
[`internal/reviewer/reviewer.go`](../internal/reviewer/reviewer.go) and
[`gui/src/features/review/events.ts`](../gui/src/features/review/events.ts).

> [!WARNING]
> This protocol is not stable. WHY is 0.x, and the protocol may change between minor versions.
> See [Compatibility while in 0.x](../CONTRIBUTING.md#compatibility-while-in-0x). The hello
> handshake described below stops an app and a core that disagree from talking past each other.

## Transport

- **Process.** The app starts one child per review on screen: `why-core __review`, with
  the reviewed worktree as its working directory
  ([`open_review`](../gui/src-tauri/src/core.rs#L162)). Opening another review stops the old
  child first. The core reads no arguments.
- **Framing.** UTF-8 JSON, one object per line, `\n`-terminated, in both directions. The core
  writes with HTML escaping off ([`wire.Write`](../internal/wire/wire.go#L150)). Every outbound
  field is always present, and arrays are `[]`, never `null`.
- **Stdin** carries inbound messages from the app to the core. The core reads it until EOF. When
  stdin closes, the core exits with status 0. A line longer than 1 MiB is dropped
  ([`maxLine`](../internal/reviewer/reviewer.go#L37)). A line that does not parse, or names an
  unknown type, is ignored and gets no reply.
- **Stdout** carries outbound messages from the core to the app. The core buffers them and
  flushes after each inbound message and after each poll tick. The app keeps the last
  lines of stderr to report with a death (see [`error`](#error-wireerror)).
- **Scope** comes from the environment, not from messages
  ([`cmd/why/main.go`](../cmd/why/main.go#L47)):

  | Variable | Meaning when set | Unset |
  |---|---|---|
  | `WHY_REVIEW_BASE` | Left side of the diff, any git revision | `HEAD` |
  | `WHY_REVIEW_TARGET` | Right side, as a tree (a commit) | The working tree |

  The four combinations: neither set means the working tree against `HEAD`. A base alone means the
  working tree against that base; the app uses this for a branch's fork point. Both set means a
  static tree-against-tree diff; the app uses this for a pull request. With a target set, nothing
  moves, so the core polls only to retry a failed diff.
- **Other variables.** `WHY_BIN` overrides which binary the app starts
  ([`why_bin`](../gui/src-tauri/src/core.rs#L56)). `XDG_CONFIG_HOME` moves the global config
  file ([`config.GlobalPath`](../internal/config/config.go#L30)).

In the app, each line the child writes becomes a Tauri `wire` event `{key, line}`. `key` names the
review the child belongs to, so the page drops lines from a child it has moved away from
([`onWire`](../gui/src/features/review/events.ts)). The page sends lines back through the `send` command.

## Handshake

The core's first line is always a `hello`, flushed before the first diff runs
([`reviewer.go:91`](../internal/reviewer/reviewer.go#L91)):

```json
{"type":"hello","protocol":2,"version":"0.1.0"}
```

| Field | Type | Meaning |
|---|---|---|
| `protocol` | int | [`wire.Protocol`](../internal/wire/wire.go#L57), the version of this format |
| `version` | string | The core's own version (`cmd/why`'s `version` constant) |

The app reads that first line in its reader thread
([`check_hello`](../gui/src-tauri/src/core.rs#L43)). It does not forward the line to the page. If
the line is not a hello, or names a different protocol than the app's
[`PROTOCOL`](../gui/src-tauri/src/core.rs#L39), the app treats the core as protocol 0. It then
sends the page a single error line instead of the review, and stops the core:

```json
{"type":"error","message":"WHY app expects protocol 2, core speaks 0: update both"}
```

A core that exits before its hello is reported as a death instead; see [`error`](#error-wireerror).

### When to bump `Protocol`

Bump it on any change an older app would misread:

- a field removed, renamed, or given another type or meaning,
- a message type removed or renamed,
- an inbound message the core now requires that an old app would not send.

Adding an optional inbound field, or an outbound field or message type that an old page ignores,
does not need a bump. The page ignores unknown types and unknown fields.

A bump touches four places: `Protocol` in [`wire.go`](../internal/wire/wire.go#L57), `PROTOCOL`
in [`core.rs`](../gui/src-tauri/src/core.rs#L39), the `hello` line in
[`tests/fixtures/wire/outbound.jsonl`](../tests/fixtures/wire/outbound.jsonl), and the protocol
numbers in `check_hello_wants_our_protocol` in `core.rs`. Call the change out in `CHANGELOG.md`.

## Inbound: app → core

Every inbound line is a [`wire.Inbound`](../internal/wire/wire.go#L13), and
[`wire.Parse`](../internal/wire/wire.go#L28) reads it. The core serves the eight types handled in
[`session.handle`](../internal/reviewer/reviewer.go#L158). Missing numbers read as `0` and missing
strings as `""`, except for the required fields listed below.

| Field | Type | Used by |
|---|---|---|
| `type` | string, required | all |
| `path` | string | `open`, `comment`, `copied` |
| `text` | string | `comment` |
| `new` | uint32 | `comment`: new-side line, 1-based; `0` means "a removed line" |
| `old` | uint32 | `comment`: old-side line, used when `new` is `0` |
| `pane` | string | `comment` (and sent on `submit`, where the core ignores it) |
| `id` | uint32 | `uncomment` |
| `hold` | bool | `submit`: write the review but leave its comments open until `copied` |

### `review`

Asks for the current file list again. The reply is `files`, then `file` (when a file is open),
then `fresh`.

```json
{"type":"review","repo":"/Users/me/code/lgtm"}
```

The core ignores fields it does not use, such as `repo` here (this example is from the
fixtures).

### `open`

Sets the open file. `path` is required. The reply is `file` for that path (nothing when the path
is not in the review), then `fresh`. The core re-sends `file` for the open path after every
refresh.

```json
{"type":"open","path":"src/retry.zig"}
```

### `comment`

Adds a comment. `path` and `text` are required. To comment on a new or context line, set `new` to
its new-side line. To comment on a removed line, set `new` to `0` and `old` to its old-side line.
The core then stores the comment on the hunk's first line that has a new-side number, flagged
`removed`.

```json
{"type":"comment","path":"src/retry.zig","new":0,"old":2,"text":"why remove it?"}
```

The reply depends on the result:

- **Success with an empty `pane`.** The page always sends `pane: ""`. The core replies `noted`
  with `ok: true` and the new id, then `files`, `file` and `fresh`.
- **Success with a non-empty `pane`.** The core marks the comment `sent` at once and replies
  `said` instead of `noted`. The current app never does this; the path is kept for a client that
  would forward the line to an agent.
- **Failure.** The core replies `noted` with `ok: false` and a reason, and sends nothing else.

### `uncomment`

Deletes comment `id`. `id` is required. The core replies `noted` with `op: "uncomment"` and
`ok: true` on success, followed by `files`, `file` and `fresh`. An unknown id is a successful
no-op. On a save failure, the core replies `noted` with `ok: false` and the reason in `why`.

```json
{"type":"uncomment","id":1}
```

### `mark` / `unmark`

`mark` records the working tree as the reader has now read it. `unmark` drops the mark. The reply
is `fresh`. The mark lives only in the child's memory and is gone when the child exits. The page
sends `mark` only for worktree reviews.

```json
{"type":"mark"}
```

### `submit`

Writes every open and stale comment to `.why/review-N.md` and marks the open ones `sent`. The
reply is `written`, then `files`, `file` and `fresh`.

```json
{"type":"submit","pane":""}
```

With `"hold":true` the comments stay open: the app is about to copy the review and marks them
sent only once that worked, with `copied`. A copy that fails leaves them open for the next
submit.

### `copied`

The review at `path`, written by the last held `submit`, reached the agent: its open comments
turn `sent`. Any other path is ignored. The reply is `files`, `file` and `fresh`, or a `noted`
with `op` `copied` when the store could not be saved.

```json
{"type":"copied","path":".why/review-1.md"}
```

### Types the core does not serve

[`tests/fixtures/wire/inbound.jsonl`](../tests/fixtures/wire/inbound.jsonl) also holds `hello`,
`watch`, `send`, `ping`, `key`, `spawn` and `close`. These come from the protocol of the
project WHY was ported from. They parse, and the core ignores them. The same is true of
`session`, `panes`, `screen`, `scrollback`, `sent`, `submitted`, `spawned`, `closed`, `pong` and
the `error` lines with a `code` in `outbound.jsonl`: this core never writes them. The wire tests pin only the lines listed
in [`wire_test.go`](../internal/wire/wire_test.go).

## Outbound: core → app

The core sends `files`, `file` and `fresh` unasked: once at start, and again after every refresh
that a change in the working tree triggers (see the
[refresh flow](ARCHITECTURE.md#refresh-when-files-change)). The page skips a line that is
byte-identical to the last one it saw of the same type and path.

### `hello`

See [Handshake](#handshake). Always first. Never reaches the page.

### `files`, [`wire.Files`](../internal/wire/wire.go#L74)

Every file in the review, in `git diff` order, with untracked files last.

| Field | Type | Meaning |
|---|---|---|
| `repo` | string | Absolute path of the reviewed worktree |
| `files[].path` | string | Repo-relative; the old name for a deleted file |
| `files[].status` | string | `modified`, `added`, `deleted`, `renamed` or `binary` |
| `files[].added` / `removed` | uint32 | Added and removed line counts |
| `files[].comments` | uint32 | Comments on this file that are not `sent` |

```json
{"type":"files","repo":"/Users/me/code/lgtm","files":[{"path":"src/retry.zig","status":"modified","added":3,"removed":1,"comments":1}]}
```

### `file`, [`wire.FileView`](../internal/wire/wire.go#L101)

The open file's diff rows, with colour and comments.

| Field | Type | Meaning |
|---|---|---|
| `path`, `status` | string | As in `files` |
| `lines[].kind` | string | `context`, `add` or `del` |
| `lines[].old` / `new` | uint32 | 1-based line numbers; `old` is `0` on `add`, `new` is `0` on `del` |
| `lines[].text` | string | The line, without its newline |
| `lines[].runs` | `[start, len, kind][]` | Syntax colour as byte offsets into `text`. `kind` is 1–12, styled `.k1`–`.k12` ([`syntax`](../internal/syntax/runs.go#L16)). Plain text has no run |
| `hunks[].at` | uint32 | Index into `lines` where a hunk starts |
| `hunks[].section` | string | The text after the `@@` header (often the enclosing function) |
| `notes[].id` | uint32 | Comment id |
| `notes[].line` | uint32 | Line it sits on, 1-based: the old side when `removed`, else the new side |
| `notes[].body` | string | The comment |
| `notes[].state` | string | `open`, `sent` or `stale` |
| `notes[].removed` | bool | Sits on a `del` row. A comment on a removed line the diff no longer shows has `false` and its surviving new-side line |

```json
{"type":"file","path":"src/retry.zig","status":"modified","lines":[{"kind":"context","old":1,"new":1,"text":"const max = 3;","runs":[[0,5,4],[12,1,3]]},{"kind":"del","old":2,"new":0,"text":"fn retry() void {}","runs":[]},{"kind":"add","old":0,"new":2,"text":"fn retry(n: u32) void {}","runs":[]}],"hunks":[{"at":0,"section":""}],"notes":[{"id":1,"line":2,"body":"cap this?","state":"open","removed":false}]}
```

Binary files have no lines and no hunks.

### `fresh`, [`wire.Fresh`](../internal/wire/wire.go#L111)

Which rows arrived after the mark. Without a mark it is empty, which tells the page to clear what
it showed.

| Field | Type | Meaning |
|---|---|---|
| `total` | int | Fresh rows across the whole review |
| `files` | object | Path → fresh row count, only for paths with at least one |
| `path` | string | The open file (`""` when none) |
| `rows` | int[] | Indexes into that file's `file.lines` that are fresh |

```json
{"type":"fresh","total":2,"files":{"m.go":2},"path":"m.go","rows":[8,9]}
```

### `noted`, [`wire.Noted`](../internal/wire/wire.go#L119)

The result of a `comment` or `uncomment`, or a failed `copied`.

| Field | Type | Meaning |
|---|---|---|
| `ok` | bool | The change succeeded |
| `id` | uint32 | The comment id on success, or `0` on failure |
| `why` | string | The validation or filesystem error on failure |
| `op` | string | `uncomment` for a deletion result, `copied` for a failed `copied`, omitted for a comment result |

```json
{"type":"noted","ok":true,"id":1,"why":""}
```

### `said`, [`wire.Said`](../internal/wire/wire.go#L127)

The reply to a `comment` with a non-empty `pane`. `line` is the one line to hand to an agent,
`path:line - body` with newlines flattened. The comment is already `sent`.

```json
{"type":"said","id":2,"line":"m.go:4 - say it"}
```

### `written`, [`wire.Written`](../internal/wire/wire.go#L133)

The result of a `submit`.

| Field | Type | Meaning |
|---|---|---|
| `ok` | bool | The review file was written |
| `path` | string | Repo-relative, for example `.why/review-1.md` |
| `count` | int | Comments in it (open plus stale) |
| `line` | string | The `templates.submit_review` config text with `{path}`, `{count}` and `{s}` filled in: the line that tells the agent where the review is |
| `why` | string | Reason on failure: `no comments to send` or `the review could not be written` |

```json
{"type":"written","ok":true,"line":"review ready: .why/review-1.md (1 comment)","path":".why/review-1.md","count":1,"why":""}
```

### `error`, [`wire.Error`](../internal/wire/wire.go#L144)

Why there is no review to show. The page shows `message` in place of the diff, with a button that
reopens the review, until the next `files`.

| Field | Type | Meaning |
|---|---|---|
| `message` | string | The reason, possibly several lines |

```json
{"type":"error","message":"not a git repository: /Users/me/code/lgtm"}
```

It has two senders:

- **The core**, when `git diff` or `git status` fails: a base that does not exist, or a worktree
  that is gone. The line replaces the pushed `files`, `file` and `fresh`, and is not
  repeated while the message stays the same. `open`, `mark` and `unmark` still answer from the last
  good diff. The core tries again every [second](../internal/reviewer/reviewer.go#L35)
  and sends the review once git works.
- **The app**, when the core speaks another protocol or exits by itself. The message then has the
  exit status and the last lines of stderr. A core the app stopped on purpose is not reported. The
  app does not restart the core; until the review is reopened, the `send` command fails.

Where to find each example: `hello`, `files`, `file`, `noted` and `error` above are lines from
[`tests/fixtures/wire/outbound.jsonl`](../tests/fixtures/wire/outbound.jsonl), which
[`wire_test.go`](../internal/wire/wire_test.go) checks byte for byte. The inbound `review`, `open`,
`comment` and `uncomment` examples are from `inbound.jsonl`. `fresh`, `said` and `written` were
captured from `bin/why __review` on a scratch repository; the fixtures do not hold them yet.
