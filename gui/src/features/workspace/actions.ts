import { toast } from "sonner";
import { get, update, save } from "@/app/store";
import * as be from "@/bridge/client";
import type { PullRequest } from "@/bridge/client";
import { resetSession } from "../review/events";
import { drafts } from "../review/files";
let selection = 0;
let staleRepo = "";
export async function openPath(path: string) {
  const id = ++selection;
  const r = await be.call("repo_of", { path });
  if (selection !== id) return;
  if (!r) return toast("Not a git repository");
  await openRepo(r.repo, r.worktree);
}

export async function openRepo(repo: string, wt: string) {
  const id = ++selection;
  const { trees, base } = await be.call("list_worktrees", { repo });
  if (selection !== id) return;
  update({ repo: repo, worktrees: trees, base: base, prs: [], prsErr: "" });
  save({
    recent: [repo, ...get().saved.recent.filter((r) => r !== repo)].slice(0, 8),
  });
  update({ screen: "review" });
  const pick = [wt, get().saved.last[repo], trees[0]?.path].find(
    (p) => p && trees.some((t) => t.path === p),
  );
  await selectWorktree(pick);
}

function resetReview() {
  update({
    files: [],
    allFiles: [],
    view: null,
    curPath: null,
    cur: 0,
    visual: null,
    composer: null,
    search: false,
    draft: "",
    want: null,
    focus: "diff",
    q: "",
    threads: [],
    composerReply: null,
    freshGo: 0,
    plainErr: "",
    reviewErr: "",
  });
  update({ fresh: { total: 0, files: {}, path: "", rows: new Set() } });
  update({ risk: new Map() });
  resetSession();
  update({ open: new Set() });
}

export async function startReview() {
  const r = get().review;
  if (!r) return;
  resetReview();
  update({ loading: true });
  update({
    wcur: Math.max(
      0,
      get().worktrees.findIndex((t) => t.path === r.key),
    ),
  });

  await be
    .call("open_review", {
      cwd: r.cwd,
      key: r.key,
      base: r.base,
      target: r.target,
    })
    .catch((e) => {
      if (get().review === r) update({ loading: false, reviewErr: String(e) });
    });
  if (r.kind === "worktree")
    be.call("list_files", { worktree: r.cwd })
      .then((a) => {
        if (get().review === r) {
          update({ allFiles: a });
        }
      })
      .catch(() => {});
}

export async function selectWorktree(path?: string, scope?: string) {
  if (!path) return;
  clearTimeout(wtimer);
  const id = ++selection;
  const t = get().worktrees.find((w) => w.path === path);
  const fork =
    get().base && t?.branch && t.branch !== get().base
      ? await be.call("fork_point", { worktree: path, base: get().base! })
      : null;
  if (selection !== id) return;
  const want =
    scope ?? get().saved.scope[path] ?? (fork ? "branch" : "uncommitted");
  const use = fork ? want : "uncommitted";
  update({
    review: {
      kind: "worktree",
      key: path,
      cwd: path,
      fork,
      scope: use,
      base: use === "branch" ? fork : null,
      target: null,
    },
  });
  save({ last: { ...get().saved.last, [get().repo]: path } });

  await startReview();
  if (!get().prs.length) loadPrs();
  if (staleRepo !== get().repo) {
    staleRepo = get().repo;
    loadStale();
  }
}

export async function loadPrs() {
  const { repo } = get();
  try {
    const prs: PullRequest[] = JSON.parse(
      await be.call("list_prs", { worktree: repo }),
    );
    if (repo === get().repo) update({ prs, prsErr: "" });
  } catch (e) {
    if (repo !== get().repo) return;
    update({
      prs: [],
      prsErr: /auth/i.test(String(e))
        ? "gh is not signed in"
        : "No pull requests",
    });
  }
}

export async function loadStale() {
  if (!get().repo) return;
  const repo = get().repo;
  try {
    const r = await be.call("stale_worktrees", { repo });
    if (repo === get().repo) {
      update({ stale: new Map(r.stale.map((t) => [t.path, t.reason])) });
    }
  } catch {
    /* gh missing or not signed in: no tags */
  }
}

