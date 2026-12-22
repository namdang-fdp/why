import { toast } from "sonner";
import { openHelp, openCleanup, openFinish } from "./dialogActions";
import { openSettings, setLayout } from "@/features/settings/actions";
import {
  openFinder,
  openGrep,
  openWorktrees,
  openProjects,
} from "@/features/palette/actions";
import { setFocus, toDiff, togglePane } from "@/features/workspace/panes";
import { get, update, save } from "./store";
import type { Worktree } from "@/bridge/client";
import * as be from "@/bridge/client";
import {
  cycleWorktree,
  refreshAll,
  reopenReview,
  selectWorktree,
  setScope,
  openPr,
} from "@/features/workspace/actions";
import { buildTree, toggleDir } from "@/features/workspace/tree";
import { openFile, toggleViewed, jumpUnviewed } from "@/features/review/files";
import {
  moveTo,
  jumpHunk,
  jumpBreak,
  jumpFile,
  jumpComment,
  $,
  rowPx,
} from "@/features/review/cursor";
import {
  markNow,
  dropMark,
  jumpFresh,
  jumpRisk,
  commentHere,
  copyReview,
  copySelection,
  toggleVisual,
  openEditor,
  replyHere,
  deleteCommentHere,
  searchStep,
} from "@/features/review/actions";
const submitReview = () =>
  get().review?.kind === "pr"
    ? openFinish()
    : be.send({ type: "submit", pane: "" });
const move = (d: number) => () =>
  moveTo(get().cur + d * Math.max(1, get().num || 1));
const page = (d: number) => () =>
  moveTo(get().cur + d * Math.floor($("#diff").clientHeight / (2 * rowPx())));
const GLOBAL = {
  "]w": () => cycleWorktree(1),
  "[w": () => cycleWorktree(-1),
  gt: () => cycleWorktree(1),
  gT: () => cycleWorktree(-1),
  "␣fw": openWorktrees,
  F2: () => setFocus("worktrees"),
  "␣lp": () => setFocus("prs"),
  "?": openHelp,
  "␣w": openWorktrees,
  "␣dw": () => openCleanup(),
  "␣y": copyReview,
  gf: openEditor,
  "␣e": () => setFocus("tree"),
  "␣o": toDiff,
  "␣b": () => togglePane("sidebar"),
  "␣ff": openFinder,
  "␣fg": openGrep,
  "␣pp": openProjects,
  "␣,": openSettings,
  "|": () => setLayout(get().set.layout === "split" ? "unified" : "split"),
  F4: () => {
    const r = get().review;
    if (r?.fork) setScope(r.scope === "branch" ? "uncommitted" : "branch");
  },
  Tab: () => document.body.classList.toggle("zen"),
  "␣F": () => {
    update({ treeMode: get().treeMode === "all" ? "changed" : "all" });
    save();
  },
  "C-s": submitReview,
  R: () => (get().reviewErr ? reopenReview() : refreshAll(true)),
  "/": () => {
    update({ search: true, pending: "" });
  },
};
const DIFF = {
  j: move(1),
  k: move(-1),
  ArrowDown: move(1),
  ArrowUp: move(-1),
  "C-d": page(1),
  "C-u": page(-1),
  gg: () => moveTo(0),
  G: () => moveTo(1e9),
  zz: () => moveTo(get().cur, true),
  "}": () => jumpBreak(1),
  "{": () => jumpBreak(-1),
  "]h": () => jumpHunk(1),
  "[h": () => jumpHunk(-1),
  "]f": () => jumpFile(1),
  "[f": () => jumpFile(-1),
  "]c": () => jumpComment(1),
  "[c": () => jumpComment(-1),
  m: markNow,
  M: dropMark,
  "]m": () => jumpFresh(1),
  "[m": () => jumpFresh(-1),
  v: toggleVisual,
  y: copySelection,
  x: () => toggleViewed(get().curPath),
  "]u": () => jumpUnviewed(1),
  "[u": () => jumpUnviewed(-1),
  "]r": () => jumpRisk(1),
  "[r": () => jumpRisk(-1),
  "␣r": replyHere,
  "␣c": () => commentHere(true),
  "␣dc": deleteCommentHere,
  n: () => searchStep(1),
  N: () => searchStep(-1),
  Escape: () => {
    if (get().visual != null) {
      update({ visual: null });
    } else if (get().q) {
      update({ q: "" });
    }
  },
};
function cleanOne(t?: Worktree) {
  if (!t) return;
  if (t.path === get().worktrees[0]?.path)
    return toast("That is the main worktree");
  if (t.path === get().review?.key) return toast("That one is on screen");
  openCleanup(t.path);
}

