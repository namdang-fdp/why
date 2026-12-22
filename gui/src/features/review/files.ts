import { toast } from "sonner";
import { get, update, save } from "@/app/store";
import * as be from "@/bridge/client";
import type { FileEntry, Line, Note } from "@/bridge/client";
import { reveal } from "./cursor";
export const raw = new Map<string, string>();
export const cursors = new Map<string, number>();

export function ancestors(path: string) {
  const parts = path.split("/");
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"));
}
// ---------- files ----------
export function openFile(
  path: string,
  line?: number | null,
  reveal?: boolean,
  old?: boolean,
) {
  if (!path) return;
  if (get().view)
    cursors.set(get().review!.key + "\0" + get().view!.path, get().cur);
  update({
    curPath: path,
    visual: null,
    composer: null,
    draft: "",
    plainErr: "",
    composerReply: null,
  });
  raw.delete("file" + path);
  if (reveal) update({ open: new Set([...get().open, ...ancestors(path)]) });
  if (!get().files.some((f) => f.path === path)) {
    if (get().review!.kind === "pr") {
      toast("Not in this pull request");
      update({ curPath: get().view?.path ?? null });
      return;
    }
    return openPlain(path, line);
  }
  if (get().view?.path !== path) {
    update({ view: null });
  }
  update({ want: line ? { path, line, old } : null });
  be.send({ type: "open", path });
}

export async function openPlain(path: string, line?: number | null) {
  update({ curPath: path, view: null, plainErr: "" });
  const cwd = get().review!.cwd;

  let text;
  try {
    text = await be.call("read_file", { worktree: cwd, path });
  } catch (e) {
    if (get().curPath === path) {
      update({ plainErr: String(e) });
    }
    return;
  }
  if (get().curPath !== path || get().review!.cwd !== cwd) return;
  const rows = text.split("\n");
  if (rows.at(-1) === "") rows.pop();
  const lines: Line[] = rows.slice(0, 6000).map((t, i) => ({
    kind: "context",
    old: i + 1,
    new: i + 1,
    text: t,
    runs: [],
  }));
  update({ view: { path, status: "plain", lines, hunks: [], notes: [] } });
  update({
    cur: Math.min(Math.max(0, (line || 1) - 1), Math.max(0, lines.length - 1)),
  });
  reveal(true);
}

// ---------- notes: the child's in a worktree; drafts and GitHub threads in a pull request ----------
export const draftKey = () =>
  `${get().repo}|pr:${get().review!.pr!.number}|${get().review!.pr!.headRefOid}`;
export const drafts = () =>
  get().review?.kind === "pr" ? get().saved.drafts[draftKey()] || [] : [];
export function prNotes(path: string): Note[] {
  const out: Note[] = drafts()
    .filter((d) => d.path === path)
    .map((d) => ({
      id: "d" + d.id,
      did: d.id,
      line: d.line,
      removed: d.side === "LEFT",
      body: d.body,
      state: "draft",
    }));
  const mine = get().threads.filter((c) => c.path === path);
  for (const r of mine.filter((c) => !c.in_reply_to_id)) {
    out.push({
      id: "g" + r.id,
      github: true,
      root: r.id,
      line: r.line ?? 0,
      removed: r.side === "LEFT",
      outdated: r.line == null,
      thread: [
        r,
        ...mine
          .filter((c) => c.in_reply_to_id === r.id)
          .sort((a, b) => a.id - b.id),
      ],
    });
  }
  return out;
}
export const viewNotes = () =>
  !get().view
    ? []
    : get().review?.kind === "pr"
      ? prNotes(get().view!.path)
      : get().view!.notes;
export const commentCount = (f?: FileEntry) =>
  !f ? 0 : get().review?.kind === "pr" ? prNotes(f.path).length : f.comments;
export const pendingCount = () =>
  get().review?.kind === "pr"
    ? drafts().length
    : get().files.reduce((a, f) => a + f.comments, 0);

// ---------- fresh since the mark, viewed, weak tests ----------
export const vkey = () => get().repo + "|" + get().review?.key;
export const sig = (f: FileEntry) => `${f.status}:${f.added}:${f.removed}`;
export const isViewed = (f: FileEntry) =>
  get().saved.viewed[vkey()]?.[f.path] === sig(f) && !get().fresh.files[f.path];

export function jumpUnviewed(dir: number) {
  const list = get().files;
  if (!list.length) return;
  const i = list.findIndex((f) => f.path === get().curPath);
  for (let k = 1; k <= list.length; k++) {
    const f = list[(i + dir * k + list.length * 2) % list.length];
    if (!isViewed(f)) return openFile(f.path, null, true);
  }
  toast("All viewed");
}

export function toggleViewed(path?: string | null) {
  const { files, saved } = get();
  const file = files.find((x) => x.path === path);
  if (!file) return;
  const key = vkey();
  const marks = { ...saved.viewed[key] };
  if (isViewed(file)) delete marks[file.path];
  else marks[file.path] = sig(file);
  const viewed = { ...saved.viewed, [key]: marks };
  if (Object.keys(viewed).length > 40) delete viewed[Object.keys(viewed)[0]];
  save({ viewed });
}
export function setDrafts(list: ReturnType<typeof drafts>) {
  const updated = { ...get().saved.drafts };
  if (list.length) updated[draftKey()] = list;
  else delete updated[draftKey()];
  save({ drafts: updated });
}