export async function refreshWorktrees() {
  const { repo } = get();
  const t = await be.call("list_worktrees", { repo }).catch(() => null);
  if (repo !== get().repo) return;
  if (t) {
    update({ worktrees: t.trees, base: t.base });
  }

  loadStale();
}

// The core polls only the tree on screen: pull requests, other worktrees and
// a pushed PR head come from here, on R, the button, or the window coming back.
let lastAll = 0;
export async function refreshAll(loud: boolean) {
  if (
    get().screen !== "review" ||
    !get().repo ||
    (!loud && Date.now() - lastAll < 10000)
  )
    return;
  lastAll = Date.now();
  const r = get().review;
  await Promise.all([refreshWorktrees(), loadPrs()]);
  const p =
    r?.kind === "pr" && r === get().review
      ? get().prs.find((x) => x.number === r.pr.number)
      : null;
  if (p && r?.pr && p.headRefOid !== r.pr.headRefOid) {
    // Drafts are keyed to the head they were written on: keep that head on screen.
    if (drafts().length)
      return toast(
        `#${p.number} has new commits; finish your review to see them`,
      );
    toast(`#${p.number} has new commits`);
    return openPr(p, true);
  }
  if (loud) toast("Refreshed");
}

export async function loadThreads() {
  const r = get().review;
  if (r?.kind !== "pr") return;
  try {
    const t = await be.call("pr_threads", {
      repo: get().repo,
      number: r.pr.number,
    });
    if (get().review === r) {
      update({ threads: t });
    }
  } catch (e) {
    toast(String(e));
  }
}

export async function openPr(p: PullRequest, again = false) {
  if (!again && get().review?.key === "pr:" + p.number) return;
  clearTimeout(wtimer);
  selection++;
  update({
    review: {
      kind: "pr",
      key: "pr:" + p.number,
      cwd: get().repo,
      pr: p,
      base: null,
      target: null,
    },
  });
  resetReview();
  update({ loading: true });
  try {
    const refs = await be.call("pr_refs", {
      repo: get().repo,
      number: p.number,
      baseRef: p.baseRefName,
      baseOid: p.baseRefOid,
      headOid: p.headRefOid,
    });
    if (get().review!.pr !== p) return;
    update({ review: { ...get().review!, ...refs } });
  } catch (e) {
    if (get().review?.pr !== p) return;
    toast(String(e));
    update({ loading: false });
    return selectWorktree(
      get().saved.last[get().repo] || get().worktrees[0]?.path,
    );
  }
  await startReview();
  loadThreads();
}

// From the top, not only the core: a fork point or a PR ref may be what went missing.
export function reopenReview() {
  const r = get().review;
  if (r?.kind === "pr") return openPr(r.pr, true);
  return selectWorktree(r?.key);
}

export const setScope = (scope: string) => {
  const r = get().review;
  if (r?.kind !== "worktree" || !r.fork || r.scope === scope) return;
  save({ scope: { ...get().saved.scope, [r.key]: scope } });
  selectWorktree(r.key, scope);
};

let wtimer: number;
// `]w` and `[w`: the next and previous worktree. The pick is applied after a pause, so
// holding the key walks the list without starting a review for every step.
export function cycleWorktree(dir: number) {
  const ws = get().worktrees;
  if (ws.length < 2) return;
  const here =
    get().review?.kind === "pr"
      ? get().saved.last[get().repo]
      : get().review?.key;
  let i =
    get().wpend ??
    Math.max(
      0,
      ws.findIndex((w) => w.path === here),
    );
  for (let k = 0; k < ws.length; k++) {
    i = (i + dir + ws.length) % ws.length;
    if (ws[i].available) break;
  }
  update({ wpend: i, wcur: i });

  if (!get().ui.sidebar) toast(ws[i].branch || ws[i].path.split("/").at(-1)!);
  clearTimeout(wtimer);
  wtimer = setTimeout(() => {
    update({ wpend: null });
    selectWorktree(ws[i].path);
  }, 220);
}
