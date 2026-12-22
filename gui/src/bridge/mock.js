let mock;
let listener;
export function subscribe(cb) {
  listener = cb;
  return () => {
    listener = null;
  };
}

const loadMock = async () =>
  (mock ||= await (await fetch("fixtures/mock.json")).json());
const emit = (key, obj) =>
  setTimeout(() => listener?.({ key, line: JSON.stringify(obj) }), 0);
const freshOf = (path) => ({
  type: "fresh",
  total: 3,
  files: { [path]: 3 },
  path,
  rows: [2, 3, 4],
});
const lag = (ms) => new Promise((r) => setTimeout(r, ms));

export async function mockInvoke(cmd, a) {
  const m = await loadMock();
  const allLines = () =>
    Object.values(m.file).flatMap((f) =>
      f.lines.map((l) => ({ path: f.path, l })),
    );
  switch (cmd) {
    case "startup":
      return { arg: location.hash === "#repo" ? m.repo : null, state: {}, warning: null };
    case "repo_of":
      return {
        repo: m.repo,
        worktree: a.path === m.repo ? m.repo : m.worktrees[1].path,
      };
    case "list_projects":
      return ["why", "api", "web", "notes"]
        .map((n) => ({ path: `/home/you/code/${n}`, name: n }))
        .concat([{ path: "/home/you/code/why-gui", name: "why-gui" }]);
    case "list_dirs":
      return ["code", "work", "notes"]
        .map((n) => ({ path: `/home/you/${n}`, repo: n === "code" }))
        .filter((d) => d.path.startsWith(a.prefix.replace("~", "/home/you")));
    case "list_worktrees":
      return { trees: m.worktrees, base: "main" };
    case "fork_point":
      return a.worktree === m.repo ? null : "abc1234";
    case "list_files":
      return m.allFiles;
    case "read_file": {
      await lag(80);
      const f = allLines();
      return f
        .slice(0, 120)
        .map((x) => x.l.text)
        .join("\n");
    }
    case "grep": {
      await lag(60);
      return allLines()
        .filter((x) => x.l.text.toLowerCase().includes(a.query.toLowerCase()))
        .slice(0, 60)
        .map((x) => ({
          path: x.path,
          line: x.l.new || x.l.old,
          col: 1,
          text: x.l.text.trim(),
        }));
    }
    case "list_prs":
      return JSON.stringify(m.prs);
    case "pr_refs":
      await lag(300);
      return { base: "b0", target: "t0" };
    case "finish_pr":
      await lag(300);
      mock.finished = a;
      return `${a.remarks.length} inline`;
    case "stale_worktrees":
      await lag(200);
      return {
        stale: [
          {
            path: m.worktrees[3].path,
            branch: m.worktrees[3].branch,
            reason: "merged #63",
          },
        ],
        dirty: 1,
      };
    case "remove_worktree":
      await lag(200);
      m.worktrees = m.worktrees.filter((w) => w.path !== a.path);
      return;
    case "copy_text":
      mock.copied = a.text;
      return;
    case "open_editor":
      mock.edited = a;
      return;
    case "pr_threads":
      return [
        {
          id: 11,
          path: "README.md",
          line: 3,
          original_line: 3,
          side: "RIGHT",
          in_reply_to_id: null,
          user: "linh",
          body: "Mention --json in the usage block too?",
          created_at: "2026-12-14T09:00:00Z",
        },
        {
          id: 12,
          path: "README.md",
          line: 3,
          original_line: 3,
          side: "RIGHT",
          in_reply_to_id: 11,
          user: "nam",
          body: "Done in the next push.",
          created_at: "2026-12-14T10:00:00Z",
        },
        {
          id: 13,
          path: "README.md",
          line: null,
          original_line: 9,
          side: "RIGHT",
          in_reply_to_id: null,
          user: "linh",
          body: "Old note on code that moved.",
          created_at: "2026-12-10T10:00:00Z",
        },
      ];
    case "reply_thread":
      await lag(200);
      return "99";
    case "risk":
      return {
        code: 1,
        text: "\n internal/risk/risk_test.go  1 test removed, 1 fewer assertion\n   60  - func TestQuotedVocabularyIsData(t *testing.T) {\n\n 1 file checks less than it did: 1 test removed, 1 fewer assertion\n\n",
      };
    case "list_fonts":
      return ["Fira Code", "JetBrains Mono", "Iosevka"];
    case "open_review":
      await lag(450);
      mock.key = a.key;
      emit(a.key, m.files);
      return;
    case "send": {
      const msg = JSON.parse(a.line),
        w = mock.key;
      if (msg.type === "open" && m.file[msg.path]) {
        mock.open = msg.path;
        emit(w, m.file[msg.path]);
        emit(
          w,
          mock.freshOn
            ? freshOf(msg.path)
            : { type: "fresh", total: 0, files: {}, path: msg.path, rows: [] },
        );
      }
      if (msg.type === "mark") {
        mock.freshOn = true;
        emit(w, {
          type: "fresh",
          total: 0,
          files: {},
          path: mock.open || "",
          rows: [],
        });
        setTimeout(() => emit(w, freshOf(mock.open || "")), 1200);
      }
      if (msg.type === "unmark") {
        mock.freshOn = false;
        emit(w, {
          type: "fresh",
          total: 0,
          files: {},
          path: mock.open || "",
          rows: [],
        });
      }
      if (msg.type === "comment") {
        const f = m.file[msg.path],
          id = (mock.nid = (mock.nid || 0) + 1);
        f.notes.push({
          id,
          line: msg.new || msg.old,
          body: msg.text,
          state: "open",
          removed: !msg.new,
        });
        m.files.files.find((x) => x.path === msg.path).comments++;
        emit(w, { type: "noted", ok: true, id });
        emit(w, m.files);
        emit(w, f);
      }
      if (msg.type === "uncomment") {
        emit(w, { type: "noted", ok: true, id: msg.id, op: "uncomment" });
        for (const f of Object.values(m.file)) {
          const had = f.notes.length;
          f.notes = f.notes.filter((n) => n.id !== msg.id);
          if (f.notes.length < had) {
            m.files.files.find((x) => x.path === f.path).comments--;
            emit(w, m.files);
            emit(w, f);
          }
        }
      }
      if (msg.type === "copied") mock.copiedReview = msg.path;
      if (msg.type === "submit")
        emit(w, {
          type: "written",
          ok: true,
          count: 1,
          path: ".why/review-1.md",
        });
      return;
    }
    default:
      return;
  }
}
