import { toast } from "sonner";
import { loadThreads } from "../workspace/actions";
import { get, update } from "@/app/store";
import * as be from "@/bridge/client";
import { drafts, prNotes, setDrafts, openFile, viewNotes } from "./files";
import { moveTo, reveal } from "./cursor";
import { copy, requestCopy } from "./events";
import { selectedCode } from "./visual";
export const markNow = () =>
  get().review?.kind === "worktree"
    ? (be.send({ type: "mark" }), toast("Marked"))
    : toast("Marks are for worktrees");
export const dropMark = () =>
  get().review?.kind === "worktree"
    ? (be.send({ type: "unmark" }), toast("Mark dropped"))
    : null;

export function jumpFresh(dir: number) {
  const rows =
    get().fresh.path === get().curPath
      ? [...get().fresh.rows].sort((a, b) => a - b)
      : [];
  const here =
    dir > 0
      ? rows.find((r) => r > get().cur)
      : [...rows].reverse().find((r) => r < get().cur);
  if (here != null) return moveTo(here, true);
  const n = get().files.length,
    i = get().files.findIndex((f) => f.path === get().curPath);
  const order = get()
    .files.map((f, k) => [f, (k - i + n) % n] as const)
    .filter(([f]) => get().fresh.files[f.path] && f.path !== get().curPath)
    .sort((a, b) => (dir > 0 ? a[1] - b[1] : b[1] - a[1]));
  if (!order.length)
    return toast(get().fresh.total ? "No more" : "Nothing new since the mark");
  update({ freshGo: dir });
  openFile(order[0][0].path, null, true);
}

export function jumpRisk(dir: number) {
  const n = get().files.length,
    i = get().files.findIndex((f) => f.path === get().curPath);
  const order = get()
    .files.map((f, k) => [f, (k - i + n) % n || n] as const)
    .filter(([f]) => get().risk.has(f.path))
    .sort((a, b) => (dir > 0 ? a[1] - b[1] : b[1] - a[1]));
  if (!order.length) return toast("No weakened tests");
  const f = order[0][0],
    r = get().risk.get(f.path)!,
    pl = r.places[0];
  openFile(f.path, pl?.line, true, pl && !pl.added);
  toast(r.summary);
}

// ---------- hand it on ----------
export function toggleVisual() {
  const { visual, view, cur } = get();
  if (view?.lines.length) update({ visual: visual == null ? cur : null });
}
export async function copySelection() {
  const { visual, view, cur } = get();
  if (visual == null || !view) return toast("Select lines with v first");
  const code = selectedCode(view.lines, visual, cur);
  const left = Math.abs(cur - visual) + 1 - code.length;
  const said = `Copied ${code.length} line${code.length === 1 ? "" : "s"}${left ? `, without ${left} removed` : ""}`;
  // A failed copy keeps the selection, to try again.
  if ((await copy(code.join("\n"), said)) && get().visual === visual)
    update({ visual: null });
}
export function copyRef() {
  const l = get().view?.lines[get().cur];
  if (!l) return;
  const ref = `${get().curPath}:${l.kind === "del" ? l.old : l.new}${l.kind === "del" ? " (removed)" : ""}`;
  return copy(ref, `Copied ${ref}`);
}
export function copyReview() {
  if (get().review?.kind === "pr") {
    const d = drafts();
    if (!d.length) return toast("No comments");
    copy(
      "# Review\n\n" +
        d.map((x) => `- ${x.path}:${x.line}\n  ${x.body}`).join("\n"),
      "Review copied",
    );
  } else {
    requestCopy();
  }
}
export function openEditor() {
  const l = get().view?.lines[get().cur];
  if (get().review?.kind !== "worktree")
    return toast("Open a worktree to edit");
  if (!l) return;
  be.call("open_editor", {
    worktree: get().review!.cwd,
    path: get().curPath!,
    line: l.new || l.old || 1,
  }).catch((e) => toast(String(e)));
}
export function commentHere(on: boolean) {
  if (get().savingComment) return;
  if (on && (!get().view?.lines.length || get().view!.status === "plain"))
    return toast("Not in the diff");
  if (!on) update({ composerReply: null });
  update({ composer: on ? get().cur : null, visual: null });
  update({ focus: on ? "insert" : "diff", draft: on ? get().draft : "" });

  if (on) reveal(false);
}

export async function sendComment(text: string) {
  if (get().savingComment) return;
  const l = get().view!.lines[get().composer!];
  if (get().review!.kind === "pr") {
    if (get().composerReply) {
      const root = get().composerReply!,
        number = get().review!.pr!.number;
      commentHere(false);
      try {
        await be.call("reply_thread", {
          repo: get().repo,
          number,
          root,
          body: text,
        });
        toast("Reply posted");
        await loadThreads();
      } catch (e) {
        toast(String(e));
      }
      return;
    }
    setDrafts([
      ...drafts(),
      {
        id: Date.now(),
        path: get().view!.path,
        line: l.kind === "del" ? l.old : l.new,
        side: l.kind === "del" ? "LEFT" : "RIGHT",
        body: text,
      },
    ]);
    commentHere(false);
    return;
  }
  const review = get().review;
  update({ savingComment: true });
  try {
    await be.send({
      type: "comment",
      path: get().view!.path,
      new: l.new,
      old: l.old,
      text,
      pane: "",
    });
  } catch (e) {
    if (get().review !== review) return;
    update({ savingComment: false });
    toast(String(e));
  }
}

export function replyHere() {
  if (get().review?.kind !== "pr")
    return toast("Replies are for pull requests");
  const l = get().view?.lines[get().cur];
  if (!l) return;
  const del = l.kind === "del",
    n = prNotes(get().view!.path).find(
      (x) => x.github && x.removed === del && x.line === (del ? l.old : l.new),
    );
  if (!n) return toast("No thread here");
  update({ composerReply: n.root ?? null });
  commentHere(true);
}

export function deleteCommentHere() {
  const l = get().view?.lines[get().cur];
  if (!l) return;
  const del = l.kind === "del",
    n = viewNotes().find(
      (x) => x.removed === del && x.line === (del ? l.old : l.new),
    );
  if (!n) return toast("No comment here");
  if (get().review!.kind === "pr") {
    if (!n.did) return toast("That one is on GitHub");
    setDrafts(drafts().filter((d) => d.id !== n.did));

    return;
  }
  be.send({ type: "uncomment", id: Number(n.id) });
}

export function runSearch(q: string) {
  update({ q: q.toLowerCase(), search: false, focus: "diff" });

  if (get().q) searchStep(1, true);
}
export function searchStep(dir: number, inclusive = false) {
  const L = get().view?.lines;
  if (!L || !get().q) return;
  for (let k = inclusive ? 0 : 1; k <= L.length; k++) {
    const i = (get().cur + dir * k + L.length * 2) % L.length;
    if (L[i].text.toLowerCase().includes(get().q)) return moveTo(i, true);
  }
  toast("No match");
}