function listKeys() {
  const rows = buildTree();
  const f = get().focus,
    key = f === "tree" ? "tcur" : f === "worktrees" ? "wcur" : "pcur";
  const len = () =>
    f === "tree"
      ? rows.length
      : f === "worktrees"
        ? get().worktrees.length
        : get().prs.length;
  const go = (i: number) => {
    update({ [key]: Math.max(0, Math.min(len() - 1, i)) });
  };
  const act = () => {
    if (f === "worktrees")
      return (
        get().worktrees[get().wcur] &&
        (toDiff(), selectWorktree(get().worktrees[get().wcur].path))
      );
    if (f === "prs")
      return get().prs[get().pcur] && (toDiff(), openPr(get().prs[get().pcur]));
    const r = rows[get().tcur];
    if (!r) return;
    if (r.dir) return toggleDir(r.path);
    toDiff();
    openFile(r.path);
  };
  const fold = (open: boolean) => {
    const r = rows[get().tcur];
    if (f !== "tree" || !r) return;
    if (r.dir) {
      if (open !== get().open.has(r.path)) toggleDir(r.path);
    } else if (open) {
      toDiff();
      openFile(r.path);
    } else {
      const p = rows.findIndex((x) => x.dir && r.path.startsWith(x.path + "/"));
      if (p >= 0) go(p);
    }
  };
  return {
    j: () => go(get()[key] + 1),
    k: () => go(get()[key] - 1),
    ArrowDown: () => go(get()[key] + 1),
    ArrowUp: () => go(get()[key] - 1),
    gg: () => go(0),
    G: () => go(1e9),
    Enter: act,
    l: () => fold(true),
    h: () => fold(false),
    zo: () => fold(true),
    zc: () => fold(false),
    o: act,
    Escape: toDiff,
    x: () => f === "tree" && toggleViewed(rows[get().tcur]?.path),
    dd: () => f === "worktrees" && cleanOne(get().worktrees[get().wcur]),
  };
}

let timer: number;
export function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || !(e.target instanceof HTMLElement)) return;
  if (
    e.target.matches("input, textarea, select") ||
    get().overlay ||
    get().screen !== "review" ||
    e.metaKey ||
    e.altKey
  )
    return;
  let t = e.key;
  if (t === " ") t = "␣";
  else if (e.ctrlKey) t = "C-" + t.toLowerCase();
  else if (["Shift", "Control", "Alt", "Meta"].includes(t)) return;
  if (!get().pending && /^[1-9]$/.test(t)) {
    update({ num: (get().num || 0) * 10 + +t });
    return;
  }
  if (get().num && /^\d$/.test(t)) {
    update({ num: get().num * 10 + +t });
    return;
  }
  const buf = (get().pending || "") + t,
    map: Record<string, () => unknown> = {
      ...GLOBAL,
      ...(get().focus === "diff" ? DIFF : listKeys()),
    };
  clearTimeout(timer);
  if (map[buf]) {
    e.preventDefault();
    update({ pending: "" });
    map[buf]();
    update({ num: 0 });
  } else if (Object.keys(map).some((k) => k.startsWith(buf))) {
    e.preventDefault();
    update({ pending: buf });
    timer = setTimeout(() => {
      update({ pending: "", num: 0 });
    }, 1500);
  } else {
    update({ pending: "", num: 0 });
  }
}
