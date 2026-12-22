import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";
import type { Saved } from "@/app/store";

export interface Worktree {
  path: string;
  branch: string;
  head: string;
  available: boolean;
  ahead: number | null;
  dirty: number | null;
}
export interface PullRequest {
  number: number;
  title: string;
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  baseRefOid: string;
  author?: { login: string };
  reviewDecision?: string;
  statusCheckRollup?: {
    conclusion?: string;
    state?: string;
    status?: string;
  }[];
}
export interface FileEntry {
  path: string;
  status: string;
  added: number;
  removed: number;
  comments: number;
}
export interface Line {
  kind: "add" | "del" | "context";
  old: number;
  new: number;
  text: string;
  runs: [number, number, number][];
}
export interface Thread {
  path: string;
  id: number;
  in_reply_to_id: number | null;
  line: number | null;
  side: string;
  user: string;
  body: string;
  created_at: string;
}
export interface Note {
  id: string | number;
  line: number;
  removed: boolean;
  body?: string;
  state?: string;
  did?: number;
  github?: boolean;
  root?: number;
  outdated?: boolean;
  thread?: Thread[];
}
export interface FileView {
  path: string;
  status: string;
  lines: Line[];
  hunks: { at: number; section: string }[];
  notes: Note[];
}
export type Incoming =
  | { type: "files"; files: FileEntry[] }
  | ({ type: "file" } & FileView)
  | {
      type: "fresh";
      total: number;
      files: Record<string, number>;
      path: string;
      rows: number[];
    }
  | { type: "noted"; ok: boolean; why: string; op?: "uncomment" | "copied" }
  | { type: "written"; ok: boolean; why: string; count: number; path: string }
  | { type: "error"; message: string };
type Outgoing =
  | { type: "open"; path: string }
  | { type: "mark" | "unmark" }
  | { type: "submit"; pane: string; hold?: boolean }
  | { type: "copied"; path: string }
  | { type: "uncomment"; id: number }
  | {
      type: "comment";
      path: string;
      new: number;
      old: number;
      text: string;
      pane: string;
    };
type Scope = { cwd: string; base: string | null; target: string | null };
type Repo = { repo: string };
type Tree = { worktree: string };
export type Remark = { path: string; line: number; side: string; body: string };
export type Stale = { path: string; branch: string; reason: string };
type Commands = {
  startup: [
    undefined,
    { state: Partial<Saved>; arg: string | null; warning: string | null },
  ];
  save_state: [{ state: Saved }, void];
  repo_of: [{ path: string }, (Repo & Tree) | null];
  list_projects: [undefined, { path: string; name: string }[]];
  list_dirs: [{ prefix: string }, { path: string; repo: boolean }[]];
  list_worktrees: [Repo, { trees: Worktree[]; base: string | null }];
  fork_point: [Tree & { base: string }, string | null];
  list_files: [Tree, string[]];
  read_file: [Tree & { path: string }, string];
  grep: [
    Tree & { query: string },
    { path: string; line: number; text: string }[],
  ];
  list_prs: [Tree, string];
  pr_refs: [
    Repo & {
      number: number;
      baseRef: string;
      baseOid: string;
      headOid: string;
    },
    { base: string; target: string },
  ];
  finish_pr: [
    Repo & {
      number: number;
      headOid: string;
      event: string;
      body: string;
      remarks: Remark[];
    },
    string,
  ];
  stale_worktrees: [Repo, { stale: Stale[]; dirty: number }];
  remove_worktree: [Repo & { path: string }, void];
  copy_text: [{ text: string }, void];
  open_editor: [Tree & { path: string; line: number }, void];
  pr_threads: [Repo & { number: number }, Thread[]];
  reply_thread: [Repo & { number: number; root: number; body: string }, string];
  risk: [Scope, { code: number; text: string }];
  list_fonts: [undefined, string[]];
  open_review: [Scope & { key: string }, void];
  send: [{ line: string }, void];
};
export async function call<K extends keyof Commands>(
  cmd: K,
  ...params: Commands[K][0] extends undefined ? [] : [Commands[K][0]]
): Promise<Commands[K][1]> {
  const args = params[0] ?? {};
  if (isTauri()) return invoke(cmd, args);
  const mock = await import("./mock.js");
  return mock.mockInvoke(cmd, args) as Promise<Commands[K][1]>;
}
/** Whether the message reached the core; a failure is already on screen. */
export const send = (message: Outgoing) =>
  call("send", { line: JSON.stringify(message) }).then(
    () => true,
    (e) => {
      toast(String(e), { id: "send" });
      return false;
    },
  );
export type Wire = { key: string; line: string };
export async function onWire(cb: (message: Wire) => void) {
  if (isTauri()) return listen<Wire>("wire", (event) => cb(event.payload));
  return (await import("./mock.js")).subscribe(cb);
}
