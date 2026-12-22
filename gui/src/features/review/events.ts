import { toast } from "sonner";
import { get, update } from "@/app/store";
import * as be from "@/bridge/client";
import type { Line, Incoming, Wire } from "@/bridge/client";
import { loadRisk } from "./risk";
import { raw, cursors, ancestors, openFile, openPlain } from "./files";
import { reveal } from "./cursor";
import { follow } from "./follow";
let extra: number;
let copyNext = false;
export function requestCopy() {
  copyNext = true;
  // hold: the comments turn sent only once the copy worked (see onWritten).
  be.send({ type: "submit", pane: "", hold: true });
}
export function resetSession() {
  copyNext = false;
  update({ savingComment: false });
  clearTimeout(extra);
  raw.clear();
}
export function copy(text: string, said: string) {
  return be
    .call("copy_text", { text })
    .then(() => {
      toast(said);
      return true;
    })
    .catch((e) => {
      toast(String(e));
      return false;
    });
}
const same = (a: Line) => (b: Line) =>
  a.kind === b.kind && a.old === b.old && a.new === b.new;
export function onWire({ key, line }: Wire) {
  if (key !== get().review?.key) return;
  let m: Incoming;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  // The child repeats a push whenever anything stirs; skip the ones that say nothing new.
  const k = m.type + (m.type === "file" ? m.path : "");
  if (m.type === "files" || m.type === "file" || m.type === "fresh") {
    if (raw.get(k) === line) return;
    raw.set(k, line);
  }
  if (m.type === "files") onFiles(m);
  else if (m.type === "file") onFile(m);
  else if (m.type === "noted") {
    if (!m.op && get().savingComment) {
      update({ savingComment: false });
      if (m.ok && get().composer != null)
        update({ composer: null, composerReply: null, draft: "", focus: "diff" });
    }
    if (!m.ok) toast(m.why || "Could not save the comment");
  } else if (m.type === "fresh") onFresh(m);
  else if (m.type === "written") onWritten(m);
  // From the core when git fails, or from the app when the core died or speaks another protocol.
  else if (m.type === "error") {
    // The list that ends the error may be the one from before it.
    raw.clear();
    update({ loading: false, reviewErr: m.message, savingComment: false });
  }
}

function onFiles(m: Extract<Incoming, { type: "files" }>) {
  const { files, view } = get();
  const first = files.length === 0;
  const gone =
    view &&
    view.status !== "plain" &&
    !m.files.some((f) => f.path === view.path);
  update({ loading: false, reviewErr: "", files: m.files });
  if (first) {
    const n = new Map();
    for (const f of get().files)
      for (const d of ancestors(f.path)) n.set(d, (n.get(d) || 0) + 1);
    update({
      open: new Set(
        [...n].filter(([, count]) => count <= 40).map(([path]) => path),
      ),
    });
  }
  if (gone) {
    update({ view: null, curPath: null, visual: null });
  }
  if (!get().curPath) openFile(get().files[0]?.path);

  clearTimeout(extra);
  extra = setTimeout(refreshExtra, 1500);
}

function onFile(m: Extract<Incoming, { type: "file" }>) {
  if (m.path !== get().curPath) return;
  if (get().want?.path === m.path) {
    const { line, old } = get().want!,
      idx = m.lines.findIndex((l) =>
        old
          ? l.kind === "del" && l.old === line
          : l.kind !== "del" && l.new === line,
      );
    update({ want: null });
    if (idx < 0) return openPlain(m.path, line);
    update({ view: m, cur: idx });
    reveal(true);
    return;
  }
  const { view, cur, composer, visual } = get();
  const prev =
    view?.path === m.path && view.status !== "plain" ? view.lines[cur] : null;
  const drafting =
    composer != null && view?.path === m.path ? view.lines[composer] : null;

  // The selection follows its lines; if an end is gone, so is the selection.
  if (visual != null) {
    const start = view?.lines[visual],
      at = start ? m.lines.findIndex(same(start)) : -1;
    const kept = at >= 0 && !!prev && m.lines.some(same(prev));
    update({ visual: kept ? at : null });
  }
  update({ view: m });
  if (get().composer != null) {
    update({ composer: drafting ? follow(m.lines, drafting) : -1 });
    if (get().composer! < 0) {
      // The draft stays: ␣c on another line picks it up.
      update({ composer: null, focus: "diff" });
      toast("That line changed. Your draft is kept: ␣c to place it");
    }
  }
  update({
    cur: prev
      ? Math.max(0, m.lines.findIndex(same(prev)))
      : (cursors.get(get().review!.key + "\0" + m.path) ?? 0),
  });
  update({ cur: Math.min(get().cur, Math.max(0, m.lines.length - 1)) });
}

async function refreshExtra() {
  const r = get().review;
  if (!r || get().screen !== "review") return;
  loadRisk();
  const [trees, all] = await Promise.all([
    be.call("list_worktrees", { repo: get().repo }).catch(() => null),
    r.kind === "worktree"
      ? be.call("list_files", { worktree: r.cwd }).catch(() => null)
      : null,
  ]);
  if (r !== get().review) return;
  if (trees) {
    update({ worktrees: trees.trees, base: trees.base });
  }
  if (all) update({ allFiles: all });
}

function onFresh(m: Extract<Incoming, { type: "fresh" }>) {
  update({
    fresh: {
      total: m.total,
      files: m.files,
      path: m.path,
      rows: new Set(m.rows),
    },
  });
  if (get().freshGo && m.path === get().curPath && m.rows.length) {
    update({
      cur: get().freshGo > 0 ? Math.min(...m.rows) : Math.max(...m.rows),
      freshGo: 0,
    });
    reveal(true);
  }
}
async function onWritten(m: Extract<Incoming, { type: "written" }>) {
  if (!copyNext)
    return toast(
      m.ok ? `${m.count} comment${m.count === 1 ? "" : "s"} written` : m.why,
    );
  copyNext = false;
  if (!m.ok) return toast(m.why);
  let copied = false;
  try {
    copied = await copy(
      await be.call("read_file", { worktree: get().review!.cwd, path: m.path }),
      "Review copied",
    );
  } catch (e) {
    toast(String(e));
  }
  if (copied) be.send({ type: "copied", path: m.path });
  else toast(`Not copied: the review is in ${m.path}, its comments stay open`);
}
