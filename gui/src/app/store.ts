import { toast } from "sonner";
import { create } from "zustand";
import {
  call,
  type FileEntry,
  type FileView,
  type PullRequest,
  type Remark,
  type Thread,
  type Worktree,
} from "@/bridge/client";
export type Review = {
  key: string;
  cwd: string;
  base: string | null;
  target: string | null;
} & (
  | { kind: "pr"; pr: PullRequest; fork?: never }
  | { kind: "worktree"; fork: string | null; scope: string; pr?: never }
);
export type Saved = {
  recent: string[];
  last: Record<string, string>;
  scope: Record<string, string>;
  viewed: Record<string, Record<string, string>>;
  drafts: Record<string, (Remark & { id: number })[]>;
  ui: { sidebar: boolean; tree: boolean; sections: Record<string, boolean> };
  set: typeof DEFAULTS;
  treeMode: string;
  theme?: string;
  layout?: string;
};
export type Risk = {
  summary: string;
  places: { line: number; added: boolean }[];
};
export type Overlay =
  | { kind: "palette"; initial: string }
  | { kind: "settings" | "keys" | "finish" }
  | { kind: "cleanup"; only?: string };
export type Row = {
  path: string;
  depth: number;
  label: string;
  dir?: boolean;
  open?: boolean;
  hot?: boolean;
  fresh?: boolean;
  c?: FileEntry;
};
export const DEFAULTS = {
  theme: "system",
  uiFont: "Inter",
  codeFont: "JetBrains Mono",
  codeSize: 13,
  layout: "unified",
  icons: "brand",
  motion: "full",
};
export type Focus = "worktrees" | "prs" | "tree" | "diff" | "insert";
interface State {
  screen: "start" | "review";
  repo: string;
  worktrees: Worktree[];
  base: string | null;
  prs: PullRequest[];
  prsErr: string;
  loading: boolean;
  review: Review | null;
  files: FileEntry[];
  allFiles: string[];
  view: FileView | null;
  curPath: string | null;
  cur: number;
  /** Where visual mode started; the selection runs from here to cur. */
  visual: number | null;
  want: { path: string; line: number; old?: boolean } | null;
  treeMode: string;
  open: Set<string>;
  focus: Focus;
  wcur: number;
  tcur: number;
  pcur: number;
  wpend: number | null;
  composer: number | null;
  draft: string;
  savingComment: boolean;
  search: boolean;
  q: string;
  overlay: Overlay | null;
  ui: Saved["ui"];
  set: typeof DEFAULTS;
  saved: Pick<Saved, "recent" | "last" | "scope" | "viewed" | "drafts">;
  stale: Map<string, string>;
  fresh: {
    total: number;
    files: Record<string, number>;
    path: string;
    rows: Set<number>;
  };
  risk: Map<string, Risk>;
  threads: Thread[];
  composerReply: number | null;
  freshGo: number;
  plainErr: string;
  /** Why there is no review to show; the next file list clears it. */
  reviewErr: string;
  pending: string;
  num: number;
  light: boolean;
}
export const useApp = create<State>(() => ({
  screen: "start",
  repo: "",
  worktrees: [],
  base: null,
  prs: [],
  prsErr: "",
  loading: false,
  review: null,
  files: [],
  allFiles: [],
  view: null,
  curPath: null,
  cur: 0,
  visual: null,
  want: null,
  treeMode: "changed",
  open: new Set(),
  focus: "diff",
  wcur: 0,
  tcur: 0,
  pcur: 0,
  wpend: null,
  composer: null,
  draft: "",
  savingComment: false,
  search: false,
  q: "",
  overlay: null,
  ui: { sidebar: true, tree: true, sections: {} },
  set: { ...DEFAULTS },
  saved: { recent: [], last: {}, scope: {}, viewed: {}, drafts: {} },
  stale: new Map(),
  fresh: { total: 0, files: {}, path: "", rows: new Set() },
  risk: new Map(),
  threads: [],
  composerReply: null,
  freshGo: 0,
  plainErr: "",
  reviewErr: "",
  pending: "",
  num: 0,
  light: false,
}));
export const update = useApp.setState;
export const get = useApp.getState;
export function save(patch: Partial<State["saved"]> = {}) {
  const { saved, set, ui, treeMode } = get();
  const next = { ...saved, ...patch };
  update({ saved: next });
  return call("save_state", { state: { ...next, set, ui, treeMode } }).catch(
    (e) => toast(String(e)),
  );
}
export function closeOverlay() {
  update({ overlay: null });
}
